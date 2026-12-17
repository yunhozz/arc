import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fingerprintRequest } from './store.mjs';
import { absolute, within, inspectPath } from './scope.mjs';
import { legacyCooperativeRoleDenial, sameCooperativeVersions } from './cooperative-schema.mjs';
import { canonicalCooperativeRole } from './operations.mjs';
import { approvedDocumentPaths, completedTask, taskDocumentPaths } from './assignment.mjs';
import { EXTERNAL_ACTIONS } from './external.mjs';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const text = (v) => typeof v === 'string' && v.length > 0;
const hash = (v) => typeof v === 'string' && /^sha256:[a-f0-9]{64}$/.test(v);
const list = (v) => Array.isArray(v) && v.every(text) && new Set(v).size === v.length;
const fields = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => keys.includes(k));
const base = (state) => ({ expectedRevision: state?.revision ?? 0, coverage: { enforcement: 'cooperative', provenance: 'operator-attested', nativeVerified: false }, requiredEvidence: [], nextActions: [], proposedTransition: null });
const hold = (state, id, reason) => ({ ...base(state), decision: 'hold', ruleIds: ['cooperative.' + id], reason });
const allow = (state, transition) => ({ ...base(state), decision: 'allow', ruleIds: ['cooperative.verification'], proposedTransition: transition });
const current = (state, scope, taskId, changes) => scope === 'final' ? changes?.final : changes?.tasks?.[taskId];
const versionSnapshot = ({ policy, runtime, policyHash, runtimeHash }) => ({ policy, runtime, policyHash, runtimeHash });
export function describeVersionChange({ state, versions }) {
    const from = versionSnapshot(state.versions), to = versionSnapshot(versions ?? {}), blockers = [], nextActions = new Set();
    const add = (code, ids, ...actions) => {
        blockers.push({ code, ids: [...new Set(ids)] });
        for (const action of actions)
            nextActions.add(action);
    };
    if (from.policy !== to.policy || from.runtime !== to.runtime)
        add('incompatible-version', [], 'start-new-workflow');
    const unresolved = state.intents.filter((intent) => ['prepared', 'unknown', 'mismatch'].includes(intent.status));
    const intentIds = (matches) => unresolved.filter((intent) => matches(intent.operation)).map((intent) => intent.requestId);
    const transitioned = new Set(state.targetTransitions?.map((transition) => transition.intentId));
    const planning = [
        ...(state.plannerLedger?.stages ?? []).filter((stage) => stage.pending || stage.calls.some((call) => ['reserved', 'unknown'].includes(call.status))).map((stage) => stage.id),
        ...intentIds((operation) => operation === 'planner-call'),
        ...(state.targetIntents ?? []).filter((intent) => !transitioned.has(intent.id)).map((intent) => intent.id),
    ];
    if (planning.length)
        add('planning-incomplete', planning, 'start-new-workflow');
    const commits = intentIds((operation) => operation === 'commit');
    if (commits.length)
        add('unresolved-commit', commits, 'record-unexecuted-commit-failed', 'resolve-with-previous-version');
    const external = intentIds((operation) => EXTERNAL_ACTIONS.includes(operation));
    if (external.length)
        add('unresolved-external', external, 'resolve-with-previous-version');
    const rest = intentIds((operation) => !['planner-call', 'commit', 'assign-agent', 'check', 'review', ...EXTERNAL_ACTIONS].includes(operation));
    if (rest.length)
        add('unresolved-intent', rest, 'resolve-with-previous-version');
    return { versionChange: { from, to, blockers }, nextActions: blockers.length ? [...nextActions] : ['record-version-transition'] };
}
export function evaluateVersionTransition({ state, request, versions }) {
    const blocked = (reason) => hold(state, 'version-transition', reason);
    if (request.expectedRevision !== state.revision)
        return hold(state, 'revision', 'Stale revision');
    if (request.actor.role !== 'orchestrator')
        return blocked('Orchestrator records the version transition');
    if (sameCooperativeVersions(state.versions, versions))
        return blocked('No version change to record');
    const { data, messageRef } = request.evidence;
    if (!sameCooperativeVersions(data.from, state.versions) || !sameCooperativeVersions(data.to, versions))
        return blocked('Exact recorded and observed versions required');
    if (state.versionHistory?.some((entry) => entry.approvalRef === data.approvalRef))
        return blocked('A new user approval is required for each version transition');
    const description = describeVersionChange({ state, versions }), { from, to, blockers } = description.versionChange;
    if (blockers.length)
        return { ...blocked('Resolve the version transition blockers first'), ...description };
    const versionTransition = { from, to, requestId: request.requestId, messageRef, approvalRef: data.approvalRef, revision: state.revision + 1, source: 'operator-attested' };
    return { ...base(state), decision: 'allow', ruleIds: ['cooperative.version-transition'], proposedTransition: { versionTransition } };
}
export function applyVersionTransition({ state, transition }) {
    const next = structuredClone(state), { requestId } = transition;
    next.versions = versionSnapshot(transition.to);
    next.versionHistory ??= [];
    next.versionHistory.push(structuredClone(transition));
    for (const entry of next.unresolved)
        if (entry.kind === 'versions-changed' && !entry.resolvedBy)
            entry.resolvedBy = requestId;
    const uncommitted = new Set(next.tasks.filter((task) => task.status !== 'committed').map((task) => task.id));
    for (const task of next.tasks)
        if (task.status === 'accepted')
            task.status = 'pending';
    const stale = (entry) => {
        entry.stale = true;
        entry.invalidatedBy = { versionTransition: requestId };
    };
    for (const check of next.checks)
        if (check.scope === 'final' || uncommitted.has(check.taskId))
            stale(check);
    for (const acceptance of next.acceptances)
        if (uncommitted.has(acceptance.taskId))
            stale(acceptance);
    for (const intent of next.intents)
        if (intent.operation === 'check' && (intent.scope === 'final' || uncommitted.has(intent.taskId)) || intent.operation === 'review' && intent.scope === 'final')
            intent.stale = true;
    return next;
}
export const approval = (state, taskId) => state.records.filter((r) => r.kind === 'approval' && (!r.data.affectedTaskIds || r.data.affectedTaskIds.includes(taskId))).at(-1);
function authorized(state, task) {
    const a = approval(state, task?.id);
    return task && !task.invalidated && a && a.source === 'operator-attested' && a.targetVersion === state.targetVersion && task.scopeVersion === a.scopeVersion && task.targetVersion === state.targetVersion && task.approvalRef === a.messageRef && task.approvalVersion === a.data.approvalVersion && task.documentVersion === a.data.documentVersion;
}
function descriptorValid(state, d, operation) {
    if (operation === 'review')
        return fields(d, ['kind', 'paths']) && d.kind === 'source-review' && list(d.paths) && d.paths.length > 0 && d.paths.every((p) => absolute(p) && within(state.target.realpath, p));
    return fields(d, ['executable', 'args', 'cwd', 'env', 'outputs']) && absolute(d.executable) && Array.isArray(d.args) && d.args.every((v) => typeof v === 'string') && absolute(d.cwd) && within(state.target.realpath, d.cwd) && fields(d.env, Object.keys(d.env ?? {})) && Object.values(d.env).every(v => typeof v === 'string') && Array.isArray(d.outputs) && d.outputs.every((p) => absolute(p) && within(state.target.realpath, p));
}
const assignedImplementer = (state, id, taskId) => state.assignments.some((a) => a.agentId === id && a.taskId === taskId && a.status === 'active');
function independenceReason(state, actor, taskId) {
    if (!fields(actor, ['id', 'role']) || !text(actor.id))
        return 'Verification actor must be {id, role} with a non-empty id';
    if (state.assignments.some((a) => a.agentId === actor.id))
        return `Verification actor ${actor.id} is an assigned agent; use an independent ${actor.role}`;
    const conflicts = (entry) => entry.verificationActor?.id === actor.id && (canonicalCooperativeRole(entry.verificationActor.role) !== actor.role || actor.role === 'tester' && entry.taskId !== taskId);
    if ((state.intents ?? []).some(conflicts) || (state.checks ?? []).some(conflicts))
        return `Verification actor ${actor.id} was already used with another role or, as a Tester, for another task; use a fresh ${actor.role}`;
    return null;
}
function independent(state, actor, taskId) {
    return independenceReason(state, actor, taskId) === null;
}
export function affectedClosure(state, affectedTaskIds) {
    const ids = new Set(affectedTaskIds ?? state.tasks.map((t) => t.id));
    let changed = true;
    while (changed) {
        changed = false;
        for (const t of state.tasks)
            if (!ids.has(t.id) && t.dependencies?.some((id) => ids.has(id))) {
                ids.add(t.id);
                changed = true;
            }
    }
    return ids;
}
export function evaluateCommittedImpact({ state, affectedTaskIds }) {
    const ids = affectedClosure(state, affectedTaskIds), committed = new Set(state.commits.map((c) => c.taskId));
    const impacted = state.tasks.filter((t) => ids.has(t.id) && (t.status === 'committed' || committed.has(t.id))).map((t) => t.id);
    return impacted.length ? hold(state, 'task-stale', 'Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: ' + impacted.join(', ')) : null;
}
export function evaluateRevisionImpact({ state, data }) {
    if (!state.tasks.length)
        return null;
    const affected = new Set(data.affectedTaskIds), closure = affectedClosure(state, data.affectedTaskIds);
    const missing = state.tasks.filter((task) => closure.has(task.id) && !affected.has(task.id) && !completedTask(state, task.id));
    if (missing.length)
        return hold(state, 'task-stale', 'affectedTaskIds must include dependent tasks: ' + missing.map((task) => task.id).join(', '));
    if (state.intents.some((intent) => intent.operation === 'commit' && ['prepared', 'unknown', 'mismatch'].includes(intent.status))) {
        return hold(state, 'unresolved', 'Record the unresolved commit result before a document revision');
    }
    const revisedPaths = data.documentRevision.documents.map((revision) => data.documents.find((doc) => doc?.gitPath === revision.gitPath)?.path).filter(absolute);
    const owners = state.tasks.filter((task) => task.status === 'accepted' && !affected.has(task.id) &&
        revisedPaths.some((path) => task.paths.some((base) => within(base, path))));
    if (owners.length)
        return hold(state, 'task-stale', 'Accepted tasks that own a revised document must be affected or committed first: ' + owners.map((task) => task.id).join(', '));
    return null;
}
/** Invalidate only the affected dependency closure; preserve all historical evidence. */
export function invalidateAffectedEvidence({ state, changedVersions = {}, affectedTaskIds, renewableBy } = {}) {
    const next = structuredClone(state), ids = affectedClosure(state, affectedTaskIds);
    const directIds = affectedTaskIds === undefined ? ids : new Set(affectedTaskIds);
    for (const t of next.tasks)
        if (ids.has(t.id)) {
            if (renewableBy !== undefined && !directIds.has(t.id)) {
                t.renewableBy = renewableBy;
                t.renewalFloor = t.renewalFloor ?? (t.invalidated ? t.invalidatedAt : 0);
            }
            else {
                delete t.renewableBy;
                delete t.renewalFloor;
            }
            t.invalidated = true;
            t.status = 'held';
            t.invalidatedBy = structuredClone(changedVersions);
            t.invalidatedAt = state.revision + 1;
        }
    for (const key of ['checks', 'acceptances'])
        for (const entry of next[key] ?? [])
            if (entry.scope === 'final' || ids.has(entry.taskId)) {
                entry.stale = true;
                entry.invalidatedBy = structuredClone(changedVersions);
            }
    for (const intent of next.intents ?? [])
        if (['check', 'review'].includes(intent.operation) && (intent.scope === 'final' || ids.has(intent.taskId)))
            intent.stale = true;
    // Old approval statements remain immutable; no change creates renewed authority.
    if (Number.isSafeInteger(changedVersions.scopeVersion))
        next.scopeVersion = changedVersions.scopeVersion;
    return next;
}
function record({ state, request, evidence }) {
    const entry = request.evidence, d = entry?.data;
    if (!entry || !text(entry.messageRef) || !d)
        return hold(state, 'verification-record', 'Structured evidence required');
    if (entry.kind === 'acceptance-evidence' && d.kind === 'task') {
        const t = d.task, previous = state.tasks.find((task) => task.id === t?.id), a = approval(state, t?.id);
        const minimumRevision = previous?.renewableBy !== undefined && previous.renewableBy === a?.requestId ? previous.renewalFloor : previous?.invalidatedAt;
        if (previous?.invalidated && (!a || !Number.isSafeInteger(a.revision) || a.revision < minimumRevision || a.scopeVersion !== state.scopeVersion))
            return hold(state, 'task-approval-stale', 'Invalidated task requires a renewed approval statement');
        if (![t?.approvalVersion, t?.documentVersion].every(v => Number.isSafeInteger(v) && v > 0))
            return hold(state, 'task-contract', 'approvalVersion and documentVersion must be positive integers');
        const missingChecks = t?.followUp === undefined && Array.isArray(t?.requiredChecks) && t.requiredChecks.length === 0;
        if (!fields(t, ['id', 'paths', 'criteria', 'requiredChecks', 'dependencies', 'approvalRef', 'approvalVersion', 'documentVersion', 'scopeVersion', 'targetVersion', 'status', 'followUp']) || !text(t.id) || !list(t.paths) || !t.paths.length || !t.paths.every((p) => absolute(p) && within(state.target.realpath, p)) || !list(t.criteria) || !t.criteria.length || !list(t.dependencies) || t.dependencies.includes(t.id) || t.dependencies.some((id) => !state.tasks.some((task) => task.id === id)) || !Array.isArray(t.requiredChecks) || missingChecks || !t.requiredChecks.every((c) => descriptorValid(state, c, 'check')) || !['pending', undefined].includes(t.status) || state.tasks.some((task) => task.id === t.id && ['accepted', 'committed'].includes(task.status)) || !authorized(state, t)) {
            const reason = missingChecks
                ? 'A task without followUp requires requiredChecks; register a final Reviewer correction as a follow-up task with followUp: {findingIds}'
                : 'Current approval and explicit pending task contract required';
            return hold(state, 'task-contract', reason);
        }
        const missing = (a?.data.documents ?? []).filter((d) => !t.paths.some((base) => within(base, d.path)));
        if (missing.length)
            return hold(state, 'task-contract', 'Task paths must include every approved planning document: ' + missing.map((d) => d.gitPath).sort().join(', '));
        if (t.followUp !== undefined) {
            if (!fields(t.followUp, ['findingIds']) || !list(t.followUp.findingIds) || !t.followUp.findingIds.length)
                return hold(state, 'task-contract', 'followUp must be {findingIds} with at least one unique finding ID');
            const reasons = [];
            if (t.requiredChecks.length)
                reasons.push('A follow-up task requires requiredChecks: []; the final Reviewer recheck replaces Tester checks');
            const uncommitted = state.tasks.filter((task) => task.id !== t.id && !task.followUp && task.status !== 'committed');
            if (uncommitted.length)
                reasons.push('Commit every plan task before registering a follow-up task; not committed: ' + uncommitted.map((task) => task.id).join(', '));
            t.followUp.findingIds.forEach((id) => {
                const finding = state.findings.find((f) => f.id === id);
                if (!finding)
                    reasons.push(`Unknown finding ${id}`);
                else if (finding.scope !== 'final' || finding.origin !== 'final-review')
                    reasons.push(`Finding ${id} is not a final-review finding; record the final review as a cooperative review and open the finding from it`);
                else if (finding.status === 'closed')
                    reasons.push(`Finding ${id} is already closed`);
                else {
                    const owner = state.tasks.find((task) => task.id !== t.id && task.followUp?.findingIds.includes(id));
                    if (owner)
                        reasons.push(`Finding ${id} already belongs to follow-up task ${owner.id}`);
                }
            });
            if (reasons.length)
                return hold(state, 'task-contract', reasons.join('; '));
        }
        return allow(state, { task: { ...structuredClone(t), status: 'pending', source: 'operator-attested', messageRef: entry.messageRef } });
    }
    if (entry.kind !== 'finding')
        return hold(state, 'unsupported', 'Check and review outcomes require durable intent/result');
    if (d.action === 'open') {
        const check = state.checks.find((c) => c.id === d.checkId && !c.stale);
        if (!fields(d, ['action', 'id', 'checkId', 'message']) || !text(d.id) || !text(d.message) || state.findings.some((f) => f.id === d.id) || !check)
            return hold(state, 'finding', 'Finding must link an existing check or review');
        return allow(state, { finding: { id: d.id, checkId: check.id, scope: check.scope, taskId: check.taskId, origin: check.scope === 'final' && check.operation === 'review' ? 'final-review' : 'check', status: 'open', message: d.message, messageRef: entry.messageRef, source: 'operator-attested' } });
    }
    const finding = state.findings.find((f) => f.id === d.id);
    const owner = state.tasks.find((t) => t.followUp?.findingIds.includes(finding?.id));
    const affected = owner ? [owner.id] : finding?.scope === 'final' ? state.tasks.map((t) => t.id) : [finding?.taskId];
    if (!fields(d, ['action', 'id', 'actor', 'changeFingerprint']) || d.action !== 'resolve' || !finding || finding.status === 'closed' || !fields(d.actor, ['id', 'role']) || d.actor.role !== 'implementer' || !affected.some((id) => assignedImplementer(state, d.actor.id, id)) || !hash(d.changeFingerprint) || d.changeFingerprint !== current(state, finding.scope, finding.taskId, evidence?.changes))
        return hold(state, 'finding-resolution', 'Assigned Implementer correction at the current fingerprint required');
    return allow(state, { finding: { ...finding, status: 'resolved', resolutionRef: entry.messageRef, resolutionActor: structuredClone(d.actor), changeFingerprint: d.changeFingerprint } });
}
/** Pure cooperative gate: verifies recorded consistency, never identity or semantic sufficiency. */
export function evaluateCooperativeVerification({ state, request, evidence } = {}) {
    const denial = legacyCooperativeRoleDenial(request);
    if (denial)
        return { ...base(state), ...denial };
    if (state?.mode !== 'plan')
        return hold(state, 'unsupported', 'Only the plan path is supported');
    if (!request || request.expectedRevision !== state.revision) {
        const revision = request?.operation === 'verification-result' ? state.revision + 1 : state.revision;
        return hold(state, 'revision', `Stale verification request; resend with expectedRevision ${revision}`);
    }
    if (request.actor?.role !== 'orchestrator') {
        const reason = request.actor?.role === undefined
            ? 'actor.role is missing, set actor.role to "orchestrator"'
            : 'actor.role must be "orchestrator"';
        return hold(state, 'verification-actor', `Orchestrator statement required; ${reason}`);
    }
    if (request.operation === 'verification-record')
        return record({ state, request, evidence });
    if (request.operation === 'verification-result')
        return outcome({ state, request, evidence });
    if (!['check', 'review'].includes(request.operation))
        return hold(state, 'unsupported', 'Unsupported verification operation');
    const a = request.arguments, t = state.tasks.find((t) => t.id === request.taskId);
    if (!fields(a, ['scope', 'actor', 'descriptor', 'changeFingerprint', 'findingIds']) || !['task', 'final'].includes(a.scope) || !hash(a.changeFingerprint) || a.changeFingerprint !== current(state, a.scope, request.taskId, evidence?.changes) || !descriptorValid(state, a.descriptor, request.operation))
        return hold(state, 'verification-fingerprint', 'Exact scope descriptor and current fingerprint required');
    if (a.scope === 'task' && t?.followUp)
        return hold(state, 'verification-follow-up', 'Final Reviewer follow-up task has no Tester check');
    if (a.scope === 'task' && (!authorized(state, t) || t.status === 'held' || request.operation === 'review' || !t.requiredChecks.some((d) => same(d, a.descriptor))))
        return hold(state, 'verification-task', 'Current task approval and exact assigned check required; Reviewer is final only');
    const finalCorrection = a.scope === 'final' && state.findings.some((f) => f.origin === 'final-review' && f.status === 'resolved' && a.findingIds?.includes(f.id));
    if (a.scope === 'final') {
        if (request.operation !== 'review')
            return hold(state, 'verification-final', 'Final scope is review-only; record final-mode Tester results in the plan-level progress record and the canonical handoff record, not as a cooperative check');
        if (request.taskId !== undefined)
            return hold(state, 'verification-final', 'Final review takes no taskId');
        const unaccepted = state.tasks.filter((t) => !authorized(state, t) || !(['accepted', 'committed'].includes(t.status) || finalCorrection && t.followUp && t.status === 'pending'));
        if (!state.tasks.length || unaccepted.length) {
            const reason = 'Final review follows accepted tasks and required task checks';
            return hold(state, 'verification-final', unaccepted.length ? `${reason}; not accepted: ${unaccepted.map((task) => task.id).join(', ')}` : reason);
        }
    }
    if (a.scope === 'final' && !finalCorrection && state.tasks.some((task) => task.requiredChecks.some((descriptor) => !state.checks.some((c) => c.scope === 'task' && c.taskId === task.id && c.operation === 'check' && !c.stale && c.status === 'passed' && c.verdict === 'proven' && text(c.resultRef) && canonicalCooperativeRole(c.verificationActor?.role) === 'tester' && same(c.descriptor, descriptor) && (c.changeFingerprint === evidence.changes?.tasks?.[task.id] || task.status === 'committed' && state.commits?.some((commit) => commit.taskId === task.id && commit.observationSource === 'local-git' && commit.fingerprint === c.changeFingerprint && commit.postCommitFingerprint === evidence.changes?.tasks?.[task.id]))))))
        return hold(state, 'verification-final-checks', 'Initial final review requires current task Tester evidence');
    const expected = request.operation === 'review' ? 'reviewer' : 'tester';
    if (a.actor?.role !== expected)
        return hold(state, 'verification-independence', `Verification actor role must be ${expected} for ${request.operation}; final-review findings use a followUp task and a final Reviewer recheck`);
    if (a.actor.id === request.actor.id)
        return hold(state, 'verification-independence', 'The verification actor must differ from the Orchestrator actor');
    const reason = independenceReason(state, a.actor, request.taskId);
    if (reason)
        return hold(state, 'verification-independence', reason);
    const findings = state.findings.filter((f) => f.status !== 'closed' && (a.scope === 'final' || f.scope === 'task' && f.taskId === request.taskId));
    if (a.findingIds !== undefined && (!list(a.findingIds) || a.findingIds.some((id) => !findings.some((f) => f.id === id))))
        return hold(state, 'finding-recheck', 'Unknown finding recheck');
    if (findings.some((f) => f.status !== 'resolved' || !text(f.resolutionRef) || f.resolutionActor?.role !== 'implementer' || f.changeFingerprint !== a.changeFingerprint || !a.findingIds?.includes(f.id) || f.origin === 'final-review' && request.operation !== 'review' || f.origin !== 'final-review' && request.operation !== 'check'))
        return hold(state, 'finding-recheck', 'Implementer resolution and the required Tester or final Reviewer recheck required');
    const active = state.intents.find((i) => ['check', 'review'].includes(i.operation) && ['prepared', 'unknown', 'mismatch'].includes(i.status) && i.scope === a.scope && i.taskId === request.taskId && same(i.descriptor, a.descriptor) && !i.stale);
    if (active)
        return hold(state, 'verification-active', `Reconcile the existing verification intent ${active.requestId} (status ${active.status}) with result or reconcile before preparing another`);
    const intent = { requestId: request.requestId, operation: request.operation, status: 'prepared', scope: a.scope, taskId: request.taskId, verificationActor: structuredClone(a.actor), descriptor: structuredClone(a.descriptor), changeFingerprint: a.changeFingerprint, findingIds: [...(a.findingIds ?? [])], scopeVersion: state.scopeVersion, targetVersion: state.targetVersion, versions: structuredClone(state.versions), target: structuredClone(state.target), approval: structuredClone(approval(state, request.taskId)), taskFingerprint: fingerprintRequest(a.scope === 'final' ? state.tasks : t), fingerprint: fingerprintRequest(request), source: 'operator-attested' };
    return allow(state, { intent });
}
function outcome({ state, request, evidence }) {
    const intent = state.intents.find((i) => i.requestId === request.intentId), r = request.result, d = r?.data;
    if (!intent || !['check', 'review'].includes(intent.operation) || !['prepared', 'unknown', 'mismatch'].includes(intent.status))
        return hold(state, 'verification-intent', 'Matching unresolved verification intent required');
    const storedActor = intent.verificationActor;
    const role = canonicalCooperativeRole(storedActor?.role);
    const verificationActor = role === storedActor?.role ? storedActor : { ...storedActor, role };
    const valid = r && ['succeeded', 'failed', 'unknown', 'mismatch'].includes(r.status) && text(r.messageRef) && fields(d, ['actor', 'descriptor', 'scope', 'taskId', 'changeFingerprint', 'verdict']) && ['proven', 'unmet', 'unverified'].includes(d.verdict) && same(d.actor, verificationActor) && same(d.descriptor, intent.descriptor) && d.scope === intent.scope && d.taskId === intent.taskId && d.changeFingerprint === intent.changeFingerprint;
    const fresh = !intent.stale && intent.changeFingerprint === current(state, intent.scope, intent.taskId, evidence?.changes) && (intent.scope === 'task' || intent.scopeVersion === state.scopeVersion) && intent.targetVersion === state.targetVersion && same(intent.target, state.target) && same(intent.versions, state.versions) && independent(state, verificationActor, intent.taskId) && same(intent.approval, approval(state, intent.taskId)) && intent.taskFingerprint === fingerprintRequest(intent.scope === 'final' ? state.tasks : state.tasks.find((t) => t.id === intent.taskId));
    const status = !valid ? 'mismatch' : r.status;
    const check = { id: intent.requestId, operation: intent.operation, scope: intent.scope, taskId: intent.taskId, descriptor: structuredClone(intent.descriptor), verificationActor: structuredClone(verificationActor), changeFingerprint: intent.changeFingerprint, resultRef: r?.messageRef, verdict: valid ? d.verdict : 'unverified', status: fresh && status === 'succeeded' && d.verdict === 'proven' ? 'passed' : status === 'failed' || d?.verdict === 'unmet' ? 'failed' : 'unverified', stale: !fresh, source: 'operator-attested' };
    const findings = [];
    if (check.status === 'failed')
        findings.push({ id: intent.requestId + ':failure', checkId: check.id, scope: intent.scope, taskId: intent.taskId, origin: intent.operation === 'review' ? 'final-review' : 'check', status: 'open', source: 'operator-attested', messageRef: r.messageRef });
    if (check.status === 'passed')
        for (const id of intent.findingIds) {
            const f = state.findings.find((f) => f.id === id);
            if (!f || f.status !== 'resolved' || f.changeFingerprint !== intent.changeFingerprint)
                return hold(state, 'finding-recheck', 'Finding changed after prepare');
            findings.push({ ...f, status: 'closed', recheckRef: r.messageRef, recheckActor: structuredClone(d.actor) });
        }
    const transition = { result: { ...structuredClone(r), status, source: 'operator-attested' }, check, findings };
    return check.status === 'passed' ? allow(state, transition) : { ...hold(state, 'verification-' + status, 'Recorded outcome does not establish passing current evidence'), proposedTransition: transition };
}
function defaultRunner({ cwd, args }) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_')));
    Object.assign(env, { GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' });
    return spawnSync('git', ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', ...args], { cwd, env, encoding: 'buffer', timeout: 10000, maxBuffer: 16 * 1024 * 1024 });
}
/** Read tracked/untracked regular bytes, deletions and modes without staging or execution.
 * The snapshot is cooperative evidence at observation time, not an atomic execution sandbox. */
export async function readCooperativeChanges({ state, gitRunner = defaultRunner }) {
    const inventory = await gitRunner({ cwd: state.target.realpath, args: ['ls-files', '--cached', '--others', '--exclude-standard', '-z'] });
    if (inventory?.status !== 0 || inventory.error || !Buffer.isBuffer(inventory.stdout))
        throw Error('Verification inventory query failed');
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(inventory.stdout);
    if (raw && !raw.endsWith('\0'))
        throw Error('Incomplete verification inventory');
    const index = await gitRunner({ cwd: state.target.realpath, args: ['ls-files', '--stage', '-z'] });
    if (index?.status !== 0 || index.error || !Buffer.isBuffer(index.stdout))
        throw Error('Verification index query failed');
    const indexText = new TextDecoder('utf-8', { fatal: true }).decode(index.stdout), indexRows = [], transitionIndex = [];
    if (indexText && !indexText.endsWith('\0'))
        throw Error('Incomplete verification index');
    for (const entry of indexText ? indexText.slice(0, -1).split('\0') : []) {
        const match = /^(100644|100755) ([a-f0-9]{40}|[a-f0-9]{64}) 0\t([\s\S]+)$/.exec(entry);
        if (!match || !match[3] || /[\\\x00\r\n:]/.test(match[3]) || match[3].startsWith('/') || match[3].split('/').some(p => !p || p === '.' || p === '..'))
            throw Error('Verification requires regular stage-0 index entries');
        indexRows.push({ path: path.join(state.target.realpath, match[3]), entry });
        transitionIndex.push({ path: match[3], mode: match[1], blob: match[2], stage: 0 });
    }
    const names = [...new Set(raw ? raw.slice(0, -1).split('\0') : [])].sort(), rows = [];
    for (const name of names) {
        if (!name || name.includes('\\') || name.includes('\n') || name.includes('\r') || path.isAbsolute(name) || name.split('/').some(p => !p || p === '.' || p === '..'))
            throw Error('Invalid verification path');
        const file = path.join(state.target.realpath, ...name.split('/'));
        try {
            await inspectPath(file);
            const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            let stat, bytes;
            try {
                stat = await handle.stat();
                if (!stat.isFile())
                    throw Error('Verification requires regular files');
                bytes = await handle.readFile();
                const after = await handle.stat(), named = await fs.lstat(file);
                if (stat.dev !== after.dev || stat.ino !== after.ino || stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || stat.mode !== after.mode || after.dev !== named.dev || after.ino !== named.ino)
                    throw Error('Verification file changed while reading');
            }
            finally {
                await handle.close();
            }
            await inspectPath(file);
            rows.push({ path: file, mode: stat.mode & 0o777, hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex') });
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            rows.push({ path: file, deleted: true });
        }
    }
    const tasks = {}, taskSnapshots = {};
    for (const task of state.tasks) {
        if (!list(task.paths) || !task.paths.every((p) => absolute(p) && within(state.target.realpath, p)))
            throw Error('Invalid task paths');
        const excluded = new Set(taskDocumentPaths(state, task.id));
        const includes = (row) => !excluded.has(row.path) && task.paths.some((p) => within(p, row.path));
        taskSnapshots[task.id] = { scope: 'task', taskId: task.id, target: Object.fromEntries(Object.entries(state.target).filter(([key]) => key !== 'head')),
            paths: task.paths, index: indexRows.filter(includes), rows: rows.filter(includes) };
        tasks[task.id] = fingerprintRequest(taskSnapshots[task.id]);
    }
    const transitionSnapshot = { index: transitionIndex.sort((a, b) => a.path.localeCompare(b.path)), files: rows.map(row => ({ ...row, path: path.relative(state.target.realpath, row.path).split(path.sep).join('/') })) };
    const excluded = new Set(approvedDocumentPaths(state));
    const includes = (row) => !excluded.has(row.path);
    return { tasks, taskSnapshots, final: fingerprintRequest({ scope: 'final', target: state.target, index: indexRows.filter(includes), rows: rows.filter(includes) }), transitionSnapshot };
}
