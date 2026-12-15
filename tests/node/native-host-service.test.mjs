import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {runWorkflowCommand} from '../../lib/runtime/command.mjs';
import {hostDirFor} from '../../lib/runtime/host-service.mjs';
import {createLease, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {processStartTime} from '../../lib/runtime/role-supervisor.mjs';
import {NATIVE_CLIENT_CONDITION, NATIVE_HOST_SERVICE_ACCESS, nativeScratchFor} from '../../lib/runtime/tool-access.mjs';
import {ORIGINAL_PATH, psAvailable, withPath} from './fixtures/ps-stub.mjs';
import {createRoutingFixture} from './role-fixtures.mjs';

const service = 'browser-playwright-chromium';
const endpoint = {wsEndpoint: 'ws://127.0.0.1:1234/test', version: '159.0.8154.6'};
const client = {packageJson: '/test/playwright/package.json', name: 'playwright'};
const updatedAt = '2026-01-01T00:00:00.000Z';
const startTime = 'Thu Jan 1 00:00:00 2026';
const evidence = {copied: 1, skipped: [], truncated: false};
const keys = ['workflowId', 'decision', 'hostPlatform', 'executionEnvironment', 'dispatchId',
  'hostServices', 'servicesFile', 'scratch', 'evidenceDir', 'artifactDir', 'maxLifetimeMs', 'toolAccess', 'reasons'];
const REAL_PS_SKIP = 'real ps unavailable (sandbox/PATH)';

async function nativeExport(name) {
  const api = await import('../../lib/runtime/native-host-service.mjs').catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url?.endsWith('/lib/runtime/native-host-service.mjs')) return {};
    throw error;
  });
  assert.equal(typeof api[name], 'function', name);
  return api[name];
}

async function setup(t) {
  const fixture = await createRoutingFixture(t);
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
async function command(f, input, {args = ['--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-'], ...io} = {}) {
  let output = '';
  const code = await runWorkflowCommand(['start-host-service', ...args],
    {input: JSON.stringify(input), output: {write: chunk => { output += chunk; }}, env: f.env, ...io});
  return {code, json: JSON.parse(output)};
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
  await fs.mkdir(artifactDir, {recursive: true, mode: 0o700});
  await fs.mkdir(scratch, {mode: 0o700});
  await fs.writeFile(servicesFile, JSON.stringify({[service]: {...endpoint, client}}), {mode: 0o600});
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
  assert.equal(await mode(record), 0o600);
});

test('stop returns null without a record directory or with record.json', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, record} = paths(f.anchorHome, lease.dispatchId);
  const options = {io: {reap: () => assert.fail('unexpected recovery')}};
  assert.equal(await stop(f.anchorHome, lease, options), null);
  await fs.mkdir(artifactDir, {recursive: true, mode: 0o700});
  await fs.writeFile(record, '{}', {mode: 0o600});
  assert.equal(await stop(f.anchorHome, lease, options), null);
  assert.deepEqual(await readJson(record), {});
});

test('stop warning still writes record.json with hostServiceRecovery', async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, record} = paths(f.anchorHome, lease.dispatchId);
  await fs.mkdir(artifactDir, {recursive: true, mode: 0o700});
  const result = await stop(f.anchorHome, lease, {io: {reap: async () => ({cleanup: 'warning', evidence: null})}});
  assert.equal(result.hostServiceRecovery, 'warning');
  assert.equal(result.hostServices[0].cleanup, 'warning');
  assert.deepEqual(await readJson(record), {...result, hostServices: [{...result.hostServices[0], endpoint: null}]});
});

test('stop reaps a real detached group', {skip: psAvailable() ? false : REAL_PS_SKIP}, async t => {
  const stop = await nativeExport('stopNativeHostServices');
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, scratch, hostDir, evidenceDir} = paths(f.anchorHome, lease.dispatchId);
  const child = spawn('/bin/sleep', ['15'], {detached: true, stdio: 'ignore'});
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  });
  await once(child, 'spawn');
  try { process.kill(-child.pid, 0); } catch (error) {
    if (error.code === 'EPERM') return t.skip('real process group signal unavailable (sandbox): EPERM');
    throw error;
  }
  await fs.mkdir(artifactDir, {recursive: true, mode: 0o700});
  await fs.mkdir(scratch, {mode: 0o700});
  await fs.mkdir(hostDir, {mode: 0o700});
  await fs.mkdir(evidenceDir, {mode: 0o700});
  await fs.writeFile(path.join(evidenceDir, 'test.txt'), 'evidence');
  const identity = async dir => {
    const {dev, ino} = await fs.stat(dir);
    return {dev, ino};
  };
  await withPath(ORIGINAL_PATH, async () => {
    const time = processStartTime(child.pid);
    assert.ok(time);
    await fs.writeFile(path.join(artifactDir, 'host-services.json'), JSON.stringify({
      version: 1, dispatchId: lease.dispatchId, segment: 0, hostDir: await identity(hostDir),
      scratch: await identity(scratch), services: [{id: service, pid: child.pid, pgid: child.pid, startTime: time}],
      pending: null,
    }), {mode: 0o600});
    const result = await stop(f.anchorHome, lease, {graceMs: 0});
    assert.equal(result.hostServices[0].cleanup, 'ok');
    assert.equal(result.evidence.copied, 1);
    await exited;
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
  await fs.mkdir(paths(f.anchorHome, existing.dispatchId).artifactDir, {recursive: true, mode: 0o700});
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

test('start-host-service denies a terminal or already started dispatch', async t => {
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

test('start-host-service allow writes the native record, scratch, evidence and services.json', async t => {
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
  for (const dir of [artifactDir, scratch, hostDir, evidenceDir]) assert.equal(await mode(dir), 0o700);
  assert.equal(await mode(servicesFile), 0o600);
  const saved = await readLease(f.anchorHome, lease.dispatchId);
  assert.deepEqual(saved, {...lease, updatedAt: '2026-01-01T00:00:01.000Z'});
});

test('native host service receives the command environment for preflight and start', async t => {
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

test('hold before the record directory allows a later call', async t => {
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

test('start-host-service can retry a record directory creation failure', async t => {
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

test('start-host-service reports how to close a started service after lock release fails', async t => {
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

test('start failure before the snapshot removes created directories', async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const {artifactDir, hostDir, scratch, record} = paths(f.anchorHome, lease.dispatchId);
  await fs.mkdir(hostDir, {mode: 0o700});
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

test('start failure after spawn stops through stopNativeHostServices', async t => {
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

test('start removes native pending directories only after the failed spawn group is gone', async t => {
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
  {skip: process.getuid?.() === 0}, async t => {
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

test('start-host-service output keys are exact for every decision', async t => {
  const f = await setup(t);
  const lease = await seed(t, f);
  const input = request(lease.dispatchId);
  const child = await command(f, input, {env: {...f.env, ARC_BRIDGE_CHILD: '1'}});
  const options = await command(f, input, {args: ['--cwd', f.cwd, '--input', '-']});
  let exceptionOutput = '';
  const exceptionCode = await runWorkflowCommand(
    ['start-host-service', '--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-'],
    {env: f.env, output: {write: chunk => { exceptionOutput += chunk; }},
      get input() { throw Error(f.userHome); }},
  );
  assert.equal(child.code, 2);
  assert.equal(options.code, 2);
  assertShape(child.json, f.userHome);
  assertShape(options.json, f.userHome, ['invalidFields']);
  assert.equal(exceptionCode, 1);
  assertShape(JSON.parse(exceptionOutput), f.userHome);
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
