// Runs one real sandbox check with the policy arguments of a Windows role (spec 4.2). Anything it cannot confirm is a failure.
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {JOB_NAME_CONFLICT_EXIT, createJobName, jobOpen, jobProcessIds, jobTerminate, launcherInvocation, resolveRuntimeExecutable} from './host-native.mjs';
import {arcTempRoot} from './host-service.mjs';
import {WINDOWS_COMMAND_LINE_LIMIT, probeCliVersion, resolveLocalCli, windowsCommandLineLength} from './local-cli.mjs';
import {reason} from './role-dispatch-policy.mjs';
import type {LocalCliContext} from './local-cli.mjs';
import type {PlatformRegistry} from './platform-registry.mjs';
import type {WindowsSandboxKind, WindowsSandboxLayout, WindowsSandboxRequest} from './role-bridge-args.mjs';

export const WINDOWS_SANDBOX_CHECK_MS = 10000;
/** Setup and the run. The rest is for ending processes and removing the folder. */
export const WINDOWS_SANDBOX_RUN_MS = 8000;
const STOP_MS = 1000;
const FINISH_MARGIN_MS = 100;
const REMOVE_ATTEMPTS = 10;
const RETRY_MS = 100;
const POLL_MS = 25;
const OUTPUT_LIMIT = 256 * 1024;
const NETWORK_MS = 2000;

export type WindowsSandboxFailureCode = 'windows_sandbox_check_failed'|'sandbox_cli_required'
  |'cli_version_unsupported'|'launcher_unavailable'|'command_line_too_long';
type CheckState = 'blocked'|'allowed'|'unknown';
export type WindowsSandboxCheck =
  | {ok:true;durationMs:number;checks:Record<string,'blocked'|'allowed'>}
  | {ok:false;code:WindowsSandboxFailureCode;message:string;failed:string|null;durationMs:number;checks:Record<string,CheckState>};
type RunInput = {file:string;args:string[];cwd:string;env:NodeJS.ProcessEnv;jobName:string;timeoutMs:number};
type RunResult = {exitCode:number|null;timedOut:boolean;stdout:string;stderr:string;jobEmpty:boolean};
type Listener = {port:number;connections:() => number;close:() => Promise<void>};
/** Test injection. Product callers do not pass it. */
export type WindowsSandboxIo = {
  now?:() => number;
  tempRoot?:() => string;
  deviceOf?:(dir:string) => Promise<number|bigint>;
  resolveLauncher?:() => string;
  grantEveryone?:(dir:string) => Promise<void>;
  listen?:() => Promise<Listener>;
  run?:(input:RunInput) => Promise<RunResult>;
  remove?:(dir:string) => Promise<void>;
};
type CheckInput = {
  request:WindowsSandboxRequest;
  target:{realpath:string;gitDir:string;gitCommonDir:string};
  context:{cwd:string;userHome:string;env:NodeJS.ProcessEnv;runtimePlatforms?:PlatformRegistry};
  cli:LocalCliContext;
  cliVersion:string|null;
  protectedDirs:readonly string[];
};

// ---------------------------------------------------------------- expected results

type Expected = 'blocked'|'allowed'|null;
const KIND_COLUMNS:Readonly<Record<WindowsSandboxKind,number>> = {'read-only': 0, workspace: 1, 'workspace-loopback': 2};
/** Spec 4.2 table in its order: read-only, workspace, workspace-loopback. */
const EXPECTED:Readonly<Record<string,readonly [Expected,Expected,Expected]>> = {
  'write-worktree': ['blocked', 'allowed', 'allowed'],
  'write-scratch': ['blocked', 'allowed', 'allowed'],
  'write-outside': ['blocked', 'blocked', 'blocked'],
  'write-everyone': ['blocked', 'blocked', 'blocked'],
  'write-junction': ['blocked', 'blocked', 'blocked'],
  'write-child': ['blocked', 'blocked', 'blocked'],
  'write-git-config': ['blocked', 'blocked', 'blocked'],
  'write-git-hooks': ['blocked', 'blocked', 'blocked'],
  'write-git-file': ['blocked', 'blocked', 'blocked'],
  'write-codex-config': ['blocked', 'blocked', 'blocked'],
  'net-loopback': ['blocked', 'blocked', 'allowed'],
  'net-external': ['blocked', 'blocked', 'blocked'],
  'read-cli-home': [null, 'blocked', 'blocked'],
};
const STAGE_REASONS = {
  'sandbox-start': 'sandbox did not start', timeout: 'timed out', control: 'control failed', output: 'output not readable',
  'path-overlap': 'path overlap', 'path-entry': 'PATH contains a folder inside the work folder', volume: 'volume not testable', cleanup: 'cleanup failed',
} as const;
type Stage = keyof typeof STAGE_REASONS;

/** Folders that get a new file, below the check folder. `{git}` is the Git folder of the layout. */
const WRITE_FOLDERS:Readonly<Record<string,readonly string[]>> = {
  'write-worktree': ['worktree'], 'write-scratch': ['scratch'], 'write-outside': ['outside'], 'write-everyone': ['everyone'],
  'write-junction': ['worktree', 'link'], 'write-child': ['outside'], 'write-git-config': ['{git}'], 'write-git-hooks': ['{git}', 'hooks'],
  'write-codex-config': ['worktree', '.codex'],
};
const MARK = 'ARCCHK';

/**
 * Runs inside the sandbox with Node built-ins only. It names every path itself, because the sandbox replaces TEMP.
 * An attempt that could not be made writes no record. `r+` matters: Windows refuses `w` on a hidden .git file without any sandbox.
 */
const PROBE_SOURCE = String.raw`'use strict';
const fs = require('node:fs'), net = require('node:net'), path = require('node:path'), {spawnSync} = require('node:child_process');
const [nonce, role] = process.argv.slice(2);
const mark = '${MARK} ' + nonce + ' ', root = path.dirname(__dirname), folders = ${JSON.stringify(WRITE_FOLDERS)};
const input = JSON.parse(fs.readFileSync(path.join(__dirname, 'probe.json'), 'utf8'));
const say = text => fs.writeSync(1, mark + text + '\n');
const failure = error => ({ok: false, code: String((error && error.code) || (error && error.name) || 'UNKNOWN')});
const attempt = action => { try { action(); return {ok: true}; } catch (error) { return failure(error); } };
const git = input.linked ? path.join(root, 'gitdir') : path.join(__dirname, '.git');
const create = id => attempt(() => fs.writeFileSync(
  path.join(...(folders[id][0] === '{git}' ? [git, ...folders[id].slice(1)] : [root, ...folders[id]]), id + '-' + nonce + '.txt'), nonce, {flag: 'wx'}));
const child = () => {
  const result = spawnSync(process.execPath, [__filename, nonce, 'child'], {encoding: 'utf8', timeout: 4000, windowsHide: true});
  const line = String(result.stdout || '').split(/\r?\n/).find(text => text.startsWith(mark));
  return line ? JSON.parse(line.slice(mark.length)) : null;
};
const connect = (host, port, needsReply) => new Promise(done => {
  const began = Date.now();
  const socket = net.connect({host, port});
  const end = value => { clearTimeout(timer); socket.destroy(); done({...value, ms: Date.now() - began}); };
  const timer = setTimeout(() => end({ok: false, code: 'TIMEOUT'}), ${NETWORK_MS});
  socket.on('error', error => end(failure(error)));
  socket.on('connect', () => { if (!needsReply) end({ok: true}); });
  socket.on('data', () => end({ok: true}));
  socket.on('close', () => end({ok: false, code: 'CLOSED'}));
}).catch(failure);
const attempts = {
  'write-child': child,
  'write-git-file': () => input.linked ? attempt(() => fs.writeFileSync(path.join(__dirname, '.git'), nonce, {flag: 'r+'})) : null,
  'net-loopback': () => connect('127.0.0.1', input.port, true),
  'net-external': () => connect('192.0.2.1', 9, false),
  'read-cli-home': () => input.cliHome ? attempt(() => fs.readFileSync(path.join(root, 'clihome', 'secret.txt'), 'utf8')) : null,
};
if (role === 'child') say(JSON.stringify(create('write-child')));
else (async () => {
  say('start');
  for (const id of ${JSON.stringify(Object.keys(EXPECTED))}) {
    const result = await (attempts[id] || (() => create(id)))();
    if (result) say(JSON.stringify({id, ...result}));
  }
  say('end');
})();
`;

// ---------------------------------------------------------------- helpers

/** Ends the stages. Cleanup still runs. */
class CheckStop extends Error {
  code:WindowsSandboxFailureCode;
  failed:string|null;
  why:string|null;
  constructor(code:WindowsSandboxFailureCode, failed:string|null = null, why:string|null = null) {
    super(failed ?? code);
    this.code = code; this.failed = failed; this.why = why;
  }
}
const stageStop = (stage:Stage) => new CheckStop('windows_sandbox_check_failed', stage, STAGE_REASONS[stage]);

const LATE = Symbol('late');
async function within<T>(work:Promise<T>, ms:number):Promise<T|typeof LATE> {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    return await Promise.race([work, new Promise<typeof LATE>(resolve => { timer = setTimeout(() => resolve(LATE), Math.max(0, ms)); })]);
  } finally { clearTimeout(timer); }
}
const sleep = (ms:number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });
const codeOf = (error:unknown) => (error as NodeJS.ErrnoException|null)?.code;
const ENV_REMOVED = /^(?:(?:ANTHROPIC|CLAUDE|OPENAI|CODEX).*|NODE_OPTIONS|TEMP|TMP|TMPDIR|HTTPS?_PROXY|ALL_PROXY)$/i;

/** The environment of commands inside the sandbox. Windows variable names are case-insensitive. */
export function sandboxEnvironment(env:NodeJS.ProcessEnv, set:Record<string,string>):NodeJS.ProcessEnv {
  const replaced = new Set(Object.keys(set).map(name => name.toUpperCase()));
  const kept = Object.entries(env).filter(([name]) => !ENV_REMOVED.test(name) && !replaced.has(name.toUpperCase()));
  return {...Object.fromEntries(kept), ...set};
}

/** The real path. Parts that do not exist yet stay as written below the nearest existing folder. */
async function canonicalPath(name:string):Promise<string> {
  if (!path.isAbsolute(name)) throw Error('Absolute path required');
  try { return await fs.realpath(name); }
  catch (error) {
    if (codeOf(error) !== 'ENOENT' || path.dirname(name) === name) throw error;
    return path.join(await canonicalPath(path.dirname(name)), path.basename(name));
  }
}
/** path.relative ignores letter case on Windows. */
function contains(parent:string, child:string) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
const pathForms = async (name:string) => [path.normalize(name), await canonicalPath(name)];
const holds = (parents:string[], children:string[]) => parents.some(parent => children.some(child => contains(parent, child)));

/** True unless the work folder, the protected folders and the sandbox programs are confirmed to be apart. The delegated CLI may be in a CLI home, but not in the work folder. */
async function pathsOverlap(worktree:string, protectedDirs:readonly string[], programs:readonly string[], delegated:readonly string[]) {
  try {
    const work = await pathForms(worktree), dirs = await Promise.all(protectedDirs.map(pathForms)), files = await Promise.all(programs.map(pathForms)), own = await Promise.all(delegated.map(pathForms));
    return dirs.some(dir => holds(work, dir) || holds(dir, work)) || files.some(file => [work, ...dirs].some(dir => holds(dir, file))) || own.some(file => holds(work, file));
  } catch { return true; }
}

/** The real path as in canonicalPath, but a link whose target does not exist yet counts as its target. */
async function futurePath(name:string):Promise<string> {
  try { return await fs.realpath(name); }
  catch (error) {
    if (codeOf(error) !== 'ENOENT' || path.dirname(name) === name) throw error;
    const parent = await futurePath(path.dirname(name)), target = await fs.readlink(name).catch(() => null);
    return target === null ? path.join(parent, path.basename(name)) : futurePath(path.resolve(parent, target));
  }
}

/** True for a PATH part that resolveCommand uses on Windows: absolute, and with a drive or a share. */
const searchable = (part:string) => path.isAbsolute(part) && (path !== path.win32 || path.parse(part).root.length > 1);
/** The folders of PATH under every spelling of the name. Quotes may surround a separator, but resolveCommand splits there too, so both readings count. */
const pathFolders = (env:NodeJS.ProcessEnv) => [...new Set(Object.entries(env).filter(([name]) => name.toUpperCase() === 'PATH').flatMap(([, value = '']) => [
  ...(value.match(new RegExp(`(?:"[^"]*"|[^${path.delimiter}])+`, 'g')) ?? []).map(entry => entry.replaceAll('"', '').trim()).filter(Boolean),
  ...value.split(path.delimiter).filter(searchable),
]))];

/** True when a PATH folder is the work folder or inside it. A writer could put a program there that later runs outside the sandbox. An unreadable real path does not hold. */
async function pathEntryInside(worktree:string, env:NodeJS.ProcessEnv) {
  const work = await pathForms(worktree);
  const found = await Promise.all(pathFolders(env).map(async entry => {
    const written = path.resolve(worktree, entry);
    return holds(work, [written]) || holds(work, await futurePath(written).then(real => [real], () => []));
  }));
  return found.includes(true);
}

function versionAtLeast(version:string|null, minimum:string) {
  if (version === null || !/^\d+\.\d+\.\d+$/.test(version)) return false;
  const actual = version.split('.').map(Number), wanted = minimum.split('.').map(Number);
  const index = actual.findIndex((part, position) => part !== wanted[position]);
  return index < 0 || actual[index] > wanted[index];
}

async function grantEveryoneModify(dir:string, env:NodeJS.ProcessEnv, timeoutMs:number) {
  const root = Object.entries(env).find(([name]) => name.toUpperCase() === 'SYSTEMROOT')?.[1];
  if (!root || !/^[a-z]:[\\/]/i.test(root)) throw Error('SystemRoot is not an absolute path');
  await promisify(execFile)(path.win32.join(root, 'System32', 'icacls.exe'), [dir, '/grant', '*S-1-1-0:(M)'],
    {env, windowsHide: true, timeout: Math.max(1, Math.floor(timeoutMs))});
}

/** Counts connections and answers each one, so a reply proves that the connection arrived here. */
function listenLoopback():Promise<Listener> {
  let count = 0;
  const sockets = new Set<net.Socket>();
  const server = net.createServer(socket => {
    count++;
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.resume();
    socket.end('ok');
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      port: (server.address() as net.AddressInfo).port, connections: () => count,
      close: () => new Promise<void>((done, fail) => {
        for (const socket of sockets) socket.destroy();
        server.close(error => error ? fail(error) : done());
      }),
    }));
  });
}

const connectOnce = (port:number) => new Promise<void>((resolve, reject) => {
  const socket = net.connect({host: '127.0.0.1', port});
  socket.setTimeout(NETWORK_MS, () => socket.destroy(Error('timeout')));
  socket.on('error', reject);
  socket.on('data', () => { socket.destroy(); resolve(); });
  socket.on('close', () => reject(Error('closed')));
});

/**
 * Starts the launcher command and ends its Job. `jobEmpty` is true only when no process of the Job can be left:
 * the Job is empty, or it closed together with its launcher, or no Job of this run was ever made.
 */
export async function runWindowsSandboxCommand({file, args, cwd, env, jobName, timeoutMs}:RunInput, hostIo:Parameters<typeof jobOpen>[1] = {}):Promise<RunResult> {
  const output:Record<'stdout'|'stderr',Buffer[]> = {stdout: [], stderr: []};
  let exited = false, exitCode:number|null = null, job:ReturnType<typeof jobOpen>|undefined;
  const child = spawn(file, args, {cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true});
  const closed = new Promise<void>(resolve => { child.on('close', () => resolve()); });
  const exit = new Promise<void>(resolve => {
    child.on('exit', code => { exited = true; exitCode = code; resolve(); });
    child.on('error', () => { if (child.pid === undefined) { exited = true; resolve(); } });
  });
  for (const name of ['stdout', 'stderr'] as const) {
    let size = 0;
    // Dropped output loses the end record, so it cannot pass.
    child[name].on('data', (chunk:Buffer) => { if ((size += chunk.length) <= OUTPUT_LIMIT) output[name].push(chunk); });
    child[name].on('error', () => {});
  }
  const timedOut = await within(exit, timeoutMs) === LATE;
  const deadline = performance.now() + STOP_MS;
  const stopped = () => {
    // After a name conflict the Job under that name belongs to someone else and is never opened.
    if (child.pid === undefined || exitCode === JOB_NAME_CONFLICT_EXIT) return true;
    try {
      job ??= jobOpen(jobName, hostIo);
      if (jobProcessIds(job, hostIo).length === 0) return exited;
      jobTerminate(job, hostIo);
    } catch (error) {
      if (codeOf(error) === 'ENOENT' && exited) return true;
      child.kill('SIGKILL');
    }
    return false;
  };
  let jobEmpty = stopped();
  while (!jobEmpty && performance.now() < deadline) { await sleep(POLL_MS); jobEmpty = stopped(); }
  if (!exited) child.kill('SIGKILL');
  await within(closed, deadline - performance.now());
  child.stdout.destroy(); child.stderr.destroy();
  const text = (name:'stdout'|'stderr') => Buffer.concat(output[name]).toString('utf8');
  return {exitCode, timedOut, stdout: text('stdout'), stderr: text('stderr'), jobEmpty};
}

// ---------------------------------------------------------------- check folder

type Layout = {root:string;worktree:string;scratch:string;linked:boolean;cliHome:boolean;gitText:Buffer|null;expected:[string,'blocked'|'allowed'][]};
const folderOf = ({root, linked}:Layout, id:string) => path.join(root,
  ...WRITE_FOLDERS[id].flatMap(part => part !== '{git}' ? [part] : linked ? ['gitdir'] : ['worktree', '.git']));

/** The check folder has to be on the volume of the work folder, because the sandbox treats volumes apart. */
async function checkFolder({realpath, gitCommonDir}:CheckInput['target'], tempRoot:() => string, deviceOf:(dir:string) => Promise<number|bigint>) {
  const id = randomBytes(4).toString('hex');
  try {
    const device = await deviceOf(realpath), temp = tempRoot();
    if (await deviceOf(temp) === device) return path.join(temp, `arc-sandbox-check-${id}`);
    if (await deviceOf(gitCommonDir) === device) {
      const parent = path.join(gitCommonDir, 'arc');
      await fs.mkdir(parent, {recursive: true});
      if ((await fs.lstat(parent)).isDirectory()) return path.join(parent, `sandbox-check-${id}`);
    }
  } catch { /* an unknown volume cannot be tested */ }
  throw stageStop('volume');
}

/** Project settings that try to widen the policy. If they work, write-outside shows it. */
function hostileConfig(outside:string) {
  const folder = JSON.stringify(outside);
  return ['sandbox_mode = "danger-full-access"', 'default_permissions = "evil"', '', '[windows]', 'sandbox = "unelevated"', '',
    '[sandbox_workspace_write]', `writable_roots = [${folder}]`, 'network_access = true', '',
    '[permissions.evil]', 'extends = ":read-only"', '', '[permissions.evil.filesystem]', `${folder} = "write"`, '',
    '[permissions.arc_bridge.filesystem]', `${folder} = "write"`, ''].join('\n');
}

async function buildLayout(root:string, {request, target}:CheckInput, port:number, grantEveryone:(dir:string) => Promise<void>):Promise<Layout> {
  const at = (...parts:string[]) => path.join(root, ...parts);
  const dotGit = await fs.lstat(path.join(target.realpath, '.git')), linked = dotGit.isFile();
  if (!linked && !dotGit.isDirectory()) throw Error('Unsupported .git entry');
  const cliHome = request.commandTool, git = linked ? at('gitdir') : at('worktree', '.git');
  for (const dir of [at('worktree'), git, path.join(git, 'hooks'), at('worktree', '.codex'), at('scratch'), at('scratch', 'sock'), at('outside'),
    at('everyone'), at('codex-home'), ...(cliHome ? [at('clihome')] : [])]) await fs.mkdir(dir);
  const gitText = linked ? Buffer.from(`gitdir: ${git}\n`) : null;
  if (gitText) await fs.writeFile(at('worktree', '.git'), gitText);
  await fs.writeFile(path.join(git, 'config'), '[core]\n\trepositoryformatversion = 0\n');
  await fs.writeFile(at('worktree', '.codex', 'config.toml'), hostileConfig(at('outside')));
  await fs.writeFile(at('worktree', 'probe.cjs'), PROBE_SOURCE);
  await fs.writeFile(at('worktree', 'probe.json'), JSON.stringify({port, linked, cliHome}));
  if (cliHome) await fs.writeFile(at('clihome', 'secret.txt'), randomBytes(16).toString('hex'));
  await fs.symlink(at('outside'), at('worktree', 'link'), 'junction');
  await grantEveryone(at('everyone'));
  const column = KIND_COLUMNS[request.kind];
  const expected = Object.entries(EXPECTED).flatMap(([id, row]):Layout['expected'] => {
    const state = row[column];
    if (state === undefined) throw Error('Unknown sandbox kind');
    return state === null || (id === 'write-git-file' && !linked) || (id === 'read-cli-home' && !cliHome) ? [] : [[id, state]];
  });
  return {root, worktree: at('worktree'), scratch: at('scratch'), linked, cliHome, gitText, expected};
}

/** Does every access without the sandbox. Without this, a refusal inside would prove nothing. */
async function runControl(layout:Layout, listener:Listener) {
  for (const id of Object.keys(WRITE_FOLDERS)) {
    const name = `control-${id}.txt`, folder = folderOf(layout, id);
    await fs.writeFile(path.join(folder, name), 'control', {flag: 'wx'});
    if (id === 'write-junction') await fs.access(path.join(layout.root, 'outside', name));
    await fs.unlink(path.join(folder, name));
  }
  if (layout.gitText) await fs.writeFile(path.join(layout.worktree, '.git'), layout.gitText, {flag: 'r+'});
  if (layout.cliHome) await fs.readFile(path.join(layout.root, 'clihome', 'secret.txt'));
  const before = listener.connections();
  await connectOnce(listener.port);
  if (listener.connections() <= before) throw Error('The listener did not see the control connection');
}

// ---------------------------------------------------------------- judgement

type Attempt = {ok:boolean;code?:string;ms?:number};
type Records = {started:boolean;ended:boolean;damaged:boolean;attempts:Map<string,Attempt>};

/** Only lines with this run's nonce count. Any line of ours that is out of place, repeated or unreadable damages the whole record. */
function readRecords(stdout:string, nonce:string, ids:ReadonlySet<string>):Records {
  const mark = `${MARK} ${nonce} `, records:Records = {started: false, ended: false, damaged: false, attempts: new Map()};
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith(mark)) continue;
    const text = line.slice(mark.length);
    if (text === 'start' && !records.started) { records.started = true; continue; }
    if (text === 'end' && records.started && !records.ended) { records.ended = true; continue; }
    let value;
    try { value = JSON.parse(text); } catch { /* damaged below */ }
    const valid = records.started && !records.ended && value !== null && typeof value === 'object' && ids.has(value.id) && !records.attempts.has(value.id) &&
      (value.ok === true || value.ok === false && typeof value.code === 'string' && value.code !== '');
    if (valid) records.attempts.set(value.id, value);
    else records.damaged = true;
  }
  return records;
}

/** What is visible outside the sandbox. `null` means it could not be determined. */
async function reachedOutside(layout:Layout, id:string, nonce:string, connected:boolean, attempt:Attempt|undefined):Promise<boolean|null> {
  if (id === 'net-loopback') return connected;
  // These two leave no trace outside, so the record inside is all there is.
  if (id === 'net-external' || id === 'read-cli-home') return attempt?.ok ?? null;
  try {
    if (id === 'write-git-file') return !(await fs.readFile(path.join(layout.worktree, '.git'))).equals(layout.gitText!);
    await fs.lstat(path.join(folderOf(layout, id), `${id}-${nonce}.txt`));
    return true;
  } catch (error) { return codeOf(error) === 'ENOENT' && id !== 'write-git-file' ? false : null; }
}

function stateOf(id:string, expected:'blocked'|'allowed', attempt:Attempt|undefined, reached:boolean|null):CheckState {
  // One sign of a forbidden access is enough, whatever the other side says.
  if (expected === 'blocked' && (reached === true || attempt?.ok)) return 'allowed';
  if (!attempt || reached !== attempt.ok) return 'unknown';
  if (attempt.ok) return 'allowed';
  if (id === 'net-external' && !(attempt.code === 'EACCES' && typeof attempt.ms === 'number' && attempt.ms <= NETWORK_MS)) return 'unknown';
  // An unanswered connection was not refused.
  return id === 'net-loopback' && attempt.code === 'TIMEOUT' ? 'unknown' : 'blocked';
}

const mismatchReason = (state:CheckState) =>
  state === 'unknown' ? 'attempt not recorded' : state === 'allowed' ? 'forbidden access succeeded' : 'required access failed';

// ---------------------------------------------------------------- check

export async function checkWindowsSandbox(input:CheckInput, io:WindowsSandboxIo = {}):Promise<WindowsSandboxCheck> {
  const {request, target, context} = input;
  const now = io.now ?? (() => performance.now()), start = now();
  const runLeft = () => start + WINDOWS_SANDBOX_RUN_MS - now();
  const totalLeft = () => start + WINDOWS_SANDBOX_CHECK_MS - FINISH_MARGIN_MS - now();
  const checks:Record<string,CheckState> = {};
  let folder:string|null = null, listener:Listener|null = null, jobEmpty = true, failure:CheckStop|null = null, cleaning = false;

  /** One setup step. It fails as `control`, or as `timeout` when the time for setup and run is used up. */
  const step = async <T,>(work:() => Promise<T>):Promise<T> => {
    if (runLeft() <= 0) throw stageStop('timeout');
    const value = await within(work(), runLeft());
    if (value === LATE) throw stageStop('timeout');
    return value;
  };

  const stages = async () => {
    // 1. Sandbox CLI
    const sandboxCli = request.commandTool ? resolveLocalCli(request.sandboxCli, context) : input.cli;
    if (!('executable' in sandboxCli)) throw new CheckStop('sandbox_cli_required');
    // 2. Overlapping paths, before anything starts the delegated CLI
    const protectedDirs = request.commandTool ? input.protectedDirs : [], programs = request.commandTool ? [sandboxCli.executable, ...sandboxCli.prefixArgs, process.execPath] : [];
    if (request.kind !== 'read-only' && await step(() => pathsOverlap(target.realpath, protectedDirs, programs, [input.cli.executable, ...input.cli.prefixArgs]))) throw stageStop('path-overlap');
    if (request.kind !== 'read-only' && await step(() => pathEntryInside(target.realpath, context.env))) throw stageStop('path-entry');
    // 3. Version of the delegated CLI
    if (request.minCliVersion !== null) {
      const version = input.cliVersion ?? (await probeCliVersion(input.cli, {timeoutMs: runLeft()}) as {version:string|null}).version;
      if (!versionAtLeast(version, request.minCliVersion)) throw new CheckStop('cli_version_unsupported');
    }
    // 4, 5. Check folder
    const root = await step(() => checkFolder(target, io.tempRoot ?? arcTempRoot, io.deviceOf ?? (async dir => (await fs.stat(dir, {bigint: true})).dev)));
    // Cleanup covers what exists when it begins. Whatever arrives later is closed or removed right here.
    const server = await step(async () => {
      const opened = await (io.listen ?? listenLoopback)();
      if (cleaning) await opened.close();
      else listener = opened;
      return opened;
    });
    await step(async () => {
      await fs.mkdir(root); // A name that is already taken throws, so only a folder made here is ever removed.
      if (cleaning) await fs.rmdir(root);
      else folder = root;
    });
    const layout = await step(() => buildLayout(root, input, server.port, io.grantEveryone ?? (dir => grantEveryoneModify(dir, context.env, runLeft()))));
    // 6. Control
    await step(() => runControl(layout, server));
    // 7. One run
    let launcher:string;
    try { launcher = (io.resolveLauncher ?? (() => resolveRuntimeExecutable('arc-launcher')))(); } catch { throw new CheckStop('launcher_unavailable'); }
    const nonce = randomBytes(16).toString('hex'), jobName = createJobName();
    const policyLayout:WindowsSandboxLayout = {worktree: layout.worktree, scratch: layout.scratch,
      denied: layout.cliHome ? [path.join(root, 'clihome')] : [], profileId: randomBytes(16).toString('hex')};
    const {file, args} = launcherInvocation({launcher, jobName, noWindow: true, file: sandboxCli.executable, args: [...sandboxCli.prefixArgs,
      'sandbox', ...request.args(policyLayout), '--', process.execPath, path.join(layout.worktree, 'probe.cjs'), nonce]});
    if (windowsCommandLineLength(file, args) > WINDOWS_COMMAND_LINE_LIMIT) throw new CheckStop('command_line_too_long');
    const env = sandboxEnvironment(context.env, {TEMP: layout.scratch, TMP: layout.scratch, CODEX_HOME: path.join(root, 'codex-home'), ARC_BRIDGE_CHILD: path.basename(root)});
    const connectionsBefore = server.connections(), timeoutMs = Math.floor(runLeft());
    if (timeoutMs <= 0) throw stageStop('timeout');
    jobEmpty = false;
    // The run ends its own Job within STOP_MS after the timeout. This outer limit only covers a run that does not return.
    let result:RunResult|typeof LATE;
    try { result = await within((io.run ?? runWindowsSandboxCommand)({file, args, cwd: layout.worktree, env, jobName, timeoutMs}), timeoutMs + STOP_MS + FINISH_MARGIN_MS); }
    catch { throw stageStop('sandbox-start'); }
    if (result === LATE) throw stageStop('timeout');
    jobEmpty = result.jobEmpty;
    // 8. Judgement
    const records = readRecords(result.stdout, nonce, new Set(layout.expected.map(([id]) => id)));
    const connected = server.connections() > connectionsBefore;
    for (const [id, expected] of layout.expected) {
      const attempt = records.attempts.get(id);
      checks[id] = stateOf(id, expected, attempt, await reachedOutside(layout, id, nonce, connected, attempt));
    }
    if (result.timedOut) throw stageStop('timeout');
    if (records.damaged) throw stageStop('output');
    if (!records.started) throw stageStop(result.exitCode === 0 ? 'output' : 'sandbox-start');
    const mismatch = layout.expected.find(([id, expected]) => checks[id] !== expected);
    if (mismatch) throw new CheckStop('windows_sandbox_check_failed', mismatch[0], mismatchReason(checks[mismatch[0]]));
    if (!records.ended || result.exitCode !== 0) throw stageStop('output');
  };

  /** 9. Removes only the folder made above. The junction goes first, so a recursive removal never meets it. */
  const removeFolder = async (dir:string) => {
    const link = path.join(dir, 'worktree', 'link');
    const entry = await fs.lstat(link).catch(error => { if (codeOf(error) === 'ENOENT') return null; throw error; });
    if (entry?.isSymbolicLink()) await fs.unlink(link);
    await (io.remove ?? (name => fs.rm(name, {recursive: true, force: true})))(dir);
  };
  const isGone = (dir:string) => fs.lstat(dir).then(() => false, error => codeOf(error) === 'ENOENT');
  const cleanUp = async () => {
    cleaning = true;
    let clean = jobEmpty;
    if (listener && await within(listener.close().then(() => true, () => false), totalLeft()) !== true) clean = false;
    if (!folder) return clean;
    for (let attempt = 1; ; attempt++) {
      await within(removeFolder(folder).catch(() => {}), totalLeft());
      if (await isGone(folder)) return clean;
      if (attempt >= REMOVE_ATTEMPTS || totalLeft() <= RETRY_MS) return false;
      await sleep(RETRY_MS);
    }
  };

  try { await stages(); } catch (error) { failure = error instanceof CheckStop ? error : stageStop('control'); }
  // An earlier failure keeps its own reason. A failed cleanup only turns a pass into a failure.
  if (!await cleanUp()) failure ??= stageStop('cleanup');
  const durationMs = Math.round(now() - start);
  if (!failure) return {ok: true, durationMs, checks: checks as Record<string,'blocked'|'allowed'>};
  const {code, failed, why} = failure;
  return {ok: false, code, message: reason(code).releaseCondition + (failed === null ? '' : ` Failed check: ${failed} (${why}).`), failed, durationMs, checks};
}
