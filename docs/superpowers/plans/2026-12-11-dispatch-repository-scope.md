# 디스패치 중복 검사의 저장소 범위 지정 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `prepare-dispatch`가 중복 검사, 최종 리뷰 검사, `unobservedNative`를 판정할 때 같은 저장소(`gitCommonDir`)의 lease만 보게 합니다.

**Architecture:** lease JSON은 바꾸지 않습니다. 대신 별도 파일 `<dispatchId>.repository`에 저장소를 기록합니다(T1: store API). `prepareRoleDispatch`는 같은 workflow이면서 같은 저장소인 목록(`workflowLeases`)을 만들어 판정합니다. 예약할 때는 기록을 먼저 쓰고 그다음 lease를 만듭니다(T2: routing과 지침).

**Tech Stack:** Node.js ESM (`node:fs/promises`, `node:path`, `node:crypto`), `node:test`

**Spec:** `docs/superpowers/specs/2026-12-11-dispatch-repository-scope-design.md` (version 1, SHA-256 `95490619af9f74729bc01e3e6aa233ad5bc3e70d132c253a1cf2423a77384659`, approvalRef `user:spec-approval-2026-12-11`)

**기준:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `fix/request-id-workflow-scope`, HEAD `c983c73579ac3f0e176f36e9a88ae071aecef659`

## Global Constraints

- 저장소 identity는 `resolveWorktree(cwd).gitCommonDir` 문자열이 정확히 같은지로 판정합니다. 추가 정규화는 하지 않습니다(spec 5.1).
- 기록 형식은 `JSON.stringify({version: 1, dispatchId, repository}) + "\n"`입니다. 파일은 0600이고 키는 정확히 3개입니다. `repository`는 절대 경로이고 `path.normalize(r) === r`, 길이 1–4096, `\0` 없음을 만족해야 합니다(spec 5.2).
- lease JSON의 키, version 1–4, `validateLease`는 바꾸지 않습니다. 새 lease도 version 4입니다(spec 5.8).
- capacity(`live`, `blockingDispatches`)는 home 전체 기준을 유지합니다(J7). `role-dispatch-policy.mjs`의 releaseCondition도 유지합니다(J9).
- `lib/runtime/*.mjs`와 `shared/skill/runtime/*.mjs`는 byte 단위로 같아야 합니다. golden과 `MANIFEST.sha256`은 런타임이나 reference가 바뀔 때마다 아래 순서로 재생성합니다.
  1. `node scripts/update-runtime-assets.mjs`
  2. `node tests/node/fixtures/installed-layout.mjs --write`
  3. `node scripts/update-manifest.mjs`
- 전체 회귀 명령은 어느 task의 필수 검사에도 넣지 않습니다.

## Review Focus

1. symlink를 거친 cwd: `resolveWorktree`는 Git이 돌려준 실제 루트로 확인하므로 가리키는 저장소로 인식합니다. 그 저장소의 기록과 비교하고 같은 저장소 기록을 씁니다(T2 `repository scope symlinked cwd resolves to the target repository`).
2. 손상된 `.repository`(`{`): 예외나 `activation_unverified`가 생기면 안 됩니다. 기록이 없는 것으로 보고 `resultPath`/unknown 규칙으로 판정합니다(T2 `repository scope corrupted record falls back to legacy rules`).
3. 접두어 충돌: `/work/a/.git2/...` 아래의 `resultPath`는 `/work/a/.git`과 같은 저장소가 아닙니다(T1 R8 추가 행).
4. 기록과 `resultPath`가 서로 다른 저장소를 가리키면 기록이 이깁니다. 규칙 2가 규칙 3보다 먼저 적용됩니다(T1 R8 추가 행).
5. `createLease` 실패 후 정리 분기(`removeRepositoryRecord(...).catch(()=>{})` 뒤 원래 예외를 다시 던짐): 테스트는 두지 않습니다(spec S5). 최종 Reviewer가 코드로 확인합니다.

---

### Task T1: `.repository` 기록 store API와 prune

**Goal:** spec 5.2, 5.3, 5.7의 기록 쓰기·읽기·삭제와 `sameRepositoryLease` 순수 함수를 추가합니다. prune이 `.repository`도 함께 지우게 합니다. routing은 아직 이 API를 쓰지 않습니다.

**Predecessors:** 없음

**Criteria:** AC4(형식, 0600), AC6과 AC8(판정 함수 수준), AC9(prune), AC10(사본, golden, manifest 일치)

**Files:**
- 변경: `lib/runtime/role-dispatch-store.mjs`
  - `WORKTREE_SUFFIX`(`:125`) 옆에 `REPOSITORY_SUFFIX` 추가
  - `pruneTerminalLeases`의 suffix 목록(`:195`) 수정
  - `removeWorktreeRecord`(`:241-244`) 뒤에 새 함수 추가
- 변경: `shared/skill/runtime/role-dispatch-store.mjs` (`node scripts/update-runtime-assets.mjs`로 복사)
- 변경: `tests/node/role-dispatch-store.test.mjs` (import `:7`은 `dispatchStore.*` namespace를 그대로 사용, 새 테스트 4개)
- 변경: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` (재생성)
- 변경: `tests/node/runtime-versions.test.mjs` (`:10-11` 해시 pin: `previousRuntimeHash`는 `master` 값 `sha256:3fb9dc5a608a9ee224a925ee3daacfd5810c0a85298a591744e44315ca28767a`, `baselineHash`는 T1 적용 후 `cooperativeVersions().runtimeHash`. c983c735가 갱신하지 않은 pin도 이것으로 고쳐집니다)
- 변경 없음: `lib/runtime/role-routing.mjs` (T2에서 바꿈), lease 형식, `listLeases`/`leaseFiles`(`.json`만 읽으므로 기록 파일을 이미 무시함)

**Interfaces (Produces):**
- `writeRepositoryRecord(codexHome: string, dispatchId: string, {repository: string}): Promise<void>`
  - 값이 유효하지 않으면 `Error('Invalid repository record')`를 던집니다.
  - 그다음 `ensureDispatchDirectory`를 호출합니다.
  - 임시 파일 `.<dispatchId>.<uuid>.repo.tmp`를 `wx`, 0600으로 만들고 `rename`합니다. 실패하면 임시 파일을 지우고 다시 던집니다.
- `readRepositoryRecord(codexHome: string, dispatchId: string): Promise<{version: 1, dispatchId: string, repository: string} | null>`
  - `sidecarPath`는 try 밖에서 계산합니다. 그래서 잘못된 dispatchId는 `Invalid dispatch id`로 던집니다(spec 5.3). `readWorktreeRecord`처럼 try 안에 넣으면 안 됩니다.
  - 그 밖의 실패는 `null`을 돌려줍니다.
- `removeRepositoryRecord(codexHome: string, dispatchId: string): Promise<void>`: `ENOENT`는 무시하고 다른 오류는 던집니다.
- `sameRepositoryLease({lease, record, repository}): boolean`: spec 5.5의 규칙 1–4를 순서대로 적용합니다. 규칙 3의 접두어는 `path.join(repository,'arc','workflows',lease.workflowId,'dispatches',lease.dispatchId) + path.sep`입니다.
- 유효성 검사(`validRepository`)는 모듈 내부 헬퍼로 두고 write와 read가 함께 씁니다.

**Consumers that pin this change (lookup evidence):**
- `shared/skill/runtime/role-dispatch-store.mjs`: 사본. `tests/node/runtime-assets.test.mjs:13`, `:42`가 inventory와 byte 일치를 검사합니다.
- `tests/node/runtime-versions.test.mjs`: `:24` 모듈 목록에 `role-dispatch-store.mjs`가 있고, `:10-11`이 런타임 전체 해시를 고정합니다(`:36`, `:48`, `:59`). 런타임을 바꾸는 commit은 이 pin을 갱신합니다(선례 `8ff53026`, `b9d23340`).
- `tests/node/fixtures/installed-layout-golden.json`: 관련 경로가 48번 나옵니다(Grep count).
- `MANIFEST.sha256`: 6번 나옵니다(Grep count).
- `tests/node/role-routing-dispatch.test.mjs`: prune 호출 경로(`role-routing.mjs:549`)를 통해 간접 소비합니다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/node/role-dispatch-store.test.mjs`, 기존 `worktree record ...` 테스트(`:296-339`) 뒤에 추가)
  - `repository record round-trips with 0600 and rejects malformed records` (R6)
    - 기록 `{version:1, dispatchId:'d1', repository:'/work/a/.git'}`를 쓰면 mode `& 0o777 === 0o600`이고, 파일 bytes가 `JSON.stringify(record)+'\n'`과 같고, read 결과가 deepEqual입니다.
    - 아래 bytes를 하나씩 써 넣으면 read가 `null`입니다.
      - `'{'`
      - `{...record, extra:true}`
      - `{...record, version:2}`
      - `{...record, dispatchId:'wrong'}`
      - `{...record, repository:'relative'}`
      - `{...record, repository:'/work/a/../a/.git'}`
      - `{...record, repository:'/work/a\0/.git'}`
      - `{...record, repository:'/'+'a'.repeat(4096)}`
    - `readRepositoryRecord(home,'missing') === null`
    - `assert.rejects(readRepositoryRecord(home,'../x'), /Invalid dispatch id/)`
    - `assert.rejects(writeRepositoryRecord(home,'d2',{repository:'relative'}), /Invalid repository record/)`이고, `d2.repository`가 없습니다(ENOENT).
  - `removeRepositoryRecord removes only the sidecar and ignores a missing record` (R6)
    - lease `d1`과 기록을 만들고 remove합니다. `.repository`가 없고(ENOENT), `listLeases`는 `[item]`입니다.
    - 한 번 더 remove해도 resolve합니다.
  - `repository record files are not listed as leases and are pruned with their lease` (R7)
    - `old`(completed)와 `active`(running) 각각에 기록을 둡니다. lease 없는 `orphan.repository`도 둡니다.
    - `listLeases`는 `[active, old]`입니다.
    - `pruneTerminalLeases(home,{now: Date.parse(old.updatedAt)+31*DAY, retentionMs:30*DAY})` 결과는 `{removed:1, errors:0}`입니다.
    - `readdir`(sort) 결과는 `['active.json','active.repository','orphan.repository']`입니다.
  - `sameRepositoryLease applies record, resultPath and unknown rules in order` (R8)
    - 공통 입력: `repository='/work/a/.git'`, `lease={workflowId:'wf-1', dispatchId:'d1', resultPath}`
    - (1) record `/work/a/.git` → true
    - (2) record `/work/b/.git` → false
    - (3) record 없음, `resultPath='/work/a/.git/arc/workflows/wf-1/dispatches/d1/segments/2/result.md'` → true
    - (4) record 없음, `resultPath='/work/b/.git/arc/workflows/wf-1/dispatches/d1/result.md'` → false
    - (5) record 없음, `resultPath=null` → true
    - (6) `repository=null`이고 record가 `/work/b/.git` → true
    - Review Focus 3: record 없음, `resultPath='/work/a/.git2/arc/workflows/wf-1/dispatches/d1/result.md'` → false
    - Review Focus 4: record `/work/b/.git`, `resultPath`는 (3)의 값 → false
- [ ] **Step 2: RED 확인**
  - `node --test --test-name-pattern="repository record|removeRepositoryRecord|sameRepositoryLease" tests/node/role-dispatch-store.test.mjs`
  - Expected: FAIL (`dispatchStore.writeRepositoryRecord is not a function` 등)
- [ ] **Step 3: 구현**
  - `lib/runtime/role-dispatch-store.mjs`에 위 Interfaces를 구현합니다.
  - prune 목록을 `[HEARTBEAT_SUFFIX, '.cancel', WORKTREE_SUFFIX, REPOSITORY_SUFFIX]`로 바꿉니다.
- [ ] **Step 4: GREEN 확인**
  - `node --test tests/node/role-dispatch-store.test.mjs` → PASS
- [ ] **Step 5: 사본과 생성물 재생성**
  - `node scripts/update-runtime-assets.mjs`
  - `node tests/node/fixtures/installed-layout.mjs --write`
  - `node scripts/update-manifest.mjs`
  - `tests/node/runtime-versions.test.mjs`의 `previousRuntimeHash`를 `sha256:3fb9dc5a608a9ee224a925ee3daacfd5810c0a85298a591744e44315ca28767a`로, `baselineHash`를 T1 적용 후 계산값으로 바꿉니다.
- [ ] **Step 6: 필수 관련 검사** (아래 표 전부 PASS)
- [ ] **Step 7: Orchestrator 수용 후 commit** (Orchestrator 수행): `feat(runtime): 디스패치 저장소 기록 API 추가`

**필수 관련 검사 (Tester mode: task)**

| 검사 | 이유 |
|---|---|
| `node --test tests/node/role-dispatch-store.test.mjs` | 직접 변경 (R6, R7, R8) |
| `node --test tests/node/role-routing-dispatch.test.mjs` | prune 호출자 회귀 (`role-routing.mjs:549`) |
| `node --test tests/node/dispatch-lease-v2.test.mjs` | lease store 호환 (AC9) |
| `node --test tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs` | 사본, 모듈 inventory, 런타임 해시 pin |
| `node --test tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` | 재생성된 golden과 manifest |
| `cmp lib/runtime/role-dispatch-store.mjs shared/skill/runtime/role-dispatch-store.mjs`, `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest` | AC10 일치 |

Holds: 없음. T1은 기존 판정을 바꾸지 않고, prune의 추가 삭제만 동작 변화로 생깁니다.

---

### Task T2: 같은 저장소 범위 판정, 예약 시 기록, 지침과 pin

**Goal:** spec 5.4, 5.6, 5.9를 구현합니다.
- 현재 저장소를 계산합니다.
- `workflowLeases`로 중복 검사, 최종 리뷰 검사, `unobservedNative`를 판정합니다.
- allow로 예약할 때는 기록을 쓴 뒤 lease를 만듭니다.
- 지침 문장 RP-715를 고치고 RP-1007을 추가합니다.

**Predecessors:** T1 (수용과 commit 완료. `writeRepositoryRecord`, `readRepositoryRecord`, `removeRepositoryRecord`, `sameRepositoryLease`를 사용)

**Criteria:** AC1, AC2, AC3, AC4(예약 시 기록 존재와 부재), AC5, AC6, AC7, AC8, AC9(cancel), AC10(사본, RP-715/RP-1007, golden, manifest)

**Files:**
- 변경: `lib/runtime/role-routing.mjs`
  - import `:12`에 4개 함수를 추가합니다.
  - `:475` 직후에 `target`과 `repository`를 계산합니다. `:478`은 그 `target`을 다시 씁니다.
  - `:560` 뒤에서 `records`와 `workflowLeases`를 만듭니다.
  - `:561-578`의 호출 위치를 spec 5.6 표대로 바꿉니다.
  - `:618`을 기록 쓰기 → `createLease`, 실패 시 정리 순서로 바꿉니다.
  - `:534`, `:567`, `:587`, `:638`은 변경 없음입니다(spec S2, J7).
- 변경: `shared/skill/runtime/role-routing.mjs` (복사)
- 변경: `shared/skill/references/coordination-common.md:114` (문장 하나 교체, `unobservedNative ...` 문장 뒤에 RP-1007 문장 추가. 문구는 spec 5.9와 똑같이)
- 변경: `tests/node/fixtures/rule-pins.json`
  - RP-715 `text` 수정(`origin` 유지)
  - RP-1007 추가: `category: role-boundary`, `doc: coordination`, `platforms: [claude, codex, gemini, grok]`, `origin: ["tests/node/role-routing-dispatch.test.mjs"]`
- 변경: `tests/node/role-routing-dispatch.test.mjs`
  - `leaseCount`(`:32`)는 `.json`으로 끝나고 `.`으로 시작하지 않으며 `.heartbeat.json`이 아닌 파일만 셉니다.
  - 아래 테스트와 helper를 추가합니다.
- 변경: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` (재생성)
- 변경: `tests/node/runtime-versions.test.mjs` (`previousRuntimeHash`는 T1 commit의 `baselineHash` 값, `baselineHash`는 T2 적용 후 계산값)
- 변경 없음: `lib/runtime/role-dispatch-policy.mjs`(J9), `role-bridge.mjs`, `native-host-service.mjs`, `role-supervisor.mjs`, `lib/installer/role-routing.mjs`, `lib/watch/*`, `lib/tui/*`, `tests/node/role-fixtures.mjs`, `docs/harness-operation*.md` (이유는 spec 6절 그대로)

**Interfaces (Consumes):** T1의 4개 함수 (시그니처는 T1 Interfaces). Produces: 없음. 출력 필드의 모양은 그대로입니다.

**구현 요점 (spec 5.4, 5.6에서 확정)**
- 현재 저장소: `const target=typeof context.cwd==='string'?await resolveWorktree(context.cwd).catch(()=>null):null; const repository=target?.gitCommonDir??null;` (lock 밖에서 한 번)
- 기록 읽기: `workflowId===context.workflowId`인 lease만 `readRepositoryRecord`로 읽어 `Map<dispatchId, record|null>`에 넣습니다.
- `workflowLeases = leases.filter(l => l.workflowId===context.workflowId && sameRepositoryLease({lease:l, record:records.get(l.dispatchId)??null, repository}))`
- 판정
  - `unobservedNative`는 `workflowLeases`에서 고릅니다.
  - `finalTesterCheckOf({leases: workflowLeases, workflowId})`
  - `unobservedReviewerCauses(workflowLeases, ...)`
  - `matchesTaskRole`는 `workflowLeases` 중 진행 중인 lease에서 task와 role만 비교합니다.
  - requestId 비교는 `workflowLeases`에서 합니다.
- 예약
  - `repository!==null`이면 `await writeRepositoryRecord(anchorHome, dispatchId, {repository})`를 호출합니다.
  - 그다음 `createLease`를 try로 감쌉니다. catch에서는 `await removeRepositoryRecord(anchorHome, dispatchId).catch(()=>{})`를 호출하고 원래 예외를 다시 던집니다.
  - 그 뒤 처리는 기존 `:628-633`의 classify가 맡습니다.

**R9 실패 위치 확인 (spec B3 해소)**
- routing lock은 `<anchor home>/arc-role-platform-routing.lock`(`role-routing.mjs:146`)으로, `arc-role-dispatch` 밖에 있습니다.
- `ensureDispatchDirectory`는 권한을 좁히기만 합니다(`role-dispatch-store.mjs:96`). 그래서 0500 디렉터리는 그대로 남습니다.
- 따라서 실패는 `.repo.tmp`를 `wx`로 여는 시점에 EACCES로 납니다. 이 오류는 `host_sandbox_blocked`로 분류됩니다.
- 다른 실패 유도 방법은 필요 없습니다.

**Consumers that pin this change (lookup evidence):**
- `shared/skill/runtime/role-routing.mjs`: 사본 (`runtime-assets.test.mjs:13`, `:42`)
- `runtime-versions.test.mjs`: `:24` 모듈 목록, `:10-11` 런타임 해시 pin
- golden과 MANIFEST(위 Grep count)
- `tests/node/fixtures/rule-pins.json`과 `shared/skill/references/coordination-common.md`: RP-715 문장이 나오는 파일은 이 둘과 spec뿐입니다(Grep)
- `rule-pins.test.mjs`: pin과 플랫폼 지침
- `role-bridge-run`, `role-bridge-resume`, `role-routing-anchor`, `dispatch-lease-v2`: 회귀 consumer (spec 6절)

**테스트 공통 helper** (`role-routing-dispatch.test.mjs`, 새 테스트 블록 위)
- `secondRepository(f)`
  - `path.join(f.base,'repo-b')`를 만들고 `git init -q`를 실행합니다.
  - `git -c user.name=arc -c user.email=arc@example.invalid commit --allow-empty -qm init`을 실행합니다.
  - `{cwd, gitCommonDir: (await resolveWorktree(cwd)).gitCommonDir}`를 돌려줍니다.
- 저장소 A의 값은 `(await resolveWorktree(f.cwd)).gitCommonDir`입니다.
- `recordOf(f, id)`: `JSON.parse` of `<dispatchDirectory(f.claudeHome)>/<id>.repository`
- `countSuffix(f, suffix)`: `readdir`에서 해당 suffix로 끝나고 `.`으로 시작하지 않는 파일 수
- import 추가: `writeRepositoryRecord` (`:11`)
- `seedLease`는 `finalGateFixture`(`:691`)가 돌려주는 helper입니다. `capacityLease`(`:670`)는 `...extra`가 마지막이라 `requestId`, `taskId`, `resultPath`를 덮어쓸 수 있습니다.

- [ ] **Step 1: 실패하는 테스트 작성 (RED 대상)**
  - `repository scope R1 requestId reuse in another repository is allowed for native and bridge, live or terminal` (AC1, AC4)
    - 설정: `roles:{arc_tester:'codex'}`, `okClis`
    - 대상 role 쌍은 두 개입니다: native `{role:'arc_planner'}`, bridge `{role:'arc_tester', mode:'task'}`.
    - 진행 중 사례: A에서 `requestId:'live-<role>'`로 allow합니다. 같은 requestId와 다른 taskId로 B에서 요청하면 allow입니다.
    - 종료 사례: A에서 `requestId:'done-<role>'`로 allow하고, `writeLease`로 completed로 바꿉니다. 그 뒤 B에서 같은 requestId로 요청하면 allow입니다.
    - allow마다 `recordOf(f, id).repository`가 요청한 쪽 저장소의 `gitCommonDir`입니다.
  - `repository scope R2 live task-role in another repository does not deny` (AC2)
    - A에서 `{role:'arc_planner', requestId:'r2-a', taskId:'T-R2'}`로 allow합니다.
    - B에서 `{role:'arc_planner', requestId:'r2-b', taskId:'T-R2'}`로 요청하면 allow입니다.
  - `repository scope R3 final review gate counts only same-repository leases` (AC3)
    - `finalGateFixture`를 씁니다.
    - (a) A에 `seedLease({dispatchId:'a-impl', ...planImplementer})`를 두고 `writeRepositoryRecord(f.claudeHome,'a-impl',{repository:A})`로 기록합니다. B에서 `prepare(f, request('arc_reviewer'), {now: finalGateNow, context: f.context({cwd:B})})` → allow이고 `finalTesterCheck.required === false`입니다.
    - (b) B에 `seedLease({dispatchId:'b-final', createdAt: gateTime(-8), updatedAt: gateTime(-7)})`와 B 기록을 둡니다. A에서 reviewer를 요청하면 hold이고, codes는 `['final_tester_required']`입니다.
  - `repository scope R4 unobservedNative lists only same-repository leases` (AC3)
    - A에 `seedLease({dispatchId:'a-res', role:'arc_planner', gate:null, state:'reserved', started:false, taskId:'T-R4'})`와 A 기록을 둡니다.
    - B에서 `{role:'arc_planner', requestId:'r4-b', taskId:'T-R4'}`로 요청하면 allow입니다. `unobservedNative`는 `[]`이고, codes에 `prior_native_lease_unobserved`가 없습니다.
  - `repository scope R5 legacy bridge lease with a foreign resultPath is separated` (AC6)
    - 기록 없이 `seedLease({dispatchId:'legacy-b', route:'bridge', gate:null, role:'arc_scouter', requestId:'legacy-req', resultPath: path.join(B,'arc','workflows','wf-1','dispatches','legacy-b','result.md')})`를 둡니다.
    - A에서 `request('arc_planner',{requestId:'legacy-req'})`로 요청하면 allow입니다.
  - `repository scope R9 record is written and a failed record write holds without new files` (AC4, AC5)
    - `skipRoot(t)`를 호출합니다.
    - A에서 `arc_planner`로 allow하면 `recordOf`가 `{version:1, dispatchId, repository:A}`와 deepEqual이고, mode는 0600입니다.
    - `chmod(dispatchDirectory, 0o500)` 뒤 `.json` 수와 `.repository` 수를 기록합니다.
    - 다시 `arc_planner`(새 requestId와 taskId)로 요청하면 결과는 hold, codes는 `['host_sandbox_blocked']`, `dispatchId === null`입니다. 두 수는 그대로입니다.
    - `finally`에서 권한을 0o700으로 되돌립니다.
- [ ] **Step 2: 회귀 가드와 Review Focus 테스트 작성 (변경 전후 모두 PASS)**
  - `repository scope G1 linked worktree shares the repository` (AC7)
    - `git -C <A> worktree add -q <base>/a-wt -b wt`
    - A에서 `{arc_planner, requestId:'g1', taskId:'T-G1'}`로 allow합니다.
    - a-wt에서 같은 requestId와 다른 taskId로 요청하면 deny이고, codes는 `['duplicate_dispatch']`입니다.
    - a-wt에서 새 requestId와 `T-G1`으로 요청해도 deny입니다.
  - `repository scope G2 legacy native lease without record still denies and can be cancelled` (AC6, AC9)
    - 기록 없이 `seedLease({dispatchId:'legacy-n', role:'arc_planner', gate:null, state:'reserved', started:false, requestId:'legacy-n-req'})`를 둡니다.
    - A와 B에서 각각 같은 requestId로 요청하면 deny이고, codes 첫 항목은 `duplicate_dispatch`입니다.
    - `cancelRoleDispatch({context:f.context(), dispatchId:'legacy-n'})`의 decision은 `'allow'`입니다.
  - `repository scope G3 non-Git cwd keeps workflow-wide duplicate check and writes no record` (AC8)
    - `cwd = path.join(f.base,'plain')`을 mkdir합니다.
    - 그 cwd에서 `{arc_planner, requestId:'g3'}`로 두 번 요청하면 첫 번째는 allow, 두 번째는 deny입니다.
    - `countSuffix(f,'.repository') === 0`
  - `repository scope symlinked cwd resolves to the target repository` (AC1, AC4, Review Focus 1)
    - `fs.symlink(f.cwd, <base>/link-a)`를 만듭니다.
    - A에서 `{arc_planner, requestId:'sym-a', taskId:'T-SYM-A'}`로, B에서 `{arc_planner, requestId:'sym-b', taskId:'T-SYM-B'}`로 각각 allow합니다.
    - link-a에서 `requestId:'sym-a'`(새 taskId)로 요청하면 deny이고, codes는 `['duplicate_dispatch']`입니다.
    - link-a에서 `requestId:'sym-b'`(새 taskId)로 요청하면 allow이고, 그 기록의 `repository`는 A의 `gitCommonDir`입니다.
  - `repository scope corrupted record falls back to legacy rules` (AC6, Review Focus 2)
    - B에서 `{arc_planner, requestId:'corrupt'}`로 allow한 뒤, 그 `<dispatchId>.repository`에 `'{'`를 씁니다.
    - A에서 같은 requestId로 요청하면 deny이고, codes는 `['duplicate_dispatch']`입니다. `activation_unverified`는 나오지 않습니다.
  - G4: 기존 테스트(`duplicate requestId and duplicate non-terminal task-role are denied` `:630`, `duplicate requestId and task-role duplication stay per workflow` `:1977`, `final gate AC-A8 ...` `:934`, `EACCES on dispatch directory or lock maps to host_sandbox_blocked` `:1201`, 그리고 `leaseCount` 단언 전부)를 수정하지 않고 유지합니다.
- [ ] **Step 3: RED 확인**
  - `node --test --test-name-pattern="repository scope" tests/node/role-routing-dispatch.test.mjs`
  - Expected
    - R1–R5, R9, symlink는 FAIL입니다. R1–R5와 symlink는 `duplicate_dispatch` 또는 `final_tester_required` 때문에, R9는 `.repository`가 없어 ENOENT로 실패합니다.
    - G1–G3, corrupted 테스트는 PASS입니다.
- [ ] **Step 4: 구현** (`lib/runtime/role-routing.mjs`, 위 구현 요점대로). `leaseCount`도 수정합니다.
- [ ] **Step 5: 지침과 pin 수정** (`coordination-common.md:114`, `rule-pins.json`. 문구는 spec 5.9와 byte 단위로 같게)
- [ ] **Step 6: GREEN 확인**
  - `node --test tests/node/role-routing-dispatch.test.mjs` → PASS (새 테스트와 기존 테스트 전부)
  - `node --test tests/node/rule-pins.test.mjs` → PASS
- [ ] **Step 7: 사본과 생성물 재생성**
  - `node scripts/update-runtime-assets.mjs`
  - `node tests/node/fixtures/installed-layout.mjs --write`
  - `node scripts/update-manifest.mjs`
  - `tests/node/runtime-versions.test.mjs`의 `previousRuntimeHash`를 T1 commit의 `baselineHash` 값으로, `baselineHash`를 T2 적용 후 계산값으로 바꿉니다.
- [ ] **Step 8: 필수 관련 검사** (아래 표 전부 PASS)
- [ ] **Step 9: Orchestrator 수용 후 commit** (Orchestrator 수행): `fix(runtime): 디스패치 중복·최종 리뷰 판정을 같은 저장소로 한정`

**필수 관련 검사 (Tester mode: task)**

| 검사 | 이유 |
|---|---|
| `node --test tests/node/role-routing-dispatch.test.mjs` | 직접 변경 (R1–R5, R9, G1–G4, Review Focus 1–2) |
| `node --test tests/node/role-dispatch-store.test.mjs` | T1 API consumer 회귀 |
| `node --test tests/node/role-bridge-run.test.mjs tests/node/role-bridge-resume.test.mjs` | observe와 resume 호환 (AC9). `role-bridge-resume`의 AC-B2 사례 하나는 실제 `ps`가 필요합니다. sandbox에서 skip되면 그 사실과 사유를 보고하고 미검증으로 남깁니다. |
| `node --test tests/node/dispatch-lease-v2.test.mjs tests/node/role-routing-anchor.test.mjs` | 기존 v1–4 lease와 anchor 호환 (AC9, spec 5.8) |
| `node --test tests/node/rule-pins.test.mjs tests/node/parity-check.test.mjs` | RP-715과 RP-1007이 모든 플랫폼에 나오는지, payload parity (AC10) |
| `node --test tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs` | 사본과 모듈 inventory consumer |
| `node --test tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` | 재생성 결과 |
| `cmp lib/runtime/role-routing.mjs shared/skill/runtime/role-routing.mjs`, `cmp lib/runtime/role-dispatch-store.mjs shared/skill/runtime/role-dispatch-store.mjs`, `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `npm run check:role-policy` | AC10 일치 |

Holds: T1 수용과 commit 전에는 시작하지 않습니다. `role-bridge-resume`의 `ps` 사례가 skip되면 Orchestrator가 수용 판단에 그 사실을 적습니다.

---

## 최종 검증

**결합 관련 테스트 (출처 task)**
- `tests/node/role-dispatch-store.test.mjs` (T1, T2)
- `tests/node/role-routing-dispatch.test.mjs` (T1, T2)
- `tests/node/dispatch-lease-v2.test.mjs` (T1, T2)
- `tests/node/runtime-assets.test.mjs`, `tests/node/runtime-versions.test.mjs` (T1, T2)
- `tests/node/installed-layout-golden.test.mjs`, `tests/node/manifest.test.mjs` (T1, T2)
- `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs` (T2)
- `tests/node/role-routing-anchor.test.mjs` (T2)
- `tests/node/rule-pins.test.mjs`, `tests/node/parity-check.test.mjs` (T2)

**계약 검사와 check script**
- `npm run check:manifest`
- `npm run check:role-policy`
- `node scripts/update-runtime-assets.mjs --check`
- `cmp` 2건: `role-dispatch-store.mjs`, `role-routing.mjs`의 lib와 shared 사본
- 위 목록의 `rule-pins`, `parity-check`, `installed-layout-golden`, `manifest` 테스트

**task 사이 파일 겹침 (재확인 필요)**
- `shared/skill/runtime/role-dispatch-store.mjs`: T1이 만들고 T2에서 cmp로 다시 확인합니다.
- `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`: T1과 T2 모두 재생성합니다. 최종 상태는 T2 재생성 결과여야 합니다.
- `tests/node/role-dispatch-store.test.mjs`: T1이 변경하고 T2가 실행합니다.
- `tests/node/runtime-versions.test.mjs`: T1과 T2가 모두 해시 pin을 갱신합니다. 최종 값은 T2 적용 후 계산값입니다.

**최종 동작 검사:** 없음. 사유:
- 변경된 표면은 `prepare-dispatch`의 판정 의미입니다. 이를 실제 CLI로 재현하려면 활성화된 multi-home 설치, limits, fake 플랫폼 CLI가 필요하고, 이것들은 테스트 fixture(`createRoutingFixture`)만 만듭니다. Tester는 이런 환경을 설치하거나 구성하지 않습니다.
- CLI 출력 모양은 바뀌지 않으며 기존 테스트(`prepare-dispatch CLI reports unobservedNative as an array`)가 확인합니다.
- 의미 변화는 R1–R9와 G1–G4가 `prepareRoleDispatch`로 직접 확인합니다.

**잠정 trigger 판단**
- (1) 공유 모듈: 해당
  - `role-dispatch-store.mjs`는 routing, bridge, supervisor, installer, watch가 import합니다.
  - `role-routing.mjs`는 CLI와 bridge 경로에서 씁니다.
  - 둘 다 `shared/skill/runtime` 사본, golden, manifest가 있습니다.
  - `coordination-common.md`는 네 플랫폼 지침이 불러옵니다.
  - 대체 검사: 세 파일의 역의존을 import, path 문자열, 사본, 생성물까지 추적하고, 닿는 테스트를 실행합니다.
- (2) 통합된 변경: 잠정 해당 없음. 브랜치 기준은 c983c735이고, 계획상 merge, rebase, cherry-pick이 없습니다. Orchestrator가 통합 이력을 인용해 확정합니다.
- (3) 의존성, 런타임, 빌드·테스트 설정: 해당 없음. `package.json`, lockfile, 설정 변경이 없습니다.
- (4) 공개 인터페이스: 해당 없음. export는 추가만 하고 삭제, 이름 변경, 시그니처 변경은 없습니다. CLI 입력 키와 출력 필드도 그대로이고, 이름이 바뀌거나 지워지는 테스트나 파일도 없습니다.

**전체 회귀:** 사용자가 요청하지 않았으므로 이 계획은 전체 회귀 명령을 정하지 않습니다. final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻습니다.

**최종 Reviewer:** T1과 T2가 모두 수용되고 필수 Tester와 final-mode Tester 작업이 끝난 뒤, 독립 Reviewer 1회가 전체 변경(base `c983c735`..HEAD)을 검토합니다. 중점은 Review Focus 1–5(특히 5: `createLease` 실패 정리 분기)와 spec 6절의 "변경 없음" 파일이 실제로 바뀌지 않았는지입니다. 최종 Reviewer 지적은 Implementer → Reviewer 재확인으로 처리합니다.

## spec 대응표

| spec 항목 | 위치 |
|---|---|
| 5.1, 5.5 / AC6, AC8 | T1 R8, T2 R5, G2, G3, symlink |
| 5.2, 5.3 / AC4 | T1 R6, T2 R1, R9 |
| 5.4 / AC4, AC5 | T2 R9, 구현 요점 |
| 5.6 / AC1, AC2, AC3, AC7 | T2 R1–R4, G1, G4 |
| 5.7 / AC9 | T1 R7, T2 G2, bridge 회귀 테스트 |
| 5.8 / AC9 | dispatch-lease-v2, role-routing-anchor, role-bridge-* |
| 5.9 / AC10 | T2 Step 5, rule-pins |
| 6절 사본, golden, manifest / AC10 | T1·T2 재생성 단계, 최종 계약 검사 |
| S5 | 최종 Reviewer (Review Focus 5) |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | 두 task로 나눕니다: T1 store API와 prune, T2 routing·지침·pin | T1은 혼자서도 테스트하고 수용할 수 있습니다(prune 동작 포함). golden과 manifest는 각 task에서 재생성합니다. |
| PJ2 | 지침 문장과 pin을 routing과 같은 task(T2)에 둡니다 | 문장이 설명하는 동작과 같은 commit에 있어야 지침이 실제 동작보다 앞서지 않습니다. |
| PJ3 | 사본은 `node scripts/update-runtime-assets.mjs`로 복사하고 `--check`와 `cmp`로 확인합니다 | 저장소의 기존 생성 경로입니다(`runtime-assets.test.mjs:39-42`). |
| PJ4 | `runtime-assets`, `runtime-versions` 테스트를 관련 검사에 추가합니다 | 바뀌는 두 모듈을 inventory로 고정하는 consumer입니다(`:13`, `:24`). |
| PJ5 | `readRepositoryRecord`는 경로를 try 밖에서 계산합니다 | spec 5.3이 "잘못된 dispatchId는 던짐"으로 정했습니다. |
| PJ6 | R1에서 진행 중과 종료 사례에 서로 다른 requestId를 씁니다. native는 `arc_planner`(claude host), bridge는 `arc_tester`(codex, mode task)입니다 | B에 자기 lease가 생기면 같은 requestId를 다시 쓸 수 없기 때문입니다. |
| PJ7 | G2에서 저장소 B의 요청도 deny인지 확인합니다 | spec 5.5 규칙 4(모르면 같은 저장소)를 직접 확인하는 사례입니다. |
| PJ8 | R9는 native `arc_planner`를 쓰고, 다른 실패 유도 방법은 두지 않습니다 | bridge의 home 쓰기 probe가 끼어들지 않게 하려는 것입니다. lock은 디렉터리 밖에 있습니다(B3 해소 근거). |
| PJ9 | Review Focus에서 테스트를 추가합니다: symlink cwd, 손상 기록, `.git2` 접두어, 기록이 `resultPath`보다 우선, 4097자 경로 | spec이 정한 규칙의 경계 입력을 고정합니다. 동작은 spec 그대로입니다. |
| PJ10 | 새 테스트 이름 앞에 `repository scope`를 붙이고, B 저장소 commit에는 `-c user.name/-c user.email`을 씁니다 | name-pattern으로 골라 실행하기 쉽고, 전역 git 설정에 의존하지 않습니다. |
| PJ11 | 최종 동작 검사는 없음으로 둡니다 | 위 최종 검증의 사유를 따릅니다. |

## 개정 이력

| 버전 | 날짜 | 분류 | 내용 | 승인 |
|---|---|---|---|---|
| v2 | 2026-12-11 | contract | T1과 T2의 변경 파일에 `tests/node/runtime-versions.test.mjs` 해시 pin 갱신을 추가했습니다. T1 Implementer가 pin 실패를 보고했고, 직전 commit c983c735도 이 pin을 갱신하지 않았습니다. 영향 task: T1, T2 | `user:plan-revision-v2-2026-12-11` |
| v3 | 2026-12-11 | contract | Review Focus 1과 symlink 테스트를 "symlink cwd는 가리키는 저장소로 인식"으로 바꿨습니다(spec v2). 이 테스트는 변경 전에는 `sym-b` 요청이 deny되어 실패하므로 RED 대상입니다. 영향 task: T2 | `user:spec-plan-revision-symlink-2026-12-11` |
