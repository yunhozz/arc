import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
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
  for (let n = 0; n < Number(count); n++) runs.push(await measureCli(root, cwd));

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
  process.exitCode = await runHarness(import.meta.url, {
    mode: {type: 'string'}, runs: {type: 'string'},
  }, measure, ({mode, runs}) => {
    if (mode !== 'cli') throw Error('Expected --mode cli');
    if (!/^\d+$/.test(runs ?? '') || !Number.isSafeInteger(Number(runs)) || Number(runs) < 1) {
      throw Error('--runs must be a positive integer');
    }
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
