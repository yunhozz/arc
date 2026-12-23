import childProcess from 'node:child_process';
import {closeSync, constants, fstatSync, readFileSync, realpathSync, statSync} from 'node:fs';
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {isOwnedByCurrentUser, openDirectoryNoFollowSync} from './host-native.mjs';
import {splitHostPath} from './host-path.mjs';
import {CANCEL_GRACE_MS, PROBE_TIMEOUT_MS} from './role-dispatch-policy.mjs';
import type {ChildProcess} from 'node:child_process';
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
]);
export const WINDOWS_CDP_UNAVAILABLE_MESSAGE = 'Chrome connection is not available on Windows yet: no isolation equivalent to macOS was verified (home-read blocking).';
export const CHROME_EXECUTABLE = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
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

async function hostServiceProblem(service:HostService|undefined, userHome:unknown, env:NodeJS.ProcessEnv|undefined, io:HostIo) {
  const access = io.access ?? fsp.access;
  async function executable(filename:string) {
    try {
      await access(filename, constants.X_OK);
      return true;
    } catch { return false; }
  }

  // D13: the host services depend on macOS Chrome.app and sandbox-exec; hold them explicitly on win32.
  const windows = (io.platform ?? process.platform) === 'win32';
  if (service?.kind === 'cdp') {
    if (windows) return 'isolation_unavailable';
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
    // Only the win32 cdp hold reports isolation_unavailable here, and it carries its guidance text.
    unavailable.push({mechanism: `service.${id}`, problem, ...(problem === 'isolation_unavailable' ? {message: WINDOWS_CDP_UNAVAILABLE_MESSAGE} : {})});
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

export async function startHostService({id, dispatchId, userHome, env = process.env, timeoutMs = PROBE_TIMEOUT_MS, onSpawn, persist = null, io = {}}:{id:string;dispatchId:string;userHome:string;env?:NodeJS.ProcessEnv;timeoutMs?:number;onSpawn?:(pid:number)=>void;persist?:{maxLifetimeMs?:number}|null;io?:HostIo}) {
  const {kind, browser} = HOST_SERVICES[id] ?? {};
  // Chromium is the only Playwright engine with a measured isolation profile.
  if (kind !== 'cdp' && !(kind === 'playwright' && browser === 'chromium')) throw startFailed();
  const maxLifetimeMs = persist?.maxLifetimeMs as number;
  if (persist !== null && (kind !== 'playwright' || !Number.isSafeInteger(maxLifetimeMs) ||
      maxLifetimeMs <= 0 || maxLifetimeMs > MAX_TIMER_DELAY_MS)) throw startFailed();
  const hostDir = hostDirFor(dispatchId);
  const dir = path.join(hostDir, id);
  const spawn = io.spawn ?? childProcess.spawn;
  const wait = io.sleep ?? sleep, kill = io.kill ?? process.kill;
  let child!:ChildProcess, created = false, exited = false, cleanup:Promise<string>|undefined;
  const stop = () => cleanup ??= (async () => {
    let warning = false;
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
