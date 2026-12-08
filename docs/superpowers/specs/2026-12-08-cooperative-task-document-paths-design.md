# cooperative task 승인 문서 경로 spec (등록 강제 + 공유 문서 경로 + 문서 제외 fingerprint)

- 상태: v0.5 승인(사용자, 2026-12-08, 최종 리뷰 수정). v0.4 승인(사용자, 2026-12-08, 실행 중 개정). v0.3 승인(사용자, 2026-12-08, 실행 중 개정). v0.2 승인(사용자, 2026-12-08, plan과 함께). v0.1 승인(사용자, 2026-12-08)
- workflow: Orchestrator가 `init` 때 정한다
- 대상: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/bridge-toolchain-access`, base `84ce7ddf25a0f898b9f756fa3af224386f4a49f3`
- 경로·깊이·위험: Architectural(A2: 런타임이 검사하는 task 계약 조건), Architectural plan, high
- 관계: 같은 사용자 요청에서 나온 `docs/superpowers/specs/2026-12-08-bridge-tester-test-coverage-design.md`와 독립이다. 공유 계약이 없다. 이 spec을 먼저 실행한다.

## 1. 배경과 근거

### 1.1 문제
- 이전 작업(`tester-toolchain-access`)에서 Orchestrator가 `cli.mjs record`로 task 계약을 등록했다. 그때 승인된 spec·plan 경로를 `task.paths`에 넣지 않았다.
- 그래서 task 진행 기록을 task 커밋에 싣지 못했다. 결국 별도 `docs(plan)` 커밋(`d443b85a`, `84ce7ddf`)이 생겼고, commit.md [planning.plan-revision]을 어겼다.
- 문서 규칙(`shared/skill/references/handoff-common.md:137`)은 경로 포함을 요구한다. 그러나 런타임은 이를 강제하지 않는다.
- 그대로 강제하면 현재 런타임에서 다음 두 문제가 생긴다(1.2).
  1. 서로 의존하지 않는 task의 커밋이 막힌다.
  2. Tester 뒤에 쓴 진행 기록이 검사 증거를 무효로 만든다.

### 1.2 현재 동작 (코드 근거)
- **등록 경로**: `evaluate.mjs:154` → `verification.mjs:144-178 record()` → `cooperative.mjs:249-255`
  - `verification.mjs:153`은 `paths`가 비어 있지 않고, 절대 경로이며, workspace 안에 있는지만 본다.
- **승인 문서 정보**
  - `approval(state,id).data.documents[]`에 `kind`, `path`(절대), `gitPath`가 있다(`verification.mjs:148`, `acceptance.mjs:19`, `git-evidence.mjs:52`).
  - plan mode의 approval에는 문서 집합이 항상 있다(`schema.mjs:82-85`, `cooperative.mjs:271`).
- **다른 task 소유 판정**
  - `acceptance.mjs:49 dirtyOtherTask`: staged 경로가 커밋 안 된 다른 task의 paths 안에 있으면 accept(:58)와 commit prepare(:83)가 hold된다.
  - 예외는 그 task가 현재 task에 전이적으로 의존할 때뿐이다(`waitingFor` :45-48).
- **progress-only 검사**
  - `acceptance.mjs:62-74`의 검사(regular, copyValid, progressOnly, `documentEvidence`)는 lineage에 revision이 있을 때만 돈다.
- **change fingerprint**
  - `verification.mjs:260`의 task snapshot은 `task.paths` 아래 모든 index·working 파일 바이트를 포함한다.
  - final fingerprint(:262)는 모든 파일을 포함한다.
  - acceptance는 현재 fingerprint와 check fingerprint가 같아야 한다(`acceptance.mjs:38, :41`).
  - 커밋 뒤 snapshot은 `cooperative.mjs:194-203`에 있다.
  - committed task의 최종 리뷰 전제 조건은 `verification.mjs:207`에 있다.
- **scope**: `cooperative.mjs:274`는 scope-changed marker를 해소할 때 `task.paths`가 기록된 scope paths 안에 있어야 한다고 요구한다.
- **pending revision**
  - `assignment.mjs:234`, `acceptance.mjs:67-69`: revision이 걸린 문서를 경로에 가진 첫 task가 모든 revision을 함께 싣는다.
  - `verification.mjs:118-121`: 승인 문서를 소유한 accepted task가 있으면 revision 기록이 hold된다.
- **worktree 전환**: `target-preparation.mjs:68`은 paths를 가진 task가 있으면 hold한다. task는 항상 전환 뒤에 등록된다.
- **테스트 fixture**: `tests/node/runtime-git.integration.test.mjs:265`는 기본 `paths=[file, planPath]`이고 의존 체인만 쓴다. 진행 기록을 Tester 전에 쓴다(:285-294).
- **런타임 버전**
  - `bootstrap.mjs:21` `runtime:'cooperative-9'`, `runtimeHash`
  - 해시가 바뀌면 진행 중 plan이 hold되고 `version-transition`으로 이어간다(`docs/harness-operation-ko.md:90`, `handoff-common.md:146`).

## 2. 목표, 비목표, 금지

### 2.1 목표
1. plan mode에서 등록되는 모든 task 계약(follow-up 포함)의 `task.paths`가 그 task 현재 approval의 승인 문서를 모두 포함한다. 런타임이 이를 강제한다.
2. 여러 task가 같은 승인 문서 경로를 가져도 서로의 accept·commit을 막지 않는다.
3. stage한 승인 문서는 revision 유무와 상관없이 승인본 대비 진행 기록만 늘었는지 acceptance에서 검사한다.
4. Tester 통과 뒤 acceptance 전에 쓴 그 task의 진행 기록이 같은 task 커밋에 실린다. 다른 task의 문서 커밋으로 check가 stale되지 않는다.

### 2.2 비목표
- 런타임이 `task.paths`에 문서 경로를 자동으로 덧붙이는 것(D-U1에서 버림).
- 저장된 task 이관, state 형식 변경, scheme 필드(D-U3).
- `docs(plan)` 단독 closing 커밋 지원. 기존과 같이 미지원이다.
- 설치본 `~/.claude/skills/arc` 갱신. 설치는 릴리스 단계의 별도 작업이다.

### 2.3 금지
- 새 reason code나 새 ruleId. 기존 `task-contract`, `cooperative.acceptance` 사유 문자열만 쓴다.
- 승인 문서의 진행 기록이 아닌 변경(승인 줄 수정·삭제·순서 변경)을 승인 없이 통과시키는 변경.
- 다른 task의 코드 경로에 대한 `dirtyOtherTask` 보호를 약하게 만드는 것. 예외는 승인 문서의 정확한 경로뿐이다.

## 3. 결정 요약
자세한 내용은 13절 결정 기록에 있다.
- D-U1: 등록 시 hold + 공유 문서 경로 허용 + progress-only 상시 검사.
- D-U2: task·final change fingerprint에서 승인 문서 바이트를 뺀다.
- D-U3: 새 계산을 모든 workflow에 바로 적용한다. scheme 필드와 이관은 없다. 진행 중 workflow는 `version-transition` 뒤 재검사한다.
- D-U4: 두 spec으로 나누고 이 spec을 먼저 실행한다.

## 4. 계약

### 4.1 승인 문서 경로 집합
- `taskDocumentPaths(state, taskId)`: `approval(state, taskId)?.data.documents`의 `path` 배열이다. approval이 없으면 빈 배열이다.
- `approvedDocumentPaths(state)`: `state.records` 가운데 `kind==='approval'`인 모든 기록의 `data.documents[].path` 합집합이다.
- 비교는 정규화된 절대 경로 문자열의 완전 일치로 한다. `within`은 4.2의 포함 판정에만 쓴다.
- 두 함수는 순수 함수다. 위치는 `verification.mjs`에 export하는 것을 기본으로 한다. `acceptance.mjs`·`cooperative.mjs`에서 순환 import가 생기면 Planner가 순환 없는 모듈로 옮긴다(J6).

### 4.2 task 등록 검증 (`verification.mjs` record())
- 기존 검사(:153)를 통과한 뒤에 다음을 검사한다.
  1. `documents = approval(state, t.id).data.documents`
  2. `missing = documents.filter(d => !t.paths.some(base => within(base, d.path)))`
  3. `missing`이 비어 있지 않으면 `hold(state,'task-contract', 'Task paths must include every approved planning document: ' + missing.map(d=>d.gitPath).sort().join(', '))`
- 상위 디렉터리 base도 인정한다. 예: `docs/`는 `docs/superpowers/plans/x.md`를 포함한다.
- follow-up task(`followUp`)에도 똑같이 적용한다. plan-level 진행 기록이 follow-up 커밋에 실리기 때문이다.
- 재등록(같은 id, 무효화 후 갱신)도 새 규칙을 따른다.
- 저장된 task는 다시 검사하지 않는다(J3).

### 4.3 다른 task 소유 판정 예외 (`acceptance.mjs:49`)
- `dirtyOtherTask`가 staged 경로를 볼 때, 절대 경로가 수용 대상 task의 `taskDocumentPaths(state, taskId)`에 정확히 일치하는 경로는 다른 task 소유 판정에서 뺀다. (v0.5, D-U7) 이전 판(v0.1–v0.4)은 모든 승인 기록 문서의 합집합(`approvedDocumentPaths(state)`)을 뺐다. 그러면 문서 집합이 다른 나중 승인 아래의 task가 예전 승인 문서를 진행 기록이 아닌 내용으로 고쳐도, 그 문서가 자기 lineage 밖이라 4.5 progress-only 검사를 받지 않고 수용된다(최종 리뷰 FR1). 예외와 progress-only 검사 대상을 같은 집합으로 맞춘다.
- final fingerprint의 승인 문서 제외(4.6)는 합집합 그대로다. 다른 승인 문서의 staged 변경은 이 판정으로 task 수용에서 hold되므로, final 제외가 그런 변경을 숨기지 않는다.
- 그 밖의 경로 판정, 그리고 `waitingFor` 예외는 그대로다.
- 다른 task의 진행 기록이 같은 파일에 섞여 stage되는 것은 의미 판단이다. 기존 `semanticLimit`(acceptance.mjs:15)에 따라 Orchestrator가 diff를 검사한다(J5).

### 4.4 scope 판정 예외 (`cooperative.mjs:274`)
- scope-changed marker를 해소할 때, `task.paths` 항목이 `taskDocumentPaths(state, id)`의 경로와 정확히 같으면 scope 포함 검사에서 뺀다.
- Implementer assignment scope 검사(`assignment.mjs:224`)는 바꾸지 않는다. 그 검사는 Implementer `args.paths`만 보며, Implementer는 승인 문서를 편집하지 않는다.

### 4.5 progress-only 상시 검사 (`acceptance.mjs:61-75`)
- lineage는 항상 계산한다(`taskDocumentLineage`).
- 다음은 현재처럼 lineage에 revision이 있을 때만 돈다.
  - pending revision 판정(`pendingDocumentRevisions`, :65-69)
- 다음은 staged 경로에 그 task의 승인 문서가 하나라도 있으면 revision 유무와 상관없이 돈다. hold 사유 문자열은 기존 그대로다.
  - `regular`
  - `copyValid`
  - `progressOnly` 검사(:70-73)
  - `acceptance.documentEvidence` 기록(:74)
- commit reconcile의 커밋 문서 대조(:105)는 `documentEvidence`가 있으면 그대로 적용된다.
- 이를 위해 commit용 git evidence가 revision이 없어도 `indexDocuments`를 채워야 한다(O1).

### 4.6 change fingerprint에서 승인 문서 제외 (`verification.mjs:243-263`)
- task snapshot은 `index`와 `rows`에서 `taskDocumentPaths(state, task.id)`에 정확히 일치하는 경로를 뺀다.
  - `paths` 필드는 `task.paths` 그대로다.
- final fingerprint는 `index`와 `rows`에서 `approvedDocumentPaths(state)`에 일치하는 경로를 뺀다(J1).
- `transitionSnapshot`은 바꾸지 않는다. target 전환은 task가 없을 때만 일어나고, 문서 커밋 증거에 쓰이기 때문이다.
- 커밋 뒤 snapshot 연결(`cooperative.mjs:194-203`)은 같은 `readCooperativeChanges` 결과를 쓰므로 자동으로 같은 계산이 된다. 별도 변경은 없다.
- 문서 내용은 계속 다음으로 묶인다.
  - acceptance의 staged index 고정(descriptor `indexTree`·`fingerprint`)
  - 4.5 progress-only 검사
  - commit tree 검증(`validateGitCommitResult`)
  - 문서 revision 승인 기록의 증거 무효화(`cooperative.mjs:248`)

### 4.7 진행 기록 순서 (Orchestrator 절차, 문서 계약)
1. Implementer 작업이 끝나면 코드 경로를 stage한다.
2. Tester check를 prepare하고 결과를 기록한다. fingerprint에는 승인 문서가 들어가지 않는다.
3. Tester 통과 뒤 그 task의 진행 기록(체크박스, 결과, 증거, 상태)을 plan에 쓰고 stage한다. pending revision이 있으면 함께 stage한다.
4. acceptance를 prepare한다. 이때 staged index가 고정되므로 acceptance 뒤에는 추가로 stage하지 않는다.
5. commit prepare → `git commit` → reconcile.
- final Reviewer follow-up에서는 recheck 뒤에 확정되는 기록(그 회차 판정)도 acceptance 전에 stage하면 그 follow-up 커밋에 실린다. 기존 `verification-common.md:141` 제한을 고친다.

### 4.8 호환과 런타임 갱신
- **저장 형식**: 바뀌지 않는다.
  - task 계약 필드 집합(`verification.mjs:153`)은 그대로다.
  - state 필드와 `cooperative-schema.mjs` 검증은 그대로다.
  - 런타임 라벨 `cooperative-9`도 그대로다(J7).
- **저장된 task**: 다시 검사하지 않는다. 문서 경로가 없는 기존 task는 fingerprint 계산 결과가 이전과 같다(제외할 경로가 paths 안에 없기 때문이다).
- **진행 중 workflow**: 런타임 해시가 바뀌므로 기존 규칙대로 `version-transition` 전까지 hold된다. 전환 뒤에는 다음이 필요하다.
  - 커밋 전 task의 검증·수용·최종 리뷰를 다시 한다(기존 규칙과 같음).
  - 커밋된 task 가운데 `task.paths`가 승인 문서를 포함하는 task는 저장된 `postCommitFingerprint`·check fingerprint가 새 계산과 다르다. 그래서 최종 리뷰 전제 조건(`verification.mjs:207`)을 다시 채우려면 그 task의 Tester check를 현재 fingerprint로 다시 실행해야 한다(O10).
  - (v0.4, D-U6) `status`의 완료 판정(`evaluate.mjs:155`)도 committed task에 `postCommitFingerprint===현재 fingerprint`를 요구해, 재검사 뒤에도 영구히 hold된다(T2 실행 중 확인). 그래서 이 조건을 넓힌다: committed task는 `postCommitFingerprint`가 현재 fingerprint와 같거나, 그 task의 모든 `requiredChecks` descriptor마다 stale이 아니고 `passed`·`proven`이며 `changeFingerprint`가 현재 task fingerprint와 같은 task check가 있으면 통과한다(`verification.mjs:207`과 같은 증거). invalidated task, 열린 finding, 그 밖의 stale check 조건은 그대로다. ruleId·reason 문자열은 바꾸지 않는다.
- **안내** (문서, 11절): 진행 중 workflow가 없을 때 설치본을 갱신하는 것을 권장한다. 진행 중이면 위 재검사가 필요하다.

### 4.9 바꾸지 않는 계약
- pending revision 운반 규칙(`acceptance.mjs:67-69`, `assignment.mjs:234`)은 바꾸지 않는다.
  - 모든 task가 문서를 가지므로 "문서 경로가 없는 unaffected task는 revision 없이 커밋한다"는 분기는 실제로 사라진다. 문서에서 그 문장을 지운다(J2).
- `evaluateRevisionImpact`(`verification.mjs:118-121`)는 바꾸지 않는다.
  - 이제 모든 accepted task가 문서를 소유한다. 따라서 accepted 상태로 커밋 안 된 task가 있으면 그 task를 `affectedTaskIds`에 넣거나 먼저 커밋해야 document revision 승인을 기록할 수 있다. 문서에 안내한다(J4).
- worktree 전환(`target-preparation.mjs:68`)은 바꾸지 않는다.

### 4.10 CLI 커밋 경로 명시와 보류 안내 (v0.3, D-U5)
- **원인**(이 작업 실행 중 확인):
  - 지침에는 "같은 workflow의 다음 task는 앞 task 커밋이 CLI로 기록된 뒤 진행"(`handoff-common.md` Initial Implementer assignment 끝 문단)과 accept·commit 형식(`verification-common.md:148-154`)이 있다. 하지만 흩어져 있고 금지 규칙으로 적혀 있지 않다.
  - 그래서 Orchestrator가 task마다 HEAD에서 workflow를 새로 `init`하고 task를 `git commit`으로 직접 커밋했다. 그 결과 plan의 진행 기록이 "CLI가 기록하지 않은 커밋에서 바뀐 승인 문서"가 되어 다음 assignment가 보류됐다.
  - 이 보류를 피하려고 이전 작업에서 plan 되돌림·별도 `docs(plan)` 커밋이 생겼다.
  - 런타임 보류 사유(`assignment.mjs:13` `outsideReason`)는 해제 방법을 알려 주지 않는다.
- **지침** (`handoff-common.md` cooperative 절, 11절):
  - plan 하나는 workflow 하나로 실행한다. `init`은 planning 커밋 HEAD에서 한 번만 하고, task는 같은 workflow에 의존 순서대로 등록한다.
  - 모든 task 커밋은 같은 workflow에서 Tester check `prepare`·`result` → `prepare accept` → `prepare commit` → `git commit` → `reconcile` 순서로 한다.
  - 금지: task를 CLI 밖에서 직접 커밋하는 것, HEAD가 바뀔 때마다 workflow를 새로 `init`하는 것, 이 보류를 피하려고 승인 문서를 되돌리거나 별도 docs 커밋을 만드는 것.
  - planning 커밋(docs-only)에는 workflow 하나의 문서 쌍(spec·plan 또는 design·plan)만 넣는다. 여러 plan의 문서를 한 커밋에 넣으면 `init` 뒤 approval이 보류된다.
- **런타임 보류 문구** (`assignment.mjs` `outsideReason`):
  - 기존 문장 뒤에 해제 방법을 덧붙인다: `'Approved document changed outside CLI-recorded task commits under the same approval; commit each task through cooperative prepare accept, prepare commit and reconcile in the same workflow, not a direct git commit or a new workflow'`
  - ruleId·reason code·판정 조건은 바꾸지 않는다(2.3).

## 5. 파일별 변경

| 파일·계약 | 변경 여부 | 내용 또는 이유 |
|---|---|---|
| `lib/runtime/verification.mjs` | 변경 | 4.1 함수, 4.2 등록 검증, 4.6 fingerprint 제외 |
| `lib/runtime/acceptance.mjs` | 변경 | 4.3 `dirtyOtherTask` 예외, 4.5 progress-only 상시 검사 |
| `lib/runtime/cooperative.mjs` | 변경 | 4.4 :274 예외. O1 결과(넘기지 않음)에 따라 :83에서 revision이 없어도 승인 문서 목록을 commit git evidence에 항상 넘긴다. :194-203은 4.6 결과를 그대로 받으므로 코드 변경 없음 |
| `lib/runtime/git-evidence.mjs` | 변경 없음 | `indexDocuments`는 commit 이전 경로에서 문서 목록마다 이미 계산된다(:356-388). 호출자가 revision 없이도 문서를 넘기는지는 O1. O1이 "넘기지 않음"이면 바뀌는 곳은 호출자인 `cooperative.mjs`다 |
| `lib/runtime/assignment.mjs` | 변경 | 4.10 `outsideReason` 문구(v0.3). 4.1 helper `taskDocumentPaths`·`approvedDocumentPaths`를 여기에 둔다(J6: acceptance→verification import는 순환을 만듦). :224·:234는 변경 없음 |
| `lib/runtime/target-preparation.mjs` | 변경 없음 | 4.9 |
| `lib/runtime/evaluate.mjs` | 변경 (v0.4) | :155 status 완료 판정에 현재 fingerprint Tester check 대안 추가(4.8 D-U6). 그 밖은 변경 없음 |
| `lib/runtime/evaluate.mjs` (이전 판단) | – | :154는 경로 분기만. :82·:120 legacy 경로는 범위 밖 |
| `lib/runtime/schema.mjs`, `lib/runtime/cooperative-schema.mjs` | 변경 없음 | 저장 형식 변경 없음(D-U3) |
| `lib/runtime/bootstrap.mjs` | 변경 없음 | 라벨 유지(J7). 해시는 런타임 바이트에서 자동 계산 |
| task 계약 필드 집합, state 형식, CLI 입력 스키마 | 변경 없음 | 값 조건만 늘어남 |
| hold 사유 문자열 | 변경 | 4.2 사유 1개 추가(ruleId `task-contract` 유지) |
| `shared/skill/runtime/*.mjs` | 변경 | `scripts/update-runtime-assets.mjs`로 재생성 |
| `shared/skill/references/handoff-common.md` | 변경 | 11절 |
| `shared/skill/references/verification-common.md` | 변경 | 11절 |
| `shared/skill/references/commit-common.md`, `planning-common.md` | 변경 없음 | "진행 기록은 task 커밋에 포함"이 이미 정책. cooperative 세부는 handoff·verification에 있음 |
| `lib/policy/role-policy.json` | 변경 없음 | 규칙 의미 불변 |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md` | 변경 | 11절(런타임 갱신 안내) |
| `tests/node/runtime-verification.test.mjs` | 변경 | 등록 검증, fingerprint 제외 |
| `tests/node/runtime-acceptance.test.mjs` | 변경 | 공유 문서 예외, progress-only 상시 |
| `tests/node/runtime-cooperative.test.mjs` | 변경 | :274 예외, 커밋 뒤 snapshot, 저장 task 호환 |
| `tests/node/runtime-git.integration.test.mjs` | 변경 | 독립 task 공유 plan 커밋, Tester 뒤 진행 기록 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 런타임 해시 |
| `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-git.integration.test.mjs` | 변경 (v0.3) | 4.10 보류 문구 단정 갱신 |
| `tests/node/fixtures/rule-pins.json` | 변경 | O2 결과: RP-1006이 `verification-common.md:141` 단락을 pin하므로 문구 갱신. RP-343(`handoff-common.md:137` 마지막 문장)은 글자 그대로 유지 |
| `tests/node/runtime-versions.test.mjs`, `MANIFEST.sha256` | 변경 | 런타임 해시 pin과 manifest 재생성 |
| 문서를 가진 approval 아래에서 문서 경로 없이 task를 등록하는 기존 테스트(`runtime-workflow.integration`, `runtime-cli`, `runtime-target-preparation`, `fixtures/cooperative-assignment.mjs` 등) | 변경 | 등록 fixture에 문서 경로를 추가. 단정 의미는 유지 |
| 설치본 `~/.claude/skills/arc` | 변경 없음 | 2.2 |

## 6. 수용 기준
1. 등록
   - approval 문서 중 하나라도 `task.paths`에 포함되지 않은 task 등록은 `task-contract` hold이고, 사유에 빠진 gitPath가 정렬되어 나온다.
   - 모두 포함되면(상위 디렉터리 base 포함) allow다.
   - follow-up task도 같다.
2. 저장된 task 가운데 문서 경로가 없는 task는 다시 검사되지 않는다. 그 task의 fingerprint는 변경 전 계산과 같다.
3. 서로 의존하지 않는 T1·T3가 모두 plan 경로를 가질 때, T3가 코드와 자기 진행 기록을 stage하면 accept·commit prepare가 allow다(변경 전 hold). 다른 task의 코드 경로가 stage되면 이전처럼 hold다.
4. revision이 없는 workflow에서 stage한 plan이 승인 줄을 고치면 acceptance가 "Staged approved documents differ from the approved content beyond progress records"로 hold된다. 진행 기록만 늘었으면 allow이고 `documentEvidence`가 기록된다.
5. Tester check 통과 뒤 그 task의 진행 기록을 쓰고 stage해도, check는 stale되지 않고 acceptance가 allow다.
6. T1의 plan 진행 기록 커밋 뒤에도, 그 전에 통과한 T3의 check가 stale되지 않는다.
7. scope-changed marker는 `task.paths`의 승인 문서 경로가 scope paths 밖이어도 해소된다. 문서가 아닌 경로가 밖이면 이전처럼 해소되지 않는다.
8. pending revision 운반과 R-8 분리 hold의 기존 테스트가 그대로 통과한다. 승인 문서 일부만 가진 task의 부분 포함 hold는 acceptance 단위 테스트(저장 state)가 계속 덮고, 같은 상황을 새로 등록하는 통합 시나리오(`runtime-git.integration.test.mjs`의 부분 포함 등록)는 4.2 등록 hold를 단정하도록 바뀐다.
9. final Reviewer follow-up에서 recheck 뒤 stage한 plan-level 기록이 있어도 follow-up acceptance가 allow다.
10. `version-transition` 뒤, 문서 경로를 가진 committed task에 현재 fingerprint로 Tester check를 다시 기록하면 최종 리뷰 prepare가 allow다(O10). (v0.4) 최종 리뷰 기록 뒤 `status`도 allow다. 재검사가 없으면 `status`는 이전처럼 hold다.
11. `shared/skill/runtime/` 사본이 원본과 같고 `runtime-assets` 테스트가 통과한다. 설치 골든이 갱신되어 있다.
12. 11절 문서 변경이 반영되어 있다.
13. 전체 node 테스트와 `ARC_RUN_GIT_INTEGRATION=1` 통합 테스트가 통과한다.
14. (v0.3) `handoff-common.md`에 4.10 지침(workflow 하나, CLI 커밋 경로 순서, 세 가지 금지, planning 커밋 문서 쌍)이 있다.
15. (v0.3) CLI 밖에서 승인 문서가 바뀐 상태의 assignment 보류 사유가 4.10 문구와 정확히 같다. ruleId와 판정 조건은 이전과 같다.
16. (v0.5) 승인 A(문서 {spec, plan1})의 미커밋 task와 승인 B(문서 {spec, plan2}, affectedTaskIds 지정)의 task가 있을 때, B task가 plan1에 진행 기록이 아닌 변경을 stage하면 수용이 hold다(다른 task 변경). B task가 자기 문서(spec, plan2)의 진행 기록만 stage하면 allow다.
17. (v0.5) `verification-common.md`의 follow-up task 경로 문장이 4.2 등록 검사와 같다(모든 승인 spec·plan 경로). RP-1006 pin이 갱신된다.

## 7. 위험과 보완
| ID | 위험 | 보완 |
|---|---|---|
| R1 | 문서 바이트가 fingerprint에서 빠져 문서의 무단 변경이 Tester 증거로 드러나지 않음 | acceptance staged index 고정, progress-only 상시 검사(4.5), commit tree 검증, revision 승인 기록의 무효화 |
| R2 | 공유 문서 예외로 다른 task의 진행 기록이 섞여 커밋됨 | 기존 `semanticLimit`. Orchestrator diff 검사를 문서에 명시 |
| R3 | 진행 중 workflow가 갱신 뒤 재검사를 해야 함(D-U3) | 문서 안내: 진행 중 workflow가 없을 때 설치. 재검사 경로는 O10으로 확인 |
| R4 | 모든 task가 문서를 소유해 accepted 미커밋 task가 revision 기록을 막음 | 기존 동작. 커밋 또는 `affectedTaskIds` 안내(J4) |
| R5 | O1에서 revision 없을 때 문서 evidence가 없으면 4.5가 항상 hold | O1을 task 1 착수 전에 확정. 필요하면 호출자에서 문서 목록 전달 |

## 8. 테스트 전략
- **단위**
  - `runtime-verification.test.mjs`: 4.2 hold·allow·디렉터리 base·follow-up, 4.6 제외(task·final), 문서 경로 없는 task 결과 불변.
  - `runtime-acceptance.test.mjs`: 4.3 예외와 비문서 경로 hold 유지, 4.5 revision 없음·있음 두 경우.
  - `runtime-cooperative.test.mjs`: 4.4 marker 해소, 저장 state(문서 경로 없는 task) 로드·진행.
- **통합** (`runtime-git.integration.test.mjs`, `ARC_RUN_GIT_INTEGRATION=1`)
  - 독립 T1·T3 공유 plan 커밋
  - Tester 뒤 진행 기록
  - 다른 task 커밋 뒤 check 유지
  - version-transition 뒤 committed task 재검사와 최종 리뷰(O10)
- **회귀**: 기존 pending revision 시나리오 전부.

## 9. 확인 항목 (Planner 또는 task 1 Implementer가 착수 전에 코드로 확정)
| ID | 확인 | 해결 방법 | 결과에 따른 처리 |
|---|---|---|---|
| O1 | commit 이전 git evidence 수집이 revision 없는 workflow에서도 승인 문서 목록을 받아 `indexDocuments`를 채우는가 | `cooperative.mjs`의 `readCommitGit` 호출 인자와 `git-evidence.mjs:345-388` 읽기 | 채우면 변경 없음. 아니면 호출자가 `taskDocumentLineage` 문서를 항상 넘기도록 `cooperative.mjs`를 고친다(5절 행 주석). 계약 의미는 바뀌지 않음 |
| O2 | `rule-pins.json`이 11절에서 바뀌는 문구를 pin하는가 | `tests/node/rule-pins.test.mjs`와 fixture 대조 | pin하면 같은 task에서 fixture 갱신(변경으로 승격, Orchestrator가 spec 표 갱신) |
| O3 | revision 없는 원본(`copyPath===null`)과 비교할 때 `progressRecordsOnly`가 기존 의미대로 동작하는가 | `git-evidence.mjs:119`, :378-382와 단위 테스트 | 동작하면 변경 없음. 아니면 spec 개정 |
| O10 | committed task에 새 Tester check를 prepare·기록할 수 있고, 그것이 `verification.mjs:207`의 `c.changeFingerprint===current` 분기를 채우는가 | `verification.mjs:201-218`과 통합 테스트 | 가능하면 문서 안내만. 불가하면 사용자 결정이 필요한 새 항목으로 Orchestrator에 보고 |

## 10. task 분할 제안과 의존성 (Planner가 확정)
1. T1: 4.1·4.2 등록 검증과 테스트.
2. T2: 4.6 fingerprint 제외와 테스트. T1 이후. 같은 helper를 쓴다.
3. T3: 4.3·4.4·4.5 acceptance·scope 예외와 테스트. T2 이후. O1을 먼저 확정한다.
4. T4: 통합 테스트(6절 3·5·6·9·10).
5. T5: 사본 재생성, 골든, 문서(11절). 마지막.
- 이 작업 실행에는 설치본 런타임(변경 전)이 쓰인다. 따라서 Orchestrator는 다음을 지킨다.
  - 모든 task의 `task.paths`에 이 spec과 plan을 넣는다.
  - task를 의존 체인으로 묶는다.
  - 진행 기록은 Tester 전에 stage한다(변경 전 런타임 제약).

## 11. 문서 변경
- **`shared/skill/references/handoff-common.md`**
  - :137
    - 런타임이 등록 때 문서 경로 포함을 강제한다고 적는다.
    - 여러 task가 같은 문서 경로를 가질 수 있다고 적는다.
    - 진행 기록은 Tester 뒤 acceptance 전에 stage한다(4.7).
    - acceptance는 revision 유무와 상관없이 progress-only를 검사한다.
    - "an unaffected task with none of them may be committed without the revisions" 문장을 지운다.
    - R-8 문장은 유지한다.
  - :139 근처: accepted 미커밋 task가 문서 revision 기록을 막는다는 안내를 추가한다(J4).
  - :146: 이 변경을 포함한 런타임 갱신 뒤, 문서 경로를 가진 committed task는 최종 리뷰 전에 Tester를 다시 검사한다고 적는다. 진행 중 workflow가 없을 때 갱신하는 것을 권장한다.
- **`shared/skill/references/verification-common.md`**
  - :141: recheck 뒤 확정되는 기록도 acceptance 전에 stage하면 follow-up 커밋에 실린다고 고친다.
  - :150: "Stage approved paths beforehand and confirm Tester for that index"를 "승인 문서를 뺀 경로는 Tester 전에 stage하고, 그 task의 진행 기록은 Tester 뒤 acceptance 전에 stage한다"로 고친다.
- **`docs/harness-operation-ko.md`, `docs/harness-operation.md`**
  - :90 단락에 다음을 덧붙인다. 이 런타임 변경은 승인 문서를 포함한 task fingerprint를 바꾼다. 그래서 그런 task는 커밋된 것도 전환 뒤 Tester를 다시 검사한다.
  - cooperative task 등록 설명에 문서 경로 필수를 적는다.

- **`handoff-common.md` (v0.3, 4.10)**: "Initial Implementer assignment through the cooperative CLI" 절에 4.10 지침을 규칙 문장으로 추가한다. 기존 "Later tasks of the same workflow …" 문장은 유지하거나 그 규칙에 합친다.

## 12. 미해결 질문
- 없음. N1은 D-U3으로 결정되었다.

## 13. 결정 기록

### 13.1 사용자 결정
| ID | 결정 | 고른 것 | 버린 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D-U1 | 강제 방식 (C-D1) | A: 등록 시 hold + 공유 문서 경로 허용 + progress-only 상시 검사 | B 런타임 자동 덧붙임: Orchestrator가 attest한 계약과 저장 계약이 달라지고 staging 인지가 흐려짐. C 문서만: 같은 위반이 반복되고 독립 task hold가 남음 | 4.2–4.5 |
| D-U2 | 진행 기록과 fingerprint (C-D2) | i: change fingerprint에서 승인 문서 바이트 제외 | ii 문서만(Tester 전 기록만 커밋): Tester 결과 같은 사후 기록이 task 커밋에 실리지 못해 목표가 일부만 달성됨 | 4.6, 4.7 |
| D-U3 | 새 계산의 적용 범위 (N1) | B: 모든 workflow에 즉시 적용. scheme 필드·이관 없음 | A 새 workflow에만(scheme 필드): 저장 형식 변경과 두 계산 경로 유지 비용. C 저장 snapshot으로 재계산하는 이관: 가장 복잡함 | 4.8. 진행 중 workflow는 version-transition 뒤 문서 경로를 가진 task를 Tester 재검사(committed 포함). 문서에 "진행 중 workflow가 없을 때 갱신" 권장. 저장 형식 불변 |
| D-U7 | 다른 task 소유 판정 예외 범위 (최종 리뷰 FR1, v0.5) | 수용 task 자신의 승인 문서(`taskDocumentPaths`) | 알려진 한계로 기록: 빈틈이 커밋 뒤에야 드러남 | 4.3, AC16, follow-up task |
| D-U6 | 버전 전환 뒤 status 완료 판정 (실행 중, v0.4) | 현재 fingerprint Tester check로도 통과 | 문서 안내만(진행 중 workflow가 있을 때 설치 금지): 이미 진행 중인 workflow는 끝낼 수 없음 | 4.8, AC10, T3에 `evaluate.mjs` 변경 |
| D-U5 | 근본 원인 수정 (실행 중, v0.3) | 지침 명시 + 보류 안내 문구 | 지침 명시만: 런타임 보류가 계속 해제 방법을 알려 주지 않음 | 4.10, T3 범위가 `assignment.mjs`와 생성물까지 늘어남 |
| D-U4 | 문서 구성 | spec·plan 2쌍, 이 spec 먼저 | 하나로 합침: 공유 계약이 없고 다른 spec의 측정 대기에 묶임 | 머리말 |

### 13.2 작성자 판단
| ID | 판단 | 버린 대안과 이유 | 영향 |
|---|---|---|---|
| J1 | final fingerprint에서도 승인 문서를 뺌(모든 approval 문서 합집합) | task만 제외: recheck 뒤 plan-level 기록이 follow-up 커밋에 못 실림 | 4.6, 4.7 |
| J2 | pending revision 운반 규칙 유지, 사라진 분기 문장만 삭제 | 독립 task의 revision 분리 커밋 신설: R-8 분리 hold와 충돌하고 범위 밖 | 4.9 |
| J3 | 저장된 task는 다시 검사하지 않음, 새 등록·재등록만 | 로드 때 일괄 검사: 진행 중 workflow가 갑자기 hold됨 | 4.2 |
| J4 | `evaluateRevisionImpact` 유지, 안내만 추가 | 문서 경로 예외 추가: accepted task가 revision을 우회해 커밋될 위험 | 4.9 |
| J5 | 예외는 승인 문서의 정확한 경로만, 섞임은 Orchestrator diff 검사 | 디렉터리 단위 예외: 다른 task 코드 보호가 약해짐 | 4.3 |
| J6 | 4.1 helper는 `verification.mjs` export 기본, 순환 시 Planner가 위치 조정 | 각 파일에 중복 구현: 정의가 어긋날 위험 | 4.1 |
| J7 | 런타임 라벨 `cooperative-9` 유지 | 라벨 올림: version-transition으로 이어갈 수 있으므로 "이어갈 수 없는 계약 변경"이 아님(`harness-operation-ko.md:90`) | 4.8 |
| J8 | Implementer assignment scope(:224)·worktree 전환(:68)은 변경 없음 | 문서 예외 추가: Implementer는 문서를 편집하지 않고, 전환 때는 task가 없음 | 4.4, 4.9 |
| J9 | 사유 문자열 1개 추가, ruleId·reason code 추가 없음 | 새 ruleId: 2.3 금지 | 4.2 |

### 13.3 Orchestrator 검토와 builder check
- Orchestrator 검토(2026-12-08): 저장본을 처음부터 다시 읽음. `approval()` 정의(`verification.mjs:80`, `acceptance.mjs:19`)가 4.1 집합 정의와 일치함을 확인.
- builder check 수행(공유 helper와 여러 파일 계약이 있음): 남은 중요 항목 없음. 확인이 필요한 곳은 O1·O2·O3·O10에 해결 방법과 결과별 처리가 있음.
- OJ1 (경미): 4.1 helper의 export 이름은 Planner가 정한다. 산출물 의미가 바뀌지 않으므로 작성자 판단 범위.

## 개정 이력
- v0.1 (2026-12-08): Architect 첫 초안. 사용자 승인.
- v0.5 (2026-12-08): 최종 리뷰 수정(D-U7). 4.3 예외를 task 자신의 승인 문서로 좁힘, AC16·AC17 추가. follow-up task로 반영(FR1, FR2).
- v0.4 (2026-12-08): 실행 중 개정(D-U6). 4.8 status 완료 판정 확장, 5절·AC10 갱신. 영향 task: T3.
- v0.3 (2026-12-08): 실행 중 개정(D-U5). 4.10 추가, 5절·6절(AC14·AC15)·11절·13절 갱신. 영향 task: T3.
- v0.2 (2026-12-08): Orchestrator 개정(plan 작성 중 확인 결과 반영). O1·O2 결과로 5절 표 갱신(assignment.mjs helper 위치, cooperative.mjs :83, rule-pins RP-1006, pin·manifest, 등록 fixture), AC8을 4.2 등록 hold에 맞게 해석 명확화. 계약 의미 변경 없음.
