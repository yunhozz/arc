# 런타임 배정 검사 설계: Implementer 계획 문서 확인, Tester 모드, 전체 동시 실행 한도

- 상태: v2 승인(`spec-approval:runtime-dispatch-checks@v2`) 후 plan 단계 변경 포함, plan 승인 대기
- 작성일: 2026-12-02
- 깊이: Architectural (spec 다음 plan)
- 출처: `/Users/ma-24-007/Desktop/workspace/arc`, `master` @ `d4956f1ab043a230bd08d1163a8ded2f5d24f7ce`
- 대상 브랜치: `feat/runtime-dispatch-checks` (master에서 분기)
- 범위 근거: Architectural start confirmation(사용자 "확인 + 새 브랜치"). 결정 D1–D9, 이미 답한 항목 A1–A5, 작성자 판단 J1–J19
- 후속 문서: `docs/superpowers/plans/2026-12-02-runtime-dispatch-checks.md` (spec 승인 후 Planner 작성)

## 1. 배경과 목적

Planned 작업에서 Planner가 계획을 쓰고 사용자가 승인했습니다. 그런데 계획 문서를 커밋하지 않은 채 Implementer가 배정되었습니다. 지금 `prepare-dispatch`는 계획 상태를 보지 않습니다. cooperative 런타임의 문서 검사(`lib/runtime/assignment.mjs` `prepareCooperativeAssignment`, `approvedDocumentsCurrent`)는 Orchestrator가 `prepare assign-agent`를 호출할 때만 동작하므로 이번 경우를 잡지 못했습니다.

이 작업은 훅을 추가하지 않고, Orchestrator가 prompt를 따르며 런타임 CLI를 직접 호출하는 기존 모델을 유지합니다(A1). 그 위에서 `prepare-dispatch` 자체가 다음 세 가지를 검사합니다.

1. Implementer 배정 전 승인 계획 문서의 커밋 상태
2. Tester 배정의 `mode`
3. native와 bridge를 합친 동시 실행 한도. 시작되지 않은 오래된 예약은 자동으로 정리하고, 나머지는 새 정리 명령으로 정리합니다(D8).

## 2. 목표, 비목표, 반목표

**목표**
- G1: Planned/Architectural의 Implementer 배정은 승인 문서가 HEAD에 커밋되어 있고 승인 내용(진행 기록만 추가 허용)과 일치할 때만 lease를 예약합니다.
- G2: 계획 문서가 없는 단계는 depth와 생략 사유를 lease에 남깁니다.
- G3: Tester 배정은 `mode`(`task|final|baseline`)를 필수로 받아 lease에 남깁니다.
- G4: `capacity_exhausted`가 route와 무관하게 모든 비종료 lease를 셉니다. 한도에 막히면 막고 있는 배정과 해제 방법을 보여 줍니다.
- G5: 시작 기록 없이 24시간이 지난 `reserved` lease는 한도 집계 전에 자동으로 `cancelled` 처리합니다. 그 밖의 정리는 Orchestrator가 사용자 승인을 받아 `cleanup-dispatches`로 워크플로와 무관하게 일괄 실행할 수 있습니다(D8).

**비목표(후속)**
- 요청의 다른 후보 항목들(A2)
- 브리프 본문 `mode` 대조, 모드별 `allowedPaths` 제약, watch의 mode 표시(J11)
- cooperative 배정 경로(`assignment.mjs`) 변경
- 현재 남아 있는 고아 lease 정리 실행 자체(도구는 이 작업에서 제공하지만, 실제 정리는 운영 조치)
- Standalone용 새 CLI

**반목표(기술적으로 동작해도 실패로 보는 결과)**
- 승인된 pending revision이나 커밋된 진행 기록 같은 정상 실행 절차(`handoff-prep-common.md` 37-43행)가 보류되는 것
- 시작된(`starting`/`running`) lease나 `unknown` lease를 시간 경과나 추정으로 자동 종료하는 것. 자동 정리는 G5의 시작되지 않은 오래된 `reserved`로 한정합니다.
- 기존 v1–v3 lease를 더 이상 읽지 못하는 것

## 3. 현재 동작 (변경 전 사실)

- `lib/runtime/command.mjs:54`: `prepare-dispatch` 입력 키 집합을 정확히 검증합니다. 필수는 `hostPlatform, executionEnvironment, role, expectedRevision, requestId, taskId`, 선택은 `allowedPaths, toolAccess`입니다. `:56`에서 assignment 객체를 조립합니다. routing 명령은 `ARC_BRIDGE_CHILD` 환경에서 거부됩니다(`:42`).
- `lib/runtime/role-routing.mjs`
  - `:170-178` `validateAssignment`: Implementer는 `allowedPaths`가 필수이고, 형식 오류는 `deny`/`invalid_request`입니다.
  - `:232-295` `prepareRoleDispatch`: routing lock 안에서 activation, toolAccess, capability, `pruneTerminalLeases`, 인증, 환경, 중복, host gate를 확인합니다. bridge일 때만 capacity를 확인하고(`:275-280`, bridge lease만 셈), 이후 lease를 생성합니다(`:293`, `version` 2 또는 3).
- `lib/runtime/role-bridge.mjs:209-211` `resumeRoleDispatch`: bridge 비종료 lease 수 + 1 > `maxConcurrent`이면 `capacity_exhausted`입니다. `:159`: `observe`는 같은 `workflowId`/`hostPlatform`의 lease만 다룹니다. `:17` `NATIVE_EVENTS`: native는 `reserved`/`running`에서 `cancelled`로 갈 수 있습니다. `:261-266`: `cancel`은 native `reserved`만 닫습니다.
- `lib/runtime/role-dispatch-store.mjs:13,25-43` `validateLease`: 버전별 키 집합이 정확합니다(v1 `KEYS`, v2 `+targetPlatform`, v3 `+toolAccess`). `:85-89` `listLeases`는 하나라도 무효면 throw합니다.
- `lib/runtime/git-evidence.mjs:118` `progressRecordsOnly(approved,current)`: 승인본 줄 순서를 유지하면서 `[ ]`→`[x]` 변화와 줄 추가만 허용합니다. `:139-185`는 이력 탐색 선례이며 257개 상한을 둡니다.
- `lib/runtime/tool-access.mjs:279-282` `toolAccessReasons`: `undefined`만 "요청 없음"이고, `null`은 `invalid_request`가 됩니다. `:262` `effectiveGrants`: `null`에 별도 의미가 있습니다.
- `lib/runtime/role-supervisor.mjs:455-461`: `lease.toolAccess`를 그대로 넘기고, `:458`은 `!== undefined`로 판정합니다.
- `lib/installer/role-routing.mjs:145` `forceFinishableLease`(native 비종료 또는 bridge `reserved`), `:164-183` `forceFinishDispatches`: routing lock을 잡고 lease를 다시 읽어 상태/`updatedAt`이 바뀌지 않은 대상만 `cancelled`로 기록합니다(`claims.terminal = {level:'operator-attested', source:'installer-force-finish', observed:'cancelled'}`). TUI에서만 호출됩니다.
- `lib/runtime/operations.mjs:8-9` `PLANNING_DEPTHS`, `LEGACY_PLANNING_DEPTHS`. `schema.mjs:72` `expectedCooperativePlanningKinds`.
- 운영 현황(Orchestrator 읽기 전용 조회, 2026-12-02): 비종료 native 13개(running 8, reserved 5), bridge 0개. 설치된 `max_concurrent_subagents = 10`, 설치 기본값은 5입니다.

## 4. 설계

### 4.1 `prepare-dispatch` 입력 계약

`command.mjs:54`의 `prepare-dispatch` 선택 키에 `planRef`, `mode`를 추가하고, `:56`에서 assignment로 전달합니다. 역할별 규칙은 `validateAssignment`에서 판정합니다. 위반은 모두 `deny`/`invalid_request`입니다(J1).

| 역할 | `planRef` | `mode` |
|---|---|---|
| `arc_implementer` | 필수 | 금지 |
| `arc_tester` | 금지 | 필수 |
| 그 외 | 금지 | 금지 |

**`planRef`, 계획 문서가 있는 단계**

```json
{"depth":"Planned|Architectural","approvalRef":"<text>","documents":[{"kind":"spec|plan","path":"<worktree-relative>","approvedSha256":"sha256:<64-hex>","pendingSha256":"sha256:<64-hex>"}]}
```

- 키 집합은 정확해야 합니다. `pendingSha256`만 선택 키입니다.
- `depth: "Bounded"`는 받되 `Planned`로 정규화해 기록합니다(J5).
- `approvalRef`: `textValue` 규칙(1–256자, 제어문자 없음).
- `documents`: 1–16개(J4). `path`는 `validRelativePath` 규칙을 따르며 중복을 금지합니다.
- Planned는 `kind`가 모두 `plan`이어야 합니다. Architectural은 `spec`과 `plan`이 각각 하나 이상 있어야 합니다(`expectedCooperativePlanningKinds`와 같은 규칙).
- `approvedSha256`: HEAD에 커밋된 승인 버전의 내용 SHA-256입니다(Git blob OID가 아님). 기존 `contentHash` 형식과 같습니다.
- `pendingSha256`: 승인되었지만 아직 커밋되지 않은 수정본(pending revision)의 승인 내용 SHA-256입니다. `approvedSha256`과 같으면 `invalid_request`입니다(AJ-S2).

**`planRef`, 계획 문서가 없는 단계**

```json
{"depth":"Direct|Small|Scoped|Spike","omissionReason":"<text>"}
```

`omissionReason`은 `textValue` 규칙을 따릅니다. 문서 검사는 하지 않고 기록만 합니다.

**`mode`:** `"task" | "final" | "baseline"` 문자열입니다(J8).

### 4.2 Implementer 계획 문서 검사

**위치(AJ-S1):** `prepareRoleDispatch`에서 입력 검증과 `locateAnchorHome`을 통과한 뒤, routing lock을 잡기 전에 수행합니다. route와 무관합니다(J6). 판정 결과 코드는 lock 안의 `codes` Set에 합류시켜, 다른 hold 사유와 함께 한 번에 보고합니다. lock 안의 조기 반환(`activation_unverified`, `permission_scope_unverified`, capability)이 일어나면 그 사유만 보고하고 `planCheck`는 결과에 남깁니다. 이렇게 하면 lock 보유 시간이 늘지 않습니다. 이 검사는 어차피 시점 판정이고, 실제 실행 전 상태는 다음 배정에서 다시 검사됩니다.

**관찰 함수(J19):** `lib/runtime/git-evidence.mjs`에 `readPlanDocumentEvidence({worktree, documents, gitRunner = defaultRunner})`를 추가합니다. `worktree`는 `resolveWorktree(context.cwd)`의 realpath입니다. 읽기 전용 Git 명령만 씁니다.

1. `rev-parse HEAD`로 시작 HEAD를 기록하고, `diff --cached --binary --no-ext-diff --no-textconv --`로 index 지문을 남깁니다.
2. 문서마다 다음을 순서대로 판정하고, 처음 실패한 단계의 status를 기록합니다.
   1. `ls-tree -z HEAD -- <path>`: 정확히 한 항목이고 `100644`/`100755` blob이어야 합니다. 아니면 `not_committed`(untracked, 삭제, 심볼릭 링크 포함).
   2. `diff --cached --name-only -z -- <path>`: 경로가 있으면 `staged`.
   3. `show HEAD:<path>`로 HEAD 내용의 SHA-256(`headHash`)을 구합니다.
   4. 승인본 찾기: `headHash === approvedSha256`이면 HEAD 내용이 승인본입니다. 아니면 `rev-list --max-count=257 HEAD -- <path>`로 해당 경로를 건드린 커밋을 구합니다. 257개 이상이면 `approved_not_found`입니다. 각 커밋의 `show <commit>:<path>` 내용 SHA-256이 `approvedSha256`과 같은 첫 커밋을 승인본으로 씁니다. 그 커밋에 경로가 없으면 건너뜁니다. 찾지 못하면 `approved_not_found`(J7).
   5. HEAD 내용이 승인본과 다르면 `progressRecordsOnly(approvedBytes, headBytes)`가 참이어야 합니다. 아니면 `not_progress_only`.
   6. 작업 트리 파일을 regular file 여부 확인 후 읽고 SHA-256을 구합니다. `headHash`와 같으면 `ok`입니다. 다르고 `pendingSha256`과 같으면 `pending`입니다. 그 외(파일 없음 포함)는 `working_tree_changed`.
3. 끝에서 HEAD와 index 지문을 다시 관찰합니다. 시작과 다르면 throw합니다(`git-evidence.mjs:107-110,183` 선례).
4. Git 명령 실패, 출력 형식 오류, 재관찰 불일치는 전체 문서를 `git_failed`로 표시합니다.

**status와 reason code 대응(J2)**

| status | 통과 여부 | reason code |
|---|---|---|
| `ok`, `pending` | 통과 | — |
| `not_committed`, `staged`, `working_tree_changed` | 보류 | `plan_documents_uncommitted` |
| `approved_not_found`, `not_progress_only`, `git_failed` | 보류 | `plan_documents_unverified` |

**신뢰 경계:** 런타임은 handoff 기록을 읽지 않습니다. `approvedSha256`/`pendingSha256`/`approvalRef`는 Orchestrator의 선언(operator-attested)이며, 런타임은 Git 사실이 그 선언과 맞는지만 검증합니다. 문서가 HEAD에 한 번도 커밋되지 않은 경우(이번 사고)는 어떤 선언으로도 통과하지 못합니다.

### 4.3 Tester `mode`

`validateAssignment`에서 `mode` 값을 검증합니다. allow일 때 lease `gate`에 `{kind:"tester", mode}`를 기록하고, 결과 `gate`로도 돌려줍니다(J9). `resume`은 입력을 바꾸지 않고 lease 값을 유지합니다(J10). 모드를 바꾸려면 새 배정을 준비해야 합니다. 중복 판정과 `allowedPaths` 규칙은 바꾸지 않습니다(J11).

### 4.4 동시 실행 한도

- **`prepareRoleDispatch`:** `:275-280`의 capacity 블록을 `route==='bridge'` 밖으로 옮깁니다(J12). `readHostLimits(resolveConfigHome(host,context))`를 route와 무관하게 읽고, 읽기 실패는 `activation_unverified`입니다(native에는 새로 생기는 동작, D6). 판정은 `live.length >= limits.maxConcurrent`이며, `live`는 4.5의 자동 정리 이후 다시 읽은 전체 비종료 lease(`reserved|starting|running|unknown`)입니다.
- **`resumeRoleDispatch`:** `:211`의 `route==='bridge'` 필터를 없앱니다. 판정은 "비종료 lease 수 + 1 > maxConcurrent"이고, resume 대상은 terminal이라 세지 않습니다(J13). 집계 전에 4.5의 자동 정리를 같은 lock 안에서 수행합니다.
- **결과 필드(J14):** `capacity_exhausted`가 포함된 결과에만 `blockingDispatches: {total, items}`를 붙입니다. `items`는 `updatedAt` 오름차순 최대 20개이고, 각 항목은 `{dispatchId, role, route, state, workflowId, updatedAt, cleanupEligible}`입니다. `cleanupEligible`은 4.6의 정리 대상 여부입니다. `role`은 `displayRoutingRole`로 표시합니다. `resume`의 hold 결과에도 같은 필드를 붙입니다.
- 시작된 lease와 `unknown` lease는 자동으로 상태를 바꾸지 않습니다(J16). 집계 범위는 anchor home 전체(플랫폼, 프로젝트, 워크플로 무관)입니다.

### 4.5 시작되지 않은 오래된 예약의 자동 정리 (D8, B1)

- **대상:** `state === 'reserved'`이고 시작 기록이 없는 lease 중 `updatedAt`이 현재 시각보다 `policy.staleReservedMs`(24시간) 이상 이전인 것. 시작 기록이 없다는 것은 native는 `nativeAgentId === null`, bridge는 `supervisor === null`이고 `child === null`인 것을 뜻합니다. route, 워크플로, 프로젝트와 무관합니다.
- **시점:** `prepareRoleDispatch`에서는 routing lock 안, `pruneTerminalLeases` 직후, lease 목록을 읽어 중복/capacity를 판정하기 전입니다. 그보다 앞선 조기 반환(activation, toolAccess, capability)에서는 자동 정리가 일어나지 않습니다. `resumeRoleDispatch`에서는 routing lock 안, capacity 집계 직전입니다. 자동 정리 후 다시 읽은 목록으로 `duplicate_dispatch`와 capacity를 판정하므로, 정리된 예약은 중복으로도 세지 않습니다(BC-2, BC-3).
- **기록:** 대상 lease를 다시 읽어 여전히 조건을 만족할 때만 `writeLease`로 `state: 'cancelled'`, `reasons: []`, `claims.terminal = {level: 'runtime-observed', source: 'stale-reserved-auto-cancel', observed: 'cancelled'}`로 씁니다. 다른 필드는 바꾸지 않습니다.
- **결과:** 자동 정리한 lease가 있으면 결과에 `autoCancelled: [{dispatchId, role, route, workflowId, updatedAt}]`(최대 20개, 넘으면 `autoCancelledTotal` 함께)를 붙입니다. 결정(allow/hold/deny)에는 영향을 주지 않습니다.
- **실패:** 개별 쓰기 실패는 그 lease를 비종료로 남기고 집계에 포함합니다. 결과에 `autoCancelFailed: [dispatchId]`를 붙입니다. 재시도하지 않습니다.
- **한계:** 에이전트를 띄웠지만 `observe started`를 빠뜨린 경우와 구분할 수 없습니다. 24시간 기준은 이 위험을 줄이기 위한 값입니다.

### 4.6 `cleanup-dispatches` 명령 (D8, B2)

- **목적:** Orchestrator가 사용자 승인을 받아, 워크플로와 무관하게 남아 있는 배정을 TUI 없이 일괄 정리합니다. 사용자 승인 확인은 prompt 규칙이며 런타임은 `approvalRef`를 기록만 합니다(operator-attested).
- **호출:** `node "$ARC_RUNTIME_ENTRY" cleanup-dispatches --cwd <worktree> --workflow <id> --input -`. routing 명령이므로 `ARC_BRIDGE_CHILD` 환경에서 거부됩니다. `observe`/`cancel`처럼 `locateAnchorHome`으로 anchor home만 찾고, active revision 일치는 요구하지 않습니다. `--workflow`는 기존 CLI 형식상 필요하지만 정리 대상을 제한하지 않습니다(BC-1).
- **입력(정확한 키 집합):** `{hostPlatform, executionEnvironment, approvalRef, dispatches:[{dispatchId, state, updatedAt}]}`. `dispatches`는 1–20개, `dispatchId` 중복 금지. `state`/`updatedAt`은 Orchestrator가 `blockingDispatches`에서 본 값이며, 그 사이 바뀐 lease는 건너뜁니다. `approvalRef`는 `textValue` 규칙입니다.
- **정리 대상(`cleanupEligible`):** 기존 installer `forceFinishableLease`와 같은 규칙입니다. native 비종료 lease(`reserved|starting|running|unknown`)와 bridge `reserved` lease입니다. bridge `starting|running|unknown`은 실제 프로세스가 있을 수 있으므로 대상이 아니며, 해당 워크플로의 `cancel`이나 TUI로 처리합니다. 이 판정 함수는 `lib/runtime/role-dispatch-store.mjs`로 옮겨 export하고 installer가 가져다 씁니다.
- **동작:** routing lock 안에서 각 lease를 다시 읽고, 존재하고 비종료이며 `state`/`updatedAt`이 입력과 같고 정리 대상일 때만 `cancelled`로 씁니다. `claims.terminal = {level:'operator-attested', source:'runtime-cleanup', observed:'cancelled', approvalRef}`. 
- **결과:** `{decision:'allow', cleaned:[dispatchId], skipped:[{dispatchId, reason:'missing'|'changed'|'not_eligible'}]}`. 입력 형식 오류는 `deny`/`invalid_request`, anchor home이나 lease를 읽지 못하면 `hold`/`activation_unverified`, lock 해제를 확인하지 못하면 `hold`와 `residualPaths`입니다.

### 4.7 lease v4

- `prepareRoleDispatch`는 새 lease를 항상 `version: 4`로 만듭니다. 기존 v1–v3 lease는 읽기, 갱신(`writeLease`), 집계, 강제 종료, 자동 정리, `cleanup-dispatches`가 계속 가능하며 이주하지 않습니다(AJ-S4).
- v4 키 집합: `KEYS` + `targetPlatform` + `toolAccess` + `gate`. 정확해야 합니다.
  - `targetPlatform`: v2/v3와 같은 규칙.
  - `toolAccess`: `null`이거나 `validateToolAccess` 정규화 결과와 deep-equal인 값.
  - `gate`: 역할별로 엄격히 검증합니다.

| 역할 | `gate` |
|---|---|
| `arc_implementer` | `{kind:"plan", depth:"Planned"\|"Architectural", approvalRef, head:<40/64-hex OID>, documents:[{kind, path, approvedSha256, pendingSha256:<hash>\|null, status:"ok"\|"pending"}]}` 또는 `{kind:"plan-omitted", depth:"Direct"\|"Small"\|"Scoped"\|"Spike", omissionReason}` |
| `arc_tester` | `{kind:"tester", mode:"task"\|"final"\|"baseline"}` |
| 그 외 | `null` |

- **`toolAccess: null` 정규화(AJ-S3, D4):** v4에서 `null`은 "toolAccess 요청 없음"을 뜻합니다. 기존 코드의 "undefined" 의미와 같습니다. lease를 읽어 tool-access 함수에 넘기는 곳에서는 `lease.toolAccess ?? undefined`로 정규화합니다.
  - `role-supervisor.mjs:455,458,461`은 변경 대상입니다.
  - `role-supervisor.mjs:367`(`reapRecordedHostServices`)은 호출 조건(`role-bridge.mjs:276`의 `?.services.length`)이 `null`을 거르므로 확인만 합니다.
  - `role-bridge.mjs:101,276`은 `?.`라 `null`에 안전하므로 확인만 합니다.
  - v3 lease의 기존 동작은 바뀌지 않습니다.
- `claims.terminal`의 새 `source` 값(`stale-reserved-auto-cancel`, `runtime-cleanup`)과 `approvalRef`가 기존 `validateLease`의 claims 검증을 통과하는지 Planner가 확인하고, 필요하면 검증 규칙에 추가합니다.

### 4.8 결과 계약 요약

| 명령 | 추가 필드(모두 선택) |
|---|---|
| `prepare-dispatch` | `planCheck: {head, documents:[{path, kind, status}]}`: Implementer 계획 단계가 검사에 도달했을 때(allow/hold). `gate`: allow이고 gate가 `null`이 아닐 때. `blockingDispatches`: `capacity_exhausted`일 때. `autoCancelled`/`autoCancelledTotal`/`autoCancelFailed`: 자동 정리가 일어났을 때 |
| `resume` | `blockingDispatches`, `autoCancelled`/`autoCancelledTotal`/`autoCancelFailed`: 위와 같은 조건 |
| `cleanup-dispatches` (신규) | `cleaned`, `skipped` |

`run-dispatch`, `observe`, `cancel`, `routing-status`는 변경하지 않습니다.

### 4.9 reason code와 정책 (`role-dispatch-policy.mjs`)

- 추가 `plan_documents_uncommitted`: "Commit the approved planning documents so HEAD contains each of them with no staged change, keep the working-tree content equal to HEAD or to the declared pendingSha256, then prepare again."
- 추가 `plan_documents_unverified`: "Declare the approved SHA-256 of the committed approved version of each document, obtain a revised approval when the committed content changed beyond progress records, or resolve the Git read failure, then prepare again."
- 교체 `capacity_exhausted`(J15): "Close finished dispatches: record an observe completed, failed or cancelled event for native dispatches of this workflow, cancel reserved dispatches, run cleanup-dispatches with user approval for cleanupEligible dispatches of any workflow, use the ARC TUI force-finish, or raise max_concurrent_subagents. Started bridge and unknown dispatches keep their slots until the operator confirms termination."
- 추가 정책 값 `staleReservedMs = 86400000`(24시간).

## 5. 파일과 계약 변경 표기

| 대상 | 표기 |
|---|---|
| `lib/runtime/command.mjs` | change. `:54` 선택 키 `planRef`, `mode` 추가, `:56` 전달. routing 명령 목록과 키 집합에 `cleanup-dispatches` 추가 |
| `lib/runtime/role-routing.mjs` | change. 역할별 입력 검증, plan 검사 호출과 코드 합류, 자동 정리, route 무관 capacity, v4 생성과 `gate`, 결과 필드, `cleanupDispatches` 구현 |
| `lib/runtime/role-dispatch-store.mjs` | change. v4 키 집합과 `gate`/`toolAccess` 검증, `cleanupEligibleLease` export. v1–v3 유지 |
| `lib/runtime/role-bridge.mjs` | change. `resume` 자동 정리와 capacity 필터 제거, `blockingDispatches`. `:101,276`은 확인만 |
| `lib/runtime/role-supervisor.mjs` | change. `toolAccess` null 정규화(`:455,458,461`). `:367`은 확인만 |
| `lib/runtime/role-dispatch-policy.mjs` | change. reason 2개 추가, `capacity_exhausted` 문구 교체, `staleReservedMs` 추가 |
| `lib/runtime/git-evidence.mjs` | change. `readPlanDocumentEvidence` 추가. `progressRecordsOnly`, `readGitEvidence`는 변경 없음 |
| `lib/runtime/tool-access.mjs` | no change. 읽는 쪽에서 정규화하므로 의미 유지 |
| `lib/runtime/operations.mjs`, `lib/runtime/schema.mjs` | no change. 상수와 규칙 재사용만 |
| `lib/runtime/assignment.mjs` | no change. cooperative 경로는 범위 밖 |
| `lib/installer/role-routing.mjs` | change. `forceFinishableLease`를 runtime의 `cleanupEligibleLease`로 대체(동작 동일). v4는 `validateLease`를 거쳐 자동 수용 |
| `lib/tui/**`, watch | no change. lease를 검증하지 않고, 표시 확장은 후속 |
| `shared/skill/runtime/*` | change. `node scripts/update-runtime-assets.mjs`로 재생성 |
| `MANIFEST.sha256` | change. `node scripts/update-manifest.mjs`로 갱신 |
| `shared/skill/references/coordination-common.md` | change. 6절 참조 |
| `shared/skill/references/handoff-common.md` | change. 6절 참조 |
| `shared/skill/references/limits-common.md` | change. 6절 참조 |
| `shared/skill/references/verification-common.md` | no change. `:8`이 이미 mode 필수 |
| `shared/skill/references/handoff-prep-common.md` | no change. pending revision 절차 유지, 런타임이 `pendingSha256`으로 수용 |
| `{claude,codex,gemini,grok}/skill/references/*.md` | no change. "Shared text" 래퍼이고, 플랫폼 고유 문장(예: claude coordination `:119,123`)은 무관 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | change. 6절 참조 |
| `tests/node/fixtures/rule-pins.json` | change. 변경된 공유 문장 pin 갱신(예: RP-526) |
| `tests/node/composite-instructions.test.mjs` | change if needed. `:205` needle이 새 문구와 맞지 않을 때만 |
| `tests/node/fixtures/installed-layout-golden.json` | change. 변경된 runtime 파일과 설치 reference의 해시 |
| `tests/node/fixtures/instruction-contracts.json` | change. `git-evidence.mjs` 내용 해시(`:188,200`) |
| `tests/node/limits.test.mjs` | no change. capacity를 단언하지 않음 |
| 9.1절의 대상 테스트 파일 | change. 신규 케이스와 version 2/3 생성 단언 갱신 |
| CLI `prepare-dispatch` | change. 입력 2키, 결과 필드, reason 2개, native에 capacity 적용, 자동 정리 |
| CLI `resume` | change. capacity 기준, 자동 정리, 결과 필드 |
| CLI `cleanup-dispatches` | 신규 |
| CLI `run-dispatch`, `observe`, `cancel`, `routing-status` | no change |
| lease 저장 형식 | change. v4 추가, `claims.terminal.source` 값 2개 추가. v1–v3 읽기 유지 |

## 6. 문서 변경

- **`coordination-common.md:101`(2단계):** `planRef`(Implementer 필수, 두 형태)와 `mode`(Tester 필수)를 넣습니다. 그 밖의 역할이 넘기면 `invalid_request`임을 적습니다. reason 두 개와 해제 방법, 결과 필드 `planCheck`/`gate`/`blockingDispatches`/`autoCancelled`, 모든 route에 capacity가 적용된다는 점, 시작되지 않은 24시간 이상 된 예약은 자동 정리된다는 점을 적습니다. Standalone(Mixed routing 없음)에 대해 한 줄을 넣습니다(J17). "런타임 검사가 없으므로 Implementer 배정 전에 Orchestrator가 읽기 전용 Git으로 각 승인 문서가 HEAD에 있고 staged/unstaged 변경이 없는지(pending revision은 승인 해시와 일치하는지) 확인한다. 이 경우는 런타임이 막지 않는다."
- **`coordination-common.md` 절차 7단계(신규):** `cleanup-dispatches`. `capacity_exhausted`일 때 Orchestrator가 `blockingDispatches`의 `cleanupEligible` 항목을 사용자에게 보여 주고, 정리할 항목에 대한 명시적 승인을 받은 뒤에만 호출합니다. 승인 근거를 `approvalRef`에 적습니다. 다른 세션에서 실행 중일 수 있는 배정은 정리하지 않도록 사용자 판단을 받습니다.
- **`coordination-common.md:129,144`(Codex/Grok 호스트 승인 명령 목록):** `cleanup-dispatches`를 목록에 추가합니다. lease를 쓰므로 다른 runtime 명령과 같이 호출마다 사용자 승인이 필요합니다(D9). 해당 rule pin을 함께 갱신합니다.
- **`handoff-common.md:152`(5단계):** `planRef`를 채우는 법을 적습니다. `depth`와 승인 `approvalRef`, 문서별 `kind`/worktree 상대 `path`/`approvedSha256`(커밋된 승인 버전의 내용 SHA-256), pending revision이 있으면 그 승인 `contentHash`를 `pendingSha256`으로 넣습니다.
- **`limits-common.md:31`:** bridge 한정 문장을 다음으로 바꿉니다. "ARC는 `prepare-dispatch`와 `resume`에서 route와 무관하게 비종료 dispatch(native와 bridge)의 합계가 `max_concurrent_subagents`를 넘지 않게 강제한다." `prepare-dispatch`를 거치지 않은 native 배정은 Orchestrator ledger 몫으로 남긴다는 문장을 유지합니다. "unknown 슬롯은 자동 반환하지 않음"을 유지하고, 유일한 자동 정리는 시작되지 않은 24시간 이상 된 `reserved`라고 적습니다. 정리 방법(observe, cancel, 사용자 승인 후 `cleanup-dispatches`, TUI 강제 종료)을 추가합니다. `composite-instructions.test.mjs:205` needle(`bridge dispatch`, `ledger`, `slot` 등)이 계속 성립하도록 쓰거나, 테스트를 함께 갱신합니다.
- **`docs/harness-operation.md:402`와 KO 대응 문장:** "request uses lease v3; omitting it uses v2"를 "새 lease는 v4"로 바꿉니다. `planRef`/`mode` 입력, 자동 정리, `cleanup-dispatches`, 롤아웃 정리 절차(7절)를 추가합니다(J18). EN/KO를 동시에 바꿉니다.

## 7. 롤아웃과 호환

- **R1. 설치 직후 보류 가능성:** 2026-12-02 조회 기준 비종료 native는 13개(running 8, reserved 5)이고 한도는 10입니다. 첫 `prepare-dispatch`가 24시간이 지난 `reserved`를 자동 정리하므로, 5개가 모두 24시간을 넘긴 뒤(마지막 예약의 `updatedAt` 2026-12-01T06:56Z 기준 2026-12-02T06:56Z 이후)에는 8개가 남아 보류되지 않습니다. 그 전에 설치하면 일부만 정리되어 보류될 수 있으며, 이 경우 사용자 승인 후 `cleanup-dispatches`나 TUI 강제 종료로 정리합니다. 남은 `running` native 중 실제로 끝난 것은 같은 방법으로 정리합니다. 정리 실행 자체는 이 작업 범위가 아닙니다.
- **R2. 구버전 혼재:** 같은 anchor home을 공유하는 구버전 런타임(≤ v0.6.6)은 v4 lease를 만나면 `listLeases`가 throw합니다. 그러면 `prepare-dispatch`/`resume`이 `activation_unverified`가 되고, 구버전 TUI 강제 종료도 실패합니다. 모든 참여 플랫폼을 같은 릴리스로 설치해야 함을 운영 가이드에 적습니다.
- **R3. 진행 중 작업:** 업그레이드 시점에 진행 중인 작업은 다음 Implementer/Tester 배정부터 `planRef`/`mode`가 필요합니다. 빠지면 `invalid_request`입니다. prompt 문서가 같은 설치에 포함되므로 호출 측은 함께 갱신됩니다.
- **R4. 기존 lease:** v1–v3는 그대로 유효하며 이주하지 않습니다. 자동 정리와 `cleanup-dispatches`는 v1–v3 lease에도 적용되며 원래 버전을 유지한 채 상태만 바꿉니다.

## 8. 수용 기준

1. AC1: Implementer 입력에 `planRef`가 없거나 형식이 틀리거나 역할 규칙을 어기면 `deny`/`invalid_request`이고 lease가 생기지 않습니다. 역할 규칙 위반에는 Tester가 아닌 역할의 `mode`, Implementer가 아닌 역할의 `planRef`, Planned에 spec 포함, Architectural에 spec/plan 누락, 문서 17개 이상, 경로 중복, `pendingSha256 === approvedSha256`이 포함됩니다.
2. AC2: 승인 문서가 HEAD에 없으면 `hold` `plan_documents_uncommitted`이고 `planCheck`의 status는 `not_committed`입니다(이번 사고 재현).
3. AC3: 승인 문서에 staged 변경이 있으면 `staged`, 작업 트리가 HEAD와 다르고 pending 선언과도 다르면 `working_tree_changed`이며, 둘 다 `plan_documents_uncommitted`입니다.
4. AC4: HEAD 내용이 승인본이고 작업 트리가 깨끗하면 `allow`입니다. lease는 v4이고 `gate.kind`는 `plan`, `head`는 관찰한 HEAD, 문서 status는 `ok`입니다.
5. AC5: 승인 커밋 이후 진행 기록(`[ ]`→`[x]`, 줄 추가)만 커밋된 경우 `allow`입니다. 그 밖의 내용 변경이 커밋되었으면 `not_progress_only`, 승인 해시가 이력 257개 범위에 없으면 `approved_not_found`이며, 둘 다 `plan_documents_unverified`입니다.
6. AC6: 작업 트리 내용이 `pendingSha256`과 같으면 `allow`이고 문서 status는 `pending`입니다.
7. AC7: 관찰 중 HEAD나 index가 바뀌거나 Git 명령이 실패하면 `git_failed`, `plan_documents_unverified`입니다.
8. AC8: plan 보류 사유는 다른 보류 사유(예: `capacity_exhausted`)와 함께 `reasons`에 모두 나옵니다.
9. AC9: 계획 문서가 없는 단계의 `planRef`는 문서 검사 없이 `gate.kind: "plan-omitted"`로 기록되고, `Bounded`는 `Planned`로 기록됩니다.
10. AC10: Tester는 `mode`가 없거나 값이 틀리면 `invalid_request`입니다. allow면 lease와 결과 `gate`가 `{kind:"tester", mode}`이고, `resume` 뒤에도 유지됩니다.
11. AC11: 비종료 native lease 수가 한도 이상이면 native와 bridge 모두의 `prepare-dispatch`가 `capacity_exhausted`가 되고, `blockingDispatches`(total, 오래된 순 최대 20개, 항목별 `cleanupEligible`)가 붙습니다. `resume`도 native를 포함해 셉니다. limits를 읽지 못하면 native도 `activation_unverified`입니다.
12. AC12: v1, v2, v3 lease가 섞인 저장소에서 집계, 읽기, 갱신, 강제 종료, 자동 정리, `cleanup-dispatches`가 계속 동작합니다. 키나 `gate`가 잘못된 v4는 거부됩니다.
13. AC13: `toolAccess: null`인 v4 bridge lease의 supervisor 실행은 toolAccess를 생략한 v2 lease와 같은 결과를 냅니다. `toolAccess`가 있는 v4는 기존 v3와 같은 결과를 냅니다.
14. AC14: 공유 reference와 운영 가이드(EN/KO)가 6절대로 갱신되고, rule pin과 문서 테스트가 통과합니다.
15. AC15: `shared/skill/runtime/*`가 `lib/runtime/*` 생성 결과와 일치하고, `MANIFEST.sha256` 검증이 통과합니다.
16. AC16: 시작 기록 없이 `updatedAt`이 24시간 이상 지난 `reserved` lease(native/bridge, 다른 워크플로 포함)는 `prepare-dispatch`/`resume`에서 집계 전에 `cancelled`(`claims.terminal.source: 'stale-reserved-auto-cancel'`)가 되고 `autoCancelled`에 나옵니다. 24시간 미만인 `reserved`, 시작 기록이 있는 `reserved`, `starting`/`running`/`unknown`은 바뀌지 않습니다.
17. AC17: 자동 정리로 한도 미만이 되면 같은 호출이 `capacity_exhausted` 없이 진행됩니다.
18. AC18: `cleanup-dispatches`는 입력 `state`/`updatedAt`과 일치하는 정리 대상 lease만 `cancelled`(`source: 'runtime-cleanup'`, `approvalRef` 기록)로 바꾸고, 바뀐 lease는 `changed`, 없는 lease는 `missing`, bridge `starting|running|unknown`은 `not_eligible`로 건너뜁니다. 다른 워크플로의 lease도 정리할 수 있습니다. 입력 형식 오류는 `invalid_request`, `ARC_BRIDGE_CHILD` 환경에서는 거부됩니다.
19. AC19: installer TUI 강제 종료는 `cleanupEligibleLease`로 바꾼 뒤에도 기존과 같은 대상과 결과를 냅니다.

## 9. 검증

### 9.1 대상 테스트(Planner가 파일별 케이스 위치를 고정)

| 테스트 파일 | 다룰 내용 |
|---|---|
| `tests/node/role-routing-dispatch.test.mjs` | AC1–AC11, AC16–AC17. Git fixture 저장소로 커밋 안 됨, staged, 진행 기록, pending, 승인 밖 변경, 이력 상한, 관찰 중 변경, 사유 합류, native capacity, 자동 정리 |
| `tests/node/runtime-git-evidence.test.mjs` | `readPlanDocumentEvidence` 단위 테스트 |
| `tests/node/role-dispatch-store.test.mjs`, `tests/node/dispatch-lease-v2.test.mjs` | AC12. v4 검증, v1–v3 공존. 생성 version 단언을 v4로 갱신 |
| `tests/node/role-bridge-resume.test.mjs` | AC11 resume, AC10 resume 후 mode 유지, AC16 resume 경로 |
| `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-args.test.mjs` | AC13 |
| `tests/node/role-dispatch-cleanup.test.mjs`(신규) | AC18 |
| `tests/node/install-mode-n-platform.test.mjs` | AC19 |
| `tests/node/role-dispatch-policy.test.mjs` | reason 표, `staleReservedMs` |
| `tests/node/composite-instructions.test.mjs`, `tests/node/agent-fragments.test.mjs`, rule-pins 테스트 | AC14 |
| `tests/node/manifest.test.mjs` | AC15 |

### 9.2 전체 회귀

`npm test`(`node tests/node/run-suites.mjs`)를 실행합니다. 판정 기준은 master `d4956f1a` baseline 대비 새 실패가 없는 것입니다. 의심 항목은 단독으로 다시 실행합니다.

### 9.3 생성물과 매니페스트

`node scripts/update-runtime-assets.mjs`와 `node scripts/update-manifest.mjs`를 실행한 뒤 재실행해도 diff가 없는지 확인하고, manifest 검증 테스트를 통과시킵니다.

## 10. 결정 기록

| ID | 결정 | 선택 | 기각한 대안(이유) | 결과 |
|---|---|---|---|---|
| D1 | 종료 기록 없는 native lease 처리 | 모두 세고, 막는 목록과 해제 방법 안내. 자동 해제 범위는 D8로 보완 | timeout 경과분 제외(자동 반환 금지 원칙과 충돌, 실제 장기 실행 시 한도 초과) | 막는 목록과 `cleanupEligible` 표시 |
| D2 | 계획 문서 검사 방식 | 승인 해시만 받고 이력 탐색(257) 후 `progressRecordsOnly` | 승인 커밋 입력(Orchestrator 추적 부담, 누락 지점 추가). 해시 비교만(진행 기록만인지 검증 불가) | Git 읽기 증가, lock 밖에서 수행 |
| D3 | Implementer 입력과 판정 세부 | 4.1–4.2와 J1–J7 | — | invalid_request와 두 reason |
| D4 | lease 기록 형식 | v4 통합(`gate`, `toolAccess` nullable) | sidecar 파일(기록 분산, 비원자성, 구버전 prune 누수). v4/v5 조합(버전 조합 증가) | 구버전 혼재 위험 R2. supervisor null 정규화 |
| D5 | Tester mode | 필수 입력, lease와 결과 기록, resume 유지 | 브리프 대조(자유 형식이라 오탐) | 후속 후보로 남김 |
| D6 | capacity 범위 | native에도 적용, limits 읽기 실패 시 native도 보류 | bridge만 막기(총수 한도 의미와 불일치) | native 배정도 정리 전 보류 |
| D7 | 문서, Standalone, 테스트, 매니페스트 | 6절, 9절. Standalone은 prompt 한 줄 | Standalone용 CLI 추가(범위 밖) | Standalone은 런타임이 막지 않는 한계 유지 |
| D8 | 한도가 찼을 때 정리 방식(사용자, 2026-12-02 "B1+B2 (Recommended)") | B1: 시작 기록 없이 24시간 지난 `reserved` 자동 취소. B2: 사용자 승인 후 `cleanup-dispatches`로 워크플로 무관 일괄 정리 | B1만(나머지는 TUI 필요). B3 시간 기준 자동 종료(실행 중인 배정을 닫을 위험, 런타임은 native 활성 여부를 알 수 없음). 기존안 유지(정리 부담) | 새 CLI 명령, 정책 값, installer 판정 함수 공유. R1 완화 |
| D9 | `cleanup-dispatches`의 Codex/Grok 호스트 승인 대상 포함(plan 단계 OD1, 사용자 2026-12-02 "추가 (Recommended)") | 승인 명령 목록 2곳과 rule pin에 추가 | 변경 없음(승인 없이 실행되어 `host_sandbox_blocked` 가능) | 6절 문서 변경 1항 추가 |
| AJ-S1 | plan 관찰 위치 | lock 밖, 잡기 전 | lock 안(인증 probe에 더해 보유 시간 증가) | 시점 판정이며 결과는 codes에 합류 |
| AJ-S3 | `toolAccess: null` 처리 | 읽는 쪽에서 `?? undefined` | tool-access 함수가 null 수용(기존 `null` 의미와 충돌) | supervisor 3곳 변경 |
| BC-1 | (builder check, minor) `cleanup-dispatches`의 activation 요구 | anchor home만 찾고 revision 일치는 요구하지 않음 | revision 일치 요구(설정 변경 후 정리가 막혀 정리 도구가 쓸모없어짐) | 4.6에 명시 |
| BC-2 | (builder check, minor) `resume`의 자동 정리 시점 | capacity 집계 직전, lock 안 | `pruneTerminalLeases` 직후(resume에 해당 호출이 있는지 불확실) | 4.5에 명시 |
| BC-3 | (builder check, minor) 자동 정리와 `duplicate_dispatch`의 관계 | 정리 후 다시 읽은 목록으로 판정 | 정리 전 목록 사용(버려진 예약이 같은 task 재배정을 막음) | 4.5에 명시 |

Builder check: 2026-12-02 Orchestrator 수행(D8 반영과 대규모 직접 수정이 사유). 결과는 minor 3건(BC-1–BC-3)으로, 사용자 결정이 필요한 항목은 없습니다.

## 11. 작성자 판단 목록 (spec 단계 신규)

- AJ-S1: plan 관찰은 lock 밖에서 수행합니다. 이유: lock 보유 시간을 늘리지 않으며, 판정은 어차피 시점 기준입니다.
- AJ-S2: `pendingSha256 === approvedSha256`이면 `invalid_request`입니다. 이유: 의미 없는 선언으로 판정이 모호해집니다.
- AJ-S3: `toolAccess: null`은 읽는 쪽에서 정규화합니다. 이유: `tool-access.mjs`의 `null` 의미와 충돌하지 않게 합니다.
- AJ-S4: v1–v3 lease는 이주하지 않습니다. 이유: 반목표(읽기 호환) 유지, 불필요한 쓰기 회피.
- AJ-S5: 관찰 함수는 Git 실패 시 문서 전체를 `git_failed`로 표시합니다. 이유: 부분 판정을 신뢰하지 않습니다.
- AJ-S6: 승인본 탐색은 경로를 건드린 커밋 최대 256개까지입니다(257개면 상한 초과). 이유: 기존 `git-evidence.mjs:158-161` 상한과 맞춥니다.
- AJ-S7: `planCheck.head`와 `gate.head`는 시작 시 관찰한 HEAD입니다. 이유: 재관찰 일치가 보장된 값입니다.
- AJ-S8: `composite-instructions.test.mjs`는 새 문구가 needle을 깨는 경우에만 고칩니다. 이유: 문서 테스트 변경을 최소화합니다.
- AJ-S9(Orchestrator): 자동 정리 기준 시각은 `updatedAt`입니다. 이유: `reserved` lease는 생성 후 갱신되지 않으므로 생성 시각과 같고, 기존 lease에도 항상 있습니다.
- AJ-S10(Orchestrator): `cleanup-dispatches`는 입력에 `state`/`updatedAt`을 받아 변경된 lease를 건너뜁니다. 이유: installer `forceFinishDispatches`의 낙관적 검사와 같은 방식으로, 사용자가 본 목록과 실제 정리 대상이 어긋나지 않게 합니다.
- AJ-S11(Orchestrator): 자동 정리와 `cleanup-dispatches`의 결과 목록 상한은 20개입니다. 이유: `blockingDispatches`와 같은 상한입니다.

열린 결정: 없음.

## 개정 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-12-02 | Architect 첫 초안 |
| v2 | 2026-12-02 | Orchestrator 수정: 사용자 결정 D8(B1+B2) 반영. 4.5 자동 정리, 4.6 `cleanup-dispatches`, 결과 필드, reason 문구, 변경 표기, 문서 변경, R1, AC16–AC19, 검증 표, AJ-S9–S11 추가. Builder check 결과 BC-1–BC-3 반영 |
