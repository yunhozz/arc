import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createActivity} from '../../lib/mcp/activity.mjs';
import {createToken, mcpPaths, writeMcpConfig, writeToken} from '../../lib/mcp/config.mjs';
import {startArcMcpServer, statusPayload} from '../../lib/mcp/server.mjs';
import {readMcpState} from '../../lib/mcp/status-client.mjs';

const epoch = Date.parse('2026-12-14T09:00:00Z');
const iso = ms => new Date(epoch + ms).toISOString();

test('window counts and cumulative totals', () => {
  let ms = 0;
  const activity = createActivity({now: () => epoch + ms});
  for (ms of [0, 100000, 301000]) {
    const token = activity.begin('arc_status', 'claude');
    assert.equal(activity.snapshot().inFlight, 1);
    activity.end(token, {kind: ms === 0 ? 'runtime_error' : null});
  }
  assert.deepEqual(activity.snapshot(), {
    inFlight: 0, windowMs: 300000, callsInWindow: 2, errorsInWindow: 0,
    callsByTool: {arc_status: 3}, byPlatform: {claude: {calls: 3, lastCallAt: iso(301000)}},
    recentErrors: [{at: iso(0), tool: 'arc_status', platform: 'claude', kind: 'runtime_error'}],
  });
});

test('recentErrors newest first max 20, with a bounded call window', () => {
  let i = 0;
  const activity = createActivity({now: () => epoch + i, ringMax: 21});
  for (; i < 25; i++) activity.end(activity.begin('arc_init', 'codex'), {kind: 'server_error'});
  const snapshot = activity.snapshot();
  assert.equal(snapshot.callsInWindow, 21);
  assert.equal(snapshot.errorsInWindow, 21);
  assert.equal(snapshot.recentErrors.length, 20);
  assert.equal(snapshot.recentErrors[0].at, iso(24));
  assert.equal(snapshot.recentErrors.at(-1).at, iso(5));
  assert.equal(snapshot.callsByTool.arc_init, 25);
});

test('statusPayload shape matches schema 1', () => {
  const registrations = {claude: {state: 'registered'}, grok: {state: 'unsupported', reason: 'child_isolation_unverified'}};
  const activity = createActivity();
  const payload = statusPayload({
    config: {packageVersion: '0.8.0', port: 51790, endpoint: '/mcp', enabled: true, registrations},
    startedAt: epoch, pid: 4242, now: () => epoch + 500, activity,
  });
  assert.deepEqual(payload, {
    schema: 1, server: {packageVersion: '0.8.0', pid: 4242, startedAt: iso(0), uptimeMs: 500, port: 51790, endpoint: '/mcp'},
    enabled: true, registrations, activity: {
      inFlight: 0, windowMs: 300000, callsInWindow: 0, errorsInWindow: 0,
      callsByTool: {}, byPlatform: {}, recentErrors: [],
    },
  });
});

async function fixture(t, loadRuntime, configOverrides) {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-activity-'));
  const token = createToken();
  const logFile = path.join(userHome, 'server.log');
  let server;
  t.after(async () => {
    try {
      await server?.close();
    } finally {
      await fs.rm(userHome, {recursive: true, force: true});
    }
  });
  const config = {schema: 1, enabled: true, port: 0, packageVersion: '0.8.0', homes: {claude: userHome}, ...configOverrides};
  const readCore = () => ({state: 'ready', manifest: {packageVersion: config.packageVersion}});
  server = await startArcMcpServer({userHome, config, token, loadRuntime, readCore, now: () => epoch, logFile});
  const headers = {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'};
  const origin = 'http://127.0.0.1:' + server.port;
  return {
    userHome, server, headers, logFile,
    async status() {
      const res = await fetch(origin + '/arc/status', {headers});
      assert.equal(res.status, 200);
      return res.json();
    },
    async call(platform = 'claude') {
      const res = await fetch(origin + '/mcp', {method: 'POST', headers, body: callBody(platform)});
      assert.equal(res.status, 200);
      const raw = await res.text();
      const data = res.headers.get('content-type').startsWith('text/event-stream')
        ? raw.split('\n').find(line => line.startsWith('data: ')).slice(6)
        : raw;
      return JSON.parse(data).result;
    },
  };
}

test('status uses current registration and enabled state, with startup fallback', async t => {
  const startupRegistrations = {claude: {state: 'not_registered'}};
  const {userHome, server, status} = await fixture(t, undefined, {registrations: startupRegistrations});
  const initial = await status();
  assert.equal(initial.enabled, true);
  assert.deepEqual(initial.registrations, startupRegistrations);
  assert.equal(initial.server.port, server.port);
  assert.equal(initial.server.packageVersion, '0.8.0');

  const registrations = {claude: {state: 'registered'}, codex: {state: 'registered'}};
  writeMcpConfig(userHome, {schema: 1, enabled: false, port: 51799, packageVersion: '9.0.0', registrations});
  const updated = await status();
  assert.deepEqual(updated.registrations, registrations);
  assert.equal(updated.enabled, false);
  assert.deepEqual(updated.server, initial.server);

  await fs.writeFile(mcpPaths(userHome).configFile, '{');
  const fallback = await status();
  assert.deepEqual(fallback, initial);
});

test('status falls back only registrations when current registrations are invalid', async t => {
  const startupRegistrations = {claude: {state: 'not_registered'}};
  const {userHome, status} = await fixture(t, undefined, {registrations: startupRegistrations});
  for (const registrations of ['invalid', null, [], undefined]) {
    writeMcpConfig(userHome, {schema: 1, enabled: false, registrations});
    const payload = await status();
    assert.equal(payload.enabled, false);
    assert.deepEqual(payload.registrations, startupRegistrations);
  }
});

test('status validates current registrations per platform', async t => {
  const claude = {state: 'not_registered'};
  const codex = {state: 'registered', method: 'file'};
  const startupRegistrations = {claude, unknown: {state: 'registered'}};
  const {userHome, status} = await fixture(t, undefined, {registrations: startupRegistrations});

  await t.test('null entry uses the startup entry when present', async () => {
    writeMcpConfig(userHome, {schema: 1, enabled: true, registrations: {claude: null, codex, gemini: null}});
    assert.deepEqual((await status()).registrations, {claude, codex});
  });

  await t.test('invalid state uses the startup entry', async () => {
    const registrations = {claude: {state: 'invalid'}, codex};
    writeMcpConfig(userHome, {schema: 1, enabled: true, registrations});
    assert.deepEqual((await status()).registrations, {claude, codex});
  });

  await t.test('failed registration requires a non-empty string reason', async () => {
    const validFailure = {state: 'failed', reason: 'registration_failed'};
    for (const reason of [undefined, '', 1]) {
      const registrations = {claude: {state: 'failed', reason}, codex: validFailure};
      writeMcpConfig(userHome, {schema: 1, enabled: true, registrations});
      assert.deepEqual((await status()).registrations, {claude, codex: validFailure});
    }
  });

  await t.test('unsupported registration requires a recognized reason', async () => {
    const unsupportedClient = {state: 'unsupported', reason: 'client_version_unsupported'};
    const unverifiedIsolation = {state: 'unsupported', reason: 'child_isolation_unverified'};
    const registrations = {
      claude: {state: 'unsupported', reason: 'unknown'},
      codex: unsupportedClient,
      grok: unverifiedIsolation,
    };
    writeMcpConfig(userHome, {schema: 1, enabled: true, registrations});
    assert.deepEqual((await status()).registrations, {claude, codex: unsupportedClient, grok: unverifiedIsolation});
  });

  await t.test('unknown platform keys are ignored in both configs', async () => {
    const registrations = {claude, codex, unknown: {state: 'registered'}};
    writeMcpConfig(userHome, {schema: 1, enabled: true, registrations});
    assert.deepEqual((await status()).registrations, {claude, codex});
    await fs.writeFile(mcpPaths(userHome).configFile, '{');
    assert.deepEqual((await status()).registrations, {claude});
  });
});

function callBody(platform = 'claude') {
  return JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'arc_record', arguments: {platform, cwd: '/sensitive-cwd', workflow: 'sensitive-workflow', input: {secret: true}},
  }});
}

test('classification and no sensitive fields stored', async t => {
  let exitCode;
  const f = await fixture(t, () => ({
    runWorkflowCommand(args, io) {
      io.output.write(JSON.stringify({sensitiveResult: true}) + '\n');
      return exitCode;
    },
  }));
  for (exitCode of [2, 3]) {
    assert.equal(JSON.parse((await f.call()).content[0].text).exitCode, exitCode);
  }
  assert.equal((await f.status()).activity.errorsInWindow, 0);

  exitCode = 1;
  assert.equal(JSON.parse((await f.call()).content[0].text).exitCode, 1);
  const error = await f.call('codex');
  assert.equal(error.isError, true);
  assert.equal(JSON.parse(error.content[0].text).serverError.code, 'platform_not_configured');

  const {activity} = await f.status();
  assert.equal(activity.callsInWindow, 4);
  assert.equal(activity.errorsInWindow, 2);
  assert.deepEqual(activity.recentErrors.map(error => error.kind), ['server_error', 'runtime_error']);
  const log = await fs.readFile(f.logFile, 'utf8');
  assert.match(log, /platform_not_configured/);
  for (const secret of ['/sensitive-cwd', 'sensitive-workflow', '"input"', 'sensitiveResult']) {
    assert.equal(JSON.stringify(activity).includes(secret), false);
    assert.equal(log.includes(secret), false);
  }
});

test('client disconnect mid-call records once and does not rerun', {timeout: 10000}, async t => {
  let loads = 0;
  let runs = 0;
  const started = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  const finished = Promise.withResolvers();
  const f = await fixture(t, () => {
    loads++;
    return {
      async runWorkflowCommand(args, io) {
        runs++;
        started.resolve();
        await proceed.promise;
        io.output.write('{}\n');
        finished.resolve();
        return 1;
      },
    };
  });
  const req = http.request({hostname: '127.0.0.1', port: f.server.port, path: '/mcp', method: 'POST', headers: f.headers});
  const closed = once(req, 'close');
  req.on('error', () => {});
  req.end(callBody());
  try {
    await started.promise;
    assert.equal((await f.status()).activity.inFlight, 1);
    req.destroy();
    await closed.catch(error => {
      assert.equal(error.code, 'ECONNRESET');
    });
    for (;;) {
      const {activity} = await f.status();
      if (activity.recentErrors[0]?.kind === 'client_disconnected') break;
      await new Promise(resolve => setTimeout(resolve, 10));
      t.signal.throwIfAborted();
    }
  } finally {
    req.destroy();
    proceed.resolve();
  }
  await finished.promise;
  const {activity} = await f.status();
  assert.equal(activity.inFlight, 0);
  assert.equal(activity.callsInWindow, 1);
  assert.equal(activity.errorsInWindow, 1);
  assert.deepEqual(activity.recentErrors, [
    {at: iso(0), tool: 'arc_record', platform: 'claude', kind: 'client_disconnected'},
  ]);
  assert.equal(loads, 1);
  assert.equal(runs, 1);
});

test('readMcpState branches', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-state-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const token = createToken();
  const config = {schema: 1, enabled: true, port: 51790};
  const unexpectedFetch = () => assert.fail('Unexpected status request');
  const expectedFailure = reason => ({setup: 'ok', config, enabled: true, health: 'not_responding', reason});

  await t.test('missing configuration or token', async () => {
    assert.deepEqual(await readMcpState({userHome, fetchImpl: unexpectedFetch}), {setup: 'missing'});
    writeMcpConfig(userHome, config);
    assert.deepEqual(await readMcpState({userHome, fetchImpl: unexpectedFetch}), {setup: 'missing'});
    writeToken(userHome, token);
  });
  await t.test('disabled skips status fetch', async () => {
    const disabled = {...config, enabled: false};
    writeMcpConfig(userHome, disabled);
    assert.deepEqual(await readMcpState({userHome, fetchImpl: unexpectedFetch}), {
      setup: 'ok', config: disabled, enabled: false,
    });
    writeMcpConfig(userHome, config);
  });
  await t.test('401 is unauthorized', async () => {
    const fetchImpl = async () => new Response(null, {status: 401});
    assert.deepEqual(await readMcpState({userHome, fetchImpl}), expectedFailure('unauthorized'));
  });
  await t.test('connection refused', async () => {
    const fetchImpl = async () => {
      throw new TypeError('fetch failed', {cause: {code: 'ECONNREFUSED'}});
    };
    assert.deepEqual(await readMcpState({userHome, fetchImpl}), expectedFailure('connection_refused'));
  });
  await t.test('default 800 ms deadline also covers response body', async () => {
    let signal;
    const fetchImpl = async (url, options) => {
      signal = options.signal;
      return {status: 200, ok: true, json: () => new Promise(() => {})};
    };
    const started = performance.now();
    assert.deepEqual(await readMcpState({userHome, fetchImpl}), expectedFailure('timeout'));
    assert.ok(performance.now() - started >= 775);
    assert.equal(signal.aborted, true);
  });
  await t.test('success returns payload and elapsed milliseconds', async () => {
    let ms = epoch;
    const status = {schema: 1, enabled: true};
    const fetchImpl = async (url, options) => {
      assert.equal(String(url), 'http://127.0.0.1:51790/arc/status');
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + token);
      ms += 3;
      return Response.json(status);
    };
    assert.deepEqual(await readMcpState({userHome, fetchImpl, now: () => ms}), {
      setup: 'ok', config, enabled: true, health: 'ok', latencyMs: 3, status,
    });
  });
});
