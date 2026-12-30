# Role assignment and coordination — shared text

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

Composite native names (`Mixed routing`): Markdown-profile platforms use `arc-routing-<suffix>`; Codex uses `arc_routing_<suffix>`; the suffix is the role name. NEVER pass a model argument when spawning them. Standalone roles pair the same way without a dispatch; see [standalone pairs](pair-collaboration-common.md#pair-standalone).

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
- Required references: a bridge role may be unable to read installed ARC references, and a Claude bridge gets no read access outside the worktree. Append to its brief the full text of every installed ARC reference, or cited section, that the role must read, each under its absolute source path. Include the references that this text requires for the assigned work. State in the brief that the appended text counts as reading the file, so the role does not open the path or stop because it cannot. Typical cases are `references/superpowers/test-driven-development.md` for an Implementer, and [Pair roles](pair-collaboration-common.md#pair-roles) and [Pair messages](pair-collaboration-common.md#pair-messages) for a pair member. A native role still gets the path. This widens no read access. Keep the whole brief, including the turn that a pair relay adds, within 256 KiB.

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

- **Batch calls:** Send independent or already determined read-only calls together in one response or one command. Keep separate any call that depends on an earlier result, and NEVER batch across a gate, an approval or a mutation whose result decides the next step.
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
   - For mutations, DO NOT resend the command. Check state with `arc_status` or `arc_routing_status`. If that check fails, follow Stop-and-inspect. Mutations are `init`, `record`, `reconcile`, `prepare`, `result`, `prepare-dispatch`, `run-dispatch`, `observe` with an event, `resume`, `cancel`, `cleanup-dispatches`, `start-host-service`, `pair-open`, `pair-control`, and both `handoff-record` subcommands. For `pair-open` and `pair-control`, check state with `arc_pair_status`.
   - For read-only commands, retry once through MCP. These are `status`, `status-batch`, `routing-status`, `ui-skills`, `pair-status`, and `observe` without an event.

Use `arc_handoff_record_write` and `arc_handoff_record_save_revision` for handoff records. A result with `fallback: "inline"` invokes the existing [inline procedure](git-recovery-common.md#handoff-record-write-denial). Follow Stop-and-inspect if `save-revision` fails.

On MCP, pass the host `platform` and the absolute `cwd` with each call. For a CLI `observe` or `pair-status` wait, `C` is the absolute working directory and `W` is the workflow ID. Invoke `node "$ARC_RUNTIME_ENTRY"` with the `observe` or `pair-status` arguments below and send the JSON `input` without an `event` on stdin. `ARC_RUNTIME_ENTRY` is `<platform home>/skills/arc/runtime/cli.mjs`, the generated entry file that loads the shared runtime core in `~/.arc/runtime`. Resolve it from the actual loaded skill selected by the installer, including custom homes.

| MCP tool | CLI arguments |
| --- | --- |
| `arc_init` | None: MCP only |
| `arc_record` | None: MCP only |
| `arc_status` | None: MCP only |
| `arc_status_batch` | None: MCP only |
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

### UI skills without Mixed routing

In standalone mode, call `arc_ui_skills` before every Implementer assignment and before every `mode: final` Tester assignment with `finalScope` `initial` or `recheck`, pass the Tester's `mode` and `finalScope` in both the prepare and the check call, and append `uiSkills.briefText` to the end of the brief unchanged. DO NOT call it for any other Tester.
For `uiSurfaces: ["none"]`, the prepare call returns no brief text: append nothing, skip the check call, and the evidence requirement below does not apply.
When the worker returns, pass the JSON of its evidence block unchanged as `uiEvidence`, or `null` when the block is missing.
If the check denies the evidence, ask the same worker to complete it and call again.
DO NOT use the result as acceptance evidence until `arc_ui_skills` returns `allow` with `phase: "check"`.
In Mixed routing, the dispatch check covers the dispatched result.
When the worker of a completed native Implementer or `mode: final` Tester UI dispatch continues with a fix or recheck of the same task, check that follow-up result with `arc_ui_skills`.

<a id="coordination-management-and-observation-tools"></a>
### Management and observation tools

Four more tools on server `arc` read or change the installation instead of running a workflow command. Each takes the host `platform` and the absolute `cwd`.

| Tool | Effect | `input` |
| --- | --- | --- |
| `arc_system_status` | Read-only | optional `{checkUpdate?: boolean}`. Returns the server state with `recentErrors`, `observeWaitLimitMs` per platform, the shared runtime core state, the installation and platform state, `management.lock`, and `update`. |
| `arc_watch_events` | Read-only | optional `{platforms?, tail?, since?, verbose?}`. Returns a snapshot of recent session events for the scope of `cwd`. |
| `arc_configure_preview` | Read-only | `{mode: "reapply"}` or `{mode: "apply", hosts, roles?, settings?}`. Returns the changes, `confirmations`, `warnings` and a `fingerprint`. |
| `arc_configure_apply` | Changes the installation | the `arc_configure_preview` input plus its `fingerprint`. |

- Call `arc_configure_apply` only when the user explicitly asks for the change and after you have checked the preview from `arc_configure_preview`. Show the preview, including every confirmation, to the user first.
- If a timeout or disconnect occurs, DO NOT resend `arc_configure_apply`; check `management.lock` in `arc_system_status` and the installation state, then follow Stop-and-inspect.
- These tools have no CLI fallback: when one fails, ask the user to run `arc` (Status or Configure) or `arc watch` directly. This covers every server error these tools return (for example `server_disabled`, `platform_not_configured`, `management_unavailable`, `management_threw` and `runtime_version_mismatch`); none of them is retried through the CLI.
- A denial is not an error. `management_busy` means another management operation holds `~/.arc/management.lock`: tell the user and DO NOT retry automatically. `configure_fingerprint_mismatch` means the state changed since the preview: request a new preview and show it to the user. `configure_input_invalid` and, for `arc_system_status` and `arc_watch_events`, `invalid_request` mean the input must be corrected.
- Read a management lock by its shape. A readable lock is `{schema, pid, holder, operation, startedAt, stale}`; an empty or unparsable lock file is `{corrupt: true, path, stale}`, where `pid` and `holder` are unknown. `stale` is true when the holder process no longer exists or, for a corrupt file, when the file is at least 5 seconds old; the next management operation reclaims a stale lock. In a `management_busy` denial, `lock` may omit `stale` (treat it as unknown) and may be `null` when the lock was released right after the denial or `~/.arc/management.lock` is not a regular file. Report the holder, or the path when the holder is unknown, to the user; DO NOT delete the lock file yourself.
- To find the `observe` wait limit, call `arc_system_status` and read `observeWaitLimitMs` for the host platform.
- `server.recentErrors` in `arc_system_status` lists up to 20 failed calls since the server started, newest first, as `{at, tool, platform, kind}`. Restarting the server clears the list. Denials and holds are not recorded.
- Set `checkUpdate: true` only when the user asks about a new ARC version: it queries npm for up to 10 seconds. Otherwise `update` is `null`. `update.state` is `available`, `current` or `unknown`; when it is `unknown`, report `reason`. To upgrade, ask the user to run `arc` → Status → Upgrade.
- These tools are not available on Grok.

**Residual risks**

- Replacing the runtime core takes two directory renames, and between them `~/.arc/runtime` is briefly absent; a CLI started in that window fails with `ERR_MODULE_NOT_FOUND`, so follow Stop-and-inspect. A process that is already running keeps the modules it loaded.
- ARC refuses to replace the core while a dispatch lease is not terminal (`ARC_RUNTIME_CORE_BUSY`). A dispatch that starts right after the lease check can still race with a core replacement, because the role-routing lock is not held.
- The management tools load their code from the ARC package copy in `~/.arc/mcp/server`, so a cleared package cache or a separately updated or removed npm package does not affect them. If the package at the `packageRoot` recorded in `~/.arc/mcp/config.json` is missing or its version differs from the running server, the four management tools return `management_unavailable`; the runtime tools use only the shared core and are not affected. Ask the user to apply Configure in `arc`, which replaces the copy and restarts the server.

<a id="coordination-composite-platform-role-dispatch"></a>
## Composite Platform Role Dispatch

`Mixed routing` keeps the current session as the Orchestrator. Each role runs either as a native `arc-routing-*` profile on the host or as a bridge: a child process of the peer CLI started by the runtime. Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path): each command below is the tool in that section's table, with the same JSON object as `input`. Use the CLI only for the event-free `observe` wait specified in rule 1. The `pair-status` wait specified there also uses it. The approved execution path is described in [planning](planning.md#approved-cooperative-execution-path-within-the-repository). CLI output for that wait is one JSON line. Exit codes are allow 0, deny 2, hold 3, error 1. Every input is validated against an exact key set; a missing or unknown key is denied with `invalid_request`. `arc_routing_status` and `arc_cleanup_dispatches` accept an omitted `workflow` and then report `workflowId` as `null`. Other routing calls require `workflow`. `hostPlatform` (`codex`, `claude`, `gemini` or `grok`) and `executionEnvironment` (`codex-cli`, `claude-cli`, `gemini-cli`, `grok-cli`, `codex-desktop`, or `claude-desktop`) are caller-provided claims, not host attestations. Gemini host routing is held in this release (see the host support table below).

Choose `executionEnvironment` by where the session actually runs: a terminal CLI or TUI session, including one in an IDE integrated terminal, uses `codex-cli`, `claude-cli`, `gemini-cli` or `grok-cli` for its host. Desktop values apply only to Codex and Claude. Use them only for a session confirmed to run inside the corresponding Desktop app. NEVER infer the environment from paths or directory names (for example `~/Desktop/...`). When unsure, declare the CLI value.

Procedure, in order:

1. `routing-status` with `hostPlatform`, `executionEnvironment`. `--workflow` may be omitted, for example before a workflow exists. Reads the active revision, each role's route, profile, model and effort, platform authentication and CLI versions without reserving anything. Authentication and version probes start a child process. The Codex authentication probe refreshes the login token over the network through `codex app-server`; a permanently rejected refresh is `Unauthorized` and a probe that cannot decide is `Incomplete`.
2. `prepare-dispatch` with `hostPlatform`, `executionEnvironment`, `role` (`arc_scouter`, `arc_architect`, `arc_planner`, `arc_implementer`, `arc_tester`, or `arc_reviewer`), `expectedRevision` (the revision from step 1), `requestId`, `taskId`, and `allowedPaths` (worktree-relative path array; required and non-empty for `arc_implementer`, optional for `arc_tester` where empty or omitted allows no writes, omitted for other roles). `allow` returns `dispatchId`, the route and initial claims and reserves a lease; `hold` returns every reason with its release condition; `deny` rejects the request. Reuse of a `requestId` within the same workflow of the same repository, or a non-terminal dispatch for the same workflow, task and role in that repository, is denied with `duplicate_dispatch`. An Implementer request requires `planRef`. Use `{depth, approvalRef, documents}` for `Planned` (including the `Bounded` alias) or `Architectural`, with `documents` holding `design` and every `plan` for `Planned` and `spec` and every `plan` for `Architectural`, and `{depth, omissionReason}` for `Direct`, `Small`, `Scoped`, or `Spike`. A Tester request requires `mode` (`task`, `final`, or `baseline`). A `mode: final` Tester request also requires `finalScope` (`initial`, `shard`, or `recheck`), and `finalScope` with any other role or mode returns `invalid_request`. Supplying either key for a role other than its designated role returns `invalid_request`. `planCheck` reports the observed HEAD and each document's status when the runtime checks planning documents. For `plan_documents_uncommitted`, commit the approved documents so each is in HEAD with no staged change and its worktree content matches HEAD or the declared `pendingSha256`. For `plan_documents_unverified`, supply the approved SHA-256 of each committed approved version, obtain revised approval for committed changes beyond progress records, or resolve the Git read failure, as applicable. Prepare again after resolving the hold. An allowed Implementer or Tester dispatch returns its recorded `gate`. Both `prepare-dispatch` and `resume` enforce capacity across native and bridge dispatches. When checking capacity, they automatically cancel unstarted `reserved` leases whose `updatedAt` is at least 24 hours old and report those cancellations in `autoCancelled`. A `capacity_exhausted` hold reports `blockingDispatches`, including the total and up to 20 oldest entries with `cleanupEligible` flags. In a workflow with a `Planned` or `Architectural` Implementer, every Reviewer request is the final review: it is held with `final_tester_required` until a `mode: final` Tester created after the last Implementer finished has completed, and with `final_review_dispatch_active` while an Implementer or Tester of the workflow is not terminal. Once a Reviewer has started after such a Tester completed, a Reviewer requested during the correction loop is not held for a new final Tester. In the same workflow, a `mode: final` Tester request is held with `final_review_loop_active` once a Reviewer has started after a completed `mode: final` Tester, and with `final_scope_mismatch` when its `finalScope` does not match the workflow: `initial` matches only while no `initial` final Tester has completed and no Implementer has finished after a started final Tester was created; `shard` matches only while a non-cancelled `initial` final Tester exists and no Implementer has finished after the latest one was created; `recheck` matches only after an Implementer has finished after a started final Tester was created. A final Tester dispatch recorded without `finalScope` counts as `initial`. The recorded `gate` of a `mode: final` Tester includes `finalScope`. `finalTesterCheck` reports the basis, the last Implementer time, the candidates and the correction loop. `unobservedNative` lists up to 20 reserved native dispatches of the workflow whose start was never recorded; when one of them causes `duplicate_dispatch` or `final_tester_required`, the reasons also include `prior_native_lease_unobserved` with those dispatch IDs. The duplicate check, the final review checks and `unobservedNative` count only dispatches of the same workflow in the same repository: linked worktrees of one repository count as one repository, separate clones as different repositories, and a dispatch counts as the same repository whenever the repository of the request or of the dispatch cannot be determined. A `mode: task` Tester request for a task registered with `followUp` in the cooperative state is held with `follow_up_task_tester`. An allowed `mode: final` Tester request returns `finalTesterBrief` with the items its brief must contain.

   An Implementer or Tester request requires `uiSurfaces`: `["none"]`, or any of `web`, `app` and `terminal`. For `arc_tester`, pass `["none"]` unless `mode` is `final` with `finalScope` `initial` or `recheck`; any other value is denied. Read the returned `uiSkills` on an allowed Implementer or Tester dispatch. For a native UI dispatch, append `uiSkills.briefText` to the end of the brief unchanged. Review every `uiSkills.warnings` entry before starting the role.

   In standalone mode without `Mixed routing`, the Orchestrator uses read-only Git checks before assigning an Implementer to confirm that each approved document is in HEAD with no staged or unstaged changes, allowing an unstaged pending revision whose content matches its approved hash. This mode has no runtime check to block the assignment.
3. Native route: before spawning, compare the `[arc-routing rev <revision>]` tag in the agent list description with the `routing-status` revision. If it differs or is not shown, hold the role as `native_profile_reload_unverified` and report that a new session is required. Then spawn: Claude host Agent tool `subagent_type: "arc-routing-<suffix>"`; Codex host `spawn_agent` `agent_type: "arc_routing_<suffix>"` with the existing `fork_turns="none"` and `task_name` rules. On Grok use `spawn_subagent` with `subagent_type: "arc-routing-<suffix>"`. The revision tag appears in the `subagent_type` description. Use the returned `subagent_id` as `nativeAgentId`. The Grok child uses the session model, so its model claim remains `operator-attested`. The child has no `spawn_subagent` tool. NEVER pass a model argument. On Claude and Codex the profile decides. Record the lifecycle with `observe` using `dispatchId`, `event` (`started`, `completed`, `failed`, or `cancelled`) and `nativeAgentId`. `nativeAgentId` is required with `started` and forbidden with every other event. NEVER pass a placeholder such as `pending`: it is denied. When the spawn returns the ID only after the child ends, record `started` with that ID and then the terminal event. Record `started` right after the spawn returns the agent ID and the terminal event right after the child returns. For a native pair member, record completed only after the pair has ended; an earlier event is held with pair_owns_dispatch. An unrecorded terminal event holds only dispatches that depend on that dispatch's result. Prepare and start independent task dispatches of the same ready batch together within capacity. For a UI dispatch, pass the JSON of the worker's evidence block unchanged as `uiEvidence` with event `completed`; a missing or invalid value is denied, the lease stays `running`, and you ask the same worker to complete the block. The final Reviewer correction loop counts only a Reviewer with a recorded `started` event. A `cancelled` event is also accepted for a `reserved` native lease that was never started (without `nativeAgentId`). These are `operator-attested` claims. When a native dispatch has services started with `start-host-service`, its terminal `observe` event (`completed`, `failed` or `cancelled`) first stops them and returns `toolAccess` with `hostServices`, `evidence`, `artifactDir` and, if recovery was incomplete, `hostServiceRecovery: "warning"`; the lease is recorded as terminal either way. After the child returns, compare the `arc-routing rev: <revision>` line of its final report with the lease revision. On a mismatch, record the terminal event, reject the result, hold the role as `native_profile_reload_unverified` and apply Stop and inspect to any file change. A missing line is recorded as unverified without a hold. The line is `operator-attested`, does not replace the comparison before spawning and is omitted from text relayed to the user.
4. Bridge route: `run-dispatch` with `hostPlatform`, `executionEnvironment`, `dispatchId`, `brief` (UTF-8, at most 256 KiB, delivered on stdin only). It starts a detached supervisor and returns at once with `routeStatus` and `resultPath`. Then `observe` with `hostPlatform`, `executionEnvironment`, `dispatchId` and optional `waitMs` (0 to 600000). Use the maximum wait for each call and DO NOT run a short polling loop. With `waitMs`, `observe` returns only when the dispatch reaches `completed`, `failed`, `cancelled` or `unknown`, or when the shorter of `waitMs` and 570000 ms elapses; a transition such as `starting` to `running` does not end the wait. `observe` returns status, claims, `resultPath` and reasons; `failed` and `unknown` are reported as hold (exit 3). When waiting for a bridge result, pass `waitMs: 600000` and set the host command's own time limit to its maximum; only on a host whose maximum is 570000 ms or less, pass a `waitMs` below that maximum. A `starting` or `running` result or a cut-off wait command is not a failure: call `observe` again for the same `dispatchId`; neither alone is a reason to report failure, cancel or assign another role. An `invalid_request` denial of `prepare-dispatch` or `observe` lists each rejected input in `invalidFields` as `field`, `problem` and `expected`; correct those inputs before sending the request again. For a UI dispatch the runtime appends the UI skill text and documents to the brief; DO NOT add them yourself. While a pair is open, its relay runs and resumes the member dispatches; a direct run-dispatch or resume is held with pair_owns_dispatch.
5. `resume` with `hostPlatform`, `executionEnvironment`, `dispatchId`, `brief`. It continues the same session as a new segment only for a dispatch in `completed` or `failed` state with a recorded session ID and an unchanged active revision (otherwise `revision_changed`). All flags are re-specified, the concurrency limit is checked again, and a session ID mismatch makes the state `unknown`. `unknown` and `cancelled` dispatches cannot be resumed. New Tester or Reviewer assignments never reuse a session. In a workflow with a `Planned` or `Architectural` Implementer, `resume` of a `mode: final` Tester is held with `final_review_loop_active` once a Reviewer has started after a completed `mode: final` Tester, and with `final_scope_mismatch` when an Implementer of the workflow finished after that Tester was created, in which case a fresh `mode: final` Tester with `finalScope: recheck` is prepared instead. `resume` of a `mode: final` Tester is held with `final_review_reserved` while a Reviewer of the workflow is reserved but not started; cancel that reservation, resume the Tester, and prepare the Reviewer again after the Tester completes. When the supervisor started but its start could not be recorded, `run-dispatch` or `resume` holds with `dispatch_start_unrecorded` after stopping that supervisor and restoring the worktree record (`startCleanup`). A supervisor launches the CLI only after it sees its own start recorded, so a `reserved` bridge lease never has a running child. After `resume`, read the result at the `resultPath` returned by `resume` or `observe`; the top-level `result.md` keeps the result of the first segment. A bridge UI dispatch whose final report has no valid evidence block becomes `failed` with `ui_evidence_required`; resume the same dispatch and ask only for a final report with the complete block.
6. `cancel` with `hostPlatform`, `executionEnvironment`, `dispatchId`. A `reserved` lease (native or bridge) becomes `cancelled` at once; a `starting` or `running` native lease is denied and is closed with `observe` events. A cancelled `unknown` lease keeps its recorded reasons. A running child gets SIGTERM, a 10 second grace, then SIGKILL; the result is `cancelling` and `cancelled` is recorded only after exit is observed. A reused PID or missing child information (including a `starting` lease whose supervisor is lost and that has no child record) is left unchanged and the result is hold, because exit cannot be observed; clean it up manually.
7. For `capacity_exhausted`, show the user the `cleanupEligible` entries in `blockingDispatches`. Ask the user to identify dispatches that have ended or can be cleared, accounting for any that may still be active in another session. Call `cleanup-dispatches` only after the user explicitly approves the specific entries to clear, and record that approval in `approvalRef`. Pass `hostPlatform`, `executionEnvironment`, `approvalRef`, and `dispatches`, using each approved entry's observed `dispatchId`, `state`, and `updatedAt`. The command checks eligibility and those observed values again before cancelling leases across workflows, and returns `cleaned` and `skipped`.

<a id="coordination-host-rules"></a>
### Host rules

| executionEnvironment | Claude target | Codex target | Gemini target | Grok target |
|---|---|---|---|---|
| `claude-cli` | Native, all roles | Bridge, all roles | Bridge, read roles only (GG1 `fail`; Implementer/Tester held as `permission_scope_unverified`) | Bridge, all roles |
| `codex-cli` | Bridge, all roles | Native, all roles | Bridge, read roles only (GG1 `fail`; Implementer/Tester held as `permission_scope_unverified`) | Bridge, all roles |
| `gemini-cli` | Held (`capability_not_verified`; GG2 `fail`, `compositeHost` off) | Held (`capability_not_verified`; GG2 `fail`, `compositeHost` off) | Held (`capability_not_verified`; GG2 `fail`, `compositeHost` off) | Held (`capability_not_verified`; GG2 `fail`, `compositeHost` off) |
| `grok-cli` | Bridge, all roles | Bridge, all roles | Bridge, read roles only (GG1 `fail`; Implementer/Tester held as `permission_scope_unverified`) | Native, all roles |
| `claude-desktop` | Held (`environment_unverified`) | Held (`environment_unverified`) | Held (`environment_unverified`) | Held (`environment_unverified`) |
| `codex-desktop` | Held (`environment_unverified`) | Held (`environment_unverified`) | Held (`environment_unverified`) | Held (`environment_unverified`) |

Read roles are Scouter, Architect, Planner and Reviewer. The table shows which routes the recorded gates permit; apply the host rules and check each dispatch result. In this release a Grok session cannot host ARC because the ARC runtime tools are not available there; the `grok-cli` row only records measured routes.

**Claude**

- Approval: No per-call ARC approval gate.
- Target home probe: None.
- Desktop: Held as described below.

**Codex**

- On a Codex host ask the user for escalation approval each time the CLI runs an event-free `observe` wait, because it may write `CODEX_HOME`. The runtime does not check this approval. Without approval or on failure the result is `host_sandbox_blocked`. Use `arc_start_host_service` through MCP.
- In a Codex host sandbox writes to `CODEX_HOME` are denied (G2). A refused CLI wait approval or denied write is `host_sandbox_blocked`. Detached supervisor survival itself was observed under variant conditions, and native routes there remain supported.
- Target home probe: None.
- Desktop: Held as described below.

**Gemini**

- Approval: Hold the host pending live host measurement (GG2). The registry lists `gemini` and `gemini-cli`, but `compositeHost` is off.
- Target home probe: See the shared probe rule below. The capability hold applies before the probe.
- Desktop: No Desktop value.

**Grok**

GK2 is `approval`.

- On a Grok host start the session with `grok --permission-mode default` (ask), keep the platform-default sandbox off, and ask the user for approval each time any runtime command (`routing-status`, `prepare-dispatch`, `run-dispatch`, `observe`, `resume`, `cancel`, `cleanup-dispatches`) runs; NEVER use auto-review, `/auto`, `bypassPermissions`, `--always-approve` or `--yolo`, and DO NOT choose `Always allow`, which saves `permission_mode = "always-approve"` to the Grok config. Spawn with `spawn_subagent` only roles whose route is `native`; Grok can also list Claude `arc-routing-*` profiles, which remain bridge roles. The runtime does not check this approval; asking for it is an Orchestrator obligation. A denied write (for example by a host sandbox) is `host_sandbox_blocked`; ARC does not detect whether the host sandbox is on.
- Target home probe: See the shared probe rule below.
- Desktop: No Desktop value.

<a id="coordination-shared-host-rules"></a>
#### Shared host rules

- On a Grok or Gemini host, bridge `prepare-dispatch`, `run-dispatch` and `resume` first check that the target platform home is writable: a denied write is `host_sandbox_blocked`, a missing home is `activation_unverified`, and a probe file that cannot be removed is reported in `residualPaths`.
- On Desktop hosts (`codex-desktop`, `claude-desktop`) every role (native and bridge) is held as `environment_unverified` in this release; the manual checklist in the ARC operation guide is a list of manual checks for a future ARC update that may change the support status, and recording it releases nothing. Even then `supportStatus` is at most `unverified`.

<a id="coordination-bridge-target-rules"></a>
### Bridge target rules

- Bridge prepare, run and resume hold `permission_scope_unverified` when `allowedPaths` cover `.`, `.git`, `.claude`, `.claude/settings*.json`, `.codex` or `.codex/config.toml`; any change to `.git` config, hooks or info (except `info/refs`, which `git update-server-info` may rewrite after a fetch or gc; that change alone is recorded under `tolerated.control`), `.claude/settings*.json` or `.codex/config.toml` fails the dispatch as `permission_violation_observed` regardless of role and `allowedPaths`, and Grok writing roles also fail on changes to the security keys of the Grok home `config.toml` or to its `sandbox.toml`.
- All bridge children: Apply the shared child guard in [Shared dispatch rules](coordination.md#coordination-shared-dispatch-rules). The guard denies routing commands only; native delegation inside a child follows each platform's Delegation item below.

**Claude**

- Writing roles: Claude bridge `arc_implementer` and `arc_tester` run with recorded sandbox settings on every host and are held as `permission_scope_unverified` when an injected G1 fails or settings are missing (G1). Claude Implementer/Tester bridges also deny writes under `.git` (permission rules and sandbox `denyWrite`), and are held as `permission_scope_unverified` when the worktree `.claude/settings.json` or `.claude/settings.local.json` would widen their scope (additional directories, allow rules for tools outside the safe list (Bash, Read, Grep, Glob, WebFetch, WebSearch), hooks, sandbox or defaultMode).
- Permission claim: Compare the `init` event with the expected tools and permission mode. If `init` is missing, the `permissions` claim is `unverified`. If the tools or permission mode differ, the claim is `unverified` and the reason is `permission_scope_mismatch`.
- Delegation: Role instructions forbid re-delegation. Claude children expose no Task tool.
- Execution confirmation: Check the stream session identity and model, transcript effort, and the observed terminal result.

**Codex**

- Gate: G4 applies to every Codex bridge role. G4 `pass` permits dispatch; a failed G4 holds as `permission_scope_unverified`.
- Writing roles: Codex `workspace-write` may reach beyond the worktree (G5): writes outside the worktree are outside post-run detection. A child that can write the anchor home's `arc-role-dispatch` directory can also forge worktree records, so its out-of-scope paths can be recorded under `tolerated.attributed` instead of failing the dispatch.
- Permission claim: For a Codex bridge the `permissions` claim is at most `operator-attested` and notes `user-config-mcp-not-controlled`, because the child loads the user's Codex configuration (for example MCP servers), which ARC does not control; its `supportStatus` is therefore never `verified`.
- Delegation: Codex rollout checks apply. The re-delegation of a Codex child is not blocked, and a spawn found afterwards in its rollout fails the dispatch as `delegation_observed` (G3).
- Execution confirmation: Check the rollout for model, effort, sandbox mode and approval policy, and check the observed terminal result.

**Gemini**

- Writing roles: Gemini bridge `arc_implementer` and `arc_tester` are held as `permission_scope_unverified` while GG1 is `fail`. Scouter, Architect, Planner and Reviewer remain supported.
- Permission claim: The worktree snapshot covers only Git-visible worktree changes.
- Delegation: The dispatch record reports `unverifiedContracts.delegation` as `undetectable`.
- Execution confirmation: Check the stream session ID against the recorded ID, the observed model and the terminal result. Effort stays `unverified`.

**Grok**

- Writing roles: Grok bridge `arc_implementer` and `arc_tester` use a per-dispatch sandbox profile and require a verified `ProfileApplied` event after execution (GK1), with read-role behavior unchanged. Writing roles are held as `permission_scope_unverified` if GK1 is anything other than `pass`.
- Grok records `ProfileApplied` itself in a file the child can write. If a Grok version neither applies the profile nor emits the event, a single forged candidate is indistinguishable from a genuine one. A forgery alongside a genuine event fails the two-candidate check.
- On cancellation, the events check adds no `permission_scope_mismatch` if a valid events file has no matching `ProfileApplied` candidate or the file was absent both before and after execution. Other reasons still apply.
- Permission claim: The worktree snapshot covers only Git-visible worktree changes.
- Delegation: The dispatch record reports `unverifiedContracts.delegation` as `undetectable`.
- Execution confirmation: Check the stream session ID against the recorded ID, the observed model and the terminal result. Effort stays `unverified`.

**All platforms**

- Snapshot attribution: A bridge dispatch compares Git-visible snapshots of its workspace taken before and after its run. A changed path outside the dispatch's own `allowedPaths` is excluded from that comparison only when it lies within the `allowedPaths` of another bridge `arc_implementer` or `arc_tester` dispatch in the same worktree whose run overlapped, and the runtime records each excluded path with the owning dispatch IDs under `tolerated.attributed`. Any other change in that worktree during the run, including one made by a native role or by Orchestrator, is attributed to the dispatch and fails it as `permission_violation_observed`; HEAD, branch, ref and control-file changes are judged without this exclusion. Bridge dispatches that share one worktree MAY run concurrently when their `allowedPaths` do not overlap, and an empty `allowedPaths` overlaps nothing; run and resume hold `allowed_paths_overlap` while a bridge dispatch in that worktree whose state is `starting`, `running` or `unknown` has overlapping `allowedPaths`, so overlapping dispatches run one at a time. While a native Implementer or Orchestrator writes in a worktree, no bridge dispatch uses that worktree as its workspace. While a bridge dispatch whose workspace is a worktree is `starting`, `running` or `unknown`, Orchestrator makes no commit, branch move or other ref change in that worktree. This applies to every bridge role, including a Tester with empty `allowedPaths` and read-only roles: each dispatch compares `git status` snapshots of its worktree taken before and after its run, and a commit removes the committed paths from that listing, so the running dispatch can record them as its own change and fail as `permission_violation_observed`. Accepting a branch fast-forward does not prevent this. Use the [bridge commit window](#bridge-commit-window). Dispatches whose workspace is a different checkout, such as the base worktree, MAY run in parallel. Orchestrator also stages nothing in a worktree that a bridge dispatch is using: a changed `git status` code counts as a dispatch change.

<a id="bridge-commit-window"></a>
#### Bridge commit window

Use this before recording a verified task's progress while a bridge dispatch whose workspace is the same worktree is `starting`, `running` or `unknown`.

1. Prepare, start or resume no dispatch, of any role, whose workspace is that worktree.
2. Wait until every running dispatch there is terminal. Resolve `unknown` first; make no commit before it is resolved.
3. One task at a time, record, stage, accept and commit only that task's paths, and verify SHA, content and HEAD after each commit under [commit](commit-common.md#shared-checkout-coordination).
4. Reassess readiness and resume dispatching, including tasks these commits released.

A dispatch whose workspace is a different checkout is unaffected. Without a starting, running or unknown bridge dispatch in the worktree, commit right after acceptance.

Before any commit in a worktree with an open pair, pause every pair there with arc_pair_control, wait until each is paused, commit, then resume.

<a id="coordination-bridge-tool-access"></a>
### Bridge tool access

**Access check before a bridge Tester.** Before every `prepare-dispatch` for an `arc_tester` whose route is `bridge`, in every `mode`, Orchestrator writes an `Access check` list and derives `toolAccess` and `allowedPaths` from it. A default grant is not evidence of this check: it covers loopback and toolchain presets, never an external domain or a browser.

1. List every command and behavior check in the planned brief. For each, read what it actually runs (script definition, configuration, the sources it builds, earlier logs) and record its external domains, browser use, written paths and host-only operations. Write `none` with its basis, or `unknown` when it cannot be determined; NEVER leave an entry out.
2. Domains: request `network: "domains"` with the exact names (1 to 16, no wildcard). For example, a Next.js build that uses `next/font/google` needs `fonts.googleapis.com` and `fonts.gstatic.com`. Also find the accesses a tool makes on its own, such as telemetry, and either disable them in the command (for Next.js, `NEXT_TELEMETRY_DISABLED=1`) or request their domain; a Codex bridge stops the whole command at the first denied domain. A domain grant reaches only tools that use the proxy environment variables. The built-in `fetch` of Node v22.18.0, Maven, the Gradle wrapper download and direct TCP did not connect, so treat a command that depends on one of them as host-only. On a bridge other than Codex, `curl` (exit 60) and `pip3` (`SSLCertVerificationError`) fail TLS certificate verification for a granted domain while `npm` and `uv` succeed, so treat a command that depends on `curl` or `pip3` as host-only on such a bridge; Node `fetch`, Go and Cargo were not measured there. A domain grant also removes secret environment variables (for example names containing `TOKEN` or `API_KEY`; a bridge other than Codex can still show a name such as `CLAUDE_CODE_MESSAGING_TOKEN` on Claude, origin unconfirmed) and denies reads of credential files such as `~/.npmrc`, so a check that needs them is host-only. It denies `~/.gitconfig` too, so set `GIT_CONFIG_GLOBAL=/dev/null` for `git` and for commands that call it. On a Claude bridge, `next build` with `next/font/google` failed on Turbopack with both domains granted but passed with `--webpack`: use `--webpack` when the criterion does not depend on Turbopack, otherwise treat the build as host-only. NEVER request `full` to avoid listing domains.
3. Browser: request `browser-cdp` for `agent-browser`, or `browser-playwright-chromium` for a Playwright client. The supervisor starts the browser outside the sandbox and stops it. Tester NEVER launches a browser inside the bridge sandbox, and Orchestrator does not launch one from a shell for it. `agent-browser` cannot save a file download over `--cdp`, so a download check is host-only.
4. Written paths: use scratch first. A Git-ignored worktree path needs no entry. Put a tracked or non-ignored path that the command changes in `allowedPaths`, and state in the brief that only that command MAY change it and who restores or removes the result. An `allowedPaths` entry that ends with `/` covers every path under that directory and any other entry covers only that exact path, so end a directory entry with `/`. ARC checks `allowedPaths` against the Git-visible changes after the run: a bridge does not block a write to an unlisted worktree path, and the dispatch then fails with `permission_violation_observed`. Redirect a path outside the worktree to scratch through a preset or environment variable; otherwise the command is host-only.
5. Host-only: list the item in the brief as an expected environment constraint. Tester does not attempt one that would launch an app or a browser or change host state. When the bridge CLI refuses a command because it requires approval, Tester reports the exact command and message as an environment constraint and does not work around the refusal. On a bridge other than Codex, the CLI can refuse `<command>; echo "exit=$?"`, `node -e "..."` and `cd <dir> && VAR="$ARC_SCRATCH_DIR/..." <command>` while it has run single commands, pipes and `cd <dir> && <command>`, and its shell tool can show `Exit code N` only for a nonzero exit. So for such a bridge the brief lists each command on its own without an appended status `echo` or inline `node -e` code, and tells Tester to read a variable such as `ARC_SCRATCH_DIR` with `printenv` and write its literal value into an environment assignment (its approval was not measured); a refusal of the command as written is still reported, not worked around. The user choice under **Command execution** in [verification](verification.md#test-scope-and-result-comparison) still applies.
6. An explicit request replaces the default, so pass all six keys and include the preset of each toolchain marker the checks use. If an `allow` returns a `toolAccessSuggestion` the checks need, `cancel` that reserved dispatch and prepare again with a new `requestId` and the whole suggested object.
7. The brief carries the `Access check` list, the granted access and every `toolAccess.conditions` entry. For an `unknown` entry it tells Tester to report the denied host or path.
8. When a report shows a need the list missed, correct the list and offer the user a new bridge Tester with the corrected request for the blocked checks, alongside the existing choices.

The Orchestrator requests `toolAccess` only for the current bridge dispatch when the approved task needs it (D-a). For a bridge Tester, the access check above decides that need. Use scratch first. Scouter, Architect, Planner and Reviewer cannot request `toolAccess`. Implementer MAY request loopback, registered path or socket IDs, and the `ci`, `daemon-off` and `polling` presets. Tester MAY also request domain-scoped or full network access and registered browser services, subject to the platform gates. On Codex and Claude, the Chromium Playwright service gate has the value `conditional`, and the gates for full network access and the Firefox and WebKit Playwright services have the value `held`. On Gemini all of these gates are `held`; on Grok they are `unmeasured`. `prepare-dispatch` grants a bridge `arc_implementer` or `arc_tester` dispatch whose assignment has no `toolAccess` a default access: the loopback access `{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}` plus each toolchain preset whose marker it finds in the worktree root or the current directory, whose platform gate is `pass` or `conditional` and whose preflight succeeds, except `dotnet`. It reports the granted access in `toolAccessDefault`, and a marker preset left out of the default remains in `toolAccessSuggestion`; when the loopback access itself cannot apply, the dispatch proceeds without a default. NEVER enable any other additional access by default for Implementer or Tester, and NEVER enable additional access by default for a native route or another role. An explicit `toolAccess`, including one whose `network` is `null`, replaces the default. When `toolAccessDefault.applied` is `false`, the Implementer or Tester brief states that loopback is unavailable with its reason, and the role reports a failure to bind or connect to loopback as an environment constraint. Implementer and Tester connect over loopback only to servers that their assigned commands start and, for Tester, to the endpoint of a granted host service. Check the dispatch's `toolAccess.conditions` when a grant is conditional. A native route MAY request only the `toolAccess` `{"network": null, "domains": [], "unixSockets": [], "paths": [], "services": ["browser-playwright-chromium"], "envPresets": []}`; any other native request is `permission_scope_unverified`. After an `allow`, start the service with `start-host-service` (stdin `hostPlatform`, `executionEnvironment`, `dispatchId`) before creating the native Tester. Once a call has tried to start the service, later calls for the same dispatch are denied; a `hold` returned before that MAY be retried after its cause is fixed. Close a failed dispatch with `cancel` or an `observe` `failed` event and prepare a new one.

Bridge Implementer and Tester MAY also request `bundler`, `cargo`, `deno`, `dotnet`, `go`, `gradle`, `maven`, `pnpm`, `poetry` and `uv`, subject to the platform gates. When `prepare-dispatch` offers a non-null `toolAccessSuggestion.toolAccess`, use the entire object in a new `prepare-dispatch` call if the approved task needs it. An explicit request replaces the default. The Implementer or Tester brief carries every entry of the granted `toolAccess.conditions`, including entries from a default grant; follow these execution conditions, including flags such as `--offline`, `-o`, `--no-restore` or `--cached-only` when applicable.

ARC grants bridge write-role permissions through `toolAccess`. It does not honor user-level CLI permission additions from Codex `writable_roots` or `network_access` or from Claude, Grok or Gemini user sandbox settings. If a G8 sandbox key is present for Claude, Grok or Gemini, `prepare-dispatch` holds the bridge write-role dispatch with `permission_scope_unverified`.

Use `ARC_SCRATCH_DIR` for temporary files and put files that MUST survive the dispatch in `ARC_EVIDENCE_DIR` for supervisor collection. Read `ARC_HOST_SERVICES_FILE` for service endpoints when a host service was granted. When a host-only operation blocks a check, report it as “environment constraint (host only)” and identify the blocked check and what remains unverified. Host-only operations include process inspection (`ps`, `pgrep`), Docker, writes to actual CLI authentication or configuration, dependency installation and its remote fetches, Git writes, Cypress, and Keychain operations. The Orchestrator handles host verification within existing authority. For `browser-cdp`, read `url` from its `services.json` entry and pass `--cdp <url>` to every `agent-browser` command. Save screenshots in `ARC_EVIDENCE_DIR`. This browser reaches only `127.0.0.1` and `localhost`, even when the dispatch has granted domains; a criterion that depends on an external page resource stays unverified. Load the client from the `services.json` entry with `createRequire(client.packageJson)(client.name)` and call `chromium.connect(wsEndpoint)`. On a native route only the browser process is isolated and the Tester client runs on the host. If the host sandbox blocks the connection, the Tester asks for escalation approval for each browser command; if it cannot ask or approval is refused, it reports the blocked checks and unverified scope as an environment constraint (host only), and the Orchestrator performs the host verification.

<a id="coordination-shared-dispatch-rules"></a>
### Shared dispatch rules

- Bridge children receive the profile instructions only and NEVER load ARC `SKILL.md`. Role instructions forbid re-delegation.
- Fixed timeouts: `arc_implementer` 60 minutes, `arc_tester` 60 minutes, others 20 minutes. At timeout the child group is terminated; `failed` is recorded only after observed exit, otherwise `unknown`.
- `unknown` (`terminal_state_unverified`) keeps its slot and is never released or re-run automatically. After a supervisor loss, inspect the dispatch in `<anchor home>/arc-role-dispatch/` and its artifacts under `<gitCommonDir>/arc/workflows/<workflowId>/dispatches/<dispatchId>/` and perform manual cleanup. ARC does not delete or release such leases, nor residual lock files, automatically; it reports them. Only leases in `completed`, `failed` or `cancelled` for more than 30 days are pruned.
- Active bridge dispatches block publishing the composite configuration (`Active bridge dispatches: <ids>`); finish or cancel them first. Native leases do not block.
- `execution_identity_unverified` (no session ID was obtained) is recorded by the supervisor after exit and exposed by `observe`; `resume` holds with it for a dispatch without a session ID. The `run-dispatch` response and `prepare-dispatch` never carry it.
- A leftover orphaned process group after the child leader exits by itself is reaped (SIGTERM, grace, then SIGKILL) before the post-run snapshot is taken, and `orphanGroupReaped` is recorded; if the group cannot be observed gone the dispatch is `unknown` (`terminal_state_unverified`) and keeps its slot.
- Post-run detection compares the changed paths, `HEAD`, the branch and every Git ref. These ref changes are not violations and are recorded in the dispatch record under `tolerated.refs`, because Git activity outside the dispatch produces them and detection cannot tell who made them: remote-tracking refs (`refs/remotes/**`), tags that did not exist before the run, and branches checked out by another registered worktree before or after the run. If the worktree list cannot be parsed, does not include the dispatch worktree, or lists it on a different branch than its `HEAD`, no branch is tolerated this way. Any other ref creation, deletion or movement is a `permission_violation_observed` for every role, including any other change to the dispatch worktree's own branch, branches checked out by no worktree, and moving or deleting an existing tag. A fast-forward of the dispatch worktree's own branch is not a violation, and is recorded under `tolerated.refs` with its committed paths under `tolerated.commitPaths`, when the branch did not change, the new commits include no merge commit, there are at most 100 of them touching at most 10,000 paths, and, for `arc_implementer` and for `arc_tester` with non-empty `allowedPaths`, every path they add, modify, delete or rename is within the role's `allowedPaths`. For read-only roles and for `arc_tester` without `allowedPaths` the path check is skipped, so their fast-forward commits pass on the other conditions alone. Detection cannot tell who made these commits. A rejected fast-forward is a `permission_violation_observed`, and its out-of-scope paths are listed in `changedPaths`. Switching the branch, rewriting history, a detached `HEAD` move or a move on an unborn branch remains a violation. Each `tolerated` list keeps at most 100 sorted names, and `tolerated.truncated` is set when a list is longer. Changes to Git-ignored paths are outside post-run detection, except the control files listed above.
- `ARC_BRIDGE_CHILD` is set in the environment of every bridge child; routing commands are denied in a process that has it. Re-running `codex exec`, `claude -p`, `gemini` or `grok` through a shell is outside `delegation_observed` detection.
- CLI versions are not restricted. `routing-status` and bridge `prepare-dispatch` report the parsed `<cli> --version` result (`cliVersion.version`, or `null` with a `reason`) for information only; no version holds a native or bridge route.
- There is no automatic fallback, substitution or retry. On any hold, deny or failure, report the reasons and release conditions and DO NOT use another model or platform. Run `routing-status` again only after the condition changed. Bridge dispatches count in the instance ledger; see [limits](limits.md).
- After an ARC upgrade that changes the cooperative runtime version, run Configure again; until then routing holds as `activation_unverified`.
