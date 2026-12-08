# cooperative task 승인 문서 경로 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: top-level task마다 새 Implementer(TDD)와 새 Tester(task 모드)를 배정한다. 모든 task를 수용·커밋한 뒤 final 모드 Tester를 돌리고, 그다음 Reviewer가 전체 변경을 1회 검토한다.)

- 작성: Planner(초안). 검토·확정: Orchestrator.
- 상태: 승인(사용자, 2026-12-08). 깊이: Architectural, 위험 high.
- approvalRef: (plan 승인 뒤 Orchestrator가 기록)

**Goal:** plan mode task 계약이 승인 문서 경로를 모두 포함하도록 런타임이 강제하게 한다. 이때 같은 문서 경로를 공유하는 task끼리 서로의 커밋을 막지 않아야 한다. Tester 뒤에 쓴 진행 기록도 같은 task 커밋에 실려야 한다.

**Architecture:**
- `assignment.mjs`에 순수 helper 두 개를 둔다: `taskDocumentPaths`, `approvedDocumentPaths`.
- `verification.mjs`가 맡는 일
  - 등록 검증(4.2)
  - task·final fingerprint에서 승인 문서 제외(4.6)
- `acceptance.mjs`가 맡는 일
  - `dirtyOtherTask`에서 승인 문서의 정확한 경로를 뺀다(4.3).
  - revision 유무와 상관없이 progress-only를 검사한다(4.5).
- `cooperative.mjs`가 맡는 일
  - 승인 문서 목록을 commit git evidence에 항상 넘긴다(O1).
  - scope-changed marker를 해소할 때 문서 경로를 뺀다(4.4).
- 사본·골든·해시 pin은 생성 명령으로만 갱신한다.

**Tech Stack:** Node ≥22 ESM, `node:test`, `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`, `tests/node/fixtures/installed-layout.mjs --write`

**Spec:** `docs/superpowers/specs/2026-12-08-cooperative-task-document-paths-design.md`
- v0.1, SHA-256 `d34babaa…3aab`(전체 값은 Orchestrator가 기록)
- 승인: 사용자, 2026-12-08
- 이 계획은 spec을 고치지 않는다. spec 5절 표의 갱신이 필요한 항목은 "spec diff 필요"에 모아 두었고, Orchestrator가 처리한다.

## 실행 환경과 기준
- 저장소 `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/bridge-toolchain-access`, 기준 HEAD `84ce7ddf25a0f898b9f756fa3af224386f4a49f3`
  - 사용자가 현재 checkout을 선택했다.
- 이 작업은 **설치본(변경 전) 런타임**으로 실행한다. 그래서 Orchestrator는 다음을 지킨다.
  - 모든 task의 cooperative `task.paths`에 다음 두 절대 경로를 넣는다. 변경 전 런타임은 독립 task의 공유 문서를 `dirtyOtherTask`로 hold하므로 task를 의존 체인으로 묶는다.
    - `/Users/ma-24-007/Desktop/workspace/arc/docs/superpowers/specs/2026-12-08-cooperative-task-document-paths-design.md`
    - `/Users/ma-24-007/Desktop/workspace/arc/docs/superpowers/plans/2026-12-08-cooperative-task-document-paths.md`
  - 순서: T1 → T2 → T3(각 task가 바로 앞 task에 의존)
  - 진행 기록
    - 변경 전 fingerprint는 plan 바이트를 포함한다. 그래서 task 진행 기록(체크박스, "구현 완료" 줄)은 **Tester 전에** stage한다.
    - Tester 결과·수용·커밋 SHA처럼 Tester 뒤에 확정되는 기록은 다음 task 커밋에 싣는다.
    - T3의 Tester 뒤 기록과 plan-level 기록은 final Reviewer follow-up 커밋이 있으면 거기에 싣는다. 없으면 canonical record에만 남긴다.
    - 별도 `docs(plan)` 커밋은 만들지 않는다.
- Implementer `allowedPaths`: 각 task의 **Files** 목록, 생성 산출물(`shared/skill/runtime/*.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`). Implementer는 spec·plan을 편집하지 않는다.
- 커밋: Orchestrator가 task를 수용한 뒤 task마다 1개 만든다. 형식은 `type(scope): 한국어 설명`이다.
- 공통 마무리 "사본·pin·골든 갱신"(T1, T3. T3는 1·3·5·6만):
  1. `node scripts/update-runtime-assets.mjs` 실행 뒤 `node scripts/update-runtime-assets.mjs --check` → 차이 없음
  2. 새 런타임 해시 확인: `node --input-type=module -e "const m=await import('./lib/runtime/bootstrap.mjs');console.log((await m.cooperativeVersions()).runtimeHash)"`
  3. `tests/node/runtime-versions.test.mjs:11`의 `baselineHash`를 2의 값으로 바꾼다. `historicalRuntimeHash`·`previousRuntimeHash`는 직전 갱신 커밋(`git show 3966f58d -- tests/node/runtime-versions.test.mjs`)의 관례를 따른다(P-J5).
  4. `node tests/node/fixtures/installed-layout.mjs --write`(설치 골든 갱신)
  5. `node scripts/update-manifest.mjs` 실행 뒤 `npm run check:manifest` → 통과
  6. `node --test tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout.test.mjs` → PASS
     - 골든 테스트 파일 이름이 다르면 `installed-layout-golden.json`을 읽는 테스트로 바꾼다.
- 설치본 `~/.claude/skills/arc`는 바꾸지 않는다(spec 2.2).

## 확인 결과 (spec 9절)
| ID | 결과 | 근거 | 처리 |
|---|---|---|---|
| O1 | **넘기지 않음** | `cooperative.mjs:83-88`은 lineage에 revision이 있을 때만 `observedDocuments`를 만든다. 그래서 revision이 없으면 `readCommitGit`이 `documents` 없이 불리고, `indexDocuments`·`committedDocuments`가 없다(`git-evidence.mjs:345`). | T1에서 `cooperative.mjs:83` 조건을 "lineage가 있으면 항상"으로 바꾼다. spec 5절 git-evidence 행의 주석대로이고 계약 의미는 같다. |
| O2 | **pin함** | `tests/node/fixtures/rule-pins.json` RP-1006(doc `verification`, :14583)이 `verification-common.md:141` 단락 전체를 pin한다("becomes final only after the recheck"를 포함). RP-343(:4803)은 `handoff-common.md:137` 마지막 문장을 pin한다. | T3에서 RP-1006 `text`를 새 문구로 갱신한다. RP-343 문장은 글자 그대로 유지한다. rule-pins.json은 "변경"으로 바뀐다(spec diff 필요). |
| O3 | **기존 의미대로 동작** | `documentLineage`(`assignment.mjs:33-34`)는 revision이 없으면 `copyPath:null`, `approvedHash=contentHash`를 준다. `git-evidence.mjs:378-382`는 `document.commit:file` 바이트를 approvedHash와 대조한 뒤 `progressRecordsOnly(original, staged)`를 retired 없이 부른다. 앞서 커밋된 다른 task의 진행 기록도 원본 대비 추가이므로 통과한다. | 변경 없음. T1 테스트로 고정한다. |
| O10 | 코드상 가능해 보임(검증 필요) | `verification.mjs:204`는 committed task의 task check를 막지 않는다. `:207`의 `c.changeFingerprint===evidence.changes.tasks[id]` 분기는 새 check로 채워진다. | T2 단계 T2-4에서 검증한다. 불가하면 멈추고 Orchestrator에 보고한다(사용자 결정 항목). |

## spec 개정 반영
- 아래 항목은 spec v0.2(Orchestrator 개정, 이 plan과 함께 승인)에 반영했다: 5절 `assignment.mjs`(P-J1), `cooperative.mjs` :83(O1), `rule-pins.json` RP-1006(O2), `runtime-versions.test.mjs`·`MANIFEST.sha256`, 등록 fixture 테스트, AC8 해석(Q1 기본안).

## Global Constraints
- 새 reason code·ruleId를 만들지 않는다. 등록 hold는 ruleIds `['cooperative.task-contract']`이고, 사유 문자열 1개만 추가한다. 정확한 문자열: `'Task paths must include every approved planning document: ' + missing.map(d=>d.gitPath).sort().join(', ')`
- acceptance hold 사유는 기존 문자열만 쓴다.
- 비교는 정규화된 절대 경로의 완전 일치다. `within`은 등록 포함 판정(상위 디렉터리 base 인정)에만 쓴다.
- 바꾸지 않는 것
  - task 계약 필드 집합(`verification.mjs:153`), state 형식, `cooperative-schema.mjs`, 런타임 라벨 `cooperative-9`, `bootstrap.mjs`
  - `transitionSnapshot`
  - `assignment.mjs:224`·`:234`, `target-preparation.mjs`, `evaluateRevisionImpact`
- 저장된 task는 다시 검사하지 않는다(J3).
- `shared/skill/runtime/*.mjs`는 생성 스크립트로만 갱신한다.
- 새 런타임 파일을 만들지 않는다. 만들면 `bootstrap.mjs:8-11` 목록이 바뀐다.
- task 검사에서는 전체 회귀를 돌리지 않는다.

## Review Focus
1. 상위 디렉터리 base(예: `/…/docs`)로 문서를 포함한 task: 등록은 allow여야 한다. fingerprint는 문서 행만 빠지고 같은 디렉터리의 다른 파일은 남아야 한다. (T1 `task snapshot excludes approved documents under a directory base`)
2. 승인 문서를 삭제하거나 비정규 파일로 stage한 경우(revision 없음): `'Staged approved documents must be regular files'`로 hold해야 한다. (T1 acceptance 루프)
3. 이제 문서 목록을 항상 넘기므로 `readCommitGit`이 실패할 수 있다(문서 commit 객체 없음, 해시 불일치). 이때 accept prepare는 throw하지 않고 hold해야 한다. (T1 `accept prepare holds when commit git evidence with documents fails`)
4. 공유 plan과 함께 다른 task의 코드가 stage되면 이전처럼 `'Index includes another task changes'`여야 한다. (T1, T2)
5. 여러 approval 기록에서 문서 경로가 다르면 `approvedDocumentPaths`는 합집합이어야 한다. 이전 approval의 문서도 다른 task 판정에서 빠진다. (T1 helper 테스트)

## 파일 및 계약 변경 표기
| 파일·계약 | 변경 | task |
|---|---|---|
| `lib/runtime/assignment.mjs` | 변경: `taskDocumentPaths`, `approvedDocumentPaths` export 추가(P-J1). 기존 함수는 변경 없음 | T1 |
| `lib/runtime/verification.mjs` | 변경: `record()` 등록 검증(:158 뒤), `readCooperativeChanges` :260·:262 제외 | T1 |
| `lib/runtime/acceptance.mjs` | 변경: `dirtyOtherTask`(:49), 문서 검사 블록(:61-75) | T1 |
| `lib/runtime/cooperative.mjs` | 변경: :83 조건(O1), :274 예외. :194-203은 변경 없음(같은 `readChanges` 결과를 씀) | T1 |
| `lib/runtime/git-evidence.mjs`, `target-preparation.mjs`, `evaluate.mjs`, `schema.mjs`, `cooperative-schema.mjs`, `bootstrap.mjs` | 변경 없음(spec 5절 이유) | – |
| `shared/skill/runtime/*.mjs` | 변경: 생성 | T1 |
| `tests/node/runtime-versions.test.mjs` | 변경: baselineHash | T1 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경: 생성(T1 런타임, T3 references) | T1, T3 |
| `MANIFEST.sha256` | 변경: 생성 | T1, T3 |
| `tests/node/runtime-verification.test.mjs` | 변경 | T1, T2 |
| `tests/node/runtime-acceptance.test.mjs` | 변경(추가만, 기존 테스트 유지) | T1 |
| `tests/node/runtime-cooperative.test.mjs` | 변경 | T1 |
| `tests/node/runtime-git.integration.test.mjs` | 변경: 기존 fixture 경로 적응(T1), 새 시나리오(T2) | T1, T2 |
| `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/runtime-cli.test.mjs`, `tests/node/runtime-target-preparation.test.mjs`, `tests/node/fixtures/cooperative-assignment.mjs` | 조건부 변경: 문서를 가진 approval 아래에서 문서 경로 없이 task를 등록하면 문서 경로를 추가한다(L1) | T1 |
| `shared/skill/references/handoff-common.md`, `verification-common.md` | 변경(spec 11절) | T3 |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md` | 변경(spec 11절) | T3 |
| `tests/node/fixtures/rule-pins.json` | 변경: RP-1006(O2) | T3 |
| `commit-common.md`, `planning-common.md`, `role-policy.json` | 변경 없음(spec 5절) | – |

---

### Task T1: 런타임 계약 — 등록 강제, 공유 문서 예외, progress-only 상시, 문서 제외 fingerprint

**목표:** spec 4.1–4.6과 O1. AC1, AC2, AC4, AC5·AC6·AC7의 단위 부분, AC8, AC11(T1 범위).
- 코드 변경과 기존 테스트 적응은 떼어 낼 수 없다. 등록 규칙이 바뀌면 기존 등록 fixture가 바로 hold되기 때문이다. 그래서 한 task로 묶는다.

**선행:** 없음(체인의 시작)

**Files:**
- Modify
  - `lib/runtime/assignment.mjs`: 파일 끝 근처에 export 추가
  - `lib/runtime/verification.mjs`: `record()` :158 뒤, `readCooperativeChanges` :260·:262
  - `lib/runtime/acceptance.mjs`: :6 import, :49, :61-75
  - `lib/runtime/cooperative.mjs`: :5 import, :83, :274
- Test
  - `tests/node/runtime-verification.test.mjs`
  - `tests/node/runtime-acceptance.test.mjs`
  - `tests/node/runtime-cooperative.test.mjs`
  - `tests/node/runtime-git.integration.test.mjs`(fixture 적응만)
  - 조건부(L1): `tests/node/runtime-workflow.integration.test.mjs`(등록 7곳), `tests/node/runtime-cli.test.mjs`(1), `tests/node/runtime-target-preparation.test.mjs`(2), `tests/node/fixtures/cooperative-assignment.mjs`(1)
- Generated: `shared/skill/runtime/{assignment,verification,acceptance,cooperative}.mjs`, `tests/node/runtime-versions.test.mjs`(baselineHash), `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Interfaces (Produces):**
- `taskDocumentPaths(state, taskId) -> string[]` (`assignment.mjs`)
  - 그 task의 최신 approval이 가진 `data.documents[].path`를 approval 순서 그대로 돌려준다.
  - approval이나 documents가 없으면 `[]`다.
  - approval 선택은 `verification.mjs:80`과 같은 식이다. 마지막 `kind==='approval'` 기록 가운데 `affectedTaskIds`가 없거나 taskId를 포함하는 것이다.
- `approvedDocumentPaths(state) -> string[]` (`assignment.mjs`)
  - 모든 `kind==='approval'` 기록의 `data.documents[].path` 합집합이다. 중복 없이 정렬해 돌려준다.
- 등록 hold 사유: Global Constraints의 문자열
- fingerprint 의미
  - `taskSnapshots[id].index/rows`에서 `taskDocumentPaths` 경로를 뺀다. `paths`는 `task.paths` 그대로다.
  - `final`은 `approvedDocumentPaths` 경로를 뺀 index/rows로 계산한다.

- [x] **Step 1: 실패하는 테스트 작성**
  - `runtime-verification.test.mjs`
    - `taskDocumentPaths and approvedDocumentPaths read approval documents`
      - approval 2개를 둔다. 하나는 documents `[/w/spec.md, /w/plan.md]`이고, 다른 하나는 `affectedTaskIds:['T9']`에 documents `[/w/plan2.md]`다.
      - `taskDocumentPaths(state,'T1')` deepEqual `['/w/spec.md','/w/plan.md']`
      - `approvedDocumentPaths(state)` deepEqual `['/w/plan.md','/w/plan2.md','/w/spec.md']`
      - approval이 없으면 `[]`
    - `task registration holds when task paths omit an approved planning document`
      - approval documents는 gitPath `plan.md`·`spec.md`다.
      - paths `[code, plan]` → `decision==='hold'`, `ruleIds` deepEqual `['cooperative.task-contract']`, `reason==='Task paths must include every approved planning document: spec.md'`
      - paths `[code]` → `reason==='Task paths must include every approved planning document: plan.md, spec.md'`
    - `task registration accepts all approved documents including directory bases`
      - paths `[code, plan, spec]` → allow
      - 문서가 `/workspace/docs/plan.md`·`/workspace/docs/spec.md`이고 paths가 `[code, '/workspace/docs']` → allow
    - `follow-up task registration enforces approved planning documents`
      - 파일의 기존 유효 follow-up fixture를 쓰고 문서 경로 하나를 뺀다 → 위와 같은 사유로 hold
    - `re-registration of an invalidated task enforces approved planning documents`
      - 같은 id를 갱신 approval로 다시 등록할 때 문서 경로가 빠지면 같은 사유로 hold
    - `task snapshot excludes approved documents and keeps paths`
      - `fixtures/temp-git-repo.mjs`로 실제 저장소를 만든다. 파일은 `code.mjs`, `plan.md`, `spec.md`이고, task paths는 `[code, plan, spec]`이다.
      - `taskSnapshots.T1.paths` deepEqual task.paths
      - `index`·`rows`에 plan·spec 경로가 없다.
      - plan.md 바이트를 바꾸고 stage해도 `tasks.T1`이 같다.
      - code.mjs를 바꾸면 달라진다.
    - `task snapshot excludes approved documents under a directory base`
      - 문서는 `docs/plan.md`, paths는 `[docs]`, `docs/note.md`를 추가한다.
      - rows에 note.md는 있고 plan.md는 없다.
    - `final fingerprint excludes every approved document`
      - plan.md를 바꿔도 `final`이 같다. 다른 추적 파일을 바꾸면 달라진다.
    - `tasks without approved document paths keep the previous fingerprint` (AC2)
      - 같은 저장소와 task(paths `[code]`)로 두 state를 만든다. 하나는 approval에 documents가 있고, 다른 하나는 documents 키가 없다.
      - `tasks.T1`과 `taskSnapshots.T1` 모두 deepEqual
  - `runtime-acceptance.test.mjs` (기존 테스트는 그대로 둔다)
    - 새 fixture `sharedPlanFixture()`
      - approval documents `[{kind:'plan',path:'/workspace/plan.md',gitPath:'plan.md',commit:oid('e'),contentHash:V1,approvalRef:'approved'}]`, revision 없음
      - T1 paths `['/workspace/code.mjs','/workspace/plan.md']`
      - T3 paths `['/workspace/code3.mjs','/workspace/plan.md']`, 둘은 서로 의존하지 않음. 둘 다 pending이고 T1은 assign intent가 있음.
      - T3를 accept하고, stagedPaths는 `['code3.mjs','plan.md']`
      - `indexDocuments` `[{gitPath:'plan.md',regular:true,stagedHash:V2P,headHash:V1,copyValid:true,progressOnly:true}]`
    - `shared approved document paths do not count as another task change` (AC3)
      - T3 accept allow
      - 이어서 commit prepare allow
    - `another task code path still holds with a shared plan`
      - stagedPaths에 `code.mjs`(T1)를 추가한다 → accept `'Index includes another task changes'`
    - `acceptance checks staged approved documents without revisions` (AC4)
      - `regular`·`copyValid`·`progressOnly` 각각을 false로 → 기존 사유 3개(:71-73 문자열) hold
      - 모두 true → allow이고, `documentEvidence` deepEqual `[{gitPath:'plan.md',stagedHash:V2P,approvedHash:V1,approvalRequestId:null}]`
    - `acceptance without staged documents records no document evidence`
      - plan을 stage하지 않으면 `Object.hasOwn(acceptance,'documentEvidence')===false`
    - `reconcile compares committed documents without revisions`
      - `committedDocuments` 해시가 다르면 → `'Committed approved documents differ from the accepted content'`
  - `runtime-cooperative.test.mjs`
    - `accept and commit prepare pass approved documents to commit git evidence without revisions` (O1)
      - `readCommitGit` stub이 인자를 캡처한다.
      - revision 없는 approval(documents 2개)의 task를 accept prepare하면 `args.documents.length===2`이고 모든 항목이 `copyPath===null`, `retiredCopies` deepEqual `[]`
    - `accept prepare holds when commit git evidence with documents fails`
      - stub이 throw하면 → 결과 `decision==='hold'`(프로세스 예외 없음)
    - `scope-changed marker resolves when only approved document paths fall outside scope` (AC7)
      - 파일의 기존 scope marker 해소 fixture를 쓴다. scope paths는 `[code]`, task paths는 `[code, plan, spec]` → `marker.resolvedBy` 설정
    - `scope-changed marker stays unresolved when a non-document path falls outside scope`
      - task paths에 `other.mjs`를 추가한다 → `resolvedBy` 없음
    - `stored task without document paths loads and progresses` (AC2)
      - 문서 경로가 없는 task가 든 저장 state를 로드한다. `status`가 성공하고, 그 task의 accept prepare가 allow다(등록 재검사 없음).
- [x] **Step 2: 실패 확인**
  - Run: `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs`
  - Expected: 새 테스트가 FAIL한다. helper 미정의, 등록 allow, documentEvidence 없음, documents 미전달 등 때문이다. 기존 테스트는 PASS다.
- [x] **Step 3: `assignment.mjs`에 helper 두 개 구현** (Interfaces 정의대로)
- [x] **Step 4: `verification.mjs` 수정**
  - :10 import에 helper 두 개를 추가한다.
  - `record()`: :158 블록 바로 뒤, followUp 검사 앞에 4.2를 넣는다.
    - `missing=(approval(state,t.id)?.data.documents??[]).filter(d=>!t.paths.some(base=>within(base,d.path)))`
    - 비어 있지 않으면 Global Constraints 사유로 `hold(state,'task-contract',…)`
  - :260: `exclude=new Set(taskDocumentPaths(state,task.id))`를 만들고, `index`·`rows` 필터에 `!exclude.has(row.path)`를 더한다.
  - :262: final의 `index`·`rows`에서 `approvedDocumentPaths(state)`를 뺀다. `transitionSnapshot`은 그대로다.
- [x] **Step 5: `acceptance.mjs` 수정**
  - :6 import에 `approvedDocumentPaths`를 추가한다.
  - :49: staged 이름의 절대 경로가 `approvedDocumentPaths(state)` Set에 있으면 다른 task 판정에서 뺀다. `waitingFor`·`completed`는 그대로다.
  - :61-75를 다음처럼 바꾼다.
    - `if(lineage){ index·headHashes 계산; if(revision 있음){ :65-69 그대로 }; staged=lineage.documents.filter(staged); :71-74 그대로 }`
    - `g.indexDocuments`가 없으면 `index.get`이 undefined가 되어 regular hold로 떨어진다(fail-closed).
- [x] **Step 6: `cooperative.mjs` 수정**
  - :83 `lineage?.documents.some(d=>d.revisions.length)?…:null` → `lineage?…:null`(매핑 식은 그대로)
  - :274: `taskDocumentPaths(state,id)`와 정확히 같은 `task.paths` 항목은 scope 포함 검사에서 뺀다.
  - `taskDocumentPaths`는 :5 import에 추가한다.
- [x] **Step 7: 단위 테스트 통과 확인**
  - Run: Step 2와 같은 명령, 그리고 `node --test tests/node/runtime-assignment.test.mjs`
  - Expected: PASS(기존 acceptance :44-120, assignment :407 포함)
- [x] **Step 8: 기존 등록 fixture 적응**
  - `runtime-git.integration.test.mjs`
    - :265 `recordTask` 기본값을 `paths=[file,planPath,specPath]`로 바꾼다.
    - :116 task paths에 `path.join(root,'plan.md'),path.join(root,'spec.md')`를 추가한다. :159 T1·T2도 같다. approval이 documents를 가지는 경우에만 추가한다.
    - :581(`paths:[otherPath,specPath]`)은 Q1 결정에 따른다. 기본안: 등록이 `'Task paths must include every approved planning document: plan.md'`로 hold됨을 단정하도록 바꾼다. 부분 포함 acceptance hold는 단위 테스트 :56-63이 계속 덮는다.
  - L1 대상 파일: 문서를 가진 approval 아래에서 문서 경로 없이 task를 등록하는 곳에만 문서 경로를 추가한다. 단정 의미는 바꾸지 않는다.
- [x] **Step 9: 통합 확인**
  - Run: `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs tests/node/runtime-workflow.integration.test.mjs`, 그리고 `node --test tests/node/runtime-cli.test.mjs`
  - Expected: PASS. 기존 pending revision·R-8·S-unaffected 시나리오도 PASS다.
- [x] **Step 10: 공통 마무리 "사본·pin·골든 갱신" 1–6**
- [x] **Step 11: (Orchestrator) 진행 기록 stage → Tester → 수용 → 커밋**
  - Tester 전에 이 task의 체크박스와 "구현 완료" 기록을 stage한다(변경 전 런타임 제약).
  - 커밋: `feat(cooperative): 승인 문서 경로 등록 강제와 문서 제외 fingerprint`

**수용 기준:** AC1, AC2, AC4, AC7, AC8, AC11(T1 범위). AC3·AC5·AC6의 단위 근거. Step 7·9·10의 명령이 모두 PASS.

**pin 소비자(조회 근거):**
- `runtime-versions.test.mjs:11` baselineHash
- `installed-layout-golden.json`(런타임 파일 해시)
- `shared/skill/runtime` 사본(`runtime-assets.test.mjs`)
- `MANIFEST.sha256`
- `acceptance-evidence` 등록 위치: integration 3, workflow integration 7, verification 4, cli 1, cooperative-assignment fixture 1(Grep count)
- `runtime-git.integration.test.mjs:265`·`:581`

**Tester(task 모드):** 필요하다. 계약 gate와 fingerprint 의미가 바뀌는 high-risk 변경이다.
- 관련 테스트와 이유
  - `runtime-verification`·`runtime-acceptance`·`runtime-cooperative`·`runtime-assignment`: 변경 모듈과 helper
  - `runtime-git.integration`·`runtime-workflow.integration`(`ARC_RUN_GIT_INTEGRATION=1`): 등록 fixture 적응과 실제 git evidence(O1·O3)
  - `runtime-cli`: CLI 경유 등록
  - `runtime-target-preparation*`: `readCooperativeChanges` 소비자. transitionSnapshot이 불변인지 확인한다.
  - `runtime-assets`·`runtime-versions`·`manifest`·설치 골든 테스트: 생성물
- 증거: 명령 출력, `update-runtime-assets.mjs --check` 차이 없음, `check:manifest` 통과
- hold: O1 경로에서 기존 통합 시나리오가 새로 실패하면 Implementer → Tester로 재검사한다.

---

### Task T2: 통합 시나리오와 O10 검증

**목표:** spec 8절 통합. AC3, AC5, AC6, AC9, AC10을 실제 CLI·git으로 고정하고 O10을 확정한다.

**선행:** T1(수용·커밋)

**Files:**
- Test: `tests/node/runtime-git.integration.test.mjs`, `tests/node/runtime-verification.test.mjs`(O10 단위)

**Interfaces (Consumes):** T1의 등록 사유 문자열, fingerprint 의미, `taskDocumentPaths`·`approvedDocumentPaths`

- [x] **Step T2-1: 실패 또는 미존재 테스트 작성** (`runtime-git.integration.test.mjs`. 기존 `createFixture`·`recordTask`·`assign`·`mutate`를 쓴다)
  - `independent tasks sharing approved documents commit separately` (AC3, AC6)
    - T1·T3는 의존이 없고 기본 paths다. T3 코드를 고치고 Tester check를 통과시킨다.
    - T1 코드와 plan 진행 기록을 커밋한다.
    - 이어서 T3 코드와 T3 plan 진행 기록을 stage한다. T3 accept prepare `decision==='allow'`, commit prepare allow, reconcile allow다(T3의 이전 check가 stale되지 않음).
    - 변형: T3 stage에 T1 미커밋 코드가 섞이면 → `'Index includes another task changes'`
  - `progress records staged after Tester ride the task commit` (AC5)
    - check 통과 뒤 plan에 체크박스와 결과 줄을 추가하고 stage한다 → accept allow
    - 커밋 tree의 plan.md 해시가 `commit.documents[0].contentHash`와 같다.
  - `progress-only violation without revisions holds acceptance`
    - 승인 줄을 수정해 stage한다 → `'Staged approved documents differ from the approved content beyond progress records'`
  - `follow-up acceptance allows plan-level records staged after the recheck` (AC9)
    - 모든 task를 커밋한다. final review에서 finding을 열고 follow-up task를 등록한다(paths에 plan·spec 포함).
    - Implementer가 resolution하고 Reviewer recheck를 통과시킨다.
    - 그 뒤 plan에 회차 판정 줄을 추가하고 stage한다 → follow-up accept allow, commit allow
- [x] **Step T2-2: 실행**
  - Run: `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs`
  - Expected: T1 코드 위에서 PASS
  - 하나라도 FAIL이면 런타임 결함이다. T2에서 런타임을 고치지 않는다. 멈추고 Orchestrator에 보고한다(T1 follow-up 판단).
- [x] **Step T2-3: O10 단위 테스트** (`runtime-verification.test.mjs`)
  - 이름: `committed task regains final review after version transition with a current Tester check`
  - 준비: committed task T1. commit은 `fingerprint=F1`, `postCommitFingerprint=F1`. passed check도 `changeFingerprint=F1`이다. `applyVersionTransition`을 적용한 state이고 `evidence.changes.tasks.T1=F2`다.
  - final review prepare → `decision==='hold'`, `ruleIds` deepEqual `['cooperative.verification-final-checks']`
  - 새 Tester(새 id)로 task check prepare(F2) → allow. outcome passed 기록 → allow
  - 다시 final review prepare → allow
  - 기존 version-transition 통합 하네스가 `runtime-workflow.integration.test.mjs`에 있으면 같은 흐름을 그 파일에 추가한다. 없으면 단위 테스트로 충분하다(P-J6).
- [x] **Step T2-4: O10 판정**
  - Run: `node --test tests/node/runtime-verification.test.mjs`
  - Expected: PASS → O10 "가능"을 기록한다(문서 안내만).
  - task check prepare가 hold되면 멈추고 Orchestrator에 보고한다(사용자 결정 필요. spec 9절).
- [x] **Step T2-5: (Orchestrator) 진행 기록 stage → Tester → 수용 → 커밋**
  - T1의 Tester 뒤 기록(Tester 결과, 수용, 커밋 SHA)과 이 task의 Tester 전 기록을 Tester 전에 stage한다.
  - 커밋: `test(cooperative): 공유 문서 경로와 Tester 뒤 진행 기록 통합 검증`

**수용 기준:** AC3, AC5, AC6, AC9, AC10. Step T2-2·T2-4 PASS.

**pin 소비자:** 없음(테스트만 추가. 생성물 영향 없음)

**Tester(task 모드):** 필요하다. high-risk 계약의 통합 증거다.
- 관련 테스트와 이유
  - `runtime-git.integration`(`ARC_RUN_GIT_INTEGRATION=1`): 새 시나리오
  - `runtime-verification`: O10
  - `runtime-workflow.integration`: 하네스를 썼을 때
- 증거: 명령 출력, O10 판정

---

### Task T3: 문서와 pin 반영

**목표:** spec 11절, O2, 4.10(v0.3: 지침 명시와 `outsideReason` 문구), 4.8 D-U6(v0.4: status 완료 판정). AC10(status 부분), AC14, AC15. AC12, AC11(references 골든).

**선행:** T2(수용·커밋. O10 결과에 따라 :146·harness 문구가 정해진다)

**Files:**
- Modify (v0.4): `lib/runtime/evaluate.mjs` :155, `tests/node/runtime-workflow.integration.test.mjs`, `tests/node/runtime-verification.test.mjs`(status 단위), Generated `shared/skill/runtime/evaluate.mjs`
- Modify (v0.3): `lib/runtime/assignment.mjs` :13 `outsideReason`(spec 4.10 문구 그대로), `tests/node/runtime-assignment.test.mjs`·`tests/node/runtime-git.integration.test.mjs`의 기존 문구 단정
- Generated (v0.3): `shared/skill/runtime/assignment.mjs`, `tests/node/runtime-versions.test.mjs`(baselineHash)
- Modify
  - `shared/skill/references/handoff-common.md` :137, :139, :146
  - `shared/skill/references/verification-common.md` :141, :150
  - `docs/harness-operation.md`, `docs/harness-operation-ko.md`: :90 단락, cooperative task 등록 설명
  - `tests/node/fixtures/rule-pins.json`: RP-1006 `text`
- Generated: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

- [x] **Step 1: 문구 반영** (영어 references. 아래가 기준 문구이고, 의미를 바꾸지 않는 다듬기는 허용한다)
  - handoff :137 전체를 다음으로 바꾼다. 마지막 문장은 RP-343이므로 글자 그대로다.
    > Include every approved spec/plan path in each cooperative `task.paths`; registration holds a task contract that omits any approved planning document of its current approval (directory bases count). Several tasks may share the same approved document paths; staged approved documents never count as another task's changes, and Orchestrator reads the diff so that only this task's progress records and eligible plan-level records ride its commit. Stage implementation paths before Tester and stage this task's progress records after Tester passes and before acceptance; approved document bytes are outside the change fingerprint, so the check stays current. Acceptance compares staged approved documents with the approved copy or original document and allows only progress records, whether or not a revision exists. The cooperative CLI does not support the standalone `docs(plan)` closing commit, so include pending revisions in task or follow-up commits. When `task.paths` includes the plan path, the cooperative CLI holds R-8 separation commits (staging progress records without revision hunks) at both preflight and result verification; while revisions are pending, the first task accepted against the current approved documents whose `task.paths` include every revised document carries them all, even when `affectedTaskIds` does not list it. An affected task without those paths or a task with only some of them holds. Plan-level progress records follow the same `task.paths` rule; when no task or follow-up commit follows, they stay only in the canonical record, and the cooperative CLI adds no support for them.
  - handoff :139 끝에 추가
    > Because every task owns the approved documents, an accepted but uncommitted task outside `affectedTaskIds` holds a document revision record; commit it first or list it in `affectedTaskIds`.
  - handoff :146 끝에 추가
    > After a runtime update that excludes approved documents from change fingerprints, re-run the Tester check at the current fingerprint for every task whose `task.paths` include approved documents, committed tasks included, before the final review; prefer updating when no workflow is in progress.
  - verification :141: "A record that becomes final only after the recheck, such as that round's verdict, stays in the canonical handoff record until a later commit carries it."를 다음으로 바꾼다.
    > A record that becomes final only after the recheck, such as that round's verdict, rides the follow-up commit when staged after the recheck and before acceptance; approved document bytes are outside the final fingerprint, so the recheck stays current.
  - verification :150
    - "Stage approved paths beforehand and confirm Tester for that index."를 다음으로 바꾼다.
      > Stage approved paths other than approved documents before Tester, and stage this task's progress records after Tester passes and before acceptance.
    - 마지막 문장 "Once the workflow has a document revision, acceptance also compares …"를 다음으로 바꾼다(P-J4).
      > Acceptance also compares staged approved documents with the approved copy or original document and allows only progress records, whether or not a revision exists, and requires all pending revisions together.
  - harness 두 파일
    - :90 단락에 덧붙인다: 이 런타임 변경이 승인 문서를 포함한 task의 fingerprint를 바꾼다. 그래서 그런 task는 커밋된 것도 version-transition 뒤 Tester를 다시 검사한다. 진행 중 workflow가 없을 때 설치를 갱신하는 것을 권장한다.
    - cooperative task 등록 설명에 승인 문서 경로 필수를 적는다.
    - ko는 한국어, en은 영어로 같은 의미를 쓴다.
  - `rule-pins.json` RP-1006 `text`: 새 :141 단락을 공백 정규화 기준으로 일치하게 갱신한다. 다른 필드는 그대로다.
- [x] **Step 1b (v0.3): 4.10 반영**
  - `handoff-common.md` "Initial Implementer assignment through the cooperative CLI" 절에 spec 4.10 지침을 영어 규칙 문장으로 추가한다(workflow 하나·init 1회·의존 순서 등록, CLI 커밋 순서, 세 가지 금지, planning 커밋은 문서 쌍 하나).
  - RED: `runtime-assignment.test.mjs`의 기존 `outsideReason` 단정을 spec 4.10 문구로 바꾸고 실패를 확인한다. `runtime-git.integration.test.mjs`의 같은 단정도 바꾼다.
  - GREEN: `assignment.mjs:13` 문자열만 바꾼다. 판정 조건·ruleId는 그대로다.
  - Run: `node --test tests/node/runtime-assignment.test.mjs` 그리고 `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-git.integration.test.mjs` → PASS
- [x] **Step 1c (v0.4): status 완료 판정 (spec 4.8 D-U6)**
  - RED: `runtime-workflow.integration.test.mjs`의 O10 시나리오(`version transition keeps a committed task …`) 끝에서 T2가 단정한 `status` hold를 `allow`로 바꾸고, 재검사 없는 경우 `status` hold 단정을 추가한다. 단위 테스트(`runtime-verification.test.mjs` 또는 status를 다루는 기존 테스트 파일)에 같은 두 경우를 추가한다.
  - GREEN: `evaluate.mjs:155`의 committed task 조건에 4.8 대안(모든 requiredChecks descriptor에 현재 fingerprint의 passed·proven·non-stale task check)을 더한다. ruleId·reason은 그대로다.
  - Run: `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/runtime-workflow.integration.test.mjs`, `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs` → PASS
- [x] **Step 2: 확인**
  - Run: `node --test tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/plan-level-records-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/composite-instructions.test.mjs`
  - Expected: PASS
- [x] **Step 3: 공통 마무리 1–6** (v0.3: `assignment.mjs`가 바뀌므로 런타임 해시 pin 2·3도 수행)
- [ ] **Step 4: (Orchestrator) 진행 기록 stage → Tester → 수용 → 커밋**
  - T2의 Tester 뒤 기록과 이 task의 Tester 전 기록을 stage한다.
  - 커밋: `docs: cooperative 승인 문서 경로 규칙과 런타임 갱신 안내`

**수용 기준:** AC12, AC11(골든). Step 2·3 PASS. RP-343 문장이 그대로 남아 있다. "an unaffected task with none of them" 문장이 없다.

**pin 소비자:**
- RP-1006(`rule-pins.json:14583`), RP-343(:4803, `plan-level-records-contract.test.mjs:32`)
- `instruction-language.test.mjs:16,20`
- `installed-layout-golden.json`(references 해시, 여러 행)
- `MANIFEST.sha256`

**Tester(task 모드):** 필요하다. 테스트가 데이터로 읽는 references와 pin이 바뀐다.
- 관련 테스트: Step 2 목록, 골든·manifest 테스트
- 이유: pin·언어·계약 문구·설치 레이아웃

---

### Task F1: 최종 리뷰 follow-up (FR1, FR2; spec v0.5 D-U7)

final Reviewer follow-up task다(`followUp: {findingIds: [FR1, FR2]}`, `requiredChecks: []`). 모든 plan task(T1–T4)가 커밋된 뒤 등록한다. 수용 조건은 같은 fingerprint의 final Reviewer 재검사로 두 finding이 닫히는 것이다.

**Files:**
- Modify: `lib/runtime/acceptance.mjs`(`dirtyOtherTask` 예외를 `taskDocumentPaths(state, taskId)`로), Generated `shared/skill/runtime/acceptance.mjs`
- Modify: `tests/node/runtime-acceptance.test.mjs`(AC16 단위), 필요하면 `tests/node/runtime-git.integration.test.mjs`(AC16 통합)
- Modify: `shared/skill/references/verification-common.md` :141 follow-up 경로 문장(AC17), `tests/node/fixtures/rule-pins.json` RP-1006
- Modify (pin): `tests/node/runtime-versions.test.mjs` baselineHash, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`, `tests/node/fixtures/instruction-contracts.json`(protected에 해당 파일이 있으면)

- [x] **Step F1-1: RED** AC16 두 경우 테스트를 쓰고, 현재 코드에서 hold 기대 경우가 실패함을 확인한다.
- [x] **Step F1-2: GREEN** `dirtyOtherTask` 예외를 좁힌다. 공유 문서 경로 테스트(T2의 `independent tasks sharing approved documents commit separately` 등)가 계속 통과하는지 확인한다.
- [x] **Step F1-3: 문서** verification-common :141 문장을 4.2와 맞추고 RP-1006을 갱신한다.
- [x] **Step F1-4: 공통 마무리** assets 재생성, 고정값 전체 재생성(`instruction-contracts.json` protected 포함), `node --test` 관련 파일, `ARC_RUN_GIT_INTEGRATION=1` 통합, `npm test` host 실행.
- [ ] **Step F1-5: (Orchestrator)** resolution 기록 → final Reviewer 재검사 → 수용 → follow-up 커밋.

## 최종 검증 (모든 task 수용·커밋 뒤)

**1. final-mode Tester (새로 배정 1회, 고정 HEAD)**
- 합친 관련 테스트(출처 task)
  - `runtime-verification`(T1, T2)
  - `runtime-acceptance`·`runtime-cooperative`·`runtime-assignment`·`runtime-cli`(T1)
  - `runtime-git.integration`(T1, T2)
  - `runtime-workflow.integration`(T1, T2 조건부)
  - `runtime-target-preparation*`(T1 소비자)
  - `runtime-assets`·`runtime-versions`·`manifest`·설치 골든(T1, T3)
  - `rule-pins`·`instruction-language`·`plan-level-records-contract`·`test-scope-contract`·`composite-instructions`(T3)
- 계약 테스트·검사 스크립트
  - `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`
  - 위 계약 테스트들. 저장소 전체 contract test 목록은 Orchestrator가 brief에서 확정한다.
- 다시 바뀐 파일(재확인): `runtime-verification.test.mjs`(T1·T2), `runtime-git.integration.test.mjs`(T1·T2), `installed-layout-golden.json`·`MANIFEST.sha256`(T1·T3)
- trigger 잠정 판단과 대체 검사
  - (1) 공유 모듈: 해당한다. `assignment`·`verification`·`acceptance`·`cooperative`는 `evaluate`·`cli`·`store`·`target-preparation`이 import하고 사본으로 배포된다. 대체 검사: 정적 import를 역으로 추적해 닿는 테스트를 실행한다.
  - (2) 통합 변경: 해당하지 않는다(base `84ce7ddf` 위 순차 커밋).
  - (3) 의존성·빌드 설정: 해당하지 않는다.
  - (4) 공개 인터페이스: 해당한다. 새 export 2개가 생기고, CLI 등록 동작과 hold 사유가 추가된다. 대체 검사: helper 호출자를 검색하고 `runtime-cli` 테스트를 실행한다. 저장소 밖 소비자는 검증하지 않음을 보고한다.
- 전체 회귀: spec AC13(사용자 승인 spec의 수용 기준)이 명시적으로 요구한다. 그래서 다음을 실행한다.
  - `npm test`
  - `ARC_RUN_GIT_INTEGRATION=1 node --test tests/node/*.integration.test.mjs`
  - AC13이 명시적 요청에 해당하는지 Orchestrator가 확인한다. 해당하지 않는다고 보면 final-mode Tester 배정 전에 사용자에게 묻는다.
- 최종 동작 검사: 없음. 이유
  - CLI 동작은 통합 테스트가 `runCli`로 실제 git에서 실행한다.
  - 설치본은 갱신하지 않으므로 live 검사 대상이 없다(spec 2.2).
- 새 실패는 Implementer → final-mode Tester 재검사로 처리한다.

**2. 최종 Reviewer (1회)**
- final-mode Tester 작업이 끝난 뒤 `84ce7ddf..HEAD` 전체를 검토한다. 끝났다는 것은 보고 전달, 새 실패 해결, 후보 처리, 승인된 전체 회귀 완료를 뜻한다.
- 중점
  - Review Focus 5개
  - spec 2.3 금지: 새 ruleId·reason code 없음, 비진행 변경 통과 없음, 코드 경로 보호 유지
  - 문서와 코드의 일치(사유 문자열, 순서 4.7)
  - P-J1 위치
- 지적은 Implementer → Reviewer 재검사로 처리하고, 커밋하지 않은 채 반복한다. 해소 뒤 follow-up task 집중 커밋 1개로 만든다. follow-up task paths에 spec·plan을 포함한다.

## spec ↔ plan 추적
| spec | plan |
|---|---|
| 4.1 | T1 Step 3, P-J1 |
| 4.2 / AC1 | T1 Step 1·4 |
| 4.3 / AC3 | T1 Step 5, T2 |
| 4.4 / AC7 | T1 Step 6 |
| 4.5 / AC4 / O1 / O3 | T1 Step 5·6, T2 |
| 4.6 / AC2·5·6 | T1 Step 4, T2 |
| 4.7 / AC9 | T2, T3 |
| 4.8 / AC10 / O10 | T2 Step T2-3·T2-4, T3 |
| 4.9 / AC8 | T1 Step 7·9, Q1 |
| 11 / AC12 / O2 | T3 |
| AC11 | T1·T3 공통 마무리 |
| AC13 | 최종 검증 |

## 작성자 판단
| ID | 판단 | 이유 |
|---|---|---|
| P-J1 | helper를 `assignment.mjs`에 둔다 | `acceptance.mjs`가 `verification.mjs`를 import하면 새 순환이 생긴다(acceptance→verification→store→acceptance). `assignment.mjs`는 acceptance·verification·cooperative가 이미 import하므로 새 의존 간선이 없다. 새 파일은 `bootstrap.mjs` 목록 변경이 필요하다(J6가 위임). |
| P-J2 | task를 3개로 줄인다(spec 10절의 5개에서 병합) | 사용자가 속도를 원한다. T1: 코드와 기존 테스트 적응은 떼어 낼 수 없다. T2: 통합 증거·O10은 독립적으로 거절할 수 있다. T3: 문서·pin. |
| P-J3 | 의존 체인 T1→T2→T3 | 변경 전 런타임의 공유 문서 hold를 피한다. |
| P-J4 | verification :150 마지막 문장도 고친다 | 4.5와 handoff :137 문구가 서로 일치해야 한다. 11절 handoff 항목과 같은 의미다. |
| P-J5 | historical·previous 해시는 3966f58d 관례를 따른다 | 테스트 의미는 같고, 기존 관례가 있다. |
| P-J6 | O10은 단위 테스트를 필수로 하고, 통합은 하네스가 있을 때만 추가한다 | 런타임 해시 변경을 통합으로 재현하기 어렵다. 판정 근거(:207)는 단위 테스트로 직접 확인된다. |

## 해소된 확인 항목
- Q1 (AC8 해석): 기본안 채택(Orchestrator, spec v0.2 AC8). `runtime-git.integration.test.mjs:581` 부분 포함 등록 시나리오는 4.2 등록 hold를 단정하도록 바꾼다. acceptance 단계 부분 포함 hold는 단위 테스트가 계속 덮는다.
- L1 (조회): Orchestrator가 `acceptance-evidence` 등록 위치를 grep으로 확인했다(workflow integration 7, verification 4, target-preparation 2, cli 1, cooperative 1, cooperative-assignment fixture 1, target-preparation integration 0). T1 조건부 Files에 반영했다. fingerprint 하드코딩 여부는 T1 Step 9 실패로 드러나며, 위 파일 범위 안에서 Implementer가 고친다.
- 전체 회귀: spec AC13(사용자 승인)이 요구하므로 최종 검증에서 실행한다.

## 진행 기록
| task | 상태 | Implementer | Tester | 커밋 | 비고 |
|---|---|---|---|---|---|
| T1 | 구현 완료, Tester 대기 | codex bridge dispatch 7e6ad4a4 (workflow coop-doc-paths-t1d): unit 255/255, assignment 71, integration 52/52, cli 12, target-preparation 59, assets·versions·manifest·golden 104 통과 | | | O1 상시 전달, O3 확인 |
| T1 | 커밋 | codex bridge dispatch 7e6ad4a4 (workflow coop-doc-paths-t1d): unit 255/255, assignment 71, integration 52/52, cli 12, target-preparation 59, assets·versions·manifest·golden 104 통과 | dispatch 37cce9c4: unit 497/501(실패 4건은 sandbox 전용 UNDICI-EHPA stderr, host 재실행 runtime-cli 12/12), integration 52/52, assets --check·manifest 통과, Review Focus 1–5 확인 | a5a0c6ea (CLI accept→commit→reconcile) | O1 상시 전달, O3 확인 |
| T2 | 구현 완료, Tester 대기 | codex bridge dispatch 5e603a65: verification 91/91, O10 시나리오 통과. host: runtime-git.integration 27/27, runtime-workflow.integration 30/30 | | | O10 가능(최종 리뷰 재개). status 완료 판정은 v0.4 D-U6로 T3에서 수정 |
| T2 | 커밋 | (위 행) | dispatch cbb22267: verification 91/91, integration 57/57 | b695be7e (CLI) | 개정 v0.3·v0.4 함께 커밋 |
| T3 | 구현 완료, Tester 대기 | codex bridge dispatch 848fcc11: assignment·cooperative 179, verification 91, workflow integration 30, 문서 211/212(실패 1건 sandbox 전용, host 통과), 생성물 104 통과. host: runtime-git.integration 27/27 | | | 4.10 지침·보류 문구, D-U6 status 판정 |
| T3 | 커밋 | (위 행) | dispatch d6881865: 관련 586/586, integration 57/57, assets·manifest·role-policy 통과 | b0742487 (CLI) | |
| T4 | 구현 완료, Tester 대기 | 최종 검증(host npm test)에서 T3 누락 발견: instruction-contracts.json protected의 evaluate.mjs 해시 미갱신. codex bridge dispatch 5029aeed: 관련 124/124, check:manifest 통과 | | | T3 Step 1b 고정값 재생성 보완. 승인 v1 아래 등록(v3 affectedTaskIds=T3) |
| T4 | 커밋 | (위 행) | dispatch d127e8d0: 124/124, protected 28 일치, manifest 통과 | c1a43589 (CLI) | |
| 최종 검증 1회 | 완료 | host npm test 4518 중 실패 3(PTY, base에도 실패), integration 60/60. final Tester(dispatch 60e26db5, sandbox): 실패 15건 모두 UNDICI-EHPA stderr로 host 통과, 환경 한계로 분류 | | | 첫 final Tester(436dcfaa)는 T4 결함 발견 뒤 취소 |
| 최종 리뷰 1회 | findings | arc-routing-reviewer: blocking 없음, FR1(important), FR2(nit) | | | D-U7로 F1 follow-up |
| F1 | 구현 완료, 재검사 대기 | codex bridge dispatch 6fd332bb: AC16 RED→GREEN, 관련 391, git integration 27, assets·layout·manifest·protected 통과 | | | |

## 개정 이력
| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| spec v0.5 / plan r4 | 2026-12-08 15:12 KST (사용자) | 최종 리뷰 수정(사용자 결정 D-U7) | F1 | FR1: dirtyOtherTask 예외를 task 자신의 승인 문서로 좁힘. FR2: follow-up 경로 지침 문구. T4(instruction-contracts 해시 보완)는 승인 v1 아래 등록 |
| spec v0.4 / plan r3 | 2026-12-08 14:02 KST (사용자) | 실행 중 범위 추가(사용자 결정 D-U6) | T3 | 버전 전환 뒤 재검사로 status 완료 판정 통과(T2에서 발견). T2의 O10 통합 테스트는 현재 런타임대로 status hold를 단정하고 T3가 allow로 바꾼다 |
| spec v0.3 / plan r2 | 2026-12-08 13:54 KST (사용자) | 실행 중 범위 추가(사용자 결정 D-U5) | T3 | 근본 원인 수정: CLI 커밋 경로 지침 명시와 보류 안내 문구 |
