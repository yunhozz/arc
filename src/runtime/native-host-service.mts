import {currentOwner, isOwnedByCurrentUser, mkdirPrivate, openDirectoryNoFollowSync, openNoFollow} from './host-native.mjs';
import {closeSync, constants, fstatSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {hostDirFor, hostServicePreflight, startHostService} from './host-service.mjs';
import {runtimeRegistryOf} from './platform-registry.mjs';
import {DEFAULT_POLICY, reason} from './role-dispatch-policy.mjs';
import {dispatchDirectory, readLease, writeLease} from './role-dispatch-store.mjs';
import {classifyRoutingError, invalidRoutingRequest, locateAnchorHome, residualOf, resolveRuntimeHomes, withRoutingLock} from './role-routing.mjs';
import {processStartTime, reapHostServicesAt, writeHostServicesSnapshot, writeServicesFile} from './role-supervisor.mjs';
import {createScratch, hasRetainedCleanup, nativeScratchFor, protectedWriteOverlap, removeScratch, resolveForbidden, toolAccessReasons} from './tool-access.mjs';
import type {TempOptions} from './host-service.mjs';
import type {RoutingError, RoutingContext} from './role-routing.mjs';
import type {RoutingPolicy} from './role-dispatch-policy.mjs';
import type {Lease} from './role-dispatch-store.mjs';
import type {Stats} from 'node:fs';

// Native dispatch lease, host-service record and start-host-service result JSON; shapeStartHostServiceResult normalizes the fields before they are returned.
type Dict=Record<string,any>;
type Identity={dev:number|bigint;ino:number|bigint};
type NativeEndpoint={wsEndpoint:string;version:string};
type Quarantine={artifactDir:string;fallbackDir:string;quarantineKey:string};
type NativeIo=NonNullable<Parameters<typeof createScratch>[1]>&{temp?:TempOptions;uid?:number;reap?:typeof reapHostServicesAt;preflight?:typeof hostServicePreflight;createScratch?:typeof createScratch;start?:typeof startHostService;processStartTime?:typeof processStartTime};

const SERVICE = 'browser-playwright-chromium';
const MAX_LIFETIME_MS = 2147483647;
const MAX_SERVICES_FILE_BYTES = 8192;
const INVALID_STATE = 'native dispatch with requested host services and no started services';
export const NATIVE_RECORD_ROOT = 'arc-role-dispatch-native';
export const nativeRecordDirectory = (anchorHome:string, dispatchId:string) => path.join(anchorHome, NATIVE_RECORD_ROOT, dispatchId);
export const START_HOST_SERVICE_KEYS = Object.freeze(['workflowId', 'decision', 'hostPlatform', 'executionEnvironment', 'dispatchId',
  'hostServices', 'servicesFile', 'scratch', 'evidenceDir', 'artifactDir', 'maxLifetimeMs', 'toolAccess', 'reasons']);

export function shapeStartHostServiceResult(base:Dict) {
  const allow = base.decision === 'allow';
  return {
    workflowId: base.workflowId ?? null,
    decision: base.decision,
    hostPlatform: base.hostPlatform ?? null,
    executionEnvironment: base.executionEnvironment ?? null,
    dispatchId: base.dispatchId ?? null,
    hostServices: allow ? base.hostServices ?? [] : [],
    servicesFile: allow ? base.servicesFile ?? null : null,
    scratch: allow ? base.scratch ?? null : null,
    evidenceDir: allow ? base.evidenceDir ?? null : null,
    artifactDir: allow ? base.artifactDir ?? null : null,
    maxLifetimeMs: allow ? base.maxLifetimeMs ?? null : null,
    toolAccess: allow ? {conditions: base.toolAccess?.conditions ?? [], unavailable: []}
      : {conditions: [], unavailable: base.toolAccess?.unavailable ?? []},
    reasons: base.reasons ?? [],
    ...(base.decision === 'deny' && base.invalidFields ? {invalidFields: base.invalidFields} : {}),
    ...(base.decision === 'hold' && base.reasons?.[0]?.code === 'execution_failed' &&
      ['ok', 'warning'].includes(base.cleanup) ? {cleanup: base.cleanup} : {}),
    ...(base.decision === 'hold' && base.residualPaths ? {residualPaths: base.residualPaths} : {}),
  };
}

async function statIfPresent(filename:string) {
  try { return await fs.lstat(filename); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return null;
}

const directoryIdentity = (stat:Stats) => ({dev: stat.dev, ino: stat.ino});
function ownedDirectory(directory:string, stat:Stats|null|undefined, uid:number|string|undefined, io:NativeIo) {
  if (!stat?.isDirectory()) return false;
  if ((io.platform ?? process.platform) !== 'win32') return stat.uid === uid;
  const fd = openDirectoryNoFollowSync(directory, io);
  try {
    if (!isOwnedByCurrentUser(fd, io)) return false;
    const opened = fstatSync(fd);
    return opened.dev === stat.dev && opened.ino === stat.ino;
  } finally { closeSync(fd); }
}

const createPrivateDirectory = (directory:string, io:NativeIo) =>
  (io.platform ?? process.platform) === 'win32' ? mkdirPrivate(directory, {}, io) : fs.mkdir(directory, {mode: 0o700});

async function createRecordDirectory(artifactDir:string, uid:number|string|undefined, io:NativeIo) {
  const root = path.dirname(artifactDir);
  let createdRoot:boolean|undefined, rootStat:Stats|undefined;
  try {
    try { await createPrivateDirectory(root, io); createdRoot = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    rootStat = await fs.lstat(root);
    if (!ownedDirectory(root, rootStat, uid, io)) throw Error('Unverified native record root');
    await createPrivateDirectory(artifactDir, io);
  } catch (error) {
    if (createdRoot && ownedDirectory(root, rootStat, uid, io)) {
      const current = await statIfPresent(root).catch(() => null);
      if (ownedDirectory(root, current, uid, io) && current!.dev === rootStat!.dev && current!.ino === rootStat!.ino) {
        await fs.rmdir(root).catch(() => {});
      }
    }
    throw error;
  }
}

async function writeRecord(artifactDir:string, result:Dict, endpoint:NativeEndpoint|null) {
  const hostServices = result.hostServices.map((service:Dict) => ({...service, endpoint}));
  try {
    await fs.writeFile(path.join(artifactDir, 'record.json'), JSON.stringify({...result, hostServices}) + '\n',
      {flag: 'wx', mode: 0o600});
    return result;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
    return {...result, hostServiceRecovery: 'warning'};
  }
}

async function readEndpoint(scratch:string, uid:number|string|undefined, io:NativeIo) {
  let file:Awaited<ReturnType<typeof openNoFollow>>|undefined;
  try {
    if (!ownedDirectory(scratch, await statIfPresent(scratch), uid, io)) return null;
    file = await openNoFollow(path.join(scratch, 'services.json'), constants.O_RDONLY | constants.O_NONBLOCK, undefined, io);
    const stat = await file.stat();
    if (!stat.isFile() || ((io.platform ?? process.platform) === 'win32' ? !isOwnedByCurrentUser(file.fd, io) : stat.uid !== uid)
      || stat.size > MAX_SERVICES_FILE_BYTES) return null;
    const bytes = Buffer.alloc(MAX_SERVICES_FILE_BYTES + 1);
    const {bytesRead} = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size) return null;
    const endpoint = JSON.parse(bytes.toString('utf8', 0, bytesRead))?.[SERVICE];
    if (typeof endpoint?.wsEndpoint === 'string' && typeof endpoint.version === 'string') {
      return {wsEndpoint: endpoint.wsEndpoint, version: endpoint.version};
    }
  } catch { /* A service may have failed before publishing its endpoint. */ }
  finally { await file?.close().catch(() => {}); }
  return null;
}

export async function stopNativeHostServices(anchorHome:string, lease:Lease, {graceMs = DEFAULT_POLICY.cancelGraceMs, io = {}, pendingPgid}:{graceMs?:number;io?:NativeIo;pendingPgid?:number} = {}) {
  const artifactDir = nativeRecordDirectory(anchorHome, lease.dispatchId);
  const uid = io.uid ?? ((io.platform ?? process.platform) === 'win32' ? undefined : currentOwner());
  const warning = {hostServices: [{id: SERVICE, started: false, cleanup: 'warning'}],
    evidence: null, artifactDir, hostServiceRecovery: 'warning'};
  try {
    const root = await statIfPresent(path.dirname(artifactDir));
    if (!root) return null;
    if (!ownedDirectory(path.dirname(artifactDir), root, uid, io)) return warning;
    const directory = await statIfPresent(artifactDir);
    if (!directory || await statIfPresent(path.join(artifactDir, 'record.json'))) return null;
    if (!ownedDirectory(artifactDir, directory, uid, io)) return warning;
  } catch { return warning; }

  // Resolved only once a record needs cleanup, so an unverifiable %TEMP% cannot fail a finished or absent record.
  let scratch:string;
  try { scratch = nativeScratchFor(lease.dispatchId, io.platform as NodeJS.Platform|undefined, io.temp); } catch { return warning; }

  // The reaper removes the scratch directory after collecting evidence.
  const endpoint = await readEndpoint(scratch, uid, io);
  let recovery;
  try {
    recovery = await (io.reap ?? reapHostServicesAt)({artifactDir, lease, scratch, scratchParent: null, anchorHome, graceMs, pendingPgid}, io);
  } catch {
    recovery = {cleanup: 'warning', evidence: null};
  }
  const result = {
    hostServices: [{id: SERVICE, started: endpoint !== null, cleanup: recovery.cleanup}],
    evidence: recovery.evidence, artifactDir,
    ...(recovery.cleanup === 'warning' ? {hostServiceRecovery: 'warning'} : {}),
  };
  return writeRecord(artifactDir, result, endpoint);
}

async function cleanupBeforeSnapshot({scratch, scratchIdentity, hostDir, hostDirCreated, hostDirIdentity, quarantine}:{scratch:string;scratchIdentity:Identity|undefined;hostDir:string;hostDirCreated:boolean;hostDirIdentity:Identity|undefined;quarantine:Quarantine}) {
  const scratchClean = scratchIdentity ? await removeScratch(scratch, {...quarantine, identity: scratchIdentity})
    : !await hasRetainedCleanup(scratch, quarantine).catch(() => true);
  const hostClean = !hostDirCreated || hostDirIdentity && await removeScratch(hostDir, {...quarantine, identity: hostDirIdentity});
  const result = await writeRecord(quarantine.artifactDir, {
    hostServices: [], evidence: null, artifactDir: quarantine.artifactDir,
    ...(!scratchClean || !hostClean ? {hostServiceRecovery: 'warning'} : {}),
  }, null);
  return result?.hostServiceRecovery ?? 'ok';
}

export async function startNativeHostServices({context, dispatchId, now = Date.now(), policy = DEFAULT_POLICY, io = {}}:{context:RoutingContext;dispatchId:unknown;now?:number;policy?:RoutingPolicy;io?:NativeIo}) {
  const invalid = invalidRoutingRequest(context);
  const {hostPlatform, executionEnvironment} = invalid;
  const base:Dict = {workflowId: context.workflowId, hostPlatform, executionEnvironment};
  const hold = (code:string, extra?:Dict) => shapeStartHostServiceResult({...base, decision: 'hold', reasons: [reason(code)], ...extra});
  const deny = (problem:string, expected:string) => shapeStartHostServiceResult({...base, ...invalid,
    invalidFields: [{field: 'dispatchId', problem, expected}]});

  if (typeof dispatchId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(dispatchId) || dispatchId.startsWith('.')) {
    return deny('invalid_value', 'dispatch ID');
  }
  if (!hostPlatform || !executionEnvironment) return shapeStartHostServiceResult({...base, ...invalid});

  try {
    const homes = resolveRuntimeHomes(context);
    const anchorHome = await locateAnchorHome({host: hostPlatform, homes});
    const runtimePlatforms = runtimeRegistryOf(context);
    return await withRoutingLock(anchorHome, async () => {
      const lease = await readLease(anchorHome, dispatchId, {runtimePlatforms});
      if (!lease || lease.workflowId !== context.workflowId || lease.hostPlatform !== hostPlatform) {
        return deny('not_matched', 'dispatch of this workflow and host');
      }
      base.dispatchId = lease.dispatchId;
      const artifactDir = nativeRecordDirectory(anchorHome, dispatchId);
      const services = lease.toolAccess?.services;
      if (lease.route !== 'native' || !['reserved', 'running'].includes(lease.state) ||
          services?.length !== 1 || services[0] !== SERVICE || await statIfPresent(artifactDir)) {
        return deny('invalid_state', INVALID_STATE);
      }

      const {cwd: worktree, userHome, env} = context;
      const preflight = await (io.preflight ?? hostServicePreflight)({services, userHome, env});
      if (preflight) return hold('permission_scope_unverified', {toolAccess: {unavailable: preflight.unavailable}});
      let scratch:string;
      try { scratch = nativeScratchFor(dispatchId, io.platform as NodeJS.Platform|undefined, io.temp); } catch { return hold('scratch_unverified'); }
      const hostDir = hostDirFor(dispatchId);
      const forbidden = resolveForbidden({worktree, userHome, homes, env} as Parameters<typeof resolveForbidden>[0]);
      if (protectedWriteOverlap(forbidden, scratch) || protectedWriteOverlap(forbidden, hostDir)) {
        return hold('permission_scope_unverified');
      }

      const uid = io.uid ?? currentOwner(io);
      await createRecordDirectory(artifactDir, uid, io);
      const quarantine = {artifactDir, fallbackDir: dispatchDirectory(anchorHome), quarantineKey: `${dispatchId}-0`};
      const maxLifetimeMs = lease.timeoutMinutes * 60000;
      let scratchIdentity:Identity|undefined, hostDirIdentity:Identity|undefined, hostDirCreated = false, snapshotWritten = false, started:Awaited<ReturnType<typeof startHostService>>|undefined, pendingPgid:number|undefined;

      try {
        if (!Number.isSafeInteger(maxLifetimeMs) || maxLifetimeMs <= 0 || maxLifetimeMs > MAX_LIFETIME_MS) {
          throw Error('Host service lifetime is out of range');
        }
        scratchIdentity = await (io.createScratch ?? createScratch)({scratch, parent: null, uid, ...quarantine}, io);
        await createPrivateDirectory(hostDir, io);
        hostDirCreated = true;
        const stat = await fs.lstat(hostDir);
        if (!ownedDirectory(hostDir, stat, uid, io)) throw Error('Host directory changed during creation');
        hostDirIdentity = directoryIdentity(stat);

        const snapshot:Dict = {version: 1, dispatchId, segment: 0, hostDir: hostDirIdentity,
          scratch: scratchIdentity, services: [], pending: SERVICE};
        writeHostServicesSnapshot(artifactDir, snapshot);
        snapshotWritten = true;
        started = await (io.start ?? startHostService)({
          id: SERVICE, dispatchId, userHome, env, timeoutMs: policy.probeTimeoutMs, persist: {maxLifetimeMs},
          onSpawn(pid:number) {
            if (!Number.isInteger(pid) || pid <= 1) throw Error('Host service process identity unavailable');
            pendingPgid = pid;
            const startTime = (io.processStartTime ?? processStartTime)(pid);
            if (!startTime) throw Error('Host service process identity unavailable');
            snapshot.services.push({id: SERVICE, pid, pgid: pid, startTime});
            snapshot.pending = null;
            writeHostServicesSnapshot(artifactDir, snapshot);
            pendingPgid = undefined;
          },
        } as Parameters<typeof startHostService>[0]);
        if (snapshot.pending !== null) throw Error('Host service process identity was not recorded');
        await writeServicesFile(scratch, [started]);
      } catch {
        let cleanup;
        if (snapshotWritten) {
          const stopped = await stopNativeHostServices(anchorHome, lease, {io, graceMs: policy.cancelGraceMs, pendingPgid});
          cleanup = stopped?.hostServiceRecovery ?? 'ok';
        } else {
          cleanup = await cleanupBeforeSnapshot({scratch, scratchIdentity, hostDir, hostDirCreated, hostDirIdentity, quarantine});
        }
        return hold('execution_failed', {cleanup});
      }

      try { await writeLease(anchorHome, lease, {now, runtimePlatforms}); }
      catch (error) {
        await stopNativeHostServices(anchorHome, lease, {io, graceMs: policy.cancelGraceMs});
        throw error;
      }
      const {conditions} = toolAccessReasons({platform: lease.targetPlatform, role: lease.role,
        route: 'native', toolAccess: lease.toolAccess, policy});
      const {id, endpoint, client} = started;
      return shapeStartHostServiceResult({...base, decision: 'allow', hostServices: [{id, endpoint, client}],
        servicesFile: path.join(scratch, 'services.json'), evidenceDir: path.join(scratch, 'evidence'), scratch,
        artifactDir, maxLifetimeMs, toolAccess: {conditions}, reasons: []});
    }, {retryMs: policy.lockRetryMs});
  } catch (error) {
    if ((error as RoutingError|null)?.code === 'ARC_ROUTING_LOCK_RELEASE' && !(error as RoutingError).failure && ((error as RoutingError).value as Dict|undefined)?.decision === 'allow') {
      const unverified = reason('activation_unverified');
      return hold('activation_unverified', {
        reasons: [{...unverified, releaseCondition: unverified.releaseCondition +
          ` Host services for dispatch ${((error as RoutingError).value as Dict).dispatchId} were started; close them with a terminal \`observe\` event or \`cancel\`.`}],
        residualPaths: residualOf(error as RoutingError),
      });
    }
    return hold(classifyRoutingError(error as RoutingError));
  }
}
