import fs from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const BUSY = new Set(['EBUSY', 'ENOTEMPTY', 'EPERM']);

/**
 * Removes a test folder. win32 keeps a folder busy for a moment after the process that used it has ended, and Node 22
 * throws the first rmdir EBUSY without retrying it, so the whole removal is repeated here until timeoutMs.
 */
export async function removeTree(directory, {
  platform = process.platform,
  rm = target => fs.promises.rm(target, {recursive: true, force: true}),
  now = Date.now,
  wait = delay,
  timeoutMs = 5000,
} = {}) {
  const deadline = now() + timeoutMs;
  let original;
  for (;;) {
    try { return await rm(directory); } catch (error) {
      if (platform !== 'win32' || !BUSY.has(error.code)) throw error;
      original ??= error;
      if (now() >= deadline) throw original;
      await wait(100);
    }
  }
}
