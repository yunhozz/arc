# bridge 재호출 최소화 설계 (A·E·F·K·L·M + 기준값 재생성)

- 상태: 초안. 시작 확인: 사용자 "이 범위로 시작"
- 기준: `feat/parallel-planning-scouter-documents` @ `7698a7b6ac4828c7d82ee7cb767c3162fb2a47ba`
- 수준: Architectural (A2: MCP `result`/`reconcile` 응답 의미가 바뀜)
- 위험: 중간. 최종 Reviewer를 둔다.

## 1. 목표와 비목표

**목표**
- bridge Implementer·Tester의 재개 횟수를 줄인다. 원인 다섯 가지를 없앤다.
  - 자기 명령 오류를 보류로 반환
  - 이전 segment 임시 경로 재사용
  - 큰 출력이 잘림
  - 관련 테스트 선정을 통째로 위임
  - 같은 원인으로 반복 재개
- 따라 붙는 결함 E·F·K·L·M을 고친다.
- 기준값을 손으로 다시 만드는 일을 없앤다.

**토큰 원칙 (U5)**
- 새 문단 대신 기존 문장에 덧붙이거나 바꾼다.
- 브리프 항목은 값만 적는다.
- 증가 상한을 수락 기준으로 측정한다(AC14).

**비목표**
- B·C·D·G·H·I·J
- 런타임 결과 스키마 필드 추가
- runtime version bump
- `shared/skill/SKILL.md` 변경
- 특정 환경 의존 테스트 목록 문서화(G)

## 2. 확인된 사실 (근거)

| ID | 사실 | 근거 |
|---|---|---|
| S1 | 공통 조각의 Stop-and-inspect는 실패 시 "DO NOT automatically retry"라고만 한다. 역할의 자기 명령 오류와 도구 실패를 구분하지 않는다. | `lib/prompts/agent-fragments.json:14`, `:26`, `:30`, `:46` step 3 |
| S2 | 임시 폴더(scratch, `TMPDIR=<S>/tmp`)는 segment마다 새로 만들어지고 끝나면 삭제된다. 남는 것은 `<scratch>/evidence`뿐이다. | `src/runtime/tool-access.mts:57`, `src/runtime/role-supervisor.mts:786-787,630-631`, `src/runtime/tool-access.mts:987` |
| S3 | 모든 플랫폼의 재개는 한 경로를 지난다. 입력 brief 크기 검사(`:327`)는 머리말 없이 한다. | `src/runtime/role-bridge.mts:324-389`, `:385` `bridgeUiBrief(mode:'resume')` |
| S4 | 같은 결과를 다시 제출해도 무기록하는 처리(`cooperative.result-recorded`)는 check와 review에만 있다. commit은 이미 확정된 뒤에도 `unmatched-result`를 남긴다. | `src/runtime/cooperative.mts:21-32`, `:95-97`, `:251-255`. 테스트 `tests/node/runtime-cooperative.test.mjs:1115-1127` |
| S5 | `result`와 `reconcile`의 관계를 설명하는 문장이 두 문서에 중복되어 있다. | `shared/skill/references/verification-common.md:199`, `shared/skill/references/handoff-common.md:208` |
| S6 | 최종 review prepare 예시가 없다. 예시 검사 테스트가 필수 예시 목록을 고정한다. | `shared/skill/references/cooperative-cli.md`(예시 `:14-250`), `tests/node/cooperative-cli-examples.test.mjs:39-40`. 형식: `verification-common.md:156` |
| S7 | MCP observe 대기 한도와 CLI 경로는 이미 문서화되어 있다. | `shared/skill/references/coordination-common.md:134` |
| S8 | K 규칙은 이미 있다. | `shared/skill/references/commit-common.md:32,36`, `shared/skill/references/handoff-common.md:160` |
| S9 | 탐색 한도에 닿으면 멈추라는 규칙은 이미 있지만, 사용량 보고 의무는 없다. | `agent-fragments.json:86` |
| S10 | 브리프 값 필드 표와 브리프 송신 전 점검 문단이 있다. | `coordination-common.md:71-77`, `:81` |
| S11 | renderingBaseline 8개 값은 테스트 소스 안에 인라인으로 있다. | `tests/node/plan.test.mjs:227-248`. `payload()`는 `:9` |
| S12 | installed-layout에는 이미 `--write`와 `--diff`가 있다. 다만 `--diff`는 차이가 있어도 exit 0이다. | `tests/node/fixtures/installed-layout.mjs:76-104` |
| S13 | rule-pins의 `targetText`는 테스트 안에 있다. 다른 테스트 파일에는 pin 원문을 둘 수 없다. | `tests/node/rule-pins.test.mjs:32-41`, `:151` |
| S14 | 이번에 바꾸는 문장 중 pin된 것은 RP-859 하나다(Tester "Redirect each suite command…"). | `tests/node/fixtures/rule-pins.json:12426-12435` |
| S15 | 런타임 생성물(`lib/runtime/`, `shared/skill/runtime/`)과 runtime hash가 고정되어 있다. | `scripts/build-mcp.mjs:65,113`, `scripts/update-runtime-assets.mjs:21`, `tests/node/runtime-versions.test.mjs:11` |
| S16 | 갱신 안내 문구가 있다. | `tests/node/fixtures/pinned-outputs.json:13-34`(installed-layout, rendering-baseline) |

참고: 원장(decision ledger)의 "$TMPDIR가 바뀐다"는 S2로 정정한다.

## 3. 변경 설계

### 3.1 역할 조각 (`lib/prompts/agent-fragments.json`)

새 fragment id는 만들지 않는다. 아래 문장은 영어 원문 그대로 넣는다.

| ID | 위치 | 방식 | 문장 |
|---|---|---|---|
| R-A1 | `implementer.execution-steps` step 3의 "Expected TDD RED is evidence, not an operational failure." 뒤, `tester.verification-steps` step 2 끝 | 두 곳에 같은 문장을 덧붙임 | "An error in a command you wrote (syntax, key, option, redirection, temporary path) is not a reason to stop unless it left a partial file change: fix it and rerun. Run multi-line scripts from a file and check every exit code. When you hold, name the brief condition or environment fact that requires it." |
| R-A2 | `tester.verification-steps` step 2의 RP-859 문장 | 교체 | "Redirect the standard output and standard error of each suite command, and of any other command whose output may be long, such as a test search, to its own log file in the brief's temporary location, use a per-test reporter when the runner already has one (Node `--test-reporter=tap`, pytest `--junitxml=<path>`, Go `go test -json`), and read totals, failing test names and excerpts from those files." |
| R-F1 | `drafting.exploration-budget` 둘째 항목 끝 | 덧붙임 | "Report the calls used against the budget in each return." |
| R-F2 | `architect.workflow-contract`의 spec-stage 항목 끝 | 덧붙임 | "Cite path:line for every spec statement about runtime behavior; return one you cannot cite as a Scouter lookup request." |

### 3.2 공유 지침 (`shared/skill/references/`)

| ID | 파일:위치 | 방식 | 내용 |
|---|---|---|---|
| D-B2 | `coordination-common.md:73-77` 표 | 행 3개 추가 | 아래 표 참고 |
| D-L1 | `coordination-common.md:81` 끝 | 덧붙임 | "When the work changes a rule's wording or an identifier, Orchestrator searches that wording and identifier across `shared/`, `lib/prompts/`, `lib/policy/` and `tests/` and lists every hit in the scope. Rewrite any sentence the role could read in two ways, such as an argument's direction or "writes nothing", so that only one reading remains." |
| D-D3 | `handoff-common.md:10` 끝 | 덧붙임 | "Before resuming a bridge role, settle from its evidence or a read-only check of your own whatever does not require that role; never substitute this for a required test run. Resume only for what remains, with every known gap in one brief. If the next segment holds for the same cause, report the cause and alternatives to the user before resuming again." |
| D-M1 | `verification-common.md:199`와 `handoff-common.md:208` 끝 | 같은 문장 덧붙임 | "`result` and `reconcile` record the same outcome; submit each intent's outcome once. An identical resubmission for a check, review or commit intent records nothing." |
| D-K1 | `handoff-prep-common.md:37` 끝 | 덧붙임 | "A revision stays pending until a task acceptance commit, a final follow-up commit or the closing `docs(plan)` commit carries it under [commit](commit.md#execution-time-plan-document-updates); NEVER commit it alone." |
| D-E1 | `cooperative-cli.md` "Prepare the check" 절 뒤 | 새 절 `### Prepare the final review` | 한 줄 설명과 `json prepare` 블록 하나. 블록 내용은 아래 참고 |

D-B2로 추가하는 행:

| Role | Field | Format | Omit when |
|---|---|---|---|
| Implementer, Tester | `dataShapes` | `{path: key path and one example entry}` | No structured data file is edited or read as data |
| Tester | `relatedTests` | Confirmed list grouped as pinned / exact path / name reference | Never |
| Tester | `envDependentTests` | `[{test, condition, isolatedCommand}]` | No known environment-dependent test |

D-E1 블록 내용:
- 설명 문장: "Use the final fingerprint from `status.changeFingerprints.final`; omit `taskId`. The result `data` repeats `actor`, `descriptor`, `scope` and `changeFingerprint` and adds `verdict`; put `findingIds` only in the prepare arguments."
- 블록: `operation: "review"`, `arguments: {scope: "final", actor: {id: "reviewer1", role: "reviewer"}, descriptor: {kind: "source-review", paths: ["/workspace/example"]}, changeFingerprint: "sha256:…64자"}`, `taskId` 없음.

### 3.3 런타임

**RT-1: 재개 머리말** (`src/runtime/role-bridge.mts`)

- 모듈 내부 상수 `const RESUME_PREAMBLE='ARC resume: temporary paths from earlier segments may be gone; create new ones under the current $TMPDIR.\n\n'`를 추가한다. 200B 이하. export하지 않는다(`tests/node/fixtures/runtime-exports.json`이 export 목록을 고정함). 테스트는 같은 문자열을 리터럴로 쓴다.
- 재개 경로의 `:385`는 `brief:RESUME_PREAMBLE+brief`를 `bridgeUiBrief`에 넘긴다. 따라서 `brief.md`와 child stdin이 모두 머리말로 시작한다.
- `:326-327`의 크기 검사는 상한만 `Buffer.byteLength(RESUME_PREAMBLE+brief)`로 비교한다. 빈 brief 거부(`bytes<1`)는 지금처럼 원래 `brief`로 검사한다. 둘 다 `deny invalid_request`.
- 첫 실행(`:150`)은 변경하지 않는다.

**RT-2: 확정된 commit의 동일 재제출** (`src/runtime/cooperative.mts:21-32`)

- `unrecordedResult`의 무기록 판정 대상에 `commit`을 추가한다.
- actor 검사(`:25`)는 지금처럼 check와 review에만 적용한다.
- commit은 다음 조건을 모두 만족할 때만 기존 응답 `{decision:'allow', ruleIds:['cooperative.result-recorded'], reason:'Intent <id> already has this result; nothing was recorded'}`을 돌려준다.
  - `input.actor.role==='orchestrator'`
  - intent status가 `succeeded` 또는 `failed`이고 입력 status와 같다
  - 해당 intent의 `unmatched-result` 항목이 없다
  - `{status,data}` fingerprint가 기존 결과와 같다
  - 기존 `:95` 조건(target과 versions 동일)을 만족한다
- 위 조건 중 하나라도 만족하지 않으면 동작은 지금과 같다. data가 다르거나 actor가 다르면 지금처럼 기록하고, 필요하면 `unmatched-result`를 남긴다.
- rule ID, reason 문구, 스키마, `cooperative-9`는 바꾸지 않는다. `cooperative-cli.md:435`의 기존 행이 이 응답을 이미 설명한다.

**RT-3: 생성물**
- 기존 스크립트 `scripts/build-mcp.mjs`, `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`로 생성물을 다시 만든다.
- `tests/node/runtime-versions.test.mjs:11`의 `baselineHash`는 새 hash로 교체한다. `historicalRuntimeHash`와 `previousRuntimeHash`는 그대로 둔다.

### 3.4 기준값 재생성 도구 (방향 4)

기존 `installed-layout.mjs` 방식을 따른다. 각 fixture 모듈이 자기 CLI를 갖고, npm 명령 두 개로 묶는다.

| ID | 파일 | 내용 |
|---|---|---|
| G-1 | 신규 `tests/node/fixtures/rendering-baseline.mjs` | `plan.test.mjs`의 `payload()`(`:9`)와 digest 계산(`:238-247`)을 옮긴다. 내보내는 것: `payload()`, `renderingDigest({home, platform, language, skipGlobal})`. CLI 세 가지는 아래 참고 |
| G-2 | 신규 `tests/node/fixtures/rendering-baseline.json` | `{version:1, digests:{'codex:en:false':…}}`. 현재 8개 값 그대로 |
| G-3 | `tests/node/plan.test.mjs` | 인라인 `renderingBaseline`(`:227-236`)과 `payload` 정의를 삭제하고 G-1과 G-2를 import한다. 테스트 이름, 개수, 단언 의미는 그대로 |
| G-4 | 신규 `tests/node/fixtures/rule-pins.mjs` | `rule-pins.test.mjs:17,32-41`의 `ws`와 `targetText`를 옮긴다. CLI 세 가지는 아래 참고. 모든 명령은 `--fixture <path>`를 받는다(기본 `rule-pins.json`). 쓸 때는 `JSON.stringify(…,null,2)+'\n'`로 쓴다 |
| G-5 | `tests/node/rule-pins.test.mjs` | G-4를 import한다. 단언은 그대로 |
| G-6 | `tests/node/fixtures/installed-layout.mjs:98` | 차이 줄이 있으면 `process.exitCode=1`로 설정한다 |
| G-7 | `package.json` scripts | 아래 참고 |
| G-8 | `tests/node/fixtures/pinned-outputs.json:24-34` | rendering-baseline 항목의 `files`에 `tests/node/fixtures/rendering-baseline.json`을 추가한다. `update`는 "Run node tests/node/fixtures/rendering-baseline.mjs --write"로 바꾼다 |

G-1 CLI:
- `--write`: json을 갱신한다.
- `--diff`: 다른 key를 출력하고, 하나라도 다르면 exit 1.
- `--profile-bytes <fragments.json>`: 6개 역할 × 4개 플랫폼 렌더 프로필 바이트를 비교한다. 출력은 `platform role base current pct`이고, +2%를 넘는 항목이 있으면 exit 1. 렌더 방식은 `renderAgentProfile` + `readAgentTemplate`(`rule-pins.test.mjs:38`과 같다).

G-4 CLI:
- `check`: 대상 텍스트에 없는 `id/platform`을 출력하고, 있으면 exit 1.
- `set <id> <text>`: 해당 pin의 `text`만 교체한다.
- `next-id`: 가장 큰 RP 번호 + 1을 출력한다.

G-7 scripts:
- `"update:baselines": "node tests/node/fixtures/rendering-baseline.mjs --write && node tests/node/fixtures/installed-layout.mjs --write"`
- `"check:baselines": "node tests/node/fixtures/rendering-baseline.mjs --diff && node tests/node/fixtures/installed-layout.mjs --diff && node tests/node/fixtures/rule-pins.mjs check"`

선행 조건: `build/native`가 있어야 한다(`plan.test.mjs:7`, `installed-layout.mjs:81`).

### 3.5 rule-pins 추가와 갱신

- 번호는 구현 시 `rule-pins.mjs next-id`로 차례대로 받는다.
- 형식은 `{id, doc, platforms:[claude,codex,gemini,grok], text, origin:["docs/superpowers/specs/2026-12-21-bridge-reinvocation-minimization-design.md:<ID>"], category}`이다.
- `check`가 실패를 보고하는 플랫폼은 대상에서 빼고 그 사실을 보고한다.

| 대상 | doc | category |
|---|---|---|
| R-A1 | `agent:implementer` | role-boundary |
| R-A1 | `agent:tester` | role-boundary |
| R-A2 | 기존 RP-859를 `set`으로 교체 | — |
| R-F1 | `agent:planner` | role-boundary |
| R-F2 | `agent:architect` | role-boundary |
| D-B2 | `coordination` (추가한 세 행 전체) | role-boundary |
| D-L1 | `coordination` | role-boundary |
| D-D3 | `handoff` | approval |
| D-M1 | `verification` | role-boundary |
| D-M1 | `handoff` | role-boundary |
| D-K1 | `handoff-prep` | git |

- 신규 pin은 10개, 교체는 1개다.
- 다른 기존 pin이 `check`에 걸리면, 문장 의미가 바뀌지 않은 경우에만 `set`으로 교체한다. 의미가 바뀌는 경우는 보류하고 보고한다.

## 4. 파일과 계약 표기

### 변경

- `lib/prompts/agent-fragments.json` (3.1)
- `shared/skill/references/coordination-common.md` (D-B2, D-L1)
- `shared/skill/references/handoff-common.md` (D-D3, D-M1)
- `shared/skill/references/verification-common.md` (D-M1)
- `shared/skill/references/handoff-prep-common.md` (D-K1)
- `shared/skill/references/cooperative-cli.md` (D-E1)
- `src/runtime/role-bridge.mts`, `src/runtime/cooperative.mts` (RT-1, RT-2)
- 생성물: `lib/runtime/role-bridge.mjs`, `lib/runtime/cooperative.mjs`, `shared/skill/runtime/role-bridge.mjs`, `shared/skill/runtime/cooperative.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`
- G-1~G-8 (`package.json` 포함)
- `tests/node/fixtures/rule-pins.json`
- 테스트:
  - `tests/node/runtime-cooperative.test.mjs`: `:1115-1127` 루프에서 commit + orchestrator는 `result-recorded`로 바뀌고, commit + tester와 assign-agent는 그대로다. 신규 테스트 "identical commit result after settlement records nothing"를 추가한다. `committedWorkflow` 위에서 `result` 뒤에 같은 `reconcile`을 제출하면 `result-recorded`가 나오고 state 바이트가 그대로이며 `unmatched-result`가 0개여야 한다. data가 다르면 `unmatched-result`가 1개 생겨야 한다.
  - `tests/node/role-bridge-resume.test.mjs`: `:297`(`brief.md`)과 `:289`, `:325`(stdin)의 기대값 앞에 `RESUME_PREAMBLE`을 붙인다. 신규 테스트 두 개를 추가한다. ① 머리말이 200B 이하. ② `briefMaxBytes-머리말바이트+1` 바이트 재개 brief는 deny, 정확히 한도면 allow, 빈 brief는 deny.
  - `tests/node/role-bridge-run.test.mjs`: `:2387`은 `startsWith(RESUME_PREAMBLE+'resume brief\n\n## ARC UI skills (required)\n')`로, `:2580`은 `RESUME_PREAMBLE+'original resume'`으로 바꾼다.
  - `tests/node/runtime-acceptance.test.mjs:209-210`, `tests/node/runtime-git.integration.test.mjs:192`: 확정 뒤 동일 재제출의 기대를 `hold`에서 `result-recorded`로 바꾼다.
  - `tests/node/runtime-versions.test.mjs:11`
  - `tests/node/cooperative-cli-examples.test.mjs:39-40`: 필수 목록에 `'prepare review'`를 추가한다.
  - 신규 `tests/node/test-baselines.test.mjs`: 임시 fixture 복사본에서 G-4의 check, set, next-id를 시험한다. pin 원문은 넣지 않는다(`rule-pins.test.mjs:151`). HEAD에서 G-1 `--diff`가 exit 0인지, G-6이 차이가 있을 때 exit 1인지(임시 golden 복사본) 확인한다.

### 변경 없음

| 대상 | 이유 |
|---|---|
| `lib/policy/role-policy.json` | non-escalation은 mutation retry를 금지할 뿐이고, R-A1은 파일을 일부만 바꾼 채 실패한 명령을 제외한다. |
| `src/mcp/tools.mts` | 도구 스키마가 바뀌지 않는다. |
| `src/runtime/verification.mts`, `src/runtime/assignment.mts` | `unmatched-result` 소비 쪽(`verification.mts:320-326`, `assignment.mts:193`)은 생성 조건만 줄어들 뿐 의미는 그대로다. |
| `src/runtime/acceptance.mts` | commit 처리 경로는 RT-2의 무기록 판정이 먼저 반환하는 경우를 빼면 그대로다. |
| runtime version `cooperative-9` | 상태 형식이 바뀌지 않는다. |
| `shared/skill/SKILL.md` | 매 작업마다 읽히는 문서라서 증가하면 비용이 크다(U5). |
| `shared/skill/references/commit-common.md` | 규칙이 이미 있다(S8). D-K1이 링크한다. |
| `coordination-common.md:134` | E의 대기 한도는 이미 문서화되어 있다(S7). |
| `{claude,codex,gemini,grok}/agents/*` 템플릿 | 조각만 바꾼다. |
| `scripts/related-tests.mjs` | 미지원 옵션 실패는 R-A1로 처리한다. |
| `tests/node/related-tests.test.mjs` | `:60`은 installed-layout 실행 포함만 단언하므로 영향이 없다. |
| `tests/node/test-scope-contract.test.mjs` | renderingBaseline과 `plan.test`를 참조하지 않는다. |
| Python 테스트 (`tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/test_claude_payload.py`) | 고정 문구 `stop and inspect`(`test_arc_policy.py:737-739`, `SKILL.md` 대상)와 용어 `Stop and inspect`(`test_claude_payload.py:403`)가 유지된다. 실행만 한다. |

## 5. 작업 순서 (의존)

1. **기준값 도구 (G-1~G-8):** 먼저 한다. 이후 작업은 기준값을 이 도구로 갱신한다.
2. **런타임 (RT-1~RT-3)**
3. **조각과 지침 (3.1, 3.2, 3.5)**

2와 3은 `MANIFEST.sha256`을 공유하므로 직렬로 한다. D-M1 문장이 RT-2 이후에만 참이므로 2를 먼저 한다. `lib/runtime/`과 `shared/skill/runtime/`은 git이 무시하므로(`.gitignore:6-8`) 커밋에 들어가지 않는다.

## 6. 수락 기준

| AC | 기준 | 확인 |
|---|---|---|
| AC1 | R-A1이 4개 플랫폼의 Implementer와 Tester 렌더 프로필에 있다. | `tests/node/rule-pins.test.mjs` |
| AC2 | RP-859가 R-A2 문장으로 바뀌었다. | `tests/node/rule-pins.test.mjs` |
| AC3 | D-B2의 세 필드와 D-L1이 coordination에 있다. | `tests/node/rule-pins.test.mjs` |
| AC4 | D-D3이 handoff에 있다. | `tests/node/rule-pins.test.mjs` |
| AC5 | 재개 segment의 `brief.md`와 stdin이 `RESUME_PREAMBLE`로 시작하고, 머리말은 200B 이하이며, 크기 한도에 머리말이 포함되고 빈 brief는 거부된다. 첫 실행 brief는 그대로다. | `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-bridge-run.test.mjs` |
| AC6 | 확정된 commit에 orchestrator가 같은 결과를 재제출하면 `cooperative.result-recorded`가 나오고, 아무것도 기록되지 않으며, `unmatched-result`가 생기지 않는다. data나 actor가 다르면 동작이 지금과 같다. | `tests/node/runtime-cooperative.test.mjs` |
| AC7 | D-M1이 verification과 handoff에 있다. | `tests/node/rule-pins.test.mjs` |
| AC8 | `prepare review` 예시가 입력 검증을 통과한다. | `tests/node/cooperative-cli-examples.test.mjs` |
| AC9 | D-K1이 handoff-prep에 있다. | `tests/node/rule-pins.test.mjs` |
| AC10 | R-F1과 R-F2가 Planner와 Architect 프로필에 있다. | `tests/node/rule-pins.test.mjs` |
| AC11 | G-1, G-4, G-6 CLI가 3.4대로 동작한다. | `tests/node/test-baselines.test.mjs` |
| AC12 | 리팩터 후에도 기존 테스트가 같은 의미로 통과한다. | `tests/node/plan.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/installed-layout-golden.test.mjs` |
| AC13 | 생성물이 최신이다. | `npm run check:baselines`, `npm run check:manifest`, `npm run check:role-policy`, `tests/node/runtime-versions.test.mjs` |
| AC14 | 렌더 프로필 24개가 각각 7698a7b6 대비 +2% 이하이고, 변경한 참조 문서 5개의 순증 합계가 2,500B 이하다. | 아래 측정 명령 참고 |
| AC15 | 조각 관련 정책 테스트가 통과한다. | `python3 -m unittest tests/test_arc_policy.py tests/test_harness_contract.py tests/test_claude_payload.py`, `tests/node/agent-fragments.test.mjs`, `tests/node/composite-instructions.test.mjs` |

AC14 측정 명령 (final behavior check):

- 렌더 프로필:
  ```
  git show 7698a7b6:lib/prompts/agent-fragments.json > "$TMPDIR/base-fragments.json"
  node tests/node/fixtures/rendering-baseline.mjs --profile-bytes "$TMPDIR/base-fragments.json"
  ```
  exit 0이어야 한다.
- 참조 문서: 대상은 `coordination-common`, `handoff-common`, `handoff-prep-common`, `verification-common`, `cooperative-cli`이다. 파일마다 `git show 7698a7b6:shared/skill/references/<f>.md | wc -c`와 `wc -c < shared/skill/references/<f>.md`를 비교해 합산한다.

전체 회귀는 이 spec의 검사 항목이 아니다. 실행 여부는 final-mode Tester 배정 전에 사용자가 정한다.

## 7. 결정 기록

**사용자 결정**

| ID | 결정 | 기각한 대안 (이유) | 결과 |
|---|---|---|---|
| U1 | 실제 개선 작업 시작 | 목록 정리만 하기 | 새 Architectural 작업 |
| U2 | 현재 브랜치 그대로 | 새 브랜치 | 7698a7b6 위에서 진행 |
| U3 | 방식 2 (지침 + 런타임 두 곳) | 1: 지침만 (Orchestrator가 매번 수동 주입), 3: 스키마 필드 추가 (범위가 큼) | RT-1, RT-2 |
| U4 | 기준값 재생성 도구 포함 | 제외 | 3.4 |
| U5 | 구현할 때 토큰 효율성 | — | 덧붙이기와 교체 위주, AC14 |
| U6 | 재개 전에 Orchestrator가 풀 수 있는 것은 직접 해결하고, 브리프의 두 가지로 읽히는 문장을 없앤다. (사용자: "핵심은 Orchestrator의 bridge 재호출 최소화야", "응, 추가해줘") | 보류마다 한 번 재개 (T1 실행에서 불필요한 재개를 권하는 규칙임이 드러남) | D-D3, D-L1 |

**작성자 판단**

| ID | 판단 | 기각한 대안 (이유) | 결과 |
|---|---|---|---|
| J1′ | 단일 스크립트 대신 fixture 모듈별 CLI와 npm 명령 두 개. 시작 요약의 "명령 하나 추가"를 구체화한 것이다. | `scripts/update-test-baselines.mjs` (기존 installed-layout 방식과 중복) | 3.4 |
| J2 | renderingBaseline을 JSON으로 옮긴다. | 테스트 소스를 정규식으로 수정 (B 실패의 원인) | G-2, G-3 |
| J3 | rule-pins는 check, set, next-id만 제공한다. | 텍스트 자동 추정 (계약 오염 위험) | G-4 |
| J4 | 보류 사유는 조각 문장으로만 처리한다. | 결과 스키마 필드 (U3 범위 밖) | R-A1 |
| J5′ | 자기 명령 오류 규칙은 명령을 실행하는 Implementer와 Tester 조각에만 둔다. | 공통 Stop-and-inspect 조각 (명령을 실행하지 않는 역할 4종에도 들어가고, 실측 결과 24개 프로필 중 16개가 +2%를 넘어 AC14와 충돌) | R-A1 |
| J6′ | commit 재제출에는 기존 `result-recorded`를 재사용하고 orchestrator actor로 한정한다. | 새 reason 추가 (문서와 표 증가), actor 무관 무기록 (actor 검사 우회) | RT-2 |
| J7 | 머리말은 영어 한 줄. 사실 단정 대신 지시로 쓴다(Grok과 read 역할은 scratch가 없음, `role-bridge-run.test.mjs:1829`). | 사실 단정 문구 | RT-1 |
| J8 | 토큰 상한은 final 측정으로 확인한다. 머리말 200B는 테스트로 고정한다. | 프로필 바이트를 영구 테스트로 고정 (쉽게 깨짐) | AC5, AC14 |
| J9 | 재호출 횟수(방향 6)는 다음 bridge 작업의 관찰로 남긴다. | 시나리오 테스트 (정적으로 불가) | 비목표 |
| J10 | `related-tests.mjs --help`는 추가하지 않는다. | 옵션 추가 | R-A1로 처리 |
| J11 | 환경 의존 테스트는 일반 필드로만 둔다. | G 목록 문서화 (제외 범위) | D-B2 |
| J12 | `SKILL.md`는 변경하지 않는다. | 한 줄 추가 | D-K1 |
| J13 | assign-agent 재제출은 범위 밖이다. | 함께 무기록 처리 (M 범위 초과, 기존 테스트 의미 변경) | RT-2 |
| J14 | runtime `baselineHash`는 도구 대상에서 뺀다. 값 1개라 테스트 실패 출력의 실제 값으로 교체한다. | 도구 하위 명령 추가 (previous와 historical 체인 의미가 불명확) | RT-3 |
| J15 | runtime version은 올리지 않는다. | `cooperative-10` (상태 형식 변경 없음) | — |
| J16 | 런타임 생성물 재생성은 기존 세 스크립트로 한다. 인자와 순서는 Planner가 스크립트 소스로 확인한다. | — | RT-3 |
| J17 | 프로필 바이트 측정은 G-1 CLI에 둔다. | 일회성 `node -e` 명령 (A의 명령 오류 위험) | AC14 |

**Orchestrator 검토 (builder check 실시: 여러 구성 요소가 공유하는 계약을 정의함)**

| ID | 판단 | 이유 |
|---|---|---|
| O1 | R-A1 위치를 공통 조각에서 두 역할 조각으로 옮기고 문장을 줄였다(J5′). | AC14 충돌 해소 |
| O2 | 빈 brief 거부를 원래 brief 기준으로 유지한다. | 머리말을 더한 길이로 검사하면 빈 brief가 통과함 |
| O3 | `RESUME_PREAMBLE`을 export하지 않는다. | `runtime-exports.json` 변경 불필요 |
| O4 | E 예시 설명에 result `data` 필드를 적는다. | 직전 작업의 review `mismatch` 원인 |
| O5 | plan 단계에서 확인한 누락을 반영했다: 기대값이 바뀌는 기존 테스트 두 파일과 stdin 단언 두 곳, D-B2 pin 범위, 작업 순서. | AC5, AC6, AC3 검사 누락 방지. 확정한 범위 안의 변경 |

확인: `applyCooperativeCommitTransition`이 `target`을 새 HEAD로 갱신하므로(`src/runtime/store.mts:85`) RT-2의 target 조건이 성립한다. 직전 작업의 실제 중복 기록 두 건도 `status`와 `data`가 같다. 남은 중요 항목 없음.
