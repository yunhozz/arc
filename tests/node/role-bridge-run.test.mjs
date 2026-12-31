import {killTracked, trackPid} from './fixtures/pid-guard.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
import test from 'node:test';
import {describeDispatch as describeDispatchWith} from './fixtures/dispatch-diagnostics.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync, {readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {createHash, randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import childProcess, {execFileSync, spawn, spawnSync} from 'node:child_process';
import {CLAUDE_TARGET, claudeTargetOptions, codexAlias} from './fixtures/bridge-claude-target.mjs';
import {createRoutingFixture, fakeCliFile, FAKE_CODEX_APP_SERVER, fixturePidFile, installScriptCli, mkdirOwned, supervisorProbe, withDiagnostics, writeOwned} from './role-fixtures.mjs';
import {snapshotWorktree} from '../../lib/runtime/role-observe.mjs';
import {ORIGINAL_PATH, psAvailable, realPs, withPath, writeFailingPs} from './fixtures/ps-stub.mjs';
import {DEFAULT_POLICY, reason} from '../../lib/runtime/role-dispatch-policy.mjs';
import {createLease, readWorktreeRecord, writeWorktreeRecord, staleReservedLease, cleanupEligibleLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {readLease, writeLease, requestCancel, cancelRequested, readHeartbeat, writeHeartbeat, listLeases, dispatchDirectory, NON_TERMINAL_STATES as NON_TERMINAL} from '../../lib/runtime/role-dispatch-store.mjs';
import {prepareRoleDispatch, withRoutingLock} from '../../lib/runtime/role-routing.mjs';
import {runBridgeDispatch, resumeRoleDispatch, recordRoleObservation, cancelRoleDispatch} from '../../lib/runtime/role-bridge.mjs';
import {bridgeChildEnvironment, buildBridgeInvocation, prepareCommandTool, readJobRecord, runSupervisor, startSupervisor, processAlive, processStartTime, terminateRecordedJob} from '../../lib/runtime/role-supervisor.mjs';
import {JOB_NAME_CONFLICT_EXIT, createJobName, loadRuntimeNative, jobOpen, jobProcessIds, jobTerminate, launcherInvocation, processTable, resolveRuntimeExecutable} from '../../lib/runtime/host-native.mjs';
import {executeWorkflowRequest, runWorkflowCommand} from '../../lib/runtime/command.mjs';
import {argsDigest, bridgeTools, parseCompositeProfile, windowsSandboxArgs, windowsSandboxRequest} from '../../lib/runtime/role-bridge-args.mjs';
import {COMMAND_TOOL_NAME, readCommandPolicy} from '../../lib/runtime/sandbox-command-server.mjs';
import * as scratchApi from '../../lib/runtime/tool-access.mjs';
import {startHostService} from '../../lib/runtime/host-service.mjs';
import {render as renderGrok, renameForRouting as renameGrok} from '../../lib/platforms/formats/grok-markdown.mjs';

const RESUME_PREAMBLE = 'ARC resume: temporary paths from earlier segments may be gone; create new ones under the current $TMPDIR.\n\n';
const TERMINAL = ['completed', 'failed', 'cancelled'];
const SECRET = 'sk-test-SECRET-0123456789abcdef';
const REAL_PS_SKIP = 'real ps unavailable (sandbox/PATH): identity tests use tests/fixtures/bin/ps stub';
const policyWith = (over = {}) => ({...DEFAULT_POLICY, probeTimeoutMs: 10000, lockRetryMs: 30000, ...over, gates: {...DEFAULT_POLICY.gates, ...over.gates}});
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
const DETACHED_CODEX_SKIP = process.platform === 'win32' && 'needs a detached supervisor, which a test cannot give a fake sandbox check, so on win32 the real check would run';
const HOST_SERVICE_SKIP = process.platform === 'win32' && 'host services are held on win32 (D13), and this fixture drives the macOS sandbox-exec start path under /private/tmp';
const HOST_PATH_PRESET_SKIP = process.platform === 'win32' && 'tool access presets that read a host path (gradle, cargo, pnpm) are unmeasured on win32, so prepare already holds them';
const codes = result => result.reasons.map(reason => reason.code);
const invalidOf = result => (result.invalidFields ?? []).map(({field, problem, expected}) => [field, problem, expected]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let counter = 0;
const nextId = () => { counter += 1; return `r${counter}`; };

const bases = [];
const cleanup = ctx => {
  if (!ctx.f) return;
  spawnSync('pkill', ['-KILL', '-f', ctx.f.base]);
  for (const entry of ctx.pids ?? []) killTracked(entry);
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
  const {roles = {arc_planner: 'codex'}, hostPlatform = 'claude', limits, codexScenario = {}, claudeScenario = {}} = adapted ?? options;
  const ctx = {pids: []};
  t.after(() => cleanup(ctx));
  const f = ctx.f = await createRoutingFixture(t, {roles, hostPlatform, ...(limits ? {limits} : {})});
  bases.push(f.base);
  f.ctx = ctx;
  // Every scenario keeps a fixed reported version; the version is informational and never changes the pre-start decision.
  for (const [name, version, scenario] of [['codex', 'codex-cli 0.167.0', codexScenario], ['claude', '2.1.322 (Claude Code)', claudeScenario]]) {
    const cli = f[name] = await f.cli(name, {version, ...scenario}), set = cli.setScenario;
    cli.setScenario = value => set({version, ...value});
  }
  if (adapted) { f.codex = codexAlias(f, roles); f.claudeTarget = true; }
  f.windowsCodex = process.platform === 'win32' && options.windowsCodex === true;
  return f;
}
const hostBase = f => f.claudeTarget ? {hostPlatform: 'codex', executionEnvironment: 'codex-cli'} : {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
const hostClaudeGates = {gates: {G2: 'pass'}};
// hostOs only reaches prepareRoleDispatch as a test seam; the workflow command never accepts it.
const prepare = async (f, role, {extra = {}, policy = policyWith(), context, hostOs, windowsSandbox} = {}) => {
  const result = await prepareRoleDispatch({context: context ?? f.context(), assignment: {role, requestId: nextId(), taskId: nextId(), ...(role === 'arc_implementer' ? {uiSurfaces: ['none'], allowedPaths: ['src/'], planRef: {depth: 'Scoped', omissionReason: 'test fixture'}} : role === 'arc_tester' ? {uiSurfaces: ['none'], mode: 'task'} : {}), ...extra}, expectedRevision: f.revision, policy: f.claudeTarget ? {...policy, gates: {...policy.gates, ...hostClaudeGates.gates}} : policy, ...(hostOs ? {hostOs} : {}), ...(windowsSandbox ? {windowsSandbox} : {}), ...codexOptions(f)});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  return result;
};
const run = (f, dispatchId, brief = 'do the task', extra = {}) => runBridgeDispatch({context: extra.context ?? f.context(), dispatchId, brief, policy: policyWith(), ...codexOptions(f), ...extra});
async function settle(f, dispatchId, {ms = 40000, context} = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const result = await recordRoleObservation({context: context ?? f.context(), dispatchId, waitMs: 2000, policy: policyWith()});
    if ([...TERMINAL, 'unknown'].includes(result.routeStatus) || Date.now() > end) return result;
  }
}
const records = async cli => (await fs.readFile(cli.recordPath, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const waitDead = async (pid, ms = 5000) => { const end = Date.now() + ms; while (alive(pid) && Date.now() < end) await sleep(50); return !alive(pid); };

const THREAD = n => `01a1c596-43f9-77a0-b0bb-${String(n).padStart(12, '0')}`;
const rolloutFile = (f, thread, {sandbox = 'read-only', model = 'gpt-6-luna', effort = 'low', approval = 'never', delegate = false} = {}) => ({
  path: path.join(f.codexHome, 'sessions/2026/11/10', `rollout-2026-11-10T00-00-00-${thread}.jsonl`),
  content: [
    {type: 'session_meta', payload: {id: thread}},
    {type: 'turn_context', payload: {model, effort, approval_policy: approval, sandbox_policy: {type: sandbox}}},
    ...(delegate ? [{type: 'response_item', payload: {type: 'function_call', name: 'spawn_agent'}}] : [])
  ].map(line => JSON.stringify(line)).join('\n') + '\n'
});
const codexEvents = (thread, tail = [{type: 'turn.completed'}]) => [{type: 'thread.started', thread_id: thread}, ...tail];
const codexOk = (f, n, extra = {}, rollout = {}) => { const {writes = [], ...rest} = extra; return {events: codexEvents(THREAD(n)), outputFile: 'RESULT TEXT', ...rest, writes: [rolloutFile(f, THREAD(n), rollout), ...writes]}; };

const claudeTools = (f, suffix) => parseCompositeProfile('claude', readFileSync(path.join(f.claudeHome, `agents/arc-routing-${suffix}.md`))).tools;
const claudeInit = (tools, over = {}) => ({type: 'system', subtype: 'init', session_id: 'sess-1', tools, model: 'claude-haiku-5-5', permissionMode: 'default', ...over});
const claudeResult = (over = {}) => ({type: 'result', subtype: 'success', is_error: false, session_id: 'sess-1', result: 'claude done', ...over});
const transcript = (f, session = 'sess-1', effort = 'low') => ({path: path.join(f.claudeHome, 'projects/proj', `${session}.jsonl`), content: JSON.stringify({type: 'assistant', output_config: {effort}}) + '\n'});
const claudeSetup = (t, over = {}) => setup(t, {roles: {arc_scouter: 'claude'}, hostPlatform: 'codex', ...over});
const artifactOf = result => path.dirname(result.resultPath);
const dirOf = (f, dispatchId) => path.join(f.cwd, '.git/arc/workflows/wf-1/dispatches', dispatchId);
const gitIn = (f, ...args) => { const r = spawnSync('git', ['--no-optional-locks', ...args], {cwd: f.cwd, encoding: 'utf8'}); if (r.status !== 0) throw Error(r.stderr); return r.stdout; };
const mode = async file => (await fs.stat(file)).mode & 0o777;
// An in-process supervisor is registered under its launcher (parent) pid on win32, the pid it recognises as its own record.
const supervisorPid = () => process.platform === 'win32' ? process.ppid : process.pid;
const startInProcess = f => async () => ({pid: supervisorPid(), startTime: processStartTime(supervisorPid())});

for (const mismatch of [false, true]) {
  const name = mismatch
    ? 'AC-B1 run-dispatch unrecorded start with an identity mismatch reports not_running and sends no signal'
    : 'AC-B1 run-dispatch unrecorded start kills a live supervisor and removes the record';
  test(name, {skip: !psAvailable() && REAL_PS_SKIP}, async t => {
    const f = await setup(t);
    const {dispatchId} = await prepare(f, 'arc_planner');
    const before = await readLease(f.claudeHome, dispatchId);

    await withPath(ORIGINAL_PATH, async () => {
      const {pid} = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], {detached: true, stdio: 'ignore'});
      assert.ok(pid > 0);
      f.ctx.pids.push(trackPid(pid));
      const identity = {pid, startTime: processStartTime(pid)};
      assert.ok(processAlive(identity));
      const result = await run(f, dispatchId, 'start', {
        startSupervisor: async () => ({...identity, ...(mismatch ? {startTime: 'different start time'} : {}), extra: 1}),
      });

      assert.equal(result.decision, 'hold');
      assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
      assert.deepEqual(result.startCleanup, {supervisor: mismatch ? 'not_running' : 'killed', worktreeRecord: 'removed'});
      assert.deepEqual(await readLease(f.claudeHome, dispatchId), before);
      assert.equal(await readWorktreeRecord(f.claudeHome, dispatchId), null);
      if (!mismatch) assert.ok(await waitDead(pid), 'supervisor exits within five seconds');
      // The process table can list a terminated process for a moment after kill(pid, 0) already fails, so poll the same identity check.
      if (mismatch) assert.equal(processAlive(identity), true);
      else await waitUntil(() => !processAlive(identity), () => `pid ${pid} still listed with the recorded start time; kill(pid, 0) alive=${alive(pid)} start=${processStartTime(pid)}`, 5000);
    });
  });
}

test('AC-B1 run-dispatch unrecorded start reports unverified when the start time cannot be read', {skip: process.platform === 'win32' && 'POSIX-only: injects a failing ps executable; win32 reads the native process table, not ps'}, async t => {
  const f = await setup(t);
  const {dispatchId} = await prepare(f, 'arc_planner');
  const before = await readLease(f.claudeHome, dispatchId);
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

  const result = await withPath(`${psDir}${path.delimiter}${process.env.PATH}`, () => run(f, dispatchId, 'start', {
    startSupervisor: async () => ({pid: process.pid, startTime: 'Tue Nov 24 17:24:34 2026', extra: 1}),
  }));

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(sent, []);
  assert.deepEqual(result.startCleanup, {supervisor: 'unverified', worktreeRecord: 'removed'});
  assert.deepEqual(await readLease(f.claudeHome, dispatchId), before);
  assert.equal(await readWorktreeRecord(f.claudeHome, dispatchId), null);
});

test('AC-B3 run-dispatch record removal failure reports failed without throwing', {skip: process.platform === 'win32' ? 'POSIX-only: directory mode 0o500 makes the removal fail' : process.getuid?.() === 0}, async t => {
  let directory;
  const restore = () => directory && fs.chmod(directory, 0o700);
  t.after(restore);
  const f = await setup(t);
  const {dispatchId} = await prepare(f, 'arc_planner');
  directory = dispatchDirectory(f.claudeHome);
  const result = await run(f, dispatchId, 'start', {
    startSupervisor: async () => {
      await fs.chmod(directory, 0o500);
      return {pid: 2147483000, startTime: 'absent'};
    },
  }).finally(restore);

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(result.startCleanup, {supervisor: 'not_running', worktreeRecord: 'failed'});
});

test('AC-B5 retry after an unrecorded start reaches starting and cleanup eligibility is unchanged', async t => {
  const f = await setup(t);
  const {dispatchId} = await prepare(f, 'arc_planner');
  const before = await readLease(f.claudeHome, dispatchId);
  const result = await run(f, dispatchId, 'start', {
    startSupervisor: async () => ({pid: 2147483000, startTime: 'absent', extra: 1}),
  });

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['dispatch_start_unrecorded']);
  assert.deepEqual(result.startCleanup, {supervisor: 'not_running', worktreeRecord: 'removed'});
  const lease = await readLease(f.claudeHome, dispatchId);
  assert.deepEqual(lease, before);
  assert.equal(staleReservedLease(lease, Date.parse(lease.updatedAt) + DEFAULT_POLICY.staleReservedMs, DEFAULT_POLICY.staleReservedMs), true);
  assert.equal(cleanupEligibleLease(lease), true);
  const retried = await run(f, dispatchId, 'retry', {startSupervisor: startInProcess(f)});
  assert.equal(retried.decision, 'allow');
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'starting');
});

test('AC-B6 a starter failure keeps host_sandbox_blocked', async t => {
  const f = await setup(t);
  const {dispatchId} = await prepare(f, 'arc_planner');
  const result = await run(f, dispatchId, 'start', {
    startSupervisor: async () => { throw Error('Supervisor start blocked'); },
  });

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['host_sandbox_blocked']);
  assert.equal(Object.hasOwn(result, 'startCleanup'), false);
});

test('AC-B6 a worktree record write failure keeps activation_unverified', {skip: process.platform === 'win32' ? 'POSIX-only: directory mode 0o500 makes the write fail' : process.getuid?.() === 0}, async t => {
  let directory;
  const restore = () => directory && fs.chmod(directory, 0o700);
  t.after(restore);
  const f = await setup(t);
  const {dispatchId} = await prepare(f, 'arc_planner');
  directory = dispatchDirectory(f.claudeHome);
  const starter = t.mock.fn(startInProcess(f));
  await fs.chmod(directory, 0o500);
  const result = await run(f, dispatchId, 'start', {startSupervisor: starter}).finally(restore);

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
  assert.equal(Object.hasOwn(result, 'startCleanup'), false);
  assert.equal(starter.mock.callCount(), 0);
});

for (const state of ['reserved', 'starting']) {
  const scenario = state === 'reserved' ? 'a reserved lease' : 'a starting lease of another pid';
  test(`INV-1 supervisor exits without spawning on ${scenario}`, async t => {
    const f = await setup(t);
    const {dispatchId} = await prepare(f, 'arc_planner');
    const prepared = await readLease(f.claudeHome, dispatchId);
    const before = state === 'reserved' ? prepared : await writeLease(f.claudeHome, {
      ...prepared, state, supervisor: {pid: process.platform === 'win32' ? process.pid : process.ppid, startTime: 'x'}, // win32 supervisors own the record under their launcher (parent) pid
    });
    const create = t.mock.fn();

    await runSupervisor({
      codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env,
      scratchIo: {create},
    });

    assert.equal(await readHeartbeat(f.claudeHome, dispatchId), null);
    assert.equal(create.mock.callCount(), 0);
    assert.deepEqual(await readLease(f.claudeHome, dispatchId), before);
  });
}

test('startSupervisor kills the detached supervisor when ps cannot determine its start time', {skip: process.platform === 'win32' && 'POSIX-only: injects a failing ps executable; win32 reads the native process table, not ps'}, async t => {
  const f = await setup(t);
  const psDir = await fs.mkdtemp(path.join(f.base, 'failing-ps-'));
  const pidFile = path.join(psDir, 'pid');
  writeFailingPs(psDir, pidFile);
  // Hold only the detached child in startup, past waitDead's deadline.
  // Otherwise it can exit on its own when it finds no lease.
  const preload = path.join(psDir, 'delay-startup.mjs');
  await fs.writeFile(preload, 'await new Promise(resolve => setTimeout(resolve, 30000));\n');
  const env = {...f.env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`};
  await assert.rejects(
    withPath(`${psDir}${path.delimiter}${process.env.PATH}`, () => startSupervisor({codexHome: f.claudeHome, dispatchId: 'nonexistent', cwd: f.cwd, userHome: f.userHome, env})),
    /Supervisor start time unavailable/,
  );
  const pid = Number((await fs.readFile(pidFile, 'utf8')).trim());
  assert.ok(Number.isInteger(pid) && pid > 0, 'ps recorded the supervisor PID');
  f.ctx.pids.push(trackPid(pid));
  assert.ok(await waitDead(pid), 'the detached supervisor exits');
});

test('run-dispatch holds when ps fails and leaves the lease reserved without a registered supervisor', {skip: process.platform === 'win32' && 'POSIX-only: injects a failing ps executable; win32 reads the native process table, not ps'}, async t => {
  const f = await setup(t);
  const {dispatchId} = await prepare(f, 'arc_planner');
  const psDir = await fs.mkdtemp(path.join(f.base, 'failing-ps-'));
  const pidFile = path.join(psDir, 'pid');
  writeFailingPs(psDir, pidFile);
  const result = await withPath(`${psDir}${path.delimiter}${process.env.PATH}`, () => run(f, dispatchId));
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['host_sandbox_blocked']);
  const pid = Number((await fs.readFile(pidFile, 'utf8')).trim());
  assert.ok(Number.isInteger(pid) && pid > 0, 'ps recorded the supervisor PID');
  f.ctx.pids.push(trackPid(pid));
  const lease = await readLease(f.claudeHome, dispatchId);
  assert.equal(lease.state, 'reserved');
  assert.equal(lease.supervisor, null);
  // A supervisor needs a starting lease with its own PID to launch the Codex child.
  await sleep(500);
  assert.equal((await records(f.codex)).length, 0);
});

test('run-dispatch starts a detached supervisor and reaches completed with result.md', async t => {
  const f = await setup(t);
  await f.codex.setScenario(codexOk(f, 1));
  const prepared = await prepare(f, 'arc_planner');
  const started = await run(f, prepared.dispatchId, 'brief — 한글 body');
  assert.equal(started.decision, 'allow');
  assert.equal(started.routeStatus, 'starting');
  assert.equal(started.dispatchId, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  if (f.claudeTarget) {
    // A Claude child reports its tools and permission mode in the init event, so the permissions are runtime-observed.
    assert.equal(done.claims.permissions.level, 'runtime-observed');
  } else {
    // User config (MCP servers) is not controlled for a Codex child, so permissions stay operator-attested and support never becomes verified.
    assert.equal(done.claims.permissions.level, 'operator-attested');
    assert.match(done.claims.permissions.details, /user-config-mcp-not-controlled/);
    assert.equal(done.supportStatus, 'unverified');
  }
  const [record] = await records(f.codex);
  assert.equal(record.stdin, 'brief — 한글 body');
  assert.equal(record.bridgeChild, prepared.dispatchId);
  assert.equal(record.argv.includes('brief'), false);
  assert.equal(await fs.readFile(done.resultPath, 'utf8'), 'RESULT TEXT');
  const dir = artifactOf(done);
  if (process.platform !== 'win32') assert.equal(await mode(dir), 0o700);
  if (process.platform !== 'win32') for (const name of ['brief.md', 'events.jsonl', 'record.json', 'result.md']) assert.equal(await mode(path.join(dir, name)), 0o600, name);
  assert.equal(await fs.readFile(path.join(dir, 'brief.md'), 'utf8'), 'brief — 한글 body');
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'completed');
  assert.ok(lease.supervisor.pid > 0 && lease.child.pid > 0 && lease.argsDigest.startsWith('sha256:'));
  assert.equal(lease.sessionId, THREAD(1));
  assert.ok(await waitDead(lease.supervisor.pid), 'supervisor exits after the terminal write');
});

test('Codex bridge disables arc-pair registered in the dispatch home', {skip: DETACHED_CODEX_SKIP}, async t => {
  const f = await setup(t);
  await fs.writeFile(path.join(f.codexHome, 'config.toml'), '[mcp_servers.arc-pair]\ncommand = "node"\n');
  await f.codex.setScenario(codexOk(f, 1));
  const {dispatchId} = await prepare(f, 'arc_planner');
  assert.equal((await run(f, dispatchId)).routeStatus, 'starting');
  const done = await settle(f, dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  const [{argv}] = await records(f.codex);
  assert.ok(argv.includes('mcp_servers.arc-pair.enabled=false'));
  assert.ok(!argv.includes('mcp_servers.arc.enabled=false'));
});

test('run-dispatch denies non-reserved, native, empty, non-string and 262145-byte briefs; accepts exactly 262144 bytes', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  await f.codex.setScenario(codexOk(f, 2));
  const bridge = await prepare(f, 'arc_planner'), native = await prepare(f, 'arc_scouter');
  for (const brief of ['', 123, null, undefined, {}, 'a'.repeat(262145), '가'.repeat(87382)]) {
    const result = await runBridgeDispatch({context: f.context(), dispatchId: bridge.dispatchId, brief, policy: policyWith()});
    assert.equal(result.decision, 'deny', String(brief).slice(0, 10));
    assert.deepEqual(codes(result), ['invalid_request']);
  }
  const nativeResult = await run(f, native.dispatchId, 'x');
  assert.equal(nativeResult.decision, 'deny');
  assert.deepEqual(codes(nativeResult), ['invalid_request']);
  const unknown = await run(f, 'does-not-exist', 'x');
  assert.equal(unknown.decision, 'deny');
  assert.equal((await readLease(f.claudeHome, bridge.dispatchId)).state, 'reserved');
  assert.equal((await readLease(f.claudeHome, native.dispatchId)).state, 'reserved');
  assert.equal((await records(f.codex)).length, 0);
  const exact = 'a'.repeat(262144);
  assert.equal((await run(f, bridge.dispatchId, exact)).routeStatus, 'starting');
  assert.equal((await settle(f, bridge.dispatchId)).routeStatus, 'completed');
  assert.equal((await records(f.codex))[0].stdin.length, 262144);
  const again = await run(f, bridge.dispatchId, 'x');
  assert.equal(again.decision, 'deny', 'terminal dispatch cannot be run again');
});

test('second run-dispatch for the same dispatch is denied and no second child is spawned', withDiagnostics(async (t, subject) => {
  const f = await setup(t);
  subject.f = f;
  const probe = subject.supervisor = supervisorProbe(f.base);
  await f.codex.setScenario(codexOk(f, 3, {delayMs: 600}));
  const prepared = await prepare(f, 'arc_planner');
  const [a, b] = await Promise.all([run(f, prepared.dispatchId, undefined, probe), run(f, prepared.dispatchId, undefined, probe)]);
  assert.deepEqual([a.decision, b.decision].sort(), ['allow', 'deny']);
  const third = await run(f, prepared.dispatchId, undefined, probe);
  assert.equal(third.decision, 'deny');
  assert.deepEqual(codes(third), ['invalid_request']);
  assert.equal((await settle(f, prepared.dispatchId)).routeStatus, 'completed');
  assert.equal((await records(f.codex)).length, 1);
}));

test('profile changed after prepare holds activation_unverified without spawning', async t => {
  const f = await setup(t);
  await f.codex.setScenario(codexOk(f, 4));
  const prepared = await prepare(f, 'arc_planner');
  const file = f.claudeTarget ? path.join(f.claudeHome, 'agents/arc-routing-planner.md') : path.join(f.codexHome, 'agents/arc-routing-planner.toml');
  await fs.writeFile(file, Buffer.concat([await fs.readFile(file), Buffer.from('\n# changed\n')]));
  const result = await run(f, prepared.dispatchId);
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
  assert.equal((await readLease(f.claudeHome, prepared.dispatchId)).state, 'reserved');
  assert.equal((await records(f.codex)).length, 0);
});

test('Claude init with extra tool kills the child group and records failed permission_scope_mismatch', withDiagnostics(async (t, subject) => {
  const f = await claudeSetup(t);
  subject.f = f;
  const probe = subject.supervisor = supervisorProbe(f.base);
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit([...bridgeTools(claudeTools(f, 'scouter')), 'Bash'])], hang: true, grandchild: true, grandchildPidFile: path.join(f.base, 'gc.pid')});
  const prepared = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  await run(f, prepared.dispatchId, undefined, probe);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'failed');
  assert.equal(codes(done)[0], 'permission_scope_mismatch');
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(alive(lease.child.pid), false);
  const grandchild = Number(await fs.readFile(path.join(f.base, 'gc.pid'), 'utf8'));
  assert.ok(await waitDead(grandchild), 'grandchild in the process group is gone');
}));

test('Claude init model mismatch fails model_effort_mismatch; alias haiku with claude-haiku-5-5 completes with model runtime-observed', async t => {
  const f = await claudeSetup(t);
  const tools = bridgeTools(claudeTools(f, 'scouter'));
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit(tools, {model: 'claude-sonnet-5-1'})], hang: true});
  const bad = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  await run(f, bad.dispatchId);
  const failed = await settle(f, bad.dispatchId);
  assert.equal(failed.routeStatus, 'failed');
  assert.equal(codes(failed)[0], 'model_effort_mismatch');
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit(tools), claudeResult()], writes: [transcript(f)]});
  const good = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  await run(f, good.dispatchId);
  const done = await settle(f, good.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  assert.equal(done.claims.model.level, 'runtime-observed');
  assert.equal(done.claims.model.observed, 'claude-haiku-5-5');
  assert.equal(done.claims.effort.level, 'runtime-observed');
  assert.equal(done.supportStatus, 'verified');
  assert.equal(await fs.readFile(done.resultPath, 'utf8'), 'claude done');
});

test('Claude scouter bridge completes with the usual init tools when its profile includes the pair tools', async t => {
  const f = await claudeSetup(t);
  const tools = bridgeTools(claudeTools(f, 'scouter'));
  assert.deepEqual(claudeTools(f, 'scouter'), ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']);
  await f.claude.setScenario({events: [claudeInit(tools), claudeResult()], writes: [transcript(f)]});
  const {dispatchId} = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  assert.equal((await run(f, dispatchId)).routeStatus, 'starting');
  const done = await settle(f, dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  const [{argv}] = await records(f.claude);
  assert.equal(argv[argv.indexOf('--tools') + 1], 'Read,Grep,Glob,WebFetch,WebSearch');
});

test('missing transcript effort completes with effort unverified and supportStatus unverified', async t => {
  const f = await claudeSetup(t);
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit(bridgeTools(claudeTools(f, 'scouter'))), claudeResult()]});
  const prepared = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  await run(f, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed');
  assert.equal(done.claims.effort.level, 'unverified');
  assert.equal(done.claims.model.level, 'runtime-observed');
  assert.equal(done.supportStatus, 'unverified');
});

test('Codex rollout sandbox mismatch fails permission_scope_mismatch; spawn_agent call fails delegation_observed', {skip: DETACHED_CODEX_SKIP && `${DETACHED_CODEX_SKIP}; the Codex rollout-file sandbox and spawn_agent checks have no Claude equivalent`}, async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_reviewer: 'codex'}});
  await f.codex.setScenario({...codexOk(f, 5, {}, {sandbox: 'workspace-write'}), hang: true});
  const mismatch = await prepare(f, 'arc_planner');
  await run(f, mismatch.dispatchId);
  const failed = await settle(f, mismatch.dispatchId);
  assert.equal(failed.routeStatus, 'failed');
  assert.equal(codes(failed)[0], 'permission_scope_mismatch');
  assert.equal(alive((await readLease(f.claudeHome, mismatch.dispatchId)).child.pid), false);
  await f.codex.setScenario(codexOk(f, 6, {}, {delegate: true}));
  const delegated = await prepare(f, 'arc_reviewer');
  await run(f, delegated.dispatchId);
  const second = await settle(f, delegated.dispatchId);
  assert.equal(second.routeStatus, 'failed');
  assert.equal(codes(second)[0], 'delegation_observed');
});

test('read-only role writing a tracked file fails permission_violation_observed; untouched pre-existing dirty file passes', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_reviewer: 'codex'}});
  await fs.writeFile(path.join(f.cwd, 'a.txt'), 'one\n'); await fs.writeFile(path.join(f.cwd, 'dirty.txt'), 'base\n');
  gitIn(f, 'add', '.'); gitIn(f, 'commit', '-q', '-m', 'files');
  await fs.writeFile(path.join(f.cwd, 'dirty.txt'), 'edited before the role\n'); await fs.writeFile(path.join(f.cwd, 'untracked.txt'), 'new\n');
  await f.codex.setScenario(codexOk(f, 7, {writes: [{path: path.join(f.cwd, 'a.txt'), content: 'changed by role\n'}]}));
  const violating = await prepare(f, 'arc_planner');
  await run(f, violating.dispatchId);
  const failed = await settle(f, violating.dispatchId);
  assert.equal(failed.routeStatus, 'failed');
  assert.deepEqual(codes(failed), ['permission_violation_observed']);
  const record = JSON.parse(await fs.readFile(path.join(artifactOf(failed), 'record.json'), 'utf8'));
  assert.deepEqual(record.violations.changedPaths, ['a.txt']);
  await f.codex.setScenario(codexOk(f, 8));
  const clean = await prepare(f, 'arc_reviewer');
  await run(f, clean.dispatchId);
  const done = await settle(f, clean.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  assert.equal(await fs.readFile(path.join(f.cwd, 'dirty.txt'), 'utf8'), 'edited before the role\n');
});

test('timeout kills the process group including a grandchild and records failed timeout', async t => {
  const f = await setup(t);
  const gcFile = path.join(f.base, 'gc.pid');
  await f.codex.setScenario({...codexOk(f, 9), hang: true, grandchild: true, grandchildPidFile: gcFile});
  const prepared = await prepare(f, 'arc_planner');
  const started = await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
  assert.equal(started.routeStatus, 'starting');
  await runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, timeoutMs: 600, graceMs: 200, heartbeatMs: 100});
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'failed');
  assert.deepEqual(lease.reasons.map(reason => reason.code), ['timeout']);
  const grandchild = Number(await fs.readFile(gcFile, 'utf8'));
  assert.ok(await waitDead(grandchild), 'grandchild terminated by the group signal');
  assert.equal(alive(lease.child.pid), false);
});

test('child ignoring SIGTERM is SIGKILLed after grace', {skip: process.platform === 'win32' && 'POSIX-only: SIGTERM then SIGKILL escalation; win32 ends the Job in one step (T5b-termination)'}, async t => {
  const f = await setup(t);
  await f.codex.setScenario({...codexOk(f, 10), hang: true, ignoreSigterm: true});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
  const begin = Date.now();
  await runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, timeoutMs: 600, graceMs: 400, heartbeatMs: 100});
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'failed');
  assert.deepEqual(lease.reasons.map(reason => reason.code), ['timeout']);
  assert.ok(Date.now() - begin >= 900, 'waited the grace period before SIGKILL');
  assert.equal(alive(lease.child.pid), false);
});

test('killed supervisor leads observe to unknown terminal_state_unverified and the lease still counts toward capacity', withDiagnostics(async (t, subject) => {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_reviewer: 'codex'}, limits: {total: 100, concurrent: 1}});
  subject.f = f;
  const probe = subject.supervisor = supervisorProbe(f.base);
  await f.codex.setScenario({...codexOk(f, 11), hang: true});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, undefined, probe);
  let lease;
  for (const end = Date.now() + 20000; ;) { lease = await readLease(f.claudeHome, prepared.dispatchId); if (lease.state === 'running' || Date.now() > end) break; await sleep(100); }
  assert.equal(lease.state, 'running');
  process.kill(lease.supervisor.pid, 'SIGKILL');
  assert.ok(await waitDead(lease.supervisor.pid));
  const early = await recordRoleObservation({context: f.context(), dispatchId: prepared.dispatchId, waitMs: 0, now: Date.now(), policy: policyWith()});
  assert.equal(early.routeStatus, 'running', 'a recent heartbeat is not a lost supervisor');
  const lost = await recordRoleObservation({context: f.context(), dispatchId: prepared.dispatchId, waitMs: 0, now: Date.now() + 31000, policy: policyWith()});
  assert.equal(lost.routeStatus, 'unknown');
  assert.equal(lost.decision, 'hold');
  assert.deepEqual(codes(lost), ['terminal_state_unverified']);
  const next = await prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_reviewer', requestId: nextId(), taskId: nextId()}, expectedRevision: f.revision, policy: policyWith()});
  assert.equal(next.decision, 'hold');
  assert.ok(codes(next).includes('capacity_exhausted'));
  assert.equal((await readLease(f.claudeHome, prepared.dispatchId)).state, 'unknown');
}));

test('processStartTime uses real ps lstart', {skip: psAvailable() ? false : REAL_PS_SKIP}, async () => {
  await withPath(ORIGINAL_PATH, () => {
    const own = processStartTime(process.pid);
    // win32 reads the process creation FILETIME as a decimal string; POSIX reads the ps lstart text.
    if (process.platform === 'win32') assert.match(own, /^\d{15,19}$/);
    else assert.match(own, /^\w{3} \w{3} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/);
    assert.equal(processStartTime(2147483000), null);
    assert.equal(processAlive({pid: process.pid, startTime: own}), true);
    assert.equal(processAlive({pid: process.pid, startTime: process.platform === 'win32' ? '1' : 'Thu Jan  1 00:00:00 1970'}), false);
  });
});

test('PID reuse: alive pid with different start time is treated as dead', async t => {
  // The fixture's ps stub verifies how observation handles matching and mismatched identities.
  const f = await setup(t);
  assert.equal(typeof processStartTime(process.pid), 'string');
  assert.equal(processStartTime(2147483000), null);
  const own = processStartTime(process.pid);
  assert.equal(processAlive({pid: process.pid, startTime: own}), true);
  assert.equal(processAlive({pid: process.pid, startTime: 'Thu Jan  1 00:00:00 1970'}), false);
  assert.equal(processAlive({pid: 2147483000, startTime: own}), false);
  const prepared = await prepare(f, 'arc_planner');
  const stale = async startTime => withRoutingLock(f.claudeHome, async () => {
    const lease = await readLease(f.claudeHome, prepared.dispatchId);
    await writeLease(f.claudeHome, {...lease, state: 'starting', supervisor: {pid: process.pid, startTime}}, {now: Date.now() - 100000});
  });
  await stale('Thu Jan  1 00:00:00 1970');
  const lost = await recordRoleObservation({context: f.context(), dispatchId: prepared.dispatchId, now: Date.now(), policy: policyWith()});
  assert.equal(lost.routeStatus, 'unknown');
  const f2 = await setup(t);
  const prepared2 = await prepare(f2, 'arc_planner');
  await withRoutingLock(f2.claudeHome, async () => writeLease(f2.claudeHome, {...(await readLease(f2.claudeHome, prepared2.dispatchId)), state: 'starting', supervisor: {pid: process.pid, startTime: own}}, {now: Date.now() - 100000}));
  const still = await recordRoleObservation({context: f2.context(), dispatchId: prepared2.dispatchId, now: Date.now(), policy: policyWith()});
  assert.equal(still.routeStatus, 'starting', 'live supervisor with matching start time is not lost');
});

const listFiles = async dir => { const out = []; for (const entry of await fs.readdir(dir, {withFileTypes: true})) { const full = path.join(dir, entry.name); if (entry.isDirectory()) out.push(...await listFiles(full)); else out.push(full); } return out; };
const storeFiles = f => listFiles(dispatchDirectory(f.claudeHome)).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});

async function invokeRouting(args, {input = '{}', env = {}} = {}) {
  let out = '', reads = 0;
  const code = await runWorkflowCommand(args, {
    get input() {
      reads++;
      if (input instanceof Error) throw input;
      return input;
    },
    output: {write: chunk => { out += chunk; }},
    env,
  });
  return {code, json: JSON.parse(out), reads};
}

test('routing commands require a workflow ID (AC3)', async t => {
  const f = await createRoutingFixture(t);
  const before = await storeFiles(f);
  for (const command of ['run-dispatch', 'observe', 'resume', 'cancel']) {
    const response = command === 'observe'
      ? await invokeRouting(['observe', '--cwd', f.cwd, '--input', '-'])
      : await executeWorkflowRequest({command, cwd: f.cwd}, {env: {}}).then(({exitCode, result}) => ({code: exitCode, json: result}));
    const {code, json} = response;
    assert.equal(code, 2, command);
    assert.equal(json.decision, 'deny', command);
    assert.deepEqual(codes(json), ['invalid_request'], command);
    assert.deepEqual(invalidOf(json), [['workflow', 'missing', 'workflow ID']], command);
    assert.equal(json.workflowId, null, command);
    if (command === 'observe') assert.equal(response.reads, 0, command);
    assert.deepEqual(await storeFiles(f), before, command);
  }
});

test('routing option errors are all reported without reading stdin (AC4)', async () => {
  const {code, json, reads} = await invokeRouting(['observe', '--foo', 'v', '--cwd', 'rel', '--input', 'file']);
  assert.equal(code, 2);
  assert.deepEqual(codes(json), ['invalid_request']);
  assert.equal(reads, 0);
  assert.deepEqual(invalidOf(json), [
    ['foo', 'not_allowed', 'option not accepted by this command'],
    ['cwd', 'invalid_value', 'absolute normalized path'],
    ['workflow', 'missing', 'workflow ID'],
    ['input', 'invalid_value', '-'],
  ]);
});

test('paired option parsing stays deterministic (AC4, Review Focus 3)', async t => {
  const f = await createRoutingFixture(t);
  const unknown = ['<unrecognized option>', 'not_allowed', 'option not accepted by this command'];
  const paired = await invokeRouting(['observe', '--workflow', 'wf-1', '--cwd', '--input', '-']);
  assert.equal(paired.code, 2);
  assert.deepEqual(invalidOf(paired.json), [
    unknown,
    ['cwd', 'invalid_value', 'absolute normalized path'],
    ['input', 'missing', '-'],
  ]);
  const malformed = await invokeRouting(['observe', '--=x', 'v', '--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-']);
  assert.equal(malformed.code, 2);
  assert.deepEqual(invalidOf(malformed.json), [unknown]);
});

test('duplicate --workflow keeps the first valid value (Review Focus 4)', async t => {
  const f = await createRoutingFixture(t);
  const {code, json} = await invokeRouting(['observe', '--cwd', f.cwd, '--workflow', 'wf-1', '--workflow', '../x', '--input', '-']);
  assert.equal(code, 2);
  assert.deepEqual(invalidOf(json), [['workflow', 'invalid_value', 'specified once']]);
  assert.equal(json.workflowId, 'wf-1');
});

test('non-object stdin is invalid_request (AC5)', async t => {
  const f = await createRoutingFixture(t);
  for (const input of ['{', '[]', '1', 'null', '']) {
    const {code, json} = await invokeRouting(['observe', '--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-'], {input});
    const label = JSON.stringify(input);
    assert.equal(code, 2, label);
    assert.deepEqual(codes(json), ['invalid_request'], label);
    assert.deepEqual(invalidOf(json), [['input', 'invalid_value', 'one JSON object on stdin']], label);
    assert.equal(json.workflowId, 'wf-1', label);
    assert.equal(json.hostPlatform, null, label);
  }
});

test('stdin read failure stays activation_unverified (AC6)', async t => {
  const f = await createRoutingFixture(t);
  const input = new Error('boom');
  const {code, json, reads} = await invokeRouting(['observe', '--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-'], {input});
  assert.equal(code, 1);
  assert.equal(json.decision, 'hold');
  assert.deepEqual(json.reasons, [{
    code: 'activation_unverified', releaseCondition: 'Verify the active configuration and installed markers.',
  }]);
  assert.equal(json.workflowId, 'wf-1');
  assert.equal(reads, 1);
});

test('bridge child check precedes option errors (AC7, Review Focus 1)', async () => {
  const {code, json, reads} = await invokeRouting(['observe', '--cwd', 'rel'], {env: {ARC_BRIDGE_CHILD: 'x'}});
  assert.equal(code, 2);
  assert.equal(Object.hasOwn(json, 'invalidFields'), false);
  assert.equal(reads, 0);
  assert.equal(json.message, 'Routing commands are not available inside a bridge child.');
});

const requestScript = `
  import fs from 'node:fs';
  import {executeWorkflowRequest} from ${JSON.stringify(new URL('../../lib/runtime/command.mjs', import.meta.url).href)};
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const {exitCode, result} = await executeWorkflowRequest(request);
  process.stdout.write(JSON.stringify(result) + '\\n');
  process.exitCode = exitCode;
`;

const runRequest = (f, command, input) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', requestScript], {env: f.env, stdio: ['pipe', 'pipe', 'pipe']});
  let stdout = '', stderr = ''; const timer = setTimeout(() => child.kill('SIGKILL'), 40000);
  child.stdout.on('data', c => { stdout += c; }); child.stderr.on('data', c => { stderr += c; });
  child.on('error', reject);
  child.on('close', code => { clearTimeout(timer); resolve({code, stdout, stderr, json: stdout.trim() ? JSON.parse(stdout.trim().split('\n').at(-1)) : null}); });
  child.stdin.end(JSON.stringify({command, cwd: f.cwd, workflowId: 'wf-1', input}));
});

test('secret environment values never appear in argv record, lease, heartbeat, dispatch directory files or command stdout', async t => {
  const f = await setup(t);
  f.env = {...f.env, ARC_TEST_SECRET: SECRET, OPENAI_API_KEY: SECRET};
  await f.codex.setScenario(codexOk(f, 12, {events: codexEvents(THREAD(12), [{type: 'error', message: `leak ${SECRET}`}, {type: 'turn.completed'}])}));
  const prepared = await prepare(f, 'arc_planner');
  const base = hostBase(f);
  const started = await runRequest(f, 'run-dispatch', {...base, dispatchId: prepared.dispatchId, brief: 'plain brief'});
  assert.equal(started.code, 0, started.stderr);
  let observed;
  for (const end = Date.now() + 40000; ;) { observed = await runRequest(f, 'observe', {...base, dispatchId: prepared.dispatchId, waitMs: 2000}); if (TERMINAL.includes(observed.json.routeStatus) || Date.now() > end) break; }
  assert.equal(observed.json.routeStatus, 'completed', observed.stdout);
  assert.equal(observed.code, 0);
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  const files = [...await listFiles(dispatchDirectory(f.claudeHome)), ...await listFiles(artifactOf(observed.json)), f.codex.recordPath];
  for (const file of files) assert.equal((await fs.readFile(file, 'utf8')).includes(SECRET), false, file);
  for (const out of [started.stdout, started.stderr, observed.stdout, observed.stderr]) assert.equal(out.includes(SECRET), false);
  assert.equal(JSON.stringify(lease).includes(SECRET), false);
  assert.ok(await waitDead(lease.supervisor.pid));
});

test('events.jsonl holds only normalized fields and truncates at the configured cap with record flag', async t => {
  const f = await setup(t);
  const noise = Array.from({length: 200}, (_, index) => ({type: 'item.completed', n: index, text: 'FREE-TEXT-NOT-STORED'}));
  await f.codex.setScenario(codexOk(f, 13, {events: [{type: 'thread.started', thread_id: THREAD(13)}, {type: 'error', message: 'MSG-UNIQUE'}, ...noise, {type: 'turn.completed'}]}));
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
  await runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, eventsMaxBytes: 1024, heartbeatMs: 100});
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'completed');
  const dir = path.dirname(lease.resultPath);
  const events = await fs.readFile(path.join(dir, 'events.jsonl'), 'utf8');
  assert.ok(Buffer.byteLength(events) <= 1024);
  assert.ok(events.length > 0);
  for (const line of events.split('\n').filter(Boolean)) assert.deepEqual(Object.keys(JSON.parse(line)).filter(key => !['kind', 'threadId', 'sessionId', 'model', 'tools', 'permissionMode', 'isError'].includes(key)), []);
  assert.equal(events.includes('MSG-UNIQUE') || events.includes('FREE-TEXT-NOT-STORED'), false);
  const record = JSON.parse(await fs.readFile(path.join(dir, 'record.json'), 'utf8'));
  assert.equal(record.eventsTruncated, true);
});

test('non-JSON lines and missing result event produce failed invalid_output without crashing', {skip: DETACHED_CODEX_SKIP && `${DETACHED_CODEX_SKIP}; the Codex JSONL streams (plain text, truncated JSON, a 1.2 MiB line, a bare crash exit) have no Claude version here`}, async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_reviewer: 'codex'}});
  await f.codex.setScenario(codexOk(f, 14, {events: ['plain text, not json', '{"broken', 'x'.repeat(1.2 * 1024 * 1024), {type: 'thread.started', thread_id: THREAD(14)}], outputFile: undefined}));
  const first = await prepare(f, 'arc_planner');
  await run(f, first.dispatchId);
  const done = await settle(f, first.dispatchId);
  assert.equal(done.routeStatus, 'failed');
  assert.deepEqual(codes(done), ['invalid_output']);
  const record = JSON.parse(await fs.readFile(path.join(dirOf(f, first.dispatchId), 'record.json'), 'utf8'));
  assert.ok(record.ignoredLines >= 2 && record.lineOverflow === true, JSON.stringify(record));
  await f.codex.setScenario({events: [], exitCode: 1});
  const second = await prepare(f, 'arc_reviewer');
  await run(f, second.dispatchId);
  const crashed = await settle(f, second.dispatchId);
  assert.equal(crashed.routeStatus, 'failed');
  assert.deepEqual(codes(crashed), ['invalid_output']);
});

test('auth, model and effort error streams classify to distinct failed reasons; no retry or substitution', {skip: DETACHED_CODEX_SKIP && `${DETACHED_CODEX_SKIP}; the Claude stream has no turn.failed events to classify`}, async t => {
  const f = await setup(t);
  const cases = [['401 Unauthorized: please log in', 'auth_rejected'], ['The model `gpt-x` does not exist', 'model_rejected'], ['reasoning effort xhigh is not supported', 'effort_rejected']];
  let expected = 0;
  for (const [index, [message, code]] of cases.entries()) {
    await f.codex.setScenario({events: codexEvents(THREAD(20 + index), [{type: 'turn.failed', error: {message}}]), exitCode: 1, writes: [rolloutFile(f, THREAD(20 + index))]});
    const prepared = await prepare(f, 'arc_planner');
    await run(f, prepared.dispatchId);
    const done = await settle(f, prepared.dispatchId);
    assert.equal(done.routeStatus, 'failed');
    assert.deepEqual(codes(done), [code]);
    expected += 1;
    assert.equal((await records(f.codex)).length, expected, 'exactly one execution per dispatch');
  }
  await f.codex.setScenario({events: codexEvents(THREAD(30), [{type: 'turn.failed', error: {message: 'something odd'}}]), exitCode: 1, writes: [rolloutFile(f, THREAD(30))]});
  const odd = await prepare(f, 'arc_planner');
  await run(f, odd.dispatchId);
  assert.deepEqual(codes(await settle(f, odd.dispatchId)), ['execution_failed']);
});

const CODEX_ONLY = {skip: process.platform === 'win32' && 'feeds Codex JSONL streams and exit codes'};
/** Runs one planner dispatch in this process and returns everything that it left behind. */
async function runWithStderr(f, n, scenario, {brief = 'x', ...options} = {}) {
  await f.codex.setScenario(codexOk(f, n, scenario));
  const {dispatchId} = await prepare(f, 'arc_planner');
  const started = await run(f, dispatchId, brief, {startSupervisor: startInProcess(f)});
  await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, heartbeatMs: 100, ...options});
  const observed = await settle(f, dispatchId), dir = dirOf(f, dispatchId);
  const texts = {started: JSON.stringify(started), observed: JSON.stringify(observed)};
  for (const file of [...await listFiles(dir), ...await listFiles(dispatchDirectory(f.claudeHome))]) texts[file] = await fs.readFile(file, 'utf8');
  const recordFile = path.join(dir, 'record.json');
  return {observed, texts, recordFile, record: JSON.parse(texts[recordFile])};
}
const LAST_MESSAGE_ERROR = 'Error: Failed to write last message file "/tmp/run/result.md"\n\nCaused by:\n    output path was replaced';

test('a failed bridge keeps the end of its stderr in record.json only', CODEX_ONLY, async t => {
  const f = await setup(t);
  const {observed, texts, recordFile, record} = await runWithStderr(f, 101, {exitCode: 1, stderr: LAST_MESSAGE_ERROR + '\n'});
  assert.deepEqual([observed.routeStatus, codes(observed)], ['failed', ['execution_failed']]);
  assert.deepEqual([record.state, record.reasons, record.exit], ['failed', ['execution_failed'], {code: 1, signal: null}]);
  assert.equal(record.cliError, LAST_MESSAGE_ERROR);
  if (process.platform !== 'win32') assert.equal(await mode(recordFile), 0o600);
  for (const [name, text] of Object.entries(texts)) if (name !== recordFile) assert.equal(/cliError|output path was replaced/.test(text), false, name);
});

test('cliError hides every secret form, also when control characters split it', CODEX_ONLY, async t => {
  const f = await setup(t), pair = 'pair-0123456789ab.' + 'Qx7_'.repeat(10) + 'abc', uuid = '01a1c596-43f9-77a0-b0bb-000000000101';
  const env = {MY_API_KEY: 'env$key value', my_token: 'envtoken/1', A_SECRET: 'envsecret/2', DB_PASSWORD: 'env"pass\\3', X_CREDENTIAL: 'envcred line1\nenvcred line2', PROXY_AUTH: 'envauth/5', OPEN_TOKEN: '9envopen!12'};
  Object.assign(f.env, env, {SHORT_KEY: 'Caused'});
  const lines = {
    ...Object.fromEntries(Object.entries(env).map(([name, value]) => [name, [`seen ${value} end`, value]])),
    credentialLine: ['  envcred line2', 'envcred line2'],
    envJson: [`{"m":${JSON.stringify(env.DB_PASSWORD)}}`, JSON.stringify(env.DB_PASSWORD).slice(1, -1)],
    envOpen: ['bad \x1b[9envopen!12 end', 'open!12'],
    envAnsi: ['seen env$k\x1b[31mey val\x1b[0mue end', 'ey val'],
    pair: [`pair ${pair}`, pair], bearer: ['Bearer be.arer/1', 'be.arer/1'], basic: ['basic dTpw', 'dTpw'],
    bearerAnsi: ['Bearer \x1b[1mbea\x1b[0mansi/2', 'ansi/2'],
    assigned: ['client_secret=assign/1 rest', 'assign/1'], header: ['X-Api-Key: head er/2', 'er/2'], json: ['{"authToken":"js on/3","a":1}', 'js on/3'],
    escaped: ['"{\\"password\\":\\"esc aped/4\\"}"', 'esc aped/4'], quoted: ["password = 'quo ted/5'", 'quo ted/5'], multiline: ['token: "mul/6\nti/7"', 'ti/7'],
    pem: ['PRIVATE_KEY=-----BEGIN KEY-----\nMII/pem8\n-----END KEY-----', 'MII/pem8'], nameAnsi: ['pass\x1b[1mword\x1b[0m: \x1b[2mcolor ed/9\x1b[0m', 'ed/9'],
    list: ['"tokens": [\n  "li st/10"\n]', 'li st/10'], block: ['api_key: |\n  first/11\n  blo ck/11', 'blo ck/11'], array: ['tokens = ["a", "arr ay/12"]', 'arr ay/12'],
    user: ['https://us.er:pa.ss@host.test/a', 'pa.ss'], query: ['GET https://host.test/b?code=que.ry', 'que.ry'],
    sk: ['key sk-ab1', 'sk-ab1'], skReturn: ['loading\rsk-cr4', 'sk-cr4'], skAnsi: ['got sk-ab\x1b[32mcd-ansi3', 'cd-ansi3'],
    long: ['id ' + 'aB3_'.repeat(8), 'aB3_'.repeat(8)], longAnsi: ['id ' + 'cD4+'.repeat(5) + '\x1b[0m' + 'eF5='.repeat(5), 'eF5='],
  };
  const stderr = Object.values(lines).map(([line]) => line).join('\n') + `\nthread ${uuid} \x1b]0;title\x07\x1b[31mred\x1b[0m\x00\x9b\n${LAST_MESSAGE_ERROR}\n`;
  const {texts, record} = await runWithStderr(f, 102, {exitCode: 1, stderr});
  for (const [form, [, secret]] of Object.entries(lines)) for (const [name, text] of Object.entries(texts)) {
    for (const value of [secret, JSON.stringify(secret).slice(1, -1)]) assert.equal(text.includes(value), false, `${form} in ${name}`);
    assert.equal(record.cliError.includes(secret), false, form);
  }
  assert.ok(record.cliError.startsWith('seen [redacted] end'), record.cliError);
  assert.ok(record.cliError.endsWith(`thread ${uuid} red\n${LAST_MESSAGE_ERROR}`), record.cliError);
  assert.doesNotMatch(record.cliError, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
});

test('cliError keeps the last lines of a long stderr and drops a cut first line', CODEX_ONLY, async t => {
  const f = await setup(t);
  const long = await runWithStderr(f, 103, {exitCode: 1, stderr: 'noise line\n'.repeat(9000) + '가나다 '.repeat(700) + '\nlast line\n'});
  assert.ok(long.record.cliError.endsWith('가나다 \nlast line'));
  assert.ok(Buffer.byteLength(long.record.cliError) <= 2048 && Buffer.byteLength(long.record.cliError) > 2000);
  assert.equal(long.record.cliError.includes('\ufffd'), false);
  // The last 8 KiB start inside the secret, so what is left of it has no form to recognise.
  const cut = await runWithStderr(f, 104, {exitCode: 1, stderr: 'Bearer ' + 'cut.'.repeat(20) + '\n' + 'ok '.repeat(2700) + '\nend\n'});
  assert.equal(JSON.stringify(cut.texts).includes('cut.'), false);
  const straddle = await runWithStderr(f, 105, {exitCode: 1, stderr: 'Bearer ' + 'cut.'.repeat(20) + '\n' + 'ok '.repeat(2710) + '\nend\n'});
  assert.equal(straddle.record.cliError.endsWith('end'), true);
  assert.equal(JSON.stringify(straddle.texts).includes('cut.'), false);
  const oneLine = await runWithStderr(f, 106, {exitCode: 1, stderr: 'cut.'.repeat(5000)});
  assert.equal(Object.hasOwn(oneLine.record, 'cliError'), false);
  assert.deepEqual(oneLine.record.reasons, ['execution_failed']);
});

test('a value whose first line was cut off stays out of cliError', CODEX_ONLY, async t => {
  const f = await setup(t);
  f.env.LINES_SECRET = 'top\ncut/v0\nend';
  // Every filler line is redacted, so the start of the last 8 KiB would fit into the stored 2 KiB.
  const filler = ('f'.repeat(990) + '\n').repeat(9);
  for (const [index, [first, rest, kept = '']] of [
    ['api_key: |', '  cut/v1'], ['api_key:', '  cut/v2'], ['token="top', 'cut/v3"'], ['Bearer', 'cut/v4'], ['{"token":', '"cut/v5"}'],
    ['PRIVATE_KEY=-----BEGIN KEY-----', 'cut/v6\n-----END KEY-----'], ['top', 'cut/v0'], ['Bearer', 'cut/v7', '가나다 '.repeat(400)],
    ['api_key: |', '  ' + 'cut/v8 '.repeat(20) + '\n' + '\x1b[2K'.repeat(1990)],
  ].entries()) {
    const body = `${rest}\n`, end = `${kept}\nlast line\n`, room = 8192 - Buffer.byteLength(body + end) - 3;
    const {record, texts} = await runWithStderr(f, 120 + index, {exitCode: 1, stderr: `${first}\n${body}${filler.slice(-room)}\n${end}`});
    assert.equal(JSON.stringify(texts).includes('cut/v'), false, `${first}: ${record.cliError}`);
    assert.ok(record.cliError.endsWith(`${kept.slice(-4)}\nlast line`.trim()), record.cliError);
  }
});

test('a long secret in the environment does not hold up the record of a failed run', CODEX_ONLY, async t => {
  const f = await setup(t), value = createHash('sha512').update('x').digest('base64').repeat(90);
  f.env.LONG_TOKEN = value;
  const started = Date.now(), {record} = await runWithStderr(f, 130, {exitCode: 1, stderr: `seen ${value.slice(0, 40)}\x1b[0m${value.slice(40)} end\nlast line\n`});
  assert.equal(record.cliError, 'seen [redacted] end\nlast line');
  assert.ok(Date.now() - started < 8000, `${Date.now() - started} ms`);
});

test('only a run that failed with an exit code or signal has cliError', CODEX_ONLY, async t => {
  const f = await setup(t), has = ({record}) => Object.hasOwn(record, 'cliError');
  const completed = await runWithStderr(f, 107, {stderr: 'a warning\n'});
  assert.deepEqual([completed.record.state, has(completed)], ['completed', false]);
  const invalid = await runWithStderr(f, 108, {stderr: 'a warning\n', events: [{type: 'thread.started', thread_id: THREAD(108)}]});
  assert.deepEqual([invalid.record.state, invalid.record.exit.code, has(invalid)], ['failed', 0, false]);
  const silent = await runWithStderr(f, 109, {exitCode: 1, stderr: ' \x1b[0m\n'});
  assert.deepEqual([silent.record.state, has(silent)], ['failed', false]);
  const timeout = await runWithStderr(f, 110, {stderr: 'still working\n', hang: true}, {timeoutMs: 1500, graceMs: 300});
  assert.deepEqual([timeout.record.state, timeout.record.reasons, timeout.record.cliError], ['failed', ['timeout'], 'still working']);

  await f.codex.setScenario(codexOk(f, 111, {stderr: 'still working\n', hang: true}));
  const {dispatchId} = await prepare(f, 'arc_planner');
  await run(f, dispatchId, 'x', {startSupervisor: startInProcess(f)});
  const finished = runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, graceMs: 300, heartbeatMs: 100});
  for (const end = Date.now() + 20000; (await readLease(f.claudeHome, dispatchId)).state !== 'running' && Date.now() < end;) await sleep(50);
  await sleep(500);
  await requestCancel(f.claudeHome, dispatchId);
  await finished;
  const cancelled = JSON.parse(await fs.readFile(path.join(dirOf(f, dispatchId), 'record.json'), 'utf8'));
  assert.deepEqual([cancelled.state, Object.hasOwn(cancelled, 'cliError')], ['cancelled', false]);
});

test('supervisor lease writes during concurrent prepare-dispatch never surface activation_unverified', {skip: DETACHED_CODEX_SKIP}, async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_tester: 'codex'}, limits: {total: 200, concurrent: 100}});
  await f.codex.setScenario(codexOk(f, 40, {delayMs: 1200}));
  const first = await prepare(f, 'arc_planner');
  const running = run(f, first.dispatchId);
  const results = await Promise.all(Array.from({length: 20}, () => prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: nextId(), taskId: nextId()}, expectedRevision: f.revision, policy: policyWith()})));
  await running;
  for (const result of results) assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.equal(results.some(result => codes(result).includes('activation_unverified')), false);
  const done = await settle(f, first.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons) + await fs.readFile(path.join(dirOf(f, first.dispatchId), 'record.json'), 'utf8').catch(() => ''));
});

const RESUME_CLAUDE_TARGET = process.platform === 'win32';
async function seedTerminalPathLease(f, dispatchId, extra = {}) {
  const timestamp = '2026-01-01T00:00:00.000Z';
  return createLease(f.claudeHome, {
    version: 1, dispatchId, workflowId: 'wf-1', taskId: dispatchId, requestId: `seed-${dispatchId}`,
    role: 'arc_scouter', route: 'native', hostPlatform: 'claude', executionEnvironment: 'claude-cli',
    revision: f.revision, profileHash: null, argsDigest: null, state: 'reserved', supervisor: null,
    child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [],
    resultPath: null, segment: 0, nativeAgentId: null, createdAt: timestamp, updatedAt: timestamp, ...extra,
  });
}

const nativeServiceDirectory = (f, dispatchId) => path.join(f.claudeHome, 'arc-role-dispatch-native', dispatchId);
async function seedNativeServiceSnapshot(f, dispatchId) {
  const directory = nativeServiceDirectory(f, dispatchId);
  await mkdirOwned(directory, {recursive: true, mode: 0o700});
  await writeOwned(path.join(directory, 'host-services.json'), JSON.stringify({services: [], pending: null}), 0o600);
  return path.join(directory, 'record.json');
}

test('native terminal observe stops host services and returns toolAccess', async t => {
  const f = await createRoutingFixture(t);
  for (const event of ['completed', 'failed', 'cancelled']) {
    await t.test(event, async () => {
      const {dispatchId} = await seedTerminalPathLease(f, `observe-${event}`, {state: 'running', nativeAgentId: 'agent-1'});
      const record = await seedNativeServiceSnapshot(f, dispatchId);
      const result = await recordRoleObservation({context: f.context(), dispatchId, event, policy: policyWith()});
      assert.equal(result.routeStatus, event);
      assert.equal((await readLease(f.claudeHome, dispatchId)).state, event);
      assert.equal(result.toolAccess?.hostServiceRecovery, 'warning');
      assert.equal(JSON.parse(await fs.readFile(record, 'utf8')).hostServiceRecovery, 'warning');
    });
  }
});

test('native terminal event without services keeps the previous result', async t => {
  const f = await createRoutingFixture(t);
  const {dispatchId} = await seedTerminalPathLease(f, 'observe-no-services');
  const result = await recordRoleObservation({context: f.context(), dispatchId, event: 'cancelled', policy: policyWith()});
  assert.equal(result.decision, 'allow');
  assert.equal(result.routeStatus, 'cancelled');
  assert.equal(Object.hasOwn(result, 'toolAccess'), false);
  await assert.rejects(fs.stat(nativeServiceDirectory(f, dispatchId)), {code: 'ENOENT'});
});

test('resume auto-cancel stops stale native host services', async t => {
  // On win32 a Codex target needs the real sandbox check after the auto-cancel, so win32 uses a Claude target under a Codex host.
  const claudeTarget = RESUME_CLAUDE_TARGET;
  const f = await createRoutingFixture(t, claudeTarget ? {roles: {arc_planner: 'claude'}, hostPlatform: 'codex'} : {roles: {arc_planner: 'codex'}});
  const host = claudeTarget ? {hostPlatform: 'codex', executionEnvironment: 'codex-cli'} : {};
  const bridge = await seedTerminalPathLease(f, 'resume-bridge', {
    role: 'arc_planner', route: 'bridge', state: 'completed', sessionId: 'seed-session', ...host,
  });
  const native = await seedTerminalPathLease(f, 'resume-stale-native', host);
  const record = await seedNativeServiceSnapshot(f, native.dispatchId);
  const now = Date.parse(native.updatedAt) + DEFAULT_POLICY.staleReservedMs;
  const result = await resumeRoleDispatch({context: f.context(), dispatchId: bridge.dispatchId, brief: 'continue', now, policy: policyWith()});
  assert.deepEqual(result.autoCancelled?.map(({dispatchId}) => dispatchId), [native.dispatchId], JSON.stringify({decision: result.decision, reasons: result.reasons}));
  assert.equal((await readLease(f.claudeHome, native.dispatchId)).state, 'cancelled');
  assert.equal(JSON.parse(await fs.readFile(record, 'utf8')).hostServiceRecovery, 'warning');
});

test('native observe started→completed records operator-attested claims; invalid transitions are denied', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  const native = await prepare(f, 'arc_scouter');
  const observe = extra => recordRoleObservation({context: f.context(), dispatchId: native.dispatchId, policy: policyWith(), ...extra});
  assert.equal((await observe({})).decision, 'deny', 'native requires an event');
  assert.equal((await observe({event: 'completed'})).decision, 'deny', 'reserved cannot complete');
  assert.equal((await observe({event: 'started'})).decision, 'deny', 'started needs nativeAgentId');
  assert.equal((await observe({event: 'bogus', nativeAgentId: 'a'})).decision, 'deny');
  assert.equal((await observe({event: 'started', nativeAgentId: 'agent-1', waitMs: 10})).decision, 'deny', 'native takes no waitMs');
  const started = await observe({event: 'started', nativeAgentId: 'agent-1'});
  assert.equal(started.decision, 'allow');
  assert.equal(started.routeStatus, 'running');
  assert.equal((await observe({event: 'started', nativeAgentId: 'agent-2'})).decision, 'deny', 'running cannot start again');
  const done = await observe({event: 'completed'});
  assert.equal(done.routeStatus, 'completed');
  assert.equal(done.supportStatus, 'unverified');
  for (const claim of Object.values(done.claims)) assert.equal(claim.level, 'operator-attested');
  assert.equal((await readLease(f.claudeHome, native.dispatchId)).nativeAgentId, 'agent-1');
  assert.equal((await observe({event: 'failed'})).decision, 'deny', 'terminal is final');
  const other = await prepare(f, 'arc_reviewer');
  const failedEarly = await recordRoleObservation({context: f.context(), dispatchId: other.dispatchId, event: 'failed', policy: policyWith()});
  assert.equal(failedEarly.decision, 'deny', 'reserved cannot fail');
  await recordRoleObservation({context: f.context(), dispatchId: other.dispatchId, event: 'started', nativeAgentId: 'agent-3', policy: policyWith()});
  const cancelled = await recordRoleObservation({context: f.context(), dispatchId: other.dispatchId, event: 'cancelled', policy: policyWith()});
  assert.equal(cancelled.routeStatus, 'cancelled');
  const bridge = await prepare(f, 'arc_planner');
  assert.equal((await recordRoleObservation({context: f.context(), dispatchId: bridge.dispatchId, event: 'started', nativeAgentId: 'x', policy: policyWith()})).decision, 'deny', 'bridge takes no native event');
  for (const waitMs of [-1, 600001, 1.5, '5']) assert.equal((await recordRoleObservation({context: f.context(), dispatchId: bridge.dispatchId, waitMs, policy: policyWith()})).decision, 'deny', String(waitMs));
  assert.equal((await recordRoleObservation({context: f.context({workflowId: 'other-wf'}), dispatchId: bridge.dispatchId, policy: policyWith()})).decision, 'deny', 'another workflow cannot observe it');
});

const problems = result => (result.invalidFields ?? []).map(({field, problem, expected}) => [field, problem, expected]);

test('observe reports each rejected value without echoing inputs', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  const native = await prepare(f, 'arc_scouter'), bridge = await prepare(f, 'arc_planner');
  const observe = (dispatchId, extra = {}, context = f.context()) => recordRoleObservation({context, dispatchId, policy: policyWith(), ...extra});
  const wait = 'integer from 0 to 600000', agent = '1 to 256 characters without control characters';
  for (const [id, extra, expected] of [
    [bridge.dispatchId, {context: f.context({hostPlatform: 'bogus'})}, [['hostPlatform', 'invalid_value', 'registered host platform ID']]],
    [bridge.dispatchId, {context: f.context({executionEnvironment: f.claudeTarget ? 'claude-cli' : 'codex-cli'})}, [['executionEnvironment', 'invalid_value', 'execution environment of hostPlatform']]],
    [bridge.dispatchId, {context: f.context({workflowId: ''})}, [['workflow', 'invalid_value', 'workflow ID']]],
    [bridge.dispatchId, {context: f.context({cwd: null})}, [['cwd', 'invalid_value', 'absolute workspace path']]],
    [bridge.dispatchId, {waitMs: 600001}, [['waitMs', 'out_of_range', wait]]],
    [bridge.dispatchId, {waitMs: -1}, [['waitMs', 'out_of_range', wait]]],
    [bridge.dispatchId, {waitMs: 1.5}, [['waitMs', 'invalid_value', wait]]],
    ['.hidden', {}, [['dispatchId', 'invalid_value', 'dispatch ID']]],
    [native.dispatchId, {event: 'bogus'}, [['event', 'invalid_value', 'started, completed, failed, cancelled']]],
    [native.dispatchId, {event: 'started', nativeAgentId: ''}, [['nativeAgentId', 'invalid_value', agent]]],
    [bridge.dispatchId, {waitMs: 600001, event: 'completed', nativeAgentId: 'a'}, [['waitMs', 'out_of_range', wait], ['nativeAgentId', 'not_allowed', 'only with event started']]],
    [native.dispatchId, {waitMs: 1}, [['waitMs', 'not_allowed', 'bridge dispatches only'], ['event', 'missing', 'required for native dispatches']]],
    [bridge.dispatchId, {event: 'started', nativeAgentId: 'a'}, [['event', 'not_allowed', 'native dispatches only'], ['nativeAgentId', 'not_allowed', 'native dispatches only']]],
    [native.dispatchId, {event: 'completed'}, [['event', 'invalid_state', 'lease state: running']]],
    [native.dispatchId, {event: 'cancelled', nativeAgentId: 'a'}, [['nativeAgentId', 'not_allowed', 'only with event started']]],
    [native.dispatchId, {event: 'started'}, [['nativeAgentId', 'missing', 'required with event started']]],
  ]) {
    const result = await observe(id, extra);
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(problems(result), expected, JSON.stringify(extra));
  }
  assert.equal((await observe(native.dispatchId, {event: 'cancelled'})).routeStatus, 'cancelled');
  const cancelled = await observe(native.dispatchId, {event: 'cancelled'});
  assert.deepEqual(codes(cancelled), ['invalid_request']);
  assert.deepEqual(problems(cancelled), [['event', 'invalid_state', 'lease state: running, reserved']]);
  const missing = await observe('no-such-dispatch');
  const foreign = await observe(bridge.dispatchId, {}, f.context({workflowId: 'other-wf'}));
  assert.deepEqual(problems(missing), [['dispatchId', 'not_matched', 'dispatch of this workflow and host']]);
  assert.deepEqual({...missing, dispatchId: null}, {...foreign, dispatchId: null});
  const marker = 'INPUT-MARKER';
  const echoed = await observe(bridge.dispatchId, {waitMs: marker, event: marker, nativeAgentId: marker + '\n'});
  assert.equal(JSON.stringify(echoed).includes(marker), false);
});

test('cwd in a subdirectory uses the worktree root for -C and snapshots', async t => {
  const f = await setup(t);
  await fs.mkdir(path.join(f.cwd, 'sub/deeper'), {recursive: true});
  await f.codex.setScenario(codexOk(f, 50, {writes: [{path: path.join(f.cwd, 'top.txt'), content: 'outside the subdirectory\n'}]}));
  const context = f.context({cwd: path.join(f.cwd, 'sub/deeper')});
  const prepared = await prepare(f, 'arc_planner', {context});
  const started = await run(f, prepared.dispatchId, 'x', {context});
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const done = await settle(f, prepared.dispatchId, {context});
  const [record] = await records(f.codex);
  // Only the Codex CLI takes the worktree root as -C; a Claude child is started with it as its cwd.
  if (!f.claudeTarget) assert.equal(record.argv[record.argv.indexOf('-C') + 1], f.cwd);
  assert.equal(record.cwd, f.cwd);
  assert.equal(done.routeStatus, 'failed');
  assert.deepEqual(codes(done), ['permission_violation_observed']);
  assert.ok(done.resultPath.startsWith(path.join(f.cwd, '.git/arc/workflows/wf-1/dispatches/')));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(artifactOf({resultPath: done.resultPath}), 'record.json'), 'utf8')).violations.changedPaths, ['top.txt']);
});

test('installed cli maps run-dispatch and observe results to exit codes and validates exact keys', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  await f.codex.setScenario(codexOk(f, 60));
  const base = hostBase(f);
  const prepared = await prepare(f, 'arc_planner');
  const extraKey = await runRequest(f, 'run-dispatch', {...base, dispatchId: prepared.dispatchId, brief: 'x', extra: 1});
  assert.equal(extraKey.code, 2);
  assert.deepEqual(codes(extraKey.json), ['invalid_request']);
  const missing = await runRequest(f, 'run-dispatch', {...base, dispatchId: prepared.dispatchId});
  assert.equal(missing.code, 2);
  const unknownObserve = await runRequest(f, 'observe', {...base, dispatchId: prepared.dispatchId, nope: 1});
  assert.equal(unknownObserve.code, 2);
  assert.equal((await records(f.codex)).length, 0);
  const started = await runRequest(f, 'run-dispatch', {...base, dispatchId: prepared.dispatchId, brief: 'x'});
  assert.equal(started.code, 0, started.stderr);
  assert.equal(started.json.routeStatus, 'starting');
  assert.equal(started.json.workflowId, 'wf-1');
  let observed;
  for (const end = Date.now() + 40000; ;) { observed = await runRequest(f, 'observe', {...base, dispatchId: prepared.dispatchId, waitMs: 2000}); if (TERMINAL.includes(observed.json.routeStatus) || Date.now() > end) break; }
  assert.equal(observed.code, 0);
  assert.equal(observed.json.routeStatus, 'completed');
  await f.codex.setScenario({events: codexEvents(THREAD(61), [{type: 'turn.failed', error: {message: 'x'}}]), exitCode: 1, writes: [rolloutFile(f, THREAD(61))]});
  const second = await prepare(f, 'arc_planner');
  await runRequest(f, 'run-dispatch', {...base, dispatchId: second.dispatchId, brief: 'x'});
  for (const end = Date.now() + 40000; ;) { observed = await runRequest(f, 'observe', {...base, dispatchId: second.dispatchId, waitMs: 2000}); if (TERMINAL.includes(observed.json.routeStatus) || Date.now() > end) break; }
  assert.equal(observed.json.routeStatus, 'failed');
  assert.equal(observed.code, 3);
});

test('routing commands report missing keys, unknown keys and values in one response', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  const base = hostBase(f);
  const combined = await runRequest(f, 'observe', {...base, nope: 1, 'bad key\n': 2, 'other bad': 3, waitMs: 600001});
  assert.equal(combined.code, 2);
  assert.deepEqual(problems(combined.json), [
    ['dispatchId', 'missing', 'required key'],
    ['nope', 'not_allowed', 'key not accepted by this command'],
    ['<unrecognized key>', 'not_allowed', 'key not accepted by this command'],
    ['waitMs', 'out_of_range', 'integer from 0 to 600000'],
  ]);
  const many = await runRequest(f, 'observe', {...base, ...Object.fromEntries(Array.from({length: 40}, (_, i) => [`k${i}`, i]))});
  assert.equal(many.json.invalidFields.length, 32);
  for (const command of ['routing-status', 'run-dispatch', 'resume', 'cancel']) {
    const result = await runRequest(f, command, {...base, nope: 1});
    assert.deepEqual(codes(result.json), ['invalid_request']);
    assert.ok(problems(result.json).some(([field, problem]) => field === 'nope' && problem === 'not_allowed'), command);
  }
  const cleanup = await runRequest(f, 'cleanup-dispatches', {...base, nope: 1});
  assert.equal(Object.hasOwn(cleanup.json, 'invalidFields'), false);
});

test('store heartbeat and cancel marker files stay out of lease listings and are written without the lock', async t => {
  const f = await setup(t);
  const prepared = await prepare(f, 'arc_planner');
  assert.equal(await readHeartbeat(f.claudeHome, prepared.dispatchId), null);
  await writeHeartbeat(f.claudeHome, prepared.dispatchId, {at: 1234, pid: 42});
  assert.deepEqual(await readHeartbeat(f.claudeHome, prepared.dispatchId), {at: 1234, pid: 42});
  assert.equal(await cancelRequested(f.claudeHome, prepared.dispatchId), false);
  await requestCancel(f.claudeHome, prepared.dispatchId);
  assert.equal(await cancelRequested(f.claudeHome, prepared.dispatchId), true);
  assert.deepEqual((await listLeases(f.claudeHome)).map(lease => lease.dispatchId), [prepared.dispatchId]);
  if (process.platform !== 'win32') assert.equal(await mode(path.join(dispatchDirectory(f.claudeHome), `${prepared.dispatchId}.heartbeat.json`)), 0o600);
});

test('cancel marker stops the child group and the supervisor records cancelled only after the exit is observed', async t => {
  const f = await setup(t);
  await f.codex.setScenario({...codexOk(f, 70), hang: true});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
  const finished = runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, graceMs: 300, heartbeatMs: 100});
  for (const end = Date.now() + 20000; (await readLease(f.claudeHome, prepared.dispatchId)).state !== 'running' && Date.now() < end;) await sleep(50);
  await requestCancel(f.claudeHome, prepared.dispatchId);
  await finished;
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'cancelled');
  assert.deepEqual(lease.reasons, []);
  assert.equal(alive(lease.child.pid), false);
});

// Leader dies on SIGTERM at once while a grandchild ignores SIGTERM: only the group SIGKILL after the grace period removes it.
async function installStubbornGrandchild(f, gcFile) {
  const script = `#!${process.execPath}
const cp=require('node:child_process'),fs=require('node:fs');
${FAKE_CODEX_APP_SERVER}
const args=process.argv.slice(2);
if(args[0]==='app-server'){appServer({});}else {
if(args[0]==='login'){process.stdout.write('Logged in');process.exit(0);}
if(args.length===1&&args[0]==='--version'){process.stdout.write('codex-cli 0.167.0');process.exit(0);}
fs.readFileSync(0);
const gc=cp.spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
fs.writeFileSync(${JSON.stringify(gcFile)},String(gc.pid));
process.stdout.write(JSON.stringify({type:'thread.started',thread_id:${JSON.stringify(THREAD(80))}})+'\\n');
setInterval(()=>{},1000);
}
`;
  await installScriptCli(f.binDir, 'codex', script);
  await fs.mkdir(path.join(f.codexHome, 'sessions/2026/11/10'), {recursive: true});
  const rollout = rolloutFile(f, THREAD(80));
  await fs.writeFile(rollout.path, rollout.content);
}
for (const path_ of ['timeout', 'cancel']) {
  test(`${path_}: grandchild ignoring SIGTERM is killed after the leader already exited, and the terminal state follows the group exit`, {skip: process.platform === 'win32' && 'POSIX-only: SIGTERM-ignoring grandchild in a process group (win32 ends the Job)'}, async t => {
    const f = await setup(t);
    const gcFile = path.join(f.base, 'gc.pid');
    await installStubbornGrandchild(f, gcFile);
    const prepared = await prepare(f, 'arc_planner');
    await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
    const finished = runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, timeoutMs: path_ === 'timeout' ? 800 : 600000, graceMs: 400, heartbeatMs: 100});
    if (path_ === 'cancel') {
      for (const end = Date.now() + 20000; (await readLease(f.claudeHome, prepared.dispatchId)).state !== 'running' && Date.now() < end;) await sleep(50);
      for (const end = Date.now() + 5000; !(await fs.readFile(gcFile, 'utf8').catch(() => '')) && Date.now() < end;) await sleep(50);
      await requestCancel(f.claudeHome, prepared.dispatchId);
    }
    await finished;
    const lease = await readLease(f.claudeHome, prepared.dispatchId);
    const gc = Number(await fs.readFile(gcFile, 'utf8'));
    t.after(() => { try { process.kill(gc, 'SIGKILL'); } catch { /* gone */ } });
    assert.equal(alive(gc), false, 'grandchild must be gone before the terminal state is recorded');
    assert.equal(lease.state, path_ === 'timeout' ? 'failed' : 'cancelled');
    assert.deepEqual(lease.reasons.map(reason => reason.code), path_ === 'timeout' ? ['timeout'] : []);
  });
}

test('missing session id with a result event records unknown execution_identity_unverified and keeps the slot and resultPath', {skip: DETACHED_CODEX_SKIP && `${DETACHED_CODEX_SKIP}; the Claude init event always carries a session id`}, async t => {
  const f = await setup(t, {limits: {total: 100, concurrent: 1}});
  await f.codex.setScenario({events: [{type: 'turn.completed'}], outputFile: 'RESULT WITHOUT IDENTITY'});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'unknown');
  assert.equal(done.decision, 'hold');
  assert.deepEqual(codes(done), ['execution_identity_unverified']);
  assert.equal(await fs.readFile(done.resultPath, 'utf8'), 'RESULT WITHOUT IDENTITY');
  const next = await prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_planner', requestId: nextId(), taskId: nextId()}, expectedRevision: f.revision, policy: policyWith()});
  assert.ok(codes(next).includes('capacity_exhausted'), 'unknown keeps the slot');
});

test('Claude init permissionMode mismatch and mcp tool exposure fail permission_scope_mismatch; Codex approval_policy mismatch too', async t => {
  const f = await setup(t, {roles: {arc_scouter: 'claude', arc_planner: 'codex'}, hostPlatform: 'codex'});
  const tools = bridgeTools(claudeTools(f, 'scouter'));
  const gates = policyWith(hostClaudeGates);
  for (const init of [claudeInit(tools, {permissionMode: 'bypassPermissions'}), claudeInit([...tools, 'mcp__srv__tool'])]) {
    await f.claude.setScenario({events: [init], hang: true});
    const prepared = await prepare(f, 'arc_scouter', {policy: gates, context: f.context({hostPlatform: 'codex', executionEnvironment: 'codex-cli'})});
    await run(f, prepared.dispatchId, 'x', {context: f.context({hostPlatform: 'codex', executionEnvironment: 'codex-cli'})});
    const done = await settle(f, prepared.dispatchId, {context: f.context({hostPlatform: 'codex', executionEnvironment: 'codex-cli'})});
    assert.equal(done.routeStatus, 'failed');
    assert.equal(codes(done)[0], 'permission_scope_mismatch');
  }
});

test('Codex turn_context approval_policy mismatch fails permission_scope_mismatch', {skip: DETACHED_CODEX_SKIP && `${DETACHED_CODEX_SKIP}; the Codex rollout turn_context approval policy has no Claude equivalent`}, async t => {
  const f = await setup(t);
  await f.codex.setScenario({...codexOk(f, 81, {}, {sandbox: 'read-only', approval: 'on-request'}), hang: true});
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'failed');
  assert.equal(codes(done)[0], 'permission_scope_mismatch');
});

for (const survives of [false, true]) {
  test(`post-spawn exception ${survives ? 'with a surviving child records unknown' : 'with a stopped child records failed'} in record.json with spawned and childPid`, {skip: process.platform === 'win32' && 'POSIX-only: process-group kill(-pid) of the spawned child (win32 binds the group with the Job)'}, async t => {
    const f = await setup(t);
    await f.codex.setScenario({...codexOk(f, survives ? 91 : 90), hang: true});
    const prepared = await prepare(f, 'arc_planner');
    await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
    let spawnedPid;
    await runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, graceMs: 200, heartbeatMs: 100,
      afterSpawn: async child => { spawnedPid = child.pid; throw Error('injected'); }, ...(survives ? {signalGroup: () => {}} : {})});
    const lease = await readLease(f.claudeHome, prepared.dispatchId);
    const record = JSON.parse(await fs.readFile(path.join(dirOf(f, prepared.dispatchId), 'record.json'), 'utf8'));
    if (process.platform !== 'win32') assert.equal(await mode(path.join(dirOf(f, prepared.dispatchId), 'record.json')), 0o600);
    assert.equal(record.spawned, true);
    assert.equal(record.childPid, spawnedPid);
    t.after(() => { try { process.kill(-spawnedPid, 'SIGKILL'); } catch { /* gone */ } });
    if (survives) {
      assert.equal(lease.state, 'unknown');
      assert.equal(record.state, 'unknown');
      assert.deepEqual(record.reasons, ['execution_failed', 'terminal_state_unverified']);
      assert.deepEqual(lease.reasons.map(r => r.code), ['execution_failed', 'terminal_state_unverified']);
      assert.equal(alive(record.childPid), true);
      process.kill(-record.childPid, 'SIGKILL');
    } else {
      assert.equal(lease.state, 'failed');
      assert.equal(record.state, 'failed');
      assert.deepEqual(record.reasons, ['execution_failed']);
      assert.equal(alive(record.childPid), false);
    }
  });
}

// Leader exits on its own (exit 0 after turn.completed) while a grandchild keeps running in the process group.
async function installOrphaningCodex(f, {gcFile, readyFile, termWrite = null, ignoreTerm = false, thread = 90}) {
  const gcSource = `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ''}${termWrite ? `process.on('SIGTERM',()=>{require('fs').writeFileSync(${JSON.stringify(termWrite)},'late');process.exit(0)});` : ''}require('fs').writeFileSync(${JSON.stringify(readyFile)},'1');setInterval(()=>{},1000);`;
  const script = `#!${process.execPath}
const cp=require('node:child_process'),fs=require('node:fs');
${FAKE_CODEX_APP_SERVER}
const args=process.argv.slice(2);
if(args[0]==='app-server'){appServer({});}else {
if(args[0]==='login'){process.stdout.write('Logged in');process.exit(0);}
if(args.length===1&&args[0]==='--version'){process.stdout.write('codex-cli 0.167.0');process.exit(0);}
fs.readFileSync(0);
const at=args.indexOf('-o');if(at>=0)fs.writeFileSync(args[at+1],'RESULT TEXT');
const gc=cp.spawn(process.execPath,['-e',${JSON.stringify(gcSource)}],{stdio:'ignore'});
gc.unref();fs.writeFileSync(${JSON.stringify(gcFile)},String(gc.pid));
while(!fs.existsSync(${JSON.stringify(readyFile)}))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
process.stdout.write(JSON.stringify({type:'thread.started',thread_id:${JSON.stringify(THREAD(thread))}})+'\\n'+JSON.stringify({type:'turn.completed'})+'\\n');
}
`;
  await installScriptCli(f.binDir, 'codex', script);
  const rollout = rolloutFile(f, THREAD(thread));
  await fs.mkdir(path.dirname(rollout.path), {recursive: true});
  await fs.writeFile(rollout.path, rollout.content);
}
const runOrphanDispatch = async (f, extra = {}) => {
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId, 'x', {startSupervisor: startInProcess(f)});
  await runSupervisor({codexHome: f.claudeHome, dispatchId: prepared.dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, graceMs: 300, heartbeatMs: 100, ...extra});
  return prepared.dispatchId;
};
const recordOf = async (f, id, segment = 0) => JSON.parse(await fs.readFile(path.join(dirOf(f, id), ...(segment ? ['segments', String(segment)] : []), 'record.json'), 'utf8'));

for (const {name, role, toolAccess, gate} of [
  {name: 'v4 bridge lease with toolAccess null runs like a v2 lease', role: 'arc_planner', gate: null},
  {name: 'v4 with toolAccess runs like v3', role: 'arc_tester', gate: {kind: 'tester', mode: 'task'},
    toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: ['ci']}},
]) test(name, async t => {
  const f = await setup(t, {roles: {[role]: 'codex'}, windowsCodex: role === 'arc_tester'});
  const {dispatchId} = await prepare(f, role, {extra: toolAccess ? {toolAccess} : {}});
  const reserved = await readLease(f.claudeHome, dispatchId);
  assert.equal(reserved.version, 5);
  await f.codex.setScenario(codexOk(f, 115, {}, {sandbox: toolAccess ? 'workspace-write' : 'read-only'}));
  const scratch = path.join(f.base, 'scratch');
  const scratchIo = {
    create: input => scratchApi.createScratch({...input, scratch, parent: null}),
    collect: input => scratchApi.collectEvidence({...input, scratch}),
    remove: (_filename, options) => scratchApi.removeScratch(scratch, options),
  };
  const execute = async () => {
    const {decision, reasons} = await run(f, dispatchId, 'version parity', {startSupervisor: startInProcess(f)});
    assert.equal(decision, 'allow', JSON.stringify(reasons));
    const started = await readLease(f.claudeHome, dispatchId);
    await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env,
      scratchIo, heartbeatMs: 50, graceMs: 100, ...codexOptions(f)});
    const record = await recordOf(f, dispatchId);
    assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
    assert.match(record.argsDigest, /^sha256:[a-f0-9]{64}$/);
    assert.equal(record.argsDigest, started.argsDigest);
    return {decision, reasons, argsDigest: record.argsDigest};
  };
  const {ui: _ui, gate: _gate, toolAccess: _toolAccess, ...legacyFields} = reserved;
  const legacyVersion = toolAccess ? 3 : 2;
  const legacyLease = {...legacyFields, version: legacyVersion, ...(toolAccess ? {toolAccess} : {})};
  await withRoutingLock(f.claudeHome, () => writeLease(f.claudeHome, legacyLease));
  assert.equal((await readLease(f.claudeHome, dispatchId)).version, legacyVersion);
  const previous = await execute();
  // The dispatch ID and result path are part of the invocation, so reuse both.
  await fs.rm(dirOf(f, dispatchId), {recursive: true});
  await withRoutingLock(f.claudeHome, () => writeLease(f.claudeHome, {...legacyFields, version: 4, toolAccess: toolAccess ?? null, gate}));
  assert.deepEqual(await execute(), previous);
});

// Linux scratch roots follow os.tmpdir(); darwin keeps /private/tmp.
const posixScratchRoot = process.platform === 'linux' ? fsSync.realpathSync(os.tmpdir()) : '/private/tmp';
// The scratch of a Codex writer; on win32 it lives in the user's Temp folder.
const codexScratch = dispatchId => process.platform === 'win32' ? path.join(fsSync.realpathSync.native(os.tmpdir()), `arc-bridge-${dispatchId.slice(0, 8)}`)
  : `${posixScratchRoot}/arc-bridge-${dispatchId.slice(0, 8)}`;

async function scratchDispatch(t, {role = 'arc_implementer', hang = false, snapshotFailure = false, removeFails = false, preExisting = false, toolAccess, observeToolContext} = {}) {
  const f = await setup(t, {roles: {[role]: 'codex'}, windowsCodex: role !== 'arc_planner'});
  const {dispatchId} = await prepare(f, role, {extra: toolAccess ? {toolAccess} : {}});
  const scratch = path.join(f.base, 'scratch');
  if (preExisting) await fs.mkdir(scratch);
  await f.codex.setScenario({...codexOk(f, 110, {}, {sandbox: role === 'arc_planner' ? 'read-only' : 'workspace-write'}), hang});
  if (role !== 'arc_planner') {
    const filename = fakeCliFile(f.binDir, 'codex');
    const source = await fs.readFile(filename, 'utf8');
    const marker = "let stdin='';";
    assert.ok(source.includes(marker));
    const evidence = path.join(scratch, 'evidence', 'child.txt');
    await fs.writeFile(filename, source.replace(marker, `${marker}\n try { fs.writeFileSync(${JSON.stringify(evidence)}, 'from child'); } catch (error) { if (error.code !== 'ENOENT') throw error; }`));
  }
  let snapshotRead;
  const scratchIo = {
    async create(input) {
      assert.equal(input.scratch, codexScratch(dispatchId));
      const identity = await scratchApi.createScratch({...input, scratch, parent: null});
      if (snapshotFailure) {
        const readdir = fs.readdir;
        snapshotRead = t.mock.method(fs, 'readdir', (filename, ...args) => {
          if (filename === path.join(f.cwd, '.git', 'hooks')) throw Object.assign(Error('fixture snapshot failure'), {code: 'EACCES'});
          return readdir(filename, ...args);
        });
      }
      return identity;
    },
    collect: input => scratchApi.collectEvidence({...input, scratch}),
    remove: (_filename, options) => removeFails ? false : scratchApi.removeScratch(scratch, options),
  };
  const started = await run(f, dispatchId, 'scratch test', {startSupervisor: startInProcess(f), observeToolContext});
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const supervise = async ({scratchIo: overrides, ...options} = {}, segment = 0) => {
    try {
      await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, scratchIo: {...scratchIo, ...overrides}, heartbeatMs: 50, graceMs: 100, ...codexOptions(f), ...options});
    } finally { snapshotRead?.mock.restore(); }
    return recordOf(f, dispatchId, segment);
  };
  return {f, dispatchId, scratch, supervise};
}

test('supervisor prepares toolchain scratch after create', async t => {
  const {f, dispatchId, scratch, supervise} = await scratchDispatch(t);
  const calls = [];
  const scratchIo = {
    create(input) {
      calls.push(['create', input.scratch]);
      return scratchApi.createScratch({...input, scratch, parent: null});
    },
    prepare({scratch, grants, hostPaths, io}) {
      calls.push(['prepare', scratch, grants.envPresets, hostPaths, io]);
    },
  };
  const record = await supervise({scratchIo});
  const expectedScratch = codexScratch(dispatchId);
  assert.deepEqual(calls, [
    ['create', expectedScratch],
    ['prepare', expectedScratch, ['base', 'caches'], scratchApi.resolveHostPaths({env: f.env, userHome: f.userHome}), fs],
  ]);
  assert.equal(record.state, 'completed');
});

test('supervisor prepare failure is execution_failed and removes scratch', async t => {
  const {scratch, supervise} = await scratchDispatch(t);
  const removed = [];
  const record = await supervise({scratchIo: {
    prepare() { throw Error('fixture shim failure'); },
    remove(filename, options) {
      removed.push(filename);
      return scratchApi.removeScratch(scratch, options);
    },
  }});
  assert.equal(record.state, 'failed');
  assert.deepEqual(record.reasons, ['execution_failed']);
  assert.equal(record.spawned, false);
  assert.equal(removed.length, 1);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
});

test('scratch exists during the child and is removed after completion', async t => {
  const {f, dispatchId, scratch, supervise} = await scratchDispatch(t);
  const record = await supervise();
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.equal(record.toolAccess.scratch.removed, true);
  assert.equal(record.toolAccess.evidence.copied, 1);
  assert.equal(await fs.readFile(path.join(dirOf(f, dispatchId), 'evidence', 'child.txt'), 'utf8'), 'from child');
  assert.equal(record.argsDigest, (await readLease(f.claudeHome, dispatchId)).argsDigest);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
});

// The cdp fixture drives the macOS start path (DevToolsActivePort, sandbox-exec); the linux path cannot be injected into the preflight.
const linuxCdpSkip = process.platform === 'linux' && 'macOS-only: the cdp service fixture asserts the darwin preflight and start path';
async function serviceDispatch(t, {startFails = false, cleanupFails = false, startTimeUnavailable = false,
  snapshotWriteFails = false, quarantineFailure = null, replacedHostDir = false, fakeServices = [], failedService,
  chromiumOnly = false, targetPlatform = 'codex'} = {}) {
  const claudeTarget = targetPlatform === 'claude';
  const f = await setup(t, {roles: {arc_tester: targetPlatform}, hostPlatform: claudeTarget ? 'codex' : 'claude'});
  const service = chromiumOnly ? 'browser-playwright-chromium' : 'browser-cdp';
  const {PLAYWRIGHT_MEASURED_VERSION, PLAYWRIGHT_CHROMIUM_EXECUTABLE, PLAYWRIGHT_BROWSERS_DIR} =
    await import('../../lib/runtime/host-service.mjs');
  const endpoint = chromiumOnly ? {wsEndpoint: 'ws://127.0.0.1:41999/test', version: PLAYWRIGHT_MEASURED_VERSION}
    : {port: 41999, url: 'http://127.0.0.1:41999'};
  const access = fs.access;
  t.mock.method(fs, 'access', (filename, ...args) => {
    if (filename === '/usr/bin/sandbox-exec' || filename === '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ||
        filename.endsWith(PLAYWRIGHT_CHROMIUM_EXECUTABLE)) return Promise.resolve();
    return access(filename, ...args);
  });
  let policy = policyWith(claudeTarget ? hostClaudeGates : {});
  const globalRoot = path.join(f.base, 'global-modules');
  if (chromiumOnly || fakeServices.length) {
    const toolAccessGates = {...scratchApi.TOOL_ACCESS_GATES};
    for (const id of chromiumOnly ? [service] : fakeServices) {
      const mechanism = `service.${id}`;
      toolAccessGates[mechanism] = {...toolAccessGates[mechanism], codex: 'conditional'};
    }
    policy = {...policy, toolAccessGates};
    await fs.mkdir(path.join(globalRoot, 'playwright'), {recursive: true});
    await fs.writeFile(path.join(globalRoot, 'playwright', 'package.json'), JSON.stringify({version: PLAYWRIGHT_MEASURED_VERSION}));
    if (chromiumOnly) {
      await fs.mkdir(path.dirname(path.join(f.userHome, PLAYWRIGHT_BROWSERS_DIR, PLAYWRIGHT_CHROMIUM_EXECUTABLE)),
        {recursive: true});
    }
    const spawnSync = childProcess.spawnSync;
    t.mock.method(childProcess, 'spawnSync', (command, args, options) =>
      command === 'npm' && args.join(' ') === 'root -g'
        ? {status: 0, stdout: globalRoot + '\n', stderr: ''}
        : spawnSync(command, args, options));
  }
  const toolAccess = {network: null, domains: [], unixSockets: [], paths: [], services: [service, ...fakeServices], envPresets: []};
  const {dispatchId} = await prepare(f, 'arc_tester', {extra: {toolAccess}, policy});
  const scratchParent = claudeTarget ? `${posixScratchRoot}/claude-${process.getuid()}` : posixScratchRoot;
  const scratch = path.join(scratchParent, `arc-bridge-${dispatchId.slice(0, 8)}`);
  // Linux host directories also carry the uid (spec 9.7).
  const hostDir = `${posixScratchRoot}/arc-host-${process.platform === 'linux' ? `${process.geteuid()}-` : ''}${dispatchId.slice(0, 8)}`;
  if (claudeTarget) {
    await f.claude.setScenario({events: [claudeInit(bridgeTools(claudeTools(f, 'tester'))), claudeResult()], writes: [transcript(f)]});
  } else {
    await f.codex.setScenario(codexOk(f, 181, {}, {sandbox: 'workspace-write'}));
  }
  const started = await run(f, dispatchId, 'host service test', {startSupervisor: startInProcess(f), policy});
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));

  const events = [];
  const quarantines = [];
  const treeDeletes = [];
  const artifactDir = dirOf(f, dispatchId);
  const anchorDir = dispatchDirectory(f.claudeHome);
  const rename = fs.rename, rm = fs.rm;
  const replacement = path.join(f.base, 'host-replacement');
  if (replacedHostDir) {
    await fs.mkdir(replacement);
    const mkdir = fs.mkdir;
    t.mock.method(fs, 'mkdir', async (filename, options) => {
      const result = await mkdir(filename, options);
      if (filename === hostDir) {
        await rename(hostDir, path.join(f.base, 'original-host-dir'));
        await fs.symlink(replacement, hostDir);
      }
      return result;
    });
  }
  t.mock.method(fs, 'rename', async (from, to) => {
    if (from !== scratch && from !== hostDir) return rename(from, to);
    const atArtifact = to.startsWith(artifactDir + path.sep);
    assert.ok(atArtifact || to.startsWith(anchorDir + path.sep), to);
    events.push(from === scratch ? 'remove scratch' : 'remove host dir');
    quarantines.push({from, to});
    if ((from === scratch && quarantineFailure === 'EXDEV') || (atArtifact && quarantineFailure === 'artifact EXDEV')) {
      throw Object.assign(Error('different volume'), {code: 'EXDEV'});
    }
    await rename(from, to);
    if (from === scratch && quarantineFailure === 'changed identity') {
      await rename(to, to + '.original');
      await fs.mkdir(to);
    }
  });
  t.mock.method(fs, 'rm', (filename, options) => {
    if (options?.recursive && (filename === scratch || filename === hostDir
      || filename.startsWith(artifactDir + path.sep) || filename.startsWith(anchorDir + path.sep))) {
      treeDeletes.push(filename);
    }
    return rm(filename, options);
  });
  t.after(() => removeTree(scratch));
  t.after(() => removeTree(hostDir));
  const scratchIo = {
    create: scratchApi.createScratch,
    collect(input) {
      events.push('collect');
      return scratchApi.collectEvidence(input);
    },
  };
  let serviceProcess;
  const endpoints = {[service]: endpoint};
  for (const id of fakeServices) endpoints[id] = {wsEndpoint: `ws://127.0.0.1:42000/${id}`, version: '1.2.3'};
  const hostServiceIo = {
    spawn(_executable, args, options) {
      events.push('start service');
      if (startFails) throw Error('fixture start failure');
      if (chromiumOnly) {
        const script = "console.log(process.argv[1]); setInterval(() => {}, 1000);";
        serviceProcess = spawn(process.execPath, ['-e', script, JSON.stringify(endpoint)], options);
        return serviceProcess;
      }
      const dirArg = args.find(arg => arg.startsWith('--user-data-dir='));
      const portFile = path.join(dirArg.slice('--user-data-dir='.length), 'DevToolsActivePort');
      const script = "require('node:fs').writeFileSync(process.argv[1], '41999\\n'); setInterval(() => {}, 1000);";
      serviceProcess = spawn(process.execPath, ['-e', script, portFile], options);
      return serviceProcess;
    },
    kill(pid, signal) {
      if (signal === 'SIGTERM') events.push('stop service');
      return process.kill(pid, signal);
    },
    sleep: ms => sleep(Math.min(ms, 30)),
    ...(cleanupFails ? {removeDir: async () => { throw Error('fixture cleanup failure'); }} : {}),
  };
  if (fakeServices.length) {
    hostServiceIo.start = async input => {
      const {id} = input;
      if (id === service) return startHostService(input);
      assert.ok(fakeServices.includes(id));
      events.push(`start ${id}`);
      if (id === failedService) throw Error('fixture start failure');
      return {id, started: true, endpoint: endpoints[id], stop: async () => {
        events.push(`stop ${id}`);
        return 'ok';
      }};
    };
  }
  let servicesFile;
  const afterSpawn = async () => {
    events.push('spawn CLI');
    servicesFile = JSON.parse(await fs.readFile(path.join(scratch, 'services.json'), 'utf8'));
    if (!chromiumOnly) assert.deepEqual(servicesFile, endpoints);
  };
  if (snapshotWriteFails) {
    const writeFileSync = fsSync.writeFileSync;
    t.mock.method(fsSync, 'writeFileSync', (filename, ...args) => {
      if (typeof filename === 'string' && path.basename(filename).startsWith('host-services.json.')) {
        throw Object.assign(Error('fixture recovery write failure'), {code: 'ENOSPC'});
      }
      return writeFileSync(filename, ...args);
    });
  }
  const runServiceSupervisor = () => runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome,
    env: f.env, scratchIo, hostServiceIo, afterSpawn, heartbeatMs: 50, graceMs: 100, policy});
  let psPath = ORIGINAL_PATH;
  if (startTimeUnavailable) psPath = process.env.PATH; // The routing stub returns an intentionally unverified lstart.
  else if (!psAvailable()) {
    await fs.writeFile(path.join(f.base, 'ps'), `#!/usr/bin/env node
const [option, field, selector, pid] = process.argv.slice(2);
if (option !== '-o' || field !== 'lstart=' || selector !== '-p' || !/^[1-9][0-9]*$/.test(pid)) {
  process.exitCode = 1;
} else {
  try { process.kill(Number(pid), 0); console.log('Tue Nov 24 17:24:34 2026    '); }
  catch { process.exitCode = 1; }
}
`, {mode: 0o700});
    psPath = f.base + path.delimiter + process.env.PATH;
  }
  const supervise = () => withPath(psPath, runServiceSupervisor);
  await supervise();
  return {f, dispatchId, scratch, hostDir, endpoint, events, quarantines, treeDeletes, serviceProcess, supervise, policy, replacement,
    record: await recordOf(f, dispatchId), servicesFile};
}

test('normal cleanup quarantines scratch and hostDir and refuses unsafe recursive deletion', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  for (const failure of [null, 'EXDEV', 'changed identity']) {
    await t.test(failure ?? 'verified directories', async t => {
      const {record, scratch, hostDir, quarantines, treeDeletes} = await serviceDispatch(t, {quarantineFailure: failure});
      assert.equal(record.state, 'completed');
      const attempts = failure === 'EXDEV' ? [scratch, scratch, hostDir] : [scratch, hostDir];
      assert.deepEqual(quarantines.map(({from}) => from), attempts);
      assert.deepEqual(treeDeletes, quarantines.filter(({from}) => !failure || from === hostDir).map(({to}) => to));
      assert.equal(record.toolAccess.scratch.removed, !failure);
      if (failure === 'EXDEV') assert.ok((await fs.lstat(scratch)).isDirectory());
      if (failure === 'changed identity') assert.ok((await fs.lstat(quarantines[0].to)).isDirectory());
    });
  }
});

test('artifact EXDEV uses the anchor quarantine and leaves the dispatch resumable', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {f, dispatchId, scratch, hostDir, quarantines, treeDeletes, record, supervise, policy} =
    await serviceDispatch(t, {quarantineFailure: 'artifact EXDEV'});
  assert.equal(record.state, 'completed');
  assert.equal(record.toolAccess.scratch.removed, true);
  assert.deepEqual(quarantines.map(({from}) => from), [scratch, scratch, hostDir, hostDir]);
  const anchor = dispatchDirectory(f.claudeHome);
  const fallback = quarantines.filter(({to}) => to.startsWith(anchor + path.sep));
  assert.equal(fallback.length, 2);
  assert.deepEqual(treeDeletes, fallback.map(({to}) => to));
  for (const dir of [scratch, hostDir]) await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
  assert.deepEqual((await listLeases(f.claudeHome)).map(lease => lease.dispatchId), [dispatchId]);
  const resumed = await resumeRoleDispatch({context: f.context(), dispatchId, brief: 'continue after quarantine',
    startSupervisor: startInProcess(f), policy});
  assert.equal(resumed.routeStatus, 'starting', JSON.stringify(resumed.reasons));
  await supervise();
  assert.equal((await recordOf(f, dispatchId, 1)).state, 'completed');
});

test('replaced hostDir fails before service spawn and preserves the replacement', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {record, hostDir, replacement, events, quarantines} = await serviceDispatch(t, {replacedHostDir: true});
  assert.equal(record.state, 'failed');
  assert.deepEqual(record.reasons, ['execution_failed']);
  assert.equal(record.spawned, false);
  assert.ok(!events.includes('start service'));
  assert.ok(!quarantines.some(({from}) => from === hostDir));
  assert.equal(await fs.readlink(hostDir), replacement);
  assert.deepEqual(await fs.readdir(replacement), []);
});

test('service recovery recording failures warn without failing a ready service', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  for (const failure of ['startTimeUnavailable', 'snapshotWriteFails']) {
    await t.test(failure, async t => {
      const {events, endpoint, record} = await serviceDispatch(t, {[failure]: true});
      assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
      assert.deepEqual(record.reasons, []);
      assert.equal(record.toolAccess.hostServiceRecovery, 'warning');
      assert.deepEqual(record.toolAccess.hostServices, [{id: 'browser-cdp', started: true, endpoint, cleanup: 'ok'}]);
      assert.deepEqual(events, ['start service', 'spawn CLI', 'stop service', 'collect', 'remove scratch', 'remove host dir']);
    });
  }
});

test('supervisor records the host service group and directory identities in the segment artifact', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {f, dispatchId, serviceProcess, record} = await serviceDispatch(t);
  assert.equal(record.state, 'completed');
  const filename = path.join(dirOf(f, dispatchId), 'host-services.json');
  const snapshot = JSON.parse(await fs.readFile(filename, 'utf8'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(filename)).mode & 0o777, 0o600);
  assert.equal(snapshot.dispatchId, dispatchId);
  assert.equal(snapshot.segment, 0);
  assert.equal(snapshot.pending, null);
  assert.equal(snapshot.services.length, 1);
  const [{startTime, ...service}] = snapshot.services;
  assert.deepEqual(service, {id: 'browser-cdp', pid: serviceProcess.pid, pgid: serviceProcess.pid});
  if (!psAvailable()) assert.equal(startTime, 'Tue Nov 24 17:24:34 2026');
  assert.match(startTime, /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/);
  for (const {dev, ino} of [snapshot.hostDir, snapshot.scratch]) {
    assert.ok(Number.isSafeInteger(dev));
    assert.ok(Number.isSafeInteger(ino) && ino > 0);
  }
});

test('services start before spawn and stop before scratch removal', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {scratch, hostDir, endpoint, events, record} = await serviceDispatch(t);
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(events, ['start service', 'spawn CLI', 'stop service', 'collect', 'remove scratch', 'remove host dir']);
  assert.deepEqual(record.toolAccess.hostServices, [{id: 'browser-cdp', started: true, endpoint, cleanup: 'ok'}]);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  await assert.rejects(fs.lstat(hostDir), {code: 'ENOENT'});
});

test('bridge chromium services.json carries client while record.json hostServices keep their keys', {skip: HOST_SERVICE_SKIP}, async t => {
  const {f, endpoint, record, servicesFile} = await serviceDispatch(t, {chromiumOnly: true});
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(servicesFile, {'browser-playwright-chromium': {...endpoint, client: {
    packageJson: path.join(f.base, 'global-modules', 'playwright', 'package.json'), name: 'playwright',
  }}});
  assert.deepEqual(Object.keys(record.toolAccess.hostServices[0]).sort(), ['cleanup', 'endpoint', 'id', 'started']);
});

test('claude target tester with chromium runs and writes services.json', {skip: HOST_SERVICE_SKIP}, async t => {
  const {f, scratch, endpoint, record, servicesFile} = await serviceDispatch(t, {chromiumOnly: true, targetPlatform: 'claude'});
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(servicesFile, {'browser-playwright-chromium': {...endpoint, client: {
    packageJson: path.join(f.base, 'global-modules', 'playwright', 'package.json'), name: 'playwright',
  }}});
  const [{argv}] = await records(f.claude);
  const {env} = JSON.parse(argv[argv.indexOf('--settings') + 1]);
  assert.equal(env.ARC_HOST_SERVICES_FILE, path.join(scratch, 'services.json'));
  assert.equal(env.ARC_EVIDENCE_DIR, path.join(scratch, 'evidence'));
  assert.deepEqual(record.toolAccess.hostServices, [{id: 'browser-playwright-chromium', started: true, endpoint, cleanup: 'ok'}]);
});

test('service start failure is execution_failed without spawn', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {f, scratch, hostDir, events, record} = await serviceDispatch(t, {startFails: true});
  assert.equal(record.state, 'failed');
  assert.deepEqual(record.reasons, ['execution_failed']);
  assert.equal(record.spawned, false);
  assert.deepEqual(await records(f.codex), []);
  assert.deepEqual(events, ['start service', 'collect', 'remove scratch', 'remove host dir']);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  await assert.rejects(fs.lstat(hostDir), {code: 'ENOENT'});
});

test('service cleanup warning keeps completed state', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {endpoint, record} = await serviceDispatch(t, {cleanupFails: true});
  assert.equal(record.state, 'completed');
  assert.deepEqual(record.reasons, []);
  assert.deepEqual(record.toolAccess.hostServices, [{id: 'browser-cdp', started: true, endpoint, cleanup: 'warning'}]);
});

test('multiple host services stop in reverse order before evidence and directory cleanup', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {scratch, hostDir, events, record} = await serviceDispatch(t, {fakeServices: ['browser-playwright-chromium']});
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(events, [
    'start service', 'start browser-playwright-chromium', 'spawn CLI',
    'stop browser-playwright-chromium', 'stop service', 'collect', 'remove scratch', 'remove host dir',
  ]);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  await assert.rejects(fs.lstat(hostDir), {code: 'ENOENT'});
});

test('later host service start failure stops prior services in reverse order without spawning CLI', {skip: HOST_SERVICE_SKIP || linuxCdpSkip}, async t => {
  const {f, scratch, hostDir, events, record} = await serviceDispatch(t, {
    fakeServices: ['browser-playwright-chromium'], failedService: 'browser-playwright-chromium',
  });
  assert.equal(record.state, 'failed');
  assert.deepEqual(record.reasons, ['execution_failed']);
  assert.equal(record.spawned, false);
  assert.deepEqual(await records(f.codex), []);
  assert.deepEqual(events, [
    'start service', 'start browser-playwright-chromium', 'stop service', 'collect', 'remove scratch', 'remove host dir',
  ]);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  await assert.rejects(fs.lstat(hostDir), {code: 'ENOENT'});
});

test('Codex fake child receives env set items and argsDigest matches across run and supervisor', async t => {
  const {f, dispatchId, supervise} = await scratchDispatch(t, {
    toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: ['ci']},
  });
  const reservedDigest = (await readLease(f.claudeHome, dispatchId)).argsDigest;
  const result = await supervise();
  assert.equal(result.state, 'completed', JSON.stringify(result.reasons));
  const [{argv}] = await records(f.codex);
  assert.ok(argv.includes('shell_environment_policy.set.CI="1"'));
  assert.ok(argv.includes(`shell_environment_policy.set.TMPDIR=${JSON.stringify(codexScratch(dispatchId) + '/tmp')}`));
  assert.equal(argsDigest(argv), reservedDigest);
  assert.equal(result.argsDigest, reservedDigest);
});

test('supervisor rejects toolchain preset when host path violates rule', {skip: HOST_PATH_PRESET_SKIP}, async t => {
  const f = await setup(t, {roles: {arc_tester: 'codex'}});
  const root = await fs.realpath(f.base);
  const valid = path.join(root, 'gradle');
  const space = path.join(root, 'My Gradle');
  const protectedPath = path.join(f.userHome, '.ssh', 'gradle');
  const cliChild = path.join(f.codexHome, 'cache');
  const link = path.join(root, 'gradle-link');
  for (const dir of [valid, space, protectedPath, cliChild]) await fs.mkdir(dir, {recursive: true});
  await fs.symlink(valid, link, 'dir');
  const validEnv = {...f.env, GRADLE_USER_HOME: valid};
  const toolAccess = {network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: ['gradle']};
  for (const [name, value] of [
    ['relative', 'rel/g'],
    ['non-normalized', `${valid}/../gradle`],
    ['contains space', space],
    ['symlink', link],
    ['missing', path.join(root, 'missing')],
    ['user home', f.userHome],
    ['CLI home ancestor', root],
    ['CLI home descendant', cliChild],
    ['protected directory', protectedPath],
  ]) {
    await t.test(name, async () => {
      const context = f.context({env: validEnv});
      const {dispatchId} = await prepare(f, 'arc_tester', {context, extra: {toolAccess}});
      const started = await run(f, dispatchId, 'gradle preflight test', {context, startSupervisor: startInProcess(f)});
      assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
      const create = t.mock.fn();
      await runSupervisor({
        codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome,
        env: {...validEnv, GRADLE_USER_HOME: value}, scratchIo: {create},
      });
      const record = await recordOf(f, dispatchId);
      assert.equal(record.state, 'failed');
      assert.deepEqual(record.reasons, ['permission_scope_unverified']);
      assert.equal(create.mock.callCount(), 0);
    });
  }
});

test('supervisor rejects cargo when its shim host path violates a rule', {skip: HOST_PATH_PRESET_SKIP}, async t => {
  const f = await setup(t, {roles: {arc_tester: 'codex'}});
  const valid = path.join(f.base, 'cargo');
  const cliChild = path.join(f.codexHome, 'cache');
  const forbiddenChar = path.join(f.base, 'Cargo Cache');
  const link = path.join(f.base, 'cargo-link');
  for (const dir of [valid, cliChild, forbiddenChar]) await fs.mkdir(dir);
  await fs.symlink(valid, link, 'dir');
  const validEnv = {...f.env, CARGO_HOME: valid};
  const context = f.context({env: validEnv});
  const toolAccess = {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: ['cargo']};
  for (const [name, value] of [
    ['user home', f.userHome],
    ['CLI home descendant', cliChild],
    ['forbidden character', forbiddenChar],
    ['symlink', link],
  ]) {
    await t.test(name, async t => {
      const {dispatchId} = await prepare(f, 'arc_tester', {context, extra: {toolAccess}});
      const started = await run(f, dispatchId, 'cargo preflight test', {context, startSupervisor: startInProcess(f)});
      assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
      const create = t.mock.fn(() => { throw Error('Unexpected scratch creation'); });
      await runSupervisor({
        codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome,
        env: {...validEnv, CARGO_HOME: value}, scratchIo: {create},
      });
      const record = await recordOf(f, dispatchId);
      assert.equal(record.state, 'failed');
      assert.deepEqual(record.reasons, ['permission_scope_unverified']);
      assert.equal(create.mock.callCount(), 0);
    });
  }
});

test('supervisor rejects pnpm when present corepack host path violates rule', {skip: HOST_PATH_PRESET_SKIP}, async t => {
  const f = await setup(t, {roles: {arc_tester: 'codex'}});
  const root = await fs.realpath(f.base);
  const valid = path.join(root, 'corepack');
  const link = path.join(root, 'corepack-link');
  const absent = path.join(root, 'absent');
  await fs.mkdir(valid);
  await fs.symlink(valid, link, 'dir');
  const policy = policyWith({toolAccessGates: {...scratchApi.TOOL_ACCESS_GATES, 'env.pnpm': {codex: 'conditional'}}});
  const toolAccess = {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: ['pnpm']};
  const context = f.context({env: {...f.env, COREPACK_HOME: absent}});
  for (const [value, calls, reason] of [[link, 0, 'permission_scope_unverified'], [absent, 1, 'execution_failed']]) {
    const {dispatchId} = await prepare(f, 'arc_tester', {context, policy, extra: {toolAccess}});
    const started = await run(f, dispatchId, 'pnpm preflight test', {context, policy, startSupervisor: startInProcess(f)});
    assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
    const create = t.mock.fn(() => { throw Error('Stop after preflight without creating scratch'); });
    await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome,
      env: {...f.env, COREPACK_HOME: value}, policy, scratchIo: {create}});
    const record = await recordOf(f, dispatchId);
    assert.deepEqual(record.reasons, [reason]);
    assert.equal(create.mock.callCount(), calls);
  }
});

test('Claude fake child receives settings env and supervisor argsDigest matches run-dispatch', {skip: process.platform === 'win32' && 'asserts the env and the domains grant in the Claude settings: a win32 writer gets its environment from the command tool policy file and domains are unmeasured there; the win32 Claude implementer test below checks the digest and that the token value is absent from the arguments and the policy file, not that the variable is blanked'}, async t => {
  const f = await claudeSetup(t, {roles: {arc_tester: 'claude'}});
  const policy = policyWith(hostClaudeGates);
  const toolAccess = {network: 'domains', domains: ['example.com'], unixSockets: [], paths: [], services: [], envPresets: ['ci']};
  f.env = {...f.env, ARC_FAKE_TOKEN: SECRET};
  await f.claude.setScenario({events: [claudeInit(bridgeTools(claudeTools(f, 'tester'))), claudeResult()], writes: [transcript(f)]});
  const {dispatchId} = await prepare(f, 'arc_tester', {policy, extra: {toolAccess}});
  const started = await run(f, dispatchId, 'settings test', {policy, startSupervisor: startInProcess(f)});
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const reservedDigest = (await readLease(f.claudeHome, dispatchId)).argsDigest;
  const scratch = path.join(f.base, 'scratch');
  const scratchIo = {
    create: input => scratchApi.createScratch({...input, scratch, parent: null}),
    collect: input => scratchApi.collectEvidence({...input, scratch}),
    remove: (_filename, options) => scratchApi.removeScratch(scratch, options),
  };
  await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, scratchIo,
    heartbeatMs: 50, graceMs: 100});
  const record = await recordOf(f, dispatchId);
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  const [{argv}] = await records(f.claude);
  assert.deepEqual(claudeTools(f, 'tester'), ['Read', 'Grep', 'Glob', 'Bash', 'mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']);
  assert.equal(argv[argv.indexOf('--tools') + 1], 'Read,Grep,Glob,Bash');
  const rawSettings = argv[argv.indexOf('--settings') + 1];
  const {env} = JSON.parse(rawSettings);
  assert.equal(env.CI, '1');
  assert.equal(env.ARC_FAKE_TOKEN, '');
  assert.equal(env.TMPDIR, `${posixScratchRoot}/claude-${process.getuid()}/arc-bridge-${dispatchId.slice(0, 8)}/tmp`);
  assert.ok(!rawSettings.includes(SECRET));
  assert.equal(argsDigest(argv), reservedDigest);
  assert.equal(record.argsDigest, reservedDigest);
});

test('Codex resume re-applies profile args', async t => {
  const {f, dispatchId, supervise} = await scratchDispatch(t, {
    toolAccess: {network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: []},
  });
  const first = await supervise();
  assert.equal(first.state, 'completed', JSON.stringify(first.reasons));
  const resumed = await resumeRoleDispatch({context: f.context(), dispatchId, brief: 'continue profile test',
    policy: policyWith(), startSupervisor: startInProcess(f), ...codexOptions(f)});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  const lease = await readLease(f.claudeHome, dispatchId);
  const second = await supervise({}, 1);
  assert.equal(second.state, 'completed', JSON.stringify(second.reasons));
  const [{argv: initialArgs}, {argv: resumedArgs}] = await records(f.codex);
  assert.deepEqual(resumedArgs.slice(0, 4), ['exec', 'resume', lease.sessionId, '--json']);
  // On win32 every dispatch has its own profile name.
  const profileName = process.platform === 'win32' ? `arc_bridge_${dispatchId.replaceAll('-', '')}` : 'arc_bridge';
  const profileArgs = args => args.filter(arg => ['default_permissions', 'features.network_proxy', `permissions.${profileName}.`].some(prefix => arg.startsWith(prefix)));
  assert.ok(profileArgs(initialArgs).includes(`default_permissions="${profileName}"`));
  assert.ok(profileArgs(initialArgs).some(arg => arg.startsWith(`permissions.${profileName}.filesystem=`)));
  assert.deepEqual(profileArgs(resumedArgs), profileArgs(initialArgs));
  assert.ok(!resumedArgs.some(arg => arg.startsWith('sandbox_mode=')));
  assert.equal(argsDigest(resumedArgs), lease.argsDigest);
  assert.equal(second.argsDigest, lease.argsDigest);
});

test('run, resume and both supervisor segments compute the same scratch toolContext', async t => {
  const contexts = [];
  const capture = phase => toolContext => contexts.push({phase, toolContext});
  const {f, dispatchId, supervise} = await scratchDispatch(t, {
    toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: ['ci']},
    observeToolContext: capture('run'),
  });
  const first = await supervise({observeToolContext: capture('supervisor')});
  assert.equal(first.state, 'completed', JSON.stringify(first.reasons));
  const resumed = await resumeRoleDispatch({context: f.context(), dispatchId, brief: 'continue scratch test', policy: policyWith(),
    startSupervisor: startInProcess(f), observeToolContext: capture('resume'), ...codexOptions(f)});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  const second = await supervise({observeToolContext: capture('resumed supervisor')}, 1);
  assert.equal(second.state, 'completed', JSON.stringify(second.reasons));

  assert.deepEqual(contexts.map(({phase}) => phase), ['run', 'supervisor', 'resume', 'resumed supervisor']);
  const expected = contexts[0].toolContext;
  const scratch = codexScratch(dispatchId);
  assert.equal(expected.scratch, scratch);
  assert.ok(Array.isArray(expected.env));
  assert.equal(Object.fromEntries(expected.env).TMPDIR, `${scratch}/tmp`);
  assert.equal(Object.fromEntries(expected.env).CI, '1');
  assert.deepEqual(expected.grants.envPresets, ['base', 'caches', 'ci']);
  for (const {phase, toolContext} of contexts.slice(1)) assert.deepEqual(toolContext, expected, phase);
});

test('scratch is cleaned on earlyFailure, cancel and timeout', async t => {
  for (const [kind, state, reasons] of [
    ['earlyFailure', 'failed', ['execution_failed']], ['cancel', 'cancelled', []], ['timeout', 'failed', ['timeout']],
  ]) {
    await t.test(kind, async t => {
      const {f, dispatchId, scratch, supervise} = await scratchDispatch(t, {hang: kind !== 'earlyFailure', snapshotFailure: kind === 'earlyFailure'});
      const record = await supervise({
        ...(kind === 'timeout' ? {timeoutMs: 500} : {}),
        ...(kind === 'cancel' ? {afterSpawn: () => requestCancel(f.claudeHome, dispatchId)} : {}),
      });
      assert.equal(record.state, state, JSON.stringify(record.reasons));
      assert.deepEqual(record.reasons, reasons);
      if (kind === 'earlyFailure') assert.equal(record.spawned, false);
      assert.equal(record.toolAccess.scratch.removed, true);
      await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
    });
  }
});

test('scratch removal failure is a warning only', async t => {
  const {scratch, supervise} = await scratchDispatch(t, {removeFails: true});
  const record = await supervise();
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(record.reasons, []);
  assert.equal(record.toolAccess.scratch.removed, false);
  assert.ok((await fs.lstat(scratch)).isDirectory());
});

test('pre-existing scratch fails execution_failed without spawn', async t => {
  const {f, scratch, supervise} = await scratchDispatch(t, {preExisting: true});
  const record = await supervise();
  assert.equal(record.state, 'failed');
  assert.deepEqual(record.reasons, ['execution_failed']);
  assert.equal(record.spawned, false);
  assert.equal(record.toolAccess, undefined);
  assert.deepEqual(await records(f.codex), []);
  assert.deepEqual(await fs.readdir(scratch), []);
});

test('scratch outside the worktree leaves changedPaths and controlChanged empty', async t => {
  const {supervise} = await scratchDispatch(t);
  const record = await supervise();
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.equal(record.toolAccess.evidence.copied, 1);
  assert.deepEqual(record.violations.changedPaths, []);
  assert.equal(record.controlFiles, undefined);
});

test('read roles and grok create no scratch', async t => {
  const {f, dispatchId, scratch, supervise} = await scratchDispatch(t, {role: 'arc_planner'});
  const record = await supervise();
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.equal(record.toolAccess, undefined);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  // Grok has no Windows sandbox gate and is held on win32 for every role, so buildBridgeInvocation cannot reach the no-scratch result there.
  if (process.platform === 'win32') return;

  const role = 'arc_implementer', grokHome = path.join(f.userHome, '.grok');
  const profile = renameGrok(renderGrok('---\nname: arc-implementer\ndescription: Role instructions\nmodel: grok-test\n---\nImplement the task\n', role, {model: 'grok-test', effort: 'default'}), role, f.revision);
  await fs.mkdir(path.join(grokHome, 'agents'), {recursive: true});
  await fs.writeFile(path.join(grokHome, 'agents', 'arc-routing-implementer.md'), profile);
  const invocation = await buildBridgeInvocation({
    lease: {version: 2, role, dispatchId, route: 'bridge', hostPlatform: 'claude', targetPlatform: 'grok', segment: 0, sessionId: dispatchId, allowedPaths: ['src/'],
      profileHash: 'sha256:' + createHash('sha256').update(profile).digest('hex')},
    config: {roles: {[role]: {platform: 'grok', model: 'grok-test', effort: 'default'}}},
    homes: {...f.homes, grok: grokHome}, worktree: f.cwd, resultPath: path.join(f.base, 'result.md'),
    userHome: f.userHome, env: f.env, target: {gitDir: path.join(f.cwd, '.git'), gitCommonDir: path.join(f.cwd, '.git')},
  });
  assert.equal(invocation.toolContext, null);
});

test('a leader that exits by itself leaves no grandchild: the group is reaped, the lease completes and the record notes orphanGroupReaped', {skip: process.platform === 'win32' && "orphaned POSIX process-group reaping (setsid/pgid) with a shebang CLI; win32 uses a Job object that is emptied at exit"}, async t => {
  const f = await setup(t);
  const gcFile = path.join(f.base, 'gc.pid');
  await installOrphaningCodex(f, {gcFile, readyFile: path.join(f.base, 'ready')});
  const id = await runOrphanDispatch(f);
  const gc = Number(await fs.readFile(gcFile, 'utf8'));
  t.after(() => { try { process.kill(gc, 'SIGKILL'); } catch { /* gone */ } });
  assert.equal(alive(gc), false, 'grandchild is reaped before the terminal state');
  const lease = await readLease(f.claudeHome, id);
  assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
  const record = await recordOf(f, id);
  assert.equal(record.orphanGroupReaped, true);
  assert.equal(record.state, 'completed');
});

test('the post-run snapshot is taken after the orphaned group is reaped', {skip: process.platform === 'win32' && "orphaned POSIX process-group reaping with a SIGTERM handler; not reachable behind a Job object"}, async t => {
  const f = await setup(t);
  const gcFile = path.join(f.base, 'gc.pid');
  await installOrphaningCodex(f, {gcFile, readyFile: path.join(f.base, 'ready'), termWrite: path.join(f.cwd, 'late-write.txt')});
  const id = await runOrphanDispatch(f);
  const lease = await readLease(f.claudeHome, id);
  assert.equal(lease.state, 'failed');
  assert.deepEqual(lease.reasons.map(reason => reason.code), ['permission_violation_observed']);
  const record = await recordOf(f, id);
  assert.deepEqual(record.violations.changedPaths, ['late-write.txt']);
  assert.equal(record.orphanGroupReaped, true);
});

test('an orphaned group that cannot be reaped leaves unknown terminal_state_unverified and keeps the slot', {skip: process.platform === 'win32' && "orphaned POSIX process-group reaping with an ignored SIGTERM; win32 Job termination is covered by the T5b tests"}, async t => {
  const f = await setup(t);
  const gcFile = path.join(f.base, 'gc.pid');
  await installOrphaningCodex(f, {gcFile, readyFile: path.join(f.base, 'ready'), ignoreTerm: true});
  const id = await runOrphanDispatch(f, {signalGroup: () => {}, graceMs: 100});
  const gc = Number(await fs.readFile(gcFile, 'utf8'));
  t.after(() => { try { process.kill(gc, 'SIGKILL'); } catch { /* gone */ } });
  const lease = await readLease(f.claudeHome, id);
  assert.equal(lease.state, 'unknown');
  assert.ok(lease.reasons.some(reason => reason.code === 'terminal_state_unverified'));
  assert.ok(NON_TERMINAL.includes(lease.state));
});

for (const [n, name, gitArgs, expectedTolerated, committedFile, headChanged = false] of [
  [91, 'unchecked-out branch creation fails with refsChanged', ['branch', 'created-by-role']],
  [92, 'new tag creation completes with tolerated refs', ['tag', 'tag-by-role'], {refs: ['refs/tags/tag-by-role']}],
  [100, 'existing tag movement fails with refsChanged', ['tag', '-f', 'tag-by-role']],
  [101, 'remote-tracking ref creation completes with tolerated refs', ['update-ref', 'refs/remotes/origin/x', 'HEAD'], {refs: ['refs/remotes/origin/x']}],
  [102, 'info/refs generation completes with tolerated control', ['update-server-info'], {control: ['git:info/refs']}],
  [103, 'another registered worktree commit completes with tolerated refs', f => {
    const linked = path.join(f.base, 'other-worktree');
    gitIn(f, 'worktree', 'add', '-b', 'other-wt', linked);
    return ['-C', linked, 'commit', '--allow-empty', '-m', 'x'];
  }, {refs: ['refs/heads/other-wt']}],
  [104, 'in-scope fast-forward completes with tolerated ref and commit paths', ['commit', '-m', 'add source'],
    f => ({refs: [gitIn(f, 'symbolic-ref', 'HEAD').trim()], commitPaths: ['src/new.txt']}), 'src/new.txt'],
  [105, 'out-of-scope fast-forward fails with its committed path', ['commit', '-m', 'add docs'], null, 'docs/new.txt', true],
  [106, 'amend of the dispatch branch fails', ['commit', '--amend', '--allow-empty', '-m', 'rewrite'], null, null, true],
]) {
  test(`bridge post-run detection: ${name}`, {skip: DETACHED_CODEX_SKIP}, async t => {
    const f = await setup(t, {roles: {arc_planner: 'codex', arc_implementer: 'codex'}});
    const args = typeof gitArgs === 'function' ? gitArgs(f) : gitArgs;
    const tolerated = typeof expectedTolerated === 'function' ? expectedTolerated(f) : expectedTolerated;
    const gitErrorFile = path.join(f.base, 'fake-codex-git-error.txt');
    if (n === 100) {
      gitIn(f, 'tag', 'tag-by-role');
      gitIn(f, 'commit', '-q', '--allow-empty', '-m', 'next');
    }
    const script = `#!${process.execPath}
const cp=require('node:child_process'),fs=require('node:fs');
${FAKE_CODEX_APP_SERVER}
const args=process.argv.slice(2);
if(args[0]==='app-server'){appServer({});}else {
if(args[0]==='login'){process.stdout.write('Logged in');process.exit(0);}
if(args.length===1&&args[0]==='--version'){process.stdout.write('codex-cli 0.167.0');process.exit(0);}
fs.readFileSync(0);
const at=args.indexOf('-o');if(at>=0)fs.writeFileSync(args[at+1],'RESULT TEXT');
const committedFile=${JSON.stringify(committedFile ?? null)};
function git(args) {
  const r=cp.spawnSync('git',['--no-optional-locks',...args],{cwd:process.cwd()});
  if(r.status!==0){
    const error=r.stderr?.toString() || String(r.error ?? r.status);
    fs.writeFileSync(${JSON.stringify(gitErrorFile)},error);
    process.stderr.write(error);
    process.exit(9);
  }
}
if(committedFile){
  fs.mkdirSync(require('node:path').dirname(committedFile),{recursive:true});
  fs.writeFileSync(committedFile,'committed by fake Codex');
  git(['add','--',committedFile]);
}
git(${JSON.stringify(args)});
process.stdout.write(JSON.stringify({type:'thread.started',thread_id:${JSON.stringify(THREAD(n))}})+'\\n'+JSON.stringify({type:'turn.completed'})+'\\n');
}
`;
    await installScriptCli(f.binDir, 'codex', script);
    const rollout = rolloutFile(f, THREAD(n), {sandbox: 'workspace-write'});
    await fs.mkdir(path.dirname(rollout.path), {recursive: true}); await fs.writeFile(rollout.path, rollout.content);
    const prepared = await prepare(f, 'arc_implementer');
    await run(f, prepared.dispatchId);
    const done = await settle(f, prepared.dispatchId);
    const gitError = await fs.readFile(gitErrorFile, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    assert.equal(gitError, '', 'fake Codex Git command stderr');
    assert.equal(done.routeStatus, tolerated ? 'completed' : 'failed', args.join(' ') + JSON.stringify(done.reasons));
    assert.deepEqual(codes(done), tolerated ? [] : ['permission_violation_observed']);
    const record = await recordOf(f, prepared.dispatchId);
    assert.equal(record.violations.refsChanged, !tolerated);
    assert.equal(record.violations.headChanged, headChanged);
    assert.deepEqual(record.violations.changedPaths, headChanged && committedFile ? [committedFile] : []);
    if (tolerated) assert.deepEqual(record.tolerated, tolerated);
    else assert.equal(Object.hasOwn(record, 'tolerated'), false);
  });
}

test('writing role changing a git hook fails permission_violation_observed with a controlFiles label and keeps the file', {skip: DETACHED_CODEX_SKIP}, async t => {
  const f = await setup(t, {roles: {arc_implementer: 'codex'}});
  const hook = path.join(f.cwd, '.git/hooks/pre-commit');
  const content = '# Changed by the fake child\n';
  await f.codex.setScenario(codexOk(f, 93, {writes: [{path: hook, content}]}, {sandbox: 'workspace-write'}));
  const prepared = await prepare(f, 'arc_implementer', {extra: {allowedPaths: ['a.txt']}});
  await run(f, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'failed');
  assert.deepEqual(codes(done), ['permission_violation_observed']);
  assert.deepEqual((await recordOf(f, prepared.dispatchId)).controlFiles, {changed: ['git:hooks/pre-commit']});
  assert.equal(await fs.readFile(hook, 'utf8'), content);
});

test('a Claude Reviewer in a linked worktree can only read the review folder', {skip: process.platform === 'win32' && 'POSIX modes and paths'}, async t => {
  const f = await claudeSetup(t, {roles: {arc_reviewer: 'claude'}}), linked = path.join(f.base, 'linked');
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'linked', linked], {cwd: f.cwd});
  const context = f.context({cwd: linked}), folder = path.join(await fs.realpath(f.cwd), '.git/arc/review');
  await f.claude.setScenario({events: [claudeInit(bridgeTools(claudeTools(f, 'reviewer'))), claudeResult()], writes: [transcript(f)]});
  const {dispatchId} = await prepare(f, 'arc_reviewer', {context});
  assert.equal((await run(f, dispatchId, 'review', {context})).decision, 'allow');
  // completed proves that the supervisor built the same arguments: another digest would fail the dispatch.
  const first = await settle(f, dispatchId, {context});
  assert.equal(first.routeStatus, 'completed', JSON.stringify(first.reasons));
  assert.equal((await recordOf(f, dispatchId)).controlFiles, undefined);
  const resumed = await resumeRoleDispatch({context, dispatchId, brief: 'review again', policy: policyWith()});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  const second = await settle(f, dispatchId, {context});
  assert.equal(second.routeStatus, 'completed', JSON.stringify(second.reasons));
  assert.equal((await recordOf(f, dispatchId, 1)).controlFiles, undefined);
  const calls = (await records(f.claude)).filter(({argv}) => argv.includes('--append-system-prompt'));
  assert.equal(calls.length, 2);
  for (const {argv} of calls) {
    assert.ok(argv.includes('--add-dir'), 'missing --add-dir');
    assert.equal(argv[argv.indexOf('--add-dir') + 1], folder);
    const {permissions} = JSON.parse(argv[argv.indexOf('--settings') + 1]);
    assert.deepEqual(permissions, {allow: [`Read(/${folder}/**)`], deny: [`Edit(/${folder}/**)`]});
  }
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
});

test('a Claude Reviewer in an ordinary checkout keeps its arguments', async t => {
  const f = await claudeSetup(t, {roles: {arc_reviewer: 'claude'}});
  await f.claude.setScenario({events: [claudeInit(bridgeTools(claudeTools(f, 'reviewer'))), claudeResult()], writes: [transcript(f)]});
  const {dispatchId} = await prepare(f, 'arc_reviewer');
  await run(f, dispatchId);
  assert.equal((await settle(f, dispatchId)).routeStatus, 'completed');
  assert.ok((await records(f.claude)).every(({argv}) => !argv.includes('--add-dir') && !argv.includes('--settings')));
  await assert.rejects(fs.stat(path.join(f.cwd, '.git/arc/review')), {code: 'ENOENT'});
});

test('read role creating .claude/settings.local.json fails permission_violation_observed', async t => {
  const f = await claudeSetup(t, {roles: {arc_reviewer: 'claude'}});
  const file = path.join(f.cwd, '.claude/settings.local.json');
  await fs.writeFile(path.join(f.cwd, '.gitignore'), '.claude/settings.local.json\n');
  await f.claude.setScenario({
    events: [claudeInit(bridgeTools(claudeTools(f, 'reviewer'))), claudeResult()],
    writes: [transcript(f), {path: file, content: '{}'}],
  });
  const prepared = await prepare(f, 'arc_reviewer');
  await run(f, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'failed');
  assert.deepEqual(codes(done), ['permission_violation_observed']);
  const record = await recordOf(f, prepared.dispatchId);
  assert.deepEqual(record.violations.changedPaths, []);
  assert.deepEqual(record.controlFiles, {changed: ['worktree:.claude/settings.local.json']});
  assert.deepEqual(claudeTools(f, 'reviewer'), ['Read', 'Grep', 'Glob', 'mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']);
  const [{argv}] = await records(f.claude);
  assert.equal(argv[argv.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.equal(await fs.readFile(file, 'utf8'), '{}');
});

test('unreadable hooks directory before spawn fails execution_failed without spawning', {skip: process.platform === 'win32' ? 'POSIX-only: directory mode 0o000 makes the hooks directory unreadable' : process.getuid?.() === 0}, async t => {
  const f = await setup(t);
  await f.codex.setScenario(codexOk(f, 94));
  const prepared = await prepare(f, 'arc_planner');
  const hooks = path.join(f.cwd, '.git/hooks');
  const permissions = await mode(hooks);
  await fs.chmod(hooks, 0o000);
  try {
    await run(f, prepared.dispatchId);
    const done = await settle(f, prepared.dispatchId);
    assert.equal(done.routeStatus, 'failed');
    assert.deepEqual(codes(done), ['execution_failed']);
    assert.equal((await recordOf(f, prepared.dispatchId)).spawned, false);
    assert.deepEqual(await records(f.codex), []);
  } finally {
    await fs.chmod(hooks, permissions);
  }
});

test('clean run with git status inside the child completes', async t => {
  const f = await setup(t);
  await f.codex.setScenario(codexOk(f, 95));
  const cli = fakeCliFile(f.binDir, 'codex');
  const source = await fs.readFile(cli, 'utf8');
  const marker = "let stdin='';";
  assert.ok(source.includes(marker));
  await fs.writeFile(cli, source.replace(marker, `
 if(cp.spawnSync('git',['status','--short'],{stdio:'ignore'}).status!==0)process.exit(9);
 ${marker}`));
  const prepared = await prepare(f, 'arc_planner');
  await run(f, prepared.dispatchId);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  assert.deepEqual(codes(done), []);
  assert.equal((await recordOf(f, prepared.dispatchId)).controlFiles, undefined);
});

test('routing commands are denied inside a bridge child (ARC_BRIDGE_CHILD set) and nothing is reserved or started', async t => {
  const f = await setup(t);
  const base = hostBase(f);
  const inputs = {'routing-status': base, 'prepare-dispatch': {...base, role: 'arc_planner', expectedRevision: f.revision, requestId: 'bc-1', taskId: 'bc-t'}, 'run-dispatch': {...base, dispatchId: 'nope', brief: 'x'}, observe: {...base, dispatchId: 'nope'}, resume: {...base, dispatchId: 'nope', brief: 'x'}, cancel: {...base, dispatchId: 'nope'}};
  for (const [command, input] of Object.entries(inputs)) {
    const {exitCode: code, result: json} = await executeWorkflowRequest(
      {command, cwd: f.cwd, workflowId: 'wf-1', input}, {env: {...f.env, ARC_BRIDGE_CHILD: 'some-dispatch'}},
    );
    assert.equal(code, 2, command);
    assert.equal(json.decision, 'deny', command);
    assert.match(json.message, /bridge child/i);
  }
  assert.deepEqual(await listLeases(f.claudeHome), []);
});

const planGateFixture = {kind: 'plan', depth: 'Architectural', approvalRef: 'spec-approval:x@v2', head: 'a'.repeat(40), documents: [
  {kind: 'spec', path: 'docs/s.md', approvedSha256: 'sha256:' + '1'.repeat(64), pendingSha256: null, status: 'ok'},
  {kind: 'plan', path: 'docs/p.md', approvedSha256: 'sha256:' + '1'.repeat(64), pendingSha256: null, status: 'ok'},
]};
const omittedPlanGateFixture = {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'test fixture'};
const seedWorkflowLease = (f, {dispatchId, role, gate = null, createdAt, updatedAt, workflowId = 'wf-1'}) => createLease(f.claudeHome, {
  version: 4, targetPlatform: 'claude', dispatchId, workflowId, taskId: dispatchId, requestId: `seed-${dispatchId}`, role, route: 'native',
  hostPlatform: 'claude', executionEnvironment: 'claude-cli', revision: f.revision, profileHash: null, argsDigest: null, state: 'completed',
  supervisor: null, child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [], resultPath: null,
  segment: 0, nativeAgentId: 'agent-x', createdAt: new Date(createdAt).toISOString(), updatedAt: new Date(updatedAt).toISOString(), toolAccess: null, gate,
});

async function setupFinalTester(t, {plan = true, completedFinal = false} = {}) {
  const f = await setup(t, {roles: {arc_tester: 'codex'}, windowsCodex: true});
  const before = Date.now() - 60000;
  await seedWorkflowLease(f, {dispatchId: 'impl', role: 'arc_implementer', gate: plan ? planGateFixture : omittedPlanGateFixture, createdAt: before, updatedAt: before + 1000});
  if (completedFinal) {
    await seedWorkflowLease(f, {dispatchId: 'final', role: 'arc_tester', gate: {kind: 'tester', mode: 'final', finalScope: 'initial'}, createdAt: before + 2000, updatedAt: before + 3000});
  }
  return f;
}

const prepareFinalTester = (f, finalScope) => prepare(f, 'arc_tester', {extra: {mode: 'final', finalScope}});

async function assertRunHeldUnchanged(t, f, dispatchId, code, suffix) {
  const file = path.join(dispatchDirectory(f.claudeHome), `${dispatchId}.json`);
  const before = await fs.readFile(file);
  const starter = t.mock.fn(startInProcess(f));
  const result = await run(f, dispatchId, 'final verification', {startSupervisor: starter});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), [code]);
  assert.ok(result.reasons[0].releaseCondition.endsWith(suffix));
  assert.equal(starter.mock.callCount(), 0);
  assert.deepEqual(await fs.readFile(file), before);
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'reserved');
  assert.equal(await readWorktreeRecord(f.claudeHome, dispatchId), null);
  await assert.rejects(fs.stat(dirOf(f, dispatchId)), {code: 'ENOENT'});
  await assert.rejects(fs.stat(path.join(dirOf(f, dispatchId), 'brief.md')), {code: 'ENOENT'});
}

test('run final Tester holds a stale reservation and allows a fresh recheck after cancellation', async t => {
  const f = await setupFinalTester(t, {completedFinal: true});
  const {dispatchId} = await prepareFinalTester(f, 'shard');
  const reservedAt = Date.parse((await readLease(f.claudeHome, dispatchId)).createdAt);
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: reservedAt - 1, updatedAt: reservedAt + 1});
  await assertRunHeldUnchanged(t, f, dispatchId, 'final_scope_mismatch', ' An Implementer finished after this final Tester was created.');

  const cancelled = await cancelRoleDispatch({context: f.context(), dispatchId, policy: policyWith()});
  assert.equal(cancelled.routeStatus, 'cancelled');
  const recheck = await prepareFinalTester(f, 'recheck');
  assert.notEqual(recheck.dispatchId, dispatchId);
  const result = await run(f, recheck.dispatchId, 'recheck after fix', {startSupervisor: startInProcess(f)});
  assert.equal(result.routeStatus, 'starting', JSON.stringify(result.reasons));
});

test('run final Tester holds in the Reviewer correction loop while task Tester can start', async t => {
  const f = await setupFinalTester(t, {completedFinal: true});
  const {dispatchId} = await prepareFinalTester(f, 'shard');
  const reservedAt = Date.parse((await readLease(f.claudeHome, dispatchId)).createdAt);
  await seedWorkflowLease(f, {dispatchId: 'reviewer', role: 'arc_reviewer', createdAt: reservedAt + 1, updatedAt: reservedAt + 2});
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: reservedAt + 3, updatedAt: reservedAt + 4});
  await assertRunHeldUnchanged(t, f, dispatchId, 'final_review_loop_active', ' Reviewer reviewer started after final Tester final.');

  const task = await prepare(f, 'arc_tester');
  const result = await run(f, task.dispatchId, 'verify task', {startSupervisor: startInProcess(f)});
  assert.equal(result.routeStatus, 'starting', JSON.stringify(result.reasons));
});

test('run final Tester allows current initial reservations', async t => {
  for (const [label, plan, laterWorkflow] of [
    ['no later fix', true, null],
    ['fix in another workflow', true, 'wf-other'],
    ['later Implementer without a plan gate', false, 'wf-1'],
  ]) {
    await t.test(label, async subtest => {
      const f = await setupFinalTester(subtest, {plan});
      const {dispatchId} = await prepareFinalTester(f, 'initial');
      if (laterWorkflow) {
        const reservedAt = Date.parse((await readLease(f.claudeHome, dispatchId)).createdAt);
        await seedWorkflowLease(f, {dispatchId: 'later', role: 'arc_implementer', gate: plan ? planGateFixture : omittedPlanGateFixture,
          workflowId: laterWorkflow, createdAt: reservedAt + 1, updatedAt: reservedAt + 2});
      }
      const result = await run(f, dispatchId, 'initial final verification', {startSupervisor: startInProcess(f)});
      assert.equal(result.routeStatus, 'starting', JSON.stringify(result.reasons));
    });
  }
});

async function seedWorktreeWriter(f, dispatchId, {
  allowedPaths = ['src/'],
  state = 'running',
  updatedAt = '2026-01-01T00:00:00.000Z',
  worktree,
} = {}) {
  await createLease(f.claudeHome, {
    ...await readLease(f.claudeHome, dispatchId),
    dispatchId: 'fixed-a', requestId: 'req-fixed-a', taskId: 'TA', role: 'arc_implementer', state, allowedPaths, updatedAt,
    ui: {surfaces: ['none'], evidence: null},
    gate: {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'test fixture'},
  });
  if (worktree !== null) {
    await writeWorktreeRecord(f.claudeHome, 'fixed-a', {segment: 0, worktree: worktree ?? await fs.realpath(f.cwd)});
  }
}

test('run holds allowed_paths_overlap while an overlapping bridge writer is active in the same worktree', async t => {
  const f = await setup(t, {roles: {arc_implementer: 'codex'}, windowsCodex: true});
  const {dispatchId} = await prepare(f, 'arc_implementer', {extra: {allowedPaths: ['src/a.js']}});
  await seedWorktreeWriter(f, dispatchId);
  const starter = t.mock.fn(startInProcess(f));
  const result = await run(f, dispatchId, 'x', {startSupervisor: starter});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(result.reasons, [{
    code: 'allowed_paths_overlap',
    releaseCondition: 'Wait until the started bridge dispatch whose allowedPaths overlap in the same worktree reaches a terminal state, resolving it first when it is unknown, or prepare a new dispatch with non-overlapping allowedPaths; then run or resume again.',
  }]);
  assert.equal(starter.mock.callCount(), 0);
  assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'reserved');
  assert.equal(await readWorktreeRecord(f.claudeHome, dispatchId), null);
  await assert.rejects(fs.stat(dirOf(f, dispatchId)), {code: 'ENOENT'});
});

test('run starts and records the worktree when no active writer overlaps', async t => {
  for (const [label, owner, role = 'arc_implementer'] of [
    ['writer in a different worktree', {worktree: '/different-worktree'}],
    ['disjoint allowedPaths', {allowedPaths: ['docs/']}],
    ['completed writer', {state: 'completed'}],
    ['missing writer record', {worktree: null}],
    ['read-only dispatch', {}, 'arc_planner'],
  ]) {
    await t.test(label, async subtest => {
      const f = await setup(subtest, {roles: {arc_implementer: 'codex', arc_planner: 'codex'}, windowsCodex: true});
      const {dispatchId} = await prepare(f, role);
      await seedWorktreeWriter(f, dispatchId, owner);
      const starter = subtest.mock.fn(startInProcess(f));
      const result = await run(f, dispatchId, 'x', {startSupervisor: starter});
      assert.equal(result.routeStatus, 'starting', JSON.stringify(result.reasons));
      assert.equal(starter.mock.callCount(), 1);
      assert.deepEqual(await readWorktreeRecord(f.claudeHome, dispatchId), {
        version: 1, dispatchId, segment: 0, worktree: await fs.realpath(f.cwd),
      });
    });
  }
});

test('supervisor attributes owned paths and fails on unowned paths', {skip: DETACHED_CODEX_SKIP}, async t => {
  const attributed = [{path: 'owned/y', owners: ['fixed-a']}];
  for (const [label, owner, stray, changedPaths, expected] of [
    ['active writer and stray path', {}, true, ['stray/z'], attributed],
    ['active writer and no stray path', {}, false, [], attributed],
    ['writer finished before observation', {state: 'completed', updatedAt: '2000-01-01T00:00:00.000Z'}, false, ['owned/y'], undefined],
    ['terminal writer in the observation window', {state: 'completed', updatedAt: '2999-01-01T00:00:00.000Z'}, false, [], attributed],
    ['unknown writer', {state: 'unknown'}, false, ['owned/y'], undefined],
  ]) {
    await t.test(label, async subtest => {
      const f = await setup(subtest, {roles: {arc_implementer: 'codex'}});
      const files = stray ? ['mine/x', 'owned/y', 'stray/z'] : ['mine/x', 'owned/y'];
      const writes = files.map(file => ({path: path.join(f.cwd, file), content: 'fake child\n'}));
      await f.codex.setScenario(codexOk(f, 94, {writes}, {sandbox: 'workspace-write'}));
      const {dispatchId} = await prepare(f, 'arc_implementer', {extra: {allowedPaths: ['mine/']}});
      await seedWorktreeWriter(f, dispatchId, {allowedPaths: ['owned/'], ...owner});
      const base = {...hostBase(f), dispatchId};
      const started = await runRequest(f, 'run-dispatch', {...base, brief: 'x'});
      assert.equal(started.json.routeStatus, 'starting', started.stdout);
      let observed;
      for (let attempt = 0; attempt < 20; attempt++) {
        observed = await runRequest(f, 'observe', {...base, waitMs: 2000});
        if ([...TERMINAL, 'unknown'].includes(observed.json.routeStatus)) break;
      }
      assert.equal(observed.json.routeStatus, changedPaths.length ? 'failed' : 'completed', observed.stdout);
      const record = await recordOf(f, dispatchId);
      assert.deepEqual(record.violations?.changedPaths ?? [], changedPaths);
      assert.deepEqual(record.tolerated?.attributed, expected);
    });
  }
});

const t7Evidence = {version: 1, materials: {'ui-ux-pro-max': {
  status: 'unavailable', reason: 'environment_blocked', detail: 'Fixture environment',
}}};
const t7Block = evidence => 'Final report\n<!-- arc-ui-evidence:start -->\n```json\n' +
  JSON.stringify(evidence) + '\n```\n<!-- arc-ui-evidence:end -->\n';

async function uiBridge(t, {surfaces = ['terminal'], outputFile = t7Block(t7Evidence), version = 5, exitCode, role = 'arc_implementer', testerMode = 'final', windowsCodex = true} = {}) {
  const f = await setup(t, {roles: {[role]: 'codex'}, windowsCodex});
  const material = path.join(f.claudeHome, 'skills/arc/references/ui-ux-pro-max');
  const files = {};
  for (const [name, content] of Object.entries({'references/quick-reference.md': 'Fixture full document\n', 'scripts/search.py': '# fixture\n'})) {
    await fs.mkdir(path.dirname(path.join(material, name)), {recursive: true});
    await fs.writeFile(path.join(material, name), content);
    files[name] = {source: name, sha256: createHash('sha256').update(content).digest('hex')};
  }
  await fs.writeFile(path.join(material, 'provenance.json'), JSON.stringify({
    schemaVersion: 1, skill: 'ui-ux-pro-max', source: {type: 'git', revision: 'a'.repeat(40)},
    fetchedAt: '2026-12-19T00:00:00Z', files,
  }));
  await f.codex.setScenario(codexOk(f, 190, {outputFile, ...(exitCode === undefined ? {} : {exitCode})}, {sandbox: 'workspace-write'}));
  const browser = path.join(path.dirname(material), 'agent-browser');
  const browserFiles = {};
  for (const name of ['core/guide.md', 'dogfood/guide.md']) {
    const content = 'Fixture agent-browser ' + name;
    await fs.mkdir(path.dirname(path.join(browser, name)), {recursive: true});
    await fs.writeFile(path.join(browser, name), content);
    browserFiles[name] = {source: name, sha256: createHash('sha256').update(content).digest('hex')};
  }
  await fs.writeFile(path.join(browser, 'provenance.json'), JSON.stringify({
    schemaVersion: 1, skill: 'agent-browser', source: {type: 'npm', package: 'agent-browser', version: '1.0.0'},
    fetchedAt: '2026-12-19T00:00:00Z', files: browserFiles,
  }));
  // Prepared as on a POSIX host: the hold tests below inject win32 at run and supervise, where a closed gate holds Codex.
  const prepared = await prepare(f, role, {hostOs: f.windowsCodex ? 'win32' : 'darwin', extra: {
    ...(version === 5 ? {uiSurfaces: surfaces} : {}),
    ...(role === 'arc_tester' && testerMode === 'final' ? {mode: 'final', finalScope: 'initial'} : {}),
    toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: []},
  }});
  const {dispatchId} = prepared;
  if (version === 4) {
    const {ui: _ui, ...lease} = await readLease(f.claudeHome, dispatchId);
    await fs.unlink(path.join(dispatchDirectory(f.claudeHome), dispatchId + '.json'));
    await createLease(f.claudeHome, {...lease, version});
  }
  const startSupervisor = async () => ({pid: supervisorPid(), startTime: 't7-supervisor'});
  return {f, dispatchId, material, prepared, directory: dirOf(f, dispatchId), startSupervisor,
    start: (brief = 'original brief') => run(f, dispatchId, brief, {startSupervisor}),
    lease: () => readLease(f.claudeHome, dispatchId),
    supervise: (options = {}) => runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd,
      userHome: f.userHome, env: f.env, heartbeatMs: 50, graceMs: 100, ...codexOptions(f), ...options}),
  };
}

async function platformHoldSnapshot({f, directory}) {
  return {
    worktree: await snapshotWorktree(f.cwd),
    grok: await fs.readFile(path.join(f.cwd, '.grok/sandbox.toml'), 'utf8'),
    files: Object.fromEntries(await Promise.all((await fs.readdir(directory, {recursive: true, withFileTypes: true}))
      .map(async entry => {
        const file = path.join(entry.parentPath, entry.name);
        return [file, entry.isDirectory() ? null : await fs.readFile(file, 'utf8')];
      }))),
    cli: await fs.readFile(fixturePidFile(f.base), 'utf8'),
  };
}

for (const entry of ['initial run', 'supervisor']) {
  test(`Windows sandbox hold in ${entry} leaves UI artifacts and CLI untouched`, async t => {
    const b = await uiBridge(t, {windowsCodex: false});
    const {f, dispatchId, directory} = b;
    const reserved = await b.lease();
    const staleId = 'stale-windows-sandbox';
    const stale = await createLease(f.claudeHome, {...reserved, dispatchId: staleId, requestId: staleId,
      workflowId: 'other-workflow', updatedAt: '2020-01-01T00:00:00.000Z'});
    await fs.mkdir(path.join(f.cwd, '.grok'));
    await fs.writeFile(path.join(f.cwd, '.grok/sandbox.toml'), '# pre-existing profile\n');
    await fs.mkdir(directory, {recursive: true});
    let starts = 0;
    const startSupervisor = async () => { starts++; return b.startSupervisor(); };
    const policy = policyWith({gates: {GW1: 'unmeasured'}});
    const launch = hostOs => run(f, dispatchId, 'original brief', {hostOs, policy, startSupervisor});
    if (entry === 'supervisor') assert.equal((await launch('darwin')).decision, 'allow');
    const before = await platformHoldSnapshot(b);
    const heartbeat = await readHeartbeat(f.claudeHome, dispatchId);
    const reasons = [{
      code: 'platform_sandbox_unmeasured',
      releaseCondition: "Delegating this role to Codex on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.",
    }];
    if (entry === 'initial run') {
      const held = await launch('win32');
      assert.equal(held.decision, 'hold');
      assert.deepEqual(held.reasons, reasons);
      assert.equal(starts, 0);
      assert.deepEqual(await b.lease(), reserved);
    } else {
      // Behind the Windows launcher the recorded supervisor pid is the launcher, the supervisor's parent.
      const started = await b.lease();
      await writeLease(f.claudeHome, {...started, supervisor: {...started.supervisor, pid: process.ppid}});
      await b.supervise({hostOs: 'win32', policy});
      const held = await b.lease();
      assert.equal(held.state, 'failed');
      assert.deepEqual(held.reasons, reasons);
    }
    assert.deepEqual(await platformHoldSnapshot(b), before);
    assert.deepEqual(await readHeartbeat(f.claudeHome, dispatchId), heartbeat);
    assert.deepEqual(await readLease(f.claudeHome, staleId), stale);
    // Running the fake Codex CLI to the end has no meaning on a real Windows host; elsewhere it needs the real
    // platform, because the scratch root differs between darwin and linux.
    if (entry === 'initial run' && process.platform !== 'win32') {
      assert.equal((await launch(process.platform)).decision, 'allow');
      await b.supervise({hostOs: process.platform});
      assert.equal((await b.lease()).state, 'completed');
      assert.equal(starts, 1);
    }
  });
}

test('a UI run appends the shared text and full documents', async t => {
  const b = await uiBridge(t);
  const started = await b.start();
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const brief = await fs.readFile(path.join(b.directory, 'brief.md'), 'utf8');
  assert.ok(brief.startsWith('original brief\n\n## ARC UI skills (required)\n'));
  assert.ok(brief.includes('### ui-ux-pro-max/references/quick-reference.md\nFixture full document\n'));
  assert.ok(brief.includes(path.join(b.directory, 'ui-skills/ui-ux-pro-max/scripts/search.py')));
});

test('a combined brief over 262144 bytes is denied and stays reserved', async t => {
  const b = await uiBridge(t);
  const started = await b.start('가'.repeat(87000));
  assert.deepEqual(started.invalidFields, [{field: 'brief', problem: 'out_of_range', expected: 'at most 262144 bytes including ARC UI skill text'}]);
  assert.equal((await b.lease()).state, 'reserved');
  assert.equal(fsSync.existsSync(b.directory), false);
});

test('materials damaged after preparation hold the run without a supervisor', async t => {
  const b = await uiBridge(t);
  await fs.writeFile(path.join(b.material, 'scripts/search.py'), 'damaged');
  assert.deepEqual(codes(await b.start()), ['activation_unverified']);
  assert.equal((await b.lease()).state, 'reserved');
  assert.equal(fsSync.existsSync(b.directory), false);
});

for (const [name, opts] of [['none', {surfaces: ['none']}], ['version 4', {version: 4}]]) {
  test(`a ${name} lease sends the original brief only`, async t => {
    const b = await uiBridge(t, opts);
    const started = await b.start();
    assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
    assert.equal(await fs.readFile(path.join(b.directory, 'brief.md'), 'utf8'), 'original brief');
    if (opts.version === 4) assert.equal(Object.hasOwn(started, 'ui'), false);
    await b.supervise();
    const record = await recordOf(b.f, b.dispatchId);
    assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
    assert.equal(Object.hasOwn(record, 'uiSkills'), false);
    assert.equal(Object.hasOwn(record, 'uiEvidence'), false);
  });
}

test('missing evidence fails the dispatch and frees the slot', async t => {
  const b = await uiBridge(t, {outputFile: 'No evidence'});
  assert.equal((await b.start()).decision, 'allow');
  await b.supervise();
  const lease = await b.lease();
  assert.equal(lease.state, 'failed');
  assert.deepEqual(codes(lease), ['ui_evidence_required']);
  assert.ok(lease.reasons[0].releaseCondition.endsWith(' Problems: uiEvidence missing'));
  assert.deepEqual((await recordOf(b.f, b.dispatchId)).uiEvidence, {valid: false, problems: [
    {field: 'uiEvidence', problem: 'missing', expected: 'complete UI evidence block'},
  ]});
  assert.equal(lease.ui.evidence, null);
  assert.ok(lease.resultPath);
  assert.equal(NON_TERMINAL.includes(lease.state), false);
});

test('bridge completion rejects an applied item copied from the UI brief', async t => {
  const example = {version: 1, materials: {'ui-ux-pro-max': {
    status: 'used', search: {status: 'not_required', detail: 'Terminal'},
    applied: [{rule: 'keyboard-navigation', change: 'Added arrow-key navigation'},
      {change: 'Raised muted text contrast in the status table', rule: 'color-accessible-pairs'}],
  }}};
  const b = await uiBridge(t, {outputFile: t7Block(example)});
  assert.equal((await b.start()).decision, 'allow');
  await b.supervise();
  const lease = await b.lease();
  assert.equal(lease.state, 'failed');
  assert.deepEqual(codes(lease), ['ui_evidence_required']);
  const evidence = (await recordOf(b.f, b.dispatchId)).uiEvidence;
  assert.equal(evidence.valid, false);
  assert.deepEqual(evidence.problems.map(({field, problem}) => [field, problem]),
    [['uiEvidence.materials.ui-ux-pro-max.applied[1]', 'invalid_value']]);
});

test('valid evidence is stored in the same write as completed', async t => {
  const b = await uiBridge(t);
  assert.equal((await b.start()).decision, 'allow');
  await b.supervise();
  const lease = await b.lease();
  assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
  assert.deepEqual(lease.ui.evidence, t7Evidence);
  const record = await recordOf(b.f, b.dispatchId);
  assert.deepEqual(record.uiEvidence, {valid: true, problems: []});
  assert.deepEqual(record.uiSkills, {surfaces: ['terminal'], copied: [
    'ui-ux-pro-max/references/quick-reference.md', 'ui-ux-pro-max/scripts/search.py',
  ], removed: true});
  assert.equal(fsSync.existsSync(path.join(b.directory, 'ui-skills')), false);
});

test('bridge preparation delivers UI materials and resume accepts evidence after completion is refused', async t => {
  const b = await uiBridge(t, {outputFile: 'No evidence'});
  assert.equal(b.prepared.uiSkills.delivery, 'runtime');
  assert.equal(b.prepared.uiSkills.briefText, null);
  assert.equal((await b.start()).decision, 'allow');
  const initial = await fs.readFile(path.join(b.directory, 'brief.md'), 'utf8');
  assert.ok(initial.startsWith('original brief\n\n## ARC UI skills (required)\n'));
  assert.ok(initial.includes('Fixture full document'));
  await b.supervise();
  assert.deepEqual(codes(await b.lease()), ['ui_evidence_required']);
  await b.f.codex.setScenario(codexOk(b.f, 190, {outputFile: t7Block(t7Evidence)}, {sandbox: 'workspace-write'}));
  const resumed = await resumeRoleDispatch({context: b.f.context(), dispatchId: b.dispatchId,
    brief: 'resume brief', policy: policyWith(), startSupervisor: b.startSupervisor, ...codexOptions(b.f)});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  assert.deepEqual(resumed.ui, {surfaces: ['terminal'], evidenceRecorded: false});
  const directory = path.join(b.directory, 'segments/1');
  const brief = await fs.readFile(path.join(directory, 'brief.md'), 'utf8');
  assert.ok(brief.startsWith(RESUME_PREAMBLE + 'resume brief\n\n## ARC UI skills (required)\n'));
  assert.ok(brief.includes(path.join(directory, 'ui-skills/ui-ux-pro-max/scripts/search.py')));
  assert.ok(!brief.includes('Fixture full document'));
  await b.supervise();
  const lease = await b.lease();
  assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
  assert.deepEqual(lease.ui.evidence, t7Evidence);
});

const UI_LIFECYCLE_WINDOWS_SKIPS = {
  'copy write failure': 'the write failure is injected through fs.promises.writeFile, but win32 creates private files through the native openNoFollow',
  'unobserved exit': 'POSIX-only: a process group that survives its signals; win32 ends the whole Job and never calls signalGroup',
};
for (const scenario of ['existing folder', 'copy failure', 'failure before start', 'copy write failure', 'replaced folder', 'cancel', 'nonzero exit', 'unobserved exit']) {
  test(`UI material lifecycle preserves the outcome for ${scenario}`, {skip: process.platform === 'win32' && UI_LIFECYCLE_WINDOWS_SKIPS[scenario]}, async t => {
    const b = await uiBridge(t, {outputFile: scenario === 'replaced folder' ? t7Block(t7Evidence) : 'No evidence',
      exitCode: scenario === 'nonzero exit' ? 1 : undefined});
    const directory = path.join(b.directory, 'ui-skills');
    assert.equal((await b.start()).decision, 'allow');
    let options = {};
    let mock;
    if (scenario === 'existing folder') await fs.mkdir(directory);
    if (scenario === 'copy failure') await fs.writeFile(path.join(b.material, 'scripts/search.py'), 'damaged');
    if (scenario === 'copy write failure') {
      const writeFile = fs.writeFile;
      mock = t.mock.method(fs, 'writeFile', (filename, ...args) => {
        if (filename === path.join(directory, 'ui-ux-pro-max/scripts/search.py')) {
          assert.ok(fsSync.existsSync(path.join(directory, 'ui-ux-pro-max/references/quick-reference.md')));
          throw Object.assign(Error('fixture copy write failure'), {code: 'EACCES'});
        }
        return writeFile(filename, ...args);
      });
    }
    if (scenario === 'failure before start') {
      const readdir = fs.readdir;
      mock = t.mock.method(fs, 'readdir', (filename, ...args) => {
        if (filename === path.join(b.f.cwd, '.git/hooks')) {
          assert.ok(fsSync.existsSync(directory), 'copy precedes the snapshot');
          throw Object.assign(Error('fixture snapshot failure'), {code: 'EACCES'});
        }
        return readdir(filename, ...args);
      });
    }
    if (scenario === 'replaced folder') options.afterSpawn = async () => {
      if (process.platform !== 'win32') assert.equal(await mode(directory), 0o700);
      if (process.platform !== 'win32') assert.equal(await mode(path.join(directory, 'ui-ux-pro-max/scripts/search.py')), 0o600);
      assert.equal(fsSync.existsSync(path.join(directory, 'agent-browser')), false);
      await fs.rename(directory, directory + '-original');
      await fs.mkdir(directory);
      await fs.writeFile(path.join(directory, 'keep'), 'replacement');
    };
    if (scenario === 'cancel') {
      await b.f.codex.setScenario(codexOk(b.f, 190, {hang: true}, {sandbox: 'workspace-write'}));
      options.afterSpawn = () => requestCancel(b.f.claudeHome, b.dispatchId);
    }
    if (scenario === 'unobserved exit') {
      const gcFile = path.join(b.f.base, 't7-grandchild.pid');
      await installOrphaningCodex(b.f, {gcFile, readyFile: path.join(b.f.base, 't7-ready'), ignoreTerm: true, thread: 190});
      t.after(() => {
        if (fsSync.existsSync(gcFile)) {
          try { process.kill(Number(readFileSync(gcFile, 'utf8')), 'SIGKILL'); } catch { /* already gone */ }
        }
      });
      options = {signalGroup: () => {}};
    }
    try { await b.supervise(options); } finally { mock?.mock.restore(); }
    const record = await recordOf(b.f, b.dispatchId);
    const [state, reasons, remains] = {
      'existing folder': ['failed', ['execution_failed'], true],
      'copy failure': ['failed', ['execution_failed'], false],
      'copy write failure': ['failed', ['execution_failed'], false],
      'failure before start': ['failed', ['execution_failed'], false],
      'replaced folder': ['completed', [], true],
      cancel: ['cancelled', [], false],
      'nonzero exit': ['failed', ['execution_failed'], false],
      'unobserved exit': ['unknown', ['terminal_state_unverified'], true],
    }[scenario];
    assert.equal(record.state, state, JSON.stringify(record.reasons));
    assert.deepEqual(record.reasons, reasons);
    assert.equal(fsSync.existsSync(directory), remains);
    assert.equal(record.uiSkills.removed, !remains);
    if (state !== 'completed') assert.equal(Object.hasOwn(record, 'uiEvidence'), false);
    if (scenario === 'copy failure') assert.deepEqual(record.uiSkills.copied, []);
    if (scenario === 'copy write failure') {
      assert.deepEqual(record.uiSkills.copied, ['ui-ux-pro-max/references/quick-reference.md']);
      assert.equal(fsSync.existsSync(path.join(b.directory, 'ui-skills.identity.json')), false);
      assert.equal(record.spawned, false);
    }
    if (['copy failure', 'existing folder', 'failure before start'].includes(scenario)) assert.equal(record.spawned, false);
    if (scenario === 'replaced folder') assert.equal(await fs.readFile(path.join(directory, 'keep'), 'utf8'), 'replacement');
  });
}

test('a web Tester child can read the copied agent-browser documents', async t => {
  const evidence = {version: 1, materials: {...t7Evidence.materials,
    'agent-browser': {status: 'unavailable', reason: 'program_missing', detail: 'Fixture environment'},
  }};
  const b = await uiBridge(t, {role: 'arc_tester', surfaces: ['web'], outputFile: t7Block(evidence)});
  const input = path.join(b.directory, 'ui-skills/agent-browser/core/guide.md');
  const output = path.join(b.f.base, 't7-child-read');
  const cli = fakeCliFile(b.f.binDir, 'codex');
  const source = await fs.readFile(cli, 'utf8');
  const marker = "let stdin='';";
  assert.ok(source.includes(marker));
  await fs.writeFile(cli, source.replace(marker, `${marker}
    fs.writeFileSync(${JSON.stringify(output)}, fs.readFileSync(${JSON.stringify(input)}));`));
  assert.equal((await b.start()).decision, 'allow');
  await b.supervise();
  assert.equal(await fs.readFile(output, 'utf8'), 'Fixture agent-browser core/guide.md');
  assert.equal((await b.lease()).state, 'completed');
});

test('UI resume clears stored evidence and removes owned folders from multiple earlier segments', async t => {
  const b = await uiBridge(t);
  assert.equal((await b.start()).decision, 'allow');
  const resume = () => resumeRoleDispatch({context: b.f.context(), dispatchId: b.dispatchId,
    brief: 'new report', policy: policyWith(), startSupervisor: b.startSupervisor, ...codexOptions(b.f)});
  const previous = [b.directory, path.join(b.directory, 'segments/1')];
  const saved = [];
  // Simulate cleanup failing after an observed exit, while keeping the original directory identity.
  const rename = fs.rename;
  const mock = t.mock.method(fs, 'rename', (from, to) => {
    if (previous.some(dir => from === path.join(dir, 'ui-skills'))) {
      throw Object.assign(Error('fixture cleanup failure'), {code: 'EACCES'});
    }
    return rename(from, to);
  });
  try {
    for (const [index, dir] of previous.entries()) {
      if (index) assert.equal((await resume()).decision, 'allow');
      await b.supervise();
      const lease = await b.lease();
      assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
      assert.deepEqual(lease.ui.evidence, t7Evidence);
      const folder = path.join(dir, 'ui-skills');
      const parked = path.join(b.f.base, 'parked-ui-' + index);
      await rename(folder, parked);
      saved.push([parked, folder]);
    }
  } finally { mock.mock.restore(); }
  for (const [parked, folder] of saved) await rename(parked, folder);
  const resumed = await resume();
  assert.equal(resumed.decision, 'allow');
  assert.equal((await b.lease()).ui.evidence, null);
  await b.supervise();
  for (const dir of previous) {
    assert.equal(fsSync.existsSync(path.join(dir, 'ui-skills')), false);
    assert.equal(fsSync.existsSync(path.join(dir, 'ui-skills.identity.json')), false);
  }
  assert.deepEqual((await b.lease()).ui.evidence, t7Evidence);
});

for (const [label, outputFile, valid, problem] of [
  ['large result tail', '한'.repeat(25000) + '\n' + t7Block(t7Evidence), true],
  ['invalid JSON', t7Block(t7Evidence).replace(JSON.stringify(t7Evidence), '{broken}'), false, 'invalid_value'],
  ['more than eight issues', t7Block({version: 1, materials: {'ui-ux-pro-max': {
    status: 'used', search: {status: 'not_required', detail: 'Terminal'},
    applied: Array.from({length: 6}, () => ({rule: '', change: ''})),
  }}}), false, 'out_of_range'],
]) {
  test(`bridge evidence handles ${label}`, async t => {
    const b = await uiBridge(t, {outputFile});
    assert.equal((await b.start()).decision, 'allow');
    await b.supervise();
    const lease = await b.lease();
    const record = await recordOf(b.f, b.dispatchId);
    assert.equal(record.uiEvidence.valid, valid);
    if (valid) {
      assert.equal(lease.state, 'completed');
      assert.deepEqual(lease.ui.evidence, t7Evidence);
    } else {
      assert.deepEqual(codes(lease), ['ui_evidence_required']);
      assert.equal(record.uiEvidence.problems[0].problem, problem);
      if (label === 'more than eight issues') {
        assert.equal(record.uiEvidence.problems.length, 12);
        assert.equal(lease.reasons[0].releaseCondition.split(' Problems: ')[1].split('; ').length, 8);
      }
    }
  });
}

test('resuming a version 4 bridge skips UI delivery and evidence checks', async t => {
  const b = await uiBridge(t, {version: 4, outputFile: 'No evidence'});
  assert.equal((await b.start()).decision, 'allow');
  await b.supervise();
  const resumed = await resumeRoleDispatch({context: b.f.context(), dispatchId: b.dispatchId,
    brief: 'original resume', policy: policyWith(), startSupervisor: b.startSupervisor, ...codexOptions(b.f)});
  assert.equal(resumed.decision, 'allow');
  await b.supervise();
  const lease = await b.lease();
  const record = await recordOf(b.f, b.dispatchId, 1);
  assert.equal(lease.state, 'completed');
  assert.equal(lease.version, 4);
  assert.equal(Object.hasOwn(resumed, 'ui'), false);
  assert.equal(Object.hasOwn(lease, 'ui'), false);
  assert.equal(Object.hasOwn(record, 'uiSkills'), false);
  assert.equal(Object.hasOwn(record, 'uiEvidence'), false);
  assert.equal(await fs.readFile(path.join(b.directory, 'segments/1/brief.md'), 'utf8'), RESUME_PREAMBLE + 'original resume');
});

test('a bridge task tester with none receives only the original brief and completes without an evidence block', async t => {
  const b = await uiBridge(t, {role: 'arc_tester', testerMode: 'task', surfaces: ['none'], outputFile: 'Final report'});
  assert.equal((await b.start()).decision, 'allow');
  assert.equal(await fs.readFile(path.join(b.directory, 'brief.md'), 'utf8'), 'original brief');
  await b.supervise();
  const record = await recordOf(b.f, b.dispatchId);
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.equal(Object.hasOwn(record, 'uiEvidence'), false);
});

test('started rejects placeholder native agent IDs and keeps the lease reserved', async t => {
  for (const nativeAgentId of [
    'pending', 'unknown', 'tbd', 'todo', 'placeholder', 'none', 'null', 'undefined', 'na', 'n/a',
    '  PeNdInG  ', '  N/A  ', '---', '???', '...', '-?.', '<agent-id>', ' <AGENT-ID> ',
  ]) {
    await t.test(JSON.stringify(nativeAgentId), async t => {
      const f = await setup(t);
      const {dispatchId} = await prepare(f, 'arc_scouter');
      const result = await recordRoleObservation({
        context: f.context(), dispatchId, event: 'started', nativeAgentId, policy: policyWith(),
      });
      assert.equal(result.decision, 'deny');
      assert.deepEqual(result.reasons.map(({code}) => code), ['invalid_request']);
      assert.deepEqual(result.invalidFields, [{
        field: 'nativeAgentId', problem: 'invalid_value',
        expected: 'the agent ID returned by the spawn, not a placeholder; record started after the spawn returns it',
      }]);
      assert.equal((await readLease(f.claudeHome, dispatchId)).state, 'reserved');
    });
  }
});

test('started accepts real native IDs and completed accepts a legacy pending ID', async t => {
  const f = await setup(t);
  for (const nativeAgentId of ['agent-1', 'pending-review-1']) {
    const {dispatchId} = await prepare(f, 'arc_scouter');
    const observe = extra => recordRoleObservation({context: f.context(), dispatchId, policy: policyWith(), ...extra});
    const result = await observe({event: 'started', nativeAgentId});
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
    const running = await readLease(f.claudeHome, dispatchId);
    assert.equal(running.nativeAgentId, nativeAgentId);
    if (nativeAgentId === 'pending-review-1') {
      await writeLease(f.claudeHome, {
        ...running, nativeAgentId: 'pending',
        claims: {...running.claims, identity: {...running.claims.identity, observed: 'pending'}},
      });
    }
    assert.equal((await observe({event: 'completed'})).routeStatus, 'completed');
    const completed = await readLease(f.claudeHome, dispatchId);
    assert.equal(completed.nativeAgentId, nativeAgentId === 'agent-1' ? nativeAgentId : 'pending');
  }
});

const WIN_FILETIME = '133800000000000000';
const WIN_LAUNCHER = 'C:\\arc\\prebuilds\\arc-launcher.exe';
const JOB_NAME = /^Local\\arc-job-.{8}-[0-9a-f]{16}$/;
function winSupervisorHarness({startTime = WIN_FILETIME} = {}) {
  const pid = 90000011, log = [], spawns = [];
  const native = {
    processTable: () => [{pid, ppid: 1, startTime, ownerSid: null}],
    jobOpen(name) { log.push(['open', name]); return {name}; },
    jobTerminate(job) { log.push(['terminate', job.name]); },
    jobProcessIds: () => [],
  };
  return {pid, log, spawns, native, spawn(file, args, spawnOptions, ) {
    const child = new EventEmitter();
    Object.assign(child, {pid, unref() { log.push(['unref']); }, kill() { log.push(['kill']); return true; }});
    spawns.push({file, args, spawnOptions, jobRecord: JSON.parse(readFileSync(path.join(spawns.artifact, 'job.json'), 'utf8'))});
    setImmediate(() => child.emit('spawn'));
    return child;
  }};
}

test('T5b-job-record: runBridgeDispatch hands the segment artifact directory to the supervisor starter', async t => {
  const f = await setup(t);
  const prepared = await prepare(f, 'arc_planner');
  let seen;
  const result = await run(f, prepared.dispatchId, 'x', {startSupervisor: async options => { seen = options; return {pid: supervisorPid(), startTime: processStartTime(supervisorPid())}; }});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.equal(seen.artifactDir, path.join(f.cwd, '.git/arc/workflows/wf-1/dispatches', prepared.dispatchId));
  assert.equal(seen.segment, 0);
});

test('T5b-launcher-spawn: win32 startSupervisor runs the supervisor behind the launcher and records job.json', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-t5b-'));
  t.after(() => removeTree(dir));
  const harness = winSupervisorHarness();
  harness.spawns.artifact = dir;
  const base = {codexHome: path.join(dir, 'codex'), dispatchId: '0a1b2c3d-1111-4222-8333-444455556666', cwd: dir, userHome: dir, env: {}, artifactDir: dir, segment: 2};
  const started = await startSupervisor({...base, hostOs: 'win32', native: harness.native, spawn: harness.spawn.bind(harness), resolveLauncher: () => WIN_LAUNCHER});
  assert.deepEqual(started, {pid: harness.pid, startTime: WIN_FILETIME});
  const [{file, args, spawnOptions, jobRecord}] = harness.spawns;
  assert.equal(file, WIN_LAUNCHER);
  assert.deepEqual([args[0], args[2], args[3], args[4]], ['--job', '--no-window', '--', process.execPath]);
  assert.match(args[1], JOB_NAME);
  assert.deepEqual(args.slice(6), [base.codexHome, base.dispatchId, base.cwd, base.userHome]);
  assert.equal(spawnOptions.windowsHide, true);
  // The supervisor launcher must outlive the command that started it; libuv ties a non-detached child to its parent's Job.
  assert.equal(spawnOptions.detached, true);
  assert.equal(spawnOptions.stdio, 'ignore');
  assert.deepEqual(jobRecord, {version: 1, dispatchId: base.dispatchId, segment: 2, kind: 'supervisor', jobName: args[1], launcherPid: null, launcherStartTime: null});
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'job.json'), 'utf8')), {...jobRecord, launcherPid: harness.pid, launcherStartTime: WIN_FILETIME});
  assert.deepEqual(harness.log, [['unref']]);
});

test('T5b-failure-reasons: win32 startSupervisor stops the Job when the launcher start time is unavailable', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-t5b-'));
  t.after(() => removeTree(dir));
  const harness = winSupervisorHarness({startTime: null});
  harness.spawns.artifact = dir;
  const base = {codexHome: dir, dispatchId: '0a1b2c3d-1111-4222-8333-444455556666', cwd: dir, userHome: dir, env: {}, artifactDir: dir, segment: 0};
  await assert.rejects(startSupervisor({...base, hostOs: 'win32', native: harness.native, spawn: harness.spawn.bind(harness), resolveLauncher: () => WIN_LAUNCHER}), /start time unavailable/);
  const [{args}] = harness.spawns;
  assert.deepEqual(harness.log.filter(([name]) => name !== 'unref'), [['open', args[1]], ['terminate', args[1]], ['kill']]);
  const unavailable = winSupervisorHarness();
  await assert.rejects(startSupervisor({...base, hostOs: 'win32', native: unavailable.native, spawn: unavailable.spawn.bind(unavailable), resolveLauncher: () => { throw Error('missing launcher'); }}), {reasonCode: 'launcher_unavailable'});
  assert.equal(unavailable.spawns.length, 0);
});

test('T5b-failure-reasons: a supervisor start failure keeps only launcher reasons and host_sandbox_blocked otherwise', async t => {
  for (const [reasonCode, expected] of [['launcher_unavailable', 'launcher_unavailable'], ['command_line_too_long', 'command_line_too_long'], ['job_name_conflict', 'host_sandbox_blocked'], [undefined, 'host_sandbox_blocked']]) {
    const f = await setup(t);
    const {dispatchId} = await prepare(f, 'arc_planner');
    const result = await run(f, dispatchId, 'start', {startSupervisor: async () => { throw Object.assign(Error('start failed'), reasonCode ? {reasonCode} : {}); }});
    assert.equal(result.decision, 'hold');
    assert.deepEqual(codes(result), [expected], String(reasonCode));
  }
});

test('T5b-failure-reasons: startSupervisor attaches the launcher reason codes on win32', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-t5b-'));
  t.after(() => removeTree(dir));
  const base = {codexHome: dir, dispatchId: '0a1b2c3d-1111-4222-8333-444455556666', cwd: dir, userHome: dir, env: {}, artifactDir: dir, segment: 0, hostOs: 'win32'};
  const harness = winSupervisorHarness();
  await assert.rejects(startSupervisor({...base, native: harness.native, spawn: harness.spawn, resolveLauncher: () => { throw Error('missing'); }}), {reasonCode: 'launcher_unavailable'});
  await assert.rejects(startSupervisor({...base, native: harness.native, spawn: harness.spawn, resolveLauncher: () => 'C:\\' + 'a'.repeat(33000)}), {reasonCode: 'command_line_too_long'});
  assert.equal(harness.spawns.length, 0);
});

test('T5b-failure-reasons: win32 startSupervisor leaves a Job alone when the launcher already ended with the name conflict', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-t5b-'));
  t.after(() => removeTree(dir));
  const harness = winSupervisorHarness({startTime: null});
  harness.spawns.artifact = dir;
  const conflicting = (...args) => { const child = harness.spawn(...args); child.exitCode = 0xA4C0; return child; };
  const base = {codexHome: dir, dispatchId: '0a1b2c3d-1111-4222-8333-444455556666', cwd: dir, userHome: dir, env: {}, artifactDir: dir, segment: 0};
  await assert.rejects(startSupervisor({...base, hostOs: 'win32', native: harness.native, spawn: conflicting, resolveLauncher: () => WIN_LAUNCHER}), /start time unavailable/);
  assert.deepEqual(harness.log.filter(([name]) => name === 'open' || name === 'terminate'), []);
});

// T7 (CI only): real arc-launcher.exe, Job objects and process table on Windows, without injected natives.
const REAL_WINDOWS = {skip: process.platform !== 'win32' && 'requires a real Windows process table, Job objects and arc-launcher.exe', timeout: 240000};
const PROBE_SOURCE = "const fs=require('node:fs'),cp=require('node:child_process');" +
  "const gc=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',detached:true});" + // Detached: only the launcher Job may end it, not libuv's own Job.
  "fs.writeFileSync(process.argv[1]+'.tmp',JSON.stringify({pid:process.pid,ppid:process.ppid,grandchild:gc.pid}));" +
  "fs.renameSync(process.argv[1]+'.tmp',process.argv[1]);setInterval(()=>{},1000);";

async function waitUntil(check, message, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(typeof message === 'function' ? await message() : message);
    await sleep(50);
  }
}
const readyJson = async file => waitUntil(async () => fsSync.existsSync(file) && JSON.parse(await fs.readFile(file, 'utf8')), `no probe file at ${file} within 20s`);
// Lease, supervisor-side files and the CLI stderr of one dispatch, attached to failure messages so a CI log can be judged without a rerun.
const describeDispatch = (f, dispatchId) => describeDispatchWith(f, dispatchId, readLease);
const tableRow = pid => processTable().find(row => row.pid === pid);

// Starts the real launcher with a stand-in supervisor: only the target after `--` is replaced, so the launcher, the Job and the process table are real.
async function startProbeSupervisor(t, {segment = 0} = {}) {
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'arc-t7-launcher-'));
  const dispatchId = randomUUID();
  const probeFile = path.join(dir, 'probe.json');
  const lease = {dispatchId, segment};
  const spawnProbe = (file, args, options) => spawn(file, [...args.slice(0, args.indexOf('--') + 1), process.execPath, '-e', PROBE_SOURCE, '--', probeFile], options);
  const state = {dir, dispatchId, lease, probeFile, started: null, probe: null};
  t.after(async () => {
    try { if (state.started) await terminateRecordedJob(dir, lease, state.started, 'supervisor', {}, {graceMs: 3000}); } catch { /* best effort */ }
    // The Job is already ended, so a pid may have been reused: signal only a process that started before the probe file was written.
    const registered = (await fs.stat(probeFile).catch(() => null))?.mtimeMs;
    for (const pid of [state.started?.pid, state.probe?.pid, state.probe?.grandchild]) { if (pid && registered !== undefined) killTracked(trackPid(pid, registered), 'SIGTERM'); }
    await removeTree(dir);
  });
  state.started = await startSupervisor({codexHome: dir, dispatchId, cwd: dir, userHome: dir, env: process.env, artifactDir: dir, segment, spawn: spawnProbe});
  state.probe = await readyJson(probeFile);
  return state;
}

test('T7-launcher: startSupervisor runs the supervisor behind the real arc-launcher and records its identity in job.json', REAL_WINDOWS, async t => {
  const s = await startProbeSupervisor(t);
  const {started, probe, dir, lease} = s;
  assert.equal(probe.ppid, started.pid, `supervisor ppid=${probe.ppid} but the launcher pid is ${started.pid}`);
  assert.notEqual(probe.pid, started.pid, 'the supervisor must be a child of the launcher, not the launcher itself');
  const row = tableRow(started.pid);
  assert.equal(row?.startTime, started.startTime, `process table row for launcher ${started.pid}: ${JSON.stringify(row)}`);
  const record = await readJobRecord(dir, lease);
  assert.deepEqual({...record, jobName: undefined}, {version: 1, dispatchId: s.dispatchId, segment: 0, kind: 'supervisor', jobName: undefined, launcherPid: started.pid, launcherStartTime: started.startTime}, JSON.stringify(record));
  assert.match(record.jobName, /^Local\\arc-job-[^\\/\s]{8}-[0-9a-f]{16}$/);
  assert.ok(record.jobName.startsWith(`Local\\arc-job-${s.dispatchId.slice(0, 8)}-`), record.jobName);
  const members = jobProcessIds(jobOpen(record.jobName));
  assert.ok(members.includes(probe.pid) && members.includes(probe.grandchild), `Job ${record.jobName} members ${JSON.stringify(members)} lack supervisor ${probe.pid} or grandchild ${probe.grandchild}`);
});

test('T7-launcher: terminateRecordedJob ends the supervisor and its grandchild and leaves nothing in the Job', REAL_WINDOWS, async t => {
  const s = await startProbeSupervisor(t);
  const {started, probe, dir, lease} = s;
  const record = await readJobRecord(dir, lease);
  const result = await terminateRecordedJob(dir, lease, started, 'supervisor', {}, {graceMs: 5000});
  assert.equal(result, 'terminated', `terminateRecordedJob returned ${result} for launcher ${started.pid}`);
  await waitUntil(() => !tableRow(probe.pid) && !tableRow(probe.grandchild), `pid ${probe.pid} or ${probe.grandchild} still in the process table after the Job was terminated: ${JSON.stringify([tableRow(probe.pid), tableRow(probe.grandchild)])}`, 10000);
  await waitUntil(() => !tableRow(started.pid), `launcher ${started.pid} still running after its Job was terminated`, 10000);
  const again = await terminateRecordedJob(dir, lease, started, 'supervisor', {}, {graceMs: 1000});
  assert.equal(again, 'gone', `second call for the vanished launcher ${started.pid} on ${record.jobName}`);
});

test('T7-launcher: terminateRecordedJob never touches the Job when the identity or the kind does not match', REAL_WINDOWS, async t => {
  const s = await startProbeSupervisor(t);
  const {started, probe, dir, lease} = s;
  const wrongStart = await terminateRecordedJob(dir, lease, {pid: started.pid, startTime: '1'}, 'supervisor', {}, {graceMs: 500});
  assert.equal(wrongStart, 'unverified', 'a different start time');
  const wrongPid = await terminateRecordedJob(dir, lease, {pid: probe.pid, startTime: started.startTime}, 'supervisor', {}, {graceMs: 500});
  assert.equal(wrongPid, 'unverified', 'a different pid');
  const wrongKind = await terminateRecordedJob(dir, lease, started, 'child', {}, {graceMs: 500});
  assert.equal(wrongKind, 'record_unavailable', 'a different record kind');
  const wrongLease = await terminateRecordedJob(dir, {dispatchId: randomUUID(), segment: 0}, started, 'supervisor', {}, {graceMs: 500});
  assert.equal(wrongLease, 'record_unavailable', 'a record bound to another dispatch');
  assert.ok(tableRow(probe.pid) && tableRow(probe.grandchild) && tableRow(started.pid), `a process was ended by a mismatched request: ${JSON.stringify([started.pid, probe.pid, probe.grandchild].map(tableRow))}`);
});

test('T7-launcher: a crashed launcher closes the Job, leaves job.json stale and later recovery reports gone', REAL_WINDOWS, async t => {
  const s = await startProbeSupervisor(t);
  const {started, probe, dir, lease} = s;
  process.kill(started.pid);
  await waitUntil(() => !tableRow(probe.pid) && !tableRow(probe.grandchild) && !tableRow(started.pid), `after killing launcher ${started.pid} these remain: ${JSON.stringify([started.pid, probe.pid, probe.grandchild].map(tableRow))}`, 15000);
  assert.equal(await terminateRecordedJob(dir, lease, started, 'supervisor', {}, {graceMs: 1000}), 'gone');
  // A crash between the spawn and the second job.json write leaves no launcher identity, so nothing may be terminated.
  const record = await readJobRecord(dir, lease);
  await fs.writeFile(path.join(dir, 'job.json'), JSON.stringify({...record, launcherPid: null, launcherStartTime: null}));
  assert.equal(await terminateRecordedJob(dir, lease, started, 'supervisor', {}, {graceMs: 500}), 'unverified');
});

test('T7-launcher: a second launcher with the same Job name exits 0xA4C0 and leaves the first Job running', REAL_WINDOWS, async t => {
  const launcher = resolveRuntimeExecutable('arc-launcher');
  const jobName = createJobName({dispatchId: randomUUID()});
  const hold = launcherInvocation({launcher, jobName, noWindow: true, file: process.execPath, args: ['-e', 'setInterval(()=>{},1000)']});
  const first = spawn(hold.file, hold.args, {stdio: 'ignore', windowsHide: true});
  t.after(() => { try { jobTerminate(jobOpen(jobName)); } catch { /* no Job */ } try { first.kill(); } catch { /* gone */ } });
  const before = await waitUntil(() => { try { const ids = jobProcessIds(jobOpen(jobName)); return ids.length ? ids : null; } catch { return null; } }, `Job ${jobName} was not created by launcher ${first.pid}`);
  const rival = launcherInvocation({launcher, jobName, noWindow: true, file: process.execPath, args: ['-e', 'process.exit(0)']});
  const second = spawnSync(rival.file, rival.args, {encoding: 'utf8', timeout: 30000, windowsHide: true});
  assert.equal(second.status, JOB_NAME_CONFLICT_EXIT, `second launcher status=${second.status} signal=${second.signal} stderr=${second.stderr} error=${second.error?.message}`);
  const after = jobProcessIds(jobOpen(jobName));
  assert.deepEqual(after.sort(), before.sort(), `the first Job's members changed: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  assert.ok(tableRow(first.pid), `the first launcher ${first.pid} was ended by the conflicting one`);
});

test('T7-end-to-end: a Claude scouter completes through the real supervisor, launcher and CLI shim, and no process is left', REAL_WINDOWS, async t => {
  const f = await claudeSetup(t);
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit(bridgeTools(claudeTools(f, 'scouter'))), claudeResult()], writes: [transcript(f)]});
  const prepared = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  const started = await run(f, prepared.dispatchId);
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify({status: done.routeStatus, reasons: done.reasons}));
  assert.equal(await fs.readFile(done.resultPath, 'utf8'), 'claude done');
  const lease = await readLease(f.claudeHome, prepared.dispatchId);
  assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
  const job = await readJobRecord(artifactOf(done), lease);
  assert.ok(job, `job.json missing or invalid in ${artifactOf(done)}`);
  assert.equal(job.kind, 'child');
  assert.equal(job.launcherPid, lease.child.pid, `job.json launcher ${job.launcherPid} vs lease child ${lease.child.pid}`);
  assert.equal(job.launcherStartTime, lease.child.startTime);
  assert.ok(await waitDead(lease.supervisor.pid), `supervisor launcher ${lease.supervisor.pid} still running`);
  const registered = (await fs.readFile(fixturePidFile(f.base), 'utf8').catch(() => '')).split(/\s+/).filter(Boolean).map(Number);
  assert.ok(registered.length > 0, 'the fake CLI never registered itself');
  await waitUntil(() => registered.every(pid => !tableRow(pid)), `fixture processes still running: ${JSON.stringify(registered.map(tableRow).filter(Boolean))}`, 10000);
  await waitUntil(() => { try { jobOpen(job.jobName); return false; } catch (error) { return error.code === 'ENOENT'; } }, `Job ${job.jobName} still exists after completion`, 10000);
});

test('T7-detached: a supervisor started by a separate process outlives it and completes the delegation', REAL_WINDOWS, async t => {
  const f = await claudeSetup(t);
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit(bridgeTools(claudeTools(f, 'scouter'))), claudeResult()], writes: [transcript(f)]});
  const prepared = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  const module = pathToFileURL(path.join(process.cwd(), 'lib/runtime/role-bridge.mjs')).href;
  const script = `import {runBridgeDispatch} from ${JSON.stringify(module)};
const result = await runBridgeDispatch(JSON.parse(process.argv[1]));
process.stdout.write(JSON.stringify({decision: result.decision, reasons: result.reasons}));`;
  const input = JSON.stringify({context: f.context(), dispatchId: prepared.dispatchId, brief: 'do the task', policy: policyWith()});
  // This process ends right after starting the supervisor; its Job must not take the supervisor with it.
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, input], {encoding: 'utf8', env: f.env, timeout: 60000});
  assert.equal(child.status, 0, `starter failed: ${child.stderr}`);
  assert.equal(JSON.parse(child.stdout).decision, 'allow', child.stdout);
  const done = await settle(f, prepared.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify({status: done.routeStatus, reasons: done.reasons}) + '\n' + await describeDispatch(f, prepared.dispatchId));
  assert.equal(await fs.readFile(done.resultPath, 'utf8'), 'claude done');
});

test('T7-end-to-end: cancelling a running Claude scouter ends its whole Job', REAL_WINDOWS, withDiagnostics(async (t, subject) => {
  const f = await claudeSetup(t);
  subject.f = f;
  const probe = subject.supervisor = supervisorProbe(f.base);
  await f.claude.setScenario({version: '2.1.322 (Claude Code)', events: [claudeInit(bridgeTools(claudeTools(f, 'scouter')))], hang: true, grandchild: true, grandchildPidFile: path.join(f.base, 'gc.pid')});
  const prepared = await prepare(f, 'arc_scouter', {policy: policyWith(hostClaudeGates)});
  const started = await run(f, prepared.dispatchId, undefined, probe);
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const running = await waitUntil(async () => { const lease = await readLease(f.claudeHome, prepared.dispatchId); return lease.state === 'running' && fsSync.existsSync(path.join(f.base, 'gc.pid')) && lease; }, 'the dispatch never reached running with its grandchild', 60000);
  const grandchild = Number((await fs.readFile(path.join(f.base, 'gc.pid'), 'utf8')).trim());
  assert.ok(tableRow(grandchild), `grandchild ${grandchild} is not running before the cancel`);
  const cancelled = await cancelRoleDispatch({context: f.context(), dispatchId: prepared.dispatchId, policy: policyWith(hostClaudeGates)});
  // A live supervisor records cancelled itself after it observes the Job empty, so the first answer is cancelling.
  assert.equal(cancelled.routeStatus, 'cancelling', JSON.stringify({status: cancelled.routeStatus, reasons: cancelled.reasons}));
  const started0 = Date.now();
  await waitUntil(async () => (await readLease(f.claudeHome, prepared.dispatchId)).state === 'cancelled',
    async () => `lease still not cancelled ${Date.now() - started0}ms after the cancel: ${await describeDispatch(f, prepared.dispatchId)}`, 30000);
  await waitUntil(() => !tableRow(grandchild) && !tableRow(running.child.pid), `after the cancel, grandchild ${grandchild} or launcher ${running.child.pid} is still running`, 15000);
  const registered = (await fs.readFile(fixturePidFile(f.base), 'utf8').catch(() => '')).split(/\s+/).filter(Boolean).map(Number);
  await waitUntil(() => registered.every(pid => !tableRow(pid)), `fixture processes still running: ${JSON.stringify(registered.map(tableRow).filter(Boolean))}`, 10000);
}));

// The Windows sandbox check at run and in the supervisor (WC-05). Two Codex roles keep setup from switching to the Claude target on a Windows host.
const windowsReason = code => reason(code).releaseCondition;
const windowsCheckResult = (code, failed = null, why = '') => ({ok: false, code, message: windowsReason(code) + (failed ? ` Failed check: ${failed} (${why}).` : ''),
  failed, durationMs: 7, checks: failed ? {[failed]: 'allowed'} : {}});
async function windowsBridge(t, {role = 'arc_planner', extra = {}, startOs = 'win32'} = {}) {
  const f = await setup(t, {roles: {arc_planner: 'codex', arc_tester: 'codex'}});
  const {dispatchId} = await prepare(f, role, {hostOs: 'darwin', extra});
  // Behind the Windows launcher the recorded supervisor pid is the launcher, the supervisor's parent.
  const startSupervisor = async () => ({pid: startOs === 'win32' ? process.ppid : process.pid, startTime: 'wc05-supervisor'});
  const start = (windowsSandbox, options = {}) => run(f, dispatchId, 'brief', {hostOs: startOs, policy: windowsPolicy, windowsSandbox, startSupervisor, ...options});
  const created = [], spawned = [];
  const supervise = (windowsSandbox, options = {}) => runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env,
    heartbeatMs: 50, graceMs: 100, hostOs: 'win32', policy: windowsPolicy, windowsSandbox, scratchIo: {create: async options => { created.push(options); throw Error('unexpected scratch'); }},
    spawn: (...args) => { spawned.push(args); throw Error('unexpected spawn'); }, resolveLauncher: () => { throw Error('no launcher'); }, ...options});
  return {f, dispatchId, start, supervise, created, spawned, lease: () => readLease(f.claudeHome, dispatchId),
    record: async () => JSON.parse(await fs.readFile(path.join(dirOf(f, dispatchId), 'record.json'), 'utf8')),
    observe: () => recordRoleObservation({context: f.context(), dispatchId, waitMs: 0, policy: windowsPolicy})};
}

test('run does not repeat the check', async t => {
  const b = await windowsBridge(t), check = windowsCheck(windowsCheckResult('windows_sandbox_check_failed', 'write-outside', 'forbidden access succeeded'));
  const reserved = await b.lease();
  const old = await b.start({...check.windowsSandbox, osRelease: '10.0.19045'});
  assert.deepEqual(old.reasons, [reason('windows_sandbox_unsupported')]);
  assert.deepEqual(codes(await b.start(check.windowsSandbox, {policy: policyWith({gates: {GW1: 'unmeasured'}})})), ['platform_sandbox_unmeasured']);
  assert.deepEqual(await b.lease(), reserved);
  const started = await b.start(check.windowsSandbox);
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  assert.equal(check.calls.length, 0);
});

test('supervisor fails before starting the CLI', async t => {
  for (const [code, failed, why] of [['windows_sandbox_check_failed', 'write-outside', 'forbidden access succeeded'], ['sandbox_cli_required'], ['cli_version_unsupported'], ['launcher_unavailable']]) {
    await t.test(code, async t => {
      const b = await windowsBridge(t), result = windowsCheckResult(code, failed, why);
      let beat;
      const check = windowsCheck(async () => { beat = await readHeartbeat(b.f.claudeHome, b.dispatchId); return result; });
      assert.equal((await b.start(check.windowsSandbox)).decision, 'allow');
      const callsBefore = (await records(b.f.codex)).length;
      await b.supervise(check.windowsSandbox);
      assert.equal(check.calls.length, 1);
      assert.equal(check.calls[0][0].request.kind, 'read-only');
      assert.equal(check.calls[0][0].target.realpath, await fs.realpath(b.f.cwd));
      assert.ok(beat, 'the heartbeat already runs during the check');
      assert.equal((await records(b.f.codex)).length, callsBefore);
      assert.deepEqual([b.created, b.spawned], [[], []]);
      const lease = await b.lease();
      assert.equal(lease.state, 'failed');
      assert.equal(lease.child, null);
      assert.deepEqual(lease.reasons, [{code, releaseCondition: result.message}]);
      const observed = await b.observe();
      assert.equal(observed.decision, 'hold');
      assert.deepEqual(observed.reasons, lease.reasons);
      const {message: _message, ...sandboxCheck} = result;
      const record = await b.record();
      assert.equal(record.state, 'failed');
      assert.deepEqual(record.reasons, [code]);
      assert.equal(record.spawned, false);
      assert.deepEqual(record.sandboxCheck, sandboxCheck);
      assert.deepEqual((await fs.readdir(dirOf(b.f, b.dispatchId))).sort(), ['brief.md', 'record.json']);
    });
  }
});

test('a Windows check that throws in the supervisor fails the lease', async t => {
  const b = await windowsBridge(t), check = windowsCheck(Error('broken check'));
  await b.start(check.windowsSandbox);
  await b.supervise(check.windowsSandbox);
  const message = windowsReason('windows_sandbox_check_failed') + ' Failed check: control (control failed).';
  assert.deepEqual((await b.lease()).reasons, [{code: 'windows_sandbox_check_failed', releaseCondition: message}]);
  const {sandboxCheck} = await b.record();
  assert.equal(sandboxCheck.ok, false);
  assert.equal(sandboxCheck.failed, 'control');
  assert.deepEqual(b.spawned, []);
});

test('the supervisor continues after a passed Windows check and records no sandboxCheck', async t => {
  const b = await windowsBridge(t), check = windowsCheck();
  await b.start(check.windowsSandbox);
  await b.supervise(check.windowsSandbox);
  assert.equal(check.calls.length, 1);
  // The next Windows step is the launcher, which this fixture does not have.
  assert.deepEqual(codes(await b.lease()), ['launcher_unavailable']);
  assert.equal(Object.hasOwn(await b.record(), 'sandboxCheck'), false);
});

test('the supervisor reports an old Windows build without the check', async t => {
  const b = await windowsBridge(t), check = windowsCheck();
  await b.start(check.windowsSandbox);
  await b.supervise({...check.windowsSandbox, osRelease: '10.0.19045'});
  assert.deepEqual((await b.lease()).reasons, [reason('windows_sandbox_unsupported')]);
  assert.equal(check.calls.length, 0);
});

test('the supervisor rejects unmeasured Windows tool access without the check', async t => {
  const toolAccess = {network: 'domains', domains: ['example.com'], unixSockets: [], paths: [], services: [], envPresets: []};
  const b = await windowsBridge(t, {role: 'arc_tester', startOs: 'darwin', extra: {toolAccess}}), check = windowsCheck();
  assert.equal((await b.start(check.windowsSandbox)).decision, 'allow');
  const started = await b.lease();
  await writeLease(b.f.claudeHome, {...started, supervisor: {...started.supervisor, pid: process.ppid}});
  await b.supervise(check.windowsSandbox);
  assert.deepEqual((await b.lease()).reasons, [reason('permission_scope_unverified')]);
  assert.equal(check.calls.length, 0);
  assert.deepEqual([b.created, b.spawned], [[], []]);
});

test('a real Windows Codex writer is started with TEMP and TMP set to its scratch only', {skip: process.platform !== 'win32' && 'requires a real Windows Temp folder: elsewhere the win32 scratch location cannot be resolved'}, async t => {
  const f = await setup(t, {roles: {arc_tester: 'codex'}, windowsCodex: true});
  await f.codex.setScenario(codexOk(f, 195, {}, {sandbox: 'workspace-write'}));
  const {dispatchId} = await prepare(f, 'arc_tester');
  const started = await run(f, dispatchId, 'temp test', {startSupervisor: startInProcess(f)});
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const check = windowsCheck(), spawned = [];
  // Other spellings of the same variables, as a user's environment may carry them.
  const env = {...f.env, Temp: f.base, tmp: f.base};
  await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env, heartbeatMs: 50, graceMs: 100,
    policy: windowsPolicy, windowsSandbox: check.windowsSandbox, spawn: (...args) => { spawned.push(args); return spawn(...args); }});
  assert.equal(check.calls.length, 1);
  assert.equal(spawned.length, 1, JSON.stringify((await readLease(f.claudeHome, dispatchId)).reasons));
  const scratch = codexScratch(dispatchId);
  assert.deepEqual(Object.entries(spawned[0][2].env).filter(([name]) => ['TEMP', 'TMP'].includes(name.toUpperCase())).sort(), [['TEMP', scratch], ['TMP', scratch]]);
  const record = await recordOf(f, dispatchId);
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(record.toolAccess.scratch, {path: scratch, removed: true});
});

test('bridgeChildEnvironment pins TEMP and TMP for win32 writers', async () => {
  const base = {PATH: 'p', Temp: 'user', tmp: 'user', TEMP: 'user', TMPDIR: 'kept', TEMPLATE: 'kept'}, toolContext = {scratch: 'C:\\t\\arc-bridge-1'};
  assert.deepEqual(bridgeChildEnvironment({base, toolContext, hostOs: 'win32'}),
    {PATH: 'p', TMPDIR: 'kept', TEMPLATE: 'kept', TEMP: toolContext.scratch, TMP: toolContext.scratch});
  assert.deepEqual(base, {PATH: 'p', Temp: 'user', tmp: 'user', TEMP: 'user', TMPDIR: 'kept', TEMPLATE: 'kept'});
  assert.deepEqual(bridgeChildEnvironment({base, toolContext: null, hostOs: 'win32'}), base);
  for (const hostOs of ['darwin', 'linux']) assert.deepEqual(bridgeChildEnvironment({base, toolContext, hostOs}), base);
});

// The Windows Claude writer and its command tool (spec 4.7, 4.8).
test('win32 Claude writer environment is pinned', async () => {
  const base = {PATH: 'p', Temp: 'user', tmp: 'user', TMPDIR: 'kept', enable_tool_search: 'true', ENABLE_TOOL_SEARCH: 'auto', Claude_Code_Mcp_Auto_Background_Ms: '1', mcp_tool_timeout: '5', MCP_TIMEOUT: 'kept'};
  const input = {...base}, toolContext = {scratch: 'C:\\t\\arc-bridge-1'}, cliTemp = 'C:\\r\\.git\\arc\\cli-temp';
  assert.deepEqual(bridgeChildEnvironment({base, toolContext, hostOs: 'win32', cliTemp}), {
    PATH: 'p', TMPDIR: 'kept', MCP_TIMEOUT: 'kept', TEMP: cliTemp, TMP: cliTemp,
    ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0', MCP_TOOL_TIMEOUT: '1560000',
  });
  assert.deepEqual(base, input);
  // Read roles have no tool context; other systems and Codex writers get no command tool names.
  assert.deepEqual(bridgeChildEnvironment({base, toolContext: null, hostOs: 'win32'}), base);
  for (const hostOs of ['darwin', 'linux']) assert.deepEqual(bridgeChildEnvironment({base, toolContext, hostOs}), base);
  assert.equal(bridgeChildEnvironment({base, toolContext, hostOs: 'win32'}).mcp_tool_timeout, '5');
});

const TOOL_DISPATCH = '01234567-89ab-cdef-0123-456789abcdef';
const loopbackAccess = {network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: ['ci']};
async function commandToolInput(t, {access = null} = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-command-tool-')));
  t.after(() => removeTree(base));
  const userHome = path.join(base, 'home'), artifactDir = path.join(base, 'segment'), worktree = path.join(base, 'w'), scratch = path.join(base, 'scratch');
  for (const dir of [userHome, worktree]) await fs.mkdir(dir);
  await mkdirOwned(artifactDir);
  const homes = Object.fromEntries(['codex', 'claude', 'gemini', 'grok'].map(id => [id, path.join(userHome, '.' + id)]));
  const context = scratchApi.buildToolContext({platform: 'claude', role: 'arc_tester', dispatchId: TOOL_DISPATCH, toolAccess: access, uid: 501, userHome, homes, env: process.env, worktree,
    hostPlatform: 'win32', temp: {tmpdir: () => 'C:\\t', realpath: value => value, owned: () => true}});
  const toolContext = {...context, scratch, env: context.env.map(([name, value]) => [name, value.replaceAll(context.scratch, scratch)])};
  return {artifactDir, dispatchId: TOOL_DISPATCH, worktree, toolContext, homes, userHome, runtimeDir: path.join(base, 'runtime'),
    codex: {platform: 'codex', executable: process.execPath, prefixArgs: [path.join(base, 'codex.js')], cwd: worktree, configHome: homes.codex},
    request: windowsSandboxRequest({platform: 'claude', role: 'arc_tester', grants: context.grants, hostOs: 'win32'})};
}

test('the command tool files live in the artifact folder', async t => {
  for (const [access, kind] of [[null, 'workspace'], [loopbackAccess, 'workspace-loopback']]) {
    const input = await commandToolInput(t, {access}), {artifactDir, homes, userHome, worktree, toolContext, runtimeDir} = input;
    const custom = path.join(userHome, 'custom-codex');
    for (const dir of [homes.claude, homes.gemini, homes.codex, custom]) await fs.mkdir(dir);
    await fs.writeFile(homes.grok, 'a file, not a folder');
    // The Codex home in use differs from the fixed ~/.codex; Claude is in both lists.
    const files = await prepareCommandTool({...input, homes: {...homes, codex: custom}});
    const policyPath = path.join(artifactDir, 'bridge-shell.policy.json'), mcpConfigPath = path.join(artifactDir, 'bridge-shell.mcp.json'), codexHome = path.join(artifactDir, 'codex-home'), cliTemp = path.join(artifactDir, 'cli-temp');
    assert.deepEqual(files, {policyPath, mcpConfigPath, codexHome, cliTemp});
    assert.deepEqual((await fs.readdir(artifactDir)).sort(), ['bridge-shell.mcp.json', 'bridge-shell.policy.json', 'cli-temp', 'codex-home']);
    for (const dir of [codexHome, cliTemp]) assert.deepEqual(await fs.readdir(dir), []);
    const denied = [homes.claude, homes.codex, homes.gemini, custom];
    const policy = {
      version: 1, dispatchId: TOOL_DISPATCH, codex: {file: input.codex.executable, prefixArgs: input.codex.prefixArgs},
      sandboxArgs: windowsSandboxArgs(kind, {worktree, scratch: toolContext.scratch, denied, profileId: '0123456789abcdef0123456789abcdef'}),
      worktree, scratch: toolContext.scratch,
      env: {...Object.fromEntries(toolContext.env), CODEX_HOME: codexHome, TEMP: toolContext.scratch, TMP: toolContext.scratch, ARC_BRIDGE_CHILD: TOOL_DISPATCH},
    };
    assert.deepEqual(readCommandPolicy(policyPath), policy);
    assert.ok(policy.sandboxArgs.includes('default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"'));
    const table = policy.sandboxArgs.find(arg => arg.includes('.filesystem='));
    assert.equal(table.match(/="none"/g).length, 4);
    assert.deepEqual(JSON.parse(await fs.readFile(mcpConfigPath, 'utf8')), {mcpServers: {bridge_shell: {
      type: 'stdio', command: process.execPath, args: [path.join(runtimeDir, 'sandbox-command-server.mjs'), policyPath], alwaysLoad: true,
    }}});
    if (process.platform !== 'win32') {
      for (const file of [policyPath, mcpConfigPath]) assert.equal(await mode(file), 0o600);
      for (const dir of [codexHome, cliTemp]) assert.equal(await mode(dir), 0o700);
    }
  }
});

const TOOL_FOLDERS = ['codex-home', 'cli-temp'];
test('an existing codex-home or cli-temp stops the command tool and stays', async t => {
  for (const name of TOOL_FOLDERS) for (const make of [dir => fs.mkdir(dir), file => fs.writeFile(file, 'x')]) {
    const input = await commandToolInput(t);
    await make(path.join(input.artifactDir, name));
    await assert.rejects(prepareCommandTool(input), {reasonCode: 'execution_failed', message: `${name} already exists`});
    assert.deepEqual(await fs.readdir(input.artifactDir), [name]);
  }
});

test('a command tool folder that cannot be made leaves neither folder', async t => {
  const native = process.platform === 'win32' && loadRuntimeNative(), {mkdir} = native || fs;
  for (const name of TOOL_FOLDERS) for (const code of ['EACCES', 'EEXIST']) {
    const input = await commandToolInput(t), refuse = () => { throw Object.assign(Error('fixture'), {code}); };
    const mock = native ? t.mock.method(native, 'mkdir', (fd, entry, ...rest) => entry === name ? refuse() : mkdir(fd, entry, ...rest))
      : t.mock.method(fs, 'mkdir', async (dir, ...rest) => path.basename(dir) === name ? refuse() : mkdir(dir, ...rest));
    await assert.rejects(prepareCommandTool(input), code === 'EEXIST' ? {reasonCode: 'execution_failed'} : {code}, name);
    mock.mock.restore();
    assert.deepEqual((await fs.readdir(input.artifactDir)).filter(entry => !entry.startsWith('bridge-shell.')), [], `${name} ${code}`);
  }
});

const deniedPaths = args => args.flatMap(arg => arg.includes('.filesystem=') ? [...arg.matchAll(/("(?:[^"\\]|\\.)*")="none"/g)].map(match => JSON.parse(match[1])) : []);

test('the real place of a linked CLI home is denied too', async t => {
  const input = await commandToolInput(t), real = path.join(path.dirname(input.userHome), 'real-codex'), custom = path.join(input.userHome, 'custom-codex');
  for (const dir of [real, input.homes.claude]) await fs.mkdir(dir);
  for (const link of [input.homes.codex, custom]) await fs.symlink(real, link, 'junction');
  const prepared = async () => {
    const {policyPath, codexHome, cliTemp} = await prepareCommandTool({...input, homes: {...input.homes, codex: custom}});
    const denied = deniedPaths(readCommandPolicy(policyPath).sandboxArgs);
    for (const dir of [codexHome, cliTemp]) await fs.rmdir(dir);
    return denied;
  };
  assert.deepEqual((await prepared()).sort(), [input.homes.claude, input.homes.codex, custom, real].sort());
  // A real path that cannot be read never removes the written one.
  const realpath = fs.realpath;
  t.mock.method(fs, 'realpath', (name, ...rest) => name === custom || name === input.homes.codex ? Promise.reject(Object.assign(Error('fixture'), {code: 'EACCES'})) : realpath(name, ...rest));
  assert.deepEqual((await prepared()).sort(), [input.homes.claude, input.homes.codex, custom].sort());
});

test('the real place of the credentials is denied to a win32 Codex writer', async t => {
  const f = await createRoutingFixture(t, {hostPlatform: 'claude', roles: {arc_tester: 'codex'}});
  await f.cli('codex', {version: 'codex-cli 0.180.0'});
  windowsTemp(t);
  const profileHash = 'sha256:' + createHash('sha256').update(await fs.readFile(path.join(f.codexHome, 'agents', 'arc-routing-tester.toml'))).digest('hex');
  const build = () => buildBridgeInvocation({
    lease: {version: 2, role: 'arc_tester', route: 'bridge', hostPlatform: 'claude', targetPlatform: 'codex', segment: 0, dispatchId: TOOL_DISPATCH, sessionId: null, profileHash},
    config: f.config, homes: f.homes, worktree: f.cwd, resultPath: path.join(f.base, 'result'), userHome: f.userHome, env: f.env, policy: windowsPolicy, hostOs: 'win32', windowsSandbox: windowsCheck().windowsSandbox,
  });
  const written = [path.join(f.userHome, '.claude', '.credentials.json'), path.join(f.codexHome, 'auth.json')], moved = path.join(f.base, 'moved-codex');
  for (const file of written) await fs.writeFile(file, '{}');
  assert.deepEqual(deniedPaths((await build()).args).sort(), [...written].sort());
  await fs.rename(f.codexHome, moved);
  await fs.symlink(moved, f.codexHome, 'junction');
  const linked = await build();
  assert.deepEqual(deniedPaths(linked.args).sort(), [...written, path.join(moved, 'auth.json')].sort());
  assert.equal((await build()).argsDigest, linked.argsDigest, 'run and the supervisor build the same arguments');
  const realpath = fs.realpath;
  t.mock.method(fs, 'realpath', (name, ...rest) => name === written[1] ? Promise.reject(Object.assign(Error('fixture'), {code: 'EACCES'})) : realpath(name, ...rest));
  assert.deepEqual(deniedPaths((await build()).args).sort(), [...written].sort(), 'the written path stays');
});

test('an unresolved CLI home stops the command tool', async t => {
  const input = await commandToolInput(t);
  for (const id of Object.keys(input.homes)) {
    const {[id]: _missing, ...homes} = input.homes;
    await assert.rejects(prepareCommandTool({...input, homes}), {reasonCode: 'permission_scope_unverified'}, id);
    await assert.rejects(prepareCommandTool({...input, homes: {...homes, [id]: ''}}), {reasonCode: 'permission_scope_unverified'}, id);
  }
  assert.deepEqual(await fs.readdir(input.artifactDir), []);
});

test('a CLI home that cannot be inspected is denied', async t => {
  const input = await commandToolInput(t), stat = fs.stat;
  t.mock.method(fs, 'stat', (name, ...args) => name === input.homes.grok ? Promise.reject(Object.assign(Error('fixture'), {code: 'EACCES'})) : stat(name, ...args));
  const {sandboxArgs} = readCommandPolicy((await prepareCommandTool(input)).policyPath);
  assert.deepEqual(sandboxArgs, windowsSandboxArgs('workspace', {worktree: input.worktree, scratch: input.toolContext.scratch, denied: [input.homes.grok], profileId: TOOL_DISPATCH.replaceAll('-', '')}));
});

test('the policy file carries no removed variable', async t => {
  const names = {ANTHROPIC_API_KEY: 'secret-value', CLAUDE_CODE_OAUTH_TOKEN: 'secret-value-2', GITHUB_TOKEN: 'secret-value-3'};
  for (const [name, value] of Object.entries(names)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const input = await commandToolInput(t, {access: loopbackAccess});
  const {policyPath, mcpConfigPath} = await prepareCommandTool(input);
  for (const file of [policyPath, mcpConfigPath]) {
    const text = await fs.readFile(file, 'utf8');
    for (const [name, value] of Object.entries(names)) assert.ok(!text.includes(value) && !text.includes(name), `${name} in ${file}`);
  }
  assert.deepEqual(Object.keys(readCommandPolicy(policyPath).env).sort(), [...new Set([...input.toolContext.env.map(([name]) => name), 'CODEX_HOME', 'ARC_BRIDGE_CHILD'])].sort());
});

/** Elsewhere than on Windows, stands in for the verified Temp folder. */
function windowsTemp(t) {
  if (process.platform === 'win32') return;
  const native = loadRuntimeNative(), realpath = fsSync.realpathSync.native, temp = os.tmpdir();
  t.mock.method(fsSync.realpathSync, 'native', value => value === temp ? 'C:\\t' : realpath(value));
  t.mock.method(native, 'openRoot', () => fsSync.openSync(temp, 'r'));
  const owner = Object.getOwnPropertyDescriptor(native, 'ownerIsCurrentUser');
  Object.defineProperty(native, 'ownerIsCurrentUser', {value: () => true, configurable: true});
  t.after(() => owner ? Object.defineProperty(native, 'ownerIsCurrentUser', owner) : delete native.ownerIsCurrentUser);
}

const claudeWriterPolicy = policyWith({gates: {G2: 'pass', GW2: 'pass'}});
/**
 * Runs the whole win32 Claude writer flow. Elsewhere than on Windows it stands in for the parts that need Windows: the drive letter of the
 * Claude home, the verified Temp folder, the launcher and its Job. The arguments, the files and the supervisor are the real ones.
 */
async function windowsClaudeWriter(t, {role = 'arc_tester', env = {}, writes = () => [], prepareOs = 'darwin', extra = {}} = {}) {
  const f = await claudeSetup(t, {roles: {[role]: 'claude'}});
  const real = process.platform === 'win32', writer = role !== 'arc_scouter', scratch = path.join(f.base, 'scratch');
  await f.claude.setScenario({version: '2.1.358 (Claude Code)', writes: [transcript(f), ...writes(f)], events: [
    claudeInit(writer ? [...bridgeTools(claudeTools(f, role.slice(4))).filter(tool => tool !== 'Bash'), COMMAND_TOOL_NAME] : bridgeTools(claudeTools(f, role.slice(4))), {permissionMode: role === 'arc_implementer' ? 'acceptEdits' : 'default'}), claudeResult()]});
  const check = windowsCheck();
  const {dispatchId} = await prepare(f, role, {hostOs: prepareOs, extra, policy: claudeWriterPolicy, windowsSandbox: check.windowsSandbox});
  f.env = {...f.env, ...env};
  if (!real) {
    const join = path.win32.join;
    t.mock.method(path.win32, 'join', (first, ...rest) => join(first.startsWith('/') ? 'C:' + first : first, ...rest));
    windowsTemp(t);
  }
  const spawned = [], seen = [];
  let last;
  const job = {jobMembers: () => []};
  const directory = segment => path.join(dirOf(f, dispatchId), ...(segment ? ['segments', String(segment)] : []));
  const posix = segment => ({
    native: {
      processTable: () => last ? [{pid: last.pid, ppid: 1, startTime: WIN_FILETIME, ownerSid: null}] : [],
      jobOpen: name => ({name}), jobTerminate: () => { try { last.kill('SIGKILL'); } catch { /* gone */ } }, jobProcessIds: () => job.jobMembers(),
    },
    resolveLauncher: () => WIN_LAUNCHER,
    scratchIo: {
      create: async input => { seen.push(['scratch', TOOL_FOLDERS.some(name => fsSync.existsSync(path.join(directory(segment), name))), input.scratch]); return scratchApi.createScratch({...input, scratch, parent: null}); },
      collect: input => scratchApi.collectEvidence({...input, scratch}),
      remove: (_name, options) => scratchApi.removeScratch(scratch, options),
    },
  });
  const options = {hostOs: 'win32', policy: claudeWriterPolicy, windowsSandbox: check.windowsSandbox};
  const startSupervisor = async () => ({pid: process.ppid, startTime: 'cc04-supervisor'});
  const start = () => run(f, dispatchId, 'brief', {...options, startSupervisor});
  const resume = () => resumeRoleDispatch({context: f.context(), dispatchId, brief: 'continue', ...options, startSupervisor});
  const supervise = async (extra = {}, segment = 0) => {
    await runSupervisor({codexHome: f.claudeHome, dispatchId, cwd: f.cwd, userHome: f.userHome, env: f.env, heartbeatMs: 50, graceMs: 100, ...options,
      ...(real ? {} : posix(segment)),
      spawn: (file, args, spawnOptions) => {
        spawned.push({file, args: args.slice(args.indexOf('--') + 1), env: spawnOptions.env, files: fsSync.readdirSync(directory(segment))});
        const [command, ...rest] = spawned.at(-1).args;
        last = real ? spawn(file, args, spawnOptions) : spawn(command, rest, spawnOptions);
        return last;
      }, ...extra});
    return recordOf(f, dispatchId, segment);
  };
  return {f, dispatchId, start, resume, supervise, spawned, check, seen, job, directory, lease: () => readLease(f.claudeHome, dispatchId)};
}
const exists = file => fs.lstat(file).then(() => true, () => false);

test('codex-home and cli-temp are removed after the child is gone', async t => {
  for (const role of ['arc_tester', 'arc_implementer']) {
    await t.test(role, async t => {
      const w = await windowsClaudeWriter(t, {role, env: {ANTHROPIC_API_KEY: 'secret-value', mcp_tool_timeout: '5'}});
      const started = await w.start();
      assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
      for (const segment of [0, 1]) {
        if (segment) {
          const resumed = await w.resume();
          assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
        }
        const record = await w.supervise({}, segment), directory = w.directory(segment);
        assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
        assert.deepEqual(record.commandTool, {codexHomeRemoved: true, cliTempRemoved: true});
        assert.equal(record.toolAccess.scratch.removed, true);
        assert.equal(record.argsDigest, (await w.lease()).argsDigest);
        const {args, env, files} = w.spawned[segment];
        for (const name of ['bridge-shell.mcp.json', 'bridge-shell.policy.json', ...TOOL_FOLDERS]) assert.ok(files.includes(name), `${name} exists when the CLI starts`);
        assert.equal(args[args.indexOf('--mcp-config') + 1], path.join(directory, 'bridge-shell.mcp.json'));
        assert.equal(args.includes('--resume'), segment === 1);
        assert.ok(!args.includes('--safe-mode') && !args[args.indexOf('--tools') + 1].split(',').includes('Bash'));
        const policy = JSON.parse(await fs.readFile(path.join(directory, 'bridge-shell.policy.json'), 'utf8'));
        assert.equal(policy.env.CODEX_HOME, path.join(directory, 'codex-home'));
        assert.equal(policy.dispatchId, w.dispatchId);
        assert.ok(!JSON.stringify(policy).includes('secret-value'));
        assert.ok(args[args.indexOf('--append-system-prompt') + 1].includes(`needs under \`${policy.scratch}\``), 'the guidance names the scratch of the policy');
        assert.deepEqual([env.TEMP, env.TMP, env.ENABLE_TOOL_SEARCH, env.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS, env.MCP_TOOL_TIMEOUT, env.ARC_BRIDGE_CHILD],
          [path.join(directory, 'cli-temp'), path.join(directory, 'cli-temp'), 'false', '0', '1560000', w.dispatchId]);
        assert.deepEqual([policy.env.TEMP, policy.env.TMP], [policy.scratch, policy.scratch], 'the commands keep the scratch');
        assert.equal(Object.hasOwn(env, 'mcp_tool_timeout'), false);
        for (const name of TOOL_FOLDERS) assert.equal(await exists(path.join(directory, name)), false, name);
        assert.equal(await exists(path.join(directory, 'bridge-shell.policy.json')), true);
      }
      assert.ok(w.seen.every(([, before]) => before === false), 'the scratch comes first');
      assert.equal(w.check.calls.length, 3); // The first supervisor, the resume and its supervisor.
    });
  }
});

test('a failed win32 Claude writer keeps a redacted cliError in record.json', async t => {
  const w = await windowsClaudeWriter(t, {env: {ANTHROPIC_API_KEY: 'secret-value'}});
  await w.f.claude.setScenario({version: '2.1.358 (Claude Code)', events: [], exitCode: 1, stderr: 'rejected secret-value\nlast line\n'});
  assert.equal((await w.start()).decision, 'allow');
  const record = await w.supervise();
  assert.equal(record.state, 'failed');
  assert.equal(record.cliError, 'rejected [redacted]\nlast line');
  assert.deepEqual(record.commandTool, {codexHomeRemoved: true, cliTempRemoved: true});
  assert.equal(JSON.stringify(await w.lease()).includes('last line'), false);
});

test('an env preset reaches the command tool policy of a win32 Claude writer', async t => {
  for (const [envPresets, expected] of [[[], undefined], [['ci'], '1']]) {
    const w = await windowsClaudeWriter(t, {role: 'arc_implementer', prepareOs: 'win32',
      extra: {toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets}}});
    assert.equal((await w.start()).decision, 'allow');
    const record = await w.supervise();
    assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
    const {env} = JSON.parse(await fs.readFile(path.join(w.directory(0), 'bridge-shell.policy.json'), 'utf8'));
    assert.equal(env.CI, expected);
  }
});

test('win32 Claude implementer completes with the command tool', REAL_WINDOWS, async t => {
  // Prepare, run and supervise all on Windows: the real launcher, Job, Temp folder and CLI shims. Only the sandbox check and both CLIs are fakes.
  const w = await windowsClaudeWriter(t, {role: 'arc_implementer', prepareOs: 'win32', env: {ARC_FAKE_TOKEN: SECRET},
    writes: f => [{path: path.join(f.cwd, 'src', 'new.txt'), content: 'from the implementer\n'}]});
  const started = await w.start();
  assert.equal(started.decision, 'allow', JSON.stringify(started.reasons));
  const record = await w.supervise(), directory = w.directory(0), lease = await w.lease();
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.equal(lease.state, 'completed', JSON.stringify(lease.reasons));
  const done = await settle(w.f, w.dispatchId);
  assert.equal(done.routeStatus, 'completed', JSON.stringify(done.reasons));
  assert.equal(await fs.readFile(done.resultPath, 'utf8'), 'claude done');
  assert.equal(await fs.readFile(path.join(w.f.cwd, 'src', 'new.txt'), 'utf8'), 'from the implementer\n');
  assert.equal(w.check.calls.length, 2); // Prepare and the supervisor.

  // What the CLI itself received, after the launcher and the shim.
  const [{argv, bridgeChild}, ...others] = await records(w.f.claude);
  assert.deepEqual(others, []);
  assert.equal(argsDigest(argv), lease.argsDigest);
  assert.equal(bridgeChild, w.dispatchId);
  assert.equal(argv[argv.indexOf('--allowedTools') + 1], COMMAND_TOOL_NAME);
  assert.ok(!argv[argv.indexOf('--tools') + 1].split(',').includes('Bash'));
  const mcpConfigPath = argv[argv.indexOf('--mcp-config') + 1], policyPath = path.join(directory, 'bridge-shell.policy.json');
  assert.equal(mcpConfigPath, path.join(directory, 'bridge-shell.mcp.json'));
  const {command, args} = JSON.parse(await fs.readFile(mcpConfigPath, 'utf8')).mcpServers.bridge_shell;
  assert.deepEqual([command, args.at(-1)], [process.execPath, policyPath]);
  const policyText = await fs.readFile(policyPath, 'utf8'), policy = readCommandPolicy(policyPath);
  assert.match([policy.codex.file, ...policy.codex.prefixArgs].at(-1), /[\\/]codex(\.js)?$/, 'the command tool starts the fixture Codex');
  for (const text of [policyText, argv.join('\n')]) assert.ok(!text.includes(SECRET));

  assert.deepEqual(record.commandTool, {codexHomeRemoved: true, cliTempRemoved: true});
  for (const name of TOOL_FOLDERS) assert.equal(await exists(path.join(directory, name)), false, name);
  assert.equal(record.toolAccess.scratch.removed, true);
  assert.equal(record.toolAccess.scratch.path, policy.scratch);
  assert.equal(await exists(policy.scratch), false);
});

test('a failed removal of codex-home or cli-temp is recorded and keeps the role result', async t => {
  for (const [name, commandTool] of [['codex-home', {codexHomeRemoved: false, cliTempRemoved: true}], ['cli-temp', {codexHomeRemoved: true, cliTempRemoved: false}]]) {
    await t.test(name, async t => {
      const w = await windowsClaudeWriter(t);
      await w.start();
      const rename = fs.rename;
      t.mock.method(fs, 'rename', (from, to) => path.basename(from) === name ? Promise.reject(Object.assign(Error('fixture'), {code: 'EPERM'})) : rename(from, to));
      const record = await w.supervise();
      assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
      assert.deepEqual(record.commandTool, commandTool);
      for (const folder of TOOL_FOLDERS) assert.equal(await exists(path.join(w.directory(0), folder)), folder === name, folder);
      assert.equal((await w.lease()).state, 'completed');
    });
  }
});

test('codex-home and cli-temp are removed after a short lock, and a link in them is not followed', async t => {
  const w = await windowsClaudeWriter(t);
  await w.start();
  const outside = path.join(w.f.base, 'outside'), rename = fs.rename, tries = {};
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'keep.txt'), 'keep');
  t.mock.method(fs, 'rename', (from, to) => {
    const name = path.basename(from);
    if (!TOOL_FOLDERS.includes(name)) return rename(from, to);
    tries[name] = (tries[name] ?? 0) + 1;
    return tries[name] < 3 ? Promise.reject(Object.assign(Error('fixture'), {code: 'EPERM'})) : rename(from, to);
  });
  const record = await w.supervise({afterSpawn: async () => { for (const name of TOOL_FOLDERS) await fs.symlink(outside, path.join(w.directory(0), name, 'link'), 'junction'); }});
  assert.equal(record.state, 'completed', JSON.stringify(record.reasons));
  assert.deepEqual(record.commandTool, {codexHomeRemoved: true, cliTempRemoved: true});
  assert.ok(TOOL_FOLDERS.every(name => tries[name] >= 3), JSON.stringify(tries));
  assert.equal(await fs.readFile(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
});

/**
 * Windows only: the real launcher and Job, where only the process list of the Job is the answer of the test. The Job disappears with the
 * launcher unless someone holds it, so the test opens it while the CLI still waits for its input.
 */
function heldRealJob(w) {
  const native = loadRuntimeNative();
  return {
    native: {processTable: () => native.processTable(), jobOpen: name => native.jobOpen(name), jobTerminate: job => native.jobTerminate(job), jobProcessIds: () => w.job.jobMembers()},
    afterSpawn: async child => {
      const name = child.spawnargs[child.spawnargs.indexOf('--job') + 1];
      w.job.held = await waitUntil(() => { try { return native.jobOpen(name); } catch { return null; } }, `Job ${name} was not created by launcher ${child.pid}`);
    },
  };
}

test('codex-home and cli-temp stay when the end of the child is not confirmed', async t => {
  const w = await windowsClaudeWriter(t);
  await w.start();
  w.job.jobMembers = () => [2147483000]; // Only counted by the supervisor, and no process has this pid.
  const record = await w.supervise(process.platform === 'win32' ? heldRealJob(w) : {});
  assert.equal(record.state, 'unknown');
  assert.ok(record.reasons.includes('terminal_state_unverified'));
  assert.deepEqual(record.commandTool, {codexHomeRemoved: false, cliTempRemoved: false});
  for (const name of TOOL_FOLDERS) assert.equal(await exists(path.join(w.directory(0), name)), true, name);
});

test('every failure between the command tool folders and the CLI start removes them', async t => {
  const cases = {
    launcher: [{resolveLauncher: () => { throw Error('fixture'); }}, 'launcher_unavailable'],
    'command line': [{resolveLauncher: () => 'C:\\' + 'x'.repeat(32000)}, 'command_line_too_long'],
    'spawn throws': [{spawn: () => { throw Error('fixture'); }}, 'execution_failed'],
    'after the start': [{afterSpawn: () => { throw Error('fixture'); }}, 'execution_failed'],
    'snapshot': [{}, 'execution_failed', (t, w) => {
      const readdir = fs.readdir;
      t.mock.method(fs, 'readdir', (name, ...args) => name === path.join(w.f.cwd, '.git', 'hooks') ? Promise.reject(Object.assign(Error('fixture'), {code: 'EACCES'})) : readdir(name, ...args));
    }],
    // Not a folder in the place of the file: Windows opens one without an error.
    'events file': [{}, 'execution_failed', (t, w) => {
      const openSync = fsSync.openSync, file = path.join(w.directory(0), 'events.jsonl');
      let failed = 0;
      t.mock.method(fsSync, 'openSync', (name, ...args) => {
        if (name !== file) return openSync(name, ...args);
        failed += 1;
        throw Object.assign(Error('fixture'), {code: 'EACCES'});
      });
      return () => assert.equal(failed, 1, 'the open of events.jsonl must fail once');
    }],
  };
  for (const [name, [options, code, arrange]] of Object.entries(cases)) {
    await t.test(name, async t => {
      const w = await windowsClaudeWriter(t);
      assert.equal((await w.start()).decision, 'allow');
      const arranged = await arrange?.(t, w);
      const record = await w.supervise(options);
      arranged?.();
      assert.deepEqual([record.state, record.reasons], ['failed', [code]]);
      assert.deepEqual(record.commandTool, {codexHomeRemoved: true, cliTempRemoved: true});
      assert.equal(await exists(path.join(w.directory(0), 'bridge-shell.policy.json')), true);
      for (const folder of TOOL_FOLDERS) assert.equal(await exists(path.join(w.directory(0), folder)), false, folder);
      assert.equal((await w.lease()).state, 'failed');
    });
  }
});

test('the supervisor starts no CLI when the command tool cannot be prepared', async t => {
  const cases = {
    'unresolved home': ['permission_scope_unverified', {env: {GEMINI_CLI_HOME: '/elsewhere'}}],
    ...Object.fromEntries(TOOL_FOLDERS.map(folder => [`existing ${folder}`, ['execution_failed', {}, w => fs.mkdir(path.join(w.directory(0), folder))]])),
    'no Codex': ['sandbox_cli_required', {}, async w => { for (const name of await fs.readdir(w.f.binDir)) if (/^codex(\.|$)/.test(name)) await fs.rm(path.join(w.f.binDir, name)); }],
  };
  for (const [name, [code, options, arrange]] of Object.entries(cases)) {
    await t.test(name, async t => {
      const w = await windowsClaudeWriter(t, options);
      assert.equal((await w.start()).decision, 'allow');
      await arrange?.(w);
      // Only the fixture folder: a real Codex may sit next to Node.
      if (name === 'no Codex') w.f.env = {...w.f.env, [Object.keys(w.f.env).find(key => key.toUpperCase() === 'PATH')]: w.f.binDir};
      const record = await w.supervise();
      assert.deepEqual([record.state, record.reasons, record.spawned], ['failed', [code], false]);
      assert.deepEqual(w.spawned, []);
      assert.equal(Object.hasOwn(record, 'commandTool'), false);
      assert.equal(record.toolAccess.scratch.removed, true);
      const left = await fs.readdir(w.directory(0));
      assert.ok(!left.some(file => file.startsWith('bridge-shell.')), left.join());
      for (const folder of TOOL_FOLDERS) assert.equal(left.includes(folder), name === `existing ${folder}`, 'a folder of someone else stays');
    });
  }
});

test('a win32 Claude read role gets no command tool', async t => {
  const w = await windowsClaudeWriter(t, {role: 'arc_scouter'});
  assert.equal((await w.start()).decision, 'allow');
  const record = await w.supervise();
  assert.equal(Object.hasOwn(record, 'commandTool'), false);
  assert.ok(!w.spawned[0].files.some(file => /^bridge-shell|^codex-home$|^cli-temp$/.test(file)));
  assert.equal(Object.hasOwn(w.spawned[0].env, 'ENABLE_TOOL_SEARCH'), false);
  assert.ok(w.spawned[0].args.includes('--safe-mode'));
});
