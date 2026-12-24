import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as api from '../../lib/safe-fs/path-model.mjs';
import * as runtime from '../../lib/runtime/host-path.mjs';
import { TargetConfigurationError } from '../../lib/installer/target-errors.mjs';

test('posix split and join match existing behavior', () => {
  assert.equal(api.hostSepFor('darwin'), '/');
  assert.deepEqual(api.splitHostPath('/a//b/', 'darwin'), { root: '/', parts: ['a', 'b'] });
  assert.equal(api.joinHostPath('/', ['a', 'b'], 'darwin'), '/a/b');
  assert.equal(api.joinHostPath('/', [], 'darwin'), '/');
  assert.throws(() => api.splitHostPath('/a/../b', 'darwin'), /Unsafe destination component/);
});

test('win32 normalizes forward slashes, trailing separators and drive case', () => {
  assert.equal(api.hostSepFor('win32'), '\\');
  assert.deepEqual(api.splitHostPath('c:/Users/x/', 'win32'), { root: 'C:\\', parts: ['Users', 'x'] });
  assert.equal(api.joinHostPath('C:\\', ['Users', 'x'], 'win32'), path.win32.join('C:\\Users', 'x'));
});

test('win32 rejects UNC, device and drive-relative forms', () => {
  for (const value of ['\\\\server\\share\\a', '\\\\?\\C:\\a', '\\\\.\\C:\\a', '\\??\\C:\\a', 'C:foo', 'foo\\bar']) {
    assert.throws(() => api.splitHostPath(value, 'win32'), error =>
      error instanceof TargetConfigurationError && error.message === 'Unsafe destination component' &&
      error.cause?.code === 'ARC_UNSAFE_HOST_PATH');
    assert.throws(() => runtime.splitHostPath(value, 'win32'), { code: 'ARC_UNSAFE_HOST_PATH' });
  }
});

test('win32 rejects forbidden components', () => {
  for (const value of ['', 'a:b', 'a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', 'a/b', 'a\\b',
    'a\u0001b', 'name.', 'name ', 'CON', 'con.txt', 'Lpt9', 'COM1.log', '.', '..']) {
    assert.throws(() => api.assertHostComponent(value, 'win32'), TargetConfigurationError, JSON.stringify(value));
  }
  for (const value of ['CONSOLE', 'COM0', 'LPT10']) assert.equal(api.assertHostComponent(value, 'win32'), value);
});

test('accepts non-ASCII components', () => {
  assert.equal(api.splitHostPath('C:\\Users\\홍길동\\.claude', 'win32').parts[1], '홍길동');
});

test('isWithinHostPath is component-exact', () => {
  assert.equal(api.isWithinHostPath('/a', '/a', 'darwin'), true);
  assert.equal(api.isWithinHostPath('/a', '/a/b', 'darwin'), true);
  assert.equal(api.isWithinHostPath('/a', '/ab', 'darwin'), false);
  assert.equal(api.isWithinHostPath('C:\\Users\\x', 'C:\\Users\\x\\y', 'win32'), true);
  assert.equal(api.isWithinHostPath('C:\\Users\\x', 'D:\\Users\\x\\y', 'win32'), false);
  assert.equal(api.isWithinHostPath('C:\\Users\\x', 'C:\\Users\\X\\y', 'win32'), false);
});

test('isHostRoot detects drive and posix roots', () => {
  assert.equal(api.isHostRoot('C:\\', 'win32'), true);
  assert.equal(api.isHostRoot('/', 'darwin'), true);
  assert.equal(api.isHostRoot('C:\\Users', 'win32'), false);
});
