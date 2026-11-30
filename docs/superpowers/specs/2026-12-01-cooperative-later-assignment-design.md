# cooperative 후속 task 배정 설계

- 날짜: 2026-12-01
- 상태: 검토 완료 초안(spec+plan 통합 승인 전, Supervised)
- 소스: `/Users/yunho/Desktop/project/arc`, 브랜치 `fix/cooperative-bounded-depth`, HEAD `c53d4a8c`(PR #92 열림)
- 작업 위치: 같은 checkout, 같은 브랜치에서 바로 작업한다. 새 커밋은 PR #92에 들어간다(U2).
- 경로·깊이: Architectural, spec 1개 + plan 1개, 통합 승인 1회
- 짝 plan: `docs/superpowers/plans/2026-12-01-cooperative-later-assignment.md`
- 포함 항목: F-b(2)(본 작업), F-a, F-c, F-d. F-e와 F-f는 제외한다.

## 1. 배경과 목적

cooperative CLI의 `prepare assign-agent`는 한 workflow에서 첫 Implementer 배정에만 동작한다. 두 번째 task부터는 `cooperative.documents`로 멈춘다. 순서는 다음과 같다.

- T1을 수용하고 커밋하면 그 커밋에 plan 진행 기록(체크박스, 진행 기록 표의 행)이 함께 들어간다(`shared/skill/references/planning-common.md:229`).
- T2를 배정할 때 `readAssignmentGitEvidence`는 작업 트리의 현재 바이트를 승인 해시와 비교한다. 둘이 다르므로 `Current approved document hash mismatch` 예외를 던진다(`lib/runtime/git-evidence.mjs:124-125`).
- 이 예외는 `cooperative.documents` hold로 바뀐다(`lib/runtime/cooperative.mjs:122`).
- docs 커밋 안의 blob 비교(`git-evidence.mjs:103`)와 docs-only 커밋 조건(`:94`)은 그대로 통과한다.

이 비교는 2026-10-23(9ffe59a9)부터 있었고, 지금까지의 workflow는 배정을 한 번만 했다. 그러므로 회귀가 아니라 설계 범위의 문제다. 실제 사례로, 직전 작업 T2는 이 hold 때문에 cooperative 배정 없이 진행했다(`docs/superpowers/plans/2026-11-30-cooperative-bounded-depth.md:318`).

목적은 네 가지다.

- (F-b) 진행 기록만 더해진 승인 문서로 후속 task를 배정할 수 있게 한다. 진행 기록이 아닌 변경은 계속 막는다.
- (F-a) 낡은 통합 테스트가 원래 의도를 다시 검증하게 한다.
- (F-c) 어느 실행 환경에서나 도는 검증 명령을 쓰도록 공통 안내를 추가한다.
- (F-d) 순차 실행 목록에 있는 테스트 파일을 따로 실행하도록 공통 안내를 추가한다.

## 2. 목표 · 비목표 · 반목표

목표

- G1. 같은 workflow에서 앞 task가 CLI로 기록된 커밋을 남겼고, 그 커밋이 승인 문서에 진행 기록만 더했다면 다음 task의 `prepare assign-agent`가 `cooperative.assignment-prepared`로 allow한다.
- G2. 첫 배정(현재 바이트가 승인 해시와 같은 경우)은 지금과 똑같이 동작한다. 입력 schema와 저장 상태 형식은 바뀌지 않는다.
- G3. 진행 기록이 아닌 변경은 hold한다. 승인 줄의 수정·삭제·순서 변경, 체크 해제, 커밋되지 않은 변경, CLI 밖 커밋이나 다른 승인 버전 커밋에 의한 변경이 여기에 해당한다.
- G4. claude, codex, gemini, grok을 똑같이 다룬다. 플랫폼 분기는 없다.
- G5. 범위 변경 해소 판정(`cooperative.mjs:201-214`)도 같은 문서 판정을 쓴다.
- G6. (F-a) `cooperative CLI verifies exact approved document commit before durable assignment intent` 테스트가 task 계약을 기록한 뒤, 문서 검사에서 나오는 hold와 allow를 검증한다.
- G7. (F-c) plan과 Implementer·Tester brief는 배정된 실행자의 모든 환경에서 도는 명령을 적는다. 이 규칙은 저장소와 무관한 일반 규칙이다.
- G8. (F-d) runner가 순차 실행으로 지정한 테스트 파일은 runner 밖에서 실행할 때도 동시성 1로 따로 실행한다.

비목표

- 실행 중 plan 개정(진행 기록이 아닌 변경)을 CLI에서 다시 승인하고 배정하는 흐름은 다루지 않는다. 지금처럼 hold한다.
- 업그레이드 전에 시작한 workflow의 이전 커밋을 가져와 인정하지 않는다.
- plan 경로를 공유하는 task를 동시에 여럿 배정하거나 독립적으로 수용하는 동작(`assignment.mjs:21`, `acceptance.mjs:28-32`)은 바꾸지 않는다. 의존 관계가 없는 두 task가 plan 경로를 공유하면 앞 task 수용이 `Index includes another task changes`로 hold되는 현재 동작은 후속 과제 후보로 남긴다.
- 수용 입력에 새 증언 필드를 추가하지 않는다(J2).
- upstream 유래 문서 `writing-plans.md`와 `test-driven-development.md`는 바꾸지 않는다(J7).
- 런타임 버전 라벨, 패키지 버전, 릴리스는 바꾸지 않는다. 저장소 전용 명령 파일도 추가하지 않는다(U3).

반목표(기술적으로 동작해도 실패로 보는 경우)

- CLI 밖 커밋, 또는 다른 승인 버전에서 만든 커밋이 바꾼 문서로 배정이 허용되는 경우
- 승인 줄을 고치거나 지운 문서로 배정이 허용되는 경우
- 커밋하지 않은 문서 변경 위에서 배정이 허용되는 경우
- 첫 배정의 판정이나 hold 순서가 달라지는 경우

## 3. 현재 동작 (근거)

| 항목 | 위치 | 동작 |
|---|---|---|
| docs 커밋 검사 | `git-evidence.mjs:89-97` | 단일 부모 커밋, HEAD의 조상, 승인 문서 묶음과 정확히 같은 경로, 일반 파일 |
| docs 커밋 blob 해시 | `git-evidence.mjs:100-105` | `git show <commit>:<path>` 해시가 `contentHash`와 같아야 함 |
| 현재 바이트 비교 | `git-evidence.mjs:120-127` | 다르면 예외 `Current approved document hash mismatch` |
| 예외 → hold | `cooperative.mjs:54,122` | assign-agent의 Git 예외는 `cooperative.documents` + 예외 문구 |
| 배정 관문 순서 | `assignment.mjs:18-29` | target → revision → history → assignment-active → task-stale → assignment-scope(`:25`) → documents(`:27`) → approval(`:29`) |
| 문서 판정 | `assignment.mjs:27` | `o.observedHash===d.contentHash&&o.currentHash===d.contentHash` |
| 범위 변경 해소 | `cooperative.mjs:208` | 같은 `currentHash===contentHash` 조건 |
| 완료 판정 | `assignment.mjs:4` | task `committed`, local-git 커밋 기록, 같은 requestId의 commit intent `succeeded` |
| 커밋 기록 | `acceptance.mjs:67`, `cooperative.mjs:141` | `{commit,parent,tree,paths,head,target,taskId,requestId,acceptanceId,observationSource:'local-git'}`, `state.target`을 관찰값으로 갱신 |
| 수용 기록 | `acceptance.mjs:42` | `approval`(당시 최신 승인 기록 사본), `descriptor`, `target` 저장 |
| target 이동 | `assignment.mjs:18`, `cooperative.mjs:141,169` | `state.target.head`는 기록된 task 커밋으로만 앞으로 감. 그 밖의 HEAD 이동은 `cooperative.target` hold |
| 의미 한계 문구 | `acceptance.mjs:14` | 같은 파일 안의 무관한 hunk는 Orchestrator가 검사함 |
| 진행 기록 규칙 | `planning-common.md:229,231,237`, `commit-common.md:13` | 진행 기록은 재승인 없음. task 커밋에 함께 넣고 별도 docs 커밋은 금지. 진행 기록이 아닌 변경은 개정 |
| task 경로 규칙 | `handoff-common.md:137` | 진행 기록을 커밋하려면 `task.paths`에 spec·plan 경로를 넣음 |
| 실제 진행 기록 모양 | `git diff 05c63172 c53d4a8c -- docs/superpowers/plans/2026-11-30-cooperative-bounded-depth.md` | 체크박스 표시와 함께 승인 때 있던 상태 표 행(`\| T1 \| 대기 \| — \| — \| — \|`)을 제자리에서 고침. 이 모양은 4.2에서 실패하므로 4.5 안내로 바꾼다 |

## 4. 설계

### 4.1 문서 판정 (F-b)

승인 문서 d마다 아래 (a)나 (b) 중 하나가 참이어야 문서 판정을 통과한다. 두 경우 모두 기존 조건인 docs 커밋 검사(`git-evidence.mjs:89-97`)와 `observedHash===contentHash`를 함께 만족해야 한다.

(a) 첫 배정 경로: `currentHash === contentHash`. 지금과 같다.

(b) 후속 경로: 다음을 모두 만족한다.

1. 현재 바이트 해시가 HEAD의 `gitPath` blob 해시와 같다.
2. `gitPath`가 `stagedPaths`, `workingPaths`, `untrackedPaths` 어디에도 없다.
3. `docsCommit..HEAD` 안에서 d를 건드린 커밋의 집합 T가 비어 있지 않다.
   - 범위의 커밋은 `git rev-list <docsCommit>..HEAD`가 돌려주는 모든 커밋이다.
   - "건드렸다"는 그 커밋의 `gitPath` 항목(blob ID 또는 없음)이 부모 중 하나라도와 다르다는 뜻이다. 병합 커밋도 판정 대상이다.
   - 정확한 git 질의 조합은 Planner가 정한다. 다만 읽기 전용 질의만 써야 하고, 4.3의 관찰 일관성 조건을 지켜야 한다.
4. T의 모든 커밋 c가 다음을 만족한다.
   - `state.commits`에 `commit===c`, `observationSource==='local-git'`인 항목이 있고, 그 항목의 `paths`에 `gitPath`가 있다.
   - 그 항목의 `taskId` task가 `committed`이고 무효화되지 않았다. 같은 `requestId`의 commit intent는 `succeeded`이다(`assignment.mjs:4`의 `completed`와 같은 조건).
   - 그 항목의 `acceptanceId`에 해당하는 수용 기록의 `approval.messageRef`가 이번 요청의 `approvalRef`와 같다. 또 그 수용 기록의 `approval.data.documents`가 이번 요청의 `documents`와 같다(JSON 동일). 즉 같은 승인 버전에서 만든 커밋이다.
5. 4.2의 진행 기록 형태 검사를 통과한다.

참고로 init 이후에는 HEAD가 기록된 커밋으로만 움직인다(3절 target 이동). 따라서 4의 "기록되지 않은 커밋"은 실제로는 docs 커밋과 init 시점 HEAD 사이에서 문서를 바꾼 커밋, 그리고 그 구간의 병합 커밋이다. 기록된 task 커밋은 단일 부모다(`git-evidence.mjs:137`).

### 4.2 진행 기록 형태 검사

입력은 두 가지다. 하나는 승인본 바이트로, docs 커밋의 blob이며 4.1의 공통 조건으로 해시가 `contentHash`와 같음이 확인된 것이다. 다른 하나는 현재 바이트다.

- 두 바이트를 UTF-8 fatal 모드로 디코드한다. 디코드에 실패하면 검사 실패다.
- `\n`으로 나눠 줄 목록을 만든다. `\r`은 줄 내용에 남긴다.
- 승인본의 각 줄 Lₐ는 현재본의 줄 L꜀에 순서를 지키며 하나씩 대응해야 한다. 대응 조건은 다음 둘 중 하나다.
  - Lₐ === L꜀
  - Lₐ가 `^(\s*[-*+] )\[ \](.*)$` 꼴이고, L꜀가 같은 앞부분과 같은 뒷부분 사이에 `[x]` 또는 `[X]`를 가진다.
- 현재본에서 대응되지 않은 줄은 추가된 줄로 보고 허용한다.
- 결과는 대응이 모두 이루어지면 참이다. 그래서 체크 해제(`[x]`→`[ ]`), 승인 줄의 수정·삭제·순서 변경은 모두 실패다(J8). 승인 때 있던 표 행이나 자리표시 줄을 제자리에서 고치는 것도 수정이므로 실패다(3절 실제 진행 기록 모양, J5).
- 대응은 앞에서부터 처음 맞는 줄을 고르는 탐욕 방식으로 판정해도 된다. 대응 조건이 줄 쌍에만 의존하기 때문이다.
- 이 함수는 순수 함수이고 `lib/runtime/git-evidence.mjs`에 둔다(J1). 이름은 Planner가 정한다.

### 4.3 코드 배치

- `lib/runtime/git-evidence.mjs`
  - `readAssignmentGitEvidence`(`:120-128`)는 `:125`에서 예외를 던지지 않는다. 문서마다 다음 관찰값을 붙여 돌려준다.
    - `currentHash`: 지금과 같다.
    - `headHash`: HEAD blob 해시
    - `touchingCommits`: 4.1의 T
    - `progressOnly`: 4.2의 결과
  - 커밋 자체를 읽는 데 실패하면 지금처럼 예외를 던진다. 예: docs 커밋이 아님, 경로 출력이 깨짐, 관찰 도중 target이 바뀜.
  - 추가 질의는 다음 범위 안에서 실행한다. 기존 `readGitEvidence`의 target·HEAD 재관찰(`:107-110`)을 따르고, 끝난 뒤 target을 다시 관찰해 바뀌었으면 예외를 던진다.
  - transport는 기존 기본 runner(`:22-26`)만 쓴다. 명령 JSON에서 Git 사실이나 runner를 받지 않는다(`:118-119` 주석 유지).
  - `readGitEvidence`와 `readCooperativeCommitGitEvidence`의 반환 형식은 바꾸지 않는다.
- `lib/runtime/assignment.mjs`
  - 4.1 판정을 공용 함수로 export한다. 예: `approvedDocumentsCurrent({state,documents,approvalRef,git})`. 이름과 반환 형식은 Planner가 정한다.
  - 반환값에는 통과 여부와 4.4의 실패 사유가 들어간다.
  - `:27`의 `o.currentHash===d.contentHash` 부분을 이 함수로 바꾼다. 나머지 조건(`hasExactPlanningKinds`, `docsCommit` 경로와 문서 일치, `observedHash`)은 그대로 둔다.
- `lib/runtime/cooperative.mjs`
  - `:208`의 `o.currentHash===d.contentHash` 부분을 같은 함수로 바꾼다(J3).
  - `:122`의 예외 → hold 매핑은 그대로 둔다.
- 상태 schema, 명령 입력 schema, 기록 필드는 바뀌지 않는다. 판정은 이미 저장된 `state.commits`, `state.acceptances`, `state.intents`, `state.tasks`만 읽는다.

### 4.4 hold 사유

rule ID는 모두 기존 `cooperative.documents`다(J4). reason은 (b) 경로에서 처음 실패한 조건에 따라 정한다.

| 실패 조건 | reason |
|---|---|
| 4.1(b)-1 또는 (b)-2 | `Uncommitted approved document changes require a task commit or a plan revision` |
| 4.1(b)-3 또는 (b)-4 | `Approved document changed outside CLI-recorded task commits under the same approval` |
| 4.1(b)-5(4.2) | `Approved document changes beyond progress records require a revised approval` |
| 그 밖의 문서 조건(`:27`) | 기존 문구 `Exact committed planning documents for the declared depth plus current bytes must match approval` |
| Git 관찰 예외 | 지금처럼 예외 문구(`cooperative.mjs:122`) |

- 기존 문구 `Current approved document hash mismatch`는 더 이상 나오지 않는다. tests와 references에서 이 문구를 고정한 곳은 없다(grep 0건).
- 관문 순서(`assignment.mjs:18-29`)는 바꾸지 않는다.
- 범위 변경 해소(`cooperative.mjs:208`)는 지금처럼 `ready=false`만 정하고 reason을 내지 않는다.

### 4.5 사용 안내 (F-b)

아래 문장은 영어로만 쓴다. `instruction-language` 테스트 대상이기 때문이다. 다듬는 것은 Implementer 재량이지만 의미는 같아야 한다.

- `shared/skill/references/planning-common.md:264` 첫 문장을 다음으로 바꾼다.
  > Installed workflow connects plan-mode document commits to Implementer assignment for every task of the workflow.
- 같은 단락의 `:270` `Record approved planning-document SHA-256 …` 문장 뒤에 다음을 추가한다.
  > For a later task, the CLI accepts current document bytes that differ from the approved hash only when they equal HEAD with no staged, unstaged or untracked change to the document, every commit since the docs commit that changed the document is a CLI-recorded task commit accepted under the same approval, and every approved line remains in order with only checkbox ticks (`[ ]` to `[x]`) and added lines; any other change holds as a plan revision.
- `planning-common.md:229` 첫 문장 뒤에 다음을 추가한다(J5).
  > Write task progress records by ticking checkboxes and adding lines (for example, append a status row instead of editing a placeholder row written at approval); editing, deleting or reordering approved lines is a plan revision.
- `shared/skill/references/handoff-common.md`의 `## Initial Implementer assignment through the cooperative CLI` 절에서, 6단계(`:153`) 뒤 `Approval/assignment are …` 단락(`:155`) 앞에 다음 단락을 추가한다. 제목과 anchor는 바꾸지 않는다(J9-b).
  > Later tasks of the same workflow repeat steps 4–6 with the same approval `documents` after the preceding task commits are recorded through the CLI; the document conditions follow [planning](planning.md#approved-cooperative-execution-path-within-the-repository).
- `handoff-prep-common.md:41`은 바꾸지 않는다. 진행 기록이 들어간 작업 트리 해시를 brief에 넣으라는 안내가 이미 있고 이 설계와 맞는다.

### 4.6 F-a: 낡은 통합 테스트 정비

대상은 `tests/node/runtime-git.integration.test.mjs:96-134`이며, `ARC_RUN_GIT_INTEGRATION=1`일 때만 실행된다.

- 원인: 'valid' workflow는 승인만 기록하고 task 계약 없이 배정한다(`:120-121`). 그래서 `assignment.mjs:25`에서 `cooperative.assignment-scope`로 hold되고 code가 3이 된다. base 133c2165에서도 같은 이유로 실패한다.
- 같은 이유로 `tampered`(`:126-128`)와 `mixed`(`:132`)의 hold도 문서 검사(`:27`)에 닿기 전 `:25`에서 난다. 그래서 원래 의도를 검증하지 못한다.
- 변경 내용
  - `:109`의 actor에 `role:'orchestrator'`를 넣는다. task 계약 기록은 Orchestrator 역할을 요구한다(`verification.mjs:73`). 같은 파일의 `:145,152`에서 이 역할로 init하는 선례가 있다.
  - 'valid', 'tampered', 'mixed' 각 workflow에서 승인 기록 직후 T1 task 계약을 기록한다. 형식은 `:155`를 따른다.
    - `paths`는 `code.mjs`, `requiredChecks`는 `:154` 형식의 descriptor
    - `approvalRef:'approved'`, `approvalVersion:1`, `documentVersion:1`, `scopeVersion:0`, `targetVersion:1`
  - 이 기록으로 revision이 1씩 밀리므로 `expectedRevision`과 `intent.revision` 단언(`:121-125`)을 맞춘다.
  - 'valid'는 allow, `persisted:true`, intent의 `docsCommit`·`documents`를 단언한다(기존 의도).
  - 'tampered'의 커밋하지 않은 spec 변경은 `ruleIds`에 `cooperative.documents`가 있는지 단언한다(AC12).
  - 'mixed'의 docs-only가 아닌 커밋은 `cooperative.documents`를 단언한다.
  - `fabricated`(`:128`)는 실제 rule ID를 확인한 뒤 단언한다. 예상은 `cooperative.assignment`이며 Planner가 확인한다.
  - 'early'(`:116-119`)는 task 계약이 없어도 의도대로 동작하므로 바꾸지 않는다. 문서 예외는 `cooperative.documents`, HEAD 이동은 `cooperative.target`이다.

### 4.7 F-c: 어느 환경에서나 도는 검증 명령

- 근거
  - `shared/skill/references/` 안의 패키지 관리자·선택 runner 명령은 upstream 유래 예시뿐이다: `writing-plans.md:118,129`(`pytest`), `test-driven-development.md:118,173,187-188,270,286`(`npm test`).
  - upstream 본문은 바꾸지 않는 것이 정책이다(`verification-common.md:10`).
  - 일반 규칙을 둘 자리가 없다.
- 변경: `shared/skill/references/verification-common.md`의 `**Command execution:**` 단락(`:14`) 끝에 다음 문장을 덧붙인다. 영어로 쓰고, 새 단락은 만들지 않는다(J9).
  > Plans and Implementer and Tester briefs name commands that run in every environment where the assigned executor runs them, including executors whose environment lacks tools available in the author's own shell: invoke the project's tools directly rather than through an optional wrapper the executor may not have (for example, the command a package-manager script wraps instead of the script alias), and use the test runner the project's tests are written for rather than an alternative runner the project does not declare (for example, a language's standard-library runner for tests written against it). When a needed tool may be missing in an executor environment, the brief names it so that its absence is reported as an environment block.
- 예시 문구는 예시일 뿐이다. 특정 언어, 패키지 관리자, 이 저장소를 요구하지 않는다(U3).
- `writing-plans.md`와 `test-driven-development.md`는 바꾸지 않는다. 이 ARC 규칙이 upstream 예시보다 우선한다(J7).
- 저장소 전용 명령 목록 파일은 추가하지 않는다(U3).

### 4.8 F-d: 순차 실행 파일 따로 실행

- 근거
  - `tests/node/run-suites.mjs:5`의 `SERIAL`은 `role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`다.
  - runner는 이 파일들을 `--test-concurrency=1`로 따로 실행한다(`:16-21`).
  - 현재 문서는 "known to interfere"일 때만 순차 실행을 허용하고(`verification-common.md:16`), 대체 검사 목록은 Planner가 적는다(`:22`).
  - final 모드 대체 검사에서 이 파일들을 다른 파일과 병렬로 돌리면 서로 간섭해 실패한다.
- 변경: `verification-common.md`의 `**Suite parallelism:**` 단락(`:16`) 끝에 다음 문장을 덧붙인다. 영어로 쓰고, 새 단락은 만들지 않는다(J9).
  > When the project's suite runner declares files that must run serially (for example, a serial list in the runner script), a Tester running any of those files outside that runner, including as substitute checks, runs them in a separate foreground command with the runner's concurrency set to one (for example, Node's `--test-concurrency=1`) and never in a parallel command with other files; plans and briefs that list such files keep them in that separate command.

### 4.9 상태 흐름 요약

```text
prepare assign-agent (task Tn)
  ├─ 기존 관문(target … assignment-scope) 그대로
  ├─ readAssignmentGitEvidence → docsCommit 검사·observedHash (실패 시 예외 → cooperative.documents)
  │    └─ 문서별 currentHash, headHash, touchingCommits, progressOnly
  ├─ approvedDocumentsCurrent
  │    ├─ currentHash == contentHash → 통과(첫 배정)
  │    └─ 아니면 (b)-1..5 → 실패 시 cooperative.documents + 4.4 reason
  └─ approval 관문(:29) 그대로 → allow cooperative.assignment-prepared
record task(scope-change marker 해소, cooperative.mjs:208)
  └─ 같은 approvedDocumentsCurrent 사용
```

## 5. 파일·계약 변경 표

| 파일·계약 | 변경 여부 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/git-evidence.mjs` | 변경 | 4.2 형태 검사 함수, 4.3 관찰값 추가, `:125` 예외 제거 |
| `lib/runtime/assignment.mjs` | 변경 | 4.3 공용 판정 함수, `:27` 조건 |
| `lib/runtime/cooperative.mjs` | 변경 | 4.3 `:208` 조건. `:122` 매핑은 그대로 |
| `lib/runtime/acceptance.mjs`, `verification.mjs`, `schema.mjs`, `cooperative-schema.mjs`, `bootstrap.mjs`, `store.mjs`, `evaluate.mjs` | 변경 없음 | 기록 필드, schema, 관문 순서가 그대로임. 판정은 저장된 기록만 읽음 |
| `shared/skill/runtime/` 안 위 3개 사본 | 변경(재생성) | `node scripts/update-runtime-assets.mjs`. 직접 고치지 않음 |
| `shared/skill/references/planning-common.md` | 변경 | 4.5 `:229`, `:264`, `:270` |
| `shared/skill/references/handoff-common.md` | 변경 | 4.5 단락 1개. 제목과 anchor는 그대로 |
| `shared/skill/references/verification-common.md` | 변경 | 4.7 `:14`, 4.8 `:16` 단락 끝에 문장 추가 |
| `shared/skill/references/handoff-prep-common.md`, `commit-common.md` | 변경 없음 | 기존 규칙과 맞음(4.5) |
| `shared/skill/references/writing-plans.md`, `test-driven-development.md` | 변경 없음 | upstream 본문 정책(J7) |
| `claude/`·`codex/`·`gemini/`·`grok/` `skill/references/*.md` | 변경 없음 | `handoff.md:128` 제목은 shared 제목과 같아 그대로 맞음. 나머지 바뀌는 문장은 모두 shared 쪽 |
| `tests/node/runtime-git.integration.test.mjs` | 변경 | 4.6 F-a, 9절 I1–I4 |
| `tests/node/runtime-assignment.test.mjs` | 변경 | 9절 S1–S7 |
| 형태 검사 단위 테스트 | 추가 또는 기존 파일에 추가 | 9절 P1–P7. 파일은 Planner가 정함 |
| 범위 변경 해소 테스트 | 추가 | 9절 M1. 파일은 Planner가 정함 |
| cooperative 명령 입력·저장 상태 계약 | 변경 없음 | 새 필드 없음 |
| hold rule ID 목록 | 변경 없음 | reason만 추가하거나 바꿈(4.4) |
| 저장소 전용 명령 파일(`AGENTS.md` 등) | 추가하지 않음 | U3 |
| Configure 설정 형식, `package.json`, 릴리스 | 변경 없음 | 범위 밖 |

## 6. 동반 갱신

| 대상 | 조치 | 근거 |
|---|---|---|
| `shared/skill/runtime/{git-evidence,assignment,cooperative}.mjs` | `node scripts/update-runtime-assets.mjs` | 선례 `docs/superpowers/specs/2026-11-30-cooperative-bounded-depth-design.md:157` |
| `tests/node/runtime-versions.test.mjs:11` | `baselineHash`를 새 `runtimeHash`로 다시 고정. `:9-10`은 그대로 | 선례 같은 문서 `:159` |
| `cooperative-9` 라벨 | 변경 없음(J6) | 상태 형식이 그대로임. 선례 J6 |
| `tests/node/fixtures/instruction-contracts.json:188,200` | `git-evidence.mjs` 두 해시(shared 사본과 lib)를 다시 고정 | 이 fixture에는 `assignment.mjs`, `cooperative.mjs`와 바뀌는 references 3개가 없음(grep 0건) |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs`로 다시 만든 뒤 `node scripts/update-manifest.mjs --check` | 런타임 3×2줄, references 3줄 |
| `tests/node/fixtures/installed-layout-golden.json` | `node tests/node/fixtures/installed-layout.mjs --write` | 모든 조합의 `skills/arc/runtime/*` 3개, `skills/arc/references/{planning,handoff,verification}-common.md`. 예: `verification-common.md` `:35,115,201,287,367,447,533` |
| `tests/node/plan.test.mjs:227-236` | 생성 skill 바이트가 바뀌면 `renderingBaseline`을 다시 고정 | `:243` `generated.skill`. references는 들어가지 않음(선례 `docs/superpowers/plans/2026-11-30-cooperative-bounded-depth.md:318`). 런타임 파일이 들어가는지는 R-P1 |
| `tests/node/fixtures/rule-pins.json` | 변경 없음 | pin은 공백을 정규화한 부분 문자열 포함 검사다(`tests/node/rule-pins.test.mjs:17,67-70`). `:6580,6610`의 고정 문장은 단락 첫 문장이므로 끝에 덧붙여도 유지됨. 모든 문장에 pin을 요구하는 검사는 없음(테스트 4개: `:43,67,129,171`) |
| `tests/node/test-scope-contract.test.mjs:189-211` | 변경 없음 | 단락 순서(`Final mode` → `Command execution` → `Suite parallelism` → `Read-only reverse dependency search`)를 단언함. 새 단락 없이 덧붙이므로 유지됨(J9) |
| `tests/test_claude_payload.py:392-398` | 변경 없음 | `handoff.md` 절 제목 목록을 고정함(`'Initial Implementer assignment through the cooperative CLI'`). 제목을 유지하므로 영향 없음. Python 테스트에는 이 3개 references의 다른 문구 고정이 없음 |
| `tests/node/instruction-language.test.mjs` | 변경 없음 | 추가 문장이 영어이므로 통과해야 함 |

## 7. 설치 후 조치와 진행 중 workflow 이관

- Configure를 다시 실행할 필요는 없다. 설정 형식이 그대로이므로 Status → Upgrade로 현재 구성을 다시 적용한다. 재적용이 멈췄거나 중단됐거나 상태를 알 수 없을 때만 Configure → Apply를 쓴다(`docs/harness-operation.md:84`).
- runtimeHash가 바뀌므로, 업그레이드 전에 시작한 cooperative workflow는 `cooperative.versions`로 멈춘다(`docs/harness-operation.md:94`).
- 새로 init해도 이전 workflow가 기록한 T1 커밋은 새 상태에 없다. 그래서 문서가 진행 기록으로 바뀌었다면 4.1(b)-4에서 hold된다.
  - 진행 중 workflow는 지금처럼 cooperative 배정 없이 끝내거나, 끝낸 뒤 업그레이드한다.
  - 이전 커밋을 가져오는 기능은 만들지 않는다(비목표).
- host와 bridge가 서로 다른 runtime을 섞어 쓰지 않도록, 설치된 모든 플랫폼을 함께 갱신한다.
- 이 작업 자체는 설치된(변경 전) runtime으로 진행하므로, 이 workflow의 두 번째 이후 task 배정은 직전 작업처럼 cooperative 배정 없이 진행한다.

## 8. 수용 기준

- AC1. 같은 workflow에서 T1이 CLI로 수용·커밋(기록됨)되고, 그 커밋이 plan에 체크박스 표시와 줄 추가만 했으면, T1에 의존하는 T2의 `prepare assign-agent`가 `cooperative.assignment-prepared`로 allow한다. 이때 현재 바이트는 HEAD와 같고 문서에 커밋하지 않은 변경이 없다(G1).
- AC2. 첫 배정(현재 바이트 = 승인 해시)의 allow·hold 결과와 관문 순서가 지금과 같다. 기존 배정 단위 테스트를 통과한다(G2).
- AC3. 문서가 staged, unstaged, untracked 상태이거나 현재 바이트가 HEAD blob과 다르면 `cooperative.documents`로 hold하고 reason은 `Uncommitted approved document changes require a task commit or a plan revision`이다(G3).
- AC4. 문서를 바꾼 커밋 중 하나가 `state.commits`에 없거나, local-git 관찰이 아니거나, commit intent가 `succeeded`가 아니거나, task가 무효화됐거나, 수용 기록의 승인 `messageRef`·`documents`가 이번 요청과 다르면 `cooperative.documents`로 hold하고 reason은 `Approved document changed outside CLI-recorded task commits under the same approval`이다. 병합 커밋이 문서를 바꾼 경우도 같다(G3).
- AC5. 기록된 커밋이 승인 줄을 수정·삭제·순서 변경했거나, 체크를 해제했거나, UTF-8이 아닌 바이트를 남겼으면 `cooperative.documents`로 hold하고 reason은 `Approved document changes beyond progress records require a revised approval`이다(G3).
- AC6. 형태 검사는 `[ ]`→`[x]`/`[X]`와 줄 추가만 허용하고 CRLF 줄을 그대로 비교한다(4.2).
- AC7. 범위 변경 marker 해소(`cooperative.mjs:201-214`)는 AC1 조건에서 해소되고, AC3–AC5 조건에서는 해소되지 않는다(G5).
- AC8. 명령 입력 schema와 저장 상태 형식이 바뀌지 않는다. 새 필드가 없고, `cooperative-9`이며, 기존 상태 파일이 `validateCooperativeState`를 통과한다(G2).
- AC9. 변경된 코드에 플랫폼 식별자 조건이 없다(G4).
- AC10. 4.5의 문장이 영어로 들어가고, `handoff-common.md`와 플랫폼 `handoff.md`의 절 제목·anchor가 그대로다. `instruction-language`와 `test_claude_payload.py` 테스트를 통과한다.
- AC11. (F-a) `ARC_RUN_GIT_INTEGRATION=1`에서 `cooperative CLI verifies exact approved document commit before durable assignment intent`가 통과한다. 'valid'는 task 계약을 기록한 뒤 allow한다.
- AC12. (F-a) 같은 테스트의 'tampered'와 'mixed' hold가 `cooperative.documents`를 포함한다는 단언이 있고, 그 단언이 통과한다.
- AC13. (F-c) `verification-common.md`의 `**Command execution:**` 단락 끝에 4.7 문장이 있다. 그 문장은 특정 언어, 패키지 관리자, 저장소를 요구하지 않고 예시만 든다. `writing-plans.md`와 `test-driven-development.md`의 바이트는 바뀌지 않는다.
- AC14. (F-d) `**Suite parallelism:**` 단락 끝에 4.8 문장이 있고, `test-scope-contract`의 단락 순서 테스트와 `rule-pins` 테스트를 통과한다.
- AC15. 6절의 동반 갱신을 마친 뒤 `runtime-versions`, `installed-layout-golden`, `plan`, `instruction-contracts` 관련 테스트와 MANIFEST 검증을 통과한다.

## 9. 필요한 테스트 사례

| ID | 파일(예정) | 사례 | AC |
|---|---|---|---|
| S1 | `tests/node/runtime-assignment.test.mjs` | 첫 배정 경로 회귀: current = contentHash → allow. current ≠ contentHash이고 `touchingCommits`가 비어 있음 → hold | AC2 |
| S2 | 같은 파일 | 기록된 T1 커밋 + `progressOnly:true` + current = head + 경로 상태 깨끗함 → allow | AC1 |
| S3 | 같은 파일 | `workingPaths`, `stagedPaths`, `untrackedPaths` 각각, 또는 current ≠ head → hold + AC3 reason | AC3 |
| S4 | 같은 파일 | `touchingCommits`에 기록 없는 커밋이 있음 → hold + AC4 reason | AC4 |
| S5 | 같은 파일 | 기록된 커밋이지만 수용 기록의 approval `messageRef` 또는 `documents`가 다름 → hold | AC4 |
| S6 | 같은 파일 | 기록된 커밋이지만 intent가 `succeeded`가 아니거나, task가 `invalidated`이거나, 커밋 `paths`에 문서가 없음 → hold | AC4 |
| S7 | 같은 파일 | `progressOnly:false` → hold + AC5 reason | AC5 |
| P1–P7 | 형태 검사 테스트(Planner가 정함) | P1 동일 → 참, P2 `[ ]`→`[x]`/`[X]` → 참, P3 줄 추가(중간·끝) → 참, P4 체크 해제 → 거짓, P5 승인 줄 수정·삭제·순서 변경(승인 때 있던 표 행 수정 포함) → 거짓, P6 CRLF 줄 유지·변경, P7 UTF-8이 아닌 바이트 → 거짓 | AC5, AC6 |
| M1 | 범위 변경 해소를 다루는 기존 파일(Planner가 정함) | 첫 커밋 뒤 진행 기록만 있음 → marker 해소. 승인 줄 수정 → 미해소 | AC7 |
| I1 | `tests/node/runtime-git.integration.test.mjs` | 실제 git: docs 커밋 → init → 승인 → T1·T2 계약(T2는 T1에 의존, 둘 다 `task.paths`에 plan 포함) → T1 배정·결과·check·accept·commit(plan 체크 표시 + 진행 기록 행 추가) → T2 배정 allow | AC1 |
| I2 | 같은 파일 | I1에서 T1 커밋에 승인 줄 수정 포함 → T2 hold(AC5 reason) | AC5 |
| I3 | 같은 파일 | docs 커밋과 init 사이의 CLI 밖 커밋이 plan을 바꿈 → hold(AC4 reason) | AC4 |
| I4 | 같은 파일 | I1에서 T1 커밋 뒤 plan에 커밋하지 않은 체크 표시 → hold(AC3 reason) | AC3 |
| F1 | 같은 파일 `:96-134` | 4.6 F-a 정비 | AC11, AC12 |
| D1 | 기존 문서 테스트 | `instruction-language`, `test-scope-contract`, `rule-pins`, `instruction-layout`, `installed-layout-golden`, `python3 -m unittest` | AC10, AC13–AC15 |

- I1–I4는 `:136`의 수용·커밋 흐름을 재사용할 수 있다. 시나리오를 하나로 묶을지 나눌지는 Planner가 정한다.
- 이 저장소에서 검증 명령을 적을 때는 4.7을 따른다.
  - `node tests/node/run-suites.mjs`
  - `node scripts/update-manifest.mjs --check`
  - `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs`
  - Python은 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest`
  - `SERIAL` 파일은 4.8대로 `--test-concurrency=1`로 따로 실행한다.

## 10. 결정 기록

사용자 원문:
- 범위: "F-b(2)만 진행", "F-c는 너가 말한대로 진행해. 그럼 고쳐야 할것들 포함해서 F-b(2)랑 같이 다시 시작해."
- 방식·위치·F-c: "U1: D, U2: 이 브랜치에서 진행, U3: 일반 규칙(이 저장소에만 한정하지 말고 일반적인 상황 가정)"
- 시작 확인: 섹션별 확인을 생략하고 시작 확인만 받고 진행하는 안을 선택함("2")

| ID | 결정 | 고른 안 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| U1 (사용자) | 후속 배정에서 문서를 인정하는 방식 | D: 기록된 커밋 체인 + 기계적 진행 기록 형태 검사 | A 정규화 해시: 진행 기록 절 제목이 언어에 따라 다르고 자유 서술 메모를 구분할 수 없음. 승인 입력 schema가 바뀌고 커밋하지 않은 수정도 통과함. B task마다 재승인: approval은 docs-only 커밋을 요구하는데(`git-evidence.mjs:94`) 별도 docs 커밋은 금지됨(`planning-common.md:229,237`). approval 기록이 task 증거를 무효화하고(`cooperative.mjs:197`) "진행 기록은 재승인 불필요" 규칙과 충돌함. C 커밋 체인만: 기록된 커밋 안의 진행 기록이 아닌 수정도 통과해 보장이 약해짐 | schema 변경 없음. 승인 줄 수정·삭제는 런타임이 막음. 추가된 줄의 의미는 Orchestrator 수용 증언에 기댐(`acceptance.mjs:14`와 같은 한계) |
| U2 (사용자) | 작업 위치 | 현재 브랜치 `fix/cooperative-bounded-depth`에서 바로 진행, PR #92에 커밋 추가 | 새 브랜치를 쌓음: 사용자가 고르지 않음. master에서 시작: PR #92가 바꾼 `assignment.mjs:27`, baselineHash, golden, MANIFEST와 충돌함 | PR #92 범위가 넓어짐. 동반 갱신 값은 c53d4a8c를 기준으로 다시 고정함 |
| U3 (사용자) | F-c 범위 | 일반 규칙만. 실행자와 프로젝트 전반을 가정하고, 저장소 전용 명령 파일은 만들지 않음 | 저장소 전용 명령 목록 파일 추가: 사용자가 고르지 않음. 다른 프로젝트에는 쓸모가 없음 | `verification-common.md` 문장 하나. 구체적인 명령은 예시로만 듦 |
| J1 | 판정 배치 | 바이트 형태 검사는 `git-evidence.mjs`, 출처 검사는 `assignment.mjs`의 순수 함수 | 모두 git-evidence에 둠: 상태를 받지 않는 관찰 모듈이 상태를 읽게 됨. 모두 assignment에 둠: 순수 관문이 승인본 바이트를 다뤄야 함 | 관찰과 관문을 나누는 기존 구조 유지 |
| J2 | 수용 입력의 "진행 기록만" 증언 필드 | 추가하지 않음 | 추가: 수용 자체가 staged 내용에 대한 Orchestrator 증언이고(`commit-common.md:13`), 필드를 더해도 여전히 operator-attested라 검증력이 늘지 않음. 입력 schema만 바뀜 | 입력 계약 그대로 |
| J3 | 범위 변경 해소 판정 | 같은 공용 함수를 씀 | 그대로 둠: 첫 커밋 뒤 scope 변경 marker를 해소할 수 없음 | `cooperative.mjs:208` 한 곳 변경 |
| J4 | hold 식별 | 새 rule ID 없이 `cooperative.documents` 아래 reason만 나눔 | 새 rule ID: rule 목록과 문서 변경이 늘어남. 기존 예외 매핑(`cooperative.mjs:122`)과 어긋남 | rule ID 목록 불변 |
| J5 | 진행 기록 작성 안내 | `planning-common.md:229`에 "체크박스 표시와 줄 추가, 승인 때 쓴 자리표시 행은 고치지 말고 새 행 추가, 승인 줄 수정은 개정" 추가 | 안내 없음: 직전 plan처럼 승인 때 있던 상태 표 행을 제자리에서 고치면(3절) D 판정이 hold함 | 기존 "approved contract 보존"을 구체화함. 이 작업의 plan도 상태 표를 행 추가 방식으로 쓴다 |
| J6 | 런타임 버전 라벨 | `cooperative-9` 유지, `baselineHash`만 다시 고정 | 라벨 올림: 해시 비교로 이미 막히므로 새로 막히는 경우가 없고 여러 곳을 더 바꿔야 함 | 선례 J6과 같음 |
| J7 | upstream 예시 문서 | `writing-plans.md`, `test-driven-development.md`를 바꾸지 않음 | 예시 명령을 바꿈: upstream 본문 불변 정책(`verification-common.md:10`)에 어긋남 | ARC 규칙이 우선함을 4.7 문장으로 보장 |
| J8 | 체크 해제 | 실패로 봄 | 허용: 표시를 되돌리는 것을 진행 기록으로 볼 근거가 없음 | 형태 검사가 방향을 가림 |
| J9 | 문서 삽입 방식 | (a) F-c·F-d 문장은 기존 단락 끝에 덧붙임. (b) `handoff-common.md` 절 제목·anchor는 유지 | 새 단락: `test-scope-contract.test.mjs:209`가 단락 순서를 단언함. 제목 변경: `tests/test_claude_payload.py:396`과 플랫폼 `handoff.md:128` 제목이 고정되어 있음 | 테스트와 pin을 바꾸지 않음 |

builder check: Orchestrator가 저장·검토 중 수행함(공용 판정 함수가 `assignment.mjs`와 `cooperative.mjs`에 걸친 공유 계약이기 때문). 직전 plan의 실제 진행 기록 diff(`05c63172..c53d4a8c`)를 4.2 규칙에 대어 보니, 승인 때 있던 상태 표 행을 제자리에서 고쳐 hold되는 경우가 나왔다. 그래서 3절 근거, 4.2, 4.5 J5 문장, P5, J5를 고쳤다. 그 밖에 구현자가 추측해야 하는 지점(함수 이름, git 질의 조합, plan.test 범위, fabricated rule ID)은 11절에서 Planner 확정 항목으로 남겼다.

## 11. 남은 확인

- R-P1. `tests/node/plan.test.mjs:243`의 `generated.skill`에 `skills/arc/runtime/*` 바이트가 들어가는지 확인한다. 들어가면 `renderingBaseline` 8개를 다시 고정한다. 소스에서 확정하지 못했다.
- R-P2. 4.1(b)-3의 "건드린 커밋"을 병합 커밋까지 포함해 빠짐없이 나열하는 읽기 전용 git 질의 조합(예: `rev-list` + 부모별 `ls-tree`/`diff-tree`)과, 질의 수 상한·시간 상한을 정한다. Planner가 정하고 I3로 검증한다.
- R-P3. 4.6 `fabricated` 사례의 실제 rule ID를 확인한다(예상은 `cooperative.assignment`).
- R-T1. 전체 회귀에서 `Current approved document hash mismatch` 문구나 `readAssignmentGitEvidence` 예외에 기대는 다른 테스트가 없는지 Tester 단계에서 확인한다. grep으로는 0건이었다.
