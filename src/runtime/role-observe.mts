import {openNoFollow, openDirectoryNoFollowSync, fstatIdentity} from './host-native.mjs';
// Pure observation helpers: stream/transcript/rollout normalization, model, permission and failure judgement, and worktree snapshot comparison.
// The only process started here is read-only `git` for snapshots; no CLI is ever run.
export {normalizeGeminiStreamEvent} from './gemini-stream.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';
import zlib from 'node:zlib';
import {execGit, spawnGitSync} from './local-cli.mjs';
import {DEFAULT_POLICY, CATALOG_MODEL_ALIASES} from './role-dispatch-policy.mjs';
import type {RoutingPolicy} from './role-dispatch-policy.mjs';
import {hostPath, observeCooperativeTarget} from './scope.mjs';

// Platform CLI stream events and rollout/transcript lines (Claude, Codex, Gemini JSON); fields are checked with isObject/text before use.
type CliEvent=Record<string,any>;

const isObject = (value:unknown):value is CliEvent => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value:unknown) => typeof value === 'string' && value !== '' ? value : undefined;
const defined = (object:CliEvent) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

// Worktree snapshot taken by snapshotWorktree (control is added by callers); detectViolations compares two of them.
type Snapshot={head:string|null; branch:string|null; branchRef?:string|null; refs?:Record<string,string>; entries:Map<string,string>; worktreeRoot?:string; worktreeBranches?:Record<string,string|null>|null; control?:Map<string,string>};
type HeadAdvance={state:string; why?:string; branch?:string|null; paths?:string[]; commits?:number; outOfScopePaths?:string[]};
export type WorktreeTarget=Awaited<ReturnType<typeof resolveWorktree>>;

/** Splits chunked output into JSON objects. Non-JSON lines are counted and ignored; lines over maxLineBytes are dropped and flagged. */
export function createLineParser(onLine:(value:CliEvent)=>void, {maxLineBytes = 1048576}:{maxLineBytes?:number} = {}) {
  let parts:Buffer[] = [], length = 0, skipping = false, overflow = false, ignored = 0;
  const emit = (buffer:Buffer) => {
    const line = buffer.toString('utf8').trim();
    if (line === '') return;
    let value;
    try { value = JSON.parse(line); } catch { ignored++; return; }
    if (isObject(value)) onLine(value); else ignored++;
  };
  const drop = () => { overflow = true; skipping = true; parts = []; length = 0; };
  return {
    push(chunk:Buffer) {
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf(10, start);
        if (newline < 0) {
          if (!skipping && start < chunk.length) {
            const rest = chunk.subarray(start);
            parts.push(rest); length += rest.length;
            if (length > maxLineBytes) drop();
          }
          return;
        }
        const piece = chunk.subarray(start, newline); start = newline + 1;
        if (skipping) { skipping = false; continue; }
        if (length + piece.length > maxLineBytes) { overflow = true; parts = []; length = 0; continue; }
        const line = parts.length ? Buffer.concat([...parts, piece]) : piece;
        parts = []; length = 0;
        emit(line);
      }
    },
    end() {
      if (!skipping && length > 0) emit(Buffer.concat(parts));
      parts = []; length = 0; skipping = false;
    },
    get overflow() { return overflow; },
    get ignored() { return ignored; }
  };
}

export function normalizeClaudeStreamEvent(obj:CliEvent|null) {
  if (!isObject(obj)) return null;
  if (obj.type === 'system' && obj.subtype === 'init') {
    return defined({kind: 'init', sessionId: text(obj.session_id), model: text(obj.model), tools: Array.isArray(obj.tools) && obj.tools.every((tool:unknown) => typeof tool === 'string') ? obj.tools : undefined, permissionMode: text(obj.permissionMode)});
  }
  if (obj.type === 'result') {
    return defined({kind: 'result', sessionId: text(obj.session_id), isError: obj.is_error === true || (obj.subtype !== undefined && obj.subtype !== 'success'), resultText: typeof obj.result === 'string' ? obj.result : undefined});
  }
  return {kind: 'other'};
}

export function normalizeCodexStreamEvent(obj:CliEvent|null) {
  if (!isObject(obj)) return null;
  if (obj.type === 'thread.started') return defined({kind: 'thread', threadId: text(obj.thread_id)});
  if (obj.type === 'turn.completed') return {kind: 'turn_completed'};
  if (obj.type === 'turn.failed') return defined({kind: 'turn_failed', message: text(obj.error?.message) ?? text(obj.message)});
  if (obj.type === 'error') return defined({kind: 'warning', message: text(obj.message)});
  if (obj.type === 'item.completed' && isObject(obj.item) && obj.item.type === 'error') return defined({kind: 'warning', message: text(obj.item.message)});
  return {kind: 'other'};
}

/** events.jsonl record: free text (resultText, message) never leaves the normalized event. */
export function eventRecord(normalized:CliEvent|null) {
  if (!isObject(normalized)) return {};
  const {resultText, message, ...rest} = normalized;
  void resultText; void message;
  return rest;
}

export const matchModel = (requested:unknown, observed:unknown) => {
  if (typeof requested !== 'string' || typeof observed !== 'string' || requested === '' || observed === '') return false;
  return CATALOG_MODEL_ALIASES.includes(requested) ? observed.split('-').includes(requested) : requested === observed;
};

const sameSet = (left:string[], right:string[]) => left.length === right.length && new Set(left).size === left.length && new Set(right).size === right.length && left.every(item => right.includes(item));
const observedClaim = (level:string, source:string, extra:CliEvent) => ({level, source, ...extra});

export function evaluateClaudeInit({init, expected}:{init:CliEvent|null; expected:{model?:string|null; tools:string[]; mcpTools?:string[]; permissionMode?:string|null}}) {
  if (!isObject(init) || init.kind !== 'init') {
    const none = {level: 'unverified', source: 'none'};
    return {reason: null, claims: {identity: {...none}, model: {...none, requested: expected?.model ?? null}, permissions: {...none, details: null}}};
  }
  const tools = Array.isArray(init.tools) ? init.tools : null;
  const toolsOk = tools !== null && sameSet(tools, expected.tools) && !tools.some((tool:string) => tool.startsWith('mcp__') && !expected.mcpTools?.includes(tool));
  const permissionOk = toolsOk && init.permissionMode === expected.permissionMode;
  const modelMissing = init.model === undefined || init.model === null || init.model === '', modelOk = !modelMissing && matchModel(expected.model, init.model);
  const claims = {
    identity: observedClaim(init.sessionId ? 'runtime-observed' : 'unverified', 'claude-stream-init', {observed: init.sessionId ?? null}),
    model: observedClaim(modelOk ? 'runtime-observed' : 'unverified', 'claude-stream-init', {requested: expected.model, observed: init.model ?? null, ...(modelMissing ? {label: 'model_effort_unverified'} : {})}),
    permissions: observedClaim(permissionOk ? 'runtime-observed' : 'unverified', 'claude-stream-init', {details: permissionOk ? null : 'tools or permissionMode differ from the requested values', observed: {tools, permissionMode: init.permissionMode ?? null}})
  };
  return {reason: !permissionOk ? 'permission_scope_mismatch' : !modelOk && !modelMissing ? 'model_effort_mismatch' : null, claims};
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const readLines = async function* (filename:string) {
  const reader = readline.createInterface({input: fs.createReadStream(filename, {encoding: 'utf8'}), crlfDelay: Infinity});
  try {
    for await (const line of reader) {
      if (line === '') continue;
      try { const value = JSON.parse(line); if (isObject(value)) yield value; } catch { /* unparsable lines are skipped */ }
    }
  } finally { reader.close(); }
};

/** Reads only the effort fields (output_config.effort or effort) from projects/<dir>/<sessionId>.jsonl; returns the last value or null. */
export async function readClaudeTranscriptEffort({claudeHome, sessionId}:{claudeHome:string; sessionId:unknown}) {
  if (typeof sessionId !== 'string' || !SAFE_ID.test(sessionId)) return null;
  let directories;
  try { directories = await fsp.readdir(path.join(claudeHome, 'projects'), {withFileTypes: true}); } catch { return null; }
  let effort = null;
  for (const entry of directories.filter(item => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const filename = path.join(claudeHome, 'projects', entry.name, `${sessionId}.jsonl`);
    try { await fsp.access(filename); } catch { continue; }
    try {
      for await (const line of readLines(filename)) {
        const value = text(line.output_config?.effort) ?? text(line.effort);
        if (value !== undefined) effort = value;
      }
    } catch { /* unreadable transcript: keep what was read */ }
  }
  return effort;
}

/** Collects rollout files named rollout-*-<threadId>.jsonl (suffix match only; also .jsonl.zst) up to three directories below sessions/. */
async function findRollouts(directory:string, suffixes:string[], depth = 0, found:string[] = []) {
  let entries;
  try { entries = await fsp.readdir(directory, {withFileTypes: true}); } catch { return found; }
  entries.sort((x, y) => x.name.localeCompare(y.name));
  for (const entry of entries) if (entry.isFile() && entry.name.startsWith('rollout-') && suffixes.some(suffix => entry.name.endsWith(suffix))) found.push(path.join(directory, entry.name));
  if (depth < 3) for (const entry of entries) if (entry.isDirectory()) await findRollouts(path.join(directory, entry.name), suffixes, depth + 1, found);
  return found;
}

/** Returns every turn_context of the thread as turns[] (plus the last one's fields); null when the rollout is missing, ambiguous or has no turn_context. */
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLLOUT_MAX_BYTES = 64 * 1024 * 1024;
const parseJsonLines = function* (content:string) {
  for (const line of content.split('\n')) {
    if (line === '') continue;
    try { const value = JSON.parse(line); if (isObject(value)) yield value; } catch { /* unparsable lines are skipped */ }
  }
};
/** zstdDecompress is injectable for tests; null (or a missing zlib function) means compressed rollouts cannot be read. */
export async function readCodexTurnContext({codexHome, threadId, delegationNames = [], zstdDecompress = zlib.zstdDecompressSync}:{codexHome:string; threadId:unknown; delegationNames?:string[]; zstdDecompress?:typeof zlib.zstdDecompressSync|null}) {
  if (typeof threadId !== 'string' || !THREAD_ID.test(threadId)) return null; // only a full thread UUID can match the -<threadId>.jsonl suffix unambiguously
  const files = await findRollouts(path.join(codexHome, 'sessions'), [`-${threadId}.jsonl`, `-${threadId}.jsonl.zst`]);
  if (files.length !== 1) return null;
  const turns = []; let delegationObserved = false;
  try {
    let lines;
    if (files[0].endsWith('.zst')) {
      if (typeof zstdDecompress !== 'function') return null;
      const compressed = await fsp.readFile(files[0]);
      if (compressed.length > ROLLOUT_MAX_BYTES) return null;
      const output = zstdDecompress(compressed, {maxOutputLength: ROLLOUT_MAX_BYTES});
      if (!Buffer.isBuffer(output) || output.length > ROLLOUT_MAX_BYTES) return null;
      lines = parseJsonLines(output.toString('utf8'));
    } else lines = readLines(files[0]);
    for await (const line of lines) {
      if (line.type === 'turn_context' && isObject(line.payload)) {
        const p = line.payload;
        turns.push({model: text(p.model) ?? null, effort: text(p.effort) ?? text(p.collaboration_mode?.settings?.reasoning_effort) ?? null, sandboxMode: text(p.sandbox_policy?.type) ?? null, approvalPolicy: text(p.approval_policy) ?? null});
      } else if (line.type === 'response_item' && line.payload?.type === 'function_call' && delegationNames.includes(line.payload.name)) delegationObserved = true;
    }
  } catch { return null; }
  if (turns.length === 0) return null;
  return {...turns.at(-1), delegationObserved, turns};
}

export function evaluateCodexContext({context, expected, policy = DEFAULT_POLICY}:{context:CliEvent|null; expected:{model?:string|null; effort?:string|null; sandboxMode:string|null; approvalPolicy?:string|null}; policy?:RoutingPolicy}) {
  const gates = policy.gates ?? DEFAULT_POLICY.gates;
  const sandboxUnrecorded = expected.sandboxMode === null;
  const sandboxNote = 'codex-profile-sandbox-type-unrecorded';
  if (!isObject(context)) {
    const none = {level: 'unverified', source: 'none'};
    return {reason: null, claims: {model: {...none, requested: expected.model}, effort: {...none, requested: expected.effort},
      permissions: {...none, details: sandboxUnrecorded ? sandboxNote : null}}};
  }
  const turns = Array.isArray(context.turns) && context.turns.length ? context.turns : [context];
  const present = (value:unknown) => value !== undefined && value !== null && value !== '';
  // Per field: 'ok' when every turn matches, 'mismatch' when any observed value differs, 'missing' when a value was not observed.
  const judge = (field:string, same:(value:unknown)=>boolean) => {
    if (turns.some(item => present(item[field]) && !same(item[field]))) return 'mismatch';
    return turns.every(item => present(item[field])) ? 'ok' : 'missing';
  };
  const model = judge('model', value => matchModel(expected.model, value)), effort = judge('effort', value => value === expected.effort);
  const sandbox = sandboxUnrecorded ? 'missing' : judge('sandboxMode', value => value === expected.sandboxMode);
  const approval = judge('approvalPolicy', value => value === expected.approvalPolicy);
  const settings = sandbox === 'mismatch' || approval === 'mismatch' ? 'mismatch' : sandbox === 'ok' && approval === 'ok' ? 'ok' : 'missing';
  const delegationDetectable = gates.G3 === 'pass', delegated = delegationDetectable && context.delegationObserved === true;
  // The child loads the user's Codex config (MCP servers and so on), which ARC does not control: the claim never exceeds operator-attested.
  const notes = ['user-config-mcp-not-controlled'];
  if (sandboxUnrecorded) notes.push(sandboxNote);
  if (gates.G5 === 'wide') notes.push('writable-root-wider-than-worktree');
  if (!delegationDetectable) notes.push('delegation-not-detectable');
  if (settings === 'mismatch') notes.push('sandbox or approval policy differs from the requested values');
  if (settings === 'missing') notes.push('sandbox or approval policy not observed');
  if (delegated) notes.push('delegation call observed');
  const permissionLevel = settings !== 'ok' || delegated ? 'unverified' : 'operator-attested';
  const claimOf = (state:string, requested:unknown, field:string) => observedClaim(state === 'ok' ? 'runtime-observed' : 'unverified', 'codex-rollout', {requested, observed: context[field] ?? null, ...(state === 'missing' ? {label: 'model_effort_unverified'} : {})});
  const claims = {
    model: claimOf(model, expected.model, 'model'), effort: claimOf(effort, expected.effort, 'effort'),
    permissions: observedClaim(permissionLevel, 'codex-rollout', {details: notes.length ? notes.join('; ') : null, observed: {sandboxMode: context.sandboxMode ?? null, approvalPolicy: context.approvalPolicy ?? null}})
  };
  return {reason: settings === 'mismatch' ? 'permission_scope_mismatch' : model === 'mismatch' || effort === 'mismatch' ? 'model_effort_mismatch' : delegated ? 'delegation_observed' : null, claims};
}

const AUTH = /\b(401|unauthori[sz]ed|not logged in|authentication)\b/i;
const MODEL = /model\b.*\b(not found|not supported|does not exist|unavailable|invalid)\b/i;
const EFFORT = /(effort|reasoning)\b.*\b(invalid|unsupported|not supported)\b/i;
/**
 * Returns null for a successful termination, otherwise the failure class.
 * - terminal: true only when a terminal event was observed (Claude result, Codex turn.completed/turn.failed).
 * - terminalError: true when that terminal event reports an error (Claude result.is_error, Codex turn.failed).
 * - messages: error-source text only: Claude result/error text when is_error is true, Codex turn.failed/error event messages, and stderr.
 *   Never pass assistant output or successful result text; the auth/model/effort patterns would match ordinary prose.
 */
export function classifyFailure({exitCode, signal, terminal, terminalError = false, messages = []}:{exitCode:number|null; signal?:string|null; terminal?:boolean; terminalError?:boolean; messages?:unknown}) {
  if (exitCode === 0 && (signal === null || signal === undefined) && terminal === true && terminalError !== true) return null;
  const lines = (Array.isArray(messages) ? messages : []).filter(message => typeof message === 'string');
  if (lines.some(line => AUTH.test(line))) return 'auth_rejected';
  if (lines.some(line => MODEL.test(line))) return 'model_rejected';
  if (lines.some(line => EFFORT.test(line))) return 'effort_rejected';
  return terminal ? 'execution_failed' : 'invalid_output';
}

// execFile failure: numeric exit status in code, captured stderr.
type GitError=Error&{code?:number|string; stderr?:string};
const gitEnv = () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  return Object.assign(env, {GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0'});
};
const runGit = (cwd:string, args:string[], env = gitEnv()) =>
  execGit(['--no-optional-locks', '--no-pager', '-c', 'core.fsmonitor=false', ...args], {cwd, env, encoding: 'utf8', timeout: 60000, maxBuffer: 256 * 1024 * 1024});
const git = async (cwd:string, args:string[], {allowFailure = false, allowUnsupportedZ = false}:{allowFailure?:boolean; allowUnsupportedZ?:boolean} = {}) => {
  const env = gitEnv();
  if (allowUnsupportedZ) env.LC_ALL = 'C';
  try {
    const {stdout} = await runGit(cwd, args, env);
    return stdout;
  } catch (error) {
    if (allowFailure) return null;
    if (allowUnsupportedZ && (error as GitError).code === 129 && /^error: unknown (?:switch|option) `-?z'(?:\r?\n|$)/.test((error as GitError).stderr!)) return null;
    throw Error(`Git observation failed: ${args[0]}${(error as GitError).code ? ` (${(error as GitError).code})` : ''}`);
  }
};
async function gitExitCode(cwd:string, args:string[]) {
  try {
    await runGit(cwd, args);
    return 0;
  } catch (error) {
    return typeof (error as GitError).code === 'number' ? (error as GitError).code as number : null;
  }
}
const sha256 = (value:string | Uint8Array) => crypto.createHash('sha256').update(value).digest('hex');

/** Resolve the worktree root for a cwd that may be a subdirectory. */
export async function resolveWorktree(cwd:string) {
  const result = spawnGitSync(['--no-pager', 'rev-parse', '--show-toplevel'], {cwd, env: gitEnv(), encoding: 'utf8', timeout: 10000});
  if (result.error || result.status !== 0 || !result.stdout.endsWith('\n')) throw Error('Worktree root unavailable');
  // Git prints C:/dir on Windows; observeCooperativeTarget needs the native form.
  return observeCooperativeTarget(hostPath(result.stdout.slice(0, -1)));
}

const SNAPSHOT_RETRY_DELAYS = [10, 50, 200];

async function retrySnapshotRead<T>(read:() => Promise<T>, delays = SNAPSHOT_RETRY_DELAYS):Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await read(); } catch (error) {
      if (attempt >= delays.length) throw error;
      await wait(delays[attempt]);
    }
  }
}

async function readContentDigest(filename:string) {
  let stat;
  try { stat = await fsp.lstat(filename); } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return sha256('deleted');
    throw error;
  }
  if (stat.isSymbolicLink()) return sha256('link:' + await fsp.readlink(filename));
  if (!stat.isFile()) return sha256('directory');
  return await new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256'), stream = fs.createReadStream(filename);
    stream.on('data', chunk => hash.update(chunk)); stream.on('end', () => resolve(hash.digest('hex'))); stream.on('error', reject);
  });
}

async function contentDigest(filename:string, retries:{available:boolean}) {
  try {
    return await retrySnapshotRead(() => readContentDigest(filename), retries.available ? SNAPSHOT_RETRY_DELAYS : []);
  } catch {
    retries.available = false;
    return sha256('unreadable');
  }
}

const missingTree = (error:NodeJS.ErrnoException) => error.code === 'ENOENT' || error.code === 'ENOTDIR';
const CONTROL_TREE_LIMIT = 1000;
type FileIdentity = {dev: number | bigint; ino: number | bigint};

function sameFileIdentity(a:FileIdentity, b:FileIdentity) {
 return a.dev===b.dev&&a.ino===b.ino;
}

function withFileIdentity<T extends FileIdentity>(stat:T, handle?:{fd:number}, options?:HostOptions) {
 const {dev,ino}=(options?.platform??process.platform)==='win32'&&handle?fstatIdentity(handle.fd,options):stat;
 return Object.assign(stat,{identity:{dev,ino}});
}

async function statNamedFile(filename:string) {
 if(process.platform!=='win32')return withFileIdentity(await fsp.lstat(filename));
 const handle=await openNoFollow(filename,fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
 try{return withFileIdentity(await handle.stat(),handle);}
 finally{await handle.close();}
}

type HostOptions = NonNullable<Parameters<typeof openDirectoryNoFollowSync>[1]> & NonNullable<Parameters<typeof fstatIdentity>[1]>;

// On win32 a directory's identity comes from its open handle as BigInt, never from lstat Numbers.
function statNamedDirectory(filename:string, stat:fs.Stats, options?:HostOptions) {
 const fd=openDirectoryNoFollowSync(filename,options);
 try{return withFileIdentity(stat,{fd},options);}
 finally{fs.closeSync(fd);}
}

const controlStat = (filename:string, options?:HostOptions) => fsp.lstat(filename).then(stat => {
  const win32 = (options?.platform ?? process.platform) === 'win32';
  if (win32 && stat.isDirectory()) return statNamedDirectory(filename, stat, options);
  return process.platform === 'win32' && stat.isFile() ? statNamedFile(filename) : withFileIdentity(stat);
}).catch((error:NodeJS.ErrnoException) => {
  if (missingTree(error)) return null;
  throw error;
});
type ControlStat = ReturnType<typeof withFileIdentity<fs.Stats>>;
const sameControlEntry = (stat:ControlStat, current:ControlStat|null|undefined) =>
  current !== null && current !== undefined && sameFileIdentity(stat.identity, current.identity);
const entryIntact = async (filename:string, stat:ControlStat, options?:HostOptions) => sameControlEntry(stat, await controlStat(filename, options));
const rootIntact = async () => true;

async function controlFileState(filename:string, {project, stat, parentIntact = rootIntact, options}:{project?:(bytes:Buffer)=>string|null; stat?:ControlStat|null; parentIntact?:()=>Promise<boolean>; options?:HostOptions} = {}) {
  let handle, bytes, digest;
  let intact = parentIntact;
  try {
    if (!await parentIntact()) return 'changed';
    stat ??= await controlStat(filename, options);
    if (!stat) return sha256('deleted');
    intact = async () => await parentIntact() && await entryIntact(filename, stat!, options);
    if (!await intact()) return 'changed';
    if (stat.isSymbolicLink()) {
      const target = await fsp.readlink(filename);
      return await intact() ? `symlink:${target}` : 'changed';
    }
    if (!stat.isFile()) return sha256('directory');

    // Refuse a replacement symlink and verify the opened file before reading bytes.
    const {O_RDONLY, O_NONBLOCK} = fs.constants;
    handle = await openNoFollow(filename, O_RDONLY | O_NONBLOCK);
    if (!sameControlEntry(stat, withFileIdentity(await handle.stat(), handle)) || !await intact()) return 'changed';
    if (project) {
      bytes = await handle.readFile() as Buffer;
    } else {
      const hash = crypto.createHash('sha256');
      for await (const chunk of handle.createReadStream({autoClose: false})) hash.update(chunk);
      digest = hash.digest('hex');
    }
    if (!await intact()) return 'changed';
  } catch {
    return await intact().catch(() => true) ? sha256('unreadable') : 'changed';
  } finally {
    if (handle) await handle.close();
  }
  const projection = project ? project(bytes!) : null;
  return projection === null ? `${digest ?? sha256(bytes!)}:${stat.identity.dev}:${stat.identity.ino}` : sha256('projection:' + projection);
}

async function snapshotControlTree(root:string, label:string, options?:HostOptions) {
  const entries = new Map();
  const walk = async (dir:string, prefix:string, stat:ControlStat, parentIntact:()=>Promise<boolean>):Promise<void> => {
    const intact = async () => await parentIntact() && await entryIntact(dir, stat, options);
    const markChanged = () => {
      for (const entry of entries.keys()) if (entry.startsWith(prefix + '/')) entries.delete(entry);
      entries.set(prefix, 'changed');
    };
    if (!await intact()) return markChanged();
    let names;
    try { names = await fsp.readdir(dir); } catch (error) {
      if (missingTree(error as NodeJS.ErrnoException)) return markChanged();
      const stillIntact = prefix === label ? await intact() : await intact().catch(() => true);
      if (!stillIntact) return markChanged();
      if (prefix !== label) {
        entries.set(prefix + '/', 'unreadable');
        return;
      }
      throw error;
    }
    if (!await intact()) return markChanged();
    for (const name of names) {
      if (name.endsWith('.lock')) continue;
      if (!await intact()) return markChanged();
      const filename = path.join(dir, name), entry = `${prefix}/${name}`;
      let state;
      try { state = await controlStat(filename, options); } catch {
        entries.set(entry, sha256('unreadable'));
      }
      if (state?.isDirectory()) {
        entries.set(entry + '/', `directory:${state.identity.dev}:${state.identity.ino}`);
        if (entries.size <= CONTROL_TREE_LIMIT) await walk(filename, entry, state, intact);
      } else if (state) {
        entries.set(entry, await controlFileState(filename, {stat: state, parentIntact: intact, options}));
      }
      if (entries.size > CONTROL_TREE_LIMIT) break;
    }
    if (!await intact()) markChanged();
  };

  const stat = await controlStat(root, options);
  if (!stat) return entries;
  if (!stat.isDirectory()) return new Map([[label, await controlFileState(root, {stat, options})]]);
  await walk(root, label, stat, rootIntact);
  return entries.size > CONTROL_TREE_LIMIT ? new Map([[label, 'overflow']]) : entries;
}

async function snapshotWorktreeControlDirectory(worktree:string, name:string, files:string[], entries:Map<string,string>, options?:HostOptions) {
  const dir = path.join(worktree, name), label = `worktree:${name}/`;
  let stat;
  try { stat = await controlStat(dir, options); } catch {
    entries.set(label, sha256('unreadable'));
    return;
  }
  if (stat && !stat.isDirectory()) {
    entries.set(label, await controlFileState(dir, {stat, options}));
    return;
  }
  const intact = async () => stat ? await entryIntact(dir, stat, options) : (await controlStat(dir, options)) === null;
  const states:string[] = [];
  for (const file of files) {
    states.push(stat ? await controlFileState(path.join(dir, file), {parentIntact: intact, options}) : sha256('deleted'));
  }
  if (!await intact()) entries.set(label, 'changed');
  else files.forEach((file, i) => entries.set(label + file, states[i]));
}

async function extraControlFileState({path: filename, project}:{path:string; project?:(bytes:Buffer)=>string|null}, options?:HostOptions) {
  const parent = path.dirname(filename);
  const stat = await controlStat(parent, options).catch(() => undefined);
  if (stat === undefined) return sha256('unreadable');
  if (!stat) return sha256('deleted');

  const parentIntact = () => entryIntact(parent, stat, options).catch(() => false);
  if (stat.isSymbolicLink()) {
    const target = await fsp.readlink(parent).catch(() => null);
    if (!await parentIntact()) return 'parent-changed';
    return target === null ? sha256('unreadable') : `parent-symlink:${target}`;
  }
  if (!stat.isDirectory()) return 'parent-not-directory';
  const state = await controlFileState(filename, {project, parentIntact, options});
  return await parentIntact() ? state : 'parent-changed';
}

const CLAUDE_SAFE_ALLOW_TOOLS = new Set(['bash', 'read', 'grep', 'glob', 'webfetch', 'websearch']);

function claudeSettingsScopeReason(bytes:Buffer) {
  let settings;
  try { settings = JSON.parse(bytes.toString('utf8')); } catch { return 'invalid JSON'; }
  if (!isObject(settings)) return null;
  if (Object.hasOwn(settings, 'hooks')) return 'hooks';
  if (Object.hasOwn(settings, 'sandbox')) return 'sandbox';
  const {permissions} = settings;
  if (!isObject(permissions)) return null;
  if (permissions.additionalDirectories?.length > 0) return 'permissions.additionalDirectories';
  if (Object.hasOwn(permissions, 'allow')) {
    const {allow} = permissions;
    if (!Array.isArray(allow) || allow.some(rule =>
      typeof rule !== 'string' || !CLAUDE_SAFE_ALLOW_TOOLS.has(rule.split('(', 1)[0].trim().toLowerCase())
    )) return 'permissions.allow';
  }
  if (Object.hasOwn(permissions, 'defaultMode')) return 'permissions.defaultMode';
  return null;
}

/** Check Claude project and local settings before starting a writing bridge. */
export async function claudeProjectSettingsWidenScope(worktree:string) {
  for (const label of ['.claude/settings.json', '.claude/settings.local.json']) {
    let scopeReason;
    const state = await extraControlFileState({path: path.join(worktree, label), project: bytes => {
      scopeReason = claudeSettingsScopeReason(bytes);
      return 'claude-settings-read';
    }}).catch(() => 'unreadable');
    if (state === sha256('deleted')) continue;
    if (state === sha256('projection:claude-settings-read')) {
      if (scopeReason) return `${label}: ${scopeReason}`;
      continue;
    }
    if (state === sha256('directory') || state.startsWith('symlink:')) return `${label}: not a regular file`;
    return `${label}: settings path could not be verified`;
  }
  return null;
}

export async function claudeUserSettingsWidenScope({userHome, claudeHome, io = fsp}:{userHome:string; claudeHome:string; io?:Pick<typeof fsp,'readFile'>}) {
  for (const home of new Set([path.join(userHome, '.claude'), claudeHome])) {
    let settings;
    try {
      settings = JSON.parse(await io.readFile(path.join(home, 'settings.json'), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return true;
    }
    const sandbox = settings?.sandbox;
    if (!isObject(sandbox)) continue;
    if (sandbox.enabled === false ||
        sandbox.allowUnsandboxedCommands === true ||
        Object.hasOwn(sandbox, 'excludedCommands') ||
        (isObject(sandbox.filesystem) && Object.hasOwn(sandbox.filesystem, 'allowWrite')) ||
        (isObject(sandbox.network) && Object.keys(sandbox.network).length > 0)) return true;
  }
  return false;
}

/** Snapshot of selected Git, worktree and optional platform control files. */
export async function snapshotControlFiles({gitCommonDir, gitDir, worktree, extra = []}:{gitCommonDir:string; gitDir:string; worktree:string; extra?:{label:string; path:string; project?:(bytes:Buffer)=>string|null}[]}, options?:HostOptions) {
  if (![gitCommonDir, gitDir, worktree].every(dir => typeof dir === 'string' && path.isAbsolute(dir))) {
    throw Error('Control snapshot requires absolute Git and worktree paths');
  }
  if (!(await fsp.lstat(gitCommonDir)).isDirectory()) throw Error('Git common directory is not a directory');
  const files = [
    {label: 'git:config', path: path.join(gitCommonDir, 'config')},
    {label: 'git:config.worktree', path: path.join(gitDir, 'config.worktree')},
  ];
  const entries = new Map();
  for (const file of files) entries.set(file.label, await controlFileState(file.path, {options}));
  await snapshotWorktreeControlDirectory(worktree, '.claude', ['settings.json', 'settings.local.json'], entries, options);
  await snapshotWorktreeControlDirectory(worktree, '.codex', ['config.toml'], entries, options);
  for (const file of extra) entries.set(file.label, await extraControlFileState(file, options));
  for (const tree of ['hooks', 'info']) {
    for (const [label, state] of await snapshotControlTree(path.join(gitCommonDir, tree), `git:${tree}`, options)) entries.set(label, state);
  }
  return entries;
}

export function allowedPathsCoverControl(allowedPaths:string[]) {
  return allowedPaths.some(entry => {
    const normalized = path.posix.normalize(entry).replace(/\/$/, '').toLowerCase();
    return normalized.startsWith('.git/') || ['.', '.git', '.claude', '.claude/settings.json', '.claude/settings.local.json', '.codex', '.codex/config.toml'].includes(normalized);
  });
}

const realpathOrOriginal = (filename:string) => retrySnapshotRead(() => fsp.realpath(filename)).then(hostPath, () => hostPath(filename));

async function snapshotWorktreeBranches(root:string) {
  const args = ['worktree', 'list', '--porcelain'];
  const nulOutput = await git(root, [...args, '-z'], {allowUnsupportedZ: true});
  const fallback = nulOutput === null;
  const raw = nulOutput ?? await git(root, args) as string;
  const separator = fallback ? '\n' : '\0';
  const recordSeparator = separator.repeat(2);
  if (!raw.endsWith(recordSeparator)) return null;
  const branches = new Map();
  for (const record of raw.slice(0, -recordSeparator.length).split(recordSeparator)) {
    const [header, ...attributes] = record.split(separator);
    const filename = header.slice(9);
    if (!header.startsWith('worktree ') || !path.isAbsolute(filename)) return null;
    let branch;
    let prunable = false;
    for (const attribute of attributes) {
      const ref = /^branch (refs\/heads\/[^ \x00-\x1f\x7f]+)$/.exec(attribute);
      if (ref || attribute === 'detached' || attribute === 'bare') {
        if (branch !== undefined) return null;
        branch = ref ? ref[1] : null;
      } else if (/^prunable(?: |$)/.test(attribute)) {
        prunable = true;
      } else if (!/^HEAD (?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(attribute) &&
                 !/^locked(?: |$)/.test(attribute)) {
        return null;
      }
    }
    if (branch === undefined) return null;
    let resolved: string | null = null;
    try {
      resolved = prunable ? await fsp.realpath(filename) : await retrySnapshotRead(() => fsp.realpath(filename));
    } catch (error) {
      // An unresolved existing path could alias another entry and evade the duplicate check.
      if (!prunable && (!error || !missingTree(error as NodeJS.ErrnoException))) return null;
    }
    if (fallback && !prunable) {
      const stat = resolved && await fsp.stat(resolved).catch(() => null);
      if (!(stat as fs.Stats|null)?.isDirectory()) return null;
    }
    // Git prints C:/dir on Windows; keep resolved and unresolved paths in the same native form.
    const worktree = hostPath(resolved ?? filename);
    if (branches.has(worktree)) return null;
    branches.set(worktree, branch);
  }
  return Object.fromEntries(branches);
}

/** Snapshot of HEAD, branch, refs, registered worktree branches and changed or untracked paths relative to the worktree root. */
export async function snapshotWorktree(worktree:string) {
  const root = await realpathOrOriginal((await git(worktree, ['rev-parse', '--show-toplevel']))!.replace(/\n$/, ''));
  const head = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], {allowFailure: true}))?.trim() || null;
  const branch = (await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], {allowFailure: true}))?.trim() || null;
  const branchRef = (await git(root, ['symbolic-ref', '--quiet', 'HEAD'], {allowFailure: true}))?.trim() || null;
  const refs:Record<string,string> = {};
  for (const line of (await git(root, ['for-each-ref', '--format=%(refname) %(objectname)']))!.split('\n')) {
    const at = line.lastIndexOf(' ');
    if (at > 0) refs[line.slice(0, at)] = line.slice(at + 1);
  }
  const status = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']) as string;
  const tokens = status.split('\0'), entries = new Map();
  const contentRetries = {available: true};
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '') continue;
    const code = token.slice(0, 2), file = token.slice(3);
    entries.set(file, `${code}:${await contentDigest(path.join(root, file), contentRetries)}`);
    if (code.includes('R') || code.includes('C')) { const origin = tokens[++i]; if (origin) entries.set(origin, `${code}:${sha256('deleted')}`); }
  }
  return {head, branch, branchRef, refs, entries, worktreeRoot: root, worktreeBranches: await snapshotWorktreeBranches(root)};
}

function otherWorktreeBranches(before:Snapshot, after:Snapshot) {
  const branches = new Set();
  for (const snapshot of [before, after]) {
    if (typeof snapshot.worktreeRoot !== 'string' || !isObject(snapshot.worktreeBranches) ||
        !Object.hasOwn(snapshot.worktreeBranches, snapshot.worktreeRoot) ||
        snapshot.branchRef === undefined || snapshot.worktreeBranches[snapshot.worktreeRoot] !== snapshot.branchRef) return new Set();
    for (const [root, branch] of Object.entries(snapshot.worktreeBranches)) {
      if (root !== before.worktreeRoot && root !== after.worktreeRoot && branch !== null) branches.add(branch);
    }
  }
  return branches;
}

const allowedBy = (allowedPaths:string[], file:string) => allowedPaths.some((entry:string) => entry.endsWith('/') ? file.startsWith(entry) : file === entry);
export const pathsOverlap = (a:string[], b:string[]) => a.some(file => allowedBy(b, file)) || b.some(file => allowedBy(a, file));
const byPath = (a:{path:string}, b:{path:string}) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
const hasBranchRefs = (before:Snapshot, after:Snapshot) => before.branchRef !== undefined && after.branchRef !== undefined;
const branchChanged = (before:Snapshot, after:Snapshot) => hasBranchRefs(before, after)
  ? before.branchRef !== after.branchRef
  : before.branch !== after.branch;

function branchRefMatchesHeads(before:Snapshot, after:Snapshot) {
  const ref = before.branchRef;
  return typeof ref === 'string' && ref.startsWith('refs/heads/') && ref === after.branchRef &&
    before.refs?.[ref] === before.head && after.refs?.[ref] === after.head;
}

/** Check whether the target branch advanced through a bounded range of allowed commits. */
export async function observeHeadAdvance(root:string, before:Snapshot, after:Snapshot, role:string, allowedPaths:string[]|undefined) {
  const reject = (why:string) => ({state: 'rejected', why});
  try {
    if (branchChanged(before, after)) return reject('branch_switched');
    if (before.head === after.head) return {state: 'none'};
    const detached = hasBranchRefs(before, after) ? before.branchRef === null : !before.branch;
    if (detached) return reject('detached');
    if (!before.head || !after.head) return reject('unborn');
    if (!branchRefMatchesHeads(before, after)) return reject('branch_ref_mismatch');

    const ancestry = await gitExitCode(root, ['merge-base', '--is-ancestor', before.head, after.head]);
    if (ancestry === 1) return reject('not_fast_forward');
    if (ancestry !== 0) return reject('git_failed');

    const range = `${before.head}..${after.head}`;
    if (await git(root, ['rev-list', '--min-parents=2', range])) return reject('merge_commit');
    const count = (await git(root, ['rev-list', '--count', range]))!.trim();
    if (!/^\d+$/.test(count)) return reject('invalid_output');
    const commits = Number(count);
    if (commits > 100) return reject('too_many_commits');

    const rawPaths = await git(root, ['log', '--no-renames', '--name-only', '-z', '--format=', range]) as string;
    if (rawPaths && !rawPaths.endsWith('\0')) return reject('invalid_output');
    const uniquePaths = new Set<string>();
    for (const token of rawPaths.split('\0')) {
      const file = token.replace(/^\n/, '');
      if (!file) continue;
      if (file.includes('\n')) return reject('invalid_output');
      uniquePaths.add(file);
      if (uniquePaths.size > 10000) return reject('too_many_paths');
    }
    const paths = [...uniquePaths].sort();
    const allowed = Array.isArray(allowedPaths) ? allowedPaths : [];
    if (role === 'arc_implementer' || (role === 'arc_tester' && allowed.length)) {
      const outOfScopePaths = paths.filter(file => !allowedBy(allowed, file));
      if (outOfScopePaths.length) return {...reject('out_of_scope'), outOfScopePaths};
    }
    return {state: 'advance', branch: before.branchRef, commits, paths};
  } catch {
    return reject('git_failed');
  }
}

/**
 * A verified target branch fast-forward, remote-tracking ref changes, new
 * tags, refs checked out by other registered worktrees and changes to
 * git:info/refs are tolerated and returned separately from violations.
 * Other HEAD changes and branch switches are violations.
 * Any other ref creation, deletion or movement is a violation.
 * Implementer and Tester may change only allowedPaths in the worktree; with an
 * empty or missing list they may change no worktree paths. Fast-forward
 * commit paths must stay within allowedPaths for Implementer and for Tester with a
 * non-empty list; Tester with an empty or missing list, like read-only roles, may
 * land a verified fast-forward touching any path.
 * Read-only roles may change no worktree paths beyond verified fast-forward
 * commits. Ordinary worktree snapshots omit Git-ignored paths. Control files
 * are compared regardless of role and allowedPaths.
 */
export function detectViolations({role, allowedPaths, before, after, headAdvance, otherOwners = []}:{role:string; allowedPaths?:string[]; before:Snapshot; after:Snapshot; headAdvance?:HeadAdvance; otherOwners?:{dispatchId:string; allowedPaths:string[]}[]}) {
  const branchSwitched = branchChanged(before, after);
  const headMoved = before.head !== after.head;
  const targetBranch = before.branchRef;
  const acceptedAdvance = !branchSwitched && headMoved && headAdvance?.state === 'advance' &&
    headAdvance.branch === targetBranch && Array.isArray(headAdvance.paths) && branchRefMatchesHeads(before, after);
  const headChanged = branchSwitched || (headMoved && !acceptedAdvance);
  const refsBefore = before.refs ?? {}, refsAfter = after.refs ?? {};
  const otherBranches = otherWorktreeBranches(before, after);
  const toleratedRefs = [];
  let refsChanged = false;
  for (const name of new Set([...Object.keys(refsBefore), ...Object.keys(refsAfter)])) {
    if (refsBefore[name] === refsAfter[name]) continue;
    if (name === targetBranch) {
      if (acceptedAdvance) toleratedRefs.push(name);
      else refsChanged = true;
    } else if (name.startsWith('refs/remotes/') || (name.startsWith('refs/tags/') && !Object.hasOwn(refsBefore, name)) ||
               (name.startsWith('refs/heads/') && otherBranches.has(name))) {
      toleratedRefs.push(name);
    } else {
      refsChanged = true;
    }
  }
  const allowed = (role === 'arc_implementer' || role === 'arc_tester') && Array.isArray(allowedPaths) ? allowedPaths : [];
  const changed = new Set();
  const attributedPaths = [];
  for (const file of new Set([...before.entries.keys(), ...after.entries.keys()])) {
    if (before.entries.get(file) === after.entries.get(file) || allowedBy(allowed, file)) continue;
    const owners = otherOwners.filter(owner => allowedBy(owner.allowedPaths, file)).map(owner => owner.dispatchId).sort();
    if (owners.length) attributedPaths.push({path: file, owners});
    else changed.add(file);
  }
  if (headAdvance?.state === 'rejected') {
    for (const file of headAdvance.outOfScopePaths ?? []) changed.add(file);
  }
  const changedPaths = [...changed].sort();
  const controlBefore = before.control ?? new Map(), controlAfter = after.control ?? new Map();
  const controlChanged = [], toleratedControl = [];
  for (const label of new Set([...controlBefore.keys(), ...controlAfter.keys()])) {
    if (controlBefore.get(label) === controlAfter.get(label)) continue;
    if (label === 'git:info/refs') toleratedControl.push(label);
    else controlChanged.push(label);
  }
  const reason = headChanged || refsChanged || changedPaths.length || controlChanged.length ? 'permission_violation_observed' : null;
  const toleratedCommitPaths = acceptedAdvance ? [...headAdvance!.paths!].sort() : [];
  return {reason, changedPaths, headChanged, refsChanged, controlChanged: controlChanged.sort(), toleratedRefs: toleratedRefs.sort(), toleratedControl, toleratedCommitPaths, attributedPaths: attributedPaths.sort(byPath)};
}

export function toleratedRecord({toleratedRefs = [], toleratedControl = [], toleratedCommitPaths = [], attributedPaths = []}:{toleratedRefs?:string[]; toleratedControl?:string[]; toleratedCommitPaths?:string[]; attributedPaths?:{path:string; owners:string[]}[]} = {}) {
  const record:{refs?:string[]; control?:string[]; commitPaths?:string[]; attributed?:{path:string; owners:string[]}[]; truncated?:boolean} = {};
  for (const [key, names] of [['refs', toleratedRefs], ['control', toleratedControl], ['commitPaths', toleratedCommitPaths]] as const) {
    if (!names.length) continue;
    record[key] = [...names].sort().slice(0, 100);
    if (names.length > 100) record.truncated = true;
  }
  if (attributedPaths.length) record.attributed = [...attributedPaths].sort(byPath).slice(0, 100);
  if (attributedPaths.length > 100) record.truncated = true;
  return Object.keys(record).length ? record : null;
}
