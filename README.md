[English](README.md) | [한국어](README-ko.md)

# ARC — Agent Role Coordination

ARC coordinates specialist assignments, handoffs, and verification in Claude Code, Codex, and Gemini CLI, and can use Grok CLI as a bridge target.

## Install

```sh
npm install --global @yunhozz/arc && arc   # run arc in an interactive terminal
npx --yes @yunhozz/arc                     # one-off use
./install.command                          # from a checkout (macOS, Linux)
.\install.cmd                              # from a checkout (Windows)
```

Windows PowerShell 5.1 does not support `&&`; run the two commands separately.

| Requirements | Supported |
|---|---|
| Tools | Node.js 22+, npm, Git, and network access |
| Systems | macOS 13+ or Linux with glibc 2.28+, on arm64 or x64; Windows 10 1809+ / 11 (x64) |

ARC also installs a local MCP server. See [what ARC installs](docs/harness-operation.md#what-arc-installs).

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

**Routing modes:** Standalone runs every role on one platform; Mixed spreads roles across platforms. See [routing modes](docs/harness-operation.md#routing-modes).

![Standalone example with the Orchestrator assigning roles on one platform](docs/images/mode-standalone.svg)
![Mixed example with the Orchestrator assigning roles across four platforms](docs/images/mode-mixed.svg)

**Difficulty levels:** before work starts, the Orchestrator classifies each request. See [difficulty levels](docs/harness-operation.md#difficulty-levels).

![Difficulty levels](docs/images/difficulty-levels.svg)

## Manage ARC

| Command or menu | Action |
|---|---|
| `arc` → Configure | Set role platforms, models, efforts, hosts, Run mode, language, and subagent limits. Select Apply to publish. |
| `arc` → Status | Check versions, platforms, and MCP connections; turn ARC MCP on or off; select [Upgrade](docs/harness-operation.md#upgrade-and-downgrade) when available. |
| `arc` → Uninstall | Remove one platform or Everything (incl. CLI). `npm uninstall -g @yunhozz/arc` alone leaves the harness and MCP installed. |
| `arc watch` | [Watch](docs/harness-operation.md#watch) Claude and Codex sessions in an interactive terminal. |

## Models and language

The Orchestrator uses the conversation model. Configure sets each specialist’s platform, model, and effort, and the response language for new sessions. Model access varies by account.

| Platform settings | Default specialist model | Default effort |
|---|---|---|
| [Claude](claude/skill/models.toml) | `claude-opus-5-6` | `effort = "medium"` |
| [Codex](codex/skill/models.toml) | `gpt-6.2-sol` | `model_reasoning_effort = "medium"` |
| [Gemini](gemini/skill/models.toml) | `gemini-4-neon` | `effort = "default"` |
| [Grok](grok/skill/models.toml) | `grok-4.6` | `effort = "default"` |

## Platform support

| Platform | Install | Sessions that run workflows | Bridge target |
|---|---|---|---|
| Claude | Yes | Standalone and Mixed host | All specialists |
| Codex | Yes | Standalone and Mixed host | All specialists |
| Gemini | Yes | Standalone; Mixed host held | Read roles only |
| Grok | Yes | No | All specialists |

On Windows, delegation to Codex and to Claude Implementer and Tester needs a recent Windows 11 build and passes a sandbox check before each start. Grok roles and Gemini Implementer and Tester are not available yet. See [bridge contracts](docs/harness-operation.md#bridge-contracts).

ARC can be installed on Grok, and Grok can be used as a bridge target. ARC MCP is not supported in a Grok session, so a Grok session cannot run an ARC workflow. See [host environments](docs/harness-operation.md#host-environments) and [bridge tool access](docs/harness-operation.md#bridge-tool-access).

## Upgrade notes

- Finish active workflows before upgrading when possible. To continue an active workflow after the upgrade, approve its runtime version transition.
- If you use mixed routing and ARC reports that reapplying the configuration was held, run Configure again.

## Guides

[Harness operation](docs/harness-operation.md) · [Claude Code](claude/skill/SKILL.md) · [Codex](codex/skill/SKILL.md) · [Gemini CLI](gemini/skill/SKILL.md) · [Grok CLI](grok/skill/SKILL.md)
