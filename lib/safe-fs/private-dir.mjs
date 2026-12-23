// Current-user-only folders and files on Windows. POSIX callers keep using file modes.
import crypto from 'node:crypto';
import path from 'node:path';
import { descriptorOf, openRoot } from './index.mjs';

export function isPrivate(handle) {
  const { fd, native } = descriptorOf(handle);
  return native.isPrivate(fd);
}

export function ensurePrivateDirectory(absolute) {
  const parent = openRoot(path.dirname(absolute));
  try {
    const name = path.basename(absolute);
    try { parent.mkdir(name, 0o700); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = parent.lstat(name);
    // Links pass through so that openDir rejects them without following.
    if (!stat.linkKind && (stat.mode & 0o170000n) !== 0o040000n) {
      throw Object.assign(new Error(`Not a directory: ${absolute}`), { code: 'ENOTDIR' });
    }
    const directory = parent.openDir(name);
    try { if (!isPrivate(directory)) directory.chmod(0o700); } finally { directory.close(); }
  } finally { parent.close(); }
}

export function writePrivateFileAtomic(directory, name, bytes) {
  const root = openRoot(directory);
  try {
    const temporary = `.arc-${crypto.randomBytes(8).toString('hex')}.tmp`;
    const file = root.openFile(temporary, { createExclusive: true, mode: 0o600 });
    try {
      try { file.write(bytes); file.sync(); } finally { file.close(); }
      root.renameTo(temporary, root, name);
    } catch (error) {
      try { root.unlink(temporary); } catch {}
      throw error;
    }
  } finally { root.close(); }
}

// Unlike fs.renameSync, the native rename replaces a target that another handle still holds open.
export function renameInDirectory(directory, from, to) {
  const root = openRoot(directory);
  try { root.renameTo(from, root, to); } finally { root.close(); }
}
