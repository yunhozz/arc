import {processStartTime} from '../../../lib/runtime/role-supervisor.mjs';

// A recorded pid may be reused by an unrelated process once the original exits. On win32 a pid is signalled only when its
// current process started no later than shortly after the pid was registered, so a reused pid never matches.
const FILETIME_UNIX_EPOCH = 116444736000000000n;
const toFiletime = ms => BigInt(Math.trunc(ms)) * 10000n + FILETIME_UNIX_EPOCH;

export const trackPid = (pid, at = Date.now()) => ({pid, at});

export function samePid({pid, at}) {
  if (process.platform !== 'win32') return true;
  const started = processStartTime(pid);
  if (started === null) return false;
  const time = BigInt(started);
  return time <= toFiletime(at + 2000) && time >= toFiletime(at - 600000);
}

export function killTracked(entry, signal = 'SIGKILL', {group = false} = {}) {
  if (!samePid(entry)) return false;
  if (group) { try { process.kill(-entry.pid, signal); } catch { /* group gone */ } }
  try { process.kill(entry.pid, signal); return true; } catch { return false; }
}
