# 런타임 final 게이트 설계: final Reviewer 전 final Tester 요구, bridge 시작 기록 실패 정리

- 상태: 승인 v4 (2026-12-02, 사용자 승인; 최종 Reviewer F-1·Q1 반영. v3: v2 승인 후 사용자 지적으로 Reviewer `mode` 제거)
- 작성일: 2026-12-02
- 깊이: Planned (설계 문서 승인 다음 plan 승인). v2까지는 Architectural이었으나 Reviewer 입력 schema 변경(A2)이 빠져 Planned로 내림(D-L)
- 출처: `/Users/ma-24-007/Desktop/workspace/arc`, `feat/runtime-dispatch-checks` @ `8af546fe`
- 대상 브랜치: `feat/runtime-dispatch-checks` (사용자 선택, lease v4·오래된 예약 자동 정리·`cleanup-dispatches` 위에 쌓음)
- 범위 근거: 사용자 결정 D-L(v3 Planned), D-A1(v3 개정), D-A2, D-A3, D-A4(v3 신규), D-B1, D-Q1. 작성자 판단 J-A1–J-A5, J-B1–J-B3(짧은 설계에서 승인), J-S1–J-S7, J-B4–J-B6(spec 단계 신규)
- 선행 문서: `docs/superpowers/specs/2026-12-02-runtime-dispatch-checks-design.md`(이하 "선행 spec")
- 후속 문서: plan(이 문서 승인 후 Planner 작성)

## 1. 배경과 목적

ARC 절차에서 final Reviewer는 final-mode Tester 작업이 끝난 뒤에만 시작합니다(`verification-common.md:12`). 지금은 이 순서를 prompt 규칙만 지키고 있습니다. ARC 규칙상 plan 작업의 Reviewer는 final 전체 리뷰 하나뿐이고(`verification-common.md:68` "Reviewer is never a plan-task/commit prerequisite. Plans review once at final relevant state"), task 단위 Reviewer는 plan이 없는 작업에만 있습니다. 따라서 plan workflow에서는 Reviewer 배정 자체를 final Reviewer 배정으로 볼 수 있습니다.

bridge 시작 경로에는 다른 문제가 있습니다. `run-dispatch`와 `resume`은 detached supervisor를 먼저 띄운 뒤 lease에 `state:'starting'`과 supervisor 정보를 기록합니다. 이 기록이 실패하면 고아 supervisor와 낡은 worktree record가 남고, 실패 사유가 `activation_unverified`로 뭉뚱그려집니다. 이렇게 남은 supervisor가 CLI child를 띄우지 않는다는 사실(supervisor guard)은 코드에만 있고, 테스트나 문서로 고정되어 있지 않습니다.

이 작업은 다음 두 가지를 런타임에 추가합니다.

1. (Item A) 입력 계약은 바꾸지 않습니다. workflow가 plan 단계(Planned/Architectural)이면 `arc_reviewer` 배정은 마지막 Implementer가 끝난 뒤 만들어진 `mode: final` Tester가 완료되었을 때만 lease를 예약합니다. 단, final 리뷰가 이미 시작된 뒤의 correction loop(Implementer → Reviewer, Tester 재배정 없음)에서 배정하는 Reviewer는 새 final Tester를 요구하지 않습니다.
2. (Item B) supervisor는 시작했지만 lease 기록에 실패한 경우를 처리합니다. 시작한 supervisor의 identity를 확인해 종료하고, worktree record를 원래대로 되돌리고, 전용 reason `dispatch_start_unrecorded`로 hold합니다. supervisor guard 불변식은 테스트로 고정합니다.

## 2. 목표, 비목표, 반목표

**목표**
- G1: `prepare-dispatch` 입력 계약(키 집합)은 바뀌지 않습니다. Reviewer는 계속 `mode`를 보내지 않습니다.
- G2: plan 단계 workflow에서 Reviewer는 다음 조건을 만족할 때만 예약됩니다.
  - `createdAt >= L`(L은 4.3)인 `completed` 상태의 `mode: final` Tester가 있거나, correction loop가 진행 중입니다(4.3a).
  - workflow에 비종료 Implementer/Tester가 없습니다.
- G3: 판정 근거를 결과의 `finalTesterCheck`로 보여 줍니다.
- G4: bridge 시작 기록에 실패해도 실행 중이거나 기록되지 않은 supervisor, 어긋난 worktree record가 남지 않습니다. 실패는 전용 reason으로 보고합니다.
- G5: "`reserved` bridge lease에는 실행 중인 child가 없다"는 불변식을 테스트와 문서로 고정합니다. 이것이 자동 정리와 `cleanup-dispatches`의 안전 근거입니다.

**비목표(후속)**
- lease에 segment 시작 시각을 기록하는 것. 이것이 있으면 resume된 final Tester도 인정할 수 있습니다(결정 기록 D-A2의 기각안 O-C).
- supervisor guard(`mine`)에서 startTime까지 비교하는 것(J-B3).
- Tester 결과(pass/fail) 내용을 런타임이 읽는 것. 런타임은 lease 상태만 봅니다.

**반목표**
- lease 형식(v1–v4), 상태 집합, `NON_TERMINAL_STATES`, watch 출력을 바꾸지 않습니다.
- 자동 정리(선행 spec 4.5)와 `cleanup-dispatches`(선행 spec 4.6)의 대상 규칙을 바꾸지 않습니다.
- plan이 없는 workflow(task 단위 Reviewer가 있는 경우)에 새 hold를 추가하지 않습니다(D-A3).

## 3. 현재 동작 (변경 전 사실)

- `validateAssignment`(`lib/runtime/role-routing.mjs:196-211`): Tester만 `mode`(`task|final|baseline`)가 필수입니다. 다른 role이 `mode`를 보내면 `invalid_request`입니다(`:204-205`).
- lease gate(`role-routing.mjs:389-397`, `role-dispatch-store.mjs:26-51`)
- Implementer는 `plan` 또는 `plan-omitted`입니다. Tester는 `{kind:'tester',mode}`입니다.
- 그 밖의 role은 `null`이어야 합니다(`role-dispatch-store.mjs:31`).
- 시간 필드는 `createdAt`(최초 예약)과 `updatedAt`(마지막 쓰기)뿐입니다. resume은 같은 dispatchId에서 `segment+1`을 하고 `updatedAt`만 바꿉니다(`role-bridge.mjs:243`). 종료 lease는 30일 뒤 prune됩니다(`role-dispatch-policy.mjs:54`, `role-dispatch-store.mjs:184-198`).
- `prepareRoleDispatch`는 routing lock 안에서 다음 순서로 진행합니다.
- 종료 lease prune, 오래된 예약 자동 정리(`role-routing.mjs:357-359`)
- lease 목록 조회, 중복과 capacity 판정(`:367-375`)
- reason을 모아 decision 결정(`:386-387`)
- `lib/runtime/command.mjs:59,63`: `prepare-dispatch` 입력의 `mode`는 role과 상관없이 assignment로 전달됩니다.
- `run-dispatch` 경로(`role-bridge.mjs:84-89`)
- routing lock 안에서 `writeWorktreeRecord`, `starter()`, `writeLease({state:'starting',supervisor})` 순으로 실행합니다.
- starter가 실패하면 hold `host_sandbox_blocked`입니다. writeLease가 실패하면 예외가 lock 밖으로 나가 `hold(classifyLock(error))`가 됩니다(`:91-93`). `classifyLock`(`:41`)은 일반 fs 오류를 `activation_unverified`로 보냅니다.
- writeLease 실패 시 supervisor 정리와 record 복원은 없습니다.
- `resume` 경로(`role-bridge.mjs:232-244`)
- `previousRecord`를 읽고, record를 `segment+1`로 쓰고, `clearCancel`, `starter`, `writeLease` 순으로 실행합니다.
- starter가 실패하면 record를 복원합니다(`:237-240`). writeLease가 실패하면 복원하지 않습니다. 이때 lease는 원래 종료 상태와 segment로 남습니다.
- `writeLease`(`role-dispatch-store.mjs:113-123`): 검증하고 temp 파일에 쓴 뒤 rename합니다. 실패하면 기존 lease 파일은 바뀌지 않습니다.
- supervisor guard(`role-supervisor.mjs:522-534`)
- routing lock을 잡고 lease를 다시 읽습니다. `state==='starting' && supervisor.pid===process.pid`가 아니면 return하고 child를 띄우지 않습니다.
- starter는 호출자가 lock을 쥔 채 실행되므로, supervisor는 호출자의 기록이 끝난 뒤에야 lease를 판정합니다.
- heartbeat는 guard를 통과한 뒤에만 씁니다(`:539-541`).
- SIGTERM/SIGINT/SIGHUP을 받으면 abort만 하고 guard 판정까지는 진행합니다(`:1029-1031`).
- identity 확인: `processStartTime`/`processAlive`(`role-supervisor.mjs:87-96`, pid+`ps lstart` 비교)입니다. `startSupervisor`는 startTime을 얻지 못하면 `SIGKILL`로 정리합니다(`:490`).
- 자동 정리와 정리 대상
- `staleReservedLease`: reserved, `supervisor===null && child===null`, 24h 경과(`role-dispatch-store.mjs:136-140`).
- `cleanupEligibleLease`: bridge `reserved`(`:54-56`).
- `worktreeWriters`는 `reserved`를 writer에서 제외합니다(`:252`).

## 4. 설계

### 4.1 `prepare-dispatch` 입력 계약 (D-A1, v3)

- 입력 계약은 바꾸지 않습니다. `arc_reviewer`가 `mode`를 보내면 기존처럼 `invalid_request`입니다.
- `arc_tester`의 규칙(`task|final|baseline` 필수)과 `planRef` 규칙도 그대로입니다.
- `command.mjs`와 `validateAssignment`는 변경하지 않습니다.

### 4.2 검사 대상과 적용 여부 (D-A3)

- 검사는 `role==='arc_reviewer'`인 모든 배정에서 실행합니다. 다른 role의 결과에는 `finalTesterCheck`가 없습니다.
- 대상 lease는 anchor home의 lease 가운데 `workflowId === context.workflowId`인 것만입니다(J-S5).
- `basis` 판정은 workflow의 Implementer lease 전체를 대상으로 하며, 시작 여부와 무관합니다(J-S2). 다음 순서로 처음 맞는 값을 씁니다.
1. `gate?.kind==='plan'`인 Implementer가 하나라도 있으면 `'plan'`이고 `required:true`입니다.
2. `gate?.kind==='plan-omitted'`인 Implementer가 있으면 `'plan-omitted'`이고 `required:false`입니다.
3. gate가 없는(v1–v3) Implementer가 있으면 `'legacy'`이고 `required:false`입니다(J-A4).
4. 그 밖에는 `'no-implementer'`이고 `required:false`입니다.
- `required:false`이면 hold를 추가하지 않고 결과에 `finalTesterCheck`(`required:false`, `basis`)만 붙입니다.

### 4.3 순서 의미 (D-A2, O-A)

- **시작된 Implementer**: bridge는 `supervisor!==null || child!==null`, native는 `nativeAgentId!==null`입니다. 예약 상태에서 취소된 lease(자동 정리 포함)처럼 한 번도 시작되지 않은 lease는 L 계산에서 빠집니다(J-A2).
- **L**: 시작된 Implementer 가운데 종료 상태(`TERMINAL_STATES`)인 lease들의 `updatedAt` 최댓값입니다(ISO 문자열을 `Date.parse`로 비교, J-S1).
- resume된 Implementer는 마지막 segment가 끝날 때 `updatedAt`이 갱신되므로 L에 반영됩니다.
- 시작된 Implementer가 없으면 L은 `null`입니다(J-S3).
- **충족 Tester**: 다음 조건을 모두 만족하는 lease입니다.
- `role==='arc_tester'`, `gate?.kind==='tester'`, `gate.mode==='final'`
- `state==='completed'`(J-S4)
- L이 `null`이 아니면 `Date.parse(createdAt) >= L`
- 충족 Tester가 없으면 `final_tester_required`입니다.
- 귀결:
- L보다 먼저 만들어진 final Tester는 나중에 resume되어 완료되어도 인정되지 않습니다. fix 뒤에는 fresh `mode: final` Tester가 필요합니다.
- `failed`, `cancelled`, `unknown`으로 끝난 final Tester는 충족 Tester가 아닙니다. 다만 충족 Tester가 따로 있으면 hold를 만들지 않습니다(J-A3).
- gate가 없는 v1–v3 Tester는 충족 Tester가 될 수 없습니다.
- **비종료 검사**: `required:true`일 때, workflow에 비종료(`reserved|starting|running|unknown`) Implementer 또는 Tester(mode 무관)가 있으면 `final_review_dispatch_active`입니다. final shard가 진행 중인 경우도 여기에 걸립니다. 이전 이름의 Tester lease(`displayRoutingRole(role)`이 `arc_tester`인 `arc_qa` 계열)도 Tester로 봅니다(v4, F-1). 충족 Tester 조건은 바뀌지 않습니다.
- 두 reason은 함께 나올 수 있습니다.

### 4.3a correction loop 예외 (D-A4, v3)

- final 리뷰가 시작된 뒤 Reviewer 지적은 Implementer → Reviewer로 반복하고 Tester를 재배정하지 않습니다(`verification-common.md:81`). 이때 Reviewer를 새로 배정해도(교체, 재시작 등) 새 final Tester를 요구하지 않습니다.
- **시작된 Reviewer**: bridge는 `supervisor!==null || child!==null`, native는 `nativeAgentId!==null`인 `arc_reviewer` lease입니다(상태 무관).
- **correction loop 진행 중**: workflow에 `state==='completed'`인 `mode: final` Tester F와 시작된 Reviewer R이 있고 `Date.parse(R.createdAt) >= Date.parse(F.updatedAt)`입니다. 즉 final Tester가 끝난 뒤 실제로 시작된 Reviewer가 있습니다.
- 진행 중이면 `final_tester_required`를 더하지 않습니다. 비종료 검사(`final_review_dispatch_active`)는 그대로 적용합니다. fix Implementer가 끝나기 전에는 Reviewer recheck를 배정할 수 없습니다.
- 결과 `finalTesterCheck.correctionLoop`에 `{reviewerDispatchId, finalTesterDispatchId}`(가장 늦은 R과 그 기준 F)를 기록하고, 진행 중이 아니면 `null`입니다.
- 같은 Reviewer에게 이어서 메시지를 보내거나 bridge `resume`으로 이어 가는 recheck는 `prepare-dispatch`를 거치지 않으므로 이 검사와 무관합니다.


### 4.4 판정 위치와 결정

- 위치: routing lock 안에서 자동 정리(`role-routing.mjs:358`) 뒤, 같은 lease 목록 조회(`:367`) 결과를 씁니다. 자동 정리된 예약은 이미 `cancelled`이고 시작된 적이 없으므로 L에서 빠집니다.
- reason은 기존 `codes` 집합에 더합니다. 다른 hold reason(capacity, auth 등)과 함께 모두 보고합니다. `duplicate_dispatch`가 있으면 기존처럼 `deny`, 아니면 `hold`입니다.
- `allow`이면 lease를 예약합니다. Reviewer lease의 `gate`는 `null`로 유지합니다(J-A1). 따라서 lease 형식은 바뀌지 않습니다.

### 4.5 결과 `finalTesterCheck`

Reviewer의 모든 `prepare-dispatch` 결과(allow, hold, deny)에 붙입니다. 단 `invalid_request`처럼 검사에 도달하지 못한 조기 반환에는 붙이지 않습니다.

```json
{
"required": true,
"basis": "plan",
"lastImplementerAt": "2026-12-02T10:00:00.000Z",
"satisfiedBy": "dispatch-id-or-null",
"correctionLoop": null,
"active": [{"dispatchId": "…", "role": "arc_tester", "state": "running"}],
"finalTesters": [{"dispatchId": "…", "state": "completed", "createdAt": "…"}]
}
```

- `required:false`이면 `{required:false, basis}`만 붙입니다.
- `lastImplementerAt`은 L의 ISO 문자열 또는 `null`입니다.
- `satisfiedBy`는 충족 Tester 가운데 `createdAt`이 가장 늦은 것의 dispatchId, 없으면 `null`입니다.
- `active`와 `finalTesters`는 각각 최대 20개입니다.
- `finalTesters`는 workflow의 `mode: final` Tester를 상태와 무관하게 `createdAt` 내림차순으로 나열합니다(J-S6).
- `active`의 `role`은 `displayRoutingRole` 표기를 따릅니다.

### 4.6 bridge 시작 기록 실패 처리 (D-B1)

공통 규칙:
- 시작 순서(record, starter, writeLease)는 바꾸지 않습니다.
- starter가 성공한 뒤 `writeLease`가 예외를 던지면, 같은 routing lock 안에서 다음을 순서대로 실행하고 예외를 다시 던지지 않습니다.
1. **supervisor 종료(best-effort, J-B2, J-B6)**: starter가 반환한 `{pid,startTime}`으로 `processAlive`를 확인합니다.
   - 참이면 `process.kill(pid,'SIGKILL')`을 보내고 `'killed'`로 기록합니다. 신호 전송이 실패하면 `'unverified'`입니다.
   - 거짓이면 신호를 보내지 않고 시작 시각을 읽은 결과로 나눕니다(v4, Q1). 시작 시각을 읽었지만 다르면(pid 재사용) `'not_running'`입니다. 읽지 못했으면 `process.kill(pid,0)`으로 존재만 확인해 `ESRCH`이면 `'not_running'`, 그 밖에는(존재하거나 확인할 수 없음) `'unverified'`입니다.
   - 종료를 기다리지 않습니다. guard를 통과하기 전의 supervisor는 child, heartbeat, scratch를 만들지 않으므로 `SIGKILL`이 안전합니다.
2. **worktree record 복원**
   - run 경로는 `removeWorktreeRecord`입니다.
   - resume 경로는 `previousRecord`가 있으면 그것을 다시 쓰고, 없으면 제거합니다.
   - 성공하면 `'removed'`/`'restored'`, 실패하면 `'failed'`입니다. 재시도하지 않습니다.
3. **결과**: `decision:'hold'`, reason `dispatch_start_unrecorded`이고, `startCleanup:{supervisor, worktreeRecord}`를 붙입니다(J-B4).
- lease는 바꾸지 않습니다.
- run 경로는 `reserved`, `supervisor:null`로 남습니다. 같은 dispatchId로 `run-dispatch`를 다시 시도하거나 `cancel`할 수 있습니다. 24h 뒤에는 자동 정리 대상입니다.
- resume 경로는 원래 종료 상태와 segment로 남습니다. 같은 dispatchId로 `resume`을 다시 시도할 수 있습니다.
- resume 경로에서 이미 지운 cancel marker(`clearCancel`)는 되돌리지 않습니다. lease가 종료 상태여서 marker는 의미가 없습니다.
- run 경로에서 starter가 실패할 때 record가 남는 문제는 바꾸지 않습니다(J-B5). `worktreeWriters`가 `reserved`를 제외하므로 영향이 없습니다.
- `writeLease` 앞의 단계에서 나는 예외는 기존 처리(`classifyLock`)를 유지합니다.

### 4.7 supervisor guard 불변식 고정 (선행 spec 4.5 한계 문구 정정)

선행 spec 4.5의 "한계"는 native에서 `observe started`를 빠뜨린 경우만 다룹니다. bridge 시작 경쟁에 대해서는 이 spec이 다음과 같이 정정하고 보완합니다. 선행 spec 파일 자체는 수정하지 않습니다(J-S7).

- **불변식 INV-1**: CLI child는 supervisor만 띄웁니다. supervisor는 routing lock 아래에서 lease가 `state==='starting'`이고 `supervisor.pid===process.pid`임을 확인한 뒤에만 child를 띄웁니다. 확인에 실패하면 child 없이 종료합니다(`role-supervisor.mjs:522-534`).
- **귀결**
- `supervisor===null && child===null`인 `reserved` bridge lease에는 실행 중인 CLI child가 있을 수 없습니다.
- 시작했지만 기록되지 않은 supervisor는 lock이 풀린 뒤 guard에서 종료합니다.
- 따라서 24h 자동 정리와 `cleanup-dispatches`가 그런 lease를 `cancelled`로 바꿔 slot을 풀어도, 실행 중인 작업이 slot 밖으로 새지 않습니다.
- **남는 한계**
- guard는 pid만 비교합니다. 고아 supervisor가 lock을 기다리는 동안(최대 `lockDeadlineMs`) 같은 dispatch에 새 supervisor가 기록되고 pid까지 같아지면 오판할 수 있습니다. 4.6의 `SIGKILL`로 이 시간대를 줄이며, startTime 비교는 후속(J-B3)입니다.
- native 쪽 한계(선행 spec 4.5)는 그대로입니다.
- 이 불변식은 9.1의 테스트로 고정하고, `coordination-common.md`에 한 문장으로 적습니다(6.1).

### 4.8 reason code와 정책 (`role-dispatch-policy.mjs`)

| code | 발생 | decision | releaseCondition (영문 원문 초안) |
|---|---|---|---|
| `final_tester_required` | Reviewer, `required:true`, 충족 Tester 없음, correction loop 아님 | hold | `Dispatch a fresh mode: final Tester after the last Implementer finished, let it complete (record the completed event for a native route), then prepare the final Reviewer again.` |
| `final_review_dispatch_active` | Reviewer, `required:true`, workflow에 비종료 Implementer/Tester 있음 | hold | `Finish the listed Implementer or Tester dispatches of this workflow with observe or cancel, then prepare the final Reviewer again.` |
| `dispatch_start_unrecorded` | `run-dispatch`/`resume`에서 starter 성공 후 lease 기록 실패 | hold | `The supervisor start was not recorded in the lease; the started supervisor was stopped and the worktree record restored as reported in startCleanup. Make the dispatch store in the anchor home writable, then run run-dispatch or resume again for the same dispatch, or cancel it.` |

기존 reason 항목은 바꾸지 않습니다.

## 5. 파일과 계약 변경 표기

| 파일 | 변경 | 내용 |
|---|---|---|
| `lib/runtime/role-routing.mjs` | 변경 | `prepareRoleDispatch`의 final 검사, correction loop 예외와 `finalTesterCheck`(`validateAssignment`는 변경 없음)(검사 함수는 이 파일 또는 store의 새 export에 둘 수 있으며 Planner가 정함) |
| `lib/runtime/role-bridge.mjs` | 변경 | `runBridgeDispatch`, `resumeRoleDispatch`의 writeLease 실패 처리, `startCleanup` |
| `lib/runtime/role-dispatch-policy.mjs` | 변경 | reason 3개 추가 |
| `lib/runtime/role-dispatch-store.mjs` | 변경 없음(검사 helper를 여기 두기로 하면 새 export만 추가) | lease 형식, `validLeaseGate`, `staleReservedLease`, `cleanupEligibleLease`, `worktreeWriters` 불변 |
| `lib/runtime/role-supervisor.mjs` | 변경 없음 | guard와 `processAlive`를 그대로 사용. 불변식은 테스트로만 고정 |
| `lib/runtime/command.mjs` | 변경 없음 | 입력 계약 불변 |
| `lib/watch/**` | 변경 없음 | 새 상태·필드·gate 없음 |
| `lib/installer/**` | 변경 없음 | `forceFinishable`은 store 함수를 그대로 사용 |
| `shared/skill/runtime/role-routing.mjs`, `role-bridge.mjs`, `role-dispatch-policy.mjs` | 재생성 | 기존 생성 절차로 만든 사본 |
| `shared/skill/references/coordination-common.md` | 변경 | 6.1 |
| `shared/skill/references/verification-common.md` | 변경 | 6.2 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | 6.3 (EN/KO 동기화) |
| `tests/node/fixtures/rule-pins.json` | 변경 | `:5814`, `:5919`, `:5934`(RP-417) text 갱신과 신규·변경 문장 pin. 그 밖의 pin은 테스트 실패로 확인 |
| `tests/node/test-scope-contract.test.mjs` | 필요할 때만 | 위 pin의 origin. 문자열을 직접 단언하면 갱신 |
| `tests/node/runtime-versions.test.mjs:11` | 변경 | cooperative `baselineHash` 갱신(세 runtime 모듈이 `expectedModules`에 포함) |
| `MANIFEST.sha256` | 재생성 | 변경된 lib/shared 파일 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 설치되는 runtime 3개와 `references/{coordination,verification}.md` 항목(렌더 결과이므로 golden 테스트 실제값 사용) |
| `tests/node/role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `role-dispatch-policy.test.mjs`, supervisor 테스트 | 변경 | 9.1 |
| `docs/superpowers/specs/2026-12-02-runtime-dispatch-checks-design.md` | 변경 없음 | 승인된 문서. 4.5 정정은 이 spec 4.7에 기록(J-S7) |
| `tests/node/fixtures/instruction-contracts.json` | 필요할 때만 | 해시를 고정한 대상이 바뀌면 테스트 실패로 확인 후 갱신 |

## 6. 문서 변경

### 6.1 `shared/skill/references/coordination-common.md:101` (2단계)

- 문장 교체 없음(입력 계약 불변).
- 문장 추가 1: "In a workflow with a `Planned` or `Architectural` Implementer, every Reviewer request is the final review: it is held with `final_tester_required` until a `mode: final` Tester created after the last Implementer finished has completed, and with `final_review_dispatch_active` while an Implementer or Tester of the workflow is not terminal. Once a Reviewer has started after such a Tester completed, a Reviewer requested during the correction loop is not held for a new final Tester. `finalTesterCheck` reports the basis, the last Implementer time, the candidates and the correction loop."
- 문장 추가 2 (`run-dispatch`/`resume` 설명 근처, 위치는 Planner가 고정): "When the supervisor started but its start could not be recorded, `run-dispatch` or `resume` holds with `dispatch_start_unrecorded` after stopping that supervisor and restoring the worktree record (`startCleanup`). A supervisor launches the CLI only after it sees its own start recorded, so a `reserved` bridge lease never has a running child."

### 6.2 `shared/skill/references/verification-common.md:12` (D-A2, Q1)

- "**Final mode** runs once after all tasks are accepted and committed, as one fresh Tester assignment …"
→ "**Final mode** runs after all tasks are accepted and committed, as one fresh Tester assignment … A fix during final verification adds one fresh final-mode recheck below."
- "A new failure from final verification follows Implementer → Tester."
→ "A new failure from final verification follows Implementer → Tester; that recheck is a fresh `mode: final` Tester assignment at the fixed HEAD whose scope is the failures being resolved, the related tests of files the fix changed and the re-changed files of the fix commits, because `prepare-dispatch` holds the final Reviewer until a `mode: final` Tester created after the last Implementer finished has completed."
- RP-417 문장 끝에 추가: "For plan work, `prepare-dispatch` enforces this order for every Reviewer request, except a Reviewer requested during the final Reviewer correction loop."

### 6.3 `docs/harness-operation.md:422`, `docs/harness-operation-ko.md:422`

- EN: "A Tester must send `mode` …" 다음에 추가합니다. "In a Planned or Architectural workflow, a Reviewer waits for a completed final-mode Tester created after the last Implementer finished, except a Reviewer requested during the final review correction loop."
- KO: "Tester는 `mode`로 …" 다음에 추가합니다. "Planned 또는 Architectural 워크플로의 Reviewer는 마지막 Implementer가 끝난 뒤 만들어진 final 모드 Tester가 완료될 때까지 hold됩니다. 단, final 리뷰의 correction loop 중에 배정하는 Reviewer는 예외입니다."
- `dispatch_start_unrecorded` 안내가 들어갈 대응 위치가 있으면 EN/KO에 한 문장씩 넣습니다(Planner가 위치 확인).

## 7. 롤아웃과 호환

- lease v1–v4 읽기·쓰기, 상태 집합, watch, installer, TUI는 바뀌지 않습니다. Reviewer gate는 `null`이고 새 필드는 결과에만 있습니다.
- 입력 계약은 바뀌지 않습니다. 기존 호출자는 그대로 동작합니다. 업그레이드 뒤 진행 중인 plan workflow는 다음 Reviewer 배정부터 게이트가 적용됩니다. 런타임과 문서는 같은 설치로 함께 배포됩니다.
- 업그레이드 전에 v4로 기록된 final Tester도 4.3 조건을 만족하면 인정됩니다. v1–v3 Implementer만 있는 workflow는 `basis:'legacy'`로 검사하지 않습니다.
- 증거가 사라지는 경우: 30일 retention이 지나 Implementer와 Tester lease가 prune되면 basis가 바뀔 수 있습니다. 이것은 한계로 기록합니다(10절).

## 8. 수용 기준

**Item A**
- AC-A1: 입력 계약이 바뀌지 않습니다. `arc_reviewer`가 `mode`를 보내면 계속 `invalid_request`이고, 기존 Reviewer 입력은 그대로 받아들여집니다.
- AC-A2: Reviewer 이외 role의 결과는 변경 전과 같고 `finalTesterCheck`가 없습니다.
- AC-A10: final Tester F가 끝난 뒤 시작된 Reviewer R이 있으면, 그 뒤 fix Implementer가 끝났어도 새 Reviewer 배정에 `final_tester_required`가 붙지 않고 `correctionLoop`가 R과 F를 가리킵니다. F보다 먼저 생성된 Reviewer나 시작되지 않은 Reviewer는 correction loop를 만들지 않습니다. 비종료 Implementer가 있으면 `final_review_dispatch_active`는 그대로 붙습니다.
- AC-A3: workflow에 `plan` gate Implementer가 있고 충족 Tester가 없으면 `hold` + `final_tester_required`이고 lease는 생기지 않습니다. `createdAt >= L`인 completed `mode: final` Tester가 있으면 `allow`이고 `satisfiedBy`가 그 dispatchId입니다.
- AC-A4: 다음 Tester는 충족하지 않습니다. L보다 먼저 만들어진 final Tester(나중에 resume되어 completed가 된 경우 포함), `failed`/`cancelled`/`unknown` final Tester, `task`/`baseline` Tester, v1–v3 Tester.
- AC-A5: resume된 Implementer의 마지막 종료가 L을 갱신합니다. 한 번도 시작되지 않고 취소된 Implementer(자동 정리 포함)는 L에 들어가지 않습니다.
- AC-A6: `required:true`이고 비종료 Implementer나 Tester가 있으면 `final_review_dispatch_active`이며 `active`에 나열됩니다. 이전 이름의 비종료 Tester(`arc_qa` 계열)도 포함하고 `role`은 `arc_tester`로 표기합니다(v4).
- AC-A7: `plan-omitted`, `legacy`, `no-implementer` basis이면 final 검사 hold가 없고 `finalTesterCheck`가 `{required:false,basis}`입니다.
- AC-A8: 다른 workflowId의 lease는 basis, L, 충족 판정, active 어디에도 영향을 주지 않습니다. native와 bridge route는 같은 규칙을 따릅니다.
- AC-A9: final 검사 reason은 다른 hold reason과 함께 보고되고, `duplicate_dispatch`가 있으면 `deny`입니다. allow로 예약된 Reviewer lease는 `version:4`, `gate:null`입니다.

**Item B**
- AC-B1: `run-dispatch`에서 starter가 성공한 뒤 writeLease가 실패하면 다음을 모두 만족합니다.
- 결과는 `hold` + `dispatch_start_unrecorded`입니다.
- lease는 `reserved`, `supervisor:null`로 남고, worktree record는 없습니다.
- starter가 반환한 identity가 살아 있으면 `SIGKILL`이 보내지고 `startCleanup.supervisor==='killed'`이며, 살아 있지 않으면 `'not_running'`입니다. 시작 시각을 읽을 수 없고 pid가 있거나 확인할 수 없으면 신호 없이 `'unverified'`입니다(v4).
- AC-B2: `resume`에서 같은 실패가 나면 lease는 원래 종료 상태와 segment로 남고, record는 `previousRecord`(없으면 제거)로 복원되며, supervisor 처리는 AC-B1과 같습니다.
- AC-B3: record 복원에 실패해도 결과는 같은 hold이고 `startCleanup.worktreeRecord==='failed'`입니다. 예외가 호출자에게 나가지 않습니다.
- AC-B4 (INV-1): lease가 `reserved`이거나 다른 pid로 `starting`일 때 `runSupervisor`는 child를 spawn하지 않고 끝납니다.
- AC-B5: AC-B1 이후 같은 dispatch로 `run-dispatch`를 다시 시도하면 정상적으로 `starting`이 됩니다. 자동 정리와 `cleanup-dispatches` 대상 판정은 변경 전과 같습니다.
- AC-B6: writeLease보다 앞 단계의 실패는 기존 reason(`host_sandbox_blocked`, `activation_unverified` 등)을 유지합니다.

**공통**
- AC-C1: lease 형식, watch 출력, installer 동작에는 변경이 없습니다(기존 테스트 통과).
- AC-C2: 6절 문서가 반영되고 EN/KO가 같은 내용입니다. rule-pins, golden, MANIFEST, `baselineHash`가 갱신되어 관련 테스트가 통과합니다.
- AC-C3: 새 reason 3개가 정책 표에 있고 releaseCondition이 비어 있지 않습니다.

## 9. 검증

### 9.1 대상 테스트 (Planner가 파일별 케이스 위치를 고정)
- `tests/node/role-routing-dispatch.test.mjs`: fixture lease를 써서 표 형태로 AC-A1–A10을 검증합니다. 축은 다음과 같습니다.
- correction loop(F 뒤 시작된 Reviewer, F 앞 Reviewer, 시작되지 않은 Reviewer)
- basis 4종
- Tester의 `createdAt`이 L보다 앞인지 뒤인지
- resume된 Implementer
- 시작되지 않고 취소된 Implementer
- 비종료 Tester(shard)
- 실패한 final Tester
- 다른 workflow
- native와 bridge
- capacity와 함께 나오는 hold
- `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`: 주입한 `startSupervisor`와 writeLease 실패 유도로 AC-B1–B3, B5–B6을 검증합니다.
- 실패 유도 방법(dispatch 디렉터리 권한 조작, 검증 실패 lease, 주입 seam 추가 등)은 Planner가 정합니다. seam을 추가하면 결과 계약은 바꾸지 않습니다.
- 종료 검증은 실제 detached 자식(sleep 계열)이나 주입한 identity로 수행합니다.
- supervisor 테스트(기존 `runSupervisor` 테스트 파일, Planner가 확인): AC-B4. reserved lease와 다른 pid의 starting lease 각각에서 child spawn이 0회인지 봅니다.
- `tests/node/role-dispatch-policy.test.mjs`: AC-C3.

### 9.2 전체 회귀
- 저장소의 node suite 전체를 실행하고 기준선 대비 새 실패가 없는지로 판정합니다. 기존 실패와 부하성 flake는 기준선 규칙대로 분류합니다.

### 9.3 생성물과 매니페스트
- `shared/skill/runtime` 사본, `MANIFEST.sha256`, `installed-layout-golden.json`, `runtime-versions.test.mjs` `baselineHash`, `rule-pins.json`을 갱신하고, 해당 테스트(`runtime-versions`, golden layout, rule-pins, test-scope-contract)가 통과해야 합니다.

## 10. 한계

- 런타임은 Tester 결과의 pass/fail을 읽지 않습니다. `completed`는 필요조건일 뿐입니다. 실패 처분과 shard 병합 확인은 prompt 규칙이 맡습니다.
- native 완료 이벤트를 늦게 기록하면 Implementer의 L이 실제보다 늦어져 거짓 hold가 생길 수 있습니다. release는 fresh final Tester입니다.
- Orchestrator가 final Reviewer에 다른 `--workflow`를 쓰면 basis가 `no-implementer`가 되어 검사가 빠집니다. 같은 workflowId를 쓰는 것은 prompt 규칙입니다.
- 30일 retention 뒤에는 증거가 사라집니다.
- guard의 pid 비교 한계는 4.7에 적었습니다.
- correction loop 중에 생긴 별도 작업(예: known failure를 "fix now"로 처리한 task)은 런타임이 Tester를 요구하지 않습니다. 그 Tester는 prompt 규칙이 맡습니다.

## 11. 결정 기록

| ID | 결정 | 선택 | 기각한 대안과 이유 | 결과 |
|---|---|---|---|---|
| D-L | 깊이 | v3: Planned (설계 문서 승인 → plan 승인) | v2의 Architectural: Reviewer `mode` 입력(A2)이 빠져 근거가 사라짐. Item B의 수명 주기 문제로 Scoped 아님 | 설계 문서 승인 → plan 승인 |
| D-A1 | final Reviewer 구분 | v3: plan workflow의 모든 Reviewer에 적용(입력 불변, 사용자 결정) | v2의 `mode: task\|final` 필수: ARC 규칙상 plan 작업에는 task 단위 Reviewer가 없어(`verification-common.md:68`) 구분이 불필요하고 입력 호환성만 깸. 선택 입력, 상태 추론 | 입력 계약 불변 |
| D-A4 | correction loop | v3: final Tester 뒤 시작된 Reviewer가 있으면 새 final Tester 불요(사용자 결정) | 예외 없음(Reviewer 교체 시 ARC 규칙과 충돌), Reviewer 입력으로 표시(입력 변경 필요) | 비종료 검사는 유지 |
| D-A2 | 순서 의미 | O-A: completed `mode: final` Tester, `createdAt >= L` | O-B(fix 뒤 아무 mode Tester 허용, 규칙이 복잡하고 약함), O-C(segment 시작 시각 필드 추가, lease schema 변경) | fix 뒤 fresh final Tester 필요. 문서 6.2 갱신 |
| D-A3 | 검사 적용 | `plan` gate Implementer가 있을 때만 | Orchestrator 진술 입력(런타임 확인 불가), legacy 보수 적용(업그레이드 도중 Small workflow가 멈춤) | 그 밖에는 `basis` 표시만 |
| D-B1 | 시작 기록 실패 | B-1: 순서 유지, identity 확인 종료, record 복원, 전용 reason, 불변식 테스트 | 중간 상태 선기록(새 상태, A2 해당, 영향 범위 큼), record가 있으면 자동 정리 제외(영원히 정리 불가), 기록 전 heartbeat claim(guard가 있어 불필요한 결합) | lease, watch 불변 |
| D-Q1 | fix 뒤 recheck 범위 | recheck 범위만 `mode: final`로 (사용자 결정) | final mode 전체 재실행(contract tests와 check scripts 재실행 비용) | 6.2 문구 확정 |

## 12. 작성자 판단 목록

- J-A1: Reviewer lease의 gate는 `null`. 근거는 결과에만 남깁니다. lease schema가 바뀌면 구버전 reader의 `listLeases`가 전체 실패합니다.
- J-A2: 시작되지 않은 Implementer는 L에서 제외. 자동 정리 때문에 생기는 거짓 hold를 막습니다.
- J-A3: 실패한 final Tester는 hold를 만들지 않고, 비종료 Tester만 hold를 만듭니다. 처분은 prompt 규칙이 맡습니다.
- J-A4: legacy는 검사하지 않음(`basis:'legacy'`). 업그레이드 도중 멈춤을 방지합니다.
- J-A5: reason 이름 `final_tester_required`, `final_review_dispatch_active`.
- J-A6 (v3): correction loop 판정은 F의 `updatedAt`(완료 시각)과 R의 `createdAt`을 비교합니다. 시작되지 않은 Reviewer는 제외해 예약만 하고 취소한 Reviewer로 게이트를 우회하지 못하게 합니다.
- J-B1: 전용 reason `dispatch_start_unrecorded`. `activation_unverified`로는 원인을 구분할 수 없습니다.
- J-B2: 종료는 best-effort이고 결과를 표시합니다. 실패해도 INV-1이 child 실행을 막습니다.
- J-B3: guard의 startTime 비교는 후속으로 미룹니다.
- J-S1: L은 종료된 시작 Implementer의 `updatedAt` 최댓값. resume을 반영하는 유일한 기존 필드입니다.
- J-S2: basis는 시작 여부와 무관하게 Implementer 전체로 판정하고 `plan`을 먼저 봅니다. 혼합 workflow에서 보수적으로 동작합니다.
- J-S3: L이 `null`이면 completed final Tester가 하나라도 있으면 충족. 구현이 없으면 순서 기준도 없습니다.
- J-S4: Tester 충족은 `state==='completed'`만 봅니다(reasons는 보지 않음). pass/fail은 런타임이 판단하지 않습니다.
- J-S5: 검사 범위는 `context.workflowId`. 기존 중복 판정 범위와 같습니다.
- J-S6: `finalTesters`는 `createdAt` 내림차순 최대 20개. `blockingDispatches`의 상한 규칙과 맞춥니다.
- J-S7: 선행 spec 파일은 수정하지 않고 이 spec 4.7에 정정을 기록. 승인 문서를 고치려면 revision 승인이 필요합니다.
- J-B4: 결과 필드는 `startCleanup:{supervisor:'killed'|'not_running'|'unverified', worktreeRecord:'removed'|'restored'|'failed'}`.
- J-B5: run 경로의 starter 실패 시 record 잔존은 바꾸지 않음. 승인 범위 밖이고 `worktreeWriters`가 reserved를 제외해 영향이 없습니다.
- J-B6: 종료 신호는 pid에 보내는 `SIGKILL`. guard 전 supervisor는 child와 자원이 없고, `SIGTERM`은 abort만 해서 guard 판정까지 남습니다. 선례는 `role-supervisor.mjs:490`입니다.

## 개정 이력
- v1 (2026-12-02): 첫 완성 초안.
- v2 (2026-12-02): D-Q1을 사용자 결정(recheck 범위만)으로 확정하고 승인 상태로 변경.
- v3 (2026-12-02): 사용자 지적 반영. Reviewer `mode` 입력 제거(plan workflow의 모든 Reviewer에 적용), correction loop 예외(D-A4) 추가, 깊이를 Planned로 변경.
- v4 (2026-12-02, 사용자 승인): 최종 Reviewer F-1(이전 이름 Tester도 비종료 검사에 포함)과 Q1(시작 시각을 읽지 못하면 `ESRCH`만 `not_running`, 그 밖에는 `unverified`)을 4.3, 4.6, AC-A6, AC-B1에 반영.
