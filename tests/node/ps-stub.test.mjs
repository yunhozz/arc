import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {accessSync, constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {processAlive, processStartTime} from '../../lib/runtime/role-supervisor.mjs';

const stub = fileURLToPath(new URL('../fixtures/bin/ps', import.meta.url));
const posixOnly = {skip: process.platform === 'win32' && 'POSIX ps stub: win32 reads the native process table, not ps'};

test('ps stub is executable', posixOnly, () => {
  accessSync(stub, constants.X_OK);
});

const runPs = (...args) => spawnSync(process.execPath, [stub, ...args], {encoding: 'utf8', env: {...process.env, NODE_NO_WARNINGS: '1'}});

test('ps stub reports a stable identity for a live PID', posixOnly, () => {
  const result = runPs('-o', 'lstart=', '-p', String(process.pid));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `stub ${process.pid}\n`);
});

test('processStartTime runs the ps stub through the node shim', posixOnly, async () => {
  const {psStubPath, withPath} = await import('./fixtures/ps-stub.mjs');
  const identity = await withPath(psStubPath('/usr/bin:/bin'), () => processStartTime(process.pid));
  assert.equal(identity, `stub ${process.pid}`);
});

test('ps stub fails for a nonexistent PID', posixOnly, () => {
  const result = runPs('-o', 'lstart=', '-p', '2147483000');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
});

test('ps stub rejects unsupported arguments', posixOnly, () => {
  const result = runPs('-axo', 'pid=,command=');
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stderr, 'ps stub: unsupported arguments\n');
});

test('psStubPath puts the stub and node shim before the base PATH', posixOnly, async () => {
  const {NODE_SHIM_DIR, psStubPath} = await import('./fixtures/ps-stub.mjs');
  const base = '/usr/bin:/bin';
  assert.equal(psStubPath(base), [path.dirname(stub), NODE_SHIM_DIR, base].join(path.delimiter));
});

test('installPsStub prepends the stub and node shim only once', posixOnly, async () => {
  const {NODE_SHIM_DIR, installPsStub, withPath} = await import('./fixtures/ps-stub.mjs');
  const base = '/usr/bin:/bin';
  await withPath(base, () => {
    const expected = [path.dirname(stub), NODE_SHIM_DIR, base].join(path.delimiter);
    installPsStub();
    assert.equal(process.env.PATH, expected);
    installPsStub();
    assert.equal(process.env.PATH, expected);
  });
});

const FILETIME = '133800000000000000';
const winNative = rows => ({processTable: () => rows});
const win32 = native => ({platform: 'win32', native});

test('T5b-process-table: win32 processStartTime returns the FILETIME decimal string from processTable', () => {
  const native = winNative([
    {pid: 4242, ppid: 4, startTime: FILETIME, ownerSid: 'S-1-5-21-1'},
    {pid: 4243, ppid: 4, startTime: null, ownerSid: null},
  ]);
  assert.equal(processStartTime(4242, win32(native)), FILETIME);
  assert.equal(processStartTime(99999, win32(native)), null, 'a pid missing from the table has no start time');
  assert.equal(processStartTime(4243, win32(native)), null, 'a row without a start time yields null');
  assert.equal(processStartTime(0, win32(native)), null);
  assert.equal(processStartTime(4242, win32({processTable() { throw Error('native failure'); }})), null);
});

test('T5b-process-table: a row without a start time is never treated as the recorded process', () => {
  const native = winNative([
    {pid: 4242, ppid: 4, startTime: FILETIME, ownerSid: null},
    {pid: 4243, ppid: 4, startTime: null, ownerSid: null},
  ]);
  assert.equal(processAlive({pid: 4242, startTime: FILETIME}, win32(native)), true);
  assert.equal(processAlive({pid: 4242, startTime: '133800000000000001'}, win32(native)), false, 'a reused pid does not match');
  assert.equal(processAlive({pid: 4243, startTime: FILETIME}, win32(native)), false);
  assert.equal(processAlive({pid: 4243, startTime: null}, win32(native)), false, 'null never matches null');
});
