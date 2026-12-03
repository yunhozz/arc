# PR #98 후속 조치와 실행 시간 오기재 방지 설계

- 날짜: 2026-12-03
- 상태: v3 승인(`user:2026-12-03:revision-approval-v3`). 개정 내용은 문서 끝의 개정 이력을 본다.
- 소스와 실행 대상: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/playwright-chromium-service`, HEAD `520b6a631438f3514803b57209f59ea79a4f32f3`. 현재 checkout의 현재 브랜치를 그대로 쓴다.
- 경로·깊이: Architectural(A2), 위험 높음, spec 1개 + plan 1개, 각각 승인
- 짝 plan: `docs/superpowers/plans/2026-12-03-pr98-followups.md`
- 줄 번호는 위 HEAD 기준이다.

## 1. 배경과 목적

PR #98 본문에는 하네스 오류 H1–H11, 비차단 nit, 미체크 계획 항목, Orchestrator 실수가 남아 있다. 사용자는 이를 조치하고, Implementer·Tester 배정 때 실행 시간이 잘못 적히는 문제도 조사해 고치도록 요청했다.

### 1.1 확인한 원인

| 항목 | 원인 | 위치 |
|---|---|---|
| 실행 시간 | `observe` 대기, 명령 1개의 상한, 역할 전체의 제한이 서로 다른 문서에 있고 명령 상한에는 수치가 없다. | `coordination-common.md:105`, `limits-common.md:31`, `verification-common.md:14,16` |
| 실행 시간 | `waitMs`가 540000을 넘으면 거부하지만 시간 문제라고 알려 주지 않는다. | `lib/runtime/role-bridge.mjs:176` |
| H1 | 서로 다른 위반이 모두 `invalid_request` 하나로 반환된다. | `command.mjs:72-74`, `role-routing.mjs:196-211,379,483-486`, `role-bridge.mjs:163,175-188` |
| H2 | 배정 intent의 target과 현재 target이 다르면 결과를 다시 적어도 계속 `mismatch`다. `assignment-end`는 `succeeded`만 받는다. | `assignment.mjs:134,196` |
| H3 | 충돌한 intent를 알려 주지 않는다. | `assignment.mjs:159-167` |
| H4 | `versions`는 init 때만 쓰이고, 다르면 모든 명령을 보류한다. | `bootstrap.mjs:17-22,33`, `evaluate.mjs:140` |
| H5 | 문서를 바꾼 커밋은 같은 워크플로가 기록한 것만 인정한다. | `assignment.mjs:13,59-67` |
| H6 | 동작 문제가 아니다. `resume`은 lease의 `resultPath`를 최신 segment로 바꾼다. 안내가 없다. | `role-bridge.mjs:248,268` |
| H8 | `requiredChecks`가 비면 task 등록과 수용이 모두 거부된다. 안내가 없다. | `verification.mjs:88`, `acceptance.mjs:29` |
| nit | 읽기 허용은 realpath인데 실행 인자는 `process.execPath`다. | `host-service.mjs:245-251` |
| 검증 시간 | 설치 테스트 2개가 사례마다 설치를 반복한다. 프로파일한 사례에서 실행 시간의 약 57%가 `fsync`다. | `tests/node/install-mode-n-platform.test.mjs`, `legacy-profile-cleanup.test.mjs`, `lib/safe-fs/index.mjs:23` |

표에서 경로를 줄인 런타임 파일은 `lib/runtime/`, `*-common.md`는 `shared/skill/references/` 아래에 있다.

### 1.2 확인하지 못한 것

- 사용자는 brief에 590000ms를 적었고 bridge가 실행을 거부했다고 말했다. 실제 호출과 거부 주체는 기록에서 찾지 못했다.
- 이 PC 기록에서 찾은 590000은 출력한 40건 모두 Bash 명령 제한값이었다. 두 값을 혼동했다는 설명은 추정이다.
- 이 설계는 런타임 입력과 brief 작성 규칙을 모두 고친다. 런타임은 brief 본문을 검사하지 않으므로, 역할이 스스로 거부하는 경우까지 완전히 막지는 못한다.

## 2. 목표 · 비목표 · 반목표

### 목표

- G1. Orchestrator가 쓰는 bridge 대기값을 10분으로 통일하고 590000과 600000을 정상 처리한다.
- G2. 잘못된 `observe`·`prepare-dispatch` 요청에서 고칠 항목을 바로 알 수 있다.
- G3. 끝낼 수 없는 배정을 사용자 승인으로 폐기하고 다음 배정을 진행한다.
- G4. 설치본 갱신으로 멈춘 워크플로를 사용자 승인으로 같은 워크플로에서 이어간다.
- G5. H5–H11과 Orchestrator 실수의 빠진 안내를 채운다.
- G6. claude, codex, gemini, grok을 같은 코드와 규칙으로 다룬다.
- G7. 전체 회귀에서 300초 제한으로 취소된 설치 테스트 2개의 실행 시간을 줄인다.

### 비목표

- AC9 Claude 실제 확인과 이전 계획의 F3 체크(다른 호스트 세션 필요)
- Gemini·Grok 측정(별도 브랜치와 워크플로의 Spike, 착수 때 대상과 호출 예산을 사용자와 정함)
- 다른 워크플로의 기록을 가져오는 기능, Tester 검사 없는 수용 경로
- 역할 제한 60분·20분 변경
- `run-dispatch`, `resume`, `cancel`, `cleanup-dispatches`의 세부 값 검사
- 설치본 갱신, push, PR 생성(각각 별도 승인)
- 권한 위반 감지의 원인별 처리(후속 과제), 두 파일 밖의 테스트 속도 개선, 테스트 파일 분할

### 반목표

- 전환이나 폐기가 문서 승인, Tester 검사, 수용, 커밋 확인을 대신하면 안 된다.
- 결과가 불확실한 커밋이나 외부 작업이 전환으로 사라지면 안 된다.
- 거부 상세가 brief, 경로, 비밀값 같은 입력값을 되돌려 주면 안 된다.
- 기존 상태 파일과 lease를 읽지 못하게 되면 안 된다.

## 3. 선택한 방식

| 방식 | 내용 | 판단 |
|---|---|---|
| A. 안내 중심 | 경고와 보류 이유만 보강 | 갱신으로 멈춘 워크플로를 이어갈 수 없다. |
| **B. 같은 워크플로 이어가기** | 승인 기록 뒤 새 버전으로 전환 | **사용자 선택.** 기존 승인·검증 조건을 약하게 만들지 않는다. |
| C. 인계까지 지원 | 다른 워크플로 기록 import, Tester 없는 수용 | 외부 기록의 신뢰 기준이 새로 필요하고 검증 조건이 약해진다. |

## 4. 요구: 실행 시간

### R1. 대기값

`lib/runtime/role-dispatch-policy.mjs`:

- `OBSERVE_MAX_WAIT_MS`를 `600000`으로 바꾼다. 입력 상한이다.
- `OBSERVE_WAIT_CAP_MS = 570000`을 추가하고 export한다. 한 번의 실제 대기 상한이다.
- `DEFAULT_POLICY`에 `observeWaitCapMs: OBSERVE_WAIT_CAP_MS`를 추가한다.

`lib/runtime/role-bridge.mjs`의 `recordRoleObservation`:

- `waitMs`는 0 이상 600000 이하 정수만 받는다. 생략하면 지금처럼 대기 없이 현재 상태를 반환한다.
- `:189`의 종료 시각은 `Date.now() + Math.min(waitMs ?? 0, policy.observeWaitCapMs ?? DEFAULT_POLICY.observeWaitCapMs)`다.
- `completed`, `failed`, `cancelled`, `unknown`이면 지금처럼 바로 반환한다. 상한에 닿으면 현재 상태(`starting`, `running` 등)를 기존 형식으로 반환한다.
- 대기 종료는 supervisor와 child에 어떤 동작도 하지 않는다.

### R2. 규칙

- R2-1. Orchestrator는 bridge 결과를 기다릴 때 `waitMs: 600000`을 쓴다. 대기 명령의 호스트 제한은 호스트 최대값으로 둔다. 그 최대값이 570000ms 이하인 호스트에서만 `waitMs`를 최대값보다 짧게 쓴다.
- R2-2. `starting`·`running` 반환이나 대기 명령의 중단은 실패가 아니다. 같은 `dispatchId`로 다시 `observe`한다. 이것만으로 실패 보고, 취소, 새 배정을 하지 않는다.
- R2-3. 세 시간을 구분한다. `waitMs`는 Orchestrator의 호출에만, 명령 상한은 역할 brief에 적는다. 역할 제한은 런타임이 정하며 brief로 바꿀 수 없다.
- R2-4. brief의 시간 값에는 종류, 단위, 근거를 적는다. 실행자가 쓰는 도구의 확인된 명령 상한을 넘지 않는다. 확인되지 않은 상한은 숫자를 적지 않는다.

확인된 수치는 Claude Code Bash의 기본 120000ms, 최대 600000ms뿐이다(https://code.claude.com/docs/en/env-vars, 환경 변수로 변경 가능). 나머지 플랫폼은 숫자를 적지 않는다.

## 5. 요구: 거부 상세(H1)

### R3. 응답 형식

`invalid_request`로 거부할 때 기존 응답 최상위에 선택 필드 `invalidFields`를 더한다. `reasons`, 종료 코드, `decision`은 바꾸지 않는다.

```json
{"invalidFields":[{"field":"waitMs","problem":"out_of_range","expected":"integer from 0 to 600000"}]}
```

- 각 항목은 `field`, `problem`, `expected` 세 문자열만 갖는다.
- `problem`은 `missing`, `not_allowed`, `invalid_value`, `out_of_range`, `not_matched`, `invalid_state` 중 하나다.
- `expected`는 아래 고정 문구다. 입력값을 넣지 않는다.
- 허용되지 않은 키 이름은 `/^[A-Za-z][A-Za-z0-9_.]{0,63}$/`에 맞을 때만 그대로 적고, 아니면 `<unrecognized key>`로 적는다.
- 같은 `field`는 첫 항목만 남긴다. 최대 32개다. 비어 있으면 필드를 생략한다.
- 순서는 누락 키(허용 목록 순서), 허용되지 않은 키(입력 순서), 값 문제(R5·R6 표 순서)다.
- lease에 저장하는 `reasons`와 lease 형식은 바꾸지 않는다.

### R4. 키 검사

- `command.mjs`는 `routing-status`, `prepare-dispatch`, `run-dispatch`, `observe`, `resume`, `cancel`의 누락 키와 허용되지 않은 키를 모은다.
- 누락 키의 `expected`는 `required key`, 허용되지 않은 키의 `expected`는 `key not accepted by this command`다.
- `invalidRoutingRequest(context, invalidFields = [])`로 전달한다.
- `prepare-dispatch`와 `observe`는 키 검사에 실패해도 R5·R6 1단계의 검사 결과를 함께 반환한다. 역할별 필수 항목(`planRef`, `mode`, `allowedPaths`)의 누락도 포함한다. 누락 키와 같은 `field`의 값 문제는 R3의 중복 제거로 빠진다. 이때 lease는 읽지 않는다.
- `cleanup-dispatches`, `ARC_BRIDGE_CHILD` 거부, JSON 객체가 아닌 입력은 변경하지 않는다.

### R5. `prepare-dispatch` 값 검사

`role-routing.mjs`에 순수 함수 `assignmentProblems({context, assignment, expectedRevision, planRef})`를 둔다. `validateAssignment`가 false인 입력과 이 함수가 항목을 하나 이상 반환하는 입력은 같아야 한다. 현재 host·environment 검사도 이 목록에 포함한다.

| field | 조건 | problem | expected |
|---|---|---|---|
| `hostPlatform` | 등록되지 않은 값 | `invalid_value` | `registered host platform ID` |
| `executionEnvironment` | host가 유효하고 그 host의 환경이 아님 | `invalid_value` | `execution environment of hostPlatform` |
| `workflow` | 유효한 문자열이 아님 | `invalid_value` | `workflow ID` |
| `role` | `ROUTING_ROLES`가 아님 | `invalid_value` | `arc_scouter, arc_architect, arc_planner, arc_implementer, arc_tester, arc_reviewer` |
| `requestId`, `taskId`, `expectedRevision` | 1–256자 조건 위반 | `invalid_value` | `1 to 256 characters without control characters` |
| `toolAccess` | `validateToolAccess`가 null | `invalid_value` | `toolAccess request allowed for this role` |
| `planRef` | implementer에서 없음 | `missing` | `required for arc_implementer` |
| `planRef.documents[<n>].approvedSha256`, `.pendingSha256` | 값이 있고 해시 형식이 아님(n은 0–15) | `invalid_value` | `sha256:<64 lowercase hex>` |
| `planRef` | 그 밖의 이유로 정규화 실패 | `invalid_value` | `complete document set or omission for the depth` |
| `planRef` | implementer가 아닌 역할에서 있음 | `not_allowed` | `arc_implementer only` |
| `mode` | tester에서 없음 | `missing` | `task, final, baseline` |
| `mode` | tester에서 다른 값 | `invalid_value` | `task, final, baseline` |
| `mode` | tester가 아닌 역할에서 있음 | `not_allowed` | `arc_tester only` |
| `allowedPaths` | implementer에서 없음 | `missing` | `non-empty list of worktree-relative paths` |
| `allowedPaths` | implementer에서 빈 목록이거나 형식 오류 | `invalid_value` | `non-empty list of worktree-relative paths` |
| `allowedPaths` | tester에서 형식 오류 | `invalid_value` | `list of worktree-relative paths` |
| `allowedPaths` | 나머지 역할에서 있음 | `not_allowed` | `arc_implementer or arc_tester only` |

- 역할이 유효하지 않으면 `toolAccess` 이후의 역할별 검사를 건너뛴다.
- 해시 항목을 반환했고 그 밖의 정규화 실패가 함께 있는지 구분할 필요는 없다. 해시 항목이 있으면 `planRef` 항목은 생략한다.
- 키가 맞고 role이 `arc_qa` 계열이면 지금처럼 `legacy_role_arc_qa`를 반환하며 `invalidFields`는 없다.

### R6. `observe` 값 검사

`role-bridge.mjs`에 순수 함수 `observationProblems`를 둔다.

1단계. lease를 읽기 전의 거부 조건은 지금의 `:175-178`과 같다.

| field | 조건 | problem | expected |
|---|---|---|---|
| `hostPlatform`, `executionEnvironment`, `workflow` | R5와 같은 조건 | R5와 같음 | R5와 같음 |
| `cwd` | 문자열이 아님 | `invalid_value` | `absolute workspace path` |
| `dispatchId` | ID 형식 위반 | `invalid_value` | `dispatch ID` |
| `waitMs` | 정수가 아님 | `invalid_value` | `integer from 0 to 600000` |
| `waitMs` | 범위 밖 정수 | `out_of_range` | `integer from 0 to 600000` |
| `event` | 알 수 없는 값 | `invalid_value` | `started, completed, failed, cancelled` |
| `nativeAgentId` | 문자열 조건 위반 | `invalid_value` | `1 to 256 characters without control characters` |

`waitMs`의 `expected` 숫자는 `policy.observeMaxWaitMs`로 만든다.

2단계. lease를 읽은 뒤의 거부 조건도 지금과 같다.

| field | 조건 | problem | expected |
|---|---|---|---|
| `dispatchId` | lease가 없거나 워크플로 또는 host가 다름 | `not_matched` | `dispatch of this workflow and host` |
| `waitMs` | native인데 있음 | `not_allowed` | `bridge dispatches only` |
| `event` | native인데 없음 | `missing` | `required for native dispatches` |
| `event` | bridge인데 있음 | `not_allowed` | `native dispatches only` |
| `nativeAgentId` | bridge인데 있음 | `not_allowed` | `native dispatches only` |
| `event` | 현재 lease 상태에서 허용되지 않음 | `invalid_state` | `lease state: <허용 상태를 쉼표로 연결>` |
| `nativeAgentId` | `event`가 `started`인데 없음 | `missing` | `required with event started` |
| `nativeAgentId` | `event`가 있고 `started`가 아닌데 있음 | `not_allowed` | `only with event started` |

- `nativeAgentId`와 `event`의 조합 문제는 1단계에서 거부가 이미 정해졌을 때 함께 적는다. 조합 문제만으로 1단계 거부를 새로 만들지 않는다. lease를 읽지 못한 경우의 `activation_unverified` 순서를 유지하기 위해서다.
- 없는 dispatch와 다른 워크플로의 dispatch는 같은 응답을 반환한다.

## 6. 요구: 배정 폐기와 충돌 표시(H2·H3)

### R7. `assignment-discard` 기록

`record`의 evidence kind에 `assignment-discard`를 추가한다. data는 정확히 다음 키를 갖는다.

```json
{"intentId":"…","taskId":"…","agentId":"… 또는 null","endedRef":"…","approvalRef":"…"}
```

- `agentId`는 문자열이거나, 역할을 시작하지 않았고 기록된 agent가 없을 때 `null`이다. 나머지는 빈 문자열이 아닌 문자열이다.
- `endedRef`는 역할이 끝났거나 시작하지 않았다는 근거, `approvalRef`는 사용자 승인 메시지다. 한 승인이 여러 intent를 특정했다면 같은 `approvalRef`를 여러 기록에 쓸 수 있다.
- `assignment.mjs`의 `evaluateAssignmentDiscard`가 다음 순서로 판정한다. `evaluate.mjs`에서 target, versions, revision 검사 뒤 `assignment-end`와 같은 위치에서 호출한다.

| 순서 | 보류 조건 | 이유 문구 |
|---|---|---|
| 1 | actor가 orchestrator가 아님 | `Orchestrator records assignment discard` |
| 2 | 같은 task의 `assign-agent` intent가 `prepared`·`unknown`·`mismatch`가 아님 | `Unresolved assignment intent required` |
| 3 | 이 intent의 `state.results`에 agentId가 있는데 입력 agentId가 그중 하나가 아님 | `Recorded agent ID required` |
| 4 | 이 task에 `prepared`·`unknown`·`mismatch` 커밋 intent가 있음 | `Record the unresolved commit result before discarding the assignment` |

보류의 ruleId는 `cooperative.assignment-discard`다. 허용할 때도 같은 ruleId를 쓴다.

### R8. 폐기의 효과

- intent의 `status`를 `cancelled`로 바꾸고 `discarded: {requestId, messageRef, endedRef, approvalRef, revision}`을 붙인다. `revision`은 저장되는 revision이다.
- 기록된 agentId와 입력 agentId를 합친 각 ID마다 `state.assignments`에 다음 항목을 추가한다.
  `{intentId, taskId, agentId, status: 'discarded', source: 'operator-attested', identityVerified: false, discarded}`
- 이 intent에 묶인 미해소 `unresolved` 항목에 `resolvedBy: requestId`를 적는다. 대상은 아래뿐이다.
  - kind가 `stale-result` 또는 `target-changed`이고, `entry.intentId`가 이 intent이거나 `state.audit`에 같은 `revision`과 이 `intentId`를 가진 항목이 있음
  - kind가 `unmatched-result`이고 `entry.requestId`가 이 intent임
- `versions-changed`는 폐기로 해소하지 않는다.
- task, 검사, 수용, 커밋, 결과 기록, 작업 파일은 바꾸지 않는다. 커밋된 task의 배정도 폐기할 수 있다.
- 폐기한 agent는 `state.assignments`에 남으므로 기존 `independent`와 `checkEvidence` 검사에 따라 Tester나 Reviewer가 될 수 없다.
- 폐기 뒤에는 기존 조건에 따라 새 배정을 준비할 수 있다.
- 폐기한 intent의 결과는 다시 기록하지 않는다. 기존 `cooperative.assignment-terminal` 보류를 유지한다.

### R9. 상태 검사

`cooperative-schema.mjs`:

- `intent.discarded`가 있으면 위 다섯 키와 형식, `status === 'cancelled'`, `operation === 'assign-agent'`를 검사한다.
- 배정이 `status: 'discarded'`이거나 `discarded`를 가지면 둘 다 있어야 하고 같은 형식이어야 한다.
- 저장된 `assignment-discard` record의 data를 R7 형식으로 검사한다.
- 새 필드가 없는 기존 상태는 그대로 통과한다.

### R10. 충돌 배정 표시

`cooperative.assignment-active` 보류에 `conflicts` 배열을 더한다. ruleId와 보류 조건은 바꾸지 않는다. 순서는 `state.intents` 순서다.

```json
{"conflicts":[{"intentId":"…","taskId":"…","status":"mismatch","cause":"paths","nextActions":["record-result","assignment-discard"]}]}
```

- `cause`는 처음 맞는 하나다: `correlation`, `task`, `paths`.

| 조건 | `nextActions` |
|---|---|
| `prepared`·`unknown`·`mismatch` | `["record-result","assignment-discard"]` |
| `succeeded`, task 미완료, 배정이 `ended`가 아님 | `["commit-task","assignment-end"]` |
| `succeeded`, task 완료, `cause`가 `task` | `["add-new-task"]` |
| `succeeded`, `cause`가 `correlation`이고 task 완료 또는 배정이 `ended` | `["use-new-correlation"]` |

완료된 task와 종료된 배정은 기존 조건에서 경로 충돌이 되지 않으므로 그 밖의 조합은 없다.

이유 문구는 `Resolve the conflicting assignments before preparing another`다. `assignment-end`의 조건은 바꾸지 않는다.

## 7. 요구: 버전 전환(H4)

### R11. 보류 응답

`evaluate.mjs:140`의 `cooperative.versions` 보류에 다음을 더한다.

```json
{"versionChange":{"from":{…},"to":{…},"blockers":[{"code":"unresolved-commit","ids":["…"]}]},"nextActions":["record-unexecuted-commit-failed","resolve-with-previous-version"]}
```

`from`은 `state.versions`, `to`는 관찰한 versions다. blocker는 다음 다섯 가지이며 이 순서로 적는다.

| code | 조건 | ids | nextAction |
|---|---|---|---|
| `incompatible-version` | `policy` 또는 `runtime` 라벨이 다름 | 빈 배열 | `start-new-workflow` |
| `planning-incomplete` | planner stage가 pending이거나 call이 `reserved`·`unknown`, `planner-call` intent가 미종결, 또는 `targetTransitions`가 없는 targetIntent가 있음 | stage ID, intent requestId, targetIntent ID | `start-new-workflow` |
| `unresolved-commit` | 커밋 intent가 미종결 | requestId | `record-unexecuted-commit-failed`, `resolve-with-previous-version`(R15에 따라 하나를 고름) |
| `unresolved-external` | 외부 작업 intent가 미종결 | requestId | `resolve-with-previous-version` |
| `unresolved-intent` | `assign-agent`, `check`, `review`는 제외하고, 위 종류에도 속하지 않는 intent가 미종결 | requestId | `resolve-with-previous-version` |

- 미종결은 `prepared`, `unknown`, `mismatch`다. `ids`는 조건을 적은 순서, 같은 조건 안에서는 상태 배열 순서이며 중복을 뺀다.
- blocker가 없으면 `nextActions`는 `["record-version-transition"]`이다. 있으면 해당 nextAction을 중복 없이 표 순서로 적는다.
- `result`와 `reconcile` 응답은 기존 형식을 유지한다.

### R12. `version-transition` 기록

`record`의 evidence kind에 `version-transition`을 추가한다. data는 정확히 `from`, `to`, `approvalRef`를 갖는다. `from`과 `to`는 정확히 `policy`, `runtime`, `policyHash`, `runtimeHash`를 갖고 `state.versions`와 같은 형식이다. `approvalRef`는 from과 to를 보여 준 뒤 받은 사용자 승인 메시지다.

`verification.mjs`의 `evaluateVersionTransition`이 판정한다. `evaluate.mjs`에서 target 검사(`:139`) 뒤, versions 검사(`:140`) 앞에서 호출한다. 그 밖의 기록은 지금처럼 `:140`에서 보류된다.

| 순서 | 보류 조건 | 이유 문구 |
|---|---|---|
| 1 | `expectedRevision`이 다름 | `Stale revision` |
| 2 | actor가 orchestrator가 아님 | `Orchestrator records the version transition` |
| 3 | 관찰한 versions가 `state.versions`와 같음 | `No version change to record` |
| 4 | `from`이 `state.versions`와 다르거나 `to`가 관찰한 versions와 다름 | `Exact recorded and observed versions required` |
| 5 | `approvalRef`가 이전 `versionHistory`에 있음 | `A new user approval is required for each version transition` |
| 6 | R11 blocker가 있음 | `Resolve the version transition blockers first` |

- 버전은 네 필드의 값으로 비교한다. 입력 JSON의 키 순서에 영향받지 않는다.
- 1번은 기존 ruleId `cooperative.revision`, 나머지는 `cooperative.version-transition`이다. 6번 응답에는 R11의 `versionChange`와 `nextActions`를 넣는다.
- `policyHash`와 `runtimeHash`는 달라도 된다.
- target이 다르면 기존 `cooperative.target` 보류가 먼저 적용된다.

### R13. 전환의 효과

`verification.mjs`의 `applyVersionTransition`이 새 상태를 만든다. `T`는 `status !== 'committed'`인 task 전체다.

| 대상 | 효과 |
|---|---|
| `state.versions` | 관찰한 versions의 복사본 |
| `state.versionHistory` | 없으면 만들고 `{from, to, requestId, messageRef, approvalRef, revision, source: 'operator-attested'}` 추가 |
| `unresolved`의 미해소 `versions-changed` | `resolvedBy: requestId` |
| 그 밖의 `unresolved` | 변경 없음 |
| `T`의 checks·acceptances, final 범위 checks | `stale: true`, `invalidatedBy: {versionTransition: requestId}` |
| `T`의 check intent와 final 범위 check·review intent | `stale: true` |
| `T` 중 `accepted`인 task | `pending` |
| `T`의 나머지 task 상태 | 변경 없음(`held`와 `invalidated` 유지) |
| 승인·문서·scope·targetVersion·task 계약 | 변경 없음 |
| `assign-agent` intent와 배정 | 변경 없음 |
| findings | 변경 없음 |
| 커밋된 task와 그 checks·acceptances·commits | 변경 없음 |

- `invalidateAffectedEvidence`는 쓰지 않는다. 그 함수는 task를 `held`로 바꾸고 새 승인을 요구한다.
- 전환 뒤 `status`는 stale 검사를 다시 실행할 때까지 기존 `cooperative.verification-stale`로 보류될 수 있다. 의도한 동작이다.
- 미커밋 task는 검사 → 수용 → 커밋을, 전체 작업은 최종 리뷰를 새 버전에서 다시 받는다. 같은 task의 재검증에는 현재 Tester를, 최종 리뷰에는 현재 Reviewer를 재사용할 수 있다.
- stale이 된 intent의 결과를 남겨야 하면 새 검사를 준비하기 전에 기록한다. 늦게 기록하면 stale 검사가 최신 항목이 되어 수용을 막는다.

### R14. 상태 검사

`cooperative-schema.mjs`:

- `versionHistory`는 선택 배열이다. 각 항목은 R13의 일곱 키만 갖고 형식이 맞아야 한다.
- 인접한 항목은 앞의 `to`와 뒤의 `from`이 같아야 한다. 마지막 `to`는 `state.versions`와 같아야 한다.
- 저장된 `version-transition` record의 data를 R12 형식으로 검사한다.
- `schemaVersion`, `contractVersion`, `cooperative-9`는 유지한다.

### R15. 전환할 수 없는 미종결 작업

- 실행하지 않은 커밋은 새 버전에서 `result` `failed`로 기록한다. 응답은 hold지만 intent는 `failed`로 종결된다.
- 실행했거나 실행 여부가 불확실한 커밋과 외부 작업은 이전 ARC 버전으로 되돌린 뒤 결과를 먼저 기록한다. 설치 변경에는 사용자 승인이 필요하다.
- 계획 단계가 끝나지 않았으면 새 워크플로를 시작한다.

### R16. 기존 조건을 약하게 만들지 않는 근거

1. 전환과 폐기는 task를 수용하거나 커밋하지 않는다.
2. 문서 승인, scope, target, task 계약은 그대로이고 이후 명령은 모두 기존 검사를 거친다.
3. HEAD나 checkout이 다르면 전환도 보류된다.
4. 미커밋 증거는 모두 다시 만들고, 커밋된 증거는 다시 쓰지 않는다.
5. 불확실한 커밋·외부 작업이 있으면 전환하지 않는다.
6. 승인과 종료 근거는 기존 기록처럼 `operator-attested`다. 런타임은 형식과 일치만 확인하며 사용자 승인을 인증하지 않는다.

## 8. 요구: 문서와 잔여 항목

참조 문서의 새 문장은 영어로 쓰고 host 중립을 유지한다. 아래 문구를 그대로 쓴다.

### R17. `shared/skill/references/coordination-common.md`

- `:105`: `(0 to 540000)` → `(0 to 600000)`.
- `:105`: RP-725 문장을 다음으로 바꾼다.
  > With `waitMs`, `observe` returns only when the dispatch reaches `completed`, `failed`, `cancelled` or `unknown`, or when the shorter of `waitMs` and 570000 ms elapses; a transition such as `starting` to `running` does not end the wait.
- `:105` 끝에 더한다.
  > When waiting for a bridge result, pass `waitMs: 600000` and set the host command's own time limit to its maximum; only on a host whose maximum is 570000 ms or less, pass a `waitMs` below that maximum. A `starting` or `running` result or a cut-off wait command is not a failure: call `observe` again for the same `dispatchId`; neither alone is a reason to report failure, cancel or assign another role. An `invalid_request` denial of `prepare-dispatch` or `observe` lists each rejected input in `invalidFields` as `field`, `problem` and `expected`; correct those inputs before sending the request again.
- `:106` 끝에 더한다(H6).
  > After `resume`, read the result at the `resultPath` returned by `resume` or `observe`; the top-level `result.md` keeps the result of the first segment.
- `:201` 끝에 더한다(H9).
  > A role routed to the host's own platform runs natively and cannot request `toolAccess`, so a live check of that platform's bridge gates needs a session on another host that routes the role to that platform.

### R18. `shared/skill/references/verification-common.md`

- `**Command execution:**` 문단의 끝에 더한다. 새 문단을 만들지 않는다. `test-scope-contract.test.mjs:239-249`가 다음 문단의 순서를 고정한다.
  > Keep three time values apart: the `observe` wait belongs only in the Orchestrator's own `observe` call, the time limit of one command belongs in the role brief, and the role time limit is fixed by the runtime under [limits](limits.md) and cannot be changed by a brief. A brief states each time value with its kind, unit and source, and NEVER contains `waitMs`. A command's time limit stays within the confirmed per-command limit of the tool that the assigned executor uses, for example 600000 ms for Claude Code Bash unless its environment changes that maximum; when the limit is not confirmed, the brief states no number for it. Before sending a Tester brief, Orchestrator compares it with this paragraph and **Suite parallelism** below.
- `:128` 끝에 더한다(H8, 검사 일치).
  > `requiredChecks` MUST contain at least one descriptor, and each descriptor is a check that the plan assigns to the task's Tester. A documentation-only task registers a light check, such as a document-structure or generated-output check; the CLI has no acceptance path without a Tester check.
- `:129`의 `RuntimeHash drift stays stale/hold without automatic stored-version update/migration/reapproval.` 뒤에 더한다.
  > Only an explicit user-approved `version-transition` record under [handoff](handoff.md#initial-implementer-assignment-through-the-cooperative-cli) moves the same workflow to the observed versions.

### R19. `shared/skill/references/handoff-common.md`

- `:146` 끝에 더한다.
  > An explicit `version-transition` record (below) keeps the same workflow after an update; it renews no document approval and no check.
- `:151` 끝에 더한다.
  > Task `paths` may include spec/plan paths for progress records, but the `paths` of `assign-agent` exclude Orchestrator-owned planning documents unless the approved task edits them.
- `:152` 끝에 더한다.
  > `approvedSha256` and `pendingSha256` use the form `sha256:<64 lowercase hex>`.
- `:153` 끝에 더한다.
  > Record this result before any commit changes HEAD; a result recorded after HEAD changed becomes `mismatch`.
- `:157` 문단 뒤에 세 문단을 더한다.
  > Discard an assignment intent that stays `prepared`, `unknown` or `mismatch` with `record` `kind: "assignment-discard"` and `data: {intentId, taskId, agentId, endedRef, approvalRef}`. Every discard needs explicit user approval and evidence that the role ended or never started; Full Auto never decides it. Use `agentId: null` only when the role never started and no agent ID was recorded. A discard changes no file, check, acceptance or commit, keeps the discarded agent out of verification and permits a new assignment under the existing conditions. NEVER record another result for a discarded intent. On `cooperative.assignment-active`, read `conflicts` for the blocking intents and their next actions.

  > After an ARC update holds a workflow with `cooperative.versions`, first confirm that its running roles have ended, show the user `versionChange` and, after explicit user approval, record `kind: "version-transition"` with `data: {from, to, approvalRef}`. Each transition needs a new approval and moves only the same workflow in the same checkout at the recorded HEAD. Document approvals, committed tasks and assignments stay; uncommitted tasks need new Tester checks and acceptance, and the final review runs again. Record the result of a stale check, when it is needed as history, before preparing its replacement. Blockers hold the transition: record an unexecuted commit as `failed`, record the result of any other unresolved commit, external or other intent with the previous ARC version, and start a new workflow when planning is incomplete or the version labels differ. Changing the installed version needs its own user approval.

  > A new workflow cannot take over the approvals or committed tasks of another workflow. Prefer the version transition. When the workflow record is missing or the work moves to another machine, write a new plan that covers only the remaining work, obtain its approvals, commit it and start a new workflow from that HEAD.

### R20. `shared/skill/references/commit-common.md`

`:8`, `:10`, `:30`, `:32`의 기존 문장은 바꾸지 않는다. `:19` 문단 뒤에 두 문단을 더한다.

> Tick the checkbox of the commit step itself after acceptance and immediately before staging, so that the commit contains the tick; when that commit is not created, the tick establishes no completion and recovery decides the next action. A step that can be confirmed only after the commit stays unticked in that commit and is ticked in the next commit of the same plan; when no such commit follows, keep its result only in the canonical handoff record.

> When the host rejects command substitution in a commit message, write the message to a file outside the working tree and run `git commit -F <file>`. This changes only how the message is passed: when the host or Git rejects the commit itself, stop and report.

### R21. 운영 문서

두 언어는 같은 의미를 담는다.

`docs/harness-operation-ko.md:90`을 다음으로 바꾼다.

> `cooperative.versions`는 런타임이나 정책 버전이 바뀌면 진행 중인 plan을 보류합니다. 업그레이드 전에 작업을 끝내는 것이 가장 간단합니다. 이미 멈췄다면 실행 중인 역할이 끝났는지 확인하고, `versionChange`의 이전·새 버전을 사용자에게 보여 준 뒤 승인받아 `version-transition`을 기록합니다. 커밋된 작업과 문서 승인은 유지되고, 커밋 전 작업의 검증·수용과 최종 리뷰는 다시 수행합니다. 미종결 커밋이나 외부 작업이 있으면 전환할 수 없습니다. 실행하지 않은 커밋은 실패로 기록하고, 나머지는 이전 ARC 버전에서 결과를 먼저 기록합니다. 계획 단계가 끝나지 않았거나 `cooperative-N` 라벨이 다르면 새 워크플로를 시작합니다. 새 워크플로는 이전 워크플로의 커밋된 작업을 이어받지 못하므로 남은 작업만 담은 새 plan을 승인받아 커밋합니다. 라벨은 기존 워크플로를 이어갈 수 없는 계약 변경에서만 올립니다.

`docs/harness-operation.md:90`을 다음으로 바꾼다.

> `cooperative.versions` holds in-flight plans when runtime or policy versions change. Finishing the work before an upgrade is simplest. If a workflow is already held, confirm that its running roles have ended, show the user the old and new versions in `versionChange`, and record `version-transition` after approval. Committed tasks and document approvals stay; verification and acceptance of uncommitted tasks and the final review run again. An unresolved commit or external operation blocks the transition: record an unexecuted commit as failed, and record any other result with the previous ARC version first. Start a new workflow when planning is incomplete or the `cooperative-N` label differs. A new workflow cannot take over committed tasks of the previous workflow, so approve and commit a new plan that covers only the remaining work. Raise the label only for a contract change that existing workflows cannot continue under.

`### 유지보수와 소스 맵`의 유지보수 표에 행을 더한다(H10).

> | 개발 중 런타임 확인 | 워크트리의 런타임은 설치본과 바이트가 달라 실제 디스패치가 `activation_unverified`로 보류됩니다. 워크트리에서는 테스트만 실행하세요. 실제 디스패치는 사용자 승인을 받아 설치본을 그 빌드로 갱신하고 Configure를 적용한 뒤, 프로필이 바뀌었으면 새 세션에서 확인합니다. 진행 중인 워크플로에는 버전 전환이 필요합니다. |

영어본 `### Maintenance and source map`의 대응 행:

> | Runtime checks during development | A worktree runtime differs in bytes from the installed copy, so a live dispatch holds with `activation_unverified`. Run only tests in the worktree. For a live dispatch, update the installed copy to that build with user approval, apply Configure, and use a new session when profiles changed. Workflows in progress need a version transition. |

`:467` 항목은 그대로 두고 바로 뒤에 항목을 더한다.

> - **Playwright Chromium AC9 실측 확인** — 전체 supervisor 디스패치는 PR #98 기록상 Codex 대상에서 통과했습니다. Claude 대상은 미검증입니다. Claude 호스트에서는 Claude Tester가 native로 실행되므로 Tester를 Claude로 지정한 다른 호스트 세션에서 확인해야 합니다.

> - **Playwright Chromium AC9 live check** — According to the PR #98 record, a full supervisor dispatch passed for the Codex target. The Claude target is unverified. On a Claude host the Claude Tester runs natively, so the check needs a session on another host that routes Tester to Claude.

### R22. 이전 계획의 T4 10단계

`docs/superpowers/plans/2026-12-03-playwright-chromium-service.md:236`의 `- [ ] **10`을 `- [x] **10`으로 바꾸고 바로 아래에 한 줄을 더한다.

> `  - 진행 기록(2026-12-03): PR #98 본문 기준, 520b6a63 설치본으로 Codex Tester bridge 실제 디스패치 통과. 이 PC에는 실행 기록이 없어 새로 측정하지 않음.`

`:200`의 F3와 나머지 줄은 바꾸지 않는다.

### R23. symlink Node

`lib/runtime/host-service.mjs:251`의 `SANDBOX_EXEC` 인자에서 `process.execPath`를 `:245`의 `execPath`로 바꾼다. 프로필의 읽기 허용은 바꾸지 않는다.

### R24. 규칙 고정

- `rule-pins.json`의 RP-725 text를 R17 문장으로 바꾼다.
- 다음 세 문장을 네 플랫폼에 고정한다. ID는 RP-958, RP-959, RP-960이다. `origin`은 이 spec 경로와 요구 ID다.

| ID | doc | category | text |
|---|---|---|---|
| RP-958 | coordination | prohibition | 표 아래 인용문 |
| RP-959 | handoff | approval | `Every discard needs explicit user approval and evidence that the role ended or never started; Full Auto never decides it.` |
| RP-960 | handoff | approval | `Each transition needs a new approval and moves only the same workflow in the same checkout at the recorded HEAD.` |

RP-958의 text:

> A `starting` or `running` result or a cut-off wait command is not a failure: call `observe` again for the same `dispatchId`; neither alone is a reason to report failure, cancel or assign another role.

- 고정 문장을 다른 테스트 파일에 복사하지 않는다(`rule-pins.test.mjs:129-169`).

### R25. 느린 설치 테스트

- `tests/node/fixtures/no-fsync.mjs`를 새로 만든다. `lib/safe-fs/index.mjs`의 `FileHandle.prototype.sync`와 `DirectoryHandle.prototype.sync`를 `this.stat()`만 호출하는 함수로 바꾼다. 닫힌 handle에서 오류가 나는 동작은 유지된다.
- `install-mode-n-platform.test.mjs`와 `legacy-profile-cleanup.test.mjs`만 이 fixture를 import한다. `node --test`는 파일마다 별도 프로세스를 쓰므로 다른 테스트에는 영향이 없다.
- 제품 코드의 `sync`, 두 파일의 사례와 단언은 바꾸지 않는다. `package.json`과 `run-suites.mjs`도 바꾸지 않는다.
- 근거: 2026-12-03 이 PC에서 같은 교체를 preload로 적용해 파일 하나씩 실행했다. 58.8초(60개 통과), 84.5초(71개 통과)였다. 2026-12-02 Tester 기록의 단독 실행은 약 155초와 227초였다. 실행 환경이 달라 정확한 비율은 아니다.
- 한계: 전체 회귀의 병렬 부하에서 300초 안에 끝나는지는 전체 회귀가 승인되어야 확인된다. 그 전까지는 unverified다.

## 9. 파일 범위

### 변경

| 파일 | 요구 |
|---|---|
| `lib/runtime/role-dispatch-policy.mjs` | R1 |
| `lib/runtime/role-bridge.mjs` | R1, R3, R6 |
| `lib/runtime/role-routing.mjs` | R3–R5 |
| `lib/runtime/command.mjs` | R4 |
| `lib/runtime/assignment.mjs` | R7, R8, R10 |
| `lib/runtime/cooperative.mjs` | R8, R13 적용 |
| `lib/runtime/cooperative-schema.mjs` | R7, R9, R12, R14 |
| `lib/runtime/evaluate.mjs` | R7, R11, R12 |
| `lib/runtime/verification.mjs` | R11–R13 |
| `lib/runtime/host-service.mjs` | R23 |
| `shared/skill/runtime/`의 위 10개 파일 | 생성 명령으로 재생성 |
| `shared/skill/references/coordination-common.md`, `verification-common.md`, `handoff-common.md`, `commit-common.md` | R17–R20 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | R21 |
| `docs/superpowers/plans/2026-12-03-playwright-chromium-service.md` | R22 |
| `tests/node/role-bridge-run.test.mjs`, `role-bridge-observe-wait.test.mjs`, `role-routing-dispatch.test.mjs`, `runtime-assignment.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-verification.test.mjs`, `runtime-schema.test.mjs`, `runtime-workflow.integration.test.mjs`, `host-service.test.mjs` | 새 동작 |
| `tests/node/fixtures/no-fsync.mjs`(신규), `tests/node/install-mode-n-platform.test.mjs`, `tests/node/legacy-profile-cleanup.test.mjs` | R25(두 테스트 파일은 import 한 줄만) |
| `tests/node/runtime-versions.test.mjs` | `baselineHash` 값만 |
| `tests/node/fixtures/rule-pins.json` | R24 |
| `tests/node/fixtures/instruction-contracts.json` | `protected`의 `evaluate.mjs` 원본·복제본 해시 2개만 |
| `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` | 생성 명령으로 갱신 |

### 변경 없음

| 대상 | 이유 |
|---|---|
| `lib/runtime/bootstrap.mjs` | 라벨과 모듈 목록 유지 |
| `lib/safe-fs/index.mjs`, `tests/node/fixtures/install-mode.mjs`, `tests/node/run-suites.mjs` | 제품의 디스크 동기화와 공유 fixture 유지 |
| `lib/runtime/store.mjs` | 저장은 기록 종류에 따라 나뉘지 않음 |
| `lib/runtime/acceptance.mjs`, `external.mjs`, `target-preparation.mjs` | 수용·커밋·외부 작업·대상 준비 조건 유지 |
| `lib/runtime/role-dispatch-store.mjs`, `role-supervisor.mjs` | lease 형식과 역할 제한 유지 |
| `lib/policy/role-policy.json`, 역할 프로필과 fragment, 플랫폼별 `skill/` 파일 | 역할 권한과 플랫폼별 규칙이 바뀌지 않음 |
| `planning-common.md`, `limits-common.md`, `handoff-worktree.md` | 기존 문장과 충돌하지 않음 |
| `tests/test_harness_contract.py`, `tests/test_arc_policy.py`, `tests/node/test-scope-contract.test.mjs` | 고정된 기존 규칙과 문단 순서 유지 |
| `tests/node/composite-live.test.mjs` | `cooperative-9`와 540000이 계속 유효 |
| `tests/installer-parity.json` | 설치 선택과 경로 계약이 바뀌지 않음 |
| `README.md`와 번역본 | 사용법이 바뀌지 않음 |

이 목록을 벗어난 변경이 필요하면 구현을 멈추고 spec 개정을 먼저 승인받는다.

## 10. 오류와 호환성

- 새 런타임을 설치하면 `runtimeHash`가 바뀐다. 진행 중인 cooperative 워크플로는 한 번 보류되며 R12로 이어갈 수 있다. 라벨이 `cooperative-9`인 기존 워크플로도 대상이다.
- 설치 뒤 composite 라우팅은 기존 규칙대로 Configure를 다시 적용해야 한다.
- 이전 런타임은 `versionHistory`와 `discarded`를 검사하지 않지만 전체 상태를 읽을 수 있다. 이전 버전으로 돌아가면 다시 `cooperative.versions`로 보류된다. 이전 버전에는 전환 기능이 없다.
- 이 작업이 끝날 때까지 설치본을 갱신하지 않는다. 그동안 실제 `observe`에는 현재 설치본의 상한인 540000 이하를 쓴다.
- 새 기록과 응답은 기존 `assertSecretFree` 검사를 그대로 거친다.

## 11. 수용 기준

| ID | 기준 | 요구 | 확인 |
|---|---|---|---|
| AC1 | `waitMs` 590000과 600000을 받고 600001, -1, 1.5를 거부한다. | R1, R6 | `role-bridge-run`, `role-bridge-observe-wait` |
| AC2 | 짧은 값으로 주입한 `observeWaitCapMs`에서, 그보다 긴 `waitMs`는 상한에 `running`을 반환하고 짧은 `waitMs`는 지정값에 반환한다. 종료 상태는 즉시 반환한다. 반환 뒤 lease와 supervisor가 그대로다. 기본 정책값은 600000과 570000이다. | R1 | `role-bridge-observe-wait` |
| AC3 | 누락 키, 허용되지 않은 키, 범위 초과를 함께 보내면 한 응답에 모두 나오고 순서·중복 제거·32개 제한이 맞다. | R3, R4 | `role-bridge-run`, `role-routing-dispatch` |
| AC4 | R5 표의 각 행이 정해진 항목을 반환한다. 기존에 허용된 요청은 계속 허용되고 거부된 요청은 계속 `invalid_request`다. `arc_qa`는 기존 사유를 유지한다. | R5 | `role-routing-dispatch` |
| AC5 | R6 표의 각 행이 정해진 항목을 반환한다. 없는 dispatch와 다른 워크플로의 dispatch는 응답이 같다. 응답에 입력값이 나타나지 않는다. | R3, R6 | `role-bridge-run` |
| AC6 | 세 미종결 상태의 배정을 폐기할 수 있다. R7 표의 각 조건은 보류된다. | R7 | `runtime-assignment` |
| AC7 | 폐기 뒤 같은 task와 같은 경로의 다음 배정이 허용된다. 폐기한 agent는 Tester와 Reviewer로 거부된다. 관련 `unresolved`만 해소된다. task·검사·수용·커밋·결과는 바뀌지 않는다. | R8 | `runtime-assignment`, `runtime-cooperative` |
| AC8 | 새 필드가 없는 기존 상태를 읽고, 잘못된 `discarded`와 `versionHistory`를 거부한다. | R9, R14 | `runtime-schema` |
| AC9 | 충돌 응답이 원인별 `conflicts`와 `nextActions`를 담고 보류 조건은 이전과 같다. | R10 | `runtime-assignment` |
| AC10 | 버전 보류가 `versionChange`와 R11의 다섯 blocker, `nextActions`를 정확히 반환한다. | R11 | `runtime-verification`, `runtime-cooperative` |
| AC11 | `policyHash`만, `runtimeHash`만, 둘 다 바뀐 경우 승인 기록으로 전환된다. R12 표의 각 조건과 target 차이는 보류되고 versions를 바꾸지 않는다. | R12 | `runtime-cooperative` |
| AC12 | R13 표의 각 효과가 맞고, 커밋된 task의 검사·수용·커밋 항목은 전환 전후가 같다. | R13 | `runtime-verification`, `runtime-cooperative` |
| AC13 | 커밋된 task 하나와 수용된 미커밋 task 하나에서 전환 → 재검사 → 재수용 → 커밋 → 최종 리뷰가 통과한다. | R13 | `runtime-workflow.integration` |
| AC14 | 새 버전에서 실행하지 않은 커밋을 `failed`로 기록하면 전환할 수 있다. 전환 전 `mismatch`가 된 배정은 전환 뒤 성공 결과를 기록할 수 있다. | R13, R15 | `runtime-cooperative` |
| AC15 | 참조 문서에 R17–R20 문구가 있고 RP-725와 RP-958–960이 네 플랫폼에서 통과한다. | R17–R20, R24 | `rule-pins`, `composite-instructions`, `test-scope-contract`, `instruction-language` |
| AC16 | 운영 문서의 두 언어가 R21의 같은 의미를 담고, 이전 계획은 R22의 두 줄만 다르다. | R21, R22 | diff 검토 |
| AC17 | symlink와 일반 Node 모두 실행 인자가 realpath이고 프로필 허용은 이전과 같다. | R23 | `host-service` |
| AC18 | 런타임 복제본, manifest, 설치 배치 golden, `baselineHash`가 현재 소스와 맞고 라벨은 `cooperative-9`다. | 9절 | 12절 명령 |
| AC19 | 변경 파일이 9절의 범위 안에 있고 F3와 기존 승인 줄이 그대로다. | 9절 | `git diff` |
| AC20 | 두 설치 테스트가 각각 `--test-timeout=300000`으로 통과하고 사례 수가 71개와 60개 그대로다. 두 파일의 diff는 import 한 줄이다. 소요 시간은 보고하되 합격 조건으로 쓰지 않는다. | R25 | 두 테스트 파일, `git diff` |

## 12. 검증

- task 검증은 바뀐 모듈과 파일의 관련 테스트만 실행한다. 구현은 실패하는 테스트를 먼저 확인한다.
- `role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`는 별도 명령에서 `--test-concurrency=1`로 실행한다.
- 버전 변경은 저장된 `versions`를 바꾸거나 `runtime-workflow.integration.test.mjs:205-216`처럼 격리한 런타임 복사본을 바꿔 재현한다. `cooperativeVersions` 주입 인자는 추가하지 않는다.
- 두 설치 테스트는 R25를 구현하는 task에서 실행한다.
- 실제 10분을 기다리는 테스트를 만들지 않는다. 짧은 정책값을 주입한다.
- 생성·검사 명령:
  - `node scripts/update-runtime-assets.mjs`, `node scripts/update-runtime-assets.mjs --check`
  - `node scripts/update-manifest.mjs`, `node scripts/update-manifest.mjs --check`
  - `npm run check:role-policy`
  - `node tests/node/fixtures/installed-layout.mjs --diff`로 바뀐 해시가 9절 파일뿐인지 확인한 뒤 `--write`
  - `node scripts/check-installer-parity.mjs`
- 최종 검증은 모든 계약 테스트와 검사 스크립트를 실행한다. 공유 런타임과 공개 입력이 바뀌므로 trigger (1)과 (4)의 대체 검사가 필요하다. 세부 목록은 plan에서 정한다.
- 전체 회귀는 사용자가 승인하지 않았으므로 실행하지 않는다.
- 위험이 높으므로 최종 검증 뒤 독립 Reviewer가 전체 변경을 검토한다. 중점은 전환으로 낡은 증거가 살아남는 경로, 폐기로 독립성 검사를 피하는 경로, 거부 상세의 정보 노출이다.
- 이 브랜치의 런타임으로 실제 디스패치를 확인하지 않는다. 설치 뒤 확인은 별도 승인 대상이다.

## 13. 위험과 한계

| 위험 | 대응 |
|---|---|
| 570000ms와 호스트 10분 제한 사이의 여유가 부족해 대기 명령이 끊김 | supervisor는 분리 실행된다. R2-2에 따라 다시 관찰한다. |
| 사용자 승인 없이 폐기·전환을 기록 | 런타임이 인증할 수 없다. 규칙과 감사 기록으로 관리한다. |
| 전환 뒤 stale 결과를 늦게 기록해 수용이 막힘 | R19 문구로 순서를 안내한다. 검사를 다시 실행하면 풀린다. |
| 다른 task의 Tester ID를 Implementer 결과로 잘못 기록한 배정을 폐기하면 그 ID도 `discarded` 배정이 됨 | 미커밋 task의 그 Tester 검사는 수용 근거로 쓸 수 없고 새 Tester가 다시 검사한다. 커밋된 task의 기록은 그대로다. |
| 새 문장이 읽지 않은 고정 문장과 충돌 | AC15의 테스트로 확인한다. 범위 밖 수정이 필요하면 멈춘다. |
| PR #98 브랜치에 커밋하므로 push하면 PR에 섞임 | 사용자가 실행 위치 1을 골랐다. push는 별도 승인이다. |

## 14. 결정 기록

| ID | 결정 | 선택 | 거부한 대안과 이유 | 결과 |
|---|---|---|---|---|
| D1 | 대기값 | 사용자: "waitMs를 10분 단위로 설정하도록 해", "10분으로 통일" | 540000 유지: 590000 오기재가 계속 거부된다. | 입력 0–600000, Orchestrator는 600000 사용 |
| D2 | 조기 반환 | 사용자 승인(섹션 1): 570000 | 600000까지 대기: 호스트 명령이 먼저 끊길 수 있다. | 9분 30초에 현재 상태 반환 |
| D3 | H4·H5·H8의 방식 | 사용자: "B" | A: 멈춘 워크플로를 이어갈 수 없다. C: 신뢰 기준이 새로 필요하고 검증이 약해진다. | 같은 워크플로 전환, H5·H8은 안내 |
| D4 | 배정 폐기 | 사용자 승인(섹션 2): 종료 근거와 사용자 승인 필요 | 늦은 결과의 자동 성공 처리: 커밋 계보 판단이 복잡하고 폐기로 충분하다. | 새 기록 1종 |
| D5 | 전환 범위 | 사용자 승인(섹션 2): 정책·런타임 해시 변경 허용, 라벨 차이 거부 | 해시 변경 거부: 문제를 풀지 못한다. 모두 허용: 호환되지 않는 계약까지 이어진다. | 새 기록 1종, 선택 필드 1개 |
| D6 | 전환 뒤 증거 | 사용자 승인(섹션 2): 커밋된 것은 유지, 미커밋은 재검증 | 전부 유지: 새 게이트를 거치지 않는다. 전부 무효: 커밋된 작업을 이어갈 수 없다. | R13 |
| D7 | 문서와 잔여 항목 | 사용자 승인(섹션 3) | 기존 규칙 재작성: 중복과 고정 문장 충돌이 생긴다. | 빠진 내용만 추가 |
| D8 | 범위와 실행 위치 | 사용자: "승인, 1" | 새 브랜치, 새 worktree: 선택하지 않았다. | 현재 브랜치에서 진행, PR #98에 포함됨 |
| D9 | 남기는 항목 | PR #98의 기존 결정: AC9 Claude·F3·Gemini·Grok 분리 | 이번 작업에 포함: 다른 호스트나 호출 예산이 필요하다. | 비목표 |
| D10 | 거부 상세 위치 | 저자 판단: 최상위 `invalidFields` | `reasons` 확장: lease 저장 형식에 영향을 준다. 새 사유 코드: 기존 호출자와 테스트가 깨진다. | 기존 코드 유지 |
| D11 | 전환의 구현 | 저자 판단: 전용 함수 | `invalidateAffectedEvidence` 재사용: task가 `held`가 되고 문서 승인을 다시 요구한다. | R13 |
| D12 | builder check | R3–R14가 공유 계약이라 수행함. 이미 답이 있는 항목 2건(RP-958 전문, 버전 변경 재현 방법)을 문서에 반영하고, 작은 판단 4건을 J42–J45로 기록함 | 생략: 조건에 해당해 생략할 수 없다. | 사용자에게 물을 항목 없음 |
| D13 | 느린 설치 테스트 | 사용자: "spec에 개선 1번만 같이 넣어줘."(2026-12-03, 시작 요약 뒤 추가된 범위) | 개선 2번(권한 위반 감지)도 포함: 사용자가 선택하지 않아 후속 과제로 둔다. | R25, AC20 |

## 15. 저자 판단 전체 목록

| ID | 판단 | 이유 |
|---|---|---|
| J1 | 설치본은 이 작업이 끝난 뒤 갱신한다. | 진행 중인 워크플로가 보류된다. |
| J2 | F3는 AC9 Claude 확인 뒤 체크한다. | PR #98의 판단이다. |
| J3 | Gemini·Grok 측정은 별도 워크플로로 둔다. | PR #98의 사용자 결정이다. |
| J4 | 시간 규칙은 host 중립이고 확인된 수치만 적는다. | 추측한 수치가 오기재의 원인이 된다. |
| J5 | 조기 반환은 570000ms다. | 600000과 590000 제한에서 각각 30초와 20초가 남는다. |
| J6 | 대기 명령의 제한은 호스트 최대값으로 둔다. | 기본 제한이 짧으면 대기가 먼저 끊긴다. |
| J7 | `waitMs`를 brief에 적지 않는다. | 역할이 쓰는 값이 아니다. |
| J8 | 역할 제한 60분·20분을 유지한다. | 사용자 결정은 대기값에만 해당한다. |
| J9 | H6은 안내만 보강한다. | 경로 반환은 이미 올바르다. |
| J10 | H2·H3은 코드로 해결한다. | 안내만으로는 배정을 끝낼 수 없다. |
| J11 | 거부 상세는 최상위 새 배열에 둔다. | `reasons`는 lease에 저장된다. |
| J12 | 거부 상세에 입력값을 넣지 않는다. | brief와 경로 노출을 막는다. |
| J13 | 독립적인 위반을 한 번에 반환한다. | 반복 시도를 줄인다. |
| J14 | 없는 dispatch와 다른 워크플로의 dispatch를 같게 표시한다. | 다른 워크플로의 존재를 드러내지 않는다. |
| J15 | `waitMs`를 생략하면 즉시 반환한다. | 상태 조회 동작을 유지한다. |
| J16 | RP-725 문장과 고정값을 함께 바꾼다. | 조기 반환과 모순된다. |
| J17 | 다른 라우팅 명령도 키 문제를 표시한다. `cleanup-dispatches`는 제외한다. | 같은 진입부를 쓰고, 제외한 명령은 별도 경로다. |
| J18 | 호스트 최대값이 570000 이하일 때만 `waitMs`를 줄인다. | 10분 통일의 예외를 최소화한다. |
| J19 | `cooperative-9`를 유지한다. | 라벨을 올리면 기존 워크플로가 전환하지 못한다. |
| J20 | `policyHash` 변경도 전환 대상이다. | 같은 보류가 생긴다. |
| J21 | 폐기는 항상 사용자 승인이 필요하다. | 실행 여부가 불명일 수 있다. |
| J22 | 늦은 배정 결과를 자동 성공으로 바꾸지 않는다. | 폐기로 충분하다. |
| J23 | 설치 프로그램에 경고를 넣지 않는다. | 다른 저장소의 상태를 알 수 없다. |
| J24 | 전환이 역할 종료를 강제하지 않는다. | 런타임이 관찰하지 못하므로 운영 절차로 확인한다. |
| J25 | 기존 문장 수정을 최소화한다. | 고정된 규칙과의 충돌을 줄인다. |
| J26 | T4 체크는 문서 작업 커밋에 넣는다. | 진행 기록만의 별도 커밋을 만들지 않는다. |
| J27 | `git commit -F`는 메시지 전달만 바꾼다. | 거부된 커밋을 우회하지 않는다. |
| J28 | 개발 중 설치는 매번 승인받는다. | 설치 권한은 별도다. |
| J29 | H9 안내는 호스트와 같은 플랫폼의 역할에만 적용한다. | 그 경우에만 native로 실행된다. |
| J30 | plan은 1개이고 순서대로 구현한다. | 고정값과 생성물을 함께 바꾼다. |
| J31 | 새 브랜치 이름 `fix/pr98-followups`는 쓰지 않는다. | 사용자가 실행 위치 1을 골랐다. |
| J32 | `expected`는 고정 문구이고 항목은 최대 32개다. | 정보 노출과 응답 크기를 제한한다. |
| J33 | `observe`의 조합 문제는 거부가 정해진 응답에만 더한다. | 기존 판정 순서를 유지한다. |
| J34 | 전환 승인은 한 번만 쓰고, 폐기 승인은 특정한 여러 intent에 쓸 수 있다. | 전환마다 버전이 다르고, 폐기는 한 번에 여러 건을 확인할 수 있다. |
| J35 | 폐기는 그 intent에 묶인 `unresolved`만 해소한다. | 남겨 두면 폐기 뒤에도 워크플로가 보류된다. |
| J36 | 버전은 필드별로 비교하고 이력의 연속성을 검사한다. | JSON 키 순서에 영향받지 않고 끊긴 이력을 막는다. |
| J37 | 분류하지 못한 미종결 intent는 전환을 막는다. | 불확실한 효과를 통과시키지 않는다. |
| J38 | 새 규칙 고정은 세 문장으로 제한한다. | 런타임 동작이나 승인 조건과 짝이 되는 문장만 고정한다. |
| J39 | 시간 문장은 Command execution 문단 안에 넣는다. | 테스트가 다음 문단의 순서를 고정한다. |
| J40 | `runtime-versions.test.mjs`는 `baselineHash`만 바꾼다. | 직전 작업의 선례와 같다. |
| J41 | 전환 뒤 같은 task의 Tester 재사용을 허용한다. | 기존 독립성 검사가 같은 task의 재검증을 허용한다. |
| J42 | 키 검사 실패 응답에 역할별 필수 항목의 누락도 포함한다. | 한 번에 모두 고칠 수 있다. |
| J43 | 종료된 배정과 correlation만 겹치면 새 correlation을 안내한다. | 이미 종료된 배정에 `assignment-end`를 안내하면 다시 보류된다. |
| J44 | 미종결 커밋의 안내에 `record-unexecuted-commit-failed`를 더한다. | R15는 실행하지 않은 커밋을 새 버전에서 종결하도록 한다. |
| J45 | blocker의 `ids` 순서와 중복 제거를 고정한다. | 응답을 그대로 비교하는 테스트가 필요하다. |
| J46 | 파일 분할 대신 두 파일에서만 디스크 동기화를 끈다. | 분할은 총 작업량을 줄이지 않는다. 측정에서 사례를 유지한 채 시간이 줄었다. |
| J47 | 공유 fixture `install-mode.mjs`는 바꾸지 않는다. | 26개 파일이 import하므로 다른 테스트에도 영향을 준다. |
| J48 | 소요 시간을 합격 조건으로 쓰지 않는다. | 장비 부하에 따라 달라져 불안정한 검사가 된다. |

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-03T19:12:39+09:00 | 최초 승인 | T1–T6 | 최초 승인본 |
| v2 | 2026-12-03T20:27:13+09:00 | contract | T4, T5, T6 | T2와 T3가 바꾼 `evaluate.mjs`의 고정 해시 갱신이 파일 범위에서 빠져 있었다. R11의 `unresolved-intent` 문구를 동작 변경 없이 명확히 했다. |
| v3 | 2026-12-03T21:28:17+09:00 | mechanical | 없음 | 최종 Reviewer nit: 머리말 상태 줄이 v1 승인 대기로 남아 개정 이력과 달랐다. 동작과 범위는 바뀌지 않는다. |
