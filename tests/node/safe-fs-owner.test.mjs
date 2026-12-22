import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openRoot } from '../../lib/safe-fs/index.mjs';
import { loadNative, openNoFollowSync } from '../../lib/safe-fs/native.mjs';

const exports = ['currentOwner', 'isOwnedByCurrentUser', 'setPrivate', 'aclDigest', 'copySecurity'];
const posix = { skip: process.platform === 'win32' };
const win32 = { skip: process.platform !== 'win32' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-owner-'));
  const descriptors = [];
  t.after(() => {
    for (const fd of descriptors.reverse()) fs.closeSync(fd);
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    open(filename, options) {
      const fd = openNoFollowSync(filename, fs.constants.O_RDONLY, undefined, options);
      descriptors.push(fd);
      return fd;
    },
  };
}

function buildNative() {
  return loadNative({ artifactDirectory: 'build/native' });
}

function icacls(...args) {
  return execFileSync('C:\\Windows\\System32\\icacls.exe', args, { encoding: 'utf8' });
}

for (const [label, modulePath] of [
  ['lib', '../../lib/safe-fs/owner.mjs'],
  ['runtime', '../../lib/runtime/host-native.mjs'],
]) {
  function ownerTest(name, options, run) {
    test(`${label}: ${name}`, options, async t => {
      const api = await import(modulePath).catch(error => {
        if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url === new URL(modulePath, import.meta.url).href) {
          assert.fail(`Missing C3 module: ${modulePath}`);
        }
        throw error;
      });
      for (const name of exports) assert.equal(typeof api[name], 'function', name);
      run(api, t);
    });
  }

  ownerTest('posix currentOwner keeps euid and real uid', posix, api => {
    assert.equal(api.currentOwner(), process.geteuid());
    assert.equal(api.currentOwner({ real: true }), process.getuid());
  });

  ownerTest('posix ownership compares fstat uid', posix, (api, t) => {
    const { root, open } = fixture(t);
    const fd = open(root);
    assert.equal(api.isOwnedByCurrentUser(fd), fs.fstatSync(fd).uid === process.geteuid());
  });

  ownerTest('posix setPrivate applies 0o700 and 0o600 defaults', posix, (api, t) => {
    const { root, open } = fixture(t);
    const filename = path.join(root, 'file');
    fs.writeFileSync(filename, '');
    const directory = open(root);
    const file = open(filename);
    api.setPrivate(directory, 0o755);
    assert.equal(fs.fstatSync(directory).mode & 0o777, 0o755);
    api.setPrivate(directory);
    assert.equal(fs.fstatSync(directory).mode & 0o777, 0o700);
    api.setPrivate(file);
    assert.equal(fs.fstatSync(file).mode & 0o777, 0o600);
  });

  ownerTest('posix aclDigest is null', posix, (api, t) => {
    const { root, open } = fixture(t);
    assert.equal(api.aclDigest(open(root)), null);
  });

  ownerTest('posix copySecurity is unsupported', posix, (api, t) => {
    const { root, open } = fixture(t);
    const fd = open(root);
    assert.throws(() => api.copySecurity(fd, fd), { code: 'ARC_UNSUPPORTED_RUNTIME' });
  });

  ownerTest('win32 currentOwner is the TokenUser SID', win32, api => {
    const native = buildNative();
    assert.match(api.currentOwner({ native }), /^S-1-5-21-/);
    assert.equal(api.currentOwner({ real: true, native }), native.currentUserSid());
  });

  ownerTest('win32 setPrivate yields a protected two-ACE DACL', win32, (api, t) => {
    const { root, open } = fixture(t);
    const options = { native: buildNative() };
    const filename = path.join(root, 'private');
    fs.writeFileSync(filename, '');
    const fd = open(filename, options);
    if (process.env.CI) assert.equal(api.isOwnedByCurrentUser(fd, options), false);
    const before = api.aclDigest(fd, options);
    api.setPrivate(fd, undefined, options);
    assert.equal(api.isOwnedByCurrentUser(fd, options), true);
    const digest = api.aclDigest(fd, options);
    assert.match(digest, /^[a-f\d]{64}$/i);
    assert.notEqual(digest, before);
    api.setPrivate(fd, undefined, options);
    assert.equal(api.aclDigest(fd, options), digest);
    const output = icacls(filename);
    assert.doesNotMatch(output, /\(I\)/);
    assert.deepEqual(output.match(/:\([^\r\n]+$/gm), [':(F)', ':(F)']);
  });

  ownerTest('win32 ownership rejects a file owned by Administrators', win32, (api, t) => {
    const { root, open } = fixture(t);
    const options = { native: buildNative() };
    const filename = path.join(root, 'admin');
    fs.writeFileSync(filename, '');
    icacls(filename, '/setowner', '*S-1-5-32-544');
    assert.equal(api.isOwnedByCurrentUser(open(filename, options), options), false);
  });

  ownerTest('win32 copySecurity preserves an explicit ACL', win32, (api, t) => {
    const { root, open } = fixture(t);
    const options = { native: buildNative() };
    const source = path.join(root, 'source');
    const destination = path.join(root, 'destination');
    fs.writeFileSync(source, '');
    fs.writeFileSync(destination, '');
    const srcFd = open(source, options);
    const dstFd = open(destination, options);
    api.setPrivate(srcFd, undefined, options);
    icacls(source, '/grant', '*S-1-5-32-545:(R)');
    const digest = api.aclDigest(srcFd, options);
    assert.notEqual(api.aclDigest(dstFd, options), digest);
    api.copySecurity(srcFd, dstFd, options);
    assert.equal(api.aclDigest(dstFd, options), digest);
    assert.equal(api.isOwnedByCurrentUser(dstFd, options), true);
  });
}

test('owner.mjs accepts a safe-fs Handle', async t => {
  const { root } = fixture(t);
  const api = await import('../../lib/safe-fs/owner.mjs');
  const directory = openRoot(root, { native: buildNative() });
  try {
    const file = directory.openFile('private', { createExclusive: true });
    try {
      api.setPrivate(file);
      assert.equal(api.isOwnedByCurrentUser(file), true);
    } finally {
      file.close();
    }
  } finally {
    directory.close();
  }
});
