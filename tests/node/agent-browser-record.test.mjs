import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {agentBrowserRecordPath, resolveAgentBrowser, syncAgentBrowserRecord} from '../../lib/installer/agent-browser.mjs';
import {prepareOperation, executeOperation} from '../../lib/management/operations.mjs';
import {runtimeCoreRoot} from '../../lib/installer/runtime-core.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {hostRuntime, loadNative} from '../../lib/safe-fs/native.mjs';
import {isPrivate} from '../../lib/safe-fs/private-dir.mjs';
import {copyPackageSource} from './fixtures/installed-layout.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const darwin = {platform: 'darwin', arch: 'arm64'};
const windows = process.platform === 'win32';
const native = loadNative({artifactDirectory: 'build/native'});
const safeFs = {openRoot: directory => openRoot(directory, {native})};

function temporaryRoot(t) {
 const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-browser-record-')));
 t.after(() => removeTree(root));
 return root;
}

// The win32 program has to run `--version`, so the real fixture is a copy of Node; injected cases only need bytes.
function addWindowsProgram(packageRoot, {nested = false, version = '0.45.1', runnable = windows} = {}) {
 const wrapper = path.join(packageRoot, 'node_modules/agent-browser');
 const modules = nested ? path.join(wrapper, 'node_modules') : path.join(packageRoot, 'node_modules');
 const platformPackage = path.join(modules, '@agent-browser/cli-win32-x64-msvc');
 const executable = path.join(platformPackage, 'bin', 'agent-browser.exe');
 fs.mkdirSync(wrapper, {recursive: true});
 fs.writeFileSync(path.join(wrapper, 'package.json'), JSON.stringify({version}));
 fs.mkdirSync(path.dirname(executable), {recursive: true});
 fs.writeFileSync(path.join(platformPackage, 'package.json'), '{}');
 if (runnable) fs.copyFileSync(process.execPath, executable);
 else fs.writeFileSync(executable, 'exit 1', {mode: 0o755});
 return {version, executable, sha256: 'sha256:' + createHash('sha256').update(fs.readFileSync(executable)).digest('hex')};
}

function addProgram(packageRoot, {runtime = darwin, nested = false, version = '0.45.1'} = {}) {
 if (runtime.platform === 'win32') return addWindowsProgram(packageRoot, {nested, version});
 const wrapper = path.join(packageRoot, 'node_modules/agent-browser');
 const modules = nested ? path.join(wrapper, 'node_modules') : path.join(packageRoot, 'node_modules');
 const suffix = runtime.platform === 'linux' ? '-gnu' : '';
 const platformPackage = path.join(modules, `@agent-browser/cli-${runtime.platform}-${runtime.arch}${suffix}`);
 const executable = path.join(platformPackage, 'program');
 fs.mkdirSync(wrapper, {recursive: true});
 fs.writeFileSync(path.join(wrapper, 'package.json'), JSON.stringify({version}));
 fs.mkdirSync(path.join(platformPackage, 'bin'), {recursive: true});
 fs.writeFileSync(path.join(platformPackage, 'package.json'), '{}');
 const bytes = '#!/bin/sh\n# ' + version + '\n';
 fs.writeFileSync(executable, bytes, {mode: 0o755});
 fs.symlinkSync('../program', path.join(platformPackage, 'bin/agent-browser'));
 return {version, executable, sha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex')};
}

function installation(t, {withProgram = true} = {}) {
 const root = temporaryRoot(t);
 const packageRoot = path.join(root, 'package');
 const userHome = path.join(root, 'home');
 fs.mkdirSync(packageRoot);
 fs.mkdirSync(path.join(userHome, '.arc'), {recursive: true});
 copyPackageSource(packageRoot);
 const program = withProgram ? addProgram(packageRoot, {runtime: hostRuntime()}) : null;
 const context = {packageRoot, userHome, cwd: userHome, env: {}, safeFs,
  mcp: {ensure: async () => ({status: 'ok', registrations: {}, rows: []})}};
 const prepare = (kind, target) => prepareOperation(context, {kind, target, language: 'en', skipGlobal: true, removeCli: false});
 const execute = prepared => executeOperation(context, prepared);
 return {context, packageRoot, userHome, program, recordPath: path.join(userHome, '.arc/agent-browser.json'),
  prepare, execute, run: async (kind, target) => execute(await prepare(kind, target))};
}

const readRecord = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function assertInstalled(result) {
 assert.equal(result.code, 0);
 assert.ok(result.results.length);
 for (const item of result.results) {
  assert.equal(item.status, 'installed');
  assert.equal(item.error, null);
 }
}

for (const [label, runtime, nested] of [
 ['nested darwin', darwin, true],
 ['hoisted glibc Linux', {platform: 'linux', arch: 'x64', glibc: '2.28'}, false],
]) {
 test(`${label} resolves the real executable and hashes its contents`, t => {
  const packageRoot = temporaryRoot(t);
  const expected = addProgram(packageRoot, {runtime, nested});
  assert.deepEqual(resolveAgentBrowser({packageRoot, runtime}), expected);
 });
}

test('unsupported, missing and non-executable programs resolve to null', t => {
 const packageRoot = temporaryRoot(t);
 assert.equal(resolveAgentBrowser({packageRoot, runtime: darwin}), null);
 const {executable} = addProgram(packageRoot);
 assert.equal(resolveAgentBrowser({packageRoot, runtime: {...darwin, arch: 'ia32'}}), null);
 assert.equal(resolveAgentBrowser({packageRoot, runtime: {platform: 'linux', arch: 'x64'}}), null);
 // win32 has no execute bit; its `--version` cases are below.
 if (windows) return;
 fs.chmodSync(executable, 0o644);
 assert.equal(resolveAgentBrowser({packageRoot, runtime: darwin}), null);
});

test('an agent-browser package found only on NODE_PATH is ignored', t => {
 const userHome = temporaryRoot(t);
 const globalRoot = path.join(userHome, 'global');
 const packageRoot = path.join(userHome, 'package');
 fs.mkdirSync(packageRoot);
 addProgram(globalRoot);
 const moduleUrl = new URL('../../lib/installer/agent-browser.mjs', import.meta.url).href;
 const script = `import {resolveAgentBrowser} from ${JSON.stringify(moduleUrl)};
 console.log(JSON.stringify(resolveAgentBrowser({packageRoot: process.argv[1], runtime: {platform: 'darwin', arch: 'arm64'}})));`;
 const output = execFileSync(process.execPath, ['--input-type=module', '-e', script, packageRoot], {
  encoding: 'utf8', env: {...process.env, HOME: userHome, NODE_PATH: path.join(globalRoot, 'node_modules')},
 });
 assert.equal(output.trim(), 'null');
});

test('record has exact keys and mode 0600 and unchanged content keeps its timestamp', t => {
 const userHome = temporaryRoot(t);
 const program = addProgram(userHome);
 const result = syncAgentBrowserRecord({userHome, program, now: Date.parse('2026-12-19T00:00:00.000Z')});
 assert.equal(result.status, 'written');
 assert.equal(result.path, path.join(userHome, '.arc/agent-browser.json'));
 assert.deepEqual(readRecord(result.path), {schema: 1, ...program, recordedAt: '2026-12-19T00:00:00.000Z'});
 if (windows) assert.equal(isPrivatePath(result.path), true);
 else assert.equal(fs.statSync(result.path).mode & 0o777, 0o600);
 assert.equal(syncAgentBrowserRecord({userHome, program, now: 0}).status, 'unchanged');
 assert.equal(readRecord(result.path).recordedAt, '2026-12-19T00:00:00.000Z');
});

test('missing optional program removes the old record and keeps Configure successful', async t => {
 const {recordPath, prepare, execute} = installation(t, {withProgram: false});
 fs.writeFileSync(recordPath, '{}');
 const prepared = await prepare('install', 'codex');
 assert.ok(prepared.plans[0].summary.includes('agent-browser: not installed'));
 assertInstalled(await execute(prepared));
 assert.equal(fs.existsSync(recordPath), false);
});

for (const withProgram of [true, false]) {
 test(`failed record ${withProgram ? 'write' : 'removal'} reports path and reason and keeps Configure successful`, async t => {
  const {recordPath, run} = installation(t, {withProgram});
  fs.mkdirSync(recordPath);
  const result = await run('install', 'codex');
  assertInstalled(result);
  assert.ok(result.results[0].residualPaths.some(value => value.startsWith(recordPath + ' (') && /EACCES|EISDIR|EPERM/.test(value)));
 });
}

test('Configure records the program and refreshes it with an unchanged runtime core', async t => {
 const {program, recordPath, prepare, execute} = installation(t);
 const initial = await prepare('install', 'codex');
 assert.ok(initial.plans[0].summary.includes('agent-browser: 0.45.1'));
 assertInstalled(await execute(initial));
 const {recordedAt, ...record} = readRecord(recordPath);
 assert.deepEqual(record, {schema: 1, ...program});
 assert.ok(Number.isFinite(Date.parse(recordedAt)));
 // Appended bytes keep the win32 copy runnable.
 const bytes = windows ? Buffer.concat([fs.readFileSync(program.executable), Buffer.from('replacement')]) : '#!/bin/sh\n# replacement\n';
 fs.writeFileSync(program.executable, bytes);
 const next = await prepare('install', 'codex');
 assert.equal(next.plans[0].runtimeCore.unchanged, true);
 assertInstalled(await execute(next));
 assert.equal(readRecord(recordPath).sha256, 'sha256:' + createHash('sha256').update(bytes).digest('hex'));
});

test('a failed core publication leaves the record absent', async t => {
 const {context, userHome, recordPath, run} = installation(t);
 context.hooks = {fault(event) {
  if (event.phase === 'before-publish' && event.path === runtimeCoreRoot(userHome)) throw Error('forced core publication failure');
 }};
 const result = await run('install', 'codex');
 assert.equal(result.code, 1);
 assert.equal(result.results[0].status, 'failed');
 assert.equal(fs.existsSync(recordPath), false);
});

test('the last uninstall removes the record even when the runtime core is absent', async t => {
 const {userHome, recordPath, run} = installation(t);
 assertInstalled(await run('install', 'codex'));
 fs.writeFileSync(recordPath, '{}');
 fs.rmSync(runtimeCoreRoot(userHome), {recursive: true});
 assert.equal((await run('uninstall', 'codex')).code, 0);
 assert.equal(fs.existsSync(recordPath), false);
});

test('the record stays while another ARC home remains', async t => {
 const {recordPath, run} = installation(t);
 assertInstalled(await run('install', 'claude'));
 assertInstalled(await run('install', 'codex'));
 assert.equal((await run('uninstall', 'codex')).code, 0);
 assert.equal(fs.existsSync(recordPath), true);
 assert.equal((await run('uninstall', 'claude')).code, 0);
 assert.equal(fs.existsSync(recordPath), false);
});

test('record paths are scoped to the supplied user home', t => {
 const userHome = temporaryRoot(t);
 assert.equal(agentBrowserRecordPath(userHome), path.join(userHome, '.arc/agent-browser.json'));
});

function isPrivatePath(target) {
 const root = openRoot(path.dirname(target));
 try {
  const handle = root.openFile(path.basename(target));
  try { return isPrivate(handle); } finally { handle.close(); }
 } finally { root.close(); }
}

const win32 = {platform: 'win32', arch: 'x64'};

test('win32 x64 resolves bin/agent-browser.exe only after --version runs', t => {
 const packageRoot = temporaryRoot(t);
 const expected = addWindowsProgram(packageRoot, {runnable: false});
 const asked = [];
 assert.deepEqual(resolveAgentBrowser({packageRoot, runtime: win32, runVersion: file => asked.push(file)}), expected);
 assert.deepEqual(asked, [expected.executable]);
 assert.equal(resolveAgentBrowser({packageRoot, runtime: win32, runVersion: () => { throw Error('exit 1'); }}), null);
 // The default runner cannot start this file.
 assert.equal(resolveAgentBrowser({packageRoot, runtime: win32}), null);
});

test('win32 arm64 has no program and POSIX never runs --version', t => {
 const packageRoot = temporaryRoot(t);
 addWindowsProgram(packageRoot, {runnable: false});
 const never = () => assert.fail('--version must not run');
 assert.equal(resolveAgentBrowser({packageRoot, runtime: {platform: 'win32', arch: 'arm64'}, runVersion: never}), null);
 const posix = temporaryRoot(t);
 const expected = addProgram(posix);
 assert.deepEqual(resolveAgentBrowser({packageRoot: posix, runtime: darwin, runVersion: never}), expected);
});

test('win32 record is judged and written by privacy, not by mode bits', t => {
 const userHome = temporaryRoot(t);
 const program = {version: '0.45.1', executable: 'C:\\agent-browser.exe', sha256: 'sha256:00'};
 const restricted = new Set(), calls = [];
 const privacy = {
  ensureDirectory: directory => { calls.push('directory'); fs.mkdirSync(directory, {recursive: true}); },
  isPrivate: filename => restricted.has(filename),
  write: (filename, bytes) => { calls.push('write'); fs.writeFileSync(filename, bytes); fs.chmodSync(filename, 0o666); restricted.add(filename); },
 };
 const sync = () => syncAgentBrowserRecord({userHome, program, now: 0, platform: 'win32', privacy});
 const first = sync();
 assert.equal(first.status, 'written', first.reason);
 assert.equal(sync().status, 'unchanged');
 restricted.clear();
 assert.equal(sync().status, 'written');
 assert.deepEqual(calls, ['directory', 'write', 'directory', 'directory', 'write']);
});

test('real win32 DACL: the record is private and recognized as current', {
 skip: !windows && 'the DACL exists only on win32',
}, t => {
 const userHome = temporaryRoot(t);
 const program = addWindowsProgram(userHome);
 assert.deepEqual(resolveAgentBrowser({packageRoot: userHome, runtime: win32}), program);
 const first = syncAgentBrowserRecord({userHome, program});
 assert.equal(first.status, 'written', first.reason);
 assert.equal(isPrivatePath(first.path), true);
 assert.equal(syncAgentBrowserRecord({userHome, program}).status, 'unchanged');
});
