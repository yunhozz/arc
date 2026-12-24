import path from 'node:path';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import {runtimeRegistryOf} from './platform-registry.mjs';
import type {ChildProcessByStdio, ExecFileOptionsWithStringEncoding, SpawnSyncOptionsWithBufferEncoding, SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns} from 'node:child_process';
import type {Readable} from 'node:stream';
import type {HomeContext,RegistryContext} from './platform-registry.mjs';

// Codex app-server JSON-RPC replies; classify() checks each field before use.
type Dict=Record<string,any>;
export type LocalCliContext=Readonly<{platform:string;executable:string;prefixArgs:readonly string[];cwd:string;configHome:string}>;
export type ResolvedCommand = {file:string;prefixArgs:readonly string[]};
export type CommandResolution = ResolvedCommand | {reason:'cli_not_found'|'cli_unsupported_launcher'};
type CommandIo = {statSync:typeof fs.statSync;readFileSync:typeof fs.readFileSync;realpathSync:(p:string)=>string};
type CliContext=Partial<LocalCliContext&{reason:string}>;
type Pending={id:number;method:string;resolve:(value:unknown)=>void;reject:()=>void};
const environments = new WeakMap<object,NodeJS.ProcessEnv>();
const authKinds = new WeakMap<object,string>();
export function unknownPlatformMessage(platform:unknown, knownIds:string[]) {
  const id = typeof platform === 'string'
    ? [...platform.replace(/[\p{Cc}\u2028\u2029]/gu, '')].slice(0, 256).join('')
    : '(invalid)';
  return `Unknown platform: ${id}. Known platforms: ${knownIds.join(', ')}`;
}
export function resolveConfigHome(platform:unknown, context:HomeContext&RegistryContext = {}) {
  const registry = runtimeRegistryOf(context);
  const descriptor = registry.getPlatform(platform);
  if (!descriptor) throw Error(unknownPlatformMessage(platform, registry.byDisplayOrder().map(({id}) => id)));
  return descriptor.home.resolve(context);
}
function isCommandFile(file:string, io:CommandIo) {
  try { return io.statSync(file).isFile(); } catch { return false; }
}
function isInsideWindowsDirectory(dir:string, file:string) {
  const relative = path.win32.relative(dir, file);
  return !!relative && relative !== '..' && !relative.startsWith('..\\') && !path.win32.isAbsolute(relative);
}
function resolveWindowsShim(shim:string, io:CommandIo):CommandResolution {
  const unsupported = {reason: 'cli_unsupported_launcher'} as const;
  try {
    const targets = io.readFileSync(shim, 'utf8').split(/\r?\n/)
      .flatMap(line => Array.from(line.matchAll(/"(%dp0%|%~dp0)\\([^"]+)"/g), match => match[2]))
      .filter(target => path.win32.basename(target).toLowerCase() !== 'node.exe');
    if (targets.length !== 1 || path.win32.parse(targets[0]).root) return unsupported;
    const dir = path.win32.dirname(shim);
    const target = path.win32.resolve(dir, targets[0]);
    if (!isInsideWindowsDirectory(dir, target)) return unsupported;
    const file = io.realpathSync(target);
    if (!isInsideWindowsDirectory(io.realpathSync(dir), file) || !isCommandFile(file, io)) return unsupported;
    const ext = path.win32.extname(file).toLowerCase();
    if (ext === '.exe' || ext === '.com') return {file, prefixArgs: []};
    if (ext === '.js' || ext === '.cjs' || ext === '.mjs') return {file: process.execPath, prefixArgs: [file]};
  } catch { return unsupported; }
  return unsupported;
}
export function resolveCommand(name:string, {env, cwd, platform = process.platform, io = fs}:{
  env:NodeJS.ProcessEnv;cwd?:string;platform?:NodeJS.Platform;io?:CommandIo;
}):CommandResolution {
  if (platform === 'win32') {
    const key = Object.keys(env).find(key => key.toLowerCase() === 'path');
    for (const dir of (key === undefined ? '' : env[key] ?? '').split(';')) {
      if (!path.win32.isAbsolute(dir) || path.win32.parse(dir).root.length === 1) continue;
      for (const ext of ['.exe', '.com', '.cmd']) {
        const file = path.win32.join(dir, name + ext);
        if (isCommandFile(file, io)) return ext === '.cmd' ? resolveWindowsShim(file, io) : {file, prefixArgs: []};
      }
    }
  } else {
    const dirs = typeof env.PATH === 'string' ? env.PATH.split(path.delimiter) : [];
    for (const dir of dirs) {
      const file = path.resolve(cwd ?? process.cwd(), dir || '.', name);
      try {
        if (io.statSync(file).isFile()) {
          fs.accessSync(file, fs.constants.X_OK);
          return {file, prefixArgs: []};
        }
      } catch { /* continue PATH search */ }
    }
  }
  return {reason: 'cli_not_found'};
}
type GitDeps = {platform?:NodeJS.Platform;io?:CommandIo};
/** win32 runs only the PATH-resolved absolute git; POSIX keeps the bare name. null means not found (J83). */
export function resolveGit(env:NodeJS.ProcessEnv, {platform = process.platform, io = fs}:GitDeps = {}):string|null {
  if (platform !== 'win32') return 'git';
  const command = resolveCommand('git', {env, platform, io});
  return 'reason' in command || command.prefixArgs.length ? null : command.file;
}
const gitNotFound = (args:string[]) => Object.assign(Error('spawn git ENOENT'), {code: 'ENOENT', errno: -4058, syscall: 'spawn git', path: 'git', spawnargs: args});
export function spawnGitSync(args:string[], options:SpawnSyncOptionsWithStringEncoding, deps?:GitDeps&{spawn?:typeof spawnSync}):SpawnSyncReturns<string>;
export function spawnGitSync(args:string[], options:SpawnSyncOptionsWithBufferEncoding, deps?:GitDeps&{spawn?:typeof spawnSync}):SpawnSyncReturns<Buffer>;
export function spawnGitSync(args:string[], options:any, deps:GitDeps&{spawn?:typeof spawnSync} = {}):any {
  const file = resolveGit(options.env ?? process.env, deps);
  if (file === null) return {error: gitNotFound(args), status: null, signal: null, output: null, pid: 0, stdout: null, stderr: null};
  return (deps.spawn ?? spawnSync)(file, args, options);
}
export async function execGit(args:string[], options:ExecFileOptionsWithStringEncoding, deps:GitDeps&{execFile?:(file:string,args:string[],options:ExecFileOptionsWithStringEncoding)=>Promise<{stdout:string;stderr:string}>} = {}):Promise<{stdout:string;stderr:string}> {
  const file = resolveGit(options.env ?? process.env, deps);
  if (file === null) throw gitNotFound(args);
  // promisify per call so a patched child_process.execFile is honoured.
  return (deps.execFile ?? promisify(execFile))(file, args, options);
}
export const WINDOWS_COMMAND_LINE_LIMIT = 32000;
export function windowsCommandLineLength(file:string, args:readonly string[]):number {
  let length = args.length;
  for (const arg of [file, ...args]) {
    length += arg.length;
    if (arg.length !== 0 && !/[ \t"]/.test(arg)) continue;
    length += 2;
    let backslashes = 0;
    for (const char of arg) {
      if (char === '\\') {
        backslashes++;
      } else {
        if (char === '"') length += backslashes + 1;
        backslashes = 0;
      }
    }
    length += backslashes;
  }
  return length;
}
export function checkWindowsCommandLine(file:string, args:readonly string[], platform = process.platform):null|{reason:'command_line_too_long'} {
  return platform === 'win32' && windowsCommandLineLength(file, args) > WINDOWS_COMMAND_LINE_LIMIT
    ? {reason: 'command_line_too_long'}
    : null;
}
export function resolveLocalCli(platform:unknown, { cwd, userHome, env = process.env, runtimePlatforms }:HomeContext&RegistryContext = {}) {
  const descriptor = runtimeRegistryOf({runtimePlatforms}).getPlatform(platform);
  if (!descriptor) return { platform, reason: 'unsupported_platform' };
  let home;
  try {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || path.resolve(cwd) !== cwd || !fs.statSync(cwd).isDirectory()) return { platform, reason: 'invalid_cwd' };
    home = resolveConfigHome(platform, { cwd, userHome, env, runtimePlatforms });
  } catch { return { platform, reason: 'invalid_context' }; }
  const command = resolveCommand(descriptor.cli.command, {env, cwd});
  if ('reason' in command) return { platform, reason: command.reason };
  const context = Object.freeze({ platform, executable: command.file, prefixArgs: Object.freeze(command.prefixArgs), cwd, configHome: home } as LocalCliContext);
  environments.set(context, Object.freeze({ ...env, [descriptor.home.env]: home }));
  authKinds.set(context, descriptor.auth.kind);
  return context;
}
export function localCliEnvironment(context:object) { const env = environments.get(context); if (!env) throw Error('Invalid CLI context'); return { ...env }; }
/** Checks Codex authentication with refresh; only a token-presence boolean survives parsing. */
export async function probeCodexAuthStatus(context:CliContext, { signal, timeoutMs = 10000 }:{signal?:AbortSignal;timeoutMs?:number} = {}) {
  const result = (authStatus:string, reason?:string) => ({ platform: 'codex', authStatus, ...(reason ? { reason } : {}) });
  if (!environments.has(context) || context.platform !== 'codex') return result('unknown', context?.reason ?? 'invalid_context');
  if (signal?.aborted) return result('unknown', 'aborted');
  let child;
  const args = [...context.prefixArgs!, 'app-server'];
  const tooLong = checkWindowsCommandLine(context.executable!, args);
  if (tooLong) return result('unknown', tooLong.reason);
  try { child = spawn(context.executable!, args, { cwd: context.cwd, env: localCliEnvironment(context), stdio: ['pipe', 'pipe', 'pipe'], shell: false }); }
  catch { return result('unknown', 'cli_execution_error'); }
  let closed = false, failure:string|undefined, pending:Pending|null|undefined, nextId = 0, buffer = '', outputBytes = 0;
  const decoder = new StringDecoder('utf8');
  let resolveClosed!:()=>void;
  const closedPromise = new Promise<void>(resolve => { resolveClosed = resolve; });
  const fail = (reason:string) => { failure ??= reason; if (pending) { const {reject} = pending; pending = null; reject(); } };
  const onClose = () => { closed = true; resolveClosed(); fail('cli_execution_error'); };
  const onError = () => fail('cli_execution_error');
  const onAbort = () => fail('aborted');
  const countOutput = (chunk:Buffer) => { outputBytes += chunk.length; if (outputBytes > 1048576) { fail('invalid_response'); return false; } return !failure; };
  const classify = (value:Dict) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !(value.requiresOpenaiAuth === null || typeof value.requiresOpenaiAuth === 'boolean') ||
        !(value.authMethod === null || typeof value.authMethod === 'string') ||
        !(value.authToken === null || typeof value.authToken === 'string')) return result('unknown', 'invalid_response');
    const hasToken = typeof value.authToken === 'string' && value.authToken.length > 0;
    if (value.requiresOpenaiAuth === false || typeof value.authMethod === 'string' && hasToken) return result('authenticated');
    if (value.authMethod === null) return result('unauthorized', 'not_logged_in');
    if (value.authToken !== null) return result('unknown', 'invalid_response');
    if (value.authMethod === 'chatgpt') return result('unauthorized', 'token_rejected');
    if (['headers', 'agentIdentity', 'personalAccessToken'].includes(value.authMethod)) return result('authenticated');
    return result('unknown', 'auth_unverified');
  };
  const onData = (chunk:Buffer) => {
    if (!countOutput(chunk)) { buffer = ''; return; }
    buffer += decoder.write(chunk);
    let newline;
    while (!failure && (newline = buffer.indexOf('\n')) !== -1) {
      let line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message;
      try { message = JSON.parse(line); } catch { line = ''; buffer = ''; fail('invalid_response'); return; }
      line = '';
      if (message && typeof message === 'object' && !Array.isArray(message) &&
          (Object.hasOwn(message, 'method') || !Object.hasOwn(message, 'id'))) { message = null; continue; }
      if (!message || !pending || message.id !== pending.id) { message = null; fail('invalid_response'); return; }
      if (Object.hasOwn(message, 'error')) { message = null; fail('status_command_failed'); return; }
      if (!Object.hasOwn(message, 'result')) { message = null; fail('invalid_response'); return; }
      const value = pending.method === 'initialize'
        ? (message.result && typeof message.result === 'object' && !Array.isArray(message.result) && typeof message.result.userAgent === 'string' && message.result.userAgent.length > 0 ? true : false)
        : classify(message.result);
      message = null;
      const {resolve} = pending; pending = null; resolve(value);
    }
  };
  const onStderr = (chunk:Buffer) => { countOutput(chunk); };
  child.on('close', onClose); child.on('error', onError);
  child.stdout.on('data', onData); child.stderr.on('data', onStderr);
  for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on('error', onError);
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const timer = setTimeout(() => fail('timeout'), Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 10000);
  const send = (message:unknown) => { if (failure || closed) throw new Error('Codex authentication unavailable'); child.stdin.write(JSON.stringify(message) + '\n'); };
  const request = (method:string, params:unknown) => new Promise<unknown>((resolve, reject) => {
    if (failure || closed) { reject(); return; }
    const id = ++nextId; pending = {id, method, resolve, reject};
    try { send({id, method, params}); } catch { fail('cli_execution_error'); }
  });
  let authentication:ReturnType<typeof result>;
  try {
    if (!await request('initialize', {clientInfo: {name: 'arc', title: 'ARC', version: '1.0.0'}})) fail('invalid_response');
    send({method: 'initialized', params: {}});
    authentication = await request('getAuthStatus', {includeToken: true, refreshToken: true}) as ReturnType<typeof result>;
    if (failure) authentication = result('unknown', failure);
  } catch { authentication = result('unknown', failure ?? 'cli_execution_error'); }
  finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
    buffer = ''; pending = null;
    try { child.stdin.end(); } catch { /* cleanup only */ }
    if (!closed) { try { child.kill('SIGTERM'); } catch { /* still wait for close */ } }
    const wait = async (ms:number) => {
      if (closed) return true;
      let timerId;
      const done = await Promise.race([closedPromise.then(() => true), new Promise(resolve => { timerId = setTimeout(() => resolve(false), ms); })]);
      clearTimeout(timerId); return done;
    };
    if (!await wait(1000)) {
      try { child.kill('SIGKILL'); } catch { /* bounded cleanup */ }
      if (!await wait(1000)) authentication = result('unknown', 'cli_execution_error');
    }
    child.stdout.removeListener('data', onData); child.stderr.removeListener('data', onStderr);
    child.removeListener('close', onClose);
    // Keep error guards on streams until destruction, including late pipe errors.
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
  }
  return authentication;
}
/** Checks local Codex login state without starting app-server or refreshing credentials. */
export async function probeCodexLoginStatus(context:CliContext, { signal, timeoutMs = 10000 }:{signal?:AbortSignal;timeoutMs?:number} = {}) {
  const result = (authStatus:string, reason?:string) => ({ platform: 'codex', authStatus, ...(reason ? { reason } : {}) });
  if (!environments.has(context) || context.platform !== 'codex') return result('unknown', context?.reason ?? 'invalid_context');
  if (signal?.aborted) return result('unknown', 'aborted');
  let child;
  const args = [...context.prefixArgs!, 'login', 'status'];
  const tooLong = checkWindowsCommandLine(context.executable!, args);
  if (tooLong) return result('unknown', tooLong.reason);
  try { child = spawn(context.executable!, args, { cwd: context.cwd, env: localCliEnvironment(context), stdio: ['ignore', 'pipe', 'pipe'], shell: false }); }
  catch { return result('unknown', 'status_command_failed'); }
  let closed = false, stderr = '', outputBytes = 0, timer:ReturnType<typeof setTimeout>, resolveClosed!:()=>void;
  const closedPromise = new Promise<void>(resolve => { resolveClosed = resolve; });
  let finish!:(value:ReturnType<typeof result>)=>void;
  const authentication = new Promise<ReturnType<typeof result>>(resolve => { finish = resolve; });
  const fail = (reason:string) => finish(result('unknown', reason));
  const onError = () => fail('status_command_failed');
  const onAbort = () => fail('aborted');
  const countOutput = (chunk:Buffer) => {
    outputBytes += chunk.length;
    if (outputBytes > 65536) { stderr = ''; fail('status_command_failed'); return false; }
    return true;
  };
  const onStdout = (chunk:Buffer) => { countOutput(chunk); };
  const onStderr = (chunk:Buffer) => { if (countOutput(chunk)) stderr += chunk.toString(); };
  const onClose = (code:number|null, exitSignal:NodeJS.Signals|null) => {
    closed = true; resolveClosed();
    finish(exitSignal ? result('unknown', 'status_command_failed') : code === 0 ? result('authenticated') :
      code === 1 && stderr.trim() === 'Not logged in' ? result('unauthorized', 'not_logged_in') : result('unknown', 'status_command_failed'));
  };
  child.on('error', onError); child.on('close', onClose);
  child.stdout.on('data', onStdout); child.stderr.on('data', onStderr);
  for (const stream of [child.stdout, child.stderr]) stream.on('error', onError);
  signal?.addEventListener('abort', onAbort, { once: true });
  timer = setTimeout(() => fail('timeout'), Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 10000);
  if (signal?.aborted) onAbort();
  const value = await authentication;
  clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
  if (!closed) { try { child.kill('SIGTERM'); } catch { /* bounded cleanup */ } }
  const wait = async (ms:number) => {
    if (closed) return true;
    let timerId;
    const done = await Promise.race([closedPromise.then(() => true), new Promise(resolve => { timerId = setTimeout(() => resolve(false), ms); })]);
    clearTimeout(timerId); return done;
  };
  if (!await wait(1000)) {
    try { child.kill('SIGKILL'); } catch { /* bounded cleanup */ }
    await wait(1000);
  }
  child.stdout.removeListener('data', onStdout); child.stderr.removeListener('data', onStderr);
  child.removeListener('close', onClose);
  child.stdout.destroy(); child.stderr.destroy();
  return value;
}
export async function probePlatformAuth(context:CliContext, { signal, timeoutMs = 10000 }:{signal?:AbortSignal;timeoutMs?:number} = {}) {
  if (authKinds.get(context) === 'none') return {authStatus: 'unknown', reason: 'auth_unverified'};
  const platform = context?.platform;
  const result = (authStatus:string, reason?:string) => ({ platform, authStatus, ...(reason ? { reason } : {}) });
  if (platform !== 'claude') return result('unknown', 'invalid_context');
  if (!environments.has(context)) return result('unknown', context?.reason ?? 'invalid_context');
  if (signal?.aborted) return result('unknown', 'aborted');
  const args = [...context.prefixArgs!, 'auth', 'status', '--json'];
  const tooLong = checkWindowsCommandLine(context.executable!, args);
  if (tooLong) return result('unknown', tooLong.reason);
  return new Promise(resolve => {
    let child:ChildProcessByStdio<null,Readable,Readable>|undefined, output = '', stderr = '', overflow = false, done = false, reason;
    const finish = (value:unknown) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(value); };
    const abort = () => { reason = 'aborted'; child?.kill(); finish(result('unknown', reason)); };
    const timer = setTimeout(() => { reason = 'timeout'; child?.kill(); finish(result('unknown', reason)); }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 10000);
    signal?.addEventListener('abort', abort, { once: true });
    try { child = spawn(context.executable!, args, { cwd: context.cwd, env: localCliEnvironment(context), stdio: ['ignore', 'pipe', 'pipe'], shell: false }); }
    catch { finish(result('unknown', 'cli_execution_error')); return; }
    child.stdout.on('data', chunk => { if (output.length + chunk.length > 65536) overflow = true; else if (!overflow) output += chunk.toString(); });
    child.stderr.on('data', chunk => { if (stderr.length + chunk.length > 65536) overflow = true; else if (!overflow) stderr += chunk.toString(); });
    child.on('error', () => finish(result('unknown', 'cli_execution_error')));
    child.on('close', (code:number|null, exitSignal:NodeJS.Signals|null) => {
      if (exitSignal || overflow) return finish(result('unknown', overflow ? 'invalid_response' : 'cli_execution_error'));
      let parsed; try { parsed = JSON.parse(output); } catch { return finish(result('unknown', 'invalid_response')); }
      if (parsed?.loggedIn === true && code === 0) return finish(result('authenticated'));
      if (parsed?.loggedIn === false && code === 1) return finish(result('unauthorized', 'not_logged_in'));
      finish(result('unknown', 'status_mismatch'));
    });
    if (signal?.aborted) abort();
  });
}
/** Runs `<cli> --version` for reporting only; keeps only the parsed version, never the raw output. */
export async function probeCliVersion(context:CliContext, { signal, timeoutMs = 10000 }:{signal?:AbortSignal;timeoutMs?:number} = {}) {
  const result = (version:string|null, reason?:string) => ({ version, ...(reason ? { reason } : {}) });
  if (!environments.has(context) || signal?.aborted) return result(null, 'cli_execution_error');
  const args = [...context.prefixArgs!, '--version'];
  const tooLong = checkWindowsCommandLine(context.executable!, args);
  if (tooLong) return result(null, tooLong.reason);
  return new Promise(resolve => {
    let child:ChildProcessByStdio<null,Readable,Readable>|undefined, output = '', overflow = false, done = false;
    const finish = (value:unknown) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); resolve(value); };
    const abort = () => { child?.kill(); finish(result(null, 'cli_execution_error')); };
    const timer = setTimeout(() => { child?.kill(); finish(result(null, 'timeout')); }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 10000);
    signal?.addEventListener('abort', abort, { once: true });
    try { child = spawn(context.executable!, args, { cwd: context.cwd, env: localCliEnvironment(context), stdio: ['ignore', 'pipe', 'pipe'], shell: false }); }
    catch { finish(result(null, 'cli_execution_error')); return; }
    child.stdout.on('data', chunk => { if (output.length + chunk.length > 65536) overflow = true; else if (!overflow) output += chunk.toString(); });
    child.stderr.on('data', chunk => { if (chunk.length > 65536) overflow = true; });
    child.on('error', () => finish(result(null, 'cli_execution_error')));
    child.on('close', (code:number|null, exitSignal:NodeJS.Signals|null) => {
      if (exitSignal || code !== 0 || overflow) return finish(result(null, 'cli_execution_error'));
      const version = /\d+\.\d+\.\d+/.exec(output)?.[0] ?? null;
      finish(version ? result(version) : result(null, 'version_unparsed'));
    });
  });
}
