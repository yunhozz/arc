[English](README.md) | [한국어](README-ko.md)

# ARC — Agent Role Coordination

ARC coordinates specialist assignments, handoffs, and verification in Claude Code, Codex, Gemini CLI, and Grok CLI.

## Install

Run `npm install --global @yunhozz/arc`, then `arc` in an interactive terminal. For one-off use, run `npx --yes @yunhozz/arc`.

From a checkout, run `./install.command`. If `node_modules` is missing, it installs dependencies with `npm ci --ignore-scripts`, which requires network access. It then checks generated files and rebuilds them if needed before starting ARC.

| Requirements | Supported |
|---|---|
| Tools | Node.js 22+, npm, Git, and network access |
| Systems | macOS 13+ or Linux with glibc 2.28+, on arm64 or x64 |

ARC also installs a local [MCP server](#arc-mcp). See [what ARC installs](docs/harness-operation.md#what-arc-installs) for platform home requirements and MCP files.

For development, install dependencies with `npm ci --ignore-scripts`, run `node scripts/build.mjs`, then run `npm test`. Run `node scripts/build.mjs` before running an individual test file directly.

## How ARC works

| Role | Responsibility |
|---|---|
| Orchestrator | Coordinates from the current conversation and accepts results after the required checks |
| Scouter | Researches sources and explores the repository |
| Architect | Authors design and brainstorming drafts and first complete spec drafts |
| Planner | Authors first complete plan drafts |
| Implementer | Makes assigned changes |
| Tester | Runs assigned verification |
| Reviewer | Independently reviews changes |

### Routing modes

| Mode | Meaning |
|---|---|
| Standalone | One platform runs the Orchestrator and all six specialists. |
| Mixed | Two or more platforms participate. A supported host routes each role to its configured platform. The first participant in Claude → Codex → Gemini → Grok order anchors routing. |
| Unverified | Apply is blocked. Inspect the reported paths. |

![Standalone example with the Orchestrator assigning roles on one platform](docs/images/mode-standalone.svg)
![Mixed example with the Orchestrator assigning roles across four platforms](docs/images/mode-mixed.svg)

### Difficulty levels

Before work starts, the Orchestrator classifies each request into one of seven levels and briefs the level and its basis.

![Difficulty levels](docs/images/difficulty-levels.svg)

| Level | Fits when | Flow |
|---|---|---|
| L0 Lookup | A question or research, with no file edits | Answer directly or route to a Scouter |
| L1 Spike | A feasibility or behavior probe with a definable question and method; no product changes kept | Approve the question and method → probe → report; reclassify any follow-up implementation |
| L2 Direct | One small, low-risk change that passes the direct-path checks | The Orchestrator edits directly |
| L3 Small | One change unit and one verification path, with no open decisions, dependent stages, shared state or ordering concerns. Excludes security, permissions, public interfaces and data loss or migration | Briefing agreement approves scope → fresh Implementer with TDD → fresh Tester; Reviewer if risk requires |
| L4 Scoped | Only open decisions, or Small's excluded security, permissions or data-loss concerns, rule out Small | Architect drafts a short design → design approval → Implementer |
| L5 Planned | Dependent stages, cross-component integration or shared state, lifecycle or integration-order concerns, or several verification paths | Short design → plan → plan approval; commit the design with the plan |
| L6 Architectural | Several tasks must share a new contract, or the work changes a stored data format, a migration or a public interface | Confirm the start → spec → approve the spec → plan → approve the plan |

Choose the first level whose conditions all hold. When no level's conditions all hold, the level is L5 Planned. See [workflow contracts](docs/harness-operation.md#workflow-contracts) for entry conditions and approval, handoff, and verification rules.

### ARC MCP

The Orchestrator calls tools on the local ARC MCP server, which calls the core API directly. Use `arc_status_batch` to read several workflows at once. Use the CLI only for an `observe` wait without an `event` when `waitMs` exceeds the platform's `observeWaitLimitMs`. Check the limit with `arc_system_status`. Other argv commands return `cli_command_not_supported` with exit code 2. The server accepts connections only on `127.0.0.1` and runs outside the host CLI sandbox with your user permissions; turning ARC MCP on authorizes this. Use `arc` → Status to check MCP status or turn ARC MCP on or off. See [execution support](docs/harness-operation.md#execution-support). The server also offers four management tools: `arc_system_status`, `arc_watch_events`, `arc_configure_preview` and `arc_configure_apply`; see [management and observation tools](docs/harness-operation.md#management-and-observation-tools).

### UI skills

ARC includes UI guidance for web, app, and terminal work. The compressed package is about 2.1 MB. The optional `agent-browser` program adds about 22 to 26 MB, depending on the platform. Searching the UI materials requires Python 3. ARC can be installed without Python.

Browser checks through a bridge dispatch require macOS, Google Chrome, and a granted `browser-cdp` service. In Standalone, follow the UI evidence check in the role instructions. For a dispatch prepared through Mixed routing, the runtime checks the evidence before the dispatch can complete. Maintainers refresh the bundled skills with `scripts/update-skills.sh`. In plan work, only the final Tester checks screens with these skills; task Testers do not receive them.

### Upgrade notes

- Finish active workflows before upgrading when possible. To continue an active workflow after the upgrade, approve its runtime version transition.
- If you use mixed routing and ARC reports that reapplying the configuration was held, run Configure again.
- After upgrading, restart the MCP server in `arc` → Status. Set `MCP server` to `Off`, select `Apply`, and confirm. Then set it to `On`, select `Apply`, and confirm again.
- When MCP is Off or unreachable, workflows stop. Use `arc` → Status to recover, or select `Upgrade` there if an update is available.

## Manage ARC

| Command or menu | Action |
|---|---|
| `arc` → Configure | Set role platforms, models, efforts, hosts, Run mode, language, and subagent limits. Select Apply to publish. |
| `arc` → Status | Check the version, platform status, and MCP connection map. Turn ARC MCP on or off, or select Upgrade when available to update and reapply the current configuration. See [upgrade and downgrade](docs/harness-operation.md#upgrade-and-downgrade) · [legacy migration](docs/harness-operation.md#legacy-migration). |
| `arc` → Uninstall | Confirm removal of one platform or select Everything (incl. CLI). |

Use `arc` → Uninstall to remove the installed harness and clean up the MCP service and its registrations. Running only `npm uninstall -g @yunhozz/arc` removes the global CLI and leaves the harness and MCP installation in place.

## Models and language

The Orchestrator uses the conversation model. Configure sets each specialist’s platform, model, and effort, and the response language for new sessions. Model catalogs list candidates. Access can vary by account.

| Platform settings | Default specialist model | Default effort |
|---|---|---|
| [Claude](claude/skill/models.toml) | `opus` | `effort = "medium"` |
| [Codex](codex/skill/models.toml) | `gpt-6.2-sol` | `model_reasoning_effort = "medium"` |
| [Gemini](gemini/skill/models.toml) | `gemini-4-neon` | `effort = "default"` |
| [Grok](grok/skill/models.toml) | `grok-4.6` | `effort = "default"` |

## Watch sessions

Run `arc watch` in an interactive terminal. Choose a Git worktree or watch the current directory outside Git, then confirm the platforms. Claude and Codex are supported. Watch shows messages, skill and plugin calls, ARC MCP calls (command and IDs only), dispatches, and file changes. Secret masking is incomplete. See [watch controls and limits](docs/harness-operation.md#watch) or run `arc watch --help`.

## Platform support

| Platform | Standalone | Mixed host | Bridge target | Auth check |
|---|---|---|---|---|
| Claude | Yes | Yes | All specialists. Write roles are sandboxed. | `claude auth status` |
| Codex | Yes | Yes | All specialists | `codex app-server` refresh (network) |
| Gemini | Yes | Held | Read roles only | None (`auth unverified`) |
| Grok | Yes | Yes | All specialists. Write roles use a per-dispatch sandbox profile. | None (`auth unverified`) |

Codex hosts ask for escalation approval on every runtime call, including native calls. Start Grok hosts with `grok --permission-mode default` and choose `Allow once` for each runtime call.

See [execution support](docs/harness-operation.md#execution-support) for host approvals and Desktop holds, and [bridge tool access](docs/harness-operation.md#bridge-tool-access) for permissions and limits.

## Guides

[Harness operation](docs/harness-operation.md) · [Claude Code](claude/skill/SKILL.md) · [Codex](codex/skill/SKILL.md) · [Gemini CLI](gemini/skill/SKILL.md) · [Grok CLI](grok/skill/SKILL.md)
