[English](harness-operation.md) | [한국어](harness-operation-ko.md)

# How the ARC harness operates

## Contents

- [Guide](#guide)
  - [Overview](#overview)
  - [What ARC installs](#what-arc-installs)
    - [Platform homes and files](#platform-homes-and-files)
    - [ARC MCP service](#arc-mcp-service)
  - [Install, update, remove](#install-update-remove)
    - [Upgrade and downgrade](#upgrade-and-downgrade)
    - [Legacy migration](#legacy-migration)
    - [Uninstall](#uninstall)
  - [Status and authentication](#status-and-authentication)
  - [Routing modes](#routing-modes)
    - [Bridge dispatch lifecycle](#bridge-dispatch-lifecycle)
  - [Execution support](#execution-support)
    - [ARC MCP calls](#arc-mcp-calls)
    - [Host environments](#host-environments)
  - [Management and observation tools](#management-and-observation-tools)
  - [UI skills](#ui-skills)
  - [Working alongside a running bridge](#working-alongside-a-running-bridge)
  - [Implementer–Tester pairs](#implementertester-pairs)
    - [Six pairs and where they work](#six-pairs-and-where-they-work)
    - [How a pair runs](#how-a-pair-runs)
    - [Corrections in the final stage](#corrections-in-the-final-stage)
    - [Work without a plan](#work-without-a-plan)
    - [Questions while drafting](#questions-while-drafting)
    - [Checks during the final review](#checks-during-the-final-review)
    - [Pairs in Standalone](#pairs-in-standalone)
    - [The `arc-pair` server and permissions](#the-arc-pair-server-and-permissions)
    - [When a pair pauses](#when-a-pair-pauses)
    - [Stopping and undoing pairs](#stopping-and-undoing-pairs)
  - [Watch](#watch)
    - [Event kinds](#event-kinds)
  - [Workflow contracts](#workflow-contracts)
    - [Difficulty levels](#difficulty-levels)
    - [From approval to acceptance](#from-approval-to-acceptance)
- [Reference](#reference)
  - [Mixed routing](#mixed-routing)
  - [Bridge contracts](#bridge-contracts)
  - [Post-run detection limits](#post-run-detection-limits)
  - [Bridge tool access](#bridge-tool-access)
    - [Platform defaults](#platform-defaults)
    - [Tool categories](#tool-categories)
    - [Access mechanisms](#access-mechanisms)
    - [How to evaluate access](#how-to-evaluate-access)
    - [Request contract](#request-contract)
    - [Toolchain preset defaults and suggestions](#toolchain-preset-defaults-and-suggestions)
    - [User-level CLI permissions](#user-level-cli-permissions)
    - [Dispatch cleanup after upgrade](#dispatch-cleanup-after-upgrade)
    - [Gates and conditions](#gates-and-conditions)
    - [Operational limits and findings](#operational-limits-and-findings)
    - [Playwright Chromium setup](#playwright-chromium-setup)
    - [Codex host approvals](#codex-host-approvals)
    - [Host service recovery](#host-service-recovery)
  - [Maintenance and source map](#maintenance-and-source-map)
    - [Development commands](#development-commands)

## Guide

### Overview

Read the [Guide](#guide) for installation and everyday operations, and the [Reference](#reference) for routing, bridge access, and maintenance.

The [Claude](../claude/skill/SKILL.md), [Codex](../codex/skill/SKILL.md), [Gemini](../gemini/skill/SKILL.md) and [Grok](../grok/skill/SKILL.md) skills define the workflow contracts with their references and profiles.

Open a new session after changing settings.

### What ARC installs

Install, routing publication, and routing locks reject symlinked platform homes and parents.

#### Platform homes and files

![One platform home contains the ARC skill and settings, specialist profiles, and managed platform instructions](images/install-layout.svg)

| Component | Claude Code | Codex | Gemini CLI | Grok CLI |
|---|---|---|---|---|
| Home | `~/.claude`; conflicting `CLAUDE_CONFIG_DIR` rejected | `~/.codex` or `CODEX_HOME`, resolved relative to the CLI working directory if needed | `~/.gemini`; any `GEMINI_CLI_HOME` rejected | `~/.grok`; any `GROK_HOME` rejected |
| Skill | `skills/arc/` | Same | Same | Same |
| Models | `skills/arc/models.toml` | Same | Same | Same |
| Run mode and language | `skills/arc/settings.toml` | Same | Same | Same |
| Limits | `skills/arc/limits.toml` | Same | Same | Same |
| Six specialist profiles | `agents/arc-*.md` | `agents/arc-*.toml` | `agents/arc-*.md` | `agents/arc-*.md` |
| Managed instructions | `CLAUDE.md` | `AGENTS.md` | `GEMINI.md` | `AGENTS.md` |
| Native settings | `settings.json` | `config.toml` | Existing settings preserved | `config.toml`, ARC-managed `[compat.claude]` entries only |

- Codex uses `model_reasoning_effort`. Claude, Gemini, and Grok use `effort`. The Orchestrator uses the conversation model.
- Configure lists packaged candidates. Model access varies by account. Saved pairs missing from the catalog stay visible and require reselection before Apply. Response language changes apply to new sessions.

#### ARC MCP service

| Situation | Behavior |
|---|---|
| Install | ARC installs its local MCP server, a full copy of the ARC package, configuration, and access token under `~/.arc/mcp`. ARC MCP is on after the first install. Install or Apply keeps any earlier Off choice. |
| MCP is on | ARC runs it as a user service (launchd on macOS, systemd on Linux, a sign-in startup entry on Windows) on `127.0.0.1`, accepts connections only there, and registers server `arc` with installed Claude Code, Codex, and Gemini CLI. |
| Windows | The server starts at sign-in from the current user's `HKCU` Run entry without a console window and restarts 2 seconds after an abnormal exit. No administrator rights are needed. A server turned on from an administrator terminal cannot be stopped from a normal one: turn it off from an administrator terminal, or turn it off from a normal one, then sign out and sign in again. |
| Grok | ARC can be installed on Grok, and Grok can be used as a bridge target. ARC MCP is not supported in a Grok session, so a Grok session cannot run an ARC workflow. |
| An `arc` entry you created yourself | Left untouched and shown as `user entry preserved`. |
| View or switch | Use `arc` → Status to view the MCP connection map or turn ARC MCP on or off. Change the MCP server value, then choose Apply and confirm to apply it; Back discards the change. |
| Off | Stops the service and removes ARC's registrations; `~/.arc/mcp` stays. |
| Environment values | Values, including development tool paths such as `JAVA_HOME`, are saved when you install, upgrade, or turn MCP on. After changing them, run Configure → Apply again, or set MCP to Off and then On in `arc` → Status, applying and confirming each change. Applying an unchanged MCP server value in Status does not save them. |
| Shared runtime core | The runtime core that every platform home's `skills/arc/runtime/cli.mjs` entry loads is installed once in `~/.arc/runtime`. Management operations are serialized through `~/.arc/management.lock`. |

![Install starts the ARC MCP user service and registers server arc with Claude, Codex, and Gemini unless you turned MCP off earlier; arc → Status turns it on or off, and Uninstall removes registrations, the service, and ~/.arc/mcp](images/mcp-lifecycle.svg)

### Install, update, remove

Run `npm install --global @yunhozz/arc` then `arc`, or use `npx --yes @yunhozz/arc`. See [Install](../README.md#install) for requirements. Management and watch require interactive input and output, including watch with `--json`. `arc --help`, `arc --version`, and `arc watch --help` work without a terminal.

From a checkout, run `./install.command`, or `.\install.cmd` on Windows. If `node_modules` is missing, it installs dependencies with `npm ci --ignore-scripts`, which requires network access. It then checks generated files and rebuilds them if needed before starting ARC.

On Windows, a change that needs a file or directory symlink is held as `symlink_privilege_required` while Developer Mode is off; turn on Developer Mode or remove the link. A regular ARC install contains no links.

| Operation or mode | Action and confirmation |
|---|---|
| Settings | Configure defaults to Supervised, English and 5 concurrent subagents. Edited mixed fields apply across participants. For the gates Full Auto can decide, see [Claude](../claude/skill/references/planning.md#full-auto-run-mode) · [Codex](../codex/skill/references/planning.md#full-auto-run-mode) · [Gemini](../gemini/skill/references/planning.md#full-auto-run-mode) · [Grok](../grok/skill/references/planning.md#full-auto-run-mode). |
| Standalone | Apply updates the selected home. Confirm switching out of Mixed, which restores standalone profiles before the selected operation. |
| New or same-participant Mixed | Install in anchor order, then publish at the anchor. |
| Changed Mixed participants | Preview the mode, install additions and restore departing homes to standalone. Moving the anchor is held while dispatches are in progress. |
| Update | Status revalidates the offered version. Global CLI replacement ends the session. An npx update leaves the global CLI in place. If the global CLI is broken, run `npx --yes @yunhozz/arc@latest`. Use Configure for a same-version refresh. |
| Preservation and holds | Preserve unrelated settings, shared skills and content outside managed blocks. Invalid policy or config, unresolved routing and active bridges can block applicable operations. |
| Global settings | Skipping global changes preserves existing instructions and settings. Claude Code writes the concurrency limit in `settings.json.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`. Codex config supports wait and concurrency settings. |
| Recovery | Check reported residual paths. A rollback label alone provides no evidence of cleanup or backup. |

Apply distinguishes newly installed platforms from platforms whose settings were updated.

```text
✨ ARC installed for Claude.
🔧 Settings applied to Codex.
Restart ARC to check.
```

#### Upgrade and downgrade

| Situation | Action |
| --- | --- |
| Upgrade | Status → Upgrade reapplies the current configuration through the Configure → Apply path, once for Mixed or once for each installed standalone platform. On success, it applies the current ARC configuration to ARC-managed global instructions and native concurrency settings, overwriting edits within the managed scope. |
| Reapplication held, interrupted, or unknown, or first npx upgrade from 0.4.6 or earlier | Use Configure → Apply. If the state is unknown, inspect the reported paths before retrying. |
| Native concurrency drift | Automatic reapplication holds only when the request omits a concurrency limit and the existing native value differs from the platform's saved ARC limit. For example, it omits the limit when Mixed participants have different saved values. If held, select the limit explicitly in Configure before Apply. |
| Downgrade from Full Auto | Switch to Supervised and Apply first. Older CLIs read v2 `settings.toml` as incomplete. After downgrading, run Configure in the older version to restore its composite layout. |
| Downgrade to a version without `arc-pair` | Finish or cancel open pairs first. Older versions do not remove `arc-pair`. After downgrading, remove it yourself. In Claude Code, run `claude mcp remove arc-pair -s user` and delete `mcp__arc-pair__pair_send` and `mcp__arc-pair__pair_wait` from `permissions.allow` in `settings.json`. In Codex, delete the `[mcp_servers.arc-pair]` table from `config.toml`. |
| After upgrading | Restart the MCP server in `arc` → Status. Set `MCP server` to `Off`, select `Apply`, and confirm. Then set it to `On`, select `Apply`, and confirm again. |
| MCP is Off or unreachable | Workflows stop. Use `arc` → Status to recover, or select `Upgrade` there if an update is available. |

#### Legacy migration

Configure → Apply moves a consistent legacy Codex-home v1 Mixed installation to the Claude anchor. Dispatch history stays in the old store. Finish or cancel non-terminal leases before migration. Inspect lost supervisors, corrupt leases and uncertain exits manually. Legacy removal uses the old anchor.

Finishing the work before an upgrade is simplest. If the upgrade leaves a workflow held, confirm that its running roles have ended, show the user the old and new versions in `versionChange`, and record `version-transition` after approval. Committed tasks and document approvals stay; verification and acceptance of uncommitted tasks and the final review run again. An unresolved commit or external operation blocks the transition: record an unexecuted commit as failed, and record any other result with the previous ARC version first. Start a new workflow when planning is incomplete or the `cooperative-N` label differs. A new workflow cannot take over committed tasks of the previous workflow, so approve and commit a new plan that covers only the remaining work.

#### Uninstall

| Uninstall | Scope and boundaries |
|---|---|
| Platform row | Confirm Remove. Back is the default. Rows for platforms that are not installed are disabled. Removing a Mixed participant first restores the other participants to standalone. ARC removes the selected skill, profiles, and managed blocks, including edited ARC files. Other skills and profiles, native concurrency, wait, and workflow records, unselected homes, and user files stay. ARC preserves and reports files whose ownership is unclear. |
| Everything (incl. CLI) | Removes ARC from every verified installed or standalone platform, then removes the verified global CLI, including npx. ARC refuses removal if a platform home cannot be resolved. Identity or context verification failures block harness writes. If CLI removal fails, the harness removal stands. Removing the CLI ends the session. Other npm packages and the npx cache stay. |
| CLI only | `npm uninstall -g @yunhozz/arc` removes the global CLI. The harness, MCP service, and registrations remain. |

Use `arc` → Uninstall to remove the harness. Removing one platform removes its ARC-owned MCP registration. Removing the last platform or choosing Everything stops and removes the user service, removes all ARC-owned MCP registrations, and deletes `~/.arc/mcp`.

### Status and authentication

Unknown Claude or Codex auth probe results block participation.

| Status or platform | Meaning or method |
|---|---|
| `Available` | CLI available |
| `Not Available` | CLI missing |
| `Unauthorized` | Permanently rejected auth refresh |
| `Incomplete` | Inconclusive check, never `Available` |
| `Not verified`, `Unverified` | Verification/installation consistency unresolved |
| `Unsupported version` (Status: `Unsupported CLI`) | CLI version outside the supported range |

| Platform | Authentication check |
| --- | --- |
| Claude | `claude auth status` |
| Codex | `codex app-server` auth check needs network access and can refresh tokens in `auth.json`. |
| Gemini | No check. Status shows `auth unverified`, which does not prove login. |
| Grok | No check. Status runs only `grok --version` and shows `auth unverified`, which does not prove login. |

### Routing modes

The selected role platforms and hosts determine the routing mode.

| Mode | Selection |
|---|---|
| Standalone | The selected role platforms and hosts form one participant. The Orchestrator and all six specialists run on that platform. |
| Mixed | Two or more platforms participate. A supported host routes each role to its assigned platform. |
| Unverified | Apply is blocked. Inspect the reported paths. |

![Standalone example with the Orchestrator assigning roles on one platform](images/mode-standalone.svg)
![Mixed example with the Orchestrator assigning roles across four platforms](images/mode-mixed.svg)

See [Mixed routing](#mixed-routing) for participants, anchor selection, and activation.

#### Bridge dispatch lifecycle

Check `routing-status` for the active revision and route. Successful `prepare-dispatch` reserves a lease on either route. Non-terminal states are `reserved`, `starting`, `running`, and `unknown`.

![A bridge dispatch reserves a lease, starts a supervisor, reports status and a result path, and resumes the same session when eligible](images/bridge-dispatch.svg)

For native routes, verify the profile revision, launch with the host's native agent tool, and record lifecycle events with `observe`. A native role writes its profile revision on the first line of its final report, and the Orchestrator compares it with the value recorded at preparation. For bridges, `run-dispatch` starts the supervisor, `observe` reports status and result path, and eligible `resume` continues the session in a new segment. See [composite dispatch](../shared/skill/references/coordination-common.md#composite-platform-role-dispatch) for inputs, states, and cancellation.
If the supervisor starts but its start cannot be recorded, the dispatch holds with `dispatch_start_unrecorded`. ARC stops the supervisor if its identity is confirmed and attempts to restore the worktree record.

### Execution support

Standalone is verified for Claude, Codex, and Gemini. In Mixed routing, use the [host rules](#host-environments) and check each dispatch result.

In the TUI force-finish flow, confirm cancellation to let the TUI cancel live bridges directly and show the result for each item. If ARC cannot read an item’s repository record, cancel it with `arc_cancel` in an ARC session and retry.

#### ARC MCP calls

![The Orchestrator calls the local ARC MCP server, which runs the ARC runtime; the CLI is only for long observe waits, and workflows stop when MCP is off or not connected](images/mcp-call-path.svg)

| Topic | Rule |
|---|---|
| Where the server runs | Outside the host CLI sandbox with your user account permissions. Turning on ARC MCP authorizes this execution mode. |
| Who calls | Only the Orchestrator. It calls tools on the local ARC MCP server, which calls the core API directly. |
| Several workflows | Use `arc_status_batch` to read them at once. |
| Several decided calls | `arc_batch` runs up to 10 of them in order and stops at the first one that is not allowed. It adds no permission. If you blocked single ARC tools in your client, block `arc_batch` too, because it can run them. |
| CLI use | Only for an `observe` wait without an `event` or a `pair-status` wait when `waitMs` exceeds the platform's `observeWaitLimitMs`. Check the limit with `arc_system_status`. A rejected call also reports the limit in `limitMs`. A `pair-status` wait can last up to 65 minutes. |
| Other argv commands | Return `cli_command_not_supported` with exit code 2. |
| MCP Off or unreachable | The workflow stops. Use the `arc` TUI to recover. |

#### Host environments

**Routes the gates permit**

N = native, all roles. B = bridge, all roles. R = bridge, read roles only. H = held. Read roles are Scouter, Architect, Planner, and Reviewer. Write roles are Implementer and Tester.

| executionEnvironment | Claude | Codex | Gemini | Grok |
| --- | --- | --- | --- | --- |
| `claude-cli` | N | B | R | B |
| `codex-cli` | B | N | R | B |
| `grok-cli` \* | B | B | R | N |
| `gemini-cli`, `claude-desktop`, `codex-desktop` | H | H | H | H |

\* The `grok-cli` row lists routes the gates permit. A permitted route does not provide ARC MCP. ARC can be installed on Grok, and Grok can be used as a bridge target. ARC MCP is not supported in a Grok session, so a Grok session cannot run an ARC workflow.

- R holds Implementer and Tester as `permission_scope_unverified`.
- H holds the Gemini CLI host as `capability_not_verified` and both Desktop hosts as `environment_unverified`.

| Host | Runtime approval and target home checks |
|---|---|
| Claude | ARC applies no per-call approval gate or target home probe. |
| Codex | Requires user escalation approval each time the CLI runs an event-free `observe` wait. MCP calls do not go through the host sandbox approval procedure. The Orchestrator obtains approval. Refusal or a denied write holds as `host_sandbox_blocked`. See [Codex host approvals](#codex-host-approvals). |
| Gemini | CLI host held pending live measurement. |
| Grok | ARC can be installed on Grok, and Grok can be used as a bridge target. ARC MCP is not supported in a Grok session, so a Grok session cannot run an ARC workflow. |

See [Bridge contracts](#bridge-contracts) for gate outcomes and target rules.

### Management and observation tools

Four more MCP tools let the Orchestrator read or change the installation.

| Tool | Use | Writes |
|---|---|---|
| `arc_system_status` | Reports the server, the runtime core, the installation and platforms, the observe wait limit, and `management.lock`. | No (read-only) |
| `arc_watch_events` | Returns a snapshot of recent session events for the working directory. | No (read-only) |
| `arc_configure_preview` | Shows what a Configure change would do and returns a fingerprint. | No (read-only) |
| `arc_configure_apply` | Applies that change in place, and only when you explicitly ask for it and the preview has been checked. | Yes |

- If `arc_configure_apply` times out or the connection drops, the Orchestrator does not resend it. It checks `management.lock` in `arc_system_status` and the installation state, then follows Stop-and-inspect.
- `management.lock` is `{schema, pid, holder, operation, startedAt, stale}` when readable and `{corrupt: true, path, stale}` when the file is empty or unparsable; `pid` and `holder` are unknown for a corrupt lock. When `stale` is true, the next management operation reclaims the lock. In a `management_busy` denial, `lock` may omit `stale`, and it may be `null` when the lock was released right after the denial or the lock path is not a regular file.
- These tools have no CLI fallback. If one fails, run `arc` (Status or Configure) or `arc watch` yourself.
- They are not available on Grok.
- Replacing the runtime core takes two directory renames. Between them `~/.arc/runtime` is briefly absent, and a CLI started in that window fails with `ERR_MODULE_NOT_FOUND`. ARC refuses the replacement while a dispatch is not terminal, but a dispatch that starts right after that check can still race with it, because the role-routing lock is not held.
- The management tools run from the ARC package copy in `~/.arc/mcp/server`. Clearing the npx cache, or updating or removing the npm package outside ARC, does not affect them. The npm package stays installed because the `arc` command, upgrades, and removal use it. If the copy is damaged or its version differs from the running server, these tools return `management_unavailable`; run `arc` → Configure → Apply, or `npx --yes @yunhozz/arc` if the `arc` command is missing.
- `arc_system_status` also lists up to 20 recent MCP call errors since the server started. It checks npm for a new ARC version only when asked (`checkUpdate`), for up to 10 seconds. Upgrade from `arc` → Status.

### UI skills

ARC includes UI guidance for web, app, and terminal work. The compressed package is about 2.1 MB. The optional `agent-browser` program adds about 22 to 26 MB, depending on the platform. Searching the UI materials requires Python 3. ARC can be installed without Python.

Browser checks through a bridge dispatch require macOS or Linux, Google Chrome, and a granted `browser-cdp` service; on Windows they are held (`isolation_unavailable`). In Standalone, follow the UI evidence check in the role instructions. For a dispatch prepared through Mixed routing, the runtime checks the evidence before the dispatch can complete. Maintainers refresh the bundled skills with `scripts/update-skills.sh`. In plan work, only the final Tester checks screens with these skills; task Testers do not receive them.

### Domain guides

ARC includes guides for game, data, AI, backend, frontend, infrastructure, embedded, and library work. The Orchestrator picks at most two per task and follows a common procedure when none fits. A guide lists what to settle in design, how to check the result, what the environment cannot do, and which risks need approval. Approval, testing, and permission rules still apply.

### Working alongside a running bridge

The Orchestrator makes no commit, branch move, or other ref change in a worktree while a bridge dispatch whose workspace is that worktree is `starting`, `running`, or `unknown`. It also stages no files there.

| Allowed | Avoid |
|---|---|
| If you commit in the dispatch worktree yourself, make only fast-forward commits on its current branch, within `allowedPaths` for Implementer and for Tester with non-empty `allowedPaths`. | Avoid amending, rebasing, resetting, switching branches, or writing `.git/config`, including via `git push -u`. |
| Use a linked worktree to isolate bridge work. | Avoid saving host permission rules in the dispatch checkout. Claude Code's “don't ask again” can change `.claude/settings.local.json` and fail the dispatch as `permission_violation_observed`. |

### Implementer–Tester pairs

The Implementer and the task Tester of one plan task can work as a pair and exchange results and findings directly. Pairs also handle corrections from final verification, corrections from the final review, and work without a plan. While a design, spec, or plan is drafted, the drafting role can also ask a Scouter or the Architect directly. During the final review, the Reviewer can ask the final Tester to run an approved check. The Orchestrator still relays everything else.

#### Six pairs and where they work

| Pair | Roles | Opens when | Details |
|---|---|---|---|
| Task correction | Implementer and task Tester | A task is assigned | [How a pair runs](#how-a-pair-runs) |
| Final verification correction | Implementer and a new final Tester | Final verification finds a new failure | [Corrections in the final stage](#corrections-in-the-final-stage) |
| Review correction | Implementer and the same Reviewer, with a Tester | The review findings to fix are decided | [Corrections in the final stage](#corrections-in-the-final-stage), [Work without a plan](#work-without-a-plan) |
| Lookup question | Architect or Planner, and Scouter | A draft that may need questions is assigned | [Questions while drafting](#questions-while-drafting) |
| Document question | Planner and the Architect of the approved document | A plan draft that may need questions is assigned | [Questions while drafting](#questions-while-drafting) |
| Observation request | Reviewer and the final Tester that already finished | The final Reviewer of plan work is assigned | [Checks during the final review](#checks-during-the-final-review) |

| Environment | Pairs |
|---|---|
| Claude CLI or Codex CLI host, Mixed routing, roles on Claude or Codex | All six, in any combination of native and bridge roles. A final verification correction needs ARC records. |
| Claude CLI or Codex CLI host, Standalone | All six, with native roles of the host only. A final verification correction needs ARC records. |
| A role on Gemini or Grok, a Gemini or Grok host, a desktop app, or Windows | None |
| Linux | Same as macOS by design, but not tested with a real pair |

#### How a pair runs

1. The Orchestrator opens the pair with `arc_pair_open` when it assigns the task. You run no extra command.
2. Implementation → verification → fix → recheck follow, with at most 3 fixes and 4 verifications. A detached relay passes the messages on, starts and resumes bridge roles, and records the check results.
3. The pair pauses when you or the Orchestrator must act. The Orchestrator resolves the reason and resumes it.
4. The pair ends as `passed` when every required check passed on the final file state and every criterion is met, except those left for the final stage. This is not acceptance. The Orchestrator checks the file state, required checks, open findings, and out-of-scope changes, reads the diff, and then accepts.
   It also confirms that no check of staged files is missing and that you decided every deferred finding. Required checks count differently in a review correction: see item 5 of [Corrections in the final stage](#corrections-in-the-final-stage).

- If a pair cannot open, the Orchestrator gives the reason in one line and proceeds as before.
- An open or paused correction pair takes two concurrency slots, even between turns, or one when all its roles are bridges. A question or observation pair takes one for the role that asks and one for each native role that is up to answer; a bridge takes one only while it runs.
- While a pair is open or paused, replacing the runtime and changing Mixed routing are blocked. In Mixed routing, a pair for a task or for a final verification failure also blocks starting the final Reviewer; a question pair does not. An observation pair blocks another Reviewer only while its bridge Tester runs. The Reviewer that already works in a review correction pair continues.
- Before you commit in a worktree that has a pair, ask the Orchestrator to pause every pair there. A commit during a turn can end the pair or force another verification. A question or observation pair may pause only when the native role that asks sends its next message, because its turn has no time limit; if the commit cannot wait, ask the Orchestrator to cancel that pair, and the role finishes its draft or review without it. A draft can also continue in a following pair. A pair paused with `record_held` after a commit that bypassed the ARC records can only be cancelled.

#### Corrections in the final stage

| What is corrected | Roles | Flow |
|---|---|---|
| A new failure in final verification | Implementer and a new final Tester | Fix → recheck |
| A finding of the final review | Implementer, the same Reviewer, and the final Tester that already finished | Fix → review. The Tester works only when staged files must be checked. |

1. The Orchestrator registers the findings and a follow-up task, then opens the pair. You decide which `medium` and `low` review findings to fix.
2. At most 3 fixes are allowed. The Reviewer can also ask the Implementer up to 3 times; an answer does not count as a fix.
3. New `critical` and `high` findings inside the allowed paths are fixed in the same pair. If one is outside, the pair ends and the Orchestrator tells you. New `medium` and `low` findings are collected in `deferredFindingIds`. The Orchestrator asks you what to do with them before final acceptance.
4. If only the content of existing files changed, or every change was already staged, the pair ends right after the last pass. Otherwise, if files were added or deleted, a name changed only in case, or a file mode changed, the pair pauses with `staging`. The Orchestrator stages the reported paths once and resumes, and the final Tester checks the staged files once. If that check fails, the correction continues within the same limit of 3 fixes.
5. In a review correction, the checks run only when the final Tester checks staged files. Without that, `requiredChecksPassed` means only that the Reviewer passed the current files, not that the checks ran.

From the last pass until the commit, do not change files or commit in that worktree. ARC refuses acceptance if the content or HEAD differs from the last pass.

#### Work without a plan

- A pair also opens for work without a plan. Review corrections go Implementer → Tester → Reviewer. A finding whose fix changes no behavior can skip the Tester.
- This work has no cooperative records, so ARC does not block a wrong acceptance. The Orchestrator checks the pair result, the file state, the remaining findings, and the diff itself before accepting.
- If the last fix skipped the Tester, the required checks appear as not passed because they did not run on the final files. The Orchestrator then decides from the Reviewer's pass and the file state.

#### Questions while drafting

The role that writes a design, spec, or plan can ask other roles without going through the Orchestrator.

| Who asks | Who answers | About |
|---|---|---|
| Architect or Planner | Scouter | Broad lookups in the approved folders and, if allowed, on the web |
| Planner | The Architect who wrote the approved spec or design | The approved documents only |

1. The Orchestrator opens the pair when it assigns the draft. It sets the approved documents, the folders to search, and whether the web may be used.
2. Questions and answers alternate. No role changes a file.
3. The pair ends as `passed` when the draft is ready. The draft reaches the Orchestrator in the final report. There is nothing to accept in the pair itself.
4. If the Architect finds that the approved document must change, or that its sources conflict, the pair ends and the Orchestrator takes over. You are asked when the change goes beyond what you approved.

| Limit | Default | How to change it |
|---|---|---|
| Requests to the Scouter | 3, each with 1 to 3 questions | `limits.maxRequests`, 1 to 10 |
| Requests to the Architect | 3, each with 1 to 3 questions | Cannot be changed |
| Reads for one Scouter answer | About 30 | `limits.maxReads`, 1 to 200. This is guidance; ARC does not count the reads. |
| Time for one answer | 20 minutes | For a native role, extend by 1 to 60 minutes after the pair pauses. For a bridge, the pair ends. |

- Limits are set only when the pair opens. Resuming cannot raise them. To allow more questions to the Scouter, ask the Orchestrator to end the pair and open a following one with a higher limit. Requests already used keep counting.
- One request too many ends the pair with `request_limit_reached`.
- A native role that asks has no time limit for its own work. A bridge has 20 minutes for each turn.
- A native role waits up to 65 minutes for the next question. Afterwards it ends, the pair stays open, and the Orchestrator wakes it when a question arrives.
- If the Architect cannot be woken, no new Architect is created. The Orchestrator cancels the pair, handles the question itself, and opens a new pair without the Architect.

#### Checks during the final review

The final Reviewer does not run checks. In plan work, it can ask the final Tester that already finished to run one directly.

1. The Orchestrator opens the pair when it assigns the final Reviewer, and names the approved checks that the Reviewer may ask for.
2. The Reviewer asks for one check with each request. The Tester runs that check or reproduces it on the present files, and answers with the command, the exit code, and the path of the evidence.
3. The Reviewer uses the answer in its review. When the review is ready, the pair ends as `passed`, and the review reaches the Orchestrator in the final report.

An observation changes no earlier verdict, is not a new final verification, and replaces no confirmation by the Reviewer.

- At most 3 requests are allowed, and this cannot be changed. One more ends the pair with `request_limit_reached`. The full regression is never run.
- The Tester has 60 minutes for one answer. A native Reviewer has no time limit for its own work; a bridge has 20 minutes for each turn.
- If files change during an observation, its answer does not count. The pair pauses with `content_changed`, and resuming runs the check again without using a request.
- If a bridge Tester runs and a file outside its allowed paths changes, the pair can end with `execution_failed` instead. The Orchestrator first finds out why the file changed.
- A bridge Tester whose run failed or was cancelled cannot be used again for an observation or for checking staged files (`member_not_ready`).
- ARC cannot read the file state of a repository with a submodule, or with a symbolic link or nested repository that Git does not ignore. The pair then pauses with `record_held` (`fingerprint_unavailable`), and resuming does not help. The Orchestrator cancels it and handles the request itself.
- In Standalone, ARC does not check which Tester was named or whether the Reviewer already works. The Orchestrator checks both.

#### Pairs in Standalone

Without Mixed routing, native roles of one Claude CLI or Codex CLI host can work as a pair. The flow and the limits stay the same.

1. The Orchestrator opens the pair first and starts the role with the token it received.
2. Right after the start, it connects the role with `attach`: with the agent ID on Claude, with the thread ID on Codex. The role keeps its token.
3. A role that starts later, such as the Tester, is started and connected in the same way when its turn comes.
4. When a connected role is woken again, `attach` returns a new token.

- In work with ARC records, the first result waits up to 5 minutes for the Implementer's ID. Then the pair pauses with `native_absent`; `attach` continues it.
- A bridge role cannot join (`standalone_native_only`).
- Standalone has no dispatch records. ARC does not block a second role for the same work or an early final Reviewer, and it counts only the slots of pairs. The Orchestrator checks the rest itself.
- Without ARC records for the work, ARC does not block a wrong acceptance either; the checks in [Work without a plan](#work-without-a-plan) apply.
- If the Mixed routing setup exists but is broken, no pair opens (`activation_unverified`).

#### The `arc-pair` server and permissions

ARC registers the stdio server `arc-pair` together with `arc` in Claude Code and Codex. It has only two tools, `pair_send` and `pair_wait`, and cannot edit files or run commands. It is not registered on Windows or in Gemini or Grok. An `arc-pair` entry you created yourself is left untouched; native roles of that host then cannot join a pair.

| Platform | Added permission | How to undo it |
|---|---|---|
| Codex | Sets `default_tools_approval_mode = "approve"` under `[mcp_servers.arc-pair]` in `config.toml`. Only this server's two tools run without an approval prompt; other servers and tools are not affected. | Change the value to `"prompt"`. ARC writes it only at the first registration and keeps your value afterwards. |
| Claude Code | Adds `mcp__arc-pair__pair_send` and `mcp__arc-pair__pair_wait` to `permissions.allow` in `settings.json`. It allows no other tool and does not change `defaultMode`. | Delete the two rules. ARC does not add deleted rules again. |

- After you undo the permission, the host may ask for approval at each tool call, and the pair may pause if nobody answers.
- Install ARC from a terminal outside a Claude Code session. Claude Code refuses the registration from inside a session, and ARC shows the reason as `inside_client_session`.
- Open a new session after the registration changes.
- Pair records are in `~/.arc/pairs`. A process running with your user permissions can write there directly, and ARC cannot prevent it. A pair token prevents mix-ups between roles; it does not prove identity.

#### When a pair pauses

The Orchestrator takes the action below and resumes the pair. A pair that has ended cannot be resumed.

| Reason | Action |
|---|---|
| `requested` | Finish the commit or other work the pause was for, then resume. |
| `staging` | Stage only the reported paths, then resume. After the last pass of a final-stage correction, the final Tester then checks the staged files once. |
| `native_absent` | Reconnect the native role (`attach`) and wake it with the new token. In Standalone, the first `attach` gives no new token: the role goes on with the one it has. |
| `turn_overdue` | Extend the turn by 1 to 60 minutes, or cancel. |
| `out_of_scope_change` | Find out who changed the out-of-scope files, then resume with a note. Resuming makes their current content the new baseline. |
| `content_changed` | For a question to the Architect, `reference_changed` means that an approved document changed: restore the approved content, then resume. If the new content is approved, cancel and open a new pair with it. In an observation pair, files changed while the Tester ran the check: find out why, then resume to run it again. In a correction, files changed during verification. Resuming verifies again. If a final-stage correction had already passed and was waiting for the check of staged files, restore the content that passed, stage it, then resume. Cancel if you cannot. |
| `baseline_worktree`, `deferred_overlap` | Resolve the problem the role reported, then resume with a note. |
| `secret_detected` | Remove the cause so that the secret is not passed on, then resume with a note. |
| `environment_blocked` | Resolve the reported cause, such as an expired login. `worktree_busy` means that a native Implementer works in the same worktree, so a bridge role of a question or observation pair cannot start: resume after that Implementer has finished. Add a note if a role reported the problem. Cancel if it cannot be resolved. |
| `capacity_exhausted` | Free a concurrency slot, then resume. |
| `relay_lost` | The relay stopped twice. Check the state, then resume. |
| `delivery_uncertain` | It is unclear whether the bridge received its turn. Resuming works only if it did start; otherwise cancel. |
| `record_held` | The ARC records refused a request, or HEAD moved. Resolve the reported cause, then resume. If a commit that bypassed the records caused it, cancel. Also cancel an observation pair with `fingerprint_unavailable` if the repository has a submodule, or a symbolic link or nested repository that Git does not ignore. |

#### Stopping and undoing pairs

- To stop one pair, ask the Orchestrator to cancel it. Cancelling a pair keeps the changed files. Cancelling one dispatch of a pair ends the whole pair.
- To work without pairs, tell the Orchestrator so. It then assigns each role and relays the results as before.
- To undo the added permissions, see [The `arc-pair` server and permissions](#the-arc-pair-server-and-permissions).
- To go back to a version without pairs, see [Upgrade and downgrade](#upgrade-and-downgrade).

### Watch

Run `arc watch` in an interactive terminal. Claude and Codex sessions are supported. Gemini and Grok appear as unavailable and do not count toward worktree activity. Run `arc watch --help` for history and output options.

| Concern | Behavior and limits |
|---|---|
| Selection | Check the platforms to watch; all supported platforms are checked by default. Unsupported platforms are marked and cannot be checked. Confirming with no platform checked is refused. Back, Escape and EOF exit 0. Ctrl-C in the menu exits 130 |
| Worktree picker | Rows show the path, branch or detached HEAD, and recent session activity. Worktrees with no recent activity can still be selected. Those rows are dimmed with color and labeled `(no recent activity)` without color. |
| Sources | Supported platform transcripts and dispatch leases/artifacts. Codex Desktop sessions are excluded. |
| Scope | Watch follows one selected Git worktree or the current directory outside Git. The picker lists linked worktrees regardless of location and selects the current worktree by default. Other worktrees are outside the selected scope. Events use the session working directory at the time of the event. Dispatches are matched by their workflow target or an in-scope session linked to the dispatch artifact |
| Anchor | Dispatch history comes from the Mixed anchor home. If several candidates exist, watch shows `dispatch store ambiguous` and keeps showing other sources. |
| Shown | Messages, SKILL and PLUGIN lines, dispatch records, and file changes. USER, AGENT and PROMPT messages are shown in full, with the role badge on its own line above the message when known. EDIT/CREATE/DELETE list all paths. Two or more paths are shown as `•` items, and a single path has no bullet. CREATE and EDIT show the lines added and removed after each file name when they are known. Other events use one line. |
| Hidden | Tool and command outputs, skill definitions and arguments, and MCP arguments and results are hidden. Calls to ARC server tools display the command and allowlisted identifiers only. Reasoning appears only in verbose mode. Incomplete secret masking also applies to JSON. |
| Read-only | No network or CLI except restricted Git discovery/listing; no writes |
| Display | Watch opens full-screen by default in a TTY. While scrolled up, the view stays in place and `Jump to bottom (click)` appears above the status block. Click it or press End to follow new events again. Watch prints up to the 5000 most recent events back to the terminal on exit. `--inline`, `--json`, non-TTY output, and `TERM=dumb` keep the scrolling output. TTY/width wraps messages and file lists. In a TTY, the bottom status block shows the watched path and shows `working…` below it during a turn, until interrupted or idle for 5 minutes. JSON v1 preserves message lines and absolute paths. Other text is capped at 1000 code points. In a TTY, Watch restores the terminal after abnormal termination and exits with status `128+n` when terminated by signal number `n`. |
| Keys | In full-screen, scroll with the mouse wheel, ↑/↓, PgUp/PgDn, Home, and End. Ctrl-L clears the screen in a TTY and also clears the retained event history in full-screen. Ctrl-C or a stop signal exits watch with status 0. |
| Startup and history | After platform selection, the startup summary shows the scope, branch, platforms, and keys. Events appear below. |
| Shell detection | Git file lists and metadata infer edits, including possible external edits or duplicates. File contents are read only to count changed lines. Ignored paths, unchanged fingerprints and non-Git roots are missed. Watch disables shell detection above 20,000 files or after three consecutive listing failures. Inferred JSON events carry `inferred:true`. |

In TUI menus, click a menu row to select it and run its action, click a checklist row to toggle it, or click a diagram card in Configure to open it. Use the mouse wheel to scroll through the menus. To select terminal text, hold Shift (Option in iTerm2) while dragging.

Watch attributes shell changes to the most recent eligible session in the worktree, including hidden sessions on unselected platforms. Overlapping sessions can lead to incorrect attribution.

Example picker rows include current, detached, and locked worktrees.

```text
~/work/app                   main              here · ● 2m ago · 1 session · CODEX
app/.claude/worktrees/brief  feat/brief        ● 4m ago · 2 sessions · CLAUDE, CODEX
~/.codex/worktrees/7f3a/app  detached 1a2b3c4  18m ago · 1 session · CODEX
~/work/app-hotfix            hotfix/login      locked · (no recent activity)
app/.gemini/worktrees/docs   docs/refresh      (no recent activity)
```

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ arc watch 0.5.0                                                          │
│ Scope      ~/work/app (main)                                             │
│ Platforms  CLAUDE · CODEX                                                │
│ Keys       Ctrl-C stop · Ctrl-L clear · ↑↓ PgUp PgDn scroll · End bottom │
└──────────────────────────────────────────────────────────────────────────┘
11:58:00 CODEX  USER     Update the test guide.
11:58:01 CODEX  SKILL    arc
11:58:30 CODEX  EDIT     app/docs/testing.md +12 -35
11:58:31 CODEX  AGENT    Updated the test guide.
```

#### Event kinds

Messages and turn lifecycle

| KIND | Meaning |
|---|---|
| USER | User message |
| AGENT | Agent message (ARC role prefix when known), or a message or state change of a role pair |
| PROMPT | Agent-generated prompt sent to a child session (`kind: "prompt"` in `--json` output) |
| SESSION | Session |
| TURN | Turn start |
| THINK | Reasoning |
| END | Turn end |
| FAIL | Turn failure |

Commands, file changes, and tools

| KIND | Meaning |
|---|---|
| CMD | Command; literal successful Claude rm targets are not a filesystem audit |
| EDIT | File edit; a Claude edit appears when it succeeds, and a failed one appears only as TOOL! |
| CREATE | File creation |
| DELETE | File deletion |
| TOOL | Tool call |
| SKILL | Skill call; Codex skill-only reads deduplicated per turn; verbose also shows CMD |
| PLUGIN | Plugin call |
| TOOL! | Tool failure |

CREATE shows the number of lines in the new file, such as `+12`. EDIT shows added and removed lines, such as `+12 -35`, and leaves out a side that is zero. Changing one line counts as `+1 -1`. The numbers cover that one change to that file, not a running total. DELETE shows no numbers.

Changes found by shell detection have numbers too. Watch keeps the text of the files in memory and compares it with the text it read at the previous scan, so files that were already modified before watch started, `git add` and commits do not affect the numbers. Several quick changes to one file between two scans appear as one line with the net change between the scans: a line that was added and removed again is not counted. The text is never written to disk.

For shell detection, only the file name appears in these cases:

- The earlier or present text is unknown, for example because the file could not be read or changed while it was being read.
- The file is binary, is not valid UTF-8, or is a symbolic link or below one.
- No line changed, such as after `touch` or a mode change.
- The file is larger than 1 MiB, or the kept text of all watched worktrees would exceed 64 MiB.
- Too many lines differ, or comparing the files of one scan takes longer than 0.2 seconds in total.

For changes read from a session log, only the file name appears when the log does not give the numbers. Examples are notebook edits, overwriting a file whose earlier content is not in the log, and, when the log has no diff, replacing every match or making several edits in one MultiEdit call.

When a Claude log has no diff for any other edit, watch compares the old and new text of the edit. These numbers can differ slightly from the real change if the edited text starts or ends in the middle of a line. If the text is clearly not enough to count from, or too many lines differ, only the file name appears. The numbers are not included in `--json` or `arc_watch_events`, and those two do not read file contents.

Dispatch, decisions, and other events

| KIND | Meaning |
|---|---|
| SPAWN | Agent creation |
| DISPATCH | Routing dispatch |
| APPROVE | Approval |
| ERROR | Error |
| NOTICE | Notice |
| SETTINGS | Settings |
| ITEM | Other item |

AGENT lines of a role pair come from the pair records in `~/.arc/pairs`. A message shows only its sender and receiver, followed by its content. By default watch shortens long text to 400 characters and shows five findings; verbose shows everything. Opened, paused, resumed and ended lines name the pair. At startup, watch shows the pair events of the last ten minutes within `--tail`. A pair appears when its worktree is in scope and at least one of its roles runs on a selected platform. Its messages appear only when the platform of the sender is selected. Markdown in them is not rendered.

In `--json` and `arc_watch_events`, pair events have `kind: "pair"` and `source: "pair"`, and add `pairId`, `pairKind`, `pairEvent` (`opened`, `message`, `paused`, `resumed` or `ended`), `seq`, `from`, `to`, `messageKind`, `result`, `reason` and `taskId`. Fields without a value are left out.

Watch never shows the `arc-pair-message` block of a role or the turn instructions of the relay, and it masks pair tokens. Successful `pair_send` and `pair_wait` calls appear only in verbose output.

With color enabled in a TTY, watch renders Markdown in AGENT and PROMPT messages. `NO_COLOR`, piped output and `--json` preserve the Markdown source text.

### Workflow contracts

The conversation Orchestrator owns routing, approvals, integration, acceptance, and commits. Classify design depth and verification risk separately.

#### Difficulty levels

Before work starts, the Orchestrator classifies each request into one of seven levels and briefs the level and its basis.

![Difficulty levels](images/difficulty-levels.svg)

| Level | When | Flow |
|---|---|---|
| L0 Lookup | Question or research only, with no file edits | Answer simple questions directly or route research and repository exploration to Scouter |
| L1 Spike | Feasibility or behavior probe with a definable question and method and no retained product changes | Approve the question and method → probe → report → reclassify any follow-up implementation |
| L2 Direct | One small, low-risk change that passes the direct-path checks | The Orchestrator edits directly |
| L3 Small | One change unit and one verification path, with no open decisions, dependent stages, cross-component shared state, lifecycle or integration-order concerns. Behavior changes are eligible. Security, permissions, public interfaces, data loss, and migration are excluded. | Approve scope through briefing agreement → fresh Implementer with TDD → fresh Tester. Add Reviewer if risk requires. |
| L4 Scoped | Only open decisions or Small's excluded areas (security/permissions, public interfaces, data loss/migration) bar Small | Architect drafts a short design → approve the design → Implementer |
| L5 Planned | Dependent stages, cross-component integration or shared state, lifecycle or integration-order concerns, or multiple verification paths | Short design → plan → approve the plan; commit the design with the plan |
| L6 Architectural | Several tasks must share a new contract, or the work changes a stored data format, a migration or a public interface | Confirm the start → spec → approve the spec → plan → approve the plan |

Choose the first level whose conditions all hold. When no level's conditions all hold, the level is L5 Planned.

A workflow started before this upgrade with a plan-only `Planned` document set may hold; start a new workflow.

#### From approval to acceptance

![Workflow gates from classification and approval through implementation, verification, review, and acceptance, with a recovery loop for verification failures](images/workflow-gates.svg)

The Architect drafts the design and first complete spec. The Planner drafts the first complete plan. Verify the source and explicit target choice before drafting the first required document. Prepare the target before saving it for review. Use one workflow per approved document set. Each set contains one spec (Architectural) or one design (Planned) and one or more plans, with at most 16 documents in one planning commit. Add no plan after `init`. Before implementation handoff, verify the approved documents, document commit, and actual workspace. Targets include the current checkout, a new task branch, and a managed worktree on each platform.

Verify ownership, inputs, accepted predecessors, and capacity, then assign a fresh Implementer per ready top-level task. Reserve slots within concurrency and runtime limits. Avoid concurrent edits to the same file. Specialists report to the Orchestrator, who releases dependents after acceptance and reassesses readiness as work proceeds.

Low-risk work uses focused checks, including a Tester check for every cooperative plan task. For plan work, the user decides each known failure before the final Reviewer starts. Ordinary and significant work require fresh Tester verification and evidence for each criterion. Accept each planned task and create a focused commit or record a no-change result. Significant planned work gets a whole-change Reviewer review after task acceptance. Significant unplanned work gets Reviewer review before acceptance. If verification fails, hold the affected work, inspect and resolve the failure, and revalidate before proceeding.

Repository commit descriptions are concise Korean.

Use the installed skill and its references for role ownership, approvals, limits, verification, recovery and commits. The repository also provides the [shared role policy](../lib/policy/role-policy.json).

## Reference

### Mixed routing

| Contract | Rule |
|---|---|
| Participants | `S = role platforms ∪ hosts`. One participant is Standalone. Two or more are displayed as `Mixed (…)`. |
| Anchor | Display and anchor order is Claude → Codex → Gemini → Grok. The first participant in that order is the anchor. |
| Active file | `<anchor home>/arc-role-platform-routing.json`; new schema v2 explicitly lists anchor-ordered platforms |
| Lock and store | Routing lock and `arc-role-dispatch/` in the anchor home |
| Participant files | `arc-role-platform-routing.prepared.json` points to active file; `agents/arc-routing-*` for assigned roles; host-only marker has an empty profile map |
| Activation | Host marker discovers anchor; runtime revalidates active config/all markers under lock and requires matching installed bytes. Historical v1 is migration-only; markers prove no login/permissions/model/effort. Apply publishes; reload in a new session |

### Bridge contracts

| Contract | Result and operational impact | Gate |
| --- | --- | --- |
| Claude write roles | Use the recorded sandbox and deny writes to `.git`. Unsafe or unreadable project settings hold as `permission_scope_unverified`. Live evidence covers Claude 2.1.327 on macOS. On Windows, these roles have no built-in shell. They run commands through the ARC command tool inside the Codex CLI sandbox, which needs the Codex CLI and Claude Code 2.1.358 or later. | G1 `pass` |
| Codex child spawn | A rollout with a detected child spawn fails as `delegation_observed`. | G3 `pass` |
| Codex routes | A failed G4 holds as `permission_scope_unverified`. | G4 `pass` |
| Gemini roles | Implementer and Tester hold as `permission_scope_unverified`. Read roles remain supported. | GG1 `fail` |
| Grok write roles | Require a per-dispatch sandbox profile and a verified `ProfileApplied` event. Live evidence covers Grok 1.0.89 on macOS. Unlisted home paths, session files, and temporary directories remain writable. Reads and network access are allowed. | GK1 `pass` |
| Versions | Routing reports CLI versions. Configure and Status use the registry's supported ranges, and Configure blocks composite platform selection outside those ranges. | — |
| Target home probe | On Gemini or Grok hosts, bridge prepare/run/resume probe the target home. A denial holds as `host_sandbox_blocked`, a missing home as `activation_unverified`, and a failed cleanup reports `residualPaths`. The probe covers the home directory itself. This is gate behavior; a Grok session still cannot run an ARC workflow. | — |
| Child guard | `ARC_BRIDGE_CHILD` blocks routing commands. Shell launches of a platform CLI fall outside `delegation_observed` detection. Bridge child sessions start with ARC MCP turned off. | — |

On Windows, a bridge role that relies on a CLI sandbox starts only on a recent Windows 11 build and only after a sandbox check on that PC passes. The build must be Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later. Live evidence covers Windows 11 26H2 build 26300.10251 with Codex CLI 0.180.0 and Claude Code 2.1.358.

| Target on Windows | Roles | State |
| --- | --- | --- |
| Codex | All roles | Available when the check passes. |
| Claude | Implementer, Tester | Available when the check passes. The Codex CLI must be found on `PATH`, but signing in to Codex is not required. Claude Code 2.1.358 or later is required. |
| Claude, Gemini | Scouter, Architect, Planner, Reviewer | These roles do not rely on a CLI sandbox, so the check does not apply. |
| Grok | All roles | Held as `platform_sandbox_unmeasured`. |
| Gemini | Implementer, Tester | Held as `platform_sandbox_unmeasured`. |

The check runs during `prepare-dispatch` or `resume`, and again just before the CLI starts. It takes at most 10 seconds each time. It tries writes, connections and reads inside the sandbox in a temporary folder and confirms that only the permitted ones work. If the result is unclear, the role does not start.

| Hold reason on Windows | Condition |
| --- | --- |
| `windows_sandbox_unsupported` | The Windows build is below 26100. |
| `windows_sandbox_check_failed` | The check did not confirm the required isolation. The message names the failed check. This includes a `PATH` entry inside the worktree and a CLI installed inside it, for Implementer and Tester. |
| `sandbox_cli_required` | The Codex CLI was not found for a Claude Implementer or Tester. |
| `cli_version_unsupported` | Claude Code is older than 2.1.358 or its version cannot be read, for a Claude Implementer or Tester. |

For the held Grok and Gemini roles, the message reads `Delegating this role to <platform> on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.` Native roles and Standalone are not affected by any of these holds.

These limits apply to the available Windows roles:

- **Reads**: Commands can read the user's home folder. Commands of Claude Implementer and Tester cannot read the CLI home folders such as `~/.claude`. Codex Implementer and Tester cannot read the Claude `.credentials.json` and Codex `auth.json` files that exist when they start. Codex read-only roles have no such block. The full read range of the Claude file tools has not been measured; as on other systems, Claude Code's own permissions limit it, not the sandbox. Commands cannot connect to external hosts directly, but output that a role reads is sent to its model.
- **Temporary folder**: Codex read-only roles can write in the sandbox's own temporary folder. It exists only for one command and is deleted when that command ends.
- **`.git ` with a trailing space**: It is not confirmed that Claude file tools are kept from writing to this path. The tool refused the attempt. The comparison of control files after the run still applies.
- **`apiKeyHelper`**: Claude Implementer and Tester may fail to sign in when the login relies on `apiKeyHelper` in the user settings.
- **Git Bash**: Git Bash and other msys programs do not start in the sandbox. `git.exe` works. Run a check that needs Bash on the host.
- **Speed**: Each command of Claude Implementer and Tester takes about 0.3 seconds longer, or about 1 second with PowerShell. Large `npm install` runs and builds have not been measured.

On Linux, Claude sandbox commands did not run on an Ubuntu 24.04 CI runner with the default `kernel.apparmor_restrict_unprivileged_userns=1`. ARC does not change this setting.

For bridge target rules and the control files they cover, see [Claude](../claude/skill/references/coordination.md#bridge-target-rules) · [Codex](../codex/skill/references/coordination.md#bridge-target-rules) · [Gemini](../gemini/skill/references/coordination.md#bridge-target-rules) · [Grok](../grok/skill/references/coordination.md#bridge-target-rules).

### Post-run detection limits

The supervisor takes before and after snapshots of Git-visible paths, HEAD, branch, refs, and the control files named in the bridge target rules.

| Observation | Impact |
|---|---|
| Detected violation | Changes stay in place. `controlFiles.changed` names affected control files. |
| Outside the selected control files | Git-ignored paths and external `core.hooksPath` directories are missed. |
| Hooks or info tree over 1,000 entries | Changes can go undetected when both snapshots report `overflow`. |
| Before snapshot fails | Execution stops as `execution_failed`. |
| After snapshot fails | Permissions remain unverified and there is no comparison verdict. |
| `tolerated.refs` | Check `git log` and `git reflog` before rebasing, merging, or accepting. The comparison cannot identify who made the ref changes. |

A changed path outside the dispatch's own `allowedPaths` that lies within the `allowedPaths` of another bridge Implementer or Tester dispatch in the same worktree whose run overlapped is recorded with the owning dispatch IDs under `tolerated.attributed` instead of failing the dispatch. Attribution relies on the worktree records in the anchor home's `arc-role-dispatch` directory, and a child that can write there can forge them.

### Bridge tool access

The Orchestrator requests only the access needed to verify that bridge dispatch.

Before every `prepare-dispatch` for a bridge Tester, in every mode, the Orchestrator writes an `Access check` list. For each command and behavior check in the brief, it records external domains, browser use, written paths and host-only operations, writing `unknown` when it cannot tell. The default grant covers only loopback and toolchain presets, so it is never evidence of this check. External domains are requested by exact name with `network: "domains"`, never `full`. A browser is requested as `browser-cdp` for `agent-browser` or `browser-playwright-chromium` for a Playwright client; the Tester never launches a browser itself. `browser-cdp` can be requested on macOS and Linux and `browser-playwright-chromium` on macOS only; Windows holds both. A check that needs an item the grant cannot provide, such as a file download over `--cdp`, a secret environment variable or a command that does not use the proxy, is listed in the brief as host-only.

#### Platform defaults

| Target | Read roles | Implementer | Tester |
| --- | --- | --- | --- |
| Claude | Scouter uses `--allowedTools WebFetch,WebSearch`. Architect, Planner, and Reviewer have no Bash. | Scratch and default presets. On macOS and Linux, the D2′ sandbox applies, and `Edit(./.git/**)` and sandbox `denyWrite` protect Git. Loopback bind is confirmed on macOS. On Windows, there is no built-in shell. Commands run through the ARC command tool inside the Codex CLI sandbox, whose profile keeps `.git` read-only for commands. This needs the Codex CLI and Claude Code 2.1.358 or later. | Same baseline plus domain and service requests allowed by role and gates. |
| Codex | Existing arguments kept. Web lookup works with `--search`. | `workspace-write` with scratch and default presets. A permission profile applies when effective network access or registered paths or sockets are granted. On Windows, a permission profile always applies. | Same baseline plus domain and service requests allowed by role and gates. |
| Gemini | Existing read-role bridge kept. | Held. | Held. |
| Grok | Existing arguments kept. The built-in read-only mode has no enforcement guarantee. | Existing per-dispatch sandbox. `toolAccess` unmeasured. | Same as Implementer. |

#### Tool categories

● needed, ○ sometimes needed, – not applicable. Need is recorded separately from whether access is allowed.

| ID | Category | Read / Implementer / Tester | Handling |
| --- | --- | --- | --- |
| C1 | Temporary files | – / ● / ● | M1 scratch. |
| C2 | Package and toolchain caches | – / ● / ● | M2 `caches` was confirmed for npm, Python and uv. On Codex and Claude, `gradle`, `maven`, `go`, `cargo`, `dotnet`, `bundler`, `deno`, `pnpm`, `poetry` and `uv` are `conditional`. |
| C3 | Dependency installs and remote fetch | – / ○ / – | M7 host only. |
| C4 | Browsers and test runners | – / ○ / ● | M6 CDP. Playwright host connection succeeded and in-sandbox launch failed. Chromium host service isolation was measured. Firefox and WebKit were outside the measurement scope. Cypress is M7. |
| C5 | Local TCP services | – / ○ / ● | M4 `loopback`. |
| C6 | Unix sockets | – / ○ / ● | M4 allows scratch sockets automatically when network is enabled. 0 registered IDs. |
| C7 | Docker, Colima, SSH agent, GPG agent | – / – / ○ | M5 never granted. Docker socket denial confirmed. |
| C8 | Own server bind | – / ○ / ● | Implementer and Tester bridge default `loopback`; otherwise request. |
| C9 | CLI auth and config reads | ○ / ● / ● | Existing behavior kept. M5 read restrictions under `domains`. |
| C10 | CLI auth and config writes | – / – / – | M5·M7. Writes to `~/.codex` are blocked. |
| C11 | Language servers and build daemons | – / ○ / ○ | M2 `daemon-off`. Effect unmeasured. |
| C12 | Process inspection and signals | – / ○ / ○ | Signals to own child processes allowed. Inspecting other processes is M7. |
| C13 | File watching and EMFILE | – / ○ / ○ | M2 `polling`. Recursive `fs.watch` fails. |
| C14 | `.git` writes | – / – / – | M5, Codex profile protection, and M7 for Git writes. |
| C15 | Keychain, GUI and OS services | – / – / – | M5. Keychain operations are M7. |
| C16 | Telemetry and update checks | – / ● / ● | Disabled in M2 `base`. The agent-browser version check is blocked. |
| C17 | Interactive prompts | – / ○ / ○ | `GIT_TERMINAL_PROMPT=0` in M2 `base` and the requestable `ci`. |
| C18 | Long-running background processes | – / ○ / ● | Allowed during the dispatch. The process group is terminated at terminal state. |
| C19 | Evidence artifacts | – / ○ / ● | Copied from M1 `evidence/` to the artifact directory. |
| C20 | Read-role web lookup | ● / – / – | Claude Scouter web tools allowed. Existing Codex behavior kept. |
| C21 | Read-role tool execution | ● / – / – | Existing role tool scope applies. |

#### Access mechanisms

| Mechanism | Grants in short |
|---|---|
| M1 scratch | Private per-role scratch directory |
| M2 env preset | Environment presets |
| M3 registered paths | Writes to registered directories |
| M4 network and Unix sockets | Network and Unix sockets |
| M5 never granted | Blocks sensitive writes and sockets |
| M6 host services | Browser host services for the Tester |
| M7 host only | Checks the Orchestrator runs on the host |

**M1 scratch**

- Grants:
  - 0700 scratch with `tmp/`, `cache/`, `sock/`, and `evidence/` per Claude or Codex bridge write role.
  - Use `ARC_SCRATCH_DIR` for temporary files and `ARC_EVIDENCE_DIR` for retained files.
- Key limits:
  - Claude uses `/private/tmp/claude-<uid>/arc-bridge-<id8>`, owned by the current user.
  - Codex uses `/private/tmp/arc-bridge-<id8>`.
  - On Windows, both use `<Temp>\arc-bridge-<id8>`, where `<Temp>` is the current user's own Temp folder (`%TEMP%`).
  - At exit, copy only regular files and directories to the artifact's `evidence/` (64 MiB total, 16 MiB per file, 256 entries, depth 8).
  - Overflow records `truncated`.
  - Cleanup and recovery verify owner and dev/ino of scratch and hostDir, `rename` them outside role write scope, verify again, and delete recursively.
  - Quarantine under the segment artifact first, or use the anchor home's `arc-role-dispatch/` on cross-volume `EXDEV`.
  - Failed moves at both locations leave files in place.
  - Failed verification or deletion after moving leaves files in quarantine under `.cleanup-*` and keeps the warning on retry.

**M2 env preset**

- Grants:
  - `base` passes temporary, cache, and socket paths, three `ARC_*` variables, and prompt, telemetry, and update settings.
  - `caches` redirects npm, Python, uv, Yarn, pip, Poetry, Go build, and Homebrew caches to scratch.
- Key limits:
  - Both apply automatically to supported write roles.
  - Request `ci` for non-interactive execution, `daemon-off` to stop Nx and Gradle daemons, or `polling` for tools that support it.
  - Claude uses settings `env`; Codex uses `shell_environment_policy.set`.
  - Toolchain presets reuse readable host caches and redirect cache and wrapper writes to scratch where needed.
  - `gradle` can be combined with `daemon-off` and requires `loopback` even with `--no-daemon`.
  - See the gates table for execution conditions.
  - Verify `caches` entries outside B4's measurement scope on the host only.
  - Bridge Implementer and Tester defaults include each marker-detected toolchain preset that passes its gate and preflight, except `dotnet`, which remains requestable.

**M3 registered paths**

- Grants:
  - Write access to existing directories via Claude `sandbox.filesystem.allowWrite` or Codex profile `"write"`.
- Key limits:
  - `paths` accepts only registered IDs (0 registered).
  - Require an absolute realpath strictly below a `TOOL_HOST_PATHS` root.
  - Reject the root itself, symlinks, the user home and its ancestors, overlap with CLI homes, and overlap in either direction with `FORBIDDEN.write` or `FORBIDDEN.readWhenExternal`.
  - Reject `init.d`, `bin`, `wrapper`, `*.properties`, `config*`, `settings*` and `credentials*` directly under the root and paths below them.
  - Adding an ID requires a toolchain measurement and separate user approval.

**M4 network and Unix sockets**

- Grants:
  - For service requests, `network` set to `null` takes effect as `loopback`.
  - Any effective value other than `null` allows scratch `sock/`.
  - Claude uses sandbox `allowedDomains`, `allowLocalBinding`, and `allowUnixSockets`.
  - Codex uses `arc_bridge` for network or registered paths and sockets.
- Key limits:
  - Additional sockets require registered IDs (0 registered).
  - New Codex runs and resume pass `default_permissions` and add `features.network_proxy` for network (MI-1).
  - The profile marks absolute worktree `.git` and `.codex` paths read-only (MI-1·MI-3).
  - Existing `permissions.arc_bridge` in user or worktree config holds requests due to merge risk (MI-2).

**M5 never granted**

- Grants:
  - Blocks sensitive writes and sockets.
  - Under `domains`, blocks reads of 10 auth and config paths and CLI home, and clears env variables matching credential patterns.
- Key limits:
  - `FORBIDDEN` covers writes to worktree `.git` and `.codex`, each platform CLI home, `~/.ssh`, `~/.aws`, `~/.config/gh`, `~/.config/gcloud`, `~/.npmrc`, `~/.netrc`, `~/.docker`, `~/.kube`, `~/.gnupg`, `~/.gitconfig`, shell startup files (`~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.bashrc`, `~/.bash_profile`, `~/.profile`), `~/Library/LaunchAgents`, and `~/Library/Keychains`.
  - Forbidden sockets include `/var/run/docker.sock`, `~/.docker`, `~/.colima`, the target of `$SSH_AUTH_SOCK`, and `~/.gnupg`.
  - Check scratch, registered paths and sockets, and host service directories for overlap.
  - Claude uses sandbox `denyRead`, `Read` deny rules, and empty env values.
  - Codex uses filesystem `"none"` and env `exclude`.

**M6 host services**

- Grants:
  - Tester reads service endpoints by ID from `services.json` at `ARC_HOST_SERVICES_FILE`.
  - CDP launches Chrome with an isolated profile and temporary user data directory.
- Key limits:
  - Start after scratch creation and before CLI launch.
  - Stop and clean up on every terminal path.
  - Services run neither repository code nor worktree `node_modules`.
  - Inside `sandbox-exec`, the Chromium service uses a launcher written to the service directory that loads the host-global `playwright` package and calls `chromium.launchServer`.
  - The launcher outputs `{"wsEndpoint","version"}` on one line.
  - The server Playwright version must match the measured major.minor, or preflight holds the request.
  - The client must use the same major.minor, or the connection fails.
  - D-f allows metadata-only reads of home ancestor directories of allowed paths.
  - Firefox and WebKit remain held.
  - Startup failures record `execution_failed`.
  - Cleanup failures record a warning.
  - Measured on macOS with Playwright 1.65.2.

**M7 host only**

- Grants:
  - The Orchestrator runs host checks within its existing permissions.
- Key limits:
  - Host only covers inspecting other processes (e.g. `ps` and `pgrep`), Docker, real CLI auth and config writes, dependency installs and their remote fetches, Git writes, Cypress, and keychain operations.
  - Blocked bridge roles report "environment limit (host only)" with blocked checks and unverified scope.

#### How to evaluate access

![Review repository writes, restrictions and environment bypasses before choosing the narrowest path, network, service or host option](images/tool-access.svg)

Review a new tool in order. Start with repository writes, the never-granted list, and environment bypasses. Then consider registered paths, the narrowest network scope, a host service that runs no repository code, and finally a host-only check.

#### Request contract

When you use the optional `prepare-dispatch` key `toolAccess`, pass all six keys below. Arrays accept only unique strings and are normalized to name order when stored. A shape or role table violation is `invalid_request`. New leases use v4. Passing a valid request on a native route holds as `permission_scope_unverified`.

```json
{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}
```

| Key | Read roles | Implementer | Tester |
|---|---|---|---|
| `toolAccess` | `invalid_request` | Optional | Optional |
| `network` | — | `null`, `"loopback"` | `null`, `"loopback"`, `"domains"`, `"full"` |
| `domains` | — | `[]` | 1–16 entries when `"domains"`, otherwise `[]` |
| `unixSockets` | — | Registered IDs (currently 0) | Registered IDs (currently 0) |
| `paths` | — | Registered IDs (currently 0) | Registered IDs (currently 0) |
| `services` | — | `[]` | `browser-cdp`, `browser-playwright-chromium`, `browser-playwright-firefox`, `browser-playwright-webkit` |
| `envPresets` | — | `bundler`, `cargo`, `ci`, `daemon-off`, `deno`, `dotnet`, `go`, `gradle`, `maven`, `pnpm`, `poetry`, `polling`, `uv` | `bundler`, `cargo`, `ci`, `daemon-off`, `deno`, `dotnet`, `go`, `gradle`, `maven`, `pnpm`, `poetry`, `polling`, `uv` |

`browser-cdp` depends on the host OS. On macOS it runs Chrome under `sandbox-exec`. On Linux it works only through a bridge dispatch and needs Google Chrome under `/opt/google/chrome`, Landlock ABI 3 or later, and seccomp. Windows holds it.

A domain must be a lowercase ASCII name with at least one dot. The total length is at most 253 characters and each label at most 63, and the top-level label is 2–63 letters or a valid `xn--` name. Wildcards, IP literals, `localhost` and its subdomains, names ending in `.local`, `.internal` or `.home.arpa`, schemes, ports, paths, trailing dots, uppercase letters and whitespace are refused.

Even a validly shaped request is granted only when every applicable gate is `pass` or `conditional`. `held`, `unmeasured` or a failed required precheck is `permission_scope_unverified`. The scope of a conditional grant is recorded in the result's `toolAccess.conditions`. The gates currently hold `network.full` and the Playwright Firefox and WebKit services.

Both `prepare-dispatch` and `resume` count non-terminal native and bridge dispatches across workflows. Before counting, they automatically cancel unstarted `reserved` leases whose `updatedAt` is at least 24 hours old and report the cancellations in `autoCancelled`. Existing v1–v3 leases remain readable and keep their original versions when cleaned up.

#### Toolchain preset defaults and suggestions

When a bridge Implementer or Tester assignment has no `toolAccess`, `prepare-dispatch` grants loopback plus each preset whose marker it finds, whose platform gate is `pass` or `conditional` and whose preflight succeeds, except `dotnet`. `toolAccessDefault.access.envPresets` lists the included presets. A marker preset left out because of the `dotnet` exclusion or a failed preflight appears in `toolAccessSuggestion.missingEnvPresets`, and a `held` or `unmeasured` one appears in `unavailable`. The output does not give the preflight reason; an explicit request for the suggested `toolAccess` holds with `permission_scope_unverified` and shows it. If a preset blocks work the task needs, such as a dependency change under `GOFLAGS=-mod=readonly` or `UV_FROZEN`, send an explicit `toolAccess` such as loopback with `envPresets: []`; dependency installs remain host only.

When `prepare-dispatch` allows a bridge Implementer or Tester dispatch, it checks immediate filenames in the worktree root and current working directory. Markers such as `gradlew`, `pom.xml`, `go.mod`, `Cargo.toml`, `*.csproj`, `Gemfile`, `deno.json`, `pnpm-lock.yaml`, `poetry.lock` and `uv.lock` identify presets. `toolAccessSuggestion.missingEnvPresets` lists presets absent from the current grant whose gates are `pass` or `conditional`. `unavailable` lists the other missing presets with their gate values. If there is a suggestion but no preset can be added, its `toolAccess` is `null`.

The suggestion is advisory. To use it, send the entire non-null `toolAccessSuggestion.toolAccess` as explicit `toolAccess` in a new `prepare-dispatch` call. An explicit request replaces the default. When adding `gradle` or `dotnet` to a grant with `network: null`, the suggestion includes `loopback`. Follow the execution conditions returned in `toolAccess.conditions` for the actual grant.

When a preset uses an optional host cache, ARC checks the environment override first and then the applicable default below. If the path is absent, ARC skips its scratch link. If it exists and fails host path checks, the dispatch is held with `permission_scope_unverified`. These paths do not register IDs for `toolAccess.paths`.

| Host path ID | Environment override | Default |
|---|---|---|
| `corepack` | `COREPACK_HOME` | `~/.cache/node/corepack` |
| `poetry-venvs` | `POETRY_VIRTUALENVS_PATH` | macOS `~/Library/Caches/pypoetry/virtualenvs`, Linux `~/.cache/pypoetry/virtualenvs` |
| `deno` | `DENO_DIR` | macOS `~/Library/Caches/deno`, Linux `~/.cache/deno` |

The cache measurements are scoped to “measured on macOS only”. The listed Linux defaults are unmeasured.

ARC also protects configuration under the resolved `GRADLE_USER_HOME` and `CARGO_HOME`. It blocks writes to Gradle's `gradle.properties`, `init.d`, `init.gradle` and `init.gradle.kts`, and Cargo's `credentials.toml`, `credentials`, `config.toml` and `bin`. In `domains` mode it also denies external reads of Gradle's `gradle.properties` and both Cargo credentials files.

Docker-based tests and other host-only checks are run by the Orchestrator on the host within existing permissions.

#### User-level CLI permissions

Bridge Implementer and Tester permissions come from ARC's `toolAccess`. Codex `workspace-write` sandbox mode passes `-c sandbox_workspace_write.writable_roots=[]` and `-c sandbox_workspace_write.network_access=false` for new runs and `exec resume`, overriding the user's `writable_roots` and `network_access`. Profile mode ignores those keys. On Windows, Codex Implementer and Tester always use profile mode.

ARC does not honor user-level sandbox permission additions for Claude, Grok and Gemini. ARC cannot verify sandbox additions from user settings on these platforms. When any of the following keys is present, `prepare-dispatch` holds the bridge write-role dispatch with `permission_scope_unverified`.

- Claude user `settings.json` in `~/.claude` or the CLI home with `sandbox.enabled: false`, `sandbox.filesystem.allowWrite`, any key under `sandbox.network`, `sandbox.excludedCommands` or `sandbox.allowUnsandboxedCommands: true`
- Grok user config keys whose first path segment is `sandbox*` and that match `isGrokSecurityPath`
- Gemini user `~/.gemini/settings.json` with a `sandbox` key, or `SEATBELT_PROFILE` or `GEMINI_SANDBOX` set in the environment

#### Dispatch cleanup after upgrade

Install the same ARC release on all participating platforms that share an anchor home. Runtimes through v0.6.6 cannot read v4 leases, so `prepare-dispatch` and `resume` can hold with `activation_unverified` and the older TUI force-finish can fail.

If capacity is still exhausted, the Orchestrator shows the entries eligible for cleanup and asks which to clear; confirm none is still active in another session. Use the dispatch's workflow to `cancel` a started bridge or use ARC TUI force-finish where eligible.

#### Gates and conditions

Values follow `TOOL_ACCESS_GATES`. `—` means no gate is defined for that platform.

On Windows, the Claude and Codex values below apply to bridge roles only for `scratch`, `env.base`, `env.caches`, `env.ci`, `env.daemon-off`, `env.polling`, `network.loopback`, `unixSockets.scratch` and `codexProfile`. The other mechanisms have not been measured there. An explicit request for one is held as `permission_scope_unverified`, and the automatic default leaves it out. Browser services are held on Windows with the reasons in [Service preflight holds](#playwright-chromium-setup).

| Mechanism | Claude | Codex | Gemini | Grok | Conditions |
|---|---|---|---|---|---|
| `scratch` | pass | pass | held | unmeasured | |
| `env.base` | pass | pass | held | unmeasured | |
| `env.caches` | pass | pass | held | unmeasured | |
| `env.ci` | pass | pass | held | unmeasured | Env delivery confirmed |
| `env.daemon-off` | pass | pass | held | unmeasured | Env delivery confirmed |
| `env.polling` | pass | pass | held | unmeasured | Watcher limits confirmed |
| `env.gradle` | conditional | conditional | held | unmeasured | `host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon; scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin JVM plugin builds measured)` |
| `env.maven` | conditional | conditional | held | unmeasured | `host caches must be pre-warmed (dependencies and plugins in the host ~/.m2/repository; wrapper distributions extracted under ~/.m2/wrapper/dists in bin or only-script layout); Maven 3.9+ (maven.repo.local.tail); run with -o; host settings.xml, settings-security.xml and .mavenrc are not applied` |
| `env.go` | conditional | conditional | held | unmeasured | `all modules must already be in the host module cache with a complete go.sum; GOPROXY=off, -mod=readonly and GOTOOLCHAIN=local are set` |
| `env.cargo` | conditional | conditional | held | unmeasured | `crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied` |
| `env.dotnet` | conditional | conditional | held | unmeasured | `packages must already be restored on the host; run with --no-restore; host NuGet.Config is not applied; needs network loopback (the vstest runner talks to the test host over loopback)` Excluded from the automatic default; explicit requests remain available. |
| `env.bundler` | conditional | conditional | held | unmeasured | `gems must already be installed on the host (bundle install is host-only)` |
| `env.deno` | conditional | conditional | held | unmeasured | `dependencies must already be cached in the host DENO_DIR or vendored; run with --cached-only; measured on macOS only` |
| `env.pnpm` | conditional | conditional | held | unmeasured | `node_modules must already be installed on the host (pnpm install is host-only); corepack runs offline from the host corepack cache; host pnpm rc is not applied` |
| `env.poetry` | conditional | conditional | held | unmeasured | `the project virtualenv must already exist on the host (poetry install is host-only), as in-project .venv or in the default host virtualenvs directory created from the same project path; host poetry config is not read; keyring is disabled; measured on macOS only` |
| `env.uv` | conditional | conditional | held | unmeasured | `the project environment must already be synced on the host (uv sync is host-only); offline and frozen` |
| `codexProfile` | — | conditional | — | — | Read-only entries for the worktree's `.git` and `.codex` required |
| `network.loopback` | pass | pass | held | unmeasured | |
| `unixSockets.scratch` | pass | pass | held | unmeasured | |
| `unixSockets.registered` | pass | pass | held | unmeasured | 0 registered IDs |
| `paths` | pass | pass | held | unmeasured | 0 registered IDs |
| `network.domains` | conditional | conditional | held | unmeasured | Tools that ignore the proxy fail; Claude Read tool and directory read limits and Codex external read limits confirmed |
| `network.full` | held | held | held | unmeasured | Held on Claude and Codex, where domains can be narrowed |
| `service.browser-cdp` | conditional | conditional | held | unmeasured | Reads of home and `~/Library` denied. Files outside home such as `/etc` are reachable through `file://`. Another loopback dispatch running at the same time can connect to the unauthenticated CDP port. On Linux, Landlock allows only listed paths, so home and other unlisted paths are denied; seccomp blocks every socket except `NETLINK_ROUTE` and `AF_UNIX` stream or seqpacket sockets (including `socketpair`), and every `connect()` inside the browser. The host relay opens an unauthenticated loopback CDP port that rejects requests with an `Origin` header or a foreign `Host`. A host that fails these checks is held as `landlock_unavailable`, `seccomp_unavailable` or `isolation_unavailable`. Windows holds it (`isolation_unavailable`). |
| `service.browser-playwright-chromium` | conditional | conditional | held | unmeasured | Home and `~/Library` reads are denied except for the Chromium bundle and global Playwright package directories and the Node executable file. The sandbox allows metadata-only reads of home ancestor directories of allowed paths. Files outside home such as `/etc` remain readable through `file://`. The browser can reach every host loopback port. The `wsEndpoint` has an unauthenticated GUID path. The server Playwright version must match the measured major.minor, or preflight holds the request. The client must use the same major.minor, or the connection fails. Native Tester requests `toolAccess` with only `services` populated and uses `start-host-service`. Isolation applies only to the browser process. |
| `service.browser-playwright-firefox` | held | held | held | unmeasured | Unmeasured because only Chromium was measured |
| `service.browser-playwright-webkit` | held | held | held | unmeasured | Unmeasured because only Chromium was measured |

#### Operational limits and findings

- **Loopback** cannot be limited by port. It can reach other local services on the same host, such as databases, and the Implementer can send write requests to local services. Tools that ignore the Codex proxy fail even when the target is in the `domains` allowlist (for example, npm). Domain format checks cannot detect DNS rebinding, where a name resolves to a private IP.
- **Claude env** — Variables cleared under `domains` are set to `""` rather than removed. CLI auth persisted in the check, but auth can fail in environments whose credentials depend on those env variables. Claude Bash can set `TMPDIR` to its own path, so use `ARC_EVIDENCE_DIR` for evidence.
- **Codex config** — If `permissions` and `arc_bridge` both appear, outside comments, in the user's or the worktree's `config.toml`, profile mode requests are held as `permission_scope_unverified`. For `domains` requests, the request is also held when `shell_environment_policy` and `exclude` both appear. The CLI `exclude` argument replaces the existing list. Requests can be held even when the tokens are in different sections or strings. System and managed config layers are not checked (unmeasured).
- **Post-run change detection** compares the worktree and the selected control files. Writes outside the repository beyond that scope cannot be detected. `wide` records that Codex `workspace-write` may reach beyond the worktree, outside post-run detection.
- **Evidence integrity** — Concurrent write dispatches can write to this dispatch's `evidence/` and hostDir. Role-provided evidence has no integrity guarantee.
- **File watching** — Node's recursive `fs.watch` failed with `EMFILE`. The `polling` preset leaves direct Node calls unaffected. For process inspection, see M7 and C12.
- **Chrome CDP (macOS)** — Checks confirmed local pages and screenshots, and denied file reads in home and `~/Library`. `file:///etc/hosts` was readable. The sandbox limits outbound network traffic to localhost. Checks in real Chrome confirmed external connections are blocked in both the default context and a context with changed proxy settings. A separate check measured Unix socket connections and DNS denial with a dummy socket and `getaddrinfo` under `sandbox-exec` with the same rules; Chrome's own DNS queries were not observed. Access to host sockets such as Docker is forbidden. WebRTC paths need separate measurement. Another loopback dispatch running at the same time can connect to the unauthenticated CDP port. `--use-mock-keychain` avoids hangs on keychain access.
- **Playwright Chromium** — The service is macOS (Apple Silicon) only. Files outside home, such as `/etc/hosts`, remain readable through `file://`. The browser can reach every host loopback port. The `wsEndpoint` has a GUID path and no authentication. The server Playwright version must match the measured major.minor, or preflight holds the request. The client must use the same major.minor, or the connection fails. The sandbox allows metadata-only reads of home ancestor directories of allowed paths.
- **Read-role reporting and scope** — Claude roles without Bash report shell-dependent checks as unverified. Grok read roles rely on role instructions and post-run change detection.

#### Playwright Chromium setup

**Native Playwright Chromium**

For native Playwright Chromium verification, the Orchestrator starts the browser service with `start-host-service`.

**Installing Playwright Chromium**

1. Install Playwright globally with `npm install --global playwright@1.65.2`.
2. Install the Chromium bundle with `npx playwright install chromium`.

**Service preflight holds**

Check `toolAccess.unavailable` for the `problem` when preflight returns `permission_scope_unverified`.

| `problem` | Condition |
|---|---|
| `playwright_missing` | Preflight cannot locate a global Playwright installation. |
| `playwright_version_mismatch` | The installed Playwright major.minor differs from the measured version. |
| `sandbox_exec_missing` | `SANDBOX_EXEC` cannot run. Windows reports this for Playwright Chromium. |
| `user_home_unverified` | `userHome` is not an absolute path. |
| `browser_missing` | The Chromium executable or, for CDP, `CHROME_EXECUTABLE` cannot run. On Linux, no Google Chrome under `/opt/google/chrome` can run. |
| `isolation_unavailable` | CDP on Windows, or the Linux sandbox check fails for another reason. |
| `landlock_unavailable` | CDP on Linux without Landlock ABI 3 or later. |
| `seccomp_unavailable` | CDP on Linux without usable seccomp. |
| `scratch_unverified` | CDP on Linux without a verifiable temporary directory. |
| `service_unmeasured` | The requested service is outside the measured scope, such as Firefox or WebKit. |

#### Codex host approvals

On a Codex host, the Orchestrator obtains separate escalation approval each time it runs an event-free `observe` wait through the CLI. MCP calls run outside the host sandbox approval procedure. If the host sandbox blocks browser access, the Tester requests escalation approval for each browser command. If the Tester cannot request approval or approval is refused, the Tester reports “environment constraint (host only)” and records the blocked checks and what remains unverified. The Orchestrator performs host verification within existing authority.

#### Host service recovery

If cleanup cannot be confirmed, ARC keeps the scratch files and reports `hostServiceRecovery: "warning"`; check the reported paths.

### Maintenance and source map

| Maintenance | Effect and boundaries |
|---|---|
| Reinstall | Refreshes packaged files and replaces managed profiles. Valid model settings and omitted limits survive. Open new sessions to load the changes. |
| Packaged references and runtime | Shared and platform sources compose into packaged references and a generated runtime. Run `node scripts/build.mjs` to build generated files and `node scripts/build.mjs --check` to verify them. Published postinstall is informational. |
| Explicit upstream refresh | Run the Updater in the checkout to refresh mapped references and the manifest together. Publication errors trigger rollback and may leave reported residual paths. If cleanup fails after publication, the published files remain in place. Install and upgrade use packaged references. |
| Manifest | Update and check `MANIFEST.sha256`. Model settings and the root README are excluded. |
| Cleanup | Install removes valid legacy completion blocks. Status leaves shell files alone. Inspect residuals separately from agent Git recovery. |
| Runtime checks during development | A worktree runtime differs in bytes from the installed copy, so a live dispatch holds with `activation_unverified`. Run only tests in the worktree. For a live dispatch, update the installed copy to that build with user approval, apply Configure, and use a new session when profiles changed. Workflows in progress need a version transition. |

| Concern | Source |
|---|---|
| References | [Claude](../claude/skill/references), [Codex](../codex/skill/references), [Gemini](../gemini/skill/references), [Grok](../grok/skill/references), [shared](../shared/skill/references) |
| Profiles and models | [Claude](../claude/agents), [Codex](../codex/agents), [Gemini](../gemini/agents), [Grok](../grok/agents), [model settings](../README.md#models-and-language) |
| CLI and management | [Root](../lib/cli/root.mjs), [TUI](../lib/tui/app.mjs), [operations](../lib/management/operations.mjs), [watch](../lib/watch/index.mjs) |
| Installation and routing | [Targets](../lib/installer/targets.mjs), [plans](../lib/installer/plan.mjs), [settings](../lib/installer/runtime-config.mjs), [install](../lib/installer/install.mjs), [remove](../lib/installer/uninstall.mjs), [transactions](../lib/installer/transaction.mjs), [bridge gates](../lib/runtime/role-dispatch-policy.mjs) |
| Maintenance checks | [Updater](../scripts/update-skills.sh), [manifest](../scripts/update-manifest.mjs), [build and check generated files](../scripts/build.mjs), [harness tests](../tests/test_harness_contract.py), [Node tests](../tests/node) |

#### Development commands

```sh
npm ci --ignore-scripts
node scripts/build.mjs
npm test
```

Install dependencies, build, then run the tests. Run `node scripts/build.mjs` before running an individual test file directly.
