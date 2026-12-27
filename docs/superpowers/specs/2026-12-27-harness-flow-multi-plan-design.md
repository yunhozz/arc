# 작업 흐름 정리와 여러 계획 지원 설계

- 상태: v1 사용자 승인(2026-12-27, SHA-256 `5254ccaf39df2cdfb4c0dee627e06413b17b1bb74c90e74b64b4947782f0626f`). 이후 변경은 12절 O-4부터 O-7에 있고 계획 승인 때 함께 승인받는다
- 기준: `master`, HEAD `250dc6eed9d4b5b129638b6b5076e6323d9f081e`
- 작업 위치: 현재 checkout의 새 branch `feat/harness-flow-multi-plan`
- 수준: Architectural(A2, 실행 중 검사되는 기록 규칙 변경), 위험도 significant
- 계획 문서: `docs/superpowers/plans/2026-12-27-harness-flow-multi-plan.md` 하나

이 문서에서 `R/`은 `shared/skill/references/`, `P/`는 `claude`, `codex`, `gemini`, `grok` 각각의 `skill/references/`를 뜻한다. 줄 번호는 기준 HEAD의 번호다.

## 1. 목표와 범위

### 목표

- G1. 한 설계 문서에 계획(plan)이 여러 개인 작업을 한 workflow와 한 문서 커밋으로 처리한다.
- G2. 전체 회귀나 최종 테스트에서 나온 기존 실패를 최종 Reviewer 전에 사용자가 정하고, 고치기로 한 것은 그 전에 커밋한다.
- G3. 흐름 조사에서 나온 34개 항목을 모두 결론짓고 반영한다.
- G4. 뜻과 적용 범위가 완전히 같은 문장만 공통 파일로 모은다. 뜻이 바뀌는 곳은 이 문서에 바뀐 뒤의 문장을 적는다.
- G5. `superpowers`에서 가져온 파일을 다른 외부 스킬처럼 폴더 하나로 관리한다.

### 범위 밖

- 게임 등 비화면 분야 안내서: 다음 단계에서 설계와 승인을 따로 받는다.
- 버전 올리기, push, 배포, 사용자 PC 재설치, 과거 spec과 plan 수정.
- 저장 필드 추가, `schemaVersion` 변경, 기록 변환.
- 실행 시작 뒤 새 plan 문서 추가, 여러 plan 기록을 이전 버전 ARC로 이어 가기.

## 2. 완료 기준

| ID | 기준 | 확인 방법 |
|---|---|---|
| AC-1 | spec 하나와 plan 둘, design 하나와 plan 둘이 각각 승인, 배정, 수락, 커밋까지 통과한다 | 8절 T-1, T-3, T-4, T-6 |
| AC-2 | 3.2절의 거부 사례가 모두 `hold` 또는 `deny`가 된다 | T-1, T-2, T-3, T-4, T-5 |
| AC-3 | plan 하나만 바뀌면 다른 plan의 수락과 커밋이 유지된다 | T-6 |
| AC-4 | 문서가 두 개인 기존 기록을 변환 없이 읽고 같은 판정을 낸다 | T-7과, 기대값을 바꾸지 않은 기존 2문서 테스트 |
| AC-5 | 기존 실패 처리 순서(4.2절)가 runtime 변경 없이 통과한다 | T-8 |
| AC-6 | 34개 항목이 7절의 결론대로 반영된다 | 7절 표와 diff 대조 |
| AC-7 | 5절의 영어 문안이 네 플랫폼의 적용 본문에 있다 | `node tests/node/fixtures/rule-pins.mjs check`, diff 대조 |
| AC-8 | 공통화에서 빠지거나 뜻이 바뀐 문장이 없다 | 6.4절 대조표와 네 가지 확인 |
| AC-9 | 플랫폼별 설치 참조 합계가 변경 전 이하다. claude 451,438 / codex 446,774 / gemini 448,445 / grok 449,871바이트 | 플랫폼마다 `cat <platform>/skill/references/*.md shared/skill/references/*.md \| wc -c`. HF-09부터는 `shared/skill/references/superpowers/*.md`를 더한다 |
| AC-10 | 웹/앱 규칙이 약해지지 않는다. UI 확인, 브라우저 도구 접근, `uiSurfaces` 문장이 그대로고 `src/runtime/ui-evidence.mts`, `src/runtime/ui-skills.mts`에 diff가 없다 | 대조표, `git diff --stat` |
| AC-11 | 생성물과 원본이 일치한다 | `npm run check:role-policy`, `npm run check:baselines`, `npm run check:manifest` |
| AC-12 | 9절의 "변경 없음" 파일에 diff가 없다 | `git diff --name-only` 대조 |
| AC-13 | `docs/harness-operation.md`와 `docs/harness-operation-ko.md`가 같은 내용으로 바뀐다 | 두 파일 대조 |

## 3. 여러 plan

### 3.1 문서 집합 규칙

- 기준 문서 정확히 1개: Architectural은 `spec`, Planned는 `design`.
- `plan` 1개 이상. 기준 문서를 포함해 최대 16개.
- 같은 경로를 두 번 쓰지 않는다.
- 문서 집합 하나에 workflow 하나, 문서 커밋 하나, 계획 승인 하나. 일부만 승인한 답은 수정 요청이다.
- 모든 plan의 task를 같은 workflow에 등록한다. task ID는 plan 이름으로 시작한다. 소속을 나타내는 새 필드는 없다.
- 모든 task의 `paths`에는 승인 문서 전체가 들어간다(현재 규칙, `src/runtime/verification.mts:168-169`).
- plan 사이의 의존은 task 의존으로 적는다. 같은 파일을 바꾸는 task는 순서대로 실행한다.
- 최종 Tester와 최종 Reviewer는 plan 전체에 대해 한 번씩이다. 최종 Tester 전에 Orchestrator가 모든 plan의 task 목록과 등록된 task를 대조한다.

### 3.2 허용과 거부

| 사례 | 결과 |
|---|---|
| spec 1 + plan 1 | 허용(현재와 같음) |
| spec 1 + plan 2 이상, design 1 + plan 2 이상 | 허용(새로 허용) |
| plan 0개, spec 2개, design 2개, spec과 design 함께 | 거부 |
| 같은 경로 두 번, 문서 17개 이상 | 거부 |
| 준비한 문서 집합에 있는 plan을 뺀 승인 | 보류 |
| 준비한 문서 집합에 없는 plan을 더한 승인 | 보류 |
| 승인된 plan 하나를 뺀 `assign-agent` 요청 | 보류 |
| 승인 집합과 다른 파일이 든 문서 커밋 | 보류(현재 규칙, `src/runtime/git-evidence.mts:97-106`) |
| `init` 뒤 새 plan 문서 추가 | 보류(현재 규칙, `src/runtime/assignment.mts:113-138`) |

### 3.3 함수별 변경

| 위치 | 현재 | 바뀐 뒤 |
|---|---|---|
| `src/runtime/schema.mts:76-80` `hasExactPlanningKinds` | 문서 수와 종류가 정확히 같아야 함 | 아래 규칙. 함수 이름과 인자는 유지하고 새 export를 만들지 않는다 |
| `src/runtime/cooperative-schema.mts:47` `validateDocumentRevision` | `kind` 중복 거부 | `plan`만 여러 번 허용. 다른 `kind` 중복은 거부. `:48`의 `gitPath` 중복 거부는 유지 |
| `src/runtime/target-preparation.mts:60` | `kind` 중복 거부 | `plan`만 여러 번 허용. `:61`의 경로 중복 거부는 유지 |
| `src/runtime/cooperative.mts:139` | intent 문서를 `kind`로 찾음 | `kind`가 같고 `path.join(intent.sourceTarget.realpath, d.path)`가 `stage.document.path`와 같은 문서를 찾음 |
| `src/runtime/cooperative.mts:153-159` | 승인 문서와 stage를 `kind`로 찾음 | 문서는 `kind`와 경로(상대 또는 현재 대상 기준 절대 경로)로 찾는다. `kind`는 있는데 경로가 맞는 문서가 없으면 지금과 같은 이유로 `hold`한다 |
| `src/runtime/cooperative.mts:156,171` | 첫 stage의 `kind`만 같으면 첫 stage를 씀 | 첫 stage의 `kind`가 같고 경로가 `path.join(intent.sourceTarget.realpath, doc.path)`와 같을 때만 첫 stage를 쓴다. 아니면 기존처럼 현재 대상의 경로로 찾는다 |
| `src/runtime/cooperative.mts:165` | 종류만 비교 | 종류 비교에 더해 `documents.length===intent.documents.length`를 요구한다 |
| `src/runtime/git-evidence.mts:62` `documentInput` | `kind` 중복 거부 | `plan`만 여러 번 허용. 다른 `kind` 중복과 `gitPath` 중복 거부는 유지 |
| `src/runtime/evaluate.mts:241` | Planned는 첫 plan stage만 spec 없이 허용 | 첫 stage 조건은 유지한다. 준비가 끝난 intent의 `depth`가 Planned이고 문서 집합이 유효하면 이후 plan stage도 허용한다. 경로가 집합에 없으면 `:238`이 지금처럼 보류한다 |

`hasExactPlanningKinds(documents, kinds)`의 새 규칙:

1. 배열이고 길이가 16 이하다.
2. 모든 문서의 `kind`가 `kinds`에 있다.
3. `kinds`의 각 종류는 정확히 1개다. `plan`만 1개 이상이다.
4. `gitPath`가 있으면 `gitPath`, 없으면 `path`를 비교해 중복이 없다. 둘 다 없는 문서는 이 비교에서 뺀다.

첫 stage 경로를 `intent.sourceTarget.realpath`로 비교하는 이유: 첫 stage는 대상 준비 전에 기록되고 그때의 경로로 검사된다(`src/runtime/evaluate.mts:239`). worktree로 옮긴 뒤 현재 대상 경로로 비교하면 첫 plan을 찾지 못한다.

`src/runtime/cooperative.mts:165`에 문서 수 비교를 넣는 이유: 아래 반복문은 intent 문서만 확인한다(`:166-177`). 수를 비교하지 않으면 승인에 끼워 넣은 추가 plan이 통과한다.

### 3.4 한 plan만 바뀔 때

1. 바뀐 plan의 승인 사본을 저장하고, 승인 기록에 `documentRevision`과 `affectedTaskIds`를 적는다. `affectedTaskIds`에는 그 변경의 영향을 받는 task와 의존 task만 넣는다.
2. 다른 plan의 task는 수락과 커밋 상태를 유지한다. `final` 범위의 검사와 수락 기록은 모두 stale이 된다(`src/runtime/verification.mts:147`).
3. 커밋된 task는 영향 목록에 넣을 수 없다(`src/runtime/verification.mts:114-118`). 새 task를 만든다.
4. 영향 목록 밖에 수락만 되고 커밋되지 않은 task가 있으면 변경 기록이 보류된다(`src/runtime/verification.mts:128-130`). 먼저 커밋한다.
5. 승인된 변경은 그 뒤 처음 수락되는 task의 커밋에 함께 실린다. 그래서 plan B의 변경이 plan A의 task 커밋에 들어갈 수 있다(현재 규칙, `R/handoff-common.md:141`).
6. 두 plan을 한 번에 바꾸면 `documentRevision.documents`에 두 문서를 모두 적는다.

### 3.5 이전 기록과 되돌리기 제한

- 문서가 두 개인 기존 기록은 새 규칙도 만족한다. 저장 필드와 `schemaVersion`은 그대로다.
- 이전 버전 ARC는 plan이 여러 개인 기록을 보류한다. plan 둘을 함께 바꾼 기록은 읽는 도중 오류가 날 수 있다(현재 `src/runtime/cooperative-schema.mts:47,145`를 읽고 판단함). 그런 workflow는 이전 버전으로 되돌려 이어 가지 않는다.
- runtime이 바뀌므로 진행 중인 workflow는 새 버전 설치 뒤 `version-transition` 승인이 필요하다(현재 규칙, `R/handoff-common.md:182`).

## 4. 기존 실패 처리

### 4.1 사용자가 고르는 답

계획 작업에서 최종 Tester의 보고가 끝나고 실패 분류가 끝나면 Orchestrator가 묻는다. 여러 실패를 한 번에 물어도 된다. 실패마다 이름, 원인, 고칠 때 바뀔 것으로 예상하는 파일을 적는다.

| 답 | 동작 | 최종 Reviewer |
|---|---|---|
| 지금 고치기 | 4.2절 순서로 고치고 커밋한다 | 그 커밋 뒤에 시작 |
| 나중에 따로 하기 | canonical 기록에 남긴다. finding을 열지 않는다 | 답을 기록하면 시작 가능 |
| 그대로 두기 | canonical 기록에 남긴다. finding을 열지 않는다 | 답을 기록하면 시작 가능 |

- 모든 답이 기록될 때까지 최종 Reviewer와 최종 수락은 기다린다. 독립 작업은 계속한다.
- 예상 파일이 계획 범위를 넘으면 질문에 계획에 추가할 문장을 그대로 적는다. "지금 고치기"는 그 문장의 승인도 된다. 실제 수정이 적힌 범위를 넘으면 멈추고 다시 묻는다.
- 같은 이름과 같은 실패 원인은 같은 workflow에서 다시 묻지 않는다.
- Full Auto도 이 답을 자동으로 정하지 않는다.
- 계획 없는 작업의 처리는 지금과 같다.
- 이 대기는 안내 규칙이다. runtime은 열린 `final-test` finding이 있을 때만 최종 Reviewer를 막는다(`src/runtime/verification.mts:241-244`).

### 4.2 "지금 고치기" 순서

1. 최종 Tester 결과를 `final` 범위 검사로 기록한다. 기존 실패만 있으면 상태는 `passed`일 수 있다.
2. 가장 최근의 stale이 아닌 `final` 검사에서 실패마다 finding을 연다. 검사가 실패 상태일 필요는 없다(`src/runtime/verification.mts:193-198`).
3. 계획 범위를 넘을 때만 다음을 순서대로 기록한다. 두 기록의 `affectedTaskIds`에는 새 follow-up task의 ID 하나만 적는다.
   - workflow에 `scope` 기록이 있고 그 `paths`가 수정 파일을 포함하지 않으면, 수정 파일을 더한 새 `scope`를 기록한다. `scope` 기록이 없는 workflow에서는 만들지 않는다.
   - 문서를 고치고 승인 사본을 저장한 뒤 `documentRevision`이 든 승인을 기록한다.
4. follow-up task 하나를 등록한다. `followUp: {findingIds}`에 모든 finding을, `requiredChecks`에 `[]`를, `paths`에 수정 파일과 승인 문서 전체를 넣는다.
5. Implementer를 배정한다. 수정이 끝나면 Orchestrator가 수정 파일, 대기 중인 계획 변경, 이미 확정된 진행 기록을 stage하고 finding마다 해결을 기록한다.
6. 새 `mode: final`, `finalScope: recheck` Tester가 확인하고 결과를 기록한다.
7. 수락하고 커밋 하나를 만든 뒤 결과를 기록한다.
8. 최종 Reviewer를 시작한다.

2번이 3번보다 먼저여야 한다. 승인 기록은 `final` 검사를 stale로 만들고(`src/runtime/verification.mts:147`), stale 검사에서는 finding을 열 수 없다(`src/runtime/verification.mts:194`). 3번에서 새 task ID를 적는 이유는 task의 승인을 `affectedTaskIds`로 찾기 때문이다(`src/runtime/verification.mts:84`). `scope`를 승인보다 먼저 기록하는 이유는 새 `scope`가 `scopeVersion`을 올리고(`src/runtime/cooperative.mts:278`), 배정이 승인과 현재 `scopeVersion`의 일치와 `scope` 경로를 모두 검사하기 때문이다(`src/runtime/assignment.mts:233-246`).

### 4.3 멈추는 조건

T-8에서 다음 중 하나가 나오면 구현을 멈추고 Orchestrator에게 돌려준다. runtime을 더 바꾸는 일은 새 결정이다.

- `passed` 상태의 `final` 검사에서 finding을 열 수 없다.
- 아직 등록하지 않은 task ID를 적은 `scope` 기록이나 승인 기록이 거부된다.
- 승인 기록 뒤에 follow-up 등록, 해결, recheck, 수락, 커밋, 최종 Reviewer 준비 중 하나가 보류된다.

돌려줄 때 보류된 단계, `ruleIds`, 이유, 그때의 상태를 적는다.

## 5. 의미가 바뀌는 규칙

아래 영어 문안을 그대로 쓴다. "이어 붙임"은 해당 줄의 끝에 붙인다는 뜻이다.

### 5.1 진행 기록과 커밋 순서(항목 1, 2)

진행 표시는 커밋 단계 표시까지 포함해, 필요한 검사가 통과한 뒤 수락 전에 stage한다. 수락 시점의 index가 고정되고 커밋 때 비교되기 때문이다(`src/runtime/acceptance.mts:82,116,131`).

- `R/commit-common.md:8`, "After acceptance, Orchestrator records that task's progress …" 문장을 바꾼다.
  > After the task's required checks pass and before acceptance, Orchestrator records that task's progress (checkboxes, notes, results, evidence and status) and stages it with that task's implementation work for the same commit.
- 같은 줄, "After acceptance, check Git state/scope, stage and commit."을 바꾼다.
  > After acceptance, check Git state/scope and commit exactly that staged content.
- `R/commit-common.md:21`의 첫 문장 앞부분을 바꾼다. "when that commit is not created" 이후는 그대로다.
  > Tick the checkbox of the commit step itself with those progress records, before acceptance, so that the accepted index and the commit contain the tick;
- `R/planning-common.md:293`, "After task completion Orchestrator includes …" 문장을 바꾼다.
  > Before acceptance Orchestrator stages that task's own records with its implementation work for the same focused commit, excluding other tasks.
- `lib/policy/role-policy.json:143`, "Orchestrator accepts, then includes … in that commit," 부분을 바꾼다. "without a separate docs/fixup commit" 이후는 그대로다.
  > Before acceptance Orchestrator stages that task's own progress records (checkboxes, notes, results, evidence and status) with its implementation work, then accepts and commits them together,
- 같은 worktree에서 bridge dispatch가 실행 중이면 진행 기록보다 먼저 기다린다. 기록과 stage도 실행 전후 비교에 변경으로 잡히기 때문이다(`src/runtime/role-observe.mts:610-616,734-751`). 아래 세 곳의 문장을 바꾼다.
  - `R/coordination-common.md`의 `Bridge commit window` 첫 문장에서 "when a task is accepted"를 바꾼다.
    > before recording a verified task's progress
  - 같은 절의 3단계에서 "Commit accepted tasks in acceptance order, one focused commit per task with only that task's paths"를 바꾼다.
    > One task at a time, record, stage, accept and commit only that task's paths
  - `R/commit-common.md:51`에서 "commit accepted tasks under"를 바꾼다. "otherwise" 이후는 그대로다.
    > record, stage, accept and commit tasks under

### 5.2 기존 실패(항목 3)

- `R/verification-common.md:63`의 마지막 두 문장("The user decides each known failure …"부터 줄 끝까지)을 바꾼다.
  > The user decides each known failure, individually or in bulk, as fix now, separate later task or accepted known failure, and Full Auto never auto-decides them. On plan work Orchestrator asks once the final-mode Tester report is delivered and its failures are classified; the final Reviewer and final acceptance are held until every known failure has a recorded decision and every fix now is committed, while independent work continues. For each failure the question names the files that a fix is expected to change and, when they exceed the approved plan scope, the exact lines to add to the plan; a fix now answer then also approves exactly that change, and any other change needs its own approval. Fix now on plan work follows the final follow-up task order under [Verification lifecycle](verification.md#verification-lifecycle-in-the-cooperative-cli). On work without a plan, final acceptance is held until all are decided, but the final Reviewer and independent work are not; fix now becomes a task with its Tester, and a change made after the final Reviewer started also gets a Reviewer recheck. A separate later task or an accepted known failure opens no finding; record it in the canonical handoff record. A decision covers the same test name and normalized failure reason for the rest of the workflow.
- `R/verification-common.md:17`에 이어 붙임.
  > On plan work the final Reviewer also waits for the known-failure decisions under **Result comparison** below.
- `R/verification-common.md:158`에 이어 붙임.
  > For a fix now decision on a known failure, open its finding from the latest non-stale final-mode check, even when that check passed, before recording an approved plan change, because that record makes final checks stale; when a recorded `scope` does not cover the files, record the extended `scope` before the approval; list only the new follow-up task's ID in the `affectedTaskIds` of both, then register one follow-up task that names every such finding and continue in the order above.

"follow-up task" 대신 "separate later task"를 쓰는 이유는 cooperative의 follow-up task와 이름이 겹치기 때문이다.

### 5.3 여러 plan(항목 4)

- `R/handoff-common.md:158` 전체를 바꾼다.
  > Use one workflow per approved document set: exactly one spec (Architectural) or one design (Planned) and one or more plans, at most 16 documents, each path once. Run `init` once at the planning commit HEAD and register the tasks of every plan in dependency order in that workflow. Start each task ID with its plan's name, express a dependency between plans as a task dependency, and run tasks that change the same file in sequence. Put exactly that set in one docs-only planning commit under one approval, and add no plan document after `init`. Before the final-mode Tester, compare the registered tasks with the task list of every plan; that Tester and the final Reviewer cover all plans once. When only one plan changes, list only its affected tasks in `affectedTaskIds`: tasks of the other plans keep their acceptances and commits, and only final checks become stale for them. DO NOT continue a workflow with several plans on an ARC version that supports only one.
- `R/handoff-common.md:162`의 괄호를 `(Architectural spec and every plan; Planned design and every plan)`으로 바꾼다.
- `R/handoff-common.md:164`의 괄호를 `(spec and every plan for Architectural, design and every plan for Planned)`으로 바꾼다.
- `R/coordination-common.md:222`의 `documents` 설명을 ``with `documents` holding `design` and every `plan` for `Planned` and `spec` and every `plan` for `Architectural` ``로 바꾼다.
- `R/planning-common.md:334`의 "`Planned` for Planned (design and plan) work"와 "keeps the spec-and-plan requirement"를 바꾼다. 줄의 나머지는 그대로다.
  > `Planned` for Planned (design and one or more plans) work

  > keeps the requirement of a spec and one or more plans
- `R/cooperative-cli.md`의 승인 기록 예시 바로 뒤에 넣는다.
  > With several plans, `documents` holds one entry per plan, each with `kind: "plan"` and its own `path` and `gitPath`; `documentRevision.documents` lists only the revised plans.

### 5.4 계획 없는 작업의 검토(항목 5, 12)

- `R/verification-common.md:109`에 이어 붙임.
  > For work without a plan, write the working-tree diff against the recorded start HEAD instead and append the full content of that work's new untracked files; list unrelated changes by path only.
- `P/coordination.md`의 "Write final base..HEAD diff …" 항목(claude 53행)을 바꾼다.
  > - Reviewer artifact: [verification](verification.md#task-acceptance-and-final-plan-acceptance).
- `R/verification-common.md:80`의 "the final Reviewer for final Reviewer findings" 뒤에 ", on work with or without a plan"을 넣는다.
- `R/verification-common.md:127`, "Outside final-plan exception route …" 문장을 바꾼다.
  > On work without a plan, a behavior-changing fix goes Implementer → Tester → Reviewer and any other fix goes Implementer → Reviewer; the review ends when Reviewer confirms that every finding is resolved or dispositioned.
- `lib/prompts/agent-fragments.json:102`, "Outside the final plan Reviewer exception, …" 문장을 바꾼다. 뒤의 "Continue reviewing …"은 그대로다.
  > On work without a plan, Orchestrator routes a behavior-changing correction through Implementer and Tester and any other correction through Implementer, and you confirm each resolution.

### 5.5 완료를 막는 지적(항목 13)

`R/verification-common.md:127` 다음에 새 문단을 넣는다.

> **Blocking findings:** A Reviewer finding tagged `critical` or `high`, or one that leaves an approved criterion unmet, blocks completion until a rechecked fix or an approved criterion or scope change clears it; a no-fix disposition, including one in Full Auto, never does. The user decides `medium` and `low` findings; Full Auto follows [its disposition row](planning.md#full-auto-run-mode). Only Reviewer changes a severity.

이 정의로 기존의 "non-blocking" 문장(`P/verification.md:54`, Full Auto 표, `R/commit-common.md:34`)의 뜻이 정해지므로 그 문장들은 바꾸지 않는다.

### 5.6 그 밖의 의미 변경

- 항목 8, Full Auto 표의 작업 위치 행:
  ```text
  | Execution-target choice | auto | Clean work tree → new task branch in the current checkout; unrelated changes present → managed worktree on Claude and Codex, user on Gemini and Grok, whose attachment method is not verified; detached HEAD, unknown state or unclear ownership → user |
  ```
- 항목 9, `R/planning-common.md:257`의 첫 문장을 바꾸고 줄 끝에 한 문장을 더한다.
  > Before the first Architectural spec save, any Planned design save or any plan save, read this and record accessible brief/canonical evidence.

  > A Scoped short design is not saved as a file; record it in the canonical handoff record.
- 항목 9, `R/planning-common.md:261` 앞에 행을 더한다.
  ```text
  | Design | Design approval and its reference, complete Architect draft/self-review, Orchestrator review, ownership and absolute path. Planned only |
  ```
- 항목 9, `R/planning-common.md:53`의 "Orchestrator saves and reviews it against the fixed checklist"를 바꾼다. 콜론부터 뒤는 그대로다.
  > Orchestrator reviews it, a spec or plan after saving it and a design before any save, against the fixed checklist
- 항목 9, `R/planning-common.md:264`의 "Saving for review requires no prior document approval"을 바꾼다. 쉼표부터 뒤는 그대로다.
  > Saving a spec or plan for review requires no prior document approval
- 항목 9, `R/planning-common.md:46`의 마지막 문장 "At approval present integrated/saved/reviewed Markdown without repeating its body in chat."를 바꾼다. HF-04에서 반영한다.
  > At approval present a spec or plan as integrated/saved/reviewed Markdown without repeating its body in chat, and present an integrated and reviewed design before any save.
- 항목 30, `R/planning-common.md:118`의 `(security/permissions, data loss)`를 `(security/permissions, public interfaces, data loss/migration)`으로 바꾼다. CLI와 runtime이 검사하는 schema 변경은 지금처럼 A2다.

### 5.7 뜻은 그대로고 표현만 분명히 하는 문장

- 항목 6, `R/coordination-common.md:246`에 이어 붙임.
  > In this release a Grok session cannot host ARC because the ARC runtime tools are not available there; the `grok-cli` row only records measured routes.
- 항목 6, `grok/skill/references/coordination.md`의 "Grok host readiness was verified …" 줄에 이어 붙임.
  > This is a measurement, not support: ARC does not run in a Grok session in this release.
- 항목 10, `R/verification-common.md:83`에 이어 붙임.
  > In a cooperative plan workflow every task except a final follow-up task needs a passed Tester check even at low risk; put small documentation edits in the task they belong to.
- 항목 11, `R/planning-common.md:330`에 이어 붙임.
  > For plan work, cooperative records are required with `Mixed routing` and optional in standalone mode; once `init` has run, follow the whole sequence.
- 항목 11, `R/handoff-common.md:160`의 시작을 "Once `init` has run, for every task commit use the same workflow …"로 바꾼다.
- 항목 14, `R/planning-common.md:100`에 이어 붙임.
  > DO NOT follow the subagent dispatch instruction at the top of `builder-check-prompt.md`.
- 항목 21, `R/handoff-prep-common.md:40`의 기록 경로를 `<git-common-dir>/arc/handoff/<slug>.md`로, 사본 경로를 `<git-common-dir>/arc/handoff/<slug>/plan-revisions/<flattened-gitPath>.v<N>.md`로 바꾼다. `<slug>`는 `P/handoff.md:55`의 `<plan-or-task-slug>`다. `R/handoff-common.md:64`의 "In a worktree session, call"을 "Call"로 바꾼다.
- 항목 25, Full Auto 도입문과 표의 `` `AskUserQuestion` ``을 `User-question tool`로 바꾼다.
- 항목 26, `codex/skill/references/handoff-prep.md:4`를 다른 세 플랫폼의 4행 문장으로 바꾼다. `codex/skill/references/planning.md:4`는 지운다. 읽는 시점은 `SKILL.md` 표가 정한다.
- 항목 29, `lib/prompts/agent-fragments.json:46,74`의 "one local change"를 "one change unit (U1, U4, U5)"로 바꾼다.
- 항목 31, `R/verification-common.md:77`의 "Plans review once at final relevant state"를 "Plans that require a Reviewer get one review at final relevant state"로 바꾼다.
- 항목 31, `P/verification.md:54`(codex는 `:52`)의 "Whole-plan Reviewer is part of final verification;"을 바꾼다. 세미콜론부터 뒤는 그대로다. HF-04에서 반영한다.
  > When the plan requires a Reviewer, the whole-plan Reviewer is part of final verification;
- 항목 33, `R/verification-common.md:134` 다음에 새 문단을 넣는다.
  > **Completion report items:** changes and commits; each criterion's verdict with evidence; checks run, omitted and unverified; known failures and finding dispositions with their decisions; the full regression line under **Approved full regression**; where plan-level progress records are kept under [commit](commit.md#execution-time-plan-document-updates); every Full Auto decision; and the closing line above.

  `R/planning-common.md:346`은 다음으로 바꾼다. 각 상황에서 보고할 문구를 정한 나머지 문장은 그 자리에 둔다.
  > - Completion report: list every auto decision under [Completion continuity](verification.md#completion-continuity).

새로 쓰는 문장에 "review only", "if needed"를 쓰지 않는다. `tests/test_arc_policy.py:1000-1025`가 금지한다.

## 6. 공통화

### 6.1 규칙

- C1. 뜻, 역할, 플랫폼, 시점, 예외가 모두 같을 때만 합친다.
- C2. 플랫폼 파일의 제목과 anchor, 설치할 때 바뀌는 문구(언어, Run mode, 커밋 언어)는 유지한다.
- C3. 옮긴 자리에는 기존 연결 문장(`Shared text for this section: …`)을 쓴다. 그 절에 이미 연결 문장이 있으면 새로 만들지 않는다.
- C4. 연결 문장이 없는 절은 옮길 본문이 1,000바이트 이상일 때만 새 공통 절을 만든다. 더 작으면 플랫폼 파일에 둔다. 연결 문장과 제목을 더하는 비용이 약 240바이트이기 때문이다.
- C5. 사이에 있던 본문이 모두 옮겨져 연결 문장 둘이 맞붙으면 하나로 합치고, 공통 파일의 `-2` 절도 합친다.
- C6. 새 파일은 만들지 않는다. 역할 프롬프트의 원본은 `lib/prompts/agent-fragments.json`이다.

### 6.2 옮길 문단

줄 번호는 claude 파일 기준이고, 네 파일에서 글자까지 같은 문단이다.

| 원본 | 도착 anchor |
|---|---|
| `planning.md:42-47` Decision inventory | `planning-common.md#decision-inventory`(새 절) |
| `planning.md:64-70` R0–R6 | `planning-common.md#architectural-combined-approval` |
| `planning.md:79` | `planning-common.md#top-level-plan-tasks`(`-2`와 합침) |
| `planning.md:108` | `planning-common.md#evidence-refresh-and-limits` |
| `planning.md:145-171` Full Auto 도입문과 표 | `planning-common.md#full-auto-run-mode`의 `Records:` 앞 |
| `handoff.md:9,11` | `handoff-common.md#instruction-sources-bounded-read-recovery-visual-evidence-and-resumption` |
| `handoff.md:31,33-39` | `handoff-common.md#handoff-evidence` |
| `handoff.md:55` | `handoff-common.md#choice-lifetime-and-restart-record`(`-2`와 합침) |
| `handoff.md:75` | `handoff-common.md#implementer-tdd-and-constraints` |
| `handoff.md:80` | `handoff-common.md#orchestrator-direct-path-for-small-tasks` |
| `handoff.md:87,89-96` | `handoff-common.md#handoff-fast-gate` |
| `handoff-prep.md:12,14,16,17` | `handoff-prep-common.md#execution-target-request-gate` |
| `handoff-prep.md:32,34-46,48,50` | `handoff-prep-common.md#new-task-branch-naming`(새 절) |
| `handoff-prep.md:60,63-68` | `handoff-prep-common.md#planning-document-commit` |
| `handoff-prep.md:80` | `handoff-prep-common.md#verification-brief-inputs`(새 절, 제목 `### Verification brief inputs`) |
| `verification.md:4` | `verification-common.md#risk-scaled-execution`. Codex에는 새로 적용된다(항목 15) |
| `verification.md:27,29-34` | `verification-common.md#risk-scaled-execution`(`-2`와 합침) |
| `verification.md:54` | `verification-common.md#reviewer-timing-and-task-acceptance`(`-2`와 합침) |
| `verification.md:63,67` | `verification-common.md#ui-browser-acceptance-checks` |
| `coordination.md:48,49,54-56,58-60` | `coordination-common.md#coordination-context-discipline-and-handoffs` |
| `coordination.md:13,17,23` | `coordination-common.md#coordination-execution-mode` |
| `coordination.md:121-131` Shared dispatch rules | `coordination-common.md#coordination-shared-dispatch-rules`(새 절) |
| `git-recovery.md:29` | `git-recovery-common.md#handoff-record-write-denial` |

플랫폼 파일에 두는 같은 문단: `handoff.md:4,67`, `handoff-prep.md:4`, `verification.md:6,8,13,15`, `git-recovery.md:4,6,8,18,19,21,22`, `limits.md:18,20`, `commit.md`의 커밋 메시지 문단. 이유는 C4 또는 C2다.

### 6.3 중복 제거

| 항목 | 남기는 곳 | 지우는 곳 |
|---|---|---|
| 7 | `R/planning-common.md:37`의 초안 규칙 | `R/coordination-common.md:50-53`의 같은 규칙. 링크로 바꾼다 |
| 18 | `R/coordination-common.md:227` | `:228` |
| 19 | `R/verification-common.md:179-201`. 지원 범위 문장은 `R/handoff-common.md:191`의 문장을 쓴다 | `R/handoff-common.md:188-210`. `P/handoff.md`의 연결 문장은 `verification-common.md`의 같은 이름 anchor를 가리킨다 |
| 20 | `R/handoff-common.md:64` | `R/git-recovery-common.md:15`와 중복된 `:17`, `P/worktree-creation.md:6-8`. 두 파일 모두 `handoff.md#choice-lifetime-and-restart-record` 링크로 바꾼다. `git-recovery-common.md`에서는 지운 문장 자리에 "Write the canonical record under [handoff](handoff.md#choice-lifetime-and-restart-record)."를 넣는다 |
| 27 | `R/verification-common.md:8` | `handoff-prep.md:80`의 첫 두 문장. "Every Tester brief states its `mode` as the verification contract cited below defines."로 바꾼다. 같은 문단의 verification 링크는 하나로 유지한다 |
| 28 | 역할 재사용, 새 배정, brief 내용, 순서 위반 처리는 `R/planning-common.md:48-52` | `R/coordination-common.md:116`의 같은 문장. planning에 없는 문장은 그 자리로 옮긴다. 결과적으로 이 내용은 planning에만 있다 |
| 28 | 자료 조사 경계, 탐색 예산, 예산 보류, 반환 크기는 `R/coordination-common.md:116,118` | 옮기지 않는다. planning에서 링크한다 |
| D-1 | `R/commit-common.md:25` | `P/verification.md:56`. "Corrections on committed plan work follow [commit](commit.md#automatic-commit-after-plan-task-acceptance)."로 바꾼다 |
| D-2 | `R/verification-common.md:171` | `R/handoff-common.md:143`의 같은 문장 |
| D-3 | `R/commit-common.md:36` | `R/commit-common.md:25,27`의 "NEVER amend planning or implementation commits" 반복. `:27`의 "retroactively authorize past work" 금지는 남긴다 |

항목 7의 링크: `R/handoff-common.md:215`의 `coordination.md#token-discipline-and-handoffs`를 `coordination-common.md#coordination-context-discipline-and-handoffs`로 바꾼다. 플랫폼 파일의 `token-discipline-and-handoffs` anchor는 지우지 않고 "## Context discipline and handoffs" 제목 바로 위에 둔다.

항목 17(프롬프트 조각): `claude.incident-prefix`를 `common.incident-prefix`로 바꾸고 `codex.incident-prefix`를 지운다. Codex에만 있던 "DO NOT retry or fall back automatically."는 모든 역할에 들어가는 `common.preservation-choice-inspection`의 "DO NOT automatically retry, fall back or repeat completed work"가 담는다. `gemini/agents/*.md`, `grok/agents/*.md` 12개의 복사문은 `common.incident-prefix`, `common.profile-guidance` 표시로 바꾼다. `lib/prompts/render.mjs`의 역할별 목록도 같이 바꾼다.

### 6.4 전후 대조

문장마다 `파일:줄 | 이전 | 이후 | 유형(이동, 통합, 의미 변경, 추가) | 근거`를 적은 표를 만들고 네 가지를 확인한다.

1. 옮긴 문장은 공백을 빼고 이전과 같다.
2. 지운 문장마다 남은 문장이 있고 C1의 다섯 조건이 같다.
3. 의미 변경은 5절에 있는 것뿐이다.
4. 역할 프롬프트를 렌더링한 결과는 claude, gemini, grok에서 항목 12와 29의 문장만, codex에서 여기에 항목 17의 문장을 더한 것만 다르다.

### 6.5 "비슷" 항목의 결론

줄 번호는 claude 기준이다.

| 파일:줄 | 결론 | 이유 |
|---|---|---|
| coordination:15 역할 이름 | 유지 | Codex 이름이 실제로 다르고 `tests/test_harness_contract.py:236-252`가 확인한다 |
| coordination:21 ARC 한도 | Codex에 추가 | Gemini와 Grok의 문장을 쓴다. 명령 실행 금지 부분은 Codex에 넣지 않는다 |
| coordination:32 역할별 반환 | Codex에 추가 | 세 플랫폼의 문장이 글자까지 같고 명령 실행 금지 문장이 없다. `coordination-common.md#instruction-and-execution-adapter`로 옮겨 네 플랫폼에 적용한다 |
| coordination:44 역할 호출 | 유지 | 플랫폼 이름과 모델 결정 방식이 다르다 |
| coordination:51 시작 방식 | 유지 | 호출 방식이 다르다 |
| coordination:52 skill 경로 | 유지 | Codex에 넣으면 승인받지 않은 의미 추가다 |
| coordination:57 결과 대기 | 유지 | 도구가 다르다 |
| coordination:73 `model`/`effort` | 유지 | Gemini와 Grok은 `effort`를 렌더링하지 않는다 |
| coordination:122 anchor 이동 전 기록 | 유지 | Gemini와 Grok에 넣으면 의미 추가다 |
| handoff:40, :68 worktree 연결 | 유지 | 경로와 연결 도구가 다르다 |
| handoff-prep:4 도입문 | Codex 문장을 통일 | 항목 26 |
| handoff-prep:7 제목 | 유지 | C2 |
| handoff-prep:21, :61 worktree | 유지 | 경로와 도구가 다르다 |
| verification:4 TDD 문단 | 공통으로 옮김 | 항목 15 |
| git-recovery:20 | 유지 | Codex는 sandbox 권한 상승 절차가 다르다 |
| git-recovery:31 | 유지 | Codex에 넣으면 승인받지 않은 의미 추가다 |
| git-recovery:36 | 유지 | 플랫폼 이름과 절차가 다르다 |
| worktree-creation:4 | 유지 | 만드는 주체가 다르다 |

한 플랫폼에만 있는 문장은 `codex/skill/references/planning.md:4`와 `codex/skill/references/handoff-prep.md:4`를 빼고 모두 유지한다.

### 6.6 분량 계산

본문 글자 수로 계산한 예상값이다. 실제 값은 AC-9로 확인한다.

| 구분 | 바이트 |
|---|---|
| 항목 19 | −2,900 |
| 항목 20 | −680 |
| 항목 28 | −1,400 |
| C5로 합치는 연결 문장과 `-2` 절 4곳 | −1,070 |
| 항목 18, 7, 27, `coordination.md:53` | −580 |
| D-1, D-2, D-3 | −690 |
| 5절의 문장 추가 | +4,700 |
| 새 공통 절 4곳 | +1,000 |
| 합계(Claude, Gemini) | 약 −1,600 |
| Grok(+90) | 약 −1,500 |
| Codex(항목 15, 16, 26으로 +1,300) | 약 −300 |

6.7절의 이동은 경로가 길어져 플랫폼마다 약 100바이트를 늘린다. 이동 자체는 플랫폼별 합계를 바꾸지 않는다. Codex의 여유가 가장 작다. 측정값이 기준을 넘으면 문장의 뜻을 줄여 맞추지 않고 멈춘 뒤 Orchestrator에게 측정값을 돌려준다.

### 6.7 `superpowers` 폴더

`shared/skill/references/`와 그 아래 `scripts/`에 흩어진 13개 파일을 `shared/skill/references/superpowers/`로 옮긴다. 설치된 위치는 `references/superpowers/`가 된다.

| 지금 | 옮긴 뒤(`superpowers/` 아래) |
|---|---|
| `brainstorming.md`, `writing-plans.md`, `test-driven-development.md`, `writing-good-tests.md`, `visual-companion.md`, `builder-check-prompt.md` | 같은 이름 |
| `scripts/{start-server.sh,stop-server.sh,server.cjs,helper.js,frame-template.html}` | 같은 이름 |
| `superpowers-LICENSE` | `LICENSE` |
| `superpowers-provenance.json` | `provenance.json` |

- 모든 파일의 바이트를 유지한다. 출처 기록의 원본 경로와 해시도 그대로다. 원문의 상대 링크와 스크립트는 함께 옮기므로 그대로 이어진다.
- 위치는 `lib/installer/superpowers.mjs`의 `REFERENCE_PATH_MAP`이 정한다. 하위 폴더를 막던 두 검사(`validateFlatReferenceFiles`, `composeStaticArcSkillTree`)는 `shared`의 정해진 13개 파일만 허용한다. 그 밖의 파일과 플랫폼 폴더의 `superpowers/`는 계속 거부한다.
- 원문을 가리키는 ARC 경로는 `references/superpowers/<이름>.md`로 바꾼다. ARC 자체 파일인 `arc-visual-companion.md`는 옮기지 않는다. 원문의 상대 경로를 푸는 기준 폴더를 적은 두 문장(`planning-common.md`의 "resolving relatives from installed", `arc-visual-companion-common.md`의 "Run upstream relative commands from")도 `references/superpowers/`로 바꾼다.
- 설치와 업그레이드는 ARC 폴더를 통째로 바꾸므로 옛 위치의 파일이 남지 않아야 한다. 테스트로 확인한다.

## 7. 34개 항목의 결론

수정 20개, 공통화 12개, 유지 2개다.

| 항목 | 결론 | 뜻 변화 | 내용 |
|---|---|---|---|
| 1 | 수정 | 있음 | 커밋 단계 표시도 수락 전에 stage(5.1) |
| 2 | 수정 | 있음 | 진행 기록 순서를 모든 문서에서 통일(5.1) |
| 3 | 수정 | 있음 | 기존 실패를 최종 Reviewer 전에 결정(4, 5.2) |
| 4 | 수정 | 있음 | 여러 plan 지원(3, 5.3) |
| 5 | 수정 | 있음 | 계획 없는 작업의 Reviewer 자료에 미커밋 diff와 새 파일 포함(5.4) |
| 6 | 수정 | 없음 | Grok 세션에서 ARC를 실행할 수 없음을 표 옆에 명시(5.7) |
| 7 | 수정 | 없음 | 잘못된 링크와 anchor 위치, 중복 초안 규칙(6.3) |
| 8 | 수정 | 있음 | 확인되지 않은 worktree 방식은 자동 선택하지 않음(5.6) |
| 9 | 수정 | 있음 | Planned design의 저장 조건 추가(5.6) |
| 10 | 수정 | 없음 | cooperative task는 저위험도 Tester가 필요함을 명시(5.7) |
| 11 | 수정 | 없음 | cooperative 기록이 필수인 때를 명시(5.7) |
| 12 | 수정 | 있음 | 계획 없는 작업의 Reviewer 재확인(5.4) |
| 13 | 수정 | 있음 | `critical`, `high`, 기준 미충족은 완료를 막음(5.5) |
| 14 | 수정 | 없음 | builder check 원문의 subagent 지시를 따르지 않음(5.7) |
| 15 | 공통화 | Codex만 추가 | TDD 문단(6.2) |
| 16 | 공통화 | Codex만 추가 | ARC 한도와 역할별 반환(6.5) |
| 17 | 공통화 | 없음 | 역할 프롬프트의 사고 보고 문장(6.3) |
| 18 | 공통화 | 없음 | UI 증거 전달 중복(6.3) |
| 19 | 공통화 | 없음 | 외부 작업 절차 중복(6.3) |
| 20 | 공통화 | 없음 | 기록 저장 절차 중복(6.3) |
| 21 | 수정 | 없음 | 기록 경로 표기 통일(5.7) |
| 22 | 공통화 | 없음 | Decision inventory, R0–R6, Full Auto(6.2) |
| 23 | 공통화 | 없음 | coordination의 같은 문단(6.2) |
| 24 | 공통화 | 없음 | handoff, handoff-prep, verification의 같은 문단. git-recovery는 한 줄만 옮기고 나머지는 C4에 따라 둠(6.2) |
| 25 | 수정 | 없음 | 플랫폼 전용 도구 이름을 중립 표현으로(5.7) |
| 26 | 수정 | 없음 | handoff-prep 도입문 통일(5.7) |
| 27 | 공통화 | 없음 | Tester `mode` 문장(6.3) |
| 28 | 공통화 | 없음 | 초안 역할 배정 규칙(6.3) |
| 29 | 수정 | 없음 | "one local change" 용어(5.7) |
| 30 | 수정 | 있음 | L4 조건의 제외 영역을 Small과 맞춤(5.6) |
| 31 | 수정 | 없음 | Reviewer가 필요한 계획으로 한정(5.7) |
| 32 | 유지 | 없음 | 이전 설계의 결정이다(`docs/superpowers/specs/2026-12-20-test-repair-final-tester-design.md:106,378`) |
| 33 | 공통화 | 없음 | 완료 보고 항목 목록을 한 곳에(5.7) |
| 34 | 유지 | 없음 | 역할은 `SKILL.md`를 읽지 않고, `SKILL.md`에만 있는 예외가 있다 |

## 8. 테스트

| ID | 파일 | 새 사례 |
|---|---|---|
| T-1 | `tests/node/runtime-target-preparation.test.mjs` | spec+plan 둘, design+plan 둘 허용. spec 둘, design 둘, plan 없음, 경로 중복, 17개 거부 |
| T-2 | `tests/node/runtime-cooperative.test.mjs` | plan 둘의 승인 허용. plan 하나를 뺀 승인, 집합에 없는 plan을 더한 승인, 경로가 다른 단일 승인은 보류 |
| T-3 | 같은 파일 | Planned의 둘째 plan stage 허용. 첫 plan은 원래 checkout, 둘째 plan은 새 대상에서 기록하고 두 문서 모두 승인. 집합 밖 경로는 보류. Architectural에서 검토된 spec이 없으면 지금처럼 보류 |
| T-4 | `tests/node/runtime-assignment.test.mjs` | plan 둘을 모두 적은 배정 허용. 하나를 빼면 보류 |
| T-5 | `tests/node/runtime-git-evidence.test.mjs` | 문서 셋인 커밋 허용. 집합에 없는 파일이 섞이면 거부 |
| T-6 | `tests/node/runtime-workflow.integration.test.mjs` | plan 둘의 task를 수락하고 커밋. plan B만 변경할 때 A의 커밋 유지와 `final` 검사 stale. 커밋되지 않은 A 수락이 있으면 보류. 두 plan 동시 변경 |
| T-7 | `tests/node/runtime-cooperative.test.mjs` | 기준 HEAD 형식의 2문서 상태를 읽고 다음 단계 진행 |
| T-8 | `tests/node/runtime-workflow.integration.test.mjs` | 4.2절 전체를 세 경우로 각각 통과: 계획 안 파일, 계획 밖 파일이고 `scope` 기록 없음, 계획 밖 파일이고 `scope` 기록 있음. 승인 기록을 먼저 하면 finding 열기가 보류되는 사례 |

기존 검사의 변경:

| 파일 | 상태 |
|---|---|
| `tests/node/agent-fragments.test.mjs:45,47` | 변경: 조각 수 29 → 28. 대상별 개수는 네 플랫폼 모두 `8, 11, 14, 10, 12, 11` |
| `tests/node/test-scope-contract.test.mjs:440` | 변경: `mode` 필드는 verification 본문에서, handoff-prep에서는 링크를 확인 |
| 같은 파일 `:601-606`, `:608-612` | 변경: 플랫폼 파일을 직접 읽는 대신 `effectiveText`, `effectiveSection`을 사용. 링크 수는 문단이 옮겨 간 절에서 센다. planning의 링크는 HF-07이 옮긴 "Substeps/checkboxes" 문단에서 정확히 1개인지 센다 |
| `tests/test_harness_contract.py:17-20,198` | 변경: 5.1절의 새 문장으로 바꿈 |
| `tests/test_harness_contract.py:499` | 변경(HF-04): 5.6절의 `R/planning-common.md:46` 새 문장으로 바꿈 |
| `tests/node/test-scope-contract.test.mjs:577-585` | 변경(HF-04): "Final mode" 문단의 끝에 5.2절의 새 문장(새 pin)을 더해 확인. 기존 확인 내용은 줄이지 않음 |
| `tests/test_claude_payload.py:458` | 변경(HF-03): Claude planning에서 "managed worktree on Claude and Codex" 문구 하나만 "Codex" 금지에서 제외. 이 테스트는 공통 파일까지 합쳐 읽으므로 HF-07이 표를 옮긴 뒤에도 같은 문구 하나만 `planning-common.md` 본문에서 제외한다 |
| `tests/test_claude_payload.py:538` | 변경(HF-03): 검토 자료 경로를 coordination 대신 verification 적용 본문에서 확인 |
| `tests/test_claude_payload.py`, `tests/test_harness_contract.py`, `tests/node/instruction-layout.test.mjs`(HF-06), `tests/node/composite-instructions.test.mjs`(HF-07) | 필요할 때 변경: 문단이 공통 파일로 옮겨져 실패한 검사의 문장 찾는 위치만 바꿈. 확인하는 내용을 줄이거나 지워야 하면 멈추고 돌려준다. 앞의 두 파일은 HF-06과 HF-07에서 모두 고칠 수 있다. `composite-instructions.test.mjs`는 이름 매핑(`Composite native names`)이 `effectiveSection`으로 읽은 `### Execution mode` 절 안에 있는지 확인해, 옮기기 전의 위치 제약을 유지한다 |
| `tests/test_arc_policy.py:438` | 변경: 위험도 표를 `_effective("codex", "verification")`에서 읽음 |
| `tests/test_arc_policy.py:1009-1020` | 변경: 예외 문장의 위치를 `planning-common.md`로 바꿈 |
| `tests/node/fixtures/cooperative-assignment.mjs` | 변경: 문서 여러 개를 만들 수 있게 함 |
| `tests/node/fixtures/instruction-contracts.json:175,178,179,182,188,190,195,200` | 변경: 승인된 `evaluate.mjs`, `schema.mjs`, `git-evidence.mjs`, `role-policy.json` 변경에 맞춰 해시 8개 갱신 |
| `tests/node/runtime-versions.test.mjs:11` | 변경: runtime 전체 해시 `baselineHash`를 승인된 runtime 변경에 맞춰 갱신. `:9`, `:10`은 그대로 |
| `tests/node/test-scope-contract.test.mjs:559-562`, `:571-574` | 변경: 항목 27과 D-1이 지우거나 옮기는 문장을 남는 곳에서 확인 |
| `tests/node/fixtures/rule-pins.json` | 변경: 아래 규칙 |
| `tests/node/fixtures/rendering-baseline.json`, `installed-layout-golden.json`, `MANIFEST.sha256` | 변경: 명령으로 다시 생성 |
| `tests/node/fixtures/pinned-outputs.json` | 변경 없음(손으로 관리하는 목록이고 새 고정 파일이 없음) |
| `tests/node/run-mode-contract.test.mjs` | 변경 없음(제목과 anchor는 플랫폼 파일에 남고 표는 `effectiveSection`으로 읽음) |
| `tests/node/instruction-language.test.mjs`, `parallel-plan-contract.test.mjs` | 변경 없음(적용 본문이나 파일 목록을 읽고, 확인하는 문장을 바꾸지 않음) |
| `tests/node/role-routing-dispatch.test.mjs`, `mcp-tools.test.mjs`, `fixtures/runtime-exports.json` | 변경 없음(해당 동작과 export가 그대로임) |

rule pin 규칙:

- pin ID는 지우지 않는다. 문장이 바뀌면 `node tests/node/fixtures/rule-pins.mjs set <id> <text>`로 바꾼다. 문장이 다른 문서로 옮겨지면 JSON의 `doc` 값을 바꾼다(`set`은 `text`만 바꾼다, `tests/node/fixtures/rule-pins.mjs:36-42`). 문장이 합쳐지면 남은 문장을 가리키게 한다.
- 문장 변경: RP-134, RP-239, RP-269, RP-271, RP-313, RP-326, RP-350, RP-351, RP-360, RP-370, RP-520, RP-586, RP-598, RP-671, RP-672, RP-808, RP-902, RP-909, RP-925, RP-1085. RP-295와 RP-298은 D-3 뒤에 남는 문장으로 연결한다.
- 위치 변경 또는 남은 문장으로 연결: RP-327, RP-328(handoff), RP-314, RP-670, RP-1121(verification), RP-640, RP-641, RP-656, RP-658, RP-679, RP-894, RP-895(planning).
- 새 pin: 5.2, 5.3, 5.4, 5.5절의 새 문장과 5.6절의 `Design` 행. ID는 `next-id`로 정한다.

위 목록에 없는 검사가 깨지면, 옮긴 문단을 플랫폼 파일에서 직접 읽었거나 이 문서가 바꾸기로 한 문장을 고정했기 때문일 때만 고치고 대조표에 적는다. 다른 이유면 구현을 멈추고 돌려준다.

`superpowers` 폴더(6.7, HF-09)의 테스트는 다음과 같다.

| 파일 | 변경 |
|---|---|
| `tests/node/fixtures/static-references.mjs`, `tests/node/{superpowers,manifest,package-references,management-operations,upgrade-harness,consumer,visual-companion,all-targets,install}.test.mjs`, `tests/test_arc_policy.py`, `tests/test_claude_payload.py` | 옛 경로를 새 경로로 바꿈. 하위 폴더가 없다고 확인하던 곳은 정해진 13개 파일만 있다고 확인하도록 바꿈 |
| `tests/node/fixtures/rule-pins.json` | 원문 경로를 담은 pin의 경로만 바꿈 |
| `tests/test_harness_contract.py` | 링크 검사와 `role-flow.png` 검사가 `shared/skill/references/superpowers/*.md`도 읽게 함(이동 전과 같은 원문 6개를 계속 확인) |
| `tests/node/grok-install.test.mjs` | "run Configure again" 문장이 HF-07에서 공통 파일로 옮겨졌으므로 설치된 `coordination.md`와 `coordination-common.md`를 합친 본문에서 찾음 |
| `superpowers.test.mjs` | 추가: 정해지지 않은 파일과 플랫폼 폴더의 `superpowers/`를 거부 |
| `upgrade-harness.test.mjs` | 추가: 옛 위치의 13개 파일이 있는 설치본을 업그레이드하면 옛 파일이 사라지고 새 파일이 생김 |

관련 테스트는 `scripts/related-tests.mjs`로 바뀐 파일마다 찾는다.

## 9. 파일별 변경

| 파일 | 상태 |
|---|---|
| `src/runtime/{schema,cooperative-schema,target-preparation,cooperative,evaluate,git-evidence}.mts` | 변경(3.3) |
| `src/runtime/{assignment,gate}.mts` | 변경 없음(바뀐 `hasExactPlanningKinds`를 그대로 호출. 문서를 뺀 배정은 문서 커밋의 정확한 집합 비교가 막음. T-4가 통과하지 않으면 멈추고 돌려준다) |
| `src/runtime/{acceptance,verification}.mts` | 변경 없음(문서 수를 제한하지 않음) |
| `src/runtime/{role-routing,role-dispatch-store}.mts`, `src/mcp/tools.mts` | 변경 없음(`normalizePlanRef`가 이미 문서 16개까지 받음, `src/runtime/role-routing.mts:216-239`) |
| `src/runtime/{ui-evidence,ui-skills}.mts` | 변경 없음(화면 규칙은 이 단계의 대상이 아님) |
| `R/{planning,handoff,verification,coordination,commit,handoff-prep,git-recovery}-common.md`, `R/cooperative-cli.md` | 변경 |
| `R/arc-visual-companion-common.md` | 변경: 원문 경로만(6.7) |
| `R/limits-common.md`, `R/handoff-worktree.md` | 변경 없음(해당 항목 없음) |
| `P/{coordination,planning,handoff,handoff-prep,verification,worktree-creation}.md` | 변경 |
| `P/git-recovery.md` | 변경: claude 29행에 해당하는 문장만 공통으로 옮김 |
| `P/commit.md` | 변경: 자동 생성 구간만 |
| `P/{limits,arc-visual-companion}.md` | 변경 없음(해당 항목 없음) |
| `{claude,codex,gemini,grok}/agents/*.md` 24개 | 변경: 조각 표시만(바뀌는 policy 문장이 자동 생성 구간에 없음) |
| `lib/prompts/agent-fragments.json`, `lib/prompts/render.mjs` | 변경(항목 12, 17, 29, 6.7의 원문 경로) |
| `lib/policy/role-policy.json` | 변경: `git.orchestrator-accept-commit` 문장만 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경: 381행(L4 조건), 393행(여러 plan), 397행(저위험 Tester, 기존 실패 시점) |
| `{claude,codex,gemini,grok}/skill/SKILL.md` | 변경 없음(읽기 표와 역할 규칙이 그대로임) |
| `brainstorming`, `writing-plans`, `test-driven-development`, `writing-good-tests`, `visual-companion`, `builder-check-prompt` 원문과 스크립트, LICENSE, 출처 기록 | 위치만 이동(6.7). 바이트는 그대로 |
| `lib/installer/superpowers.mjs` | 변경(6.7) |
| 플랫폼 전역 지시 파일, `lib/installer/`의 나머지, `scripts/`, `package.json`, README, `docs/images/workflow-gates.svg` | 변경 없음(관련 문장 없음) |
| 과거 spec과 plan | 변경 없음(범위 밖) |
| `lib/runtime/`, `shared/skill/runtime/` | 직접 고치지 않음(Git이 추적하지 않는 빌드 결과). `node scripts/build.mjs`로 생성 |

자동 생성 구간은 직접 고치지 않고 `npm run update:role-policy`로 만든다.

## 10. 위험과 되돌리기

| 위험 | 대응 |
|---|---|
| 승인하지 않은 plan이 끼어듦 | 문서 수와 경로를 모두 비교. T-2 |
| 첫 plan stage를 잘못 찾아 다른 plan의 검토 기록을 씀 | 원래 checkout 경로로 비교. T-3 |
| 기존 실패 순서가 runtime에서 막힘 | 안내 문장을 바꾸기 전에 T-8을 먼저 실행. 4.3절에 따라 멈춤 |
| 공통화 중 규칙이 빠지거나 약해짐 | 6.4절 대조, rule pin, 의미 수정과 공통화를 다른 커밋으로 분리 |
| Codex 분량 초과 | 6.6절에 따라 멈추고 돌려줌 |
| 폴더를 옮긴 뒤 옛 경로가 남거나 역할이 원문을 찾지 못함 | 옛 경로 검색, 업그레이드 테스트, 역할 안내문 경로 테스트 |
| 새 버전 설치 뒤 진행 중 workflow 보류 | 진행 중인 작업이 없을 때 설치. 이 작업은 설치를 하지 않음 |

되돌리기는 task 커밋을 새 revert 커밋으로 되돌린다. 저장 기록은 변환하지 않는다. 여러 plan으로 시작한 workflow는 되돌린 버전에서 이어 가지 않고 현재 버전에서 끝낸다.

## 11. 구현 순서와 의존 관계

| 순서 | 내용 | 주요 파일 | 의존 |
|---|---|---|---|
| S1 | 여러 plan runtime과 T-1부터 T-7 | `src/runtime/` 6개, runtime 테스트, 해시 fixture | 없음 |
| S2 | 기존 실패 순서 재현 T-8. runtime 변경 없음 | `tests/node/runtime-workflow.integration.test.mjs` | S1(같은 테스트 파일) |
| S3 | 5절의 문장 변경, policy 문장, 조각 문장, 운영 문서 | `R/`, `P/`, `lib/policy/`, `lib/prompts/agent-fragments.json`, `docs/` | S1, S2 |
| S4 | 프롬프트 조각 공통화(항목 17) | `lib/prompts/`, agents 24개, `agent-fragments.test.mjs` | S3(같은 파일) |
| S5 | verification, commit, handoff, handoff-prep, git-recovery, worktree-creation 공통화 | 해당 `R/`, `P/`, 계약 테스트 | S3 |
| S6 | planning, coordination 공통화 | 해당 `R/`, `P/`, 계약 테스트 | S5(서로 링크하는 문단과 같은 테스트 파일) |
| S7 | `superpowers` 폴더 정리(6.7) | `shared/skill/references/superpowers/`, `lib/installer/superpowers.mjs`, 경로를 적은 지침과 테스트 | S6(같은 지침 파일) |
| S8 | 대조표 완성, 분량 측정, 생성물 최종 일치 확인 | fixtures, `MANIFEST.sha256` | S1–S7 |

`rendering-baseline.json`, `installed-layout-golden.json`, `MANIFEST.sha256`은 거의 모든 순서의 영향을 받으므로 S8에서 한 번 만든다. `rule-pins.json`을 바꾸는 작업은 순서대로 실행한다. 계획은 위 의존을 지키는 범위에서 S3을 나눌 수 있고, 파일과 빌드 결과가 겹치지 않는 작업은 동시에 실행할 수 있다.

## 12. 결정 기록

### 사용자 결정

| ID | 결정 | 버린 안과 이유 | 결과와 영향 |
|---|---|---|---|
| U-1 | 공통 절차와 분야별 안내서로 나누고 흐름 정리를 먼저 한다 | 한 번에 모두 변경: 확인할 범위가 커짐 | 분야 안내서는 다음 단계에서 따로 승인 |
| U-2 | 여러 plan을 한 커밋에 담도록 프로그램을 바꾼다 | plan 하나로 제한: 사용자가 원하지 않음 | runtime 5개 파일 변경 |
| U-3 | 기존 실패는 최종 Reviewer 전에 묻고, 같은 답으로 계획 변경까지 승인한다 | 완료 직전에 묻기: 검토가 끝난 뒤 다시 고치게 됨 | 답이 늦으면 최종 Reviewer가 기다림 |
| U-4 | 계획 없는 작업은 동작이 바뀌면 Tester와 Reviewer, 아니면 Reviewer가 다시 확인한다 | 재확인 여부를 그때마다 판단: 끝나는 조건이 불분명 | 5.4 |
| U-5 | `critical`, `high`는 완료를 막는다 | 모든 지적을 사용자 결정으로: 심각한 결함이 남을 수 있음 | 5.5 |
| U-6 | 같은 뜻의 문장만 공통화하고 34개 항목을 결론짓는다 | 비슷한 문장까지 통합: 플랫폼별 동작이 바뀜 | 6, 7 |
| U-7 | 최대 16개, plan B의 변경이 plan A의 커밋에 실릴 수 있음, 이전 버전으로 이어 가지 않음 | 새 필드와 기록 변환 추가: 변경과 위험이 커짐 | 3.1, 3.4, 3.5 |
| U-8 | 현재 checkout의 새 branch에서 작업한다 | worktree, 현재 branch | 저장 전에 branch 생성 |
| U-9 | `superpowers` 파일을 폴더 하나로 모은다 | 지금처럼 펼쳐 둠: 다른 두 스킬과 관리 방식이 다르고 파일이 흩어짐 | 6.7. 펼쳐 두기로 한 `2026-10-25-flat-superpowers-references-design.md`의 배치 결정을 대신함 |

### 중요한 작성자 판단

| ID | 판단과 이유 | 버린 안 | 영향 |
|---|---|---|---|
| A-1 | 승인 문서 수를 준비한 집합과 비교한다. 종류만 보면 추가 plan이 통과한다 | 종류만 비교 | 3.3 |
| A-2 | Planned의 이후 plan stage는 첫 stage와 같은 근거를 요구한다 | design 승인 참조를 새로 요구: 첫 plan보다 엄격해짐 | 3.3 |
| A-3 | 계획 변경 기록의 `affectedTaskIds`에 새 follow-up ID를 적는다. 빈 목록이면 새 task가 새 승인을 찾지 못한다 | 빈 목록, 생략 | 4.2 |
| A-4 | 같은 이름과 원인의 기존 실패는 다시 묻지 않는다 | recheck마다 다시 묻기 | 4.1 |
| A-5 | "follow-up task" 답을 "separate later task"로 부른다 | 이름 유지: cooperative follow-up과 혼동 | 5.2 |
| A-6 | 막는 지적은 고치거나, 승인받아 기준이나 범위를 바꿀 때만 풀린다. 등급은 Reviewer만 바꾼다 | Orchestrator가 등급 조정 | 5.5 |
| A-7 | 연결 문장이 없는 1,000바이트 미만 문단은 옮기지 않는다 | 모두 이동: 설치 분량이 늘어남 | 6.1 |
| A-8 | 34개 항목 밖의 같은 뜻 중복 D-1, D-2, D-3도 합친다. 원래 요청이 중복 조치를 포함하고 Codex 분량 여유가 필요하다 | 그대로 둠 | 6.3 |
| A-9 | 완료 보고는 목록만 한 곳에 두고, 상황별 문구는 그 규칙 옆에 둔다 | 문구까지 이동: 조건과 문구가 떨어짐 | 5.7 |
| A-10 | rule pin ID를 지우지 않는다. 다른 테스트가 ID로 찾는다 | 합쳐진 pin 삭제 | 8 |
| A-11 | Codex에 의미를 더하는 것은 승인된 세 문장(항목 15, 16)과 도입문 통일(항목 26)뿐이다 | 없는 문장을 모두 추가 | 6.5 |

### 구현자 관점 검토(Orchestrator)

검토 범위가 넓고 여러 부분이 같은 문서 집합 규칙을 쓰므로 builder check를 한 번 했다. 사용자에게 물을 것은 남지 않았다.

| ID | 판단과 이유 | 영향 |
|---|---|---|
| O-1 | 계획 밖 파일을 고칠 때 `scope` 기록도 넓힌다. 기록된 `scope`가 있으면 승인만으로는 배정이 보류된다 | 4.2, 5.2, T-8 |
| O-2 | runtime 빌드는 `node scripts/build.mjs`를 쓴다. `build:native`는 네이티브 모듈용이다 | 9 |
| O-3 | 조건으로 남아 있던 coordination과 git-recovery 문단의 위치를 네 플랫폼의 실제 연결 문장을 보고 정했다 | 6.2 |

### 승인 뒤 변경(v1 이후)

계획을 쓰면서 소스와 대조해 찾은 사실 오류를 고쳤다. 모두 승인된 범위 안이고 규칙 문안과 동작은 바뀌지 않는다.

| ID | 변경과 이유 | 영향 |
|---|---|---|
| O-4 | runtime 전체 해시를 고정한 `runtime-versions.test.mjs:11`이 목록에서 빠져 있어 더했다. 승인된 runtime 변경의 기계적 결과다 | 8 |
| O-5 | 명령으로 다시 만드는 파일은 `pinned-outputs.json`이 아니라 `rendering-baseline.json`이다 | 8, 11 |
| O-6 | 함께 바뀌는 rule pin 5개와 계약 테스트 두 곳, 역할 프롬프트의 변경 범위, coordination:32의 설명을 실제 소스에 맞췄다 | 6.5, 8, 9 |
| O-7 | 생성물은 마지막에 한 번 만들고, 겹치지 않는 작업의 동시 실행을 허용했다 | 11 |
| O-8 | `git-evidence.mts`를 변경 파일로 옮겼다. HF-01 구현 중 `documentInput`이 두 번째 plan을 거부하는 것이 확인되었고, 3.2절의 허용 사례에 필요하다. 사용자가 2026-12-27에 승인했다 | 3.3, 8, 9, 11 |
| O-9 | 5.6절의 저장 규칙과 반대로 읽히는 `R/planning-common.md:53,264`를 함께 고친다. HF-03 구현 중 확인되었다. 문장 위치를 직접 읽는 테스트 파일도 변경 목록에 더했다. 사용자가 2026-12-27에 승인했다 | 5.6, 8 |
| O-10 | 새 규칙과 어긋나는 `R/planning-common.md:46,334`와 `P/verification.md:54`의 문장을 함께 고친다. 5.2절의 문장이 붙는 문단 끝을 확인하는 `test-scope-contract.test.mjs`도 변경 목록에 더했다. HF-03과 HF-04에서 확인되었다. 사용자가 2026-12-27에 승인했다 | 5.3, 5.6, 5.7, 8 |
| O-11 | `superpowers` 폴더 정리를 더했다(U-9). 사용자가 2026-12-27에 승인했다. 수정 파일은 임시 복사본에서 옮겨 보고 실패한 테스트로 확인했다 | 1, 2, 6.6, 6.7, 8, 9, 10, 11 |
| O-12 | 진행 기록을 수락 전에 stage하는 새 순서에 맞춰 `Bridge commit window`의 시작 조건과 순서를 바꾼다. 최종 Reviewer의 지적 FR-1이다. 사용자가 2026-12-27에 수정을 승인했다 | 5.1 |

## 13. 열린 결정

없음.

## 변경 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| 1 | 2026-12-27 18:23 +0900 | initial | HF-01–HF-08 | 첫 승인 |
| 2 | 2026-12-27 18:31 +0900 | contract | HF-01 | `src/runtime/git-evidence.mts:62`가 두 번째 plan을 거부해 HF-01의 수정 파일에 추가 |
| 3 | 2026-12-27 19:05 +0900 | contract | HF-03, HF-06, HF-07 | 설계 저장 시점이 어긋난 두 문장을 고치고, 문장 위치를 확인하는 테스트 파일을 수정 범위에 추가 |
| 4 | 2026-12-27 19:46 +0900 | contract | HF-04 | 설계 5.2절의 새 문장이 붙는 문단 끝을 확인하는 테스트 파일을 수정 범위에 추가하고, 새 규칙과 어긋나는 문장 세 개를 고침 |
| 5 | 2026-12-27 19:55 +0900 | scope | HF-08, HF-09 | `superpowers` 파일을 한 폴더로 모으는 HF-09를 더하고, HF-08이 그 결과를 반영하도록 함 |
| 6 | 2026-12-27 20:52 +0900 | contract | HF-06 | 항목 20에서 `git-recovery-common.md`에 넣을 링크 문장을 정하고, 빠진 링크를 새 Implementer가 고치도록 함 |
| 7 | 2026-12-27 21:10 +0900 | contract | HF-07 | 공통 파일로 옮긴 문단을 읽는 `test-scope-contract.test.mjs`를 수정 파일에 더하고, `test_claude_payload.py`의 문구 예외를 지우지 않고 공통 파일로 옮김. 사용자가 맡긴 개정 승인에 따라 Orchestrator가 승인함 |
| 8 | 2026-12-27 21:22 +0900 | contract | HF-07, HF-09 | `composite-instructions.test.mjs`가 이름 매핑을 `### Execution mode` 절 안에서 확인하도록 정하고, 옛 경로를 쓰는 `all-targets`, `install` 테스트를 HF-09 수정 파일에 추가. 사용자가 맡긴 개정 승인에 따라 Orchestrator가 승인함 |
| 9 | 2026-12-27 22:06 +0900 | contract | HF-09 | 상대 경로의 기준 폴더를 적은 두 문장을 새 폴더로 바꾸고, `test_harness_contract.py`가 옮긴 원문을 계속 확인하게 하며, HF-07이 옮긴 문장을 찾는 `grok-install` 테스트의 위치를 맞춤. 사용자가 맡긴 개정 승인에 따라 Orchestrator가 승인함 |
| 10 | 2026-12-27 23:36 +0900 | contract | HF-10 | 최종 Reviewer 지적 FR-1에 따라, bridge 작업이 실행 중일 때 진행 기록과 stage 전에 기다리도록 문장 세 곳을 고치는 HF-10을 추가. 사용자가 승인함 |
