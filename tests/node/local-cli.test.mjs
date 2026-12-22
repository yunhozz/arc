import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {checkWindowsCommandLine, resolveCommand, resolveLocalCli, windowsCommandLineLength} from '../../lib/runtime/local-cli.mjs';

const npmDir = 'C:\\npm';
const fixtures = Object.fromEntries(['claude', 'codex', 'gemini'].map(name =>
  [name, fs.readFileSync(new URL(`./fixtures/win32-shims/${name}.cmd`, import.meta.url), 'utf8')]));
const shimTargets = {
  claude: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
  codex: 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js',
  gemini: 'C:\\npm\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js',
};

function win(command, {files = [], shims = {}, env = {Path: npmDir}, cwd, realpaths = {}, visited} = {}) {
  const shimPaths = new Map(Object.entries(shims).map(([name, body]) => [path.win32.join(npmDir, `${name}.cmd`), body]));
  const io = {
    statSync(file) {
      visited?.push(file);
      if (files.includes(file) || shimPaths.has(file)) return {isFile: () => true};
      throw new Error(`Missing file: ${file}`);
    },
    readFileSync: file => shimPaths.get(file),
    realpathSync: file => realpaths[file] ?? file,
  };
  return resolveCommand(command, {env, cwd, platform: 'win32', io});
}

test('win32 resolves npm shims from the W16 fixtures', () => {
  const options = {shims: fixtures, files: [...Object.values(shimTargets), 'C:\\npm\\node.exe']};
  assert.deepEqual(win('claude', options), {file: shimTargets.claude, prefixArgs: []});
  assert.deepEqual(win('codex', {...options, env: {PATH: npmDir}}),
    {file: process.execPath, prefixArgs: [shimTargets.codex]});
  assert.deepEqual(win('gemini', {...options, env: {pAtH: npmDir}}),
    {file: process.execPath, prefixArgs: [shimTargets.gemini]});
});

test('win32 shim parsing accepts CRLF and LF fixtures', () => {
  for (const [name, body] of Object.entries(fixtures)) {
    const files = [shimTargets[name]];
    const lf = win(name, {files, shims: {[name]: body.replace(/\r?\n/g, '\n')}});
    const crlf = win(name, {files, shims: {[name]: body.replace(/\r?\n/g, '\r\n')}});
    assert.deepEqual(crlf, lf);
    assert.ok(crlf.file);
  }
});

test('win32 candidate order is .exe, .com, .cmd and skips extensionless, .ps1, .bat', () => {
  const shims = {x: '"%~dp0\\target.com" %*'};
  const target = 'C:\\npm\\target.com';
  const exe = 'C:\\npm\\x.exe';
  const com = 'C:\\npm\\x.com';
  assert.deepEqual(win('x', {shims, files: [target, exe, com]}), {file: exe, prefixArgs: []});
  assert.deepEqual(win('x', {shims, files: [target, com]}), {file: com, prefixArgs: []});
  assert.deepEqual(win('x', {shims, files: [target]}), {file: target, prefixArgs: []});
  assert.deepEqual(win('x', {files: ['C:\\npm\\x', 'C:\\npm\\x.ps1', 'C:\\npm\\x.bat']}),
    {reason: 'cli_not_found'});
});

test('win32 PATH drops empty and relative entries and never uses cwd', () => {
  const visited = [];
  assert.deepEqual(win('x', {env: {Path: ';.;bin;C:bin;C:\\a'}, cwd: 'C:\\repo',
    files: ['C:\\repo\\x.exe', 'C:\\a\\x.exe'], visited}),
  {file: 'C:\\a\\x.exe', prefixArgs: []});
  assert.deepEqual(visited, ['C:\\a\\x.exe']);
});

test('win32 picks the first case-variant PATH key in key order', () => {
  const files = ['C:\\a\\x.exe', 'C:\\b\\x.exe'];
  assert.deepEqual(win('x', {env: {PATH: 'C:\\a', Path: 'C:\\b'}, files}),
    {file: files[0], prefixArgs: []});
  assert.deepEqual(win('x', {env: {Path: 'C:\\b', PATH: 'C:\\a'}, files}),
    {file: files[1], prefixArgs: []});
});

test('win32 rejects unsupported shims', () => {
  const unsupported = {reason: 'cli_unsupported_launcher'};
  for (const body of ['"%dp0%\\NODE.EXE"', '"%dp0%\\a.exe" "%dp0%\\b.exe"',
    '"%dp0%\\..\\a.exe"', '"%dp0%\\a.bat"', '"%dp0%\\missing.js"']) {
    assert.deepEqual(win('x', {shims: {x: body},
      files: ['C:\\npm\\a.exe', 'C:\\npm\\b.exe', 'C:\\a.exe', 'C:\\npm\\a.bat']}), unsupported, body);
  }
  assert.deepEqual(win('x', {shims: {x: '"%dp0%\\a.exe"'}, files: ['C:\\elsewhere\\a.exe'],
    realpaths: {'C:\\npm\\a.exe': 'C:\\elsewhere\\a.exe'}}), unsupported);
});

test('windowsCommandLineLength follows libuv quoting', () => {
  assert.equal(windowsCommandLineLength('C:\\a b\\x.exe', ['a', '', 'b"c']), 26);
  assert.equal(windowsCommandLineLength('x', ['a b\\']), 9);
  assert.equal(windowsCommandLineLength('x', ['a\\b', '\\\\"', '\t', '😀']), 21);
});

test('checkWindowsCommandLine rejects above 32000 on win32 only', () => {
  const arg = ' '.repeat(31995) + '\\';
  assert.equal(windowsCommandLineLength('x', [arg]), 32001);
  assert.deepEqual(checkWindowsCommandLine('x', [arg], 'win32'), {reason: 'command_line_too_long'});
  assert.equal(checkWindowsCommandLine('x', [arg.slice(1)], 'win32'), null);
  assert.equal(checkWindowsCommandLine('x', [arg], 'darwin'), null);
});

test('POSIX resolution is unchanged and prefixArgs is empty', {skip: process.platform === 'win32'}, t => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-local-cli-')));
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const file = path.join(cwd, 'codex');
  const env = {PATH: ''};
  fs.writeFileSync(file, '', {mode: 0o600});
  assert.deepEqual(resolveCommand('codex', {cwd, env}), {reason: 'cli_not_found'});
  fs.chmodSync(file, 0o700);
  assert.deepEqual(resolveCommand('codex', {cwd, env}), {file, prefixArgs: []});
  const cli = resolveLocalCli('codex', {cwd, userHome: cwd, env});
  assert.equal(cli.executable, file);
  assert.deepEqual(cli.prefixArgs, []);
  assert.ok(Object.isFrozen(cli));
  assert.ok(Object.isFrozen(cli.prefixArgs));
});

// T7 (CI only): the C5 rules against real files, real shims and real processes on Windows.
const realWindows = {skip: process.platform !== 'win32' && 'requires a real Windows file system and process creation'};

test('win32 real npm .cmd shims and .exe files resolve and run without a shell', realWindows, async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-local-cli-win-')));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const shimTargetDirs = {
    codex: ['node_modules', '@openai', 'codex', 'bin'],
    gemini: ['node_modules', '@google', 'gemini-cli', 'bundle'],
    claude: ['node_modules', '@anthropic-ai', 'claude-code', 'bin'],
  };
  // A script run sees argv = [node, script, ...args]; the .exe probe runs with -p and sees [node, ...args].
  // -p prints the expression value after the write, so end with an empty string to keep stdout pure JSON.
  const probe = "process.stdout.write(JSON.stringify(process.argv.slice(1))) && ''";
  const scriptProbe = 'process.stdout.write(JSON.stringify(process.argv.slice(2)))';
  for (const [name, parts] of Object.entries(shimTargetDirs)) {
    fs.mkdirSync(path.join(dir, ...parts), {recursive: true});
    fs.writeFileSync(path.join(dir, `${name}.cmd`), fixtures[name]);
  }
  fs.writeFileSync(path.join(dir, ...shimTargetDirs.codex, 'codex.js'), scriptProbe);
  fs.writeFileSync(path.join(dir, ...shimTargetDirs.gemini, 'gemini.js'), scriptProbe);
  fs.copyFileSync(process.execPath, path.join(dir, ...shimTargetDirs.claude, 'claude.exe'));
  fs.copyFileSync(path.join(dir, ...shimTargetDirs.claude, 'claude.exe'), path.join(dir, 'plain.exe'));
  const env = {Path: dir, SystemRoot: process.env.SystemRoot};
  const run = (resolved, args) => spawnSync(resolved.file, [...resolved.prefixArgs, ...args], {encoding: 'utf8', shell: false, windowsHide: true, timeout: 30000});

  const codex = resolveCommand('codex', {env, cwd: dir});
  assert.deepEqual(codex, {file: process.execPath, prefixArgs: [path.join(dir, ...shimTargetDirs.codex, 'codex.js')]}, JSON.stringify(codex));
  const gemini = resolveCommand('gemini', {env, cwd: dir});
  assert.deepEqual(gemini, {file: process.execPath, prefixArgs: [path.join(dir, ...shimTargetDirs.gemini, 'gemini.js')]}, JSON.stringify(gemini));
  const claude = resolveCommand('claude', {env, cwd: dir});
  assert.deepEqual(claude, {file: path.join(dir, ...shimTargetDirs.claude, 'claude.exe'), prefixArgs: []}, JSON.stringify(claude));
  const plain = resolveCommand('plain', {env, cwd: dir});
  assert.deepEqual(plain, {file: path.join(dir, 'plain.exe'), prefixArgs: []}, JSON.stringify(plain));

  for (const [name, resolved] of [['codex', codex], ['gemini', gemini]]) {
    const result = run(resolved, ['--flag', 'two words', 'quote"d']);
    assert.equal(result.status, 0, `${name}: status=${result.status} error=${result.error?.message} stderr=${result.stderr}`);
    assert.deepEqual(JSON.parse(result.stdout), ['--flag', 'two words', 'quote"d'], name);
  }
  for (const [name, resolved] of [['claude', claude], ['plain', plain]]) {
    const result = run(resolved, ['-p', probe, '--', 'x y']);
    assert.equal(result.status, 0, `${name}: status=${result.status} error=${result.error?.message} stderr=${result.stderr}`);
    assert.deepEqual(JSON.parse(result.stdout), ['x y'], name);
  }
  const missing = resolveCommand('absent', {env, cwd: dir});
  assert.deepEqual(missing, {reason: 'cli_not_found'});
});

test('win32 a real shim that points outside its directory or at a missing file is refused', realWindows, t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-local-cli-win-')));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.writeFileSync(path.join(dir, 'escape.cmd'), '"%dp0%\\..\\other.exe" %*\r\n');
  fs.writeFileSync(path.join(dir, 'missing.cmd'), '"%dp0%\\absent.js" %*\r\n');
  fs.writeFileSync(path.join(dir, 'batch.cmd'), '"%dp0%\\inner.bat" %*\r\n');
  fs.writeFileSync(path.join(dir, 'inner.bat'), '@echo off\r\n');
  for (const name of ['escape', 'missing', 'batch']) {
    assert.deepEqual(resolveCommand(name, {env: {Path: dir}, cwd: dir}), {reason: 'cli_unsupported_launcher'}, name);
  }
});

test('win32 the fixture fake CLI resolves through resolveLocalCli and answers the Codex auth probe', realWindows, async t => {
  const {installFakeCli, WINDOWS_BASE_ENV} = await import('./role-fixtures.mjs');
  const {probeCodexAuthStatus, resolveLocalCli} = await import('../../lib/runtime/local-cli.mjs');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-fake-cli-')));
  t.after(() => fs.rmSync(base, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}));
  const binDir = path.join(base, 'bin');
  const cli = await installFakeCli(t, binDir, 'codex', {version: 'codex-cli 0.167.0'});
  const env = {Path: binDir, ...WINDOWS_BASE_ENV, [cli.envName]: cli.scenarioPath};
  const context = resolveLocalCli('codex', {cwd: base, userHome: base, env});
  assert.equal(context.reason, undefined, JSON.stringify(context));
  assert.equal(context.executable, process.execPath);
  assert.deepEqual(context.prefixArgs, [path.join(binDir, 'codex.js')]);
  const version = spawnSync(context.executable, [...context.prefixArgs, '--version'], {encoding: 'utf8', env, shell: false, windowsHide: true, timeout: 30000});
  assert.equal(version.stdout, 'codex-cli 0.167.0', `status=${version.status} stderr=${version.stderr}`);
  assert.deepEqual(await probeCodexAuthStatus(context, {timeoutMs: 20000}), {platform: 'codex', authStatus: 'authenticated'});
});
