import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openRoot } from '../../lib/safe-fs/index.mjs';
import { loadNative, openNoFollowSync } from '../../lib/safe-fs/native.mjs';
import * as runtime from '../../lib/runtime/host-native.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const exports = ['currentOwner', 'isOwnedByCurrentUser', 'setPrivate', 'aclDigest', 'copySecurity'];
const posix = { skip: process.platform === 'win32' };
const win32 = { skip: process.platform !== 'win32' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-owner-'));
  const descriptors = [];
  t.after(async () => {
    for (const fd of descriptors.reverse()) fs.closeSync(fd);
    await removeTree(root);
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

const powershell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';

function sddl(filename) {
  return execFileSync(powershell, [
    '-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $path = $env:ARC_TEST_ACL_PATH
      if ([System.IO.Directory]::Exists($path)) {
        $entry = [System.IO.DirectoryInfo]::new($path)
      } else {
        $entry = [System.IO.FileInfo]::new($path)
      }
      $sections = [System.Security.AccessControl.AccessControlSections]::Owner -bor
                  [System.Security.AccessControl.AccessControlSections]::Access
      $entry.GetAccessControl($sections).GetSecurityDescriptorSddlForm($sections)
    `,
  ], { encoding: 'utf8', env: { ...process.env, ARC_TEST_ACL_PATH: filename } }).trim();
}

function assertMatchingDigests(actual, actualPath, expected, expectedPath) {
  assert.equal(actual, expected, actual === expected ? undefined :
    `ACL digest mismatch (${actual} !== ${expected})\n${actualPath}: ${sddl(actualPath)}\n${expectedPath}: ${sddl(expectedPath)}`);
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

function accessError(filename, access) {
  const output = execFileSync(powershell, [
    '-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class ArcTestFileAccess {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(string path, uint access, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);
    public static int Error(string path, uint access) {
        using (var handle = CreateFileW(path, access, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
            return handle.IsInvalid ? Marshal.GetLastWin32Error() : 0;
        }
    }
}
'@
      [ArcTestFileAccess]::Error($env:ARC_TEST_ACL_PATH, ${access})
    `,
  ], { encoding: 'utf8', env: { ...process.env, ARC_TEST_ACL_PATH: filename } });
  assert.match(output.trim(), /^\d+$/);
  return Number(output.trim());
}

function modifyOnlyParent(root, native, existing, run) {
  const parent = path.join(root, 'restricted');
  fs.mkdirSync(parent);
  const user = '*' + native.currentUserSid();
  icacls(parent, '/setowner', user);
  for (const name of existing) {
    const filename = path.join(parent, name);
    fs.writeFileSync(filename, name);
    icacls(filename, '/setowner', user);
  }
  try {
    execFileSync(powershell, [
      '-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        $directory = [System.IO.DirectoryInfo]::new($env:ARC_TEST_ACL_PATH)
        $security = $directory.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
        $modify = [int]([System.Security.AccessControl.FileSystemRights]::Modify -bor
                       [System.Security.AccessControl.FileSystemRights]::Synchronize)
        $sddl = 'D:P(A;OICI;0x{0:x};;;{1})' -f $modify, $env:ARC_TEST_ACL_SID
        $security.SetSecurityDescriptorSddlForm($sddl, [System.Security.AccessControl.AccessControlSections]::Access)
        $directory.SetAccessControl($security)
      `,
    ], { env: { ...process.env, ARC_TEST_ACL_PATH: parent, ARC_TEST_ACL_SID: user.slice(1) } });
    assert.deepEqual(aceRights(parent), [':(OI)(CI)(M)']);
    for (const name of existing) icacls(path.join(parent, name), '/reset');
    for (const filename of [parent, ...existing.map(name => path.join(parent, name))]) {
      assert.equal(accessError(filename, 0x20000), 0, `READ_CONTROL must succeed for ${filename}`);
      assert.equal(accessError(filename, 0x80000), 5, `WRITE_OWNER must be denied for ${filename}`);
    }
    const fd = native.openRoot(parent);
    try {
      run(parent, fd);
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    icacls(parent, '/grant:r', user + ':(OI)(CI)F');
    icacls(parent, '/inheritance:e');
  }
}

test('win32 private mkdir works below a modify-only parent', win32, t => {
  const { root } = fixture(t);
  const native = loadNative();
  modifyOnlyParent(root, native, [], (parent, fd) => {
    assert.doesNotThrow(() => native.mkdir(fd, 'private', 0o700));
    assert.ok(fs.statSync(path.join(parent, 'private')).isDirectory());
  });
});

test('win32 private file creation works below a modify-only parent', win32, t => {
  const { root, open } = fixture(t);
  const native = loadNative();
  modifyOnlyParent(root, native, [], parent => {
    const filename = path.join(parent, 'private');
    const { O_RDWR, O_CREAT, O_EXCL } = fs.constants;
    const fd = openNoFollowSync(filename, O_RDWR | O_CREAT | O_EXCL, 0o600);
    try {
      fs.writeFileSync(fd, 'private');
    } finally {
      fs.closeSync(fd);
    }
    assert.equal(native.ownerIsCurrentUser(open(filename)), true);
  });
});

test('win32 setPrivate works on a same-owner file without WRITE_OWNER', win32, t => {
  const { root, open } = fixture(t);
  const native = loadNative();
  modifyOnlyParent(root, native, ['private'], parent => {
    const fd = open(path.join(parent, 'private'));
    assert.equal(native.ownerIsCurrentUser(fd), true);
    const before = native.aclDigest(fd);
    assert.doesNotThrow(() => native.setPrivate(fd));
    assert.notEqual(native.aclDigest(fd), before);
  });
});

test('win32 copySecurity works on a same-owner file without WRITE_OWNER', win32, t => {
  const { root, open } = fixture(t);
  const native = loadNative();
  const sourcePath = path.join(root, 'source');
  const source = openNoFollowSync(sourcePath, fs.constants.O_CREAT | fs.constants.O_EXCL |
    fs.constants.O_RDWR, 0o600);
  try {
    assert.equal(native.ownerIsCurrentUser(source), true);
    modifyOnlyParent(root, native, ['destination'], parent => {
      const destinationPath = path.join(parent, 'destination');
      const destination = open(destinationPath);
      assert.equal(native.ownerIsCurrentUser(destination), true);
      assert.notEqual(native.aclDigest(destination), native.aclDigest(source));
      assert.doesNotThrow(() => native.copySecurity(source, destination));
      assertMatchingDigests(native.aclDigest(destination), destinationPath, native.aclDigest(source), sourcePath);
    });
  } finally {
    fs.closeSync(source);
  }
});

function aceRights(filename) {
  return icacls(filename).match(/:\([^)\r\n]+\)[^\r\n]*/g)?.map(ace => ace.trim());
}

test('runtime: win32 recursive mkdir creates missing directories relative to their parents', async t => {
  const { root } = fixture(t);
  const filename = path.join(root, 'fd');
  fs.writeFileSync(filename, '');
  const base = 'C:\\base';
  const parent = base + '\\parent';
  const child = parent + '\\child';
  const existing = new Set([base]);
  const calls = [];
  let fd;
  let opened;
  const options = { platform: 'win32', native: {
    openRoot(directory) {
      calls.push(['open', directory]);
      if (fd !== undefined) assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
      if (!existing.has(directory)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      opened = directory;
      return fd = fs.openSync(filename, 'r');
    },
    mkdir(parentFd, name, mode) {
      calls.push(['mkdir', opened, name, mode]);
      assert.equal(parentFd, fd);
      fs.fstatSync(parentFd);
      const directory = path.win32.join(opened, name);
      if (existing.has(directory)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      existing.add(directory);
    },
  } };
  await runtime.mkdirPrivate(child, { recursive: true }, options);
  assert.deepEqual(calls, [
    ['open', parent], ['open', base], ['mkdir', base, 'parent', 0o700],
    ['open', parent], ['mkdir', parent, 'child', 0o700],
  ]);
  assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
  await runtime.mkdirPrivate(child, { recursive: true }, options);
  assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
  await assert.rejects(runtime.mkdirPrivate(child, {}, options), { code: 'EEXIST' });
  assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
});

test('runtime: win32 mkdir closes the parent fd on failure', async t => {
  const { root } = fixture(t);
  const filename = path.join(root, 'fd');
  fs.writeFileSync(filename, '');
  let fd;
  const failure = Object.assign(new Error('denied'), { code: 'EACCES' });
  const options = { platform: 'win32', native: {
    openRoot() { return fd = fs.openSync(filename, 'r'); },
    mkdir() { throw failure; },
  } };
  await assert.rejects(runtime.mkdirPrivate('C:\\parent\\child', { recursive: true }, options),
    error => error === failure);
  assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
});

test('runtime: POSIX mkdirPrivate uses mode 0700 and preserves existing directories', posix, async t => {
  const { root } = fixture(t);
  const parent = path.join(root, 'parent');
  const directory = path.join(parent, 'child');
  await runtime.mkdirPrivate(directory, { recursive: true });
  for (const entry of [parent, directory]) {
    assert.equal(fs.statSync(entry).mode & 0o777, 0o700 & ~process.umask());
  }
  await assert.rejects(runtime.mkdirPrivate(directory), { code: 'EEXIST' });
  fs.chmodSync(directory, 0o755);
  await runtime.mkdirPrivate(directory, { recursive: true });
  assert.equal(fs.statSync(directory).mode & 0o777, 0o755);
});

test('runtime: win32 mkdirPrivate sets owner and two ACEs and directory identity survives rename', win32, async t => {
  const { root } = fixture(t);
  const options = { native: buildNative() };
  const directory = path.join(root, 'private');
  const renamed = path.join(root, 'renamed');
  await runtime.mkdirPrivate(directory, {}, options);
  const fd = runtime.openDirectoryNoFollowSync(directory, options);
  try {
    assert.equal(runtime.isOwnedByCurrentUser(fd, options), true);
  } finally {
    fs.closeSync(fd);
  }
  assert.deepEqual(aceRights(directory), [':(OI)(CI)(F)', ':(OI)(CI)(F)']);
  const identity = runtime.directoryIdentity(directory, options);
  assert.equal(typeof identity.dev, 'bigint');
  assert.equal(typeof identity.ino, 'bigint');
  fs.renameSync(directory, renamed);
  await runtime.mkdirPrivate(directory, {}, options);
  assert.deepEqual(runtime.directoryIdentity(renamed, options), identity);
  assert.notDeepEqual(runtime.directoryIdentity(directory, options), identity);
});

test('win32 private directory ACEs inherit to children', win32, t => {
  const { root } = fixture(t);
  const native = loadNative();
  const directory = path.join(root, 'private');
  const existing = path.join(directory, 'existing.txt');
  const fresh = path.join(directory, 'fresh.txt');
  fs.mkdirSync(directory);
  fs.writeFileSync(existing, 'existing');
  const fd = native.openRoot(directory);
  try {
    native.setPrivate(fd);
  } finally {
    fs.closeSync(fd);
  }

  fs.writeFileSync(fresh, 'fresh');
  assert.equal(fs.readFileSync(existing, 'utf8'), 'existing');
  assert.equal(fs.readFileSync(fresh, 'utf8'), 'fresh');
  assert.deepEqual(aceRights(directory), [':(OI)(CI)(F)', ':(OI)(CI)(F)']);
  assert.deepEqual(aceRights(fresh), [':(I)(F)', ':(I)(F)']);
});

for (const directory of [false, true]) {
  test(`win32 private ${directory ? 'directory' : 'file'} creation matches setPrivate security`, win32, t => {
    const { root } = fixture(t);
    const native = loadNative();
    icacls(root, '/grant', '*S-1-5-32-545:(OI)(CI)(RX)');
    const reference = path.join(root, 'reference');
    const created = path.join(root, 'created');
    const parent = native.openRoot(root);
    let referenceFd, createdFd;
    try {
      if (directory) {
        fs.mkdirSync(reference);
        native.mkdir(parent, 'created', 0o700);
        referenceFd = native.openRoot(reference);
        createdFd = native.openRoot(created);
      } else {
        fs.writeFileSync(reference, '');
        referenceFd = openNoFollowSync(reference, fs.constants.O_RDONLY);
        createdFd = openNoFollowSync(created, fs.constants.O_RDWR | fs.constants.O_CREAT |
          fs.constants.O_EXCL, 0o600);
      }
      assert.match(icacls(reference), /:\(I\)(?:\(OI\)\(CI\))?\(RX\)/);
      native.setPrivate(referenceFd);
      assert.equal(native.ownerIsCurrentUser(createdFd), true);
      const rights = aceRights(created);
      assert.equal(rights?.length, 2);
      for (const ace of rights) assert.match(ace, /^:(?:\(OI\)\(CI\))?\(F\)$/);
      assertMatchingDigests(native.aclDigest(createdFd), created, native.aclDigest(referenceFd), reference);
    } finally {
      if (createdFd !== undefined) fs.closeSync(createdFd);
      if (referenceFd !== undefined) fs.closeSync(referenceFd);
      fs.closeSync(parent);
    }
  });
}

test('win32 ACL digest distinguishes DACL protection with identical ACEs', win32, t => {
  const { root, open } = fixture(t);
  const native = loadNative();
  const user = '*' + native.currentUserSid();
  const parent = path.join(root, 'parent');
  fs.mkdirSync(parent);
  const filename = path.join(parent, 'file');
  const created = openNoFollowSync(filename, fs.constants.O_RDWR | fs.constants.O_CREAT |
    fs.constants.O_EXCL, 0o600);
  fs.closeSync(created);

  // No ACE on this parent can be inherited when protection is removed from the file.
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $directory = [System.IO.DirectoryInfo]::new($env:ARC_TEST_ACL_PATH)
    $access = [System.Security.AccessControl.AccessControlSections]::Access
    $security = $directory.GetAccessControl($access)
    $security.SetSecurityDescriptorSddlForm(('D:P(A;;FA;;;{0})' -f $env:ARC_TEST_ACL_SID), $access)
    $directory.SetAccessControl($security)
  `], { env: { ...process.env, ARC_TEST_ACL_PATH: parent, ARC_TEST_ACL_SID: user.slice(1) } });

  const fd = open(filename);
  const protectedSddl = sddl(filename);
  const digest = native.aclDigest(fd);
  icacls(filename, '/inheritance:e');
  const unprotectedSddl = sddl(filename);
  assert.match(protectedSddl, /D:P(?:AI)?\(/);
  assert.match(unprotectedSddl, /D:(?:AI)?\(/);
  assert.equal(unprotectedSddl.replace(/D:AI(?=\()/, 'D:'),
    protectedSddl.replace(/D:P(?:AI)?(?=\()/, 'D:'));
  assert.notEqual(native.aclDigest(fd), digest);
});

const privateDir = () => import('../../lib/safe-fs/private-dir.mjs');

test('private-dir exports the private folder and file helpers', async () => {
  const api = await privateDir();
  for (const name of ['isPrivate', 'ensurePrivateDirectory', 'writePrivateFileAtomic', 'renameInDirectory']) {
    assert.equal(typeof api[name], 'function', name);
  }
});

function privateState(api, filename) {
  const parent = openRoot(path.dirname(filename), { native: buildNative() });
  try {
    const name = path.basename(filename);
    const handle = fs.statSync(filename).isDirectory() ? parent.openDir(name) : parent.openFile(name);
    try {
      return api.isPrivate(handle);
    } finally {
      handle.close();
    }
  } finally {
    parent.close();
  }
}

test('win32 ensurePrivateDirectory creates and narrows a private directory', win32, async t => {
  const { root } = fixture(t);
  const api = await privateDir();
  icacls(root, '/grant', '*S-1-5-32-545:(OI)(CI)(RX)');
  const created = path.join(root, 'created');
  api.ensurePrivateDirectory(created);
  api.ensurePrivateDirectory(created);
  assert.equal(privateState(api, created), true);

  const existing = path.join(root, 'existing');
  fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, 'child'), 'value');
  assert.equal(privateState(api, existing), false);
  api.ensurePrivateDirectory(existing);
  assert.equal(privateState(api, existing), true);
  assert.deepEqual(aceRights(path.join(existing, 'child')), [':(I)(F)', ':(I)(F)']);
});

test('win32 ensurePrivateDirectory rejects files, links and missing parents', win32, async t => {
  const { root } = fixture(t);
  const api = await privateDir();
  const file = path.join(root, 'file');
  fs.writeFileSync(file, 'value');
  assert.throws(() => api.ensurePrivateDirectory(file), { code: 'ENOTDIR' });
  assert.throws(() => api.ensurePrivateDirectory(path.join(root, 'missing', 'leaf')), { code: 'ENOENT' });
  assert.equal(fs.existsSync(path.join(root, 'missing')), false);
  const target = path.join(root, 'target');
  fs.mkdirSync(target);
  const before = sddl(target);
  for (const [name, type] of [['junction', 'junction'], ['symbolic', 'dir']]) {
    fs.symlinkSync(target, path.join(root, name), type);
    assert.throws(() => api.ensurePrivateDirectory(path.join(root, name)), { code: 'ELOOP' });
  }
  assert.equal(sddl(target), before);
});

test('win32 writePrivateFileAtomic replaces privately and removes its temporary file', win32, async t => {
  const { root } = fixture(t);
  const api = await privateDir();
  const directory = path.join(root, 'private');
  api.ensurePrivateDirectory(directory);
  const filename = path.join(directory, 'token');
  fs.writeFileSync(filename, 'previous and longer');
  api.writePrivateFileAtomic(directory, 'token', Buffer.from('first'));
  assert.equal(fs.readFileSync(filename, 'utf8'), 'first');
  api.writePrivateFileAtomic(directory, 'token', Buffer.from('second'));
  assert.equal(fs.readFileSync(filename, 'utf8'), 'second');
  assert.equal(privateState(api, filename), true);
  assert.deepEqual(fs.readdirSync(directory), ['token']);

  fs.mkdirSync(path.join(directory, 'occupied'));
  assert.throws(() => api.writePrivateFileAtomic(directory, 'occupied', Buffer.from('value')));
  assert.deepEqual(fs.readdirSync(directory).sort(), ['occupied', 'token']);
});

test('win32 renameInDirectory replaces a file that is still open', win32, async t => {
  const { root } = fixture(t);
  const api = await privateDir();
  const filename = path.join(root, 'log');
  const target = filename + '.1';
  fs.writeFileSync(filename, 'second');
  fs.writeFileSync(target, 'first');
  const held = fs.openSync(target, 'a');
  t.after(() => fs.closeSync(held));
  api.renameInDirectory(root, 'log', 'log.1');
  assert.equal(fs.readFileSync(target, 'utf8'), 'second');
  assert.deepEqual(fs.readdirSync(root), ['log.1']);
});
