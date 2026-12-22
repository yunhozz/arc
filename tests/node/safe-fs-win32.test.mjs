import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { loadNative, openNoFollowSync } from '../../lib/safe-fs/native.mjs';

function windowsTest(name, run) {
  test(name, { skip: process.platform !== 'win32' }, t => {
    const native = loadNative({ artifactDirectory: 'build/native' });
    const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-win-'));
    const descriptors = [];
    t.after(() => {
      for (const fd of descriptors.reverse()) fs.closeSync(fd);
      fs.rmSync(root, { recursive: true, force: true });
    });
    const keep = fd => { descriptors.push(fd); return fd; };
    return run(native, root, keep(native.openRoot(root)), keep, t);
  });
}

windowsTest('win32 exports the twelve base and added functions', native => {
  for (const name of [
    'openRoot', 'openAt', 'mkdir', 'unlink', 'rmdir', 'rename', 'renameExclusive',
    'setTimes', 'symlink', 'readlink', 'readDir', 'lstat', 'fstat', 'sync',
    'setPrivate', 'aclDigest', 'ownerIsCurrentUser', 'currentUserSid', 'copySecurity', 'openNoFollowFd', 'longPath',
  ]) assert.equal(typeof native[name], 'function', name);
});

windowsTest('win32 relative open rejects symlink and junction leaves with ELOOP', (native, root, dir) => {
  fs.mkdirSync(path.join(root, 'real'));
  fs.symlinkSync('real', path.join(root, 'symbolic'), 'dir');
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'junction'), 'junction');
  for (const name of ['symbolic', 'junction']) {
    assert.throws(() => native.openAt(dir, name, 1, 0, 0, 0, 0), { code: 'ELOOP' });
    assert.throws(() => native.openNoFollowFd(path.join(root, name), fs.constants.O_RDONLY, 0), { code: 'ELOOP' });
  }
});

windowsTest('win32 openRoot rejects reparse components', (native, root) => {
  fs.mkdirSync(path.join(root, 'real', 'child'), { recursive: true });
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'junction'), 'junction');
  assert.throws(() => native.openRoot(path.join(root, 'junction', 'child')), { code: 'ELOOP' });
});

function shortPath(t, long) {
  const { stdout, status, error } = spawnSync('cmd.exe', [
    '/d', '/u', '/v:off', '/c', 'for %I in ("%ARC_TEST_LONG_PATH%") do @echo %~sI',
  ], { windowsVerbatimArguments: true, encoding: 'utf16le', env: { ...process.env, ARC_TEST_LONG_PATH: long } });
  if (error) throw error;
  assert.equal(status, 0);
  const short = stdout.trimEnd();
  assert.ok(path.isAbsolute(short));
  if (short.toLowerCase() === long.toLowerCase()) {
    t.skip('8.3 names disabled');
    return null;
  }
  return short;
}

function shortDirectory(t, root) {
  const long = path.join(root, 'directory with a long name');
  fs.mkdirSync(long);
  const short = shortPath(t, long);
  return short && { short, long };
}

windowsTest('win32 openRoot expands 8.3 start paths', (native, root, _dir, keep, t) => {
  const names = shortDirectory(t, root);
  if (!names) return;
  assert.equal(native.fstat(keep(native.openRoot(names.short))).ino,
    native.fstat(keep(native.openRoot(names.long))).ino);
});

windowsTest('win32 longPath expands the existing prefix only', (native, root, _dir, _keep, t) => {
  const target = path.join(root, 'target');
  const junction = path.join(root, 'junction');
  fs.mkdirSync(path.join(target, 'child'), { recursive: true });
  fs.symlinkSync(target, junction, 'junction');
  assert.equal(native.longPath(path.join(junction, 'child', 'missing')), path.join(junction, 'child', 'missing'));
  const names = shortDirectory(t, root);
  if (!names) return;
  assert.equal(native.longPath(path.join(names.short, 'missing', 'leaf')), path.join(names.long, 'missing', 'leaf'));
});

windowsTest('win32 deletes and replaces READONLY entries', (native, root, dir) => {
  for (const name of ['source', 'occupied', 'remove']) fs.writeFileSync(path.join(root, name), name);
  for (const name of ['occupied', 'remove']) fs.chmodSync(path.join(root, name), 0o444);
  const fd = native.openAt(dir, 'remove', 0, 1, 0, 0o666, 0);
  fs.closeSync(fd);
  assert.equal(native.lstat(dir, 'remove').mode & 0o777n, 0o444n);
  assert.equal(native.rename(dir, 'source', dir, 'occupied'), 0);
  assert.equal(fs.readFileSync(path.join(root, 'occupied'), 'utf8'), 'source');
  assert.equal(native.unlink(dir, 'remove'), 0);
});

windowsTest('win32 held directory handle does not block its own rename', (native, root, dir, keep) => {
  native.mkdir(dir, 'before', 0o700);
  const child = keep(native.openAt(dir, 'before', 1, 0, 0, 0, 0));
  native.rename(dir, 'before', dir, 'after');
  assert.deepEqual(native.readDir(child), []);
  assert.ok(fs.existsSync(path.join(root, 'after')));
});

windowsTest('win32 creates and reads a junction through the parent handle', (native, root, dir) => {
  const target = path.join(root, 'target');
  fs.mkdirSync(target);
  native.symlink(dir, 'link', target, 'junction');
  assert.deepEqual(native.readlink(dir, 'link'), { target, kind: 'junction' });
  const stat = native.lstat(dir, 'link');
  assert.equal(stat.linkKind, 'junction');
  assert.equal(stat.mode & 0o170000n, 0o120000n);
});

windowsTest('win32 file symlink verifies parent identity and target', (native, root, dir, keep) => {
  native.mkdir(dir, 'before', 0o700);
  const child = keep(native.openAt(dir, 'before', 1, 0, 0, 0, 0));
  native.rename(dir, 'before', dir, 'after');
  native.mkdir(dir, 'before', 0o700);
  native.symlink(child, 'link', '..\\target', 'file');
  assert.deepEqual(native.readlink(child, 'link'), { target: '..\\target', kind: 'file' });
  assert.ok(fs.lstatSync(path.join(root, 'after', 'link')).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(root, 'before', 'link')));
});

windowsTest('win32 stat has 64-bit dev, 128-bit ino and acl digest', (native, root, dir, keep) => {
  fs.writeFileSync(path.join(root, 'file'), 'value');
  const fd = keep(native.openAt(dir, 'file', 0, 0, 0, 0, 0));
  const stat = native.fstat(fd);
  assert.equal(stat.dev, BigInt.asUintN(64, stat.dev));
  assert.equal(stat.ino, BigInt.asUintN(128, stat.ino));
  assert.ok(stat.ino > 0n);
  assert.equal(stat.uid, 0n);
  assert.match(stat.aclDigest, /^[a-f0-9]{64}$/);
  assert.equal(native.lstat(dir, 'file').ino, stat.ino);
});

windowsTest('win32 sync flushes a directory handle', (native, root, dir) => {
  assert.equal(native.sync(dir), 0);
});

windowsTest('win32 renameExclusive reports EEXIST', (native, root, dir) => {
  fs.writeFileSync(path.join(root, 'a'), 'a');
  fs.writeFileSync(path.join(root, 'b'), 'b');
  assert.throws(() => native.renameExclusive(dir, 'a', dir, 'b'), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(path.join(root, 'b'), 'utf8'), 'b');
});

windowsTest('win32 relative chain works beyond MAX_PATH', (native, root, dir, keep) => {
  const names = Array.from({ length: 8 }, (_, i) => 'directory-'.repeat(4) + i);
  let parent = dir;
  for (const name of names) {
    native.mkdir(parent, name, 0o700);
    parent = keep(native.openAt(parent, name, 1, 0, 0, 0, 0));
  }
  const longPath = path.join(root, ...names);
  assert.ok(longPath.length > 260);
  assert.equal(native.fstat(keep(native.openRoot(longPath))).ino, native.fstat(parent).ino);
});

windowsTest('win32 round-trips non-ASCII names', (native, root, dir, keep) => {
  const name = '한글-📁.txt';
  keep(native.openAt(dir, name, 0, 1, 1, 0o600, 1));
  assert.deepEqual(native.readDir(dir), [name]);
});

windowsTest('win32 failed root traversal releases handles', (native, root) => {
  fs.mkdirSync(path.join(root, 'real'));
  fs.mkdirSync(path.join(root, 'real', 'child'));
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'junction'), 'junction');
  function handleCount() {
    const { stdout, stderr, status, error } = spawnSync(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${process.pid}).HandleCount`],
      { encoding: 'utf8' },
    );
    if (error) throw error;
    assert.equal(status, 0, stderr);
    assert.match(stdout.trim(), /^\d+$/);
    return Number(stdout.trim());
  }
  function failTraversal() {
    assert.throws(() => native.openRoot(path.join(root, 'real', 'missing')), { code: 'ENOENT' });
    assert.throws(() => native.openRoot(path.join(root, 'junction', 'child')), { code: 'ELOOP' });
  }
  failTraversal();
  handleCount();
  const before = handleCount();
  for (let count = 0; count < 10000; count++) {
    failTraversal();
  }
  const after = handleCount();
  assert.ok(after - before <= 5, `Process handle count grew from ${before} to ${after}`);
});

windowsTest('win32 openNoFollow reads through a short parent name', (_native, root, _dir, _keep, t) => {
  const names = shortDirectory(t, root);
  if (!names) return;
  fs.writeFileSync(path.join(names.long, 'file.txt'), 'value');
  const fd = openNoFollowSync(path.join(names.short, 'file.txt'), fs.constants.O_RDONLY);
  try {
    assert.equal(fs.readFileSync(fd, 'utf8'), 'value');
  } finally {
    fs.closeSync(fd);
  }
});

windowsTest('win32 openNoFollow exclusively creates through a short parent name', (_native, root, _dir, _keep, t) => {
  const names = shortDirectory(t, root);
  if (!names) return;
  const { O_RDWR, O_CREAT, O_EXCL } = fs.constants;
  const fd = openNoFollowSync(path.join(names.short, 'new.txt'), O_RDWR | O_CREAT | O_EXCL, 0o600);
  try {
    fs.writeFileSync(fd, 'created');
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(fs.readFileSync(path.join(names.long, 'new.txt'), 'utf8'), 'created');
});

windowsTest('win32 openNoFollow rejects a short final name', (_native, root, _dir, _keep, t) => {
  const filename = path.join(root, 'a file with a long name.txt');
  fs.writeFileSync(filename, 'value');
  const short = shortPath(t, filename);
  if (!short) return;
  const alias = path.basename(short);
  assert.notEqual(alias.toLowerCase(), path.basename(filename).toLowerCase());
  assert.throws(() => openNoFollowSync(path.join(root, alias), fs.constants.O_RDONLY), { code: 'EINVAL' });
});

windowsTest('win32 openNoFollow still rejects a junction parent', (_native, root) => {
  const target = path.join(root, 'real');
  const junction = path.join(root, 'junction');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'file.txt'), 'value');
  fs.symlinkSync(target, junction, 'junction');
  assert.throws(() => openNoFollowSync(path.join(junction, 'file.txt'), fs.constants.O_RDONLY), { code: 'ELOOP' });
});

windowsTest('uv_open_osfhandle fd works with node fs', (native, root, dir, keep) => {
  const fd = keep(native.openAt(dir, 'file', 0, 1, 1, 0o600, 1));
  fs.writeSync(fd, Buffer.from('value'), 0, 5, 0);
  const buffer = Buffer.alloc(5);
  assert.equal(fs.readSync(fd, buffer, 0, 5, 0), 5);
  assert.equal(buffer.toString(), 'value');
  assert.equal(fs.fstatSync(fd).size, 5);
});

windowsTest('win32 copySecurity copies owner, DACL and protection', (native, root, dir, keep) => {
  const source = keep(native.openAt(dir, 'source', 0, 1, 1, 0o666, 1));
  const destination = keep(native.openAt(dir, 'destination', 0, 1, 1, 0o666, 1));
  native.setPrivate(source);
  assert.notEqual(native.aclDigest(source), native.aclDigest(destination));
  native.copySecurity(source, destination);
  assert.equal(native.aclDigest(source), native.aclDigest(destination));
  assert.equal(native.ownerIsCurrentUser(destination), true);
});

windowsTest('elevated default owner becomes TokenUser after setPrivate', (native, root, dir, keep) => {
  fs.writeFileSync(path.join(root, 'private'), 'value');
  const fd = keep(native.openAt(dir, 'private', 0, 0, 0, 0, 0));
  if (process.env.CI) assert.equal(native.ownerIsCurrentUser(fd), false);
  native.setPrivate(fd);
  assert.equal(native.ownerIsCurrentUser(fd), true);
});

windowsTest('win32 accepts case-only variants and rejects 8.3 aliases', (native, root, dir, keep) => {
  const real = path.join(root, 'LongDirectoryName');
  fs.mkdirSync(real);
  const alias = 'ARCTST~1';
  const result = spawnSync('fsutil.exe', ['file', 'setshortname', real, alias], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(fs.statSync(path.join(root, alias)).isDirectory());
  keep(native.openAt(dir, 'LONGDIRECTORYNAME', 1, 0, 0, 0, 0));
  assert.throws(() => native.openAt(dir, alias, 1, 0, 0, 0, 0), {
    code: 'EINVAL', message: 'Unsafe destination component',
  });
});

windowsTest('win32 maps sharing violation to EBUSY', async (native, root, dir) => {
  const filename = path.join(root, 'locked');
  fs.writeFileSync(filename, 'value');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $file = [IO.File]::Open($env:ARC_LOCKED_FILE, 'Open', 'Read', 'None')
    try {
      [Console]::WriteLine('locked')
      [void][Console]::ReadLine()
    } finally { $file.Dispose() }
  `], { env: { ...process.env, ARC_LOCKED_FILE: filename }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const stopped = once(child, 'close');
  try {
    const line = await Promise.race([
      once(child.stdout, 'data').then(([chunk]) => chunk.toString().trim()),
      stopped.then(() => stderr),
    ]);
    assert.equal(line, 'locked');
    assert.throws(() => native.openAt(dir, 'locked', 0, 0, 0, 0, 0), { code: 'EBUSY' });
  } finally {
    child.stdin.end();
    await stopped;
  }
});
