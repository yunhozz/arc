import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './fixtures/remove-tree.mjs';

const failure = code => Object.assign(new Error(code), {code});

// A removal that throws the queued errors and then succeeds, on a clock only wait() moves.
function scripted(errors) {
  let time = 0;
  const calls = [];
  return {calls, options: {
    rm: async directory => { calls.push(directory); const error = errors(calls.length); if (error) throw error; },
    now: () => time,
    wait: async ms => { time += ms; },
  }};
}

for (const code of ['EBUSY', 'ENOTEMPTY', 'EPERM']) {
  test(`win32 retries ${code} until the folder is removed`, async () => {
    const {calls, options} = scripted(call => call < 4 && failure(code));
    await removeTree('dir', {platform: 'win32', ...options});
    assert.deepEqual(calls, ['dir', 'dir', 'dir', 'dir']);
  });
}

test('win32 throws the original error once the time limit has passed', async () => {
  const first = failure('EBUSY');
  const {calls, options} = scripted(call => call === 1 ? first : failure('EBUSY'));
  await assert.rejects(removeTree('dir', {platform: 'win32', ...options}), error => error === first);
  assert.ok(calls.length > 1);
  assert.ok(options.now() >= 5000 && options.now() < 6000, String(options.now()));
});

test('win32 throws any other error at once', async () => {
  const denied = failure('EACCES');
  const {calls, options} = scripted(() => denied);
  await assert.rejects(removeTree('dir', {platform: 'win32', ...options}), error => error === denied);
  assert.equal(calls.length, 1);
});

test('POSIX does not retry', async () => {
  for (const platform of ['darwin', 'linux']) {
    const busy = failure('EBUSY');
    const {calls, options} = scripted(() => busy);
    await assert.rejects(removeTree('dir', {platform, ...options}), error => error === busy);
    assert.equal(calls.length, 1);
  }
});

test('the default removal takes a whole tree and accepts a missing folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-remove-tree-'));
  fs.mkdirSync(path.join(root, 'a', 'b'), {recursive: true});
  fs.writeFileSync(path.join(root, 'a', 'b', 'file'), 'x');
  await removeTree(root);
  assert.equal(fs.existsSync(root), false);
  await removeTree(root);
});
