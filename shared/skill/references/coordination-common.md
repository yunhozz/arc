# Role assignment and coordination — shared text

Read when: the first role assignment is next.

This file holds text shared by every platform's coordination.md. Each part belongs to the section that links to it and has the same force there.

<a id="role-assignment-and-coordination"></a>
# Role assignment and coordination

Orchestrator reads this before the first specialist creation or assignment and related decisions. Also read [limits](limits.md) and installed `../limits.toml` before creation. Report exact missing, inaccessible or conflicting paths; hold dependent work.

<a id="ownership"></a>
## Ownership

| Role | Ownership and return |
|---|---|
| Orchestrator | Sole coordinator of development/configuration/tests/dependent docs/mixed implementation. Assigns edits to Implementer; owns scope, planning, approval, integration (save/review/directly revise the same spec or plan after the drafting role returns its first draft, route decisions and request approval), verification, acceptance and completion |
| Scouter | Read-only material research/analysis and assigned static exploration. Reports evidence, assumptions, questions, impact, next actions and path issues. No editing, standalone documents or design/plan/verification/review/completion decisions |
| Architect | Returns design/brainstorming drafts, start summaries and first complete spec drafts |
| Planner | Returns first complete plan drafts |
| Implementer | Edits approved assigned implementation/configuration/tests/dependent docs; Orchestrator direct edits only under the small-task path |
| Tester | Verifies without editing |
| Reviewer | Independently reviews the final full change |

Orchestrator is depth 1. All six specialists report directly at depth 2 without creating agents/delegating. Reviewer stays independent. Exception: roles in an open pair exchange pair messages directly under [pair collaboration](pair-collaboration-common.md); their final reports still go to Orchestrator.

<a id="coordination-execution-mode"></a>
### Execution mode

Before the first specialist creation or assignment, check whether `arc-role-platform-routing.prepared.json` exists in the platform home that contains this skill (`../../arc-role-platform-routing.prepared.json` relative to this skill directory). If it exists, ARC runs in `Mixed routing` mode: follow [Composite Platform Role Dispatch](#composite-platform-role-dispatch) for every role, starting with `routing-status`, and use only the profile or bridge it returns. NEVER invoke `arc-<role>` or `arc_<role>` names in this mode, even if they are listed. Otherwise use the standalone names below.

Composite native names (`Mixed routing`): Markdown-profile platforms use `arc-routing-<suffix>`; Codex uses `arc_routing_<suffix>`; the suffix is the role name. NEVER pass a model argument when spawning them. Standalone roles pair the same way without a dispatch; see [standalone pairs](pair-standalone-common.md#pair-standalone).

Obey concurrency limits across the tree, including Scouter. No reserved role slots. Read limits before first creation and maintain active ledger/reservations. Parallelize independent tasks only; dependent handoffs are sequential and edit scopes never overlap.

After each read-only role return (Scouter/Architect/Planner/Reviewer), compare `git status` with the pre-spawn snapshot. Unexpected changes stop under Preservation rule. Concurrent Implementer edits and ignored/out-of-repository paths cannot be attributed/detected. Read-only is prompt policy, not sandbox enforcement.

<a id="instruction-and-execution-adapter"></a>
## Instruction and execution adapter

Apply platform/user/project instructions by precedence, then ARC ownership/permissions/models/concurrency/routing/approval and role-local references. Skills add neither agents nor authority. Map `superpowers:executing-plans`/`superpowers:subagent-driven-development` to dependency-aware Orchestrator coordination and risk-scaled verification, replacing executor mechanics and separate execution-method prompts in existing references.

Preserve plan approval, workspace, design, spec and all applicable requirements. TDD applies to permitted test work under [handoff](handoff.md#implementer-tdd-and-constraints)'s explicit ARC exceptions. Follow an applicable higher-priority prohibition on adding or running tests; when its precedence and scope are clear, neither report a conflict on that basis nor ask permission to violate it. Record unperformed verification; hold only affected work and acceptance when scope or precedence is genuinely unclear or required verification is blocked. Adapt local `brainstorming` role/save/early-spec-commit instructions to Architect ownership and planning/handoff evidence gates, preserving upstream text. Mappings: builder check → Orchestrator rereads the saved spec as that builder during save and review when needed (upstream "read the document as that builder yourself"), [planning.md#builder-check](planning.md#builder-check); visual companion → [arc-visual-companion.md](arc-visual-companion.md); design conversation order → [planning.md#design-conversation](planning.md#design-conversation). Report conflicts/missing required references before dependent work.

Orchestrator integrates results, routes decisions/approvals and owns acceptance/completion. Run dependent implementation sequentially with a fresh Implementer per top-level task. Reuse current Implementer only for same-task correction/rework/rechecks while scope/workspace/ownership/context remain valid. Default same-task Tester corrections to it; findings alone create no new task. Before reuse, compare actual workspace, branch/HEAD and change state to the brief.

For each plan task, keep the current Implementer conversation ID, status, last result and reuse/replacement decision in the canonical handoff record. Before each call, identify the task and current Implementer. Send same-task corrections, rework and rechecks as follow-up work in that conversation. A completed or idle turn, partial implementation, failed result, missing brief, division by step or file, or Tester/Reviewer finding alone does not justify a new Implementer; consolidate the missing information or findings and send them to the current one. For an initial successful call, record the returned ID; if its result is uncertain, reconcile it before another assignment.

Before a same-task replacement, establish an allowed reason: the existing context is invalid/unavailable or the Implementer cannot continue, or an approved plan/acceptance-criteria amendment requires a fresh Implementer. Record the prior conversation ID, status, reason and supporting evidence before calling. Hold if the reason is not established. After a successful call, update the current ID; reconcile an uncertain result before any further assignment. These are prompt-level procedures, not proof of automatic interception of native collaboration calls.

Replace/restart only for invalid/unavailable context or changed task boundary, except approved plan/criteria amendments require a fresh Implementer for remaining work even within the same task. Next-task and amendment assignments are handoff restarts, subject to choice reuse/restart briefs. Follow [risk-scaled execution](verification.md#risk-scaled-execution) at task boundaries.

Architect/Planner/Reviewer/Scouter return findings/questions/actions/path issues; both drafting roles preserve complete drafts. Task boundaries alone add no Tester/review. Unverified risky dependencies require boundary Tester and resolved/explicitly dispositioned findings before implementation, not blanket task gates.

<a id="local-superpowers-references"></a>
### Local Superpowers references

Supply absolute paths under the selected installed ARC directory. Architect reads `references/superpowers/brainstorming.md` and Planner reads `references/superpowers/writing-plans.md`; Implementer reads `references/superpowers/test-driven-development.md` and required relative references. A bridge role gets their text in its brief, as [Required references](#coordination-context-discipline-and-handoffs) describes. Resolve relatives within skill directories. Runtime needs no global discovery/external Skill call/automatic download. Missing/damaged files stop dependent work; report paths without global fallback. Preserve ARC approvals, ownership, TDD exceptions and executor adapters.

First required drafts follow [formal drafting boundary](planning.md#formal-drafting-boundary).

<a id="coordination-context-discipline-and-handoffs"></a>
## Context discipline and handoffs

- Follow-ups send changed fields only; mark others `unchanged` relative to a received brief. Restarts follow handoff; fresh specialists receive other fields in full.
- Send a self-contained needed subset and accessible artifacts. Omit full history/repeated instructions/raw logs. No-findings reports MAY be brief; requested full drafts remain complete. Cite locations/commands/links, investigating gaps only.
- Implementer briefs cite spec/plan task-section line ranges and needed excerpts/criteria/constraints; NEVER request whole-document reading.
- Follow [Drafting preparation/feedback](planning.md#planner-drafting-preparation-and-consolidated-feedback). Complete the initial brief and whole-draft checklist; directly revise the same spec or plan after the drafting role returns its complete first draft and self-review. Preserve the Architect path for design/brainstorming revisions.
- Before optional calls name the unresolved question/expected artifact. Skip questions already resolved by evidence/direct inspection.
- Read needed file/output ranges only (`rg -n`, `sed -n`, `head`/`tail`) and cap output. DO NOT reread unchanged context material. Already-read unchanged mandatory references/SKILL.md need no follow-up reread; newly triggered mandatory reads remain required. This reuse holds within one task only; a new task under the SKILL.md Task boundary gate re-reads SKILL.md and its triggered references.
- At plan completion or before another plan in a long session, record canonical handoff and recommend a new session. If the user continues in the same session instead, apply the SKILL.md Task boundary gate to the next request.
- Before handoff briefly state role/objective/output; after return combine findings/next stage. NEVER expose hidden reasoning/raw prompts.
- Domain guides: give each native role the absolute path of every guide chosen under [domain guides](domains/common.md) that its work needs; append the full guide text to a bridge brief, because some bridge sandboxes cannot read installed references.
- Required references: a bridge role may be unable to read installed ARC references, and a Claude bridge gets no read access outside the worktree, except the review folder of a Reviewer in a linked worktree under [Final-stage pairs](pair-final-stage-common.md#pair-final-stage). Append to its brief the full text of every installed ARC reference, or cited section, that the role must read, each under its absolute source path. Include the references that this text requires for the assigned work. State in the brief that the appended text counts as reading the file, so the role does not open the path or stop because it cannot. Typical cases are `references/superpowers/test-driven-development.md` for an Implementer, and [Pair roles](pair-collaboration-common.md#pair-roles) and [Pair messages](pair-collaboration-common.md#pair-messages) for a pair member. For a bridge member of a pair, ARC appends the TDD text of the Implementer, Pair roles and Pair messages to the member's first turn, so do not copy them into its brief. A native role still gets the path. This widens no read access. Keep the whole brief, including the turn that a pair relay adds, within 256 KiB.

Use this fixed brief order:

1. Goal
2. Criteria (IDs)
3. Exact scope/ownership: absolute workspace, branch or detached HEAD and HEAD, existing record path, files
4. Constraints/decisions
5. Evidence: paths/lines, commands, artifact links
6. Prior findings
7. Exact next objective: one bounded objective
8. Return format: conclusion, evidence locations, unresolved points, next step

For Criteria, quote the approved document text with its absolute path and line range. Identify the source of each criterion Orchestrator adds. For Evidence, cite sources by absolute path and line range.

Item 3 also carries these value fields. Omit a field that does not apply, and cite definitions by anchor instead of repeating them.

| Role | Field | Format | Omit when |
|---|---|---|---|
| Implementer | `deferredArtifacts` | Path list | The task has no deferred artifact |
| Task Tester | `concurrentTasks` | `[{taskId, paths}]` | No other unaccepted running or ready task shares the worktree |
| Task Tester | `deferredChecks` | Check command list | No check moved to the integration task |
| Implementer, Tester | `dataShapes` | `{path: key path and one example entry}` | No structured data file is edited or read as data |
| Tester | `relatedTests` | Confirmed list grouped as pinned / exact path / name reference | Never |
| Tester | `envDependentTests` | `[{test, condition, isolatedCommand}]` | No known environment-dependent test |

`concurrentTasks` lists at most 10 tasks. When one task has more than 20 paths, summarize them as directory prefixes ending in `/` that cover every original path. Above 10 tasks, cite the plan path and its Parallel Map and list only the running task IDs.

Before sending a brief, Orchestrator checks it against its sources: every cited path exists, or its parent directory exists when the role is to create it; every procedure reproduces the actual product flow and cites the code location that fixes its call order; every criterion is achievable by design; and the brief states a normalization rule for each value that changes on every run, such as a newly minted token, a timestamp or an absolute path stored in a copied home directory, together with the environment facts the role needs. Orchestrator corrects any gap before dispatch. When the work changes a rule's wording or an identifier, Orchestrator searches that wording and identifier across `shared/`, `lib/prompts/`, `lib/policy/` and `tests/` and lists every hit in the scope. Rewrite any sentence the role could read in two ways, such as an argument's direction or "writes nothing", so that only one reading remains.

Before sending the brief, Orchestrator also checks that:

- The criteria agree with each other.
- The criteria honor the plan's global constraints, including the allowed changes to existing tests.
- The criteria stay within the approved documents.
- The instructions fit the tools available to the assigned role.
- A Reviewer receives a diff file or a changed-file list.
- The canonical handoff record exists before the first Implementer assignment. If writing it is blocked, use the existing inline-record procedure.
- A bridge Tester brief carries the `Access check` list, and the granted `toolAccess` and `allowedPaths` match it.
- For each cited file over 300 lines or 10,000 characters, the brief gives the line ranges or sections to read and what each settles, or says that the whole file is in scope. For a Reviewer these ranges are starting points and never limit the assigned diff or source scope.

**Reading scope (Orchestrator):** These rules never narrow a required reference, an instruction fingerprint, a saved-document review or a final diff review.

- Before reading a file or log over 300 lines or 10,000 characters, or of unknown size, search it or list its headings, then read the matching ranges. Read it whole when a gate requires the whole file, when you review, save or approve it as a whole, or when an edit spans most of it.
- For an installed ARC reference, read the section that the gate or link names by anchor, including its subsections and the shared section it links to. When a gate names the file without an anchor, read the whole file. Record the sections read under [Instruction fingerprint](handoff.md#instruction-fingerprint).
- Reread lines already in context only after the file changed, after context was lost or compacted, or when a new task or a gate requires it. After an edit, read only the changed lines and the context they need.

**Context cost (Orchestrator):** Every model call rereads the whole conversation, so fewer calls and smaller inputs both save tokens.

- **Batch calls:** Send independent or already determined read-only calls together in one response or one command. Read the evidence for one acceptance (`git status`, `git diff`, compact `arc_status`, `arc_pair_status`) in one response. Keep separate any call that depends on an earlier result, and NEVER batch across a gate, an approval or a mutation whose result decides the next step. The only exception is `arc_batch`: it runs ARC calls that you have already decided, in order, and stops at the first one that is not allowed. It carries only the record revision and a dispatch ID. NEVER put a step in it whose other content depends on a result that you have not read. After a role completes, send its `observe` `completed` and the handoff record in one `arc_batch`, and the Git check in the same response.
- **Draft revisions:** After a complete first spec or plan draft, revise the saved document yourself; design and brainstorming corrections stay with the Architect under [planning](planning.md#planner-drafting-preparation-and-consolidated-feedback). When the drafting role must supply content, request only the added or replaced sections in full, each with its heading, not the whole document again.

<a id="coordination-context-discipline-and-handoffs-2"></a>
## Context discipline and handoffs

The [task envelope](handoff.md#orchestrator-direct-path-for-small-tasks) fits this fixed brief order: Goal carries task/path/outcome; Criteria carries IDs and checks; Exact scope/ownership carries target/state/ownership/record; Constraints/decisions carries approval, F1–F8, risk/depth and TDD; Evidence carries fingerprint and approval/check evidence; Prior findings carries changes, revalidation and holds; Exact next objective gives the bounded next goal; Return format requests evidence, limits and unresolved points. Give a new role its native profile and actual applicable instructions, not hash alone. A newly created role has no memory of earlier conversations, including those of a previous instance of the same role. When its work depends on earlier role output, such as a start summary, the brief includes that output verbatim or cites the exact absolute path of an accessible file that holds it; a reference such as "as you wrote earlier" supplies no input.

<a id="coordination-planner-dispatch-efficiency"></a>
## Drafting dispatch efficiency

Orchestrator can read a few already identified files; route material research and broad static exploration to Scouter. Drafting briefs carry path/line-verified evidence and a Read/Grep exploration budget (default about 15 for Scoped and Planned and about 30 for Architectural when no task-specific number is set; state a number before depth is chosen or for Spike work); additional broad exploration goes to Scouter, not either drafting role. A drafting-role return that stops at the budget with a Scouter request is an input hold, not a missing or failed draft: after Scouter evidence arrives, resend that stage's brief as a delta to the same drafting role instance, which counts as new input. Orchestrator MAY set a handback size limit in the brief. With a question pair, the drafting role sends a broad lookup to that pair's Scouter instead of returning it as an input hold.

Accept a complete over-budget draft whose evidence Orchestrator verifies by path and line. In the canonical handoff record, record the number of calls over budget, the reason and the acceptance basis.

<a id="models"></a>
## Models

Adjacent `models.toml` is authoritative for role models/effort. Orchestrator uses the current model. DO NOT substitute settings or reduce effort; report unavailability. Declarations prove no provider support/account access/alias resolution/actual model-effort application/concurrency/depth enforcement. New sessions reload profiles; running agents retain settings/parents. Changes do not automatically reparent or prove runtime parent behavior.

<a id="instruction-and-input-provenance"></a>
## Instruction and input provenance

Briefs identify source/applicability/version or approval/access state for user instructions, discovered workspace instructions, installed references and task inputs. Optional read recovery follows policy only; report first failure and dependent/independent work. Return missing required inputs without inventing authority/interpretation. Full fields follow [handoff](handoff.md#instruction-sources-bounded-read-recovery-visual-evidence-and-resumption).

<a id="coordination-runtime-invocation-path"></a>
## Runtime invocation path

The Orchestrator chooses the path for each ARC runtime call. Specialists return runtime needs to the Orchestrator under `mcp.specialists-deny`.

Choose the path before each ARC runtime call using the rules below.

1. Use MCP on server `arc` for every ARC runtime command except an `observe` wait without an event when `waitMs` exceeds the platform's `observeWaitLimitMs`. Use the CLI for that wait. Read the limit from `arc_system_status` or from `limitMs` in the rejection result. The same exception covers a `pair-status` wait: use the CLI when its `waitMs` exceeds that limit. An `arc_observe` or `arc_pair_status` call whose integer `input.waitMs` is above the limit returns `mcp_long_wait_unsupported` with `limitMs`. To read several workflows at once, call `arc_status_batch`. For routine status checks, such as reading `changeFingerprints`, `revision`, the target head, open findings or in-progress intents, pass `view: "compact"` to `arc_status` or `arc_status_batch`. Use `"summary"` when you need the task, check, acceptance or commit lists and `"full"` for complete records. If a `compact` hold does not identify its cause, read again with `"summary"`. Read `"full"` only when `"summary"` still does not identify the cause or `omitted` lists a value you need, such as `versionChange` or `pendingRevisions`. The CLI returns `cli_command_not_supported` for every other command and for `observe` with an event.
2. If the current host does not expose the ARC tools because registration is absent, MCP is off, or the host is unsupported (such as Grok), explain that this host cannot run the ARC workflow and stop. If MCP is off, ask the user to turn it on in `arc`. A tool that the host lists by name without a loaded schema (a deferred tool) is exposed: load it with the host's tool search, then call it. Conclude that the tools are not exposed only when the host's tool list and tool search show no ARC tool or the schema cannot be loaded.
3. If the connection is refused, the server is down, or the tool returns `isError: true`, DO NOT rerun the command through the CLI. For `runtime_version_mismatch` or `server_disabled`, ask the user to turn MCP off and back on in `arc` or upgrade ARC. The MCP server errors are `platform_not_configured`, `runtime_unavailable`, `runtime_version_mismatch`, `runtime_output_invalid`, `runtime_threw`, and `server_disabled`. A result with `exitCode` and `result` is a runtime decision. If a timeout or disconnect makes execution uncertain:
   - For mutations, DO NOT resend the command. Check state with `arc_status` or `arc_routing_status`. If that check fails, follow Stop-and-inspect. Mutations are `init`, `record`, `reconcile`, `prepare`, `result`, `prepare-dispatch`, `run-dispatch`, `observe` with an event, `resume`, `cancel`, `cleanup-dispatches`, `start-host-service`, `pair-open`, `pair-control`, `batch`, and both `handoff-record` subcommands. For `pair-open` and `pair-control`, check state with `arc_pair_status`. After an uncertain `batch`, also check `arc_routing_status` and `arc_pair_status` as its steps require, then send only the remaining steps.
   - For read-only commands, retry once through MCP. These are `status`, `status-batch`, `routing-status`, `ui-skills`, `pair-status`, and `observe` without an event.

Use `arc_handoff_record_write` and `arc_handoff_record_save_revision` for handoff records. A result with `fallback: "inline"` invokes the existing [inline procedure](git-recovery-common.md#handoff-record-write-denial). Follow Stop-and-inspect if `save-revision` fails.

On MCP, pass the host `platform` and the absolute `cwd` with each call. For a CLI `observe` or `pair-status` wait, `C` is the absolute working directory and `W` is the workflow ID. Invoke `node "$ARC_RUNTIME_ENTRY"` with the `observe` or `pair-status` arguments below and send the JSON `input` without an `event` on stdin. `ARC_RUNTIME_ENTRY` is `<platform home>/skills/arc/runtime/cli.mjs`, the generated entry file that loads the shared runtime core in `~/.arc/runtime`. Resolve it from the actual loaded skill selected by the installer, including custom homes.

| MCP tool | CLI arguments |
| --- | --- |
| `arc_init` | None: MCP only |
| `arc_record` | None: MCP only |
| `arc_status` | None: MCP only |
| `arc_status_batch` | None: MCP only |
| `arc_batch` | None: MCP only |
| `arc_reconcile` | None: MCP only |
| `arc_prepare` | None: MCP only |
| `arc_result` | None: MCP only |
| `arc_routing_status` | None: MCP only |
| `arc_prepare_dispatch` | None: MCP only |
| `arc_run_dispatch` | None: MCP only |
| `arc_observe` | `observe --cwd C --workflow W --input -` |
| `arc_resume` | None: MCP only |
| `arc_cancel` | None: MCP only |
| `arc_cleanup_dispatches` | None: MCP only |
| `arc_pair_open` | None: MCP only |
| `arc_pair_status` | `pair-status --cwd C --workflow W --input -` |
| `arc_pair_control` | None: MCP only |
| `arc_start_host_service` | None: MCP only |
| `arc_ui_skills` | None: MCP only |
| `arc_handoff_record_write` | None: MCP only |
| `arc_handoff_record_save_revision` | None: MCP only |
| `arc_system_status` | None: MCP only |
| `arc_watch_events` | None: MCP only |
| `arc_configure_preview` | None: MCP only |
| `arc_configure_apply` | None: MCP only |

The server runs outside the host CLI sandbox with the user's account permissions. MCP calls do not go through the host sandbox approval procedure. Enabling ARC MCP authorizes this execution mode. The same ARC role and operation approvals apply to both paths.

<a id="coordination-arc-batch"></a>
### Running decided calls with `arc_batch`

Pass `platform`, `cwd`, `workflow` and 1 to 10 `steps`. A step is `{tool, input}` with the full tool name and the input of that tool, plus `slug` for `arc_handoff_record_write` and an optional `view` for the record tools. Allowed tools: `arc_handoff_record_write`, `arc_init`, `arc_record`, `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_prepare_dispatch`, `arc_run_dispatch`, `arc_resume`, `arc_observe` with `started` or `completed`, and one `arc_pair_open`.

- `"$revision"` as `expectedRevision` of a record tool is the revision that the previous record step returned. It is NEVER the routing revision of `arc_prepare_dispatch`.
- `"$dispatchId:<n>"` is the dispatch that step `n` prepared, counted from 0. Use it as `dispatchId` of `arc_run_dispatch`, `arc_resume`, `arc_observe` or a member of `arc_pair_open`, or as `result.data.agentId` of `arc_result`.
- The batch stops at the first step that is not allowed and undoes nothing. `stopped.reason` is `step_not_allowed`, `server_error`, `time_limit` or `brief_input_required`. The last one means that a preparation returned tool access or UI details that belong into the brief: write the brief, then send the remaining steps.
- When `stopped.uncertain` is `true` or no response arrived, DO NOT send the batch again. Check `arc_status`, `arc_routing_status` or `arc_pair_status`, then send only the remaining steps. NEVER repeat `arc_resume` without that check.
- `accept` is allowed only as the first step, followed at most by the `commit` prepare. Send it only after the checks, your review of the diff, the progress record and staging are done.

| When | Steps |
| --- | --- |
| Preparing an assignment | `arc_record` (task) → `arc_prepare` (`assign-agent`) → `arc_prepare_dispatch` |
| Starting a bridge role | `arc_run_dispatch` → `arc_result` (assignment) → `arc_handoff_record_write` |
| Opening a pair | `arc_pair_open` → `arc_result` (assignment of a bridge Implementer) → `arc_handoff_record_write` |
| A read-only bridge role | `arc_prepare_dispatch` → `arc_run_dispatch` |
| Acceptance | `arc_prepare` (`accept`) → `arc_prepare` (`commit`) |
| After the commit | `arc_reconcile` → `arc_record` or `arc_prepare` of the next task → `arc_handoff_record_write` |

Prepare and start a bridge Implementer or Tester in two batches, because its brief states the tool access that the preparation returned.

### UI skills without Mixed routing

In standalone mode, call `arc_ui_skills` before every Implementer assignment and before every `mode: final` Tester assignment with `finalScope` `initial` or `recheck`, pass the Tester's `mode` and `finalScope` in both the prepare and the check call, and append `uiSkills.briefText` to the end of the brief unchanged. DO NOT call it for any other Tester.
For `uiSurfaces: ["none"]`, the prepare call returns no brief text: append nothing, skip the check call, and the evidence requirement below does not apply.
When the worker returns, pass the JSON of its evidence block unchanged as `uiEvidence`, or `null` when the block is missing.
If the check denies the evidence, ask the same worker to complete it and call again.
DO NOT use the result as acceptance evidence until `arc_ui_skills` returns `allow` with `phase: "check"`.
In Mixed routing, the dispatch check covers the dispatched result.
When the worker of a completed native Implementer or `mode: final` Tester UI dispatch continues with a fix or recheck of the same task, check that follow-up result with `arc_ui_skills`.

## Composite Platform Role Dispatch

With `Mixed routing`, see [Composite Platform Role Dispatch](coordination-dispatch-common.md#coordination-composite-platform-role-dispatch).
