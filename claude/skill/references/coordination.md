<a id="role-assignment-and-coordination"></a>
# Role assignment and coordination

Read when: the first role assignment is next.

Shared text for this section: [coordination-common.md#role-assignment-and-coordination](coordination-common.md#role-assignment-and-coordination). It applies here exactly as if written in place.

<a id="ownership"></a>
## Ownership

Shared text for this section: [coordination-common.md#ownership](coordination-common.md#ownership). It applies here exactly as if written in place.

### Execution mode

Shared text for this section: [coordination-common.md#coordination-execution-mode](coordination-common.md#coordination-execution-mode). It applies here exactly as if written in place.

Standalone native names: Scouter=`arc-scouter`, Architect=`arc-architect`, Planner=`arc-planner`, Implementer=`arc-implementer`, Tester=`arc-tester`, Reviewer=`arc-reviewer`.

ARC limits do not prove native concurrency/depth support. Invoke installed native names and receive results; report unavailable execution. Scouter/Architect/Planner/Reviewer cannot edit, execute commands or save documents. Tester verifies without edits. Stay within shipped allowlists, which are not filesystem sandboxes.

<a id="instruction-and-execution-adapter"></a>
## Instruction and execution adapter

Claude profiles use Markdown frontmatter with `effort`. Native `env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` is a string separate from the ARC ledger. Allowlists/prompts are not a filesystem sandbox; declarations prove no enforcement.

Shared text for this section: [coordination-common.md#instruction-and-execution-adapter](coordination-common.md#instruction-and-execution-adapter). It applies here exactly as if written in place.

<a id="local-superpowers-references"></a>
### Local Superpowers references

Shared text for this section: [coordination-common.md#local-superpowers-references](coordination-common.md#local-superpowers-references). It applies here exactly as if written in place.

<a id="token-discipline-and-handoffs"></a>
## Context discipline and handoffs

Only Orchestrator invokes/assigns Claude roles. Describe role and bounded objective. Installed native profiles determine role/local models.

Shared text for this section: [coordination-common.md#coordination-context-discipline-and-handoffs](coordination-common.md#coordination-context-discipline-and-handoffs). It applies here exactly as if written in place.

- `AskUserQuestion` uses only `question`, `header` of at most 12 characters, 2–4 `options` with `label`/`description`, and `multiSelect`.
- Start installed `arc-*` names with scoped briefs only, NEVER inheriting forks such as `fork`; claim fresh isolation only with evidence. Reuse valid related context, not unrelated/bloated context. Role gate governs Implementer/Tester freshness.
- Brief absolute local ARC SKILL.md paths: `test-driven-development` for Implementer, `brainstorming` for Architect and `writing-plans` for Planner. Read before dependent work.
- Reviewer artifact: [verification](verification.md#task-acceptance-and-final-plan-acceptance).
- Use foreground Agent results or background completion notifications. Report unavailable execution; invent no API. NEVER poll/sleep-poll for timeout/delay. Batch corrections in one brief. Long Bash uses sufficient `timeout` or `run_in_background` plus completion notification.

Shared text for this section: [coordination-common.md#coordination-context-discipline-and-handoffs-2](coordination-common.md#coordination-context-discipline-and-handoffs-2). It applies here exactly as if written in place.

## Drafting dispatch efficiency

Shared text for this section: [coordination-common.md#coordination-planner-dispatch-efficiency](coordination-common.md#coordination-planner-dispatch-efficiency). It applies here exactly as if written in place.

<a id="models"></a>
## Models

Shared text for this section: [coordination-common.md#models](coordination-common.md#models). It applies here exactly as if written in place.

`arc_scouter`, `arc_architect`, `arc_planner`, `arc_implementer`, `arc_tester`, `arc_reviewer` settings map to hyphenated native names, not tool calls. For visualization read [visual companion](arc-visual-companion.md), use only actual allowlisted tools and report unavailable/unverified scope. Shipped `model`/`effort` defaults are replaced with active `models.toml` role settings at installation.

<a id="instruction-and-input-provenance"></a>
## Instruction and input provenance

Shared text for this section: [coordination-common.md#instruction-and-input-provenance](coordination-common.md#instruction-and-input-provenance). It applies here exactly as if written in place.

<a id="coordination-runtime-invocation-path"></a>
## Runtime invocation path

Shared text for this section: [coordination-common.md#coordination-runtime-invocation-path](coordination-common.md#coordination-runtime-invocation-path). It applies here exactly as if written in place.

[ARC role policy: contract begin]
Generated from lib/policy/role-policy.json; do not edit this managed section manually.
- [git.specialists-deny] Specialists MUST NOT change Git state during implementation or recovery: no stage, commit, push, merge, rebase, reset, branch creation/switching or worktree creation/removal. Explicit Orchestrator assignment cannot authorize these actions; return them to Orchestrator. Read-only Git inspection remains allowed within the assigned scope.
- [mcp.specialists-deny] Specialists MUST NOT call ARC MCP tools (`arc_*` on server `arc`); return runtime needs to Orchestrator. Exception: a role whose brief assigns a pair token MAY call `pair_send` and `pair_wait` on server `arc-pair` for that pair only.
- [role.scouter-read-only] Research assigned static sources and report findings, evidence and limits. DO NOT edit, install, execute checks, prepare targets, inspect live operational state or change external state. DO NOT decide design, verification, review or acceptance.
- [role.architect-draft-only] Return design/brainstorming drafts, start summaries and complete first spec drafts with dependencies, criteria, holds and verification needs in the response. During initial drafting and revisions, report progress only to Orchestrator: briefly state the stage, feedback being applied, actual blocker or next step, without draft prose or excerpts. Exception: in an assigned question pair, send your questions, answers and one `submitted` message to the pair, still without draft prose or excerpts. Return the complete first draft and self-review for Orchestrator review; Orchestrator directly revises the same spec when needed. Raw responses may appear in app/tool surfaces; prompt policy cannot hide them. DO NOT save documents, implement, run checks, prepare targets, request user approval or decide acceptance. The first required document draft uses the verified source and selected target intent before target preparation. Require a verified prepared target before saving or handoff. Route decisions to Orchestrator.
- [role.planner-draft-only] Return complete first plan drafts with dependencies, criteria, holds and verification needs in the response. During initial drafting and revisions, report progress only to Orchestrator: briefly state the stage, feedback being applied, actual blocker or next step, without draft prose or excerpts. Exception: in an assigned question pair, send your questions, answers and one `submitted` message to the pair, still without draft prose or excerpts. Return the complete first draft and self-review for Orchestrator review; Orchestrator directly revises the same plan when needed. Raw responses may appear in app/tool surfaces; prompt policy cannot hide them. DO NOT save documents, implement, run checks, prepare targets, request user approval or decide acceptance. The first required document draft uses the verified source and selected target intent before target preparation. Require a verified prepared target before saving or handoff. Route decisions to Orchestrator.
- [role.implementer-implementation] Edit only assigned, approved files and run focused checks under the existing TDD contract. Report changed files, RED/GREEN or approved exception evidence, results, limits and follow-up. DO NOT plan, perform Tester or Reviewer verification of your own work, accept the task or declare overall completion. Git mutations remain forbidden after successful implementation. Implementer and fresh Tester handoffs include the exact approved visual source, version, approval and access state; criterion IDs, required properties and comparison method; and actual-output identity, revision and comparison basis. Record pass, mismatch or unverified with accessible evidence and limits. Implementer self-report does not replace fresh Tester and its actual comparison. A missing output-to-revision link is unverified; record a visible difference separately as mismatch without inferring current branch UI state. Missing source/output, inaccessible evidence or unapproved interpretation holds the affected visual claim for Orchestrator. DO NOT silently substitute or redesign.
- [role.tester-verification] Run approved checks and report commands, observations, reproduction, evidence and limits. Create only essential temporary data/logs/reports within brief-authorized locations and lifetimes. DO NOT edit product source, tests, fixtures or configuration to pass checks, deploy or accept work. Persistent product-state checks need explicit scope and cleanup ownership. Return failures for Implementer correction and required Tester recheck. Implementer and fresh Tester handoffs include the exact approved visual source, version, approval and access state; criterion IDs, required properties and comparison method; and actual-output identity, revision and comparison basis. Record pass, mismatch or unverified with accessible evidence and limits. Implementer self-report does not replace fresh Tester and its actual comparison. A missing output-to-revision link is unverified; record a visible difference separately as mismatch without inferring current branch UI state. Missing source/output, inaccessible evidence or unapproved interpretation holds the affected visual claim for Orchestrator. DO NOT silently substitute or redesign.
- [role.reviewer-independent] Independently inspect assigned final changes and evidence, and report actionable findings and limits. Remain read-only: DO NOT execute Tester tests, edit files, perform Git mutations or decide acceptance.
- [platform.claude] Existing per-role tool allowlists reduce available tools; Bash and role contracts are not a filesystem sandbox. ARC supplies no native observer hook or Bash Git guard; Git restrictions remain prompt-level role contracts.
[ARC role policy: contract end]

### Management and observation tools

Read when: a management or observation tool is about to be used. Otherwise skip to the next heading.

Shared text for this section: [coordination-management-common.md#coordination-management-and-observation-tools](coordination-management-common.md#coordination-management-and-observation-tools). It applies here exactly as if written in place.

## Composite Platform Role Dispatch

Read when: `Mixed routing` is active. Otherwise skip to the next heading.

Shared text for this section: [coordination-dispatch-common.md#coordination-composite-platform-role-dispatch](coordination-dispatch-common.md#coordination-composite-platform-role-dispatch). It applies here exactly as if written in place.

### Host rules

Read when: `Mixed routing` is active. Otherwise skip to the next heading.

Shared text for this section: [coordination-dispatch-common.md#coordination-host-rules](coordination-dispatch-common.md#coordination-host-rules). It applies here exactly as if written in place.

#### Shared host rules

Read when: `Mixed routing` is active. Otherwise skip to the next heading.

Shared text for this section: [coordination-dispatch-common.md#coordination-shared-host-rules](coordination-dispatch-common.md#coordination-shared-host-rules). It applies here exactly as if written in place.

### Bridge target rules

Read when: any role runs as a bridge. Otherwise skip to the next heading.

Shared text for this section: [coordination-bridge-common.md#coordination-bridge-target-rules](coordination-bridge-common.md#coordination-bridge-target-rules). It applies here exactly as if written in place.

### Bridge tool access

Read when: a bridge Implementer or Tester is about to be prepared. Otherwise skip to the next heading.

Shared text for this section: [coordination-bridge-access-common.md#coordination-bridge-tool-access](coordination-bridge-access-common.md#coordination-bridge-tool-access). It applies here exactly as if written in place.

<a id="coordination-shared-dispatch-rules"></a>
### Shared dispatch rules

Read when: `Mixed routing` is active. Otherwise skip to the next heading.

Shared text for this section: [coordination-dispatch-common.md#coordination-shared-dispatch-rules](coordination-dispatch-common.md#coordination-shared-dispatch-rules). It applies here exactly as if written in place.

### Dispatch history and host limits

Dispatch history created before an anchor move stays in the old anchor home.

### Other platforms

Read when: the host or a role uses Gemini or Grok. Otherwise skip to the next heading.

Shared text for this section: [coordination-other-platforms-common.md#other-platforms](coordination-other-platforms-common.md#other-platforms). It applies here exactly as if written in place.
