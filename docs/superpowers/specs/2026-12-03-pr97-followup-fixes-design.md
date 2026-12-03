# PR #97 후속 수정 설계

- 날짜: 2026-12-03
- 개정: v2 — 승인본 v1(sha256 a2ff745c…c20c6d) 뒤 plan 단계에서 D1(사용자 결정)과 rule pin 사실 정정을 반영
- 작업 위치: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/cooperative-pending-revision`, 기준 HEAD `c8a60e90`
- 깊이: Planned (짧은 설계 → 계획). 이 문서의 "접근" 항목이 결정 기록 역할을 한다.
- 기준 문서: `docs/superpowers/specs/2026-12-03-cooperative-pending-revision-design.md`(이하 "원 spec")

## 1. 목적과 범위

PR #97(cooperative 미커밋 spec/plan 개정)에서 찾은 후속 결함 네 개(후보 3, 5, 6, 1)를 한 Planned 요청으로 고친다. 사용자 결정(2026-12-03)에 따라 현재 브랜치에서 작업한다.

- 포함: 후보 3(사본 저장 뒤 임시 파일 정리 실패), 5(R1보다 앞선 Git 관찰 예외), 6(`planning-common.md` 문장 모순), 1(삭제된 승인 줄의 재추가)
- 제외: 후보 2, 4, 7(고칠 가치가 없거나 범위 밖으로 판정). 원 spec 본문 수정, 릴리스, 전체 회귀
- 새 hold rule ID, 새 reason 문구, 새 명령 입력 필드는 만들지 않는다.

## 2. 후보 3: `save-revision` 임시 파일 정리 실패

### 문제

`lib/runtime/handoff-record.mjs:132-134`의 `finally { await fs.rm(temporaryFile, {force: true}); }`에 catch가 없다. `fs.link`(:122)가 성공해 사본이 만들어진 뒤에 `rm`이 실패하면, 예외가 바깥 catch(:135)로 가서 `handoff_write_failed` hold(:143)를 낸다. 사본은 이미 있다. 다시 실행하면 EEXIST 경로에서 바이트가 같아 allow(`created:false`)가 되므로 상태가 맞지 않는 hold다. 같은 파일 :59의 `writeHandoffRecord`는 `.catch(() => {})`로 이 문제를 이미 막고 있다.

### 접근

- 선택: :133을 `await fs.rm(temporaryFile, {force: true}).catch(() => {});`로 바꿔 :59와 맞춘다. allow, deny(`revision_exists`), 예외 경로 모두에서 정리 실패가 결과를 바꾸지 않는다.
- 기각: 정리 실패를 경고 필드로 출력. `save-revision` 출력 계약이 바뀌고, 남는 `.revision-<uuid>.tmp`는 `validRevisionName`(영숫자로 시작해야 함) 때문에 사본으로 읽히지 않으므로 알릴 이유가 약하다.
- 기각: link 성공 여부로 바깥 catch를 분기. 정리 실패 하나를 처리하려고 제어 흐름이 복잡해진다. :59와도 일관되지 않는다.

### 수용 기준

- F3-1: link 성공 뒤 `rm`이 실패해도 `{decision:'allow', created:true, path, contentHash}`를 돌려주고 사본 바이트가 원본과 같다.
- F3-2: 같은 입력으로 다시 실행하면 `allow`, `created:false`다(기존 동작 유지).
- F3-3: `revision_exists` deny와 쓰기 실패 hold에서 `rm`이 실패해도 원래 결과와 reasonCode가 유지된다.

### 테스트 (`tests/node/runtime-handoff-record.test.mjs`)

- `handoff-record.mjs`는 `import fs from 'node:fs/promises'`(기본 export 객체)를 쓰므로 `node:test`의 `mock.method(fs, 'rm')`로 `rm`이 reject하게 만들고 F3-1~F3-3을 확인한다(J3-1).

## 3. 후보 5: R1보다 앞서 나오는 Git 관찰 예외

### 문제

`lib/runtime/cooperative.mjs:151-155`는 `readGit` 예외를 바로 `cooperative.documents` hold로 바꾼다. 그래서 R1(`lib/runtime/assignment.mjs:105-108`, :161의 `evaluateDocumentRevisionApproval`이 실행)은 실행되지 않는다. 원 spec §6.1과 §6.2는 R1→R5 순서를 정하고, Git 관찰 예외는 R2 자리에서 `cooperative.documents`로 hold하도록 한다. 두 경우 모두 hold지만, R1이 실패해야 하는 요청이 다른 rule ID(`cooperative.documents`)와 다른 reason을 받는다.

### 접근

- 선택: `cooperative.mjs`는 예외를 `revisionGitError`(메시지)로 잡아 둔다. 예외가 났으면 사본 읽기를 건너뛰고 `evaluateDocumentRevisionApproval({state,request,git,gitError,copies})`를 부른다. 함수 안에서는 R1 검사 바로 뒤, R2의 다른 조건보다 먼저 `gitError`가 있으면 `hold(state,'documents',gitError)`를 돌려준다. 순서 규칙이 한 함수 안에만 있게 된다.
- 기각: R1을 `cooperative.mjs`에서 `readGit` 앞에 따로 검사. 규칙 로직이 두 곳에 생겨 어긋날 수 있다.
- 기각: R1만 따로 export해 먼저 호출. 공개 함수가 늘어나고, 순서 보장이 호출자에게 넘어간다.
- 기각: spec을 코드에 맞춰 "Git 예외가 R1보다 앞선다"로 고침. 승인된 원 spec §6.1의 순서를 바꾸게 되고, R1 판정은 Git 없이도 가능하다.

### 수용 기준

- F5-1: `readGit`이 예외를 던지고 R1 조건도 실패하는 요청(같은 `messageRef`, 높지 않은 version, Orchestrator 아님)은 `ruleIds:['cooperative.approval']`, reason `Document revision requires a new Orchestrator approval statement and higher versions`로 hold한다.
- F5-2: `readGit` 예외가 나고 R1은 통과하면 `ruleIds:['cooperative.documents']`와 예외 메시지로 hold한다(기존 결과 유지).
- F5-3: 두 hold 모두 상태(tasks/checks/acceptances/commits)를 바꾸지 않는다. 예외 경로에서는 사본을 읽지 않는다.

### 테스트

- `tests/node/runtime-cooperative.test.mjs`: 예외를 던지는 `readGit`을 주입해 F5-1, F5-2를 확인한다. `readCopy` 호출이 0회인지도 단언한다.
- `tests/node/runtime-assignment.test.mjs`: `evaluateDocumentRevisionApproval`에 `gitError`를 주고 R1 실패/통과 두 경우를 단위 테스트한다.

## 4. 후보 6: `planning-common.md` 문장 모순

### 문제

`shared/skill/references/planning-common.md:284`의 앞 문장은 "every commit since the docs commit that changed the document is a CLI-recorded task commit accepted under the same approval"을 요구한다. 같은 문단의 뒷 문장은 "The commits accepted under any approval of the same original documents remain recognized"라고 한다. 코드(`assignment.mjs:20-36` `documentLineage`, :56-64 `recognizedCommit`의 `approvals.some(...)`)와 원 spec §5.2-4는 뒷 문장을 따른다. 앞 문장은 2026-12-01 later-assignment spec에서 넘어온 옛 문구다.

### 접근

- 선택: 앞 문장의 "accepted under the same approval"을 "accepted under an approval of the same original documents"로 바꾸고, 중복이 된 뒷 문장을 지운다.
- 기각: 뒷 문장만 남기고 앞 문장 유지. 독자가 두 기준 가운데 하나를 고르게 된다.
- 기각: 코드를 앞 문장에 맞춤. 재승인 뒤 T1 커밋 인정(원 spec §5.2, AC6/AC12)이 깨진다.

### 수용 기준

- F6-1: `planning-common.md`에 커밋 인정 기준이 한 가지로만 적혀 있고 코드와 같다.
- F6-2: 생성물(설치 golden, manifest)이 새 문장과 맞고 rule pin 테스트가 통과한다.

### 테스트

- 코드 테스트는 추가하지 않는다(문서만 변경). `tests/node/fixtures/rule-pins.json`은 바뀌는 두 문장을 고정하지 않는다(Planner 확인, grep 0건). `rule-pins`·`instruction-*`·`installed-layout-golden`·`manifest` 테스트로 확인하고, `rule-pins.test.mjs`가 실패하면 멈추고 보고한다.

## 5. 후보 1: 승인 개정에서 삭제한 줄의 재추가

### 문제

`lib/runtime/git-evidence.mjs:119-138`의 `progressRecordsOnly(approved,current)`는 승인 줄이 순서대로 남아 있는지만 본다. 빈 체크박스 tick과 추가 줄은 허용한다. 수용·커밋 준비 때는 :358-359에서 "최신 승인 사본 vs staged"로 비교하고(`acceptance.mjs:60`), 배정 때는 :304-309에서 "사본 vs 작업 파일"로 비교한다. 개정 v2가 원본 v1의 줄 L을 지운 뒤 staged 문서가 L을 다시 넣어도 "추가 줄"로 통과한다. 원 spec §5.3은 이 한계를 인정했다.

### 판단

- 진행 기록 규칙은 원래 승인 문서에 아무 내용이든 새 줄을 추가하도록 허용한다. 따라서 "승인에 없는 내용이 추가되는 것"은 막지 못하며, 이 설계도 그 규칙은 바꾸지 않는다.
- 이 수정은 그중 한 경우만 막는다. **승인 개정이 명시적으로 없앤 줄을 되돌리는 것**이다. 오래된 작업본을 기준으로 편집하거나 충돌을 해결할 때 기계적으로 생기기 쉽고, 승인 결정을 뒤집는다는 점에서 일반 추가보다 해롭다.
- 바꿔 쓴 표현으로 다시 넣는 의도적 우회는 막지 못한다(Reviewer 검토 몫). 비용이 작고 비개정 문서에 영향이 없으므로 고칠 가치가 있다고 판단한다.

### 기준선 정의

- **추가 줄**: 지금처럼 **최신 승인본**(개정 문서면 최신 승인 사본, 아니면 docs 커밋 blob)과 비교 대상(staged 또는 작업 파일)을 탐욕 매칭할 때 승인 줄에 대응하지 않은 비교 대상 줄. 매칭 방식(정확히 같은 줄, `[ ]`→`[x]`/`[X]`)은 바꾸지 않는다.
- **은퇴 줄 집합**: 같은 승인 줄기에서 **이전 승인본 모두**(docs 커밋의 원본 blob과, 최신 개정을 뺀 모든 개정 사본)에 있던 줄의 정규화 키 합집합에서, 최신 승인본 줄의 정규화 키를 뺀 집합이다. HEAD나 개정 직전 작업본은 기준이 아니다. 승인된 바이트만 기준으로 삼는다.
- **정규화 키**: 앞뒤 공백을 지우고, `^[-*+] \[[ xX]\]`를 `[ ]` 형태로 맞춘다(삭제된 `- [ ] T3`를 `- [x] T3`로 다시 넣는 것도 잡는다).
- **제외**: 키에 Unicode 글자·숫자(`/[\p{L}\p{N}]/u`)가 없는 줄(빈 줄, 코드 펜스, `---`, 표 구분선)은 은퇴 줄로 보지 않는다. 진행 기록에서 흔히 쓰는 구조 줄의 오탐을 막는다.
- **판정**: 추가 줄 가운데 정규화 키가 은퇴 줄 집합에 있는 줄이 하나라도 있으면 진행 기록이 아니다(`false`).
- 집합 비교라서, 최신본에 같은 키가 아직 남아 있는 줄(여러 작업에 반복되는 단계 문구 등)을 다시 넣는 것은 잡지 않는다(한계, J1-3).

### 기존 비개정 규칙에 대한 영향

- 개정이 없는 문서는 이전 승인본이 없으므로 은퇴 집합이 비어 있다. 판정은 지금과 같다.
- `readPlanDocumentStatus`(`git-evidence.mjs:236`)는 줄기 개념이 없는 경로이므로 바꾸지 않는다.
- 미커밋 개정(원 spec §5.3 P)은 정확한 바이트를 요구하므로 영향이 없다.

### 접근

- 선택: `progressRecordsOnly(approved,current,{retired=[]}={})`. `retired`는 이전 승인본 Buffer 배열이고, 디코딩에 실패하면 `false`다. 인자를 생략하면 지금과 같다. 호출 지점 두 곳에 이전 승인본을 전달한다.
  - `assignment.mjs` `lineageRevisions`: 각 항목에 `retiredCopies: d.revisions.slice(0,-1).map(({copyPath,contentHash})=>({copyPath,contentHash}))`를 추가한다.
  - `git-evidence.mjs` `readAssignmentGitEvidence` 개정 분기(:304-309): docs 커밋 blob을 읽고 `document.contentHash`와 해시를 대조한다(다르면 예외, 비개정 분기 :312와 같음). `retiredCopies`는 각각 `readApprovedCopy`로 읽고, 읽지 못하거나 해시가 다른 이전 사본은 은퇴 줄 계산에서 뺀다(D1). `copyValid`는 지금처럼 최신 사본만으로 정한다.
  - `cooperative.mjs:82-83`: `readCommitGit`에 넘기는 문서에 `originalHash`, `retiredCopies`를 추가한다.
  - `git-evidence.mjs` `readCooperativeCommitGitEvidence`의 `copyPath!==null` 분기(:349-350): 같은 방식으로 원본 blob(`document.commit`, `originalHash` 대조, 다르면 예외)과 이전 사본을 읽는다. 읽지 못한 이전 사본은 같은 방식으로 뺀다. `copyPath===null` 분기는 바꾸지 않는다.
  - hold reason은 기존 문구를 쓴다. 최신 사본 문제면 `Approved revision copy is missing or does not match its approved hash`, 은퇴 줄 재추가면 수용에서 `Staged approved documents differ from the approved content beyond progress records`, 배정 C에서 `Approved document changes beyond progress records require a revised approval`.
- 기각: 원본과 최신 사본만 비교. 중간 개정이 추가했다가 다음 개정이 지운 줄의 복원을 놓친다.
- 기각: 개정 문서에서는 추가 줄을 모두 금지. 정상 진행 기록(메모·결과 줄)이 막힌다.
- 기각: 추가 줄을 특정 절이나 접두어로 제한. 비개정 규칙까지 바꾸는 새 제품 결정이고, 기존 계획 문서 관례를 깬다.
- 기각: 고치지 않고 한계로 둠. 사용자가 수정을 선택했다. 비용이 작고 비개정 경로에 영향이 없다.
- 선택(D1, 사용자 결정 2026-12-03): 읽지 못한 이전 사본은 은퇴 줄 계산에서 뺀다. 원본 blob은 Git에 있어 항상 포함되고, 최신 사본 검사는 지금처럼 fail-closed다. 원 spec AC7의 "현재 HEAD 재승인 복구"(S-reapprove 통합 테스트)를 유지하기 위해서다.
- 기각(D1): 이전 사본을 읽지 못하면 COPY로 hold(fail-closed). 사본을 잃은 뒤 재승인해도 hold되어 AC7 복구 경로가 막히고, 같은 바이트를 구할 수 없으면 workflow를 새로 시작해야 한다.

### 수용 기준

- F1-1: 개정이 지운 줄을 staged 문서가 다시 넣으면 수용이 hold한다. 체크박스 상태만 바꿔 넣어도 hold한다.
- F1-2: 중간 개정이 추가하고 최신 개정이 지운 줄을 다시 넣으면 hold한다.
- F1-3: tick, 새 줄 추가, 빈 줄·기호 줄 추가, 최신본에 남은 줄과 같은 줄 추가는 계속 통과한다.
- F1-4: 개정 없는 문서와 `retired` 생략 호출의 판정은 지금과 같다(기존 표 케이스 유지).
- F1-5: 이전 개정 사본이 없거나 해시가 다르면 그 사본만 은퇴 줄 계산에서 빠지고 hold하지 않는다. 원본 blob에 있던 줄의 복원은 계속 잡는다. 사본을 잃은 뒤 현재 HEAD 재승인(원 spec AC7, S-reapprove)은 계속 통과한다.
- F1-6: 배정 C(커밋된 개정 뒤 작업 파일)에도 같은 규칙이 적용된다.

### 테스트

- `tests/node/runtime-git-evidence.test.mjs`: :35 표에 `retired` 케이스(F1-1~F1-4, UTF-8 오류 → false)를 추가한다. `readCooperativeCommitGitEvidence`(:375 부근)와 `readAssignmentGitEvidence`(:327-347 부근)에서 재추가 → `progressOnly:false`, 이전 사본 누락 → `copyValid:true`이고 원본 줄 복원은 `progressOnly:false`인지 확인한다.
- `tests/node/runtime-assignment.test.mjs`: `lineageRevisions`의 `retiredCopies`(개정 1개면 빈 배열, 2개면 첫 사본 하나)를 확인한다.
- `tests/node/runtime-cooperative.test.mjs`: `readCommitGit`에 넘기는 문서에 `originalHash`, `retiredCopies`가 들어가는지 확인한다(기존 스텁 단언을 갱신).
- `tests/node/runtime-git.integration.test.mjs`: 실제 Git에서 v2가 줄을 지운 개정 승인 → T1이 v2와 지운 줄을 함께 stage → accept hold 확인. 기존 AC6 흐름이 통과하는지도 확인한다.

### 문서

- `planning-common.md:284`의 "afterwards it compares the document with the approved copy and allows only progress records" 뒤에, 추가 줄로 이전 승인본에 있었고 최신 사본이 지운 줄을 복원할 수 없다는 문장을 덧붙인다(체크박스 상태 무시, 빈 줄·기호 줄 제외). 비개정 문장("every approved line remains in order…")은 그대로 둔다.

## 6. 파일·계약 변경 표

| 파일·계약 | 변경 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/handoff-record.mjs` | 변경 | 후보 3 |
| `lib/runtime/cooperative.mjs` | 변경 | 후보 5(예외 전달), 후보 1(커밋 관찰 문서 필드) |
| `lib/runtime/assignment.mjs` | 변경 | 후보 5(`gitError` 인자), 후보 1(`lineageRevisions.retiredCopies`) |
| `lib/runtime/git-evidence.mjs` | 변경 | 후보 1 |
| `lib/runtime/acceptance.mjs` | 변경 없음 | `progressOnly`·`copyValid` 소비 방식 그대로 |
| `lib/runtime/`의 나머지 | 변경 없음 | 관련 없음 |
| `shared/skill/runtime/`의 위 4개 사본 | 변경(재생성) | 직접 편집 금지 |
| `shared/skill/references/planning-common.md` | 변경 | 후보 6, 후보 1 문장 |
| 다른 `*-common.md`(`commit`, `coordination`, `handoff`, `handoff-prep`, `verification`) | 변경 없음 | CLI 줄 비교 규칙("added lines")은 :284에만 있음 |
| 네 플랫폼 `SKILL.md`·references·역할 프로필 | 변경 없음 | 공통 문서만 바뀜 |
| `README*.md`, `docs/*.md`(한국어 문서 포함) | 변경 없음 | 해당 규칙·명령을 다루지 않음(검색 결과 없음) |
| 원 spec·원 plan(2026-12-03) | 변경 없음 | 승인 문서. 이 설계가 바뀐 결정을 기록함 |
| `tests/node/runtime-handoff-record.test.mjs` | 변경 | 후보 3 |
| `tests/node/runtime-cooperative.test.mjs`, `runtime-assignment.test.mjs` | 변경 | 후보 5, 1 |
| `tests/node/runtime-git-evidence.test.mjs`, `runtime-git.integration.test.mjs` | 변경 | 후보 1 |
| `tests/node/fixtures/instruction-contracts.json` | 변경 | `git-evidence.mjs`의 lib/shared 해시 |
| `tests/node/fixtures/rule-pins.json` | 변경 없음 | :284의 두 문장을 pin하지 않음(Planner 확인) |
| `tests/node/runtime-versions.test.mjs` | 바뀐 runtime 파일이 `baselineHash`에 들어가면 변경, 아니면 변경 없음 | Planner가 확정 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(재생성) | runtime·reference 해시 |
| `MANIFEST.sha256` | 변경(재생성) | 배포 파일 해시 |
| 명령 입력 계약, hold rule ID, reason 문구, `save-revision` 출력 | 변경 없음 | 내부 관찰 필드만 추가 |

동반 갱신 명령(원 spec §12와 같음, lib/ 또는 shared reference를 바꾼 작업마다 실행):

- `node scripts/update-runtime-assets.mjs`
- `node tests/node/fixtures/installed-layout.mjs --write`
- `node scripts/update-manifest.mjs`
- `node scripts/update-manifest.mjs --check`

## 7. 작업 분해와 확인

모든 작업이 `MANIFEST.sha256`과 golden을 다시 만들고, T2와 T3는 `cooperative.mjs`·`assignment.mjs`를 함께 바꾸므로 **순차 실행**한다. 각 작업 커밋 안에서 동반 생성물을 갱신해 커밋마다 일관되게 한다.

| 작업 | 내용 | 의존 |
|---|---|---|
| T1 | 후보 3 코드·테스트 + 재생성 | 없음 |
| T2 | 후보 5 코드·테스트 + 재생성 | T1(생성물 순서) |
| T3 | 후보 1 코드·테스트·`planning-common.md` 문장 + `instruction-contracts.json` + 재생성 | T2 |
| T4 | 후보 6 문서 + 재생성 | T3(같은 문단) |

확인(작업별로 관련 파일만, 마지막에 묶음 전체):

```text
node --test tests/node/runtime-handoff-record.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-target-preparation.test.mjs
ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs
node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/manifest.test.mjs
node scripts/update-manifest.mjs --check
```

전체 회귀는 넣지 않는다. 기존 실패 기준선은 "새 실패 없음"으로 판단한다.

## 8. 결정 인벤토리

| ID | 항목 | 분류 | 근거 |
|---|---|---|---|
| U1 | 후보 3, 5, 6, 1 수정, 한 요청으로 묶음, 현재 브랜치 | 이미 답함 | 사용자 결정 2026-12-03 |
| U2 | 후보 2, 4, 7 제외 | 이미 답함 | 이전 판정 |
| J3-1 | `rm` 실패 주입 방식(`mock.method(fs,'rm')`) | 작성자 판단 | 테스트 수단 |
| J3-2 | 정리 실패 경고를 출력하지 않음 | 작성자 판단 | 출력 계약 유지, :59와 일관 |
| J5-1 | `gitError` 인자로 순서를 함수 안에서 보장 | 작성자 판단 | 원 spec §6.1 순서 준수 |
| J6-1 | 앞 문장 수정 + 뒷 문장 삭제 | 작성자 판단 | 코드·원 spec §5.2와 같음 |
| J1-1 | 기준선: 추가 줄은 최신 승인본 기준, 은퇴 줄은 이전 승인본 모두 기준 | 작성자 판단 | §5 |
| J1-2 | 정규화(trim, 체크박스 상태 무시)와 글자·숫자 없는 줄 제외 | 작성자 판단 | 오탐 방지 |
| J1-3 | 집합 비교(최신본에 남은 키의 중복 재추가는 잡지 않음) | 작성자 판단 | 단순성, 오탐 방지 |
| J1-4 | 읽지 못한 이전 사본은 은퇴 줄 계산에서 제외(D1) | 사용자 결정 | 원 spec AC7 재승인 복구 유지 |
| J1-5 | 새 reason·rule ID 없음 | 작성자 판단 | 계약 유지 |
| J1-6 | `readPlanDocumentStatus` 변경 없음 | 작성자 판단 | 줄기 개념이 없는 경로 |
| J0-1 | 순차 T1→T4, 작업마다 생성물 갱신 | 작성자 판단 | MANIFEST 충돌 방지 |

## 9. 위험

- 후보 1은 바꿔 쓴 표현으로 다시 넣는 것과 일반 추가를 막지 못한다. 막는 것은 기계적 복원이다.
- 이전 개정 사본을 잃으면 그 사본에만 있던 줄(중간 개정이 넣고 다음 개정이 지운 줄)의 복원은 잡지 못한다(D1의 대가).
- rule pin이나 `baselineHash`가 예상 밖으로 실패하면 범위를 넓히지 않고 Orchestrator에 보고한다.
