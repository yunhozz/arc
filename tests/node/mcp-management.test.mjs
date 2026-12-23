import {killTracked, trackPid} from './fixtures/pid-guard.mjs';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {
  buildRuntimeCorePlan, publishRuntimeCore, renderRuntimeEntry,
} from '../../lib/installer/runtime-core.mjs';
import {createToken} from '../../lib/mcp/config.mjs';
import {startArcMcpServer} from '../../lib/mcp/server.mjs';
import {OBSERVE_WAIT_LIMIT_MS, STATUS_BATCH_TOOL, TOOLS} from '../../lib/mcp/tools.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {isPrivate} from '../../lib/safe-fs/private-dir.mjs';
import {withManagementLock} from '../../lib/management/lock.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {createMcpStep, runCommand} from '../../lib/management/mcp.mjs';
import {validateWatchInput, watchSnapshot} from '../../lib/watch/snapshot.mjs';
import {writeFakeNpm} from './fixtures/fake-npm.mjs';
import {SYSTEM_PATH, WINDOWS_BASE_ENV} from './fixtures/system-path.mjs';
import {copyPackageSource} from './fixtures/installed-layout.mjs';
import {createTempGitRepo} from './fixtures/temp-git-repo.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const configureModule = await import('../../lib/management/configure-api.mjs').catch(() => ({}));
const {previewConfigure, applyConfigure, canonicalJson, validateConfigureInput} = configureModule;
const {createManagementContext, prepareOperation, executeOperation, currentInstallState} = await import('../../lib/management/operations.mjs');
const {reapplyConfiguration} = await import('../../lib/management/reapply.mjs');
const {compositeContext, standalone, publish, assertStandalone} = await import('./fixtures/install-mode.mjs');
const apiModule = await import('../../lib/management/mcp-api.mjs').catch(() => ({}));
const managementModule = await import('../../lib/mcp/management.mjs').catch(() => ({}));
const {systemStatus} = apiModule;
const {MANAGEMENT_TOOLS, createManagementHandler, createManagementLoader} = managementModule;

const native = loadNative({artifactDirectory: 'build/native'});
const safeFs = {openRoot: target => openRoot(target, {native})};
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const packageVersion = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
const body = response => JSON.parse(response.content[0].text);
const STARTED = '2026-12-16T00:00:00.000Z';

test('runCommand bypasses resolution for fully qualified Windows paths', async t => {
  const env = {};
  const exec = t.mock.fn((file, args, options, callback) => {
    callback(null, 'output', '');
    return {};
  });
  for (const file of ['C:\\Windows\\System32\\reg.exe', '\\\\host\\share\\reg.exe']) {
    const args = ['query'];
    assert.deepEqual(await runCommand(file, args, {
      env, platform: 'win32', exec,
      resolve: () => assert.fail('Fully qualified paths must bypass lookup'),
    }), {code: 0, stdout: 'output', stderr: ''});
    assert.deepEqual(exec.mock.calls.at(-1).arguments.slice(0, 3), [file, args, {env, timeout: 10000}]);
  }
});

test('runCommand resolves Windows commands and prepends launcher arguments', async t => {
  const env = {Path: 'C:\\bin'};
  const file = 'C:\\node\\node.exe';
  const prefixArgs = ['C:\\bin\\claude.js'];
  const resolve = t.mock.fn(() => ({file, prefixArgs}));
  const exec = t.mock.fn((file, args, options, callback) => {
    callback(Object.assign(new Error('failed'), {code: 2}), '', 'error');
    return {};
  });
  for (const command of ['claude', '\\foo']) {
    assert.deepEqual(await runCommand(command, ['--version'], {
      env, timeout: 500, platform: 'win32', resolve, exec,
    }), {code: 2, stdout: '', stderr: 'error'});
    assert.equal(resolve.mock.calls.at(-1).arguments[0], command);
    assert.equal(resolve.mock.calls.at(-1).arguments[1].env, env);
    assert.equal(resolve.mock.calls.at(-1).arguments[1].platform, 'win32');
    assert.deepEqual(exec.mock.calls.at(-1).arguments.slice(0, 3), [
      file, [...prefixArgs, '--version'], {env, timeout: 500},
    ]);
  }
});

test('runCommand rejects Windows resolution failures before exec', async () => {
  for (const [reasonCode, code] of [['cli_not_found', 'ENOENT'], ['cli_unsupported_launcher', undefined]]) {
    await assert.rejects(runCommand('claude', ['--version'], {
      env: {}, platform: 'win32', resolve: () => ({reason: reasonCode}),
      exec: () => assert.fail('Resolution failure must prevent execution'),
    }), error => {
      assert.equal(error.reasonCode, reasonCode);
      assert.equal(error.code, code);
      return true;
    });
  }
});

test('runCommand checks the final quoted Windows command line before exec', async () => {
  const file = 'C:\\node.exe';
  const prefixArgs = ['C:\\bin with spaces\\cli.js'];
  const arg = 'x'.repeat(32000 - file.length - prefixArgs[0].length - 3);
  await assert.rejects(runCommand('claude', [arg], {
    env: {}, platform: 'win32', resolve: () => ({file, prefixArgs}),
    exec: () => assert.fail('An overlong command line must prevent execution'),
  }), {reasonCode: 'command_line_too_long'});
});

test('runCommand preserves the POSIX exec arguments and options', async t => {
  const env = {PATH: '/bin'};
  const args = ['--version'];
  const exec = t.mock.fn((file, args, options, callback) => {
    callback(null, 'output', '');
    return {};
  });
  assert.deepEqual(await runCommand('claude', args, {
    env, platform: 'darwin', exec,
    resolve: () => assert.fail('POSIX must bypass Windows resolution'),
  }), {code: 0, stdout: 'output', stderr: ''});
  assert.equal(exec.mock.callCount(), 1);
  assert.equal(exec.mock.calls[0].arguments[1], args);
  assert.deepEqual(exec.mock.calls[0].arguments.slice(0, 3), ['claude', args, {env, timeout: 10000}]);
});

function tempDir(t, prefix = 'arc-mcp-mgmt-') {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => removeTree(directory));
  return directory;
}

async function publishCore(userHome) {
  const corePlan = buildRuntimeCorePlan({payload: verifyPayload({packageRoot, safeFs}), userHome, safeFs});
  assert.equal((await publishRuntimeCore(corePlan, {safeFs, leaseHomes: []})).status, 'published');
  return corePlan.manifest;
}

const serverOf = (overrides = {}) => ({
  packageVersion, pid: 4242, startedAt: STARTED, port: 51790, enabled: true,
  registrations: {claude: {state: 'registered'}}, recentErrors: [], ...overrides,
});
// An empty env has no PATH, so no platform CLI is ever spawned.
const status = (userHome, extra = {}) => systemStatus({
  cwd: userHome, env: {}, userHome, server: serverOf(), loadedRuntimeHash: null, ...extra,
});

test('arc_system_status result matches the §5.6 schema', async t => {
  const userHome = tempDir(t);
  const manifest = await publishCore(userHome);
  const {exitCode, result} = await status(userHome, {loadedRuntimeHash: manifest.runtimeHash});
  assert.equal(exitCode, 0);
  assert.deepEqual(Object.keys(result).sort(), ['install', 'management', 'packageVersion', 'platforms', 'runtimeCore', 'schema', 'server', 'update']);
  assert.equal(result.schema, 1);
  assert.equal(result.packageVersion, packageVersion);
  assert.deepEqual(Object.keys(result.server).sort(), ['enabled', 'observeWaitLimitMs', 'pid', 'port', 'recentErrors', 'registrations', 'startedAt']);
  assert.deepEqual(result.server.recentErrors, []);
  assert.equal(result.update, null);
  assert.equal(result.server.pid, 4242);
  assert.equal(result.server.startedAt, STARTED);
  assert.equal(result.server.port, 51790);
  assert.equal(result.server.enabled, true);
  assert.deepEqual(result.server.registrations, {claude: {state: 'registered'}});
  assert.deepEqual(result.server.observeWaitLimitMs, OBSERVE_WAIT_LIMIT_MS);
  assert.deepEqual(Object.keys(result.runtimeCore).sort(), ['loadedRuntimeHash', 'packageVersion', 'root', 'runtimeHash', 'state']);
  assert.deepEqual(result.runtimeCore, {
    state: 'ready', root: path.join(userHome, '.arc', 'runtime'), packageVersion: manifest.packageVersion,
    runtimeHash: manifest.runtimeHash, loadedRuntimeHash: manifest.runtimeHash,
  });
  assert.deepEqual(Object.keys(result.install).sort(), ['anchor', 'mode', 'platforms']);
  assert.ok(['absent', 'standalone', 'composite', 'unverified'].includes(result.install.mode));
  assert.ok(Array.isArray(result.install.platforms));
  assert.ok(result.install.anchor === null || typeof result.install.anchor === 'string');
  assert.ok(result.platforms.length >= 1);
  for (const row of result.platforms) {
    assert.deepEqual(Object.keys(row).sort(),
      ['authentication', 'cliVersion', 'diagnostics', 'entry', 'home', 'platform', 'settings', 'state']);
    assert.equal(typeof row.platform, 'string');
    assert.ok(['absent', 'installed', 'incomplete'].includes(row.state));
    assert.ok(row.home === null || path.isAbsolute(row.home));
    assert.ok(['core', 'legacy', 'absent'].includes(row.entry));
    assert.ok(row.settings === null || ['language', 'runMode', 'maxConcurrentSubagents'].every(key => key in row.settings));
    assert.ok('version' in row.cliVersion && 'reason' in row.cliVersion);
    assert.ok('authStatus' in row.authentication && 'reason' in row.authentication);
    assert.ok(row.diagnostics.every(item => typeof item === 'string'));
  }
  assert.deepEqual(result.management, {lock: null});
  JSON.stringify(result);
});

test('management lock creates a missing user home', async t => {
  const userHome = path.join(tempDir(t), 'missing', 'home');
  await withManagementLock({userHome, cwd: userHome, env: {}}, {holder: 'tui', operation: 'install'},
    () => assert.ok(fs.statSync(path.join(userHome, '.arc', 'management.lock')).isFile()));
});

test('win32 management lock folder is current-user-only from creation', {
  skip: process.platform !== 'win32' && 'the lock folder DACL exists only on win32',
}, async t => {
  const userHome = tempDir(t);
  const directory = path.join(userHome, '.arc');
  const mkdir = t.mock.method(fs, 'mkdirSync');
  await withManagementLock({userHome, cwd: userHome, env: {}}, {holder: 'tui', operation: 'install'}, () => {
    const root = openRoot(userHome);
    try {
      const handle = root.openDir('.arc');
      try { assert.equal(isPrivate(handle), true); } finally { handle.close(); }
    } finally { root.close(); }
  });
  // mkdirSync would create the folder with the inherited permissions first.
  assert.deepEqual(mkdir.mock.calls.filter(call => String(call.arguments[0]) === directory), []);
});

test('management lock is reported with its stale flag', async t => {
  const userHome = tempDir(t);
  await publishCore(userHome);
  const lockFile = path.join(userHome, '.arc', 'management.lock');
  const content = {schema: 1, pid: process.pid, holder: 'tui', operation: 'upgrade', startedAt: STARTED};
  fs.writeFileSync(lockFile, JSON.stringify(content));
  assert.deepEqual((await status(userHome)).result.management.lock, {...content, stale: false});
  fs.writeFileSync(lockFile, JSON.stringify({...content, pid: 999999999}));
  assert.equal((await status(userHome)).result.management.lock.stale, true);
});

test('runtimeCore mismatch when loaded hash differs', async t => {
  const userHome = tempDir(t);
  const manifest = await publishCore(userHome);
  const ready = await status(userHome, {loadedRuntimeHash: null});
  assert.equal(ready.result.runtimeCore.state, 'ready');
  assert.equal(ready.result.runtimeCore.loadedRuntimeHash, null);
  const hash = await status(userHome, {loadedRuntimeHash: 'sha256:' + 'b'.repeat(64)});
  assert.equal(hash.result.runtimeCore.state, 'mismatch');
  assert.equal(hash.result.runtimeCore.runtimeHash, manifest.runtimeHash);
  assert.equal(hash.result.runtimeCore.loadedRuntimeHash, 'sha256:' + 'b'.repeat(64));
  const version = await status(userHome, {server: serverOf({packageVersion: '0.0.0-other'})});
  assert.equal(version.result.runtimeCore.state, 'mismatch');
  const missing = await status(tempDir(t));
  assert.deepEqual([missing.result.runtimeCore.state, missing.result.runtimeCore.packageVersion, missing.result.runtimeCore.runtimeHash],
    ['missing', null, null]);
});

test('entry core|legacy|absent', async t => {
  const userHome = tempDir(t);
  await publishCore(userHome);
  const entryFile = path.join(userHome, '.claude', 'skills', 'arc', 'runtime', 'cli.mjs');
  const entryOf = async () => (await status(userHome)).result.platforms.find(row => row.platform === 'claude').entry;
  assert.equal(await entryOf(), 'absent');
  fs.mkdirSync(path.dirname(entryFile), {recursive: true});
  fs.writeFileSync(entryFile, renderRuntimeEntry(userHome));
  assert.equal(await entryOf(), 'core');
  fs.writeFileSync(entryFile, 'export const legacy = true;\n');
  assert.equal(await entryOf(), 'legacy');
});

function packageRootWith(t, version) {
  const root = tempDir(t, 'arc-mcp-pkg-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'arc', version}));
  return root;
}

function handlerOf(overrides = {}) {
  const config = {enabled: true, homes: {claude: '/h'}, env: {A: '1'}, packageVersion: '1.0.0', packageRoot: '/missing', ...overrides.config};
  return createManagementHandler({
    readConfig: () => config, userHome: '/user-home', loadManagement: async () => ({}),
    serverState: () => ({pid: 1, startedAt: STARTED, port: 2, enabled: true, registrations: {}}),
    loadedRuntimeHash: () => null, ...overrides.options,
  });
}
const call = (handler, name = 'arc_system_status', extra = {}) => handler(name, {platform: 'claude', cwd: '/workspace', ...extra});
const errorCode = response => body(response).serverError.code;

test('management_unavailable when packageRoot missing or version differs', async t => {
  const missing = await call(handlerOf({config: {packageRoot: undefined}}));
  assert.equal(missing.isError, true);
  assert.equal(errorCode(missing), 'management_unavailable');
  assert.equal(missing.meta.serverError, 'management_unavailable');
  assert.equal(errorCode(await call(handlerOf({config: {packageRoot: '/no/such/dir'}}))), 'management_unavailable');
  const other = packageRootWith(t, '2.0.0');
  assert.equal(errorCode(await call(handlerOf({config: {packageRoot: other}}))), 'management_unavailable');
  const same = packageRootWith(t, '1.0.0');
  let loadedRoot;
  const ok = await call(handlerOf({
    config: {packageRoot: same},
    options: {loadManagement: async root => { loadedRoot = root; return {systemStatus: async () => ({exitCode: 0, result: {schema: 1}})}; }},
  }));
  assert.equal(ok.isError, false);
  assert.equal(loadedRoot, same);
  const failing = await call(handlerOf({
    config: {packageRoot: same}, options: {loadManagement: async () => { throw new Error('import failed'); }},
  }));
  assert.equal(errorCode(failing), 'management_unavailable');
});

test('management_threw on thrown error', async t => {
  const root = packageRootWith(t, '1.0.0');
  const handler = handlerOf({
    config: {packageRoot: root},
    options: {loadManagement: async () => ({systemStatus: async () => { throw new Error('boom'); }})},
  });
  const response = await call(handler);
  assert.equal(response.isError, true);
  assert.equal(errorCode(response), 'management_threw');
  assert.doesNotMatch(response.content[0].text, /boom/);
});

test('management handler checks config, passes inputs and wraps results', async t => {
  const root = packageRootWith(t, '1.0.0');
  const seen = [];
  const api = {
    systemStatus: async args => { seen.push(['status', args]); return {exitCode: 0, result: {schema: 1}}; },
    watchEvents: async args => { seen.push(['watch', args]); return {exitCode: 2, result: {decision: 'deny', reasonCode: 'invalid_request'}}; },
  };
  const options = {loadManagement: async () => api, loadedRuntimeHash: () => 'sha256:' + 'c'.repeat(64)};
  const handler = handlerOf({config: {packageRoot: root}, options});
  const status = await call(handler);
  assert.deepEqual(body(status), {exitCode: 0, result: {schema: 1}});
  assert.equal(status.isError, false);
  assert.equal(status.meta.exitCode, 0);
  assert.deepEqual(seen[0][1], {
    cwd: '/workspace', env: {A: '1'}, userHome: '/user-home',
    server: {packageVersion: '1.0.0', pid: 1, startedAt: STARTED, port: 2, enabled: true, registrations: {}},
    loadedRuntimeHash: 'sha256:' + 'c'.repeat(64), input: undefined,
  });
  const watch = await call(handler, 'arc_watch_events', {input: {tail: 1}});
  assert.equal(watch.meta.exitCode, 2);
  assert.deepEqual(seen[1][1], {cwd: '/workspace', env: {A: '1'}, userHome: '/user-home', input: {tail: 1}});

  const disabled = await call(handlerOf({config: {enabled: false, packageRoot: root}, options}));
  assert.equal(errorCode(disabled), 'server_disabled');
  const noHome = await call(handlerOf({config: {homes: {}, packageRoot: root}, options}));
  assert.equal(errorCode(noHome), 'platform_not_configured');
  await assert.rejects(call(handler, 'arc_unknown'), RangeError);
});

test('createManagementLoader caches per packageRoot and retries after a failed import', async () => {
  const imported = [];
  let fail = true;
  const loader = createManagementLoader({importModule: async url => {
    imported.push(String(url));
    if (fail) throw new Error('nope');
    return {systemStatus() {}, watchEvents() {}};
  }});
  await assert.rejects(loader('/pkg/a'));
  fail = false;
  const first = await loader('/pkg/a');
  assert.equal(await loader('/pkg/a'), first);
  await loader('/pkg/b');
  assert.deepEqual(imported, [
    pathToFileURL('/pkg/a/lib/management/mcp-api.mjs').href,
    pathToFileURL('/pkg/a/lib/management/mcp-api.mjs').href,
    pathToFileURL('/pkg/b/lib/management/mcp-api.mjs').href,
  ]);
  await assert.rejects(createManagementLoader({importModule: async () => ({})})('/pkg/c'));
});

test('MANAGEMENT_TOOLS describes the read-only and configure tools and leaves TOOLS unchanged', () => {
  assert.equal(TOOLS.length, 17);
  assert.ok(TOOLS.some(tool => tool.name === 'arc_ui_skills'));
  const names = MANAGEMENT_TOOLS.map(tool => tool.name);
  assert.ok(names.includes('arc_system_status') && names.includes('arc_watch_events'));
  assert.ok(names.includes('arc_configure_preview') && names.includes('arc_configure_apply'));
  for (const tool of MANAGEMENT_TOOLS) assert.ok(!TOOLS.some(other => other.name === tool.name));
  const byName = Object.fromEntries(MANAGEMENT_TOOLS.map(tool => [tool.name, tool]));
  assert.equal(byName.arc_system_status.readOnly, true);
  assert.equal(byName.arc_watch_events.readOnly, true);
  assert.deepEqual(byName.arc_system_status.inputSchema.required, ['platform', 'cwd']);
  assert.equal(byName.arc_system_status.inputSchema.additionalProperties, false);
  assert.deepEqual(byName.arc_system_status.inputSchema.properties.input, {type: 'object'});
  assert.ok(byName.arc_system_status.description.endsWith(' input: {checkUpdate?: boolean}.'));
  const watch = byName.arc_watch_events.inputSchema;
  assert.deepEqual(watch.required, ['platform', 'cwd']);
  assert.equal(watch.properties.input.type, 'object');
});

test('the MCP server registers the read-only management tools', async t => {
  const userHome = tempDir(t);
  const root = packageRootWith(t, '1.0.0');
  const token = createToken();
  const calls = [];
  const server = await startArcMcpServer({
    userHome, token, config: {schema: 1, enabled: true, port: 0, packageVersion: '1.0.0', packageRoot: root, homes: {claude: '/h'}, env: {}},
    readCore: () => ({state: 'missing', manifest: null}),
    loadManagement: async () => ({
      systemStatus: async args => { calls.push(args); return {exitCode: 0, result: {schema: 1, from: 'stub'}}; },
      watchEvents: async () => ({exitCode: 0, result: {schema: 1}}),
    }),
  });
  t.after(() => server.close());
  const request = async (method, params) => {
    const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
      method: 'POST', headers: {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
    });
    const text = await response.text();
    return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
      ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
  };
  const list = await request('tools/list');
  const names = list.result.tools.map(tool => tool.name);
  assert.ok(names.includes('arc_system_status') && names.includes('arc_watch_events'));
  assert.ok(names.includes(STATUS_BATCH_TOOL.name));
  assert.equal(names.length, TOOLS.length + MANAGEMENT_TOOLS.length + 1);
  const result = await request('tools/call', {name: 'arc_system_status', arguments: {platform: 'claude', cwd: '/workspace'}});
  assert.deepEqual(body(result.result), {exitCode: 0, result: {schema: 1, from: 'stub'}});
  assert.equal(calls[0].server.pid, process.pid);
  assert.equal(calls[0].server.port, server.port);
  assert.equal(calls[0].server.packageVersion, '1.0.0');
  const bad = await request('tools/call', {name: 'arc_system_status', arguments: {platform: 'claude'}});
  assert.equal(bad.result.isError, true);
});

test('mcp-api import has no TTY side effects', () => {
  const url = pathToFileURL(path.join(packageRoot, 'lib/management/mcp-api.mjs')).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)});`], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: {PATH: process.env.PATH, ARC_MCP_SYSTEM: 'off'},
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, '');
  assert.equal(child.stderr, '');
});

// ---- Configure tools (T7) ----

const ctxOf = (userHome, extra = {}) => createManagementContext({cwd: userHome, env: {}, userHome, mcpInPlace: true, ...extra});
const lockFile = userHome => path.join(userHome, '.arc', 'management.lock');

async function installedHome(t, targets = ['claude']) {
  const userHome = tempDir(t, 'arc-mcp-cfg-');
  const ctx = await ctxOf(userHome);
  for (const target of targets) {
    const result = await executeOperation(ctx, await prepareOperation(ctx, {kind: 'install', target, language: 'en', skipGlobal: true}));
    assert.equal(result.code, 0, JSON.stringify(result.messages));
  }
  return {userHome, ctx};
}

function treeHash(userHome) {
  const lines = [];
  const walk = (directory, relative) => {
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name);
      const rel = relative ? relative + '/' + name : name;
      if (rel === '.arc/management.lock') continue;
      const stat = fs.lstatSync(file);
      if (stat.isDirectory()) { lines.push('d ' + rel); walk(file, rel); } else if (stat.isSymbolicLink()) lines.push('l ' + rel + ' ' + fs.readlinkSync(file));
      else {
        let content = fs.readFileSync(file, 'utf8');
        if (rel === '.arc/agent-browser.json') {
          const recordedAtSources = new WeakMap();
          const parsed = JSON.parse(content, function (key, value, context) {
            if (key === 'recordedAt') recordedAtSources.set(this, context?.source);
            return value;
          });
          if (typeof parsed?.recordedAt !== 'string' || !Number.isFinite(Date.parse(parsed.recordedAt))) {
            assert.fail(`${rel} must contain a valid recordedAt`);
          }
          const recordedAt = recordedAtSources.get(parsed);
          const offset = content.indexOf(recordedAt);
          if (offset === -1 || offset !== content.lastIndexOf(recordedAt)) {
            assert.fail(`${rel} must contain the recordedAt value text exactly once`);
          }
          content = content.slice(0, offset) + '"<RECORDED_AT>"' + content.slice(offset + recordedAt.length);
        }
        lines.push('f ' + rel + ' ' + content.split(userHome).join('<HOME>').split(userHome.replaceAll(path.sep, '/')).join('<HOME>'));
      }
    }
  };
  walk(userHome, '');
  return lines.join('\n');
}

test('treeHash rejects an agent-browser record without a valid recordedAt', t => {
  const userHome = tempDir(t);
  const arcDir = path.join(userHome, '.arc');
  fs.mkdirSync(arcDir);
  const recordPath = path.join(arcDir, 'agent-browser.json');
  const writeRecord = record => fs.writeFileSync(recordPath, JSON.stringify(record));

  writeRecord({version: '1.0.0', recordedAt: 'not-a-date'});
  assert.throws(() => treeHash(userHome), {code: 'ERR_ASSERTION', message: /recordedAt/});
  writeRecord({version: '1.0.0'});
  assert.throws(() => treeHash(userHome), {code: 'ERR_ASSERTION', message: /recordedAt/});

  writeRecord({version: '1.0.0', recordedAt: '2026-12-20T00:00:00.000Z'});
  const first = treeHash(userHome);
  const record = {version: '1.0.0', recordedAt: '2026-12-21T00:00:00.000Z'};
  writeRecord(record);
  const compact = treeHash(userHome);
  assert.equal(compact, first);
  fs.writeFileSync(recordPath, JSON.stringify(record, null, 2));
  assert.notEqual(treeHash(userHome), compact);
  writeRecord({version: '2.0.0', recordedAt: '2026-12-21T00:00:00.000Z'});
  assert.notEqual(treeHash(userHome), first);
});

const KO = {mode: 'apply', hosts: ['claude'], settings: {language: 'ko'}};

test('canonicalJson sorts keys recursively and validateConfigureInput accepts only the two shapes', () => {
  assert.equal(canonicalJson({b: [{d: 1, c: 2}, 3], a: 'x'}), '{"a":"x","b":[{"c":2,"d":1},3]}');
  assert.equal(validateConfigureInput({mode: 'reapply'}).ok, true);
  assert.equal(validateConfigureInput({mode: 'apply', hosts: ['claude'], roles: {arc_planner: {model: 'm'}}, settings: {runMode: 'full-auto', maxConcurrentSubagents: 3}}).ok, true);
  for (const bad of [null, [], 'x', {}, {mode: 'other'}, {mode: 'reapply', hosts: ['claude']}, {mode: 'apply'}, {mode: 'apply', hosts: []},
    {mode: 'apply', hosts: ['nope']}, {mode: 'apply', hosts: ['claude'], extra: 1}, {mode: 'apply', hosts: ['claude'], roles: {arc_x: {}}},
    {mode: 'apply', hosts: ['claude'], roles: {arc_planner: {bogus: 1}}}, {mode: 'apply', hosts: ['claude'], settings: {language: 'fr'}},
    {mode: 'apply', hosts: ['claude'], settings: {maxConcurrentSubagents: 0}}, {mode: 'apply', hosts: ['claude'], fingerprint: 'sha256:' + 'a'.repeat(64)}]) {
    const verdict = validateConfigureInput(bad);
    assert.equal(verdict.ok, false, JSON.stringify(bad));
    assert.equal(typeof verdict.message, 'string');
  }
});

test('preview fingerprint is deterministic for the same state', async t => {
  const {ctx} = await installedHome(t);
  const first = await previewConfigure(ctx, KO);
  const second = await previewConfigure(ctx, KO);
  assert.equal(first.exitCode, 0, JSON.stringify(first.result));
  assert.match(first.result.fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(second.result.fingerprint, first.result.fingerprint);
  const {result} = first;
  assert.deepEqual(Object.keys(result).sort(), ['changes', 'confirmations', 'fingerprint', 'mode', 'platforms', 'rule', 'schema', 'summary', 'target', 'warnings']);
  assert.equal(result.schema, 1);
  assert.equal(result.mode, 'apply');
  assert.equal(result.rule, 'D1-a');
  assert.equal(result.target, 'claude');
  assert.deepEqual(result.platforms, ['claude']);
  assert.deepEqual(result.changes.settings, {language: {from: 'en', to: 'ko'}});
  assert.deepEqual(result.changes.roles, {});
  assert.deepEqual(result.confirmations, []);
  assert.ok(result.summary.length > 0);
  const other = await previewConfigure(ctx, {...KO, settings: {language: 'en', runMode: 'full-auto'}});
  assert.notEqual(other.result.fingerprint, first.result.fingerprint);
  const reapply = await previewConfigure(ctx, {mode: 'reapply'});
  assert.equal(reapply.exitCode, 0, JSON.stringify(reapply.result));
  assert.equal(reapply.result.mode, 'reapply');
  assert.equal((await previewConfigure(ctx, {mode: 'reapply'})).result.fingerprint, reapply.result.fingerprint);
});

for (const [label, relative] of [
  ['models.toml', '.claude/skills/arc/models.toml'], ['settings.toml', '.claude/skills/arc/settings.toml'],
  ['limits.toml', '.claude/skills/arc/limits.toml'], ['core.json', '.arc/runtime/core.json'],
]) {
  test(`changing ${label} makes apply deny configure_fingerprint_mismatch`, async t => {
    const {userHome, ctx} = await installedHome(t);
    const {result} = await previewConfigure(ctx, KO);
    fs.appendFileSync(path.join(userHome, relative), '\n');
    const before = treeHash(userHome);
    const applied = await applyConfigure(ctx, {...KO, fingerprint: result.fingerprint});
    assert.equal(applied.exitCode, 2, JSON.stringify(applied.result));
    assert.equal(applied.result.decision, 'deny');
    assert.equal(applied.result.reasonCode, 'configure_fingerprint_mismatch');
    assert.equal(treeHash(userHome), before);
    assert.equal(fs.existsSync(lockFile(userHome)), false);
  });
}

test('successful apply writes the same files as executeOperation with the same options', async t => {
  const viaTool = tempDir(t, 'arc-mcp-cfg-');
  await publishCore(viaTool);
  const toolCtx = await ctxOf(viaTool);
  const request = {mode: 'apply', hosts: ['claude'], settings: {language: 'ko', runMode: 'full-auto', maxConcurrentSubagents: 3}};
  const {result} = await previewConfigure(toolCtx, request);
  assert.equal(result.mode, 'apply');
  const applied = await applyConfigure(toolCtx, {...request, fingerprint: result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.equal(applied.result.status, 'applied');
  assert.equal(applied.result.code, 0);
  assert.equal(applied.result.schema, 1);
  assert.deepEqual(applied.result.platforms, ['claude']);

  const direct = tempDir(t, 'arc-mcp-cfg-');
  await publishCore(direct);
  const directCtx = await ctxOf(direct);
  const prepared = await prepareOperation(directCtx, {
    kind: 'install', target: 'claude', language: 'ko', runMode: 'full-auto', maxConcurrentSubagents: 3, concurrentSelected: true, skipGlobal: false,
  });
  assert.equal((await executeOperation(directCtx, prepared)).code, 0);
  assert.equal(treeHash(viaTool), treeHash(direct));
  assert.match(fs.readFileSync(path.join(viaTool, '.claude/skills/arc/settings.toml'), 'utf8'), /language = "ko"/);
  assert.equal(fs.existsSync(lockFile(viaTool)), false);
});

test('in-place apply: no copyServer, no service commands, env/port kept', async t => {
  const userHome = tempDir(t, 'arc-mcp-cfg-');
  await publishCore(userHome);
  const calls = [];
  const mcp = {
    ensure: async (context, options) => {
      calls.push({options, inPlace: context.mcpInPlace, holder: context.managementHolder, locked: Boolean(context.managementLock)});
      return {status: 'ok', rows: ['MCP: in place']};
    },
  };
  for (const name of ['enable', 'disable', 'removeAll', 'removePlatform']) mcp[name] = async () => assert.fail(name + ' must not run');
  const ctx = await ctxOf(userHome, {mcp});
  const {result} = await previewConfigure(ctx, KO);
  const applied = await applyConfigure(ctx, {...KO, fingerprint: result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.deepEqual(calls, [{options: {restart: false, inPlace: true}, inPlace: true, holder: 'mcp', locked: true}]);
  assert.deepEqual(applied.result.mcp, {rows: ['MCP: in place']});
  assert.ok(applied.result.messages.includes('MCP: in place'));
  // Without an injected step the default step is used, which never touches the real service for a temporary home.
  const plain = await installedHome(t);
  const plainPreview = await previewConfigure(plain.ctx, KO);
  assert.equal((await applyConfigure(plain.ctx, {...KO, fingerprint: plainPreview.result.fingerprint})).exitCode, 0);
});

test('mixed-version preview lists runtime_core_expansion with expandedPlatforms/fromVersion/toVersion', async t => {
  const {userHome, ctx} = await installedHome(t, ['claude', 'codex']);
  const coreFile = path.join(userHome, '.arc/runtime/core.json');
  const core = JSON.parse(fs.readFileSync(coreFile, 'utf8'));
  fs.writeFileSync(coreFile, JSON.stringify({...core, packageVersion: '0.0.1'}, null, 2) + '\n');
  const {exitCode, result} = await previewConfigure(ctx, {mode: 'apply', hosts: ['claude']});
  assert.equal(exitCode, 0, JSON.stringify(result));
  const expansion = result.confirmations.find(item => item.code === 'runtime_core_expansion');
  assert.deepEqual(expansion, {code: 'runtime_core_expansion', expandedPlatforms: ['codex'], fromVersion: '0.0.1', toVersion: packageVersion});
  assert.ok(result.summary.some(line => /Shared ARC runtime/.test(line)));
  // A ready core with another version is not executable (spec 5.6 apply step 3).
  const applied = await applyConfigure(ctx, {mode: 'apply', hosts: ['claude'], fingerprint: result.fingerprint});
  assert.equal(applied.serverError.code, 'runtime_version_mismatch');
  assert.equal(JSON.parse(fs.readFileSync(coreFile, 'utf8')).packageVersion, '0.0.1');
});

test('management_busy when lock held, with lock in result', async t => {
  const {userHome, ctx} = await installedHome(t);
  const {result} = await previewConfigure(ctx, KO);
  const content = {schema: 1, pid: process.pid, holder: 'tui', operation: 'upgrade', startedAt: STARTED};
  fs.writeFileSync(lockFile(userHome), JSON.stringify(content));
  const before = treeHash(userHome);
  const applied = await applyConfigure(ctx, {...KO, fingerprint: result.fingerprint});
  assert.equal(applied.exitCode, 2);
  assert.equal(applied.result.decision, 'deny');
  assert.equal(applied.result.reasonCode, 'management_busy');
  assert.deepEqual(applied.result.lock, content);
  assert.equal(treeHash(userHome), before);
  assert.deepEqual(JSON.parse(fs.readFileSync(lockFile(userHome), 'utf8')), content);
});

const writeCorruptLock = (userHome, ageMs) => {
  fs.writeFileSync(lockFile(userHome), '');
  const when = new Date(Date.now() + ageMs);
  fs.utimesSync(lockFile(userHome), when, when);
};

test('a corrupt lock is reported as {corrupt, path, stale} and denied with the same lock', async t => {
  const {userHome, ctx} = await installedHome(t);
  const {result} = await previewConfigure(ctx, KO);
  writeCorruptLock(userHome, 60000);
  const expected = {corrupt: true, path: lockFile(userHome), stale: false};
  assert.deepEqual((await status(userHome)).result.management.lock, expected);
  const applied = await applyConfigure(ctx, {...KO, fingerprint: result.fingerprint});
  assert.equal(applied.exitCode, 2);
  assert.equal(applied.result.reasonCode, 'management_busy');
  assert.deepEqual(applied.result.lock, expected);
});

test('an old corrupt lock is reported stale', async t => {
  const userHome = tempDir(t);
  await publishCore(userHome);
  writeCorruptLock(userHome, -60000);
  assert.deepEqual((await status(userHome)).result.management.lock, {corrupt: true, path: lockFile(userHome), stale: true});
});

test('a lock path that is not a regular file reports null in status and in the denial', async t => {
  const {userHome, ctx} = await installedHome(t);
  const {result} = await previewConfigure(ctx, KO);
  fs.mkdirSync(lockFile(userHome));
  assert.equal((await status(userHome)).result.management.lock, null);
  const applied = await applyConfigure(ctx, {...KO, fingerprint: result.fingerprint});
  assert.equal(applied.result.reasonCode, 'management_busy');
  assert.equal(applied.result.lock, null);
});

test('configure_input_invalid on extra keys or wrong mode', async t => {
  const {ctx} = await installedHome(t);
  for (const input of [{mode: 'apply', hosts: ['claude'], extra: true}, {mode: 'bogus'}, {mode: 'reapply', roles: {}}, undefined]) {
    const preview = await previewConfigure(ctx, input);
    assert.equal(preview.exitCode, 2, JSON.stringify(input));
    assert.equal(preview.result.reasonCode, 'configure_input_invalid');
    assert.equal(preview.result.decision, 'deny');
  }
  const noFingerprint = await applyConfigure(ctx, KO);
  assert.equal(noFingerprint.exitCode, 2);
  assert.equal(noFingerprint.result.reasonCode, 'configure_input_invalid');
  const badFingerprint = await applyConfigure(ctx, {...KO, fingerprint: 'sha256:xyz'});
  assert.equal(badFingerprint.result.reasonCode, 'configure_input_invalid');
});

test('prepare failure returns exitCode 1 with result.error', async t => {
  const {ctx} = await installedHome(t);
  const unknownModel = await previewConfigure(ctx, {mode: 'apply', hosts: ['claude'], roles: {arc_planner: {model: 'no-such-model'}}});
  assert.equal(unknownModel.exitCode, 1, JSON.stringify(unknownModel.result));
  assert.deepEqual(Object.keys(unknownModel.result).sort(), ['error', 'schema']);
  assert.equal(unknownModel.result.schema, 1);
  assert.equal(typeof unknownModel.result.error.code, 'string');
  assert.equal(typeof unknownModel.result.error.message, 'string');
  // TargetConfigurationError: a role on a platform without a usable catalog or verified capability cannot be prepared.
  const home = tempDir(t, 'arc-mcp-cfg-');
  const empty = await ctxOf(home);
  const notReady = await previewConfigure(empty, {mode: 'apply', hosts: ['claude'], roles: {arc_planner: {platform: 'codex', model: 'no-such-model', effort: 'high'}}});
  assert.equal(notReady.exitCode, 1, JSON.stringify(notReady.result));
  assert.equal(typeof notReady.result.error.message, 'string');
  const thrown = await previewConfigure(Object.assign(await ctxOf(home), {loadCatalog: async () => ({status: 'catalog_error'})}), KO);
  assert.equal(thrown.exitCode, 1);
  assert.match(thrown.result.error.message, /catalog/i);
  assert.equal(thrown.result.error.code, 'ARC_TARGET_CONFIGURATION');
});

test('apply continues after client abort', async t => {
  const {userHome, ctx} = await installedHome(t);
  const {result} = await previewConfigure(ctx, KO);
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {schema: 1, enabled: true, port: 0, packageVersion, packageRoot, homes: {claude: '/h'}, env: {}},
    readCore: () => ({state: 'missing', manifest: null}),
  });
  t.after(() => server.close());
  const controller = new AbortController();
  const pending = fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST', signal: controller.signal,
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'arc_configure_apply', arguments: {platform: 'claude', cwd: userHome, input: {...KO, fingerprint: result.fingerprint}},
    }}),
  }).catch(error => error);
  const deadline = Date.now() + 20000;
  while (!fs.existsSync(lockFile(userHome)) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1));
  assert.ok(fs.existsSync(lockFile(userHome)), 'apply never took the management lock');
  controller.abort();
  await pending;
  while (fs.existsSync(lockFile(userHome)) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(fs.existsSync(lockFile(userHome)), false);
  assert.match(fs.readFileSync(path.join(userHome, '.claude/skills/arc/settings.toml'), 'utf8'), /language = "ko"/);
});

test('management handler dispatches configure tools and maps serverError', async t => {
  const root = packageRootWith(t, '1.0.0');
  const seen = [];
  const api = {
    systemStatus: async () => ({exitCode: 0, result: {}}), watchEvents: async () => ({exitCode: 0, result: {}}),
    previewConfigure: async args => { seen.push(['preview', args]); return {exitCode: 0, result: {schema: 1}}; },
    applyConfigure: async args => { seen.push(['apply', args]); return {serverError: {code: 'runtime_version_mismatch', message: 'm'}}; },
  };
  const handler = handlerOf({config: {packageRoot: root}, options: {loadManagement: async () => api}});
  const preview = await call(handler, 'arc_configure_preview', {input: {mode: 'reapply'}});
  assert.deepEqual(body(preview), {exitCode: 0, result: {schema: 1}});
  assert.deepEqual(seen[0], ['preview', {cwd: '/workspace', env: {A: '1'}, userHome: '/user-home', input: {mode: 'reapply'}}]);
  const apply = await call(handler, 'arc_configure_apply', {input: {mode: 'reapply', fingerprint: 'x'}});
  assert.equal(apply.isError, true);
  assert.equal(errorCode(apply), 'runtime_version_mismatch');
  assert.equal(Object.hasOwn(seen[1][1], 'signal'), false);
  const names = Object.fromEntries(MANAGEMENT_TOOLS.map(tool => [tool.name, tool]));
  assert.equal(names.arc_configure_preview.readOnly, true);
  assert.equal(names.arc_configure_apply.readOnly, false);
  for (const name of ['arc_configure_preview', 'arc_configure_apply']) {
    assert.deepEqual(names[name].inputSchema.required, ['platform', 'cwd', 'input']);
    assert.equal(names[name].inputSchema.additionalProperties, false);
  }
});

test('reapply apply runs reapplyConfiguration in place under the mcp holder and matches the TUI reapply result', async t => {
  const viaTool = await installedHome(t);
  const direct = await installedHome(t);
  const seen = [];
  const mcpOf = () => ({
    ensure: async (context, options) => {
      seen.push({options, inPlace: context.mcpInPlace, holder: context.managementHolder, locked: Boolean(context.managementLock),
        lockFileExists: fs.existsSync(lockFile(context.userHome))});
      return {status: 'ok', rows: ['MCP: reapply']};
    },
  });
  const catalogCalls = [];
  const loadCatalog = async id => { catalogCalls.push(id); return (await import('../../lib/models/static-catalog.mjs')).loadStaticModelCatalog(id); };
  const ctx = await ctxOf(viaTool.userHome, {mcp: mcpOf(), loadCatalog});
  const preview = await previewConfigure(ctx, {mode: 'reapply'});
  assert.equal(preview.exitCode, 0, JSON.stringify(preview.result));
  assert.deepEqual(preview.result.platforms, ['claude']);
  catalogCalls.length = 0;
  const applied = await applyConfigure(ctx, {mode: 'reapply', fingerprint: preview.result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.equal(applied.result.status, 'applied');
  assert.equal(applied.result.mode, 'reapply');
  assert.deepEqual(applied.result.platforms, ['claude']);
  // One catalog load for the fingerprint recomputation plus one inside reapplyConfiguration proves its path ran.
  assert.equal(catalogCalls.length, 2, JSON.stringify(catalogCalls));
  assert.deepEqual(seen, [{options: {restart: false, inPlace: true}, inPlace: true, holder: 'mcp', locked: true, lockFileExists: true}]);
  assert.deepEqual(applied.result.mcp, {rows: ['MCP: reapply']});
  assert.equal(fs.existsSync(lockFile(viaTool.userHome)), false);

  const directResult = await reapplyConfiguration({...(await ctxOf(direct.userHome)), mcp: {ensure: async () => ({status: 'ok', rows: ['MCP: reapply']})}});
  assert.equal(directResult.status, 'applied');
  assert.equal(directResult.code, 0);
  assert.equal(treeHash(viaTool.userHome), treeHash(direct.userHome));
});

test('composite to standalone (D1-b): preview asks switch_from_composite and apply runs the switch through the held lock', async t => {
  const ctx = await compositeContext(t);
  await standalone(ctx);
  assert.equal((await publish(ctx)).code, 0);
  const roles = Object.fromEntries(['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer'].map(role => [role, {platform: 'codex'}]));
  const request = {mode: 'apply', hosts: ['codex'], roles, settings: {language: 'en'}};
  const preview = await previewConfigure(ctx, request);
  assert.equal(preview.exitCode, 0, JSON.stringify(preview.result));
  assert.equal(preview.result.rule, 'D1-b');
  assert.equal(preview.result.target, 'codex');
  assert.ok(preview.result.confirmations.some(item => item.code === 'switch_from_composite'));
  assert.ok(preview.result.summary.includes('Mixed routing will be turned off.'));
  const creations = [];
  const original = fs.openSync;
  t.mock.method(fs, 'openSync', (file, flags, ...rest) => {
    if (String(file) === lockFile(ctx.userHome) && typeof flags === 'string' && flags.includes('x')) creations.push(file);
    return original(file, flags, ...rest);
  });
  const applied = await applyConfigure(ctx, {...request, fingerprint: preview.result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.equal(applied.result.status, 'applied');
  assert.equal(applied.result.code, 0);
  // Only the switch path emits this message; its nested executeOperation re-enters the single held lock.
  assert.equal(applied.result.messages[0], 'Mixed routing turned off.');
  assert.equal(creations.length, 1);
  assertStandalone(ctx);
  assert.equal(fs.existsSync(lockFile(ctx.userHome)), false);
});

test('real reapply changes the agent file and matches the direct reapplyConfiguration result', async t => {
  const {loadStaticModelCatalog} = await import('../../lib/models/static-catalog.mjs');
  const viaTool = await installedHome(t);
  const direct = await installedHome(t);
  const before = fs.readFileSync(path.join(viaTool.userHome, '.claude/agents/arc-tester.md'), 'utf8');
  const current = /^model: (.+)$/m.exec(before)[1];
  const pair = (await loadStaticModelCatalog('claude')).catalog.pairs.find(item => item.model !== current);
  assert.ok(pair, 'a catalog pair with a different model exists');
  for (const home of [viaTool.userHome, direct.userHome]) {
    const modelsFile = path.join(home, '.claude/skills/arc/models.toml');
    const text = fs.readFileSync(modelsFile, 'utf8').replace(/(\[roles\.arc_tester\]\nmodel = )"[^"]*"(\neffort = )"[^"]*"/, `$1"${pair.model}"$2"${pair.effort}"`);
    assert.ok(text.includes(`model = "${pair.model}"`));
    fs.writeFileSync(modelsFile, text);
  }
  const mcpOf = () => ({ensure: async () => ({status: 'ok', rows: ['MCP: reapply']})});
  const ctx = await ctxOf(viaTool.userHome, {mcp: mcpOf()});
  const preview = await previewConfigure(ctx, {mode: 'reapply'});
  assert.equal(preview.exitCode, 0, JSON.stringify(preview.result));
  const applied = await applyConfigure(ctx, {mode: 'reapply', fingerprint: preview.result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.equal(applied.result.status, 'applied');
  const after = fs.readFileSync(path.join(viaTool.userHome, '.claude/agents/arc-tester.md'), 'utf8');
  assert.notEqual(after, before);
  assert.ok(after.includes(`model: ${pair.model}`), after);
  const directResult = await reapplyConfiguration({...(await ctxOf(direct.userHome)), mcp: mcpOf()});
  assert.equal(directResult.status, 'applied');
  assert.equal(treeHash(viaTool.userHome), treeHash(direct.userHome));
});

test('composite activation (D1-c): preview asks composite_activation and apply publishes composite in place under one lock', async t => {
  const ctx = await compositeContext(t);
  await standalone(ctx);
  const options = [];
  ctx.mcp = {ensure: async (_context, option) => { options.push(option); return {status: 'ok', rows: ['MCP: activation']}; }};
  const roles = Object.fromEntries(['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer'].map(role => [role, {platform: ['arc_planner', 'arc_reviewer'].includes(role) ? 'claude' : 'codex'}]));
  const request = {mode: 'apply', hosts: ['claude', 'codex'], roles, settings: {language: 'en'}};
  const preview = await previewConfigure(ctx, request);
  assert.equal(preview.exitCode, 0, JSON.stringify(preview.result));
  assert.equal(preview.result.rule, 'D1-c');
  assert.ok(preview.result.confirmations.some(item => item.code === 'composite_activation'));
  const creations = [];
  const original = fs.openSync;
  t.mock.method(fs, 'openSync', (file, flags, ...rest) => {
    if (String(file) === lockFile(ctx.userHome) && typeof flags === 'string' && flags.includes('x')) creations.push(file);
    return original(file, flags, ...rest);
  });
  const applied = await applyConfigure(ctx, {...request, fingerprint: preview.result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.equal(applied.result.status, 'applied');
  assert.deepEqual(currentInstallState(ctx), {mode: 'composite', platforms: ['claude', 'codex'], anchor: 'claude'});
  assert.equal(creations.length, 1);
  assert.equal(fs.existsSync(lockFile(ctx.userHome)), false);
  assert.deepEqual(options, [{restart: false, inPlace: true}]);
});

test('anchor move (legacy codex anchor to claude): apply moves the active config and keeps dispatch history', async t => {
  const {legacyComposite, activePath, legacyState} = await import('./fixtures/legacy-composite.mjs');
  const ctx = await legacyComposite(t);
  ctx.mcp = {ensure: async () => ({status: 'ok', rows: ['MCP: anchor']})};
  assert.ok(fs.existsSync(activePath(ctx, 'codex')));
  const request = {mode: 'apply', hosts: ['claude', 'codex']};
  const preview = await previewConfigure(ctx, request);
  assert.equal(preview.exitCode, 0, JSON.stringify(preview.result));
  assert.ok(preview.result.confirmations.some(item => item.code === 'anchor_move' && item.from === 'codex' && item.to === 'claude'), JSON.stringify(preview.result.confirmations));
  const applied = await applyConfigure(ctx, {...request, fingerprint: preview.result.fingerprint});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied.result));
  assert.ok(fs.existsSync(activePath(ctx, 'claude')));
  assert.equal(fs.existsSync(activePath(ctx, 'codex')), false);
  assert.equal(legacyState(ctx).legacyAnchor, undefined);
  assert.ok(applied.result.messages.some(message => message.includes('Dispatch history stays in')), JSON.stringify(applied.result.messages));
});

test('a server started from the copy serves all management tools after the source package is deleted', async t => {
  // Registered before the temp folders: win32 cannot delete the native addon while the child holds it.
  let child;
  let exited;
  t.after(async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
  });
  const {userHome} = await installedHome(t, ['codex']);
  const cwd = await createTempGitRepo(t);
  const source = tempDir(t, 'arc-mcp-source-');
  copyPackageSource(source);
  const emptyBin = tempDir(t, 'arc-mcp-bin-');
  const step = createMcpStep({
    platform: 'darwin', uid: 501, packageRoot: source, isListenable: async () => true,
    fetchImpl: async () => ({status: 200}), run: async () => ({code: 0, stdout: '9.9.9'}),
  });
  const context = await createManagementContext({
    cwd: userHome, userHome, env: {HOME: userHome, PATH: `${emptyBin}${path.delimiter}${SYSTEM_PATH}`}});
  const ensured = await step.ensure(context);
  assert.equal(ensured.status, 'ok', JSON.stringify(ensured));
  fs.rmSync(source, {recursive: true, force: true});

  const serverDir = path.join(userHome, '.arc', 'mcp', 'server');
  const script = `
    const [userHome, serverUrl, configUrl] = process.argv.slice(1);
    const {startArcMcpServer} = await import(serverUrl);
    const {readMcpConfig, readToken} = await import(configUrl);
    const server = await startArcMcpServer({
      userHome, config: {...readMcpConfig(userHome).config, port: 0}, token: readToken(userHome)});
    process.once('SIGTERM', () => server.close());
    console.log(JSON.stringify({port: server.port}));
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', script, userHome,
    pathToFileURL(path.join(serverDir, 'lib/mcp/server.mjs')).href,
    pathToFileURL(path.join(serverDir, 'lib/mcp/config.mjs')).href], {
    env: {HOME: userHome, TMPDIR: os.tmpdir(), PATH: process.env.PATH, ARC_MCP_SYSTEM: 'off'},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  exited = new Promise(resolve => child.once('exit', resolve));
  const port = await new Promise((resolve, reject) => {
    const fail = () => reject(new Error('server did not start\n' + output));
    exited.then(fail);
    const timer = setInterval(() => {
      const line = output.split('\n').find(text => text.startsWith('{'));
      if (line) { clearInterval(timer); resolve(JSON.parse(line).port); }
    }, 25);
    timer.unref();
  });

  const token = fs.readFileSync(path.join(userHome, '.arc', 'mcp', 'token'), 'utf8').trim();
  const invoke = async (name, args) => {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: {platform: 'codex', cwd, ...args}}}),
    });
    const text = await response.text();
    return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
      ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text).result;
  };
  const answer = async (name, args) => {
    const result = await invoke(name, args);
    assert.equal(result.isError, false, output);
    return body(result);
  };

  const status = await answer('arc_system_status');
  assert.equal(status.exitCode, 0);
  assert.equal(status.result.packageVersion, packageVersion);
  const watch = await answer('arc_watch_events');
  assert.equal(watch.exitCode, 0);
  assert.ok(Array.isArray(watch.result.events));
  assert.equal('events' in watch, false);
  const input = {mode: 'apply', hosts: ['codex'], settings: {language: 'ko'}};
  const preview = await answer('arc_configure_preview', {input});
  assert.equal(preview.exitCode, 0, JSON.stringify(preview));
  const fingerprint = preview.result.fingerprint;
  assert.ok(fingerprint);
  const applied = await answer('arc_configure_apply', {input: {...input, fingerprint}});
  assert.equal(applied.exitCode, 0, JSON.stringify(applied));
  assert.equal(applied.result.status, 'applied');
  assert.equal('status' in applied, false);
  assert.match(fs.readFileSync(path.join(userHome, '.codex', 'skills', 'arc', 'settings.toml'), 'utf8'), /language = "ko"/);

  const manifest = path.join(serverDir, 'package.json');
  const packaged = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  fs.chmodSync(manifest, 0o600);
  fs.writeFileSync(manifest, JSON.stringify({...packaged, version: '999.0.0'}));
  const stale = await invoke('arc_system_status');
  assert.equal(stale.isError, true);
  assert.equal(body(stale).serverError.code, 'management_unavailable');
});

// ---- arc_system_status: recentErrors and update check (T16) ----

// The cleanup hook is registered before the folder is removed: it releases and kills the fake npm first.
function npmFixture(t, source) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-npm-')));
  const marks = {started: path.join(root, 'started'), release: path.join(root, 'release'), ran: path.join(root, 'ran'), cwd: path.join(root, 'cwd')};
  t.after(async () => {
    try { fs.writeFileSync(marks.release, ''); } catch {}
    // The pid was registered when the fake npm wrote the file; a later process reusing it is never signalled.
    try { killTracked(trackPid(Number(fs.readFileSync(marks.started, 'utf8')), fs.statSync(marks.started).mtimeMs)); } catch {}
    await removeTree(root);
  });
  const fake = writeFakeNpm(root, source(marks));
  return {root, marks, binDir: fake.binDir};
}
const answerWith = version => `console.log(JSON.stringify({name: '@yunhozz/arc', version: ${JSON.stringify(version)}}));`;
const markRun = marks => `const fs = require('node:fs');fs.writeFileSync(${JSON.stringify(marks.ran)}, '');` +
  `fs.writeFileSync(${JSON.stringify(marks.cwd)}, process.cwd());`;
const npmEnv = binDir => ({PATH: binDir + path.delimiter + SYSTEM_PATH, ...WINDOWS_BASE_ENV});
const INVALID = {workflowId: null, decision: 'deny', reasonCode: 'invalid_request'};

async function realServer(t, {env = {}, homes = {claude: null}} = {}) {
  const userHome = tempDir(t);
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {schema: 1, enabled: true, port: 0, packageVersion, packageRoot, homes: {...homes, claude: userHome}, env},
    readCore: () => ({state: 'missing', manifest: null}),
  });
  t.after(() => server.close());
  const headers = {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'};
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    userHome,
    async status() {
      const response = await fetch(origin + '/arc/status', {headers});
      assert.equal(response.status, 200);
      return response.json();
    },
    async call(platform, input, name = 'arc_system_status') {
      const args = {platform, cwd: userHome, ...(input === undefined ? {} : {input})};
      const response = await fetch(origin + '/mcp', {
        method: 'POST', headers,
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}),
      });
      const text = await response.text();
      return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
        ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text).result;
    },
  };
}

test('recentErrors matches /arc/status', async t => {
  const fixture = await realServer(t);
  const first = await fixture.call('claude');
  assert.equal(first.isError, false);
  assert.deepEqual(body(first).result.server.recentErrors, []);
  const failed = await fixture.call('gemini');
  assert.equal(failed.isError, true);
  const deadline = Date.now() + 10000;
  let activity = (await fixture.status()).activity;
  while (activity.recentErrors.length < 1 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
    activity = (await fixture.status()).activity;
  }
  assert.equal(activity.recentErrors.length, 1);
  const result = body(await fixture.call('claude')).result;
  assert.deepEqual(result.server.recentErrors, activity.recentErrors);
  assert.equal(result.server.recentErrors[0].tool, 'arc_system_status');
  assert.equal(result.server.recentErrors[0].platform, 'gemini');
  assert.equal(result.server.recentErrors[0].kind, 'server_error');
});

test('no update check without a request', async t => {
  const fake = npmFixture(t, marks => markRun(marks) + answerWith('999.0.0'));
  const userHome = tempDir(t);
  for (const input of [undefined, {}, {checkUpdate: false}]) {
    const {exitCode, result} = await status(userHome, {env: npmEnv(fake.binDir), input});
    assert.equal(exitCode, 0);
    assert.equal(result.update, null);
  }
  assert.equal(fs.existsSync(fake.marks.ran), false);
});

test('checkUpdate reports the update from userHome', async t => {
  const fake = npmFixture(t, marks => markRun(marks) + answerWith('999.0.0'));
  const userHome = tempDir(t);
  const cwd = tempDir(t, 'arc-mcp-cwd-');
  const {exitCode, result} = await status(userHome, {cwd, env: npmEnv(fake.binDir), input: {checkUpdate: true}});
  assert.equal(exitCode, 0);
  assert.deepEqual(result.update, {state: 'available', currentVersion: packageVersion, latestVersion: '999.0.0', reason: null});
  assert.equal(fs.readFileSync(fake.marks.cwd, 'utf8'), userHome);
  assert.notEqual(userHome, cwd);
});

test('a failed update check keeps the status result', async t => {
  const fake = npmFixture(t, marks => markRun(marks) + 'process.exit(1);');
  const userHome = tempDir(t);
  await publishCore(userHome);
  const {exitCode, result} = await status(userHome, {env: npmEnv(fake.binDir), input: {checkUpdate: true}});
  assert.equal(exitCode, 0);
  assert.deepEqual(result.update, {state: 'unknown', currentVersion: packageVersion, latestVersion: null, reason: 'npm_failed'});
  assert.ok(result.platforms.length >= 1);
  assert.equal(result.runtimeCore.state, 'ready');
});

test('other calls respond during an update check', async t => {
  const fake = npmFixture(t, marks => `const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(marks.started)}, String(process.pid));
const timer = setInterval(() => {
  if (fs.existsSync(${JSON.stringify(marks.release)})) { clearInterval(timer); ${answerWith('999.0.0')} }
  else if (!fs.existsSync(${JSON.stringify(path.dirname(marks.started))})) process.exit(1);
}, 20);`);
  const fixture = await realServer(t, {env: npmEnv(fake.binDir)});
  let finished = false;
  const first = fixture.call('claude', {checkUpdate: true}).then(response => { finished = true; return response; });
  const deadline = Date.now() + 15000;
  while (!fs.existsSync(fake.marks.started) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(fs.existsSync(fake.marks.started), 'fake npm never started');
  const second = await fixture.call('claude');
  assert.equal(second.isError, false);
  assert.equal(body(second).result.update, null);
  assert.equal(finished, false);
  fs.writeFileSync(fake.marks.release, '');
  const done = body(await first);
  assert.equal(done.exitCode, 0);
  assert.equal(done.result.update.state, 'available');
  assert.equal(done.result.update.latestVersion, '999.0.0');
});

test('invalid system status input is denied', async t => {
  const fake = npmFixture(t, marks => markRun(marks) + answerWith('999.0.0'));
  const userHome = tempDir(t);
  for (const input of [{extra: 1}, {checkUpdate: 'yes'}, {checkUpdate: null}, null, [], 'x']) {
    const outcome = await status(userHome, {env: npmEnv(fake.binDir), input});
    assert.equal(outcome.exitCode, 2, JSON.stringify(input));
    assert.deepEqual(Object.keys(outcome.result).sort(), ['decision', 'message', 'reasonCode', 'workflowId']);
    assert.deepEqual({...outcome.result, message: undefined}, {...INVALID, message: undefined});
    assert.equal(typeof outcome.result.message, 'string');
  }
  assert.equal(fs.existsSync(fake.marks.ran), false);
  const fixture = await realServer(t, {env: npmEnv(fake.binDir)});
  const response = await fixture.call('claude', {checkUpdate: 1});
  assert.equal(response.isError, false);
  const parsed = body(response);
  assert.equal(parsed.exitCode, 2);
  assert.deepEqual({...parsed.result, message: undefined}, {...INVALID, message: undefined});
  assert.equal(typeof parsed.result.message, 'string');
});

// Expected input guides, written out from the spec (6.3 and 6.4) so the test does not import the implementation constants.
const PLATFORM_ENUM = {enum: ['claude', 'codex', 'gemini', 'grok']};
const MODE_ENUM = {enum: ['apply', 'reapply']};
const MANAGEMENT_GUIDES = {
  arc_system_status: {
    type: 'object', additionalProperties: false,
    properties: {checkUpdate: {type: 'boolean'}},
  },
  arc_watch_events: {
    type: 'object', additionalProperties: false,
    properties: {
      platforms: {type: 'array', items: PLATFORM_ENUM},
      tail: {type: 'integer', minimum: 0, maximum: 200},
      since: {type: 'string', description: 'ISO 8601 timestamp.'},
      verbose: {type: 'boolean'},
    },
  },
  arc_configure_preview: {
    type: 'object', additionalProperties: false, required: ['mode'],
    properties: {
      mode: MODE_ENUM,
      hosts: {type: 'array', minItems: 1, items: PLATFORM_ENUM, description: 'Required with mode apply; not allowed with reapply.'},
      roles: {type: 'object', description: 'Mode apply only.'},
      settings: {type: 'object', description: 'Mode apply only.'},
    },
  },
  arc_configure_apply: {
    type: 'object', additionalProperties: false, required: ['mode', 'fingerprint'],
    properties: {
      mode: MODE_ENUM, fingerprint: {type: 'string'},
      hosts: {type: 'array', minItems: 1, items: PLATFORM_ENUM, description: 'Required with mode apply; not allowed with reapply.'},
      roles: {type: 'object', description: 'Mode apply only.'},
      settings: {type: 'object', description: 'Mode apply only.'},
    },
  },
};
const MANAGEMENT_DESCRIPTIONS = {
  arc_system_status: 'Read-only ARC status: server, shared runtime core, install mode, platforms and management lock. ' +
    'input: {checkUpdate?: boolean}.',
  arc_watch_events: 'Read-only snapshot of recent session activity events for the scope of cwd. ' +
    'input: {platforms?: string[], tail?: integer 0..200 (default 20), since?: ISO 8601 string, verbose?: boolean}.',
  arc_configure_preview: 'Read-only preview of an ARC Configure change with its confirmations and fingerprint. ' +
    'input: {mode: "reapply"} or {mode: "apply", hosts: platform[], roles?: {<role>: {platform?, model?, effort?}}, ' +
    'settings?: {language?, runMode?, maxConcurrentSubagents?}}.',
  arc_configure_apply: 'Apply an ARC Configure change in place under the management lock. ' +
    'input: the arc_configure_preview input plus the fingerprint returned by that preview.',
};

async function mcpRequest(server, token, method, params) {
  const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST', headers: {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
  });
  const text = await response.text();
  return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
    ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
}

test('tools/list advertises the management input guides', async t => {
  const userHome = tempDir(t);
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {schema: 1, enabled: true, port: 0, packageVersion, packageRoot, homes: {claude: userHome}, env: {}},
    readCore: () => ({state: 'missing', manifest: null}),
  });
  t.after(() => server.close());
  const list = await mcpRequest(server, token, 'tools/list');
  for (const [name, guide] of Object.entries(MANAGEMENT_GUIDES)) {
    const tool = list.result.tools.find(item => item.name === name);
    assert.deepEqual(tool.inputSchema.properties.input, guide, name);
    assert.equal(tool.description, MANAGEMENT_DESCRIPTIONS[name], name);
    assert.deepEqual(tool.inputSchema.required, name === 'arc_system_status' || name === 'arc_watch_events'
      ? ['platform', 'cwd'] : ['platform', 'cwd', 'input'], name);
    assert.equal(tool.inputSchema.additionalProperties, false, name);
  }
});

test('HTTP calls pass incomplete management input to the management module', async t => {
  const userHome = tempDir(t);
  const cwd = tempDir(t);
  const token = createToken();
  const server = await startArcMcpServer({
    userHome, token, config: {schema: 1, enabled: true, port: 0, packageVersion, packageRoot, homes: {claude: userHome}, env: {}},
    readCore: () => ({state: 'missing', manifest: null}),
  });
  t.after(() => server.close());
  const run = async (name, input) => {
    const response = (await mcpRequest(server, token, 'tools/call', {name, arguments: {platform: 'claude', cwd, input}})).result;
    assert.equal(response.isError, false, name);
    return JSON.parse(response.content[0].text);
  };
  const watch = await run('arc_watch_events', {bogusKey: 1});
  assert.equal(watch.exitCode, 2);
  assert.equal(watch.result.reasonCode, 'invalid_request');
  for (const name of ['arc_configure_preview', 'arc_configure_apply']) {
    const result = await run(name, {});
    assert.equal(result.exitCode, 2, name);
    assert.equal(result.result.reasonCode, 'configure_input_invalid', name);
  }
});

test('management guides match input validators', async t => {
  const userHome = tempDir(t);
  const input = name => MANAGEMENT_GUIDES[name];
  const watchOk = value => { try { validateWatchInput(value); return true; } catch (error) { assert.equal(error.code, 'invalid_request'); return false; } };

  // arc_watch_events: optional keys, enum-free ranges, unknown keys.
  const watchKeys = Object.keys(input('arc_watch_events').properties);
  assert.deepEqual(watchKeys.sort(), ['platforms', 'since', 'tail', 'verbose']);
  assert.equal(watchOk({platforms: ['claude'], tail: 20, since: '2026-12-17T00:00:00Z', verbose: true}), true);
  assert.equal(watchOk({}), true);
  assert.equal(watchOk({bogusKey: 1}), false);
  assert.equal(watchOk({tail: 0}) && watchOk({tail: 200}), true);
  assert.equal(watchOk({tail: -1}) || watchOk({tail: 201}), false);
  for (const platform of input('arc_watch_events').properties.platforms.items.enum) {
    await assert.doesNotReject(watchSnapshot({cwd: userHome, userHome, env: {}, platforms: [platform], tail: 0}).catch(error => {
      assert.notEqual(error.code, 'invalid_request', platform);
    }));
  }
  await assert.rejects(watchSnapshot({cwd: userHome, userHome, env: {}, platforms: ['bogus']}), {code: 'invalid_request'});

  // arc_system_status: checkUpdate is the only key.
  const unknown = await status(userHome, {input: {bogusKey: 1}});
  assert.equal(unknown.result.reasonCode, 'invalid_request');
  assert.equal((await status(userHome, {input: {checkUpdate: 'yes'}})).result.reasonCode, 'invalid_request');
  assert.equal((await status(userHome, {input: {checkUpdate: false}})).exitCode, 0);

  // arc_configure_preview and arc_configure_apply.
  const preview = input('arc_configure_preview');
  const apply = input('arc_configure_apply');
  const fingerprint = 'sha256:' + 'a'.repeat(64);
  const accepts = (value, requireFingerprint = false) => validateConfigureInput(value, {requireFingerprint}).ok;
  for (const mode of preview.properties.mode.enum) assert.equal(accepts(mode === 'apply' ? {mode, hosts: ['claude']} : {mode}), true, mode);
  assert.equal(accepts({mode: 'bogus'}), false);
  for (const required of preview.required) assert.equal(accepts(Object.fromEntries(Object.entries({mode: 'reapply'}).filter(([key]) => key !== required))), false, required);
  assert.equal(accepts({mode: 'reapply', bogusKey: 1}), false);
  assert.equal(accepts({mode: 'apply', hosts: ['claude'], roles: {arc_planner: {model: 'm'}}, settings: {language: 'ko'}}), true);
  assert.equal(accepts({mode: 'apply', hosts: ['claude'], bogusKey: 1}), false);
  // hosts: one platform passes, none is rejected, and each guided platform is accepted.
  assert.equal(accepts({mode: 'apply', hosts: ['claude']}), true);
  assert.equal(accepts({mode: 'apply', hosts: []}), false);
  for (const platform of preview.properties.hosts.items.enum) assert.equal(accepts({mode: 'apply', hosts: [platform]}), true, platform);
  assert.equal(accepts({mode: 'apply', hosts: ['bogus']}), false);
  assert.equal(accepts({mode: 'apply', hosts: ['claude']}, true), false);
  assert.equal(accepts({mode: 'apply', hosts: ['claude'], fingerprint}, true), true);
  assert.equal(accepts({mode: 'reapply'}, true), false);
  assert.equal(accepts({mode: 'reapply', fingerprint}, true), true);
  // The apply guide requires exactly the preview fields plus the fingerprint.
  assert.deepEqual(apply.required, [...preview.required, 'fingerprint']);
  assert.deepEqual(Object.keys(apply.properties).sort(), [...Object.keys(preview.properties), 'fingerprint'].sort());
});
