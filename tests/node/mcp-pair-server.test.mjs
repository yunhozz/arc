import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {buildRuntimeCorePlan, publishRuntimeCore} from '../../lib/installer/runtime-core.mjs';
import {mcpPaths, runtimeCorePaths, writeMcpConfig} from '../../lib/mcp/config.mjs';
import {createPairHandler, PAIR_TOOL_NAMES} from '../../lib/mcp/pair-server.mjs';
import {createCoreGuard, createRuntimeLoader} from '../../lib/mcp/tools.mjs';
import {createPairRecord, createPairToken} from '../../lib/runtime/pair-store.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {PAIR_ID, member, pairHome, pairRecord} from './pair-fixtures.mjs';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const packageVersion = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
const core = () => ({state: 'ready', manifest: {packageVersion: '1.0.0', runtimeHash: 'sha256:' + 'a'.repeat(64)}});
const handler = (over = {}) => createPairHandler({
  userHome: '/user', env: {HOME: '/user'}, readConfig: () => ({enabled: true, packageVersion: '1.0.0', env: {}}), readCore: core,
  loadRuntime: async () => ({
    sendPairMessage: async request => ({accepted: true, seq: request.input.seq, duplicate: false, next: 'wait'}),
    waitPairTurn: async () => ({error: {code: 'pair_token_invalid', message: 'Unknown pair token.'}}),
  }), ...over,
});
const body = response => JSON.parse(response.content[0].text);

test('the server exposes exactly two tools at a fixed entry', () => {
  assert.deepEqual([...PAIR_TOOL_NAMES], ['pair_send', 'pair_wait']);
  assert.equal(mcpPaths('/user').pairEntry, path.join(mcpPaths('/user').serverDir, 'lib/mcp/pair-server.mjs'));
  assert.equal(runtimeCorePaths('/user').pairService, path.join(runtimeCorePaths('/user').root, 'pair-service.mjs'));
});

test('results pass through and tool errors are marked', async () => {
  const sent = await handler()('pair_send', {token: 't', seq: 3, kind: 'work_done', body: {}});
  assert.deepEqual([sent.isError, body(sent).seq], [false, 3]);
  const failed = await handler()('pair_wait', {tokens: ['t']});
  assert.deepEqual([failed.isError, body(failed).error.code], [true, 'pair_token_invalid']);
});

test('the runtime receives the user home, the environment and the unchanged input', async () => {
  const requests = [];
  const record = async request => { requests.push(request); return {status: 'waiting'}; };
  const env = {HOME: '/user', ARC_BRIDGE_CHILD: '1'};
  const handle = handler({env, loadRuntime: async () => ({sendPairMessage: record, waitPairTurn: record})});
  const input = {token: 7, extra: true};
  await handle('pair_send', input);
  await handle('pair_wait', input);
  assert.deepEqual(requests, [{userHome: '/user', env, input}, {userHome: '/user', env, input}]);
});

test('server checks use the existing error codes', async () => {
  const code = async over => body(await handler(over)('pair_wait', {tokens: ['t']})).serverError.code;
  assert.equal(await code({readConfig: () => ({enabled: false, packageVersion: '1.0.0', env: {}})}), 'server_disabled');
  assert.equal(await code({readCore: () => ({state: 'missing', manifest: null})}), 'runtime_unavailable');
  assert.equal(await code({readConfig: () => ({enabled: true, packageVersion: '2.0.0', env: {}})}), 'runtime_version_mismatch');
});

test('a thrown runtime error keeps its text out of the response', async () => {
  const response = await handler({loadRuntime: async () => ({
    sendPairMessage: async () => { throw new Error('private message content'); },
  })})('pair_send', {token: 'private token'});
  assert.deepEqual([response.isError, body(response).serverError.code], [true, 'runtime_threw']);
  assert.doesNotMatch(JSON.stringify(response), /private/);
});

test('the core guard checks the core before it loads the runtime', async () => {
  let loads = 0;
  let loadedHash = null;
  let state = core();
  const runtime = {};
  const runtimeLoader = Object.assign(async () => { loads += 1; return runtime; }, {loadedRuntimeHash: () => loadedHash});
  const guard = createCoreGuard({userHome: '/user', readCore: () => state, runtimeLoader});
  const failure = response => body(response).serverError.code;

  assert.equal(guard.check('1.0.0'), state);
  assert.equal((await guard.load('1.0.0')).runtime, runtime);
  assert.equal(failure(await guard.load('2.0.0')), 'runtime_version_mismatch');
  loadedHash = 'sha256:' + 'b'.repeat(64);
  assert.equal(failure(await guard.load('1.0.0')), 'runtime_version_mismatch');
  state = {state: 'invalid', manifest: null};
  assert.equal(failure(guard.check('2.0.0')), 'runtime_unavailable');
  assert.equal(loads, 1);
});

test('the runtime loader imports the selected entry and requires its exports', async () => {
  const urls = [];
  const load = (exports, options) => createRuntimeLoader({
    userHome: '/user', importModule: url => { urls.push(path.basename(url.pathname)); return exports; }, ...options,
  })();
  const pair = {entry: 'pairService', requiredExports: ['sendPairMessage', 'waitPairTurn']};
  const service = {sendPairMessage() {}, waitPairTurn() {}};
  assert.equal(await load(service, pair), service);
  await assert.rejects(load({sendPairMessage() {}}, pair), {name: 'TypeError', message: 'Missing waitPairTurn export'});
  await assert.rejects(load({}), {name: 'TypeError', message: 'Missing executeWorkflowRequest export'});
  assert.deepEqual(urls, ['pair-service.mjs', 'pair-service.mjs', 'command.mjs']);
});

async function startProcess(t) {
  const userHome = await pairHome(t);
  const native = loadNative({artifactDirectory: 'build/native'});
  const safeFs = {openRoot: target => openRoot(target, {native})};
  const corePlan = buildRuntimeCorePlan({payload: verifyPayload({packageRoot, safeFs}), userHome, safeFs});
  assert.equal((await publishRuntimeCore(corePlan, {safeFs, leaseHomes: []})).status, 'published');
  writeMcpConfig(userHome, {schema: 1, enabled: true, packageVersion, homes: {}, env: {HOME: userHome}});

  const child = spawn(process.execPath, [path.join(packageRoot, 'lib/mcp/pair-server.mjs')], {
    cwd: userHome, env: {HOME: userHome, USERPROFILE: userHome, PATH: '/usr/bin:/bin'}, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const output = {stdout: '', stderr: ''};
  for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', chunk => { output[name] += chunk; });
  const exited = new Promise(resolve => child.once('close', (code, signal) => resolve({code, signal})));
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  });

  const send = message => child.stdin.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');
  const lines = () => output.stdout.split('\n').filter(Boolean);
  const request = async (id, method, params) => {
    send({id, method, params});
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline && child.exitCode === null) {
      const response = output.stdout.split('\n').slice(0, -1).map(line => JSON.parse(line)).find(message => message.id === id);
      if (response) return response;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail(`No response to ${method}: ${JSON.stringify(output)}`);
  };
  await request(1, 'initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1.0.0'}});
  send({method: 'notifications/initialized'});
  return {userHome, child, output, exited, lines, request, send};
}

test('the real process lists two tools, answers in JSON lines and ends with stdin', {timeout: 60000}, async t => {
  const {child, output, exited, lines, request} = await startProcess(t);
  const {result: {tools}} = await request(2, 'tools/list', {});
  assert.deepEqual(tools.map(({name, description}) => [name, description]), [
    ['pair_send', "Send this turn's one message to your pair partner. Requires the pair token from your brief."],
    ['pair_wait', 'Wait for your next turn in the pair, or for its pause or end. Requires the pair token from your brief.'],
  ]);
  assert.deepEqual(tools.map(tool => Object.keys(tool.inputSchema.properties)), [['token', 'seq', 'kind', 'body'], ['tokens', 'waitMs']]);

  const wrong = createPairToken(PAIR_ID).token;
  // The runtime, not the declared schema, answers every wrong token or message.
  const calls = [
    ['pair_wait', {tokens: [wrong]}, 'pair_token_invalid'], ['pair_wait', {tokens: wrong}, 'message_invalid'], ['pair_wait', {}, 'message_invalid'],
    ['pair_send', {token: wrong, seq: 1, kind: 'work_done', body: {}}, 'pair_token_invalid'], ['pair_send', {token: 7, seq: 'x', extra: 1}, 'message_invalid'],
  ];
  for (const [index, [name, args, code]] of calls.entries()) {
    const response = await request(3 + index, 'tools/call', {name, arguments: args});
    assert.equal(response.result?.isError, true, JSON.stringify(response));
    assert.equal(body(response.result).error.code, code);
  }

  child.stdin.end();
  assert.deepEqual(await exited, {code: 0, signal: null});
  assert.equal(lines().length, 2 + calls.length);
  for (const line of lines()) assert.equal(JSON.parse(line).jsonrpc, '2.0');
  assert.equal(output.stderr, '');
  assert.equal(output.stdout.includes(wrong), false);
});

test('closing stdin ends the process during a long wait', {timeout: 60000}, async t => {
  const {userHome, child, output, exited, request, send} = await startProcess(t);
  const fixer = createPairToken(PAIR_ID);
  await createPairRecord(userHome, pairRecord({state: 'paused', pauseReason: 'requested', members: [
    member('arc_implementer', {route: 'native', agentId: 'a1', tokenHash: fixer.hash}), member('arc_tester', {start: 'on-demand', dispatchId: null}),
  ]}));
  const wait = waitMs => ({name: 'pair_wait', arguments: {tokens: [fixer.token], waitMs}});
  assert.deepEqual(body((await request(2, 'tools/call', wait(0))).result), {status: 'paused', pauseReason: 'requested'});
  send({id: 3, method: 'tools/call', params: wait(570000)});
  await request(4, 'tools/list', {});
  assert.equal(output.stdout.includes('"id":3'), false);
  const closedAt = Date.now();
  child.stdin.end();
  assert.deepEqual(await exited, {code: 0, signal: null});
  assert.ok(Date.now() - closedAt < 4000);
  assert.equal(output.stderr, '');
});
