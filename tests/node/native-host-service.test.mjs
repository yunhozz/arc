import fsSync, {openSync, fstatSync} from 'node:fs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {executeWorkflowRequest} from '../../lib/runtime/command.mjs';
import {hostDirFor} from '../../lib/runtime/host-service.mjs';
import {createLease, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {prepareRoleDispatch} from '../../lib/runtime/role-routing.mjs';
import {processStartTime} from '../../lib/runtime/role-supervisor.mjs';
import {NATIVE_CLIENT_CONDITION, NATIVE_HOST_SERVICE_ACCESS, nativeScratchFor} from '../../lib/runtime/tool-access.mjs';
import {ORIGINAL_PATH, psAvailable, withPath} from './fixtures/ps-stub.mjs';
import {createRoutingFixture, mkdirOwned, writeOwned} from './role-fixtures.mjs';

const service = 'browser-playwright-chromium';
const endpoint = {wsEndpoint: 'ws://127.0.0.1:1234/test', version: '159.0.8154.6'};
const client = {packageJson: '/test/playwright/package.json', name: 'playwright'};
const updatedAt = '2026-01-01T00:00:00.000Z';
const startTime = 'Thu Jan 1 00:00:00 2026';
const evidence = {copied: 1, skipped: [], truncated: false};
const keys = ['workflowId', 'decision', 'hostPlatform', 'executionEnvironment', 'dispatchId',
  'hostServices', 'servicesFile', 'scratch', 'evidenceDir', 'artifactDir', 'maxLifetimeMs', 'toolAccess', 'reasons'];
const REAL_PS_SKIP = 'real ps unavailable (sandbox/PATH)';
const REAL_GROUP_SKIP = process.platform === 'win32'
  ? 'POSIX-only: a detached process group and kill(-pid); win32 never starts host services (D13, J47)'
  : psAvailable() ? false : REAL_PS_SKIP;

async function nativeExport(name) {
  const api = await import('../../lib/runtime/native-host-service.mjs').catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url?.endsWith('/lib/runtime/native-host-service.mjs')) return {};
    throw error;
  });
  assert.equal(typeof api[name], 'function', name);
  return api[name];
}

async function setup(t, options) {
  const fixture = await createRoutingFixture(t, options);
  t.mock.method(os, 'homedir', () => fixture.userHome);
  return {...fixture, anchorHome: path.dirname(fixture.activePath)};
}

function paths(anchorHome, dispatchId) {
  const artifactDir = path.join(anchorHome, 'arc-role-dispatch-native', dispatchId);
  const scratch = nativeScratchFor(dispatchId);
  return {artifactDir, scratch, hostDir: hostDirFor(dispatchId), record: path.join(artifactDir, 'record.json'),
    servicesFile: path.join(scratch, 'services.json'), evidenceDir: path.join(scratch, 'evidence')};
}

async function seed(t, f, overrides = {}) {
  const dispatchId = randomUUID();
  const {scratch, hostDir} = paths(f.anchorHome, dispatchId);
  t.after(async () => {
    await fs.rm(scratch, {recursive: true, force: true});
    await fs.rm(hostDir, {recursive: true, force: true});
  });
  return createLease(f.anchorHome, {
    version: 4, dispatchId, workflowId: 'wf-1', taskId: 'test', requestId: 'test',
    role: 'arc_tester', route: 'native', targetPlatform: 'claude', hostPlatform: 'claude',
    executionEnvironment: 'claude-cli', revision: f.revision, profileHash: null, argsDigest: null,
    state: 'reserved', supervisor: null, child: null, sessionId: null, timeoutMinutes: 30,
    claims: null, reasons: [], allowedPaths: [], resultPath: null, segment: 0, nativeAgentId: null,
    createdAt: updatedAt, updatedAt, toolAccess: NATIVE_HOST_SERVICE_ACCESS, gate: {kind: 'tester', mode: 'task'},
    ...overrides,
  });
}

const request = dispatchId => ({hostPlatform: 'claude', executionEnvironment: 'claude-cli', dispatchId});
async function command(f, input, {workflowId = 'wf-1', env = f.env} = {}) {
  const {exitCode: code, result: json} = await executeWorkflowRequest(
    {command: 'start-host-service', cwd: f.cwd, workflowId: workflowId ?? undefined, input}, {env},
  );
  return {code, json};
}

function assertShape(json, userHome, extra = []) {
  assert.deepEqual(Object.keys(json).sort(), [...keys, ...extra].sort());
  if (json.decision === 'allow') return;
  assert.deepEqual(json.hostServices, []);
  for (const key of ['servicesFile', 'scratch', 'evidenceDir', 'artifactDir', 'maxLifetimeMs']) assert.equal(json[key], null);
  assert.deepEqual(json.toolAccess.conditions, []);
  assert.ok(json.reasons.length);
  assert.ok(!JSON.stringify(json).includes(userHome));
}

const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const absent = file => assert.rejects(fs.lstat(file), {code: 'ENOENT'});
const mode = async file => (await fs.stat(file)).mode & 0o777;

function successfulIO(onStart = () => {}) {
  return {
    preflight: async () => null,
    processStartTime: () => startTime,
    async start(options) {
      onStart(options);
      options.onSpawn(12345);
      return {id: service, started: true, endpoint, client, stop: async () => 'ok'};
    },
  };
}

async function start(f, lease, io = successfulIO(), context = f.context()) {
  const run = await nativeExport('startNativeHostServices');
  return run({context, dispatchId: lease.dispatchId, now: Date.parse(updatedAt) + 1000, io});
}

test('stop runs reap, collect, remove, record.json in order', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, record, scratch, servicesFile} = paths(f.anchorHome, lease.dispatchId);
  await mkdirOwned(artifactDir, {recursive: true, mode: 0o700});
  await mkdirOwned(scratch, {mode: 0o700});
  await writeOwned(servicesFile, JSON.stringify({[service]: {...endpoint, client}}), 0o600);
  const order = [];
  const writeFile = fs.writeFile;
  t.mock.method(fs, 'writeFile', async (file, bytes, options) => {
    if (file === record) {
      assert.equal(options.flag, 'wx');
      order.push('record.json');
    }
    return writeFile(file, bytes, options);
  });
  const result = await stop(f.anchorHome, lease, {io: {async reap(options) {
    assert.equal(options.artifactDir, artifactDir);
    assert.equal(options.scratch, scratch);
    assert.equal(options.scratchParent, null);
    order.push('reap');
    await absent(record);
    order.push('collect');
    assert.deepEqual(await readJson(servicesFile), {[service]: {...endpoint, client}});
    order.push('remove');
    await fs.rm(scratch, {recursive: true});
    return {cleanup: 'ok', evidence};
  }}});
  assert.deepEqual(order, ['reap', 'collect', 'remove', 'record.json']);
  assert.deepEqual(result, {hostServices: [{id: service, started: true, cleanup: 'ok'}], evidence, artifactDir});
  assert.deepEqual(await readJson(record), {...result, hostServices: [{...result.hostServices[0], endpoint}]});
  if (process.platform !== 'win32') assert.equal(await mode(record), 0o600);
});

test('stop returns null without a record directory or with record.json', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, record} = paths(f.anchorHome, lease.dispatchId);
  const options = {io: {reap: () => assert.fail('unexpected recovery')}};
  assert.equal(await stop(f.anchorHome, lease, options), null);
  await mkdirOwned(artifactDir, {recursive: true, mode: 0o700});
  await writeOwned(record, '{}', 0o600);
  assert.equal(await stop(f.anchorHome, lease, options), null);
  assert.deepEqual(await readJson(record), {});
});

test('stop warning still writes record.json with hostServiceRecovery', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, record} = paths(f.anchorHome, lease.dispatchId);
  await mkdirOwned(artifactDir, {recursive: true, mode: 0o700});
  const result = await stop(f.anchorHome, lease, {io: {reap: async () => ({cleanup: 'warning', evidence: null})}});
  assert.equal(result.hostServiceRecovery, 'warning');
  assert.equal(result.hostServices[0].cleanup, 'warning');
  assert.deepEqual(await readJson(record), {...result, hostServices: [{...result.hostServices[0], endpoint: null}]});
});

async function registerBrowserProcess(t, f, lease) {
  const {artifactDir, scratch, hostDir, evidenceDir} = paths(f.anchorHome, lease.dispatchId);
  const child = spawn('/bin/sleep', ['15'], {detached: true, stdio: 'ignore'});
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  });
  await once(child, 'spawn');
  try { process.kill(-child.pid, 0); } catch (error) {
    if (error.code === 'EPERM') return null;
    throw error;
  }
  await mkdirOwned(artifactDir, {recursive: true, mode: 0o700});
  await mkdirOwned(scratch, {mode: 0o700});
  await mkdirOwned(hostDir, {mode: 0o700});
  await mkdirOwned(evidenceDir, {mode: 0o700});
  await writeOwned(path.join(evidenceDir, 'test.txt'), 'evidence');
  const identity = async dir => {
    const {dev, ino} = await fs.stat(dir);
    return {dev, ino};
  };
  await withPath(ORIGINAL_PATH, async () => {
    const time = processStartTime(child.pid);
    assert.ok(time);
    await writeOwned(path.join(artifactDir, 'host-services.json'), JSON.stringify({
      version: 1, dispatchId: lease.dispatchId, segment: 0, hostDir: await identity(hostDir),
      scratch: await identity(scratch), services: [{id: service, pid: child.pid, pgid: child.pid, startTime: time}],
      pending: null,
    }), 0o600);
  });
  return {pid: child.pid, exited};
}

test('stop reaps a real detached group', {skip: REAL_GROUP_SKIP}, async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const browser = await registerBrowserProcess(t, f, lease);
  if (!browser) return t.skip('real process group signal unavailable (sandbox): EPERM');
  const {scratch, hostDir} = paths(f.anchorHome, lease.dispatchId);
  await withPath(ORIGINAL_PATH, async () => {
    const result = await stop(f.anchorHome, lease, {graceMs: 0});
    assert.equal(result.hostServices[0].cleanup, 'ok');
    assert.equal(result.evidence.copied, 1);
    await browser.exited;
    await absent(scratch);
    await absent(hostDir);
  });
});

test('start-host-service accepts exactly hostPlatform, executionEnvironment and dispatchId', async t => {
  const f = await setup(t);
  for (const key of Object.keys(request('missing'))) {
    const input = request('missing');
    delete input[key];
    const {code, json} = await command(f, input);
    assert.equal(code, 2);
    assertShape(json, f.userHome, ['invalidFields']);
    assert.deepEqual(json.invalidFields, [{field: key, problem: 'missing', expected: 'required key'}]);
  }
  const extra = await command(f, {...request('missing'), extra: true});
  assert.equal(extra.code, 2);
  assertShape(extra.json, f.userHome, ['invalidFields']);
  assert.equal(extra.json.invalidFields[0].problem, 'not_allowed');
});

test('start-host-service denies every precondition failure', async t => {
  const f = await setup(t);
  const otherWorkflow = await seed(t, f, {workflowId: 'wf-other'});
  const otherHost = await seed(t, f, {hostPlatform: 'codex', targetPlatform: 'codex', executionEnvironment: 'codex-cli'});
  const bridge = await seed(t, f, {route: 'bridge', targetPlatform: 'codex'});
  const noService = await seed(t, f, {toolAccess: null});
  const existing = await seed(t, f);
  await mkdirOwned(paths(f.anchorHome, existing.dispatchId).artifactDir, {recursive: true, mode: 0o700});
  const invalidState = 'native dispatch with requested host services and no started services';
  const notMatched = 'dispatch of this workflow and host';
  for (const [id, problem, expected] of [
    ['../invalid', 'invalid_value', 'dispatch ID'], ['missing', 'not_matched', notMatched],
    [otherWorkflow.dispatchId, 'not_matched', notMatched], [otherHost.dispatchId, 'not_matched', notMatched],
    [bridge.dispatchId, 'invalid_state', invalidState], [noService.dispatchId, 'invalid_state', invalidState],
    [existing.dispatchId, 'invalid_state', invalidState],
  ]) {
    const {code, json} = await command(f, request(id));
    assert.equal(code, 2);
    assertShape(json, f.userHome, ['invalidFields']);
    assert.deepEqual(json.invalidFields, [{field: 'dispatchId', problem, expected}]);
  }
});

test('start-host-service denies a terminal or already started dispatch', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; the test needs a first start to succeed"}, async t => {
  const f = await setup(t);
  const active = await seed(t, f);
  assert.equal((await start(f, active)).decision, 'allow');
  const terminal = await seed(t, f, {state: 'cancelled'});
  for (const lease of [active, terminal]) {
    const {code, json} = await command(f, request(lease.dispatchId));
    assert.equal(code, 2);
    assert.equal(json.invalidFields[0].problem, 'invalid_state');
  }
});

test('start-host-service allow writes the native record, scratch, evidence and services.json', {skip: process.platform === 'win32' && 'POSIX browser start and mode bits'}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {state: 'running'});
  const {artifactDir, scratch, hostDir, servicesFile, evidenceDir} = paths(f.anchorHome, lease.dispatchId);
  const result = await start(f, lease, successfulIO(({persist}) => assert.deepEqual(persist, {maxLifetimeMs: 1800000})));
  assert.equal(result.decision, 'allow');
  assertShape(result, f.userHome);
  assert.deepEqual(result.hostServices, [{id: service, endpoint, client}]);
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.toolAccess.unavailable, []);
  assert.ok(result.toolAccess.conditions.some(entry => entry.condition === NATIVE_CLIENT_CONDITION));
  assert.deepEqual({artifactDir: result.artifactDir, scratch: result.scratch,
    servicesFile: result.servicesFile, evidenceDir: result.evidenceDir, maxLifetimeMs: result.maxLifetimeMs},
  {artifactDir, scratch, servicesFile, evidenceDir, maxLifetimeMs: 1800000});
  assert.deepEqual(await readJson(servicesFile), {[service]: {...endpoint, client}});
  const snapshot = await readJson(path.join(artifactDir, 'host-services.json'));
  assert.equal(snapshot.pending, null);
  assert.deepEqual(snapshot.services, [{id: service, pid: 12345, pgid: 12345, startTime}]);
  if (process.platform !== 'win32') for (const dir of [artifactDir, scratch, hostDir, evidenceDir]) assert.equal(await mode(dir), 0o700);
  if (process.platform !== 'win32') assert.equal(await mode(servicesFile), 0o600);
  const saved = await readLease(f.anchorHome, lease.dispatchId);
  assert.deepEqual(saved, {...lease, updatedAt: '2026-01-01T00:00:01.000Z'});
});

test('native host service receives the command environment for preflight and start', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; it asserts the env passed to a started service"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const env = {...f.env, PATH: '/arc-fixture/bin'};
  const io = successfulIO();
  const preflight = t.mock.method(io, 'preflight');
  const startService = t.mock.method(io, 'start');
  const result = await start(f, lease, io, f.context({env}));
  assert.equal(result.decision, 'allow');
  assert.equal(preflight.mock.calls[0].arguments[0].env, env);
  assert.equal(startService.mock.calls[0].arguments[0].env, env);
});

const preflightHold = {reason: 'permission_scope_unverified', unavailable: [{mechanism: `service.${service}`, problem: 'browser_missing'}]};

test('start-host-service preflight hold lists unavailable without paths', async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const result = await start(f, lease, {preflight: async () => preflightHold});
  assert.equal(result.decision, 'hold');
  assertShape(result, f.userHome);
  assert.deepEqual(result.toolAccess.unavailable, preflightHold.unavailable);
  assert.equal(result.reasons[0].code, preflightHold.reason);
  await absent(paths(f.anchorHome, lease.dispatchId).artifactDir);
});

test('hold before the record directory allows a later call', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; the later call must start a service"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  assert.equal((await start(f, lease, {preflight: async () => preflightHold})).decision, 'hold');
  assert.equal((await start(f, lease)).decision, 'allow');
});

test('start-host-service holds when scratch overlaps a protected path', async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, scratch} = paths(f.anchorHome, lease.dispatchId);
  const result = await start(f, lease, successfulIO(() => assert.fail('unexpected start')), f.context({cwd: scratch}));
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasons[0].code, 'permission_scope_unverified');
  assert.deepEqual(result.toolAccess.unavailable, []);
  await absent(artifactDir);
});

test('start-host-service can retry a record directory creation failure', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; the retry must start a service (and the failure is injected by mocking fs.mkdir, which win32 bypasses with mkdirPrivate)"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir} = paths(f.anchorHome, lease.dispatchId);
  const mkdir = fs.mkdir;
  const mock = t.mock.method(fs, 'mkdir', async (dir, options) => {
    if (dir === artifactDir) throw Object.assign(Error('denied'), {code: 'EACCES'});
    return mkdir(dir, options);
  });
  const first = await start(f, lease);
  assert.equal(first.decision, 'hold');
  assert.equal(first.reasons[0].code, 'host_sandbox_blocked');
  assertShape(first, f.userHome);
  await absent(artifactDir);
  mock.mock.restore();
  assert.equal((await start(f, lease)).decision, 'allow');
});

test('start-host-service reports how to close a started service after lock release fails', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; it needs a started service to report how to close"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const lock = path.join(f.anchorHome, 'arc-role-platform-routing.lock');
  const unlink = fs.unlink;
  t.mock.method(fs, 'unlink', async filename => {
    if (filename === lock) throw Object.assign(Error('denied'), {code: 'EACCES'});
    return unlink(filename);
  });

  const result = await start(f, lease);
  const shape = await nativeExport('shapeStartHostServiceResult');
  const output = shape(result);
  assert.equal(output.decision, 'hold');
  assert.equal(output.dispatchId, lease.dispatchId);
  assert.equal(output.reasons[0].code, 'activation_unverified');
  assert.match(output.reasons[0].releaseCondition, new RegExp(lease.dispatchId));
  assert.match(output.reasons[0].releaseCondition, /terminal .observe. event or .cancel./);
  assert.deepEqual(output.residualPaths, [lock]);
  assertShape({...output, residualPaths: []}, f.userHome, ['residualPaths']);
  assert.ok(!JSON.stringify(output).includes(endpoint.version));
  assert.equal((await readJson(paths(f.anchorHome, lease.dispatchId).servicesFile))[service].wsEndpoint, endpoint.wsEndpoint);
});

test('start failure before the snapshot removes created directories', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; it pre-creates the POSIX host directory"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, hostDir, scratch, record} = paths(f.anchorHome, lease.dispatchId);
  await mkdirOwned(hostDir, {mode: 0o700});
  await fs.writeFile(path.join(hostDir, 'sentinel'), 'existing');
  const result = await start(f, lease);
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasons[0].code, 'execution_failed');
  assert.equal(result.cleanup, 'ok');
  assertShape(result, f.userHome, ['cleanup']);
  await absent(scratch);
  assert.equal(await fs.readFile(path.join(hostDir, 'sentinel'), 'utf8'), 'existing');
  assert.deepEqual(await readJson(record), {hostServices: [], evidence: null, artifactDir});
  assert.equal((await command(f, request(lease.dispatchId))).code, 2);
});

test('start failure after spawn stops through stopNativeHostServices', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; it needs a spawn after the snapshot"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, record} = paths(f.anchorHome, lease.dispatchId);
  const result = await start(f, lease, {...successfulIO(), async start({onSpawn}) {
    onSpawn(12345);
    throw Error('endpoint unavailable');
  }, async reap(options) {
    assert.equal(options.artifactDir, artifactDir);
    const snapshot = await readJson(path.join(artifactDir, 'host-services.json'));
    assert.deepEqual(snapshot.services, [{id: service, pid: 12345, pgid: 12345, startTime}]);
    await absent(record);
    return {cleanup: 'ok', evidence};
  }});
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasons[0].code, 'execution_failed');
  assert.equal(result.cleanup, 'ok');
  const saved = await readJson(record);
  assert.deepEqual(saved.evidence, evidence);
  assert.equal(saved.hostServices[0].cleanup, 'ok');
});

test('start removes native pending directories only after the failed spawn group is gone', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; it needs a spawn and a process group"}, async t => {
  for (const [status, cleanup] of [['ESRCH', 'ok'], ['EPERM', 'warning']]) {
    await t.test(status, async t => {
      const f = await setup(t);
      const lease = await seed(t, f);
      const {artifactDir, record, scratch, hostDir} = paths(f.anchorHome, lease.dispatchId);
      const kill = process.kill;
      t.mock.method(process, 'kill', (pid, signal) => {
        if (pid !== -12345 || signal !== 0) return kill(pid, signal);
        throw Object.assign(Error('process group probe'), {code: status});
      });

      const result = await start(f, lease, {...successfulIO(), processStartTime: () => null,
        async start({onSpawn}) { onSpawn(12345); },
      });

      const snapshot = await readJson(path.join(artifactDir, 'host-services.json'));
      assert.equal(snapshot.pending, service);
      assert.deepEqual(snapshot.services, []);
      assert.equal(result.reasons[0].code, 'execution_failed');
      assert.equal(result.cleanup, cleanup);
      assert.equal((await readJson(record)).hostServices[0].cleanup, cleanup);
      if (status === 'ESRCH') {
        await absent(scratch);
        await absent(hostDir);
      } else {
        assert.ok((await fs.stat(scratch)).isDirectory());
        assert.ok((await fs.stat(hostDir)).isDirectory());
      }
    });
  }
});

test('start-host-service holds before spawning with an out-of-range lifetime', async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {timeoutMinutes: 35792});
  const result = await start(f, lease, successfulIO(() => assert.fail('unexpected start')));
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasons[0].code, 'execution_failed');
  assertShape(result, f.userHome, ['cleanup']);
});

test('start-host-service reports host_sandbox_blocked when the anchor home is not writable',
  {skip: process.platform === 'win32' ? 'POSIX mode bits' : process.getuid?.() === 0}, async t => {
    const f = await setup(t);
    const lease = await seed(t, f);
    await fs.chmod(f.anchorHome, 0o500);
    try {
      const {code, json} = await command(f, request(lease.dispatchId));
      assert.equal(code, 3);
      assert.equal(json.reasons[0].code, 'host_sandbox_blocked');
      assertShape(json, f.userHome);
    } finally {
      await fs.chmod(f.anchorHome, 0o700);
    }
  });

test('start-host-service output keys are exact for every decision', {skip: process.platform === 'win32' && "native host services cannot start on win32 (D13): hostDirFor yields a POSIX /private/tmp path and the chromium service is held, so this start path is unreachable; one of the decisions is an allowed start"}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const input = request(lease.dispatchId);
  const child = await command(f, input, {env: {...f.env, ARC_BRIDGE_CHILD: '1'}});
  const options = await command(f, input, {workflowId: null});
  const {exitCode: exceptionCode, result: exception} = await executeWorkflowRequest(
    {command: 'start-host-service', cwd: f.cwd, workflowId: 'wf-1', input},
    {get env() { throw Error(f.userHome); }},
  );
  assert.equal(child.code, 2);
  assert.equal(options.code, 2);
  assertShape(child.json, f.userHome);
  assertShape(options.json, f.userHome, ['invalidFields']);
  assert.equal(exceptionCode, 1);
  assertShape(exception, f.userHome);
  const denied = await command(f, request('../invalid'));
  assert.equal(denied.code, 2);
  assertShape(denied.json, f.userHome, ['invalidFields']);
  const held = await start(f, lease, {preflight: async () => preflightHold});
  assert.equal(held.decision, 'hold');
  assertShape(held, f.userHome);
  const allowed = await start(f, lease);
  assert.equal(allowed.decision, 'allow');
  assertShape(allowed, f.userHome);
});

const webEvidence = {version: 1, materials: {
  'ui-ux-pro-max': {status: 'used', checks: [{item: 'Keyboard focus', verdict: 'proven', evidence: 'focus.png'}]},
  'agent-browser': {status: 'used', views: [
    {target: '/settings', viewport: '1280x800', verdict: 'unmet', evidence: 'settings.png'},
  ]},
}};
const webUi = {surfaces: ['web'], evidence: null};
const missingEvidence = {field: 'uiEvidence', problem: 'missing', expected: 'required with event completed for a UI dispatch'};

function observeNative(f, lease, input) {
  return executeWorkflowRequest({
    command: 'observe', cwd: f.cwd, workflowId: lease.workflowId, input: {...request(lease.dispatchId), ...input},
  }, {env: f.env});
}

function assertObservationDenied(response, problems) {
  assert.equal(response.exitCode, 2);
  assert.equal(response.result.decision, 'deny');
  assert.equal(response.result.reasons[0].code, 'invalid_request');
  assert.deepEqual(response.result.invalidFields, problems);
}

test('a UI dispatch without evidence stays running and keeps its browser', {skip: REAL_GROUP_SKIP}, async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {version: 5, state: 'running', ui: webUi});
  const browser = await registerBrowserProcess(t, f, lease);
  if (!browser) return t.skip('real process group signal unavailable (sandbox): EPERM');
  const {record} = paths(f.anchorHome, lease.dispatchId);
  await withPath(ORIGINAL_PATH, async () => {
    assertObservationDenied(await observeNative(f, lease, {event: 'completed'}), [missingEvidence]);
    assert.deepEqual(await readLease(f.anchorHome, lease.dispatchId), lease);
    await absent(record);
    assert.doesNotThrow(() => process.kill(browser.pid, 0));

    const allowed = await observeNative(f, lease, {event: 'completed', uiEvidence: webEvidence});
    assert.equal(allowed.exitCode, 0);
    assert.equal(allowed.result.routeStatus, 'completed');
    assert.deepEqual(allowed.result.ui, {surfaces: ['web'], evidenceRecorded: true});
    const stored = await readLease(f.anchorHome, lease.dispatchId);
    assert.equal(stored.state, 'completed');
    assert.deepEqual(stored.ui, {surfaces: ['web'], evidence: webEvidence});
    await browser.exited;
    assert.throws(() => process.kill(browser.pid, 0), {code: 'ESRCH'});
  });
});

test('native UI completion stores valid evidence with the terminal state', async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {version: 5, state: 'running', ui: webUi});
  const observed = await observeNative(f, lease, {event: 'completed', uiEvidence: webEvidence});
  assert.equal(observed.exitCode, 0);
  assert.equal(observed.result.routeStatus, 'completed');
  assert.deepEqual(observed.result.ui, {surfaces: ['web'], evidenceRecorded: true});
  const stored = await readLease(f.anchorHome, lease.dispatchId);
  assert.equal(stored.state, 'completed');
  assert.deepEqual(stored.ui, {surfaces: ['web'], evidence: webEvidence});
});

test('native UI completion treats absent and null evidence as missing', async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {version: 5, state: 'running', ui: webUi});
  for (const input of [{}, {uiEvidence: null}]) {
    assertObservationDenied(await observeNative(f, lease, {event: 'completed', ...input}), [missingEvidence]);
    assert.deepEqual(await readLease(f.anchorHome, lease.dispatchId), lease);
  }
});

for (const event of ['failed', 'cancelled']) {
  test(`${event} needs no evidence and frees the slot`, async t => {
    const f = await setup(t, {limits: {total: 100, concurrent: 1}});
    const lease = await seed(t, f, {version: 5, state: 'running', ui: webUi});
    await f.cli('claude', {version: '2.1.322 (Claude Code)'});
    const prepare = () => prepareRoleDispatch({
      context: f.context(), expectedRevision: f.revision,
      assignment: {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', taskId: 'next', requestId: 'next'},
    });
    assert.equal((await prepare()).reasons[0].code, 'capacity_exhausted');
    const observed = await observeNative(f, lease, {event});
    assert.equal(observed.result.routeStatus, event);
    assert.deepEqual(observed.result.ui, {surfaces: ['web'], evidenceRecorded: false});
    assert.equal((await readLease(f.anchorHome, lease.dispatchId)).ui.evidence, null);
    assert.equal((await prepare()).decision, 'allow');
  });
}

for (const [kind, overrides, event, expected] of [
  ['another event', {version: 5, ui: webUi}, 'failed', 'only with event completed'],
  ['a non-UI dispatch', {version: 5, ui: {surfaces: ['none'], evidence: null}}, 'failed', 'UI dispatches only'],
  ['version 4', {}, 'completed', 'UI dispatches only'],
  ['a bridge dispatch', {version: 5, ui: webUi, route: 'bridge', targetPlatform: 'codex', toolAccess: null}, 'completed', 'native dispatches only'],
]) {
  test(`observe rejects evidence for ${kind}`, async t => {
    const f = await setup(t);
    const lease = await seed(t, f, {state: 'running', ...overrides});
    const problems = [{field: 'uiEvidence', problem: 'not_allowed', expected}];
    if (lease.route === 'bridge') problems.unshift({field: 'event', problem: 'not_allowed', expected: 'native dispatches only'});
    assertObservationDenied(await observeNative(f, lease, {event, uiEvidence: webEvidence}), problems);
    assert.deepEqual(await readLease(f.anchorHome, lease.dispatchId), lease);
  });
}

test('invalid evidence reports the nested field and changes nothing', async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {version: 5, state: 'running', ui: webUi});
  const uiEvidence = structuredClone(webEvidence);
  uiEvidence.materials['agent-browser'].views[0].viewport = 'wide';
  const field = 'uiEvidence.materials.agent-browser.views[0].viewport';
  assertObservationDenied(await observeNative(f, lease, {event: 'completed', uiEvidence}), [
    {field, problem: 'invalid_value', expected: 'widthxheight, each 2 to 5 digits without a leading zero'},
  ]);
  assert.deepEqual(await readLease(f.anchorHome, lease.dispatchId), lease);
});

test('native completion for lease versions 1 to 4 omits ui', async t => {
  const f = await setup(t);
  const base = await seed(t, f, {state: 'running'});
  for (const version of [1, 2, 3, 4]) {
    const {targetPlatform, toolAccess, gate, ...common} = base;
    const lease = await createLease(f.anchorHome, {
      ...common, version, dispatchId: randomUUID(),
      ...(version >= 2 ? {targetPlatform} : {}),
      ...(version >= 3 ? {toolAccess} : {}),
      ...(version >= 4 ? {gate} : {}),
    });
    const observed = await observeNative(f, lease, {event: 'completed'});
    assert.equal(observed.exitCode, 0);
    assert.equal(observed.result.routeStatus, 'completed');
    assert.equal(Object.hasOwn(observed.result, 'ui'), false);
    const stored = await readLease(f.anchorHome, lease.dispatchId);
    assert.equal(stored.version, version);
    assert.equal(stored.state, 'completed');
    assert.equal(Object.hasOwn(stored, 'ui'), false);
  }
});

test('win32 native stop rejects a record directory owned by another SID', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-native-owner-'));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const sentinel = path.join(home, 'fd');
  await fs.writeFile(sentinel, '');
  const rootStat = await fs.stat(home);
  t.mock.method(fs, 'lstat', async filename => {
    if (path.basename(filename) === 'arc-role-dispatch-native') return rootStat;
    throw Object.assign(Error('missing'), {code: 'ENOENT'});
  });
  let checked;
  const native = {
    openRoot() { return openSync(sentinel, 'r'); },
    ownerIsCurrentUser(fd) { checked = fd; fstatSync(fd); return false; },
  };
  const result = await stop('C:/arc-test', {dispatchId: 'dispatch'}, {io: {platform: 'win32', native}});
  assert.equal(result?.hostServiceRecovery, 'warning');
  assert.throws(() => fstatSync(checked), {code: 'EBADF'});
});

test('Windows service files and recovery snapshots are created with the current TokenUser',
  {skip: process.platform !== 'win32' && 'requires Windows security descriptors'}, async t => {
    const {isOwnedByCurrentUser, mkdirPrivate, openNoFollow} = await import('../../lib/runtime/host-native.mjs');
    const {writeHostServicesSnapshot, writeServicesFile} = await import('../../lib/runtime/role-supervisor.mjs');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-native-services-'));
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const directory = path.join(root, 'private');
    await mkdirPrivate(directory);
    await writeServicesFile(directory, [{id: service, endpoint}]);
    writeHostServicesSnapshot(directory, {version: 1});
    for (const [name, contents] of [['services.json', {[service]: endpoint}], ['host-services.json', {version: 1}]]) {
      const file = await openNoFollow(path.join(directory, name), 0);
      try {
        assert.equal(isOwnedByCurrentUser(file.fd), true, name);
        assert.deepEqual(JSON.parse(await file.readFile('utf8')), contents);
      } finally { await file.close(); }
    }
  });

test('a failed snapshot replacement keeps its error when the temporary file cannot be removed', async t => {
  const {writeHostServicesSnapshot} = await import('../../lib/runtime/role-supervisor.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-native-replace-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  // A directory in the way makes the replacement fail.
  await fs.mkdir(path.join(root, 'host-services.json'));
  const unlink = t.mock.method(fsSync, 'unlinkSync', () => {
    throw Object.assign(Error('cleanup denied'), {code: 'EACCES'});
  });
  // win32 replaces through the native rename, whose error carries no syscall.
  assert.throws(() => writeHostServicesSnapshot(root, {version: 1}), error => error.message !== 'cleanup denied' &&
    (process.platform === 'win32' ? error.message === 'Rename Windows component' : error.syscall === 'rename'));
  assert.equal(unlink.mock.callCount(), 1);
});

test('win32 service recovery rejects a foreign owner on the open snapshot fd', async t => {
  const {reapHostServicesAt} = await import('../../lib/runtime/role-supervisor.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-native-snapshot-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const file = path.join(root, 'snapshot.json');
  await fs.writeFile(file, '{}');
  let checked;
  const native = {
    openNoFollowFd(filename) {
      assert.equal(path.basename(filename), 'host-services.json');
      return openSync(file, 'r');
    },
    ownerIsCurrentUser(fd) { checked = fd; fstatSync(fd); return false; },
  };
  assert.deepEqual(await reapHostServicesAt({
    artifactDir: 'C:/arc-test', lease: {dispatchId: 'dispatch', toolAccess: {services: [service]}},
    scratch: 'C:/scratch', anchorHome: 'C:/arc-home',
  }, {platform: 'win32', native}), {cleanup: 'warning', evidence: null});
  assert.ok(Number.isInteger(checked), 'the open snapshot fd must be checked');
  assert.throws(() => fstatSync(checked), {code: 'EBADF'});
});

const unverifiedTemp = {tmpdir: () => '\\\\srv\\share\\Temp', realpath: x => x, owned: () => true};

async function winStopFixture(t, present) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-native-temp-'));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const dirStat = await fs.stat(home);
  const lstat = fs.lstat;
  t.mock.method(fs, 'lstat', async filename => {
    if (!String(filename).startsWith('C:')) return lstat(filename);
    if (present(String(filename))) return dirStat;
    throw Object.assign(Error('missing'), {code: 'ENOENT'});
  });
  const opened = [];
  const native = {
    openRoot() { const fd = openSync(home, 'r'); opened.push(fd); return fd; },
    ownerIsCurrentUser: () => true,
  };
  return {native, opened};
}

for (const [name, present] of [['no record root', () => false], ['finished record', () => true]]) {
  test(`T6-native-stop-without-temp: ${name} returns null even when Temp is unverified`, async t => {
    const stop = await nativeExport('stopNativeHostServices');
    const {native} = await winStopFixture(t, present);
    const result = await stop('C:/arc-test', {dispatchId: 'dispatch'}, {io: {platform: 'win32', native, temp: unverifiedTemp}});
    assert.equal(result, null);
  });
}

test('T6-native-stop-without-temp: a pending record with unverified Temp returns the cleanup warning', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const {native} = await winStopFixture(t, file => !file.endsWith('record.json'));
  const result = await stop('C:/arc-test', {dispatchId: 'dispatch'}, {io: {platform: 'win32', native, temp: unverifiedTemp}});
  assert.equal(result?.hostServiceRecovery, 'warning');
  assert.equal(result?.hostServices?.[0]?.cleanup, 'warning');
});

test('T6-native-stop-without-temp: real Windows native scratch is created and removed in %TEMP%',
  {skip: process.platform !== 'win32' && 'requires a real Windows %TEMP%'}, async () => {
    const {createScratch, removeScratch} = await import('../../lib/runtime/tool-access.mjs');
    const scratch = nativeScratchFor(randomUUID());
    let identity;
    try {
      identity = await createScratch({scratch, parent: null, uid: undefined});
      assert.ok(identity, `createScratch returned no identity for ${scratch}`);
    } catch (error) {
      assert.fail(`createScratch failed for ${scratch}: reasonCode=${error.reasonCode} message=${error.message}`);
    } finally {
      if (identity) assert.equal(await removeScratch(scratch, {identity}), true, `removeScratch failed for ${scratch}`);
    }
  });

test('T6-native-stop-without-temp: start holds with scratch_unverified before creating any record when Temp is unverified', async t => {
  const f = await setup(t);
  const lease = await seed(t, f, {state: 'running'});
  const {artifactDir} = paths(f.anchorHome, lease.dispatchId);
  const io = {...successfulIO(), platform: 'win32', temp: unverifiedTemp};
  const result = await start(f, lease, io);
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasons[0].code, 'scratch_unverified');
  await assert.rejects(fs.lstat(artifactDir), {code: 'ENOENT'});
});
