# Full regression 사용자 결정 게이트 설계

상태: 사용자 승인 v1 (2026-12-13), v2 승인 (2026-12-14, §11), v3 승인 (2026-12-14, §12), v4 승인 (2026-12-14, §13)  
작성일: 2026-12-13  
난이도: Scoped (plan 생략: 단일 변경 단위, 의존 단계 없음, 검증 경로 하나), 위험도 significant (공유 역할·행동 계약)  
저장소: `/Users/yunho/Desktop/project/arc`  
실행 대상: 기존 브랜치 `feat/model-catalog-2026-12` (현재 checkout, 새 브랜치 없음), 기준(base) `6756eaaa`  
참고: `26b3ef0e..6756eaaa` 사이 변경은 `lib/models/*.json`, `tests/node/*`, `docs/superpowers/specs/2026-12-13-model-catalog-refresh-design.md`, `MANIFEST.sha256`뿐이며, 이 설계가 바꾸는 정책·reference·profile 파일은 두 커밋에서 동일하다.

## 1. 배경과 목표

사건(2026-12-13): plan 없는 Scoped 작업에서 Architect가 설계 필수 검사에 `npm test`(full regression)를 넣었고, Orchestrator는 사용자에게 묻지 않고 설계를 승인받아 final-mode Tester로 실행했다.

원인:
1. 문서 승인을 full regression 승인에서 제외하는 문장(RP-1004)이 spec과 plan만 다루고 design을 다루지 않는다.
2. Architect 프로필에는 full regression을 넣지 말라는 규칙이 없다(Planner에만 RP-991).
3. final mode, full regression, 질문 규칙이 plan 작업에만 적용된다는 문장이 없어 plan 없는 작업에도 final-mode Tester가 배정될 수 있었다.

목표:
- G1: Orchestrator·Architect·Planner는 full regression을 스스로 결정하지 않고, 어떤 design·spec·plan·task-mode brief에도 필수 검사나 수용 기준으로 넣지 않는다. 결정은 사용자만 한다.
- G2: plan 작업만 final-mode Tester 배정 직전에 질문한다. plan 없는 작업(Direct, Small, Scoped)은 질문하지 않고, 원래 요청이 full regression을 명시한 경우에만 한 번 실행한다.
- Full Auto 의미는 plan 작업에서 그대로 유지한다.

범위 밖: role-policy 규칙 변경, 플랫폼별 reference 본문 변경, plan 작업의 질문 내용·시점 변경(RP-978~RP-981), shard 규칙 변경.

## 2. 결정 목록

| ID | 분류 | 내용 | 근거 |
|---|---|---|---|
| D1 | 사용자 결정 | 세 역할은 full regression을 결정하거나 문서·검사에 넣지 않는다. 초안에 있으면 Orchestrator가 리뷰에서 제거한다. | 2026-12-13 사용자 |
| D2 | 사용자 결정 | 질문은 plan 작업만 한다. plan 없는 작업은 질문하지 않는다. | 2026-12-13 사용자 ("plan 작업만") |
| D3 | 사용자 결정 | Full Auto 의미는 plan 작업에서 유지한다. | 2026-12-13 사용자 |
| D4 | 사용자 결정 | 대상은 기존 브랜치 `feat/model-catalog-2026-12`, base `6756eaaa`, 새 브랜치 없음. | 2026-12-13 사용자 |
| D5 | 사용자 결정 (Q1) | plan 없는 작업의 원래 요청이 full regression을 명시하면 예외로 한 번 실행한다. | 2026-12-13 사용자 ("예외로 실행") |
| D6 | 사용자 결정 (A1) | final mode 전 사용자가 스스로 보낸 명시 승인(RP-869)은 계속 승인으로 인정한다. 에이전트 판단과 문서 승인은 승인이 아니다. | 2026-12-13 사용자 ("사전 승인 인정 유지") |
| A2–A9 | 작성자 판단 | §8 | — |

## 3. D5 실행 방식 (Orchestrator 정리)

plan 없는 작업에서 원래 요청이 full regression을 명시한 경우:
- 그 요청이 승인이며 Orchestrator는 질문하지 않는다.
- task-mode 검사와 재검사가 끝난 뒤, 수용 전에 새 Tester 하나를 `mode: final`로 배정해 그 full regression만 검증된 HEAD에서 한 번 실행한다. task-mode 관련 테스트를 다시 돌리지 않으며 substitute check와 final behavior check도 하지 않는다.
- full regression baseline은 실행하지 않는다. 실패는 **Baseline**의 정적 base 검사로 분류한다.
- 명시 요청이 없으면 실행하지 않고, 완료 보고에 `full regression not run (work without a plan)`을 적는다.

## 4. 정책 문구 변경

모든 플랫폼(claude/codex/gemini/grok)의 `skill/references/verification.md`와 `planning.md`는 공통 파일을 "Shared text for this section" 링크로 가져온다. 공통 파일만 고치면 4개 플랫폼에 반영된다. 프로필 문구는 `lib/prompts/agent-fragments.json`의 fragment로 렌더링된다.

### V1. `shared/skill/references/verification-common.md` **Final mode** 문단

첫 문장(RP-409) 바로 뒤에 추가(RP-1008):
> Final mode applies only to plan work; work without a plan (Direct, Small and Scoped) uses only `mode: task` Testers, except the single full regression run under **Approved full regression** below.

고정 인접쌍 RP-971+RP-995, RP-416+RP-1003은 건드리지 않는다.

### V2. 같은 파일 **Approved full regression** 문단

첫 문장(RP-565) 바로 뒤에 세 문장 추가:
- RP-1009:
  > The question below and the full regression baseline apply only to plan work: for work without a plan Orchestrator never asks whether to run full regression and never runs a full regression baseline.
- RP-1010:
  > When the original request for work without a plan explicitly asks for full regression, that request is its approval: after the task-mode checks and rechecks conclude and before acceptance, Orchestrator assigns one fresh `mode: final` Tester that runs only that full regression once at the verified HEAD, and its failures follow the static base check under **Baseline** below; without such a request the work runs no full regression and the completion report states "full regression not run (work without a plan)".
- RP-1011:
  > Full regression, meaning the project's whole test suite (for example `npm test`) or any command that runs it, is decided only by the user under this paragraph: Orchestrator, Architect and Planner never decide it on their own and never name it as a required check, verification step or acceptance criterion in a design, spec, plan or task-mode brief, and Orchestrator removes such an item in its review.

RP-1004 일부 수정:
- 이전: `approving a spec or plan that mentions full regression is not such an approval unless the approval message itself approves full regression`
- 이후: `approving a design, spec or plan that mentions full regression is not such an approval unless the approval message itself approves full regression`

변경 없음: RP-869, RP-978~RP-981, RP-905. 인접쌍 RP-869+RP-1004, RP-979+RP-1000+RP-980, 문단 끝 RP-981+RP-905를 유지한다.

### P1. `shared/skill/references/planning-common.md` §Top-level plan tasks, RP-989

- 이전:
  > Unless the user's request explicitly asks for full regression, the plan names no full regression command and states that Orchestrator asks the user whether to run full regression before the final-mode Tester is assigned; Orchestrator's plan review returns a plan that adds full regression without that request.
- 이후:
  > The plan names no full regression command, check or criterion in any section, even when the user's request explicitly asks for full regression; its final verification section states that Orchestrator asks the user whether to run full regression before the final-mode Tester is assigned, or cites the quoted explicit request or refusal already recorded as the workflow's decision, and Orchestrator removes any full regression item from the plan in its review.

### P2. 같은 파일 §Drafting preparation 리뷰 체크리스트

`For plans, verify that each task's required checks follow [Top-level plan tasks](#top-level-plan-tasks).` 바로 뒤에 추가(RP-1012):
> For every design, spec and plan, verify that no section names full regression as a required check, verification step or acceptance criterion under [Approved full regression](verification.md#test-scope-and-result-comparison), and remove any such item before requesting approval.

189행("Full regression is never a required task check…")은 변경하지 않는다.

### F1. `lib/prompts/agent-fragments.json` `planner.task-shape`, RP-991

- 이전:
  > Unless the user explicitly requested full regression, list no full regression command and state that Orchestrator asks the user about full regression before the final-mode Tester is assigned.
- 이후:
  > List no full regression command, check or criterion, even when the user explicitly requested full regression; state that Orchestrator asks the user about full regression before the final-mode Tester is assigned, or cite the user's recorded explicit request or refusal.

### F2. 같은 파일 `architect.workflow-contract`

끝에 bullet 추가(RP-1013, doc `agent:architect`):
> - Designs and specs list only related tests and check scripts as checks. NEVER name full regression, meaning the project's whole test suite (for example `npm test`), as a required check, verification step or acceptance criterion, and DO NOT decide whether it runs; the user decides it for plan work at Orchestrator's question before the final-mode Tester, and work without a plan runs it only when the original request explicitly asks for it.

네 플랫폼의 architect 프로필이 이 fragment를 사용한다. Planner 전용 pin RP-990/RP-991과 문구가 달라 기존 assert와 충돌하지 않는다.

## 5. 파일·계약별 변경 여부

| 파일/계약 | 변경 | 사유 |
|---|---|---|
| `shared/skill/references/verification-common.md` | 변경 | V1, V2 |
| `shared/skill/references/planning-common.md` | 변경 | P1, P2 |
| `lib/prompts/agent-fragments.json` | 변경 | F1, F2 |
| `tests/node/fixtures/rule-pins.json` | 변경 | RP-989, RP-991, RP-1004 text 갱신과 origin에 이 설계 경로 추가. RP-499(planner `task-shape` 전체 pin) 안의 이전 RP-991 문장도 F1 새 문장으로 교체(구현 중 발견된 연동 누락, 2026-12-13 Orchestrator 정정). RP-1008~RP-1013 신규(RP-1010 approval, 나머지 role-boundary; 4개 플랫폼) |
| `tests/node/test-scope-contract.test.mjs` | 변경 | 새 test 1개: 새 pin이 플랫폼별 유효 문서에 정확히 1회, RP-1013은 architect 프로필에 1회이고 planner·tester에 없음, 이전 문구 3개가 소스와 유효 문서에 없음. 기존 test 이름 유지, pin은 ID로만 참조 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 설치된 common 2개와 architect·planner 프로필 해시. `computeInstalledLayout`으로 6756eaaa 위에서 재계산하고 이 작업 항목만 바뀌었는지 diff 확인 |
| `MANIFEST.sha256` | 변경 | `node scripts/update-manifest.mjs`로 재생성, 이 작업 항목만 변경 |
| `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json`, 각 managed section | 변경 없음 | 규칙 텍스트에 충돌 없음 (A3) |
| `*/skill/references/{verification,planning,handoff,handoff-prep}.md` | 변경 없음 | 공통 파일 링크로 반영. Full Auto 행(RP-992)과 handoff-prep(RP-993) 유지 |
| `*/skill/SKILL.md` | 변경 없음 | mode 필드 규칙과 충돌 없음 |
| `*/agents/arc-architect.md`, `arc-planner.md` 템플릿 본문 | 변경 없음 | fragment placeholder로 반영 |
| `tests/installer-parity.json`, `scripts/check-installer-parity.mjs` | 변경 없음 | test 이름 불변 |
| `tests/node/fixtures/instruction-contracts.json` | 변경 없음 | 관련 참조 없음 (grep 0건) |
| `docs/harness-operation*.md` | 변경 없음 | full regression 언급 없음 (grep 0건) |
| 이 설계 문서 | 신규 | 승인 근거, 구현 커밋에 포함 |

재생성 순서(Implementer): `node scripts/update-manifest.mjs` → golden 해시 재계산(`tests/node/fixtures/installed-layout.mjs`의 `computeInstalledLayout`, `build/native` 필요) → `node scripts/update-role-policy.mjs --check`(변경 없음 확인). MANIFEST와 golden은 6756eaaa 내용을 기준으로 재생성하며 diff에는 이 작업 항목만 남아야 한다.

## 6. 완료 기준

- C1: 4개 플랫폼 유효 verification 문서의 Final mode 문단에 RP-1008이 RP-409 바로 뒤에 1회 있다.
- C2: Approved full regression 문단에 RP-1009~RP-1011이 각 1회 있고 RP-1004는 "design, spec or plan"을 포함한다. 기존 인접·끝 조건이 유지된다.
- C3: 유효 planning 문서에 새 RP-989와 RP-1012가 각 1회 있고 이전 RP-989 문구는 없다.
- C4: 렌더된 planner 프로필에 새 RP-991이 1회, architect 프로필에 RP-1013이 1회 있다(4개 플랫폼). architect·tester에 RP-990/RP-991이 없고 planner·tester에 RP-1013이 없다.
- C5: 이전 문구 3개가 fragment 소스, 공통 reference, 유효 문서에 없다.
- C6: RP-869, RP-978~RP-981, RP-905, RP-992, RP-993, role-policy 소스와 생성물이 변경되지 않았고 `update-role-policy --check`가 통과한다.
- C7: `MANIFEST.sha256`은 이 작업 항목만, golden은 이 작업 항목(48개 키)과 사용자 승인(2026-12-14)으로 추가한 기존 불일치 정정(superpowers 참조 7개 파일 × 16개 조합 = 112개 키, `2a8e9fe3`에서 누락)만 갱신되었고 관련 test와 check가 통과한다.
- C8: 플랫폼별 reference 본문과 SKILL.md에 diff가 없다.

## 7. 필수 검사 (task mode: 관련 테스트와 검사 스크립트만)

- `node --test --test-reporter=tap` 한 번의 foreground 명령으로 관련 테스트 실행(`tests/node/run-suites.mjs`의 serial 목록 파일은 별도 concurrency 1 명령):
  - `tests/node/test-scope-contract.test.mjs`: 수정된 계약 test
  - `tests/node/rule-pins.test.mjs`: pin fixture, 공통 문서, fragment를 데이터로 읽음
  - `tests/node/agent-fragments.test.mjs`, `tests/node/run-mode-contract.test.mjs`: fragment 레지스트리를 읽음
  - `tests/node/role-policy.test.mjs`, `tests/node/composite-instructions.test.mjs`, `tests/node/global-config.test.mjs`: `rule-pins.json`을 import
  - `tests/node/instruction-language.test.mjs`: common 문서를 참조
  - `tests/node/installed-layout-golden.test.mjs`: 바뀐 파일의 설치 해시를 비교(`build/native` 필요, 없으면 environment block)
- 검사 스크립트: `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`
- Tester는 관련 테스트 세 범주 안에서만 항목을 추가할 수 있고 사유를 적는다.
- full regression은 포함하지 않는다. 이 작업은 plan 없는 작업이고 원래 요청이 full regression을 명시하지 않았다.

## 8. 작성자 판단

- A2: plan 작업에서 원래 요청이 명시적으로 요구해도 plan에 명령을 적지 않고 기록된 결정만 인용한다. 명령 집합은 Orchestrator가 final mode 전에 읽기 전용으로 찾는다(RP-904).
- A3: `role-policy.json`은 변경하지 않는다. 공통 reference와 fragment로 강제하며 managed section 재생성이 필요 없다.
- A4: full regression은 전체 suite를 돌리는 모든 명령으로 정의한다(`npm test` 포함).
- A5: RP-989, RP-991, RP-1004는 ID를 유지하고 text를 갱신한다. 새 pin은 RP-1008~RP-1013(현재 최댓값 RP-1007).
- A6: RP-1004에 design을 추가해 사건의 직접 원인을 막는다.
- A7: 금지 목록에 task-mode brief를 넣는다(RP-404와 같은 방향).
- A8: 새 test만 추가하고 기존 test 이름은 바꾸지 않는다.
- A9: 새 문장은 고정 인접쌍 사이를 피해 배치한다(V1은 RP-409 뒤, V2는 RP-565 뒤).

## 9. 수준: Scoped

- 하나의 변경 단위다. 정책, fragment, pin, test, manifest, golden은 떼어 낼 수 없는 계약이다.
- 의존 단계가 없고 재생성은 같은 단위 안의 기계적 작업이다. 검증 경로가 하나다(§7).
- 위험도 significant(공유 역할·행동 계약): Implementer → task-mode Tester → Reviewer → 수용.

## 10. 위험

- R1: golden 해시 수동 갱신 오류. golden test와 "이 작업 키만 변경" diff로 막는다.
- R2: plan 없는 작업은 final-mode substitute check와 final behavior check를 쓰지 않는다. significant no-plan 작업은 관련 테스트와 Reviewer에 의존한다.
- R3: 진행 중 workflow의 기존 기록 결정은 RP-869·RP-1000에 따라 그대로 유효하다.
- R4: pin 문구가 다른 test 파일에 중복되면 `rule pin texts appear in no other test file` 검사가 실패한다. ID로만 참조한다.
- R5: 새 문장은 기존 표현 "work without a plan"으로 통일한다.
- R6: 같은 브랜치에 model catalog 커밋이 있다. 이 작업의 커밋과 Reviewer diff는 base `6756eaaa`부터만 대상으로 하고, MANIFEST와 golden에 이전 작업분이 섞이지 않았는지 확인한다.

## 11. 개정 v2 (Reviewer 지적 반영, 사용자 승인 2026-12-14)

§3, §4 V2, §6과 충돌하는 부분은 이 절이 우선한다.

### 추가 결정

| ID | 분류 | 내용 | 근거 |
|---|---|---|---|
| D7 | 사용자 결정 | plan 없는 작업에서 수용 전에 사용자가 직접 보낸 명시 요청도 원래 요청과 같이 예외 실행의 근거로 인정한다. 에이전트 판단과 문서 승인은 인정하지 않는다. | 2026-12-14 사용자 ("작업 중 요청도 인정") |
| D8 | 사용자 결정 | Reviewer 지적 F1~F6, N1을 아래대로 반영한다. | 2026-12-14 사용자 ("제안대로 수정") |

### 문구 변경 (v1 대비)

- **RP-565 (F4):** `and the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below.` → `and for plan work the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below and the single Tester for work without a plan below.`
- **RP-1010 (F1, F3, D7) 교체:**
  > When the original request for work without a plan, or the user's own explicit message before its acceptance, asks for full regression, that request is its approval: after the task-mode checks and rechecks conclude and before acceptance, Orchestrator assigns one fresh `mode: final` Tester that runs only that full regression once on the working tree those checks verified (HEAD plus uncommitted changes), records `git status --porcelain` at start and end instead of requiring a clean state, and classifies failures with the task Tester form of the static check under **Baseline** below; its brief cites only the quoted request, the command set and the related tests that set does not collect, and the other final-mode brief inputs do not apply.
- **RP-1014 (F2) 신규, RP-1010 바로 뒤:**
  > For work without a plan, a new failure from that run goes to the Implementer and a `mode: task` recheck of the failing tests and the related tests of the re-changed files without rerunning full regression, a required Reviewer starts only after that Tester's work concludes, and without such a request the work runs no full regression and the completion report states "full regression not run (work without a plan)".
- **RP-1011 (F5):** `never decide it on their own and never name it` → `never decide it on their own, except the Full Auto decision not to run it below, and never name it`
- **F4 한정어:** 같은 문단 `Approval is valid only for that workflow and runs at the verified HEAD at which final mode starts.` → `For plan work, approval is valid only for that workflow and runs at the verified HEAD at which final mode starts.` / **Full regression baseline** 첫 문장 `When the user approves full regression for a workflow,` → `When the user approves full regression for a plan workflow,`
- **RP-1008 (F2 정합):** `except the single full regression run under **Approved full regression** below.` 유지 (변경 없음).
- 위 문장이 pin이면 해당 pin text를 갱신하고 origin에 이 설계 경로를 추가한다. 새 pin RP-1014(category approval, 4개 플랫폼).

### 테스트 보강 (F6, N1)

- 퇴역 문구 검사를 핵심 앞 절로 줄인다: `Unless the user's request explicitly asks for full regression`, `Unless the user explicitly requested full regression`, `approving a spec or plan that mentions full regression`.
- RP-1012는 앞 문장 `For plans, verify that each task's required checks follow [Top-level plan tasks](#top-level-plan-tasks).`와 붙은 쌍으로 확인한다.
- RP-1014가 RP-1010 바로 뒤에 있는지 확인한다.
- RP-499 origin에 이 설계 경로를 추가한다.

### 완료 기준 추가

- C9: RP-565, RP-1010, RP-1011, RP-1014, F4 한정어 두 곳이 위 문구와 정확히 일치하고 4개 플랫폼 유효 문서에 각 1회 있다. RP-1014는 RP-1010 바로 뒤에 있다.
- C10: 새 test가 RP-1012 인접쌍, RP-1014 위치, 축약한 퇴역 앞 절 부재를 검사하고, RP-499 origin에 이 설계 경로가 있다.
- C7 재확인: MANIFEST는 이 작업 소스 키만, golden은 이 작업 키와 승인된 112개 키만 바뀐다(키 수는 재계산 결과로 보고).

### 검사

§7과 같다(관련 테스트와 검사 스크립트만, full regression 없음).

### 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-13 | 초기 승인 | 전체 | — |
| v1.1 | 2026-12-13 | Orchestrator 정정 | rule-pins | RP-499 연동 누락 |
| v1.2 | 2026-12-14 | 사용자 승인 | golden | 기존 불일치 112개 키 포함 (C7) |
| v2 | 2026-12-14 | 사용자 승인 | 정책 문구·테스트 | Reviewer F1~F6, N1 반영, D7 추가 |
| v3 | 2026-12-14 | 사용자 승인 | 정책 문구·테스트 | Reviewer 재검토 B1·B2·N1·N2: plan 없는 작업 예외 제거 (§12) |
| v4 | 2026-12-14 | 사용자 승인 | 정책 문구·테스트 | Reviewer v3 NB1: Baseline mode full suite 절 제거 (§13) |

## 12. 개정 v3 (예외 제거, 사용자 승인 2026-12-14)

§3, §4 V1·V2, §11과 충돌하는 부분은 이 절이 우선한다.

### 결정

| ID | 분류 | 내용 | 근거 |
|---|---|---|---|
| D9 | 사용자 결정 | plan 없는 작업은 full regression을 전혀 실행하지 않는다. 원래 요청이나 작업 중 메시지가 명시적으로 요청해도 실행하지 않고, 실행하지 않는다는 사실과 plan 작업으로 재분류를 요청할 수 있음을 알린다. D5와 D7은 폐기한다. | 2026-12-14 사용자 ("예외 제거로 단순화") |

v2 재검토의 B1(Tester 프로필·handoff-prep), B2(re-changed files), N1(RP-1013과 D7), N2(한정어)는 예외가 없어져 해소되며, Tester fragment와 handoff-prep은 계속 변경하지 않는다.

### 최종 문구 (verification-common.md **Approved full regression** 문단, 문단 시작 순서 RP-565 → RP-1009 → RP-1010 → RP-1011)

- **RP-565:** `**Approved full regression** requires explicit user approval, and for plan work the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below.`
- **RP-1009:** `Full regression applies only to plan work: work without a plan never runs full regression or a full regression baseline, and Orchestrator never asks the question below for it.`
- **RP-1010 (교체):** `When the original request for work without a plan, or the user's own message during that work, explicitly asks for full regression, Orchestrator replies that work without a plan runs no full regression and that the user may ask to reclassify the work as plan work under the existing level-change rules, and the completion report states "full regression not run (work without a plan)".`
- **RP-1014:** 삭제 (pin도 삭제).
- **RP-1011:** v2 문구 유지 (Full Auto 예외 포함).
- **RP-1008 (Final mode 문단):** `Final mode applies only to plan work; work without a plan (Direct, Small and Scoped) uses only `mode: task` Testers.`
- **F4 한정어 유지:** `For plan work, approval is valid only for that workflow ...`, Full regression baseline `When the user approves full regression for a plan workflow,`.
- **N2 정리, 한정어 추가:** `An approval given before final mode starts, for example during planning or execution, ...` → `For plan work, an approval given before final mode starts, for example during planning or execution, ...` / `In every run mode, an explicit user request for full regression in the original request, ...` → `For plan work, in every run mode, an explicit user request for full regression in the original request, ...` (해당 문장이 pin이면 pin text 갱신, 고정 인접쌍 유지).
- **RP-1013 (Architect fragment):** 끝부분을 `...; the user decides it for plan work at Orchestrator's question before the final-mode Tester, and work without a plan runs none.`로 한다.

### 테스트

- RP-1014 관련 pin과 검사를 제거하고, 문단 시작 순서 RP-565 → RP-1009 → RP-1010 → RP-1011을 검사한다.
- 예외 문구 부재 검사를 추가한다: `one fresh \`mode: final\` Tester that runs only that full regression`, `or the user's own explicit message before its acceptance`, `the single Tester for work without a plan`.
- RP-1012 인접쌍, 퇴역 앞 절 부재, RP-499 origin 검사는 유지한다.

### 완료 기준 (C9, C10 대체)

- C9': 위 최종 문구가 4개 플랫폼 유효 문서와 렌더된 architect 프로필에 정확히 1회씩 있고, 문단 시작 순서가 맞으며, RP-1014와 예외 문구 세 개가 소스·유효 문서·pin에 없다.
- C10': 새 테스트가 C9'의 순서와 부재를 검사하고 문구 회귀 시 실패한다.
- C7: MANIFEST는 이 작업 소스 키만, golden은 이 작업 키와 승인된 112개 키만 바뀐다.
- Tester fragment(`tester.*`)와 `*/skill/references/handoff-prep.md`는 diff가 없다.
- C6 갱신: RP-869는 위 N2 한정어(`For plan work,`)만 바뀌는 것이 승인된 변경이다. 나머지 지정 pin(RP-978~RP-981, RP-905, RP-992, RP-993)과 role-policy 소스·생성물, 플랫폼별 `claude|codex|gemini|grok/skill/**`·`*/agents/*.md`는 변경되지 않는다(`shared/skill/references/` 공통 문서 2개는 변경 대상).

### 검사

§7과 같다 (관련 테스트와 검사 스크립트만, full regression 없음).

## 13. 개정 v4 (Baseline mode 정리, 사용자 승인 2026-12-14)

### 결정

| ID | 분류 | 내용 | 근거 |
|---|---|---|---|
| D10 | 사용자 결정 | v3 최종 리뷰 NB1 반영: Baseline mode의 plan step은 full suite를 실행하지 않는다. base에서 full suite 실행은 **Full regression baseline**만 담당한다. | 2026-12-14 사용자 ("이번에 함께 수정") |

### 문구 변경 (`shared/skill/references/verification-common.md` **Baseline mode** 문단)

- 이전: `The baseline Tester runs only those commands in the base worktree; it runs a full suite only when the plan step names that suite and the user separately approved full regression for that workflow, and plan approval alone does not authorize one; it records ...`
- 이후: `The baseline Tester runs only those commands in the base worktree and never a full suite, which only **Full regression baseline** below runs at the base; it records ...` (뒷부분 `it records \`git status --porcelain\` there at start and end, ...`는 그대로)
- 해당 pin(현재 이전 문구를 고정한 pin) text를 새 문장으로 갱신하고 origin에 이 설계 경로를 추가한다.

### 테스트

- 퇴역 문구 부재 검사에 `it runs a full suite only when the plan step names that suite`를 추가한다.

### 완료 기준

- C11: 새 Baseline mode 문장이 4개 플랫폼 유효 문서에 1회 있고 이전 절은 소스·유효 문서·pin에 없다. 고정 인접·끝 조건은 유지된다.
- C7 재확인: MANIFEST는 이 작업 소스 키만, golden은 이 작업 키와 승인된 112개 키만 바뀐다.
- §12의 나머지 기준은 그대로 유지한다.

### 검사

§7과 같다 (관련 테스트와 검사 스크립트만, full regression 없음).
