# Level remnant cleanup 구현 계획

> **For agentic workers:** 이 plan은 ARC 역할 흐름으로 실행합니다. 작업마다 Implementer → fresh Tester → Orchestrator 수락·커밋 순서입니다. 진행은 체크박스(`- [ ]`)로 기록합니다.

**Goal:** 규칙 문구를 난이도 이름(Scoped/Planned/Architectural)으로 정리합니다. 런타임 `planningDepth` 값은 `Planned`|`Architectural`로 바꾸고, 이미 저장된 `Bounded`는 바이트를 바꾸지 않고 `Planned`로 읽습니다.

**Architecture:**
- 값 정의와 legacy 대응표는 `lib/runtime/operations.mjs`에 둡니다. 기존 `LEGACY_OPERATIONS` 선례 옆입니다.
- 저장된 depth를 비교하는 모든 곳은 `canonicalPlanningDepth`를 거칩니다.
- 입력과 새 기록은 엄격하게 검사합니다(`qa` 선례).
- 규칙 문구 교체는 런타임 다음에 직렬로 진행합니다.

**Tech Stack:** Node ≥22 ESM(`node:test`), Python `unittest`, JSON fixture, 생성 스크립트(`scripts/*.mjs`)

**Spec:** `docs/superpowers/specs/2026-12-01-level-remnant-cleanup-design.md` (current version: spec "Revision History")

## 실행 대상

- 작업공간: `/Users/ma-24-007/Desktop/workspace/arc`
- 브랜치: `chore/task-boundary-gate`. 사용자 명시 선택 "현재 브랜치 그대로". PR #93 open
- 기준 HEAD: `96ef4f8a`. spec과 plan의 docs 커밋 이후에는 그 커밋이 작업 base입니다.
- 정본 기록: `.git/arc/handoff/level-remnant-cleanup.md`
- 위험도: significant(런타임 공개 값). 수준: L6 Architectural. Run mode: Supervised

## Global Constraints

- **Git**
  - Implementer와 Tester는 Git 상태를 바꾸지 않습니다. stage, commit, reset, stash, branch, worktree 모두 금지입니다.
  - 읽기 전용 `git diff`, `git status`, `git grep`, `git show`는 허용합니다.
  - 커밋은 Orchestrator가 작업 수락 후 작업당 focused commit 1개로 만듭니다. 형식은 `type(scope): 한국어 설명`입니다.
  - 실행 중 plan을 개정하면 그 내용은 다음 작업 커밋에 `Plan-Revision` trailer로 포함합니다.
- **편집 범위**
  - 편집은 작업별 "편집 허용 파일"로 한정합니다.
  - 범위 밖 수정이 필요하면 멈추고 Orchestrator에 보고합니다.
  - 수락 전에 `git status --porcelain`의 변경 파일이 허용 목록 안에 있는지 확인합니다.
- **손대지 않는 파일**
  - vendored upstream: `brainstorming.md`, `writing-plans.md`, TDD 파일
  - `docs/superpowers/**`(이 spec과 plan을 제외한 역사 기록)
  - `lib/watch/**`
  - `lib/runtime/{gate,bootstrap,store,cooperative}.mjs`와 그 밖의 `lib/runtime/*.mjs`(spec "File change / no change")
  - 새 런타임 모듈은 추가하지 않습니다(J12). `COOPERATIVE_RUNTIME_MODULES`와 mirror 파일 목록은 그대로 둡니다.
- **문구**
  - 저장소 문구는 영어로 씁니다.
  - 플랫폼 중립으로 씁니다. 특정 호스트나 bridge를 가정하지 않습니다.
  - 새 규칙, 흐름, 승인, 검사 의무를 추가하지 않습니다.
  - 그대로 둘 표현: "short path", "Architectural path", "direct path"(J3, J4)
- **메시지:** 바꾸는 reason 문자열은 `Planned depth has no spec stage` 2곳뿐입니다(J9). 거부에는 기존 메시지 `Cooperative schema: planning depth`, `planning depth`, `Approved depth requires its complete document set`를 그대로 씁니다.
- **저장 상태:** 저장된 바이트를 다시 쓰거나 migration하지 않습니다(`planning-common.md:278`). `status`는 저장된 바이트를 그대로 보고합니다(SJ2).
- **실행 방식**
  - 명령은 모두 포그라운드에서 실행합니다(`&` 금지).
  - Node 로그: `node --test --test-reporter=tap <files> > <TMPDIR>/<name>.tap 2>&1`
  - Python: `-B`를 붙여 바이트코드를 남기지 않습니다.
  - 로그와 일회성 스크립트는 작업공간 밖 임시 위치에 두고 커밋하지 않습니다.
- **TDD:** `/Users/ma-24-007/.claude/skills/arc/references/test-driven-development.md`를 따릅니다.
  - T1: C1.2–C1.7은 실패 테스트를 먼저 씁니다.
  - T2: pin을 먼저 고쳐 실패를 확인한 뒤 원천을 고칩니다.
- **재생성 순서(작업마다 해당 단계만, 이 순서대로)**
  1. `node scripts/update-runtime-assets.mjs`
  2. `npm run update:role-policy`
  3. `build/native/<tuple>/`이 없을 때만 `npm run build:native`(PJ3: golden 테스트용 native addon 전제. 추적 산출물 없음. 현재 호스트에는 `build/native/darwin-arm64`가 있음)
  4. `node scripts/update-manifest.mjs`
  5. golden 수동 갱신: `installed-layout-golden.test.mjs` 실패 diff의 실제 해시를 `tests/node/fixtures/installed-layout-golden.json`에 옮깁니다. 생성 스크립트가 없습니다.
- **판정 기준선:** `npm test`와 Python 전체 suite는 기존 실패가 있을 수 있습니다. 그래서 base에서 기록한 실패 집합과 테스트 이름 단위로 비교해 새 실패만 봅니다(C1.9, C2.5).

## Review Focus

1. 프로토타입 키 입력: `canonicalPlanningDepth('toString')`, `canonicalPlanningDepth('__proto__')`는 값을 그대로 돌려줘야 합니다(`Object.hasOwn` 사용). T1 테스트 `canonicalPlanningDepth maps only own legacy keys`가 고정합니다.
2. legacy와 새 값이 섞인 경우: 저장 `planningDepth:'Bounded'`에 새 intent `depth:'Architectural'`가 오면 `Declared planning depth differs from target preparation depth`로 hold해야 합니다. T1 `stored legacy depth still holds a different declared depth`가 고정합니다.
3. 형태가 어긋난 approval 증거: `data.targetPreparation`이 없거나 `null`이거나 depth가 소문자 `'bounded'`인 경우입니다.
   - TypeError 없이 현재 동작(allow)을 유지해야 합니다(SJ3).
   - T1 `approval record rejects only the legacy Bounded depth`가 고정합니다.
4. 엄격한 입력: 저장 approval이 `Bounded`여도 새 intent `depth:'Bounded'`는 hold여야 합니다(C1.4 변형). 같은 T1 C1.4 테스트가 고정합니다.
5. 쓰기 가드의 기본값 경로: `allowLegacyOperations`가 기본값(true)이면 `Bounded` 쓰기를 막지 않아야 합니다. `false`이면서 `legacyOperationsFrom`이 없으면 막아야 합니다. T1 C1.6 테스트가 고정합니다.

## 가정

- A1: `runCooperativeCommand`는 `validateCooperativeCommand`를 동기로 먼저 호출합니다(`cooperative.mjs:21`). 그래서 스키마 오류는 promise rejection이 되고 `assert.rejects`로 검사할 수 있습니다.
- A2: 테스트가 `state.json`을 직접 고쳐 legacy 상태를 만드는 선례가 있습니다(`runtime-cooperative.test.mjs:110,125,153,240`). legacy 저장 상태는 이 방식으로 만듭니다. `record`로는 더 이상 `Bounded`를 만들 수 없기 때문입니다.
- A3: `npm test` 스크립트는 `node tests/node/run-suites.mjs`입니다(`package.json:13`). 뒤에 붙인 인자는 `node --test`에 그대로 전달됩니다(`run-suites.mjs:18-21`). 따라서 `npm test -- --test-reporter=tap`이 유효합니다.
- A4: Python 명령의 근거
  - 저장소 선례 `python3 -B -m unittest discover -s tests -v`(`docs/superpowers/plans/2026-10-04-external-skills-removal.md:539`)
  - 모듈 실행 선례 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests.test_harness_contract`(`2026-12-01-readme-ops-guide.md:273`)
  - Python 테스트 파일: `tests/test_{arc_policy,claude_payload,codex_models,harness_contract}.py`
- A5: 생성 스크립트는 `--check`를 지원합니다: `update-runtime-assets.mjs:8`, `update-manifest.mjs:27`, `update-role-policy.mjs:7`. `build-native.mjs`는 지원하지 않습니다.
- A6: rule-pins와 fixture의 줄 번호는 `96ef4f8a` 기준입니다. 위치는 텍스트로 찾습니다(spec Implementer notes).
- A7(spec 미확인 항목 그대로): role-policy version이나 hash pin이 있는지는 T2에서 `npm run check:role-policy`와 관련 테스트로 확인합니다. version bump가 필요하면 기존 규칙의 결과이므로 범위 안입니다.

---

## T0 기준선 기록(코드 변경 없음, Tester)

- **선행:** spec·plan 승인과 docs 커밋
- **목표:** base HEAD에서 실패 집합을 기록합니다. C1.9와 C2.5 판정에 씁니다.
- **편집 허용 파일:** 없음. 로그는 작업공간 밖에 둡니다.
- [ ] 시작과 끝에 `git rev-parse HEAD`와 `git status --porcelain`을 기록합니다.
- [ ] `npm test -- --test-reporter=tap > <TMPDIR>/baseline-npm.tap 2>&1`
- [ ] `python3 -B -m unittest discover -s tests -p 'test_*.py' -v > <TMPDIR>/baseline-py.log 2>&1`
- [ ] `not ok` 테스트 이름 목록과 Python FAIL/ERROR 이름 목록을 정본 기록에 남깁니다.
- [ ] 환경 탓에 suite를 끝까지 돌릴 수 없으면 unverified로 보고합니다. 실행 단계, 마지막 출력, 종료 상태를 함께 적습니다. 대체 실행은 Orchestrator가 정합니다.

T0는 커밋하지 않는 준비 단계입니다. T1과 함께 시작할 수 있지만, T1 판정 전에 반드시 끝나야 합니다.

---

## T1 런타임 depth 값 계약

- **선행:** T0 기준선 기록
- **목표:** spec "Runtime depth-value contract" 전체(G2–G4, 런타임 부분 G5)
- **편집 허용 파일:**
  - `lib/runtime/operations.mjs`, `lib/runtime/schema.mjs`, `lib/runtime/cooperative-schema.mjs`, `lib/runtime/evaluate.mjs`, `lib/runtime/target-preparation.mjs`
  - `shared/skill/runtime/{operations,schema,cooperative-schema,evaluate,target-preparation}.mjs`(재생성만)
  - `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-evaluate.test.mjs`, `tests/node/runtime-gate.test.mjs`, `tests/node/runtime-target-preparation.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`
  - `MANIFEST.sha256`(재생성), `tests/node/fixtures/installed-layout-golden.json`(해시만)
  - `tests/node/runtime-versions.test.mjs`(`baselineHash` 값만, 런타임 바이트 변경의 기존 결과; v1.2)
  - `tests/node/fixtures/instruction-contracts.json`(`protected` 맵의 런타임 파일 해시 값만; v1.3)
  - 조건부(PJ5): `tests/node/fixtures/rule-pins.json` 중 `sources`가 `lib/runtime/**`나 `shared/skill/runtime/**`만 가리키는 항목
  - 이 plan의 진행 기록
- **변경하지 않는 파일:** 규칙 문구 파일 전체(T2), `lib/runtime/{gate,bootstrap,store,cooperative}.mjs`, `lib/policy/role-policy.json`

**Interfaces**

- Produces(`lib/runtime/operations.mjs`):
  - `export const PLANNING_DEPTHS = Object.freeze(['Planned','Architectural'])`
  - `export const LEGACY_PLANNING_DEPTHS = Object.freeze({Bounded: 'Planned'})`
  - `export function canonicalPlanningDepth(value)`: `typeof value==='string'&&Object.hasOwn(LEGACY_PLANNING_DEPTHS,value)`이면 대응 값, 아니면 `value`를 그대로 돌려줍니다. `canonicalCooperativeRole` 형태와 같습니다.
- Consumes: 없음
- T2는 문구에서 값 `Planned`만 인용합니다.

**Step 1: 기존 테스트 값과 제목 변경(J10)**

- [ ] 아래 위치의 `'Bounded'`를 `'Planned'`로, 제목의 "bounded"를 "planned"로 바꿉니다.
  - `runtime-assignment.test.mjs`: 139, 157–158, 176–177, 181–182, 191–192
  - `runtime-cooperative.test.mjs`: 37, 45. 58 목록은 `['Planned','Architectural','Bounded']`로 둡니다(저장 legacy 허용).
  - `runtime-evaluate.test.mjs`: 118–201의 값과 제목. 200의 reason은 `'Planned depth has no spec stage'`
  - `runtime-gate.test.mjs`: 36–37, 42–43(변수명 `bounded` → `planned`)
  - `runtime-target-preparation.test.mjs`: 126–128, 161, 178–197, 219–230(230 reason → `'Planned depth has no spec stage'`), 246, 277, 409, 438–439, 553–554, 563
  - `runtime-workflow.integration.test.mjs`: 53–54, 59
- [ ] `invalidPlanningDepths`(`runtime-cooperative.test.mjs:23`)는 바꾸지 않습니다. 저장 상태 검사(61–63)에도 쓰이므로 `'Bounded'`를 넣으면 안 됩니다.

**Step 2: 새 실패 테스트 추가(J11).** 이름과 단언은 다음과 같습니다.

- `runtime-cooperative.test.mjs`
  - `init rejects legacy Bounded planningDepth before writing state`(C1.2)
    - `initializeCooperativeWorkflow({...f.args,input:{...f.input,planningDepth:'Bounded'}})`가 `/Cooperative schema: planning depth/`로 reject합니다.
    - `fs.access(f.statePath)`가 `ENOENT`입니다.
  - `approval record rejects only the legacy Bounded depth`(C1.3, Review Focus 3)
    - `start(t)` 후 `record` approval의 `data.targetPreparation.depth:'Bounded'`가 `/Cooperative schema: planning depth/`로 reject하고, state 파일 바이트가 그대로입니다.
    - 같은 형태에서 depth가 `'Planned'`, `'bounded'`, `'Small'`이면 각각 reject하지 않습니다. 결과 `decision`은 base와 같습니다.
    - `data:{}`, `data:{targetPreparation:null}`도 reject하지 않습니다.
  - `stored legacy Bounded depth validates and reads as plan-only`(C1.5a)
    - `validateCooperativeState({...state,planningDepth:'Bounded'})`가 throw하지 않습니다.
    - `provider.expectedCooperativePlanningKinds({...state,planningDepth:'Bounded'})`가 `['plan']`입니다.
  - `status leaves stored legacy state byte-identical`(C1.5f)
    - `state.json`의 `planningDepth`를 `'Bounded'`로 고쳐 씁니다.
    - `runCooperativeCommand({...f.args,command:'status',input:undefined})` 결과의 `state.planningDepth`가 `'Bounded'`입니다(SJ2).
    - 실행 전후 파일 바이트가 `Buffer.equals`로 같습니다.
- `runtime-evaluate.test.mjs`: `operations.mjs`에서 `canonicalPlanningDepth`를 import합니다.
  - `canonicalPlanningDepth maps only own legacy keys`(Review Focus 1)
    - `'Bounded'`→`'Planned'`
    - `'Planned'`, `'Architectural'`, `undefined`, `'toString'`, `'__proto__'`, `'bounded'`는 입력 그대로
  - `planningDocumentKinds reads legacy Bounded as Planned`(C1.5d)
    - `'Bounded'`와 `'Planned'` → `['plan']`
    - `'Architectural'`와 `undefined` → `['plan','spec']`
  - `stored legacy Bounded workflow state validates`(C1.5b): `validateWorkflowState({...state(),planningDepth:'Bounded'})`가 throw하지 않습니다.
  - `workflow write rejects newly introduced Bounded depth`(C1.6, Review Focus 5)
    - 다음 두 경우는 `/planning depth/`로 throw합니다.
      - `{...state(),planningDepth:'Bounded'}`를 `{allowLegacyOperations:false,legacyOperationsFrom:state()}`로 검사
      - `legacyOperationsFrom` 없이 `allowLegacyOperations:false`로 검사
    - 다음 경우는 throw하지 않습니다.
      - `legacyOperationsFrom:{...state(),planningDepth:'Bounded'}`
      - `planningDepth:'Planned'`를 `allowLegacyOperations:false`로 검사
      - 기본 옵션으로 검사한 `Bounded`
  - `stored legacy Bounded depth behaves as Planned for Planner stages`(C1.5, C1.7)
    - 기존 "planned spec Planner stage is held" 테스트를 `a.s.planningDepth='Bounded'`로 복제합니다.
    - reason이 `'Planned depth has no spec stage'`입니다.
    - plan stage는 spec 선행 조건 없이 Planned와 같은 decision입니다(`evaluate.mjs:93`).
  - `stored legacy Bounded depth accepts plan-only set like Planned`: 118·139 테스트를 `'Bounded'`로 복제하고 Planned와 같은 decision을 단언합니다(`evaluate.mjs:71,117`).
- `runtime-target-preparation.test.mjs`
  - `intent with legacy Bounded depth holds as incomplete document set`(C1.4, Review Focus 4)
    - 161 테스트 형태를 따릅니다.
    - approval depth `'Planned'`와 approval depth `'Bounded'`(state 직접 수정) 두 경우 모두에서 intent `depth:'Bounded'`, plan 문서가 hold합니다.
    - reason은 `'Approved depth requires its complete document set'`입니다.
  - `stored legacy Bounded approval admits a Planned intent`(C1.5c)
    - `startDeclared(t,'Planned')` 후 approval depth `'Planned'`를 record합니다.
    - `state.json`에서 `planningDepth`와 그 approval 기록의 `data.targetPreparation.depth`를 `'Bounded'`로 고칩니다.
    - intent `depth:'Planned'`를 보내면 `allow`이고 `targetIntents.length===1`입니다.
    - 다시 읽은 state의 approval depth가 여전히 `'Bounded'`입니다(바이트 미변경).
    - 이후 `validateCooperativeState(stored)`가 throw하지 않습니다(`cooperative-schema.mjs:70`).
  - `stored legacy depth still holds a different declared depth`(Review Focus 2): 위 legacy 상태에 intent `depth:'Architectural'`와 spec·plan을 보내면 reason `'Declared planning depth differs from target preparation depth'`입니다.
  - `stored legacy Bounded intent keeps plan-only omission`(C1.5e)
    - 192 테스트 흐름을 복제합니다.
    - intent allow 뒤, planner stage 단계 전에 `targetIntents[0].depth`와 approval depth를 `'Bounded'`로 고칩니다.
    - 192와 같은 decision(spec 미요구)을 단언합니다(`evaluate.mjs:230`).

**Step 3: 실패 확인**

- [ ] `node --test --test-reporter=tap tests/node/runtime-*.test.mjs > <TMPDIR>/t1-red.tap 2>&1`
- [ ] 기대 결과: `'Planned'` init·record·intent가 `planning depth`나 hold로 실패합니다. legacy 매핑, 쓰기 가드, reason 테스트도 실패합니다. 실패 목록을 기록합니다.

**Step 4: 구현**(spec 표 그대로)

- [ ] `operations.mjs`에 Interfaces의 3개를 추가합니다.
- [ ] `schema.mjs`
  - 46: 허용 집합을 `[...PLANNING_DEPTHS,'Bounded']`로 바꿉니다(`Object.keys(LEGACY_PLANNING_DEPTHS)` 사용).
  - 49 옆에 쓰기 가드를 둡니다: `!allowLegacyOperations&&s.planningDepth==='Bounded'&&legacyOperationsFrom?.planningDepth!=='Bounded'` → `fail('planning depth')`
  - 71: `canonicalPlanningDepth(depth)==='Planned'?['plan']:['plan','spec']`
- [ ] `cooperative-schema.mjs`
  - 9를 두 함수로 나눕니다.
    - 입력용 `validPlanningDepth=v=>v===undefined||PLANNING_DEPTHS.includes(v)`(32에서 사용)
    - 저장용 `storedPlanningDepth=v=>validPlanningDepth(v)||Object.hasOwn(LEGACY_PLANNING_DEPTHS,v)`(59에서 사용)
  - `record` 분기(36–40): `input.evidence.kind==='approval'`이고 `typeof input.evidence.data?.targetPreparation?.depth==='string'`이며 그 값이 `LEGACY_PLANNING_DEPTHS`의 자기 키이면 `fail('planning depth')`
  - 70: 키 목록 비교에서 `k==='depth'`만 `canonicalPlanningDepth(approved.depth)!==canonicalPlanningDepth(intent.depth)`로 비교합니다.
- [ ] `evaluate.mjs`
  - 91: `canonicalPlanningDepth(state.planningDepth)==='Planned'`, reason `'Planned depth has no spec stage'`
  - 93: `!=='Planned'`
  - 230: `canonicalPlanningDepth(targetIntent?.depth)==='Planned'`
  - 19의 import에 `canonicalPlanningDepth`를 추가합니다.
- [ ] `target-preparation.mjs`
  - 52: `request.depth==='Planned'`, reason `'Planned depth has no spec stage'`
  - 53: `!PLANNING_DEPTHS.includes(request.depth)`
  - 54: `request.depth!==canonicalPlanningDepth(state.planningDepth)`
  - 55: `k==='depth'`일 때만 `canonicalPlanningDepth(approved?.depth)!==request.depth`
  - 75는 바꾸지 않습니다.
  - import는 파일 끝 import 묶음(105–111)에 추가합니다.

**Step 5: GREEN**

- [ ] `node --test --test-reporter=tap tests/node/runtime-*.test.mjs > <TMPDIR>/t1-green.tap 2>&1` → `not ok` 0

**Step 6: 재생성**

- [ ] `node scripts/update-runtime-assets.mjs`
- [ ] `npm run update:role-policy` 대신 `npm run check:role-policy`만 실행합니다. T1은 `role-policy.json`을 바꾸지 않습니다.
- [ ] `build/native/<tuple>/`이 없을 때만 `npm run build:native`(PJ3). 있으면 건너뛰고 그 사실을 보고
- [ ] `node scripts/update-manifest.mjs`
- [ ] `node --test --test-reporter=tap tests/node/installed-layout-golden.test.mjs > <TMPDIR>/t1-golden-diff.tap 2>&1`
  - diff의 해시를 golden에 옮겨 적습니다.
  - 바뀌는 항목은 런타임 mirror 5개 파일 항목뿐이어야 합니다. 다른 항목이 바뀌면 hold합니다.

**AC**

- AC1(C1.1): 다음 기존 테스트가 통과합니다: init `'Planned'`가 저장됨, `'Architectural'` 동작 그대로, 생략 시 depth 키 없음.
- AC2–AC7(C1.2–C1.7): Step 2의 해당 테스트가 통과합니다.
- AC8(C1.8): 다음 세 가지가 모두 통과합니다.
  - `node scripts/update-runtime-assets.mjs --check`
  - `npm run check:manifest`
  - `installed-layout-golden.test.mjs`
- AC9(C1.9): `npm test` 새 실패 0건(T0 기준선 대비)
- AC10: 변경 파일이 허용 목록 안에 있습니다. no-change 대상 `lib/runtime/*.mjs` 파일의 diff가 0입니다.

**관련 테스트와 이유**

| 테스트 | 이유 |
|---|---|
| `tests/node/runtime-*.test.mjs`(6개 수정 파일 포함 전체) | depth 값과 reason을 직접 고정. glob 전체로 다른 런타임 소비자 회귀도 잡음 |
| `tests/node/installed-layout-golden.test.mjs` | 설치 레이아웃이 `shared/skill/runtime` 해시를 포함 |
| `tests/node/manifest.test.mjs` | manifest 재생성 일관성 |
| `tests/node/rule-pins.test.mjs` | 런타임 reason 문자열이 pin되어 있을 수 있음(PJ5) |

**Tester(fresh, `mode: task`) 실행 명령**

```
node --test --test-reporter=tap tests/node/runtime-*.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs tests/node/rule-pins.test.mjs > <TMPDIR>/t1-related.tap 2>&1
node scripts/update-runtime-assets.mjs --check > <TMPDIR>/t1-assets.log 2>&1
npm run check:manifest > <TMPDIR>/t1-manifest.log 2>&1
npm run check:role-policy > <TMPDIR>/t1-role-policy.log 2>&1
npm test -- --test-reporter=tap > <TMPDIR>/t1-npm.tap 2>&1
git status --porcelain
```

- 판정: AC1–AC10마다 pass, mismatch, unverified로 판정합니다.
- 실패는 T0 실패 집합과 이름 단위로 비교합니다.
- `cmp`로 `lib/runtime/X.mjs`와 `shared/skill/runtime/X.mjs`가 같은지 확인합니다(5개 파일).

**의존하는 소비자**

- 위 테스트들
- `MANIFEST.sha256`, golden fixture
- `shared/skill/runtime/*`
- `gate.mjs:37`, `evaluate.mjs:71,117`, `schema.mjs:83`: `planningDocumentKinds`를 거치므로 수정하지 않습니다.
- 규칙 문구는 T2에서 다룹니다.

**보류 조건**

- 기존 테스트가 base에서 이미 실패해 RED와 구분되지 않는 경우
- golden diff에 런타임 외 항목이 나타나는 경우
- no-change 파일을 고쳐야 하는 경우
- `record`가 예외 대신 decision을 돌려주는 경우(A1 위반)

**커밋(제안):** `feat(runtime): planningDepth 값을 Planned로 바꾸고 저장된 Bounded를 legacy로 읽기`

---

## T2 규칙 문구를 난이도 이름으로 정리

- **선행:** T1 수락·커밋. 문구가 T1의 값 `Planned`를 인용하고, mirror·MANIFEST·golden 재생성이 겹칩니다(PJ1).
- **목표:** spec "Rule-text replacement rules" 전체(G1, 문구 부분 G5)
- **편집 허용 파일:**
  - 원천
    - `shared/skill/references/planning-common.md`, `coordination-common.md`, `handoff-common.md`, `handoff-prep-common.md`
    - `{claude,codex,gemini,grok}/skill/SKILL.md`, `{claude,codex,gemini,grok}/skill/references/planning.md`, `{claude,codex,gemini,grok}/skill/references/handoff-prep.md`
    - `lib/prompts/agent-fragments.json`, `lib/policy/role-policy.json`, `docs/harness-operation.md`
  - 생성물
    - `npm run update:role-policy`가 다시 쓰는 managed section 파일(예: `{claude,codex,gemini,grok}/agents/*.md`, 4개 플랫폼 `planning.md:132`)
    - `shared/skill/runtime/role-policy.json`, `MANIFEST.sha256`
    - `tests/node/fixtures/installed-layout-golden.json`(해시만)
  - pin과 테스트
    - `tests/node/fixtures/rule-pins.json`, `tests/node/fixtures/instruction-contracts.json`, `tests/node/instruction-layout.test.mjs`
    - `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py`
    - `tests/node/plan.test.mjs`(`renderingBaseline` 해시만, 정책 문구 변경 시; v1.2)
  - 이 plan의 진행 기록
- **변경하지 않는 파일**
  - `lib/runtime/**`
  - `{claude,codex,gemini,grok}/skill/references/handoff.md`(80 "Spike/Architectural"은 L1/L6 이름)
  - `README.md`, vendored, `docs/superpowers/**`
  - `test_arc_policy.py:881-885`와 1037(J4)

**Interfaces:** Consumes T1 값 `Planned`, `Architectural`과 legacy `Bounded` 설명. Produces 없음.

**Step 0: 소비자 확인(읽기 전용)**

- [ ] `git grep -l 'instruction-contracts.json' -- tests`로 instruction-contracts를 읽는 테스트를 찾아 관련 테스트 목록에 더합니다.
- [ ] `git grep -n -e 'Bounded' -e 'design path' -e 'Design path' -- tests/node/fixtures/rule-pins.json`으로 수정할 pin 항목을 텍스트로 찾습니다(A6).

**Step 1: pin 먼저 수정(RED)**

- [ ] `rule-pins.json`
  - `text`에 교체 대상 구절이 있는 항목을 spec "Locations" 표의 New 문구로 바꿉니다.
  - 대상: spec 표의 알려진 위치 32곳, 109·280·282 문구, 새 승인 표 행
  - "Architectural path"나 "short path"만 있는 항목은 그대로 둡니다.
- [ ] `instruction-contracts.json` 65, 152와 `instruction-layout.test.mjs:38`: 제목 `Design flow and plan depth`
- [ ] `test_arc_policy.py:368-369`
  - 표 행 단언을 `"| L5 Planned |"`로 바꿉니다.
  - 행 단언 `"L1 Spike"`, `"L4 Scoped"`, `"Non-behavior docs/config"`를 둡니다.
- [ ] `test_claude_payload.py:505`: `'Bounded'` → `'Planned'`
- [ ] `test_harness_contract.py`
  - 167 정규식: `reclassify the level as architectural.*level-change approval`
  - 571, 587: `Planned: plan approval`
- [ ] RED 확인: 아래 "Tester 실행 명령"의 첫 Node 명령과 Python 명령을 `t2-red`로 실행합니다. 바꾼 pin 관련 테스트만 실패해야 합니다.

**Step 2: 원천 교체**(spec "Locations" 표 그대로)

- [ ] `planning-common.md`
  - spec 표의 32–282 위치를 교체합니다.
  - 164의 제목을 `## Design flow and plan depth`로 바꿉니다. 바로 위에 `planning-common.md:43-44` 선례와 같은 형식으로 앵커 id `design-path-and-plan-depth`를 명시해 보존합니다(J2).
  - 227–234 승인 표를 `Level | Approval/preparation` 8행 표로 바꿉니다(J7).
    - 행 텍스트는 현재 문구에서 "Lx Name:" 접두만 뺍니다.
    - L0와 L2 행 문구는 spec 그대로 씁니다.
  - 109는 legacy 문장 하나로 바꾸고, 280은 값을 `Planned`로 바꿉니다(J13).
- [ ] `coordination-common.md:79`(3구절), `handoff-common.md:148,150,162`, `handoff-prep-common.md:20`
- [ ] 플랫폼 4개마다 같은 수정
  - `SKILL.md:20`
  - `SKILL.md:59` 라벨(링크 대상은 유지)
  - `planning.md:42,46,56`. 56은 위와 같은 앵커 보존 방식을 씁니다.
  - `handoff-prep.md:60`
- [ ] `agent-fragments.json` 50, 54, 74, 78, 82, 86. `role-policy.json:459`(3구절). `docs/harness-operation.md:279`(J6 문장)

**Step 3: 재생성**

- [ ] `node scripts/update-runtime-assets.mjs`(`role-policy.json` mirror)
- [ ] `npm run update:role-policy`(`planning.md:132` 등 managed section)
- [ ] `build/native/<tuple>/`이 없을 때만 `npm run build:native`(PJ3). 있으면 건너뛰고 그 사실을 보고
- [ ] `node scripts/update-manifest.mjs`
- [ ] golden: T1과 같은 방식으로 diff 해시를 옮깁니다. 바뀌는 항목은 이 작업에서 바뀐 설치 대상 파일뿐이어야 합니다.
- [ ] `check:role-policy`가 version이나 hash 불일치를 보고하면 기존 절차대로 갱신합니다(A7). 변경 내용은 보고합니다.

**Step 4: GREEN.** 아래 명령을 모두 통과시킵니다.

**AC**

- AC1(C2.1): spec "Locations"의 모든 위치가 New 문구와 같습니다.
- AC1의 완전성 검색 ①
  - 명령: `git grep -n 'Bounded' -- . ':!lib/runtime' ':!shared/skill/runtime' ':!tests' ':!docs/superpowers'`
  - 기대: `shared/skill/references/planning-common.md`의 legacy 문장 1곳과 `docs/harness-operation.md`의 legacy 문장 1곳뿐
- AC1의 완전성 검색 ②
  - 명령: `git grep -n 'Bounded' -- tests ':!tests/node/runtime-*.test.mjs'`
  - 기대: `tests/test_arc_policy.py:881-885`의 부정 단언과, 두 legacy 문장을 pin한 `rule-pins.json` 항목뿐
- AC1의 완전성 검색 ③
  - 명령: `git grep -n -i -e 'design path' -e 'Spike/Bounded' -e 'path-change approval' -- shared '*/skill' '*/agents' lib/prompts lib/policy docs/harness-operation.md README.md`
  - 기대: vendored 파일(`brainstorming.md`, `writing-plans.md`, TDD 파일) 밖에서 0건
- AC2(C2.2): `planning-common.md`와 4개 플랫폼 `planning.md`에 다음이 모두 있습니다.
  - 제목 "Design flow and plan depth"
  - 앵커 `design-path-and-plan-depth`
  - 4개 `SKILL.md`의 해당 링크가 해석됨
- AC3(C2.3)
  - `npm run check:role-policy`, `npm run check:manifest`, `node scripts/update-runtime-assets.mjs --check` 통과
  - golden 테스트 통과
  - agent-fragments 렌더링 소비자 테스트 통과(PJ3)
- AC4(C2.4): rule-pins, instruction contracts, instruction layout, Python 계약 테스트가 통과합니다.
- AC5(C2.5): `npm test`와 Python 전체 suite에서 새 실패가 0건입니다(T0 대비).
- AC6: 변경 파일이 허용 목록 안에 있고, `lib/runtime/**` diff가 0입니다.

**관련 테스트와 이유**

| 테스트 | 이유 |
|---|---|
| `tests/node/rule-pins.test.mjs` | 규칙 문구 pin. fragments와 golden 경로도 참조(133) |
| `tests/node/instruction-layout.test.mjs` | 제목 pin(38) |
| Step 0에서 찾은 instruction-contracts 소비 테스트 | 제목 pin(65, 152) |
| `tests/node/agent-fragments.test.mjs`, `tests/node/run-mode-contract.test.mjs` | `agent-fragments.json` 구조와 문구를 읽음 |
| `tests/node/installed-layout-golden.test.mjs`, `tests/node/manifest.test.mjs` | 설치 대상 해시와 manifest |
| `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py` | 승인 표, `planning.md`, 승인·level-change 문구를 고정 |

**Tester 실행 명령**

```
node --test --test-reporter=tap tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs tests/node/agent-fragments.test.mjs tests/node/run-mode-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs <Step0 파일> > <TMPDIR>/t2-related.tap 2>&1
python3 -B -m unittest discover -s tests -p 'test_*.py' -v > <TMPDIR>/t2-py.log 2>&1
npm run check:role-policy > <TMPDIR>/t2-role-policy.log 2>&1
npm run check:manifest > <TMPDIR>/t2-manifest.log 2>&1
node scripts/update-runtime-assets.mjs --check > <TMPDIR>/t2-assets.log 2>&1
npm test -- --test-reporter=tap > <TMPDIR>/t2-npm.tap 2>&1
git status --porcelain
```

여기에 AC1 검색 3개와 AC2 앵커·링크 확인을 더합니다. 앵커는 `<a id>`와 GitHub slug를 모두 포함해 계산합니다.

**의존하는 소비자:** 위 테스트와 fixture, managed section 생성물, `MANIFEST.sha256`, golden, 설치 시 렌더링되는 agent profile(`lib/installer/manifest.mjs:82`)

**보류 조건**

- spec 표의 Old 문구가 현재 파일에 없거나 여러 곳과 일치해 위치를 정할 수 없는 경우
- 완전성 검색에서 spec 목록에 없는 `Bounded`나 "design path"가 나오는 경우(새 위치이므로 Orchestrator가 판단)
- 생성기가 허용 목록 밖 파일을 바꾸는 경우

**커밋(제안):** `docs(skill): 규칙 문구를 난이도 이름으로 정리하고 Planned 값을 반영`

---

## 의존과 겹침

- 순서: T0 → T1 → T2(직렬)
- 두 작업이 함께 바꾸는 파일: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `shared/skill/runtime/`(T1은 `.mjs`, T2는 `role-policy.json`), plan 진행 기록
- T1이 조건부로 `rule-pins.json`을 바꾸면 T2와 겹칩니다.
- 최종 단계에서는 이 파일들을 다시 확인합니다.

## 검증

### 작업 수락 흐름

- 작업마다 Implementer → fresh Tester(`mode: task`) → Orchestrator 수락 → focused commit 순서입니다.
- Tester 실패는 Implementer → 같은 Tester 재검으로 처리합니다.
- Reviewer는 작업별 검사가 아닙니다.

### 최종 검증(T2 수락·커밋 후 1회)

1. **final-mode Tester(fresh)**
   - 시작과 끝에 HEAD와 `git status --porcelain`을 기록합니다.
   - 계약 테스트와 검사 스크립트
     ```
     python3 -B -m unittest discover -s tests -p 'test_*.py' -v > <TMPDIR>/final-py.log 2>&1
     node --test --test-reporter=tap tests/node/runtime-*.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs tests/node/agent-fragments.test.mjs tests/node/run-mode-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs > <TMPDIR>/final-contract.tap 2>&1
     node scripts/update-runtime-assets.mjs --check
     node scripts/update-manifest.mjs --check
     node scripts/update-role-policy.mjs --check
     node scripts/check-installer-parity.mjs --complete
     ```
   - 겹친 파일 재확인
     - Orchestrator가 `git diff --name-only <T1 commit> HEAD`로 T1 파일 중 T2에서 다시 바뀐 것을 계산합니다(예상: MANIFEST, golden, `shared/skill/runtime/role-policy.json`).
     - 해당 파일의 소비 테스트(golden, manifest, runtime glob)를 다시 실행합니다.
   - AC1(T2) 완전성 검색 3개를 최종 HEAD에서 다시 실행합니다.
   - 전체 회귀: `npm test -- --test-reporter=tap > <TMPDIR>/final-npm.tap 2>&1`. T0 대비 새 실패를 이름 단위로 판정합니다.
   - 의심 실패는 단독으로 다시 실행해 간헐 실패와 구분합니다.
   - 새 실패는 Implementer → Tester로 처리합니다.
2. **트리거 잠정 판단**
   - (1) 공유 모듈: 해당. `lib/runtime` 스키마와 평가 모듈은 provider와 cooperative 경로가 함께 씁니다. 그래서 전체 회귀를 실행합니다.
   - (2) 외부 통합: 해당 없음. base 이후 merge, rebase, cherry-pick이 없습니다.
   - (3) manifest·설정: 해당. `MANIFEST.sha256`, `role-policy.json`, golden이 바뀝니다. 그래서 check 스크립트와 parity `--complete`를 실행합니다.
   - (4) 공개 인터페이스: 해당. `planningDepth` 값과 인용되는 앵커 제목이 바뀝니다. 그래서 legacy 테스트, 앵커·링크 확인, Python 전체를 실행합니다.
   - 대체 검사 목록: 없음. 전체 회귀를 실행하기 때문입니다.
3. **최종 Reviewer 1회(전체 변경, final-mode Tester 종료 후)**
   - legacy 읽기 규칙이 spec 비교 표의 모든 위치에 적용됐는지, 빠지거나 더해진 위치가 없는지(SJ1, SJ2, SJ3)
   - 입력과 새 기록 거부가 쓰기 경로 3곳과 workflow 가드에만 있는지, cooperative 검증기 가드가 없는지
   - 문구 교체가 의미를 바꾸지 않았는지. "Scoped and/or Planned"의 문법 선택, 새 승인 표 L0·L2 행(J7), legacy 문장 2곳
   - 플랫폼 4개 사본의 일치와 플랫폼 중립성
   - Review Focus 5항목
   - 지적은 Implementer → Reviewer로 재검합니다(Tester 재배정 없음). 수정은 재검이 끝날 때까지 미커밋으로 두고, 수락 후 follow-up 커밋 1개로 만듭니다.

## 진행 기록

| 작업 | 상태 | Implementer | Tester(mode) | 판정 | 커밋 | 비고 |
|---|---|---|---|---|---|---|
| T0 기준선 | 완료 | — | bridge(baseline): Python 218/218; Node 미완(샌드박스) → 호스트 @3e2907f4 3850건 중 7 실패 | 기록 | — | 기존 실패: golden 1, renderingBaseline 4(219f92b4), native-readdir 2(환경) |
| T1 | 수락 | 572e02ec → c3915dbf(교체: resume로 허용 경로 확장 불가) | 88a95505 (task) 전 기준 proven, 재검 proven | 수락 | (이 커밋) | 호스트 전체: 신규 실패 1(protected 해시) 수정 후 해소, golden 기존 실패 해소 |
| T2 | 수락 | 8aa17480 | 1e37d6ef (task) 전 기준 proven | 수락 | (이 커밋) | 호스트 전체: 3864건 중 실패 2(native-readdir 환경)뿐, renderingBaseline 기존 실패 해소 |
| 최종 Tester | 완료 | — | 3c4f2cb3 (final): F2–F4 proven, F1/F5 호스트 증거 보완 | 통과 | — | 샌드박스 skip 12건은 호스트 전체 실행으로 확인 |
| 최종 Reviewer | 승인 가능 | 1645e437(수정) | — | approvable | (이 커밋) | 비차단 F1, N1–N5, R1, R2 반영(사용자 "전부 반영"), Q1 처리 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | spec 분할(T1 → T2 직렬)을 유지 | 생성물이 겹치고 T2 문구가 T1 값을 인용함(spec J14) |
| PJ2 | 기준선을 커밋 없는 T0로 분리 | C1.9와 C2.5의 새 실패 판정에 base 실패 집합이 먼저 필요함 |
| PJ3 | `npm run build:native`는 `build/native/<tuple>/`이 없을 때만 실행하며 목적은 "golden 테스트의 native addon 전제"(Orchestrator 개정: 존재 확인 조건 추가). agent-fragments 반영 확인은 rule-pins·agent-fragments·golden 테스트로 대체 | `build-native.mjs:13-35`(C addon), `installed-layout-golden.test.mjs:14`, `claude/agents/*.md` 자리표시자. 산출물 변경 없음. spec 문구 정정이 필요함(보고 맨 위) |
| PJ4 | T1에서는 `npm run update:role-policy` 대신 `check:role-policy`만 실행 | T1은 `role-policy.json`을 바꾸지 않음 |
| PJ5 | `rule-pins.json` 중 런타임 소스만 가리키는 항목은 T1에서 조건부로 수정 허용 | reason 문자열이 pin되어 있으면 T1 테스트가 T2 전에 깨짐. 아니면 변경 없음 |
| PJ6 | `canonicalPlanningDepth`와 `planningDocumentKinds` 단위 테스트는 `runtime-evaluate.test.mjs`에 둠 | 이미 schema와 operations 소비 테스트가 있는 파일. 새 테스트 파일을 만들지 않음 |
| PJ7 | `invalidPlanningDepths` 목록에 `'Bounded'`를 넣지 않고 별도 테스트로 둠 | 그 목록은 저장 상태 거부 검사(61–63)에도 쓰이는데, 저장 `Bounded`는 허용해야 함 |
| PJ8 | Python 명령은 `python3 -B -m unittest discover -s tests -p 'test_*.py' -v` | 저장소 선례(A4). 기본 패턴이 helper 모듈을 제외하도록 패턴을 명시함 |

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-01 12:09 +09:00 (spec+plan 결합 승인, 3e2907f4 커밋) | 최초 | T0, T1, T2 | Planner 첫 완전 초안(PJ1–PJ8)과 승인 전 Orchestrator 검토 개정(`build:native` 조건부 실행) |
| v1.2 | 처리 방식: 2026-12-01 사용자 "T1·T2에 포함". 허용 파일 추가: 2026-12-01 14:31 +0900 사용자 "승인"(T1·T2 실행 후 승인) | 허용 파일 보강(해시 pin) | T1, T2 | T1에 `tests/node/runtime-versions.test.mjs`(`baselineHash`), T2에 `tests/node/plan.test.mjs`(`renderingBaseline`) 추가. 기존 실패 5건(219f92b4)을 T1 golden·T2 `renderingBaseline` 갱신에서 함께 해소. native-readdir 2건은 환경 문제로 범위 밖 |
| v1.3 | 2026-12-01 14:31 +0900 사용자 "승인"(T1 커밋 77ff7239 이후 승인) | 허용 파일 보강(해시 pin) | T1 | 호스트 전체 회귀의 신규 실패(`protected` 런타임 해시) → T1에 `tests/node/fixtures/instruction-contracts.json`(`protected` 값만) 추가 |
| v1.4 | 2026-12-01 14:31 +0900 사용자 "승인" | 기록 정정 | — | 개정 이력을 규정 형식으로 정리해 문서 끝으로 이동, spec SHA 고정 제거(spec v2 개정 반영), 최종 단계 진행 기록 |
