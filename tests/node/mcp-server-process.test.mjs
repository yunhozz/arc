import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {
  buildRuntimeCorePlan, publishRuntimeCore, renderRuntimeEntry,
} from '../../lib/installer/runtime-core.mjs';
import {createToken, writeMcpConfig, writeToken} from '../../lib/mcp/config.mjs';
import {OBSERVE_WAIT_LIMIT_MS} from '../../lib/mcp/tools.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {createTempGitRepo} from './fixtures/temp-git-repo.mjs';

const native = loadNative({artifactDirectory: 'build/native'});
const safeFs = {openRoot: target => openRoot(target, {native})};
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const packageVersion = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
const body = response => JSON.parse(response.content[0].text);

const READY_TIMEOUT_MS = 30000;
const KILL_GRACE_MS = 5000;
const MAX_ATTEMPTS = 3;
const REGISTERED_PORTS = {min: 51790, max: 51799};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const exists = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
};

async function freePort() {
  for (;;) {
    const server = net.createServer();
    const port = await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
    await new Promise(resolve => server.close(resolve));
    if (port < REGISTERED_PORTS.min || port > REGISTERED_PORTS.max) return port;
  }
}

// Fake commands record every call; no real launchctl, systemctl or platform CLI is reachable from the child.
function writeFakeCommands(bin, calls) {
  fs.mkdirSync(bin, {recursive: true});
  for (const name of ['launchctl', 'systemctl']) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${path.join(calls, 'service.log')}'\nexit 1\n`, {mode: 0o755});
  }
  for (const name of ['claude', 'codex', 'gemini', 'grok']) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${path.join(calls, 'platform.log')}'\nexit 1\n`, {mode: 0o755});
  }
}

test('real MCP server process answers over HTTP in an isolated HOME', async t => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-proc-')));
  const userHome = path.join(base, 'home');
  const claudeHome = path.join(userHome, '.claude');
  const bin = path.join(base, 'bin');
  const calls = path.join(base, 'calls');
  const tmp = path.join(base, 'tmp');
  for (const directory of [userHome, claudeHome, calls, tmp]) fs.mkdirSync(directory, {recursive: true});
  writeFakeCommands(bin, calls);
  const childEnv = {HOME: userHome, TMPDIR: tmp, PATH: `${bin}:/usr/bin:/bin`, ARC_MCP_SYSTEM: 'off'};
  const configEnv = {HOME: userHome, TMPDIR: tmp, PATH: childEnv.PATH};
  const logFile = path.join(userHome, '.arc', 'mcp', 'logs', 'server.log');

  // The single cleanup site; registered before any child exists and safe to run after a successful stop.
  const children = new Set();
  const stopChild = async child => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
      await exited;
      clearTimeout(timer);
    }
  };
  t.after(async () => {
    for (const child of children) await stopChild(child);
    fs.rmSync(base, {recursive: true, force: true});
  });

  // Publish the real core and the claude entry file into the temporary HOME.
  const corePlan = buildRuntimeCorePlan({payload: verifyPayload({packageRoot, safeFs}), userHome, safeFs});
  assert.equal((await publishRuntimeCore(corePlan, {safeFs, leaseHomes: []})).status, 'published');
  const manifest = corePlan.manifest;
  const entry = path.join(claudeHome, 'skills', 'arc', 'runtime', 'cli.mjs');
  fs.mkdirSync(path.dirname(entry), {recursive: true});
  fs.writeFileSync(entry, renderRuntimeEntry(userHome));
  const token = createToken();
  writeToken(userHome, token);

  const request = async (port, method, params, headers = {Authorization: 'Bearer ' + token}) => {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {...headers, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
    });
    const text = await response.text();
    if (response.status !== 200) return {status: response.status};
    return JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
      ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
  };

  async function startServer() {
    let lastFailure = '';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const port = await freePort();
      writeMcpConfig(userHome, {
        schema: 1, enabled: true, port, packageVersion, packageRoot,
        homes: {claude: claudeHome}, env: configEnv,
      });
      const child = spawn(process.execPath, [path.join(packageRoot, 'lib', 'mcp', 'server.mjs')], {
        cwd: base, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.add(child);
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { output += chunk; });
      const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({code, signal})));
      let early = null;
      exited.then(value => { early = value; });
      const deadline = Date.now() + READY_TIMEOUT_MS;
      while (early === null && Date.now() < deadline) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/arc/status`, {headers: {Authorization: 'Bearer ' + token}});
          if (response.status === 200 && (await response.json()).server.pid === child.pid) return {child, port, exited, output: () => output};
        } catch {
          // The listener is not up yet.
        }
        await sleep(25);
      }
      lastFailure = `attempt ${attempt} port ${port}: ${early === null ? 'not ready before the deadline' : `exited ${JSON.stringify(early)}`}\n${output}`;
      await stopChild(child);
    }
    assert.fail('MCP server did not become ready\n' + lastFailure);
  }

  const {child, port, exited, output} = await startServer();
  const {pid} = child;

  await t.test('rejects a request without the token', async () => {
    assert.equal((await request(port, 'tools/list', undefined, {})).status, 401);
  });

  await t.test('arc_system_status reports the server process and the published core', async () => {
    const response = await request(port, 'tools/call', {name: 'arc_system_status', arguments: {platform: 'claude', cwd: userHome}});
    assert.equal(response.result.isError, false, output());
    const {exitCode, result} = body(response.result);
    assert.equal(exitCode, 0);
    assert.equal(result.server.pid, pid);
    assert.equal(result.server.port, port);
    assert.equal(result.runtimeCore.state, 'ready');
    assert.equal(result.runtimeCore.root, path.join(userHome, '.arc', 'runtime'));
    assert.ok(result.runtimeCore.root.startsWith(userHome + path.sep));
    assert.equal(result.runtimeCore.runtimeHash, manifest.runtimeHash);
  });

  await t.test('arc_observe above the platform limit is denied', async () => {
    const limitMs = OBSERVE_WAIT_LIMIT_MS.claude;
    const response = await request(port, 'tools/call', {name: 'arc_observe', arguments: {
      platform: 'claude', cwd: userHome, workflow: 'w1',
      input: {hostPlatform: 'claude', executionEnvironment: 'claude-cli', dispatchId: 'dispatch-1', waitMs: limitMs + 1},
    }});
    assert.equal(response.result.isError, false, output());
    const {exitCode, result} = body(response.result);
    assert.equal(exitCode, 2);
    assert.equal(result.reasonCode, 'mcp_long_wait_unsupported');
    assert.equal(result.limitMs, limitMs);
  });

  await t.test('arc_ui_skills prepares and checks in a Standalone installation', async () => {
    const references = path.join(claudeHome, 'skills', 'arc', 'references');
    fs.mkdirSync(references);
    for (const name of ['ui-ux-pro-max', 'agent-browser']) {
      fs.cpSync(path.join(packageRoot, 'shared', 'skill', 'references', name), path.join(references, name), {recursive: true});
    }
    const input = {hostPlatform: 'claude', role: 'arc_tester', mode: 'final', finalScope: 'initial', uiSurfaces: ['web']};
    const call = async input => {
      const response = await request(port, 'tools/call', {name: 'arc_ui_skills', arguments: {platform: 'claude', cwd: userHome, input}});
      assert.equal(response.result?.isError, false, JSON.stringify(response));
      return body(response.result);
    };
    const prepared = await call(input);
    assert.deepEqual([prepared.exitCode, prepared.result.decision, prepared.result.phase, prepared.result.uiSkills.delivery],
      [0, 'allow', 'prepare', 'brief']);
    const {parseUiEvidenceBlock} = await import('../../lib/runtime/ui-evidence.mjs');
    const {evidence} = parseUiEvidenceBlock(Buffer.from(prepared.result.uiSkills.briefText));
    fs.rmSync(references, {recursive: true});
    const rejected = await call({...input, uiEvidence: evidence});
    assert.deepEqual([rejected.exitCode, rejected.result.decision, rejected.result.phase], [2, 'deny', 'check']);
    assert.deepEqual(rejected.result.invalidFields.map(({field, problem}) => [field, problem]),
      [['uiEvidence.materials.ui-ux-pro-max.checks[0]', 'invalid_value']]);
    evidence.materials['ui-ux-pro-max'].checks = [
      {item: 'Keyboard focus on the save button', verdict: 'proven', evidence: 'evidence/save-focus.png'},
    ];
    const checked = await call({...input, uiEvidence: evidence});
    assert.deepEqual([checked.exitCode, checked.result.decision, checked.result.phase], [0, 'allow', 'check']);
    const missing = await call({...input, uiEvidence: null});
    assert.equal(missing.result.reasons[0].code, 'ui_evidence_required');
  });

  await t.test('arc_status matches the installed core status result', async t => {
    const repo = fs.realpathSync(await createTempGitRepo(t));
    const response = await request(port, 'tools/call', {name: 'arc_status', arguments: {platform: 'claude', cwd: repo, workflow: 'w1', view: 'full'}});
    assert.equal(response.result.isError, false, output());
    const core = path.join(userHome, '.arc', 'runtime', 'command.mjs');
    const {executeWorkflowRequest} = await import(pathToFileURL(core));
    const expected = await executeWorkflowRequest({command: 'status', cwd: repo, workflowId: 'w1'});
    assert.deepEqual(body(response.result), expected);
  });

  await t.test('arc_system_status now reports the loaded core hash', async () => {
    const response = await request(port, 'tools/call', {name: 'arc_system_status', arguments: {platform: 'claude', cwd: userHome}});
    assert.equal(body(response.result).result.runtimeCore.loadedRuntimeHash, manifest.runtimeHash);
  });

  await t.test('SIGTERM stops the server cleanly without service commands', async () => {
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
    const {code, signal} = await exited;
    clearTimeout(timer);
    assert.deepEqual({code, signal}, {code: 0, signal: null}, output());
    assert.match(fs.readFileSync(logFile, 'utf8'), /\bstopped$/m);
    assert.equal(exists(pid), false);
    assert.equal(fs.existsSync(path.join(calls, 'service.log')), false);
  });
});
