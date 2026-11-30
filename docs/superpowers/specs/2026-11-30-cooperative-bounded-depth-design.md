# cooperative Bounded 깊이 선언 설계

- 날짜: 2026-11-30
- 상태: 초안(spec+plan 통합 승인 전)
- 소스: `/Users/yunho/Desktop/project/arc`, `master`, HEAD `133c2165b96e2a3ed618452f4b82ba80184052b2`
- 작업 위치: 같은 checkout의 새 브랜치 `fix/cooperative-bounded-depth`
- 경로·깊이: Architectural(A2: init 입력 schema와 저장 상태 형식 변경), spec 1 + plan 1, 통합 승인
- 짝 plan: `docs/superpowers/plans/2026-11-30-cooperative-bounded-depth.md`(Planner 작성 예정)

## 1. 배경과 목적

cooperative CLI로 Bounded 작업(Planned, spec 없이 plan만)을 진행하면, 승인과 task 계약을 기록한 뒤에도 `prepare assign-agent`가 `cooperative.documents`에서 멈춘다. 원인은 두 가지다.

- `expectedCooperativePlanningKinds`는 준비된 target intent가 없으면 인자 없이 `planningDocumentKinds()`를 부른다. 그래서 항상 `['plan','spec']`을 기대한다(`lib/runtime/schema.mjs:81-84`).
- init 입력은 `mode`, `actor`, `selection`만 받는다. 그래서 깊이를 선언할 방법이 없다(`lib/runtime/cooperative-schema.mjs:25,30`, `lib/runtime/bootstrap.mjs:33`).

현재 Bounded가 통과하는 길은 target-preparation intent에 `depth:'Bounded'`를 넣고 transition까지 기록하는 경로뿐이다(`lib/runtime/target-preparation.mjs:52-53`, `tests/node/runtime-assignment.test.mjs:16-27`). 저장소 안 cooperative 경로 안내(`shared/skill/references/planning-common.md:262-268`)에는 이 경로가 없다.

이 작업의 목적은 init에서 깊이를 선언하게 해서 이 멈춤만 없애는 것이다.

## 2. 목표 · 비목표 · 반목표

목표

- G1. init에서 `planningDepth:'Bounded'`를 선언한 workflow는 plan만 있어도 승인과 task 계약 기록 뒤 assign-agent 문서 검사를 통과한다(C1).
- G2. 깊이를 선언하지 않은 기존 상태 파일과 요청은 지금과 똑같이 동작하고, 기본값은 plan+spec이다(C2).
- G3. claude, codex, gemini, grok을 똑같이 다룬다. 플랫폼별 분기는 두지 않는다(C3).
- G4. task 계약을 기록할 때 버전 값이 1 이상의 정수인지 미리 검사한다(D2).
- G5. plan 모드 workflow가 init에서 깊이를 명시하도록 사용 안내를 추가한다(J7(나)).

비목표

- 버전 제한 자체를 바꾸지 않는다(`lib/runtime/assignment.mjs:7,17` 그대로, D2).
- 기록 역할 요구를 바꾸지 않는다(`lib/runtime/verification.mjs:72` 그대로, D3).
- provider 경로(`lib/runtime/evaluate.mjs`, `lib/runtime/gate.mjs`)를 바꾸지 않는다.
- 런타임 버전 라벨을 올리지 않고, 릴리스나 패키지 버전도 바꾸지 않는다.

반목표(기술적으로 동작해도 실패로 보는 경우)

- 깊이를 선언하지 않은 workflow가 plan만으로 통과하는 경우(spec 요구가 약해짐)
- 승인 기록이 자기 문서 묶음의 깊이를 스스로 정하는 경우
- target intent의 깊이와 선언한 깊이가 다른데 조용히 한쪽을 따르는 경우

## 3. 현재 동작 (근거)

| 항목 | 위치 | 동작 |
|---|---|---|
| 깊이별 문서 종류 | `schema.mjs:70-72` | `'Bounded'`이면 `['plan']`, 그 밖에는 `['plan','spec']` |
| cooperative 기대값 | `schema.mjs:81-84` | intent가 있으면 intent 문서 종류, 없으면 `['plan','spec']` |
| 기대값 사용처 | `assignment.mjs:26-27`, `cooperative.mjs:101`(intent 있을 때만), `cooperative.mjs:207` | 배정, 문서 묶음 승인, 범위 변경 해소 |
| init 입력 | `cooperative-schema.mjs:25,29-31` | `mode`/`actor`/`selection` 외 항목은 `unexpected input field` |
| init 저장 | `bootstrap.mjs:33` | 깊이 필드 없음 |
| 상태 검증 | `cooperative-schema.mjs:47-75` | 모르는 키는 거부하지 않음 |
| intent 깊이 | `target-preparation.mjs:52-53` | Bounded에 spec이 있으면 hold, Architectural에 spec·plan이 없으면 hold |
| task 계약 기록 | `verification.mjs:49-53` | 버전은 승인 기록과 같은지만 비교(`:20-22`), 1 이상인지는 보지 않음 |
| 배정 버전 제한 | `assignment.mjs:7,17` | `approvalVersion`/`documentVersion`이 1 이상 정수가 아니면 `cooperative.assignment` |
| 버전 변경 시 | `evaluate.mjs:140`, `cooperative.mjs:132`, `docs/harness-operation.md:94` | runtime/policy 해시가 바뀌면 `cooperative.versions`로 멈춤 |

## 4. 설계

### 4.1 init 입력 계약

- `validateCooperativeCommand`의 init 허용 키에 `planningDepth`를 추가한다. 허용 키는 `['mode','actor','selection','planningDepth']`가 된다(`cooperative-schema.mjs:25`).
- init 검사(`:29-31`)에 다음을 추가한다: `input.planningDepth`가 `undefined`이거나 `'Architectural'`/`'Bounded'` 중 하나여야 한다. 아니면 `fail('planning depth')`, 즉 `Cooperative schema: planning depth` 예외로 거부한다.
- `mode`가 `plan`이 아니면 init은 기존대로 `cooperative.unsupported`로 멈추므로(`bootstrap.mjs:27`) 따로 조합 검사를 두지 않는다(J8).
- `lib/management/workflow.mjs`는 input을 그대로 넘기므로 바꾸지 않는다.

### 4.2 저장 상태 계약

- `initializeCooperativeWorkflow`(`bootstrap.mjs:33`)는 `input.planningDepth`가 있을 때만 상태에 `planningDepth`를 넣는다. 값이 없으면 필드를 만들지 않으므로 기존과 바이트가 같다(J2).
- `validateCooperativeState`에 다음을 추가한다: `state.planningDepth`가 `undefined`이거나 두 값 중 하나여야 하고, 아니면 `fail('planning depth')`. 넣는 위치는 기존 형식 검사들 사이(`cooperative-schema.mjs:56` 부근)로, 정확한 줄은 Implementer가 정한다.
- 필드 이름은 provider 상태의 `planningDepth`(`schema.mjs:46`)와 같다(J1).

### 4.3 기대 문서 계산

- `schema.mjs:83`의 intent가 없을 때의 기본값을 `planningDocumentKinds(state.planningDepth)`로 바꾼다.
- 결과는 다음과 같다.
  - 선언 없음 → `['plan','spec']`
  - `Architectural` → `['plan','spec']`
  - `Bounded` → `['plan']`
- 이 한 줄로 `assignment.mjs:26-27`과 `cooperative.mjs:207`이 함께 맞춰진다. `cooperative.mjs:101`은 intent가 있을 때만 실행되므로 동작이 같다.
- intent가 있으면 지금처럼 intent의 문서 종류가 우선한다(J3).

### 4.4 intent와 선언 깊이가 다를 때

- `evaluateTargetPreparation`의 intent 분기(`target-preparation.mjs:48-55`)에서, 기존 depth 검사(`:52-53`) 바로 뒤에 다음을 추가한다: `state.planningDepth !== undefined`이고 `request.depth !== state.planningDepth`이면 `hold('Declared planning depth differs from target preparation depth')`. rule ID는 기존과 같은 `cooperative.target-preparation`이다.
- 깊이를 선언하지 않은 상태에는 이 검사를 적용하지 않는다(C2).
- 상태 검증(`validateCooperativeState`)에는 같은 검사를 넣지 않는다. 깊이가 다른 intent는 들어오는 단계에서 막히므로, 저장된 상태를 읽을 수 없게 만들 이유가 없다(J9).

### 4.5 버전 조기 검사(D2)

- task 계약 기록(`verification.mjs:49-53`, `acceptance-evidence`이고 `data.kind==='task'`)에서 기존 긴 조건(`:52`) 앞에 별도 검사를 둔다: `t.approvalVersion`과 `t.documentVersion`이 모두 `Number.isSafeInteger(v)&&v>0`이어야 한다. 아니면 rule `cooperative.task-contract`로 hold하고 reason은 `approvalVersion and documentVersion must be positive integers`이다.
- 대상은 `assignment.mjs:17`이 제한하는 이 두 값뿐이다. `scopeVersion`과 `targetVersion`은 0이 정상값일 수 있으므로 넣지 않는다.
- 승인 기록 단계에는 이 검사를 추가하지 않는다(J10).
- 이미 0으로 저장된 task는 지금처럼 배정 단계에서 멈춘다. 저장 상태는 이관하지 않는다.

### 4.6 hold 문구(J4)

- `assignment.mjs:27`의 reason을 `Exact committed spec and plan plus current bytes must match approval`에서 `Exact committed planning documents for the declared depth plus current bytes must match approval`로 바꾼다.
- rule ID `cooperative.documents`는 그대로다.
- tests에 이 문구를 고정한 곳이 없음을 확인했다(grep 0건).

### 4.7 사용 안내(J7(나))

`shared/skill/references/planning-common.md`의 `## Approved cooperative execution path within the repository` 단락(`:262-268`), `Record approved planning-document SHA-256 …` 문장 앞에 아래 영어 문장을 추가한다. 문장 다듬기는 Implementer 재량이되, 의미는 이 문장과 같아야 한다.

> At `init`, plan-mode workflows declare `planningDepth`: `Bounded` for Planned (plan-only) work and `Architectural` for Architectural work. Omission remains valid and keeps the spec-and-plan requirement.

- 영어로만 써야 한다. `tests/node/instruction-language.test.mjs:17`이 이 파일을 대상으로 삼는다.
- 플랫폼별 `*/skill/references/planning.md`는 이 파일의 anchor만 참조하므로 바꾸지 않는다.
- 설치본(`~/.claude/skills/arc/references/planning-common.md`)은 설치를 갱신할 때 반영된다.

### 4.8 상태 흐름 요약

```text
init {mode:'plan', planningDepth?}
  └─ state.planningDepth (선언 시에만)
prepare assign-agent
  └─ expected = intent ? intent.documents.kinds : planningDocumentKinds(state.planningDepth)
record target-preparation intent
  └─ state.planningDepth 선언 && intent.depth 다름 → hold cooperative.target-preparation
record acceptance-evidence(task)
  └─ approvalVersion/documentVersion ≤0 또는 정수 아님 → hold cooperative.task-contract
```

## 5. 파일·계약 변경 표

| 파일·계약 | 변경 여부 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/cooperative-schema.mjs` | 변경 | 4.1 init 허용 키·값 검사, 4.2 상태 검사 |
| `lib/runtime/bootstrap.mjs` | 변경 | 4.2 선언 시에만 저장. `:21` `cooperative-9`는 변경 없음(J6) |
| `lib/runtime/schema.mjs` | 변경 | 4.3 `:83` 기본값 계산. `:46,70-80`은 변경 없음 |
| `lib/runtime/target-preparation.mjs` | 변경 | 4.4 깊이 불일치 hold |
| `lib/runtime/verification.mjs` | 변경 | 4.5 버전 조기 검사. `:72`는 변경 없음(D3) |
| `lib/runtime/assignment.mjs` | 변경 | 4.6 `:27` reason 문구만. `:7,17` 제한은 변경 없음(D2) |
| `shared/skill/runtime/` 위 6개 사본 | 변경(재생성) | `scripts/update-runtime-assets.mjs`로 재생성. 직접 수정 금지 |
| `shared/skill/references/planning-common.md` | 변경 | 4.7 안내 한 문장 |
| `lib/runtime/cooperative.mjs` | 변경 없음 | `:101,207`은 `schema.mjs`를 통해 자동으로 맞춰짐 |
| `lib/runtime/evaluate.mjs` | 변경 없음 | provider 경로는 이미 `state.planningDepth`를 씀(`:71,91,93`). `:140,151`도 그대로 |
| `lib/runtime/gate.mjs` | 변경 없음 | provider 경로(`:37`) |
| `lib/runtime/operations.mjs`, `lib/runtime/platform-registry.mjs` | 변경 없음 | 역할·플랫폼 분기 없음(C3) |
| `lib/policy/role-policy.json` | 변경 없음 | 역할 권한 불변(D3) |
| `lib/management/workflow.mjs` | 변경 없음 | init input을 그대로 전달 |
| `claude/`·`codex/`·`gemini/`·`grok/` `skill/references/planning.md` | 변경 없음 | anchor 참조만 있음 |
| `docs/harness-operation.md` | 변경 없음 | init 입력 설명이 없고(grep 0건), `:84` Upgrade 절차와 `:94` `cooperative.versions` 설명도 그대로 맞음 |
| `README.md` | 변경 없음 | 업그레이드 경로 불변(`:79`) |
| Configure 설정 형식(`settings.toml`) | 변경 없음 | 설정 키 추가 없음 |
| `package.json` 버전·릴리스 | 변경 없음 | 범위 밖 |
| cooperative init 입력 계약 | 변경 | 선택 항목 `planningDepth` 추가 |
| cooperative 저장 상태 계약 | 변경 | 선택 필드 `planningDepth` 추가 |
| hold rule ID 목록 | 변경 없음 | 새 rule ID 없음. reason 문구만 추가·변경 |

## 6. 동반 갱신

| 대상 | 조치 | 근거 |
|---|---|---|
| `shared/skill/runtime/*.mjs` | `node scripts/update-runtime-assets.mjs` | `MANIFEST.sha256:154-188`과 `:266-301`이 같은 해시 |
| `MANIFEST.sha256` | `scripts/update-manifest.mjs`로 재생성. 수정 파일 6개×2와 `planning-common.md` 줄 | `:154,155,159,183,186,188` 등 |
| `tests/node/runtime-versions.test.mjs:11` | `baselineHash`를 새 `runtimeHash`로 재고정. `historicalRuntimeHash`(`:9`)와 `previousRuntimeHash`(`:10`)는 변경 없음 | 선례 `docs/superpowers/plans/2026-11-16-plan-revision-in-task-commit.md:251` |
| `cooperative-9` | 변경 없음(J6). `bootstrap.mjs:21`, `shared/skill/runtime/bootstrap.mjs:21`, `runtime-versions.test.mjs:15,34`, `composite-live.test.mjs:10,20` | 선례 `docs/superpowers/specs/2026-11-29-harness-doc-refactor-4-design.md:160` J13 |
| `tests/node/fixtures/instruction-contracts.json` | `:178,182` `schema.mjs` 해시 재고정. 다른 수정 파일과 `planning-common.md`는 이 fixture에 없음(grep 확인) | — |
| `tests/node/fixtures/installed-layout-golden.json` | `node tests/node/fixtures/installed-layout.mjs --write`로 재생성. 모든 조합의 `skills/arc/runtime/*`와 `skills/arc/references/planning-common.md` 해시 | `installed-layout.mjs:66-94`, golden `:25,44,49,74…` |
| `tests/node/plan.test.mjs:227-236` | `renderingBaseline` 8개 값 재고정(생성 skill 바이트가 바뀌는 경우) | `:243,247-248`. 선례 `docs/superpowers/plans/2026-11-30-verification-failure-accumulation.md:62` |
| `tests/node/fixtures/rule-pins.json`, `tests/test_harness_contract.py` | 변경 없음 | 해당 단락과 hold 문구를 고정한 곳이 없음(grep 0건) |

## 7. 설치 후 조치

- Configure를 다시 실행할 필요는 없다. 설정 형식이 그대로이기 때문이다. Status → Upgrade로 현재 구성을 다시 적용하면 된다. 재적용이 멈췄거나 중단됐거나 상태를 알 수 없을 때만 Configure → Apply를 쓴다(`docs/harness-operation.md:84`).
- runtimeHash가 바뀌므로, 업그레이드 전에 시작해 진행 중이던 cooperative workflow는 `cooperative.versions`로 멈춘다. 이런 workflow는 끝내거나 넘긴 뒤 업그레이드하거나, 새 증거와 승인으로 새로 init한다(`docs/harness-operation.md:94`).
- Bounded로 다시 init할 때 `planningDepth:'Bounded'`를 넣는다.
- host와 bridge가 서로 다른 runtime을 섞어 쓰지 않도록 설치된 모든 플랫폼을 함께 갱신한다.

## 8. 수용 기준

- AC1. `planningDepth:'Bounded'`로 init하고 plan 문서 하나를 승인·docs 커밋·task 계약 기록하면, `prepare assign-agent`가 `cooperative.assignment-prepared`로 allow한다(C1).
- AC2. `planningDepth`가 없는 init 요청은 지금과 같은 상태 바이트를 만든다(`planningDepth` 키 없음). plan만 있으면 `cooperative.documents`로 hold하고, plan+spec이면 allow한다(C2).
- AC3. `planningDepth`가 없는 기존 상태 파일은 `validateCooperativeState`를 통과하고 기대값이 `['plan','spec']`이다(C2).
- AC4. `planningDepth:'Architectural'`이면 plan만 있을 때 hold, plan+spec이면 allow한다.
- AC5. init `planningDepth`가 두 값 이외(`'bounded'`, `'Small'`, `1`, `null`, `''`)이면 `Cooperative schema: planning depth`로 거부한다. 같은 값이 저장 상태에 있으면 상태 검증이 실패한다.
- AC6. 상태에 깊이가 선언돼 있고 target-preparation intent의 `depth`가 다르면 `cooperative.target-preparation`으로 hold하고 intent가 저장되지 않는다. 깊이를 선언하지 않았으면 기존 동작과 같다.
- AC7. task 계약 기록에서 `approvalVersion` 또는 `documentVersion`이 `0`, 음수, 소수, 문자열이면 `cooperative.task-contract`로 hold하고 reason에 버전 사유가 담긴다. 1 이상 정수이면 기존 검사를 그대로 거친다.
- AC8. `verification.mjs:72` 역할 검사와 `assignment.mjs:7,17` 제한은 동작이 같다(기존 테스트 통과).
- AC9. 플랫폼 분기가 없다. 변경된 코드에 platform 식별자 조건이 없다(C3).
- AC10. `planning-common.md`에 4.7 문장이 영어로 들어가고 `instruction-language` 테스트를 통과한다.
- AC11. 6절의 동반 갱신을 마친 뒤 `runtime-versions`, `installed-layout-golden`, `plan`, `instruction-contracts` 관련 테스트와 MANIFEST 검증을 통과한다. `cooperative-9`는 그대로다.

## 9. 필요한 테스트 사례

| ID | 파일(예정) | 사례 | AC |
|---|---|---|---|
| T1 | `tests/node/runtime-assignment.test.mjs` | intent 없이 상태 `planningDepth:'Bounded'` + plan만 → allow | AC1 |
| T2 | 같은 파일 | intent 없음, 깊이 선언 없음, plan만 → `cooperative.documents` hold(기존 회귀) | AC2 |
| T3 | 같은 파일 | intent 없음, `Architectural`, plan만 → hold / plan+spec → allow | AC4 |
| T4 | `tests/node/runtime-cooperative.test.mjs` 또는 init을 다루는 기존 파일 | init 입력에 잘못된 `planningDepth` 값 → 예외. 생략 시 상태에 키 없음. `Bounded` 시 키 저장 | AC2, AC5 |
| T5 | `tests/node/runtime-schema.test.mjs` 또는 cooperative 상태 검증 테스트 | 저장 상태 `planningDepth` 잘못된 값 → 실패. 필드 없음 → 통과 | AC3, AC5 |
| T6 | `tests/node/runtime-target-preparation.test.mjs` | 상태 `Bounded` + intent `Architectural`(spec+plan) → hold. 상태 `Architectural` + intent `Bounded` → hold. 상태 선언 없음 → 기존 결과 | AC6 |
| T7 | `tests/node/runtime-verification.test.mjs` | task 계약 `approvalVersion:0` 또는 `documentVersion:0`(승인 기록도 0으로 맞춤) → `cooperative.task-contract` hold + 버전 reason. `1` → 기존 경로 | AC7 |
| T8 | 통합(`tests/node/runtime-workflow.integration.test.mjs` 또는 `runtime-git.integration.test.mjs`) | CLI 경로 init(`Bounded`) → 승인 → docs 커밋 → task 계약 → assign-agent allow | AC1 |

정확한 파일과 fixture 재사용 방법은 Planner와 Implementer가 정한다. 기존 fixture가 상태 객체를 직접 만드는 경우(`runtime-assignment.test.mjs:16-19`)에는 `state.planningDepth`를 설정해 T1–T3을 작성할 수 있다.

## 10. 결정 기록

| ID | 결정 | 고른 안 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D1 (사용자) | 깊이를 알리는 방법 | A: init에서 `planningDepth` 선언 | B: 승인 기록 `data`에 깊이 — 승인이 자기 문서 묶음을 스스로 정하게 되고 승인마다 깊이가 바뀔 수 있으며, 기준 승인을 세 위치마다 정해야 함. 업그레이드 뒤 기존 workflow는 어차피 `cooperative.versions`로 멈추므로 init을 바꾸지 않는 이점이 없음. C: 문서만 고쳐 target-preparation intent를 필수로 함 — planner 단계 기록 전체를 거쳐야 해서 운영 부담이 크고 같은 멈춤이 계속될 수 있음 | init 입력·저장 상태 계약이 바뀜(A2). 시작 때 깊이가 고정됨 |
| D2 (사용자) | 버전 1 이상 제한 | 제한 유지 + task 계약 기록 때 조기 hold | 범위에서 뺌 — 늦은 단계 멈춤이 남음. 0 허용 — 버전 번호 의미가 바뀜 | `verification.mjs` 검사 1개 추가. 배정 제한은 그대로 |
| D3 (사용자) | 기록 역할 요구 | 범위에서 뺌 | 안내 문구만 개선 — 공통 관문 문구가 check·review까지 바뀜. task 계약만 다른 역할에 개방 — 권한·검증 독립성 변경, 위험 큼 | `verification.mjs:72` 변경 없음 |
| J1 | 필드 이름 | `planningDepth` | `depth` — provider 상태(`schema.mjs:46`)와 이름이 달라짐 | 두 상태가 같은 이름을 씀 |
| J2 | 선언하지 않았을 때 저장 | 필드를 만들지 않음 | 기본값 `'Architectural'` 저장 — 기존과 바이트가 달라지고 '선언 없음'과 '명시'를 구분할 수 없음 | C2 바이트 호환 |
| J3 | intent와의 우선순위 | intent 우선 | 상태 우선 — 이미 검증된 intent 문서 목록과 어긋날 수 있음 | 기존 intent 경로 동작 유지 |
| J4 | 배정 hold 문구 | 깊이 중립 문구 | 그대로 둠 — Bounded hold 때 "spec and plan"이 오해를 줌 | 문구 고정 테스트 없음 |
| J5 | `status` 출력 | 변경 없음 | 별도 필드 노출 — 이미 상태 전체를 반환함(`cooperative.mjs:36`) | 출력 계약 불변 |
| J6 | 런타임 버전 라벨 | `cooperative-9` 유지, `baselineHash`만 재고정 | 라벨 올림 — 이미 해시 비교로 막히므로 새로 막히는 경우가 없고, 6곳을 추가로 바꿔야 함 | 선례 J13과 같음 |
| J7 (사용자 확정: (나)) | 사용 안내 범위 | plan 모드 workflow는 Planned면 `Bounded`, Architectural이면 `Architectural`을 명시. 생략도 허용 | (가) Bounded만 안내 — Architectural 명시 습관이 생기지 않아 선언 없음과 구분이 안 됨 | `planning-common.md` 한 문장, golden·plan baseline 재고정 |
| J8 | `mode`가 plan이 아닐 때의 깊이 | 조합 검사 없음 | `mode!=='plan'`이면 깊이 거부 — init이 어차피 `cooperative.unsupported`로 멈춤 | 검사 단순 |
| J9 | 깊이 불일치 검사 위치 | intent 기록 단계에서만 | 상태 검증에도 추가 — 저장 상태를 읽을 수 없게 만들 위험 | 들어오는 단계에서 차단 |
| J10 | 버전 조기 검사 범위 | task 계약 기록의 두 버전만 | 승인 기록 단계까지 — D2가 정한 시점을 넘어섬. `scopeVersion`/`targetVersion` 포함 — 0이 정상값 | 범위 최소 |

builder check skipped: 계약이 런타임 한 컴포넌트 안에 있고 설계 대화 뒤 결정이 바뀌지 않았으며, Orchestrator 검토에서 구현자가 추측해야 할 미정 계약·경로·기준을 찾지 못함(근거 위치를 소스에서 재확인함).

## 11. 남은 확인

- R1. 전체 회귀에서 기존 테스트 중 init 상태를 통째로 비교(deepEqual)하는 곳이 영향을 받는지 확인해야 한다. J2 때문에 선언하지 않은 경우는 바이트가 같아 영향이 없을 것으로 예상하지만, 소스 확인만 했고 실행은 하지 않았다. Tester 단계에서 확인한다.
- 그 밖의 브리프 확인 항목은 모두 해결했다.
  - `planning-common.md` 보호·고정 여부: `instruction-contracts.json`과 `rule-pins.json`에 없음. golden, MANIFEST, `plan.test.mjs` baseline, `instruction-language`가 영향받음.
  - 플랫폼별 생성 사본: 없음. 4개 플랫폼 `planning.md`는 anchor 참조만 하고, 설치 시 shared 사본이 배치됨.
  - init이 모르는 항목을 거부하는지 단언하는 테스트: 없음(`unexpected input field` grep 0건).
  - 설치 갱신과 Configure 재실행: 7절.
