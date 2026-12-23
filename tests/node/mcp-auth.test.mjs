import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createToken} from '../../lib/mcp/config.mjs';
import {startArcMcpServer} from '../../lib/mcp/server.mjs';
import {MANAGEMENT_TOOLS} from '../../lib/mcp/management.mjs';
import {TOOLS} from '../../lib/mcp/tools.mjs';

test('T-3: the same-port gate authenticates every HTTP path before fastmcp', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-auth-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const token = createToken();
  const logFile = path.join(userHome, '.arc', 'mcp', 'logs', 'server.log');
  await fs.mkdir(path.dirname(logFile), {recursive: true});
  await fs.writeFile(logFile, Buffer.alloc(1048576));
  const server = await startArcMcpServer({
    userHome, token, config: {schema: 1, enabled: true, port: 0, packageVersion: '0.8.0'},
  });
  try {
    const auth = {Authorization: 'Bearer ' + token};
    const request = (method, pathname, headers = {}, json) => new Promise((resolve, reject) => {
      const body = json === undefined ? undefined : JSON.stringify(json);
      const req = http.request({
        hostname: '127.0.0.1', port: server.port, path: pathname, method,
        headers: {
          ...(body === undefined ? {} : {
            Accept: 'application/json, text/event-stream',
            'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
          }),
          ...headers,
        },
      }, res => {
        res.setEncoding('utf8');
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, data}));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end(body);
    });

    for (const [method, pathname] of [
      ['POST', '/mcp'], ['GET', '/arc/status'],
      ['OPTIONS', '/mcp'], ['OPTIONS', '/arc/status'], ['GET', '/ping'], ['DELETE', '/mcp'],
    ]) {
      await t.test(method + ' ' + pathname, async () => {
        assert.equal((await request(method, pathname)).status, 401);
        assert.equal((await request(method, pathname, {Origin: 'http://evil.example'})).status, 403);
        assert.equal((await request(method, pathname, {Host: 'evil.example:' + server.port})).status, 403);
      });
    }

    assert.equal((await request('GET', '/arc/status', {Authorization: 'Bearer wrong'})).status, 401);
    const sameLength = (token[0] === 'A' ? 'B' : 'A') + token.slice(1);
    assert.equal((await request('GET', '/arc/status', {Authorization: 'Bearer ' + sameLength})).status, 401);

    const loopback = 'localhost:' + server.port;
    const status = await request('GET', '/arc/status', {...auth, Origin: 'http://' + loopback, Host: loopback});
    assert.equal(status.status, 200);
    assert.match(status.headers['content-type'], /^application\/json\b/);
    assert.equal(status.headers['cache-control'], 'no-store');
    assert.equal(JSON.parse(status.data).server.port, server.port);

    const list = await request('POST', '/mcp', {...auth, Origin: 'http://' + loopback},
      {jsonrpc: '2.0', id: 1, method: 'tools/list'});
    assert.equal(list.status, 200);
    const payload = list.headers['content-type'].startsWith('text/event-stream')
      ? list.data.split('\n').find(line => line.startsWith('data: ')).slice(6)
      : list.data;
    assert.equal(JSON.parse(payload).result.tools.length, TOOLS.length + MANAGEMENT_TOOLS.length + 1);
  } finally {
    await server.close();
  }
  assert.equal((await fs.stat(logFile + '.1')).size, 1048576);
  const log = await fs.readFile(logFile, 'utf8');
  assert.match(log, /started/);
  assert.match(log, /stopped/);
  assert.match(log, /auth_rejected count=20\b/);
  assert.equal(log.includes(token), false);
});

test('server log keeps rotating while an earlier log file is still held open', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-rotate-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const logFile = path.join(userHome, '.arc', 'mcp', 'logs', 'server.log');
  await fs.mkdir(path.dirname(logFile), {recursive: true});
  await fs.writeFile(logFile, Buffer.alloc(1048576));
  // Stands in for the server's stdout and stderr, which keep the first log file open until it exits.
  const held = await fs.open(logFile, 'a');
  t.after(() => held.close());

  const server = await startArcMcpServer({
    userHome, token: createToken(), config: {schema: 1, enabled: true, port: 0, packageVersion: '0.8.0'},
  });
  try {
    await fs.appendFile(logFile, Buffer.alloc(1048576 - (await fs.stat(logFile)).size, 'x'));
  } finally {
    await server.close();
  }

  const rotated = await fs.readFile(logFile + '.1', 'utf8');
  assert.equal(rotated.length, 1048576);
  assert.match(rotated, /started/);
  assert.match(await fs.readFile(logFile, 'utf8'), /stopped/);
});

test('T-3: startup fails closed if the fastmcp request handler is unavailable', async t => {
  const userHome = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-mcp-closed-'));
  t.after(() => fs.rm(userHome, {recursive: true, force: true}));
  const createServer = http.createServer;
  let boundServer;
  t.mock.method(http, 'createServer', (...args) => {
    boundServer = createServer(...args);
    boundServer.prependOnceListener('listening', () => boundServer.removeAllListeners('request'));
    return boundServer;
  });

  await assert.rejects(startArcMcpServer({
    userHome, token: createToken(), config: {schema: 1, enabled: true, port: 0, packageVersion: '0.8.0'},
  }), /request listener/);
  assert.equal(boundServer.listening, false);
});
