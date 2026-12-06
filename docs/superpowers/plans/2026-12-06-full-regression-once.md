# 전체 회귀 단일 결정·다중 파일 명령 timeout 금지·Full Auto 질문 대체 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- per-test·per-file timeout 옵션은 테스트 파일 하나를 실행하는 명령에만 둡니다.
- 전체 회귀와 여러 파일을 실행하는 명령에는 이 옵션을 금지합니다(U1).
- 전체 회귀는 워크플로마다 한 번 결정하고, final mode를 시작하는 HEAD에서 한 번 실행합니다. 승인 만료, 재질문, 배정 후 승인 규칙은 없앱니다(U2).
- Full Auto는 질문만 대신합니다. 명시적인 요청이나 승인이 있으면 실행하고, 없으면 자동으로 실행하지 않습니다(U3).

**Architecture:**
- 원문을 고치는 곳은 다음과 같습니다.
  - `shared/skill/references/verification-common.md`
  - `lib/prompts/agent-fragments.json`의 Tester 2단계
  - 4개 플랫폼 `planning.md`의 Full Auto 표 행
  - 4개 플랫폼 `handoff-prep.md`의 Verification brief inputs
- 바뀐 문장은 `tests/node/fixtures/rule-pins.json`과 계약 테스트로 고정합니다.
- 런타임, role-policy, `planning-common.md`는 바꾸지 않습니다(설계 A11, AC-10).

**Tech Stack:** Markdown reference, JSON fragment registry, `node:test`, Python `unittest`

**Design:** `docs/superpowers/specs/2026-12-06-full-regression-once-design.md` v3(v2 사용자 승인 2026-12-06, v3는 최종 Reviewer F2 수정)

**작성:** Planner 초안, Orchestrator 저장

## 실행 대상과 기준

- 워크트리: `/Users/yunho/Desktop/project/arc/.claude/worktrees/configure-diagram-tiers`
- 브랜치와 기준 HEAD: `feat/configure-diagram-tiers`, `a4d376c0`
- 시작 시 작업 트리: 추적되지 않은 설계 문서 1개 외에는 깨끗했습니다.
- 수준과 위험도: Planned(L5), 위험도 높음
  - 모든 역할이 읽는 공유 검증 계약 문장을 바꿉니다.
  - Tester profile 렌더 입력이 바뀝니다.
  - 테스트가 데이터로 읽는 핀, golden, 렌더 기준 해시가 바뀝니다.
- 동시 작업: 확인된 것이 없습니다. 같은 워크트리에서 `MANIFEST.sha256`이나 golden을 바꾸는 다른 workflow가 있으면, Orchestrator가 각 task의 재생성 단계를 그 작업과 직렬화합니다.

## Global Constraints

- 영어 규칙 문장은 아래 "정확한 문장"을 바이트 그대로 씁니다. 이 계획이 지정하지 않은 핀 문장은 바꾸지 않습니다.
- 다음 파일은 변경하지 않습니다(AC-10).
  - `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json`
  - `lib/runtime/**`
  - `shared/skill/references/planning-common.md`, `shared/skill/references/coordination-common.md`
  - 4개 플랫폼 `skill/references/verification.md`와 `handoff.md`
  - `*/agents/*` 템플릿
  - 설치본 `~/.claude/skills/arc`
- 테스트 파일에는 핀 문장을 리터럴로 쓰지 않고 `pinText('RP-xxx')`로 참조합니다. `rule-pins.test.mjs`의 "rule pin texts appear in no other test file" 검사 때문입니다. 퇴역 문구는 기존 관례대로 부분 문자열 리터럴로 씁니다.
- 새 핀 ID는 RP-1000~RP-1003입니다. 스키마 필드는 `id`, `category`, `doc`, `platforms`, `text`, `origin`입니다.
  - 새 핀의 `origin`: `["docs/superpowers/plans/2026-12-06-full-regression-once.md S<번호>"]`
  - 교체하는 핀: 기존 `origin` 배열을 유지하고 위 형식의 항목을 하나 덧붙입니다(P4).
- **timeout 옵션 금지:** 이 계획의 RED, GREEN, Tester 명령에서 여러 테스트 파일을 실행하는 명령에는 `--test-timeout`이나 다른 per-test·per-file timeout 옵션을 넣지 않습니다.
  - 단일 파일을 격리해 재실행할 때만 넣을 수 있습니다.
  - 지금 추가하는 RP-1001 규칙을 이 계획부터 미리 지킵니다.
- 명령은 저장소 루트에서 다음 형태로 실행합니다.
  - `node --test <files>`
  - `python3 -m unittest <modules>`
  - `node scripts/update-role-policy.mjs --check`
  - `node scripts/update-manifest.mjs [--check]`
  - `node tests/node/fixtures/installed-layout.mjs --diff|--write`
- 관련 Node 테스트 파일은 `tests/node/run-suites.mjs`의 serial 목록(`role-bridge-run`, `role-routing-dispatch`)에 없습니다. 그래서 한 번의 병렬 `node --test` 명령으로 실행합니다.
- sandbox에서 `listen EPERM`으로만 생기는 실패는 sandbox 전용입니다. 사용자의 기존 결정에 따라 Orchestrator가 sandbox 밖에서 다시 실행합니다.

## 근거 (Planner 조사, HEAD `a4d376c0`)

### E1. `verification-common.md`

**:12 Final mode**
- 문장 순서: RP-410, RP-969, RP-970, RP-971, RP-995, 재변경 파일 문장들, RP-415, RP-416(recheck 범위 문장), RP-417, RP-418
- `test-scope-contract.test.mjs:598-604`는 이 단락이 `RP-415 RP-416 RP-417 RP-418`로 끝나야 한다고 단언합니다. RP-1003을 RP-416 뒤에 넣으면 이 단언을 함께 고쳐야 합니다.

**:14 Command execution**
- RP-940(3문장)의 바로 뒤가 RP-950(`When the brief sets a per-test or per-file timeout, it sets the no-progress limit longer…`)입니다.

**:44 Undeterminable scope**
- 선택지 문장: `Orchestrator asks the user to (i) approve full regression, (ii) substitute the project CI full test results, or (iii) disposition as unverified.`
- 이 문장에는 **핀이 없습니다**. rule-pins에 `approve full regression`이 없습니다.
- `test-scope-contract.test.mjs:356-367`이 `(i)`, `(ii)`, `(iii)` 문구를 리터럴로 단언합니다.

**:46 Approved full regression**
- 현재 순서: RP-565, resume 문장 3개, RP-569(2문장), RP-570, `Approved full regression failures follow the base check below.`, RP-869, RP-904, RP-978, RP-979, RP-997, RP-999, RP-998, RP-980, RP-981, RP-905

**:56 Full regression baseline**
- RP-873은 시점 분기 3개로 되어 있습니다.

### E2. `agent-fragments.json`:94 `tester.verification-steps`
- 2단계는 RP-947(`…a test it ends is a failure under its own name.`) 바로 다음이 RP-948(`Report per-file durations…`)입니다.
- `agent-fragments.test.mjs:159`가 순서 `RP-540, RP-946, RP-949, RP-859, RP-947, RP-948`을 단언합니다.
- 1단계(RP-996 포함)는 바꾸지 않습니다.

### E3. 4개 플랫폼 `planning.md`
- RP-992 행 위치: claude, gemini, grok는 `:159`, codex는 `:162`
- 4개 모두 핀 텍스트와 일치합니다(`test-scope-contract.test.mjs:417-428`이 행 하나를 정확히 단언).
- 바로 위 행은 `Non-blocking final Reviewer finding disposition`이고, `Failure, partial completion, hold, unknown state…` 행(`:167`)은 그대로 둡니다.

### E4. 4개 플랫폼 `handoff-prep.md`:80
- RP-459 + RP-993이 연속되고, 그 뒤가 ` A \`mode: baseline\` brief also cites…`입니다. 4개 모두 같은 문맥입니다.
- 기존 테스트 `:447`이 `[RP-459, RP-993].join(' ')`의 존재를 4개 플랫폼에서 단언하므로, 그 지점은 바이트가 같습니다.

### E5. rule-pins 스키마 (`tests/node/rule-pins.test.mjs`)
- `:49 assert.match(id, /^RP-\d{3}$/)` 때문에 **4자리 ID를 쓰려면 정규식을 넓혀야 합니다**(P1).
- `:58-63`: doc과 text 쌍이 중복되면 안 됩니다.
- `:67-73`: 핀 텍스트가 대상 문서 안에 공백 정규화 후 연속으로 있어야 합니다.
- `:129-169`: 다른 테스트 파일에 핀 문장 전체가 들어 있으면 안 됩니다.
- RP-1000~RP-1003은 아직 쓰이지 않았습니다. RP-997, RP-998, RP-999는 파일 끝(`:14471-14514`)에 있습니다.

### E6. 문장을 문자열로 단언하는 다른 테스트
- 폐기 문구와 RP-940 문장을 비핀 원문에서 찾아봤습니다. 대상은 `tests/**`, `scripts/**`, `lib/**`, 플랫폼 reference입니다.
- 결과: `test-scope-contract.test.mjs`, `rule-pins.json`, 플랫폼 `planning.md` 외에는 이 문장을 단언하는 곳이 없습니다. `tests/*.py`도 이 문장들을 리터럴로 단언하지 않습니다.
- Python 3개 모듈은 reference, handoff-prep, rule-pins, manifest를 데이터로 읽습니다(`test_arc_policy` 32건, `test_harness_contract` 29건, `test_claude_payload` 14건).

### E7. 생성 출력
- `MANIFEST.sha256`: `node scripts/update-manifest.mjs`
- 설치 golden: `node tests/node/fixtures/installed-layout.mjs --diff/--write`. `build/native`가 필요합니다.
- `tests/node/plan.test.mjs:227-236`의 `renderingBaseline` 8개 해시
  - Codex·Claude × en·ko × skipGlobal 조합의 렌더 결과 전체(profile, skill reference, global) 해시입니다.
  - 그래서 reference나 Tester profile이 바뀌면 함께 바뀝니다. 이전 계획 T5, T7, T9 방식으로 갱신합니다.
- role-policy check는 변경 없이 PASS해야 합니다.

## 작성자 판단 (Planner)

| ID | 판단 | 이유 |
|---|---|---|
| P1 | `rule-pins.test.mjs:49` 정규식을 `/^RP-\d{3,4}$/`로 넓힘(T1). 설계의 ID RP-1000~RP-1003은 그대로 유지 | 설계 ID를 쓰려면 필요한 기계적 변경입니다. 빈 3자리 ID(RP-994나 지운 RP-997~999)를 다시 쓰면 이전 기록과 헷갈립니다. 동작에는 영향이 없습니다 |
| P2 | task 2개로 분리: T1 = D1(U1), T2 = D2+D3(U2, U3) | 서로 독립된 사용자 결정이고 원문 범위도 다릅니다. Tester fragment는 T1만, planning·handoff-prep은 T2만 바꿉니다. 커밋과 되돌리기 단위를 분리하는 장점이 있고, 비용은 재생성 1회 추가입니다. 같은 파일을 공유하므로 T1 → T2로 직렬화합니다 |
| P3 | 각 task 안에서 원문, 핀, 테스트, manifest, golden, `renderingBaseline`을 함께 갱신 | 원문만 바꾸면 핀과 해시 테스트가 바로 실패합니다. 서로 떼어 낼 수 없습니다 |
| P4 | 교체하는 핀은 기존 `origin`을 유지하고 새 계획 항목을 덧붙임 | 이력 보존. 스키마는 비어 있지 않은 배열만 요구합니다 |
| P5 | 폐기 문구에 `When the expired approval resolved`(RP-999 첫머리)를 설계 목록 외에 추가 | 설계의 12개 문구로는 RP-999 텍스트가 없다는 것(AC-3)을 잡지 못합니다 |
| P6 | `final Reviewer starts only after final-mode Tester work concludes`(`:598-604`)의 끝 순서 단언을 `RP-415 RP-416 RP-1003 RP-417 RP-418`로 바꿈 | RP-1003 위치(AC-5)에서 생기는 기계적 갱신입니다. RP-417 문장은 그대로입니다 |
| P7 | `approved full regression runs within final mode`(`:369-388`)의 `pinText('RP-569').split('. ')[1]`을 `pinText('RP-569')` 전체의 1회 등장 단언으로 바꿈 | 새 RP-569는 두 문장 모두 새 규칙이라 전체를 고정하는 편이 정확합니다 |
| P8 | RP-1000 인접 단언은 `[RP-979, RP-1000, RP-980].join(' ')` | 삭제 뒤 문단 순서까지 고정합니다(AC-3) |
| P9 | 새 핀 category: RP-1000 `approval`, RP-1001 `prohibition`, RP-1002 `role-boundary`(`agent:tester`), RP-1003 `role-boundary` | 기존 관례를 따름: RP-564 prohibition, RP-416과 RP-995 role-boundary, RP-978~979 approval |
| P10 | Final behavior checks는 설계대로 "없음(사유)" | 사유는 아래 최종 검증 6항 참조 |

열린 결정은 없습니다. 위 판단은 모두 설계, 승인된 결정, 현재 원문에서 근거를 찾았습니다.

---

## 정확한 문장 (영어 원문, 바이트 그대로)

### T1 문장 (D1)

**S1. RP-940 첫 문장 교체** (`verification-common.md` Command execution :14). 둘째와 셋째 문장(값 규칙, 실패 분류)은 그대로 둡니다.

- 전: `When the runner has a built-in or already installed per-test or per-file timeout option, the brief sets that option and its value (for example Node \`--test-timeout=<ms>\`, …`
- 후:

```
When the runner has a built-in or already installed per-test or per-file timeout option, the brief sets that option and its value only for a command that runs a single test file, such as an isolated single-file rerun or a base rerun (for example Node `--test-timeout=<ms>`, Jest `--testTimeout=<ms>` or Go `go test -timeout <duration>`, which limits a whole package test binary, so that package's unfinished tests are reported as not run); an option that needs a package or plugin not already installed counts as none.
```

- RP-940 `text`는 위 문장 + ` The brief sets the value to ten times the slowest recorded duration of that test or file and at least 120 seconds, or 300 seconds without a record, unless it records another reason. A test that the timeout ends is a failure under its own name and is classified like any other failure.`입니다. 둘째와 셋째 문장은 현재 핀 그대로입니다.

**S2. 새 RP-1001** (RP-940 마지막 문장 `…classified like any other failure.` 바로 뒤, RP-950 앞, `prohibition`, `verification`, 4개 플랫폼)

```
Briefs MUST NOT set a per-test or per-file timeout option for a full regression command or for any command that runs multiple test files, in parallel or sequentially, because the option can also end whole files; such a command is governed only by the no-progress limit and the tool's per-command time limit.
```

**S3. 새 RP-1002** (`tester.verification-steps` 2단계, RP-947 `…a test it ends is a failure under its own name.` 바로 뒤, RP-948 앞, `role-boundary`, `agent:tester`, 4개 플랫폼)

```
Return a brief that sets a per-test or per-file timeout for a full regression command or a command that runs multiple test files to Orchestrator as an instruction conflict.
```

JSON 문자열 안에 그대로 넣습니다. 이스케이프할 문자는 없습니다.

### T2 문장 (D2, D3)

**S4. RP-565 교체** (Approved full regression 첫 문장)

- 전: `… under **Full regression shards** below and the fresh final-mode Tester for an approval given after assignment below.`
- 후:

```
**Approved full regression** requires explicit user approval, and the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below.
```

**S5. RP-569 교체** (두 문장 전체)

```
Approval is valid only for that workflow and runs at the verified HEAD at which final mode starts. A later HEAD change, such as a fix commit during final verification, neither expires the approval nor reruns the full regression, and Orchestrator does not ask again.
```

**S6. RP-570 교체**

```
The approved full regression runs once per workflow.
```

**S7. RP-869 교체**

```
An approval given before final mode starts, for example during planning or execution, is the workflow's full regression decision and runs at the verified HEAD at which final mode starts; Orchestrator records that HEAD with the approval.
```

**S8. RP-904 교체**

```
With that approval Orchestrator records the full regression command set, discovered read-only from project instruction files, package scripts, runner configuration and CI definitions, lists test files that no command collects as not run, and the final report states each command as passed, failed, unverified or not run and the HEAD at which it ran.
```

**S9. RP-997, RP-999, RP-998 삭제와 새 RP-1000** (RP-979 바로 뒤, RP-980 앞, `approval`, `verification`)

- RP-997, RP-999, RP-998 세 문장을 원문과 rule-pins에서 모두 지웁니다.
- 그 자리, 즉 RP-979와 RP-980 사이에 다음 문장을 넣습니다.

```
The recorded decision applies to the whole workflow: Orchestrator never asks it again, including before a final-mode recheck, after a fix commit or for an **Undeterminable scope** item, and a final-mode recheck runs only its recheck scope under **Final mode** above.
```

**S10. RP-981 교체** (RP-980과 RP-905 사이)

```
In Full Auto, Orchestrator does not ask that question: when the user explicitly requested full regression in the original request or explicitly approved it before final mode, that recorded approval is the workflow's decision and runs under the rules above; an `auto-decided (Full Auto)` plan approval is not such an approval; otherwise Orchestrator records `auto-decided (Full Auto)` with the decision not to run full regression, and the final report states "full regression not run (Full Auto auto-decision)".
```

교체 뒤 Approved full regression 단락의 순서는 다음과 같습니다.
- RP-565, resume 문장 3개
- RP-569, RP-570, `Approved full regression failures follow the base check below.`
- RP-869, RP-904
- RP-978, RP-979, RP-1000, RP-980, RP-981, RP-905(마지막)

**S11. RP-995 교체** (Final mode, RP-971 바로 뒤 위치 유지)

```
When the recorded full regression decision is approval, the approved full regression command set replaces (1), (3) and (4) for every test file it collects in the first final-mode Tester assignment: that Tester runs that set in final mode instead of the combined run, and still runs the items of (1), (3) and (4) that no command in that set collects; (2), (5) and (6) are unchanged.
```

**S12. 새 RP-1003** (Final mode, RP-416 `…has completed.` 바로 뒤, RP-417 앞, `role-boundary`, `verification`)

```
That recheck never runs the approved full regression, and its brief cites no full regression command set.
```

**S13. Undeterminable scope 선택지 문장 교체** (핀 없음, 새 핀도 추가하지 않음. 테스트가 리터럴 부분 문구로 단언)

- 전: `Orchestrator asks the user to (i) approve full regression, (ii) substitute the project CI full test results, or (iii) disposition as unverified.`
- 후:

```
Orchestrator asks the user to (i) substitute the project CI full test results or (ii) disposition as unverified; full regression is not offered, because the workflow's full regression decision is recorded before final mode and an approved full regression already runs in final mode.
```

**S14. RP-873 교체** (Full regression baseline)

```
When approval comes before execution, Orchestrator dispatches it together with the first Implementer; when approval comes during execution, it dispatches it as soon as a slot is free; when approval comes at the question before the final-mode assignment, it dispatches it together with that final-mode Tester; in no case does it hold an Implementer, task checks or final-mode checks to wait for it.
```

**S15. RP-993 교체** (4개 `handoff-prep.md`:80, RP-459 바로 뒤, 바이트 동일)

```
The same brief also cites the combined related-test list with each item's source task, the final behavior check list with each item's tool or skill and gate state, or none with the reason, and the recorded full regression decision: approved with its command set and the related tests that set does not collect, refused or Full Auto auto-decision; a final-mode recheck brief instead states that the recheck runs only its recheck scope and cites no full regression command set.
```

**S16. RP-992 행 교체** (4개 `planning.md` Full Auto 표, 같은 위치, 바이트 동일)

```
| Full regression question before final-mode assignment | auto | Not asked; an explicit user request or approval recorded before final mode runs once at the HEAD where final mode starts; otherwise not run: record `auto-decided (Full Auto)` and report "full regression not run (Full Auto auto-decision)" |
```

### T3 문장 (v3, 설계 A14)

**S17. RP-979 교체** (`verification-common.md` Approved full regression, 같은 위치, RP-978 뒤·RP-1000 앞)

```
Orchestrator assigns the first final-mode Tester only after the answer is recorded and cites the decision, the command set and the related tests that set does not collect in the brief.
```

### 폐기 문구 (`retiredPhrases` 추가)

- T1:
  - `the brief sets that option and its value (for example`
- T2:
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
  - `When the expired approval resolved`(P5)
- T3:
  - `Orchestrator assigns the final-mode Tester only after`(새 S17에는 `first`가 끼어 있어 겹치지 않음)

새 문장 S1~S16에는 기존 폐기 문구와 위 문구가 하나도 들어 있지 않습니다. Planner가 대조했습니다. 특히 다음 두 쌍은 겹치지 않습니다.
- S14의 `approval comes at the question before the final-mode assignment`와 기존 폐기 문구 `approval comes at the question before final mode`
- S1의 `its value only for`와 폐기 문구 `its value (for example`

---

### Task 1: 다중 파일 명령 timeout 금지 (D1, U1)

**Files / allowedPaths:**
- `shared/skill/references/verification-common.md`(Command execution 단락만)
- `lib/prompts/agent-fragments.json`(Tester 2단계만)
- `tests/node/fixtures/rule-pins.json`
- `tests/node/test-scope-contract.test.mjs`
- `tests/node/agent-fragments.test.mjs`
- `tests/node/rule-pins.test.mjs`(`:49` 정규식만, P1)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)
- `tests/node/plan.test.mjs`(`renderingBaseline` 값만)

**Predecessors:** 없음

**Consumers(이 task가 바꾸는 것을 고정하는 곳):**
- `rule-pins.json` RP-940
- `test-scope-contract.test.mjs`
  - `:29-55` `retiredPhrases`
  - `:164` Command execution 목록
  - `:171` 2단계 목록
  - `:190-195` 다른 역할에 없음 단언
  - `:646-668` 폐기 문구 검사
- `agent-fragments.test.mjs:159`
- `rule-pins.test.mjs:49`
- 렌더된 4개 Tester profile
- `MANIFEST.sha256`(`verification-common.md`, `agent-fragments.json` 항목)
- golden(설치된 verification reference, `agents/arc-tester.*`)
- `plan.test.mjs` `renderingBaseline` 8개

**Related tests(Tester brief에 그대로 인용):**

| 테스트 | 이유 |
|---|---|
| `test-scope-contract` | 바뀐 단락, 2단계, 폐기 문구를 직접 단언 |
| `rule-pins` | 핀 스키마(P1)와 렌더 대상 안 연속성 |
| `agent-fragments` | 2단계 순서 단언 |
| `role-policy`, `global-config`, `run-mode-contract` | fragment registry와 렌더된 profile을 데이터로 읽음(이전 계획 T1 근거) |
| `instruction-layout`, `instruction-language`, `language` | 렌더된 reference와 profile 배치·언어 검사 |
| `profile-render` | Tester profile 렌더와 manifest 읽기 |
| `package-references` | shared references 바이트와 `MANIFEST.sha256` 읽기 |
| `manifest`, `installed-layout-golden`, `plan`, `upgrade-harness`, `management-status`, `tui-package-consumer`, `legacy-parity`, `package` | manifest, golden, 렌더 기준 해시 소비자 |
| Python `tests.test_arc_policy`, `tests.test_harness_contract`, `tests.test_claude_payload` | reference, fragment, rule-pins, manifest를 데이터로 읽음(E6) |

`release-artifact*`, `consumer`, `install-mode-n-platform`, `management-operations`, `npm-publish-workflow`는 제외합니다. 이 파일들은 `MANIFEST.sha256`을 바이트로만 보존하거나 재생성하고, 바뀐 문장이나 해시 값을 단언하지 않습니다. Tester가 다르게 판단하면 사유와 함께 추가할 수 있습니다.

- [ ] **Step 1: 핀과 테스트 먼저 바꾸기 (RED 준비)**
  - `rule-pins.test.mjs:49`: `/^RP-\d{3}$/` → `/^RP-\d{3,4}$/`
  - `rule-pins.json`: RP-940 `text`를 S1 기준으로 바꾸고 `origin`에 `S1`을 덧붙입니다. RP-1001(S2)과 RP-1002(S3)를 추가합니다.
  - `test-scope-contract.test.mjs`:
    - `retiredPhrases`에 T1 문구를 추가합니다.
    - `:164` 목록을 `['RP-937', 'RP-938', 'RP-939', 'RP-940', 'RP-1001', 'RP-950', 'RP-857']`로 바꿉니다.
    - 같은 test에서 플랫폼마다 `assertOccursOnce(verification(platform), [pinText('RP-940'), pinText('RP-1001')].join(' '))`를 추가합니다(AC-1 인접).
    - `:171`을 `['2. ', ['RP-946', 'RP-947', 'RP-1002', 'RP-948', 'RP-949']]`로 바꿉니다. 그러면 Tester 2단계에 한 번, profile 전체에 한 번, 다른 5개 역할에는 없음이 자동으로 검사됩니다(AC-2).
  - `agent-fragments.test.mjs:159`: `order(step(2), ['RP-540', 'RP-946', 'RP-949', 'RP-859', 'RP-947', 'RP-1002', 'RP-948'])`
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs` → FAIL(RP-940, RP-1001, RP-1002 부재와 폐기 문구)
- [ ] **Step 3: 원문 적용**
  - S1, S2를 `verification-common.md`:14에 적용합니다.
  - S3을 `agent-fragments.json` `tester.verification-steps` 2단계에 넣습니다. RP-947과 RP-948 사이에 공백 하나로 구분해 넣습니다.
  - RP-950은 바꾸지 않습니다.
- [ ] **Step 4: 생성 출력 재생성**
  - `node scripts/update-manifest.mjs`를 실행합니다. diff는 `verification-common.md`, `agent-fragments.json`, 그리고 이 task가 바꾼 파일 중 manifest 대상인 항목으로 한정합니다. 그 밖의 항목이 나오면 멈추고 보고합니다.
  - `node tests/node/fixtures/installed-layout.mjs --diff`를 실행합니다. `~` 줄은 설치된 verification reference와 렌더된 `agents/arc-tester.*`로 한정해야 합니다. diff를 증거로 보관한 뒤 `--write`를 실행합니다. `build/native`가 없으면 environment block입니다.
  - `renderingBaseline`: 이전 계획 T5와 같은 절차로 갱신합니다.
    - 기준 `a4d376c0`과 현재 작업본의 렌더 결과를 키별로 비교합니다. 비교용 임시 스크립트는 저장소 밖에 둡니다.
    - 차이는 verification reference와 Tester profile로 한정되어야 합니다.
    - 확인되면 8개 해시 값만 바꿉니다.
- [ ] **Step 5 (GREEN):** 아래 명령에는 timeout 옵션을 넣지 않습니다.
  - `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs tests/node/run-mode-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/language.test.mjs tests/node/profile-render.test.mjs tests/node/package-references.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/upgrade-harness.test.mjs tests/node/management-status.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/legacy-parity.test.mjs tests/node/package.test.mjs`
  - `python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload`
  - `node scripts/update-role-policy.mjs --check`(변경 없음), `node scripts/update-manifest.mjs --check`
- [ ] **Step 6: Commit** (Orchestrator 수락 후): `docs(policy): per-file timeout을 단일 파일 명령으로 한정하고 다중 파일 명령에서 금지`

**Acceptance:** AC-1, AC-2, AC-9(T1 문구), AC-10 중 T1에 해당하는 부분(금지 경로 diff 없음, 생성 출력 갱신)

**Tester (fresh, `mode: task`):**
- 위 related tests로 Step 5를 다시 실행합니다(timeout 옵션 없음).
- S1~S3이 바이트 그대로인지, RP-940 → RP-1001 → RP-950이 연속인지 확인합니다.
- diff가 allowedPaths 안에 있고 role-policy 관련 파일이 바뀌지 않았는지 확인합니다.
- manifest와 golden diff 범위, `renderingBaseline` 차이 범위를 독립적으로 다시 확인합니다.

---

### Task 2: 전체 회귀 단일 결정과 Full Auto 질문 대체 (D2, D3, U2, U3)

**Files / allowedPaths:**
- `shared/skill/references/verification-common.md`(Final mode, Undeterminable scope, Approved full regression, Full regression baseline 단락만)
- `{claude,codex,gemini,grok}/skill/references/planning.md`(RP-992 행만)
- `{claude,codex,gemini,grok}/skill/references/handoff-prep.md`(RP-993만)
- `tests/node/fixtures/rule-pins.json`
- `tests/node/test-scope-contract.test.mjs`
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)
- `tests/node/plan.test.mjs`(`renderingBaseline` 값만)

**Predecessors:** T1. 같은 파일을 공유합니다: `verification-common.md`, `rule-pins.json`, `test-scope-contract.test.mjs`, 생성 출력 3종.

**Consumers:**
- `rule-pins.json`: RP-565, RP-569, RP-570, RP-869, RP-873, RP-904, RP-981, RP-992, RP-993, RP-995, RP-997, RP-998, RP-999
- `test-scope-contract.test.mjs`:
  - `:29-55` 폐기 문구
  - `:356-367` Undeterminable
  - `:369-388` Approved와 RP-995
  - `:390-396` 인접 단언
  - `:417-428` RP-992 행
  - `:442-448` RP-459와 RP-993
  - `:598-604` Final mode 끝 순서
- `plan-level-records-contract.test.mjs`(`planning.md` 읽음)
- `tests/test_arc_policy.py`(`HANDOFF_FILES`)
- `MANIFEST.sha256`(`verification-common.md`, `planning.md` ×4, `handoff-prep.md` ×4)
- golden(설치된 verification, planning, handoff-prep reference)
- `renderingBaseline` 8개

렌더된 Tester profile은 이 task에서 바뀌지 않습니다. fragment 변경이 없기 때문입니다.

**Related tests:** T1 목록 전체(같은 이유)에 `plan-level-records-contract`(`planning.md`를 데이터로 읽음)를 더합니다. `agent-fragments`, `role-policy`, `run-mode-contract`는 fragment가 그대로이지만 남겨 둡니다. 렌더된 profile이 reference를 포함하지 않는다는 점을 확인하는 용도이고 실행 비용이 작습니다.

- [ ] **Step 1: 핀과 테스트 먼저 바꾸기**
  - `rule-pins.json`:
    - 교체: RP-565(S4), RP-569(S5), RP-570(S6), RP-869(S7), RP-904(S8), RP-981(S10), RP-995(S11), RP-873(S14), RP-993(S15), RP-992(S16)
    - 삭제: RP-997, RP-998, RP-999
    - 추가: RP-1000(S9), RP-1003(S12)
  - `test-scope-contract.test.mjs`:
    - `retiredPhrases`에 T2 문구 12개를 추가합니다(P5 포함).
    - `undeterminable report and disposition`: 문구 목록을 `undeterminableReport`, `'(i) substitute the project CI full test results'`, `'(ii) disposition as unverified'`, `'full regression is not offered'`로 바꿉니다(AC-4).
    - `approved full regression runs within final mode`:
      - `expiredApproval`를 지우고 `assertOccursOnce(verification(platform), pinText('RP-569'))`로 바꿉니다(P7).
      - `decisionRules`를 `['RP-565', 'RP-869', 'RP-904', 'RP-978', 'RP-979', 'RP-1000', 'RP-980', 'RP-981']`로 바꿉니다.
      - 끝 단언을 `paragraph.endsWith([pinText('RP-981'), pinText('RP-905')].join(' '))`로 바꿉니다.
      - RP-570 1회 단언은 유지합니다.
      - Final mode에서 `[RP-971, RP-995]` 인접을 단언하는 기존 코드는 그대로 둡니다. 새 RP-995 텍스트가 적용됩니다.
      - 같은 test에 RP-1003 단언을 추가합니다: `assertPhrases(finalMode, [[pinText('RP-416'), pinText('RP-1003')].join(' ')], platform)`, `assertOccursOnce(verification(platform), pinText('RP-1003'))`(AC-5).
      - Full regression baseline 단락에 RP-873이 1회 있다는 단언을 추가합니다(AC-6).
    - `…keeps the renewed and post-assignment approval rules adjacent` test는 이름을 `approved full regression keeps the workflow decision rule after the answer rule`로 바꾸고, `['RP-979', 'RP-1000', 'RP-980']`의 연속을 단언합니다(P8).
    - `:598-604`: 끝 순서를 `[pinText('RP-415'), pinText('RP-416'), pinText('RP-1003'), ...finalReview]`로 바꿉니다(P6). 1회 단언 대상 `finalReview`(RP-416~418)는 그대로 둡니다.
    - `:417-428` RP-992와 `:447` RP-459+RP-993 단언은 코드를 바꾸지 않습니다. 핀 텍스트만 바뀝니다.
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs` → FAIL
- [ ] **Step 3: 원문 적용**
  - S4~S14를 `verification-common.md`에 적용합니다. 위치는 정확한 문장 절을 따르고, 나머지 문장은 바꾸지 않습니다.
  - S15를 4개 `handoff-prep.md`에, S16을 4개 `planning.md`에 바이트 동일하게 적용합니다.
  - `planning.md`의 렌더된 policy 문장(`:131` 부근)과 `Failure, partial completion…` 행은 바꾸지 않습니다.
- [ ] **Step 4: 생성 출력 재생성.** T1 Step 4와 같은 절차를 따릅니다.
  - manifest diff는 `verification-common.md`, `planning.md` ×4, `handoff-prep.md` ×4, 그리고 이 task가 바꾼 파일 중 manifest 대상인 항목으로 한정합니다.
  - golden `~` 줄은 설치된 verification, planning, handoff-prep reference로 한정합니다. agent profile 줄이 나오면 멈추고 보고합니다.
  - `renderingBaseline` 비교 기준은 T1 커밋이고, 차이는 위 세 reference로 한정합니다.
- [ ] **Step 5 (GREEN):** T1 Step 5와 같은 명령에 `tests/node/plan-level-records-contract.test.mjs`를 더합니다(timeout 옵션 없음).
- [ ] **Step 6: Commit:** `docs(policy): 전체 회귀를 워크플로당 한 번 결정·실행하고 Full Auto는 질문만 대신`

**Acceptance:** AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9(T2 문구), AC-10

**Tester (fresh, `mode: task`):**
- Step 5를 다시 실행합니다.
- S4~S16이 바이트 그대로인지 확인합니다.
- Approved full regression 단락 순서를 확인합니다: RP-979 → RP-1000 → RP-980 → RP-981 → RP-905로 끝남.
- RP-997, RP-998, RP-999 텍스트가 원문, fixture, 렌더 결과 어디에도 없는지 확인합니다.
- 4개 플랫폼 `planning.md` 행과 `handoff-prep.md` 문장이 바이트 동일한지 확인합니다.
- RP-417이 바뀌지 않았는지, role-policy·runtime·planning-common의 diff가 없는지 확인합니다.
- manifest, golden, `renderingBaseline` diff 범위를 확인합니다.

---

### Task 3: RP-979를 첫 final-mode 배정으로 한정 (v3, 최종 Reviewer F2, 설계 A14)

최종 Reviewer correction loop의 수정입니다. Implementer → Reviewer로 진행하고 Tester를 다시 배정하지 않습니다(`verification-common.md` Final plan Reviewer correction loop).

**Files / allowedPaths:**
- `shared/skill/references/verification-common.md`(RP-979 문장만)
- `tests/node/fixtures/rule-pins.json`(RP-979 `text`와 `origin`만)
- `tests/node/test-scope-contract.test.mjs`(`retiredPhrases` 추가만)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)
- `tests/node/plan.test.mjs`(`renderingBaseline` 값만, 차이가 있을 때만)

**Predecessors:** T1, T2

- [ ] **Step 1:** `rule-pins.json` RP-979 `text`를 S17로 바꾸고 `origin`에 이 계획의 S17 위치를 덧붙입니다. `retiredPhrases`에 T3 문구를 추가합니다.
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs` → FAIL
- [ ] **Step 3:** S17을 `verification-common.md`에 적용합니다. 나머지 문장은 바꾸지 않습니다.
- [ ] **Step 4:** T2 Step 4와 같은 절차로 생성 출력을 재생성합니다. manifest diff는 `verification-common.md`와 이 task가 바꾼 manifest 대상 파일로, golden `~` 줄은 설치된 verification reference로 한정합니다. `renderingBaseline`은 T2 커밋 대비 차이가 있을 때만 바꿉니다.
- [ ] **Step 5 (GREEN):** T2 Step 5와 같은 명령(timeout 옵션 없음)
- [ ] **Step 6: Commit** (Orchestrator 수락 후): `docs(policy): 전체 회귀 결정 인용 배정을 첫 final-mode Tester로 한정`

**Acceptance:** AC-3(새 RP-979), AC-9(T3 문구), AC-10

**검증:** Implementer의 Step 5 결과와 최종 Reviewer recheck. Tester 재배정과 전체 회귀 재실행은 없습니다(RP-1003, correction loop).

---

## 최종 검증

모든 task가 수락·커밋된 뒤, 검증된 HEAD에서 fresh `mode: final` Tester 한 명이 실행합니다. Final mode 규칙은 T2 적용 이후 원문을 따릅니다. 모든 다중 파일 명령에는 timeout 옵션을 넣지 않습니다(RP-1001).

**1. 통합 관련 테스트 (한 번의 병렬 실행)**

```
node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs tests/node/run-mode-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/language.test.mjs tests/node/profile-render.test.mjs tests/node/package-references.test.mjs tests/node/plan-level-records-contract.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/upgrade-harness.test.mjs tests/node/management-status.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/legacy-parity.test.mjs tests/node/package.test.mjs
```

| 테스트 | 출처 task |
|---|---|
| plan-level-records-contract | T2 |
| 나머지 Node 19개 | T1, T2 |
| Python `tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload`(별도 명령) | T1, T2 |

Orchestrator는 task Tester 보고에 실제로 실행된 항목이 더 있으면 출처 task와 함께 합칩니다.

**2. 모든 계약 테스트:** Orchestrator가 read-only glob으로 inventory를 만들고, 1과 겹치는 항목은 뺍니다.
- `tests/node/*contract*.test.mjs` 전체
- `tests/node/rule-pins.test.mjs`
- `tests/test_harness_contract.py`

**3. check 스크립트:** `node scripts/update-role-policy.mjs --check`, `node scripts/update-manifest.mjs --check`

**4. 재변경 파일의 관련 테스트**
- T1이 바꾸고 T2가 다시 바꾼 파일: `verification-common.md`, `rule-pins.json`, `test-scope-contract.test.mjs`, `MANIFEST.sha256`, `installed-layout-golden.json`, `plan.test.mjs`
- 이 파일들의 관련 테스트는 모두 1에 들어 있습니다.
- 기준 `a4d376c0` 이후 task Tester가 검증하지 않은 비문서 커밋이 있으면 Orchestrator가 목록을 계산해 추가합니다.

**5. 잠정 trigger 판단**
- (1) 공유 모듈: **해당**.
  - `agent-fragments.json`은 6개 역할 × 4개 플랫폼 profile의 렌더 입력입니다.
  - `verification-common.md`는 4개 플랫폼이 공유하는 렌더·설치 입력입니다.
  - `rule-pins.json`은 여러 테스트가 읽습니다.
  - 대체 검사: 이 파일들과 `lib/prompts/render.mjs`의 `renderAgentProfile` 사용처, `effective-doc.mjs` 사용처를 역의존으로 추적해 1에 없는 테스트만 추가합니다.
- (2) 통합 변경: 해당 없음(잠정). 이 브랜치로 다른 변경이 merge, rebase, cherry-pick되지 않았습니다.
- (3) 의존성·빌드·테스트 설정: 해당 없음(잠정). `rule-pins.test.mjs` 정규식은 테스트 코드이고 테스트 설정이나 runner 설정이 아닙니다.
- (4) 공개 인터페이스: 해당 없음. CLI 옵션, export, 설정 키, 테스트 파일 이름이 바뀌지 않습니다. 테스트 이름 하나만 바뀝니다.

**6. Final behavior checks (설치 표면, Orchestrator 결정)**
- 표면: CLI/TUI `node bin/arc.mjs`. 도구: `/usr/bin/expect` PTY 드라이버. 대상: 임시 HOME(`HOME`, `CODEX_HOME`)에 Claude 설치. 네트워크·실제 HOME 사용 금지.
- Tester brief는 설치된 ARC `references/verification.md`의 `UI browser acceptance checks` 절을 인용합니다.
- 확인 내용: 설치된 `skills/arc/references/verification*.md`, `planning*.md`, `handoff-prep.md`와 렌더된 Tester profile에서 RP-940, RP-1000~RP-1003, RP-565, RP-569, RP-570, RP-869, RP-873, RP-904, RP-981, RP-992, RP-993, RP-995의 정확한 문장 존재와 `retiredPhrases` 전체 부재.
- 설치에 네트워크나 실제 HOME이 필요하면 그 항목은 사유와 함께 unverified로 둡니다. 실제 에이전트의 규칙 준수는 증명하지 않습니다.

**7. 전체 회귀:** 계획에 넣지 않습니다(RP-989). Orchestrator가 final-mode Tester를 배정하기 전에 전체 회귀를 실행할지 사용자에게 한 번 묻습니다. 실행할 명령은 이 계획에 적지 않습니다.

**8. 여러 task가 함께 고치는 파일(재확인 대상):** `shared/skill/references/verification-common.md`, `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`(모두 T1, T2)

**최종 Reviewer (1회, 전체 변경, 높은 위험)**
- 모든 task가 수락되고 final-mode Tester 작업이 끝난 뒤 한 번 리뷰합니다.
- 범위:
  - 설계 U1~U4, D1~D3, AC-1~AC-10과 일치하는지
  - 새 문장과 기존 규칙의 정합성
    - RP-416, RP-417과 role-policy `review.final-plan-recheck`의 "any approved full regression is complete"
    - RP-996과 RP-1003·RP-993(R6)
    - RP-950, RP-939, RP-949와 RP-1001(R1)
    - `[approval.run-mode]`, Full Auto 표의 `Failure, partial completion…` 행과 RP-981, RP-992(R4)
    - RP-978의 "no recorded decision"과 A8
    - shard와 resume 규칙이 "한 번 실행"과 충돌하지 않는지(A9)
  - 퇴역 문구 부재
  - 4개 플랫폼 parity
  - 핀 추가, 교체, 삭제의 정확성과 P1 정규식 변경 범위
  - manifest, golden, `renderingBaseline` diff 범위
  - 금지 경로 diff 없음

## 의존 관계, 위험, 보류

- **순서:** T1 → T2 → 최종 검증 → 최종 Reviewer → T3(F2 수정) → 최종 Reviewer recheck
- **위험**
  - R1: 다중 파일 명령에 timeout이 없어지면 멈춘 테스트가 no-progress limit에서야 잡힙니다. 완화책은 설계 R1과 같습니다.
  - JSON fragment 이스케이프와 삽입 위치 실수: `agent-fragments.test` 순서 단언으로 잡습니다.
  - 핀 연속성 오류: `rule-pins` 대상 텍스트 검사로 잡습니다.
  - 생성 출력 drift(R5): golden 재생성에는 `build/native`가 필요합니다.
  - 공유 파일 때문에 T1과 T2는 병렬로 실행할 수 없습니다.
- **보류:** 없음

## 가정

- 4개 플랫폼 `planning.md` RP-992 행과 `handoff-prep.md`:80의 RP-459+RP-993 문맥은 현재 같습니다(E3, E4). 다르면 Implementer가 멈추고 보고합니다.
- `rule-pins.test.mjs`의 `categories` 목록에 `approval`, `prohibition`, `role-boundary`가 있습니다. 기존 핀이 이미 쓰고 있습니다.
- `python3`와 `build/native`가 있습니다.
- RP-1000~RP-1003은 아직 쓰이지 않았습니다.
- 다른 workflow가 이 워크트리의 manifest와 golden을 동시에 바꾸지 않습니다.

## 진행 기록

(Orchestrator가 task를 수락하고 커밋할 때마다 기록합니다.)

| Task | 커밋 | Implementer | Tester | 결과 |
|---|---|---|---|---|
| T1 | | | | |
| T2 | | | | |
| T3 | | | | |

**최종 검증**
- 전체 회귀 결정 기록: (질문, 답, HEAD)

**최종 Reviewer**

## 개정 이력

| 버전 | 날짜 | 분류 | 내용 | 승인 |
|---|---|---|---|---|
| v1 | 2026-12-06 | — | 최초 작성(Planner 초안). Orchestrator 검토: P1 정규식 확장 수용, T1/T2 분리 유지, 최종 검증 6항에 설치 표면 검사 추가 | |
| v2 | 2026-12-06 | 최종 Reviewer F2 | 설계 v3: S17(RP-979 교체), T3 폐기 문구, Task 3 추가. F1·Q1은 사용자 결정으로 후속 작업 | 사용자 승인 |
