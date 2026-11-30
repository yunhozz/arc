# cooperative Bounded 깊이 선언 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** cooperative init에서 `planningDepth`를 선언하게 해서, Bounded(plan-only) workflow가 `prepare assign-agent`의 `cooperative.documents`에서 멈추지 않게 한다.

**Architecture:**

- init 입력과 저장 상태에 선택 필드 `planningDepth`를 추가한다.
- intent가 없을 때의 기대 문서는 `planningDocumentKinds(state.planningDepth)`로 계산한다.
- target-preparation intent의 깊이가 선언과 다르면 hold한다.
- task 계약 기록 때 버전을 미리 검사한다.
- 바뀐 런타임 바이트에 맞춰 생성 사본, 해시, golden, baseline을 다시 고정한다.

**Tech Stack:** Node.js ESM, `node:test`. 런타임은 `lib/runtime/*.mjs`, 생성 사본은 `shared/skill/runtime/`.

**Spec:** `docs/superpowers/specs/2026-11-30-cooperative-bounded-depth-design.md` (draft v1, SHA-256 `87fdb2802f6cf9c8c0006f2d183f661527fd60abafb4527c37030412778c41ce`)

**작업 위치:** `/Users/yunho/Desktop/project/arc`, 브랜치 `fix/cooperative-bounded-depth` (기준 `master` `133c2165b96e2a3ed618452f4b82ba80184052b2`)

## Global Constraints

- 필드 이름은 `planningDepth`, 허용 값은 `'Architectural'`, `'Bounded'` 두 개뿐이다. 생략하면 필드를 저장하지 않는다(J1, J2).
- 스키마 실패는 `fail('planning depth')`, 노출 메시지는 `Cooperative schema: planning depth`이다.
- 새 hold reason 문구 3개:
  - `Declared planning depth differs from target preparation depth` (rule `cooperative.target-preparation`)
  - `approvalVersion and documentVersion must be positive integers` (rule `cooperative.task-contract`)
  - `Exact committed planning documents for the declared depth plus current bytes must match approval` (rule `cooperative.documents`)
- 새 rule ID 없음. 플랫폼별 분기 없음(C3, AC9).
- 바꾸지 않는 것:
  - `cooperative-9` 라벨(`bootstrap.mjs:21`, J6)
  - `assignment.mjs:7,17`(D2), `verification.mjs:72`(D3)
  - `evaluate.mjs`, `gate.mjs`, `cooperative.mjs`, `workflow.mjs`, `role-policy.json`
  - 네 플랫폼의 `skill/references/planning.md`, `docs/harness-operation.md`, `README.md`, `package.json` 버전
- `shared/skill/runtime/*.mjs`는 직접 고치지 않고 `node scripts/update-runtime-assets.mjs`로만 다시 만든다.
- 동반 갱신은 각 task 안에서 소스 수정·테스트 통과 뒤에 한다. 순서는 runtime assets → 해시 pin → MANIFEST → golden → plan baseline.
- `planning-common.md`에 넣는 문장은 영어로만 쓰고, 의미는 spec 4.7 인용문과 같아야 한다.
- TDD: 실패하는 테스트를 먼저 쓰고 실패를 확인한 뒤 구현한다.
- Python 실행 시 항상 `PYTHONDONTWRITEBYTECODE=1`.
- Implementer는 Codex bridge다. 쓰기는 `allowedPaths` 안에서만, Git 쓰기와 의존성 설치는 하지 않는다. commit은 Orchestrator가 한다.
- 커밋 메시지는 `type(scope): 한국어 설명`. task 진행 기록은 그 task의 구현 커밋에 함께 넣는다(amend 금지, 별도 docs 커밋 금지).

## Review Focus

1. `mode:'no-plan'` + 유효한 `planningDepth` init은 기존처럼 `cooperative.unsupported` hold이고 상태 파일이 없어야 한다. `mode:'no-plan'` + 잘못된 깊이는 스키마 예외(J8). → T1 Step 1(c)
2. 선언 깊이와 intent 깊이가 같으면(Bounded+Bounded plan-only) 새 검사가 잘못 hold하지 않고 intent가 저장돼야 한다. → T1 Step 1(e)
3. `Bounded`를 선언했는데 spec+plan을 제출하면 hold해야 한다(반목표: 선언이 문서 묶음을 엄격하게 고정). → T1 Step 1(a)
4. task 계약에 `task`가 없거나 버전 필드가 빠진 기록은 TypeError 없이 `cooperative.task-contract`로 hold해야 한다. → T1 Step 1(f)
5. `planningDepth`를 선언한 workflow는 record/prepare 저장 왕복 뒤에도 필드를 유지해야 한다. → T1 Step 1(g)

---

### Task T1: cooperative 런타임 깊이 선언·버전 조기 검사와 런타임 동반 갱신

**Goal/Scope:** spec 4.1–4.6 구현, 테스트 T1–T8과 Review Focus 1–5 추가, 런타임 바이트 변경에 따른 동반 갱신(spec 6절 중 `planning-common.md` 관련을 뺀 전부).

**Predecessors:** 없음. 시작 조건: 통합 승인 기록, 준비된 target(`fix/cooperative-bounded-depth`) 검증 증거, 커밋된 planning 문서.

**Files:**

- 소스 수정
  - `lib/runtime/cooperative-schema.mjs:25` init 허용 키, `:29-31` init 깊이 검사, `:54-56` 부근 상태 깊이 검사(정확한 줄은 Implementer 재량)
  - `lib/runtime/bootstrap.mjs:33` 선언 시에만 저장
  - `lib/runtime/schema.mjs:83` 기본 기대값을 `planningDocumentKinds(state.planningDepth)`로
  - `lib/runtime/target-preparation.mjs:53` 직후 깊이 불일치 hold
  - `lib/runtime/verification.mjs:51` 뒤, `:52` 앞 버전 조기 검사
  - `lib/runtime/assignment.mjs:27` reason 문구만
- 테스트 수정: `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-target-preparation.test.mjs`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`
- 재생성: `shared/skill/runtime/{cooperative-schema,bootstrap,schema,target-preparation,verification,assignment}.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- 재고정: `tests/node/runtime-versions.test.mjs:11`(`baselineHash`만), `tests/node/fixtures/instruction-contracts.json:178,182`(`schema.mjs` 해시), `tests/node/plan.test.mjs:227-236`(생성 skill 바이트가 바뀔 때만)
- 변경 없음(이유)
  - `lib/runtime/cooperative.mjs`: `:101,207`은 `schema.mjs`를 거쳐 자동으로 맞춰짐
  - `evaluate.mjs`, `gate.mjs`: provider 경로
  - `operations.mjs`, `platform-registry.mjs`: 분기 없음
  - `lib/management/workflow.mjs`: input을 그대로 전달
  - `role-policy.json`: D3
  - `bootstrap.mjs:21` `cooperative-9`, `runtime-versions.test.mjs:9,10,15,34`, `composite-live.test.mjs:10,20`: J6
  - `rule-pins.json`, `tests/test_harness_contract.py`: 고정한 곳 없음(spec 6절)

**allowedPaths (bridge):**

```
lib/runtime/cooperative-schema.mjs
lib/runtime/bootstrap.mjs
lib/runtime/schema.mjs
lib/runtime/target-preparation.mjs
lib/runtime/verification.mjs
lib/runtime/assignment.mjs
shared/skill/runtime/cooperative-schema.mjs
shared/skill/runtime/bootstrap.mjs
shared/skill/runtime/schema.mjs
shared/skill/runtime/target-preparation.mjs
shared/skill/runtime/verification.mjs
shared/skill/runtime/assignment.mjs
MANIFEST.sha256
tests/node/runtime-assignment.test.mjs
tests/node/runtime-cooperative.test.mjs
tests/node/runtime-target-preparation.test.mjs
tests/node/runtime-verification.test.mjs
tests/node/runtime-workflow.integration.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/instruction-contracts.json
tests/node/fixtures/installed-layout-golden.json
tests/node/plan.test.mjs
```

디렉터리 항목이 없어 끝 슬래시 규칙은 해당하지 않는다. runtime-assets 재생성이 위 6개 밖의 `shared/skill/runtime` 파일을 바꾸면 bridge가 위반으로 판정하므로, 멈추고 보고한다.

**Interfaces:**

- Consumes: 없음
- Produces (T2와 이후 workflow가 의존)
  - init 입력: `{mode, actor, selection, planningDepth?: 'Architectural'|'Bounded'}`
  - 저장 상태: `state.planningDepth?: 'Architectural'|'Bounded'` (선언했을 때만 키가 있음)
  - `expectedCooperativePlanningKinds(state)`: intent가 없으면 `planningDocumentKinds(state.planningDepth)` 반환(시그니처 불변)
  - Global Constraints의 reason 문구 3개

**Pinning consumers (근거):**

- `shared/skill/runtime/*`: `update-runtime-assets.mjs:16-22`
- `MANIFEST.sha256`: `update-manifest.mjs:24` (lib, shared/skill 포함)
- `runtime-versions.test.mjs:11,26-36`: `baselineHash`, lib와 shared 두 사본 모두 검사
- `instruction-contracts.json:178,182`: `instruction-layout.test.mjs:6`
- `installed-layout-golden.json`: `installed-layout-golden.test.mjs`, `installed-layout.mjs:66-94`
- `plan.test.mjs:227-248`: `renderingBaseline`
- init 상태를 읽는 기존 테스트(R1): `grep -l initializeCooperativeWorkflow tests/node`로 찾은 파일 전부

- [x] **Step 1: 실패하는 테스트 작성**

  (a) `tests/node/runtime-assignment.test.mjs` — T1, T2, T3, Review Focus 3. 기존 `fixture()`를 다시 쓰는 helper `declaredDocumentSet(depth, kinds)`를 추가한다. `depth`가 있으면 `f.state.planningDepth=depth`를 넣고 intent는 넣지 않는다. `kinds.length===1`이면 `preparedDocumentSet`(`:21-23`)과 같은 방식으로 spec을 제거한다.

  | 테스트 이름 | 입력 | 기대 결과 |
  |---|---|---|
  | `declared bounded plan-only set is assignable without target intent` | `('Bounded',['plan'])` | `allow`, `ruleIds` deepEqual `['cooperative.assignment-prepared']` |
  | `undeclared depth plan-only set is held` | `(undefined,['plan'])` | `hold`, `['cooperative.documents']`, reason이 새 J4 문구와 같음 |
  | `declared architectural depth requires spec and plan` | `('Architectural',['plan'])` → hold; `('Architectural',['spec','plan'])` → allow | |
  | `declared bounded depth with spec and plan set is held` | `('Bounded',['spec','plan'])` | `hold`, `['cooperative.documents']` |

  (b) `tests/node/runtime-cooperative.test.mjs` — T4. 기존 `fixture()` 사용.
  - `init rejects invalid planningDepth before writing state`: `['bounded','Small',1,null,'']` 각각 `initializeCooperativeWorkflow`가 `/Cooperative schema: planning depth/`로 reject하고, 이어서 `fs.access(f.statePath)`가 reject.
  - `init without planningDepth stores no depth key`: init 후 `Object.hasOwn(state,'planningDepth')===false`.
  - `init stores declared planningDepth`: `'Bounded'`, `'Architectural'` 각각 init 후 `state.planningDepth===v`(workflowId나 fixture를 따로).

  (c) 같은 파일 — Review Focus 1: `non-plan init with planningDepth stays unsupported`. `{mode:'no-plan',planningDepth:'Bounded'}` → `hold`이고 상태 파일 없음. `{mode:'no-plan',planningDepth:'bounded'}` → 스키마 예외.

  (d) 같은 파일 — T5: `stored planningDepth must be a declared depth`. init 후 저장 상태를 `structuredClone`하고 잘못된 값 5개마다 `validateCooperativeState`가 `/Cooperative schema: planning depth/`로 throw. 키 없음, `'Bounded'`, `'Architectural'`은 throw하지 않음.

  (e) `tests/node/runtime-target-preparation.test.mjs` — T6, Review Focus 2. helper `startDeclared(t,planningDepth)`: `fixture(t)` 후 `f.args.input={...f.input,planningDepth}`로 init. `send`는 `:129` 패턴 그대로.

  | 테스트 이름 | 선언 | approval `targetPreparation`·intent 깊이 | 문서 | 기대 |
  |---|---|---|---|---|
  | `declared bounded depth holds architectural target intent` | `'Bounded'` | `'Architectural'` | spec+plan | hold 조건 |
  | `declared architectural depth holds bounded target intent` | `'Architectural'` | `'Bounded'` | `[{kind:'plan',path:'plan.md'}]` | hold 조건 |
  | `matching declared depth keeps target intent allowed` | `'Bounded'` | `'Bounded'` | plan-only | `allow`, 저장 후 `targetIntents.length===1` |

  hold 조건: `decision==='hold'`, `ruleIds` deepEqual `['cooperative.target-preparation']`, reason `Declared planning depth differs from target preparation depth`, 저장 상태 `(targetIntents??[]).length===0`. 선언 없는 경우는 기존 `:126-135` 테스트가 확인한다(변경 없음).

  (f) `tests/node/runtime-verification.test.mjs` — T7, Review Focus 4. helper `taskRecord(f,{approvalVersion,documentVersion})`: `f.state.records[0].data`의 두 버전을 같은 값으로 맞추고, `f.request`를 `verification-record` + `acceptance-evidence`(`messageRef:'task:T2'`, `data:{kind:'task',task:{id:'T2',paths:['/workspace/a'],criteria:['works'],requiredChecks:[structuredClone(f.state.tasks[0].requiredChecks[0])],dependencies:[],approvalRef:'approved',approvalVersion,documentVersion,scopeVersion:0,targetVersion:1,status:'pending'}}`)로 바꾼다.
  - `task contract rejects non-positive or non-integer versions`: `[0,1]`, `[1,0]`, `[-1,1]`, `[1.5,1]`, `['1',1]`, `[1,'1']` 각각 `hold`, `['cooperative.task-contract']`, reason `approvalVersion and documentVersion must be positive integers`.
  - `task contract with positive versions keeps existing path`: `[1,1]`이면 기존 task 계약 allow 경로와 같은 결과(`decision==='allow'`, ruleIds는 기존 allow의 값을 그대로 단언).
  - `task contract without task data holds without throwing`: `data:{kind:'task'}`이면 throw 없이 `['cooperative.task-contract']`.

  (g) `tests/node/runtime-workflow.integration.test.mjs` — T8, Review Focus 5. `setup(t)`을 `setup(t,extraInput={})`로 바꿔 init `input`에 펼쳐 넣는다(기존 호출부 유지).
  - `declared bounded plan-only workflow reaches assignment through command path`: `setup(t,{planningDepth:'Bounded'})`, documents는 plan만. 순서는 `:41-50`과 같다(readGit/readChanges 주입 → approval 기록 → task 계약 기록 → `prepare assign-agent`). `assigned.decision==='allow'`, 이어서 `status`의 `state.planningDepth==='Bounded'`.
  - 대조 `undeclared plan-only workflow is held at documents`: `setup(t)` + plan-only → `hold`, `ruleIds`에 `'cooperative.documents'`.

- [x] **Step 2: 실패 확인**

  Run: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-workflow.integration.test.mjs`

  Expected: 새 테스트가 실패한다(init이 `planningDepth`에 `unexpected input field`, Bounded 선언 상태가 `cooperative.documents` hold, reason 문구 다름, 버전 0 task 계약이 allow). 기존 테스트는 통과한다.

- [x] **Step 3: 구현** (spec 4.1–4.6)
  - `cooperative-schema.mjs`: init 허용 키를 `['mode','actor','selection','planningDepth']`로; init 분기 `return command` 앞에서 `input.planningDepth`가 `undefined`나 두 값 중 하나가 아니면 `fail('planning depth')`; `validateCooperativeState`에 같은 규칙으로 `state.planningDepth` 검사. 두 곳이 쓰는 지역 helper 하나로 만들어도 된다.
  - `bootstrap.mjs:33`: `input.planningDepth!==undefined`일 때만 `state.planningDepth=input.planningDepth`. 생략하면 바이트가 기존과 같아야 한다.
  - `schema.mjs:83`: intent가 없을 때 `planningDocumentKinds(state.planningDepth)`. intent가 있으면 intent 우선(J3).
  - `target-preparation.mjs`: `:53` 바로 뒤에 `if(state.planningDepth!==undefined&&request.depth!==state.planningDepth)return hold('Declared planning depth differs from target preparation depth');`
  - `verification.mjs`: `:51` 뒤, `:52` 앞에서 `t?.approvalVersion`과 `t?.documentVersion`이 모두 `Number.isSafeInteger(v)&&v>0`이 아니면 `hold(state,'task-contract','approvalVersion and documentVersion must be positive integers')`. `scopeVersion`/`targetVersion`은 검사하지 않는다(J10).
  - `assignment.mjs:27`: reason 문자열만 새 문구로.
  - 바뀐 코드에 플랫폼 식별자 조건을 넣지 않는다(AC9).

- [x] **Step 4: 통과 확인**

  Run: Step 2 명령, 이어서 `node --test tests/node/runtime-schema.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-target-preparation.integration.test.mjs tests/node/runtime-git.integration.test.mjs`

  Expected: 전부 PASS. 기존 `:7,17` 버전 제한과 `:72` 역할 검사 테스트도 그대로 통과(AC8).

- [x] **Step 5: 런타임 동반 갱신** (소스 테스트가 모두 통과한 뒤, 순서대로)
  1. `node scripts/update-runtime-assets.mjs` → `node scripts/update-runtime-assets.mjs --check`가 `Runtime payload verified`. 바뀐 파일은 `shared/skill/runtime`의 위 6개뿐이어야 한다.
  2. `node --test tests/node/runtime-versions.test.mjs`: 실패 출력의 실제 `expectedHash`로 `:11` `baselineHash` 재고정(lib·shared 값이 같음). `:9`, `:10`, `cooperative-9`는 그대로. 재실행 PASS.
  3. `shasum -a 256 lib/runtime/schema.mjs`의 hex(접두사 없음)로 `tests/node/fixtures/instruction-contracts.json:178,182` 재고정(두 줄 값 같음) → `node --test tests/node/instruction-layout.test.mjs` PASS.
  4. `node scripts/update-manifest.mjs` → `npm run check:manifest`가 `Protected payload manifest verified`.
  5. `node tests/node/fixtures/installed-layout.mjs --write` → `node --test tests/node/installed-layout-golden.test.mjs` PASS. golden diff는 `skills/arc/runtime/*` 해시 줄에만 생겨야 한다.
  6. `node --test tests/node/plan.test.mjs`: `preserves public rendering baseline`이 실패하면 실패한 key마다 실제 digest로 `:227-236` 재고정 후 재실행 PASS. 실패하지 않으면 바꾸지 않고 보고에 적는다.

- [x] **Step 6: Implementer 보고** — 바뀐 파일 목록, 각 명령 결과, 재고정한 이전/새 값, `plan.test.mjs` 변경 여부. Git 쓰기 없음.

- [x] **Step 7: fresh Tester (mode: task)** — 아래 "T1 Tester 검사" 실행.

- [x] **Step 8: Orchestrator 수용과 커밋** — 이 task의 진행 기록을 함께 넣는다. 커밋 메시지: `fix(runtime): cooperative init에서 planningDepth 선언 지원`

**Criteria:**

- AC1: T1, T8 / AC2: T2, T4, 대조 테스트 / AC3: T5, 기존 `stored five-role state still validates` / AC4: T3 / AC5: T4, T5 / AC6: T6 / AC7: T7 / AC8: 기존 테스트 통과 / AC9: diff 검사
- AC11의 런타임 부분: runtime-versions, instruction-layout, installed-layout-golden, plan, MANIFEST, `cooperative-9` 유지

**T1 Tester 검사 (pre-acceptance, task mode):**

- 관련 테스트: Step 2·Step 4의 9개 파일(바뀐 모듈을 직접 실행), `runtime-versions`, `instruction-layout`, `installed-layout-golden`, `plan`(재고정 pin 소비)
- R1: `grep -l initializeCooperativeWorkflow tests/node`의 파일 전부를 `node --test`로 실행하고, 깊이를 선언하지 않은 init 상태를 비교하는 테스트가 영향받지 않는지 기록
- check script: `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`
- AC9: `git diff master -- lib/runtime` 추가 줄에 `claude|codex|gemini|grok` 조건이 없는지(읽기 전용)
- `bootstrap.mjs:21`과 `shared/skill/runtime/bootstrap.mjs:21`이 여전히 `cooperative-9`인지

**Holds:**

- 동반 갱신 중 6개 밖 파일이 바뀌거나 golden diff가 runtime 외 줄에 생기면 멈추고 보고한다.
- R1에서 init 상태 비교가 깨지면 J2 위반 가능성이 있으므로 멈추고 보고한다.

---

### Task T2: cooperative init 깊이 선언 사용 안내와 문서 동반 갱신

**Goal/Scope:** spec 4.7의 영어 문장 하나를 `planning-common.md`에 넣고, 이 파일 바이트를 고정한 MANIFEST, golden, plan baseline을 다시 고정한다(AC10, AC11의 문서 부분).

**Predecessors:** T1 수용과 커밋 확인. 같은 동반 파일(`MANIFEST.sha256`, golden, `plan.test.mjs`)을 고치므로 동시에 하면 충돌하고, 안내가 설명하는 입력이 T1에서 생긴다.

**Files:**

- 수정: `shared/skill/references/planning-common.md:268` — `Record approved planning-document SHA-256 …` 문장 앞, 같은 단락의 새 문장(또는 바로 앞 문단)
- 재생성: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- 재고정: `tests/node/plan.test.mjs:227-236`
- 변경 없음(이유): 네 플랫폼 `skill/references/planning.md`(anchor 참조만), `instruction-contracts.json`·`rule-pins.json`(이 파일 없음), `docs/harness-operation.md`·`README.md`(spec 5절), 설치본 `~/.claude/...`(범위 밖, spec 4.7·7절)

**allowedPaths (bridge):**

```
shared/skill/references/planning-common.md
MANIFEST.sha256
tests/node/fixtures/installed-layout-golden.json
tests/node/plan.test.mjs
```

**Interfaces:**

- Consumes: T1의 init 입력 `planningDepth` 계약(`Bounded`/`Architectural`, 생략 허용)
- Produces: 없음

**Pinning consumers (근거):** `instruction-language.test.mjs:17`(이 파일 대상), `MANIFEST.sha256`(`shared/skill` 포함), `installed-layout-golden.json`(`skills/arc/references/planning-common.md` 해시), `plan.test.mjs:243,247-248`(생성 skill 바이트)

- [x] **Step 1: 실패 확인(pin 기준)** — 문서 문장 추가라 새 단위 테스트는 만들지 않고, 문장을 넣은 직후 기존 pin이 실패하는 것을 TDD 실패 단계로 삼는다.
  - 의미 기준(spec 4.7): ``At `init`, plan-mode workflows declare `planningDepth`: `Bounded` for Planned (plan-only) work and `Architectural` for Architectural work. Omission remains valid and keeps the spec-and-plan requirement.``
  - Run: `node --test tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs`, `npm run check:manifest`
  - Expected: golden, plan baseline, manifest가 실패한다.

- [x] **Step 2: 동반 갱신** (순서대로)
  1. `node scripts/update-manifest.mjs` → `npm run check:manifest` verified. diff는 `planning-common.md` 한 줄에만.
  2. `node tests/node/fixtures/installed-layout.mjs --write` → `node --test tests/node/installed-layout-golden.test.mjs` PASS. diff는 `planning-common.md` 해시 줄에만.
  3. `node --test tests/node/plan.test.mjs`에서 실패한 key의 실제 digest로 `:227-236` 재고정 후 재실행 PASS.

- [x] **Step 3: 통과 확인** — `node --test tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/rule-pins.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs` 전부 PASS.

- [x] **Step 4: Implementer 보고** — 넣은 문장 원문, 재고정한 이전/새 값, 명령 결과.

- [x] **Step 5: fresh Tester (mode: task)** — 아래 검사 실행.

- [x] **Step 6: Orchestrator 수용과 커밋** — 이 task의 진행 기록을 함께 넣는다. 커밋 메시지: `docs(planning): cooperative init의 planningDepth 선언 안내 추가`

**Criteria:**

- AC10: 영어 문장이 들어가고 `instruction-language` PASS
- AC11의 문서 부분: MANIFEST, golden, plan baseline PASS
- 문장 의미가 spec 4.7과 같고 Bounded·Architectural 명시와 생략 허용이 모두 들어 있다(J7(나))

**T2 Tester 검사 (pre-acceptance, task mode):** Step 3의 5개 파일(바뀐 파일을 읽거나 바이트를 고정), `npm run check:manifest`, 문장이 spec 4.7과 같은 의미인지(`Bounded`/`Architectural`/생략 세 경우).

**Holds:** golden이나 MANIFEST diff가 `planning-common.md` 외 줄에 생기면 T1 이후 drift이므로 멈추고 보고한다.

---

## Dependency and readiness 요약

| Task | 선행 | 공유 자원 | 병렬 가능 여부 |
|---|---|---|---|
| T1 | 승인, target 준비, 문서 커밋 | `MANIFEST.sha256`, golden, `plan.test.mjs` | 첫 ready batch |
| T2 | T1 수용과 커밋 | T1과 같은 동반 파일 3개 | 불가(같은 파일, 순서 의존) |

## 최종 검증 (모든 task 수용 뒤)

1. **fresh Tester (mode: final)**, 범위 `master..HEAD` 전체 변경:
   - pin·계약 테스트: `runtime-versions`, `installed-layout-golden`, `plan`, `instruction-layout`, `instruction-language`, `rule-pins`
   - 바뀐 모듈의 직접 테스트: T1 Step 2·Step 4의 9개 파일
   - R1: `grep -l initializeCooperativeWorkflow tests/node`의 파일 전부
   - check script: `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`(변경 없음 확인)
   - 겹치는 파일(`MANIFEST.sha256`, `installed-layout-golden.json`, `plan.test.mjs`)의 세 pin이 최종 HEAD에서 모두 PASS
2. **전체 회귀 trigger: 미해당(잠정, Orchestrator 확정)** — 공개 인터페이스 제거·이름 변경·시그니처 변경이 없고 init에 선택 필드만 추가했으며, 바뀐 바이트의 소비자를 위 pin 목록으로 찾았다. 다른 trigger에 해당한다고 판단하면 사용자 승인 뒤 `npm test`를 실행한다. Python `PYTHONDONTWRITEBYTECODE=1 python3 -m pytest tests/test_harness_contract.py`는 spec상 영향이 없어 전체 회귀 때만 실행하고 기존 기준선 실패와 비교한다.
3. **최종 Reviewer 1회** (런타임 gate 변경), `master..HEAD` 전체. 중점: C2 바이트 호환, 반목표 3개, `cooperative.mjs:207` 범위 변경 해소 경로가 선언 깊이를 따르는지(소스 검토), reason 문구 정확성, `cooperative-9` 유지. 지적 사항은 Implementer → Reviewer 재확인으로 처리하고, 수정은 해소될 때까지 커밋하지 않고 두었다가 한 번의 follow-up 커밋으로 넣는다.
4. 설치 후 조치(spec 7절)는 운영 안내로, 이 plan의 구현 단계가 아니다. 설치 갱신은 사용자 결정에 맡긴다.

## Author judgments

- **PJ1.** 상위 task를 2개로 나눴다. 리뷰어가 런타임과 안내 중 하나만 반려할 수 있기 때문이다. 대신 동반 갱신을 두 번 한다.
- **PJ2.** T4와 T5를 `runtime-cooperative.test.mjs`에 넣었다. 이 파일이 이미 init 실행과 `validateCooperativeState` 검사를 한다(spec 9절 "또는" 범위). `runtime-schema.test.mjs`는 실행만 한다.
- **PJ3.** T8은 기존 integration 패턴(`initializeCooperativeWorkflow`, `runCooperativeCommand`, `readGit` 주입)을 따르고 별도 프로세스로 `cli.mjs`를 실행하지 않는다. init 검증과 assign 경로는 모두 거친다.
- **PJ4.** 버전 검사에서 `t?.`를 써서 task가 없을 때도 TypeError 없이 같은 rule ID로 hold한다.
- **PJ5.** J4 reason 문구를 새 테스트로 고정해 다시 바뀌는 회귀를 막는다.
- **PJ6.** `renderingBaseline`과 `baselineHash` 새 값은 실패한 테스트 출력의 실제 값에서 가져온다(별도 재생성기 없음, 선례 `docs/superpowers/plans/2026-11-30-verification-failure-accumulation.md:62`).

## Open decisions

없음.

## 진행 기록

| Task | 상태 | Implementer | Tester | 커밋 |
|---|---|---|---|---|
| T1 | 수용 (2026-11-30). Steps 1–6 완료, task Tester check-T1-0..2 proven, A1–A5 proven, AC1–AC9·AC11(runtime) proven. 기존 실패 1건: `cooperative CLI verifies exact approved document commit before durable assignment intent`(ARC_RUN_GIT_INTEGRATION=1, base 133c2165에서 같은 이유로 실패 → baseline) | Codex bridge dispatch 74c6f386 (resume 1회: npm PATH 보정) | Codex bridge dispatch 18fcc621 (mode: task, resume 2회) | 이 커밋 |
| T2 | 수용 (2026-11-30). Steps 1–6 완료, Step 2.3은 변경 없음(rendering baseline이 planning-common.md를 다루지 않음, Orchestrator 처분). Tester C1–C3 proven, AC10·AC11(docs)·J7(나) proven. cooperative assign-agent는 plan 진행 기록 뒤 문서 해시 불일치로 hold → 사용자 결정으로 cooperative 배정 없이 진행 | Codex bridge dispatch 7b69dcca (resume 1회) | Codex bridge dispatch b0b43034 (mode: task) | 이 커밋 |
