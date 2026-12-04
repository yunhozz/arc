import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRoutingFixture} from './role-fixtures.mjs';
import {runWorkflowCommand} from '../../lib/runtime/command.mjs';
import {createLease, dispatchDirectory, readLease, writeLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {cancelRoleDispatch} from '../../lib/runtime/role-bridge.mjs';

const updatedAt = '2026-01-01T00:00:00.000Z';
const input = dispatches => ({
  hostPlatform: 'claude', executionEnvironment: 'claude-cli', approvalRef: 'user-ok-1', dispatches,
});
const selection = ({dispatchId, state = 'reserved', updatedAt: timestamp = updatedAt}) => ({
  dispatchId, state, updatedAt: timestamp,
});

async function setup(t) {
  const fixture = await createRoutingFixture(t);
  t.mock.method(os, 'homedir', () => fixture.userHome);
  return fixture;
}

async function cleanup(f, request, env = {}, options = ['--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-']) {
  let output = '';
  const code = await runWorkflowCommand(
    ['cleanup-dispatches', ...options],
    {input: JSON.stringify(request), output: {write: chunk => { output += chunk; }}, env},
  );
  return {code, json: JSON.parse(output)};
}

async function seedLease(f, dispatchId, extra = {}) {
  return createLease(f.claudeHome, {
    version: 1, dispatchId, workflowId: 'wf-other', taskId: dispatchId, requestId: `seed-${dispatchId}`,
    role: 'arc_planner', route: 'native', hostPlatform: 'claude', executionEnvironment: 'claude-cli',
    revision: f.revision, profileHash: null, argsDigest: null, state: 'reserved', supervisor: null,
    child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [],
    resultPath: null, segment: 0, nativeAgentId: null, createdAt: updatedAt, updatedAt, ...extra,
  });
}

function assertAllowed({code, json}, cleaned, skipped) {
  assert.equal(code, 0, JSON.stringify(json));
  assert.equal(json.decision, 'allow');
  assert.deepEqual(json.cleaned, cleaned);
  assert.deepEqual(json.skipped, skipped);
}

async function seedServiceSnapshot(f, lease) {
  const directory = path.join(f.claudeHome, 'arc-role-dispatch-native', lease.dispatchId);
  await fs.mkdir(directory, {recursive: true, mode: 0o700});
  await fs.writeFile(path.join(directory, 'host-services.json'), JSON.stringify({services: [], pending: null}), {mode: 0o600});
  return path.join(directory, 'record.json');
}

test('native cancel of a reserved dispatch stops host services', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'native-cancel', {workflowId: 'wf-1'});
  const record = await seedServiceSnapshot(f, lease);
  const result = await cancelRoleDispatch({context: f.context(), dispatchId: lease.dispatchId});
  assert.equal(result.routeStatus, 'cancelled');
  assert.equal(Object.hasOwn(result, 'toolAccess'), false);
  assert.equal((await readLease(f.claudeHome, lease.dispatchId)).state, 'cancelled');
  assert.equal(JSON.parse(await fs.readFile(record, 'utf8')).hostServiceRecovery, 'warning');
});

test('cleanup-dispatches stops native host services before cancelling', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'native-cleanup');
  const record = await seedServiceSnapshot(f, lease);
  const leasePath = path.join(dispatchDirectory(f.claudeHome), `${lease.dispatchId}.json`);
  const rename = fs.rename;
  let recoveryAtWrite;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === leasePath) {
      const bytes = await fs.readFile(record, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      recoveryAtWrite = bytes && JSON.parse(bytes).hostServiceRecovery;
    }
    return rename(from, to);
  });
  assertAllowed(await cleanup(f, input([selection(lease)])), [lease.dispatchId], []);
  assert.equal(recoveryAtWrite, 'warning');
  assert.equal((await readLease(f.claudeHome, lease.dispatchId)).state, 'cancelled');
});

test('cleanup-dispatches recovers a native lease left after a lost stop', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'native-lost-stop', {state: 'running', nativeAgentId: 'agent-1'});
  const record = await seedServiceSnapshot(f, lease);
  await assert.rejects(fs.stat(record), {code: 'ENOENT'});
  assertAllowed(await cleanup(f, input([selection(lease)])), [lease.dispatchId], []);
  assert.equal((await readLease(f.claudeHome, lease.dispatchId)).state, 'cancelled');
  assert.equal(JSON.parse(await fs.readFile(record, 'utf8')).hostServiceRecovery, 'warning');
});

test('a second terminal path does not stop again when record.json exists', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'native-retry-terminal', {workflowId: 'wf-1'});
  const record = await seedServiceSnapshot(f, lease);
  const leasePath = path.join(dispatchDirectory(f.claudeHome), `${lease.dispatchId}.json`);
  const rename = fs.rename;
  const mock = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === leasePath) throw Object.assign(new Error('Interrupted terminal write'), {code: 'EPERM'});
    return rename(from, to);
  });
  const result = await cancelRoleDispatch({context: f.context(), dispatchId: lease.dispatchId});
  mock.mock.restore();
  assert.equal(result.decision, 'hold');
  assert.equal((await readLease(f.claudeHome, lease.dispatchId)).state, 'reserved');

  const before = await fs.readFile(record, 'utf8');
  await fs.utimes(record, 1767225600, 1767225600);
  const {mtimeMs} = await fs.stat(record);
  assertAllowed(await cleanup(f, input([selection(lease)])), [lease.dispatchId], []);
  assert.equal(await fs.readFile(record, 'utf8'), before);
  assert.equal((await fs.stat(record)).mtimeMs, mtimeMs);
});

test('cleanup without --workflow matches cleanup with it (AC2)', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'optional-workflow');
  const request = input([selection(lease)]);
  const withWorkflow = await cleanup(f, request);
  assertAllowed(withWorkflow, [lease.dispatchId], []);
  assert.equal(withWorkflow.json.workflowId, 'wf-1');

  await fs.unlink(path.join(dispatchDirectory(f.claudeHome), lease.dispatchId + '.json'));
  await seedLease(f, lease.dispatchId);
  const withoutWorkflow = await cleanup(f, request, {}, ['--cwd', f.cwd, '--input', '-']);
  assert.equal(withoutWorkflow.code, withWorkflow.code);
  assert.equal(withoutWorkflow.json.decision, withWorkflow.json.decision);
  assert.deepEqual(withoutWorkflow.json.cleaned, withWorkflow.json.cleaned);
  assert.deepEqual(withoutWorkflow.json.skipped, withWorkflow.json.skipped);
  assert.ok(Object.hasOwn(withoutWorkflow.json, 'workflowId'));
  assert.equal(withoutWorkflow.json.workflowId, null);
});

test('cleanup option errors (AC4)', async t => {
  const f = await setup(t);
  const cases = [
    [['--cwd', 'rel', '--input', '-'], ['cwd', 'invalid_value', 'absolute normalized path']],
    [['--cwd', f.cwd, '--workflow', '../x', '--input', '-'], ['workflow', 'invalid_value', 'workflow ID']],
    [['--cwd', f.cwd, '--input', '-', '--bogus', 'v'], ['bogus', 'not_allowed', 'option not accepted by this command']],
  ];
  for (const [options, expected] of cases) {
    const {code, json} = await cleanup(f, input([]), {}, options);
    assert.equal(code, 2, options.join(' '));
    assert.deepEqual(json.reasons.map(reason => reason.code), ['invalid_request']);
    assert.deepEqual(json.invalidFields.map(({field, problem, expected}) => [field, problem, expected]), [expected]);
  }
});

test('cleanup JSON error keeps invalid_request without invalidFields (AC5)', async t => {
  const f = await setup(t);
  let output = '';
  const code = await runWorkflowCommand(
    ['cleanup-dispatches', '--cwd', f.cwd, '--workflow', 'wf-1', '--input', '-'],
    {input: '{', output: {write: chunk => { output += chunk; }}, env: {}},
  );
  const json = JSON.parse(output);
  assert.equal(code, 2);
  assert.deepEqual(json.reasons.map(reason => reason.code), ['invalid_request']);
  assert.equal(Object.hasOwn(json, 'invalidFields'), false);
});

test('AC18 cleans eligible leases of any workflow and records approvalRef', async t => {
  const f = await setup(t);
  const native = await seedLease(f, 'native-running', {
    version: 4, targetPlatform: 'claude', toolAccess: null, gate: null, state: 'running',
    claims: {start: {level: 'operator-attested', source: 'native', observed: 'running'}},
  });
  const bridge = await seedLease(f, 'bridge-reserved', {route: 'bridge', workflowId: 'wf-bridge'});
  assertAllowed(await cleanup(f, input([selection(native), selection(bridge)])), ['native-running', 'bridge-reserved'], []);

  for (const lease of [native, bridge]) {
    const saved = await readLease(f.claudeHome, lease.dispatchId);
    assert.equal(saved.state, 'cancelled');
    assert.equal(saved.workflowId, lease.workflowId);
    assert.deepEqual(saved.claims, {...lease.claims, terminal: {
      level: 'operator-attested', source: 'runtime-cleanup', observed: 'cancelled', approvalRef: 'user-ok-1',
    }});
  }
});

test('changed state or updatedAt is skipped as changed', async t => {
  const f = await setup(t);
  const state = await seedLease(f, 'changed-state');
  const timestamp = await seedLease(f, 'changed-timestamp');
  const terminal = await seedLease(f, 'already-terminal');
  const running = await writeLease(f.claudeHome, {...state, state: 'running'}, {now: Date.parse(updatedAt)});
  const refreshed = await writeLease(f.claudeHome, timestamp, {now: Date.parse(updatedAt) + 1000});
  const cancelled = await writeLease(f.claudeHome, {...terminal, state: 'cancelled'}, {now: Date.parse(updatedAt)});
  assertAllowed(await cleanup(f, input([selection(state), selection(timestamp), selection(terminal)])), [], [
    {dispatchId: 'changed-state', reason: 'changed'},
    {dispatchId: 'changed-timestamp', reason: 'changed'},
    {dispatchId: 'already-terminal', reason: 'changed'},
  ]);
  for (const lease of [running, refreshed, cancelled]) {
    assert.deepEqual(await readLease(f.claudeHome, lease.dispatchId), lease);
  }
});

test('missing lease is skipped as missing', async t => {
  const f = await setup(t);
  assertAllowed(await cleanup(f, input([selection({dispatchId: 'missing'})])), [], [{dispatchId: 'missing', reason: 'missing'}]);
});

test('denied lease write holds as host_sandbox_blocked with partial results', async t => {
  const f = await setup(t);
  const eligible = await seedLease(f, 'eligible');
  const blocked = await seedLease(f, 'blocked');
  const blockedPath = path.join(dispatchDirectory(f.claudeHome), 'blocked.json');
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === blockedPath) throw Object.assign(new Error('Operation not permitted'), {code: 'EPERM'});
    return rename(from, to);
  });

  const {code, json} = await cleanup(f, input([selection(eligible), selection({dispatchId: 'missing'}), selection(blocked)]));
  assert.equal(code, 3, JSON.stringify(json));
  assert.equal(json.decision, 'hold');
  assert.deepEqual(json.cleaned, ['eligible']);
  assert.deepEqual(json.skipped, [{dispatchId: 'missing', reason: 'missing'}]);
  assert.equal((await readLease(f.claudeHome, eligible.dispatchId)).state, 'cancelled');
  assert.deepEqual(await readLease(f.claudeHome, blocked.dispatchId), blocked);
  assert.deepEqual(json.reasons.map(reason => reason.code), ['host_sandbox_blocked']);
});

test('non-sandbox lease read failure holds as activation_unverified', async t => {
  const f = await setup(t);
  await fs.mkdir(path.join(dispatchDirectory(f.claudeHome), 'unreadable.json'), {recursive: true});

  const {code, json} = await cleanup(f, input([selection({dispatchId: 'unreadable'})]));
  assert.equal(code, 3, JSON.stringify(json));
  assert.equal(json.decision, 'hold');
  assert.deepEqual(json.reasons.map(reason => reason.code), ['activation_unverified']);
});

test('bridge starting, running and unknown are not_eligible', async t => {
  const f = await setup(t);
  const leases = [];
  for (const state of ['starting', 'running', 'unknown']) {
    leases.push(await seedLease(f, `bridge-${state}`, {route: 'bridge', state}));
  }
  assertAllowed(await cleanup(f, input(leases.map(selection))), [], [
    {dispatchId: 'bridge-starting', reason: 'not_eligible'},
    {dispatchId: 'bridge-running', reason: 'not_eligible'},
    {dispatchId: 'bridge-unknown', reason: 'not_eligible'},
  ]);
  for (const lease of leases) {
    assert.deepEqual(await readLease(f.claudeHome, lease.dispatchId), lease);
  }
});

test('AC12 v1, v2 and v3 leases are cleaned and keep version', async t => {
  const f = await setup(t);
  const v1 = await seedLease(f, 'legacy-v1');
  const v2 = await seedLease(f, 'legacy-v2', {version: 2, targetPlatform: 'claude'});
  const v3 = await seedLease(f, 'legacy-v3', {
    version: 3, targetPlatform: 'claude', role: 'arc_tester',
    toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: []},
  });
  assertAllowed(await cleanup(f, input([v1, v2, v3].map(selection))), ['legacy-v1', 'legacy-v2', 'legacy-v3'], []);
  for (const lease of [v1, v2, v3]) {
    const saved = await readLease(f.claudeHome, lease.dispatchId);
    assert.equal(saved.version, lease.version);
    assert.equal(saved.state, 'cancelled');
  }
});

test('invalid inputs are invalid_request', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'eligible');
  const pick = selection(lease);
  const request = input([pick]);
  const {approvalRef, ...withoutApproval} = request;
  for (const [name, invalid] of [
    ['extra input key', {...request, extra: true}],
    ['extra lease key', input([{...pick, extra: true}])],
    ['empty selection', input([])],
    ['21 selections', input([pick, ...Array.from({length: 20}, (_, i) => ({...pick, dispatchId: `lease-${i}`}))])],
    ['duplicate id', input([pick, pick])],
    ['terminal state', input([pick, {...pick, dispatchId: 'terminal', state: 'completed'}])],
    ['missing approvalRef', withoutApproval],
    ['invalid approvalRef', {...request, approvalRef: approvalRef + '\n'}],
    ['invalid id', input([{...pick, dispatchId: '.hidden'}])],
    ['invalid updatedAt', input([{...pick, updatedAt: ''}])],
    ['invalid environment', {...request, executionEnvironment: 'codex-cli'}],
  ]) {
    await t.test(name, async () => {
      const {code, json} = await cleanup(f, invalid);
      assert.equal(code, 2, JSON.stringify(json));
      assert.equal(json.decision, 'deny');
      assert.deepEqual(json.reasons.map(reason => reason.code), ['invalid_request']);
      assert.deepEqual(json.cleaned, []);
      assert.deepEqual(json.skipped, []);
      assert.deepEqual(await readLease(f.claudeHome, lease.dispatchId), lease);
    });
  }
});

test('refused inside ARC_BRIDGE_CHILD', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'eligible');
  const {code, json} = await cleanup(f, input([selection(lease)]), {ARC_BRIDGE_CHILD: 'parent-dispatch'});
  assert.equal(code, 2, JSON.stringify(json));
  assert.equal(json.decision, 'deny');
  assert.deepEqual(json.reasons.map(reason => reason.code), ['invalid_request']);
  assert.match(json.message, /bridge child/i);
  assert.deepEqual(await readLease(f.claudeHome, lease.dispatchId), lease);
});

test('does not require the active revision to match', async t => {
  const f = await setup(t);
  const lease = await seedLease(f, 'before-revision-change');
  const config = JSON.parse(await fs.readFile(f.activePath, 'utf8'));
  await fs.writeFile(f.activePath, JSON.stringify({...config, revision: 'rev-2'}));
  assertAllowed(await cleanup(f, input([selection(lease)])), ['before-revision-change'], []);
  assert.equal((await readLease(f.claudeHome, lease.dispatchId)).state, 'cancelled');
});
