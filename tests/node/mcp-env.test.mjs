import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {isDeepStrictEqual} from 'node:util';
import {arcUrl, createToken, mcpPaths, pickEnv, readMcpConfig, readToken, writeMcpConfig, writeToken} from '../../lib/mcp/config.mjs';
import {createToolHandler, createRuntimeLoader} from '../../lib/mcp/tools.mjs';
import {createRoutingFixture} from './role-fixtures.mjs';

test('config.env reaches runtime via io.env', async t => {
  const fixture = await createRoutingFixture(t);
  await fixture.cli('claude', {version: '2.1.322'});
  const script = `
    import {createToolHandler, createRuntimeLoader} from './lib/mcp/tools.mjs';
    const [cwd, home, envJSON] = process.argv.slice(1);
    const env = JSON.parse(envJSON);
    const params = {platform: 'claude', cwd, input: {hostPlatform: 'claude', executionEnvironment: 'claude-cli'}};
    const loadRuntime = createRuntimeLoader();
    const result = await createToolHandler({config: {enabled: true, homes: {claude: home}, env}, loadRuntime})('arc_routing_status', params);
    const baseline = await createToolHandler({
      config: {enabled: true, homes: {claude: home}, env: {...env, PATH: process.env.PATH}},
      loadRuntime,
    })('arc_routing_status', params);
    console.log(JSON.stringify([result, baseline]));
  `;
  const child = spawnSync(process.execPath, [
    '--input-type=module', '-e', script, '--', fixture.cwd, fixture.claudeHome, JSON.stringify(fixture.env),
  ], {encoding: 'utf8', timeout: 30_000, env: {...fixture.env, PATH: '/usr/bin:/bin', ARC_MCP_SYSTEM: 'off'}});
  assert.equal(child.status, 0, child.error?.message || child.stderr);
  const [withEnv, withBaseline] = JSON.parse(child.stdout);
  const payload = response => JSON.parse(response.content[0].text);
  assert.equal(withEnv.isError, false);
  assert.equal(payload(withEnv).exitCode, 0);
  assert.deepEqual(payload(withEnv).result.platforms.claude.cliVersion, {version: '2.1.322'});
  assert.notDeepEqual(payload(withBaseline).result.platforms.claude.cliVersion, {version: '2.1.322'});
});

test('process.env unchanged', async t => {
  const fixture = await createRoutingFixture(t);
  await fixture.cli('claude', {version: '2.1.322'});
  const before = {...process.env};
  const config = {enabled: true, homes: {claude: fixture.claudeHome}, env: fixture.env};
  const handler = createToolHandler({config, loadRuntime: createRuntimeLoader()});
  const response = await handler('arc_routing_status', {
    platform: 'claude', cwd: fixture.cwd, input: {hostPlatform: 'claude', executionEnvironment: 'claude-cli'},
  });
  assert.equal(response.isError, false);
  assert.ok(isDeepStrictEqual({...process.env}, before), 'process.env changed during the call');
});

test('pickEnv whitelist', () => {
  const allowed = {
    PATH: '/bin', HOME: '/home', USER: 'tester', LANG: 'C', LC_ALL: 'C', TMPDIR: '/tmp',
    CODEX_HOME: '/codex', CLAUDE_CONFIG_DIR: '/claude', GEMINI_CLI_HOME: '/gemini', GROK_HOME: '/grok',
    XDG_CONFIG_HOME: '/config', XDG_DATA_HOME: '/data', XDG_STATE_HOME: '/state', XDG_CACHE_HOME: '/cache',
  };
  assert.deepEqual(pickEnv({...allowed, ARC_BRIDGE_CHILD: '1', SECRET: 'secret'}), allowed);
  assert.deepEqual(pickEnv({PATH: '', HOME: undefined, USER: 'tester'}), {USER: 'tester'});
});

test('config and token round-trip in private directories and files', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-config-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const paths = mcpPaths(userHome);
  assert.equal(paths.root, path.join(userHome, '.arc', 'mcp'));
  assert.equal(paths.entry, path.join(paths.root, 'server', 'lib', 'mcp', 'server.mjs'));
  assert.equal(paths.logFile, path.join(paths.root, 'logs', 'server.log'));
  assert.equal(arcUrl(51790), 'http://127.0.0.1:51790/mcp');
  assert.deepEqual(readMcpConfig(userHome), {config: null, problem: 'missing'});
  assert.equal(readToken(userHome), null);

  const token = createToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  writeToken(userHome, token);
  assert.equal(readToken(userHome), token);
  const config = {
    schema: 1, enabled: true, packageVersion: '0.8.0', port: 51790, endpoint: '/mcp', statusEndpoint: '/arc/status',
    nodePath: process.execPath, homes: {claude: '/claude'}, env: {PATH: '/bin'}, registrations: {},
    updatedAt: '2026-12-14T00:00:00.000Z',
  };
  writeMcpConfig(userHome, config);
  const initial = await fs.stat(paths.configFile);
  const disabled = {...config, enabled: false};
  writeMcpConfig(userHome, disabled);
  assert.deepEqual(readMcpConfig(userHome), {config: disabled, problem: null});
  const replacement = await fs.stat(paths.configFile);
  assert.notEqual(replacement.ino, initial.ino);
  assert.equal(replacement.mode & 0o777, 0o600);
  assert.equal((await fs.stat(paths.tokenFile)).mode & 0o777, 0o600);
  for (const directory of [paths.root, path.dirname(paths.root)]) {
    assert.equal((await fs.stat(directory)).mode & 0o777, 0o700);
  }
  assert.deepEqual((await fs.readdir(paths.root)).sort(), ['config.json', 'token']);
  for (const invalid of ['{', 'null', '[]', '{"schema":2,"enabled":true}']) {
    await fs.writeFile(paths.configFile, invalid);
    assert.deepEqual(readMcpConfig(userHome), {config: null, problem: 'invalid'});
  }
});
