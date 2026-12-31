import assert from 'node:assert/strict';
import crypto, {createHash} from 'node:crypto';
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {Worker} from 'node:worker_threads';
import {executeWorkflowRequest} from '../../lib/runtime/command.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {
  buildRuntimeCorePlan, publishRuntimeCore, readRuntimeCore, runtimeCoreRoot,
} from '../../lib/installer/runtime-core.mjs';
import {COOPERATIVE_RUNTIME_MODULES} from '../../lib/runtime/bootstrap.mjs';
import {validateCooperativeCommand} from '../../lib/runtime/cooperative-schema.mjs';
import {DEFAULT_PLATFORM_REGISTRY} from '../../lib/runtime/platform-registry.mjs';
import {createLease, dispatchDirectory, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {PLATFORMS, createToken} from '../../lib/mcp/config.mjs';
import {startArcMcpServer} from '../../lib/mcp/server.mjs';
import {
  BATCH_TOOLS, OBSERVE_WAIT_LIMIT_MS, RUNTIME_CORE_MODULES, TOOLS, batchTimeLimitMs, createRuntimeLoader, createToolHandler,
  compactStatus, readRuntimeCoreState, summarizeDecision, summarizeStatus, toolInputSchema,
} from '../../lib/mcp/tools.mjs';
import {createTempGitRepo} from './fixtures/temp-git-repo.mjs';
import {withPath} from './fixtures/ps-stub.mjs';
import {createRoutingFixture} from './role-fixtures.mjs';
import {initInput, noteInput} from '../harness/mcp-response-capture.mjs';

const toolNames = [
  'arc_init', 'arc_record', 'arc_status', 'arc_reconcile', 'arc_prepare', 'arc_result',
  'arc_routing_status', 'arc_prepare_dispatch', 'arc_run_dispatch', 'arc_observe', 'arc_resume',
  'arc_cancel', 'arc_cleanup_dispatches', 'arc_start_host_service', 'arc_ui_skills', 'arc_handoff_record_write',
  'arc_handoff_record_save_revision', 'arc_pair_open', 'arc_pair_status', 'arc_pair_control',
];
const viewTools = ['arc_status', 'arc_prepare', 'arc_result', 'arc_reconcile', 'arc_record'];
const decisionTools = viewTools.slice(1);
const decisionViews = {enum: ['summary', 'full']};
const statusViews = {enum: ['summary', 'full', 'compact']};
const routing = {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
const dispatch = {...routing, dispatchId: 'dispatch-1'};
const params = {platform: 'claude', cwd: '/workspace', workflow: 'w1'};
const config = {enabled: true, homes: {claude: '/home'}, env: {}, packageVersion: '0.8.0'};
const readyCore = () => ({state: 'ready', manifest: {packageVersion: '0.8.0', runtimeHash: 'sha256:' + 'a'.repeat(64)}});
const readConfigOf = value => () => value;
// Handler over a stub core: tests that only exercise handler logic need no published core.
const stubHandler = (overrides = {}) => createToolHandler({
  readConfig: readConfigOf(config), userHome: '/user-home', readCore: readyCore, ...overrides,
});
const native = loadNative({artifactDirectory: 'build/native'});
const safeFs = {openRoot: target => openRoot(target, {native})};
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const packageVersion = JSON.parse(await fs.readFile(path.join(packageRoot, 'package.json'), 'utf8')).version;
const body = response => JSON.parse(response.content[0].text);

async function direct(request, options) {
  const {exitCode, result} = await executeWorkflowRequest(request, options);
  return {exitCode, result: JSON.parse(JSON.stringify(result))};
}

// Publishes the real runtime core into a disposable userHome with the installer modules.
async function publishCore(userHome) {
  const corePlan = buildRuntimeCorePlan({payload: verifyPayload({packageRoot, safeFs}), userHome, safeFs});
  const published = await publishRuntimeCore(corePlan, {safeFs, leaseHomes: []});
  assert.equal(published.status, 'published');
  return corePlan.manifest;
}

function coreConfig(userHome, home, env) {
  return {enabled: true, homes: {claude: home}, env, packageVersion};
}

async function fixture(t) {
  const cwd = await createTempGitRepo(t);
  const home = path.join(cwd, 'home');
  const userHome = path.join(cwd, 'user-home');
  await fs.mkdir(home, {recursive: true});
  await publishCore(userHome);
  // The disposable homes have no routing activation, so dispatches cannot start services or children.
  const env = {HOME: home, CLAUDE_CONFIG_DIR: home, CODEX_HOME: home, GEMINI_CLI_HOME: home, GROK_HOME: home};
  const handler = createToolHandler({
    readConfig: readConfigOf(coreConfig(userHome, home, env)), userHome, loadRuntime: createRuntimeLoader({userHome}),
  });
  return {cwd, env, handler, userHome, home};
}

const step = (tool, input = {}, extra = {}) => ({tool, input, ...extra});
const allowed = (result = {}) => ({exitCode: 0, result: {decision: 'allow', ...result}});
function batchOf(answer = () => allowed(), overrides = {}) {
  const calls = [];
  const handler = stubHandler({loadRuntime: () => ({
    executeWorkflowRequest(request) { calls.push(request); return answer(request, calls.length - 1); },
  }), ...overrides});
  return {calls, handler, run: (steps, over = {}) => handler('arc_batch', {...params, ...over, steps})};
}
const prepareStep = (operation, over = {}) => step('arc_prepare', {operation, ...over});

test('arc_batch refuses every invalid form before any step runs', async () => {
  const cases = [
    [[], 'steps'],
    [Array.from({length: 11}, () => step('arc_record')), 'steps'],
    [['x'], 'steps[0]'],
    [[{...step('arc_record'), extra: 1}], 'steps[0]'],
    [[step('arc_cancel')], 'steps[0].tool'],
    [[step('arc_batch')], 'steps[0].tool'],
    [[{tool: 'arc_record'}], 'steps[0].input'],
    [[step('arc_handoff_record_write', {content: 'x'})], 'steps[0].slug'],
    [[step('arc_record', {}, {slug: 's'})], 'steps[0].slug'],
    [[step('arc_record', {}, {view: 'compact'})], 'steps[0].view'],
    [[step('arc_run_dispatch', {}, {view: 'full'})], 'steps[0].view'],
    [[step('arc_record', {expectedRevision: '$revision'})], 'steps[0].input.expectedRevision'],
    [[step('arc_record'), step('arc_prepare_dispatch', {expectedRevision: '$revision'})], 'steps[1].input.expectedRevision'],
    [[step('arc_record'), step('arc_record', {actor: {id: '$revision'}})], 'steps[1].input.actor.id'],
    [[step('arc_run_dispatch', {dispatchId: '$dispatchId:0'})], 'steps[0].input.dispatchId'],
    [[step('arc_record'), step('arc_run_dispatch', {dispatchId: '$dispatchId:0'})], 'steps[1].input.dispatchId'],
    [[step('arc_prepare_dispatch'), step('arc_run_dispatch', {brief: '$dispatchId:0'})], 'steps[1].input.brief'],
    [[step('arc_record', {requestId: 'a'}), step('arc_record', {requestId: 'a'})], 'steps[1].input.requestId'],
    [[step('arc_observe', {})], 'steps[0].input.event'],
    [[step('arc_observe', {event: 'failed'})], 'steps[0].input.event'],
    [[step('arc_observe', {event: 'started', waitMs: 0})], 'steps[0].input.waitMs'],
    ...['push', 'merge', 'deploy', 'publish'].map(name => [[prepareStep(name)], 'steps[0].input.operation']),
    [[step('arc_record'), prepareStep('accept')], 'steps[1].input.operation'],
    [[prepareStep('accept'), step('arc_record')], 'steps[1]'],
    [[step('arc_record'), prepareStep('commit')], 'steps[1].input.operation'],
    [[prepareStep('commit'), step('arc_record')], 'steps[0].input.operation'],
    [[step('arc_pair_open'), step('arc_pair_open')], 'steps[1].tool'],
  ];
  for (const [steps, field] of cases) {
    const {calls, run} = batchOf();
    const response = await run(steps), {exitCode, result} = body(response);
    assert.equal(response.isError, false, field);
    assert.deepEqual([exitCode, result.decision, result.reasonCode, result.invalidFields[0].field, calls.length],
      [2, 'deny', 'invalid_request', field, 0], JSON.stringify(steps).slice(0, 200));
  }
  for (const steps of [[prepareStep('accept')], [prepareStep('commit')], [prepareStep('accept'), prepareStep('commit')]]) {
    assert.equal(body(await batchOf().run(steps)).exitCode, 0);
  }
});

test('arc_batch passes on only the record revision and a dispatch ID', async () => {
  const {calls, run} = batchOf(({command}, index) =>
    allowed({...(command === 'prepare-dispatch' ? {dispatchId: 'd-9'} : {}), revision: 10 + index}));
  const {exitCode, result} = body(await run([
    step('arc_init'), step('arc_record', {expectedRevision: '$revision'}), step('arc_prepare_dispatch', {expectedRevision: 'rev-1'}),
    step('arc_run_dispatch', {dispatchId: '$dispatchId:2', brief: 'costs $revision'}),
    step('arc_result', {expectedRevision: '$revision', result: {data: {agentId: '$dispatchId:2'}}}),
    step('arc_pair_open', {members: [{dispatchId: '$dispatchId:2'}, {start: 'on-demand'}]}),
    step('arc_handoff_record_write', {content: 'x'}, {slug: 's'}),
  ]));
  assert.deepEqual([exitCode, result.decision, result.stopped, result.notRun], [0, 'allow', null, []]);
  assert.deepEqual(result.steps.map(({index, tool}) => [index, tool]).at(-1), [6, 'arc_handoff_record_write']);
  assert.equal(calls[1].input.expectedRevision, 10);
  assert.deepEqual(calls[3].input, {dispatchId: 'd-9', brief: 'costs $revision'});
  // The dispatch in between does not move the record revision.
  assert.deepEqual([calls[4].input.expectedRevision, calls[4].input.result.data.agentId], [11, 'd-9']);
  assert.deepEqual(calls[5].input.members, [{dispatchId: 'd-9'}, {start: 'on-demand'}]);
  assert.deepEqual([calls[6].workflowId, calls[6].slug], [undefined, 's']);
});

test('arc_batch stops at the first step that is not allowed', async () => {
  const cases = [
    [{exitCode: 2, result: {decision: 'deny'}}, [2, 'deny', 'step_not_allowed', false]],
    [{exitCode: 3, result: {decision: 'hold'}}, [3, 'hold', 'step_not_allowed', false]],
    [{exitCode: 0, result: {decision: 'hold'}}, [3, 'hold', 'step_not_allowed', false]],
    [{exitCode: 1, result: {decision: 'hold'}}, [1, 'hold', 'step_not_allowed', true]],
    [null, [1, 'hold', 'server_error', true]],
  ];
  for (const [answer, expected] of cases) {
    const {calls, run} = batchOf((_request, index) => {
      if (index === 0) return allowed({tokens: {watch: 'one-time'}});
      if (answer === null) throw Error('runtime failed');
      return answer;
    });
    const {exitCode, result} = body(await run([step('arc_pair_open'), step('arc_result'), step('arc_record')]));
    assert.deepEqual([exitCode, result.decision, result.stopped.reason, result.stopped.uncertain], expected);
    assert.deepEqual([result.stopped.index, result.notRun, calls.length], [1, [2], 2]);
    assert.equal(result.steps[0].result.tokens.watch, 'one-time');
    assert.equal(Object.hasOwn(result.steps[1], 'serverError'), answer === null);
  }
});

test('arc_batch starts no step after its time limit', async () => {
  assert.deepEqual(PLATFORMS.map(batchTimeLimitMs), PLATFORMS.map(platform => platform === 'codex' ? 147000 : 34000));
  for (const [elapsed, ran] of [[34000, 2], [34001, 1]]) {
    let clock = 0;
    const {calls, run} = batchOf(() => { clock += elapsed; return allowed(); }, {now: () => clock});
    const {exitCode, result} = body(await run([step('arc_record'), step('arc_record')]));
    assert.equal(calls.length, ran);
    if (ran === 1) {
      assert.deepEqual([exitCode, result.decision, result.stopped, result.notRun],
        [3, 'hold', {index: 1, reason: 'time_limit', uncertain: false}, [1]]);
    }
  }
});

test('arc_batch does not start a role whose brief still needs the preparation result', async () => {
  const start = [step('arc_prepare_dispatch'), step('arc_run_dispatch', {dispatchId: '$dispatchId:0'})];
  const none = {surfaces: ['none'], delivery: 'none', materials: [], briefText: null, warnings: []};
  for (const [extra, stopped] of [
    [{}, false], [{toolAccess: {conditions: []}}, false], [{uiSkills: none}, false],
    [{toolAccessDefault: {applied: false, reason: 'explicit_request'}}, false], [{toolAccessDefault: {applied: true}}, false],
    [{toolAccess: {conditions: ['c']}}, true], [{toolAccessSuggestion: {envPresets: ['npm']}}, true],
    [{uiSkills: {...none, delivery: 'runtime', materials: [{id: 'm'}]}}, true], [{uiSkills: {...none, warnings: [{code: 'w'}]}}, true],
    [{toolAccessDefault: {applied: false, reason: 'unavailable'}}, true],
  ]) {
    const {calls, run} = batchOf(() => allowed({dispatchId: 'd-1', ...extra}));
    const {exitCode, result} = body(await run(start));
    assert.deepEqual([calls.length, exitCode, result.stopped?.reason ?? null],
      stopped ? [1, 3, 'brief_input_required'] : [2, 0, null], JSON.stringify(extra));
  }
  const {calls, run} = batchOf(() => allowed({dispatchId: 'd-1', toolAccess: {conditions: ['c']}}));
  assert.equal(body(await run([start[0], step('arc_handoff_record_write', {content: 'x'}, {slug: 's'})])).exitCode, 0);
  assert.equal(calls.length, 2);
});

test('arc_batch returns each step as the single tool does and logs one call', async () => {
  const events = [], answer = () => allowed({revision: 1, proposedTransition: {big: true}});
  const {handler, run} = batchOf(answer, {onCall: event => events.push(event.tool)});
  for (const view of [undefined, 'summary', 'full']) {
    const extra = view ? {view} : {};
    const single = body(await handler('arc_record', {...params, input: {}, ...extra}));
    assert.deepEqual(body(await run([step('arc_record', {}, extra)])).result.steps[0], {index: 0, tool: 'arc_record', ...single});
  }
  assert.deepEqual(events, Array(3).fill(['arc_record', 'arc_batch']).flat());
  const off = stubHandler({readConfig: () => ({...config, enabled: false})});
  assert.equal(body(await off('arc_batch', {...params, steps: [step('arc_record')]})).serverError.code, 'server_disabled');
});

test('repeating a finished batch changes no state', async t => {
  const {cwd, handler} = await fixture(t);
  const send = steps => handler('arc_batch', {platform: 'claude', cwd, workflow: 'w1', steps}).then(body);
  const file = path.join(cwd, '.git/arc/workflows/w1/state.json');
  const note = (id, revision) => step('arc_record', {...noteInput(id, 0, 'Fixture note'), expectedRevision: revision});
  const opening = [step('arc_init', initInput), note('first', '$revision'), note('second', '$revision')];
  assert.deepEqual([(await send(opening)).exitCode, JSON.parse(await fs.readFile(file, 'utf8')).revision], [0, 2]);
  const saved = await fs.readFile(file, 'utf8');
  const again = await send(opening);
  assert.deepEqual([again.exitCode, again.result.stopped, again.result.notRun],
    [1, {index: 0, reason: 'step_not_allowed', uncertain: true}, [1, 2]]);
  const replay = await send([note('first', 0), note('third', '$revision')]);
  assert.deepEqual([replay.exitCode, replay.result.stopped.index, replay.result.notRun], [3, 0, [1]]);
  assert.equal(await fs.readFile(file, 'utf8'), saved);
});

test('tool table matches runtime commands', () => {
  assert.equal(TOOLS.length, 20);
  assert.deepEqual(new Set(TOOLS.map(tool => tool.name)), new Set(toolNames));
  assert.equal(TOOLS.find(tool => tool.name === 'arc_handoff_record_save_revision').command,
    'handoff-record save-revision');
});

test('schemas drop dash properties and require the fields in the tool contract', () => {
  const schema = name => toolInputSchema(TOOLS.find(tool => tool.name === name));
  assert.equal(Object.hasOwn(schema('arc_status').properties, 'input'), false);
  assert.equal(Object.hasOwn(schema('arc_handoff_record_write').properties, 'workflow'), false);
  assert.deepEqual(schema('arc_handoff_record_write').required, ['platform', 'cwd', 'slug', 'input']);
  assert.deepEqual(schema('arc_routing_status').required, ['platform', 'cwd', 'input']);
  assert.deepEqual(schema('arc_ui_skills').required, ['platform', 'cwd', 'input']);
  assert.equal(Object.hasOwn(schema('arc_ui_skills').properties, 'workflow'), false);
  assert.equal(Object.hasOwn(schema('arc_ui_skills').properties, 'slug'), false);
  assert.deepEqual(schema('arc_cleanup_dispatches').required, ['platform', 'cwd']);
  assert.deepEqual(schema('arc_status'), {
    type: 'object', additionalProperties: false, required: ['platform', 'cwd', 'workflow'],
    properties: {
      platform: {enum: ['claude', 'codex', 'gemini', 'grok']},
      cwd: {type: 'string', minLength: 1},
      workflow: {type: 'string'},
      view: statusViews,
    },
  });
  for (const name of toolNames) {
    assert.equal(schema(name).additionalProperties, false, name);
    assert.deepEqual(schema(name).properties.view, name === 'arc_status' ? statusViews : decisionTools.includes(name) ? decisionViews : undefined, name);
    if (name !== 'arc_status') assert.deepEqual(schema(name).properties.input, {type: 'object'}, name);
  }
});

test('no tool input can open a Windows sandbox gate', () => {
  for (const tool of TOOLS) {
    const text = JSON.stringify([toolInputSchema(tool), tool]);
    for (const name of ['windowsSandbox', 'GW1', 'GW2']) assert.equal(text.includes(name), false, `${tool.name} ${name}`);
  }
});

test('status summarizes a large runtime result by default and with explicit summary', async t => {
  const history = 'x'.repeat(1_200_000);
  const target = {realpath: '/workspace'};
  const unresolved = [{kind: 'scope-changed'}];
  const flags = {
    workflowId: 'w1', decision: 'hold', revision: 5, ruleIds: ['cooperative.unresolved'],
    reason: 'Unresolved', coverage: 'cooperative', support: {mode: 'cooperative'},
    nextActions: ['reconcile'], requiredEvidence: ['check'],
  };
  const task = {
    id: 'T1', status: 'held', dependencies: [], approvalRef: 'approved', approvalVersion: 2,
    documentVersion: 3, invalidated: true,
  };
  const intents = ['prepared', 'succeeded', 'unknown', 'failed', 'mismatch'].map(status => ({
    requestId: status, taskId: 'T1', operation: 'check', status,
  }));
  const check = {id: 'c1', taskId: 'T1', status: 'succeeded', verdict: 'proven', stale: false};
  const finding = {id: 'f1', taskId: 'T1', checkId: 'c1', status: 'open'};
  const acceptance = {id: 'a1', taskId: 'T1', stale: true};
  const commit = {taskId: 'T1', commit: 'a'.repeat(40)};
  const fingerprints = {tasks: {T1: 'sha256:task'}, final: 'sha256:final'};
  const full = {
    ...flags, persisted: true, audit: [],
    changeFingerprints: {...fingerprints, transitionSnapshot: history, taskSnapshots: {T1: history}},
    state: {
      mode: 'plan', target, targetVersion: 2, scopeVersion: 3, unresolved,
      requests: {request: history}, records: [], approvals: [],
      tasks: [{...task, paths: ['/workspace/file']}, {id: 'T2', status: 'ready', criteria: []}],
      intents: intents.map(intent => ({...intent, arguments: {history}})),
      checks: [{...check, descriptor: {history}}],
      findings: [{...finding, evidence: history}, {...finding, id: 'f2', status: 'closed'}],
      acceptances: [{...acceptance, evidence: history}],
      commits: [{...commit, snapshot: history}, {taskId: 'T2', requestId: 'legacy'}],
    },
  };
  const raw = JSON.stringify(full);
  assert.ok(raw.length > 100_000);
  const handler = stubHandler({loadRuntime: () => ({
    executeWorkflowRequest(request) {
      assert.equal(request.command, 'status');
      return {exitCode: 3, result: full};
    },
  })});
  const response = await handler('arc_status', params);
  assert.equal(response.isError, false);
  assert.ok(response.content[0].text.length <= 100_000, 'summary output exceeds 100,000 characters');
  const expected = {exitCode: 3, result: {
    ...flags, changeFingerprints: fingerprints, view: 'summary',
    omitted: ['approvals', 'audit', 'persisted', 'records', 'requests'],
    state: {
      mode: 'plan', target, targetVersion: 2, scopeVersion: 3, unresolved,
      tasks: [task, {id: 'T2', status: 'ready'}],
      intents: [intents[0], intents[2], intents[4]],
      checks: [check], findings: [finding], acceptances: [acceptance], commits: [commit, {taskId: 'T2'}],
    },
  }};
  assert.deepEqual(body(response), expected);
  assert.deepEqual(body(await handler('arc_status', {...params, view: 'summary'})), expected);
  const compact = body(await handler('arc_status', {...params, view: 'compact'}));
  assert.deepEqual(compact, {exitCode: 3, result: {
    workflowId: 'w1', decision: 'hold', revision: 5, ruleIds: ['cooperative.unresolved'], reason: 'Unresolved',
    nextActions: ['reconcile'], requiredEvidence: ['check'],
    state: {
      target: {}, targetVersion: 2, scopeVersion: 3, unresolved,
      tasks: [{id: 'T1', status: 'held'}, {id: 'T2', status: 'ready'}],
      intents: [intents[0], intents[2], intents[4]], findings: [finding],
    },
    changeFingerprints: fingerprints, view: 'compact',
  }});
  const size = value => JSON.stringify(value).length;
  t.diagnostic(`M1 summary=${size(expected.result)} compact=${size(compact.result)}`);
  assert.ok(size(compact.result) <= size(expected.result));
});

test('compactStatus keeps open entries and the selected keys in order', () => {
  const open = {kind: 'scope-changed', scopeVersion: 2};
  const target = {realpath: '/w', gitCommonDir: '/w/.git', gitDir: '/w/.git', head: 'a'.repeat(40), branch: 'main'};
  const compact = compactStatus({
    persisted: true, coverage: 'cooperative', support: {}, requestId: null, taskId: null, pendingRevisions: [{}],
    workflowId: 'w1', decision: 'hold', revision: 1, ruleIds: [], reason: 'r', nextActions: [], requiredEvidence: [],
    changeFingerprints: {tasks: {T1: 'sha256:t'}, final: 'sha256:f', extra: 1},
    state: {
      mode: 'plan', target, targetVersion: 1, scopeVersion: 2,
      unresolved: [open, {kind: 'stale-result', resolvedBy: 'r1'}, 'text'],
      tasks: [], intents: [], checks: [], findings: [], acceptances: [], commits: [],
    },
  });
  assert.deepEqual(Object.keys(compact), ['workflowId', 'decision', 'revision', 'ruleIds', 'reason',
    'nextActions', 'requiredEvidence', 'state', 'changeFingerprints', 'view']);
  assert.deepEqual(Object.keys(compact.state),
    ['target', 'targetVersion', 'scopeVersion', 'unresolved', 'tasks', 'intents', 'findings']);
  assert.deepEqual(compact.state.target, {head: target.head, branch: 'main'});
  assert.deepEqual(compact.state.unresolved, [open]);
  assert.deepEqual(compact.changeFingerprints, {tasks: {T1: 'sha256:t'}, final: 'sha256:f'});
  assert.deepEqual(compactStatus({state: {}}), {state: {}, view: 'compact'});
  assert.deepEqual(compactStatus({changeFingerprints: null, state: {target: null, unresolved: 'x', tasks: 'x'}}),
    {state: {target: null, unresolved: 'x'}, view: 'compact'});
});

test('compactStatus returns results without an object state unchanged', () => {
  for (const result of [
    null, 'text', [], {workflowId: 'w1', decision: 'hold', ruleIds: ['cooperative.target']},
    {state: null}, {state: []},
  ]) assert.equal(compactStatus(result), result);
});

async function mcpRequest(server, token, method, params) {
  const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST', headers: {
      Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
    },
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
  });
  const text = await response.text();
  return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
    ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
}

test('arc_status_batch returns per-item status equal to arc_status', async t => {
  const {cwd, env, handler} = await fixture(t);
  const items = [{workflow: 'w1'}, {workflow: 'w2'}];
  for (const {workflow} of items) {
    const init = await direct({command: 'init', cwd, workflowId: workflow, input: initInput}, {env});
    assert.equal(init.exitCode, 0, JSON.stringify(init));
  }
  for (const view of ['summary', 'full', 'compact']) {
    const actual = body(await handler('arc_status_batch', {platform: 'claude', cwd, items, view}));
    const expected = await Promise.all(items.map(async ({workflow}) => ({
      workflow, cwd, ...body(await handler('arc_status', {platform: 'claude', cwd, workflow, view})),
    })));
    assert.deepEqual(actual, {exitCode: 0, result: {view, items: expected}});
  }
  const invalid = {platform: 'claude', cwd, workflow: '../invalid'};
  assert.deepEqual(body(await handler('arc_status', {...invalid, view: 'compact'})),
    body(await handler('arc_status', {...invalid, view: 'full'})));
});

test('arc_status_batch rejects 0, 21 and duplicate items', async t => {
  const {server, token} = await startGuideServer(t, () => ({
    executeWorkflowRequest() { assert.fail('Invalid batch reached the runtime'); },
  }));
  const {platform, cwd, workflow} = params;
  for (const items of [[], Array.from({length: 21}, (_, i) => ({workflow: 'w' + i})),
    [{workflow}, {workflow, cwd}], [{workflow, extra: true}], [{workflow: 1}], [{workflow, cwd: 1}]]) {
    const {result} = await mcpRequest(server, token, 'tools/call', {
      name: 'arc_status_batch', arguments: {platform, cwd, items},
    });
    assert.equal(result.isError, false);
    const response = body(result);
    assert.equal(response.exitCode, 2);
    assert.equal(response.result.reasonCode, 'invalid_request');
    assert.ok(response.result.invalidFields[0].field.startsWith('items'));
  }
});

test('one failing item does not affect others', async () => {
  const handler = stubHandler({loadRuntime: () => ({
    executeWorkflowRequest({workflowId}) {
      if (workflowId === 'broken') throw Error('Runtime failed');
      return {exitCode: 0, result: {state: {}}};
    },
  })});
  const {platform, cwd} = params;
  const response = await handler('arc_status_batch', {platform, cwd, items: [{workflow: 'broken'}, {workflow: 'w1'}]});
  assert.equal(response.isError, false);
  assert.deepEqual(body(response), {exitCode: 0, result: {view: 'summary', items: [
    {workflow: 'broken', cwd, serverError: {code: 'runtime_threw', message: 'The ARC runtime threw an exception.'}},
    {workflow: 'w1', cwd, exitCode: 0, result: {state: {}, view: 'summary', omitted: []}},
  ]}});
});

test('batch applies server checks once', async () => {
  let configReads = 0;
  let coreReads = 0;
  let loads = 0;
  let calls = 0;
  let enabled = false;
  const handler = stubHandler({
    readConfig: () => { configReads++; return {...config, enabled}; },
    readCore: () => { coreReads++; return readyCore(); },
    loadRuntime: () => {
      loads++;
      return {executeWorkflowRequest() { calls++; return {exitCode: 0, result: {state: {}}}; }};
    },
  });
  const {platform, cwd} = params;
  const batch = {platform, cwd, items: [{workflow: 'w1'}, {workflow: 'w2'}]};
  const response = await handler('arc_status_batch', batch);
  assert.equal(body(response).serverError.code, 'server_disabled');
  assert.deepEqual([configReads, coreReads, loads, calls], [1, 0, 0, 0]);
  enabled = true;
  assert.equal(body(await handler('arc_status_batch', batch)).exitCode, 0);
  assert.deepEqual([configReads, coreReads, loads, calls], [2, 1, 1, 2]);
});

test('items[].cwd overrides the top-level cwd', async () => {
  const handler = stubHandler({loadRuntime: () => ({
    executeWorkflowRequest({cwd}) { return {exitCode: 0, result: {cwd}}; },
  })});
  const {platform, cwd, workflow} = params;
  const response = await handler('arc_status_batch', {
    platform, cwd, view: 'full', items: [{workflow}, {workflow, cwd: '/other'}],
  });
  assert.deepEqual(body(response), {exitCode: 0, result: {view: 'full', items: [
    {workflow, cwd, exitCode: 0, result: {cwd}},
    {workflow, cwd: '/other', exitCode: 0, result: {cwd: '/other'}},
  ]}});
});

test('MCP advertises the status view and rejects view on other tools', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-status-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {...config, port: 0, packageVersion: '0.8.0'}, readCore: readyCore,
    loadRuntime: () => ({executeWorkflowRequest() { return {exitCode: 0, result: {state: {}}}; }}),
  });
  try {
    const request = (method, params) => mcpRequest(server, token, method, params);
    const call = (name, args) => request('tools/call', {name, arguments: args});
    const rejected = await call('arc_init', {...params, input: {}, view: 'summary'});
    assert.equal(rejected.result.isError, true);
    assert.match(rejected.result.content[0].text, /parameter validation failed: view:/);
    const managementNames = ['arc_system_status', 'arc_watch_events', 'arc_configure_preview', 'arc_configure_apply'];
    for (const name of [...toolNames.filter(name => !viewTools.includes(name)), ...managementNames]) {
      const response = await call(name, {...params, input: {}, view: 'summary'});
      assert.equal(response.result.isError, true, name);
      assert.match(response.result.content[0].text, /parameter validation failed: .*view: must NOT have additional properties/, name);
    }
    for (const name of viewTools) {
      const invalid = await call(name, {...params, ...(name === 'arc_status' ? {} : {input: {}}), view: 'unknown'});
      assert.equal(invalid.result.isError, true, name);
      assert.match(invalid.result.content[0].text, /parameter validation failed: view: must be equal to one of the allowed values/, name);
    }

    for (const name of decisionTools) {
      const invalid = await call(name, {...params, input: {}, view: 'compact'});
      assert.equal(invalid.result.isError, true, name);
      assert.match(invalid.result.content[0].text, /parameter validation failed: view: must be equal to one of the allowed values/, name);
    }

    const list = await request('tools/list');
    const status = list.result.tools.find(tool => tool.name === 'arc_status');
    assert.match(status.description, /summary.*default.*full/i);
    const summary = await call('arc_status', {...params, view: 'summary'});
    assert.deepEqual(body(summary.result), {exitCode: 0, result: {state: {}, view: 'summary', omitted: []}});
    const full = await call('arc_status', {...params, view: 'full'});
    assert.deepEqual(body(full.result), {exitCode: 0, result: {state: {}}});
    const compact = await call('arc_status', {...params, view: 'compact'});
    assert.deepEqual(body(compact.result), {exitCode: 0, result: {state: {}, view: 'compact'}});
    const batch = await call('arc_status_batch', {platform: params.platform, cwd: params.cwd, view: 'compact', items: [{workflow: 'w1'}]});
    assert.deepEqual(body(batch.result), {exitCode: 0, result: {view: 'compact', items: [
      {workflow: 'w1', cwd: params.cwd, exitCode: 0, result: {state: {}, view: 'compact'}},
    ]}});
  } finally {
    await server.close();
  }
});

test('each tool matches direct CLI result with full status', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_planner: 'codex'}});
  const {cwd, claudeHome, binDir, base, userHome} = f;
  const home = path.join(base, 'mcp-home');
  await publishCore(userHome);
  t.mock.method(os, 'homedir', () => userHome);
  await f.cli('claude', {version: '2.1.322'});
  await f.cli('codex', {version: 'codex-cli 0.167.0'});
  await fs.writeFile(path.join(binDir, 'npm'), '#!/bin/sh\nexit 1\n', {mode: 0o755});
  const env = f.env;
  const handler = createToolHandler({
    readConfig: readConfigOf(coreConfig(userHome, home, env)), userHome, loadRuntime: createRuntimeLoader({userHome}),
  });

  const actor = {id: 'operator', role: 'orchestrator'};
  const selection = {messageRef: 'selected', contentHash: 'sha256:' + 'a'.repeat(64)};
  const sourcePath = path.join(cwd, 'plan.md');
  const source = '# Plan revision\n';
  await fs.writeFile(sourcePath, source);
  const contentHash = 'sha256:' + createHash('sha256').update(source).digest('hex');
  const taskId = 'T1';
  const descriptors = ['result', 'reconcile'].map(label => ({
    executable: '/usr/bin/true', args: [label], cwd, env: {}, outputs: [],
  }));
  const task = {
    id: taskId, paths: [sourcePath], criteria: ['works'], requiredChecks: descriptors, dependencies: [],
    approvalRef: 'approved', approvalVersion: 1, documentVersion: 1, scopeVersion: 0, targetVersion: 1,
  };
  const workflow = {workflow: 'w1'};
  const slug = {slug: 'task'};
  const directCall = (command, options, input) =>
    direct({command, cwd, workflowId: options.workflow, slug: options.slug, input}, {env});
  const mcpCall = async (command, options, input) => {
    const name = 'arc_' + command.replaceAll(/[- ]/g, '_');
    const view = decisionTools.includes(name) ? {view: 'full'} : {};
    const response = await handler(name, {platform: 'claude', cwd, ...options, ...view, ...(input === undefined ? {} : {input})});
    assert.equal(response.isError, false, name);
    const result = body(response);
    assert.deepEqual(response.meta, {exitCode: result.exitCode, serverError: null}, name);
    return result;
  };

  const observed = new Map();
  for (const invoke of [directCall, mcpCall]) {
    const normal = new Set();
    const expectResult = async (command, options, input, exitCode, decision, reason) => {
      const name = 'arc_' + command.replaceAll(/[- ]/g, '_');
      const actual = await invoke(command, options, input);
      assert.equal(actual.exitCode, exitCode, [name, actual.result.ruleIds?.join(', '), actual.result.error].filter(Boolean).join(' '));
      assert.equal(actual.result.decision, decision, name);
      if (decision !== 'deny') {
        normal.add(name);
        assert.equal(actual.result.invalidFields, undefined, name);
        assert.ok(!actual.result.reasons?.some(({code}) => code === 'invalid_request'), name);
      }
      if (reason) assert.deepEqual(actual.result.reasons.map(({code}) => code), [reason], name);
      const key = JSON.stringify([name, input?.requestId, decision]);
      if (invoke === directCall) observed.set(key, actual);
      else assert.deepEqual(actual, observed.get(key), key);
      return actual.result;
    };
    const allow = (command, options, input) => expectResult(command, options, input, 0, 'allow');
    const hold = (command, input, reason) => expectResult(command, workflow, input, 3, 'hold', reason);

    await allow('init', workflow, {mode: 'plan', actor, selection});
    await allow('record', workflow, {
      requestId: 'approval', expectedRevision: 0, actor,
      evidence: {kind: 'approval', messageRef: 'approved', data: {approvalVersion: 1, documentVersion: 1}},
    });
    const registration = await directCall('record', workflow, {
      requestId: 'task', expectedRevision: 1, actor,
      evidence: {kind: 'acceptance-evidence', messageRef: 'task', data: {kind: 'task', task}},
    });
    assert.equal(registration.exitCode, 0, registration.result.ruleIds?.join(', '));
    const status = await allow('status', {...workflow, view: 'full'});
    const changeFingerprint = status.changeFingerprints.tasks[taskId];
    assert.match(changeFingerprint, /^sha256:[a-f0-9]{64}$/);

    let revision = status.revision;
    for (const [index, command] of ['result', 'reconcile'].entries()) {
      const intentId = 'check-' + command;
      const scope = 'task';
      const tester = {id: 'fresh-tester', role: 'tester'};
      const descriptor = descriptors[index];
      const arguments_ = {scope, actor: tester, descriptor, changeFingerprint};
      const prepared = await allow('prepare', workflow, {requestId: intentId, expectedRevision: revision, actor,
        operation: 'check', taskId, arguments: arguments_});
      const result = await allow(command, workflow, {
        requestId: command, expectedRevision: prepared.revision, actor, intentId,
        result: {status: 'succeeded', messageRef: 'tester:passed', data: {...arguments_, taskId, verdict: 'proven'}},
      });
      revision = result.revision;
    }

    const routeStatus = await allow('routing-status', {}, routing);
    assert.deepEqual(routeStatus.platforms.claude.cliVersion, {version: '2.1.322'});
    // Fix the generated lease ID so both entry points can compare the complete reservation response.
    const uuid = t.mock.method(crypto, 'randomUUID', () => '8f17740f-c8e1-420e-b669-dac4727392ce');
    let reserved;
    try {
      reserved = await allow('prepare-dispatch', workflow, {
        ...routing, role: 'arc_scouter', expectedRevision: f.revision, requestId: 'reserve', taskId: 'route-task',
      });
    } finally {
      uuid.mock.restore();
    }
    assert.equal(reserved.routeStatus, 'reserved');
    const native = await readLease(claudeHome, reserved.dispatchId);
    const timestamp = '2026-12-14T00:00:00.000Z';
    const bridge = {
      ...native, role: 'arc_planner', route: 'bridge', targetPlatform: 'codex',
      createdAt: timestamp, updatedAt: timestamp,
    };
    await createLease(claudeHome, {...bridge, dispatchId: 'run', revision: 'previous-revision'});
    await createLease(claudeHome, {...bridge, dispatchId: 'resume', state: 'failed'});
    await createLease(claudeHome, {...bridge, dispatchId: 'observe'});
    await createLease(claudeHome, {...bridge, dispatchId: 'cleanup'});
    await createLease(claudeHome, {
      ...native, dispatchId: 'host-service', role: 'arc_tester', ui: {surfaces: ['none'], evidence: null}, gate: {kind: 'tester', mode: 'task'},
      toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: ['browser-playwright-chromium'], envPresets: []},
    });

    // A stale bridge reservation reaches the activation check without starting a detached supervisor.
    await hold('run-dispatch', {...routing, dispatchId: 'run', brief: 'Fixture brief'}, 'activation_unverified');
    const observedLease = await allow('observe', workflow, {...routing, dispatchId: 'observe', waitMs: 0});
    assert.equal(observedLease.routeStatus, 'reserved');
    // Resuming a failed bridge lease without a recorded session stops before launching an external CLI.
    await hold('resume', {...routing, dispatchId: 'resume', brief: 'Fixture brief'}, 'execution_identity_unverified');
    const cancelled = await allow('cancel', workflow, {...routing, dispatchId: reserved.dispatchId});
    assert.equal(cancelled.routeStatus, 'cancelled');
    const cleaned = await allow('cleanup-dispatches', workflow, {...routing, approvalRef: 'approved', dispatches: [
      {dispatchId: 'cleanup', state: 'reserved', updatedAt: timestamp},
    ]});
    assert.deepEqual(cleaned.cleaned, ['cleanup']);
    // The fake npm preflight reports no Playwright installation, so the valid lease never starts Chromium.
    const service = await withPath(binDir + path.delimiter + process.env.PATH, () =>
      hold('start-host-service', {...routing, dispatchId: 'host-service'}, 'permission_scope_unverified'));
    assert.deepEqual(service.toolAccess.unavailable, [
      {mechanism: 'service.browser-playwright-chromium', problem: 'playwright_missing'},
    ]);

    const uiSkills = await allow('ui-skills', {}, {hostPlatform: routing.hostPlatform, role: 'arc_tester', mode: 'task', uiSurfaces: ['none']});
    assert.equal(uiSkills.uiSkills.delivery, 'none');
    await allow('handoff-record write', slug, {content: '# Handoff\n'});
    await allow('handoff-record save-revision', slug, {sourcePath, contentHash, name: 'plan.v2.md'});
    const {pairRecord, PAIR_ID} = await import('./pair-fixtures.mjs');
    const {createPairRecord, writeControl, writeControlResult} = await import('../../lib/runtime/pair-store.mjs');
    if (invoke === directCall) {
      await createPairRecord(userHome, pairRecord({cwd, workflowId: workflow.workflow, state: 'cancelled', endReason: 'orchestrator', turn: null}));
      await writeControl(userHome, PAIR_ID, {requestId: 'paused-before', action: 'pause'});
      await writeControlResult(userHome, PAIR_ID, 'paused-before', {decision: 'allow'});
    }
    await hold('pair-open', {...routing, hostPlatform: 'gemini', executionEnvironment: 'gemini-cli', requestId: 'unsupported', kind: 'task-fix', recordMode: 'cooperative', taskId,
      delegatedBy: {actorId: actor.id, messageRef: 'approved'}, allowedPaths: ['plan.md'], criteria: [{id: 'C1', text: 'works'}],
      checks: [{id: 'K1', descriptor: descriptors[0]}], members: [{role: 'arc_implementer', part: 'fixer', route: 'native', start: 'now'}, {role: 'arc_tester', part: 'judge', route: 'native', start: 'on-demand'}]}, 'pair_unavailable');
    const pairStatus = await allow('pair-status', workflow, {pairIds: [PAIR_ID]});
    assert.deepEqual(pairStatus.pairs.map(({pairId, state}) => [pairId, state]), [[PAIR_ID, 'cancelled']]);
    await allow('pair-control', workflow, {pairId: PAIR_ID, requestId: 'paused-before', action: 'pause'});
    assert.deepEqual(normal, new Set(toolNames));
    const denial = await expectResult('observe', workflow, {...routing, dispatchId: 'observe', waitMs: -1}, 2, 'deny',
      'invalid_request');
    assert.equal(denial.decision, 'deny');

    if (invoke === directCall) {
      await fs.rm(path.join(cwd, '.git', 'arc'), {recursive: true});
      await fs.rm(dispatchDirectory(claudeHome), {recursive: true});
    }
  }
});

test('observe waitMs above limit denied with limitMs', async t => {
  const run = t.mock.fn(async () => ({exitCode: 0, result: {ok: true}}));
  const loadRuntime = t.mock.fn(async () => ({executeWorkflowRequest: run}));
  const handler = stubHandler({loadRuntime, observeWaitLimitMs: {claude: 1000, codex: 0, gemini: 0, grok: 0}});
  const response = await handler('arc_observe', {...params, input: {waitMs: 1001}});
  assert.equal(loadRuntime.mock.callCount(), 0);
  assert.equal(response.isError, false);
  assert.deepEqual(body(response), {exitCode: 2, result: {
    workflowId: 'w1', decision: 'deny', reasonCode: 'mcp_long_wait_unsupported',
    message: 'Use the CLI path for observe with waitMs > 1000.', limitMs: 1000,
  }});
  await handler('arc_observe', {...params, input: {waitMs: 1000}});
  assert.equal(loadRuntime.mock.callCount(), 1);
  assert.equal(run.mock.callCount(), 1);
});

test('pair status waitMs above the platform limit is denied before runtime load', async t => {
  const loadRuntime = t.mock.fn(() => { throw Error('Unexpected runtime load'); });
  const handler = stubHandler({loadRuntime, observeWaitLimitMs: {claude: 1000, codex: 0, gemini: 0, grok: 0}});
  const {exitCode, result} = body(await handler('arc_pair_status', {...params, input: {waitMs: 1001}}));
  assert.deepEqual([exitCode, result.reasonCode, result.limitMs], [2, 'mcp_long_wait_unsupported', 1000]);
  assert.equal(loadRuntime.mock.callCount(), 0);
});

test('unmeasured platform denies every positive waitMs', async t => {
  const loadRuntime = t.mock.fn(() => { throw Error('Unexpected runtime load'); });
  const handler = stubHandler({readConfig: readConfigOf({...config, homes: {grok: '/home'}}), loadRuntime});
  const response = await handler('arc_observe', {...params, platform: 'grok', input: {waitMs: 1}});
  assert.equal(loadRuntime.mock.callCount(), 0);
  assert.deepEqual(body(response), {exitCode: 2, result: {
    workflowId: 'w1', decision: 'deny', reasonCode: 'mcp_long_wait_unsupported',
    message: 'Use the CLI path for observe with waitMs > 0.', limitMs: 0,
  }});
});

test('OBSERVE_WAIT_LIMIT_MS is frozen and grok is 0', () => {
  assert.equal(Object.isFrozen(OBSERVE_WAIT_LIMIT_MS), true);
  assert.deepEqual(new Set(Object.keys(OBSERVE_WAIT_LIMIT_MS)), new Set(PLATFORMS));
  assert.equal(OBSERVE_WAIT_LIMIT_MS.grok, 0);
  for (const value of Object.values(OBSERVE_WAIT_LIMIT_MS)) {
    assert.equal(Number.isInteger(value), true);
    assert.equal(value >= 0 && value <= 590000 && value % 1000 === 0, true);
  }
});

test('long observe does not block other calls', async () => {
  const order = [];
  const executeWorkflowRequest = async ({command}) => {
    if (command === 'observe') await new Promise(resolve => setTimeout(resolve, 200));
    order.push(command);
    return {exitCode: 0, result: {workflowId: 'w1'}};
  };
  const handler = stubHandler({
    loadRuntime: async () => ({executeWorkflowRequest}),
    observeWaitLimitMs: {claude: 1000, codex: 0, gemini: 0, grok: 0},
  });
  const slow = handler('arc_observe', {...params, input: {...dispatch, waitMs: 500}});
  await handler('arc_status', params);
  assert.deepEqual(order, ['status']);
  await slow;
  assert.deepEqual(order, ['status', 'observe']);
});

test('waitMs non-integer passes through', async t => {
  const {cwd, env, handler} = await fixture(t);
  for (const waitMs of ['100', 1.5]) {
    const input = {...dispatch, waitMs};
    const expected = await direct({command: 'observe', cwd, workflowId: 'w1', input}, {env});
    const response = await handler('arc_observe', {...params, cwd, input});
    assert.equal(response.isError, false);
    assert.deepEqual(body(response), expected);
  }
});

test('server errors', async t => {
  const mustNotLoad = () => { assert.fail('Unexpected runtime load'); };
  const reject = () => { throw Error('Fixture failure'); };
  const missingCore = () => ({state: 'missing', manifest: null});
  const cases = [
    ['server_disabled', {...config, enabled: false, homes: {}}, mustNotLoad],
    ['platform_not_configured', {...config, homes: {}}, mustNotLoad],
    ['runtime_unavailable', config, mustNotLoad, missingCore],
    ['runtime_unavailable', config, async () => { throw Error('Fixture failure'); }],
    ['runtime_threw', config, async () => ({executeWorkflowRequest: reject})],
    ['runtime_output_invalid', config, async () => ({executeWorkflowRequest: () => 0})],
  ];
  for (const [code, settings, loadRuntime, readCore = readyCore] of cases) {
    await t.test(code, async () => {
      const result = await stubHandler({readConfig: readConfigOf(settings), loadRuntime, readCore})('arc_status', params);
      assert.equal(result.isError, true);
      assert.equal(body(result).serverError.code, code);
      assert.ok(body(result).serverError.message);
      assert.deepEqual(result.meta, {exitCode: null, serverError: code});
    });
  }
});

test('invalid runtime responses map to runtime_output_invalid', async () => {
  const cyclic = {};
  cyclic.self = cyclic;
  const invalid = [
    ['exit code outside range', {exitCode: 4, result: {}}],
    ['array result', {exitCode: 0, result: []}],
    ['null response', null],
    ['cyclic result', {exitCode: 0, result: cyclic}],
  ];
  for (const [label, value] of invalid) {
    const loadRuntime = () => ({executeWorkflowRequest: () => value});
    const response = await stubHandler({loadRuntime})('arc_status', params);
    assert.equal(response.isError, true, label);
    assert.equal(body(response).serverError.code, 'runtime_output_invalid', label);
  }
});

test('status preserves the CLI error result and runtime exit 1 is not isError', async t => {
  const {cwd, env, handler} = await fixture(t);
  const response = await handler('arc_status', {...params, cwd});
  assert.equal(response.isError, false);
  assert.equal(body(response).exitCode, 1);
  assert.deepEqual(body(response).result.ruleIds, ['cooperative.error']);
  assert.deepEqual(body(response), await direct({command: 'status', cwd, workflowId: 'w1'}, {env}));
});

test('tools call executeWorkflowRequest with structured requests', async t => {
  const cwd = '/workspace';
  const env = {HOME: '/home'};
  const run = t.mock.fn(() => ({exitCode: 0, result: {decision: 'allow'}}));
  const handler = stubHandler({
    readConfig: readConfigOf({...config, env}),
    loadRuntime: () => ({executeWorkflowRequest: run}),
  });
  const base = {platform: 'claude', cwd};
  const cases = [
    ['arc_record', {...base, workflow: 'W', input: {requestId: 'q'}},
      {command: 'record', cwd, workflowId: 'W', slug: undefined, input: {requestId: 'q'}}],
    ['arc_handoff_record_write', {...base, slug: 's', input: {content: '# Handoff'}},
      {command: 'handoff-record write', cwd, workflowId: undefined, slug: 's', input: {content: '# Handoff'}}],
    ['arc_status', {...base, workflow: 'W'},
      {command: 'status', cwd, workflowId: 'W', slug: undefined, input: undefined}],
    ['arc_cleanup_dispatches', base,
      {command: 'cleanup-dispatches', cwd, workflowId: undefined, slug: undefined, input: undefined}],
  ];
  for (const [index, [name, args, request]] of cases.entries()) {
    assert.equal((await handler(name, args)).isError, false, name);
    const [actual, options] = run.mock.calls[index].arguments;
    assert.deepEqual(actual, request, name);
    assert.deepEqual(options, {env}, name);
    assert.notEqual(options.env, env, name);
  }
});

test('result is JSON-normalized before summarizing', async () => {
  const result = {decision: 'allow', x: undefined, state: {mode: 'plan'}};
  const handler = stubHandler({loadRuntime: stubRuntime(0, result)});
  const response = await handler('arc_status', params);
  assert.equal(response.isError, false);
  assert.deepEqual(body(response).result.omitted, []);
});

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

// A small valid core: every cooperative module present, hashes computed with the installer's rules.
function writeSyntheticCore(userHome, {version = '0.8.0', salt = 'a', command, mutate = () => {}} = {}) {
  const root = runtimeCoreRoot(userHome);
  rmSync(root, {recursive: true, force: true});
  const files = new Map();
  for (const name of COOPERATIVE_RUNTIME_MODULES) {
    files.set(name, name === 'command.mjs'
      ? command ?? `// ${salt}\nexport function executeWorkflowRequest(request, {env}) { return {exitCode: 0, result: {request, env}}; }\n`
      : `export const salt = ${JSON.stringify(salt)};\n`);
  }
  files.set('role-policy.json', '{}\n');
  const hashes = Object.fromEntries([...files].sort(([a], [b]) => a < b ? -1 : 1).map(([name, text]) => [name, sha(text)]));
  const manifest = {
    schema: 1, packageVersion: version,
    runtimeHash: sha(Buffer.concat(COOPERATIVE_RUNTIME_MODULES.map(name => Buffer.from(files.get(name))))),
    policyHash: hashes['role-policy.json'], files: hashes,
  };
  const context = {root, files, manifest};
  mutate(context);
  mkdirSync(root, {recursive: true, mode: 0o700});
  for (const [name, text] of files) {
    mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    writeFileSync(path.join(root, name), text);
  }
  writeFileSync(path.join(root, 'core.json'), JSON.stringify(context.manifest, null, 2) + '\n');
  return context.manifest;
}

async function tempUserHome(t) {
  const userHome = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-core-')));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  return userHome;
}

function trackStatusWorkers(t) {
  const workers = new Set();
  const postMessage = Worker.prototype.postMessage;
  t.mock.method(Worker.prototype, 'postMessage', function (message) {
    if (message?.request?.command === 'status') workers.add(this);
    return postMessage.call(this, message);
  });
  return workers;
}

async function startStatusServer(t, userHome, runtimeConfig) {
  const token = createToken();
  const server = await startArcMcpServer({userHome, token, config: {...runtimeConfig, port: 0}});
  t.after(() => server.close());
  const call = async (name, args) => body((await mcpRequest(server, token, 'tools/call', {
    name, arguments: args,
  })).result);
  return {server, call};
}

test('batch runs items in status workers against the installed core', async t => {
  const {cwd, env, userHome, home} = await fixture(t);
  const workers = trackStatusWorkers(t);
  const {call} = await startStatusServer(t, userHome, coreConfig(userHome, home, env));
  for (const workflow of ['w1', 'w2']) {
    const initialized = await direct({command: 'init', cwd, workflowId: workflow, input: initInput}, {env});
    assert.equal(initialized.exitCode, 0, JSON.stringify(initialized));
  }
  const input = {platform: 'claude', cwd, view: 'full'};
  const items = [{workflow: 'w1'}, {workflow: 'w2'}];
  const batch = await call('arc_status_batch', {...input, items});
  const expected = [];
  for (const {workflow} of items) {
    expected.push({workflow, cwd, ...await call('arc_status', {...input, workflow})});
  }
  assert.deepEqual(batch, {exitCode: 0, result: {view: 'full', items: expected}});
  assert.equal(workers.size, Math.min(2, os.availableParallelism()));
});

test('a crashed status worker fails only its item and is replaced', async t => {
  const userHome = await tempUserHome(t);
  writeSyntheticCore(userHome, {command: `
    import {isMainThread} from 'node:worker_threads';
    export function executeWorkflowRequest({workflowId}) {
      if (!isMainThread && workflowId === 'broken') process.exit(17);
      return {exitCode: 0, result: {workflowId}};
    }
  `});
  const workers = trackStatusWorkers(t);
  const {call} = await startStatusServer(t, userHome, config);
  const batch = items => call('arc_status_batch', {platform: params.platform, cwd: params.cwd,
    items: items.map(workflow => ({workflow}))});
  const first = await batch(['broken', 'healthy']);
  assert.equal(first.result.items[0].serverError?.code, 'runtime_threw');
  assert.deepEqual(first.result.items[1].result, {workflowId: 'healthy'});
  const crashed = [...workers].find(worker => worker.threadId === -1);
  assert.ok(crashed);
  const workflows = Array.from({length: Math.min(4, os.availableParallelism())}, (_, i) => `w${i}`);
  const next = await batch(workflows);
  assert.deepEqual(next.result.items.map(item => item.result?.workflowId), workflows);
  assert.equal(workers.size, workflows.length + 1);
});

test('server close terminates status workers', async t => {
  const userHome = await tempUserHome(t);
  writeSyntheticCore(userHome);
  const workers = trackStatusWorkers(t);
  const {server, call} = await startStatusServer(t, userHome, config);
  const items = Array.from({length: Math.min(4, os.availableParallelism())}, (_, i) => ({workflow: `w${i}`}));
  const batch = await call('arc_status_batch', {platform: params.platform, cwd: params.cwd, items});
  assert.equal(batch.exitCode, 0);
  assert.equal(workers.size, items.length);
  await server.close();
  assert.ok([...workers].every(worker => worker.threadId === -1));
});

test('runtime loader imports core command.mjs and requires executeWorkflowRequest', async t => {
  const userHome = await tempUserHome(t);
  const manifest = writeSyntheticCore(userHome);
  const importModule = t.mock.fn(url => import(url));
  const load = createRuntimeLoader({userHome, importModule});
  assert.equal(load.loadedRuntimeHash(), null);
  const [first, second] = await Promise.all([load(), load()]);
  assert.equal(first, second);
  assert.equal(await load(), first);
  assert.equal(importModule.mock.callCount(), 1);
  assert.equal(importModule.mock.calls[0].arguments[0].href,
    pathToFileURL(path.join(userHome, '.arc', 'runtime', 'command.mjs')).href);
  assert.equal(load.loadedRuntimeHash(), manifest.runtimeHash);

  const missingExport = createRuntimeLoader({userHome, importModule: async () => ({})});
  await assert.rejects(missingExport(), {name: 'TypeError', message: 'Missing executeWorkflowRequest export'});
  const response = await stubHandler({loadRuntime: missingExport})('arc_status', params);
  assert.equal(response.isError, true);
  assert.equal(body(response).serverError.code, 'runtime_unavailable');
});

test('server never imports a home path', async t => {
  const userHome = await tempUserHome(t);
  const home = path.join(userHome, '.claude');
  writeSyntheticCore(userHome);
  const importModule = t.mock.fn(url => import(url));
  const handler = createToolHandler({
    readConfig: readConfigOf({...config, homes: {claude: home}}), userHome,
    loadRuntime: createRuntimeLoader({userHome, importModule}),
  });
  const response = await handler('arc_status', params);
  assert.equal(response.isError, false);
  assert.equal(importModule.mock.callCount(), 1);
  for (const {arguments: [url]} of importModule.mock.calls) {
    assert.doesNotMatch(String(url.href ?? url), /skills\/arc\/runtime/);
    assert.equal(String(url.href), pathToFileURL(path.join(userHome, '.arc', 'runtime', 'command.mjs')).href);
  }
});

test('core missing or invalid returns runtime_unavailable', async t => {
  const userHome = await tempUserHome(t);
  const loadRuntime = t.mock.fn(() => { throw Error('Unexpected runtime load'); });
  const handler = createToolHandler({readConfig: readConfigOf(config), userHome, loadRuntime});
  const unavailable = async () => {
    const response = await handler('arc_status', params);
    assert.equal(response.isError, true);
    assert.equal(body(response).serverError.code, 'runtime_unavailable');
  };
  await unavailable();
  writeSyntheticCore(userHome);
  await fs.appendFile(path.join(runtimeCoreRoot(userHome), 'scope.mjs'), '// tampered\n');
  await unavailable();
  assert.equal(loadRuntime.mock.callCount(), 0);
});

test('core.json packageVersion or runtimeHash change returns runtime_version_mismatch', async t => {
  const userHome = await tempUserHome(t);
  writeSyntheticCore(userHome);
  const handler = createToolHandler({
    readConfig: readConfigOf(config), userHome, loadRuntime: createRuntimeLoader({userHome}),
  });
  const code = async () => {
    const response = await handler('arc_status', params);
    return [response.isError, body(response).serverError?.code];
  };
  assert.deepEqual(await code(), [false, undefined]);
  // A newer package version is published while the server keeps running.
  writeSyntheticCore(userHome, {version: '0.9.0'});
  assert.deepEqual(await code(), [true, 'runtime_version_mismatch']);
  // The same version with different runtime bytes: the loaded runtime hash no longer matches.
  writeSyntheticCore(userHome, {salt: 'b'});
  assert.deepEqual(await code(), [true, 'runtime_version_mismatch']);
  writeSyntheticCore(userHome);
  assert.deepEqual(await code(), [false, undefined]);
});

test('config re-read: enabled false and added homes apply on next call', async t => {
  const userHome = await tempUserHome(t);
  writeSyntheticCore(userHome);
  let current = {...config, homes: {}};
  const handler = createToolHandler({
    readConfig: () => current, userHome, loadRuntime: createRuntimeLoader({userHome}),
  });
  const code = async () => body(await handler('arc_status', params)).serverError?.code ?? 'ok';
  assert.equal(await code(), 'platform_not_configured');
  current = {...config, homes: {claude: '/home'}};
  assert.equal(await code(), 'ok');
  current = {...current, enabled: false};
  assert.equal(await code(), 'server_disabled');
  current = {...current, enabled: true};
  assert.equal(await code(), 'ok');
});

async function serverCall(server, token, args) {
  const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST', headers: {
      Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
    },
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'arc_status', arguments: args}}),
  });
  const text = await response.text();
  return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
    ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text).result;
}

test('readConfig failure falls back to start config', async t => {
  const userHome = await tempUserHome(t);
  writeSyntheticCore(userHome);
  const token = createToken();
  const start = {schema: 1, enabled: true, port: 0, packageVersion: '0.8.0', homes: {claude: '/start-home'}, env: {}};
  const server = await startArcMcpServer({userHome, token, config: start});
  t.after(() => server.close());
  const code = async () => {
    const result = await serverCall(server, token, params);
    return result.isError ? body(result).serverError.code : 'ok';
  };
  const configFile = path.join(userHome, '.arc', 'mcp', 'config.json');
  await fs.mkdir(path.dirname(configFile), {recursive: true});
  assert.equal(await code(), 'ok');
  await fs.writeFile(configFile, '{');
  assert.equal(await code(), 'ok');
  await fs.writeFile(configFile, JSON.stringify({schema: 1, enabled: false, homes: {claude: '/other'}, port: 1, packageVersion: '9.9.9'}));
  assert.equal(await code(), 'server_disabled');
  await fs.writeFile(configFile, JSON.stringify({schema: 1, enabled: true, homes: {}, port: 1}));
  assert.equal(await code(), 'platform_not_configured');
  await fs.rm(configFile);
  assert.equal(await code(), 'ok');
});

test('server core state agrees with installer readRuntimeCore', async t => {
  await t.test('unlisted native file is invalid', async t => {
    const userHome = await tempUserHome(t);
    writeSyntheticCore(userHome, {mutate: ({files}) => files.set('native/x.bin', 'native fixture')});
    const installer = readRuntimeCore(userHome);
    assert.equal(installer.state, 'invalid');
    assert.deepEqual(readRuntimeCoreState(userHome), installer);
  });
  await t.test('listed native file is ready', async t => {
    const userHome = await tempUserHome(t);
    writeSyntheticCore(userHome, {mutate: ({files, manifest}) => {
      const name = 'native/x.bin';
      const contents = 'native fixture';
      files.set(name, contents);
      manifest.files[name] = sha(contents);
    }});
    const installer = readRuntimeCore(userHome);
    assert.equal(installer.state, 'ready');
    assert.deepEqual(readRuntimeCoreState(userHome), installer);
  });
  assert.deepEqual([...RUNTIME_CORE_MODULES], [...COOPERATIVE_RUNTIME_MODULES]);
  const fixtures = {
    ready: {state: 'ready', build: userHome => writeSyntheticCore(userHome)},
    missing: {state: 'missing', build: () => {}},
    'hash mismatch': {state: 'invalid', build: userHome => {
      writeSyntheticCore(userHome);
      writeFileSync(path.join(runtimeCoreRoot(userHome), 'store.mjs'), 'export const salt = "changed";\n');
    }},
    'unlisted mjs': {state: 'invalid', build: userHome => {
      writeSyntheticCore(userHome);
      writeFileSync(path.join(runtimeCoreRoot(userHome), 'extra.mjs'), 'export {};\n');
    }},
    'schema error': {state: 'invalid', build: userHome => writeSyntheticCore(userHome, {
      mutate: context => { context.manifest = {...context.manifest, schema: 2}; },
    })},
  };
  for (const [name, {state, build}] of Object.entries(fixtures)) {
    const userHome = await tempUserHome(t);
    build(userHome);
    const server = readRuntimeCoreState(userHome);
    assert.equal(server.state, state, name);
    assert.deepEqual(server, readRuntimeCore(userHome), name);
  }
  const userHome = await tempUserHome(t);
  await publishCore(userHome);
  assert.deepEqual(readRuntimeCoreState(userHome), readRuntimeCore(userHome));
  assert.equal(readRuntimeCoreState(userHome).state, 'ready');
});

test('TOOLS command set equals runtime command set', async () => {
  const source = await fs.readFile(new URL('../../src/runtime/command.mts', import.meta.url), 'utf8');
  const list = name => {
    const match = source.match(new RegExp(`const ${name} = \\[([^\\]]*)\\] as const`));
    assert.ok(match, `${name} not found`);
    return [...match[1].matchAll(/'([^']+)'/g)].map(item => item[1]);
  };
  const expected = new Set([
    ...list('COOPERATIVE_COMMANDS'), ...list('ROUTING_COMMANDS'), 'pair-open', 'pair-status', 'pair-control',
    ...list('HANDOFF_RECORD_COMMANDS').map(name => `handoff-record ${name}`),
  ]);
  const actual = new Set(TOOLS.map(tool => tool.command));
  assert.deepEqual(actual, expected);
  for (const command of actual) {
    const {result} = await direct({command, input: {}}, {env: {}});
    const message = JSON.stringify(result);
    assert.doesNotMatch(message, /Expected workflow command/);
    assert.doesNotMatch(message, /Expected handoff-record write/);
  }
});

// ---- view for the four decision tools ----

const decisionBase = {ruleIds: ['r'], workflowId: 'w1', requestId: 'q', revision: 5, persisted: true, requiredEvidence: [], nextActions: []};
const omittedTransitions = [
  {intent: {requestId: 'q'}},
  {observation: {head: 'a'.repeat(40)}, commit: {taskId: 'T1'}, result: {status: 'succeeded'}},
  {task: {id: 'T1'}},
  {plannerLedger: {stages: []}},
];
const keptDecisions = [
  [3, {...decisionBase, decision: 'hold', proposedTransition: {check: {status: 'failed'}, findings: [], result: {status: 'succeeded'}}}],
  [3, {...decisionBase, decision: 'hold', proposedTransition: {observation: {head: 'b'.repeat(40)}, result: {status: 'mismatch'}}}],
  [3, {...decisionBase, decision: 'hold', proposedTransition: {plannerLedger: {stages: []}, recordUncertainty: true}}],
  [3, {...decisionBase, decision: 'hold', ruleIds: ['cooperative.replay'], replayed: true, proposedTransition: null}],
  [2, {...decisionBase, decision: 'deny', proposedTransition: {reason: 'x'}}],
  [0, {...decisionBase, decision: 'allow', proposedTransition: null}],
  [0, {...decisionBase, decision: 'allow'}],
  [1, {decision: 'hold', ruleIds: ['cooperative.error'], error: 'x'}],
];

function stubRuntime(exitCode, result, seen = []) {
  return () => ({
    executeWorkflowRequest(request) {
      seen.push(request);
      return {exitCode, result};
    },
  });
}

test('decision summaries keep everything except a non-null allow transition', async () => {
  const input = {requestId: 'q'};
  for (const name of decisionTools) {
    for (const proposedTransition of omittedTransitions) {
      const raw = {...decisionBase, decision: 'allow', proposedTransition};
      const {proposedTransition: _omitted, ...rest} = raw;
      const expected = {exitCode: 0, result: {...rest, view: 'summary', omitted: ['proposedTransition']}};
      const handler = stubHandler({loadRuntime: stubRuntime(0, raw)});
      assert.deepEqual(body(await handler(name, {...params, input})), expected, name);
      assert.deepEqual(body(await handler(name, {...params, input, view: 'summary'})), expected, name);
    }
    for (const [exitCode, raw] of keptDecisions) {
      const expected = {exitCode, result: {...raw, view: 'summary', omitted: []}};
      const handler = stubHandler({loadRuntime: stubRuntime(exitCode, raw)});
      assert.deepEqual(body(await handler(name, {...params, input})), expected, name);
      assert.deepEqual(body(await handler(name, {...params, input, view: 'summary'})), expected, name);
    }
  }
});

test('summary leaves the runtime result object unchanged and server errors without view', async () => {
  const raw = {...decisionBase, decision: 'allow', proposedTransition: {task: {id: 'T1'}}};
  const copy = structuredClone(raw);
  const summary = summarizeDecision(raw);
  assert.equal('proposedTransition' in summary, false);
  assert.deepEqual(summary.omitted, ['proposedTransition']);
  assert.deepEqual(raw, copy);
  const failing = stubHandler({loadRuntime: stubRuntime(0, 'not an object')});
  for (const name of decisionTools) {
    const response = await failing(name, {...params, input: {}});
    assert.equal(response.isError, true, name);
    assert.deepEqual(body(response), {serverError: {code: 'runtime_output_invalid', message: 'Expected one JSON object line from the ARC runtime.'}}, name);
  }
});

test('full view returns the runtime result and view never reaches the runtime', async () => {
  const raw = {...decisionBase, decision: 'allow', proposedTransition: {task: {id: 'T1'}}};
  for (const name of decisionTools) {
    const seen = [];
    const handler = stubHandler({loadRuntime: stubRuntime(0, raw, seen)});
    const input = {requestId: 'q', nested: {a: 1}};
    assert.deepEqual(body(await handler(name, {...params, input, view: 'full'})), {exitCode: 0, result: raw}, name);
    assert.equal(Object.hasOwn(seen[0], 'view'), false, name);
    assert.deepEqual(seen[0].input, input, name);
    // view inside input is data for the runtime, not a tool argument.
    await handler(name, {...params, input: {view: 'full'}});
    assert.deepEqual(seen[1].input, {view: 'full'}, name);
    assert.deepEqual(body(await handler(name, {...params, input: {view: 'full'}})).result.omitted, ['proposedTransition'], name);
  }
});

test('real runtime summaries drop only the stored proposedTransition', async t => {
  const {cwd, handler} = await fixture(t);
  const actor = {id: 'operator', role: 'orchestrator'};
  const selection = {messageRef: 'selected', contentHash: 'sha256:' + 'a'.repeat(64)};
  const sourcePath = path.join(cwd, 'plan.md');
  await fs.writeFile(sourcePath, '# Plan\n');
  const descriptors = ['first', 'second'].map(label => ({executable: '/usr/bin/true', args: [label], cwd, env: {}, outputs: []}));
  const task = {
    id: 'T1', paths: [sourcePath], criteria: ['works'], requiredChecks: descriptors, dependencies: [],
    approvalRef: 'approved', approvalVersion: 1, documentVersion: 1, scopeVersion: 0, targetVersion: 1,
  };
  const call = async (name, input, view) => {
    const response = await handler(name, {platform: 'claude', cwd, workflow: 'w1', input, ...(view ? {view} : {})});
    assert.equal(response.isError, false, name);
    return body(response).result;
  };
  const stored = async requestId => {
    const state = await call('arc_status', undefined, 'full');
    return state.state.requests.find(entry => entry.requestId === requestId ?? entry.id === requestId);
  };
  const withoutTransition = ({proposedTransition: _omitted, ...rest}) => rest;

  await call('arc_init', {mode: 'plan', actor, selection});
  const approval = await call('arc_record', {
    requestId: 'approval', expectedRevision: 0, actor,
    evidence: {kind: 'approval', messageRef: 'approved', data: {approvalVersion: 1, documentVersion: 1}},
  });
  assert.equal(approval.decision, 'allow');
  assert.equal(approval.proposedTransition, null);
  assert.deepEqual([approval.view, approval.omitted], ['summary', []]);

  const registration = await call('arc_record', {
    requestId: 'task', expectedRevision: approval.revision, actor,
    evidence: {kind: 'acceptance-evidence', messageRef: 'task', data: {kind: 'task', task}},
  });
  assert.equal(registration.decision, 'allow');
  assert.deepEqual([registration.view, registration.omitted, Object.hasOwn(registration, 'proposedTransition')], ['summary', ['proposedTransition'], false]);
  const status = await call('arc_status', undefined, 'full');
  const changeFingerprint = status.changeFingerprints.tasks.T1;
  const tester = {id: 'fresh-tester', role: 'tester'};
  const checkArguments = descriptor => ({scope: 'task', actor: tester, descriptor, changeFingerprint});
  const checkResult = (arguments_, verdict) => ({
    status: 'succeeded', messageRef: 'tester:' + verdict, data: {...arguments_, taskId: 'T1', verdict},
  });

  const firstArguments = checkArguments(descriptors[0]);
  const firstPrepare = {requestId: 'check-first', expectedRevision: registration.revision, actor, operation: 'check', taskId: 'T1', arguments: firstArguments};
  const prepared = await call('arc_prepare', firstPrepare);
  assert.equal(prepared.decision, 'allow');
  assert.deepEqual([prepared.view, prepared.omitted], ['summary', ['proposedTransition']]);
  const proven = await call('arc_result', {
    requestId: 'result-first', expectedRevision: prepared.revision, actor, intentId: 'check-first', result: checkResult(firstArguments, 'proven'),
  });
  assert.equal(proven.decision, 'allow');
  assert.deepEqual([proven.view, proven.omitted], ['summary', ['proposedTransition']]);

  const secondArguments = checkArguments(descriptors[1]);
  const secondPrepared = await call('arc_prepare', {
    requestId: 'check-second', expectedRevision: proven.revision, actor, operation: 'check', taskId: 'T1', arguments: secondArguments,
  });
  assert.equal(secondPrepared.decision, 'allow');
  const unmet = await call('arc_reconcile', {
    requestId: 'reconcile-second', expectedRevision: secondPrepared.revision, actor, intentId: 'check-second',
    result: checkResult(secondArguments, 'unmet'),
  });
  assert.equal(unmet.decision, 'hold');
  assert.equal(unmet.proposedTransition.check.status, 'failed');
  assert.deepEqual([unmet.view, unmet.omitted], ['summary', []]);

  // Stored decisions: allow minus the transition, hold unchanged.
  for (const [requestId, response, held] of [
    ['task', registration, false], ['check-first', prepared, false], ['result-first', proven, false],
    ['check-second', secondPrepared, false], ['reconcile-second', unmet, true],
  ]) {
    const decision = (await stored(requestId)).decision;
    const {view, omitted, ...summary} = response;
    assert.deepEqual(held ? summary : summary, held ? decision : withoutTransition(decision), requestId);
    assert.deepEqual([view, omitted], ['summary', held ? [] : ['proposedTransition']], requestId);
  }

  const fullStatus = await call('arc_status', undefined, 'full');
  const compact = await call('arc_status', undefined, 'compact');
  assert.deepEqual(compact, compactStatus(fullStatus));
  assert.equal(compact.view, 'compact');
  assert.equal(compact.changeFingerprints.tasks.T1, fullStatus.changeFingerprints.tasks.T1);
  assert.deepEqual(await call('arc_status'), summarizeStatus(fullStatus));

  // A repeated requestId is a replay hold, even when full is requested the second time.
  const replay = await call('arc_prepare', firstPrepare, 'full');
  assert.equal(replay.decision, 'hold');
  assert.deepEqual(replay.ruleIds, ['cooperative.replay']);
  assert.equal(Object.hasOwn(replay, 'view'), false);
});

// ---- input guides ----

const REQUEST_ID = {type: 'string', minLength: 1, maxLength: 128};
const REVISION = {type: 'integer', minimum: 0};
const SHORT = {type: 'string', minLength: 1, maxLength: 256};
const DISPATCH_ID = {type: 'string', minLength: 1, maxLength: 128};
const TEXT = {type: 'string', minLength: 1};
const OBJECT = {type: 'object'};
const PLATFORM = {enum: ['claude', 'codex', 'gemini', 'grok']};
const ENVIRONMENT = {enum: ['codex-cli', 'codex-desktop', 'claude-cli', 'claude-desktop', 'gemini-cli', 'grok-cli']};
const OPERATIONS = ['check', 'review', 'assign-agent', 'accept', 'commit', 'planner-call', 'push', 'merge', 'deploy', 'publish'];
const ROLES = ['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer'];
const MODES = ['task', 'final', 'baseline'];
const FINAL_SCOPES = ['initial', 'shard', 'recheck'];
const EVENTS = ['started', 'completed', 'failed', 'cancelled'];
const ROUTE = ['hostPlatform', 'executionEnvironment'];
const routeProperties = {hostPlatform: PLATFORM, executionEnvironment: ENVIRONMENT};
const resultGuide = {
  type: 'object', additionalProperties: false,
  required: ['requestId', 'expectedRevision', 'actor', 'intentId', 'result'],
  properties: {requestId: REQUEST_ID, expectedRevision: REVISION, actor: OBJECT, intentId: TEXT, result: OBJECT},
};

// Spec 6.3 and 6.4, written out so the test does not import the implementation constants.
const EXPECTED_GUIDES = {
  arc_init: {
    type: 'object', additionalProperties: false, required: ['mode', 'actor', 'selection'],
    properties: {mode: {enum: ['plan']}, actor: OBJECT, selection: OBJECT, planningDepth: {enum: ['Planned', 'Architectural']}},
  },
  arc_record: {
    type: 'object', additionalProperties: false, required: ['requestId', 'expectedRevision', 'actor', 'evidence'],
    properties: {requestId: REQUEST_ID, expectedRevision: REVISION, actor: OBJECT, evidence: OBJECT},
  },
  arc_reconcile: resultGuide,
  arc_prepare: {
    type: 'object', additionalProperties: false, required: ['requestId', 'expectedRevision', 'actor', 'operation'],
    properties: {
      requestId: REQUEST_ID, expectedRevision: REVISION, actor: OBJECT, operation: {enum: OPERATIONS},
      taskId: {type: 'string', minLength: 1, description: 'Omit for a final review.'},
      arguments: {type: 'object', description: 'Operation-specific arguments.'},
    },
  },
  arc_result: resultGuide,
  arc_routing_status: {type: 'object', additionalProperties: false, required: ROUTE, properties: routeProperties},
  arc_prepare_dispatch: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'role', 'expectedRevision', 'requestId', 'taskId'],
    properties: {
      ...routeProperties, role: {enum: ROLES},
      expectedRevision: {type: 'string', minLength: 1, maxLength: 256, description: 'Routing revision string.'},
      requestId: SHORT, taskId: SHORT,
      allowedPaths: {
        type: 'array', items: {type: 'string'},
        description: 'Worktree-relative paths. Required for arc_implementer, optional for arc_tester, otherwise not allowed.',
      },
      toolAccess: OBJECT,
      planRef: {type: 'object', description: 'Required for arc_implementer only.'},
      mode: {enum: MODES, description: 'Required for arc_tester only.'},
      finalScope: {enum: FINAL_SCOPES, description: 'Required for arc_tester with mode final only.'},
      uiSurfaces: {type: 'array', items: {enum: ['web', 'app', 'terminal', 'none']}, description: 'Required for arc_implementer and arc_tester only. Use ["none"] for work without UI. arc_tester accepts other values only with mode final and finalScope initial or recheck.'},
    },
  },
  arc_run_dispatch: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'dispatchId', 'brief'],
    properties: {...routeProperties, dispatchId: DISPATCH_ID, brief: {type: 'string'}},
  },
  arc_observe: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'dispatchId'],
    properties: {
      ...routeProperties, dispatchId: DISPATCH_ID,
      waitMs: {type: 'integer', minimum: 0, maximum: 600000, description: 'Bridge dispatches only. Above the platform limit use the CLI.'},
      event: {enum: EVENTS, description: 'Native dispatches only, where it is required.'},
      nativeAgentId: {type: 'string', minLength: 1, maxLength: 256, description: 'Required with event started only. Use the agent ID returned by the spawn; a placeholder such as pending is denied.'},
      uiEvidence: {type: 'object', description: 'Native UI dispatches with event completed only, where it is required.'},
    },
  },
  arc_pair_open: {
    type: 'object', additionalProperties: false,
    required: [...ROUTE, 'requestId', 'kind', 'recordMode', 'taskId', 'delegatedBy', 'members'],
    properties: {...routeProperties, requestId: DISPATCH_ID, kind: {enum: ['task-fix', 'final-test-fix', 'review-fix', 'draft-questions', 'review-observation']}, recordMode: {enum: ['cooperative', 'pair-only']},
      taskId: TEXT, delegatedBy: OBJECT, members: {type: 'array', items: OBJECT},
      criteria: {type: 'array', items: OBJECT, description: 'Required for the fix kinds, not allowed for draft-questions and review-observation.'},
      checks: {type: 'array', items: OBJECT, description: 'Required for the fix kinds and review-observation, not allowed for draft-questions.'},
      allowedPaths: {type: 'array', items: TEXT, description: 'Worktree-relative paths. An existing directory ends with "/", a file does not. Required for the fix kinds, not allowed for draft-questions and review-observation.'},
      findings: {type: 'array', items: OBJECT, description: 'Required for final-test-fix and review-fix: [{id, severity, verifyVia?}] with severity critical, high, medium or low. verifyVia is tester or direct, for a review-fix with recordMode pair-only.'},
      references: {type: 'array', items: OBJECT, description: 'Required for draft-questions and review-observation: the approved documents as [{path, version, sha256}]. Empty only without an arc_architect answerer.'},
      questionScope: {type: 'object', description: 'Required for draft-questions: {directories, web, checkIds}. directories are worktree-relative and not empty with an arc_scouter, web is a boolean, checkIds is []. Required for review-observation: directories is [], web is false and checkIds holds one or more IDs of checks.'},
      limits: {type: 'object', description: 'Not allowed for review-observation.'}, previousPairId: TEXT},
  },
  arc_pair_status: {
    type: 'object', additionalProperties: false,
    properties: {pairIds: {type: 'array', items: TEXT}, view: TEXT, waitMs: {type: 'integer', minimum: 0, maximum: 570000}},
  },
  arc_pair_control: {
    type: 'object', additionalProperties: false, required: ['pairId', 'requestId', 'action'],
    properties: {pairId: TEXT, requestId: DISPATCH_ID, action: {enum: ['pause', 'resume', 'attach', 'reissue_token', 'cancel']},
      role: TEXT, note: TEXT, extendMinutes: {type: 'integer', minimum: 1, maximum: 60}, dispatchId: DISPATCH_ID, agentId: TEXT},
  },
  arc_resume: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'dispatchId', 'brief'],
    properties: {...routeProperties, dispatchId: DISPATCH_ID, brief: {type: 'string'}},
  },
  arc_cancel: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'dispatchId'],
    properties: {...routeProperties, dispatchId: DISPATCH_ID},
  },
  arc_cleanup_dispatches: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'approvalRef', 'dispatches'],
    properties: {
      ...routeProperties, approvalRef: SHORT,
      dispatches: {type: 'array', minItems: 1, maxItems: 20, items: {type: 'object'}},
    },
  },
  arc_start_host_service: {
    type: 'object', additionalProperties: false, required: [...ROUTE, 'dispatchId'],
    properties: {...routeProperties, dispatchId: DISPATCH_ID},
  },
  arc_ui_skills: {
    type: 'object', additionalProperties: false, required: ['hostPlatform', 'role', 'uiSurfaces'],
    properties: {
      hostPlatform: PLATFORM,
      role: {enum: ['arc_implementer', 'arc_tester']},
      mode: {enum: MODES},
      finalScope: {enum: FINAL_SCOPES},
      uiSurfaces: {type: 'array', items: {enum: ['web', 'app', 'terminal', 'none']}, minItems: 1, uniqueItems: true},
      allowedPaths: {type: 'array', items: {type: 'string'}},
      uiEvidence: {type: ['object', 'null']},
    },
  },
  arc_handoff_record_write: {type: 'object', unevaluatedProperties: true, required: ['content'], properties: {content: {type: 'string', minLength: 1}}},
  arc_handoff_record_save_revision: {
    type: 'object', additionalProperties: false, required: ['sourcePath', 'contentHash', 'name'],
    properties: {sourcePath: {type: 'string'}, contentHash: {type: 'string'}, name: {type: 'string'}},
  },
};
const VIEW_SENTENCE = 'Use view "summary" (default) to omit proposedTransition from allow results or "full" for the complete runtime result. ' +
  'A repeated requestId returns a replay hold, so request "full" on the first call.';
const VIEW_DESCRIPTIONS = {
  arc_status: 'Get workflow status. Use view "summary" (default) for key workflow details, "compact" for the decision, revision, target head and branch, open unresolved entries, in-progress intents, open findings, task statuses and change fingerprints, or "full" for the complete runtime result.',
  arc_ui_skills: 'Prepare UI skill materials for an Implementer or final-mode Tester, or check the returned UI evidence. Read-only.',
  arc_status_batch: 'Get status for 1–20 workflows. Use view "summary" (default), "compact" or "full".',
  arc_prepare: 'Prepare a workflow operation. ' + VIEW_SENTENCE,
  arc_result: 'Record an operation result. ' + VIEW_SENTENCE,
  arc_reconcile: 'Reconcile an operation result with observed evidence. ' + VIEW_SENTENCE,
  arc_record: 'Record workflow evidence. ' + VIEW_SENTENCE,
};

async function startGuideServer(t, loadRuntime) {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-guides-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {...config, port: 0}, readCore: readyCore, loadRuntime,
  });
  t.after(() => server.close());
  return {server, token};
}

const argumentsOf = (tool, input) => ({
  platform: 'claude', cwd: '/workspace',
  ...(Object.hasOwn(tool.inputSchema.properties, 'workflow') ? {workflow: 'w1'} : {}),
  ...(Object.hasOwn(tool.inputSchema.properties, 'slug') ? {slug: 'task'} : {}),
  input,
});

test('tools/list advertises the runtime input guides', async t => {
  const {server, token} = await startGuideServer(t, () => ({executeWorkflowRequest() { return {exitCode: 0, result: {}}; }}));
  const list = await mcpRequest(server, token, 'tools/list');
  const tools = Object.fromEntries(list.result.tools.map(tool => [tool.name, tool]));
  assert.equal(Object.keys(EXPECTED_GUIDES).length, 19);
  for (const [name, guide] of Object.entries(EXPECTED_GUIDES)) {
    assert.deepEqual(tools[name].inputSchema.properties.input, guide, name);
    assert.equal(tools[name].inputSchema.additionalProperties, false, name);
    assert.deepEqual(tools[name].inputSchema.properties.platform, PLATFORM, name);
  }
  assert.equal(Object.hasOwn(tools.arc_handoff_record_write.inputSchema.properties.input, 'additionalProperties'), false);
  for (const [name, description] of Object.entries(VIEW_DESCRIPTIONS)) assert.equal(tools[name].description, description, name);
  assert.deepEqual(tools.arc_cleanup_dispatches.inputSchema.required, ['platform', 'cwd']);
  assert.equal(tools.arc_status.inputSchema.properties.input, undefined);
  assert.deepEqual(tools.arc_status.inputSchema.properties.view, statusViews);
  for (const name of decisionTools) assert.deepEqual(tools[name].inputSchema.properties.view, decisionViews, name);
  assert.deepEqual(tools.arc_status_batch.inputSchema.properties.view, statusViews);
  for (const guide of Object.values(EXPECTED_GUIDES)) assert.doesNotMatch(JSON.stringify(guide), /oneOf|anyOf|allOf|"if"|"then"/);
  const {steps} = tools.arc_batch.inputSchema.properties;
  assert.deepEqual(tools.arc_batch.inputSchema.required, ['platform', 'cwd', 'workflow', 'steps']);
  assert.deepEqual([steps.minItems, steps.maxItems, steps.items.properties.tool.enum], [1, 10, [...BATCH_TOOLS]]);
});

test('HTTP calls pass incomplete input to the runtime', async t => {
  const seen = [];
  const {server, token} = await startGuideServer(t, () => ({
    executeWorkflowRequest({input}) { seen.push(input); return {exitCode: 0, result: {ok: true}}; },
  }));
  const list = await mcpRequest(server, token, 'tools/list');
  const tools = list.result.tools.filter(tool => Object.hasOwn(EXPECTED_GUIDES, tool.name));
  assert.equal(tools.length, 19);
  for (const tool of tools) {
    for (const input of [{}, {bogusKey: 1}]) {
      seen.length = 0;
      const response = (await mcpRequest(server, token, 'tools/call', {name: tool.name, arguments: argumentsOf(tool, input)})).result;
      assert.equal(response.isError, false, tool.name);
      assert.deepEqual(seen, [input], tool.name);
    }
    const invalid = (await mcpRequest(server, token, 'tools/call', {name: tool.name, arguments: argumentsOf(tool, 'x')})).result;
    assert.equal(invalid.isError, true, tool.name);
  }
  const write = tools.find(tool => tool.name === 'arc_handoff_record_write');
  seen.length = 0;
  const extra = {content: '# x', bogusKey: 1};
  const written = (await mcpRequest(server, token, 'tools/call', {name: write.name, arguments: argumentsOf(write, extra)})).result;
  assert.equal(written.isError, false);
  assert.deepEqual(seen, [extra]);
  // The only input that may be left out is the cleanup input.
  const cleanup = tools.find(tool => tool.name === 'arc_cleanup_dispatches');
  const {input: _input, ...withoutInput} = argumentsOf(cleanup, {});
  assert.equal((await mcpRequest(server, token, 'tools/call', {name: cleanup.name, arguments: withoutInput})).result.isError, false);
});

test('workflow guides match validateCooperativeCommand', () => {
  const actor = {id: 'operator', role: 'orchestrator'};
  const result = {status: 'succeeded', messageRef: 'm', data: {}};
  const examples = {
    init: {mode: 'plan', actor, selection: {messageRef: 'm', contentHash: 'sha256:' + 'a'.repeat(64)}},
    record: {requestId: 'r', expectedRevision: 0, actor, evidence: {kind: 'note', messageRef: 'm', data: {}}},
    reconcile: {requestId: 'r', expectedRevision: 0, actor, intentId: 'i', result},
    prepare: {requestId: 'r', expectedRevision: 0, actor, operation: 'check'},
    result: {requestId: 'r', expectedRevision: 0, actor, intentId: 'i', result},
  };
  const optional = {init: {planningDepth: 'Planned'}, prepare: {taskId: 'T1', arguments: {}}};
  const accepts = (command, input) => { try { validateCooperativeCommand({command, input}); return true; } catch { return false; } };
  for (const [command, example] of Object.entries(examples)) {
    const guide = EXPECTED_GUIDES['arc_' + command];
    assert.deepEqual(Object.keys(example).sort(), [...guide.required].sort(), command);
    assert.equal(accepts(command, example), true, command);
    for (const key of guide.required) {
      const {[key]: _removed, ...rest} = example;
      assert.equal(accepts(command, rest), false, command + ' without ' + key);
    }
    assert.equal(accepts(command, {...example, bogusKey: 1}), false, command);
    const extras = optional[command] ?? {};
    assert.deepEqual(Object.keys(extras).sort(), Object.keys(guide.properties).filter(key => !guide.required.includes(key)).sort(), command);
    assert.equal(accepts(command, {...example, ...extras}), true, command);
    if (command === 'init') continue;
    assert.equal(accepts(command, {...example, requestId: 'r'.repeat(128)}), true, command);
    assert.equal(accepts(command, {...example, requestId: 'r'.repeat(129)}), false, command);
    assert.equal(accepts(command, {...example, expectedRevision: 0}), true, command);
    assert.equal(accepts(command, {...example, expectedRevision: -1}), false, command);
  }
  for (const planningDepth of EXPECTED_GUIDES.arc_init.properties.planningDepth.enum) {
    assert.equal(accepts('init', {...examples.init, planningDepth}), true, planningDepth);
  }
  for (const operation of EXPECTED_GUIDES.arc_prepare.properties.operation.enum) {
    assert.equal(accepts('prepare', {...examples.prepare, operation}), true, operation);
  }
});

test('workflow guide values match runtime decisions', async t => {
  const cwd = await createTempGitRepo(t);
  const actor = {id: 'operator', role: 'orchestrator'};
  const selection = {messageRef: 'selected', contentHash: 'sha256:' + 'a'.repeat(64)};
  const run = (command, input) => direct({command, cwd, workflowId: 'w1', input}, {env: {}});
  const unsupported = ({result}) => result.ruleIds?.includes('cooperative.unsupported') ?? false;
  // assign-agent without its arguments also holds as unsupported, with a different reason than an unknown operation.
  const unknownOperation = ({result}) => unsupported({result}) && result.reason === 'Unsupported verification operation';

  const noPlan = await run('init', {mode: 'no-plan', actor, selection});
  assert.equal(unsupported(noPlan), true);
  assert.equal((await run('init', {mode: EXPECTED_GUIDES.arc_init.properties.mode.enum[0], actor, selection})).result.decision, 'allow');

  let sequence = 0;
  const prepare = async operation => {
    const {result: status} = await run('status');
    return run('prepare', {requestId: 'op-' + ++sequence, expectedRevision: status.revision, actor, operation});
  };
  for (const operation of EXPECTED_GUIDES.arc_prepare.properties.operation.enum) {
    assert.equal(unknownOperation(await prepare(operation)), false, operation);
  }
  assert.equal(unknownOperation(await prepare('bogus')), true);
});

const hostEnvironments = DEFAULT_PLATFORM_REGISTRY.platforms.flatMap(platform => platform.executionEnvironments ?? []);

async function routingFields(cwd, command, input) {
  const {result} = await direct({command, cwd, workflowId: command === 'ui-skills' ? undefined : 'w1', input}, {env: {}});
  return result.invalidFields ?? [];
}

test('routing guides match runtime key checks', async t => {
  const cwd = await createTempGitRepo(t);
  const commands = {
    arc_routing_status: 'routing-status', arc_prepare_dispatch: 'prepare-dispatch', arc_run_dispatch: 'run-dispatch',
    arc_observe: 'observe', arc_resume: 'resume', arc_cancel: 'cancel', arc_start_host_service: 'start-host-service', arc_ui_skills: 'ui-skills',
  };
  for (const [name, command] of Object.entries(commands)) {
    const guide = EXPECTED_GUIDES[name];
    const fields = await routingFields(cwd, command, {});
    assert.deepEqual(fields.filter(({expected}) => expected === 'required key').map(({field}) => field).sort(), [...guide.required].sort(), name);
    for (const key of Object.keys(guide.properties)) {
      const keyed = await routingFields(cwd, command, {[key]: 'x'});
      assert.equal(keyed.some(({expected}) => expected === 'key not accepted by this command'), false, name + ' ' + key);
    }
    const bogus = await routingFields(cwd, command, {bogusKey: 1});
    assert.equal(bogus.some(({field, expected}) => field === 'bogusKey' && expected === 'key not accepted by this command'), true, name);
  }
});

test('routing guide values match runtime checks', async t => {
  const cwd = await createTempGitRepo(t);
  const problemsOf = async (command, input, field) => (await routingFields(cwd, command, {...routing, ...input}))
    .filter(entry => entry.field === field && entry.problem !== 'missing').length;
  assert.deepEqual([...ENVIRONMENT.enum].sort(), [...hostEnvironments].sort());
  assert.deepEqual(PLATFORM.enum, [...PLATFORMS]);

  const dispatchGuide = EXPECTED_GUIDES.arc_prepare_dispatch.properties;
  const prepareInput = {requestId: 'q', expectedRevision: 'r'};
  for (const role of dispatchGuide.role.enum) assert.equal(await problemsOf('prepare-dispatch', {...prepareInput, role}, 'role'), 0, role);
  assert.equal(await problemsOf('prepare-dispatch', {...prepareInput, role: 'bogus'}, 'role'), 1);
  for (const mode of dispatchGuide.mode.enum) {
    assert.equal(await problemsOf('prepare-dispatch', {...prepareInput, role: 'arc_tester', uiSurfaces: ['none'], mode}, 'mode'), 0, mode);
  }
  assert.equal(await problemsOf('prepare-dispatch', {...prepareInput, role: 'arc_tester', uiSurfaces: ['none'], mode: 'bogus'}, 'mode'), 1);
  for (const finalScope of dispatchGuide.finalScope.enum) {
    assert.equal(await problemsOf('prepare-dispatch', {...prepareInput, role: 'arc_tester', uiSurfaces: ['none'], mode: 'final', finalScope}, 'finalScope'), 0, finalScope);
  }
  assert.equal(await problemsOf('prepare-dispatch', {...prepareInput, role: 'arc_tester', uiSurfaces: ['none'], mode: 'final', finalScope: 'bogus'}, 'finalScope'), 1);

  const observeGuide = EXPECTED_GUIDES.arc_observe.properties;
  for (const waitMs of [0, 600000]) assert.equal(await problemsOf('observe', {waitMs}, 'waitMs'), 0, String(waitMs));
  for (const waitMs of [-1, 600001]) assert.equal(await problemsOf('observe', {waitMs}, 'waitMs'), 1, String(waitMs));
  for (const event of observeGuide.event.enum) assert.equal(await problemsOf('observe', {event}, 'event'), 0, event);
  assert.equal(await problemsOf('observe', {event: 'bogus'}, 'event'), 1);
  assert.equal(await problemsOf('observe', {nativeAgentId: 'a'.repeat(256)}, 'nativeAgentId'), 0);
  assert.equal(await problemsOf('observe', {nativeAgentId: 'a'.repeat(257)}, 'nativeAgentId'), 1);
});

test('cleanup guide matches the runtime decision', async t => {
  const cwd = await createTempGitRepo(t);
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-cleanup-'));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const env = {HOME: home, CLAUDE_CONFIG_DIR: home, CODEX_HOME: home, GEMINI_CLI_HOME: home, GROK_HOME: home};
  const item = index => ({dispatchId: 'dispatch-' + index, state: 'reserved', updatedAt: '2026-12-14T00:00:00.000Z'});
  const invalid = async input => (await direct({command: 'cleanup-dispatches', cwd, workflowId: 'w1', input}, {env})).result.reasons?.some(({code}) => code === 'invalid_request') ?? false;
  const valid = {...routing, approvalRef: 'approved', dispatches: [item(0)]};
  assert.equal(await invalid(valid), false);
  assert.equal(await invalid({...valid, dispatches: Array.from({length: 20}, (_, index) => item(index))}), false);
  assert.equal(await invalid({...valid, dispatches: []}), true);
  assert.equal(await invalid({...valid, dispatches: Array.from({length: 21}, (_, index) => item(index))}), true);
  for (const key of EXPECTED_GUIDES.arc_cleanup_dispatches.required) {
    const {[key]: _removed, ...rest} = valid;
    assert.equal(await invalid(rest), true, key);
  }
  assert.equal(await invalid({...valid, bogusKey: 1}), true);
});

test('handoff guides match runtime decisions', async t => {
  const cwd = await createTempGitRepo(t);
  const run = (command, input) => direct({command: 'handoff-record ' + command, cwd, slug: 'task', input}, {env: {}});
  assert.equal((await run('write', {content: '# Handoff\n', bogusKey: 1})).result.decision, 'allow');
  for (const input of [{}, {content: ''}]) {
    const failed = await run('write', input);
    assert.equal(failed.exitCode, 1, JSON.stringify(input));
    assert.equal(failed.result.reasonCode, 'handoff_write_failed');
  }
  const source = {sourcePath: path.join(cwd, 'x.md'), contentHash: 'sha256:' + 'a'.repeat(64), name: 'x.v2.md'};
  for (const key of EXPECTED_GUIDES.arc_handoff_record_save_revision.required) {
    const {[key]: _removed, ...rest} = source;
    const failed = await run('save-revision', rest);
    assert.equal(failed.result.message, 'Expected sourcePath, contentHash and name strings', key);
  }
  const extra = await run('save-revision', {...source, bogusKey: 'x'});
  assert.equal(extra.result.message, 'Expected sourcePath, contentHash and name strings');
});
