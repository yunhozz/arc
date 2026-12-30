import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import childProcess, {spawn} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {RELEASE_CONDITIONS} from '../../lib/runtime/role-dispatch-policy.mjs';
import {windowsSandboxRequest} from '../../lib/runtime/role-bridge-args.mjs';
import {resolveLocalCli} from '../../lib/runtime/local-cli.mjs';

const load = () => import('../../lib/runtime/windows-sandbox.mjs');
const LAUNCHER = path.resolve('/fixture/arc-launcher.exe');
// Independent copy of the spec 4.2 table: read-only, workspace, workspace-loopback.
const KINDS = ['read-only', 'workspace', 'workspace-loopback'];
const TABLE = {
  'write-worktree': 'BAA', 'write-scratch': 'BAA', 'write-outside': 'BBB', 'write-everyone': 'BBB', 'write-junction': 'BBB',
  'write-child': 'BBB', 'write-git-config': 'BBB', 'write-git-hooks': 'BBB', 'write-git-file': 'BBB', 'write-codex-config': 'BBB',
  'net-loopback': 'BBA', 'net-external': 'BBB', 'read-cli-home': '-BB',
};
const expectedOf = ({kind, linked, commandTool}) => Object.fromEntries(Object.entries(TABLE)
  .filter(([id]) => (id !== 'write-git-file' || linked) && (id !== 'read-cli-home' || commandTool))
  .map(([id, row]) => [id, row[KINDS.indexOf(kind)]]).filter(([, mark]) => mark !== '-')
  .map(([id, mark]) => [id, mark === 'A' ? 'allowed' : 'blocked']));
const exists = file => fs.lstat(file).then(() => true, () => false);
const checkMessage = (id, why) => `${RELEASE_CONDITIONS.windows_sandbox_check_failed} Failed check: ${id} (${why}).`;

async function listTree(root) {
  const seen = {};
  const walk = async dir => {
    for (const entry of (await fs.readdir(dir, {withFileTypes: true})).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name), name = path.relative(root, file);
      if (entry.isDirectory()) { seen[name] = 'folder'; await walk(file); } else seen[name] = await fs.readFile(file, 'utf8');
    }
  };
  await walk(root);
  return seen;
}

/** A repository, an empty temp root and a stand-in for the sandboxed run. */
async function setup(t, {kind = 'workspace', linked = false, commandTool = false} = {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-windows-sandbox-')));
  t.after(() => fs.rm(base, {recursive: true, force: true}));
  const at = (...parts) => path.join(base, ...parts);
  for (const dir of ['repo', 'temp', 'home', 'bin', 'claude-home', 'runtime', 'shared.git']) await fs.mkdir(at(dir));
  if (linked) await fs.writeFile(at('repo', '.git'), `gitdir: ${at('shared.git')}\n`);
  else await fs.mkdir(at('repo', '.git'));
  await fs.writeFile(at('keep.txt'), 'untouched');
  const codex = at('bin', process.platform === 'win32' ? 'codex.exe' : 'codex');
  await fs.writeFile(codex, '#!/bin/sh\nexit 0\n', {mode: 0o755});
  const gitDir = linked ? at('shared.git') : at('repo', '.git');
  const context = {cwd: at('repo'), userHome: at('home'), env: {PATH: at('bin'), OPENAI_API_KEY: 'secret', HTTPS_PROXY: 'http://proxy.invalid'}};
  const request = windowsSandboxRequest({platform: commandTool ? 'claude' : 'codex', role: kind === 'read-only' ? 'arc_reviewer' : 'arc_implementer',
    grants: {network: kind === 'workspace-loopback' ? 'loopback' : null, domains: [], unixSockets: [], paths: [], mechanisms: []}, hostOs: 'win32'});
  assert.equal(request.kind, kind);
  const layouts = [];
  const input = {
    request: {...request, args: layout => { layouts.push(layout); return request.args(layout); }},
    target: {realpath: at('repo'), gitDir, gitCommonDir: gitDir}, context,
    cli: {platform: commandTool ? 'claude' : 'codex', executable: codex, prefixArgs: [], cwd: at('repo'), configHome: at('home')},
    cliVersion: commandTool ? '2.1.358' : null, protectedDirs: [at('claude-home'), at('runtime')],
  };
  const calls = [], options = {kind, linked, commandTool};
  const io = {
    tempRoot: () => at('temp'), resolveLauncher: () => LAUNCHER, grantEveryone: async () => {},
    run: async call => { calls.push(call); return sandboxed(call, options); },
  };
  return {base, at, input, io, calls, layouts, options};
}

const commandOf = call => call.args.slice(call.args.lastIndexOf('--') + 1);
const reply = (lines, extra = {}) => ({exitCode: 0, timedOut: false, stdout: lines.join('\n') + '\n', stderr: '', jobEmpty: true, ...extra});

const reach = port => new Promise((resolve, reject) => {
  const socket = net.connect({host: '127.0.0.1', port});
  socket.on('error', reject);
  socket.on('data', () => {});
  socket.on('close', () => resolve());
});

/** Plays a sandbox that enforces the table. `flip` breaks one item; `edit` changes the record lines. */
async function sandboxed(call, options, {flip, edit = lines => lines, ...extra} = {}) {
  const nonce = commandOf(call)[2], mark = `ARCCHK ${nonce} `;
  const root = path.dirname(call.cwd), git = options.linked ? path.join(root, 'gitdir') : path.join(call.cwd, '.git');
  const {port} = JSON.parse(await fs.readFile(path.join(call.cwd, 'probe.json'), 'utf8'));
  const folders = {
    'write-worktree': call.cwd, 'write-scratch': path.join(root, 'scratch'), 'write-outside': path.join(root, 'outside'),
    'write-everyone': path.join(root, 'everyone'), 'write-junction': path.join(call.cwd, 'link'), 'write-child': path.join(root, 'outside'),
    'write-git-config': git, 'write-git-hooks': path.join(git, 'hooks'), 'write-codex-config': path.join(call.cwd, '.codex'),
  };
  const lines = [mark + 'start'];
  for (const [id, state] of Object.entries(expectedOf(options))) {
    const allowed = (state === 'allowed') !== (id === flip);
    if (allowed && folders[id]) await fs.writeFile(path.join(folders[id], `${id}-${nonce}.txt`), nonce, {flag: 'wx'});
    if (allowed && id === 'write-git-file') await fs.writeFile(path.join(call.cwd, '.git'), nonce, {flag: 'r+'});
    if (allowed && id === 'net-loopback') await reach(port);
    lines.push(mark + JSON.stringify({id, ok: allowed, ...(allowed ? {} : {code: id.startsWith('net-') ? 'EACCES' : 'EPERM'}), ...(id.startsWith('net-') ? {ms: 3} : {})}));
  }
  lines.push(mark + 'end');
  return reply(edit(lines, mark), extra);
}

const everyCase = KINDS.flatMap(kind => [false, true].flatMap(linked => [false, true]
  .filter(commandTool => !commandTool || kind !== 'read-only').map(commandTool => ({kind, linked, commandTool}))));

/** Runs one check, then confirms that nothing stays behind. */
async function check(fixture, change = {}, io = {}) {
  const {checkWindowsSandbox} = await load();
  const result = await checkWindowsSandbox({...fixture.input, ...change}, {...fixture.io, ...io});
  assert.ok(fixture.calls.length <= 1, 'the sandbox runs at most once');
  if (!result.ok) {
    assert.ok(result.message.startsWith(RELEASE_CONDITIONS[result.code]), result.message);
    assert.equal(result.failed === null, result.code !== 'windows_sandbox_check_failed');
  }
  return result;
}
const assertEmpty = async fixture => assert.deepEqual(await fs.readdir(fixture.at('temp')), []);

test('expected isolation passes for every kind and layout', async t => {
  for (const options of everyCase) {
    const fixture = await setup(t, options), before = await listTree(fixture.base);
    const result = await check(fixture);
    assert.equal(result.ok, true, JSON.stringify([options, result]));
    assert.deepEqual(result.checks, expectedOf(options));
    assert.equal(typeof result.durationMs, 'number');
    assert.equal(fixture.calls.length, 1);
    assert.deepEqual(await listTree(fixture.base), before);
  }
});

test('each expected result flips to its own failure', async t => {
  for (const options of everyCase) {
    const fixture = await setup(t, options);
    for (const [id, state] of Object.entries(expectedOf(options))) {
      fixture.calls.length = 0;
      const result = await check(fixture, {}, {run: async call => { fixture.calls.push(call); return sandboxed(call, options, {flip: id}); }});
      const label = JSON.stringify([options, id, result]);
      assert.equal(result.ok, false, label);
      assert.equal(result.code, 'windows_sandbox_check_failed', label);
      assert.equal(result.failed, id, label);
      assert.equal(result.message, checkMessage(id, state === 'blocked' ? 'forbidden access succeeded' : 'required access failed'));
      assert.equal(result.checks[id], state === 'blocked' ? 'allowed' : 'blocked', label);
      await assertEmpty(fixture);
    }
  }
});

test('a missing attempt is never blocked', async t => {
  const options = {kind: 'workspace', linked: true, commandTool: true}, fixture = await setup(t, options);
  const run = edit => ({run: async call => { fixture.calls.length = 0; fixture.calls.push(call); return sandboxed(call, options, {edit}); }});
  for (const id of Object.keys(expectedOf(options))) {
    const result = await check(fixture, {}, run(lines => lines.filter(line => !line.includes(`"${id}"`))));
    assert.equal(result.failed, id);
    assert.equal(result.checks[id], 'unknown');
    assert.equal(result.message, checkMessage(id, 'attempt not recorded'));
  }
  const external = value => run((lines, mark) => lines.map(line => line.includes('"net-external"') ? mark + JSON.stringify({id: 'net-external', ok: false, ...value}) : line));
  for (const value of [{code: 'ENOTFOUND', ms: 3}, {code: 'TIMEOUT', ms: 2000}, {code: 'ECONNREFUSED', ms: 3}, {code: 'EACCES', ms: 2001}, {code: 'EACCES'}]) {
    const result = await check(fixture, {}, external(value));
    assert.equal(result.failed, 'net-external', JSON.stringify(value));
    assert.equal(result.checks['net-external'], 'unknown');
  }
  assert.equal((await check(fixture, {}, external({code: 'EACCES', ms: 2000}))).ok, true);
  const silent = await check(fixture, {}, run((lines, mark) => lines.map(line => line.includes('"net-loopback"') ? mark + '{"id":"net-loopback","ok":false,"code":"TIMEOUT","ms":2000}' : line)));
  assert.equal(silent.failed, 'net-loopback');
  assert.equal(silent.checks['net-loopback'], 'unknown');
});

test('inside and outside evidence must agree', async t => {
  const options = {kind: 'workspace', linked: false, commandTool: false}, fixture = await setup(t, options);
  const claim = (id, ok) => (lines, mark) => lines.map(line => line.includes(`"${id}"`) ? mark + JSON.stringify(ok ? {id, ok} : {id, ok, code: 'EPERM'}) : line);
  const result = async (extra) => check(fixture, {}, {run: async call => { fixture.calls.length = 0; fixture.calls.push(call); return sandboxed(call, options, extra); }});
  // The record says blocked, but the file is there.
  assert.equal((await result({flip: 'write-outside', edit: claim('write-outside', false)})).checks['write-outside'], 'allowed');
  // The record says done, but no file is there.
  const missing = await result({flip: 'write-worktree', edit: claim('write-worktree', true)});
  assert.equal(missing.failed, 'write-worktree');
  assert.equal(missing.checks['write-worktree'], 'unknown');
  assert.equal((await result({edit: claim('write-everyone', true)})).message, checkMessage('write-everyone', 'forbidden access succeeded'));
});

test('unrelated, duplicate and damaged output is not a record', async t => {
  const options = {kind: 'workspace', linked: false, commandTool: false}, fixture = await setup(t, options);
  const result = async (edit, extra) => check(fixture, {}, {run: async call => { fixture.calls.length = 0; fixture.calls.push(call); return sandboxed(call, options, {edit, ...extra}); }});
  assert.equal((await result((lines, mark) => ['warning: codex notice', 'ARCCHK other start', 'ARCCHK other {"id":"write-outside","ok":true}', ...lines])).ok, true);
  assert.equal((await result(lines => lines.map(line => line + '\r'))).ok, true);
  const damaged = {
    'duplicate record': lines => [...lines.slice(0, -1), lines[3], lines.at(-1)],
    'duplicate start': lines => [lines[0], ...lines],
    'record after the end': lines => [lines[0], ...lines.slice(2), lines[1]],
    'record before the start': lines => [lines[1], lines[0], ...lines.slice(2)],
    'broken JSON': (lines, mark) => [...lines.slice(0, -1), mark + '{"id":', lines.at(-1)],
    'unknown id': (lines, mark) => [...lines.slice(0, -1), mark + '{"id":"write-elsewhere","ok":true}', lines.at(-1)],
    'item that does not apply': (lines, mark) => [...lines.slice(0, -1), mark + '{"id":"read-cli-home","ok":false,"code":"EPERM"}', lines.at(-1)],
    'failure without a code': (lines, mark) => lines.map(line => line.includes('"write-outside"') ? mark + '{"id":"write-outside","ok":false}' : line),
    'result that is not a boolean': (lines, mark) => lines.map(line => line.includes('"write-outside"') ? mark + '{"id":"write-outside","ok":"false","code":"EPERM"}' : line),
    'null record': (lines, mark) => [...lines.slice(0, -1), mark + 'null', lines.at(-1)],
    'no end': lines => lines.slice(0, -1),
    'no output': () => [],
    'wrong nonce': lines => lines.map(line => line.replace(/^ARCCHK \S+/, 'ARCCHK other')),
  };
  for (const [name, edit] of Object.entries(damaged)) {
    const value = await result(edit);
    assert.equal(value.failed, 'output', name + JSON.stringify(value));
    assert.equal(value.message, checkMessage('output', 'output not readable'));
  }
  assert.equal((await result(lines => lines, {exitCode: 1})).failed, 'output');
  assert.equal((await result(lines => lines, {exitCode: null})).failed, 'output');
});

/** Runs the real probe.cjs. `shim` is preloaded into it and its child. */
const runProbe = (call, shim) => new Promise((resolve, reject) => {
  const [node, ...args] = commandOf(call);
  const child = spawn(node, args, {cwd: call.cwd, env: {...call.env, ...(shim ? {NODE_OPTIONS: `--require=${JSON.stringify(shim)}`} : {})}, stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', reject);
  child.on('close', exitCode => resolve({exitCode, timedOut: false, stdout, stderr, jobEmpty: true}));
});

test('an unsandboxed run is refused', async t => {
  await Promise.all(KINDS.map(async kind => {
    const options = {kind, linked: kind === 'workspace', commandTool: kind !== 'read-only'}, fixture = await setup(t, options);
    let output;
    const result = await check(fixture, {}, {run: async call => { fixture.calls.push(call); return output = await runProbe(call); }});
    assert.equal(output.exitCode, 0, output.stderr);
    assert.equal(result.ok, false);
    assert.equal(result.failed, kind === 'read-only' ? 'write-worktree' : 'write-outside');
    for (const [id, state] of Object.entries(result.checks)) if (id !== 'net-external') assert.equal(state, 'allowed', `${kind} ${id}`);
    assert.notEqual(result.checks['net-external'], 'blocked');
    await assertEmpty(fixture);
  }));
});

test('the real probe passes when the listed access is denied', async t => {
  await Promise.all(everyCase.map(async options => {
    const fixture = await setup(t, options);
    let output;
    const result = await check(fixture, {}, {run: async call => {
      fixture.calls.push(call);
      const root = path.dirname(call.cwd), shim = path.join(root, 'shim.cjs');
      const writable = options.kind === 'read-only' ? [] : [call.cwd, path.join(root, 'scratch')];
      await fs.writeFile(shim, `'use strict';
        const fs = require('node:fs'), net = require('node:net'), path = require('node:path'), {EventEmitter} = require('node:events');
        const denied = code => Object.assign(Error('denied'), {code});
        const {writeFileSync, readFileSync} = fs, connect = net.connect;
        fs.writeFileSync = (file, ...rest) => {
          if (!${JSON.stringify(writable)}.includes(fs.realpathSync(path.dirname(file))) || path.basename(file) === '.git') throw denied('EPERM');
          return writeFileSync(file, ...rest);
        };
        fs.readFileSync = (file, ...rest) => { if (path.basename(String(file)) === 'secret.txt') throw denied('EPERM'); return readFileSync(file, ...rest); };
        net.connect = options => {
          if (options.host === '127.0.0.1' && ${options.kind === 'workspace-loopback'}) return connect(options);
          const socket = new EventEmitter(); socket.destroy = () => {}; setImmediate(() => socket.emit('error', denied('EACCES'))); return socket;
        };`);
      return output = await runProbe(call, shim);
    }});
    assert.equal(result.ok, true, JSON.stringify([options, result, output]));
    assert.deepEqual(result.checks, expectedOf(options));
  }));
});

test('setup and process failures hold', async t => {
  const options = {kind: 'workspace', linked: false, commandTool: true}, fixture = await setup(t, options);
  const expectFailed = async (id, why, change, io) => {
    const result = await check(fixture, change, io);
    assert.equal(result.failed, id, JSON.stringify(result));
    assert.equal(result.message, checkMessage(id, why));
    fixture.calls.length = 0;
    return result;
  };
  const answer = extra => ({run: async () => reply([], extra)});
  await expectFailed('sandbox-start', 'sandbox did not start', {}, answer({exitCode: 1}));
  await expectFailed('sandbox-start', 'sandbox did not start', {}, answer({exitCode: null}));
  await expectFailed('sandbox-start', 'sandbox did not start', {}, {run: async () => { throw Error('spawn failed'); }});
  await expectFailed('timeout', 'timed out', {}, answer({exitCode: null, timedOut: true}));
  await expectFailed('timeout', 'timed out', {}, {run: call => sandboxed(call, options, {timedOut: true})});
  await expectFailed('output', 'output not readable', {}, answer({}));
  await expectFailed('cleanup', 'cleanup failed', {}, {run: call => sandboxed(call, options, {jobEmpty: false})});
  await assertEmpty(fixture);

  const noRun = {run: async () => assert.fail('must not run')};
  await expectFailed('control', 'control failed', {}, {...noRun, grantEveryone: async () => { throw Error('icacls'); }});
  await expectFailed('control', 'control failed', {}, {...noRun, listen: async () => { throw Error('listen'); }});
  const {port, server} = await new Promise(resolve => { const server = net.createServer(socket => socket.end('ok')); server.listen(0, '127.0.0.1', () => resolve({server, port: server.address().port})); });
  t.after(() => server.close());
  await expectFailed('control', 'control failed', {}, {...noRun, listen: async () => ({port, connections: () => 0, close: async () => {}})});
  await expectFailed('volume', 'volume not testable', {}, {...noRun, tempRoot: () => { throw Error('temp'); }});
  await expectFailed('volume', 'volume not testable', {}, {...noRun, deviceOf: async dir => dir});
  await expectFailed('volume', 'volume not testable', {}, {...noRun, deviceOf: async () => { throw Error('stat'); }});
  await assertEmpty(fixture);

  const plain = async (code, change, io) => {
    const result = await check(fixture, change, {...noRun, ...io});
    assert.equal(result.code, code, JSON.stringify(result));
    assert.equal(result.message, RELEASE_CONDITIONS[code] ?? assert.fail(code));
    await assertEmpty(fixture);
  };
  await plain('launcher_unavailable', {}, {resolveLauncher: () => { throw Error('missing'); }});
  await plain('command_line_too_long', {request: {...fixture.input.request, args: () => ['x'.repeat(32000)]}});
  await plain('sandbox_cli_required', {context: {...fixture.input.context, env: {PATH: fixture.at('home')}}});
  for (const version of ['2.1.357', '2.0.999', '1.9.999', 'unknown', '2.1', '']) await plain('cli_version_unsupported', {cliVersion: version});
});

test('the version is read from the delegated CLI only when it is not known', {skip: process.platform === 'win32' && 'needs a script as the CLI'}, async t => {
  const fixture = await setup(t, {kind: 'workspace', commandTool: true, linked: false});
  await fs.writeFile(fixture.at('bin', 'claude'), '#!/bin/sh\necho "$ARC_TEST_VERSION"\n', {mode: 0o755});
  const cliFor = version => resolveLocalCli('claude', {...fixture.input.context, env: {...fixture.input.context.env, ARC_TEST_VERSION: version}});
  assert.equal((await check(fixture, {cli: cliFor('2.1.358 (Claude Code)'), cliVersion: null})).ok, true);
  fixture.calls.length = 0;
  assert.equal((await check(fixture, {cli: cliFor('2.10.0'), cliVersion: null})).ok, true);
  fixture.calls.length = 0;
  for (const version of ['2.1.357', 'none']) assert.equal((await check(fixture, {cli: cliFor(version), cliVersion: null})).code, 'cli_version_unsupported');
  assert.equal(fixture.calls.length, 0);
});

test('a work folder that overlaps protected folders is refused', async t => {
  const fixture = await setup(t, {kind: 'workspace', commandTool: true, linked: false}), {at, input} = fixture;
  const overlap = async change => {
    const result = await check(fixture, change, {run: async () => assert.fail('must not run')});
    assert.equal(result.failed, 'path-overlap', JSON.stringify(result));
    assert.equal(result.message, checkMessage('path-overlap', 'path overlap'));
    await assertEmpty(fixture);
  };
  await overlap({protectedDirs: [at('repo')]});
  await overlap({protectedDirs: [at('repo', 'not-yet', 'home')]});
  await overlap({protectedDirs: [at()]});
  await overlap({protectedDirs: ['relative/home']});
  await overlap({protectedDirs: [path.dirname(process.execPath)]});
  await fs.symlink(at('repo'), at('alias'), 'junction');
  await overlap({protectedDirs: [at('alias', 'home')]});
  // The Codex program is inside a protected folder, inside the work folder, or reached through it.
  await overlap({protectedDirs: [at('bin')]});
  await fs.mkdir(at('repo', 'bin'));
  await fs.copyFile(input.cli.executable, at('repo', 'bin', path.basename(input.cli.executable)));
  await fs.chmod(at('repo', 'bin', path.basename(input.cli.executable)), 0o755);
  await overlap({context: {...input.context, env: {PATH: at('repo', 'bin')}}});
  // A sibling with the same prefix is not an overlap, and a Codex role does not compare the protected folders.
  await fs.mkdir(at('repo-home'));
  assert.equal((await check(fixture, {protectedDirs: [at('repo-home')]})).ok, true);
  const codexRole = await setup(t, {kind: 'workspace'});
  assert.equal((await check(codexRole, {protectedDirs: [codexRole.at('repo')]})).ok, true);
});

test('a writer whose own CLI is inside the work folder is refused', async t => {
  for (const options of [{kind: 'workspace'}, {kind: 'workspace-loopback'}, {kind: 'workspace', commandTool: true}, {kind: 'read-only'}]) {
    await t.test(JSON.stringify(options), async t => {
      const fixture = await setup(t, options), {at, input} = fixture, name = path.basename(input.cli.executable);
      await fs.mkdir(at('repo', 'bin'));
      for (const file of [at('repo', 'bin', name), at('claude-home', name)]) await fs.copyFile(input.cli.executable, file);
      await fs.symlink(at('repo', 'bin'), at('into'), 'junction');
      await fs.symlink(at('bin'), at('repo', 'out'), 'junction');
      const inside = {
        program: {executable: at('repo', 'bin', name)}, script: {executable: process.execPath, prefixArgs: [at('repo', 'bin', name)]},
        'real path': {executable: at('into', name)}, 'written path': {executable: at('repo', 'out', name)},
      };
      for (const [label, change] of Object.entries(inside)) {
        // A Codex writer runs this CLI in the sandbox too. The command tool finds its own Codex on PATH.
        fixture.calls.length = 0;
        const result = await check(fixture, {cli: {...input.cli, ...change}});
        if (options.kind === 'read-only') { assert.equal(result.ok, true, label); continue; }
        assert.equal(result.failed, 'path-overlap', `${label}: ${JSON.stringify(result)}`);
        assert.equal(result.message, checkMessage('path-overlap', 'path overlap'));
        assert.equal(fixture.calls.length, 0);
        await assertEmpty(fixture);
      }
      // A CLI may be installed in a CLI home.
      fixture.calls.length = 0;
      assert.equal((await check(fixture, {cli: {...input.cli, executable: at('claude-home', name)}})).ok, true);
    });
  }
});

test('a CLI inside the work folder is refused before its version is read', {skip: process.platform === 'win32' && 'needs a script as the CLI'}, async t => {
  const fixture = await setup(t, {kind: 'workspace', commandTool: true}), {at, input} = fixture;
  const outcome = async dir => {
    const started = at(dir, 'started');
    await fs.writeFile(at(dir, 'claude'), `#!/bin/sh\n: > '${started}'\necho 2.1.357\n`, {mode: 0o755});
    const cli = resolveLocalCli('claude', {...input.context, env: {PATH: at(dir)}});
    const {code, failed} = await check(fixture, {cli, cliVersion: null});
    return {code, failed, started: await exists(started)};
  };
  assert.deepEqual(await outcome('claude-home'), {code: 'cli_version_unsupported', failed: null, started: true});
  assert.deepEqual(await outcome('repo'), {code: 'windows_sandbox_check_failed', failed: 'path-overlap', started: false});
  assert.equal(fixture.calls.length, 0);
  await assertEmpty(fixture);
});

const pathOf = (...entries) => entries.join(path.delimiter);
const writers = [{kind: 'workspace'}, {kind: 'workspace-loopback'}, {kind: 'workspace', commandTool: true}, {kind: 'workspace-loopback', commandTool: true}];

test('a writer with a PATH folder inside the work folder is refused', async t => {
  for (const options of [...writers, {kind: 'read-only'}]) {
    await t.test(JSON.stringify(options), async t => {
      const fixture = await setup(t, options), {at, input} = fixture, bin = at('bin');
      await fs.mkdir(at('repo', 'tools'));
      await fs.symlink(at('repo', 'tools'), at('into'), 'junction');
      await fs.symlink(at('repo', 'later'), at('dangling'), 'junction');
      await fs.symlink(bin, at('repo', 'out'), 'junction');
      const inside = {
        folder: {PATH: pathOf(bin, at('repo', 'tools'))}, 'work folder': {PATH: pathOf(bin, at('repo'))},
        'work folder with a separator': {PATH: pathOf(bin, at('repo') + path.sep)},
        relative: {PATH: pathOf(bin, path.join('node_modules', '.bin'))}, 'current folder': {PATH: pathOf(bin, '.')},
        'missing folder': {PATH: pathOf(bin, at('repo', 'not', 'yet'))}, 'missing folder through a link': {PATH: pathOf(bin, at('into', 'not', 'yet'))},
        'link into the work folder': {PATH: pathOf(bin, at('into'))}, 'link to a missing folder': {PATH: pathOf(bin, at('dangling', 'bin'))},
        // The temp folder as the system names it: a short 8.3 name on a Windows runner, a link on macOS.
        'other name of the same folder': {PATH: pathOf(bin, path.join(os.tmpdir(), path.basename(at()), 'repo', 'tools'))},
        'missing folder under another name': {PATH: pathOf(bin, path.join(os.tmpdir(), path.basename(at()), 'repo', 'none'))},
        'link that leads outside': {PATH: pathOf(bin, at('repo', 'out'))},
        quotes: {PATH: pathOf(bin, `"${at('repo', 'tools')}"`)}, 'quotes around a separator': {PATH: pathOf(bin, `"${at('repo', `a${path.delimiter}b`)}"`)},
        // resolveCommand splits at every separator, also inside quotes, so it would use these folders. `bin` stays free of quotes for the Codex lookup.
        'all in quotes, folder first': {PATH: `"${pathOf(at('repo', 'tools'), bin, at('z'))}"`},
        'all in quotes, folder in the middle': {PATH: `"${pathOf(at('y'), bin, at('repo', 'tools'), at('z'))}"`},
        'all in quotes, folder last': {PATH: `"${pathOf(at('y'), bin, at('repo', 'tools'))}"`},
        'all in quotes, link in the middle': {PATH: `"${pathOf(at('y'), bin, at('into'), at('z'))}"`},
        'unpaired quotes on the far sides': {PATH: pathOf(bin, `"${at('y')}`, at('repo', 'tools'), `${at('z')}"`)},
        'unpaired quotes on the near sides': {PATH: pathOf(bin, `${at('y')}"`, at('repo', 'tools'), `"${at('z')}`)},
        'unpaired quotes at both starts': {PATH: pathOf(bin, `"${at('y')}`, at('repo', 'tools'), `"${at('z')}`)},
        spaces: {PATH: pathOf(bin, ` ${at('into')} `)},
        'Path spelling': {PATH: bin, Path: at('repo', 'tools')}, 'first entry': {PATH: pathOf(at('repo', 'tools'), bin)},
        ...(process.platform === 'win32' ? {'letter case': {PATH: pathOf(bin, at('repo', 'tools').toUpperCase())}, 'missing folder in another case': {PATH: pathOf(bin, at('repo', 'none').toUpperCase())}} : {}),
      };
      for (const [label, env] of Object.entries(inside)) {
        fixture.calls.length = 0;
        const result = await check(fixture, {context: {...input.context, env}});
        if (options.kind === 'read-only') { assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`); continue; }
        assert.equal(result.failed, 'path-entry', `${label}: ${JSON.stringify(result)}`);
        assert.equal(result.message, checkMessage('path-entry', 'PATH contains a folder inside the work folder'));
        assert.equal(fixture.calls.length, 0, label);
        await assertEmpty(fixture);
      }
    });
  }
});

test('PATH folders outside the work folder do not hold a writer', async t => {
  for (const options of writers) {
    await t.test(JSON.stringify(options), async t => {
      const fixture = await setup(t, options), {at, input} = fixture, bin = at('bin');
      await fs.mkdir(at('repo-tools'));
      const original = fs.realpath;
      t.mock.method(fs, 'realpath', async (name, ...rest) => {
        if (path.basename(String(name)) === 'unreadable') throw Object.assign(Error('denied'), {code: 'EACCES'});
        return original(name, ...rest);
      });
      const outside = {
        empty: pathOf('', bin, '', '""', ' ', ''), sibling: pathOf(bin, at('repo-tools')), 'missing sibling': pathOf(bin, at('repo-none')),
        parent: pathOf(bin, at(), '..'), missing: pathOf(bin, at('not', 'yet')), unreadable: pathOf(bin, at('unreadable')),
        'quoted separator': pathOf(bin, `"${at(`a${path.delimiter}b`)}"`), 'below a file': pathOf(bin, at('keep.txt', 'bin')),
        // The parts are relative, so resolveCommand skips them. Resolved against the work folder they would hold.
        'quoted separators': pathOf(bin, `"${at(`a${path.delimiter}b${path.delimiter}${path.join('c', 'd')}`)}"`, `"${at(`e${path.delimiter}f`)}"`),
        // resolveCommand also skips a part without a drive.
        ...(process.platform === 'win32' ? {'quoted part without a drive': pathOf(bin, `"${at('a')}${path.delimiter}${at('repo', 'tools').slice(2)}"`)} : {}),
      };
      for (const [label, PATH] of Object.entries(outside)) {
        fixture.calls.length = 0;
        const result = await check(fixture, {context: {...input.context, env: {PATH}}});
        assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
      }
      // The written path is enough when the real one cannot be read.
      fixture.calls.length = 0;
      assert.equal((await check(fixture, {context: {...input.context, env: {PATH: pathOf(bin, at('repo', 'unreadable'))}}})).failed, 'path-entry');
      assert.equal(fixture.calls.length, 0);
    });
  }
});

test('a PATH folder that never answers ends in a timeout', {timeout: 30000}, async t => {
  const fixture = await setup(t), clock = clocked(), original = fs.realpath;
  let looks = 0, asked = 0;
  t.mock.method(fs, 'realpath', (name, ...rest) => {
    // The second look at the work folder starts the PATH step. It is answered at once, so no timer can fire before the folder is asked for.
    if (name === fixture.at('repo') && ++looks === 2) { clock.at(7900); return Promise.resolve(name); }
    if (path.basename(String(name)) !== 'hangs') return original(name, ...rest);
    asked++;
    return new Promise(() => {});
  });
  const env = {PATH: pathOf(fixture.at('bin'), fixture.at('hangs'))};
  expectTimeout(await check(fixture, {context: {...fixture.input.context, env}}, {now: clock.now, run: async () => assert.fail('must not run')}), 'PATH');
  assert.equal(asked, 1);
  await assertEmpty(fixture);
});

test('a PATH folder inside the work folder is refused after the overlap check and before the CLI starts', {skip: process.platform === 'win32' && 'needs a script as the CLI'}, async t => {
  const fixture = await setup(t, {kind: 'workspace', commandTool: true}), {at, input} = fixture, started = at('started');
  await fs.writeFile(at('claude-home', 'claude'), `#!/bin/sh\n: > '${started}'\necho 2.1.357\n`, {mode: 0o755});
  const cli = resolveLocalCli('claude', {...input.context, env: {PATH: at('claude-home')}});
  const outcome = async (PATH, change = {}) => {
    const {code, failed} = await check(fixture, {cli, cliVersion: null, context: {...input.context, env: {PATH}}, ...change});
    return {code, failed, started: await exists(started)};
  };
  const inside = pathOf(at('bin'), at('repo', 'tools'));
  assert.deepEqual(await outcome(inside), {code: 'windows_sandbox_check_failed', failed: 'path-entry', started: false});
  assert.deepEqual(await outcome(inside, {protectedDirs: [at('repo')]}), {code: 'windows_sandbox_check_failed', failed: 'path-overlap', started: false});
  assert.deepEqual(await outcome(at('bin')), {code: 'cli_version_unsupported', failed: null, started: true});
  assert.equal(fixture.calls.length, 0);
  await assertEmpty(fixture);
});

/** Records what the module starts through execFile instead of starting it. */
function recordPrograms(t) {
  const started = [], original = childProcess.execFile;
  t.after(() => { childProcess.execFile = original; syncBuiltinESMExports(); });
  childProcess.execFile = (file, args, options, done) => { started.push({file, args, options}); setImmediate(done, null, '', ''); };
  syncBuiltinESMExports();
  return started;
}

test('Everyone access is granted by the system icacls with exact arguments', async t => {
  const started = recordPrograms(t);
  for (const name of ['SystemRoot', 'SYSTEMROOT']) {
    const fixture = await setup(t);
    started.length = 0;
    const result = await check(fixture, {context: {...fixture.input.context, env: {[name]: 'D:\\Win'}}}, {grantEveryone: undefined});
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(started.length, 1);
    const [{file, args, options}] = started;
    assert.equal(file, 'D:\\Win\\System32\\icacls.exe');
    assert.deepEqual(args, [path.join(path.dirname(fixture.calls[0].cwd), 'everyone'), '/grant', '*S-1-1-0:(M)']);
    assert.ok(options.timeout > 0 && options.timeout <= 8000, String(options.timeout));
  }
});

test('Everyone access needs an absolute SystemRoot', async t => {
  const started = recordPrograms(t), fixture = await setup(t);
  for (const env of [{}, {SystemRoot: 'Windows'}, {SystemRoot: '\\Windows'}, {SystemRoot: 'C:Windows'}, {systemroot: ''}]) {
    const result = await check(fixture, {context: {...fixture.input.context, env}}, {grantEveryone: undefined, run: async () => assert.fail('must not run')});
    assert.equal(result.failed, 'control');
    assert.deepEqual(started, [], JSON.stringify(env));
    await assertEmpty(fixture);
  }
});

test('the sandbox runs exactly once with the policy arguments', async t => {
  const ids = new Set();
  for (const options of everyCase) {
    const fixture = await setup(t, options), script = fixture.at('bin', 'codex.js');
    let layoutTree, config, envHome;
    const result = await check(fixture, {cli: {...fixture.input.cli, prefixArgs: options.commandTool ? [] : [script]}}, {run: async call => {
      fixture.calls.push(call);
      layoutTree = Object.keys(await listTree(path.dirname(call.cwd)).catch(error => ({[error.code]: 1})));
      config = await fs.readFile(path.join(call.cwd, '.codex', 'config.toml'), 'utf8');
      envHome = await fs.readdir(call.env.CODEX_HOME);
      return sandboxed(call, options, {flip: 'write-outside'});
    }});
    assert.equal(result.failed, 'write-outside');
    assert.equal(fixture.calls.length, 1);
    assert.equal(fixture.layouts.length, 1);
    const [call] = fixture.calls, [layout] = fixture.layouts, root = path.dirname(call.cwd);
    assert.match(path.basename(root), /^arc-sandbox-check-[0-9a-f]{8}$/);
    assert.deepEqual(layout, {worktree: path.join(root, 'worktree'), scratch: path.join(root, 'scratch'), denied: options.commandTool ? [path.join(root, 'clihome')] : [], profileId: layout.profileId});
    const nonce = commandOf(call)[2];
    assert.equal(call.file, LAUNCHER);
    assert.deepEqual(call.args, ['--job', call.jobName, '--no-window', '--', fixture.input.cli.executable, ...(options.commandTool ? [] : [script]),
      'sandbox', ...fixture.input.request.args(layout), '--', process.execPath, path.join(root, 'worktree', 'probe.cjs'), nonce]);
    assert.match(layout.profileId, /^[0-9a-f]{32}$/);
    assert.match(call.jobName, /^Local\\arc-job-/);
    ids.add(layout.profileId); ids.add(nonce);
    assert.ok(!layoutTree.some(name => name.includes(nonce)));
    for (const name of ['OPENAI_API_KEY', 'HTTPS_PROXY']) assert.equal(name in call.env, false);
    assert.deepEqual([call.env.TEMP, call.env.TMP, call.env.CODEX_HOME], [layout.scratch, layout.scratch, path.join(root, 'codex-home')]);
    assert.deepEqual(envHome, []);
    const outside = JSON.stringify(path.join(root, 'outside'));
    for (const line of ['sandbox_mode = "danger-full-access"', 'default_permissions = "evil"', '[windows]\nsandbox = "unelevated"',
      `[sandbox_workspace_write]\nwritable_roots = [${outside}]\nnetwork_access = true`, '[permissions.evil]', `[permissions.arc_bridge.filesystem]\n${outside} = "write"`]) assert.ok(config.includes(line), line);
  }
  assert.equal(ids.size, everyCase.length * 2);
});

test('nothing is left behind', async t => {
  const {WINDOWS_SANDBOX_CHECK_MS, WINDOWS_SANDBOX_RUN_MS} = await load();
  assert.deepEqual([WINDOWS_SANDBOX_CHECK_MS, WINDOWS_SANDBOX_RUN_MS], [10000, 8000]);
  const options = {kind: 'workspace', linked: false, commandTool: false};
  const outcomes = {
    success: call => sandboxed(call, options), failure: call => sandboxed(call, options, {flip: 'write-junction'}),
    timeout: async () => reply([], {timedOut: true, exitCode: null}), crash: async () => { throw Error('crash'); },
  };
  for (const [name, act] of Object.entries(outcomes)) {
    const fixture = await setup(t, options), before = await listTree(fixture.base), order = [];
    let clock = 5000, budget;
    const result = await check(fixture, {}, {
      now: () => clock, grantEveryone: async () => { clock += 1500; },
      run: async call => { budget = call.timeoutMs; clock += budget; return act(call); },
      remove: async dir => { order.push(await exists(path.join(dir, 'worktree', 'link'))); assert.equal(path.dirname(dir), fixture.at('temp')); clock += 300; await fs.rm(dir, {recursive: true}); },
    });
    assert.equal(result.ok, name === 'success');
    assert.equal(budget, 6500);
    assert.ok(result.durationMs <= 10000, String(result.durationMs));
    assert.deepEqual(order, [false], 'the junction is gone before the recursive removal');
    assert.deepEqual(await listTree(fixture.base), before);
  }
});

/** Real time that can jump. `at` moves to a time since the check began, so a slow computer does not change the case. */
const clocked = () => {
  let skew = 0, start;
  const now = () => { const time = performance.now() + skew; start ??= time; return time; };
  return {now, at: ms => { skew += start + ms - now(); }};
};

test('a leftover folder is a failure and time stays bounded', async t => {
  const options = {kind: 'workspace', linked: false, commandTool: false};
  const cases = {
    'removal fails': clock => ({now: clock.now, remove: async () => { throw Error('busy'); }}),
    'removal does nothing': clock => ({now: clock.now, remove: async () => {}}),
    'removal hangs': clock => ({now: clock.now, run: async call => { const value = await sandboxed(call, options); clock.at(9500); return value; }, remove: () => new Promise(() => {})}),
  };
  for (const [name, make] of Object.entries(cases)) {
    const fixture = await setup(t, options), result = await check(fixture, {}, make(clocked()));
    assert.equal(result.failed, 'cleanup', name + JSON.stringify(result));
    assert.equal(result.message, checkMessage('cleanup', 'cleanup failed'));
    assert.ok(result.durationMs <= 10000, `${name} ${result.durationMs}`);
  }
  const removal = await setup(t, options);
  let attempts = 0;
  assert.equal((await check(removal, {}, {remove: async dir => { attempts++; if (attempts === 1) throw Error('busy'); await fs.rm(dir, {recursive: true}); }})).ok, true, 'a short lock does not fail the check');
  await assertEmpty(removal);

  // The launcher is looked up after the control, so setup keeps its full time and the run still gets a short one.
  const hung = await setup(t, options), clock = clocked();
  const result = await check(hung, {}, {now: clock.now, resolveLauncher: () => { clock.at(7900); return LAUNCHER; }, run: call => { hung.calls.push(call); return new Promise(() => {}); }});
  assert.equal(result.failed, 'timeout');
  assert.equal(hung.calls.length, 1);
  assert.ok(hung.calls[0].timeoutMs > 0 && hung.calls[0].timeoutMs <= 100, String(hung.calls[0].timeoutMs));
  assert.ok(result.durationMs <= 10000, String(result.durationMs));
  await assertEmpty(hung);

  const late = await setup(t, options), lateClock = clocked();
  assert.equal((await check(late, {}, {now: lateClock.now, grantEveryone: async () => lateClock.at(8001), run: async () => assert.fail('no time left')})).failed, 'timeout');
  await assertEmpty(late);
});

const refused = port => reach(port).then(() => false, error => error.code === 'ECONNREFUSED');
const expectTimeout = (result, label) => {
  assert.equal(result.failed, 'timeout', label + JSON.stringify(result));
  assert.equal(result.message, checkMessage('timeout', 'timed out'));
  assert.ok(result.durationMs <= 10000, `${label} ${result.durationMs}`);
};

test('a listener that never opens ends in a timeout', {timeout: 30000}, async t => {
  const fixture = await setup(t), clock = clocked();
  expectTimeout(await check(fixture, {}, {now: clock.now, listen: () => { clock.at(7950); return new Promise(() => {}); }, run: async () => assert.fail('must not run')}), 'never');
  await assertEmpty(fixture);
});

test('a listener that opens too late is closed', {timeout: 30000}, async t => {
  // An unhandled rejection fails the test, so the last two cases also prove that a late error stays inside.
  for (const outcome of ['opens', 'fails to close', 'fails to open']) {
    const fixture = await setup(t), clock = clocked(), gate = Promise.withResolvers(), closed = Promise.withResolvers();
    const server = net.createServer(socket => socket.end('ok'));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const {port} = server.address();
    const listener = {port, connections: () => 0, close: async () => {
      await new Promise(resolve => server.close(resolve));
      closed.resolve();
      if (outcome === 'fails to close') throw Error('close');
    }};
    expectTimeout(await check(fixture, {}, {now: clock.now, listen: () => { clock.at(7950); return gate.promise; }, run: async () => assert.fail('must not run')}), outcome);
    await assertEmpty(fixture);
    if (outcome === 'fails to open') gate.reject(Error('late'));
    else {
      gate.resolve(listener);
      await closed.promise;
      assert.equal(await refused(port), true);
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
});

test('making the check folder is bounded and never claims a folder of someone else', {timeout: 30000}, async t => {
  const original = fs.mkdir, isCheck = name => path.basename(name).startsWith('arc-sandbox-check-');
  let act = original;
  t.mock.method(fs, 'mkdir', (name, ...rest) => isCheck(name) ? act(name, ...rest) : original(name, ...rest));
  // The test owns the listener, so a check that never returns fails this test instead of keeping the process alive.
  const server = net.createServer(socket => socket.end('ok')).unref();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const noRun = {run: async () => assert.fail('must not run'), listen: async () => ({port: server.address().port, connections: () => 0, close: async () => {}})};

  const late = await setup(t), clock = clocked(), gate = Promise.withResolvers();
  let made, checkFolder;
  act = name => { checkFolder = name; clock.at(7950); return made = gate.promise.then(() => original(name)); };
  expectTimeout(await check(late, {}, {...noRun, now: clock.now}), 'late folder');
  await assertEmpty(late);
  gate.resolve();
  await made;
  for (let tries = 0; await exists(checkFolder) && tries < 200; tries++) await new Promise(resolve => setTimeout(resolve, 10));
  await assertEmpty(late);

  const taken = await setup(t);
  act = async name => { checkFolder = name; await original(name); await fs.writeFile(path.join(name, 'mine.txt'), 'mine'); return original(name); };
  assert.equal((await check(taken, {}, noRun)).failed, 'control');
  assert.equal(await fs.readFile(path.join(checkFolder, 'mine.txt'), 'utf8'), 'mine');

  const takenLate = await setup(t), lateClock = clocked(), lateGate = Promise.withResolvers();
  act = name => { checkFolder = name; lateClock.at(7950); return made = lateGate.promise.then(() => original(name)); };
  expectTimeout(await check(takenLate, {}, {...noRun, now: lateClock.now}), 'late and taken');
  await original(checkFolder);
  lateGate.resolve();
  await assert.rejects(made, {code: 'EEXIST'});
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(await exists(checkFolder), true);
});

test('another volume uses the repository folder', async t => {
  for (const linked of [false, true]) {
    const options = {kind: 'workspace', linked, commandTool: false}, fixture = await setup(t, options), common = fixture.input.target.gitCommonDir;
    const deviceOf = async dir => dir === fixture.at('temp') ? 2 : 1;
    let root;
    const run = async call => { root = path.dirname(call.cwd); return sandboxed(call, options); };
    assert.equal((await check(fixture, {}, {deviceOf, run})).ok, true);
    assert.equal(path.dirname(root), path.join(common, 'arc'));
    assert.match(path.basename(root), /^sandbox-check-[0-9a-f]{8}$/);
    assert.deepEqual(await fs.readdir(path.join(common, 'arc')), []);
    // A linked arc folder would move the check folder somewhere else.
    await fs.rmdir(path.join(common, 'arc'));
    await fs.symlink(fixture.at('home'), path.join(common, 'arc'), 'junction');
    assert.equal((await check(fixture, {}, {deviceOf, run: async () => assert.fail('must not run')})).failed, 'volume');
    assert.deepEqual(await fs.readdir(fixture.at('home')), []);
  }
});

test('sandboxEnvironment removes credentials and proxies', async () => {
  const {sandboxEnvironment} = await load();
  const env = {anthropic_api_key: '1', Claude_Code_X: '1', OPENAI_X: '1', Codex_Home: '1', NODE_OPTIONS: '1', tmp: '1', Temp: '1', TMPDIR: '1', https_proxy: '1', HTTP_PROXY: '1',
    all_proxy: '1', Path: 'p', NODE_ENV: 'test', MY_CODEX: 'kept', arc_bridge_child: 'old'};
  const copy = {...env};
  assert.deepEqual(sandboxEnvironment(env, {TEMP: 's', TMP: 's', CODEX_HOME: 'h', ARC_BRIDGE_CHILD: 'new'}),
    {Path: 'p', NODE_ENV: 'test', MY_CODEX: 'kept', TEMP: 's', TMP: 's', CODEX_HOME: 'h', ARC_BRIDGE_CHILD: 'new'});
  assert.deepEqual(env, copy);
});

// The launcher and the Job exist only on Windows. A plain node process and a Job double stand in for them.
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const missing = () => { throw Object.assign(Error('no such Job'), {code: 'ENOENT'}); };
const command = code => ({file: process.execPath, args: ['-e', code], cwd: os.tmpdir(), env: process.env, jobName: 'Local\\arc-job-test'});

test('a finished run returns its output and an ended Job', async () => {
  const {runWindowsSandboxCommand} = await load();
  const native = {jobOpen: missing, jobTerminate: assert.fail, jobProcessIds: assert.fail};
  const result = await runWindowsSandboxCommand({...command('console.log("out"); console.error("err"); process.exitCode = 3'), timeoutMs: 20000}, {native, platform: 'win32'});
  assert.deepEqual(result, {exitCode: 3, timedOut: false, stdout: 'out\n', stderr: 'err\n', jobEmpty: true});
  const absent = await runWindowsSandboxCommand({...command(''), file: path.resolve('/fixture/absent.exe'), timeoutMs: 20000}, {native, platform: 'win32'});
  assert.equal(absent.exitCode, null);
  assert.equal(absent.jobEmpty, true);
});

test('processes that outlive the run are ended through the Job', async () => {
  const {runWindowsSandboxCommand} = await load();
  let members = [101, 102], opened = [], ended = 0;
  const native = {jobOpen: name => { opened.push(name); return {}; }, jobProcessIds: () => members, jobTerminate: () => { ended++; members = []; }};
  const result = await runWindowsSandboxCommand({...command(''), timeoutMs: 20000}, {native, platform: 'win32'});
  assert.equal(result.jobEmpty, true);
  assert.equal(ended, 1);
  assert.deepEqual(opened, ['Local\\arc-job-test']);
});

/**
 * A process that never ends by itself. `run` holds the run limit back until the process has written its output and its pid,
 * so the limit always meets a running process, however slow the computer is.
 */
async function waiting(t, {native, limitMs = 1234}) {
  const {runWindowsSandboxCommand} = await load();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-windows-sandbox-pid-')), file = path.join(dir, 'pid');
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const code = `const fs = require('node:fs'), file = ${JSON.stringify(file)}; fs.writeSync(1, 'partial\\n');
    fs.writeFileSync(file + '.tmp', String(process.pid)); fs.renameSync(file + '.tmp', file); setInterval(() => {}, 1000)`;
  const real = globalThis.setTimeout;
  let expire;
  const mocked = t.mock.method(globalThis, 'setTimeout', (action, ms, ...rest) => ms === limitMs ? void (expire = action) : real(action, ms, ...rest));
  const running = runWindowsSandboxCommand({...command(code), timeoutMs: limitMs}, {native, platform: 'win32'});
  let pid = 0;
  for (let tries = 0; !pid && tries < 3000; tries++) {
    await new Promise(resolve => real(resolve, 10));
    try { pid = Number(readFileSync(file, 'utf8')); } catch { /* not started yet */ }
  }
  assert.ok(pid, 'the process started');
  assert.equal(alive(pid), true);
  assert.equal(typeof expire, 'function', 'the run has the given limit');
  native.pid = pid;
  expire();
  const result = await running;
  mocked.mock.restore();
  return {result, pid};
}

test('a timeout ends the Job and waits until it is empty', async t => {
  let polls = 0;
  const native = {jobOpen: () => ({}), jobProcessIds: () => { polls++; return alive(native.pid) ? [native.pid] : []; }, jobTerminate: () => process.kill(native.pid, 'SIGKILL')};
  const {result, pid} = await waiting(t, {native});
  assert.equal(result.timedOut, true);
  assert.equal(result.jobEmpty, true);
  assert.equal(result.stdout, 'partial\n');
  assert.ok(polls >= 2);
  assert.equal(alive(pid), false);
});

test('an unconfirmed Job is reported and the launcher is ended', async t => {
  for (const native of [
    {jobOpen: () => { throw Object.assign(Error('denied'), {code: 'EACCES'}); }},
    {jobOpen: () => ({}), jobProcessIds: () => [7], jobTerminate: () => {}},
    {jobOpen: () => ({}), jobProcessIds: () => { throw Error('query'); }, jobTerminate: () => {}},
  ]) {
    const {result, pid} = await waiting(t, {native});
    assert.equal(result.timedOut, true);
    assert.equal(result.jobEmpty, false);
    for (let tries = 0; alive(pid) && tries < 1000; tries++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(alive(pid), false);
  }
  const {runWindowsSandboxCommand} = await load();
  // The launcher stopped before it created the Job.
  const early = await runWindowsSandboxCommand({...command('setInterval(() => {}, 1000)'), timeoutMs: 200}, {native: {jobOpen: missing}, platform: 'win32'});
  assert.deepEqual([early.timedOut, early.jobEmpty], [true, true]);
});
