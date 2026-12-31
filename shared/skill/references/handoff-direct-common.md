# Direct path reference

Read when: a direct edit, the Small level or a plan omission is being judged.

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

<a id="handoff-task-envelope"></a>
### Task envelope

Place the compact envelope in the existing canonical handoff record or existing inline scope record, not a new file, store or API. Record task path and outcome; instructions; target; approval; scope and criteria; risk and depth; TDD; verification; refresh. Specifically include task ID/path, source fingerprint/read context, workspace/branch/HEAD/change state/preservation/ownership, scope approval and target choice, edit boundaries/criteria, F1–F8 evidence/risk/depth, TDD or recorded exception, criterion checks/Tester/Reviewer/acceptance, and observations/changes/revalidation/holds. Link accessible records; inaccessible references do not replace required content. Embed it in the existing eight specialist brief fields in their fixed order, without a ninth field or full history.

The nine envelope fields are `task`, `instructions`, `target`, `authorization`, `scopeCriteria`, `riskDepth`, `tdd`, `verification`, and `refresh`; task records the task ID/path and selected path `fast-direct` or `full`, and verification includes criteria-specific checks and their evidence.
