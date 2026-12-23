import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { joinHostPath, splitHostPath } from './host-path.mjs';

type HostRuntime = { platform: string; arch: string; node?: string; release?: string; glibc?: string };
type NativeOptions = { root: string; artifactDirectory: string; runtime?: HostRuntime };
type ExecutableId = 'arc-launcher' | 'arc-sandbox';
type ArtifactRecord = { napi?: number; sha256?: string; executables?: Partial<Record<ExecutableId, {
  file: string;
  sha256: string;
}>> };
type FdIdentity = { dev: bigint; ino: bigint; mode: bigint; [key: string]: bigint };
type C2Native = {
  openNoFollowFd(filename: string, flags: number, mode: number): number;
  fstat(fd: number): FdIdentity;
};
type C2Options = { native?: C2Native; platform?: string };
type DirectoryNative = {
  openRoot(directory: string): number;
  mkdir(parentFd: number, name: string, mode: number): void;
};
type SyncNative = DirectoryNative & { sync(fd: number): number };
type DirectoryOptions = { native?: Pick<DirectoryNative, 'openRoot'>; platform?: string };
type ReplaceNative = Pick<DirectoryNative, 'openRoot'> & { rename(fromFd: number, name: string, toFd: number, newName: string): unknown };
type ReplaceOptions = { native?: ReplaceNative; platform?: string };
type C3Native = {
  currentUserSid(): string;
  ownerIsCurrentUser(fd: number): boolean;
  setPrivate(fd: number): void;
  aclDigest(fd: number): string;
  copySecurity(srcFd: number, dstFd: number): void;
};
type C3Options = { native?: C3Native; platform?: string };

export function hostRuntime(): HostRuntime {
  const header = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
  return { platform: process.platform, arch: process.arch, node: process.versions.node, release: os.release(),
    glibc: header?.header?.glibcVersionRuntime };
}

function runtimeError(message: string) {
  return Object.assign(new Error(message), { code: 'ARC_UNSUPPORTED_RUNTIME' });
}

export function supportedTuple(runtime = hostRuntime()): string {
  const major = Number(runtime.node?.split('.')[0]);
  if (!Number.isInteger(major) || major < 22) throw runtimeError('Node.js 22 or later is required');
  if (runtime.platform === 'win32' && runtime.arch === 'x64') {
    if (!(Number(runtime.release?.split('.')[2]) >= 17763)) {
      throw runtimeError('Windows 10 version 1809 (build 17763) or later is required');
    }
    return 'win32-x64';
  }
  if (!['darwin', 'linux'].includes(runtime.platform) || !['arm64', 'x64'].includes(runtime.arch)) throw runtimeError('Unsupported operating system or CPU');
  if (runtime.platform === 'darwin' && !(Number(runtime.release?.split('.')[0]) >= 22)) throw runtimeError('macOS 13 or later is required');
  if (runtime.platform === 'linux') {
    const [major, minor] = (runtime.glibc ?? '').split('.').map(Number);
    if (!(major > 2 || major === 2 && minor >= 28)) throw runtimeError('glibc 2.28 or later is required');
  }
  return `${runtime.platform}-${runtime.arch}${runtime.platform === 'linux' ? '-gnu' : ''}`;
}

function verifyHeader(bytes: Buffer, tuple: string) {
  const [platform, arch] = tuple.split('-');
  if (platform === 'win32') {
    const offset = bytes.length >= 64 ? bytes.readUInt32LE(60) : 0;
    if (offset < 64 || offset > bytes.length - 6 || bytes.readUInt16LE(0) !== 0x5a4d ||
      bytes.readUInt32LE(offset) !== 0x4550 || bytes.readUInt16LE(offset + 4) !== 0x8664) {
      throw new Error('Invalid native PE binary');
    }
  } else if (platform === 'darwin') {
    if (bytes.length < 32 || bytes.readUInt32LE(0) !== 0xfeedfacf || bytes.readUInt32LE(4) !== (arch === 'arm64' ? 0x100000c : 0x1000007)) throw new Error('Invalid native Mach-O binary');
  } else if (bytes.length < 64 || bytes.subarray(0, 4).toString('hex') !== '7f454c46' || bytes[4] !== 2 || bytes[5] !== 1 || bytes.readUInt16LE(18) !== (arch === 'arm64' ? 183 : 62)) throw new Error('Invalid native ELF binary');
}

function unavailable(cause: unknown) {
  return Object.assign(new Error(cause instanceof Error ? cause.message : String(cause), { cause }),
    { code: 'ARC_NATIVE_UNAVAILABLE' });
}

function artifactRecord(artifactRoot: string, tuple: string): ArtifactRecord | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(artifactRoot, 'index.json'), 'utf8')).artifacts?.[tuple];
  } catch (cause) {
    throw new Error('Native artifact index unavailable: ' + (cause instanceof Error ? cause.message : String(cause)));
  }
}

function validHash(hash: unknown): hash is string {
  return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);
}

function verifyBinary(bytes: Buffer, hash: string, tuple: string) {
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('Native artifact hash mismatch');
  verifyHeader(bytes, tuple);
}

const binaryReadFlags = fs.constants.O_RDONLY | fs.constants.O_NONBLOCK;

export function openNoFollowSync(filename: string, flags: number, mode?: number,
  options?: C2Options & { io?: Pick<typeof fs, 'openSync'> }): number {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') {
    return (options?.io ?? fs).openSync(filename, flags | fs.constants.O_NOFOLLOW, mode);
  }
  splitHostPath(filename, platform);
  const native = options?.native ?? loadRuntimeNative() as C2Native;
  return native.openNoFollowFd(filename, flags & ~(fs.constants.O_NONBLOCK | fs.constants.O_DIRECTORY), mode ?? 0o666);
}

export async function openNoFollow(filename: string, flags: number, mode?: number,
  options?: C2Options): Promise<fs.promises.FileHandle | FdHandle> {
  if ((options?.platform ?? process.platform) === 'win32') {
    return new FdHandle(openNoFollowSync(filename, flags, mode, options));
  }
  return fs.promises.open(filename, flags | fs.constants.O_NOFOLLOW, mode);
}

export function openDirectoryNoFollowSync(directory: string, options?: DirectoryOptions): number {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') {
    return fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  }
  splitHostPath(directory, platform);
  const native = options?.native ?? loadRuntimeNative() as DirectoryNative;
  return native.openRoot(directory);
}

// Node's rename fails with EPERM while another process reads the target and can show it as missing;
// the native rename replaces it with POSIX semantics (J94). Both names must be in one directory.
function replaceInDirectory(temporary: string, target: string, platform: string, native?: ReplaceNative): void {
  const from = splitHostPath(temporary, platform);
  const to = splitHostPath(target, platform);
  const name = from.parts.pop();
  const newName = to.parts.pop();
  const directory = joinHostPath(from.root, from.parts, platform);
  if (!name || !newName || directory !== joinHostPath(to.root, to.parts, platform)) {
    throw Object.assign(new Error('A replacement must stay in one directory'), { code: 'EXDEV' });
  }
  const binding = native ?? loadRuntimeNative() as ReplaceNative;
  const fd = openDirectoryNoFollowSync(directory, { native: binding, platform });
  try { binding.rename(fd, name, fd, newName); } finally { fs.closeSync(fd); }
}

/** Replace a state file that other processes may be reading with a finished temporary file beside it. */
export function replaceFileSync(temporary: string, target: string, options?: ReplaceOptions): void {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') return fs.renameSync(temporary, target);
  replaceInDirectory(temporary, target, platform, options?.native);
}

export async function replaceFile(temporary: string, target: string, options?: ReplaceOptions): Promise<void> {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') return fs.promises.rename(temporary, target);
  replaceInDirectory(temporary, target, platform, options?.native);
}

/** Flush a directory entry change; Windows cannot fsync a read-only fd, so use the native handle flush. */
export async function syncDirectory(directory: string,
  options?: { native?: Pick<SyncNative, 'openRoot' | 'sync'>; platform?: string }): Promise<void> {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') {
    const handle = await fs.promises.open(directory, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
    return;
  }
  const native = options?.native ?? loadRuntimeNative() as SyncNative;
  const fd = openDirectoryNoFollowSync(directory, { native, platform });
  try { native.sync(fd); } finally { fs.closeSync(fd); }
}

export async function mkdirPrivate(directory: string, { recursive = false } = {},
  options?: { native?: DirectoryNative; platform?: string }): Promise<void> {
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') {
    await fs.promises.mkdir(directory, { recursive, mode: 0o700 });
    return;
  }

  const { root, parts } = splitHostPath(directory, platform);
  const native = options?.native ?? loadRuntimeNative() as DirectoryNative;
  const openOptions = { native, platform };
  if (parts.length === 0) {
    fs.closeSync(openDirectoryNoFollowSync(root, openOptions));
    if (!recursive) throw Object.assign(new Error(`Directory already exists: ${directory}`), { code: 'EEXIST' });
    return;
  }

  const parent = joinHostPath(root, parts.slice(0, -1), platform);
  let parentFd: number;
  try {
    parentFd = openDirectoryNoFollowSync(parent, openOptions);
  } catch (error) {
    if (!recursive || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await mkdirPrivate(parent, { recursive }, openOptions);
    parentFd = openDirectoryNoFollowSync(parent, openOptions);
  }
  try {
    native.mkdir(parentFd, parts[parts.length - 1], 0o700);
    return;
  } catch (error) {
    if (!recursive || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  } finally {
    fs.closeSync(parentFd);
  }
  fs.closeSync(openDirectoryNoFollowSync(directory, openOptions));
}

const readFd = promisify(fs.read);
const readFileFd = promisify(fs.readFile);
const writeFileFd = promisify(fs.writeFile);
const syncFd = promisify(fs.fsync);
const closeFd = promisify(fs.close);

export class FdHandle {
  #fd: number;
  #closing?: Promise<void>;

  constructor(fd: number) {
    this.#fd = fd;
  }

  get fd(): number {
    return this.#closing ? -1 : this.#fd;
  }

  read<T extends NodeJS.ArrayBufferView>(buffer: T, offset = 0, length = buffer.byteLength - offset,
    position: number | null = null) {
    return readFd(this.fd, buffer, offset, length, position);
  }

  readFile(options?: Parameters<typeof readFileFd>[1]) {
    return readFileFd(this.fd, options);
  }

  write(data: string, position?: number | null, encoding?: BufferEncoding): Promise<{ bytesWritten: number; buffer: string }>;
  write<T extends NodeJS.ArrayBufferView>(data: T, offset?: number, length?: number,
    position?: number | null): Promise<{ bytesWritten: number; buffer: T }>;
  write(data: string | NodeJS.ArrayBufferView, offsetOrPosition?: number | null,
    lengthOrEncoding?: number | BufferEncoding, position: number | null = null) {
    return new Promise((resolve, reject) => {
      const done = (error: NodeJS.ErrnoException | null, bytesWritten: number, buffer: typeof data) => {
        if (error) reject(error);
        else resolve({ bytesWritten, buffer });
      };
      if (typeof data === 'string') {
        fs.write(this.fd, data, offsetOrPosition ?? null, (lengthOrEncoding as BufferEncoding) ?? 'utf8', done);
      } else {
        const offset = offsetOrPosition ?? 0;
        const length = (lengthOrEncoding as number) ?? data.byteLength - offset;
        fs.write(this.fd, data, offset, length, position, done);
      }
    });
  }

  writeFile(data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) {
    return writeFileFd(this.fd, data, options);
  }

  stat(options: { bigint: true }): Promise<fs.BigIntStats>;
  stat(options?: { bigint?: false }): Promise<fs.Stats>;
  stat(options: { bigint?: boolean }): Promise<fs.Stats | fs.BigIntStats>;
  stat(options?: { bigint?: boolean }): Promise<fs.Stats | fs.BigIntStats> {
    return new Promise((resolve, reject) => {
      fs.fstat(this.fd, options, (error, stat) => {
        if (error) reject(error);
        else resolve(stat);
      });
    });
  }

  createReadStream(options?: Omit<fs.ReadStreamOptions, 'fd' | 'fs'>): fs.ReadStream {
    return fs.createReadStream('', {
      ...options,
      fd: this.fd,
      fs: {
        read: fs.read,
        close: (_fd: number, callback: (error: NodeJS.ErrnoException | null) => void) => {
          void this.close().then(() => callback(null), callback);
        },
      },
    });
  }

  sync() {
    return syncFd(this.fd);
  }

  close(): Promise<void> {
    return this.#closing ??= closeFd(this.#fd);
  }
}

export function fstatIdentity(fd: number,
  options?: { native?: Pick<C2Native, 'fstat'>; platform?: string }): FdIdentity | fs.BigIntStats {
  if ((options?.platform ?? process.platform) !== 'win32') return fs.fstatSync(fd, { bigint: true });
  const native = options?.native ?? loadRuntimeNative() as C2Native;
  return native.fstat(fd);
}

export function directoryIdentity(directory: string,
  options?: { native?: Pick<DirectoryNative, 'openRoot'> & Pick<C2Native, 'fstat'>; platform?: string }): { dev: bigint; ino: bigint } {
  const fd = openDirectoryNoFollowSync(directory, options);
  try {
    const { dev, ino } = fstatIdentity(fd, options);
    return { dev, ino };
  } finally {
    fs.closeSync(fd);
  }
}

function ownerNative(options?: C3Options): C3Native {
  return options?.native ?? loadRuntimeNative() as C3Native;
}

export function currentOwner(options?: C3Options & { real?: boolean }): number | string {
  if ((options?.platform ?? process.platform) === 'win32') {
    return ownerNative(options).currentUserSid();
  }
  return options?.real ? process.getuid!() : process.geteuid!();
}

export function isOwnedByCurrentUser(fd: number, options?: C3Options): boolean {
  if ((options?.platform ?? process.platform) === 'win32') {
    return ownerNative(options).ownerIsCurrentUser(fd);
  }
  return fs.fstatSync(fd).uid === currentOwner();
}

export function setPrivate(fd: number, mode?: number, options?: C3Options): void {
  if ((options?.platform ?? process.platform) === 'win32') {
    ownerNative(options).setPrivate(fd);
  } else {
    fs.fchmodSync(fd, mode ?? (fs.fstatSync(fd).isDirectory() ? 0o700 : 0o600));
  }
}

export function aclDigest(fd: number, options?: C3Options): string | null {
  if ((options?.platform ?? process.platform) !== 'win32') return null;
  return ownerNative(options).aclDigest(fd);
}

export function copySecurity(srcFd: number, dstFd: number, options?: C3Options): void {
  if ((options?.platform ?? process.platform) !== 'win32') {
    throw runtimeError('copySecurity requires Windows');
  }
  ownerNative(options).copySecurity(srcFd, dstFd);
}

declare const jobBrand: unique symbol;
type Job = { readonly [jobBrand]: true };
type ProcessEntry = { pid: number; ppid: number; startTime: string | null; ownerSid: string | null };
type C4Native = {
  processTable(): ProcessEntry[];
  jobOpen(name: string): Job;
  jobTerminate(job: Job): number;
  jobProcessIds(job: Job): number[];
};
type C4Options = { native?: C4Native; platform?: string };

export const JOB_NAME_CONFLICT_EXIT = 0xA4C0;
export const LAUNCHER_EXIT = { usage: 0xA4C1, spawn: 0xA4C2, job: 0xA4C3 } as const;

export function createJobName({ dispatchId }: { dispatchId?: string } = {}): string {
  return `Local\\arc-job-${dispatchId === undefined ? 'mcp' : dispatchId.slice(0, 8)}-${crypto.randomBytes(8).toString('hex')}`;
}

export function launcherInvocation({ launcher, jobName, noWindow = false, file, args = [] }: {
  launcher: string; jobName: string; noWindow?: boolean; file: string; args?: string[];
}): { file: string; args: string[] } {
  return { file: launcher, args: ['--job', jobName, ...(noWindow ? ['--no-window'] : []), '--', file, ...args] };
}

function jobNative(options?: C4Options): C4Native {
  if ((options?.platform ?? process.platform) !== 'win32') {
    throw runtimeError('Process and Job operations require Windows');
  }
  return options?.native ?? loadRuntimeNative() as C4Native;
}

export function processTable(options?: C4Options): ProcessEntry[] {
  return jobNative(options).processTable();
}

export function jobOpen(name: string, options?: C4Options): Job {
  return jobNative(options).jobOpen(name);
}

export function jobTerminate(job: Job, options?: C4Options): void {
  jobNative(options).jobTerminate(job);
}

export function jobProcessIds(job: Job, options?: C4Options): number[] {
  return jobNative(options).jobProcessIds(job);
}

function readBinary(descriptor: number, expectedInode?: bigint): Buffer {
  try {
    const stat = fs.fstatSync(descriptor, { bigint: true });
    if (!stat.isFile()) throw new Error('Native artifact is not a regular file');
    if (expectedInode !== undefined && stat.ino !== expectedInode) throw new Error('Native artifact identity mismatch');
    return fs.readFileSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

export function loadNativeFrom({ root, artifactDirectory, runtime = hostRuntime() }: NativeOptions): object {
  const tuple = supportedTuple(runtime);
  try {
    const artifactRoot = path.join(root, artifactDirectory);
    const record = artifactRecord(artifactRoot, tuple);
    if (!record || record.napi !== 8 || !validHash(record.sha256)) throw new Error('Invalid native artifact record');
    const binaryPath = path.join(artifactRoot, tuple, 'arc_safe_fs.node');
    let bytes: Buffer;
    if (runtime.platform === 'win32') {
      const stat = fs.lstatSync(binaryPath, { bigint: true });
      if (!stat.isFile()) throw new Error('Native artifact is not a regular file');
      bytes = readBinary(fs.openSync(binaryPath, 'r'), stat.ino);
    } else {
      bytes = readBinary(openNoFollowSync(binaryPath, binaryReadFlags, undefined, { platform: runtime.platform }));
    }
    verifyBinary(bytes, record.sha256, tuple);
    // Package code is trusted. Replacement between verification and require
    // is outside the target-directory race protection boundary.
    return createRequire(import.meta.url)(binaryPath);
  } catch (cause) {
    throw unavailable(cause);
  }
}

export function resolveNativeExecutableFrom(id: ExecutableId, { root, artifactDirectory, runtime = hostRuntime() }: NativeOptions): string {
  const tuple = supportedTuple(runtime);
  try {
    const artifactRoot = path.resolve(root, artifactDirectory);
    const record = artifactRecord(artifactRoot, tuple)?.executables?.[id];
    const expectedFile = runtime.platform === 'win32' && id === 'arc-launcher' ? 'arc-launcher.exe'
      : runtime.platform === 'linux' && id === 'arc-sandbox' ? 'arc-sandbox' : undefined;
    if (!expectedFile || record?.file !== expectedFile || !validHash(record.sha256)) throw new Error('Invalid native executable record');
    const filename = path.join(artifactRoot, tuple, record.file);
    const openOptions: C2Options = {
      platform: runtime.platform,
      get native() { return loadNativeFrom({ root, artifactDirectory, runtime }) as C2Native; },
    };
    verifyBinary(readBinary(openNoFollowSync(filename, binaryReadFlags, undefined, openOptions)), record.sha256, tuple);
    return filename;
  } catch (cause) {
    throw unavailable(cause);
  }
}

export function runtimeNativeRoot(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

export function runtimeNativeLocation(directory: string, exists = fs.existsSync): NativeOptions {
  const parent = path.dirname(directory);
  const root = path.dirname(parent);
  if (path.basename(directory) === 'runtime' && path.basename(parent) === 'lib' &&
      exists(path.join(root, 'package.json'))) {
    return { root, artifactDirectory: 'prebuilds' };
  }
  return { root: directory, artifactDirectory: 'native' };
}

let runtimeNative: object | undefined;

export function loadRuntimeNative(): object {
  return runtimeNative ??= loadNativeFrom(runtimeNativeLocation(runtimeNativeRoot()));
}

export function resolveRuntimeExecutable(id: ExecutableId): string {
  return resolveNativeExecutableFrom(id, runtimeNativeLocation(runtimeNativeRoot()));
}
