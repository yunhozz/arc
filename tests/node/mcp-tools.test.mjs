import assert from 'node:assert/strict';
import crypto, {createHash} from 'node:crypto';
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {runWorkflowCommand} from '../../lib/runtime/cli.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {
  buildRuntimeCorePlan, publishRuntimeCore, readRuntimeCore, runtimeCoreRoot,
} from '../../lib/installer/runtime-core.mjs';
import {COOPERATIVE_RUNTIME_MODULES} from '../../lib/runtime/bootstrap.mjs';
import {createLease, dispatchDirectory, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {PLATFORMS, createToken} from '../../lib/mcp/config.mjs';
import {startArcMcpServer} from '../../lib/mcp/server.mjs';
import {
  CLI_ONLY_COMMANDS, OBSERVE_WAIT_LIMIT_MS, RUNTIME_CORE_MODULES, TOOLS, createRuntimeLoader, createToolHandler,
  readRuntimeCoreState, toolInputSchema,
} from '../../lib/mcp/tools.mjs';
import {createTempGitRepo} from './fixtures/temp-git-repo.mjs';
import {withPath} from './fixtures/ps-stub.mjs';
import {createRoutingFixture} from './role-fixtures.mjs';

const toolNames = [
  'arc_init', 'arc_record', 'arc_status', 'arc_reconcile', 'arc_prepare', 'arc_result',
  'arc_routing_status', 'arc_prepare_dispatch', 'arc_run_dispatch', 'arc_observe', 'arc_resume',
  'arc_cancel', 'arc_cleanup_dispatches', 'arc_start_host_service', 'arc_handoff_record_write',
  'arc_handoff_record_save_revision',
];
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

async function direct(args, io = {}) {
  let output = '';
  const exitCode = await runWorkflowCommand(args, {...io, output: {write: chunk => { output += chunk; }}});
  return {exitCode, result: JSON.parse(output)};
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

test('tool table matches runtime commands', () => {
  assert.equal(TOOLS.length, 16);
  assert.deepEqual(new Set(TOOLS.map(tool => tool.name)), new Set(toolNames));
  assert.deepEqual(TOOLS.find(tool => tool.name === 'arc_handoff_record_save_revision').args.slice(0, 2),
    ['handoff-record', 'save-revision']);
  assert.deepEqual(CLI_ONLY_COMMANDS, []);
});

test('schemas drop dash properties and require the fields in the tool contract', () => {
  const schema = name => toolInputSchema(TOOLS.find(tool => tool.name === name));
  assert.equal(Object.hasOwn(schema('arc_status').properties, 'input'), false);
  assert.equal(Object.hasOwn(schema('arc_handoff_record_write').properties, 'workflow'), false);
  assert.deepEqual(schema('arc_handoff_record_write').required, ['platform', 'cwd', 'slug', 'input']);
  assert.deepEqual(schema('arc_routing_status').required, ['platform', 'cwd', 'input']);
  assert.deepEqual(schema('arc_cleanup_dispatches').required, ['platform', 'cwd']);
  assert.deepEqual(schema('arc_status'), {
    type: 'object', additionalProperties: false, required: ['platform', 'cwd', 'workflow'],
    properties: {
      platform: {enum: ['claude', 'codex', 'gemini', 'grok']},
      cwd: {type: 'string', minLength: 1},
      workflow: {type: 'string'},
      view: {enum: ['summary', 'full']},
    },
  });
  for (const name of toolNames.filter(name => name !== 'arc_status')) {
    assert.equal(schema(name).additionalProperties, false, name);
    assert.equal(Object.hasOwn(schema(name).properties, 'view'), false, name);
  }
});

test('status summarizes a large runtime result by default and with explicit summary', async () => {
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
    runWorkflowCommand(args, {output}) {
      assert.deepEqual(args, ['status', '--cwd', '/workspace', '--workflow', 'w1']);
      output.write(raw + '\n');
      return 3;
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
});

test('MCP advertises the status view and rejects view on other tools', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-status-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {...config, port: 0, packageVersion: '0.8.0'}, readCore: readyCore,
    loadRuntime: () => ({runWorkflowCommand(args, {output}) { output.write('{"state":{}}\n'); return 0; }}),
  });
  try {
    const request = async (method, params) => {
      const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
        method: 'POST', headers: {
          Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
      });
      const text = await response.text();
      return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
        ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
    };
    const call = (name, args) => request('tools/call', {name, arguments: args});
    const rejected = await call('arc_init', {...params, input: {}, view: 'summary'});
    assert.equal(rejected.result.isError, true);
    assert.match(rejected.result.content[0].text, /parameter validation failed: view:/);
    const invalid = await call('arc_status', {...params, view: 'unknown'});
    assert.equal(invalid.result.isError, true);
    assert.match(invalid.result.content[0].text, /parameter validation failed: view:/);

    const list = await request('tools/list');
    const status = list.result.tools.find(tool => tool.name === 'arc_status');
    assert.match(status.description, /summary.*default.*full/i);
    const summary = await call('arc_status', {...params, view: 'summary'});
    assert.deepEqual(body(summary.result), {exitCode: 0, result: {state: {}, view: 'summary', omitted: []}});
    const full = await call('arc_status', {...params, view: 'full'});
    assert.deepEqual(body(full.result), {exitCode: 0, result: {state: {}}});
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
  const directCall = (command, options, input) => {
    const args = [...command.split(' '), '--cwd', cwd];
    if (options.workflow) args.push('--workflow', options.workflow);
    if (options.slug) args.push('--slug', options.slug);
    if (input !== undefined) args.push('--input', '-');
    const io = input === undefined ? {env} : {env, input: JSON.stringify(input)};
    return direct(args, io);
  };
  const mcpCall = async (command, options, input) => {
    const name = 'arc_' + command.replaceAll(/[- ]/g, '_');
    const response = await handler(name, {platform: 'claude', cwd, ...options, ...(input === undefined ? {} : {input})});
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
      ...native, dispatchId: 'host-service', role: 'arc_tester', gate: {kind: 'tester', mode: 'task'},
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

    await allow('handoff-record write', slug, {content: '# Handoff\n'});
    await allow('handoff-record save-revision', slug, {sourcePath, contentHash, name: 'plan.v2.md'});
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
  const run = t.mock.fn(async (args, io) => { io.output.write('{"ok":true}\n'); return 0; });
  const loadRuntime = t.mock.fn(async () => ({runWorkflowCommand: run}));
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
  const runWorkflowCommand = async (args, io) => {
    if (args[0] === 'observe') await new Promise(resolve => setTimeout(resolve, 200));
    order.push(args[0]);
    io.output.write('{"workflowId":"w1"}\n');
    return 0;
  };
  const handler = stubHandler({
    loadRuntime: async () => ({runWorkflowCommand}),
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
    const expected = await direct(['observe', '--cwd', cwd, '--workflow', 'w1', '--input', '-'], {
      input: JSON.stringify(input), env,
    });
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
    ['runtime_threw', config, async () => ({runWorkflowCommand: reject})],
    ['runtime_output_invalid', config, async () => ({runWorkflowCommand: () => 0})],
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

test('runtime output shapes require exactly one JSON object line', async () => {
  for (const raw of ['{}\n{}\n', '', 'x', '[]\n', 'null\n', '{\n"x":1\n}\n', '{}\n\n']) {
    const loadRuntime = async () => ({runWorkflowCommand: (args, {output}) => { output.write(raw); return 0; }});
    const response = await stubHandler({loadRuntime})('arc_status', params);
    assert.equal(response.isError, true, JSON.stringify(raw));
    assert.equal(body(response).serverError.code, 'runtime_output_invalid');
  }
});

test('status preserves the CLI error result and runtime exit 1 is not isError', async t => {
  const {cwd, env, handler} = await fixture(t);
  const response = await handler('arc_status', {...params, cwd});
  assert.equal(response.isError, false);
  assert.equal(body(response).exitCode, 1);
  assert.deepEqual(body(response).result.ruleIds, ['cooperative.error']);
  assert.deepEqual(body(response), await direct(['status', '--cwd', cwd, '--workflow', 'w1'], {env}));
});

test('cleanup without input sends empty string and status omits io.input', async t => {
  const {cwd, env} = await fixture(t);
  const run = t.mock.fn(runWorkflowCommand);
  const handler = stubHandler({readConfig: readConfigOf({...config, env}), loadRuntime: async () => ({runWorkflowCommand: run})});
  const response = await handler('arc_cleanup_dispatches', {platform: 'claude', cwd});
  assert.equal(run.mock.calls[0].arguments[1].input, '');
  assert.deepEqual(body(response), await direct(['cleanup-dispatches', '--cwd', cwd, '--input', '-'], {input: '', env}));
  await handler('arc_status', {...params, cwd});
  assert.equal(Object.hasOwn(run.mock.calls[1].arguments[1], 'input'), false);
});

test('CLI_ONLY_COMMANDS deny shape', async t => {
  const loadRuntime = t.mock.fn(() => { throw Error('Unexpected runtime load'); });
  const handler = stubHandler({loadRuntime, cliOnly: ['status']});
  const response = await handler('arc_status', params);
  assert.equal(loadRuntime.mock.callCount(), 0);
  assert.equal(response.isError, false);
  const {exitCode, result} = body(response);
  assert.equal(exitCode, 2);
  assert.equal(result.workflowId, 'w1');
  assert.equal(result.decision, 'deny');
  assert.equal(result.reasonCode, 'mcp_cli_only_command');
  assert.ok(result.message);
});

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

// A small valid core: every cooperative module present, hashes computed with the installer's rules.
function writeSyntheticCore(userHome, {version = '0.8.0', salt = 'a', mutate = () => {}} = {}) {
  const root = runtimeCoreRoot(userHome);
  rmSync(root, {recursive: true, force: true});
  const files = new Map();
  for (const name of COOPERATIVE_RUNTIME_MODULES) {
    files.set(name, name === 'cli.mjs'
      ? `// ${salt}\nexport function runWorkflowCommand(args, io) { io.output.write(JSON.stringify({args, env: io.env}) + '\\n'); return 0; }\n`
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

test('runtime loader imports the core cli once per process', async t => {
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
    pathToFileURL(path.join(userHome, '.arc', 'runtime', 'cli.mjs')).href);
  assert.equal(load.loadedRuntimeHash(), manifest.runtimeHash);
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
    assert.equal(String(url.href), pathToFileURL(path.join(userHome, '.arc', 'runtime', 'cli.mjs')).href);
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
    ...list('COOPERATIVE_COMMANDS'), ...list('ROUTING_COMMANDS'),
    ...list('HANDOFF_RECORD_COMMANDS').map(name => `handoff-record ${name}`),
  ]);
  const actual = new Set(TOOLS.map(tool => tool.args.join(' ')));
  assert.deepEqual(actual, expected);
  for (const args of TOOLS.map(tool => tool.args)) {
    const {result} = await direct(args, {input: '{}', env: {}});
    const message = JSON.stringify(result);
    assert.doesNotMatch(message, /Expected workflow command/);
    assert.doesNotMatch(message, /Expected handoff-record write/);
  }
});
