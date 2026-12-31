import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {PassThrough} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {sandboxEnvironment} from '../../lib/runtime/windows-sandbox.mjs';

const MODULE = new URL('../../lib/runtime/sandbox-command-server.mjs', import.meta.url);
const load = () => import(MODULE);
const windows = process.platform === 'win32';
const onWindows = {skip: windows ? false : 'needs powershell.exe, cmd.exe and taskkill.exe'};
const SYSTEM32 = 'C:\\Windows\\System32';
const DISPATCH = '0b6a4c1e-6a55-4a3e-9d0b-3f1f6a1c2d3e';
const SANDBOX_ARGS = ['-c', 'windows.sandbox="mxc"', '-c', 'default_permissions="arc_bridge_0b6a4c1e6a554a3e9d0b3f1f6a1c2d3e"'];
const node = (code, ...args) => [process.execPath, '-e', code, ...args];
const sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });
async function until(condition, what) {
  for (let i = 0; i < 1000; i++) { const value = await condition(); if (value) return value; await sleep(10); }
  assert.fail(`never happened: ${what}`);
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Stands in for codex.exe: records the call and runs the command after `--` without a sandbox.
const FAKE_CODEX = String.raw`
const fs = require('node:fs'), {spawn} = require('node:child_process');
const args = process.argv.slice(2), {FAKE_LOG, FAKE_MODE = ''} = process.env;
fs.appendFileSync(FAKE_LOG, JSON.stringify({pid: process.pid, args, cwd: process.cwd(), env: process.env, at: Date.now()}) + '\n');
if (FAKE_MODE === 'refuse') { process.stderr.write('mxc: access denied\n'); process.exit(9); }
if (FAKE_MODE === 'chatty') fs.writeSync(2, 'codex: a line before the command\n');
if (FAKE_MODE === 'leak') process.env.LEAKED = JSON.parse(Buffer.from(args.at(-1), 'base64url')).mark;
if (FAKE_MODE === 'stuck') setInterval(() => {}, 1000);
else {
  const [file, ...rest] = args.slice(args.indexOf('--') + 1);
  const child = spawn(file, rest, {stdio: 'inherit'});
  child.on('exit', code => { fs.appendFileSync(FAKE_LOG, JSON.stringify({end: process.pid, at: Date.now()}) + '\n'); process.exit(code ?? 1); });
}
`;

/** A running server, its client side and every process that it starts. */
async function serve(t, {mode = '', policy: change = {}, ...options} = {}) {
  const {startCommandServer} = await load();
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-command-server-')));
  const at = (...parts) => path.join(base, ...parts);
  for (const dir of ['work', 'work/sub', 'scratch', 'scratch/keep', 'outside', 'work-other']) await fs.mkdir(at(dir));
  await fs.writeFile(at('codex.cjs'), FAKE_CODEX);
  await fs.writeFile(at('log'), '');
  const policy = {version: 1, dispatchId: DISPATCH, codex: {file: process.execPath, prefixArgs: [at('codex.cjs')]},
    sandboxArgs: SANDBOX_ARGS, worktree: at('work'), scratch: at('scratch'),
    env: {CODEX_HOME: at('codex-home'), TEMP: at('scratch'), TMP: at('scratch'), FAKE_LOG: at('log'), FAKE_MODE: mode}, ...change};
  const input = new PassThrough(), output = new PassThrough(), messages = [], exits = [], started = [], killed = [], children = [];
  let text = '', nextId = 1;
  output.on('data', chunk => {
    text += chunk;
    for (let end; (end = text.indexOf('\n')) >= 0; text = text.slice(end + 1)) messages.push(JSON.parse(text.slice(0, end)));
  });
  const {spawn: start = spawn, killTree, ...rest} = options;
  startCommandServer({policy, input, output, exit: code => exits.push(code),
    // A process group stands in for the Windows process tree.
    spawn: (file, args, spawnOptions) => {
      started.push({file, args, cwd: spawnOptions.cwd, env: spawnOptions.env, stdio: spawnOptions.stdio});
      const child = start(file, args, {...spawnOptions, detached: !windows});
      children.push(child);
      return child;
    },
    ...(killTree === null ? {} : {killTree: async pid => {
      killed.push(pid);
      if (killTree) return killTree(pid);
      if (windows) return (await once(spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {stdio: 'ignore'}), 'exit'))[0] === 0;
      process.kill(-pid, 'SIGKILL');
      return true;
    }}), ...rest});
  const records = async () => (await fs.readFile(at('log'), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  t.after(async () => {
    input.end();
    await until(() => exits.length, 'server exit');
    // Windows soon gives the PID of an ended process to another program, so only a child that still runs is ended.
    if (windows) for (const child of children) { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }
    else for (const {pid} of (await records()).filter(entry => entry.pid)) {
      try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    await fs.rm(base, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    // Every program is the sandbox command from the work folder, or a fixed system tool.
    for (const {file, args, cwd, stdio} of started) {
      if (/^(cmd|taskkill)\.exe$/.test(path.win32.basename(file))) {
        assert.equal(path.win32.basename(path.win32.dirname(file)).toLowerCase(), 'system32');
        assert.equal(cwd, path.win32.dirname(file));
        assert.match(args.join(' '), /^(\/d \/c chcp|\/PID \d+ \/T \/F)$/);
        continue;
      }
      assert.equal(file, policy.codex.file);
      assert.deepEqual(args.slice(0, 8), [...policy.codex.prefixArgs, 'sandbox', ...SANDBOX_ARGS, '--', process.execPath]);
      assert.equal(cwd, policy.worktree);
      assert.equal(stdio[0], 'ignore');
    }
  });
  const send = message => { input.write((typeof message === 'string' ? message : JSON.stringify(message)) + '\n'); };
  const answer = id => until(() => messages.find(message => message.id === id), `answer ${id}`);
  const post = (method, params) => { const id = nextId++; send({jsonrpc: '2.0', id, method, params}); return id; };
  const request = (method, params) => answer(post(method, params));
  const call = args => post('tools/call', {name: 'run', arguments: args});
  const outcome = async id => {
    const {result} = await until(() => messages.find(message => message.id === id), `answer ${id}`);
    assert.equal(result.content.length, 1);
    assert.equal(result.content[0].type, 'text');
    const text = result.content[0].text, split = /^(\{.*\})\n--- stdout ---\n([\s\S]*?)\n?--- stderr ---\n([\s\S]*)$/.exec(text);
    return {isError: result.isError, text, info: split && JSON.parse(split[1]), stdout: split?.[2], stderr: split?.[3]};
  };
  const run = async args => outcome(call(args));
  return {at, policy, input, output, messages, exits, started, killed, records, send, answer, request, call, outcome, run};
}
const contentLines = value => value.replaceAll('\r\n', '\n');

test('protocol messages match the contract', async t => {
  const server = await serve(t);
  assert.deepEqual(await server.request('initialize', {protocolVersion: '2025-99-99', capabilities: {}, clientInfo: {name: 'x', version: '1'}}),
    {jsonrpc: '2.0', id: 1, result: {protocolVersion: '2025-99-99', capabilities: {tools: {}}, serverInfo: {name: 'bridge_shell', version: '1'}}});
  assert.deepEqual(await server.request('ping'), {jsonrpc: '2.0', id: 2, result: {}});
  for (const method of ['server/discover', 'resources/list', 'notifications/initialized']) {
    const reply = await server.request(method);
    assert.equal(reply.error.code, -32601);
    assert.equal(Object.hasOwn(reply, 'result'), false);
  }
  for (const params of [{name: 'other', arguments: {argv: node('')}}, {arguments: {argv: node('')}}, undefined, null, []]) {
    assert.equal((await server.request('tools/call', params)).error.code, -32602);
  }
  const before = server.messages.length;
  // None of these is a request, so none runs or gets an answer.
  server.send({jsonrpc: '2.0', method: 'notifications/initialized'});
  server.send({jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: 'unknown'}});
  server.send({jsonrpc: '2.0', method: 'notifications/cancelled'});
  server.send({jsonrpc: '2.0', method: 'tools/call', params: {name: 'run', arguments: {argv: node('')}}});
  server.send({jsonrpc: '2.0', id: 'a', result: {}});
  server.send('not json');
  await until(() => server.messages.length > before, 'parse error');
  assert.equal(server.messages[before].id, null);
  assert.equal(server.messages[before].error.code, -32700);
  for (const message of [[], 1, null, {jsonrpc: '2.0', id: {}, method: 'ping'}, {jsonrpc: '2.0', id: 5, method: 7}]) server.send(message);
  await until(() => server.messages.length >= before + 6, 'invalid requests');
  assert.deepEqual(server.messages.slice(before + 1).map(message => message.error.code), Array(5).fill(-32600));
  assert.equal(server.started.length, 0);
});

test('messages survive any split of the input', async t => {
  const server = await serve(t);
  for (const byte of Buffer.from('{"jsonrpc":"2.0","id":"한","method":"ping"}\r\n')) server.input.write(Buffer.from([byte]));
  assert.deepEqual((await server.answer('한')).result, {});
  server.input.write('{"jsonrpc":"2.0","id":"a","method":"ping"}\n{"jsonrpc":"2.0","id":"b","method":"ping"}\n');
  assert.deepEqual((await server.answer('b')).result, {});
});

test('a line over 1 MiB ends the server and its commands', async t => {
  const server = await serve(t), limit = 1024 * 1024;
  const line = JSON.stringify({jsonrpc: '2.0', id: 'long', method: 'ping', params: {pad: ''}});
  server.send(line.replace('""', `"${'x'.repeat(limit - line.length)}"`));
  assert.deepEqual((await server.answer('long')).result, {});
  server.call({argv: node('setInterval(() => {}, 1000)')});
  const {pid} = (await until(async () => (await server.records())[0], 'command start'));
  // The limit applies while the line is read, before its end arrives.
  server.input.write('x'.repeat(limit));
  await sleep(20);
  assert.deepEqual(server.exits, []);
  server.input.write('x');
  await until(() => server.exits.length, 'exit');
  assert.deepEqual(server.exits, [1]);
  assert.deepEqual(server.killed, [pid]);
  assert.equal(server.messages.length, 1);
});

test('tools/list returns one tool with the approved schema', async t => {
  const server = await serve(t), {COMMAND_SERVER_NAME, COMMAND_TOOL_NAME} = await load();
  const {result: {tools}} = await server.request('tools/list');
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'run');
  assert.equal(COMMAND_TOOL_NAME, `mcp__${COMMAND_SERVER_NAME}__${tools[0].name}`);
  assert.deepEqual(tools[0].inputSchema, {
    type: 'object', additionalProperties: false,
    properties: {
      argv: {type: 'array', minItems: 1, maxItems: 256, items: {type: 'string'}},
      command: {type: 'string', minLength: 1, maxLength: 16000},
      shell: {type: 'string', enum: ['powershell', 'cmd']},
      cwd: {type: 'string'},
      timeoutMs: {type: 'integer', minimum: 1000, maximum: 1500000},
    },
  });
  assert.ok(tools[0].description.includes(server.at('scratch')), 'names the folder for full output');
});

test('invalid input never starts a process', async t => {
  const server = await serve(t), argv = node('');
  await fs.symlink(server.at('outside'), server.at('work', 'link'), 'junction');
  await fs.writeFile(server.at('work', 'file'), '');
  const invalid = {
    both: {argv, command: 'x'}, neither: {}, 'argv with shell': {argv, shell: 'cmd'}, 'shell alone': {shell: 'cmd'},
    'nul in argv': {argv: ['a\0b']}, 'nul in command': {command: 'a\0b'}, 'nul in cwd': {argv, cwd: 'sub\0'},
    'cwd outside': {argv, cwd: server.at('outside')}, 'cwd above': {argv, cwd: '..'}, 'cwd sibling prefix': {argv, cwd: server.at('work-other')},
    'cwd link outside': {argv, cwd: 'link'}, 'cwd missing': {argv, cwd: 'missing'}, 'cwd file': {argv, cwd: 'file'}, 'cwd type': {argv, cwd: null},
    'timeout low': {argv, timeoutMs: 999}, 'timeout high': {argv, timeoutMs: 1500001}, 'timeout fraction': {argv, timeoutMs: 1000.5}, 'timeout text': {argv, timeoutMs: '1000'},
    'unknown key': {argv, sandbox: false}, 'proto key': JSON.parse('{"argv":["x"],"__proto__":{}}'),
    'empty argv': {argv: []}, 'long argv': {argv: Array(257).fill('x')}, 'argv type': {argv: 'x'}, 'argv item type': {argv: ['x', 1]},
    'empty command': {command: ''}, 'long command': {command: 'x'.repeat(16001)}, 'command type': {command: ['x']}, 'unknown shell': {command: 'x', shell: 'bash'},
    ...(windows ? {'cwd on another host': {argv, cwd: '\\\\arc-no-such-host\\share'}} : {}),
    'not an object': [], 'null input': null, 'missing input': undefined,
    'command line too long': {argv: ['x'.repeat(30000)]},
  };
  for (const [name, input] of Object.entries(invalid)) {
    const result = await server.run(input);
    assert.equal(result.isError, true, name);
    assert.ok(result.text.length > 0 && !result.text.includes('\n'), `${name}: one line`);
    if (name === 'command line too long') assert.match(result.text, /script/);
  }
  assert.deepEqual(server.started, []);
  assert.deepEqual(await server.records(), []);
});

test('every command goes through codex sandbox from the worktree', async t => {
  const server = await serve(t), argv = node('console.log(process.cwd())');
  const cases = [[undefined, 'work'], ['sub', 'work/sub'], ['.', 'work'], [server.at('work', 'sub'), 'work/sub'], [server.at('scratch', 'keep'), 'scratch/keep']];
  for (const [cwd, expected] of cases) {
    const result = await server.run({argv, ...(cwd === undefined ? {} : {cwd})});
    assert.equal(result.isError, false, result.text);
    assert.equal(result.stdout.trim(), server.at(expected));
  }
  const calls = (await server.records()).filter(entry => entry.args);
  assert.equal(calls.length, cases.length);
  const marks = new Set();
  for (const {args, cwd} of calls) {
    assert.deepEqual(args.slice(0, 8), ['sandbox', ...SANDBOX_ARGS, '--', process.execPath, '-e']);
    assert.equal(args.length, 10);
    assert.equal(cwd, server.at('work'));
    marks.add(JSON.parse(Buffer.from(args[9], 'base64url')).mark);
  }
  assert.equal(marks.size, cases.length, 'each command has its own mark');
});

test('a command that never starts is an error', async t => {
  await t.test('the sandbox refuses', async t => {
    const result = await (await serve(t, {mode: 'refuse'})).run({argv: node('console.log("ran")')});
    assert.equal(result.isError, true);
    assert.match(result.text, /mxc: access denied/);
    assert.equal(result.info, null);
  });
  await t.test('something else is on the first line', async t => {
    const result = await (await serve(t, {mode: 'chatty'})).run({argv: node('')});
    assert.equal(result.isError, true);
    assert.match(result.text, /a line before the command/);
  });
  await t.test('nothing starts before the time limit', async t => {
    const server = await serve(t, {mode: 'stuck'}), result = await server.run({argv: node(''), timeoutMs: 1000});
    assert.equal(result.isError, true);
    assert.match(result.text, /not confirmed/);
    assert.equal(server.killed.length, 1);
  });
  await t.test('codex is missing', async t => {
    const server = await serve(t, {spawn: (file, args, options) => spawn(path.join(os.tmpdir(), 'arc-no-such-codex'), args, options)});
    const result = await server.run({argv: node('')});
    assert.equal(result.isError, true);
    assert.match(result.text, /ENOENT/);
    assert.deepEqual(server.killed, []);
  });
  await t.test('spawn throws', async t => {
    const server = await serve(t, {spawn: () => { throw Object.assign(Error('no'), {code: 'EPERM'}); }});
    assert.match((await server.run({argv: node('')})).text, /EPERM/);
  });
  await t.test('the program is missing', async t => {
    const result = await (await serve(t)).run({argv: ['arc-no-such-program']});
    assert.equal(result.isError, true);
    assert.match(result.text, /ENOENT/);
    assert.ok(!result.text.includes('\n'));
  });
});

test('the start mark is removed once and similar output is kept', async t => {
  const server = await serve(t), similar = 'a'.repeat(32) + '\n' + 'a'.repeat(32) + ' ENOENT\n';
  const result = await server.run({argv: node('process.stderr.write(process.argv[1])', similar)});
  assert.equal(result.isError, false);
  assert.equal(result.stderr, similar);
  const mark = JSON.parse(Buffer.from((await server.records())[0].args[9], 'base64url')).mark;
  assert.ok(!result.text.includes(mark));
  assert.match(mark, /^[0-9a-f]{32}$/);
});

test('a command that knows its mark cannot hide its start', async t => {
  const server = await serve(t, {mode: 'leak'});
  const result = await server.run({argv: node('process.stderr.write(process.env.LEAKED + " ENOENT\\n"); process.exitCode = 127')});
  assert.equal(result.isError, false);
  assert.equal(result.info.exitCode, 127);
  assert.match(result.stderr, /^[0-9a-f]{32} ENOENT\n$/);
});

const TRICKY = ['a b', 'say "hi"', '한글', '%PATH%', 'a&b', '', 'back\\', 'q\\"q', "it's", '^|<>', '$HOME'];
test('exit codes and quoting survive', async t => {
  const server = await serve(t);
  const seven = await server.run({argv: node('console.log("out"); console.error("err"); process.exitCode = 7')});
  assert.equal(seven.isError, false);
  assert.equal(seven.info.exitCode, 7);
  assert.equal(typeof seven.info.durationMs, 'number');
  const {durationMs, ...info} = seven.info;
  assert.deepEqual(info, {exitCode: 7, timedOut: false, truncated: {stdout: false, stderr: false},
    encoding: {stdout: 'utf-8', stderr: 'utf-8'}, backgroundProcesses: false});
  assert.equal(seven.text, `${JSON.stringify(seven.info)}\n--- stdout ---\nout\n--- stderr ---\nerr\n`);
  const echoed = await server.run({argv: node('console.log(JSON.stringify(process.argv.slice(1)))', '--', ...TRICKY)});
  assert.deepEqual(JSON.parse(echoed.stdout), TRICKY);
});

test('shell commands keep their text and exit code', onWindows, async t => {
  const server = await serve(t);
  const cases = [
    [{command: 'exit 7'}, 7, ''],
    [{command: 'Write-Output "a b"; Write-Output \'say "hi" 한글 %x% a&b\''}, 0, 'a b\nsay "hi" 한글 %x% a&b\n'],
    [{shell: 'cmd', command: 'exit 7'}, 7, ''],
    [{shell: 'cmd', command: 'echo "a b" ^& c&& echo 100%'}, 0, '"a b" & c\n100%\n'],
    [{shell: 'cmd', command: 'echo 한글'}, 0, '한글\n'],
  ];
  for (const [input, exitCode, stdout] of cases) {
    const result = await server.run(input);
    assert.equal(result.isError, false, result.text);
    assert.equal(result.info.exitCode, exitCode, result.text);
    // The code page of the CI image may have no Korean.
    if (input.command !== 'echo 한글' || result.info.encoding.stdout === 'cp949') assert.equal(contentLines(result.stdout + '\n').replace(/\n\n$/, '\n').replace(/^\n$/, ''), stdout);
  }
});

test('inner commands use the system shells with fixed options', async () => {
  const {innerCommand} = await load();
  assert.deepEqual(innerCommand({argv: ['a', 'b c']}, SYSTEM32), {argv: ['a', 'b c'], verbatim: false});
  const powershell = {argv: [`${SYSTEM32}\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; echo "x"'], verbatim: false};
  assert.deepEqual(innerCommand({command: 'echo "x"'}, SYSTEM32), powershell);
  assert.deepEqual(innerCommand({command: 'echo "x"', shell: 'powershell'}, SYSTEM32), powershell);
  assert.deepEqual(innerCommand({command: 'echo "x" & y', shell: 'cmd'}, SYSTEM32),
    {argv: [`${SYSTEM32}\\cmd.exe`, '/d', '/s', '/c', '"echo "x" & y"'], verbatim: true});
});

test('a cmd command of several lines is refused with a way out', async t => {
  const server = await serve(t, {system32: SYSTEM32, spawn: () => { throw Error('not needed'); }});
  for (const command of ['echo a\necho b', 'echo a\r\necho b', 'echo a\recho b', 'echo a\n']) {
    const result = await server.run({command, shell: 'cmd'});
    assert.equal(result.isError, true, JSON.stringify(command));
    assert.match(result.text, /^[^\r\n]*&&[^\r\n]*script file[^\r\n]*$/);
  }
  assert.deepEqual(server.started, [], 'nothing runs, not even the first line');
  // PowerShell runs every line, and argv has no shell.
  for (const input of [{command: 'echo a\necho b'}, {command: 'echo a\r\necho b', shell: 'powershell'}, {argv: ['a\nb']}]) await server.run(input);
  assert.equal(server.started.length, 3);
});

test('the system folder comes from SystemRoot and shells need it', async t => {
  const start = async (env, system32) => {
    const server = await serve(t, {env: {PATH: process.env.PATH, ...env}, ...(system32 ? {system32} : {}), spawn: () => { throw Error('not needed'); }});
    assert.equal((await server.run({command: 'echo x', shell: 'cmd'})).isError, true);
    const call = server.started[0];
    return call && JSON.parse(Buffer.from(call.args.at(-1), 'base64url')).argv[0];
  };
  assert.equal(await start({systemroot: 'D:\\Win'}), 'D:\\Win\\System32\\cmd.exe');
  assert.equal(await start({systemroot: 'D:\\Win'}, SYSTEM32), `${SYSTEM32}\\cmd.exe`);
  for (const systemroot of ['', 'Windows', '\\\\host\\share']) assert.equal(await start({systemroot}), undefined, systemroot);
});

test('output limits keep the head and the tail', async t => {
  const server = await serve(t), K = 1024;
  // A command that ended early also has missing output. Its exit code tells the two cases apart.
  const run = async args => {
    const result = await server.run(args);
    assert.equal(result.info?.exitCode, 0, result.text.slice(0, 1000));
    assert.equal(result.info.backgroundProcesses, false);
    return result;
  };
  // Each block has its own letter, so the kept ranges are visible.
  const write = (name, sizes) => sizes.map(([letter, size]) => `fs.writeSync(${name === 'stdout' ? 1 : 2}, '${letter}'.repeat(${size}))`).join(';');
  const cut = await run({argv: node(`const fs = require('node:fs');
    ${write('stdout', [['a', 8 * K], ['b', 100001], ['c', 40 * K]])}; ${write('stderr', [['d', 4 * K], ['e', 7], ['f', 12 * K]])}`)});
  assert.deepEqual(cut.info.truncated, {stdout: true, stderr: true});
  assert.match(cut.stdout, /^a{8192}\n\[[^\]]*\b100001 bytes[^\]]*\]\nc{40960}$/);
  assert.match(cut.stderr, /^d{4096}\n\[[^\]]*\b7 bytes[^\]]*\]\nf{12288}$/);
  const full = await run({argv: node(`const fs = require('node:fs'); ${write('stdout', [['a', 48 * K]])}; ${write('stderr', [['d', 16 * K]])}`)});
  assert.deepEqual(full.info.truncated, {stdout: false, stderr: false});
  assert.equal(full.stdout, 'a'.repeat(48 * K));
  assert.equal(full.stderr, 'd'.repeat(16 * K));
  // Small writes wrap around the kept tail many times.
  const small = await run({argv: node(`for (let i = 0; i < 20000; i++) require('node:fs').writeSync(1, String(i).padStart(6, '0') + ' ')`)});
  assert.match(small.stdout, /^000000 000001 /);
  assert.ok(small.stdout.endsWith('019998 019999 '));
  assert.match(small.stdout, new RegExp(`\\b${140000 - 48 * K} bytes`));
  // 3-byte letters do not fit the limits: 2 bytes of the head and 1 byte of the tail belong to cut letters.
  const letters = await run({argv: node(`process.stdout.write('한'.repeat(20000))`)});
  assert.equal(letters.info.encoding.stdout, 'utf-8');
  assert.match(letters.stdout, new RegExp(`^한{2730}\\n\\[[^\\]]*\\b${60000 - 2730 * 3 - 13653 * 3} bytes[^\\]]*\\]\\n한{13653}$`));
});

const KOREAN = Buffer.from('c7d1b1db', 'hex');
test('output falls back to the system code page', async t => {
  const {decodeOutput} = await load();
  const never = () => { throw Error('chcp must not run'); };
  assert.deepEqual(await decodeOutput(Buffer.from('한글 ok'), never), {text: '한글 ok', encoding: 'utf-8'});
  assert.deepEqual(await decodeOutput(Buffer.alloc(0), never), {text: '', encoding: 'utf-8'});
  assert.deepEqual(await decodeOutput(KOREAN, async () => 949), {text: '한글', encoding: 'cp949'});
  for (const [page, hex, text] of [[932, '93fa967b', '日本'], [936, 'd6d0b9fa', '中国'], [950, 'a4a4b0ea', '中國'], [874, 'a1a2', 'กข'], [866, '8fe0', 'Пр'],
    [1250, 'b3', 'ł'], [1251, 'cf', 'П'], [1252, '80', '€'], [1253, 'c1', 'Α'], [1254, 'd0', 'Ğ'], [1255, 'e0', 'א'], [1256, 'c7', 'ا'], [1257, 'e0', 'ą'], [1258, 'd0', 'Đ']]) {
    assert.deepEqual(await decodeOutput(Buffer.from(hex, 'hex'), async () => page), {text, encoding: `cp${page}`});
  }
  for (const page of [437, 65001, null]) assert.deepEqual(await decodeOutput(Buffer.from([0xe9]), async () => page), {text: 'é', encoding: 'unknown'});

  await t.test('the server asks cmd.exe once', async t => {
    const asked = [];
    const server = await serve(t, {system32: SYSTEM32, spawn: (file, args, options) => {
      if (file !== `${SYSTEM32}\\cmd.exe`) return spawn(file, args, options);
      asked.push(args);
      return spawn(process.execPath, ['-e', 'console.log("Active code page: 949")'], {...options, cwd: undefined});
    }});
    assert.equal((await server.run({argv: node('console.log("한글")')})).stdout, '한글');
    assert.deepEqual(asked, []);
    const bytes = node('process.stdout.write(Buffer.from(process.argv[1], "hex"))', 'c7d1b1db');
    for (let i = 0; i < 2; i++) {
      const result = await server.run({argv: bytes});
      assert.equal(result.stdout, '한글');
      assert.deepEqual(result.info.encoding, {stdout: 'cp949', stderr: 'utf-8'});
    }
    assert.deepEqual(asked, [['/d', '/c', 'chcp']]);
    // A cut in the middle of two-byte letters loses only the cut letters.
    const long = await server.run({argv: node('process.stdout.write(Buffer.concat([Buffer.from("x"), Buffer.from("c7d1b1db20".repeat(20000), "hex")]))')});
    assert.match(long.stdout, /^x(한글 )+한?글?\n\[[^\]]* bytes[^\]]*\]\n글? ?(한글 )+$/);
  });
  await t.test('an unanswered question leaves the encoding unknown', async t => {
    const server = await serve(t, {system32: SYSTEM32, spawn: (file, args, options) => {
      if (file === `${SYSTEM32}\\cmd.exe`) throw Error('missing');
      return spawn(file, args, options);
    }});
    assert.equal((await server.run({argv: node('process.stdout.write(Buffer.from([0xe9]))')})).info.encoding.stdout, 'unknown');
  });
});

test('at most four commands run at once', async t => {
  const server = await serve(t);
  // A waiting command may take longer than its limit in the queue without a timeout.
  const ids = Array.from({length: 6}, (_, i) => server.call({argv: node('setTimeout(() => {}, 1200)', String(i)), timeoutMs: 2300}));
  for (const id of ids) {
    const result = await server.outcome(id);
    assert.equal(result.isError, false, result.text);
  }
  const order = server.started.map(({args}) => JSON.parse(Buffer.from(args.at(-1), 'base64url')).argv.at(-1));
  assert.deepEqual(order, ['0', '1', '2', '3', '4', '5']);
  let running = 0, most = 0;
  for (const entry of (await server.records()).sort((a, b) => a.at - b.at)) most = Math.max(most, running += entry.end ? -1 : 1);
  assert.equal(most, 4);
});

test('timeout, cancel and closed input end the tree', async t => {
  const waiting = {argv: node('console.log("before"); setInterval(() => {}, 1000)')};
  // Ends by itself, because these tests lose the process tree.
  const lost = ms => ({argv: node(`console.log("before"); setTimeout(() => {}, ${ms})`), timeoutMs: 2000});
  const commandPid = async server => (await until(async () => (await server.records()).find(entry => entry.pid), 'command start')).pid;
  await t.test('timeout', async t => {
    const server = await serve(t), result = await server.run({timeoutMs: 2000,
      argv: node('console.log("before"); process.stdout.write(Buffer.from("ed95", "hex")); setInterval(() => {}, 1000)')});
    assert.equal(result.isError, true);
    assert.equal(result.info.encoding.stdout, 'utf-8', 'half a letter at the cut is dropped');
    assert.equal(result.info.exitCode, null);
    assert.equal(result.info.timedOut, true);
    assert.equal(result.stdout, 'before');
    assert.equal(Object.hasOwn(result.info, 'cleanup'), false);
    assert.deepEqual(server.killed, [await commandPid(server)]);
    assert.equal(alive(server.killed[0]), false);
  });
  await t.test('cancel', async t => {
    const server = await serve(t), id = server.call(waiting), pid = await commandPid(server);
    server.send({jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: id}});
    await until(() => !alive(pid), 'process end');
    assert.deepEqual((await server.request('ping')).result, {});
    await sleep(100);
    assert.deepEqual(server.killed, [pid]);
    assert.equal(server.messages.some(message => message.id === id), false);
  });
  await t.test('cancel while waiting', async t => {
    const server = await serve(t), first = Array.from({length: 4}, () => server.call({argv: node('setTimeout(() => {}, 300)')}));
    const id = server.call(waiting), last = server.call({argv: node('console.log("last")')});
    server.send({jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: id}});
    assert.equal((await server.outcome(last)).stdout, 'last');
    for (const each of first) assert.equal((await server.outcome(each)).isError, false);
    assert.equal(server.started.length, 5);
    assert.deepEqual(server.killed, []);
    assert.equal(server.messages.some(message => message.id === id), false);
  });
  await t.test('closed input', async t => {
    const server = await serve(t);
    for (let i = 0; i < 5; i++) server.call(waiting);
    await until(async () => (await server.records()).length === 4, 'four commands');
    server.input.end();
    await until(() => server.exits.length, 'exit');
    assert.deepEqual(server.exits, [0]);
    const pids = (await server.records()).map(entry => entry.pid);
    assert.deepEqual(server.killed.toSorted(), pids.toSorted());
    assert.equal(server.started.length, 4, 'the waiting command never starts');
    assert.ok(pids.every(pid => !alive(pid)));
    assert.equal(server.messages.length, 0);
  });
  await t.test('closed output', async t => {
    const server = await serve(t);
    server.call(waiting);
    const pid = await commandPid(server);
    server.output.destroy(Object.assign(Error('EPIPE'), {code: 'EPIPE'}));
    await until(() => server.exits.length, 'exit');
    assert.deepEqual(server.exits, [1]);
    assert.deepEqual(server.killed, [pid]);
  });
  await t.test('unconfirmed end', async t => {
    const server = await serve(t, {killTree: async () => { throw Error('failed'); }});
    const result = await server.run(lost(4000));
    assert.equal(result.info.timedOut, true);
    assert.equal(result.info.cleanup, 'unconfirmed');
    await until(() => !alive(server.killed[0]), 'the codex process itself still ends');
  });
  await t.test('a silent kill program is given five seconds', async t => {
    const server = await serve(t, {killTree: () => new Promise(() => {})}), before = performance.now();
    const result = await server.run(lost(8500));
    assert.equal(result.info.cleanup, 'unconfirmed');
    const took = performance.now() - before;
    assert.ok(took > 6500 && took < 10000, String(took));
  });
});

test('the default tree end is taskkill from System32', async t => {
  const server = await serve(t, {killTree: null, system32: SYSTEM32, spawn: (file, args, options) => {
    if (file !== `${SYSTEM32}\\taskkill.exe`) return spawn(file, args, options);
    if (!windows) process.kill(-Number(args[1]), 'SIGKILL');
    return windows ? spawn(file, args, options) : spawn(process.execPath, ['-e', ''], {...options, cwd: undefined});
  }});
  const result = await server.run({argv: node('setInterval(() => {}, 1000)'), timeoutMs: 2000});
  assert.equal(result.info.timedOut, true);
  assert.equal(Object.hasOwn(result.info, 'cleanup'), false);
  const {pid} = (await server.records())[0];
  assert.deepEqual(server.started[1].args, ['/PID', String(pid), '/T', '/F']);
  assert.equal(server.started[1].cwd, SYSTEM32);
});

// On Windows a child that is not detached ends with its Node parent. The log entry makes the cleanup of serve() end the detached one.
const DETACHED_LOGGED = `require('node:fs').appendFileSync(process.env.FAKE_LOG, JSON.stringify({pid: c.pid}) + '\\n');`;

test('taskkill ends grandchildren', onWindows, async t => {
  const waiting = 'setInterval(() => {}, 1000)';
  const nested = file => node(`const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(waiting)}], {stdio: 'ignore', detached: true});
    ${DETACHED_LOGGED} require('node:fs').writeFileSync(${JSON.stringify(file)}, String(c.pid)); ${waiting}`);
  for (const how of ['timeout', 'cancel', 'input']) {
    const server = await serve(t, {killTree: null}), file = server.at('scratch', how);
    const id = server.call({argv: nested(file), timeoutMs: how === 'timeout' ? 3000 : 60000});
    const pid = Number(await until(() => fs.readFile(file, 'utf8').catch(() => ''), 'grandchild'));
    assert.ok(alive(pid));
    if (how === 'cancel') server.send({jsonrpc: '2.0', method: 'notifications/cancelled', params: {requestId: id}});
    if (how === 'input') server.input.end();
    await until(() => !alive(pid), `${how}: grandchild end`);
  }
});

test('an open pipe after exit reports background processes', async t => {
  const server = await serve(t), before = performance.now();
  const result = await server.run({argv: node(`const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 6000)'], {stdio: 'inherit', detached: true});
    ${DETACHED_LOGGED} c.unref(); console.log('done')`)});
  const took = performance.now() - before;
  assert.equal(result.isError, false);
  assert.equal(result.info.exitCode, 0);
  assert.equal(result.info.backgroundProcesses, true);
  assert.equal(result.stdout, 'done');
  assert.ok(took >= 1900 && took < 5500, String(took));
  assert.deepEqual(server.killed, []);
});

test('a request id in use is refused without running', async t => {
  const server = await serve(t), message = {jsonrpc: '2.0', id: 'same', method: 'tools/call', params: {name: 'run', arguments: {argv: node('setTimeout(() => {}, 200)')}}};
  server.send(message); server.send(message);
  const refused = await until(() => server.messages.find(entry => entry.error), 'refusal');
  assert.equal(refused.id, null);
  assert.equal(refused.error.code, -32600);
  assert.equal((await server.answer('same')).result.isError, false);
  assert.equal(server.messages.length, 2);
  assert.equal(server.started.length, 1);
});

test('the command environment drops credentials', async t => {
  const env = {...process.env, ANTHROPIC_API_KEY: 'secret', CLAUDE_CODE_X: 'x', OPENAI_API_KEY: 'secret', NODE_OPTIONS: '--no-warnings', HTTPS_PROXY: 'http://x', KEPT: 'yes'};
  const server = await serve(t, {env});
  assert.equal((await server.run({argv: node('')})).isError, false);
  const seen = server.started[0].env;
  assert.deepEqual(seen, sandboxEnvironment(env, server.policy.env));
  assert.equal(seen.KEPT, 'yes');
  assert.equal(seen.TEMP, server.at('scratch'));
  for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_X', 'OPENAI_API_KEY', 'NODE_OPTIONS', 'HTTPS_PROXY']) assert.equal(Object.hasOwn(seen, name), false, name);
});

test('a policy with another shape is refused', async t => {
  const {readCommandPolicy} = await load(), dir = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-command-policy-')), file = path.join(dir, 'policy.json');
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const good = {version: 1, dispatchId: DISPATCH, codex: {file: process.execPath, prefixArgs: []}, sandboxArgs: SANDBOX_ARGS, worktree: dir, scratch: dir, env: {TEMP: dir}};
  const read = async value => { await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); return readCommandPolicy(file); };
  assert.deepEqual(await read(good), good);
  const bad = {
    json: '{', list: [], null: null, version: {...good, version: 2}, 'extra key': {...good, more: 1}, 'missing key': {...good, scratch: undefined},
    dispatch: {...good, dispatchId: 'x'}, 'relative codex': {...good, codex: {file: 'codex.exe', prefixArgs: []}}, 'relative script': {...good, codex: {file: process.execPath, prefixArgs: ['codex.js']}},
    'codex key': {...good, codex: {file: process.execPath, prefixArgs: [], shell: true}}, 'relative worktree': {...good, worktree: 'work'}, 'relative scratch': {...good, scratch: 'scratch'},
    'no sandbox arguments': {...good, sandboxArgs: []}, 'sandbox end': {...good, sandboxArgs: ['--', 'x']}, 'odd arguments': {...good, sandboxArgs: ['-c']}, 'value type': {...good, sandboxArgs: ['-c', 1]},
    environment: {...good, env: {TEMP: 1}}, 'environment list': {...good, env: []}, nul: {...good, env: {TEMP: 'a\0'}},
  };
  for (const [name, value] of Object.entries(bad)) await assert.rejects(read(value), undefined, name);
  assert.throws(() => readCommandPolicy(path.join(dir, 'missing.json')));
});

/** The real program with its own stdin and stdout. */
function program(t, ...args) {
  const child = spawn(process.execPath, [fileURLToPath(MODULE), ...args], {stdio: 'pipe'});
  t.after(() => child.kill('SIGKILL'));
  const seen = {stdout: '', stderr: ''};
  for (const name of ['stdout', 'stderr']) child[name].on('data', chunk => { seen[name] += chunk; });
  return {child, seen, exit: once(child, 'close').then(([code]) => code)};
}
test('a bad policy file exits with code 1', async t => {
  await load();
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-command-program-')));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'policy.json'), log = path.join(dir, 'log'), codex = path.join(dir, 'codex.cjs');
  await fs.writeFile(codex, FAKE_CODEX);
  const good = {version: 1, dispatchId: DISPATCH, codex: {file: process.execPath, prefixArgs: [codex]}, sandboxArgs: SANDBOX_ARGS, worktree: dir, scratch: dir, env: {FAKE_LOG: log}};
  for (const text of [null, '{', JSON.stringify({...good, version: 2}), JSON.stringify({...good, worktree: 'work'}), JSON.stringify({...good, worktree: path.join(dir, 'missing')})]) {
    if (text === null) await fs.rm(file, {force: true}); else await fs.writeFile(file, text);
    const {child, seen, exit} = program(t, file);
    child.stdin.on('error', () => {});
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    assert.equal(await exit, 1, text);
    assert.equal(seen.stdout, '');
  }
  assert.equal(await program(t).exit, 1);
  await fs.writeFile(file, JSON.stringify(good));
  const request = '{"jsonrpc":"2.0","id":1,"method":"ping"}\n';
  for (const how of ['input', ...(windows ? [] : ['SIGTERM', 'SIGINT'])]) {
    const {child, seen, exit} = program(t, file);
    child.stdin.write(request);
    await until(() => seen.stdout.includes('\n'), 'ping answer');
    assert.deepEqual(JSON.parse(seen.stdout), {jsonrpc: '2.0', id: 1, result: {}});
    if (how === 'input') child.stdin.end(); else child.kill(how);
    assert.equal(await exit, 0, how);
    assert.equal(seen.stderr, '');
  }
});
