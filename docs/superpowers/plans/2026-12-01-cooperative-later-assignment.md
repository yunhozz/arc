# cooperative 후속 task 배정 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 승인 버전에서 CLI로 기록된 task 커밋이 승인 문서에 진행 기록만 더했다면, 다음 task도 `prepare assign-agent`로 배정되게 한다. 이와 함께 낡은 git 통합 테스트를 정비하고(F-a), 공통 검증 안내 2개를 추가한다(F-c, F-d).

**Architecture:**

- `git-evidence.mjs`
  - 현재 바이트가 승인 해시와 다를 때 예외를 던지지 않는다.
  - 대신 문서마다 관찰값을 붙인다: `headHash`, `touchingCommits`, `progressOnly`.
- `assignment.mjs`
  - 순수 함수 `approvedDocumentsCurrent`가 관찰값과 저장 상태(`commits`, `acceptances`, `intents`, `tasks`)로 출처를 판정한다.
  - `assignment.mjs:27`과 `cooperative.mjs:208`이 이 함수를 함께 쓴다.
- schema, 입력 계약, rule ID는 바꾸지 않는다.
- 안내 문장은 shared references 3개에 영어로 넣는다.

**Tech Stack:** Node.js ESM, `node:test`, git CLI(읽기 전용 질의), Python `unittest`(문서 계약 검사만)

**Spec:** `docs/superpowers/specs/2026-12-01-cooperative-later-assignment-design.md` (검토 완료 초안, SHA-256 `277a5c07e8ff124adfb9ffbdd787de25442972c734c1e918b635f843a0574828`)

**작업 위치:** `/Users/yunho/Desktop/project/arc`, 브랜치 `fix/cooperative-bounded-depth`(기준 HEAD `c53d4a8c3c7d178434369c2317168879bdf07d76`, PR #92). 새 브랜치는 만들지 않는다(U2).

**spec 11절 확인 결과:**

- R-P1(해당 없음): `tests/node/plan.test.mjs:9`의 `payload()`에는 플랫폼 `SKILL.md` stub, `models.toml`, `references/commit.md`, agent template, `shared/skill/runtime/git-query.mjs`만 들어간다. 그래서 `renderingBaseline`은 바뀌지 않는다.
- R-P2: T1 Step 3과 PJ3에서 정한다.
- R-P3: `cooperative.assignment`로 확인했다. 근거는 `assignment.mjs:16-17`의 허용 키다.

## Global Constraints

명령 실행

- 이 plan의 모든 명령에서 `node`는 `/Users/yunho/.nvm/versions/node/v22.18.0/bin/node`이다.
  - bridge PATH에는 `npm`이 없다.
  - brief에는 절대 경로를 그대로 적는다.
  - `npm run …` 대신 감싸진 node 명령을 직접 쓴다(spec 4.7).
- Python은 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest …`로만 실행한다.
- `tests/node/run-suites.mjs:5`의 `SERIAL` 파일(`role-bridge-run.test.mjs`, `role-routing-dispatch.test.mjs`)은 다른 파일과 섞지 않는다. 따로 `--test-concurrency=1`로 실행한다(spec 4.8).
- git 통합 테스트는 `ARC_RUN_GIT_INTEGRATION=1`일 때만 실행되며 임시 git 저장소를 만든다.
  - 파일 머리 주석(`:1-2`)에 따라 Implementer는 실행하지 않는다.
  - Tester가 실행한다(직전 workflow 선례).

hold reason

- 새 reason 3개를 쓴다. 모두 rule `cooperative.documents`다(J4, spec 4.4).
  - UNCOMMITTED: `Uncommitted approved document changes require a task commit or a plan revision`
  - OUTSIDE: `Approved document changed outside CLI-recorded task commits under the same approval`
  - BEYOND: `Approved document changes beyond progress records require a revised approval`
- 그 밖의 문서 조건은 기존 문구 `Exact committed planning documents for the declared depth plus current bytes must match approval`를 유지한다.
- `Current approved document hash mismatch`는 더 이상 나오지 않아야 한다.

바꾸지 않는 것

- 새 rule ID, 입력 schema, 저장 상태 필드를 만들지 않는다. 플랫폼 분기도 넣지 않는다(AC8, AC9).
- 아래 파일과 동작은 바꾸지 않는다.
  - `cooperative-9` 라벨(J6)
  - `acceptance.mjs`, `verification.mjs`, `schema.mjs`, `cooperative-schema.mjs`, `bootstrap.mjs`, `store.mjs`, `evaluate.mjs`
  - `cooperative.mjs:122` 매핑, 관문 순서(`assignment.mjs:18-29`)
  - `writing-plans.md`, `test-driven-development.md`(J7)
  - 플랫폼 `skill/references/*.md`, `package.json`
- 저장소 전용 명령 파일은 추가하지 않는다(U3).

생성물과 동반 갱신

- 생성물은 스크립트로만 다시 만든다.
  - `shared/skill/runtime/`: `node scripts/update-runtime-assets.mjs`
  - `MANIFEST.sha256`: `node scripts/update-manifest.mjs`
  - golden: `node tests/node/fixtures/installed-layout.mjs --write`
- 동반 갱신은 소스 테스트가 통과한 뒤에 한다.
- 순서: runtime assets → 해시 pin → MANIFEST → golden → plan baseline

작업 방식

- TDD: 실패하는 테스트를 먼저 쓰고, 실패를 확인한 뒤 구현한다.
- Implementer와 Tester는 Codex bridge다.
  - 쓰기는 `allowedPaths` 안에서만 한다. 디렉터리 항목은 `/`로 끝나야 하는데, 이 plan은 파일만 나열한다.
  - Git 쓰기와 의존성 설치는 하지 않는다. commit은 Orchestrator가 한다.
- 커밋 메시지는 `type(scope): 한국어 설명` 형식이다.
- 진행 기록은 그 task의 구현 커밋에 함께 넣는다. amend와 별도 docs 커밋은 금지다.
- 진행 기록(J5)은 체크박스 표시와 행 추가로만 남긴다. 승인 때 있던 줄은 고치지 않는다. 진행 기록 표는 빈 머리글로 시작하고 행만 덧붙인다.

이 workflow의 배정 방식(spec 7절)

- 설치된 runtime은 변경 전 버전이다.
- cooperative `prepare assign-agent`는 T1 배정에만 쓸 수 있다.
- T2와 T3는 cooperative 배정 없이 composite dispatch로 진행하고, 진행 기록에 그렇게 적는다.

## Review Focus

1. 문서 밖의 변경: 다른 파일이 staged, unstaged, untracked 상태여도 승인 문서 경로가 깨끗하면 후속 배정은 allow여야 한다. → T1 Step 1(a) S3 대조 사례
2. 병합 커밋만 문서를 바꾼 경우: 양쪽 부모 모두와 다른 병합(evil merge)이 문서를 바꿨다면 그 병합 커밋이 `touchingCommits`에 들어가고 hold여야 한다. → T2 Step 1 I3-merge
3. CRLF plan: `- [ ] x\r` → `- [x] x\r`는 허용한다. CRLF→LF 변환은 승인 줄 수정이므로 거부한다. → T1 Step 1(b) P6
4. 첫 배정 회귀: 현재 바이트가 승인 해시와 같으면 관찰값 필드가 없어도 allow여야 한다. 추가 git 질의도 하지 않아 기존 결과가 바뀌지 않아야 한다. → T1 Step 1(a) S1, T1 Step 3, T2 I1의 T1 배정
5. 문서가 둘 이상일 때
   - allow인 경우: spec은 그대로이고 plan만 바뀐 경우, 또는 둘 다 진행 기록만 바뀐 경우
   - 실패 reason: 요청 `documents` 순서에서 처음 실패한 문서의, 처음 실패한 조건
   - → T1 Step 1(a) S2 변형, S-order

---

### Task T1: 후속 배정 문서 판정 런타임과 런타임 동반 갱신

**Goal/Scope:**

- spec 4.1–4.4를 구현한다(F-b 코드).
- 테스트 S1–S7, P1–P7, M1과 Review Focus 1, 3, 4, 5를 추가한다.
- spec 6절의 런타임 동반 갱신을 한다.

**Predecessors:** 없음. 시작 조건은 다음과 같다.

- spec+plan 통합 승인 기록(Orchestrator 대리 승인. 사용자 위임: "플랜 작성되면 나 대신 승인하고 진행해")
- spec과 plan의 docs-only 커밋
- target 검증 증거(같은 브랜치)
- 이 task만 설치된 cooperative CLI로 배정할 수 있다.

**Files:**

| 구분 | 파일 | 내용 |
|---|---|---|
| 소스 수정 | `lib/runtime/git-evidence.mjs:120-128` | `readAssignmentGitEvidence`, 새 export `progressRecordsOnly`. 질의 helper는 이 파일 안에 둔다 |
| 소스 수정 | `lib/runtime/assignment.mjs` | 새 export `approvedDocumentsCurrent`. `:27`의 `o.currentHash===d.contentHash` 부분 교체 |
| 소스 수정 | `lib/runtime/cooperative.mjs` | `:5` import에 `approvedDocumentsCurrent` 추가. `:208`의 `o.currentHash===d.contentHash` 부분 교체 |
| 테스트 수정 | `tests/node/runtime-assignment.test.mjs` | S1–S7, Review Focus 1, 4, 5 |
| 테스트 수정 | `tests/node/runtime-git-evidence.test.mjs` | P1–P7. 이 파일은 이미 `git-evidence.mjs`를 import한다(`:7`) |
| 테스트 수정 | `tests/node/runtime-target-preparation.test.mjs` | M1. 기존 범위 변경 해소 helper `readinessAfterPlanOnlyApproval`(`:539-552`)를 따른다 |
| 재생성 | `shared/skill/runtime/{git-evidence,assignment,cooperative}.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json` | |
| 재고정 | `tests/node/runtime-versions.test.mjs:11` | `baselineHash`만 |
| 재고정 | `tests/node/fixtures/instruction-contracts.json:188,200` | `git-evidence.mjs` 해시. 두 값은 같다 |

변경하지 않는 파일과 이유:

- `tests/node/plan.test.mjs`: R-P1
- `bootstrap.mjs:21`의 `cooperative-9`: J6
- `rule-pins.json`: 런타임 문구를 고정하지 않는다.
- spec 5절에서 "변경 없음"으로 적은 모듈 전부

**allowedPaths (bridge):**

```
lib/runtime/git-evidence.mjs
lib/runtime/assignment.mjs
lib/runtime/cooperative.mjs
shared/skill/runtime/git-evidence.mjs
shared/skill/runtime/assignment.mjs
shared/skill/runtime/cooperative.mjs
MANIFEST.sha256
tests/node/runtime-assignment.test.mjs
tests/node/runtime-git-evidence.test.mjs
tests/node/runtime-target-preparation.test.mjs
tests/node/runtime-versions.test.mjs
tests/node/fixtures/instruction-contracts.json
tests/node/fixtures/installed-layout-golden.json
```

다음 경우에는 멈추고 보고한다. 어느 경우에도 `plan.test.mjs`는 고치지 않는다.

- runtime-assets 재생성이 위 3개 밖의 `shared/skill/runtime` 파일을 바꾼다.
- `plan.test.mjs`가 실패한다.

**Interfaces:**

- Consumes: 없음
- Produces (T2, T3, 이후 workflow가 의존)
  - `progressRecordsOnly(approved: Uint8Array, current: Uint8Array): boolean`
    - `lib/runtime/git-evidence.mjs`의 순수 함수(J1)
  - `readAssignmentGitEvidence({target, documents})`
    - 시그니처는 그대로다.
    - 반환의 `documents[i]`에는 항상 `currentHash`가 붙는다.
    - `docsCommit`이 있고 `currentHash!==contentHash`인 문서에만 다음이 더 붙는다.
      - `headHash: string|null`: HEAD에 경로가 없으면 `null`
      - `touchingCommits: string[]`: `rev-list` 순서
      - `progressOnly: boolean`
    - 커밋을 읽는 데 실패하면 지금처럼 예외를 던진다.
  - `approvedDocumentsCurrent({state, documents, approvalRef, git}): {ok: true} | {ok: false, reason: string}`
    - `lib/runtime/assignment.mjs`의 export, 순수 함수
    - `documents`는 승인된 문서 배열, `git`은 `readAssignmentGitEvidence` 반환값이다.
  - Global Constraints의 reason 문구 3개

**Pinning consumers (근거):**

- `shared/skill/runtime/*`: `scripts/update-runtime-assets.mjs`
- `MANIFEST.sha256`: `scripts/update-manifest.mjs`(lib, shared/skill 포함). lib 3줄과 shared 3줄이 바뀐다.
- `runtime-versions.test.mjs:11`: `baselineHash`(spec 6절)
- `instruction-contracts.json:188,200`: `instruction-layout.test.mjs`(grep, spec 6절)
- `installed-layout-golden.json`: 모든 조합의 `skills/arc/runtime/{git-evidence,assignment,cooperative}.mjs` 해시 줄(`installed-layout-golden.test.mjs`)
- `git-evidence.mjs`를 참조하는 테스트: `runtime-acceptance.test.mjs`, `manifest.test.mjs`, `runtime-assets.test.mjs`, `runtime-git-evidence.test.mjs`, `runtime-git.integration.test.mjs`
- `readAssignmentGitEvidence`와 `currentHash`를 쓰는 테스트: `runtime-assignment.test.mjs`, `runtime-target-preparation.test.mjs`, `runtime-workflow.integration.test.mjs`
- `plan.test.mjs`: 영향 없음(R-P1). 실행만 해서 확인한다.

- [x] **Step 1: 실패하는 테스트 작성**

  **(a) `tests/node/runtime-assignment.test.mjs` — S1–S7, Review Focus 1, 4, 5**

  helper `laterFixture()`는 기존 `fixture()`(`:6-14`)를 바탕으로 만든다.

  - 상수: `C1='d'.repeat(40)`, `newHash='sha256:'+'c'.repeat(64)`
  - `state.tasks`
    - T1(`state.tasks[0]`): `status:'committed'`, `paths:['/workspace/code.mjs','/workspace/plan.md']`
    - T2(추가): `{id:'T2', paths:['/workspace/other.mjs','/workspace/plan.md'], status:'pending', dependencies:['T1']}`. 나머지 버전 필드는 T1과 같다.
  - `state.commits=[{commit:C1, taskId:'T1', requestId:'commit1', acceptanceId:'accept1', paths:['code.mjs','plan.md'], observationSource:'local-git'}]`
  - `state.intents=[{operation:'commit', requestId:'commit1', taskId:'T1', status:'succeeded'}]`
  - `state.acceptances=[{id:'accept1', taskId:'T1', approval:structuredClone(state.records[0])}]`
  - request: `taskId:'T2'`, `arguments.paths=['/workspace/other.mjs']`, `correlation:'native:2'`
  - git 관찰값
    - `stagedPaths:[]`, `workingPaths:[]`, `untrackedPaths:[]`
    - plan 문서에 `{currentHash:newHash, headHash:newHash, touchingCommits:[C1], progressOnly:true}`를 덧붙인다.

  hold 단언은 모두 다음 셋을 확인한다.

  - `decision==='hold'`
  - `ruleIds` deepEqual `['cooperative.documents']`
  - 정확한 `reason`

  | 테스트 이름 | 입력 변형 | 기대 |
  |---|---|---|
  | `first assignment with approved current bytes needs no history observations` (S1, RF4) | 기존 `fixture()`. 관찰 문서에 `headHash`, `touchingCommits`, `progressOnly`가 없음 | `allow`, `['cooperative.assignment-prepared']` |
  | `changed document without touching commits is held` (S1) | `laterFixture()`에서 plan의 `touchingCommits:[]` | hold, OUTSIDE |
  | `later task assigns after recorded progress-only commit` (S2) | `laterFixture()` 그대로 | `allow`, `['cooperative.assignment-prepared']`, intent `docsCommit===commit` |
  | `later task assigns when every approved document has progress-only commits` (RF5) | spec 관찰 문서에도 plan과 같은 값을 덧붙임. `commits[0].paths`에 `spec.md` 추가 | `allow` |
  | `uncommitted approved document change is held` (S3) | 각각 ①`stagedPaths:['plan.md']` ②`workingPaths:['plan.md']` ③`untrackedPaths:['plan.md']` ④`headHash:'sha256:'+'e'.repeat(64)` | hold, UNCOMMITTED |
  | `unrelated dirty paths do not block later assignment` (RF1) | `stagedPaths:['notes.md']`, `workingPaths:['other.mjs']`, `untrackedPaths:['tmp.txt']` | `allow` |
  | `unrecorded touching commit is held` (S4) | ①`touchingCommits:[C1,'e'.repeat(40)]` ②`commits[0].observationSource='operator'` | hold, OUTSIDE |
  | `touching commit under another approval is held` (S5) | ①`acceptances[0].approval.messageRef='other'` ②`acceptances[0].approval.data.documents[1].contentHash='sha256:'+'f'.repeat(64)` ③`acceptances=[]` | hold, OUTSIDE |
  | `touching commit without completed task evidence is held` (S6) | ①`intents[0].status='unknown'` ②`tasks[0].invalidated=true` ③`tasks[0].status='accepted'` ④`commits[0].paths=['code.mjs']` | hold, OUTSIDE |
  | `recorded commit beyond progress records is held` (S7) | `progressOnly:false` | hold, BEYOND |
  | `first failing document condition decides the reason` (S-order, RF5) | 아래 두 경우 | 경우마다 적은 reason |

  `first failing document condition decides the reason`의 두 경우:

  - ① plan에 `workingPaths:['plan.md']`와 `progressOnly:false`를 함께 준다. → UNCOMMITTED
  - ② spec 관찰 문서에 `progressOnly:false`, `touchingCommits:[C1]`, `headHash=currentHash=newHash`를 주고, plan은 S2 그대로 둔다. → BEYOND. 요청 `documents`에서 spec이 먼저이기 때문이다.

  ①②③④로 표시한 변형은 같은 테스트 안에서 반복문으로 돌린다. 매번 `laterFixture()`를 새로 만든다.

  **(b) `tests/node/runtime-git-evidence.test.mjs` — P1–P7**

  - 테스트 이름: `progress record shape accepts only ticks and added lines`
  - `B=s=>Buffer.from(s)`로 입력을 만들고 `progressRecordsOnly`의 결과를 단언한다.

  | ID | 승인본 | 현재본 | 기대 |
  |---|---|---|---|
  | P1 | `'a\n- [ ] T1\n'` | 같음 | `true` |
  | P2 | `'- [ ] T1\n  * [ ] sub\n+ [ ] x\n'` | `'- [x] T1\n  * [X] sub\n+ [x] x\n'` | `true` |
  | P3 | `'a\nb\n'` | `'a\nnew\nb\n\| T1 \| 수용 \|\n'` | `true` |
  | P4 | `'- [x] T1\n'` | `'- [ ] T1\n'` | `false` |
  | P5-수정 | `'a\nb\n'` | `'a\nB\n'` | `false` |
  | P5-삭제 | `'a\nb\n'` | `'a\n'` | `false` |
  | P5-순서 | `'a\nb\n'` | `'b\na\n'` | `false` |
  | P5-표 행 수정 | `'\| T1 \| 대기 \| — \|\n'` | `'\| T1 \| 수용 \| — \|\n'` | `false` |
  | P5-체크와 본문 동시 변경 | `'- [ ] T1\n'` | `'- [x] T1 done\n'` | `false` |
  | P6-추가 | `'a\r\nb\r\n'` | `'a\r\nb\r\nc\r\n'` | `true` |
  | P6-체크 | `'- [ ] T1\r\n'` | `'- [x] T1\r\n'` | `true` |
  | P6-LF 변환 | `'a\r\n'` | `'a\n'` | `false` |
  | P7-현재본 | `'a\n'` | `Buffer.from([0x61,0x0a,0xff])` | `false` |
  | P7-승인본 | `Buffer.from([0xff])` | `'a\n'` | `false` |

  `typeof api.progressRecordsOnly==='function'`도 단언한다.

  **(c) `tests/node/runtime-target-preparation.test.mjs` — M1**

  helper `readinessAfterProgressCommit(t,progressOnly)`는 `readinessAfterPlanOnlyApproval`(`:539-552`)와 같은 순서로 다음을 한다.

  1. `preparedFirstDocument(t,'Bounded')` 다음에 scope `'new-scope'`를 기록한다.
  2. 저장 상태에 다음 항목을 직접 넣는다.
     - 승인 기록(`messageRef:'docs:approved'`)
     - 커밋된 T1: `paths=[code.mjs, plan.md]` 절대 경로, `scopeVersion=state.scopeVersion`, `status:'committed'`
     - `commits`: `commit:C1`, `paths:['code.mjs','plan.md']`, `observationSource:'local-git'`, `requestId:'commit1'`, `acceptanceId:'accept1'`, `taskId:'T1'`
     - commit intent `succeeded`
     - acceptance: `approval`은 위 승인 기록의 사본
  3. `f.args.readGit` stub을 바꾼다. plan 문서에 `currentHash=headHash=newHash`, `touchingCommits:[C1]`, `progressOnly`를 붙이고, 세 경로 배열은 빈 배열로 돌려준다.
  4. T2 task 계약(`'task:current'`)을 기록하고 allow를 단언한다.
  5. marker를 돌려준다.

  직접 넣은 항목이 `validateCooperativeState`를 통과하지 못하면 schema를 고치지 않는다. 대신 필요한 필드를 채운다. 기존 상태 형식은 그대로다(AC8).

  테스트는 두 개다.

  - `readiness resolves after a recorded progress-only commit`: `progressOnly:true`이면 `marker.resolvedBy==='record:task:current'`
  - `readiness holds after a recorded commit beyond progress records`: `progressOnly:false`이면 `marker.resolvedBy===undefined`

- [x] **Step 2: 실패 확인**

  Run: `node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-target-preparation.test.mjs`

  Expected:

  - 새 테스트가 다음 이유로 실패한다.
    - `progressRecordsOnly`가 없다.
    - S2와 RF1·RF5의 allow 사례가 기존 문구로 hold된다.
    - S3–S7의 reason이 다르다.
    - M1에서 `progressOnly:true`인데 해소되지 않는다.
  - 기존 테스트와 S1 첫 사례는 통과한다.

- [x] **Step 3: 구현** (spec 4.1–4.4)

  **`git-evidence.mjs` `progressRecordsOnly`**

  1. 두 입력을 기존 `text()`(fatal UTF-8)로 디코드한다. 예외가 나면 `false`다.
  2. `\n`으로 나눈다.
  3. 승인 줄을 앞에서부터 탐욕 방식으로 현재 줄에 대응시킨다. 다음 둘 중 하나면 대응이다.
     - 두 줄이 완전히 같다.
     - 승인 줄이 `/^(\s*[-*+] )\[ \](.*)$/s`에 맞고, 현재 줄이 같은 앞부분 + `[x]` 또는 `[X]` + 같은 뒷부분이다. `s` 플래그로 뒷부분에 `\r`까지 포함한다(PJ4).
  4. 승인 줄이 모두 대응되면 `true`다.

  **`git-evidence.mjs` `readAssignmentGitEvidence`**

  1. 첫 `readGitEvidence` 결과를 `structuredClone`해 둔다.
  2. 문서마다 `inspectPath`와 `currentHash`를 계산한다. `:125`의 예외는 지운다.
  3. `evidence.docsCommit`이 있고 `currentHash!==contentHash`인 문서가 하나라도 있을 때만 아래 질의를 한다(RF4).
     - 질의는 기존 `defaultRunner`만 쓴다. `:135`와 같은 로컬 `run` helper를 사용한다.
     - 질의가 실패하면 예외를 던진다.

     질의 순서:

     1. `rev-list --parents --max-count=257 <docsCommit>..<target.head>`
        - 줄마다 `commit parent*` 형식이고 모두 `oid`여야 한다.
        - 257줄이면 `throw Error('Too many commits since the approved document commit')`(상한 256, PJ3)
     2. 범위 커밋과 그 부모의 고유 객체마다 `ls-tree -z <obj> -- <대상 gitPath들>`
        - 경로별로 `mode type oid` 문자열을 기록하고, 경로가 없으면 "없음"으로 둔다.
        - 빈 출력은 "경로 없음"으로 허용한다. 출력 형식이 깨지면 예외를 던진다.
        - 결과는 객체별로 캐시한다.
     3. 문서별 `touchingCommits`: 범위 커밋 중 다음에 해당하는 것을 모은다(병합 커밋 포함, spec 4.1(b)-3).
        - 부모가 없는 커밋: 경로 항목이 있으면 포함
        - 부모가 있는 커밋: 부모 중 하나라도 경로 항목이 다르면 포함
     4. `headHash`: `target.head`에 항목이 없으면 `null`, 있으면 `hash(show <head>:<gitPath>)`
     5. `progressOnly`
        - 승인본 바이트를 `show <docsCommit>:<gitPath>`로 다시 읽는다.
        - 해시가 `contentHash`와 다르면 기존 문구 `Approved document hash mismatch`로 예외를 던진다.
        - `progressRecordsOnly(승인본, 현재 바이트)`의 결과를 쓴다.
  4. 마지막에 `readGitEvidence({target,documents})`를 다시 실행한다. 1의 사본과 `equal`하지 않으면 `throw Error('Git changed during assignment observation')`.
  5. `readGitEvidence`와 `readCooperativeCommitGitEvidence`는 바꾸지 않는다. `:118-119` 주석은 유지한다.

  **`assignment.mjs` `approvedDocumentsCurrent`**

  요청 `documents` 순서대로 각 `d`를 검사한다.

  1. `o = git.documents.find(o=>o.path===d.path&&o.gitPath===d.gitPath)`를 찾는다. `o`가 없거나 `o.observedHash!==d.contentHash`이면 기존 문구로 실패한다.
  2. `o.currentHash===d.contentHash`이면 이 문서는 통과다.
  3. 다음 중 하나면 UNCOMMITTED로 실패한다.
     - `o.currentHash!==o.headHash`
     - 세 경로 배열 중 하나가 배열이 아니다.
     - 세 경로 배열 중 하나에 `d.gitPath`가 있다.
  4. `touchingCommits`가 비어 있지 않은 배열이 아니면 OUTSIDE로 실패한다.
  5. `touchingCommits`의 커밋 `c`마다 아래를 모두 확인한다. 하나라도 어기면 OUTSIDE로 실패한다.
     - `state.commits`에 `commit===c`, `observationSource==='local-git'`이고 `paths`에 `d.gitPath`가 있는 기록이 있다.
     - 그 기록의 `taskId` task가 `committed`이고 `!invalidated`이다.
     - `operation==='commit'`이고 requestId와 taskId가 같은 intent가 `succeeded`이다.
     - `acceptances`에서 `id===acceptanceId`인 기록의 `approval.messageRef===approvalRef`이다.
     - 그 기록의 `approval.data.documents`가 `documents`와 JSON 동일하다.
  6. `o.progressOnly!==true`이면 BEYOND로 실패한다.
  7. 모든 문서가 통과하면 `{ok:true}`를 돌려준다.

  배열이 없는 상태 필드는 `state.commits??[]`처럼 기본값을 쓴다.

  **`assignment.mjs:27`**

  1. 기존 조건에서 `&&o.currentHash===d.contentHash`만 뺀다. 남은 조건이 실패하면 기존 hold를 그대로 낸다.
  2. 그 뒤 `const current=approvedDocumentsCurrent({state,documents,approvalRef:args.approvalRef,git})`를 부른다.
  3. `!current.ok`이면 `hold(state,'documents',current.reason)`.
  4. `:28-31`은 그대로 둔다.

  **`cooperative.mjs:208`**

  1. `documents.some(...)` 안에서 `&&o.currentHash===d.contentHash`를 뺀다.
  2. 조건 끝에 `||!approvedDocumentsCurrent({state,documents,approvalRef:approval.messageRef,git:observed}).ok`를 붙인다.
  3. reason은 내지 않는다(spec 4.4). `:122`는 그대로 둔다.

  바뀐 코드에 플랫폼 식별자 조건을 넣지 않는다(AC9).

- [x] **Step 4: 통과 확인**

  Run:

  1. Step 2 명령
  2. `node --test tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-target-preparation.integration.test.mjs`

  Expected: 전부 PASS. `runtime-git.integration.test.mjs`는 env가 없으면 skip된다. 이 단계에서는 실행하지 않는다.

- [x] **Step 5: 런타임 동반 갱신** (Step 4가 통과한 뒤, 순서대로)

  1. runtime assets
     - `node scripts/update-runtime-assets.mjs`를 실행한다.
     - `node scripts/update-runtime-assets.mjs --check`가 `Runtime payload verified`를 출력해야 한다.
     - 바뀐 파일은 위 3개뿐이어야 한다.
  2. `baselineHash`
     - `node --test tests/node/runtime-versions.test.mjs`를 실행한다.
     - 실패 출력에 나온 실제 해시로 `:11` `baselineHash`를 다시 고정한다. `:9-10`과 `cooperative-9`는 그대로 둔다.
     - 다시 실행해 PASS를 확인한다.
  3. `instruction-contracts.json`
     - `shasum -a 256 lib/runtime/git-evidence.mjs`의 hex로 `:188,200`을 다시 고정한다. 두 값은 같다.
     - `node --test tests/node/instruction-layout.test.mjs` PASS
  4. MANIFEST
     - `node scripts/update-manifest.mjs`를 실행한다.
     - `node scripts/update-manifest.mjs --check`가 verified를 출력해야 한다.
     - diff는 런타임 6줄에만 있어야 한다.
  5. golden
     - `node tests/node/fixtures/installed-layout.mjs --write`를 실행한다.
     - `node --test tests/node/installed-layout-golden.test.mjs` PASS
     - golden diff는 `skills/arc/runtime/`의 3개 파일 해시 줄에만 있어야 한다.
  6. plan baseline: `node --test tests/node/plan.test.mjs`가 파일 변경 없이 PASS여야 한다(R-P1). 실패하면 멈추고 보고한다.

- [x] **Step 6: Implementer 보고**
  - 바뀐 파일 목록
  - 각 명령의 결과
  - 다시 고정한 값의 이전값과 새 값
  - `plan.test.mjs`가 변경 없이 통과했는지
  - Git 쓰기는 하지 않는다.

- [x] **Step 7: fresh Tester (mode: task)** — 아래 "T1 Tester 검사"를 실행한다.

- [x] **Step 8: Orchestrator 수용과 커밋** — 진행 기록을 함께 넣는다. 커밋 메시지: `fix(runtime): cooperative 후속 task 배정에서 진행 기록 문서 허용`

**Criteria:**

| AC | 근거 |
|---|---|
| AC1(단위) | S2, RF5 |
| AC2 | S1, 기존 배정 테스트 |
| AC3 | S3, RF1 |
| AC4 | S1 두 번째 사례, S4–S6 |
| AC5, AC6 | S7, P1–P7 |
| AC7 | M1 |
| AC8 | 기존 schema·cooperative 테스트, `cooperative-9` |
| AC9 | diff 검사 |
| AC15(런타임 부분) | Step 5 |

**T1 Tester 검사 (pre-acceptance, task mode):**

- 관련 테스트와 고른 이유
  - Step 2·Step 4의 9개 파일: 바뀐 3개 모듈을 직접 실행하고, `readGit` stub과 `currentHash`를 소비한다.
  - `runtime-versions`, `instruction-layout`, `installed-layout-golden`, `plan`, `runtime-assets`, `manifest`: 다시 고정한 pin과 `git-evidence.mjs` 참조를 소비한다.
- git 통합: `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs`
  - 기존 실패 `cooperative CLI verifies exact approved document commit before durable assignment intent`는 base에서도 나는 baseline이다. T2에서 해소되며, 여기서는 결과만 기록한다.
  - 나머지 두 테스트는 PASS여야 한다.
- R-T1: `Current approved document hash mismatch` 문구나 `readAssignmentGitEvidence` 예외에 기대는 테스트가 없는지 확인한다. grep 결과와 위 실행 결과로 기록한다.
- check script: `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`
- AC9: `git diff c53d4a8c -- lib/runtime`의 추가 줄에 `claude|codex|gemini|grok` 조건이 없는지 읽기 전용으로 확인한다.
- `lib/runtime/bootstrap.mjs:21`과 그 shared 사본이 여전히 `cooperative-9`인지 확인한다.

**Holds:**

- golden이나 MANIFEST diff가 런타임 외 줄에 생기면 멈추고 보고한다.
- 첫 배정 경로에서 기존 테스트가 깨지면 G2 위반 가능성이 있으므로 멈추고 보고한다.
- M1에서 상태 schema를 바꿔야 할 것 같으면 멈추고 보고한다.

---

### Task T2: cooperative 문서 검사 git 통합 테스트 정비 (F-a, I1–I4)

**Goal/Scope:**

- spec 4.6 F-a 정비(F1)
- 실제 git으로 T1 동작을 검증하는 I1–I4, Review Focus 2(evil merge)
- 테스트 파일만 바꾼다. 테스트 파일은 MANIFEST·golden 대상이 아니므로 동반 갱신은 없다.

**Predecessors:**

- T1 수용과 커밋. I1–I4가 T1 동작을 검증하기 때문이다.
- cooperative 배정 없이 composite dispatch로 진행한다(spec 7절).

**Files:**

- 수정: `tests/node/runtime-git.integration.test.mjs:97-134`(F-a). 같은 파일 끝에 새 `test` 2개를 추가한다(I1–I4).
- 변경하지 않는 부분: 파일 머리 주석 `:1-2`, `:13-95`, `:136-195`

**allowedPaths (bridge):**

```
tests/node/runtime-git.integration.test.mjs
```

**Interfaces:**

- Consumes
  - T1의 reason 문구 3개
  - `readAssignmentGitEvidence` 반환의 `touchingCommits`(I3-merge에서 직접 호출)
  - `cooperative.assignment-prepared`
- Produces: 없음

**Pinning consumers:** 없음. env로만 켜는 테스트이고, 다른 파일이 이 파일을 고정하지 않는다.

- [x] **Step 1: 테스트 작성**

  **(F1) `:97-134` 정비(spec 4.6)**

  - `:109` actor를 `{id:'operator',role:'orchestrator'}`로 바꾼다.
  - helper `taskContract(revision)`를 추가한다. 형식은 `:155`를 따른다.
    - `requestId:'task:T1'`, `expectedRevision:revision`, `evidence.kind:'acceptance-evidence'`, `messageRef:'task:T1'`
    - task: `{id:'T1', paths:[code.mjs 절대 경로], criteria:['works'], requiredChecks:[{executable:process.execPath, args:['--version'], cwd:root, env:{}, outputs:[]}], dependencies:[], approvalRef:'approved', approvalVersion:1, documentVersion:1, scopeVersion:0, targetVersion:1}`
  - 'valid', 'tampered', 'mixed' 각각에서 승인 기록 직후 `taskContract(1)`을 기록한다.
  - revision 단언을 1씩 민다.

    | 위치 | 이전 | 이후 |
    |---|---|---|
    | `first-intent` | 1 | 2 |
    | `intent.revision` | 2 | 3 |
    | `native-result` `expectedRevision` | 2 | 3 |
    | `duplicate` | 3 | 4 |
    | `changed-file` | 1 | 2 |
    | `fake-git` | 2 | 3 |
    | `mixed-intent` | 1 | 2 |

  - 단언
    - 'valid': `code===0`, `persisted===true`, `ruleIds` deepEqual `['cooperative.assignment-prepared']`, 기존 intent `docsCommit`·`documents` 단언
    - 'tampered' `changed-file`: `ruleIds`에 `'cooperative.documents'`가 있다. reason은 UNCOMMITTED다. HEAD가 docs 커밋이고 spec이 커밋되지 않은 변경이기 때문이다.
    - `fabricated`: `ruleIds`에 `'cooperative.assignment'`가 있다(R-P3).
    - 'mixed': `ruleIds`에 `'cooperative.documents'`가 있다.
  - 'early'(`:116-119`)는 바꾸지 않는다.

  **(I1, I2, I4) 새 test `cooperative CLI assigns a later task after a recorded progress-only plan commit`**

  시나리오 helper `laterScenario(t,name)`는 `:136-195` 흐름을 따른다. `retainedRoot` 아래에 시나리오마다 저장소를 하나씩 만든다.

  1. 기초 파일
     - `code.mjs`, `other.mjs`
     - `spec.md`=`'spec\n'`
     - `plan.md`=`'# plan\n- [ ] T1\n- [ ] T2\n\n## 진행 기록\n\n| Task | 상태 |\n|---|---|\n'`
  2. base 커밋을 만든다.
  3. spec과 plan만 담은 docs-only 커밋을 만든다. documents의 `contentHash`는 실제 바이트 해시이고 `commit`은 이 docs 커밋이다.
  4. init(actor orchestrator) → 승인 기록(documents 포함)
  5. task 계약 두 개
     - T1: paths `[code.mjs, plan.md]`
     - T2: paths `[other.mjs, plan.md]`, `dependencies:['T1']`
  6. T1 `prepare assign-agent`: args.paths `[code.mjs]`, `correlation:'native:T1'`. allow를 단언한다.
  7. T1 배정 result를 `succeeded`(`agentId:'impl-T1'`)로 기록한다.

  `commitT1(planBytes)`:

  1. `code.mjs`를 바꾸고 `plan.md`에 `planBytes`를 쓴 뒤 두 파일을 `git add`한다.
  2. `status`의 `changeFingerprints.tasks.T1`로 check prepare·result를 기록한다(tester `fresh-tester`, `proven`).
  3. accept → commit prepare → `git commit` → reconcile `succeeded`
  4. 저장 상태에서 `commits.length===1`이고 T1이 `committed`인지 단언한다.

  `assignT2()`: T2 `prepare assign-agent`. args.paths `[other.mjs]`, `correlation:'native:T2'`, documents는 같다.

  | 시나리오 | `planBytes`와 추가 조작 | `assignT2()` 기대 |
  |---|---|---|
  | I1 progress | `- [x] T1`, 표에 `\| T1 \| 수용 \|` 행 추가 | `decision==='allow'`, `ruleIds` deepEqual `['cooperative.assignment-prepared']`, 저장 상태 intents에 T2 `assign-agent` `prepared` |
  | I2 edited | `- [x] T1`, `- [ ] T2 revised` | hold, `ruleIds`에 `cooperative.documents`, reason BEYOND |
  | I4 uncommitted | I1과 같이 커밋한 뒤 `plan.md`에 `- [x] T2`를 쓰고 커밋하지 않음 | hold, reason UNCOMMITTED |

  **(I3, Review Focus 2) 새 test `cooperative CLI holds approved documents changed outside recorded task commits`**

  docs 커밋 뒤, init 전에 CLI 밖에서 plan을 바꾸는 두 시나리오를 만든다.

  - I3-direct: plan에 `- [x] T1`만 커밋한다(진행 기록 모양).
  - I3-merge(evil merge)
    1. `git checkout -b side`, `other.mjs`를 바꿔 커밋한다.
    2. `git checkout fixture`, `code.mjs`를 바꿔 커밋한다.
    3. `git merge --no-ff --no-commit side`
    4. plan에 `- [x] T1`을 쓰고 `git add plan.md`, `git commit -m merge`. plan은 병합 커밋에서만 바뀐다.

  두 시나리오 모두 init → 승인 → T1 계약 순서로 기록한다. 그 뒤 T1 `prepare assign-agent`가 hold, `cooperative.documents`, reason OUTSIDE인지 단언한다.

  I3-merge에서는 `evidenceApi.readAssignmentGitEvidence({target:{realpath:root,gitCommonDir,head:mergeCommit,branch:'fixture'},documents})`를 직접 호출해 다음을 단언한다.

  - plan 문서의 `touchingCommits`가 deepEqual `[mergeCommit]`이다.
  - spec 문서는 `currentHash===contentHash`이고 `touchingCommits`가 없다.

  공통 사항:

  - 두 test 모두 `{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'}`이다.
  - git env와 hook 차단은 `:140-148`과 같다.
  - `t.diagnostic`에 commit ID들을 남긴다.

- [x] **Step 2: 구문과 skip 확인(Implementer)**

  Run: `node --test tests/node/runtime-git.integration.test.mjs` (env 없음)

  Expected: 모든 test가 skip되고 구문 오류가 없다. Implementer는 env를 켜고 실행하지 않는다(파일 `:1-2`).

  TDD 실패 근거:

  - F1은 기존 기준선 실패다(base 133c2165와 c53d4a8c 기록).
  - I1–I4는 T1 뒤에 쓰므로 실패를 먼저 볼 수 없다(PJ6). 실패 단계는 T1의 S·P·M 테스트가 맡는다.

- [x] **Step 3: Implementer 보고** — 바뀐 단언 목록, revision 대조표, 시나리오별 기대값. Git 쓰기는 하지 않는다.

- [x] **Step 4: fresh Tester (mode: task)** — 아래 검사를 실행한다.

- [x] **Step 5: Orchestrator 수용과 커밋** — 진행 기록을 함께 넣는다. 커밋 메시지: `test(runtime): cooperative 문서 검사 git 통합 테스트 정비`

**Criteria:** AC1(실제 git), AC3–AC5(실제 git), AC11, AC12, Review Focus 2

**T2 Tester 검사 (pre-acceptance, task mode):**

- `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs`
  - 5개 test(기존 3 + 새 2)가 모두 PASS여야 한다.
  - 기존 기준선 실패가 해소됐는지 기록한다.
- 같은 명령을 한 번 더 실행해 임시 저장소 정리와 재현성을 확인한다. 이 suite는 SERIAL이 아니지만 git 임시 저장소를 만들므로 다른 명령과 병렬로 실행하지 않는다.
- `git diff --name-only`로 `tests/node/runtime-git.integration.test.mjs`만 바뀌었는지 읽기 전용으로 확인한다.

**Holds:**

- I1에서 T1 수용이 `Index includes another task changes`로 hold되면 멈추고 보고한다. T2가 T1에 의존하므로 `acceptance.mjs:28-32`의 `waitingFor`가 이 경우를 제외해야 하고, 그렇지 않다면 spec 비목표 범위를 넘는 문제다. Orchestrator는 소스에서 이 제외를 확인했다.
- F1에서 `role:'orchestrator'` actor가 assign 경로에서 다른 rule로 거부되면 멈추고 보고한다.
- `fabricated`의 실제 rule이 `cooperative.assignment`가 아니면 단언을 맞추지 않는다. 실제 값과 함께 보고한다.

---

### Task T3: 공통 references 안내(F-b 사용 안내, F-c, F-d)와 문서 동반 갱신

**Goal/Scope:**

- spec 4.5, 4.7, 4.8의 영어 문장을 넣는다.
- 이 파일들의 바이트를 고정한 MANIFEST와 golden을 다시 고정한다.
- 대상 기준: AC10, AC13, AC14, AC15(문서 부분)

**Predecessors:**

- T1 수용과 커밋이 먼저다.
  - `MANIFEST.sha256`과 golden이 T1과 같은 파일이다.
  - 안내가 설명하는 동작이 T1에서 생긴다.
- T2와는 파일이 겹치지 않아 병렬로 진행할 수 있다. 커밋은 순서대로 한다.
- cooperative 배정 없이 composite dispatch로 진행한다(spec 7절).

**Files:**

| 파일 | 줄(c53d4a8c 기준) | 변경 |
|---|---|---|
| `shared/skill/references/planning-common.md` | `:229` | 첫 문장 뒤에 J5 문장 추가 |
| 같은 파일 | `:264` | 첫 문장 교체 |
| 같은 파일 | `:270` | `Record approved planning-document SHA-256 …` 뒤에 후속 task 조건 문장 추가 |
| `shared/skill/references/handoff-common.md` | `:153` 뒤, `:155` 앞 | 새 단락. 절 제목·anchor 유지 |
| `shared/skill/references/verification-common.md` | `:14` | `**Command execution:**` 단락 끝에 F-c 문장 |
| 같은 파일 | `:16` | `**Suite parallelism:**` 단락 끝에 F-d 문장. 새 단락 금지(J9) |
| `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json` | | 재생성 |

변경하지 않는 파일과 이유:

- `writing-plans.md`, `test-driven-development.md`: J7
- `handoff-prep-common.md`, `commit-common.md`: spec 4.5
- 플랫폼 `skill/references/*.md`: spec 5절
- `rule-pins.json`, `test-scope-contract.test.mjs`, `tests/test_claude_payload.py`: spec 6절
- `instruction-contracts.json`: 이 3개 파일이 없다.
- `plan.test.mjs`: R-P1

**allowedPaths (bridge):**

```
shared/skill/references/planning-common.md
shared/skill/references/handoff-common.md
shared/skill/references/verification-common.md
MANIFEST.sha256
tests/node/fixtures/installed-layout-golden.json
```

**Interfaces:**

- Consumes: T1의 판정 조건. 문장의 의미가 T1 Step 3의 (b)-1~5와 같아야 한다.
- Produces: 없음

**Pinning consumers (근거):**

- `instruction-language.test.mjs`: 영어 검사
- `test-scope-contract.test.mjs:189-211`: 단락 순서
- `rule-pins.json:6580,6610`: 단락 첫 문장(`rule-pins.test.mjs:17,67-70`)
- `tests/test_claude_payload.py:392-398`: `handoff.md` 절 제목
- `MANIFEST.sha256`: references 3줄
- golden: 모든 조합의 `skills/arc/references/{planning,handoff,verification}-common.md`
- `instruction-layout.test.mjs`

- [x] **Step 1: 문장 넣기와 실패 확인(pin 기준)**

  새 단위 테스트는 만들지 않는다. 문장을 넣은 직후 기존 pin이 실패하는 것을 TDD 실패 단계로 삼는다(선례 2026-11-30 T2).

  - 문장은 spec 4.5, 4.7, 4.8의 인용문을 쓴다. 다듬어도 되지만 의미는 같아야 한다.
  - F-c 문장에는 언어, 패키지 관리자, 저장소를 특정하는 요구가 없어야 한다.
  - handoff 단락의 링크는 `[planning](planning.md#approved-cooperative-execution-path-within-the-repository)`이다.

  Run: `node --test tests/node/installed-layout-golden.test.mjs`, `node scripts/update-manifest.mjs --check`

  Expected: 둘 다 실패한다.

- [x] **Step 2: 동반 갱신** (순서대로)

  1. MANIFEST
     - `node scripts/update-manifest.mjs`를 실행한다.
     - `node scripts/update-manifest.mjs --check`가 verified를 출력해야 한다.
     - diff는 references 3줄에만 있어야 한다.
  2. golden
     - `node tests/node/fixtures/installed-layout.mjs --write`를 실행한다.
     - `node --test tests/node/installed-layout-golden.test.mjs` PASS
     - diff는 references 3개 해시 줄에만 있어야 한다.

- [x] **Step 3: 통과 확인**

  Run:

  - `node --test tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs`
  - `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p test_claude_payload.py`

  Expected: 전부 PASS

- [x] **Step 4: Implementer 보고** — 넣은 문장 원문 6개, 다시 고정한 값, 명령 결과

- [x] **Step 5: fresh Tester (mode: task)** — 아래 검사를 실행한다.

- [x] **Step 6: Orchestrator 수용과 커밋** — 진행 기록을 함께 넣는다. 커밋 메시지: `docs(references): cooperative 후속 배정·검증 명령·순차 실행 안내 추가`

**Criteria:** AC10, AC13, AC14, AC15(문서 부분). 각 문장의 의미가 spec 인용문과 같아야 한다.

**T3 Tester 검사 (pre-acceptance, task mode):**

- Step 3 명령 전부. 바뀐 파일을 읽거나 그 바이트를 고정하는 테스트다.
- `node scripts/update-manifest.mjs --check`
- 읽기 전용 확인
  - `git diff --exit-code c53d4a8c -- shared/skill/references/writing-plans.md shared/skill/references/test-driven-development.md`(AC13)
  - `handoff-common.md`의 `## Initial Implementer assignment through the cooperative CLI` 제목이 그대로인지
  - 링크 anchor `approved-cooperative-execution-path-within-the-repository`에 해당하는 제목이 네 플랫폼 `skill/references/planning.md`에 있는지(grep)
- 의미 대조: 후속 조건 문장이 T1의 (b)-1~5와 같은 조건을 담는지 확인한다.
  - 현재 바이트가 HEAD와 같다.
  - staged, unstaged, untracked 상태가 아니다.
  - 같은 승인에서 기록된 커밋만 문서를 바꿨다.
  - 바뀐 것은 체크 표시와 줄 추가뿐이다.
- F-c와 F-d 문장이 기존 단락 끝에 있고 새 단락이 없는지 확인한다.

**Holds:**

- golden이나 MANIFEST diff가 references 3개 외 줄에 생기면 멈추고 보고한다(T1 이후 drift).
- `test-scope-contract`나 `rule-pins`가 실패하면 문장 위치를 다시 확인한다. pin을 고치지 말고 보고한다.

---

## Dependency and readiness 요약

| Task | 선행 | 공유 자원 | 병렬 | 배정 |
|---|---|---|---|---|
| T1 | 통합 승인, docs 커밋, target 증거 | `MANIFEST.sha256`, golden | 첫 ready batch | cooperative `prepare assign-agent` |
| T2 | T1 수용·커밋 | 없음(테스트 1개) | T3와 병렬 가능 | composite dispatch(cooperative 배정 없음) |
| T3 | T1 수용·커밋 | T1과 같은 `MANIFEST.sha256`, golden | T2와 병렬 가능, 커밋은 순차 | composite dispatch(cooperative 배정 없음) |

## 최종 검증 (모든 task 수용 뒤)

**1. fresh Tester (mode: final), 범위 `c53d4a8c..HEAD`**

- pin·계약: `node --test tests/node/runtime-versions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/manifest.test.mjs tests/node/runtime-assets.test.mjs`
- 바뀐 모듈과 그 소비자: T1 Step 2·Step 4의 9개 파일
- git 통합(따로 foreground로 실행): `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs`
- Python: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p test_claude_payload.py`
- check script: `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`
- task 사이에 겹치는 파일 확인
  - `MANIFEST.sha256`과 `installed-layout-golden.json`(T1·T3): 최종 HEAD에서 런타임 3개와 references 3개의 해시가 모두 맞는지
  - 이 plan 파일(진행 기록): 승인 줄이 그대로인지

**2. 전체 회귀 trigger: 미해당(잠정, Orchestrator 확정)**

판단 근거:

- 공개 export의 제거나 이름·시그니처 변경이 없다. 새 export 2개만 추가한다.
- `readAssignmentGitEvidence`의 동작 변화는 소비자를 grep으로 찾아 대체 검사에 모두 넣었다.
- references 변경은 pin 목록으로 다룬다.

대체 검사는 1의 목록 전부다. SERIAL 파일은 바뀐 모듈과 무관하므로 넣지 않는다.

Orchestrator가 trigger에 해당한다고 판단하면 다음을 실행한다.

- `node tests/node/run-suites.mjs`
- SERIAL 파일을 runner 밖에서 다시 돌릴 때는 `--test-concurrency=1`로 따로 실행한다.
- Python 전체는 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest`로 실행하고, 기존 기준선 실패와 비교한다.

**3. 최종 Reviewer 1회 (고위험: 런타임 관문 변경)**

범위는 `c53d4a8c..HEAD` 전체다. 중점:

- 반목표 4개
- 첫 배정 경로에서 추가 질의를 하지 않는지(G2)
- 병합 커밋과 부모 없는 커밋 판정
- 관찰 일관성(재관찰 비교)
- 질의 상한 256
- reason 우선순위
- `cooperative.mjs:208`이 같은 판정 함수를 쓰는지
- `cooperative-9` 유지
- 안내 문장과 코드의 의미가 같은지

지적 사항은 Implementer가 고치고 Reviewer가 다시 확인한다. 고친 내용은 해소될 때까지 커밋하지 않고, 해소 뒤 follow-up 커밋 하나로 넣는다.

**4. 설치 후 조치(spec 7절)는 운영 안내이고 구현 단계가 아니다.** push와 설치 갱신은 사용자 결정이다.

## Author judgments

- PJ1. 상위 task를 3개로 나눴다.
  - T2(실제 git 테스트)와 T3(안내)는 T1과 따로 반려될 수 있다.
  - T2는 Implementer가 git 통합 suite를 실행하지 않는 규칙(`:1-2`) 때문에 검증 경로가 다르다.
  - T2와 T3는 서로 독립이다.
- PJ2. 테스트 파일 배치
  - P1–P7은 이미 `git-evidence.mjs`를 import하는 `runtime-git-evidence.test.mjs`에 둔다.
  - M1은 기존 해소 helper가 있는 `runtime-target-preparation.test.mjs`에 둔다.
- PJ3. R-P2 질의 조합
  - 질의: `rev-list --parents --max-count=257`, 고유 객체별 `ls-tree` 캐시, `show`로 HEAD와 승인본 바이트 읽기, 마지막에 `readGitEvidence`로 재관찰해 비교
  - 범위 커밋 상한은 256이다. 넘으면 예외가 나고 `cooperative.documents`가 된다.
  - 시간 상한은 질의마다 기존 `defaultRunner`의 10초다.
- PJ4. 체크박스 정규식에 `s` 플래그를 써서 CRLF 줄 끝의 `\r`을 뒷부분에 포함한다.
- PJ5. 부모 없는 범위 커밋은 경로가 있으면 "건드림"으로 본다(보수적 판정).
- PJ6. T2는 T1 뒤에 쓰므로 I1–I4는 실패를 먼저 볼 수 없다. 실패 단계는 T1 단위 테스트와 F1 기준선 실패가 맡는다.
- PJ7. 관찰 필드는 `currentHash!==contentHash`이고 `docsCommit`이 있을 때만 붙인다. 첫 배정의 질의와 예외 가능성을 늘리지 않기 위해서다(G2, 반목표 4).
- PJ8. reason은 요청 `documents` 순서에서 처음 실패한 문서의 처음 실패한 조건으로 정한다.
- PJ9. `plan.test.mjs`는 allowedPaths에서 뺐다(R-P1). 실패하면 멈춘다.

## Open decisions

없음.

Orchestrator가 확인한 사항(spec 변경 불필요):

- spec 4.1(b)-4는 같은 승인 `messageRef`와 `documents`를 요구한다. 범위 변경 해소도 같은 조건을 따른다(G5).
- 그래서 범위가 바뀐 뒤 새 `messageRef`로 다시 승인하면, 앞 task가 남긴 진행 기록 커밋을 인정하지 않는다. marker는 해소되지 않고 후속 배정도 hold된다.
- 이는 spec 비목표("실행 중 개정·재승인 흐름은 다루지 않음")와 맞다.

## 진행 기록

진행 기록은 아래 표에 행을 덧붙여서만 남긴다. 승인 때 있던 줄은 고치지 않는다(J5).

| Task | 상태 | Implementer | Tester | 커밋 |
|---|---|---|---|---|
| T1 | 수용 | Codex bridge 484af415 (resume 2회: S6 무효화 변형만 T2 의존 제거 + 기존 task-stale 단언 추가 — Orchestrator 결정, 실행 helper 재사용 오류 1회) | Codex bridge 908c67b4 (mode: task) | 이 커밋 |
| T2 | 수용 | Codex bridge 79317e7c (cooperative 배정 없이 composite dispatch; test는 기존 4 + 신규 2 = 6개, plan의 "5개"는 오기) | Codex bridge 12318d8d (mode: task) ARC_RUN_GIT_INTEGRATION=1 6/6 PASS 2회, 기존 기준선 실패 해소 | 이 커밋 |
| T3 | 수용 | Codex bridge ef56df31 (cooperative 배정 없이 composite dispatch; 문장 6개 spec 인용문 그대로) | Codex bridge 08cdeeee (mode: task, resume 1회: 작업 공간 밖 임시 파일 허용 명확화) C1–C8 충족 | 이 커밋 |
