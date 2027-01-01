import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs, {statSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {mcpPaths, readMcpConfig, writeMcpConfig} from '../../lib/mcp/config.mjs';
import {compositeContext} from './fixtures/install-mode.mjs';
import {executeOperation, prepareOperation} from '../../lib/management/operations.mjs';
import {installerRegistryOf} from '../../lib/platforms/index.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {isPrivate} from '../../lib/safe-fs/private-dir.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const version = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'))).version;
const loadStep = () => import('../../lib/management/mcp.mjs');
const PAIR_RULES = ['mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait'];
const CLAUDE_PAIR_ROW = 'MCP: Claude arc-pair registered; pair_send and pair_wait added to permissions.allow';
const CODEX_PAIR_ROW = 'MCP: Codex arc-pair registered; pair_send and pair_wait run without an approval prompt';


const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const MODEL_FILES = installerRegistryOf().byAnchorOrder().map(({payloadPrefix}) => `${payloadPrefix}/skill/models.toml`);

// True when the file or folder carries the current-user-only DACL (win32).
function isPrivatePath(target) {
  const root = openRoot(path.dirname(target));
  try {
    const name = path.basename(target);
    const handle = statSync(target).isDirectory() ? root.openDir(name) : root.openFile(name);
    try { return isPrivate(handle); } finally { handle.close(); }
  } finally { root.close(); }
}

// win32 cannot delete a native addon that this process loaded from a server copy.
async function removeHome(directory) {
  try {
    await removeTree(directory);
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
  }
}

function miniPackage(t, {version = '1.0.0', files = {}} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mini-')));
  t.after(() => removeTree(base));
  const root = path.join(base, 'arc 패키지');
  const content = {
    'package.json': JSON.stringify({name: 'arc', version}),
    'lib/mcp/server.mjs': 'export const startArcMcpServer = () => {};\n',
    'lib/mcp/pair-server.mjs': 'export const startPairServer = () => {};\n',
    'lib/a.mjs': 'export const a = 1;\n',
    ...files,
  };
  const lines = [];
  for (const [name, text] of Object.entries(content)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
    lines.push(sha256(text) + '  ' + name);
  }
  for (const name of MODEL_FILES) {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), 'models\n');
  }
  const writeManifest = manifestLines => fs.writeFileSync(path.join(root, 'MANIFEST.sha256'), manifestLines.map(line => line + '\n').join(''));
  writeManifest(lines);
  return {root, lines, writeManifest};
}

function treeOf(directory) {
  const entries = [];
  const walk = (current, relative) => {
    const stat = fs.lstatSync(current);
    const mode = stat.mode & 0o777;
    if (stat.isDirectory()) {
      entries.push({path: relative, kind: 'dir', mode});
      for (const name of fs.readdirSync(current)) walk(path.join(current, name), relative ? relative + '/' + name : name);
    } else if (stat.isSymbolicLink()) {
      entries.push({path: relative, kind: 'link', mode, target: fs.readlinkSync(current)});
    } else {
      entries.push({path: relative, kind: 'file', mode, sha: sha256(fs.readFileSync(current))});
    }
  };
  walk(directory, '');
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

const repoManifestFiles = () => fs.readFileSync(path.join(packageRoot, 'MANIFEST.sha256'), 'utf8')
  .split('\n').filter(Boolean).map(line => line.slice(66));

function fixture(t, {health = 200, installed = ['claude', 'codex']} = {}) {
  const userHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-lifecycle-')));
  t.after(() => removeHome(userHome));
  const context = {userHome, packageRoot, cwd: userHome, env: {HOME: userHome, PATH: '/usr/bin', ARC_BRIDGE_CHILD: '1'}};
  const paths = mcpPaths(userHome);
  const unit = path.join(userHome, 'Library/LaunchAgents/dev.arc.mcp.plist');
  const codex = path.join(userHome, '.codex/config.toml');
  const calls = [];
  let claudeUrl;
  let claudeRemoveFails = false;
  let claudePair;
  const pairFailures = {};
  let loaded = false;
  let disabled = false;
  const run = async (file, args, {input} = {}) => {
    calls.push([file, ...args.slice(0, 3)]);
    if (file === 'launchctl') {
      switch (args[0]) {
        case 'print': return loaded ? {code: 0} : {code: 113, stderr: 'Could not find service "dev.arc.mcp"'};
        case 'enable': disabled = false; break;
        case 'bootstrap':
          if (loaded || disabled) return {code: 5};
          loaded = true;
          break;
        case 'kickstart': return {code: loaded && !disabled ? 0 : 1};
        case 'bootout':
          if (!loaded) return {code: 3, stderr: 'Boot-out failed: 3: No such process'};
          loaded = false;
          break;
        case 'disable': disabled = true; break;
      }
    }
    if (file === 'claude' && args[0] === 'mcp' && args.includes('arc-pair')) {
      if (pairFailures[args[1]]) return {code: 1, stdout: '', stderr: pairFailures[args[1]]};
      if (args[1] === 'get') return claudePair
        ? {code: 0, stdout: `arc-pair:\n  Type: stdio\n  Command: ${claudePair.command}\n  Args: ${claudePair.args.join(' ')}\n`}
        : {code: 1, stderr: 'No MCP server named "arc-pair". Configured servers: arc'};
      claudePair = args[1] === 'add-json' ? JSON.parse(input) : undefined;
      return {code: 0};
    }
    if (file === 'claude' && args[0] === 'mcp') {
      if (args[1] === 'get') return claudeUrl
        ? {code: 0, stdout: 'URL: ' + claudeUrl}
        : {code: 1, stderr: 'No MCP server found with name: arc'};
      if (args[1] === 'add-json') {
        const token = fs.readFileSync(paths.tokenFile, 'utf8').trim();
        assert.ok(args.every(argument => !argument.includes(token)));
        const registration = JSON.parse(input);
        assert.deepEqual(registration.headers, {Authorization: 'Bearer ' + token});
        claudeUrl = registration.url;
      } else if (args[1] === 'remove') {
        if (claudeRemoveFails) return {code: 1};
        claudeUrl = undefined;
      } else {
        return {code: 1};
      }
    }
    return {code: 0, stdout: '9.9.9'};
  };
  const options = {platform: 'darwin', uid: 501, run, packageRoot,
    isListenable: async port => port !== 51790,
    fetchImpl: async (url, request) => {
      assert.match(url, /:51791\/arc\/status$/);
      assert.match(request.headers.Authorization, /^Bearer [\w-]{43}$/);
      calls.push(['health']);
      return {status: loaded ? health : 503};
    }};
  for (const id of installed) {
    const skill = path.join(userHome, '.' + id, 'skills/arc');
    fs.mkdirSync(skill, {recursive: true});
    fs.writeFileSync(path.join(skill, 'SKILL.md'), 'ARC');
  }
  return {context, paths, unit, codex, options, calls, claude: () => claudeUrl,
    claudePair: () => claudePair, setClaudePair: entry => { claudePair = entry; }, pairFailures,
    claudeSettings: path.join(userHome, '.claude/settings.json'),
    failClaudeRemove: fail => { claudeRemoveFails = fail; },
    relogin: () => { loaded = !disabled && fs.existsSync(unit); return loaded; },
    config: () => readMcpConfig(userHome).config};
}

test('install then upgrade restarts and keeps enabled:false', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep(f.options);
  const installed = await mcp.ensure(f.context);
  assert.deepEqual(installed.rows, [CLAUDE_PAIR_ROW, CODEX_PAIR_ROW]);
  assert.deepEqual(f.calls.slice(0, 4).map(call => call[1] ?? call[0]), ['enable', 'print', 'bootstrap', 'health']);
  assert.equal(f.config().packageVersion, version);
  assert.equal(typeof f.config().packageVersion, 'string');
  assert.ok(f.config().packageVersion.length > 0);
  assert.equal(f.config().port, 51791);
  assert.ok(Number.isInteger(f.config().port));
  assert.equal(f.config().nodePath, process.execPath);
  assert.deepEqual(f.config().env, {HOME: f.context.userHome, PATH: '/usr/bin'});
  const token = fs.readFileSync(f.paths.tokenFile, 'utf8');
  f.calls.length = 0;
  assert.equal((await mcp.ensure(f.context, {restart: true})).status, 'ok');
  assert.deepEqual(f.calls.filter(call => call[0] === 'launchctl'), [
    ['launchctl', 'enable', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'bootout', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'bootstrap', 'gui/501', f.unit],
  ]);
  assert.equal(fs.readFileSync(f.paths.tokenFile, 'utf8'), token);
  await mcp.disable(f.context);
  f.calls.length = 0;
  f.context.env.LANG = 'ko_KR.UTF-8';
  const inoBeforeOff = fs.statSync(f.paths.serverDir, {bigint: true}).ino;
  assert.equal((await mcp.ensure(f.context, {restart: true})).status, 'ok');
  assert.notEqual(fs.statSync(f.paths.serverDir, {bigint: true}).ino, inoBeforeOff);
  assert.deepEqual(f.calls, []);
  assert.equal(f.config().enabled, false);
  assert.equal(f.config().env.LANG, 'ko_KR.UTF-8');
  assert.equal(f.config().registrations.codex.state, 'not_registered');
});

test('Linux passes current user bus variables only to systemctl and keeps them out of config', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const configEnv = {HOME: f.context.userHome, PATH: '/usr/bin'};
  const busEnv = {
    XDG_RUNTIME_DIR: '/run/user/501',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/501/bus',
  };
  Object.assign(f.context.env, busEnv);
  const systemdCalls = [];
  const claudeEnvs = [];
  const mcp = createMcpStep({...f.options, platform: 'linux',
    fetchImpl: async () => ({status: 200}),
    async run(file, args, options) {
      if (file === 'systemctl') {
        systemdCalls.push([args, options.env]);
        return {code: 0};
      }
      if (file === 'claude') claudeEnvs.push(options.env);
      return f.options.run(file, args, options);
    },
  });

  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  const serviceEnv = {...configEnv, ...busEnv};
  assert.deepEqual(systemdCalls, [
    [['--user', 'show-environment'], serviceEnv],
    [['--user', 'daemon-reload'], serviceEnv],
    [['--user', 'enable', '--now', 'arc-mcp.service'], serviceEnv],
  ]);
  // Three calls register arc and two register arc-pair.
  assert.deepEqual(claudeEnvs, Array(5).fill(configEnv));
  assert.deepEqual(f.config().env, configEnv);

  delete f.context.env.DBUS_SESSION_BUS_ADDRESS;
  f.context.env.XDG_RUNTIME_DIR = '/run/user/new-session';
  systemdCalls.length = 0;
  assert.equal((await mcp.disable(f.context)).status, 'ok');
  const updatedEnv = {...configEnv, XDG_RUNTIME_DIR: '/run/user/new-session'};
  assert.deepEqual(systemdCalls, [
    [['--user', 'show-environment'], updatedEnv],
    [['--user', 'disable', '--now', 'arc-mcp.service'], updatedEnv],
  ]);
  assert.deepEqual(f.config().env, configEnv);
});

test('install reports when it narrows permissions on an existing client config', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const w = windowsService(t, f);
  fs.writeFileSync(f.codex, 'model = "keep"\n');
  fs.chmodSync(f.codex, 0o644);
  const mcp = createMcpStep(w.options);
  if (process.platform === 'win32') assert.equal(isPrivatePath(f.codex), false);

  const installed = await mcp.ensure(w.context);
  assert.equal(installed.status, 'ok');
  assert.ok(installed.rows.includes('MCP: Codex config permissions narrowed to 0600'));
  if (process.platform === 'win32') assert.equal(isPrivatePath(f.codex), true);
  else assert.equal(fs.statSync(f.codex).mode & 0o777, 0o600);

  const reapplied = await mcp.ensure(w.context);
  assert.equal(reapplied.status, 'ok');
  assert.deepEqual(reapplied.rows, []);
});

test('remove one platform', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep(f.options);
  await mcp.ensure(f.context);
  fs.rmSync(path.join(f.context.userHome, '.claude/skills/arc'), {recursive: true});
  f.calls.length = 0;
  const removed = await mcp.removePlatform(f.context, 'claude');
  assert.equal(removed.status, 'ok');
  assert.equal(f.claude(), undefined);
  assert.equal(f.config().homes.claude, undefined);
  assert.equal(f.config().registrations.claude.state, 'not_installed');
  assert.match(fs.readFileSync(f.codex, 'utf8'), /\[mcp_servers\.arc\]/);
  assert.deepEqual(f.calls.filter(call => call[0] === 'launchctl'), [
    ['launchctl', 'enable', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'bootout', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'bootstrap', 'gui/501', f.unit],
  ]);
  assert.ok(f.calls.findIndex(call => call[2] === 'remove') < f.calls.findIndex(call => call[1] === 'bootout'));
});

test('remove last platform deletes everything while preserving a foreign Codex entry', async t => {
  const {createMcpStep, runMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep(f.options);
  await mcp.ensure(f.context);
  const foreign = '[mcp_servers.arc]\nurl = "https://example.org/mcp"\n';
  fs.writeFileSync(f.codex, foreign);
  fs.mkdirSync(path.join(f.paths.root, 'server.previous-a'));
  for (const id of ['claude', 'codex']) fs.rmSync(path.join(f.context.userHome, '.' + id, 'skills/arc'), {recursive: true});
  const result = await runMcpStep({...f.context, mcp}, {kind: 'uninstall', target: 'codex'}, {code: 0});
  assert.equal(result.mcp.status, 'ok');
  assert.equal(f.claude(), undefined);
  assert.equal(result.mcp.registrations.codex.state, 'user_entry');
  assert.equal(fs.readFileSync(f.codex, 'utf8'), foreign);
  assert.equal(fs.existsSync(f.unit), false);
  assert.equal(fs.existsSync(f.paths.root), false);
  assert.equal(fs.existsSync(path.dirname(f.paths.root)), false);
});

test('remove last platform with failed unregister keeps config for retry', async t => {
  const {createMcpStep, runMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  const token = fs.readFileSync(f.paths.tokenFile, 'utf8');
  fs.rmSync(path.join(f.context.userHome, '.claude/skills/arc'), {recursive: true});

  f.failClaudeRemove(true);
  const result = await runMcpStep({...f.context, mcp}, {kind: 'uninstall', target: 'claude'}, {code: 0});
  assert.equal(result.code, 0);
  assert.equal(f.config()?.registrations.claude.state, 'failed');
  assert.equal(f.config().registrations.claude.reason, 'unregister_failed');
  assert.equal(f.config().enabled, false);
  assert.equal(result.mcp.status, 'failed');
  assert.ok(result.messages.includes('MCP: failed (unregister_failed)'));
  assert.equal(f.claude(), 'http://127.0.0.1:51791/mcp');
  assert.equal(fs.existsSync(f.unit), false);
  assert.equal(fs.readFileSync(f.paths.tokenFile, 'utf8'), token);

  f.failClaudeRemove(false);
  assert.equal((await mcp.removeAll(f.context)).status, 'ok');
  assert.equal(f.claude(), undefined);
  assert.equal(fs.existsSync(f.paths.root), false);
  assert.equal(fs.existsSync(path.dirname(f.paths.root)), false);
});

test('remove one platform with failed unregister retries on next ensure', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  fs.rmSync(path.join(f.context.userHome, '.claude/skills/arc'), {recursive: true});

  f.failClaudeRemove(true);
  const removed = await mcp.removePlatform(f.context, 'claude');
  assert.equal(removed.status, 'failed');
  assert.equal(f.config().homes.claude, undefined);
  assert.equal(f.config().registrations.claude.pendingRemoval, true);
  assert.equal(f.config().registrations.claude.reason, 'unregister_failed');
  assert.equal(f.claude(), 'http://127.0.0.1:51791/mcp');

  const failedRetry = await mcp.ensure(f.context);
  assert.equal(failedRetry.reason, 'unregister_failed');
  assert.equal(f.config().registrations.claude.pendingRemoval, true);
  assert.equal(f.claude(), 'http://127.0.0.1:51791/mcp');

  f.failClaudeRemove(false);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.equal(f.claude(), undefined);
  assert.equal(f.config().homes.claude, undefined);
  assert.deepEqual(f.config().registrations.claude, {state: 'not_installed'});
  assert.equal(f.config().registrations.codex.state, 'registered');
});

test('disable with failed unregister keeps ownership and a later removeAll removes it', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  const token = fs.readFileSync(f.paths.tokenFile, 'utf8');

  f.failClaudeRemove(true);
  const disabled = await mcp.disable(f.context);
  assert.equal(disabled.status, 'failed');
  assert.ok(disabled.rows.includes('MCP: failed (unregister_failed)'));
  assert.ok(disabled.rows.includes('MCP: Claude failed (unregister_failed)'));
  assert.equal(f.config().enabled, false);
  assert.equal(f.config().registrations.claude.state, 'failed');
  assert.equal(f.config().registrations.claude.reason, 'unregister_failed');
  assert.equal(f.config().registrations.claude.pendingRemoval, true);
  fs.rmSync(path.join(f.context.userHome, '.claude/skills/arc'), {recursive: true});

  const removal = await mcp.removeAll(f.context);
  assert.equal(removal.reason, 'unregister_failed');
  assert.equal(f.config().registrations.claude.pendingRemoval, true);
  assert.equal(fs.readFileSync(f.paths.tokenFile, 'utf8'), token);
  assert.equal(f.claude(), 'http://127.0.0.1:51791/mcp');

  f.failClaudeRemove(false);
  assert.equal((await mcp.removeAll(f.context)).status, 'ok');
  assert.equal(f.claude(), undefined);
  assert.equal(fs.existsSync(f.paths.root), false);
});

test('disable failure then disable again retries', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');

  f.failClaudeRemove(true);
  assert.equal((await mcp.disable(f.context)).status, 'failed');
  assert.equal(f.claude(), 'http://127.0.0.1:51791/mcp');

  f.failClaudeRemove(false);
  assert.equal((await mcp.disable(f.context)).status, 'ok');
  assert.equal(f.claude(), undefined);
  assert.equal(f.config().enabled, false);
  assert.equal(f.config().registrations.claude.state, 'not_registered');
  assert.equal(f.config().registrations.claude.pendingRemoval, undefined);
});

test('on/off transactions and partial failure', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep(f.options);
  fs.writeFileSync(f.codex, '[invalid');
  const enabled = await mcp.enable(f.context);
  assert.equal(f.config().enabled, true);
  assert.equal(enabled.status, 'failed');
  assert.equal(f.config().registrations.codex.state, 'failed');
  assert.equal(enabled.rows[0], 'MCP: Codex failed (verify_failed)');
  assert.ok(enabled.rows.every(row => !row.includes(' · ')));
  fs.unlinkSync(f.codex);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  f.calls.length = 0;
  const disabled = await mcp.disable(f.context);
  assert.deepEqual(disabled.rows, []);
  assert.ok(f.calls.some(call => call[2] === 'remove'));
  assert.deepEqual(f.calls.slice(-2), [
    ['launchctl', 'bootout', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'disable', 'gui/501/dev.arc.mcp'],
  ]);
  assert.equal(f.config().enabled, false);
  assert.equal(fs.existsSync(f.unit), true);
  assert.equal(f.relogin(), false);
  assert.equal(fs.existsSync(f.paths.entry), true);
  assert.equal(fs.existsSync(f.paths.tokenFile), true);
});

test('On succeeds when a legacy Off left the launch agent able to reload at login', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  writeMcpConfig(f.context.userHome, {...f.config(), enabled: false});
  assert.equal(f.relogin(), true);
  f.calls.length = 0;

  assert.equal((await mcp.enable(f.context)).status, 'ok');
  assert.equal(f.config().enabled, true);
  assert.deepEqual(f.calls.filter(call => call[0] === 'launchctl'), [
    ['launchctl', 'enable', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'kickstart', '-k', 'gui/501/dev.arc.mcp'],
  ]);
});

test('Off disables a retained launch agent even if config is already Off and the service is unloaded', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  // Reproduce legacy Off, which wrote enabled:false and only ran bootout.
  writeMcpConfig(f.context.userHome, {...f.config(), enabled: false});
  await f.options.run('launchctl', ['bootout', 'gui/501/dev.arc.mcp']);
  f.calls.length = 0;

  assert.equal((await mcp.disable(f.context)).status, 'ok');
  assert.deepEqual(f.calls.filter(call => call[0] === 'launchctl'), [
    ['launchctl', 'bootout', 'gui/501/dev.arc.mcp'],
    ['launchctl', 'disable', 'gui/501/dev.arc.mcp'],
  ]);
  assert.equal(fs.existsSync(f.unit), true);
  assert.equal(f.relogin(), false);
});

test('a launchd print failure is reported with the command, exit code and plist path', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const mcp = createMcpStep({...f.options, run(file, args, options) {
    if (file === 'launchctl' && args[0] === 'print') return {code: 5, stderr: 'Input/output error'};
    return f.options.run(file, args, options);
  }});
  const result = await mcp.enable(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'command_failed');
  assert.deepEqual(result.rows, [
    'MCP: failed (command_failed) — launchctl print gui/501/dev.arc.mcp exit 5 ' + f.unit,
  ]);
  assert.equal(f.calls.some(call => call[1] === 'bootstrap'), false);
});

test('mcp step failure keeps install code', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {health: 503, installed: []});
  const context = {...await compositeContext(t), mcp: createMcpStep(f.options)};
  const prepared = await prepareOperation(context, {kind: 'install', target: 'codex', skipGlobal: true});
  const result = await executeOperation(context, prepared);
  assert.equal(result.code, 0);
  assert.equal(result.mcp.reason, 'health_timeout');
  assert.match(result.messages[0], /^MCP: failed \(health_timeout\) — launchctl bootstrap gui\/501 .+ exit 0 .+dev\.arc\.mcp\.plist$/);
  assert.equal(f.calls.some(call => ['claude', 'codex'].includes(call[0])), false);
});

test('installed copy imports without package', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  const copy = path.join(f.context.userHome, 'isolated');
  fs.renameSync(f.paths.serverDir, copy);
  const installed = await import(pathToFileURL(path.join(copy, 'lib/mcp/server.mjs')).href);
  assert.equal(typeof installed.startArcMcpServer, 'function');
});

test('ensure repairs corrupt config and missing token', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  fs.mkdirSync(f.paths.root, {recursive: true});
  fs.writeFileSync(f.paths.configFile, '{');
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  assert.equal(f.config().enabled, true);
  assert.equal(f.config().packageVersion, version);
  assert.equal(f.config().port, 51791);
  assert.match(fs.readFileSync(f.paths.tokenFile, 'utf8'), /^[\w-]{43}$/);
});

test('permissions', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  await createMcpStep(f.options).ensure(f.context);
  const directories = [path.dirname(f.paths.root), f.paths.root];
  const files = [f.paths.configFile, f.paths.tokenFile];
  if (process.platform === 'win32') {
    for (const target of [...directories, f.paths.serverDir, ...files]) assert.equal(isPrivatePath(target), true, target);
  } else {
    for (const dir of directories) assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    for (const file of files) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
  assert.equal(fs.readFileSync(f.paths.tokenFile, 'utf8').length, 43);
});

test('no context.mcp means no side effects', async t => {
  const {runMcpStep} = await loadStep();
  const f = fixture(t);
  const original = {code: 0, messages: ['original']};
  assert.equal(await runMcpStep(f.context, 'install', original), original);
  assert.deepEqual(f.calls, []);
  assert.equal(fs.existsSync(f.paths.root), false);
});

test('real runner skips under ARC_MCP_SYSTEM=off', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  assert.equal(process.env.ARC_MCP_SYSTEM, 'off');
  const step = createMcpStep({packageRoot: '/missing-arc-package', fetchImpl: () => assert.fail('network call')});
  const result = await step.ensure(f.context);
  assert.equal(result.status, 'skipped');
  assert.deepEqual(result.rows, ['MCP: skipped (disabled_by_environment)']);
  assert.equal(fs.existsSync(f.paths.root), false);
  assert.equal(fs.existsSync(f.unit), false);
});

test('real runner skips on home override', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const childProcess = await import('node:child_process');
  const {stdout, stderr, status} = childProcess.spawnSync(process.execPath, ['--input-type=module', '-e', `
    import {createMcpStep} from ${JSON.stringify(new URL('../../lib/management/mcp.mjs', import.meta.url).href)};
    const step = createMcpStep({fetchImpl: () => { throw new Error('network call'); }});
    console.log(JSON.stringify(await step.ensure({userHome: process.argv[1], env: {PATH: process.argv[1]}})));
  `, f.context.userHome], {encoding: 'utf8', env: {PATH: f.context.userHome}});
  assert.equal(status, 0, stderr);
  const result = JSON.parse(stdout);
  assert.equal(result.status, 'skipped');
  assert.deepEqual(result.rows, ['MCP: skipped (home_override)']);
  assert.equal(fs.existsSync(f.paths.root), false);
  assert.equal(fs.existsSync(f.unit), false);
});

test('provision records packageRoot', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep({...f.options, packageRoot: undefined});
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.equal(f.config().packageRoot, f.paths.serverDir);
  assert.ok(path.isAbsolute(f.config().packageRoot));
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  assert.equal(f.config().packageRoot, f.paths.serverDir);
  const other = miniPackage(t);
  assert.equal((await mcp.ensure({...f.context, packageRoot: other.root})).status, 'ok');
  assert.equal(f.config().packageRoot, f.paths.serverDir);
});

test('in-place ensure calls no copyServer and no service write/start/restart and keeps env and port', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const mcp = createMcpStep({...f.options, packageRoot: undefined});
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.equal(f.config().packageRoot, f.paths.serverDir);
  const before = f.config();
  const unitBefore = fs.readFileSync(f.unit);
  const serverStat = fs.statSync(f.paths.serverDir);
  const gemini = path.join(f.context.userHome, '.gemini/skills/arc');
  fs.mkdirSync(gemini, {recursive: true});
  fs.writeFileSync(path.join(gemini, 'SKILL.md'), 'ARC');
  f.calls.length = 0;
  f.context.env.LANG = 'ko_KR.UTF-8';
  const result = await mcp.ensure({...f.context, packageRoot: '/missing-package-root'}, {restart: false, inPlace: true});
  assert.equal(result.status, 'ok', JSON.stringify(result));
  // Only client registration probes may run; no service command and no health wait.
  assert.deepEqual(f.calls.filter(call => call[0] === 'launchctl' || call[0] === 'health'), []);
  assert.ok(f.calls.every(call => call[0] === 'codex' && call[1] === '--version'), JSON.stringify(f.calls));
  const after = f.config();
  assert.equal(after.port, before.port);
  assert.deepEqual(after.env, before.env);
  assert.equal(after.nodePath, before.nodePath);
  assert.equal(after.packageVersion, before.packageVersion);
  assert.equal(after.packageRoot, path.resolve('/missing-package-root'));
  assert.deepEqual(Object.keys(after.homes).sort(), ['codex', 'gemini']);
  assert.equal(after.registrations.gemini.state, 'registered');
  assert.deepEqual(fs.readFileSync(f.unit), unitBefore);
  assert.equal(fs.statSync(f.paths.serverDir).ino, serverStat.ino);
  assert.equal(fs.statSync(f.paths.serverDir).mtimeMs, serverStat.mtimeMs);
});

test('in-place ensure without an old config is skipped as config_missing', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const result = await createMcpStep(f.options).ensure(f.context, {inPlace: true});
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'config_missing');
  assert.deepEqual(f.calls, []);
  assert.equal(f.config(), null);
});

test('in-place ensure without a token file is skipped as token_missing and runs no service command', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.notEqual(f.config(), null);
  fs.rmSync(f.paths.tokenFile);
  const before = f.config();
  f.calls.length = 0;
  const result = await mcp.ensure(f.context, {restart: false, inPlace: true});
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'token_missing');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.config(), before);
});

test('in-place ensure never chooses a port while a normal ensure does', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['codex']});
  const probed = [];
  const mcp = createMcpStep({...f.options, isListenable: async port => { probed.push(port); return f.options.isListenable(port); }});
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.ok(probed.length > 0, 'instrumentation must see choosePort on the normal path');
  probed.length = 0;
  const result = await mcp.ensure(f.context, {restart: false, inPlace: true});
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.deepEqual(probed, []);
});

test('runMcpStep honors mcpInPlace', async t => {
  const {runMcpStep} = await loadStep();
  const f = fixture(t);
  const seen = [];
  const mcp = {
    ensure: async (_context, options) => { seen.push(options); return {status: 'ok', rows: ['ensured']}; },
    removeAll: async () => { seen.push('removeAll'); return {status: 'ok', rows: ['removed']}; },
  };
  await runMcpStep({...f.context, mcp, mcpInPlace: true}, 'install', {code: 0});
  await runMcpStep({...f.context, mcp, mcpInPlace: true}, 'upgrade', {code: 0});
  await runMcpStep({...f.context, mcp}, 'upgrade', {code: 0});
  await runMcpStep({...f.context, mcp, mcpInPlace: true}, {kind: 'uninstall', target: 'all'}, {code: 0});
  assert.deepEqual(seen, [
    {restart: false, inPlace: true}, {restart: false, inPlace: true}, {restart: true}, 'removeAll']);
});

const expectedServerFiles = () => [...repoManifestFiles(), 'MANIFEST.sha256', ...MODEL_FILES].sort();

test('server copy contains exactly the manifest payload with private modes', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  const tree = treeOf(f.paths.serverDir);
  assert.deepEqual(tree.filter(entry => entry.kind === 'file').map(entry => entry.path).sort(), expectedServerFiles());
  assert.deepEqual(tree.filter(entry => entry.kind === 'link'), []);
  assert.ok(tree.some(entry => entry.path === '' && entry.kind === 'dir'));
  // On win32 the files inherit the current-user-only DACL of the server folder.
  if (process.platform === 'win32') assert.equal(isPrivatePath(f.paths.serverDir), true);
  else for (const entry of tree) assert.equal(entry.mode, entry.kind === 'dir' ? 0o700 : 0o600, entry.path);
});

test('a server that holds the native addon does not block the server copy swap', async t => {
  // Registered before the fixture: the child must exit before its home is removed.
  let child;
  let exited;
  t.after(async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGKILL');
    await exited;
  });
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const mcp = createMcpStep(f.options);
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  const script = `
    import path from 'node:path';
    import {pathToFileURL} from 'node:url';
    const [userHome, serverDir] = process.argv.slice(1);
    const load = name => import(pathToFileURL(path.join(serverDir, name)).href);
    const {loadNative} = await load('lib/safe-fs/native.mjs');
    const {startArcMcpServer} = await load('lib/mcp/server.mjs');
    const {readMcpConfig, readToken} = await load('lib/mcp/config.mjs');
    loadNative();
    await startArcMcpServer({userHome, config: {...readMcpConfig(userHome).config, port: 0}, token: readToken(userHome)});
    console.log('ready');
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', script, f.context.userHome, f.paths.serverDir], {
    cwd: f.context.userHome, env: {PATH: process.env.PATH, HOME: f.context.userHome, ARC_MCP_SYSTEM: 'off'},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  exited = new Promise(resolve => child.once('exit', resolve));
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    exited.then(() => reject(new Error('server did not start\n' + errors)));
  });
  const ino = fs.statSync(f.paths.serverDir, {bigint: true}).ino;
  const result = await mcp.ensure(f.context);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(child.exitCode, null, errors);
  assert.notEqual(fs.statSync(f.paths.serverDir, {bigint: true}).ino, ino);
  const leftovers = leftoverEntries(f).map(entry => path.join(f.paths.root, entry));
  // win32 keeps the previous copy because the running server holds its addon.
  assert.equal(leftovers.length, process.platform === 'win32' ? 1 : 0, JSON.stringify(leftovers));
  assert.deepEqual(result.rows, leftovers.map(entry => 'MCP: old server copy not removed — ' + entry));
  if (process.platform === 'win32') assert.equal(isPrivatePath(f.paths.serverDir), true);
});

test('the service step picks the environment for its injected platform', async t => {
  const {createMcpStep} = await loadStep();
  for (const [platform, expected] of [
    ['win32', {Path: 'C:\\bin', SystemRoot: 'C:\\Windows'}],
    ['darwin', {}],
  ]) {
    const f = fixture(t, {installed: []});
    const context = {...f.context, env: {Path: 'C:\\bin', SystemRoot: 'C:\\Windows'}};
    assert.equal((await createMcpStep({...f.options, platform}).disable(context)).status, 'ok');
    assert.deepEqual(f.config().env, expected, platform);
  }
});

test('server copy verifies its payload and loads the packaged native module', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  const script = `
    import path from 'node:path';
    import {pathToFileURL} from 'node:url';
    const [serverDir] = process.argv.slice(1);
    const load = name => import(pathToFileURL(path.join(serverDir, name)).href);
    const {loadNative} = await load('lib/safe-fs/native.mjs');
    const {openRoot} = await load('lib/safe-fs/index.mjs');
    const {verifyPayload} = await load('lib/installer/manifest.mjs');
    const native = loadNative();
    verifyPayload({packageRoot: serverDir, safeFs: {openRoot: target => openRoot(target, {native})}});
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, f.paths.serverDir], {
    encoding: 'utf8', env: {PATH: process.env.PATH, HOME: f.context.userHome, ARC_MCP_SYSTEM: 'off'}});
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
});

const BAD_PACKAGES = [
  ['changed content', 'lib/a.mjs', root => fs.writeFileSync(path.join(root, 'lib/a.mjs'), 'changed\n')],
  ['missing file', 'lib/a.mjs', root => fs.rmSync(path.join(root, 'lib/a.mjs'))],
  ['file symlink', 'lib/a.mjs', root => {
    fs.rmSync(path.join(root, 'lib/a.mjs'));
    fs.writeFileSync(path.join(root, 'lib/real.mjs'), 'export const a = 1;\n');
    fs.symlinkSync('real.mjs', path.join(root, 'lib/a.mjs'));
  }],
  ['directory symlink', 'lib', root => {
    fs.renameSync(path.join(root, 'lib'), path.join(root, 'elsewhere'));
    fs.symlinkSync('elsewhere', path.join(root, 'lib'));
  }],
  ['missing models.toml', 'codex/skill/models.toml', root => fs.rmSync(path.join(root, 'codex/skill/models.toml'))],
  ['models.toml directory', 'codex/skill/models.toml', root => {
    fs.rmSync(path.join(root, 'codex/skill/models.toml'));
    fs.mkdirSync(path.join(root, 'codex/skill/models.toml'));
  }],
  ['missing manifest', 'MANIFEST.sha256', root => fs.rmSync(path.join(root, 'MANIFEST.sha256'))],
  ['malformed manifest line', 'MANIFEST.sha256', (root, pkg) => pkg.writeManifest([...pkg.lines, 'zz  lib/a.mjs'])],
  ['duplicate manifest path', 'MANIFEST.sha256', (root, pkg) => pkg.writeManifest([...pkg.lines, pkg.lines[2]])],
  ...['/abs', '../x', 'lib/../x', 'lib\\a.mjs', 'lib//a.mjs'].map(bad => [
    'unsafe path ' + bad, 'MANIFEST.sha256', (root, pkg) => pkg.writeManifest([...pkg.lines, 'a'.repeat(64) + '  ' + bad])]),
  ...[['empty version', ''], ['numeric version', 1]].map(([name, value]) => [
    name, 'package.json', (root, pkg) => {
      const text = JSON.stringify({name: 'arc', version: value});
      fs.writeFileSync(path.join(root, 'package.json'), text);
      pkg.writeManifest([sha256(text) + '  package.json', ...pkg.lines.slice(1)]);
    }]),
];

test('invalid package source fails with server_copy_failed and keeps the old copy', async t => {
  const {createMcpStep} = await loadStep();
  for (const [name, failedPath, corrupt] of BAD_PACKAGES) {
    await t.test(name, async t => {
      const f = fixture(t);
      const good = miniPackage(t);
      assert.equal((await createMcpStep({...f.options, packageRoot: good.root}).ensure(f.context)).status, 'ok');
      const beforeTree = treeOf(f.paths.serverDir);
      const beforeIno = fs.statSync(f.paths.serverDir).ino;
      const beforeConfig = fs.readFileSync(f.paths.configFile);
      const bad = miniPackage(t, {version: '2.0.0'});
      corrupt(bad.root, bad);
      f.calls.length = 0;
      const result = await createMcpStep({...f.options, packageRoot: bad.root}).ensure(f.context);
      assert.equal(result.status, 'failed');
      assert.equal(result.reason, 'server_copy_failed');
      assert.deepEqual(result.rows, ['MCP: failed (server_copy_failed) — ' + path.join(bad.root, failedPath)]);
      assert.deepEqual(treeOf(f.paths.serverDir), beforeTree);
      assert.equal(fs.statSync(f.paths.serverDir).ino, beforeIno);
      assert.deepEqual(fs.readFileSync(f.paths.configFile), beforeConfig);
      assert.deepEqual(fs.readdirSync(f.paths.root).filter(entry => /^server\.(tmp|previous)-/.test(entry)), []);
      assert.deepEqual(f.calls, []);
    });
  }
});

test('ensure and enable record the server copy and its version', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const pkg = miniPackage(t, {version: '9.8.7'});
  const mcp = createMcpStep({...f.options, packageRoot: pkg.root});
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.equal(f.config().packageRoot, f.paths.serverDir);
  assert.equal(f.config().packageVersion, '9.8.7');
  const next = miniPackage(t, {version: '9.8.8'});
  const enabler = createMcpStep({...f.options, packageRoot: next.root});
  assert.equal((await enabler.enable(f.context)).status, 'ok');
  assert.equal(f.config().packageRoot, f.paths.serverDir);
  assert.equal(f.config().packageVersion, '9.8.8');
});

test('in-place ensure from the server copy keeps the copy path', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  const serverUrl = name => pathToFileURL(path.join(f.paths.serverDir, name)).href;
  const copied = await import(serverUrl('lib/management/mcp.mjs'));
  const operations = await import(serverUrl('lib/management/operations.mjs'));
  const context = await operations.createManagementContext({
    cwd: f.context.userHome, env: f.context.env, userHome: f.context.userHome, mcpInPlace: true});
  const before = treeOf(f.paths.serverDir);
  const ino = fs.statSync(f.paths.serverDir).ino;
  f.calls.length = 0;
  const result = await copied.createMcpStep({...f.options, packageRoot: undefined}).ensure(context, {restart: false, inPlace: true});
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.equal(f.config().packageRoot, f.paths.serverDir);
  assert.equal(fs.statSync(f.paths.serverDir).ino, ino);
  assert.deepEqual(treeOf(f.paths.serverDir), before);
  assert.deepEqual(f.calls.filter(call => call[0] === 'launchctl'), []);
});

test('a partial phase 1 copy becomes a full copy', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  fs.mkdirSync(path.join(f.paths.serverDir, 'lib/mcp'), {recursive: true, mode: 0o700});
  fs.writeFileSync(path.join(f.paths.serverDir, 'lib/mcp/server.mjs'), 'old\n');
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  const tree = treeOf(f.paths.serverDir);
  assert.deepEqual(tree.filter(entry => entry.kind === 'file').map(entry => entry.path).sort(), expectedServerFiles());
});

test('Off without a config records the source package', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep({...f.options, packageRoot: undefined});
  await mcp.disable(f.context);
  assert.equal(f.config().enabled, false);
  assert.equal(f.config().packageRoot, path.resolve(packageRoot));
  assert.equal(fs.existsSync(f.paths.serverDir), false);
});

const injected = file => Object.assign(new Error('injected'), {code: 'EACCES', path: file});
function failRename(t, matches) {
  const real = fs.renameSync;
  return t.mock.method(fs, 'renameSync', (from, to) => {
    if (matches(String(from), String(to))) throw injected(from);
    return real(from, to);
  });
}
function failRemove(t, matches) {
  const real = fs.rmSync;
  return t.mock.method(fs, 'rmSync', (target, options) => {
    if (matches(String(target))) throw injected(target);
    return real(target, options);
  });
}

const leftoverEntries = f => fs.readdirSync(f.paths.root).filter(entry => /^server\.(tmp|previous)-/.test(entry));
const copyVersion = directory => JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')).version;

async function installed(t, f, version = '1.0.0') {
  const {createMcpStep} = await loadStep();
  const first = miniPackage(t, {version});
  assert.equal((await createMcpStep({...f.options, packageRoot: first.root}).ensure(f.context)).status, 'ok');
  return createMcpStep;
}

test('a failed swap restores the previous copy', async t => {
  const swaps = {
    'moving the existing copy': S => from => from === S,
    'moving the new copy': S => (from, to) => from.startsWith(S + '.tmp-') && to === S,
  };
  for (const [name, condition] of Object.entries(swaps)) {
    await t.test(name, async t => {
      const f = fixture(t);
      const createMcpStep = await installed(t, f);
      const S = f.paths.serverDir;
      const beforeTree = treeOf(S);
      const beforeConfig = fs.readFileSync(f.paths.configFile);
      const next = miniPackage(t, {version: '2.0.0'});
      failRename(t, condition(S));
      f.calls.length = 0;
      const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
      assert.equal(result.status, 'failed');
      assert.equal(result.reason, 'server_copy_failed');
      assert.deepEqual(result.rows, ['MCP: failed (server_copy_failed) — ' + S]);
      assert.deepEqual(treeOf(S), beforeTree);
      assert.deepEqual(fs.readFileSync(f.paths.configFile), beforeConfig);
      assert.deepEqual(leftoverEntries(f), []);
      assert.deepEqual(f.calls, []);
    });
  }
});

test('a failed restore keeps the previous copy for the next ensure', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const next = miniPackage(t, {version: '2.0.0'});
  const mocks = [
    failRename(t, (from, to) => from.startsWith(S + '.tmp-') && to === S),
    failRename(t, (from, to) => from.startsWith(S + '.previous-') && to === S),
  ];
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  assert.equal(fs.existsSync(S), false);
  const previous = fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server.previous-'));
  assert.equal(previous.length, 1);
  const kept = path.join(f.paths.root, previous[0], 'server');
  assert.equal(copyVersion(kept), '1.0.0');
  assert.deepEqual(result.rows, ['MCP: failed (server_copy_failed) — ' + kept]);
  assert.deepEqual(fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server.tmp-')), []);
  for (const mock of mocks.reverse()) mock.mock.restore();
  assert.equal((await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context)).status, 'ok');
  assert.equal(copyVersion(S), '2.0.0');
  assert.deepEqual(leftoverEntries(f), []);
});

test('an interrupted swap is recovered from the newest previous copy', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const S = f.paths.serverDir;
  fs.mkdirSync(f.paths.root, {recursive: true, mode: 0o700});
  for (const [name, version] of [['a', '0.1.0'], ['b', '0.2.0']]) {
    const directory = path.join(f.paths.root, 'server.previous-' + name, 'server');
    fs.mkdirSync(directory, {recursive: true});
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({version}));
  }
  fs.mkdirSync(path.join(f.paths.root, 'server.tmp-1'));
  fs.utimesSync(path.join(f.paths.root, 'server.previous-a'), new Date(2000000000000), new Date(2000000000000));
  fs.utimesSync(path.join(f.paths.root, 'server.previous-b'), new Date(1000000000000), new Date(1000000000000));
  const bad = miniPackage(t, {version: '3.0.0'});
  fs.writeFileSync(path.join(bad.root, 'lib/a.mjs'), 'tampered\n');
  const result = await createMcpStep({...f.options, packageRoot: bad.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  assert.equal(copyVersion(S), '0.1.0');
  assert.deepEqual(leftoverEntries(f), []);
});

test('a successful swap removes leftover copies only', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const outside = path.join(f.context.userHome, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  fs.mkdirSync(f.paths.root, {recursive: true, mode: 0o700});
  fs.mkdirSync(path.join(f.paths.root, 'server.tmp-1'));
  fs.mkdirSync(path.join(f.paths.root, 'server.previous-a'));
  fs.writeFileSync(path.join(f.paths.root, 'server.tmp-file'), 'file');
  fs.symlinkSync(outside, path.join(f.paths.root, 'server.previous-link'));
  const pkg = miniPackage(t);
  const result = await createMcpStep({...f.options, packageRoot: pkg.root}).ensure(f.context);
  assert.equal(result.status, 'ok');
  assert.deepEqual(fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server')).sort(),
    ['server', 'server.previous-link', 'server.tmp-file']);
  assert.equal(fs.readFileSync(path.join(f.paths.root, 'server.tmp-file'), 'utf8'), 'file');
  assert.equal(fs.readlinkSync(path.join(f.paths.root, 'server.previous-link')), outside);
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
});

test('an undeletable previous copy is reported and cleaned up later', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const next = miniPackage(t, {version: '2.0.0'});
  const mock = failRemove(t, target => target.startsWith(S + '.previous-'));
  const mcp = createMcpStep({...f.options, packageRoot: next.root});
  const result = await mcp.ensure(f.context);
  assert.equal(result.status, 'ok');
  assert.equal(copyVersion(S), '2.0.0');
  const stuck = fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server.previous-'));
  assert.equal(stuck.length, 1);
  const line = 'MCP: old server copy not removed — ' + path.join(f.paths.root, stuck[0]);
  assert.equal(result.rows.at(-1), line);
  assert.equal(result.rows.filter(row => row === line).length, 1);
  await mcp.disable(f.context);
  assert.equal(f.config().enabled, false);
  const off = await mcp.ensure(f.context);
  assert.equal(off.status, 'ok');
  assert.equal(f.config().enabled, false);
  assert.equal(off.rows.filter(row => row === line).length, 1);
  mock.mock.restore();
  const clean = await mcp.ensure(f.context);
  assert.equal(clean.status, 'ok');
  assert.deepEqual(leftoverEntries(f), []);
  assert.deepEqual(clean.rows.filter(row => row.includes('old server copy not removed')), []);
});

test('an undeletable previous copy is still reported when a later step throws', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const next = miniPackage(t, {version: '2.0.0'});
  failRemove(t, target => target.startsWith(S + '.previous-'));
  failRename(t, (from, to) => to === f.paths.configFile || from === f.paths.configFile
    || from.startsWith(f.paths.configFile + '.') || to.startsWith(f.paths.configFile + '.'));
  if (process.platform === 'win32') {
    const root = openRoot(f.paths.root);
    const directory = Object.getPrototypeOf(root);
    root.close();
    const renameTo = directory.renameTo;
    t.mock.method(directory, 'renameTo', function (name, destination, newName) {
      if (newName === path.basename(f.paths.configFile)) throw injected(f.paths.configFile);
      return renameTo.call(this, name, destination, newName);
    });
  }
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'mcp_step_failed');
  const stuck = fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server.previous-'));
  assert.equal(stuck.length, 1);
  assert.equal(result.rows.at(-1), 'MCP: old server copy not removed — ' + path.join(f.paths.root, stuck[0]));
  assert.equal(result.rows.filter(row => row.includes('old server copy not removed')).length, 1);
  assert.match(result.rows[0], /^MCP: failed \(mcp_step_failed\)/);
});

test('a failed restore keeps the previous copy when the server was a symlink', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const S = f.paths.serverDir;
  const outside = path.join(f.context.userHome, 'outside');
  fs.mkdirSync(path.join(outside), {recursive: true});
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  fs.mkdirSync(f.paths.root, {recursive: true, mode: 0o700});
  fs.symlinkSync(outside, S);
  const next = miniPackage(t, {version: '2.0.0'});
  failRename(t, (from, to) => from.startsWith(S + '.tmp-') && to === S);
  failRename(t, (from, to) => from.startsWith(S + '.previous-') && to === S);
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  assert.equal(fs.lstatSync(S, {throwIfNoEntry: false}), undefined);
  const previous = fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server.previous-'));
  assert.equal(previous.length, 1);
  const kept = path.join(f.paths.root, previous[0], 'server');
  assert.equal(fs.lstatSync(kept).isSymbolicLink(), true);
  assert.equal(fs.readlinkSync(kept), outside);
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
});

test('an unreadable server path does not hide the original failure or delete anything', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const bad = miniPackage(t, {version: '2.0.0'});
  fs.writeFileSync(path.join(bad.root, 'lib/a.mjs'), 'tampered\n');
  fs.mkdirSync(S + '.previous-old/server', {recursive: true});
  const real = fs.lstatSync;
  let reads = 0;
  // The 1st read is recoverServer's; every later read of the server path fails.
  t.mock.method(fs, 'lstatSync', (target, options) => {
    if (String(target) === S && ++reads >= 2) throw injected(S);
    return real(target, options);
  });
  const result = await createMcpStep({...f.options, packageRoot: bad.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  const stage = path.join(f.paths.root, fs.readdirSync(f.paths.root).find(entry => entry.startsWith('server.tmp-')));
  assert.deepEqual(result.rows, [
    'MCP: failed (server_copy_failed) — ' + path.join(bad.root, 'lib/a.mjs'),
    'MCP: old server copy not removed — ' + S + '.previous-old',
    'MCP: old server copy not removed — ' + stage,
  ]);
  assert.equal(fs.existsSync(S + '.previous-old/server'), true);
  assert.equal(fs.existsSync(stage), true);
});

test('an unreadable previous copy is kept and reported without hiding the original failure', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const S = f.paths.serverDir;
  fs.mkdirSync(f.paths.root, {recursive: true, mode: 0o700});
  const previous = S + '.previous-old';
  fs.mkdirSync(path.join(previous, 'server'), {recursive: true});
  const bad = miniPackage(t, {version: '2.0.0'});
  fs.writeFileSync(path.join(bad.root, 'lib/a.mjs'), 'tampered\n');
  const real = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (target, options) => {
    if (String(target) === path.join(previous, 'server')) throw injected(target);
    return real(target, options);
  });
  const result = await createMcpStep({...f.options, packageRoot: bad.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  assert.deepEqual(result.rows, [
    'MCP: failed (server_copy_failed) — ' + path.join(bad.root, 'lib/a.mjs'),
    'MCP: old server copy not removed — ' + previous,
  ]);
  assert.equal(fs.existsSync(path.join(previous, 'server')), true);
  assert.deepEqual(leftoverEntries(f), ['server.previous-old']);
});

test('one uninspectable leftover does not hide the others', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const stuck = S + '.previous-stuck';
  fs.mkdirSync(stuck);
  fs.mkdirSync(S + '.previous-old');
  const next = miniPackage(t, {version: '2.0.0'});
  const real = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (target, options) => {
    if (String(target) === stuck) throw injected(target);
    return real(target, options);
  });
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'ok');
  assert.equal(copyVersion(S), '2.0.0');
  assert.equal(result.rows.at(-1), 'MCP: old server copy not removed — ' + stuck);
  assert.equal(result.rows.filter(row => row.includes('old server copy not removed')).length, 1);
  assert.deepEqual(leftoverEntries(f), ['server.previous-stuck']);
});

test('a failed restore keeps the previous copy when the server was a file', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const S = f.paths.serverDir;
  fs.mkdirSync(f.paths.root, {recursive: true, mode: 0o700});
  fs.writeFileSync(S, 'not a directory');
  const next = miniPackage(t, {version: '2.0.0'});
  failRename(t, (from, to) => from.startsWith(S + '.tmp-') && to === S);
  failRename(t, (from, to) => from.startsWith(S + '.previous-') && to === S);
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  assert.equal(fs.lstatSync(S, {throwIfNoEntry: false}), undefined);
  const previous = fs.readdirSync(f.paths.root).filter(entry => entry.startsWith('server.previous-'));
  assert.equal(previous.length, 1);
  assert.equal(fs.readFileSync(path.join(f.paths.root, previous[0], 'server'), 'utf8'), 'not a directory');
});

test('a stage that cannot be removed does not mask the original failure', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const beforeTree = treeOf(S);
  const bad = miniPackage(t, {version: '2.0.0'});
  fs.writeFileSync(path.join(bad.root, 'lib/a.mjs'), 'tampered\n');
  const mock = failRemove(t, target => target.startsWith(S + '.tmp-'));
  const mcp = createMcpStep({...f.options, packageRoot: bad.root});
  const result = await mcp.ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  const stage = path.join(f.paths.root, fs.readdirSync(f.paths.root).find(entry => entry.startsWith('server.tmp-')));
  assert.deepEqual(result.rows, [
    'MCP: failed (server_copy_failed) — ' + path.join(bad.root, 'lib/a.mjs'),
    'MCP: old server copy not removed — ' + stage,
  ]);
  assert.deepEqual(treeOf(S), beforeTree);
  mock.mock.restore();
  assert.equal((await mcp.ensure(f.context)).reason, 'server_copy_failed');
  assert.deepEqual(leftoverEntries(f), []);
});

test('an existing stage folder fails the copy and is not reused', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const beforeTree = treeOf(S);
  const stage = S + '.tmp-' + process.pid;
  fs.mkdirSync(stage);
  fs.writeFileSync(path.join(stage, 'keep.txt'), 'keep');
  failRemove(t, target => target === stage);
  const next = miniPackage(t, {version: '2.0.0'});
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'server_copy_failed');
  assert.deepEqual(fs.readdirSync(stage), ['keep.txt']);
  assert.deepEqual(treeOf(S), beforeTree);
});

test('win32 creates the stage folder current-user-only', {
  skip: process.platform !== 'win32' && 'the stage folder DACL exists only on win32',
}, async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const prefix = path.basename(f.paths.serverDir) + '.tmp-';
  const root = openRoot(f.context.userHome);
  const directory = Object.getPrototypeOf(root);
  root.close();
  const mkdir = directory.mkdir;
  const born = [];
  t.mock.method(directory, 'mkdir', function (name, mode) {
    mkdir.call(this, name, mode);
    if (name.startsWith(prefix)) born.push(isPrivatePath(path.join(f.paths.root, name)));
  });
  assert.equal((await createMcpStep(f.options).ensure(f.context)).status, 'ok');
  assert.deepEqual(born, [true]);
});

test('replacing a symlinked server keeps the link target', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const outside = path.join(f.context.userHome, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  fs.mkdirSync(f.paths.root, {recursive: true, mode: 0o700});
  fs.symlinkSync(outside, f.paths.serverDir);
  const pkg = miniPackage(t, {version: '2.0.0'});
  const result = await createMcpStep({...f.options, packageRoot: pkg.root}).ensure(f.context);
  assert.equal(result.status, 'ok');
  assert.equal(fs.lstatSync(f.paths.serverDir).isDirectory(), true);
  assert.equal(copyVersion(f.paths.serverDir), '2.0.0');
  assert.deepEqual(fs.readdirSync(outside), ['keep.txt']);
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(leftoverEntries(f), []);
});

test('Off and removing one platform keep the server copy', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const mcp = createMcpStep(f.options);
  const S = f.paths.serverDir;
  const ino = fs.statSync(S).ino;
  const tree = treeOf(S);
  await mcp.disable(f.context);
  assert.equal(fs.statSync(S).ino, ino);
  assert.deepEqual(treeOf(S), tree);
  fs.rmSync(path.join(f.context.userHome, '.claude/skills/arc'), {recursive: true});
  const removed = await mcp.removePlatform(f.context, 'claude');
  assert.equal(removed.status, 'ok');
  assert.equal(fs.statSync(S).ino, ino);
  assert.deepEqual(treeOf(S), tree);
});

test('a stage holding a server folder is kept while the server copy is missing', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  fs.mkdirSync(path.join(f.paths.root, 'server.tmp-x/server'), {recursive: true, mode: 0o700});
  const bad = miniPackage(t, {version: '2.0.0'});
  fs.writeFileSync(path.join(bad.root, 'lib/a.mjs'), 'tampered\n');
  const result = await createMcpStep({...f.options, packageRoot: bad.root}).ensure(f.context);
  assert.equal(result.reason, 'server_copy_failed');
  assert.deepEqual(result.rows, ['MCP: failed (server_copy_failed) — ' + path.join(bad.root, 'lib/a.mjs')]);
  assert.equal(fs.lstatSync(path.join(f.paths.root, 'server.tmp-x/server')).isDirectory(), true);
});

test('user entry is reported only while MCP is on', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const mcp = createMcpStep(f.options);
  fs.writeFileSync(f.codex, '[mcp_servers.arc]\nurl = "https://example.org/mcp"\n');
  const line = 'MCP: Codex not registered (user entry preserved)';
  const enabled = await mcp.ensure(f.context);
  assert.equal(enabled.status, 'ok');
  assert.equal(enabled.rows.filter(row => row === line).length, 1);
  const disabled = await mcp.disable(f.context);
  assert.equal(disabled.status, 'ok');
  assert.ok(!disabled.rows.includes(line));
});

// The win32 service on any host: stand-ins for the launcher, its Job and reg.exe.
function windowsService(t, f, {registry = () => 0, elevated = () => false} = {}) {
  const source = path.join(f.context.userHome, 'arc-launcher.exe');
  fs.writeFileSync(source, 'launcher');
  const jobs = new Set();
  const registryCalls = [];
  const spawns = [];
  const events = [];
  let elapsed = 0;
  const serviceOptions = {
    clock: () => elapsed,
    sleep: async ms => { elapsed += ms; },
    native: {
      resolveNativeExecutable: () => source,
      jobOpen: name => {
        if (!jobs.has(name)) throw Object.assign(Error('missing'), {code: 'ENOENT'});
        if (elevated()) throw Object.assign(Error('denied'), {code: 'EACCES'});
        return name;
      },
      jobProcessIds: () => [1],
      jobTerminate: name => {
        events.push('terminate');
        return jobs.delete(name);
      },
      jobClose: () => {},
    },
    spawnDetached: file => {
      events.push('spawn');
      spawns.push(file);
      jobs.add(fs.readFileSync(path.join(path.dirname(file), 'launcher.args'), 'utf16le').split(' ')[1]);
      return {once: () => {}, unref: () => {}};
    },
  };
  const run = async (file, args, options) => {
    if (!file.endsWith('reg.exe')) return f.options.run(file, args, options);
    registryCalls.push(args[0]);
    return {code: registry(args)};
  };
  return {
    registryCalls,
    spawns,
    events,
    jobs,
    serviceDir: path.join(f.paths.root, 'service'),
    context: {...f.context, env: {...f.context.env, SystemRoot: 'C:\\Windows'}},
    options: {...f.options, platform: 'win32', run, serviceOptions, fetchImpl: async () => ({status: 200})},
  };
}

test('windows-run launchers that cannot be deleted become warning rows', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const w = windowsService(t, f);
  const mcp = createMcpStep(w.options);
  const first = await mcp.ensure(w.context);
  assert.equal(first.status, 'ok', JSON.stringify(first));
  assert.deepEqual(first.rows, []);
  const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
  fs.mkdirSync(stuck);
  const row = 'MCP: old launcher not removed — ' + stuck;
  const again = await mcp.ensure(w.context, {restart: true});
  assert.equal(again.status, 'ok', JSON.stringify(again));
  assert.deepEqual(again.rows, [row]);
  const removed = await mcp.removePlatform(w.context, 'claude');
  assert.equal(removed.status, 'ok', JSON.stringify(removed));
  assert.deepEqual(removed.rows, [row]);
});

test('windows-run write and remove are awaited, and Off leftovers still lose their Run value', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  let addFails = true;
  let deleteFails = false;
  const w = windowsService(t, f, {registry: args =>
    args[0] === 'add' && addFails || args[0] === 'delete' && deleteFails ? 1 : 0});
  const mcp = createMcpStep(w.options);
  const denied = await mcp.ensure(w.context);
  assert.equal(denied.reason, 'registry_write_failed', JSON.stringify(denied));
  addFails = false;
  assert.equal((await mcp.ensure(w.context)).status, 'ok');
  deleteFails = true;
  const off = await mcp.disable(w.context);
  assert.equal(off.reason, 'registry_remove_failed', JSON.stringify(off));
  assert.equal(f.config().enabled, false);
  deleteFails = false;
  w.registryCalls.length = 0;
  const removed = await mcp.removeAll(w.context);
  assert.equal(removed.status, 'ok', JSON.stringify(removed));
  assert.deepEqual(w.registryCalls, ['query', 'delete']);
  assert.equal(fs.existsSync(f.paths.root), false);
});

async function windowsRecovery(t, options) {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, {installed: ['claude']});
  const w = windowsService(t, f, options);
  const mcp = createMcpStep({...w.options, packageRoot: miniPackage(t).root});
  const serviceFile = path.join(w.serviceDir, 'service.json');
  return {f, w, mcp, serviceFile, jobName: () => JSON.parse(fs.readFileSync(serviceFile, 'utf8')).jobName};
}

const SERVICE_DAMAGE = [
  ['missing', file => fs.rmSync(file)],
  ['corrupt', file => fs.writeFileSync(file, '{broken')],
];

for (const [name, damage] of SERVICE_DAMAGE) {
  test(`windows-run recovery: Off ends the server (${name})`, async t => {
    const {f, w, mcp, serviceFile} = await windowsRecovery(t);
    assert.equal((await mcp.ensure(w.context)).status, 'ok');
    damage(serviceFile);
    w.events.length = w.registryCalls.length = 0;
    const off = await mcp.disable(w.context);
    assert.equal(off.status, 'ok', JSON.stringify(off));
    assert.deepEqual(w.events, ['terminate']);
    assert.equal(w.jobs.size, 0);
    assert.deepEqual(w.registryCalls, ['query', 'delete']);
    assert.equal(f.config().enabled, false);
  });

  test(`windows-run recovery: On replaces the server once under the same Job name (${name})`, async t => {
    const {w, mcp, serviceFile, jobName} = await windowsRecovery(t);
    assert.equal((await mcp.ensure(w.context)).status, 'ok');
    const previous = jobName();
    damage(serviceFile);
    w.events.length = 0;
    const on = await mcp.ensure(w.context, {restart: true});
    assert.equal(on.status, 'ok', JSON.stringify(on));
    assert.deepEqual(w.events, ['terminate', 'spawn']);
    assert.deepEqual([...w.jobs], [previous]);
  });

  test(`windows-run recovery: an unknown running launcher fails Off, On and removal (${name})`, async t => {
    const {f, w, mcp, serviceFile} = await windowsRecovery(t);
    assert.equal((await mcp.ensure(w.context)).status, 'ok');
    const argsFile = path.join(w.serviceDir, 'launcher.args');
    const damageBoth = () => {
      damage(serviceFile);
      fs.writeFileSync(argsFile, 'broken');
    };
    damageBoth();
    // Stands in for the locked exe of a running launcher.
    const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
    fs.mkdirSync(stuck);
    w.events.length = 0;
    for (const [action, enabled] of [['disable', false], ['enable', true], ['removeAll']]) {
      const result = await mcp[action](w.context);
      assert.equal(result.reason, 'command_failed', action + ' ' + JSON.stringify(result));
      assert.deepEqual(w.events, [], action);
      if (enabled !== undefined) assert.equal(f.config().enabled, enabled, action);
    }
    assert.equal(fs.existsSync(f.paths.root), true);
    fs.rmdirSync(stuck);
    // Stands in for logging out, which ends the server.
    w.jobs.clear();
    const on = await mcp.enable(w.context);
    assert.equal(on.status, 'ok', JSON.stringify(on));
    damageBoth();
    w.jobs.clear();
    const removed = await mcp.removeAll(w.context);
    assert.equal(removed.status, 'ok', JSON.stringify(removed));
    assert.equal(fs.existsSync(f.paths.root), false);
  });
}

test('windows-run: a server started as administrator gives access_denied with advice', async t => {
  let elevated = false;
  const {f, w, mcp, serviceFile} = await windowsRecovery(t, {elevated: () => elevated});
  assert.equal((await mcp.ensure(w.context)).status, 'ok');
  elevated = true;
  const advice = 'MCP: stopping the running server needs administrator rights. ' +
    'Try again from an administrator terminal, or sign out, sign in and try again.';
  w.events.length = 0;
  for (const [action, args, enabled] of [
    ['removePlatform', ['claude'], true], ['disable', [], false], ['enable', [], true], ['removeAll', [], false],
  ]) {
    const result = await mcp[action](w.context, ...args);
    assert.equal(result.reason, 'access_denied', action + ' ' + JSON.stringify(result));
    assert.deepEqual(result.rows.slice(0, 2), ['MCP: failed (access_denied) — ' + serviceFile, advice], action);
    assert.equal(f.config().enabled, enabled, action);
  }
  assert.deepEqual(w.events, []);
  // Stands in for signing out and in, which ends the server.
  w.jobs.clear();
  const off = await mcp.disable(w.context);
  assert.equal(off.status, 'ok', JSON.stringify(off));
  assert.ok(!off.rows.includes(advice));
});

test('windows-run recovery: On restarts exactly once', async t => {
  const {w, mcp, jobName} = await windowsRecovery(t);
  assert.equal((await mcp.ensure(w.context, {restart: true})).status, 'ok');
  assert.deepEqual(w.events, ['spawn']);
  assert.equal((await mcp.disable(w.context)).status, 'ok');
  // A server that is still up although Off reported success.
  w.jobs.add(jobName());
  w.events.length = 0;
  assert.equal((await mcp.enable(w.context)).status, 'ok');
  assert.deepEqual(w.events, ['terminate', 'spawn']);
});

test('windows-run recovery: removal without an installed service succeeds', async t => {
  const {w, mcp} = await windowsRecovery(t, {registry: () => 1});
  const removed = await mcp.removeAll(w.context);
  assert.equal(removed.status, 'ok', JSON.stringify(removed));
  assert.deepEqual(w.registryCalls, ['query']);
});

test('a previous server copy removed after the restart is not reported', async t => {
  const f = fixture(t, {installed: ['claude']});
  const w = windowsService(t, f);
  const createMcpStep = await installed(t, {...f, context: w.context, options: w.options});
  const S = f.paths.serverDir;
  const next = miniPackage(t, {version: '2.0.0'});
  const before = w.spawns.length;
  const restarted = () => w.spawns.length > before;
  // The old server holds its copy until the restart.
  failRemove(t, target => target.startsWith(S + '.previous-') && !restarted());
  const result = await createMcpStep({...w.options, packageRoot: next.root}).ensure(w.context);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.ok(restarted());
  assert.deepEqual(leftoverEntries(f), []);
  assert.deepEqual(result.rows.filter(row => row.includes('old server copy not removed')), []);
});

test('launchd does not retry a failed previous copy removal after the restart', async t => {
  const f = fixture(t);
  const createMcpStep = await installed(t, f);
  const S = f.paths.serverDir;
  const next = miniPackage(t, {version: '2.0.0'});
  const restarted = () => f.calls.some(call => call[0] === 'launchctl' && call[1] === 'bootstrap');
  // A retry after the restart would succeed.
  failRemove(t, target => target.startsWith(S + '.previous-') && !restarted());
  f.calls.length = 0;
  const result = await createMcpStep({...f.options, packageRoot: next.root}).ensure(f.context);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.ok(restarted());
  const stuck = leftoverEntries(f);
  assert.equal(stuck.length, 1);
  assert.deepEqual(result.rows.filter(row => row.includes('old server copy not removed')),
    ['MCP: old server copy not removed — ' + path.join(f.paths.root, stuck[0])]);
});

const SKIP_PAIR_ON_WINDOWS = process.platform === 'win32' ? 'arc-pair is not registered on Windows' : false;

// Uses a small package, so these cases do not depend on the repository manifest.
async function pairFixture(t, options) {
  const {createMcpStep} = await loadStep();
  const f = fixture(t, options);
  const step = {...f.options, packageRoot: miniPackage(t).root, now: () => new Date(0)};
  return {...f, step, mcp: createMcpStep(step), createMcpStep,
    allow: () => JSON.parse(fs.readFileSync(f.claudeSettings, 'utf8')).permissions.allow,
    codexText: () => fs.readFileSync(f.codex, 'utf8'),
    uninstallSkill: id => fs.rmSync(path.join(f.context.userHome, '.' + id, 'skills/arc'), {recursive: true})};
}

test('arc-pair follows the arc registration', async t => {
  const f = await pairFixture(t, {installed: ['claude', 'codex', 'gemini']});
  const result = await f.mcp.ensure(f.context);
  assert.equal(result.status, 'ok', JSON.stringify(result));
  assert.deepEqual(result.rows, [CLAUDE_PAIR_ROW, CODEX_PAIR_ROW]);
  const {pairRegistrations, pairRemovalTargets} = f.config();
  assert.deepEqual(Object.entries(pairRegistrations).map(([id, entry]) => [id, entry.state]),
    [['claude', 'registered'], ['codex', 'registered'], ['gemini', 'unsupported']]);
  assert.equal(pairRemovalTargets, undefined);
  assert.deepEqual(f.claudePair(), {type: 'stdio', command: process.execPath, args: [f.paths.pairEntry]});
  assert.match(f.codexText(), /\[mcp_servers\.arc-pair\]/);

  const held = await pairFixture(t);
  fs.writeFileSync(held.codex, '[mcp_servers.arc]\nurl = "https://example.org/mcp"\n');
  await held.mcp.ensure(held.context);
  assert.deepEqual(Object.keys(held.config().pairRegistrations), ['claude']);
  assert.doesNotMatch(held.codexText(), /arc-pair/);
});

test('a user arc-pair entry is preserved on install and on removal', {skip: SKIP_PAIR_ON_WINDOWS}, async t => {
  const f = await pairFixture(t);
  const claudeEntry = {command: 'node', args: ['mine.mjs']};
  const codexEntry = '[mcp_servers.arc-pair]\ncommand = "node"\nargs = ["mine.mjs"]\n';
  f.setClaudePair(claudeEntry);
  fs.writeFileSync(f.codex, codexEntry, {mode: 0o600});
  const result = await f.mcp.ensure(f.context);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows, [
    'MCP: Claude arc-pair not registered (user entry preserved)', 'MCP: Codex arc-pair not registered (user entry preserved)']);
  assert.equal(fs.existsSync(f.claudeSettings), false);
  const removed = await f.mcp.removeAll(f.context);
  assert.deepEqual([removed.status, removed.rows], ['ok', []]);
  assert.deepEqual(f.claudePair(), claudeEntry);
  assert.equal(f.codexText().trimEnd(), codexEntry.trimEnd());
});

test('Claude allow rules follow arc-pair', async t => {
  const f = await pairFixture(t, {installed: ['claude']});
  fs.writeFileSync(f.claudeSettings, JSON.stringify({permissions: {allow: ['Bash(ls)']}}));
  assert.deepEqual((await f.mcp.ensure(f.context)).rows, [CLAUDE_PAIR_ROW]);
  assert.deepEqual(f.config().pairRegistrations.claude.permissions, {state: 'added', added: PAIR_RULES});
  assert.deepEqual((await f.mcp.ensure(f.context)).rows, []);
  assert.deepEqual(f.config().pairRegistrations.claude.permissions, {state: 'kept', added: PAIR_RULES});
  assert.deepEqual(f.allow(), ['Bash(ls)', ...PAIR_RULES]);
  await f.mcp.disable(f.context);
  assert.deepEqual(f.allow(), ['Bash(ls)']);
  await f.mcp.enable(f.context);
  assert.deepEqual(f.allow(), ['Bash(ls)', ...PAIR_RULES]);

  const settings = fs.readFileSync(f.claudeSettings);
  fs.writeFileSync(f.claudeSettings, '{');
  const failed = await f.mcp.removeAll(f.context);
  assert.deepEqual([failed.status, failed.reason], ['failed', 'unregister_failed']);
  assert.equal(fs.readFileSync(f.claudeSettings, 'utf8'), '{');
  assert.deepEqual(Object.keys(f.config().pairRemovalTargets), ['claude']);
  fs.writeFileSync(f.claudeSettings, settings);
  assert.equal((await f.mcp.removeAll(f.context)).status, 'ok');
  assert.deepEqual(f.allow(), ['Bash(ls)']);
  assert.equal(fs.existsSync(f.paths.root), false);
});

test('arc-pair allow rules that cannot be written are reported and retried', async t => {
  const f = await pairFixture(t, {installed: ['claude']});
  fs.writeFileSync(f.claudeSettings, '{');
  const result = await f.mcp.ensure(f.context);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows, [
    'MCP: Claude arc-pair registered; permissions.allow not changed (settings.json cannot be read or updated)']);
  fs.writeFileSync(f.claudeSettings, JSON.stringify({permissions: {deny: [PAIR_RULES[0]]}}));
  assert.deepEqual((await f.mcp.ensure(f.context)).rows,
    ['MCP: Claude arc-pair registered; pair_wait added to permissions.allow']);
  assert.deepEqual(f.allow(), [PAIR_RULES[1]]);
});

test('an arc-pair failure leaves arc registered', {skip: SKIP_PAIR_ON_WINDOWS}, async t => {
  const f = await pairFixture(t);
  f.pairFailures['add-json'] = 'unexpected';
  const result = await f.mcp.ensure(f.context);
  assert.deepEqual([result.status, result.reason], ['ok', undefined]);
  assert.equal(result.registrations.claude.state, 'registered');
  assert.deepEqual(result.rows.filter(row => row.includes('Claude')), ['MCP: Claude arc-pair failed (add_failed)']);

  f.pairFailures['add-json'] = 'Reading the JSON from stdin is refused inside a Claude Code session, because its permission prompt would not show the server.';
  const inside = await f.mcp.ensure(f.context);
  assert.equal(inside.status, 'ok');
  assert.deepEqual(inside.rows, ['MCP: Claude arc-pair failed (inside_client_session) — ' +
    'run the ARC install again from a terminal outside the Claude Code session']);
  assert.equal(fs.existsSync(f.claudeSettings), false);
});

test('arc-pair calls keep the Claude Code session marker out of the config', async t => {
  const f = await pairFixture(t, {installed: ['claude']});
  f.context.env.CLAUDECODE = '1';
  const seen = [];
  const mcp = f.createMcpStep({...f.step, run(file, args, options) {
    if (file === 'claude' && args[0] === 'mcp') seen.push([args.includes('arc-pair'), options.env.CLAUDECODE]);
    return f.step.run(file, args, options);
  }});
  assert.equal((await mcp.ensure(f.context)).status, 'ok');
  assert.deepEqual(seen, [[false, undefined], [false, undefined], [true, '1'], [true, '1']]);
  assert.equal(f.config().env.CLAUDECODE, undefined);
});

test('repeated provision and in-place update keep pairRegistrations', async t => {
  const f = await pairFixture(t);
  await f.mcp.ensure(f.context);
  const entries = [f.claudePair(), f.codexText()];
  await f.mcp.ensure(f.context);
  const {pairRegistrations, pairRemovalTargets} = f.config();
  assert.deepEqual([pairRegistrations?.claude.state, pairRegistrations?.codex.state], ['registered', 'registered']);
  for (const options of [{}, {restart: false, inPlace: true}]) {
    const result = await f.mcp.ensure(f.context, options);
    assert.deepEqual([result.status, result.rows], ['ok', []]);
    assert.deepEqual(f.config().pairRegistrations, pairRegistrations);
    assert.deepEqual(f.config().pairRemovalTargets, pairRemovalTargets);
    assert.deepEqual([f.claudePair(), f.codexText()], entries);
  }
});

test('disable, platform removal and full removal delete arc-pair', async t => {
  const f = await pairFixture(t);
  const gone = () => {
    assert.equal(f.claudePair(), undefined);
    assert.deepEqual(f.allow(), []);
  };
  await f.mcp.ensure(f.context);
  const disabled = await f.mcp.disable(f.context);
  assert.deepEqual([disabled.status, disabled.rows], ['ok', []]);
  gone();
  assert.doesNotMatch(f.codexText(), /arc-pair/);
  assert.equal(f.config().pairRegistrations.codex.state, 'not_registered');

  await f.mcp.enable(f.context);
  assert.ok(f.claudePair());
  f.uninstallSkill('claude');
  assert.equal((await f.mcp.removePlatform(f.context, 'claude')).status, 'ok');
  gone();
  assert.equal(f.config().pairRegistrations.claude.state, 'not_installed');
  assert.match(f.codexText(), /arc-pair/);

  f.uninstallSkill('codex');
  assert.equal((await f.mcp.removeAll(f.context)).status, 'ok');
  assert.doesNotMatch(f.codexText(), /arc-pair/);
  assert.equal(fs.existsSync(f.paths.root), false);
});

test('a failed arc-pair removal is retried', async t => {
  const f = await pairFixture(t);
  await f.mcp.ensure(f.context);
  f.pairFailures.remove = 'busy';
  f.uninstallSkill('claude');
  const failed = await f.mcp.removePlatform(f.context, 'claude');
  assert.deepEqual([failed.status, failed.reason], ['failed', 'unregister_failed']);
  assert.deepEqual(failed.rows, ['MCP: failed (unregister_failed)', 'MCP: Claude arc-pair failed (unregister_failed)']);
  assert.deepEqual(f.config().pairRemovalTargets.claude.home, path.join(f.context.userHome, '.claude'));
  assert.equal(f.config().registrations.claude.state, 'not_installed');
  f.uninstallSkill('codex');
  assert.equal((await f.mcp.removeAll(f.context)).reason, 'unregister_failed');
  assert.ok(f.config().pairRemovalTargets.claude);
  assert.ok(f.claudePair());
  delete f.pairFailures.remove;
  assert.equal((await f.mcp.removeAll(f.context)).status, 'ok');
  assert.equal(f.claudePair(), undefined);
  assert.equal(fs.existsSync(f.paths.root), false);

  const next = await pairFixture(t);
  await next.mcp.ensure(next.context);
  next.pairFailures.remove = 'busy';
  assert.equal((await next.mcp.disable(next.context)).status, 'failed');
  delete next.pairFailures.remove;
  assert.equal((await next.mcp.ensure(next.context)).status, 'ok');
  assert.equal(next.claudePair(), undefined);
  assert.equal(next.config().pairRemovalTargets, undefined);
});

const CODEX_APPROVE = 'default_tools_approval_mode = "approve"\n';
const PAIR_CHOICES = [
  ['nothing changed', PAIR_RULES, CODEX_APPROVE, [CLAUDE_PAIR_ROW, CODEX_PAIR_ROW]],
  ['one rule deleted and the mode changed', [PAIR_RULES[1]], 'default_tools_approval_mode = "prompt"\n',
    ['MCP: Claude arc-pair registered; pair_wait added to permissions.allow']],
  ['both rules and the mode deleted', [], '', []],
];

for (const [name, rules, mode, rows] of PAIR_CHOICES) {
  const choose = async t => {
    const f = await pairFixture(t);
    await f.mcp.ensure(f.context);
    fs.writeFileSync(f.claudeSettings, JSON.stringify({permissions: {allow: ['Bash(ls)', ...rules]}}));
    fs.writeFileSync(f.codex, f.codexText().replace(CODEX_APPROVE, mode));
    return f;
  };
  const kept = f => {
    assert.deepEqual(f.allow(), ['Bash(ls)', ...rules]);
    assert.match(f.codexText(), /\[mcp_servers\.arc-pair\]/);
    assert.deepEqual(f.codexText().match(/default_tools_approval_mode = .*\n/g) ?? [], mode ? [mode] : []);
  };

  test(`arc-pair choices survive Off and On: ${name}`, {skip: SKIP_PAIR_ON_WINDOWS}, async t => {
    const f = await choose(t);
    for (const offs of [1, 2]) {
      for (let count = 0; count < offs; count++) assert.equal((await f.mcp.disable(f.context)).status, 'ok');
      assert.deepEqual(f.allow(), ['Bash(ls)']);
      assert.doesNotMatch(f.codexText(), /arc-pair/);
      const on = await f.mcp.enable(f.context);
      assert.deepEqual([on.status, on.rows], ['ok', rows]);
      kept(f);
      assert.deepEqual((await f.mcp.ensure(f.context)).rows, []);
      kept(f);
    }
  });

  test(`arc-pair choices survive a retried removal: ${name}`, async t => {
    const f = await choose(t);
    const written = [fs.readFileSync(f.claudeSettings), fs.readFileSync(f.codex)];
    // The first Off cannot remove the Claude entry; the second cannot read either file.
    f.pairFailures.remove = 'busy';
    assert.equal((await f.mcp.disable(f.context)).reason, 'unregister_failed');
    delete f.pairFailures.remove;
    assert.equal((await f.mcp.disable(f.context)).status, 'ok');
    await f.mcp.enable(f.context);
    kept(f);
    fs.writeFileSync(f.claudeSettings, '{');
    fs.writeFileSync(f.codex, '[');
    assert.equal((await f.mcp.disable(f.context)).reason, 'unregister_failed');
    // Without a recorded rule there is nothing to delete, so the Claude settings are not read.
    assert.deepEqual(Object.keys(f.config().pairRemovalTargets), rules.length ? ['claude', 'codex'] : ['codex']);
    fs.writeFileSync(f.claudeSettings, written[0]);
    fs.writeFileSync(f.codex, written[1]);
    await f.mcp.enable(f.context);
    assert.equal(f.config().pairRemovalTargets, undefined);
    kept(f);
  });
}

test('an arc-pair install after a platform or full removal counts as the first one', async t => {
  const reinstall = (f, id) => {
    fs.mkdirSync(path.join(f.context.userHome, '.' + id, 'skills/arc'), {recursive: true});
    fs.writeFileSync(path.join(f.context.userHome, '.' + id, 'skills/arc/SKILL.md'), 'ARC');
  };
  const clear = f => {
    fs.writeFileSync(f.claudeSettings, '{"permissions": {"allow": []}}');
    fs.writeFileSync(f.codex, f.codexText().replace(CODEX_APPROVE, ''));
  };
  const first = f => {
    assert.deepEqual(f.allow(), PAIR_RULES);
    assert.ok(f.codexText().includes(CODEX_APPROVE));
  };
  for (const [name, off, failing] of [['removed', false, false], ['removed while Off', true, false], ['removal retried', false, true]]) {
    await t.test(name, async t => {
      const f = await pairFixture(t, {installed: ['claude', 'codex', 'gemini']});
      await f.mcp.ensure(f.context);
      clear(f);
      if (off) await f.mcp.disable(f.context);
      if (failing) f.pairFailures.remove = 'busy';
      const codex = f.codexText();
      for (const id of ['claude', 'codex']) {
        f.uninstallSkill(id);
        if (failing && id === 'codex') fs.writeFileSync(f.codex, '[');
        assert.equal((await f.mcp.removePlatform(f.context, id)).status, failing ? 'failed' : 'ok');
      }
      delete f.pairFailures.remove;
      if (failing) fs.writeFileSync(f.codex, codex);
      for (const id of ['claude', 'codex']) reinstall(f, id);
      await f.mcp.enable(f.context);
      first(f);
    });
  }
  const f = await pairFixture(t);
  await f.mcp.ensure(f.context);
  clear(f);
  for (const id of ['claude', 'codex']) f.uninstallSkill(id);
  assert.equal((await f.mcp.removeAll(f.context)).status, 'ok');
  for (const id of ['claude', 'codex']) reinstall(f, id);
  await f.mcp.ensure(f.context);
  first(f);
});

test('a server copy without the pair entry is rejected', async t => {
  const {createMcpStep} = await loadStep();
  const f = fixture(t);
  const broken = miniPackage(t);
  fs.rmSync(path.join(broken.root, 'lib/mcp/pair-server.mjs'));
  broken.writeManifest(broken.lines.filter(line => !line.endsWith('lib/mcp/pair-server.mjs')));
  const result = await createMcpStep({...f.options, packageRoot: broken.root}).ensure(f.context);
  assert.equal(result.reason, 'server_copy_failed');
  assert.deepEqual(result.rows, ['MCP: failed (server_copy_failed) — ' + path.join(broken.root, 'lib/mcp/pair-server.mjs')]);
  assert.deepEqual(f.calls, []);
});
