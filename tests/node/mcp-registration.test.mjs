import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as globalConfig from '../../lib/installer/global-config.mjs';
import {runCommand} from '../../lib/management/mcp.mjs';
import {parseToml} from '../../lib/models/config.mjs';
import {DEFAULT_INSTALLER_REGISTRY} from '../../lib/platforms/index.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {isPrivate} from '../../lib/safe-fs/private-dir.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const registrationPath = '../../lib/installer/mcp-registration.mjs';
const registration = await import(registrationPath).catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || error.url !== new URL(registrationPath, import.meta.url).href) throw error;
  return {};
});
const url = 'http://127.0.0.1:51790/mcp';
const token = '<t>';
const authorization = 'Bearer <t>';
const windows = process.platform === 'win32';
const posixModes = {skip: windows && 'mode bits do not limit access on win32; the win32 DACL cases below cover this'};

function register(input) {
  assert.equal(typeof registration.registerPlatform, 'function');
  return registration.registerPlatform(input);
}

function unregister(input) {
  assert.equal(typeof registration.unregisterPlatform, 'function');
  return registration.unregisterPlatform(input);
}

function fixture(t, platform, reply = () => ({code: 0, stdout: ''})) {
  const userHome = fs.mkdtempSync(path.join(tmpdir(), 'arc-mcp-registration-'));
  t.after(() => removeTree(userHome));
  const home = path.join(userHome, 'platform');
  fs.mkdirSync(home);
  const env = {HOME: userHome, CLAUDE_CONFIG_DIR: home};
  const descriptor = DEFAULT_INSTALLER_REGISTRY.getPlatform(platform);
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({argv: [file, ...args], options});
    return reply(args);
  };
  return {platform, descriptor, home, userHome, url, token, env, run, calls,
    file: path.join(home, {claude: '.claude.json', codex: 'config.toml', gemini: 'settings.json', grok: 'config.toml'}[platform])};
}

const claudeVersion = ['claude', '--version'];
const claudeGet = ['claude', 'mcp', 'get', 'arc'];
const claudeAdd = ['claude', 'mcp', 'add-json', '--scope', 'user', 'arc', '-'];
const claudeRemove = ['claude', 'mcp', 'remove', '--scope', 'user', 'arc'];
const absentClaudeServer = {code: 1, stderr: 'No MCP server found with name: arc\n'};
const absentClaudeServerWithConfiguredList = {
  code: 1,
  stdout: '',
  stderr: 'No MCP server named "arc". Configured servers: other\n',
};
const argvs = ({calls}) => calls.map(call => call.argv);

test('Claude registration sends the token through stdin and keeps it out of all argv', async t => {
  const input = fixture(t, 'claude', ([first, command]) => {
    if (first === '--version') return {code: 0, stdout: '1.0.27 (Claude Code)\n'};
    return command === 'get' ? absentClaudeServer : {code: 0};
  });
  assert.equal((await register(input)).state, 'registered');
  assert.ok(argvs(input).flat().every(argument => !argument.includes(token)));
  assert.deepEqual(argvs(input), [claudeVersion, claudeGet, claudeAdd]);
  for (const {options} of input.calls.slice(0, -1)) assert.deepEqual(options, {env: input.env});
  const {options} = input.calls.at(-1);
  assert.deepEqual(options.env, input.env);
  assert.deepEqual(JSON.parse(options.input), {type: 'http', url, headers: {Authorization: authorization}});
  assert.equal(input.descriptor.mcp.configFile(input), input.file);
  assert.equal(input.descriptor.mcp.configFile({...input, env: {}}), path.join(input.userHome, '.claude.json'));
  assert.equal(fs.existsSync(input.file), false);
});

test('Claude 2.1.346 adds arc when the lookup reports it absent', async t => {
  const input = fixture(t, 'claude', ([first, command]) => {
    if (first === '--version') return {code: 0, stdout: '2.1.346 (Claude Code)\n'};
    return command === 'get' ? absentClaudeServerWithConfiguredList : {code: 0};
  });
  assert.equal((await register(input)).state, 'registered');
  assert.deepEqual(argvs(input), [claudeVersion, claudeGet, claudeAdd]);
});

for (const [exitCode, state] of [[0, 'registered'], [2, 'failed']]) {
  test(`Claude retries a rejected stdin registration once and reports ${state}`, async t => {
    const input = fixture(t, 'claude', ([first, command]) => {
      if (first === '--version') return {code: 0, stdout: '1.0.27 (Claude Code)\n'};
      if (command === 'get') return absentClaudeServer;
      if (command === 'add-json') return {code: 1, stderr: 'Invalid JSON'};
      return {code: exitCode, stderr: `example CLI output with ${authorization}`};
    });
    const result = await register(input);
    assert.deepEqual(argvs(input), [claudeVersion, claudeGet, claudeAdd, [
      'claude', 'mcp', 'add', '--scope', 'user', '--transport', 'http', 'arc', url, '--header', 'Authorization: Bearer <t>',
    ]]);
    assert.deepEqual(input.calls.at(-1).options, {env: input.env});
    assert.equal(result.state, state);
    assert.equal(result.reason, exitCode === 0 ? undefined : 'add_failed');
    assert.ok(!JSON.stringify(result).includes(token));
  });
}

test('Claude 2.1.346 skips removal when the lookup reports arc absent', async t => {
  const input = fixture(t, 'claude', () => absentClaudeServerWithConfiguredList);
  assert.equal((await unregister({...input, previous: {state: 'registered'}})).state, 'not_registered');
  assert.deepEqual(argvs(input), [claudeGet]);
});

test('codex render new table without an experimental flag', () => {
  assert.equal(typeof globalConfig.renderCodexMcpServer, 'function');
  const {content, owned} = globalConfig.renderCodexMcpServer(Buffer.from('model = "keep"\r\n'), {url, token});
  const config = parseToml(content);
  assert.equal(owned, true);
  assert.equal(config.model, 'keep');
  assert.equal(config.mcp_servers.arc.url, url);
  assert.equal(config.mcp_servers.arc.http_headers.Authorization, authorization);
  assert.equal(Object.hasOwn(config, 'experimental_use_rmcp_client'), false);
  assert.match(content.toString(), /\[mcp_servers\.arc\]\r\n/);
});

test('gemini render preserves other keys and attempts registration with no minimum', async t => {
  const input = fixture(t, 'gemini');
  const original = {theme: 'Dark', mcpServers: {other: {command: 'keep'}}};
  fs.writeFileSync(input.file, JSON.stringify(original));
  assert.equal((await register(input)).state, 'registered');
  assert.equal(input.descriptor.mcp.minVersion, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(input.file)), {
    ...original, mcpServers: {...original.mcpServers, arc: {httpUrl: url, headers: {Authorization: authorization}}},
  });
});

for (const [platform, source, mode, expectedMode] of [
  ['codex', 'model = "keep"\n', 0o640, 0o600],
  ['gemini', '{}\n', 0o604, 0o600],
  ['grok', 'model = "keep"\n', 0o644, 0o600],
  ['codex', 'model = "keep"\n', 0o600, 0o600],
  ['gemini', '{}\n', 0o404, 0o400],
]) {
  test(`${platform} registration writes the token with mode ${expectedMode.toString(8)} from ${mode.toString(8)}`, posixModes, async t => {
    const input = fixture(t, platform);
    if (platform === 'grok') {
      input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, supported: true}};
    }
    fs.writeFileSync(input.file, source);
    fs.chmodSync(input.file, mode);
    assert.equal((await register(input)).state, 'registered');
    assert.ok(fs.readFileSync(input.file, 'utf8').includes(authorization));
    assert.equal(fs.statSync(input.file).mode & 0o777, expectedMode);
  });
}

for (const [platform, config] of [
  ['codex', address => `[mcp_servers.arc]\nurl = "${address}"\nhttp_headers = { Authorization = "${authorization}" }\n`],
  ['gemini', address => JSON.stringify({mcpServers: {arc: {httpUrl: address, headers: {Authorization: authorization}}}})],
  ['grok', address => `[mcp_servers.arc]\nurl = "${address}"\nheaders = { Authorization = "${authorization}" }\n`],
]) {
  test(`${platform} narrows permissions without rewriting an unchanged ARC entry`, posixModes, async t => {
    const input = fixture(t, platform);
    if (platform === 'grok') {
      input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, supported: true}};
    }

    const source = Buffer.from(config(url));
    fs.writeFileSync(input.file, source);
    fs.chmodSync(input.file, 0o644);
    const before = fs.statSync(input.file);

    const result = await register(input);
    const after = fs.statSync(input.file);
    assert.equal(result.state, 'registered');
    assert.equal(after.mode & 0o777, 0o600);
    assert.equal(result.narrowedMode, 0o600);
    assert.equal(after.ino, before.ino);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.deepEqual(fs.readFileSync(input.file), source);
  });

  test(`${platform} leaves the permissions of a user entry unchanged`, posixModes, async t => {
    const input = fixture(t, platform);
    if (platform === 'grok') {
      input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, supported: true}};
    }
    const source = Buffer.from(config('https://example.com/mcp'));
    fs.writeFileSync(input.file, source);
    fs.chmodSync(input.file, 0o644);

    assert.equal((await register(input)).state, 'user_entry');
    assert.equal(fs.statSync(input.file).mode & 0o777, 0o644);
    assert.deepEqual(fs.readFileSync(input.file), source);
  });
}

for (const [platform, header, source] of [
  ['codex', 'http_headers', `[mcp_servers.arc]
url = "${url}"
enabled = false
startup_timeout_sec = 45
http_headers = { Authorization = "Bearer old", "X-Team" = "keep" }
`],
  ['grok', 'headers', `[mcp_servers.arc]
url = "${url}"
enabled = false
startup_timeout_sec = 45

[mcp_servers.arc.headers]
Authorization = "Bearer old"
"X-Team" = "keep"
`],
]) {
  test(`${platform} re-registration updates only managed values in an owned entry`, async t => {
    const input = fixture(t, platform);
    if (platform === 'grok') {
      input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, supported: true}};
    }
    const other = '# keep\n[mcp_servers.other]\ncommand = "keep"\n';
    fs.writeFileSync(input.file, source + '\n' + other);
    const newUrl = 'http://127.0.0.1:51799/mcp';
    const update = {...input, url: newUrl};
    assert.equal((await register(update)).state, 'registered');
    const updated = fs.readFileSync(input.file);
    const servers = parseToml(updated).mcp_servers;
    assert.deepEqual({...servers.arc, [header]: {...servers.arc[header]}}, {
      url: newUrl, enabled: false, startup_timeout_sec: 45n,
      [header]: {Authorization: authorization, 'X-Team': 'keep'},
    });
    assert.ok(updated.includes(other));
    assert.equal((await register(update)).state, 'registered');
    assert.deepEqual(fs.readFileSync(input.file), updated);
    assert.equal((await unregister(input)).state, 'not_registered');
    assert.deepEqual(parseToml(fs.readFileSync(input.file)), parseToml(other));
  });
}

test('Gemini re-registration updates only managed values in an owned entry', async t => {
  const input = fixture(t, 'gemini');
  const other = {theme: 'Dark', mcpServers: {other: {command: 'keep'}}};
  fs.writeFileSync(input.file, JSON.stringify({
    ...other,
    mcpServers: {...other.mcpServers, arc: {
      httpUrl: url, trust: true, includeTools: ['arc_observe'],
      headers: {Authorization: 'Bearer old', 'X-Team': 'keep'},
    }},
  }));
  const newUrl = 'http://127.0.0.1:51799/mcp';
  const update = {...input, url: newUrl};
  assert.equal((await register(update)).state, 'registered');
  const updated = fs.readFileSync(input.file);
  assert.deepEqual(JSON.parse(updated), {
    ...other,
    mcpServers: {...other.mcpServers, arc: {
      httpUrl: newUrl, trust: true, includeTools: ['arc_observe'],
      headers: {Authorization: authorization, 'X-Team': 'keep'},
    }},
  });
  assert.equal((await register(update)).state, 'registered');
  assert.deepEqual(fs.readFileSync(input.file), updated);
  assert.equal((await unregister(input)).state, 'not_registered');
  assert.deepEqual(JSON.parse(fs.readFileSync(input.file)), other);
});

for (const [platform, header] of [['codex', 'http_headers'], ['grok', 'headers'], ['gemini', 'headers']]) {
  test(`${platform} removes case variants when the managed Authorization is already current`, async t => {
    const input = fixture(t, platform);
    if (platform === 'grok') {
      input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, supported: true}};
    }
    const source = platform === 'gemini'
      ? JSON.stringify({mcpServers: {arc: {httpUrl: url, headers: {
        Authorization: authorization, authorization: 'old', AUTHORIZATION: 'older', 'X-Team': 'keep',
      }}}})
      : `[mcp_servers.arc]\nurl = "${url}"\n${header} = { Authorization = "${authorization}", authorization = "old", AUTHORIZATION = "older", "X-Team" = "keep" }\n`;
    fs.writeFileSync(input.file, source);

    assert.equal((await register(input)).state, 'registered');
    const updated = fs.readFileSync(input.file);
    const arc = platform === 'gemini' ? JSON.parse(updated).mcpServers.arc : parseToml(updated).mcp_servers.arc;
    assert.deepEqual({...arc[header]}, {Authorization: authorization, 'X-Team': 'keep'});
    assert.equal((await register(input)).state, 'registered');
    assert.deepEqual(fs.readFileSync(input.file), updated);
  });
}

test('file registration uses the descriptor format and TOML header key independently of platform ID', async t => {
  const gemini = {...fixture(t, 'gemini'), platform: 'fixture'};
  assert.equal((await register(gemini)).state, 'registered');
  assert.deepEqual(JSON.parse(fs.readFileSync(gemini.file)).mcpServers.arc, {
    httpUrl: url, headers: {Authorization: authorization},
  });
  assert.equal((await unregister(gemini)).state, 'not_registered');
  assert.deepEqual(JSON.parse(fs.readFileSync(gemini.file)).mcpServers, {});

  const grok = {...fixture(t, 'grok'), platform: 'fixture'};
  grok.descriptor = {...grok.descriptor, mcp: {...grok.descriptor.mcp, supported: true}};
  assert.equal((await register(grok)).state, 'registered');
  const arc = parseToml(fs.readFileSync(grok.file)).mcp_servers.arc;
  assert.equal(arc.url, url);
  assert.equal(arc.headers.Authorization, authorization);
  assert.equal(Object.hasOwn(arc, 'http_headers'), false);
});

test('ownership regex accepts exactly the ARC HTTP endpoints', () => {
  assert.equal(typeof registration.isArcUrl, 'function');
  for (let port = 51790; port <= 51799; port++) assert.equal(registration.isArcUrl(`http://127.0.0.1:${port}/mcp`), true);
  for (const candidate of [
    'http://127.0.0.1:51800/mcp', 'http://localhost:51790/mcp',
    'https://127.0.0.1:51790/mcp', `${url}/`, `${url}\n`, null,
  ]) assert.equal(registration.isArcUrl(candidate), false);
});

test('foreign arc entries are preserved byte for byte on registration and removal', async t => {
  for (const [platform, source] of [
    ['codex', '[mcp_servers.arc]\nurl = "http://example/mcp" # keep\n'],
    ['codex', '[mcp_servers]\narc = { url = "http://example/mcp" } # keep\n'],
    ['codex', 'mcp_servers = { arc = { url = "http://example/mcp" } }\n'],
    ['gemini', '{"mcpServers":{"arc":{"httpUrl":"http://example/mcp"}}}\n'],
  ]) {
    const input = fixture(t, platform);
    fs.writeFileSync(input.file, source);
    assert.equal((await register(input)).state, 'user_entry');
    assert.equal((await unregister({...input, previous: {state: 'registered'}})).state, 'user_entry');
    assert.deepEqual(fs.readFileSync(input.file), Buffer.from(source));
  }
});

test('unparsable Gemini settings remain untouched', async t => {
  const input = fixture(t, 'gemini');
  const source = Buffer.from('{"mcpServers":{');
  fs.writeFileSync(input.file, source);
  for (const operation of [register, unregister]) {
    const result = await operation(input);
    assert.equal(result.state, 'failed');
    assert.equal(result.reason, 'verify_failed');
    assert.deepEqual(fs.readFileSync(input.file), source);
  }
});

for (const {platform, layout, prefix, arc, header} of [
  {
    platform: 'codex',
    layout: 'root dotted keys',
    prefix: `description = """
mcp_servers.arc.enabled = true
"""
mcp_servers.arc_other.command = "keep"
`,
    arc: 'mcp_servers.arc',
    header: 'http_headers',
  },
  {
    platform: 'grok',
    layout: 'dotted keys under mcp_servers',
    prefix: '[ "mcp_servers" ]\narc_other.command = "keep"\n',
    arc: "'arc'",
    header: 'headers',
  },
]) {
  for (const operation of [register, unregister]) {
    test(`${platform} ${operation.name} handles ${layout}`, async t => {
      const input = fixture(t, platform);
      if (platform === 'grok') {
        input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, supported: true}};
      }
      const suffix = '[unrelated]\narc.url = "keep"\n';
      const source = prefix + `${arc} . "url" = "${url}"
${arc}.enabled = false
${arc}.${header}.Authorization = "Bearer old"
${arc}.${header}."X-Team" = "keep"
${arc}.enabled_tools = [
  "arc_observe",
  "arc_wait",
]
` + suffix;
      const newUrl = 'http://127.0.0.1:51799/mcp';
      fs.writeFileSync(input.file, source);
      const result = await operation({...input, url: newUrl});
      const updated = fs.readFileSync(input.file, 'utf8');
      if (operation === register) {
        assert.equal(result.state, 'registered', result.reason);
        const expected = parseToml(prefix + suffix + `[mcp_servers.arc]
url = "${newUrl}"
enabled = false
enabled_tools = ["arc_observe", "arc_wait"]
${header} = { Authorization = "${authorization}", "X-Team" = "keep" }
`);
        assert.deepEqual(parseToml(updated), expected);
        assert.ok(updated.startsWith(prefix + suffix));
        assert.match(updated, /^\[mcp_servers\.arc\]$/m);
      } else {
        assert.equal(result.state, 'not_registered', result.reason);
        assert.equal(updated, prefix + suffix);
      }
    });
  }
}

for (const operation of [register, unregister]) {
  test(`Codex ${operation.name} rejects an owned entry in a root inline table`, async t => {
    const input = fixture(t, 'codex');
    const source = Buffer.from(`"mcp_servers" = { arc = { url = "${url}", enabled = false, http_headers = { Authorization = "${authorization}" } }, other = { command = "keep" } }\n`);
    fs.writeFileSync(input.file, source);
    const result = await operation(input);
    assert.equal(result.state, 'failed');
    assert.equal(result.reason, 'unsupported_layout');
    assert.deepEqual(fs.readFileSync(input.file), source);
  });
}

test('Codex registration cannot add an entry to a root inline table', async t => {
  const input = fixture(t, 'codex');
  const source = Buffer.from('mcp_servers = { other = { command = "keep" } }\n');
  fs.writeFileSync(input.file, source);
  const result = await register(input);
  assert.equal(result.state, 'failed');
  assert.equal(result.reason, 'unsupported_layout');
  assert.deepEqual(fs.readFileSync(input.file), source);
});

test('minimum version refuses old clients and allows a failed version lookup', async t => {
  const old = fixture(t, 'claude', () => ({code: 0, stdout: '1.0.26 (Claude Code)'}));
  const result = await register(old);
  assert.equal(result.state, 'unsupported');
  assert.equal(result.reason, 'client_version_unsupported');
  assert.deepEqual(argvs(old), [claudeVersion]);
  const unknown = fixture(t, 'claude', ([first, command]) => {
    if (first === '--version') throw Object.assign(new Error('missing'), {code: 'ENOENT'});
    return command === 'get' ? absentClaudeServer : {code: 0};
  });
  assert.equal((await register(unknown)).state, 'registered');
  assert.deepEqual(argvs(unknown), [claudeVersion, claudeGet, claudeAdd]);
});

test('Claude registration reports client_not_found when Windows command resolution fails', async t => {
  const input = fixture(t, 'claude');
  input.run = (file, args, options) => runCommand(file, args, {
    ...options, platform: 'win32',
    exec: () => assert.fail('An unresolved command must prevent execution'),
  });
  const result = await register(input);
  assert.equal(result.state, 'failed');
  assert.equal(result.reason, 'client_not_found');
});

test('Grok unsupported skips config path resolution, filesystem and commands', async t => {
  const input = fixture(t, 'grok');
  assert.equal(input.descriptor.mcp?.supported, false);
  assert.equal(input.descriptor.mcp.minVersion, null);
  assert.equal(input.descriptor.mcp.configFile(input), input.file);
  const source = Buffer.from('[mcp_servers.arc]\nurl = ' + JSON.stringify(url));
  fs.writeFileSync(input.file, source);
  let accesses = 0;
  input.descriptor = {...input.descriptor, mcp: {...input.descriptor.mcp, configFile: () => {accesses++;}}};
  input.fs = new Proxy({}, {get() { accesses++; }});
  for (const operation of [register, unregister]) {
    assert.deepEqual(await operation(input), {state: 'unsupported', reason: 'child_isolation_unverified'});
  }
  assert.deepEqual(input.calls, []);
  assert.equal(accesses, 0);
  assert.deepEqual(fs.readFileSync(input.file), source);
});

test('unregister removes owned file entries and keeps other settings', async t => {
  for (const platform of ['codex', 'gemini']) {
    const input = fixture(t, platform);
    const source = platform === 'codex'
      ? '# keep\nmodel = "custom"\n\n[mcp_servers.other]\ncommand = "keep"\n'
      : '{"mcpServers":{"other":{"command":"keep"}},"theme":"Dark"}\n';
    const parse = platform === 'codex' ? parseToml : JSON.parse;
    assert.equal((await unregister(input)).state, 'not_registered');
    assert.equal(fs.existsSync(input.file), false);
    fs.writeFileSync(input.file, source);
    assert.equal((await register(input)).state, 'registered');
    assert.equal((await register({...input, url: 'http://127.0.0.1:51799/mcp'})).state, 'registered');
    assert.equal((await unregister(input)).state, 'not_registered');
    assert.deepEqual(parse(fs.readFileSync(input.file)), parse(source));
  }
});

test('Claude ownership requires both the URL and a previous registered state', async t => {
  for (const [serverUrl, previous, owned] of [
    [url, {state: 'registered'}, true], [url, undefined, false],
    ['https://example/mcp', {state: 'registered'}, false],
  ]) {
    const input = fixture(t, 'claude', ([first, command]) => {
      if (first === '--version') return {code: 0, stdout: '2.1.0 (Claude Code)'};
      return command === 'get' ? {code: 0, stdout: `arc:\n  Scope: User config\n  Type: http\n  URL: ${serverUrl}\n`} : {code: 0};
    });
    assert.equal((await register({...input, previous})).state, owned ? 'registered' : 'user_entry');
    assert.deepEqual(argvs(input), [claudeVersion, claudeGet, ...(owned ? [claudeRemove, claudeAdd] : [])]);
    input.calls.length = 0;
    assert.equal((await unregister({...input, previous})).state, owned ? 'not_registered' : 'user_entry');
    assert.deepEqual(argvs(input), [claudeGet, ...(owned ? [claudeRemove] : [])]);
  }
});

test('unexpected Claude lookup failures never trigger a mutation', async t => {
  for (const stderr of [
    'Could not read config',
    'No MCP server found with name: arc2\n',
    'No MCP server named "arc2". Configured servers: arc\n',
  ]) {
    const input = fixture(t, 'claude', ([first]) => first === '--version'
      ? {code: 0, stdout: '2.1.346 (Claude Code)'}
      : {code: 1, stdout: '', stderr});
    const registered = await register(input);
    assert.equal(registered.state, 'failed', stderr);
    assert.equal(registered.reason, 'lookup_failed', stderr);
    assert.deepEqual(argvs(input), [claudeVersion, claudeGet]);

    input.calls.length = 0;
    const unregistered = await unregister({...input, previous: {state: 'registered'}});
    assert.equal(unregistered.state, 'failed', stderr);
    assert.equal(unregistered.reason, 'lookup_failed', stderr);
    assert.deepEqual(argvs(input), [claudeGet]);
  }
});

test('installer MCP descriptors expose frozen metadata and expected paths', t => {
  for (const [platform, method, minVersion] of [
    ['claude', 'cli', '1.0.27'], ['codex', 'file', '0.46.0'],
    ['gemini', 'file', null], ['grok', 'file', null],
  ]) {
    const input = fixture(t, platform);
    const {mcp} = input.descriptor;
    assert.ok(mcp);
    assert.equal(Object.isFrozen(mcp), true);
    assert.equal(mcp.method, method);
    assert.equal(mcp.minVersion, minVersion);
    assert.equal(mcp.supported, platform !== 'grok');
    assert.equal(mcp.unsupportedReason, platform === 'grok' ? 'child_isolation_unverified' : null);
    assert.deepEqual(mcp.versionCommand, [platform, '--version']);
    assert.equal(mcp.configFile(input), input.file);
  }
});

// Stands in for the win32 DACL on any host: privacy follows the file object, not its name.
function fakePrivacy({onOpen} = {}) {
  const restricted = new Set();
  const identity = stat => stat.dev + ':' + stat.ino;
  const created = [];
  return {
    created,
    has: filename => restricted.has(identity(fs.statSync(filename))),
    open(filename, {create = false} = {}) {
      onOpen?.(filename, create);
      const fd = fs.openSync(filename, create ? 'wx' : 'r');
      const id = identity(fs.fstatSync(fd));
      if (create) {
        restricted.add(id);
        created.push(fs.fstatSync(fd).size);
      }
      return {fd, isPrivate: () => restricted.has(id), restrict: () => restricted.add(id), close: () => fs.closeSync(fd)};
    },
  };
}

function win32Fixture(t, platform, privacy = fakePrivacy()) {
  return {...fixture(t, platform), hostPlatform: 'win32', privacy};
}

const arcEntry = {
  codex: `[mcp_servers.arc]\nurl = "${url}"\nhttp_headers = { Authorization = "${authorization}" }\n`,
  gemini: JSON.stringify({mcpServers: {arc: {httpUrl: url, headers: {Authorization: authorization}}}}),
};

for (const platform of ['codex', 'gemini']) {
  test(`win32 ${platform} narrows an exposed unchanged entry exactly once`, async t => {
    const input = win32Fixture(t, platform);
    fs.writeFileSync(input.file, arcEntry[platform]);
    const before = fs.statSync(input.file);
    const first = await register(input);
    assert.equal(first.state, 'registered');
    assert.equal(first.narrowedMode, 0o600);
    assert.equal(input.privacy.has(input.file), true);
    assert.equal(fs.statSync(input.file).ino, before.ino);
    assert.equal(fs.readFileSync(input.file, 'utf8'), arcEntry[platform]);
    const second = await register(input);
    assert.equal(second.state, 'registered');
    assert.equal(Object.hasOwn(second, 'narrowedMode'), false);
  });
}

test('win32 rewrites an exposed file through a temporary file that is private before it has content', async t => {
  const input = win32Fixture(t, 'codex');
  fs.writeFileSync(input.file, 'model = "keep"\n');
  const first = await register(input);
  assert.equal(first.state, 'registered');
  assert.equal(first.narrowedMode, 0o600);
  assert.deepEqual(input.privacy.created, [0]);
  assert.equal(input.privacy.has(input.file), true);
  assert.ok(fs.readFileSync(input.file, 'utf8').includes(authorization));
  assert.equal(Object.hasOwn(await register(input), 'narrowedMode'), false);
});

test('win32 new and already private files stay private without a narrowing report', async t => {
  const input = win32Fixture(t, 'codex');
  const added = await register(input);
  assert.equal(added.state, 'registered');
  assert.equal(Object.hasOwn(added, 'narrowedMode'), false);
  assert.equal(input.privacy.has(input.file), true);
  assert.equal((await unregister(input)).state, 'not_registered');
  assert.equal(input.privacy.has(input.file), true);
  assert.deepEqual(input.privacy.created, [0, 0]);
});

test('win32 leaves a user entry and a linked configuration untouched', async t => {
  const input = win32Fixture(t, 'codex');
  const source = '[mcp_servers.arc]\nurl = "https://example.com/mcp"\n';
  fs.writeFileSync(input.file, source);
  assert.equal((await register(input)).state, 'user_entry');
  assert.equal(input.privacy.has(input.file), false);

  const linked = win32Fixture(t, 'codex');
  const target = path.join(linked.userHome, 'target.toml');
  fs.writeFileSync(target, 'model = "keep"\n');
  fs.symlinkSync(target, linked.file);
  const result = await register(linked);
  assert.equal(result.state, 'failed');
  assert.equal(result.reason, 'read_failed');
  assert.equal(fs.readFileSync(target, 'utf8'), 'model = "keep"\n');
});

test('win32 narrowing does not restrict a configuration that changed after it was read', async t => {
  let opens = 0;
  const privacy = fakePrivacy({onOpen: filename => {
    if (++opens === 2) fs.writeFileSync(filename, 'model = "changed"\n' + arcEntry.codex);
  }});
  const input = win32Fixture(t, 'codex', privacy);
  fs.writeFileSync(input.file, arcEntry.codex);
  const result = await register(input);
  assert.equal(result.state, 'failed');
  assert.equal(result.reason, 'config_changed');
  assert.equal(privacy.has(input.file), false);
});

const resolutionError = reasonCode => Object.assign(new Error('claude: ' + reasonCode), {reasonCode},
  reasonCode === 'cli_not_found' ? {code: 'ENOENT'} : {});
const owned = {code: 0, stdout: `arc:\n  URL: ${url}\n`};

for (const [reasonCode, reason] of [
  ['cli_not_found', 'client_not_found'],
  ['cli_unsupported_launcher', 'client_unsupported_launcher'],
  ['command_line_too_long', 'command_line_too_long'],
]) {
  for (const [step, replies] of [
    ['get', {}],
    ['remove', {get: owned}],
    ['add-json', {get: absentClaudeServer}],
    ['add', {get: absentClaudeServer, 'add-json': {code: 1, stderr: 'Invalid JSON'}}],
  ]) {
    test(`Claude ${step} reports ${reason} when the command cannot be resolved`, async t => {
      const input = fixture(t, 'claude', ([first, command]) => {
        if (first === '--version') return {code: 0, stdout: '2.1.0 (Claude Code)'};
        if (command === step) throw resolutionError(reasonCode);
        return replies[command];
      });
      const result = await register({...input, previous: {state: 'registered'}});
      assert.equal(result.state, 'failed');
      assert.equal(result.reason, reason);
      assert.equal(input.calls.at(-1).argv[2], step);
      assert.ok(!JSON.stringify(result).includes(token));
    });
  }
}

function isPrivatePath(target) {
  const root = openRoot(path.dirname(target));
  try {
    const handle = root.openFile(path.basename(target));
    try { return isPrivate(handle); } finally { handle.close(); }
  } finally { root.close(); }
}

test('real win32 DACL: exposed files are narrowed once and ARC writes stay private', {
  skip: !windows && 'the DACL exists only on win32',
}, async t => {
  const exposed = fixture(t, 'codex');
  fs.writeFileSync(exposed.file, arcEntry.codex);
  assert.equal(isPrivatePath(exposed.file), false);
  assert.equal((await register(exposed)).narrowedMode, 0o600);
  assert.equal(isPrivatePath(exposed.file), true);
  assert.equal(Object.hasOwn(await register(exposed), 'narrowedMode'), false);

  const added = fixture(t, 'gemini');
  assert.equal(Object.hasOwn(await register(added), 'narrowedMode'), false);
  assert.equal(isPrivatePath(added.file), true);
  assert.equal((await unregister(added)).state, 'not_registered');
  assert.equal(isPrivatePath(added.file), true);
});
