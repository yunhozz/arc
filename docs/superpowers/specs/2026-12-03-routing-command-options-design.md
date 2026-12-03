# routing 명령 `--workflow` 선택화와 옵션 오류 정확화 설계

상태: 승인됨 (사용자 2026-12-03, 승인본 SHA-256 `71e8044e…c5c3`) · plan 단계 개정 R1(설치 레이아웃 golden 추가, plan과 함께 승인됨) · 실행 중 개정 R2(런타임 해시 고정 테스트 추가, 사용자 승인 2026-12-03)
수준: Architectural (A2: CLI 공개 인터페이스 변경)
대상: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/playwright-chromium-service`, 기준 HEAD `ad4405f5`
계획 문서: `docs/superpowers/plans/2026-12-03-routing-command-options.md` (Planner 작성 예정)

## 1. 배경과 목적

`routing-status`는 active revision과 역할별 경로를 읽기만 하는 명령이고 workflow ID를 쓰지 않습니다. 그런데 런타임 CLI는 모든 명령에 `--workflow`를 요구하므로, workflow가 아직 없을 때 `routing-status`를 실행하면 `hold`/`activation_unverified`(exit 1)로 끝납니다. 이 응답은 설정·설치 문제처럼 보이고, 실제 원인(옵션 누락)은 버려집니다.

목적은 두 가지입니다. workflow와 무관한 명령은 `--workflow` 없이 실행되게 하고, 명령을 잘못 호출했을 때는 무엇이 틀렸는지 정확히 알려 주는 것입니다.

## 2. 목표, 비목표, 반목표

**목표**
- G1: `routing-status`와 `cleanup-dispatches`가 `--workflow` 없이 동작합니다. 이때 결과의 `workflowId`는 `null`입니다.
- G2: routing 명령의 옵션 오류와 stdin 형식 오류는 `deny`/`invalid_request`, exit 2, `invalidFields`로 보고합니다.
- G3: 스킬 원본 문서와 운영 문서가 새 동작과 일치합니다.

**비목표**
- 비 routing workflow 명령(`init`/`record`/`status`/`reconcile`/`prepare`/`result`)과 `handoff-record`의 동작 변경
- `cleanup-dispatches`의 본문(키·값) 오류 보고 방식 변경
- 설치본(`~/.claude/skills/arc` 등) 갱신

**반목표**
- 실제 실행 오류(stdin 읽기 실패, 내부 예외, 잠금·활성화 문제)가 `invalid_request`로 보이는 것
- `--workflow`를 넣는 기존 호출이 깨지는 것
- 다른 workflow의 lease를 workflow 확인 없이 다루게 되는 것

## 3. 현재 동작 (근거)

- `lib/runtime/command.mjs:55`: 옵션을 2개씩 짝지어 읽습니다. 모르는 옵션, 중복, 값 누락이면 `Error('Invalid workflow option')`을 던집니다.
- `command.mjs:56`: 모든 명령에서 `validateWorkflowId(workflowId)`를 호출합니다. 정규식은 `lib/runtime/scope.mjs:19`의 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`입니다.
- `command.mjs:57-58`: `--cwd`가 절대·정규화 경로가 아니거나 `--input`이 `-`가 아니면 예외를 던집니다.
- `command.mjs:64,69`: JSON 파싱 실패와 비객체 입력은 예외입니다. `cleanup-dispatches`의 SyntaxError만 예외로 두지 않고 `input`을 `undefined`로 넘깁니다.
- `command.mjs:104-106`: routing 명령의 모든 예외를 `{workflowId:null, ...heldRoutingResult('activation_unverified', ...)}`, exit 1로 바꿉니다.
- workflowId를 쓰지 않는 명령: `routingStatus`(`lib/runtime/role-routing.mjs:331`), `cleanupDispatches`(`:297`, 모든 workflow 대상).
- workflowId를 쓰는 명령: `prepare-dispatch`(`role-routing.mjs:213,480`)와 `run-dispatch`/`observe`/`resume`/`cancel`. 뒤의 네 명령은 `lease.workflowId !== context.workflowId`를 대조합니다(`lib/runtime/role-bridge.mjs:86,174,200,224,257,340`).
- 기존 거부 형식: `invalidRoutingRequest(context, invalidFields)`(`role-routing.mjs:529`)가 `decision:'deny'`, `reasons:[invalid_request]`, `invalidFields`를 만듭니다.
  - `compactInvalidFields`(`:196`)는 필드마다 첫 문제만 남기고 최대 32개까지 보냅니다.
  - problem 어휘는 `missing`/`invalid_value`/`not_allowed`/`out_of_range`입니다.
  - 기존 필드명에 `workflow`가 있습니다(`role-routing.mjs:213`, `role-bridge.mjs:163`).

## 4. 설계

### 4.1 명령별 `--workflow` 규칙

| 명령 | `--workflow` | 생략 시 결과 `workflowId` |
|---|---|---|
| `routing-status` | 선택 | `null` |
| `cleanup-dispatches` | 선택 | `null` |
| `prepare-dispatch`, `run-dispatch`, `observe`, `resume`, `cancel` | 필수 | (거부, `null`) |

- 선택 명령에서 값을 주면 같은 정규식으로 검증하고, 유효하면 결과에 그대로 돌려줍니다.
- `--cwd`와 `--input -`은 모든 routing 명령에서 계속 필수입니다.

### 4.2 처리 순서 (routing 명령)

1. `handoff-record` 분기, 명령 이름 확인, 비 routing 경로는 지금과 같습니다.
2. `ARC_BRIDGE_CHILD` 차단은 지금 위치와 응답 그대로 옵션 검사보다 먼저 합니다(`command.mjs:54`).
3. 옵션은 지금처럼 2개씩 짝지어 읽습니다. 다만 예외를 던지지 않고 문제를 순서대로 모읍니다(4.4).
4. 파싱이 끝나면 다음 순서로 검사하고 문제를 덧붙입니다.
   - `--cwd`: 없거나 절대·정규화 경로가 아님
   - `--workflow`: 필수 명령인데 없음, 또는 값이 있는데 형식이 틀림
   - `--input`: 없거나 `-`가 아님
5. 문제가 하나라도 있으면 stdin을 읽지 않고 4.5의 거부 응답을 쓰고 exit 2로 끝냅니다.
6. stdin을 읽습니다. 읽기에 실패하면 예외이므로 8번으로 갑니다.
7. JSON 파싱과 객체 여부를 검사합니다.
   - `cleanup-dispatches`가 아닌 명령: 파싱에 실패하거나 결과가 객체가 아니면(배열, 원시값, `null` 포함) `[{field:'input', problem:'invalid_value', expected:'one JSON object on stdin'}]`로 거부하고 exit 2로 끝냅니다.
   - `cleanup-dispatches`: 지금 동작을 유지합니다. SyntaxError면 `input`을 `undefined`로 넘기고, `cleanupDispatches`가 `invalid_request`(`invalidFields` 없음)로 거부합니다.
8. 이후 키 검증과 명령 실행은 지금과 같습니다.
   - 실행 중 예외(stdin 읽기 실패 포함)는 `hold`/`activation_unverified`, exit 1을 유지합니다.
   - 이 응답의 `workflowId`는 4.5 규칙을 따릅니다.
   - 메시지는 `'Verify the active configuration and installed markers.'`로 바꿉니다. 요청 오류는 더 이상 이 경로로 오지 않기 때문입니다.

비 routing 명령의 코드 경로는 그대로 둡니다. `Invalid workflow option`, `Invalid workflow ID` 같은 예외는 계속 `cooperative.error`, exit 1입니다.

### 4.3 오류 분류

| 상황 | 결과 |
|---|---|
| 모르는 옵션, 값 누락, 중복 옵션 | `invalid_request`, exit 2, `invalidFields` |
| `--cwd` 누락, 상대 경로, 정규화되지 않은 경로 | 같음 |
| `--workflow` 누락(필수 명령), 형식 오류(모든 routing 명령) | 같음 |
| `--input` 누락 또는 `-`가 아님 | 같음 |
| stdin JSON 파싱 실패, 비객체 입력(cleanup 제외) | 같음 (`input` 필드) |
| cleanup의 JSON 오류, 본문 키·값 오류 | 지금 유지: `invalid_request`, exit 2, `invalidFields` 없음 |
| stdin 읽기 실패, 실행 중 예외 | 지금 유지: `hold`/`activation_unverified`, exit 1 |

### 4.4 `invalidFields` 표기

| 문제 | `field` | `problem` | `expected` |
|---|---|---|---|
| 모르는 옵션(`--`로 시작) | `--`를 뗀 이름. `/^[A-Za-z][A-Za-z0-9_.]{0,63}$/`에 맞지 않으면 `<unrecognized option>` | `not_allowed` | `option not accepted by this command` |
| 모르는 옵션(`--`로 시작하지 않음) | `<unrecognized option>` | `not_allowed` | `option not accepted by this command` |
| 알려진 옵션의 값 누락 | `cwd`/`workflow`/`input` | `missing` | `option value` |
| 알려진 옵션의 중복 | 같음 | `invalid_value` | `specified once` |
| `--cwd` 없음 | `cwd` | `missing` | `absolute normalized path` |
| `--cwd`가 상대 경로이거나 정규화되지 않음 | `cwd` | `invalid_value` | `absolute normalized path` |
| `--workflow` 없음(필수 명령) | `workflow` | `missing` | `workflow ID` |
| `--workflow` 형식 오류 | `workflow` | `invalid_value` | `workflow ID` |
| `--input` 없음 | `input` | `missing` | `-` |
| `--input` 값이 `-`가 아님 | `input` | `invalid_value` | `-` |
| stdin이 JSON 객체 하나가 아님 | `input` | `invalid_value` | `one JSON object on stdin` |

- 문제는 먼저 인자 순서대로 모으고, 그다음 4.2-4의 검사 순서대로 덧붙입니다.
- `compactInvalidFields`를 거치므로 필드마다 첫 문제만 남고 최대 32개입니다. 예를 들어 `--cwd`가 중복되면서 상대 경로이면 `invalid_value`/`specified once` 하나만 보고됩니다.
- 옵션 문제와 stdin 문제는 함께 나오지 않습니다. stdin은 옵션이 모두 유효할 때만 읽기 때문입니다.

### 4.5 응답 형식과 exit code

- 옵션·stdin 거부 응답은 `{workflowId: W, ...invalidRoutingRequest({}, problems)}`이고 exit 2입니다.
  - `hostPlatform`·`executionEnvironment`는 `null`입니다. 옵션 단계에서는 stdin을 읽지 않고, stdin 단계에서는 입력이 객체가 아니어서 값을 꺼낼 수 없기 때문입니다.
- `W`는 `--workflow`의 첫 값이 형식 검사를 통과하면 그 값이고, 그렇지 않으면 `null`입니다. 실행 중 예외 응답(4.2-8)에도 같은 규칙을 씁니다.
- 정상 경로의 응답 형식과 exit code(allow 0, deny 2, hold 3)는 바뀌지 않습니다.

### 4.6 문서 변경

**`shared/skill/references/coordination-common.md` 94행 단락**

pin된 두 문장은 한 글자도 바꾸지 않습니다.
- "Invoke `$ARC_RUNTIME_ENTRY` … with one JSON object on stdin."
- "Every input is validated against an exact key set; a missing or unknown key is denied with `invalid_request`."

두 번째 문장 바로 뒤에 다음 문장을 추가합니다.

> `routing-status` and `cleanup-dispatches` also run without `--workflow`; the result then reports `workflowId` as `null`. Every other routing command requires `--workflow`. A malformed command line (an unknown, repeated or valueless option, a missing or non-absolute `--cwd`, a missing or malformed `--workflow` where required, or `--input` other than `-`) or stdin that is not one JSON object is denied with `invalid_request` and `invalidFields` (exit 2); `cleanup-dispatches` reports stdin and key errors with `invalid_request` alone.

**같은 파일 100행(절차 1단계)**

"`routing-status` with `hostPlatform`, `executionEnvironment`." 뒤에 다음 문장을 추가합니다.

> `--workflow` may be omitted, for example before a workflow exists.

**`docs/harness-operation.md` 134행 끝에 추가**

> `routing-status` also runs without `--workflow`, for example before a workflow exists; its result then reports `workflowId` as `null`.

**`docs/harness-operation-ko.md` 134행 끝에 추가**

> workflow가 아직 없을 때처럼 `--workflow` 없이도 `routing-status`를 실행할 수 있으며, 이때 결과의 `workflowId`는 `null`입니다.

**`docs/harness-operation.md` 431행**

명령 예시 `cleanup-dispatches --cwd <worktree> --workflow <id> --input -`를 `cleanup-dispatches --cwd <worktree> --input -`로 바꾸고, 그 문장 뒤에 다음 문장을 추가합니다.

> `--workflow` is optional because cleanup spans workflows.

**`docs/harness-operation-ko.md` 431행**

같은 명령 예시를 같은 방식으로 바꾸고, 다음 문장을 추가합니다.

> 정리는 workflow를 가리지 않으므로 `--workflow`는 선택입니다.

### 4.7 생성물

- `shared/skill/runtime/command.mjs`는 `node scripts/update-runtime-assets.mjs`로 다시 생성하고, `--check`로 drift가 없는지 확인합니다.
- `MANIFEST.sha256`에는 다음 세 파일의 해시가 들어 있으므로 `node scripts/update-manifest.mjs`로 다시 생성하고 `npm run check:manifest`로 확인합니다.
  - `lib/runtime/command.mjs`(158행)
  - `shared/skill/references/coordination-common.md`(244행)
  - `shared/skill/runtime/command.mjs`(270행)
- `tests/node/fixtures/installed-layout-golden.json`은 설치 레이아웃 16개마다 `skills/arc/runtime/command.mjs`와 `skills/arc/references/coordination-common.md`의 해시를 고정합니다. 그래서 `node tests/node/fixtures/installed-layout.mjs --diff`로 바뀐 줄이 두 파일 항목뿐인지 확인한 뒤 `--write`로 다시 생성합니다. 이 golden 파일은 `MANIFEST.sha256` 대상이 아닙니다.
- `tests/node/runtime-versions.test.mjs:11`의 `baselineHash`는 협조 런타임 모듈 전체(`COOPERATIVE_RUNTIME_MODULES` 순서)를 이어 붙인 바이트의 SHA-256을 고정합니다. 따라서 `command.mjs`를 바꾸면 이 한 줄을 새 해시로 바꿉니다. `historicalRuntimeHash`, `previousRuntimeHash`, 런타임 라벨 `cooperative-9`는 바꾸지 않습니다(R2).

## 5. 파일·계약 변경/무변경

**변경**

| 파일·계약 | 내용 |
|---|---|
| `lib/runtime/command.mjs` | 4.1–4.5 구현: routing 옵션 검증 분리, 명령별 `--workflow` 규칙, catch 범위 축소, 메시지 변경 |
| `shared/skill/runtime/command.mjs` | 생성 사본 재생성(4.7) |
| `MANIFEST.sha256` | 해시 재생성(4.7) |
| `tests/node/fixtures/installed-layout-golden.json` | 설치 레이아웃 해시 golden 재생성(4.7, R1) |
| `tests/node/runtime-versions.test.mjs` | 11행 `baselineHash`를 새 런타임 해시로 변경(4.7, R2) |
| `shared/skill/references/coordination-common.md` | 94행 단락과 100행에 문장 추가(4.6) |
| `docs/harness-operation.md` | 134행 문장 추가, 431행 명령 예시와 문장 변경(4.6) |
| `docs/harness-operation-ko.md` | 같은 위치의 한글판(4.6) |
| `tests/node/role-routing-dispatch.test.mjs` | AC1, AC3, AC4(routing-status 쪽) 테스트 추가 |
| `tests/node/role-bridge-run.test.mjs` | AC3(run-dispatch/observe/resume/cancel), AC4, AC5 테스트 추가 |
| `tests/node/role-dispatch-cleanup.test.mjs` | AC2, AC4(cleanup 쪽), AC5(cleanup JSON) 테스트 추가 |
| CLI 계약 | `--workflow` 필수 여부(4.1), 오류 응답 형식과 exit code(4.3–4.5), 실행 오류 메시지 문구 |

**무변경**

| 파일·계약 | 이유 |
|---|---|
| `lib/runtime/role-routing.mjs`, `lib/runtime/role-bridge.mjs` | `invalidRoutingRequest`, `compactInvalidFields`, workflow 대조를 그대로 재사용합니다 |
| `lib/runtime/scope.mjs` | 정규식과 `validateWorkflowId`를 그대로 씁니다(비 routing 경로 포함) |
| `lib/runtime/cli.mjs` | argv를 그대로 넘기고 exit code만 반영합니다 |
| `lib/runtime/role-dispatch-policy.mjs` | 안내 문구에 `--workflow` 형식이 없습니다 |
| `lib/installer/runtime-assets.mjs` | 런타임 모듈을 추가하거나 삭제하지 않습니다 |
| `lib/management/workflow.mjs` | 항상 `--workflow`를 넘기므로 호환됩니다(C4) |
| `lib/tui/app.mjs` | `cancel` 안내에는 `--workflow`가 계속 필요하므로 지금 문구가 맞습니다 |
| `shared/skill/references/handoff-common.md:144`, `planning-common.md:278` | 비 routing workflow 명령의 형식입니다 |
| `claude/skill`, `codex/skill` 등 플랫폼별 `coordination.md` | 공통 원본을 합성해 쓰므로 원본만 고칩니다 |
| `tests/node/fixtures/rule-pins.json` | pin 문장을 유지하므로 부분 문자열 비교가 통과합니다(C1) |
| `tests/node/fixtures/instruction-contracts.json` | `command.mjs`와 `coordination-common.md`가 목록에 없습니다 |
| `tests/node/runtime-cli.test.mjs` | 비 routing 동작이 바뀌지 않습니다. 회귀 확인용으로만 실행합니다 |
| `tests/node/plan.test.mjs`(`renderingBaseline`) | 두 파일을 바꿔도 digest가 그대로임을 저장소 사본 실험으로 확인했습니다(2026-12-03, 71 pass) |
| 설치본 `~/.claude/skills/arc` 등 | 범위 밖입니다(J7) |

## 6. 수용 기준

- **AC1** `routing-status`를 `--workflow` 없이 실행하는 경우
  - 유효한 routing fixture에서 `routing-status --cwd <abs> --input -`을 실행합니다.
  - exit 0, `decision:'allow'`, `workflowId:null`이고, `revision`이 fixture revision과 같으며, lease가 생기지 않습니다.
  - `--workflow wf-1`을 주면 지금처럼 `workflowId:'wf-1'`입니다.
- **AC2** `cleanup-dispatches`를 `--workflow` 없이 실행하는 경우
  - 같은 입력으로 `--workflow`를 줄 때와 `decision`, `cleaned`, `skipped`, exit code가 같습니다.
  - 다른 것은 `workflowId`(`null` 대 `'wf-1'`)뿐입니다.
- **AC3** 필수 명령에서 `--workflow`가 없거나 틀린 경우
  - `prepare-dispatch`, `run-dispatch`, `observe`, `resume`, `cancel`을 각각 `--workflow` 없이 실행합니다.
  - exit 2, `decision:'deny'`, reason 코드 `['invalid_request']`입니다.
  - `invalidFields`에 `{field:'workflow', problem:'missing', expected:'workflow ID'}`가 들어 있습니다.
  - `workflowId:null`이고 lease 수는 그대로입니다.
  - `--workflow ../x`를 주면 `problem:'invalid_value'`입니다. 형식 오류 검사는 `routing-status`와 `cleanup-dispatches`에도 적용됩니다.
- **AC4** routing 명령의 옵션 오류는 모두 exit 2, `invalid_request`이고, 경우별로 다음 필드와 문제가 나옵니다.

  | 호출 | 결과 |
  |---|---|
  | `--cwd`가 상대 경로 | `cwd`/`invalid_value` |
  | `--cwd` 없음 | `cwd`/`missing` |
  | `--foo v` | `foo`/`not_allowed` |
  | `bar v` | `<unrecognized option>`/`not_allowed` |
  | `--cwd`를 두 번 | `cwd`/`invalid_value`/`specified once` |
  | 맨 끝 `--input`에 값이 없음 | `input`/`missing`/`option value` |
  | `--input file` | `input`/`invalid_value`/`-` |

  - 한 호출에 오류가 여러 개면 모두 보고합니다(필드마다 하나).
  - 이때 `io.input`에는 접근하지 않습니다(getter로 확인).
  - `routing-status`와 `cleanup-dispatches`에도 같은 방식으로 적용됩니다.
- **AC5** stdin 형식 오류
  - cleanup이 아닌 routing 명령에서 stdin이 `{`, `[]`, `1`, `null`이면 각각 exit 2, `input`/`invalid_value`/`one JSON object on stdin`입니다.
  - `cleanup-dispatches`의 stdin `{`는 지금처럼 exit 2, `invalid_request`이고 `invalidFields` 키가 없습니다.
- **AC6** 실행 오류
  - 옵션은 유효한데 stdin 읽기가 실패하면(`io.input` getter가 예외를 던지는 경우) `hold`, reason `activation_unverified`, exit 1입니다.
  - 메시지는 `'Verify the active configuration and installed markers.'`이고, `workflowId`는 검증된 값(없으면 `null`)입니다.
- **AC7** 비 routing 동작은 바뀌지 않습니다.
  - `tests/node/runtime-cli.test.mjs`의 기존 사례가 그대로 통과합니다(예: `status --cwd relative --workflow x`는 exit 1).
  - `ARC_BRIDGE_CHILD` 차단 테스트(`role-bridge-run.test.mjs:1685` 부근)가 그대로 통과합니다.
  - 기존 routing 테스트의 단언(예: `role-routing-dispatch.test.mjs:1209-1232`, `role-bridge-run.test.mjs:774-780`)이 그대로 통과합니다.
  - 예외: 옛 오분류(옵션·입력 오류를 exit 1 `activation_unverified`로 처리한 것)를 단언하는 기존 테스트가 있다면, 이 spec의 새 계약으로 고칩니다. 그런 테스트를 고쳤다면 결과 보고에 파일과 행을 적습니다(BC2).
- **AC8** 다음 검사가 모두 통과하고 문서가 4.6과 일치합니다.
  - `node scripts/update-runtime-assets.mjs --check`
  - `npm run check:manifest`
  - `npm test`(rule-pins 테스트 포함)

## 7. 검증 방법

1. 대상 테스트를 실행합니다.
   `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/runtime-cli.test.mjs tests/node/rule-pins.test.mjs`
2. 생성물을 확인합니다: `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`.
3. 전체 테스트를 실행합니다: `npm test`(`node tests/node/run-suites.mjs`).
4. 참고 확인(수용 기준 아님)
   - 저장소 런타임으로 다음을 실행합니다.
     `echo '{"hostPlatform":"claude","executionEnvironment":"claude-cli"}' | node lib/runtime/cli.mjs routing-status --cwd "$PWD" --input -`
   - 옵션 단계를 통과해야 합니다. 즉 exit 1이 아니라 `routingStatus`의 결과(exit 0 또는 3)가 나와야 합니다.
   - 워크트리 런타임은 설치본과 바이트가 달라서 `hold`/`activation_unverified`(exit 3)가 나올 수 있습니다(`harness-operation.md:490`). 이것은 옵션 오류가 아닙니다.
   - 설치본에서 실제로 재현해 보는 확인은, 사용자 승인을 받아 설치본을 갱신하고 Configure를 거친 뒤에 합니다(J7).

## 8. 빌더에게 남긴 것

- `command.mjs` 안의 함수 분리 방식과 이름. 단, 비 routing 경로의 동작과 오류 문구는 바꾸지 않습니다.
- 테스트 helper를 확장하는 방식
  - 지금 helper는 `--workflow wf-1`을 고정해서 넘깁니다(`role-routing-dispatch.test.mjs:1105`, `role-bridge-run.test.mjs:543`, `role-dispatch-cleanup.test.mjs:27`).
  - 인자를 지정할 수 있게 넓힐지, `runWorkflowCommand`를 직접 호출할지는 빌더가 정합니다.
- AC4·AC5 테스트를 5절의 세 파일 중 어디에 둘지 세부 배치

## 9. 결정 기록

각 항목은 결정, 선택, 기각한 대안과 이유, 결과·영향 순서로 적습니다.

**U1. `routing-status`의 `--workflow` (사용자 결정, 2026-12-03)**
- 선택: 선택 옵션으로 바꾸고, 생략하면 `workflowId:null`입니다.
- 기각: 필수 유지. workflowId를 쓰지 않는 명령인데, workflow가 생기기 전의 확인을 막습니다.
- 영향: 4.1, AC1.

**U2. 옵션 오류 보고 (사용자 결정, 2026-12-03)**
- 선택: `invalid_request` + `invalidFields`.
- 기각: 지금의 `activation_unverified`. 원인 정보를 버리고, 설정 문제로 오인하게 합니다.
- 영향: 4.3–4.5, AC3–AC5.

**U3. 문서 정합 범위 (사용자 결정, 2026-12-03)**
- 선택: `coordination-common.md`와 `harness-operation*.md`.
- 기각: 코드만 변경. 스킬 안내와 실제 동작이 어긋납니다.
- 영향: 4.6.

**U4. `cleanup-dispatches`의 `--workflow` (사용자 결정, 원문 "B로 진행")**
- 선택: B, 선택 옵션.
- 기각: A(routing-status만). cleanup은 모든 workflow를 대상으로 하므로 의미 없는 ID를 요구하게 되고, 그 workflow만 정리된다는 오해를 남깁니다.
- 영향: 4.1, AC2, `harness-operation*.md:431`.

**U5. 수준 (사용자 결정, 원문 "Architectural 수준 변경 승인")**
- 선택: Architectural.
- 기각: Scoped/Planned. CLI 공개 인터페이스 변경(A2)에 해당합니다.
- 영향: spec → spec 승인 → plan → plan 승인.

**J1. 나머지 5개 명령의 `--workflow` (작성자 판단)**
- 선택: 필수 유지.
- 기각: 모두 선택 옵션으로 변경. lease 소유권 대조(`role-bridge.mjs:86` 등, `role-routing.mjs:480`)가 workflowId에 의존합니다.
- 영향: AC3.

**J2. 옵션 오류의 decision과 exit code (작성자 판단)**
- 선택: `deny`, exit 2.
- 기각: `hold`(exit 3)나 exit 1. 문서의 "deny 2"와 bridge-child 거부(`command.mjs:54`)에 맞지 않고, 다시 시도한다고 풀리는 상태도 아닙니다.
- 영향: 호출자는 exit 1을 실행 오류로만 해석할 수 있습니다.

**J3. 오류 분류 경계 (작성자 판단)**
- 선택: 요청이 잘못 만들어진 경우만 `invalid_request`로 보냅니다. stdin 읽기 실패와 실행 중 예외는 `activation_unverified`를 유지합니다.
- 기각: 모든 예외를 `invalid_request`로 처리. 진짜 실행 오류를 숨기게 되어 반목표에 해당합니다.
- 영향: 4.3, AC6.

**J4. `invalidFields` 어휘 (작성자 판단)**
- 선택:
  - 필드명은 `workflow`/`cwd`/`input`이고, problem은 기존 어휘를 재사용합니다.
  - 중복은 `invalid_value`/`specified once`로 표기합니다.
  - 문제를 모두 모아 보고하고, 옵션 오류가 있으면 stdin을 읽지 않습니다.
- 기각:
  - 새 problem 값(`duplicate`): 호출자가 알아야 할 어휘가 늘어납니다.
  - 첫 오류만 보고: 고쳐서 다시 호출하는 일이 여러 번 생깁니다.
  - 옵션 오류가 있어도 stdin 읽기: `--input`이 `-`가 아니면 읽다가 멈출 수 있습니다.
- 영향: 4.4, AC4.

**J5. 선택 명령에 `--workflow`를 준 경우 (작성자 판단)**
- 선택: 형식을 검증하고 결과에 그대로 돌려줍니다.
- 기각: 값을 무시. 기존 단언(`role-routing-dispatch.test.mjs:1215`)과 호출자의 기대가 깨지고, 잘못된 값이 조용히 통과합니다.
- 영향: AC1, AC2, AC3.

**J6. 비 routing 명령과 `handoff-record` (작성자 판단)**
- 선택: 바꾸지 않습니다.
- 기각: 같은 방식으로 정리. 사용자 범위 밖이고, `cooperative.error` 계약을 바꾸게 됩니다.
- 영향: AC7.

**J7. 설치본 갱신 (작성자 판단)**
- 선택: 범위 밖으로 둡니다.
- 기각: 함께 포함. 설치본 갱신과 Configure 적용에는 별도 사용자 승인이 필요합니다(`harness-operation.md:490`).
- 영향: 실제 재현 확인은 수용 기준과 분리합니다(7절 4번).

**J8. pin된 문서 문장 (작성자 판단)**
- 선택: 그대로 두고, 그 뒤에 새 문장을 추가합니다.
- 기각: 명령 형식 문장을 `[--workflow <workflow ID>]`로 고치기. pin(`rule-pins.json:10219`)을 수정해야 하고, 필수인 명령이 더 많으므로 지금 기본 형식이 맞습니다.
- 영향: `rule-pins.json` 무변경(C1).

**A1. bridge child 차단 순서 (이미 답해짐)**
- 선택: 지금처럼 옵션 검사보다 먼저 합니다.
- 기각: 옵션 검사를 먼저. bridge child가 routing을 직접 실행하지 못하게 하는 경계가 옵션 형식보다 우선입니다.
- 영향: AC7.

**A2. cleanup 본문 오류 보고 (이미 답해짐)**
- 선택: `invalidFields` 없이 유지합니다.
- 기각: `invalidFields` 추가. 기존 테스트(`role-bridge-run.test.mjs:779-780`)와 `validCleanupInput`의 단일 판정 설계를 바꾸게 되고, 사용자 범위(옵션 오류) 밖입니다.
- 영향: 4.3, AC5.

**S1. 실행 오류 메시지 문구 (spec 단계 작성자 판단, 결과물 결정 아님)**
- 선택: `'Verify the active configuration and installed markers.'`
- 기각: 지금 문구 유지. "Provide a valid routing request"는 요청 오류가 더 이상 이 경로로 오지 않으므로 오해를 부릅니다. 이 문구를 단언하는 테스트는 없습니다(저장소 검색 기준으로 `command.mjs`와 그 생성 사본에만 있음).
- 영향: AC6.

**S2. 실행 오류 응답의 `workflowId` (spec 단계 작성자 판단)**
- 선택: 검증된 값, 없으면 `null`.
- 기각: 항상 `null`. 정상 응답(`{workflowId, ...result}`)과 맞지 않습니다.
- 영향: AC6.

**S3. 테스트 배치 (spec 단계 작성자 판단)**
- 선택: 기존 세 파일에 추가하고 새 테스트 파일은 만들지 않습니다.
- 기각: 새 파일. 기존 fixture와 helper를 재사용하는 편이 변경이 작습니다.
- 영향: 5절 변경 목록.

**S4. MANIFEST 재생성 (열린 확인 C2의 결과)**
- 선택: `MANIFEST.sha256`을 변경 목록에 추가합니다.
- 기각: 없음. 해시 대상 파일이 바뀌므로 반드시 필요합니다.
- 영향: 4.7, AC8.

**BC1. MANIFEST의 `lib/runtime/command.mjs` 항목 (builder check, 이미 답해짐 → 문서 반영)**
- 판단: `MANIFEST.sha256` 158행에 `lib/runtime/command.mjs`가 있음을 확인했습니다. 초안의 "목록에 있으면"이라는 조건부 표현을 확정 표현으로 바꿨습니다(4.7).

**BC2. 옛 오분류를 단언하는 기존 테스트 (builder check, minor, Orchestrator 판단)**
- 판단: 이런 테스트가 있으면 새 계약으로 고치고, 고친 파일과 행을 결과 보고에 적습니다(AC7 예외).
- 이유: AC7의 "기존 단언 그대로 통과"와 AC3–AC5의 새 계약이 겹칠 수 있습니다. 결과물을 바꾸는 것은 아니고, 구현자가 추측하지 않게 정해 둡니다.

**R1. 설치 레이아웃 golden 추가 (plan 단계 개정, Orchestrator, 개정 승인 대기)**
- 결정: `tests/node/fixtures/installed-layout-golden.json`을 변경 목록과 4.7에 추가합니다.
- 기각: 무변경. 이 golden은 바뀌는 두 파일의 해시를 고정하므로, 다시 생성하지 않으면 AC8의 `npm test`가 실패합니다.
- 이유: Planner가 처음 찾아냈고 Orchestrator가 확인했습니다(각 16항목). 같은 확인에서 `plan.test.mjs`는 영향이 없음을 실험으로 밝혔습니다.
- 영향: 4.7, 5절. 새 제품 결정은 아니며, 생성물 목록만 바뀝니다.

**R2. 런타임 해시 고정 테스트 추가 (실행 중 개정, 사용자 승인 2026-12-03)**
- 결정: `tests/node/runtime-versions.test.mjs`를 변경 목록과 4.7에 추가하고, 11행 `baselineHash`만 새 값으로 바꿉니다.
- 기각: 무변경. 이 테스트는 런타임 모듈 전체의 해시를 고정하므로, 바꾸지 않으면 AC8의 `npm test`가 실패합니다. 최종 Tester가 `ad4405f5` 기준선과 비교해 이번 변경 때문에 생긴 실패 3건으로 확인했습니다.
- 이유: spec 단계의 소비자 검토가 이 파일을 놓쳤습니다. 이전 런타임 변경(`c97fa710` 등)도 같은 줄만 바꿨습니다.
- 영향: 4.7, 5절, plan 후속 task T3. 새 제품 결정은 아닙니다.

builder check: 수행했습니다(2026-12-03, Orchestrator). 공유 CLI 계약과 문서가 여러 부분에 걸쳐 있기 때문입니다. 사용자 결정이 필요한 항목은 남지 않았고, BC1(문서 반영)과 BC2(minor)를 기록했습니다.
