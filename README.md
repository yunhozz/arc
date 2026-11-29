# ARC — Agent Role Coordination

ARC coordinates specialist assignments, handoffs, and verification in Claude Code, Codex, Gemini CLI, and Grok CLI.

## Install

Run `npm install --global @yunhozz/arc`, then `arc` in an interactive terminal. For one-off use, run `npx --yes @yunhozz/arc`.

| Requirements | Supported |
|---|---|
| Tools | Node.js 22+, npm, Git, and network access |
| Systems | macOS 13+ or Linux with glibc 2.28+, on arm64 or x64 |

See [platform home requirements](docs/harness-operation.md#what-arc-installs).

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

Before work starts, the Orchestrator classifies each request into one of seven difficulty levels, from Lookup to Architectural, and briefs the level and its basis. See [workflow contracts](docs/harness-operation.md#workflow-contracts) for the levels and for approval, handoff, and verification rules.

## Manage ARC

| Command or menu | Action |
|---|---|
| `arc` → Configure | Set role platforms, models, efforts, hosts, Run mode, language, and subagent limits. Select Apply to publish. |
| `arc` → Status | Check installed platforms, settings, diagnostics, and version. Select Upgrade when available. |
| `arc` → Uninstall | Confirm removal of one platform or select Everything (incl. CLI). |

## Models and language

The Orchestrator uses the conversation model. Configure sets each specialist’s platform, model, and effort, and the response language for new sessions. Model catalogs list candidates. Access can vary by account.

| Platform settings | Default specialist model | Default effort |
|---|---|---|
| [Claude](claude/skill/models.toml) | `opus` | `effort = "medium"` |
| [Codex](codex/skill/models.toml) | `gpt-6.2-sol` | `model_reasoning_effort = "medium"` |
| [Gemini](gemini/skill/models.toml) | `gemini-4-neon` | `effort = "default"` |
| [Grok](grok/skill/models.toml) | `grok-4.6` | `effort = "default"` |

## Watch sessions

Run `arc watch` in an interactive terminal. Choose a Git worktree or watch the current directory outside Git, then confirm the platforms. Claude and Codex are supported. Watch shows messages, skill and plugin calls, dispatches, and file changes. Secret masking is incomplete. See [watch controls and limits](docs/harness-operation.md#watch) or run `arc watch --help`.

## Platform support

| Platform | Standalone | Mixed host | Bridge target | Auth check |
|---|---|---|---|---|
| Claude | Yes | Yes | All specialists. Write roles are sandboxed (`G1`). | `claude auth status` |
| Codex | Yes | Yes | All specialists | `codex app-server` refresh (network) |
| Gemini | Yes | Held (`GG2`) | Read roles only (`GG1`) | None (`auth unverified`) |
| Grok | Yes | Yes | All specialists. Write roles use a per-dispatch sandbox profile (`GK1`). | None (`auth unverified`) |

Codex hosts ask for escalation approval on every runtime call, including native calls. Start Grok hosts with `grok --permission-mode default` and choose `Allow once` for each runtime call.

See [execution support](docs/harness-operation.md#execution-support) for host approvals and Desktop holds, and [bridge tool access](docs/harness-operation.md#bridge-tool-access) for permissions and limits.

## Upgrade

Select Status → Upgrade to update and reapply the current configuration. See [upgrade and downgrade](docs/harness-operation.md#upgrade-and-downgrade) for recovery and [legacy migration](docs/harness-operation.md#legacy-migration) for older Mixed installations.

## Guides

[Harness operation](docs/harness-operation.md) · [Claude Code](claude/skill/SKILL.md) · [Codex](codex/skill/SKILL.md) · [Gemini CLI](gemini/skill/SKILL.md) · [Grok CLI](grok/skill/SKILL.md)
