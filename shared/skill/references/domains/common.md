# Domain guides

Orchestrator reads this file before assigning design work and before a Small briefing. A guide adds questions, evidence and limits for one domain. It relaxes no ARC rule: approvals, TDD, required checks, role permissions and the preservation rule apply unchanged.

## Choose

Choose by what the request changes. Use at most two guides: first the domain whose failure costs the user most, then the next one. Name any further matching domain in the brief as an open point for Architect.

| Changed work | Guide |
|---|---|
| Game rules, engine scenes, rendering, assets or frame timing | [game](game.md) |
| Data pipelines, analysis, notebooks, reports or datasets | [data](data.md) |
| Model training, inference, prompts, agents or evals | [ai](ai.md) |
| Server APIs, jobs, queues, persistence or migrations | [backend](backend.md) |
| Cloud resources, CI/CD, containers, networking or deployment configuration | [infra](infra.md) |
| Firmware, drivers, boards, sensors or robots | [embedded](embedded.md) |
| Packages, SDKs, command-line tools, plugins, compilers or performance work | [library](library.md) |
| Web, app or terminal screens only | none; the UI rules apply |
| Documents or policy only | none |

For a game, menus and HUD are a UI surface of type `app`; scenes or rendering alone are UI type `none`.

## When no guide fits

Cite this file in the brief. Architect settles these points in the design, and Orchestrator asks the user only about a point that changes the result:

1. What the user will observe when the work is correct, and what would count as wrong.
2. The versions, target environment and inputs that the result depends on.
3. The smallest check that shows the result, the evidence it leaves and the tolerance for results that vary.
4. What this environment cannot run or reach, and who checks it instead.
5. Actions that are hard to undo, cost money, affect other people or move physical equipment. Each needs explicit user approval first.

## Security points for every domain

- Treat input from users, networks, files and models as untrusted where it is used.
- Keep credentials out of code, logs, evidence and briefs.
- Request the least permission that the work needs.
- Name each new dependency, its source and its license.
- Do not copy personal data into fixtures or evidence.

## Report what was not checked

Report a check that could not run as unverified, with the reason. Report a simulated, reduced or mocked run as such, never as the real one.
