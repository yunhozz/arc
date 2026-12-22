# 하네스 지침 정리, Claude 모델 목록 정리, 문서 재작성 구현 계획

> **실행 방식:** ARC 역할(Implementer → 새 task Tester → Orchestrator 수락과 커밋)로 작업별로 실행합니다. 진행 상황은 체크박스(`- [ ]`)로 기록합니다.

**Goal:** 하네스 지침의 의미를 유지하며 표기를 정리하고, 버전 없는 Claude 모델을 목록에서 삭제하고, README와 운영 문서를 표와 그림 중심으로 다시 구성합니다.

**Architecture:** 모델 목록(T1), 지침 문서(T2 → T3), 사용자 문서(T4)를 나누어 고치고, 파일 묶음의 기준선과 manifest는 마지막 작업(T5)에서 한 번만 재생성합니다. 런타임 로직은 바꾸지 않습니다.

**Tech Stack:** Node.js 22 이상(`node --test`), Python 3 `unittest`, Markdown, SVG

**Design:** `docs/superpowers/specs/2026-12-22-harness-doc-refactor-5-design.md` (사용자 승인 2026-12-22, SHA-256 `9d6c7c9d1b69b5f35e4553436c7c60d4397a10876d5d6c061000fa3f117df6a7`). 아래에서 "설계"는 이 문서입니다.

**실행 위치:** `/Users/yunho/Desktop/project/arc`, 브랜치 `refactor/harness-docs-model-list`, 기준 HEAD `7ebdd811ef9c732d9b4feebe7f9f23345be7562a`

**난이도와 위험도:** L5 Planned, significant

## Global Constraints

- 새 행동 규칙, 런타임 로직 변경, 재설치, 버전 올리기, push, 배포는 하지 않습니다. 과거 계획과 스펙도 고치지 않습니다.
- `CATALOG_MODEL_ALIASES`의 값은 `fable`, `opus`, `sonnet`, `haiku` 그대로입니다.
- 새 기본값은 여섯 역할 모두 `claude-opus-5-6` / `medium`입니다.
- README에는 짧은 모델 이름을 다시 골라야 한다는 안내를 넣지 않습니다(사용자 결정).
- 기존 제목과 anchor, 설치 프로그램이 찾아 바꾸는 문구(언어, Run mode, 커밋 언어)는 유지합니다.
- `lib/runtime/`, `shared/skill/runtime/`, `lib/mcp/`, `build/`는 `node scripts/build.mjs`가 만드는 Git 제외 산출물입니다. 설계 6절의 컴파일본은 다시 빌드하되 커밋하지 않으며, 직접 고치지 않습니다.
- `ARC role policy`의 `contract begin`과 `contract end` 사이 관리 블록은 직접 고치지 않습니다.
- 전후 비교표와 사실 목록은 작업 보고에만 남깁니다(설계 AJ7).

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1, T2 | none | — |
| B2 | T3, T4 | T3: T1, T2 / T4: T1 | T3은 T2가 갱신한 `rule-pins.json`을 이어받고, 관련 테스트가 T1의 기본값을 읽습니다. T4는 T1이 확정한 기본값을 문서에 적습니다. |
| B3 | T5 | T1~T4 | 공유 산출물을 모두 모아 재생성합니다. |

T4는 T1이 수락되면 T2를 기다리지 않고 시작할 수 있습니다.

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `tests/node/fixtures/rendering-baseline.json` | `node tests/node/fixtures/rendering-baseline.mjs --write` | `node tests/node/fixtures/rendering-baseline.mjs --diff` | T5 |
| `tests/node/fixtures/installed-layout-golden.json` | `node tests/node/fixtures/installed-layout.mjs --write` | `node tests/node/fixtures/installed-layout.mjs --diff` | T5 |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `node scripts/update-manifest.mjs --check` | T5 |

작업 안에서 갱신하는(`in-task`) 고정값은 다음과 같습니다. 이 값이 맞지 않으면 그 작업의 검사가 실패하기 때문입니다.

| 고정값 | 담당 |
|---|---|
| `tests/node/runtime-versions.test.mjs`의 `baselineHash` | T1 |
| `tests/node/fixtures/instruction-contracts.json`의 `claude/skill/models.toml` SHA-256 (183행) | T1 |
| `tests/node/fixtures/rule-pins.json` | T2, 이어서 T3 |
| `tests/test_arc_policy.py`, `tests/test_harness_contract.py` 등의 고정 문구 | T2, 이어서 T3 |

## 실행 시 주의

- **Tester 경로:** Tester는 Codex bridge이고 Implementer는 native입니다. 같은 checkout에서 native Implementer가 쓰는 동안에는 Tester bridge를 실행할 수 없습니다. T1과 T2, T3과 T4의 Implementer는 함께 진행하고, 실행 중인 Implementer가 모두 끝난 뒤 Tester를 시작합니다. 이것은 실행 순서 제약이며 작업 사이의 의존성은 아닙니다.
- **겹치는 검사:** T1과 T3의 설치 테스트는 다른 작업이 고치는 문서도 설치합니다. 해당 항목은 `deferred-overlap`으로 보고하고, 겹치는 작업이 끝난 뒤 실행합니다.
- **T5 전 실패:** `tests/node/plan.test.mjs`, `tests/node/test-baselines.test.mjs`, `tests/node/installed-layout-golden.test.mjs`, manifest 검사가 위 세 산출물 때문에만 실패하면 `deferred`로 보고합니다. 다른 원인이면 결함입니다.
- **샌드박스에서 막힐 수 있는 검사:** `tests/node/npm-upgrade-consumer.test.mjs`(npm 실행), `tests/node/upgrade-reapply.test.mjs`(자식 프로세스), PTY를 쓰는 TUI 확인, 브라우저 렌더링입니다. 막히면 환경 차단으로 보고하며 통과로 처리하지 않습니다.
- **병렬 실행:** 여러 Node 파일은 `node --test` 한 번으로 병렬 실행합니다. 프로젝트가 직렬로 선언한 파일은 `role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`뿐이며(`tests/node/run-suites.mjs:5`), 이 계획의 검사 목록에는 없습니다. 최종 검증에서 추가되면 `--test-concurrency=1`로 따로 실행합니다.

---

### T1: Claude 모델 목록과 기본값 정리 (R2)

**목표:** 짧은 이름 20쌍을 카탈로그에서 삭제하고 새 기본값을 적용합니다. 이미 기록된 배정의 모델 확인은 계속 동작해야 합니다.

**Files:**

| 파일 | 표시 | 내용 |
|---|---|---|
| `lib/models/claude-models.json` | 변경 | 네 짧은 이름의 20쌍 삭제, 88쌍 → 68쌍 |
| `claude/skill/models.toml` | 변경 | 여섯 역할의 `model = "opus"` → `model = "claude-opus-5-6"` |
| `src/runtime/role-dispatch-policy.mts` | 변경 | 49행 주석만 |
| `tests/node/{models,tui-setup,role-observe,upgrade-reapply}.test.mjs`, `tests/test_claude_payload.py` | 변경 | 기대값과 새 테스트 |
| `tests/node/npm-upgrade-consumer.test.mjs` | 변경 | 18행에서 저장하는 Claude 모델 `sonnet` → `claude-sonnet-5-6`. 재적용이 카탈로그를 확인합니다. |
| `tests/node/runtime-versions.test.mjs` | 변경 | `baselineHash` |
| `tests/node/fixtures/instruction-contracts.json` | 변경 | `claude/skill/models.toml`의 SHA-256만 |
| `lib/tui/**`, `lib/management/**`, `claude/agents/*.md`의 `model: sonnet` | 변경 없음 | 설계 6절, AJ4 |
| `tests/node/fixtures/{runtime-exports,bridge-args*}.json` | 변경 없음 | export 이름과 명령 인자가 같음 |
| `tests/fixtures/models-claude-v1.toml`, `tests/fixtures/qa-legacy-model-values.json` | 변경 없음 | 과거 형식 입력 |

**Parallel:**
- Batch: B1
- After: none
- Paths: `lib/models/claude-models.json`, `claude/skill/models.toml`, `src/runtime/role-dispatch-policy.mts`, `tests/node/models.test.mjs`, `tests/node/tui-setup.test.mjs`, `tests/node/role-observe.test.mjs`, `tests/node/upgrade-reapply.test.mjs`, `tests/node/npm-upgrade-consumer.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/instruction-contracts.json`, `tests/test_claude_payload.py`
- Shared: `MANIFEST.sha256` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/instruction-contracts.json` (in-task)
- Serial reason: none

**Interfaces:** T3과 T4는 기본값 `claude-opus-5-6` / `medium`을 사용합니다. 함수 시그니처는 바뀌지 않습니다.

**단계:**
- [x] 1. 실패하는 테스트를 먼저 작성합니다.
  - `models.test.mjs`: 17행 기본값을 `['claude-opus-5-6','medium']`으로, 234~235행의 88을 68로 바꿉니다. `/^[a-z]+$/`에 맞는 모델이 0개이고, 여섯 기본값이 모두 카탈로그에 있다는 확인을 추가합니다.
  - `role-observe.test.mjs` 411~416행: 카탈로그의 짧은 이름은 `[]`이고, 정렬한 `CATALOG_MODEL_ALIASES`는 `['fable','haiku','opus','sonnet']`이어야 합니다. 403~409행의 alias 일치 테스트는 그대로 둡니다.
  - `tui-setup.test.mjs` 62, 64, 89, 92행: 짧은 이름을 카탈로그에 있는 버전 이름으로 바꿉니다. 실제 정적 카탈로그로 모델 메뉴와 좌우 전환을 끝까지 돌았을 때 네 짧은 이름이 나오지 않고, 기본값 그대로 Apply까지 가는 테스트를 추가합니다.
  - `upgrade-reapply.test.mjs`: Claude 단독 설치의 저장 모델을 `opus`로 바꾸고 재적용합니다. `status`는 `held`, `code`는 1, `applied`는 `[]`이고 `configBytes`가 같아야 합니다. 같은 상태에서 `upgrade()`의 종료 코드도 1이어야 합니다. 모델을 `claude-opus-5-6`으로 바꾼 뒤에는 재적용 코드가 0이어야 합니다.
  - `test_claude_payload.py`: 28~33행의 기본값과, 기본 설정 문구를 찾아 바꾸는 286행과 333행의 `model = "opus"`를 새 기본값으로 바꿉니다. 임의 설정값으로 쓰는 다른 `opus`와 `sonnet`은 그대로 둡니다.
- [x] 2. `node --test tests/node/models.test.mjs tests/node/role-observe.test.mjs tests/node/tui-setup.test.mjs tests/node/upgrade-reapply.test.mjs`를 실행해 새 기대값 때문에 실패하는지 확인합니다.
- [x] 3. 카탈로그에서 20쌍을 지우고 `models.toml`의 기본값을 바꿉니다. 남은 쌍의 순서는 유지합니다.
- [x] 4. `role-dispatch-policy.mts` 49행을 다음 뜻의 영어 주석으로 바꿉니다: `Short names removed from the catalog; kept to verify assignments already recorded with them.`
- [x] 5. `node scripts/build.mjs`를 실행하고, `runtime-versions.test.mjs`의 `baselineHash`를 새 런타임 hash로 바꿉니다. `instruction-contracts.json` 183행은 새 `models.toml`의 SHA-256으로 바꿉니다.
- [x] 6. 아래 필수 검사를 실행합니다.

**완료 기준:** AC4, AC5, AC6, AC13

**필수 검사:**

| 검사 | 이유 |
|---|---|
| `node --test tests/node/{models,tui-setup,role-observe,upgrade-reapply}.test.mjs` | 바뀐 동작을 직접 확인 |
| `python3 -m unittest tests/test_claude_payload.py` | 배포되는 기본값 확인 |
| `node --test tests/node/{runtime-versions,instruction-layout,runtime-ts-contract,bridge-args-golden}.test.mjs` | 런타임 hash, 보호 파일, export, 명령 인자 고정값 |
| `node --test tests/node/{install-mode-models-upgrade,npm-upgrade-consumer,rule-pins}.test.mjs` | 과거 설정 변환, 저장 모델 업그레이드, `models.toml`을 읽는 고정 검사 |
| `node scripts/build.mjs --check` | 컴파일본과 원본 일치 |
| `git diff -- src/runtime` | 주석 한 곳만 바뀌었는지 확인 |

**고정하는 소비자:** `runtime-versions.test.mjs`, `instruction-contracts.json`, 위 deferred 산출물 3개입니다. `runtime-exports.json`과 bridge 인자 fixture도 원본을 읽지만 값은 바뀌지 않습니다.

**증거와 보류:** 2단계의 실패 결과와 6단계의 통과 결과, 새 hash 두 개를 보고합니다. `src/runtime`에 주석 외 변경이 필요해지거나, 위 목록 밖의 테스트가 짧은 이름 때문에 실패하면 멈추고 Orchestrator에 보고합니다.

**진행 기록 (T1):** 구현 완료, task Tester 판정 AC4, AC5, AC6, AC13 `proven`, 발견 사항 없음. 이름이 길어져 80×24에서는 Claude 기본 Configure 화면이 다이어그램 대신 목록으로 표시되며(80×25, 100×24는 다이어그램), 이 목록 화면의 실제 조작은 최종 동작 확인에서 검사합니다. manifest 검사는 T5로 미룹니다.

---

### T2: 공통 지침 문서 정리 (R1)

**목표:** ARC 자체 공통 문서에서 설계 3.1의 E1~E3에 해당하는 문장만 고칩니다.

**Files:**

| 파일 | 표시 | 이유 |
|---|---|---|
| `shared/skill/references/{commit,coordination,handoff,handoff-prep,planning,verification}-common.md`, `handoff-worktree.md` | 변경 | 아래 E1 목록 |
| `shared/skill/references/{limits,git-recovery}-common.md` | 변경 없음(해당 문장 없음) | 남은 소문자는 런타임 동작이나 상태를 설명함 |
| `shared/skill/references/{arc-visual-companion-common,cooperative-cli,builder-check-prompt}.md` | 변경 없음(해당 문장 없음) | 남은 소문자는 설명 또는 오류 메시지 |
| `tests/node/fixtures/rule-pins.json` | 변경 | 바뀐 문장의 고정 문구 |
| `tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/node/{agent-fragments,composite-instructions,cooperative-cli-examples}.test.mjs` | 바뀐 문장을 그대로 고정한 문자열만 변경 | 그런 문자열이 없는 파일은 변경 없음 |
| `tests/node/parallel-plan-contract.test.mjs` | 변경 | 81~82행의 `Do not run` 고정 문자열만 `DO NOT run`으로 변경 |
| `brainstorming.md`, `test-driven-development.md`, `writing-good-tests.md`, `writing-plans.md`, `visual-companion.md`, `agent-browser/**`, `ui-ux-pro-max/**` | 변경 없음 | 외부 원본 |

**Parallel:**
- Batch: B1
- After: none
- Paths: `shared/skill/references/commit-common.md`, `shared/skill/references/coordination-common.md`, `shared/skill/references/handoff-common.md`, `shared/skill/references/handoff-prep-common.md`, `shared/skill/references/handoff-worktree.md`, `shared/skill/references/planning-common.md`, `shared/skill/references/verification-common.md`, `tests/node/fixtures/rule-pins.json`, `tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/node/agent-fragments.test.mjs`, `tests/node/composite-instructions.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/parallel-plan-contract.test.mjs`
- Shared: `MANIFEST.sha256` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rule-pins.json` (in-task)
- Serial reason: none

**Interfaces:** T3은 이 작업이 갱신한 `rule-pins.json`과 아래 판정 규칙을 이어받습니다.

**E1 판정 규칙 (T2와 T3 공통):**

| 문장 | 처리 |
|---|---|
| 역할(Orchestrator, Architect, Planner, Implementer, Tester, Reviewer, Scouter)이 주어이거나 생략된 명령, 금지, 허가 | 변경 |
| `X, never Y`처럼 역할에게 Y를 하지 말라는 뜻으로 읽히는 구절 | `NEVER`로 변경 |
| 승인, 권한, 기록, 상태, 검사, 도구, 실행 모드가 주어인 설명(`approval alone never ends …`) | 유지 |
| 가능성, 조건절, 정의, 오류 메시지, 코드, 인용한 안내문 | 유지 |

**E1 목록** (줄 번호는 기준 HEAD 기준):

| 파일 | 변경 | 유지 |
|---|---|---|
| `commit-common.md` | 47 | 8, 10, 27, 34 |
| `coordination-common.md` | 105, 139, 140, 197, 199(`do not retry`), 200(`do not delete`), 342(`may change`), 348(`may request`, `may be retried`) | 28, 79, 95, 97, 106, 123, 172, 199(`must be corrected`), 200(`may omit`, `may be`), 221, 222, 227, 230, 232, 256, 279, 284, 297, 298, 320, 337 |
| `handoff-common.md` | 10, 86, 141(`may share`), 165 | 19, 48, 53, 95, 127, 134, 141(`never count`), 166, 167, 177, 180 |
| `handoff-prep-common.md` | 43 | 42, 53 |
| `handoff-worktree.md` | 14, 16 | 25, 32 |
| `planning-common.md` | 25, 46(`never body`), 62, 146, 214 | 37, 46(`may appear`), 53, 78, 88, 99, 102, 134, 150, 171, 182, 189, 248, 280, 297, 301 |
| `verification-common.md` | 12(`Do not run`), 21(`never in a parallel command`, `Tester never splits`), 51(역할이 주어인 `never` 네 곳), 57, 59, 61(`never in the execution target`), 81, 160(`may be re-recorded`), 175 | 17, 19, 21의 나머지, 25, 49, 51의 나머지, 53, 61의 나머지, 63, 75, 77, 83, 127, 129, 134, 152, 156, 162, 167 |

**문맥 확인 결과** (Orchestrator가 문장 전체를 읽고 확정): `verification-common.md:81`은 Orchestrator에게 이전 판정을 재사용하지 말라는 지시이고 `:160`은 재기록을 허가하므로 변경합니다. `coordination-common.md:230`, `limits-common.md:28,33`, `git-recovery-common.md:19`, `verification-common.md:156`은 런타임 동작이나 상태를 설명하므로 유지합니다.

**단계:**
- [x] 1. 대상 파일에서 `must`, `should`, `may`, `never`, `do not`을 대소문자 구분 없이 다시 찾습니다. 한 줄에 여러 개 있을 수 있으므로 모두 확인하고, 위 표에 없는 것은 같은 규칙으로 판정합니다. 표와 다르게 판정하면 근거를 보고합니다.
- [x] 2. E1 문장을 고칩니다. 조동사의 종류는 바꾸지 않습니다.
- [x] 3. 같은 파일을 읽으며 E2를 찾습니다. 누가, 언제, 무엇을 하는지 빠져 있고 같은 절, 연결된 절 또는 코드에서 의도를 확인한 경우만 고칩니다. 확인할 수 없으면 원문을 두고 보고합니다.
- [x] 4. E3은 공통 문서 안에서 똑같은 문단만 찾습니다. 역할, 플랫폼, 시점, 예외가 모두 같을 때만 `Shared text for this section: [...]. It applies here exactly as if written in place.`로 연결합니다. 조금이라도 불확실하면 그대로 둡니다.
- [x] 5. 모든 변경을 `파일:줄 | 이전 | 이후 | 유형 | 의미 유지 근거`로 기록하고 설계 3.2의 네 항목을 대조합니다.
- [x] 6. `node tests/node/fixtures/rule-pins.mjs check`가 출력한 ID마다 5단계를 통과한 문장인지 확인하고 `rule-pins.mjs set <id> <text>`로 갱신합니다. 테스트에 적힌 같은 문구도 갱신합니다.
- [x] 7. 필수 검사를 실행합니다.

**완료 기준:** AC1, AC2, AC3의 공통 문서 부분, AC11의 고정 문구 부분

**필수 검사:**

| 검사 | 이유 |
|---|---|
| `node tests/node/fixtures/rule-pins.mjs check`, `node --test tests/node/rule-pins.test.mjs` | 고정 문구 |
| `python3 -m unittest tests/test_arc_policy.py tests/test_harness_contract.py` | 공통 문서의 규칙 문구 |
| `node --test tests/node/{agent-fragments,anchor-flip,composite-instructions,cooperative-cli-examples,instruction-layout,global-config}.test.mjs` | 공통 문서와 그 링크를 읽는 테스트 |
| `node --test tests/node/parallel-plan-contract.test.mjs` | 12행 문구를 고정하는 계약 테스트 |
| `git diff --name-only`와 외부 원본 목록 대조 | AC3 |
| 전후 비교표와 실제 diff의 전수 대조, 남은 소문자 조동사 재검색 | AC1, AC2 |

**고정하는 소비자:** `rule-pins.json`, 위 Python 테스트 2개, deferred 산출물 3개입니다.

**증거와 보류:** 전후 비교표, 유지한 소문자의 이유, E2 미확인 문장, 갱신한 고정 문구 ID를 보고합니다. 의미가 달라질 수 있거나 Paths 밖의 테스트를 고쳐야 하면 그 문장은 원문으로 두고 Orchestrator에 보고합니다.

**진행 기록 (T2):** 구현 완료, task Tester 판정 AC1, AC2, AC3, AC11(고정 문구) `proven`, 발견 사항 없음. 조동사 35곳의 대소문자만 변경했고 E2와 E3 변경은 없습니다. manifest 검사는 T5로 미룹니다.

---

### T3: 플랫폼 지침과 역할 지침 원본 정리 (R1)

**목표:** 네 플랫폼의 문서와 역할 지침 원본에 T2와 같은 기준을 적용합니다. 플랫폼 사이의 의미 차이는 유지합니다.

**Files:**

| 파일 | 표시 | 이유 |
|---|---|---|
| `{claude,codex,gemini,grok}/skill/SKILL.md` | 변경 | 24행 |
| `{claude,codex,gemini,grok}/skill/references/{git-recovery,handoff-prep,planning}.md` | 변경 | 아래 E1 목록 |
| `{claude,codex,gemini}/skill/references/coordination.md`, `claude/skill/references/worktree-creation.md` | 변경 | 아래 E1 목록 |
| `lib/prompts/agent-fragments.json` | 변경 | 46, 94행 |
| `{claude,gemini,grok}/agents/arc-implementer.md` | 변경 | 관리 블록 밖의 템플릿 문장 |
| `lib/policy/role-policy.json`, 각 관리 블록, `shared/skill/runtime/role-policy.json` | 변경 없음(해당 문장 없음) | 남은 소문자는 설명 또는 명령 인자. `policyHash`도 바뀌지 않음 |
| 그 밖의 `{platform}/agents/*`, `{platform}/skill/references/*.md`, `gemini/{GEMINI,instructions}.md`, `grok/{AGENTS,instructions}.md` | 변경 없음(E1 해당 문장 없음) | E2 또는 E3이 확인된 파일만 근거와 함께 변경 |
| `tests/node/fixtures/rule-pins.json` | 변경 | 바뀐 고정 문구 |
| T2에 적은 Python 테스트 2개와 Node 테스트 3개 | 바뀐 문장을 그대로 고정한 문자열만 변경 | 그런 문자열이 없는 파일은 변경 없음 |
| `tests/test_claude_payload.py` | 변경 | 533행의 `never broad Git access` 등 바뀐 지침 문장을 고정한 문자열만 변경 |
| `lib/installer/global-config.mjs` | 변경 없음 | 설계 6절 |

`{platform}/agents/*.md`는 `{{ARC_AGENT_FRAGMENT:…}}` 표시가 있는 템플릿입니다. 역할 문구는 `agent-fragments.json`에서 설치 시 합쳐지고, 관리 블록만 `scripts/update-role-policy.mjs`가 만듭니다.

**Parallel:**
- Batch: B2
- After: T1, T2
- Paths: `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`, `claude/skill/references/`, `codex/skill/references/`, `gemini/skill/references/`, `grok/skill/references/`, `claude/agents/`, `codex/agents/`, `gemini/agents/`, `grok/agents/`, `gemini/GEMINI.md`, `gemini/instructions.md`, `grok/AGENTS.md`, `grok/instructions.md`, `lib/prompts/agent-fragments.json`, `tests/node/fixtures/rule-pins.json`, `tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/node/agent-fragments.test.mjs`, `tests/node/composite-instructions.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/test_claude_payload.py`
- Shared: `MANIFEST.sha256` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rule-pins.json` (in-task)
- Serial reason: T2가 갱신한 `rule-pins.json`과 고정 문구를 이어서 고치며, 프로필 테스트 `tests/test_claude_payload.py`가 T1의 새 기본값을 읽습니다.

**Interfaces:** T2의 E1 판정 규칙을 사용합니다. fragment ID와 프로필의 fragment 순서는 바꾸지 않습니다.

**E1 목록** (기준 HEAD의 줄 번호):

| 위치 | 변경할 구절 |
|---|---|
| 네 플랫폼 `SKILL.md:24` | `never reused from another task` |
| 네 플랫폼 `git-recovery.md:20` | `never broad Git access` |
| 네 플랫폼 `handoff-prep.md:50` | `never automatic checkout` |
| `{claude,gemini,grok}/…/planning.md:68`, `codex/…/planning.md:70` | `Planner never edits the spec` |
| `{claude,gemini}/…/coordination.md:51` | `never inheriting` |
| `codex/…/coordination.md:42,54` | `never random/arbitrary`, `never sleep/short-wait loops` |
| `claude/…/worktree-creation.md:10,14` | `never remote HEAD`, `never through a compound Git command` |
| `claude/agents/arc-implementer.md:29`, `{gemini,grok}/agents/arc-implementer.md:21` | `never inferred from size` |
| `lib/prompts/agent-fragments.json:46,94` | `never the full test suite`, `never let a behavior check`, `never split a suite` |

유지할 대표 문장은 `do not count`, `do not prove`, `never carry it`, `is never released`, `do not share the ledger`, `Reviewer is never a per-task check`, `handoff.md:55`, `verification.md:4,8`입니다. 관리 블록 안의 `do not edit this managed section manually`도 생성 문구이므로 유지합니다.

**단계:**
- [x] 1. T2의 1~3단계와 같은 방법으로 대상 파일을 검색하고 E1과 E2를 고칩니다. 같은 문장이 여러 플랫폼에 있으면 모두 같은 표현으로 고칩니다.
- [x] 2. E3은 같은 이름의 플랫폼 문서 네 개에서 완전히 똑같은 문단만 비교합니다. 네 플랫폼에서 적용 범위가 같고 연결할 공통 절이 이미 있을 때만 통합합니다. 그 외에는 원문을 두며, T2 소유인 공통 문서는 고치지 않습니다.
- [x] 3. Grok 문서는 규칙의 의미를 유지합니다. 공통 지침과 `grok-cli` 게이트 표의 불일치는 고치지 않고 보고합니다.
- [x] 4. 전후 비교표를 작성하고 T2의 6단계와 같은 방법으로 고정 문구를 갱신합니다.
- [x] 5. 필수 검사를 실행합니다.

**완료 기준:** AC1, AC2, AC3, AC11의 역할 정책과 고정 문구 부분

**필수 검사:**

| 검사 | 이유 |
|---|---|
| `node scripts/update-role-policy.mjs --check` | 관리 블록 일치 |
| `node tests/node/fixtures/rule-pins.mjs check`, `node --test tests/node/rule-pins.test.mjs` | 고정 문구 |
| `python3 -m unittest tests/test_arc_policy.py tests/test_harness_contract.py tests/test_claude_payload.py` | 플랫폼 규칙과 렌더링된 프로필 |
| `node --test tests/node/{agent-fragments,profile-render,composite-instructions,anchor-flip,instruction-layout,global-config,cooperative-cli-examples}.test.mjs` | 역할 문구 합성, 링크, 설치 문구 |
| `node --test tests/node/{gemini-install,gemini-composite,gemini-platform,grok-install,grok-composite,grok-platform}.test.mjs` | Gemini와 Grok 문서를 설치하고 읽는 테스트 |
| `node --test tests/node/*contract*.test.mjs` | 설계 9절의 계약 검사 |
| 전후 비교표와 diff의 전수 대조, 소문자 조동사 재검색, 외부 원본과 설계 3.3의 세 문서 diff 확인 | AC1~AC3 |

**고정하는 소비자:** `rule-pins.json`, 위 Python 테스트, `agent-fragments.test.mjs`, deferred 산출물 3개입니다. `instruction-contracts.json`은 `role-policy.json`을 고정하지만 원본이 바뀌지 않으므로 갱신하지 않습니다.

**증거와 보류:** T2와 같은 보고에 플랫폼 간 대조 결과를 더합니다. `role-policy.json`에서 고칠 E2 문장을 찾으면 고치지 않고 멈춰 보고합니다. `policyHash`와 관리 블록까지 영향을 주어 계획 변경이 필요하기 때문입니다.

**진행 기록 (T3):** 구현 완료, task Tester 판정 AC1, AC2, AC3, AC11(역할 정책과 고정 문구) `proven`, 발견 사항 없음. 지시문 28곳의 대소문자만 변경했고 E2와 E3 변경은 없습니다. manifest를 확인하는 Python 테스트 2건은 T5로 미룹니다.

---

### T4: README와 운영 문서 재구성 (R3)

**목표:** 설계 5절의 목차, 표, 그림을 적용하고 두 언어의 구조와 사실을 맞춥니다.

**Files:**

| 파일 | 표시 | 내용 |
|---|---|---|
| `README.md`, `README-ko.md` | 변경 | 각각 90줄 이하, 설계 5.1의 8개 절 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | 설계 5.2의 목차, 5.3의 표와 그림 |
| `docs/images/mcp-call-path.svg` | 변경 | 틀린 호출 경로 수정 |
| `docs/images/mode-standalone.svg`, `docs/images/mcp-lifecycle.svg` | 변경 | Grok 설명만 설계 5.4에 맞춤. Standalone 그림에서 Grok 로고와 설명을 빼고, MCP 그림의 `uses the CLI path` 문구를 고침 |
| 그 밖의 `docs/images/*.svg` | 변경 없음 | 내용이 유효함 |
| `docs/runtime/planner-hook-context.md`, `docs/superpowers/arc-alignment-brief.md`, `docs/superpowers/owner-reporting-minimum-flow-brief.md` | 변경 없음 | 대상 여부가 불분명함 |

**Parallel:**
- Batch: B2
- After: T1
- Paths: `README.md`, `README-ko.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `docs/images/mcp-call-path.svg`, `docs/images/mode-standalone.svg`, `docs/images/mcp-lifecycle.svg`
- Shared: none
- Serial reason: "모델과 언어" 표에 T1이 확정한 Claude 기본값을 적어야 합니다.

**Interfaces:** T1의 기본값 `claude-opus-5-6` / `medium`을 사용합니다. 기존 anchor를 다른 지침이 연결하므로 그대로 제공합니다.

**단계:**
- [x] 1. 네 문서의 기준 HEAD 내용으로 사실 목록을 만듭니다. 각 사실에 원래 위치와 새 위치, 또는 수정이나 삭제 근거를 적습니다.
- [x] 2. 운영 문서 영어판을 설계 5.2 목차로 바꿉니다. 기존 제목과 anchor를 모두 유지하고, 잘못 놓인 실행 환경 표를 Host environments로 옮깁니다.
- [x] 3. 설계 5.1의 "추가" 항목인 난이도 선택 규칙 두 가지, 업그레이드 뒤 MCP 재시작과 MCP Off 시 중단, `install.command` 동작, 개발 명령을 지정된 절에 넣습니다.
- [x] 4. 설계 5.3의 표와 기존 그림을 적용합니다. M1~M7은 짧은 표 요약과 항목별 목록으로 나누고, C21 행의 남는 칸을 지웁니다.
- [x] 5. `mcp-call-path.svg`에 세 사실을 반영합니다. CLI는 긴 `observe` 대기에만 쓰고, MCP가 꺼지거나 연결되지 않으면 워크플로를 멈추고 `arc`에서 복구하며, Grok은 호출하는 쪽에 없습니다. 그림 글자는 영어로 둡니다.
- [x] 6. Grok 설명을 설계 5.4에 맞춥니다. 운영 문서 54, 149, 179, 190행과 README 112, 114행, 한글판의 대응 문장부터 확인하고 네 문서 전체에서 `Grok`을 다시 찾습니다. `grok-cli` 게이트 값은 유지하고 표 옆에 설명을 붙입니다.
- [x] 7. README 영어판을 8개 절로 줄입니다. Grok 호스트 시작 방법은 삭제하고, 짧은 모델 이름 안내는 넣지 않습니다.
- [x] 8. 한글판 두 개를 영어판의 절, 표, 그림과 맞춥니다. 그림의 대체 텍스트는 한글로 씁니다.
- [x] 9. 문서와 코드가 다른 부분은 코드를 확인해 고치고 파일과 줄을 보고합니다. 필수 검사를 실행합니다.

**완료 기준:** AC7, AC8, AC9, AC10, AC12

**필수 검사:**

| 검사 | 통과 조건 |
|---|---|
| `wc -l README.md README-ko.md` | 각각 90 이하 |
| 제목, 목차, 상대 링크, anchor 대조(저장소 밖 임시 스크립트 사용) | 깨진 링크 0개, 기준 HEAD의 anchor 누락 0개, 목차와 제목 일치 |
| 두 언어의 절 순서와 절별 표, 그림 수 대조 | 모두 일치 |
| 사실 목록과 네 문서의 대조 | 근거 없는 누락 0개 |
| 네 문서와 그림의 `Grok`, MCP 대체 경로 설명 검색 | 설계 5.4와 다른 설명 0개 |
| SVG XML 구문 확인, 렌더링한 그림 확인 | 구문 오류, 글자 잘림, 겹침 없음 |
| `node scripts/related-tests.mjs`로 변경 파일의 고정 검사 재검색 | 새로 나온 고정 검사를 실행하고 보고 |

**고정하는 소비자:** 조사 목록의 T4 항목에는 이 문서들의 내용을 hash나 문구로 고정한 테스트가 없습니다. README를 언급하는 테스트는 임시 저장소를 만들거나 패키지에 파일을 복사하는 용도이고, `README.md`는 manifest에 들어가지 않습니다(`tests/node/manifest.test.mjs:49-62`). 따라서 문서 대조를 주된 검사로 사용합니다.

**증거와 보류:** 사실 목록, 수정과 삭제 근거, 링크와 언어 대조 결과, 그림 캡처를 보고합니다. 기존 anchor를 유지할 수 없거나 코드로 확인되지 않는 사실이 있으면 그 부분을 멈추고 보고합니다.

**진행 기록 (T4):** 구현 완료, task Tester 판정 AC7, AC8, AC9, AC10, AC12 `proven`, 발견 사항 없음. 기존 문장 158개를 대조해 128개는 유지, 30개는 근거가 있는 수정이나 삭제, 근거 없는 누락은 0개였습니다. 사용자 요청으로 Tester를 Claude `claude-sonnet-5-6` / `medium`으로 바꿔 검증을 마쳤습니다.

---

### T5: 공유 산출물 재생성과 묶음 검사

**목표:** T1~T4의 수락된 결과로 기준선과 manifest를 한 번 재생성합니다.

**Files:**
- 변경: `tests/node/fixtures/rendering-baseline.json`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- 변경 없음: 그 밖의 모든 파일. 이 작업은 원본을 고치지 않습니다.

**Parallel:**
- Batch: B3
- After: T1, T2, T3, T4
- Paths: `tests/node/fixtures/rendering-baseline.json`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`
- Shared: none
- Serial reason: 앞선 작업이 바꾼 원본을 모두 읽어 산출물을 만들며, T4까지 끝나야 전체 문서 상태로 묶음 검사를 할 수 있습니다.

**Interfaces:** T1~T4의 커밋된 결과를 입력으로 씁니다.

**단계:**
- [x] 1. `node scripts/build.mjs`로 산출물을 현재 원본에 맞춥니다.
- [x] 2. Deferred Artifacts 표의 Regenerate 명령을 위에서부터 실행합니다.
- [x] 3. 기준선 diff의 각 항목이 T1~T3에서 바뀐 파일과 연결되는지 확인합니다. 설명할 수 없는 변경이 있으면 멈춥니다.
- [x] 4. 필수 검사를 실행합니다.

**완료 기준:** AC11, AC13

**필수 검사:**
- `node scripts/build.mjs --check`
- `node tests/node/fixtures/rendering-baseline.mjs --diff`
- `node tests/node/fixtures/installed-layout.mjs --diff`
- `node tests/node/fixtures/rule-pins.mjs check`
- `node scripts/update-manifest.mjs --check`
- `node scripts/update-role-policy.mjs --check`
- `node --test tests/node/{plan,test-baselines,installed-layout-golden,manifest}.test.mjs`: 앞선 작업에서 미룬 고정 검사

**고정하는 소비자:** 위 테스트 네 개와 검사 명령입니다.

**증거와 보류:** 산출물별 변경 항목과 원인 작업의 대응표를 보고합니다. 원본을 고쳐야 통과하는 실패는 이 작업에서 고치지 않고 Orchestrator에 보고합니다.

**진행 기록 (T5):** 구현 완료, task Tester 판정 AC11, AC13 `proven`, 발견 사항 없음. manifest 34개, 설치 배치 220개, 렌더링 8개 항목이 바뀌었고 모두 T1~T3의 변경으로 설명됩니다. T2와 T3에서 미룬 manifest 테스트 2건도 통과했습니다.

---

## 최종 검증

T1~T5가 모두 수락되고 커밋된 뒤 새 final-mode Tester가 실행합니다. **Orchestrator는 final-mode Tester를 배정하기 전에 전체 회귀 실행 여부를 사용자에게 묻고 답을 기록합니다.** final-mode Tester의 작업이 끝나면 독립 Reviewer 한 명이 전체 변경을 검토합니다.

**관련 테스트 통합 목록**

| 테스트 | 출처 |
|---|---|
| `tests/node/{models,tui-setup,role-observe,upgrade-reapply,runtime-versions,bridge-args-golden,install-mode-models-upgrade,npm-upgrade-consumer}.test.mjs` | T1 |
| `tests/node/{rule-pins,instruction-layout}.test.mjs` | T1, T2, T3 |
| `tests/test_claude_payload.py` | T1, T3 |
| `tests/test_arc_policy.py`, `tests/test_harness_contract.py` | T2, T3 |
| `tests/node/{agent-fragments,anchor-flip,composite-instructions,cooperative-cli-examples,global-config}.test.mjs` | T2, T3 |
| `tests/node/{profile-render,gemini-install,gemini-composite,gemini-platform,grok-install,grok-composite,grok-platform}.test.mjs` | T3 |
| `tests/node/{plan,test-baselines,installed-layout-golden,manifest}.test.mjs` | T5 |

- **계약 테스트:** `tests/node/*contract*.test.mjs` 전부와 `tests/test_harness_contract.py`
- **검사 스크립트:** T5의 검사 명령 6개
- **문서 검사:** T4의 줄 수, 링크, anchor, 언어 대조, Grok 설명 검사
- **다시 확인할 겹침:** `rule-pins.json`과 고정 문구 테스트(T2 → T3), T1과 T3이 함께 읽는 `test_claude_payload.py`입니다. 정확한 목록은 Orchestrator가 작업 커밋 이후의 diff로 계산합니다.

**대체 검사 조건의 잠정 판단**

| 조건 | 판단 | 대체 검사 |
|---|---|---|
| (1) 공유 모듈 | 해당. 모델 카탈로그, 기본값, `role-dispatch-policy`, `agent-fragments.json`을 여러 경로가 읽음 | 역방향 의존성을 추적해 닿는 테스트를 실행합니다. 시작 목록은 `tests/node/{role-routing-config,role-bridge-args,platform-registry,capability-surfaces,tui-app,tui-render,dispatch-lease-v2,management-operations,management-status,preset}.test.mjs`입니다. |
| (2) 다른 변경 통합 | 해당 없음. merge나 rebase 계획이 없음 | 없음. 실행 중 통합이 생기면 다시 판단 |
| (3) 의존성, 빌드, 테스트 설정 | 해당 없음. 관련 파일을 바꾸지 않음 | 없음 |
| (4) 공개 인터페이스 | 해당 없음. export, CLI 옵션, 설정 키가 그대로이며 허용되는 모델 값만 줄어듦 | 없음. 값의 소비자는 (1)에서 확인 |

**최종 동작 확인** (임시 HOME과 작업 폴더 사용, 실제 설치는 변경하지 않음)

| 기준 | 화면 | 방법 | 증거 | 예상 게이트 |
|---|---|---|---|---|
| AC4, AC5 | TUI | PTY로 `node bin/arc.mjs`의 Configure를 열어 모델 메뉴와 좌우 전환을 확인하고, 새 기본값으로 Apply | 화면 기록 | 브라우저와 네트워크 불필요. PTY가 막히면 미확인 |
| AC6 | 업그레이드와 TUI | 저장값을 `opus`로 바꿔 보류와 코드 1, 설정 유지를 확인한 뒤 버전 모델을 골라 Apply | 종료 코드, 전후 파일 hash, 화면 기록 | 위와 같음 |
| AC8, AC9, AC12 | 문서 | `agent-browser`로 렌더링한 문서와 SVG 확인 | 화면 캡처 | bridge에서는 `browser-cdp` 허용 필요. 허용되지 않으면 미확인으로 보고 |

정확한 진입점, 키 순서, 테스트 데이터는 Orchestrator가 코드를 확인해 brief에 적습니다.

**최종 Reviewer의 중점:** R1의 모든 전후 비교에서 의미 변화가 0건인지, 두 문서 사이에 빠진 사실이 없는지, `src/runtime` 변경이 주석뿐인지 확인합니다.

**최종 보고에 남길 항목:** 의도를 확인하지 못한 E2 문장, 설계 3.3의 세 문서, 공통 지침과 `grok-cli` 게이트 표의 불일치, 배포 시 `runtimeHash` 변경으로 필요한 Configure 적용과 진행 중 워크플로의 버전 전환 승인입니다.

## 완료 기준 연결

| 기준 | 확인 위치 |
|---|---|
| AC1, AC2 | T2, T3, 최종 Reviewer |
| AC3 | T2, T3, 최종 Reviewer |
| AC4, AC5, AC6 | T1, 최종 동작 확인 |
| AC7 | T4 |
| AC8, AC9, AC12 | T4, 최종 동작 확인 |
| AC10 | T4, 최종 Reviewer |
| AC11 | T2, T3, T5, 최종 검사 스크립트 |
| AC13 | T1, T5, 최종 Reviewer |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | `role-policy.json`은 변경하지 않습니다. | 소문자 조동사가 모두 설명이거나 명령 인자입니다. 설계 6절의 "해당 문장 없음" 규칙을 적용했습니다. 따라서 설계 6절의 예상과 달리 `policyHash`는 바뀌지 않습니다. |
| PJ2 | 승인, 권한, 기록, 상태가 주어인 `never`는 유지합니다. | E1은 행위자에게 직접 지시하는 문장만 대상으로 합니다. |
| PJ3 | `npm-upgrade-consumer.test.mjs`를 T1에 넣습니다. | 삭제되는 `sonnet`을 저장한 뒤 업그레이드합니다. |
| PJ4 | `instruction-contracts.json`은 T1에서 갱신합니다. | `models.toml`의 SHA-256을 고정해 T1 검사가 바로 영향을 받습니다. |
| PJ5 | 역할 템플릿의 본문 문장은 직접 고칩니다. | JSON에서 만들어지는 것은 관리 블록과 fragment뿐입니다. |

## 미결정 사항

없습니다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-22T14:03:21Z | initial | T1~T5 | 최초 승인 |
| v2 | 2026-12-22T14:09:48Z | contract | T2 | `verification-common.md` 12행의 문구를 고정한 `tests/node/parallel-plan-contract.test.mjs`를 T2 대상과 검사에 추가 |
| v3 | 2026-12-22T14:59:59Z | contract | T3 | `git-recovery.md`의 문구를 고정한 `tests/test_claude_payload.py`를 T3 대상에 추가 |
| v4 | 2026-12-22T15:07:40Z | contract | T4 | Grok 설명이 문서와 어긋나는 `mode-standalone.svg`와 `mcp-lifecycle.svg`를 T4 대상에 추가 |
