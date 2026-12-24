import {isUtf8} from 'node:buffer';
import childProcess from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {closeSync, constants, fstatSync, readFileSync, realpathSync, statSync} from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {isOwnedByCurrentUser, openDirectoryNoFollowSync, resolveRuntimeExecutable} from './host-native.mjs';
import {splitHostPath} from './host-path.mjs';
import {CANCEL_GRACE_MS, PROBE_TIMEOUT_MS} from './role-dispatch-policy.mjs';
import type {ChildProcess} from 'node:child_process';
import type {AddressInfo, Socket} from 'node:net';
import type {Readable} from 'node:stream';

type HostService={kind?:string;browser?:string};
type HostIo={
  platform?:NodeJS.Platform;
  access?:(filename:string,mode?:number)=>Promise<void>;
  resolveGlobalPlaywright?:(options:{env?:NodeJS.ProcessEnv})=>ReturnType<typeof resolveGlobalPlaywright>;
  spawn?:typeof childProcess.spawn;
  sleep?:(ms:number)=>Promise<unknown>;
  kill?:(pid:number,signal:string|number)=>unknown;
  removeDir?:(dir:string)=>Promise<unknown>;
  resolveSandbox?:()=>string;
  runSandboxCheck?:(file:string)=>{status:number|null;stdout:string};
};
type SandboxProfileOptions={kind:string;browser?:string;userHome:string;dataDir:string;bundleDirs?:string[];readFiles?:string[]};

export const HOST_SERVICES: Readonly<Record<string,Readonly<HostService>>> = Object.freeze({
  'browser-cdp': Object.freeze({kind: 'cdp'}),
  'browser-playwright-chromium': Object.freeze({kind: 'playwright', browser: 'chromium'}),
  'browser-playwright-firefox': Object.freeze({kind: 'playwright', browser: 'firefox'}),
  'browser-playwright-webkit': Object.freeze({kind: 'playwright', browser: 'webkit'}),
});
export const PREFLIGHT_PROBLEMS = Object.freeze([
  'playwright_missing', 'playwright_version_mismatch', 'sandbox_exec_missing',
  'user_home_unverified', 'browser_missing', 'service_unmeasured', 'isolation_unavailable', 'scratch_unverified',
  'landlock_unavailable', 'seccomp_unavailable',
]);
export const WINDOWS_CDP_UNAVAILABLE_MESSAGE = 'Chrome connection is not available on Windows yet: no isolation equivalent to macOS was verified (home-read blocking).';
export const CHROME_EXECUTABLE = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
export const LINUX_CHROME_CANDIDATES = Object.freeze(['/opt/google/chrome/chrome', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome']);
export const LINUX_CHROME_DIR = '/opt/google/chrome';
export const LINUX_CDP_START_TIMEOUT_MS = 30000;
export const PLAYWRIGHT_MEASURED_VERSION = '1.65.2';
export const PLAYWRIGHT_BROWSERS_DIR = 'Library/Caches/ms-playwright';
export const PLAYWRIGHT_CHROMIUM_BUNDLES = Object.freeze(['chromium_headless_shell-1255']);
export const PLAYWRIGHT_CHROMIUM_EXECUTABLE = 'chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const MAX_TIMER_DELAY_MS = 2147483647;
export const PLAYWRIGHT_LAUNCHER_SOURCE = `import {createRequire} from "node:module";
import path from "node:path";
const [root, name, browser, dir, lifetime = "0"] = process.argv.slice(2);
if (browser !== "chromium") process.exit(2);
const maxLifetimeMs = Number(lifetime);
if (!/^\\d{1,10}$/.test(lifetime) || maxLifetimeMs > ${MAX_TIMER_DELAY_MS}) process.exit(2);
const load = createRequire(path.join(root, name, "package.json"));
const playwright = load(name);
const server = await playwright.chromium.launchServer({
  host: "127.0.0.1", port: 0, headless: true, chromiumSandbox: false,
  proxy: {server: "127.0.0.1:9", bypass: "127.0.0.1,localhost"},
});
const version = load(path.join(root, name, "package.json")).version;
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  try { await server.close(); } finally { process.exit(0); }
};
process.on("SIGTERM", close);
process.on("SIGINT", close);
if (maxLifetimeMs > 0) setTimeout(close, maxLifetimeMs);
process.stdout.on("error", () => {});
process.stdout.write(JSON.stringify({wsEndpoint: server.wsEndpoint(), version}) + "\\n");
`;

type TempNative=NonNullable<Parameters<typeof isOwnedByCurrentUser>[1]>['native']&NonNullable<Parameters<typeof openDirectoryNoFollowSync>[1]>['native'];
export type TempOptions={tmpdir?:()=>string;realpath?:(p:string)=>string;owned?:(dir:string)=>boolean;isDirectory?:(dir:string)=>boolean;native?:TempNative};


// win32 Temp must be a C11 drive path, a directory and owned by the current user; linux Temp an absolute directory (spec 9.7).
export function arcTempRoot(platform:NodeJS.Platform = process.platform, {tmpdir = os.tmpdir, realpath = realpathSync.native, owned, isDirectory = (dir:string) => statSync(dir).isDirectory(), native}:TempOptions = {}):string {
  if (platform !== 'win32' && platform !== 'linux') return '/private/tmp';
  const defaultOwned = (dir:string) => {
    const fd = openDirectoryNoFollowSync(dir, {platform, native});
    try { return fstatSync(fd).isDirectory() && isOwnedByCurrentUser(fd, {platform, native}); } finally { closeSync(fd); }
  };
  try {
    const root = realpath(tmpdir());
    if (platform === 'linux') {
      if (!path.posix.isAbsolute(root) || !isDirectory(root)) throw Error('Temp directory is not an absolute directory');
      return root;
    }
    splitHostPath(root, 'win32');
    if (!(owned ?? defaultOwned)(root)) throw Error('Temp directory is not owned by the current user');
    return root;
  } catch (cause) {
    throw Object.assign(Error('Temp directory could not be verified', {cause}), {reasonCode: 'scratch_unverified'});
  }
}

export function hostDirFor(dispatchId:string, {platform = process.platform, uid, temp}:{platform?:NodeJS.Platform;uid?:number;temp?:TempOptions} = {}) {
  const id8 = dispatchId.replaceAll('-', '').slice(0, 8);
  if (platform !== 'linux') return `/private/tmp/arc-host-${id8}`;
  return path.posix.join(arcTempRoot('linux', temp), `arc-host-${uid ?? process.geteuid!()}-${id8}`);
}

export function resolveGlobalPlaywright({run = childProcess.spawnSync, env = process.env, platform = process.platform, temp}:{run?:typeof childProcess.spawnSync;env?:NodeJS.ProcessEnv;platform?:NodeJS.Platform;temp?:TempOptions} = {}) {
  let cwd;
  try { cwd = arcTempRoot(platform, temp); }
  catch (error) {
    // An unverified linux temp root only makes Playwright unavailable; win32 keeps reporting scratch_unverified.
    if (platform !== 'linux') throw error;
    return null;
  }
  const probe = run('npm', ['root', '-g'], {cwd, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS, env});
  const root = probe.stdout?.trim();
  if (probe.status !== 0 || !root || !path.isAbsolute(root)) return null;
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const {version} = JSON.parse(readFileSync(path.join(root, name, 'package.json'), 'utf8'));
      if (typeof version === 'string' && version.length > 0) return {root, name, version};
      return null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    }
  }
  return null;
}

export function playwrightVersionMatches(version:unknown) {
  const measured = PLAYWRIGHT_MEASURED_VERSION.split('.').slice(0, 2).join('.');
  const match = typeof version === 'string' && /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return Boolean(match && `${match[1]}.${match[2]}` === measured);
}

// The first executable Chrome whose real path is inside its install directory; this excludes Chromium and snap.
export async function resolveLinuxChrome(io:{realpath?:(p:string)=>Promise<string>;access?:HostIo['access']} = {}) {
  const realpath = io.realpath ?? fsp.realpath, access = io.access ?? fsp.access;
  for (const candidate of LINUX_CHROME_CANDIDATES) {
    try {
      const resolved = await realpath(candidate);
      if (!isInside(resolved, LINUX_CHROME_DIR)) continue;
      await access(resolved, constants.X_OK);
      return resolved;
    } catch { /* The next candidate. */ }
  }
  return null;
}

export function linuxCdpArgs(dataDir:string) {
  return ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dataDir}`, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--no-sandbox', '--use-gl=swiftshader', 'about:blank'];
}

const resolveArcSandbox = () => resolveRuntimeExecutable('arc-sandbox');

async function linuxCdpProblem(io:HostIo) {
  if (!await resolveLinuxChrome({access: io.access})) return 'browser_missing';
  let status:number|null;
  try {
    const file = (io.resolveSandbox ?? resolveArcSandbox)();
    ({status} = (io.runSandboxCheck ?? (filename => childProcess.spawnSync(filename, ['--check'],
      {timeout: PROBE_TIMEOUT_MS, encoding: 'utf8', shell: false})))(file));
  } catch { return 'isolation_unavailable'; }
  if (status === 65) return 'landlock_unavailable';
  if (status === 66) return 'seccomp_unavailable';
  if (status !== 0) return 'isolation_unavailable';
  try { arcTempRoot('linux'); }
  catch { return 'scratch_unverified'; }
  return null;
}

async function hostServiceProblem(service:HostService|undefined, userHome:unknown, env:NodeJS.ProcessEnv|undefined, io:HostIo) {
  const access = io.access ?? fsp.access;
  async function executable(filename:string) {
    try {
      await access(filename, constants.X_OK);
      return true;
    } catch { return false; }
  }

  // D13: the host services depend on macOS Chrome.app and sandbox-exec; hold them explicitly on win32.
  const platform = io.platform ?? process.platform, windows = platform === 'win32';
  if (service?.kind === 'cdp') {
    if (windows) return 'isolation_unavailable';
    if (platform === 'linux') return linuxCdpProblem(io);
    if (!await executable(CHROME_EXECUTABLE)) return 'browser_missing';
    if (!await executable(SANDBOX_EXEC)) return 'sandbox_exec_missing';
    return null;
  }
  if (service?.kind !== 'playwright' || service.browser !== 'chromium') return 'service_unmeasured';
  if (windows) return 'sandbox_exec_missing';

  let playwright;
  try { playwright = (io.resolveGlobalPlaywright ?? resolveGlobalPlaywright)({env}); }
  catch { return 'playwright_missing'; }
  if (!playwright) return 'playwright_missing';
  if (!playwrightVersionMatches(playwright.version)) return 'playwright_version_mismatch';
  if (!await executable(SANDBOX_EXEC)) return 'sandbox_exec_missing';
  if (typeof userHome !== 'string' || !path.isAbsolute(userHome)) return 'user_home_unverified';
  const browser = path.join(userHome, PLAYWRIGHT_BROWSERS_DIR, PLAYWRIGHT_CHROMIUM_EXECUTABLE);
  if (!await executable(browser)) return 'browser_missing';
  return null;
}

export async function hostServicePreflight({services, userHome, env, io = {}}:{services:string[];userHome?:unknown;env?:NodeJS.ProcessEnv;io?:HostIo}) {
  const unavailable:{mechanism:string;problem:string;message?:string}[] = [];
  for (const id of services) {
    const problem = await hostServiceProblem(HOST_SERVICES[id], userHome, env, io);
    if (problem === null) continue;
    // The win32 cdp hold carries its guidance text; linux reports the same problem without it.
    const guided = problem === 'isolation_unavailable' && (io.platform ?? process.platform) === 'win32';
    unavailable.push({mechanism: `service.${id}`, problem, ...(guided ? {message: WINDOWS_CDP_UNAVAILABLE_MESSAGE} : {})});
  }
  return unavailable.length ? {reason: 'permission_scope_unverified', unavailable} : null;
}

function profilePath(filename:string) {
  const unsafe = /["\\\n\r]/;
  if (unsafe.test(filename)) throw Error('invalid sandbox profile path');
  const resolved = realpathSync(filename);
  if (unsafe.test(resolved)) throw Error('invalid sandbox profile path');
  return resolved;
}

function isInside(directory:string, parent:string) {
  return directory !== parent && directory.startsWith(path.join(parent, path.sep));
}

export function renderSandboxProfile({kind, browser, userHome, dataDir, bundleDirs, readFiles = []}:SandboxProfileOptions) {
  let readRules:string[];
  if (kind === 'playwright') {
    if (browser !== 'chromium') throw Error('playwright sandbox profile unmeasured (MI-B)');
    if (!bundleDirs?.length) throw Error('playwright sandbox profile requires bundle directories');
    const home = profilePath(userHome);
    const bundles = bundleDirs.map(profilePath);
    const files = readFiles.map(profilePath);
    const ancestors = new Set<string>();
    // Module resolution needs to lstat ancestors without reading their contents.
    for (const allowedPath of [...bundles, ...files]) {
      if (allowedPath === path.dirname(allowedPath)) continue;
      for (let ancestor = path.dirname(allowedPath); ancestor === home || isInside(ancestor, home); ancestor = path.dirname(ancestor)) {
        ancestors.add(profilePath(ancestor));
        if (ancestor === home) break;
      }
    }
    readRules = [
      ...bundles.map((dir:string) => `(allow file-read* (subpath "${dir}"))`),
      ...files.map(file => `(allow file-read* (literal "${file}"))`),
      ...[...ancestors].sort().map((dir:string) => `(allow file-read-metadata (literal "${dir}"))`),
    ];
  } else if (kind === 'cdp') {
    readRules = ['(deny process-exec (regex #"GoogleUpdater"))'];
  } else {
    throw Error('unknown host service kind');
  }
  return [
    '(version 1)',
    '(allow default)',
    `(deny file-read* file-write* (subpath "${profilePath(userHome)}"))`,
    ...readRules,
    `(allow file-read* file-write* (subpath "${profilePath(dataDir)}"))`,
    '(deny network-outbound)',
    '(allow network-outbound (remote ip "localhost:*"))',
    '',
  ].join('\n');
}

const startFailed = () => Object.assign(Error('Host service failed to start'), {reasonCode: 'execution_failed'});

async function waitForCdpPort(dataDir:string, timeoutMs:number, exited:()=>boolean, wait:(ms:number)=>Promise<unknown>) {
  const deadline = performance.now() + timeoutMs;
  while (!exited() && performance.now() < deadline) {
    const bytes = await fsp.readFile(path.join(dataDir, 'DevToolsActivePort'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    const first = bytes.split('\n', 1)[0].trim();
    const port = Number(first);
    if (!exited() && /^\d+$/.test(first) && port > 0 && port <= 65535) return port;
    const remaining = deadline - performance.now();
    if (remaining > 0 && !exited()) await wait(Math.min(25, remaining));
  }
  throw startFailed();
}

function waitForPlaywrightEndpoint(child:ChildProcess, timeoutMs:number) {
  const {stdout} = child as ChildProcess&{stdout:Readable};
  return new Promise<{wsEndpoint:string;version:string}>((resolve, reject) => {
    let buffer = '';
    const cleanup = () => {
      clearTimeout(timer);
      child.off('exit', fail);
      child.off('error', fail);
      stdout.off('end', fail);
      stdout.off('data', read);
      stdout.off('error', fail);
    };
    const fail = () => {
      cleanup();
      reject(startFailed());
    };
    const read = (chunk:string) => {
      const newline = chunk.indexOf('\n');
      if (newline === -1) {
        buffer += chunk;
        return;
      }
      try {
        const {wsEndpoint, version} = JSON.parse(buffer + chunk.slice(0, newline));
        if (typeof wsEndpoint !== 'string' || !/^ws:\/\/127\.0\.0\.1:\d{1,5}\/\S+$/.test(wsEndpoint) ||
            typeof version !== 'string' || version.length === 0) throw startFailed();
        cleanup();
        resolve({wsEndpoint, version});
      } catch {
        fail();
      }
    };
    const timer = setTimeout(fail, timeoutMs);
    child.once('exit', fail);
    child.once('error', fail);
    stdout.once('end', fail);
    stdout.once('error', fail);
    stdout.setEncoding('utf8').on('data', read);
  });
}

export const CDP_RELAY_MAX_MESSAGE_BYTES = 134217728;
const CDP_RELAY_CLOSE_GRACE_MS = 1000;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function webSocketFrame(opcode:number, payload:Buffer) {
  const {length} = payload, extended = length < 126 ? 0 : length < 65536 ? 2 : 8;
  const header = Buffer.alloc(2 + extended);
  header[0] = 0x80 | opcode;
  header[1] = extended === 0 ? length : extended === 2 ? 126 : 127;
  if (extended === 2) header.writeUInt16BE(length, 2);
  if (extended === 8) header.writeBigUInt64BE(BigInt(length), 2);
  return Buffer.concat([header, payload]);
}

// Ends a socket without waiting forever for a peer that never reads or never closes its side.
function endSocket(socket:Socket, data:Buffer|string) {
  if (socket.destroyed) return;
  const timer = setTimeout(() => socket.destroy(), CDP_RELAY_CLOSE_GRACE_MS);
  socket.once('close', () => clearTimeout(timer));
  socket.end(data);
}

// Reads client-to-server frames (RFC 6455 section 5): masked, no extensions, text messages only.
function webSocketReader(live:()=>boolean, on:(opcode:number, payload:Buffer)=>void, fail:(code:number)=>void) {
  const header = Buffer.alloc(14);
  let have = 0, frame:{fin:boolean;opcode:number;mask:Buffer;length:number}|undefined;
  let pieces:Buffer[] = [], got = 0, message:Buffer[] = [], messageBytes = 0, fragmented = false;
  return (chunk:Buffer) => {
    for (let at = 0; live();) {
      if (!frame) {
        const short = header[1] & 127;
        const need = have < 2 ? 2 : short === 126 ? 8 : short === 127 ? 14 : 6;
        const copied = chunk.copy(header, have, at, at + need - have);
        have += copied;
        at += copied;
        if (have < need) return;
        const fin = header[0] >= 128, opcode = header[0] & 15, length = header[1] & 127;
        if (need === 2) {
          // Judge the first two bytes before waiting for the rest of the header.
          if (header[0] & 0x70 || !(header[1] & 128) || ![0, 1, 2, 8, 9, 10].includes(opcode) ||
              (opcode >= 8 ? !fin || length > 125 : (opcode === 0) !== fragmented)) return fail(1002);
          if (opcode === 2) return fail(1003);
          continue;
        }
        // The declared length is judged before any payload is buffered.
        const declared = need === 14 ? header.readBigUInt64BE(2) : BigInt(need === 8 ? header.readUInt16BE(2) : length);
        if (declared + BigInt(opcode < 8 ? messageBytes : 0) > BigInt(CDP_RELAY_MAX_MESSAGE_BYTES)) return fail(1009);
        frame = {fin, opcode, mask: Buffer.from(header.subarray(need - 4, need)), length: Number(declared)};
        have = 0;
        header[1] = 0;
      }
      const part = chunk.subarray(at, at + frame.length - got);
      if (part.length) pieces.push(part);
      got += part.length;
      at += part.length;
      if (got < frame.length) return;
      const {fin, opcode, mask} = frame;
      const payload = Buffer.concat(pieces, got);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      frame = undefined;
      pieces = [];
      got = 0;
      if (opcode >= 8) {
        on(opcode, payload);
        continue;
      }
      if (payload.length) message.push(payload);
      messageBytes += payload.length;
      fragmented = !fin;
      if (!fin) continue;
      const complete = message.length === 1 ? message[0] : Buffer.concat(message, messageBytes);
      message = [];
      messageBytes = 0;
      on(1, complete);
    }
  };
}

// Host-side bridge between one loopback WebSocket client and Chrome's CDP pipe (spec 9.4, J68).
// Each connection gets its own browser session, so no CDP state outlives it (J86). The client never sees that session.
// Tokens and message contents are never logged.
export async function startCdpRelay({toBrowser, fromBrowser, timeoutMs}:{toBrowser:NodeJS.WritableStream;fromBrowser:NodeJS.ReadableStream;timeoutMs:number}):Promise<{port:number;url:string;close():Promise<void>;closed:Promise<void>}> {
  const browserPath = `/devtools/browser/${randomBytes(16).toString('hex')}`;
  // queue holds client messages until the connection has its session. children are the sessions announced under it.
  type Connection = {socket:Socket;ids:Map<number,number>;session?:string;children:Set<unknown>;queue:Buffer[]};
  let active:Connection|undefined;
  const attaching = new Map<number,Connection>();
  let nextId = 0, port = 0, versionBody = '', draining = false, closing = false;
  let onVersion:((result?:Record<string,string>)=>void)|undefined;
  let resolveClosed!:()=>void;
  const closed = new Promise<void>(resolve => { resolveClosed = resolve; });
  // requireHostHeader and maxHeadersCount: every request, with all of its headers, reaches the Host and Origin checks.
  const server = http.createServer({requireHostHeader: false});
  server.maxHeadersCount = 0;

  const request = (method:string, params?:object) => {
    const id = ++nextId;
    toBrowser.write(JSON.stringify({id, method, params}) + '\0');
    return id;
  };
  // Called when a connection stops being the active one, or when its session arrives after that.
  const detach = (sessionId:string|undefined) => {
    if (sessionId && !closing) request('Target.detachFromTarget', {sessionId});
  };
  const drop = (status:number|Buffer) => {
    const current = active;
    if (!current) return;
    active = undefined;
    detach(current.session);
    // Keep reading both sides so the close handshake and later browser output are consumed.
    fromBrowser.resume();
    current.socket.resume();
    endSocket(current.socket, webSocketFrame(8, typeof status === 'number' ? Buffer.from([status >> 8, status & 255]) : status));
  };
  const shutdown = (code:number) => {
    if (closing) return closed;
    closing = true;
    onVersion?.();
    server.close(() => resolveClosed());
    drop(code);
    server.closeAllConnections();
    return closed;
  };

  const send = (payload:Buffer) => {
    if (active && !active.socket.write(webSocketFrame(1, payload))) fromBrowser.pause();
  };
  const attached = (connection:Connection, sessionId:unknown) => {
    const session = typeof sessionId === 'string' && sessionId ? sessionId : undefined;
    if (active !== connection) return detach(session);
    if (!session) return drop(1011);
    connection.session = session;
    for (const payload of connection.queue.splice(0)) {
      if (active !== connection) return;
      fromClient(connection, payload);
    }
    if (!draining) connection.socket.resume();
  };
  const fromPipe = (bytes:Buffer) => {
    try {
      const message = JSON.parse(bytes.toString());
      if (!message || typeof message !== 'object') return;
      if (message.id === 1) return onVersion?.(message.result);
      const waiting = attaching.get(message.id);
      if (waiting) {
        attaching.delete(message.id);
        return attached(waiting, message.result?.sessionId);
      }
      // Nothing reaches a client before its session: it would belong to an earlier connection.
      const session = active?.session;
      if (!session) return;
      if (message.id === undefined) {
        // Root session announcements of attach and detach are about the relay's own sessions.
        if (message.sessionId === undefined && message.method === 'Target.attachedToTarget') return;
        if (message.sessionId === undefined && message.method === 'Target.detachedFromTarget') {
          if (message.params?.sessionId !== session) return;
          active!.session = undefined;
          return drop(1011);
        }
        // A session event is forwarded only if this connection knows the session; an earlier connection's may arrive late.
        if (message.sessionId !== undefined) {
          const {children} = active!;
          if (message.sessionId !== session && !children.has(message.sessionId)) return;
          if (message.method === 'Target.attachedToTarget') children.add(message.params?.sessionId);
          if (message.method === 'Target.detachedFromTarget') children.delete(message.params?.sessionId);
        }
        if (message.sessionId !== session) return send(bytes);
      } else {
        const clientId = active!.ids.get(message.id);
        if (clientId === undefined) return;
        active!.ids.delete(message.id);
        message.id = clientId;
      }
      if (message.sessionId === session) delete message.sessionId;
      send(Buffer.from(JSON.stringify(message)));
    } catch { /* Unreadable browser output is not forwarded. */ }
  };
  let parts:Buffer[] = [], size = 0;
  fromBrowser.on('data', (chunk:Buffer) => {
    for (let at = 0; !closing && at < chunk.length;) {
      const end = chunk.indexOf(0, at), stop = end === -1 ? chunk.length : end;
      const before = size;
      size += stop - at;
      // An oversized message is discarded up to its delimiter and costs the current client its connection.
      if (size <= CDP_RELAY_MAX_MESSAGE_BYTES) parts.push(chunk.subarray(at, stop));
      else if (before <= CDP_RELAY_MAX_MESSAGE_BYTES) {
        parts = [];
        drop(1009);
      }
      if (end === -1) return;
      if (size <= CDP_RELAY_MAX_MESSAGE_BYTES) fromPipe(Buffer.concat(parts, size));
      parts = [];
      size = 0;
      at = end + 1;
    }
  });
  const browserGone = () => { void shutdown(1011); };
  for (const event of ['end', 'close', 'error']) fromBrowser.on(event, browserGone);
  for (const event of ['close', 'error']) toBrowser.on(event, browserGone);

  const fromClient = (connection:Connection, payload:Buffer) => {
    if (!connection.session) return void connection.queue.push(payload);
    if (!isUtf8(payload)) return drop(1007);
    let text:string;
    try {
      const message = JSON.parse(payload.toString());
      if (!Number.isSafeInteger(message?.id)) return drop(1008);
      connection.ids.set(++nextId, message.id);
      message.id = nextId;
      // An empty sessionId would address Chrome's root session.
      message.sessionId ||= connection.session;
      text = JSON.stringify(message);
    } catch { return drop(1007); }
    if (!toBrowser.write(text + '\0')) {
      connection.socket.pause();
      if (!draining) {
        draining = true;
        toBrowser.once('drain', () => {
          draining = false;
          if (active?.session) active.socket.resume();
        });
      }
    }
  };
  const connect = (socket:Socket, head:Buffer) => {
    const connection:Connection = {socket, ids: new Map<number,number>(), children: new Set(), queue: []};
    active = connection;
    const live = () => active === connection;
    const read = webSocketReader(live, (opcode, payload) => {
      if (opcode === 1) return fromClient(connection, payload);
      if (opcode === 9 && !socket.write(webSocketFrame(10, payload))) socket.pause();
      if (opcode !== 8) return;
      if (!payload.length) return drop(payload);
      const code = payload.length > 1 ? payload.readUInt16BE(0) : 0;
      if (!(code >= 1000 && code <= 1003 || code >= 1007 && code <= 1014 || code >= 3000 && code <= 4999)) return drop(1002);
      drop(isUtf8(payload.subarray(2)) ? payload.subarray(0, 2) : 1007);
    }, drop);
    const gone = () => {
      if (live()) {
        active = undefined;
        detach(connection.session);
        fromBrowser.resume();
      }
      socket.destroy();
    };
    socket.on('data', read);
    socket.on('drain', () => {
      if (!live()) return;
      fromBrowser.resume();
      if (connection.session) socket.resume();
    });
    // A dropped connection has already sent its own end; let endSocket finish flushing it.
    socket.on('end', () => { if (live()) gone(); });
    socket.on('close', gone);
    // Read nothing more until the session exists, so the queue stays bounded.
    socket.pause();
    attaching.set(nextId + 1, connection);
    request('Target.attachToBrowserTarget');
    if (head.length) read(head);
  };

  // Host, Origin, method and path, then the single-connection rule; 0 means the request may proceed.
  const refusal = (request:http.IncomingMessage, paths:string[]) => {
    const values = (name:string) => request.rawHeaders.filter((_, i) => i % 2 === 1 && request.rawHeaders[i - 1].toLowerCase() === name);
    const hosts = values('host');
    if (hosts.length !== 1 || (hosts[0] !== `127.0.0.1:${port}` && hosts[0] !== `localhost:${port}`)) return 403;
    if (values('origin').length) return 403;
    if (request.method !== 'GET' || !paths.includes(request.url!)) return 404;
    return request.url === browserPath && active ? 409 : 0;
  };
  server.on('connection', socket => socket.on('error', () => {}));
  server.on('request', (request, response) => {
    // A plain request on the browser path is an invalid handshake.
    const status = refusal(request, ['/json/version', browserPath]) || (request.url === browserPath ? 400 : 200);
    response.writeHead(status, status === 200 ? {'Content-Type': 'application/json; charset=UTF-8'} : {'Content-Length': 0});
    response.end(status === 200 ? versionBody : undefined);
  });
  server.on('upgrade', (request, socket:Socket, head:Buffer) => {
    const key = request.headers['sec-websocket-key'] ?? '';
    const status = refusal(request, [browserPath]) || (request.httpVersion === '1.1' &&
      request.headers.upgrade?.toLowerCase() === 'websocket' && request.headers['sec-websocket-version'] === '13' &&
      /^[A-Za-z0-9+/]{22}==$/.test(key) ? 101 : 400);
    if (status !== 101) {
      socket.resume();
      return endSocket(socket, `HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }
    const accept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    connect(socket, head);
  });

  let timer:NodeJS.Timeout|undefined;
  try {
    const version = await new Promise<Record<string,string>>((resolve, reject) => {
      timer = setTimeout(() => reject(startFailed()), timeoutMs);
      onVersion = result => result ? resolve(result) : reject(startFailed());
      nextId = 1;
      toBrowser.write(JSON.stringify({id: nextId, method: 'Browser.getVersion'}) + '\0');
    });
    onVersion = undefined;
    if (closing) throw startFailed();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    // The pipe may have ended while the server was still starting to listen.
    if (closing) {
      server.close();
      throw startFailed();
    }
    port = (server.address() as AddressInfo).port;
    versionBody = JSON.stringify({
      Browser: version.product, 'Protocol-Version': version.protocolVersion, 'User-Agent': version.userAgent,
      'V8-Version': version.jsVersion, 'WebKit-Version': version.revision,
      webSocketDebuggerUrl: `ws://127.0.0.1:${port}${browserPath}`,
    });
  } catch {
    void shutdown(1011);
    throw startFailed();
  } finally {
    clearTimeout(timer);
  }
  return {port, url: `http://127.0.0.1:${port}`, close: () => shutdown(1001), closed};
}

export async function startHostService({id, dispatchId, userHome, env = process.env, timeoutMs = PROBE_TIMEOUT_MS, onSpawn, persist = null, io = {}}:{id:string;dispatchId:string;userHome:string;env?:NodeJS.ProcessEnv;timeoutMs?:number;onSpawn?:(pid:number)=>void;persist?:{maxLifetimeMs?:number}|null;io?:HostIo}) {
  const {kind, browser} = HOST_SERVICES[id] ?? {};
  // Chromium is the only Playwright engine with a measured isolation profile.
  if (kind !== 'cdp' && !(kind === 'playwright' && browser === 'chromium')) throw startFailed();
  const maxLifetimeMs = persist?.maxLifetimeMs as number;
  if (persist !== null && (kind !== 'playwright' || !Number.isSafeInteger(maxLifetimeMs) ||
      maxLifetimeMs <= 0 || maxLifetimeMs > MAX_TIMER_DELAY_MS)) throw startFailed();
  const platform = io.platform ?? process.platform;
  const linuxCdp = kind === 'cdp' && platform === 'linux';
  const hostDir = hostDirFor(dispatchId, {platform});
  const dir = path.join(hostDir, id);
  const spawn = io.spawn ?? childProcess.spawn;
  const wait = io.sleep ?? sleep, kill = io.kill ?? process.kill;
  let child!:ChildProcess, created = false, exited = false, cleanup:Promise<string>|undefined;
  let relay:Awaited<ReturnType<typeof startCdpRelay>>|undefined;
  // Destroying the linux CDP pipes closes the relay even while it has them paused and cannot see their end.
  const closePipes = () => {
    for (const pipe of [child?.stdio?.[3], child?.stdio?.[4]]) (pipe as Readable|null|undefined)?.destroy();
  };
  const stop = () => cleanup ??= (async () => {
    let warning = false;
    if (relay) {
      try { await relay.close(); } catch { warning = true; }
    }
    const signalGroup = (signal:string|number) => {
      try { kill(-child.pid!, signal); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') warning = true; }
    };
    let groupExists = Boolean(child?.pid);
    if (groupExists && exited) {
      try { kill(-child.pid!, 0); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') groupExists = false;
        else warning = true;
      }
    }
    if (groupExists) {
      signalGroup('SIGTERM');
      try { await wait(CANCEL_GRACE_MS); } catch { warning = true; }
      signalGroup('SIGKILL');
    }
    if (linuxCdp) closePipes();
    // The supervisor removes the complete hostDir after collecting evidence.
    if (created && io.removeDir) {
      try { await io.removeDir(dir); } catch { warning = true; }
    }
    return warning ? 'warning' : 'ok';
  })();
  try {
    // The supervisor reserves the host directory for the dispatch before starting any service.
    await fsp.mkdir(dir, {mode: 0o700});
    created = true;
    const options:childProcess.SpawnOptions = {cwd: hostDir, detached: true, stdio: 'ignore', shell: false, env};
    const fileOptions = {flag: 'wx', mode: 0o600};
    let dataDir:string|undefined, client:{packageJson:string;name:string}|undefined;
    if (kind === 'playwright') {
      const playwright = (io.resolveGlobalPlaywright ?? resolveGlobalPlaywright)({env});
      if (!playwright) throw startFailed();
      const {root, name} = playwright;
      client = {packageJson: path.join(root, name, 'package.json'), name};
      const launcher = path.join(dir, 'launch.mjs'), profile = path.join(dir, 'chromium.sb');
      const bundleDirs = PLAYWRIGHT_CHROMIUM_BUNDLES.map(bundle => path.join(userHome, PLAYWRIGHT_BROWSERS_DIR, bundle));
      bundleDirs.push(path.join(root, name));
      const execPath = realpathSync(process.execPath);
      const readFiles = isInside(execPath, profilePath(userHome)) ? [execPath] : [];
      const launcherEnv = {...env};
      delete launcherEnv.PLAYWRIGHT_BROWSERS_PATH;
      await fsp.writeFile(launcher, PLAYWRIGHT_LAUNCHER_SOURCE, fileOptions);
      await fsp.writeFile(profile, renderSandboxProfile({kind, browser, userHome, dataDir: dir, bundleDirs, readFiles}), fileOptions);
      const args = ['-f', profile, execPath, launcher, root, name, browser!, dir];
      if (persist !== null) args.push(String(maxLifetimeMs));
      child = spawn(SANDBOX_EXEC, args, {...options, stdio: ['ignore', 'pipe', 'ignore'], env: launcherEnv});
    } else if (linuxCdp) {
      dataDir = path.join(dir, 'udd');
      await fsp.mkdir(dataDir, {mode: 0o700});
      const chrome = await resolveLinuxChrome({access: io.access});
      if (!chrome) throw startFailed();
      child = spawn((io.resolveSandbox ?? resolveArcSandbox)(),
        ['--exec-root', LINUX_CHROME_DIR, '--data-dir', dataDir, '--', chrome, ...linuxCdpArgs(dataDir)],
        {...options, cwd: dataDir, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
          env: {...env, TMPDIR: dataDir, XDG_CONFIG_HOME: dataDir, XDG_CACHE_HOME: dataDir}});
    } else {
      dataDir = path.join(dir, 'udd');
      const profile = path.join(dir, 'chrome.sb');
      await fsp.mkdir(dataDir, {mode: 0o700});
      await fsp.writeFile(profile, renderSandboxProfile({kind, userHome, dataDir}), fileOptions);
      child = spawn(SANDBOX_EXEC, [
        '-f', profile, CHROME_EXECUTABLE,
        '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
        `--user-data-dir=${dataDir}`, '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', '--use-mock-keychain', '--no-sandbox', '--disable-gpu',
        '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost', 'about:blank',
      ], options);
    }
    const markExited = () => { exited = true; };
    child.once('error', markExited);
    child.once('exit', markExited);
    if (linuxCdp) {
      child.once('error', closePipes);
      child.once('exit', closePipes);
    }
    if (child.pid) onSpawn?.(child.pid);
    if (kind === 'playwright') {
      const endpoint = await waitForPlaywrightEndpoint(child, timeoutMs);
      if (persist !== null) {
        child.stdout!.destroy();
        child.off('exit', markExited);
        child.off('error', markExited);
        child.unref();
      }
      return {id, started: true, endpoint, client, stop};
    }
    if (linuxCdp) {
      // The first isolated start on a fresh machine has taken 18 seconds.
      relay = await startCdpRelay({toBrowser: child.stdio[3] as NodeJS.WritableStream, fromBrowser: child.stdio[4] as NodeJS.ReadableStream,
        timeoutMs: Math.max(timeoutMs, LINUX_CDP_START_TIMEOUT_MS)});
      return {id, started: true, endpoint: {port: relay.port, url: relay.url}, stop};
    }
    const port = await waitForCdpPort(dataDir!, timeoutMs, () => exited, wait);
    return {id, started: true, endpoint: {port, url: `http://127.0.0.1:${port}`}, stop};
  } catch {
    const cleanup = await stop();
    throw Object.assign(startFailed(), {cleanup});
  }
}

export async function writeServicesFile(scratch:string, records:{id:string;endpoint:object;client?:object}[]) {
  const endpoints = Object.fromEntries(records.map(({id, endpoint, client}) => [
    id, client ? {...endpoint, client} : endpoint,
  ]));
  await fsp.writeFile(path.join(scratch, 'services.json'), JSON.stringify(endpoints) + '\n', {flag: 'wx', mode: 0o600});
}
