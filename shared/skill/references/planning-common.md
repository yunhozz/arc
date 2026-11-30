# Planning and approval — shared text

This file holds text shared by every platform's planning.md. Each part belongs to the section that links to it and has the same force there.

<a id="authorization-and-scope"></a>
## Authorization and scope

Use the [fast gate and envelope](handoff.md#orchestrator-direct-path-for-small-tasks) alongside these existing scope and approval rules; reuse valid approvals and hold changed scope under these rules.

An explicit execution request authorizes only sufficiently specified scope from that request or a description the user explicitly references. Confirm intent/outcome/constraints/document depth/verification risk and no unresolved material behavior/method/risk decision. Record approval evidence, scope, criteria, constraints and depth. Orchestrator MAY choose routine execution/check details, not unapproved product behavior/material scope. Restating/handoff/restart of unchanged scope needs no new approval.

Silence, ambiguous assent, other-work approval and vague blanket improvements are insufficient. The drafting role's new material choices are not automatically approved. Request missing decisions through Orchestrator. Required specs/plans retain separate ordered approval.

Hold affected work for material changes to scope, method or risk, and report the missing decision, evidence and remaining scope. Target change, unclear ownership, unexpected state, unresolved failure or missing inputs also hold under [handoff](handoff.md)/[recovery](git-recovery.md). Distinguish new authorization from existing-scope execution issues; routine correction/reverification needs no duplicate approval. Revalidate after resolution.

<a id="probe-scope"></a>
### Probe scope

Probe-only work ends with approved-question findings/evidence/limits/uncertainty, including well-supported infeasibility. It authorizes neither product retention nor subsequent implementation. Record question/method/scope/criteria/constraints; a specific request MAY approve them. Match checks to purpose/risk, not product-proof claims.

If explicitly requested probe+implementation is fully specified, classify the whole scope. Under Bounded conditions, probing is internal with no new report-time approval boundary. Unknown implementation is not blanket authorization. Materially changed scope/method/risk or new decisions hold implementation for reassessment and required design/spec/plan approvals. Probe-only remains separate.

<a id="formal-drafting-boundary"></a>
## Formal drafting boundary

Initial design/brainstorming MAY precede target choice. On the Architectural path, [start confirmation](planning.md#architectural-start-confirmation) supplies the approved scope/depth/document set and the explicit choice that the next sentence requires. Before the first required spec/plan draft, record verified source workspace/repository, branch/HEAD, changes/ownership, explicit choice, approved scope/depth/document set and planned relative paths. The drafting role (Architect or Planner) returns the complete first draft and self-review in chat before target preparation. Revalidate source and selected target at the focused preparation gate, prepare the chosen target, compare actual target and preservation, then review and save in the verified prepared target. Planned paths prove no preparation. Missing or mismatched evidence holds affected work; preparation alone never starts Implementer.

Small-task direct edits follow only [handoff](handoff.md#orchestrator-direct-path-for-small-tasks), stopping/reclassifying changed scope/risk. Otherwise follow this reference. `brainstorming`/`writing-plans` instruct existing roles, not extra agents; ARC routing/approval overrides alternate executors. Missing required skills block their stage. Integration includes saving, reviewing and directly revising the same spec or plan after the Architect returns a complete spec draft or the Planner returns a complete plan draft; design/brainstorming retain their Architect drafting path.

For Korean requests and briefs, the drafting role uses Korean titles and prose unless another language is requested, preserving identifiers, skill/API names, code, paths, commands and literals. Orchestrator preserves agreed language when saving.

<a id="planner-drafting-preparation-and-consolidated-feedback"></a>
## Drafting preparation and consolidated feedback

The drafting role (Architect or Planner) reports initial/revision progress only to Orchestrator: brief stage/feedback/blocker/next step, never body/excerpts/incremental drafts. Return complete draft/self-review. Raw responses may appear in app/tool surfaces; prompt policy cannot hide them. User updates stay brief/status-based without draft content. At approval present integrated/saved/reviewed Markdown without repeating its body in chat.

Before dispatching a drafting role, evaluate F1–F8 direct-path eligibility, Small eligibility under [difficulty levels](#difficulty-levels) and Bounded plan-omission eligibility independently. Enter each path only when all of that path's existing conditions are proven; if no path qualifies, use normal full evaluation. Orchestrator can read a few already identified files directly; route material research and broad static exploration to Scouter.

1. Preflight relevant policy/references/profiles/tests/parity/manifest/conflicts. Apply formal-target and coordination provenance/input/local-skill gates, including required paths, approved bounded read alternatives and return conditions. Missing inputs/conflicts hold drafting. Read recovery grants no preparation/check/write/approval authority.
2. Maintain a compact ledger of original requirements/IDs, approved/open decisions, exclusions and scope deltas. Consolidate intervening user changes into one brief delta. Separate approvals, path/line-verified facts, assumptions and open decisions.
3. Reuse the same Architect only within the design/brainstorming stage while role, context and source remain valid. Within the design/brainstorming stage, reuse one Architect instance for every [design conversation](planning.md#design-conversation) response, the final design, its consolidated correction and any eligible further call. On the Architectural path, the Architect returns the start summary instead of a final design and, after [start confirmation](planning.md#architectural-start-confirmation), continues as the spec author through a spec-stage delta brief while role, context and source remain valid. Assign a fresh Architect for the spec stage if the design Architect is unavailable or its role, context or source is no longer valid. Assign a fresh Planner for each plan stage and reuse it only for a budget-hold delta within that stage. Each fresh instance's initial brief contains every required field plus saved document paths and approved versions (for the Architectural plan stage, the reviewed spec path, version and SHA-256), and cites a prior brief only when that brief is an accessible file. Send one complete stage-specific initial brief. Include verified source/HEAD/ownership, selected target intent and planned paths (or prepared target for later stages), and scope/exclusions/depth/dependencies/shared contracts/criteria/checks/evidence/holds. Include preceding approved versions and paths, current behavior and connected source/generated/runtime/installer/docs, policy conflicts/resolution direction and exact deliverable. Visual work includes approved sources/versions/criteria/open interpretations. Follow-up briefs send changed fields and cite an accessible prior brief for unchanged fields; inaccessible conversations or hashes alone cannot replace required inputs. Reuse evidence only for the same source set, absolute locator, resolved path, content fingerprint, purpose, approval scope and accessible context. When source, target or scope changed, reconfirm affected inputs.
4. The drafting role returns the complete proportional first draft and self-review. Bounded plan density follows the Planner profile's ARC adaptation (per task ID/title, goal/scope/files, predecessors, criteria and required checks; short self-review checklist), while Architectural plans keep full writing-plans.md density. Briefs carry the Read/Grep exploration budget and MAY set a handback size limit. A return that stops at the exploration budget with a Scouter request is an input hold, not a missing or failed first draft; resend the stage brief as a delta with the Scouter evidence to the same drafting role instance. In the design stage, [design conversation](planning.md#design-conversation) responses are expected returns and use no correction opportunity. Orchestrator saves and reviews it against the fixed checklist: scope/evidence; targets/ownership/paths; policy/conflicts; task boundaries/dependencies/criteria; checks/evidence/holds; roles/approval/commit boundaries; completeness; builder check (Architectural spec: performed when needed under [builder check](planning.md#builder-check), or its skip reason recorded); inventory/scope notation (final design, Architectural start summary and Architectural spec: complete [decision inventory](planning.md#decision-inventory); every document: every file or contract marked change or no change (reason), no ambiguous scope wording). For spec or plan, Orchestrator directly revises the same document, including substantive omissions, before requesting approval. New product decisions outside approved scope require user input first; Orchestrator then revises the document. Missing or failed first drafts stop the stage and do not transfer initial authorship.
5. For design and brainstorming, finish the checklist on the final design before one consolidated correction covering every substantive omission with criterion/defect/evidence/expected fix. Use deltas/`unchanged`; NEVER split by omission. Further calls after correction need approved material scope/evidence changes or concrete unmet checklist items plus meaningful new input/criterion progress. State changed input/target criterion/expected artifact/progress. Existing-scope omissions need no renewed scope approval. Repeated unmet criteria without new input/evidence/progress hold the stage; report criterion/observation/exact unblock decision. DO NOT repeat resolved questions or count rewording/agent replacement as progress.

For design and brainstorming, converse under [design conversation](planning.md#design-conversation) and allow one consolidated correction on the final design. On the Architectural path the conversation ends with the start summary instead of a final design; the summary receives no consolidated correction, and Orchestrator's review and direct revision apply to the spec draft. Orchestrator handles reformatting, re-expression, save and patch errors without calling either drafting role. Separate substantive work uses normal gates. Design, spec and plan stages remain separately ordered: Architectural plan drafting starts only after the spec is saved, reviewed and revised, including Orchestrator's builder check when needed, and its reviewed path, version and SHA-256 are fixed; NEVER draft spec and plan concurrently. Add no fixed call cap/profile count condition or incomplete-draft acceptance.

<a id="design-conversation"></a>
### Design conversation

These rules apply to feature/design/behavior design and brainstorming. Spike, the direct path (F1–F8), Small and non-behavior paths keep their existing rules and need no conversation. Architect never talks to the user directly: Architect → Orchestrator → user → Orchestrator → the same Architect.

Follow this order:

1. Restate: restate the request in your own words and report the facts found; when the user's reason is unknown, ask one open question without options.
2. Approach selection: when a choice is open, show 2–3 approaches in a separate response with a recommendation and a selection question. DO NOT write a document that assumes an approach before the user selects it.
3. Section playback: present each section in 200–300 words ending with a confirmation question, adding a text sketch for screens. When the shape is the user's decision and no visual companion offer has been made yet, return the offer first as a separate message under [visual companion](arc-visual-companion.md#visual-companion).
4. Start summary (Architectural) or short design (Bounded).
5. Document.
6. For Architectural specs, Orchestrator's [builder check](planning.md#builder-check) during save and review when needed.

Rules:

1. Response shape: each Architect response is exactly one of: one question; 2–3 approaches with a recommendation and a selection question; one design section with a confirmation question; or the final design (Architectural: the start summary). Architect splits each response into a user message and Orchestrator notes; Orchestrator relays the user message unchanged.
2. When to ask: ask one question at a time, only when the answer changes the outcome and neither the sources nor the conversation already answer it. Otherwise state "my judgment" with its reason so the user can correct it.
3. Reason first: when the user's reason is unknown, first ask one open question without options; offer options only after hearing the reason.
4. Short path and opt-out: only when no choice is open, one reasonable approach exists and the reason the others do not fit fits in one line, the first response MAY carry a short design and ask for approval (Architectural: a short start summary and ask for start confirmation). The short path is separate from difficulty levels. When the user says to just proceed, stop asking, decide the remaining items as author judgments and list them in the final design or start summary.
5. Relay: Orchestrator relays each user answer verbatim to the same Architect and marks any interpretation it adds separately.
6. No spinning: every call carries a new user answer or new evidence. DO NOT repeat a question without progress; without progress, report the blocked criterion, observed facts and the decision needed to unblock, and hold.
7. Reuse and correction: reuse the same Architect while role, context and source remain valid. Conversation responses are expected returns, not missing or failed drafts, and use no correction opportunity. Orchestrator's fixed-checklist review and one consolidated correction apply to the final design. On the Architectural path the consolidated correction does not apply to the start summary; Orchestrator checks its decision inventory and scope notation before presenting it, and the spec draft takes Orchestrator's review and direct revision.
8. Full Auto: under [Full Auto](planning.md#full-auto-run-mode), Orchestrator records answers decidable within the original request as auto-decisions and sends only questions that need a new decision to the user; [approval.run-mode] limits apply unchanged.

<a id="architectural-start-confirmation"></a>
### Architectural start confirmation

1. Scope: on the Architectural path there is no design document and no design approval. Bounded keeps its design approval; Spike, the direct path (F1–F8), Small and non-behavior paths are unchanged.
2. Start summary: when the [design conversation](planning.md#design-conversation) ends, the Architect returns a short start summary instead of a final design: scope to change, user decisions, author judgments, already-answered items, open checks, path/depth/risk judgment, selected approach and the user's selection basis (or, on the short path, the one-line reason the others do not fit), document set with planned relative paths, and every file or contract marked change or no change (reason). It carries the [decision inventory](planning.md#decision-inventory).
3. Confirmation: Orchestrator checks the summary's decision inventory and scope notation, presents it and, in one confirmation, obtains the user's scope confirmation and explicit target choice under [handoff](handoff.md). The summary is neither saved nor committed. The confirmed summary supplies the approved scope/depth/document set and explicit choice required by the [formal drafting boundary](planning.md#formal-drafting-boundary). When an approach choice was open and no user selection is recorded, Orchestrator does not request start confirmation and first obtains the approach-selection response.
4. Continuation: Orchestrator sends the same Architect a spec-stage delta brief with verified source/branch/HEAD/ownership, the target choice, confirmed scope/depth, document set, planned paths and exploration budget; that Architect returns the complete first spec draft and self-review. If that Architect is unavailable or its role, context or source is no longer valid, assign a fresh Architect with a complete initial brief.
5. Records: every Architectural spec includes a `Decision Record` section (its heading written in the document language) for user decisions and important Architect author judgments. Each entry records the decision, the chosen option, the alternatives rejected and why, and the result and impact. The Bounded short design uses its Approaches section for this purpose. A genuinely new decision during spec or plan drafting goes to the user; Orchestrator records the answer in the spec, rechecks spec↔plan consistency and redrafts affected documents. No design approval is requested.
6. Full Auto: under [Full Auto](planning.md#full-auto-run-mode), scope confirmation within the original request MAY be auto-decided; target choice follows the Execution-target choice row; [approval.run-mode] limits apply unchanged.

<a id="builder-check"></a>
### Builder check

1. Scope: Architectural specs only, and only when needed. Bounded short designs, Spike, the direct path (F1–F8) and Small have no builder check.
2. When needed: during save and review Orchestrator performs it when at least one applies: the review checklist shows places an implementer would have to guess (an undefined contract, path or criterion, or sections that contradict each other); the spec defines a shared contract across several parts or components; or a decision changed in the spec stage after the design conversation, or Orchestrator's direct revision was large. Otherwise skip it and record "builder check skipped: <one-line reason>" in the spec's decision record.
3. Notice: when spec drafting starts, Orchestrator tells the user that during save and review it may, when needed, reread the document as the person who will plan the build and bring questions back once.
4. Performer: Orchestrator performs it itself and assigns no other role or subagent. The criterion is the prompt text of `references/builder-check-prompt.md`, reading DOMAIN as the relevant field (upstream: "Without a subagent tool, read the document as that builder yourself.").
5. Timing: within Orchestrator's save and fixed-checklist review of the Architect's first spec draft, finished before the plan Planner is assigned.
6. Method: reread the saved file from the start, not conversation memory, and find only places that must be guessed and would change the plan if guessed wrong. Sort them into already answered (the conversation or project has the answer; put it in the document), minor (a reasonable implementer could decide it and the deliverable does not change; decide it as Orchestrator's judgment and record ID, judgment and reason in the decision record) and user decision (only the user can answer and the result changes; gather them by importance into one user message). When nothing remains, record "nothing important left".
7. Revision and questions: Orchestrator directly revises and rereviews the same spec. Ask the user-decision group once and record the answers in the spec; new product decisions outside approved scope still need user input first. The round happens once; DO NOT repeat the builder check. When an answer changes the design direction itself, return to the Architect path under the existing rules.
8. Approval attachment: judgments made in the builder check join the [combined approval](planning.md#architectural-combined-approval) attachment list.
9. Role fragments are unchanged by the builder check.

<a id="difficulty-levels"></a>
## Difficulty levels

`Bounded` names no level; in rule text and runtime it covers L4 Scoped and L5 Planned (the short-design family), and the runtime depth value `Bounded` is used only with a plan document (L5).

| ID | Name | Entry conditions (all) | Flow |
|---|---|---|---|
| L0 | Lookup | No file edits; question or research only | Answer directly or route to Scouter |
| L1 | Spike | Probe feasibility or behavior only; retain no product changes; question and method can be defined | Approve question and method → probe → report; reclassify follow-up implementation |
| L2 | Direct | All F1–F8 proven; F2 requires one change unit (U1–U5); F4 requires low risk | Orchestrator edits directly |
| L3 | Small | U1–U5; no open decisions, dependent stages, cross-component shared state, lifecycle or integration-order concerns; one verification path. Behavior changes are eligible; security/permissions, public interfaces and data loss/migration are excluded | Briefing agreement approves scope → fresh Implementer with TDD → fresh Tester; Reviewer if risk requires |
| L4 | Scoped | Only open decisions or Small's excluded areas (security/permissions, data loss) bar Small; U1, U4, U5 and one verification path hold, after any decision; no L5 or L6 entry condition applies | Architect short design → design approval → Implementer |
| L5 | Planned | At least one of dependent stages, cross-component integration or shared state, lifecycle or integration-order concerns, or multiple verification paths; neither A1 nor A2 applies | Short design → plan → plan approval |
| L6 | Architectural | A1 or A2 | Start confirmation → spec → plan → combined approval |

### Change unit

- **U1**: One intent describable in one sentence, with the same rule applied at every location.
- **U2**: No per-location judgment.
- **U3**: The change does not newly define the meaning of an existing contract.
- **U4**: Edit order does not matter. Outputs regenerated by existing commands count as part of the unit.
- **U5**: Search establishes the complete list of locations before classification.

Ten locations meeting U1–U5 are one change; two locations needing different edits are two.

### Architectural entry

- **A1**: Two or more separately implemented tasks must follow the same new contract (format, schema, interface or protocol), which must be defined before the first task.
- **A2**: The work creates or changes a stored data/state format, a data migration or a public interface (CLI or runtime-checked schema).

Without A1/A2, high risk does not raise to L6; risk sets verification strength only, except Direct's low-risk requirement (F4) and Small's excluded areas.

### Classification order

1. Start with the purpose: no edits → L0 Lookup; probe only → L1 Spike. Classify a combined probe and implementation request as a whole within L2–L6.
2. For edit work, check levels in ascending order from L2 and select the first whose conditions all hold. If no level's conditions all hold, select L5 Planned and record the unmet condition IDs.
3. Record the unmet condition IDs each time the level is raised.
4. If a condition is unverified, quickly read a few files to verify it, then classify. An unverified condition alone does not raise the level. Preserve the F1–F8 verdict semantics in the [fast gate](handoff.md#orchestrator-direct-path-for-small-tasks).
5. Keep F4's low-risk requirement for L2 and Small's excluded areas for L3. Otherwise risk does not raise the level; only open decisions (U2 or U3 unmet), Small's excluded areas or L5/L6 entry conditions do.

### Briefing and records

Post the briefing in the output language immediately below the Pre-action gate record. Include the level name and its gloss without an L-number, the basis, why the lower and higher levels do not apply (refer to levels by name), and the scope (files, criteria and checks). For Small, agreeing to the briefing approves that scope. If Scoped or Planned is undecided before design, use `Scoped–Planned` with a note that the level is pending design. Post a new briefing when the level changes.

Example:

```text
Level: Small (small change)
Basis: U1–U5 met, no dependent stages, one verification path
Why not the lower level: behavior changes (Direct allows only low-risk work)
Why not the higher level: no open decisions (U2 and U3 met)
Scope: file list / completion criteria / checks — agreeing approves this scope
```

Use the level name alone as the level identifier in the `path` value and the briefing. For Lookup, use `n/a` in `path` and name Lookup in the reason. In other formal records, use the ID and name. Record the unmet condition IDs when raising the level.

<a id="design-path-and-plan-depth"></a>
## Design path and plan depth

Record depth separately from risk. Risk controls checks/review, not design paths/plan approval, except Direct's low-risk requirement (F4) and Small's excluded areas. Bounded/omission is not low risk; Architectural adds no Tester/Reviewer at every stage. Apply risk rules and specific obligations.

1. Before feature/design/behavior work, assign brief/evidence/local `brainstorming` to Architect. Architect proposes context/path/options/tradeoffs/criteria/assumptions/questions; Orchestrator selects path, integrates, announces scope, routes revisions and obtains approval. NEVER run drafting skills itself. Direct path uses scope record only. Small uses its agreed briefing scope only ([difficulty levels](#difficulty-levels)).
2. Spike distinguishes probe-only from specific combined scope. For Bounded work, Architect drafts the short design and Orchestrator obtains design approval before assigning a fresh Planner for any required plan or an Implementer for execution. Direct edits use an approved scope record. Architectural replaces design approval with one [start confirmation](planning.md#architectural-start-confirmation), then complete Architect spec/self-review and Orchestrator save/review/revision without a separate spec approval request; a fresh plan Planner then drafts from the reviewed spec, and the spec and every plan receive one [combined approval](planning.md#architectural-combined-approval). Both drafting roles are read-only and request no approval.
3. Assess plan depth after design approval (Architectural: start confirmation) and before Implementer, separately from files/LOC/Bounded label. Architectural always uses `writing-plans` and the combined spec+plan approval regardless of size/locality/risk. Bounded skips only for one change unit (U1, U4 and U5 under [difficulty levels](#difficulty-levels)), no dependent stages/cross-component shared state/lifecycle/integration-order concerns and one verification path. Otherwise require a plan. Labels/no-plan requests do not bypass judgment.
4. Record dependencies/depth reasons; also post the difficulty level, design path, depth and risk judgments in the SKILL.md Pre-action gate record and the difficulty briefing below it. Planner returns complete plan/assumptions/open decisions/checks/self-review. Orchestrator saves/reviews/obtains approval before Implementer at user path or `docs/superpowers/plans/YYYY-MM-DD-<feature-name>.md`. Default spec path is `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`.
5. Every Implementer first start/restart needs applicable approvals/artifacts/brief/findings and full handoff. Non-behavior docs/config omit only inapplicable stages. Direct edits need approved scope record and same first-edit gates. Small Implementer starts need the agreed briefing scope as their scope approval and the same gates.

Bounded has no spec stage, spec approval or spec-necessity record. If Bounded work appears to need a spec-level document, DO NOT write one inside Bounded: reassess the design path as Architectural, inform the user and obtain the path-change approval required by existing rules before dependent drafting. Required plans alone imply no written spec.

Only Architect authors the first complete spec draft and self-review. Only Planner authors the first complete plan draft and self-review. Orchestrator reviews and directly revises the same document before approval. An unavailable or failed drafting role stops first drafting rather than transferring authorship. Design approval or start confirmation does not transfer initial authorship.

<a id="architectural-combined-approval"></a>
## Architectural combined approval

For initial fast judgment apply the [fast gate](handoff.md#orchestrator-direct-path-for-small-tasks); its sufficient conditions do not change these depth decisions.

<a id="top-level-plan-tasks"></a>
## Top-level plan tasks

Apply Planner rules: ID/title, goal/scope/files, predecessors/dependencies, criteria, required pre-acceptance Tester/checks/evidence and holds. Tasks MUST be independently implementable/verifiable/acceptable. Inseparable policy/profile/tests/manifest contracts start in one task. If inseparability appears later, stop for revised scope/planning/approvals; NEVER merge distinct approved tasks during execution. Each task also lists the consumers that pin what it changes (tests, fixtures, golden files, manifests and generated outputs), citing lookup evidence.

<a id="top-level-plan-tasks-2"></a>
## Top-level plan tasks

Include the provisional trigger judgment with the substitute-check list and reasons in the plan's final verification section. A plan names a pre-change capture only under [Baseline mode](verification.md#test-scope-and-result-comparison), stating the condition it meets and the acceptance criterion that requires the comparison; a full regression approval, a generic step that records current failures or a wish to compare failures does not qualify, and a full regression baseline needs no plan step. Orchestrator's plan review returns a capture step that states neither condition.

<a id="dependency-and-readiness-record"></a>
## Dependency and readiness record

After approval and before first assignment, canonically link every task ID to plan version. Record explicit/implicit predecessors, inputs/outputs/shared contracts, files/conflicting resources, check/Tester paths, ready/held/reasons, initial ready batch and capacity/serialization reasons. Analyze shared APIs/contracts/generated artifacts/resources even across files. Unsettled contracts/incomplete dependencies block affected tasks; same-file concurrent Implementers are forbidden even on different lines. File separation/list order proves no independence.

Ready requires approvals/preparation, settled inputs/contracts, predecessor checks/Orchestrator acceptance/verified commits or accepted no-change, nonconflicting ownership/resources, available checks/Tester and slots under both full-tree ARC and lower actual runtime limits. Read [limits](limits.md); report runtime constraints without claiming capability. Start ready independent tasks concurrently with fresh Implementers within capacity. On the bridge route, independent Implementers that share one checkout MAY run in parallel only when their `allowedPaths` do not overlap, and otherwise run one at a time; no bridge dispatch shares a checkout in which a native Implementer writes, under [coordination](coordination.md#bridge-target-rules). Record holds/serialization rather than silently following order. Preserve risk/Tester/Reviewer/target gates.

Update on reports/checks/acceptance/commit/slot return/conflicts. Completion alone releases no dependent. Immediately reassess newly ready tasks without waiting for unrelated batches. Failed/uncertain predecessors hold only their chains. Refresh handoff each dispatch; shared Git follows commit rules. This map cannot rewrite approved boundaries or waive approval.

Example: with A → B → C, independent D and two slots, start A/D. After A's checks/acceptance/verified commit, B MAY start while D continues. A failure holds B/C, not unaffected D.

<a id="document-save-evidence-gates"></a>
## Document-save evidence gates

Before the first Architectural spec save or any plan save, read this and record accessible brief/canonical evidence. Saving creates reviewable files, not approval/commits.

| Save | Required evidence |
|---|---|
| Spec | Confirmed start scope/evidence ([start confirmation](planning.md#architectural-start-confirmation)), complete Architect draft/self-review, Orchestrator integration/save/review ownership and absolute path. Architectural only |
| Plan | Bounded: approved design; Architectural: confirmed start scope and the reviewed spec path/version/SHA-256 and review evidence; depth judgment, plan list/dependencies, complete Planner draft/self-review, ownership and absolute path |

Saving for review requires no prior document approval, but does require valid target choice/actual preparation. The reviewed Architectural spec enters the document set before dependent planning; approval follows once for the full set. NEVER call uncommitted files committed. Missing or mismatched evidence stops the affected save.

<a id="complete-planning-document-set"></a>
## Complete planning-document set

Include all current-scope required specs/plans, excluding future projects. Record scope/depth/absolute paths/coverage/versions/status/dependencies/order/omissions/reasons/pending drafting and approvals. Complete means every required document written and approved (Architectural: one combined spec+plan approval; Bounded: plan approval) and no unresolved decision requiring another document. Omit no required artifact.

A required plan implies no spec. Spec stages cover Architectural only; plan stages cover required plans only. Add no spec duty to Spike/plan-skip/non-behavior paths.

Order: initial design approval → explicit target and source snapshot → first required draft/self-review → focused preparation gate → actual preparation/comparison → save/review/revision → Architectural: dependent plan drafting/save/review/revision → spec↔plan consistency check → one combined approval; Bounded: plan approval → full set → verify existing commits/batch remaining approvals → final Git → Implementer. On the Architectural path, [start confirmation](planning.md#architectural-start-confirmation) takes the place of initial design approval in this order and carries the explicit target choice. Omission skips only inapplicable documents with rationale. Complete documents precede staging/commit/handoff, not initial preparation/choice request. Partial approvals authorize no early implementation.

Defer local `brainstorming`'s early spec commit: save/self-review/review the uncommitted spec, draft/save/review all plans, obtain the combined approval, then final batch. Modify no external skill. `writing-plans` implementation commits grant neither planning-document commits nor early Implementer.

| Path | Approval/preparation |
|---|---|
| Spike | L1 Spike: Approve question/method/scope/criteria/constraints; no forced unknown-implementation docs. Implementer probes require handoff; read-only Orchestrator or drafting-role probes without Implementer do not trigger it |
| Small | L3 Small: Briefing agreement approves scope; record U1–U5 and the other Small conditions; no design/plan/spec. Target choice, then handoff with TDD and fresh Tester |
| Bounded, plan skipped | L4 Scoped: Approve short design; record omission conditions. Complete approvals, target choice, actual docs or valid absence, then handoff |
| Bounded, plan required | L5 Planned: Approve design and all required plans; no spec. Draft the first required plan before target preparation; complete set before batch/handoff |
| Architectural | L6 Architectural: Start confirmation → reviewed written spec → all `writing-plans` plans → one combined spec+plan approval. First spec draft before target preparation; full set before batch/final checks/handoff |
| Non-behavior docs/config | Record scope/criteria/inapplicability. Preserve target/Git/docs-or-absence/handoff |

New planning scope requires list/depth/dependency reassessment and approvals before dependent drafting/commit. Approved-body changes need revised approval except task progress records below. New implementation scope holds execution until docs/approvals/preparation complete. Running Implementer stops before newly dependent edits; inspect actual changes/Git without retrospective preparation claims. Reflect approved versions through pending revisions below. Unchanged-document restarts follow handoff lifetime.

<a id="plan-updates-during-execution"></a>
## Plan updates during execution

Task progress records (checkboxes, notes, results, evidence and completion status) preserving the approved contract need no new approval; record classification/reason/actual time. Write task progress records by ticking checkboxes and adding lines (for example, append a status row instead of editing a placeholder row written at approval); editing, deleting or reordering approved lines is a plan revision. Plan-level progress records (final verification results, final Reviewer round verdicts and finding dispositions with user-decision references, and overall completion status) follow [commit](commit.md#execution-time-plan-document-updates): they ride the plan's next task acceptance or final Reviewer follow-up commit, or a standalone closing commit made for pending revisions; otherwise they stay only in the canonical record. After task completion Orchestrator includes that task's own records with its accepted implementation work in the same focused commit, excluding other tasks. DO NOT amend the original planning commit or create a separate docs/fixup commit for those records. Accepted no-change tasks follow the no-change path without empty commits. Removing checks, invented success, unsupported acceptance or mixed scope changes are not progress records.

Changes to goals, task boundaries, scope, criteria, method, risk, dependencies or checks require revised approval before affected work. Hold, obtain the applicable design approval (Bounded; Architectural records the new decision in the revised spec) and document approvals below and prepare target/ownership/checks/handoff. Other body corrections follow version approval; classify typos/paths/commands/explanations by semantic effect. Every non-progress content change, including a mechanical correction, is a plan revision requiring applicable approval/preparation. A contract revision requires a fresh Implementer for remaining work.

Execution-time document revisions take this approval: a spec change with affected plans needs one combined revision approval for the spec and those plans; a plan-only change needs plan approval; a spec-only change needs spec approval after Orchestrator records why no plan is affected. Partial approvals never carry over.

After approval Orchestrator edits the same file, appends a revision-history row and leaves the revision uncommitted. Apply cumulative revisions to that file and append another row. At document end use `Version | Approval time | Classification | Affected tasks | Reason`; keep rows append-only, with no SHA. Add v1 at the first revision using the actual initial approval time. Preserve actual approval chronology, not retroactive authorization; later committed content proves no earlier approval.

Keep all approved spec/plan revisions pending for the accepted commit of the first top-level task executed or reconfirmed against the revised version. Otherwise include them in a current task acceptance or final Reviewer follow-up commit. Only when no implementation work remains before overall completion MAY Orchestrator make one standalone `docs(plan)` closing commit: record that evidence canonically, include all pending revisions and no implementation files. No separate docs/fixup commit is allowed outside this sole closing exception. Plan-level progress records alone never trigger it. Overall completion requires no pending revisions. Exclude revision hunks from independent tasks accepted on a prior version; hold that commit if safe separation is impossible.

NEVER amend planning or implementation commits, reset, replay or rewrite their history. Preserve canonical pending revisions, approved content copies, versions/hashes, approval references/actual times, classification/reason, affected tasks and hold/preparation/resume evidence under [preparation](handoff-prep.md#execution-time-plan-revision). NEVER overwrite old approvals/content. Follow [commit](commit.md#execution-time-plan-document-updates) and [verification](verification.md#evidence-after-plan-revision-commit). Add no Git automation/runtime enforcement/authority/check exemptions.

<a id="evidence-refresh-and-limits"></a>
## Evidence refresh and limits

Missing/mismatched evidence, unfinished approvals, unclear ownership or unresolved failures block affected save/choice request/Git mutation/handoff. Resolve/reverify before resume and on changed scope/version/path/target/Git state. Preserve unrelated changes; read-only investigation remains allowed.

<a id="local-planning-references"></a>
## Local planning references

Brief absolute installed `references/brainstorming.md`/`references/writing-plans.md`. Architect reads the former and Planner reads the latter, resolving relatives from installed `references/`. Missing paths stop the stage without global fallback. Preserve ARC approval/ownership.

<a id="instruction-and-input-provenance"></a>
## Instruction and input provenance

Supply exact skill/reference paths/access state. Separate user instructions/discovered files, approved versions/open questions. Visual criteria link approved source/version/access/IDs/method. Missing inputs/unapproved interpretation hold dependent drafting. Optional alternatives follow [handoff](handoff.md#instruction-sources-bounded-read-recovery-visual-evidence-and-resumption). Both drafting roles stay draft-only in recovery.

<a id="managed-worktree-preparation"></a>
### Managed worktree preparation

Follow [handoff-worktree](handoff-worktree.md).

<a id="approved-cooperative-execution-path-within-the-repository"></a>
## Approved cooperative execution path within the repository

Installed workflow connects plan-mode document commits to Implementer assignment for every task of the workflow. Resolve `<target-home>/skills/arc/runtime/cli.mjs` from the actual loaded skill selected by the installer, including custom homes. Pass path/options as separate `node` arguments. Shell uses safely assigned/quoted `node "$ARC_RUNTIME_ENTRY" <command> --cwd "$ARC_CHECKOUT" --workflow "$ARC_WORKFLOW_ID" --input -`. Follow [handoff](handoff.md) invocation/continuity.

Entry updates migrate no state/renew no approvals; drift requires current evidence. Scope is repository cooperative decisions/records, not native hook/provider/installer installation or blocking direct tools. `no-plan`/omission stays unsupported through Phases 2/3, implying neither policy violation nor new document duty.

At `init`, plan-mode workflows declare `planningDepth`: `Bounded` for Planned (plan-only) work and `Architectural` for Architectural work. Omission remains valid and keeps the spec-and-plan requirement.

Record approved planning-document SHA-256 (Architectural spec and plans; Bounded plans), shared docs-only commit and document/approval versions. For a later task, the CLI accepts current document bytes that differ from the approved hash only when they equal HEAD with no staged, unstaged or untracked change to the document, every commit since the docs commit that changed the document is a CLI-recorded task commit accepted under the same approval, and every approved line remains in order with only checkbox ticks (`[ ]` to `[x]`) and added lines; any other change holds as a plan revision. CLI verifies exact Git-object paths/current bytes before assignment intent. New workflows/late commits prove no past compliance. Prior history/outside execution stays unverified. Approval/native results are `operator-attested`; agent IDs are not authenticated identity.

<a id="full-auto-run-mode"></a>
## Full Auto run mode

Records:
- Each auto decision: user-visible progress message `auto-decided (Full Auto): <gate> → <choice>; reason; alternatives; evidence`, plus the same entry in the canonical handoff record.
- Pre-action gate record: `run` field (`supervised` or `full-auto`).
- Revision-history `Approval time`: `auto-approved (Full Auto) <time>`.
- Runtime `approvalRef` (free text): `full-auto:<doc>@<version>`.
- Completion report: list every auto decision.

Stopping: a user request in this chat to stop or switch to Supervised overrides the installed default and applies from the next gate; earlier auto decisions remain recorded.
