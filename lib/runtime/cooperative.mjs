import { EXTERNAL_ACTIONS, reconcileCooperativeExternal, cooperativeSupport } from './external.mjs';
import { reconcileCooperativeCommit } from './acceptance.mjs';
import { applyVersionTransition, approval, evaluateCommittedImpact, evaluateCooperativeVerification, evaluateRevisionImpact, invalidateAffectedEvidence, readCooperativeChanges } from './verification.mjs';
import { readApprovedCopy, readAssignmentGitEvidence, readCooperativeCommitGitEvidence } from './git-evidence.mjs';
import { applyAssignmentDiscard, approvedDocumentsCurrent, completedTask, documentLineage, evaluateDocumentRevisionApproval, lineageRevisions, pendingDocumentRevisions, recordCooperativeAssignmentResult, taskDocumentPaths } from './assignment.mjs';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { legacyCooperativeRoleDenial, validateCooperativeCommand, validateCooperativeState } from './cooperative-schema.mjs';
import { observeCooperativeTarget, validateObservedTarget, validateWorkflowId, workflowStatePath, inspectPath, absolute, within } from './scope.mjs';
import { fingerprintRequest, saveDurableState, applyCooperativeCommitTransition, applyCooperativeTargetTransition } from './store.mjs';
import { commandResult, cooperativeVersions } from './bootstrap.mjs';
import { evaluateCooperative, reconcileCooperativeResult } from './evaluate.mjs';
import { evaluateTargetPreparation, readTargetPreparationEvidence } from './target-preparation.mjs';
import { expectedCooperativePlanningKinds, hasExactPlanningKinds, preparedTargetIntent } from './schema.mjs';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameCheckout = (a, b) => ['realpath', 'gitCommonDir', 'gitDir'].every(k => a[k] === b[k]);
/** Only trusted code may inject observation/storage. CLI JSON cannot set either. */
export async function runCooperativeCommand({ cwd, workflowId, command, input, observe = observeCooperativeTarget, storage = {}, readGit = readAssignmentGitEvidence, readChanges = readCooperativeChanges, readCommitGit = readCooperativeCommitGitEvidence, readCopy = readApprovedCopy }) {
    validateWorkflowId(workflowId);
    validateCooperativeCommand({ command, input });
    const denial = legacyCooperativeRoleDenial(input);
    if (denial)
        return commandResult({ workflowId, input, ...denial });
    if (command === 'init')
        throw Error('Use initializeCooperativeWorkflow for init');
    const target = await validateObservedTarget(cwd, await observe(cwd)), statePath = await workflowStatePath(target, workflowId);
    const read = async () => { await inspectPath(statePath); const state = validateCooperativeState(JSON.parse(await fs.readFile(statePath, 'utf8')), { preserveStoredOperations: command !== 'status' }); if (state.workflowId !== workflowId)
        throw Error('Workflow identity mismatch'); return state; };
    const result = (state, decision, extra = {}) => commandResult({ workflowId, state, input, ...decision, ...extra });
    const removedDecision = (state) => { const decision = evaluateCooperative({ state, request: { command, input } }); return decision.ruleIds[0] === 'cooperative.plan-amend-removed' ? decision : null; };
    if (command === 'status') {
        const state = await read();
        const removed = removedDecision(state), currentCheckout = sameCheckout(state.target, target);
        if (!currentCheckout)
            return removed ? result(state, removed, { persisted: true, state }) : result(undefined, { decision: 'hold', ruleIds: ['cooperative.target'] });
        let pendingRevisions;
        const isRevision = (record) => record.kind === 'approval' && record.data.documentRevision !== undefined;
        if (state.records.some(isRevision)) {
            pendingRevisions = [];
            const latest = state.records.findLast((record) => record.targetVersion === state.targetVersion && isRevision(record));
            if (latest) {
                const documents = latest.data.documents, lineage = documentLineage({ state, documents });
                let headHashes;
                try {
                    const git = await readGit({ target, documents, revisions: lineageRevisions(lineage) });
                    headHashes = Object.fromEntries(git.documents.map((doc) => [doc.gitPath, doc.headHash]));
                }
                catch { } // Without observed HEAD hashes, only recorded carriers establish completion.
                pendingRevisions = pendingDocumentRevisions({ state, lineage, headHashes });
            }
        }
        const revisionStatus = pendingRevisions === undefined ? {} : { pendingRevisions };
        if (removed)
            return { ...result(state, removed, { persisted: true, state }), ...revisionStatus };
        const changes = state.tasks.length ? await readChanges({ state }) : undefined;
        const evaluation = evaluateCooperative({ state, request: { command, input }, evidence: { target, versions: await cooperativeVersions(), changes } });
        const intents = state.intents.filter((i) => ['prepared', 'unknown', 'mismatch'].includes(i.status) && !(['check', 'review'].includes(i.operation) && i.stale));
        const stages = state.plannerLedger?.stages.filter((s) => s.pending);
        const entries = state.unresolved.filter((entry) => !entry.resolvedBy).length;
        let decision = evaluation;
        if (evaluation.decision === 'allow' && (intents.length || stages?.length || entries || pendingRevisions?.length)) {
            const reasons = [];
            if (intents.length)
                reasons.push(intents.map((i) => `${i.requestId} (${i.operation}, ${i.status})`).join(', '));
            if (stages?.length)
                reasons.push(`pending planner stages: ${stages.map((s) => s.id).join(', ')}`);
            if (entries)
                reasons.push(`unresolved entries: ${entries}`);
            if (pendingRevisions?.length)
                reasons.push(`pending revisions: ${pendingRevisions.length}`);
            decision = { decision: 'hold', ruleIds: ['cooperative.unresolved'], reason: `Unresolved: ${reasons.join('; ')}` };
        }
        return { ...result(state, decision, { persisted: true }), state, support: cooperativeSupport(), ...(changes ? { changeFingerprints: changes } : {}), ...revisionStatus };
    }
    let lock, plannerLock;
    try {
        lock = await fs.open(statePath + '.lock', 'wx', 0o600);
        let state = await read();
        const previousOperations = { approvals: [...state.approvals], assignments: [...state.assignments], audit: [...state.audit] };
        const removed = removedDecision(state);
        if (removed)
            return result(state, removed);
        const plannerWork = command === 'prepare' && input.operation === 'planner-call' || command === 'record' && input.evidence.kind.startsWith('planner-');
        if (plannerWork)
            plannerLock = await fs.open(path.join(target.gitCommonDir, 'arc', 'planner.lock'), 'wx', 0o600);
        if (!sameCheckout(state.target, target))
            return result(state, { decision: 'hold', ruleIds: ['cooperative.target'] });
        const requestFingerprint = fingerprintRequest({ command, input });
        const prior = state.requests.find((r) => r.requestId === input.requestId);
        if (prior) {
            if (prior.requestFingerprint !== requestFingerprint)
                throw Error('Request fingerprint conflict');
            return result(state, { decision: 'hold', ruleIds: ['cooperative.replay'] }, { replayed: true });
        }
        const isVersionTransition = command === 'record' && input.evidence.kind === 'version-transition';
        if (!isVersionTransition && !['reconcile', 'result'].includes(command) && input.expectedRevision !== state.revision)
            return result(state, { decision: 'hold', ruleIds: [['prepare', 'result'].includes(command) ? 'cooperative.unsupported' : 'cooperative.revision'], reason: `Stale request; resend with expectedRevision ${state.revision}` });
        const currentTarget = await validateObservedTarget(cwd, await observe(cwd));
        if (!sameCheckout(state.target, currentTarget))
            return result(state, { decision: 'hold', ruleIds: ['cooperative.target'] });
        const versions = await cooperativeVersions();
        const readPlanningGit = (documents) => {
            const revisions = Array.isArray(documents) ? lineageRevisions(documentLineage({ state, documents })) : [];
            return readGit({ target: currentTarget, documents, ...(revisions.length ? { revisions } : {}) });
        };
        let git, gitError;
        if (command === 'prepare' && input.operation === 'assign-agent' && input.arguments && same(currentTarget, state.target)) {
            try {
                git = await readPlanningGit(input.arguments?.documents ?? []);
            }
            catch (error) {
                gitError = error.message;
            }
        }
        const commitIntent = ['result', 'reconcile'].includes(command) ? state.intents.find((i) => i.requestId === input.intentId && i.operation === 'commit') : undefined;
        if (command === 'prepare' && ['accept', 'commit'].includes(input.operation) || commitIntent) {
            const documents = approval(state, commitIntent?.taskId ?? input.taskId)?.data.documents;
            const lineage = Array.isArray(documents) ? documentLineage({ state, documents }) : null;
            const observedDocuments = lineage
                ? lineage.documents.map(({ gitPath, commit, approvedHash, copyPath, originalHash, revisions }) => ({
                    gitPath, commit, approvedHash, copyPath, originalHash,
                    retiredCopies: revisions.slice(0, -1).map(({ copyPath, contentHash }) => ({ copyPath, contentHash })),
                })) : null;
            try {
                git = await readCommitGit({ target: currentTarget, ...(observedDocuments ? { documents: observedDocuments } : {}), ...(commitIntent && input.result?.data?.commit ? { commit: input.result.data.commit } : {}) });
            }
            catch (error) {
                gitError = error.message;
            }
        }
        const changes = state.tasks.length ? await readChanges({ state }) : undefined;
        const plannerArtifacts = plannerWork ? await readPlannerArtifacts(state, command === 'record' && input.evidence.kind === 'planner-evidence' ? input.evidence : undefined) : undefined;
        const plannerHistory = command === 'record' && input.evidence.kind === 'planner-stage' ? await readPlannerHistory(state, statePath, input.evidence.data.document?.path) : {};
        let reviewedSpec;
        if (command === 'record' && input.evidence.kind === 'planner-stage' && input.evidence.data.document?.kind === 'plan') {
            const intent = preparedTargetIntent(state), spec = intent?.documents.find((d) => d.kind === 'spec');
            if (spec) {
                let observed;
                try {
                    observed = await readTargetPreparationEvidence({ state, targetIntent: intent, destination: { realpath: state.target.realpath, path: spec.path }, observe, readChanges });
                }
                catch { }
                reviewedSpec = { path: spec.path, hash: observed?.destination?.document?.hash };
            }
        }
        let destinationReview = false;
        let decision = evaluateCooperative({ state, request: { command, input }, evidence: { target: currentTarget, versions, git, changes, requestFingerprint, plannerArtifacts, ...plannerHistory, reviewedSpec } });
        if (isVersionTransition && input.expectedRevision !== state.revision)
            return result(state, decision);
        if (command === 'record' && input.evidence.kind === 'planner-review') {
            const data = input.evidence.data, stage = state.plannerLedger?.stages.find((s) => s.id === data.stageId), intent = state.targetIntents?.find((i) => i.id === stage?.targetIntentId), transition = state.targetTransitions?.find((t) => t.intentId === intent?.id && t.targetVersion === state.targetVersion), document = intent?.documents.find((d) => d.kind === stage?.document.kind);
            if (transition && document) {
                let observed;
                try {
                    observed = await readTargetPreparationEvidence({ state, targetIntent: intent, destination: { realpath: state.target.realpath, path: document.path }, observe, readChanges });
                }
                catch { }
                const valid = input.actor.role === 'orchestrator' && stage.scopeVersion === state.scopeVersion && same(versions, state.versions) && same(currentTarget, state.target) && !stage.pending && stage.result?.status === 'succeeded' && stage.result.ref === data.resultRef && stage.result.chatDraft?.complete === true && data.full === true && data.complete === true && observed?.destination?.document?.hash === data.hash && Array.isArray(data.criteria) && data.criteria.length === stage.criteria.length && new Set(data.criteria.map((c) => c.id)).size === stage.criteria.length && data.criteria.every((c) => stage.criteria.some((s) => s.id === c.id) && c.status === 'resolved' && typeof c.judgmentRef === 'string' && c.judgmentRef);
                destinationReview = !!valid;
                decision = valid ? { decision: 'allow', ruleIds: ['cooperative.target-preparation'] } : { decision: 'hold', ruleIds: ['cooperative.target-preparation'], reason: 'Current destination bytes and complete source-bound review required' };
            }
        }
        if (command === 'record' && ['document', 'approval'].includes(input.evidence.kind)) {
            const { kind, data } = input.evidence;
            const documents = kind === 'approval' && Array.isArray(data.documents) ? data.documents : [data];
            if (state.targetIntents?.some((intent) => !state.targetTransitions?.some((t) => t.intentId === intent.id) && intent.documents.some((doc) => documents.some((d) => d?.kind === doc.kind && [doc.path, path.join(intent.sourceTarget.realpath, doc.path)].includes(d.path)))))
                decision = { decision: 'hold', ruleIds: ['cooperative.target-preparation'], reason: 'Prepared target transition required before document records' };
        }
        if (command === 'record' && input.evidence.kind === 'approval') {
            const data = input.evidence.data, intent = state.targetIntents?.find((i) => state.targetTransitions?.some((t) => t.intentId === i.id && t.targetVersion === state.targetVersion) && i.documents.some((d) => d.kind === data.kind));
            if (intent) {
                const document = intent.documents.find((d) => d.kind === data.kind), firstStage = state.plannerLedger?.stages.find((s) => s.id === intent.firstStageId);
                const stage = firstStage?.document.kind === data.kind ? firstStage : state.plannerLedger?.stages.find((s) => s.document.kind === data.kind && s.document.path === path.join(state.target.realpath, document.path) && s.targetVersion === state.targetVersion);
                const review = state.records.findLast((r) => r.kind === 'planner-review' && r.scopeVersion === state.scopeVersion && r.targetVersion === state.targetVersion && r.data?.stageId === stage?.id && r.data?.resultRef === stage?.result?.ref && r.data?.full === true && r.data?.complete === true && r.data?.hash === data.contentHash);
                let observed;
                try {
                    observed = await readTargetPreparationEvidence({ state, targetIntent: intent, destination: { realpath: state.target.realpath, path: document.path }, observe, readChanges });
                }
                catch { }
                if ((data.kind !== 'design' && (stage?.scopeVersion !== state.scopeVersion || !review)) || ![document.path, path.join(state.target.realpath, document.path)].includes(data.path) || observed?.destination?.document?.hash !== data.contentHash || !same(currentTarget, state.target) || !same(versions, state.versions) || input.actor.role !== 'orchestrator')
                    decision = { decision: 'hold', ruleIds: ['cooperative.target-preparation'], reason: 'Current reviewed destination bytes required for approval' };
            }
        }
        if (command === 'record' && input.evidence.kind === 'approval' && Array.isArray(input.evidence.data.documents) && decision.decision === 'allow') {
            const intent = preparedTargetIntent(state), documents = input.evidence.data.documents;
            if (intent) {
                let valid = input.evidence.data.documentRevision === undefined && input.actor.role === 'orchestrator' && same(currentTarget, state.target) && same(versions, state.versions) && hasExactPlanningKinds(documents, expectedCooperativePlanningKinds(state));
                for (const doc of intent.documents) {
                    if (!valid)
                        break;
                    const absolutePath = path.join(state.target.realpath, doc.path);
                    const entry = documents.find((d) => d.kind === doc.kind && [doc.path, absolutePath].includes(d.path));
                    const firstStage = state.plannerLedger?.stages.find((s) => s.id === intent.firstStageId);
                    const stage = firstStage?.document.kind === doc.kind ? firstStage : state.plannerLedger?.stages.find((s) => s.document.kind === doc.kind && s.document.path === absolutePath && s.targetVersion === state.targetVersion);
                    const review = entry && state.records.findLast((r) => r.kind === 'planner-review' && r.source === 'operator-attested' && r.scopeVersion === state.scopeVersion && r.targetVersion === state.targetVersion && r.data?.stageId === stage?.id && r.data?.resultRef === stage?.result?.ref && r.data?.full === true && r.data?.complete === true && r.data?.hash === entry.contentHash);
                    if (!entry || (doc.kind !== 'design' && (!review || stage?.scopeVersion !== state.scopeVersion))) {
                        valid = false;
                        break;
                    }
                    let observed;
                    try {
                        observed = await readTargetPreparationEvidence({ state, targetIntent: intent, destination: { realpath: state.target.realpath, path: doc.path }, observe, readChanges });
                    }
                    catch { }
                    valid = same(observed?.destination?.target, state.target) && observed.destination.document?.hash === entry.contentHash;
                }
                if (!valid)
                    decision = { decision: 'hold', ruleIds: ['cooperative.target-preparation'], reason: 'Current reviewed bytes required for every approved document' };
            }
        }
        if (command === 'record' && ['scope', 'document', 'approval'].includes(input.evidence.kind) && decision.decision === 'allow' && state.tasks.length) {
            decision = evaluateCommittedImpact({ state, affectedTaskIds: input.evidence.data.affectedTaskIds }) ?? decision;
        }
        if (command === 'record' && input.evidence.kind === 'approval' && input.evidence.data.documentRevision !== undefined && decision.decision === 'allow') {
            const { data } = input.evidence, { documents, documentRevision } = data;
            decision = evaluateRevisionImpact({ state, data }) ?? decision;
            if (decision.decision === 'allow') {
                let revisionGit, revisionGitError;
                try {
                    const next = { ...state, records: [...state.records, { ...input.evidence, requestId: input.requestId, revision: state.revision + 1, targetVersion: state.targetVersion }] };
                    const revisions = hasExactPlanningKinds(documents, expectedCooperativePlanningKinds(state)) ? lineageRevisions(documentLineage({ state: next, documents })) : [];
                    revisionGit = await readGit({ target: currentTarget, documents, revisions });
                }
                catch (error) {
                    revisionGitError = error.message;
                }
                const copies = revisionGitError === undefined ? await Promise.all(documentRevision.documents.map(async ({ gitPath, copyPath, contentHash }) => {
                    const { ok } = await readCopy({ gitCommonDir: currentTarget.gitCommonDir, copyPath, contentHash });
                    return { gitPath, ok };
                })) : [];
                decision = evaluateDocumentRevisionApproval({ state, request: input, git: revisionGit, gitError: revisionGitError, copies }) ?? decision;
            }
        }
        if (command === 'record' && input.evidence.kind === 'target-preparation') {
            let observed;
            try {
                const intent = state.targetIntents?.find((i) => i.id === input.evidence.data.intentId);
                observed = await readTargetPreparationEvidence({ state, targetIntent: intent, destination: input.evidence.data.destination, observe, readChanges });
            }
            catch { }
            decision = input.actor.role === 'orchestrator' && same(versions, state.versions) ? evaluateTargetPreparation({ state, request: input.evidence.data, evidence: { ...observed, versions } }) : { decision: 'hold', ruleIds: ['cooperative.target-preparation'] };
        }
        if (gitError)
            decision = { decision: 'hold', ruleIds: [input.operation === 'assign-agent' ? 'cooperative.documents' : 'cooperative.git-evidence'], reason: gitError };
        if (command === 'prepare' && decision.decision === 'allow') {
            if (decision.proposedTransition?.plannerLedger)
                state.plannerLedger = decision.proposedTransition.plannerLedger;
            if (decision.proposedTransition?.intent)
                state.intents.push(decision.proposedTransition.intent);
            if (decision.proposedTransition?.acceptance) {
                state.acceptances.push(decision.proposedTransition.acceptance);
                state.tasks.find((t) => t.id === input.taskId).status = 'accepted';
            }
        }
        if (['reconcile', 'result'].includes(command) && input.result) {
            if (input.expectedRevision !== state.revision)
                state.unresolved.push({ kind: 'stale-result', requestId: input.requestId, intentId: input.intentId, expectedRevision: input.expectedRevision, revision: state.revision + 1 });
            let intent = state.intents.find((i) => i.requestId === input.intentId);
            decision = EXTERNAL_ACTIONS.includes(intent?.operation) ? reconcileCooperativeExternal({ state, intent, result: input.result, observations: { target: currentTarget } }) : intent?.operation === 'commit' ? reconcileCooperativeCommit({ state, intent, result: input.result, gitEvidence: git }) : ['check', 'review'].includes(intent?.operation) ? evaluateCooperativeVerification({ state, request: { ...input, operation: 'verification-result' }, evidence: { changes } }) : intent?.operation === 'assign-agent' ? recordCooperativeAssignmentResult({ state, intent, result: input.result, observations: { target: currentTarget } }) : reconcileCooperativeResult({ state, intent, result: input.result, observations: { target: currentTarget } });
            if (['assign-agent', 'check', 'review', 'commit', ...EXTERNAL_ACTIONS].includes(intent?.operation) && !same(versions, state.versions))
                decision = { ...decision, decision: 'hold', ruleIds: ['cooperative.versions'] };
            if (input.expectedRevision !== state.revision)
                decision = { ...decision, decision: 'hold', ruleIds: ['cooperative.revision'] };
            if ((intent?.operation === 'commit' || EXTERNAL_ACTIONS.includes(intent?.operation)) && input.actor.role !== 'orchestrator')
                decision = { ...decision, decision: 'hold', ruleIds: ['cooperative.acceptance-actor'] };
            if (['check', 'review'].includes(intent?.operation) && !same(currentTarget, state.target))
                decision = { ...decision, decision: 'hold', ruleIds: ['cooperative.target'] };
            if (intent?.operation === 'commit') {
                const verified = decision.proposedTransition;
                // Failed reconciliation records what actually happened without changing target.
                const observation = { intentId: input.intentId, revision: state.revision + 1, observation: verified?.observation ?? git ?? null, source: 'local-git', ...(gitError ? { error: gitError } : {}) };
                if (decision.decision === 'allow') {
                    state = applyCooperativeCommitTransition({ state, decision });
                    intent = state.intents.find((i) => i.requestId === input.intentId);
                    const committedChanges = await readChanges({ state }), commit = state.commits.at(-1);
                    commit.postCommitFingerprint = committedChanges.tasks[intent.taskId];
                    if (committedChanges.taskSnapshots) {
                        commit.snapshot = structuredClone(committedChanges.taskSnapshots[intent.taskId]);
                        const changedPaths = commit.paths.map((p) => state.target.realpath + '/' + p);
                        for (const prior of state.commits.slice(0, -1)) {
                            const snapshot = prior.snapshotConnections?.at(-1)?.snapshot ?? prior.snapshot, current = committedChanges.taskSnapshots[prior.taskId];
                            if (!snapshot || !current || !changedPaths.some((p) => snapshot.paths.some((base) => within(base, p))))
                                continue;
                            const projected = structuredClone(snapshot);
                            for (const key of ['index', 'rows'])
                                projected[key] = [...snapshot[key].filter((row) => !changedPaths.includes(row.path)), ...current[key].filter((row) => changedPaths.includes(row.path))].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
                            prior.snapshotConnections ??= [];
                            prior.snapshotConnections.push({ commit: commit.commit, requestId: input.requestId, snapshot: projected, fingerprint: fingerprintRequest(projected) });
                            prior.postCommitFingerprint = fingerprintRequest(projected);
                        }
                    }
                    for (const entry of state.unresolved)
                        if (entry.kind === 'target-changed' && entry.intentId === input.intentId)
                            entry.resolvedBy = input.requestId;
                }
                state.commitObservations ??= [];
                state.commitObservations.push(observation);
                if (decision.decision !== 'allow' && verified?.result?.status === 'succeeded')
                    verified.result.status = 'mismatch';
            }
            const verification = decision.proposedTransition;
            if (verification?.check) {
                if (decision.decision !== 'allow' && verification.check.status === 'passed') {
                    verification.check.status = 'unverified';
                    verification.check.stale = true;
                    verification.findings = [];
                    verification.result.status = 'mismatch';
                }
                state.checks.push(verification.check);
                for (const finding of verification.findings) {
                    const index = state.findings.findIndex((f) => f.id === finding.id);
                    if (index < 0)
                        state.findings.push(finding);
                    else
                        state.findings[index] = finding;
                }
            }
            if (intent?.operation === 'assign-agent' && decision.decision !== 'allow' && decision.proposedTransition?.result && ['succeeded', 'failed'].includes(decision.proposedTransition.result.status))
                decision.proposedTransition.result.status = 'mismatch';
            if (EXTERNAL_ACTIONS.includes(intent?.operation) && decision.decision !== 'allow' && decision.proposedTransition?.result && (decision.proposedTransition.result.status === 'succeeded' || decision.ruleIds[0] !== 'cooperative.external'))
                decision.proposedTransition.result.status = 'mismatch';
            if (decision.decision === 'allow' && input.expectedRevision === state.revision && ['succeeded', 'failed', 'cancelled'].includes(decision.proposedTransition?.result?.status))
                for (const entry of state.unresolved)
                    if (entry.kind === 'stale-result' && entry.intentId === input.intentId && !entry.resolvedBy) {
                        entry.resolvedBy = input.requestId;
                        entry.resolutionEvidence = { intentId: input.intentId, resultRef: input.result.messageRef, revision: state.revision };
                    }
            const actualResult = decision.proposedTransition?.result ?? input.result;
            // Preserve actual statements even when runtime/HEAD changed, without rebinding target.
            if (!same(currentTarget, state.target)) {
                state.targetHistory.push({ target: currentTarget, revision: state.revision + 1, source: 'local-observation' });
                state.unresolved.push({ kind: 'target-changed', ...(intent?.operation === 'commit' ? { intentId: input.intentId } : {}), revision: state.revision + 1 });
            }
            if (!same(versions, state.versions))
                state.unresolved.push({ kind: 'versions-changed', revision: state.revision + 1 });
            state.results.push({ ...actualResult, requestId: input.intentId, recordRequestId: input.requestId, actor: input.actor, source: 'operator-attested' });
            if (intent && (['assign-agent', 'check', 'review', 'commit', ...EXTERNAL_ACTIONS].includes(intent.operation) ? decision.proposedTransition?.result && ['prepared', 'unknown', 'mismatch'].includes(intent.status) : true)) {
                intent.status = actualResult.status;
                if (decision.decision === 'allow' && actualResult.status === 'succeeded' && intent.operation === 'assign-agent')
                    state.assignments.push({ intentId: intent.requestId, taskId: intent.taskId, agentId: actualResult.data.agentId, status: 'active', source: 'operator-attested', identityVerified: false });
            }
            else
                state.unresolved.push({ kind: 'unmatched-result', requestId: input.intentId, revision: state.revision + 1 });
        }
        else if (command === 'record' && input.evidence.kind.startsWith('planner-')) {
            if (destinationReview || decision.proposedTransition?.plannerLedger && (decision.decision === 'allow' || decision.proposedTransition.recordUncertainty)) {
                if (!destinationReview)
                    state.plannerLedger = decision.proposedTransition.plannerLedger;
                state.records.push({ ...input.evidence, actor: input.actor, source: 'operator-attested', requestId: input.requestId, revision: state.revision + 1, scopeVersion: state.scopeVersion, targetVersion: state.targetVersion });
                if (input.evidence.kind === 'planner-result') {
                    const intent = state.intents.find((i) => i.operation === 'planner-call' && i.requestId === input.evidence.data.callRequestId);
                    if (intent)
                        intent.status = input.evidence.data.status;
                }
            }
        }
        else if (command === 'record' && decision.decision === 'allow') {
            if (input.evidence.kind === 'target-preparation' && input.evidence.data.type === 'transition')
                state = applyCooperativeTargetTransition({ state, decision, messageRef: input.evidence.messageRef });
            if (input.evidence.kind === 'target-preparation' && decision.proposedTransition?.intent) {
                state.targetIntents ??= [];
                state.targetIntents.push(decision.proposedTransition.intent);
            }
            if (input.evidence.kind === 'target-preparation' && decision.proposedTransition?.checkpoint) {
                state.targetCheckpoints ??= [];
                state.targetCheckpoints.push({ ...decision.proposedTransition.checkpoint, messageRef: input.evidence.messageRef, source: 'operator-attested' });
            }
            if (input.evidence.kind === 'target-preparation' && decision.proposedTransition?.destination) {
                state.targetDocuments ??= [];
                state.targetDocuments.push({ ...decision.proposedTransition.destination, messageRef: input.evidence.messageRef });
            }
            const entry = { ...input.evidence, actor: input.actor, source: 'operator-attested', requestId: input.requestId, revision: state.revision + 1, scopeVersion: state.scopeVersion, targetVersion: state.targetVersion };
            if (entry.kind === 'scope') {
                if (!Array.isArray(entry.data.paths) || entry.data.paths.some((p) => !absolute(p) || !within(state.target.realpath, p)))
                    throw Error('Scope paths must stay inside workspace');
                state = invalidateAffectedEvidence({ state, changedVersions: { scopeVersion: state.scopeVersion + 1 }, affectedTaskIds: entry.data.affectedTaskIds });
                entry.scopeVersion = state.scopeVersion;
                state.scopes.push(entry);
                state.unresolved.push({ kind: 'scope-changed', revision: state.revision + 1, scopeVersion: state.scopeVersion, affectedTaskIds: state.tasks.filter((t) => t.invalidatedBy?.scopeVersion === state.scopeVersion).map((t) => t.id) });
            }
            if (['document', 'approval'].includes(entry.kind) && state.tasks.length)
                state = invalidateAffectedEvidence({ state, changedVersions: { [entry.kind + 'Version']: entry.revision }, affectedTaskIds: entry.data.affectedTaskIds });
            if (decision.proposedTransition?.task) {
                const task = decision.proposedTransition.task, index = state.tasks.findIndex((t) => t.id === task.id);
                if (index >= 0) {
                    state = invalidateAffectedEvidence({ state, changedVersions: { taskVersion: entry.revision }, affectedTaskIds: [task.id], renewableBy: approval(state, task.id)?.requestId });
                    state.tasks[index] = task;
                }
                else
                    state.tasks.push(task);
            }
            if (decision.proposedTransition?.finding) {
                const finding = decision.proposedTransition.finding, index = state.findings.findIndex((f) => f.id === finding.id);
                if (index < 0)
                    state.findings.push(finding);
                else
                    state.findings[index] = finding;
            }
            if (decision.proposedTransition?.assignmentEnd) {
                const { intentId, agentId, ended } = decision.proposedTransition.assignmentEnd;
                const assignment = state.assignments.find((a) => a.intentId === intentId && a.agentId === agentId && a.status === 'active');
                Object.assign(assignment, { status: 'ended', ended });
            }
            if (decision.proposedTransition?.assignmentDiscard)
                state = applyAssignmentDiscard({ state, transition: decision.proposedTransition.assignmentDiscard });
            if (decision.proposedTransition?.versionTransition)
                state = applyVersionTransition({ state, transition: decision.proposedTransition.versionTransition });
            state.records.push(entry);
            if (decision.proposedTransition?.task)
                for (const marker of state.unresolved.filter((u) => u.kind === 'scope-changed' && !u.resolvedBy && u.scopeVersion <= state.scopeVersion)) {
                    const ids = (marker.affectedTaskIds?.length ? marker.affectedTaskIds : state.tasks.map((t) => t.id)).filter((id) => !completedTask(state, id)), proof = [];
                    let ready = ids.length > 0;
                    for (const id of ids) {
                        const task = state.tasks.find((t) => t.id === id), approval = state.records.findLast((r) => r.kind === 'approval' && (!r.data.affectedTaskIds || r.data.affectedTaskIds.includes(id)));
                        if (!task || task.invalidated || task.scopeVersion !== state.scopeVersion || !approval || approval.revision <= marker.revision || approval.scopeVersion !== state.scopeVersion || approval.targetVersion !== state.targetVersion || task.approvalRef !== approval.messageRef || task.approvalVersion !== approval.data.approvalVersion || task.documentVersion !== approval.data.documentVersion) {
                            ready = false;
                            break;
                        }
                        const documents = approval.data.documents;
                        if (!hasExactPlanningKinds(documents, expectedCooperativePlanningKinds(state))) {
                            ready = false;
                            break;
                        }
                        try {
                            const observed = await readPlanningGit(documents);
                            if (!same(observed.target, currentTarget) || !observed.docsCommit || !same(observed.docsCommit.documents, documents) || documents.some((d) => d.commit !== observed.docsCommit.commit || d.approvalRef !== approval.messageRef || !observed.documents?.some((o) => o.path === d.path && o.gitPath === d.gitPath && o.observedHash === d.contentHash)) || !approvedDocumentsCurrent({ state, documents, git: observed }).ok) {
                                ready = false;
                                break;
                            }
                        }
                        catch {
                            ready = false;
                            break;
                        }
                        const scope = state.scopes.find((s) => s.scopeVersion === state.scopeVersion), documentPaths = new Set(taskDocumentPaths(state, id));
                        if (!scope || task.paths.some((p) => !documentPaths.has(p) && !scope.data.paths.some((base) => within(base, p)))) {
                            ready = false;
                            break;
                        }
                        proof.push({ taskId: id, taskRef: task.messageRef, approvalRef: approval.messageRef, documents: structuredClone(documents) });
                    }
                    if (ready) {
                        marker.resolvedBy = input.requestId;
                        marker.resolutionEvidence = { taskIds: ids, contracts: proof, scopeVersion: state.scopeVersion };
                    }
                }
        }
        // A held request is durable audit, never an executable intent.
        state.revision++;
        const output = result(state, decision, { persisted: true });
        state.requests.push({ requestId: input.requestId, requestFingerprint, request: structuredClone({ command, input }), decision: output });
        state.audit.push({ command, requestId: input.requestId, revision: state.revision, decision: output.decision, ruleIds: output.ruleIds, source: 'operator-attested', actor: input.actor, ...(input.intentId ? { intentId: input.intentId, resolution: state.results.at(-1)?.status } : {}), ...(input.operation ? { operation: input.operation } : {}) });
        validateCooperativeState(state, { allowLegacyOperations: false, legacyOperationsFrom: previousOperations });
        await inspectPath(statePath);
        await saveDurableState({ statePath, state, storage });
        return output;
    }
    finally {
        if (plannerLock) {
            await plannerLock.close();
            await fs.unlink(path.join(target.gitCommonDir, 'arc', 'planner.lock'));
        }
        if (lock) {
            await lock.close();
            await fs.unlink(statePath + '.lock');
        }
    }
}
async function readPlannerArtifacts(state, newRecord) {
    const entries = (state.plannerLedger?.stages ?? []).flatMap((s) => (s.artifacts ?? []).map((a) => ({ ...a, stageId: s.id })));
    if (newRecord)
        entries.push({ ...newRecord.data, ref: newRecord.messageRef });
    return Promise.all(entries.map(async (artifact) => {
        try {
            if (!absolute(artifact.path) || !within(state.target.realpath, artifact.path))
                throw Error('Artifact path escapes workspace');
            await inspectPath(artifact.path);
            const handle = await fs.open(artifact.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            let bytes;
            try {
                const before = await handle.stat();
                if (!before.isFile())
                    throw Error('Artifact must be a regular file');
                bytes = await handle.readFile();
                const after = await handle.stat(), named = await fs.lstat(artifact.path);
                if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || after.dev !== named.dev || after.ino !== named.ino)
                    throw Error('Artifact changed while reading');
            }
            finally {
                await handle.close();
            }
            await inspectPath(artifact.path);
            if (!within(state.target.realpath, await fs.realpath(artifact.path)))
                throw Error('Artifact realpath escapes workspace');
            const hash = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
            if (artifact.hash && artifact.hash !== hash || artifact.contentHash && artifact.contentHash !== hash)
                throw Error('Artifact hash mismatch');
            return { ...artifact, hash, verification: { status: 'verified', source: 'local-bytes' } };
        }
        catch (error) {
            return { ...artifact, verification: { status: 'unverified', source: 'local-bytes' }, error: error.message };
        }
    }));
}
async function readPlannerHistory(state, statePath, documentPath) {
    const plannerHistory = [];
    try {
        const root = path.dirname(path.dirname(statePath));
        await inspectPath(root, { directory: true });
        for (const entry of await fs.readdir(root, { withFileTypes: true })) {
            if (entry.name === state.workflowId)
                continue;
            if (!entry.isDirectory() || entry.isSymbolicLink())
                throw Error('Unsafe workflow history path');
            const filename = path.join(root, entry.name, 'state.json');
            await inspectPath(filename);
            const other = validateCooperativeState(JSON.parse(await fs.readFile(filename, 'utf8')));
            if (!sameCheckout(state.target, other.target))
                continue;
            if (!other.plannerLedger && other.documents.some((d) => d.path === documentPath || d.data?.path === documentPath))
                throw Error('Existing document history has no Planner ledger');
            for (const stage of other.plannerLedger?.stages ?? [])
                plannerHistory.push({ workflowId: other.workflowId, stage });
        }
        return { plannerHistory };
    }
    catch (error) {
        return { plannerHistory, plannerHistoryError: error.message };
    }
}
