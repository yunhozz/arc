import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {openNoFollowSync} from '../safe-fs/native.mjs';
import {ensurePrivateDirectory} from '../safe-fs/private-dir.mjs';

const LOCK_NAME = 'management.lock';
// A lock file without usable content is only reclaimed once it is older than this (a writer may still be filling it).
const CORRUPT_STALE_MS = 5000;
const IGNORED_RMDIR = ['ENOENT', 'ENOTEMPTY', 'EEXIST'];
// A lock path that is no regular file; win32 reports a folder as EINVAL.
const NOT_A_LOCK = ['ENOENT', 'ELOOP', ...(process.platform === 'win32' ? ['EINVAL'] : [])];

export const lockPath = userHome => path.join(userHome, '.arc', LOCK_NAME);

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function parseContent(text) {
  try {
    const value = JSON.parse(text);
    return value?.schema === 1 && Number.isInteger(value.pid) ? value : null;
  } catch {
    return null;
  }
}

function inspectLock(filename) {
  let fd;
  try {
    fd = openNoFollowSync(filename, fs.constants.O_RDONLY);
    const stat = fs.fstatSync(fd, {bigint: true});
    if (!stat.isFile()) return null;
    const text = fs.readFileSync(fd, 'utf8');
    return {dev: String(stat.dev), ino: String(stat.ino), text, content: parseContent(text), mtimeMs: Number(stat.mtimeMs)};
  } catch (error) {
    if (NOT_A_LOCK.includes(error.code)) return null;
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function sameIdentity(filename, {dev, ino}) {
  const stat = fs.lstatSync(filename, {bigint: true, throwIfNoEntry: false});
  return Boolean(stat?.isFile() && String(stat.dev) === dev && String(stat.ino) === ino);
}

/** Lock content with a stale flag for read-only status reporting. */
export function readManagementLock(userHome) {
  const found = inspectLock(lockPath(userHome));
  if (!found) return null;
  if (!found.content) return {corrupt: true, path: lockPath(userHome), stale: Date.now() - found.mtimeMs >= CORRUPT_STALE_MS};
  return {...found.content, stale: !pidAlive(found.content.pid)};
}

/** Value for the ARC_MANAGEMENT_LOCK environment variable of an upgrade child. */
export function managementLockEnv(token) {
  const {pid} = JSON.parse(token.content);
  return JSON.stringify({pid, dev: token.dev, ino: token.ino});
}

function adopt(context, filename) {
  const raw = (context.env ?? process.env)?.ARC_MANAGEMENT_LOCK;
  if (typeof raw !== 'string' || !raw) return null;
  let offered;
  try {
    offered = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!offered || typeof offered.dev !== 'string' || typeof offered.ino !== 'string') return null;
  const found = inspectLock(filename);
  if (!found?.content || found.dev !== offered.dev || found.ino !== offered.ino) return null;
  if (found.content.pid !== offered.pid || !pidAlive(offered.pid)) return null;
  return {path: filename, dev: found.dev, ino: found.ino, content: found.text};
}

function busy(lock, filename) {
  return Object.assign(Error('Another ARC management operation is running' + (filename ? ` (lock file: ${filename})` : '')), {code: 'ARC_MANAGEMENT_BUSY', lock, ...(filename ? {lockPath: filename} : {})});
}

function create(filename, holder, operation) {
  const directory = path.dirname(filename);
  if (process.platform === 'win32') {
    const home = path.dirname(directory);
    if (!fs.existsSync(home)) fs.mkdirSync(home, {recursive: true});
    // Creates the folder current-user-only, so it never exists with inherited permissions.
    ensurePrivateDirectory(directory);
  } else {
    fs.mkdirSync(directory, {recursive: true, mode: 0o700});
    fs.chmodSync(directory, 0o700);
  }
  const content = JSON.stringify({
    schema: 1, pid: process.pid, holder, operation, startedAt: new Date().toISOString(),
  }) + '\n';
  const fd = fs.openSync(filename, 'wx', 0o600);
  let stat;
  try {
    fs.writeFileSync(fd, content);
    stat = fs.fstatSync(fd, {bigint: true});
  } catch (error) {
    fs.closeSync(fd);
    fs.rmSync(filename, {force: true});
    throw error;
  }
  fs.closeSync(fd);
  return {path: filename, dev: String(stat.dev), ino: String(stat.ino), content};
}

function reclaim(filename, found) {
  if (!sameIdentity(filename, found)) return;
  const moved = filename + '.stale-' + crypto.randomUUID();
  fs.renameSync(filename, moved);
  const stat = fs.lstatSync(moved, {bigint: true});
  if (String(stat.dev) === found.dev && String(stat.ino) === found.ino) {
    fs.unlinkSync(moved);
    return;
  }
  // A different owner replaced the file between check and rename: put it back if the name is free.
  try { fs.linkSync(moved, filename); fs.unlinkSync(moved); } catch { /* leave the moved file for inspection */ }
  throw busy(parseContent(fs.readFileSync(moved, 'utf8')) ?? undefined, filename);
}

function acquire(context, filename, holder, operation) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return create(filename, holder, operation);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const found = inspectLock(filename);
    if (!found) continue;
    const alive = found.content ? pidAlive(found.content.pid) : Date.now() - found.mtimeMs < CORRUPT_STALE_MS;
    if (alive || attempt > 0) throw busy(found.content ?? undefined, filename);
    reclaim(filename, found);
  }
  throw busy(undefined, filename);
}

function release(token, operation) {
  if (sameIdentity(token.path, token)) fs.unlinkSync(token.path);
  if (operation === 'uninstall') {
    try {
      fs.rmdirSync(path.dirname(token.path));
    } catch (error) {
      if (!IGNORED_RMDIR.includes(error.code)) throw error;
    }
  }
}

export async function withManagementLock(context, {holder, operation}, fn) {
  if (context.managementLock) return fn(context);
  const filename = lockPath(context.userHome);
  const adopted = adopt(context, filename);
  if (adopted) return fn({...context, managementLock: adopted});
  const token = acquire(context, filename, holder, operation);
  try {
    return await fn({...context, managementLock: token});
  } finally {
    release(token, operation);
  }
}
