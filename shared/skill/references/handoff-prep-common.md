# Handoff preparation contract — shared text

This file holds text shared by every platform's handoff-prep.md. Each part belongs to the section that links to it and has the same force there.

<a id="execution-target-request-gate"></a>
### Execution-target request gate

Before requesting choice, verify/record planned document scope, absolute paths/coverage, design/plan depth/valid omissions, dependencies and order. Completed documents/approvals are not yet required; unfinished drafts alone do not block asking. Include required artifacts, not mandatory specs everywhere. Settle scope/dependencies needed to identify the target without requiring choice evidence before asking.

Present each supported option with:

- Planned documents, coverage, expected relative paths, dependencies/order and pending drafting/approval.
- Verified absolute workspace/repository, branch or detached HEAD, base HEAD, validated offered branch candidate/collision, staged/unstaged/untracked state, preservation/ownership.

Obtain explicit choice before preparation.

<a id="git-mutation-evidence-gate"></a>
### Git mutation evidence gate

Before branch/worktree preparation, obtain the complete first required draft and self-review and pass the focused source/intent/preservation check. Before every preparation mutation (branch creation/switch, worktree creation, approved-doc staging/commit), read this and record/recheck:

1. Explicit choice or verified valid reuse.
2. Absolute workspace/intended repository, actual branch or detached HEAD and HEAD.
3. Staged/unstaged/untracked state, preservation and ownership.
4. Exact command/paths/approved scope; no unresolved failure or partial completion.

Missing or mismatched evidence blocks mutation. Initial preparation verifies planned scope/inputs without requiring complete approved documents. Document staging/commit also verifies the full set, applicable approvals (Architectural spec approval and plan approval; Planned design approval and plan approval)/versions/dependencies and actual index. Read-only Git remains allowed. External skills' early commits grant no authority.

After branch/commit operations verify path/branch/HEAD/preservation/result before dependent action. After staging verify index paths/diff and finalized message. Unrelated staged paths block changes. Revalidate affected evidence after a change or failure; NEVER retroactively authorize pre-gate actions.

<a id="new-task-branch-naming"></a>
### New task branch naming

Create the explicitly approved candidate from approved base in the current checkout, e.g. `git switch -c <branch>`. Use `<type>/<short-kebab-case-topic>`: lowercase main-purpose prefix and short specific lowercase topic without spaces. Mixed work uses its main purpose.

| Prefix | Purpose |
|---|---|
| feat/ | Feature |
| fix/ | Bug fix |
| refactor/ | Structure, preserving behavior |
| docs/ | Documentation |
| test/ | Tests |
| build/ | Build/packaging/dependencies |
| ci/ | CI |
| perf/ | Performance |
| style/ | Non-behavior formatting/style |
| chore/ | Policy/tools/maintenance |
| revert/ | Revert prior change |

Validate name/collision before creation. NEVER add suffixes automatically; approve new candidates. NEVER reuse/delete/overwrite existing branches. Only the [managed-path exception](handoff-worktree.md) permits narrowly verified approved-branch reuse. Distinguish lookup errors from absence.

Immediately recheck workspace, branch/detached HEAD, base and candidate. Changed target/collision candidate requires fresh explicit approval before creation/switch; otherwise block handoff. Detached HEAD is allowed when resolved and approved. After success verify actual branch equals candidate, HEAD equals base, unchanged absolute checkout and preserved changes. Failures follow Stop and inspect, NEVER automatic checkout/worktree fallback.

<a id="current-checkout"></a>
### Current checkout

After explicit selection or valid reuse, verify absolute workspace, branch/detached HEAD, HEAD and existing changes/preservation/ownership. Record state/choice. Missing choice, uncertain state or unclear ownership blocks handoff.

<a id="planning-document-commit"></a>
### Planning document commit

Begin after target preparation and all applicable documents are written and approved. Architectural paths permit no document commit before the plan approval that covers the current spec, including any attached spec diff, and every plan, and spec approval alone permits none; after plan approval, record the spec and every plan in one planning-document commit. Planned work commits its approved short design and plans in one planning-document commit. Plan-less paths commit their own approved document set. Verify full set/evidence/versions before staging/commit. New branches require successful switch, actual branch, unchanged path/preservation. Current checkout requires selected branch/detached HEAD/path/changes.

Skip only when depth rules required no documents and none were created; record why. Uncommitted documents are not absent. This adds neither documents nor gate exceptions. Unchanged authorized target/scope needs no repeated choice. NEVER automatically commit or delete other changes to prepare a target; approved planning-document commits are the sole exception, and unrelated dirty files stay preserved.

1. Verify already committed approvals by SHA, actual message/paths/content and selected-checkout validity; reuse without recommitting.
2. Record remaining approved versions/paths. Finalize a specific Conventional Commit message under [commit](commit.md#automatic-commit-after-plan-task-acceptance) before the first commit.
3. Batch all remaining approved documents into one focused docs commit. Staged paths/diff MUST match exactly; unrelated staging blocks commit. No implementation files.
4. If all validly committed, verify only. NEVER duplicate/empty-commit/amend/reset/recommit merely to combine SHAs. DO NOT use temporary messages followed by routine `git commit --amend`.
5. Failure/staged-content mismatch stops handoff. Inspect branch/HEAD/index/partial completion and resolve before resuming; NEVER commit implementation instead.
6. Verify SHA/message/paths/content, post-commit HEAD/branch and remaining state in the brief, including selected base and actual order/deviations. Command success alone proves no preparation. Docs commit is neither implementation acceptance nor push approval; no push without separate explicit request.

<a id="execution-time-plan-revision"></a>
### Execution-time plan revision

After initial document batching, follow [planning](planning.md#plan-updates-during-execution) for spec/plan revisions and same-task progress records. Orchestrator alone manages pending revisions and Git; preserve unrelated work and actual approval chronology. A revision stays pending until a task acceptance commit, a final follow-up commit or the closing `docs(plan)` commit carries it under [commit](commit.md#execution-time-plan-document-updates); NEVER commit it alone.

1. Classify progress records versus contract/mechanical plan revisions. Verify applicable approvals under [planning](planning.md#plan-updates-during-execution) (combined spec+plan revision approval, plan approval, or spec approval with recorded no-plan-impact), actual approval time, preparation and holds; contract revisions require a fresh Implementer for remaining work. NEVER authorize past work retroactively.
2. After approval edit the same document, append its revision-history row and leave it uncommitted. Record each pending revision with its approved content hash and approval in the canonical `<git-common-dir>/arc/handoff/<slug>.md` record: `gitPath`, `fromVersion`, `toVersion`, `contentHash` (approved content SHA-256), `approvalRef`, `approvedAt` (actual time), `classification` (`contract|mechanical`), `reason`, `affectedTaskIds`, `status` (`pending|committed`). Preserve each full approved version at `<git-common-dir>/arc/handoff/<slug>/plan-revisions/<flattened-gitPath>.v<N>.md`; NEVER overwrite prior approvals or copies. Save each approved copy with `arc_handoff_record_save_revision` before recording the revision through the ARC MCP tools, and pass the returned path and hash in `documentRevision`.
3. In every role brief identify the Orchestrator-owned pending revision, working-tree version and `contentHash`. If another task's progress records were committed after approval, also include in the brief the SHA-256 of the working-tree document content, which is the approved content plus those progress records. Implementer and Tester preserve it untouched as neither their own work nor unrelated user changes.
4. Include all pending revisions in the accepted commit of the first top-level task executed or reconfirmed against the revised version, otherwise a current task or final follow-up commit. Only before overall completion, a standalone `docs(plan)` closing commit MAY include all pending revisions and no implementation files when no implementation work remains; keep canonical supporting evidence. Exclude pending revision hunks from independent prior-version task commits; hold the commit if separation is unsafe. Plan-level progress records follow [commit](commit.md#execution-time-plan-document-updates) and alone never justify the closing commit.
5. After commit verify the SHA-256 of each committed document's content (not the Git blob OID) equals the latest approved `contentHash` if no progress records have been committed since approval. Otherwise compare against the latest approved copy and allow only classified progress records of this commit's task or committed for other tasks after approval (including R-8 separation) and plan-level progress records carried by this commit. Record the SHA-256 of the expected content used for this comparison in the canonical record; NEVER overwrite approved copies. Mark recorded revisions `committed` and verify no pending revisions remain under [verification](verification.md#evidence-after-plan-revision-commit). Link commit SHA only in the canonical record, NEVER the document. NEVER amend/reset/replay/rewrite planning or implementation commits or create other docs/fixup commits.

<a id="verification-brief-inputs"></a>
### Verification brief inputs

Every Tester brief states its `mode` as the verification contract cited below defines. Implementer and Tester briefs that assign checks MUST include the approved base revision, the base worktree path and its prerequisite state when one already exists (prepared, or not prepared with the needed commands), the related-test list with reasons, the known failure list when one is recorded and the intermittent-failure isolated rerun limit under [verification](verification.md#test-scope-and-result-comparison). A `mode: task` brief cites those inputs for uncommitted task work, plus the full regression baseline log paths and state when present. A `mode: final` brief also cites the provisional trigger judgment with reasons, integration history, reused evidence with its commit or tree hash, the full regression baseline dispatch, log paths and state when present, and the re-changed-file list. Every `mode: final` brief states `finalScope: initial`, `finalScope: shard` or `finalScope: recheck` with the value recorded in the prepared `gate`; without runtime routing, Orchestrator chooses it by the same rule as `prepare-dispatch`. The same brief also cites the combined related-test list with each item's source task, the final behavior check list with each item's tool or skill and gate state, or none with the reason, and the recorded full regression decision: approved with its command set and the related tests that set does not collect, refused or Full Auto auto-decision; a final-mode recheck brief instead states that the recheck runs only its recheck scope and cites no full regression command set. A `mode: baseline` brief also cites either the plan step that approves the capture, with its exact commands and expected outputs, or the full regression approval record with the suite commands and any shard manifest, and the temporary location for logs and captures.

<a id="recovery-prerequisite"></a>
### Recovery prerequisite

Read [git-recovery](git-recovery.md) before dependent collision/failure/partial-completion/metadata-denial recovery. Stop/preservation rules are mandatory.

<a id="instruction-and-input-provenance"></a>
## Instruction and input provenance

Distinguish instruction/input sources, versions/approvals and access. Missing root AGENTS.md alone implies no missing user instructions. Optional reads follow only [handoff](handoff.md#instruction-sources-bounded-read-recovery-visual-evidence-and-resumption)'s pre-authorization. This exception never covers Git/generation/preparation failure or partial changes. Verify resolution evidence/gates before resume.
