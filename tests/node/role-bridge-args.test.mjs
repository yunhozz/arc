import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {openSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRoutingFixture} from './role-fixtures.mjs';
import * as dispatchPolicy from '../../lib/runtime/role-dispatch-policy.mjs';
import {DEFAULT_POLICY} from '../../lib/runtime/role-dispatch-policy.mjs';
import {ROUTING_ROLES} from '../../lib/runtime/role-routing-config.mjs';
import {buildBridgeArgs, parseCompositeProfile, ROLE_BRIDGE_PERMISSIONS, buildClaudeArgs, buildCodexArgs, buildGeminiArgs, buildGrokArgs, argsDigest, bridgeTools, codexConfigHasMcpServer} from '../../lib/runtime/role-bridge-args.mjs';
import {profileName} from '../../lib/runtime/role-dispatch-policy.mjs';
import * as codexArgs from '../../lib/runtime/role-bridge-args.mjs';
import {buildToolContext, resolveForbidden} from '../../lib/runtime/tool-access.mjs';
import {buildBridgeInvocation} from '../../lib/runtime/role-supervisor.mjs';
import {launcherInvocation, loadRuntimeNative} from '../../lib/runtime/host-native.mjs';
import {COMMAND_TOOL_NAME} from '../../lib/runtime/sandbox-command-server.mjs';
import {WINDOWS_COMMAND_LINE_LIMIT, windowsCommandLineLength} from '../../lib/runtime/local-cli.mjs';
import {policyArgs} from '../../scripts/probes/codex-exec-win32.mjs';

import {bridgeArgsCases, readBridgeArgsGolden} from './fixtures/bridge-args-golden.mjs';
const CLAUDE_TOOLS = {
  arc_scouter: ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'], arc_architect: ['Read', 'Grep', 'Glob'], arc_planner: ['Read', 'Grep', 'Glob'],
  arc_implementer: ['Read', 'Grep', 'Glob', 'Bash', 'Write', 'Edit'], arc_tester: ['Read', 'Grep', 'Glob', 'Bash'], arc_reviewer: ['Read', 'Grep', 'Glob']
};
test('platformSandboxHold follows the Windows role matrix and uses the platform label', () => {
  const writers = ['arc_implementer', 'arc_tester'];
  // Every role that relies on a CLI sandbox. The default gates open Codex and Claude; Grok and Gemini have no gate and stay held.
  const sandboxed = {codex: ROUTING_ROLES, grok: ROUTING_ROLES, claude: writers, gemini: writers};
  const code = (platform, role, osRelease, policy) => codexArgs.platformSandboxHold({platform, role, hostOs: 'win32', osRelease, policy})?.reasonCode ?? null;
  assert.equal(typeof codexArgs.platformSandboxHold, 'function');
  for (const [platform, roles] of Object.entries(sandboxed)) {
    const opened = ['codex', 'claude'].includes(platform);
    for (const role of ROUTING_ROLES) {
      const relies = roles.includes(role), label = `${platform} ${role}`;
      assert.equal(code(platform, role, '10.0.26200'), relies && !opened ? 'platform_sandbox_unmeasured' : null, label);
      assert.equal(code(platform, role, '10.0.19045'), relies ? opened ? 'windows_sandbox_unsupported' : 'platform_sandbox_unmeasured' : null, label);
      assert.equal(code(platform, role, '10.0.26200', windowsClosed), relies ? 'platform_sandbox_unmeasured' : null, label);
      for (const hostOs of ['darwin', 'linux']) for (const policy of [undefined, windowsClosed]) {
        assert.equal(codexArgs.platformSandboxHold({platform, role, hostOs, policy}), null, `${label} ${hostOs}`);
      }
    }
  }
  assert.equal(codexArgs.platformSandboxHold({platform: 'codex', role: 'arc_planner', hostOs: 'win32', policy: windowsClosed}).message,
    "Delegating this role to Codex on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.");
});
const SANDBOX = {sandbox: {enabled: true, failIfUnavailable: true}};
const windowsClosed = {...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, GW1: 'unmeasured', GW2: 'unmeasured'}};
const passPolicy = (extra = {}) => ({...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, G1: 'pass', ...extra}, claudeSandboxSettings: SANDBOX});
const claudeProfile = role => ({name: profileName('claude', role), description: 'd', model: 'haiku', effort: 'low', tools: CLAUDE_TOOLS[role], instructions: 'Be careful.\nLine two.'});
const codexProfile = role => ({name: profileName('codex', role), description: 'd', model: 'gpt-6-luna', effort: 'low', tools: null, instructions: 'Codex "quoted" \\ instructions\nline two'});
const flagValue = (args, flag) => args[args.indexOf(flag) + 1];

const reviewCase = {platform: 'claude', role: 'arc_reviewer', worktree: '/linked', gitCommonDir: '/main/.git'};
test('only a Claude Reviewer outside the main checkout gets the review folder', {skip: process.platform === 'win32' && 'POSIX paths'}, () => {
  const {claudeReviewFolder} = codexArgs;
  assert.equal(claudeReviewFolder(reviewCase), '/main/.git/arc/review');
  for (const change of [{worktree: '/main'}, {role: 'arc_scouter'}, {role: 'arc_implementer'}, {platform: 'codex'}, {gitCommonDir: undefined}]) {
    assert.equal(claudeReviewFolder({...reviewCase, ...change}), null, JSON.stringify(change));
  }
  for (const character of '[]{}*?') assert.equal(claudeReviewFolder({...reviewCase, gitCommonDir: `/ma${character}in/.git`}), null, character);
});

test('the review folder is readable and never writable', () => {
  const role = 'arc_reviewer', profile = claudeProfile(role), folder = '/main/.git/arc/review';
  const plain = buildClaudeArgs({role, profile, hostOs: 'darwin'});
  const build = real => buildClaudeArgs({role, profile, hostOs: 'darwin', reviewDir: folder, realpath: () => real});
  const permissions = args => JSON.parse(flagValue(args, '--settings')).permissions;
  const args = build(folder);
  assert.ok(args.includes('--add-dir'), 'missing --add-dir');
  assert.deepEqual(permissions(args), {allow: ['Read(//main/.git/arc/review/**)'], deny: ['Edit(//main/.git/arc/review/**)']});
  assert.deepEqual(permissions(build('/real/review')).deny, ['Edit(//main/.git/arc/review/**)', 'Edit(//real/review/**)']);
  // --add-dir takes several values, so an option follows it.
  assert.deepEqual([args[args.indexOf('--add-dir') + 1], args[args.indexOf('--add-dir') + 2]], [folder, '--settings']);
  assert.deepEqual(args.filter((_, index) => index < args.indexOf('--add-dir') || index >= args.indexOf('--strict-mcp-config')), plain);
  assert.deepEqual(build('/re[a]l'), plain);
});
const toolAccess = overrides => ({network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: [], ...overrides});
// The POSIX literals below are the darwin values, so every OS names darwin.
const posixPins = {hostPlatform: 'darwin'};
// The Codex literals below are the macOS arguments, so the context and the arguments name darwin on every OS.
const codexContext = (role, worktree, access) => buildToolContext({
  hostPlatform: 'darwin',
  platform: 'codex', role, dispatchId: '01234567-1111-4111-8111-111111111111', uid: 501,
  userHome: '/home/test', homes: {codex: '/config/codex'}, worktree,
  gitDir: '/main/.git/worktrees/test', gitCommonDir: '/main/.git', toolAccess: access,
});
const envItems = context => context.env.flatMap(([key, value]) => ['-c', `shell_environment_policy.set.${key}=${JSON.stringify(value)}`]);
const codexInput = {role: 'arc_tester', profile: codexProfile('arc_tester'), worktree: '/w', resultPath: '/result', hostOs: 'darwin'};
const loopbackContext = () => codexContext(codexInput.role, codexInput.worktree, toolAccess({network: 'loopback'}));

test('Claude bridge arguments leave out only the pair tools', () => {
  const ordinary = [...CLAUDE_TOOLS.arc_scouter, 'mcp__other__x'];
  const tools = [...ordinary, 'mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait'];
  const profile = {...claudeProfile('arc_scouter'), tools: [...tools]};
  const args = buildClaudeArgs({role: 'arc_scouter', profile});
  assert.equal(flagValue(args, '--tools'), 'Read,Grep,Glob,WebFetch,WebSearch,mcp__other__x');
  assert.deepEqual(bridgeTools(ordinary), ordinary);
  assert.deepEqual(profile.tools, tools);
});

test('Claude bridge rejects a profile with only the pair tools', () => {
  const profile = {...claudeProfile('arc_scouter'), tools: ['mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']};
  assert.throws(() => buildClaudeArgs({role: 'arc_scouter', profile}), {message: 'Claude profile tools are required'});
});

test('Codex detects arc and arc-pair separately', () => {
  for (const config of ['[mcp_servers.arc-pair]\ncommand = "node"\n', '[mcp_servers."arc-pair"]\n',
    'mcp_servers.arc-pair.command = "node"\n', '[mcp_servers]\narc-pair = {command = "node"}\n',
    'mcp_servers = { arc-pair = { command = "node" } }', 'mcp_servers = { other = { command = "x" }, "arc-pair" = { command = "node" } }',
    'mcp_servers = {\n  arc-pair\n  = { command = "node" }\n}']) {
    assert.equal(codexConfigHasMcpServer(config, 'arc-pair'), true, config);
    assert.equal(codexConfigHasMcpServer(config, 'arc'), false, config);
  }
  const arc = '[mcp_servers.arc]\nurl = "x"\n';
  assert.equal(codexConfigHasMcpServer(arc, 'arc'), true);
  assert.equal(codexConfigHasMcpServer(arc, 'arc-pair'), false);
  const inlineArc = 'mcp_servers = { arc = { command = "arc", arc-pair = "x" } }';
  assert.equal(codexConfigHasMcpServer(inlineArc, 'arc'), true);
  assert.equal(codexConfigHasMcpServer(inlineArc, 'arc-pair'), false);
  assert.equal(codexConfigHasMcpServer('# [mcp_servers.arc-pair]\nnote = "mcp_servers.arc-pair"\n', 'arc-pair'), false);
});

test('Codex bridge disables a registered arc-pair server', () => {
  const input = {...codexInput, worktree: path.resolve('repo'), resultPath: path.resolve('repo', 'result.md')};
  const args = buildCodexArgs({...input, arcPairMcpRegistered: true});
  const index = args.indexOf('mcp_servers.arc-pair.enabled=false');
  assert.ok(index > 0);
  assert.equal(args[index - 1], '-c');
  assert.deepEqual(buildCodexArgs({...input, arcPairMcpRegistered: false}), buildCodexArgs(input));
});

test('Codex services grant adds host dir read entry after protection entries', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes'}, () => {
  const toolContext = codexContext(codexInput.role, codexInput.worktree, toolAccess({services: ['browser-cdp']}));
  const args = buildCodexArgs({...codexInput, toolContext});
  // The host directory follows the running OS; linux uses the verified temp root and uid.
  const hostDir = process.platform === 'linux' ? `${realpathSync(tmpdir())}/arc-host-${process.geteuid()}-01234567` : '/private/tmp/arc-host-01234567';
  assert.ok(args.includes(`permissions.arc_bridge.filesystem={"/w/.git"="read","/w/.codex"="read","${hostDir}"="read"}`));
});
const claudeScratch = '/private/tmp/claude-501/arc-bridge-01234567';
const claudeContext = (role, access, envNames, homes = {claude: '/config/claude'}) => buildToolContext({
  ...posixPins,
  platform: 'claude', role, dispatchId: '01234567-1111-4111-8111-111111111111', uid: 501,
  userHome: '/home/test', homes, worktree: '/w', toolAccess: access, envNames,
});
const claudeArgs = (role, toolContext) => buildClaudeArgs({role, profile: claudeProfile(role), toolContext, hostOs: 'darwin'});
const d2Prime = {
  permissions: {deny: ['Edit(./.git/**)']},
  sandbox: {
    enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
    filesystem: {denyWrite: ['./.git']},
  },
};

test('parseCompositeProfile reads fixture-rendered Claude and Codex profiles for all five roles', async t => {
  const claude = await createRoutingFixture(t, {hostPlatform: 'claude'});
  const codex = await createRoutingFixture(t, {hostPlatform: 'codex'});
  for (const role of ROUTING_ROLES) {
    const c = parseCompositeProfile('claude', await fs.readFile(path.join(claude.claudeHome, 'agents', `arc-routing-${role.slice(4)}.md`)));
    assert.equal(c.name, profileName('claude', role));
    assert.deepEqual(c.tools, [...CLAUDE_TOOLS[role], 'mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']);
    assert.deepEqual(bridgeTools(c.tools), CLAUDE_TOOLS[role]);
    assert.equal(flagValue(buildClaudeArgs({role, profile: c, policy: passPolicy(), hostOs: 'darwin'}), '--tools'), CLAUDE_TOOLS[role].join(','));
    assert.equal(c.model, 'haiku'); assert.equal(c.effort, 'low');
    assert.ok(c.instructions.trim().length > 0 && typeof c.description === 'string');
    const x = parseCompositeProfile('codex', await fs.readFile(path.join(codex.codexHome, 'agents', `arc-routing-${role.slice(4)}.toml`)));
    assert.equal(x.name, profileName('codex', role));
    assert.equal(x.model, 'gpt-6-luna'); assert.equal(x.effort, 'low'); assert.equal(x.tools, null);
    assert.ok(x.instructions.trim().length > 0 && !x.instructions.startsWith('"'));
  }
});

test('parseCompositeProfile rejects missing model or malformed developer_instructions', () => {
  const claude = '---\nname: arc-routing-tester\ndescription: d\nmodel: haiku\neffort: low\ntools:\n  - Read\n---\nbody\n';
  assert.equal(parseCompositeProfile('claude', Buffer.from(claude)).instructions.trim(), 'body');
  assert.throws(() => parseCompositeProfile('claude', Buffer.from(claude.replace('model: haiku\n', ''))));
  assert.throws(() => parseCompositeProfile('claude', Buffer.from(claude.replace('---\nbody', '---'))));
  assert.throws(() => parseCompositeProfile('claude', Buffer.from('no frontmatter')));
  const codex = 'name = "arc_routing_tester"\ndescription = "d"\nmodel = "gpt-6-luna"\nmodel_reasoning_effort = "low"\ndeveloper_instructions = """\nhello\n"""\n';
  assert.equal(parseCompositeProfile('codex', Buffer.from(codex)).instructions.trim(), 'hello');
  assert.throws(() => parseCompositeProfile('codex', Buffer.from(codex.replace('model = "gpt-6-luna"\n', ''))));
  assert.throws(() => parseCompositeProfile('codex', Buffer.from(codex.replace('"""\nhello\n"""', '"""\nhello\n'))));
  assert.throws(() => parseCompositeProfile('codex', Buffer.from(codex.replace('developer_instructions = """\nhello\n"""', 'developer_instructions = "one"'))));
  assert.throws(() => parseCompositeProfile('other', Buffer.from(codex)));
});

test('ROLE_BRIDGE_PERMISSIONS follows spec 5.5', () => {
  const p = ROLE_BRIDGE_PERMISSIONS;
  for (const role of ['arc_scouter', 'arc_planner', 'arc_reviewer', 'arc_tester']) assert.equal(p.claude[role].permissionMode, 'default');
  assert.equal(p.claude.arc_implementer.permissionMode, 'acceptEdits');
  assert.deepEqual(ROUTING_ROLES.filter(r => p.claude[r].sandbox), ['arc_implementer', 'arc_tester']);
  for (const role of ['arc_scouter', 'arc_planner', 'arc_reviewer']) assert.equal(p.codex[role].sandboxMode, 'read-only');
  for (const role of ['arc_tester', 'arc_implementer']) assert.equal(p.codex[role].sandboxMode, 'workspace-write');
  assert.deepEqual(ROUTING_ROLES.filter(r => p.codex[r].search), ['arc_scouter']);
});

for (const role of ['arc_implementer', 'arc_tester']) test(`AC4 Grok ${role} requires a valid custom sandbox name`, () => {
  const input = {role, profile: {model: 'grok-test'}, sessionId: '11111111-1111-4111-8111-111111111111', promptFile: '/segment/prompt.md'};
  for (const sandboxProfile of [undefined, 'workspace', 'arc-bridge-0123Abcd', 'arc-bridge-0123abc', 'arc-bridge-0123abcd\n']) {
    assert.throws(() => buildGrokArgs({...input, sandboxProfile}), /sandbox/i);
  }
  assert.equal(ROLE_BRIDGE_PERMISSIONS.grok[role].sandbox, 'custom');
  const args = buildGrokArgs({...input, sandboxProfile: 'arc-bridge-0123abcd'});
  assert.equal(flagValue(args, '--sandbox'), 'arc-bridge-0123abcd');
  assert.ok(!args.includes('workspace'));
});

test('Claude argv per role matches spec 5.5', () => {
  const planner = buildClaudeArgs({role: 'arc_planner', profile: claudeProfile('arc_planner'), policy: DEFAULT_POLICY});
  assert.deepEqual(planner.slice(0, 8), ['-p', '--safe-mode', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--effort']);
  assert.equal(flagValue(planner, '--effort'), 'low');
  assert.equal(flagValue(planner, '--append-system-prompt'), 'Be careful.\nLine two.');
  assert.equal(flagValue(planner, '--tools'), 'Read,Grep,Glob');
  assert.equal(flagValue(planner, '--permission-mode'), 'default');
  assert.ok(!planner.includes('--settings') && !planner.includes('--resume'));
  assert.ok(planner.indexOf('--verbose') > planner.indexOf('stream-json'));
  const impl = buildClaudeArgs({role: 'arc_implementer', profile: claudeProfile('arc_implementer'), policy: passPolicy(), hostOs: 'darwin'});
  assert.equal(flagValue(impl, '--permission-mode'), 'acceptEdits');
  assert.deepEqual(JSON.parse(flagValue(impl, '--settings')), SANDBOX);
  const tester = buildClaudeArgs({role: 'arc_tester', profile: claudeProfile('arc_tester'), policy: passPolicy(), hostOs: 'darwin'});
  assert.equal(flagValue(tester, '--permission-mode'), 'default');
  assert.ok(tester.includes('--settings'));
  for (const args of [planner, impl, tester]) {
    // no positional prompt: every non-flag argument is the value of the preceding flag
    args.forEach((arg, i) => { if (!arg.startsWith('--') && arg !== '-p') assert.ok(args[i - 1].startsWith('--'), `positional argument at ${i}`); });
  }
  assert.throws(() => buildClaudeArgs({role: 'arc_tester', profile: claudeProfile('arc_tester'), policy: {...passPolicy(), claudeSandboxSettings: null}, hostOs: 'darwin'}), /sandbox/i);
});

test('claude bridge args always include --strict-mcp-config', () => {
  const role = 'arc_planner';
  for (const G6 of ['strict', 'standard', 'loose', undefined]) {
    const args = buildClaudeArgs({role, profile: claudeProfile(role), policy: passPolicy({G6})});
    assert.equal(args.filter(arg => arg === '--strict-mcp-config').length, 1, String(G6));
  }
});

test('Claude writing roles get D2 settings without --setting-sources', () => {
  const settings = {
    permissions: {deny: ['Edit(./.git/**)']},
    sandbox: {
      enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
      filesystem: {denyWrite: ['./.git']},
    },
  };
  for (const role of ['arc_implementer', 'arc_tester']) {
    const args = buildClaudeArgs({role, profile: claudeProfile(role), policy: DEFAULT_POLICY, hostOs: 'darwin'});
    assert.equal(args.includes('--setting-sources'), false, role);
    assert.equal(args.filter(arg => arg === '--settings').length, 1, role);
    assert.deepEqual(JSON.parse(flagValue(args, '--settings')), settings, role);
  }
});

test('Claude read roles get neither --settings nor --setting-sources', () => {
  for (const role of ['arc_scouter', 'arc_planner', 'arc_reviewer']) {
    const args = buildClaudeArgs({role, profile: claudeProfile(role), policy: DEFAULT_POLICY});
    assert.equal(args.includes('--settings'), false, role);
    assert.equal(args.includes('--setting-sources'), false, role);
  }
});

test('Claude writing roles get D2′ plus base/caches env settings bytes', () => {
  for (const role of ['arc_implementer', 'arc_tester']) {
    const context = claudeContext(role);
    const args = claudeArgs(role, context);
    const env = Object.fromEntries(context.env);
    assert.equal(env.TMPDIR, `${claudeScratch}/tmp`);
    assert.equal(env.npm_config_cache, `${claudeScratch}/cache/npm`);
    assert.equal(flagValue(args, '--settings'), JSON.stringify({...d2Prime, env}));
  }
});

test('Claude allowedTools absent from profile tools throws', () => {
  const role = 'arc_scouter';
  for (const missing of ['WebFetch', 'WebSearch']) {
    const profile = {...claudeProfile(role), tools: CLAUDE_TOOLS[role].filter(tool => tool !== missing)};
    assert.throws(() => buildClaudeArgs({role, profile}), {message: 'Claude allowedTools must be listed in profile tools'});
  }
});

test('Claude bridge invocation holds when an allowed tool is absent from the reserved profile', async t => {
  const role = 'arc_scouter';
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {[role]: 'claude'}});
  const filename = path.join(f.claudeHome, 'agents/arc-routing-scouter.md');
  const original = await fs.readFile(filename, 'utf8');
  const modified = original.replace(/^\s+- WebSearch\r?\n/m, '');
  assert.ok(parseCompositeProfile('claude', Buffer.from(original)).tools.includes('WebSearch'));
  assert.ok(!parseCompositeProfile('claude', Buffer.from(modified)).tools.includes('WebSearch'));
  const invocation = {
    lease: {version: 2, role, route: 'bridge', hostPlatform: 'codex', targetPlatform: 'claude', sessionId: null,
      profileHash: 'sha256:' + createHash('sha256').update(modified).digest('hex')},
    config: f.config, homes: f.homes, worktree: f.cwd, resultPath: path.join(f.base, 'result'), userHome: f.userHome, env: f.env,
  };
  await fs.writeFile(filename, modified);
  await assert.rejects(buildBridgeInvocation(invocation), {reasonCode: 'permission_scope_unverified', message: 'Profile arguments unavailable'});
});

test('Codex bridge invocation detects ARC MCP registration in the dispatch home', async t => {
  const role = 'arc_scouter';
  const f = await createRoutingFixture(t, {hostPlatform: 'claude', roles: {[role]: 'codex'}});
  const profile = await fs.readFile(path.join(f.codexHome, 'agents/arc-routing-scouter.toml'));
  const invocation = {
    lease: {version: 2, role, route: 'bridge', hostPlatform: 'claude', targetPlatform: 'codex', sessionId: null,
      profileHash: 'sha256:' + createHash('sha256').update(profile).digest('hex')},
    config: f.config, homes: f.homes, worktree: f.cwd, resultPath: path.join(f.base, 'result'), userHome: f.userHome, env: f.env,
    // Only a Windows host needs an open GW1 and a fixed Windows build, so that an older Windows host does not hold Codex here.
    ...(process.platform === 'win32' ? {policy: passPolicy({GW1: 'pass'}), windowsSandbox: {osRelease: '10.0.26200'}} : {}),
  };
  const configFile = path.join(f.codexHome, 'config.toml');
  const overridePresent = async () => (await buildBridgeInvocation(invocation)).args.includes('mcp_servers.arc.enabled=false');
  assert.equal(await overridePresent(), false, 'missing file');
  await fs.mkdir(configFile);
  assert.equal(await overridePresent(), false, 'unreadable file');
  await fs.rmdir(configFile);
  const cases = [
    ['bare table with a trailing comment', '  [mcp_servers.arc] # ARC\r\ncommand = "arc"\r\n', true],
    ['basic quoted table key', '[mcp_servers . "arc"]\ncommand = "arc"', true],
    ['basic quoted table key with spaces inside the brackets', '[ mcp_servers . "arc" ]\ncommand = "arc"', true],
    ['literal quoted table key', "[ 'mcp_servers' . 'arc' ]\ncommand = 'arc'", true],
    ['basic quoted key with a Unicode escape', '[mcp_servers."\\u0061rc"]\ncommand = "arc"', true],
    ['basic quoted key with a hex escape', '[mcp_servers."\\x61rc"]\ncommand = "arc"', true],
    ['basic quoted servers table with a hex escape', '["\\x6dcp_servers".arc]\ncommand = "arc"', true],
    ['escaped backslash before x61', '[mcp_servers."\\\\x61rc"]\ncommand = "arc"', false],
    ['literal key with x61', "[mcp_servers.'\\x61rc']\ncommand = 'arc'", false],
    ['subtable', '[mcp_servers.arc.env]\nKEY = "value"', true],
    ['root dotted key', 'mcp_servers.arc.url = "https://example.com/#arc"', true],
    ['root dotted key with quoted segments', '"mcp_servers" . \'arc\' . url = "https://example.com"', true],
    ['root inline table', 'mcp_servers.arc = { url = "http://127.0.0.1:51790/mcp" }', true],
    ['root inline table with quoted segments', '"mcp_servers".\'arc\' = { command = "arc" }', true],
    ['different server in a root inline table', 'mcp_servers.arcade = { command = "arc" }', false],
    ['dotted key under the servers table', '[mcp_servers]\narc.url = "https://example.com"', true],
    ['bare inline table under the servers table', '[mcp_servers]\narc = { command = "arc" }', true],
    ['inline table under the servers table', '["mcp_servers"]\n"arc" = { command = "arc" }', true],
    ['multiline basic string', 'notes = """\n[mcp_servers.arc]\nmcp_servers.arc.url = "https://example.com"\n"""', false],
    ['multiline literal string', "notes = '''\n[mcp_servers.arc]\nmcp_servers.arc.url = 'https://example.com'\n'''", false],
    ['comment', '# [mcp_servers.arc]\n# mcp_servers.arc.url = "https://example.com"', false],
    ['different server', '[mcp_servers.arcade]\ncommand = "arc"', false],
    ['unrelated table', '[other]\nmcp_servers.arc.url = "https://example.com"', false],
    ['quoted dot in a single key', '[mcp_servers."arc.env"]\ncommand = "arc"', false],
    ['different table after the servers table', '[mcp_servers]\n[other]\narc.url = "https://example.com"', false],
    ['array row resembling a table header', '[other]\nvalues = [\n  ["mcp_servers"]\n]\narc.url = "https://example.com"', false],
    ['servers inline table', 'mcp_servers = { arc = { command = "arc" } }', true],
    ['servers inline table with another server first', 'mcp_servers = { other = { command = "x" }, arc = { command = "arc" } }', true],
    ['servers inline table with another server last', 'mcp_servers = { arc = { command = "arc" }, other = { command = "x" } }', true],
    ['servers inline table without spaces', 'mcp_servers={other={command="x"},arc={command="arc"}}', true],
    ['servers inline table after other root keys', 'model = "m"\nnotify = ["a", "b"]\nmcp_servers = { arc = { command = "arc" } }', true],
    ['servers inline table with a dotted key', 'mcp_servers = { arc.command = "arc" }', true],
    ['servers inline table with a spaced dotted key after another server', 'mcp_servers = { other.command = "x", arc . command = "arc" }', true],
    ['servers inline table over several lines', 'mcp_servers = {\n  other = { command = "x" },\n  arc = { command = "arc" },\n}\n', true],
    ['servers inline table over several lines with comments, blank lines and CRLF', 'mcp_servers = { # } servers\r\n\r\n  other = { command = "x" } # {\r\n  , # next\r\n\r\n  # arc below\r\n  arc = {\r\n    command = "arc"\r\n  }\r\n}\r\n', true],
    ['servers inline table with the equals sign on the next line', 'mcp_servers = {\n  arc # ARC\n  = { command = "arc" }\n}', true],
    ['servers inline table with basic quoted keys', '"mcp_servers" = { "arc" = { command = "arc" } }', true],
    ['servers inline table with literal quoted keys', "'mcp_servers' = { 'arc' = { command = 'arc' } }", true],
    ['servers inline table with hex escapes', '"\\x6dcp_servers" = { "\\x61rc" = { command = "arc" } }', true],
    ['servers inline table with Unicode escapes', '"\\u006dcp_servers" = { "\\u0061rc" = { command = "arc" } }', true],
    ['servers inline table after nested values', 'mcp_servers = { other = { command = "x", args = ["a", "b"], env = { A = "1", B = "2" } }, arc = { command = "arc" } }', true],
    ['servers inline table after strings with brackets and commas', 'mcp_servers = { other = { command = "}, {[", args = [\'}}\', "]"] }, arc = { command = "arc" } }', true],
    ['arc as a field of another server', 'mcp_servers = { other = { command = "x", arc = { command = "arc" } } }', false],
    ['arc as an environment name of another server', 'mcp_servers = { other = { command = "x", env = { A = "1", arc = "x" } } }', false],
    ['arc as an environment name over several lines', 'mcp_servers = {\n  other = {\n    command = "x",\n    env = {\n      arc = "x"\n    }\n  }\n}', false],
    ['arc as a dotted field of another server', 'mcp_servers = { other.command = "x", other.arc = "x" }', false],
    ['different server in the servers inline table', 'mcp_servers = { arcade = { command = "arc" } }', false],
    ['quoted dot in the servers inline table', 'mcp_servers = { "arc.env" = { command = "arc" } }', false],
    ['arc as an argument of another server', 'mcp_servers = { other = { command = "arc", args = ["a", "arc"] } }', false],
    ['empty servers inline table', 'mcp_servers = {}', false],
    ['root arc after the servers inline table', 'mcp_servers = { other = { command = "x" } }\narc = { command = "arc" }', false],
    ['servers inline table under another table', '[other]\nmcp_servers = { arc = { command = "arc" } }', false],
    ['servers inline table inside another inline table', 'other = { mcp_servers = { arc = { command = "arc" } } }', false],
    ['servers inline table under a dotted key', 'other.mcp_servers = { arc = { command = "arc" } }', false],
    ['servers inline table in a comment', '# mcp_servers = { arc = { command = "arc" } }', false],
    ['servers inline table in a multiline string', 'notes = """\nmcp_servers = { arc = { command = "arc" } }\n"""', false],
  ];
  for (const [name, config, registered] of cases) {
    await t.test(name, async () => {
      await fs.writeFile(configFile, config);
      assert.equal(await overridePresent(), registered);
    });
  }
});

test('linux claude child env sets CLAUDE_CODE_TMPDIR to the scratch root', {skip: process.platform === 'win32' && 'path notation: the linux temp root must be a POSIX path, which this host cannot provide'}, async t => {
  const build = async ({role = 'arc_tester', platform = 'claude', hostOs = 'linux', segment = 0} = {}) => {
    const hostPlatform = platform === 'claude' ? 'codex' : 'claude';
    const f = await createRoutingFixture(t, {hostPlatform, roles: {[role]: platform}});
    const name = `arc-routing-${role.slice('arc_'.length)}.${platform === 'claude' ? 'md' : 'toml'}`;
    const profile = await fs.readFile(path.join(platform === 'claude' ? f.claudeHome : f.codexHome, 'agents', name));
    return buildBridgeInvocation({
      lease: {version: 2, role, route: 'bridge', hostPlatform, targetPlatform: platform, segment,
        dispatchId: '01234567-1111-4111-8111-111111111111', sessionId: segment ? '11111111-1111-4111-8111-111111111111' : null,
        profileHash: 'sha256:' + createHash('sha256').update(profile).digest('hex')},
      config: f.config, homes: f.homes, worktree: f.cwd, resultPath: path.join(f.base, 'result'), userHome: f.userHome, env: f.env, hostOs,
    });
  };
  for (const segment of [0, 1]) {
    const invocation = await build({segment});
    assert.deepEqual(invocation.childEnv, {CLAUDE_CODE_TMPDIR: path.dirname(invocation.toolContext.parent)}, `segment ${segment}`);
    assert.equal(invocation.childEnv.CLAUDE_CODE_TMPDIR, await fs.realpath(tmpdir()));
  }
  for (const options of [{hostOs: 'darwin'}, {hostOs: 'win32', role: 'arc_scouter'}, {role: 'arc_scouter'}, {platform: 'codex'}]) {
    const invocation = await build(options);
    assert.equal(Object.hasOwn(invocation, 'childEnv'), false, JSON.stringify(options));
  }
});

test('default tool access yields loopback binding arguments', async () => {
  const {DEFAULT_TOOL_ACCESS} = await import('../../lib/runtime/tool-access.mjs');
  assert.ok(DEFAULT_TOOL_ACCESS);
  const role = codexInput.role;
  const codex = codexContext(role, codexInput.worktree, DEFAULT_TOOL_ACCESS);
  assert.ok(buildCodexArgs({...codexInput, toolContext: codex})
    .includes('permissions.arc_bridge.network.allow_local_binding=true'));
  const claude = claudeContext(role, DEFAULT_TOOL_ACCESS);
  assert.equal(JSON.parse(flagValue(claudeArgs(role, claude), '--settings'))
    .sandbox.network.allowLocalBinding, true);
});

function codexEnvFromArgs(argv) {
  return Object.fromEntries(argv.flatMap(arg => {
    const match = /^shell_environment_policy\.set\.([^=]+)=(.*)$/.exec(arg);
    return match ? [[match[1], JSON.parse(match[2])]] : [];
  }));
}

test('toolchain default Implementer lease with go and uv renders preset env', () => {
  const role = 'arc_implementer';
  const access = toolAccess({network: 'loopback', envPresets: ['go', 'uv']});
  const codex = buildCodexArgs({
    role, profile: codexProfile(role), worktree: '/w', resultPath: '/result', toolContext: codexContext(role, '/w', access), hostOs: 'darwin',
  });
  assert.ok(codex.includes('permissions.arc_bridge.network.allow_local_binding=true'));
  const {env} = JSON.parse(flagValue(claudeArgs(role, claudeContext(role, access)), '--settings'));
  const codexEnv = codexEnvFromArgs(codex);
  for (const [key, value] of Object.entries({GOFLAGS: '-mod=readonly', GOPROXY: 'off', UV_OFFLINE: '1', UV_FROZEN: '1'})) {
    assert.equal(codexEnv[key], value, key);
    assert.equal(env[key], value, key);
  }
});

test('codex and claude render identical toolchain env', () => {
  const buildContext = gradleHome => buildToolContext({
    hostPlatform: 'darwin', // the scratch literals below are the darwin ones on every OS
    platform: 'codex', role: codexInput.role, dispatchId: '01234567-1111-4111-8111-111111111111', uid: 501,
    userHome: '/home/test', homes: {codex: '/config/codex', claude: '/config/claude'}, worktree: '/w',
    env: {GRADLE_USER_HOME: gradleHome}, toolAccess: toolAccess({network: 'loopback', envPresets: ['daemon-off', 'gradle', 'maven']}),
  });
  const context = buildContext('/host/gradle');
  const argv = buildCodexArgs({...codexInput, toolContext: context});
  const codexEnv = codexEnvFromArgs(argv);
  const {env} = JSON.parse(flagValue(claudeArgs(codexInput.role, context), '--settings'));
  assert.deepEqual(codexEnv, env);
  assert.equal(env.GRADLE_RO_DEP_CACHE, '/host/gradle/caches');
  assert.equal(env.GRADLE_USER_HOME, '/private/tmp/arc-bridge-01234567/cache/gradle');
  assert.equal(env.MAVEN_OPTS, '-Dmaven.repo.local=/private/tmp/arc-bridge-01234567/cache/m2 -Dmaven.repo.local.tail=/home/test/.m2/repository');
  assert.ok(Object.values(env).every(value => !/<S>|<H:/.test(value)));
  assert.notEqual(argsDigest(argv), argsDigest(buildCodexArgs({...codexInput, toolContext: buildContext('/host/other-gradle')})));
});

test('codex and claude render identical env for new presets', () => {
  const role = 'arc_tester';
  const context = codexContext(role, '/w', toolAccess({envPresets: ['deno', 'pnpm', 'poetry', 'uv']}));
  const codexEnv = codexEnvFromArgs(buildCodexArgs({...codexInput, toolContext: context}));
  const {env} = JSON.parse(flagValue(claudeArgs(role, context), '--settings'));
  assert.deepEqual(codexEnv, env);
  assert.equal(env.COREPACK_HOME, '/private/tmp/arc-bridge-01234567/cache/corepack');
  assert.equal(env.XDG_STATE_HOME, '/private/tmp/arc-bridge-01234567/state');
  assert.equal(env.PYTHON_KEYRING_BACKEND, 'keyring.backends.null.Keyring');
  assert.equal(env.DENO_NO_PROMPT, '1');
  assert.equal(env.UV_OFFLINE, '1');
});

const credentialReadPaths = [
  '.gradle/gradle.properties', '.m2/settings.xml', '.m2/settings-security.xml', '.cargo/credentials.toml',
  '.cargo/credentials', '.nuget/NuGet/NuGet.Config', '.gem/credentials', '.bundle/config',
].map(filename => `/home/test/${filename}`);

const newCredentialFiles = [
  'Library/Application Support/pypoetry/auth.toml', '.config/pypoetry/auth.toml',
  'Library/Preferences/pnpm/rc', '.config/pnpm/rc',
].map(filename => `/home/test/${filename}`);
const uvCredentials = '/home/test/.local/share/uv/credentials';

function assertDomainsDenyReads(files, {directories = [], env} = {}) {
  const role = 'arc_tester';
  const access = toolAccess({network: 'domains', domains: ['example.com']});
  const context = platform => buildToolContext({platform, role, dispatchId: '01234567-1111-4111-8111-111111111111',
    uid: 501, userHome: '/home/test', homes: {codex: '/config/codex', claude: '/config/claude'}, worktree: '/w', toolAccess: access, env});
  const args = buildCodexArgs({...codexInput, toolContext: context('codex')});
  const filesystem = args.find(arg => arg.startsWith('permissions.arc_bridge.filesystem='));
  const settings = JSON.parse(flagValue(claudeArgs(role, context('claude')), '--settings'));
  for (const filename of [...files, ...directories]) {
    assert.ok(filesystem.includes(`${JSON.stringify(filename)}="none"`), filename);
    assert.ok(settings.sandbox.filesystem.denyRead.includes(filename), filename);
    const suffix = directories.includes(filename) ? '/**' : '';
    assert.ok(settings.permissions.deny.includes(`Read(/${filename}${suffix})`), filename);
  }
}

test('domains mode denies toolchain credential reads', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes; the win32 form of the Read rules is asserted by the claudeReadRule test below'}, () => {
  assertDomainsDenyReads(credentialReadPaths);
});

test('domains mode denies new stack credential reads', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes; the win32 form of the Read rules is asserted by the claudeReadRule test below'}, () => {
  assertDomainsDenyReads(newCredentialFiles, {directories: [uvCredentials]});
});

test('domains mode denies moved gradle and cargo credential reads', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes; the win32 form of the Read rules is asserted by the claudeReadRule test below'}, () => {
  assertDomainsDenyReads(['/host/gradle/gradle.properties', '/host/cargo/credentials.toml', '/host/cargo/credentials'], {
    env: {GRADLE_USER_HOME: '/host/gradle', CARGO_HOME: '/host/cargo'},
  });
});

test('Claude network settings for loopback, domains and sockets', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes; the win32 form of the Read rules is asserted by the claudeReadRule test below'}, () => {
  const role = 'arc_tester';
  const loopback = claudeContext(role, toolAccess({network: 'loopback'}));
  const loopbackNetwork = {allowedDomains: ['localhost', '127.0.0.1'], allowLocalBinding: true, allowUnixSockets: [path.join(claudeScratch, 'sock')]};
  assert.equal(flagValue(claudeArgs(role, loopback), '--settings'), JSON.stringify({
    ...d2Prime, sandbox: {...d2Prime.sandbox, network: loopbackNetwork}, env: Object.fromEntries(loopback.env),
  }));

  const homes = {grok: '/opt/grok', codex: '/home/test/.config/codex-cli', claude: '/config/claude', gemini: '/home/test/.git-tools/gemini'};
  const domains = claudeContext(role, toolAccess({network: 'domains', domains: ['z.example.com', 'a.example.com']}), ['ZZ_TOKEN', 'AWS_PROFILE', 'LANG'], homes);
  const denyRead = ['/config/claude', '/home/test/.aws', '/home/test/.config/codex-cli', '/home/test/.config/gcloud',
    '/home/test/.config/gh', '/home/test/.docker', '/home/test/.git-tools/gemini', '/home/test/.gitconfig',
    '/home/test/.gnupg', '/home/test/.kube', '/home/test/.netrc', '/home/test/.npmrc', '/home/test/.ssh', '/opt/grok'];
  const readRules = ['Read(//config/claude/**)', 'Read(//home/test/.aws/**)', 'Read(//home/test/.config/codex-cli/**)',
    'Read(//home/test/.config/gcloud/**)', 'Read(//home/test/.config/gh/**)', 'Read(//home/test/.docker/**)',
    'Read(//home/test/.git-tools/gemini/**)', 'Read(//home/test/.gitconfig)', 'Read(//home/test/.gnupg/**)',
    'Read(//home/test/.kube/**)', 'Read(//home/test/.netrc)', 'Read(//home/test/.npmrc)', 'Read(//home/test/.ssh/**)', 'Read(//opt/grok/**)'];
  const env = {...Object.fromEntries(domains.env), AWS_PROFILE: '', ZZ_TOKEN: ''};
  const allCredentialFiles = [...credentialReadPaths, ...newCredentialFiles];
  assert.equal(flagValue(claudeArgs(role, domains), '--settings'), JSON.stringify({
    permissions: {deny: ['Edit(./.git/**)', ...readRules.concat(allCredentialFiles.map(filename => `Read(/${filename})`), `Read(/${uvCredentials}/**)`).sort()]},
    sandbox: {...d2Prime.sandbox, filesystem: {denyWrite: ['./.git'], denyRead: denyRead.concat(allCredentialFiles, uvCredentials).sort()},
      network: {...loopbackNetwork, allowedDomains: ['localhost', '127.0.0.1', 'a.example.com', 'z.example.com']}},
    env: Object.fromEntries(Object.keys(env).sort().map(name => [name, env[name]])),
  }));
});

test('claude tester chromium args enable sandbox network and the scratch socket without denyRead', () => {
  const role = 'arc_tester';
  const context = claudeContext(role, toolAccess({services: ['browser-playwright-chromium']}));
  const {sandbox} = JSON.parse(flagValue(claudeArgs(role, context), '--settings'));

  assert.equal(sandbox.enabled, true);
  assert.equal(sandbox.failIfUnavailable, true);
  assert.equal(sandbox.allowUnsandboxedCommands, false);
  assert.deepEqual(sandbox.network.allowedDomains, ['localhost', '127.0.0.1']);
  assert.equal(sandbox.network.allowLocalBinding, true);
  assert.deepEqual(sandbox.network.allowUnixSockets, [path.join(claudeScratch, 'sock')]);
  assert.equal(Object.hasOwn(sandbox.filesystem, 'denyRead'), false);
});

test('Claude domains secret env names change argsDigest', () => {
  const role = 'arc_tester';
  const access = toolAccess({network: 'domains', domains: ['a.example.com']});
  const digest = names => argsDigest(claudeArgs(role, claudeContext(role, access, names)));
  assert.notEqual(digest(['A_TOKEN']), digest(['B_TOKEN']));
  assert.equal(digest(['A_TOKEN', 'LANG']), digest(['A_TOKEN']));
});

test('other Claude roles have no allowedTools', () => {
  for (const role of ROUTING_ROLES.filter(role => role !== 'arc_scouter')) {
    assert.ok(!claudeArgs(role, claudeContext(role)).includes('--allowedTools'), role);
  }
});

test('G1 fail still holds Claude writing roles', () => {
  for (const role of ['arc_implementer', 'arc_tester']) {
    assert.throws(() => buildClaudeArgs({role, profile: claudeProfile(role), policy: passPolicy({G1: 'fail'}), hostOs: 'darwin'}), /sandbox/i, role);
  }
});

test('Claude resume argv re-specifies model, effort, tools, permission and settings', () => {
  const args = buildClaudeArgs({role: 'arc_implementer', profile: claudeProfile('arc_implementer'), sessionId: 'abc-123', policy: passPolicy(), hostOs: 'darwin'});
  assert.equal(flagValue(args, '--resume'), 'abc-123');
  for (const flag of ['--model', '--effort', '--tools', '--permission-mode', '--settings', '--append-system-prompt']) assert.ok(args.includes(flag), flag);
});

const neutralizeArgs = ['-c', 'sandbox_workspace_write.writable_roots=[]', '-c', 'sandbox_workspace_write.network_access=false'];

test('codex writer sandbox mode neutralizes user writable roots and network', () => {
  const role = 'arc_implementer';
  const args = buildCodexArgs({...codexInput, role, profile: codexProfile(role), toolContext: null});
  const start = args.indexOf('sandbox_mode="workspace-write"') + 1;
  assert.ok(start > 0);
  assert.deepEqual(args.slice(start, start + 4), neutralizeArgs);
});

test('codex resume carries neutralize args', () => {
  const role = 'arc_implementer';
  const args = buildCodexArgs({...codexInput, role, profile: codexProfile(role), threadId: 'tid-1'});
  assert.deepEqual(args.slice(0, 4), ['exec', 'resume', 'tid-1', '--json']);
  const start = args.indexOf('sandbox_mode="workspace-write"') + 1;
  assert.ok(start > 0);
  assert.deepEqual(args.slice(start, start + 4), neutralizeArgs);
});

test('codex profile mode has no neutralize args', () => {
  const args = buildCodexArgs({...codexInput, toolContext: loopbackContext()});
  assert.ok(args.includes('default_permissions="arc_bridge"'));
  assert.ok(!args.some(arg => arg.startsWith('sandbox_workspace_write.')));
});

test('codex read-only role has no neutralize args', () => {
  const role = 'arc_reviewer';
  const args = buildCodexArgs({...codexInput, role, profile: codexProfile(role)});
  assert.ok(args.includes('sandbox_mode="read-only"'));
  assert.ok(!args.some(arg => arg.startsWith('sandbox_workspace_write.')));
});

test('codex bridge args disable arc MCP server', () => {
  const args = buildCodexArgs({...codexInput, arcMcpRegistered: true});
  const approval = args.indexOf('approval_policy="never"');
  assert.deepEqual(args.slice(approval - 3, approval + 1), ['-c', 'mcp_servers.arc.enabled=false', '-c', 'approval_policy="never"']);
});

test('codex arc override omitted when arc table absent', () => {
  for (const arcMcpRegistered of [false, undefined, 'true']) {
    assert.equal(buildCodexArgs({...codexInput, arcMcpRegistered}).includes('mcp_servers.arc.enabled=false'), false);
  }
});

test('Codex argv per role matches spec 5.5', () => {
  const worktree = '/work/repo', resultPath = '/work/out/result.txt';
  for (const role of ROUTING_ROLES) {
    const toolContext = codexContext(role, worktree);
    const args = buildCodexArgs({role, profile: codexProfile(role), worktree, resultPath, policy: DEFAULT_POLICY, toolContext, hostOs: 'darwin'});
    assert.equal(args[0] === '--search', role === 'arc_scouter');
    const rest = role === 'arc_scouter' ? args.slice(1) : args;
    assert.deepEqual(rest.slice(0, 5), ['exec', '--json', '-C', worktree, '-m']);
    assert.equal(rest[5], 'gpt-6-luna');
    const cValues = rest.flatMap((a, i) => a === '-c' ? [rest[i + 1]] : []);
    const sandbox = ROLE_BRIDGE_PERMISSIONS.codex[role].sandboxMode;
    assert.deepEqual(cValues, ['model_reasoning_effort="low"', `developer_instructions=${JSON.stringify(codexProfile(role).instructions)}`, `sandbox_mode=${JSON.stringify(sandbox)}`,
      ...(sandbox === 'workspace-write' ? neutralizeArgs.filter((_, index) => index % 2) : []), 'approval_policy="never"',
      ...(toolContext ? envItems(toolContext).filter((_, index) => index % 2) : [])]);
    assert.equal(sandbox, role === 'arc_tester' || role === 'arc_implementer' ? 'workspace-write' : 'read-only');
    assert.equal(JSON.parse(cValues[1].slice('developer_instructions='.length)), codexProfile(role).instructions);
    assert.equal(flagValue(rest, '-o'), resultPath);
    assert.equal(rest.at(-1), '-');
    assert.ok(!rest.includes('--skip-git-repo-check') && !rest.includes('--sandbox'));
  }
});

test('Codex writer sandbox mode argv equals base plus sorted env items', () => {
  for (const role of ['arc_implementer', 'arc_tester']) {
    const input = {...codexInput, role, profile: codexProfile(role)};
    const toolContext = codexContext(role, input.worktree);
    const base = buildCodexArgs(input);
    const args = buildCodexArgs({...input, toolContext});
    const env = envItems(toolContext);
    const output = args.indexOf('-o');
    assert.deepEqual(toolContext.env.map(([key]) => key), toolContext.env.map(([key]) => key).sort());
    assert.deepEqual(args.slice(output - env.length, output), env);
    assert.deepEqual([...args.slice(0, output - env.length), ...args.slice(output)], base);
    assert.deepEqual(buildCodexArgs({...input, toolContext: null}), base);
  }
});

test('Codex profile mode omits sandbox_mode and starts filesystem with R1 entries', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes; the win32 form is asserted by the win32 Codex arguments tests below'}, () => {
  const args = buildCodexArgs({...codexInput, toolContext: loopbackContext()});
  assert.ok(!args.some(arg => arg.startsWith('sandbox_mode=')));
  assert.deepEqual(args.slice(4, 8), ['-c', 'default_permissions="arc_bridge"', '-c', 'features.network_proxy=true']);
  assert.match(args.find(arg => arg.startsWith('permissions.arc_bridge.filesystem=')) ?? '',
    /^permissions\.arc_bridge\.filesystem=\{"\/w\/\.git"="read","\/w\/\.codex"="read"/);
  assert.ok(args.includes('permissions.arc_bridge.network.unix_sockets={"/private/tmp/arc-bridge-01234567/sock"="allow"}'));
});

// Codex 0.170.0, 2026-11-24, MI-1
const MI1_PROFILE_SELECTION = ['-c', 'default_permissions="arc_bridge"', '-c', 'features.network_proxy=true'];
const MI1_PROFILE_SETTINGS = [
  '-c', 'permissions.arc_bridge.extends=":workspace"',
  '-c', 'permissions.arc_bridge.filesystem={"/w/.git"="read","/w/.codex"="read"}',
  '-c', 'permissions.arc_bridge.network.enabled=true',
  '-c', 'permissions.arc_bridge.network.domains={"127.0.0.1"="allow"}',
  '-c', 'permissions.arc_bridge.network.allow_local_binding=true',
  '-c', 'permissions.arc_bridge.network.unix_sockets={"/private/tmp/arc-bridge-01234567/sock"="allow"}',
  '-c', 'approval_policy="never"',
  '-c', 'shell_environment_policy.set.TMPDIR="/private/tmp/arc-bridge-01234567/tmp"',
];
test('Codex profile argv matches MI-1 recorded form', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes; the win32 form is asserted by the win32 Codex arguments tests below'}, () => {
  const toolContext = {...loopbackContext(), env: [['TMPDIR', '/private/tmp/arc-bridge-01234567/tmp']]};
  const model = ['-m', 'gpt-6-luna', '-c', 'model_reasoning_effort="low"', '-c',
    `developer_instructions=${JSON.stringify(codexInput.profile.instructions)}`];
  const settings = [...MI1_PROFILE_SELECTION, ...model, ...MI1_PROFILE_SETTINGS, '-o', '/result', '-'];
  assert.deepEqual(buildCodexArgs({...codexInput, toolContext}), ['exec', '--json', '-C', '/w', ...settings]);
  // The bridge keeps its existing resume thread ID position.
  assert.deepEqual(buildCodexArgs({...codexInput, toolContext, threadId: 'tid-1'}), ['exec', 'resume', 'tid-1', '--json', ...settings]);
});

test('missing protection entries throw', () => {
  assert.throws(() => codexArgs.assertCodexProtection([['/w/.codex', 'read']], '/w'),
    {message: 'Codex profile protection entries missing'});
});

test('paths-only grant uses profile mode without network keys', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes'}, () => {
  const toolContext = codexContext(codexInput.role, '/w', toolAccess({paths: ['first', 'second']}));
  const args = buildCodexArgs({...codexInput, toolContext}, {toolPaths: {first: '/z/output', second: '/a/output'}});
  assert.ok(args.includes('default_permissions="arc_bridge"'));
  assert.ok(args.includes('permissions.arc_bridge.filesystem={"/w/.git"="read","/w/.codex"="read","/a/output"="write","/z/output"="write"}'));
  assert.ok(!args.some(arg => arg === '--enable' || arg.includes('network_proxy') || arg.startsWith('permissions.arc_bridge.network.')));
});

test('domains renders none entries for readWhenExternal and env exclude', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes'}, () => {
  const toolContext = codexContext(codexInput.role, '/w', toolAccess({network: 'domains', domains: ['z.example.com', 'a.example.com']}));
  const forbidden = resolveForbidden({worktree: '/w', userHome: '/home/test', homes: {codex: '/config/codex'}});
  const denied = forbidden.readWhenExternal.map(entry => JSON.stringify(entry.path)).sort().map(key => `${key}="none"`);
  const args = buildCodexArgs({...codexInput, toolContext});
  assert.ok(args.includes(`permissions.arc_bridge.filesystem={"/w/.git"="read","/w/.codex"="read",${denied.join(',')}}`));
  assert.ok(args.includes('permissions.arc_bridge.network.domains={"127.0.0.1"="allow","a.example.com"="allow","z.example.com"="allow"}'));
  assert.deepEqual(args.slice(-5, -3), ['-c', `shell_environment_policy.exclude=${JSON.stringify(forbidden.envWhenExternal)}`]);
});

test('git entries follow CODEX_PROFILE_GIT_ENTRIES', {skip: process.platform === 'win32' && 'path notation: the expected entries are POSIX paths, which the Windows path rules of this host join with backslashes'}, () => {
  // Codex 0.170.0, 2026-11-24, MI-3
  assert.equal(dispatchPolicy.CODEX_PROFILE_GIT_ENTRIES, false);
  assert.deepEqual(codexArgs.codexFilesystemEntries(loopbackContext()), [['/w/.git', 'read'], ['/w/.codex', 'read']]);
});

test('Codex read roles ignore toolContext', () => {
  for (const role of ['arc_scouter', 'arc_planner', 'arc_reviewer']) {
    for (const threadId of [null, 'tid-1']) {
      const input = {...codexInput, role, profile: codexProfile(role), threadId};
      assert.deepEqual(buildCodexArgs({...input, toolContext: loopbackContext()}), buildCodexArgs(input));
    }
  }
});

test('Codex resume argv uses exec resume <tid>, -c sandbox_mode and no -C or --sandbox', () => {
  const args = buildCodexArgs({role: 'arc_tester', profile: codexProfile('arc_tester'), worktree: '/work/repo', resultPath: '/work/out/r.txt', threadId: 'tid-1', policy: DEFAULT_POLICY, hostOs: 'darwin'});
  assert.deepEqual(args.slice(0, 4), ['exec', 'resume', 'tid-1', '--json']);
  assert.ok(args.includes('sandbox_mode="workspace-write"') && args.includes('approval_policy="never"'));
  assert.ok(!args.includes('-C') && !args.includes('--sandbox') && !args.includes('--skip-git-repo-check'));
  assert.equal(flagValue(args, '-o'), '/work/out/r.txt');
  assert.equal(args.at(-1), '-');
});

test('Codex resume re-specifies top-level --search before exec for Scouter only', () => {
  for (const role of ROUTING_ROLES) {
    const args = buildCodexArgs({role, profile: codexProfile(role), worktree: '/work/repo', resultPath: '/work/out/r.txt', threadId: 'tid-1', policy: DEFAULT_POLICY, hostOs: 'darwin'});
    assert.equal(args.includes('--search'), role === 'arc_scouter', role);
    if (role === 'arc_scouter') assert.deepEqual(args.slice(0, 5), ['--search', 'exec', 'resume', 'tid-1', '--json']);
    else assert.deepEqual(args.slice(0, 4), ['exec', 'resume', 'tid-1', '--json']);
  }
});

test('Codex -C uses the worktree root passed by the caller, not a subdirectory', () => {
  const args = buildCodexArgs({role: 'arc_planner', profile: codexProfile('arc_planner'), worktree: '/work/repo', resultPath: '/r', policy: DEFAULT_POLICY});
  assert.equal(flagValue(args, '-C'), '/work/repo');
  assert.throws(() => buildCodexArgs({role: 'arc_planner', profile: codexProfile('arc_planner'), worktree: 'relative/dir', resultPath: '/r', policy: DEFAULT_POLICY}));
});

test('argv never contains environment secret values and argsDigest is stable', t => {
  const secret = 'ARC_FAKE_SECRET_VALUE_9f3a';
  const previous = process.env.ARC_FAKE_SECRET; process.env.ARC_FAKE_SECRET = secret;
  t.after(() => { if (previous === undefined) delete process.env.ARC_FAKE_SECRET; else process.env.ARC_FAKE_SECRET = previous; });
  const lists = [buildClaudeArgs({role: 'arc_planner', profile: claudeProfile('arc_planner'), policy: DEFAULT_POLICY}),
    buildCodexArgs({role: 'arc_scouter', profile: codexProfile('arc_scouter'), worktree: '/w', resultPath: '/r', policy: DEFAULT_POLICY})];
  for (const args of lists) assert.ok(!args.some(a => a.includes(secret)));
  const digest = argsDigest(lists[0]);
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(digest, argsDigest([...lists[0]]));
  assert.notEqual(digest, argsDigest(lists[1]));
  assert.notEqual(argsDigest(['a', 'bc']), argsDigest(['ab', 'c']));
});

// Omitting isolation flags would start user or extension MCP servers in a bridge child.
for (const role of ROUTING_ROLES) test(`Gemini bridge arguments isolate MCP and extensions for ${role}`, () => {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const writing = ['arc_implementer', 'arc_tester'].includes(role);
  const args = buildGeminiArgs({role, model: 'gemini-test', sessionId, policyFile: '/policy/role.toml'});
  assert.deepEqual(args, ['-p', 'Follow the role instructions and task on stdin.', '-m', 'gemini-test', '-o', 'stream-json', '--session-id', sessionId,
    '--approval-mode', writing ? 'auto_edit' : 'plan', '--policy', '/policy/role.toml', ...(writing ? ['--sandbox'] : []),
    '-e', 'none', '--allowed-mcp-server-names', '__arc_none__']);
  assert.equal(args.includes('--resume'), false);
});

test('arc_architect bridge args equal arc_planner per platform', () => {
  for (const {key, platform, inputs} of bridgeArgsCases()) {
    if (inputs.role !== 'arc_planner') continue;
    assert.deepEqual(buildBridgeArgs(platform, {...inputs, role: 'arc_architect'}), buildBridgeArgs(platform, inputs), key);
  }
});

test('claudeReadRule uses the //c/dir form on win32 and keeps the POSIX bytes elsewhere', () => {
  const {claudeReadRule} = codexArgs;
  assert.equal(claudeReadRule('C:\\Users\\alice\\.aws', 'dir', 'win32'), 'Read(//c/Users/alice/.aws/**)');
  assert.equal(claudeReadRule('D:\\Users\\alice\\.gitconfig', 'file', 'win32'), 'Read(//d/Users/alice/.gitconfig)');
  assert.equal(claudeReadRule('c:/Users/alice/.netrc', 'file', 'win32'), 'Read(//c/Users/alice/.netrc)');
  for (const unc of ['\\\\server\\share\\x', '//server/share/x', '\\Users\\alice', 'relative\\x']) {
    assert.throws(() => claudeReadRule(unc, 'file', 'win32'), {reasonCode: 'permission_scope_unverified'}, unc);
  }
  for (const platform of ['darwin', 'linux']) {
    assert.equal(claudeReadRule('/home/test/.aws', 'dir', platform), 'Read(//home/test/.aws/**)');
    assert.equal(claudeReadRule('/home/test/.gitconfig', 'file', platform), 'Read(//home/test/.gitconfig)');
  }
});

// ---- Windows sandbox policy arguments (spec 4.1, 4.4, 4.5, 4.8)
const PROFILE_ID = '0123456789abcdef0123456789abcdef';
const WIN_DISPATCH = '01234567-89ab-cdef-0123-456789abcdef';
const winLayout = {worktree: 'C:\\w', scratch: 'C:\\t\\s', denied: ['C:\\b', 'C:\\a', 'C:\\b'], profileId: PROFILE_ID};
const WINDOWS_KINDS = ['read-only', 'workspace', 'workspace-loopback'];
const windowsPass = {...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, GW1: 'pass', GW2: 'pass'}};
const settingArgs = values => values.flatMap(value => ['-c', value]);
const winCodexContext = (role, access = null, worktree = winLayout.worktree) => buildToolContext({
  platform: 'codex', role, dispatchId: WIN_DISPATCH, uid: 'S-1-5-21-1', userHome: 'C:\\Users\\u', homes: {codex: 'C:\\Users\\u\\.codex'},
  worktree, toolAccess: access, hostPlatform: 'win32', temp: {tmpdir: () => 'C:\\t', realpath: value => value, owned: () => true},
});
const winCodexInput = role => ({role, profile: codexProfile(role), worktree: winLayout.worktree, resultPath: 'C:\\r\\result.md',
  hostOs: 'win32', denied: winLayout.denied, profileId: PROFILE_ID, policy: windowsPass});
const SANDBOX_SETTING = /^(?:windows\.|sandbox_mode=|sandbox_workspace_write\.|default_permissions=|features\.|permissions\.)/;
const sandboxSettings = args => args.flatMap((arg, index) => args[index - 1] === '-c' && SANDBOX_SETTING.test(arg) ? [arg] : []);

test('windowsSandboxArgs matches spec 4.1', () => {
  const workspace = [
    'windows.sandbox="mxc"', 'default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"',
    'permissions.arc_bridge_0123456789abcdef0123456789abcdef.extends=":workspace"',
    String.raw`permissions.arc_bridge_0123456789abcdef0123456789abcdef.filesystem={"C:\\w\\.git"="read","C:\\w\\.codex"="read","C:\\a"="none","C:\\b"="none"}`,
  ];
  assert.deepEqual(codexArgs.windowsSandboxArgs('read-only', winLayout), settingArgs(['windows.sandbox="mxc"', 'sandbox_mode="read-only"']));
  assert.deepEqual(codexArgs.windowsSandboxArgs('workspace', winLayout), settingArgs(workspace));
  assert.deepEqual(codexArgs.windowsSandboxArgs('workspace-loopback', winLayout), settingArgs([
    'windows.sandbox="mxc"', 'default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"', 'features.network_proxy=true',
    'permissions.arc_bridge_0123456789abcdef0123456789abcdef.extends=":workspace"',
    String.raw`permissions.arc_bridge_0123456789abcdef0123456789abcdef.filesystem={"C:\\w\\.git"="read","C:\\w\\.codex"="read","C:\\a"="none","C:\\b"="none"}`,
    'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.enabled=true',
    'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.domains={"127.0.0.1"="allow"}',
    'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.allow_local_binding=true',
    String.raw`permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.unix_sockets={"C:\\t\\s\\sock"="allow"}`,
  ]));
  assert.throws(() => codexArgs.windowsSandboxArgs('danger-full-access', winLayout), /sandbox kind/i);
});

test('windowsSandboxArgs refuses a malformed profile id', () => {
  const malformed = ['', null, undefined, PROFILE_ID.toUpperCase(), PROFILE_ID.slice(1), PROFILE_ID + '0', WIN_DISPATCH, PROFILE_ID + '\n'];
  for (const profileId of malformed) {
    for (const kind of WINDOWS_KINDS) assert.throws(() => codexArgs.windowsSandboxArgs(kind, {...winLayout, profileId}), /profile id/i, `${kind} ${profileId}`);
    for (const role of ['arc_implementer', 'arc_tester']) {
      assert.throws(() => buildCodexArgs({...winCodexInput(role), toolContext: winCodexContext(role), profileId}), /profile id/i, `${role} ${profileId}`);
    }
  }
  const {profileId, ...withoutId} = winCodexInput('arc_tester');
  assert.throws(() => buildCodexArgs({...withoutId, toolContext: winCodexContext('arc_tester')}), /profile id/i);
});

test('the G1 probe measures the same policy arguments', () => {
  for (const kind of WINDOWS_KINDS) {
    for (const denied of [[], winLayout.denied]) {
      const layout = {...winLayout, denied};
      assert.deepEqual(codexArgs.windowsSandboxArgs(kind, layout), policyArgs(kind, layout), kind);
    }
  }
});

test('windowsSandboxRequest covers every role', () => {
  const writers = ['arc_implementer', 'arc_tester'];
  const requestFor = (platform, role, grants, hostOs = 'win32') => codexArgs.windowsSandboxRequest({platform, role, grants, hostOs});
  const grantsOf = network => ({network, domains: network === 'domains' ? ['example.com'] : [], unixSockets: [], paths: [], services: [], envPresets: [], mechanisms: []});
  for (const role of ROUTING_ROLES) {
    const writer = writers.includes(role), grants = writer ? grantsOf('loopback') : null;
    for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
      for (const hostOs of ['darwin', 'linux']) assert.equal(requestFor(platform, role, grants, hostOs), null, `${platform} ${role} ${hostOs}`);
    }
    for (const platform of ['gemini', 'grok', ...(writer ? [] : ['claude'])]) assert.equal(requestFor(platform, role, grants), null, `${platform} ${role}`);
    if (!writer) {
      const {args, ...fields} = requestFor('codex', role, null);
      assert.deepEqual(fields, {kind: 'read-only', commandTool: false, sandboxCli: 'codex', minCliVersion: null}, role);
      assert.deepEqual(args(winLayout), codexArgs.windowsSandboxArgs('read-only', winLayout), role);
    }
  }
  for (const role of writers) {
    for (const [platform, commandTool, minCliVersion] of [['codex', false, null], ['claude', true, '2.1.358']]) {
      for (const [network, kind] of [[null, 'workspace'], ['loopback', 'workspace-loopback']]) {
        const {args, ...fields} = requestFor(platform, role, grantsOf(network));
        assert.deepEqual(fields, {kind, commandTool, sandboxCli: 'codex', minCliVersion}, `${platform} ${role} ${network}`);
        assert.deepEqual(args(winLayout), codexArgs.windowsSandboxArgs(kind, winLayout));
      }
      for (const grants of [null, grantsOf('domains'), grantsOf('full'), grantsOf(undefined)]) {
        assert.throws(() => requestFor(platform, role, grants), {reasonCode: 'permission_scope_unverified'}, `${platform} ${role} ${grants?.network}`);
      }
    }
  }
});

test('win32 Codex arguments carry the shared sandbox arguments in order', () => {
  for (const role of ROUTING_ROLES) {
    const writer = ['arc_implementer', 'arc_tester'].includes(role);
    const variants = writer ? [['workspace', null], ['workspace-loopback', toolAccess({network: 'loopback'})]] : [['read-only', null]];
    for (const [kind, access] of variants) {
      for (const threadId of [null, 'tid-1']) {
        const toolContext = winCodexContext(role, access);
        const args = buildCodexArgs({...winCodexInput(role), toolContext, threadId});
        const shared = codexArgs.windowsSandboxArgs(kind, {...winLayout, scratch: writer ? toolContext.scratch : winLayout.scratch});
        assert.deepEqual(settingArgs(sandboxSettings(args)), shared, `${role} ${kind} ${threadId}`);
        assert.equal(args[args.indexOf('-c') + 1], 'windows.sandbox="mxc"');
        const prefix = [...(role === 'arc_scouter' ? ['--search'] : []), 'exec', ...(threadId ? ['resume', threadId, '--json'] : ['--json', '-C', 'C:\\w'])];
        assert.deepEqual(args.slice(0, prefix.length + 1), [...prefix, '-c']);
        // Everything else keeps the macOS order.
        const others = values => values.filter((arg, index) => !SANDBOX_SETTING.test(arg) && !(arg === '-c' && SANDBOX_SETTING.test(values[index + 1] ?? '')));
        const darwin = buildCodexArgs({...winCodexInput(role), hostOs: 'darwin', worktree: '/w', resultPath: '/result', toolContext: toolContext && {...toolContext, worktree: '/w'}, threadId});
        assert.deepEqual(others(args), others(darwin).map(arg => arg === '/w' ? 'C:\\w' : arg === '/result' ? 'C:\\r\\result.md' : arg));
        if (writer) for (const name of ['TEMP', 'TMP']) assert.ok(args.includes(`shell_environment_policy.set.${name}=${JSON.stringify(toolContext.scratch)}`));
      }
    }
  }
});

test('win32 Codex writer never uses workspace-write', () => {
  for (const role of ['arc_implementer', 'arc_tester']) {
    for (const access of [null, toolAccess({network: 'loopback'})]) {
      const args = buildCodexArgs({...winCodexInput(role), toolContext: winCodexContext(role, access)});
      assert.ok(!args.includes('sandbox_mode="workspace-write"'));
      assert.ok(!args.some(arg => arg.startsWith('sandbox_workspace_write.')));
      assert.ok(args.includes(`default_permissions="arc_bridge_${PROFILE_ID}"`));
    }
    for (const toolContext of [null, undefined]) {
      assert.throws(() => buildCodexArgs({...winCodexInput(role), toolContext}), {reasonCode: 'permission_scope_unverified'});
    }
    assert.throws(() => buildCodexArgs({...winCodexInput(role), toolContext: winCodexContext(role, toolAccess({network: 'domains', domains: ['example.com']}))}),
      {reasonCode: 'permission_scope_unverified'});
  }
});

const WINDOWS_HELD_ROLES = [...ROUTING_ROLES.map(role => ['codex', role]), ['claude', 'arc_implementer'], ['claude', 'arc_tester']];
const unmeasuredMessage = label => `Delegating this role to ${label} on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.`;

test('platformSandboxHold orders gate and build checks', () => {
  const hold = (platform, role, osRelease, policy) => codexArgs.platformSandboxHold({platform, role, hostOs: 'win32', osRelease, policy});
  for (const [platform, role] of WINDOWS_HELD_ROLES) {
    const unmeasured = {reasonCode: 'platform_sandbox_unmeasured', message: unmeasuredMessage(platform === 'codex' ? 'Codex' : 'Claude')};
    for (const osRelease of [undefined, '10.0.19045', '10.0.26200']) assert.deepEqual(hold(platform, role, osRelease, windowsClosed), unmeasured, `${platform} ${role} ${osRelease}`);
    for (const osRelease of ['10.0.19045', '10.0.26099', 'unknown', '', '10.0', '26200', '10.0.26200-x']) {
      assert.deepEqual(hold(platform, role, osRelease, windowsPass),
        {reasonCode: 'windows_sandbox_unsupported', message: dispatchPolicy.reason('windows_sandbox_unsupported').releaseCondition}, `${platform} ${role} ${osRelease}`);
    }
    for (const osRelease of ['10.0.26100', '10.0.26200']) assert.equal(hold(platform, role, osRelease, windowsPass), null, `${platform} ${role} ${osRelease}`);
  }
  // Each gate opens its own platform only.
  const only = gate => ({...windowsClosed, gates: {...windowsClosed.gates, [gate]: 'pass'}});
  assert.equal(hold('codex', 'arc_tester', '10.0.26200', only('GW1')), null);
  assert.equal(hold('claude', 'arc_tester', '10.0.26200', only('GW1')).reasonCode, 'platform_sandbox_unmeasured');
  assert.equal(hold('claude', 'arc_tester', '10.0.26200', only('GW2')), null);
  assert.equal(hold('codex', 'arc_tester', '10.0.26200', only('GW2')).reasonCode, 'platform_sandbox_unmeasured');
  for (const [platform, roles] of [['grok', ROUTING_ROLES], ['gemini', ['arc_implementer', 'arc_tester']]]) {
    for (const role of roles) assert.equal(hold(platform, role, '10.0.26200', windowsPass).reasonCode, 'platform_sandbox_unmeasured', `${platform} ${role}`);
  }
});

test('Windows gate values other than pass stay held', () => {
  const hold = (platform, gates) => codexArgs.platformSandboxHold({platform, role: 'arc_tester', hostOs: 'win32', osRelease: '10.0.26200', policy: {...DEFAULT_POLICY, gates}});
  for (const [platform, gate] of [['codex', 'GW1'], ['claude', 'GW2']]) {
    assert.equal(DEFAULT_POLICY.gates[gate], 'pass');
    assert.equal(hold(platform, {[gate]: 'pass'}), null);
    for (const value of ['approval', 'conditional', 'unmeasured', 'PASS', true, undefined, null]) {
      assert.equal(hold(platform, {...windowsPass.gates, [gate]: value})?.reasonCode, 'platform_sandbox_unmeasured', `${gate} ${value}`);
    }
    assert.equal(hold(platform, {})?.reasonCode, 'platform_sandbox_unmeasured');
    // A policy without gates uses the recorded results.
    assert.equal(hold(platform, undefined), null);
  }
});

// Outside Windows the verified Temp root has no real counterpart, so stand in for the two native calls behind it.
function windowsTemp(t) {
  if (process.platform === 'win32') return;
  const native = loadRuntimeNative(), realpath = realpathSync.native, temp = tmpdir();
  t.mock.method(realpathSync, 'native', value => value === temp ? 'C:\\t' : realpath(value));
  t.mock.method(native, 'openRoot', () => openSync(temp, 'r'));
  const owner = Object.getOwnPropertyDescriptor(native, 'ownerIsCurrentUser');
  Object.defineProperty(native, 'ownerIsCurrentUser', {value: () => true, configurable: true});
  t.after(() => owner ? Object.defineProperty(native, 'ownerIsCurrentUser', owner) : delete native.ownerIsCurrentUser);
}

async function codexInvocations(t) {
  const f = await createRoutingFixture(t, {hostPlatform: 'claude', roles: Object.fromEntries(ROUTING_ROLES.map(role => [role, 'codex']))});
  await f.cli('codex', {version: 'codex-cli 0.180.0'});
  const build = async ({role = 'arc_tester', dispatchId = WIN_DISPATCH, toolAccess: access, ...extra} = {}) => {
    const profile = await fs.readFile(path.join(f.codexHome, 'agents', `arc-routing-${role.slice('arc_'.length)}.toml`));
    return buildBridgeInvocation({
      lease: {version: 2, role, route: 'bridge', hostPlatform: 'claude', targetPlatform: 'codex', segment: 0, dispatchId, sessionId: null, ...(access ? {toolAccess: access} : {}),
        profileHash: 'sha256:' + createHash('sha256').update(profile).digest('hex')},
      config: f.config, homes: f.homes, worktree: f.cwd, resultPath: path.join(f.base, 'result'), userHome: f.userHome, env: f.env,
      policy: windowsPass, hostOs: 'win32', windowsSandbox: {osRelease: '10.0.26200'}, ...extra,
    });
  };
  return {f, build};
}

test('win32 dispatches use their own profile name', async t => {
  windowsTemp(t);
  const {build} = await codexInvocations(t);
  const first = await build(), again = await build();
  assert.ok(first.args.includes('default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"'));
  assert.equal(first.argsDigest, again.argsDigest);
  const other = await build({dispatchId: 'fedcba98-7654-3210-fedc-ba9876543210'});
  assert.ok(other.args.includes('default_permissions="arc_bridge_fedcba9876543210fedcba9876543210"'));
  assert.notEqual(other.argsDigest, first.argsDigest);
  await assert.rejects(build({dispatchId: 'not-a-dispatch-id'}), {reasonCode: 'permission_scope_unverified'});
  const access = {network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: []};
  const darwin = await build({hostOs: 'darwin', toolAccess: access});
  assert.ok(darwin.args.includes('default_permissions="arc_bridge"'));
  assert.ok(darwin.args.every(arg => !arg.includes('arc_bridge_') && !arg.startsWith('windows.')));
});

test('win32 Codex invocation holds behind a closed gate and records the measured sandbox types', async t => {
  windowsTemp(t);
  const {build} = await codexInvocations(t);
  for (const role of ROUTING_ROLES) {
    await assert.rejects(build({role, policy: windowsClosed}), {reasonCode: 'platform_sandbox_unmeasured', message: unmeasuredMessage('Codex')}, role);
    await assert.rejects(build({role, windowsSandbox: {osRelease: '10.0.19045'}}), {reasonCode: 'windows_sandbox_unsupported'}, role);
    const writer = ['arc_implementer', 'arc_tester'].includes(role);
    const invocation = await build({role});
    assert.equal((await build({role, policy: undefined})).argsDigest, invocation.argsDigest, role);
    assert.equal(invocation.expected.sandboxMode, writer ? 'workspace-write' : 'read-only', role);
    assert.equal(invocation.expected.approvalPolicy, 'never');
    assert.equal(invocation.args[invocation.args.indexOf('-c') + 1], 'windows.sandbox="mxc"', role);
  }
});

test('win32 Codex invocations turn off every registered ARC server', async t => {
  windowsTemp(t);
  const {f, build} = await codexInvocations(t);
  const off = {arc: 'mcp_servers.arc.enabled=false', 'arc-pair': 'mcp_servers.arc-pair.enabled=false'};
  for (const names of [[], ['arc'], ['arc-pair'], ['arc', 'arc-pair']]) {
    for (const config of [names.map(name => `[mcp_servers.${name}]\ncommand = "node"\n`).join(''), `mcp_servers = { ${names.map(name => `${name} = { command = "node" }`).join(', ')} }\n`]) {
      await fs.writeFile(path.join(f.codexHome, 'config.toml'), config);
      for (const role of ROUTING_ROLES) {
        const {args} = await build({role});
        assert.deepEqual(args.filter(arg => arg.startsWith('mcp_servers.')), names.map(name => off[name]), `${role} ${config}`);
      }
    }
  }
});

test('win32 Codex writers cannot read the credentials that exist', async t => {
  windowsTemp(t);
  const {f, build} = await codexInvocations(t);
  const denied = args => args.flatMap(arg => {
    const table = /^permissions\.arc_bridge_[0-9a-f]{32}\.filesystem=\{(.*)\}$/.exec(arg);
    return table ? [...table[1].matchAll(/("(?:[^"\\]|\\.)*")="none"/g)].map(match => JSON.parse(match[1])) : [];
  });
  const claude = path.join(f.userHome, '.claude', '.credentials.json'), codex = path.join(f.codexHome, 'auth.json');
  for (const file of [claude, codex]) await fs.rm(file, {force: true});
  assert.deepEqual(denied((await build()).args), []);
  await fs.writeFile(codex, '{}');
  assert.deepEqual(denied((await build()).args), [codex]);
  await fs.mkdir(path.dirname(claude), {recursive: true});
  await fs.writeFile(claude, '{}');
  for (const role of ['arc_implementer', 'arc_tester']) assert.deepEqual(denied((await build({role})).args), [claude, codex].sort(), role);
  for (const options of [{role: 'arc_reviewer'}, {hostOs: 'darwin'}]) {
    const {args} = await build(options);
    assert.ok(args.every(arg => !arg.includes('="none"')), JSON.stringify(options));
  }
});

test('win32 Codex command lines fit the Windows limit', async t => {
  const f = await createRoutingFixture(t, {hostPlatform: 'codex'});
  const worktree = 'C:\\' + 'w'.repeat(117);
  assert.equal(worktree.length, 120);
  const resultPath = path.win32.join(worktree, '.git\\arc\\workflows', 'w'.repeat(40), 'dispatches', WIN_DISPATCH, 'segments\\10\\result.txt');
  const lengths = {};
  for (const role of ROUTING_ROLES) {
    const profile = parseCompositeProfile('codex', await fs.readFile(path.join(f.codexHome, 'agents', `arc-routing-${role.slice('arc_'.length)}.toml`)));
    const args = buildCodexArgs({...winCodexInput(role), profile, worktree, resultPath, threadId: null, arcMcpRegistered: true,
      toolContext: winCodexContext(role, ['arc_implementer', 'arc_tester'].includes(role) ? toolAccess({network: 'loopback'}) : null, worktree),
      denied: ['C:\\Users\\somebody\\.claude\\.credentials.json', 'C:\\Users\\somebody\\.codex\\auth.json']});
    const command = launcherInvocation({launcher: 'C:\\Users\\somebody\\AppData\\Roaming\\npm\\node_modules\\arc\\prebuilds\\win32-x64\\arc-launcher.exe',
      jobName: 'Local\\arc-' + 'j'.repeat(80), noWindow: true, file: 'C:\\Program Files\\nodejs\\node.exe',
      args: ['C:\\Users\\somebody\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js', ...args]});
    lengths[role] = windowsCommandLineLength(command.file, command.args);
  }
  t.diagnostic(JSON.stringify(lengths));
  assert.equal(WINDOWS_COMMAND_LINE_LIMIT, 32000);
  for (const [role, length] of Object.entries(lengths)) assert.ok(length <= WINDOWS_COMMAND_LINE_LIMIT, `${role} ${length}`);
});

// ---- Windows Claude writers (spec 4.6, 4.8)
const WRITERS = ['arc_implementer', 'arc_tester'];
const winClaudeContext = (role, access = null, worktree = 'C:\\w') => buildToolContext({
  platform: 'claude', role, dispatchId: WIN_DISPATCH, uid: 'S-1-5-21-1', userHome: 'C:\\u', homes: {claude: 'C:\\u\\.claude'},
  worktree, toolAccess: access, hostPlatform: 'win32', temp: {tmpdir: () => 'C:\\t', realpath: value => value, owned: () => true},
});
const MCP_CONFIG = 'C:\\w\\.git\\arc\\bridge-shell.mcp.json';
const winClaudeInput = (role, access) => ({role, profile: claudeProfile(role), policy: windowsPass, hostOs: 'win32', mcpConfigPath: MCP_CONFIG,
  claudeHome: 'C:\\u\\.claude', toolContext: winClaudeContext(role, access)});
const WINDOWS_GUIDANCE = String.raw`# Windows command tool
- Bash is not available in this session. Run every command with the ~mcp__bridge_shell__run~ tool. It runs inside a sandbox: only the worktree, ~C:\t\arc-bridge-01234567~ and TEMP are writable, ~.git~ and ~.codex~ are read-only, and external hosts are unreachable. 127.0.0.1 is reachable only when this dispatch grants loopback.
- TEMP is private to one command and is deleted when that command ends. Put files that a later command needs under ~C:\t\arc-bridge-01234567~.
- Pass exactly one of ~argv~ (an array, no shell) or ~command~ with ~shell~ (~powershell~ by default, or ~cmd~). Windows PowerShell 5.1 has no ~&&~; use ~shell: "cmd"~ for it.
- Call npm and npx as ~npm.cmd~ and ~npx.cmd~ in PowerShell, or use ~shell: "cmd"~.
- Git Bash and other msys programs do not start in this sandbox. Run Git as ~git.exe~. Report a check that needs Bash as a host-only environment constraint.
- PowerShell reports a failed native command as exit code 1. Use ~argv~, or end with ~exit $LASTEXITCODE~, when the exact code matters.
- CLI home folders such as ~~/.claude~ are unreadable from commands. Use the Read tool for ARC references.`
  .replace('~~/.claude~', '`~/.claude`').replaceAll(/~(?!\/)/g, '`');

test('win32 Claude writers use restricted mode and the command tool', () => {
  const settings = '{"permissions":{"allow":["Read(//c/u/.claude/skills/arc/**)"],"deny":["Edit(./.git/**)","Edit(./.codex/**)","Edit(//c/u/.claude/skills/arc/**)"]}}';
  for (const [role, tools, mode] of [['arc_implementer', 'Read,Grep,Glob,Write,Edit', 'acceptEdits'], ['arc_tester', 'Read,Grep,Glob', 'default']]) {
    assert.ok(claudeProfile(role).tools.includes('Bash'));
    for (const access of [null, toolAccess({network: 'loopback'})]) {
      const expected = ['-p', '--restricted', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--effort', 'low',
        '--append-system-prompt', `Be careful.\nLine two.\n\n${WINDOWS_GUIDANCE}`, '--tools', tools, '--permission-mode', mode,
        '--allowedTools', 'mcp__bridge_shell__run', '--add-dir', 'C:\\u\\.claude\\skills\\arc', '--settings', settings, '--strict-mcp-config', '--mcp-config', MCP_CONFIG];
      assert.deepEqual(buildClaudeArgs(winClaudeInput(role, access)), expected, role);
      assert.deepEqual(buildClaudeArgs({...winClaudeInput(role, access), sessionId: 'abc-123'}), [...expected, '--resume', 'abc-123'], role);
    }
  }
});

test('win32 Claude writers leave out the pair tools', () => {
  for (const role of WRITERS) {
    const input = winClaudeInput(role), tools = [...input.profile.tools, 'mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait'];
    assert.deepEqual(buildClaudeArgs({...input, profile: {...input.profile, tools}}), buildClaudeArgs(input), role);
  }
});

test('win32 Claude writer settings hold only permission rules', () => {
  for (const role of WRITERS) {
    assert.deepEqual(JSON.parse(flagValue(buildClaudeArgs(winClaudeInput(role)), '--settings')),
      {permissions: {allow: ['Read(//c/u/.claude/skills/arc/**)'], deny: ['Edit(./.git/**)', 'Edit(./.codex/**)', 'Edit(//c/u/.claude/skills/arc/**)']}}, role);
  }
});

test('win32 Claude writers open the ARC references only together with the rule that denies writing there', () => {
  const missing = () => { throw Object.assign(Error('missing'), {code: 'ENOENT'}); };
  const cases = [
    ['C:\\u\\.claude', missing, ['//c/u/.claude/skills/arc']],
    ['D:\\homes\\kim\\.claude', value => value, ['//d/homes/kim/.claude/skills/arc']],
    // An 8.3 name and a junction: the folder that is really opened is denied as well.
    ['C:\\Users\\SOMEBO~1\\.claude', value => value.replace('SOMEBO~1', 'somebody'), ['//c/Users/SOMEBO~1/.claude/skills/arc', '//c/Users/somebody/.claude/skills/arc']],
    ['C:\\u\\.claude', () => 'D:\\store\\arc', ['//c/u/.claude/skills/arc', '//d/store/arc']],
  ];
  for (const role of WRITERS) for (const sessionId of [null, 'abc-123']) for (const [claudeHome, realpath, folders] of cases) {
    const label = `${role} ${sessionId} ${claudeHome}`;
    const args = buildClaudeArgs({...winClaudeInput(role), sessionId, claudeHome, realpath});
    const at = args.indexOf('--add-dir');
    assert.ok(at > 0 && args.lastIndexOf('--add-dir') === at, label);
    assert.equal(args[at + 1], claudeHome + '\\skills\\arc', label);
    // The option takes several values, so an option must follow its one folder.
    assert.match(args[at + 2], /^--/, label);
    assert.deepEqual(JSON.parse(flagValue(args, '--settings')).permissions.deny, ['Edit(./.git/**)', 'Edit(./.codex/**)', ...folders.map(name => `Edit(${name}/**)`)], label);
  }
  // A real folder that no rule can name, or that cannot be read, must not be opened.
  for (const realpath of [() => '\\\\server\\share\\arc', () => { throw Object.assign(Error('denied'), {code: 'EPERM'}); }]) {
    assert.throws(() => buildClaudeArgs({...winClaudeInput('arc_implementer'), realpath}), {reasonCode: 'permission_scope_unverified'});
  }
});

test('win32 Claude writers hold when a rule could read the references folder as a pattern', () => {
  const same = value => value;
  for (const role of WRITERS) for (const sessionId of [null, 'abc-123']) {
    const build = (claudeHome, realpath) => buildClaudeArgs({...winClaudeInput(role), sessionId, claudeHome, realpath});
    for (const name of ['data[1]', 'a[b', 'a]b', '{a,b}', 'a{b', 'a}b', 'a*b', 'a?b']) {
      const label = `${role} ${sessionId} ${name}`;
      assert.throws(() => build(`D:\\${name}\\.claude`, same), {reasonCode: 'permission_scope_unverified'}, `${label} written`);
      assert.throws(() => build('C:\\u\\.claude', () => `D:\\${name}\\claude\\skills\\arc`), {reasonCode: 'permission_scope_unverified'}, `${label} real`);
    }
    // Claude Code 2.1.358 matches these names literally.
    for (const name of ['Kim (work)', 'a(b', 'a)b', 'KIMYUN~1', '!a', 'a!b', '#a', '$HOME', '%USERPROFILE%', '@(a)', "a'b", 'a&b', 'a,b', 'a^b', '김윤호']) {
      const deny = JSON.parse(flagValue(build('C:\\u\\.claude', () => `D:\\${name}\\arc`), '--settings')).permissions.deny;
      assert.deepEqual(deny.slice(2), ['Edit(//c/u/.claude/skills/arc/**)', `Edit(//d/${name}/arc/**)`], name);
      assert.doesNotThrow(() => build(`D:\\${name}\\.claude`, same), name);
    }
  }
});

test('the Windows guidance is appended only for win32 Claude writers', () => {
  assert.equal(codexArgs.WINDOWS_COMMAND_TOOL_GUIDANCE.replaceAll('<S>', 'C:\\t\\arc-bridge-01234567'), WINDOWS_GUIDANCE);
  for (const role of ROUTING_ROLES) {
    for (const hostOs of ['win32', 'darwin', 'linux']) {
      const windowsWriter = hostOs === 'win32' && WRITERS.includes(role);
      const args = buildClaudeArgs({...winClaudeInput(role), hostOs, ...(windowsWriter ? {} : {toolContext: null})});
      assert.equal(flagValue(args, '--append-system-prompt'), 'Be careful.\nLine two.' + (windowsWriter ? `\n\n${WINDOWS_GUIDANCE}` : ''), `${role} ${hostOs}`);
    }
  }
  // A scratch path is text, not a replacement pattern.
  const context = {...winClaudeContext('arc_tester'), scratch: 'C:\\$&\\$`'};
  assert.ok(flagValue(buildClaudeArgs({...winClaudeInput('arc_tester'), toolContext: context}), '--append-system-prompt').includes('needs under `C:\\$&\\$``.'));
});

test('a win32 Claude writer without its command tool inputs throws', () => {
  for (const role of WRITERS) {
    for (const missing of [{mcpConfigPath: null}, {mcpConfigPath: undefined}, {mcpConfigPath: ''}, {mcpConfigPath: 'bridge-shell.mcp.json'}, {claudeHome: null}, {claudeHome: undefined}, {claudeHome: ''},
      {claudeHome: '\\\\server\\share\\.claude'}, {toolContext: null}]) {
      assert.throws(() => buildClaudeArgs({...winClaudeInput(role), ...missing}), `${role} ${JSON.stringify(missing)}`);
    }
    assert.throws(() => buildClaudeArgs(winClaudeInput(role, toolAccess({network: 'domains', domains: ['example.com']}))), {reasonCode: 'permission_scope_unverified'}, role);
  }
});

test('other Claude configurations keep their arguments', () => {
  const unused = {mcpConfigPath: MCP_CONFIG, claudeHome: 'C:\\u\\.claude'};
  const {combinations} = readBridgeArgsGolden();
  for (const {key, platform, inputs} of bridgeArgsCases()) {
    if (platform !== 'claude') continue;
    const expected = [...combinations[key]];
    // The golden JSON is older than the web tools of the Scouter (bridge-args-golden.test.mjs).
    if (inputs.role === 'arc_scouter') expected.splice(expected.indexOf('--permission-mode') + 2, 0, '--allowedTools', 'WebFetch,WebSearch');
    for (const hostOs of ['darwin', 'linux', 'win32']) assert.deepEqual(buildClaudeArgs({...inputs, ...unused, hostOs}), expected, `${key} ${hostOs}`);
  }
  for (const role of WRITERS) {
    const input = {role, profile: claudeProfile(role), toolContext: claudeContext(role)};
    const darwin = buildClaudeArgs({...input, hostOs: 'darwin'});
    assert.deepEqual(darwin, ['-p', '--safe-mode', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--effort', 'low',
      '--append-system-prompt', 'Be careful.\nLine two.', '--tools', CLAUDE_TOOLS[role].join(','), '--permission-mode', role === 'arc_implementer' ? 'acceptEdits' : 'default',
      '--settings', JSON.stringify({...d2Prime, env: Object.fromEntries(input.toolContext.env)}), '--strict-mcp-config']);
    for (const hostOs of ['darwin', 'linux']) assert.deepEqual(buildClaudeArgs({...input, ...unused, hostOs}), darwin, `${role} ${hostOs}`);
  }
});

test('win32 Claude invocations name the command tool of their own segment', async t => {
  windowsTemp(t);
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: Object.fromEntries([...WRITERS, 'arc_planner'].map(role => [role, 'claude']))});
  await f.cli('claude', {version: '2.1.358 (Claude Code)'});
  // Outside Windows the fixture home has no drive letter, so stand in for one where the rule is built.
  if (process.platform !== 'win32') {
    const join = path.win32.join;
    t.mock.method(path.win32, 'join', (first, ...rest) => join(first.startsWith('/') ? 'C:' + first : first, ...rest));
  }
  const build = async (role, {segment = 0, ...extra} = {}) => {
    const profile = await fs.readFile(path.join(f.claudeHome, 'agents', `arc-routing-${role.slice('arc_'.length)}.md`));
    return buildBridgeInvocation({
      lease: {version: 2, role, route: 'bridge', hostPlatform: 'codex', targetPlatform: 'claude', segment, dispatchId: WIN_DISPATCH, sessionId: segment ? 'session-1' : null,
        profileHash: 'sha256:' + createHash('sha256').update(profile).digest('hex')},
      config: f.config, homes: f.homes, worktree: f.cwd, resultPath: path.join(f.base, 'segments', String(segment), 'result.md'), userHome: f.userHome, env: f.env,
      policy: windowsPass, hostOs: 'win32', windowsSandbox: {osRelease: '10.0.26200'}, ...extra,
    });
  };
  for (const role of WRITERS) {
    await assert.rejects(build(role, {policy: windowsClosed}), {reasonCode: 'platform_sandbox_unmeasured'}, role);
    assert.equal((await build(role, {policy: undefined})).argsDigest, (await build(role)).argsDigest, role);
    for (const segment of [0, 1]) {
      const invocation = await build(role, {segment}), again = await build(role, {segment});
      const tools = flagValue(invocation.args, '--tools').split(',');
      assert.deepEqual(tools, CLAUDE_TOOLS[role].filter(tool => tool !== 'Bash'));
      assert.equal(flagValue(invocation.args, '--mcp-config'), path.join(f.base, 'segments', String(segment), 'bridge-shell.mcp.json'));
      assert.deepEqual(invocation.expected, {model: 'haiku', effort: 'low', tools: [...tools, COMMAND_TOOL_NAME], mcpTools: [COMMAND_TOOL_NAME],
        permissionMode: ROLE_BRIDGE_PERMISSIONS.claude[role].permissionMode});
      assert.ok(!invocation.expected.tools.includes('Bash') && !invocation.args.includes('--safe-mode'));
      assert.equal(invocation.args.includes('--resume'), segment === 1);
      assert.equal(invocation.argsDigest, again.argsDigest);
    }
  }
  const reader = await build('arc_planner');
  assert.ok(!Object.hasOwn(reader.expected, 'mcpTools') && reader.args.includes('--safe-mode') && !reader.args.includes('--mcp-config'));
});

test('win32 Claude writer command lines fit the Windows limit', async t => {
  const f = await createRoutingFixture(t, {hostPlatform: 'claude'});
  const worktree = 'C:\\' + 'w'.repeat(117), home = 'C:\\Users\\somebody';
  assert.equal(worktree.length, 120);
  const mcpConfigPath = path.win32.join(worktree, '.git\\arc\\workflows', 'w'.repeat(40), 'dispatches', WIN_DISPATCH, 'segments\\10\\bridge-shell.mcp.json');
  const lengths = {};
  for (const role of WRITERS) {
    const profile = parseCompositeProfile('claude', await fs.readFile(path.join(f.claudeHome, 'agents', `arc-routing-${role.slice('arc_'.length)}.md`)));
    const args = buildClaudeArgs({...winClaudeInput(role, toolAccess({network: 'loopback'})), profile, mcpConfigPath, claudeHome: home + '\\.claude',
      sessionId: WIN_DISPATCH, toolContext: {...winClaudeContext(role, toolAccess({network: 'loopback'}), worktree), scratch: home + '\\AppData\\Local\\Temp\\arc-bridge-01234567'}});
    const command = launcherInvocation({launcher: home + '\\AppData\\Roaming\\npm\\node_modules\\arc\\prebuilds\\win32-x64\\arc-launcher.exe',
      jobName: 'Local\\arc-' + 'j'.repeat(80), noWindow: true, file: 'C:\\Program Files\\nodejs\\node.exe',
      args: [home + '\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js', ...args]});
    lengths[role] = windowsCommandLineLength(command.file, command.args);
  }
  t.diagnostic(JSON.stringify(lengths));
  for (const [role, length] of Object.entries(lengths)) assert.ok(length <= WINDOWS_COMMAND_LINE_LIMIT, `${role} ${length}`);
});
