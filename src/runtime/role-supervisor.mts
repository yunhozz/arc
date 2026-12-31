import {JOB_NAME_CONFLICT_EXIT, LAUNCHER_EXIT, createJobName, currentOwner, isOwnedByCurrentUser, jobOpen, jobProcessIds, jobTerminate, launcherInvocation, mkdirPrivate, openDirectoryNoFollowSync, openNoFollow, openNoFollowSync, processTable, replaceFile, replaceFileSync, resolveRuntimeExecutable} from './host-native.mjs';
// Detached supervisor for bridge dispatches: the only code that starts a bridge child CLI.
// It records state transitions under the routing lock, observes the child stream, enforces timeout/cancel, and writes the terminal state only after the child's exit is observed.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile, spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {GROK_CONTRACT, normalizeGrokStreamEvent, evaluateGrokObservation} from './grok-stream.mjs';
import {GROK_SANDBOX_RELATIVE, grokSandboxProfileName, renderGrokSandboxProfile, grokProfileCovered, inspectGrokProfileSlot, checkGrokHome, createGrokSandboxProfile, verifyGrokSandboxProfile, removeGrokSandboxProfile, grokEventsBaseline, readGrokProfileApplied, grokConfigSecurityProjection} from './grok-sandbox.mjs';
import {GEMINI_CONTRACT, normalizeGeminiStreamEvent, evaluateGeminiObservation} from './gemini-stream.mjs';
import {CODEX_PROFILE_SANDBOX_TYPE, CODEX_WINDOWS_DENY_CREDENTIALS, CODEX_WINDOWS_SANDBOX_TYPES, DEFAULT_POLICY, DESCENDANT_LIMIT, DESCENDANT_SAMPLE_MS, WINDOWS_SANDBOX_HOLD_CODES, reason, bridgeGateReasons} from './role-dispatch-policy.mjs';
import {readLease, writeLease, writeHeartbeat, cancelRequested, dispatchDirectory, TERMINAL_STATES, listLeases, readWorktreeRecord, worktreeWriters} from './role-dispatch-store.mjs';
import {withRoutingLock, readActivation, resolveRuntimeHomes, windowsSandboxFailure} from './role-routing.mjs';
import {checkWindowsCommandLine, resolveLocalCli, localCliEnvironment} from './local-cli.mjs';
import {parseCompositeProfile, buildBridgeArgs, argsDigest, ROLE_BRIDGE_PERMISSIONS, bridgeTools, claudeReviewFolder, codexConfigHasMcpServer, platformSandboxHold, windowsSandboxRequest, withoutBash} from './role-bridge-args.mjs';
import {createLineParser, normalizeClaudeStreamEvent, normalizeCodexStreamEvent, eventRecord, evaluateClaudeInit, evaluateCodexContext, readClaudeTranscriptEffort, readCodexTurnContext, classifyFailure, snapshotWorktree, snapshotControlFiles, observeHeadAdvance, detectViolations, toleratedRecord, allowedPathsCoverControl, claudeProjectSettingsWidenScope, resolveWorktree} from './role-observe.mjs';
import {getPlatform, routingProfileFile, runtimeRegistryOf} from './platform-registry.mjs';
import {COMMAND_SERVER_NAME, COMMAND_TOOL_NAME} from './sandbox-command-server.mjs';
import {buildToolContext, collectEvidence, createScratch, hasRetainedCleanup, prepareToolchainScratch, removeScratch, toolAccessPreflight, toolAccessReasons, TOOL_ACCESS_ADAPTERS} from './tool-access.mjs';
import {hostDirFor, startHostService, writeServicesFile as writePosixServicesFile} from './host-service.mjs';
import {isUiRole, parseUiEvidenceBlock, uiEvidenceProblems, uiSurfacesOf} from './ui-evidence.mjs';
import {copyUiSkills, loadUiSkills, removeLeftoverUiSkills, removeUiSkills} from './ui-skills.mjs';
import type {UiProblem} from './ui-evidence.mjs';
import type {UiSkillsCopy} from './ui-skills.mjs';
import type {ChildProcessByStdio} from 'node:child_process';
import type {Readable, Writable} from 'node:stream';
import type {PlatformRegistry} from './platform-registry.mjs';
import type {RoutingPolicy} from './role-dispatch-policy.mjs';
import type {LocalCliContext} from './local-cli.mjs';
import type {WorktreeTarget} from './role-observe.mjs';
import type {CommandPolicy} from './sandbox-command-server.mjs';
import type {ToolContext} from './tool-access.mjs';
import type {WindowsSandboxRequest} from './role-bridge-args.mjs';
import type {Lease} from './role-dispatch-store.mjs';
import type {RoutingError, RuntimeHomes, WindowsSandboxOption} from './role-routing.mjs';

// Dispatch lease, routing config, platform CLI stream event and observation state JSON; the stream observers and the lease store validate the fields before use.
type Dict=Record<string,any>;
type ProcessEntry={pid:number;ppid:number;pgid:number;startTime:string;uid?:number};
type ProcessTable=Map<number,ProcessEntry>;
type DescendantStats={observed:number;reaped:number;survived:number;truncated:boolean};
type Identity={dev:number;ino:number};
type SupervisorTarget=WorktreeTarget&{realpath:string;gitCommonDir:string;gitDir:string};
type ProcessIdentity={pid:number;startTime:string};
type SupervisorChild=ChildProcessByStdio<Writable,Readable,Readable>;
type Exit={code:number|null;signal:NodeJS.Signals|null;spawnError?:boolean;unobserved?:boolean};
type OwnershipOptions = Parameters<typeof createScratch>[1];
type HostOptions = NonNullable<Parameters<typeof processTable>[0]>;
type ScratchIo={create:typeof createScratch;collect:typeof collectEvidence;remove:typeof removeScratch;prepare:typeof prepareToolchainScratch};
type HostServiceIo=NonNullable<Parameters<typeof startHostService>[0]['io']>&{start?:typeof startHostService};
type HostServiceRecord={id:string;started:boolean;endpoint:object|null;client?:object;stop?:()=>Promise<string>;cleanup?:string};
type SupervisorOptions={codexHome:string;dispatchId:string;cwd:string;userHome:string;env?:NodeJS.ProcessEnv;policy?:RoutingPolicy;heartbeatMs?:number;graceMs?:number;descendantSampleMs?:number;descendantLimit?:number;sampleProcesses?:()=>Promise<ProcessEntry[]|null>;stopSignal?:AbortSignal;eventsMaxBytes?:number;codexWaitMs?:number;lockRetryMs?:number;lockDeadlineMs?:number;scratchIo?:Partial<ScratchIo>;hostServiceIo?:HostServiceIo;runtimePlatforms?:PlatformRegistry;supervisorImplementations?:Map<string,SupervisorImplementation>;observeToolContext?:(toolContext:ToolContext|null)=>void;killProcess?:typeof process.kill;signalGroup?:typeof process.kill;afterSpawn?:(child:SupervisorChild)=>unknown;timeoutMs?:number;hostOs?:NodeJS.Platform;native?:HostOptions['native'];spawn?:typeof spawn;resolveLauncher?:()=>string;windowsSandbox?:WindowsSandboxOption};
type ObserveOptions={state:Dict;invocation:Dict;homes:RuntimeHomes;requested:Dict;terminalClaim:Dict;lease:Lease;readContext:()=>ReturnType<typeof readCodexTurnContext>;policy:RoutingPolicy};
type SupervisorImplementation={resume?:string;normalize:(raw:Dict)=>Dict|null|undefined;observe:(options:ObserveOptions)=>Promise<Dict>;resultPath:(state:Dict,resultFile:string)=>Promise<string|null>;session:(state:Dict)=>string|null|undefined};

const sleep = (ms:number) => new Promise(resolve => setTimeout(resolve, ms));
const sha256 = (bytes:Buffer) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const STDERR_LIMIT = 65536;
const execFileAsync = promisify(execFile);

const CLI_ERROR_READ = 8192, CLI_ERROR_LIMIT = 2048, REDACTED = '[redacted]';
const SECRET_NAME = '(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH)';
// ANSI sequences and every control character except the line feed.
const CONTROL = String.raw`(?:\x1b\[[0-?]*[ -/]*[@-~]|\x9b[0-?]+[ -/]*[@-~]|\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|[\x00-\x09\x0b-\x1f\x7f-\x9f])`;
const QUOTED = String.raw`(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\+["'][\s\S]*?\\+["'])[^\s,;}\])]*`;
const INDENTED = String.raw`(?:\n[ \t]+[^\n]*)+`;
const SECRET_VALUE = String.raw`${QUOTED}|-----BEGIN[\s\S]*?(?:-----END[^\n]*|$)|[\[{|>][+-]?[ \t]*${INDENTED}`;
const NAMED = String.raw`${SECRET_NAME}[\w.-]{0,64}\\*["']?\]?[ \t]*`;
const SECRET_FORMS:[RegExp, string][] = [
  [/pair-[0-9a-f]{12}\.[\w-]+/g, REDACTED],
  [/(:(?:\\?\/){2})[^\s\/]*@/g, `$1${REDACTED}@`],
  [/(:(?:\\?\/){2}[^\s?]*\?)\S+/g, `$1${REDACTED}`],
  [new RegExp(String.raw`((?:Bearer|Basic)[\s:=]+)(?:${QUOTED}|\S+)`, 'gi'), `$1${REDACTED}`],
  [new RegExp(String.raw`(${NAMED}(?:=>|:=|=)[ \t]*)(?:${SECRET_VALUE}|(?:["'{]|\[(?!redacted\]))[^\n]*|\S+)`, 'gi'), `$1${REDACTED}`],
  // A header or YAML value has spaces, so it ends with its line. "::" is a module path.
  [new RegExp(String.raw`(${NAMED}:(?!:)[ \t]*)(?:${SECRET_VALUE}|${INDENTED}|[^\n]+)`, 'gi'), `$1${REDACTED}`],
  [/(?<![A-Za-z0-9])sk-[\w-]+|sk-[\w-]{16,}/g, REDACTED]
];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const withoutControls = (text:string) => text.replace(new RegExp(CONTROL, 'g'), sequence => /[\t\r]/.test(sequence) ? ' ' : '');

function secretValues(env:NodeJS.ProcessEnv) {
  const values = Object.entries(env).flatMap(([name, value]) => value && new RegExp(SECRET_NAME, 'i').test(name)
    ? [value, ...value.split(/[\r\n]+/), JSON.stringify(value).slice(1, -1)] : []);
  // The longest value first, so that a shorter one inside it does not leave the rest.
  return [...new Set(values.flatMap(value => [value, withoutControls(value)]))].filter(value => value.length >= 8).sort((a, b) => b.length - a.length);
}

function redact(raw:string, values:string[]) {
  const known = (text:string) => values.reduce((result, value) => result.replaceAll(value, REDACTED), text);
  // Removing control characters may cut a known value, and only then may the parts of a split secret match a form.
  return SECRET_FORMS.reduce((result, [form, replacement]) => result.replace(form, replacement), known(withoutControls(known(raw))))
    .replace(/[A-Za-z0-9_+=-]{32,}/g, run => UUID.test(run) ? run : REDACTED);
}

/** The end of a failed CLI's stderr for record.json, without what looks like a secret. */
function cliErrorOf(tail:Buffer, truncated:boolean, env:NodeJS.ProcessEnv):{cliError?:string} {
  try {
    const values = secretValues(env);
    let text = tail.toString('utf8');
    if (truncated) {
      const lineEnd = text.indexOf('\n');
      if (lineEnd < 0) return {};
      text = redact(text.slice(lineEnd + 1), values);
      // A value may go on after the cut line without its name. So the first half is only context, and the kept end is what both texts share.
      const half = redact(tail.subarray(tail.length >> 1).toString('utf8'), values);
      let kept = 0;
      while (kept < half.length && kept < text.length && half.at(-1 - kept) === text.at(-1 - kept)) kept += 1;
      text = text.slice(text.length - kept);
    } else text = redact(text, values);
    const bytes = Buffer.from(text.trim());
    let cut = Math.max(0, bytes.length - CLI_ERROR_LIMIT);
    while (cut > 0 && (bytes[cut]! & 0xc0) === 0x80) cut += 1;
    const cliError = bytes.subarray(cut).toString('utf8').trim();
    return cliError ? {cliError} : {};
  } catch { return {}; }
}

export const SUPERVISOR_IMPLEMENTATIONS = new Map<string,SupervisorImplementation>([
  ['claude', {
    normalize: normalizeClaudeStreamEvent,
    async observe({state, invocation, homes, requested, terminalClaim, lease}:ObserveOptions) {
      const evaluation = state.initEval ?? evaluateClaudeInit({init: null, expected: invocation.expected});
      const observed = await readClaudeTranscriptEffort({claudeHome: homes.claude, sessionId: state.init?.sessionId});
      const effort = observed === null ? {level: 'unverified', source: 'none', requested: requested.effort, observed: null, label: 'model_effort_unverified'}
        : {level: observed === requested.effort ? 'runtime-observed' : 'unverified', source: 'claude-transcript', requested: requested.effort, observed};
      return {claims: {...evaluation.claims, effort, terminal: terminalClaim}, effortMismatch: observed !== null && observed !== requested.effort, sessionId: state.init?.sessionId ?? lease.sessionId};
    },
    async resultPath(state:Dict, resultFile:string) {
      if (state.terminal && !state.terminalError && typeof state.resultText === 'string') { await fsp.writeFile(resultFile, state.resultText, {mode: 0o600}); return resultFile; }
      return null;
    },
    session: (state:Dict) => state.init?.sessionId,
  }],
  ['gemini', {
    resume: 'off',
    normalize: normalizeGeminiStreamEvent,
    async observe({state, invocation, terminalClaim, lease}:ObserveOptions) {
      const evaluation = evaluateGeminiObservation({state, expected: invocation.expected, sessionId: lease.sessionId});
      return {...evaluation, claims: {...evaluation.claims, terminal: terminalClaim}, effortMismatch: false, sessionId: lease.sessionId};
    },
    async resultPath(state:Dict, resultFile:string) {
      if (!state.terminal || state.terminalError || typeof state.resultText !== 'string' || !state.resultText.trim()) return null;
      await fsp.writeFile(resultFile, state.resultText, {mode: 0o600}); return resultFile;
    },
    session: (state:Dict) => state.geminiSessionId ?? state.init?.sessionId,
  }],
  ['grok', {
    resume: 'off',
    normalize: normalizeGrokStreamEvent,
    async observe({state, invocation, terminalClaim, lease}:ObserveOptions) {
      const evaluation = evaluateGrokObservation({state, expected: invocation.expected, sessionId: lease.sessionId});
      return {...evaluation, claims: {...evaluation.claims, terminal: terminalClaim}, effortMismatch: false, sessionId: lease.sessionId};
    },
    async resultPath(state:Dict, resultFile:string) {
      if (!state.terminal || state.terminalError || typeof state.resultText !== 'string' || !state.resultText.trim()) return null;
      await fsp.writeFile(resultFile, state.resultText, {mode: 0o600}); return resultFile;
    },
    session: (state:Dict) => state.grokSessionId,
  }],
  ['codex', {
    normalize: normalizeCodexStreamEvent,
    async observe({state, invocation, readContext, policy, terminalClaim, lease}:ObserveOptions) {
      let finalContext = null;
      if (state.threadId) finalContext = await readContext().catch(() => null);
      const evaluation = finalContext ? evaluateCodexContext({context: finalContext, expected: invocation.expected, policy}) : state.codexEval ?? evaluateCodexContext({context: null, expected: invocation.expected, policy});
      return {claims: {identity: state.threadId ? {level: 'runtime-observed', source: 'codex-stream-thread', observed: state.threadId} : {level: 'unverified', source: 'none'}, ...evaluation.claims, terminal: terminalClaim}, reason: evaluation.reason, effortMismatch: false, sessionId: state.threadId ?? lease.sessionId};
    },
    async resultPath(state:Dict, resultFile:string) { return fs.existsSync(resultFile) ? resultFile : null; },
    session: (state:Dict) => state.threadId,
  }],
]);
export const SUPERVISOR_PLATFORM_IDS = Object.freeze([...SUPERVISOR_IMPLEMENTATIONS.keys()]);

const normalizePsWhitespace = (value:string) => value.trim().replace(/\s+/g, ' ');

/** `ps -o lstart=` start time (win32: FILETIME decimal string from the process table); used with the pid to tell a live process from a reused pid. Null when the source is unavailable, the pid is gone or the start time is unknown. */
export function processStartTime(pid:number, options?:HostOptions) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if ((options?.platform ?? process.platform) === 'win32') {
    try { return processTable(options).find(row => row.pid === pid)?.startTime ?? null; } catch { return null; }
  }
  const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], {encoding: 'utf8', env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C'}, timeout: 5000});
  if (result.error || result.status !== 0) return null;
  return normalizePsWhitespace(result.stdout) || null;
}
export function processAlive({pid, startTime}:{pid:number;startTime:string} = {} as {pid:number;startTime:string}, options?:HostOptions) {
  const current = processStartTime(pid, options);
  return current !== null && current === startTime;
}

const LSTART = /[A-Z][a-z]{2} [A-Z][a-z]{2} [1-9]\d? \d{2}:\d{2}:\d{2} \d{4}/;
const PROCESS_ROW = new RegExp(`^(\\d+) (\\d+) (\\d+) (${LSTART.source})(?: (\\d+) ([A-Za-z]\\S*))?$`);
const validPid = (pid:number|undefined):pid is number => Number.isInteger(pid) && pid! > 0 && pid! <= 0x7fffffff;
const sameStart = (row:ProcessEntry|null|undefined, entry:{startTime:string}):row is ProcessEntry => row?.startTime === entry.startTime;
const processEntry = ({pid, ppid, pgid, startTime}:ProcessEntry) => ({pid, ppid, pgid, startTime});

export function parseProcessTable(stdout:string) {
  const entries:ProcessEntry[] = [];
  for (const line of stdout.split('\n')) {
    const match = PROCESS_ROW.exec(normalizePsWhitespace(line));
    if (!match) continue;
    const [, pid, ppid, pgid, startTime, uid, stat] = match;
    const entry = {pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), startTime};
    if (!validPid(entry.pid) || (entry.ppid !== 0 && !validPid(entry.ppid)) || !validPid(entry.pgid)) continue;
    if (stat?.startsWith('Z')) continue;
    entries.push(uid === undefined ? entry : {...entry, uid: Number(uid)});
  }
  return entries;
}

export async function sampleProcessTable({timeoutMs = 5000}:{timeoutMs?:number} = {}) {
  try {
    const {stdout} = await execFileAsync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,lstart=,uid=,stat='], {
      encoding: 'utf8', env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C'}, timeout: timeoutMs,
    });
    return parseProcessTable(stdout);
  } catch { return null; }
}

function supervisorLineage(byPid:ProcessTable, selfPid:number) {
  const excluded = new Set([selfPid]);
  let parent:number|undefined = byPid.get(selfPid)?.ppid ?? (selfPid === process.pid ? process.ppid : 0);
  while (validPid(parent) && !excluded.has(parent)) {
    excluded.add(parent);
    parent = byPid.get(parent)?.ppid;
  }
  return excluded;
}

export function createDescendantTracker({rootPid, rootPgid, selfPid, limit = DESCENDANT_LIMIT}:{rootPid:number;rootPgid:number;selfPid:number;limit?:number}) {
  const tracked:ProcessTable = new Map();
  let root:ProcessEntry|undefined, truncated = false;
  const entries = () => [...tracked.values()];
  return {
    get rootStartTime() { return root?.startTime; },
    get truncated() { return truncated; },
    entries,
    escaped: () => entries().filter(entry => entry.pgid !== rootPgid),
    update(table:ProcessEntry[]) {
      const byPid:ProcessTable = new Map(table.map((entry):[number, ProcessEntry] => [entry.pid, entry]));
      const excluded = supervisorLineage(byPid, selfPid);
      const currentRoot = byPid.get(rootPid);
      const rootInPlace = currentRoot?.ppid === selfPid && currentRoot.pgid === rootPgid;
      if (!root && rootInPlace) root = processEntry(currentRoot!);
      const children = new Map<number, ProcessEntry[]>();
      for (const entry of table) {
        if (excluded.has(entry.pid) || entry.pid === rootPid) continue;
        if (!children.has(entry.ppid)) children.set(entry.ppid, []);
        children.get(entry.ppid)!.push(entry);
      }
      // Seed the walk only with identities still present in this sample.
      const parents:number[] = [];
      if (root && rootInPlace && sameStart(currentRoot, root)) parents.push(rootPid);
      for (const entry of tracked.values()) {
        const current = byPid.get(entry.pid);
        if (excluded.has(entry.pid) || !sameStart(current, entry)) {
          tracked.delete(entry.pid);
          continue;
        }
        tracked.set(entry.pid, processEntry(current));
        parents.push(entry.pid);
      }
      for (const parent of parents) {
        for (const entry of children.get(parent) ?? []) {
          if (tracked.has(entry.pid)) continue;
          if (tracked.size >= limit) { truncated = true; continue; }
          tracked.set(entry.pid, processEntry(entry));
          parents.push(entry.pid);
        }
      }
    },
  };
}

export async function reapDescendants(entries:ProcessEntry[], {sample = sampleProcessTable, kill = process.kill, graceMs = DEFAULT_POLICY.cancelGraceMs, timeoutMs = 500, truncated = false}:{sample?:()=>Promise<ProcessEntry[]|null>;kill?:typeof process.kill;graceMs?:number;timeoutMs?:number;truncated?:boolean} = {}) {
  const observed = entries.length, denied = new Set<number>();
  const uid = currentOwner();
  const readSample = async () => {
    try {
      const table = await sample();
      return Array.isArray(table) ? new Map(table.map((entry):[number, ProcessEntry] => [entry.pid, entry])) : null;
    } catch { return null; }
  };
  const signal = (targets:ProcessEntry[], table:ProcessTable, name:NodeJS.Signals) => {
    const excluded = supervisorLineage(table, process.pid);
    const eligible:ProcessEntry[] = [];
    const send = (target:number) => {
      try { kill(target, name); }
      catch (error) {
        // A group error does not identify which members are still alive.
        if (target > 0 && (error as NodeJS.ErrnoException).code === 'EPERM') denied.add(target);
      }
    };
    for (const entry of targets) {
      const {pid} = entry, current = table.get(pid);
      if (!sameStart(current, entry) || denied.has(pid)) continue;
      if (pid <= 1 || excluded.has(pid) || (current.uid !== undefined && current.uid !== uid)) {
        denied.add(pid);
        continue;
      }
      eligible.push(entry);
      send(pid);
    }
    const eligiblePids = new Set(eligible.map(entry => entry.pid));
    const blockedGroups = new Set();
    for (const member of table.values()) {
      if (!eligiblePids.has(member.pid) || denied.has(member.pid)) blockedGroups.add(member.pgid);
    }
    for (const {pid, pgid} of eligible) {
      if (pgid === pid && table.get(pid)!.pgid === pid && !blockedGroups.has(pid)) send(-pid);
    }
  };
  const summary = (survived:number) => ({observed, reaped: observed - survived, survived, truncated});
  if (!observed) return summary(0);
  let table = await readSample();
  if (!table) return summary(observed);
  let remaining = entries.filter(entry => sameStart(table!.get(entry.pid), entry));
  signal(remaining, table, 'SIGTERM');
  if (!remaining.some(entry => !denied.has(entry.pid))) return summary(denied.size);
  if (graceMs > 0) await sleep(graceMs);
  table = await readSample();
  if (!table) return summary(remaining.length);
  remaining = remaining.filter(entry => denied.has(entry.pid) || sameStart(table!.get(entry.pid), entry));
  signal(remaining, table, 'SIGKILL');
  const deadline = Date.now() + timeoutMs;
  while (remaining.some(entry => !denied.has(entry.pid))) {
    table = await readSample();
    if (!table) break;
    remaining = remaining.filter(entry => denied.has(entry.pid) || sameStart(table!.get(entry.pid), entry));
    const wait = deadline - Date.now();
    if (wait <= 0 || !remaining.some(entry => !denied.has(entry.pid))) break;
    await sleep(Math.min(25, wait));
  }
  return summary(remaining.length);
}

const DESCENDANTS_FILE = 'descendants.json';
const DESCENDANT_START = new RegExp(`^${LSTART.source}$`);
export const descendantRecord = (stats:DescendantStats|null|undefined) => stats && (stats.observed > 0 || stats.truncated) ? {escapedDescendants: stats} : {};

export async function reapRecordedDescendants(artifactDir:string, lease:Lease, options?:Parameters<typeof reapDescendants>[1]) {
  let file:Awaited<ReturnType<typeof openNoFollow>>|undefined;
  try {
    file = await openNoFollow(path.join(artifactDir, DESCENDANTS_FILE), fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || !fileOwnedByCurrentUser(stat, file.fd) || stat.size > 65536) return {};
    const snapshot = JSON.parse(await file.readFile('utf8') as string);
    const {version, dispatchId, segment, rootPid, rootPgid, rootStartTime, truncated, entries} = snapshot;
    // Bind the snapshot to its lease. Tampering by a user with the same UID is outside this boundary.
    if (Object.keys(snapshot).length !== 8 || version !== 1 || dispatchId !== lease.dispatchId || segment !== (lease.segment ?? 0) || !validPid(rootPid) || rootPid !== lease.child?.pid || rootPgid !== rootPid) return {};
    const recordedStart = typeof rootStartTime === 'string' ? normalizePsWhitespace(rootStartTime) : '';
    const leaseStart = lease.child?.startTime;
    if (!DESCENDANT_START.test(recordedStart) || typeof leaseStart !== 'string' || recordedStart !== normalizePsWhitespace(leaseStart)) return {};
    if (typeof truncated !== 'boolean' || !Array.isArray(entries) || entries.length > DESCENDANT_LIMIT) return {};
    const seen = new Set([rootPid]);
    for (const entry of entries) {
      if (!entry || Object.keys(entry).length !== 4 || !validPid(entry.pid) || entry.pid <= 1 || seen.has(entry.pid) || !validPid(entry.ppid) || !validPid(entry.pgid) || typeof entry.startTime !== 'string' || !DESCENDANT_START.test(entry.startTime)) return {};
      seen.add(entry.pid);
    }
    return descendantRecord(await reapDescendants(entries.filter((entry:ProcessEntry) => entry.pgid !== rootPgid), {...options, truncated}));
  } catch { return {}; }
  finally { await file?.close().catch(() => {}); }
}

function fileOwnedByCurrentUser(stat:fs.Stats, fd:number, owner?:number|string, options?:OwnershipOptions) {
  return (options?.platform ?? process.platform) === 'win32' ? isOwnedByCurrentUser(fd, options) : stat.uid === (owner ?? currentOwner());
}

function directoryOwnedByCurrentUser(directory:string, stat:fs.Stats, owner?:number|string, options?:OwnershipOptions) {
  if (!stat.isDirectory()) return false;
  if ((options?.platform ?? process.platform) !== 'win32') return stat.uid === (owner ?? currentOwner());
  const fd = openDirectoryNoFollowSync(directory, options);
  try {
    const opened = fs.fstatSync(fd);
    return opened.dev === stat.dev && opened.ino === stat.ino && isOwnedByCurrentUser(fd, options);
  } finally { fs.closeSync(fd); }
}

const CREATE_PRIVATE_FILE = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL;

export async function writeServicesFile(scratch:string, records:Parameters<typeof writePosixServicesFile>[1]) {
  if (process.platform !== 'win32') return writePosixServicesFile(scratch, records);
  const endpoints = Object.fromEntries(records.map(({id, endpoint, client}) => [
    id, client ? {...endpoint, client} : endpoint,
  ]));
  const file = await openNoFollow(path.join(scratch, 'services.json'), CREATE_PRIVATE_FILE, 0o600);
  try { await file.writeFile(JSON.stringify(endpoints) + '\n'); }
  finally { await file.close(); }
}

const HOST_SERVICES_FILE = 'host-services.json';
const HOST_SERVICES_MAX_BYTES = 16384;
const dirIdentity = ({dev, ino}:Identity) => ({dev, ino});
const hasKeys = (value:unknown, keys:string[]) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const validDirIdentity = (value:Dict) => hasKeys(value, ['dev', 'ino']) && Number.isSafeInteger(value.dev)
  && Number.isSafeInteger(value.ino) && value.ino > 0;

function writePrivateFileAtomic(filename:string, bytes:string) {
  const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
  try {
    if (process.platform === 'win32') {
      const fd = openNoFollowSync(temporary, CREATE_PRIVATE_FILE, 0o600);
      try { fs.writeFileSync(fd, bytes); }
      finally { fs.closeSync(fd); }
    } else {
      fs.writeFileSync(temporary, bytes, {mode: 0o600, flag: 'wx'});
    }
    replaceFileSync(temporary, filename);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
}

export function writeHostServicesSnapshot(artifactDir:string, snapshot:Dict) {
  writePrivateFileAtomic(path.join(artifactDir, HOST_SERVICES_FILE), JSON.stringify(snapshot) + '\n');
}

const JOB_FILE = 'job.json';
const JOB_MAX_BYTES = 4096;
const JOB_NAME = /^Local\\arc-job-[^\\/\s]{8}-[0-9a-f]{16}$/;
const FILETIME_TEXT = /^\d{1,20}$/;
type JobRecord = {version:1;dispatchId:string;segment:number;kind:'child'|'supervisor';jobName:string;launcherPid:number|null;launcherStartTime:string|null};

/** win32 only: records the Job name (J64) so a later cleanup can open the Job without guessing. */
export function writeJobRecord(artifactDir:string, record:JobRecord) {
  writePrivateFileAtomic(path.join(artifactDir, JOB_FILE), JSON.stringify(record) + '\n');
}

/** Reads job.json through an opened descriptor and returns it only when every field is well formed and bound to the lease. */
export async function readJobRecord(artifactDir:string, lease:{dispatchId:string;segment?:number}):Promise<JobRecord|null> {
  let file:Awaited<ReturnType<typeof openNoFollow>>|undefined;
  try {
    file = await openNoFollow(path.join(artifactDir, JOB_FILE), fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || !fileOwnedByCurrentUser(stat, file.fd) || stat.size > JOB_MAX_BYTES) return null;
    const bytes = Buffer.alloc(JOB_MAX_BYTES + 1);
    const {bytesRead} = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size) return null;
    const record = JSON.parse(bytes.toString('utf8', 0, bytesRead));
    if (!hasKeys(record, ['version', 'dispatchId', 'segment', 'kind', 'jobName', 'launcherPid', 'launcherStartTime'])
      || record.version !== 1 || record.dispatchId !== lease.dispatchId || record.segment !== (lease.segment ?? 0)
      || (record.kind !== 'child' && record.kind !== 'supervisor')
      || typeof record.jobName !== 'string' || !JOB_NAME.test(record.jobName) || !record.jobName.startsWith(`Local\\arc-job-${lease.dispatchId.slice(0, 8)}-`)
      || (record.launcherPid !== null && !validPid(record.launcherPid))
      || (record.launcherStartTime !== null && (typeof record.launcherStartTime !== 'string' || !FILETIME_TEXT.test(record.launcherStartTime)))
      || (record.launcherPid === null && record.launcherStartTime !== null)) return null;
    return record;
  } catch { return null; }
  finally { await file?.close().catch(() => {}); }
}

const isNoJob = (error:unknown) => (error as NodeJS.ErrnoException|null)?.code === 'ENOENT';

/** Terminates the Job named in job.json after verifying the recorded launcher; no Job is opened for any other process. 'gone': the launcher is no longer running. 'unverified': identity or emptiness could not be established. 'record_unavailable': job.json is missing, corrupt or not bound to this dispatch. */
export async function terminateRecordedJob(artifactDir:string, lease:{dispatchId:string;segment?:number}, identity:{pid:number;startTime:string|null}, kind:'child'|'supervisor', io:HostOptions, {graceMs = DEFAULT_POLICY.cancelGraceMs}:{graceMs?:number} = {}) {
  const record = await readJobRecord(artifactDir, lease);
  if (!record || record.kind !== kind) return 'record_unavailable' as const;
  if (record.launcherPid !== identity.pid || record.launcherStartTime === null || record.launcherStartTime !== identity.startTime) return 'unverified' as const;
  let row;
  try { row = processTable(io).find(entry => entry.pid === identity.pid); } catch { return 'unverified' as const; }
  // The Job closed with its launcher, which ends every member (KILL_ON_JOB_CLOSE).
  if (!row) return 'gone' as const;
  if (row.startTime === null) return 'unverified' as const;
  if (row.startTime !== record.launcherStartTime) return 'gone' as const;
  try {
    const job = jobOpen(record.jobName, io);
    jobTerminate(job, io);
    const deadline = Date.now() + Math.max(graceMs, 500);
    for (;;) {
      if (jobProcessIds(job, io).length === 0) return 'terminated' as const;
      if (Date.now() >= deadline) return 'unverified' as const;
      await sleep(25);
    }
  } catch (error) { return isNoJob(error) ? 'gone' as const : 'unverified' as const; }
}

function hostServiceGroupStatus(pgid:number) {
  try { process.kill(-pgid, 0); return 'present'; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return 'gone';
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return 'denied';
    throw error;
  }
}

async function waitForHostServiceGroupExit(pgid:number) {
  const deadline = performance.now() + 500;
  while (hostServiceGroupStatus(pgid) !== 'gone') {
    const remaining = deadline - performance.now();
    if (remaining <= 0) return false;
    await sleep(Math.min(25, remaining));
  }
  return true;
}

async function recoveryProcessTable(supervisor:ProcessIdentity|null|undefined) {
  const table = await sampleProcessTable();
  const rows:ProcessTable = new Map(table?.map((row):[number, ProcessEntry] => [row.pid, row]));
  if (!rows.has(process.pid)) throw Error('Process table unavailable');
  if (supervisor && sameStart(rows.get(supervisor.pid), supervisor)) throw Error('Supervisor still present');
  return rows;
}

async function reapHostServiceGroup(entry:ProcessEntry, graceMs:number, supervisor:ProcessIdentity|null|undefined) {
  const {pid, pgid, startTime} = entry;
  const groupMembers = (table:ProcessTable) => [...table.values()].filter(row => row.pgid === pgid);
  const safeMembers = (table:ProcessTable) => {
    const lineage = supervisorLineage(table, process.pid);
    const members = groupMembers(table);
    if (members.some(row => row.uid !== currentOwner() || lineage.has(row.pid))) throw Error('Unverified service group');
    return members;
  };
  const signal = (name:NodeJS.Signals) => {
    try { process.kill(-pgid, name); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  };
  const before = await recoveryProcessTable(supervisor);
  const leader = before.get(pid);
  if (!leader) {
    const status = hostServiceGroupStatus(pgid);
    if (status !== 'denied') return status === 'gone';
    const fresh = await recoveryProcessTable(supervisor);
    return groupMembers(fresh).length === 0 && await waitForHostServiceGroupExit(pgid);
  }
  if (leader.pgid !== pgid || leader.startTime !== startTime) return false;
  const members = safeMembers(before);
  signal('SIGTERM');
  if (graceMs > 0) await sleep(graceMs);
  const status = hostServiceGroupStatus(pgid);
  if (status === 'gone') return true;

  // A leader can exit on TERM while its descendants keep the group alive.
  const after = await recoveryProcessTable(supervisor);
  const currentLeader = after.get(pid);
  if (currentLeader && (currentLeader.pgid !== pgid || currentLeader.startTime !== startTime)) return false;
  const remaining = safeMembers(after);
  // macOS can report a zombie-only group as EPERM until it is reaped.
  if (status === 'denied') return remaining.length === 0 && await waitForHostServiceGroupExit(pgid);
  if (!members.some(member => after.get(member.pid)?.pgid === pgid && sameStart(after.get(member.pid), member))) {
    return remaining.length === 0 && await waitForHostServiceGroupExit(pgid);
  }
  signal('SIGKILL');
  return await waitForHostServiceGroupExit(pgid);
}

const quarantineOptions = (artifactDir:string, anchorHome:string, lease:Lease) => ({
  artifactDir, fallbackDir: dispatchDirectory(anchorHome), quarantineKey: `${lease.dispatchId}-${lease.segment ?? 0}`,
});

export async function reapHostServicesAt({artifactDir, lease, scratch, scratchParent, anchorHome, graceMs, pendingPgid}:{artifactDir:string;lease:Lease;scratch:string;scratchParent?:string|null;anchorHome:string;graceMs:number;pendingPgid?:number}, options?:OwnershipOptions) {
  let file:Awaited<ReturnType<typeof openNoFollow>>|undefined, evidence:Awaited<ReturnType<typeof collectEvidence>>|null = null;
  const warning = () => ({cleanup: 'warning', evidence});
  try {
    const requested = lease.toolAccess.services;
    const uid = (options?.platform ?? process.platform) === 'win32' ? undefined : currentOwner();
    const hostDir = hostDirFor(lease.dispatchId);
    file = await openNoFollow(path.join(artifactDir, HOST_SERVICES_FILE), fs.constants.O_RDONLY | fs.constants.O_NONBLOCK, undefined, options);
    const stat = await file.stat();
    if (!stat.isFile() || !fileOwnedByCurrentUser(stat, file.fd, uid, options) || stat.size > HOST_SERVICES_MAX_BYTES) return warning();
    const bytes = Buffer.alloc(HOST_SERVICES_MAX_BYTES + 1);
    const {bytesRead} = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size) return warning();
    const snapshot = JSON.parse(bytes.toString('utf8', 0, bytesRead));
    if (!hasKeys(snapshot, ['version', 'dispatchId', 'segment', 'hostDir', 'scratch', 'services', 'pending'])
      || snapshot.version !== 1 || snapshot.dispatchId !== lease.dispatchId || snapshot.segment !== (lease.segment ?? 0)
      || !validDirIdentity(snapshot.hostDir) || !validDirIdentity(snapshot.scratch)
      || (snapshot.pending !== null && !requested.includes(snapshot.pending))
      || !Array.isArray(snapshot.services) || snapshot.services.length > requested.length
      || (!snapshot.services.length && snapshot.pending === null)) return warning();
    const ids = new Set<string>(), pids = new Set<number>();
    for (const entry of snapshot.services) {
      if (!hasKeys(entry, ['id', 'pid', 'pgid', 'startTime']) || !requested.includes(entry.id) || ids.has(entry.id) || entry.id === snapshot.pending
        || !validPid(entry.pid) || entry.pid <= 1 || entry.pgid !== entry.pid || pids.has(entry.pid)
        || typeof entry.startTime !== 'string' || !DESCENDANT_START.test(entry.startTime)) return warning();
      ids.add(entry.id);
      pids.add(entry.pid);
    }
    for (const entry of snapshot.services.reverse()) {
      if (!await reapHostServiceGroup(entry, graceMs, lease.supervisor)) return warning();
    }
    // The native start call can still identify a group whose spawn record was never saved.
    const nativePending = lease.route === 'native' && snapshot.pending !== null && snapshot.services.length === 0;
    if (nativePending) {
      if (!validPid(pendingPgid) || pendingPgid <= 1 || hostServiceGroupStatus(pendingPgid) !== 'gone') return warning();
    } else if (snapshot.pending !== null || snapshot.services.length !== requested.length) return warning();
    if (lease.child && hostServiceGroupStatus(lease.child.pid) !== 'gone') return warning();
    if (scratchParent) {
      const parentStat = await fsp.lstat(scratchParent);
      if (!directoryOwnedByCurrentUser(scratchParent, parentStat, uid, options)) return warning();
    }
    const cleanup = {...quarantineOptions(artifactDir, anchorHome, lease), missingOk: true};
    if (await hasRetainedCleanup(scratch, cleanup, options) || await hasRetainedCleanup(hostDir, cleanup, options)) return warning();
    evidence = await collectEvidence({scratch, artifactDir, identity: snapshot.scratch, recovery: true});
    if (nativePending) {
      if (hostServiceGroupStatus(pendingPgid!) !== 'gone') return warning();
    } else {
      await recoveryProcessTable(lease.supervisor);
    }
    if (lease.child && hostServiceGroupStatus(lease.child.pid) !== 'gone') return warning();
    const scratchRemoved = await removeScratch(scratch, {...cleanup, identity: snapshot.scratch}, options);
    const hostRemoved = await removeScratch(hostDir, {...cleanup, identity: snapshot.hostDir}, options);
    return {cleanup: hostRemoved && scratchRemoved ? 'ok' : 'warning', evidence};
  } catch { return warning(); }
  finally { await file?.close().catch(() => {}); }
}

export async function reapRecordedHostServices(artifactDir:string, lease:Lease, {anchorHome, graceMs = DEFAULT_POLICY.cancelGraceMs}:{anchorHome:string;graceMs?:number} = {} as {anchorHome:string;graceMs?:number}) {
  try {
    const adapter = TOOL_ACCESS_ADAPTERS[lease.targetPlatform];
    const uid = currentOwner(), id8 = lease.dispatchId.replaceAll('-', '').slice(0, 8);
    const scratch = adapter?.scratchRoot?.({id8, uid});
    if (!scratch) return 'warning';
    const scratchParent = adapter.scratchParent?.({uid});
    return (await reapHostServicesAt({artifactDir, lease, scratch, scratchParent, anchorHome, graceMs})).cleanup;
  } catch { return 'warning'; }
}

export {resolveWorktree};
export const artifactDirectory = (target:{gitCommonDir:string}, workflowId:string, dispatchId:string) => path.join(target.gitCommonDir, 'arc', 'workflows', workflowId, 'dispatches', dispatchId);
/** Segment 0 (the first run) keeps its files in the dispatch directory; resumed segments use segments/<n>/. */
export const segmentDirectory = (target:{gitCommonDir:string}, workflowId:string, dispatchId:string, segment:number) => segment > 0 ? path.join(artifactDirectory(target, workflowId, dispatchId), 'segments', String(segment)) : artifactDirectory(target, workflowId, dispatchId);

// U-P1: reserved path only; policy contents and installation await live format verification.
export const geminiPolicyFile = (homes:RuntimeHomes, role:string) => path.join(homes.gemini ?? '', 'skills', 'arc', 'policies', `${role}.toml`);

export const grokPromptFile = (resultPath:string) => path.join(path.dirname(resultPath), 'prompt.md');

/** The paths and, where a link leads elsewhere, their real paths, each once. A written path always stays, also when its real path cannot be read. */
async function withRealPaths(names:string[]) {
  const all = [...names, ...await Promise.all(names.map(name => fsp.realpath(name).catch(() => name)))];
  // path.relative ignores letter case on Windows.
  return all.filter((name, index) => all.findIndex(other => path.relative(other, name) === '') === index);
}

/** CLI credential files a Windows Codex writer must not read. A file whose state cannot be read counts as present. */
async function existingCredentials(files:string[]) {
  const present = await Promise.all(files.map(file => fsp.lstat(file).then(() => true, error => !['ENOENT', 'ENOTDIR'].includes(error.code))));
  return withRealPaths(files.filter((_, index) => present[index]));
}

/** The command tool files of one segment (spec 4.7). Prepare names them in the arguments and the supervisor writes them. */
const commandToolFiles = (artifactDir:string) => ({
  policyPath: path.join(artifactDir, 'bridge-shell.policy.json'),
  mcpConfigPath: path.join(artifactDir, 'bridge-shell.mcp.json'),
  codexHome: path.join(artifactDir, 'codex-home'),
  cliTemp: path.join(artifactDir, 'cli-temp'),
});

/** Removes a folder of the command tool without following links. The first tries can fail while another program, such as a virus scanner, still holds a file in it. */
async function removeToolFolder(dir:string) {
  for (let tries = 1; ; tries++) {
    if (await removeScratch(dir)) return true;
    if (tries >= 5 || !await fsp.lstat(dir).then(() => true, () => false)) return false;
    await sleep(200);
  }
}

/** The CLI home folders that exist, each once. A folder whose state cannot be read counts as present. */
async function existingHomes(names:string[]) {
  const present = await Promise.all(names.map(name => fsp.stat(name).then(stat => stat.isDirectory(), error => !['ENOENT', 'ENOTDIR'].includes(error.code))));
  return withRealPaths(names.filter((_, index) => present[index]));
}

/** Writes the files of the Windows command tool. The empty CODEX_HOME and the temp folder of the CLI come last, so a failure never leaves one that this call made. */
export async function prepareCommandTool({artifactDir, dispatchId, worktree, toolContext, codex, homes, userHome, request, runtimeDir, runtimePlatforms}:{artifactDir:string;dispatchId:string;worktree:string;toolContext:ToolContext;codex:LocalCliContext;homes:RuntimeHomes;userHome:string;request:WindowsSandboxRequest;runtimeDir:string;runtimePlatforms?:PlatformRegistry}) {
  const fail = (reasonCode:string, message:string) => Object.assign(Error(message), {reasonCode});
  // An unknown home would be missing from the path check and from `denied`.
  if (!runtimeRegistryOf({runtimePlatforms}).platformIds().every(id => homes[id])) throw fail('permission_scope_unverified', 'A CLI home could not be resolved');
  const files = commandToolFiles(artifactDir), {scratch} = toolContext, folders = [files.codexHome, files.cliTemp];
  const taken = (dir:string) => fail('execution_failed', `${path.basename(dir)} already exists`);
  for (const dir of folders) if (await fsp.lstat(dir).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) throw taken(dir);
  const denied = await existingHomes([...['.claude', '.codex', '.gemini', '.grok'].map(name => path.join(userHome, name)), ...Object.values(homes)]);
  const policy:CommandPolicy = {
    version: 1, dispatchId, codex: {file: codex.executable, prefixArgs: [...codex.prefixArgs]},
    sandboxArgs: request.args({worktree, scratch, denied, profileId: dispatchId.replaceAll('-', '')}),
    worktree, scratch,
    // Only these names: the server adds them to its own environment, and nothing of that environment goes to disk.
    env: {...Object.fromEntries(toolContext.env), CODEX_HOME: files.codexHome, TEMP: scratch, TMP: scratch, ARC_BRIDGE_CHILD: dispatchId},
  };
  const server = {type: 'stdio', command: process.execPath, args: [path.join(runtimeDir, 'sandbox-command-server.mjs'), files.policyPath], alwaysLoad: true};
  writePrivateFileAtomic(files.policyPath, JSON.stringify(policy, null, 2) + '\n');
  writePrivateFileAtomic(files.mcpConfigPath, JSON.stringify({mcpServers: {[COMMAND_SERVER_NAME]: server}}, null, 2) + '\n');
  const made:string[] = [];
  for (const dir of folders) {
    try { await mkdirPrivate(dir); }
    catch (error) {
      for (const own of made) await removeToolFolder(own);
      throw (error as NodeJS.ErrnoException).code === 'EEXIST' ? taken(dir) : error;
    }
    made.push(dir);
  }
  return files;
}

/** Builds the child CLI arguments from the hash-verified target profile. Errors carry reasonCode. */
export async function buildBridgeInvocation({lease, config, homes, worktree, resultPath, userHome, env = process.env, target = {}, runtimePlatforms, policy = DEFAULT_POLICY, supervisorImplementations = SUPERVISOR_IMPLEMENTATIONS, observeToolContext, hostOs = process.platform, windowsSandbox}:{lease:Lease;config:Dict;homes:RuntimeHomes;worktree:string;resultPath:string;userHome:string;env?:NodeJS.ProcessEnv;target?:Partial<SupervisorTarget>;runtimePlatforms?:PlatformRegistry;policy?:RoutingPolicy;supervisorImplementations?:Map<string,SupervisorImplementation>;observeToolContext?:(toolContext:ToolContext|null)=>void;hostOs?:NodeJS.Platform;windowsSandbox?:WindowsSandboxOption}) {
  const fail = (reasonCode:string, message:string) => Object.assign(Error(message), {reasonCode});
  const requested = config.roles[lease.role], platform = lease.version >= 2 ? lease.targetPlatform : requested.platform;
  if (platform !== requested.platform) throw fail('activation_unverified', 'Lease target differs from the active role target');
  const implementation = supervisorImplementations.get(platform);
  if (platform === 'gemini' || platform === 'grok' || lease.hostPlatform === 'gemini' || lease.hostPlatform === 'grok') {
    const gates = bridgeGateReasons({platform, role: lease.role, hostPlatform: lease.hostPlatform, policy});
    if (gates.length) throw fail(gates[0], platform === 'grok' || lease.hostPlatform === 'grok' ? 'Grok bridge gates are not verified' : 'Gemini bridge gates are not verified');
  }
  if ((platform === 'gemini' || platform === 'grok') && lease.segment > 0 && !['on', 'verified'].includes(implementation?.resume!)) throw fail('resume_unverified', platform === 'grok' ? 'Grok resume is not verified' : 'Gemini resume is not verified');
  if (!implementation) throw fail('permission_scope_unverified', 'Invalid composite profile: unknown platform');
  const permissions = ROLE_BRIDGE_PERMISSIONS[platform][lease.role];
  const sandboxHold = platformSandboxHold({platform, role: lease.role, hostOs, policy, osRelease: windowsSandbox?.osRelease});
  if (sandboxHold) throw fail(sandboxHold.reasonCode, sandboxHold.message);
  if (Array.isArray(lease.allowedPaths) && allowedPathsCoverControl(lease.allowedPaths)) throw fail('permission_scope_unverified', 'allowedPaths cover a control file');
  if (platform === 'claude' && permissions.sandbox) {
    const scopeReason = await claudeProjectSettingsWidenScope(worktree);
    if (scopeReason) throw fail('permission_scope_unverified', scopeReason);
  }
  let grokSandbox:Dict|undefined;
  if (platform === 'grok' && permissions.sandbox === 'custom') {
    const name = grokSandboxProfileName(lease.dispatchId);
    if (!name || grokProfileCovered(lease.allowedPaths)) throw fail('permission_scope_unverified', 'Grok sandbox profile scope is unavailable');
    inspectGrokProfileSlot(worktree);
    grokSandbox = {name, path: path.join(worktree, GROK_SANDBOX_RELATIVE), bytes: renderGrokSandboxProfile(name)};
  }
  const file = path.join(homes[platform], 'agents', routingProfileFile(getPlatform(platform)!, lease.role));
  let bytes:Buffer;
  try { bytes = await fsp.readFile(file); } catch { throw fail('activation_unverified', 'Profile unreadable'); }
  if (sha256(bytes) !== lease.profileHash) throw fail('activation_unverified', 'Profile hash differs from the reserved lease');
  const toolAccess = lease.toolAccess ?? undefined;
  const {reasons} = toolAccessReasons({platform, role: lease.role, route: lease.route, toolAccess, policy, hostOs});
  if (reasons.length) throw fail(reasons[0], 'Tool access is not available for this dispatch');
  const cli = resolveLocalCli(platform, {cwd: worktree, userHome, env, runtimePlatforms}) as LocalCliContext&{reason?:string};
  if (toolAccess !== undefined && cli.reason) throw fail('permission_scope_unverified', 'Tool access requires a local CLI');
  const cliEnv = cli.reason ? env : localCliEnvironment(cli);
  const toolContext = buildToolContext({
    platform, role: lease.role, dispatchId: lease.dispatchId, toolAccess, uid: currentOwner({real: true}),
    userHome, homes, env: cliEnv, envNames: Object.keys(cliEnv), worktree, gitDir: target.gitDir, gitCommonDir: target.gitCommonDir, policy, hostPlatform: hostOs,
  });
  if (toolContext) {
    const preflight = await toolAccessPreflight({platform, role: lease.role, grants: toolContext.grants, worktree, userHome, homes, env, io: fsp} as Parameters<typeof toolAccessPreflight>[0]) as {reason:string}|null;
    if (preflight) throw fail(preflight.reason, 'Tool access preflight failed');
  }
  const windowsCodex = platform === 'codex' && hostOs === 'win32', windowsClaudeWriter = platform === 'claude' && hostOs === 'win32' && permissions.sandbox;
  let profile, args;
  try {
    profile = parseCompositeProfile(platform, bytes);
    const codexConfig = platform === 'codex' ? await fsp.readFile(path.join(homes.codex, 'config.toml'), 'utf8').catch(() => '') : '';
    const arcMcpRegistered = codexConfigHasMcpServer(codexConfig, 'arc');
    const arcPairMcpRegistered = codexConfigHasMcpServer(codexConfig, 'arc-pair');
    const denied = windowsCodex && permissions.sandboxMode === 'workspace-write' && CODEX_WINDOWS_DENY_CREDENTIALS
      ? await existingCredentials([path.join(userHome, '.claude', '.credentials.json'), path.join(homes.codex, 'auth.json')]) : [];
    args = buildBridgeArgs(platform, {hostOs, denied, profileId: windowsCodex ? lease.dispatchId?.replaceAll('-', '') : null, role: lease.role, profile, sessionId: lease.sessionId, worktree, reviewDir: claudeReviewFolder({platform, role: lease.role, worktree, gitCommonDir: target.gitCommonDir}), resultPath, threadId: lease.sessionId, policy, policyFile: geminiPolicyFile(homes, lease.role), ...(platform === 'grok' ? {promptFile: grokPromptFile(resultPath), sandboxProfile: grokSandbox?.name} : {}), resume: lease.segment > 0, toolContext, arcMcpRegistered, arcPairMcpRegistered, ...(windowsClaudeWriter ? {mcpConfigPath: commandToolFiles(path.dirname(resultPath)).mcpConfigPath, claudeHome: homes.claude} : {})});
  } catch { throw fail('permission_scope_unverified', 'Profile arguments unavailable'); }
  const expected = platform === 'claude'
    ? {model: requested.model, effort: requested.effort, permissionMode: permissions.permissionMode,
      ...(windowsClaudeWriter ? {tools: [...withoutBash(bridgeTools(profile.tools!)), COMMAND_TOOL_NAME], mcpTools: [COMMAND_TOOL_NAME]} : {tools: bridgeTools(profile.tools!)})}
    : platform === 'gemini' || platform === 'grok' ? {model: requested.model, effort: 'default'}
    : {model: requested.model, effort: requested.effort,
      sandboxMode: windowsCodex ? CODEX_WINDOWS_SANDBOX_TYPES[permissions.sandboxMode === 'read-only' ? 'readOnly' : 'profile']
        : toolContext?.grants.mechanisms.includes('codexProfile') ? CODEX_PROFILE_SANDBOX_TYPE : permissions.sandboxMode,
      approvalPolicy: 'never'};
  observeToolContext?.(structuredClone(toolContext));
  // D16: without this the linux Claude sandbox cannot write its scratch, which sits in <temp root>/claude-<uid>.
  const claudeChildEnv = platform === 'claude' && hostOs === 'linux' && toolContext ? {CLAUDE_CODE_TMPDIR: path.posix.dirname(toolContext.parent!)} : undefined;
  return {platform, args, argsDigest: argsDigest(args), expected, requested, toolContext, ...(platform === 'gemini' ? {stdinInstructions: profile.instructions} : {}), ...(platform === 'grok' ? {promptFile: {path: grokPromptFile(resultPath), instructions: profile.instructions}, childEnv: GROK_CONTRACT.childEnv} : {}), ...(claudeChildEnv ? {childEnv: claudeChildEnv} : {}), ...(grokSandbox ? {grokSandbox} : {})};
}

/** The command tool must be listed at the start, answer in the same turn and outlast its own longest command. */
const COMMAND_TOOL_ENV = {ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0', MCP_TOOL_TIMEOUT: '1560000'};

/**
 * Points TEMP and TMP of a win32 writer CLI at its scratch. `cliTemp` is set for a CLI with the command tool, which runs outside the sandbox:
 * its temp folder is one that the commands cannot write. Windows variable names are case-insensitive, so every spelling is replaced.
 */
export function bridgeChildEnvironment({base, toolContext, hostOs, cliTemp}:{base:NodeJS.ProcessEnv;toolContext:ToolContext|null;hostOs:NodeJS.Platform;cliTemp?:string}):NodeJS.ProcessEnv {
  if (hostOs !== 'win32' || !toolContext) return base;
  const temp = cliTemp ?? toolContext.scratch, set = {TEMP: temp, TMP: temp, ...(cliTemp ? COMMAND_TOOL_ENV : {})};
  const kept = Object.entries(base).filter(([name]) => !Object.hasOwn(set, name.toUpperCase()));
  return {...Object.fromEntries(kept), ...set};
}

/** Starts this module as a detached supervisor process (own session, stdio ignored, unref'd). env defaults to the inherited environment. On win32 it runs behind the Job launcher and its Job name goes to job.json in artifactDir. */
export async function startSupervisor({codexHome, dispatchId, cwd, userHome, env = process.env, artifactDir, segment = 0, hostOs = process.platform, native, spawn: spawnProcess = spawn, resolveLauncher = () => resolveRuntimeExecutable('arc-launcher')}:{codexHome:string;dispatchId:string;cwd:string;userHome:string;env?:NodeJS.ProcessEnv;artifactDir?:string;segment?:number;hostOs?:NodeJS.Platform;native?:HostOptions['native'];spawn?:typeof spawn;resolveLauncher?:()=>string}) {
  const moduleArgs = [fileURLToPath(import.meta.url), codexHome, dispatchId, cwd, userHome];
  if (hostOs !== 'win32') {
    const child = spawnProcess(process.execPath, moduleArgs, {detached: true, stdio: 'ignore', env, cwd});
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    const startTime = processStartTime(child.pid!);
    if (startTime === null) { try { process.kill(child.pid!, 'SIGKILL'); } catch { /* already gone */ } throw Error('Supervisor start time unavailable'); }
    return {pid: child.pid!, startTime};
  }
  const io:HostOptions = {platform: hostOs, native};
  if (!artifactDir) throw Error('Supervisor job record location unavailable');
  const startFailure = (message:string, reasonCode:string) => Object.assign(Error(message), {reasonCode});
  let launcher:string;
  try { launcher = resolveLauncher(); } catch { throw startFailure('Supervisor launcher unavailable', 'launcher_unavailable'); }
  const launch = launcherInvocation({launcher, jobName: createJobName({dispatchId}), noWindow: true, file: process.execPath, args: moduleArgs});
  if (checkWindowsCommandLine(launch.file, launch.args, hostOs)) throw startFailure('Supervisor command line too long', 'command_line_too_long');
  const jobName = launch.args[1];
  const record:JobRecord = {version: 1, dispatchId, segment, kind: 'supervisor', jobName, launcherPid: null, launcherStartTime: null};
  writeJobRecord(artifactDir, record);
  // detached: the supervisor must outlive the command that started it; libuv would tie a non-detached child to this process's Job.
  const child = spawnProcess(launch.file, launch.args, {detached: true, windowsHide: true, stdio: 'ignore', env, cwd});
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref();
  const startTime = processStartTime(child.pid!, io);
  if (startTime === null) {
    // This launcher was started here under a name only this call knows, so its Job may be ended by name, unless the launcher already lost the name race.
    if (child.exitCode !== JOB_NAME_CONFLICT_EXIT) try { jobTerminate(jobOpen(jobName, io), io); } catch { /* the launcher may not have created the Job yet */ }
    try { child.kill(); } catch { /* already gone */ }
    throw Error('Supervisor start time unavailable');
  }
  writeJobRecord(artifactDir, {...record, launcherPid: child.pid!, launcherStartTime: startTime});
  return {pid: child.pid!, startTime};
}

async function resultUiEvidence(resultPath: string): Promise<ReturnType<typeof parseUiEvidenceBlock>> {
  try {
    const file = await openNoFollow(resultPath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw Error('Invalid result file');
      // Keep the preceding byte so the parser can distinguish a partial first line.
      const bytes = Buffer.alloc(Math.min(stat.size, 65537));
      let length = 0;
      while (length < bytes.length) {
        const {bytesRead} = await file.read(bytes, length, bytes.length - length, stat.size - bytes.length + length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      return parseUiEvidenceBlock(bytes.subarray(0, length));
    } finally { await file.close(); }
  } catch {
    return parseUiEvidenceBlock(Buffer.alloc(0));
  }
}

export async function runSupervisor(options:SupervisorOptions) {
  const {codexHome, dispatchId, cwd, userHome, env = process.env, policy = DEFAULT_POLICY, hostOs = process.platform} = options;
  const win = hostOs === 'win32', hostIo:HostOptions = {platform: hostOs, native: options.native};
  const heartbeatMs = options.heartbeatMs ?? policy.heartbeatMs, graceMs = options.graceMs ?? policy.cancelGraceMs;
  const descendantSampleMs = options.descendantSampleMs ?? policy.descendantSampleMs ?? DESCENDANT_SAMPLE_MS;
  const descendantLimit = Math.min(options.descendantLimit ?? policy.descendantLimit ?? DESCENDANT_LIMIT, DESCENDANT_LIMIT);
  const sampleProcesses = options.sampleProcesses ?? sampleProcessTable;
  const stopSignal = options.stopSignal;
  const eventsMax = options.eventsMaxBytes ?? policy.eventsMaxBytes, codexWaitMs = options.codexWaitMs ?? 10000;
  const lockRetryMs = options.lockRetryMs ?? policy.lockRetryMs, lockDeadlineMs = options.lockDeadlineMs ?? 30000;
  const startedAt = new Date().toISOString();
  const scratchIo = {create: createScratch, collect: collectEvidence, remove: removeScratch, prepare: prepareToolchainScratch, ...options.scratchIo};
  const hostServiceIo = options.hostServiceIo;
  const startService = hostServiceIo?.start ?? startHostService;

  // Lease writes retry a busy lock; the supervisor never gives up a terminal write because of a short contention.
  const locked = async <T,>(fn:()=>Promise<T>) => {
    const deadline = Date.now() + lockDeadlineMs;
    for (;;) {
      try { return await withRoutingLock(codexHome, fn, {retryMs: lockRetryMs}); } catch (error) {
        if ((error as RoutingError|null)?.code === 'ARC_ROUTING_LOCK_RELEASE' && !(error as RoutingError).failure) return (error as RoutingError).value as T;
        if ((error as RoutingError|null)?.code === 'ARC_ROUTING_LOCK_BUSY' && Date.now() < deadline) continue;
        throw error;
      }
    }
  };
  const context = {cwd, userHome, env, runtimePlatforms: options.runtimePlatforms};
  const homes = resolveRuntimeHomes(context), runtimePlatforms = options.runtimePlatforms;
  const target = await resolveWorktree(cwd) as SupervisorTarget;
  let lease = await readLease(codexHome, dispatchId, {runtimePlatforms}) as Lease;
  if (!lease || lease.route !== 'bridge') return;
  // Behind the win32 launcher the lease records the launcher pid, and the launcher is this process's parent for its whole life.
  const mine = (current:Lease|null) => current && current.state === 'starting' && current.supervisor?.pid === (win ? process.ppid : process.pid);
  let config!:Awaited<ReturnType<typeof readActivation>>|null;
  const guarded = await locked(async () => {
    const current = await readLease(codexHome, dispatchId, {runtimePlatforms});
    if (!mine(current)) return false;
    lease = current as Lease;
    try { config = await readActivation(homes, lease.revision, {anchorHome: codexHome, host: lease.hostPlatform, runtimePlatforms}); } catch { config = null; }
    return true;
  });
  if (!guarded) return; // not the supervisor registered for this dispatch
  // A resume starts this process before it writes the next segment, so only the lease read under the lock names the segment to run.
  const artifactDir = segmentDirectory(target, lease.workflowId, dispatchId, lease.segment), resultFile = path.join(artifactDir, 'result.md');
  const quarantine = quarantineOptions(artifactDir, codexHome, lease);

  const timers = new Set<NodeJS.Timeout>();
  let hbBusy = false;
  const beat = async () => { if (hbBusy) return; hbBusy = true; try { await writeHeartbeat(codexHome, dispatchId, {at: Date.now(), pid: process.pid}); } catch { /* heartbeat loss is detected by observe */ } finally { hbBusy = false; } };
  const startHeartbeat = async () => {
    await beat();
    timers.add(setInterval(beat, heartbeatMs));
  };
  if (hostOs !== 'win32') await startHeartbeat();

  let createdScratch:ToolContext|undefined, scratchIdentity:Awaited<ReturnType<typeof createScratch>>|undefined, createdHostDir:string|undefined, hostDirIdentity:Identity|undefined, toolAccessResult:Promise<Dict>|undefined;
  let hostServiceRecoveryWarning = false;
  const hostServices:HostServiceRecord[] = [];
  const recordHostServiceRecovery = (record:()=>void) => {
    if (hostServiceRecoveryWarning) return;
    try { record(); } catch { hostServiceRecoveryWarning = true; }
  };
  const finishToolAccess = async () => {
    if (!createdScratch) return {};
    return toolAccessResult ??= (async () => {
      const {scratch, conditions} = createdScratch;
      for (const service of [...hostServices].reverse()) {
        if (!service.started) continue;
        try { service.cleanup = await service.stop!(); } catch { service.cleanup = 'warning'; }
      }
      let evidence:Awaited<ReturnType<typeof collectEvidence>> = {copied: 0, skipped: [], truncated: false}, collected = false, removed = false;
      try { evidence = await scratchIo.collect({scratch, artifactDir, identity: scratchIdentity}); collected = true; } catch { /* preserve terminal result */ }
      try { removed = await scratchIo.remove(scratch, {...quarantine, identity: scratchIdentity}); } catch { /* reported below */ }
      if (createdHostDir) {
        if (!await removeScratch(createdHostDir, {...quarantine, identity: hostDirIdentity})) {
          for (const service of hostServices) service.cleanup = 'warning';
        }
      }
      const servicesRecord = createdScratch.hostDir ? {
        hostServices: hostServices.map(({id, started, endpoint, cleanup}) => ({id, started, endpoint, cleanup})),
        ...(hostServiceRecoveryWarning ? {hostServiceRecovery: 'warning'} : {}),
      } : {};
      return {toolAccess: {conditions, scratch: {path: scratch, removed: collected && removed}, evidence, ...servicesRecord}};
    })();
  };
  const uiSurfaces = uiSurfacesOf(lease), uiRole: unknown = lease.role;
  let uiCopy: UiSkillsCopy | undefined;
  let uiCopyFailure: {copied: string[]; removed: boolean} | undefined;
  let uiRemoval: Promise<boolean> | undefined;
  // The CODEX_HOME of the Windows command tool and the temp folder of its CLI, set only when this run made them.
  let commandFolders:{codexHome:string;cliTemp:string}|undefined, commandFolderRemoval:Promise<boolean[]>|undefined;
  const writeRecord = async (body:Dict, childUnobserved = false) => {
    if (commandFolders && !childUnobserved) await (commandFolderRemoval ??= Promise.all([commandFolders.codexHome, commandFolders.cliTemp].map(removeToolFolder)));
    const [codexHomeRemoved, cliTempRemoved] = await commandFolderRemoval ?? [false, false];
    const commandTool = commandFolders ? {commandTool: {codexHomeRemoved, cliTempRemoved}} : {};
    const toolAccessRecord = await finishToolAccess();
    if (uiCopy && !childUnobserved) await (uiRemoval ??= removeUiSkills(uiCopy));
    let removed = false;
    if (uiSurfaces && !childUnobserved) {
      try { await fsp.lstat(path.join(artifactDir, 'ui-skills')); }
      catch (error) { removed = (error as NodeJS.ErrnoException).code === 'ENOENT'; }
    }
    const uiSkills = uiSurfaces ? {uiSkills: {surfaces: uiSurfaces, copied: uiCopy?.copied ?? uiCopyFailure?.copied ?? [], removed}} : {};
    const file = path.join(artifactDir, 'record.json');
    await fsp.writeFile(file, JSON.stringify({version: 1, dispatchId, role: lease.role, startedAt, endedAt: new Date().toISOString(), ...body, ...toolAccessRecord, ...commandTool, ...uiSkills}, null, 2) + '\n', {mode: 0o600});
    await fsp.chmod(file, 0o600);
  };
  const commit = async (state:string, codes:string[], claims:Dict|null|undefined, extra:{sessionId?:string;resultPath?:string|null;uiEvidence?:unknown;uiProblems?:UiProblem[];sandboxHoldMessage?:string} = {}) => {
    await locked(async () => {
      const current = await readLease(codexHome, dispatchId, {runtimePlatforms});
      if (!current || TERMINAL_STATES.includes(current.state)) return;
      const reasons = [...new Set(codes)].map(code => {
        const base = reason(code);
        if (WINDOWS_SANDBOX_HOLD_CODES.includes(code) && extra.sandboxHoldMessage) return {...base, releaseCondition: extra.sandboxHoldMessage};
        if (code !== 'ui_evidence_required' || !extra.uiProblems?.length) return base;
        const details = extra.uiProblems.slice(0, 8).map(({field, problem}) => `${field} ${problem}`).join('; ');
        return {...base, releaseCondition: `${base.releaseCondition} Problems: ${details}`};
      });
      const ui = uiSurfaces && state === 'completed' ? {ui: {surfaces: uiSurfaces, evidence: extra.uiEvidence}} : {};
      await writeLease(codexHome, {...current, state, claims: claims ?? current.claims, reasons, sessionId: extra.sessionId ?? current.sessionId, resultPath: extra.resultPath ?? null, ...ui}, {runtimePlatforms});
    });
  };
  let createdGrokProfile:ReturnType<typeof createGrokSandboxProfile>|undefined, grokSandboxProfile:Dict|undefined, spawnAtMs:number|undefined, profileViolation = false;
  const grokProfileRecord = () => grokSandboxProfile ? {grokSandboxProfile, ...(spawnAtMs === undefined ? {} : {spawnAtMs})} : {};
  const cleanGrokProfile = () => {
    if (!grokSandboxProfile || grokSandboxProfile.removed !== null) return;
    const {removed, dirRemoved, violation} = removeGrokSandboxProfile(createdGrokProfile!);
    Object.assign(grokSandboxProfile, {removed, dirRemoved});
    profileViolation = violation;
  };
  const retainGrokProfile = () => {
    if (grokSandboxProfile?.removed === null) Object.assign(grokSandboxProfile, {removed: false, reason: 'child_unobserved'});
    return grokProfileRecord();
  };
  const earlyFailure = async (code:string, spawned:number|null = null, extra:Dict = {}, sandboxHoldMessage?:string) => {
    const claims = {...(lease.claims ?? {}), terminal: {level: 'runtime-observed', source: 'supervisor'}};
    const codes = [code];
    if (profileViolation) {
      codes.push('permission_violation_observed');
      claims.permissions = {...claims.permissions, level: 'unverified', details: 'permission violation observed'};
    }
    if (code !== 'platform_sandbox_unmeasured') {
      await writeRecord({state: 'failed', reasons: codes, spawned: spawned !== null, ...(spawned !== null ? {childPid: spawned} : {}), ...extra}).catch(() => {});
    }
    await commit('failed', codes, claims, {sandboxHoldMessage});
  };
  const failWithProfileCleanup = (code:string, spawned:number|null = null, extra:Dict = {}) => {
    cleanGrokProfile();
    return earlyFailure(code, spawned, {...grokProfileRecord(), ...extra});
  };

  let child:SupervisorChild|null = null, eventsFd:number|null = null, killTimers:NodeJS.Timeout[] = [], terminating:string|null = null, termAt = 0;
  let executionTimer:NodeJS.Timeout|undefined, originalGroupGone:boolean|undefined;
  const stopGroupSignals = (gone:boolean) => {
    originalGroupGone = gone;
    for (const timer of killTimers) clearTimeout(timer);
    killTimers = [];
  };
  let tracker:ReturnType<typeof createDescendantTracker>|undefined, descendantTimer:NodeJS.Timeout|undefined, pendingSample:Promise<void>|null|undefined, savedSnapshot:string|undefined, descendantCleanup:Promise<Dict>|undefined, onStop:(()=>void)|undefined;
  const sampleDescendants = async () => {
    const table = await sampleProcesses();
    if (!Array.isArray(table)) return;
    tracker!.update(table);
    const entries = tracker!.entries();
    if (!entries.length && !tracker!.truncated && !savedSnapshot) return;
    const snapshot = JSON.stringify({
      version: 1, dispatchId, segment: lease.segment ?? 0, rootPid: child!.pid, rootPgid: child!.pid,
      rootStartTime: tracker!.rootStartTime, truncated: tracker!.truncated, entries,
    }) + '\n';
    if (snapshot === savedSnapshot) return;
    const file = path.join(artifactDir, DESCENDANTS_FILE);
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      if (process.platform === 'win32') {
        const output = await openNoFollow(temporary, CREATE_PRIVATE_FILE, 0o600);
        try { await output.writeFile(snapshot); }
        finally { await output.close(); }
      } else {
        await fsp.writeFile(temporary, snapshot, {mode: 0o600, flag: 'wx'});
      }
      await replaceFile(temporary, file);
      savedSnapshot = snapshot;
    } finally { await fsp.unlink(temporary).catch(() => {}); }
  };
  const queueDescendantSample = () => {
    if (!pendingSample) pendingSample = sampleDescendants().catch(() => {}).finally(() => { pendingSample = null; });
  };
  const finishDescendants = () => {
    if (!tracker) return {};
    if (!descendantCleanup) descendantCleanup = (async () => {
      clearInterval(descendantTimer);
      timers.delete(descendantTimer!);
      await pendingSample;
      await sampleDescendants().catch(() => {});
      return descendantRecord(await reapDescendants(tracker!.escaped(), {
        sample: sampleProcesses, kill: options.killProcess, graceMs, truncated: tracker!.truncated,
      }));
    })().catch(() => ({}));
    return descendantCleanup;
  };
  // win32 has one termination step: the whole Job ends at once, so the signal name and the grace stages do not apply (J37).
  // After a name conflict (0xA4C0) the Job under that name is not ours: it is never opened, queried or terminated.
  let jobName:string|undefined, job:ReturnType<typeof jobOpen>|undefined, jobTerminated = false, exited = false, jobForeign = false;
  const openJob = () => job ??= jobOpen(jobName!, hostIo);
  const killJob = () => {
    if (jobTerminated || jobForeign) return;
    try { jobTerminate(openJob(), hostIo); jobTerminated = true; }
    catch (error) { if (isNoJob(error)) { try { child?.kill(); } catch { /* already gone */ } } }
  };
  const jobAlive = () => {
    if (jobForeign) return false;
    try { return jobProcessIds(openJob(), hostIo).length > 0; }
    catch (error) { return isNoJob(error) ? !exited : true; }
  };
  const killGroup = (signal:NodeJS.Signals) => {
    if (originalGroupGone !== undefined || !child?.pid) return;
    if (win) return killJob();
    try { (options.signalGroup ?? process.kill)(-child.pid, signal); } catch { /* group already gone */ }
  };
  const groupAlive = () => {
    if (win) return jobAlive();
    try { process.kill(-child!.pid!, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
  };
  // Terminal states are recorded only after the whole process group is observed gone: SIGKILL goes to the group after the grace period even when the leader already exited.
  const reapGroup = async () => {
    if (!child?.pid || !termAt) return true;
    const killAt = termAt + graceMs, giveUp = killAt + Math.max(graceMs, 500);
    for (;;) {
      if (!groupAlive()) return true;
      const now = Date.now();
      if (now >= killAt) killGroup('SIGKILL');
      if (now >= giveUp) return false;
      await sleep(25);
    }
  };
  try {
    if (config === null) return await earlyFailure('activation_unverified');
    const requested = config.roles[lease.role], platform = requested.platform;
    const implementation = (options.supervisorImplementations ?? SUPERVISOR_IMPLEMENTATIONS).get(platform);
    if (!implementation) throw Error('Invalid composite profile: unknown platform');
    let invocation;
    try {
      invocation = await buildBridgeInvocation({lease, config, homes, worktree: target.realpath, resultPath: resultFile, userHome, env, target, runtimePlatforms, policy, supervisorImplementations: options.supervisorImplementations, observeToolContext: options.observeToolContext, hostOs, windowsSandbox: options.windowsSandbox});
    } catch (error) {
      const failure = error as {reasonCode?:string;message?:string};
      const code = failure.reasonCode ?? 'activation_unverified';
      return await earlyFailure(code, null, {}, WINDOWS_SANDBOX_HOLD_CODES.includes(code) ? failure.message : undefined);
    }
    if (hostOs === 'win32') await startHeartbeat();
    if (invocation.argsDigest !== lease.argsDigest) return await earlyFailure('activation_unverified');
    const brief = await fsp.readFile(path.join(artifactDir, 'brief.md'), 'utf8');
    const cli = resolveLocalCli(platform, context) as LocalCliContext&{reason?:string};
    if (cli.reason) return await earlyFailure(cli.reason === 'cli_not_found' ? 'Not Available' : 'execution_failed');
    const sandboxFailure = await windowsSandboxFailure({platform, role: lease.role, grants: invocation.toolContext?.grants ?? null, hostOs, target, context, homes, cli, cliVersion: null, check: options.windowsSandbox?.check});
    if (sandboxFailure) {
      const {code, message, result} = sandboxFailure;
      return await earlyFailure(code, null, result ? {sandboxCheck: {ok: result.ok, code: result.code, failed: result.failed, durationMs: result.durationMs, checks: result.checks}} : {}, message);
    }
    const sandboxRequest = windowsSandboxRequest({platform, role: lease.role, grants: invocation.toolContext?.grants ?? null, hostOs});
    const childEnv = bridgeChildEnvironment({base: {...localCliEnvironment(cli), ...invocation.childEnv}, toolContext: invocation.toolContext, hostOs, cliTemp: sandboxRequest?.commandTool ? commandToolFiles(artifactDir).cliTemp : undefined});
    if (invocation.grokSandbox) {
      if (Object.hasOwn(invocation.childEnv!, 'GROK_HOME') || !checkGrokHome({grokHome: homes.grok, userHome, childEnv})) return await earlyFailure('permission_scope_unverified');
      try { createdGrokProfile = createGrokSandboxProfile({worktree: target.realpath, bytes: invocation.grokSandbox.bytes}); }
      catch (error) {
        const cleanup = (error as {cleanup?:{violation?:boolean;path?:string;retained?:boolean;dirRemoved?:boolean}}).cleanup;
        if (cleanup?.violation) {
          profileViolation = true;
          grokSandboxProfile = {name: invocation.grokSandbox.name, path: cleanup.path, created: true, removed: !cleanup.retained, dirRemoved: cleanup.dirRemoved, reason: 'profile_creation_cleanup_failed'};
        }
        return await earlyFailure((error as {reasonCode?:string}).reasonCode ?? 'permission_scope_unverified', null, grokProfileRecord());
      }
      const {path, sha256, dirCreated} = createdGrokProfile;
      grokSandboxProfile = {name: invocation.grokSandbox.name, path, sha256, dirCreated, created: true, removed: null, dirRemoved: false, eventsBaseline: null, applied: null};
    }
    if (invocation.toolContext) {
      const {scratch, parent, hostDir, grants} = invocation.toolContext;
      try { scratchIdentity = await scratchIo.create({scratch, parent, uid: currentOwner({real: true}), ...quarantine}); }
      catch (error) { return await earlyFailure((error as {reasonCode?:string}).reasonCode ?? 'execution_failed'); }
      createdScratch = invocation.toolContext;
      try { await scratchIo.prepare({scratch, grants, hostPaths: invocation.toolContext.hostPaths, io: fsp}); }
      catch { return await earlyFailure('execution_failed'); }
      if (sandboxRequest?.commandTool) {
        const codex = resolveLocalCli(sandboxRequest.sandboxCli, context) as LocalCliContext&{reason?:string};
        if (codex.reason) return await earlyFailure('sandbox_cli_required');
        try {
          commandFolders = await prepareCommandTool({artifactDir, dispatchId, worktree: target.realpath, toolContext: invocation.toolContext, codex, homes, userHome,
            request: sandboxRequest, runtimeDir: path.dirname(fileURLToPath(import.meta.url)), runtimePlatforms});
        } catch (error) { return await earlyFailure((error as {reasonCode?:string}).reasonCode ?? 'execution_failed'); }
      }
      if (hostDir) {
        try {
          if (process.platform === 'win32') await mkdirPrivate(hostDir);
          else await fsp.mkdir(hostDir, {mode: 0o700});
          const stat = fs.lstatSync(hostDir);
          if (!directoryOwnedByCurrentUser(hostDir, stat)) throw Error('Host directory changed during creation');
          hostDirIdentity = dirIdentity(stat);
          createdHostDir = hostDir;
          const recovery:Dict = {version: 1, dispatchId, segment: lease.segment ?? 0,
            hostDir: hostDirIdentity, scratch: scratchIdentity, services: [], pending: null};
          for (const id of grants.services) {
            try {
              // A crash during spawn leaves an explicit unverified entry until the identity is published.
              recordHostServiceRecovery(() => {
                recovery.pending = id;
                writeHostServicesSnapshot(artifactDir, recovery);
              });
              hostServices.push(await startService({
                id, dispatchId, scratch, userHome, env, timeoutMs: policy.probeTimeoutMs, io: hostServiceIo,
                onSpawn(pid:number) {
                  recordHostServiceRecovery(() => {
                    const startTime = processStartTime(pid);
                    if (typeof startTime !== 'string' || !DESCENDANT_START.test(startTime)) throw Error('Host service start time unavailable');
                    recovery.services.push({id, pid, pgid: pid, startTime});
                    recovery.pending = null;
                    writeHostServicesSnapshot(artifactDir, recovery);
                  });
                },
              } as Parameters<typeof startHostService>[0]));
            } catch (error) {
              hostServices.push({id, started: false, endpoint: null, cleanup: (error as {cleanup?:string}).cleanup ?? 'ok'});
              throw error;
            }
          }
          await writeServicesFile(scratch, hostServices as Parameters<typeof writeServicesFile>[1]);
        } catch { return await earlyFailure('execution_failed'); }
      }
    }
    if (uiSurfaces && isUiRole(uiRole)) {
      try {
        for (let segment = 0; segment < lease.segment; segment++) {
          await removeLeftoverUiSkills(segmentDirectory(target, lease.workflowId, dispatchId, segment));
        }
        const loaded = await loadUiSkills({hostHome: homes[lease.hostPlatform], userHome, role: uiRole, surfaces: uiSurfaces});
        if (!loaded) throw Error('Missing UI materials');
        uiCopy = await copyUiSkills({loaded, segmentDirectory: artifactDir});
      } catch (error) {
        uiCopyFailure = (error as {uiCopyFailure?: typeof uiCopyFailure}).uiCopyFailure;
        return await failWithProfileCleanup('execution_failed');
      }
    }
    const extra = invocation.grokSandbox ? [
      {label: 'grok-home:config.toml', path: path.join(homes.grok, 'config.toml'), project: grokConfigSecurityProjection},
      {label: 'grok-home:sandbox.toml', path: path.join(homes.grok, 'sandbox.toml')},
    ] : [];
    const snapshot = async () => ({
      ...await snapshotWorktree(target.realpath),
      control: await snapshotControlFiles({gitCommonDir: target.gitCommonDir, gitDir: target.gitDir, worktree: target.realpath, extra}),
    });
    let before;
    const sinceMs = Date.now();
    try { before = await snapshot(); } catch { return await failWithProfileCleanup('execution_failed'); }

    if (invocation.promptFile) {
      let promptFd;
      try {
        promptFd = fs.openSync(invocation.promptFile.path, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
        fs.writeFileSync(promptFd, `${invocation.promptFile.instructions}\n\n${brief}`);
        fs.fchmodSync(promptFd, 0o600);
      } catch { return await failWithProfileCleanup('execution_failed'); }
      finally { if (promptFd !== undefined) fs.closeSync(promptFd); }
    }
    eventsFd = fs.openSync(path.join(artifactDir, 'events.jsonl'), 'a', 0o600);
    if (grokSandboxProfile) {
      try { grokSandboxProfile.eventsBaseline = grokEventsBaseline(homes.grok); }
      catch { return await failWithProfileCleanup('permission_scope_unverified'); }
      if (!verifyGrokSandboxProfile(createdGrokProfile!)) {
        Object.assign(grokSandboxProfile, {removed: false, reason: 'profile_changed_before_spawn'});
        return await earlyFailure('permission_scope_unverified', null, grokProfileRecord());
      }
      spawnAtMs = Date.now();
    }
    // The child is a process-group leader so one signal reaches its descendants. The prompt uses the platform-specific input channel.
    // On win32 the launcher binds the CLI and every descendant to one Job instead; the launcher prefix is added after the args digest (AJ-8).
    let spawnFile = cli.executable, spawnArgs = invocation.args;
    const spawnOptions:Parameters<typeof spawn>[2] = {cwd: target.realpath, env: {...childEnv, ARC_BRIDGE_CHILD: dispatchId}, detached: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false};
    if (win) {
      let launcher:string;
      try { launcher = (options.resolveLauncher ?? (() => resolveRuntimeExecutable('arc-launcher')))(); }
      catch { return await failWithProfileCleanup('launcher_unavailable'); }
      jobName = createJobName({dispatchId});
      ({file: spawnFile, args: spawnArgs} = launcherInvocation({launcher, jobName, noWindow: true, file: cli.executable, args: [...cli.prefixArgs, ...invocation.args]}));
      if (checkWindowsCommandLine(spawnFile, spawnArgs, hostOs)) return await failWithProfileCleanup('command_line_too_long');
      try { writeJobRecord(artifactDir, {version: 1, dispatchId, segment: lease.segment ?? 0, kind: 'child', jobName, launcherPid: null, launcherStartTime: null}); }
      catch { return await failWithProfileCleanup('execution_failed'); }
      // Not detached: this launcher and its Job must end with the supervisor (AJ-7), and it needs the stdio pipes.
      Object.assign(spawnOptions, {detached: false, windowsHide: true});
    }
    child = (options.spawn ?? spawn)(spawnFile, spawnArgs, spawnOptions) as SupervisorChild;
    if (child.pid && !win) tracker = createDescendantTracker({rootPid: child.pid, rootPgid: child.pid, selfPid: process.pid, limit: descendantLimit});
    let exitResolve!:(exit:Exit)=>void;
    const exitPromise = new Promise<Exit>(resolve => { exitResolve = resolve; });
    const observeExit = (exit:Exit) => {
      exited = true;
      if (win && exit.code === JOB_NAME_CONFLICT_EXIT) jobForeign = true;
      clearTimeout(executionTimer);
      exitResolve(exit);
    };
    child.on('exit', (code, signal) => observeExit({code, signal}));
    child.on('error', () => observeExit({code: null, signal: null, spawnError: true}));
    child.stdin.on('error', () => {});
    if (options.afterSpawn) await options.afterSpawn(child); // test injection point for post-spawn failures
    if (platform === 'grok') child.stdin.end();
    else child.stdin.end(invocation.stdinInstructions === undefined ? brief : `${invocation.stdinInstructions}\n\n${brief}`);
    const [stdoutClosed, stderrClosed] = [child.stdout, child.stderr].map(stream => new Promise(resolve => { stream.on('close', resolve); stream.on('error', resolve); }));
    let outputBytes = 0;
    child.stdout.on('data', chunk => { outputBytes += chunk.length; });

    const state:Dict = {init: null, initEval: null, threadId: null, codexEval: null, terminal: false, terminalError: false, resultText: undefined, messages: [], mismatch: null, internal: null};
    let eventsBytes = 0, eventsTruncated = false, stderrLength = 0, contextTask = null;
    const stderrParts:Buffer[] = [];
    let stderrTail:Buffer = Buffer.alloc(0), stderrTruncated = false;
    const terminate = (why:string) => {
      if (terminating || originalGroupGone !== undefined) return;
      terminating = why; termAt = Date.now(); killGroup('SIGTERM');
      killTimers.push(setTimeout(() => {
        killGroup('SIGKILL');
        killTimers.push(setTimeout(() => exitResolve({code: null, signal: null, unobserved: true}), graceMs));
      }, graceMs));
    };
    onStop = () => terminate('supervisor_signal');
    if (stopSignal?.aborted) onStop();
    else stopSignal?.addEventListener('abort', onStop, {once: true});
    const deadline = options.timeoutMs ?? lease.timeoutMinutes * 60000;
    if (!exited) executionTimer = setTimeout(() => terminate('timeout'), deadline);
    let cancelBusy = false;
    timers.add(setInterval(async () => {
      if (cancelBusy || terminating || exited) return;
      cancelBusy = true;
      try { if (await cancelRequested(codexHome, dispatchId)) terminate('cancel'); } catch { /* retried on the next tick */ } finally { cancelBusy = false; }
    }, Math.min(heartbeatMs, 200)));

    const writeEvent = (normalized:Dict) => {
      if (eventsTruncated) return;
      const line = JSON.stringify(eventRecord(normalized)) + '\n', size = Buffer.byteLength(line);
      if (eventsBytes + size > eventsMax) { eventsTruncated = true; return; }
      fs.writeSync(eventsFd!, line); eventsBytes += size;
    };
    const readContext = async () => readCodexTurnContext({codexHome: homes.codex, threadId: state.threadId, delegationNames: policy.codexDelegationCallNames as string[]});
    const watchContext = async () => {
      const limit = Date.now() + codexWaitMs;
      for (;;) {
        const context_ = await readContext();
        if (context_) {
          const evaluation = evaluateCodexContext({context: context_, expected: invocation.expected as Parameters<typeof evaluateCodexContext>[0]['expected'], policy});
          state.codexEval = evaluation;
          if (evaluation.reason && !state.mismatch) { state.mismatch = evaluation.reason; terminate('mismatch'); }
          return;
        }
        if (exited || Date.now() >= limit) return;
        await sleep(100);
      }
    };
    const handle = (raw:Dict) => {
      const normalized = implementation.normalize(raw);
      if (!normalized) return;
      writeEvent(normalized);
      if (platform === 'grok') {
        if (normalized.kind !== 'unknown' && normalized.model !== undefined) {
          if (normalized.model !== invocation.expected.model) state.grokModelMismatch = true;
          state.grokModel = normalized.model;
        }
        if (normalized.kind === 'text' && typeof normalized.text === 'string') state.resultText = (state.resultText ?? '') + normalized.text;
        if (normalized.kind === 'error') state.terminalError = true;
        if (normalized.kind === 'end') {
          state.terminal = true;
          state.terminalError ||= !GROK_CONTRACT.successStopReasons.includes(normalized.stopReason);
          if (normalized.sessionId !== undefined) {
            if (normalized.sessionId !== lease.sessionId) state.grokSessionMismatch = true;
            state.grokSessionId = normalized.sessionId;
          }
        }
        return;
      }
      if (platform === 'gemini') {
        if (normalized.kind !== 'unknown') {
          if (normalized.sessionId) {
            if (normalized.sessionId !== lease.sessionId) state.geminiSessionMismatch = true;
            state.geminiSessionId = normalized.sessionId;
          }
          if (normalized.model) {
            if (normalized.model !== invocation.expected.model) state.geminiModelMismatch = true;
            state.geminiModel = normalized.model;
          }
        }
        if (normalized.kind === 'init') state.init = normalized;
        if (normalized.kind === 'message' && normalized.role === 'assistant' && typeof normalized.text === 'string') {
          state.resultText = (state.resultText ?? '') + normalized.text;
        }
        if (normalized.kind === 'result') {
          state.terminal = true; state.terminalError ||= normalized.isError === true;
        }
        return;
      }
      if (normalized.kind === 'init') {
        state.init = normalized; state.initEval = evaluateClaudeInit({init: normalized, expected: invocation.expected as Parameters<typeof evaluateClaudeInit>[0]['expected']});
        if (state.initEval.reason && !state.mismatch) { state.mismatch = state.initEval.reason; terminate('mismatch'); }
      } else if (normalized.kind === 'result') {
        state.terminal = true; state.terminalError = normalized.isError === true; state.resultText = normalized.resultText;
        if (state.terminalError && typeof normalized.resultText === 'string') state.messages.push(normalized.resultText);
      } else if (normalized.kind === 'thread') {
        if (normalized.threadId && !state.threadId) { state.threadId = normalized.threadId; contextTask = watchContext().catch(() => {}); }
      } else if (normalized.kind === 'turn_completed') state.terminal = true;
      else if (normalized.kind === 'turn_failed') { state.terminal = true; state.terminalError = true; if (normalized.message) state.messages.push(normalized.message); }
      else if (normalized.kind === 'warning' && normalized.message) state.messages.push(normalized.message);
    };
    const parser = createLineParser(raw => { try { handle(raw); } catch { /* an unexpected event shape never stops observation */ } });
    child.stdout.on('data', chunk => { try { parser.push(chunk); } catch { /* keep the supervisor alive */ } });
    child.stderr.on('data', chunk => { if (stderrLength < STDERR_LIMIT) { stderrParts.push(chunk); stderrLength += chunk.length; } });
    child.stderr.on('data', chunk => {
      const bytes = Buffer.concat([stderrTail, chunk]);
      stderrTruncated ||= bytes.length > CLI_ERROR_READ;
      stderrTail = bytes.subarray(-CLI_ERROR_READ);
    });
    const cliError = () => cliErrorOf(stderrTail, stderrTruncated, childEnv);

    // Output listeners must be attached before any await: Node drains and discards unread stdio once the child exits.
    try {
      const startTime = child.pid ? processStartTime(child.pid, hostIo) ?? 'unavailable' : null;
      if (startTime === null) throw Error('Child did not start');
      if (win) writeJobRecord(artifactDir, {version: 1, dispatchId, segment: lease.segment ?? 0, kind: 'child', jobName: jobName!, launcherPid: child.pid!, launcherStartTime: startTime === 'unavailable' ? null : startTime});
      await locked(async () => {
        const current = await readLease(codexHome, dispatchId, {runtimePlatforms});
        if (!mine(current)) throw Error('Lease changed before the child was recorded');
        await writeLease(codexHome, {...current, state: 'running', child: {pid: child!.pid, startTime}}, {runtimePlatforms});
      });
      // The Job already binds every descendant on win32, so no descendant record is kept (AJ-5).
      if (!win) {
        queueDescendantSample();
        descendantTimer = setInterval(queueDescendantSample, descendantSampleMs);
        timers.add(descendantTimer);
      }
    } catch { state.internal = 'execution_failed'; terminate('internal'); }

    let exit = await exitPromise;
    // A cancel request whose own SIGTERM stopped the child before the marker poll ran still counts as a cancel, and the group is reaped the same way.
    if (!terminating && !exit.unobserved && (exit.signal || !state.terminal) && await cancelRequested(codexHome, dispatchId)) { terminating = 'cancel'; termAt = Date.now(); }
    // A leader that exited on its own may leave descendants in the process group: they are stopped (SIGTERM, grace, SIGKILL) before the post-run snapshot is taken.
    let orphanGroupReaped = false;
    if (!termAt && !exit.unobserved && child?.pid && groupAlive()) { orphanGroupReaped = true; termAt = Date.now(); killGroup('SIGTERM'); }
    if (termAt && !exit.unobserved && !await reapGroup()) exit = {code: null, signal: null, unobserved: true};
    stopGroupSignals(!exit.unobserved);
    const escapes = await finishDescendants();
    await Promise.race([Promise.all([stdoutClosed, stderrClosed]), sleep(1000)]);
    parser.end();
    if (contextTask) await contextTask;
    for (const timer of timers) { clearInterval(timer); clearTimeout(timer); }
    timers.clear();
    fs.closeSync(eventsFd); eventsFd = null;

    if (exit.unobserved) {
      // The child was signalled but its exit was never observed: the slot stays occupied.
      const claims = {...lease.claims, terminal: {level: 'unverified', source: 'none'}};
      await writeRecord({state: 'unknown', reasons: [...(terminating === 'timeout' ? ['timeout'] : []), 'terminal_state_unverified'], terminatedBy: terminating, eventsTruncated, ignoredLines: parser.ignored, lineOverflow: parser.overflow, ...retainGrokProfile(), ...escapes}, true).catch(() => {});
      await locked(async () => {
        const current = await readLease(codexHome, dispatchId, {runtimePlatforms});
        if (current && !TERMINAL_STATES.includes(current.state)) await writeLease(codexHome, {...current, state: 'unknown', claims, reasons: [...(terminating === 'timeout' ? ['timeout'] : []), 'terminal_state_unverified'].map(reason)}, {runtimePlatforms});
      });
      return;
    }

    if (win) {
      // 0xA4C0 is always a Job name conflict; the usage, spawn and job codes count only when the CLI produced no output, so a CLI that happens to end with the same code is not misread.
      const launcherFailure = exit.code === JOB_NAME_CONFLICT_EXIT ? 'job_name_conflict'
        : !terminating && exit.code !== null && (Object.values(LAUNCHER_EXIT) as number[]).includes(exit.code) && outputBytes + stderrLength === 0 ? 'launcher_unavailable' : null;
      if (launcherFailure) return await failWithProfileCleanup(launcherFailure, child.pid ?? null, {exit: {code: exit.code, signal: exit.signal}, ...cliError()});
    }

    let after = null;
    const otherOwners = await locked(async () => {
      const worktree = target.realpath;
      const own = await readWorktreeRecord(codexHome, dispatchId);
      if (own?.segment !== lease.segment || own.worktree !== worktree) return [];
      const leases = await listLeases(codexHome, {runtimePlatforms});
      const records = new Map();
      for (const item of leases) {
        if (item.dispatchId !== dispatchId && item.route === 'bridge' && (item.role === 'arc_implementer' || item.role === 'arc_tester')) {
          records.set(item.dispatchId, await readWorktreeRecord(codexHome, item.dispatchId));
        }
      }
      return worktreeWriters({leases, records, dispatchId, worktree, terminalSinceMs: sinceMs, excludeUnknown: true});
    }).catch(() => []);
    try { after = await snapshot(); } catch { after = null; }
    const headAdvance = after ? await observeHeadAdvance(target.realpath, before, after, lease.role, lease.allowedPaths) : null;
    const violations = after ? detectViolations({role: lease.role, allowedPaths: lease.allowedPaths, before, after, headAdvance, otherOwners} as Parameters<typeof detectViolations>[0]) : {reason: null, changedPaths: [], headChanged: false, refsChanged: false, controlChanged: [], toleratedRefs: [], toleratedControl: [], toleratedCommitPaths: [], attributedPaths: []};
    const codes = [];
    if (state.mismatch) codes.push(state.mismatch);
    if (state.internal) codes.push(state.internal);
    const terminalClaim = {level: 'runtime-observed', source: 'supervisor-exit', observed: {exitCode: exit.code, signal: exit.signal}};
    const observation = await implementation.observe({state, invocation, homes, requested, terminalClaim, lease, readContext, policy});
    let {claims, sessionId} = observation;
    const {effortMismatch} = observation;
    const cancelledBeforeIdentity = (platform === 'gemini' || platform === 'grok') && terminating === 'cancel' && !implementation.session(state);
    if (observation.reason && !(cancelledBeforeIdentity && observation.reason === 'execution_identity_unverified') && !codes.includes(observation.reason)) codes.push(observation.reason);
    if (platform === 'gemini' && terminating !== 'cancel' && (exit.code !== 0 || exit.signal || state.terminalError)) codes.push('execution_failed');
    if (platform === 'grok' && terminating !== 'cancel' && (exit.code !== 0 || exit.signal || state.terminalError || !state.terminal)) codes.push('execution_failed');
    if (effortMismatch) codes.push('model_effort_mismatch');
    if (grokSandboxProfile) {
      const {eventsBaseline: baseline, name} = grokSandboxProfile;
      const {ok, reason, applied} = readGrokProfileApplied({grokHome: homes.grok, baseline, spawnAtMs, name, worktreeRealpath: target.realpath} as Parameters<typeof readGrokProfileApplied>[0]);
      if (ok) grokSandboxProfile.applied = applied;
      else if (!(terminating === 'cancel' && reason === 'no_candidate')) codes.push('permission_scope_mismatch');
    }
    cleanGrokProfile();
    if (violations.reason || profileViolation) codes.push(violations.reason ?? 'permission_violation_observed');
    if (after === null) claims.permissions = {level: 'unverified', source: 'worktree-snapshot', details: 'post-run snapshot unavailable'};
    if (violations.reason || profileViolation) claims.permissions = {...claims.permissions, level: 'unverified', details: 'permission violation observed'};
    if (terminating === 'timeout') codes.push('timeout');

    const resultPath = platform === 'grok' && (exit.code !== 0 || exit.signal) ? null : await implementation.resultPath(state, resultFile);
    if (resultPath) await fsp.chmod(resultPath, 0o600);

    let finalState = 'failed';
    const observedSession = implementation.session(state);
    if (!codes.length && terminating === 'cancel') finalState = 'cancelled';
    else if (!codes.length) {
      const failure = classifyFailure({exitCode: exit.code, signal: exit.signal, terminal: state.terminal, terminalError: state.terminalError, messages: [...state.messages, Buffer.concat(stderrParts).toString('utf8')]});
      if (failure) codes.push(failure);
      else if (!resultPath) codes.push('invalid_output');
      finalState = codes.length ? 'failed' : 'completed';
      if (finalState === 'completed' && !observedSession) {
        // Without a session id the execution identity cannot be tied to this dispatch: the slot stays occupied.
        finalState = 'unknown'; codes.push('execution_identity_unverified');
        claims.identity = {level: 'unverified', source: 'none'};
      }
    }
    if ((platform === 'gemini' || platform === 'grok') && codes.includes('execution_identity_unverified') && terminating !== 'cancel') finalState = 'unknown';
    if (lease.sessionId && observedSession && observedSession !== lease.sessionId && finalState !== 'cancelled') {
      // A resumed segment must continue the recorded session; a different observed id leaves the slot occupied.
      finalState = 'unknown'; sessionId = lease.sessionId; if (!codes.includes('execution_identity_unverified')) codes.push('execution_identity_unverified');
      claims.identity = {level: 'unverified', source: 'none'};
    }
    if (exit.spawnError && !codes.length) { codes.push('execution_failed'); finalState = 'failed'; }
    if ((finalState === 'completed' || finalState === 'cancelled') && codes.includes('permission_scope_mismatch')) finalState = 'failed';
    let uiEvidence: unknown;
    let uiProblems: UiProblem[] | undefined;
    if (finalState === 'completed' && uiSurfaces && isUiRole(uiRole)) {
      const parsed = await resultUiEvidence(resultPath!);
      uiProblems = parsed.problems.length ? parsed.problems : uiEvidenceProblems({role: uiRole, surfaces: uiSurfaces, evidence: parsed.evidence});
      if (uiProblems.length) {
        finalState = 'failed';
        codes.push('ui_evidence_required');
      } else {
        uiEvidence = parsed.evidence;
      }
    }
    const controlFiles = violations.controlChanged.length ? {controlFiles: {changed: violations.controlChanged}} : {};
    const tolerated = toleratedRecord(violations);
    await writeRecord({state: finalState, reasons: [...new Set(codes)], exit: {code: exit.code, signal: exit.signal}, terminatedBy: terminating, eventsTruncated, ignoredLines: parser.ignored, lineOverflow: parser.overflow, violations: {changedPaths: violations.changedPaths, headChanged: violations.headChanged, refsChanged: violations.refsChanged}, ...controlFiles, ...(tolerated ? {tolerated} : {}), ...(orphanGroupReaped ? {orphanGroupReaped: true} : {}), argsDigest: invocation.argsDigest, resultPath, ...grokProfileRecord(), ...(platform === 'gemini' ? {unverifiedContracts: {delegation: GEMINI_CONTRACT.delegation}} : platform === 'grok' ? {unverifiedContracts: {delegation: GROK_CONTRACT.delegation}} : {}), ...escapes, ...(uiProblems ? {uiEvidence: {valid: uiProblems.length === 0, problems: uiProblems}} : {}), ...(finalState === 'failed' && (exit.code !== 0 || exit.signal) ? cliError() : {})});
    await commit(finalState, codes, claims, {sessionId, resultPath, uiEvidence, uiProblems});
  } catch {
    // Unexpected failure after the child started: stop it, then record a failed state if the child is gone.
    const spawnedPid = child?.pid ?? null;
    clearTimeout(executionTimer);
    let stopped = originalGroupGone ?? true;
    if (spawnedPid && originalGroupGone === undefined) { if (!termAt) { termAt = Date.now(); killGroup('SIGTERM'); } stopped = await reapGroup().catch(() => false); }
    stopGroupSignals(stopped);
    const escapes = await finishDescendants();
    const details = {...escapes, ...(terminating === 'supervisor_signal' ? {terminatedBy: terminating} : {})};
    for (const timer of timers) { clearInterval(timer); clearTimeout(timer); }
    if (stopped) await failWithProfileCleanup('execution_failed', spawnedPid, details).catch(() => {});
    else {
      const codes = ['execution_failed', 'terminal_state_unverified'];
      await writeRecord({state: 'unknown', reasons: codes, spawned: true, childPid: spawnedPid, ...retainGrokProfile(), ...details}, true).catch(() => {});
      await locked(async () => {
      const current = await readLease(codexHome, dispatchId, {runtimePlatforms});
      if (current && !TERMINAL_STATES.includes(current.state)) await writeLease(codexHome, {...current, state: 'unknown', reasons: codes.map(reason)}, {runtimePlatforms});
      }).catch(() => {});
    }
  } finally {
    if (onStop) stopSignal?.removeEventListener('abort', onStop);
    clearTimeout(executionTimer);
    for (const timer of timers) { clearInterval(timer); clearTimeout(timer); }
    if (eventsFd !== null) { try { fs.closeSync(eventsFd); } catch { /* closed */ } }
  }
}

const isMain = () => { try { return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } };
if (isMain()) {
  const [, , codexHome, dispatchId, cwd, userHome] = process.argv;
  const controller = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => controller.abort());
  runSupervisor({codexHome, dispatchId, cwd, userHome, env: process.env, stopSignal: controller.signal}).then(() => process.exit(0), () => process.exit(1));
}
