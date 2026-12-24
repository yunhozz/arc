// Windows end-to-end: the `npm pack` result is installed into a temporary prefix and the installed package's modules run in
// separate node processes against a temporary user home. CI puts this build's win32-x64 prebuild and MANIFEST in place first.
// The MCP case uses the real `HKCU ... Run` value and fails without touching it when one already exists.
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {npmExecutable, searchPath} from '../../lib/npm/context.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const WIN32 = process.platform === 'win32';
const windowsTest = (name, timeout, run) => test(name, {skip: !WIN32 && 'Windows end-to-end only', timeout}, run);
const sourceRoot = fileURLToPath(new URL('../../', import.meta.url));
const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const runValue = 'ARC MCP';
const systemFile = (...parts) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...parts);

// Tokens reach Claude's command line and `claude mcp get` output, so every captured text passes through here.
const redact = text => String(text ?? '')
  .replace(/Bearer\s+[A-Za-z0-9_-]+/g, 'Bearer <redacted>')
  .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '<redacted>');
const show = value => redact(JSON.stringify(value, null, 1));
const tail = text => redact(text).slice(-6000);

let shared;
const scratch = [];
after(async () => {
  for (const directory of scratch.reverse()) {
    try {
      await removeTree(directory);
    } catch (error) {
      console.log('# leftover ' + directory + ': ' + error.message);
    }
  }
});

function temporary(prefix) {
  const directory = fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), prefix)));
  scratch.push(directory);
  return directory;
}

// Output goes to files, not pipes: a detached grandchild that kept a pipe open would stall the parent.
async function execute(file, args, {env, cwd, timeout = 240000} = {}) {
  const output = temporary('arc-e2e-out-');
  const stdoutFile = path.join(output, 'stdout'), stderrFile = path.join(output, 'stderr');
  const fds = [fs.openSync(stdoutFile, 'w'), fs.openSync(stderrFile, 'w')];
  const started = Date.now();
  let code = null, signal = null, spawnError;
  try {
    const child = spawn(file, args, {env, cwd, timeout, stdio: ['ignore', ...fds], windowsHide: true});
    [code, signal] = await once(child, 'exit');
  } catch (error) {
    spawnError = error.message;
  } finally {
    for (const fd of fds) fs.closeSync(fd);
  }
  return {
    command: [file, ...args].map(redact), code, signal, spawnError, elapsedMs: Date.now() - started,
    stdout: fs.readFileSync(stdoutFile, 'utf8'), stderr: fs.readFileSync(stderrFile, 'utf8'),
  };
}
const describe = result => show({...result, stdout: tail(result.stdout), stderr: tail(result.stderr)});
async function succeed(file, args, options) {
  const result = await execute(file, args, options);
  assert.equal(result.code, 0, describe(result));
  return result;
}

// Environment for every child: the runner's Windows variables, with each user folder replaced by a temporary one.
function sandboxEnv(userHome, {prefix, npmRootDirectory}) {
  const dropped = /^(npm_|arc_|xdg_|anthropic_|openai_|claude_|codex_|gemini_|grok_)|_proxy$|^(node_options|node_path|node_use_env_proxy)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !dropped.test(name)));
  for (const name of Object.keys(env)) {
    if (['userprofile', 'home', 'appdata', 'localappdata', 'homedrive', 'homepath'].includes(name.toLowerCase())) delete env[name];
  }
  const appData = path.join(userHome, 'AppData', 'Roaming'), localAppData = path.join(userHome, 'AppData', 'Local');
  for (const directory of [appData, localAppData]) fs.mkdirSync(directory, {recursive: true});
  return {
    ...env,
    USERPROFILE: userHome, HOME: userHome, APPDATA: appData, LOCALAPPDATA: localAppData,
    npm_config_cache: path.join(npmRootDirectory, 'cache'),
    npm_config_userconfig: path.join(npmRootDirectory, 'user.npmrc'),
    npm_config_globalconfig: path.join(npmRootDirectory, 'global.npmrc'),
    npm_config_prefix: prefix,
    npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false',
  };
}

// Runs inside the installed package. Everything it imports comes from that package.
const driver = `import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [inputFile, outputFile] = process.argv.slice(2);
const input = JSON.parse(fs.readFileSync(inputFile, 'utf8'));
const load = relative => import(pathToFileURL(path.join(input.packageRoot, relative)).href);
const failureOf = error => error && {
  name: error.name, code: error.code, reason: error.reason, path: error.path, rollback: error.rollback,
  message: error.message, residualPaths: error.residualPaths, causeCode: error.cause?.code, causeMessage: error.cause?.message,
  cause2Code: error.cause?.cause?.code,
};
const report = result => result && {
  status: result.status, code: result.code, error: failureOf(result.error),
  results: result.results?.map(item => ({platform: item.platform, status: item.status, rollback: item.rollback,
    residualPaths: item.residualPaths, error: failureOf(item.error)})),
  mcp: result.mcp && {status: result.mcp.status, reason: result.mcp.reason, rows: result.mcp.rows},
  platforms: result.platforms, messages: result.messages, residualPaths: result.residualPaths,
};
async function main() {
  const userHome = process.env.USERPROFILE ?? process.env.HOME;
  if (input.op === 'npm-context') {
    const {inspectNpmContext} = await load('lib/npm/context.mjs');
    return inspectNpmContext({packageRoot: input.packageRoot, entryPath: path.join(input.packageRoot, 'bin', 'arc.mjs')});
  }
  const api = await load('lib/management/operations.mjs');
  const mcp = input.mcp
    ? (await load('lib/management/mcp.mjs')).createMcpStep({run: (await load('lib/management/mcp.mjs')).runCommand})
    : undefined;
  if (input.op === 'reapply') {
    const {reapplyConfiguration} = await load('lib/management/reapply.mjs');
    return report(await reapplyConfiguration({packageRoot: input.packageRoot, userHome, cwd: process.cwd(), env: process.env,
      mcp: {ensure: async () => ({rows: []})}}));
  }
  const context = await api.createManagementContext({packageRoot: input.packageRoot, userHome, ...(mcp ? {mcp} : {})});
  if (input.op === 'disable' || input.op === 'enable') return report({mcp: await mcp[input.op](context)});
  let options = input.options;
  if (input.op === 'preset') {
    const {loadModelConfig} = await load('lib/models/index.mjs');
    const {loadStaticModelCatalog} = await load('lib/models/static-catalog.mjs');
    const {installerRegistryOf} = await load('lib/platforms/index.mjs');
    const {resolveTarget} = await load('lib/installer/targets.mjs');
    const target = resolveTarget(options.target, context);
    const field = installerRegistryOf(context).getPlatform(options.target).models.effortField;
    const current = loadModelConfig(fs.readFileSync(path.join(target.home, 'skills', 'arc', 'models.toml')), options.target).roles;
    const {catalog} = await loadStaticModelCatalog(options.target);
    const next = catalog.pairs.find(pair => pair.model !== current.arc_scouter.model || pair.effort !== current.arc_scouter[field]);
    options = {...options, verifiedCatalog: catalog,
      roles: {...current, arc_scouter: {...current.arc_scouter, model: next.model, [field]: next.effort}}};
  }
  return report(await api.executeOperation(context, await api.prepareOperation(context, options)));
}
main()
  .then(result => ({ok: true, result}), error => ({ok: false, error: {...failureOf(error), stack: error.stack}}))
  .then(value => fs.writeFileSync(outputFile, JSON.stringify(value)));
`;

// Packs this checkout once and installs it globally into a temporary prefix.
function installedPackage() {
  shared ??= (async () => {
    const root = temporary('arc e2e package '), prefix = path.join(root, 'prefix with spaces');
    for (const name of ['user.npmrc', 'global.npmrc']) fs.writeFileSync(path.join(root, name), '');
    const driverFile = path.join(root, 'driver.mjs');
    fs.writeFileSync(driverFile, driver);
    const npmCli = npmExecutable(process.env);
    const env = sandboxEnv(path.join(root, 'home'), {prefix, npmRootDirectory: root});
    const packed = await succeed(process.execPath,
      [npmCli, 'pack', sourceRoot, '--ignore-scripts', '--offline', '--json', '--pack-destination', root], {env, cwd: root});
    const output = JSON.parse(packed.stdout);
    const record = Array.isArray(output) ? output[0] : output['@yunhozz/arc'];
    await succeed(process.execPath, [npmCli, 'install', '--global', '--prefix', prefix, '--ignore-scripts', '--offline',
      '--omit=optional', path.join(root, record.filename)], {env, cwd: root});
    const packageRoot = path.join(prefix, ...(WIN32 ? [] : ['lib']), 'node_modules', '@yunhozz', 'arc');
    return {root, prefix, npmCli, driverFile, packageRoot};
  })();
  return shared;
}

async function sandbox(prefixName) {
  const pkg = await installedPackage();
  const userHome = temporary(prefixName);
  const env = sandboxEnv(userHome, {prefix: pkg.prefix, npmRootDirectory: pkg.root});
  let count = 0;
  async function operate(input) {
    const inputFile = path.join(pkg.root, `op-${path.basename(userHome)}-${++count}.json`), outputFile = inputFile + '.result';
    fs.writeFileSync(inputFile, JSON.stringify({packageRoot: pkg.packageRoot, ...input}));
    const child = await execute(process.execPath, [pkg.driverFile, inputFile, outputFile], {env, cwd: userHome, timeout: 300000});
    assert.ok(fs.existsSync(outputFile), describe(child));
    const value = JSON.parse(fs.readFileSync(outputFile, 'utf8'));
    return {...value, detail: show({input: {op: input.op, options: input.options}, ...value,
      child: {code: child.code, signal: child.signal, spawnError: child.spawnError, stderr: tail(child.stderr)}})};
  }
  async function completed(input) {
    const value = await operate(input);
    assert.ok(value.ok, value.detail);
    return value;
  }
  return {pkg, userHome, env, operate, completed};
}

// Every entry below `root`; links are listed, not followed.
function walk(root, relative = '') {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, relative), {withFileTypes: true});
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return entries.flatMap(entry => {
    const name = path.join(relative, entry.name);
    return [{name, directory: entry.isDirectory()}, ...(entry.isDirectory() ? walk(root, name) : [])];
  });
}
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const treeDigest = root => Object.fromEntries(walk(root).filter(entry => !entry.directory)
  .map(entry => [entry.name, digest(path.join(root, entry.name))]));
const assertNoStage = userHome => assert.deepEqual(
  walk(userHome).filter(entry => path.basename(entry.name).startsWith('.arc-stage-')).map(entry => entry.name), []);

function installedFiles(userHome) {
  const home = path.join(userHome, '.codex');
  return {
    home,
    skill: path.join(home, 'skills', 'arc'),
    skillFile: path.join(home, 'skills', 'arc', 'SKILL.md'),
    settings: path.join(home, 'skills', 'arc', 'settings.toml'),
    scouter: path.join(home, 'agents', 'arc-scouter.toml'),
    instructions: path.join(home, 'AGENTS.md'),
  };
}
const install = {kind: 'install', target: 'codex', language: 'ko'};
const succeeded = (value, status) => {
  assert.equal(value.result.code, 0, value.detail);
  assert.deepEqual(value.result.results.filter(item => item.platform === 'codex').map(item => item.status), [status], value.detail);
};

// `install.cmd` takes `node` from PATH. It is named relatively from its own folder because cmd.exe does not read
// Node's argument quoting; a `&` or a space in that folder still reaches the script through `%~dp0`.
// `onlyPath` replaces the whole search path, including the folder of this node.
function entryRuns(directory, env, firstOnPath = [], onlyPath) {
  const pathKey = Object.keys(env).find(name => name.toLowerCase() === 'path') ?? 'Path';
  const searched = (onlyPath ?? [...firstOnPath, path.dirname(process.execPath), env[pathKey]]).join(';');
  const options = {cwd: directory, env: {...env, [pathKey]: searched}};
  return {
    shim: (args, script = 'install.cmd') => execute(process.env.ComSpec ?? systemFile('cmd.exe'), ['/d', '/c', script, ...args], options),
    direct: args => execute(process.execPath, ['bin/arc.mjs', ...args], options),
  };
}
const outcome = ({code, stdout, stderr}) => ({code, stdout, stderr});

windowsTest('install.cmd matches direct arc entry', 600000, async () => {
  const root = temporary('arc e2e cmd ');
  const env = sandboxEnv(path.join(root, 'home'), {prefix: path.join(root, 'prefix'), npmRootDirectory: root});
  // The checkout has `scripts/build.mjs`, so the shim also runs `build.mjs --check`; CI has built it already.
  const {shim, direct} = entryRuns(sourceRoot, env);
  for (const [args, code] of [[['--version'], 0], [['--bad'], 2]]) {
    const expected = await direct(args), actual = await shim(args);
    assert.equal(expected.code, code, describe(expected));
    assert.deepEqual(outcome(actual), outcome(expected), describe(actual));
  }
});

windowsTest('install.cmd runs from a path with spaces', 600000, async () => {
  const {pkg, env} = await sandbox('arc e2e cmd home ');
  const copy = path.join(temporary('arc e2e cmd '), 'arc src &copy');
  fs.cpSync(pkg.packageRoot, copy, {recursive: true});
  const {shim, direct} = entryRuns(copy, env);
  const expected = await direct(['--version']);
  assert.equal(expected.code, 0, describe(expected));
  const packaged = await shim(['--version']);
  assert.deepEqual(outcome(packaged), outcome(expected), describe(packaged));

  // A stale source tree: the stub fails `--check`, so the shim rebuilds and keeps the build output off stdout.
  // `node_modules` exists, so `npm ci` (network) is not run here.
  fs.mkdirSync(path.join(copy, 'node_modules'), {recursive: true});
  const calls = path.join(copy, 'build-calls');
  fs.writeFileSync(path.join(copy, 'scripts', 'build.mjs'), `import fs from 'node:fs';
const check = process.argv.includes('--check');
fs.appendFileSync(new URL('../build-calls', import.meta.url), check ? 'check;' : 'build;');
console.log('stub build output');
process.exitCode = check ? 1 : 0;
`);
  const built = await shim(['--version']);
  assert.equal(built.code, 0, describe(built));
  assert.equal(built.stdout, expected.stdout, describe(built));
  assert.match(built.stderr, /stub build output/, describe(built));
  assert.equal(fs.readFileSync(calls, 'utf8'), 'check;build;', describe(built));
});

// A copy of the installed package with a stub `scripts/build.mjs`, which records each run and ends with the given code.
function stubbedCopy(packageRoot, copy) {
  fs.cpSync(packageRoot, copy, {recursive: true});
  fs.mkdirSync(path.join(copy, 'node_modules'), {recursive: true});
  const calls = path.join(copy, 'build-calls');
  const stubBuild = (checkCode, buildCode) => {
    fs.rmSync(calls, {force: true});
    fs.writeFileSync(path.join(copy, 'scripts', 'build.mjs'), `import fs from 'node:fs';
const check = process.argv.includes('--check');
fs.appendFileSync(new URL('../build-calls', import.meta.url), check ? 'check;' : 'build;');
process.exit(check ? ${checkCode} : ${buildCode});
`);
  };
  const ran = () => fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
  return {stubBuild, ran};
}
// STATUS_ACCESS_VIOLATION: a crashed process ends with a negative code in cmd.exe.
const crashed = -1073741819;

windowsTest('install.cmd treats a negative exit code of the build as a failure', 600000, async () => {
  const {pkg, env} = await sandbox('arc e2e cmd home ');
  const copy = path.join(temporary('arc e2e cmd '), 'arc');
  const {stubBuild, ran} = stubbedCopy(pkg.packageRoot, copy);
  const {shim, direct} = entryRuns(copy, env);
  const expected = await direct(['--version']);
  assert.equal(expected.code, 0, describe(expected));

  stubBuild(crashed, 0);
  const rebuilt = await shim(['--version']);
  assert.deepEqual([rebuilt.code, rebuilt.stdout], [0, expected.stdout], describe(rebuilt));
  assert.equal(ran(), 'check;build;', describe(rebuilt));

  stubBuild(crashed, crashed);
  const failed = await shim(['--version']);
  assert.deepEqual([failed.code, failed.stdout], [1, ''], describe(failed));
  assert.equal(ran(), 'check;build;', describe(failed));
});

windowsTest('install.cmd stops when npm ci fails', 600000, async () => {
  const {pkg, env} = await sandbox('arc e2e cmd home ');
  const root = temporary('arc e2e cmd ');
  const copy = path.join(root, 'arc'), stubs = path.join(root, 'stubs');
  const {stubBuild, ran} = stubbedCopy(pkg.packageRoot, copy);
  stubBuild(0, 0);
  fs.rmSync(path.join(copy, 'node_modules'), {recursive: true, force: true});
  fs.mkdirSync(stubs);
  fs.writeFileSync(path.join(stubs, 'npm.cmd'), '@echo %*>>"%~dp0npm-calls"\r\n@exit /b 1\r\n');
  const {shim} = entryRuns(copy, {...env, npm_config_offline: 'true'}, [stubs]);
  const failed = await shim(['--version']);
  assert.deepEqual([failed.code, failed.stdout], [1, ''], describe(failed));
  assert.equal(fs.readFileSync(path.join(stubs, 'npm-calls'), 'utf8').trim(), 'ci --ignore-scripts', describe(failed));
  assert.equal(ran(), '', describe(failed));
});

windowsTest('install.cmd does not run a node from the current folder', 600000, async () => {
  const {pkg, env} = await sandbox('arc e2e cmd home ');
  // No space or `&` in these names: cmd.exe reads the relative path to `install.cmd` without quoting.
  const root = temporary('arc-e2e-current-');
  const copy = path.join(root, 'arc'), current = path.join(root, 'current');
  const {stubBuild, ran} = stubbedCopy(pkg.packageRoot, copy);
  stubBuild(0, 0);
  fs.mkdirSync(current);
  fs.writeFileSync(path.join(current, 'node.cmd'), '@echo run>>"%~dp0node-cmd-ran"\r\n@exit /b 9\r\n');
  const expected = await entryRuns(copy, env).direct(['--version']);
  assert.equal(expected.code, 0, describe(expected));
  const {shim} = entryRuns(current, env);
  const run = () => shim(['--version'], '..\\arc\\install.cmd');
  const assertOwnNode = async () => {
    const actual = await run();
    assert.deepEqual(outcome(actual), outcome(expected), describe(actual));
    assert.equal(fs.existsSync(path.join(current, 'node-cmd-ran')), false, describe(actual));
  };
  await assertOwnNode();
  assert.equal(ran(), 'check;');
  // A `node.exe` there must not be picked up either; this one is another program.
  fs.copyFileSync(systemFile('where.exe'), path.join(current, 'node.exe'));
  await assertOwnNode();
});

windowsTest('install.cmd stops when node.exe is not on PATH', 600000, async () => {
  const {pkg, env} = await sandbox('arc e2e cmd home ');
  const copy = path.join(temporary('arc e2e cmd '), 'arc');
  const {stubBuild, ran} = stubbedCopy(pkg.packageRoot, copy);
  stubBuild(0, 0);
  const {shim} = entryRuns(copy, env, [], [systemFile()]);
  const failed = await shim(['--version']);
  assert.deepEqual([failed.code, failed.stdout], [1, ''], describe(failed));
  assert.match(failed.stderr, /node\.exe was not found on PATH\./, describe(failed));
  assert.equal(ran(), '', describe(failed));
});

windowsTest('the packed package carries this build of the win32 prebuild and verifies the npm global context', 600000, async () => {
  const {pkg, completed} = await sandbox('arc e2e npm ');
  const packed = path.join(pkg.packageRoot, 'prebuilds'), source = path.join(sourceRoot, 'prebuilds');
  const record = JSON.parse(fs.readFileSync(path.join(packed, 'index.json'), 'utf8')).artifacts['win32-x64'];
  assert.ok(record, 'the packed prebuilds/index.json has no win32-x64 record; run after the workflow refreshed prebuilds');
  for (const [file, hash] of [['arc_safe_fs.node', record.sha256],
    ['arc-launcher.exe', record.executables?.['arc-launcher']?.sha256]]) {
    const installedHash = digest(path.join(packed, 'win32-x64', file));
    assert.equal(installedHash, hash, file + ' does not match the packed index');
    assert.equal(installedHash, digest(path.join(source, 'win32-x64', file)), file + ' differs from this checkout');
  }
  const value = await completed({op: 'npm-context'});
  assert.equal(value.result.kind, 'global', value.detail);
});

windowsTest('install, reapply, preset switch and uninstall leave no stage folder and no ARC managed file', 900000, async () => {
  const {userHome, completed} = await sandbox('arc e2e flow ');
  const files = installedFiles(userHome);
  const core = path.join(userHome, '.arc', 'runtime');

  succeeded(await completed({op: 'operation', options: install}), 'installed');
  for (const file of [files.skillFile, files.settings, files.scouter, files.instructions,
    path.join(core, 'core.json'), path.join(core, 'command.mjs')]) assert.ok(fs.existsSync(file), 'missing after install: ' + file);
  assert.match(fs.readFileSync(files.settings, 'utf8'), /ko/);
  assertNoStage(userHome);

  const original = fs.readFileSync(files.skillFile);
  fs.appendFileSync(files.skillFile, '\nchanged by the test\n');
  const reapplied = await completed({op: 'reapply'});
  assert.equal(reapplied.result.status, 'applied', reapplied.detail);
  assert.equal(reapplied.result.code, 0, reapplied.detail);
  assert.deepEqual(fs.readFileSync(files.skillFile), original, reapplied.detail);
  assertNoStage(userHome);

  const profile = fs.readFileSync(files.scouter, 'utf8');
  succeeded(await completed({op: 'preset', options: {kind: 'preset', target: 'codex'}}), 'updated');
  assert.notEqual(fs.readFileSync(files.scouter, 'utf8'), profile);
  assertNoStage(userHome);

  const removed = await completed({op: 'operation', options: {kind: 'uninstall', target: 'all', removeCli: false}});
  assert.equal(removed.result.code, 0, removed.detail);
  assertNoStage(userHome);
  assert.equal(fs.existsSync(files.skillFile), false, removed.detail);
  assert.deepEqual(walk(files.home).filter(entry => !entry.directory &&
    (/^skills[\\/]arc[\\/]/.test(entry.name) || /^agents[\\/]arc-/.test(entry.name))), [], removed.detail);
  if (fs.existsSync(files.instructions)) assert.doesNotMatch(fs.readFileSync(files.instructions, 'utf8'), /<!--\s*arc\b/i);
  assert.deepEqual(walk(path.join(userHome, '.arc')).filter(entry => !entry.directory), [], removed.detail);
});

// Holds `file` open in another process with the given FileShare until the returned function is called.
async function holdOpen(file, share) {
  const child = spawn(systemFile('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $file = [IO.File]::Open($env:ARC_LOCKED_FILE, 'Open', 'Read', '${share}')
    try {
      [Console]::WriteLine('locked')
      [void][Console]::ReadLine()
    } finally { $file.Dispose() }
  `], {env: {...process.env, ARC_LOCKED_FILE: file}, stdio: ['pipe', 'pipe', 'pipe'], timeout: 600000});
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const stopped = once(child, 'close');
  const release = async () => {
    child.stdin.end();
    await stopped;
  };
  const line = await Promise.race([
    once(child.stdout, 'data').then(([chunk]) => chunk.toString().trim()), stopped.then(() => stderr),
  ]);
  if (line !== 'locked') await release();
  assert.equal(line, 'locked', 'the file holder did not start: ' + stderr);
  return release;
}

// Read lets the planning reads pass and only the folder rename fails; None already blocks the planning read.
// Spec 5.4 requires file_in_use with the path in both.
for (const share of ['Read', 'None']) {
  windowsTest(`a skill file held open with FileShare ${share} reports file_in_use and keeps the originals`, 600000, async () => {
    const {userHome, completed, operate} = await sandbox('arc e2e locked ');
    const files = installedFiles(userHome);
    succeeded(await completed({op: 'operation', options: install}), 'installed');
    const before = treeDigest(files.home);
    const release = await holdOpen(files.skillFile, share);
    let value;
    try {
      value = await operate({op: 'operation', options: install});
    } finally {
      await release();
    }
    const failure = value.ok ? value.result.results.find(item => item.error)?.error ?? value.result.error : value.error;
    assert.ok(failure, value.detail);
    assert.equal(failure.code, 'ARC_INSTALL_FILE_IN_USE', value.detail);
    assert.equal(failure.reason, 'file_in_use', value.detail);
    assert.ok(path.normalize(failure.path ?? '').toLowerCase().startsWith(files.skill.toLowerCase()), value.detail);
    assert.ok(failure.message.includes(failure.path), value.detail);
    assert.deepEqual(treeDigest(files.home), before, value.detail);
    assertNoStage(userHome);
  });
}

async function registryValue(directory) {
  const query = await execute(systemFile('reg.exe'), ['query', runKey, '/v', runValue]);
  assert.ok(query.code === 0 || query.code === 1, describe(query));
  if (query.code !== 0) return null;
  // reg query prints in the console code page; an export is UTF-16 and keeps every character.
  const exported = path.join(directory, 'run.reg');
  await succeed(systemFile('reg.exe'), ['export', runKey, exported, '/y']);
  const line = fs.readFileSync(exported, 'utf16le').split(/\r?\n/).find(text => text.startsWith(`"${runValue}"="`));
  fs.rmSync(exported);
  assert.ok(line, 'the Run value exists but is not a string value');
  return line.slice(`"${runValue}"="`.length, -1).replace(/\\(["\\])/g, '$1');
}

windowsTest('the MCP server survives the installer, restarts, turns off and on and is removed', 900000, async t => {
  const reg = systemFile('reg.exe');
  const existing = await execute(reg, ['query', runKey, '/v', runValue]);
  assert.equal(existing.code, 1, 'an ARC MCP Run value already exists; this test does not touch it\n' + describe(existing));

  const {userHome, completed} = await sandbox('arc e2e mcp ');
  const {jobOpen, jobProcessIds, jobTerminate, loadNative} = await import('../../lib/safe-fs/native.mjs');
  const {renderRunCommand, waitForHealth} = await import('../../lib/installer/mcp-service.mjs');
  const root = path.join(userHome, '.arc', 'mcp'), serviceDirectory = path.join(root, 'service');
  const serviceFile = path.join(serviceDirectory, 'service.json'), logFile = path.join(root, 'logs', 'server.log');
  const jobs = new Set();

  // Calls `use` with the open Job, or returns null when no Job has that name.
  const withJob = (jobName, use) => {
    let job;
    try {
      job = jobOpen(jobName);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return use(job);
    } finally {
      loadNative().jobClose(job);
    }
  };
  const members = jobName => withJob(jobName, job => jobProcessIds(job)) ?? [];
  const readService = () => {
    const service = JSON.parse(fs.readFileSync(serviceFile, 'utf8'));
    jobs.add(service.jobName);
    return service;
  };
  const connection = () => ({
    port: JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).port,
    token: fs.readFileSync(path.join(root, 'token'), 'utf8'),
  });
  const serverPid = async ({port, token}) => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/arc/status`,
        {headers: {Authorization: 'Bearer ' + token}, signal: AbortSignal.timeout(2000)});
      return response.status === 200 ? (await response.json()).server.pid : null;
    } catch {
      return null;
    }
  };
  const log = () => fs.existsSync(logFile) ? tail(fs.readFileSync(logFile, 'utf8')) : '(no server log)';
  const tasklist = async args => (await succeed(systemFile('tasklist.exe'), [...args, '/fo', 'csv', '/nh'])).stdout;

  t.after(async () => {
    const value = await registryValue(userHome);
    // Only the value this test created points into its own temporary home.
    if (value?.toLowerCase().includes(userHome.toLowerCase())) await execute(reg, ['delete', runKey, '/v', runValue, '/f']);
    if (fs.existsSync(serviceFile)) readService();
    for (const jobName of jobs) withJob(jobName, job => jobTerminate(job));
    await delay(1000);
  });

  const mcpSucceeded = value => assert.equal(value.result.mcp?.status, 'ok', value.detail + '\n' + log());
  async function assertRunning(detail) {
    const current = connection();
    assert.equal(await waitForHealth({...current, timeoutMs: 15000}), true, 'the server is not healthy\n' + detail + '\n' + log());
    const service = readService();
    assert.equal(await registryValue(userHome), renderRunCommand(service), detail);
    return {service, current};
  }

  const installed = await completed({op: 'operation', mcp: true, options: install});
  succeeded(installed, 'installed');
  mcpSucceeded(installed);
  // The installer process has ended: the launcher and its Job must outlive it.
  const {service, current} = await assertRunning(installed.detail);
  assert.ok(fs.existsSync(service.launcher), installed.detail);
  const pid = await serverPid(current);
  const images = await Promise.all(members(service.jobName).map(async id => [id, await tasklist(['/fi', `PID eq ${id}`])]));
  assert.equal(images.filter(([, row]) => row.startsWith('"node.exe"')).length, 2, 'Job members: ' + show(images));
  assert.ok(members(service.jobName).includes(pid), `server pid ${pid} is not in the Job ` + show(images));
  // Removal below has to delete an addon that this server had loaded.
  const loaded = await tasklist(['/m', 'arc_safe_fs.node', '/fi', `PID eq ${pid}`]);
  assert.ok(loaded.includes(`"${pid}"`), 'the server has not loaded arc_safe_fs.node: ' + loaded);

  process.kill(pid);
  const deadline = Date.now() + 30000;
  let revived = null;
  while (Date.now() < deadline) {
    revived = await serverPid(current);
    if (revived && revived !== pid) break;
    await delay(200);
  }
  assert.ok(revived && revived !== pid, `the server did not restart within 30s (old pid ${pid}, now ${revived})\n` +
    `Job members: ${members(service.jobName)}\n${log()}`);
  assert.ok(members(service.jobName).includes(revived), `restarted pid ${revived} is not in the Job`);

  const disabled = await completed({op: 'disable', mcp: true});
  mcpSucceeded(disabled);
  assert.equal(await registryValue(userHome), null, disabled.detail);
  assert.equal(await waitForHealth({...current, timeoutMs: 1500}), false, disabled.detail);
  assert.deepEqual(members(service.jobName), [], disabled.detail);

  const enabled = await completed({op: 'enable', mcp: true});
  mcpSucceeded(enabled);
  await assertRunning(enabled.detail);

  const removed = await completed({op: 'operation', mcp: true, options: {kind: 'uninstall', target: 'all', removeCli: false}});
  assert.equal(removed.result.code, 0, removed.detail);
  const left = () => show(walk(root).map(entry => entry.name).slice(0, 80));
  assert.equal(removed.result.mcp?.status, 'ok', removed.detail + '\nleft in .arc/mcp: ' + left());
  assert.equal(await registryValue(userHome), null, removed.detail);
  assert.equal(fs.existsSync(service.launcher), false, removed.detail);
  assert.equal(fs.existsSync(root), false, removed.detail + '\nleft in .arc/mcp: ' + left());
  assert.equal(withJob(service.jobName, () => 'present'), null, removed.detail);
});

const authFailure = /not logged in|please (run )?\/?log ?in|invalid api key|authentication_error|missing api key|OAuth token/i;

windowsTest('the real Claude Code CLI registers, reads and removes the ARC MCP server', 900000, async t => {
  const {pkg, userHome, env} = await sandbox('arc e2e claude ');
  const claudePrefix = temporary('arc e2e claude cli ');
  const online = {...env, npm_config_prefix: claudePrefix};
  await succeed(process.execPath, [pkg.npmCli, 'install', '--global', '--prefix', claudePrefix, '@anthropic-ai/claude-code'],
    {env: online, cwd: userHome, timeout: 420000});

  const load = relative => import(pathToFileURL(path.join(sourceRoot, relative)).href);
  const {registerPlatform, unregisterPlatform} = await load('lib/installer/mcp-registration.mjs');
  const {runCommand} = await load('lib/management/mcp.mjs');
  const {installerRegistryOf} = await load('lib/platforms/index.mjs');
  const {pickEnv} = await load('lib/mcp/config.mjs');

  const claudeHome = path.join(userHome, '.claude');
  fs.mkdirSync(claudeHome);
  const pathKey = Object.keys(env).find(name => name.toLowerCase() === 'path') ?? 'Path';
  const clientEnv = pickEnv({...env, [pathKey]: claudePrefix + ';' + searchPath(env), CLAUDE_CONFIG_DIR: claudeHome}, 'win32');
  const calls = [];
  const run = async (file, args, options) => {
    const call = {command: [file, ...args].map(redact)};
    calls.push(call);
    try {
      const result = await runCommand(file, args, {...options, timeout: 60000});
      Object.assign(call, {code: result.code, stdout: tail(result.stdout), stderr: tail(result.stderr)});
      return result;
    } catch (error) {
      Object.assign(call, {error: redact(error.message), errorCode: error.code, reasonCode: error.reasonCode});
      throw error;
    }
  };
  const expect = (result, state) => {
    if (result.state === state) return true;
    if (calls.some(call => call.code !== 0 && authFailure.test(`${call.stdout}\n${call.stderr}`))) {
      t.skip('Claude Code requires authentication for this command; moved to spec 12.3 #7: ' + show(calls.at(-1)));
      return false;
    }
    assert.fail(`expected ${state}: ` + show({result, calls}));
  };
  const input = {
    platform: 'claude', descriptor: installerRegistryOf().getPlatform('claude'), home: claudeHome, userHome, env: clientEnv, run,
  };
  const url = 'http://127.0.0.1:51790/mcp';

  if (!expect(await registerPlatform({...input, url, token: 'e2e-test-token'}), 'registered')) return;
  const found = await run('claude', ['mcp', 'get', 'arc'], {env: clientEnv});
  assert.equal(found.code, 0, show(calls));
  assert.ok(found.stdout.includes(url), show(calls));
  if (!expect(await unregisterPlatform({...input, previous: {state: 'registered'}}), 'not_registered')) return;
  const gone = await run('claude', ['mcp', 'get', 'arc'], {env: clientEnv});
  assert.notEqual(gone.code, 0, show(calls));
});
