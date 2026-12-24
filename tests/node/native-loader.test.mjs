import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import {removeTree} from './fixtures/remove-tree.mjs';
const api = await import('../../lib/safe-fs/native.mjs').catch(() => ({}));
const root = fileURLToPath(new URL('../../', import.meta.url));
const tuple = api.supportedTuple();
function fixture(t) { const p = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-loader-')); t.after(() => removeTree(p)); return p; }
function artifact(t) {
  const p = fixture(t); const base = `${p}/prebuilds`; fs.mkdirSync(`${base}/${tuple}`, { recursive: true });
  const bytes = fs.readFileSync(`${root}/build/native/${tuple}/arc_safe_fs.node`);
  const record = { sha256: crypto.createHash('sha256').update(bytes).digest('hex'), napi: 8 };
  fs.writeFileSync(`${base}/${tuple}/arc_safe_fs.node`, bytes);
  fs.writeFileSync(`${base}/index.json`, JSON.stringify({ artifacts: { [tuple]: record } }));
  return { p, base, bytes, record };
}
test('native loader exists', () => assert.equal(typeof api.loadNative, 'function'));
test('unsupported runtime rejects before artifact lookup', () => {
  for (const [runtime, message] of [
    [{ platform: 'win32', arch: 'x64', node: '22.0.0' }, /Windows 10 version 1809/],
    [{ platform: 'linux', arch: 'riscv64', node: '22.0.0', glibc: '2.28' }, /Unsupported/],
    [{ platform: 'linux', arch: 'x64', node: '22.0.0' }, /glibc/],
    [{ platform: 'linux', arch: 'x64', node: '22.0.0', glibc: '2.27' }, /glibc/],
    [{ platform: 'darwin', arch: 'arm64', node: '20.0.0' }, /Node.js/],
  ]) assert.throws(() => api.loadNative({ root: '/nonexistent', runtime }), message);
});
test('missing native index fails without writes', t => {
  const p = fixture(t); assert.throws(() => api.loadNative({ root: p }), /index unavailable/); assert.deepEqual(fs.readdirSync(p), []);
});
test('tampered bytes and wrong binary type fail without modifying package', t => {
  const { p, base, record } = artifact(t);
  const filename = `${base}/${tuple}/arc_safe_fs.node`; fs.writeFileSync(filename, 'tamper');
  assert.throws(() => api.loadNative({ root: p }), /hash mismatch/);
  record.sha256 = crypto.createHash('sha256').update('tamper').digest('hex'); fs.writeFileSync(`${base}/index.json`, JSON.stringify({ artifacts: { [tuple]: record } }));
  assert.throws(() => api.loadNative({ root: p }), /Invalid native/);
  assert.equal(fs.readFileSync(filename, 'utf8'), 'tamper'); assert.deepEqual(fs.readdirSync(p), ['prebuilds']);
});
test('valid host artifact loads without creating temporary files', t => {
  const { p, base, bytes } = artifact(t);
  const temporary = path.join(p, 'temporary'); fs.mkdirSync(temporary);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import os from 'node:os';
    import assert from 'node:assert/strict';
    import { pathToFileURL } from 'node:url';
    const { loadNative } = await import(pathToFileURL(process.argv[1]));
    const before = fs.readdirSync(os.tmpdir()).sort();
    const native = loadNative({ root: process.argv[2] });
    assert.equal(typeof native.openRoot, 'function');
    assert.deepEqual(fs.readdirSync(os.tmpdir()).sort(), before);
  `, path.join(root, 'lib/safe-fs/native.mjs'), p], {
    encoding: 'utf8', env: { ...process.env, TMPDIR: temporary, TMP: temporary, TEMP: temporary },
  });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(fs.readFileSync(`${base}/${tuple}/arc_safe_fs.node`), bytes);
});
import { spawnSync } from 'node:child_process';
test('manifest checker detects protected payload drift', t => {
  const p = fixture(t); fs.writeFileSync(`${p}/install.command`, 'original');
  const script = `${root}/scripts/update-manifest.mjs`;
  let run = spawnSync(process.execPath, [script, '--root', p], { encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr);
  fs.writeFileSync(`${p}/install.command`, 'changed'); run = spawnSync(process.execPath, [script, '--root', p, '--check'], { encoding: 'utf8' }); assert.equal(run.status, 1);
});
test('parity checker detects removal of a legacy assertion', t => {
  const p = fixture(t); fs.mkdirSync(`${p}/tests`);
  const ledger = JSON.parse(fs.readFileSync(`${root}/tests/installer-parity.json`, 'utf8'));
  ledger.entries.pop();
  fs.writeFileSync(`${p}/tests/installer-parity.json`, JSON.stringify(ledger));
  const run = spawnSync(process.execPath, [`${root}/scripts/check-installer-parity.mjs`, '--root', p, '--task', 'T1'], { encoding: 'utf8' });
  assert.equal(run.status, 1); assert.match(run.stderr, /Original inventory ID count changed/);
});
test('macOS before 13 is rejected before loading', () => {
  assert.throws(() => api.loadNative({ root: '/nonexistent', runtime: { platform: 'darwin', arch: 'arm64', node: '22.0.0', release: '21.6.0' } }), /macOS 13/);
});
test('uses GNU tuple tags and stable loader classification', t => {
  assert.equal(api.supportedTuple({ platform: 'linux', arch: 'x64', node: '22.0.0', glibc: '2.28' }), 'linux-x64-gnu');
  assert.equal(api.supportedTuple({ platform: 'linux', arch: 'arm64', node: '24.0.0', glibc: '2.28' }), 'linux-arm64-gnu');
  assert.throws(() => api.loadNative({ root: fixture(t) }), { code: 'ARC_NATIVE_UNAVAILABLE' });
  assert.throws(() => api.loadNative({ runtime: { platform: 'win32', arch: 'x64', node: '22.0.0' } }), { code: 'ARC_UNSUPPORTED_RUNTIME' });
});

const windowsRuntime = { platform: 'win32', arch: 'x64', node: '22.0.0', release: '10.0.17763' };
const nativeUnavailable = { code: 'ARC_NATIVE_UNAVAILABLE' };
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('win32 x64 maps to win32-x64', () => {
  assert.equal(api.supportedTuple(windowsRuntime), 'win32-x64');
});

test('Windows before build 17763 is rejected', () => {
  assert.throws(() => api.supportedTuple({ ...windowsRuntime, release: '10.0.17134' }), {
    code: 'ARC_UNSUPPORTED_RUNTIME',
    message: 'Windows 10 version 1809 (build 17763) or later is required',
  });
});

test('win32 arm64 keeps the generic message', () => {
  assert.throws(() => api.supportedTuple({ ...windowsRuntime, arch: 'arm64' }), {
    code: 'ARC_UNSUPPORTED_RUNTIME', message: 'Unsupported operating system or CPU',
  });
});

function peHeader(machine) {
  const bytes = Buffer.alloc(70);
  bytes.write('MZ');
  bytes.writeUInt32LE(64, 60);
  bytes.write('PE\0\0', 64);
  bytes.writeUInt16LE(machine, 68);
  return bytes;
}

test('PE header is verified for win32 artifacts', t => {
  const p = fixture(t);
  const base = path.join(p, 'prebuilds');
  const directory = path.join(base, 'win32-x64');
  fs.mkdirSync(directory, { recursive: true });
  const load = () => api.loadNative({ root: p, runtime: { ...windowsRuntime, release: '10.0.26100' } });
  for (const [bytes, hash, message] of [
    [Buffer.from('MZ'), sha256('MZ'), /Invalid native PE binary/],
    [peHeader(0x014c), sha256(peHeader(0x014c)), /Invalid native PE binary/],
    [peHeader(0x8664), '0'.repeat(64), /hash mismatch/],
  ]) {
    fs.writeFileSync(path.join(directory, 'arc_safe_fs.node'), bytes);
    fs.writeFileSync(path.join(base, 'index.json'), JSON.stringify({
      artifacts: { 'win32-x64': { napi: 8, sha256: hash } },
    }));
    assert.throws(load, { ...nativeUnavailable, message });
  }
});

test('loadNativeFrom reads a runtime native directory', async t => {
  const { loadNativeFrom } = await import('../../lib/runtime/host-native.mjs');
  const { p, base } = artifact(t);
  const options = { root: p, artifactDirectory: 'native' };
  assert.throws(() => loadNativeFrom(options), { ...nativeUnavailable, message: /index unavailable/ });
  assert.throws(() => api.loadNative(options), { ...nativeUnavailable, message: /index unavailable/ });
  fs.renameSync(base, path.join(p, 'native'));
  // A Windows process holds its loaded DLL until exit, including during fixture cleanup.
  if (process.platform === 'win32') {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { pathToFileURL } from 'node:url';
      const { loadNative } = await import(pathToFileURL(process.argv[1]));
      const { loadNativeFrom } = await import(pathToFileURL(process.argv[2]));
      const options = { root: process.argv[3], artifactDirectory: 'native' };
      const native = loadNativeFrom(options);
      assert.equal(typeof native.openRoot, 'function');
      assert.equal(loadNative(options), native);
    `, path.join(root, 'lib/safe-fs/native.mjs'), path.join(root, 'lib/runtime/host-native.mjs'), p],
    { encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    return;
  }
  const native = loadNativeFrom(options);
  assert.equal(typeof native.openRoot, 'function');
  assert.equal(api.loadNative(options), native);
});

test('resolveNativeExecutableFrom rejects missing, tampered and wrong-format executables', async t => {
  const { resolveNativeExecutableFrom } = await import('../../lib/runtime/host-native.mjs');
  const p = fixture(t);
  const base = path.join(p, 'native');
  const directory = path.join(base, 'linux-x64-gnu');
  fs.mkdirSync(directory, { recursive: true });
  const binary = path.join(directory, 'arc-sandbox');
  const options = { root: p, artifactDirectory: 'native' };
  const linux = { platform: 'linux', arch: 'x64', node: '22.0.0', glibc: '2.28' };
  const darwin = { platform: 'darwin', arch: 'arm64', node: '22.0.0', release: '22.0.0' };
  const resolve = runtime => resolveNativeExecutableFrom('arc-sandbox', { ...options, runtime });
  const elf = Buffer.alloc(64);
  elf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
  elf.writeUInt16LE(62, 18);
  for (const [bytes, hash, message] of [
    [peHeader(0x8664), sha256(peHeader(0x8664)), /Invalid native ELF binary/],
    [elf, '0'.repeat(64), /hash mismatch/],
    [elf, sha256(elf), null],
  ]) {
    fs.writeFileSync(binary, bytes);
    fs.writeFileSync(path.join(base, 'index.json'), JSON.stringify({ artifacts: {
      'darwin-arm64': {},
      'linux-x64-gnu': { executables: { 'arc-sandbox': { file: 'arc-sandbox', sha256: hash } } },
    } }));
    assert.throws(() => resolve(darwin), nativeUnavailable);
    if (message) assert.throws(() => resolve(linux), { ...nativeUnavailable, message });
    else assert.equal(resolve(linux), binary);
  }
});

test('win32 rejects a reparse addon path', { skip: process.platform !== 'win32' }, t => {
  const { p, base } = artifact(t);
  const filename = path.join(base, tuple, 'arc_safe_fs.node');
  const target = path.join(p, 'real.node');
  fs.renameSync(filename, target);
  fs.symlinkSync(target, filename, 'file');
  assert.throws(() => api.loadNative({ root: p }), { code: 'ARC_NATIVE_UNAVAILABLE' });
});

test('runtime layout selects only the artifact directory belonging to its deployment', async t => {
  const { runtimeNativeLocation, resolveNativeExecutableFrom } = await import('../../lib/runtime/host-native.mjs');
  const p = fixture(t);
  const runtime = { platform: 'linux', arch: 'x64', node: '22.0.0', glibc: '2.28' };
  const packaged = path.join(p, 'lib', 'runtime');
  const core = path.join(p, 'core');
  fs.mkdirSync(packaged, { recursive: true });
  fs.mkdirSync(core);
  assert.deepEqual(runtimeNativeLocation(packaged), { root: packaged, artifactDirectory: 'native' });
  fs.writeFileSync(path.join(p, 'package.json'), '{}');
  assert.deepEqual(runtimeNativeLocation(packaged), { root: p, artifactDirectory: 'prebuilds' });
  assert.deepEqual(runtimeNativeLocation(core), { root: core, artifactDirectory: 'native' });

  function executable(artifactRoot) {
    const name = path.join(artifactRoot, 'linux-x64-gnu', 'arc-sandbox');
    const elf = Buffer.alloc(64);
    elf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
    elf.writeUInt16LE(62, 18);
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, elf);
    fs.writeFileSync(path.join(artifactRoot, 'index.json'), JSON.stringify({ artifacts: {
      'linux-x64-gnu': { executables: { 'arc-sandbox': { file: 'arc-sandbox', sha256: sha256(elf) } } },
    } }));
    return name;
  }

  const resolve = directory => resolveNativeExecutableFrom('arc-sandbox', {
    ...runtimeNativeLocation(directory), runtime,
  });
  const packageExecutable = executable(path.join(p, 'prebuilds'));
  assert.equal(resolve(packaged), packageExecutable);
  assert.throws(() => resolve(core), nativeUnavailable);
  const coreExecutable = executable(path.join(core, 'native'));
  assert.equal(resolve(core), coreExecutable);
});

test('default native is loaded once per module and never overrides options.native', async t => {
  const library = await import('../../lib/safe-fs/native.mjs?default-native');
  const index = path.join(root, 'prebuilds', 'index.json');
  let loads = 0;
  let failures = 1;
  const readFileSync = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (filename, ...rest) => {
    if (filename === index) {
      loads += 1;
      if (failures-- > 0) throw new Error('injected load failure');
    }
    return readFileSync(filename, ...rest);
  });
  const open = native => library.openNoFollowSync('C:\\arc-absent', fs.constants.O_RDONLY, undefined, { platform: 'win32', native });
  assert.equal(open({ openNoFollowFd: () => 7 }), 7);
  assert.equal(loads, 0);
  assert.throws(open, nativeUnavailable);
  // The call still throws: the file is absent on win32, and POSIX addons have no openNoFollowFd.
  for (let call = 0; call < 3; call++) assert.throws(() => open(), error => error.code !== nativeUnavailable.code);
  assert.equal(loads, 2);
  assert.equal(open({ openNoFollowFd: () => 8 }), 8);
  library.loadNative();
  library.loadNative();
  assert.equal(loads, 4);
});

// Windows CI swaps the committed win32-x64 record for its own build when native inputs change, so these are POSIX only.
const committedOnly = { skip: process.platform === 'win32' && 'Windows CI replaces the committed win32-x64 prebuild with its own build' };
const tuples = ['darwin-arm64', 'darwin-x64', 'linux-arm64-gnu', 'linux-x64-gnu', 'win32-x64'];
const committed = () => JSON.parse(fs.readFileSync(path.join(root, 'prebuilds', 'index.json'), 'utf8')).artifacts;

test('committed prebuilds cover five tuples', committedOnly, () => {
  assert.deepEqual(Object.keys(committed()).sort(), tuples);
});

test('committed prebuild records share one source commit', committedOnly, () => {
  const artifacts = committed();
  const records = tuples.map(name => artifacts[name]);
  assert.equal(new Set(records.map(record => record?.sourceCommit)).size, 1);
  assert.equal(new Set(records.map(record => record?.nativeInputDigest)).size, 1);
  for (const [name, record] of Object.entries(artifacts)) {
    assert.equal(record.sourceDirty, false, name);
    assert.equal(record.tuple, name);
  }
});

test('committed prebuild records follow C8', committedOnly, () => {
  const artifacts = committed();
  const windows = artifacts['win32-x64'];
  assert.equal(windows?.libc, null);
  assert.equal(windows.deploymentTarget, 'windows-10.0.17763');
  assert.equal(windows.executables['arc-launcher'].file, 'arc-launcher.exe');
  for (const name of ['linux-arm64-gnu', 'linux-x64-gnu']) {
    assert.equal(artifacts[name].executables?.['arc-sandbox'].file, 'arc-sandbox', name);
    assert.equal(artifacts[name].libc, 'glibc 2.28', name);
  }
  for (const name of ['darwin-arm64', 'darwin-x64']) assert.equal(artifacts[name].executables, undefined, name);
  for (const name of tuples) {
    const digest = file => sha256(fs.readFileSync(path.join(root, 'prebuilds', name, file)));
    assert.equal(digest('arc_safe_fs.node'), artifacts[name].sha256, name);
    for (const { file, sha256: expected } of Object.values(artifacts[name].executables ?? {})) assert.equal(digest(file), expected, file);
  }
});

test('linux executables keep the executable bit', committedOnly, () => {
  for (const name of ['linux-arm64-gnu', 'linux-x64-gnu']) {
    assert.notEqual(fs.statSync(path.join(root, 'prebuilds', name, 'arc-sandbox')).mode & 0o111, 0, name);
  }
});
