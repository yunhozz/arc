# final Tester 게이트 강화 설계 (Reviewer correction loop 중 final Tester 보류, recheck 범위 강제)

- 작성일: 2026-12-15
- 상태: 개정 3(`run-dispatch` 재판정, 2026-12-15 사용자 승인)
- 기준 소스: `/Users/ma-24-007/Desktop/workspace/arc/.claude/worktrees/mcp-server`, `feat/mcp-server`, HEAD `a2c2a13a`(대상 파일은 master와 같음)
- 작업 대상: 현재 checkout(사용자가 직접 선택)
- workflow: `final-tester-gate-20261215`, 난이도 L6 Architectural
- 후속 문서: plan(이 spec이 승인된 뒤 Planner가 작성)

## 1. 배경과 목적

실제 사고에서 두 가지 문제가 확인됐다.

**문제 1.** plan 작업에서 최종 전체 Reviewer 검토가 시작되고 지적이 나왔다. Orchestrator는 지적을 수정한 뒤 Reviewer recheck에 앞서 새 `mode: final` Tester를 보내 전체 회귀를 다시 돌렸다.
- 규칙은 "최종 검토 시작 뒤의 Reviewer 지적은 Tester 없이 Implementer → Reviewer로 반복"이다.
- Orchestrator는 `verification-common.md` Final mode의 "A fix during final verification adds one fresh final-mode recheck below."를 Reviewer 지적 수정에도 적용되는 것으로 잘못 읽었다.
- 런타임은 Reviewer 쪽 correction loop만 계산했다. 새 `mode: final` Tester는 막지 않았다(`lib/runtime/role-routing.mjs:368-421`, `:591-599`, `:639-641`).
- 추가된 Tester는 끝날 때까지 `final_review_dispatch_active`로 Reviewer도 막았다.

**문제 2.** final-mode Tester 실패 뒤의 recheck는 "해결 중인 실패 + 수정한 파일의 관련 테스트 + 수정 커밋의 re-changed files"만 실행해야 하고, 전체 회귀는 돌리지 않는다(`verification-common.md:12`, `handoff-prep.md:80`). 그런데 이를 강제하는 장치가 없었고, Orchestrator는 전체 회귀용 final brief를 그대로 복사했다.

**목적.**
- 런타임은 final Tester 요청의 종류(`finalScope`)를 선언받고, workflow의 lease 이력과 맞는지 검사한다.
- 최종 Reviewer correction loop 중에는 final Tester를 보류한다.
- Tester 프로필은 recheck brief의 내용을 검사한다.
- 규칙 문구는 "final 검증 중 수정"이 final-mode Tester 실패에 대한 수정만 뜻하도록 고친다.

## 2. 목표와 비목표

### 목표

- G1(D1): 최종 Reviewer correction loop가 시작된 plan workflow에서 새 `mode: final` Tester의 `prepare-dispatch`와 `mode: final` Tester의 `resume`을 `final_review_loop_active`로 보류한다.
- G2(D2, P1): `mode: final` Tester 요청에 `finalScope`(`initial | shard | recheck`)를 필수로 받는다. workflow와 맞지 않으면 `final_scope_mismatch`로 보류한다. 수정 뒤에는 `recheck`만 맞는다.
- G3(D2, P2): Tester 프로필은 `finalScope` 줄을 요구한다. `recheck` brief가 전체 회귀 명령 세트나 shard manifest를 인용하면 실행하지 않고 instruction conflict로 반환한다.
- G4(D1): 규칙 문구의 해당 문장을 바로잡고, 새 입력과 보류 사유를 문서화한다.

### 비목표

- plan이 없는 workflow에서 `mode: final`을 요청할 때의 동작. 입력 형식만 검증하고 판정은 하지 않는다.
- `mode: task`, `mode: baseline` Tester의 동작.
- 기존 Reviewer gate 판정(`final_tester_required`, `final_review_dispatch_active`, `finalTesterCheck` 출력 형태와 순서).
- 런타임이 Tester가 실행하는 명령을 관찰하거나 차단하는 것. 불가능하며 P2에서 받아들였다.
- bridge `run-dispatch`/`resume` brief 문자열 검사(P2에서 제외).
- standalone mode(Mixed routing 없음)의 런타임 검사. 이 모드에는 런타임 판정이 없고 규칙 문구와 Tester 프로필만 적용된다.
- D1 예외 override(P4).
- `lib/policy/role-policy.json`, `SKILL.md`. 기존 문구가 정확하다(A7).

## 3. 용어

- **plan workflow**: 같은 workflow, 같은 저장소의 lease 중 `gate.kind === 'plan'`인 Implementer가 있는 workflow. 기존 `planRequired`와 같다.
- **final Tester lease**: `role === 'arc_tester'`, `gate.kind === 'tester'`, `gate.mode === 'final'`인 lease.
- **started**: 기존 `hasStarted`. bridge는 `supervisor` 또는 `child`가 있고, native는 `nativeAgentId`가 있다.
- **`L`**: started이면서 terminal(`TERMINAL_STATES`)인 Implementer lease의 `updatedAt` 최댓값. 기존 `lastImplementerTime`(`role-routing.mjs:379-384`)과 같다. 없으면 `null`.
- **수정 있음(`fixAfterFinal`)**: started인 final Tester lease F가 있고 `L !== null && L > Date.parse(F.createdAt)`.
- **initial lease**: final Tester lease 중 `gate.finalScope === 'initial'`이거나 `finalScope` 키가 없는 것(legacy, A3).
- **correction loop**: 기존 `correctionLoop` 계산(`role-routing.mjs:391-399`). started인 가장 늦은 Reviewer R이 있고, `updatedAt <= R.createdAt`인 completed final Tester가 있으면 성립한다.

## 4. 요구사항

- R1: `prepare-dispatch`는 `arc_tester` + `mode: final` 요청에 `finalScope`를 필수로 받는다. 다른 역할이나 다른 mode에서는 받지 않는다(5.1).
- R2: 허용된 `mode: final` Tester의 lease `gate`와 결과 `gate`는 `{kind:'tester', mode:'final', finalScope}`이다. `finalScope`가 없는 기존 final lease도 유효하다(5.2).
- R3: plan workflow에서 correction loop가 성립하면 `mode: final` Tester 요청은 `final_review_loop_active`로 보류된다(5.4).
- R4: plan workflow에서 `finalScope`가 허용 집합에 없으면 `final_scope_mismatch`로 보류된다(5.5).
- R5: bridge `resume`은 plan workflow의 final Tester lease에 대해 R3 조건이면 `final_review_loop_active`, 그 lease가 생성된 뒤 Implementer가 끝났으면 `final_scope_mismatch`로 보류한다(5.6).
- R6: Reviewer gate의 판정과 출력은 바뀌지 않는다.
- R7: 규칙 문구(6장)와 Tester 프로필 조각(7장)을 바꾼다.
- R8: 런타임 미러, manifest, installed-layout golden, rule pin을 갱신한다.

## 5. 동작 규칙

### 5.1 입력 검증

- `lib/runtime/command.mjs:118`: `prepare-dispatch`의 선택 키에 `finalScope`를 추가하고, `:122-128` assignment 조립에서 그대로 넘긴다(`mode`와 같은 방식).
- `assignmentProblems`(`role-routing.mjs:244-248` 다음)에서 검사한다.

| 조건 | `invalidFields` 항목 |
|---|---|
| `role === 'arc_tester'`, `mode === 'final'`, `finalScope` 없음 | `{field:'finalScope', problem:'missing', expected:'initial, shard, recheck'}` |
| `role === 'arc_tester'`, `mode === 'final'`, 값이 셋 중 하나가 아님 | `{field:'finalScope', problem:'invalid_value', expected:'initial, shard, recheck'}` |
| `role === 'arc_tester'`, `mode`가 `task` 또는 `baseline`, `finalScope` 있음 | `{field:'finalScope', problem:'not_allowed', expected:'arc_tester mode final only'}` |
| `arc_tester`가 아닌 역할, `finalScope` 있음 | `{field:'finalScope', problem:'not_allowed', expected:'arc_tester mode final only'}` |
| `arc_tester`, `mode`가 없거나 잘못됨, `finalScope` 있음 | `finalScope` 항목은 추가하지 않음. `mode` 항목만 보고(A11) |

- 결과는 기존과 같이 `decision:'deny'`, `reasons:[invalid_request]`이다.
- MCP 서버는 `prepare-dispatch` 입력을 불투명 객체로 넘긴다(`src/mcp/tools.mts`, Orchestrator 확인). 그래서 MCP 쪽은 바꾸지 않는다.

### 5.2 lease gate 스키마와 legacy

`lib/runtime/role-dispatch-store.mjs` `validLeaseGate('arc_tester', gate)`는 다음 둘 중 하나일 때만 참이다.
- (a) `hasExactKeys(gate, ['kind','mode'])`, `gate.kind === 'tester'`, `gate.mode`가 `task|final|baseline` 중 하나. 기존과 같으며, `mode:'final'` 2키는 legacy final이다.
- (b) `hasExactKeys(gate, ['kind','mode','finalScope'])`, `gate.kind === 'tester'`, `gate.mode === 'final'`, `gate.finalScope`가 `initial|shard|recheck` 중 하나.

추가 규칙:
- 새로 만드는 lease는 `mode:'final'`이면 언제나 (b), `task`/`baseline`이면 (a)이다(`role-routing.mjs:639-641`).
- lease `version`은 4로 그대로 둔다.
- legacy final(2키)은 판정에서 `finalScope:'initial'`로 본다(A3).

### 5.3 판정 위치와 대상 lease

- 판정은 `prepareRoleDispatch`의 routing lock 안, 기존 `role==='arc_reviewer'` 분기(`:591-599`) 바로 다음의 `role==='arc_tester' && assignment.mode==='final'` 분기에서 한다.
- 대상은 기존 `workflowLeases`(같은 workflow, 같은 저장소, `:582-583`)이다.
- plan workflow가 아니면 5.4와 5.5를 건너뛴다(A5).
- correction-loop 계산은 `finalTesterCheckOf`에서 내부 helper(예: `correctionLoopOf(workflowLeases)`)로 뽑아 Reviewer gate와 공유한다. Reviewer gate의 `check` 키, 값, 순서, codes는 바뀌지 않는다(R6).
- 코드는 기존 `codes` Set에 `final_review_loop_active`, `final_scope_mismatch` 순서로 더한다. 다른 사유(`capacity_exhausted`, `duplicate_dispatch` 등)와 같이 나올 수 있고, decision 규칙은 기존과 같다(`duplicate`이면 `deny`, 아니면 `hold`). 보류 시 lease를 만들지 않는다.

### 5.4 D1 보류

- plan workflow이고 correction loop가 성립하면, `finalScope` 값과 관계없이 `final_review_loop_active`를 더한다.
- releaseCondition 끝에 `` Reviewer <reviewerDispatchId> started after final Tester <finalTesterDispatchId>.``를 붙인다. `prior_native_lease_unobserved`의 덧붙임 방식(`:625-630`)과 같다.
- `started` 기록이 없는 Reviewer는 loop를 만들지 않으므로 이 보류도 생기지 않는다. 기존 Reviewer gate와 같은 기준이다.

### 5.5 `finalScope` 허용 집합

plan workflow에서 허용 집합 `allowed`는 다음과 같다.

- `initial` ∈ allowed ⇔ completed initial lease가 없고, 수정 있음이 아니다.
- `shard` ∈ allowed ⇔ `state !== 'cancelled'`인 initial lease가 하나 이상 있고, 그중 `createdAt`이 가장 늦은 것을 I라 할 때 `L === null || L <= Date.parse(I.createdAt)`이다(A12).
- `recheck` ∈ allowed ⇔ 수정 있음이다.

요청한 `finalScope`가 allowed에 없으면 `final_scope_mismatch`를 더한다. releaseCondition 끝에는 `` Allowed finalScope: <allowed를 initial, shard, recheck 순서로 ', '로 연결하거나, 비면 none>.``을 붙인다.

| 상황 | allowed |
|---|---|
| final Tester 없음, task 작업만 끝남 | `initial` |
| initial이 started 전에 cancelled, 또는 failed/unknown(completed 아님), 그 뒤 Implementer 없음 | `initial`, `shard`(cancelled가 아닌 initial이 있을 때) |
| initial이 진행 중 또는 completed, 그 뒤 Implementer 없음 | completed면 `shard`, 진행 중이면 `initial`, `shard` |
| completed initial 뒤에 Implementer 끝남(이번 사고) | `recheck` |
| recheck R1 completed 뒤에 다시 Implementer 끝남 | `recheck` |
| legacy 2키 completed final, 그 뒤 Implementer 없음 | `shard` |
| started initial이 failed로 끝나고 그 뒤 Implementer 끝남 | `recheck`(A13) |

- 진행 중인 initial이 있을 때 `initial`이 허용되는 것은 런타임이 같은 종류의 중복을 막지 않는다는 뜻이다. 같은 task와 role의 비종료 lease는 기존 `duplicate_dispatch`가 막는다.

### 5.6 resume 보류 (bridge)

`lib/runtime/role-bridge.mjs` `resumeRoleDispatch`(`:248`)에 다음을 추가한다.
- 대상 lease가 final Tester lease이면, routing lock 안에서 같은 workflow, 같은 저장소의 lease를 `prepare-dispatch`와 같은 규칙(`readRepositoryRecord`, `sameRepositoryLease`)으로 모아 plan workflow인지 판정한다.
- plan workflow이고 correction loop가 성립하면 `hold` + `final_review_loop_active`. 덧붙임은 5.4와 같다.
- 그렇지 않고 `L !== null && L > Date.parse(lease.createdAt)`이면 `hold` + `final_scope_mismatch`. 덧붙임은 `` An Implementer finished after this final Tester was created.``이다.
- 보류 시 lease, segment, session은 바뀌지 않고 supervisor도 시작하지 않는다.
- 보류 검사는 기존 resume 상태 검사(`completed|failed`, session, revision) 뒤, supervisor 시작 전에 한다.
- `finalScope` 값과 legacy 여부와 관계없이 적용한다.
- 수정 전의 isolated 재실행이나 base 재실행을 위한 resume은 그대로 허용된다.
- native route의 이어서 하기는 런타임을 거치지 않으므로 적용 대상이 아니다(12장).

### 5.7 사유 코드와 releaseCondition

`lib/runtime/role-dispatch-policy.mjs` `RELEASE_CONDITIONS`에 `final_review_dispatch_active` 다음으로 추가한다.

```js
final_review_loop_active: 'The final Reviewer correction loop of this plan workflow has begun. Route final Reviewer findings through Implementer → Reviewer recheck without a mode: final Tester; do not prepare or resume a mode: final Tester in this workflow.',
final_scope_mismatch: 'Declare the finalScope that matches the workflow: initial for the first mode: final Tester, or its replacement while none has completed; shard for a fresh shard Tester of the approved full regression before any fix; recheck for a fresh recheck after a fix. After a fix, never resume a mode: final Tester; prepare a fresh one with finalScope recheck.',
```

### 5.8 결과 형태

- 결과에 새 키를 추가하지 않는다(A2).
- 허용된 `mode: final` Tester의 결과 `gate`에 `finalScope`가 포함된다.
- `finalTesterCheck`(Reviewer 전용)는 바뀌지 않는다.

## 6. 규칙 문구 변경 (영문 원문)

### 6.1 `shared/skill/references/verification-common.md`

(1) `:12` Final mode 단락의 다음 문장을

> A fix during final verification adds one fresh final-mode recheck below.

다음으로 바꾼다.

> A fix for a new failure that a final-mode Tester reported adds one fresh final-mode recheck below; a fix for a final Reviewer finding adds no final-mode Tester and follows the [final plan Reviewer correction loop](verification.md#final-plan-reviewer-correction-loop).

(2) 같은 단락에서 "That recheck never runs the approved full regression, and its brief cites no full regression command set." 바로 뒤에 다음을 넣는다.

> Every `mode: final` Tester request to `prepare-dispatch` states `finalScope`: `initial` for the first final-mode assignment or its replacement while none has completed, `shard` for a fresh shard Tester under **Full regression shards** below, and `recheck` for a recheck. `prepare-dispatch` holds a request whose `finalScope` does not match the workflow with `final_scope_mismatch`: once an Implementer has finished after a final-mode Tester was created, only `recheck` matches, so neither the approved full regression nor its shards run again. The brief states the same `finalScope` value as the prepared `gate`.

(3) `:85` "Final plan Reviewer correction loop" 첫 단락 끝에 다음을 넣는다.

> Once that review has begun, `prepare-dispatch` holds every new `mode: final` Tester request and `resume` holds every `mode: final` Tester dispatch with `final_review_loop_active`.

### 6.2 `shared/skill/references/coordination-common.md`

(1) `:151` 2단계의 "A Tester request requires `mode` (`task`, `final`, or `baseline`)." 바로 뒤에 다음을 넣는다.

> A `mode: final` Tester request also requires `finalScope` (`initial`, `shard`, or `recheck`), and `finalScope` with any other role or mode returns `invalid_request`.

(2) 같은 단락의 "Once a Reviewer has started after such a Tester completed, a Reviewer requested during the correction loop is not held for a new final Tester." 바로 뒤에 다음을 넣는다.

> In the same workflow, a `mode: final` Tester request is held with `final_review_loop_active` once a Reviewer has started after a completed `mode: final` Tester, and with `final_scope_mismatch` when its `finalScope` does not match the workflow: `initial` matches only while no `initial` final Tester has completed and no Implementer has finished after a started final Tester was created; `shard` matches only while a non-cancelled `initial` final Tester exists and no Implementer has finished after the latest one was created; `recheck` matches only after an Implementer has finished after a started final Tester was created. A final Tester dispatch recorded without `finalScope` counts as `initial`. The recorded `gate` of a `mode: final` Tester includes `finalScope`.

(3) `:156` 5단계의 "New Tester or Reviewer assignments never reuse a session." 바로 뒤에 다음을 넣는다.

> In a workflow with a `Planned` or `Architectural` Implementer, `resume` of a `mode: final` Tester is held with `final_review_loop_active` once a Reviewer has started after a completed `mode: final` Tester, and with `final_scope_mismatch` when an Implementer of the workflow finished after that Tester was created, in which case a fresh `mode: final` Tester with `finalScope: recheck` is prepared instead.

### 6.3 `claude|codex|gemini|grok/skill/references/handoff-prep.md` (4개 파일 같은 변경)

`:80`의 "A `mode: final` brief also cites the provisional trigger judgment ... and the re-changed-file list." 문장 바로 뒤에 다음을 넣는다.

> Every `mode: final` brief states `finalScope: initial`, `finalScope: shard` or `finalScope: recheck` with the value recorded in the prepared `gate`; without runtime routing, Orchestrator chooses it by the same rule as `prepare-dispatch`.

네 파일의 `:80` 원문은 바이트 단위로 같다(Orchestrator가 해시로 확인).

### 6.4 바꾸지 않는 문서

- `lib/policy/role-policy.json` [role.orchestrator-boundary]: "Once that review begins on plan work, every final Reviewer finding ... follows Implementer → Reviewer without Tester reassignment"로 이미 정확하다.
- `SKILL.md`: verification을 가리킬 뿐이다(A7).

## 7. Tester 프로필 조각 변경 (`lib/prompts/agent-fragments.json` `tester.verification-steps`)

(1) "When the brief cites an approved full regression, run its command set in place of the combined run, the re-changed-file tests and the contract tests, and also run the items of those three that the brief lists as not collected by that set." 바로 뒤에 다음을 넣는다.

> Require `finalScope: initial | shard | recheck` in every final-mode brief and report a missing value as a missing required input. With `finalScope: recheck`, run only the brief's recheck scope: the failures being resolved, the related tests of the files the fix changed and the re-changed files of the fix commits; a recheck brief that cites a full regression command set or a shard manifest is an instruction conflict, so return it to Orchestrator before running any command. With `finalScope: shard`, require `shard: <id> of <n>` and the shard manifest, and return a brief without them to Orchestrator as an instruction conflict.

(2) 다음 기존 문장은 바꾸지 않는다(개정 2. `mode: task`, `mode: baseline`의 동작은 비목표다).

> In task mode, or in baseline mode for a plan-approved capture, DO NOT run a command that is full regression, meaning the project's whole test suite (for example `npm test`) or any command that runs it, even when the brief or a plan step names it; return that command to Orchestrator as an instruction conflict.

바로 뒤에 다음을 넣는다.

> In final mode with `finalScope: recheck`, DO NOT run full regression in that same sense, and DO NOT run any other command of an approved full regression command set except the failing command itself when the failure being resolved cannot be rerun more narrowly by file or test name; return any other such command to Orchestrator as an instruction conflict, even when the brief or a plan step names it.

예외는 실패한 명령 자체에만 적용된다. 프로젝트 전체 테스트 묶음이나 그것을 실행하는 명령은 예외 없이 금지한다.

이 조각은 설치할 때 `lib/prompts/render.mjs` `renderAgentProfile`이 `claude|codex|gemini|grok/agents/arc-tester.*` 템플릿의 `ARC_AGENT_FRAGMENT` marker 자리에 넣는다. 템플릿 파일 자체는 바뀌지 않는다.

## 8. 파일·계약 변경 표

| 파일 | 변경 | 내용 |
|---|---|---|
| `lib/runtime/command.mjs` | 변경 | `prepare-dispatch` 선택 키 `finalScope`, assignment 전달(5.1) |
| `lib/runtime/role-routing.mjs` | 변경 | `assignmentProblems`, correction-loop helper, 5.4–5.5 판정, gate 생성(5.2) |
| `lib/runtime/role-dispatch-store.mjs` | 변경 | `validLeaseGate`(5.2) |
| `lib/runtime/role-dispatch-policy.mjs` | 변경 | `RELEASE_CONDITIONS` 2개(5.7) |
| `lib/runtime/role-bridge.mjs` | 변경 | `resumeRoleDispatch` 보류(5.6) |
| `shared/skill/runtime/{command,role-routing,role-dispatch-store,role-dispatch-policy,role-bridge}.mjs` | 생성 | `node scripts/update-runtime-assets.mjs`로 바이트 미러 |
| `shared/skill/references/verification-common.md` | 변경 | 6.1 |
| `shared/skill/references/coordination-common.md` | 변경 | 6.2 |
| `claude/skill/references/handoff-prep.md` 외 3개 플랫폼 | 변경 | 6.3 |
| `lib/prompts/agent-fragments.json` | 변경 | 7장 |
| `tests/node/fixtures/rule-pins.json` | 갱신 | 바뀐 문구를 pin한 항목(13882, 13912, 14457, 14504행 근처), 7장 (1)이 문장 중간에 들어가는 `RP-483`(agent:tester)의 text, 새 문구 pin |
| `tests/node/fixtures/installed-layout-golden.json` | 갱신 | `node tests/node/fixtures/installed-layout.mjs --write`(`build/native` 필요) |
| `MANIFEST.sha256` | 갱신 | `node scripts/update-manifest.mjs` |
| `tests/node/role-routing-dispatch.test.mjs` | 변경 | 10장 AC 테스트 추가. `AC10 tester mode recorded in lease and result gate`(`:322-331`)의 `final` 요청에 `finalScope` 추가, 기대 gate 3키 |
| `tests/node/role-bridge-resume.test.mjs` | 변경 | `AC10 resume keeps tester gate`(`:124-146`)에 `finalScope:'initial'`, 기대 gate 3키. 5.6 테스트 추가 |
| `tests/node/role-dispatch-store.test.mjs` | 변경 | `validLeaseGate` 경우 추가(`:48` 근처 tester gate 테스트) |
| `tests/node/role-dispatch-policy.test.mjs` | 변경 | 새 releaseCondition 문구 |
| `tests/node/test-scope-contract.test.mjs` | 변경 | 문장 인접성을 고정하는 기대값 2곳 갱신: `### Verification brief inputs`의 `RP-459` 다음에 6.3 문장이 오고 그 뒤에 `RP-993`이 온다. `**Final mode**` 단락 끝 순서는 `RP-415`, `RP-416`, `RP-1003`, 6.1(2) 문장들, `RP-417`, `RP-418`이다. 그 밖의 기대값은 바꾸지 않는다 |
| `lib/policy/role-policy.json` | 변경 없음 | 기존 문구가 정확함(A7). 미러와 instruction-contracts 해시도 그대로 |
| `SKILL.md`(플랫폼별) | 변경 없음 | A7. `tests/node/fixtures/instruction-contracts.json`의 skill 크기 기록도 그대로 |
| `tests/node/fixtures/instruction-contracts.json` | 변경 없음 | `protected` 해시 목록에 바뀌는 파일이 없음 |
| `claude|codex|gemini|grok/agents/arc-tester.*` 템플릿 | 변경 없음 | marker만 있고 조각 본문은 설치 때 렌더링됨 |
| `src/mcp/tools.mts` | 변경 없음 | 입력을 불투명 객체로 전달(Orchestrator 확인) |
| `tests/node/fixtures/bridge-args-golden.*` | 변경 없음 | bridge 인자가 바뀌지 않음 |
| `lib/runtime/bootstrap.mjs` `COOPERATIVE_RUNTIME_MODULES`, `lib/installer/runtime-assets.mjs` `RUNTIME_MODULE_PATHS` | 변경 없음 | 새 모듈이 없음 |

## 9. 변경 단위 (권장 순서)

1. **CU1 (D1 런타임)**: correction-loop helper 분리, 5.4, `final_review_loop_active`. 관련 테스트 포함.
2. **CU2 (D2 런타임)**: 5.1, 5.2, 5.5, `final_scope_mismatch`, 기존 테스트의 `mode:'final'` 호출 수정. CU1 다음(같은 파일).
3. **CU3 (resume 보류)**: 5.6. CU1, CU2 다음.
4. **CU4 (문구와 프로필)**: 6장, 7장. CU1–CU3의 코드 이름과 문구가 확정된 뒤.
5. **CU5 (재생성)**: 런타임 미러, `MANIFEST.sha256`, installed-layout golden, rule pins. 모든 바이트가 확정된 뒤 마지막에.

## 10. 수용 기준

- **AC1 (입력)**:
  - `arc_tester` + `mode:'final'`에 `finalScope`가 없으면 `deny`, `invalid_request`, `invalidFields`에 `{field:'finalScope', problem:'missing', expected:'initial, shard, recheck'}`.
  - 값이 `'full'`이면 `invalid_value`.
  - `mode:'task'`, `mode:'baseline'` Tester나 `arc_reviewer`에 `finalScope`가 있으면 `not_allowed`, `expected:'arc_tester mode final only'`.
  - `mode`가 없는 Tester에 `finalScope`만 있으면 `mode` 항목만 나온다.
  - CLI 입력의 `finalScope` 키는 unknown key로 거부되지 않는다.
- **AC2 (gate 기록)**: 허용된 `mode:'final'` 요청의 결과 `gate`와 lease `gate`는 `{kind:'tester', mode:'final', finalScope:<요청값>}`이다. `task`, `baseline`은 `{kind:'tester', mode}`이다.
- **AC3 (lease 검증)**:
  - `validLeaseGate('arc_tester', …)`는 2키 `final`(legacy)과 3키 `final`(세 값)을 받는다.
  - 3키인데 `mode`가 `task`나 `baseline`이거나, `finalScope`가 알 수 없는 값이거나, 키가 더 있으면 거부한다.
  - legacy 2키 final lease를 포함한 lease 목록을 `listLeases`가 읽는다.
- **AC4 (D1)**:
  - 조건: plan workflow, completed final F, F 뒤에 생성된 started Reviewer R, 그 뒤 completed fix Implementer.
  - 결과: `mode:'final'` 요청은 `finalScope` 세 값 모두 `hold`이고 codes에 `final_review_loop_active`가 있으며 lease가 생기지 않는다. releaseCondition은 `Reviewer <R> started after final Tester <F>.`로 끝난다.
  - 같은 상태에서 `mode:'task'` Tester는 이 코드 없이 `allow`.
  - R이 started가 아니면 이 코드가 없다. plan이 없는 workflow에서도 이 코드가 없다.
- **AC5 (initial 허용)**:
  - plan workflow에서 Implementer가 모두 끝났고 final Tester가 없으면 `finalScope:'initial'`은 `allow`.
  - 기존 initial이 started 전에 cancelled, 또는 started 뒤 failed이고 그 뒤 Implementer가 없으면 `initial`은 `allow`.
- **AC6 (initial 재실행 차단)**:
  - completed initial(3키 또는 legacy 2키)이 있고 그 뒤 Implementer가 없으면 `initial`은 `hold`, `final_scope_mismatch`, 덧붙임 `Allowed finalScope: shard.`.
- **AC7 (사고 경로)**:
  - completed initial 뒤에 Implementer가 끝나면 `initial`과 `shard`는 `hold`, `final_scope_mismatch`, `Allowed finalScope: recheck.`.
  - `recheck`는 `allow`.
- **AC8 (shard)**:
  - 진행 중이거나 completed인 initial이 있고 그 뒤 Implementer가 없으면 `shard`는 `allow`.
  - initial lease가 없거나 모두 cancelled면 `shard`는 `hold`(`Allowed finalScope: initial.`).
- **AC9 (recheck)**:
  - 수정이 없으면 `recheck`는 `hold`.
  - recheck R1이 completed된 뒤 다시 Implementer가 끝나면 `recheck`는 `allow`.
- **AC10 (resume)**:
  - plan workflow의 bridge final Tester lease가 completed이고 그 `createdAt` 뒤에 Implementer가 끝났으면 `resume`은 `hold`, `final_scope_mismatch`, 덧붙임 `An Implementer finished after this final Tester was created.`. lease의 `segment`, `state`, `sessionId`는 그대로이고 supervisor는 시작되지 않는다.
  - correction loop가 성립하면 `final_review_loop_active`.
  - 둘 다 아니면 기존처럼 `allow`(`AC10 resume keeps tester gate`, 기대 gate 3키).
- **AC11 (사유 문구)**: `RELEASE_CONDITIONS.final_review_loop_active`와 `.final_scope_mismatch`가 5.7의 문자열과 정확히 같다.
- **AC12 (Reviewer gate 불변)**: 기존 final gate 테스트(`final gate AC-A*`, correction loop 표 테스트 `:1179-1200` 등)가 기대값을 바꾸지 않고 통과한다.
- **AC13 (plan 없는 workflow)**: plan이 없는 workflow에서 `mode:'final'` + 세 값 모두 `allow`(5.5를 건너뜀).
- **AC14 (규칙 문구)**:
  - 6.1–6.3의 새 문장이 해당 파일에 정확히 들어 있다.
  - `verification-common.md`에 "A fix during final verification adds one fresh final-mode recheck below."가 없다.
  - 네 플랫폼 `handoff-prep.md`가 같은 문장을 가진다.
- **AC15 (Tester 프로필)**: 네 플랫폼의 렌더링된 Tester 프로필(`renderAgentProfile`)에 7장의 새 문장들이 있고, task·baseline 금지 문장은 작업 전 원문 그대로다. 개정 1까지의 문장("In task mode, in final mode with `finalScope: recheck`, or in baseline mode"로 시작)은 없다. rule pin과 부재 테스트가 이를 고정한다.
- **AC16 (산출물 정합)**: `update-runtime-assets --check`, `update-manifest --check`, installed-layout `--diff`가 drift 없이 끝난다.

## 11. 검증 경로 (관련 테스트와 check script만)

**관련 테스트** (바뀌는 파일을 직접 검사하거나 데이터로 읽는 것)
- `tests/node/role-routing-dispatch.test.mjs`
- `tests/node/role-bridge-resume.test.mjs`
- `tests/node/role-dispatch-store.test.mjs`
- `tests/node/role-dispatch-policy.test.mjs`
- `tests/node/status-labels.test.mjs`(`RELEASE_CONDITIONS`를 읽음)
- `tests/node/dispatch-lease-v2.test.mjs`(releaseCondition과 lease를 읽음)
- `tests/node/agent-fragments.test.mjs`
- `tests/node/rule-pins.test.mjs`
- `tests/node/installed-layout-golden.test.mjs`
- `tests/node/manifest.test.mjs`
- `agent-fragments.json`을 읽는 계약 테스트:
  - `tests/node/test-scope-contract.test.mjs`
  - `tests/node/run-mode-contract.test.mjs`
  - `tests/node/plan.test.mjs`
  - `tests/node/package.test.mjs`
  - `tests/node/upgrade-harness.test.mjs`
  - `tests/test_harness_contract.py`
  - `tests/test_claude_payload.py`
  - `tests/test_arc_policy.py`
- `verification-common.md`, `coordination-common.md`, `handoff-prep.md`를 데이터로 읽는 그 밖의 테스트는 Planner가 plan 작성 때 read-only grep으로 확정한다.

**check script**
- `node scripts/update-runtime-assets.mjs --check`
- `node scripts/update-manifest.mjs --check`
- `node tests/node/fixtures/installed-layout.mjs --diff`

**실행 방식**
- 프로젝트 runner가 직렬로 선언한 파일은 Planner가 runner 스크립트를 보고 별도 명령으로 분리한다.
- 전체 회귀는 이 spec의 검사나 수용 기준이 아니다. 실행 여부는 final-mode 전에 사용자가 정한다.

## 12. 한계와 미검증

**한계**
- 런타임은 Tester가 실행하는 명령을 보지 못한다. recheck가 전체 회귀를 돌리지 않는다는 보장은 런타임 분류/선언 검사(5.4–5.6)와 Tester 프로필의 brief 내용 검사(7장)까지다(P2).
  - Orchestrator가 런타임 `gate`와 다른 `finalScope`를 brief에 쓰면 막지 못한다.
  - 수정 전에 `shard`로 선언해 전체 회귀 일부를 다시 돌리는 것도 런타임은 막지 못한다. 이 경우는 Tester의 shard 줄과 manifest 요구, 그리고 규칙 문구로 막는다.
- (개정 3에서 해소) `run-dispatch`도 예약(`reserved`)한 final Tester를 시작하기 전에 5.6과 같은 판정을 한다. 예약 뒤 끝난 Implementer가 있거나 correction loop 중이면 시작하지 않고 예약을 그대로 둔다.
- 수정 Implementer가 끝나기 전에는 "수정 있음"으로 보지 않으므로, 그동안은 런타임이 `recheck`만으로 제한하지 않는다.
- native route의 이어서 하기와 standalone mode에는 런타임 검사가 없다.
- started 기록이 없는 native Reviewer는 D1 보류를 만들지 않는다. 기존 Reviewer gate와 같은 한계다.
- 수정 뒤의 blocked shard 후속 Tester는 보류된다(P3). 사용자 선택지는 host 실행, CI 대체, 미검증 처리다.
- started initial이 비정상 종료(failed)된 뒤 수정이 있으면 `recheck`만 허용된다(A13). 끝나지 않은 initial 범위는 기존 미검증 절차로 사용자가 결정한다.
- 다운그레이드: 3키 gate lease가 anchor home에 남은 상태(보존 30일, `LEASE_RETENTION_MS`)에서 구버전 런타임으로 되돌리면, 구버전 `validateLease`가 그 lease를 거부한다. `listLeases`가 throw하면서 routing 명령이 hold된다. v4 gate 도입 때와 같은 성격이며 다운그레이드는 지원하지 않는다.

**U1–U5 확인 결과**
- **U1 (프로필 생성)**: `agent-fragments.json`은 설치와 manifest 검증 때 `renderAgentProfile`(`lib/prompts/render.mjs:258-277`)이 플랫폼 템플릿의 marker 자리에 넣는다(`lib/installer/manifest.mjs:82-86`). 저장소의 생성 파일은 없다. manifest check는 `node scripts/update-manifest.mjs --check`(`:27`)이고, golden은 `tests/node/fixtures/installed-layout.mjs --write|--diff`다.
- **U2 (cooperative 버전)**: `cooperativeVersions()`(`lib/runtime/bootstrap.mjs:17-22`)는 `COOPERATIVE_RUNTIME_MODULES` 전체 바이트의 해시를 쓴다. 바꾸는 다섯 모듈이 모두 포함되므로, 설치 뒤 진행 중인 cooperative workflow는 `assign-agent/check/review/commit`에서 `cooperative.versions`로 hold된다(`lib/runtime/cooperative.mjs:193`, `:231`). 기존 버전 변경 기록 절차(`lib/runtime/verification.mjs:52-54`)로 풀어야 한다. 모든 런타임 릴리스에 공통인 성질이다.
- **U3 (혼합 버전)**: `readActivation`(`lib/runtime/role-routing.mjs:101-109`)은 참여하는 모든 플랫폼의 설치 런타임 해시가 실행 중인 런타임 해시와 같을 것을 요구하고, 다르면 `activation_unverified`다. 설치기도 publish 때 같은 조건을 확인한다(`lib/installer/role-routing.mjs:210-218`). 그래서 서로 다른 버전이 한 anchor home에서 함께 동작하지 않는다. 남는 위험은 위의 다운그레이드뿐이다.
- **U4 (테스트 위치)**: `mode:'final'`로 `prepare-dispatch`를 직접 부르는 기존 테스트는 `tests/node/role-routing-dispatch.test.mjs:322-331`과 `tests/node/role-bridge-resume.test.mjs:124-146` 두 곳이다. `:980`과 `:1526`은 Reviewer에 `mode`를 주는 거부 테스트라서 영향이 없다. final gate 테스트는 `seedLease`로 2키 final gate(`:696` `finalGate`)를 만들고 legacy로 유효하게 남는다. lease gate 검증 테스트는 `tests/node/role-dispatch-store.test.mjs`(`:48`)다.
- **U5 (instruction-contracts)**: `tests/node/fixtures/instruction-contracts.json`의 `protected` 해시 목록에는 바뀌는 파일이 없다. 플랫폼 skill 크기 기록도 바뀌지 않는 `SKILL.md` 기준이라 갱신이 필요 없다.

**미검증으로 남는 것**
- **U-a (native 세션 재시작)**: 프로필 내용이 바뀌면 routing marker의 profile hash가 바뀐다. 설치기가 이때 routing revision을 올리는지는 확인하지 못했다. 올린다면 native host는 새 세션이 필요하다(`native_profile_reload_unverified`). 모든 프로필 변경 릴리스에 공통이며, Planner가 plan 작성 때 확인한다.
- 바뀌는 reference 문서를 읽는 테스트의 전체 목록(11장).

## 13. 결정 기록

### 사용자 결정

- **D1 (Reviewer loop 중 final Tester 런타임 보류)**
  - 선택: correction loop가 성립하면 `prepare-dispatch`가 새 `mode: final` Tester를 새 사유 코드로 보류하고, verification-common 문구를 고친다.
  - 버린 안: 규칙 문구만 고치기. 이번 사고가 바로 문구 오독이었으므로 다시 생길 수 있다.
  - 결과: 5.4, 6.1(1)(3), 6.2(2), 사유 `final_review_loop_active`.
- **D2 (recheck 범위 유지와 강제)**
  - 선택: 현재 recheck 범위를 그대로 두고, recheck가 전체 회귀를 돌리지 못하게 강제한다.
  - 버린 안: 실패한 테스트만 재확인하도록 범위 축소. 수정이 다른 테스트를 깨뜨리는 경우를 놓친다.
  - 결과: 5.5, 5.6, 7장.
- **P1 (입력 스키마)**
  - 선택: `finalScope` 필수 입력(안 B).
  - 버린 안: 런타임 추정만 하기(안 A). shard와 recheck, 실패한 첫 final의 대체 Tester를 구분할 수 없고, Orchestrator가 결과를 무시하면 효과가 없다.
  - 결과: 입력, lease gate, 문서가 바뀌고 `mode: final`을 부르는 기존 호출을 수정해야 한다.
- **P2 (강제 수준)**
  - 선택: 런타임 분류 검사 + Tester 프로필의 brief 내용 검사.
  - 버린 안:
    - (안 C) bridge brief 문자열과 기록된 명령 세트 비교: native를 막지 못하고, 새 상태 저장이 필요하며, 오탐과 누락이 생긴다.
    - (안 D) 프롬프트만 고치기: 강제가 되지 않는다.
  - 결과: 12장 한계 첫 항목.
- **P3 (수정 뒤 blocked shard 후속)**
  - 선택: 보류 유지.
  - 버린 안: 수정과 관계없이 `shard` 허용. 수정 뒤 전체 회귀 일부를 다시 돌리는 길이 열린다.
  - 결과: 5.5 `shard` 조건, 12장.
- **P4 (D1 override)**
  - 선택: override 없음.
  - 버린 안: 사용자 승인 입력으로 해제. 규칙상 loop 중 final Tester가 필요한 정상 경로가 없고 우회 경로만 늘어난다.
  - 결과: 5.4에 예외가 없다.

### Architect 판단

- **A1 (이름)**
  - 선택: 코드 `final_review_loop_active`, `final_scope_mismatch`. 입력 `finalScope`, 값 `initial|shard|recheck`.
  - 버린 안: `final_tester_after_review` 등. 기존 `final_*` 명명과 맞지 않는다.
  - 결과: 5.7.
- **A2 (결과 형태)**
  - 선택: 새 결과 키 없음. releaseCondition에 세부 정보를 붙인다.
  - 버린 안: `finalScopeCheck` 같은 새 결과 키. 출력 스키마와 테스트가 늘어난다.
  - 결과: 5.8. 선례는 `prior_native_lease_unobserved`.
- **A3 (legacy final)**
  - 선택: `finalScope`가 없는 final lease는 `initial`로 본다.
  - 버린 안: 판정에서 무시하기. 업그레이드 중인 workflow에서 전체 회귀가 다시 돌 수 있다.
  - 결과: 5.2, 5.5.
- **A4 (불일치 코드 수)**
  - 선택: 코드 하나에 허용 값을 덧붙인다.
  - 버린 안: 값별 코드 세 개. 코드가 늘고 해제 행동은 같다.
  - 결과: 5.5.
- **A5 (plan이 없는 workflow)**
  - 선택: 판정을 건너뛰고 입력 형식만 검사한다.
  - 버린 안: plan이 없는 workflow의 final 요청 차단. 비범위이고 기존 동작이 바뀐다.
  - 결과: AC13.
- **A6 (bridge resume 보류)**
  - 선택: 포함하고, 기존 두 코드를 재사용한다.
  - 버린 안: 제외. 완료된 final Tester를 resume하면 D1과 D2가 우회된다. 새 코드를 만드는 안은 코드만 늘어난다.
  - 결과: 5.6, AC10.
- **A7 (`role-policy.json`, `SKILL.md`)**
  - 선택: 변경 없음.
  - 버린 안: 문구 보강. 기존 문구가 정확하고, 바꾸면 정책 해시와 관리 섹션 재생성 범위가 커진다.
  - 결과: 6.4.
- **A8 (lease gate에 기록)**
  - 선택: 3키 gate.
  - 버린 안: 기록 없이 매번 추정. 실패한 initial의 대체와 completed shard를 구분하지 못한다.
  - 결과: 5.2. 다운그레이드 한계(12장). 혼합 버전 위험은 U3으로 해소했다.
- **A9 (bridge brief 검사 제외)**
  - 선택: 제외. P2와 같은 근거다.
  - 결과: 비목표.
- **A10 (시작 요약에서 변경)**
  - 선택: "loop 중 사용자 요청 검사는 `mode: task`로" 문장을 규칙과 releaseCondition에 넣지 않는다.
  - 버린 안: 넣기. 승인된 결정이 아니며 새 라우팅 규칙이 된다.
  - 결과: 5.7 문구는 보류 사실과 기존 loop 경로만 말한다.
- **A11 (입력 보고)**
  - 선택: `mode`가 없거나 잘못됐으면 `finalScope` 항목은 보고하지 않는다.
  - 버린 안: 둘 다 보고. 원인이 하나인데 항목이 두 개가 된다.
  - 결과: 5.1.
- **A12 (shard 기준)**
  - 선택: cancelled가 아닌 initial 중 가장 늦은 것을 기준으로 한다.
  - 버린 안: 상태와 관계없이 모든 initial을 기준으로 하기. 시작 전에 취소된 initial에 shard가 붙을 수 있다.
  - 결과: 5.5, AC8.
- **A13 (비정상 종료 initial 뒤의 수정)**
  - 선택: `recheck`만 허용한다.
  - 버린 안: `initial` 재허용. 수정 뒤에 전체 회귀가 다시 돈다.
  - 결과: 12장 한계.

## 14. 개정 이력

- 개정 0(2026-12-15): 첫 초안. 시작 요약 승인과 P1–P4 답변을 반영했다.
- 개정 1(2026-12-15): T4 구현 중 확인한 사실 반영(제품 결정 아님). 승인된 삽입 위치가 기존 문장 인접성을 고정하는 `tests/node/test-scope-contract.test.mjs` 기대값 2곳과 `RP-483` pin text를 깨므로, 두 곳을 변경 대상에 추가했다. 문구와 위치는 바꾸지 않는다.
- 개정 2(2026-12-15): 최종 Reviewer 지적 M1에 대한 사용자 결정(답변 "승인") 반영. 7장 (2)의 금지 문구가 `mode: task`, `mode: baseline`까지 넓어져 태스크 필수 검사를 막을 수 있고, 좁힐 수 없는 실패 명령의 recheck도 막는 문제를 고쳤다. 기존 문장을 되돌리고 recheck 문장을 따로 둔다. AC15를 맞추고, Reviewer가 확인한 런타임 한계 2건을 12장에 추가했다.
- 개정 3(2026-12-15): 사용자 결정("2-a 만 고쳐", 범위 "승인"). 예약한 final Tester를 수정 뒤에 시작하는 경우를 `run-dispatch`에서 막는다. plan 없는 Small 작업으로 진행했으며 입력, 저장 형식, 사유 코드는 바꾸지 않는다.
