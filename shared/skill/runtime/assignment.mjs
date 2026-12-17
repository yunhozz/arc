import { fingerprintRequest } from './store.mjs';
import { absolute, within } from './scope.mjs';
import { hasExactPlanningKinds, expectedCooperativePlanningKinds } from './schema.mjs';
export const completedTask = (state, id) => state.tasks?.some((t) => t.id === id && t.status === 'committed' && !t.invalidated) && state.commits?.some((c) => c.taskId === id && c.observationSource === 'local-git' && state.intents.some((i) => i.operation === 'commit' && i.requestId === c.requestId && i.taskId === id && i.status === 'succeeded'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const text = (value) => typeof value === 'string' && value.length > 0;
const version = (value) => Number.isSafeInteger(value) && value > 0;
const setEqual = (a, b) => Array.isArray(a) && Array.isArray(b) && new Set(a).size === a.length && new Set(b).size === b.length && same([...a].sort(), [...b].sort());
const base = (state) => ({ expectedRevision: state?.revision ?? 0, coverage: { enforcement: 'cooperative', provenance: 'operator-attested', nativeVerified: false }, requiredEvidence: [], nextActions: [], proposedTransition: null });
const hold = (state, id, reason) => ({ ...base(state), decision: 'hold', ruleIds: ['cooperative.' + id], reason });
const documentReason = 'Exact committed planning documents for the declared depth plus current bytes must match approval';
const uncommittedReason = 'Uncommitted approved document changes require a task commit or a plan revision';
const outsideReason = 'Approved document changed outside CLI-recorded task commits under the same approval; commit each task through cooperative prepare accept, prepare commit and reconcile in the same workflow, not a direct git commit or a new workflow';
const beyondReason = 'Approved document changes beyond progress records require a revised approval';
const copyReason = 'Approved revision copy is missing or does not match its approved hash';
export function taskDocumentPaths(state, taskId) {
    const approval = state.records?.findLast((r) => r.kind === 'approval' && (!r.data.affectedTaskIds || r.data.affectedTaskIds.includes(taskId)));
    return approval?.data.documents?.map((d) => d.path) ?? [];
}
export function approvedDocumentPaths(state) {
    return [...new Set((state.records ?? []).flatMap((r) => r.kind === 'approval' ? (r.data.documents ?? []).map((d) => d.path) : []))].sort();
}
function originalDocumentSet(documents) {
    return documents.map((d) => JSON.stringify([d?.kind, d?.path, d?.gitPath, d?.contentHash, d?.commit])).sort();
}
export function documentLineage({ state, documents }) {
    const originals = originalDocumentSet(documents);
    const approvals = state.records.filter((r) => r.kind === 'approval' && r.targetVersion === state.targetVersion && Array.isArray(r.data?.documents) && same(originalDocumentSet(r.data.documents), originals));
    return { approvals, documents: documents.map((d) => {
            const revisions = [];
            for (const approval of approvals) {
                const revised = approval.data.documentRevision?.documents.find((doc) => doc.gitPath === d.gitPath);
                if (revised) {
                    const { requestId, revision, messageRef } = approval;
                    revisions.push({ requestId, revision, messageRef, contentHash: revised.contentHash, copyPath: revised.copyPath, affectedTaskIds: approval.data.affectedTaskIds });
                }
            }
            const latest = revisions.at(-1);
            return { kind: d.kind, path: d.path, gitPath: d.gitPath, commit: d.commit, originalHash: d.contentHash, approvedHash: latest?.contentHash ?? d.contentHash,
                copyPath: latest?.copyPath ?? null, approvalRequestId: latest?.requestId ?? null, revisions };
        }) };
}
export function lineageRevisions(lineage) {
    return lineage.documents.filter((d) => d.revisions.length).map((d) => ({
        gitPath: d.gitPath, contentHash: d.approvedHash, copyPath: d.copyPath,
        retiredCopies: d.revisions.slice(0, -1).map(({ copyPath, contentHash }) => ({ copyPath, contentHash })),
    }));
}
function carriedRevisionIds(state, gitPath) {
    return new Set((state.commits ?? []).flatMap((c) => (c.documents ?? []).filter((d) => d.gitPath === gitPath).map((d) => d.approvalRequestId)));
}
export function pendingDocumentRevisions({ state, lineage, headHashes }) {
    const pending = [];
    for (const d of lineage.documents) {
        const latest = d.revisions.at(-1);
        if (!latest || headHashes?.[d.gitPath] === d.approvedHash)
            continue;
        const carried = carriedRevisionIds(state, d.gitPath);
        if (carried.has(latest.requestId))
            continue;
        const lastCarried = d.revisions.findLast((r) => carried.has(r.requestId));
        const affectedTaskIds = [...new Set(d.revisions.filter((r) => !lastCarried || r.revision > lastCarried.revision).flatMap((r) => r.affectedTaskIds))];
        pending.push({ kind: d.kind, gitPath: d.gitPath, contentHash: d.approvedHash, copyPath: d.copyPath, approvalRef: latest.messageRef, approvalRequestId: latest.requestId, affectedTaskIds });
    }
    return pending;
}
function recognizedCommit(state, approvals, commit, gitPath) {
    return (state.commits ?? []).some((c) => {
        if (c.commit !== commit || c.observationSource !== 'local-git' || !c.paths?.includes(gitPath))
            return false;
        if (!(state.tasks ?? []).some((t) => t.id === c.taskId && t.status === 'committed' && !t.invalidated))
            return false;
        if (!(state.intents ?? []).some((i) => i.operation === 'commit' && i.requestId === c.requestId && i.taskId === c.taskId && i.status === 'succeeded'))
            return false;
        const approval = (state.acceptances ?? []).find((a) => a.id === c.acceptanceId)?.approval;
        return approvals.some((record) => same(record, approval));
    });
}
export function approvedDocumentsCurrent({ state, documents, git }) {
    const lineage = documentLineage({ state, documents });
    const dirtyPaths = [git.stagedPaths, git.workingPaths, git.untrackedPaths];
    for (const d of lineage.documents) {
        const observed = git.documents?.find((o) => o.path === d.path && o.gitPath === d.gitPath);
        if (!observed || observed.observedHash !== d.originalHash)
            return { ok: false, reason: documentReason };
        const revised = d.revisions.length > 0;
        if (!revised && observed.currentHash === d.originalHash)
            continue;
        const { touchingCommits } = observed;
        const knownHistory = () => Array.isArray(touchingCommits) && touchingCommits.every(commit => recognizedCommit(state, lineage.approvals, commit, d.gitPath));
        if (revised && observed.headHash !== d.approvedHash && !carriedRevisionIds(state, d.gitPath).has(d.approvalRequestId)) {
            if (observed.currentHash !== d.approvedHash)
                return { ok: false, reason: 'Uncommitted approved document must match the approved revision exactly' };
            if ([git.stagedPaths, git.untrackedPaths].some(paths => !Array.isArray(paths) || paths.includes(d.gitPath))) {
                return { ok: false, reason: 'Approved document revision must stay unstaged until its task commit' };
            }
            if (!knownHistory())
                return { ok: false, reason: outsideReason };
            continue;
        }
        if (observed.currentHash !== observed.headHash || dirtyPaths.some(paths => !Array.isArray(paths) || paths.includes(d.gitPath))) {
            return { ok: false, reason: uncommittedReason };
        }
        if (!knownHistory() || !touchingCommits.length && (!revised || observed.headHash !== d.originalHash)) {
            return { ok: false, reason: outsideReason };
        }
        if (revised && observed.copyValid !== true)
            return { ok: false, reason: copyReason };
        if (observed.progressOnly !== true)
            return { ok: false, reason: beyondReason };
    }
    return { ok: true };
}
function observedOriginalDocuments(documents, git, kinds) {
    return hasExactPlanningKinds(documents, kinds) && !!git?.docsCommit &&
        setEqual(git.docsCommit.paths, documents.map((d) => d.gitPath)) && same(git.docsCommit.documents, documents) &&
        documents.every((d) => d.commit === git.docsCommit.commit) && hasExactPlanningKinds(git.documents, kinds) &&
        documents.every((d) => git.documents.some((o) => o.path === d.path && o.gitPath === d.gitPath && o.kind === d.kind && o.observedHash === d.contentHash));
}
export function evaluateDocumentRevisionApproval({ state, request, git, gitError, copies }) {
    const { data, messageRef } = request.evidence;
    const { documents, documentRevision, approvalVersion, documentVersion } = data;
    const kinds = expectedCooperativePlanningKinds(state);
    const lineage = hasExactPlanningKinds(documents, kinds) ? documentLineage({ state, documents }) : null;
    if (request.actor.role !== 'orchestrator' || !version(approvalVersion) || !version(documentVersion) ||
        lineage?.approvals.some((record) => record.messageRef === messageRef || record.data.approvalVersion >= approvalVersion || record.data.documentVersion >= documentVersion)) {
        return hold(state, 'approval', 'Document revision requires a new Orchestrator approval statement and higher versions');
    }
    if (gitError !== undefined)
        return hold(state, 'documents', gitError);
    if (!lineage?.approvals.length || documents.some((doc) => doc.approvalRef !== messageRef) || !observedOriginalDocuments(documents, git, kinds)) {
        return hold(state, 'documents', 'Document revision requires the original documents of a prior approval');
    }
    if (documentRevision.documents.some((revised) => !lineage.documents.some((doc) => doc.gitPath === revised.gitPath && doc.kind === revised.kind && doc.approvedHash !== revised.contentHash))) {
        return hold(state, 'documents', 'Document revision must change documents of the approved set');
    }
    if (documentRevision.documents.some((doc) => !copies.some((copy) => copy.gitPath === doc.gitPath && copy.ok === true)))
        return hold(state, 'documents', copyReason);
    const previousCopies = state.records.filter((record) => record.kind === 'approval').flatMap((record) => record.data.documentRevision?.documents ?? []);
    if (documentRevision.documents.some((doc) => previousCopies.some((previous) => previous.copyPath === doc.copyPath && previous.contentHash !== doc.contentHash))) {
        return hold(state, 'documents', 'Approved revision copies cannot be reused for different content');
    }
    const entry = { ...request.evidence, actor: request.actor, source: 'operator-attested', requestId: request.requestId,
        revision: state.revision + 1, scopeVersion: state.scopeVersion, targetVersion: state.targetVersion };
    const current = approvedDocumentsCurrent({ state: { ...state, records: [...state.records, entry] }, documents, git });
    return current.ok ? null : hold(state, 'documents', current.reason);
}
const openAssignment = (status) => ['prepared', 'unknown', 'mismatch'].includes(status);
export function evaluateAssignmentEnd({ state, request }) {
    const { data, messageRef } = request.evidence;
    const { intentId, taskId, agentId, approvalRef } = data;
    if (request.actor.role !== 'orchestrator')
        return hold(state, 'assignment', 'Orchestrator records assignment end');
    const intent = state.intents.find((i) => i.requestId === intentId && i.operation === 'assign-agent' && i.taskId === taskId && i.status === 'succeeded');
    if (!intent || !state.assignments.some((a) => a.intentId === intentId && a.taskId === taskId && a.agentId === agentId && a.status === 'active')) {
        return hold(state, 'assignment', 'Active succeeded assignment required');
    }
    const approval = Array.isArray(intent.documents) && documentLineage({ state, documents: intent.documents }).approvals.findLast((record) => record.messageRef === approvalRef && record.data.documentRevision && record.data.affectedTaskIds?.includes(taskId) && record.revision > intent.revision);
    if (!approval)
        return hold(state, 'assignment', 'Later approved document revision affecting this task required');
    const task = state.tasks.find((t) => t.id === taskId);
    if (!['held', 'pending'].includes(task?.status) || state.intents.some((i) => i.operation === 'commit' && i.taskId === taskId && ['prepared', 'unknown', 'mismatch'].includes(i.status))) {
        return hold(state, 'assignment', 'Held or pending task without an unresolved commit required');
    }
    const ended = { requestId: request.requestId, messageRef, approvalRef, approvalRequestId: approval.requestId, revision: state.revision + 1 };
    return { ...base(state), decision: 'allow', ruleIds: ['cooperative.assignment'], proposedTransition: { assignmentEnd: { intentId, agentId, ended } } };
}
export function evaluateAssignmentDiscard({ state, request }) {
    const { data, messageRef } = request.evidence;
    const { intentId, taskId, agentId, endedRef, approvalRef } = data;
    const rule = 'assignment-discard';
    if (request.actor.role !== 'orchestrator')
        return hold(state, rule, 'Orchestrator records assignment discard');
    const intent = state.intents.find((i) => i.requestId === intentId && i.operation === 'assign-agent' && i.taskId === taskId && openAssignment(i.status));
    if (!intent)
        return hold(state, rule, 'Unresolved assignment intent required');
    const agentIds = new Set();
    for (const result of state.results ?? []) {
        if (result.requestId === intentId && text(result.data?.agentId))
            agentIds.add(result.data.agentId);
    }
    if (agentIds.size && !agentIds.has(agentId))
        return hold(state, rule, 'Recorded agent ID required');
    if (state.intents.some((i) => i.operation === 'commit' && i.taskId === taskId && openAssignment(i.status))) {
        return hold(state, rule, 'Record the unresolved commit result before discarding the assignment');
    }
    if (agentId !== null)
        agentIds.add(agentId);
    const discarded = { requestId: request.requestId, messageRef, endedRef, approvalRef, revision: state.revision + 1 };
    return { ...base(state), decision: 'allow', ruleIds: ['cooperative.' + rule], proposedTransition: {
            assignmentDiscard: { intentId, taskId, agentIds: [...agentIds], discarded },
        } };
}
export function applyAssignmentDiscard({ state, transition }) {
    const { intentId, taskId, agentIds, discarded } = transition;
    const next = structuredClone(state);
    const intent = next.intents.find((i) => i.requestId === intentId);
    Object.assign(intent, { status: 'cancelled', discarded });
    for (const agentId of agentIds) {
        next.assignments.push({ intentId, taskId, agentId, status: 'discarded', source: 'operator-attested', identityVerified: false, discarded });
    }
    for (const entry of next.unresolved ?? []) {
        if (entry.resolvedBy)
            continue;
        const linkedResult = entry.kind === 'unmatched-result' && entry.requestId === intentId;
        const linkedObservation = ['stale-result', 'target-changed'].includes(entry.kind) &&
            (entry.intentId === intentId || (next.audit ?? []).some((a) => a.revision === entry.revision && a.intentId === intentId));
        if (linkedResult || linkedObservation)
            entry.resolvedBy = discarded.requestId;
    }
    return next;
}
/** Pure gate. observations are supplied by trusted local readers, never JSON input. */
export function prepareCooperativeAssignment({ policy, state, request, observations } = {}) {
    if (policy !== undefined && policy.workflowKind !== 'cooperative')
        return hold(state, 'contract', 'Explicit cooperative contract required');
    const args = request?.arguments;
    if (state?.mode !== 'plan' || request?.operation !== 'assign-agent' || !args)
        return hold(state, 'unsupported', 'Only explicit plan assignment is supported');
    const allowed = ['role', 'paths', 'operations', 'documents', 'approvalRef', 'approvalVersion', 'documentVersion', 'correlation'];
    if (Object.keys(args).some(k => !allowed.includes(k)) || args.role !== 'implementer' || !text(request.taskId) || !text(request.requestId) || !text(args.correlation) || !text(args.approvalRef) || !version(args.approvalVersion) || !version(args.documentVersion) || !Array.isArray(args.paths) || !args.paths.length || new Set(args.paths).size !== args.paths.length || args.paths.some((p) => !absolute(p) || !within(state.target.realpath, p)) || !Array.isArray(args.operations) || !args.operations.length || args.operations.some((o) => o !== 'edit'))
        return hold(state, 'assignment', 'Invalid assignment or unsupported historical agent import');
    if (!same(observations?.target, state.target) || !same(observations?.git?.target, state.target))
        return hold(state, 'target', 'Re-observe target and renew approval after drift');
    if (request.expectedRevision !== state.revision)
        return hold(state, 'revision', `Stale assignment request; resend with expectedRevision ${state.revision}`);
    if (state.records.some((r) => r.data?.priorExecution === true) || state.assignments.some((a) => a.source !== 'operator-attested'))
        return hold(state, 'history', 'Earlier execution remains unverified; a late commit cannot authorize it');
    const conflicts = [];
    for (const intent of state.intents) {
        if (intent.operation !== 'assign-agent')
            continue;
        const open = openAssignment(intent.status), succeeded = intent.status === 'succeeded';
        if (!open && !succeeded)
            continue;
        const ended = succeeded && state.assignments.some((a) => a.intentId === intent.requestId && a.status === 'ended');
        const completed = succeeded && completedTask(state, intent.taskId);
        let cause;
        if (intent.correlation === args.correlation)
            cause = 'correlation';
        else if (!ended && intent.taskId === request.taskId)
            cause = 'task';
        else if (!ended && !completed && intent.paths?.some((p) => args.paths.some((q) => within(p, q) || within(q, p))))
            cause = 'paths';
        if (!cause)
            continue;
        let nextActions;
        if (open)
            nextActions = ['record-result', 'assignment-discard'];
        else if (!completed && !ended)
            nextActions = ['commit-task', 'assignment-end'];
        else if (cause === 'task')
            nextActions = ['add-new-task'];
        else
            nextActions = ['use-new-correlation'];
        conflicts.push({ intentId: intent.requestId, taskId: intent.taskId, status: intent.status, cause, nextActions });
    }
    if (conflicts.length)
        return { ...hold(state, 'assignment-active', 'Resolve the conflicting assignments before preparing another'), conflicts };
    const task = state.tasks?.find((t) => t.id === request.taskId);
    if (task && (task.invalidated || task.status === 'held' || task.dependencies?.some((id) => { const predecessor = state.tasks.find((t) => t.id === id); return !predecessor || predecessor.invalidated || !['accepted', 'committed'].includes(predecessor.status); })))
        return hold(state, 'task-stale', 'Affected task or predecessor requires renewed readiness and approval');
    const scope = state.scopes?.findLast((s) => s.scopeVersion === state.scopeVersion && (!s.data.affectedTaskIds || s.data.affectedTaskIds.includes(request.taskId)));
    if (!task)
        return hold(state, 'assignment-scope', `Task ${request.taskId} is not registered; record acceptance-evidence with data.kind "task" before assign-agent prepare`);
    const outsideTask = args.paths.filter((p) => !task.paths?.some((base) => within(base, p)));
    const scopeReason = 'Assignment must stay inside approved task and recorded scope';
    if (!task.paths?.length || outsideTask.length)
        return hold(state, 'assignment-scope', `${scopeReason}; paths outside task ${task.id}: ${outsideTask.join(', ')}`);
    if (scope) {
        const outsideScope = args.paths.filter((p) => !scope.data.paths?.some((base) => within(base, p)));
        if (outsideScope.length)
            return hold(state, 'assignment-scope', `${scopeReason}; paths outside recorded scope version ${scope.scopeVersion}: ${outsideScope.join(', ')}`);
    }
    const documents = args.documents, git = observations.git, kinds = expectedCooperativePlanningKinds(state);
    if (!observedOriginalDocuments(documents, git, kinds))
        return hold(state, 'documents', documentReason);
    const current = approvedDocumentsCurrent({ state, documents, git });
    if (!current.ok)
        return hold(state, 'documents', current.reason);
    const approval = state.records.filter((r) => r.kind === 'approval' && (!r.data.affectedTaskIds || r.data.affectedTaskIds.includes(request.taskId))).at(-1);
    if (task.approvalRef !== args.approvalRef || task.approvalVersion !== args.approvalVersion || task.documentVersion !== args.documentVersion || task.scopeVersion !== state.scopeVersion || task.targetVersion !== state.targetVersion || !approval || approval.source !== 'operator-attested' || approval.messageRef !== args.approvalRef || approval.targetVersion !== state.targetVersion || approval.scopeVersion !== state.scopeVersion || approval.data.approvalVersion !== args.approvalVersion || approval.data.documentVersion !== args.documentVersion || !same(approval.data.documents, documents) || documents.some((d) => d.approvalRef !== args.approvalRef))
        return hold(state, 'approval', 'Current document and approval versions must match');
    const lineage = documentLineage({ state, documents });
    const headHashes = Object.fromEntries(git.documents.map((d) => [d.gitPath, d.headHash]));
    const pending = pendingDocumentRevisions({ state, lineage, headHashes });
    if (pending.some(d => d.affectedTaskIds.includes(task.id)) && pending.some(d => !task.paths.some((base) => within(base, lineage.documents.find((doc) => doc.gitPath === d.gitPath).path)))) {
        return hold(state, 'documents', 'Affected task must include every pending approved document revision in its paths');
    }
    const intent = { requestId: request.requestId, taskId: request.taskId, operation: request.operation, status: 'prepared', role: args.role, paths: [...args.paths], operations: [...args.operations], correlation: args.correlation, documents: structuredClone(documents), docsCommit: git.docsCommit.commit, approvalRef: args.approvalRef, approvalVersion: args.approvalVersion, documentVersion: args.documentVersion, target: structuredClone(state.target), targetVersion: state.targetVersion, scopeVersion: state.scopeVersion, revision: state.revision + 1, fingerprint: fingerprintRequest(request), source: 'operator-attested' };
    return { ...base(state), decision: 'allow', ruleIds: ['cooperative.assignment-prepared'], proposedTransition: { intent } };
}
/** A native response is an operator statement, not authenticated identity or compliance. */
export function recordCooperativeAssignmentResult({ state, intent, result, observations } = {}) {
    if (!intent || intent.operation !== 'assign-agent')
        return hold(state, 'intent', 'No matching assignment intent');
    if (!['prepared', 'unknown', 'mismatch'].includes(intent.status))
        return hold(state, 'assignment-terminal', 'Preserve the prior terminal native response');
    if (!result || !['succeeded', 'failed', 'unknown', 'mismatch'].includes(result.status) || !text(result.messageRef) || !result.data)
        return hold(state, 'assignment-result', 'Invalid native result statement');
    const { agentId } = result.data;
    const ended = result.status === 'succeeded' && state.assignments.some((a) => a.taskId === intent.taskId && a.agentId === agentId && a.status === 'ended');
    if (!ended && result.status === 'succeeded' && (state.assignments.some((a) => a.agentId === agentId && a.taskId !== intent.taskId) || state.intents?.some((i) => i.verificationActor?.id === agentId) || state.checks?.some((c) => c.verificationActor?.id === agentId)))
        return hold(state, 'assignment-freshness', 'Implementer actor statements cannot cross tasks');
    let status = result.status;
    if (ended || !same(intent.target, observations?.target) || result.data.correlation !== intent.correlation || result.data.taskId !== intent.taskId || status === 'succeeded' && !text(agentId))
        status = 'mismatch';
    const entry = { ...structuredClone(result), status, requestId: intent.requestId, source: 'operator-attested' };
    return { ...base(state), decision: ['succeeded', 'failed'].includes(status) ? 'allow' : 'hold', ruleIds: ['cooperative.assignment-' + status], proposedTransition: { result: entry } };
}
