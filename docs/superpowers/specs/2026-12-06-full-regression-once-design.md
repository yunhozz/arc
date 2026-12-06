# 전체 회귀 단일 결정·다중 파일 명령 timeout 금지·Full Auto 질문 대체 설계

- 작성: Architect 초안, Orchestrator 저장
- 상태: v3 승인(2026-12-06, 최종 Reviewer F2 수정). v2 승인(2026-12-06, 사용자 결정과 Q1~Q3 답 반영)
- 깊이: Planned(L5). 공유 reference, Tester fragment, 4개 플랫폼 문서, rule pin과 계약 테스트, 파생 manifest·golden이 함께 바뀜
- 기준: worktree `.claude/worktrees/configure-diagram-tiers`, 브랜치 `feat/configure-diagram-tiers`, HEAD `a4d376c0`
- 선행 문서: `docs/superpowers/specs/2026-12-06-final-tester-scope-design.md`(v6), `docs/superpowers/plans/2026-12-06-final-tester-scope.md`

## 배경

- **Command execution**(RP-940)은 runner에 per-test 또는 per-file timeout 옵션이 있으면 모든 명령의 brief에 그 옵션을 넣으라고 요구한다.
  - 실제로 병렬 부하에서 Node `--test-timeout`이 파일 단위에도 걸렸고, 전체 회귀 중 파일 7개가 120초 만에 통째로 취소됐다.
  - Node는 파일마다 하나의 테스트로 다루므로, 순차 실행에서도 같은 일이 생길 수 있다.
- v6의 전체 회귀 승인은 HEAD가 바뀌면 만료된다(RP-569). 그 뒤에는 이렇게 동작한다.
  - 이후 final-mode 배정 때마다 다시 묻는다(RP-997).
  - 배정 뒤에 받은 승인은 fresh final Tester로 보낸다(RP-998).
  - 만료된 승인이 Undeterminable 항목을 해소했다면 Full Auto에서도 사용자에게 묻는다(RP-999, RP-981 예외, RP-992 행 예외).
  - 그래서 final 검증 중에 수정 커밋이 생기면 질문과 재실행이 반복될 수 있다.
- 사용자와 확인한 근거:
  - 최종 Reviewer가 시작된 뒤에는 Reviewer 지적이 Implementer ↔ Reviewer 사이에서만 반복된다.
  - 수정은 지적이 해결될 때까지 커밋하지 않는다.
  - 따라서 final 검증이 끝난 뒤 Reviewer가 시작하기 전까지 HEAD가 바뀌는 경우는 final 검증 중 수정 커밋뿐이다. 이 수정 커밋에는 고정된 recheck 범위가 따로 있다.

## 사용자 결정 (2026-12-06, 확정)

- **U1. timeout:** per-test 또는 per-file timeout 옵션(예: Node `--test-timeout`)은 테스트 파일 하나를 실행하는 명령에만 둔다. 단일 파일 격리 재실행이 그 예다.
  - brief는 전체 회귀 명령에도, 여러 테스트 파일을 실행하는 모든 명령에도 이 옵션을 넣지 않는다. 병렬이든 순차든 마찬가지다.
  - 이런 명령은 no-progress limit과 명령당 시간 한도만 적용받는다.
- **U2. 전체 회귀는 한 번만 결정:** Orchestrator는 final-mode Tester를 배정하기 전에 전체 회귀를 실행할지 사용자에게 한 번 묻는다. 그 답은 워크플로 전체에 적용된다.
  - 거절하면 다시 묻지 않는다.
  - 승인하면 final mode를 시작하는 HEAD에서 그 final-mode Tester 배정 안에서 한 번 실행한다.
  - final 검증 중 수정 커밋이 생겨도 승인은 만료되지 않고, 다시 묻지 않는다. final-mode recheck는 recheck 범위만 실행한다.
  - final mode 이전(planning이나 execution 중)에 받은 승인도 이 한 번의 결정으로 치고, final mode를 시작하는 HEAD에서 실행한다.
  - Undeterminable scope 선택지 (i) "approve full regression"은 없앤다.
- **U3. Full Auto는 질문만 대신한다(Q1=b):** Full Auto에서는 질문하지 않는다.
  - 사용자가 원래 요청에서 전체 회귀를 명시했거나, final mode 이전에 명시적으로 승인했다면 그 기록이 워크플로의 결정이다. U2에 따라 final mode 시작 HEAD에서 한 번 실행한다.
  - 그런 기록이 없으면 `auto-decided (Full Auto)`로 실행하지 않는다고 기록한다.
  - RP-981의 v6 예외와 RP-992 행의 예외(`re-asking an expired approval that resolved an Undeterminable scope item → user`)는 없앤다.
  - Undeterminable의 CI 대체와 unverified 처분은 Full Auto에서도 사용자가 결정한다. `[approval.run-mode]`는 바뀌지 않는다. 사용자가 직접 한 요청이나 승인은 자동 결정이 아니므로 이 규칙의 대상이 아니다.
- **U4. 이후 사용자가 직접 지시하는 경우(Q3):** U2의 "다시 묻지 않음"은 Orchestrator가 질문하지 않는다는 뜻일 뿐이다.
  - 거절했거나 Full Auto가 자동 결정한 뒤에 사용자가 스스로 전체 회귀를 지시하면, 기존의 새 지시·범위 변경 규칙으로 처리한다.
  - 이 설계는 이를 막거나 허용하는 문장을 추가하지 않는다.

## 접근 방식

- **A (채택):** 위 결정을 기존 문단 안에서 고친다.
  - RP-940의 적용 범위를 단일 파일 명령으로 좁히고, 바로 뒤에 금지 문장(신규 RP-1001)을 둔다.
  - 만료·재질문·배정 후 승인 규칙(RP-569 후반, RP-997, RP-998, RP-999)은 지운다. 대신 "결정은 워크플로 전체에 적용된다"는 한 문장(신규 RP-1000)을 RP-979 바로 뒤에 둔다.
  - 런타임과 role-policy는 바꾸지 않는다.
- **B (기각):** RP-940을 그대로 두고 뒤에서 RP-1001로 예외를 둔다. RP-940의 "the brief sets that option"과 RP-1001의 금지가 정면으로 부딪히는 문장이 남는다.
- **C (기각):** 런타임 `prepare-dispatch`가 전체 회귀 결정 기록을 검사하게 한다. 이번 결정은 Orchestrator 문서 규칙만으로 충분하다. 선행 설계 v6도 같은 이유로 이 방식을 기각했다.

## 설계

### D1. timeout은 단일 파일 명령에만 둔다 (U1)

- **Command execution** 문단에서 RP-940의 첫 문장을 교체한다. 값 규칙과 실패 분류 문장은 유지한다.
  > When the runner has a built-in or already installed per-test or per-file timeout option, the brief sets that option and its value only for a command that runs a single test file, such as an isolated single-file rerun or a base rerun (for example Node `--test-timeout=<ms>`, Jest `--testTimeout=<ms>` or Go `go test -timeout <duration>`, which limits a whole package test binary, so that package's unfinished tests are reported as not run); an option that needs a package or plugin not already installed counts as none.
- RP-940 바로 뒤에 신규 RP-1001을 넣는다.
  > Briefs MUST NOT set a per-test or per-file timeout option for a full regression command or for any command that runs multiple test files, in parallel or sequentially, because the option can also end whole files; such a command is governed only by the no-progress limit and the tool's per-command time limit.
- RP-950은 유지한다. timeout을 두는 경우는 이제 단일 파일 명령뿐이다.
- Tester fragment 2단계에서 RP-947은 유지하고, 바로 뒤에 신규 RP-1002를 넣는다.
  > Return a brief that sets a per-test or per-file timeout for a full regression command or a command that runs multiple test files to Orchestrator as an instruction conflict.

### D2. 전체 회귀는 워크플로마다 한 번 결정하고 한 번 실행한다 (U2)

**Approved full regression** 문단:
- RP-565를 교체한다. 배정 후 승인에 쓰던 fresh final Tester 예외를 지우고 shard Tester 예외만 남긴다.
  > **Approved full regression** requires explicit user approval, and the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below.
- RP-569를 교체한다.
  > Approval is valid only for that workflow and runs at the verified HEAD at which final mode starts. A later HEAD change, such as a fix commit during final verification, neither expires the approval nor reruns the full regression, and Orchestrator does not ask again.
- RP-570을 교체한다.
  > The approved full regression runs once per workflow.
- RP-869를 교체한다.
  > An approval given before final mode starts, for example during planning or execution, is the workflow's full regression decision and runs at the verified HEAD at which final mode starts; Orchestrator records that HEAD with the approval.
- RP-904를 교체한다. 끝에 실행 HEAD 보고를 추가한다.
  > With that approval Orchestrator records the full regression command set, discovered read-only from project instruction files, package scripts, runner configuration and CI definitions, lists test files that no command collects as not run, and the final report states each command as passed, failed, unverified or not run and the HEAD at which it ran.
- RP-978은 유지한다. RP-979는 첫 final-mode Tester 배정으로 한정해 교체한다(v3, A14). RP-979 바로 뒤에 신규 RP-1000을 넣는다.
  > Orchestrator assigns the first final-mode Tester only after the answer is recorded and cites the decision, the command set and the related tests that set does not collect in the brief.
  > The recorded decision applies to the whole workflow: Orchestrator never asks it again, including before a final-mode recheck, after a fix commit or for an **Undeterminable scope** item, and a final-mode recheck runs only its recheck scope under **Final mode** above.
- RP-997, RP-999, RP-998은 지운다. RP-980은 유지한다.
- RP-905는 유지하고 문단 끝에 그대로 둔다.

**Final mode** 문단:
- RP-995를 교체하고, RP-971 바로 뒤라는 위치는 유지한다.
  > When the recorded full regression decision is approval, the approved full regression command set replaces (1), (3) and (4) for every test file it collects in the first final-mode Tester assignment: that Tester runs that set in final mode instead of the combined run, and still runs the items of (1), (3) and (4) that no command in that set collects; (2), (5) and (6) are unchanged.
- recheck 범위 문장 뒤에 신규 RP-1003을 넣는다.
  > That recheck never runs the approved full regression, and its brief cites no full regression command set.
- RP-417(Reviewer 시작 조건 "any approved full regression is complete")은 유지한다. 승인했다면 한 번의 실행이 끝났다는 뜻이므로 새 규칙과 그대로 맞는다.

**Undeterminable scope** 문단:
- 선택지 문장을 교체한다. Full Auto와 처분 관련 나머지 문장은 유지한다.
  > Orchestrator asks the user to (i) substitute the project CI full test results or (ii) disposition as unverified; full regression is not offered, because the workflow's full regression decision is recorded before final mode and an approved full regression already runs in final mode.

**Full regression baseline**:
- RP-873을 교체한다.
  > When approval comes before execution, Orchestrator dispatches it together with the first Implementer; when approval comes during execution, it dispatches it as soon as a slot is free; when approval comes at the question before the final-mode assignment, it dispatches it together with that final-mode Tester; in no case does it hold an Implementer, task checks or final-mode checks to wait for it.
- RP-871은 유지한다. "A HEAD change does not [invalidate]" 문장도 유지한다.

**Full regression shards**와 resume 규칙은 유지한다. shard는 한 번의 실행을 나누는 것이고 실행 횟수를 늘리지 않는다. resume이나 차단된 shard의 미완료 항목을 다시 배정하는 것도 같은 HEAD에서 그 한 번의 실행을 마치는 일이다.

handoff-prep **Verification brief inputs**:
- RP-993을 교체한다. 끝에 recheck brief 규칙을 붙인다.
  > The same brief also cites the combined related-test list with each item's source task, the final behavior check list with each item's tool or skill and gate state, or none with the reason, and the recorded full regression decision: approved with its command set and the related tests that set does not collect, refused or Full Auto auto-decision; a final-mode recheck brief instead states that the recheck runs only its recheck scope and cites no full regression command set.
- RP-996은 유지한다. recheck brief에는 명령 집합이 없으므로 RP-996이 발동하지 않는다.

### D3. Full Auto는 질문만 대신한다 (U3)

- RP-981을 교체한다.
  > In Full Auto, Orchestrator does not ask that question: when the user explicitly requested full regression in the original request or explicitly approved it before final mode, that recorded approval is the workflow's decision and runs under the rules above; an `auto-decided (Full Auto)` plan approval is not such an approval; otherwise Orchestrator records `auto-decided (Full Auto)` with the decision not to run full regression, and the final report states "full regression not run (Full Auto auto-decision)".
- 4개 플랫폼 `planning.md`의 RP-992 행을 교체한다.
  > | Full regression question before final-mode assignment | auto | Not asked; an explicit user request or approval recorded before final mode runs once at the HEAD where final mode starts; otherwise not run: record `auto-decided (Full Auto)` and report "full regression not run (Full Auto auto-decision)" |
- RP-989는 유지하고, `planning-common.md`도 바꾸지 않는다. 사용자 요청이 전체 회귀를 명시하면 계획에 넣는다. 이것은 final mode 이전의 명시적 요청이므로 Full Auto에서도 실행된다.
- Undeterminable의 CI 대체와 unverified 처분은 기존 "Failure, partial completion, hold, unknown state …" 행과 Undeterminable 문단에 따라 사용자가 결정한다. 새 행은 넣지 않는다. `[approval.run-mode]`는 바뀌지 않는다.

## 규칙별 처리

| ID | 파일 | 현재 요지 | 처리 |
|---|---|---|---|
| RP-940 | verification-common Command execution | timeout 옵션을 모든 명령 brief에 설정, 값 규칙 | 교체: 첫 문장을 단일 파일 명령으로 한정, 나머지 유지 |
| RP-1001 | 같은 곳(RP-940 뒤) | — | 신규: 전체 회귀와 다중 파일(병렬·순차) 명령 금지 |
| RP-950 | 같은 곳 | timeout이 있으면 no-progress limit을 더 길게 | 유지 |
| RP-947 | agent-fragments Tester 2단계 | brief가 지정한 timeout을 설정 | 유지 |
| RP-1002 | 같은 곳(RP-947 뒤) | — | 신규: 금지 위반 brief는 instruction conflict로 반환 |
| RP-417 | Final mode | Reviewer 시작 조건 | 유지 |
| RP-995 | Final mode | 배정 전 승인이면 (1)(3)(4) 대체 | 교체: 결정이 승인이면 첫 final-mode 배정에서 대체 |
| RP-1003 | Final mode recheck 문장 뒤 | — | 신규: recheck는 전체 회귀를 실행하지 않음 |
| Undeterminable 선택지 문장 | Undeterminable scope | (i) 전체 회귀 (ii) CI (iii) unverified | 교체: (i) CI (ii) unverified와 사유. pin이 있으면 갱신 |
| RP-565 | Approved full regression | 배정 후 승인용 fresh Tester 예외 | 교체: 예외 삭제 |
| RP-569 | 같은 곳 | HEAD 만료, 재승인·재질문·재처분 | 교체: 시작 HEAD에서 1회 실행, 만료·재질문 없음 |
| RP-570 | 같은 곳 | once per approval | 교체: once per workflow |
| RP-869 | 같은 곳 | 이전 승인과 만료 규칙 | 교체: 이전 승인 = 워크플로의 결정 |
| RP-904 | 같은 곳 | 명령 집합 기록, 최종 보고 | 교체: 보고에 실행 HEAD 추가 |
| RP-978, RP-980 | 같은 곳 | 1회 질문, 기록 | 유지 |
| RP-979 | 같은 곳 | 답 기록 후 final-mode Tester 배정, brief에 명령 집합 인용 | 교체(v3): 첫 final-mode Tester 배정으로 한정 |
| RP-1000 | 같은 곳(RP-979 뒤) | — | 신규: 결정은 워크플로 전체에 적용 |
| RP-997 | 같은 곳 | 만료 뒤 재질문 | 삭제 |
| RP-999 | 같은 곳 | 만료된 Undeterminable 해소 | 삭제 |
| RP-998 | 같은 곳 | 배정 후 승인은 fresh final Tester | 삭제 |
| RP-981 | 같은 곳 | Full Auto 자동 결정과 예외 | 교체: 명시 요청·승인은 실행, 없으면 자동으로 미실행, 예외 없음 |
| RP-905 | 같은 곳(마지막) | not run 한 줄 | 유지 |
| RP-982 등 shard 규칙 | Full regression shards | — | 유지 |
| RP-871 | Full regression baseline | 승인 시 baseline | 유지 |
| RP-873 | 같은 곳 | 3가지 시점(배정 후 포함) | 교체: 실행 전·실행 중·질문 시점 |
| RP-984 | Verification lifecycle | 질문·답·HEAD 기록 | 유지 |
| RP-992 | 4개 플랫폼 planning.md Full Auto 표 | 예외가 있는 행 | 교체: 명시 요청·승인 조건 추가, 예외 삭제 |
| RP-993 | 4개 플랫폼 handoff-prep.md | 결정 인용 | 교체: recheck brief 문장 추가 |
| RP-996 | Tester fragment | 인용된 명령 집합 실행 | 유지 |
| RP-989 | planning-common | 요청이 없으면 계획에 없음 | 유지 |
| RP-990, RP-991 | Planner fragment | 같은 취지 | 유지 |
| `review.final-plan-recheck` | lib/policy/role-policy.json | "any approved full regression is complete" | 유지 |

**폐기 문구** (`retiredPhrases`에 추가하고, 렌더된 reference와 profile 전체에 없는지 검사):
- `expires when HEAD changes`
- `follows the expiry rule above`
- `asks again under the same rules`
- `for an approval given after assignment`
- `A full regression approved after the final-mode Tester was assigned`
- `when approval comes after the final-mode Tester was assigned`
- `re-asking an expired approval`
- `except when re-asking`
- `(i) approve full regression`
- `runs once per approval`
- `When the user approved full regression before the final-mode Tester was assigned`
- `the brief sets that option and its value (for example`

## 파일별 변경

- `shared/skill/references/verification-common.md`: 변경(D1, D2, D3).
- `lib/prompts/agent-fragments.json`: 변경. Tester 2단계에 RP-1002를 추가한다. 1단계는 그대로 두고, RP-996의 발동 조건은 brief 쪽에서 막는다.
- `{claude,codex,gemini,grok}/skill/references/planning.md`: 변경(Full Auto 표의 RP-992 행). 131행의 렌더된 policy 문장은 role-policy를 바꾸지 않으므로 그대로다.
- `{claude,codex,gemini,grok}/skill/references/handoff-prep.md`: 변경(RP-993).
- `shared/skill/references/planning-common.md`: 변경 없음. RP-989는 U3와 맞는다.
- `lib/policy/role-policy.json`: 변경 없음. "any approved full regression is complete"는 한 번 실행한다는 규칙과 맞는다.
- `{platform}/skill/references/verification.md`, `handoff.md`: 변경 없음. 공유 문서 링크와 렌더된 policy만 담고 있다.
- `lib/runtime`(`prepare-dispatch`): 변경 없음. 마지막 Implementer 이후에 만든 `mode: final` Tester가 완료될 때까지 Reviewer를 hold하는 동작과 충돌하지 않는다.
- `tests/node/fixtures/rule-pins.json`: 변경.
  - 교체: RP-565, RP-569, RP-570, RP-869, RP-873, RP-904, RP-940, RP-981, RP-992, RP-993, RP-995, Undeterminable 선택지 pin(있다면).
  - 삭제: RP-997, RP-998, RP-999.
  - 신규: RP-1000~RP-1003. origin은 새 계획 경로.
- `tests/node/test-scope-contract.test.mjs`: 변경.
  - `retiredPhrases`를 확장한다.
  - `undeterminable report and disposition`의 문구 목록을 갱신한다.
  - `approved full regression runs within final mode`를 갱신한다. RP-569를 `split('. ')[1]`로 쓰는 부분을 새 문장에 맞추고, decisionRules에 RP-1000을 넣는다.
  - `…renewed and post-assignment approval rules adjacent`를 RP-979 → RP-1000 인접 검사로 바꾼다.
  - `bridge-safe run rules`의 Command execution 목록에 RP-1001을 넣는다.
  - Final mode 검사에 RP-1003을 넣는다.
- `tests/node/agent-fragments.test.mjs`: 변경. 2단계 순서 검사에 RP-947 뒤 RP-1002를 넣는다.
- 파생 산출물(manifest, 설치 golden, 렌더 기준 해시): 다시 생성한다. 정확한 파일은 커밋 `e0a93e33`을 기준으로 Planner가 정한다.
- 선행 설계·계획 문서: 변경 없음(기록으로 보존).

## 수용 기준

- **AC-1:** 4개 플랫폼 **Command execution** 문단에 새 RP-940과 RP-1001이 각각 정확히 한 번 있고, 이 순서로 붙어 있다. RP-1001에는 "in parallel or sequentially"가 포함된다. RP-950은 남아 있다. 폐기 문구 `the brief sets that option and its value (for example`는 어디에도 없다.
- **AC-2:** 4개 플랫폼의 렌더된 Tester profile 2단계에 RP-1002가 RP-947 바로 뒤에 한 번 있고, 다른 role profile에는 없다.
- **AC-3:** **Approved full regression** 문단에 새 RP-565, RP-569, RP-570, RP-869, RP-904와 RP-978, 새 RP-979, RP-980, 새 RP-981이 있다. RP-979 바로 뒤에 RP-1000이 있고, 문단은 RP-905로 끝난다. RP-997, RP-998, RP-999 텍스트는 어디에도 없고 fixture에서도 지워졌다.
- **AC-4:** **Undeterminable scope** 문단은 CI 대체와 unverified 처분만 제시하고, 전체 회귀를 제시하지 않는 이유 문장이 있다. "(i) approve full regression"은 없다.
- **AC-5:** **Final mode** 문단에 새 RP-995가 RP-971 바로 뒤에 있고, RP-1003이 recheck 범위 문장 뒤에 있다. RP-417은 바뀌지 않았다.
- **AC-6:** **Full regression baseline** 문단에 새 RP-873이 있고, "after the final-mode Tester was assigned" 분기는 없다.
- **AC-7:** 4개 플랫폼 Full Auto 표에 새 RP-992 행이 정확히 한 번 있다. RP-981과 RP-992에는 명시적 사용자 요청·승인 조건이 있고, 만료 재질문 예외는 없다.
- **AC-8:** 4개 플랫폼 **Verification brief inputs**에서 RP-459 바로 뒤에 새 RP-993이 있다.
- **AC-9:** 폐기 문구가 렌더된 reference와 profile 전체에 없다.
- **AC-10:** `lib/policy/role-policy.json`, `lib/runtime`, `shared/skill/references/planning-common.md`는 diff에 없다. 모든 계약 테스트와 check 스크립트가 통과한다. 파생 manifest와 golden이 갱신되어 설치·렌더 검사가 통과한다.

**검증:**
- 계약 테스트 전체: `tests/node/test-scope-contract.test.mjs`, `tests/node/agent-fragments.test.mjs`, rule-pin·manifest·golden 관련 테스트.
- check 스크립트 전체.
- 문서·policy만 바꾸므로 사용자가 보는 화면이 없다. Final behavior checks는 사유와 함께 "없음"으로 둔다.

## 위험

- **R1:** 다중 파일 명령(전체 회귀, 통합 관련 테스트 실행, task 관련 테스트, serial 파일 명령)에는 이제 timeout이 없다.
  - 멈춘 테스트를 이름이 붙은 실패로 잡지 못하고, no-progress limit(기본 10분)이나 명령당 한도에 걸린다. 그러면 명령 전체가 environment block이 된다.
  - 완화: RP-939와 RP-949로 미완료·미실행 파일을 보고하고, 해당 파일을 timeout이 허용되는 단일 파일 격리 재실행으로 확인한다.
- **R2:** final 검증 중에 수정 커밋이 생기면 전체 회귀 결과는 그 이전 HEAD의 결과다. 수정의 영향은 recheck 범위로만 확인된다.
  - 완화: RP-904로 실행 HEAD를 보고한다. 사용자는 U2의 근거로 이 점을 받아들였다.
- **R3:** Undeterminable 항목을 전체 회귀로 해소할 수 없다. 그래서 CI 대체나 unverified 처분이 늘 수 있다.
- **R4:** Full Auto에서는 "명시적 요청·승인"이 실행 여부를 가른다. Orchestrator가 자동 결정한 계획 승인을 사용자 승인으로 잘못 볼 위험이 있다.
  - 완화: RP-981에 "an `auto-decided (Full Auto)` plan approval is not such an approval"을 넣었다. RP-844(계획 승인만으로는 전체 회귀를 허가하지 않음)도 그대로다.
- **R5:** 4개 플랫폼 사이 drift나 파생 해시 drift. AC-7, AC-8, AC-10으로 잡는다.
- **R6:** recheck brief가 실수로 명령 집합을 인용하면 RP-996 때문에 전체 회귀가 다시 돈다. RP-993과 RP-1003으로 막는다.

## 결정 기록

| ID | 구분 | 결정 | 기각한 대안과 이유 | 결과 |
|---|---|---|---|---|
| U1 | 사용자(Q2=b 포함) | timeout은 단일 파일 명령에만 둔다. 전체 회귀와 다중 파일(병렬·순차) 명령에는 두지 않는다 | 모든 명령에 설정: 파일 통째 취소 사례 / 병렬만 금지: Node는 순차에서도 파일 단위에 적용됨 | RP-940 교체, RP-1001, RP-1002 |
| U2 | 사용자 | 워크플로마다 1회 결정, 시작 HEAD에서 1회 실행, 만료·재질문 없음 | HEAD 만료 후 재질문(v6): 질문과 재실행이 반복됨 | RP-997/998/999 삭제, RP-565/569/570/869/873/995 교체, RP-1000/1003 |
| U3 | 사용자(Q1=b) | Full Auto는 질문만 대신한다. 명시적 요청·승인은 실행하고, 없으면 자동으로 미실행 | 무조건 미실행: 사용자가 명시한 요청을 무시하게 됨 / v6 예외: U2로 근거가 사라짐 | RP-981, RP-992 교체. RP-989와 `[approval.run-mode]`는 유지 |
| U4 | 사용자(Q3) | 거절이나 자동 결정 뒤 사용자가 직접 지시하면 기존 새 지시·범위 변경 규칙으로 처리하고, 문장은 추가하지 않음 | 금지 문장 추가: 사용자 지시를 막게 됨 / 허용 문장 추가: 기존 규칙과 중복 | 변경 없음 |
| A1 | 작성자 판단 | RP-940 첫 문장을 단일 파일 명령으로 한정하고 RP-1001로 금지를 명시 | RP-940을 그대로 두고 뒤에서 예외: 두 문장이 정면으로 충돌 | RP-940 pin 교체, 폐기 문구 1개 |
| A2 | 작성자 판단 | Tester가 금지를 어긴 brief를 instruction conflict로 반환 | 문서에만 둠: Tester가 그대로 따를 위험 | RP-1002 |
| A3 | 작성자 판단 | RP-979 뒤에 RP-1000 한 문장을 둠 | RP-978 확장: 기존 pin 인접 검사가 깨짐 | 인접 검사 교체 |
| A4 | 작성자 판단 | RP-570을 "once per workflow"로 | 유지: 승인 횟수 개념이 남아 혼동 | pin 교체 |
| A5 | 작성자 판단 | Undeterminable 선택지 번호를 (i)/(ii)로 다시 매김 | (ii)/(iii) 유지: 목록이 (ii)부터 시작함. (ii)/(iii)를 참조하는 곳은 지울 RP-999뿐 | 테스트 문구 갱신 |
| A6 | 작성자 판단 | execution 중 승인되면 baseline은 슬롯이 비는 즉시 배정 | 질문 시점까지 미룸: 대기만 늘어남 | RP-873 |
| A7 | 작성자 판단 | recheck brief는 명령 집합을 인용하지 않음(RP-993, RP-1003) | RP-996 조건 수정: Tester fragment 변경 범위가 커짐 | R6 완화 |
| A8 | 작성자 판단 | 기록된 Full Auto 자동 결정도 워크플로의 결정으로 본다. Supervised로 바꿔도 다시 묻지 않음 | 전환 후 재질문: U2의 "한 번" 원칙에 어긋남 | 기존 RP-978 문구("no recorded decision")로 충분해 문장 추가 없음 |
| A9 | 작성자 판단 | shard, resume, 차단 항목 재배정은 유지 | 제거: 장시간 실행이 불가능해짐 | 변경 없음 |
| A10 | 작성자 판단 | 최종 보고에 전체 회귀를 실행한 HEAD를 명시 | 생략: 사용자가 R2를 알기 어려움 | RP-904 교체 |
| A11 | 작성자 판단 | 런타임과 role-policy는 변경하지 않음 | 런타임 검사 추가: 범위 과다(선행 설계와 같은 판단) | AC-10 |
| A12 | 작성자 판단 | RP-995의 적용 대상을 "첫 final-mode 배정"으로 한정 | 기존 문구 유지: recheck Tester도 "final-mode Tester"라 모호함 | RP-995 교체 |
| A13 | 작성자 판단 | Full Auto의 자동 계획 승인은 명시적 전체 회귀 승인이 아님을 RP-981에 명시 | 생략: R4 위험 | RP-981 문구 |
| A14 | 사용자(v3, 최종 Reviewer F2 "지금 고침") | RP-979의 배정 대상을 "첫 final-mode Tester"로 한정 | 유지: recheck brief에도 명령 집합을 인용하라고 읽혀 RP-1003·RP-993과 문면상 충돌(R6) | RP-979 교체, 폐기 문구 1개 |

## 개정 이력

| 버전 | 날짜 | 내용 | 승인 |
|---|---|---|---|
| v2 | 2026-12-06 | 사용자 결정 U1~U4와 Q1~Q3 답 반영 | 사용자 승인 |
| v3 | 2026-12-06 | 최종 Reviewer F2: RP-979를 첫 final-mode Tester 배정으로 한정(A14). F1(shard 중 HEAD 변경 시 남은 항목의 실행 HEAD)과 Q1(Supervised에서 원래 요청의 명시적 전체 회귀 요청을 승인으로 간주)은 사용자 결정으로 이번 범위에서 제외하고 후속 작업으로 둠 | 사용자 승인 |
