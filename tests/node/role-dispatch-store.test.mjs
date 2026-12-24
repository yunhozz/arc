import {openSync, fstatSync} from 'node:fs';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {pathToFileURL, fileURLToPath} from 'node:url';
import * as hostNative from '../../lib/runtime/host-native.mjs';
import {withRoutingLock} from '../../lib/runtime/role-routing.mjs';
import {saveDurableState} from '../../lib/runtime/store.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {serializeLimits} from '../../lib/installer/limits.mjs';
import {hostPath} from './fixtures/host-path.mjs';
import * as dispatchStore from '../../lib/runtime/role-dispatch-store.mjs';
import {createLease, ensureDispatchDirectory, dispatchDirectory, listLeases, pruneTerminalLeases, readHostLimits, readLease, validateLease, writeLease, NON_TERMINAL_STATES, TERMINAL_STATES} from '../../lib/runtime/role-dispatch-store.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const DAY = 86400000;
const lease = (id, extra = {}) => ({
  version: 1, dispatchId: id, workflowId: 'wf-1', taskId: 'T1', requestId: `req-${id}`, role: 'arc_tester', route: 'bridge', hostPlatform: 'claude', executionEnvironment: 'claude-cli',
  revision: 'rev-1', profileHash: 'sha256:' + 'a'.repeat(64), argsDigest: null, state: 'reserved', supervisor: null, child: null, sessionId: null, timeoutMinutes: 30,
  claims: null, reasons: [], allowedPaths: [], resultPath: null, segment: 0, nativeAgentId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...extra
});
const tmp = async t => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-store-')); t.after(async () => { await fs.chmod(path.join(dir, 'arc-role-dispatch'), 0o700).catch(() => {}); await removeTree(dir); }); return dir; };

test('state sets are disjoint and complete', () => {
  assert.deepEqual([...NON_TERMINAL_STATES].sort(), ['reserved', 'running', 'starting', 'unknown']);
  assert.deepEqual([...TERMINAL_STATES].sort(), ['cancelled', 'completed', 'failed']);
});

test('lease create/read/write keeps 0600 file and 0700 directory and exact keys', async t => {
  const home = await tmp(t), created = await createLease(home, lease('d1'));
  assert.equal(created.dispatchId, 'd1');
  const file = path.join(dispatchDirectory(home), 'd1.json');
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  if (process.platform !== 'win32') assert.equal((await fs.stat(dispatchDirectory(home))).mode & 0o777, 0o700);
  assert.deepEqual(await readLease(home, 'd1'), created);
  assert.equal(await readLease(home, 'missing'), null);
  await assert.rejects(createLease(home, lease('d1')), {code: 'EEXIST'});
  const written = await writeLease(home, {...created, state: 'running'});
  assert.equal(written.state, 'running');
  assert.notEqual(written.updatedAt, created.updatedAt);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual((await fs.readdir(dispatchDirectory(home))), ['d1.json']);
  assert.throws(() => validateLease({...lease('d2'), extra: 1}));
  const missing = lease('d3'); delete missing.segment;
  assert.throws(() => validateLease(missing));
  assert.throws(() => validateLease(lease('d4', {state: 'bogus'})));
  assert.throws(() => validateLease(lease('../escape')));
  await assert.rejects(readLease(home, '../x'));
});

const v2 = {version: 2, targetPlatform: 'codex'};
const toolAccess = {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: ['ci', 'polling']};
const v3 = {...v2, version: 3, toolAccess};
const testerGate = {kind: 'tester', mode: 'task'};
const v4 = {...v2, version: 4, toolAccess: null, gate: testerGate};

test('tester gate accepts legacy and scoped final gates (AC3)', async t => {
  const finals = [{kind: 'tester', mode: 'final'}, ...['initial', 'shard', 'recheck'].map(finalScope => ({kind: 'tester', mode: 'final', finalScope}))];
  for (const gate of finals) assert.equal(dispatchStore.validLeaseGate('arc_tester', gate), true, JSON.stringify(gate));
  for (const gate of [
    {kind: 'tester', mode: 'task', finalScope: 'initial'}, {kind: 'tester', mode: 'baseline', finalScope: 'shard'},
    {kind: 'tester', mode: 'final', finalScope: 'full'}, {kind: 'tester', mode: 'final', finalScope: 'initial', extra: 1},
  ]) assert.equal(dispatchStore.validLeaseGate('arc_tester', gate), false, JSON.stringify(gate));
  const home = await tmp(t);
  await createLease(home, lease('legacy-final', {...v4, gate: finals[0]}));
  await createLease(home, lease('scoped-final', {...v4, gate: finals[1]}));
  assert.deepEqual((await listLeases(home)).map(lease => lease.gate).sort((a, b) => Object.keys(a).length - Object.keys(b).length),
    [finals[0], finals[1]]);
});

const approvedSha256 = 'sha256:' + '1'.repeat(64);
const pendingSha256 = 'sha256:' + '2'.repeat(64);
const planGate = {
  kind: 'plan', depth: 'Architectural', approvalRef: 'spec-approval:x@v2', head: 'a'.repeat(40),
  documents: [
    {kind: 'spec', path: 'docs/s.md', approvedSha256, pendingSha256: null, status: 'ok'},
    {kind: 'plan', path: 'docs/p.md', approvedSha256, pendingSha256, status: 'pending'},
  ],
};
const [specDoc, planDoc] = planGate.documents;
const designDoc = {...specDoc, kind: 'design', path: 'docs/d.md'};
const planLease = gate => lease('v4-plan', {...v4, role: 'arc_implementer', gate: {...planGate, ...gate}});

test('v4 lease with plan gate validates and round-trips', async t => {
  const home = await tmp(t);
  const value = lease('v4-plan', {...v4, role: 'arc_implementer', gate: planGate});
  assert.deepEqual(await createLease(home, value), value);
  assert.deepEqual(await readLease(home, value.dispatchId), value);
});

test('v4 Planned design and plan gate validates and round-trips', async t => {
  const home = await tmp(t);
  const value = planLease({depth: 'Planned', documents: [designDoc, planDoc]});
  assert.deepEqual(await createLease(home, value), value);
  assert.deepEqual(await readLease(home, value.dispatchId), value);
  assert.doesNotThrow(() => validateLease(planLease({depth: 'Planned', documents: [designDoc, planDoc, {...planDoc, path: 'docs/p2.md'}]})));
});

test('legacy Planned plan-only gate still validates', async t => {
  const home = await tmp(t);
  const value = planLease({depth: 'Planned', documents: [planDoc]});
  assert.doesNotThrow(() => validateLease(value));
  assert.deepEqual(await createLease(home, value), value);
  assert.deepEqual(await readLease(home, value.dispatchId), value);
});

test('v4 rejects wrong keys or gate', async t => {
  const valid = lease('v4-tester', v4);
  const {gate, ...missingGate} = valid;
  const cases = [
    ['missing gate', missingGate, /Invalid lease keys/],
    ['extra lease key', {...valid, extra: true}, /Invalid lease keys/],
    ['tester with plan gate', {...valid, gate: planGate}],
    ['planner with non-null gate', {...valid, role: 'arc_planner'}],
    ['unsupported tester mode', {...valid, gate: {...gate, mode: 'full'}}],
    ['Planned with spec', planLease({depth: 'Planned'})],
    ['Architectural with design', planLease({documents: [specDoc, planDoc, designDoc]})],
    ['Planned design only', planLease({depth: 'Planned', documents: [designDoc]})],
    ['17 documents', planLease({documents: [specDoc, ...Array.from({length: 16}, (_, index) => ({...planDoc, path: `docs/p${index}.md`}))]})],
    ['duplicate paths', planLease({documents: [specDoc, {...planDoc, path: specDoc.path}]})],
    ['missing pending hash', planLease({documents: [specDoc, {...planDoc, pendingSha256: null}]})],
    ['invalid OID', planLease({head: 'xyz'})],
    ['invalid toolAccess', {...valid, toolAccess: {}}],
    ['extra gate key', {...valid, gate: {...gate, extra: true}}],
    ['extra document key', planLease({documents: [specDoc, {...planDoc, extra: true}]})],
    ['invalid relative path', planLease({documents: [specDoc, {...planDoc, path: '../p.md'}]})],
    ['equal approved and pending hashes', planLease({documents: [specDoc, {...planDoc, pendingSha256: approvedSha256}]})],
  ];
  for (const [name, value, error = /Invalid lease values/] of cases) {
    await t.test(name, () => assert.throws(() => validateLease(value), error));
  }
});

test('v1, v2, v3 and v4 coexist in listLeases', async t => {
  const home = await tmp(t);
  for (const fields of [{version: 1}, v2, v3, v4]) {
    await createLease(home, lease(`v${fields.version}`, fields));
  }
  const leases = await listLeases(home);
  assert.deepEqual(leases.map(value => value.version), [1, 2, 3, 4]);
  for (const value of leases) {
    await writeLease(home, {...value, state: 'running'}, {now: Date.parse(value.updatedAt)});
    assert.deepEqual(await readLease(home, value.dispatchId), {...value, state: 'running'});
  }
});

test('staleReservedLease boundaries', () => {
  const value = lease('stale');
  const now = Date.parse(value.updatedAt) + DAY;
  assert.equal(dispatchStore.staleReservedLease(value, now, DAY), true);
  assert.equal(dispatchStore.staleReservedLease(value, now - 1, DAY), false);
  assert.equal(dispatchStore.staleReservedLease({...value, route: 'native'}, now, DAY), true);
  for (const fields of [
    {route: 'native', nativeAgentId: 'agent-1'},
    {supervisor: {pid: 123, startTime: 'recorded'}},
    {child: {pid: 456, startTime: 'recorded'}},
    {state: 'running'},
    {updatedAt: 'unparseable'},
  ]) {
    assert.equal(dispatchStore.staleReservedLease({...value, ...fields}, now, DAY), false, JSON.stringify(fields));
  }
});

test('autoCancelStaleReserved cancels v1-v4 stale reservations and keeps version', async t => {
  const home = await tmp(t);
  const originals = [];
  for (const fields of [{version: 1}, v2, v3, v4]) {
    originals.push(await createLease(home, lease(`v${fields.version}`, fields)));
  }
  const now = Date.parse(originals[0].updatedAt) + DAY;
  const result = await dispatchStore.autoCancelStaleReserved(home, {now, staleMs: DAY});
  assert.deepEqual(result, {
    cancelled: originals.map(({dispatchId, role, route, workflowId, updatedAt}) => ({dispatchId, role, route, workflowId, updatedAt})),
    failed: [],
  });
  for (const original of originals) {
    assert.deepEqual(await readLease(home, original.dispatchId), {
      ...original, state: 'cancelled', updatedAt: new Date(now).toISOString(),
      claims: {terminal: {level: 'runtime-observed', source: 'stale-reserved-auto-cancel', observed: 'cancelled'}},
    });
  }
});

test('autoCancelStaleReserved calls beforeCancel before writing cancelled', async t => {
  const home = await tmp(t);
  const original = await createLease(home, lease('before-cancel', {route: 'native'}));
  const now = Date.parse(original.updatedAt) + DAY;
  const calls = [];
  await dispatchStore.autoCancelStaleReserved(home, {now, staleMs: DAY, async beforeCancel(value) {
    calls.push({value, saved: await readLease(home, value.dispatchId)});
    return {state: 'failed'};
  }});
  assert.deepEqual(calls, [{value: original, saved: original}]);
  assert.equal((await readLease(home, original.dispatchId)).state, 'cancelled');
});

test('autoCancelStaleReserved records cancelled when beforeCancel throws', async t => {
  const home = await tmp(t);
  const {dispatchId, role, route, workflowId, updatedAt} = await createLease(home, lease('throwing-cancel', {route: 'native'}));
  const now = Date.parse(updatedAt) + DAY;
  let called = false;
  const result = await dispatchStore.autoCancelStaleReserved(home, {now, staleMs: DAY, beforeCancel() {
    called = true;
    throw new Error('Recovery unavailable');
  }});
  assert.equal(called, true);
  assert.deepEqual(result, {cancelled: [{dispatchId, role, route, workflowId, updatedAt}], failed: []});
  assert.equal((await readLease(home, dispatchId)).state, 'cancelled');
});

test('cleanupEligibleLease matches the installer rule', () => {
  const cases = [
    ['reserved', true, true], ['starting', true, false], ['running', true, false], ['unknown', true, false],
    ['completed', false, false], ['failed', false, false], ['cancelled', false, false],
  ];
  for (const [state, native, bridge] of cases) {
    assert.equal(dispatchStore.cleanupEligibleLease({state, route: 'native'}), native, `native ${state}`);
    assert.equal(dispatchStore.cleanupEligibleLease({state, route: 'bridge'}), bridge, `bridge ${state}`);
  }
});

test('lease v1 v2 v3 round-trip', async t => {
  const home = await tmp(t);
  for (const fields of [{}, v2, v3]) {
    const value = lease(`v${fields.version ?? 1}`, fields);
    assert.deepEqual(await createLease(home, value), value);
    assert.deepEqual(await readLease(home, value.dispatchId), value);
    const written = await writeLease(home, {...value, state: 'running'}, {now: Date.parse(value.updatedAt)});
    assert.deepEqual(written, {...value, state: 'running'});
    assert.deepEqual(await readLease(home, value.dispatchId), written);
  }
});

test('v3 requires toolAccess key and valid normalized value', () => {
  assert.throws(() => validateLease(lease('no-access', {...v2, version: 3})), /Invalid lease keys/);
  assert.throws(() => validateLease(lease('unsorted', {...v3, toolAccess: {...toolAccess, envPresets: ['polling', 'ci']}})), /Invalid lease values/);
  assert.throws(() => validateLease(lease('read-role', {...v3, role: 'arc_reviewer'})), /Invalid lease values/);
});

test('v2 with toolAccess key is rejected', () => {
  assert.throws(() => validateLease(lease('v2-with-access', {...v2, toolAccess})), /Invalid lease keys/);
});

test('listLeases throws on an unparsable lease file', async t => {
  const home = await tmp(t);
  assert.deepEqual(await listLeases(home), []);
  await createLease(home, lease('d1'));
  assert.equal((await listLeases(home)).length, 1);
  await fs.writeFile(path.join(dispatchDirectory(home), 'bad.json'), '{nope');
  await assert.rejects(listLeases(home));
});

test('pruneTerminalLeases removes only terminal leases older than 30 days', async t => {
  const home = await tmp(t), now = Date.parse('2026-06-30T00:00:00.000Z'), at = days => new Date(now - days * DAY).toISOString();
  const cases = [['completed', 31, true], ['failed', 31, true], ['cancelled', 29, false], ['unknown', 90, false], ['running', 90, false]];
  for (const [state, days] of cases) await createLease(home, lease(state, {state, updatedAt: at(days)}));
  assert.deepEqual(await pruneTerminalLeases(home, {now, retentionMs: 30 * DAY}), {removed: 2, errors: 0});
  const left = (await fs.readdir(dispatchDirectory(home))).sort();
  assert.deepEqual(left, ['cancelled.json', 'running.json', 'unknown.json']);
  assert.deepEqual(await pruneTerminalLeases(path.join(home, 'none'), {now, retentionMs: 30 * DAY}), {removed: 0, errors: 0});
});

test('pruneTerminalLeases counts unlink errors without throwing', {skip: process.platform === 'win32' && 'POSIX mode bits'}, async t => {
  if (process.getuid?.() === 0) return t.skip('root ignores directory permissions');
  const home = await tmp(t), now = Date.parse('2026-06-30T00:00:00.000Z');
  await createLease(home, lease('old', {state: 'completed', updatedAt: new Date(now - 40 * DAY).toISOString()}));
  await fs.chmod(dispatchDirectory(home), 0o500);
  const result = await pruneTerminalLeases(home, {now, retentionMs: 30 * DAY});
  assert.equal(result.removed, 0);
  assert.ok(result.errors > 0);
});

test('readHostLimits accepts serializeLimits output and comments, rejects unknown keys or version 2', async t => {
  const home = await tmp(t), file = path.join(home, 'skills/arc/limits.toml');
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, serializeLimits({version: 1, max_total_subagents: 7, max_concurrent_subagents: 3}));
  assert.deepEqual(readHostLimits(home), {maxConcurrent: 3});
  await fs.writeFile(file, '# header\n\nversion = 1\n# note\nmax_total_subagents = 9\nmax_concurrent_subagents = 2 # trailing\n');
  assert.deepEqual(readHostLimits(home), {maxConcurrent: 2});
  await fs.writeFile(file, '# h\r\nversion = 1\r\nmax_total_subagents = 7\r\nmax_concurrent_subagents = 3\r\n');
  assert.deepEqual(readHostLimits(home), {maxConcurrent: 3});
  await fs.writeFile(file, '# h\r\nversion = 2\r\nmax_concurrent_subagents = 4\r\n');
  assert.deepEqual(readHostLimits(home), {maxConcurrent: 4});
  for (const bad of [
    'version = 2\nmax_total_subagents = 9\nmax_concurrent_subagents = 2\n',
    'version = 3\nmax_concurrent_subagents = 2\n',
    'version = 1\nmax_concurrent_subagents = 2\n',
    'version = 1\nmax_total_subagents = 0\nmax_concurrent_subagents = 2\n',
    'version = 1\nmax_total_subagents = x\nmax_concurrent_subagents = 2\n',
    'version = 2\nmax_concurrent_subagents = 2\nextra = 1\n',
    'version = 2\nmax_concurrent_subagents = 2\nmax_concurrent_subagents = 3\n',
    'version = 2\nmax_concurrent_subagents = 0\n',
    'version = 2\nmax_concurrent_subagents = 9007199254740992\n',
  ]) {
    await fs.writeFile(file, bad);
    assert.throws(() => readHostLimits(home), /Invalid limits file/, bad);
  }
  await fs.rm(file); assert.throws(() => readHostLimits(home));
});

test('a lease directory that is too open and owned by the current user is corrected to 0700; a foreign-owned or symlinked one is refused', {skip: process.platform === 'win32' && 'POSIX uid and mode bits'}, async t => {
  const home = await tmp(t);
  await fs.mkdir(dispatchDirectory(home), {recursive: true, mode: 0o755});
  await fs.chmod(dispatchDirectory(home), 0o777);
  await createLease(home, lease('wide'));
  assert.equal((await fs.stat(dispatchDirectory(home))).mode & 0o777, 0o700);
  await fs.chmod(dispatchDirectory(home), 0o755);
  await writeLease(home, lease('wide'));
  assert.equal((await fs.stat(dispatchDirectory(home))).mode & 0o777, 0o700, 'writeLease also corrects the directory');
  await assert.rejects(ensureDispatchDirectory(home, {uid: process.getuid() + 1}), /not owned/i);
  const other = await tmp(t), target = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-store-target-'));
  t.after(() => removeTree(target));
  await fs.symlink(target, dispatchDirectory(other));
  await assert.rejects(createLease(other, lease('linked')), /directory/i);
});

test('worktree record round-trips with 0600 and rejects malformed records', async t => {
  const home = await tmp(t);
  await ensureDispatchDirectory(home);
  const record = {version: 1, dispatchId: 'd1', segment: 0, worktree: '/worktree'};
  const file = path.join(dispatchDirectory(home), 'd1.worktree');
  await dispatchStore.writeWorktreeRecord(home, 'd1', record);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(record) + '\n');
  assert.deepEqual(await dispatchStore.readWorktreeRecord(home, 'd1'), record);
  for (const bytes of [
    '{',
    ...[
      {extra: true}, {version: 2}, {dispatchId: 'wrong'}, {segment: 1.5}, {segment: -1}, {worktree: 'relative'},
    ].map(change => JSON.stringify({...record, ...change})),
  ]) {
    await fs.writeFile(file, bytes);
    assert.equal(await dispatchStore.readWorktreeRecord(home, 'd1'), null);
  }
  assert.equal(await dispatchStore.readWorktreeRecord(home, 'missing'), null);
});

test('removeWorktreeRecord removes only the sidecar and ignores a missing record', async t => {
  const home = await tmp(t);
  const item = await createLease(home, lease('d1'));
  await dispatchStore.writeWorktreeRecord(home, item.dispatchId, {segment: 0, worktree: '/worktree'});

  await dispatchStore.removeWorktreeRecord(home, item.dispatchId);

  await assert.rejects(fs.stat(path.join(dispatchDirectory(home), 'd1.worktree')), {code: 'ENOENT'});
  assert.deepEqual(await listLeases(home), [item]);
  await dispatchStore.removeWorktreeRecord(home, item.dispatchId);
});

test('worktree record files are not listed as leases and are pruned with their lease', async t => {
  const home = await tmp(t);
  const old = await createLease(home, lease('old', {state: 'completed'}));
  const active = await createLease(home, lease('active', {state: 'running'}));
  for (const item of [old, active]) {
    await dispatchStore.writeWorktreeRecord(home, item.dispatchId, {segment: 0, worktree: '/worktree'});
  }
  assert.deepEqual(await listLeases(home), [active, old]);
  assert.deepEqual(await pruneTerminalLeases(home, {now: Date.parse(old.updatedAt) + 31 * DAY, retentionMs: 30 * DAY}), {removed: 1, errors: 0});
  assert.deepEqual(await fs.readdir(dispatchDirectory(home)), ['active.json', 'active.worktree']);
});

test('repository record round-trips with 0600 and rejects malformed records', async t => {
  const home = await tmp(t);
  const record = {version: 1, dispatchId: 'd1', repository: hostPath('/work/a/.git')};
  const file = path.join(dispatchDirectory(home), 'd1.repository');
  await dispatchStore.writeRepositoryRecord(home, 'd1', {repository: record.repository});
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.equal(await fs.readFile(file, 'utf8'), JSON.stringify(record) + '\n');
  assert.deepEqual(await dispatchStore.readRepositoryRecord(home, 'd1'), record);
  for (const bytes of [
    '{',
    ...[
      {extra: true},
      {version: 2},
      {dispatchId: 'wrong'},
      {repository: 'relative'},
      {repository: hostPath('/work/a') + path.sep + '..' + path.sep + 'a' + path.sep + '.git'},
      {repository: hostPath('/work/a') + '\0' + path.sep + '.git'},
      {repository: '/' + 'a'.repeat(4096)},
    ].map(change => JSON.stringify({...record, ...change})),
  ]) {
    await fs.writeFile(file, bytes);
    assert.equal(await dispatchStore.readRepositoryRecord(home, 'd1'), null);
  }
  assert.equal(await dispatchStore.readRepositoryRecord(home, 'missing'), null);
  await assert.rejects(dispatchStore.readRepositoryRecord(home, '../x'), /Invalid dispatch id/);
  await assert.rejects(dispatchStore.writeRepositoryRecord(home, 'd2', {repository: 'relative'}), /Invalid repository record/);
  await assert.rejects(fs.stat(path.join(dispatchDirectory(home), 'd2.repository')), {code: 'ENOENT'});
});

test('removeRepositoryRecord removes only the sidecar and ignores a missing record', async t => {
  const home = await tmp(t);
  const item = await createLease(home, lease('d1'));
  await dispatchStore.writeRepositoryRecord(home, item.dispatchId, {repository: hostPath('/work/a/.git')});

  await dispatchStore.removeRepositoryRecord(home, item.dispatchId);

  await assert.rejects(fs.stat(path.join(dispatchDirectory(home), 'd1.repository')), {code: 'ENOENT'});
  assert.deepEqual(await listLeases(home), [item]);
  await dispatchStore.removeRepositoryRecord(home, item.dispatchId);
});

test('repository record files are not listed as leases and are pruned with their lease', async t => {
  const home = await tmp(t);
  const old = await createLease(home, lease('old', {state: 'completed'}));
  const active = await createLease(home, lease('active', {state: 'running'}));
  for (const dispatchId of [old.dispatchId, active.dispatchId, 'orphan']) {
    await dispatchStore.writeRepositoryRecord(home, dispatchId, {repository: hostPath('/work/a/.git')});
  }
  assert.deepEqual(await listLeases(home), [active, old]);
  assert.deepEqual(await pruneTerminalLeases(home, {now: Date.parse(old.updatedAt) + 31 * DAY, retentionMs: 30 * DAY}), {removed: 1, errors: 0});
  assert.deepEqual((await fs.readdir(dispatchDirectory(home))).sort(), ['active.json', 'active.repository', 'orphan.repository']);
});

test('sameRepositoryLease applies record, resultPath and unknown rules in order', () => {
  const repository = hostPath('/work/a/.git');
  const sameRecord = {repository};
  const otherRecord = {repository: hostPath('/work/b/.git')};
  const resultIn = (repo, ...rest) => path.join(repo, 'arc', 'workflows', 'wf-1', 'dispatches', 'd1', ...rest);
  const sameResult = resultIn(repository, 'segments', '2', 'result.md');
  const cases = [
    [sameRecord, null, repository, true],
    [otherRecord, null, repository, false],
    [null, sameResult, repository, true],
    [null, resultIn(hostPath('/work/b/.git'), 'result.md'), repository, false],
    [null, null, repository, true],
    [otherRecord, null, null, true],
    [null, resultIn(hostPath('/work/a/.git2'), 'result.md'), repository, false],
    [otherRecord, sameResult, repository, false],
  ];
  for (const [record, resultPath, currentRepository, expected] of cases) {
    assert.equal(dispatchStore.sameRepositoryLease({
      lease: {workflowId: 'wf-1', dispatchId: 'd1', resultPath}, record, repository: currentRepository,
    }), expected);
  }
});

test('worktreeWriters selects active or recently terminal bridge writers in the same worktree', () => {
  const worktree = '/worktree';
  const leases = [
    ['z-running', {}],
    ['c-unknown', {state: 'unknown'}],
    ['b-starting', {state: 'starting'}],
    ['a-completed', {state: 'completed'}],
    ['old-completed', {state: 'completed', updatedAt: '2025-12-31T23:59:59.999Z'}],
    ['reserved', {state: 'reserved'}],
    ['native', {route: 'native'}],
    ['self', {}],
    ['read-only', {role: 'arc_reviewer'}],
    ['empty', {allowedPaths: []}],
    ['other-worktree', {}],
    ['missing', {}],
    ['old-segment', {segment: 1}],
  ].map(([id, extra]) => lease(id, {state: 'running', allowedPaths: ['src/'], ...extra}));
  const records = new Map(leases.map(item => [item.dispatchId, {segment: 0, worktree}]));
  records.set('other-worktree', {segment: 0, worktree: '/other'});
  records.set('missing', null);
  const input = {leases, records, dispatchId: 'self', worktree};
  const expected = ['a-completed', 'b-starting', 'c-unknown', 'z-running'].map(dispatchId => ({dispatchId, allowedPaths: ['src/']}));
  assert.deepEqual(dispatchStore.worktreeWriters({...input, terminalSinceMs: Date.parse('2026-01-01T00:00:00.000Z')}), expected);
  assert.deepEqual(dispatchStore.worktreeWriters({...input, terminalSinceMs: null}), expected.slice(1));
});

test('worktreeWriters excludes unknown leases only when requested', () => {
  const worktree = '/worktree';
  const allowedPaths = ['src/'];
  const leases = ['running', 'starting', 'unknown'].map(state => lease(state, {state, allowedPaths}));
  const records = new Map(leases.map(({dispatchId}) => [dispatchId, {segment: 0, worktree}]));
  const input = {leases, records, dispatchId: 'self', worktree, terminalSinceMs: null};
  const active = [
    {dispatchId: 'running', allowedPaths},
    {dispatchId: 'starting', allowedPaths},
  ];

  assert.deepEqual(dispatchStore.worktreeWriters(input), [...active, {dispatchId: 'unknown', allowedPaths}]);
  assert.deepEqual(dispatchStore.worktreeWriters({...input, excludeUnknown: true}), active);
});

const lease5 = (role, state, ui) => lease('v5', {
  ...v4, version: 5, role, state, ui,
  gate: role === 'arc_tester' ? testerGate : role === 'arc_implementer' ? planGate : null,
});

test('version 5 requires evidence only for a completed UI dispatch', () => {
  const webEvidence = {version: 1, materials: {
    'ui-ux-pro-max': {status: 'unavailable', reason: 'environment_blocked', detail: 'Blocked'},
    'agent-browser': {status: 'unavailable', reason: 'browser_missing', detail: 'Browser missing'},
  }};
  for (const [role, state, ui, ok] of [
    ['arc_reviewer', 'running', null, true],
    ['arc_reviewer', 'running', {surfaces: ['none'], evidence: null}, false],
    ['arc_tester', 'completed', {surfaces: ['none'], evidence: null}, true],
    ['arc_tester', 'completed', {surfaces: ['none'], evidence: webEvidence}, false],
    ['arc_tester', 'running', {surfaces: ['web'], evidence: null}, true],
    ['arc_tester', 'running', {surfaces: ['web'], evidence: webEvidence}, false],
    ['arc_tester', 'completed', {surfaces: ['web'], evidence: null}, false],
    ['arc_tester', 'completed', {surfaces: ['web'], evidence: {version: 1, materials: {}}}, false],
    ['arc_tester', 'completed', {surfaces: ['web'], evidence: webEvidence}, true],
    ['arc_implementer', 'running', null, false],
  ]) {
    const value = lease5(role, state, ui);
    if (ok) assert.deepEqual(validateLease(value), value);
    else assert.throws(() => validateLease(value), /Invalid lease values/);
  }
  const value = lease5('arc_tester', 'running', {surfaces: ['web'], evidence: null});
  assert.throws(() => validateLease({...value, gate: null}), /Invalid lease values/);
  assert.throws(() => validateLease({...value, toolAccess: {}}), /Invalid lease values/);
  delete value.ui;
  assert.throws(() => validateLease(value), /Invalid lease keys/);
});

test('versions 1 to 4 reject a ui key and keep their own keys', () => {
  for (const fields of [{version: 1}, v2, v3, v4]) {
    const value = lease(`v${fields.version}`, fields);
    assert.deepEqual(validateLease(value), value);
    assert.throws(() => validateLease({...value, ui: null}), /Invalid lease keys/);
  }
});

test('version 5 round-trips and coexists on disk with versions 1 to 4', async t => {
  const home = await tmp(t);
  for (const fields of [{version: 1}, v2, v3, v4]) {
    await createLease(home, lease(`v${fields.version}`, fields));
  }
  const value = lease5('arc_tester', 'reserved', {surfaces: ['app'], evidence: null});
  await createLease(home, value);
  assert.deepEqual(await readLease(home, value.dispatchId), value);
  const running = {...value, state: 'running'};
  await writeLease(home, running, {now: Date.parse(value.updatedAt)});
  const leases = await listLeases(home);
  assert.deepEqual(leases.map(entry => entry.version), [1, 2, 3, 4, 5]);
  assert.deepEqual(leases.at(-1), running);
});

test('win32 dispatch directory rejects another SID before changing permissions and closes its fd', async t => {
  const home = await tmp(t);
  const sentinel = path.join(home, 'fd');
  await fs.writeFile(sentinel, '');
  t.mock.method(fs, 'mkdir', async () => {});
  t.mock.method(fs, 'lstat', fs.stat.bind(fs, home));
  const events = [];
  let fd, owned = false;
  const native = {
    openRoot() { return fd = openSync(sentinel, 'r'); },
    mkdir() { throw Object.assign(Error('exists'), {code: 'EEXIST'}); },
    ownerIsCurrentUser(handle) {
      assert.equal(handle, fd);
      fstatSync(handle);
      events.push('owner');
      return owned;
    },
    setPrivate(handle) {
      assert.equal(handle, fd);
      fstatSync(handle);
      events.push('private');
    },
  };
  await assert.rejects(ensureDispatchDirectory('C:/arc-test', {platform: 'win32', native}), /not owned/i);
  assert.deepEqual(events, ['owner']);
  assert.throws(() => fstatSync(fd), {code: 'EBADF'});
  owned = true;
  assert.equal(await ensureDispatchDirectory('C:/arc-test', {platform: 'win32', native}), dispatchDirectory('C:/arc-test'));
  assert.deepEqual(events, ['owner', 'owner', 'private']);
  assert.throws(() => fstatSync(fd), {code: 'EBADF'});
});

// A reader process that repeats `body` without a pause until stdin closes, then reports what it saw.
const reader = (setup, body) => `
  const argv = process.argv.slice(1);
  ${setup}
  const seen = {reads: 0, errors: []};
  let stopped = false;
  process.stdin.on('end', () => { stopped = true; }).resume();
  process.stdout.write('ready\\n');
  while (!stopped) {
    ${body}
    seen.reads += 1;
  }
  process.stdout.write(JSON.stringify(seen));
`;

// Repeats `write` for three seconds while the reader process runs; returns what both sides saw.
async function writeWhileAnotherProcessReads(t, script, args, write) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, ...args], {stdio: ['pipe', 'pipe', 'pipe']});
  t.after(() => child.kill());
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const closed = once(child, 'close');
  while (!stdout.startsWith('ready\n')) {
    assert.equal(child.exitCode, null, stderr);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const failures = [], deadline = Date.now() + 3000;
  let writes = 0;
  for (; Date.now() < deadline; writes++) {
    await write(writes, (label, run) => run().catch(error => { failures.push(`${label} ${error.code ?? error.message}`); }));
  }
  child.stdin.end();
  const [code] = await closed;
  assert.equal(code, 0, stderr);
  const seen = JSON.parse(stdout.slice('ready\n'.length));
  assert.ok(seen.reads > 0 && writes > 0, `reads ${seen.reads}, writes ${writes}`);
  assert.deepEqual(failures, [], `${failures.length} failures in ${writes} rounds`);
  return seen;
}

const libUrl = name => pathToFileURL(fileURLToPath(new URL(`../../lib/runtime/${name}`, import.meta.url))).href;

test('lease and heartbeat replacement never fails or reads as missing while another process reads them', {timeout: 60000}, async t => {
  const home = await tmp(t);
  let current = await createLease(home, lease('busy'));
  await dispatchStore.writeHeartbeat(home, 'busy', {at: 0, pid: process.pid});
  const script = reader(`
    const {readLease, readHeartbeat} = await import(argv[0]);
    let missingLease = 0, missingHeartbeat = 0;`, `
    try { if (await readLease(argv[1], 'busy') === null) missingLease += 1; }
    catch (error) { seen.errors.push(String(error.code ?? error.message)); }
    if (await readHeartbeat(argv[1], 'busy') === null) missingHeartbeat += 1;
    Object.assign(seen, {missingLease, missingHeartbeat});`);
  const seen = await writeWhileAnotherProcessReads(t, script, [libUrl('role-dispatch-store.mjs'), home], async (round, attempt) => {
    await attempt('lease', async () => { current = await writeLease(home, {...current, timeoutMinutes: 30 + round % 7}); });
    await attempt('heartbeat', () => dispatchStore.writeHeartbeat(home, 'busy', {at: round, pid: process.pid}));
  });
  assert.deepEqual({missingLease: seen.missingLease, missingHeartbeat: seen.missingHeartbeat, errors: seen.errors},
    {missingLease: 0, missingHeartbeat: 0, errors: []}, `${seen.reads} reads`);
});

test('workflow state replacement never fails, goes missing or reads as broken JSON while another process reads it', {timeout: 60000}, async t => {
  const statePath = path.join(await tmp(t), 'state.json');
  const state = revision => ({revision, filler: 'x'.repeat(4096)});
  await saveDurableState({statePath, state: state(0)});
  const script = reader(`
    const {readFile} = await import('node:fs/promises');`, `
    try { JSON.parse(await readFile(argv[0], 'utf8')); }
    catch (error) { seen.errors.push(String(error.code ?? error.message)); }`);
  const seen = await writeWhileAnotherProcessReads(t, script, [statePath], async (round, attempt) => {
    await attempt('state', () => saveDurableState({statePath, state: state(round + 1)}));
  });
  assert.deepEqual(seen.errors, [], `${seen.errors.length} of ${seen.reads} reads failed`);
});

// The win32 branch runs on every host: the folder handle is a real fd so that closing it can be observed.
function replaceNative(t, fail) {
  const calls = [], opened = [];
  const native = {
    openRoot(directory) { calls.push(['openRoot', directory]); const fd = openSync(fileURLToPath(import.meta.url), 'r'); opened.push(fd); return fd; },
    rename(...args) { calls.push(['rename', ...args]); if (fail) throw fail; },
  };
  return {calls, opened, options: {platform: 'win32', native}};
}

for (const [name, run] of [['replaceFile', (...args) => hostNative.replaceFile(...args)], ['replaceFileSync', async (...args) => hostNative.replaceFileSync(...args)]]) {
  test(`${name} renames within the open folder handle on win32 and closes it`, async t => {
    const {calls, opened, options} = replaceNative(t);
    await run('C:\\state\\.a.tmp', 'C:\\state\\a.json', options);
    assert.deepEqual(calls, [['openRoot', 'C:\\state'], ['rename', opened[0], '.a.tmp', opened[0], 'a.json']]);
    assert.throws(() => fstatSync(opened[0]), {code: 'EBADF'});
  });

  test(`${name} keeps the native error code and closes the folder handle on failure`, async t => {
    const {opened, options} = replaceNative(t, Object.assign(Error('denied'), {code: 'EACCES'}));
    await assert.rejects(run('C:\\state\\.a.tmp', 'C:\\state\\a.json', options), {code: 'EACCES'});
    assert.throws(() => fstatSync(opened[0]), {code: 'EBADF'});
  });

  test(`${name} refuses a replacement across folders on win32`, async t => {
    const {calls, options} = replaceNative(t);
    await assert.rejects(run('C:\\other\\.a.tmp', 'C:\\state\\a.json', options), {code: 'EXDEV'});
    assert.deepEqual(calls, []);
  });

  test(`${name} uses the Node rename on POSIX`, async t => {
    const home = await tmp(t), source = path.join(home, 'source'), target = path.join(home, 'target');
    await fs.writeFile(source, 'next');
    await fs.writeFile(target, 'previous');
    const native = {openRoot: () => assert.fail('native folder open'), rename: () => assert.fail('native rename')};
    await run(source, target, {platform: 'linux', native});
    assert.equal(await fs.readFile(target, 'utf8'), 'next');
  });
}

const failingAcquire = (codes, released) => {
  let attempts = 0;
  const acquire = async () => {
    const code = codes[Math.min(attempts++, codes.length - 1)];
    if (code) throw Object.assign(Error(`open ${code}`), {code});
    return async () => { released.push(true); return true; };
  };
  return {acquire, attempts: () => attempts};
};

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`win32 retries ${code} from lock creation while the previous lock is being removed`, async () => {
    const released = [], lock = failingAcquire([code, code, null], released);
    assert.equal(await withRoutingLock('C:\\state', () => 'done', {retryMs: 5000, platform: 'win32', acquire: lock.acquire}), 'done');
    assert.equal(lock.attempts(), 3);
    assert.equal(released.length, 1);
  });
}

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`win32 lock creation that keeps failing with ${code} ends as ARC_HOST_SANDBOX after the time limit`, async () => {
    const lock = failingAcquire([code], []), started = Date.now();
    await assert.rejects(withRoutingLock('C:\\state', () => assert.fail('ran without a lock'), {retryMs: 120, platform: 'win32', acquire: lock.acquire}), {code: 'ARC_HOST_SANDBOX'});
    assert.ok(lock.attempts() > 1, `${lock.attempts()} attempts`);
    assert.ok(Date.now() - started >= 120);
  });
}

test('POSIX lock creation does not retry a denial', async () => {
  const lock = failingAcquire(['EPERM', null], []);
  await assert.rejects(withRoutingLock('/state', () => 'done', {retryMs: 5000, platform: 'linux', acquire: lock.acquire}), {code: 'ARC_HOST_SANDBOX'});
  assert.equal(lock.attempts(), 1);
});

test('win32 does not retry a lock initialization failure', async () => {
  const lock = failingAcquire(['ARC_ROUTING_LOCK_INITIALIZATION', null], []);
  await assert.rejects(withRoutingLock('C:\\state', () => 'done', {retryMs: 5000, platform: 'win32', acquire: lock.acquire}), {code: 'ARC_ROUTING_LOCK_INITIALIZATION'});
  assert.equal(lock.attempts(), 1);
});
