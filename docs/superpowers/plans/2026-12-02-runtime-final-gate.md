# 런타임 final 게이트 구현 계획: final Reviewer 전 final Tester 요구, bridge 시작 기록 실패 정리

- 상태: 승인 v4 (2026-12-03, 사용자 승인; 최종 Reviewer F-2 반영. v3: T4·T5와 2차 최종 검증 추가)
- 전체 회귀: final 검증에서 실행하도록 사용자 승인(2026-12-02, 승인 시점 HEAD는 final mode 시작 HEAD로 기록). T4·T5 뒤 새 HEAD에서 다시 실행하도록 사용자 승인(v3)
- 작성일: 2026-12-02
- 깊이: Planned (설계 승인 v3 → plan 승인)
- 대상: `/Users/ma-24-007/Desktop/workspace/arc`, `feat/runtime-dispatch-checks` @ `8af546fe`
- 설계: `docs/superpowers/specs/2026-12-02-runtime-final-gate-design.md` 승인 v4, `sha256:5edf52f0069b6f2acd6c51a447308934350fc62f3745723ac8677cd65c2f2c41` (T1–T3은 v3 `sha256:9c2fcbe23c52b8cdf17cf6968ac154496794fcf6641bcd3665523735877c99f0` 기준)
- workflow: `runtime-final-gate-20261202`

**Goal:** plan workflow에서는 완료된 fresh `mode: final` Tester가 있어야 Reviewer를 예약하게 합니다(입력 계약은 바꾸지 않고 correction loop는 예외, Item A). bridge 시작 기록에 실패하면 supervisor를 종료하고 worktree record를 복원한 뒤 `dispatch_start_unrecorded`로 hold합니다(Item B). supervisor guard 불변식은 테스트와 문서로 고정합니다.

**Architecture:** Item B는 `role-bridge.mjs`만 바꾸므로 먼저 합니다(T1). Item A는 `prepareRoleDispatch` 안에 순수 판정 함수를 추가합니다(T2). 문서는 두 동작이 모두 확정된 뒤 따로 바꿉니다(T3). 세 작업 모두 `MANIFEST.sha256`과 `installed-layout-golden.json`을 쓰고, T1과 T2는 `role-dispatch-policy.mjs`와 `runtime-versions.test.mjs` `baselineHash`도 함께 씁니다. 그래서 모든 작업을 직렬로 진행합니다.

**Tech Stack:** Node.js ESM, `node:test`, `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`

## Global Constraints
- 입력 계약, lease 형식(v1–v4), 상태 집합, watch, installer, `role-dispatch-store.mjs`, `role-supervisor.mjs`, `command.mjs`는 바꾸지 않습니다(spec 2 반목표, 5절).
- reason 문구(spec 4.8 표의 releaseCondition)는 글자 그대로 씁니다.
- `node --test`에는 항상 `--test-timeout=300000`을 붙입니다. serial 대상은 `--test-concurrency=1`로 따로 실행합니다(선례: `role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`).
- `lib/runtime/*`를 바꾼 작업은 같은 작업 안에서 다음을 실행합니다.
- `node scripts/update-runtime-assets.mjs`
- `node scripts/update-manifest.mjs`
- golden 실제값 반영
- `runtime-versions.test.mjs` `baselineHash` 실제값 반영(테스트가 실패할 때만)
- `shared/skill/**`을 바꾼 작업은 `node scripts/update-manifest.mjs`를 실행하고 golden을 반영합니다.
- 매 커밋에서 `node scripts/update-manifest.mjs --check`가 통과해야 합니다.
- `update-runtime-assets.mjs` 실행 뒤 `git diff --name-only`에 그 작업 대상이 아닌 `shared/skill/runtime/*` 변경이 보이면 멈추고 보고합니다. golden diff에 대상 밖 항목이 보여도 같습니다.
- `docs/harness-operation.md`와 `docs/harness-operation-ko.md`는 같은 커밋에서 바꿉니다.
- 설치된 runtime은 이 브랜치보다 오래된 버전입니다. 이 workflow의 배정은 설치된 runtime을 쓰므로 새 게이트가 이 workflow 자체에는 적용되지 않습니다.

## Review Focus (최종 Reviewer 참고)
1. 시작 기록 실패 시 종료 신호가 엉뚱한 프로세스에 가지 않아야 합니다. `processAlive({pid,startTime})`가 참일 때만 `SIGKILL`을 보내고, identity가 정수 pid>0이 아니면 신호 없이 `'unverified'`로 둡니다(PJ3). T1 테스트 `AC-B1 … identity mismatch … sends no signal`이 고정합니다.
2. try/catch는 `writeLease` 호출만 감쌉니다. `writeLease` 앞 단계의 예외는 기존 `classifyLock` 경로로 가야 합니다(AC-B6).
3. correction loop 판정은 시작된 Reviewer만 인정합니다. 예약만 하고 취소한 Reviewer로 게이트를 우회하면 안 됩니다(J-A6). T2 `AC-A10` 표가 고정합니다.
4. L 계산은 시작되지 않은 Implementer를 빼고, 같은 호출에서 자동 정리된 예약도 뺍니다(4.4 순서). T2 `AC-A5`가 고정합니다.

---

## 파일 구조

| 파일 | 책임 | 작업 |
|---|---|---|
| `lib/runtime/role-bridge.mjs` | `runBridgeDispatch`(:84-89)와 `resumeRoleDispatch`(:232-244)의 writeLease 실패 처리, 내부 helper `unrecordedStart` | T1 |
| `lib/runtime/role-dispatch-policy.mjs` | `RELEASE_CONDITIONS`(:81~)에 `dispatch_start_unrecorded`(T1), `final_tester_required`와 `final_review_dispatch_active`(T2) 추가 | T1, T2 |
| `lib/runtime/role-routing.mjs` | 새 export `finalTesterCheckOf`(순수 함수), `prepareRoleDispatch`(:367-387 사이)에서 호출, catch 경로 처리(:408-409) | T2 |
| `shared/skill/references/coordination-common.md` | :101(2단계 끝)과 :106(5단계 끝)에 문장 추가 | T3 |
| `shared/skill/references/verification-common.md` | Final mode 문단(:12) | T3 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | :422와 :138 | T3 |
| `lib/runtime/role-dispatch-store.mjs`, `role-supervisor.mjs`, `command.mjs` | 변경 없음 | 사유: PJ1. store에 helper를 두지 않고, supervisor는 테스트로만 고정하며, 입력 계약이 불변 |
| `tests/node/fixtures/instruction-contracts.json` | 변경 없음(예상) | 사유: 이 파일은 SKILL/global 크기, contract heading, `git-evidence.mjs` 해시만 고정합니다(:1-45, 선례 T2 :188,:200). 이번 변경은 heading이나 SKILL.md를 바꾸지 않습니다. T3에서 `instruction-layout.test.mjs`로 확인하고, 실패하면 멈추고 보고합니다 |
| `docs/superpowers/specs/2026-12-02-runtime-dispatch-checks-design.md` | 변경 없음 | J-S7 |

---

### Task T1: bridge 시작 기록 실패 정리와 supervisor guard 불변식 고정 (Item B)

**목표:** starter가 성공한 뒤 `writeLease`가 예외를 던지면, 같은 lock 안에서 다음을 차례로 처리합니다. 예외는 다시 던지지 않습니다.
1. identity를 확인하고 supervisor에 `SIGKILL`을 보냅니다.
2. worktree record를 복원합니다.
3. hold `dispatch_start_unrecorded`와 `startCleanup`을 반환합니다.

INV-1(AC-B4)은 테스트로 고정합니다. 정책 reason `dispatch_start_unrecorded`는 이 작업에서 추가합니다(AC-C3의 1/3).

**선행:** design+plan 문서 커밋(C0)

**Files / allowedPaths(정확한 파일):**
- `lib/runtime/role-bridge.mjs`
- `lib/runtime/role-dispatch-policy.mjs`
- `shared/skill/runtime/role-bridge.mjs`, `shared/skill/runtime/role-dispatch-policy.mjs` (생성)
- `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(설치되는 `role-bridge.mjs`, `role-dispatch-policy.mjs` 항목만)
- `tests/node/runtime-versions.test.mjs`(:11 `baselineHash`, 테스트가 실패할 때만)
- `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`

**구현 요점:**
- 내부 helper `unrecordedStart({context, dispatchId, supervisor, restore, restoredLabel})`
- supervisor 처리
  - `Number.isInteger(supervisor?.pid) && supervisor.pid > 0`가 아니면 `'unverified'`(PJ3)
  - `processAlive(supervisor)`가 참이면 `process.kill(pid,'SIGKILL')` 후 `'killed'`. 신호 전송이나 `processAlive`가 throw하면 `'unverified'`(PJ4)
  - 거짓이면 `'not_running'`
  - 종료는 기다리지 않습니다.
- record 처리: `await restore()`가 성공하면 `restoredLabel`, throw하면 `'failed'`. 재시도는 없습니다.
- 반환: `blank(context,dispatchId,'hold','dispatch_start_unrecorded')`에 `startCleanup:{supervisor, worktreeRecord}`를 붙인 값
- run 경로 :88: `let next; try{next=await writeLease(...)}catch{result=await unrecordedStart({…, restore:()=>removeWorktreeRecord(anchorHome,dispatchId), restoredLabel:'removed'});return;}`
- resume 경로 :243
- restore: `previousRecord`가 있으면 `writeWorktreeRecord(anchorHome,dispatchId,previousRecord)`이고 label은 `'restored'`입니다.
- 없으면 `removeWorktreeRecord`이고 label은 `'removed'`입니다.
- `clearCancel`은 되돌리지 않습니다.
- 최종 `Object.assign(result,autoCancelled)`(:251)는 그대로 둡니다.
- 시작 순서(record → starter → writeLease)와 starter 실패 처리(:87, :237-240)는 바꾸지 않습니다(J-B5).
- policy: spec 4.8 문구로 `dispatch_start_unrecorded`를 추가합니다.

**writeLease 실패 유도 방법(PJ2, seam을 추가하지 않음):**
- (a) **검증 실패:** 주입 starter가 `{pid, startTime, extra: 1}`(키 3개)를 반환합니다. 그러면 `writeLease` 안의 `validateLease`가 `process_` 검사(store :19, :83)에서 fs 쓰기 전에 throw합니다. lease 파일은 그대로이고 record 제거는 성공합니다. AC-B1, AC-B2, AC-B5에 씁니다.
- (b) **dispatch 디렉터리 읽기 전용:** 주입 starter가 `fs.chmod(dispatchDirectory(anchorHome), 0o500)` 뒤에 정상 identity를 반환합니다.
- `writeLease`의 temp open이 EACCES로 실패합니다. `ensureDispatchDirectory`는 권한을 좁히기만 하므로 0o500을 바꾸지 않습니다.
- record 제거나 재기록도 같은 디렉터리라서 실패합니다. 그래서 AC-B3을 결정적으로 유도합니다.
- routing lock 파일은 anchor home 루트(`arc-role-platform-routing.lock`, role-routing :143)에 있어서 영향이 없습니다.
- `t.after`와 단언 전에 0o700으로 되돌립니다. `{skip: process.getuid?.() === 0}`을 둡니다(선례 `host-gemini-grok.test.mjs:82` `readOnly`, `role-bridge-run.test.mjs:1432` skip).
- 종료 검증용 프로세스: `spawn(process.execPath, ['-e','setTimeout(()=>{},30000)'], {detached:true, stdio:'ignore'})`. identity는 `processStartTime(pid)`로 얻고, pid는 `f.ctx.pids`에 넣어 정리합니다. 실제 `ps`가 필요한 케이스는 `{skip: !psAvailable() && REAL_PS_SKIP}`로 둡니다(파일 상단 선례).

**Steps**
- [x] Step 1: 실패하는 테스트 작성
- `role-bridge-run.test.mjs`
  - `AC-B1 run-dispatch unrecorded start kills a live supervisor and removes the record`(ps 필요)
    - 결과: `decision:'hold'`, codes `['dispatch_start_unrecorded']`, `startCleanup` deepEqual `{supervisor:'killed', worktreeRecord:'removed'}`
    - lease: `readLease`가 실행 전 lease와 deepEqual(`reserved`, `supervisor:null`, `updatedAt` 불변)
    - record: `readWorktreeRecord`가 `null`
    - 프로세스: 5초 안에 `processAlive(identity)`가 false
  - `AC-B1 run-dispatch unrecorded start with an identity mismatch reports not_running and sends no signal`(ps 필요)
    - 살아 있는 프로세스의 pid에 다른 startTime 문자열을 붙여 반환합니다.
    - 결과는 `'not_running'`이고, 실제 identity는 여전히 alive입니다.
  - `AC-B3 run-dispatch record removal failure reports failed without throwing`(유도 b): `{supervisor:'not_running'|'killed', worktreeRecord:'failed'}`. promise가 reject되지 않습니다.
  - `AC-B5 retry after an unrecorded start reaches starting and cleanup eligibility is unchanged`
    - AC-B1(a) 뒤 `startInProcess(f)`로 다시 `run-dispatch`하면 `allow`이고 lease는 `starting`입니다.
    - 재시도 전 lease에서 `staleReservedLease(lease, Date.parse(lease.updatedAt)+DEFAULT_POLICY.staleReservedMs, DEFAULT_POLICY.staleReservedMs)`와 `cleanupEligibleLease(lease)`가 둘 다 true입니다(store import).
  - `AC-B6 failures before writeLease keep existing reasons`
    - starter throw → `host_sandbox_blocked`이고 `startCleanup` 키가 없습니다.
    - run 전에 dispatch 디렉터리를 0o500으로 두면 `writeWorktreeRecord`가 실패합니다 → `activation_unverified`, starter 호출 0회, `startCleanup`이 없습니다(uid 0이면 skip).
  - `INV-1 supervisor exits without spawning on a reserved lease`, `INV-1 supervisor exits without spawning on a starting lease of another pid`(AC-B4)
    - 두 번째 케이스는 lease를 `state:'starting', supervisor:{pid: process.ppid, startTime:'x'}`로 기록합니다.
    - `runSupervisor({…, scratchIo:{create: spy}})`가 resolve합니다.
    - `readHeartbeat`가 null입니다. heartbeat는 guard 통과 직후에만 기록됩니다(role-supervisor :539-540).
    - `spy` 호출 0회, lease deepEqual 불변
- `role-bridge-resume.test.mjs`(파일 안의 completed lease fixture와 `resume` helper 재사용)
  - `AC-B2 resume unrecorded start restores the previous record and keeps the terminal lease`: lease state와 segment가 그대로이고, record는 이전 값과 deepEqual, `worktreeRecord:'restored'`
  - `AC-B2 resume unrecorded start without a previous record removes the record`: `removeWorktreeRecord` 후 resume → `'removed'`, record null
  - `AC-B3 resume record restore failure reports failed`(유도 b)
  - `AC-B5 resume retry after an unrecorded start succeeds`
  - 각 케이스의 supervisor 판정은 AC-B1과 같습니다. 주입 identity로는 `'not_running'`, ps가 있는 kill 케이스 하나는 `'killed'`입니다.
- `role-dispatch-policy.test.mjs`: `dispatch_start_unrecorded release condition`. `reason('dispatch_start_unrecorded').releaseCondition`이 spec 4.8 문구와 같습니다.
- [x] Step 2: RED 확인
- 명령
  - `node --test --test-timeout=300000 --test-concurrency=1 --test-reporter=tap tests/node/role-bridge-run.test.mjs`
  - `node --test --test-timeout=300000 --test-reporter=tap tests/node/role-bridge-resume.test.mjs tests/node/role-dispatch-policy.test.mjs`
- 기대 실패: 새 AC-B1, B2, B3, B5와 policy 케이스가 실패해야 합니다. 현재는 `activation_unverified`가 나오고 `startCleanup`이 없으며, `Unknown reason code`입니다. B3는 현재 예외가 lock 밖으로 나가 hold로 끝나므로, codes 단언에서 실패합니다.
- INV-1 두 건과 AC-B6은 현재 동작을 고정하는 테스트이므로 RED 단계에서 이미 통과하는 것이 정상입니다. 증거에 "pre-pass(고정 테스트)"로 기록합니다.
- [x] Step 3: 구현(위 구현 요점)
- [x] Step 4: 생성물 갱신
- `node scripts/update-runtime-assets.mjs`, 이어서 `node scripts/update-manifest.mjs`
- `node --test --test-timeout=300000 tests/node/installed-layout-golden.test.mjs`의 실패 diff에서 두 runtime 항목만 실제값으로 바꿉니다.
- `node --test --test-timeout=300000 tests/node/runtime-versions.test.mjs`가 실패하면 :11 `baselineHash`만 실제값으로 바꿉니다.
- [x] Step 5: GREEN 확인(Step 2 명령과 Required checks)
- [x] Step 6: Orchestrator 수용 후 커밋 `fix(runtime): bridge 시작 기록 실패 시 supervisor 정리와 전용 hold`

**수용 기준:** AC-B1–B6, AC-C3(`dispatch_start_unrecorded`), AC-C1(이 작업 범위의 기존 테스트 통과), AC-C2 중 MANIFEST, golden, `baselineHash` 부분

**Required checks (fresh Tester, mode: task):**
- serial: `role-bridge-run.test.mjs`
- 병렬 관련 테스트와 이유
- `role-bridge-resume.test.mjs`, `role-dispatch-policy.test.mjs`: 변경 경로를 직접 검증
- `dispatch-lease-v2.test.mjs`, `status-labels.test.mjs`: `RELEASE_CONDITIONS` import
- `gemini-bridge.test.mjs`, `grok-bridge.test.mjs`, `host-gemini-grok.test.mjs`: 주입 starter로 run과 resume을 호출하는 소비자
- `role-bridge-observe-wait.test.mjs`: bridge 시작 경로 소비자
- `role-supervisor-descendants.test.mjs`: supervisor
- `runtime-versions.test.mjs`, `runtime-assets.test.mjs`: cooperative 지문
- 계약
- `manifest.test.mjs`, `installed-layout-golden.test.mjs`
- `node scripts/update-manifest.mjs --check`
- `cmp lib/runtime/role-bridge.mjs shared/skill/runtime/role-bridge.mjs`, `cmp lib/runtime/role-dispatch-policy.mjs shared/skill/runtime/role-dispatch-policy.mjs`
- 증거: 위 명령의 tap 요약, RED 단계의 실패 목록, pre-pass 목록, skip된 케이스와 그 사유(ps, uid 0)

**고정 소비자:** `MANIFEST.sha256`, `installed-layout-golden.json`(runtime 2개 항목), `runtime-versions.test.mjs:11`, `dispatch-lease-v2.test.mjs:173-175`(기존 문구 3개 단언, 변경 없음), `status-labels.test.mjs:11-12`(변경 없음)

---

### Task T2: plan workflow의 Reviewer 배정 전 final Tester 확인 (Item A)

**목표:** spec 4.2–4.5(4.3a 포함)를 구현합니다. 정책 reason `final_tester_required`, `final_review_dispatch_active`를 추가합니다(AC-C3의 2/3).

**선행:** T1 커밋. 사유: `role-dispatch-policy.mjs`, MANIFEST, golden, `baselineHash`가 겹칩니다. L1 조회는 완료했습니다(아래 L1 절). 추가로 갱신할 테스트 파일은 없습니다.

**Files / allowedPaths(정확한 파일):**
- `lib/runtime/role-routing.mjs`, `lib/runtime/role-dispatch-policy.mjs`
- `shared/skill/runtime/role-routing.mjs`, `shared/skill/runtime/role-dispatch-policy.mjs` (생성)
- `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(두 runtime 항목만)
- `tests/node/runtime-versions.test.mjs`(:11, 테스트가 실패할 때만)
- `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`
- (L1 결과: 추가 파일 없음. 다른 테스트 파일 수정이 필요해지면 멈추고 보고합니다.)

**Interfaces:**
- Produces: `export function finalTesterCheckOf({leases, workflowId}): {check: object, codes: string[]}` (`role-routing.mjs`, 순수 함수)
- `started(lease)`: bridge는 `supervisor!==null||child!==null`, native는 `nativeAgentId!==null`
- 대상: `leases.filter(l=>l.workflowId===workflowId)`
- basis
  - Implementer 가운데 하나라도 `gate?.kind==='plan'`이면 `plan`
  - 아니면 `plan-omitted`가 있을 때 `plan-omitted`
  - 아니면 Implementer가 있을 때 `legacy`
  - 아니면 `no-implementer`
  - `required`는 basis가 `plan`일 때만 true입니다.
- `required:false`이면 `{check:{required:false,basis}, codes:[]}`
- L: 시작됐고 `TERMINAL_STATES`인 Implementer의 `Date.parse(updatedAt)` 최댓값. 없으면 `null`. `lastImplementerAt`은 `new Date(L).toISOString()` 또는 `null`
- finals: `role==='arc_tester' && gate?.kind==='tester' && gate.mode==='final'`
- satisfying: finals 가운데 `state==='completed'`이고 (L이 `null`이거나 `Date.parse(createdAt)>=L`)인 것. `satisfiedBy`는 그중 `createdAt` 최댓값의 dispatchId이고, 없으면 `null`
- correctionLoop(PJ5)
  - 후보 R: 시작된 `arc_reviewer`
  - 후보 F: completed finals
  - R*: `Date.parse(R.createdAt) >= Date.parse(F.updatedAt)`를 만족하는 F가 하나라도 있는 R 가운데 `createdAt` 최댓값
  - F*: 그 조건을 만족하는 F 가운데 `updatedAt` 최댓값
  - 결과는 `{reviewerDispatchId, finalTesterDispatchId}` 또는 `null`
- codes
  - satisfying이 없고 correctionLoop가 `null`이면 `final_tester_required`
  - 비종료(`NON_TERMINAL_STATES`) Implementer나 Tester가 있으면 `final_review_dispatch_active`
- `active`: 비종료 Implementer/Tester를 `{dispatchId, role: displayRoutingRole(role)??role, state}`로 최대 20개. 순서는 `updatedAt` 오름차순(PJ6)
- `finalTesters`: finals를 `{dispatchId,state,createdAt}`로 `createdAt` 내림차순 최대 20개
- check 키 순서: `{required, basis, lastImplementerAt, satisfiedBy, correctionLoop, active, finalTesters}`
- `prepareRoleDispatch` 연결
- 위치: :367-368의 `leases`/`live` 계산 직후입니다. 자동 정리(:358) 뒤의 목록입니다.
- `if(role==='arc_reviewer'){const {check,codes:finalCodes}=finalTesterCheckOf({leases,workflowId:context.workflowId});result.finalTesterCheck=check;for(const c of finalCodes)codes.add(c);}`
- decision 규칙(:386-387)은 그대로입니다. duplicate가 있으면 `deny`, 아니면 `hold`입니다. allow로 예약되는 Reviewer lease는 기존처럼 `gate:null`, `version:4`입니다.
- lock 앞이나 lock 안의 조기 반환(:337-356)에는 붙지 않습니다(spec 4.5).
- catch의 else 분기(:408-409)에서는 `delete result.finalTesterCheck`를 합니다(PJ7). 조기 오류 hold에 검사 근거를 남기지 않기 위함이며, `blockingDispatches` 처리와 같습니다.
- policy: spec 4.8 문구로 reason 2개를 추가합니다.

**Steps**
- [x] Step 1: 실패하는 테스트 작성
- `role-routing-dispatch.test.mjs`. fixture lease는 `createLease`로 직접 씁니다.
  - helper `seedLease({role, route, state, gate, createdAt, updatedAt, started, workflowId})`를 둡니다. 시작 표시는 native에서 `nativeAgentId:'agent-x'`, bridge에서 `supervisor:{pid:1,startTime:'t'}`입니다. version 4는 gate 포함, version 3은 gate 없이 씁니다.
  - 시각은 prepare에 넘기는 `now` 근처(분 단위 간격)로 둡니다. 30일 prune과 24h 자동 정리를 피하기 위함입니다. 단 AC-A5 자동 정리 케이스는 예외입니다.
  - capacity 조합 케이스가 아니면 fixture `limits`를 넉넉히 둡니다.
  - `final gate AC-A1 reviewer mode stays invalid_request and reviewer without mode is accepted`
  - `final gate AC-A2 other roles have no finalTesterCheck`: implementer, tester, planner allow 결과에 키가 없습니다.
  - `final gate AC-A3 plan basis holds without a satisfying tester and allows with one`
    - hold일 때 lease 디렉터리 파일 수가 그대로입니다.
    - allow일 때 `satisfiedBy`가 그 dispatchId입니다.
  - `final gate AC-A4 non-satisfying testers`(표 형태)
    - L보다 먼저 만들어지고 L보다 늦게 completed된 final(resume 결과와 같은 형태)
    - `failed`, `cancelled`, `unknown` final
    - `task`, `baseline` Tester
    - v3 Tester(gate 없음)
    - 각 경우 `final_tester_required`이고 `satisfiedBy:null`입니다. `finalTesters`에는 final 항목이 상태 무관하게 나옵니다.
  - `final gate AC-A4 failed final does not hold when another satisfying tester exists`(J-A3)
  - `final gate AC-A5 resumed implementer moves L; unstarted cancelled and auto-cancelled implementers are excluded`
    - 시작된 completed Implementer의 `updatedAt`이 늦으면 L이 갱신됩니다.
    - 미시작 cancelled Implementer는 L에 들어가지 않습니다.
    - `updatedAt=now-86400000`인 미시작 reserved plan Implementer는 같은 호출에서 `autoCancelled`에 나옵니다. 그 Implementer는 L과 active에 없고, basis는 `plan` 그대로입니다.
  - `final gate AC-A6 non-terminal implementer or tester holds final_review_dispatch_active`
    - running final shard와 reserved task Tester가 대상입니다.
    - `active`에 나오고 role은 표시명입니다.
    - 비종료 lease가 25개면 `active.length===20`입니다.
  - `final gate AC-A7 plan-omitted, legacy and no-implementer are not required`: `finalTesterCheck`가 `{required:false,basis}`와 정확히 같고, final 관련 reason이 없습니다.
  - `final gate AC-A8 other workflows are ignored and native and bridge routes agree`
    - 다른 workflowId에 plan Implementer, 비종료 Tester, completed final을 둡니다.
    - Reviewer 경로를 native와 bridge로 각각 구성합니다(roles 설정).
  - `final gate AC-A9 joins capacity_exhausted and duplicate_dispatch; allowed reviewer lease is v4 with gate null`
  - `final gate AC-A10 correction loop`
    - F 뒤 시작된 R → fix Implementer가 끝난 뒤에도 `final_tester_required`가 없고 `correctionLoop`가 `{R,F}`입니다.
    - F보다 먼저 생성된 R → loop 없음
    - 시작되지 않은 R(reserved 후 cancelled) → loop 없음
    - loop 중 비종료 Implementer → `final_review_dispatch_active`만 나옵니다.
  - `final gate L null accepts any completed final tester`(J-S3), `finalTesters sorted by createdAt descending and capped at 20`(J-S6)
- `role-dispatch-policy.test.mjs`: `final gate release conditions`. 두 문구가 spec 4.8과 같습니다.
- [x] Step 2: RED 확인
- `node --test --test-timeout=300000 --test-concurrency=1 --test-reporter=tap tests/node/role-routing-dispatch.test.mjs`
- `node --test --test-timeout=300000 --test-reporter=tap tests/node/role-dispatch-policy.test.mjs`
- AC-A1과 AC-A2 일부(입력 불변, 키 없음)는 pre-pass 고정 테스트일 수 있습니다. 그 밖의 케이스는 실패해야 합니다.
- [x] Step 3: 구현
- [x] Step 4: (L1 결과 갱신 대상 없음) 기존 테스트가 `finalTesterCheck` 추가나 decision 변화로 실패하면 수정하지 말고 멈추고 보고합니다.
- [x] Step 5: 생성물 갱신(T1 Step 4와 같은 방식. 대상은 `role-routing.mjs`, `role-dispatch-policy.mjs`)
- [x] Step 6: GREEN 확인
- [x] Step 7: Orchestrator 수용 후 커밋 `feat(runtime): plan workflow의 final Reviewer 전 final Tester 확인`

**수용 기준:** AC-A1–A10, AC-C3(reason 2개), AC-C1, AC-C2 중 MANIFEST, golden, `baselineHash` 부분

**Required checks (fresh Tester, mode: task):**
- serial: `role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`(Reviewer prepare 소비자, T1과 겹치는 파일)
- 병렬 관련 테스트와 이유
- `role-dispatch-policy.test.mjs`, `dispatch-lease-v2.test.mjs`, `status-labels.test.mjs`: 정책
- `role-bridge-resume.test.mjs`: role-routing import
- `role-observe.test.mjs`, `host-gemini-grok.test.mjs`, `anchor-flip.test.mjs`: Reviewer prepare 소비자
- `anchor-migration.test.mjs`, `role-routing-anchor.test.mjs`, `capability-surfaces.test.mjs`: `prepareRoleDispatch` 직접 소비자
- `gemini-bridge.test.mjs`, `grok-bridge.test.mjs`, `gemini-composite.test.mjs`, `grok-composite.test.mjs`, `role-bridge-observe-wait.test.mjs`: prepare 소비자
- `runtime-versions.test.mjs`, `runtime-assets.test.mjs`
- `anchor-flip.test.mjs`(Reviewer prepare 결과를 두 anchor 사이 deepEqual로 비교)
- 계약: `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `--check`, `cmp` 2개(`role-routing.mjs`, `role-dispatch-policy.mjs`)

**고정 소비자:** `MANIFEST.sha256`, golden(runtime 2개 항목), `runtime-versions.test.mjs:11`, `composite-live.test.mjs`는 live 전용이므로 실행하지 않습니다.

---

### Task T3: 공유 reference와 운영 가이드(EN/KO) (spec 6, AC-C2)

**목표:** spec 6.1–6.3의 문장을 반영하고 rule pin, golden, MANIFEST를 갱신합니다.

**선행:** T2 커밋(문서가 설명하는 두 동작 확정, MANIFEST와 golden 겹침)

**Files / allowedPaths(정확한 파일):**
- `shared/skill/references/coordination-common.md`, `shared/skill/references/verification-common.md`
- `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- `tests/node/fixtures/rule-pins.json`
- `tests/node/test-scope-contract.test.mjs`(문자열을 직접 단언하는 실패가 날 때만)
- `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(설치되는 `references/coordination.md`, `references/verification.md` 항목. 렌더 결과이므로 golden 테스트 실제값에서 가져옵니다)

**배치(PJ8, 코드 확인 결과):**
- `coordination-common.md:101`(2단계): 마지막 문장 "…with `cleanupEligible` flags." 뒤에 spec 6.1 문장 1을 덧붙입니다. 기존 문장은 바꾸지 않습니다.
- `coordination-common.md:106`(5단계 `resume`): 마지막 문장 "New Tester or Reviewer assignments never reuse a session."(RP-730, `rule-pins.json:10517`) 뒤에 spec 6.1 문장 2를 덧붙입니다. 이 위치를 고른 이유는 4단계 `run-dispatch`와 5단계 `resume`이 모두 소개된 다음이라는 점입니다. RP-730 문장은 그대로 둡니다.
- `verification-common.md:12`(Final mode 문단)
- 첫 문장(`rule-pins.json:5814` pin)을 "**Final mode** runs after all tasks are accepted and committed, as one fresh Tester assignment at the verified HEAD of the execution target worktree."로 바꾸고, 바로 뒤에 "A fix during final verification adds one fresh final-mode recheck below."를 넣습니다.
- RP-416(:5919)은 spec 6.2 둘째 항목 문장으로 교체합니다.
- RP-417(:5934) 끝에는 " For plan work, `prepare-dispatch` enforces this order for every Reviewer request, except a Reviewer requested during the final Reviewer correction loop."를 덧붙입니다.
- 제약: `test-scope-contract.test.mjs:490-495`는 문단이 `RP-415 RP-416 RP-417 RP-418` 순서의 연결로 끝나고 각 문장이 한 번만 나와야 합니다. 그래서 새 문장은 첫 문장 바로 뒤에만 두고, RP-418 뒤에는 아무것도 덧붙이지 않습니다.
- `docs/harness-operation.md:422` / `-ko.md:422`: Tester `mode` 문장 바로 뒤에 spec 6.3의 EN/KO 문장을 넣습니다. KO 줄에서 "Tester는 `mode`로 …" 문장을 찾지 못하면 멈추고 보고합니다.
- `docs/harness-operation.md:138` / `-ko.md:138`(bridge 개요 문단, `run-dispatch`/`resume` 설명) 끝에 다음 문장을 한 줄씩 넣습니다.
- EN: "If the supervisor started but its start could not be recorded, `run-dispatch` or `resume` stops that supervisor, restores the worktree record and holds with `dispatch_start_unrecorded`."
- KO: "supervisor는 시작했지만 시작 기록에 실패하면 `run-dispatch`나 `resume`은 그 supervisor를 종료하고 worktree record를 복원한 뒤 `dispatch_start_unrecorded`로 hold합니다."
- v4(F-2, 최종 Reviewer 후속)에서 위 두 문장을 다음으로 바꿉니다. 수정 파일은 두 가이드의 :139뿐이고, Implementer → Reviewer로 처리합니다.
  - EN: "If the supervisor started but its start could not be recorded, `run-dispatch` or `resume` stops that supervisor when its identity is confirmed, attempts to restore the worktree record, reports the actual results in `startCleanup` and holds with `dispatch_start_unrecorded`."
  - KO: "supervisor는 시작했지만 시작 기록에 실패하면 `run-dispatch`나 `resume`은 그 supervisor의 identity가 확인되면 종료하고 worktree record 복원을 시도하며, 실제 결과를 `startCleanup`에 보고하고 `dispatch_start_unrecorded`로 hold합니다."
- rule-pins
- 위 세 pin(:5814, RP-416, RP-417)은 text를 교체하고 origin은 유지합니다.
- 새 pin 3개를 추가합니다. 대상은 coordination 문장 1, coordination 문장 2, verification의 "A fix during final verification…"입니다.
- id는 fixture 마지막 번호 다음 번호를 씁니다. `category`는 기존 인접 pin을 따르고, `doc`은 각각 `coordination`/`verification`, platforms는 4개 모두입니다.
- origin은 `"docs/superpowers/plans/2026-12-02-runtime-final-gate.md (T3, AC-C2)"`입니다(선례 `rule-pins.json:11701` 형식).
- 그 밖에 변경 문장을 고정하는 pin은 rule-pins 테스트 실패로 확인합니다.

**Steps**
- [x] Step 1: RED. rule-pins 변경(교체 3, 신규 3)을 먼저 반영하고 `node --test --test-timeout=300000 --test-reporter=tap tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs`가 실패하는지 확인합니다.
- [x] Step 2: 문서 수정(위 배치)
- [x] Step 3: `node scripts/update-manifest.mjs`, golden 실제값 반영(references 항목만)
- [x] Step 4: GREEN 확인
- [x] Step 5: Orchestrator 수용 후 커밋 `docs(arc): final Reviewer 게이트와 시작 기록 실패 안내`

**수용 기준:** AC-C2(문서, EN/KO 동일 내용, rule-pins, golden, MANIFEST), spec 4.7 문서 고정 부분

**Required checks (fresh Tester, mode: task):**
- 관련 테스트와 이유
- `rule-pins.test.mjs`, `test-scope-contract.test.mjs`: pin과 Final mode 문단
- `composite-instructions.test.mjs`: RP-730 origin :98, :116, coordination 섹션 byte 비교
- `agent-fragments.test.mjs`, `instruction-language.test.mjs`: 공유 reference를 읽음
- `instruction-layout.test.mjs`: instruction-contracts 불변 확인
- `gemini-composite.test.mjs`, `grok-composite.test.mjs`: 렌더 소비자
- 계약: `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `--check`
- EN/KO 동기화: Tester가 두 가이드의 :138, :422 diff를 나란히 보고 같은 내용인지 판정합니다. 자동 테스트는 없습니다(`tests/node`에서 `harness-operation`을 참조하는 테스트 없음).

**고정 소비자:** `rule-pins.json`(:5814, :5919, :5934, 신규 3개), `test-scope-contract.test.mjs:490-495`, `composite-instructions.test.mjs:98,116`, golden(references 2개), `MANIFEST.sha256`

---

### Task T4: final 게이트와 시작 기록 정리 보정 (F-1, Q1)

**목표:** spec v4의 4.3, 4.6, AC-A6, AC-B1 변경을 구현합니다.

**선행:** T3 커밋(bd71786e)

**Files / allowedPaths(정확한 파일):**
- `lib/runtime/role-routing.mjs`, `lib/runtime/role-bridge.mjs`
- `shared/skill/runtime/role-routing.mjs`, `shared/skill/runtime/role-bridge.mjs` (생성)
- `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(두 runtime 항목만)
- `tests/node/runtime-versions.test.mjs`(:11 `baselineHash`, 테스트가 실패할 때만)
- `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`

**구현 요점:**
- `finalTesterCheckOf`: 비종료 검사의 Tester는 `displayRoutingRole(lease.role)==='arc_tester'`로 고릅니다. `finals`와 충족 조건은 바꾸지 않습니다.
- `unrecordedStart`: `processStartTime(pid)`를 한 번 읽습니다. 기록된 startTime과 같으면 `SIGKILL` 후 `killed`, 값이 있지만 다르면 `not_running`입니다. `null`이면 `process.kill(pid,0)`으로 존재만 확인해 `ESRCH`이면 `not_running`, 그 밖에는 `unverified`입니다. pid 검증(PJ3)과 신호 전송 실패 시 `unverified`는 유지합니다.
- `role-supervisor.mjs`는 바꾸지 않습니다.

**Steps**
- [x] Step 1: 실패하는 테스트 작성: `final gate AC-A6 legacy arc_qa tester holds final_review_dispatch_active`(비종료 `arc_qa`가 `active`에 `arc_tester`로 나옴), `AC-B1 run-dispatch unrecorded start reports unverified when the start time cannot be read`(살아 있는 pid와 실패하는 ps, 신호 없음), 같은 조건의 resume 케이스
- [x] Step 2: RED 확인
- [x] Step 3: 구현
- [x] Step 4: 생성물 갱신(T1 Step 4와 같은 방식, 대상은 위 두 runtime 파일)
- [x] Step 5: GREEN 확인
- [x] Step 6: Orchestrator 수용 후 커밋 `fix(runtime): final 게이트와 시작 기록 정리 보정`

**수용 기준:** AC-A6, AC-B1, AC-B2(v4), AC-C1, AC-C2 중 MANIFEST, golden, `baselineHash` 부분

**Required checks (fresh Tester, mode: task):** T1과 T2 Required checks의 합집합과 `role-fixtures-cleanup.test.mjs`(serial은 `role-bridge-run.test.mjs`, `role-routing-dispatch.test.mjs`), `--check`, `cmp` 2개(`role-routing.mjs`, `role-bridge.mjs`). 이유는 T1, T2와 같습니다.

**고정 소비자:** `MANIFEST.sha256`, golden(runtime 2개 항목), `runtime-versions.test.mjs:11`

---

### Task T5: 기존 실패 2건의 테스트 정비

**목표:** 이번 변경과 무관한 기존 실패 2건을 테스트에서 해소합니다(사용자 결정).

**선행:** T3 커밋. T4와 파일이 겹치지 않아 구현과 Tester는 병렬로 진행할 수 있고, 커밋은 T4 다음입니다.

**Files / allowedPaths(정확한 파일):** `tests/node/safe-fs.test.mjs`, `tests/node/local-updater.test.mjs`

**구현 요점:**
- `safe-fs.test.mjs` `rejects Unix sockets without opening or reading their peer`: socket `listen`이 `EPERM`일 때만 사유를 적고 skip합니다. 다른 오류는 그대로 실패합니다.
- `local-updater.test.mjs`: wrapper가 형제 `update-manifest.mjs`를 인자 없이 먼저 실행하는 것을 선택적으로 허용합니다. 마지막 호출은 형제 `update-superpowers.mjs`에 전달 인자와 cwd를 그대로 넘겨야 하고, 그 밖의 node 호출은 실패입니다. 나머지 단언은 유지합니다. 로컬 wrapper 파일은 바꾸지 않습니다.

**Steps**
- [x] Step 1: 현재 실패 확인(`local-updater`는 현재 실패, `safe-fs`는 sandbox에서 `EPERM`)
- [x] Step 2: 테스트 수정
- [x] Step 3: GREEN 확인. manifest 호출이 있는 wrapper와 없는 wrapper, 허용 밖 호출을 하는 wrapper를 임시 사본으로 확인합니다.
- [x] Step 4: Orchestrator 수용 후 커밋 `test: sandbox socket 제약과 로컬 updater wrapper 허용`

**수용 기준:** K-1(`safe-fs`: `EPERM`만 skip, host에서는 실행되어 통과), K-2(`local-updater`: 위 허용 규칙과 거부 사례)

**Required checks (fresh Tester, mode: task):** `safe-fs.test.mjs`, `local-updater.test.mjs`, `manifest.test.mjs`(local updater 경로 참조), `node scripts/update-manifest.mjs --check`

**고정 소비자:** 없음(`MANIFEST.sha256`에 `tests/` 항목 없음)

---

## 의존성과 준비 상태

| 작업 | 선행 | 공유 자원 | 병렬 |
|---|---|---|---|
| C0 docs(plan) | plan 승인 | — | — |
| T1 | C0 | policy, MANIFEST, golden, `baselineHash`, `role-bridge-run.test.mjs` | — |
| T2 | T1 커밋 | policy, MANIFEST, golden, `baselineHash`, Reviewer prepare 테스트 | 불가 |
| T3 | T2 커밋 | MANIFEST, golden | 불가 |
| T4 | T3 커밋 | MANIFEST, golden, `baselineHash`, runtime | T5와 가능 |
| T5 | T3 커밋 | — | T4와 가능(커밋은 T4 다음) |

첫 준비 배치는 T1 단독입니다. 모든 작업은 직렬입니다.

**L1 조회 결과 (Orchestrator 직접 확인, 2026-12-02, HEAD 8af546fe):**
- `arc_reviewer`를 prepare하는 테스트: `anchor-flip.test.mjs:70`, `host-gemini-grok.test.mjs:299,317,554`, `role-bridge-run.test.mjs:279,300,353,453`, `role-routing-dispatch.test.mjs:297,510,538,806`.
- (a) Reviewer prepare 결과 전체 단언: `anchor-flip.test.mjs:82`가 두 anchor 결과 배열을 deepEqual로 비교하지만 양쪽에 같은 `finalTesterCheck`(`{required:false,basis:'no-implementer'}`)가 붙으므로 영향 없음. 나머지는 `decision`/`codes`/`route` 개별 단언이라 영향 없음.
- (b) 같은 workflow에 plan gate Implementer를 둔 뒤 Reviewer를 prepare하는 위치: 없음. 위 테스트들은 Planner·Scouter만 앞에 두거나(`role-bridge-run`, `anchor-flip`, `host-gemini-grok`), Implementer를 Reviewer 뒤에 준비합니다(`role-routing-dispatch.test.mjs:297` 순서 planner→reviewer→implementer→tester). helper 기본 `planRef`도 `{depth:'Scoped',...}`(plan-omitted)입니다(`role-bridge-run.test.mjs:62`, `host-gemini-grok.test.mjs:181`).
- 판정: T2 allowedPaths에 추가할 테스트 파일 없음.

## spec ↔ plan 대응

| AC | 작업 | 근거 테스트 |
|---|---|---|
| AC-A1–A10 | T2 | `final gate AC-A*` |
| AC-B1, B3, B5, B6 | T1 | `role-bridge-run` `AC-B*`, resume `AC-B3/B5` |
| AC-B2 | T1 | resume `AC-B2` 두 건 |
| AC-B4 | T1 | `INV-1 …` 두 건 |
| AC-C1 | T1–T3 각 작업과 최종 검증 | 기존 테스트 |
| AC-C2 | T1, T2(MANIFEST, golden, `baselineHash`), T3(문서, rule-pins) | 계약 테스트 |
| AC-C3 | T1(1), T2(2) | policy 테스트 |
| spec 9.2 | 최종 검증 | 전체 회귀 |

## 최종 검증 (모든 작업 수용과 커밋 뒤, fresh Tester `mode: final`)

1. **계약 테스트 전체:** `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `instruction-layout.test.mjs`, `rule-pins.test.mjs`, `test-scope-contract.test.mjs`, `composite-instructions.test.mjs`, `agent-fragments.test.mjs`, `instruction-language.test.mjs`, `runtime-versions.test.mjs`, `runtime-assets.test.mjs`
2. **check 스크립트:** `node scripts/update-manifest.mjs --check`. `cmp`로 `role-bridge.mjs`, `role-routing.mjs`, `role-dispatch-policy.mjs` 각각의 `lib/runtime/`과 `shared/skill/runtime/` 사본을 비교합니다.
3. **재변경 파일 관련 테스트:** Orchestrator가 `git diff --name-only <task commit> HEAD`로 계산합니다. 예상 겹침은 다음과 같습니다.
 - `role-dispatch-policy.mjs`와 그 사본: T1→T2
 - `MANIFEST.sha256`, `installed-layout-golden.json`: T1→T2→T3
 - `runtime-versions.test.mjs`: T1→T2
 - `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`: T1→T2(L1에서 갱신 필요로 판정된 경우)
 - 따라서 T1 관련 테스트(serial `role-bridge-run`, `role-bridge-resume`, `role-dispatch-policy`, `dispatch-lease-v2`, `status-labels`)를 다시 실행합니다.
4. **trigger 판정(잠정):**
 - (1) 공유 모듈: **해당**. 런타임 모듈은 모든 플랫폼이 로드하고 설치 사본으로 배포됩니다. 대체 검사는 `prepareRoleDispatch`, `runBridgeDispatch`, `resumeRoleDispatch`, `RELEASE_CONDITIONS`의 역참조 테스트입니다. 대상은 T1과 T2 관련 테스트의 합집합과 `watch-dispatch.test.mjs`(lease 읽기, 불변 확인), `tui-app.test.mjs`, `install-mode-n-platform.test.mjs`(AC-C1)입니다.
 - (2) 통합 변경: **미해당**. merge나 rebase 계획이 없습니다.
 - (3) 의존성, 설정: **미해당**. `package.json`, lock, `run-suites.mjs`는 바꾸지 않고 새 테스트 파일도 없습니다.
 - (4) 공개 인터페이스: **해당**. 결과 필드(`finalTesterCheck`, `startCleanup`)와 reason 3개가 추가되고, 입력은 바뀌지 않습니다. 대체 검사는 `prepare-dispatch`/`run-dispatch`/`resume` 호출부 검색과 그 테스트 실행입니다. 저장소 밖 소비자(구버전 설치 runtime)는 검증하지 않습니다.
5. **전체 회귀:** spec 9.2 근거로 `node tests/node/run-suites.mjs`를 실행합니다. 기준선은 `8af546fe`이고, 판정은 새 실패가 없는지입니다. 의심 항목은 단독으로 다시 실행합니다. `tests/node/install-mode-n-platform.test.mjs`의 전체 실행 timeout은 알려진 intermittent이므로 단독 재실행으로 분류합니다.
6. **최종 Reviewer:** final-mode Tester 작업(새 실패 해결, 후보 처분, 전체 회귀)이 끝난 뒤 전체 변경을 한 번 검토합니다. 위험도는 높음입니다(배정 경로, 프로세스 종료). 지적은 Implementer → Reviewer로 처리하고, 수정은 recheck가 끝날 때까지 커밋하지 않습니다. 끝나면 수용하고 focused follow-up 커밋 하나를 만듭니다.

**2차 최종 검증(v3, T4·T5 커밋 뒤, fresh Tester `mode: final`):** 계약 테스트와 check 스크립트 전체, 수정 파일 관련 테스트(T4, T5 Required checks), 재변경 파일 관련 테스트를 새 HEAD에서 실행하고, 같은 Tester가 전체 회귀 `node tests/node/run-suites.mjs`를 이어서 실행합니다. 기준선은 `8af546fe`입니다. `ps`로 skip되는 사례는 host에서 실행합니다(사용자 결정). 그 뒤 최종 Reviewer가 T4·T5 추가 변경을 재확인합니다.

baseline 사전 캡처 단계는 두지 않습니다. 변경 전 출력과 비교하라는 AC가 없습니다.

**최종 검증 기록(진행 기록, 2026-12-03):**
- 2차 final Tester(HEAD faa95607): 실패 0. 전체 회귀: exit 1, 병렬 3871 pass/0 fail/26 skip/2 cancelled, 직렬 244 pass/0 fail/3 skip. 취소 2건은 기준선과 같은 300초 timeout이며 단독 71/71, 60/60 통과(간헐로 처분). 이 취소로 Tester는 spec 9.2와 AC-C1을 unverified로 남겼습니다.
- host 실행(같은 HEAD): 102/102, 87/87, 16/16, skip 0.
- 최종 Reviewer: approve. F-1과 Q1은 T4, F-2는 C6에서 해소. 두 관련 승인 문구(Q2)는 사용자 결정으로 유지.
- 실행하지 않음: Python 테스트, opt-in Git 통합, composite-live.

## 커밋 계획
- C0 `docs(plan): 런타임 final 게이트 설계와 구현 계획`(design v3 + 이 plan)
- C1 T1 `fix(runtime): bridge 시작 기록 실패 시 supervisor 정리와 전용 hold`
- C2 T2 `feat(runtime): plan workflow의 final Reviewer 전 final Tester 확인`
- C3 T3 `docs(arc): final Reviewer 게이트와 시작 기록 실패 안내`
- C4 T4 `fix(runtime): final 게이트와 시작 기록 정리 보정`(spec v4, plan v3 포함)
- C5 T5 `test: sandbox socket 제약과 로컬 updater wrapper 허용`
- C6 최종 Reviewer 후속 `docs: 시작 기록 실패 안내에 startCleanup 결과 반영`(plan v4 포함)
- 실행 중 plan이나 spec이 개정되면 별도 docs 커밋을 만들지 않습니다. 다음 작업 커밋에 `Plan-Revision` trailer를 달아 함께 넣습니다(Plan-Deviation 처리는 선례를 따릅니다).

## 작성자 판단 (PJ)
- PJ1: 판정 함수는 `role-routing.mjs`의 export `finalTesterCheckOf`(순수 함수)로 둡니다. 이유: store를 "변경 없음"으로 유지하고, 생성 사본과 golden 변경을 파일 하나 줄이며, fixture 없이 단위 테스트할 수 있습니다(spec 5절이 Planner에게 맡김).
- PJ2: writeLease 실패는 seam 없이 두 방법으로 유도합니다. (a) starter가 키 3개 identity를 반환해 검증에서 실패시키고, (b) dispatch 디렉터리를 0o500으로 만듭니다. 이유: 결과 계약과 런타임 시그니처가 바뀌지 않고, (b)는 실제 EACCES와 record 복원 실패를 함께 결정적으로 만듭니다.
- PJ3: identity의 pid가 정수 >0이 아니면 신호를 보내지 않고 `'unverified'`로 둡니다. 이유: `process.kill(0|-1)`이 프로세스 그룹으로 전달되는 위험을 막습니다.
- PJ4: 시작 시각을 읽지 못했고 pid가 없다는 것(`ESRCH`)을 확인하지 못하면 `'unverified'`입니다(v3에서 확장, spec v4 4.6). `processAlive`가 throw하면 `'unverified'`입니다. 이유: 생존 여부를 확인할 수 없으므로 신호 실패와 같게 다룹니다.
- PJ5: correction loop의 R*는 조건을 만족하는 R 가운데 `createdAt` 최댓값이고, F*는 `updatedAt <= R*.createdAt`인 completed final 가운데 `updatedAt` 최댓값입니다. 이유: spec 4.3a의 "가장 늦은 R과 그 기준 F"를 결정적으로 정의합니다.
- PJ6: `active`는 `updatedAt` 오름차순 최대 20개입니다. 이유: `blockingDispatchesOf`의 정렬과 맞춥니다(spec은 상한만 정함).
- PJ7: lock 예외로 끝나는 hold에서는 `finalTesterCheck`를 지웁니다. 이유: `blockingDispatches` 처리와 같고, 검사에 도달하지 못한 결과에는 붙이지 않는다는 spec 4.5 원칙에 맞습니다.
- PJ8: 문서 배치는 coordination 2단계 끝과 5단계 끝(RP-730 뒤), harness :138과 :422입니다. 이유: 기존 pin 문장을 보존하고 `test-scope-contract` 문단 끝 제약을 지킵니다.
- PJ9: INV-1 테스트는 `role-bridge-run.test.mjs`에 둡니다. heartbeat가 없는지, `scratchIo.create`가 호출되지 않았는지, lease가 바뀌지 않았는지로 spawn 0회를 판정합니다. 이유: 이 파일이 `runSupervisor`와 fixture를 이미 쓰고, heartbeat는 guard를 통과한 직후에만 기록됩니다.
- PJ10: docs는 T2에 합치지 않고 T3로 따로 둡니다. 이유: 문장이 T1과 T2 동작을 모두 설명하고, rule-pins와 렌더 소비자 검사가 runtime 검사와 독립적입니다.

## 개정 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-12-02 | Planner 첫 초안 |
| v2 | 2026-12-02 | Orchestrator가 L1 조회 결과 반영(추가 파일 없음) |
| v3 | 2026-12-02 | 사용자 승인. 최종 Reviewer F-1과 Q1(T4), 기존 실패 2건(T5), 2차 최종 검증과 전체 회귀 재실행 추가. 분류: contract, 영향 작업: T4, T5 |
| v4 | 2026-12-03 | 사용자 승인. 최종 Reviewer F-2: 운영 가이드 EN/KO :139 문구를 실제 동작(`startCleanup`)에 맞춤. 전체 회귀는 다시 실행하지 않음. 분류: contract, 영향 작업: T3 문구(최종 Reviewer 후속) |
