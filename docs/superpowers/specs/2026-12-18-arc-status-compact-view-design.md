# arc_status 좁은 view(`compact`) 설계

- 상태: 승인됨(사용자 승인 2026-12-19, D-1~D-6)
- 날짜: 2026-12-18
- 깊이: Architectural (A2: 공개 MCP 도구 `arc_status`, `arc_status_batch`의 인자 스키마 변경)
- source: `/Users/yunho/Desktop/project/arc`, `feat/arc-mcp-only-runtime`, `92bebe03`
- target: 같은 체크아웃, 같은 브랜치(사용자 선택)
- 계획 문서(예정): `docs/superpowers/plans/2026-12-18-arc-status-compact-view.md`

## 1. 목적과 범위

### 1.1 목적

`arc_status`의 일상 조회 비용을 줄인다. 이번 세션 측정에서 `arc_status`는 32회 호출에 142,781자(평균 4,461자)로 ARC 도구 가운데 응답이 가장 컸다(Orchestrator 측정). 일상 조회의 목적은 대부분 다음 셋이다.

1. 다음 `prepare`, `accept`, finding resolve에 넣을 `changeFingerprints.tasks[taskId]`와 `final`
2. 해결되지 않은 항목, 열린 finding, 진행 중(`prepared`/`unknown`/`mismatch`) intent
3. `target.head`/`branch`와 `revision`

### 1.2 하는 일

| ID | 내용 |
|---|---|
| S1 | `arc_status`의 `view`에 `compact`를 더한다. 기본값은 `summary` 그대로다 |
| S2 | `arc_status_batch`의 `view`에도 `compact`를 더한다 |
| S3 | 두 도구의 설명에 `compact`를 적는다 |
| S4 | `coordination-common.md` 규칙 1에 일상 조회에는 `compact`를 쓰라는 문장 하나를 더하고, fingerprint를 읽는 절차 문장 두 곳(`cooperative-cli.md:9`, `verification-common.md:133`)에 `view: "compact"`를 적는다(D-6) |
| S5 | 응답 크기를 측정해 보고한다 |

### 1.3 하지 않는 일

- `src/runtime/**`, CLI 출력, 런타임 판정, 저장 형식을 바꾸지 않는다. `runtimeHash`도 유지된다.
- `summary`와 `full` 응답의 바이트를 바꾸지 않는다.
- `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record`에는 `compact`를 넣지 않는다. 이 네 도구는 `summary`와 `full`만 받는다.
- 특정 task만 골라 받는 입력(`taskId` 필터)은 넣지 않는다(D-3).
- 패키지 버전 변경, 배포, 사용자 환경 설치는 포함하지 않는다.

## 2. 현재 동작과 근거

- 런타임 `status`의 결과는 `commandResult`의 공통 키(`decision`, `ruleIds`, `workflowId`, `taskId`, `requestId`, `revision`, `coverage`, `requiredEvidence`, `nextActions`, `persisted`)에 `state`, `support`를 더하고, 상황에 따라 `changeFingerprints`와 `pendingRevisions`도 더한다(`src/runtime/bootstrap.mts:18-19`, `src/runtime/cooperative.mts:66`).
- 결정은 런타임 평가 결과를 따른다. 평가가 allow여도 진행 중인 intent, 대기 중인 planner 단계, 해결되지 않은 항목(`resolvedBy`가 없는 항목), 대기 중인 문서 개정이 있으면 `cooperative.unresolved` hold로 바뀌고, `reason`에 그 항목들이 적힌다(`cooperative.mts:54-64`).
- 지금 checkout과 다른 checkout에서 조회하면 `state` 없이 `cooperative.target` hold가 온다(`cooperative.mts:33-34`).
- MCP `summary`는 `summarizeStatus`가 만든다(`src/mcp/tools.mts:500-535`).
  - `state`에 `mode`, `target`(5개 필드), `targetVersion`, `scopeVersion`, `unresolved`(해결된 항목 포함 전체)를 넣는다.
  - 목록은 `tasks`(7개 필드), 진행 중 `intents`, `checks`, 닫히지 않은 `findings`, `acceptances`, `commits`를 모두 넣는다.
  - 최상위에는 `coverage`, `support`, `changeFingerprints.tasks/final`, `omitted`를 넣는다.
  - `state`가 객체가 아닌 결과는 그대로 돌려준다(`:501`).
- `support`는 상수 블록으로 약 600자다(`src/runtime/external.mts:53`). `target`에는 절대 경로 3개(`realpath`, `gitCommonDir`, `gitDir`)가 들어 있다(`src/runtime/scope.mts:4`). fingerprint 값은 `sha256:` 뒤에 hex 64자다(`src/runtime/verification.mts:289`, `:294`).
- `view` 스키마는 `view`가 있는 도구 5개에서 모두 `['summary', 'full']`이다(`tools.mts:144`). 배치 도구도 같다(`tools.mts:127`).
- 응답 가공 위치:
  - 단일 조회: `tools.mts:664-665`
  - 배치: `tools.mts:630-637`
- 절차 문서가 쓰는 `status` 필드:
  - `state.scopeVersion`, `state.targetVersion`(`cooperative-cli.md:3`)
  - `changeFingerprints.tasks[taskId]`(`cooperative-cli.md:9`, `verification-common.md:133`)
  - `state.commits[].documents[].contentHash`(`handoff-common.md:164`). 이 값은 지금도 `full`에만 있다.

## 3. 접근과 선택

### 3.1 기본값과 안내(D-2)

| 안 | 내용 | 결과 |
|---|---|---|
| **A (채택)** | 기본은 `summary`로 두고, 도구 설명과 규칙 1에 `compact` 사용을 안내한다 | 기존 호출의 응답이 그대로다. 효과는 Orchestrator가 안내를 따르는지에 달렸다 |
| B | 기본을 `compact`로 바꾼다 | 효과가 바로 난다. 그러나 커밋을 조정한 뒤 `state.commits`를 summary에서 읽는 기존 절차(2026-12-17 spec 5.4)가 바뀌고, `view`를 생략한 기존 호출의 응답 계약이 깨진다 |
| C | 기본은 그대로 두고 문서 안내도 하지 않는다 | 도구 설명만 남는다. 생성물 변경이 줄지만 실제로 쓰일지 불확실하다 |

### 3.2 task 필터(D-3)

| 안 | 내용 | 결과 |
|---|---|---|
| **A (채택)** | 필터를 두지 않는다 | `arc_status`는 계속 `input`이 없다. fingerprint 맵은 task마다 약 80자씩 늘어난다 |
| B | `arc_status`에 최상위 인자 `task`를 더해 `compact`의 `tasks`, `changeFingerprints.tasks`, `intents`, `findings`를 그 task로 좁힌다(`final`은 유지) | task 8개 기준 호출당 약 550자를 더 줄인다. 배치의 항목 모양과 필터 규칙이 늘어나고 스키마가 하나 더 바뀐다 |

### 3.3 배치 포함(D-4)

| 안 | 내용 | 결과 |
|---|---|---|
| **A (채택)** | `arc_status_batch`에도 `compact`를 넣는다 | 같은 요약 함수를 쓰고, "배치 항목은 같은 view의 `arc_status`와 같다"는 불변식(`mcp-tools.test.mjs:189-203`)이 유지된다 |
| B | `arc_status`만 바꾼다 | 배치는 `summary` 크기 그대로 남는다 |

## 4. S1: `compact` 응답

### 4.1 인자

- `arc_status`의 `view` 값은 `summary`(기본), `full`, `compact`다. 스키마 enum은 `['summary', 'full', 'compact']`이다.
- `view`는 지금처럼 도구 인자다. 런타임 요청에는 전달하지 않는다.
- 나머지 네 `view` 도구의 enum은 `['summary', 'full']` 그대로다. 그 밖의 15개 도구는 지금처럼 `view`를 거부한다.

### 4.2 응답 모양

`exitCode`는 바꾸지 않고 `result`만 가공한다. 최상위 키의 순서는 `summary`와 같다. 고른 최상위 키, `state`, `changeFingerprints`, `view` 순이다.

| 조건 | `result` |
|---|---|
| 결과가 객체가 아니거나, `state`가 없거나, `state`가 객체가 아님 | 런타임 결과 그대로. `view`를 더하지 않는다(`summary`와 같은 규칙, `tools.mts:501`) |
| 그 밖의 결과 | 아래 표의 키만 남기고 `view: "compact"`를 더한다. `omitted`는 더하지 않는다(D-5) |

최상위:

| 키 | 처리 |
|---|---|
| `workflowId`, `decision`, `revision`, `ruleIds`, `reason`, `nextActions`, `requiredEvidence` | 있으면 그대로 |
| `changeFingerprints` | 객체이면 `tasks`와 `final`만. 맵은 거르지 않는다 |
| `coverage`, `support`, `persisted`, `taskId`, `requestId`, `pendingRevisions`, 그 밖의 키 | 뺀다 |

`state`:

| 키 | 처리 |
|---|---|
| `target` | 객체이면 `head`, `branch`만. 객체가 아니면 그대로 |
| `targetVersion`, `scopeVersion` | 있으면 그대로 |
| `unresolved` | 배열이면 객체이면서 `resolvedBy`가 없는 항목만, 항목 내용은 그대로. 배열이 아니면 그대로 |
| `tasks` | 배열이면 객체 항목마다 `id`, `status` |
| `intents` | `summary`와 같다. `status`가 `prepared`, `unknown`, `mismatch`인 항목의 `requestId`, `taskId`, `operation`, `status` |
| `findings` | `summary`와 같다. `status`가 `closed`가 아닌 항목의 `id`, `taskId`, `checkId`, `status` |
| `mode`, `checks`, `acceptances`, `commits`, 그 밖의 키 | 뺀다 |

목록 키는 `state`에 그 키가 배열로 있을 때만 넣는다(`summary`와 같은 규칙, `tools.mts:515`).

예시(task 3개, check intent 하나가 진행 중):

```json
{"exitCode": 0, "result": {
  "workflowId": "w1", "decision": "hold", "revision": 42, "ruleIds": ["cooperative.unresolved"],
  "reason": "Unresolved: check-T3 (check, prepared)", "nextActions": [], "requiredEvidence": [],
  "state": {
    "target": {"head": "<40 hex>", "branch": "feat/arc-mcp-only-runtime"},
    "targetVersion": 1, "scopeVersion": 1, "unresolved": [],
    "tasks": [{"id": "T1", "status": "committed"}, {"id": "T2", "status": "accepted"}, {"id": "T3", "status": "pending"}],
    "intents": [{"requestId": "check-T3", "taskId": "T3", "operation": "check", "status": "prepared"}],
    "findings": []
  },
  "changeFingerprints": {"tasks": {"T1": "sha256:<64 hex>", "T2": "sha256:<64 hex>", "T3": "sha256:<64 hex>"}, "final": "sha256:<64 hex>"},
  "view": "compact"
}}
```

### 4.3 hold와 오류

- `cooperative.unresolved` hold: `state`가 있으므로 `compact`를 적용한다. 원인은 `reason`과, 걸러 남긴 `intents`와 `unresolved`에 있다.
- `cooperative.target` hold와 잘못된 요청: `state`가 없으므로 결과를 그대로 돌려준다.
- 런타임이 `state`와 함께 돌려주는 `cooperative.plan-amend-removed`(`cooperative.mts:51`)에도 같은 규칙을 적용한다. 원인은 `ruleIds`와 `reason`에 남는다.
- 서버 오류(`serverError`)는 지금과 같다.

### 4.4 `compact`만으로 부족할 때

| 필요한 값 | 얻는 곳 |
|---|---|
| check, acceptance, commit 목록, task의 의존성과 승인 정보 | `summary` |
| `state.commits[].documents[].contentHash`, 저장된 요청의 결정, `pendingRevisions` | `full`(지금과 같음) |

`status`는 읽기 전용이므로 다른 `view`로 다시 조회해도 상태가 바뀌지 않는다.

### 4.5 구현 위치

- `src/mcp/tools.mts`
  - `compactStatus(result)`를 export한다. `pick`과 `isRecord`를 재사용한다.
  - 단일 조회(`:664-665`): `arc_status`이고 `view`가 `compact`이면 `compactStatus`를 쓴다.
  - 배치(`:635`): `view`가 `compact`이면 `compactStatus`를 쓴다.
  - `StatusView` 타입에 `compact`를 더한다.
  - 도구별 enum은 `ToolDefinition`이 표현한다. `toolInputSchema`(`:144`)가 `arc_status`에만 `compact`를 넣는다. 구체적 필드 모양은 plan이 정한다.
  - `statusBatchInputSchema`(`:127`)의 enum에 `compact`를 더한다.
- `src/mcp/server.mts`는 바꾸지 않는다. 배치 안내 스키마는 `statusBatchInputSchema()`를 펼쳐 쓴다(`server.mts:201-213`).

## 5. S3: 도구 설명

| 도구 | 설명 |
|---|---|
| `arc_status` | `Get workflow status. Use view "summary" (default) for key workflow details, "compact" for the decision, revision, target head and branch, open unresolved entries, in-progress intents, open findings, task statuses and change fingerprints, or "full" for the complete runtime result.` |
| `arc_status_batch` | `Get status for 1–20 workflows. Use view "summary" (default), "compact" or "full".` |

## 6. S4: 규칙 문안

`shared/skill/references/coordination-common.md:124`(규칙 1)의 `To read several workflows at once, call `arc_status_batch`.` 바로 뒤에 다음 문장을 넣는다.

> For routine status checks, such as reading `changeFingerprints`, `revision`, the target head, open findings or in-progress intents, pass `view: "compact"` to `arc_status` or `arc_status_batch`. Use `"summary"` when you need the task, check, acceptance or commit lists and `"full"` for complete records.

### 6.1 fingerprint 절차 문장(D-6)

일반 안내만으로는 습관대로 `view` 없이 부를 수 있으므로, fingerprint를 읽는 절차 문장에도 `compact`를 직접 적는다.

| 위치 | 현재 | 변경 |
|---|---|---|
| `shared/skill/references/cooperative-cli.md:9` (Task lifecycle 3단계) | `...so stage before reading `status.changeFingerprints.tasks[taskId]` for check `prepare`.` | `...so stage before reading `status.changeFingerprints.tasks[taskId]` with `arc_status` `view: "compact"` for check `prepare`.` |
| `shared/skill/references/verification-common.md:133` (항목 2) | 첫 문장 `` `status` observes `changeFingerprints.tasks[taskId]`/`changeFingerprints.final` independently from ...`` 뒤 | 같은 항목 첫 문장 바로 뒤에 `Read them with `arc_status` `view: "compact"`.`를 넣는다. 나머지 문장은 그대로다 |

- 두 문장은 `rule-pins.json`에 고정돼 있지 않다(`changeFingerprints`, `scopeVersion` 검색 확인, Orchestrator).
- `handoff-common.md:137`의 `status.changeFingerprints` 언급은 지원 항목 나열이라 절차가 아니므로 바꾸지 않는다.

### 6.2 공통

- 규칙 1 안에 넣으므로 `:110`의 예외 문장과 기존 고정 문장은 그대로다. 규칙 1의 `arc_status_batch` 문장과 `handoff-common.md:152`는 `rule-pins.json`에 고정돼 있지 않다(검색 확인).
- 4개 플랫폼의 `coordination.md`는 이 공유 절을 연결하므로 바꾸지 않는다.

## 7. S5: 크기 측정

| ID | 대상 | 방법 |
|---|---|---|
| M1 | 테스트 fixture | `mcp-tools.test.mjs`의 큰 상태 fixture(`:118-175`)에서 `summary`와 `compact`의 `JSON.stringify(result).length`를 보고한다 |
| M2 | 실제 워크플로 | 이 저장소 git common dir의 `arc/workflows/*` 각각을 `full`, `summary`, `compact`로 조회해 길이를 표로 보고한다. 측정 스크립트는 scratch에 두고 커밋하지 않는다. `status`는 읽기 전용이다. 다른 checkout에 묶인 워크플로(`cooperative.target` hold)는 따로 센다 |
| M3 | `tools/list` | `arc_status`와 `arc_status_batch`의 `{name, description, inputSchema}` 길이가 base `92bebe03`에서 얼마나 늘었는지 |

- 상한은 두지 않는다. `compact`는 `summary`가 남기는 키의 부분 집합이므로, `state`가 있는 결과에서는 `summary`보다 길 수 없다.
- 추정(측정 전): task 8개 워크플로에서 `summary` 약 4,500자, `compact` 약 1,300~1,500자다. 이 가운데 fingerprint 맵이 약 700자다. 이번 세션의 32회 호출에 적용했다면 약 9만~10만 자가 줄었을 것이다. 실제 호출 분포는 다시 재야 알 수 있다.

## 8. 변경 파일과 계약

| 파일/계약 | 표시 | 이유 |
|---|---|---|
| `src/mcp/tools.mts` | 변경 | `compactStatus`, 단일·배치 분기, 스키마 enum, 설명 두 개 |
| `src/mcp/server.mts`, `src/mcp/management.mts`, `src/mcp/{activity,config,status-client}.mts`, `src/mcp/fastmcp.d.mts` | 무변경 | 배치 스키마는 `tools.mts`에서 가져온다. 나머지는 요약에 관여하지 않는다 |
| `vendor/fastmcp/**` | 무변경 | 어댑터를 그대로 쓴다 |
| `src/runtime/**`, `lib/runtime/**`, `shared/skill/runtime/**` | 무변경 | 런타임 동작과 `runtimeHash` 유지 |
| `lib/policy/role-policy.json` | 무변경 | 정책 의미와 `policyHash` 유지 |
| `lib/mcp/tools.mjs` | 변경(생성물) | `scripts/build-mcp.mjs` 산출물 |
| 그 밖의 `lib/mcp/*` | 무변경 | 원본이 바뀌지 않는다 |
| `shared/skill/references/coordination-common.md` | 변경 | S4 |
| `shared/skill/references/{cooperative-cli,verification-common}.md` | 변경 | 6.1의 절차 문장 두 곳(D-6) |
| `shared/skill/references/{handoff-common,commit-common}.md` | 무변경 | 기존 절차는 `summary`/`full`로 그대로 수행된다 |
| `shared/skill/references/{brainstorming,writing-plans}.md` | 무변경 | 외부 원본의 바이트를 보존한다 |
| 4개 플랫폼의 `skill/references/coordination.md`, `SKILL.md`, `agents/arc-*` | 무변경 | 공유 절을 연결해 쓴다 |
| `lib/prompts/agent-fragments.json` | 무변경 | 전문 역할은 MCP를 호출하지 않는다 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 무변경 | `view` 선택을 다루지 않는다(검색 확인) |
| `docs/superpowers/specs/2026-12-1{4,7}-*.md` | 무변경 | 이력 문서. 대체 사항은 이 문서의 결정 기록에 적는다 |
| `tests/node/mcp-tools.test.mjs` | 변경 | 9절의 AC-1~AC-6 |
| `tests/harness/mcp-response-capture.mjs` | 무변경 | base와 변경본의 사례 집합이 같아야 비교할 수 있다(`:270-272`) |
| `tests/node/mcp-server-process.test.mjs`, `tests/node/mcp-management.test.mjs` | 무변경 | `compact`와 무관 |
| `MANIFEST.sha256` | 변경(생성물) | `lib/mcp/tools.mjs`(`:129`), `coordination-common.md`(`:267`), `cooperative-cli.md`, `verification-common.md`의 해시. `lib/mcp/tools.mjs`는 매니페스트에만 있고 Git에서는 추적하지 않는다 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(생성물) | `coordination-common.md`, `cooperative-cli.md`, `verification-common.md`를 렌더링한 파일의 해시 |
| `tests/node/plan.test.mjs` | 변경(측정값) | `renderingBaseline` 8개. 렌더링된 skill 파일이 digest에 들어간다(`:243`). 실패한 테스트의 actual 값으로만 갱신한다 |
| `tests/node/fixtures/rule-pins.json` | 무변경 | 고정 문장을 바꾸지 않는다 |
| `README*`, `CHANGELOG*`, `package.json` | 무변경 | 버전 변경은 범위 밖이다 |
| 계약: `arc_status`, `arc_status_batch`의 `view` 값 | 변경 | `compact` 추가 |
| 계약: 두 도구의 기본 응답, `summary`/`full` 응답 | 무변경 | 바이트 동일 |
| 계약: 나머지 19개 도구의 인자와 응답 | 무변경 | — |
| 계약: CLI 출력, 런타임 판정, 저장 형식 | 무변경 | — |

## 9. 수용 기준과 검증

| ID | 기준 | 검증 |
|---|---|---|
| AC-1 | `arc_status` `view: "compact"`가 4.2의 키만 돌려준다. 해결된 `unresolved` 항목, `checks`/`acceptances`/`commits`/`mode`, `coverage`/`support`/`persisted`, `target`의 경로 필드와 `omitted`가 없다 | `mcp-tools.test.mjs`: 큰 fixture(`:118-175` 형태)를 `deepEqual`로 확인. 해결된 `unresolved` 항목을 포함 |
| AC-2 | `state`가 없는 결과는 `compact`에서도 그대로다 | `mcp-tools.test.mjs`: `cooperative.target` 모양, 잘못된 요청 |
| AC-3 | 실제 런타임에서 `compact`가 `compactStatus(full 결과)`와 같다 | `mcp-tools.test.mjs`: `:306-308` 테스트 확장 |
| AC-4 | `arc_status_batch` `compact`의 각 항목이 같은 워크플로의 `arc_status` `compact`와 같고, 최상위 `view`가 `compact`다 | `mcp-tools.test.mjs`: `:196`의 반복에 `compact`를 추가 |
| AC-5 | 스키마: `arc_status`와 배치의 enum에 `compact`가 있다. 네 결정 도구는 `['summary', 'full']`이고 `compact`를 `tools/call`에서 거부한다. 15개 도구는 `view`를 지금처럼 거부한다 | `mcp-tools.test.mjs`: `:101-113`, `:1219-1220` 갱신, 거부 사례 추가 |
| AC-6 | 두 도구의 설명이 5절과 같다 | HTTP `tools/list` 확인(`:1205` 테스트) |
| AC-7 | `summary`와 `full`의 응답이 base `92bebe03`과 바이트 단위로 같다 | O12 하네스 capture를 base와 변경본에서 각각 실행하고 `--compare`가 0으로 끝남. 기존 summary 테스트가 바뀌지 않고 통과 |
| AC-8 | 런타임, 정책, upstream 문서가 바뀌지 않는다 | `git diff --name-only 92bebe03`에 `src/runtime`, `lib/runtime`, `shared/skill/runtime`, `lib/policy/role-policy.json`, `brainstorming.md`, `writing-plans.md`가 없음 |
| AC-9 | 6절의 규칙 1 문장과 6.1의 절차 문장 두 곳이 지정 위치에 있고, 그 밖의 기존 문장은 바뀌거나 빠지지 않는다 | 문서 diff, `rule-pins.test.mjs`(fixture 변경 없이), `instruction-language.test.mjs` |
| AC-10 | 생성물과 고정값이 원본과 일치한다 | `node scripts/build-mcp.mjs --check`, `npm run check:manifest`, `installed-layout-golden.test.mjs`, `plan.test.mjs`, `manifest.test.mjs` |
| AC-11 | M1~M3를 보고한다 | 7절 |

### 관련 테스트와 검사

- T1: `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-server-process.test.mjs`, `tests/node/manifest.test.mjs`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`, O12 하네스 capture와 `--compare`
- T2: `tests/node/rule-pins.test.mjs`, `tests/node/instruction-language.test.mjs`, `tests/node/installed-layout-golden.test.mjs`, `tests/node/plan.test.mjs`, `tests/node/manifest.test.mjs`, `npm run check:manifest`

## 10. Task 경계 제안

| Task | 내용 | 선행 | 기준 |
|---|---|---|---|
| T1 | S1~S3, S5. `compactStatus`, 스키마, 설명, 테스트, `lib/mcp/tools.mjs`, MANIFEST, 측정 | 없음 | AC-1~AC-8, AC-10, AC-11 |
| T2 | S4. 규칙 문장과 절차 문장 두 곳, MANIFEST, golden, `renderingBaseline` | T1 | AC-8~AC-10 |

- T2의 문장은 T1이 정한 enum과 설명을 전제로 하므로 순서대로 진행한다.
- task마다 생성물을 함께 갱신해, task별로 수락하고 커밋할 수 있게 한다.

## 11. 위험과 확인 항목

| ID | 내용 | 대응 |
|---|---|---|
| R1 | `compact`에 없는 값이 필요해 다시 조회한다 | 설명과 규칙 문장에 무엇이 들어 있는지와 `summary`를 쓸 때를 적는다. 읽기 전용이라 다시 조회해도 안전하다 |
| R2 | 목록이 없는 것을 "check가 없다"로 잘못 읽는다 | `view: "compact"`로 표시하고 설명에 내용을 적는다. `omitted`를 생략한 대가다(D-5) |
| R3 | task가 늘수록 fingerprint 맵이 커진다 | M2로 측정한다. 필요하면 task 필터(3.2 B)를 별도 작업으로 다룬다 |
| R4 | 호스트가 예전 `tools/list`를 쓴다 | 설치 뒤 MCP 서버와 호스트 세션을 다시 연다. 사용자 환경 설치는 별도 승인이 필요하다 |

## 12. 결정 기록

### 12.1 사용자 결정

| ID | 결정과 선택 | 기각한 대안과 이유 | 결과 |
|---|---|---|---|
| D-1 | `arc_status`에 좁은 view를 추가한다("arc_status 좁은 view 추가해줘") | 요청에서 정해짐 | 4절. 2026-12-17 spec 1.3의 "`arc_status`의 응답을 바꾸지 않는다"를 `compact` 추가에 한해 대체 |
| D-2 | 기본은 `summary`로 두고 규칙 1에서 안내한다(Q1 A, "모두 추천안으로 진행") | B: 기본 응답 계약과 기존 절차가 바뀜. C: 사용될지 불확실 | 3.1, 6절 |
| D-3 | task 필터를 두지 않는다(Q2 A) | B: 스키마와 배치 규칙이 늘어남 | 3.2 |
| D-4 | 배치에도 `compact`를 넣는다(Q3 A) | B: 배치는 줄지 않음 | 3.3 |
| D-5 | `compact`에는 `omitted`를 넣지 않는다(Q4 추천안, 2026-12-17 J2와 다름) | 넣는 안: 생략 목록이 런타임 스키마로 거의 고정돼 있어 약 250~300자로 `compact`의 20~25%를 차지함 | 4.2. 내용은 `view` 값과 설명으로 정의한다 |
| D-6 | fingerprint를 읽는 절차 문장 두 곳에도 `view: "compact"`를 적는다(사용자 선택 "후자") | 규칙 1의 일반 안내만 두는 안: 습관대로 `view` 없이 불러 효과가 줄 수 있음 | 6.1, 8절 |

### 12.2 author judgment

| ID | 판단 | 이유와 기각한 대안 |
|---|---|---|
| J1 | 값 이름은 `compact`로 한다 | 브리프의 후보다. `brief`는 ARC의 brief와 헷갈리고, `minimal`은 계약을 과장한다 |
| J3 | `state`가 없는 결과는 그대로 둔다 | `summary`와 같은 규칙이다(`tools.mts:501`) |
| J4 | `unresolved`는 `resolvedBy`가 없는 항목만 남긴다 | 런타임이 hold를 판정하는 기준과 같다(`cooperative.mts:56`) |
| J5 | `intents`와 `findings`는 `summary`와 같은 필터를 쓴다 | 두 view가 같은 기준을 갖는다(`tools.mts:517-520`). stale check intent를 빼는 런타임 기준(`cooperative.mts:54`)은 쓰지 않는다 |
| J6 | `target`은 `head`, `branch`만 남긴다 | 다른 checkout에서 조회하면 이미 hold가 온다(`cooperative.mts:33-34`). 경로 3개를 매번 받을 이유가 없다 |
| J7 | `tasks`는 `id`, `status`만 남긴다 | 의존성과 승인 정보는 plan과 `summary`에 있다 |
| J8 | fingerprint 맵은 task 상태로 거르지 않는다 | 커밋된 task의 fingerprint가 다음 입력에 쓰이지 않는다는 근거를 확인하지 못했다. 상태에 따라 거르는 것은 상태마다 판단이 필요하다 |
| J9 | enum은 기존 값 뒤에 `compact`를 붙인다 | 기존 순서를 보존한다 |
| J10 | O12 하네스의 시나리오는 바꾸지 않는다 | `--compare`는 두 capture의 사례 집합이 같아야 한다(`mcp-response-capture.mjs:270-272`). `compact`는 단위 테스트로 확인한다 |
| J11 | 안내 문장은 `coordination-common.md` 규칙 1에 둔다 | 런타임을 호출할 때 읽는 절이고, `arc_status_batch` 안내가 이미 여기에 있다. `handoff-common.md:152`는 기각 |
| J12 | `src/mcp`에 새 파일을 만들지 않는다 | 생성물과 패키지 목록을 늘리지 않는다 |
| J13 | 크기 상한을 두지 않고 측정해 보고한다 | 2026-12-17 J7과 같다 |
| J14 | 결정 도구에 `compact`가 들어오는 것은 스키마 검사로만 막는다 | 기존 `view` 처리와 같다. 핸들러에 별도 방어를 두지 않는다 |

### 12.3 이미 답이 나온 항목

- 요약은 MCP 계층에서만 하고 런타임은 그대로 둔다: 2026-12-17 spec 1.3, 8절
- 생성물 갱신 방법: `scripts/build-mcp.mjs`, `scripts/update-manifest.mjs`, `tests/node/fixtures/installed-layout.mjs --write`
- 전체 회귀 테스트는 spec이 정하지 않는다. plan 작업에서 사용자가 정한다
