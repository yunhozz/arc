import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

type HostRuntime = { platform: string; arch: string; node?: string; release?: string; glibc?: string };
type NativeOptions = { root: string; artifactDirectory: string; runtime?: HostRuntime };
type ExecutableId = 'arc-launcher' | 'arc-sandbox';
type ArtifactRecord = { napi?: number; sha256?: string; executables?: Partial<Record<ExecutableId, {
  file: string;
  sha256: string;
}>> };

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

// T5 replaces the temporary executable open with the shared C2 operation.
function openNoFollowSync(filename: string) {
  return fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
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
      bytes = readBinary(openNoFollowSync(binaryPath));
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
    verifyBinary(readBinary(openNoFollowSync(filename)), record.sha256, tuple);
    return filename;
  } catch (cause) {
    throw unavailable(cause);
  }
}

export function runtimeNativeRoot(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

let runtimeNative: object | undefined;

export function loadRuntimeNative(): object {
  return runtimeNative ??= loadNativeFrom({ root: runtimeNativeRoot(), artifactDirectory: 'native' });
}

export function resolveRuntimeExecutable(id: ExecutableId): string {
  return resolveNativeExecutableFrom(id, { root: runtimeNativeRoot(), artifactDirectory: 'native' });
}
