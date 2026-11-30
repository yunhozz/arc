# 검증 실패 누적 방지 지침 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 모든 task가 Tester와 final Tester를 통과해도 실패 테스트가 누적되는 문제를 막는다. ARC 검증 지침에 known failure 결정, 비교 키, full regression 명령 집합 보고, unverified 수락 조건, 데이터 파일 위험 분류, flaky 증거, rename/delete 참조 탐색을 넣는다.

**Architecture:** 공유 문서 `shared/skill/references/verification-common.md`의 기존 문단을 개정·병합한다. 네 플랫폼 `verification.md`에 동일하게 있는 **Result comparison** 문단은 공유 문서로 옮긴다(J4). 플랫폼 `handoff-prep.md`의 brief 입력 문장과 Implementer fragment 한 문장을 고친다. pin, 테스트, 해시 fixture는 같은 task 안에서 확인된 순서로 갱신한다.

**Tech Stack:** Markdown 지침, `lib/prompts/agent-fragments.json`, Node `node:test`, Python `unittest`, 해시 fixture 생성 스크립트

**Spec:** 없음(Bounded/Planned). 승인된 설계는 2026-11-30 대화에서 승인된 짧은 설계의 규칙 1~7과 J4이며, Orchestrator의 두 보완(규칙 5 예시에 문서·설정 명시, known failure 테스트의 실패 단언 뒤 단언 unverified)을 포함한다.

**Depth/Risk:** Bounded(Planned), significant(공유 role/behavior 계약). task마다 fresh Tester, final-mode Tester, final Reviewer 1회. 이 작업의 full regression은 사용자가 승인했다.

## Global Constraints

- 새 규칙 문장은 영어만 쓴다. 문서에 한글 금지(`tests/node/instruction-language.test.mjs`).
- 네 플랫폼(claude/codex/gemini/grok)을 대칭으로 다룬다. 특정 플랫폼·저장소·명령에 결합된 문구를 쓰지 않는다.
- 기존 문장 개정·병합으로 순증가를 최소화하고 새 문단을 만들지 않는다(J4 이동만 예외).
- `retiredPhrases`(TSC:29-42)와 `retiredFinalOrderPhrases`(TSC:43-48)의 문자열을 넣지 않는다. 특히 `Full regression failures follow the base check below.`, `while Reviewer and independent work continue`, `MAY run concurrently`.
- 연속 RP 체인 유지: RP-445 → RP-446 RP-447 RP-448 → RP-449(TSC:427-430), RP-437 RP-438 RP-439(TSC:460-464), Final mode 끝 RP-415 RP-416 RP-417 RP-418(TSC:452-458), RP-820 → RP-821 → RP-822 → RP-823(agent-fragments.test.mjs:161-171).
- 문단 순서 테스트 유지: Final mode → Command execution → Suite parallelism → Read-only reverse dependency search(TSC:189-211), Approved full regression → Full regression shards → CI substitution(TSC:281-291).
- RP 본문을 rule-pins.json, installer-parity.json, installed-layout-golden.json 외의 테스트 파일에 복사하지 않는다(rule-pins.test.mjs:129-169).
- `lib/policy/role-policy.json`, managed section, `shared/skill/runtime/*`, planning 문서, SKILL.md, runtime/CLI(`lib/runtime/*`)는 바꾸지 않는다. Tester fragment는 v2에서 T3의 한 구만 바꾼다(사용자 결정, M5).
- suite는 foreground로 실행하고 종료 코드까지 같은 세션에서 기다린다. 로그는 brief가 지정한 임시 위치(작업 worktree와 base worktree 밖)에 둔다. Node 테스트는 `--test-reporter=tap`.

## 파일 범위

| 파일 | T1 | T2 | 이유 |
|---|---|---|---|
| `shared/skill/references/verification-common.md` | change | no change | 규칙 1~6, 규칙 7 trigger 부분, J4 이동 대상 |
| `{claude,codex,gemini,grok}/skill/references/verification.md` | change | no change | **Result comparison** 문단과 뒤 빈 줄 삭제(공유 link가 대체) |
| `{claude,codex,gemini,grok}/skill/references/handoff-prep.md` | change | no change | :80 RP-457 문장에 known failure list 추가 |
| `lib/prompts/agent-fragments.json` | no change | change | implementer.execution-steps step 6 RP-822 |
| `tests/node/fixtures/rule-pins.json` | change | change | 기존 RP 텍스트 갱신, RP-902~908 추가 |
| `tests/node/test-scope-contract.test.mjs` | change | no change | TSC:441을 J4 이후 구조에 맞춤 |
| `tests/node/agent-fragments.test.mjs` | no change | no change | RP-822를 제자리 개정해 순서 pin 유지 |
| `tests/node/fixtures/installed-layout-golden.json` | 재생성 | 재생성 | 설치 skill 문서와 렌더 프로필 변경 |
| `tests/node/plan.test.mjs` (renderingBaseline) | 측정값 갱신 | 측정값 갱신 | codex/claude skill·프로필 바이트 변경 |
| `MANIFEST.sha256` | 재생성 | 재생성 | 추적 파일 변경 |
| `shared/skill/references/handoff-prep-common.md` | no change | no change | AJ2 |
| `tests/installer-parity.json`, `tests/*.py` | no change | no change | 테스트 이름 변경 없음, 목표 문장을 pin하는 Python 테스트 없음 |
| `lib/policy/role-policy.json`, managed section, `shared/skill/runtime/*` | no change | no change | 관련 정책 규칙 없음 |

## Task 분할 근거

T1은 문서 규칙과 J4, T2는 Implementer fragment다. 소비자가 분리돼 있어(문서 effective text와 렌더 Implementer 프로필) 한쪽만 반려할 수 있고, 각 task가 자기 pin과 해시를 재생성해 독립적으로 green이다. 같은 task 안의 문서·pin·TSC·golden·manifest는 함께 바꾸지 않으면 테스트가 깨지므로 묶었다. T2는 T1과 같은 해시 파일을 재생성하므로 T1 커밋 뒤에 진행한다.

---

### Task T1: 검증 공유 문서 규칙 개정과 Result comparison 공유화

**Goal/Scope:** 규칙 1~6, 규칙 7의 trigger (4) 부분, J4를 `verification-common.md`와 네 플랫폼 `verification.md`, `handoff-prep.md`에 반영하고 pin, 테스트, 해시 fixture를 갱신한다.

**Predecessors:** 없음. 실행 대상 브랜치 `docs/verification-failure-accumulation` 준비 증거(Orchestrator 확인).

**Files:**
- Modify: `shared/skill/references/verification-common.md` (:10, :14, :20, :30, :42, :44, :50, :54, :64, :54 뒤 문단 추가)
- Modify: `claude/skill/references/verification.md:22`, `gemini/skill/references/verification.md:22`, `grok/skill/references/verification.md:22`, `codex/skill/references/verification.md:20` (문단 삭제)
- Modify: `{claude,codex,gemini,grok}/skill/references/handoff-prep.md:80`
- Modify: `tests/node/fixtures/rule-pins.json`, `tests/node/test-scope-contract.test.mjs:441`
- Regenerate: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs:227-236`

**정확한 문장 교체** (공백까지 그대로. "뒤에 추가"는 같은 문단 안에서 공백 하나 뒤에 잇는다)

1. `verification-common.md:10` **Task mode** RP-399 교체(규칙 5).
   - 기존: `Task checks and rechecks verify uncommitted work and run only tests related to the change: test files that directly exercise a changed module, contract tests that the change requires updating, and the matching check scripts.`
   - 신규: `Task checks and rechecks verify uncommitted work and run only tests related to the change: test files that directly exercise a changed module or read a changed file as data, contract tests that the change requires updating, and the matching check scripts.`

2. `:14` **Command execution** 마지막 문장 RP-862 뒤에 RP-906 추가(규칙 4).
   - `A required check that the sandbox or environment keeps from finishing is unverified: Orchestrator shows the user each blocked command with its evidence, the user chooses a host run, CI results for the same commit under **CI substitution** below or a disposition as unverified, and work with an unverified required check is accepted only with that recorded user decision.`

3. `:20` **Trigger substitute checks** 첫 문장 RP-419의 (4) 절 교체(규칙 7).
   - 기존 절: `(4) the change removes, renames or changes the signature of a public interface such as an exported function, CLI option or configuration key.`
   - 신규 절: `(4) the change removes, renames or changes the signature of a public interface such as an exported function, CLI option or configuration key, or renames or deletes a test or file that other files cite by name.`

4. `:30` 표 `| (4) Public interface |` 행 첫 문장만 교체(RP pin 없음, TSC:219 구문 유지).
   - 기존: `Search for in-repository callers by identifiers, CLI option strings and configuration keys and run their tests.`
   - 신규: `Search for in-repository callers by identifiers, CLI option strings and configuration keys, and for references to a renamed or deleted test or file name, and run their tests.`

5. `:42` **Undeterminable scope** 첫 문장 교체, RP-907로 pin(규칙 4). 나머지 문장 유지.
   - 기존: `**Undeterminable scope** requires Tester to report each item, cause, substitute checks run and remaining unverified scope.`
   - 신규: `**Undeterminable scope** requires Tester to report each item, cause, substitute checks run and remaining unverified scope; a final-mode check left unverified under **Command execution** above is also such an item, and the user's choice for it follows that paragraph.`

6. `:44` **Approved full regression** 마지막 문장 RP-869 뒤에 RP-904, RP-905 순서로 추가(규칙 3).
   - RP-904: `With that approval Orchestrator records the full regression command set, discovered read-only from project instruction files, package scripts, runner configuration, CI definitions and test files that no command collects, and the final report states each command as passed, failed, unverified or not run.`
   - RP-905: `Plan work without that approval states "full regression not run" in one line of the final report and asks the user nothing.`

7. `:50` **Baseline** RP-438 교체(규칙 2). RP-437 → RP-438 → RP-439 연속 유지.
   - 기존: `A failure under the same name at base is a baseline failure; a pass at base, or a test or file absent at base, makes it a new failure; a base run that was not performed, was blocked by the environment, failed to load or lacks the name makes it a new-failure candidate.`
   - 신규: `A failure under the same name and normalized failure reason at base is a baseline failure; a pass at base, or a test or file absent at base, makes it a new failure; a different failure reason at base, or a base run that was not performed, was blocked by the environment, failed to load or lacks the name makes it a new-failure candidate.`

8. `:54` **Full regression baseline** RP-876 교체(규칙 2).
   - 기존 끝부분: `: a failure under the same name is a baseline failure, and a pass or an absent test is a new failure.`
   - 신규 전체: `A task-mode or final-mode Tester whose failure needs a base run under **Baseline** above uses the full regression baseline result as that base run when the result is complete for the suite command that contains the failing test: a failure under the same name and normalized failure reason is a baseline failure, a different failure reason is a new-failure candidate, and a pass or an absent test is a new failure.`

9. J4와 규칙 1, 2, 6: `:54` 문단과 `:56` `<a id="risk-scaled-execution"></a>` 사이에 빈 줄을 두고 아래 문단을 넣는다. 네 플랫폼 `verification.md`에서 기존 `**Result comparison:**` 문단과 뒤 빈 줄을 지운다. 삭제 뒤 순서는 `Shared text for this section: [verification-common.md#test-scope-and-result-comparison](...)` 줄, 빈 줄, risk anchor다. anchor와 heading은 유지한다. RP-447~454는 그대로, RP-444·445·446은 바뀌고 RP-903·RP-902가 새로 들어간다.
   - `**Result comparison:** Compare failures by test name and normalized failure reason, which is the assertion message and first stack frame with paths, line numbers and timestamps removed; only new failures are findings, and unrelated failures and new-failure candidates need Orchestrator disposition. Report baseline and unrelated failures separately; Orchestrator reports each one to the user with its test name and failure reason and records them in the canonical handoff record as the known failure list. Identify tests by name from structured results such as JUnit XML, TAP or a declared line pattern; a failure without a test name, or in a command or file whose results are incomplete, is a new-failure candidate, never a baseline failure, and a command that stops at its first failure leaves the tests after the stop unverified, as a known failure leaves the assertions after its failing one unverified. Report intermittent candidates, tests whose outcomes differ across runs with the same inputs, separately from baseline and new failures. Report the slowest files and tests (default ten) for information only. If a failure looks intermittent, rerun only that test in isolation at HEAD, up to three times unless the brief sets another limit. This is diagnosis, not an automatic retry. Report "passes in isolation: yes/no" and the rerun count. A pass in isolation never erases the original failure; Orchestrator dispositions it. A failure in isolation is a new-failure finding. Classify a failure as intermittent or environmental only with evidence: an isolated rerun with the same inputs that shows a different outcome, or an environment-resource error, such as permission denied, a missing executable or handle exhaustion, together with evidence that the same test passes in another environment or at base; otherwise it is a new-failure candidate. For each failure report the test name and file, HEAD command and result, static-check result (changed related paths, or none), base revision, command and result (pass, fail, absent, load-fail or not-run) when a base run was needed, verdict, isolated rerun count and outcome, and environment limits. The user decides each known failure, individually or in bulk, as fix now, follow-up task or accepted known failure; until all are decided final acceptance is held, but the final Reviewer and independent work are not, and Full Auto never auto-decides them.`
   - pin: RP-444 = 첫 문장, RP-445 = 둘째, RP-446 = 셋째, RP-903 = `Classify a failure as intermittent ...`, RP-902 = 마지막 문장.

10. `:64` 첫 문단 RP-130 바로 뒤에 RP-908 추가(규칙 5). RP-130 유지.
    - `Changing files that tests read as data, such as pinned strings, documentation or configuration read by tests, fixtures, golden files and manifests, is not low risk.`

11. 네 `handoff-prep.md:80` RP-457 교체(규칙 1). 네 파일 동일.
    - 신규 전체: `Implementer and Tester briefs that assign checks MUST include the approved base revision, the base worktree path and its prerequisite state when one already exists (prepared, or not prepared with the needed commands), the related-test list with reasons, the known failure list when one is recorded and the intermittent-failure isolated rerun limit under [verification](verification.md#test-scope-and-result-comparison).`

**RP 갱신 (rule-pins.json)**
- 텍스트 갱신: RP-399, RP-419, RP-438, RP-444, RP-445, RP-446, RP-457, RP-876(위 신규 문장 전체, id·doc·platforms·category 유지).
- 추가(schema :43-65, 형식 `id/doc/platforms/text/origin/category`, platforms 네 플랫폼, doc `verification`, origin `docs/superpowers/plans/2026-11-30-verification-failure-accumulation.md#T1`): RP-902(approval, 문장 9 마지막 문장), RP-903(prohibition, 문장 9 `Classify a failure ...`), RP-904(role-boundary), RP-905(role-boundary), RP-906(approval), RP-907(approval, 문장 5 신규 첫 문장), RP-908(role-boundary).
- 유지(부분 문자열로 남음): RP-513, RP-561~564, RP-130, RP-692, RP-415~418, RP-437, RP-439, RP-447~454, RP-458~461, RP-862, RP-869.
- 각 개정 문장마다 공백 정규화 기준으로 깨지는 다른 pin이 없는지 rule-pins.test로 확인한다. 목록 밖 pin이 깨지면 고치지 말고 보고한다.

**TSC 갱신**
- `tests/node/test-scope-contract.test.mjs:441`: `assert.ok(lines[riskIndex - 2]?.startsWith('**Result comparison:**'));` → `assert.ok(lines[riskIndex - 2]?.startsWith('Shared text for this section: [verification-common.md#test-scope-and-result-comparison]'));`. 테스트 이름과 :438-440 유지(installer-parity 무변경).
- TSC:421-431은 유지. effective doc의 `**Result comparison:**` 정확히 1회와 RP-445~449 체인을 계속 검사하므로, 플랫폼 문단이 남으면 2회가 되어 J4 회귀를 잡는다.

**Steps**
- [x] 1. rule-pins.json RP를 갱신·추가하고 `node --test --test-reporter=tap tests/node/rule-pins.test.mjs`로 새/갱신 pin RED를 확인한다(로그는 brief 임시 위치).
- [x] 2. 문장 교체 1~11과 J4 삭제를 적용하고 TSC:441을 고친다.
- [x] 3. `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check` — 둘 다 변경 없음.
- [x] 4. `node scripts/update-manifest.mjs`
- [x] 5. `node tests/node/fixtures/installed-layout.mjs --write`
- [x] 6. `node --test --test-reporter=tap tests/node/plan.test.mjs` 실패 로그에서 바뀐 키의 실제 digest를 `renderingBaseline`에 넣고 재실행해 통과를 확인한다. 바뀌지 않은 키는 건드리지 않는다.
- [x] 7. `npm run check:manifest`, `node tests/node/fixtures/installed-layout.mjs --diff`. 차이가 있으면 4~5단계를 같은 순서로 한 번만 반복하고, 그래도 차이가 있으면 멈추고 보고한다.
- [x] 8. 아래 task-mode 검사.

**Task-mode 검사 (fresh Tester, `mode: task`, 관련 테스트만)**
- 변경 모듈을 직접 다루거나 변경 파일을 데이터로 읽는 테스트: `tests/node/rule-pins.test.mjs`, `tests/node/test-scope-contract.test.mjs`, `tests/node/instruction-language.test.mjs`, `tests/node/instruction-layout.test.mjs`, `tests/node/run-mode-contract.test.mjs`, `tests/node/installed-layout-golden.test.mjs`, `tests/node/plan.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/package.test.mjs`, `tests/node/upgrade-harness.test.mjs`, `tests/test_harness_contract.py`, `tests/test_claude_payload.py`, `tests/test_arc_policy.py`.
- 명령: `node --test --test-reporter=tap <위 node 파일들>`; `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p 'test_harness_contract.py'`; 같은 형식으로 `test_claude_payload.py`, `test_arc_policy.py`.
- Check scripts: `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `node tests/node/fixtures/installed-layout.mjs --diff`, `node scripts/check-installer-parity.mjs --complete`.
- 증거: 명령마다 종료 코드, 로그 경로, 합계, 실패 이름과 발췌. 실패는 Implementer → 같은 Tester 재검사.

**Pin하는 소비자:** rule-pins.test.mjs:67-73, 129-169(effective-doc.mjs:15-37 경유); TSC:129-140, 189-211, 213-231, 258-279, 281-291, 299-305, 417-464, 482-486; instruction-language.test.mjs; installed-layout-golden.json; plan.test.mjs:227-248; MANIFEST.sha256; Python 3종(읽기 소비자).

**Criteria:**
- C1-1: 규칙 1~6, 규칙 7 trigger 부분, J4 문장이 위 영어 텍스트 그대로 네 플랫폼 effective doc에 있다(rule-pins 통과).
- C1-2: 플랫폼 `verification.md`에 `**Result comparison:**`이 없고 effective doc에는 정확히 1회 있다.
- C1-3: TSC 순서·체인·retired 검사가 통과한다.
- C1-4: 해시 fixture 세 개와 check scripts가 통과한다.
- C1-5: 범위 밖 파일이 바뀌지 않았다.

**제안 커밋:** `docs(verification): ...` (commit-language 정책을 따른다)

---

### Task T2: Implementer rename/delete 참조 탐색 (RP-822)

**Goal/Scope:** 규칙 7의 Implementer 부분. `implementer.execution-steps` step 6 RP-822를 제자리 개정하고 pin과 해시를 갱신한다.

**Predecessors:** T1 수락·커밋(같은 해시 파일 재생성).

**Files:**
- Modify: `lib/prompts/agent-fragments.json:46` (RP-822 문장만)
- Modify: `tests/node/fixtures/rule-pins.json` (RP-822 text)
- Regenerate: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs` renderingBaseline
- No change: `tests/node/agent-fragments.test.mjs` (RP-820~823 순서 유지)

**정확한 교체:**
- 기존 RP-822: `Remove unused code only when assigned: first search static references (imports/exports, string and dynamic references, tests, documents, public API, `bin` and package `files`), and report instead of deleting any item whose lack of references is uncertain.`
- 신규 RP-822: `Remove unused code only when assigned. When renaming or deleting code, tests or files, first search the old name in static references (imports/exports, string and dynamic references, tests, fixtures, test-name ledgers or parity lists, documents, generated outputs, public API, `bin` and package `files`), update or report each reference, and report instead of deleting any item whose lack of references is uncertain.`

**Steps:**
- [x] 1. RP-822 pin을 갱신하고 `node --test --test-reporter=tap tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs`로 RED 확인.
- [x] 2. fragment 수정.
- [x] 3. T1의 3~7단계를 같은 순서로 반복(`node scripts/vendor-toml.mjs --check` 추가).
- [x] 4. 아래 task-mode 검사.

**Task-mode 검사:**
- `node --test --test-reporter=tap tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/plan.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs tests/node/package.test.mjs tests/node/upgrade-harness.test.mjs tests/node/role-policy.test.mjs`
- Check scripts: `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/vendor-toml.mjs --check`, `npm run check:manifest`, `node tests/node/fixtures/installed-layout.mjs --diff`

**Pin하는 소비자:** agent-fragments.test.mjs:161-171; rule-pins.test.mjs agent:* 렌더 검사; TSC:314-316, 500-522(registry retired, `project suite`); plan.test.mjs:227-248; installed-layout-golden.json; MANIFEST.sha256.

**Criteria:**
- C2-1: 네 플랫폼 렌더 Implementer 프로필 step 6에 신규 RP-822가 순서대로 있다.
- C2-2: 해시와 check scripts가 통과한다.
- C2-3: agent-fragments.test.mjs 무변경.

**제안 커밋:** `docs(prompts): ...`

---

### Task T3 (v2): final Reviewer 지적 반영과 Tester fragment 비교 키

**Goal/Scope:** final Reviewer 1차 지적 M1, M2, M3, L1, L2, N1, N3, N4, N5와 사용자 결정 M5를 반영한다. M4는 사용자 결정으로 현행 유지, N2는 RP 체인 제약으로 유지, Q1은 AJ7 유지(final mode가 golden·plan 테스트를 포함한 계약 테스트 전체를 실행).

**Predecessors:** T2 커밋(a73690cd), plan v2 승인.

**Files:**
- Modify: `shared/skill/references/verification-common.md`, `lib/prompts/agent-fragments.json`(Implementer step 6 한 구, Tester fragment 한 구)
- Modify: `tests/node/fixtures/rule-pins.json`(바뀌는 RP 텍스트, 새 RP-909·RP-910)
- Regenerate: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs` renderingBaseline(바뀌는 키만 측정값)
- No change: 플랫폼 `verification.md`, `handoff-prep.md`, 그 밖의 테스트 본문(깨지는 pin이 나오면 고치지 말고 보고)

**정확한 교체:**
1. M1, `:50` **Baseline**: `it is not a finding, and Orchestrator dispositions it.` → `it is not a finding, and Orchestrator records it as a known failure under **Result comparison** below.`
2. M1, RP-444 끝: `only new failures are findings, and unrelated failures and new-failure candidates need Orchestrator disposition.` → `only new failures are findings, new-failure candidates need Orchestrator disposition, and unrelated failures are known failures for the user decision below.`
3. N1, RP-446 끝: `, and a command that stops at its first failure leaves the tests after the stop unverified, as a known failure leaves the assertions after its failing one unverified.` → `.`(문장에서 삭제). 같은 문단의 RP-903 바로 앞에 RP-910 추가: `Tests after a command's first-failure stop and assertions after a known failure's failing one are unverified under **Undeterminable scope** above.`
4. N4, RP-903 끝: `; otherwise it is a new-failure candidate.` → `; otherwise the failure keeps its classification above.`
5. M3, RP-902 바로 뒤에 RP-909 추가: `Fix now becomes a task with its Tester under plan revision, and a change made after the final Reviewer started also gets a Reviewer recheck; a follow-up task is recorded in the canonical handoff record.`
6. L2, RP-904: `discovered read-only from project instruction files, package scripts, runner configuration, CI definitions and test files that no command collects, and the final report` → `discovered read-only from project instruction files, package scripts, runner configuration and CI definitions, lists test files that no command collects as not run, and the final report`
7. M2, RP-905: `in one line of the final report and asks the user nothing.` → `in one line of the final report and adds no question; **Undeterminable scope** above still applies.`
8. L1·N3, RP-906: `the user chooses a host run, CI results for the same commit under **CI substitution** below or a disposition as unverified,` → `the user chooses a host run, results under **CI substitution** below, a new Tester for the items without complete results under **Full regression shards** below when a shard is blocked, or a disposition as unverified,`
9. N5, RP-822: `update or report each reference` → `update references in assigned files and report the rest`
10. M5, Tester fragment(`agent-fragments.json` tester.verification-steps): `rerun only those by test name and classify them as baseline, new or new-failure candidate` → `rerun only those by test name and classify them by test name and normalized failure reason as baseline, new or new-failure candidate`

**RP 갱신:** 위 문장을 고정한 RP 텍스트를 갱신하고(RP-432/433 등 :50 pin, RP-444, RP-446, RP-822, RP-902~906과 Tester fragment pin), 새 RP-909(approval)·RP-910(role-boundary)를 platforms 네 플랫폼, doc `verification`, origin `...plan.md#T3`로 추가한다. RP 체인(445-449, 437-439, 415-418, 820-823)과 문단 순서, retired 문자열 제약은 T1과 같다.

**Steps:** T1의 1~7단계와 같은 순서(RED pin → 수정 → `--check` 무변경 → manifest → golden → renderingBaseline → check:manifest·--diff), `node scripts/vendor-toml.mjs --check` 포함.

**Task-mode 검사:** T1과 T2의 Task-mode 검사 합집합(Node 관련 테스트, Python 3종, check scripts, `check-installer-parity --complete`).

**Criteria:** C3-1 교체 1~10이 그대로 effective doc과 렌더 프로필에 있다. C3-2 pin·체인·순서·retired 검사 통과. C3-3 해시 fixture와 check scripts 통과. C3-4 범위 밖 파일 무변경.

**제안 커밋:** `docs(verification): ...`

---

### Task T4 (v2): 환경 의존 테스트 결함 수정

**Goal/Scope:** 전체 회귀에서 나온 실패 11건(sandbox 9건, host 간헐 2건 + sandbox 간헐 1건)의 원인인 테스트 결함을 고친다. 제품 코드는 바꾸지 않는다. 같은 원인이 있는 다른 플랫폼 테스트도 함께 고친다(사용자 결정: codex에 한정하지 않음).

**Predecessors:** T3 커밋.

**원인과 수정** (Scouter 조사, Orchestrator 확인):
- A1 `tests/node/runtime-claude.test.mjs:15`, `tests/node/runtime-codex.test.mjs:15`: `context()`가 `env`를 지정하지 않아 어댑터(`lib/runtime/adapters/{claude,codex}.mjs`)가 `process.env.ARC_BRIDGE_CHILD`를 읽고, bridge 자식 안에서 실행하면 관측을 건너뛴다. 수정: 두 `context()`가 반환하는 객체에 기본 `env:{}`를 넣는다. `ARC_BRIDGE_CHILD` 전용 테스트(claude:145-151, codex:164-168)는 이미 `c.env`를 덮어써 영향이 없다. hook 어댑터는 claude와 codex뿐이라 gemini/grok 대응 대상은 없다.
- A2 `tests/node/upgrade-process.test.mjs:28`: `fs.watch`가 sandbox에서 `EMFILE`로 uncaught 예외를 낸다. 수정: `fs.watch`를 10ms `setInterval` 폴링(`fs.existsSync(ready)` 시 abort)으로 바꾸고 `finally`에서 `clearInterval`한다. 5초 안전 타이머는 유지한다.
- A3 `tests/node/runtime-acceptance.test.mjs:85`: 실제 저장소 HEAD를 읽어 HEAD가 merge 커밋이면 실패한다. 수정: host `GIT_*` 환경을 제거한 임시 git repo에서 단일 부모 커밋 2개를 만들고 그 HEAD로 검증한다(f81cdd81의 기존 helper를 재사용).
- B `tests/node/codex-auth-probe.test.mjs:60,139,170`: fake app-server 기동 대기(`waitForStart`)가 probe timeout과 같은 짧은 bound를 써서 병렬 부하에서 실패한다. 수정: `waitForStart` 대기 bound를 probe timeout과 분리해 넉넉하게(기본 15000ms) 두고, `:170`은 `login-status` 기록을 같은 폴링 helper로 기다린 뒤 읽는다. 시간 단언 여유는 의미를 유지하는 범위에서만 조정한다.

- 유사 bound 점검(사용자 결정: 점검만): `tests/node/role-bridge-run.test.mjs:314,329,1181`, `tests/node/role-supervisor-descendants.test.mjs:98,147,166,435`, `tests/node/model-catalog.test.mjs:144,192`, `tests/node/host-service.test.mjs:98`, `tests/node/grok-bridge.test.mjs:665`에서 자식 기동 대기와 timeout이 같은 짧은 bound를 쓰는지 확인한다. 같은 결함이면 B와 같은 방식으로 고치고 해당 파일을 Files에 더하며, 아니면 무변경으로 위치별 판정과 이유를 보고한다.

**Files:** Modify `tests/node/runtime-claude.test.mjs`, `tests/node/runtime-codex.test.mjs`, `tests/node/upgrade-process.test.mjs`, `tests/node/runtime-acceptance.test.mjs`, `tests/node/codex-auth-probe.test.mjs`(필요하면 `tests/node/role-fixtures.mjs`), `MANIFEST.sha256`(대상이면). 테스트 이름은 바꾸지 않는다(installer-parity 무변경). No change: `lib/**`, `shared/**`.

**RED/GREEN:**
- A1 RED: `ARC_BRIDGE_CHILD=red node --test tests/node/runtime-claude.test.mjs tests/node/runtime-codex.test.mjs`에서 7건 실패 → GREEN: 같은 명령과 변수 없는 실행 모두 통과.
- A3 RED: cwd를 base worktree(merge HEAD)로 두고 HEAD의 테스트 파일을 실행해 실패 → GREEN: 같은 실행 통과.
- A2·B: host에서 결정적으로 재현할 수 없어 RED 예외로 기록한다. 검증은 Tester가 sandbox에서 A2를 실행하고, B는 해당 파일을 전체 병렬 suite와 함께 그리고 단독 5회 실행해 확인한다.

**Task-mode 검사:** 위 5개 테스트 파일(+ 수정 시 role-fixtures를 쓰는 테스트), `npm run check:manifest`, sandbox에서 `ARC_BRIDGE_CHILD`가 설정된 상태의 A1 실행.

**Criteria:** C4-1 A1 7건이 `ARC_BRIDGE_CHILD` 설정 여부와 무관하게 통과. C4-2 A2가 `fs.watch`를 쓰지 않고 통과. C4-3 A3가 merge HEAD에서도 통과. C4-4 B 3건이 병렬 부하에서 통과. C4-5 테스트 의미(단언 대상) 유지, 제품 코드 무변경.

**제안 커밋:** `test: ...`

---

## Final verification (모든 task 수락 후, fresh Tester `mode: final`, 검증된 HEAD)

> v2: a73690cd에서 1차 final verification·full regression·final Reviewer가 끝났다. T3·T4 수락 뒤 새 HEAD에서 fresh final-mode Tester가 아래 1~4를 다시 실행하고(re-changed 파일은 a73690cd 이후 변경분), full regression은 새 HEAD에서 재승인 후 다시 실행한다. 이어서 같은 final Reviewer가 T3·T4 변경과 1차 지적 해소를 재확인한다.

1. **All contract tests:** `tests/node/test-scope-contract.test.mjs`, `run-mode-contract.test.mjs`, `rule-pins.test.mjs`, `agent-fragments.test.mjs`, `role-policy.test.mjs`, `instruction-language.test.mjs`, `instruction-layout.test.mjs`, `installed-layout-golden.test.mjs`, `manifest.test.mjs`; `tests/test_harness_contract.py`, `tests/test_arc_policy.py`.
2. **All check scripts:** `npm run check:manifest`, `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/vendor-toml.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`, `node scripts/check-installer-parity.mjs --complete`.
3. **Related tests of re-changed files:** T2가 T1 커밋 뒤 다시 바꿀 것으로 예상되는 `tests/node/fixtures/rule-pins.json`, `tests/node/plan.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`의 관련 테스트(rule-pins, plan, installed-layout-golden, manifest, `check:manifest`, `--diff`). 실제 목록은 Orchestrator가 `git diff --name-only <T1 commit> HEAD`로 계산해 brief에 적는다.
4. **Provisional trigger judgment:**
   - (1) shared module: 해당. verification-common.md, handoff-prep.md는 네 플랫폼 설치본과 테스트가 읽고 agent-fragments.json은 모든 플랫폼 렌더에 들어간다. 대체 검사는 위 소비자 목록까지 역의존 추적이며 승인된 full regression이 이를 포괄한다.
   - (2) integrated changes: 현재 해당 없음. master가 b2b34983에서 움직이거나 rebase가 있으면 재판단.
   - (3) dependencies/config: 해당 없음.
   - (4) public interface/file rename-delete: 해당 없음. 문단 이동은 파일 rename이 아니고 TSC 테스트 이름도 유지.
5. **Approved full regression (사용자 승인, 명령 집합 기록):** final-mode Tester가 후속으로 실행하고 명령마다 passed / failed / unverified / not run, 종료 코드, 로그 경로를 보고한다.
   1. `npm test`
   2. `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests`
   3. `npm run check:manifest`
   4. `npm run check:role-policy`
   5. `node scripts/update-runtime-assets.mjs --check`
   6. `node scripts/vendor-toml.mjs --check`
   7. `node tests/node/fixtures/installed-layout.mjs --diff`
   8. `node scripts/check-installer-parity.mjs --complete`
   - 승인이 실행 전에 있으므로 기존 규칙에 따라 full regression baseline(`mode: baseline`, base b2b34983, 같은 8개 명령)을 첫 Implementer와 함께 dispatch한다(plan step 아님). lease를 넘길 것으로 보이면 shard 규칙을 따른다.
6. **Sandbox가 끝내지 못할 때:** Tester는 막힌 명령, 오류 발췌, 로그 경로를 environment block 증거로 보고하고 해당 항목을 unverified로 둔다. Orchestrator는 그 명령과 증거를 사용자에게 보이고 host 실행 / 같은 commit의 CI 결과 / unverified 처분 중 선택을 받는다. host 실행을 고른 경우에만 Orchestrator가 그 명령을 foreground로 실행하고 명령, 종료 코드, 로그 경로, HEAD를 canonical handoff record에 남긴다. unverified가 남은 채 수락하려면 기록된 사용자 결정이 있어야 한다.
7. **Known failure:** baseline 또는 unrelated로 분류된 실패는 이름과 사유를 사용자에게 보고하고 known failure list로 기록한다. 사용자가 모두 결정할 때까지 최종 수락만 보류한다.
8. 이후 final Reviewer가 전체 변경을 한 번 검토하고, 지적은 Implementer → Reviewer로 처리한다.

## Author judgments

- AJ1: task 2개 분할. 소비자가 분리돼 하나만 반려할 수 있고 각 task가 독립적으로 green이다. 대가는 해시 파일 2회 재생성.
- AJ2: brief 입력은 `handoff-prep-common.md`로 옮기지 않고 네 플랫폼 :80을 동일하게 고친다. TSC:482-486이 요구하는 로컬 test-scope link가 이 문장 안에 있어, 옮기면 link 문장을 따로 만들어야 해 문서가 늘어난다.
- AJ3: 플랫폼 verification.md :15/:13 `Report baseline failures separately; ...`는 유지. 보고 의무는 RP-445와 RP-902가 담고 충돌이 없다.
- AJ4: Result comparison은 공유 test-scope 섹션 맨 끝(Full regression baseline 다음)에 둔다. effective 순서가 유지되고 shards 문단은 방향 없이 `under **Result comparison**`으로 참조한다.
- AJ5: 새 문장은 체인을 피해 배치한다. 조기 중단 규칙은 RP-446에 합치고 RP-903은 RP-453 다음, RP-902는 문단 끝.
- AJ6: RP-130(codex·claude 전용)은 유지하고 RP-908을 별도 추가.
- AJ7: Final mode의 re-changed 정의(`non-documentation file`)는 유지. final mode가 모든 contract test를 실행해 테스트가 읽는 문서 변경을 잡는다.
- AJ8: 규칙 4의 선택지는 Command execution(RP-906)에 두고 :42에는 final-mode 항목 포함 절만 넣어 final Reviewer 보류에 연결한다. RP-692 때문에 :42 마지막 문장은 유지.
- AJ9: RP-822는 새 문장 없이 제자리 병합 개정(순서 테스트 유지, 증가 최소).
- AJ10: TSC는 :441만 고치고 새 테스트를 추가하지 않는다. 새 규칙은 RP pin이, J4 회귀는 TSC:421-425가 잡는다.
- AJ11: 표 (4) 행은 TSC:219 pin 구문을 보존해 고친다.

## Open decisions

없음.

## Self-review checklist

- [x] 규칙 1~7과 J4가 모두 task에 대응한다(1: T1-9,11 / 2: T1-7,8,9 / 3: T1-6 / 4: T1-2,5 / 5: T1-1,10 / 6: T1-9 / 7: T1-3,4와 T2 / J4: T1-9).
- [x] 새 RP ID(RP-902~908)는 현재 최대 RP-901과 겹치지 않는다.
- [x] retired 문자열을 넣지 않는다.
- [x] 체인 445-449, 437-439, 415-418, 820-823 보존, Final mode 무변경.
- [x] 문단 순서 테스트 유지(새 문단 없음, J4는 섹션 끝).
- [x] 한글·플랫폼 이름·저장소 결합 없음, 네 플랫폼 대칭.
- [x] 테스트 본문에 RP 텍스트를 복사하지 않는다(TSC:441은 link 접두어만 사용).
- [x] 재생성 순서는 확인된 선례를 따른다.
- [x] Reviewer는 final 1회.
- [ ] 남은 위험: renderingBaseline에서 바뀌는 키는 측정 전 알 수 없고, installed-layout 스크립트의 MANIFEST 의존 여부는 미확인이다. 7단계에서 재생성을 한 번만 반복하고 멈춘다.

## 개정 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-11-30 | Planner 초안. Orchestrator 검토 후 저장, 사용자 승인 |
| v2 | 2026-11-30 | final Reviewer 1차 지적(M1–M3, L1–L2, N1, N3–N5)과 사용자 결정 M5(Tester fragment 비교 키)를 T3로, 전체 회귀 실패 11건의 테스트 결함 수정(사용자 결정: 지금 고침, codex에 한정하지 않음)을 T4로 추가. M4 현행 유지(사용자 결정), N2·Q1 유지. Global Constraints의 Tester fragment 제외를 T3 한 구로 완화. Final verification에 v2 재실행 절차 추가 |
