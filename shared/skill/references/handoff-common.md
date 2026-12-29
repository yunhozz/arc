# Implementer handoff — shared text

This file holds text shared by every platform's handoff.md. Each part belongs to the section that links to it and has the same force there.

<a id="instruction-sources-bounded-read-recovery-visual-evidence-and-resumption"></a>
## Instruction sources, bounded read recovery, visual evidence and resumption

Keep shared brief field order, recording source/status within fields. Distinguish user instructions, discovered workspace instructions, installed references and inputs by source/applicability/version or approval/access. A missing root AGENTS.md does not negate user instructions. Missing required skills/references/approved inputs and conflicts hold dependent work.

Visual briefs include exact approved source/version/approval/access, criterion IDs/properties/method and actual-output identity/revision/basis. Implementer reports differ from fresh Tester comparison. Report pass/mismatch/unverified with evidence/limits; return new UI interpretations/substitutions.

Resume briefs preserve valid approval for unchanged scope, completed work, failures and their resolution, valid and invalid evidence, holds and the next objective. Record changed facts and revalidate gates without repeating completed work. Preserve role/Git/Tester/final Reviewer/acceptance/commit boundaries. Before resuming a bridge role, settle from its evidence or a read-only check of your own whatever does not require that role; NEVER substitute this for a required test run. Resume only for what remains, with every known gap in one brief. If the next segment holds for the same cause, report the cause and alternatives to the user before resuming again.

Optional alternatives need exact locator, material identity, approved version, purpose, method, preconditions, equivalent evidence and return conditions pre-authorized in the brief. Verify alternate locations identify the same material/version. Only side-effect-free reads; no chained search, guessed paths, mutation retries or environment/dependency/permission changes. Return required-input omissions, authority/target/ownership mismatches, partial changes, unknown states and unapproved/ambiguous/failed alternatives immediately. Report first failure/alternative/observations/limits and held dependent/independent work. Orchestrator validates scope/evidence before independent release; unresolved required checks still block acceptance.

<a id="checkout-approval"></a>
### Checkout approval

Before every Implementer start or restart, verify access to the supplied absolute workspace and its intended repository. Record the actual path, branch or detached HEAD, HEAD, and staged, unstaged and untracked state. An inaccessible or wrong repository or unresolved HEAD stops work; DO NOT automatically initialize Git or switch repositories.

The first required spec/plan draft follows choice and verified source evidence and precedes actual preparation; saving follows verified preparation. Initial design MAY precede choice. Preparation alone authorizes no Implementer. All approvals/full documents/verified batch or valid absence/final Git checks remain. Separate planned scope/paths, actual preparation and drafting/save/approval/commit, recording chronology/gaps.

After initial design approval, or within the Architectural [start confirmation](planning.md#architectural-start-confirmation), record explicit selection: current checkout, new task branch from verified base there, or managed worktree/task branch. Without choice/valid reuse, wait. Reuse through unchanged-scope/target drafting/implementation. Authorized HEAD/dirty changes alone do not invalidate choice; verify preservation/ownership. Changed scope/target requires fresh choice before dependent drafting/preparation without waiting for full documents. NEVER fall back automatically. For Small, request this choice with the briefing; briefing agreement alone selects no target.

<a id="implementer-handoff-gate"></a>
### Implementer handoff gate

Before every Implementer assignment, decide the UI surfaces from the screens the task changes, not from file names alone.

Orchestrator verifies all before start/restart:

1. Applicable design/spec/plan approvals/artifacts or valid omissions; for Spike, approved question/method/scope/criteria/constraints; for Small, the agreed briefing scope (files/criteria/checks) and its recorded conditions. Verify full current document set/versions/dependencies/order and no unfinished applicable documents. Future implementation artifacts are outside probe approval.
2. Explicit initial choice or verified valid reuse.
3. Accessible intended absolute workspace/repository.
4. Actual branch/detached HEAD/HEAD/change state/preservation/ownership. Preserve unrelated staged files; they block until preparation is resolved.
5. Verified planning-document commits or required-none/produced-none with depth reasons.
6. Final path/branch/HEAD/state after mutations; no unresolved failure/partial completion.
7. Brief preparation/final-verification facts/evidence.

Before the first direct edit, use approved scope records and the same gates. Any failure/missing condition blocks handoff, not authorized read-only investigation/preparation/recovery. Revalidate changes to approved content/target/branch/HEAD/state. Implementer reports actual conflicts under its profile; Orchestrator resolves and repasses gates.

<a id="handoff-evidence"></a>
### Handoff evidence

One canonical record includes:

- Document-save gate/results, choice readiness and each mutation's pre-evidence/post-result.
- Absolute workspace, prior branch/detached HEAD/base/state/preservation/ownership, checkout approval/evidence/selected path.
- Final branch, attempted creation/switch results and post-selection path/branch/HEAD/state.
- Document SHA/message/paths/approved content; reused versus batch commits or valid absence/depth rationale.
- Absolute approved artifacts, full set/versions/coverage/dependencies/order and no pending writing/approval.
- Final verification, failures/partial completion/recovery and each start/restart's approval/choice/reuse.
- Each plan task ID and current Implementer conversation ID, status, last result and reuse/replacement decision. Before same-task replacement, record the prior ID and status, allowed reason and supporting evidence; hold if the reason is not established. Record the returned ID after a successful initial or replacement call, and reconcile an uncertain call result before another assignment.

Give all six roles the same actual workspace/selected checkout, preparation evidence and absolute artifacts. Roles stay there and report missing/inaccessible/conflicting paths/unexpected branches before dependent work, NEVER create/switch workspaces/branches. Tell Implementer others share the repository and unrelated work MUST be preserved.

<a id="task-readiness-at-every-assignment"></a>
## Task readiness at every assignment

Link current approved-plan readiness in canonical record/brief before every start/restart. Valid omission records judgment/reasons, not a new plan/map solely for linking. Absence alone permits no omission or bypass of required-plan approval.

Apply all [planning](planning.md#dependency-and-readiness-record) conditions: predecessor checks/Orchestrator acceptance/verified commit or accepted no-change. Reports alone are insufficient. Verify current records/capacity/ownership. Readiness supplements, never replaces handoff/target gates. Authorized HEAD/state changes refresh records/briefs/preservation/gates and [shared-checkout](commit.md#shared-checkout-coordination) readiness. Unexpected HEAD/ownership stops affected work for resolution.

<a id="choice-lifetime-and-restart-record"></a>
## Choice lifetime and restart record

Reuse only for unchanged approved scope/workspace/repository/target with accessible valid evidence. Every start/restart compares actual identity/branch/detached HEAD/HEAD/changes/preservation/ownership, approvals/artifacts, document SHA/message/paths/content or absence and final state with the brief. Reuse waives none of gates 1–7. A completed request-level task's target choice and approvals (SKILL.md Task boundary gate) do not carry to a new request-level task; the previous target MAY be presented as one preparation option. Plan tasks within the same request keep the existing reuse rules above. Only a follow-up fix under [planning](planning.md#authorization-and-scope) reuses them under this section, and only when its fix classifies as Direct or Small.

Unchanged-document restarts reuse valid commits/choice with fresh state checks. Accepted task/docs commits and authorized implementation/dirty changes alone invalidate no choice; record matching work/ownership/target. Authorized worktree transfers also preserve reuse. Creation base remains evidence, not a permanent target HEAD constraint; source-preservation/unexpected-state checks remain. Link plan version/task ID/commit content-validity/current Git/ownership in restart brief. NEVER duplicate successful commits or confuse task commits with document preparation; DO NOT repeat valid docs preparation.

Changed scope/workspace/repository/target/candidate needs fresh choice before dependent work. Failures invalidating target trust need new choice after resolution. Resolution alone needs none if choice remains valid. Mismatches/unresolved failures hold edits through full revalidation; NEVER fallback.

Maintain one accessible initial canonical record, not a separate service. Resolve `git rev-parse --path-format=absolute --git-common-dir`; write `<git-common-dir>/arc/handoff/<plan-or-task-slug>.md` with scope/version/identity/evidence. Use a unique dated-plan stem or no-plan spec/task slug; NEVER overwrite another record. It is outside working tree, shared by linked worktrees, not a Git mutation, never staged/committed, secret-free. Give every brief its absolute path; update task ID/SHA/state after accepted commits. NEVER delete automatically.

Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).

Call `arc_handoff_record_write` with the host `platform`, absolute `cwd`, `slug`, and a nonempty `input.content` string containing the full Markdown record. Use the existing inline fallback when the result requests it. This user-approved ARC runtime command respects `scope.non-escalation` by writing only to `<git-common-dir>/arc/handoff/<slug>.md` and leaving permissions and sandbox settings unchanged.

Unavailable/denied record writes require reason/full inline record in every Implementer brief, without deltas or record-file `unchanged`; inline satisfies accessibility.

Restart briefs send verified deltas and record-relative `unchanged`; fresh Implementer reads it and gets other fields fully. Include record location, next goal/ownership, changed decisions/approvals/docs/scope or no-change, current Git/differences, choice/reuse validation, refreshed commit/artifact checks, final verification/issues. Inaccessible records, missing evidence or unclear ownership block edits. Prior conversation/inaccessible links are no substitute. Revalidate revised docs/approvals/state; NEVER backdate pre-gate preparation.

<a id="authorization-continuity"></a>
## Authorization continuity

Use [planning](planning.md#authorization-and-scope), recording scope/criteria/constraints/valid omissions with target/preparation. Reuse valid unchanged approvals across role restarts without duplicates. Orchestrator still verifies actual workspace/Git/preservation/ownership/docs/preparation; Implementer trusts verified brief. Material scope/method/risk changes or invalid target evidence hold affected work; report missing condition/resume evidence. Before exceptions read full [risk](verification.md#risk-scaled-execution)/[depth](planning.md) conditions.

<a id="implementer-tdd-and-constraints"></a>
## Implementer TDD and constraints

Before feature/bug/behavior edits use local `test-driven-development` except explicit ARC exceptions. Full rules live in the profile. Waiver requires all low-risk and plan-skip/direct conditions, recorded scope/justification/criteria/checks before work. User/task-specific TDD overrides it; only qualifying tasks override local generic triggers without changing skills. Ordinary multistep/significant/high-risk work is ineligible.

Waiver skips RED-GREEN only, preserving focused checks/risk-scaled Tester/Reviewer; NEVER claim TDD. Follow an applicable higher-priority prohibition on adding or running tests; when precedence and scope are clear, DO NOT report a conflict on that basis or ask permission to violate it. TDD remains applicable to permitted test work. Record unperformed verification and its limits; if precedence or scope is genuinely unclear, or required verification is blocked, hold only affected work and acceptance and report the evidence. Other blocked required steps need recorded decision/required human approval, not internal substitutes. Non-behavior docs/config use specifically approved exceptions only, NEVER generalize to behavior. Test scope follows [verification](verification.md#test-scope-and-result-comparison) and takes precedence over upstream TDD's per-task project-suite instruction.

<a id="orchestrator-direct-path-for-small-tasks"></a>
## Orchestrator direct path for small tasks

Record target choice/reuse before first edit; scope approval alone selects no target. Direct edits without Architect/Planner/Implementer need every low-risk/plan-skip condition: one change unit (U1–U5 under [difficulty levels](planning.md#difficulty-levels)), no dependent stages/cross-component shared state/lifecycle/integration-order concerns, one check path and no significant trigger. Exclude Spike/Architectural, ordinary behavior/significant/high/unclear risk and active Implementer file overlaps. File count proves no eligibility.

1. Record scope/files, every condition's justification, criteria/checks, not brainstorming. A specific existing request MAY authorize under [planning](planning.md#authorization-and-scope); otherwise obtain explicit approval. Silence/ambiguity/other approvals are insufficient.
2. Read this/[preparation](handoff-prep.md), pass full gate before edit and edit approved files surgically, preserving others. No unrelated refactoring/unapproved dependencies.
3. Follow Implementer TDD/recorded waivers; explicit TDD still requires local skill. Record files/checks/criterion evidence/gaps. Orchestrator is not independent; assign Tester for incomplete evidence.
4. Failed checks/Tester findings route to Implementer/recheck, NEVER self-correction. Scope/risk/condition changes stop edits, record work/reclassify and return subsequent edits to normal Architect/Planner/Implementer flow.

For Small, record the briefing scope and evidence for each condition. Agreement to the briefing approves the scope. Record the explicit target choice separately in the handoff gate. A fresh Implementer follows local `test-driven-development` without a waiver, then a fresh Tester verifies the change (`mode: task`). Assign a Reviewer only when required by the risk rules. If a Small condition ceases to hold, stop edits, record the change and reclassify with a new briefing.

Add no plans/automatic commits to omission paths; follow guidance/user requests.

<a id="handoff-fast-gate"></a>
### Fast gate

Select the existing direct path only when all eight conditions are `proven`. Record each as `proven`, `unmet`, or `unverified` with evidence; any `unmet`, `unverified`, missing or ambiguous condition requires full evaluation. Missing required inputs or operational failure also holds dependent work; full evaluation is no bypass.

- **F1**: Scope authorization identifies outcome, scope, criteria and edit boundaries, with no unresolved material behavior, method or risk decision.
- **F2**: One change unit (U1–U5), understood and reversible, with understood impact and outcome.
- **F3**: No dependent stages, cross-component shared state, lifecycle or integration-order concerns.
- **F4**: Meets [risk-scaled execution](verification.md#risk-scaled-execution) low-risk conditions and no existing direct-path exclusion applies.
- **F5**: One focused verification path covers criteria and identifies required independent Tester/Reviewer.
- **F6**: Explicit target choice or valid reuse, current workspace and change state, preservation and no active ownership conflict are established.
- **F7**: Applicable TDD is identified; any waiver or non-behavior exception meets existing conditions and is recorded beforehand. Explicit user/task TDD overrides waiver.
- **F8**: Applicable instruction source-set and approval, target, criteria and verification evidence are accessible, consistent and unambiguous.

Security/permissions and public-interface changes are never eligible under the existing significant-risk exclusions. File count, LOC and apparent simplicity prove none of F2–F5. This gate does not replace the first direct edit gate, Implementer start/restart gate, target choice, TDD, independent Tester and Reviewer, acceptance or commit; existing triggers determine whether each gate applies. The fast path does not add untriggered role, Tester/Reviewer, acceptance or commit obligations. Preserve all existing platform restrictions. The change-unit criteria U1–U5 ([difficulty levels](planning.md#difficulty-levels)) are the observable evidence for F2's one change unit.

<a id="handoff-instruction-fingerprint"></a>
### Instruction fingerprint

Record the actual applicable source-set: platform ARC SKILL, these initial reference sections, applicable workspace instructions, and triggered references/skills; record user/platform messages by message and approval reference, not invented file hashes. Record native role profile source/version when assigned; a new role receives actual instructions, profile, needed paths and criteria, not merely a hash. DO NOT assume disk profile changes updated an active role.

Distinguish user-provided instructions, workspace instructions, installed references and task inputs by source, applicability and access state: available, absent, inaccessible, conflicting or unverified. For every file record source kind, absolute and resolved path, read sections, available revision, SHA-256 of entire file bytes, access state, observation and read-context references. Neither HEAD nor installer manifest substitutes for actual installed-source hash. Use only already identified source paths; DO NOT search or guess. An uncertain source-set makes F8 `unverified`.

Reuse read content only for the same source-set, absolute source locators, resolved paths, hashes, scope and same conversation context with meaning still available. Different absolute locators cannot be reused even if they resolve to the same path. New context, inaccessible record or context loss requires rereading; changed source/hash requires rereading and reassessing affected judgments. Verify the current source-set/hash at a new fast judgment, first-edit or assignment/restart/resumption gate, before acceptance, and on known source changes; reuse observations within the same gate. If hashing fails, DO NOT reuse; follow existing read recovery and hold required inaccessible inputs. When Node is already available, batch identified absolute paths with built-in `node:fs` realpath/readFileSync and `node:crypto` SHA-256; install nothing and print no source content.


For identified absolute sources only, when Node is already available, this read-only example prints paths and hashes, not contents:

```sh
node --input-type=module -e '
import fs from "node:fs";
import crypto from "node:crypto";
const sources = process.argv.slice(1);
if (!sources.length) throw new Error("No instruction sources");
for (const source of sources) {
  const resolvedPath = fs.realpathSync(source);
  const contentHash = "sha256:" + crypto.createHash("sha256").update(fs.readFileSync(resolvedPath)).digest("hex");
  process.stdout.write(JSON.stringify({source, resolvedPath, contentHash}) + "\n");
}
' -- '/absolute/identified/source-1' '/absolute/identified/source-2'
```
A new conversation or lost context requires reread; unchanged HEAD alone does not prove instruction, file or check evidence current.

<a id="handoff-task-envelope"></a>
### Task envelope

Place the compact envelope in the existing canonical handoff record or existing inline scope record, not a new file, store or API. Record task path and outcome; instructions; target; approval; scope and criteria; risk and depth; TDD; verification; refresh. Specifically include task ID/path, source fingerprint/read context, workspace/branch/HEAD/change state/preservation/ownership, scope approval and target choice, edit boundaries/criteria, F1–F8 evidence/risk/depth, TDD or recorded exception, criterion checks/Tester/Reviewer/acceptance, and observations/changes/revalidation/holds. Link accessible records; inaccessible references do not replace required content. Embed it in the existing eight specialist brief fields in their fixed order, without a ninth field or full history.

The nine envelope fields are `task`, `instructions`, `target`, `authorization`, `scopeCriteria`, `riskDepth`, `tdd`, `verification`, and `refresh`; task records the task ID/path and selected path `fast-direct` or `full`, and verification includes criteria-specific checks and their evidence.

<a id="handoff-evidence-refresh"></a>
### Evidence refresh

Evaluate target choice validity separately from evidence validity. Approved HEAD or expected dirty changes do not invalidate target choice by themselves: record current state, preservation and ownership, and assess affected criteria/checks. Revalidate only affected evidence; a related file change after a check leaves that check unverified until repeated as needed. Changed instructions require reassessing linked fast/risk/TDD/authorization judgments. Preserve unaffected evidence and valid approvals. Unclear impact, missing or inaccessible evidence, ownership conflict, failure or partial/unknown state requires existing hold and recovery; workspace/target change or loss of trust follows target-choice rules. For a target change, obtain a new choice where required and state confirmation before dependent edit. Scope/criteria/method/risk changes follow existing approval and fresh-role rules. A failed direct check or Tester finding returns to existing Implementer/recheck ownership.

<a id="cooperative-cli-verification-handoff"></a>
## Cooperative CLI verification handoff

Supported plan-mode handoffs include registered task contract, exact check descriptor, task/final scope, `status.changeFingerprints`, independent actor attestations, intent ID/result messageRef/verdict. Authorized roles execute after `prepare` and record through `result`; CLI records prove no identity/compliance.

Include every approved spec/plan path in each cooperative `task.paths`; registration holds a task contract that omits any approved planning document of its current approval (directory bases count). Several tasks MAY share the same approved document paths; staged approved documents never count as another task's changes, and Orchestrator reads the diff so that only this task's progress records and eligible plan-level records ride its commit. Stage implementation paths and this task's progress records after Tester passes and before acceptance; the index and approved document bytes are outside the task fingerprint, so the check stays current. Acceptance compares staged approved documents with the approved copy or original document and allows only progress records, whether or not a revision exists. The cooperative CLI does not support the standalone `docs(plan)` closing commit, so include pending revisions in task or follow-up commits. When `task.paths` includes the plan path, the cooperative CLI holds R-8 separation commits (staging progress records without revision hunks) at both preflight and result verification; while revisions are pending, the first task accepted against the current approved documents whose `task.paths` include every revised document carries them all, even when `affectedTaskIds` does not list it. An affected task without those paths or a task with only some of them holds. Plan-level progress records follow the same `task.paths` rule; when no task or follow-up commit follows, they stay only in the canonical record, and the cooperative CLI adds no support for them.

On scope/docs/approval changes inspect `affectedTaskIds`/dependencies, preserve history and supply current approval/contracts. Once any task is committed, list `affectedTaskIds` explicitly; a list or dependency closure that contains a committed task holds, so add a new task for further work. After a scope change, include every uncommitted task that still needs assignment. NEVER reuse checks across fingerprints. Link findings to same-version Implementer resolution/Tester rechecks; only plan-final Reviewer findings use Implementer→Reviewer. No task-level Reviewer prerequisite. Detailed fields/holds follow [verification](verification.md#verification-lifecycle-in-the-cooperative-cli); unsupported omission is no policy violation/document obligation. Because every task owns the approved documents, an accepted but uncommitted task outside `affectedTaskIds` holds a document revision record; commit it first or list it in `affectedTaskIds`.

<a id="initial-implementer-assignment-through-the-cooperative-cli"></a>
## Initial Implementer assignment through the cooperative CLI

See [Cooperative CLI examples](cooperative-cli.md) for the task and plan revision request inputs.

Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).

In approved plan mode, call the ARC MCP tools with the host `platform`, absolute `cwd`, and `workflow`. Pass the request fields for mutations in `input`. Query `arc_status` without `input`.

Entry installation/update migrates no common-directory state or approvals. Preserve runtime/hash/target/actor/revision gates; drift holds evidence for current recovery/approval. New workflows prove no historical compliance. An explicit `version-transition` record (below) keeps the same workflow after an update; it renews no document approval and no check. After a runtime update that excludes approved documents from change fingerprints, re-run the Tester check at the current fingerprint for every task whose `task.paths` include approved documents, committed tasks included, before the final review; prefer updating when no workflow is in progress. The version transition converts each committed task's stored fingerprint to the current formula from its recorded snapshot. A task it cannot convert stays on hold until a Tester re-runs its registered checks.

Use one workflow per approved document set: exactly one spec (Architectural) or one design (Planned) and one or more plans, at most 16 documents, each path once. Run `init` once at the planning commit HEAD and register the tasks of every plan in dependency order in that workflow. Start each task ID with its plan's name, express a dependency between plans as a task dependency, and run tasks that change the same file in sequence. Put exactly that set in one docs-only planning commit under one approval, and add no plan document after `init`. Before the final-mode Tester, compare the registered tasks with the task list of every plan; that Tester and the final Reviewer cover all plans once. When only one plan changes, list only its affected tasks in `affectedTaskIds`: tasks of the other plans keep their acceptances and commits, and only final checks become stale for them. DO NOT continue a workflow with several plans on an ARC version that supports only one.

Once `init` has run, for every task commit use the same workflow and run Tester check `prepare` and `result`, then `prepare accept`, `prepare commit`, `git commit`, and `reconcile` in that order. NEVER commit a task directly outside that sequence, run `init` again when HEAD changes, or revert approved documents or create a separate docs commit to avoid a document hold. In a pair, the relay prepares and records the task checks and resolves findings on Orchestrator's behalf; Orchestrator still records assignments, acceptance and commits. In a final-stage pair, the relay also prepares and records the final recheck, the Reviewer's recheck and the `staged` check; Orchestrator registers the findings and the follow-up task before opening the pair.

1. Verify the approved planning-document docs-only commit (Architectural spec and every plan; Planned design and every plan), exact set/Git objects/current bytes. Only then run `init`, approval `record`, `prepare`, even if approval preceded commit. Before the first Implementer assignment, apply the [canonical handoff record check](coordination-common.md#coordination-context-discipline-and-handoffs).
2. At final HEAD `init` with `mode: "plan"`, `actor: {id: "operator"}`, `selection: {messageRef, contentHash}`.
3. Record confirmed approval as `{requestId, expectedRevision, actor, evidence: {kind: "approval", messageRef, data: {approvalVersion, documentVersion, documents}}}`. `documents` is exactly the prepared document set (spec and every plan for Architectural, design and every plan for Planned) with `{kind, path, gitPath, contentHash, approvalRef, commit}`; `contentHash`=`sha256:<hex>`, `approvalRef` matches approval `messageRef`. HEAD drift needs fresh observation/renewed approval, not reconnection to old intent.
4. `prepare` with `{requestId, expectedRevision, actor, operation: "assign-agent", taskId, arguments: {role: "implementer", paths, operations: ["edit"], documents, approvalRef, approvalVersion, documentVersion, correlation}}`. Absolute `paths` remain in checkout. Confirm `allow`, `persisted: true` and saved intent. Task `paths` MAY include spec/plan paths for progress records, but the `paths` of `assign-agent` exclude Orchestrator-owned planning documents unless the approved task edits them.
5. Assign the Implementer with saved task/scope/correlation. Without `Mixed routing`, invoke native assignment. With `Mixed routing`, after step 4 run `prepare-dispatch` with `role: "arc_implementer"`, the same `taskId` and `allowedPaths` set to the worktree-relative form of saved `paths`, then follow the native or bridge route in [coordination](coordination.md#composite-platform-role-dispatch); the brief carries saved task/scope/correlation. For a documented plan, populate `planRef.depth` and `planRef.approvalRef` from the approved planning record. In `planRef.documents`, set each document's `kind`, worktree-relative `path`, and `approvedSha256`, the SHA-256 of the committed approved version's content. After a revision commit, use the committed document's content hash from `state.commits[].documents[].contentHash`, because the approved revision bytes may never exist in Git without progress records. For an approved pending revision, pass its `contentHash` as `pendingSha256`. For a plan omission, pass `{depth, omissionReason}` from the recorded omission. `approvedSha256` and `pendingSha256` use the form `sha256:<64 lowercase hex>`. For documented plans `prepare-dispatch` holds with `cooperative_assignment_missing` unless the workflow has this task's `prepared` `assign-agent` intent with the same paths.
6. Record `{requestId, expectedRevision, actor, intentId, result: {status, messageRef, data: {correlation, taskId, agentId}}}`. `intentId` is prepare requestId. Distinguish `succeeded`, `failed`, `unknown`, `mismatch`. Success needs the returned agent ID; on a bridge route it is the `dispatchId`, recorded after `run-dispatch` returns `allow`. A `prepare-dispatch` hold/deny is `failed` after `cancel` of any still-reserved lease. A `run-dispatch` hold/deny or error is `unknown`, because the bridge child may already have started; `cancel` any still-reserved lease and investigate before another assignment. unknown/mismatch holds duplicate assignment for investigation. Record this result before any commit changes HEAD; a result recorded after HEAD changed becomes `mismatch`. When arc_pair_open starts a bridge Implementer, record its assignment result from the returned started entry before any other step.

Later tasks of the same workflow repeat steps 4–6 with the same approval `documents` after the preceding task commits are recorded through the ARC MCP tools; the document conditions follow [planning](planning.md#approved-cooperative-execution-path-within-the-repository).

For an execution-time revision:

1. Resolve any unresolved commit intent. For an accepted task that owns a revised document and falls outside `affectedTaskIds`, commit the task through its existing approval or include it in the affected task list with the required approval. Edit the document after user approval.
2. Save its approved copy with `handoff-record save-revision`.
3. Record one approval with a new `messageRef`, higher `approvalVersion` and `documentVersion`, explicit `affectedTaskIds` and `documentRevision: {documents: [{kind, gitPath, contentHash, copyPath}]}`. Keep the original `documents` set, including each original `contentHash` and `commit`, and change only each `documents[].approvalRef` to the new `messageRef`. Put the new hashes in `documentRevision.documents[].contentHash` only.
4. Re-record affected tasks in dependency order. Match their `approvalRef`, `approvalVersion` and `documentVersion` to that approval.
5. When a contract revision requires a fresh Implementer, confirm that the previous Implementer stopped and record `kind: "assignment-end"` with `data: {intentId, taskId, agentId, approvalRef}` before the new assignment; approval alone never ends an assignment.
6. In the new `assign-agent` prepare, use the same `documents`, `approvalRef`, `approvalVersion` and `documentVersion` as the new approval.

Discard an assignment intent that stays `prepared`, `unknown` or `mismatch` with `record` `kind: "assignment-discard"` and `data: {intentId, taskId, agentId, endedRef, approvalRef}`. Every discard needs explicit user approval and evidence that the role ended or never started; Full Auto never decides it. Use `agentId: null` only when the role never started and no agent ID was recorded. A discard changes no file, check, acceptance or commit, keeps the discarded agent out of verification and permits a new assignment under the existing conditions. NEVER record another result for a discarded intent. On `cooperative.assignment-active`, read `conflicts` for the blocking intents and their next actions.

After an ARC update holds a workflow with `cooperative.versions`, first confirm that its running roles have ended, show the user `versionChange` and, after explicit user approval, record `kind: "version-transition"` with `data: {from, to, approvalRef}`. Each transition needs a new approval and moves only the same workflow in the same checkout at the recorded HEAD. Document approvals, committed tasks and assignments stay; uncommitted tasks need new Tester checks and acceptance, and the final review runs again. Record the result of a stale check, when it is needed as history, before preparing its replacement. Blockers hold the transition: record an unexecuted commit as `failed`, record the result of any other unresolved commit, external or other intent with the previous ARC version, and start a new workflow when planning is incomplete or the version labels differ. Changing the installed version needs its own user approval.

A new workflow cannot take over the approvals or committed tasks of another workflow. Prefer the version transition. When the workflow record is missing or the work moves to another machine, write a new plan that covers only the remaining work, obtain its approvals, commit it and start a new workflow from that HEAD.

Approval/assignment are `operator-attested`, not native identity/event authentication. CLI blocks no outside direct call; new workflow legitimizes no historical omission. Preserve trusted-adapter provenance.

<a id="composite-bridge-results-and-briefs"></a>
## Composite bridge results and briefs

For a bridge dispatch the result is the child's final message, saved at the `resultPath` returned by `run-dispatch` and `observe`; read it from there and treat it as `operator-attested` text, not as acceptance. The brief sent to `run-dispatch` or `resume` keeps the fixed brief order from [coordination](coordination-common.md#coordination-context-discipline-and-handoffs) and is delivered on stdin only: NEVER put it in argv, environment variables or a positional prompt, and keep it at most 256 KiB. For audit ARC also stores the brief in `<gitCommonDir>/arc/workflows/<workflowId>/dispatches/<dispatchId>/brief.md` (mode 0600); the child still receives it on stdin only. DO NOT include secrets or raw CLI output. When only the brief was defective, such as a wrong path, a missing environment fact or an omitted product step, and criteria, scope and method are unchanged, Orchestrator resumes the same dispatch with a delta brief that states the correction; a change to criteria, scope or method follows the existing approval and fresh-role rules.
