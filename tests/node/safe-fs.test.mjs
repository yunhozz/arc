import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {removeTree} from './fixtures/remove-tree.mjs';
const module = await import('../../lib/safe-fs/index.mjs').catch(() => ({}));
const loader = await import('../../lib/safe-fs/native.mjs').catch(() => ({}));
let native;
try { native = loader.loadNative({ artifactDirectory: 'build/native' }); } catch {}
const api = { openRoot: typeof module.openRoot === 'function' ? p => module.openRoot(p, { native }) : undefined };
function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-safe-'));
  t.after(() => removeTree(root));
  return root;
}
test('safe filesystem exports the descriptor root API', () => assert.equal(typeof api.openRoot, 'function'));
test('expandHostPath preserves the input on POSIX', { skip: process.platform === 'win32' }, () => {
  const input = '/tmp/../missing//leaf';
  assert.equal(module.expandHostPath(input), input);
});
test('rejects unsafe components and symlink roots and leaves', t => {
  const p = fixture(t); fs.mkdirSync(`${p}/real`); fs.symlinkSync('real', `${p}/link`, 'dir');
  assert.throws(() => api.openRoot(`${p}/link`));
  const d = api.openRoot(p); t.after(() => d.close());
  for (const name of ['', '.', '..', 'a/b', 'a\0b']) assert.throws(() => d.openDir(name));
  assert.throws(() => d.openDir('link'));
  fs.writeFileSync(`${p}/real/file`, 'secret'); fs.symlinkSync('real/file', `${p}/leaf`);
  assert.throws(() => d.openFile('leaf'));
});
test('held parent survives replacement without following outside sentinel', t => {
  const p = fixture(t); fs.mkdirSync(`${p}/inside`); fs.mkdirSync(`${p}/outside`);
  fs.writeFileSync(`${p}/outside/sentinel`, 'outside');
  const root = api.openRoot(p); const held = root.openDir('inside');
  t.after(() => { held.close(); root.close(); });
  fs.renameSync(`${p}/inside`, `${p}/old`); fs.symlinkSync('outside', `${p}/inside`, 'dir');
  assert.throws(() => root.openDir('inside'));
  const f = held.openFile('sentinel', { create: true, exclusive: true }); f.write(Buffer.from('inside')); f.close();
  assert.equal(fs.readFileSync(`${p}/outside/sentinel`, 'utf8'), 'outside');
  assert.equal(fs.readFileSync(`${p}/old/sentinel`, 'utf8'), 'inside');
});
test('rejects FIFO without blocking and rejects directories as files', { skip: process.platform === 'win32' && 'POSIX FIFO' }, t => {
  const p = fixture(t); const result = spawnSync('mkfifo', [`${p}/pipe`]); assert.equal(result.status, 0);
  const d = api.openRoot(p); t.after(() => d.close());
  assert.throws(() => d.openFile('pipe')); assert.throws(() => d.openFile('missing'));
  fs.mkdirSync(`${p}/dir`); assert.throws(() => d.openFile('dir'));
});
test('file metadata, relative rename, timestamps and closed handles', t => {
  const p = fixture(t); const d = api.openRoot(p); d.mkdir('sub'); const sub = d.openDir('sub');
  const f = d.openFile('a', { create: true, exclusive: true });
  f.write(Buffer.from('hello')); f.sync(); assert.equal(f.read().toString(), 'hello');
  assert.equal(f.stat().size, 5n); assert.ok(f.stat().ino); f.chmod(0o600); f.setTimes(1700000000, 1700000000); f.close();
  assert.throws(() => f.read()); d.renameTo('a', sub, 'b'); assert.deepEqual(sub.readDir(), ['b']);
  assert.equal(sub.lstat('b').size, 5n); sub.unlink('b'); sub.close(); d.rmdir('sub'); d.sync(); d.close(); assert.throws(() => d.stat());
});
test('open file keeps identity when leaf is replaced by outside symlink', t => {
  const p = fixture(t); fs.writeFileSync(`${p}/file`, 'inside'); fs.writeFileSync(`${p}/sentinel`, 'outside');
  const d = api.openRoot(p), f = d.openFile('file'); t.after(() => { f.close(); d.close(); });
  fs.renameSync(`${p}/file`, `${p}/saved`); fs.symlinkSync('sentinel', `${p}/file`);
  assert.equal(f.read().toString(), 'inside'); assert.throws(() => d.openFile('file'));
  d.unlink('file'); assert.equal(fs.readFileSync(`${p}/sentinel`, 'utf8'), 'outside');
});
test('failed exclusive creation does not truncate existing content', t => {
  const p = fixture(t); fs.writeFileSync(`${p}/existing`, 'preserve'); const d = api.openRoot(p); t.after(() => d.close());
  assert.throws(() => d.openFile('existing', { create: true, exclusive: true })); assert.equal(fs.readFileSync(`${p}/existing`, 'utf8'), 'preserve');
});
test('creates and reads a symlink relative to held directory without following it', t => {
  const p = fixture(t); fs.mkdirSync(`${p}/inside`); fs.mkdirSync(`${p}/outside`); fs.writeFileSync(`${p}/outside/sentinel`, 'outside');
  const d = api.openRoot(p); const held = d.openDir('inside'); t.after(() => { held.close(); d.close(); });
  fs.renameSync(`${p}/inside`, `${p}/saved`); fs.symlinkSync('outside', `${p}/inside`, 'dir');
  const target = path.join('..', 'outside', 'sentinel');
  held.symlink(target, 'link'); assert.equal(held.readlink('link'), target);
  assert.throws(() => held.openFile('link')); held.unlink('link');
  assert.equal(fs.readFileSync(`${p}/outside/sentinel`, 'utf8'), 'outside');
});
test('preserves bigint identities and nanosecond timestamps', { skip: process.platform === 'win32' && 'POSIX stat identity and timestamp ABI' }, t => {
  const p = fixture(t); fs.writeFileSync(`${p}/file`, 'abc'); const d = api.openRoot(p); const f = d.openFile('file');
  t.after(() => { f.close(); d.close(); }); const expected = fs.statSync(`${p}/file`, { bigint: true });
  for (const actual of [f.stat(), d.lstat('file')]) {
    for (const field of ['dev', 'ino', 'size', 'mode', 'mtimeNs', 'ctimeNs', 'atimeNs']) assert.equal(actual[field], expected[field], field);
  }
});
test('applies explicit directory and exclusive file modes without truncation', { skip: process.platform === 'win32' && 'POSIX permission bits' }, t => {
  const p = fixture(t); const d = api.openRoot(p); t.after(() => d.close());
  d.mkdir('dir', 0o750); assert.equal(Number(fs.statSync(`${p}/dir`, { bigint: true }).mode & 0o777n), 0o750 & ~process.umask());
  const f = d.openFile('created', { createExclusive: true, mode: 0o640 }); f.write('value'); f.close();
  assert.equal(fs.statSync(`${p}/created`).mode & 0o777, 0o640 & ~process.umask());
  assert.throws(() => d.openFile('created', { createExclusive: true, mode: 0o600 }), { code: 'EEXIST' });
  const read = d.openFile('created', { read: true }); assert.equal(read.read().toString(), 'value'); assert.throws(() => read.write('oops')); read.close();
});
test('OS errors expose stable errno codes', t => { const p = fixture(t); const d = api.openRoot(p); t.after(() => d.close()); assert.throws(() => d.openFile('missing'), { code: 'ENOENT' }); });
import net from 'node:net';
test('rejects Unix sockets without opening or reading their peer', { skip: process.platform === 'win32' && 'POSIX Unix sockets' }, async t => {
  const p = fixture(t); const socket = net.createServer();
  try {
    await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(`${p}/socket`, resolve); });
  } catch (error) {
    if (error.code !== 'EPERM' || error.syscall !== 'listen') throw error;
    t.skip('Unix socket listen is not permitted in this environment (EPERM)');
    return;
  }
  try { const d = api.openRoot(p); try { assert.throws(() => d.openFile('socket')); } finally { d.close(); } }
  finally { await new Promise(resolve => socket.close(resolve)); }
});
test('failed file-type validation closes the newly opened descriptor', { skip: process.platform === 'win32' && 'POSIX /dev/fd' }, t => {
  const p = fixture(t); fs.mkdirSync(`${p}/directory`); const d = api.openRoot(p); t.after(() => d.close());
  const before = fs.readdirSync('/dev/fd').length;
  for (let i = 0; i < 64; i++) assert.throws(() => d.openFile('directory'));
  assert.equal(fs.readdirSync('/dev/fd').length, before);
});
test('readAll and writeAll provide complete descriptor IO', t => {
  const p = fixture(t); const d = api.openRoot(p); const f = d.openFile('file', { createExclusive: true });
  t.after(() => { f.close(); d.close(); });
  const content = Buffer.alloc(150000, 0x61); assert.equal(f.writeAll(content), content.length); assert.deepEqual(f.readAll(), content);
});
test('setTimes accepts metadata nanoseconds without losing precision', t => {
  const p = fixture(t); const d = api.openRoot(p); const f = d.openFile('file', { createExclusive: true });
  t.after(() => { f.close(); d.close(); });
  const times = { atimeNs: 1700000000123456789n, mtimeNs: 1700000000987654321n };
  const resolution = process.platform === 'win32' ? 100n : 1n;
  for (const handle of [f, d]) {
    handle.setTimes(times);
    const stat = handle.stat();
    assert.equal(stat.atimeNs, times.atimeNs / resolution * resolution);
    assert.equal(stat.mtimeNs, times.mtimeNs / resolution * resolution);
  }
  assert.throws(() => f.setTimes({ atimeNs: 1700000000, mtimeNs: 1700000000 }), /BigInt/);
});
test('atomic no-replace rename preserves occupied files directories and links',t=>{
 const p=fixture(t),d=api.openRoot(p);t.after(()=>d.close());
 for(const type of ['file','directory','symlink']){
  fs.writeFileSync(`${p}/source`,'prepared');
  if(type==='file')fs.writeFileSync(`${p}/occupied`,'user');
  else if(type==='directory')fs.mkdirSync(`${p}/occupied`);
  else fs.symlinkSync('source',`${p}/occupied`);
  assert.throws(()=>d.renameNoReplaceTo('source',d,'occupied'),{code:'EEXIST'});
  assert.equal(fs.readFileSync(`${p}/source`,'utf8'),'prepared');
  if(type==='file')assert.equal(fs.readFileSync(`${p}/occupied`,'utf8'),'user');
  if(type==='directory')fs.rmdirSync(`${p}/occupied`);else fs.unlinkSync(`${p}/occupied`);
  fs.unlinkSync(`${p}/source`);
 }
 fs.mkdirSync(`${p}/sub`);const sub=d.openDir('sub');try{fs.writeFileSync(`${p}/source`,'value');d.renameNoReplaceTo('source',sub,'new');assert.equal(fs.existsSync(`${p}/source`),false);assert.equal(fs.readFileSync(`${p}/sub/new`,'utf8'),'value');}finally{sub.close();}
});

test('posix added exports match lstat shape', { skip: process.platform === 'win32' && 'POSIX descriptor modes' }, t => {
  const p = fixture(t);
  fs.writeFileSync(path.join(p, 'file'), 'value', { mode: 0o644 });
  fs.symlinkSync('file', path.join(p, 'link'));
  const binding = loader.loadNative({ artifactDirectory: 'build/native' });
  const dir = binding.openRoot(p);
  try {
    const fd = binding.openAt(dir, 'file', 0, 0, 0, 0, 0);
    try {
      assert.equal(typeof binding.fstat, 'function');
      assert.deepEqual(Object.keys(binding.fstat(fd)).sort(), Object.keys(binding.lstat(dir, 'file')).sort());
      assert.equal(binding.aclDigest(fd), null);
      assert.equal(binding.ownerIsCurrentUser(fd), true);
      assert.equal(binding.sync(fd), 0);
      assert.equal(binding.setPrivate(fd), 0);
      assert.equal(binding.fstat(fd).mode & 0o777n, 0o600n);
      assert.throws(() => binding.openNoFollowFd(path.join(p, 'link'), fs.constants.O_RDONLY, 0), { code: 'ELOOP' });
    } finally {
      fs.closeSync(fd);
    }
  } finally {
    fs.closeSync(dir);
  }
});

test('posix chmod still calls fchmod with the requested mode', { skip: process.platform === 'win32' && 'POSIX permission bits' }, t => {
  const p = fixture(t); const d = api.openRoot(p); const f = d.openFile('file', { createExclusive: true });
  t.after(() => { f.close(); d.close(); });
  const spy = t.mock.method(nodeFs, 'fchmodSync');
  for (const [handle, mode] of [[f, 0o400], [f, 0o644], [d, 0o700], [d, 0o755]]) {
    handle.chmod(mode);
    assert.equal(spy.mock.calls.at(-1).arguments[1], mode);
    assert.equal(Number(handle.stat().mode & 0o777n), mode);
  }
  assert.equal(spy.mock.callCount(), 4);
});
