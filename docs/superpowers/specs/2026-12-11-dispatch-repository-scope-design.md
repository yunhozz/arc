# 디스패치 중복 검사의 저장소 범위 지정 설계

- 날짜: 2026-12-11
- 깊이: L6 Architectural (A2: 디스패치 저장소에 새 기록 형식 `<dispatchId>.repository` 추가)
- 기준: 브랜치 `fix/request-id-workflow-scope`, HEAD `c983c73579ac3f0e176f36e9a88ae071aecef659`
- 계획 문서: `docs/superpowers/plans/2026-12-11-dispatch-repository-scope.md` (Planner 작성 예정)

## 1. 배경과 목적

`prepare-dispatch`는 디스패치 lease를 anchor home의 폴더 `<anchor home>/arc-role-dispatch/` 하나에 모읍니다. 저장소와 상관없이 모두 이 폴더에 들어갑니다. lease에는 `workflowId`는 있지만 저장소 정보가 없습니다(`lib/runtime/role-dispatch-store.mjs:13`). 이전 작업(c983c735)은 `requestId` 중복 검사를 같은 workflow로 한정했습니다. 그래도 서로 다른 저장소가 같은 workflow 이름을 쓰면 다른 저장소의 lease 때문에 `duplicate_dispatch`로 거절됩니다. 같은 원인으로 최종 리뷰 gate도 다른 저장소의 lease를 섞어 봅니다. 그래서 gate가 잘못 걸리거나 잘못 풀릴 수 있습니다. 이 사례는 실제로 생깁니다. 이 기계의 시작된 bridge lease를 보면 workflow 이름 87개 중 7개가 두 개 이상의 저장소에서 쓰였습니다.

목적: 저장소가 다르면 이런 판정이 서로 영향을 주지 않게 합니다. 같은 저장소의 보호와 기존 lease의 동작은 그대로 둡니다.

## 2. 목표, 비목표, 반목표

- 목표
  - G-1: 다른 저장소의 lease는 workflowId가 같아도 `duplicate_dispatch`를 만들지 않습니다. native와 bridge, 진행 중과 종료를 모두 포함합니다.
  - G-2: 최종 리뷰 검사와 `unobservedNative`도 같은 저장소의 lease만 봅니다. 최종 리뷰 검사는 `final_tester_required`, `final_review_dispatch_active`, `finalTesterCheck`, `prior_native_lease_unobserved`입니다.
  - G-3: 같은 저장소와 같은 workflow 안의 기존 보호는 모두 유지합니다. 한 저장소의 linked worktree들은 같은 저장소로 봅니다.
  - G-4: 업데이트 전에 저장된 lease(version 1–4)는 지금처럼 읽히고 동작합니다.
- 비목표
  - 이미 저장된 lease를 이전(migration)하지 않습니다.
  - 동시 실행 수 제한(capacity)의 범위는 바꾸지 않습니다.
  - dispatchId로 lease 하나를 지정하는 검사(run-dispatch, observe, cancel, resume, 호스트 서비스)는 바꾸지 않습니다.
- 반목표
  - lease JSON 형식이나 version을 바꿔서, 예전 runtime이 저장소 전체를 읽지 못하게 만드는 것.
  - 저장소를 모르는 경우에 보호를 잃는 것.

## 3. 용어

- **저장소(repository)**: `git rev-parse --path-format=absolute --git-common-dir`의 절대 경로. 코드에서는 `resolveWorktree(cwd).gitCommonDir`입니다(`lib/runtime/role-observe.mjs:277`, `lib/runtime/scope.mjs:26`).
  - linked worktree는 주 저장소와 값이 같습니다.
  - 따로 clone한 폴더는 값이 다릅니다.
- **현재 저장소**: `prepare-dispatch` 요청의 `context.cwd`로 구한 저장소. 구할 수 없으면 `null`입니다.
  - cwd가 Git 저장소가 아니거나 HEAD가 없으면 구할 수 없습니다.
  - cwd가 symlink를 거치면 Git이 돌려준 실제 루트로 확인하므로, 가리키는 저장소로 인식합니다(`role-observe.mjs:278-280`).
- **같은 workflow 목록**: `workflowId`가 요청과 같고, 5.5의 판정에서 같은 저장소로 나온 lease 목록.

## 4. 현재 동작 (HEAD 기준)

- 중복 검사(`lib/runtime/role-routing.mjs:577-584`)는 아래 두 조건 중 하나면 `duplicate_dispatch`로 deny합니다.
  - `workflowId`와 `requestId`가 같은 lease가 있습니다.
  - 진행 중인 lease 중 workflow, task, role이 같은 것이 있습니다.
- `unobservedNative`(`:561-565`), `finalTesterCheckOf`(`:368-421`, 호출 `:569`), `unobservedReviewerCauses`(`:437-442`, 호출 `:573`)는 `workflowId`로만 거릅니다.
- capacity는 home 전체의 진행 중 lease를 셉니다(`:567`, `:587`).
- `.worktree` 기록은 bridge의 start와 resume에서만 씁니다(`lib/runtime/role-bridge.mjs:105`, `:301`). worktree가 나중에 지워질 수 있습니다.
- 시작된 bridge lease의 `resultPath`는 `<gitCommonDir>/arc/workflows/<workflowId>/dispatches/<dispatchId>/` 아래에 있습니다(`lib/runtime/role-supervisor.mjs:433-435`). 위치는 segment가 0이면 `result.md`, 1 이상이면 `segments/<n>/result.md`입니다. native lease는 `null`입니다.
  - supervisor가 실패로 기록할 때 `resultPath`가 `null`이 될 수 있습니다(`role-supervisor.mjs:599`).
- `listLeases`는 이름이 `.json`으로 끝나는 파일만 읽습니다. 하나라도 잘못되면 예외를 던집니다(`role-dispatch-store.mjs:126-134`).

## 5. 설계

### 5.1 저장소 identity

- 비교 값은 `gitCommonDir` 문자열이고, 정확히 같아야 같은 저장소입니다. Git이 돌려준 값 외의 정규화는 하지 않습니다.
- 예시
  - `/work/a`와 그 linked worktree `/work/a-wt`는 둘 다 `/work/a/.git`이므로 같은 저장소입니다.
  - `/work/b`는 `/work/b/.git`이므로 다른 저장소입니다.

### 5.2 `.repository` 기록 형식과 검증

- 경로: `<anchor home>/arc-role-dispatch/<dispatchId>.repository`
- 내용: `JSON.stringify({version: 1, dispatchId, repository}) + "\n"`. 들여쓰기는 없고, 키 순서는 이와 같습니다.
  - 예: `{"version":1,"dispatchId":"<uuid>","repository":"/work/a/.git"}`
- 권한: 파일 0600. 디렉터리는 `ensureDispatchDirectory`의 기존 규칙(0700)을 따릅니다.
- 유효 조건(모두 만족해야 함)
  - JSON 객체이고, 키가 정확히 `version`, `dispatchId`, `repository` 세 개입니다.
  - `version === 1`입니다.
  - `dispatchId`가 읽으려는 ID와 같습니다.
  - `repository`는 아래를 모두 만족하는 문자열입니다.
    - 절대 경로이고, `path.normalize(repository) === repository`입니다.
    - 길이가 1–4096이고 `\0`이 없습니다.
- 파일 이름이 `.json`으로 끝나지 않으므로 `listLeases`, `pruneTerminalLeases`의 목록, watch(`lib/watch/dispatch.mjs:47`)가 모두 무시합니다. 예전 runtime도 무시합니다.

### 5.3 store API (`lib/runtime/role-dispatch-store.mjs`)

- `REPOSITORY_SUFFIX = '.repository'` (모듈 내부 상수)
- `writeRepositoryRecord(codexHome, dispatchId, {repository})`
  1. 5.2의 조건으로 값을 검증합니다. 실패하면 `Error('Invalid repository record')`를 던집니다.
  2. `ensureDispatchDirectory(codexHome)`를 호출합니다.
  3. 임시 파일 `.<dispatchId>.<uuid>.repo.tmp`를 `wx`, 0600으로 만들고 내용을 씁니다.
  4. `rename`으로 목표 파일과 바꿉니다. 실패하면 임시 파일을 지우고 다시 던집니다.
  - `writeWorktreeRecord`와 같은 방식입니다.
- `readRepositoryRecord(codexHome, dispatchId)`
  - 유효하면 레코드 객체를, 그 밖의 경우(파일 없음, 파싱 실패, 조건 불충족)는 `null`을 돌려줍니다. 예외를 던지지 않습니다.
  - 단, 잘못된 dispatchId 형식은 `sidecarPath`가 던지는 기존 동작을 그대로 따릅니다.
- `removeRepositoryRecord(codexHome, dispatchId)`
  - 파일을 지웁니다. 파일이 없으면(`ENOENT`) 무시하고, 다른 오류는 던집니다.
- `sameRepositoryLease({lease, record, repository})`: 5.5의 순수 함수입니다.
- `pruneTerminalLeases`: 함께 지우는 suffix 목록에 `REPOSITORY_SUFFIX`를 더합니다(5.7).

### 5.4 `prepareRoleDispatch` 흐름

1. **현재 저장소 계산**
   - 시점: `locateAnchorHome`가 성공한 직후, `planRef?.form==='documents'` 분기(`:477`)보다 앞. routing lock 밖에서 한 번만 계산합니다.
   - 방법: `const target = typeof context.cwd==='string' ? await resolveWorktree(context.cwd).catch(()=>null) : null; const repository = target?.gitCommonDir ?? null;`
   - `:478`의 같은 식은 이 `target`을 다시 씁니다. `:534`와 `:638`은 바꾸지 않습니다.
2. **같은 workflow 목록 구성** (lock 안, `:560`의 `listLeases` 직후)
   - `workflowId === context.workflowId`인 lease에 대해서만 `readRepositoryRecord`를 읽습니다.
   - `workflowLeases = leases.filter(l => l.workflowId === context.workflowId && sameRepositoryLease({lease: l, record: records.get(l.dispatchId) ?? null, repository}))`
3. **판정**: 5.6에 따라 목록을 바꿔 넘깁니다.
4. **예약** (allow 조건을 모두 통과한 뒤, `:608-618`)
   1. `dispatchId`를 생성합니다(기존).
   2. `repository !== null`이면 `writeRepositoryRecord(anchorHome, dispatchId, {repository})`를 호출합니다.
      - 예외가 나면 그대로 던집니다. 기존 catch(`:628-633`)가 `classify`로 분류합니다. EACCES/EPERM/EROFS는 `host_sandbox_blocked`, 그 밖은 `activation_unverified`입니다.
      - 결과는 hold이고 lease는 생기지 않습니다.
   3. `createLease(...)`를 호출합니다. lease 내용은 지금과 같고 version은 4입니다.
      - 예외가 나면 `removeRepositoryRecord(anchorHome, dispatchId).catch(()=>{})`로 기록을 지우고 원래 예외를 다시 던집니다. 이후 처리는 2.와 같습니다.
   - `repository === null`이면 기록을 쓰지 않습니다. 나머지는 지금과 같습니다.
5. 기록은 routing lock 안에서만 쓰고 지웁니다. prune도 lock 안에서 실행됩니다.

### 5.5 같은 저장소 판정 함수

`sameRepositoryLease({lease, record, repository})`는 아래 순서로 처음 맞는 규칙의 결과를 돌려줍니다.

1. `repository === null`(현재 저장소를 모름)이면 `true`입니다.
2. `record !== null`이면 `record.repository === repository`입니다.
3. `lease.resultPath`가 문자열이면, 다음으로 시작하는지를 돌려줍니다:
   `path.join(repository, 'arc', 'workflows', lease.workflowId, 'dispatches', lease.dispatchId) + path.sep`
4. 그 밖에는 `true`입니다.

예시 (현재 저장소 `/work/a/.git`, workflow `wf-1`, dispatch `d1`):

| 기록 | resultPath | 결과 |
|---|---|---|
| `/work/a/.git` | 무관 | true |
| `/work/b/.git` | 무관 | false |
| 없음 | `/work/a/.git/arc/workflows/wf-1/dispatches/d1/segments/2/result.md` | true |
| 없음 | `/work/b/.git/arc/workflows/wf-1/dispatches/d1/result.md` | false |
| 없음 | `null` (native 또는 시작 전) | true |

### 5.6 걸러진 목록을 받는 호출 위치 (`lib/runtime/role-routing.mjs`)

| 위치 | 지금 | 바뀐 뒤 |
|---|---|---|
| `:561` `unobservedNative` | `leases`를 workflowId로 거름 | `workflowLeases`에서 native, reserved, `nativeAgentId===null`인 것 |
| `:569` `finalTesterCheckOf` | `{leases, workflowId}` | `{leases: workflowLeases, workflowId}` (함수 본문은 변경 없음) |
| `:573` `unobservedReviewerCauses` | `(leases, workflowId, unobservedNative)` | `(workflowLeases, workflowId, unobservedNative)` (함수 본문은 변경 없음) |
| `:577` `matchesTaskRole` | `live`에서 workflow, task, role 비교 | `workflowLeases` 중 진행 중인 lease에서 task, role 비교 |
| `:578` `requestId` 재사용 | `leases`에서 workflow와 requestId 비교 | `workflowLeases`에서 requestId 비교 |
| `:567` `live` (capacity, `blockingDispatches`) | 전체 | 변경 없음 (J7) |

출력 필드의 모양은 바뀌지 않습니다. `unobservedNative`, `finalTesterCheck`, `reasons`에는 같은 저장소의 lease만 나옵니다.

### 5.7 기록의 수명과 prune

- 기록은 lease와 함께 남습니다. 취소, 종료, stale reserved 자동 취소, installer force-finish 때는 지우지 않습니다. 종료된 lease의 `requestId` 재사용 판정에 필요하기 때문입니다.
- `pruneTerminalLeases`가 종료 lease를 지울 때 `.heartbeat.json`, `.cancel`, `.worktree`와 함께 `.repository`도 지웁니다. 실패는 무시합니다(기존 방식).
- 다음 경우에는 lease 없는 기록이 남을 수 있지만 정리하지 않습니다(J8). 판정은 lease를 기준으로 하므로 이런 기록은 쓰이지 않습니다.
  - 기록을 쓴 뒤 `createLease` 실패와 정리 실패가 겹친 경우
  - process가 중단된 경우
  - 예전 runtime의 prune

### 5.8 호환성

- lease JSON의 키, version(1–4), 검증 규칙은 바뀌지 않습니다. 기존 lease는 observe, resume, cancel, cleanup, prune에서 지금처럼 동작하고 `activation_unverified` hold도 생기지 않습니다.
- 업데이트 전 lease는 기록이 없으므로 5.5의 3–4가 적용됩니다.
  - 다른 저장소의 `resultPath`가 있으면 바로 분리됩니다.
  - 나머지는 같은 저장소로 보고, 종료 후 30일(`LEASE_RETENTION_MS = 2592000000`)이 지나 prune될 때까지 지금처럼 막을 수 있습니다.
- runtime 버전 혼용과 rollback
  - `readActivation`이 참여하는 home들의 runtime hash가 같아야 하므로, 한 순간에 판정하는 runtime은 하나입니다.
  - 예전 runtime으로 되돌리면 `.repository`를 무시하고 지금처럼 동작합니다. 남은 기록은 다시 업데이트했을 때 그대로 쓰입니다.
- anchor 이동: 디스패치 기록은 이전 anchor에 남습니다(기존 동작). 기록도 lease와 같은 폴더에 있으므로 같이 남습니다.

### 5.9 지침 문장과 pin

- `shared/skill/references/coordination-common.md:114`의 문장 하나를 바꾸고 문장 하나를 더합니다.
  - 지금: ``Reuse of a `requestId` within the same workflow, or a non-terminal dispatch for the same workflow, task and role, is denied with `duplicate_dispatch`.``
  - 바뀐 뒤 (RP-715): ``Reuse of a `requestId` within the same workflow of the same repository, or a non-terminal dispatch for the same workflow, task and role in that repository, is denied with `duplicate_dispatch`.``
  - 같은 항목 끝, `unobservedNative ...` 문장 뒤에 추가 (RP-1007): ``The duplicate check, the final review checks and `unobservedNative` count only dispatches of the same workflow in the same repository: linked worktrees of one repository count as one repository, separate clones as different repositories, and a dispatch counts as the same repository whenever the repository of the request or of the dispatch cannot be determined.``
- `tests/node/fixtures/rule-pins.json`
  - RP-715: `text`를 바뀐 문장으로 고칩니다. `origin`은 유지합니다.
  - RP-1007을 새로 추가합니다. 마지막 번호가 RP-1006이므로 HEAD 기준 미사용 번호입니다.
    - `category`: `role-boundary`
    - `doc`: `coordination`
    - `platforms`: claude, codex, gemini, grok
    - `text`: 위 추가 문장
    - `origin`: `["tests/node/role-routing-dispatch.test.mjs"]` (기존 pin처럼 그 동작을 검사하는 테스트 파일)
  - RP-955(최종 리뷰 문장): 변경 없음. 추가 문장이 범위를 정합니다.

## 6. 파일·계약별 범위

| 파일 또는 계약 | 표시 |
|---|---|
| `lib/runtime/role-dispatch-store.mjs` | 변경 (5.3) |
| `shared/skill/runtime/role-dispatch-store.mjs` | 변경 (lib와 byte 단위로 동일하게 복사) |
| `lib/runtime/role-routing.mjs` | 변경 (5.4, 5.6) |
| `shared/skill/runtime/role-routing.mjs` | 변경 (lib와 byte 단위로 동일하게 복사) |
| `shared/skill/references/coordination-common.md` | 변경 (5.9) |
| `tests/node/fixtures/rule-pins.json` | 변경 (RP-715 수정, RP-1007 추가) |
| `tests/node/role-routing-dispatch.test.mjs` | 변경 (8절 사례 추가. `leaseCount`(`:32`)는 `.`으로 시작하지 않고 `.heartbeat.json`이 아닌 `.json` 파일만 세도록 수정) |
| `tests/node/role-dispatch-store.test.mjs` | 변경 (8절 저장소 사례 추가) |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 (`node tests/node/fixtures/installed-layout.mjs --write`로 재생성) |
| `MANIFEST.sha256` | 변경 (`node scripts/update-manifest.mjs`로 재생성) |
| `prepare-dispatch` 출력 계약(`unobservedNative`, `finalTesterCheck`, `reasons`) | 변경 (의미: 같은 저장소의 lease만 반영. 필드 모양은 변경 없음) |
| lease JSON 형식, version 1–4, `validateLease` | 변경 없음 (새 정보는 별도 파일) |
| `.worktree` 기록과 `worktreeWriters` | 변경 없음 (worktree 경로로 이미 구분) |
| `lib/runtime/role-bridge.mjs` | 변경 없음 (dispatchId로 lease 하나를 지정. UUID라 충돌 없음) |
| `lib/runtime/native-host-service.mjs` | 변경 없음 (같은 이유) |
| `lib/runtime/role-supervisor.mjs` | 변경 없음 (중복·gate 판정 없음) |
| `lib/runtime/role-dispatch-policy.mjs` | 변경 없음 (J9: releaseCondition 문구 유지) |
| `lib/runtime/role-observe.mjs`, `lib/runtime/scope.mjs` | 변경 없음 (`resolveWorktree`를 그대로 사용) |
| `lib/installer/role-routing.mjs` | 변경 없음 (lease 형식 동일. force-finish는 기록을 건드리지 않음) |
| `lib/watch/*`, `lib/tui/*` | 변경 없음 (`.json`만 읽음) |
| CLI 입력 키 | 변경 없음 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 없음 (중복 검사와 sidecar 목록 설명이 없음) |
| `tests/node/role-fixtures.mjs` | 변경 없음 (fixture 저장소에 첫 commit이 있음(`:162`). 두 번째 저장소와 linked worktree는 각 테스트에서 만듦) |
| `tests/node/role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `dispatch-lease-v2.test.mjs`, `role-routing-anchor.test.mjs` | 변경 없음 (회귀 확인용으로 실행만 함) |
| 설치된 `~/.claude` 등의 사본 | 변경 없음 (범위 밖) |

## 7. 수용 기준

- AC1: 다른 저장소에서 같은 workflowId와 같은 `requestId`로 만든 lease가 있어도 `prepare-dispatch`는 `duplicate_dispatch`를 내지 않습니다. 그 lease가 native든 bridge든, 진행 중이든 종료됐든 같습니다.
- AC2: 다른 저장소에 같은 workflow, task, role의 진행 중 lease가 있어도 `duplicate_dispatch`가 없습니다.
- AC3: 최종 리뷰 판정과 `unobservedNative`가 저장소별로 분리됩니다.
  - 저장소 A의 `Planned` Implementer lease는 저장소 B의 Reviewer 요청에 `final_tester_required`나 `final_review_dispatch_active`를 만들지 않습니다(`finalTesterCheck.required === false`).
  - B의 완료된 final Tester는 A의 Reviewer gate를 충족시키지 않습니다.
  - `unobservedNative`와 `prior_native_lease_unobserved`에는 같은 저장소의 dispatch만 나옵니다.
- AC4: allow로 예약된 lease마다, 현재 저장소를 알면 5.2 형식의 `.repository` 기록이 0600으로 생깁니다. 모르면 기록이 생기지 않습니다.
- AC5: 기록 쓰기가 실패하면 결과는 hold(`host_sandbox_blocked` 또는 `activation_unverified`)이고, lease와 기록이 모두 생기지 않습니다.
- AC6: 기록 없는 기존 lease는 5.5의 규칙대로 판정됩니다.
  - `resultPath`가 다른 저장소를 가리키면 분리됩니다.
  - `resultPath`가 `null`이거나 현재 저장소를 가리키면 지금처럼 deny합니다.
- AC7: 같은 저장소의 보호가 유지됩니다.
  - linked worktree를 포함해, 같은 저장소와 같은 workflow 안의 `requestId` 재사용(진행 중과 종료)은 `duplicate_dispatch`로 deny합니다.
  - 진행 중인 같은 task와 role도 deny합니다.
- AC8: 현재 저장소를 모르면(비 Git cwd) 판정이 이번 변경 전과 같습니다.
- AC9: 기존 v1–4 lease는 observe, resume, cancel, prune에서 지금처럼 동작합니다. prune은 종료 lease와 함께 그 `.repository`를 지웁니다. 진행 중이거나 보존 기간 안인 lease의 기록은 남깁니다.
- AC10: 일치 검사가 모두 통과합니다.
  - `lib/runtime`과 `shared/skill/runtime` 사본이 같습니다.
  - RP-715와 RP-1007이 모든 플랫폼 지침에 나옵니다.
  - golden과 `MANIFEST.sha256`이 재생성 결과와 같습니다.

## 8. 테스트

공통 준비: `createRoutingFixture`의 저장소(`f.cwd`)가 저장소 A입니다. 같은 `base` 아래에 `git init`과 빈 commit으로 저장소 B를 만듭니다. linked worktree는 `git -C <A> worktree add -q <base>/a-wt -b wt`로 만듭니다. B에서의 요청은 `f.context({cwd: B})`입니다.

RED (변경 전에는 실패해야 함):

| ID | 파일 | 사례 | AC |
|---|---|---|---|
| R1 | role-routing-dispatch | A에서 allow한 `requestId`를 B에서 같은 workflow로 요청하면 allow (native role 하나, bridge role 하나). A의 lease를 completed로 바꾼 뒤에도 allow | AC1, AC4 |
| R2 | role-routing-dispatch | A의 진행 중 task·role과 같은 task·role을 B에서 새 requestId로 요청하면 allow | AC2 |
| R3 | role-routing-dispatch | `createLease`와 `writeRepositoryRecord`로 A에 started·completed Planned Implementer lease를 둡니다. (a) B의 Reviewer는 allow이고 `finalTesterCheck.required === false`. (b) 그 상태에서 B에 completed final Tester lease를 더 둡니다. A의 Reviewer는 `final_tester_required` | AC3 |
| R4 | role-routing-dispatch | B에 A의 reserved native lease와 같은 task·role을 요청하면 `unobservedNative`가 비고 `prior_native_lease_unobserved`가 없음 | AC3 |
| R5 | role-routing-dispatch | 기록 없는 v4 bridge completed lease의 `resultPath`가 B의 `gitCommonDir` 아래에 있으면, A에서 같은 requestId 요청은 allow | AC6 |
| R6 | role-dispatch-store | `.repository`를 쓰고 읽음(0600, 정확한 bytes). 손상 사례는 모두 `null`: `{`, 추가 키, `version: 2`, 다른 dispatchId, 상대 경로, 정규화되지 않은 경로, `\0` 포함, 파일 없음. 잘못된 입력의 쓰기는 예외. `remove`는 파일이 없어도 무시 | AC4 |
| R7 | role-dispatch-store | 기록은 `listLeases`에 나오지 않음. prune 뒤 오래된 종료 lease의 `.repository`는 지워지고 진행 중 lease의 것은 남음 | AC9 |
| R8 | role-dispatch-store | `sameRepositoryLease`의 다섯 규칙. 5.5 예시 표의 다섯 행과 `repository === null` | AC6, AC8 |
| R9 | role-routing-dispatch | allow 뒤 `<dispatchId>.repository`가 A의 `gitCommonDir`을 가짐. 첫 prepare 뒤 dispatch 디렉터리를 0500으로 바꾸면 다음 prepare는 `host_sandbox_blocked` hold이고 `.json`, `.repository` 수가 그대로(root에서는 skip). 실패가 기록 쓰기에서 나는지 plan 단계에서 routing lock 파일 위치로 확인합니다 | AC4, AC5 |

회귀 가드 (변경 전후 모두 통과):

| ID | 파일 | 사례 | AC |
|---|---|---|---|
| G1 | role-routing-dispatch | A에서 allow한 requestId를 linked worktree에서 같은 workflow로 요청하면 deny `duplicate_dispatch`. 진행 중 같은 task·role도 deny | AC7 |
| G2 | role-routing-dispatch | 기록 없는 v4 lease(native reserved, `resultPath` `null`)와 같은 requestId는 deny. 그 lease의 cancel은 allow | AC6, AC9 |
| G3 | role-routing-dispatch | 비 Git cwd에서 두 번 요청하면 같은 requestId는 deny, 기록 파일 없음 | AC8 |
| G4 | role-routing-dispatch | 기존 `duplicate requestId and duplicate non-terminal task-role are denied` 등 기존 사례 유지. `leaseCount` 수정 후 기존 개수 단언이 그대로 통과 | AC7 |

집중 검사 (파일 단위로 실행):

- `role-routing-dispatch`, `role-dispatch-store`
- `role-bridge-run`, `role-bridge-resume`
- `dispatch-lease-v2`, `role-routing-anchor`
- `rule-pins`, `installed-layout-golden`, `manifest`, `parity-check` (모두 `tests/node/*.test.mjs`)

전체 회귀 명령은 plan에서 사용자에게 확인합니다.

## 9. 남는 한계

- 저장소 폴더를 옮기거나 이름을 바꾸면 `gitCommonDir`이 달라집니다. 이전 lease는 다른 저장소로 판정됩니다. 그 lease의 중복 보호와 최종 리뷰 근거가 빠지므로, 옮긴 뒤 진행 중인 workflow는 새 workflow로 시작해야 안전합니다.
- 업데이트 전 lease 중 저장소를 알 수 없는 것은 같은 저장소로 봅니다. 이런 lease가 다른 저장소의 요청을 막을 수 있습니다. 해당하는 lease는 아래와 같습니다.
  - native lease
  - 시작 전 bridge lease
  - `resultPath`가 `null`인 실패 bridge lease
  - 종료된 lease는 30일 뒤 prune되면 사라집니다. 그 전에는 새 requestId를 쓰면 피할 수 있습니다.
  - 진행 중인 lease는 끝나거나 취소될 때까지 남습니다.
- HEAD가 없는 저장소나 비 Git cwd에서는 현재 저장소를 알 수 없어 지금과 같이 동작합니다. symlink 경로는 가리키는 저장소로 판정합니다.
- 같은 저장소를 두 폴더에 따로 clone하면 서로 다른 저장소입니다(J2).
- anchor 디렉터리에 쓸 수 있는 child는 `.repository`를 위조할 수 있습니다. 이 위험은 `.worktree` 위조와 같은 수준입니다(`coordination-common.md:186`).

## 10. 결정 기록

| ID | 결정 | 선택 | 버린 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| U1 | 이번 범위 | 사용자 시작 확인("현재 브랜치"): 다른 저장소 사이의 중복·최종 리뷰 판정 분리. target은 현재 checkout | — | PR #105 브랜치에 이어서 구현 |
| J1 | 저장소 정보 저장 위치 | 별도 파일 `<dispatchId>.repository` | (1) lease version 5: 예전 runtime의 `validateLease`가 던져 그 home의 모든 판정이 `activation_unverified`가 됨. rollback하면 최장 30일 막힘. (2) 기존 `.worktree`를 prepare 때 기록: worktree가 지워지면 저장소를 알 수 없음. 시작하지 않고 취소된 bridge lease가 `worktreeWriters`의 종료 writer로 잡혀 범위 판정이 느슨해짐. (3) `claims`에 저장: supervisor가 종료 때 claims를 새로 만들어(`role-supervisor.mjs:36-76`, `:969`) 값이 사라짐. (4) workflowId에 저장소를 합침: 소유 검사, 표시, artifact 경로가 모두 바뀜 | lease 형식은 변경 없음. 새 기록은 A2 범위의 새 형식 |
| J2 | 저장소 identity | `gitCommonDir` 정확 일치 | 작업 폴더(`realpath`): linked worktree끼리 보호를 잃음. remote URL: 없을 수 있고 같은 remote의 다른 clone을 합침 | cooperative 상태(`scope.mjs:34`)와 같은 기준. 별도 clone은 다른 저장소 |
| J3 | 저장소를 모르는 lease | 같은 저장소로 봄 | 다른 저장소로 봄: 업데이트 전 lease의 보호를 잃음(C2, C3 위반) | 업데이트 전 lease 일부는 30일 동안 오탐 가능(9절) |
| J4 | 업데이트 전 bridge lease | `resultPath` 접두어로 판정 | 기록만 사용: 업데이트 전 lease가 모두 오탐으로 남음 | 읽기만으로 효과가 있음. `resultPath`가 `null`이면 J3 적용 |
| J5 | 최종 리뷰 검사 포함 여부 | 포함 | 제외: 같은 원인이고, 다른 저장소의 final Tester로 gate가 잘못 풀릴 수 있음 | `finalTesterCheck`, `unobservedNative`의 의미가 같은 저장소로 좁아짐 |
| J6 | 비 Git cwd | 기록 없이 지금처럼 동작 | 새 hold 추가: 지금 동작하던 비 Git 사용을 막음 | AC8 |
| J7 | capacity | home 전체 합산 유지 | 저장소별 합산: 한도는 home의 동시 실행 자원 기준 | 변경 없음 |
| J8 | lease 없는 `.repository` | 정리하지 않음 | 정리 루틴 추가: 판정에 쓰이지 않는 작은 파일에 코드를 더 씀 | 드문 경우 작은 파일이 남음 |
| J9 | `duplicate_dispatch` releaseCondition | 문구 유지 | 저장소를 언급하도록 수정: 새 requestId 안내가 여전히 맞음. 정책 문구 pin과 테스트까지 바뀜 | `role-dispatch-policy.mjs` 변경 없음 |
| S1 | 이름 | `writeRepositoryRecord`, `readRepositoryRecord`, `removeRepositoryRecord`, `sameRepositoryLease`, suffix `.repository` | — | 기존 `*WorktreeRecord`와 짝을 맞춤 |
| S2 | 현재 저장소 계산 시점 | lock 밖에서 한 번 계산하고 `:478`에서 재사용 | lock 안에서 계산: lock 보유 시간이 늘어남 | `:534`, `:638`은 변경 없음 |
| S3 | 쓰기 순서 | 기록을 쓴 뒤 lease를 생성. lease 실패 시 기록 정리 | lease를 먼저 생성: 기록이 실패하면 저장소 없는 새 lease가 남거나 lease를 지워야 함 | 실패하면 lease가 남지 않음 |
| S4 | 기록을 읽는 범위 | 같은 workflowId lease만 | 전체 lease: 1,000개 이상인 home에서 불필요한 읽기 | lock 안 I/O가 최소 |
| S5 | `createLease` 실패 정리 분기의 테스트 | 별도 테스트 없이 Reviewer가 코드로 확인 | 테스트 전용 주입점 추가: 범위에 비해 큼 | 위험이 낮은 정리 경로 |
| S6 | 지침 범위 표현 | RP-715 수정과 RP-1007 추가. RP-955와 `unobservedNative` 문장은 유지 | 모든 문장 수정: pin 변경이 커짐 | 문장 하나로 범위 규칙을 명시 |
| S7 | 테스트 helper | `leaseCount`가 lease `.json`만 셈 | 기존 개수 단언을 하나씩 수정: 수정할 곳이 많고 의미가 흐려짐 | 기존 단언이 그대로 유지됨 |

### builder check (Orchestrator, 저장·검토 단계)

수행 이유: 저장소 모듈과 routing이 함께 쓰는 새 저장 계약을 정의합니다. 저장된 파일을 처음부터 다시 읽어, 구현자가 추측해야 하는 곳만 찾았습니다. 사용자에게 물을 것은 남지 않았습니다.

| ID | 분류 | 판단과 이유 |
|---|---|---|
| B1 | minor | RP-1007의 `origin`을 spec 경로에서 `tests/node/role-routing-dispatch.test.mjs`로 바꿨습니다. 기존 pin의 `origin`은 모두 테스트 파일입니다. |
| B2 | minor | R3의 두 사례를 (a)/(b)로 나눴습니다. (b)는 A에 이미 Planned Implementer가 있어야 gate가 생기므로 (a)의 상태를 이어 씁니다. Implementer lease는 시작된 것(native는 `nativeAgentId`, bridge는 `supervisor`나 `child`가 있음)이고 종료 상태여야 마지막 Implementer 시간이 잡힙니다(`role-routing.mjs:363-365`, `:380-383`). |
| B3 | minor | R9의 디렉터리 권한 실패가 routing lock 획득에서 먼저 날 수 있습니다. plan 단계에서 lock 파일 위치를 확인하고, lock이 이 디렉터리에 있으면 기록 쓰기만 실패시키는 다른 방법을 정합니다. 단언(결과 hold, 파일 수 불변)은 같습니다. |

## 개정 이력

| 버전 | 날짜 | 분류 | 내용 | 승인 |
|---|---|---|---|---|
| v2 | 2026-12-11 | contract | 3절 정의와 9절 제한에서 "symlink 경로는 저장소를 구할 수 없다"는 가정을 고쳤습니다. `resolveWorktree`는 Git이 돌려준 실제 루트로 확인하므로 symlink cwd를 가리키는 저장소로 인식합니다. T2 Implementer가 테스트로 확인했습니다. 판정 규칙과 수용 기준은 그대로입니다. 영향 task: T2 | `user:spec-plan-revision-symlink-2026-12-11` |
