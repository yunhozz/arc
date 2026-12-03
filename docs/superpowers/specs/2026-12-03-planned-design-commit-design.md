# Planned 설계 문서 커밋 (T0) spec

- 날짜: 2026-12-03
- 개정: v2 — 승인본 v1(sha256 774e9aa3…489f4de3) 뒤 plan 단계의 OD-1 사용자 결정(target 준비 경로에서 design 문서는 Planner review 면제)을 반영
- 깊이: Architectural (A2: runtime이 검사하는 문서 kind 열거와 bridge `planRef` 문서 세트를 바꿈)
- 작업 위치: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/cooperative-pending-revision`, 기준 HEAD `20465beb`
- 관련 문서(변경 없음): `docs/superpowers/specs/2026-12-03-pr97-followup-fixes-design.md` v2, `docs/superpowers/plans/2026-12-03-pr97-followup-fixes.md` (둘 다 20465beb). 이하 "T1–T4 문서"

## 1. 목적과 범위

Planned 작업은 승인된 짧은 설계 문서를 plan과 같은 planning-document 커밋에 넣는다(사용자 결정 U3). runtime과 규칙 문서를 이 규칙에 맞게 바꾼다.

- 포함:
  - 새 문서 kind `design`
  - Planned 문서 세트 `['design','plan']`
  - Planned 계약을 다루는 runtime 검사, 규칙 문서, 공개 문서
  - 테스트와 생성물
- 포함(U4): Scoped 규칙 문장의 명확화 한 곳. 동작은 바꾸지 않는다.
- 제외:
  - T1–T4의 내용
  - Scoped의 동작
  - 새 hold rule ID, 새 reason 문구, 새 명령 입력 필드
  - runtime 버전 라벨 변경
  - 릴리스, 전체 회귀
- 변경 없음: "Scoped/Planned에는 spec 단계, spec 승인, spec 필요성 기록이 없다"는 규칙은 그대로다. `design`은 spec이 아니며 Planner-ledger stage도 아니다.

## 2. 현재 동작 (근거)

- `lib/runtime/schema.mjs:71-73`의 `planningDocumentKinds`는 Planned(레거시 `Bounded` 포함)를 `['plan']`, 그 밖을 `['plan','spec']`으로 정한다. 이 helper를 쓰는 곳:
  - `gate.mjs:37`, `evaluate.mjs:71,117`
  - `role-routing.mjs:181` (`normalizePlanRef`)
  - `schema.mjs:84` (`expectedCooperativePlanningKinds`의 intent 없는 경우) → `cooperative.mjs:127,153,266`, `assignment.mjs:103,168`
- 문서 kind를 직접 `['spec','plan']`으로 열거하는 곳:
  - `schema.mjs:62` (state.documents)
  - `cooperative-schema.mjs:19` (개정 사본)
  - `git-evidence.mjs:52` (승인 문서), `:206` (`readPlanDocumentStatus`의 `observeDocument`)
  - `target-preparation.mjs:37` (intent 기록; `cooperative-schema.mjs:108`이 이 함수로 검증)
  - `role-dispatch-store.mjs:44,51` (저장된 dispatch lease의 `gate`)
- `evaluate.mjs:231` `approvedOmission`: Planned intent의 문서가 `plan` 하나일 때만 첫 plan stage에 spec 선행 조건을 면제한다.
- `target-preparation.mjs:52-53`: Planned intent에 spec이 있으면 hold한다. Architectural만 spec과 plan을 요구한다.
- `cooperative.mjs:114-122`(단일 문서 승인)과 `:124-141`(문서 세트 승인)은 prepared target intent가 있으면 문서마다 Planner stage의 `planner-review` 기록과 destination 현재 바이트를 요구한다. `design`은 ledger stage가 아니므로 이대로면 target 준비를 거친 Planned workflow의 승인 기록이 hold된다(OD-1, Planner 발견).
- `assignment.mjs`, `acceptance.mjs`는 kind 값과 무관하게 동작한다(helper로 받은 세트와 문서별 kind 일치만 비교).
- cooperative 승인 기록의 모든 문서는 `approvalRef`가 그 기록의 `messageRef`와 같아야 한다(`cooperative.mjs:267`, `handoff-common.md:150`). 즉 문서 세트 하나를 승인 기록 하나가 덮는다.
- docs 커밋은 `documents[].commit`에서 가져오고, HEAD의 조상이기만 하면 된다(`git-evidence.mjs:89-93`, `merge-base --is-ancestor`; Orchestrator 확인).

## 3. 계약

### 3.1 depth별 문서 세트

| depth | 문서 세트(정확히 하나씩) | 비고 |
|---|---|---|
| `Planned` (저장된 `Bounded` 포함) | `design`, `plan` | `design` = 승인된 짧은 설계. 기본 경로 `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` |
| `Architectural` | `spec`, `plan` | 변경 없음 |

- `design`은 Planned에서만 유효하고, `spec`은 Architectural에서만 유효하다.
- runtime은 경로를 검사하지 않는다.

### 3.2 runtime 변경점

모두 그 줄 안에서 바꾼다. 줄을 더하거나 빼지 않는다(J0-15).

| 위치 | 바뀌기 전 | 바뀐 뒤 |
|---|---|---|
| `schema.mjs:62` | kind ∈ `['spec','plan']` | kind ∈ `['spec','plan','design']` |
| `schema.mjs:72` | Planned → `['plan']` | Planned → `['design','plan']` (정렬된 값). 그 밖은 `['plan','spec']` 그대로 |
| `schema.mjs:106` | Planner stage kind `['spec','plan']` | 변경 없음 (design은 ledger stage가 아님) |
| `target-preparation.mjs:37` | intent 문서 kind ∈ `['spec','plan']` | `design` 추가 |
| `target-preparation.mjs:52` | Planned에 spec이 있으면 hold `Planned depth has no spec stage` | 변경 없음 |
| `target-preparation.mjs:53` | Architectural만 spec+plan 요구 | `!PLANNING_DEPTHS.includes(depth)` 또는 `!hasExactPlanningKinds(request.documents, planningDocumentKinds(request.depth))`이면 hold `Approved depth requires its complete document set` (기존 reason). `./schema.mjs`에서 두 helper를 import한다(`schema.mjs`는 `platform-registry`·`operations`만 import하므로 순환 없음) |
| `evaluate.mjs:231` | `targetIntent.documents.length===1&&documents[0].kind==='plan'` | `hasExactPlanningKinds(targetIntent.documents, planningDocumentKinds('Planned'))` (두 helper는 이미 import됨) |
| `cooperative-schema.mjs:19` | 개정 사본 kind ∈ `['spec','plan']` | `design` 추가 |
| `git-evidence.mjs:52` | 승인 문서 kind ∈ `['spec','plan']` | `design` 추가 |
| `git-evidence.mjs:206` | plan 문서 관찰 kind ∈ `['spec','plan']` | `design` 추가. 오류 문구는 그대로 |
| `role-dispatch-store.mjs:44` | lease gate 문서 kind ∈ `['plan','spec']` | `design` 추가 |
| `cooperative.mjs:121` | stage scope·`review`가 없으면 hold `Current reviewed destination bytes required for approval` | `stage?.scopeVersion!==state.scopeVersion\|\|…\|\|!review` 두 조건을 `data.kind!=='design'&&(…)`로 감쌈. 경로·destination 바이트·target·versions·actor 검사는 그대로(OD-1) |
| `cooperative.mjs:135` | `if(!review\|\|stage?.scopeVersion!==state.scopeVersion)` | `if(!entry\|\|(doc.kind!=='design'&&(!review\|\|stage?.scopeVersion!==state.scopeVersion)))`. 이어지는 destination 바이트 검사(:137-138)는 그대로(OD-1) |
| `role-dispatch-store.mjs:51` | `kinds.has('plan') && kinds.has('spec') === (depth==='Architectural')` | 위 조건 `&& (!kinds.has('design') \|\| depth==='Planned')`. 레거시 plan-only Planned gate는 계속 읽힌다(J0-13) |

helper를 거쳐 자동으로 반영되고 코드는 바뀌지 않는 곳:

- `gate.mjs:37`, `evaluate.mjs:71,91,93,117`
- `role-routing.mjs:173,181`
- `assignment.mjs`, `acceptance.mjs`, `operations.mjs`. `cooperative.mjs`는 OD-1의 두 줄 외에는 helper를 거친다

### 3.3 호환성 (J0-4, J0-13)

- **저장된 workflow는 엄격하게 처리한다.** plan-only Planned/Bounded 문서 세트로 저장된 workflow는 docs 커밋 게이트, 승인 기록, 배정에서 기존 reason으로 hold된다. prepared intent가 있는 workflow는 `expectedCooperativePlanningKinds`가 intent의 kind를 돌려주므로 cooperative 경로에서 plan-only 세트가 그대로 남는다. 이 경우도 runtime hook 게이트(`gate.mjs:37`, `evaluate.mjs:71,117`)는 depth 기준으로 hold한다. 복구 방법은 design+plan docs 커밋으로 새 workflow를 시작하는 것이다. 새 intent는 `target-preparation.mjs:53` 때문에 plan-only Planned로 만들 수 없다.
- **저장된 dispatch lease는 계속 읽힌다.** lease는 이미 실행된 dispatch의 기록이다. plan-only Planned gate를 거부하면 종료된 lease까지 읽을 수 없게 되므로 읽기 검증은 받아 준다. 새 dispatch는 `normalizePlanRef`(`planningDocumentKinds`)를 거치므로 design+plan이 필요하다.
- **예전 runtime이 `design` kind 상태를 읽으면** `document` 검증에 실패한다. 실패하면 멈추는 쪽으로 동작하며, 상태 스키마 버전은 올리지 않는다(J0-11).

### 3.4 계약 불변

- hold rule ID, reason 문구, 명령 입력 필드, `save-revision` 출력은 바뀌지 않는다.
- `planRef`의 키 구조(`{depth, approvalRef, documents}`)도 바뀌지 않는다. 허용 kind와 depth별 필수 세트만 바뀐다.

## 4. 규칙 문서 변경 (영문 원문, 줄 안에서만 교체)

`shared/skill/references/planning-common.md`:

- R1 :118 L5 Flow 셀: `Short design → plan → plan approval` → `Short design → plan → plan approval; commit the design with the plan`
- R2 :171 줄 끝 "Default spec path is `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`." 뒤에 덧붙임: ` Planned short designs use the same default path.`
- R3 :174 단락 끝에 덧붙임: ` A Planned short design is not a spec: once approved, it is a planning document of kind `design`, committed with its plans in one planning-document commit, and its execution-time revisions follow the spec revision rules with the design in place of the spec.`
- R4 :219 `Planned: plan approval` → `Planned: design approval, then plan approval covering the current design and every plan`
- R5 :233 L4 행(U4): `Approve short design; record omission conditions.` → `Approve short design; no plan; record plan-omission conditions.`
- R6 :234 L5 행: `Approve design and all required plans; no spec.` → `Approve design and all required plans; no spec; commit the design with the plans.`
- R7 :282 `` `Planned` for Planned (plan-only) work `` → `` `Planned` for Planned (design and plan) work ``
- R8 :284 `(Architectural spec and plans; Planned plans)` → `(Architectural spec and plans; Planned design and plans)`
- 변경 없음:
  - :223 Order 줄: `Planned: plan approval` 부분 문자열을 Python 계약 테스트가 고정한다(`tests/test_harness_contract.py:591`). 커밋 내용은 R3·R6이 정한다.
  - :245, :247: R3이 design을 spec 규칙에 대응시킨다.
  - :169: U4 명확화는 R5 한 곳으로 충분하다(J0-10).

`shared/skill/references/handoff-common.md`:

- H1 :148 `(Architectural spec/plan; Planned plan)` → `(Architectural spec/plan; Planned design/plan)`
- H2 :150 `(spec/plan for Architectural, plan for Planned)` → `(spec/plan for Architectural, design/plan for Planned)`
- H3 :164 `Planned plan-only set` → `Planned design+plan set`

`shared/skill/references/handoff-prep-common.md`:

- P1 :20 `Planned plan approval` → `Planned design approval and plan approval`

`{claude,codex,gemini,grok}/skill/references/handoff-prep.md`:

- P2 :60 `Planned work commits its approved plans in one planning-document commit.` → `Planned work commits its approved short design and plans in one planning-document commit.`
- 이 문장은 각 플랫폼 파일에 직접 쓰여 있다. `lib/policy/render.mjs`가 렌더링하는 관리 구역 밖이다. 네 파일의 문장이 같아야 한다.

`shared/skill/references/coordination-common.md`:

- C1 :101 `` Use `{depth, approvalRef, documents}` for `Planned` (including the `Bounded` alias) or `Architectural`, `` 뒤에 삽입: `` with `documents` holding `design` and `plan` for `Planned` and `spec` and `plan` for `Architectural`, ``. 문장 뒷부분("and `{depth, omissionReason}` for …")은 그대로 둔다.

## 5. 공개 문서 변경 (문구만, 구조 변경 없음)

| 파일:줄 | 변경 |
|---|---|
| `README.md:55` | Flow `Short design → plan → plan approval` → `Short design → plan → plan approval; commit the design with the plan` |
| `README-ko.md:54` | `짧은 설계 → plan → plan 승인` → `짧은 설계 → plan → plan 승인, 설계를 plan과 함께 커밋` |
| `docs/harness-operation.md:279` | `Short design → plan → approve the plan` → `Short design → plan → approve the plan; commit the design with the plan` |
| `docs/harness-operation.md:282` | 줄 끝에 덧붙임: ` A `Planned` docs commit holds the approved design and plan; a workflow stored with a plan-only `Planned` document set may hold after upgrade (bridge `planRef` and new planning stages require the design and plan), so start a new workflow.` |
| `docs/harness-operation.md:423` | "…committed approved content hash `approvedSha256`." 뒤에 삽입: `` `Planned` documents carry `design` and `plan`; `Architectural` documents carry `spec` and `plan`. `` |
| `docs/harness-operation-ko.md:279` | README-ko와 같은 문구 |
| `docs/harness-operation-ko.md:282` | 줄 끝에 덧붙임: `` `Planned` 문서 커밋에는 승인된 설계와 plan이 함께 들어갑니다. plan만 있는 `Planned` 문서 세트로 저장된 워크플로는 업그레이드 후 hold될 수 있으므로(bridge `planRef`와 새 planning 단계는 설계와 plan을 요구) 새 워크플로를 시작합니다. `` |
| `docs/harness-operation-ko.md:423` | "…`approvedSha256`을 적습니다." 뒤에 삽입: `` `Planned` 문서는 `design`과 `plan`, `Architectural` 문서는 `spec`과 `plan`입니다. `` |
| README의 L4 Scoped 행(`README.md:54`, `README-ko.md:53`, 두 harness-operation의 :278) | 변경 없음 (U4) |
| `docs/harness-operation*.md:285` ("문서 커밋" 일반 서술) | 변경 없음 (kind를 말하지 않음) |

SVG 판정 (`docs/images/*.svg` 7개 전체, 한국어판 없음):

| 파일 | 판정 | 이유 |
|---|---|---|
| `difficulty-levels.svg` | 변경 없음 | L5 카드의 단계(:128-152, `<desc>` :3)는 Draft short design → Approve design → Draft plan → Approve plan → … → "Accept, commit task"이다. 어느 난이도 카드에도 planning-document 커밋 단계나 문서 kind가 없어(L6도 같음), 새 규칙에서도 틀린 내용이 아니다 |
| `workflow-gates.svg` | 변경 없음 | Planned 흐름이나 문서 kind가 없다(작업별 "Accept + focused commit"만 있음) |
| `bridge-dispatch.svg`, `install-layout.svg`, `mode-mixed.svg`, `mode-standalone.svg`, `tool-access.svg` | 변경 없음 | Planned·L5·문서 kind·docs 커밋 표기 없음(검색 0건) |

SVG를 바꾸지 않으므로 `qlmanage` 렌더 확인은 필요 없다. 두 SVG의 텍스트를 고정하는 것은 `tests/node/fixtures/rule-pins.json`뿐이며, 바뀌지 않으므로 영향이 없다.

## 6. 실행 순서

이 순서는 처음 결정한 U5를 대체한다(사용자 결정 2026-12-03).

1. **T0 workflow**
   - T0 spec 승인 → 새 Planner가 T0 plan 작성 → plan 승인 → T0 spec+plan docs-only 커밋(2파일).
   - **지금 설치된 runtime**으로 cooperative CLI 새 workflow를 시작한다(`init` `planningDepth: 'Architectural'`) → 승인 `record` → 작업별 `prepare`, 배정, 수용, 커밋.
   - T0 Implementer의 bridge `planRef`는 `{depth:'Architectural', documents:[spec, plan]}`이다. 설치된 runtime도 이 세트를 이미 받는다.
2. **로컬 재설치**: 브랜치에서 재설치한다. 따로 승인받는다.
3. **T1–T4 workflow**
   - 재설치한 runtime으로 새 cooperative workflow를 시작한다(`init` `planningDepth: 'Planned'`).
   - 승인 기록의 `documents`는 다음 두 개이고, `commit`은 둘 다 `20465beb`, `approvalRef`는 두 문서를 함께 덮는 승인 메시지 하나다(2026-12-03 plan 승인, 설계 v2 `1fc90510…`와 plan `d04a3374…`를 함께 명시).
     - `{kind:'design', gitPath:'docs/superpowers/specs/2026-12-03-pr97-followup-fixes-design.md', …}`
     - `{kind:'plan', gitPath:'docs/superpowers/plans/2026-12-03-pr97-followup-fixes.md', …}`
   - T1–T4 Implementer의 `planRef`는 `{depth:'Planned', documents:[design, plan]}`이다.
4. **보존 조건**
   - T0의 커밋은 T1–T4 문서 두 개를 건드리지 않는다(docs 커밋 조상 검사와 줄기 인정 유지).
   - T0이 T1–T4도 고치는 파일(`git-evidence.mjs`, `planning-common.md`)은 줄 안에서만 바꾼다. 줄 수가 그대로여야 T1–T4 문서의 줄 참조(예: `git-evidence.mjs:119-138,304-309,349-350`, `planning-common.md:284`)가 유효하다.

## 7. 수용 기준

- AC1: `planningDocumentKinds('Planned')`과 `('Bounded')`는 `['design','plan']`, `('Architectural')`과 `(undefined)`는 `['plan','spec']`이다.
- AC2: `design` 문서가 든 workflow state, 개정 사본, 승인 문서, intent 기록이 검증을 통과한다. 다른 kind 값은 계속 거부된다.
- AC3: Planned에서 design+plan 세트는 docs 커밋 게이트(`gate.mjs:37`, `evaluate.mjs:71,117`)를 통과한다. plan-only 세트는 기존 reason(`Complete exact approved planning-document set required`, `approved complete planning-document set required`, `exact approved documents required`)으로 hold된다.
- AC4: cooperative Planned workflow(intent 없음)에서 design+plan 승인 기록과 배정이 허용된다. plan-only 세트는 기존 reason으로 hold된다. 저장된 `Bounded` state는 `['design','plan']`을 기대한다.
- AC5: target-preparation intent 판정은 다음과 같다.

  | intent | 결과 |
  |---|---|
  | Planned {design, plan} | allow |
  | Planned {plan} | hold `Approved depth requires its complete document set` |
  | Planned에 spec 포함 | hold `Planned depth has no spec stage` |
  | Architectural에 design 포함 | hold `Approved depth requires its complete document set` |
  | Architectural {spec, plan} | allow (변경 없음) |

- AC6: Planned intent {design, plan}의 첫 plan stage는 spec 선행 조건 없이 진행한다(`approvedOmission`). Planned에서 Architect spec stage는 계속 `Planned depth has no spec stage`로 hold된다.
- AC7: bridge `planRef` 판정은 다음과 같다.
  - `Planned` {design, plan}: 허용되고, lease gate에 두 문서가 저장된다.
  - `Bounded` 별칭 {design, plan}: gate depth가 `Planned`이다.
  - 다음은 모두 거부된다(기존 invalid 경로): `Planned` plan-only, `Planned`에 spec 포함, `Architectural`에 design 포함.
- AC8: 저장된 lease 판정은 다음과 같다.
  - 레거시 `Planned` plan-only gate: 계속 검증을 통과한다.
  - `Planned` {design, plan}: 통과한다.
  - 거부: `Planned`에 spec 포함, `Architectural`에 design 포함.
- AC9: `readPlanDocumentStatus`는 `design` 문서를 plan과 같은 규칙으로 관찰한다(committed, not_committed, pending).
- AC10: 새 hold rule ID, reason 문구, 입력 필드가 없다.
- AC11: §4의 규칙 문장이 반영되고, 네 플랫폼 `handoff-prep.md` 문장이 같으며, 바뀐 pin이 갱신되어 `rule-pins` 테스트가 통과한다. `planning-common.md`와 `git-evidence.mjs`는 줄 수가 변하지 않는다.
- AC12: §5의 공개 문서 문구가 반영되고 영문과 한국어가 같은 내용이다. SVG는 바뀌지 않는다.
- AC14 (OD-1): prepared target intent가 있는 Planned workflow에서 `design` 문서 승인 기록(단일 문서 `:121`, 세트 `:135`)은 `planner-review` 없이, destination 현재 바이트가 승인 해시와 같으면 허용된다. 바이트가 다르면 기존 reason으로 hold된다. `plan`·`spec` 문서는 계속 review를 요구한다.
- AC13: 생성물(`shared/skill/runtime`, golden, manifest, `instruction-contracts.json`, `baselineHash`)이 일관되고 `update-manifest.mjs --check`가 통과한다. 관련 Node 테스트와 Python 계약 테스트에 새 실패가 없다.

## 8. 테스트 계획

- `tests/node/runtime-evaluate.test.mjs`
  - :232-234: Planned/Bounded → `['design','plan']`.
  - :141 kind 반복을 새 세트에 맞춘다.
  - 추가: Planned design+plan docs 커밋 허용, plan-only hold(AC3), Planned intent {design, plan}의 첫 plan stage 허용, plan-only intent hold(AC6).
  - :217, :252: reason이 유지되는지 확인한다.
- `tests/node/runtime-cooperative.test.mjs`
  - :192-206: 테스트 이름과 단언을 design+plan 기대로 바꾼다. :197 `['plan']` → `['design','plan']`.
  - 추가: Planned 승인 기록 design+plan 허용, plan-only hold(AC4), `design` 개정 사본 검증(AC2).
- `tests/node/runtime-cooperative.test.mjs`(추가, AC14): target 준비를 거친 Planned workflow에서 design 단일 승인과 design+plan 세트 승인이 review 없이 허용되고, design 바이트 불일치는 hold되며, plan은 review 없으면 hold된다.
- `tests/node/runtime-assignment.test.mjs`
  - :388: Planned intent 문서를 `['design','plan']`으로.
  - :426, :441의 Planned+spec hold는 유지한다.
  - 추가: Planned plan-only hold.
- `tests/node/runtime-target-preparation.test.mjs`: :289 부근의 Planned 반복을 AC5 표대로 바꾼다.
- `tests/node/role-routing-dispatch.test.mjs`
  - :34 기본 `planRef`에 design 문서를 추가한다.
  - :64(Planned with spec)는 거부 유지.
  - 추가: Planned plan-only 거부, Architectural+design 거부.
  - :189-200의 Bounded 사례와 :124, :574의 gate 단언을 design 포함으로 바꾼다(AC7).
- `tests/node/role-dispatch-store.test.mjs`
  - :78 거부 유지.
  - 추가: Planned {design, plan} 통과, 레거시 Planned plan-only 통과, Architectural+design 거부(AC8).
- `tests/node/runtime-git-evidence.test.mjs`: `readPlanDocumentStatus`에 `kind:'design'` 문서 관찰, 승인 문서 검증에 `design`(AC9, AC2).
- `tests/node/runtime-workflow.integration.test.mjs:54`: Planned `init` fixture가 문서 세트를 쓰면 design+plan으로 바꾼다(Planner 확인, OC-D).
- `tests/node/runtime-versions.test.mjs`: `baselineHash`를 새 값으로 바꾼다. runtime 라벨 `cooperative-9`는 유지한다.
- `tests/node/fixtures/rule-pins.json`: 아래 pin의 텍스트를 바꾼다. 다른 바뀐 문장(R1, R2, R3, R5, C1)이 pin되어 있으면 함께 바꾼다(OC-A).

  | 줄 | pin | 관련 변경 |
  |---|---|---|
  | :436 | RP-033 | P2 |
  | :3473 | RP-247 | R4 |
  | :9712 | | H3 |
  | :9727 | | H1 |
  | :9742 | | H2 |
  | :9757 | | P1 |
  | :13439 | | R7 |
  | :13454 | | R8 |
  | :13559 | | R6 |

- `tests/node/fixtures/instruction-contracts.json`: 바뀐 runtime 파일의 lib/shared 해시.
- Python: `tests/test_harness_contract.py`(:591 Order 부분 문자열, 영향 없음), `tests/test_arc_policy.py`(:368 `| L5 Planned |`, 영향 없음). 실행 명령은 Planner가 확정한다(OC-B).

## 9. 파일·계약 변경 표

**runtime**

| 파일·계약 | 변경 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/schema.mjs` | 변경 | :62, :72. :106은 변경 없음(design은 ledger stage가 아님) |
| `lib/runtime/target-preparation.mjs` | 변경 | :37, :53. :52·:75는 변경 없음(Planned 설계는 target 준비 전에 승인됨) |
| `lib/runtime/evaluate.mjs` | 변경 | :231. 나머지는 helper를 거침 |
| `lib/runtime/cooperative-schema.mjs` | 변경 | :19. :108은 `validateTargetPreparationRecord`를 거침 |
| `lib/runtime/git-evidence.mjs` | 변경 | :52, :206 (줄 안에서만) |
| `lib/runtime/role-dispatch-store.mjs` | 변경 | :44, :51 (J0-13) |
| `lib/runtime/role-routing.mjs` | 변경 없음 | :181이 helper로 자동 반영, :173 Bounded 별칭 그대로 |
| `lib/runtime/cooperative.mjs` | 변경 | :121, :135 (줄 안에서만, OD-1) |
| `lib/runtime/gate.mjs`, `assignment.mjs`, `acceptance.mjs`, `operations.mjs`, `handoff-record.mjs` | 변경 없음 | helper를 거치거나 kind와 무관하게 동작 |
| `lib/runtime/`의 나머지(watch·TUI 포함) | 변경 없음 | 문서 kind를 참조하지 않음(검색 0건) |
| `shared/skill/runtime/`의 사본 | 변경(재생성) | 직접 편집 금지 |
| 명령 입력, rule ID, reason, `save-revision` 출력 | 변경 없음 | AC10 |
| bridge `planRef` 필수 세트, 저장 상태·lease의 허용 kind | 변경 | §3 |

**규칙 문서**

| 파일·계약 | 변경 | 내용 / 이유 |
|---|---|---|
| `shared/skill/references/planning-common.md` | 변경 | R1–R8 |
| `shared/skill/references/handoff-common.md` | 변경 | H1–H3 |
| `shared/skill/references/handoff-prep-common.md` | 변경 | P1 |
| `shared/skill/references/coordination-common.md` | 변경 | C1. :79는 변경 없음(Scoped = plan 생략, 이미 명확) |
| `shared/skill/references/commit-common.md` | 변경 없음 | "spec/plan revisions"는 일반 표현이고, R3이 design을 spec 규칙에 대응시킴 |
| `shared/skill/references/verification-common.md` 등 나머지 공통 문서 | 변경 없음 | Planned 문서 세트를 다루지 않음 |
| `{claude,codex,gemini,grok}/skill/references/handoff-prep.md` | 변경 | P2 |
| 플랫폼 `planning.md`, `SKILL.md`, 역할 프로필 | 변경 없음 | "Scoped and Planned work have no spec stage", "Planned plan drafting requires the approved design" 등은 새 규칙에서도 맞음 |
| `lib/policy/role-policy.json`과 관리 구역 | 변경 없음 | plan-only·Planned 커밋 문구 없음(검색 0건) |

**공개 문서**

| 파일·계약 | 변경 | 내용 / 이유 |
|---|---|---|
| `README.md` | 변경 | :55 |
| `README-ko.md` | 변경 | :54 |
| `docs/harness-operation.md` | 변경 | :279, :282, :423 |
| `docs/harness-operation-ko.md` | 변경 | :279, :282, :423 |
| `docs/images/*.svg` (7개) | 변경 없음 | §5 |
| 기존 spec·plan(T1–T4 문서 포함) | 변경 없음 | 승인된 기록 |

**테스트와 생성물**

| 파일·계약 | 변경 | 내용 / 이유 |
|---|---|---|
| `tests/node/runtime-evaluate.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-assignment.test.mjs`, `runtime-target-preparation.test.mjs`, `role-routing-dispatch.test.mjs`, `role-dispatch-store.test.mjs`, `runtime-git-evidence.test.mjs`, `runtime-versions.test.mjs` | 변경 | §8 |
| `tests/node/runtime-workflow.integration.test.mjs` | Planned fixture가 문서 세트를 쓰면 변경, 아니면 변경 없음 | Planner 확정(OC-D) |
| `tests/node/fixtures/rule-pins.json`, `instruction-contracts.json` | 변경 | §8 |
| `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` | 변경(재생성) | |
| `tests/test_harness_contract.py`, `tests/test_arc_policy.py` | 변경 없음 | 고정 부분 문자열 유지 |

## 10. 동반 갱신과 확인

동반 갱신 명령(lib/ 또는 공유 reference를 바꾼 작업마다):

```text
node scripts/update-runtime-assets.mjs
node tests/node/fixtures/installed-layout.mjs --write
node scripts/update-manifest.mjs
node scripts/update-manifest.mjs --check
```

확인:

```text
node --test tests/node/runtime-evaluate.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/runtime-gate.test.mjs tests/node/runtime-acceptance.test.mjs
ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs
node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/manifest.test.mjs
node scripts/update-manifest.mjs --check
```

- Python 계약 테스트(`tests/test_harness_contract.py`, `tests/test_arc_policy.py`)도 실행한다. 명령은 Planner가 확정한다.
- 전체 회귀는 하지 않는다(사용자 결정). 기존 실패 기준선은 "새 실패 없음"으로 판단한다.

## 11. 결정 기록

| ID | 결정 | 선택 | 기각한 대안과 이유 | 결과·영향 |
|---|---|---|---|---|
| U3 | Planned 설계 문서 커밋 | 설계를 plan과 같은 docs 커밋에 넣음(필수) | 설계를 커밋하지 않음(현행): 실제 docs 커밋(20465beb)과 어긋나고 승인 근거가 Git에 남지 않음 | runtime 세트와 규칙 변경 |
| U4 | Scoped | 동작 유지, L4 행 문구만 명확화 | Scoped에도 plan 요구: 사용자가 원하지 않음 | R5 |
| U7 | 실행 순서 (U5 대체) | 모든 작업을 cooperative CLI로: T0은 Architectural workflow(설치된 runtime) → 재설치 → T1–T4는 Planned workflow(20465beb). 모두 현재 브랜치 | T0을 CLI 밖에서 실행(이전 U5): 사용자가 바꿈 | §6 |
| U8 | 공개 문서·SVG | 필요하면 최소 범위로 함께 수정(사용자 지시) | 범위 밖으로 둠: 사용자가 포함을 지시 | §5 |
| J0-1 | `design` kind | 새 kind `design` | `spec` 재사용: "Planned에 spec 없음" 검사 4곳(`evaluate.mjs:91,229`, `target-preparation.mjs:52`, 규칙 :174)의 의미가 뒤섞임 | 허용 kind 열거 7곳 수정 |
| J0-4 | 저장된 plan-only Planned workflow | 엄격(기존 reason으로 hold, 새 workflow로 복구) | plan-only 허용 경로 유지: "필수"가 약해지고, 12-01 이후 'Planned' 상태를 구별할 표식이 없음 | 업그레이드 문구(§5 :282) |
| J0-9 | 문서 세트 | T0은 새 spec+plan, T1–T4는 20465beb 재사용 | T0–T4를 한 spec·plan으로 묶음: 바뀌지 않은 T1–T4를 다시 승인받아야 함 | 이력 재작성 없음. OC1 확인됨 |
| OD-1 | target 준비 경로의 design 승인 | design은 Planner review 면제, destination 현재 바이트 검사 유지(사용자 결정 2026-12-03) | hold로 둠: target 준비를 쓰는 Planned 흐름이 회귀함 | `cooperative.mjs:121,135`, AC14 |
| J0-13 | 저장된 lease | 레거시 plan-only Planned gate 읽기 허용 | 엄격 검증: 종료된 lease까지 읽을 수 없게 됨. 새 dispatch는 `planRef`에서 이미 막힘 | `role-dispatch-store.mjs:51` |
| J0-14 | Planned 승인 범위 | Planned plan 승인이 현재 설계와 모든 plan을 덮고, 승인 기록 하나로 기록 | 설계·plan 승인 기록 분리: cooperative는 세트당 승인 기록 하나를 요구(`cooperative.mjs:267`) | R4. 승인 단위는 그대로(설계 승인 → plan 승인) |
| J0-15 | 편집 방식 | `planning-common.md`·`git-evidence.mjs`는 줄 안에서만 바꿈 | 줄 추가: T1–T4 문서의 줄 참조가 어긋남 | AC11 |
| J0-16 | 공개 문서와 SVG | 문구만 최소 수정, SVG는 변경 없음 | SVG L5 카드에 커밋 단계 추가: 어느 카드에도 docs 커밋 단계가 없어 틀린 내용이 아님. 레이아웃 변경 비용 | §5 |

나머지 작성자 판단(J0-2, J0-3, J0-5~J0-8, J0-10~J0-12, J0-17, J0-18)은 본문의 해당 절에 근거와 함께 적었다. Builder check는 하지 않는다(Orchestrator 판단: 변경 지점이 줄 단위로 특정되고 새 구성요소가 없음).

## 12. 위험

- 바뀌는 pin이 많고 네 플랫폼 문서가 함께 바뀐다. pin 누락은 `rule-pins` 테스트가 잡는다.
- 업그레이드 뒤 진행 중이던 plan-only Planned workflow는 hold된다(J0-4). 알려진 사용 사례는 이번 작업 하나뿐이고 §6이 대체한다.
- 예전 runtime으로 다운그레이드하면 `design` 상태를 읽지 못하고 멈춘다.
- 전체 회귀를 하지 않으므로 관련 테스트 목록 밖의 사용처는 검색 근거(§2)에 기댄다.

## 13. 열린 확인

- OC-A: R1, R2, R3, R5, C1 문장의 pin 여부. Planner가 `rule-pins.json`을 검색해 해당 pin을 작업 범위에 넣는다.
- OC-B: Python 계약 테스트 실행 명령. Planner가 확정한다.
- OC-D: `runtime-workflow.integration.test.mjs:54` Planned fixture의 문서 세트. Planner가 확인한다.
- OC-E: `instruction-contracts.json`에서 영향받는 정확한 항목. Planner가 확정한다.
- OC9 (해결, Orchestrator): 2026-12-03 plan 승인 요청이 설계 v2(`1fc90510…`)와 plan(`d04a3374…`)을 함께 명시했고 사용자가 승인했다. T1–T4 승인 기록은 그 승인 하나로 두 문서를 덮는다.
- OC-F (해결, Orchestrator): 이 세션의 cooperative CLI와 bridge 호출은 설치된 runtime(`~/.claude/skills/arc/runtime/cli.mjs`)을 쓴다. T0 편집은 재설치 전까지 T0 workflow에 영향을 주지 않는다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-03 (spec 승인) | 최초 승인 | 전체 | 최초 spec |
| v2 | 2026-12-03 (plan 승인과 함께) | 사용자 결정 반영 | T1 | OD-1: target 준비 경로의 design은 Planner review 면제 |
| v3 | 2026-12-03 (R1·R3·R4·R5 사용자 승인) | 방법 정정·설명 정정 | T1, T3(후속) | R1 세트 가드 `!entry`, R3 `:134`→`:135`, R4 `:136-137`→`:137-138`, R5 §5 `:282` 문구 "hold될 수 있음" |
