import assert from 'node:assert/strict';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {registerPairServer, unregisterPairServer} from '../../lib/installer/mcp-registration.mjs';
import {removeCodexPairServer, renderCodexPairServer} from '../../lib/installer/global-config.mjs';
import {addClaudeAllowRules, removeClaudeAllowRules} from '../../lib/installer/runtime-config.mjs';
import {parseToml} from '../../lib/models/config.mjs';
import {DEFAULT_INSTALLER_REGISTRY} from '../../lib/platforms/index.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const nodePath = '/opt/node bin/node';
const pairEntry = '/home/사용자 이름/.arc/mcp/server/lib/mcp/pair-server.mjs';
const absent = {code: 1, stdout: '', stderr: 'No MCP server named "arc-pair". Configured servers: arc\n'};
const claudeStdio = (command, args) => ({code: 0, stdout: `arc-pair:\n  Scope: User config (available in all your projects)\n  Status: ✔ Connected\n  Type: stdio\n  Command: ${command}\n  Args: ${args}\n\nTo remove this server, run: claude mcp remove arc-pair -s user\n`});

function fixture(t, platform, reply = () => ({code: 0, stdout: ''}), over = {}) {
  const userHome = fs.mkdtempSync(path.join(tmpdir(), 'arc-pair-registration-'));
  t.after(() => removeTree(userHome));
  const home = path.join(userHome, 'platform');
  fs.mkdirSync(home);
  const calls = [];
  const run = async (file, args, options) => { calls.push({argv: [file, ...args], input: options.input}); return reply(args); };
  return {platform, descriptor: DEFAULT_INSTALLER_REGISTRY.getPlatform(platform), home, userHome, env: {HOME: userHome, CLAUDE_CONFIG_DIR: home},
    run, calls, nodePath, pairEntry, hostPlatform: 'darwin', file: path.join(home, 'config.toml'), ...over};
}

test('Claude registers a stdio entry in user scope', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  assert.equal((await registerPairServer(input)).state, 'registered');
  assert.deepEqual(input.calls.map(call => call.argv), [['claude', 'mcp', 'get', 'arc-pair'], ['claude', 'mcp', 'add-json', '--scope', 'user', 'arc-pair', '-']]);
  assert.deepEqual(JSON.parse(input.calls[1].input), {type: 'stdio', command: nodePath, args: [pairEntry]});
});

test('registration never asks for or compares the client version', async t => {
  for (const platform of ['claude', 'codex']) {
    const input = fixture(t, platform, args => args.includes('--version') ? {code: 0, stdout: '0.0.1\n'} : args[1] === 'get' ? absent : {code: 0});
    assert.equal((await registerPairServer(input)).state, 'registered');
    assert.ok(input.calls.every(({argv}) => !argv.includes('--version')));
    assert.deepEqual(Object.keys(input.descriptor.mcp.pair).sort(), ['name', 'supported']);
  }
});

test('Claude keeps its current entry, updates a moved node and preserves a user entry', async t => {
  const reply = result => ([, command]) => command === 'get' ? result : {code: 0};
  const names = input => input.calls.map(({argv}) => argv[2]);
  const same = fixture(t, 'claude', reply(claudeStdio(nodePath, pairEntry)));
  assert.equal((await registerPairServer(same)).state, 'registered');
  assert.deepEqual(names(same), ['get']);
  const moved = fixture(t, 'claude', reply(claudeStdio('/old/node', pairEntry)));
  assert.equal((await registerPairServer(moved)).state, 'registered');
  assert.deepEqual(names(moved), ['get', 'remove', 'add-json']);
  for (const args of ['/mine/server.mjs', pairEntry + ' --extra', '']) {
    const user = fixture(t, 'claude', reply(claudeStdio(nodePath, args)));
    assert.equal((await registerPairServer(user)).state, 'user_entry');
    assert.equal((await unregisterPairServer(user)).state, 'user_entry');
    assert.deepEqual(names(user), ['get', 'get']);
  }
});

test('Codex rendering is idempotent and keeps user values', () => {
  const original = Buffer.from('model = "m"\n\n[mcp_servers.arc]\nurl = "http://127.0.0.1:51790/mcp"\n');
  const first = renderCodexPairServer(original, {command: nodePath, args: [pairEntry]});
  const entry = parseToml(first.content).mcp_servers['arc-pair'];
  assert.deepEqual([entry.command, [...entry.args], Number(entry.tool_timeout_sec), entry.default_tools_approval_mode], [nodePath, [pairEntry], 600, 'approve']);
  assert.equal(renderCodexPairServer(first.content, {command: nodePath, args: [pairEntry]}).action, 'unchanged');
  const edited = Buffer.from(first.content.toString().replace('"approve"', '"prompt"') + 'startup_timeout_sec = 20\n');
  const moved = parseToml(renderCodexPairServer(edited, {command: '/new/node', args: [pairEntry]}).content).mcp_servers['arc-pair'];
  assert.deepEqual([moved.command, moved.default_tools_approval_mode, Number(moved.startup_timeout_sec)], ['/new/node', 'prompt', 20]);
  assert.deepEqual(parseToml(removeCodexPairServer(first.content, {args: [pairEntry]}).content), parseToml(original));
});

test('Codex preserves a user arc-pair entry and an inline layout', () => {
  const user = Buffer.from('[mcp_servers.arc-pair]\ncommand = "node"\nargs = ["mine.mjs"]\n');
  for (const result of [renderCodexPairServer(user, {command: nodePath, args: [pairEntry]}), removeCodexPairServer(user, {args: [pairEntry]})]) {
    assert.deepEqual([result.action, result.content], ['user_entry', null]);
  }
  assert.equal(renderCodexPairServer(Buffer.from('mcp_servers = {other = {command = "x"}}\n'), {command: nodePath, args: [pairEntry]}).action, 'unsupported_layout');
});

const RULES = ['mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait'];
const json = value => Buffer.from(JSON.stringify(value));

test('Claude allow rules touch only the two tools and respect user rules', () => {
  const before = {model: 'm', permissions: {defaultMode: 'default', allow: ['Bash(ls)'], deny: ['Read(./x)']}};
  const first = addClaudeAllowRules(json(before), RULES);
  assert.deepEqual(first.added, RULES);
  assert.deepEqual(JSON.parse(first.content), {...before, permissions: {...before.permissions, allow: ['Bash(ls)', ...RULES]}});
  assert.deepEqual([addClaudeAllowRules(first.content, RULES).action, addClaudeAllowRules(first.content, RULES).added], ['unchanged', []]);
  assert.deepEqual(JSON.parse(removeClaudeAllowRules(first.content, RULES).content), before);
  assert.deepEqual(JSON.parse(addClaudeAllowRules(null, RULES).content), {permissions: {allow: RULES}});
  for (const list of ['deny', 'ask']) assert.deepEqual(addClaudeAllowRules(json({permissions: {[list]: [RULES[0]]}}), RULES).added, [RULES[1]]);
  for (const bad of [Buffer.from('{'), json([]), json({permissions: []}), json({permissions: {allow: 'x'}})]) {
    assert.deepEqual([addClaudeAllowRules(bad, RULES).action, addClaudeAllowRules(bad, RULES).content], ['verify_failed', null]);
  }
});

test('Claude registration adds the rules once and removal deletes only its own', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? claudeStdio(nodePath, pairEntry) : {code: 0});
  const settings = path.join(input.home, 'settings.json'), allow = () => JSON.parse(fs.readFileSync(settings, 'utf8')).permissions.allow;
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: [RULES[0]]}}));
  const first = await registerPairServer(input);
  assert.deepEqual([first.state, first.permissions], ['registered', {state: 'added', added: [RULES[1]]}]);
  assert.deepEqual(allow(), RULES);
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: [RULES[0]]}}));
  assert.deepEqual((await registerPairServer({...input, previous: first})).permissions, {state: 'kept', added: [RULES[1]]});
  assert.deepEqual(allow(), [RULES[0]]);
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: RULES}}));
  await unregisterPairServer({...input, previous: first});
  assert.deepEqual(allow(), [RULES[0]]);
});

test('unreadable Claude settings and a refused session registration are reported', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  fs.writeFileSync(path.join(input.home, 'settings.json'), '{');
  const result = await registerPairServer(input);
  assert.deepEqual([result.state, result.permissions], ['registered', {state: 'failed', added: []}]);
  assert.equal(fs.readFileSync(path.join(input.home, 'settings.json'), 'utf8'), '{');
  const refused = {code: 1, stdout: '', stderr: 'Reading the JSON from stdin is refused inside a Claude Code session, because its permission prompt would not show the server. Run the command outside the session.'};
  const inside = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : refused), held = await registerPairServer(inside);
  assert.deepEqual([held.state, held.reason, held.permissions], ['failed', 'inside_client_session', undefined]);
  assert.equal(fs.existsSync(path.join(inside.home, 'settings.json')), false);
});

test('Windows, Gemini and Grok stay unsupported without a call', async t => {
  for (const [platform, hostPlatform] of [['claude', 'win32'], ['codex', 'win32'], ['gemini', 'darwin'], ['grok', 'darwin']]) {
    const input = fixture(t, platform, undefined, {hostPlatform});
    assert.equal((await registerPairServer(input)).state, 'unsupported');
    assert.deepEqual(input.calls, []);
  }
});

test('Claude rules covered by a wider deny or ask rule are not added', () => {
  for (const rule of ['mcp__arc-pair', 'mcp__arc-pair__*', 'mcp__*']) {
    assert.deepEqual(addClaudeAllowRules(json({permissions: {deny: [rule]}}), RULES).added, []);
  }
  assert.deepEqual(addClaudeAllowRules(json({permissions: {ask: ['mcp__arc', 'Bash(ls)']}}), RULES).added, RULES);
  const duplicate = Buffer.from('{"permissions": {}, "permissions": {}}');
  assert.deepEqual([addClaudeAllowRules(duplicate, RULES).action, removeClaudeAllowRules(duplicate, RULES).action], ['verify_failed', 'verify_failed']);
});

test('Claude settings keep their mode and a failed registration keeps the recorded rules', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  const settings = path.join(input.home, 'settings.json');
  fs.writeFileSync(settings, '{}');
  fs.chmodSync(settings, 0o644);
  const first = await registerPairServer(input);
  assert.deepEqual(first.permissions, {state: 'added', added: RULES});
  if (process.platform !== 'win32') assert.equal(fs.statSync(settings).mode & 0o777, 0o644);
  const failing = {...input, run: async (file, args) => args[1] === 'get' ? absent : {code: 1, stderr: 'no'}, previous: first};
  const failed = await registerPairServer(failing);
  assert.deepEqual([failed.state, failed.reason, failed.permissions], ['failed', 'add_failed', first.permissions]);
  fs.writeFileSync(settings, '{');
  const held = await unregisterPairServer({...input, previous: first});
  assert.deepEqual([held.state, held.reason, held.permissions], ['failed', 'permissions_failed', {state: 'failed', added: RULES}]);
  fs.writeFileSync(settings, JSON.stringify({permissions: {allow: RULES}}));
  const removed = await unregisterPairServer({...input, previous: held});
  assert.deepEqual([removed.state, removed.permissions], ['not_registered', {state: 'removed', added: RULES}]);
  assert.deepEqual((await registerPairServer({...input, previous: removed})).permissions, {state: 'added', added: RULES});
});

test('Codex registration and removal write only the arc-pair table', async t => {
  const input = fixture(t, 'codex');
  const original = 'model = "m"\n';
  fs.writeFileSync(input.file, original, {mode: 0o600});
  assert.equal((await registerPairServer(input)).state, 'registered');
  const written = fs.readFileSync(input.file, 'utf8');
  assert.equal((await registerPairServer(input)).state, 'registered');
  assert.equal(fs.readFileSync(input.file, 'utf8'), written);
  assert.equal((await unregisterPairServer(input)).state, 'not_registered');
  assert.deepEqual(parseToml(fs.readFileSync(input.file, 'utf8')), parseToml(original));
  assert.deepEqual(input.calls, []);
});

test('Claude puts back only the rules that its removal deleted', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  const settings = path.join(input.home, 'settings.json');
  const write = permissions => fs.writeFileSync(settings, JSON.stringify({permissions}));
  const read = () => fs.readFileSync(settings, 'utf8');
  const first = {state: 'registered', permissions: {state: 'kept', added: RULES}};
  for (const present of [RULES, [RULES[1]], []]) {
    write({allow: ['Bash(ls)', ...present]});
    const removed = await unregisterPairServer({...input, previous: first});
    assert.deepEqual(removed.permissions, {state: 'removed', added: present});
    assert.deepEqual(JSON.parse(read()).permissions.allow, ['Bash(ls)']);
    const bytes = read();
    const again = await unregisterPairServer({...input, previous: removed});
    assert.deepEqual([again.permissions, read()], [removed.permissions, bytes]);
    const back = await registerPairServer({...input, previous: again});
    assert.deepEqual(back.permissions, {state: present.length ? 'added' : 'kept', added: present});
    assert.deepEqual(JSON.parse(read()).permissions.allow, ['Bash(ls)', ...present]);
  }
  const removed = {state: 'not_registered', permissions: {state: 'removed', added: RULES}};
  write({deny: [RULES[0]]});
  assert.deepEqual((await registerPairServer({...input, previous: removed})).permissions, {state: 'added', added: [RULES[1]]});
});

test('Claude keeps the removal record while its settings cannot be written back', async t => {
  const input = fixture(t, 'claude', ([, command]) => command === 'get' ? absent : {code: 0});
  const settings = path.join(input.home, 'settings.json');
  const previous = {state: 'not_registered', permissions: {state: 'removed', added: [RULES[1]]}};
  fs.writeFileSync(settings, '{');
  const held = await registerPairServer({...input, previous});
  assert.deepEqual([held.state, held.permissions], ['registered', previous.permissions]);
  fs.writeFileSync(settings, '{}');
  assert.deepEqual((await registerPairServer({...input, previous: held})).permissions, {state: 'added', added: [RULES[1]]});
  // Rules that were never written are not a choice of the user: the next registration adds them.
  const unwritten = await unregisterPairServer({...input, previous: {state: 'registered', permissions: {state: 'failed', added: []}}});
  assert.deepEqual([unwritten.state, unwritten.permissions], ['not_registered', {state: 'failed', added: []}]);
});

test('Codex registration writes back the approval mode that its removal recorded', async t => {
  const approve = 'default_tools_approval_mode = "approve"\n';
  for (const [line, mode] of [[approve, 'approve'], ['default_tools_approval_mode = "prompt"\n', 'prompt'], ['', null]]) {
    const input = fixture(t, 'codex');
    assert.equal((await registerPairServer(input)).state, 'registered');
    fs.writeFileSync(input.file, fs.readFileSync(input.file, 'utf8').replace(approve, line));
    const removed = await unregisterPairServer(input);
    assert.deepEqual([removed.state, removed.approvalMode], ['not_registered', mode]);
    const again = await unregisterPairServer({...input, previous: removed});
    assert.deepEqual([again.state, again.approvalMode], ['not_registered', mode]);
    fs.appendFileSync(input.file, '[');
    const failed = await registerPairServer({...input, previous: again});
    assert.deepEqual([failed.state, failed.approvalMode], ['failed', mode]);
    fs.writeFileSync(input.file, '');
    const back = await registerPairServer({...input, previous: failed});
    const entry = parseToml(fs.readFileSync(input.file, 'utf8')).mcp_servers['arc-pair'];
    assert.deepEqual([back.state, back.approvalMode, entry.default_tools_approval_mode ?? null], ['registered', undefined, mode]);
  }
});
