// Keeps the MCP server running on Windows, like launchd KeepAlive and systemd Restart=on-failure.
// The arc-launcher Job ends the server when this process ends. No native imports here.
import {spawn as spawnProcess, type SpawnOptions, type StdioOptions} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

export const RESTART_DELAY_MS = 2000;

type Child = {once(event: string, listener: (code: number | null) => void): unknown};
type Spawn = (file: string, args: string[], options: SpawnOptions) => Child;

export async function superviseServer({nodePath, entry}: {nodePath: string; entry: string}, {
  spawn = spawnProcess as Spawn, sleep = delay as (ms: number) => Promise<unknown>, stdio = 'ignore' as StdioOptions,
} = {}): Promise<number> {
  for (;;) {
    const code = await new Promise<number | null>(resolve => {
      const child = spawn(nodePath, [entry], {stdio, windowsHide: true});
      child.once('error', () => resolve(null));
      child.once('exit', resolve);
      // spawn throws some failures at once instead of sending an error event.
    }).catch(() => null);
    if (code === 0) return code;
    await sleep(RESTART_DELAY_MS);
  }
}

// Opens the log for each server start, so a rotated log is followed from the next start.
function spawnLogged(logFile: string): Spawn {
  return (file, args, options) => {
    let log: number | undefined;
    try {
      log = fs.openSync(logFile, 'a', 0o600);
    } catch {
      // The server still runs without a log.
    }
    try {
      return spawnProcess(file, args, log === undefined ? options : {...options, stdio: ['ignore', log, log]});
    } finally {
      if (log !== undefined) fs.closeSync(log);
    }
  };
}

async function main(serviceFile: string): Promise<number> {
  let service;
  try {
    service = JSON.parse(fs.readFileSync(serviceFile, 'utf8'));
  } catch {
    return 2;
  }
  const {nodePath, entry, logFile} = service ?? {};
  if (![nodePath, entry, logFile].every(value => typeof value === 'string' && path.isAbsolute(value))) return 2;
  return superviseServer({nodePath, entry}, {spawn: spawnLogged(logFile)});
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv[2] ?? '').then(code => { process.exitCode = code; });
}
