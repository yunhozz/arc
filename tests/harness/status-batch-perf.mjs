import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import {createRepo, initInput, loadHandler, noteInput, runHarness} from './mcp-response-capture.mjs';

const workflows = ['perf-1', 'perf-2', 'perf-3', 'perf-4'];
const minStateBytes = 256 * 1024;
// A note is stored as evidence and in request history. Large valid payloads limit setup calls.
const note = 'Synthetic status benchmark evidence.\n'.repeat(1536);
const maxRecords = 16;

async function buildStates(root, work, cwd) {
  const {handler} = await loadHandler(root, work);
  const stateBytes = [];
  async function allow(tool, workflow, input) {
    const response = await handler(tool, {platform: 'claude', cwd, workflow, input});
    const result = JSON.parse(response.content[0].text).result;
    if (response.isError || response.meta.exitCode !== 0 || result?.decision !== 'allow' || !result.persisted) {
      console.error(`${workflow} ${tool} could not grow state: ${response.content[0].text}`);
      return null;
    }
    return result;
  }
  for (const workflow of workflows) {
    const state = path.join(cwd, '.git', 'arc', 'workflows', workflow, 'state.json');
    let result = await allow('arc_init', workflow, initInput);
    if (!result) return null;
    let size = (await fs.stat(state)).size;
    for (let n = 1; n <= maxRecords && size < minStateBytes; n++) {
      result = await allow('arc_record', workflow, noteInput(`note-${n}`, result.revision, note));
      if (!result) return null;
      size = (await fs.stat(state)).size;
    }
    if (size < minStateBytes) {
      console.error(`${workflow} has ${size} state bytes after ${maxRecords} records (required ${minStateBytes})`);
      return null;
    }
    stateBytes.push(size);
  }
  return stateBytes;
}

function status(cli, cwd, workflow) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [cli, 'status', '--cwd', cwd, '--workflow', workflow], {
      cwd, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let bytes = 0;
    let stderr = '';
    let error;
    let ended;
    child.stdout.on('data', chunk => { bytes += chunk.length; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', failure => { error = failure; });
    child.on('exit', () => { ended = performance.now(); });
    child.on('close', (code, signal) => {
      if (error || code !== 0 || !bytes) {
        error ??= Error(`${workflow} status failed (${signal ?? code}): ${stderr.trim() || 'no output'}`);
      }
      resolve({bytes, ended, error});
    });
  });
}

async function measureCli(root, cwd) {
  const cli = path.join(root, 'lib/runtime/cli.mjs');
  const start = performance.now();
  const results = await Promise.all(workflows.map(workflow => status(cli, cwd, workflow)));
  const failure = results.find(result => result.error);
  if (failure) throw failure.error;
  return {
    ms: Math.max(...results.map(result => result.ended)) - start,
    bytes: results.reduce((sum, result) => sum + result.bytes, 0),
  };
}

async function measureBatch(root, work, cwd, count, runs) {
  const fromRoot = relative => import(pathToFileURL(path.join(root, relative)));
  const [
    {startArcMcpServer}, {createToken, writeMcpConfig, writeToken}, {buildRuntimeCorePlan, publishRuntimeCore},
    {verifyPayload}, {openRoot}, {loadNative},
  ] = await Promise.all([
    fromRoot('lib/mcp/server.mjs'), fromRoot('lib/mcp/config.mjs'), fromRoot('lib/installer/runtime-core.mjs'),
    fromRoot('lib/installer/manifest.mjs'), fromRoot('lib/safe-fs/index.mjs'), fromRoot('lib/safe-fs/native.mjs'),
  ]);
  const native = loadNative({root, artifactDirectory: 'build/native'});
  const safeFs = {openRoot: target => openRoot(target, {native})};
  const userHome = path.join(work, 'home');
  const payload = verifyPayload({packageRoot: root, safeFs});
  const corePlan = buildRuntimeCorePlan({payload, userHome, safeFs});
  const published = await publishRuntimeCore(corePlan, {safeFs, leaseHomes: []});
  if (published.status !== 'published') throw Error(`Unable to publish benchmark core: ${published.status}`);

  const token = createToken();
  const config = {
    schema: 1, enabled: true, port: 0, packageRoot: root, packageVersion: corePlan.manifest.packageVersion,
    homes: {claude: path.join(userHome, '.claude')}, env: {HOME: userHome, TMPDIR: path.join(work, 'tmp')},
  };
  writeMcpConfig(userHome, config);
  writeToken(userHome, token);
  const server = await startArcMcpServer({userHome, config, token});
  try {
    const headers = {
      Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
    };
    const endpoint = `http://127.0.0.1:${server.port}/mcp`;
    let id = 0;
    async function request(method, params, notification = false) {
      const response = await fetch(endpoint, {
        method: 'POST', headers, signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({jsonrpc: '2.0', ...(notification ? {} : {id: ++id}), method, params}),
      });
      const text = await response.text();
      if (!response.ok) throw Error(`${method} HTTP ${response.status}: ${text}`);
      if (notification) return;
      const message = response.headers.get('content-type')?.startsWith('text/event-stream')
        ? text.split('\n').find(line => line.startsWith('data: '))?.slice(6) : text;
      const decoded = JSON.parse(message);
      if (decoded.error) throw Error(`${method}: ${decoded.error.message}`);
      return {result: decoded.result, sessionId: response.headers.get('mcp-session-id')};
    }
    const {result: initialized, sessionId} = await request('initialize', {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: {name: 'arc-status-batch-perf', version: '1.0.0'},
    });
    headers['MCP-Protocol-Version'] = initialized.protocolVersion;
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    await request('notifications/initialized', undefined, true);
    const params = {name: 'arc_status_batch', arguments: {
      platform: 'claude', cwd, items: workflows.map(workflow => ({workflow})), view: 'summary',
    }};
    for (let n = 0; n < count; n++) {
      const start = performance.now();
      const {result} = await request('tools/call', params);
      const ms = performance.now() - start;
      const text = result.content?.[0]?.text;
      if (result.isError || typeof text !== 'string') throw Error(`Batch tool failed: ${text ?? 'no output'}`);
      const batch = JSON.parse(text);
      if (batch.exitCode !== 0 || batch.result?.view !== 'summary' || batch.result.items?.length !== workflows.length ||
          !batch.result.items.every((item, index) => item.workflow === workflows[index] && item.exitCode === 0)) {
        throw Error('Batch did not return a successful summary for each workflow');
      }
      runs.push({ms, bytes: Buffer.byteLength(text)});
    }
  } finally {
    await server.close();
  }
}

async function compare([baseFile, batchFile]) {
  const [base, batch] = await Promise.all([baseFile, batchFile].map(async file => JSON.parse(await fs.readFile(file, 'utf8'))));
  if (!isDeepStrictEqual(base.machine, batch.machine)) return 3;
  return batch.medianMs <= base.medianMs && batch.medianBytes <= base.medianBytes ? 0 : 1;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function measure({root, work, mode, runs: count, out}) {
  const cwd = await createRepo(work);
  const stateBytes = await buildStates(root, work, cwd);
  if (!stateBytes) return 3;

  const runs = [];
  if (mode === 'batch') {
    await measureBatch(root, work, cwd, Number(count), runs);
  } else {
    for (let n = 0; n < Number(count); n++) runs.push(await measureCli(root, cwd));
  }

  const cpus = os.cpus();
  const machine = {cpuModel: cpus[0]?.model ?? null, cpus: cpus.length, totalmem: os.totalmem(), node: process.version};
  const result = {
    mode, runs,
    medianMs: median(runs.map(run => run.ms)),
    medianBytes: median(runs.map(run => run.bytes)),
    stateBytes, machine,
  };
  await fs.writeFile(out, JSON.stringify(result, null, 2) + '\n');
  return 0;
}

try {
  if (process.argv[2] === '--compare') {
    if (process.argv.length !== 5) throw Error('Expected --compare <base.json> <batch.json>');
    process.exitCode = await compare(process.argv.slice(3));
  } else {
    process.exitCode = await runHarness(import.meta.url, {
      mode: {type: 'string'}, runs: {type: 'string'},
    }, measure, ({mode, runs}) => {
      if (mode !== 'cli' && mode !== 'batch') throw Error('Expected --mode cli or batch');
      if (!/^\d+$/.test(runs ?? '') || !Number.isSafeInteger(Number(runs)) || Number(runs) < 1) {
        throw Error('--runs must be a positive integer');
      }
    });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
