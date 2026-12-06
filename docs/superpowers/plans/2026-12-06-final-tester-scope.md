# Final Tester 검증 범위 재정의 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** final mode의 기본 범위를 (1) 각 task 관련 테스트의 합집합을 한 번에 실행, (2) 기존 계약 테스트·check 스크립트·대체 검사, (3) Final behavior checks(도구·skill 기반 동작 검사)로 바꿉니다. 전체 회귀는 final Tester를 배정하기 전에 사용자에게 묻고(v3; 만료된 승인은 배정마다 다시 묻습니다, v5), Planner는 기본적으로 계획에 전체 회귀를 넣지 않습니다.

**Architecture:** 공유 원문 `shared/skill/references/verification-common.md`와 `planning-common.md`, 4개 플랫폼 `handoff-prep.md`의 "Verification brief inputs", `lib/prompts/agent-fragments.json`의 Tester·Planner fragment를 고칩니다. 바뀐 문장은 `tests/node/fixtures/rule-pins.json`과 `tests/node/test-scope-contract.test.mjs`로 고정합니다. 런타임과 role-policy는 바꾸지 않습니다(design A-1).

**Tech Stack:** Markdown reference, JSON fragment registry, `node:test`, Python `unittest`

**Design:** `docs/superpowers/specs/2026-12-06-final-tester-scope-design.md` (사용자 승인 2026-12-06, Full Auto 질문 처리 = 자동 "안 함")

**작성:** Planner 초안(dispatch `0f5a0a29`), Orchestrator 저장·수정(최종 검증 6·7항)

## 실행 대상과 기준

- 워크트리: `/Users/yunho/Desktop/project/arc/.claude/worktrees/configure-diagram-tiers`, 브랜치 `feat/configure-diagram-tiers`
- 수준: Planned, 위험도 높음(모든 역할이 읽는 공유 역할 계약·정책 문장, 테스트가 데이터로 읽는 핀과 golden 변경)
- 동시 작업: TUI 세로 이동 workflow(`lib/tui/interface.mjs`, `lib/tui/setup.mjs`, `tests/node/tui-*.test.mjs`, `MANIFEST.sha256`). T1–T3 경로는 겹치지 않고 T4만 `MANIFEST.sha256`을 공유하므로 직렬화합니다.

## Global Constraints

- 영어 규칙 문장은 아래 "정확한 문장"을 바이트 단위로 그대로 씁니다. 기존 핀 문장은 이 계획이 바꾸라고 한 것만 바꿉니다.
- 변경 없음: `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json`, `lib/runtime/role-dispatch-policy.mjs`(A-1), `shared/skill/references/coordination-common.md`, 4개 플랫폼 `skill/references/verification.md`, `*/agents/arc-tester.md` 템플릿, `~/.claude/skills/arc` 설치본
- reference와 fragment에 넣지 않을 문자열: `project suite`(대소문자 무관), `In final verification list the union`, `MAY run concurrently`, `even after the final Reviewer has started`, `while Reviewer and independent work continue`
- 테스트 파일에는 핀 문장을 리터럴로 쓰지 않고 `pinText('RP-xxx')`로 참조합니다.
- 새 핀은 `RP-969`부터 씁니다(스키마: `id`, `category`, `doc`, `platforms`, `text`, `origin`).
- 명령(저장소 루트): `node --test <files>`, `python3 -m unittest <modules>`, `node scripts/update-role-policy.mjs --check`, `node scripts/update-manifest.mjs --check`

## H1–H4 근거 (Planner 조사)

### H1. fragment (`lib/prompts/agent-fragments.json`)
- `tester.verification-steps`(:94) step 1의 final mode 문장과 step 6의 UI 허용 조건을 바꿉니다.
- `implementer.execution-steps`(:46) step 7, `planner.final-plan-recheck`(:70)은 변경 없음.
- `planner.task-shape`(:58, RP-499)은 O-1에 따라 바꿉니다.

### H2. 핀과 검사
- rule-pins를 읽는 테스트: `rule-pins.test.mjs`, `test-scope-contract.test.mjs`, `agent-fragments.test.mjs`:158(RP-839 → RP-944 → RP-945 순서), `role-policy.test.mjs`, `global-config.test.mjs`, `tests/test_arc_policy.py`, `tests/test_harness_contract.py`
- 바꿀 핀: RP-410(문장 교체), RP-411(삭제·퇴역), RP-483(final mode 문장만), RP-905, RP-941, RP-499(O-1)
- 그대로 둘 핀: RP-409, RP-412–RP-419, RP-459, RP-569, RP-570, RP-581, RP-839, RP-904, RP-944–RP-949

### H3. handoff-prep
- `claude|codex|gemini|grok/skill/references/handoff-prep.md`:80 "Verification brief inputs"는 플랫폼 로컬 파일입니다. RP-459가 4개 플랫폼에 있습니다. `test-scope-contract.test.mjs`:129-140, :337-343, :482-488이 검사합니다.

### H4. 인접성과 순서 단언 (`test-scope-contract.test.mjs`)
- :227-237 Final mode 다음은 Command execution, :239-249 Command execution → Suite parallelism → Read-only reverse dependency search, :319-329 Approved full regression → Full regression shards → CI substitution, :462 단락 단일성, **:494-495 Final mode 단락은 RP-415 RP-416 RP-417 RP-418로 끝나야 함**
- 새 단락 **Final behavior checks**는 Read-only 단락과 Trigger 단락 사이에 둡니다.

### 렌더와 생성 출력
- agent profile 렌더 파일은 커밋되지 않습니다(`lib/prompts/render.mjs`로 설치·테스트 시 렌더).
- 해시 고정 소비자: `MANIFEST.sha256`(`node scripts/update-manifest.mjs`, `--check`), `tests/node/fixtures/installed-layout-golden.json`(`node tests/node/fixtures/installed-layout.mjs --write`, `--diff`; `build/native` 필요)

### 기타 소비자
- `tests/test_claude_payload.py`:478-489(`### UI browser acceptance checks`, Tester profile의 `` `UI browser acceptance checks` `` 유지)
- `tests/node/run-mode-contract.test.mjs`:50-54(`[approval.run-mode]` fragment 단일성; 새 문장에 넣지 않음)
- manifest 해시 소비 테스트: `management-status.test.mjs`, `tui-package-consumer.test.mjs`, `legacy-parity.test.mjs`. `manifest.test.mjs`, `package.test.mjs`, `plan.test.mjs`, `upgrade-harness.test.mjs`는 T4 Tester가 read-only로 확인 후 포함 여부 보고

## 작성자 판단 (Planner)

| ID | 판단 | 이유 |
|---|---|---|
| P1 | (v3에서 대체: final Tester를 답이 기록된 뒤 배정) "최종 Reviewer는 답이 기록될 때까지 기다린다"를 Final mode 끝이 아니라 **Approved full regression** 단락에 둡니다. RP-417과 role-policy `review.final-plan-recheck`는 그대로 | :494-495가 Final mode 끝을 고정, role-policy 불변(A-1). AC-4도 이 단락에 요구 |
| P2 | RP-410은 같은 ID로 문장 교체, RP-411은 삭제 후 `retiredPhrases`에 추가 | A-10 |
| P3 | RP-905 교체, 옛 구절을 퇴역 문구에 추가 | 옛 규칙 재유입 방지 |
| P4 | RP-941 마지막 문장에 "final-mode combined run" 추가 | 통합 실행이 시간 한도를 넘을 때 shard로 가도록 |
| P5 | RP-839는 그대로 두고 바로 뒤에 통합 실행 shard 문장 추가 | agent-fragments.test:158 순서 단언 |
| P6 | 기록 항목은 RP-581 뒤에 새 문장 추가 | 최소 변경 |
| P7 | Tester step 6 UI 허용 조건을 "assigned UI criteria or final behavior checks"로 넓힘(핀 없음) | D2 |
| P8 | `MANIFEST.sha256`과 golden은 T4에서만 재생성. T1–T3 Tester는 manifest·golden 관련 검사를 "T4 소관, stale 예상"으로 제외 | 동시 작업과의 직렬화 |
| P9 | `installed-layout-golden.json` 재생성을 T4에 포함 | 렌더된 Tester·Planner profile 해시 소비자 |
| P10 | reference의 질문은 영어 규칙으로 쓰고 Orchestrator가 사용자 언어로 전함 | 출력 언어 정책 |
| P12 | 새 핀 `origin`은 `"docs/superpowers/specs/2026-12-06-final-tester-scope-design.md <D번호>"` 또는 `"tests/node/test-scope-contract.test.mjs"` | 기존 관례 |

## 사용자 결정 (2026-12-06)

- **O-1. Planner fragment `planner.task-shape` 갱신: 포함(사용자 결정).** 포함 시 RP-499 갱신, RP-990·RP-991 추가, 렌더된 4개 플랫폼 Planner profile 변경.
- **O-2. Full Auto 게이트 표에 행 추가(4개 `*/skill/references/planning.md`): 포함(사용자 결정).** 포함 시 RP-992 추가. 제외 시 T2의 해당 단계·RP-992·planning.md 4개를 allowedPaths와 manifest 대상에서 뺍니다.

---

## 정확한 문장 (영어 원문, 바이트 그대로)

### V1. `verification-common.md` **Final mode** 단락(:12)

RP-409와 `A fix during final verification adds one fresh final-mode recheck below.`는 그대로 둡니다. 그 뒤의 `Run (1) … (4) substitute checks for applicable triggers.`와 `Final mode does not rerun the union of tests that task Tester already passed.` 두 문장을 아래 네 문장으로 바꿉니다. 뒤의 RP-412–RP-418은 그대로 둡니다.

```
Run (1) all contract tests, (2) all check scripts, (3) the combined related tests, (4) the related tests of re-changed files that (3) does not already include, (5) substitute checks for applicable triggers and (6) the final behavior checks under **Final behavior checks** below. The combined related tests are the union of the related tests that each task Tester actually ran or that its brief listed, with duplicates removed and without per-task grouping, run as one combined run under **Suite parallelism** below. Orchestrator builds the combined list from the task Tester reports and the plan, records each item's source task and cites the list in the brief; Tester cross-checks it read-only and MAY add items only within the three categories above with reasons. When recorded prior run times predict that the combined run will exceed one command's time limit, the time-limit chunk rule under **Suite parallelism** below applies; when they predict that it will exceed one Tester's time limit for its route, Orchestrator MAY split it under **Full regression shards** below.
```

핀: RP-410(첫 문장으로 교체, role-boundary), RP-969(둘째, role-boundary), RP-970(셋째, role-boundary), RP-971(넷째, approval)

### V2. **Suite parallelism** 마지막 문장(RP-941 끝부분)

- 전: `… it follows **Full regression shards** below for an approved full regression and otherwise the unverified-check choice above.`
- 후: `… it follows **Full regression shards** below for an approved full regression or the final-mode combined run and otherwise the unverified-check choice above.`

RP-941 text도 같이 갱신합니다.

### V3. 새 단락 **Final behavior checks**

위치: `Read-only reverse dependency search …` 단락(:18) 바로 뒤, `**Trigger substitute checks**` 단락 바로 앞. 단락 하나, 앞뒤 빈 줄.

```
**Final behavior checks** verify the changed behavior directly with tools and skills, in addition to the tests of final mode. Orchestrator builds the list from the user-observable criteria of the plan or spec and the changed surfaces (web UI, TUI, CLI, API or library, documents or policy) and cites it in the brief; each item states the criterion ID, surface, tool or skill, command or entry point, allowed interactions, test-data scope, evidence to keep (screenshot, screen capture or output log) and gate state. Candidates are only tools and skills already available on the assigned Tester's route: for a web UI, a browser skill or CLI such as `agent-browser` or the `browser-playwright-chromium` service; for a TUI, a PTY driver such as `expect` or `script` or a PTY library already installed in the project; for a CLI, real invocations with a temporary HOME and working directory under the brief's temporary location; and any skill whose SKILL.md the brief cites by absolute path, which Tester reads as data. Browser services and network use follow the gates under [Bridge tool access](coordination-common.md#coordination-bridge-tool-access) unchanged: a `conditional` service is used only after `toolAccess.conditions` returns `allow`, and the native route only requests the Chromium service through `start-host-service`. Checks that launch an app or a browser follow [UI browser acceptance checks](verification.md#ui-browser-acceptance-checks), and the brief cites that section. Tester installs, enables or configures nothing and adds no dependency; an item whose gate is `held` or `unmeasured`, whose tool is missing or whose skill Tester cannot read stays unverified with its reason. A change with no user-observable surface, such as documents or policy only, lists none with the reason. Behavior checks add evidence and replace no test; task mode is unchanged.
```

핀: RP-972(1문장, role-boundary), RP-973(2문장, role-boundary), RP-974(3문장, permission), RP-975(4문장, permission), RP-976(6문장, prohibition), RP-977(8문장, role-boundary). Implementer는 링크 앵커가 실제 heading과 맞는지 확인하고, 다르면 실제 앵커를 쓰고 보고합니다.

### V4. **Approved full regression** 단락(:44) 마지막 문장 교체

- 전: `Plan work without that approval states "full regression not run" in one line of the final report and adds no question; **Undeterminable scope** above still applies.`
- 후(다섯 문장):

```
When final mode starts and the workflow has no recorded full regression decision, Orchestrator asks the user once whether to run full regression as well, attaching only facts without a recommendation: the full regression command set discovered read-only from the same sources, recorded prior run times when present and known environment limits; a recorded explicit approval or refusal is not asked again. Orchestrator dispatches the final-mode Tester without waiting for the answer, and the final Reviewer waits until the answer is recorded. Orchestrator records the question, the answer and the verified HEAD in the canonical handoff record and the plan-level progress record. In Full Auto, Orchestrator does not ask, records `auto-decided (Full Auto)` with the decision not to run full regression, and the final report states "full regression not run (Full Auto auto-decision)". Plan work without that approval states "full regression not run (<reason>)" in one line of the final report; **Undeterminable scope** above still applies.
```

핀: RP-978(approval), RP-979(approval), RP-980(role-boundary), RP-981(approval), RP-905(마지막 문장으로 갱신)

### V5. **Full regression shards** 단락(:46) 끝에 추가

```
Orchestrator MAY split the final-mode combined run under the same rules, using the combined related-test list at the verified HEAD as the inventory; final behavior checks stay with the current final-mode Tester and are never sharded.
```

핀: RP-982(approval)

### V6. `### UI browser acceptance checks` 공유 단락(:105) 끝에 추가

```
These rules also apply to final behavior checks that launch an app or a browser.
```

핀: RP-983(role-boundary)

### V7. Verification lifecycle 단락(:135, RP-581 뒤)에 추가

```
Record the full regression question, its answer or Full Auto auto-decision and the verified HEAD there as well.
```

핀: RP-984(approval)

### F1. `tester.verification-steps` step 1

- 전: `In final mode, run all contract tests, all check scripts, the brief's re-changed-file tests and substitute checks for applicable triggers at the verified HEAD.`
- 후(RP-985): `In final mode, at the verified HEAD, run all contract tests, all check scripts, the brief's combined related tests as one combined run, the brief's re-changed-file tests not already in that list and substitute checks for applicable triggers, then the brief's final behavior checks.`
- `Use approved structural/consistency checks for policy/configuration.` 바로 뒤(RP-986): `Run final behavior checks only with tools and skills already available on your route and only within the brief's gate states, following installed ARC \`references/verification.md\` Final behavior checks; install, enable or configure nothing, leave an unavailable or gated item unverified with its reason, and never let a behavior check replace a test.`
- `…run isolated or base reruns only when Orchestrator sends them after every shard has reported.` 바로 뒤(RP-987): `A shard of the final-mode combined run works the same way and includes no final behavior checks.`
- RP-483 text는 final mode 문장만 RP-985로 바꿔 갱신. 핀 문서 `agent:tester`, 4개 플랫폼.

### F2. `tester.verification-steps` step 6 앞부분 (핀 없음)

- 전: `6. Only with assigned UI criteria and a brief citation to …`
- 후: `6. Only with assigned UI criteria or final behavior checks and a brief citation to …`

### P-A. `planning-common.md`:191

`Include the provisional trigger judgment with the substitute-check list and reasons in the plan's final verification section.` 바로 뒤:

```
The final verification section also lists the combined related tests with each item's source task, all contract tests and check scripts, and the planned final behavior checks with their tools or skills and assumed gate states, or none with the reason. Unless the user's request explicitly asks for full regression, the plan names no full regression command and states that Orchestrator asks the user whether to run full regression when final verification starts; Orchestrator's plan review returns a plan that adds full regression without that request.
```

핀: RP-988(role-boundary), RP-989(approval), 문서 `planning`

### P-B. `planner.task-shape` (O-1)

- 전: `In final verification list all contract tests and check scripts, expected cross-task file overlap that may need recheck, and a provisional trigger judgment with the substitute-check list and reasons.`
- 후:

```
In final verification list the combined related tests with each task source, all contract tests and check scripts, expected cross-task file overlap that may need recheck, a provisional trigger judgment with the substitute-check list and reasons, and planned final behavior checks with tools or skills and assumed gates, or none with the reason. Unless the user explicitly requested full regression, list no full regression command and state that Orchestrator asks the user about full regression when final verification starts.
```

핀: RP-990, RP-991(`agent:planner`). RP-499 text 갱신.

### P-C. Full Auto 표 행 (O-2)

4개 `planning.md`에서 `| Non-blocking final Reviewer finding disposition | …` 행 바로 아래:

```
| Full regression question at final-mode entry | auto | Not run; record `auto-decided (Full Auto)` and report "full regression not run (Full Auto auto-decision)" |
```

핀: RP-992(approval, `planning`)

### H-A. 4개 `handoff-prep.md`:80

RP-459 문장 바로 뒤:

```
A `mode: final` brief also cites the combined related-test list with each item's source task, the final behavior check list with each item's tool or skill and gate state, or none with the reason, and the full regression decision state: pending, approved, refused or Full Auto auto-decision.
```

핀: RP-993(role-boundary, `handoff-prep`)

---

### Task 1: verification 공유 원문과 Tester fragment (D1, D2, D3)

**Files / allowedPaths:** `shared/skill/references/verification-common.md`, `lib/prompts/agent-fragments.json`, `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`

**Predecessors:** 없음

**Consumers:** `rule-pins.json`(RP-410/411/483/905/941), `test-scope-contract.test.mjs`(:29-42 퇴역 문구, :148-184, :239-249, :309-329, :490-496), `agent-fragments.test.mjs`:146-162, `test_claude_payload.py`:478-489, 렌더된 4개 Tester profile, golden·manifest(T4)

**Related tests:** `test-scope-contract`, `rule-pins`, `agent-fragments`, `role-policy`, `global-config`, `instruction-layout`, `instruction-language`, `run-mode-contract`(Node); `tests.test_arc_policy`, `tests.test_harness_contract`, `tests.test_claude_payload`(Python)

- [ ] **Step 1: 핀과 테스트 먼저 작성**
  - `rule-pins.json`: RP-410, RP-483, RP-905, RP-941 갱신, RP-411 삭제, RP-969–RP-987 추가
  - `test-scope-contract.test.mjs`
    - `retiredPhrases`에 `'Final mode does not rerun the union of tests that task Tester already passed.'`, `"the brief's re-changed-file tests and substitute checks for applicable triggers at the verified HEAD"`, `'in one line of the final report and adds no question'` 추가
    - 새 test `final mode runs six categories with the combined related tests`: 플랫폼마다 `findParagraph(testScope, '**Final mode**')`가 `['RP-410','RP-969','RP-970','RP-971'].map(pinText).join(' ')`를 포함하고 verification 안에서 한 번만 나옴
    - 새 test `final behavior checks paragraph sits between reverse dependency search and trigger substitute checks`: `**Final behavior checks**` 단락 정확히 1개, 앞 단락 `Read-only reverse dependency search`, 뒤 단락 `substituteHeading`, RP-972–RP-977 모두 포함
    - `approved full regression follow-up` 확장: RP-978–RP-981 포함, `pinText('RP-905')`로 끝남, `'adds no question'` 없음
    - shards 단락이 RP-982 포함; `assertOccursOnce(verification(platform), pinText('RP-983'))`, RP-984도 같음
    - 렌더된 Tester의 `1. ` 줄에 RP-985, RP-986, RP-987이 각각 한 번(순서 985 < 986 < 987), profile 전체에서도 한 번; `6. ` 줄에 `or final behavior checks`; Tester 외 5개 역할 렌더에 RP-985·RP-986 없음
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs` → FAIL
- [ ] **Step 3:** V1–V7을 `verification-common.md`에, F1·F2를 `agent-fragments.json`에 적용(JSON 이스케이프 유지)
- [ ] **Step 4 (GREEN):**
  - `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/run-mode-contract.test.mjs`
  - `python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload`
  - `node scripts/update-role-policy.mjs --check`
- [ ] **Step 5: Commit** (Orchestrator 수락 후): `docs(policy): final mode를 관련 테스트 통합 실행과 동작 검사로 재정의`

**Acceptance:** AC-1, AC-2, AC-3, AC-4, AC-6

**Tester (fresh, `mode: task`):** Step 4 실행, diff 범위, RP-415–RP-418 Final mode 끝 순서와 role-policy 불변 확인, manifest·golden 검사 제외 사유 보고(P8)

---

### Task 2: planning 공유 원문, Planner fragment, Full Auto 행 (D4, Q1)

**Files / allowedPaths:** `shared/skill/references/planning-common.md`, `lib/prompts/agent-fragments.json`(O-1), `claude|codex|gemini|grok/skill/references/planning.md`(O-2), `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`

**Predecessors:** T1

**Consumers:** RP-499, `agent-fragments.test.mjs`:176-198, `test-scope-contract.test.mjs`:337-343, `run-mode-contract.test.mjs`:30-47, 렌더된 Planner profile, golden·manifest(T4)

**Related tests:** `test-scope-contract`, `rule-pins`, `agent-fragments`, `run-mode-contract`, `instruction-layout`, `instruction-language`, `role-policy`, `global-config`; `tests.test_arc_policy`, `tests.test_harness_contract`

- [ ] **Step 1:** RP-988, RP-989 추가; (O-1) RP-499 갱신, RP-990·RP-991 추가; (O-2) RP-992 추가. 새 test `planning final verification excludes full regression by default`: 플랫폼마다 `effectiveText(platform,'planning')`에 RP-988·RP-989 각각 한 번; (O-2) `effectiveSection(platform,'planning','## Full Auto run mode')`에 RP-992; (O-1) 렌더된 Planner에 RP-990·RP-991 각각 한 번, Architect·Tester 렌더에는 없음
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs` → FAIL
- [ ] **Step 3:** P-A; (O-1) P-B; (O-2) P-C를 4개 파일에 같게 적용
- [ ] **Step 4 (GREEN):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/run-mode-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs`, `python3 -m unittest tests.test_arc_policy tests.test_harness_contract`, `node scripts/update-role-policy.mjs --check`
- [ ] **Step 5: Commit:** `docs(policy): 계획 최종 검증에서 전체 회귀를 기본 제외하고 동작 검사 계획 요구`

**Acceptance:** AC-5, O-1·O-2 반영

**Tester (fresh, `mode: task`):** Step 4 실행, 4개 planning.md 새 행 동일성, role-policy managed 구간 불변, `In final verification list the union` 부재

---

### Task 3: 4개 플랫폼 handoff-prep "Verification brief inputs"

**Files / allowedPaths:** `claude|codex|gemini|grok/skill/references/handoff-prep.md`, `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`

**Predecessors:** T2

**Consumers:** `test-scope-contract.test.mjs`:129-140, :337-343, :482-488, :520-524(새 링크 넣지 않음), `tests/test_arc_policy.py`(`HANDOFF_FILES`), golden·manifest(T4)

- [ ] **Step 1:** RP-993 추가, `planner and brief inputs` test 확장(Verification brief inputs 절이 `[pinText('RP-459'), pinText('RP-993')].join(' ')` 포함)
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs` → FAIL
- [ ] **Step 3:** H-A를 4개 파일 RP-459 바로 뒤에 같게 삽입
- [ ] **Step 4 (GREEN):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs`, `python3 -m unittest tests.test_arc_policy tests.test_harness_contract`
- [ ] **Step 5: Commit:** `docs(handoff): final 검증 brief 입력에 통합 테스트·동작 검사·전체 회귀 결정 상태 추가`

**Acceptance:** AC-7

**Tester (fresh, `mode: task`):** Step 4 실행, 4개 플랫폼 삽입 문장 바이트 동일성

---

### Task 4: `MANIFEST.sha256`과 installed layout golden 재생성

**Files / allowedPaths:** `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만)

**Predecessors:** T1, T2, T3

**직렬화 조건:** TUI workflow에 manifest 대상 경로의 미커밋 변경이 없고, 그쪽 manifest task와 동시에 실행하지 않고, 어느 쪽도 final mode 중이 아닐 때만 시작합니다. TUI 쪽 manifest 커밋이 먼저 들어가 이 계획의 파일까지 반영했다면 Step 1이 PASS하며, 그때는 manifest를 no-change로 수락하고 golden만 처리하고 그 사실을 기록합니다.

**Consumers:** `manifest.test.mjs`, `installed-layout-golden.test.mjs`, `management-status.test.mjs`, `tui-package-consumer.test.mjs`, `legacy-parity.test.mjs`(+ Tester 확인 후 `package`, `plan`, `upgrade-harness`)

- [ ] **Step 1:** `node scripts/update-manifest.mjs --check` → FAIL 예상
- [ ] **Step 2:** `node scripts/update-manifest.mjs`. diff는 T1–T3 원본 항목(verification-common.md, planning-common.md, agent-fragments.json, handoff-prep.md ×4, planning.md ×4(O-2))으로 한정. 그 밖의 항목이 나오면 멈추고 보고
- [ ] **Step 3:** `node tests/node/fixtures/installed-layout.mjs --diff`(기대: `~` 줄이 위 reference와 렌더된 `agents/arc-tester.*`·`agents/arc-planner.*`로 한정, 증거로 보고) → `node tests/node/fixtures/installed-layout.mjs --write`. `build/native`가 없으면 environment block
- [ ] **Step 4:** `node scripts/update-manifest.mjs --check`, `node --test tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/management-status.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/legacy-parity.test.mjs`. `listen EPERM`만으로 실패하면 환경 문제로 보고
- [ ] **Step 5: Commit:** `chore(manifest): final Tester 범위 변경에 맞춰 manifest와 설치 golden 갱신`

**Acceptance:** AC-8의 manifest 부분, golden diff 예상 범위, 2개 파일 외 변경 없음

**Tester (fresh, `mode: task`):** Step 4 재실행, Step 3 `--diff` 재확인, 추가 소비자 포함 여부 보고

---

### Task 5: `tests/node/plan.test.mjs` 렌더 기준 해시 갱신 (실행 중 개정 v2)

**개정 사유:** 최종 Tester(`40e275ee`)가 공유 모듈 trigger 대체 검사에서 `tests/node/plan.test.mjs:248`의 `renderingBaseline` 8개 실패를 찾았습니다. 기준 커밋 `4d360fa3` 스냅샷에서는 8개 모두 통과합니다. 이 값은 Codex·Claude 렌더 결과(profile, skill reference, global 변경) 전체의 SHA-256이라 T1–T3 문장 변경을 그대로 반영합니다. 영향 표에서 빠진 소비자이며, 사용자가 T5 추가를 승인했습니다(2026-12-06).

**Files / allowedPaths:** `tests/node/plan.test.mjs`(`renderingBaseline` 8개 값만)

**Predecessors:** T1, T2, T3, T4

- [ ] **Step 1 (RED):** `node --test --test-name-pattern="preserves public rendering baseline" tests/node/plan.test.mjs` → 8 FAIL
- [ ] **Step 2:** 기준 커밋과 현재 HEAD의 렌더 결과(`observed`)를 각 키별로 비교해 차이가 T1–T3가 바꾼 skill reference(`verification-common`, `planning-common`, `planning`, `handoff-prep`)와 렌더된 Tester·Planner profile로 한정됨을 확인합니다. 그 밖의 차이가 있으면 멈추고 보고합니다. 비교용 임시 스크립트는 저장소 밖에 둡니다.
- [ ] **Step 3:** `renderingBaseline`의 8개 해시만 현재 값으로 바꿉니다. 다른 줄은 바꾸지 않습니다.
- [ ] **Step 4 (GREEN):** `node --test tests/node/plan.test.mjs`
- [ ] **Step 5: Commit:** `test(plan): final Tester 범위 변경에 맞춰 렌더 기준 해시 갱신`

**Tester (fresh, `mode: task`):** Step 4 재실행, diff가 8개 해시 줄로 한정됨, 렌더 차이 범위 독립 재확인

---

## 실행 중 개정 v3: 질문 시점과 전체 회귀 범위

**사유(사용자 요청 2026-12-06):** final Tester 배정 **전에** 전체 회귀 여부를 묻고, 승인하면 전체 회귀가 통합 실행을 대신하며, 거절하면 통합 실행만 한다. 전체 회귀 명령 세트는 고정 명령이 아니라 프로젝트 지시 파일·package scripts·러너 설정·CI 정의에서 찾으므로, 세트가 실행하지 않는 관련 테스트(예: 이 저장소의 Python `tests/*.py`)는 승인 시에도 따로 실행한다. 설계 v3 D3, AC-4 참조.

### 정확한 문장 v3 (영어 원문, 바이트 그대로)

**E1. "One assignment performs one mode" 예외 삭제** — `verification-common.md`:8, 4개 `handoff-prep.md`:80, `tester.verification-steps` step 1(RP-483 안)
- 전: `One assignment performs one mode; the only exception is the approved full regression follow-up in final mode.`
- 후: `One assignment performs one mode.`
- 핀: RP-456, RP-506, RP-507 text를 후 문장으로 갱신, RP-483 해당 부분 갱신. 짧아진 문장이 occurrence 검사와 충돌하면 Implementer가 멈추고 보고합니다.

**E2. Final mode 단락(RP-971 바로 뒤)에 추가 (RP-995, `verification`, 4개 플랫폼)**
```
When the user approved full regression before the final-mode Tester was assigned, the approved full regression command set replaces (1), (3) and (4) for every test file it collects: the final-mode Tester runs that set in final mode instead of the combined run, and still runs the items of (1), (3) and (4) that no command in that set collects; (2), (5) and (6) are unchanged.
```

**E3. Approved full regression 첫 문장 (RP-565 갱신)**
- 전: `**Approved full regression** requires explicit user approval, and the current final-mode Tester runs it as a follow-up; no new Tester is assigned except shard Testers under **Full regression shards** below.`
- 후: `**Approved full regression** requires explicit user approval, and the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below.`

**E4. RP-978 갱신**
```
Before Orchestrator assigns the final-mode Tester and when the workflow has no recorded full regression decision, Orchestrator asks the user once whether to run full regression, attaching only facts without a recommendation: the full regression command set discovered read-only from the same sources, the related tests that set does not collect, recorded prior run times when present and known environment limits; a recorded explicit approval or refusal is not asked again.
```

**E5. RP-979 갱신**
```
Orchestrator assigns the final-mode Tester only after the answer is recorded and cites the decision, the command set and the related tests that set does not collect in the brief.
```

**E6. Full regression baseline (RP-873 갱신)**
- 전: `…; when approval comes during final mode, it dispatches it alongside the approved full regression follow-up; …`
- 후: `When approval comes before execution, Orchestrator dispatches it together with the first Implementer; when approval comes at the question before final mode, it dispatches it together with the final-mode Tester; in neither case does it hold an Implementer, task checks or final-mode checks to wait for it.`

**E7. Tester fragment step 1, RP-985 바로 뒤 (RP-996, `agent:tester`, 4개 플랫폼)**
```
When the brief cites an approved full regression, run its command set in place of the combined run, the re-changed-file tests and the contract tests, and also run the items of those three that the brief lists as not collected by that set.
```

**E8. handoff-prep RP-993 갱신(4개 파일)**
```
A `mode: final` brief also cites the combined related-test list with each item's source task, the final behavior check list with each item's tool or skill and gate state, or none with the reason, and the recorded full regression decision: approved with its command set and the related tests that set does not collect, refused or Full Auto auto-decision.
```

**E9. "when final verification starts" → "before the final-mode Tester is assigned"**
- RP-989(`planning-common.md`): `…states that Orchestrator asks the user whether to run full regression before the final-mode Tester is assigned; Orchestrator's plan review returns a plan that adds full regression without that request.`
- RP-991(Planner fragment)과 RP-499 안의 같은 문장: `…state that Orchestrator asks the user about full regression before the final-mode Tester is assigned.`

**E10. Full Auto 표 행 (RP-992 갱신, 4개 `planning.md`)**
```
| Full regression question before final-mode assignment | auto | Not run; record `auto-decided (Full Auto)` and report "full regression not run (Full Auto auto-decision)" |
```

**테스트:** `test-scope-contract.test.mjs`의 `approved full regression follow-up` 테스트를 v3 내용으로 갱신(이름 변경 허용: `approved full regression runs within final mode`). RP-995가 Final mode 단락에 한 번, RP-996이 렌더된 Tester step 1에 한 번(RP-985 뒤) 있고 다른 역할 렌더에 없음을 단언합니다. `retiredPhrases`에 `the only exception is the approved full regression follow-up in final mode`, `runs it as a follow-up`, `alongside the approved full regression follow-up`, `without waiting for the answer`, `when final verification starts`, `at final-mode entry`를 추가합니다. 테스트 파일에는 핀 문장을 리터럴로 쓰지 않습니다(퇴역 문구 목록은 기존 관례를 따름).

### Task 6: v3 문장·핀·테스트 적용

**Files / allowedPaths:** `shared/skill/references/verification-common.md`, `shared/skill/references/planning-common.md`, `lib/prompts/agent-fragments.json`, `claude|codex|gemini|grok/skill/references/handoff-prep.md`, `claude|codex|gemini|grok/skill/references/planning.md`, `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`

**Predecessors:** T1–T5

- [ ] **Step 1:** 핀·테스트 먼저(RP-456/483/499/506/507/565/873/978/979/989/991/992/993 갱신, RP-995·RP-996 추가, 위 테스트 변경)
- [ ] **Step 2 (RED):** `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs` → FAIL
- [ ] **Step 3:** E1–E10 적용(4개 플랫폼 동일, JSON 이스케이프 유지)
- [ ] **Step 4 (GREEN):** T1 Step 4 node 8개 파일, `python3 -m unittest tests.test_arc_policy tests.test_harness_contract`, `node scripts/update-role-policy.mjs --check` (manifest 관련 실패는 T7 전 예상)
- [ ] **Step 5: Commit:** `docs(policy): 전체 회귀 질문을 final Tester 배정 전으로 옮기고 승인 시 통합 실행 대체`

**Tester (fresh, `mode: task`):** Step 4 재실행, E1–E10 바이트 대조, 4개 플랫폼 동일성, 퇴역 문구 부재, 핀 연속성

### Task 7: manifest·설치 golden·렌더 기준 해시 재생성

**Files / allowedPaths:** `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만), `tests/node/plan.test.mjs`(`renderingBaseline` 8개 값만)

**Predecessors:** T6

- [ ] **Step 1:** T4 Step 1–3과 같은 절차(manifest diff는 T6 원본으로 한정, golden `~` 줄은 그 reference와 렌더된 `agents/arc-tester.*`·`agents/arc-planner.*`로 한정)
- [ ] **Step 2:** T5 Step 2–3과 같은 절차(T6 커밋 직전 HEAD `83fc1320` 스냅샷과 현재 HEAD의 렌더 결과를 비교해 차이가 T6 효과(Tester·Planner profile과 바뀐 reference)로 한정됨을 확인)
- [ ] **Step 3:** `node scripts/update-manifest.mjs --check`, `node --test tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/upgrade-harness.test.mjs tests/node/management-status.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/legacy-parity.test.mjs`, `python3 -m unittest tests.test_arc_policy`
- [ ] **Step 4: Commit:** `chore(manifest): 전체 회귀 질문 시점 변경에 맞춰 manifest·설치 golden·렌더 기준 해시 갱신`

**Tester (fresh, `mode: task`):** Step 3 재실행, diff 범위, 렌더 차이 독립 확인

---

## 실행 중 개정 v4: 전체 회귀 실패 해결

**사유(사용자 지시 2026-12-06: "전체 회귀 돌리고 나서 실패한 테스트들에 대해 해결해"):** 최종 Tester(`9072c618`, HEAD `e0a93e33`)의 전체 회귀 결과는 다음과 같습니다.
- `listen EPERM` 9건과 visual companion 1건은 sandbox에서만 나는 실패입니다. Orchestrator가 사용자 승인 방침에 따라 sandbox 밖에서 재실행했고 모두 통과했습니다.
- 시간 초과 7개 파일은 brief가 지정한 `--test-timeout=120000`이 파일 단위에도 적용되어 생긴 취소입니다. 옵션 없이 병렬로 재실행하면 275개가 모두 통과합니다.
- 실제 실패는 `tests/test_claude_payload.py:545` 1건입니다. `shared/skill/references/coordination-common.md:101`의 일반 동사 `yields`가 옛 대기 지시어 `yield` 금지 검사에 걸렸습니다. 기준 커밋에서도 실패하며, 원인은 `d872bc7a`입니다.

### Task 8: `coordination-common.md` 문구 수정

**Files / allowedPaths:** `shared/skill/references/coordination-common.md`(아래 한 단어), `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만), `tests/node/plan.test.mjs`(`renderingBaseline` 값만, 영향이 있을 때만)

**Predecessors:** T1–T7

- [ ] **Step 1 (RED):** `python3 -m unittest tests.test_claude_payload` → 1 FAIL(`test_claude_skill_brief_requires_review_artifact_external_skills_and_waits`)
- [ ] **Step 2:** `Supplying either key for a role other than its designated role yields \`invalid_request\`.` → `Supplying either key for a role other than its designated role returns \`invalid_request\`.`(그 밖의 문구는 바꾸지 않음. 핀 없음)
- [ ] **Step 3:** T7 절차로 manifest(대상 1개 항목)와 golden(`~` 줄은 설치된 `coordination*.md`로 한정)을 재생성하고, `plan.test.mjs` 렌더 기준이 바뀌면 같은 비교 절차로 값만 갱신
- [ ] **Step 4 (GREEN):** `python3 -m unittest tests.test_claude_payload tests.test_arc_policy tests.test_harness_contract`, `node scripts/update-manifest.mjs --check`, `node --test tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs`
- [ ] **Step 5: Commit:** `fix(skill): coordination 문구의 yields를 returns로 바꿔 대기 지시어 검사 통과`

**Tester (fresh, `mode: task`):** Step 4 재실행, diff 범위

**최종 검증 재확인:** T8 커밋 뒤 fresh `mode: final` Tester가 해결한 실패, T8 변경 파일의 관련 테스트, 첫 최종 Tester가 실행하지 못한 Final behavior checks(설치된 ARC `references/verification.md`의 `UI browser acceptance checks` 절 인용)를 검사합니다. 기록된 전체 회귀 승인은 HEAD가 바뀌어도 이 재확인 범위에는 적용하지 않습니다. 앞선 전체 회귀 결과와 sandbox 밖 재실행 결과를 증거로 재사용합니다.

## 실행 중 개정 v5: 최종 리뷰 F-1·F-2 반영

**사유:** 최종 Reviewer(`33ba6a2d`, HEAD `97b10765`)가 changes-required를 냈습니다(cooperative finding `harness-review-final-1:failure`).
- F-1: `verification-common.md` **Full regression shards** 단락(RP-470, RP-471, RP-474)이 v3에서 폐지한 follow-up 배정을 아직 전제합니다. Tester fragment RP-494와 RP-987은 `shard:`가 있는 brief를 shard만 실행하도록 제한하므로, 현재 final-mode Tester가 check 스크립트, 대체 검사, 동작 검사를 건너뛸 수 있습니다.
- F-2: final-mode Tester 배정 뒤에 나온 전체 회귀 승인(**Undeterminable scope** (i))과 HEAD 변경으로 만료된 승인의 재실행을 누가 맡는지, baseline을 언제 배정하는지 규칙이 없습니다.
- 사용자 결정(2026-12-06): F-1은 v5 개정으로 수정합니다. F-2는 "final Tester의 범위는 전체 회귀 또는 관련 통합 테스트 둘 중 하나"라는 원칙으로 정리합니다. 재확인을 포함해 배정마다 만료된 승인은 다시 묻고, 배정 뒤 승인은 새 `mode: final` Tester가 baseline과 함께 실행합니다. Q-1은 수정 커밋 뒤 새 HEAD에서 전체 회귀를 다시 실행합니다.
- 함께 반영하는 nit: N-3(handoff-prep 중복 인용), N-4(Full Auto 문장 조건). N-1·N-2는 Orchestrator가 문서에서 직접 고쳤습니다. N-5(RP-994 번호 비어 있음)는 동작 영향이 없어 그대로 둡니다.

### 정확한 문장 v5 (영어 원문, 바이트 그대로)

**G1. RP-470 교체 (`verification-common.md` Full regression shards):**
> The current final-mode Tester runs one shard within its final-mode assignment together with its other final-mode checks, and its brief adds `shard: <id> of <n>`, its shard's files or command and the manifest; each other shard goes to a fresh shard Tester whose `mode: final` brief adds `shard: <id> of <n>`, the shard's files or command and the manifest.

**G2. RP-471 삭제** (문장과 핀 모두. G1에 합쳐짐)

**G3. RP-472 교체:**
> Each fresh shard Tester runs only its shard with no other final-mode checks, reports the files it actually ran and classifies failures only by the static check under **Baseline** below.

**G4. RP-474 교체:**
> Orchestrator reserves the whole shard batch under [limits](limits.md#counting-and-reservations) and serializes shards that do not fit; each fresh shard Tester is a created and active instance, and the current final-mode Tester's shard adds none.

**G5. RP-494 두 번째 문장 교체 (`agent-fragments.json` Tester):** 첫 문장("Run each multi-file suite command …report the reason.")은 그대로 두고, "A brief with `shard: <id> of <n>` limits final mode …" 문장을 다음 두 문장으로 바꿉니다.
> A brief with `shard: <id> of <n>` and no other final-mode checks limits final mode to that shard: run only its listed files or command, report the files actually run and classify failures only by the static base check; run isolated or base reruns only when Orchestrator sends them after every shard has reported. A brief that adds `shard: <id> of <n>` to the other final-mode checks runs that shard in place of the commands the shard manifest covers and still runs every other final-mode check, including final behavior checks.

**G6. RP-987 교체:**
> A fresh shard Tester's shard of the final-mode combined run works the same way and includes no final behavior checks.

**G7. RP-565 교체 (Approved full regression 첫 문장):**
> **Approved full regression** requires explicit user approval, and the final-mode Tester runs it within final mode under **Final mode** above; no new Tester is assigned except shard Testers under **Full regression shards** below and the fresh final-mode Tester for an approval given after assignment below.

**G8. 새 핀 RP-997 (RP-979 바로 뒤, 같은 단락):**
> Before each later final-mode Tester assignment, including a recheck, when the recorded approval has expired because HEAD changed, Orchestrator asks again under the same rules: on approval that Tester runs the approved full regression in final mode in place of the combined run or the recheck's related tests and still runs the items that no command in the set collects; on refusal it runs the combined run or, for a recheck, the recheck scope.

**G9. 새 핀 RP-998 (RP-997 바로 뒤):**
> A full regression approved after the final-mode Tester was assigned, such as under **Undeterminable scope** above, goes to a fresh `mode: final` Tester whose scope is the approved full regression command set and the items that no command in that set collects, and Orchestrator dispatches the full regression baseline together with it unless a baseline for the same base and command set has completed.

**G10. RP-873 교체 (Full regression baseline):**
> When approval comes before execution, Orchestrator dispatches it together with the first Implementer; when approval comes at the question before a final-mode assignment, it dispatches it together with that final-mode Tester; when approval comes after the final-mode Tester was assigned, it dispatches it together with the fresh final-mode Tester that runs the full regression; in no case does it hold an Implementer, task checks or final-mode checks to wait for it.

**G11. RP-981 교체 (N-4):**
> In Full Auto, instead of asking that question, Orchestrator records `auto-decided (Full Auto)` with the decision not to run full regression, and the final report states "full regression not run (Full Auto auto-decision)".

**G12. RP-459 교체 (N-3, 4개 `handoff-prep.md`):** "the full regression approval record when present, "를 뺍니다(RP-993의 "recorded full regression decision"과 중복).
> A `mode: final` brief also cites the provisional trigger judgment with reasons, integration history, reused evidence with its commit or tree hash, the full regression baseline dispatch, log paths and state when present, and the re-changed-file list.

**G13. RP-993 첫머리 (N-3):** "A `mode: final` brief also cites the combined related-test list …" → "The same brief also cites the combined related-test list …"(나머지 그대로)

**G14. `retiredPhrases` 추가 (`tests/node/test-scope-contract.test.mjs`):** `'as its follow-up'`, `"Tester's follow-up brief"`, `'the follow-up adds none'`, `'approval comes at the question before final mode'`

### Task 9: v5 문장·핀·테스트·생성 출력

**Files / allowedPaths:** `shared/skill/references/verification-common.md`, `lib/prompts/agent-fragments.json`, `{claude,codex,gemini,grok}/skill/references/handoff-prep.md`, `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만), `tests/node/plan.test.mjs`(`renderingBaseline` 값만, 영향이 있을 때만)

**Predecessors:** T1–T8

- [ ] **Step 1 (RED):** G14 퇴역 문구와 G8·G9 위치 단언(RP-979 → RP-997 → RP-998 인접)을 `test-scope-contract.test.mjs`에 먼저 추가하고 실행해 실패를 확인
- [ ] **Step 2:** G1–G13 적용. 핀은 같은 ID로 문장 교체(G1, G3–G7, G10–G13), RP-471은 삭제, RP-997·RP-998은 새로 추가. 핀 텍스트가 원문에서 연속인지(`rule-pins` schema) 확인. 다른 테스트가 바뀐 문장을 문자열로 단언하면 같은 문장으로 갱신
- [ ] **Step 3:** T7 절차로 manifest, golden, `plan.test.mjs` 렌더 기준을 재생성하고, diff를 바뀐 원문과 렌더된 Tester profile, 설치된 verification·handoff-prep 항목으로 한정
- [ ] **Step 4 (GREEN):** `node scripts/update-role-policy.mjs --check`, `node scripts/update-manifest.mjs --check`, `python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload`, `node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/instruction-layout.test.mjs tests/node/legacy-parity.test.mjs tests/node/upgrade-harness.test.mjs tests/node/management-status.test.mjs` + 바뀐 파일을 데이터로 읽는 다른 Node 테스트(역의존 검색)
- [ ] **Step 5: Commit:** `fix(skill): shard 문단 follow-up 표현 제거와 배정 후 전체 회귀 승인 규칙 추가`

**Tester (fresh, `mode: task`):** Step 4 재실행, G1–G14가 바이트 그대로 반영됐는지, 퇴역 문구 부재, diff 범위

**최종 검증 (v5):** T9 커밋 뒤 Orchestrator는 사용자 결정(Q-1 "수정 후 새 HEAD에서 다시 실행")을 새 HEAD의 전체 회귀 승인으로 기록하고, fresh `mode: final` Tester에게 전체 회귀 명령 세트(`npm test`, `--test-timeout` 옵션 없음)와 세트가 실행하지 않는 Python 관련 테스트, check 스크립트, 대체 검사를 맡깁니다. 동작 검사는 T9가 바꾼 설치 표면(RP-997, RP-998, G1, G5 문장 존재와 G14 부재)으로 다시 확인합니다. sandbox에서만 막히는 실패는 사용자 방침대로 Orchestrator가 sandbox 밖에서 재실행합니다. 그 뒤 최종 Reviewer가 F-1·F-2 해결을 재확인합니다.

## 실행 중 개정 v6: 최종 리뷰 재확인 NF-1 반영

**사유:** 최종 Reviewer 재확인(`aaf9d20d`, HEAD `f6355e64`)에서 F-1, F-2, N-1–N-4는 해결됐습니다. 다만 새 finding NF-1(medium)이 나왔습니다(cooperative finding `harness-review-final-2:failure`).
- HEAD 변경으로 만료된 승인을 RP-997에 따라 다시 물었을 때, 거절은 만료 문장 RP-569가 Reviewer 전에 요구하는 경로(재승인과 재실행, 또는 Undeterminable 처분)에 들어 있지 않습니다.
- 만료된 승인이 **Undeterminable scope** (i)에서 나왔다면 거절은 그 항목을 처분 없이 남깁니다.
- Full Auto에서는 RP-981과 Full Auto 표 행(RP-992)이 이 재질문을 "not run"으로 자동 결정합니다. 이는 "Resolution of unknown state is never auto-decided in Full Auto."와 충돌합니다.
- Q-A: RP-998의 baseline 예외가 기존 재사용 규칙(같은 base, 명령, 환경 prerequisite)보다 느슨합니다.
- 사용자 결정(2026-12-06, "거절도 처리 경로로 인정"): 재질문 거절도 만료의 처리 경로로 인정합니다. Undeterminable (i)에서 나온 승인은 예외입니다. 거절하면 (ii) 또는 (iii)을 다시 받고, Full Auto에서도 사용자에게 묻습니다. Q-A는 기존 재사용 규칙을 따르도록 문구를 맞춥니다.

### 정확한 문장 v6 (영어 원문, 바이트 그대로)

**K1. RP-569 교체 (`verification-common.md` Approved full regression):**
> Approval is valid only for that workflow and HEAD and expires when HEAD changes. If HEAD changes before the final Reviewer starts, an expired approval needs, before the Reviewer starts, re-approval and a rerun at the new HEAD, a refusal recorded when Orchestrator asks again below, or a fresh disposition under **Undeterminable scope**.

**K2. 새 핀 RP-999 (RP-997 바로 뒤, RP-998 앞):**
> When the expired approval resolved an **Undeterminable scope** item, a refusal leaves that item undeterminable until the user chooses (ii) or (iii) for it again, and in Full Auto Orchestrator asks the user that question instead of auto-deciding it.

**K3. RP-981 교체:**
> In Full Auto, instead of asking that question, except when re-asking an expired approval that resolved an **Undeterminable scope** item, Orchestrator records `auto-decided (Full Auto)` with the decision not to run full regression, and the final report states "full regression not run (Full Auto auto-decision)".

**K4. RP-992 교체 (4개 `planning.md` Full Auto 표 행, 바이트 동일):**
> | Full regression question before final-mode assignment | auto | Not run; record `auto-decided (Full Auto)` and report "full regression not run (Full Auto auto-decision)"; re-asking an expired approval that resolved an Undeterminable scope item → user |

**K5. RP-998 교체:**
> A full regression approved after the final-mode Tester was assigned, such as under **Undeterminable scope** above, goes to a fresh `mode: final` Tester whose scope is the approved full regression command set and the items that no command in that set collects, and Orchestrator dispatches the full regression baseline together with it unless an existing complete baseline result qualifies for reuse under **Full regression baseline** below.

**K6. 인접 단언 갱신 (`tests/node/test-scope-contract.test.mjs`):** RP-979 → RP-997 → RP-999 → RP-998 순서로 바로 이어지는지 단언합니다. 4개 `planning.md`의 RP-992 행이 바이트 동일하게 한 번씩만 있는지 기존 단언을 갱신합니다.

### Task 10: v6 문장·핀·테스트·생성 출력

**Files / allowedPaths:** `shared/skill/references/verification-common.md`, `{claude,codex,gemini,grok}/skill/references/planning.md`, `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(기존 명령으로만), `tests/node/plan.test.mjs`(`renderingBaseline` 값만, 영향이 있을 때만)

**Predecessors:** T1–T9

- [ ] **Step 1 (RED):** K6 단언을 먼저 고치고 실행해 실패를 확인
- [ ] **Step 2:** K1–K5 적용. 핀은 같은 ID로 교체(RP-569, RP-981, RP-992, RP-998)하고 RP-999를 추가. 다른 테스트가 바뀐 문장을 문자열로 단언하면 같은 문장으로 갱신
- [ ] **Step 3:** T7 절차로 manifest, golden, 렌더 기준을 재생성하고 diff를 바뀐 원문과 설치된 verification·planning 항목으로 한정
- [ ] **Step 4 (GREEN):** T9 Step 4와 같은 명령(Orchestrator가 준 관련 테스트 목록, `--test-timeout` 없음)
- [ ] **Step 5: Commit:** `fix(skill): 만료된 전체 회귀 승인 재질문의 거절 경로와 Full Auto 예외 정리`

**Tester (fresh, `mode: task`):** Step 4 재실행, K1–K6 바이트 일치, diff 범위

**최종 검증 (v6):** T10 커밋으로 HEAD가 바뀌어 전체 회귀 승인이 다시 만료됩니다. final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 다시 묻고(RP-997), 답에 따라 전체 회귀 또는 재확인 범위로 fresh `mode: final` Tester를 배정합니다. 그 뒤 최종 Reviewer가 NF-1을 재확인합니다.

---

## 최종 검증

모든 task가 수락·커밋된 뒤 검증된 HEAD에서 fresh Tester(`mode: final`) 한 명이 이 계획이 도입하는 새 Final mode 규칙대로 실행합니다. 실행 중에는 TUI workflow도 이 워크트리에 쓰지 않습니다.

**1. 통합 관련 테스트 (task별 출처), 한 번의 병렬 실행**

```
node --test tests/node/test-scope-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/run-mode-contract.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/management-status.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/legacy-parity.test.mjs
```

| 테스트 | 출처 task |
|---|---|
| test-scope-contract, rule-pins, instruction-layout | T1–T3 |
| agent-fragments, run-mode-contract, role-policy, global-config, instruction-language | T1, T2 |
| manifest, installed-layout-golden, management-status, tui-package-consumer, legacy-parity | T4 |

T4 Tester가 포함을 확인한 `package`, `plan`, `upgrade-harness`가 있으면 더합니다. Python: `python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload`

**2. 모든 계약 테스트:** `tests/node/*contract*.test.mjs` 전체, `tests/node/rule-pins.test.mjs`, `tests/test_harness_contract.py`(Orchestrator가 read-only glob으로 inventory 작성, 1과 중복 제외)

**3. check 스크립트:** `node scripts/update-role-policy.mjs --check`, `node scripts/update-manifest.mjs --check`

**4. 재변경 파일의 관련 테스트:** 이 계획 기준 이후 같은 브랜치에 들어온 TUI workflow 커밋의 비문서 파일(`lib/tui/interface.mjs`, `lib/tui/setup.mjs`, 해당 테스트)과 관련 테스트(`tui-app`, `tui-setup`, `tui-app-pty`). 목록은 Orchestrator가 계산합니다.

**5. 잠정 trigger 판단:** (1) 공유 모듈 **해당**(`agent-fragments.json`은 6개 역할·4개 플랫폼 profile 렌더 입력, `*-common.md`는 4개 플랫폼 공유) — 대체 검사로 이 파일들과 `rule-pins.json`을 읽거나 렌더하는 테스트를 역의존 추적해 1에 없는 항목만 추가(`render.mjs`의 `renderAgentProfile` 사용처 포함). (2) 통합·(3) 의존성·설정·(4) 공개 인터페이스는 해당 없음(잠정).

**6. Final behavior checks (Orchestrator 수정):** 사용자 관찰 표면은 "설치된 ARC가 역할에게 주는 지시문"입니다. 실제 CLI 호출로 확인합니다.
- 도구: 저장소의 설치 CLI(`bin/` 또는 `package.json`의 설치 진입점, Tester가 read-only로 확인)를 brief 임시 위치의 임시 HOME에 대해 실행
- 확인: 설치된 Claude·Codex 대상의 `references/verification.md`(또는 `verification-common.md`), 렌더된 Tester·Planner agent profile에 새 문장(RP-410, RP-972, RP-978, RP-985, RP-986, (O-1) RP-990)이 있고 퇴역 문구가 없음
- 증거: 설치 명령 출력 로그, grep 결과
- 게이트: 네트워크 불필요, 임시 HOME 밖 쓰기 금지. 설치 CLI가 네트워크나 실제 HOME을 요구하면 unverified로 두고 이유를 보고
- 실제 에이전트가 새 규칙을 따르는지는 증명하지 않습니다.

**7. 전체 회귀 (v3):** 계획에 넣지 않습니다. final Tester 배정 전에 Orchestrator가 사용자에게 묻습니다(이 작업은 Supervised). 이 작업에서는 사용자가 이미 "돌림"으로 답했으므로 다시 묻지 않습니다. v3 규칙대로 전체 회귀 명령 세트(`npm test`)가 1의 Node 통합 실행과 2의 계약 테스트·4의 재변경 파일 테스트를 대신하고, 세트가 실행하지 않는 Python 관련 테스트(`tests.test_arc_policy`, `tests.test_harness_contract`, `tests.test_claude_payload`)는 따로 실행합니다. 3, 5, 6은 그대로 합니다. 6의 설치 CLI가 대화형 전용이면 `expect` PTY로 임시 HOME에 설치를 구동합니다. 실패한 테스트는 사용자 요청에 따라 Implementer → Tester로 해결합니다.

**8. 여러 task가 같이 고치는 파일(재확인 대상):** `tests/node/fixtures/rule-pins.json`(T1–T3), `tests/node/test-scope-contract.test.mjs`(T1–T3), `lib/prompts/agent-fragments.json`(T1, T2)

**최종 Reviewer (1회, 전체 변경, 높은 위험):** 새 문장과 기존 규칙의 정합성(role-policy `review.final-plan-recheck`, RP-417 종료 조건과 P1 위치, `[approval.run-mode]`와 Full Auto 행, Bridge tool access 게이트), 동작 검사 문장이 권한·설치·게이트를 넓히지 않는지, design D1–D4와 AC-1–AC-8 일치, 퇴역 문구 부재, 4개 플랫폼 parity, 핀 추가·삭제 정확성, manifest·golden diff 범위

## 의존 관계, 위험, 보류

- 순서: T1 → T2 → T3 → T4(직렬화 조건) → T5(실행 중 개정 v2) → T6 → T7(실행 중 개정 v3) → T8(실행 중 개정 v4) → T9(실행 중 개정 v5) → T10(실행 중 개정 v6)
- 위험: R1 통합 테스트 규모(이 계획은 약 13개 Node 파일과 3개 Python 모듈), R4 배정 전 질문 규칙은 프롬프트 수준(v3 RP-979), R5 TUI workflow와 manifest·golden·워크트리 공유, P8 T1–T3 시점 manifest·golden stale, golden 재생성에 `build/native` 필요, JSON fragment 이스케이프 실수
- 보류: 없음(O-1, O-2 모두 포함으로 결정).

## 가정

- 4개 플랫폼 `handoff-prep.md`:80과 `planning.md` Full Auto 표는 삽입 지점 문맥이 같습니다. 다르면 Implementer가 멈추고 보고합니다.
- `python3`와 `build/native`가 있습니다.
- RP-969–RP-993은 아직 쓰이지 않았습니다.

## 진행 기록

(Orchestrator가 task 수락과 커밋마다 기록합니다.)

| Task | 커밋 | Implementer | Tester | 결과 |
|---|---|---|---|---|

## 개정 이력

| 버전 | 날짜 | 분류 | 내용 | 승인 |
|---|---|---|---|---|
| v2 | 2026-12-06 | mechanical | Task 5 추가: 영향 표에서 빠진 `tests/node/plan.test.mjs` `renderingBaseline` 8개 갱신 | 사용자 승인(T5 추가해 갱신) |
| v3 | 2026-12-06 | contract | 전체 회귀 질문을 final Tester 배정 전으로 옮기고, 승인 시 전체 회귀가 통합 실행을 대신(세트가 실행하지 않는 관련 테스트는 따로 실행), follow-up 예외 폐지. E1–E10, Task 6·7 추가, 최종 검증 7항 갱신 | 사용자 승인 |
| v4 | 2026-12-06 | mechanical | 전체 회귀의 실제 실패 1건 해결을 위한 Task 8 추가(`coordination-common.md` `yields`→`returns`, manifest·golden 재생성) | 사용자 지시(실패한 테스트 해결) |
| v5 | 2026-12-06 | contract | 최종 리뷰 F-1·F-2 반영: shard follow-up 표현 제거, 만료된 승인의 재질문(재확인 포함), 배정 후 승인은 새 final-mode Tester와 baseline, N-3·N-4 문구. G1–G14, Task 9 추가. N-1 문구 정리 | 사용자 승인(F-1 v5 수정, F-2 정리안, Q-1 새 HEAD 재실행) |
| v6 | 2026-12-06 | contract | 재확인 NF-1 반영: 만료 승인 재질문의 거절을 처리 경로로 인정, Undeterminable 출처 승인은 거절 시 (ii)/(iii) 재처분과 Full Auto에서도 사용자 질문, baseline 재사용은 기존 규칙. K1–K6, Task 10 추가 | 사용자 승인(거절도 처리 경로로 인정) |
