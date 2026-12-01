# Level remnant cleanup: rule text and runtime depth value

- Date: 2026-12-01
- Level: L6 Architectural (A2: runtime-checked schema value and stored-state interpretation; A1: two tasks follow the new depth-value contract)
- Source: `/Users/ma-24-007/Desktop/workspace/arc`, branch `chore/task-boundary-gate`, HEAD `96ef4f8a`, clean
- Target: current branch (user choice: "현재 브랜치 그대로")
- Document set: this spec; plan `docs/superpowers/plans/2026-12-01-level-remnant-cleanup.md`; one combined spec+plan approval

## Intent

ARC classifies work into seven difficulty levels, L0–L6 (`shared/skill/references/planning-common.md`, "Difficulty levels"). Rule text still carries the earlier three-path framing (Spike/Bounded/Architectural):

- `Bounded` means L4+L5, L5 only or L4 only depending on location.
- "design path" duplicates the level.
- The Architect fragment asks for a "Spike/Bounded/Architectural path".
- The approval table is keyed by old path names.
- The runtime `planningDepth` value `Bounded` keeps the old name in a public, runtime-checked schema.

This change makes rule text use level names and renames the runtime value to `Planned`. It keeps in-flight workflows readable. Rule meaning does not change beyond removing the ambiguity.

## Goals

- G1: Rule text names levels: Scoped (L4), Planned (L5), Architectural (L6). `Bounded` disappears from rule text except where the text describes the legacy stored value.
- G2: The runtime `planningDepth` value set becomes `Planned` | `Architectural`.
- G3: Workflow state stored with `Bounded` before this change keeps working, read as `Planned` without rewriting stored bytes.
- G4: New input and new records cannot introduce `Bounded`.
- G5: Tests, pins, generated mirrors, `MANIFEST.sha256` and the installed-layout golden match the new text and runtime.

## Non-goals

- No new rule, flow, approval or check obligation.
- No migration of stored state (`planning-common.md:278`, "Entry updates migrate no state").
- No change to "short path", "Architectural path" or "direct path" wording (Decision Record J3, J4).
- No change to upstream vendored files (`brainstorming.md`, `writing-plans.md`, TDD files) or to historical `docs/superpowers/**` documents.
- No change to `lib/watch/**`.

## Runtime depth-value contract

### Values

| Value | Meaning | Document kinds |
|---|---|---|
| `Planned` | L5 Planned (plan-only set) | `['plan']` |
| `Architectural` | L6 Architectural | `['plan','spec']` |
| `Bounded` (legacy, stored only) | Read as `Planned` | as `Planned` |

`planningDepth` stays optional; omission keeps its current meaning (spec-and-plan requirement, `planning-common.md:280`).

### Definitions in `lib/runtime/operations.mjs`

Add next to the existing `LEGACY_OPERATIONS` precedent:

- `PLANNING_DEPTHS = Object.freeze(['Planned','Architectural'])`
- `LEGACY_PLANNING_DEPTHS = Object.freeze({Bounded: 'Planned'})`
- `canonicalPlanningDepth(value)`: returns `LEGACY_PLANNING_DEPTHS[value]` when `value` is an own key, otherwise `value` unchanged.

No new runtime module is added, so `COOPERATIVE_RUNTIME_MODULES` and the mirror file set stay unchanged.

### Legacy read rule

Stored values are interpreted, never rewritten.

- `validateWorkflowState` (`schema.mjs:46`) accepts stored `planningDepth` of `Planned`, `Architectural` or `Bounded`.
- `validateCooperativeState` (`cooperative-schema.mjs:59`) accepts the same three values for stored state.
- Every comparison of a depth value uses `canonicalPlanningDepth` on stored operands:

| Location | Current | New |
|---|---|---|
| `schema.mjs:71` `planningDocumentKinds` | `depth==='Bounded'` | `canonicalPlanningDepth(depth)==='Planned'` (covers `schema.mjs:83`, `gate.mjs:37`, `evaluate.mjs:71,117`) |
| `evaluate.mjs:91` | `state.planningDepth==='Bounded'` | `canonicalPlanningDepth(state.planningDepth)==='Planned'` |
| `evaluate.mjs:93` | `state.planningDepth!=='Bounded'` | `canonicalPlanningDepth(state.planningDepth)!=='Planned'` |
| `evaluate.mjs:230` | `targetIntent?.depth==='Bounded'` | `canonicalPlanningDepth(targetIntent?.depth)==='Planned'` |
| `target-preparation.mjs:54` | `request.depth!==state.planningDepth` | `request.depth!==canonicalPlanningDepth(state.planningDepth)` |
| `target-preparation.mjs:55` | `approved?.[k]!==request[k]` for every listed key | for `k==='depth'`, compare `canonicalPlanningDepth(approved?.depth)` with `request.depth`; other keys unchanged |
| `cooperative-schema.mjs:70` | `approved[k]!==intent[k]` for every listed key | for `k==='depth'`, compare `canonicalPlanningDepth(approved.depth)` with `canonicalPlanningDepth(intent.depth)`; other keys unchanged |
| `target-preparation.mjs:75` | `intent.depth==='Architectural'` | no change (value unchanged) |

`status` output reports stored bytes. `planningDepth` is not added to `normalizeStoredOperations` (SJ2).

### Input and new-record rejection

Inputs stay strict, following the `qa` precedent (`operations.mjs:18`, "Request inputs stay strict"):

| Writer | Location | Rule | Result for `Bounded` |
|---|---|---|---|
| Cooperative `init` input `planningDepth` | `cooperative-schema.mjs:9,32` | input must be `undefined` or in `PLANNING_DEPTHS` | throws `Cooperative schema: planning depth` (existing message) |
| Cooperative `record` with `evidence.kind==='approval'` and `evidence.data.targetPreparation.depth` present | `validateCooperativeCommand`, `record` branch | the value must not be a `LEGACY_PLANNING_DEPTHS` key | throws `Cooperative schema: planning depth` (existing message) |
| Target-preparation `intent` request `depth` | `target-preparation.mjs:53` | the allowed list becomes `PLANNING_DEPTHS` | hold `Approved depth requires its complete document set` (existing reason) |
| Workflow-state write | `validateWorkflowState`, `schema.mjs`, when `allowLegacyOperations===false` | fail if `s.planningDepth==='Bounded'` and `legacyOperationsFrom?.planningDepth!=='Bounded'` | throws the existing `planning depth` failure |

Cooperative state gets no validator-level guard. `cooperative.mjs:41` builds `previousOperations` from `approvals`, `assignments` and `audit` only, so such a guard would misfire on legacy state. The three cooperative writers above are the only places that write depth (SJ1). `store.mjs` and `cooperative.mjs` are unchanged.

### Reason strings

| Location | Current | New |
|---|---|---|
| `evaluate.mjs:91` | `Bounded depth has no spec stage` | `Planned depth has no spec stage` |
| `target-preparation.mjs:52` | `request.depth==='Bounded'` … `Bounded depth has no spec stage` | `request.depth==='Planned'` … `Planned depth has no spec stage` |

No other message is added or changed (J9).

## Rule-text replacement rules

### Meaning to replacement

| Old wording meaning | Replacement |
|---|---|
| `Bounded` = L4+L5 (short design, design approval, no spec stage) | "Scoped and Planned" / "Scoped or Planned" (grammar decides) |
| `Bounded` = L5 (plan documents, plan approval, plan density, runtime document set) | "Planned" |
| `Bounded` = L4 (plan omission) | "Scoped (plan-omission)" |
| `Bounded` as runtime value | `` `Planned` ``; legacy `` `Bounded` `` only in the legacy sentence |
| "design path" next to level/depth | removed (the level already carries it) or "level" |
| "Spike/Bounded/Architectural path" | "difficulty level" |
| "path-change approval" / "reassess the design path" | "level-change approval" / "reclassify the level" |
| Path-name lists "Spike, the direct path (F1–F8), Small and non-behavior paths" | "Spike, Direct (F1–F8), Small and non-behavior docs/config work" (same members) |
| Exploration budget "about 15 for Bounded and about 30 for Architectural" | "about 15 for Scoped and Planned and about 30 for Architectural" |
| "Architectural path", "short path", "direct path" (procedure name) | unchanged |

### Locations

`shared/skill/references/planning-common.md`:

| Line | Old | New |
|---|---|---|
| 32 | Under Bounded conditions, probing is internal | Under Scoped or Planned conditions, probing is internal |
| 48 | and Bounded plan-omission eligibility independently | and Scoped (plan-omission) eligibility independently |
| 53 | Bounded plan density follows the Planner profile's ARC adaptation | Planned plan density follows the Planner profile's ARC adaptation |
| 61 | Spike, the direct path (F1–F8), Small and non-behavior paths keep their existing rules | Spike, Direct (F1–F8), Small and non-behavior docs/config work keep their existing rules |
| 68 | or short design (Bounded). | or short design (Scoped or Planned). |
| 86 | Bounded keeps its design approval; Spike, the direct path (F1–F8), Small and non-behavior paths are unchanged. | Scoped and Planned keep their design approval; Spike, Direct (F1–F8), Small and non-behavior docs/config work are unchanged. |
| 90 | The Bounded short design uses its Approaches section | The Scoped or Planned short design uses its Approaches section |
| 96 | Bounded short designs, Spike, the direct path (F1–F8) and Small have no builder check. | Scoped and Planned short designs, Spike, Direct (F1–F8) and Small have no builder check. |
| 109 | `Bounded` names no level; … only with a plan document (L5). | Rule text names levels. The runtime `planningDepth` value `Planned` marks L5 Planned and `Architectural` marks L6 Architectural; workflow state stored with the legacy value `Bounded` is read as `Planned`, and new input MUST NOT use `Bounded`. |
| 145 | level, design path, plan depth or verification strength | level, plan depth or verification strength |
| 164 | `## Design path and plan depth` | `## Design flow and plan depth` (anchor id `design-path-and-plan-depth` unchanged) |
| 166 | not design paths/plan approval | not the level or plan approval |
| 166 | Bounded/omission is not low risk | Scoped, Planned or plan omission is not low risk |
| 168 | Architect proposes context/path/options/…; Orchestrator selects path, integrates | Architect proposes context/level/options/…; Orchestrator selects the level, integrates (SJ4) |
| 169 | For Bounded work, Architect drafts the short design | For Scoped and Planned work, Architect drafts the short design |
| 170 | separately from files/LOC/Bounded label | separately from files/LOC/Scoped/Planned labels |
| 170 | Bounded skips only for one change unit | Skip the plan (Scoped) only for one change unit |
| 170 | Otherwise require a plan. | Otherwise require a plan (Planned). |
| 171 | the difficulty level, design path, depth and risk judgments | the difficulty level, plan depth and risk judgments |
| 174 | Bounded has no spec stage, spec approval or spec-necessity record. If Bounded work appears to need a spec-level document, DO NOT write one inside Bounded: reassess the design path as Architectural, inform the user and obtain the path-change approval | Scoped and Planned have no spec stage, spec approval or spec-necessity record. If Scoped or Planned work appears to need a spec-level document, DO NOT write one at that level: reclassify the level as Architectural, inform the user and obtain the level-change approval |
| 212 | Bounded: approved design; | Planned: approved design; |
| 219 | Bounded: plan approval | Planned: plan approval |
| 221 | Add no spec duty to Spike/plan-skip/non-behavior paths. | Add no spec duty to Spike, Scoped or non-behavior docs/config work. |
| 223 | Bounded: plan approval → | Planned: plan approval → |
| 227–234 | table with `Path` column | table below |
| 243 | design approval (Bounded; Architectural records | design approval (Scoped or Planned; Architectural records |
| 280 | `Bounded` for Planned (plan-only) work | `Planned` for Planned (plan-only) work |
| 282 | Bounded plans | Planned plans |

New table at lines 227–234. Row texts are the current texts minus their "Lx Name:" prefixes. The L0 and L2 rows restate existing rules only (J7):

| Level | Approval/preparation |
|---|---|
| L0 Lookup | No edits; no approval or preparation |
| L1 Spike | (current Spike text) |
| L2 Direct | Approved scope record under the [direct path](handoff.md#orchestrator-direct-path-for-small-tasks) and the same first-edit gates |
| L3 Small | (current Small text) |
| L4 Scoped | (current "Bounded, plan skipped" text) |
| L5 Planned | (current "Bounded, plan required" text) |
| L6 Architectural | (current Architectural text) |
| Non-behavior docs/config | (current text) |

Other shared references:

| File:line | Old | New |
|---|---|---|
| `coordination-common.md:79` | Bounded plan-omission eligibility | Scoped (plan-omission) eligibility |
| `coordination-common.md:79` | about 15 for Bounded and about 30 for Architectural | about 15 for Scoped and Planned and about 30 for Architectural |
| `coordination-common.md:79` | (Bounded: design approval) | (Scoped and Planned: design approval) |
| `handoff-common.md:148` | (Architectural spec/plan; Bounded plan) | (Architectural spec/plan; Planned plan) |
| `handoff-common.md:150` | plan for Bounded | plan for Planned |
| `handoff-common.md:162` | or Bounded plan-only set | or Planned plan-only set |
| `handoff-prep-common.md:20` | Bounded plan approval | Planned plan approval |

Platform files (the same edit in each of `claude`, `codex`, `gemini`, `grok`):

| File:line | Old | New |
|---|---|---|
| `skill/SKILL.md:20` | level, design path, plan depth, role order | level, plan depth, role order |
| `skill/SKILL.md:59` | label `` `Design path and plan depth` `` | `` `Design flow and plan depth` `` (link target unchanged) |
| `skill/references/planning.md:56` | `## Design path and plan depth` | `## Design flow and plan depth` |
| `skill/references/planning.md:42` | Bounded short designs carry | Scoped and Planned short designs carry |
| `skill/references/planning.md:46` | the Bounded plan approval request | the Planned plan approval request |
| `skill/references/planning.md:132` | managed role-policy section | regenerated from `role-policy.json` |
| `skill/references/handoff-prep.md:60` | Bounded plan-required paths commit | Planned work commits |

`lib/prompts/agent-fragments.json`:

| Line | Old | New |
|---|---|---|
| 50 | Bounded plan drafting requires the approved design | Planned plan drafting requires the approved design |
| 54 | or after Bounded design approval | or after Planned design approval |
| 54 | Bounded work has no spec stage | Scoped and Planned work have no spec stage |
| 74 | Bounded work follows Orchestrator's separate depth assessment | Scoped and Planned work follow Orchestrator's separate depth assessment |
| 74 | Bounded/no-plan labels waive nothing | Scoped/Planned/no-plan labels waive nothing |
| 78 | with context, Spike/Bounded/Architectural path, options | with context, difficulty level, options |
| 78 | A Bounded short design needs no separate section | A Scoped or Planned short design needs no separate section |
| 82 | When the brief's depth is Bounded | When the brief's level is Planned |
| 82 | for Bounded only | for Planned only |
| 86 | about 15 for Bounded and about 30 for Architectural | about 15 for Scoped and Planned and about 30 for Architectural |

`lib/policy/role-policy.json:459`:

| Old | New |
|---|---|
| Bounded plan-omission eligibility | Scoped (plan-omission) eligibility |
| For Bounded work, Architect drafts the short design | For Scoped and Planned work, Architect drafts the short design |
| Bounded work has no spec stage | Scoped and Planned work have no spec stage |

`docs/harness-operation.md:279`:

| Old | New |
|---|---|
| `` `Bounded` is the internal umbrella term for Scoped and Planned. The runtime depth value `Bounded` is used only with a plan document (L5). `` | `` The runtime `planningDepth` value is `Planned` (L5) or `Architectural` (L6); workflow state stored with the legacy value `Bounded` is read as `Planned`. `` |

Completeness check: after T2, a search for `Bounded` outside `lib/runtime/**`, `shared/skill/runtime/**`, runtime tests, `docs/superpowers/**` and the negative-assertion list in `tests/test_arc_policy.py:881-885` finds only the legacy sentences (`planning-common.md:109`, `docs/harness-operation.md:279`). A search for `design path`, `Spike/Bounded` and `path-change approval` in rule text finds none.

## File change / no change

| File | Task | Change |
|---|---|---|
| `lib/runtime/operations.mjs` | T1 | change: depth constants and `canonicalPlanningDepth` |
| `lib/runtime/schema.mjs` | T1 | change: 46 accepted set, 71 canonical, write guard |
| `lib/runtime/cooperative-schema.mjs` | T1 | change: 9/32 strict input, 59 stored set, approval `record` check, 70 canonical depth compare |
| `lib/runtime/evaluate.mjs` | T1 | change: 91, 93, 230 |
| `lib/runtime/target-preparation.mjs` | T1 | change: 52–55 |
| `lib/runtime/gate.mjs` | — | no change: goes through `planningDocumentKinds` |
| `lib/runtime/bootstrap.mjs` | — | no change: copies validated input (34) |
| `lib/runtime/store.mjs`, `lib/runtime/cooperative.mjs` | — | no change: existing callers already pass what the guards need (SJ1) |
| other `lib/runtime/*.mjs` | — | no change: no depth use (search evidence) |
| `shared/skill/runtime/*.mjs` | T1 | change: regenerated |
| `shared/skill/runtime/role-policy.json` | T2 | change: regenerated |
| `tests/node/runtime-assignment.test.mjs` | T1 | change: `'Bounded'` → `'Planned'` (139, 158, 177, 182, 192) |
| `tests/node/runtime-cooperative.test.mjs` | T1 | change: 37, 45, 58 values; add legacy cases |
| `tests/node/runtime-evaluate.test.mjs` | T1 | change: 118–201 values, titles, reason string; add legacy cases |
| `tests/node/runtime-gate.test.mjs` | T1 | change: 37, 43 |
| `tests/node/runtime-target-preparation.test.mjs` | T1 | change: 126–128, 161, 178–197, 226–230, 246, 277, 409, 439, 554, 563; titles; add legacy cases |
| `tests/node/runtime-workflow.integration.test.mjs` | T1 | change: 54, 59 |
| `shared/skill/references/planning-common.md` | T2 | change |
| `shared/skill/references/coordination-common.md` | T2 | change: 79 |
| `shared/skill/references/handoff-common.md` | T2 | change: 148, 150, 162 |
| `shared/skill/references/handoff-prep-common.md` | T2 | change: 20 |
| other `shared/skill/references/*-common.md` | — | no change: no matches |
| `{claude,codex,gemini,grok}/skill/SKILL.md` | T2 | change: 20, 59 |
| `{claude,codex,gemini,grok}/skill/references/planning.md` | T2 | change: 42, 46, 56, 132 (regenerated) |
| `{claude,codex,gemini,grok}/skill/references/handoff-prep.md` | T2 | change: 60 |
| `{claude,codex,gemini,grok}/skill/references/handoff.md` | — | no change: 80 "Spike/Architectural" names levels L1/L6 |
| `lib/prompts/agent-fragments.json` | T2 | change |
| `lib/policy/role-policy.json` | T2 | change: 459 |
| `docs/harness-operation.md` | T2 | change: 279 |
| `README.md` | — | no change: no `Bounded`, "design path" or `planningDepth` |
| `tests/node/fixtures/rule-pins.json` | T2 | change: every entry whose `text` contains a replaced phrase (known fixture lines 421, 436, 491, 536, 2770, 2784, 2883, 2931, 2965, 3011, 3068, 3083, 3473, 3531, 3546, 5282, 5312, 5456, 9202, 9307, 9592, 9712, 9727, 9742, 9757, 11953, 11998, 12073, 12838, 12973, 13228, 13363, plus entries pinning the 109, 280 and 282 texts and the table rows); entries with only "Architectural path" or "short path" are unchanged |
| `tests/node/fixtures/instruction-contracts.json` | T2 | change: 65, 152 heading |
| `tests/node/instruction-layout.test.mjs` | T2 | change: 38 heading |
| `tests/test_arc_policy.py` | T2 | change: 368–369 table rows → `"| L5 Planned |"`, rows `"L1 Spike"`, `"L4 Scoped"`, `"Non-behavior docs/config"`; 881–885 no change (negative assertions stay true); 1037 no change (J4) |
| `tests/test_claude_payload.py` | T2 | change: 505 `'Bounded'` → `'Planned'` |
| `tests/test_harness_contract.py` | T2 | change: 167 regex → `reclassify the level as architectural.*level-change approval`; 571, 587 `Bounded: plan approval` → `Planned: plan approval` |
| `MANIFEST.sha256` | T1, T2 | change: regenerated in each task |
| `tests/node/fixtures/installed-layout-golden.json` | T1, T2 | change: hashes updated by hand from the test's diff output in each task |
| `brainstorming.md`, `writing-plans.md`, TDD vendored files | — | no change: upstream text |
| `docs/superpowers/**` | — | no change: historical records |
| `lib/watch/**` | — | no change: unrelated `depth` fields |

## Regeneration commands

- `node scripts/update-runtime-assets.mjs`: `lib/runtime/*.mjs` and `lib/policy/role-policy.json` → `shared/skill/runtime/`
- `npm run update:role-policy`, then `npm run check:role-policy`: managed role-policy sections
- Agent profiles are rendered from `agent-fragments.json` at install time (`lib/installer/manifest.mjs:82`); no tracked generated profile exists. `npm run build:native` only builds the untracked native addon under `build/native/` that the installed-layout golden test loads; it is not a regeneration step.
- `node scripts/update-manifest.mjs`, then `npm run check:manifest`
- Golden: no script; update expected hashes from the installed-layout test's diff output

## Tasks

| ID | Scope | Predecessor |
|---|---|---|
| T1 | Runtime contract: `operations.mjs`, `schema.mjs`, `cooperative-schema.mjs`, `evaluate.mjs`, `target-preparation.mjs`, runtime tests, runtime mirror, MANIFEST, golden | none |
| T2 | Rule text: shared references, platform files, `agent-fragments.json`, `role-policy.json`, `docs/harness-operation.md`, text tests and pins, role-policy regeneration, native build, runtime mirror of `role-policy.json`, MANIFEST, golden | T1 accepted and committed |

The two tasks are serialized for two reasons: both regenerate `shared/skill/runtime/`, `MANIFEST.sha256` and the golden, and T2 text names the T1 value. The Planner finalizes the split.

## Verification criteria

T1:

- C1.1: Init with `planningDepth: 'Planned'` succeeds. `Architectural` and omission behave as before.
- C1.2: Init with `planningDepth: 'Bounded'` throws `Cooperative schema: planning depth`.
- C1.3: `record` of approval evidence whose `data.targetPreparation.depth` is `'Bounded'` throws `Cooperative schema: planning depth`. Other depth values keep current behavior.
- C1.4: A target-preparation intent with `depth: 'Bounded'` holds with `Approved depth requires its complete document set`.
- C1.5: Stored legacy cases behave as `Planned`, and stored bytes are not rewritten:
  - cooperative state with `planningDepth: 'Bounded'` validates;
  - a workflow state with `planningDepth: 'Bounded'` validates;
  - a stored approval record with `targetPreparation.depth: 'Bounded'` plus a new intent with `depth: 'Planned'` passes `target-preparation.mjs:54-55` and `cooperative-schema.mjs:70`;
  - `planningDocumentKinds('Bounded')` returns `['plan']`;
  - the plan-omission branch (`evaluate.mjs:230`) applies to a stored intent with `depth: 'Bounded'`;
  - a stored legacy state stays byte-identical after a read-only `status`.
- C1.6: A workflow-state write that newly introduces `planningDepth: 'Bounded'` fails. A write that keeps an existing stored `Bounded` succeeds.
- C1.7: Spec-stage holds report `Planned depth has no spec stage`.
- C1.8: `node scripts/update-runtime-assets.mjs` leaves `shared/skill/runtime/*.mjs` identical to `lib/runtime/*.mjs`. `npm run check:manifest` passes. The installed-layout golden test passes.
- C1.9: `npm test` shows no new failures against the recorded baseline. The suite has known pre-existing failures, so it is judged by new failures only.

T2:

- C2.1: Every location in "Locations" reads as specified. The completeness searches find only the two legacy sentences.
- C2.2: The anchor `design-path-and-plan-depth` exists in `planning-common.md` and the four platform `planning.md` files, under the heading "Design flow and plan depth". All SKILL.md links resolve.
- C2.3: `npm run check:role-policy` and `npm run check:manifest` pass. Agent-fragment changes are covered by the rule-pins, agent-fragments and golden tests. The installed-layout golden test passes.
- C2.4: Rule pins, instruction contracts, instruction layout and Python contract tests pass with the updated pins.
- C2.5: `npm test` and the Python suites under `tests/` show no new failures. The Planner cites the exact Python command from lookup evidence.

Risk is significant (runtime public value): a fresh Tester per task, and a final Reviewer over the whole change.

## Implementer notes

- Unverified: whether any test pins the role-policy version or hash. Resolve it by running `npm run check:role-policy` and the role-policy tests. A required version bump is an existing-rule consequence and still inside this scope.
- The rule-pins line numbers above are fixture positions at `96ef4f8a`. Locate entries by text, not by line.

## Decision Record

| ID | Decision | Chosen | Rejected alternatives (why) | Consequences |
|---|---|---|---|---|
| D1 | Cleanup scope (user decision: "C. 런타임 값까지") | Rule-text replacement plus runtime value rename | B: keep `Bounded` as a defined umbrella term (leaves one word with three meanings); A: rule text only (leaves the old name in the public schema) | L6 Architectural (A2); spec + plan; compatibility needed (J8) |
| J1 | New runtime value | `Planned`; `Architectural` unchanged | `L5`/`L6` IDs (level identifiers in records use names, `planning-common.md:161`); adding `Scoped` (L4 has no plan document; no-plan/omission unsupported, `planning-common.md:278`) | Both values are level names |
| J2 | Section heading and anchor | Heading "Design flow and plan depth"; anchor id kept | Renaming the anchor (more link churn; id/heading divergence has precedent at `planning-common.md:43-44`) | Links unchanged; only heading pins change |
| J3 | "short path" | Keep | Rename (it is the design-conversation shortcut, already stated as separate from levels) | No change |
| J4 | "Architectural path", "direct path" | Keep | Rewrite to "level" wording (the `path` record field holds the level name, so "<Level> path" means that level's flow; "direct path" is the L2 procedure name) | Related pins and `handoff.md:80` unchanged |
| J5 | Exploration budget | Wording only | New budgets for L1–L3 (drafting briefs exist only for L4+; Spike and pre-depth cases already require a stated number) | No rule change |
| J6 | `docs/harness-operation.md:279` | Replace with the runtime-value sentence | Delete (users may meet `Bounded` in old state); keep (contradicts G1) | User-facing doc explains the legacy value |
| J7 | Approval table rows | Add L0 and L2 rows that restate existing rules | Omit them (the table would not cover all seven levels) | No new obligation |
| J8 | Compatibility of stored `Bounded` | Read as `Planned` without rewrite; strict inputs; new records rejected; no migration | Reject stored `Bounded` (in-flight workflows stop after upgrade); accept `Bounded` in input forever (old name stays public); migrate (contradicts `planning-common.md:278`) | Follows the `qa` → `test` precedent (`operations.mjs:6-44`) |
| J9 | Messages | Rename the spec-stage reason to `Planned depth has no spec stage`; reuse existing messages for rejected input | New explicit "use Planned" messages (new strings and pins for little gain) | Two reason strings change |
| J10 | Test titles | Rename "bounded" → "planned" | Keep (inconsistent with values) | Title-only test edits |
| J11 | Legacy tests | Add C1.2–C1.6 cases | None (the compatibility contract needs proof) | New runtime test cases |
| J12 | Where the legacy mapping lives | `lib/runtime/operations.mjs` | New module (changes `COOPERATIVE_RUNTIME_MODULES` and the mirror set) | Next to the operation-alias precedent |
| J13 | Documenting the legacy value | One sentence at `planning-common.md:109` and the value update at 280 | No documentation (runtime behavior undocumented) | No new rule |
| J14 | Task split | T1 runtime → T2 rule text, serialized | One task (mixes runtime and text review); parallel (shared generated files) | Planner finalizes |
| SJ1 | New-record rejection point | Workflow state: validator guard using `legacyOperationsFrom`; cooperative: strict checks at its three depth writers | Cooperative validator guard (`previousOperations`, `cooperative.mjs:41`, lacks depth fields and would misfire on legacy state) | `store.mjs` and `cooperative.mjs` unchanged |
| SJ2 | `status` output | Reports stored bytes | Normalizing depth in `normalizeStoredOperations` (would blur stored evidence; not needed for decisions) | Legacy state shows `Bounded` in status |
| SJ3 | Approval-record depth check | Reject legacy key only | Validate the whole allowed set at `record` (new behavior beyond scope) | Other values keep current behavior |
| SJ4 | `planning-common.md:168` "context/path/…; selects path" | Treat as a remnant and replace with "level" | Leave (same remnant class as "design path") | One extra location |
| SJ5 | Path-name lists | Same members, level names | Adding Lookup (changes the list) | No meaning change |
| SJ6 | Python test command | Planner cites it from evidence | Guessing a command in the spec | Plan carries the exact command |
| SJ7 | L4 omission phrase | "Scoped (plan-omission) eligibility" | "Scoped eligibility" (loses the omission meaning) | Three locations |

Builder check (Orchestrator, during save and review; performed because this spec defines a value contract shared by several runtime modules and the rule text): every depth use point was rechecked against `lib/runtime` at `96ef4f8a` (`schema.mjs:39-49,71,83`, `cooperative-schema.mjs:9,32,59,76`, `evaluate.mjs:71,91,93,117,230`, `target-preparation.mjs:52-54`, `store.mjs:55`, `cooperative.mjs:221`, `bootstrap.mjs:34`, `gate.mjs:37`). The workflow-state write guard sits beside the existing legacy-operation check (`schema.mjs:49`) and uses the same `legacyOperationsFrom` argument already passed by `store.mjs:55`. Nothing important left.

## Revision History

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-01 12:09 +09:00 (combined spec+plan approval, committed in 3e2907f4) | initial | T1, T2 | Initial reviewed spec (includes the Orchestrator correction of the `build:native` description before approval) |
| v2 | 2026-12-01 14:23 +09:00 (user answer "전부 반영" to the final Reviewer findings) | wording correction (no rule meaning change) | T2 (final Reviewer follow-up) | F1: handoff-prep:60 New → "Planned work commits" ("Planned paths" also means planned relative paths elsewhere); N1: 170 New → "Scoped/Planned labels"; N2: legacy sentences drop "before this change"; N3: `['Bounded']` added to `invalidPlanningDepths` (C1.2/C1.5a test gap) |
