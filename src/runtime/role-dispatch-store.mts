// Global dispatch lease storage. Every write assumes the caller holds arc-role-platform-routing.lock.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {currentOwner, isOwnedByCurrentUser, mkdirPrivate, openDirectoryNoFollowSync, replaceFile, setPrivate} from './host-native.mjs';
import {runtimeRegistryOf} from './platform-registry.mjs';
import {displayRoutingRole} from './role-routing-config.mjs';
import {validateToolAccess} from './tool-access.mjs';
import {validLeaseUi} from './ui-evidence.mjs';
import type {PlatformRegistry, RegistryContext} from './platform-registry.mjs';

// Dispatch lease record JSON (version 1-5 keys, tool access, gate, UI); validateLease checks every field before use.
export type Lease=Record<string,any>;
// Summary, sidecar record and config role JSON (auto-cancel results, worktree and repository records, routing config roles).
type Dict=Record<string,any>;
// Single field of a dispatch lease or sidecar record read from JSON; validated by the caller.
type JsonInput=any;
type LeaseOptions=(RegistryContext&{registry?:PlatformRegistry;config?:{roles:Record<string,Dict>}})|null|undefined;

export const NON_TERMINAL_STATES = Object.freeze(['reserved', 'starting', 'running', 'unknown']);
export const TERMINAL_STATES = Object.freeze(['completed', 'failed', 'cancelled']);
const KEYS = ['version', 'dispatchId', 'workflowId', 'taskId', 'requestId', 'role', 'route', 'hostPlatform', 'executionEnvironment', 'revision', 'profileHash', 'argsDigest', 'state', 'supervisor', 'child', 'sessionId', 'timeoutMinutes', 'claims', 'reasons', 'allowedPaths', 'resultPath', 'segment', 'nativeAgentId', 'createdAt', 'updatedAt'];
const ID = /^[A-Za-z0-9._-]{1,128}$/;
const isObject = (value:JsonInput) => value && typeof value === 'object' && !Array.isArray(value);
const hasExactKeys = (value:JsonInput, keys:string[]) => Boolean(isObject(value)) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = (value:JsonInput) => typeof value === 'string' && value.length > 0;
const nullableText = (value:JsonInput) => value === null || text(value);
const process_ = (value:JsonInput) => value === null || isObject(value) && Object.keys(value).length === 2 && Number.isInteger(value.pid) && value.pid > 0 && text(value.startTime);
const textValue = (value:JsonInput) => typeof value === 'string' && /^[^\p{Cc}]{1,256}$/u.test(value);
const validRelativePath = (value:JsonInput) => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  !value.includes('\0') && !value.startsWith('/') && !/^[A-Za-z]:/.test(value) &&
  value.replace(/\/$/, '').split('/').every(part => part && part !== '..');
const validHash = (value:JsonInput) => typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value);

export function validLeaseGate(role:string, gate:JsonInput) {
  if (role === 'arc_tester') {
    if (gate?.kind !== 'tester') return false;
    if (hasExactKeys(gate, ['kind', 'mode'])) return ['task', 'final', 'baseline'].includes(gate.mode);
    return hasExactKeys(gate, ['kind', 'mode', 'finalScope']) && gate.mode === 'final' &&
      ['initial', 'shard', 'recheck'].includes(gate.finalScope);
  }
  if (role !== 'arc_implementer') return gate === null;
  if (gate?.kind === 'plan-omitted') {
    return hasExactKeys(gate, ['kind', 'depth', 'omissionReason']) &&
      ['Direct', 'Small', 'Scoped', 'Spike'].includes(gate.depth) && textValue(gate.omissionReason);
  }
  if (!hasExactKeys(gate, ['kind', 'depth', 'approvalRef', 'head', 'documents']) || gate.kind !== 'plan' ||
      !['Planned', 'Architectural'].includes(gate.depth) || !textValue(gate.approvalRef) ||
      typeof gate.head !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(gate.head) ||
      !Array.isArray(gate.documents) || gate.documents.length < 1 || gate.documents.length > 16) return false;

  const paths = new Set<string>(), kinds = new Set<string>();
  for (const document of gate.documents) {
    if (!hasExactKeys(document, ['kind', 'path', 'approvedSha256', 'pendingSha256', 'status']) ||
        !['plan', 'spec', 'design'].includes(document.kind) || !validRelativePath(document.path) || paths.has(document.path) ||
        !validHash(document.approvedSha256) || (document.pendingSha256 !== null && !validHash(document.pendingSha256)) ||
        document.pendingSha256 === document.approvedSha256 || !['ok', 'pending'].includes(document.status) ||
        (document.status === 'pending' && document.pendingSha256 === null)) return false;
    paths.add(document.path);
    kinds.add(document.kind);
  }
  return kinds.has('plan') && kinds.has('spec') === (gate.depth === 'Architectural') && (!kinds.has('design') || gate.depth === 'Planned');
}

export const cleanupEligibleLease = (lease:Lease) =>
  (lease.route === 'native' && NON_TERMINAL_STATES.includes(lease.state)) ||
  (lease.route === 'bridge' && lease.state === 'reserved');

export const dispatchDirectory = (codexHome:string) => path.join(codexHome, 'arc-role-dispatch');
const leasePath = (codexHome:string, dispatchId:string) => {
  if (typeof dispatchId !== 'string' || !ID.test(dispatchId) || dispatchId.startsWith('.')) throw Error('Invalid dispatch id');
  return path.join(dispatchDirectory(codexHome), `${dispatchId}.json`);
};
export function validateLease(value:Lease, options?:LeaseOptions) {
  const version = value?.version;
  const hasGate = version === 4 || version === 5;
  const hasToolAccess = version === 3 || hasGate;
  const keys:string[] = [...KEYS];
  if (version === 2 || hasToolAccess) keys.push('targetPlatform');
  if (hasToolAccess) keys.push('toolAccess');
  if (hasGate) keys.push('gate');
  if (version === 5) keys.push('ui');
  if (!hasExactKeys(value, keys)) throw Error('Invalid lease keys');
  const registry = options?.registry ?? runtimeRegistryOf(options);
  const needsToolAccessValidation = hasToolAccess && !(hasGate && value.toolAccess === null);
  const normalized = needsToolAccessValidation ? validateToolAccess(value.role, value.toolAccess) : null;
  const ok = [1, 2, 3, 4, 5].includes(version) && typeof value.dispatchId === 'string' && ID.test(value.dispatchId) && !value.dispatchId.startsWith('.')
    && ['workflowId', 'taskId', 'requestId', 'role', 'executionEnvironment', 'revision', 'createdAt', 'updatedAt'].every(key => text(value[key]))
    && ['native', 'bridge'].includes(value.route) && registry.isPlatformId(value.hostPlatform)
    && (version === 1 || registry.isPlatformId(value.targetPlatform)
      && (value.route === 'native' ? value.targetPlatform === value.hostPlatform : value.targetPlatform !== value.hostPlatform)
      && (!options?.config || Object.values(options.config.roles).some(role => role.platform === value.targetPlatform)))
    && (!needsToolAccessValidation || normalized !== null && isDeepStrictEqual(normalized, value.toolAccess))
    && (!hasGate || validLeaseGate(value.role, value.gate))
    && (version !== 5 || validLeaseUi(value.role, value.state, value.ui))
    && nullableText(value.profileHash) && nullableText(value.argsDigest) && nullableText(value.sessionId) && nullableText(value.resultPath) && nullableText(value.nativeAgentId)
    && [...NON_TERMINAL_STATES, ...TERMINAL_STATES].includes(value.state) && process_(value.supervisor) && process_(value.child)
    && Number.isInteger(value.timeoutMinutes) && value.timeoutMinutes > 0 && Number.isInteger(value.segment) && value.segment >= 0
    && (value.claims === null || isObject(value.claims)) && Array.isArray(value.reasons) && Array.isArray(value.allowedPaths) && value.allowedPaths.every(text);
  if (!ok) throw Error('Invalid lease values');
  return structuredClone(value);
}
/** Creates the lease directory when missing. An existing one must be a real directory owned by the current user and has its group and other access removed (0700 when the owner has full access); anything else is refused. */
export async function ensureDispatchDirectory(codexHome:string, options:{uid?:number}
  & NonNullable<Parameters<typeof mkdirPrivate>[2]> & NonNullable<Parameters<typeof setPrivate>[2]> = {}) {
  const directory = dispatchDirectory(codexHome);
  if ((options.platform ?? process.platform) === 'win32') {
    await mkdirPrivate(directory, {recursive: true}, options);
    const fd = openDirectoryNoFollowSync(directory, options);
    try {
      if (!isOwnedByCurrentUser(fd, options)) throw Error('Dispatch directory is not owned by the current user');
      setPrivate(fd, undefined, options);
    } finally { fs.closeSync(fd); }
    return directory;
  }
  const uid = options.uid ?? currentOwner({real: true});
  await fsp.mkdir(directory, {recursive: true, mode: 0o700});
  const stat = await fsp.lstat(directory);
  if (!stat.isDirectory()) throw Error('Dispatch path is not a directory');
  if (stat.uid !== uid) throw Error('Dispatch directory is not owned by the current user');
  if ((stat.mode & 0o077) !== 0) await fsp.chmod(directory, stat.mode & 0o700); // only tightens: owner bits are never widened, so a sandbox-restricted directory still fails on write
  return directory;
}
export async function createLease(codexHome:string, lease:Lease, options?:LeaseOptions) {
  const value = validateLease(lease, options);
  const role = displayRoutingRole(value.role);
  if (role !== null && role !== value.role) throw Error('Cannot create a lease with a legacy dispatch role');
  await ensureDispatchDirectory(codexHome);
  const handle = await fsp.open(leasePath(codexHome, value.dispatchId), 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
  return value;
}
export async function readLease(codexHome:string, dispatchId:string, options?:LeaseOptions) {
  let bytes:string;
  try { bytes = await fsp.readFile(leasePath(codexHome, dispatchId), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  return validateLease(JSON.parse(bytes), options);
}
export async function writeLease(codexHome:string, lease:Lease, {now = Date.now(), runtimePlatforms}:{now?:number;runtimePlatforms?:RegistryContext['runtimePlatforms']} = {}) {
  await ensureDispatchDirectory(codexHome);
  const value = validateLease({...lease, updatedAt: new Date(now).toISOString()}, {runtimePlatforms}), target = leasePath(codexHome, value.dispatchId);
  const temp = path.join(dispatchDirectory(codexHome), `.${value.dispatchId}.${crypto.randomUUID()}.tmp`);
  try {
    const handle = await fsp.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
    await replaceFile(temp, target);
  } catch (error) { await fsp.unlink(temp).catch(() => {}); throw error; }
  return value;
}
const HEARTBEAT_SUFFIX = '.heartbeat.json';
const WORKTREE_SUFFIX = '.worktree';
const REPOSITORY_SUFFIX = '.repository';
const leaseFiles = async (codexHome:string) => {
  try { return (await fsp.readdir(dispatchDirectory(codexHome))).filter(name => name.endsWith('.json') && !name.endsWith(HEARTBEAT_SUFFIX) && !name.startsWith('.')).sort(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
};
export async function listLeases(codexHome:string, options?:LeaseOptions) {
  const leases:Lease[] = [];
  for (const name of await leaseFiles(codexHome)) leases.push(validateLease(JSON.parse(await fsp.readFile(path.join(dispatchDirectory(codexHome), name), 'utf8')), options));
  return leases;
}

export function staleReservedLease(lease:Lease, now:number, staleMs:number) {
  if (lease.state !== 'reserved') return false;
  const unstarted = lease.route === 'native' ? lease.nativeAgentId === null : lease.supervisor === null && lease.child === null;
  return unstarted && now - Date.parse(lease.updatedAt) >= staleMs;
}

/** The caller holds the routing lock. Read the complete store before changing any lease. */
export async function autoCancelStaleReserved(codexHome:string, {now, staleMs, runtimePlatforms, beforeCancel = null, keep}:{now:number;staleMs:number;runtimePlatforms?:RegistryContext['runtimePlatforms'];beforeCancel?:((lease:Lease)=>unknown)|null;keep?:ReadonlySet<string>}) {
  const cancelled:Dict[] = [], failed:string[] = [];
  const leases = await listLeases(codexHome, {runtimePlatforms});
  for (const candidate of leases) {
    if (keep?.has(candidate.dispatchId) || !staleReservedLease(candidate, now, staleMs)) continue;
    const {dispatchId} = candidate;
    try {
      const lease = await readLease(codexHome, dispatchId, {runtimePlatforms});
      if (!lease || !staleReservedLease(lease, now, staleMs)) continue;
      const terminal = {level: 'runtime-observed', source: 'stale-reserved-auto-cancel', observed: 'cancelled'};
      try { await beforeCancel?.(lease); } catch { /* Recovery must not prevent cancelling a stale reservation. */ }
      await writeLease(codexHome, {...lease, state: 'cancelled', reasons: [], claims: {...lease.claims, terminal}}, {now, runtimePlatforms});
      const {role, route, workflowId, updatedAt} = lease;
      cancelled.push({dispatchId, role: displayRoutingRole(role) ?? role, route, workflowId, updatedAt});
    } catch {
      failed.push(dispatchId);
    }
  }
  return {cancelled, failed};
}

export function autoCancelFields({cancelled, failed}:{cancelled:Dict[];failed:string[]}) {
  const fields:Dict = {};
  if (cancelled.length) fields.autoCancelled = cancelled.slice(0, 20);
  if (cancelled.length > 20) fields.autoCancelledTotal = cancelled.length;
  if (failed.length) fields.autoCancelFailed = failed;
  return fields;
}

export function blockingDispatchesOf(live:Lease[]) {
  const time = (lease:Lease) => {
    const parsed = Date.parse(lease.updatedAt);
    return Number.isFinite(parsed) ? parsed : Infinity;
  };
  const items = [...live].sort((a, b) => time(a) - time(b)).slice(0, 20).map(lease => {
    const {dispatchId, role, route, state, workflowId, updatedAt} = lease;
    return {dispatchId, role: displayRoutingRole(role) ?? role, route, state, workflowId, updatedAt, cleanupEligible: cleanupEligibleLease(lease)};
  });
  return {total: live.length, items};
}

/** Removes only terminal leases whose updatedAt is older than retentionMs. Failures are counted, never thrown. */
export async function pruneTerminalLeases(codexHome:string, {now = Date.now(), retentionMs, runtimePlatforms}:{now?:number;retentionMs:number;runtimePlatforms?:RegistryContext['runtimePlatforms']}) {
  let removed = 0, errors = 0, names:string[];
  try { names = await leaseFiles(codexHome); } catch { return {removed, errors: 1}; }
  for (const name of names) {
    const file = path.join(dispatchDirectory(codexHome), name);
    try {
      const lease = validateLease(JSON.parse(await fsp.readFile(file, 'utf8')), {runtimePlatforms});
      const updated = Date.parse(lease.updatedAt);
      if (!TERMINAL_STATES.includes(lease.state) || !Number.isFinite(updated) || now - updated <= retentionMs) continue;
      await fsp.unlink(file); removed += 1;
      for (const suffix of [HEARTBEAT_SUFFIX, '.cancel', WORKTREE_SUFFIX, REPOSITORY_SUFFIX]) await fsp.unlink(sidecarPath(codexHome, lease.dispatchId, suffix)).catch(() => {});
    } catch { errors += 1; }
  }
  return {removed, errors};
}
/** Reads the concurrent limit from a v1 or v2 limits file after validating its schema. */
export function readHostLimits(hostHome:string) {
  const values:Record<string,number> = {};
  for (const raw of fs.readFileSync(path.join(hostHome, 'skills', 'arc', 'limits.toml'), 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([a-z_]+)[ \t]*=[ \t]*(\d+)[ \t]*(?:#.*)?$/.exec(line);
    if (!match || !['version', 'max_total_subagents', 'max_concurrent_subagents'].includes(match[1]) || Object.hasOwn(values, match[1])) throw Error('Invalid limits file');
    const value = Number(match[2]);
    if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid limits file');
    values[match[1]] = value;
  }
  const {version, max_concurrent_subagents: maxConcurrent, max_total_subagents: legacyTotal} = values;
  if (maxConcurrent === undefined || !((version === 1 && legacyTotal !== undefined) || (version === 2 && legacyTotal === undefined))) throw Error('Invalid limits file');
  return {maxConcurrent};
}

const sidecarPath = (codexHome:string, dispatchId:string, suffix:string) => path.join(dispatchDirectory(codexHome), `${path.basename(leasePath(codexHome, dispatchId), '.json')}${suffix}`);
const validWorktree = (segment:JsonInput, worktree:unknown) => Number.isInteger(segment) && segment >= 0 && typeof worktree === 'string' && path.isAbsolute(worktree);

/** Records the worktree for one segment while the caller holds the routing lock. */
export async function writeWorktreeRecord(codexHome:string, dispatchId:string, {segment, worktree}:{segment:number;worktree:string}) {
  if (!validWorktree(segment, worktree)) throw Error('Invalid worktree record');
  const target = sidecarPath(codexHome, dispatchId, WORKTREE_SUFFIX);
  const temp = path.join(dispatchDirectory(codexHome), `.${dispatchId}.${crypto.randomUUID()}.wt.tmp`);
  try {
    const handle = await fsp.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({version: 1, dispatchId, segment, worktree}) + '\n'); } finally { await handle.close(); }
    await replaceFile(temp, target);
  } catch (error) { await fsp.unlink(temp).catch(() => {}); throw error; }
}

export async function readWorktreeRecord(codexHome:string, dispatchId:string) {
  try {
    const value = JSON.parse(await fsp.readFile(sidecarPath(codexHome, dispatchId, WORKTREE_SUFFIX), 'utf8'));
    if (!isObject(value) || Object.keys(value).length !== 4 || value.version !== 1 ||
        value.dispatchId !== dispatchId || !validWorktree(value.segment, value.worktree)) return null;
    return value;
  } catch { return null; }
}

export async function removeWorktreeRecord(codexHome:string, dispatchId:string) {
  try { await fsp.unlink(sidecarPath(codexHome, dispatchId, WORKTREE_SUFFIX)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

const validRepository = (repository:unknown) => typeof repository === 'string' && repository.length > 0 && repository.length <= 4096 &&
  !repository.includes('\0') && path.isAbsolute(repository) && path.normalize(repository) === repository;

/** Records the repository while the caller holds the routing lock. */
export async function writeRepositoryRecord(codexHome:string, dispatchId:string, {repository}:{repository:string}) {
  if (!validRepository(repository)) throw Error('Invalid repository record');
  const target = sidecarPath(codexHome, dispatchId, REPOSITORY_SUFFIX);
  await ensureDispatchDirectory(codexHome);
  const temp = path.join(dispatchDirectory(codexHome), `.${dispatchId}.${crypto.randomUUID()}.repo.tmp`);
  try {
    const handle = await fsp.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({version: 1, dispatchId, repository}) + '\n'); } finally { await handle.close(); }
    await replaceFile(temp, target);
  } catch (error) { await fsp.unlink(temp).catch(() => {}); throw error; }
}

export async function readRepositoryRecord(codexHome:string, dispatchId:string) {
  const target = sidecarPath(codexHome, dispatchId, REPOSITORY_SUFFIX);
  try {
    const value = JSON.parse(await fsp.readFile(target, 'utf8'));
    if (!hasExactKeys(value, ['version', 'dispatchId', 'repository']) || value.version !== 1 ||
        value.dispatchId !== dispatchId || !validRepository(value.repository)) return null;
    return value;
  } catch { return null; }
}

export async function removeRepositoryRecord(codexHome:string, dispatchId:string) {
  try { await fsp.unlink(sidecarPath(codexHome, dispatchId, REPOSITORY_SUFFIX)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

export function sameRepositoryLease({lease, record, repository}:{lease:Lease;record:Dict|null;repository:string|null}) {
  if (repository === null) return true;
  if (record !== null) return record.repository === repository;
  if (typeof lease.resultPath === 'string') {
    const prefix = path.join(repository, 'arc', 'workflows', lease.workflowId, 'dispatches', lease.dispatchId) + path.sep;
    return lease.resultPath.startsWith(prefix);
  }
  return true;
}

export function worktreeWriters({leases, records, dispatchId, worktree, terminalSinceMs, excludeUnknown = false}:{leases:Lease[];records:Map<string,Dict>;dispatchId:string;worktree:string;terminalSinceMs:number|null;excludeUnknown?:boolean}) {
  const writers = leases.filter(lease => {
    if (lease.dispatchId === dispatchId || lease.route !== 'bridge' ||
        (lease.role !== 'arc_implementer' && lease.role !== 'arc_tester') || !lease.allowedPaths.length) return false;
    if (excludeUnknown && lease.state === 'unknown') return false;
    const record = records.get(lease.dispatchId);
    if (!record || record.segment !== lease.segment || record.worktree !== worktree) return false;
    return (lease.state !== 'reserved' && NON_TERMINAL_STATES.includes(lease.state)) ||
      (terminalSinceMs !== null && TERMINAL_STATES.includes(lease.state) && Date.parse(lease.updatedAt) >= terminalSinceMs);
  });
  return writers.sort((a, b) => a.dispatchId < b.dispatchId ? -1 : a.dispatchId > b.dispatchId ? 1 : 0)
    .map(({dispatchId, allowedPaths}) => ({dispatchId, allowedPaths}));
}

/** The supervisor alone writes its heartbeat; no routing lock is needed because the file is replaced atomically and holds no lease state. */
export async function writeHeartbeat(codexHome:string, dispatchId:string, {at, pid}:{at:number;pid:number}) {
  if (!Number.isFinite(at) || !Number.isInteger(pid) || pid <= 0) throw Error('Invalid heartbeat');
  const target = sidecarPath(codexHome, dispatchId, HEARTBEAT_SUFFIX), temp = path.join(dispatchDirectory(codexHome), `.${dispatchId}.${crypto.randomUUID()}.hb.tmp`);
  try {
    const handle = await fsp.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify({at, pid}) + '\n'); } finally { await handle.close(); }
    await replaceFile(temp, target);
  } catch (error) { await fsp.unlink(temp).catch(() => {}); throw error; }
}
export async function readHeartbeat(codexHome:string, dispatchId:string) {
  try {
    const value = JSON.parse(await fsp.readFile(sidecarPath(codexHome, dispatchId, HEARTBEAT_SUFFIX), 'utf8'));
    return isObject(value) && Number.isFinite(value.at) && Number.isInteger(value.pid) ? {at: value.at, pid: value.pid} : null;
  } catch { return null; }
}
/** Marker file asking the supervisor to stop the child; the supervisor polls for it. */
export async function requestCancel(codexHome:string, dispatchId:string) {
  const handle = await fsp.open(sidecarPath(codexHome, dispatchId, '.cancel'), 'a', 0o600);
  await handle.close();
}
/** Removes a stale cancel marker before a resumed segment starts; the caller holds the routing lock. */
export async function clearCancel(codexHome:string, dispatchId:string) {
  try { await fsp.unlink(sidecarPath(codexHome, dispatchId, '.cancel')); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
export async function cancelRequested(codexHome:string, dispatchId:string) {
  try { await fsp.access(sidecarPath(codexHome, dispatchId, '.cancel')); return true; } catch { return false; }
}
