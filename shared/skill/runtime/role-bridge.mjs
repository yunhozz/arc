import { runtimeRegistryOf, DEFAULT_PLATFORM_REGISTRY } from './platform-registry.mjs';
// A caller's JSON, local hook or child process ID cannot authorize execution.
// run-dispatch only asks the supervisor (the sole child spawner) to start; observe reads and records state under the routing lock.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_POLICY, HOST_SANDBOX_GATES, reason, profileName, bridgeGateReasons, environmentReasons, capabilityReasons } from './role-dispatch-policy.mjs';
import { displayRoutingRole } from './role-routing-config.mjs';
import { readLease, writeLease, listLeases, readHostLimits, NON_TERMINAL_STATES, readHeartbeat, requestCancel, clearCancel, TERMINAL_STATES, validateLease, readWorktreeRecord, writeWorktreeRecord, removeWorktreeRecord, worktreeWriters, autoCancelStaleReserved, autoCancelFields, blockingDispatchesOf, readRepositoryRecord, sameRepositoryLease } from './role-dispatch-store.mjs';
import { pathsOverlap } from './role-observe.mjs';
import { withRoutingLock, readActivation, readRevision, authenticate, resolveRuntimeHomes, locateAnchorHome, probeHomeWritable, compactInvalidFields, isFinalTesterLease, finalTesterResumeHolds } from './role-routing.mjs';
import { SUPERVISOR_IMPLEMENTATIONS, startSupervisor, processAlive, processStartTime, resolveWorktree, artifactDirectory, segmentDirectory, buildBridgeInvocation, reapRecordedDescendants, reapRecordedHostServices } from './role-supervisor.mjs';
import { stopNativeHostServices } from './native-host-service.mjs';
export const heldRoutingResult = (code, releaseCondition) => ({ decision: 'hold', routeStatus: 'held', supportStatus: 'unverified', route: null, executionEnvironment: null, hostPlatform: null, role: null, requested: null, authentication: null, reasons: [{ code, releaseCondition }] });
const ID = /^[A-Za-z0-9._-]{1,128}$/;
const v1Platforms = Object.freeze(['codex', 'claude']);
const NATIVE_EVENTS = { started: [['reserved'], 'running'], completed: [['running'], 'completed'], failed: [['running'], 'failed'], cancelled: [['running', 'reserved'], 'cancelled'] };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const hostOf = (context) => runtimeRegistryOf(context).isPlatformId(context?.hostPlatform) ? context.hostPlatform : null;
const environmentOf = (context, host) => runtimeRegistryOf(context).getPlatform(host)?.executionEnvironments.includes(context?.executionEnvironment) ? context.executionEnvironment : null;
const validContext = (context) => { const host = hostOf(context); return Boolean(host && environmentOf(context, host) && typeof context.workflowId === 'string' && context.workflowId && typeof context.cwd === 'string'); };
const blank = (context, dispatchId, decision, code) => ({ decision, routeStatus: 'held', supportStatus: 'unverified', dispatchId: typeof dispatchId === 'string' && ID.test(dispatchId) ? dispatchId : null, route: null, profileName: null, executionEnvironment: context?.executionEnvironment ?? null, hostPlatform: context?.hostPlatform ?? null, role: null, requested: null, authentication: null, cliVersion: null, claims: null, reasons: [reason(code)] });
export function leaseTargetPlatform(lease, registry = DEFAULT_PLATFORM_REGISTRY) {
    if (lease.version >= 2)
        return lease.targetPlatform;
    if (!v1Platforms.includes(lease.hostPlatform))
        throw Error('Invalid composite profile: unknown platform');
    if (lease.route === 'native')
        return lease.hostPlatform;
    return v1Platforms.find(id => id !== lease.hostPlatform);
}
const supportOf = (lease) => lease.route === 'bridge' && !String(lease.executionEnvironment).endsWith('-desktop') && lease.state === 'completed' && lease.reasons.length === 0 && ['identity', 'model', 'effort', 'permissions', 'terminal'].every(key => lease.claims?.[key]?.level === 'runtime-observed') ? 'verified' : 'unverified';
const displayRoleOf = (lease) => displayRoutingRole(lease.role) ?? lease.role;
/** Result view of a lease. failed and unknown hold dependent work; every other observed state is reported as allow. */
function fromLease(lease, decision = ['failed', 'unknown'].includes(lease.state) ? 'hold' : 'allow', runtimePlatforms = DEFAULT_PLATFORM_REGISTRY) {
    const platform = leaseTargetPlatform(lease, runtimePlatforms);
    const role = displayRoleOf(lease);
    const legacy = lease.role !== role;
    const name = legacy && /^arc[_-]routing[_-]/.test(lease.role) ? lease.role : profileName(platform, legacy ? 'arc_qa' : role, { runtimePlatforms });
    return { decision, routeStatus: lease.state, supportStatus: supportOf(lease), dispatchId: lease.dispatchId, route: lease.route, profileName: name, executionEnvironment: lease.executionEnvironment, hostPlatform: lease.hostPlatform, role, requested: { platform, model: lease.claims?.model?.requested ?? null, effort: lease.claims?.effort?.requested ?? null }, authentication: null, cliVersion: null, claims: lease.claims, reasons: lease.reasons, resultPath: lease.resultPath };
}
const residualOf = (error) => Array.isArray(error?.residualPaths) ? error.residualPaths : undefined;
const hold = (context, dispatchId, code, error) => { const result = blank(context, dispatchId, 'hold', code); const residual = residualOf(error); if (residual)
    result.residualPaths = residual; return result; };
const classifyLock = (error) => { const code = error?.code === 'ARC_ROUTING_LOCK_RELEASE' && error.failure ? error.failure.code : error?.code; return code === 'ARC_HOST_SANDBOX' ? 'host_sandbox_blocked' : 'activation_unverified'; };
async function unrecordedStart({ context, dispatchId, supervisor, restore, restoredLabel }) {
    let supervisorCleanup = 'unverified';
    const pid = supervisor?.pid;
    if (Number.isInteger(pid) && pid > 0) {
        try {
            const current = processStartTime(pid);
            if (current === null) {
                try {
                    process.kill(pid, 0);
                }
                catch (error) {
                    if (error?.code === 'ESRCH')
                        supervisorCleanup = 'not_running';
                }
            }
            else if (current === supervisor.startTime) {
                process.kill(pid, 'SIGKILL');
                supervisorCleanup = 'killed';
            }
            else
                supervisorCleanup = 'not_running';
        }
        catch { /* Identity or signal delivery could not be verified. */ }
    }
    let worktreeRecord = 'failed';
    try {
        await restore();
        worktreeRecord = restoredLabel;
    }
    catch { /* Report the failed restoration without retrying. */ }
    return { ...blank(context, dispatchId, 'hold', 'dispatch_start_unrecorded'), startCleanup: { supervisor: supervisorCleanup, worktreeRecord } };
}
async function overlapHold({ anchorHome, lease, worktree, runtimePlatforms }) {
    const leases = await listLeases(anchorHome, { runtimePlatforms });
    const records = new Map();
    for (const item of leases) {
        if (item.route === 'bridge' && (item.role === 'arc_implementer' || item.role === 'arc_tester')) {
            records.set(item.dispatchId, await readWorktreeRecord(anchorHome, item.dispatchId));
        }
    }
    const owners = worktreeWriters({ leases, records, dispatchId: lease.dispatchId, worktree, terminalSinceMs: null });
    return owners.some(owner => pathsOverlap(owner.allowedPaths, lease.allowedPaths));
}
async function finalTesterHolds({ anchorHome, leases, lease, repository }) {
    const workflowId = lease.workflowId, workflowLeases = [];
    for (const item of leases) {
        if (item.workflowId !== workflowId)
            continue;
        const record = await readRepositoryRecord(anchorHome, item.dispatchId);
        if (sameRepositoryLease({ lease: item, record, repository }))
            workflowLeases.push(item);
    }
    return finalTesterResumeHolds({ leases: workflowLeases, workflowId, lease });
}
/** Starts the detached supervisor for a reserved bridge lease; the supervisor, not this function, spawns the child. */
export async function runBridgeDispatch({ context, dispatchId, brief, now = Date.now(), policy = DEFAULT_POLICY, startSupervisor: starter = startSupervisor, observeToolContext } = {}) {
    if (!validContext(context) || typeof dispatchId !== 'string' || !ID.test(dispatchId) || dispatchId.startsWith('.') || typeof brief !== 'string') {
        return blank(context, dispatchId, 'deny', 'invalid_request');
    }
    const bytes = Buffer.byteLength(brief, 'utf8');
    if (bytes < 1 || bytes > policy.briefMaxBytes)
        return blank(context, dispatchId, 'deny', 'invalid_request');
    const homes = resolveRuntimeHomes(context), runtimePlatforms = runtimeRegistryOf(context);
    const view = (lease, decision) => fromLease(lease, decision, runtimePlatforms);
    let anchorHome, result, residual;
    try {
        anchorHome = await locateAnchorHome({ host: context.hostPlatform, homes });
    }
    catch {
        return blank(context, dispatchId, 'hold', 'activation_unverified');
    }
    try {
        await withRoutingLock(anchorHome, async () => {
            const lease = await readLease(anchorHome, dispatchId, { runtimePlatforms });
            if (!lease || lease.workflowId !== context.workflowId || lease.hostPlatform !== context.hostPlatform || lease.route !== 'bridge' || lease.state !== 'reserved') {
                result = blank(context, dispatchId, 'deny', 'invalid_request');
                return;
            }
            if (displayRoleOf(lease) !== lease.role) {
                result = blank(context, dispatchId, 'deny', 'legacy_role_arc_qa');
                return;
            }
            const platform = leaseTargetPlatform(lease, runtimePlatforms);
            let config;
            try {
                config = await readActivation(homes, lease.revision, { anchorHome, host: context.hostPlatform, runtimePlatforms });
            }
            catch {
                result = blank(context, dispatchId, 'hold', 'activation_unverified');
                return;
            }
            validateLease(lease, { runtimePlatforms, config });
            const capabilities = capabilityReasons({ hostPlatform: lease.hostPlatform, targetPlatform: platform, route: lease.route, runtimePlatforms });
            if (capabilities.length) {
                result = blank(context, dispatchId, 'hold', capabilities[0]);
                return;
            }
            let target;
            try {
                target = await resolveWorktree(context.cwd);
            }
            catch {
                result = blank(context, dispatchId, 'hold', 'activation_unverified');
                return;
            }
            if (isFinalTesterLease(lease)) {
                const leases = await listLeases(anchorHome, { runtimePlatforms });
                const holds = await finalTesterHolds({ anchorHome, leases, lease, repository: target.gitCommonDir });
                if (holds.length) {
                    result = blank(context, dispatchId, 'hold', holds[0].code);
                    result.reasons = holds.map(({ code, detail }) => {
                        const base = reason(code);
                        return { ...base, releaseCondition: `${base.releaseCondition} ${detail}` };
                    });
                    return;
                }
            }
            if (await overlapHold({ anchorHome, lease, worktree: target.realpath, runtimePlatforms })) {
                result = blank(context, dispatchId, 'hold', 'allowed_paths_overlap');
                return;
            }
            const directory = artifactDirectory(target, lease.workflowId, dispatchId), resultPath = path.join(directory, 'result.md');
            let invocation;
            try {
                invocation = await buildBridgeInvocation({ lease, config, homes, worktree: target.realpath, resultPath, userHome: context.userHome, env: context.env ?? process.env, target, runtimePlatforms, policy, observeToolContext });
            }
            catch (error) {
                result = blank(context, dispatchId, 'hold', error.reasonCode ?? 'activation_unverified');
                return;
            }
            await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
            await fsp.chmod(directory, 0o700);
            await fsp.writeFile(path.join(directory, 'brief.md'), brief, { mode: 0o600, flag: 'w' });
            await fsp.chmod(path.join(directory, 'brief.md'), 0o600);
            if (Object.hasOwn(HOST_SANDBOX_GATES, lease.hostPlatform)) {
                const probe = await probeHomeWritable(homes[platform]);
                if (!probe.ok) {
                    result = hold(context, dispatchId, probe.code, probe);
                    return;
                }
            }
            let supervisor;
            await writeWorktreeRecord(anchorHome, dispatchId, { segment: lease.segment, worktree: target.realpath });
            try {
                supervisor = await starter({ codexHome: anchorHome, dispatchId, cwd: target.realpath, userHome: context.userHome, env: context.env ?? process.env });
            }
            catch {
                result = blank(context, dispatchId, 'hold', 'host_sandbox_blocked');
                return;
            }
            let next;
            try {
                next = await writeLease(anchorHome, { ...lease, state: 'starting', supervisor, argsDigest: invocation.argsDigest, resultPath }, { now, runtimePlatforms });
            }
            catch {
                result = await unrecordedStart({ context, dispatchId, supervisor, restore: () => removeWorktreeRecord(anchorHome, dispatchId), restoredLabel: 'removed' });
                return;
            }
            result = view(next, 'allow');
        }, { retryMs: policy.lockRetryMs });
    }
    catch (error) {
        if (error?.code === 'ARC_ROUTING_LOCK_RELEASE' && !error.failure && result) {
            residual = residualOf(error);
        }
        else
            return hold(context, dispatchId, classifyLock(error), error);
    }
    if (residual)
        result.residualPaths = [...(result.residualPaths ?? []), ...residual];
    return result;
}
const TEXT = /^[^\p{Cc}]{1,256}$/u;
async function recoverLostHostServices(anchorHome, cwd, lease, graceMs) {
    if (!lease.toolAccess?.services.length)
        return {};
    let hostServiceRecovery = 'warning';
    try {
        const target = await resolveWorktree(cwd);
        const directory = segmentDirectory(target, lease.workflowId, lease.dispatchId, lease.segment ?? 0);
        if (path.join(directory, 'result.md') === lease.resultPath) {
            hostServiceRecovery = await reapRecordedHostServices(directory, lease, { anchorHome, graceMs });
        }
    }
    catch { /* A mismatched or unavailable artifact cannot authorize recovery. */ }
    return { hostServiceRecovery };
}
async function markLostIfDue(anchorHome, lease, { cwd, now, lostMs, policy, runtimePlatforms }) {
    if (!['starting', 'running'].includes(lease.state) || !lease.supervisor)
        return { lease };
    const heartbeat = await readHeartbeat(anchorHome, lease.dispatchId);
    const lastSeen = Math.max(heartbeat?.at ?? 0, Date.parse(lease.updatedAt) || 0);
    if (now - lastSeen <= lostMs || processAlive(lease.supervisor))
        return { lease };
    let lost = false, next;
    try {
        next = await withRoutingLock(anchorHome, async () => {
            const current = await readLease(anchorHome, lease.dispatchId, { runtimePlatforms });
            if (!current || !['starting', 'running'].includes(current.state) || current.segment !== lease.segment
                || current.supervisor?.pid !== lease.supervisor.pid || current.supervisor?.startTime !== lease.supervisor.startTime)
                return current ?? lease;
            const updated = await writeLease(anchorHome, { ...current, state: 'unknown', claims: { ...(current.claims ?? {}), terminal: { level: 'unverified', source: 'none' } }, reasons: [reason('terminal_state_unverified')] }, { now, runtimePlatforms });
            lost = true;
            return updated;
        }, { retryMs: policy.lockRetryMs });
    }
    catch (error) {
        if (error?.code === 'ARC_ROUTING_LOCK_RELEASE' && !error.failure && lost)
            next = error.value;
        else
            return { lease }; // a busy lock only delays the transition; the next observe retries it
    }
    return { lease: next, ...(lost ? await recoverLostHostServices(anchorHome, cwd, next, policy.cancelGraceMs) : {}) };
}
export function observationProblems({ context, dispatchId, waitMs, event, nativeAgentId, lease, denied = false, policy = DEFAULT_POLICY }) {
    const problems = [];
    const add = (field, problem, expected) => problems.push({ field, problem, expected });
    if (lease === undefined) {
        const host = hostOf(context);
        if (!host)
            add('hostPlatform', 'invalid_value', 'registered host platform ID');
        else if (!environmentOf(context, host))
            add('executionEnvironment', 'invalid_value', 'execution environment of hostPlatform');
        if (typeof context?.workflowId !== 'string' || !context.workflowId)
            add('workflow', 'invalid_value', 'workflow ID');
        if (typeof context?.cwd !== 'string')
            add('cwd', 'invalid_value', 'absolute workspace path');
        if (typeof dispatchId !== 'string' || !ID.test(dispatchId) || dispatchId.startsWith('.'))
            add('dispatchId', 'invalid_value', 'dispatch ID');
        if (waitMs !== undefined) {
            const expected = `integer from 0 to ${policy.observeMaxWaitMs}`;
            if (!Number.isInteger(waitMs))
                add('waitMs', 'invalid_value', expected);
            else if (waitMs < 0 || waitMs > policy.observeMaxWaitMs)
                add('waitMs', 'out_of_range', expected);
        }
        if (event !== undefined && (typeof event !== 'string' || !Object.hasOwn(NATIVE_EVENTS, event)))
            add('event', 'invalid_value', 'started, completed, failed, cancelled');
        if (nativeAgentId !== undefined && (typeof nativeAgentId !== 'string' || !TEXT.test(nativeAgentId)))
            add('nativeAgentId', 'invalid_value', '1 to 256 characters without control characters');
        if (!denied && !problems.length)
            return problems;
    }
    else if (!lease || lease.workflowId !== context.workflowId || lease.hostPlatform !== context.hostPlatform) {
        add('dispatchId', 'not_matched', 'dispatch of this workflow and host');
        return problems;
    }
    else if (lease.route === 'native') {
        if (waitMs !== undefined)
            add('waitMs', 'not_allowed', 'bridge dispatches only');
        if (event === undefined)
            add('event', 'missing', 'required for native dispatches');
        else if (typeof event === 'string' && Object.hasOwn(NATIVE_EVENTS, event)) {
            const [states] = NATIVE_EVENTS[event];
            if (!states.includes(lease.state))
                add('event', 'invalid_state', `lease state: ${states.join(', ')}`);
        }
    }
    else {
        if (event !== undefined)
            add('event', 'not_allowed', 'native dispatches only');
        if (nativeAgentId !== undefined)
            add('nativeAgentId', 'not_allowed', 'native dispatches only');
    }
    if (event === 'started' && nativeAgentId === undefined)
        add('nativeAgentId', 'missing', 'required with event started');
    if (event !== undefined && event !== 'started' && nativeAgentId !== undefined)
        add('nativeAgentId', 'not_allowed', 'only with event started');
    return problems;
}
async function recordNativeEvent({ context, anchorHome, dispatchId, event, nativeAgentId, now, policy, runtimePlatforms }) {
    const view = (lease, decision) => fromLease(lease, decision, runtimePlatforms);
    let result;
    try {
        await withRoutingLock(anchorHome, async () => {
            const lease = await readLease(anchorHome, dispatchId, { runtimePlatforms });
            const rule = NATIVE_EVENTS[event];
            if (!lease || lease.route !== 'native' || lease.workflowId !== context.workflowId || !rule[0].includes(lease.state) || (event === 'started') !== (nativeAgentId !== undefined)) {
                result = { ...blank(context, dispatchId, 'deny', 'invalid_request'), ...compactInvalidFields(observationProblems({ context, dispatchId, event, nativeAgentId, lease, policy })) };
                return;
            }
            const attested = { level: 'operator-attested', source: 'orchestrator' };
            const claims = { ...lease.claims, ...(event === 'started' ? { identity: { ...attested, observed: nativeAgentId } } : { terminal: { ...attested, observed: event } }) };
            const stop = event === 'started' ? null : await stopNativeHostServices(anchorHome, lease, { graceMs: policy.cancelGraceMs });
            const next = await writeLease(anchorHome, { ...lease, state: rule[1], claims, nativeAgentId: nativeAgentId ?? lease.nativeAgentId, reasons: event === 'failed' ? [reason('execution_failed')] : [] }, { now, runtimePlatforms });
            result = stop ? { ...view(next), toolAccess: stop } : view(next);
        }, { retryMs: policy.lockRetryMs });
    }
    catch (error) {
        return hold(context, dispatchId, classifyLock(error), error);
    }
    return result;
}
/** bridge: waits up to waitMs for a terminal or unknown state and marks a lost supervisor unknown. native: records operator events. */
export async function recordRoleObservation({ context, dispatchId, waitMs, event, nativeAgentId, now, lostMs, pollMs = 500, policy = DEFAULT_POLICY } = {}) {
    const deny = (lease) => ({ ...blank(context, dispatchId, 'deny', 'invalid_request'), ...compactInvalidFields(observationProblems({ context, dispatchId, waitMs, event, nativeAgentId, lease, denied: true, policy })) });
    if (!validContext(context) || typeof dispatchId !== 'string' || !ID.test(dispatchId) || dispatchId.startsWith('.'))
        return deny();
    if (waitMs !== undefined && (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > policy.observeMaxWaitMs))
        return deny();
    if (event !== undefined && !Object.hasOwn(NATIVE_EVENTS, event))
        return deny();
    if (nativeAgentId !== undefined && (typeof nativeAgentId !== 'string' || !TEXT.test(nativeAgentId)))
        return deny();
    const homes = resolveRuntimeHomes(context), runtimePlatforms = runtimeRegistryOf(context);
    const view = (lease, decision) => fromLease(lease, decision, runtimePlatforms);
    let anchorHome, lease;
    try {
        anchorHome = await locateAnchorHome({ host: context.hostPlatform, homes });
        lease = await readLease(anchorHome, dispatchId, { runtimePlatforms });
        if (lease)
            leaseTargetPlatform(lease, runtimePlatforms);
    }
    catch {
        return blank(context, dispatchId, 'hold', 'activation_unverified');
    }
    if (!lease || lease.workflowId !== context.workflowId || lease.hostPlatform !== context.hostPlatform)
        return deny(lease);
    if (lease.route === 'native') {
        if (waitMs !== undefined || event === undefined)
            return deny(lease);
        return recordNativeEvent({ context, anchorHome, dispatchId, event, nativeAgentId, now: now ?? Date.now(), policy, runtimePlatforms });
    }
    if (event !== undefined || nativeAgentId !== undefined)
        return deny(lease);
    const end = Date.now() + Math.min(waitMs ?? 0, policy.observeWaitCapMs ?? DEFAULT_POLICY.observeWaitCapMs), lost = lostMs ?? policy.supervisorLostMs;
    try {
        for (;;) {
            const observed = await markLostIfDue(anchorHome, lease, { cwd: context.cwd, now: now ?? Date.now(), lostMs: lost, policy, runtimePlatforms });
            lease = observed.lease;
            if (TERMINAL_STATES.includes(lease.state) || lease.state === 'unknown' || Date.now() >= end) {
                const { hostServiceRecovery } = observed;
                return { ...view(lease), ...(hostServiceRecovery ? { hostServiceRecovery } : {}) };
            }
            await sleep(Math.min(pollMs, Math.max(0, end - Date.now())));
            lease = await readLease(anchorHome, dispatchId, { runtimePlatforms }) ?? lease;
        }
    }
    catch {
        return blank(context, dispatchId, 'hold', 'activation_unverified');
    }
}
/** Continues a completed or failed bridge dispatch in its recorded session. The input carries no session id; only the lease value is used. */
export async function resumeRoleDispatch({ context, dispatchId, brief, now = Date.now(), policy = DEFAULT_POLICY, startSupervisor: starter = startSupervisor, supervisorImplementations = SUPERVISOR_IMPLEMENTATIONS, observeToolContext } = {}) {
    if (!validContext(context) || typeof dispatchId !== 'string' || !ID.test(dispatchId) || dispatchId.startsWith('.') || typeof brief !== 'string') {
        return blank(context, dispatchId, 'deny', 'invalid_request');
    }
    const bytes = Buffer.byteLength(brief, 'utf8');
    if (bytes < 1 || bytes > policy.briefMaxBytes)
        return blank(context, dispatchId, 'deny', 'invalid_request');
    const homes = resolveRuntimeHomes(context), runtimePlatforms = runtimeRegistryOf(context);
    const view = (lease, decision) => fromLease(lease, decision, runtimePlatforms);
    let anchorHome, result, residual, autoCancelled;
    try {
        anchorHome = await locateAnchorHome({ host: context.hostPlatform, homes });
    }
    catch {
        return blank(context, dispatchId, 'hold', 'activation_unverified');
    }
    try {
        await withRoutingLock(anchorHome, async () => {
            const lease = await readLease(anchorHome, dispatchId, { runtimePlatforms });
            if (!lease || lease.workflowId !== context.workflowId || lease.hostPlatform !== context.hostPlatform) {
                result = blank(context, dispatchId, 'deny', 'invalid_request');
                return;
            }
            if (displayRoleOf(lease) !== lease.role) {
                result = blank(context, dispatchId, 'hold', 'legacy_role_resume_unsupported');
                return;
            }
            if (lease.route !== 'bridge' || !['completed', 'failed'].includes(lease.state)) {
                result = blank(context, dispatchId, 'deny', 'invalid_request');
                return;
            }
            const targetPlatform = leaseTargetPlatform(lease, runtimePlatforms);
            if ((targetPlatform === 'gemini' || targetPlatform === 'grok') && !['on', 'verified'].includes(supervisorImplementations.get(targetPlatform)?.resume)) {
                result = blank(context, dispatchId, 'hold', 'resume_unverified');
                return;
            }
            if (!lease.sessionId) {
                result = blank(context, dispatchId, 'hold', 'execution_identity_unverified');
                return;
            }
            let config;
            try {
                config = await readActivation(homes, lease.revision, { anchorHome, host: context.hostPlatform, runtimePlatforms });
            }
            catch {
                let active = null;
                try {
                    active = await readRevision(homes, { anchorHome, runtimePlatforms });
                }
                catch { /* unreadable activation stays unverified */ }
                result = blank(context, dispatchId, 'hold', active !== null && active !== lease.revision ? 'revision_changed' : 'activation_unverified');
                return;
            }
            const requested = config.roles[lease.role], platform = requested.platform, codes = new Set();
            const { authentication } = await authenticate(platform, context, policy);
            if (authentication.status !== 'Available' && !(runtimePlatforms.getPlatform(platform).auth.kind === 'none' && authentication.authStatus === 'unknown' && authentication.reason === 'auth_unverified'))
                codes.add(authentication.status ?? 'Incomplete');
            for (const code of environmentReasons(context.executionEnvironment, policy))
                codes.add(code);
            for (const code of bridgeGateReasons({ platform, role: lease.role, hostPlatform: context.hostPlatform, policy }))
                codes.add(code);
            // The dispatch itself is terminal here, so only other non-terminal leases occupy slots. The workflow total is not increased by a follow-up segment.
            autoCancelled = autoCancelFields(await autoCancelStaleReserved(anchorHome, { now, staleMs: policy.staleReservedMs, runtimePlatforms,
                beforeCancel: lease => lease.route === 'native' ? stopNativeHostServices(anchorHome, lease, { graceMs: policy.cancelGraceMs }) : null }));
            let limits;
            try {
                limits = readHostLimits(homes[context.hostPlatform]);
            }
            catch {
                codes.add('activation_unverified');
            }
            const finalTester = isFinalTesterLease(lease);
            const leases = limits || finalTester ? await listLeases(anchorHome, { runtimePlatforms }) : [];
            let blockingDispatches;
            if (limits) {
                const live = leases.filter(item => NON_TERMINAL_STATES.includes(item.state));
                if (live.length + 1 > limits.maxConcurrent) {
                    codes.add('capacity_exhausted');
                    blockingDispatches = blockingDispatchesOf(live);
                }
            }
            let target;
            const details = new Map();
            if (finalTester) {
                target = await resolveWorktree(context.cwd).catch(() => null);
                for (const { code, detail } of await finalTesterHolds({ anchorHome, leases, lease, repository: target?.gitCommonDir ?? null })) {
                    codes.add(code);
                    details.set(code, detail);
                }
            }
            if (codes.size) {
                result = blank(context, dispatchId, 'hold', 'activation_unverified');
                result.reasons = [...codes].map(code => {
                    const base = reason(code);
                    return details.has(code) ? { ...base, releaseCondition: `${base.releaseCondition} ${details.get(code)}` } : base;
                });
                if (blockingDispatches)
                    result.blockingDispatches = blockingDispatches;
                return;
            }
            if (target === undefined)
                target = await resolveWorktree(context.cwd).catch(() => null);
            if (!target) {
                result = blank(context, dispatchId, 'hold', 'activation_unverified');
                return;
            }
            if (await overlapHold({ anchorHome, lease, worktree: target.realpath, runtimePlatforms })) {
                result = blank(context, dispatchId, 'hold', 'allowed_paths_overlap');
                return;
            }
            const segment = lease.segment + 1, directory = segmentDirectory(target, lease.workflowId, dispatchId, segment), resultPath = path.join(directory, 'result.md');
            let invocation;
            try {
                invocation = await buildBridgeInvocation({ lease: { ...lease, segment }, config, homes, worktree: target.realpath, resultPath, userHome: context.userHome, env: context.env ?? process.env, target, runtimePlatforms, policy, supervisorImplementations, observeToolContext });
            }
            catch (error) {
                result = blank(context, dispatchId, 'hold', error.reasonCode ?? 'activation_unverified');
                return;
            }
            await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
            await fsp.chmod(path.dirname(directory), 0o700);
            await fsp.chmod(directory, 0o700);
            await fsp.writeFile(path.join(directory, 'brief.md'), brief, { mode: 0o600, flag: 'w' });
            await fsp.chmod(path.join(directory, 'brief.md'), 0o600);
            if (Object.hasOwn(HOST_SANDBOX_GATES, lease.hostPlatform)) {
                const probe = await probeHomeWritable(homes[platform]);
                if (!probe.ok) {
                    result = hold(context, dispatchId, probe.code, probe);
                    return;
                }
            }
            const previousRecord = await readWorktreeRecord(anchorHome, dispatchId);
            await writeWorktreeRecord(anchorHome, dispatchId, { segment, worktree: target.realpath });
            await clearCancel(anchorHome, dispatchId);
            let supervisor;
            try {
                supervisor = await starter({ codexHome: anchorHome, dispatchId, cwd: target.realpath, userHome: context.userHome, env: context.env ?? process.env });
            }
            catch {
                if (previousRecord)
                    await writeWorktreeRecord(anchorHome, dispatchId, previousRecord);
                else
                    await removeWorktreeRecord(anchorHome, dispatchId);
                result = blank(context, dispatchId, 'hold', 'host_sandbox_blocked');
                return;
            }
            const claims = lease.claims ? { ...lease.claims, terminal: { level: 'unverified', source: 'none' } } : null;
            let next;
            try {
                next = await writeLease(anchorHome, { ...lease, state: 'starting', supervisor, child: null, argsDigest: invocation.argsDigest, resultPath, segment, claims, reasons: [] }, { now, runtimePlatforms });
            }
            catch {
                result = await unrecordedStart({ context, dispatchId, supervisor,
                    restore: () => previousRecord ? writeWorktreeRecord(anchorHome, dispatchId, previousRecord) : removeWorktreeRecord(anchorHome, dispatchId),
                    restoredLabel: previousRecord ? 'restored' : 'removed' });
                return;
            }
            result = { ...view(next, 'allow'), segment };
        }, { retryMs: policy.lockRetryMs });
    }
    catch (error) {
        if (error?.code === 'ARC_ROUTING_LOCK_RELEASE' && !error.failure && result) {
            residual = residualOf(error);
        }
        else
            result = hold(context, dispatchId, classifyLock(error), error);
    }
    if (residual)
        result.residualPaths = [...(result.residualPaths ?? []), ...residual];
    return Object.assign(result, autoCancelled);
}
const groupExists = (pid) => { try {
    process.kill(-pid, 0);
    return true;
}
catch (error) {
    return error.code !== 'ESRCH';
} };
const pidExists = (pid) => { try {
    process.kill(pid, 0);
    return true;
}
catch (error) {
    return error.code !== 'ESRCH';
} };
const signalGroup = (pid, signal) => { try {
    process.kill(-pid, signal);
}
catch { /* group already gone */ } };
/** Reserved leases have no child and are cleaned up at once. A live supervisor receives a cancel marker and records cancelled itself after observing the exit. An unknown lease (or one whose supervisor is gone) is stopped here only for a process identified by pid and start time, and cancelled only after the group is observed gone. */
export async function cancelRoleDispatch({ context, dispatchId, now = Date.now(), policy = DEFAULT_POLICY } = {}) {
    if (!validContext(context) || typeof dispatchId !== 'string' || !ID.test(dispatchId) || dispatchId.startsWith('.'))
        return blank(context, dispatchId, 'deny', 'invalid_request');
    const homes = resolveRuntimeHomes(context), runtimePlatforms = runtimeRegistryOf(context);
    const view = (lease, decision) => fromLease(lease, decision, runtimePlatforms);
    let anchorHome, result, direct = null, lostLease, residual;
    try {
        anchorHome = await locateAnchorHome({ host: context.hostPlatform, homes });
    }
    catch {
        return blank(context, dispatchId, 'hold', 'activation_unverified');
    }
    const graceMs = policy.cancelGraceMs;
    try {
        await withRoutingLock(anchorHome, async () => {
            const lease = await readLease(anchorHome, dispatchId, { runtimePlatforms });
            if (!lease || lease.workflowId !== context.workflowId || lease.hostPlatform !== context.hostPlatform) {
                result = blank(context, dispatchId, 'deny', 'invalid_request');
                return;
            }
            leaseTargetPlatform(lease, runtimePlatforms);
            if (lease.route === 'native') {
                // A native lease has no child: only a reserved one is cancelled here (under the lock); started native dispatches are closed with observe events.
                if (lease.state !== 'reserved') {
                    result = blank(context, dispatchId, 'deny', 'invalid_request');
                    return;
                }
                const claims = { ...lease.claims, terminal: { level: 'operator-attested', source: 'orchestrator', observed: 'cancelled' } };
                await stopNativeHostServices(anchorHome, lease, { graceMs });
                result = view(await writeLease(anchorHome, { ...lease, state: 'cancelled', claims, reasons: [] }, { now, runtimePlatforms }), 'allow');
                return;
            }
            if (TERMINAL_STATES.includes(lease.state)) {
                result = view(lease, 'allow');
                return;
            }
            if (lease.state === 'reserved') {
                result = view(await writeLease(anchorHome, { ...lease, state: 'cancelled', reasons: [] }, { now, runtimePlatforms }), 'allow');
                return;
            }
            const supervisorAlive = lease.supervisor && processAlive(lease.supervisor);
            const supervised = ['starting', 'running'].includes(lease.state) && supervisorAlive;
            if (supervised) {
                await requestCancel(anchorHome, dispatchId);
                if (lease.child && processAlive(lease.child))
                    signalGroup(lease.child.pid, 'SIGTERM');
                result = { ...view(lease, 'allow'), routeStatus: 'cancelling' };
                return;
            }
            if (!supervisorAlive && lease.toolAccess?.services.length)
                lostLease = lease;
            if (lease.child && processAlive(lease.child)) {
                signalGroup(lease.child.pid, 'SIGTERM');
                direct = { lease, identified: true };
            }
            else if (lease.child && !groupExists(lease.child.pid) && !pidExists(lease.child.pid))
                direct = { lease, identified: false };
            else
                result = view(lease, 'hold');
        }, { retryMs: policy.lockRetryMs });
    }
    catch (error) {
        if (error?.code === 'ARC_ROUTING_LOCK_RELEASE' && !error.failure && (result || direct)) {
            residual = residualOf(error);
        }
        else
            return hold(context, dispatchId, classifyLock(error), error);
    }
    if (direct) {
        const pid = direct.lease.child.pid, begin = Date.now();
        let killed = false, gone = !groupExists(pid);
        while (!gone && Date.now() < begin + 2 * graceMs) {
            if (!killed && Date.now() >= begin + graceMs) {
                signalGroup(pid, 'SIGKILL');
                killed = true;
            }
            await sleep(25);
            gone = !groupExists(pid);
        }
        let cleanup = {};
        if (!direct.lease.supervisor || !processAlive(direct.lease.supervisor)) {
            try {
                const target = await resolveWorktree(context.cwd);
                const directory = segmentDirectory(target, direct.lease.workflowId, dispatchId, direct.lease.segment ?? 0);
                cleanup = await reapRecordedDescendants(directory, direct.lease, { graceMs });
            }
            catch { /* A missing worktree does not change the group cancellation result. */ }
        }
        if (lostLease) {
            Object.assign(cleanup, await recoverLostHostServices(anchorHome, context.cwd, lostLease, graceMs));
            lostLease = null;
        }
        if (!gone)
            result = view(direct.lease, 'hold');
        else {
            try {
                await withRoutingLock(anchorHome, async () => {
                    const current = await readLease(anchorHome, dispatchId, { runtimePlatforms });
                    if (!current || TERMINAL_STATES.includes(current.state) || current.child?.pid !== pid) {
                        result = current ? view(current, 'allow') : blank(context, dispatchId, 'deny', 'invalid_request');
                        return;
                    }
                    const claims = { ...(current.claims ?? {}), terminal: { level: 'runtime-observed', source: 'cancel-group-gone', observed: { pid } } };
                    // The recorded reasons (for example terminal_state_unverified) stay on the cancelled lease.
                    result = view(await writeLease(anchorHome, { ...current, state: 'cancelled', claims }, { now: Date.now(), runtimePlatforms }), 'allow');
                }, { retryMs: policy.lockRetryMs });
            }
            catch (error) {
                if (error?.code === 'ARC_ROUTING_LOCK_RELEASE' && !error.failure && result) {
                    residual = residualOf(error);
                }
                else
                    return hold(context, dispatchId, classifyLock(error), error);
            }
        }
        if (result)
            Object.assign(result, cleanup);
    }
    if (lostLease)
        Object.assign(result, await recoverLostHostServices(anchorHome, context.cwd, lostLease, graceMs));
    if (residual)
        result.residualPaths = residual;
    return result;
}
