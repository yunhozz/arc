# ARC MCP 응답 요약·입력 안내와 읽기량 절감 설계

- 상태: 사용자 승인(2026-12-17)
- 날짜: 2026-12-17
- 깊이: Architectural (A2: 공개 MCP 도구의 인자와 안내 스키마 변경)
- source: `/Users/ma-24-007/Desktop/workspace/arc`, `master`, `28215ce270da13f7db2d580bf90f3435c27e46ef`
- target: 같은 체크아웃의 새 브랜치 `fix/mcp-token-usage`(source와 같은 HEAD에서 생성됨)
- 계획 문서(예정): `docs/superpowers/plans/2026-12-17-arc-mcp-view-and-input-schema.md`

## 1. 목적과 범위

### 1.1 목적

1. MCP를 기본 경로로 유지하면서, 큰 상태를 동시에 여러 개 조회하는 경우의 대기 시간을 줄인다.
2. `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record`의 기본 응답에서 큰 값을 뺀다.
3. 도구 목록만 보고 명령별 입력 필드를 알 수 있게 한다.
4. 메인 세션과 서브에이전트가 파일을 필요 이상으로 읽는 양을 줄인다.
5. 메인 세션의 모델 호출 수와 다시 받는 초안의 양을 줄인다(7A절).

### 1.2 하는 일

| ID | 내용 |
|---|---|
| S1 | `coordination-common.md`의 경로 규칙 1에 CLI 예외를 추가한다 |
| S2 | `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record`에 `view`(`summary` 기본, `full`)를 추가한다 |
| S3 | `input`이 있는 도구 19개의 안내 스키마를 최상위 필드까지 구체화하고 크기 변화를 측정한다 |
| S4 | 검색 먼저, 전체 읽기, 재읽기, 범위 없는 brief의 처리 기준을 메인 세션과 전문 역할에 추가한다 |
| S5 | 메인 세션에 호출 묶기와 초안의 부분 수정 규칙을 추가한다 |

### 1.3 하지 않는 일

- CLI 출력, 런타임 판정, 저장 형식을 바꾸지 않는다.
- `arc_status`, `arc_init`, 라우팅 도구, handoff 도구, 관리 도구의 응답을 바꾸지 않는다.
- ARC 문서를 나누거나 기존 문장을 압축하지 않는다.
- `brainstorming.md`와 `writing-plans.md`를 고치지 않는다.
- 패키지 버전 변경, 배포, 사용자 환경 설치는 포함하지 않는다.

## 2. 현재 동작과 근거

- MCP 서버는 도구마다 스키마 하나로 안내와 호출 검사를 함께 한다(`src/mcp/server.mts:190-211`). `input`은 모두 `{type: 'object'}`다(`src/mcp/tools.mts:110-122`, `src/mcp/management.mts:53-87`).
- `fastmcp` 어댑터는 안내용 `jsonSchema.input()`과 검사용 `validate`를 따로 갖는다(`vendor/fastmcp/fastmcp.mjs:88292-88307`). 호출은 `validate`만 쓴다(`:89992-90006`).
- 검사에서 걸리면 런타임에 닿기 전에 `isError: true`가 된다. 규칙 3은 이때 같은 명령을 CLI로 한 번 다시 실행하게 한다(`coordination-common.md:114`).
- `view`는 `arc_status`에만 있다(`tools.mts:120`, `:364`).
- `prepare`, `result`, `reconcile`, `record`는 한 함수에서 결정을 만들고, 상태에 반영해 저장한 뒤, 같은 결정을 돌려준다(`src/runtime/cooperative.mts:185-298`).
- 같은 `requestId`로 다시 요청하면 저장된 결정이 아니라 `cooperative.replay` hold가 온다(`cooperative.mts:76-77`). 생략한 값은 같은 요청을 `full`로 보내도 되찾을 수 없다.
- 일부 hold는 구체적인 원인이 `proposedTransition`에만 있다.
  - 검사 실패: `src/runtime/verification.mts:256`
  - 커밋 불일치의 관측값: `src/runtime/acceptance.mts:123-132`
  - allow 결정을 hold로 덮을 때 `reason`이 없는 경우: `cooperative.mts:195-198`
- 런타임 모듈의 바이트가 바뀌면 `runtimeHash`가 바뀐다(`src/runtime/bootstrap.mts:21-25`). 진행 중인 워크플로가 버전 hold를 만날 수 있으므로 `src/runtime/**`는 건드리지 않는다.

응답에서 `proposedTransition`이 차지하는 비중:

| 도구 | 비중 | 출처 |
|---|---|---|
| `arc_prepare` | 86% | 사용자 제공 |
| `arc_result` | 77% | 사용자 제공 |
| `arc_reconcile` | 85%(127,808자 중 108,677자, 37회 모두 allow) | Orchestrator가 과거 메인 세션 기록에서 집계 |
| `arc_record` | 73%(114,014자 중 82,766자, 99회) | 같음. 응답은 allow 70회, hold 11회, 해석되지 않은 기록 18회 |

## 3. 접근과 선택

### 3.1 입력 안내의 강도

| 안 | 내용 | 결과 |
|---|---|---|
| **A (사용자 선택)** | 안내는 자세히, 검사는 지금처럼 | 지금의 오류 응답을 유지한다. 안내와 판정의 어긋남을 테스트로 막아야 한다 |
| B | 안내와 검사를 모두 엄격하게 | 오류가 `isError`로 바뀌고 CLI 재실행을 부른다 |
| C | 이름과 설명만 | 필수 여부와 타입을 구조로 전달하지 못한다 |

### 3.2 토큰 절감 방법

| 안 | 내용 | 결과 |
|---|---|---|
| **가 (사용자 선택, 메인 세션 포함)** | 읽는 양 줄이기 | 큰 몫인 파일 읽기를 다룬다. 기존 규칙 문장을 지우지 않는다 |
| 나 | 큰 ARC 문서 나누기 | 설치 목록과 링크까지 바뀌고, 떼어 낸 절을 놓칠 수 있다 |
| 다 | 문장 압축 | 문장마다 의미 보존 검토가 필요하고 절감 폭이 작다 |

## 4. S1: CLI 예외 규칙

### 4.1 규칙 문안

`shared/skill/references/coordination-common.md:112`(규칙 1)의 끝에 다음을 붙인다.

> Also use the CLI for `status` when you query several workflows with large state at the same time; in one measurement, four concurrent calls took 2.6 s over the CLI and 6.1 s over MCP. CLI `status` has no summary view, so filter its output to the fields you need, such as `decision`, `revision`, `ruleIds`, `reason`, `error` and `nextActions`, before reading it. A single or sequential `status` stays on MCP.

- 규칙 1 안에 넣으므로 `:110`의 "rules 1 and 2 are its only exceptions" 문장은 그대로 맞다. 이 문장은 `rule-pins.json:14932`에 고정돼 있다.
- 개수나 상태 크기의 기준값은 정하지 않는다. 측정값은 사용자가 준 4개 동시 조회 하나뿐이다.

### 4.2 사용 설명서 문안

`docs/harness-operation.md:151` 문단의 끝에 붙인다.

> It also uses the CLI to query `status` for several workflows with large state at the same time, and reads only the fields it needs from that output.

`docs/harness-operation-ko.md:151` 문단의 끝에 붙인다.

> 상태가 큰 워크플로 여러 개의 `status`를 동시에 조회할 때도 CLI를 사용하며, 출력에서 필요한 필드만 읽습니다.

## 5. S2: `view`

### 5.1 인자

- `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record`에 선택 인자 `view`를 추가한다. 값은 `summary`(기본)와 `full`이다.
- 네 도구에 같은 규칙을 적용한다.
- `view`는 `platform`, `cwd`와 같은 수준의 인자다. 런타임 명령과 `input`에는 전달하지 않는다.
- `arc_status`의 `view`는 그대로다. `view`가 있는 도구는 모두 5개이고, 나머지 15개는 지금처럼 `view`를 거부한다.

### 5.2 응답 모양

MCP 서버가 런타임 결과를 받은 뒤 `result`만 가공한다. `exitCode`는 바꾸지 않는다.

| 조건 | `result` |
|---|---|
| `view: "full"` | 런타임 결과 그대로. `view`와 `omitted`를 더하지 않는다 |
| summary, `decision`이 `allow`이고 `proposedTransition`이 null이 아님 | `proposedTransition`만 빼고 `view: "summary"`, `omitted: ["proposedTransition"]`을 더한다 |
| summary, 그 밖의 모든 런타임 결과(hold, deny, 오류, null 또는 없는 `proposedTransition`) | 기존 키와 값을 모두 유지하고 `view: "summary"`, `omitted: []`를 더한다 |
| 서버 오류(`serverError`) | 지금과 같다 |

예시: `check`를 prepare해 allow된 summary 응답

```json
{"exitCode": 0, "result": {
  "decision": "allow", "ruleIds": ["cooperative.verification"],
  "workflowId": "w1", "taskId": "T1", "requestId": "check-T1", "revision": 5,
  "coverage": {"enforcement": "cooperative", "provenance": "operator-attested", "nativeVerified": false},
  "requiredEvidence": [], "nextActions": [], "persisted": true, "expectedRevision": 4,
  "view": "summary", "omitted": ["proposedTransition"]
}}
```

### 5.3 `arc_record`의 기록 종류별 확인

`arc_record`도 규칙을 달리할 이유가 없다. 기록 종류마다 `proposedTransition`은 다르지만, allow이면 그 내용은 이미 저장 상태에 반영돼 있다(`cooperative.mts:240-275`).

| 기록 종류 | allow의 `proposedTransition` | 요약 결과 |
|---|---|---|
| 상태 전환을 제안하지 않는 기록(예: `note`, 일반 `approval`) | null | 그대로 두고 `omitted: []` |
| task 등록, finding | 등록한 task 또는 finding | 생략. `arc_status` summary의 `tasks`, `findings`에서 상태를 본다 |
| `assignment-end`, `assignment-discard`, `version-transition` | 입력한 값과 기록 정보 | 생략. 주요 값은 호출자가 보낸 입력이다 |
| `planner-*` | 전체 `plannerLedger`(`evaluate.mts:214-218`) | 생략. 단계와 호출이 쌓일수록 커지는 값이라 효과가 크다 |
| `target-preparation` | 대상 준비 의도, 체크포인트, 전환, 문서(`target-preparation.mts:58,72,83,92`) | 생략. 런타임이 관측한 fingerprint와 snapshot은 다음 요청의 입력으로 요구되지 않으며 런타임이 저장 상태로 비교한다 |

- `version-transition`에 필요한 `versionChange`는 hold 응답의 별도 키이므로(`evaluate.mts:143`) 이 변경의 영향을 받지 않는다.
- 결과가 불확실한 Planner 기록은 hold이면서 `plannerLedger`를 함께 돌려줄 수 있다(`evaluate.mts:218`, `cooperative.mts:241`). 공통 규칙대로 유지한다.

### 5.4 생략한 값을 쓰는 절차가 있는지

공유 문서와 4개 플랫폼 문서에 `proposedTransition`을 언급하는 곳은 없다. 절차가 쓰는 값은 다음과 같이 얻는다.

| 필요한 값 | 얻는 곳 | 근거 |
|---|---|---|
| 다음 요청의 `expectedRevision` | 응답의 `revision`. summary에 남는다 | `cooperative-cli.md:3` |
| `intentId` | 호출자가 정한 prepare의 `requestId` | `cooperative-cli.md:100`, `:188` |
| 배정 준비의 allow, `persisted: true`, 저장된 intent | 앞의 둘은 summary에 남는다. intent는 `arc_status` summary의 `state.intents[]` | `handoff-common.md:163`, `tools.mts:287` |
| 배정에 쓰는 저장된 task, 경로, correlation | 호출자가 prepare 입력으로 보낸 같은 값 | `handoff-common.md:163-164` |
| 커밋 OID | Orchestrator가 Git에서 관측해 입력으로 보낸 값 | `cooperative-cli.md:12`, `verification-common.md:166` |
| 커밋된 task와 OID, 갱신된 target | `arc_status` summary의 `state.commits[]`, `state.target` | `tools.mts:284-292` |
| 현재 fingerprint | `arc_status` summary의 `changeFingerprints` | `verification-common.md:133`, `tools.mts:307-309` |
| 문서 개정을 포함한 커밋의 `state.commits[].documents[].contentHash` | `arc_status` `view: "full"`. 지금도 summary에는 없다 | `handoff-common.md:164`, `tools.mts:291` |

- 따라서 allow에서 값을 빼도 문서에 적힌 절차는 그대로 수행할 수 있다.
- 문서 개정을 포함한 커밋을 조정할 때는 `arc_reconcile`을 처음부터 `view: "full"`로 호출하면 `arc_status` 전체를 읽지 않고도 문서 해시를 볼 수 있다. 커밋의 tree와 남은 경로 같은 관측 세부값도 같다.
- 이미 처리된 요청의 값은 `arc_status`의 `view: "full"`에서 `state.requests[].decision`으로 본다.

### 5.5 도구 설명

`full`은 그 `requestId`의 첫 호출에서만 의미가 있으므로 설명에 적는다. 네 도구의 설명은 첫 문장만 다르다.

| 도구 | 첫 문장 |
|---|---|
| `arc_prepare` | `Prepare a workflow operation.` |
| `arc_result` | `Record an operation result.` |
| `arc_reconcile` | `Reconcile an operation result with observed evidence.` |
| `arc_record` | `Record workflow evidence.` |

공통으로 이어지는 문장:

> Use view "summary" (default) to omit proposedTransition from allow results or "full" for the complete CLI result. A repeated requestId returns a replay hold, so request "full" on the first call.

## 6. S3: 입력 안내

### 6.1 안내와 검사의 분리

- **검사용**: `toolInputSchema(tool)`과 `MANAGEMENT_TOOLS[].inputSchema`. `input`은 계속 `{type: 'object'}`다. `view` 추가 외에는 바꾸지 않는다.
- **안내용**: 검사용 스키마에서 `properties.input`만 명령별 안내로 바꾼 스키마.
  - `tools.mts`: 도구 이름별 안내 `INPUT_GUIDES`와 `toolGuideSchema(tool)`을 둔다.
  - `management.mts`: 각 도구에 `inputGuide`를 둔다. 기존 `description`은 유지한다.
- `server.mts`는 검사용 어댑터의 `validate`를 쓰고, `jsonSchema.input()`과 `output()`만 안내용 스키마를 돌려주게 조합한다.

```ts
function toolParameters(check: object, guide: object) {
  return {'~standard': {
    ...jsonSchemaAdapter(check)['~standard'],
    jsonSchema: {input: () => guide, output: () => guide},
  }};
}
```

`tools/list`는 안내용을 내보내고 `tools/call`은 검사용만 쓴다.

### 6.2 작성 규칙

1. 런타임이 `allow`할 수 있는 입력을 안내가 막으면 안 된다.
2. 런타임이 언제나 hold하거나 deny하는 값과 모양은 안내하지 않는다.
3. `additionalProperties: false`는 런타임이 모르는 최상위 키를 거부하는 명령에만 쓴다.
4. 객체는 `{type: 'object'}`까지만 적는다. 배열은 항목의 타입까지 적는다.
5. `oneOf`, `anyOf`, `allOf`와 조건부 스키마를 쓰지 않는다. 조건은 짧은 `description`으로 적는다.

### 6.3 공통 타입 약어

| 약어 | 스키마 |
|---|---|
| 요청 ID | `{type: 'string', minLength: 1, maxLength: 128}` |
| 리비전 | `{type: 'integer', minimum: 0}` |
| 짧은 문자열 | `{type: 'string', minLength: 1, maxLength: 256}` |
| dispatch ID | `{type: 'string', minLength: 1, maxLength: 128}` |
| 문자열 | `{type: 'string', minLength: 1}` |
| 객체 | `{type: 'object'}` |
| 플랫폼 | enum `claude`, `codex`, `gemini`, `grok` |
| 실행 환경 | enum `codex-cli`, `codex-desktop`, `claude-cli`, `claude-desktop`, `gemini-cli`, `grok-cli` |

### 6.4 도구별 필드

`arc_status`에는 `input`이 없다. 아래 19개(워크플로 5, 라우팅 8, handoff 2, 관리 4)가 대상이다. "추가 키"가 거부이면 `additionalProperties: false`를 쓴다.

**워크플로 명령 5개** (근거: `src/runtime/cooperative-schema.mts:79-111`)

| 도구 | `view` | 필수 | 선택 | 추가 키 |
|---|---|---|---|---|
| `arc_init` | 없음 | `mode` enum `plan`, `actor` 객체, `selection` 객체 | `planningDepth` enum `Planned`, `Architectural` | 거부 |
| `arc_record` | 추가 | `requestId` 요청 ID, `expectedRevision` 리비전, `actor` 객체, `evidence` 객체 | 없음 | 거부 |
| `arc_reconcile` | 추가 | `requestId` 요청 ID, `expectedRevision` 리비전, `actor` 객체, `intentId` 문자열, `result` 객체 | 없음 | 거부 |
| `arc_prepare` | 추가 | `requestId` 요청 ID, `expectedRevision` 리비전, `actor` 객체, `operation` enum | `taskId` 문자열, `arguments` 객체 | 거부 |
| `arc_result` | 추가 | `arc_reconcile`과 같음 | 없음 | 거부 |

`view`는 `input` 안의 필드가 아니라 도구의 인자다.

- `arc_init.mode`: 스키마 검사는 `no-plan`과 `small-task`도 받지만 초기화가 언제나 `cooperative.unsupported`로 hold한다(`src/runtime/bootstrap.mts:31`).
- `arc_prepare.operation`: `check`, `review`, `assign-agent`, `accept`, `commit`, `planner-call`, `push`, `merge`, `deploy`, `publish`(`src/runtime/evaluate.mts:148-154`, `src/runtime/external.mts:5`, `src/runtime/verification.mts:213`). 다른 값은 hold된다.
- `arc_prepare.taskId`의 설명: `Omit for a final review.`(`verification.mts:221`)
- `arc_prepare.arguments`의 설명: `Operation-specific arguments.`
- `arc_result`의 `operation` 모양은 스키마 검사를 통과해도 언제나 `cooperative.unsupported`로 hold된다(`evaluate.mts:140`). 결과 진술 모양만 안내한다.

**라우팅 명령 8개** (필수·선택 키 근거: `src/runtime/command.mts:128`)

아래 8개는 모두 `hostPlatform`(플랫폼)과 `executionEnvironment`(실행 환경)가 필수이고 추가 키를 거부한다(실행 환경 근거: `src/runtime/platform-registry.mts:113,128,143,161`).

| 도구 | 추가 필수 | 선택 |
|---|---|---|
| `arc_routing_status` | 없음 | 없음 |
| `arc_prepare_dispatch` | `role` enum, `expectedRevision` 짧은 문자열, `requestId` 짧은 문자열, `taskId` 짧은 문자열 | `allowedPaths` 문자열 배열, `toolAccess` 객체, `planRef` 객체, `mode` enum, `finalScope` enum |
| `arc_run_dispatch` | `dispatchId` dispatch ID, `brief` `{type: 'string'}` | 없음 |
| `arc_observe` | `dispatchId` dispatch ID | `waitMs` 정수 0~600000, `event` enum, `nativeAgentId` 짧은 문자열 |
| `arc_resume` | `dispatchId` dispatch ID, `brief` `{type: 'string'}` | 없음 |
| `arc_cancel` | `dispatchId` dispatch ID | 없음 |
| `arc_cleanup_dispatches` | `approvalRef` 짧은 문자열, `dispatches` 객체 배열 1~20개 | 없음 |
| `arc_start_host_service` | `dispatchId` dispatch ID | 없음 |

- `role`: `arc_scouter`, `arc_architect`, `arc_planner`, `arc_implementer`, `arc_tester`, `arc_reviewer`(`src/runtime/role-routing-config.mts:6`)
- `mode`: `task`, `final`, `baseline`. `finalScope`: `initial`, `shard`, `recheck`(`src/runtime/role-routing.mts:39`, `:257`)
- 라우팅의 `expectedRevision`은 **문자열**이다(`role-routing.mts:236`). 워크플로 명령의 정수 리비전과 다르므로 설명에 `Routing revision string.`을 적는다.
- `event`: `started`, `completed`, `failed`, `cancelled`(`src/runtime/role-bridge.mts:28`, `:204`). `waitMs` 상한은 `src/runtime/role-dispatch-policy.mts:56`이다.
- `arc_cleanup_dispatches`는 `input` 자체를 생략할 수 있는 지금의 검사를 유지한다. 안내의 필수 필드는 `input`을 보낼 때의 필드다(`role-routing.mts:306-319`).

조건이 있는 필드의 설명:

| 필드 | `description` |
|---|---|
| `allowedPaths` | `Worktree-relative paths. Required for arc_implementer, optional for arc_tester, otherwise not allowed.` |
| `planRef` | `Required for arc_implementer only.` |
| `mode` | `Required for arc_tester only.` |
| `finalScope` | `Required for arc_tester with mode final only.` |
| `waitMs` | `Bridge dispatches only. Above the platform limit use the CLI.` |
| `event` | `Native dispatches only, where it is required.` |
| `nativeAgentId` | `Required with event started only.` |

**handoff 기록 명령 2개** (근거: `src/runtime/command.mts:39-47`)

| 도구 | 필수 | 선택 | 추가 키 |
|---|---|---|---|
| `arc_handoff_record_write` | `content` 문자열 | 없음 | 허용. `additionalProperties`를 적지 않는다 |
| `arc_handoff_record_save_revision` | `sourcePath`, `contentHash`, `name` 각각 `{type: 'string'}` | 없음 | 거부 |

**관리 도구 4개** (근거: `lib/management/mcp-api.mjs:64-70`, `lib/watch/snapshot.mjs:21-37`, `lib/management/configure-api.mjs:37-80`)

| 도구 | 필수 | 선택 | 추가 키 |
|---|---|---|---|
| `arc_system_status` | 없음 | `checkUpdate` boolean | 거부 |
| `arc_watch_events` | 없음 | `platforms` 플랫폼 배열, `tail` 정수 0~200, `since` `{type: 'string'}`, `verbose` boolean | 거부 |
| `arc_configure_preview` | `mode` enum `apply`, `reapply` | `hosts` 플랫폼 배열 1개 이상, `roles` 객체, `settings` 객체 | 거부 |
| `arc_configure_apply` | `mode` enum `apply`, `reapply`, `fingerprint` `{type: 'string'}` | `hosts`, `roles`, `settings`는 preview와 같음 | 거부 |

- `since`의 설명: `ISO 8601 timestamp.`
- `hosts`의 설명: `Required with mode apply; not allowed with reapply.`
- `roles`와 `settings`의 설명: `Mode apply only.`

### 6.5 크기 측정

- 대상은 `tools/list`가 실제로 내보내는 20개 도구다.
- 각 도구에서 `{name, description, inputSchema}`만 이 순서로 골라 배열을 만들고 `JSON.stringify(array).length`를 잰다.

| 값 | 측정 대상 |
|---|---|
| L0 | base `28215ce2`. 기준선 6,724자가 다시 나와야 한다 |
| L2 | 변경 후 전체 |
| L1 | L2의 배열에서 각 `input` 안내를 `{type: 'object'}`로 되돌린 값 |

- `view` 몫은 L1 - L0이다. `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record` 네 도구의 `view` 인자와 설명 증가가 모두 들어간다.
- 입력 안내 몫은 L2 - L1이다.
- 도구별 길이도 함께 보고한다. 상한은 두지 않는다.
- L0이 6,724와 다르면 차이의 원인을 먼저 밝히고 두 값을 모두 보고한다.

### 6.6 안내와 런타임의 대조

테스트는 안내에서 필드 목록을 읽어 런타임의 실제 판정과 비교한다. 런타임 파일은 바꾸지 않는다.

| 대상 | 방법 |
|---|---|
| 워크플로 명령 5개 | `lib/runtime/cooperative-schema.mjs`의 `validateCooperativeCommand`로 확인한다. 유효한 예는 통과하고, 필수 키를 하나씩 빼거나 모르는 키를 넣으면 거부되며, 선택 키와 각 enum 값은 통과해야 한다 |
| 라우팅 명령 7개(cleanup 제외) | `runWorkflowCommand`에 빈 객체를 보내, `expected: 'required key'`인 필드가 안내의 필수 목록과 정확히 같은지 본다(`command.mts:143`). 이어서 안내의 각 키와 모르는 키를 하나씩 넣어, 모르는 키만 `key not accepted by this command`로 나오는지 본다. 필수 키가 빠진 입력이라 실행에 들어가지 않는다 |
| `arc_cleanup_dispatches` | 임시 HOME에서 유효한 모양은 `invalid_request`가 아니고, 필수 키를 빼거나 모르는 키를 넣으면 `invalid_request`인지 본다 |
| handoff 2개 | 임시 저장소에서 필수 키 누락과 추가 키의 판정을 확인한다 |
| 관리 도구 | `validateConfigureInput`, `validateWatchInput`, `systemStatus`의 입력 판정과 비교한다. `platforms`의 모르는 값은 `validateWatchInput`이 아니라 `watchSnapshot`이 거부하므로(`lib/watch/snapshot.mjs`) 그 함수로 확인한다 |

enum과 범위도 같은 테스트에서 허용 값과 경계 밖 값 하나로 확인한다. 런타임이 같은 규칙을 export하지 않는 값은 실제 명령 결과로 비교한다.

## 7. S4: 읽기 기준

### 7.1 측정 근거

과거 세션의 도구 출력을 문자 수로 집계한 값이다. Orchestrator가 측정했다.

| 대상 | 관찰 |
|---|---|
| 서브에이전트의 일반 파일 Read 26,762,050자 | 같은 줄을 다시 읽은 양 36%. 범위를 지정하지 않은 읽기 41%이며, 그중 300줄을 넘는 읽기가 약 499만 자 |
| 역할별 | Planner 44%, Reviewer 38% |
| 메인 세션의 Bash/Read 출력 15,376,682자 | 파일 읽기 53%, ARC 문서 30%. 한 번에 1만 자를 넘는 출력이 파일 읽기 중 약 252만 자, ARC 문서 중 약 295만 자 |
| 메인 세션의 재출력 | 약 16% |

- 서브에이전트는 재읽기와 brief의 정확도, 메인 세션은 큰 덩어리 읽기가 중심이다.
- 기준값은 300줄 또는 1만 자로 한다. 둘 다 측정에서 큰 몫이 갈린 지점이지만 최적값이라는 근거는 없다(J16).
- 재읽기 36%에는 수정 후 확인과 문맥 압축 뒤의 필요한 재읽기도 들어 있어 모두 줄일 수는 없다.

### 7.2 기존 필수 읽기와의 양립

| 기존 규칙 | 판단 |
|---|---|
| Instruction fingerprint는 "read sections"와 파일 전체 바이트의 SHA-256을 함께 기록한다(`handoff-common.md:100`) | 절 단위 읽기를 전제로 한다. 해시는 내용을 출력하지 않고 계산하므로 양립한다 |
| 앵커를 지정한 게이트(예: Runtime call gate의 `coordination.md#coordination-runtime-invocation-path`, `rule-pins.json:14857`) | 그 절과 연결된 공유 절을 읽으면 충족한다 |
| 앵커 없이 파일을 지정한 게이트 | 파일 전체를 읽는다. 줄이지 않는다 |
| 첫 전문 역할 생성 전의 `coordination.md` 읽기(`coordination-common.md:8`) | 특정 절을 고르는 문장이 아니므로 전체 읽기로 유지한다 |
| 새 task의 `SKILL.md`와 해당 참조 재읽기, 새로 걸린 필수 읽기(플랫폼별 `coordination.md`) | 재읽기 허용 조건에 "새 task나 게이트가 요구할 때"를 넣어 유지한다 |
| 문맥 손실 뒤의 재읽기(`handoff-common.md:102`, `:120`) | 재읽기 허용 조건에 넣어 유지한다 |
| Reviewer의 독립 검토와 최종 diff 범위 | brief의 범위는 시작점일 뿐 검토 범위를 제한하지 않는다고 적는다 |

따라서 "적용되는 절을 앵커로 골라 읽기"는 게이트가 앵커를 지정한 경우에만 적용한다.

### 7.3 메인 세션과 brief 문안

`coordination-common.md`의 첫 번째 `Context discipline and handoffs` 절에 넣는다. 새 heading이나 anchor는 만들지 않는다.

brief 확인 목록(`:75-81`)의 끝에 추가:

> - For each cited file over 300 lines or 10,000 characters, the brief gives the line ranges or sections to read and what each settles, or says that the whole file is in scope. For a Reviewer these ranges are starting points and never limit the assigned diff or source scope.

그 목록 다음에 추가:

> **Reading scope (Orchestrator):** These rules never narrow a required reference, an instruction fingerprint, a saved-document review or a final diff review.
>
> - Before reading a file or log over 300 lines or 10,000 characters, or of unknown size, search it or list its headings, then read the matching ranges. Read it whole when a gate requires the whole file, when you review, save or approve it as a whole, or when an edit spans most of it.
> - For an installed ARC reference, read the section that the gate or link names by anchor, including its subsections and the shared section it links to. When a gate names the file without an anchor, read the whole file. Record the sections read under [Instruction fingerprint](handoff.md#instruction-fingerprint).
> - Reread lines already in context only after the file changed, after context was lost or compacted, or when a new task or a gate requires it. After an edit, read only the changed lines and the context they need.

### 7.4 전문 역할 문안

`lib/prompts/agent-fragments.json`의 `common.specialist-basics` 끝에 항목 하나를 더한다. 기존 문장은 바꾸지 않는다. 이 조각은 4개 플랫폼 6개 역할의 프로필 24개에 모두 들어간다.

> - For a file over 300 lines or 10,000 characters, or of unknown size, start from the brief's ranges or a search, then read the ranges you need. Read it whole only when the assignment covers the whole file or its parts cannot be judged separately. If the brief gives no range, find it by search; DO NOT hold work for that alone. Reread lines already in context only after the file changed or context was lost or compacted; after your own edit, read only the changed lines and the context they need. These limits never narrow a required reference, an assigned diff or review scope, or the evidence a conclusion needs.

### 7.5 비용과 기대 효과

- 프로필 문구는 약 620자다. 측정한 서브에이전트 187개에 한 번씩 들어간다고 보면 약 12만 자로, 같은 기간 파일 Read의 약 0.5%다.
- `coordination-common.md`는 S1, S4, S5를 합해 약 2,300자 늘어난다. 구현 때 실제 증가량을 잰다.
- 절감 대상의 크기는 서브에이전트의 재읽기 약 956만 자와 300줄 초과 무범위 읽기 약 499만 자, 메인 세션의 1만 자 초과 출력 약 547만 자다. 서로 겹칠 수 있고 필요한 읽기도 들어 있으므로 절감량으로 약속하지 않는다.
- 강제 장치가 아니라 프롬프트 규칙이다. 실제 효과는 적용 후 새 세션을 같은 분류로 다시 재야 알 수 있다.

## 7A. S5: 메인 세션의 문맥 비용

### 7A.1 측정 근거

이 저장소의 과거 메인 세션 32개(모델 호출 약 9,500회)를 Orchestrator가 집계했다. 비용 비중은 캐시 읽기 0.1, 캐시 쓰기 1.25, 출력 5의 상대 가중치로 계산한 값이며 실제 청구액이 아니다.

| 관찰 | 값 |
|---|---|
| 메인 세션 비용 중 캐시 읽기 | 약 71%(캐시 쓰기 15%, 출력 14%) |
| 호출당 평균 문맥 | 약 22만 토큰. 세션의 첫 호출은 중앙값 약 4.5만 토큰 |
| 문맥이 20만 토큰을 넘은 호출이 차지한 문맥 토큰 | 약 73% |
| 도구를 하나만 부른 모델 호출 | 9,499회 중 7,402회(78%) |
| 메인 문맥에 들어온 서브에이전트 보고 | 약 557만 자. 단일 종류의 텍스트로는 가장 크게 누적됨 |
| 전체 초안을 다시 받은 경우 | 20회, 46.7만 자. 그중 약 49%는 직전 초안과 같은 줄 |

### 7A.2 문안

7.3의 `Reading scope` 목록 다음에 추가한다. 새 heading이나 anchor는 만들지 않는다.

> **Context cost (Orchestrator):** Every model call rereads the whole conversation, so fewer calls and smaller inputs both save tokens.
>
> - **Batch calls:** Send independent or already determined read-only calls together in one response or one command. Keep separate any call that depends on an earlier result, and never batch across a gate, an approval or a mutation whose result decides the next step.
> - **Draft revisions:** After a complete first spec or plan draft, revise the saved document yourself; design and brainstorming corrections stay with the Architect under [planning](planning.md#planner-drafting-preparation-and-consolidated-feedback). When the drafting role must supply content, request only the added or replaced sections in full, each with its heading, not the whole document again.

- 첫 초안은 지금처럼 전체를 받는다. 부분 수정은 그 뒤에만 적용한다.

### 7A.3 기대 효과

| 항목 | 추정 | 조건 |
|---|---|---|
| 호출 묶기 | 메인 세션 비용의 약 11% | 단일 도구 호출 5회 중 1회가 없어진다고 가정 |
| 초안의 부분 수정 | 작음 | 재전송한 초안 46.7만 자 중 겹치는 약 23만 자 |

효과는 서로 겹치므로 더할 수 없다. 프롬프트 규칙이어서 적용 후 다시 측정해야 한다.

### 7A.4 검토했지만 넣지 않은 것

| 후보 | 측정 | 넣지 않은 이유 |
|---|---|---|
| ARC 지침 문구 전체 압축 | ARC 문서는 메인 누적 문맥의 약 10% | 20% 줄여도 약 2%다. 문장마다 의미 보존 검토가 필요하다. 적용 후 다시 재서 별도 작업으로 판단한다 |
| 새 세션 권장 | 20만 토큰마다 옮기면 메인 세션 비용의 최대 약 27% | 한 세션에서 작업을 이어 가는 ARC의 취지와 맞지 않아 사용자가 제외했다. 계획을 끝냈을 때 권하는 기존 규칙은 바꾸지 않는다 |
| 자동 압축 시점을 20만 토큰으로 낮추는 설치 설정 | 메인 세션 비용의 약 18~20%(모의 계산) | 사용자가 이번 범위에 넣지 않았다 |
| 여러 문서에 반복되는 정책 블록 제거 | 같은 문장의 반복 약 6.6만 자. 설치 문서와 프로필 35.6만 자의 19% | 안전 규칙을 역할과 문서마다 보장하려는 구조다. 줄이려면 정책 생성 방식을 바꿔야 하고 절감은 전체의 2% 안팎이다 |
| dispatch 응답의 `claims` 축소 | ARC MCP 출력의 7% | 메인 누적 문맥의 약 1%다. 응답 계약을 더 바꿀 만큼 크지 않다 |
| 보고서의 글자 수 상한 | Reviewer와 Implementer 보고의 중앙값 약 4,000~4,600자 | 이미 짧다. 상한이 지적이나 근거를 빠뜨리게 할 수 있다 |

## 8. 변경 파일과 계약

| 파일/계약 | 표시 | 이유 |
|---|---|---|
| `src/mcp/tools.mts` | 변경 | 네 도구의 `view`, 응답 요약, 런타임 도구 15개의 안내 |
| `src/mcp/management.mts` | 변경 | 관리 도구 4개의 `inputGuide` |
| `src/mcp/server.mts` | 변경 | 안내용과 검사용 스키마를 나눠 등록 |
| `src/mcp/fastmcp.d.mts` | 무변경 | `'~standard': object` 타입으로 조합할 수 있음 |
| `src/mcp/{activity,config,status-client}.mts` | 무변경 | 스키마와 응답 요약에 관여하지 않음 |
| `vendor/fastmcp/**` | 무변경 | 어댑터를 조합해 씀 |
| `src/runtime/**`, `lib/runtime/**`, `shared/skill/runtime/**` | 무변경 | 런타임 동작과 `runtimeHash` 유지 |
| `lib/management/**`, `lib/watch/**` | 무변경 | 안내를 기존 판정에 맞춤 |
| `lib/policy/role-policy.json` | 무변경 | 정책 의미와 `policyHash` 유지 |
| `shared/skill/references/coordination-common.md` | 변경 | S1, S4, S5 |
| `shared/skill/references/{cooperative-cli,verification-common,handoff-common,commit-common}.md` | 무변경 | 절차가 생략하는 응답 값에 의존하지 않음(5.4) |
| `shared/skill/references/{brainstorming,writing-plans}.md` | 무변경 | 외부 원본의 바이트를 보존함 |
| 그 밖의 `shared/skill/references/*` | 무변경 | 새 기준은 한 곳에만 둠 |
| `lib/prompts/agent-fragments.json` | 변경 | S4의 전문 역할 문안 |
| 4개 플랫폼의 `agents/arc-*` 템플릿 | 무변경 | 조각을 참조해 렌더링됨 |
| 4개 플랫폼의 `skill/references/coordination.md` | 무변경 | 공유 절을 이미 연결하고, 고정된 기존 문장을 유지함 |
| 4개 플랫폼의 `SKILL.md` | 무변경 | 항상 읽는 문서를 늘리지 않음 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | CLI 사용 조건 |
| `docs/superpowers/specs/2026-12-14-arc-mcp-server-design.md` | 무변경 | 이력 문서. 대체 내용은 이 문서의 D-3, D-8, D-9에 적음 |
| `README*`, `CHANGELOG*`, `package.json` | 무변경 | 해당 조건을 적지 않고, 버전 변경은 범위 밖 |
| `lib/mcp/{tools,management,server}.mjs` | 변경(생성물) | `scripts/build-mcp.mjs` 산출물 |
| 그 밖의 `lib/mcp/*` | 무변경 | 원본이 바뀌지 않음 |
| `MANIFEST.sha256` | 변경(생성물) | 바뀐 패키지 파일의 해시 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(생성물) | 설치되는 문서와 프로필의 해시 |
| `tests/node/plan.test.mjs` | 변경(측정값) | `renderingBaseline` 8개. 실패한 테스트의 actual 값으로만 갱신함 |
| `tests/node/mcp-tools.test.mjs` | 변경 | 네 도구의 `view`, 안내, 검사 유지, 런타임 대조 |
| `tests/node/mcp-management.test.mjs` | 변경 | 관리 도구 안내와 판정 대조 |
| `tests/node/fixtures/rule-pins.json` | 무변경 | 고정 문장을 바꾸지 않음. 검사기는 새 문장의 등록을 요구하지 않음(`rule-pins.test.mjs:43-73`) |
| `tests/node/agent-fragments.test.mjs` | 무변경 | 조각 29개와 대상별 개수가 그대로임(`:45-47`) |
| 계약: `arc_prepare`/`arc_result`/`arc_reconcile`/`arc_record`의 인자와 기본 응답 | 변경 | S2 |
| 계약: `tools/list`의 `input` 안내 | 변경 | S3 |
| 계약: `arc_status`의 인자와 응답 | 무변경 | 기존 `view`를 그대로 씀 |
| 계약: 나머지 15개 도구의 응답 | 무변경 | `view`를 추가하지 않음 |
| 계약: MCP `input` 검사, CLI 출력, 런타임 판정, 저장 형식 | 무변경 | 사용자 조건 |

## 9. 수용 기준과 검증

| ID | 기준 | 검증 |
|---|---|---|
| AC-1 | 규칙 1에 4.1의 예외가 있고, MCP 기본 문장이 그대로다. 한국어와 영어 설명서가 같은 조건을 말한다 | 문서 diff 확인, `rule-pins.test.mjs`, `instruction-language.test.mjs` |
| AC-2 | `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record`의 기본 및 명시적 summary는 allow에서 null이 아닌 `proposedTransition`만 빼고 `omitted`에 적는다 | `mcp-tools.test.mjs`: 네 도구를 각각 확인. 커밋 조정 모양과 `arc_record`의 task 등록 및 `plannerLedger` 모양 포함 |
| AC-3 | 네 도구의 hold와 deny는 기존 키와 값을 모두 유지하고 `omitted: []`를 더한다. allow의 null `proposedTransition`도 유지한다 | `mcp-tools.test.mjs`: 검사 실패 hold, 커밋 불일치 hold, `plannerLedger`가 있는 record hold, replay hold, deny, null인 record allow |
| AC-4 | 네 도구의 `view: "full"` 결과와 종료 코드가 CLI와 같고, `view`가 런타임 인자로 전달되지 않는다 | `mcp-tools.test.mjs`의 CLI 대조(`:214` 테스트) |
| AC-5 | `view`는 5개 도구(`arc_status`와 네 도구)에만 있고, 다른 15개 도구와 잘못된 값은 지금처럼 거부된다 | `mcp-tools.test.mjs` |
| AC-6 | `tools/list`의 19개 도구가 6.4의 필드, 필수 여부, 타입, 허용 값을 보여 준다. 네 도구의 설명이 5.5와 같다 | 실제 HTTP `tools/list` 응답 확인 |
| AC-7 | 안내가 6.6의 방법으로 런타임 판정과 일치한다 | `mcp-tools.test.mjs`, `mcp-management.test.mjs` |
| AC-8 | `input`의 필수 키 누락과 모르는 키가 스키마 오류로 막히지 않고 런타임이나 관리 모듈까지 전달된다 | 실제 HTTP `tools/call` 응답 확인 |
| AC-9 | L0, L1, L2와 도구별 증가량을 보고한다. `view` 몫에 네 도구가 모두 들어간다 | 6.5의 측정 |
| AC-10 | 런타임, 정책, 두 upstream 문서에 변경이 없다 | `git diff --name-only <base>`에 `src/runtime`, `lib/runtime`, `shared/skill/runtime`, `lib/policy/role-policy.json`, `brainstorming.md`, `writing-plans.md`가 없음 |
| AC-11 | 7.3과 7A.2의 문안이 지정한 절에 있고, 7.4의 문안이 렌더링된 프로필 24개에 한 번씩 있다 | 문서 diff 확인, `agent-fragments.test.mjs` |
| AC-12 | 기존 규칙 문장이 바뀌거나 빠지지 않는다 | `rule-pins.json` 변경 없이 `rule-pins.test.mjs` 통과, 규칙 문서 diff가 추가로만 이뤄졌는지 확인 |
| AC-13 | 생성물과 고정값이 원본과 일치한다 | `node scripts/build-mcp.mjs --check`, `npm run check:manifest`, `installed-layout-golden.test.mjs`, `plan.test.mjs` |

### 관련 테스트와 검사

- T1: `mcp-tools.test.mjs`, `mcp-management.test.mjs`, `mcp-auth.test.mjs`, `mcp-server-process.test.mjs`, `manifest.test.mjs`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`
- T2: `rule-pins.test.mjs`, `instruction-language.test.mjs`, `installed-layout-golden.test.mjs`, `plan.test.mjs`, `manifest.test.mjs`, `npm run check:manifest`
- T3: T2의 항목과 `agent-fragments.test.mjs`, `run-mode-contract.test.mjs`, `test-scope-contract.test.mjs`. Python은 조각 파일을 읽는 `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py`

Node 테스트의 경로는 `tests/node/`다. 과거 기록에 Python 테스트의 기존 실패가 있으므로, 실패가 나오면 base와 비교해 분류한다.

## 10. Task 경계 제안

| Task | 내용 | 선행 | 기준 |
|---|---|---|---|
| T1 | S2와 S3. 네 도구의 `view`, 19개 도구의 안내, 생성물, 테스트, 크기 측정 | 없음 | AC-2~AC-10, AC-13 |
| T2 | S1. CLI 예외와 사용 설명서 | T1 | AC-1, AC-10, AC-12, AC-13 |
| T3 | S4와 S5. 읽기 기준과 문맥 비용 규칙 | T2 | AC-10~AC-13 |

- `view`와 안내는 같은 함수와 테스트를 바꾸므로 T1 하나로 묶는다. 네 도구가 요약 함수 하나를 함께 쓴다.
- T2와 T3은 `coordination-common.md`와 생성물을 함께 바꾸므로 순서대로 한다.
- 각 task에서 생성물과 고정값을 함께 갱신해, task별로 수용하고 커밋할 수 있게 한다.

## 11. 위험과 확인 항목

| ID | 내용 | 대응 |
|---|---|---|
| R1 | 안내가 런타임과 어긋난다 | 6.2의 규칙과 6.6의 대조 테스트 |
| R2 | 호출자가 allow의 `proposedTransition`을 기대한다 | `omitted`와 도구 설명으로 알리고 `full`을 제공한다. ARC 문서의 절차는 이 응답 값에 의존하지 않는다(5.4) |
| R3 | 호출한 뒤에야 전체 값이 필요해진다. 같은 요청을 다시 보내면 replay hold만 온다 | 도구 설명에 첫 호출에서 고르라고 적는다. 저장된 결정은 `arc_status` `view: "full"`로 볼 수 있다 |
| R4 | 적게 읽다가 필요한 문맥을 놓친다 | 전체 읽기 허용 조건과 필수 참조, 검토 범위, 근거를 줄이지 않는다는 문장 |
| R5 | 규칙을 더해도 행동이 바뀌지 않는다 | 효과를 약속하지 않고 적용 후 측정한다 |
| R6 | 호스트가 안내 스키마로 호출을 먼저 막는다 | 아래 확인. 안내가 런타임보다 좁지 않으므로 런타임이 허용하는 호출은 막히지 않는다 |

### 설치 후 확인

저장소 테스트는 서버의 동작만 증명한다. 다음은 수용 기준이 아니며, **사용자 환경 설치는 별도 승인이 필요하다.**

1. 호스트의 사전 검사: 새 버전을 설치하고 MCP 서버와 호스트 세션을 다시 연다. Orchestrator가 `arc_routing_status`를 `input: {}`로 한 번 호출한다.
   - `exitCode: 2`와 `invalidFields`가 오면 런타임까지 전달된 것이다.
   - 호스트 자체의 오류가 오면 호스트가 먼저 막은 것이다.
   - 필수 필드가 빠진 읽기 전용 호출이라 상태를 바꾸지 않는다.
2. 읽기량, 응답 크기, 문맥 크기: 새 세션이 쌓이면 2절, 7.1, 7A.1의 분류로 다시 측정해 비교한다.

## 12. 결정 기록

### 12.1 사용자 결정

| ID | 결정과 선택 | 기각한 대안과 이유 | 결과 |
|---|---|---|---|
| D-1 | MCP 기본 유지. 상태가 큰 여러 워크플로의 동시 `status` 조회만 CLI | 요청에서 정해짐 | 4절 |
| D-2 | 입력 안내는 A(안내는 자세히, 검사는 지금처럼) | B: 오류 모양이 바뀌고 CLI 재실행을 부름. C: 안내가 약함 | 6절 |
| D-3 | `arc_prepare`, `arc_result`에 `view`를 추가하고 summary를 기본으로 함 | 요청에서 정해짐 | 5절. 2026-12-14 설계의 D-StatusView 중 "다른 도구에는 `view`가 없다"를 해당 도구에 대해 대체 |
| D-4 | 최상위 필드까지 구체화하고 증가량을 측정 | 요청에서 정해짐 | 6.4, 6.5 |
| D-5 | CLI 출력과 런타임 동작 불변 | 요청에서 정해짐 | 8절 |
| D-6 | 토큰 절감을 같은 작업에 포함하고 새 브랜치에서 진행 | 별도 작업으로 분리하는 Orchestrator의 추천 | 한 spec, 한 plan |
| D-7 | 읽는 양 줄이기를 선택하고 메인 세션에도 적용 | 문서 나누기: 놓칠 위험과 작은 절감. 문장 압축: 의미 손실 위험과 작은 절감 | 7절 |
| D-8 | `arc_reconcile`에도 같은 `view`를 추가("arc_reconcile에도 view 추가해줘") | 그대로 둔다는 이전 author judgment를 대체. 그대로 두면 응답의 85%가 계속 남음 | 5절. D-3과 같은 대체가 적용됨. 평균 응답이 3,454자에서 약 520~570자로 줄어듦(추정) |
| D-9 | `arc_record`에도 같은 `view`를 추가("arc_record에도 view 추가해줘") | 그대로 두는 안. 그대로 두면 응답의 73%가 계속 남음 | 5절. D-3과 같은 대체가 적용됨. 평균 응답이 1,152자에서 약 320~370자로 줄어듦(추정) |
| D-10 | 토큰 절감에 무게를 두고 MCP와 지침 문구를 다시 검토해 설계에 반영("토큰 절감에 무게를 두어서 …") | 7A.4의 후보는 제외 | 7A절 |
| D-11 | S5에서 새 세션 권장을 빼고 호출 묶기와 초안의 부분 수정만 반영 | 새 세션 권장, 자동 압축 시점 설정 | 7A절 |

추정은 과거 응답에서 `proposedTransition`을 뺀 평균이며, 큰 값은 `view`와 `omitted`의 약 50자를 더한 것이다.

- D-8: `(127,808 - 108,677) / 37`
- D-9: `(114,014 - 82,766) / 99`. 해석되지 않은 18회가 있어 오차가 더 클 수 있다.

### 12.2 author judgment

| ID | 판단 | 이유와 기각한 대안 |
|---|---|---|
| J1 | 네 도구의 hold와 deny는 `proposedTransition`을 유지한다 | 원인이 여기에만 있을 수 있고 재요청으로 되찾을 수 없다. 항상 생략하는 안과 hold 전용 요약을 만드는 안은 기각 |
| J2 | summary에는 `view`와 `omitted`를 항상 더한다 | 생략이 없었다는 사실도 알 수 있다 |
| J3 | CLI 예외의 개수와 크기 기준을 정하지 않는다 | 측정 조건이 하나뿐이다 |
| J4 | 관리 도구 4개도 안내에 넣고 설명 문장은 유지한다 | 측정 대상 20개에 들어가며 중첩 구조는 설명에만 있다 |
| J5 | 객체의 안쪽 필드는 풀지 않는다 | 요청이 최상위 필드까지다 |
| J6 | 안내와 런타임의 대조 테스트를 둔다 | D-2의 약점을 막는다 |
| J7 | 크기 상한을 두지 않고 몫을 나눠 보고한다 | 요청은 측정이다 |
| J8 | 사용 설명서 두 개를 함께 고친다 | 같은 조건을 나열하고 있다 |
| J9 | CLI 예외를 규칙 1 안에 넣는다 | 고정된 문장을 유지한다 |
| J10 | 검사용과 안내용 스키마를 나누고 `server.mts`에서 조합한다 | vendor와 런타임을 바꾸지 않는다 |
| J11 | 언제나 hold되는 값과 모양은 안내하지 않는다 | 실패할 호출을 권하지 않는다. `no-plan`, `small-task`, `arc_result`의 `operation` 모양이 해당한다 |
| J12 | `oneOf` 등 조합 키워드를 쓰지 않는다 | 호스트별 지원을 확인하지 않았고 단순한 안내로 충분하다 |
| J13 | allow의 null `proposedTransition`은 유지한다 | 없는 값을 생략했다고 표시하지 않는다 |
| J14 | `src/mcp`에 새 파일을 만들지 않는다 | 생성물과 패키지 목록을 늘리지 않는다 |
| J15 | 파일 전체가 필요한 검토와 편집은 전체 읽기를 허용한다 | 절감이 검증을 약하게 만들면 안 된다 |
| J16 | 큰 파일의 기준은 300줄 또는 1만 자다 | 측정의 구간 경계를 썼다. 최적값은 아니다. 줄이 긴 파일이 있어 글자 수도 함께 쓴다 |
| J17 | brief에 범위가 없으면 검색으로 찾고, 그 이유만으로 멈추지 않는다 | brief를 주고받는 비용이 더 크다 |
| J18 | 새 읽기 규칙은 `coordination-common.md`와 공통 조각 한 곳에만 둔다 | 플랫폼별 복제와 항상 읽는 `SKILL.md`의 증가를 피한다 |
| J19 | 새 읽기 문장은 `rule-pins.json`에 등록하지 않는다 | 승인, 금지, 권한 경계가 아니라 효율 기준이다 |
| J20 | `view`와 안내를 한 task로 묶는다 | 같은 함수, 생성물, 테스트를 바꾼다 |
| J21 | `full`은 첫 호출에서 골라야 한다는 문장을 네 도구의 설명에 넣는다 | 호출 뒤에는 같은 요청으로 되찾을 수 없다. 규칙 문서에만 적는 안은 호출 시점에 보이지 않아 기각. 늘어난 글자는 `view` 몫으로 측정된다 |
| J22 | `arc_record`는 기록 종류와 관계없이 같은 규칙을 쓴다 | allow의 값은 이미 저장 상태에 반영돼 있다. 종류별 예외는 호출자가 외울 규칙만 늘린다 |
| J23 | S5는 메인 세션에만 적용한다 | 서브에이전트는 문맥이 짧고 과거 기록에 압축이 없었다 |

### 12.3 이미 답이 나온 항목

- 요약은 MCP 서버에서 계산한다: 2026-12-14 설계 `:745`
- 생성물의 갱신 방법: `scripts/build-mcp.mjs`, `scripts/update-manifest.mjs`, `tests/node/fixtures/installed-layout.mjs --write`
- `brainstorming.md`와 `writing-plans.md`의 원문 보존: `superpowers-provenance.json`, `tests/node/superpowers.test.mjs:18`

### 12.4 builder check

Orchestrator가 저장된 문서를 계획 작성자의 관점에서 다시 읽고 실제 코드와 대조했다.

| ID | 구분 | 확인한 내용과 처리 |
|---|---|---|
| B1 | 확인 | 라우팅 명령 7개(cleanup 제외)와 워크플로 명령 5개의 필수·허용 키가 6.4와 실제 런타임 판정에서 일치한다 |
| B2 | 확인 | 6.1의 조합은 안내용 스키마를 내보내면서 `input: {}`를 통과시키고 객체가 아닌 `input`은 거부한다 |
| B3 | 확인 | `planner-review`를 포함한 나머지 Planner 기록도 생략한 응답 값을 다음 입력으로 요구하지 않는다(`evaluate.mts:280-295`) |
| B4 | 경미 | 관리 도구의 `platforms` 값은 검증 함수가 아니라 스냅샷 함수가 판정한다. 6.6에 대조 방법을 적었다 |
| B5 | 경미 | 7.5의 문안 길이를 실제 문안으로 다시 재서 고쳤다 |
| B6 | 중요 | 7.3의 링크 `handoff-instruction-fingerprint`는 공유 문서에만 있어 플랫폼별 `handoff.md`에서 깨진다(계획 작성 중 발견, 승인 뒤 수정). 같은 절을 가리키는 `instruction-fingerprint`로 고쳤다. 규칙의 뜻은 같다 |

사용자에게 물어야 할 중요한 항목은 남지 않았다.
