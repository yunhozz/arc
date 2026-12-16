import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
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
import {OBSERVE_WAIT_LIMIT_MS, TOOLS} from '../../lib/mcp/tools.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';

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

function tempDir(t, prefix = 'arc-mcp-mgmt-') {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  return directory;
}

async function publishCore(userHome) {
  const corePlan = buildRuntimeCorePlan({payload: verifyPayload({packageRoot, safeFs}), userHome, safeFs});
  assert.equal((await publishRuntimeCore(corePlan, {safeFs, leaseHomes: []})).status, 'published');
  return corePlan.manifest;
}

const serverOf = (overrides = {}) => ({
  packageVersion, pid: 4242, startedAt: STARTED, port: 51790, enabled: true,
  registrations: {claude: {state: 'registered'}}, ...overrides,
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
  assert.deepEqual(Object.keys(result).sort(), ['install', 'management', 'packageVersion', 'platforms', 'runtimeCore', 'schema', 'server']);
  assert.equal(result.schema, 1);
  assert.equal(result.packageVersion, packageVersion);
  assert.deepEqual(Object.keys(result.server).sort(), ['enabled', 'observeWaitLimitMs', 'pid', 'port', 'registrations', 'startedAt']);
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
    loadedRuntimeHash: 'sha256:' + 'c'.repeat(64),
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

test('MANAGEMENT_TOOLS describes the read-only tools and leaves TOOLS unchanged', () => {
  assert.equal(TOOLS.length, 16);
  const names = MANAGEMENT_TOOLS.map(tool => tool.name);
  assert.ok(names.includes('arc_system_status') && names.includes('arc_watch_events'));
  for (const tool of MANAGEMENT_TOOLS) assert.ok(!TOOLS.some(other => other.name === tool.name));
  const byName = Object.fromEntries(MANAGEMENT_TOOLS.map(tool => [tool.name, tool]));
  assert.equal(byName.arc_system_status.readOnly, true);
  assert.equal(byName.arc_watch_events.readOnly, true);
  assert.deepEqual(byName.arc_system_status.inputSchema.required, ['platform', 'cwd']);
  assert.equal(byName.arc_system_status.inputSchema.additionalProperties, false);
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
  assert.equal(names.length, 18);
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
