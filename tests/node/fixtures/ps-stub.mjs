import {spawnSync} from 'node:child_process';
import {accessSync, constants, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {processTable} from '../../../lib/runtime/host-native.mjs';

export const PS_STUB_DIR = fileURLToPath(new URL('../../fixtures/bin', import.meta.url));
export const ORIGINAL_PATH = process.env.PATH;
// win32 identifies processes through the native process table (C4), never through ps, so no stub is installed there.
export const WINDOWS = process.platform === 'win32';

if (!WINDOWS) {
  try {
    accessSync(path.join(PS_STUB_DIR, 'ps'), constants.X_OK);
  } catch (error) {
    throw new Error('tests/fixtures/bin/ps is not executable', {cause: error});
  }
}

export const NODE_SHIM_DIR = WINDOWS ? null : mkdtempSync(path.join(os.tmpdir(), 'arc-ps-node-'));
if (NODE_SHIM_DIR) {
  process.on('exit', () => rmSync(NODE_SHIM_DIR, {recursive: true, force: true}));
  symlinkSync(process.execPath, path.join(NODE_SHIM_DIR, 'node'));
}

export function psStubPath(base) {
  return WINDOWS ? base : [PS_STUB_DIR, NODE_SHIM_DIR, base].join(path.delimiter);
}

export function installPsStub() {
  if (WINDOWS) return;
  if (process.env.PATH?.split(path.delimiter, 1)[0] !== PS_STUB_DIR) {
    process.env.PATH = psStubPath(process.env.PATH);
  }
}

export function realPs(args) {
  if (WINDOWS) return {status: null, stdout: '', stderr: '', error: new Error('ps is not used on win32')};
  return spawnSync('ps', args, {encoding: 'utf8', env: {PATH: ORIGINAL_PATH, LC_ALL: 'C'}, timeout: 5000});
}

let available;
/** True when the host can tell process identities apart: real ps on POSIX, the native process table on win32. */
export function psAvailable() {
  if (available === undefined) {
    if (WINDOWS) {
      try {
        available = nativeProcessRows().some(row => row.pid === process.pid && typeof row.startTime === 'string');
      } catch {
        available = false;
      }
    } else {
      const result = realPs(['-o', 'lstart=', '-p', String(process.pid)]);
      available = result.status === 0 && Boolean(result.stdout?.trim());
    }
  }
  return available;
}

/** win32 only: rows of the native process table ({pid, ppid, startTime, ownerSid}). */
export function nativeProcessRows() {
  return processTable();
}

export async function withPath(value, fn) {
  const previous = process.env.PATH;
  if (value === undefined) delete process.env.PATH;
  else process.env.PATH = value;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
}

export function writeFailingPs(dir, recordFile) {
  if (WINDOWS) throw new Error('writeFailingPs is POSIX-only: win32 reads the native process table, not ps');
  const quotedRecordFile = "'" + recordFile.replaceAll("'", "'\"'\"'") + "'";
  writeFileSync(path.join(dir, 'ps'), `#!/bin/sh\nprintf '%s\\n' "$4" >> ${quotedRecordFile}\nexit 1\n`, {mode: 0o755});
}
