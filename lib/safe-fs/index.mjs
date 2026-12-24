import fs from 'node:fs';
import { loadNative } from './native.mjs';
import { joinHostPath, splitHostPath } from './path-model.mjs';
const windows = process.platform === 'win32';
const state = new WeakMap();
const finalizer = new FinalizationRegistry(fd => { try { fs.closeSync(fd); } catch {} });
function value(handle) {
  const v = state.get(handle);
  if (!v || v.fd === null) throw new Error('Filesystem handle is closed');
  return v;
}
export function descriptorOf(handle) { const { fd, native } = value(handle); return { fd, native }; }
function normalizeWindowsPath(path) {
  const { root, parts } = splitHostPath(path, 'win32');
  return joinHostPath(root, parts, 'win32');
}
function register(handle, fd, native) {
  state.set(handle, { fd, native }); finalizer.register(handle, fd, handle);
}
class Handle {
  stat() { const { fd, native } = value(this); return windows ? native.fstat(fd) : fs.fstatSync(fd, { bigint: true }); }
  chmod(mode) {
    const { fd, native } = value(this);
    if (!windows) { fs.fchmodSync(fd, mode); return; }
    // Modes with group or other access keep the inherited DACL.
    if ((mode & 0o077) === 0) native.setPrivate(fd);
    // READONLY applies to files only; fchmod on a directory handle is EPERM.
    if (!(this instanceof DirectoryHandle)) fs.fchmodSync(fd, mode & 0o200 ? 0o666 : 0o444);
  }
  setTimes(times, legacyMtime) {
    const v = value(this);
    if (times !== null && typeof times === 'object' && !(times instanceof Date)) {
      if (typeof times.atimeNs !== 'bigint' || typeof times.mtimeNs !== 'bigint') throw new TypeError('Timestamp metadata requires BigInt nanoseconds');
      v.native.setTimes(v.fd, times.atimeNs, times.mtimeNs);
    } else fs.futimesSync(v.fd, times, legacyMtime);
  }
  sync() { const { fd, native } = value(this); if (windows) native.sync(fd); else fs.fsyncSync(fd); }
  close() { const v = value(this); fs.closeSync(v.fd); v.fd = null; finalizer.unregister(this); }
}
export class FileHandle extends Handle {
  readAll() { return this.read(); }
  writeAll(buffer) { return this.write(buffer); }
  read() {
    const descriptor = value(this).fd;
    const parts = []; let position = 0;
    for (;;) {
      const chunk = Buffer.alloc(65536);
      const count = fs.readSync(descriptor, chunk, 0, chunk.length, position);
      if (!count) return Buffer.concat(parts);
      parts.push(chunk.subarray(0, count)); position += count;
    }
  }
  write(data, position = 0) {
    const fd = value(this).fd; const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data); let offset = 0;
    while (offset < bytes.length) { const count = fs.writeSync(fd, bytes, offset, bytes.length - offset, position + offset); if (!count) throw new Error('Short file write'); offset += count; }
    return offset;
  }
}
export class DirectoryHandle extends Handle {
  openDir(name) { const v = value(this); const h = new DirectoryHandle(); register(h, v.native.openAt(v.fd, name, 1, 0, 0, 0, 0), v.native); return h; }
  openFile(name, { read = true, create = false, exclusive = false, createExclusive = false, mode = 0o600 } = {}) {
    if (!Number.isInteger(mode) || mode < 0 || mode > 0o7777) throw new TypeError('Invalid file mode');
    const v = value(this), h = new FileHandle();
    register(h, v.native.openAt(v.fd, name, 0, Number(create || createExclusive), Number(exclusive || createExclusive), mode, Number(!read || create || createExclusive)), v.native);
    return h;
  }
  readDir() { const v = value(this); return v.native.readDir(v.fd).sort(); }
  lstat(name) { const v = value(this); return v.native.lstat(v.fd, name); }
  symlink(target, name, kind = 'file') {
    const { fd, native } = value(this);
    if (windows) native.symlink(fd, name, kind === 'junction' ? normalizeWindowsPath(target) : target, kind);
    else native.symlink(fd, name, target);
  }
  readlink(name) { const v = value(this); const link = v.native.readlink(v.fd, name); return windows ? link.target : link; }
  mkdir(name, mode = 0o700) { if (!Number.isInteger(mode) || mode < 0 || mode > 0o7777) throw new TypeError('Invalid directory mode'); const v = value(this); v.native.mkdir(v.fd, name, mode); }
  unlink(name) { const v = value(this); v.native.unlink(v.fd, name); }
  rmdir(name) { const v = value(this); v.native.rmdir(v.fd, name); }
  renameNoReplaceTo(name, destination, newName) { const v = value(this), target = value(destination); if (!(destination instanceof DirectoryHandle)) throw new TypeError('Destination must be a directory handle'); v.native.renameExclusive(v.fd, name, target.fd, newName); }
  renameTo(name, destination, newName) { const v = value(this), target = value(destination); if (!(destination instanceof DirectoryHandle)) throw new TypeError('Destination must be a directory handle'); v.native.rename(v.fd, name, target.fd, newName); }
}
let defaultNative;
export function expandHostPath(path, { native } = {}) {
  if (!windows) return path;
  const normalized = normalizeWindowsPath(path);
  const binding = native ?? (defaultNative ??= loadNative());
  return binding.longPath(normalized);
}
export function openRoot(path, { native } = {}) {
  const binding = native ?? (defaultNative ??= loadNative());
  const handle = new DirectoryHandle(); register(handle, binding.openRoot(windows ? normalizeWindowsPath(path) : path), binding); return handle;
}
