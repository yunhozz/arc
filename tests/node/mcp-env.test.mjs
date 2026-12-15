import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {isDeepStrictEqual} from 'node:util';
import {arcUrl, createToken, mcpPaths, pickEnv, readMcpConfig, readToken, writeMcpConfig, writeToken} from '../../lib/mcp/config.mjs';
import {startArcMcpServer} from '../../lib/mcp/server.mjs';
import {readMcpState} from '../../lib/mcp/status-client.mjs';
import {createToolHandler, createRuntimeLoader} from '../../lib/mcp/tools.mjs';
import {mcpHomeLine, mcpScreenRows} from '../../lib/tui/mcp.mjs';
import {createClaudeState, normalizeClaudeLine} from '../../lib/watch/normalize-claude.mjs';
import {createCodexState, normalizeCodexLine} from '../../lib/watch/normalize-codex.mjs';
import {renderJson} from '../../lib/watch/render.mjs';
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
  assert.deepEqual(pickEnv({
    PATH: '', HOME: undefined, USER: 'tester', OPENAI_API_KEY: 42, HTTP_PROXY: false, XAI_API_KEY: null,
  }), {USER: 'tester'});
});

test('pickEnv allows the specified network and authentication names', () => {
  const allowed = {
    HTTP_PROXY: 'proxy-1', HTTPS_PROXY: 'proxy-2', NO_PROXY: 'localhost', ALL_PROXY: 'proxy-3',
    http_proxy: 'proxy-4', https_proxy: 'proxy-5', no_proxy: '127.0.0.1', all_proxy: 'proxy-6',
    NODE_EXTRA_CA_CERTS: '/extra.pem', SSL_CERT_FILE: '/cert.pem', SSL_CERT_DIR: '/certs',
    ANTHROPIC_API_KEY: 'anthropic-test', ANTHROPIC_AUTH_TOKEN: 'token-test', ANTHROPIC_BASE_URL: 'https://anthropic.test',
    CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', AWS_REGION: 'us-east-1', AWS_PROFILE: 'test',
    OPENAI_API_KEY: 'openai-test', OPENAI_BASE_URL: 'https://openai.test', GEMINI_API_KEY: 'gemini-test',
    GOOGLE_API_KEY: 'google-test', GOOGLE_CLOUD_PROJECT: 'project-test', GOOGLE_CLOUD_LOCATION: 'us-central1',
    GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_APPLICATION_CREDENTIALS: '/credentials.json', XAI_API_KEY: 'xai-test',
  };
  assert.deepEqual(pickEnv(allowed), allowed);
});

test('pickEnv allows development tool path names', () => {
  const allowed = {
    JAVA_HOME: '/jdk', GRADLE_USER_HOME: '/gradle', CARGO_HOME: '/cargo', NUGET_PACKAGES: '/nuget',
    COREPACK_HOME: '/corepack', DENO_DIR: '/deno', POETRY_VIRTUALENVS_PATH: '/poetry', RUSTUP_HOME: '/rustup',
    DOTNET_ROOT: '/dotnet', ANDROID_HOME: '/android', ANDROID_SDK_ROOT: '/android-sdk',
  };
  assert.deepEqual(pickEnv(allowed), allowed);
});

test('pickEnv excludes host session markers and names outside the whitelist', () => {
  assert.deepEqual(pickEnv({
    JAVA_TOOL_OPTIONS: '-Dx=1', GRADLE_OPTS: '-Xmx1g', MAVEN_OPTS: '-Xmx1g', CARGO_REGISTRY_TOKEN: 'secret',
    CODEX_SANDBOX: 'seatbelt', CODEX_SANDBOX_NETWORK_DISABLED: '1', CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_CODE_SSE_PORT: '12345', CLAUDECODE: '1', GEMINI_CLI: '1',
    ARC_BRIDGE_CHILD: '1', ARC_MCP_SYSTEM: 'off', AWS_SECRET_ACCESS_KEY: 'secret',
    CODEX_API_KEY: 'codex-test', GROK_API_KEY: 'grok-test', OPENAI_ORG_ID: 'org-test',
    Https_Proxy: 'mixed-case', HTTPS_PROXY_EXTRA: 'not-exact', SSL_CERT_PATH: '/not-allowed',
    openai_api_key: 'wrong-case', MY_OPENAI_API_KEY: 'embedded-prefix',
  }), {});
});

test('MCP status, server log and TUI rows omit environment values', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-env-output-'));
  const paths = mcpPaths(userHome);
  const token = createToken();
  const env = {OPENAI_API_KEY: 'arc-env-output-marker', HTTPS_PROXY: 'http://user:arc-proxy-marker@localhost:3128'};
  const config = {schema: 1, enabled: true, port: 0, packageVersion: '0.8.0', homes: {claude: userHome}, env};
  let server;
  t.after(async () => {
    try {
      await server?.close();
    } finally {
      await fs.rm(userHome, {recursive: true, force: true});
    }
  });
  server = await startArcMcpServer({userHome, config, token});
  writeMcpConfig(userHome, {...config, port: server.port});
  writeToken(userHome, token);
  const state = await readMcpState({userHome});
  assert.equal(state.health, 'ok');
  assert.equal(state.status.server.port, server.port);
  assert.deepEqual(state.config.env, env);
  assert.match(mcpHomeLine(state).text, /MCP ● On/);
  const screen = mcpScreenRows(state).join('\n');
  assert.match(screen, /Responding/);
  await server.close();
  const log = await fs.readFile(paths.logFile, 'utf8');
  assert.match(log, / started\n.* stopped\n$/);
  for (const output of [JSON.stringify(state.status), log, mcpHomeLine(state).text, screen]) {
    assert.doesNotMatch(output, /arc-env-output-marker|arc-proxy-marker/);
  }
});

test('watch output omits environment fields from MCP transcript entries', () => {
  const env = {OPENAI_API_KEY: 'arc-watch-env-marker'};
  const args = {platform: 'claude', env, input: {env}};
  const claude = normalizeClaudeLine({type: 'assistant', message: {content: [
    {type: 'tool_use', id: 'call_arc', name: 'mcp__arc__arc_status', input: args},
  ]}}, createClaudeState());
  const codex = normalizeCodexLine({type: 'event_msg', payload: {type: 'item_completed', item: {
    type: 'McpToolCall', server: 'arc', tool: 'arc_status', arguments: JSON.stringify(args), result: env,
  }}}, createCodexState());
  for (const events of [claude, codex]) {
    assert.equal(events.length, 1);
    const output = renderJson(events[0]);
    assert.match(output, /status · platform claude/);
    assert.doesNotMatch(output, /OPENAI_API_KEY|arc-watch-env-marker/);
  }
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
    nodePath: process.execPath, homes: {claude: '/claude'}, env: {PATH: '/bin', OPENAI_API_KEY: 'arc-private-config-marker'},
    registrations: {},
    updatedAt: '2026-12-14T00:00:00.000Z',
  };
  writeMcpConfig(userHome, config);
  const initial = await fs.stat(paths.configFile);
  assert.equal(initial.mode & 0o777, 0o600);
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
