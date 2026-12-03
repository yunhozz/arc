
# cooperative CLI 미커밋 개정 지원 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 승인된 spec/plan 개정이 미커밋이어도 cooperative CLI로 배정, 수용, 커밋을 이어 가게 한다. 승인하지 않은 바이트는 계속 막는다.

**Architecture:**

- 승인 기록은 원래 문서 묶음을 유지하고, 개정 정보는 `data.documentRevision`에 따로 둔다.
- 문서 기준과 미커밋 여부는 저장된 승인 줄기, 수용·커밋 기록, 읽기 전용 Git 관찰에서 계산한다(J2). 따로 저장하지 않는다.
- 순수 판정 함수는 `assignment.mjs`(줄기, 문서 판정, 개정 승인, 배정 종료)와 `verification.mjs`(A1~A4, 재기록 완화)에 둔다.
- 관찰은 `git-evidence.mjs`, 연결과 저장은 `cooperative.mjs`, 수용·커밋 검사는 `acceptance.mjs`가 맡는다.

**Tech Stack:** Node.js ESM, `node:test`, git CLI(읽기 전용 질의), Python `unittest`(문서 계약 검사만)

**Spec:** `docs/superpowers/specs/2026-12-03-cooperative-pending-revision-design.md` (v1, SHA-256 `31ee1f4f0296af3280c26d304199974d3c6098f6d6336c9902e3202319deabae`, Orchestrator 위임 승인)

**작업 위치:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/cooperative-pending-revision`, 기준 HEAD `990b002a11d143f19d255768fca937aa25d21096`(U7). spec과 plan 두 파일만 담은 docs 커밋은 구현 전에 Orchestrator가 만든다. 이 커밋은 plan task가 아니다.

## Global Constraints

명령 실행

- 이 plan의 `node`는 `/Users/yunho/.nvm/versions/node/v22.18.0/bin/node`이다(v22.18.0, Orchestrator 확인). brief에도 이 절대 경로를 적는다. bridge에는 `npm`이 없으므로 `npm run …` 대신 node 명령을 직접 쓴다.
- Python은 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest …`로만 실행한다.
- `tests/node/run-suites.mjs`의 SERIAL 파일(`role-bridge-run.test.mjs`, `role-routing-dispatch.test.mjs`)은 다른 파일과 섞지 않는다. 따로 `node --test --test-concurrency=1 <file>`로 실행한다.
- `tests/node/runtime-git.integration.test.mjs`는 머리 주석(`:1-2`)에 따라 Implementer가 작성만 하고 실행하지 않는다. `ARC_RUN_GIT_INTEGRATION=1` 실행은 Orchestrator 단계다.
- `runtime-workflow.integration.test.mjs`의 env 전용 test는 실제 Git 저장소를 만든다. 이것도 Orchestrator 단계에서 실행한다. env 없이 실행하면 stub test만 돌고, 이 실행은 Implementer와 Tester도 할 수 있다.
- 전체 회귀(`node tests/node/run-suites.mjs`)는 필수 단계가 아니다. 사용자 승인이 있을 때만 실행한다.

계약 값(spec에서 그대로)

- rule ID는 새로 만들지 않는다. 기존 ID에 reason만 추가한다(J8).
- `schemaVersion`, `contractVersion`, `cooperative-9` 라벨은 그대로 둔다(J28).
- 새 reason 문구는 spec 5.3, 6.2, 7.1~7.4, 8.1의 영어 원문을 한 글자도 바꾸지 않는다. 아래 task는 문구를 약칭으로 부르고, 약칭↔원문은 이 표에서 정한다.

| 약칭 | rule ID | 원문 |
|---|---|---|
| EXACT | `cooperative.documents` | `Uncommitted approved document must match the approved revision exactly` |
| UNSTAGED | `cooperative.documents` | `Approved document revision must stay unstaged until its task commit` |
| OUTSIDE | `cooperative.documents` | `Approved document changed outside CLI-recorded task commits under the same approval` (기존 문구 유지, J35) |
| UNCOMMITTED | `cooperative.documents` | `Uncommitted approved document changes require a task commit or a plan revision` |
| COPY | `cooperative.documents` / `cooperative.acceptance` | `Approved revision copy is missing or does not match its approved hash` |
| BEYOND | `cooperative.documents` | `Approved document changes beyond progress records require a revised approval` |
| PATHS | `cooperative.documents` / `cooperative.acceptance` | `Affected task must include every pending approved document revision in its paths` |
| TOGETHER | `cooperative.acceptance` | `Pending approved document revisions must be committed together` |
| REGULAR | `cooperative.acceptance` | `Staged approved documents must be regular files` |
| STAGED-BEYOND | `cooperative.acceptance` | `Staged approved documents differ from the approved content beyond progress records` |
| STALE-ACCEPT | `cooperative.acceptance` | `Acceptance no longer matches the current approved documents` |
| COMMITTED-DIFF | `cooperative.acceptance` | `Committed approved documents differ from the accepted content` |
| A1 | `cooperative.task-stale` | `Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: <IDs>` |
| A2 | `cooperative.task-stale` | `affectedTaskIds must include dependent tasks: <IDs>` |
| A3 | `cooperative.unresolved` | `Record the unresolved commit result before a document revision` |
| A4 | `cooperative.task-stale` | `Accepted tasks that own a revised document must be affected or committed first: <IDs>` |
| R1 | `cooperative.approval` | `Document revision requires a new Orchestrator approval statement and higher versions` |
| R2 | `cooperative.documents` | `Document revision requires the original documents of a prior approval` |
| R3 | `cooperative.documents` | `Document revision must change documents of the approved set` |
| R4-REUSE | `cooperative.documents` | `Approved revision copies cannot be reused for different content` |
| E1 | `cooperative.assignment` | `Orchestrator records assignment end` |
| E2 | `cooperative.assignment` | `Active succeeded assignment required` |
| E3 | `cooperative.assignment` | `Later approved document revision affecting this task required` |
| E4 | `cooperative.assignment` | `Held or pending task without an unresolved commit required` |

- `<IDs>`는 `state.tasks`의 등록 순서로 정렬해 `', '`로 잇는다(PJ5).

바꾸지 않는 것

- spec 12절의 "변경 없음" 항목 전부: `lib/runtime/`의 나머지(`store.mjs`, `scope.mjs`, `schema.mjs`, `bootstrap.mjs`, `target-preparation.mjs` 등), 네 플랫폼 `SKILL.md`·references·역할 프로필, `commit-common.md`, `coordination-common.md`, `rule-pins.json`, `plan.test.mjs`, Python 테스트, `docs/harness-operation.md`, `package.json`, `package-lock.json`, `init`/`prepare`/`result`/`reconcile` 입력 계약, `prepare-dispatch`
- 기존 `handoff-record write`의 입력, 출력, 덮어쓰기 동작
- 바뀐 코드에는 플랫폼 식별자 분기(`claude|codex|gemini|grok`)를 넣지 않는다(G9, AC19).

생성물과 동반 갱신(runtime을 바꾸는 task마다, 소스 테스트가 통과한 뒤 순서대로)

1. `node scripts/update-runtime-assets.mjs` → `node scripts/update-runtime-assets.mjs --check`가 `Runtime payload verified`를 출력해야 한다. 바뀐 `shared/skill/runtime/` 파일은 그 task가 바꾼 `lib/runtime/` 파일과 같아야 한다.
2. `node --test tests/node/runtime-versions.test.mjs`를 실행한다. 실패 출력에 나온 실제 해시로 `tests/node/runtime-versions.test.mjs:11` `baselineHash`를 다시 고정한다. `:9-10`과 `cooperative-9`는 그대로 둔다. 다시 실행해 PASS를 확인한다.
3. `tests/node/fixtures/instruction-contracts.json`은 해당 파일을 바꾸는 task만 고친다. 값은 `shasum -a 256 <lib 파일>`의 hex이고, lib와 shared 값은 같다.
   - `evaluate.mjs`: `:175`, `:179`
   - `git-evidence.mjs`: `:188`, `:200`
   - 확인: `node --test tests/node/instruction-layout.test.mjs` PASS
4. `node scripts/update-manifest.mjs` → `node scripts/update-manifest.mjs --check`가 verified를 출력해야 한다.
5. `node tests/node/fixtures/installed-layout.mjs --write` → `node --test tests/node/installed-layout-golden.test.mjs` PASS
6. `node --test tests/node/plan.test.mjs`가 파일 변경 없이 PASS여야 한다. 실패하면 멈추고 보고한다.

- MANIFEST와 golden diff가 그 task의 파일 해시 줄 밖에 생기면 멈추고 보고한다.
- 예상하지 못한 고정 장치가 실패하면 범위를 넓히지 않고 보고한다(spec 12절).

작업 방식

- TDD(`test-driven-development.md`): 실패하는 테스트를 먼저 쓰고, 실패를 확인한 뒤 구현한다.
- Implementer는 bridge Implementer다.
  - 쓰기는 각 task의 `allowedPaths` 안에서만 한다. 이 plan은 파일 경로만 나열한다.
  - Git 쓰기와 의존성 설치는 하지 않는다.
- 검증은 task마다 fresh bridge Tester(`mode: task`)가 한다. 커밋은 Orchestrator가 한다.
- 커밋 메시지는 `type(scope): 한국어 설명` 형식이다. 진행 기록은 그 task의 구현 커밋에 함께 넣는다. amend와 별도 docs 커밋은 금지다.
- 진행 기록은 이 plan의 체크박스 `[x]` 표시와 끝 표의 행 추가로만 남긴다. 승인 때 있던 줄은 고치지 않는다.

이 workflow의 배정 방식

- 설치된 runtime은 변경 전 버전이다(spec 10.2). 작업 중에는 재설치하지 않는다.
- task 계약의 `paths`에는 이 plan 경로를 넣는다. `dependencies`는 T1→T2→…→T9 순서의 단일 사슬로 기록한다. 모든 task가 plan 경로를 공유하므로 `Index includes another task changes`(비목표)를 피하기 위해서다(PJ3).
- 작업 중 plan 개정이 생기면 변경 전 runtime은 다음 배정을 막는다. 그때는 기존 절차와 정식 인계 기록을 따르고, Orchestrator에 보고한다.

## Review Focus

1. 커밋된 개정의 사본이 승인 뒤 변조되거나 지워진 경우: 다음 배정은 COPY로 hold해야 하고, 자동으로 덮어쓰지 않아야 한다. 같은 바이트로 복구하면 allow여야 한다. → T4 `committed revision requires a matching approved copy`, T8 S-copy
2. 미커밋 개정을 철회해 원래 문서로 되돌린 경우(B1): 같은 바이트를 새 개정으로 승인하면 문서를 건드린 커밋이 없어도 allow여야 한다. → T4 `withdrawn pending revision back to the original bytes is current`, T8 S-withdraw
3. v2를 커밋하기 전에 v3를 승인한 경우: v3만 미커밋 개정이다. 영향 목록은 v2와 v3를 합친다. v2 사본은 판정에 쓰지 않는다. → T4 `only the latest uncarried revision is pending`, T8 S-v3
4. `status`의 Git 관찰이 실패한 경우: 담긴 커밋이 없는 개정을 미커밋으로 표시해야 한다. 다른 hold가 먼저 나와도 `pendingRevisions`를 출력해야 한다. → T5 `status reports pending revisions when Git observation fails`
5. 종료된 Implementer의 늦은 성공 결과: `mismatch`로 기록해야 한다. 이후 올바른 결과로 reconcile할 수 있어야 한다. → T7 `late success from an ended Implementer is recorded as mismatch`

---

### Task T1: 승인 개정 사본과 문서 index·커밋 관찰

**Goal/Scope:**

- spec 5.4를 구현한다: `readApprovedCopy`, `readAssignmentGitEvidence`의 `revisions`, `readCooperativeCommitGitEvidence`의 `documents`
- 사본 경로 규칙 검사 함수를 export한다.
- AC18의 `readPlanDocumentEvidence` R1 회귀 테스트를 추가한다.
- 동반 갱신: runtime 사본, `baselineHash`, `instruction-contracts.json`(`git-evidence.mjs`), MANIFEST, golden

**Predecessors:** spec·plan docs 커밋, plan 승인 기록, target 검증 증거

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/git-evidence.mjs` | 새 export 4개, `readAssignmentGitEvidence`(`:228-272`), `readCooperativeCommitGitEvidence`(`:275-287`) |
| 테스트 수정 | `tests/node/runtime-git-evidence.test.mjs` | 아래 G1~G5 |
| 재생성 | `shared/skill/runtime/git-evidence.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json` | |
| 재고정 | `tests/node/runtime-versions.test.mjs:11`, `tests/node/fixtures/instruction-contracts.json:188,200` | |

변경하지 않음: `readGitEvidence`, `readPlanDocumentEvidence`, `progressRecordsOnly`의 동작(R1, AC18)

**allowedPaths (bridge):**

```
lib/runtime/git-evidence.mjs
shared/skill/runtime/git-evidence.mjs
tests/node/runtime-git-evidence.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/instruction-contracts.json
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Consumes: 없음
- Produces:
  - `validRevisionSlug(value: unknown): boolean`
    - `/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/`이고 `..`이 없어야 한다. 기존 `writeHandoffRecord` slug 규칙과 같다.
  - `validRevisionName(value: unknown): boolean`
    - `/^[A-Za-z0-9][A-Za-z0-9._-]{0,249}\.md$/`이고 `..`이 없어야 한다.
  - `readApprovedCopy({gitCommonDir: string, copyPath: string, contentHash: string}): Promise<{ok: true, bytes: Buffer} | {ok: false}>`
    - `copyPath`는 정규화된 절대 경로여야 한다. `path.relative(gitCommonDir, copyPath)`의 구성 요소가 정확히 `['arc','handoff',slug,'plan-revisions',name]`이어야 하고, slug와 name은 위 두 함수를 통과해야 한다.
    - `inspectPath(copyPath)`와 `O_RDONLY|O_NOFOLLOW`로 읽는다. 일반 파일이어야 한다.
    - SHA-256이 `contentHash`와 같고, fatal UTF-8 디코드가 성공해야 한다.
    - 어떤 실패도 예외 없이 `{ok:false}`다.
  - `readAssignmentGitEvidence({target, documents, revisions = []})`
    - `revisions: {gitPath, contentHash, copyPath}[]`이다. 호출자가 저장된 줄기에서 만든다.
    - 비어 있으면 현재 질의와 반환을 그대로 유지한다(G8).
    - 비어 있지 않으면 `gitPath`가 일치하는 문서마다 현재 해시와 무관하게 다음을 채운다.
      - `currentHash`, `headHash`, `touchingCommits`: 기존 계산 방식
      - `copyValid: boolean`: `readApprovedCopy({gitCommonDir: target.gitCommonDir, copyPath, contentHash})`
      - `progressOnly: boolean`: `copyValid ? progressRecordsOnly(copy, current) : false`
    - 개정이 없는 문서는 기존 규칙(`currentHash!==contentHash`일 때만 관찰값)을 따른다.
    - 마지막 `readGitEvidence` 재관찰 비교를 유지한다.
  - `readCooperativeCommitGitEvidence({target, commit, gitRunner, documents = []})`
    - `documents: {gitPath, commit, approvedHash, copyPath: string|null}[]`이다. `commit`은 docs 커밋이다.
    - 비어 있으면 현재 질의와 반환을 그대로 유지한다.
    - `commit === undefined`이면 반환에 `indexDocuments: {gitPath, regular, stagedHash, headHash, copyValid, progressOnly}[]`를 더한다.
      - `regular`: index stage-0 모드가 `100644`/`100755`
      - `stagedHash`: `show :<gitPath>`의 해시. index에 없으면 `null`이고 `regular:false`
      - `headHash`: `show <target.head>:<gitPath>`. HEAD tree에 없으면 `null`
      - 비교 원문: `copyPath`가 있으면 `readApprovedCopy` 결과, 없으면 `show <commit>:<gitPath>`
        - blob 해시가 `approvedHash`와 다르면 `throw Error('Approved document hash mismatch')`
        - 사본이 없으면 `copyValid=true`
      - `progressOnly`: `copyValid && regular && progressRecordsOnly(원문, staged 바이트)`
    - `commit`이 있으면 `committedDocuments: {gitPath, contentHash: string|null}[]`를 더한다(`show <commit>:<gitPath>`). 사본은 읽지 않는다.
    - 추가 질의는 첫 `readGitEvidence`와 끝 재관찰 사이에서 한다. 재관찰 결과가 다르면 기존 `Git changed during commit observation` 예외를 던진다.

**Pinning consumers (근거: grep):**

- `git-evidence.mjs`를 참조하는 테스트: `runtime-acceptance`, `runtime-assets`, `manifest`, `runtime-git-evidence`, `runtime-git.integration`
- `readAssignmentGitEvidence`를 쓰는 곳: `runtime-git.integration`(I3-merge 직접 호출), `cooperative.mjs:20` 기본값
- 고정 해시: `instruction-contracts.json:188,200`(`instruction-layout.test.mjs:6`), `runtime-versions.test.mjs:11`, golden 모든 조합의 `skills/arc/runtime/git-evidence.mjs`, `MANIFEST.sha256` 2줄

- [x] **Step 1: 실패하는 테스트 작성** (`tests/node/runtime-git-evidence.test.mjs`)

  실제 Git 테스트는 기존 `planRepo(t)` 방식(`realGit`, 임시 디렉터리)을 따른다. 사본은 임시 저장소의 `.git/arc/handoff/s/plan-revisions/` 아래에 쓴다.

  | ID | 테스트 이름 | 단언 |
  |---|---|---|
  | G1 | `revision copy path and name rules` | `validRevisionName`: `'plan.md.v2.md'` true; `'../x.md'`, `'a..b.md'`, `'.x.md'`, `'x.txt'`, `'a/b.md'`, 길이 251자 이름 false. `validRevisionSlug`: `'2026-12-03-x'` true, `'a/b'`, `'..'` false |
  | G2 | `approved copy reads only exact regular files inside plan-revisions` | 바른 사본: `ok:true`이고 `bytes`가 원본과 같음. 다음은 모두 `{ok:false}`: 해시 다름, 파일 없음, 사본이 심볼릭 링크, `plan-revisions` 디렉터리가 심볼릭 링크, `<common>/arc/handoff/s/x.md`(구성 요소 4개), `<common>/../outside/...`, UTF-8 아닌 바이트 `[0xff]`와 그 해시 |
  | G3 | `assignment evidence observes revised documents regardless of current hash` | docs 커밋 v1 → v2 작업 파일(미커밋) → v2 사본 저장. `revisions:[{gitPath:'plan.md',contentHash:h(v2),copyPath}]`일 때 plan 문서: `currentHash===h(v2)`, `headHash===h(v1)`, `touchingCommits` deepEqual `[]`, `copyValid===true`, `progressOnly===true`. 이어서 v2에 `- [x] T1`을 더해 커밋하면 `touchingCommits.length===1`, `headHash===currentHash`, `progressOnly===true`. 사본을 바꾸면 `copyValid===false`, `progressOnly===false`. spec 문서에는 `copyValid` 키가 없음 |
  | G3b | `assignment evidence without revisions keeps the previous shape` | 같은 저장소에서 `revisions` 없이 호출. 현재 해시가 승인본과 같은 문서는 키 집합이 `readGitEvidence`의 문서 키 + `currentHash`뿐 |
  | G4 | `commit evidence reports staged and committed approved documents` | index에 v2+진행 기록을 staged. `documents:[{gitPath:'plan.md',commit:docs,approvedHash:h(v2),copyPath}]`일 때 `indexDocuments[0]`이 `{gitPath:'plan.md',regular:true,stagedHash:h(staged),headHash:h(v1),copyValid:true,progressOnly:true}`. 커밋 뒤 `commit` 지정 시 `committedDocuments` deepEqual `[{gitPath:'plan.md',contentHash:h(staged)}]`이고 `indexDocuments` 키 없음. `git rm --cached plan.md` 뒤에는 `regular:false`, `stagedHash:null`. `documents` 없이 호출하면 두 키가 모두 없음 |
  | G5 | `plan document evidence keeps the four R1 results` | `scratchpad/r1.mjs` 시나리오: 미커밋 v2 + `pendingSha256`=v2 → `pending`; T1 진행 기록과 함께 커밋한 뒤 approved=v2 승인본 → `approved_not_found`; approved=커밋된 문서 → `ok`; approved=v1 → `not_progress_only`. 다음 진행 기록 커밋 뒤 approved=첫 개정 커밋 문서 → `ok` |

- [x] **Step 2: 실패 확인**

  Run: `node --test tests/node/runtime-git-evidence.test.mjs`

  Expected: G1~G4는 export나 필드가 없어 실패한다. G5와 기존 테스트는 PASS다(G5는 동작 고정용 회귀 테스트).

- [x] **Step 3: 구현** — Interfaces의 시그니처를 `lib/runtime/git-evidence.mjs`에 구현한다.

  - `readApprovedCopy` 읽기 방식은 `verification.mjs:128`의 handle 방식을 따른다: lstat 비교와 읽는 동안 변경되지 않았는지 확인.
  - 질의는 기존 로컬 `run` helper를 쓴다. 실패하면 예외를 던진다.

- [x] **Step 4: 통과 확인**

  Run: `node --test tests/node/runtime-git-evidence.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-workflow.integration.test.mjs`

  Expected: 전부 PASS

- [x] **Step 5: 동반 갱신** — Global Constraints 1~6. 3은 `git-evidence.mjs` 두 줄이다.

- [x] **Step 6: Implementer 보고** — 바뀐 파일, 명령 결과, 다시 고정한 값의 이전값과 새 값. Git 쓰기는 하지 않는다.

- [x] **Step 7: fresh Tester (mode: task)** — 아래 "T1 Tester 검사"

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `feat(runtime): 승인 개정 사본과 문서 index·커밋 관찰 추가`

**Criteria:**

- AC14(사본 읽기 쪽), AC18(코드 회귀), AC20(runtime 부분)
- `revisions`와 `documents`가 비면 질의와 반환이 바뀌지 않는다(G8).

**T1 Tester 검사:**

- Step 4 명령. 바뀐 모듈과 `readGit`·`readCommitGit` 소비자를 실행한다.
- 고정 해시 소비자: `node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/instruction-layout.test.mjs tests/node/manifest.test.mjs tests/node/plan.test.mjs`
- check script: `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`
- 읽기 전용: `git diff 990b002a -- lib/runtime/git-evidence.mjs`의 추가 줄에 플랫폼 식별자 조건이 없고, `readGitEvidence`와 `readPlanDocumentEvidence` 본문이 그대로인지 확인한다.

**Holds:** 기존 `readAssignmentGitEvidence` 소비 테스트가 깨지면 G8 위반 가능성이 있으므로 멈추고 보고한다.

---

### Task T2: `handoff-record save-revision`

**Goal/Scope:**

- spec 4.3을 구현한다. 기존 `write`는 바꾸지 않는다.
- 동반 갱신: runtime 사본, `baselineHash`(`command.mjs`가 hash 대상), MANIFEST, golden

**Predecessors:** T1 수용과 커밋. 이름·slug 규칙을 T1의 export에서 가져온다(PJ1).

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/handoff-record.mjs` | 새 export `saveRevisionCopy` |
| 소스 수정 | `lib/runtime/command.mjs:10-33` | `runHandoffRecordCommand`가 `save-revision`을 분기 |
| 테스트 수정 | `tests/node/runtime-handoff-record.test.mjs` | H1~H6 |
| 재생성·재고정 | `shared/skill/runtime/{handoff-record,command}.mjs`, `MANIFEST.sha256`, golden, `runtime-versions.test.mjs:11` | |

**allowedPaths (bridge):**

```
lib/runtime/handoff-record.mjs
lib/runtime/command.mjs
shared/skill/runtime/handoff-record.mjs
shared/skill/runtime/command.mjs
tests/node/runtime-handoff-record.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Consumes: `validRevisionSlug`, `validRevisionName`(T1)
- Produces:
  - `saveRevisionCopy({cwd: string, slug: string, sourcePath: string, contentHash: string, name: string}): Promise<SaveResult>`
    - `allow`: `{decision:'allow', path, contentHash, created: boolean}`
    - `deny`·`hold`: `{decision:'deny'|'hold', reasonCode, message}`. `fallback`은 넣지 않는다(J34).
  - CLI: `node <runtime>/cli.mjs handoff-record save-revision --cwd <abs> --slug <slug> --input -`
    - stdin JSON 필드는 정확히 `sourcePath`, `contentHash`, `name`이다.
    - 종료 코드: allow 0, deny 2, hold 3
    - 옵션·JSON 형식 오류: `{decision:'hold', reasonCode:'handoff_write_failed', message}`, 종료 코드 1, `fallback` 없음

  검사 순서와 결과(spec 4.3):

  1. slug → `invalid_slug`(deny)
  2. name → `invalid_revision_name`(deny)
  3. `observeCooperativeTarget(cwd)`
  4. `sourcePath`가 정규화된 절대 경로이고 `target.realpath` 안에 있으며 `inspectPath`를 통과해야 한다. 아니면 `source_outside_workspace`(deny)
  5. 원본을 `O_NOFOLLOW`로 읽는다. 해시가 다르면 `revision_source_mismatch`(hold), UTF-8이 아니면 `revision_not_utf8`(hold)
  6. 저장 경로 `<gitCommonDir>/arc/handoff/<slug>/plan-revisions/<name>`가 common dir 밖으로 나가면 `path_outside_common_dir`(deny)
  7. 디렉터리를 `0o700`으로 만든다. 같은 디렉터리에 `wx` 임시 파일을 만들어 바이트 그대로 쓰고 `sync`한다.
  8. `fs.link(temp, final)`로 공개한다.
     - `EEXIST`이면 기존 파일을 `O_NOFOLLOW`로 읽는다. 같은 바이트면 `created:false`, 다르면 `revision_exists`(deny)
  9. 임시 파일은 `finally`에서 지운다.

  기타 I/O 실패는 `handoff_write_failed`(hold, 종료 코드 3)다. 심볼릭 링크로 common dir 밖을 가리키면 기존 `write`와 같이 `path_outside_common_dir`이다.

**Pinning consumers:**

- `command.mjs` 참조: `runtime-cli`, `runtime-installed-entry`, `tui-package-consumer`, `role-bridge-resume`, `role-dispatch-cleanup`, `role-bridge-run`(SERIAL)
- `handoff-record.mjs`: `runtime-handoff-record`
- 고정 해시: `baselineHash`, MANIFEST 4줄, golden

- [x] **Step 1: 실패하는 테스트 작성** (`tests/node/runtime-handoff-record.test.mjs`, 기존 `linkedWorktree(t)` 사용)

  | ID | 테스트 이름 | 단언 |
  |---|---|---|
  | H1 | `save-revision copies exact bytes from a linked worktree` | worktree에 `'# plan\r\n- [ ] T1\r\n'` 작성. 결과가 `{decision:'allow', path:<arc>/handoff/s/plan-revisions/plan.md.v2.md, contentHash, created:true}`이고 저장 바이트가 원본과 `equals`. 디렉터리 모드 `0o700`(win32 제외). 남은 임시 파일 없음 |
  | H2 | `save-revision is idempotent for the same bytes and never overwrites` | 같은 입력을 다시 호출하면 `created:false`. 원본을 바꾸고 새 해시로 같은 이름에 저장하면 `deny`, `revision_exists`이고 저장 바이트는 그대로 |
  | H3 | `save-revision rejects invalid slug, name and source location` | slug `'../x'` → `invalid_slug`; name `'x.txt'`, `'../x.md'` → `invalid_revision_name`; worktree 밖 파일, worktree 안 심볼릭 링크 → `source_outside_workspace`. 모두 deny이고 `fallback` 키 없음 |
  | H4 | `save-revision holds hash and UTF-8 failures` | 틀린 `contentHash` → hold `revision_source_mismatch`; `[0xff]` 바이트와 그 해시 → hold `revision_not_utf8`. 저장 파일 없음 |
  | H5 | `save-revision holds a write failure without fallback` | `plan-revisions` 자리에 일반 파일을 만든다 → hold `handoff_write_failed`, `fallback` 없음 |
  | H6 | `cli parses handoff-record save-revision` | spawn으로 실행. allow 종료 0과 JSON 한 줄; invalid slug 2; `{"sourcePath":1}`, 추가 필드, `--input file`, 깨진 JSON은 1이고 출력에 `fallback` 없음; 해시 불일치 3. 기존 `write` CLI 테스트는 그대로 통과 |

- [x] **Step 2: 실패 확인** — `node --test tests/node/runtime-handoff-record.test.mjs`. H1~H6이 실패하고 기존 테스트는 PASS여야 한다.

- [x] **Step 3: 구현** — Interfaces의 순서와 결과대로 구현한다.

- [x] **Step 4: 통과 확인**

  - `node --test tests/node/runtime-handoff-record.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-dispatch-cleanup.test.mjs`
  - `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs`(SERIAL, 따로 실행)

- [x] **Step 5: 동반 갱신** — Global Constraints 1, 2, 4, 5, 6. `instruction-contracts.json`은 해당 없다.

- [x] **Step 6: Implementer 보고**

- [x] **Step 7: fresh Tester (mode: task)** — Step 4 두 명령, T1의 고정 해시 소비자 명령, check script 두 개. 읽기 전용으로 `writeHandoffRecord` 본문이 `990b002a`와 같은지 확인한다.

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `feat(runtime): handoff-record save-revision 명령 추가`

**Criteria:** AC14 전부. 기존 `write` 테스트가 바뀌지 않고 통과한다.

**Holds:** hard link를 쓸 수 없는 파일 시스템에서 테스트가 실패하면 대체 방식을 정하지 말고 보고한다.

---

### Task T3: 커밋된 작업 보호와 의존 작업 재기록 완화 (A1, 6.3)

**Goal/Scope:**

- spec 6.2 A1과 6.3을 구현한다. 개정 없는 workflow에도 적용한다(U4, 10.1 2~3).
- 재현 (iii), (iv)를 명령 테스트로 고정한다.
- 동반 갱신: runtime 사본, `baselineHash`, MANIFEST, golden

**Predecessors:** T2 수용과 커밋. 동작 의존은 없지만 생성물과 `cooperative.mjs`를 공유하므로 순서대로 커밋한다.

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/verification.mjs:36-45,51` | `affectedClosure`, `evaluateCommittedImpact`, `invalidateAffectedEvidence`의 `renewableBy`, 재기록 최소 revision |
| 소스 수정 | `lib/runtime/cooperative.mjs:83-121,194-198` | A1 연결, `:198`에서 `renewableBy` 전달 |
| 소스 수정 | `lib/runtime/cooperative-schema.mjs:59` | `tasks[].renewableBy`(text), `renewalFloor`(revision): 있을 때만 검사 |
| 테스트 | `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-cooperative.test.mjs` | V1~V3, C1~C3 |
| 재생성·재고정 | 위 3개 shared 사본, MANIFEST, golden, `baselineHash` | |

**allowedPaths (bridge):**

```
lib/runtime/verification.mjs
lib/runtime/cooperative.mjs
lib/runtime/cooperative-schema.mjs
shared/skill/runtime/verification.mjs
shared/skill/runtime/cooperative.mjs
shared/skill/runtime/cooperative-schema.mjs
tests/node/runtime-verification.test.mjs
tests/node/runtime-cooperative.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Produces:
  - `affectedClosure(state, affectedTaskIds?: string[]): Set<string>`
    - 생략하면 등록된 모든 작업이다. 있으면 그 ID와 의존 작업의 전이 집합이다.
    - `invalidateAffectedEvidence`가 이 함수를 쓰도록 바꾼다(DRY).
  - `evaluateCommittedImpact({state, affectedTaskIds}): GateDecision | null`
    - closure 안에서 `status==='committed'`이거나 `state.commits`에 `taskId`가 있는 작업이 있으면 A1 hold다.
  - `invalidateAffectedEvidence({state, changedVersions, affectedTaskIds, renewableBy?: string})`
    - `renewableBy`가 있으면 closure에서 `affectedTaskIds` 자신을 뺀 작업(의존 작업)에 `renewableBy`를 둔다.
    - `renewalFloor = t.renewalFloor ?? (t.invalidated ? t.invalidatedAt : 0)`
    - `renewableBy`가 없으면 closure 모든 작업에서 두 필드를 지운다.
  - `verification.mjs:51`의 최소 revision
    - `previous.renewableBy !== undefined && previous.renewableBy === a.requestId`이면 `previous.renewalFloor`
    - 그 밖에는 `previous.invalidatedAt`
    - `scopeVersion` 조건은 유지한다.
- `cooperative.mjs` 연결
  - `record`의 `scope`/`document`/`approval`에서 기존 target-preparation 판정 뒤(`:116` 다음) `decision.decision==='allow' && state.tasks.length`이면 `evaluateCommittedImpact`를 부르고, hold면 결과로 쓴다.
  - `:198`은 `renewableBy: approval(state, task.id)?.requestId`를 넘긴다. 마지막 승인 선택 방식은 `verification.mjs:19`와 같다.

**Pinning consumers:** `runtime-verification`, `runtime-cooperative`, `runtime-schema`, `runtime-workflow.integration`(scope marker 테스트 `:103-107`), `runtime-target-preparation`(scope 기록), `runtime-cli`(scope 기록 `:54`), 고정 해시

- [x] **Step 1: 실패하는 테스트 작성**

  `runtime-verification.test.mjs`(기존 `fixture()`, `taskRecord` 방식):

  | ID | 테스트 이름 | 단언 |
  |---|---|---|
  | V1 | `task re-record marks dependents renewable by the authorizing approval` | T1←T2←T3. `invalidateAffectedEvidence({…, changedVersions:{taskVersion:7}, affectedTaskIds:['T2'], renewableBy:'approval:a2'})` → T3 `renewableBy==='approval:a2'`, `renewalFloor===0`. T3가 미리 `invalidated:true, invalidatedAt:4`이면 `renewalFloor===4`. 이미 `renewalFloor:2`이면 2 유지. T2 자신에게는 두 필드가 없음 |
  | V2 | `approval scope or document invalidation clears renewal fields` | V1 결과에 `renewableBy` 없이 다시 무효화하면 T3에 두 필드 없음 |
  | V3 | `dependent re-record accepts only the renewing approval` | `previous={invalidated:true, invalidatedAt:9, renewableBy:'approval:a2', renewalFloor:5}`. 최신 승인 `{requestId:'approval:a2', revision:5}`이면 T3 재기록 allow. `requestId:'approval:a3'`, `revision:5`이면 hold `cooperative.task-approval-stale`. `requestId`가 없는 승인(revision 5)도 hold |

  `runtime-cooperative.test.mjs`. helper `committedWorkflow(t)`는 `start(t)` 뒤 상태 파일에 직접 넣는다.

  - 승인 `{kind:'approval', messageRef:'a1', requestId:'approval:a1', revision:1, actor:{id:'operator',role:'orchestrator'}, source:'operator-attested', scopeVersion:0, targetVersion:<state>, data:{approvalVersion:1, documentVersion:1}}`
  - T1 `committed`(paths `[code.mjs]`), `commits:[{taskId:'T1', commit:'c'.repeat(40), requestId:'commit1', observationSource:'local-git', source:'operator-attested', paths:['code.mjs']}]`
  - T2 `pending`, `dependencies:['T1']`
  - T3 `pending`, `dependencies:['T2']`
  - `readChanges` stub

  | ID | 테스트 이름 | 단언 |
  |---|---|---|
  | C1 | `committed task in an affected closure holds scope document and approval records` (AC9, (iv)) | 다음 6건이 모두 hold, `ruleIds` deepEqual `['cooperative.task-stale']`, reason `'Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: T1'`: `scope{paths,affectedTaskIds:['T1']}`, `scope{paths}`(생략), `approval{…, affectedTaskIds:['T1']}`, `approval{…}`(생략), `document{…, affectedTaskIds:['T1']}`, `approval{…, affectedTaskIds:['T0']}` + T0을 의존으로 갖는 committed T1. 각 hold 전후로 `tasks`, `checks`, `acceptances`, `commits`, `scopeVersion`이 deepEqual이고 `revision`만 1 증가 |
  | C2 | `affected closure without committed tasks still records` | `approval{affectedTaskIds:['T2']}` → allow. T2와 T3이 `held`, `invalidated`이고 T1은 그대로 |
  | C3 | `dependent can be re-recorded under the approval that renewed its predecessor` (AC11, (iii)) | a2 `{affectedTaskIds:['T2','T3']}` 기록 → T2 재기록(a2) allow → T3 재기록(a2) allow. 이어서 a3 `{affectedTaskIds:['T3']}` 기록 뒤 T3를 a2로 재기록하면 hold `cooperative.task-approval-stale`. 다른 경로: T2 재기록 뒤 scope 기록으로 T3를 다시 무효화하면 T3의 두 필드가 사라지고 a2 재기록이 hold |

- [x] **Step 2: 실패 확인** — `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs`. 새 테스트만 실패해야 한다.

- [x] **Step 3: 구현** — Interfaces대로 구현한다.

- [x] **Step 4: 통과 확인**

  Run: `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-target-preparation.integration.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-acceptance.test.mjs`

- [x] **Step 5: 동반 갱신** — Global Constraints 1, 2, 4, 5, 6

- [x] **Step 6: Implementer 보고**

- [x] **Step 7: fresh Tester (mode: task)**

  - Step 4 명령
  - 고정 해시 소비자 명령(T1과 같은 목록)
  - check script 두 개
  - Orchestrator가 `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs`를 따로 foreground로 실행해 기존 실제 Git 흐름 회귀가 없는지 기록한다. 수용 전 증거다.

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `fix(runtime): 커밋된 작업 영향 hold와 의존 작업 재기록 허용`

**Criteria:** AC9, AC11, AC16(10.1 2~3만 바뀜). 개정 승인 경로는 아직 없다.

**Holds:** 기존 테스트가 A1 때문에 실패하면 단언을 고치지 않는다. 사례와 함께 보고한다. A1이 그 테스트 흐름에 적용되는 것이 맞는지 Orchestrator가 판단한다.

---

### Task T4: 승인 줄기 기반 문서 판정, 배정, marker

**Goal/Scope:**

- spec 3, 4.5 계산부(`pendingDocumentRevisions`), 5.1~5.3, 6.4, 7.1을 구현한다.
- Q1을 해소한다: 같은 docs의 재승인 뒤에도 이전 커밋을 인정한다.
- AC12 marker는 stub 테스트로 확인한다.
- 동반 갱신

**Predecessors:** T3 수용과 커밋. T1의 `revisions` 관찰을 쓴다.

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/assignment.mjs:4,12-35,46-58` | 새 export, `approvedDocumentsCurrent` 시그니처 변경, 배정 5단계 |
| 소스 수정 | `lib/runtime/cooperative.mjs:53-55,201-214` | 배정 관찰에 `revisions` 전달, marker 6.4 |
| 테스트 | `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-target-preparation.test.mjs`(기존 M1 호출 유지 확인), `tests/node/runtime-workflow.integration.test.mjs`(AC12 stub) | |
| 재생성·재고정 | shared 사본 2개, MANIFEST, golden, `baselineHash` | |

**allowedPaths (bridge):**

```
lib/runtime/assignment.mjs
lib/runtime/cooperative.mjs
shared/skill/runtime/assignment.mjs
shared/skill/runtime/cooperative.mjs
tests/node/runtime-assignment.test.mjs
tests/node/runtime-target-preparation.test.mjs
tests/node/runtime-workflow.integration.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Consumes: `readAssignmentGitEvidence({target, documents, revisions})`의 관찰 필드(T1)
- Produces(`lib/runtime/assignment.mjs`):

  `completedTask(state, id): boolean` — 기존 `:4`의 `completed`를 이름만 바꿔 export한다.

  `documentLineage({state, documents}): {approvals: object[], documents: LineageDocument[]}`

  - `approvals`: `state.records` 가운데 다음을 모두 만족하는 승인 기록. 기록 순서를 유지한다.
    - `kind==='approval'`
    - `targetVersion===state.targetVersion`
    - `Array.isArray(data.documents)`
    - 문서별 `kind`, `path`, `gitPath`, `contentHash`, `commit`가 요청 `documents`와 같다(`approvalRef` 제외, 순서 무관).
  - `LineageDocument`는 다음 필드를 가진다.
    - 원래 문서에서: `kind`, `path`, `gitPath`, `commit`, `originalHash`
    - 문서 기준에서: `approvedHash`, `copyPath: string|null`, `approvalRequestId: string|null`
    - `revisions: {requestId, revision, messageRef, contentHash, copyPath, affectedTaskIds}[]`
  - 문서 기준은 `approvals` 가운데 `data.documentRevision.documents`에 같은 `gitPath`를 가진 마지막 기록이다. 없으면 `approvedHash=originalHash`, `copyPath=null`, `approvalRequestId=null`이다.

  `lineageRevisions(lineage): {gitPath, contentHash, copyPath}[]` — 문서 기준이 개정본인 문서만 담는다.

  `pendingDocumentRevisions({state, lineage, headHashes}): PendingRevision[]`

  - `PendingRevision`: `{kind, gitPath, contentHash, copyPath, approvalRef, approvalRequestId, affectedTaskIds}`
  - `headHashes`는 `Record<gitPath, string|null> | undefined`다.
  - 문서 기준이 개정본이고 다음 두 조건을 모두 만족하면 포함한다.
    - `state.commits[].documents`에 같은 `gitPath`와 그 `approvalRequestId`가 없다.
    - `headHashes?.[gitPath] !== approvedHash`. `headHashes`가 `undefined`이면 미커밋으로 본다.
  - `affectedTaskIds`는 spec 4.5대로 합친다. `approvalRef`는 문서 기준 승인의 `messageRef`다.

  `approvedDocumentsCurrent({state, documents, git}): {ok: true} | {ok: false, reason: string}`

  - 기존 `approvalRef` 인자는 없앤다. spec 5.3 표대로 요청 `documents` 순서로 판정하고, 처음 실패한 이유를 돌려준다.
  - 커밋 인정 `recognized(commit, gitPath)`는 spec 5.2의 1~4다.
    - 4는 `acceptances[acceptanceId].approval`이 `state.records`의 어떤 기록과 JSON 동일하고, 그 기록이 `lineage.approvals`에 있어야 한다는 뜻이다.
  - 개정 문서의 경우 구분:
    - 담긴 커밋 기록이 있거나 `git` 문서의 `headHash===approvedHash`이면 C
    - 그 밖은 P
  - P에서는 `workingPaths`에 문서가 있어도 hold하지 않는다. staged/untracked만 UNSTAGED다.

- `prepareCooperativeAssignment`
  - `:53` 호출을 새 시그니처로 바꾼다.
  - `:56` approval 검사 뒤에 7.1 5단계를 둔다: `pendingDocumentRevisions({state, lineage, headHashes: git 문서의 headHash})`에서 이 작업이 영향 목록에 있으면, 모든 미커밋 개정 문서의 `path`가 `task.paths` 중 하나에 들어가야 한다(`within`). 아니면 `hold(state,'documents',PATHS)`.
- `cooperative.mjs`
  - 배정: `lineage=documentLineage({state, documents: input.arguments.documents})`
    - `revisions=lineageRevisions(lineage)`가 비어 있지 않을 때만 `readGit({target, documents, revisions})`. 비면 기존 호출 그대로(PJ4)
  - marker(`:201-214`)
    - 대상 = `(marker.affectedTaskIds?.length ? marker.affectedTaskIds : state.tasks.map(t=>t.id)).filter(id=>!completedTask(state,id))`
    - 남은 대상이 0이면 풀지 않는다.
    - `readGit`에는 위와 같이 `revisions`를 넘긴다.
    - `approvedDocumentsCurrent({state, documents, git: observed})`
    - 나머지 조건은 그대로다.

**Pinning consumers:** `approvedDocumentsCurrent` 호출자 `cooperative.mjs:208`; 테스트 `runtime-assignment`, `runtime-target-preparation`(M1 `readinessAfterProgressCommit`), `runtime-workflow.integration`(marker), `runtime-git.integration`(later-assignment, env), `runtime-verification:159-168`(prepare 직접 호출)

- [x] **Step 1: 실패하는 테스트 작성** (`tests/node/runtime-assignment.test.mjs`)

  상수: `V2='sha256:'+'2'.repeat(64)`, `V2P='sha256:'+'3'.repeat(64)`, `V3='sha256:'+'4'.repeat(64)`, `C2='9'.repeat(40)`, `COPY='/common/arc/handoff/s/plan-revisions/plan.md.v2.md'`

  helper `revisionRecord(id, n, {hash, affected, copy=COPY})`: 승인 기록을 만든다.

  - `{kind:'approval', messageRef:id, requestId:'approval:'+id, revision:n*4, source:'operator-attested', actor:{id:'operator',role:'orchestrator'}, targetVersion:1, scopeVersion:0}`
  - `data:{approvalVersion:n, documentVersion:n, documents:<v1 documents, approvalRef만 id>, affectedTaskIds:affected, documentRevision:{documents:[{kind:'plan', gitPath:'plan.md', contentHash:hash, copyPath:copy}]}}`

  helper `pendingFixture()`:

  - `laterFixture()`의 `records[0]`에 `requestId:'approval:approved'`, `revision:1`을 더하고, `acceptances[0].approval`을 다시 clone한다.
  - `records.push(revisionRecord('v2', 2, {hash:V2, affected:['T2']}))`
  - T2: `approvalRef:'v2'`, 버전 2
  - request args: `approvalRef:'v2'`, 버전 2, `documents`=v2 기록 `documents`. `git.docsCommit.documents`도 같은 값으로 둔다.
  - git plan 문서: `{currentHash:V2, headHash:newHash, touchingCommits:[C1], copyValid:true, progressOnly:false}`, `workingPaths:['plan.md']`

  helper `committedFixture()`:

  - `pendingFixture()`에서 T2를 `committed`로 바꾸고 `commits`, `intents`, `acceptances`에 C2 기록을 더한다.
    - `commits[1].documents=[{gitPath:'plan.md', contentHash:V2P, approvedHash:V2, approvalRequestId:'approval:v2'}]`
    - `acceptances[1].approval`=v2 기록 clone
  - T3 `pending`, `dependencies:['T2']`, approval v2. v2 `affectedTaskIds:['T2','T3']`로 바꾼다.
  - request는 T3. git plan 문서: `{currentHash:V2P, headHash:V2P, touchingCommits:[C1,C2], copyValid:true, progressOnly:true}`, 경로 배열은 빈 배열

  | 테스트 이름 | 입력 | 기대 |
  |---|---|---|
  | `re-approval of the same documents keeps recorded commits recognized` (Q1, AC12 단위) | `laterFixture()`에 재승인 `r2`(같은 docs, `approvalRef:'r2'`, 버전 2, `documentRevision` 없음)를 추가. T2와 요청은 `r2` | allow. 수용 approval을 저장되지 않은 기록으로 바꾸면 OUTSIDE |
  | `pending revision assigns the affected task` (AC1 단위) | `pendingFixture()` | allow, `cooperative.assignment-prepared` |
  | `pending revision requires exact approved bytes` | `currentHash:'sha256:'+'5'.repeat(64)` | EXACT |
  | `pending revision must stay unstaged` | ① `stagedPaths:['plan.md']` ② `untrackedPaths:['plan.md']` | UNSTAGED |
  | `pending revision rejects unrecognized touching commits` | `touchingCommits:[C1,'e'.repeat(40)]` | OUTSIDE |
  | `affected task must own every pending revision path` | T2 `paths:['/workspace/other.mjs']` | hold `cooperative.documents`, PATHS |
  | `unaffected task assigns with prior approval while revision stays pending` | 요청 T2를 v1 `approved`로 하고 v2 `affectedTaskIds:['T9']` | allow |
  | `committed revision allows progress records` (AC6 단위) | `committedFixture()` | allow |
  | `committed revision requires a matching approved copy` (RF1) | `copyValid:false` | COPY |
  | `committed revision allows only progress records` | `progressOnly:false` | BEYOND |
  | `committed revision must be clean` | `workingPaths:['plan.md']` | UNCOMMITTED |
  | `revision equal to HEAD counts as committed without a carrying record` (J25) | `committedFixture()`에서 `commits[1].documents` 삭제, `headHash=currentHash=V2` | allow |
  | `withdrawn pending revision back to the original bytes is current` (RF2, B1) | `laterFixture()`에 `revisionRecord('v3',3,{hash:<원래 plan hash>, affected:['T2']})`. 관찰 `touchingCommits:[]`, `headHash=currentHash=원래 hash`, `copyValid:true`, `progressOnly:true` | allow |
  | `only the latest uncarried revision is pending` (RF3) | `pendingDocumentRevisions` 직접 호출. v2(`['T2']`)와 v3(`V3`, `['T4']`)가 있고 담긴 커밋 없음 | `[{kind:'plan', gitPath:'plan.md', contentHash:V3, copyPath:<v3>, approvalRef:'v3', approvalRequestId:'approval:v3', affectedTaskIds:['T2','T4']}]`. `headHashes={'plan.md':V3}`이면 `[]`. `commits[].documents`에 v3 `requestId`가 있으면 `[]`. `headHashes` 미지정이면 v3 항목 |
  | `lineage ignores approvals of other documents` | 다른 `commit`의 승인 기록 추가 | `documentLineage(...).approvals`에 없음 |

  `tests/node/runtime-workflow.integration.test.mjs`(stub, env 불필요). 새 test `scope change marker skips completed tasks for empty and new-ID lists`(AC12):

  - 기존 `scope change resolves…` helper 방식을 따른다.
  - 상태에 committed T1(commits, intent, acceptance 포함)을 직접 넣는다.
  - 두 경우를 확인한다.
    1. `scope{paths:[cwd], affectedTaskIds:['T2']}` + 재승인 + T2 계약 기록 → marker가 `resolvedBy`를 갖는다.
    2. 상태에 `affectedTaskIds:[]` marker를 직접 넣고 같은 흐름 → 풀린다.
  - 대상이 committed T1뿐이면 풀리지 않는다.
  - 참고: scope 기록은 T3의 A1 때문에 closure에 T1이 없어야 하므로 명시 목록을 쓴다.

- [x] **Step 2: 실패 확인** — `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-workflow.integration.test.mjs`. 새 테스트만 실패해야 한다.

- [x] **Step 3: 구현** — Interfaces대로 구현한다. N 경로(개정 없는 문서)는 기존 판정 순서와 문구를 그대로 둔다. 커밋 인정만 5.2로 바꾼다.

- [x] **Step 4: 통과 확인**

  Run: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-target-preparation.integration.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-schema.test.mjs`

- [x] **Step 5: 동반 갱신** — Global Constraints 1, 2, 4, 5, 6

- [x] **Step 6: Implementer 보고**

- [x] **Step 7: fresh Tester (mode: task)**

  - Step 4 명령
  - 고정 해시 소비자 명령
  - check script
  - Orchestrator가 `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs`를 실행한다. 기존 later-assignment, I1~I4, two-task 흐름이 그대로 PASS인지 기록한다(AC16 실제 Git).

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `feat(runtime): 승인 줄기 기반 문서 판정과 배정 관문`

**Criteria:** AC1·AC5·AC6·AC12의 단위 부분, AC16(10.1 1, 4), AC19 코드 부분. 개정 없는 기존 단언은 바꾸지 않는다.

**Holds:**

- 기존 `approvedDocumentsCurrent` 테스트 단언을 바꿔야 할 것 같으면 멈추고 보고한다(G8).
- `runtime-target-preparation.test.mjs`는 호출 시그니처 때문에만 고칠 수 있다. 단언 변경이 필요하면 보고한다.

---

### Task T5: 개정 승인 기록(A2~A4, R1~R5)과 `status` 표시

**Goal/Scope:**

- spec 4.1, 4.4(`records[]`), 4.5, 6.1, 6.2 A2~A4·R1~R5를 구현한다.
- target intent workflow의 기존 hold를 유지한다(AC17).
- 동반 갱신

**Predecessors:** T4 수용과 커밋

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/cooperative-schema.mjs:37-43,65` | `documentRevision` 입력 검사, `records[]` 저장 형식 검사 |
| 소스 수정 | `lib/runtime/assignment.mjs` | `evaluateDocumentRevisionApproval` |
| 소스 수정 | `lib/runtime/verification.mjs` | `evaluateRevisionImpact`(A2~A4) |
| 소스 수정 | `lib/runtime/cooperative.mjs:20,29-36,83-121` | `readCopy` 주입, record 연결, `status`의 `pendingRevisions` |
| 테스트 | `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-target-preparation.test.mjs`(AC17 1건) | |
| 재생성·재고정 | shared 사본 4개, MANIFEST, golden, `baselineHash` | |

**allowedPaths (bridge):**

```
lib/runtime/cooperative-schema.mjs
lib/runtime/assignment.mjs
lib/runtime/verification.mjs
lib/runtime/cooperative.mjs
shared/skill/runtime/cooperative-schema.mjs
shared/skill/runtime/assignment.mjs
shared/skill/runtime/verification.mjs
shared/skill/runtime/cooperative.mjs
tests/node/runtime-cooperative.test.mjs
tests/node/runtime-verification.test.mjs
tests/node/runtime-target-preparation.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Consumes:
  - `documentLineage`, `lineageRevisions`, `pendingDocumentRevisions`, `approvedDocumentsCurrent`(T4)
  - `affectedClosure`, `evaluateCommittedImpact`(T3)
  - `readApprovedCopy`(T1)
- Produces:
  - `validateCooperativeCommand`: `record` + `kind==='approval'` + `data.documentRevision !== undefined`일 때 spec 4.1의 5개 항목을 검사한다. 실패는 `fail('document revision')`이다.
  - `validateCooperativeState`: `records[]`의 `data.documentRevision`이 있으면 같은 형식을 검사한다.
  - `evaluateRevisionImpact({state, data}): GateDecision | null` — A2→A3→A4 순서. 작업이 없으면 `null`이다.
    - A2: `affectedClosure`의 등록된 미완료 작업(`completedTask` 아님) 가운데 `data.affectedTaskIds`에 없는 것
    - A3: commit intent가 `prepared`/`unknown`/`mismatch`
    - A4: `status==='accepted'`이고 `task.paths`가 개정 문서의 절대 `path`(원래 문서 묶음에서 같은 `gitPath`)를 덮는데 `affectedTaskIds`에 없는 작업
  - `evaluateDocumentRevisionApproval({state, request, git, copies}): GateDecision | null`
    - `request`는 record 입력이다.
    - `copies: {gitPath, ok: boolean}[]`는 `readCopy` 결과다.
    - R1→R5 순서로 판정한다. R1의 비교 대상은 `documentLineage({state, documents: data.documents}).approvals`다.
    - R4는 사본 실패면 COPY다. 같은 `copyPath`가 이전 기록의 `documentRevision`에서 다른 `contentHash`로 쓰였으면 R4-REUSE다.
    - R5는 새 기록(`requestId`, `revision: state.revision+1` 포함)을 더한 상태로 `approvedDocumentsCurrent`를 부른다. 실패 reason을 그대로 낸다.
  - `runCooperativeCommand({…, readCopy = readApprovedCopy})`
- `cooperative.mjs` record 순서(spec 6.1)
  1. 기존 판정과 target-preparation hold(`:83-116`)
  2. A1(T3)
  3. `documentRevision`이 있는 승인만:
     - `evaluateRevisionImpact`
     - `git=await readGit({target, documents: data.documents, revisions:<새 줄기의 lineageRevisions>})`. 예외는 hold `cooperative.documents`, reason은 예외 message(R2 예외)
     - `copies`(각 개정 문서마다 `readCopy`)
     - `evaluateDocumentRevisionApproval`
  - 3은 앞 판정이 `allow`일 때만 실행한다. hold면 무효화와 기록을 하지 않는다. 기존 경로대로 audit과 revision만 늘린다.
- `status`
  - 상태에 `documentRevision` 승인이 하나라도 있을 때만 다음을 한다.
    - 현재 `targetVersion`에서 마지막 개정 승인의 원래 문서로 `lineage`를 만든다(PJ6).
    - `readGit({target, documents, revisions})`로 `headHashes`를 얻는다. 실패하면 `undefined`다.
    - 출력에 `pendingRevisions`를 더한다.
  - 미커밋 개정이 있고 최종 판정이 `allow`이면 `{decision:'hold', ruleIds:['cooperative.unresolved']}`로 바꾼다.
  - 개정이 없는 workflow는 Git 질의와 필드를 더하지 않는다(G8).

**Pinning consumers:** `runtime-cooperative`(status 출력), `runtime-schema`, `runtime-cli`, `runtime-target-preparation`(approval 기록), `runtime-legacy-plan-amend`(status), `runtime-external`(status allow 단언)

- [x] **Step 1: 실패하는 테스트 작성**

  `runtime-verification.test.mjs`:

  - V4 `revision impact requires dependents, resolved commits and accepted document owners`
    - A2: T2←T3, `affectedTaskIds:['T2']` → reason `'affectedTaskIds must include dependent tasks: T3'`
    - A3: commit intent `unknown` → `cooperative.unresolved`
    - A4: accepted T5가 plan 경로를 가짐 → reason `'Accepted tasks that own a revised document must be affected or committed first: T5'`
    - 모두 충족하면 `null`

  `runtime-cooperative.test.mjs`. helper `revisionWorkflow(t)`:

  - `start(t)` 뒤 상태에 승인 a1(원래 docs: spec, plan, `commit`=target head, `requestId:'approval:a1'`)을 넣는다.
  - committed T1(paths code, plan), commits, intent, acceptance(approval=a1)
  - T2 `pending`, `dependencies:['T1']`, paths other, plan
  - `readGit` stub은 `docsCommit`, `documents`(`observedHash`, `currentHash:V2`, `headHash:V1P`, `touchingCommits:[C1]`, `copyValid:true`)와 빈 경로 배열을 돌려준다.
  - `readCopy` stub은 `{ok:true}`
  - 개정 입력: `messageRef:'a2'`, 버전 2, docs approvalRef `'a2'`, `affectedTaskIds:['T2']`, `documentRevision:{documents:[{kind:'plan', gitPath:'plan.md', contentHash:V2, copyPath:<abs>}]}`

  | 테스트 이름 | 단언 |
  |---|---|
  | `document revision approval records and invalidates only affected tasks` | allow. 저장 기록에 `documentRevision`이 있고 T2만 held, T1 증거는 deepEqual(AC8 단위) |
  | `document revision schema errors are not stored` | 다음이 모두 `rejects /Cooperative schema: document revision/`이고 상태 파일 바이트가 같음: `documents:[]`, 항목 추가 필드, `kind:'code'`, 중복 `gitPath`, 해시 형식, 상대 `copyPath`, `affectedTaskIds` 생략, `data.documents` 생략 |
  | `document revision holds preserve evidence` (AC2) | R1(같은 `messageRef` `'a1'`), R1(버전 1), R1(actor implementer), R2(`commit` 다른 docs), R2(approvalRef ≠ messageRef), R2(`readGit` throw → reason은 그 message), R3(`contentHash`=현재 기준), R3(목록에 없는 gitPath `'x.md'`), R4(`readCopy` `{ok:false}` → COPY), R4-REUSE, R5(`currentHash` ≠ V2 → EXACT; `stagedPaths:['plan.md']` → UNSTAGED). 각각 정확한 rule과 reason이고, 전후 `tasks`, `checks`, `acceptances`, `commits`가 deepEqual |
  | `document revision checks run after committed-task and impact holds` | `affectedTaskIds:['T1']` → A1. `[]` + T2←T3 → A2 |
  | `status reports pending revisions and holds until carried` (AC15 단위) | 개정 기록 뒤 `status`: `pendingRevisions` deepEqual `[{kind:'plan', gitPath:'plan.md', contentHash:V2, copyPath, approvalRef:'a2', approvalRequestId:<requestId>, affectedTaskIds:['T2']}]`, decision hold. 상태에 `commits[].documents`(v2 `requestId`)를 넣으면 `pendingRevisions` deepEqual `[]` |
  | `status reports pending revisions when Git observation fails` (RF4) | `readGit` throw → `pendingRevisions` 1건. 다른 hold(`verification-stale`)가 먼저여도 출력됨 |
  | `status without revisions adds no field or Git query` | `readGit` stub 호출 횟수 0, `Object.hasOwn(out,'pendingRevisions')===false` |

  `runtime-target-preparation.test.mjs`:

  - AC17 `prepared target intent still holds a document revision approval`: target intent workflow에서 개정 승인 → hold `cooperative.target-preparation`

- [x] **Step 2: 실패 확인** — `node --test tests/node/runtime-cooperative.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-target-preparation.test.mjs`

- [x] **Step 3: 구현** — Interfaces대로 구현한다.

- [x] **Step 4: 통과 확인**

  Run: `node --test tests/node/runtime-cooperative.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-target-preparation.integration.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-evaluate.test.mjs`

- [x] **Step 5: 동반 갱신** — Global Constraints 1, 2, 4, 5, 6

- [x] **Step 6: Implementer 보고**

- [x] **Step 7: fresh Tester (mode: task)** — Step 4 명령, 고정 해시 소비자, check script, Orchestrator의 env 통합 실행(T4와 같은 명령)

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `feat(runtime): 미커밋 개정 승인 기록과 status 표시`

**Criteria:** AC2, AC10, AC15(단위), AC17. 개정 없는 workflow의 `status` 출력은 그대로다.

**Holds:** 기존 approval 기록 테스트의 판정이 바뀌면 멈추고 보고한다.

---

### Task T6: 수용·커밋의 승인 문서 내용 검사

**Goal/Scope:**

- spec 4.4(`acceptances[]`, `commits[]`), 7.2~7.4를 구현한다.
- 동반 갱신

**Predecessors:** T5 수용과 커밋(T4 줄기, T1 index 관찰)

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/acceptance.mjs:35-69` | D1~D5, `documentEvidence`, 7.3, 7.4 |
| 소스 수정 | `lib/runtime/cooperative.mjs:56-59` | accept, commit, 커밋 결과의 `readCommitGit`에 `documents` 전달 |
| 소스 수정 | `lib/runtime/cooperative-schema.mjs:64` 이후 | `acceptances[].documentEvidence`, `commits[].documents` 형식(있을 때만) |
| 테스트 | `tests/node/runtime-acceptance.test.mjs` | A-1~A-6 |
| 재생성·재고정 | shared 사본 3개, MANIFEST, golden, `baselineHash` | |

**allowedPaths (bridge):**

```
lib/runtime/acceptance.mjs
lib/runtime/cooperative.mjs
lib/runtime/cooperative-schema.mjs
shared/skill/runtime/acceptance.mjs
shared/skill/runtime/cooperative.mjs
shared/skill/runtime/cooperative-schema.mjs
tests/node/runtime-acceptance.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Consumes: `documentLineage`, `pendingDocumentRevisions`(T4), `readCooperativeCommitGitEvidence({…, documents})`(T1)
- Produces:
  - `evaluateCooperativeAcceptance`
    - 기존 검사(`:37-41`)가 모두 통과하고, 작업 승인 `data.documents`의 줄기에 개정 문서가 하나라도 있으면 D1~D5를 차례로 검사한다.
    - D1, D2는 `pendingDocumentRevisions({state, lineage, headHashes: indexDocuments의 headHash})`를 쓴다.
    - D3~D5는 `g.stagedPaths`에 있는 줄기 문서 전부에 적용한다.
    - 통과하면 `acceptance.documentEvidence=[{gitPath, stagedHash, approvedHash, approvalRequestId}]`(staged된 줄기 문서)를 저장한다.
    - 줄기에 개정이 없으면 필드를 쓰지 않는다.
  - `prepareCooperativeCommit`
    - 기존 검사 뒤 `a.documentEvidence`가 있으면, 각 항목의 `approvedHash`와 `approvalRequestId`가 현재 `documentLineage`의 같은 `gitPath`와 같아야 한다. 아니면 STALE-ACCEPT. 사본은 쓰지 않는다.
  - `reconcileCooperativeCommit`
    - `validateGitCommitResult` 통과 뒤 `a.documentEvidence`가 있으면 `g.committedDocuments`에서 같은 `gitPath`의 `contentHash===stagedHash`여야 한다. 아니면 `reject(COMMITTED-DIFF)`(결과 `mismatch` 보존).
    - 같으면 `transition.commit.documents=documentEvidence.map(e=>({gitPath:e.gitPath, contentHash:e.stagedHash, approvedHash:e.approvedHash, approvalRequestId:e.approvalRequestId}))`
  - `cooperative.mjs`
    - 대상 작업(accept/commit은 `input.taskId`, 커밋 결과는 intent의 `taskId`)의 마지막 적용 승인 `data.documents`로 줄기를 만든다.
    - 개정이 있을 때만 `documents: lineage.documents.map(d=>({gitPath:d.gitPath, commit:d.commit, approvedHash:d.approvedHash, copyPath:d.copyPath}))`를 넘긴다(G8).
  - ESM 순환(`acceptance→assignment→store→acceptance`): `assignment.mjs`의 함수는 호출 때만 쓴다. 모듈 최상위에서 상대 모듈 값을 읽지 않는다(spec 5.1).

**Pinning consumers:** `runtime-acceptance`, `runtime-workflow.integration`(two-task, synthetic acceptance), `runtime-store`(`applyCooperativeCommitTransition`), `runtime-schema`, `runtime-git.integration`(acceptance 흐름, env)

- [x] **Step 1: 실패하는 테스트 작성** (`tests/node/runtime-acceptance.test.mjs`)

  helper `revisedAcceptanceFixture()`(기존 `fixture()` 확장):

  - 원래 docs: plan 하나, `commit:oid('e')`, `path:'/workspace/plan.md'`
  - `records`
    - v1: `requestId:'approval:v1'`, `revision:1`, `data.documents`
    - v2: `messageRef:'v2'`, `requestId:'approval:v2'`, `revision:4`, 버전 2, `affectedTaskIds:['T1']`, `documentRevision`(V2)
  - T1: `approvalRef:'v2'`, 버전 2, `paths:['/workspace/code.mjs','/workspace/plan.md']`
  - git: `stagedPaths:['code.mjs','plan.md']`, `indexDocuments:[{gitPath:'plan.md', regular:true, stagedHash:V2P, headHash:V1, copyValid:true, progressOnly:true}]`

  | ID | 테스트 이름 | 단언 |
  |---|---|---|
  | A-1 | `acceptance with all pending revisions records document evidence` | allow. `documentEvidence` deepEqual `[{gitPath:'plan.md', stagedHash:V2P, approvedHash:V2, approvalRequestId:'approval:v2'}]` |
  | A-2 | `acceptance holds when affected task omits or splits pending revisions` | D1: T1 paths code만, staged code만 → PATHS. D2: spec도 v2에서 개정되고 spec이 미커밋인데 plan만 staged → TOGETHER. D2: 둘 다 경로에 있지만 spec 미staged → TOGETHER |
  | A-3 | `staged approved documents must be regular, backed and progress-only` | `regular:false` → REGULAR; `copyValid:false` → COPY; `progressOnly:false` → STAGED-BEYOND. 모두 `cooperative.acceptance` |
  | A-4 | `unaffected task may be accepted without pending revisions` | v2 `affectedTaskIds:['T9']`, T1 승인 v1, staged code만 → allow, `documentEvidence` 없음 |
  | A-5 | `acceptance without revisions keeps the previous shape` | 기존 `fixture()` → allow이고 `documentEvidence` 키 없음 |
  | A-6 | `commit preparation and reconciliation bind accepted document hashes` | A-1 수용 → prepare allow. v3(`affectedTaskIds:['T9']`, plan V3) 추가 → STALE-ACCEPT. v3 없이 `committedDocuments:[{gitPath:'plan.md', contentHash:V2P}]` → allow, `proposedTransition.commit.documents` deepEqual `[{gitPath:'plan.md', contentHash:V2P, approvedHash:V2, approvalRequestId:'approval:v2'}]`. `contentHash:V2`이면 hold, COMMITTED-DIFF, `result.status==='mismatch'` |

- [x] **Step 2: 실패 확인** — `node --test tests/node/runtime-acceptance.test.mjs`

- [x] **Step 3: 구현** — Interfaces대로 구현한다.

- [x] **Step 4: 통과 확인**

  Run: `node --test tests/node/runtime-acceptance.test.mjs tests/node/runtime-store.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-evaluate.test.mjs`

- [x] **Step 5: 동반 갱신** — Global Constraints 1, 2, 4, 5, 6

- [x] **Step 6: Implementer 보고**

- [x] **Step 7: fresh Tester (mode: task)** — Step 4 명령, 고정 해시 소비자, check script, Orchestrator의 env 통합 실행

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `feat(runtime): 수용·커밋에서 승인 문서 내용 검사`

**Criteria:** AC3, AC4(단위)

**Holds:** ESM 순환 때문에 import 시점 오류가 나면 모듈 구조를 바꾸지 말고 보고한다.

---

### Task T7: 배정 종료 기록 (`assignment-end`)

**Goal/Scope:**

- spec 4.2, 4.4(`assignments[]`), 8절을 구현한다.
- 동반 갱신. `evaluate.mjs`를 바꾸므로 `instruction-contracts.json:175,179`도 다시 고정한다.

**Predecessors:** T6 수용과 커밋(E3는 T4 줄기와 T5 개정 승인을 쓴다)

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/cooperative-schema.mjs:40` | evidence kind에 `assignment-end` 추가, `data` 4필드 검사, `assignments[].status:'ended'`와 `ended` 형식 |
| 소스 수정 | `lib/runtime/assignment.mjs:46,65-67` | `evaluateAssignmentEnd`, 종료 배정의 경로·작업 제외, 종료 Implementer의 성공 결과 `mismatch` |
| 소스 수정 | `lib/runtime/evaluate.mjs:151` 앞 | `assignment-end` 관문 연결 |
| 소스 수정 | `lib/runtime/cooperative.mjs:186-200` | allow 시 배정을 `ended`로 바꾸고 기록 |
| 테스트 | `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-cooperative.test.mjs` | |
| 재생성·재고정 | shared 사본 4개, MANIFEST, golden, `baselineHash`, `instruction-contracts.json:175,179` | |

**allowedPaths (bridge):**

```
lib/runtime/cooperative-schema.mjs
lib/runtime/assignment.mjs
lib/runtime/evaluate.mjs
lib/runtime/cooperative.mjs
shared/skill/runtime/cooperative-schema.mjs
shared/skill/runtime/assignment.mjs
shared/skill/runtime/evaluate.mjs
shared/skill/runtime/cooperative.mjs
tests/node/runtime-assignment.test.mjs
tests/node/runtime-cooperative.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/instruction-contracts.json
tests/node/fixtures/installed-layout-golden.json
MANIFEST.sha256
```

**Interfaces:**

- Consumes: `documentLineage`(T4)
- Produces:
  - `evaluateAssignmentEnd({state, request}): GateDecision`
    - E1~E4 순서로 판정한다. 실패는 `cooperative.assignment`와 해당 reason이다.
    - allow는 `ruleIds:['cooperative.assignment']`, `proposedTransition:{assignmentEnd:{intentId, agentId, ended:{requestId, messageRef, approvalRef, approvalRequestId, revision: state.revision+1}}}`
    - E3: `approvalRef`인 기록이 다음을 모두 만족해야 한다.
      - `targetVersion===state.targetVersion`
      - `data.documentRevision`이 있다.
      - `documentLineage({state, documents: intent.documents}).approvals`에 있다.
      - `data.affectedTaskIds`가 작업을 포함한다.
      - `revision > intent.revision`
    - `ended.approvalRequestId`는 그 승인 기록의 `requestId`다.
  - `evaluateCooperative`: `record`이고 `kind==='assignment-end'`이면 `evaluateAssignmentEnd`를 반환한다. 위치는 `:151` 앞이다.
  - `cooperative.mjs`: allow이면 `state.assignments`에서 `intentId`와 `agentId`가 같은 `active` 항목의 `status='ended'`, `ended=…`. 입력은 기존처럼 `records`에도 남긴다. intent 상태는 바꾸지 않는다.
  - `prepareCooperativeAssignment:46`
    - 같은 작업 조건과 경로 겹침 조건에서 다음 intent는 뺀다: `status==='succeeded'`이고 `state.assignments.some(a=>a.intentId===i.requestId&&a.status==='ended')`
    - `correlation` 재사용 금지는 그대로 둔다.
  - `recordCooperativeAssignmentResult:67`
    - `succeeded`이고 `result.data.agentId`가 같은 `taskId`의 `ended` 배정 `agentId`와 같으면 `status='mismatch'`
  - 바꾸지 않는 곳: `verification.mjs:28`(`active`만 finding 해결 actor), `:31`, `acceptance.mjs:24`(종료 배정도 Tester 독립성에서 제외). 이미 원하는 동작이다.

**Pinning consumers:** `runtime-assignment`, `runtime-cooperative`, `runtime-evaluate`, `runtime-schema`, `runtime-verification`(독립성), `instruction-contracts.json:175,179`(`instruction-layout`)

- [x] **Step 1: 실패하는 테스트 작성**

  `runtime-assignment.test.mjs`. helper `endFixture()`:

  - T2 배정 intent `{requestId:'assign:T2', operation:'assign-agent', taskId:'T2', status:'succeeded', revision:3, correlation:'native:2', paths:['/workspace/other.mjs'], documents:<v1>}`
  - `assignments:[{intentId:'assign:T2', taskId:'T2', agentId:'impl-T2', status:'active'}]`
  - 개정 승인 v2(`revision:6`, `affectedTaskIds:['T2']`)
  - T2 `held`, invalidated
  - request: `record`, `actor:{role:'orchestrator'}`, `evidence:{kind:'assignment-end', messageRef:'operator:stopped', data:{intentId:'assign:T2', taskId:'T2', agentId:'impl-T2', approvalRef:'v2'}}`

  | 테스트 이름 | 단언 |
  |---|---|
  | `assignment end requires E1 to E4` (AC13) | allow. 각 변형의 reason: actor implementer → E1; intent `unknown` → E2; `agentId:'other'` → E2; 배정 `status:'ended'` → E2; v2 `affectedTaskIds:['T9']` → E3; v2 `revision:2` → E3; `documentRevision` 없는 승인 → E3(J21); T2 `accepted` → E4; T2 commit intent `prepared` → E4 |
  | `ended assignment releases task and path ownership but not correlation` | 배정이 ended이고 T2를 v2로 재기록한 상태에서 새 `correlation:'native:2b'` 배정 → allow. `correlation:'native:2'` → hold `cooperative.assignment-active` |
  | `late success from an ended Implementer is recorded as mismatch` (RF5) | 새 intent에 `agentId:'impl-T2'` 성공 결과 → `proposedTransition.result.status==='mismatch'`. `agentId:'impl-T2b'`이면 allow |

  `runtime-cooperative.test.mjs`:

  - `assignment-end record keeps history and intent status`: 명령 경로 allow 뒤 저장 상태를 단언한다.
    - `assignments[0].status==='ended'`
    - `ended` 필드 5개(`requestId`, `messageRef`, `approvalRef`, `approvalRequestId`, `revision`)
    - intent `status==='succeeded'`
    - `records.at(-1).kind==='assignment-end'`
    - schema 오류(`data`에 추가 필드, 빈 문자열)는 `rejects /Cooperative schema/`

- [x] **Step 2: 실패 확인** — `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs`

- [x] **Step 3: 구현** — Interfaces대로 구현한다.

- [x] **Step 4: 통과 확인**

  Run: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-cli.test.mjs`

- [x] **Step 5: 동반 갱신** — Global Constraints 1~6. 3은 `evaluate.mjs` 두 줄이다.

- [x] **Step 6: Implementer 보고**

- [x] **Step 7: fresh Tester (mode: task)** — Step 4 명령, 고정 해시 소비자(`instruction-layout` 포함), check script

- [x] **Step 8: Orchestrator 수용과 커밋** — 커밋 메시지: `feat(runtime): 배정 종료 기록 추가`

**Criteria:** AC13. `prepared`/`unknown`/`mismatch` 배정은 종료할 수 없다.

**Holds:** `evaluate.mjs`의 기존 순서(plan-amend, versions, revision)를 바꿔야 하면 멈추고 보고한다.

---

### Task T8: 미커밋 개정 실제 Git 통합 테스트

**Goal/Scope:**

- AC1, AC4~AC7, AC8, AC12(D), AC15를 실제 Git과 CLI로 검증한다.
- 테스트 파일만 바꾼다. 테스트 파일은 MANIFEST·golden 대상이 아니므로 동반 갱신은 없다.

**Predecessors:** T7 수용과 커밋. 모든 runtime 동작이 필요하다.

**Files:**

- 수정: `tests/node/runtime-git.integration.test.mjs`. 끝에 새 test 3개를 추가하고 `laterAssignmentFixtures`(`:205-252`)를 확장한다. 머리 주석 `:1-2`와 기존 test는 바꾸지 않는다.

**allowedPaths (bridge):**

```
tests/node/runtime-git.integration.test.mjs
```

**Interfaces:**

- Consumes:
  - CLI `handoff-record save-revision`(T2)
  - 개정 승인 입력(T5)
  - `assignment-end`(T7)
  - `status.pendingRevisions`(T5)
  - reason 약칭 표
- fixture 확장
  - `createFixture`가 `saveRevision(name, bytes)`를 돌려준다. 작업 파일 `plan.md`에 `bytes`를 쓰고 `runWorkflowCommand(['handoff-record','save-revision','--cwd',root,'--slug','fixture','--input','-'])`를 호출해 결과의 `path`를 반환한다.
  - `approveRevision(id, n, {affected, revised: [{kind, bytes, copyPath}]})`도 돌려준다.
  - `recordTask`는 `approvalRef`와 버전 인자를 받도록 넓힌다. 기존 호출은 기본값 `'approved'`, 1이다.

- [x] **Step 1: 테스트 작성** (모두 `{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'}`, `t.diagnostic`에 커밋 ID)

  **test 1 `cooperative CLI carries an approved pending plan revision in the next task commit`**

  | 시나리오 | 흐름 | 단언 |
  |---|---|---|
  | S-A (AC1, AC4, AC8, AC15) | T1 커밋(진행 기록) → v2 저장·승인(`affectedTaskIds:['T2']`) → T2 재기록(v2) → T2 배정 → v2+T2 진행 기록 staged → check → accept → commit → reconcile | 배정 allow. 커밋 전 `status.pendingRevisions.length===1`. reconcile 뒤 `commits[1].documents[0]`이 `{gitPath:'plan.md', contentHash:<실제 커밋 blob 해시>, approvedHash:h(v2), approvalRequestId:<v2 requestId>}`. `status.pendingRevisions` deepEqual `[]`. T1의 `tasks`·`checks`·`acceptances`·`commits[0]`이 승인 전과 deepEqual |
  | S-B, S-C (A~C 회귀) | v2 미커밋, 개정 승인 없이 기존 승인으로 T2 배정 | hold UNCOMMITTED(기존 A와 같음) |
  | S-copy (AC4, AC7, RF1) | S-A의 커밋 직전에 사본을 지운 뒤 reconcile → 다음 T3 배정 → 같은 바이트로 복구 → T3 배정 | reconcile allow(사본 불필요). 첫 T3 배정 hold COPY, 복구 뒤 allow. 사본을 다른 내용으로 바꾸면 hold COPY |
  | S-reapprove (AC7 현재 HEAD 재승인) | S-copy에서 사본을 복구하지 않음 → 현재 HEAD plan 바이트를 새 이름으로 저장 → v3 승인 | T3 배정 allow, 별도 문서 커밋 없음 |

  **test 2 `cooperative CLI judges revision variants`**

  | 시나리오 | 흐름 | 단언 |
  |---|---|---|
  | S-v3 (AC6, RF3) | v2 승인 → 커밋 전 v3 승인 | `pendingRevisions`는 v3 하나, `affectedTaskIds`는 합집합. v3를 담아 커밋한 뒤 빈 배열 |
  | S-withdraw (AC6, RF2) | T1 커밋 전·후 각각 v2 승인 → 작업 파일을 HEAD로 되돌림 → HEAD 바이트를 v3로 저장·승인 | 미커밋 개정 없음. 다음 배정 allow |
  | S-spec, S-plan (AC6) | spec만 개정 / plan만 개정 | 각각 담는 작업 커밋 allow. spec과 plan 둘 다 미커밋인데 plan만 staged이면 수용 hold TOGETHER |
  | S-later (AC6) | 개정 커밋 뒤 진행 기록만 더한 다음 작업 커밋 → 다음 배정 | allow |
  | S-unaffected (AC5) | T4를 새로 추가한 v2(`affectedTaskIds:['T4']`) → 영향 없는 T2(plan 경로 보유)가 v2를 담아 커밋 → T4(`dependencies:['T2']`) 배정 | T2 커밋 allow, T4 배정 allow |
  | S-exact (AC2 실제) | 승인 뒤 작업 파일 한 글자 변경 | 배정 hold EXACT |

  **test 3 `cooperative CLI recognizes prior commits after re-approval and resolves the scope marker`** (AC12, Q1·D)

  - T1 커밋 → `scope{paths:[root], affectedTaskIds:['T2']}` → 같은 docs 재승인(`a2`, 버전 2, `affectedTaskIds:['T2']`) → T2 재기록
  - marker `resolvedBy`가 있고 T2 배정이 allow

- [x] **Step 2: 구문과 skip 확인(Implementer)**

  Run: `node --test tests/node/runtime-git.integration.test.mjs` (env 없음)

  Expected: 모든 test가 skip되고 구문 오류가 없다. Implementer는 env를 켜고 실행하지 않는다.

  TDD 실패 근거: runtime 동작은 T1~T7의 단위 테스트가 먼저 실패를 확인했다. 이 task는 그 뒤에 쓰므로 실패를 먼저 볼 수 없다(PJ2).

- [x] **Step 3: Implementer 보고** — 시나리오별 기대값과 AC 대응

- [x] **Step 4: fresh Tester (mode: task)**

  - env 없는 실행으로 skip과 구문을 확인한다.
  - 시나리오 표와 테스트 단언이 AC와 spec 9.2 사례에 맞는지 정적으로 대조한다.
  - `git diff --name-only`로 이 파일만 바뀌었는지 확인한다.

- [x] **Step 5: Orchestrator 실행(수용 전 필수 증거)**

  - `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs`를 foreground로 두 번 실행한다. 기존 test와 새 test 3개가 모두 PASS여야 한다.
  - 다른 명령과 병렬로 돌리지 않는다.
  - 결과는 진행 기록과 인계 기록에 남긴다.

- [x] **Step 6: Orchestrator 수용과 커밋** — 커밋 메시지: `test(runtime): 미커밋 개정 실제 Git 통합 테스트 추가`

**Criteria:** AC1, AC4, AC5, AC6, AC7, AC8, AC12, AC15. 각 시나리오의 실제 Git 증거가 있어야 한다.

**Holds:**

- 실패가 runtime 결함이면 테스트를 기대에 맞추지 않는다. 결함 task와 사례를 보고한다. 수정은 Orchestrator가 정한 경로로 한다.
- 비목표(`Index includes another task changes`, target intent)에 걸리는 시나리오는 단언을 바꾸지 말고 보고한다.

---

### Task T9: 규칙 문서 변경과 문서 동반 갱신

**Goal/Scope:**

- spec 11절의 문장을 `shared/skill/references/` 5개 파일에 넣는다.
- MANIFEST와 golden을 다시 고정한다.

**Predecessors:** T8 수용과 커밋. 문장이 T1~T7 동작을 설명한다. MANIFEST·golden 공유.

**Files:**

| 파일 | 위치(`990b002a` 기준) | 변경 |
|---|---|---|
| `shared/skill/references/planning-common.md` | `:253` | 문장 교체(11.1) |
| 같은 파일 | `:284` | `any other change holds as a plan revision.` 교체, 같은 단락 끝에 문장 추가 |
| `shared/skill/references/handoff-common.md` | `:137` | 끝 절 교체(11.2) |
| 같은 파일 | `:139` | 첫 문장 뒤에 추가 |
| 같은 파일 | `:152` | `approvedSha256` 문장 뒤에 추가 |
| 같은 파일 | `:155` | 단락 뒤에 새 단락 |
| `shared/skill/references/handoff-prep-common.md` | `:40` | 끝에 추가 |
| `shared/skill/references/verification-common.md` | `:139` | 교체, 끝에 추가 |
| 같은 파일 | `:146`, `:150` | 끝에 추가 |
| `shared/skill/references/git-recovery-common.md` | `:13` | 단락 뒤에 새 단락 |
| `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json` | | 재생성 |

변경하지 않음: 절 제목, anchor, 기존 `handoff-record write` 문장, `rule-pins.json`(spec 11절 확인 결과 바뀌는 문장이 pin에 없음), 플랫폼 references

**allowedPaths (bridge):**

```
shared/skill/references/planning-common.md
shared/skill/references/handoff-common.md
shared/skill/references/handoff-prep-common.md
shared/skill/references/verification-common.md
shared/skill/references/git-recovery-common.md
MANIFEST.sha256
tests/node/fixtures/installed-layout-golden.json
```

**Interfaces:** Consumes는 T1~T7 동작이다. 문장 의미가 코드와 같아야 한다. Produces 없음.

**Pinning consumers (grep):** `instruction-language.test.mjs`, `rule-pins.test.mjs`, `test-scope-contract.test.mjs`, `instruction-layout.test.mjs`, `installed-layout-golden.test.mjs`, `plan.test.mjs`, `tests/test_harness_contract.py`, `tests/test_claude_payload.py`, MANIFEST의 references 5줄

- [x] **Step 1: 문장 넣기와 실패 확인**

  - spec 11절의 영어 문장을 그대로 넣는다.
  - 새 단위 테스트는 만들지 않는다. 문장을 넣은 직후 pin이 실패하는 것을 TDD 실패 단계로 삼는다.
  - Run: `node --test tests/node/installed-layout-golden.test.mjs`, `node scripts/update-manifest.mjs --check`
  - Expected: 둘 다 실패한다.

- [x] **Step 2: 동반 갱신** — Global Constraints 4, 5. diff는 references 5개 해시 줄에만 있어야 한다.

- [x] **Step 3: 통과 확인**

  - `node --test tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs`
  - `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests.test_harness_contract tests.test_claude_payload`

- [x] **Step 4: Implementer 보고** — 넣은 문장 원문 전부와 명령 결과

- [x] **Step 5: fresh Tester (mode: task)**

  - Step 3 명령, `node scripts/update-manifest.mjs --check`
  - 읽기 전용 확인
    - 절 제목과 anchor가 그대로인지
    - `handoff-record write` 문장(`git-recovery-common.md:13`)이 그대로인지
    - 링크 anchor `approved-cooperative-execution-path-within-the-repository`가 네 플랫폼 `skill/references/planning.md`에 있는지(grep)
  - 의미 대조: `save-revision` 명령과 필드, `documentRevision` 필드, `assignment-end` 필드, A1 문장, 재기록 완화 문장이 T1~T7 코드와 같은지

- [x] **Step 6: Orchestrator 수용과 커밋** — 커밋 메시지: `docs(references): 미커밋 개정 cooperative 절차 안내`

**Criteria:** AC18(안내 부분), AC19(공통 규칙이 네 설치 결과에 반영), AC20

**Holds:** `rule-pins`나 `test-scope-contract`가 실패하면 pin을 고치지 않는다. 문장 위치를 다시 확인하고 보고한다.

---

## Dependency and readiness 요약

| Task | 선행 | 공유 자원 | 배정 |
|---|---|---|---|
| T1 | docs 커밋, 승인, target 증거 | runtime 생성물, `instruction-contracts`(git-evidence) | cooperative 배정 |
| T2 | T1 | runtime 생성물 | cooperative 배정 |
| T3 | T2(순서만) | runtime 생성물, `cooperative.mjs` | cooperative 배정 |
| T4 | T3 | 같음 | cooperative 배정 |
| T5 | T4 | 같음 | cooperative 배정 |
| T6 | T5 | 같음 | cooperative 배정 |
| T7 | T6 | 같음, `instruction-contracts`(evaluate) | cooperative 배정 |
| T8 | T7 | 없음(테스트 1개) | cooperative 배정 |
| T9 | T8 | MANIFEST, golden | cooperative 배정 |

모든 task가 `baselineHash`, MANIFEST, golden, `cooperative.mjs` 가운데 하나 이상을 공유하므로 병렬로 진행하지 않는다.

## 최종 검증 (모든 task 수용 뒤)

**1. fresh Tester (mode: final), 범위 `990b002a..HEAD`(docs 커밋 포함)**

- pin·계약: `node --test tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/test-scope-contract.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs`
- 바뀐 모듈과 소비자: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-handoff-record.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-target-preparation.integration.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-store.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-dispatch-cleanup.test.mjs`
- SERIAL: `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs`
- Python: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests.test_harness_contract tests.test_claude_payload`
- check script: `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`
- 실제 Git(Orchestrator 실행, foreground): `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs`
- task 사이에 겹치는 파일 확인
  - `runtime-versions.test.mjs:11`: 마지막 값이 최종 바이트 해시와 같은지
  - `MANIFEST.sha256`, golden: 9개 runtime 파일과 5개 references가 모두 최종 해시인지
  - `instruction-contracts.json:175,179,188,200`
  - `cooperative.mjs`(T3~T7): A1→A2~A4→R 순서가 spec 6.1과 같은지
  - 이 plan 파일의 진행 기록: 승인 줄이 그대로인지
- AC19: `git diff 990b002a..HEAD -- lib/runtime`의 추가 줄에 `claude|codex|gemini|grok` 조건이 없는지

**2. 전체 회귀 trigger: 미해당(잠정, Orchestrator 확정)**

- 근거
  - 공개 export의 제거나 이름 변경은 `approvedDocumentsCurrent`의 `approvalRef` 인자 하나다. 호출자는 `cooperative.mjs` 한 곳이고, grep으로 확인했다.
  - 바뀐 9개 모듈을 참조하는 테스트 24개 파일을 1의 목록에 모두 넣었다.
- 대체 검사: 1의 목록 전부
- trigger로 판단하면 사용자 승인 뒤 `node tests/node/run-suites.mjs`와 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest`를 실행한다. SERIAL은 따로 실행한다. 결과는 기존 기준선 실패와 비교한다.

**3. 최종 Reviewer 1회 (고위험: 저장 형식, 중복 배정 방지)**

범위는 `990b002a..HEAD` 전체다. 중점:

- 반목표 5개
- 개정 없는 workflow의 판정과 hold 순서(G8, 10.1의 4개 예외만 바뀜)
- 사본 경로 탈출과 덮어쓰기
- 관찰 일관성(재관찰 비교)
- 미커밋 개정 일부 커밋 차단
- 종료 배정과 `correlation`·독립성
- ESM 순환
- 문장과 코드의 의미 일치

지적 사항은 Implementer → Reviewer로 다시 확인한다. 고친 내용은 해소될 때까지 커밋하지 않고, 해소 뒤 follow-up 커밋 하나로 넣는다.

**4. 이관 안내(spec 10.2)는 운영 사항이다.** push, 설치 갱신, 릴리스는 사용자 결정이다.

## AC↔Task 대응

| AC | Task |
|---|---|
| AC1 | T4(단위), T8 S-A |
| AC2 | T4, T5(명령 증거 보존), T8 S-exact |
| AC3 | T6, T8 S-spec/S-plan |
| AC4 | T6, T8 S-A, S-copy |
| AC5 | T4, T8 S-unaffected |
| AC6 | T4, T8 test 2 |
| AC7 | T4, T8 S-copy, S-reapprove |
| AC8 | T5, T8 S-A |
| AC9 | T3 C1 |
| AC10 | T5 V4 |
| AC11 | T3 V1~V3, C3 |
| AC12 | T4(단위, workflow stub), T8 test 3 |
| AC13 | T7 |
| AC14 | T1(사본 읽기), T2 |
| AC15 | T5, T8 S-A |
| AC16 | 모든 runtime task의 기존 테스트, T3·T4의 Orchestrator env 실행 |
| AC17 | T5 |
| AC18 | T1 G5, T9 |
| AC19 | 최종 검증 diff, T9 |
| AC20 | 각 runtime task 동반 갱신, T9, 최종 검증 |

spec 12절의 "변경" 파일은 모두 대응한다.

- `assignment.mjs`: T4, T5, T7
- `git-evidence.mjs`: T1
- `acceptance.mjs`: T6
- `verification.mjs`: T3, T5
- `cooperative.mjs`: T3~T7
- `cooperative-schema.mjs`: T3, T5, T6, T7
- `evaluate.mjs`: T7
- `handoff-record.mjs`, `command.mjs`: T2
- 테스트 8개: 각 task
- 고정 해시: 각 task
- references 5개: T9

## Author judgments

- PJ1. 사본 경로 규칙은 hash 대상인 `git-evidence.mjs`에 둔다. `handoff-record.mjs`(hash 비대상)가 import한다. gate 동작이 hash 밖 모듈에 기대지 않게 하기 위해서다. 그래서 T1을 T2보다 앞에 둔다.
- PJ2. 실제 Git 통합 테스트는 T8로 모은다. 파일 머리 주석상 Implementer는 실행할 수 없다. TDD 실패 단계는 각 runtime task의 단위·명령 테스트가 맡는다. 실행 주체는 머리 주석대로 Orchestrator다(직전 workflow의 Tester 실행 선례 대신 주석을 따름).
- PJ3. task 계약의 `dependencies`는 단일 사슬로 기록한다. plan 경로 공유 때문에 생기는 `Index includes another task changes`(비목표)를 피한다.
- PJ4. `readGit`과 `readCommitGit`에는 개정이 있을 때만 `revisions`·`documents`를 넘긴다. 개정 없는 workflow의 호출 인자를 그대로 둔다(G8).
- PJ5. `<IDs>`는 `state.tasks` 등록 순서로 `', '`로 잇는다.
- PJ6. `status`의 줄기는 현재 `targetVersion`에서 `documentRevision`을 가진 마지막 승인의 원래 문서로 정한다. 줄기가 여럿인 경우를 spec이 정하지 않았기 때문이다. 결과물 계약은 바뀌지 않는다.
- PJ7. `LineageDocument`에 helper 필드 `revisions`를 더하고, 새 export `lineageRevisions`와 `completedTask`를 만든다. 저장 형식은 바뀌지 않는다.
- PJ8. `readApprovedCopy` 실패는 `{ok:false}` 하나로 돌려준다. reason은 호출자가 COPY 문구로 정한다.

## Open decisions

없음.

## 진행 기록

진행 기록은 아래 표에 행을 덧붙여서만 남긴다. 승인 때 있던 줄은 고치지 않는다.

| Task | 상태 | Implementer | Tester | 커밋 |
|---|---|---|---|---|
| T1 | 수용 | 001b886d-5044-4b02-a24c-69a608fad05b | 50b629dc-c44d-4ada-a82f-97a84f6325ca | 이 커밋. G1 이름 길이 경계는 spec 4.3 정규식 기준(253자 허용, 254자 거부) |
| T2 | 수용 | e9ca10b2-5463-42f6-b38a-a99dad34633d | 2041aa41-8539-4cb9-b0d9-511cd87fdb6b | 이 커밋. tui-package-consumer 샌드박스 listen EPERM은 환경 문제(샌드박스 밖 통과) |
| T3 | 수용 | 44f2c9c3-f6ce-42f4-b500-3b1d1ba857b9 | 0b545630-2aa0-4691-bd96-2192114d677c | 이 커밋. C3 a2→a3 재기록 기대값은 spec 6.3 기준 cooperative.task-contract |
| T4 | 수용 | 62f5f03c-53d2-4eb2-9937-c887200522da | 53770063-fcb2-4f2a-a7db-f5039a09a5d1 | 이 커밋. |
| T5 | 수용 | 66107480-d6f0-4d05-b895-c7e731ba816d | 79f0b579-ebfe-4bd1-a003-f7b38373756c | 이 커밋. A2 빈 affectedTaskIds는 spec 6.2대로 closure가 비므로 테스트는 ['T2'] 입력으로 T3 누락 검증 |
| T6 | 수용 | de681eb1-a5ca-4179-a363-451418aec026 | a933cd72-1a5e-417a-aac3-33d171c5c1b2 | 이 커밋. |
| T7 | 수용 | 502f5224-cb9f-4368-9ca5-8c7f85dbb84d | a3957bf3-c81e-4e16-b1a9-8da018e22a0b | 이 커밋. |
| T8 | 수용 | 6283d2a2-a2bc-42a4-ab02-b27a01bff6b4 | a97a527a-41eb-4a6c-ad14-df3a9f9201d7 | 이 커밋. Orchestrator ARC_RUN_GIT_INTEGRATION=1 실행 2회 모두 21 pass/0 fail. T2 reconcile 뒤 T1 비교는 기존 snapshotConnections·postCommitFingerprint 갱신을 제외 |
| T9 | 수용 | f83095df-c496-48ba-af43-33e6839104d7 | bfbe18c6-db75-4354-82cb-02879de465cd | 이 커밋. Python 1건 실패(test_claude_skill_brief_requires_review_artifact_external_skills_and_waits, 'yield')는 master에도 있는 기준선 실패 |
