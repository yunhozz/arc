import path from 'node:path';
import {npmExecutable, searchPath} from '../npm/context.mjs';
import {runNpm as defaultRunNpm} from '../npm/process.mjs';
import {resolveLatest} from '../npm/upgrade.mjs';
import {isNewerVersion} from './update.mjs';

export const UPDATE_CHECK_TIMEOUT_MS = 10000;
const VERSION = /^\d+\.\d+\.\d+$/;

// Never throws. npm output is never copied into the result.
export async function checkUpdate({currentVersion, env, cwd, timeoutMs = UPDATE_CHECK_TIMEOUT_MS, execPath = process.execPath, runNpm = defaultRunNpm} = {}) {
  const current = typeof currentVersion === 'string' ? currentVersion : null;
  const unknown = reason => ({state: 'unknown', currentVersion: current, latestVersion: null, reason});
  let timer;
  try {
    if (current === null || !VERSION.test(current)) return unknown('current_version_invalid');
    const safeEnv = env && typeof env === 'object' ? env : {};
    // Only PATH is passed so that npm_execpath never takes part in the lookup.
    let npmCli;
    const search = searchPath(safeEnv);
    try { npmCli = npmExecutable({PATH: typeof search === 'string' ? search : ''}); }
    catch {
      try { npmCli = npmExecutable({PATH: path.dirname(execPath)}); }
      catch { return unknown('npm_not_found'); }
    }
    let last;
    const remember = async (...args) => { last = await runNpm(...args); return last; };
    const controller = new AbortController();
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve({timedOut: true}); }, timeoutMs);
    });
    // The settled wrapper keeps a late rejection from becoming unhandled.
    const work = resolveLatest({context: {npmCli}, env: safeEnv, cwd, signal: controller.signal, runNpm: remember})
      .then(value => ({value}), error => ({error}));
    const outcome = await Promise.race([work, timeout]);
    if (outcome.timedOut) return unknown('timeout');
    if (outcome.error) {
      return unknown(!last || last.code !== 0 || last.signal ? 'npm_failed' : 'invalid_response');
    }
    const latest = outcome.value.version;
    return {state: isNewerVersion(latest, current) ? 'available' : 'current', currentVersion: current, latestVersion: latest, reason: null};
  } catch {
    return unknown('npm_failed');
  } finally {
    clearTimeout(timer);
  }
}
