# Planned 설계 문서 커밋 (T0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Planned 문서 세트를 `['design','plan']`으로 바꾼다. 이에 맞춰 runtime 검사, 규칙 문서, 공개 문서, 테스트와 생성물을 함께 갱신한다. 계약(rule ID, reason, 명령 입력, `save-revision` 출력, `planRef` 키 구조)은 바꾸지 않는다.

**Architecture:**

- T1(runtime): 허용 kind 열거 7곳에 `design`을 더한다. `planningDocumentKinds('Planned')`는 `['design','plan']`이다. target intent 완전성 판정과 `approvedOmission`은 `hasExactPlanningKinds`로 통일한다. 저장된 lease는 레거시 plan-only Planned도 계속 읽는다(J0-13). target 준비 경로의 `design` 승인은 Planner review를 면제하고 현재 바이트만 확인한다(OD-1).
- T2(규칙 문서): 공통 reference와 네 플랫폼 `handoff-prep.md`의 문장을 줄 안에서 교체하고, 바뀐 rule pin을 갱신한다.
- T3(공개 문서): README와 harness-operation 영문·한국어판의 문구만 바꾼다.

**Tech Stack:** Node.js ESM, `node:test`, git CLI(읽기 전용), Python `unittest`(계약 테스트)

**Spec:** `docs/superpowers/specs/2026-12-03-planned-design-commit-design.md` v2 (SHA-256 `bddad73c2d587516b251e3b9352ce433e8cd7deeb9acfdbf25c1f090b8a2acc1`)

- v1(`774e9aa3b7387f22ba5e9988275d40ffcc8d212ba939301348caa0d7489f4de3`)은 2026-12-03 사용자가 승인했다.
- v2는 plan 단계의 OD-1 사용자 결정(2026-12-03, design은 review 면제)을 반영한 spec diff다. 이 plan 승인 요청에 함께 첨부한다.
- 반영한 결정: 사용자 결정 U3, U4, U7, U8, OD-1과 작성자 판단 J0-1–J0-18

**작업 위치:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/cooperative-pending-revision`, 기준 HEAD `20465beb`.

- spec과 이 plan 두 파일만 담은 docs 커밋은 T1 전에 Orchestrator가 만든다. 이 커밋은 plan task가 아니다.
- T0의 어떤 커밋도 `docs/superpowers/specs/2026-12-03-pr97-followup-fixes-design.md`와 `docs/superpowers/plans/2026-12-03-pr97-followup-fixes.md`를 건드리지 않는다.

## Global Constraints

명령 실행

- `node`는 Orchestrator가 brief에 적는 절대 경로를 쓴다. `npm run …`은 쓰지 않는다.
- `ARC_RUN_GIT_INTEGRATION=1` 실행은 Orchestrator 단계에서 한다. 이 env가 필요한 test는 `runtime-git.integration.test.mjs`와 `runtime-workflow.integration.test.mjs:147`이다.
  - `runtime-workflow.integration.test.mjs:53`·`:61`은 env 없이 돈다. Implementer와 Tester도 실행할 수 있다.
- 전체 회귀(`node tests/node/run-suites.mjs`)는 실행하지 않는다. 판정 기준은 "20465beb 대비 새 실패 없음"이다.
- Python 계약 테스트는 저장소 루트에서 `python3 -B -m unittest tests.test_harness_contract tests.test_arc_policy`로 실행한다. 근거: `test_arc_policy.py:5` `from tests.codex_agent_source import …`, `test_harness_contract.py:838-839` `unittest.main()`.

계약 값(spec에서 그대로)

- 새 hold rule ID, reason 문구, 명령 입력 필드를 만들지 않는다(AC10). 이 plan이 쓰는 기존 reason:
  - GATE = `Complete exact approved planning-document set required` (`gate.mjs:37`)
  - EVAL-ASSIGN = `approved complete planning-document set required` (`evaluate.mjs:71`)
  - EVAL-COMMIT = `exact approved documents required` (`evaluate.mjs:117`)
  - SET = `Approved depth requires its complete document set` (`target-preparation.mjs:53`)
  - NOSPEC = `Planned depth has no spec stage` (`target-preparation.mjs:52`, `evaluate.mjs:91`)
  - DECLARED = `Declared planning depth differs from target preparation depth` (`target-preparation.mjs:54`)
  - DOCS = `Exact committed planning documents for the declared depth plus current bytes must match approval` (`cooperative.documents`)
  - DEST = `Current reviewed destination bytes required for approval` (`cooperative.mjs:121`)
  - SETBYTES = `Current reviewed bytes required for every approved document` (`cooperative.mjs:140`)
- `schemaVersion`, `cooperative-9` 라벨, `runtime-versions.test.mjs:9-10`은 그대로 둔다.
- 줄 수 유지(spec §3.2, J0-15): runtime 변경은 모두 그 줄 안에서 한다. `planning-common.md`도 줄을 더하거나 빼지 않는다.
- 바꾸지 않는 것(spec §9):
  - `schema.mjs:106`, `target-preparation.mjs:52,75`
  - `role-routing.mjs`, `gate.mjs`, `assignment.mjs`, `acceptance.mjs`, `operations.mjs`, `handoff-record.mjs`. `cooperative.mjs`는 `:121`, `:135` 두 줄만 바꾼다
  - `commit-common.md`, 플랫폼 `planning.md`·`SKILL.md`·역할 프로필, `lib/policy/role-policy.json`
  - `docs/images/*.svg`, 기존 spec과 plan
  - `tests/test_harness_contract.py`, `tests/test_arc_policy.py`
- `shared/skill/runtime/`은 직접 편집하지 않는다.

동반 갱신(소스 테스트가 통과한 뒤 순서대로)

1. (T1) `node scripts/update-runtime-assets.mjs`를 실행한다. 이어서 `node scripts/update-runtime-assets.mjs --check`가 `Runtime payload verified`를 출력해야 한다.
2. (T1) `baselineHash`를 다시 고정한다.
   - `node --test tests/node/runtime-versions.test.mjs`를 실행한다. 실패 출력의 실제 해시로 `tests/node/runtime-versions.test.mjs:11` `baselineHash`를 바꾸고 다시 실행해 PASS를 확인한다.
   - 근거: 바뀌는 7개 파일이 모두 `:20-25` `expectedModules`에 있다.
3. (T1) `tests/node/fixtures/instruction-contracts.json`의 `protected`를 갱신한다.
   - 대상은 6개 항목이다: `:175` `shared/skill/runtime/evaluate.mjs`, `:178` `shared/…/schema.mjs`, `:179` `lib/runtime/evaluate.mjs`, `:182` `lib/runtime/schema.mjs`, `:188` `shared/…/git-evidence.mjs`, `:200` `lib/runtime/git-evidence.mjs`.
   - 값은 `shasum -a 256 lib/runtime/{evaluate,schema,git-evidence}.mjs`의 결과다. lib와 shared의 값은 같다.
   - `target-preparation`·`cooperative-schema`·`role-dispatch-store`는 항목이 없다(grep 0건). `cooperative.mjs` 항목이 있으면 같은 방식으로 갱신하고 보고한다.
   - 확인: `node --test tests/node/instruction-layout.test.mjs` PASS
4. (T1, T2) `node tests/node/fixtures/installed-layout.mjs --write`를 실행하고, `node --test tests/node/installed-layout-golden.test.mjs` PASS를 확인한다.
5. (T1, T2) `node scripts/update-manifest.mjs`를 실행한다. 이어서 `node scripts/update-manifest.mjs --check`가 verified를 출력해야 한다.

- MANIFEST나 golden에 그 task가 바꾼 파일 밖의 diff가 생기면 멈추고 보고한다.
- 고정 장치(pin, `baselineHash`, `instruction-contracts.json`, golden)가 예상 밖으로 실패하면 범위를 넓히지 않고 Orchestrator에 보고한다.
- 테스트 fixture를 고치다가 테스트의 원래 의도(검사 대상 조건)가 바뀌어야 하는 경우가 생기면 멈추고 보고한다.

작업 방식

- TDD로 진행한다. 실패하는 테스트를 먼저 쓰고, 실패를 확인한 뒤 구현한다.
- Implementer는 Git 쓰기와 의존성 설치를 하지 않는다.
- 검증은 task마다 fresh Tester(`mode: task`)가 한다. 수용과 커밋은 Orchestrator가 한다.
- 커밋 메시지는 `type(scope): 한국어 설명` 형식이다. task 하나가 focused 커밋 하나다.
- 진행 기록은 그 task 커밋에 함께 넣는다. amend와 별도 docs 커밋은 하지 않는다.
- 실행 순서는 T1→T2→T3이다.
  - T1과 T2는 golden과 MANIFEST를 함께 바꾼다.
  - T3은 T1 동작을 설명한다.
  - 같은 checkout에서 커밋하면 다른 bridge 실행이 실패하므로 병렬로 돌리지 않는다.

## Review Focus

1. 업그레이드 전에 저장된 plan-only Planned intent의 첫 plan stage는 `approvedOmission`을 받지 않고 hold되어야 한다(J0-4). → T1 TP5
2. Planned design만 있고 plan이 없는 세트는 거부되어야 한다. 대상은 `planRef`, 저장 lease, intent다. → T1 RD1, DS3, TP2
3. Architectural에 design이 섞인 세트는 거부되어야 한다. 대상은 `planRef`, lease, intent다. → T1 RD1, DS3, TP2
4. 저장된 레거시 plan-only Planned lease는 `readLease`와 `validateLease`에서 계속 읽혀야 한다. → T1 DS2
5. Planned design 하나와 plan 여러 개(`planRef` 최대 16개)는 허용되어야 한다. → T1 DS1
6. target 준비 경로에서 design review 면제가 plan·spec까지 번지지 않아야 하고, design 바이트 검사는 남아 있어야 한다(OD-1). → T1 C3

---

### Task T1: runtime Planned 문서 세트에 `design` 추가

**Goal/Scope:** spec §3.2 표를 구현한다. 각 줄은 그 줄 안에서만 바꾼다.

| 파일:줄 | 바뀐 뒤 |
|---|---|
| `lib/runtime/schema.mjs:62` | `!['spec','plan','design'].includes(d.kind)` |
| `lib/runtime/schema.mjs:72` | `return canonicalPlanningDepth(depth)==='Planned'?['design','plan']:['plan','spec'];` |
| `lib/runtime/target-preparation.mjs:37` | intent 문서 kind에 `'design'` 추가 |
| `lib/runtime/target-preparation.mjs:53` | `if(!PLANNING_DEPTHS.includes(request.depth)\|\|!hasExactPlanningKinds(request.documents,planningDocumentKinds(request.depth)))return hold('Approved depth requires its complete document set');` |
| `lib/runtime/target-preparation.mjs:112` | 같은 줄 끝에 `import {hasExactPlanningKinds,planningDocumentKinds} from './schema.mjs';` 덧붙임(import는 파일 끝 `:105-112`에 있음) |
| `lib/runtime/evaluate.mjs:231` | `…&&targetIntent.firstStageId===data.id&&hasExactPlanningKinds(targetIntent.documents,planningDocumentKinds('Planned'));` (두 helper는 `:18`에서 이미 import됨) |
| `lib/runtime/cooperative-schema.mjs:19` | `!['spec','plan','design'].includes(doc.kind)` |
| `lib/runtime/cooperative.mjs:121` | hold 조건의 `stage?.scopeVersion!==state.scopeVersion` 항목과 `!review` 항목을 `data.kind!=='design'&&(stage?.scopeVersion!==state.scopeVersion\|\|!review)`로 묶는다. 경로, destination 바이트, target, versions, actor 검사는 그대로 둔다(OD-1) |
| `lib/runtime/cooperative.mjs:135` | `if(!entry\|\|(doc.kind!=='design'&&(!review\|\|stage?.scopeVersion!==state.scopeVersion))){valid=false;break;}`. `:137-138`의 destination 바이트 검사는 그대로 둔다(OD-1) |
| `lib/runtime/git-evidence.mjs:52` | `documentInput`의 kind에 `'design'` 추가 |
| `lib/runtime/git-evidence.mjs:206` | `readPlanDocumentEvidence`의 `observeDocument`에서 kind에 `'design'` 추가. 오류 문구는 그대로 |
| `lib/runtime/role-dispatch-store.mjs:44` | `!['plan', 'spec', 'design'].includes(document.kind)` |
| `lib/runtime/role-dispatch-store.mjs:51` | `return kinds.has('plan') && kinds.has('spec') === (gate.depth === 'Architectural') && (!kinds.has('design') \|\| gate.depth === 'Planned');` |

추가 테스트와 기존 테스트 이전도 이 task에 포함한다. runtime 동작과 이를 고정하는 테스트, 해시 pin은 하나의 계약이어서 나눌 수 없다.

**Predecessors:** spec+plan docs 커밋, plan 승인 기록, target 검증 증거

**Files:**

| 구분 | 파일 |
|---|---|
| 소스 수정 | 위 표의 7개 파일 |
| 테스트 수정 | `tests/node/runtime-evaluate.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-assignment.test.mjs`, `runtime-target-preparation.test.mjs`, `runtime-gate.test.mjs`, `role-routing-dispatch.test.mjs`, `role-dispatch-store.test.mjs`, `runtime-git-evidence.test.mjs`, `runtime-workflow.integration.test.mjs`, `runtime-versions.test.mjs:11` |
| fixture 수정 | `tests/node/fixtures/instruction-contracts.json`(6개 항목) |
| 재생성 | `shared/skill/runtime/{schema,target-preparation,evaluate,cooperative-schema,cooperative,git-evidence,role-dispatch-store}.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` |

**Interfaces:**

- Produces: `planningDocumentKinds(depth) → ['design','plan'] | ['plan','spec']`. 시그니처는 그대로다.
- 허용 kind는 `{'spec','plan','design'}`이다.
- Consumes: 없음.

**Pinning consumers (근거: grep/read):**

- 위 테스트 파일들의 Planned plan-only 사례(아래 이전 목록)
- `runtime-versions.test.mjs:11`(`expectedModules` `:20-25`)
- `instruction-contracts.json` `protected` 6개 항목
- golden의 `skills/arc/runtime/*` 7개 항목, MANIFEST의 해당 줄

- [ ] **Step 1: 실패하는 테스트 작성과 기존 테스트 이전**

  공통 fixture는 다음과 같다.
  - target-preparation 테스트: `plannedDocuments=[{kind:'design',path:'design.md'},{kind:'plan',path:'plan.md'}]`
  - 그 밖의 테스트: spec 항목의 kind를 `design`으로 바꾼 사본. path와 gitPath는 `design.md`이고, docs-commit `paths`와 git 관찰 `documents`도 함께 바꾼다.

  `runtime-evaluate.test.mjs`

  | ID | 위치·이름 | 단언 |
  |---|---|---|
  | E1 (AC1) | `:232-234` | `planningDocumentKinds` Bounded·Planned → `['design','plan']`. Architectural·`undefined` → `['plan','spec']` |
  | E2 (AC3) | `:119`를 `first Implementer accepts planned design and plan set`로 | design+plan Planned 배정 `allow`. plan-only Planned → `hold`, EVAL-ASSIGN. spec+plan Planned → `hold`, EVAL-ASSIGN. fact를 제거하면 `Git object and approval verification required`(유지) |
  | E3 (AC3) | `:140-152`를 `documents commit accepts planned design and plan set`로, 반복은 `[['design','plan'],['plan'],['spec','plan']]` | design+plan만 `allow`. 나머지는 `hold`, EVAL-COMMIT |
  | E4 (AC3, AC4) | `:153` Bounded·Planned 반복 | design+plan 배정과 docs 커밋 `allow`. plan-only 배정 `hold`, EVAL-ASSIGN |
  | E5 (AC2) | 신규 `workflow state accepts design documents only as a known kind` | `validateWorkflowState`: design 문서가 든 state는 `doesNotThrow`. kind `'code'`는 `throws(/document/)` |
  | 유지 | `:217`, `:252` | NOSPEC |

  `runtime-gate.test.mjs`

  | ID | 위치·이름 | 단언 |
  |---|---|---|
  | G1 (AC3) | `:36`을 `docs-only preflight allows the planned design and plan set`로 | `designPreflight()`는 `fixture('documents')`의 spec 문서·approval·paths·`gitEvidence`를 design으로 바꾼다. Planned → `allow` |
  | G2 (AC3) | `:41-49` | 반복에 Planned plan-only(`planOnlyPreflight()`+Planned)를 추가한다. 모두 `hold`, GATE. 기존 legacy·architectural plan-only, Planned spec+plan은 유지 |

  `runtime-cooperative.test.mjs`

  | ID | 위치·이름 | 단언 |
  |---|---|---|
  | C1 (AC4) | `:192`를 `stored legacy Bounded depth validates and reads as design and plan`로 | `expectedCooperativePlanningKinds(state)` deepEqual `['design','plan']` |
  | C2 (AC2) | 신규 `revision copy schema accepts design kind`. `:542` 테스트가 저장한 state를 복제해 씀 | `records.at(-1).data.documentRevision.documents[0].kind='design'`이면 `schema.validateCooperativeState` `doesNotThrow`. `'code'`는 `throws` |
  | C3 (AC14, OD-1) | 신규 `prepared planned design approval needs current bytes but no planner review`. 기존 target 준비 승인 테스트(`:117`·`:124` 경로를 쓰는 fixture)를 Planned design+plan intent로 복제 | (a) design 단일 승인: planner-review 없이 destination 바이트가 같으면 `allow`, 다르면 `hold` DEST. (b) design+plan 세트 승인: plan review가 있으면 `allow`. design 바이트가 다르면 `hold` SETBYTES. plan review가 없으면 `hold` SETBYTES. (c) 같은 경로로 plan 단일 승인을 review 없이 하면 `hold` DEST. (d) 세트 승인에서 design 경로가 intent와 다르면(`entry` 없음) 예외 없이 `hold` SETBYTES |

  `runtime-assignment.test.mjs`

  | ID | 위치·이름 | 단언 |
  |---|---|---|
  | A1 (AC4) | `:388` | Planned intent 문서 `['design','plan']` |
  | A2 (AC4) | `:406`을 `declared planned design and plan set is assignable without target intent`로 | `declaredDocumentSet('Planned',['design','plan'])`는 fixture의 spec 항목을 design으로 바꾼다. `allow`, `['cooperative.assignment-prepared']` |
  | A3 (AC4) | 신규 `declared planned plan-only set is held` | `hold`, `['cooperative.documents']`, DOCS |
  | A4 (AC4) | `:430`을 `planned design and plan committed set is assignable`로 | `preparedDocumentSet('Planned',['design','plan'])` `allow` |
  | A5 (AC4) | 신규 `planned intent with plan-only set is held` | `hold`, `['cooperative.documents']` |
  | 유지 | `:426`, `:441` | Planned+spec `hold` |

  `runtime-target-preparation.test.mjs`: Planned intent fixture를 모두 `plannedDocuments`로 바꾼다. 대상은 `:128`, `:129`, `:177`, `:186`, `:196`, `:220` 기본값, `:336`, `:468`의 `[architecturalDocuments[1]]`, `:602`, `:626`의 승인 documents(Planned일 때 design 항목과 `docsCommit.paths` `'design.md'` 추가)다.

  | ID | 위치·이름 | 단언 |
  |---|---|---|
  | TP1 (AC6) | `:193`을 `approved planned design and plan first stage does not require an omitted spec`로 | intent `allow`. 첫 plan stage `allow` |
  | TP2 (AC5) | `:278-291` 반복을 AC5 표로 | `[['design-plan',plannedDocuments,'allow'],['plan',[plan],SET],['design',[design],SET],['both',architecturalDocuments,NOSPEC],['spec',[spec],NOSPEC],['spec-design-plan',[spec,design,plan],NOSPEC]]`. 이름은 `planned intent requires exactly design and plan` |
  | TP3 (AC5) | 신규 `architectural intent with a design document is held` | Architectural `[spec,plan,design]` → `hold`, SET. Architectural `[spec,plan]` → `allow` |
  | TP4 (AC2) | 신규 `intent record validation accepts design and rejects unknown kinds` | `validateTargetPreparationRecord('intent',…plannedDocuments)` `doesNotThrow`. kind `'code'`는 `throws(/Invalid target preparation intent/)` |
  | TP5 (AC6, J0-4, Review Focus 1) | 신규 `stored legacy plan-only planned intent loses the omission` | design+plan intent를 기록한다. 이어서 저장된 `targetIntents[0].documents`와 scope 승인 `data.targetPreparation.documents`를 `[plan]`으로 바꿔 쓴다. 그 뒤 plan stage를 등록하면 `decision==='hold'`이고 `reason`이 `/spec prerequisite/`와 맞는다 |
  | TP6 (AC4) | `:612`를 `readiness resolves for a planned design and plan approval`로 | `contracts[0].documents.length===2` |
  | 유지 | `:240`, `:264`(이름의 `plan-only`를 `design and plan`으로), `:258`, `:617` | 기존 reason |

  `role-routing-dispatch.test.mjs`
  - fixture: `approvedDesign={kind:'design',path:'design.md',approvedSha256:planHash(designBytes)}`, `designBytes='# design\n'`. `planFixture`는 설정 직후 `design.md`를 커밋한다. `:34`의 기본값은 `[approvedDesign, approvedPlan]`이다.

  | ID | 위치 | 단언 |
  |---|---|---|
  | RD1 (AC7) | `:56-74` | 추가 사례: `Planned plan only` `planRef([approvedPlan])`, `Planned design only` `planRef([approvedDesign])`, `Architectural with design` `planRef([{...spec,path:'spec.md'},approvedPlan,approvedDesign],'Architectural')`. 모두 `deny`, `['invalid_request']`. 기존 사례가 설계 누락 때문에 거부되지 않도록 `approvedDesign`을 넣는다. 대상은 `:64`(`[approvedDesign,{...spec,path:'spec.md'},approvedPlan]`), `:66`(design 하나와 plan 16개), `:67`, `:68`, `:70` |
  | RD2 | `:86-91` `assertPlanHold` | documents 기대값 `[{path:'design.md',kind:'design',status:designStatus},{path:'plan.md',kind:'plan',status}]`. `designStatus`의 기본값은 `'ok'`, `:165`(AC7 git 실패)는 `'git_failed'` |
  | RD3 (AC7) | `:124-127`, `:159` | lease gate와 `planCheck`가 두 문서를 담는다. design은 `pendingSha256:null`, `status:'ok'` |
  | RD4 | `:137`, `:157`, `:176`, `:186` | `documents[0]`을 `documents[1]`(plan)로 |
  | RD5 (AC7) | `:198-200` | `planRef([approvedDesign,approvedPlan],'Bounded')` `allow`, `gate.depth==='Planned'`, `gate.documents.length===2` |
  | RD6 | `:574` gate 리터럴 | documents에 design 항목 추가(spec §8) |

  `role-dispatch-store.test.mjs`: `designDoc={...specDoc,kind:'design',path:'docs/d.md'}`

  | ID | 이름 | 단언 |
  |---|---|---|
  | DS1 (AC8) | 신규 `v4 Planned design and plan gate validates and round-trips` | `planLease({depth:'Planned',documents:[designDoc,planDoc]})`는 `createLease`·`readLease` deepEqual. `[designDoc,planDoc,{...planDoc,path:'docs/p2.md'}]`도 `validateLease` `doesNotThrow` |
  | DS2 (AC8, J0-13) | 신규 `legacy Planned plan-only gate still validates` | `planLease({depth:'Planned',documents:[planDoc]})` `doesNotThrow`, round-trip |
  | DS3 (AC8) | `:72-88` cases에 추가 | `Architectural with design` `planLease({documents:[specDoc,planDoc,designDoc]})`, `Planned design only` `planLease({depth:'Planned',documents:[designDoc]})`는 `/Invalid lease values/`. `:78` 유지 |

  `runtime-git-evidence.test.mjs`

  | ID | 이름 | 단언 |
  |---|---|---|
  | GE1 (AC9) | 신규 `plan evidence observes design documents like plans` | `repo.observe({...planDocument,kind:'design'})`로 확인한다. 쓰기만 하면 `not_committed`. 커밋 뒤에는 `{head, documents:[{path:planDocument.path,kind:'design',status:'ok'}]}`. 바이트를 바꾸고 `pendingSha256`를 주면 `pending`. `kind:'code'`는 resolve하고 그 문서의 `status:'git_failed'`(기존 반환 계약, `git-evidence.mjs:189,252`) |
  | GE2 (AC2) | 신규 `approved document input accepts design kind` | `readGitEvidence({target,documents:[{...documents[0],kind:'design'},documents[1]],gitRunner:runner().gitRunner})`가 resolve하고 `docsCommit.documents`가 입력과 같다. `kind:'code'`는 `rejects(/Invalid approved document/)`이고 runner 호출 0회 |

  `runtime-workflow.integration.test.mjs` (env 없이 도는 test)

  | ID | 위치 | 단언 |
  |---|---|---|
  | W1 (AC4) | `:40`의 `preparePlanOnlyAssignment(f)`를 `prepareDocumentAssignment(f,kinds)`로. kind별 `path`·`gitPath` `${kind}.md`, `docsCommit.paths` 매핑 | `:53`을 `declared planned design and plan workflow reaches assignment through command path`로 바꾼다. `['design','plan']`이면 승인 `record` `allow`, 배정 `allow`, `['cooperative.assignment-prepared']` |
  | W2 (AC4) | 신규 `declared planned plan-only workflow is held at documents` | `setup(t,{planningDepth:'Planned'})`에서 `['plan']`이면 배정 `hold`, `['cooperative.documents']` |
  | 유지 | `:61` | `['plan']`, `hold` |

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/node/runtime-evaluate.test.mjs tests/node/runtime-gate.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-workflow.integration.test.mjs`
  - Expected: 새로 쓰거나 바꾼 사례가 FAIL한다(design kind 거부, plan-only 허용, design review 요구).
  - 유지 사례는 PASS한다.
- [ ] **Step 3: 구현** — Goal/Scope 표대로 편집한다. 확인: `git diff --numstat -- lib/runtime`에서 각 파일의 추가와 삭제 수가 같아야 한다. 예상값은 schema 2/2, target-preparation 3/3, evaluate 1/1, cooperative-schema 1/1, cooperative 2/2, git-evidence 2/2, role-dispatch-store 2/2다.
- [ ] **Step 4: 통과 확인** — Step 2 명령과 `node --test tests/node/runtime-acceptance.test.mjs tests/node/runtime-target-preparation.integration.test.mjs`. Expected: PASS(env 전용 test는 skip)
- [ ] **Step 5: 동반 갱신** — Global Constraints 1–5
- [ ] **Step 6: Implementer 보고** — 바뀐 파일, numstat, 명령 결과. Git 쓰기는 하지 않는다.
- [ ] **Step 7: fresh Tester (mode: task)** — 아래 T1 관련 테스트
- [ ] **Step 8: Orchestrator 수용과 커밋** — `feat(runtime): Planned 문서 세트에 design 문서 추가`

**Criteria:** AC1–AC10, AC14, AC13 중 runtime 부분. AC11 중 `git-evidence.mjs` 줄 수 유지

**T1 관련 테스트(Tester):**

- 위 9개 테스트 파일: 바꾼 판정의 직접 테스트
- `runtime-acceptance.test.mjs`: kind와 무관하게 동작하는지 회귀 확인(`readCommitGit` stub `:170`)
- `runtime-target-preparation.integration.test.mjs`: `target-preparation.mjs` 변경의 Architectural 경로
- `runtime-versions.test.mjs`: `baselineHash`, `cooperative-9`
- `runtime-assets.test.mjs`와 `update-runtime-assets --check`: runtime 사본
- `instruction-layout.test.mjs`: `protected` 해시
- `installed-layout-golden.test.mjs`, `manifest.test.mjs`, `update-manifest --check`: 생성물

---

### Task T2: 규칙 문서에 Planned 설계 문서 커밋 반영

**Goal/Scope:** spec §4의 R1–R8, H1–H3, P1, P2, C1을 영문 원문대로 줄 안에서 교체하고, 바뀐 pin을 갱신한다.

- 줄 번호는 20465beb에서 확인했다: planning-common `:118,171,174,219,233,234,282,284`, handoff-common `:148,150,164`, handoff-prep-common `:20`, 네 플랫폼 handoff-prep `:60`, coordination-common `:101`.
- 동반 갱신은 golden과 MANIFEST다.

**Predecessors:** T1 커밋(golden과 MANIFEST를 공유하고, 규칙이 T1 동작을 설명함)

**Files:**

| 구분 | 파일 |
|---|---|
| 문서 수정 | `shared/skill/references/planning-common.md`, `handoff-common.md`, `handoff-prep-common.md`, `coordination-common.md`, `{claude,codex,gemini,grok}/skill/references/handoff-prep.md` |
| fixture 수정 | `tests/node/fixtures/rule-pins.json` 11개 pin |
| 재생성 | `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` |

**Pinning consumers:**

- `rule-pins.test.mjs`. pin 텍스트는 플랫폼 문서와 공유 문서를 합친 effective text에 들어 있어야 한다. 또 다른 테스트 파일에 같은 문장이 있으면 안 된다.
- golden, MANIFEST(4개 handoff-prep 줄, 공유 reference 줄)
- `instruction-language`, `instruction-layout`
- Python `:591`·`:368`의 부분 문자열(유지)

- [ ] **Step 1: pin 먼저 갱신(RED)** — `rule-pins.json`의 `text`만 바꾼다. `origin`은 그대로 둔다.

  | 줄 | pin | 바뀐 뒤 text (해당 부분) |
  |---|---|---|
  | `:436` | RP-033 | `Planned work commits its approved short design and plans in one planning-document commit.` |
  | `:3473` | RP-247 | `…; Planned: design approval, then plan approval covering the current design and every plan) and no unresolved…` |
  | `:9650` | RP-666 | `Approve design and all required plans; no spec; commit the design with the plans. Draft the first required plan before target preparation; complete set before batch/handoff` |
  | `:9712` | RP-670 | `…Architectural spec+plan or Planned design+plan set, not no-plan/omission.` |
  | `:9727` | RP-671 | `…(Architectural spec/plan; Planned design/plan)` |
  | `:9742` | RP-672 | `…(spec/plan for Architectural, design/plan for Planned) with ` |
  | `:9757` | RP-673 | `…(Architectural spec approval and plan approval; Planned design approval and plan approval)/versions…` |
  | `:13439` | RP-925 | `` `Planned` for Planned (design and plan) work `` |
  | `:13454` | RP-926 | `Planned design and plans` |
  | `:13544` | RP-932 (R5) | `\| L4 Scoped \| Approve short design; no plan; record plan-omission conditions. Complete approvals, target choice, actual docs or valid absence, then handoff \|` |
  | `:13559` | RP-933 | `\| L5 Planned \| Approve design and all required plans; no spec; commit the design with the plans. Draft the first required plan before target preparation; complete set before batch/handoff \|` |

  Run: `node --test tests/node/rule-pins.test.mjs`. Expected: `every rule pin appears…`가 위 11개 ID로 FAIL하고, 나머지 test는 PASS한다.
- [ ] **Step 2: 문서 편집** — spec §4의 바뀐 뒤 문구를 그대로 쓴다.
  - 확인 1: `git diff --numstat -- shared/skill/references/planning-common.md`가 `8	8`이어야 한다.
  - 확인 2: `grep -c "commits its approved short design and plans in one planning-document commit." {claude,codex,gemini,grok}/skill/references/handoff-prep.md`가 각 파일 `1`이어야 한다.
- [ ] **Step 3: 동반 갱신** — Global Constraints 4, 5
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs`, `node scripts/update-manifest.mjs --check`, `python3 -B -m unittest tests.test_harness_contract tests.test_arc_policy`. Expected: PASS / verified / 20465beb 대비 새 실패 없음
- [ ] **Step 5: Implementer 보고**
- [ ] **Step 6: fresh Tester (mode: task)**
- [ ] **Step 7: Orchestrator 수용과 커밋** — `docs(references): Planned 설계 문서 커밋 규칙 반영`

**Criteria:** AC11(규칙 문장 반영, 네 플랫폼 문장 동일, pin 통과, `planning-common.md` 줄 수 유지), AC13 중 golden과 MANIFEST

**T2 관련 테스트(Tester):** Step 4 명령 전부

- `rule-pins`: 문장 고정
- `instruction-*`: 문서 배치와 언어
- golden과 manifest: 생성물
- Python: `:591` Order와 `:368` `| L5 Planned |` 부분 문자열 유지

---

### Task T3: 공개 문서 문구 갱신

**Goal/Scope:** spec §5 표의 8곳을 바꾼다: `README.md:55`, `README-ko.md:54`, `docs/harness-operation.md:279,282,423`, `docs/harness-operation-ko.md:279,282,423`.

- `:55/:54/:279`와 `:423`의 원문은 20465beb에서 확인했다. `:282`의 원문은 Implementer가 파일에서 확인한다.
- SVG, L4 행, `:285`는 바꾸지 않는다.
- 생성물은 없다. MANIFEST와 golden에는 이 파일들이 없다(grep 0건).

**Predecessors:** T1 커밋(설명 대상 동작). T2와는 파일이 겹치지 않지만, 같은 checkout에서 커밋이 겹치지 않도록 순차로 진행한다.

**Files:** 위 4개 문서

**Pinning consumers:**

- `tests/node/package-references.test.mjs`(static-references fixture로 문서 참조를 검사함)
- `manifest.test.mjs`(변화가 없어야 함)

- [ ] **Step 1: 기준 확인(RED 대체)** — 문서만 바뀌므로 코드 테스트는 추가하지 않는다. 편집 전 Run: `node --test tests/node/package-references.test.mjs tests/node/manifest.test.mjs`. Expected: PASS
- [ ] **Step 2: 문서 편집** — spec §5 문구를 그대로 쓴다.
  - 확인 1: `git diff --stat -- docs/images`가 비어 있어야 한다.
  - 확인 2: `grep -c "commit the design with the plan" README.md docs/harness-operation.md`가 각각 `1`이어야 한다.
  - 확인 3: `grep -c "설계를 plan과 함께 커밋" README-ko.md docs/harness-operation-ko.md`가 각각 `1`이어야 한다.
- [ ] **Step 3: 통과 확인** — Step 1 명령과 `node scripts/update-manifest.mjs --check`. Expected: PASS / verified
- [ ] **Step 4: Implementer 보고**
- [ ] **Step 5: fresh Tester (mode: task)**
- [ ] **Step 6: Orchestrator 수용과 커밋** — `docs: 공개 문서에 Planned 설계 문서 커밋 안내 추가`

**Criteria:** AC12(영문과 한국어가 같은 내용, SVG 변경 없음)

**T3 관련 테스트(Tester):** Step 3 명령. 문서 참조와 MANIFEST가 그대로인지 확인한다. 영문과 한국어의 내용 일치는 Tester가 문구를 대조한다.

---

## 최종 검증 (모든 task 수용 뒤)

1. **final-mode Tester**: spec §10 묶음과 Python 계약 테스트를 실행한다.

   ```text
   node --test tests/node/runtime-evaluate.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/runtime-gate.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs
   node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/manifest.test.mjs tests/node/package-references.test.mjs
   node scripts/update-manifest.mjs --check
   node scripts/update-runtime-assets.mjs --check
   python3 -B -m unittest tests.test_harness_contract tests.test_arc_policy
   ```

   - 계약 확인 1(AC10): `git diff -U0 20465beb -- lib/runtime`에서 바뀐 줄이 T1 표의 13곳뿐이어야 한다. 새 reason, rule ID, 입력 필드가 없어야 한다.
   - 계약 확인 2(AC11): `git diff --numstat 20465beb -- lib/runtime/git-evidence.mjs shared/skill/references/planning-common.md`가 `2 2`, `8 8`이어야 한다.
   - 보존 확인: `git diff --stat 20465beb -- docs/images docs/superpowers/specs/2026-12-03-pr97-followup-fixes-design.md docs/superpowers/plans/2026-12-03-pr97-followup-fixes.md`가 비어 있어야 한다.
   - 판정: 20465beb 대비 새 실패가 없어야 한다. 의심 실패는 그 파일만 다시 실행해 분류한다. 전체 회귀는 하지 않는다.
   - task 사이 파일 겹침(재확인 대상): golden과 MANIFEST(T1, T2). T1의 runtime 동작과 T2·T3 문구의 일치.
2. **Orchestrator env 실행**: `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs`. Tester가 결과 증거를 확인한다.
3. **최종 Reviewer 1회**: 전체 변경(T1–T3)을 검토한다.
   - 트리거 판단: 필요하다. runtime gate의 문서 세트 계약과 bridge `planRef` 필수 세트를 바꾸는 Architectural 변경이기 때문이다.
   - 대체 검사: 위 Tester 목록. 대체 검사가 Reviewer를 대신하지는 않는다.
   - Reviewer 지적은 Implementer → Reviewer 재확인으로 처리하고, 수용 뒤 focused follow-up 커밋 하나로 남긴다.

## 실행 메모 (Orchestrator)

- T0은 지금 설치된 runtime(`~/.claude/skills/arc/runtime/cli.mjs`)으로 새 cooperative workflow에서 실행한다.
  - `init`: `planningDepth: 'Architectural'`
  - 승인 `record`: documents는 이 spec과 plan(`kind` `spec`·`plan`), commit은 docs 커밋
  - 이어서 task별 범위 `record`, `prepare`, 배정, 수용, 커밋
- T0 Implementer의 bridge `planRef`는 `{depth:'Architectural', approvalRef, documents:[spec, plan]}`이다.
- docs 커밋은 정확히 2개 파일(이 spec과 이 plan)을 담는다.
- T0이 끝나면 로컬 재설치(따로 승인)를 한 뒤 T1–T4 Planned workflow를 시작한다. 이 단계는 이 plan 밖이다.

## 진행 기록

| Task | 상태 | 커밋 |
|---|---|---|
| T1 | 수용 (Tester 718/0/6) | 1ef83687 |
| T2 | 수용 (Node 162/0, Python 150/0) | aca023bc |
| T3 | 수용 (93/0) | fcac8a1d |

### 최종 검증 (plan-level)

- final-mode Tester: runtime 591/0/6, 생성물·규칙 181/0, Python 150/0, manifest·runtime-assets verified, AC10·AC11·보존 확인 통과.
- Orchestrator `ARC_RUN_GIT_INTEGRATION=1` 통합 테스트: 53/0/0.
- 최종 Reviewer 1회차: APPROVE, finding 0건. nit 처리: (1) harness-operation `:282` 문구 단정 → R5로 수정(사용자 결정), (2) design destination 기록 nit → 변경 없음(spec §9와 일치), (3) spec `:136-137` 줄 번호 → R4로 정정(사용자 결정).
- 이 커밋은 최종 Reviewer 후속 커밋이다. 설치된 runtime이 미커밋 개정을 지원하지 않고 spec이 task 범위 밖이어서 cooperative CLI 밖에서 만들었다(사용자 결정 2026-12-03).

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-03 (plan 승인) | 최초 승인 | 전체 | 최초 plan |
| v2 | 2026-12-03 (R1·R2·R3 각 사용자 승인) | 방법·검사 정정 | T1 | R1 세트 승인 가드에 `!entry` 추가와 C3 (d), R2 GE1 `kind:'code'` 기대값을 기존 계약 `git_failed`로, R3 가드 위치 `:134`→`:135` |
| v3 | 2026-12-03 (R4·R5 사용자 승인) | 설명·문구 정정 | T3(후속) | R4 바이트 검사 줄 `:136-137`→`:137-138`, R5 harness-operation `:282` plan-only workflow 안내를 "hold될 수 있음"으로 |
