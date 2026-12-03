# PR #97 후속 수정 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PR #97에서 찾은 후속 결함 네 개(후보 3, 5, 1, 6)를 고친다. 계약(rule ID, reason, 명령 입력, `save-revision` 출력)은 바꾸지 않는다.

**Architecture:**

- 후보 3: `saveRevisionCopy`의 임시 파일 정리 실패가 결과를 덮지 않게 한다.
- 후보 5: Git 관찰 예외를 `evaluateDocumentRevisionApproval`에 `gitError`로 넘긴다. R1 다음, R2의 나머지 조건 앞에서 판정한다.
- 후보 1: `progressRecordsOnly`에 이전 승인본(`retired`)을 넘긴다. 추가 줄이 은퇴 줄을 되살리면 `false`다. 이전 승인본은 `lineageRevisions`·`cooperative.mjs`에서 만들고, 두 Git 관찰 함수가 읽는다. 읽지 못한 이전 사본은 빼고 계산한다(D1).
- 후보 6: `planning-common.md`의 커밋 인정 기준을 한 문장으로 맞춘다.

**Tech Stack:** Node.js ESM, `node:test`(`mock.method`), git CLI(읽기 전용 질의)

**Spec:** `docs/superpowers/specs/2026-12-03-pr97-followup-fixes-design.md` v2 (SHA-256 `1fc905104be9216ae237c55aaabb42076560d2457e6f2bf2076a9d274d5126d5`). v1(`a2ff745c017f89b2962c3d9573a4c148808585c5ec3f57e89d6cd02d86c20c6d`)은 2026-12-03 사용자가 승인했다. v2는 plan 단계의 D1 사용자 결정(읽지 못한 이전 사본 제외)과 rule pin 사실 정정을 반영했다. 기준 문서: `docs/superpowers/specs/2026-12-03-cooperative-pending-revision-design.md`(원 spec, 변경하지 않음)

**작업 위치:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/cooperative-pending-revision`, 기준 HEAD `c8a60e90`. 설계와 이 plan 두 파일만 담은 docs 커밋은 T1 전에 Orchestrator가 만든다. 이 커밋은 plan task가 아니다.

## Global Constraints

명령 실행

- `node`는 Orchestrator가 brief에 적는 절대 경로를 쓴다. `npm run …` 대신 node 명령을 직접 실행한다.
- `tests/node/runtime-git.integration.test.mjs`는 머리 주석에 따라 Implementer가 작성만 한다. `ARC_RUN_GIT_INTEGRATION=1` 실행은 Orchestrator 단계에서 한다. `runtime-workflow.integration.test.mjs`의 env 전용 test도 같다. env 없이 실행하는 stub test는 Implementer와 Tester도 실행할 수 있다.
- 전체 회귀(`node tests/node/run-suites.mjs`)는 실행하지 않는다(설계 §1, §7). 판정 기준은 "기준선 대비 새 실패 없음"이다.

계약 값(설계에서 그대로)

- 새 hold rule ID, 새 reason 문구, 새 명령 입력 필드를 만들지 않는다(설계 §1, J1-5).
- 이 plan이 쓰는 기존 reason 원문:
  - R1 = `Document revision requires a new Orchestrator approval statement and higher versions` (`cooperative.approval`)
  - COPY = `Approved revision copy is missing or does not match its approved hash`
  - STAGED-BEYOND = `Staged approved documents differ from the approved content beyond progress records` (`cooperative.acceptance`)
  - BEYOND = `Approved document changes beyond progress records require a revised approval` (`cooperative.documents`)
- `schemaVersion`, `contractVersion`, `cooperative-9` 라벨은 그대로 둔다.
- 바꾸지 않는 것(설계 §6): `acceptance.mjs`, `lib/runtime/`의 나머지 파일, `readPlanDocumentStatus`/`readPlanDocumentEvidence`, 다른 `*-common.md`, 네 플랫폼 `SKILL.md`·references·역할 프로필, `README*.md`, `docs/*.md`, 원 spec·원 plan, `tests/node/fixtures/rule-pins.json`
- `shared/skill/runtime/`은 직접 편집하지 않는다.

동반 갱신(lib 또는 shared reference를 바꾼 task마다, 소스 테스트가 통과한 뒤 순서대로)

1. `node scripts/update-runtime-assets.mjs` → `node scripts/update-runtime-assets.mjs --check`가 `Runtime payload verified`를 출력해야 한다. runtime을 바꾸지 않는 T4는 이 단계를 건너뛴다.
2. (T2, T3만) `node --test tests/node/runtime-versions.test.mjs`를 실행한다. 실패 출력에 나온 실제 해시로 `tests/node/runtime-versions.test.mjs:11` `baselineHash`를 다시 고정하고 다시 실행해 PASS를 확인한다. `:9-10`과 `cooperative-9`는 그대로 둔다.
3. (T3만) `tests/node/fixtures/instruction-contracts.json`에서 `git-evidence.mjs`의 lib·shared 해시 두 항목을 `shasum -a 256 lib/runtime/git-evidence.mjs` 값으로 바꾼다. 확인: `node --test tests/node/instruction-layout.test.mjs` PASS
4. `node tests/node/fixtures/installed-layout.mjs --write` → `node --test tests/node/installed-layout-golden.test.mjs` PASS
5. `node scripts/update-manifest.mjs` → `node scripts/update-manifest.mjs --check`가 verified를 출력해야 한다.

- MANIFEST나 golden diff가 그 task가 바꾼 파일의 해시 줄 밖에 생기면 멈추고 보고한다.
- rule pin, `baselineHash`, `instruction-contracts.json`, 다른 고정 장치가 예상 밖으로 실패하면 범위를 넓히지 않고 Orchestrator에 보고한다(설계 §9).

작업 방식

- TDD: 실패하는 테스트를 먼저 쓰고, 실패를 확인한 뒤 구현한다.
- Implementer는 Git 쓰기와 의존성 설치를 하지 않는다. 검증은 task마다 fresh Tester(`mode: task`)가 한다. 수용과 커밋은 Orchestrator가 한다.
- 커밋 메시지 형식은 `type(scope): 한국어 설명`이다. task 하나가 focused 커밋 하나다. 진행 기록은 그 task 커밋에 함께 넣는다. amend와 별도 docs 커밋은 금지다.
- 순차 실행 T1→T2→T3→T4(설계 §7, J0-1). 모든 task가 MANIFEST·golden을 바꾸고, T2·T3은 `cooperative.mjs`·`assignment.mjs`, T3·T4는 `planning-common.md`의 같은 문단을 바꾸기 때문이다.

## Review Focus

1. 개정이 지운 체크박스 줄을 상태만 바꿔(`- [ ] T3` → `- [x] T3`) 다시 넣는 경우. hold여야 한다. → T3 R2
2. 중간 개정이 넣고 최신 개정이 지운 줄을 다시 넣는 경우. 중간 사본이 있으면 hold여야 한다. → T3 R3
3. 진행 기록에 빈 줄·`---`·코드 펜스·표 구분선을 추가하는 경우. 계속 통과해야 한다. → T3 R6
4. 이전 개정 사본이 지워지거나 변조된 경우. hold하지 않고 그 사본만 빼야 한다. 원본 줄 복원은 계속 잡아야 하고, AC7 재승인(S-reapprove)은 그대로 통과해야 한다. → T3 G-R2, C-R2, Step 7
5. 정리 실패와 link 실패가 함께 나는 경우. hold 메시지는 link 오류여야 하고 rm 오류가 아니어야 한다. → T1 H3

---

### Task T1: `save-revision` 임시 파일 정리 실패 무시 (후보 3)

**Goal/Scope:** `handoff-record.mjs:133`을 `await fs.rm(temporaryFile, {force: true}).catch(() => {});`로 바꾼다. `:59`와 같은 방식이다. 동반 갱신은 runtime 사본, golden, MANIFEST다. baselineHash는 대상이 아니다(근거: `runtime-versions.test.mjs:20-25`의 `expectedModules`에 `handoff-record.mjs`가 없음).

**Predecessors:** 설계·plan docs 커밋, plan 승인 기록, target 검증 증거

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/handoff-record.mjs:132-134` | finally의 `rm`에 `.catch(() => {})` |
| 테스트 수정 | `tests/node/runtime-handoff-record.test.mjs` | H1~H3 추가(`:254` 뒤) |
| 재생성 | `shared/skill/runtime/handoff-record.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` | |

변경하지 않음: `writeHandoffRecord`, `save-revision` 출력 키, reasonCode

**Interfaces:** Consumes 없음. Produces 없음(동작만 바뀜).

**Pinning consumers (근거: grep/read):** `runtime-handoff-record.test.mjs`(`:192-275`의 save-revision 테스트), golden의 `skills/arc/runtime/handoff-record.mjs` 항목, `MANIFEST.sha256`의 해당 줄

- [ ] **Step 1: 실패하는 테스트 작성** (`revisionSource`, `assertRevisionFailure` helper 재사용)

  공통 stub: `const rm = fs.rm; const stub = t.mock.method(fs, 'rm', async (file, ...args) => path.basename(String(file)).startsWith('.revision-') ? Promise.reject(Error('cleanup failed')) : rm(file, ...args));`. 호출 직후 `stub.mock.restore()`를 부른다. `t.after` 정리 단계가 mock된 `fs.rm`을 쓰지 않게 하기 위해서다.

  | ID | 테스트 이름 | 단언 |
  |---|---|---|
  | H1 (F3-1, F3-2) | `save-revision keeps an allowed copy when temporary cleanup fails` | stub 상태에서 첫 호출 결과 deepEqual `{decision:'allow', path:destination, contentHash:input.contentHash, created:true}`, `(await fs.readFile(destination)).equals(bytes)`. stub을 유지한 둘째 호출 결과 deepEqual `{...같음, created:false}` |
  | H2 (F3-3) | `save-revision keeps revision_exists when temporary cleanup fails` | 첫 저장(stub 없음) 뒤 소스를 `'# revised\n'`으로 바꾸고 stub 상태에서 호출하면 `assertRevisionFailure(result,'deny','revision_exists')`. 사본 바이트는 원본 그대로 |
  | H3 (F3-3) | `save-revision keeps the write failure when temporary cleanup fails` | rm stub에 더해 `t.mock.method(fs,'link',async()=>{throw Object.assign(Error('link failed'),{code:'EPERM'});})`. 결과는 `assertRevisionFailure(result,'hold','handoff_write_failed')`, `assert.match(result.message,/link failed/)`, `assert.doesNotMatch(result.message,/cleanup failed/)` |

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/node/runtime-handoff-record.test.mjs`. Expected: H1~H3 FAIL. 지금은 finally의 예외가 결과를 `handoff_write_failed`/`cleanup failed`로 덮는다. 기존 테스트는 PASS
- [ ] **Step 3: 구현** — Goal/Scope의 한 줄
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/node/runtime-handoff-record.test.mjs`. Expected: 전부 PASS
- [ ] **Step 5: 동반 갱신** — Global Constraints 1, 4, 5
- [ ] **Step 6: Implementer 보고** — 바뀐 파일과 명령 결과. Git 쓰기는 하지 않는다.
- [ ] **Step 7: fresh Tester (mode: task)** — 아래 T1 관련 테스트
- [ ] **Step 8: Orchestrator 수용과 커밋** — `fix(runtime): 개정 사본 저장 뒤 임시 파일 정리 실패 무시`

**Criteria:** F3-1, F3-2, F3-3 (H1~H3). 기존 save-revision·write 테스트 PASS, `update-runtime-assets --check`·`update-manifest --check` verified

**T1 관련 테스트(Tester):**

- `tests/node/runtime-handoff-record.test.mjs`: 바꾼 함수의 직접 테스트
- `tests/node/runtime-assets.test.mjs`: runtime 사본 일치
- `tests/node/installed-layout-golden.test.mjs`: golden 해시
- `tests/node/manifest.test.mjs`와 `node scripts/update-manifest.mjs --check`: MANIFEST 해시
- `tests/node/runtime-versions.test.mjs`: baselineHash가 그대로인지 확인(근거 확인용)

---

### Task T2: R1을 Git 관찰 예외보다 먼저 판정 (후보 5)

**Goal/Scope:** 설계 §3 "선택"을 구현한다. 동반 갱신은 runtime 사본, `baselineHash`, golden, MANIFEST다.

**Predecessors:** T1 커밋(생성물 순서)

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/assignment.mjs:100-111` | `gitError` 인자와 R1 뒤 판정 |
| 소스 수정 | `lib/runtime/cooperative.mjs:150-162` | 예외를 `revisionGitError`로 잡고, 사본 읽기를 건너뛰고, 판정 함수 호출 |
| 테스트 수정 | `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-cooperative.test.mjs` | A5-1~2, C5-1~2 |
| 재생성 | `shared/skill/runtime/{assignment,cooperative}.mjs`, golden, `MANIFEST.sha256` | |
| 재고정 | `tests/node/runtime-versions.test.mjs:11` | |

변경하지 않음: `:170`의 일반 `gitError` 처리(배정·수용 경로), reason 문구

**Interfaces:**

- Produces: `evaluateDocumentRevisionApproval({state, request, git, gitError, copies}): Decision | null`
  - `gitError: string | undefined`
  - R1 검사(`:105-108`) 바로 뒤에서 `if(gitError!==undefined) return hold(state,'documents',gitError);`를 실행한다. R2의 나머지 조건보다 먼저다.
  - `gitError`가 있으면 `git`과 `copies`는 쓰지 않는다(`undefined`/`[]` 허용).
- `cooperative.mjs`: `let revisionGit, revisionGitError;` try 안은 지금과 같다(`next`, `lineageRevisions`, `readGit`). catch는 `revisionGitError = error.message`. `copies`는 `revisionGitError===undefined`일 때만 `readCopy`로 읽고, 아니면 `[]`다. 그다음 언제나 `decision = evaluateDocumentRevisionApproval({state, request:input, git:revisionGit, gitError:revisionGitError, copies}) ?? decision`.

**Pinning consumers:** `runtime-cooperative.test.mjs:578-620`(`document revision holds preserve evidence`, 'Git exception' 케이스 :589는 결과 유지), `runtime-versions.test.mjs:11`, golden·MANIFEST의 두 파일 줄

- [ ] **Step 1: 실패하는 테스트 작성**

  | ID | 파일 / 테스트 이름 | 단언 |
  |---|---|---|
  | A5-1 (F5-1) | assignment: `revision approval R1 precedes a Git observation error` | 기존 개정 lineage fixture(`:273-405` 영역의 상태 구성)에서 `request.actor={id:'worker',role:'implementer'}`, `gitError:'Git observation failed'`, `git:undefined`, `copies:[]`. 결과: `decision:'hold'`, `ruleIds` deepEqual `['cooperative.approval']`, `reason` R1 |
  | A5-2 (F5-2) | assignment: `Git observation error holds documents after R1 passes` | 같은 fixture에서 Orchestrator, 더 높은 versions, 새 `messageRef`, `gitError:'Git observation failed'`. 결과: `ruleIds` `['cooperative.documents']`, `reason:'Git observation failed'`. `documents[0].approvalRef`를 다른 값으로 바꿔도(R2 조건 실패) 같은 결과 |
  | C5-1 (F5-1, F5-3) | cooperative: `:582` cases 배열에 `['Git exception before R1','cooperative.approval',r1,(f,o)=>{o.messageRef='a1';o.observers={readGit:async()=>{throw Error('Git observation failed');},readCopy:async()=>{copyCalls++;return {ok:true};}};}]` 추가 | 기존 루프의 단언(hold, ruleIds, reason, tasks/checks/acceptances/commits/records 불변)에 더해 케이스 뒤 `copyCalls===0` |
  | C5-2 (F5-2, F5-3) | cooperative: 기존 'Git exception'(:589) 케이스의 observers에 같은 `readCopy` 카운터 추가 | 결과(`cooperative.documents`, `'Git observation failed'`)는 유지하고 `copyCalls===0` |

  `copyCalls`는 케이스별로 0에서 시작한다. 케이스 튜플에 카운터 객체를 두거나 setup 안에서 `o.copyCalls` 필드에 담아 단언한다.

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs`. Expected: A5-1·A5-2는 FAIL(`git` undefined에서 R2로 가거나 예외). C5-1은 `cooperative.documents`가 나와 FAIL. C5-2는 PASS일 수 있다(지금도 사본을 읽지 않음, 회귀 고정용)
- [ ] **Step 3: 구현** — Interfaces대로
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-workflow.integration.test.mjs`. Expected: 전부 PASS(workflow는 stub test만)
- [ ] **Step 5: 동반 갱신** — Global Constraints 1, 2, 4, 5
- [ ] **Step 6: Implementer 보고** — baselineHash 이전 값과 새 값 포함
- [ ] **Step 7: fresh Tester (mode: task)**
- [ ] **Step 8: Orchestrator 수용과 커밋** — `fix(runtime): 문서 개정 승인에서 R1을 Git 관찰 예외보다 먼저 판정`

**Criteria:** F5-1, F5-2, F5-3 (A5-1~2, C5-1~2). 기존 `document revision holds preserve evidence` 모든 케이스 PASS

**T2 관련 테스트(Tester):**

- `runtime-assignment.test.mjs`, `runtime-cooperative.test.mjs`: 바꾼 두 함수
- `runtime-acceptance.test.mjs`, `runtime-target-preparation.test.mjs`, `runtime-workflow.integration.test.mjs`(stub): `cooperative.mjs` 경유 흐름
- `runtime-versions.test.mjs`, `runtime-assets.test.mjs`, `installed-layout-golden.test.mjs`, `manifest.test.mjs` + `update-manifest --check`: 생성물

---

### Task T3: 승인 개정이 지운 줄의 재추가 차단 (후보 1)

**Goal/Scope:** 설계 §5(기준선 정의, 접근, 문서)를 구현한다. 읽지 못한 이전 사본은 은퇴 줄 계산에서 뺀다(D1, 사용자 결정 2026-12-03). 동반 갱신은 runtime 사본 3개, `baselineHash`, `instruction-contracts.json`(`git-evidence.mjs`), golden, MANIFEST다.

**Predecessors:** T2 커밋

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/git-evidence.mjs:119-138` | `progressRecordsOnly` 세 번째 인자 |
| 소스 수정 | `lib/runtime/git-evidence.mjs:304-309` | 개정 분기에서 원본 blob과 이전 사본을 읽음 |
| 소스 수정 | `lib/runtime/git-evidence.mjs:349-359` | `copyPath!==null` 분기에서 원본 blob과 이전 사본을 읽음 |
| 소스 수정 | `lib/runtime/assignment.mjs:37-39` | `lineageRevisions`에 `retiredCopies` 추가 |
| 소스 수정 | `lib/runtime/cooperative.mjs:82-83` | 관찰 문서에 `originalHash`, `retiredCopies` 추가 |
| 문서 수정 | `shared/skill/references/planning-common.md:284` | 은퇴 줄 문장 추가 |
| 테스트 수정 | `tests/node/runtime-git-evidence.test.mjs`, `runtime-assignment.test.mjs`, `runtime-cooperative.test.mjs:536`, `runtime-acceptance.test.mjs:170`, `runtime-git.integration.test.mjs` | 아래 |
| 재생성 | `shared/skill/runtime/{git-evidence,assignment,cooperative}.mjs`, golden, `MANIFEST.sha256` | |
| 재고정 | `runtime-versions.test.mjs:11`, `instruction-contracts.json`의 `git-evidence.mjs` 두 항목 | |

변경하지 않음: `acceptance.mjs`, `approvedDocumentsCurrent`, `readPlanDocumentEvidence`(J1-6), `copyPath===null` 분기, 비개정 문장("every approved line remains in order…"), S-reapprove 통합 시나리오(`runtime-git.integration.test.mjs:500-507`)

**Interfaces:**

- `progressRecordsOnly(approved: Buffer, current: Buffer, {retired = []}: {retired?: Buffer[]} = {}): boolean`
  - 기존 탐욕 매칭은 그대로 둔다. 매칭 중 건너뛴 비교 대상 줄과 마지막 매칭 뒤에 남은 줄이 "추가 줄"이다.
  - `key = line => line.trim().replace(/^([-*+] )\[[ xX]\]/, '$1[ ]')`
  - 은퇴 키 = `retired`의 각 Buffer를 `text()`로 디코딩해 `\n`으로 나눈 줄의 key 합집합 − `approved` 줄의 key 집합. `/[\p{L}\p{N}]/u`를 만족하지 않는 key는 뺀다.
  - 추가 줄 가운데 key가 은퇴 키에 있는 줄이 하나라도 있으면 `false`다. `retired` 디코딩이 실패해도 `false`다. `retired`가 비면 지금과 같다.
- `lineageRevisions(lineage)` 항목: `{gitPath, contentHash, copyPath, retiredCopies}`
  - `retiredCopies = d.revisions.slice(0,-1).map(({copyPath,contentHash})=>({copyPath,contentHash}))`
- `readAssignmentGitEvidence({target, documents, revisions})`: `revisions` 항목에 `retiredCopies?: {copyPath, contentHash}[]`(기본값 `[]`)를 받는다. 개정 분기 순서:
  1. 원본 blob을 `show <docsCommit>:<file>`로 읽는다. `hash(blob)!==document.contentHash`이면 `throw Error('Approved document hash mismatch')`
  2. 최신 사본을 읽는다(기존).
  3. `retiredCopies`를 각각 `readApprovedCopy`로 읽는다. `ok`가 아닌 사본은 버린다(D1).
  4. `copyValid = 최신 ok`(기존과 같음), `progressOnly = copyValid && progressRecordsOnly(최신, 작업 바이트, {retired:[blob, ...읽은 이전 사본 bytes]})`
- `readCooperativeCommitGitEvidence` `documents` 항목: `{gitPath, commit, approvedHash, copyPath, originalHash, retiredCopies}`
  - `copyPath!==null`이면 `show <commit>:<file>` blob 해시를 `originalHash`와 비교하고, 다르면 `throw Error('Approved document hash mismatch')`
  - `retiredCopies`(기본값 `[]`)는 위와 같이 읽고 읽지 못한 사본은 버린다. 같은 `copyValid`/`progressOnly` 규칙을 적용한다. `progressOnly`에는 `regular`도 필요하다(기존).
- `cooperative.mjs:83`: 매핑 결과에 `originalHash`와 `retiredCopies: revisions.slice(0,-1).map(({copyPath,contentHash})=>({copyPath,contentHash}))`를 더한다(lineage 문서의 `originalHash`, `revisions` 필드).
- `planning-common.md:284` 추가 문장(영어): "afterwards it compares the document with the approved copy and allows only progress records" 바로 뒤에 `Added lines cannot restore a line that an earlier approved version of the same original documents contained and the latest approved copy removed; checkbox state is ignored, lines without letters or digits are exempt, and an earlier revision copy that cannot be read or verified is left out of this check.`

**Pinning consumers (근거: grep/read):**

- `progressRecordsOnly` 표: `runtime-git-evidence.test.mjs:17-36`(P1~P7 유지)
- `lineageRevisions` 단언: `runtime-assignment.test.mjs:383`, `runtime-cooperative.test.mjs:536`(`revisions` deepEqual) → `retiredCopies:[]` 추가
- `readCommitGit` 문서 단언: `runtime-acceptance.test.mjs:170` → `originalHash:V1, retiredCopies:[]` 추가
- `readCooperativeCommitGitEvidence` 실제 Git: `runtime-git-evidence.test.mjs:367` 문서 → `originalHash:hash(revisionV1)` 추가(없으면 새 대조가 예외를 냄)
- `readAssignmentGitEvidence`: `runtime-git-evidence.test.mjs:319`(`retiredCopies` 생략 → 기본값 `[]`, 변경 없음), `runtime-git.integration`
- 고정 해시: `runtime-versions.test.mjs:11`, `instruction-contracts.json`의 `git-evidence.mjs` 두 항목, golden(runtime 3개 + `planning-common.md`), MANIFEST

- [ ] **Step 1: 실패하는 테스트 작성**

  `runtime-git-evidence.test.mjs`: 새 test `progress record shape rejects restored retired lines`(B=Buffer.from)

  | ID | approved | current | retired | 기대 |
  |---|---|---|---|---|
  | R1 (F1-1) | `a\nc\n` | `a\nb\nc\n` | `[a\nb\nc\n]` | false |
  | R2 (F1-1) | `- [ ] T1\n` | `- [ ] T1\n- [x] T3\n` | `[- [ ] T1\n- [ ] T3\n]` | false |
  | R2b (F1-1) | `a\nc\n` | `a\n  b\nc\n` | `[a\nb\nc\n]` | false |
  | R3 (F1-2) | `a\n` | `a\nx\n` | `[a\n, a\nx\n]` | false |
  | R4 (F1-3) | `- [ ] T1\n` | `- [x] T1\n` | `[- [ ] T1\n- [ ] T3\n]` | true |
  | R5 (F1-3) | `- [ ] T1\n` | `- [ ] T1\nnote\n` | `[- [ ] T1\n- [ ] T3\n]` | true |
  | R6 (F1-3) | `a\n` | `a\n\n---\n` + 코드 펜스 줄 + `\|---\|\n` | `[` 같은 current `]` | true |
  | R7 (F1-3, J1-3) | `step\nx\n` | `step\nx\nstep\n` | `[step\nx\nstep\n]` | true |
  | R8 (F1-4) | R1과 같음 | R1과 같음 | 인자 생략, `{retired:[]}` 각각 | true |
  | R9 | `a\n` | `a\nb\n` | `[Buffer.from([0xff])]` | false |

  `runtime-git-evidence.test.mjs` 실제 Git(`writeRevisionCopy`에 `name='plan.md.v2.md'` 기본 인자 추가):

  - G-R1 (F1-1, F1-6) `assignment evidence rejects restoring a line removed by the revision`
    - docs 커밋 `revisionV1`, v2 사본 `revisionV2`(`- [ ] T2`를 지움), `revisions:[{gitPath,contentHash:h(v2),copyPath,retiredCopies:[]}]`
    - 작업 파일 `revisionProgress+'- [x] T2\n'` → plan `copyValid===true`, `progressOnly===false`
    - 작업 파일 `revisionProgress+'note\n'` → `progressOnly===true`
  - G-R2 (F1-5) 같은 test 안: `retiredCopies:[{copyPath:<plan-revisions/plan.md.v1x.md, 파일 없음>,contentHash:h('x')}]` → `copyValid===true`. 원본 줄 복원(`- [x] T2`)은 여전히 `progressOnly===false`, `note` 추가는 `true`
  - C-R1 (F1-1) `commit evidence rejects a staged line removed by the revision`
    - `revisionV2+'- [ ] T2\n'`를 stage
    - `documents:[{gitPath,commit:head,approvedHash:h(v2),copyPath,originalHash:h(revisionV1),retiredCopies:[]}]` → `indexDocuments[0]`이 `copyValid:true`, `progressOnly:false`
  - C-R2 (F1-5) 같은 test 안: 없는 이전 사본을 넣고 staged `revisionProgress` → `copyValid:true`, `progressOnly:true`. `originalHash:h('wrong')` → rejects `{message:'Approved document hash mismatch'}`
  - 기존 `:367` `documents`에 `originalHash:hash(revisionV1)`를 넣는다(기존 단언 유지).

  `runtime-assignment.test.mjs`:

  - `:383` 기대값에 `retiredCopies:[]` 추가
  - 새 test `lineage revisions list earlier copies as retired`: 같은 원본 묶음에 개정 승인 2개(v2 `COPY`, v3 `COPY3`) → `lineageRevisions(lineage)` deepEqual `[{gitPath:'plan.md',contentHash:V3,copyPath:COPY3,retiredCopies:[{copyPath:COPY,contentHash:V2}]}]`

  `runtime-cooperative.test.mjs:536`: `revisions` 기대값에 `retiredCopies:[]` 추가

  `runtime-acceptance.test.mjs:170`: 개정 기대값을 `{gitPath:'plan.md',commit:oid('e'),approvedHash:V2,copyPath:'/repo/.git/arc/v2.md',originalHash:V1,retiredCopies:[]}`로 바꾼다.

  `runtime-git.integration.test.mjs`(작성만):

  - I1-a (F1-1) 새 test `cooperative CLI holds a staged plan that restores a line removed by an approved revision`
    - `pendingRevisionScenario(t,createFixture,'S-retired')`를 실행한다.
    - 원래 plan에 있는 줄 L을 지운 v2 바이트로 `approveFixturePlan(fixture,'v2',2,<v2>,['T2'])`를 실행한다.
    - `recordTask('T2',…,v2Approval)` → `assignFixtureTask`
    - 작업 파일 = v2 + L(체크박스면 `[x]`), `other.mjs` 변경 → `git add`
    - `acceptFixtureTask(fixture,'T2',<hold 종료 코드>)`의 결과에 `assertFixtureHold(result,'cooperative.acceptance',STAGED-BEYOND)`
    - L과 v2는 fixture의 `planV2`/`progressPlan` 상수에서 고른다.
  - 기존 AC6·AC7 흐름(`cooperative CLI carries an approved pending plan revision…`, `judges revision variants`, `recognizes prior commits after re-approval…`, S-reapprove)은 수정 없이 PASS해야 한다.

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/node/runtime-git-evidence.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs`. Expected: R1~R3, R2b, R9, G-R1, C-R1, C-R2의 hash mismatch, 새 lineage test, 바꾼 deepEqual 세 곳이 FAIL. R4~R8과 기존 테스트는 PASS
- [ ] **Step 3: 구현** — Interfaces대로. 이전 사본 읽기는 기존 `readApprovedCopy`, blob 읽기는 각 함수의 기존 `run` helper를 쓴다. 추가 질의는 첫 관찰과 끝 재관찰 사이에 둔다(기존 규칙). `planning-common.md` 문장을 추가한다.
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/node/runtime-git-evidence.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-workflow.integration.test.mjs`. Expected: 전부 PASS
- [ ] **Step 5: 동반 갱신** — Global Constraints 1~5 전부
- [ ] **Step 6: Implementer 보고** — 재고정 값의 이전 값과 새 값, I1-a의 L과 v2 선택 근거
- [ ] **Step 7: Orchestrator 실제 Git 실행** — `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs`. Expected: I1-a PASS, 기존 AC6·AC7(S-reapprove 포함)·AC12 흐름 PASS
- [ ] **Step 8: fresh Tester (mode: task)**
- [ ] **Step 9: Orchestrator 수용과 커밋** — `fix(runtime): 승인 개정이 지운 줄의 재추가 차단`

**Criteria:** F1-1(R1, R2, R2b, G-R1, C-R1, I1-a), F1-2(R3), F1-3(R4~R7, G-R1 note), F1-4(R8, P1~P7 유지), F1-5(G-R2, C-R2, Step 7 S-reapprove), F1-6(G-R1). `planning-common.md` 문장 추가(설계 §5 문서)

**T3 관련 테스트(Tester):**

- `runtime-git-evidence.test.mjs`: 바꾼 세 함수
- `runtime-assignment.test.mjs`: `lineageRevisions`, `approvedDocumentsCurrent` 소비
- `runtime-cooperative.test.mjs`: 개정 승인·status의 `readGit` 인자
- `runtime-acceptance.test.mjs`: `readCommitGit` 문서와 `copyValid`/`progressOnly` 소비
- `runtime-target-preparation.test.mjs`, `runtime-workflow.integration.test.mjs`(stub): cooperative 경유 흐름
- `runtime-versions`, `runtime-assets`, `installed-layout-golden`, `instruction-layout`, `instruction-language`, `manifest` + `update-manifest --check`: 생성물·해시·문서
- 실제 Git 결과는 Step 7 Orchestrator 실행 증거로 받는다.

---

### Task T4: 커밋 인정 기준 문장 정리 (후보 6)

**Goal/Scope:** `planning-common.md:284`에서 앞 문장의 `accepted under the same approval`을 `accepted under an approval of the same original documents`로 바꾸고, 뒷 문장 `The commits accepted under any approval of the same original documents remain recognized.`를 지운다(J6-1). 정확한 원문은 Implementer가 파일에서 확인한다. 동반 갱신은 golden과 MANIFEST다.

**Predecessors:** T3 커밋(같은 문단)

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 문서 수정 | `shared/skill/references/planning-common.md:284` | 위 두 편집 |
| 재생성 | `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256` | |
| 변경 없음 | `tests/node/fixtures/rule-pins.json` | 두 문장의 pin이 없음(grep 0건). `rule-pins.test.mjs`가 실패하면 멈추고 보고 |

**Interfaces:** 없음(문서만 변경)

**Pinning consumers:** golden의 `planning-common.md` 항목, MANIFEST, `instruction-*` 테스트(문서 배치·언어), `rule-pins.test.mjs`

- [ ] **Step 1: 고정 확인(RED 대체)** — 코드 테스트는 추가하지 않는다(설계 §4). 편집 전 Run: `node --test tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs`. Expected: PASS(기준선 기록)
- [ ] **Step 2: 문서 편집** — Goal/Scope대로. 편집 뒤 `grep -c "accepted under the same approval\|remain recognized" shared/skill/references/planning-common.md`가 `0`이어야 한다.
- [ ] **Step 3: 동반 갱신** — Global Constraints 4, 5
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` + `node scripts/update-manifest.mjs --check`. Expected: PASS / verified
- [ ] **Step 5: Implementer 보고**
- [ ] **Step 6: fresh Tester (mode: task)**
- [ ] **Step 7: Orchestrator 수용과 커밋** — `docs(references): 승인 문서 커밋 인정 기준 문장 정리`

**Criteria:** F6-1(문단에 기준이 하나만 있고 `recognizedCommit`의 `approvals.some(...)`과 같음), F6-2(golden·MANIFEST 일치, rule pin PASS)

**T4 관련 테스트(Tester):** Step 4 명령 전부. 문서 pin, 배치·언어, 생성물을 확인한다.

---

### Task F1: 최종 Reviewer nit 후속 (유효한 이전 사본 경로 테스트, 문구 정확화)

**Goal/Scope:** 최종 Reviewer 1회차 nit ①②를 처리한다(사용자 결정 2026-12-03). ③(오류 판정 형태 일관성)은 후속 후보로만 남긴다.
- ① `readRetiredCopies`(`git-evidence.mjs:272-279`)의 성공 분기를 고정한다. `runtime-git-evidence.test.mjs`의 G 계열(배정, `readAssignmentGitEvidence`)과 C 계열(수용 staged, `readCooperativeCommitGitEvidence`)에 테스트를 하나씩 추가한다. 유효한 중간 개정 사본(`writeRevisionCopy`로 실제 저장하고 해시가 일치)에만 있는 줄을 다시 넣으면 `progressOnly===false`, 같은 상황에서 일반 진행 기록 줄 추가는 `true`.
- ② `planning-common.md:284` T3 문장의 `cannot be read`를 `cannot be read or verified`로 바꾼다(코드는 해시가 다른 사본도 뺌, 설계 §3 :115).
- runtime 코드는 바꾸지 않는다. 새 reason·rule ID·입력 필드 없음.

**Files:** `tests/node/runtime-git-evidence.test.mjs`, `shared/skill/references/planning-common.md`, 재생성 `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`, 이 plan(진행 기록)

- [ ] **Step 1: 테스트 추가** — 위 두 테스트. 현재 코드에서 PASS해야 한다(회귀 고정). 확인을 위해 `readRetiredCopies`가 항상 사본을 건너뛰도록 임시로 바꾸면 두 테스트가 FAIL하는지 로컬에서 보고 되돌린다(커밋하지 않음).
- [ ] **Step 2: 문구 수정** — `grep -c "cannot be read or verified" shared/skill/references/planning-common.md` = 1
- [ ] **Step 3: 동반 갱신** — Global Constraints 4, 5
- [ ] **Step 4: 통과 확인** — `node --test tests/node/runtime-git-evidence.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` + `node scripts/update-manifest.mjs --check`
- [ ] **Step 5: Implementer 보고 → Reviewer 재확인(최종 Reviewer 후속 경로) → Orchestrator 수용과 커밋** — `test(runtime): 유효한 이전 개정 사본의 은퇴 줄 검사 고정`

**Criteria:** F1-2를 배정·수용 경로 증거로 고정, `planning-common.md` 문구가 D1 동작(읽지 못하거나 검증되지 않은 사본 제외)과 일치

---

## 최종 검증 (모든 task 수용 뒤)

1. **final-mode Tester** — 설계 §7 묶음 전체와 MANIFEST 검사:

   ```text
   node --test tests/node/runtime-handoff-record.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-target-preparation.test.mjs
   ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs   (Orchestrator 실행, Tester는 결과 증거 확인)
   node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/manifest.test.mjs
   node scripts/update-manifest.mjs --check
   node scripts/update-runtime-assets.mjs --check
   ```

   - 판정: 기준선(c8a60e90) 대비 새 실패 없음. 의심 실패는 그 파일만 다시 실행해 분류한다. 전체 회귀는 하지 않는다.
   - task 사이 파일 겹침(재확인 대상): `cooperative.mjs`·`assignment.mjs`·두 테스트 파일(T2·T3), `planning-common.md:284`(T3·T4), `runtime-versions.test.mjs:11`(T2·T3), golden·MANIFEST(전부)
2. **최종 Reviewer 1회** — 전체 변경(T1~T4)을 검토한다.
   - 트리거 판단: 필요하다. runtime gate 판정 로직(R1 순서, 진행 기록 판정)을 바꾸는 significant 변경이기 때문이다.
   - 대체 검사: 위 Tester 목록. 대체 검사로 Reviewer를 대신하지 않는다.
   - Reviewer 지적은 Implementer → Reviewer 재확인으로 처리하고, 수용 뒤 focused follow-up 커밋 하나로 남긴다.

## 진행 기록

| Task | 상태 | 커밋 |
|---|---|---|
| T1 | 수용 (Tester 121/0/0, H1–H3) | `fix(runtime): 개정 사본 저장 뒤 임시 파일 정리 실패 무시` |
| T2 | 수용 (Tester 380/0/3; A5-1·C5-2는 기준선 통과 회귀 고정, RED는 A5-2·C5-1) | `fix(runtime): 문서 개정 승인에서 R1을 Git 관찰 예외보다 먼저 판정` |
| T3 | 수용 (Tester 522/0/3, Orchestrator env 통합 51/0; R4–R8은 기준선 통과 회귀 고정) | `fix(runtime): 승인 개정이 지운 줄의 재추가 차단` |
| T4 | 수용 (Tester 162/0/0) | `docs(references): 승인 문서 커밋 인정 기준 문장 정리` |
| F1 | 수용 (Tester 238/0/0, Reviewer 재확인 APPROVE) | `test(runtime): 유효한 이전 개정 사본의 은퇴 줄 검사 고정` |

### 최종 검증 (plan-level)

- final-mode Tester: runtime 342/0, 생성물·문서 175/0, manifest·runtime-assets verified. 판정 기준선은 T0 종료 67913bf4.
- Orchestrator `ARC_RUN_GIT_INTEGRATION=1` runtime-git·runtime-workflow: 51/0/0 (HEAD 892e48a6).
- 최종 Reviewer 1회차: APPROVE, finding 0건. nit ①② → F1(사용자 결정), nit ③(오류 판정 형태 일관성) → 후속 후보.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-03 (plan 승인) | 최초 승인 | 전체 | 최초 plan |
| v2 | 2026-12-03 (최종 Reviewer nit ①② 사용자 결정) | contract | F1 | 후속 task F1 추가, T3 문장 인용을 "cannot be read or verified"로 |
