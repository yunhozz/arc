# 런타임 배정 검사 구현 계획: Implementer 계획 문서 확인, Tester 모드, 전체 동시 실행 한도

- 상태: 초안 v1 (plan 승인 전)
- 작성일: 2026-12-02
- 깊이: Architectural
- 대상: `/Users/ma-24-007/Desktop/workspace/arc`, `feat/runtime-dispatch-checks` @ `d4956f1ab043a230bd08d1163a8ded2f5d24f7ce`

**Goal:** `prepare-dispatch`가 다음 네 가지를 직접 검사하거나 처리하게 합니다. Implementer 승인 계획 문서의 커밋 상태, Tester `mode`, route와 무관한 동시 실행 한도, 오래된 예약 자동 정리. 이와 함께 `cleanup-dispatches` 명령과 lease v4를 추가합니다.

**Architecture:** 저장 형식(v4, `gate`, nullable `toolAccess`)과 정책 값을 먼저 고정합니다(T1). 다음으로 Git 관찰 함수를 단독 모듈 함수로 추가합니다(T2). 그 위에 `prepare-dispatch` 입력과 계획 검사를 쌓고(T3), 이어서 capacity와 자동 정리(T4), 정리 명령(T5), 공유 문서(T6)를 차례로 올립니다. 모든 작업이 `MANIFEST.sha256`, `shared/skill/runtime/*`, `tests/node/fixtures/installed-layout-golden.json`을 함께 갱신하므로 순서대로만 진행합니다.

**Tech Stack:** Node.js ESM(`lib/runtime/*.mjs`), `node:test`, Git CLI(읽기 전용), 생성 스크립트 `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`

**Spec:** `docs/superpowers/specs/2026-12-02-runtime-dispatch-checks-design.md`. 승인본은 v2(`sha256:3917b99ad91837e4f5f91a0b6ffe07d633dbb0444f9af40ef246fe4331f3650c`, `spec-approval:runtime-dispatch-checks@v2`)입니다. 현재본은 plan 단계 변경(D9, 참조 수정, fixture 표기)을 포함하며, 그 해시와 diff는 plan 승인 요청에 첨부합니다.

## Global Constraints

- 위반은 모두 `deny`/`invalid_request`입니다(spec 4.1, J1).
- `approvalRef`/`omissionReason`은 `textValue` 규칙(`/^[^\p{Cc}]{1,256}$/u`)을 따르고, `path`는 `validRelativePath` 규칙을 따릅니다.
- `documents`는 1–16개이고 경로 중복을 금지합니다. Planned는 모두 `plan`, Architectural은 `spec`과 `plan`이 각각 하나 이상 있어야 합니다. `depth: "Bounded"`는 `Planned`로 기록합니다.
- 해시 형식은 `sha256:<64 소문자 hex>`(내용 SHA-256)입니다. `pendingSha256 === approvedSha256`이면 `invalid_request`입니다.
- `mode`는 `"task" | "final" | "baseline"`입니다.
- 이력 탐색 상한: `rev-list --max-count=257`이고, 결과가 257개면 `approved_not_found`입니다.
- `staleReservedMs = 86400000`이고, 판정은 `now - Date.parse(updatedAt) >= staleReservedMs`입니다.
- 결과 목록(`blockingDispatches.items`, `autoCancelled`)은 최대 20개, `cleanup-dispatches`의 `dispatches`는 1–20개입니다.
- 새 lease는 항상 `version: 4`입니다. v1–v3는 읽기, 갱신, 집계, 강제 종료, 자동 정리, cleanup을 계속 지원하며 이주하지 않습니다.
- reason 문구(spec 4.9)는 글자 그대로 씁니다.
- `lib/runtime/*`를 바꾼 작업은 같은 작업 안에서 `node scripts/update-runtime-assets.mjs`와 `node scripts/update-manifest.mjs`를 실행합니다. `shared/skill/**`을 바꾼 작업은 `node scripts/update-manifest.mjs`를 실행합니다. 매 커밋에서 `node scripts/update-manifest.mjs --check`가 통과해야 합니다.
- `docs/harness-operation.md`와 `docs/harness-operation-ko.md`는 같은 커밋에서 바꿉니다.
- 범위 밖: spec 2절 비목표(`assignment.mjs`, watch/TUI 표시, 브리프 mode 대조, 고아 lease 실제 정리, Standalone CLI).

## Review Focus

1. 실제 저장소에 v4와 v1–v3 lease가 섞여 있고 그중 하나가 손상된 경우입니다. 자동 정리 중 `listLeases`가 throw하면 기존처럼 `activation_unverified`여야 하고, 일부 lease만 cancel된 채 decision이 allow가 되면 안 됩니다. T4 테스트 `auto-cancel aborts to activation_unverified on an unreadable lease`가 이를 고정합니다.
2. CRLF나 파일 끝 줄바꿈만 다른 계획 문서입니다. HEAD와 작업 트리의 바이트가 다르면 `working_tree_changed`로 보류되어야 하고, 정규화로 통과시키면 안 됩니다. T2 테스트 `working tree with CRLF-only change is working_tree_changed`가 고정합니다.
3. 경로 일부가 심볼릭 링크인 문서이거나 작업 트리 파일이 디렉터리인 경우입니다. HEAD 쪽은 `not_committed`, 작업 트리 쪽은 `working_tree_changed`여야 합니다. T2 테스트 `symlink document is not_committed` 및 `directory at working-tree path is working_tree_changed`가 고정합니다.
4. 동시 `prepare-dispatch` 두 개가 같은 stale 예약을 정리하는 경우입니다. 한쪽만 기록하고 다른 쪽은 재확인 단계에서 건너뛰어야 하며, `autoCancelFailed`에 오탐이 나오면 안 됩니다. routing lock이 직렬화하므로 T4 테스트 `parallel prepares cancel a stale reservation exactly once`가 고정합니다.
5. Orchestrator가 본 뒤 상태가 바뀐 lease에 대한 `cleanup-dispatches`입니다. 예를 들어 native `reserved`가 `running`으로 바뀌었다면 `changed`로 건너뛰어야 하고 정리하면 안 됩니다. T5 테스트 `changed state or updatedAt is skipped as changed`가 고정합니다.

---

## 파일 구조

| 파일 | 책임 | 작업 |
|---|---|---|
| `lib/runtime/role-dispatch-store.mjs` | v4 검증, `validLeaseGate`, `cleanupEligibleLease`, stale 판정과 자동 정리, `blockingDispatchesOf` | T1, T4 |
| `lib/runtime/role-dispatch-policy.mjs` | reason 2개 추가, `capacity_exhausted` 문구 교체, `staleReservedMs` | T1 |
| `lib/runtime/role-supervisor.mjs` | `lease.toolAccess ?? undefined` 정규화 | T1 |
| `lib/installer/role-routing.mjs` | `forceFinishableLease`를 `cleanupEligibleLease`로 대체 | T1 |
| `lib/runtime/git-evidence.mjs` | `readPlanDocumentEvidence` | T2 |
| `lib/runtime/command.mjs` | `planRef`/`mode` 키 추가(T3), `cleanup-dispatches` 추가(T5) | T3, T5 |
| `lib/runtime/role-routing.mjs` | 입력 검증, 계획 검사, v4/`gate` 생성(T3), capacity와 자동 정리(T4), `cleanupDispatches`(T5) | T3, T4, T5 |
| `lib/runtime/role-bridge.mjs` | `resume`의 자동 정리, capacity 필터 제거, `blockingDispatches` | T4 |
| `shared/skill/references/{coordination,handoff,limits}-common.md`, `docs/harness-operation{,-ko}.md` | 문서 | T6 |

새 런타임 모듈은 만들지 않습니다(PJ1).

---

### Task T1: lease v4 저장 형식, 정책 값, supervisor 정규화, 정리 대상 판정 공유

**목표:** `validateLease`가 v4(`gate`, nullable `toolAccess`)를 엄격히 검증합니다. 정리 대상 판정을 runtime으로 옮기고, supervisor가 v4의 `toolAccess: null`을 "요청 없음"으로 다룹니다. 정책에 reason 2개와 `staleReservedMs`를 추가합니다. 이 작업에서는 아직 v4 lease를 생성하지 않습니다(생성은 T3).

**선행:** 없음

**Files:**
- Modify: `lib/runtime/role-dispatch-store.mjs:25-43` (`validateLease`). 새 export `validLeaseGate`, `cleanupEligibleLease`
- Modify: `lib/runtime/role-dispatch-policy.mjs:57-74,79-110`
- Modify: `lib/runtime/role-supervisor.mjs:455,458,461`. `:367`은 확인만 합니다(변경 없음, 사유: 호출부 `role-bridge.mjs:276`의 `?.services.length`가 `null`을 거름).
- Modify: `lib/installer/role-routing.mjs:145-146,173`
- Generated: `shared/skill/runtime/role-dispatch-store.mjs`, `shared/skill/runtime/role-dispatch-policy.mjs`, `shared/skill/runtime/role-supervisor.mjs`
- Modify: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(변경된 3개 runtime 파일 항목만)
- Test: `tests/node/role-dispatch-store.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/install-mode-n-platform.test.mjs`
- allowedPaths(정확한 파일): 위 모든 경로. `role-bridge-args.test.mjs`는 L1 조회 결과 AC13 케이스를 그곳에 둘 때만 추가합니다.

**Interfaces:**
- Produces:
  - `validLeaseGate(role: string, gate: unknown): boolean`. 규칙은 spec 4.7 표를 따릅니다.
    - `plan`: 정확한 키 `{kind,depth,approvalRef,head,documents}`. `depth ∈ {Planned, Architectural}`, `head`는 40/64 hex. `documents`는 1–16개이고 각 항목은 정확한 키 `{kind,path,approvedSha256,pendingSha256,status}`입니다. `status ∈ {ok,pending}`이고, `status==='pending'`이면 `pendingSha256 !== null`이어야 합니다. 경로 중복을 금지하고 depth별 kind 규칙을 적용합니다.
    - `plan-omitted`: 정확한 키 `{kind,depth,omissionReason}`, `depth ∈ {Direct,Small,Scoped,Spike}`.
    - `tester`: 정확한 키 `{kind,mode}`.
    - 역할 대응: `arc_implementer`는 plan 또는 plan-omitted, `arc_tester`는 tester만 허용합니다. 그 밖의 역할은 `gate === null`이어야 합니다.
  - `validateLease`: `version === 4`이면 키는 `KEYS + targetPlatform + toolAccess + gate`입니다. `toolAccess`는 `null`이거나 `validateToolAccess(role, toolAccess)`가 non-null이면서 deep-equal이어야 하고, `validLeaseGate(role, gate)`가 참이어야 합니다. `targetPlatform` 규칙은 v2/v3와 같습니다. 허용 버전은 `[1,2,3,4]`입니다. `claims` 검증(`null || isObject`)은 바꾸지 않습니다. 새 `claims.terminal.source`와 `approvalRef`를 이미 수용하므로 변경이 필요 없습니다(spec 4.7 마지막 항목 확인 결과).
  - `cleanupEligibleLease(lease): boolean` = `route==='native' && NON_TERMINAL_STATES.includes(state) || route==='bridge' && state==='reserved'`
  - `RELEASE_CONDITIONS.plan_documents_uncommitted`, `.plan_documents_unverified`, `.capacity_exhausted`: spec 4.9 문구 그대로
  - `STALE_RESERVED_MS = 86400000` export, `DEFAULT_POLICY.staleReservedMs`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `role-dispatch-store.test.mjs`
    - `v4 lease with plan gate validates and round-trips`: `createLease` 후 `readLease`가 deepEqual합니다(`version:4, toolAccess:null, gate:{kind:'plan',depth:'Architectural',approvalRef:'spec-approval:x@v2',head:'a'.repeat(40),documents:[{kind:'spec',path:'docs/s.md',approvedSha256:'sha256:'+'1'.repeat(64),pendingSha256:null,status:'ok'},{kind:'plan',…,status:'pending',pendingSha256:'sha256:'+'2'.repeat(64)}]}`).
    - `v4 rejects wrong keys or gate`: 각 경우 `validateLease`가 throw합니다. 해당 경우는 `gate` 누락, 여분 키, tester의 plan gate, planner의 non-null gate, `mode:'full'`, Planned에 spec 포함, 문서 17개, 경로 중복, `status:'pending'`+`pendingSha256:null`, `head:'xyz'`, `toolAccess:{}`(정규화 실패)입니다.
    - `v1, v2, v3 and v4 coexist in listLeases`: 네 버전을 기록하면 `listLeases` 길이가 4이고, 각 `writeLease`(state 변경) 뒤 version이 유지됩니다(AC12).
    - `cleanupEligibleLease matches the installer rule`: native 4개 비종료 상태는 true, bridge `reserved`는 true, bridge `starting|running|unknown`과 모든 terminal은 false입니다.
  - `role-dispatch-policy.test.mjs`: `new reasons and staleReservedMs`. `reason('plan_documents_uncommitted').releaseCondition`과 `reason('plan_documents_unverified')`, `RELEASE_CONDITIONS.capacity_exhausted`가 spec 4.9 문구와 같고, `DEFAULT_POLICY.staleReservedMs === 86400000`입니다.
  - `role-bridge-run.test.mjs`(AC13)
    - `v4 bridge lease with toolAccess null runs like a v2 lease`: 같은 fixture에서 v2 lease와 `{version:4,toolAccess:null,gate:null}` lease의 `run-dispatch` 결과 `decision`/`reasons`와 supervisor 호출 인자(`argsDigest`)가 같습니다.
    - `v4 with toolAccess runs like v3`: 같은 방식으로 v3와 비교합니다.
  - `install-mode-n-platform.test.mjs`(AC19): `force finish uses runtime cleanupEligibleLease`. 기존 858–1062행 케이스는 그대로 통과해야 하고, 추가로 v4 native reserved lease가 `finished`에 포함되는지 단언합니다.
- [ ] **Step 2: RED 확인.** `node --test --test-reporter=tap tests/node/role-dispatch-store.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/install-mode-n-platform.test.mjs`와 `node --test --test-concurrency=1 --test-reporter=tap tests/node/role-bridge-run.test.mjs`를 실행합니다. 새 케이스만 실패해야 합니다(`Invalid lease keys`, export 없음 등).
- [ ] **Step 3: 구현.** 위 Interfaces대로 구현합니다. supervisor는 `const toolAccess = lease.toolAccess ?? undefined`를 한 번 계산해 455/458/461에서 씁니다. installer는 `cleanupEligibleLease`를 import해 `forceFinishableLease` 정의를 지우고, `blockingDispatch`의 `forceFinishable` 필드명은 유지합니다(TUI 계약).
- [ ] **Step 4: 생성물 갱신.** `node scripts/update-runtime-assets.mjs`, 이어서 `node scripts/update-manifest.mjs`를 실행합니다. 그다음 `node --test tests/node/installed-layout-golden.test.mjs`의 실패 diff에서 변경된 3개 runtime 파일의 항목만 새 해시로 갱신합니다. 다른 항목에 차이가 있으면 멈추고 보고합니다.
- [ ] **Step 5: GREEN 확인.** Step 2 명령과 Required checks가 모두 통과해야 합니다.
- [ ] **Step 6: Orchestrator 수용 후 커밋.** `feat(runtime): lease v4 형식과 정리 대상 판정 공유`

**수용 기준:** AC12(저장 부분: v4 검증, v1–v3 공존 읽기와 갱신, 강제 종료), AC13, AC19, AC15(이 커밋 기준), spec 4.9 정책 값

**Required checks (Tester mode: task):**
- 관련 테스트: `role-dispatch-store.test.mjs`(변경 모듈 직접), `role-dispatch-policy.test.mjs`(정책), `install-mode-n-platform.test.mjs`(installer 변경), `dispatch-lease-v2.test.mjs`(store/policy 직접 import, RELEASE_CONDITIONS 단언), `status-labels.test.mjs`(RELEASE_CONDITIONS import), `tui-app.test.mjs`(forceFinishable 계약), `role-bridge-args.test.mjs`(supervisor 인자), `role-supervisor-descendants.test.mjs`(supervisor)
- serial 별도 명령: `role-bridge-run.test.mjs`
- 계약: `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `node scripts/update-manifest.mjs --check`, 변경 runtime 3개 파일에 대한 `cmp lib/runtime/<f> shared/skill/runtime/<f>`

**고정 소비자:** `MANIFEST.sha256`, `installed-layout-golden.json`(runtime 해시), `tui-app.test.mjs`/`lib/tui/app.mjs`(`forceFinishable` 필드, 변경 없음), `dispatch-lease-v2.test.mjs:173-175`(문구 단언, 대상 3개는 변경 없음)

---

### Task T2: `readPlanDocumentEvidence` 관찰 함수

**목표:** spec 4.2의 읽기 전용 Git 관찰을 단독 함수로 구현합니다. 아직 호출부는 없습니다.

**선행:** T1(커밋 완료). 사유: `MANIFEST.sha256`, `installed-layout-golden.json`, `shared/skill/runtime/`이 겹칩니다.

**Files:**
- Modify: `lib/runtime/git-evidence.mjs`(새 export 추가. `progressRecordsOnly`, `readGitEvidence`는 변경하지 않습니다)
- Generated: `shared/skill/runtime/git-evidence.mjs`
- Modify: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(git-evidence 항목), `tests/node/fixtures/instruction-contracts.json:188,200`(두 해시를 새 내용의 SHA-256 hex로 갱신)
- Test: `tests/node/runtime-git-evidence.test.mjs`
- allowedPaths: 위 모든 경로

**Interfaces:**
- Produces: `readPlanDocumentEvidence({worktree: string, documents: Array<{kind:'spec'|'plan', path:string, approvedSha256:string, pendingSha256?:string}>, gitRunner = defaultRunner}): Promise<{head: string|null, documents: Array<{path, kind, status}>}>`
  - `status ∈ {'ok','pending','not_committed','staged','approved_not_found','not_progress_only','working_tree_changed','git_failed'}`
  - throw하지 않습니다. Git 실패, 형식 오류, 재관찰 불일치가 있으면 모든 문서를 `git_failed`로 표시합니다. 이때 `head`는 관찰에 성공한 시작 HEAD이고, 실패했으면 `null`입니다.
  - `gitRunner`는 `await gitRunner({args, cwd: worktree})` 형태로 호출하고 `status === 0`과 `stdout` Buffer를 확인합니다(기존 `readGitEvidence` 패턴).
  - 커밋별 경로 존재 여부는 `ls-tree -z <commit> -- <path>`로 확인합니다. 결과가 빈 출력이면 건너뛰고, 0이 아닌 종료 코드는 `git_failed`입니다(PJ3).
  - 작업 트리 읽기: `lstat`가 regular file이 아니거나(symlink, 디렉터리, ENOENT) 읽을 수 없으면 `working_tree_changed`입니다. 바이트를 그대로 해시합니다.

- [ ] **Step 1: 실패하는 테스트 작성.** `runtime-git-evidence.test.mjs`에 둡니다. 실제 임시 Git 저장소를 쓰며, 기존 `:110` 실제 transport 선례를 따르고 Windows는 skip합니다.
  - `plan evidence: not committed` → `not_committed`(untracked 파일)
  - `plan evidence: staged` → 커밋 후 수정분을 `git add`하면 `staged`
  - `plan evidence: ok when HEAD equals approved and tree clean` → `ok`, `head`가 `git rev-parse HEAD`와 같음
  - `plan evidence: progress-only commits after approval` → 승인 커밋 뒤 `[ ]`→`[x]`와 줄 추가 커밋이면 `ok`
  - `plan evidence: non-progress change` → `not_progress_only`
  - `plan evidence: approved hash absent` → `approved_not_found`
  - `plan evidence: pending revision` → 작업 트리 해시가 `pendingSha256`이면 `pending`, 다른 해시면 `working_tree_changed`
  - `working tree with CRLF-only change is working_tree_changed`(Review Focus 2)
  - `symlink document is not_committed`, `directory at working-tree path is working_tree_changed`(Review Focus 3)
  - mock `gitRunner` 사용:
    - `rev-list returning 257 commits is approved_not_found`
    - `HEAD changes between start and end marks all git_failed`: 두 번째 `rev-parse HEAD`가 다른 OID
    - `index fingerprint change marks all git_failed`
    - `non-zero git exit marks all git_failed`
- [ ] **Step 2: RED 확인.** `node --test --test-reporter=tap tests/node/runtime-git-evidence.test.mjs`. 함수가 없어서 실패해야 합니다.
- [ ] **Step 3: 구현.** spec 4.2 1–4단계 순서와 명령 인자를 그대로 따릅니다(`ls-tree -z HEAD -- <path>`, `diff --cached --name-only -z -- <path>`, `show HEAD:<path>`, `rev-list --max-count=257 HEAD -- <path>`, `diff --cached --binary --no-ext-diff --no-textconv --`).
- [ ] **Step 4: 생성물 갱신.** T1 Step 4와 같은 방식이고 대상은 git-evidence입니다. `instruction-contracts.json`의 두 값은 같은 hex입니다.
- [ ] **Step 5: GREEN 확인.**
- [ ] **Step 6: Orchestrator 수용 후 커밋.** `feat(runtime): 계획 문서 Git 관찰 함수 추가`

**수용 기준:** AC2–AC7의 관찰 단위 동작(status 판정), AC15

**Required checks (task):** `runtime-git-evidence.test.mjs`, `runtime-assignment.test.mjs`(git-evidence import 소비자), `instruction-layout.test.mjs`(instruction-contracts 고정), `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `node scripts/update-manifest.mjs --check`, `cmp lib/runtime/git-evidence.mjs shared/skill/runtime/git-evidence.mjs`

**고정 소비자:** `instruction-contracts.json:188,200`, `installed-layout-golden.json`, `MANIFEST.sha256`

---

### Task T3: `prepare-dispatch` 입력 계약, Implementer 계획 검사, Tester mode, v4 생성

**목표:** `planRef`/`mode` 입력을 검증합니다. Implementer 계획 문서 검사를 lock 밖에서 수행하고 그 코드를 `codes`에 합류시킵니다. 새 lease를 항상 v4로 만들고 `gate`, `planCheck`, `gate` 결과 필드를 채웁니다. 기존 prepare 호출 테스트를 새 계약에 맞게 고칩니다.

**선행:** T1(`validLeaseGate`, v4 검증, reason 코드), T2(`readPlanDocumentEvidence`). 배정 준비 조건: Orchestrator가 아래 Scouter 조회 L1을 끝내고 그 결과로 allowedPaths를 확정해야 합니다.

**Files:**
- Modify: `lib/runtime/command.mjs:54`(`prepare-dispatch` 선택 키에 `'planRef','mode'`), `:56`(hasOwn이면 assignment에 전달)
- Modify: `lib/runtime/role-routing.mjs:170-178`(`validateAssignment`), `:232-306`(`prepareRoleDispatch`). import에 `readPlanDocumentEvidence` 추가
- Generated: `shared/skill/runtime/command.mjs`, `shared/skill/runtime/role-routing.mjs`
- Modify: `MANIFEST.sha256`, `installed-layout-golden.json`(두 runtime 항목)
- Test: `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-resume.test.mjs`(AC10 resume)
- 기존 호출부 갱신(L1 조회로 정확한 집합을 확정): implementer prepare에 `planRef:{depth:'Scoped',omissionReason:'test fixture'}`, tester prepare에 `mode:'task'`를 추가하고, 생성 version 단언 2/3을 4로 바꿉니다. 후보는 다음과 같습니다.
  - `tests/node/dispatch-lease-v2.test.mjs`(:76 version)
  - `tests/node/gemini-composite.test.mjs`(:281,:284)
  - `tests/node/grok-composite.test.mjs`(:125,:129)
  - `tests/node/role-routing-dispatch.test.mjs`(:681-704 version 3/2 테스트는 "v4 with toolAccess / v4 with toolAccess null"로 바꿈)
  - `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-bridge-observe-wait.test.mjs`, `tests/node/gemini-bridge.test.mjs`, `tests/node/grok-bridge.test.mjs`, `tests/node/host-gemini-grok.test.mjs`, `tests/node/composite-live.test.mjs`
- allowedPaths: 위 lib, generated, manifest, golden 경로와 L1이 확정한 테스트 파일

**Interfaces:**
- Consumes: `readPlanDocumentEvidence`(T2), `validLeaseGate`/v4 `validateLease`(T1), `reason('plan_documents_uncommitted'|'plan_documents_unverified')`(T1)
- Produces(T4/T5가 의존):
  - `normalizePlanRef(planRef): null | {form:'documents', depth:'Planned'|'Architectural', approvalRef, documents:[{kind,path,approvedSha256,pendingSha256|null}]} | {form:'omitted', depth, omissionReason}`. `role-routing.mjs` 내부 함수이며 실패하면 `null`입니다. kind 규칙은 `schema.mjs`의 `expectedCooperativePlanningKinds`를 시그니처가 맞으면 재사용하고, 아니면 같은 규칙을 구현합니다.
  - `validateAssignment`: implementer는 `planRef` 필수이고 `normalizePlanRef !== null`이어야 하며 `mode`는 없어야 합니다. tester는 `mode ∈ {task,final,baseline}` 필수이고 `planRef`는 없어야 합니다. 그 밖의 역할은 둘 다 없어야 합니다.
  - 계획 검사 위치: `locateAnchorHome` 성공 뒤, `withRoutingLock` 전입니다. `resolveWorktree(context.cwd)`가 실패하면 모든 문서 `git_failed`, `head:null`입니다(PJ4). 통과 status(`ok`/`pending`)가 아닌 것은 spec 4.2 표대로 `codes.add(...)`합니다. 이미 lock 앞에 있는 `codes` Set(`:237`)에 넣으므로 lock 안의 조기 반환은 자동으로 그 사유만 보고합니다. `result.planCheck = {head, documents:[{path,kind,status}]}`는 문서 형태 planRef일 때만 붙고, 조기 반환에도 남습니다.
  - lease: `version:4`, `toolAccess: toolAccess ?? null`, `gate`(spec 4.7 표. plan gate의 `head`는 `planCheck.head`, documents에는 `status` 포함). allow이고 `gate !== null`이면 `result.gate = gate`입니다.

- [ ] **Step 1: 실패하는 테스트 작성**(`role-routing-dispatch.test.mjs`). Git fixture는 `context.cwd`로 넘기는 임시 Git 저장소이고, 문서 커밋 헬퍼를 test 파일 안에 둡니다.
  - `AC1 planRef and mode role rules`: 다음 표의 각 입력이 `deny`/`invalid_request`이고 lease 디렉터리 파일 수가 그대로입니다. 대상은 implementer `planRef` 누락, implementer `mode`, tester `mode` 누락, `mode:'full'`, planner `planRef`, planner `mode`, Planned+spec, Architectural에 plan 없음, 문서 17개, 경로 중복, `pendingSha256===approvedSha256`, 여분 키, `approvalRef:''`, `omissionReason`에 제어문자, omitted 형태의 `depth:'Planned'`입니다.
  - `AC2 uncommitted plan holds with not_committed`: `decision:'hold'`, codes에 `plan_documents_uncommitted`, `planCheck.documents[0].status==='not_committed'`, lease 없음
  - `AC3 staged and working_tree_changed hold as uncommitted`
  - `AC4 committed approved plan allows v4 plan gate`: lease `version===4`, `gate.kind==='plan'`, `gate.head===git rev-parse HEAD`, documents status `ok`, 결과 `gate` deepEqual lease gate
  - `AC5 progress-only allows; other change and missing hash hold unverified`
  - `AC6 pending revision allows with status pending`
  - `AC7 git failure holds unverified`: `context.cwd`가 Git 저장소가 아닌 디렉터리이면 `git_failed`
  - `AC8 plan reason joins other hold reasons`: `duplicate_dispatch`와 `plan_documents_uncommitted`가 함께 나옴(capacity 동반 케이스는 T4 AC8b)
  - `AC9 omitted planRef records plan-omitted; Bounded becomes Planned`: `Bounded` 입력의 `gate.depth==='Planned'`
  - `AC10 tester mode recorded in lease and result gate`
  - `prepare with toolAccess writes v4 normalized` / `prepare without toolAccess writes v4 toolAccess null`(기존 :681,:697 대체)
  - `role-bridge-resume.test.mjs`: `AC10 resume keeps tester gate`. completed v4 tester lease(`gate:{kind:'tester',mode:'final'}`)를 resume한 뒤 lease `gate`가 그대로입니다.
- [ ] **Step 2: RED 확인.** `node --test --test-concurrency=1 --test-reporter=tap tests/node/role-routing-dispatch.test.mjs`, `node --test --test-reporter=tap tests/node/role-bridge-resume.test.mjs`
- [ ] **Step 3: 구현.** 위 Interfaces대로 구현합니다.
- [ ] **Step 4: 기존 호출부 갱신.** L1 집합만 고칩니다. 각 파일에서 변경하는 것은 입력 키 추가와 version 단언뿐입니다.
- [ ] **Step 5: 생성물 갱신**(T1 Step 4 방식, `command.mjs`, `role-routing.mjs`)
- [ ] **Step 6: GREEN 확인**
- [ ] **Step 7: Orchestrator 수용 후 커밋.** `feat(runtime): prepare-dispatch 계획 문서 검사와 Tester mode`

**수용 기준:** AC1–AC10(AC8은 plan과 duplicate 조합), AC15

**Required checks (task):**
- serial 별도 명령: `role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`
- 병렬: `role-bridge-resume.test.mjs`, L1이 확정한 갱신 테스트 파일 전부, `role-routing-anchor.test.mjs`·`anchor-flip.test.mjs`·`anchor-migration.test.mjs`·`capability-surfaces.test.mjs`(prepareRoleDispatch 직접 소비자), `runtime-git-evidence.test.mjs`
- 계약: `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `--check`, cmp 2개

**고정 소비자:** prepare 호출 테스트(L1), version 단언 6곳, `MANIFEST.sha256`, golden

---

### Task T4: route 무관 capacity, 오래된 예약 자동 정리, `blockingDispatches`

**목표:** `prepare-dispatch`와 `resume`이 모든 비종료 lease를 세게 합니다. 집계 전에 24시간 넘은 미시작 `reserved`를 자동 cancel하고, `blockingDispatches`/`autoCancelled` 결과 필드를 붙입니다.

**선행:** T3(같은 파일 `role-routing.mjs`, 그리고 v4 생성). 배정 준비 조건: L1(c) 결과로 영향 테스트 파일을 확정해야 합니다.

**Files:**
- Modify: `lib/runtime/role-dispatch-store.mjs`(새 export)
- Modify: `lib/runtime/role-routing.mjs:263-291`
- Modify: `lib/runtime/role-bridge.mjs:204-212`
- Generated: `shared/skill/runtime/{role-dispatch-store,role-routing,role-bridge}.mjs`
- Modify: `MANIFEST.sha256`, `installed-layout-golden.json`
- Test: `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-bridge-run.test.mjs`(:355, :654 capacity 단언이 native 집계로 바뀌는 경우에만), `tests/node/role-dispatch-store.test.mjs`
- allowedPaths: 위 경로와, L1에서 native 한도 초과나 limits 누락으로 영향받는다고 확정된 테스트 파일

**Interfaces:**
- Consumes: `cleanupEligibleLease`, `DEFAULT_POLICY.staleReservedMs`(T1)
- Produces(`role-dispatch-store.mjs`, 호출자가 routing lock 보유):
  - `staleReservedLease(lease, now: number, staleMs: number): boolean`. 조건: `state==='reserved'`이고 (native는 `nativeAgentId===null`, bridge는 `supervisor===null && child===null`)이며 `now - Date.parse(updatedAt) >= staleMs`. `updatedAt`이 파싱되지 않으면 false입니다.
  - `autoCancelStaleReserved(codexHome, {now, staleMs, runtimePlatforms}): Promise<{cancelled: Array<{dispatchId, role, route, workflowId, updatedAt}>, failed: string[]}>`
    - `listLeases`로 후보를 고르고 throw는 그대로 전파합니다.
    - 후보마다 `readLease`로 다시 읽어 여전히 stale일 때만 `writeLease({...lease, state:'cancelled', reasons:[], claims:{...(lease.claims ?? {}), terminal:{level:'runtime-observed', source:'stale-reserved-auto-cancel', observed:'cancelled'}}}, {now, runtimePlatforms})`를 씁니다.
    - 개별 재읽기나 쓰기 실패는 `failed`에 넣고 계속 진행합니다(재시도 없음).
    - `cancelled[].updatedAt`은 정리 전 값이고, `role`은 `displayRoutingRole(role) ?? role`입니다.
  - `autoCancelFields({cancelled, failed}): object`. 다음 키만 반환합니다: `autoCancelled`(앞 20개, 비면 키 생략), `autoCancelledTotal`(20개 초과일 때만), `autoCancelFailed`(비어 있지 않을 때만).
  - `blockingDispatchesOf(live): {total, items}`. `updatedAt` 오름차순 최대 20개이고, 항목은 `{dispatchId, role: displayRoutingRole(role) ?? role, route, state, workflowId, updatedAt, cleanupEligible: cleanupEligibleLease(lease)}`입니다.
- `prepareRoleDispatch`: `pruneTerminalLeases` 직후 `autoCancelStaleReserved`를 호출하고 그 결과를 `Object.assign(result, autoCancelFields(...))`합니다. 이후 `listLeases`를 다시 읽어 duplicate와 capacity를 판정합니다. capacity 블록은 route와 무관하게 `readHostLimits(resolveConfigHome(host,context))`를 읽고(실패하면 `activation_unverified`), `live.length >= limits.maxConcurrent`이면 `capacity_exhausted`와 `result.blockingDispatches = blockingDispatchesOf(live)`를 설정합니다. host sandbox probe와 `bridgeGateReasons`는 계속 bridge 한정입니다.
- `resumeRoleDispatch`: 기존 limits 읽기(`homes[context.hostPlatform]`, 변경 없음) 직전에 `autoCancelStaleReserved`를 호출합니다. 집계 필터는 `NON_TERMINAL_STATES.includes(state)`만 남기고(route 조건 제거), `+1 > maxConcurrent`입니다. hold 결과에는 `blockingDispatches`와 `autoCancelFields`를 붙이고, allow 결과에도 `autoCancelFields`를 붙입니다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `role-dispatch-store.test.mjs`
    - `staleReservedLease boundaries`: `staleMs` 정확히 경과하면 true, 1ms 부족하면 false. `nativeAgentId` 있음, bridge `supervisor` 있음, `running`은 false
    - `autoCancelStaleReserved cancels v1-v4 stale reservations and keeps version`: `claims.terminal.source==='stale-reserved-auto-cancel'`
  - `role-routing-dispatch.test.mjs`
    - `AC11 native leases at limit hold native and bridge prepares with blockingDispatches`: limit 5에 native `running` 5개를 두면 native와 bridge prepare 모두 `capacity_exhausted`이고, `blockingDispatches.total===5`, 오름차순, 각 항목 `cleanupEligible===true`. 25개면 `items.length===20`
    - `AC11 unreadable limits hold native with activation_unverified`
    - `AC8b plan reason joins capacity_exhausted`
    - `AC16 stale reserved of other workflows are auto-cancelled before counting`: native/bridge 각각, 다른 workflowId, `updatedAt = now - 86400000`이면 `autoCancelled`에 나오고 상태가 `cancelled`입니다. `now - 86399999`, 시작 기록이 있는 `reserved`, `starting`/`running`/`unknown`은 그대로입니다.
    - `AC16 stale reservation no longer counts as duplicate`(BC-3)
    - `AC17 auto-cancel frees capacity in the same call`: 한도 5, stale native reserved 2개와 running 3개면 allow입니다.
    - `parallel prepares cancel a stale reservation exactly once`(Review Focus 4): `autoCancelled` 합계가 1이고 `autoCancelFailed`가 없습니다.
    - `auto-cancel aborts to activation_unverified on an unreadable lease`(Review Focus 1)
    - `AC12 mixed v1-v3 leases are counted`
  - `role-bridge-resume.test.mjs`: `AC11 resume counts native leases`(native running이 `maxConcurrent`개면 hold + `blockingDispatches`), `AC16 resume auto-cancels stale reservations`
- [ ] **Step 2: RED 확인.** serial `role-routing-dispatch.test.mjs`, 병렬 `role-dispatch-store.test.mjs role-bridge-resume.test.mjs`
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 영향받는 기존 테스트 갱신.** L1 집합만 대상입니다. 기대값을 바꾸는 것은 native가 집계에 들어가 의미가 달라진 단언에 한하고, 그 외에는 fixture limit을 올리지 않습니다. 의미가 애매하면 멈추고 보고합니다.
- [ ] **Step 5: 생성물 갱신**(3개 runtime 파일)
- [ ] **Step 6: GREEN 확인**
- [ ] **Step 7: Orchestrator 수용 후 커밋.** `feat(runtime): route 무관 동시 실행 한도와 오래된 예약 자동 정리`

**수용 기준:** AC8(capacity 조합), AC11, AC12(집계와 자동 정리), AC16, AC17, AC15

**Required checks (task):** serial `role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`. 병렬 `role-bridge-resume.test.mjs`, `role-dispatch-store.test.mjs`, `dispatch-lease-v2.test.mjs`, `role-bridge-observe-wait.test.mjs`, `gemini-bridge.test.mjs`, `grok-bridge.test.mjs`, `host-gemini-grok.test.mjs`, `gemini-composite.test.mjs`, `grok-composite.test.mjs`(prepare/resume 소비자, native 집계 영향). 계약 `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `--check`, cmp 3개

**고정 소비자:** capacity 단언 `role-routing-dispatch.test.mjs:358-385,841`, `role-bridge-run.test.mjs:355,654`, `role-bridge-resume.test.mjs:653`, `MANIFEST.sha256`, golden

---

### Task T5: `cleanup-dispatches` 명령

**목표:** spec 4.6 명령을 추가합니다.

**선행:** T4(같은 파일 `role-routing.mjs`, `command.mjs`는 T3에서 바뀜, `cleanupEligibleLease`는 T1)

**Files:**
- Modify: `lib/runtime/command.mjs:39`(routing 목록에 `'cleanup-dispatches'`), `:54`(키 집합 `'cleanup-dispatches':[['hostPlatform','executionEnvironment','approvalRef','dispatches'],[]]`), `:56`(분기)
- Modify: `lib/runtime/role-routing.mjs`(새 export `cleanupDispatches`)
- Generated: `shared/skill/runtime/{command,role-routing}.mjs`
- Modify: `MANIFEST.sha256`, `installed-layout-golden.json`
- Create: `tests/node/role-dispatch-cleanup.test.mjs`(run-suites가 자동 수집하며 serial 목록 변경은 필요 없음)
- allowedPaths: 위 경로

**Interfaces:**
- Consumes: `cleanupEligibleLease`, `readLease`, `writeLease`(store), `withRoutingLock`, `locateAnchorHome`, `resolveRuntimeHomes`
- Produces: `cleanupDispatches({context, input, now = Date.now(), policy = DEFAULT_POLICY}): Promise<{decision, hostPlatform, executionEnvironment, cleaned: string[], skipped: Array<{dispatchId, reason:'missing'|'changed'|'not_eligible'}>, reasons: object[], residualPaths?: string[]}>`
  - 입력 검증(위반하면 `deny`/`invalid_request`, cleaned/skipped는 빈 배열):
    - host/environment 유효, `textValue(approvalRef)`
    - `dispatches`는 1–20개, 각 항목은 정확한 키 `{dispatchId,state,updatedAt}`, dispatchId는 `/^[A-Za-z0-9._-]{1,128}$/`이고 `.`로 시작하지 않으며 중복 금지
    - `state ∈ NON_TERMINAL_STATES`(PJ5), `updatedAt`은 `textValue`
  - anchor home은 `locateAnchorHome`으로만 찾고 active revision은 확인하지 않습니다(BC-1). 실패하면 `hold`/`activation_unverified`입니다.
  - lock 안에서 항목 순서대로 다음을 판정합니다.
    - `readLease`가 null이면 `missing`
    - terminal이거나 `state`/`updatedAt` 불일치면 `changed`
    - `!cleanupEligibleLease`면 `not_eligible`
    - 그 밖에는 `writeLease({...lease, state:'cancelled', reasons:[], claims:{...(lease.claims ?? {}), terminal:{level:'operator-attested', source:'runtime-cleanup', observed:'cancelled', approvalRef}}})` 후 `cleaned`에 넣습니다.
  - `readLease`나 `writeLease`가 throw하면 `hold`/`activation_unverified`이고, 그때까지의 `cleaned`/`skipped`를 결과에 남깁니다(PJ6). lock 해제를 확인하지 못하면 `hold` + `residualPaths`이고, 마찬가지로 지금까지의 `cleaned`를 남깁니다.

- [ ] **Step 1: 실패하는 테스트 작성**(`role-dispatch-cleanup.test.mjs`. `createRoutingFixture`를 쓰고 CLI는 `runWorkflowCommand`로 호출)
  - `AC18 cleans eligible leases of any workflow and records approvalRef`: 다른 workflowId의 native running과 bridge reserved는 `cleaned`. 저장된 lease `claims.terminal`이 `{level:'operator-attested',source:'runtime-cleanup',observed:'cancelled',approvalRef:'user-ok-1'}`
  - `changed state or updatedAt is skipped as changed`(Review Focus 5)
  - `missing lease is skipped as missing`
  - `bridge starting, running and unknown are not_eligible`
  - `AC12 v1, v2 and v3 leases are cleaned and keep version`
  - `invalid inputs are invalid_request`: 여분 키, `dispatches:[]`, 21개, 중복 id, terminal `state`, `approvalRef` 누락
  - `refused inside ARC_BRIDGE_CHILD`: exit 2, `invalid_request`
  - `does not require the active revision to match`: routing 설정 revision을 바꾼 뒤에도 allow
- [ ] **Step 2: RED 확인.** `node --test --test-reporter=tap tests/node/role-dispatch-cleanup.test.mjs`
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 생성물 갱신**
- [ ] **Step 5: GREEN 확인**
- [ ] **Step 6: Orchestrator 수용 후 커밋.** `feat(runtime): cleanup-dispatches 명령 추가`

**수용 기준:** AC18, AC12(cleanup 부분), AC15

**Required checks (task):** `role-dispatch-cleanup.test.mjs`. serial `role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`(:1432 routing 명령 child 거부 소비자). 계약 `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `--check`, cmp 2개

**고정 소비자:** `command.mjs` routing 목록을 단언하는 `role-bridge-run.test.mjs:1432`, `MANIFEST.sha256`, golden

---

### Task T6: 공유 reference와 운영 가이드(EN/KO)

**목표:** spec 6절 문서 변경과 rule pin, 필요 시 문서 테스트를 갱신합니다.

**선행:** T3, T4, T5(문서가 설명하는 동작이 확정되어야 함). 사유: `MANIFEST.sha256`과 golden이 겹치므로 T5 커밋 뒤에 진행합니다.

**Files:**
- Modify: `shared/skill/references/coordination-common.md:101`(2단계), 7단계 신규, `:129`(Codex 승인 명령 목록에 `cleanup-dispatches` 추가, D9), `:144`(Grok 승인 명령 목록에 `cleanup-dispatches` 추가, D9)
- Modify: `shared/skill/references/handoff-common.md:152`(5단계)
- Modify: `shared/skill/references/limits-common.md:31`
- Modify: `docs/harness-operation.md:402` 부근과 `docs/harness-operation-ko.md`의 대응 문장
- Modify: `tests/node/fixtures/rule-pins.json`(RP-526 text 교체, origin 유지. Codex/Grok 승인 명령 목록 pin `:7319`, `:7420`의 text 갱신. 변경된 문장을 고정하는 다른 pin은 rule-pins 테스트 실패로 확인)
- Modify(필요할 때만, AJ-S8): `tests/node/composite-instructions.test.mjs:205`
- Modify: `MANIFEST.sha256`, `installed-layout-golden.json`(설치되는 `references/{coordination,handoff,limits}.md` 항목. 렌더 결과라 shared 원본 해시와 다르므로 golden 테스트 실제값에서 취함)
- allowedPaths: 위 경로

**작성 규칙:**
- 기존 2단계 첫 문장(rule pin `tests/node/fixtures/rule-pins.json:10267`)은 바꾸지 않습니다. 새 문장은 그 뒤에 덧붙입니다(PJ7).
- limits-common의 새 문장에 needle `bridge dispatch`, `ledger`, `` `max_concurrent_subagents` ``, `` `unknown` ``, `slot`, `60 minutes`, `20 minutes`, `30 days`를 유지합니다. 예를 들어 "Every active native or bridge dispatch also counts as an active instance in the Orchestrator ledger"처럼 씁니다.
- spec 6절의 Standalone 한 줄, 7단계 사용자 승인 절차, R2(같은 릴리스 설치) 문장은 의미를 바꾸지 않고 영어로 옮깁니다. KO 가이드는 EN과 같은 내용입니다.
- Codex/Grok 승인 명령 목록에는 기존 6개 명령 뒤에 `` `cleanup-dispatches` ``를 추가하고, 나머지 문장은 바꾸지 않습니다.

- [ ] **Step 1: RED.** rule-pins와 문서 테스트에 새 문장 기대를 먼저 반영합니다. RP-526 text를 새 limits 문장으로, `:7319`/`:7420` text를 `cleanup-dispatches`가 들어간 목록으로 바꾸고 실패를 확인합니다. `node --test --test-reporter=tap tests/node/rule-pins.test.mjs`
- [ ] **Step 2: 문서 수정**
- [ ] **Step 3: `node scripts/update-manifest.mjs`, golden 갱신**
- [ ] **Step 4: GREEN 확인**
- [ ] **Step 5: Orchestrator 수용 후 커밋.** `docs(arc): 배정 검사, 동시 실행 한도, cleanup-dispatches 안내`

**수용 기준:** AC14, AC15, D9

**Required checks (task):** `rule-pins.test.mjs`, `composite-instructions.test.mjs`, `agent-fragments.test.mjs`, `instruction-language.test.mjs`(공유 reference를 읽음), `gemini-composite.test.mjs`·`grok-composite.test.mjs`(composite 문서 렌더 소비자), `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `--check`

**고정 소비자:** `rule-pins.json`(RP-526, `:7319`, `:7420` 외에 변경 문장 pin), `composite-instructions.test.mjs:205`, golden, `MANIFEST.sha256`

---

## 의존성과 준비 상태

| 작업 | 선행 | 공유 자원 | 병렬 |
|---|---|---|---|
| T1 | — | MANIFEST, golden, `shared/skill/runtime/` | — |
| T2 | T1 커밋 | MANIFEST, golden | 불가(같은 파일) |
| T3 | T1, T2 커밋, L1 조회 | `role-routing.mjs`, `command.mjs`, 테스트 | 불가 |
| T4 | T3 커밋, L1 조회 | `role-routing.mjs`, store, 테스트 | 불가 |
| T5 | T4 커밋 | `role-routing.mjs`, `command.mjs` | 불가 |
| T6 | T5 커밋 | MANIFEST, golden | 불가 |

첫 준비 배치는 T1 단독입니다. 모든 작업은 직렬입니다. 사유는 모든 작업이 `MANIFEST.sha256`과 `installed-layout-golden.json`을 쓰는 데 있습니다.

**Scouter 조회 L1(T3 배정 전, Orchestrator 수행, 읽기 전용, 파일별 판정):**
- (a) 후보 파일 각각에서 `prepareRoleDispatch`/`prepare-dispatch`를 `arc_implementer` 또는 `arc_tester`로 호출하는 위치. 후보: `dispatch-lease-v2`, `gemini-bridge`, `gemini-composite`, `grok-bridge`, `grok-composite`, `host-gemini-grok`, `role-bridge-observe-wait`, `role-bridge-resume`, `role-bridge-run`, `role-routing-dispatch`, `composite-live`
- (b) 생성된 lease의 키 집합이나 version을 단언하는 위치
- (c) native prepare를 쓰면서 host `limits.toml`이 없는 fixture를 쓰거나 비종료 lease가 5개 이상 쌓이는 테스트. 대상: `anchor-flip`, `anchor-migration`, `capability-surfaces`, `role-routing-anchor`, `role-supervisor-descendants`, 위 후보
- 결과는 T3/T4 allowedPaths 확정에 씁니다.

## spec ↔ plan 대응

| AC | 작업 | 근거 테스트 |
|---|---|---|
| AC1 | T3 | `AC1 planRef and mode role rules` |
| AC2–AC7 | T2(관찰), T3(결정과 lease) | T2 status 케이스, T3 `AC2`–`AC7` |
| AC8 | T3(duplicate), T4(capacity) | `AC8`, `AC8b` |
| AC9 | T3 | `AC9` |
| AC10 | T3 | `AC10` 두 건(prepare, resume) |
| AC11 | T4 | `AC11` 세 건 |
| AC12 | T1(검증, 읽기, 갱신, 강제 종료), T4(집계, 자동 정리), T5(cleanup) | 각 `AC12` 케이스 |
| AC13 | T1 | `v4 … runs like v2/v3` |
| AC14 | T6 | rule-pins, composite-instructions, agent-fragments |
| AC15 | T1–T6 각 작업과 최종 검증 | manifest, golden, `--check`, cmp |
| AC16 | T4 | `AC16` 세 건 |
| AC17 | T4 | `AC17` |
| AC18 | T5 | cleanup 테스트 묶음 |
| AC19 | T1 | `install-mode-n-platform.test.mjs` 기존 858–1062행과 추가 케이스 |
| spec 4.9 문구, `staleReservedMs` | T1 | policy 테스트 |
| spec 6절, R2 문서, D9 | T6 | rule-pins |
| spec 9.2 전체 회귀 | 최종 검증 | — |

## 최종 검증 (모든 작업 수용과 커밋 뒤, fresh Tester `mode: final`)

1. **계약 테스트 전체:** `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `instruction-layout.test.mjs`, `rule-pins.test.mjs`, `composite-instructions.test.mjs`, `agent-fragments.test.mjs`, `instruction-language.test.mjs`
2. **check 스크립트:** `node scripts/update-manifest.mjs --check`. `cmp`로 변경된 `lib/runtime/*` 7개(`command, role-routing, role-dispatch-store, role-bridge, role-supervisor, role-dispatch-policy, git-evidence`)와 `shared/skill/runtime/*`를 비교합니다.
3. **재변경 파일 관련 테스트:** Orchestrator가 `git diff --name-only <task commit> HEAD`로 계산합니다. 예상 겹침은 다음과 같습니다.
   - `role-routing.mjs`, `shared/skill/runtime/role-routing.mjs`: T3→T4→T5
   - `command.mjs`: T3→T5
   - `role-dispatch-store.mjs`: T1→T4
   - `role-routing-dispatch.test.mjs`, `role-bridge-resume.test.mjs`: T3→T4
   - `MANIFEST.sha256`, `installed-layout-golden.json`: 전 작업
   - 따라서 T1·T3의 관련 테스트(store, policy, routing-dispatch, bridge-resume, bridge-run)를 다시 돌립니다.
4. **trigger 판정(잠정):**
   - (1) 공유 모듈: **해당**. 런타임 모듈은 여러 플랫폼과 경로가 로드하고 생성 사본을 설치합니다. 대체 검사는 `prepareRoleDispatch`/`resumeRoleDispatch`/`validateLease`/`listLeases`/`readHostLimits`/`cleanupEligibleLease`의 역참조 테스트입니다. 대상은 위 작업들의 관련 테스트 합집합과 `watch-dispatch.test.mjs`(lease JSON 읽기), `tui-app.test.mjs`, `install-mode-n-platform.test.mjs`, `runtime-assignment.test.mjs`, `role-observe.test.mjs`, `role-routing-anchor.test.mjs`, `anchor-*.test.mjs`, `capability-surfaces.test.mjs`입니다.
   - (2) 통합 변경: **미해당**. master `d4956f1a`에서 분기한 뒤 merge/rebase 계획이 없습니다.
   - (3) 의존성, 설정: **미해당**. `package.json`, lock, `run-suites.mjs`를 바꾸지 않습니다. 새 테스트 파일은 자동 수집됩니다.
   - (4) 공개 인터페이스: **해당**. CLI 입력 키, 새 명령, lease 형식, `forceFinishableLease` 제거(내부)가 바뀝니다. 대체 검사는 `prepare-dispatch`/`resume`/`cleanup-dispatches` 문자열과 `planRef`/`mode` 키 호출부 검색 후 해당 테스트 실행입니다. 저장소 밖 소비자(구버전 런타임, R2)는 검증하지 않습니다.
5. **전체 회귀:** 사용자가 2026-12-02 실행을 승인했습니다("실행 승인 (Recommended)"). 명령은 `node tests/node/run-suites.mjs`이고, baseline은 master `d4956f1a`, 판정은 새 실패 없음입니다. 의심 항목은 단독으로 다시 실행합니다.
6. **최종 Reviewer:** 위 final-mode Tester 작업이 끝난 뒤 전체 변경을 한 번 검토합니다. 위험도 높음(런타임 배정 경로, 저장 형식, 정리 명령). Reviewer 지적은 Implementer → Reviewer로 처리합니다.

baseline 사전 캡처 단계는 두지 않습니다. 어떤 AC도 변경 전 출력과의 비교를 요구하지 않습니다.

## 작성자 판단 (PJ)

- PJ1: 새 런타임 모듈을 만들지 않고, gate 검증은 store에, planRef 정규화는 `role-routing.mjs`에 둡니다. 이유: spec 5절 파일 목록 유지, `bootstrap`/생성/golden 목록 변경 회피.
- PJ2: store의 plan gate 검증에 depth별 kind 규칙, 경로 중복 금지, `pending`이면 `pendingSha256` non-null 조건을 포함합니다. 이유: spec 4.7 "엄격히 검증"을 입력 규칙과 일치시킵니다.
- PJ3: 승인본 탐색에서 커밋별 경로 존재는 `ls-tree`로 확인합니다. 이유: `show` 실패가 "경로 없음"인지 Git 실패인지 구분해야 합니다.
- PJ4: `resolveWorktree(context.cwd)`가 실패하면 문서 전체를 `git_failed`, `head:null`로 둡니다. 이유: AJ-S5와 같은 원칙입니다.
- PJ5: `cleanup-dispatches` 입력의 `state`는 비종료 상태만 받습니다. 이유: 입력은 `blockingDispatches`에서 온 값입니다.
- PJ6: cleanup 중 읽기·쓰기 실패나 lock 해제 실패가 생기면 hold 결과에 그때까지의 `cleaned`/`skipped`를 남깁니다. 이유: 부분 완료를 숨기지 않기 위함이며, installer `error.forceFinish` 선례를 따릅니다.
- PJ7: 기존 coordination 2단계 문장은 유지하고 뒤에 덧붙입니다. 이유: 기존 rule pin을 보존합니다.
- PJ8: 기존 implementer prepare 테스트는 plan-omitted 형태로 고칩니다. 이유: 해당 테스트의 목적과 무관한 Git fixture를 피합니다.
- PJ9: `autoCancelled[].role`은 `displayRoutingRole`로 표시하고, `updatedAt`은 정리 전 값입니다. 이유: `blockingDispatches`와 같은 표시이고, 사용자가 본 값과 일치합니다.
- PJ10: 생성물, 매니페스트, golden은 각 작업 커밋에 포함하고 별도 마지막 작업으로 미루지 않습니다. 이유: `manifest.test`/golden 테스트가 매 커밋에서 통과해야 합니다.

## 결정 기록 (plan 단계)

- OD1 → D9: Codex/Grok 승인 명령 목록에 `cleanup-dispatches` 추가(사용자 2026-12-02 "추가 (Recommended)"). T6에 반영했습니다.
- 전체 회귀 실행: 사용자 2026-12-02 "실행 승인 (Recommended)". 최종 검증 5항에 반영했습니다.
- spec 참조 수정(테스트 파일 이름, `limits.test.mjs` 변경 없음, fixture 2개 표기)은 spec 현재본에 반영했고 plan 승인 요청의 spec diff로 첨부합니다.

## 개정 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-12-02 | Planner 첫 초안. Orchestrator 수정: 외부 실행 skill 지시 줄 제거(ARC 역할 배정이 우선), OD1/전체 회귀 사용자 결정 반영, L1을 배정 준비 조건으로 명시 |
