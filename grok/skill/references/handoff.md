<a id="implementer-handoff"></a>
# Implementer handoff

Orchestrator reads this before every first-start or restart preparation; Implementer trusts the verified brief and profile and reads only cited sections. Initial preparation follows [handoff-prep](handoff-prep.md).

<a id="instruction-sources-bounded-read-recovery-visual-evidence-and-resumption"></a>
## Instruction sources, bounded read recovery, visual evidence and resumption

Read when: an Implementer start or restart, or the first direct edit, is next.

Shared text for this section: [handoff-common.md#instruction-sources-bounded-read-recovery-visual-evidence-and-resumption](handoff-common.md#instruction-sources-bounded-read-recovery-visual-evidence-and-resumption). It applies here exactly as if written in place.

<a id="workspace-handoff"></a>
## Workspace handoff

<a id="checkout-approval"></a>
### Checkout approval

Shared text for this section: [handoff-common.md#checkout-approval](handoff-common.md#checkout-approval). It applies here exactly as if written in place.

<a id="implementer-handoff-gate"></a>
### Implementer handoff gate

Shared text for this section: [handoff-common.md#implementer-handoff-gate](handoff-common.md#implementer-handoff-gate). It applies here exactly as if written in place.

<a id="handoff-evidence"></a>
### Handoff evidence

- Worktree source/target paths/common directory/base/branch/name/`.grok/worktrees/<name>` path/a verified native attachment mechanism attachment evidence/registration/source preservation/transfer evidence. No automatic recreation/cleanup/removal.

Shared text for this section: [handoff-common.md#handoff-evidence](handoff-common.md#handoff-evidence). It applies here exactly as if written in place.

<a id="task-readiness-at-every-assignment"></a>
## Task readiness at every assignment

Shared text for this section: [handoff-common.md#task-readiness-at-every-assignment](handoff-common.md#task-readiness-at-every-assignment). It applies here exactly as if written in place.

<a id="choice-lifetime-and-restart-record"></a>
<a id="choice-lifetime-and-reuse"></a>
## Choice lifetime and restart record

Shared text for this section: [handoff-common.md#choice-lifetime-and-restart-record](handoff-common.md#choice-lifetime-and-restart-record). It applies here exactly as if written in place.

<a id="authorization-continuity"></a>
## Authorization continuity

Shared text for this section: [handoff-common.md#authorization-continuity](handoff-common.md#authorization-continuity). It applies here exactly as if written in place.

<a id="common-handoff-gate"></a>
## Common handoff gate

Before every start/restart verify approvals/artifacts or omissions, explicit target/reuse, accessible intended repository/workspace, actual Git identity/state, preservation/ownership, docs commits or absence and no unresolved failure/partial completion. Missing/mismatched/unclear evidence blocks until resolution/full revalidation. This reference owns records/restarts/lifetime. Implementer uses self-contained guards, not mandatory Orchestrator-procedure loading. Depth 2 NEVER creates/switches workspace/branches. Direct edits require the same.
Selected worktrees require common directory, registration, a verified native attachment mechanism session attachment, approved branch and source preservation through [managed preparation](handoff-worktree.md) only.

<a id="implementer-tdd-and-constraints"></a>
## Implementer TDD and constraints

Shared text for this section: [handoff-common.md#implementer-tdd-and-constraints](handoff-common.md#implementer-tdd-and-constraints). It applies here exactly as if written in place.

<a id="orchestrator-direct-path-for-small-tasks"></a>
## Orchestrator direct path for small tasks

Read when: a direct edit, the Small level or a plan omission is being judged. Otherwise skip to the next heading.

Shared text for this section: [handoff-direct-common.md#orchestrator-direct-path-for-small-tasks](handoff-direct-common.md#orchestrator-direct-path-for-small-tasks). It applies here exactly as if written in place.


### Fast gate

Read when: a direct edit, the Small level or a plan omission is being judged. Otherwise skip to the next heading.

Shared text for this section: [handoff-direct-common.md#handoff-fast-gate](handoff-direct-common.md#handoff-fast-gate). It applies here exactly as if written in place.

### Instruction fingerprint

Shared text for this section: [handoff-common.md#handoff-instruction-fingerprint](handoff-common.md#handoff-instruction-fingerprint). It applies here exactly as if written in place.

### Task envelope

Read when: a direct edit, the Small level or a plan omission is being judged. Otherwise skip to the next heading.

Shared text for this section: [handoff-direct-common.md#handoff-task-envelope](handoff-direct-common.md#handoff-task-envelope). It applies here exactly as if written in place.

### Evidence refresh

Shared text for this section: [handoff-common.md#handoff-evidence-refresh](handoff-common.md#handoff-evidence-refresh). It applies here exactly as if written in place.

[ARC role policy: contract begin]
Generated from lib/policy/role-policy.json; do not edit this managed section manually.
- [git.specialists-deny] Specialists MUST NOT change Git state during implementation or recovery: no stage, commit, push, merge, rebase, reset, branch creation/switching or worktree creation/removal. Explicit Orchestrator assignment cannot authorize these actions; return them to Orchestrator. Read-only Git inspection remains allowed within the assigned scope.
- [mcp.specialists-deny] Specialists MUST NOT call ARC MCP tools (`arc_*` on server `arc`); return runtime needs to Orchestrator. Exception: a role whose brief assigns a pair token MAY call `pair_send` and `pair_wait` on server `arc-pair` for that pair only.
- [role.implementer-implementation] Edit only assigned, approved files and run focused checks under the existing TDD contract. Report changed files, RED/GREEN or approved exception evidence, results, limits and follow-up. DO NOT plan, perform Tester or Reviewer verification of your own work, accept the task or declare overall completion. Git mutations remain forbidden after successful implementation. Implementer and fresh Tester handoffs include the exact approved visual source, version, approval and access state; criterion IDs, required properties and comparison method; and actual-output identity, revision and comparison basis. Record pass, mismatch or unverified with accessible evidence and limits. Implementer self-report does not replace fresh Tester and its actual comparison. A missing output-to-revision link is unverified; record a visible difference separately as mismatch without inferring current branch UI state. Missing source/output, inaccessible evidence or unapproved interpretation holds the affected visual claim for Orchestrator. DO NOT silently substitute or redesign.
- [review.significant-no-plan] Significant/high-risk work without a plan follows Implementer → Tester and required Tester rechecks → Reviewer of the final full change → Orchestrator acceptance. DO NOT omit Reviewer because no plan exists. This adds no plan obligation.
- [review.significant-plan] Significant/high-risk plan work follows Implementer → required fresh Tester → Orchestrator acceptance and focused commit for each task. After all tasks are accepted and required Tester is complete, Reviewer reviews the final full change once. Reviewer is not a per-task or per-commit gate. Preserve required checks and necessary finding rechecks.
- [review.final-plan-recheck] Complete required Tester, Tester failure rechecks and final-mode Tester work before the initial final overall Reviewer review; final-mode Tester work concludes when its report is delivered, its new failures are resolved through Implementer → final-mode Tester recheck without a task-mode Tester, its new-failure and intermittent candidates are dispositioned, any approved full regression is complete and every undeterminable-scope item is dispositioned. Once that review begins on plan work, every final Reviewer finding, including behavior, follows Implementer → Reviewer without Tester reassignment until resolved. Keep corrections uncommitted through Reviewer rechecks, then accept and create one focused follow-up commit. Task Tester findings follow Implementer → task Tester, and new failures from final verification follow Implementer → final-mode Tester recheck, before that review begins. Preserve required Tester outside this final Reviewer exception.
- [platform.grok] Role restrictions are prompt-level contracts, not a filesystem sandbox. Grok sandboxing, native tool restriction fields, observer hooks and Git guards are unverified, and Grok may continue without its sandbox. Use only available authorized tools; ARC disables Grok Claude compatibility (agents, skills, rules in config.toml; also MCPs and hooks for bridge children), but whether Grok sessions honor these settings is unverified.
[ARC role policy: contract end]

<a id="cooperative-cli-verification-handoff"></a>
## Cooperative CLI verification handoff

Read when: plan work uses cooperative records. Otherwise skip to the next heading.

Shared text for this section: [handoff-records-common.md#cooperative-cli-verification-handoff](handoff-records-common.md#cooperative-cli-verification-handoff). It applies here exactly as if written in place.

<a id="initial-implementer-assignment-through-the-cooperative-cli"></a>
## Initial Implementer assignment through the cooperative CLI

Read when: plan work uses cooperative records. Otherwise skip to the next heading.

Shared text for this section: [handoff-records-common.md#initial-implementer-assignment-through-the-cooperative-cli](handoff-records-common.md#initial-implementer-assignment-through-the-cooperative-cli). It applies here exactly as if written in place.

### Plan revisions and version transitions

Read when: an approved plan is revised, an assignment is ended or discarded, or a version transition is needed. Otherwise skip to the next heading.

Shared text for this section: [handoff-revision-common.md#plan-revisions-and-version-transitions](handoff-revision-common.md#plan-revisions-and-version-transitions). It applies here exactly as if written in place.

Shared text for this section: [cooperative-cli-revision.md#revise-an-approved-plan](cooperative-cli-revision.md#revise-an-approved-plan). It applies here exactly as if written in place.

<a id="external-operations-and-recovery-in-the-cooperative-cli"></a>
## External operations and recovery in the cooperative CLI

Shared text for this section: [verification-common.md#external-operations-and-recovery-in-the-cooperative-cli](verification-common.md#external-operations-and-recovery-in-the-cooperative-cli). It applies here exactly as if written in place.

<a id="composite-bridge-results-and-briefs"></a>
## Composite bridge results and briefs

Shared text for this section: [handoff-common.md#composite-bridge-results-and-briefs](handoff-common.md#composite-bridge-results-and-briefs). It applies here exactly as if written in place.
