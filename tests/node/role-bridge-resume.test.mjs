import test from 'node:test';
import {describeDispatch as describeDispatchWith} from './fixtures/dispatch-diagnostics.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {CLAUDE_TARGET, claudeTargetOptions, codexAlias} from './fixtures/bridge-claude-target.mjs';
import {createRoutingFixture, legacyDispatchCases, legacyDispatchFixture, fixturePidFile, supervisorProbe, withDiagnostics, writeOwned} from './role-fixtures.mjs';
import {snapshotWorktree} from '../../lib/runtime/role-observe.mjs';
import {killTracked, trackPid} from './fixtures/pid-guard.mjs';
import {ORIGINAL_PATH, psAvailable, realPs, withPath, writeFailingPs} from './fixtures/ps-stub.mjs';
import {DEFAULT_POLICY} from '../../lib/runtime/role-dispatch-policy.mjs';
import {createLease, readWorktreeRecord, writeWorktreeRecord, removeWorktreeRecord} from '../../lib/runtime/role-dispatch-store.mjs';
import {readLease, writeLease, cancelRequested, listLeases, dispatchDirectory, pruneTerminalLeases} from '../../lib/runtime/role-dispatch-store.mjs';
import {prepareRoleDispatch} from '../../lib/runtime/role-routing.mjs';
import {runBridgeDispatch, recordRoleObservation, resumeRoleDispatch, cancelRoleDispatch} from '../../lib/runtime/role-bridge.mjs';
import {runSupervisor, processStartTime} from '../../lib/runtime/role-supervisor.mjs';
import {bridgeTools, parseCompositeProfile} from '../../lib/runtime/role-bridge-args.mjs';
import {serializeRoleRoutingConfig} from '../../lib/runtime/role-routing-config.mjs';
import {executeWorkflowRequest} from '../../lib/runtime/command.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
import {PAIR_ID, member, pairRecord} from './pair-fixtures.mjs';
import {createPairRecord} from '../../lib/runtime/pair-store.mjs';

const RESUME_PREAMBLE = 'ARC resume: temporary paths from earlier segments may be gone; create new ones under the current $TMPDIR.\n\n';
const TERMINAL = ['completed', 'failed', 'cancelled'];
const policyWith = (over = {}) => ({...DEFAULT_POLICY, probeTimeoutMs: 10000, lockRetryMs: 30000, ...over, gates: {...DEFAULT_POLICY.gates, ...over.gates}});
const hostClaudeGates = {gates: {G2: 'pass'}};
const windowsPolicy = policyWith({gates: {GW1: 'pass'}});
function windowsCheck(result = {ok: true, durationMs: 1, checks: {}}) {
  const calls = [];
  return {calls, windowsSandbox: {osRelease: '10.0.26200', check: async (...args) => {
    calls.push(args);
    if (result instanceof Error) throw result;
    return typeof result === 'function' ? result() : result;
  }}};
}
// On a Windows host a Codex target needs a recent build and the real sandbox check. A test that supervises a Codex target in this process asks
// setup for windowsCodex, and only there these existing arguments open GW1 and pass a fake check. Other hosts get no extra options.
const codexOptions = f => f.windowsCodex ? {policy: windowsPolicy, windowsSandbox: windowsCheck().windowsSandbox} : {};
const codes = result => result.reasons.map(reason => reason.code);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let counter = 0;
const nextId = () => { counter += 1; return `s${counter}`; };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const waitDead = async (pid, ms = 5000) => { const end = Date.now() + ms; while (alive(pid) && Date.now() < end) await sleep(50); return !alive(pid); };

const bases = [];
const cleanup = ctx => {
  if (!ctx.f) return;
  spawnSync('pkill', ['-KILL', '-f', ctx.f.base]);
  for (const entry of ctx.pids) killTracked(entry, 'SIGKILL', {group: true});
};
test.after(() => {
  if (!psAvailable()) {
    console.log('Skipping leftover fixture process check: real ps unavailable (sandbox/PATH)');
    return;
  }
  const list = (realPs(['-axo', 'pid=,command=']).stdout ?? '').split('\n').filter(line => bases.some(base => line.includes(base)) && !line.includes('ps -axo'));
  assert.deepEqual(list, [], 'leftover fixture processes');
});

async function setup(t, options = {}) {
  const adapted = CLAUDE_TARGET && !options.windowsCodex ? claudeTargetOptions(options) : null;
  const {roles = {arc_planner: 'codex'}, hostPlatform = 'claude', limits} = adapted ?? options;
  const ctx = {pids: []};
  t.after(() => cleanup(ctx));
  const f = ctx.f = await createRoutingFixture(t, {roles, hostPlatform, ...(limits ? {limits} : {})});
  bases.push(f.base);
  f.ctx = ctx;
  for (const [name, version] of [['codex', 'codex-cli 0.167.0'], ['claude', '2.1.322 (Claude Code)']]) {
    const cli = f[name] = await f.cli(name, {version}), set = cli.setScenario;
    cli.setScenario = value => set({version, ...value});
  }
  if (adapted) { f.codex = codexAlias(f, roles); f.claudeTarget = true; }
  f.windowsCodex = process.platform === 'win32' && options.windowsCodex === true;
  return f;
}
const claudeSetup = t => setup(t, {roles: {arc_scouter: 'claude'}, hostPlatform: 'codex'});
const prepare = async (f, role, policy = policyWith()) => {
  const result = await prepareRoleDispatch({context: f.context(), assignment: {role, requestId: nextId(), taskId: nextId(), ...(role === 'arc_tester' ? {uiSurfaces: ['none'], mode: 'task'} : {})}, expectedRevision: f.revision, policy: f.claudeTarget ? {...policy, gates: {...policy.gates, ...hostClaudeGates.gates}} : policy, ...codexOptions(f)});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  return result;
};
const run = (f, dispatchId, brief = 'do the task', extra = {}) => runBridgeDispatch({context: f.context(), dispatchId, brief, policy: policyWith(), ...codexOptions(f), ...extra});
const resume = (f, dispatchId, brief = 'continue', extra = {}) => resumeRoleDispatch({context: f.context(), dispatchId, brief, policy: policyWith(hostClaudeGates), ...codexOptions(f), ...extra});
const cancel = (f, dispatchId, extra = {}) => cancelRoleDispatch({context: f.context(), dispatchId, policy: policyWith({cancelGraceMs: 200}), ...extra});
async function settle(f, dispatchId, {ms = 40000} = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const result = await recordRoleObservation({context: f.context(), dispatchId, waitMs: 2000, policy: policyWith()});
    if ([...TERMINAL, 'unknown'].includes(result.routeStatus) || Date.now() > end) return result;
  }
}
async function waitState(f, dispatchId, state, ms = 20000) {
  for (const end = Date.now() + ms; (await readLease(f.claudeHome, dispatchId)).state !== state && Date.now() < end;) await sleep(50);
  return readLease(f.claudeHome, dispatchId);
}
const records = async cli => (await fs.readFile(cli.recordPath, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line));
const supervisorPid = () => process.platform === 'win32' ? process.ppid : process.pid; // win32 supervisors own the record under their launcher pid
const startInProcess = () => async () => ({pid: supervisorPid(), startTime: processStartTime(supervisorPid())});
const THREAD = n => `01a1c596-43f9-77a0-b0bb-${String(n).padStart(12, '0')}`;
const rolloutFile = (f, thread) => ({
  path: path.join(f.codexHome, 'sessions/2026/11/10', `rollout-2026-11-10T00-00-00-${thread}.jsonl`),
  content: [{type: 'session_meta', payload: {id: thread}}, {type: 'turn_context', payload: {model: 'gpt-6-luna', effort: 'low', approval_policy: 'never', sandbox_policy: {type: 'read-only'}}}].map(line => JSON.stringify(line)).join('\n') + '\n'
});
const codexOk = (f, n, extra = {}) => ({events: [{type: 'thread.started', thread_id: THREAD(n)}, {type: 'turn.completed'}], outputFile: 'RESULT TEXT', writes: [rolloutFile(f, THREAD(n))], ...extra});
const claudeTools = f => bridgeTools(parseCompositeProfile('claude', readFileSync(path.join(f.claudeHome, 'agents/arc-routing-scouter.md'))).tools);
const claudeInit = (tools, over = {}) => ({type: 'system', subtype: 'init', session_id: 'sess-1', tools, model: 'claude-haiku-5-5', permissionMode: 'default', ...over});
const claudeResult = (text = 'claude done') => ({type: 'result', subtype: 'success', is_error: false, session_id: 'sess-1', result: text});
const transcript = f => ({path: path.join(f.claudeHome, 'projects/proj/sess-1.jsonl'), content: JSON.stringify({type: 'assistant', output_config: {effort: 'low'}}) + '\n'});
const dirOf = (f, dispatchId) => path.join(f.cwd, '.git/arc/workflows/wf-1/dispatches', dispatchId);
const describeDispatch = (f, dispatchId) => describeDispatchWith(f, dispatchId, readLease);
const mode = async file => (await fs.stat(file)).mode & 0o777;
const flag = (argv, name) => argv[argv.indexOf(name) + 1];

test('legacy dispatch resume holds with reason code', async t => {
  const f = await legacyDispatchFixture(t);
  for (const {hostPlatform, targetPlatform} of legacyDispatchCases) {
    await t.test(hostPlatform, async () => {
      const context = f.context({hostPlatform, executionEnvironment: hostPlatform + '-cli'});
      for (const [role, route, target] of [
        ['arc_qa', 'bridge', targetPlatform],
        ['arc-routing-qa', 'bridge', targetPlatform],
        ['arc_qa', 'native', hostPlatform],
      ]) {
        const dispatchId = [hostPlatform, role, route].join('-');
        const directory = dirOf(f, dispatchId);
        await fs.mkdir(directory, {recursive: true});
        const file = await f.seed({hostPlatform, targetPlatform: target, role, route, dispatchId,
          state: 'completed', sessionId: THREAD(12)});
        const before = await fs.readFile(file);
        let startCount = 0;
        const result = await resumeRoleDispatch({context, dispatchId, brief: 'continue',
          startSupervisor: async () => { startCount += 1; throw Error('Unexpected supervisor launch'); }});
        assert.equal(startCount, 0);
        assert.deepEqual(await fs.readdir(directory), []);
        assert.deepEqual(await fs.readFile(file), before);
        const lease = await readLease(f.claudeHome, dispatchId);
        assert.equal(lease.segment, 0);
        assert.equal(lease.child, null);
        assert.equal(result.decision, 'hold', role);
        assert.deepEqual(codes(result), ['legacy_role_resume_unsupported']);
      }
    });
  }
});

test('AC10 resume keeps tester gate', async t => {
  const f = await setup(t, {roles: {arc_tester: 'codex'}, windowsCodex: true});
  const prepared = await prepareRoleDispatch({
    context: f.context(), assignment: {role: 'arc_tester', uiSurfaces: ['none'], requestId: nextId(), taskId: nextId(), mode: 'final', finalScope: 'initial'},
    expectedRevision: f.revision, policy: policyWith(), ...codexOptions(f),
  });
  assert.equal(prepared.decision, 'allow');
  const {dispatchId} = prepared;
  const scenario = codexOk(f, 25);
  scenario.writes[0].content = scenario.writes[0].content.replace('read-only', 'workspace-write');
  await f.codex.setScenario(scenario);
  const startSupervisor = startInProcess();
  assert.equal((await run(f, dispatchId, 'first segment', {startSupervisor})).decision, 'allow');
  await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, ...codexOptions(f)});
  const completed = await readLease(f.claudeHome, dispatchId);
  assert.equal(completed.state, 'completed');

  assert.equal((await resume(f, dispatchId, 'second segment', {startSupervisor})).decision, 'allow');
  const resumed = await readLease(f.claudeHome, dispatchId);
  assert.equal(resumed.segment, 1);
  assert.deepEqual(resumed.gate, {kind: 'tester', mode: 'final', finalScope: 'initial'});
  assert.deepEqual(resumed.gate, completed.gate);
});

const soon = ms => new Date(Date.now() + ms).toISOString();
const planGateFixture = {kind: 'plan', depth: 'Architectural', approvalRef: 'spec-approval:x@v2', head: 'a'.repeat(40), documents: [
  {kind: 'spec', path: 'docs/s.md', approvedSha256: 'sha256:' + '1'.repeat(64), pendingSha256: null, status: 'ok'},
  {kind: 'plan', path: 'docs/p.md', approvedSha256: 'sha256:' + '1'.repeat(64), pendingSha256: null, status: 'ok'},
]};
const seedWorkflowLease = (f, {dispatchId, role, gate = null, state = 'completed', createdAt, updatedAt, workflowId = 'wf-1', nativeAgentId = 'agent-x'}) => createLease(f.claudeHome, {
  version: 4, targetPlatform: 'claude', dispatchId, workflowId, taskId: dispatchId, requestId: `seed-${dispatchId}`, role, route: 'native',
  hostPlatform: 'claude', executionEnvironment: 'claude-cli', revision: f.revision, profileHash: null, argsDigest: null, state,
  supervisor: null, child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [], resultPath: null,
  segment: 0, nativeAgentId, createdAt, updatedAt, toolAccess: null, gate,
});

async function completedPlanTester(t, extraAssignment = {mode: 'final', finalScope: 'initial'}) {
  const f = await setup(t, {roles: {arc_tester: 'codex'}, windowsCodex: true});
  await seedWorkflowLease(f, {dispatchId: 'impl', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(-120000), updatedAt: soon(-60000)});
  const prepared = await prepareRoleDispatch({
    context: f.context(), assignment: {role: 'arc_tester', uiSurfaces: ['none'], requestId: nextId(), taskId: nextId(), ...extraAssignment},
    expectedRevision: f.revision, policy: policyWith(), ...codexOptions(f),
  });
  assert.equal(prepared.decision, 'allow', JSON.stringify(prepared.reasons));
  const {dispatchId} = prepared;
  const scenario = codexOk(f, 26);
  scenario.writes[0].content = scenario.writes[0].content.replace('read-only', 'workspace-write');
  await f.codex.setScenario(scenario);
  assert.equal((await run(f, dispatchId, 'first segment', {startSupervisor: startInProcess()})).decision, 'allow');
  await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, ...codexOptions(f)});
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'completed');
  return {f, dispatchId};
}

async function assertHeldUnchanged(f, dispatchId, expectedCodes, suffix) {
  const before = await readLease(f.claudeHome, dispatchId);
  const beforeRecord = await readWorktreeRecord(f.claudeHome, dispatchId);
  let starts = 0;
  const result = await resume(f, dispatchId, 'continue', {startSupervisor: async () => { starts += 1; throw Error('Unexpected supervisor launch'); }});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), expectedCodes);
  assert.ok(result.reasons[0].releaseCondition.endsWith(suffix));
  assert.equal(starts, 0);
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), before);
  assert.deepEqual(await readWorktreeRecord(f.claudeHome, dispatchId), beforeRecord);
  await assert.rejects(fs.stat(path.join(dirOf(f, dispatchId), 'segments', String(before.segment + 1))), {code: 'ENOENT'});
}

test('resume AC10 final tester after a fix holds final_scope_mismatch', async t => {
  const {f, dispatchId} = await completedPlanTester(t);
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(30000), updatedAt: soon(60000)});
  await assertHeldUnchanged(f, dispatchId, ['final_scope_mismatch'], ' An Implementer finished after this final Tester was created.');
});

test('resume AC10 final tester in a correction loop holds final_review_loop_active', async t => {
  const {f, dispatchId} = await completedPlanTester(t);
  await seedWorkflowLease(f, {dispatchId: 'reviewer', role: 'arc_reviewer', createdAt: soon(30000), updatedAt: soon(40000)});
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(50000), updatedAt: soon(60000)});
  await assertHeldUnchanged(f, dispatchId, ['final_review_loop_active'], ` Reviewer reviewer started after final Tester ${dispatchId}.`);
});

// Resuming would move the Tester completion past the reservation, so the Reviewer could no longer open a correction loop.
test('resume final tester with a reserved reviewer holds final_review_reserved', async t => {
  const {f, dispatchId} = await completedPlanTester(t);
  await seedWorkflowLease(f, {dispatchId: 'reviewer', role: 'arc_reviewer', state: 'reserved', nativeAgentId: null, createdAt: soon(30000), updatedAt: soon(30000)});
  await assertHeldUnchanged(f, dispatchId, ['final_review_reserved'], ' Reserved Reviewer: reviewer.');
});

test('resume final tester ignores cancelled and other workflow reviewer reservations', async t => {
  const {f, dispatchId} = await completedPlanTester(t);
  const reviewer = {role: 'arc_reviewer', nativeAgentId: null, createdAt: soon(30000), updatedAt: soon(30000)};
  await seedWorkflowLease(f, {...reviewer, dispatchId: 'cancelled-reviewer', state: 'cancelled'});
  await seedWorkflowLease(f, {...reviewer, dispatchId: 'other-reviewer', state: 'reserved', workflowId: 'wf-other'});
  assert.equal((await resume(f, dispatchId, 'continue', {startSupervisor: startInProcess()})).decision, 'allow');
});

test('resume ignores other workflow implementer', async t => {
  const {f, dispatchId} = await completedPlanTester(t);
  await seedWorkflowLease(f, {dispatchId: 'other-fix', role: 'arc_implementer', gate: planGateFixture, workflowId: 'wf-other', createdAt: soon(30000), updatedAt: soon(60000)});
  assert.equal((await resume(f, dispatchId, 'continue', {startSupervisor: startInProcess()})).decision, 'allow');
});

test('resume of task tester in a correction loop is allowed', async t => {
  const {f, dispatchId} = await completedPlanTester(t, {mode: 'task'});
  await seedWorkflowLease(f, {dispatchId: 'final', role: 'arc_tester', gate: {kind: 'tester', mode: 'final', finalScope: 'initial'}, createdAt: soon(10000), updatedAt: soon(20000)});
  await seedWorkflowLease(f, {dispatchId: 'reviewer', role: 'arc_reviewer', createdAt: soon(30000), updatedAt: soon(40000)});
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(50000), updatedAt: soon(60000)});
  assert.equal((await resume(f, dispatchId, 'continue', {startSupervisor: startInProcess()})).decision, 'allow');
});

test('resume segment uses arc_tester 60 minute timeout', async t => {
  const f = await setup(t, {roles: {arc_tester: 'codex'}, windowsCodex: true});
  const {dispatchId} = await prepare(f, 'arc_tester');
  const scenario = codexOk(f, 24);
  scenario.writes[0].content = scenario.writes[0].content.replace('read-only', 'workspace-write');
  await f.codex.setScenario(scenario);
  const options = {codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, ...codexOptions(f)};
  const startSupervisor = startInProcess();
  const originalSetTimeout = globalThis.setTimeout;
  const deadlines = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    if (delay === 60 * 60 * 1000) deadlines.push(delay);
    return originalSetTimeout(callback, delay, ...args);
  });

  assert.equal((await run(f, dispatchId, 'first segment', {startSupervisor})).decision, 'allow');
  await runSupervisor(options);
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'completed');
  assert.deepEqual(deadlines, [3600000]);

  assert.equal((await resume(f, dispatchId, 'second segment', {startSupervisor})).decision, 'allow');
  const resumed = await readLease(f.claudeHome, dispatchId);
  assert.equal(resumed.segment, 1);
  assert.equal(resumed.timeoutMinutes, 60);
  await runSupervisor(options);
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'completed');
  assert.deepEqual(deadlines, [3600000, 3600000]);
});

async function completedClaude(t) {
  const f = await claudeSetup(t);
  await f.claude.setScenario({events: [claudeInit(claudeTools(f)), claudeResult('first')], writes: [transcript(f)]});
  const prepared = await prepare(f, 'arc_scouter', policyWith(hostClaudeGates));
  await run(f, prepared.dispatchId, 'first brief');
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons) + '\n' + await describeDispatch(f, prepared.dispatchId));
  return {f, id: prepared.dispatchId};
}

test('resume preamble stays within 200 bytes', () => {
  assert.ok(Buffer.byteLength(RESUME_PREAMBLE) <= 200);
});

test('resume brief limit includes the preamble', async t => {
  const {f, id} = await completedClaude(t);
  const max = 262144 - Buffer.byteLength(RESUME_PREAMBLE);
  for (const brief of ['', 'a'.repeat(max + 1), '가'.repeat(Math.floor(max / 3) + 1)]) {
    const denied = await resume(f, id, brief);
    assert.equal(denied.decision, 'deny');
    assert.deepEqual(codes(denied), ['invalid_request']);
  }
  const started = await resume(f, id, 'a'.repeat(max));
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const done = await settle(f, id);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  const second = (await records(f.claude)).filter(record => record.argv.includes('-p')).at(-1);
  assert.equal(Buffer.byteLength(second.stdin), 262144);
});

test('resume of completed Claude dispatch runs claude -p --resume <sid> with all flags re-specified and writes segments/1', async t => {
  const {f, id} = await completedClaude(t);
  // Resume never gates on the CLI version, including versions far outside any former range.
  await f.claude.setScenario({version: '9.9.9 (Claude Code)', events: [claudeInit(claudeTools(f)), claudeResult('second')], writes: [transcript(f)]});
  const started = await resume(f, id, 'second brief — 한글');
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  assert.equal(started.routeStatus, 'starting');
  assert.equal(started.segment, 1);
  const done = await settle(f, id);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  const [first, second] = (await records(f.claude)).filter(record => record.argv.includes('-p'));
  assert.equal(first.argv.includes('--resume'), false);
  assert.equal(flag(second.argv, '--resume'), 'sess-1');
  assert.equal(second.argv[0], '-p');
  for (const name of ['--model', '--effort', '--append-system-prompt', '--tools', '--permission-mode']) assert.equal(flag(second.argv, name), flag(first.argv, name), name);
  assert.equal(flag(second.argv, '--effort'), 'low');
  assert.equal(second.stdin, RESUME_PREAMBLE + 'second brief — 한글');
  assert.equal(second.argv.some(arg => arg.includes('second brief')), false);
  const segment = path.join(dirOf(f, id), 'segments/1');
  assert.equal(done.segment ?? (await readLease(f.claudeHome, id)).segment, 1);
  const lease = await readLease(f.claudeHome, id);
  assert.equal(lease.segment, 1);
  assert.equal(lease.resultPath, path.join(segment, 'result.md'));
  assert.equal(await fs.readFile(path.join(segment, 'result.md'), 'utf8'), 'second');
  assert.equal(await fs.readFile(path.join(segment, 'brief.md'), 'utf8'), RESUME_PREAMBLE + 'second brief — 한글');
  if (process.platform !== 'win32') for (const name of ['brief.md', 'events.jsonl', 'result.md']) assert.equal(await mode(path.join(segment, name)), 0o600, name);
  assert.equal(await fs.readFile(path.join(dirOf(f, id), 'result.md'), 'utf8'), 'first', 'segment 0 artifacts stay');
  assert.equal(lease.sessionId, 'sess-1');
});

test('resume of failed Codex dispatch runs exec resume <tid> with -m, model_reasoning_effort and sandbox_mode, without -C or --sandbox', {skip: process.platform === 'win32' && 'needs a detached supervisor, which a test cannot give a fake sandbox check, so on win32 the real check would run; the Codex `exec resume` arguments have no Claude equivalent'}, async t => {
  const f = await setup(t);
  await f.codex.setScenario({events: [{type: 'thread.started', thread_id: THREAD(1)}], exitCode: 1, writes: [rolloutFile(f, THREAD(1))]});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'first');
  const failed = await settle(f, prepared.dispatchId);
  assert.equal(failed.routeStatus, 'failed');
  assert.equal((await readLease(f.claudeHome, prepared.dispatchId)).sessionId, THREAD(1));
  // An unparseable CLI version must not hold resume either.
  await f.codex.setScenario({...codexOk(f, 1), version: 'garbage'});
  const started = await resume(f, prepared.dispatchId, 'again');
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  const second = (await records(f.codex)).at(-1);
  assert.deepEqual(second.argv.slice(0, 4), ['exec', 'resume', THREAD(1), '--json']);
  assert.equal(flag(second.argv, '-m'), 'gpt-6-luna');
  assert.ok(second.argv.includes('model_reasoning_effort="low"'));
  assert.ok(second.argv.includes('sandbox_mode="read-only"'));
  assert.equal(second.argv.includes('-C'), false);
  assert.equal(second.argv.includes('--sandbox'), false);
  assert.equal(second.argv.at(-1), '-');
  assert.equal(second.stdin, RESUME_PREAMBLE + 'again');
  assert.equal(await fs.realpath(second.cwd), await fs.realpath(f.cwd));
  const segment = path.join(dirOf(f, prepared.dispatchId), 'segments/1');
  assert.equal(flag(second.argv, '-o'), path.join(segment, 'result.md'));
  assert.equal(await fs.readFile(path.join(segment, 'result.md'), 'utf8'), 'RESULT TEXT');
  assert.equal((await readLease(f.claudeHome, prepared.dispatchId)).segment, 1);
});

test('P3-T2-resumed-asker: a supervisor that reads the lease before the parent records the next segment still runs that segment', async t => {
  const f = await setup(t);
  await f.codex.setScenario(codexOk(f, 27));
  const {dispatchId} = await prepare(f, 'arc_planner');
  const supervise = () => runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env});
  assert.equal((await run(f, dispatchId, 'first', {startSupervisor: startInProcess()})).decision, 'allow');
  await supervise();
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'completed');

  // resumeRoleDispatch writes the next lease only after this starter returns, so returning after the first read fixes the order.
  let supervised, firstRead;
  const startSupervisor = async () => {
    const leaseFile = path.join(dispatchDirectory(f.claudeHome), `${dispatchId}.json`), readFile = fs.readFile;
    const read = new Promise(resolve => {
      t.mock.method(fs, 'readFile', async (file, ...args) => {
        const bytes = await readFile(file, ...args);
        if (file === leaseFile && firstRead === undefined) { firstRead = JSON.parse(bytes); resolve(); }
        return bytes;
      });
    });
    supervised = supervise();
    await Promise.race([read, supervised]);
    return startInProcess()();
  };
  const started = await resume(f, dispatchId, 'again', {startSupervisor});
  await supervised;
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  assert.deepEqual([firstRead?.segment, firstRead?.state], [0, 'completed'], 'the supervisor read the lease of the previous segment first');
  const lease = await readLease(f.claudeHome, dispatchId), result = path.join(dirOf(f, dispatchId), 'segments/1/result.md');
  assert.deepEqual([lease.state, lease.segment, lease.reasons], ['completed', 1, []]);
  assert.equal(await fs.realpath(lease.resultPath), await fs.realpath(result));
  assert.equal(await fs.readFile(result, 'utf8'), 'RESULT TEXT');
  const calls = await records(f.codex);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].stdin, RESUME_PREAMBLE + 'again');
});
test('resume is denied for reserved, running, unknown and cancelled; held revision_changed after a new revision is active; held execution_identity_unverified without sessionId', withDiagnostics(async (t, subject) => {
  const f = await setup(t);
  subject.f = f;
  const probe = subject.supervisor = supervisorProbe(f.base);
  await f.codex.setScenario({...codexOk(f, 2), hang: true});
  const reserved = await prepare(f, 'arc_planner');
  const before = (await records(f.codex)).length;
  let result = await resume(f, reserved.dispatchId);
  assert.equal(result.decision, 'deny');
  assert.deepEqual(codes(result), ['invalid_request']);
  const running = await prepare(f, 'arc_planner');
  await run(f, running.dispatchId, undefined, probe);
  await waitState(f, running.dispatchId, 'running');
  result = await resume(f, running.dispatchId);
  assert.equal(result.decision, 'deny');
  assert.equal((await cancel(f, running.dispatchId)).routeStatus, 'cancelling');
  assert.equal((await settle(f, running.dispatchId)).routeStatus, 'cancelled');
  result = await resume(f, running.dispatchId);
  assert.equal(result.decision, 'deny', 'cancelled');
  assert.deepEqual(codes(result), ['invalid_request']);
  const unknown = await prepare(f, 'arc_planner');
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, unknown.dispatchId)), state: 'unknown', sessionId: THREAD(2)});
  result = await resume(f, unknown.dispatchId);
  assert.equal(result.decision, 'deny', 'unknown');
  assert.deepEqual(codes(result), ['invalid_request']);
  assert.equal((await records(f.codex)).length, before + 1, 'only the one running child was spawned');

  await f.codex.setScenario(codexOk(f, 3));
  const done = await prepare(f, 'arc_planner');
  await run(f, done.dispatchId, undefined, probe);
  assert.equal((await settle(f, done.dispatchId)).routeStatus, 'completed');
  const completed = await readLease(f.claudeHome, done.dispatchId), count = (await records(f.codex)).length;
  await writeLease(f.claudeHome, {...completed, sessionId: null});
  result = await resume(f, done.dispatchId);
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['execution_identity_unverified']);
  await writeLease(f.claudeHome, completed);
  await fs.writeFile(f.activePath, serializeRoleRoutingConfig({...f.config, revision: 'rev-2'}));
  result = await resume(f, done.dispatchId);
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['revision_changed']);
  assert.equal((await records(f.codex)).length, count, 'no child for held or denied resumes');
  assert.equal((await readLease(f.claudeHome, done.dispatchId)).state, 'completed');
}));

test('resume input cannot carry a session id', async t => {
  const {f, id} = await completedClaude(t);
  const count = (await records(f.claude)).length;
  const {exitCode, result} = await executeWorkflowRequest({
    command: 'resume', cwd: f.cwd, workflowId: 'wf-1',
    input: {hostPlatform: 'codex', executionEnvironment: 'codex-cli', dispatchId: id, brief: 'x', sessionId: 'other'},
  }, {env: f.env});
  assert.equal(exitCode, 2);
  assert.equal(result.decision, 'deny');
  assert.deepEqual(codes(result), ['invalid_request']);
  assert.equal((await records(f.claude)).length, count);
  assert.equal((await readLease(f.claudeHome, id)).segment, 0);
});

test('cancel running dispatch sends SIGTERM to the group and records cancelled only after exit', {skip: process.platform === 'win32' && 'POSIX-only: SIGTERM to a process group (win32 ends the Job, see the T5b-recovery tests)'}, async t => {
  const f = await setup(t);
  const gcFile = path.join(f.base, 'gc.pid');
  await f.codex.setScenario({...codexOk(f, 4), hang: true, grandchild: true, grandchildPidFile: gcFile});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId);
  const running = await waitState(f, prepared.dispatchId, 'running');
  // The fake child writes gc.pid after the supervisor records running; cancel only once the grandchild exists.
  for (const end = Date.now() + 20000; !(await fs.readFile(gcFile, 'utf8').catch(() => '')) && Date.now() < end;) await sleep(25);
  const result = await cancel(f, prepared.dispatchId);
  assert.equal(result.decision, 'allow');
  assert.equal(result.routeStatus, 'cancelling');
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'cancelled', JSON.stringify(done.reasons));
  assert.deepEqual(done.reasons, []);
  assert.equal(alive(running.child.pid), false, 'cancelled is recorded only after the child exit');
  assert.ok(await waitDead(Number(await fs.readFile(gcFile, 'utf8'))), 'grandchild in the group is gone');
  assert.ok(await waitDead((await readLease(f.claudeHome, prepared.dispatchId)).supervisor.pid));
});

test('cancel of TERM-ignoring child escalates to SIGKILL after grace', {skip: process.platform === 'win32' && 'POSIX-only: SIGTERM then SIGKILL escalation (win32 ends the Job in one step)'}, async t => {
  const f = await setup(t);
  await f.codex.setScenario({...codexOk(f, 5), hang: true, ignoreSigterm: true});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess()});
  const graceMs = 2000;
  const finished = runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, graceMs, heartbeatMs: 100});
  const running = await waitState(f, prepared.dispatchId, 'running');
  // The fake child writes the rollout after registering its SIGTERM handler.
  const rolloutPath = rolloutFile(f, THREAD(5)).path;
  for (const end = Date.now() + 20000;;) {
    try {
      await fs.access(rolloutPath);
      break;
    } catch (error) {
      if (error.code !== 'ENOENT' || Date.now() >= end) throw error;
    }
    await sleep(25);
  }
  const begin = Date.now();
  assert.equal((await cancel(f, prepared.dispatchId)).routeStatus, 'cancelling');
  await sleep(100);
  assert.equal(alive(running.child.pid), true, 'SIGTERM alone does not stop the child');
  await finished;
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'cancelled');
  assert.equal(alive(lease.child.pid), false);
  assert.ok(Date.now() - begin >= graceMs, 'KILL only after the grace period');
});

test('cancel is a no-op on terminal and denied on native', async t => {
  const {f, id} = await completedClaude(t);
  const before = await readLease(f.claudeHome, id);
  const result = await cancel(f, id);
  assert.equal(result.decision, 'allow');
  assert.equal(result.routeStatus, 'completed');
  assert.deepEqual(await readLease(f.claudeHome, id), before, 'terminal lease is not rewritten');
  assert.equal(await cancelRequested(f.claudeHome, id), false, 'no cancel marker is left for a terminal dispatch');
  // A native lease is cancellable only while reserved (no child exists); a started native dispatch keeps the existing deny rule.
  const native = await prepare(f, 'arc_planner');
  await recordRoleObservation({context: f.context(), dispatchId: native.dispatchId, event: 'started', nativeAgentId: 'agent-1', policy: policyWith()});
  const denied = await cancel(f, native.dispatchId);
  assert.equal(denied.decision, 'deny');
  assert.deepEqual(codes(denied), ['invalid_request']);
  assert.equal((await readLease(f.claudeHome, native.dispatchId)).state, 'running');
  assert.equal((await cancel(f, 'does-not-exist')).decision, 'deny');
});

test('cancel and the observe cancelled event release a reserved native lease; the same task and role can be prepared again', async t => {
  const f = await setup(t, {roles: {}});
  const assignment = {role: 'arc_planner', requestId: 'native-req-1', taskId: 'native-task'};
  const first = await prepareRoleDispatch({context: f.context(), assignment, expectedRevision: f.revision, policy: policyWith()});
  assert.equal(first.route, 'native');
  const again = await prepareRoleDispatch({context: f.context(), assignment: {...assignment, requestId: 'native-req-2'}, expectedRevision: f.revision, policy: policyWith()});
  assert.equal(again.decision, 'deny');
  assert.deepEqual(codes(again), ['duplicate_dispatch', 'prior_native_lease_unobserved']);
  const cancelled = await cancel(f, first.dispatchId);
  assert.equal(cancelled.decision, 'allow');
  assert.equal(cancelled.routeStatus, 'cancelled');
  assert.equal((await readLease(f.claudeHome, first.dispatchId)).state, 'cancelled');
  const second = await prepareRoleDispatch({context: f.context(), assignment: {...assignment, requestId: 'native-req-2'}, expectedRevision: f.revision, policy: policyWith()});
  assert.equal(second.decision, 'allow', JSON.stringify(second.reasons));
  const viaObserve = await recordRoleObservation({context: f.context(), dispatchId: second.dispatchId, event: 'cancelled', policy: policyWith()});
  assert.equal(viaObserve.decision, 'allow');
  assert.equal(viaObserve.routeStatus, 'cancelled');
  const third = await prepareRoleDispatch({context: f.context(), assignment: {...assignment, requestId: 'native-req-3'}, expectedRevision: f.revision, policy: policyWith()});
  assert.equal(third.decision, 'allow', JSON.stringify(third.reasons));
  const withAgent = await recordRoleObservation({context: f.context(), dispatchId: third.dispatchId, event: 'cancelled', nativeAgentId: 'agent-x', policy: policyWith()});
  assert.equal(withAgent.decision, 'deny');
  assert.equal((await readLease(f.claudeHome, third.dispatchId)).state, 'reserved');
});

test('cancel of an unknown lease keeps its recorded reasons on the cancelled lease', {skip: process.platform === 'win32' && "POSIX-only: cancels a stray child identified by pid and start time; on win32 only a Job confirmed by job.json is ended, so a stray pid stays unknown (see the T5b-recovery tests)"}, async t => {
  const f = await setup(t);
  const child = startStray(f);
  await sleep(200);
  const id = await unknownLease(f, {pid: child.pid, startTime: processStartTime(child.pid)});
  const result = await cancel(f, id);
  assert.equal(result.routeStatus, 'cancelled');
  assert.deepEqual(codes(result), ['terminal_state_unverified']);
  assert.deepEqual((await readLease(f.claudeHome, id)).reasons.map(reason => reason.code), ['terminal_state_unverified']);
});

test('cancel cleans up an orphaned reserved bridge lease under the lock and frees the slot', async t => {
  const f = await setup(t);
  const prepared = await prepare(f, 'arc_planner');
  assert.equal((await readLease(f.claudeHome, prepared.dispatchId)).state, 'reserved');
  const result = await cancel(f, prepared.dispatchId);
  assert.equal(result.decision, 'allow');
  assert.equal(result.routeStatus, 'cancelled');
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'cancelled');
  assert.equal(lease.supervisor, null);
  assert.equal(await cancelRequested(f.claudeHome, prepared.dispatchId), false);
  assert.deepEqual((await listLeases(f.claudeHome)).filter(item => ['reserved', 'starting', 'running', 'unknown'].includes(item.state)), []);
  assert.equal((await run(f, prepared.dispatchId)).decision, 'deny', 'a cancelled lease cannot be run');
  assert.equal((await records(f.codex)).length, 0);
});

async function unknownLease(f, child) {
  const prepared = await prepare(f, 'arc_planner');
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  await writeLease(f.claudeHome, {...lease, state: 'unknown', child, reasons: [{code: 'terminal_state_unverified', releaseCondition: 'x'}]});
  return prepared.dispatchId;
}
const startStray = (f, ignoreTerm = false) => {
  const child = spawn(process.execPath, ['-e', `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ''}setInterval(()=>{},1000)`, f.base], {detached: true, stdio: 'ignore'});
  f.ctx.pids.push(trackPid(child.pid)); child.unref();
  return child;
};

test('cancel of unknown terminates a live child identified by pid and start time, then records cancelled after the group is gone', {skip: process.platform === 'win32' && "POSIX-only: signals a stray child group by pid and start time; win32 cancel needs a job.json that matches the lease (T5b-recovery tests cover the Job path)"}, async t => {
  const f = await setup(t);
  const child = startStray(f, true);
  await sleep(200);
  const id = await unknownLease(f, {pid: child.pid, startTime: processStartTime(child.pid)});
  const result = await cancel(f, id);
  assert.equal(result.routeStatus, 'cancelled', JSON.stringify(result.reasons));
  assert.equal(result.decision, 'allow');
  assert.equal(alive(child.pid), false);
  assert.equal((await readLease(f.claudeHome, id)).state, 'cancelled');
});

test('cancel of unknown keeps unknown when the process cannot be identified, and never signals a reused pid', async t => {
  const f = await setup(t);
  const noChild = await unknownLease(f, null);
  let result = await cancel(f, noChild);
  assert.equal(result.routeStatus, 'unknown');
  assert.equal(result.decision, 'hold');
  assert.equal((await readLease(f.claudeHome, noChild)).state, 'unknown');
  const stray = startStray(f);
  await sleep(200);
  // win32 records the process creation FILETIME as a decimal string (F1-R4: a differing known start time means the launcher is gone).
  const win = process.platform === 'win32';
  const reused = await unknownLease(f, {pid: stray.pid, startTime: win ? '133800000000000000' : 'Mon Jan  1 00:00:00 2001'});
  result = await cancel(f, reused);
  const expected = win ? 'cancelled' : 'unknown';
  assert.equal(result.routeStatus, expected);
  assert.equal(alive(stray.pid), true, 'a process with a different start time is not signalled');
  assert.equal((await readLease(f.claudeHome, reused)).state, expected);
  const gone = await unknownLease(f, {pid: 999999, startTime: 'Mon Jan  1 00:00:00 2001'});
  result = await cancel(f, gone);
  assert.equal(result.routeStatus, 'cancelled', 'an exited pid is observed gone');
});

test('cancel and observe recover recorded services before the role CLI starts', {skip: process.platform === 'win32' && 'POSIX-only: process-group signals, a fake ps census and process.geteuid(); win32 never records host services (D13, J47)'}, async t => {
  const hasRealPs = psAvailable();
  const f = await setup(t, {roles: {arc_tester: 'codex'}});
  const access = fs.access;
  t.mock.method(fs, 'access', (filename, ...args) => {
    if (filename === '/usr/bin/sandbox-exec' || filename === '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') return Promise.resolve();
    return access(filename, ...args);
  });
  const staleStart = 'Mon Jan 1 00:00:00 2001';
  const policy = policyWith({cancelGraceMs: 200});
  for (const mode of ['cancel', 'observe', 'reused leader', 'wrong segment', 'extra key', 'symlink', 'missing', 'pending spawn',
    'cancel live role group', 'observe live role group', 'cancel evidence failure', 'observe evidence failure',
    'cancel supervisor found in census', 'observe supervisor found in census', 'cancel existing evidence', 'observe existing evidence',
    'cancel retained artifact quarantine', 'observe retained anchor quarantine', 'observe transient EPERM after KILL',
    'cancel persistent EPERM after KILL', 'observe transient EPERM before KILL', 'cancel EPERM with live members',
    'cancel incomplete recovery evidence', 'observe verified recovery evidence', 'cancel retained host quarantine before evidence']) {
    await t.test(mode, async t => {
      const observing = mode.startsWith('observe');
      const liveRoleGroup = mode.endsWith('live role group');
      const evidenceFailure = mode.endsWith('evidence failure');
      const supervisorInCensus = mode.endsWith('supervisor found in census');
      const existingEvidence = mode.endsWith('existing evidence');
      const retained = mode.includes('retained');
      const useAnchor = mode.endsWith('anchor quarantine');
      const eperm = mode.includes('EPERM');
      const epermBeforeKill = mode.endsWith('before KILL') || mode.endsWith('with live members');
      const persistentEperm = mode.includes('persistent EPERM') || mode.endsWith('with live members');
      const waitingGroup = mode.endsWith('with live members');
      const recoveryEvidence = mode.endsWith('recovery evidence');
      const verifiedEvidence = mode.includes('verified recovery evidence');
      const retainedHost = mode.endsWith('before evidence');
      const prepared = await prepareRoleDispatch({context: f.context(), assignment: {
        role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: nextId(), taskId: nextId(),
        toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: ['browser-cdp'], envPresets: []},
      }, expectedRevision: f.revision, policy});
      assert.equal(prepared.decision, 'allow', JSON.stringify(prepared.reasons));
      const {dispatchId} = prepared;
      t.after(async () => writeLease(f.claudeHome, {...await readLease(f.claudeHome, dispatchId), state: 'failed'}));
      const started = await run(f, dispatchId, 'crashed service', {policy,
        startSupervisor: async () => ({pid: process.pid, startTime: staleStart})});
      assert.equal(started.routeStatus, 'starting');
      const lease = await readLease(f.claudeHome, dispatchId);
      assert.equal(lease.child, null);
      const directory = path.dirname(lease.resultPath);
      const hostDir = `/private/tmp/arc-host-${dispatchId.slice(0, 8)}`;
      const scratch = `/private/tmp/arc-bridge-${dispatchId.slice(0, 8)}`;
      for (const dir of [hostDir, scratch]) {
        await fs.mkdir(dir, {mode: 0o700});
        t.after(() => removeTree(dir));
      }
      await fs.mkdir(path.join(scratch, 'evidence'));
      await fs.writeFile(path.join(scratch, 'evidence', 'child.txt'), 'from crashed dispatch');
      const previousEvidence = path.join(directory, 'evidence', 'child.txt');
      if (existingEvidence || recoveryEvidence || retainedHost) {
        await fs.mkdir(path.dirname(previousEvidence));
        await fs.writeFile(previousEvidence, 'previous copy');
      }
      const recoveryCopies = async () => (await fs.readdir(directory)).filter(name => name.startsWith('evidence-recovery-')).sort();
      if (recoveryEvidence) {
        const copy = path.join(directory, 'evidence-recovery-fixture');
        await fs.mkdir(copy);
        await fs.writeFile(path.join(copy, 'child.txt'), verifiedEvidence ? 'from crashed dispatch' : 'partial');
      }
      if (evidenceFailure) {
        const open = fs.open;
        t.mock.method(fs, 'open', (filename, ...args) => {
          if (filename === previousEvidence) throw Object.assign(Error('fixture copy failure'), {code: 'EACCES'});
          return open(filename, ...args);
        });
      }
      const identity = async dir => {
        const {dev, ino} = await fs.lstat(dir);
        return {dev, ino};
      };
      const child = startStray(f, !mode.endsWith('before KILL'));
      const roleChild = liveRoleGroup ? startStray(f, true) : null;
      if (roleChild) {
        await writeLease(f.claudeHome, {...lease, state: 'running', child: {pid: roleChild.pid, startTime: staleStart}});
      }
      await sleep(200);
      const startTime = hasRealPs ? await withPath(ORIGINAL_PATH, () => processStartTime(child.pid)) : 'Tue Nov 24 17:24:34 2026';
      assert.ok(startTime && startTime !== staleStart);
      const snapshot = {version: 1, dispatchId, segment: mode === 'wrong segment' ? 1 : lease.segment,
        hostDir: await identity(hostDir), scratch: await identity(scratch), pending: null, services: [
          {id: 'browser-cdp', pid: child.pid, pgid: child.pid, startTime: mode === 'reused leader' ? staleStart : startTime},
        ]};
      if (mode === 'extra key') snapshot.services[0].extra = true;
      if (mode === 'pending spawn') Object.assign(snapshot, {services: [], pending: 'browser-cdp'});
      const filename = path.join(directory, 'host-services.json');
      if (mode === 'symlink') {
        const other = path.join(directory, 'other.json');
        await fs.writeFile(other, JSON.stringify(snapshot), {mode: 0o600});
        await fs.symlink(other, filename);
      } else if (mode !== 'missing') {
        await fs.writeFile(filename, JSON.stringify(snapshot), {mode: 0o600});
      }
      const quarantined = [];
      let retainedPath;
      const anchor = dispatchDirectory(f.claudeHome);
      if (retainedHost) {
        await fs.mkdir(path.join(anchor, `.cleanup-${dispatchId}-${lease.segment}-${path.basename(hostDir)}-fixture`, 'tree'), {recursive: true});
      }
      const sent = [];
      let deniedProbes = 0;
      if (eperm) {
        const kill = process.kill;
        t.mock.method(process, 'kill', (pid, signal) => {
          if (pid === -child.pid) {
            if (signal === 'SIGTERM' || signal === 'SIGKILL') sent.push(signal);
            const phase = epermBeforeKill ? 'SIGTERM' : 'SIGKILL';
            if (signal === 0 && sent.includes(phase) && (persistentEperm || deniedProbes < 2)) {
              deniedProbes++;
              throw Object.assign(Error('fixture EPERM on kill(0)'), {code: 'EPERM'});
            }
          }
          return kill(pid, signal);
        });
      }
      const rename = fs.rename;
      t.mock.method(fs, 'rename', async (from, to) => {
        if (from === scratch || from === hostDir) {
          const atArtifact = to.startsWith(directory + path.sep);
          if (useAnchor && atArtifact) throw Object.assign(Error('different volume'), {code: 'EXDEV'});
          assert.ok(to.startsWith((useAnchor ? anchor : directory) + path.sep));
          const copy = existingEvidence || recoveryEvidence || retainedHost ? (await recoveryCopies())[0] : 'evidence';
          assert.equal(await fs.readFile(path.join(directory, copy, 'child.txt'), 'utf8'), 'from crashed dispatch');
          quarantined.push(from);
          if (retained && from === scratch) retainedPath = to;
        }
        return rename(from, to);
      });
      if (retained) {
        const rm = fs.rm;
        t.mock.method(fs, 'rm', (filename, options) => {
          if (filename === retainedPath) throw Object.assign(Error('fixture quarantine deletion failure'), {code: 'EACCES'});
          return rm(filename, options);
        });
      }
      const recover = () => observing ? recordRoleObservation({context: f.context(), dispatchId, lostMs: 0,
        now: Date.now() + 1000, policy}) : cancel(f, dispatchId, {policy});
      let psPath = ORIGINAL_PATH;
      if (!hasRealPs || supervisorInCensus) {
        // Supply the process census when the sandbox blocks ps, while keeping real group signals.
        await fs.writeFile(path.join(f.base, 'ps'), `#!/usr/bin/env node
const [option, ...args] = process.argv.slice(2);
const start = ${JSON.stringify(startTime)};
const pid = ${child.pid};
if (option === '-A') {
  console.log(${process.pid}, ${process.ppid}, ${process.pid}, ${supervisorInCensus ? JSON.stringify(staleStart) : 'start'}, ${process.geteuid()}, 'S');
  try { process.kill(pid, 0); console.log(pid, ${process.pid}, pid, start, ${process.geteuid()}, 'S'); }
  catch { /* no live group member */ }
} else if (option === '-o' && Number(args[2]) === pid) console.log(start);
else process.exitCode = 1;
`, {mode: 0o700});
        psPath = f.base + path.delimiter + process.env.PATH;
      }
      const result = await withPath(psPath, recover);
      if (eperm) {
        assert.deepEqual(sent, epermBeforeKill ? ['SIGTERM'] : ['SIGTERM', 'SIGKILL']);
        assert.equal(result.hostServiceRecovery, persistentEperm ? 'warning' : 'ok');
        assert.ok(deniedProbes >= (waitingGroup ? 1 : 2), 'waits through denied probes without adding signals');
        if (!waitingGroup) assert.equal(await waitDead(child.pid, 1000), true);
        for (const dir of [hostDir, scratch]) {
          if (persistentEperm) assert.ok((await fs.lstat(dir)).isDirectory());
          else await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
        }
      } else if (recoveryEvidence || retainedHost) {
        assert.equal(await waitDead(child.pid, 1000), true);
        assert.equal(result.hostServiceRecovery, verifiedEvidence ? 'ok' : 'warning');
        assert.deepEqual(await recoveryCopies(), recoveryEvidence ? ['evidence-recovery-fixture'] : []);
        assert.equal(await fs.readFile(previousEvidence, 'utf8'), 'previous copy');
        if (verifiedEvidence) assert.deepEqual(quarantined, [scratch, hostDir]);
        else {
          assert.deepEqual(quarantined, []);
          assert.equal(await fs.readFile(path.join(scratch, 'evidence', 'child.txt'), 'utf8'), 'from crashed dispatch');
        }
      } else if (retained) {
        assert.equal(await waitDead(child.pid, 1000), true);
        assert.equal(result.hostServiceRecovery, 'warning');
        assert.ok(retainedPath);
        assert.ok((await fs.lstat(retainedPath)).isDirectory());
        for (const dir of [hostDir, scratch]) await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
        const retry = await withPath(psPath, () => cancel(f, dispatchId, {policy}));
        assert.equal(retry.hostServiceRecovery, 'warning');
        assert.ok((await fs.lstat(retainedPath)).isDirectory());
        assert.equal((await listLeases(f.claudeHome)).filter(item => item.dispatchId === dispatchId).length, 1);
        assert.deepEqual(await pruneTerminalLeases(f.claudeHome, {retentionMs: Number.MAX_SAFE_INTEGER}), {removed: 0, errors: 0});
      } else if (mode === 'cancel' || mode === 'observe' || existingEvidence) {
        assert.equal(await waitDead(child.pid, 1000), true, `${mode} reaps the TERM-ignoring service group`);
        assert.equal(result.hostServiceRecovery, 'ok');
        assert.deepEqual(quarantined, [scratch, hostDir]);
        for (const dir of [hostDir, scratch]) await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
        assert.equal(await fs.readFile(previousEvidence, 'utf8'), existingEvidence ? 'previous copy' : 'from crashed dispatch');
        if (observing) {
          assert.equal(result.routeStatus, 'unknown');
          assert.deepEqual(codes(result), ['terminal_state_unverified']);
        }
      } else {
        const serviceStopped = liveRoleGroup || evidenceFailure;
        if (serviceStopped) assert.equal(await waitDead(child.pid, 1000), true);
        else assert.equal(alive(child.pid), true);
        assert.equal(result.hostServiceRecovery, 'warning');
        assert.deepEqual(quarantined, []);
        for (const dir of [hostDir, scratch]) assert.ok((await fs.lstat(dir)).isDirectory());
        if (roleChild) assert.equal(alive(roleChild.pid), true);
      }
      if (!observing) {
        // Reaping an auxiliary service does not prove the role CLI's terminal state.
        assert.equal(result.decision, 'hold');
      }
    });
  }
});

test('resume checks the bridge concurrency limit under the lock: others + 1 must fit, and the workflow total is not increased', async t => {
  const f = await setup(t, {limits: {total: 100, concurrent: 2}});
  await f.codex.setScenario(codexOk(f, 11));
  const a = await prepare(f, 'arc_planner');
  await run(f, a.dispatchId);
  assert.equal((await settle(f, a.dispatchId)).routeStatus, 'completed');
  const b = await prepare(f, 'arc_planner'), c = await prepare(f, 'arc_planner');
  const count = (await records(f.codex)).length;
  let result = await resume(f, a.dispatchId);
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['capacity_exhausted']);
  assert.equal((await records(f.codex)).length, count, 'no child for a capacity hold');
  const lease = await readLease(f.claudeHome, a.dispatchId);
  assert.equal(lease.state, 'completed');
  assert.equal(lease.segment, 0);
  assert.equal((await cancel(f, c.dispatchId)).routeStatus, 'cancelled');
  result = await resume(f, a.dispatchId);
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.equal((await settle(f, a.dispatchId)).routeStatus, 'completed');
  assert.equal((await readLease(f.claudeHome, b.dispatchId)).state, 'reserved');
  const g = await setup(t, {limits: {total: 1, concurrent: 1}});
  await g.codex.setScenario(codexOk(g, 12));
  const only = await prepare(g, 'arc_planner');
  await run(g, only.dispatchId);
  assert.equal((await settle(g, only.dispatchId)).routeStatus, 'completed');
  result = await resume(g, only.dispatchId);
  assert.equal(result.decision, 'allow', 'a follow-up segment of the same dispatch does not count against the workflow total');
  assert.equal((await settle(g, only.dispatchId)).routeStatus, 'completed');
});

async function resumableCapacityFixture(t, {windowsCodex = false} = {}) {
  const f = await setup(t, {limits: {total: 100, concurrent: 2}, windowsCodex});
  const prepared = await prepare(f, 'arc_planner');
  const prior = await readLease(f.claudeHome, prepared.dispatchId);
  await writeLease(f.claudeHome, {...prior, state: 'completed', sessionId: 'recorded-session'});
  return {f, prior};
}

test('AC11 resume counts native leases', async t => {
  const {f, prior} = await resumableCapacityFixture(t);
  const items = [];
  for (const updatedAt of ['2026-06-28T00:00:00.000Z', '2026-06-29T00:00:00.000Z']) {
    const {dispatchId} = await prepare(f, 'arc_scouter');
    const native = await readLease(f.claudeHome, dispatchId);
    const {role, route, state, workflowId} = await writeLease(f.claudeHome, {...native, state: 'running'}, {now: Date.parse(updatedAt)});
    items.push({dispatchId, role, route, state, workflowId, updatedAt, cleanupEligible: true});
  }
  const result = await resume(f, prior.dispatchId, 'continue', {startSupervisor: startInProcess()});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['capacity_exhausted']);
  assert.deepEqual(result.blockingDispatches, {total: 2, items});
  assert.equal((await readLease(f.claudeHome, prior.dispatchId)).state, 'completed');
});

test('Windows sandbox hold on a prior segment skips CLI authentication and stale cancellation', async t => {
  const f = await setup(t, {roles: {arc_implementer: 'codex'}});
  const prepared = await prepareRoleDispatch({
    context: f.context(), assignment: {role: 'arc_implementer', requestId: nextId(), taskId: nextId(),
      uiSurfaces: ['none'], allowedPaths: ['src/'], planRef: {depth: 'Scoped', omissionReason: 'test fixture'}},
    expectedRevision: f.revision, policy: policyWith(), hostOs: 'darwin', // prepared as on a POSIX host; win32 is injected at resume, where a closed gate holds Codex
  });
  assert.equal(prepared.decision, 'allow', JSON.stringify(prepared.reasons));
  const {dispatchId} = prepared;
  const reserved = await readLease(f.claudeHome, dispatchId);
  const previous = await writeLease(f.claudeHome, {...reserved, state: 'completed', segment: 2, sessionId: THREAD(12)});
  const staleId = 'stale-windows-resume';
  const stale = await createLease(f.claudeHome, {...reserved, dispatchId: staleId, requestId: staleId,
    workflowId: 'other-workflow', updatedAt: '2020-01-01T00:00:00.000Z'});
  const directory = dirOf(f, dispatchId);
  const priorResult = path.join(directory, 'segments/2/result.md');
  await fs.mkdir(path.dirname(priorResult), {recursive: true});
  await fs.writeFile(priorResult, 'prior segment\n');
  const grokSlot = path.join(f.cwd, '.grok/sandbox.toml');
  await fs.mkdir(path.dirname(grokSlot));
  await fs.writeFile(grokSlot, '# pre-existing profile\n');
  const snapshot = async () => ({
    worktree: await snapshotWorktree(f.cwd),
    grok: await fs.readFile(grokSlot, 'utf8'),
    entries: (await fs.readdir(directory, {recursive: true})).sort(),
    result: await fs.readFile(priorResult, 'utf8'),
    cli: await fs.readFile(fixturePidFile(f.base), 'utf8'),
  });
  const before = await snapshot();
  let starts = 0;
  const launch = hostOs => resume(f, dispatchId, 'continue', {
    hostOs, policy: policyWith({gates: {G2: 'pass', GW1: 'unmeasured'}}), startSupervisor: async () => { starts++; return startInProcess()(); },
  });
  const held = await launch('win32');
  assert.equal(held.decision, 'hold');
  assert.deepEqual(held.reasons, [{
    code: 'platform_sandbox_unmeasured',
    releaseCondition: "Delegating this role to Codex on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.",
  }]);
  assert.equal(held.autoCancelled, undefined);
  assert.equal(starts, 0);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), previous);
  assert.deepEqual(await readLease(f.claudeHome, staleId), stale);

  const resumed = await launch('darwin');
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  assert.equal(starts, 1);
  assert.equal((await readLease(f.claudeHome, dispatchId)).segment, 3);
  assert.equal((await readLease(f.claudeHome, staleId)).state, 'cancelled');
  assert.notEqual(await fs.readFile(fixturePidFile(f.base), 'utf8'), before.cli);
});

test('AC16 resume auto-cancels stale reservations', async t => {
  const {f, prior} = await resumableCapacityFixture(t, {windowsCodex: true});
  const now = Date.parse('2026-06-30T00:00:00.000Z');
  const updatedAt = '2026-06-29T00:00:00.000Z';
  const expected = [];
  for (const [route, role, targetPlatform] of [['bridge', 'arc_planner', 'codex'], ['native', 'arc_scouter', 'claude']]) {
    const dispatchId = `${route}-stale`, workflowId = 'other-workflow';
    await createLease(f.claudeHome, {...prior, dispatchId, requestId: dispatchId, role, route, targetPlatform, workflowId, updatedAt});
    expected.push({dispatchId, role, route, workflowId, updatedAt});
  }
  const result = await resume(f, prior.dispatchId, 'continue', {now, startSupervisor: startInProcess()});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.autoCancelled, expected);
  for (const {dispatchId} of expected) {
    const value = await readLease(f.claudeHome, dispatchId);
    assert.equal(value.state, 'cancelled');
    assert.equal(value.claims.terminal.source, 'stale-reserved-auto-cancel');
  }
});

test('resume segment whose observed session id differs from the lease is unknown with execution_identity_unverified and keeps the recorded session', async t => {
  const {f, id} = await completedClaude(t);
  await f.claude.setScenario({events: [claudeInit(claudeTools(f), {session_id: 'sess-other'}), claudeResult('second')], writes: [transcript(f)]});
  assert.equal((await resume(f, id)).decision, 'allow');
  const done = await settle(f, id);
  assert.equal(done.routeStatus, 'unknown');
  assert.ok(codes(done).includes('execution_identity_unverified'), JSON.stringify(codes(done)));
  const lease = await readLease(f.claudeHome, id);
  assert.equal(lease.sessionId, 'sess-1');
  assert.equal(lease.state, 'unknown');
  assert.equal(lease.claims.identity.level, 'unverified');
  assert.equal(alive(lease.child.pid), false);
  const g = await setup(t);
  await g.codex.setScenario(codexOk(g, 13));
  const p = await prepare(g, 'arc_planner');
  await run(g, p.dispatchId);
  assert.equal((await settle(g, p.dispatchId)).routeStatus, 'completed');
  await g.codex.setScenario(codexOk(g, 14));
  assert.equal((await resume(g, p.dispatchId)).decision, 'allow');
  const second = await settle(g, p.dispatchId);
  assert.equal(second.routeStatus, 'unknown');
  assert.ok(codes(second).includes('execution_identity_unverified'));
  assert.equal((await readLease(g.claudeHome, p.dispatchId)).sessionId, THREAD(13));
});

test('resume of a Codex Scouter dispatch passes top-level --search before exec; Planner resume has none', {skip: process.platform === 'win32' && 'needs a detached supervisor, which a test cannot give a fake sandbox check, so on win32 the real check would run; the Codex top-level --search argument has no Claude equivalent'}, async t => {
  const f = await setup(t, {roles: {arc_scouter: 'codex', arc_planner: 'codex'}});
  await f.codex.setScenario(codexOk(f, 21));
  const scouter = await prepare(f, 'arc_scouter');
  await run(f, scouter.dispatchId);
  assert.equal((await settle(f, scouter.dispatchId)).routeStatus, 'completed');
  assert.equal((await resume(f, scouter.dispatchId)).decision, 'allow');
  assert.equal((await settle(f, scouter.dispatchId)).routeStatus, 'completed');
  const [first, second] = await records(f.codex);
  assert.equal(first.argv[0], '--search');
  assert.deepEqual(second.argv.slice(0, 5), ['--search', 'exec', 'resume', THREAD(21), '--json']);
  await f.codex.setScenario(codexOk(f, 22));
  const planner = await prepare(f, 'arc_planner');
  await run(f, planner.dispatchId);
  assert.equal((await settle(f, planner.dispatchId)).routeStatus, 'completed');
  assert.equal((await resume(f, planner.dispatchId)).decision, 'allow');
  assert.equal((await settle(f, planner.dispatchId)).routeStatus, 'completed');
  const last = (await records(f.codex)).at(-1);
  assert.equal(last.argv.includes('--search'), false);
  assert.deepEqual(last.argv.slice(0, 4), ['exec', 'resume', THREAD(22), '--json']);
});

test('cancel in starting: a live supervisor gets the marker and records cancelled after the child exit; a dead supervisor without child stays starting', async t => {
  const f = await setup(t);
  await f.codex.setScenario({...codexOk(f, 23), hang: true});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess()});
  const starting = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(starting.state, 'starting');
  assert.equal(starting.child, null);
  const result = await cancel(f, prepared.dispatchId);
  assert.equal(result.decision, 'allow');
  assert.equal(result.routeStatus, 'cancelling');
  assert.equal(await cancelRequested(f.claudeHome, prepared.dispatchId), true);
  await runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, graceMs: 200, heartbeatMs: 100});
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'cancelled');
  assert.deepEqual(lease.reasons, []);
  if (lease.child) assert.equal(alive(lease.child.pid), false);
  const orphan = await prepare(f, 'arc_planner');
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, orphan.dispatchId)), state: 'starting', supervisor: {pid: 999999, startTime: 'Mon Jan  1 00:00:00 2001'}});
  const held = await cancel(f, orphan.dispatchId);
  assert.equal(held.decision, 'hold');
  assert.equal(held.routeStatus, 'starting');
  assert.equal((await readLease(f.claudeHome, orphan.dispatchId)).state, 'starting', 'a child that may have started cannot be proven absent');
});

async function completedWorktreeDispatch(t) {
  const f = await setup(t, {roles: {arc_implementer: 'codex'}, limits: {total: 100, concurrent: 2}, windowsCodex: true});
  const scenario = codexOk(f, 25);
  scenario.writes[0].content = scenario.writes[0].content.replace('read-only', 'workspace-write');
  await f.codex.setScenario(scenario);
  const prepared = await prepareRoleDispatch({
    context: f.context(),
    assignment: {role: 'arc_implementer', uiSurfaces: ['none'], planRef: {depth: 'Scoped', omissionReason: 'test fixture'}, requestId: 'req-fixed-b', taskId: 'TB', allowedPaths: ['src/a.js']},
    expectedRevision: f.revision,
    policy: policyWith(),
    ...codexOptions(f),
  });
  assert.equal(prepared.decision, 'allow', JSON.stringify(prepared.reasons));
  const {dispatchId} = prepared;
  const startSupervisor = startInProcess();
  assert.equal((await run(f, dispatchId, 'first segment', {startSupervisor})).routeStatus, 'starting');
  await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, ...codexOptions(f)});
  const lease = await readLease(f.claudeHome, dispatchId);
  assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
  assert.equal(lease.sessionId, THREAD(25));
  return {f, lease, startSupervisor};
}

const invalidSupervisor = async () => ({pid: 2147483000, startTime: 'absent', extra: 1});

test('AC-B2 resume unrecorded start restores the previous record and keeps the terminal lease', {skip: !psAvailable() && 'real ps unavailable (sandbox/PATH)'}, async t => {
  const {f, lease} = await completedWorktreeDispatch(t);
  const {dispatchId} = lease;
  const previous = {version: 1, dispatchId, segment: lease.segment, worktree: '/previous-worktree'};
  await writeWorktreeRecord(f.claudeHome, dispatchId, previous);

  await withPath(ORIGINAL_PATH, async () => {
    const {pid} = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], {detached: true, stdio: 'ignore'});
    assert.ok(pid > 0);
    f.ctx.pids.push(trackPid(pid));
    const startTime = processStartTime(pid);
    assert.ok(startTime);
    const result = await resume(f, dispatchId, 'continue', {startSupervisor: async () => ({pid, startTime, extra: 1})});

    assert.equal(result.decision, 'hold');
    assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
    assert.deepEqual(result.startCleanup, {supervisor: 'killed', worktreeRecord: 'restored'});
    assert.deepEqual(await readLease(f.claudeHome, dispatchId), lease);
    assert.deepEqual(await readWorktreeRecord(f.claudeHome, dispatchId), previous);
    assert.ok(await waitDead(pid), 'supervisor exits within five seconds');
  });
});

test('AC-B2 resume unrecorded start reports unverified when the start time cannot be read', {skip: process.platform === 'win32' && 'POSIX-only: injects a failing ps executable; win32 reads the native process table, not ps'}, async t => {
  const {f, lease} = await completedWorktreeDispatch(t);
  const {dispatchId} = lease;
  const previous = {version: 1, dispatchId, segment: lease.segment, worktree: '/previous-worktree'};
  await writeWorktreeRecord(f.claudeHome, dispatchId, previous);
  const psDir = await fs.mkdtemp(path.join(f.base, 'failing-ps-'));
  writeFailingPs(psDir, path.join(psDir, 'pid'));
  const kill = process.kill;
  const sent = [];
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid === process.pid && signal !== 0) {
      sent.push(signal);
      return true;
    }
    return kill(pid, signal);
  });

  const result = await withPath(`${psDir}${path.delimiter}${process.env.PATH}`, () => resume(f, dispatchId, 'continue', {
    startSupervisor: async () => ({pid: process.pid, startTime: 'Tue Nov 24 17:24:34 2026', extra: 1}),
  }));

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(sent, []);
  assert.deepEqual(result.startCleanup, {supervisor: 'unverified', worktreeRecord: 'restored'});
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), lease);
  assert.deepEqual(await readWorktreeRecord(f.claudeHome, dispatchId), previous);
});

test('AC-B2 resume unrecorded start without a previous record removes the record', async t => {
  const {f, lease} = await completedWorktreeDispatch(t);
  const {dispatchId} = lease;
  await removeWorktreeRecord(f.claudeHome, dispatchId);
  const result = await resume(f, dispatchId, 'continue', {startSupervisor: invalidSupervisor});

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(result.startCleanup, {supervisor: 'not_running', worktreeRecord: 'removed'});
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), lease);
  assert.equal(await readWorktreeRecord(f.claudeHome, dispatchId), null);
});

test('AC-B3 resume record restore failure reports failed', {skip: process.platform === 'win32' ? 'POSIX-only: directory mode 0o500 makes the restore fail' : process.getuid?.() === 0}, async t => {
  let directory;
  const restore = () => directory && fs.chmod(directory, 0o700);
  t.after(restore);
  const {f, lease} = await completedWorktreeDispatch(t);
  const {dispatchId} = lease;
  directory = dispatchDirectory(f.claudeHome);
  const result = await resume(f, dispatchId, 'continue', {
    startSupervisor: async () => {
      await fs.chmod(directory, 0o500);
      return {pid: 2147483000, startTime: 'absent'};
    },
  }).finally(restore);

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(result.startCleanup, {supervisor: 'not_running', worktreeRecord: 'failed'});
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), lease);
});

test('AC-B5 resume retry after an unrecorded start succeeds', async t => {
  const {f, lease, startSupervisor} = await completedWorktreeDispatch(t);
  const {dispatchId} = lease;
  const previous = await readWorktreeRecord(f.claudeHome, dispatchId);
  assert.ok(previous);
  const result = await resume(f, dispatchId, 'continue', {startSupervisor: invalidSupervisor});

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(result.startCleanup, {supervisor: 'not_running', worktreeRecord: 'restored'});
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), lease);
  assert.deepEqual(await readWorktreeRecord(f.claudeHome, dispatchId), previous);
  const retried = await resume(f, dispatchId, 'retry', {startSupervisor});
  assert.equal(retried.decision, 'allow');
  assert.equal(retried.routeStatus, 'starting');
  assert.equal(retried.segment, lease.segment + 1);
});

test('resume holds allowed_paths_overlap while an overlapping bridge writer is active', async t => {
  const {f, lease, startSupervisor} = await completedWorktreeDispatch(t);
  await createLease(f.claudeHome, {
    ...lease, dispatchId: 'fixed-a', requestId: 'req-fixed-a', taskId: 'TA', state: 'running',
    allowedPaths: ['src/'], updatedAt: '2026-01-01T00:00:00.000Z',
  });
  await writeWorktreeRecord(f.claudeHome, 'fixed-a', {segment: 0, worktree: await fs.realpath(f.cwd)});
  const starter = t.mock.fn(startSupervisor);
  const result = await resume(f, lease.dispatchId, 'continue', {startSupervisor: starter});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['allowed_paths_overlap']);
  assert.equal(starter.mock.callCount(), 0);
  assert.deepEqual(await readLease(f.claudeHome, lease.dispatchId), lease);
});

test('resume rewrites the worktree record with the next segment', async t => {
  const {f, lease, startSupervisor} = await completedWorktreeDispatch(t);
  await writeWorktreeRecord(f.claudeHome, lease.dispatchId, {segment: lease.segment, worktree: '/previous-worktree'});
  const started = await resume(f, lease.dispatchId, 'continue', {startSupervisor});
  assert.equal(started.routeStatus, 'starting', JSON.stringify(started.reasons));
  const resumed = await readLease(f.claudeHome, lease.dispatchId);
  assert.equal(resumed.segment, lease.segment + 1);
  assert.deepEqual(await readWorktreeRecord(f.claudeHome, lease.dispatchId), {
    version: 1, dispatchId: lease.dispatchId, segment: resumed.segment, worktree: await fs.realpath(f.cwd),
  });
});

test('resume restores the previous worktree record when the supervisor fails to start', async t => {
  const {f, lease} = await completedWorktreeDispatch(t);
  const previous = {version: 1, dispatchId: lease.dispatchId, segment: lease.segment, worktree: '/previous-worktree'};
  await writeWorktreeRecord(f.claudeHome, lease.dispatchId, previous);
  const starter = t.mock.fn(async () => { throw Error('Supervisor start blocked'); });

  const result = await resume(f, lease.dispatchId, 'continue', {startSupervisor: starter});

  assert.equal(starter.mock.callCount(), 1);
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['host_sandbox_blocked']);
  assert.deepEqual(await readWorktreeRecord(f.claudeHome, lease.dispatchId), previous);
});

test('T5b-failure-reasons: resume keeps only launcher reasons from a failed supervisor start', async t => {
  for (const [reasonCode, expected] of [['launcher_unavailable', 'launcher_unavailable'], ['command_line_too_long', 'command_line_too_long'], ['job_name_conflict', 'host_sandbox_blocked']]) {
    const {f, lease} = await completedWorktreeDispatch(t);
    const result = await resume(f, lease.dispatchId, 'continue', {startSupervisor: async () => { throw Object.assign(Error('start failed'), {reasonCode}); }});
    assert.equal(result.decision, 'hold');
    assert.deepEqual(codes(result), [expected], reasonCode);
  }
});

const WIN_TIME = '133800000000000000';
const WIN_PID = 90000021;
const winJob = id => `Local\\arc-job-${id.slice(0, 8)}-0123456789abcdef`;
function winCancelNative({table = [{pid: WIN_PID, ppid: 1, startTime: WIN_TIME, ownerSid: null}], idsAfterTerminate = [[]]} = {}) {
  const log = [];
  let terminated = false, calls = 0;
  return {log, native: {
    processTable: () => table,
    jobOpen(name) { log.push(['open', name]); return {name}; },
    jobTerminate(job) { log.push(['terminate', job.name]); terminated = true; },
    jobProcessIds: () => terminated ? idsAfterTerminate[Math.min(calls++, idsAfterTerminate.length - 1)] : [WIN_PID, WIN_PID + 1],
  }};
}
async function winLease(f, {record, child = {pid: WIN_PID, startTime: WIN_TIME}} = {}) {
  const id = await unknownLease(f, child);
  const directory = dirOf(f, id);
  await fs.mkdir(directory, {recursive: true});
  if (record !== undefined) {
    const body = record === null ? 'not json' : JSON.stringify({version: 1, dispatchId: id, segment: 0, kind: 'child', jobName: winJob(id), launcherPid: WIN_PID, launcherStartTime: WIN_TIME, ...record});
    await writeOwned(path.join(directory, 'job.json'), body, 0o600);
  }
  return id;
}
const winCancel = (f, id, harness) => cancel(f, id, {hostOs: 'win32', native: harness.native});

test('T5b-recovery: win32 cancel terminates the Job only when job.json matches the lease and the live launcher', async t => {
  const f = await setup(t);
  const id = await winLease(f, {record: {}});
  const harness = winCancelNative({idsAfterTerminate: [[WIN_PID + 1], []]});
  const result = await winCancel(f, id, harness);
  assert.equal(result.routeStatus, 'cancelled', JSON.stringify(result));
  assert.deepEqual(harness.log, [['open', winJob(id)], ['terminate', winJob(id)]]);
  assert.equal((await readLease(f.claudeHome, id)).state, 'cancelled');
});

test('T5b-recovery: win32 cancel never terminates when the launcher identity differs from the record or the table', async t => {
  const cases = [
    ['launcherStartTime differs from the lease', {record: {launcherStartTime: '133800000000000009'}}, {}],
    ['launcherPid differs from the lease', {record: {launcherPid: WIN_PID + 5}}, {}],
    ['the process table has no start time for the pid', {record: {}}, {table: [{pid: WIN_PID, ppid: 1, startTime: null, ownerSid: null}]}],
    ['job.json is missing', {}, {}],
    ['job.json is corrupt', {record: null}, {}],
    ['job.json belongs to another dispatch', {record: {dispatchId: 'other-dispatch'}}, {}],
    ['job.json belongs to another segment', {record: {segment: 1}}, {}],
    ['job.json names a foreign Job', {record: {jobName: 'Local\\someone-else'}}, {}],
  ];
  for (const [label, lease, native] of cases) {
    await t.test(label, async t => {
      const f = await setup(t);
      const id = await winLease(f, lease);
      const harness = winCancelNative(native);
      const result = await winCancel(f, id, harness);
      assert.deepEqual(harness.log, [], 'no Job is opened or terminated');
      assert.equal(result.routeStatus, 'unknown');
      assert.equal((await readLease(f.claudeHome, id)).state, 'unknown');
    });
  }
});

test('F1-R3: prepare holds a Codex target on win32 behind a closed gate before authentication, version checks and lease creation; hostOs is not request input', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex', arc_reviewer: 'codex'}, hostPlatform: 'claude'});
  bases.push(f.base);
  await f.cli('codex', {version: 'codex-cli 0.167.0'});
  const assignment = {role: 'arc_implementer', requestId: nextId(), taskId: nextId(), uiSurfaces: ['none'], allowedPaths: ['src/'], planRef: {depth: 'Scoped', omissionReason: 'test fixture'}};
  const held = await prepareRoleDispatch({context: f.context(), assignment, expectedRevision: f.revision, policy: policyWith({gates: {GW1: 'unmeasured'}}), hostOs: 'win32'});
  assert.equal(held.decision, 'hold', JSON.stringify(held));
  assert.deepEqual(codes(held), ['platform_sandbox_unmeasured']);
  assert.equal(held.reasons[0].releaseCondition, "Delegating this role to Codex on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.");
  assert.equal(held.authentication, null, 'authentication is not probed');
  assert.equal(held.cliVersion, null, 'the version is not probed');
  assert.equal(held.dispatchId, null);
  assert.deepEqual(await listLeases(f.claudeHome), [], 'no lease is reserved');
  // On a POSIX host the same Codex target is not held by this judgement (it only checks that darwin is unaffected).
  const allowed = await prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_reviewer', requestId: nextId(), taskId: nextId()}, expectedRevision: f.revision, policy: policyWith(), hostOs: 'darwin'});
  assert.ok(!codes(allowed).includes('platform_sandbox_unmeasured'), JSON.stringify(allowed.reasons));
  // A target allowed on win32 (Codex host, Claude Reviewer) passes the win32 judgement and reserves a lease.
  const g = await claudeSetup(t);
  const ok = await prepareRoleDispatch({context: g.context(), assignment: {role: 'arc_scouter', requestId: nextId(), taskId: nextId()}, expectedRevision: g.revision, policy: policyWith(hostClaudeGates), hostOs: 'win32'});
  assert.equal(ok.decision, 'allow', JSON.stringify(ok.reasons));
  assert.ok(!codes(ok).includes('platform_sandbox_unmeasured'));
  assert.equal((await listLeases(g.claudeHome)).filter(lease => lease.dispatchId === ok.dispatchId).length, 1, 'the lease is reserved');
  // hostOs is a test seam only: the workflow command rejects it as an input key. The Claude Scouter needs no Windows sandbox check, which this command cannot replace.
  const input = {hostPlatform: 'codex', executionEnvironment: g.context().executionEnvironment, role: 'arc_scouter', expectedRevision: g.revision, requestId: nextId(), taskId: nextId()};
  const control = await executeWorkflowRequest({command: 'prepare-dispatch', cwd: g.cwd, workflowId: 'wf-1', input}, {env: g.env});
  assert.notEqual(control.exitCode, 2, JSON.stringify(control.result));
  const {exitCode, result} = await executeWorkflowRequest({command: 'prepare-dispatch', cwd: g.cwd, workflowId: 'wf-1', input: {...input, requestId: nextId(), hostOs: 'darwin'}}, {env: g.env});
  assert.equal(exitCode, 2);
  assert.equal(result.decision, 'deny');
  assert.deepEqual(codes(result), ['invalid_request']);
});

test('F1-R4: win32 cancel treats a reused launcher pid (different known start time) as gone and ends no process', async t => {
  const reused = {table: [{pid: WIN_PID, ppid: 1, startTime: '133800000000000009', ownerSid: null}]};
  const f = await setup(t);
  const id = await winLease(f, {record: {}});
  const harness = winCancelNative(reused);
  const result = await winCancel(f, id, harness);
  assert.equal(result.routeStatus, 'cancelled', JSON.stringify(result));
  assert.deepEqual(harness.log, [], 'the unrelated process owning the pid is never opened or terminated');
  assert.equal((await readLease(f.claudeHome, id)).state, 'cancelled');
  const g = await setup(t);
  const missing = await winLease(g, {});
  const noRecord = winCancelNative(reused);
  const held = await winCancel(g, missing, noRecord);
  assert.equal(held.jobCleanup, 'warning', 'a reused pid without a trusted job.json still reports the untrusted record');
  assert.deepEqual(noRecord.log, []);
});

test('T5b-recovery: win32 cancel reports a cleanup warning when job.json cannot be trusted for a live launcher', async t => {
  const f = await setup(t);
  const id = await winLease(f, {record: null});
  const result = await winCancel(f, id, winCancelNative());
  assert.equal(result.jobCleanup, 'warning');
  assert.equal(result.decision, 'hold');
});

test('T5b-recovery: win32 cancel stays unknown while the Job still has processes', async t => {
  const f = await setup(t);
  const id = await winLease(f, {record: {}});
  const harness = winCancelNative({idsAfterTerminate: [[WIN_PID + 1]]});
  const result = await winCancel(f, id, harness);
  assert.equal(harness.log.filter(([name]) => name === 'terminate').length, 1);
  assert.equal(result.routeStatus, 'unknown');
  assert.equal((await readLease(f.claudeHome, id)).state, 'unknown');
});

test('T5b-recovery: win32 cancel of a launcher that is already gone needs no Job termination', async t => {
  const f = await setup(t);
  const id = await winLease(f, {record: {}});
  const harness = winCancelNative({table: []});
  const result = await winCancel(f, id, harness);
  assert.equal(result.routeStatus, 'cancelled', JSON.stringify(result));
  assert.deepEqual(harness.log, []);
});

test('T5b-recovery: win32 cancel of a vanished launcher still warns about an untrusted job.json without opening a Job', async t => {
  for (const [label, record, warned] of [['valid record', {}, false], ['missing record', undefined, true], ['corrupt record', null, true], ['supervisor record', {kind: 'supervisor'}, true]]) {
    const f = await setup(t);
    const id = await winLease(f, {record});
    const harness = winCancelNative({table: []});
    const result = await winCancel(f, id, harness);
    assert.equal(result.routeStatus, 'cancelled', label);
    assert.equal(result.jobCleanup, warned ? 'warning' : undefined, label);
    assert.equal(harness.log.filter(([name]) => name === 'open').length, 0, label);
  }
});

// The Windows sandbox check at resume (WC-05). The second Codex role keeps setup from switching to the Claude target on a Windows host.
const windowsCheckFailure = {ok: false, code: 'windows_sandbox_check_failed', message: 'Fixture hold. Failed check: write-everyone (forbidden access succeeded).',
  failed: 'write-everyone', durationMs: 9, checks: {'write-everyone': 'allowed'}};
async function windowsResumeFixture(t) {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_tester: 'codex'}});
  const {dispatchId} = await prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_planner', requestId: nextId(), taskId: nextId()},
    expectedRevision: f.revision, policy: policyWith(), hostOs: 'darwin'});
  const directory = dirOf(f, dispatchId), store = dispatchDirectory(f.claudeHome);
  await writeLease(f.claudeHome, {...await readLease(f.claudeHome, dispatchId), state: 'completed', sessionId: THREAD(40)});
  await writeWorktreeRecord(f.claudeHome, dispatchId, {segment: 0, worktree: await fs.realpath(f.cwd)});
  await fs.mkdir(directory, {recursive: true});
  await fs.writeFile(path.join(directory, 'result.md'), 'first segment\n');
  const snapshot = async () => ({
    store: Object.fromEntries(await Promise.all((await fs.readdir(store)).sort().map(async name => [name, await fs.readFile(path.join(store, name), 'utf8')]))),
    artifacts: (await fs.readdir(directory, {recursive: true})).sort(),
    result: await fs.readFile(path.join(directory, 'result.md'), 'utf8'),
  });
  let starts = 0;
  const launch = (windowsSandbox, extra = {}) => resume(f, dispatchId, 'continue', {hostOs: 'win32', policy: windowsPolicy, windowsSandbox,
    startSupervisor: async () => { starts++; return startInProcess()(); }, ...extra});
  return {f, dispatchId, directory, snapshot, launch, starts: () => starts};
}

test('resume holds without touching the lease or folders', async t => {
  const {f, dispatchId, directory, snapshot, launch, starts} = await windowsResumeFixture(t);
  const before = await snapshot();
  let locked;
  const check = windowsCheck(async () => {
    locked = await fs.stat(path.join(f.claudeHome, 'arc-role-platform-routing.lock')).then(() => true, () => false);
    assert.deepEqual(await snapshot(), before);
    return windowsCheckFailure;
  });
  const held = await launch(check.windowsSandbox);
  assert.equal(held.decision, 'hold');
  assert.deepEqual(held.reasons, [{code: windowsCheckFailure.code, releaseCondition: windowsCheckFailure.message}]);
  assert.equal(check.calls.length, 1);
  assert.equal(locked, true);
  assert.equal(check.calls[0][0].request.kind, 'read-only');
  assert.equal(check.calls[0][0].target.realpath, await fs.realpath(f.cwd));
  assert.equal(starts(), 0);
  assert.deepEqual(await snapshot(), before);

  const thrown = await launch(windowsCheck(Error('broken check')).windowsSandbox);
  assert.deepEqual(codes(thrown), ['windows_sandbox_check_failed']);
  assert.match(thrown.reasons[0].releaseCondition, / Failed check: control \(control failed\)\.$/);
  assert.deepEqual(await snapshot(), before);

  const passed = windowsCheck(), resumed = await launch(passed.windowsSandbox);
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  assert.equal(passed.calls.length, 1);
  assert.equal(starts(), 1);
  assert.equal((await readLease(f.claudeHome, dispatchId)).segment, 1);
  assert.ok((await fs.readdir(path.join(directory, 'segments', '1'))).includes('brief.md'));
});

test('a pair member passes the same Windows sandbox checks', async t => {
  const {f, dispatchId, launch, starts} = await windowsResumeFixture(t);
  await createPairRecord(f.userHome, pairRecord({members: [member('arc_implementer', {dispatchId}), member('arc_tester', {dispatchId: null})]}));
  const failing = windowsCheck(windowsCheckFailure);
  assert.deepEqual(codes(await launch(failing.windowsSandbox)), ['pair_owns_dispatch']);
  assert.equal(failing.calls.length, 0);
  assert.deepEqual(codes(await launch(failing.windowsSandbox, {pairId: PAIR_ID})), ['windows_sandbox_check_failed']);
  assert.equal(failing.calls.length, 1);
  assert.equal(starts(), 0);

  const prepareWith = windowsSandbox => prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_planner', requestId: nextId(), taskId: nextId()},
    expectedRevision: f.revision, policy: windowsPolicy, hostOs: 'win32', windowsSandbox, pairId: PAIR_ID});
  assert.deepEqual(codes(await prepareWith(failing.windowsSandbox)), ['windows_sandbox_check_failed']);
  assert.equal(failing.calls.length, 2);
  const passed = windowsCheck(), prepared = await prepareWith(passed.windowsSandbox);
  assert.equal(prepared.decision, 'allow', JSON.stringify(prepared.reasons));
  const old = {...passed.windowsSandbox, osRelease: '10.0.19045'};
  assert.deepEqual(codes(await runBridgeDispatch({context: f.context(), dispatchId: prepared.dispatchId, brief: 'x', pairId: PAIR_ID, policy: windowsPolicy, hostOs: 'win32', windowsSandbox: old,
    startSupervisor: async () => assert.fail('Unexpected start')})), ['windows_sandbox_unsupported']);

  const resumed = await launch(passed.windowsSandbox, {pairId: PAIR_ID});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  assert.equal(passed.calls.length, 2);
  assert.equal(starts(), 1);
});

test('resume skips the Windows check when a static hold or another reason applies', async t => {
  const {f, snapshot, launch, starts} = await windowsResumeFixture(t);
  const check = windowsCheck(), before = await snapshot();
  assert.deepEqual(codes(await launch(check.windowsSandbox, {policy: policyWith({gates: {GW1: 'unmeasured'}})})), ['platform_sandbox_unmeasured']);
  assert.deepEqual(codes(await launch({...check.windowsSandbox, osRelease: '10.0.19045'})), ['windows_sandbox_unsupported']);
  await f.codex.setScenario({auth: 'unauthorized'});
  assert.deepEqual(codes(await launch(check.windowsSandbox)), ['Unauthorized']);
  assert.equal(check.calls.length, 0);
  assert.equal(starts(), 0);
  assert.deepEqual(await snapshot(), before);
});

test('resume does not call the Windows check on another OS', async t => {
  const {launch} = await windowsResumeFixture(t);
  const check = windowsCheck(windowsCheckFailure);
  const resumed = await launch(check.windowsSandbox, {hostOs: 'darwin'});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  assert.equal(check.calls.length, 0);
});
