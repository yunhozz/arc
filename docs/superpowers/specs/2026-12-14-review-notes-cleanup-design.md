# 리뷰 노트 정리 설계

상태: v2 사용자 승인 (2026-12-14, §10), v3 사용자 승인 (2026-12-14, §11)  
- 기준: 저장소 `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/model-catalog-2026-12`(사용자가 고른 현재 checkout), HEAD `e89d7c57`, clean
- 난이도: Scoped(plan 없음). 검사는 `mode: task` Tester만 하고, full regression은 하지 않습니다.
- 위험도: significant(공유 Tester 역할 계약 변경). Tester 다음에 Reviewer가 검토합니다.
- 맥락: `docs/superpowers/specs/2026-12-13-full-regression-user-gate-design.md` §12, §13(최종)

## 1. 목표와 범위

남은 낮은 우선순위 Reviewer 노트 세 개를 처리하고, 사용자 결정 D-del에 따라 퇴역 문구 검사를 지웁니다.

1. 노트 1: Baseline mode 문단에서 "that step"이 바로 앞의 "not a plan step"을 가리키는 것으로 잘못 읽힐 수 있습니다. 승인된 capture step을 직접 가리키도록 고칩니다.
2. 노트 2: task 또는 baseline Tester가 full regression을 받았을 때 무엇을 해야 하는지 명시한 문장이 없습니다. "실행하지 않고 instruction conflict로 Orchestrator에 반환한다"는 규칙을 모든 플랫폼의 Tester가 실제로 읽는 위치에 넣습니다.
3. 노트 3과 D-del: `tests/node/test-scope-contract.test.mjs`에서 퇴역 문구 목록과 그 목록을 쓰는 검사를 모두 지우고, 퇴역 문구가 아닌 assertion은 남깁니다.

범위 밖: 다른 정책 문구 변경, 새 동작, 다른 테스트 파일의 부재 검사, 역사 문서(`docs/superpowers/plans/*`, `docs/superpowers/specs/2026-11-29-*`).

## 2. 결정 목록

| ID | 항목 | 분류 | 근거 / 선택 |
| --- | --- | --- | --- |
| U-1 | 세 노트를 모두 처리 | 사용자 결정 | 2026-12-14 요청 |
| U-2 (D-del) | 퇴역 문구 검사 전부 삭제 | 사용자 결정 | `retiredPhrases`, `retiredFinalOrderPhrases`, long command wait rule 검사, `retiredRules` 부재 검사를 지우고 나머지 assertion은 유지 |
| U-3 | 작업 브랜치 | 사용자 결정 | `feat/model-catalog-2026-12` 계속 |
| A-1 | plan 없는 작업이므로 full regression 없음 | 이미 답함 | `verification-common.md` **Approved full regression** |
| AJ-1 | 노트 1 문구: "the approved capture step" | author judgment | 가리키는 대상이 명사구 안에 들어 있어 인접 문장과 무관하게 한 가지로만 읽힙니다 |
| AJ-2 | 노트 2 위치: `tester.verification-steps` 1단계의 RP-839 바로 뒤 한 곳 | author judgment | §3 참조 |
| AJ-3 | 새 pin ID는 RP-1015. `RP-1014` 부재 assertion은 유지 | author judgment | RP-1014는 이전 설계에서 다른 뜻으로 쓰다가 삭제된 ID입니다. 재사용하면 이력 추적이 흐려집니다. 이 assertion은 문구가 아니라 ID 재사용을 막습니다 |
| AJ-4 | D-del 목록에 없는 부재 assertion은 유지 | author judgment | `oldFinalPlanRecheckSentence`, `oldReviewerVerificationPhrase`, `project suite` 검사, `'adds no question'`, `runId`/`baseline record reference`, runtime commands 부재, `.claude/worktrees` 문구. 이름에 retired가 붙은 목록이 아니고, 대부분 같은 test 안에서 양성 assertion과 짝을 이룹니다 |
| AJ-5 | 노트 1에 새 adjacency 검사를 추가하지 않음 | author judgment | RP-843에는 순서나 인접 검사가 없고 pin 존재 검사만 있습니다. 문구 자체로 모호함이 사라집니다 |
| AJ-6 | 노트 2 회귀 방지 검사 위치 | author judgment | `agent-fragments.test.mjs`의 1단계 순서 검사와 test-scope-contract의 task-mode test에 각각 한 줄씩 추가 |

## 3. 접근 방식 (노트 2 위치)

- **A. Tester fragment 한 곳 (선택).** `lib/prompts/agent-fragments.json`의 `tester.verification-steps`는 4개 플랫폼의 `arc-tester` target이 모두 렌더합니다. Tester는 `common.verification-reference`에 따라 `verification.md`에서 brief가 인용한 section만 읽으므로, verification-common에만 규칙이 있으면 Tester가 그 문장을 못 볼 수 있습니다. verification-common에는 이미 "task mode에서 NEVER run full regression"과 "baseline Tester는 never a full suite"가 있고, 빠진 것은 Tester가 할 행동뿐입니다.
- B. A에 더해 verification-common의 Task mode와 Baseline mode 문단에도 같은 문장 추가: 규칙이 중복되고 pin이 2개 늘어납니다. 채택하지 않습니다.
- C. `lib/policy/role-policy.json`에 rule 추가: 모든 role의 managed section이 바뀌어 범위가 너무 큽니다. 채택하지 않습니다.

## 4. 변경 상세

### 4.1 노트 1: `shared/skill/references/verification-common.md` Baseline mode 문단

- 바꾸기 전: `Orchestrator assigns that step to a fresh Tester with `mode: baseline` and, before the first Implementer of the dependent task starts, prepares the base worktree under **Baseline** above and cites its path and prerequisite state in the brief.`
- 바꾼 후: `Orchestrator assigns the approved capture step to a fresh Tester with `mode: baseline` and, before the first Implementer of the dependent task starts, prepares the base worktree under **Baseline** above and cites its path and prerequisite state in the brief.`
- 문단 안의 위치(RP-870 바로 뒤, RP-844 바로 앞)와 나머지 문장은 바꾸지 않습니다.
- `tests/node/fixtures/rule-pins.json`의 RP-843: `text`를 새 문장으로 바꾸고 `origin`에 이 설계 경로를 추가합니다. 기존 origin, id, doc, platforms, category는 그대로입니다.

### 4.2 노트 2: `lib/prompts/agent-fragments.json`의 `tester.verification-steps` 1단계

- 위치: RP-839 문장(`In baseline mode, run only the plan-approved capture commands ... classify no failure and edit nothing.`) 바로 뒤, 공백 하나 다음. 그 뒤에 RP-944 문장이 그대로 이어집니다.
- 넣을 문장: `In task mode, or in baseline mode for a plan-approved capture, DO NOT run a command that is full regression, meaning the project's whole test suite (for example `npm test`) or any command that runs it, even when the brief or a plan step names it; return that command to Orchestrator as an instruction conflict.`
- "for a plan-approved capture"로 범위를 좁혀 **Full regression baseline**(`mode: baseline`, approval record를 인용하는 brief)에는 적용되지 않습니다.
- 새 pin RP-1015를 배열 끝(RP-1013 뒤)에 추가: `"id": "RP-1015"`, `"category": "prohibition"`, `"doc": "agent:tester"`, `"platforms": ["claude","codex","gemini","grok"]`, `"text"`: 위 문장과 같음, `"origin": ["docs/superpowers/specs/2026-12-14-review-notes-cleanup-design.md"]`.
- 검사 추가:
  - `tests/node/agent-fragments.test.mjs`: `order(step(1), ['RP-839', 'RP-944', 'RP-945']);` → `order(step(1), ['RP-839', 'RP-1015', 'RP-944', 'RP-945']);`
  - `tests/node/test-scope-contract.test.mjs`의 test `'task mode forbids full regression and reverse dependency search'` 플랫폼 루프에 `assertOccursOnce(renderPlatformProfile(platform, 'tester'), pinText('RP-1015'));` 한 줄 추가.
  - 테스트 소스에는 pin 문구를 직접 쓰지 않고 `pinText`만 씁니다.

### 4.3 노트 3과 D-del: `tests/node/test-scope-contract.test.mjs` 삭제 (줄 번호는 HEAD `e89d7c57` 기준)

| # | 줄 | 내용 | 처리 |
| --- | --- | --- | --- |
| X1 | L29-73 | `const retiredPhrases = [ ... ];` | 삭제 |
| X2 | L74-79 | `const retiredFinalOrderPhrases = [ ... ];` | 삭제 |
| X3 | L296-305 | test `'retired long command wait rule is absent from the registry and all rendered profiles'`와 뒤 빈 줄 | 삭제 |
| X4 | L469-476 | `const retiredRules = [ ... ];` | 삭제 |
| X5 | L478-482 | `assertRetiredRulesAbsent` 헬퍼 | 삭제 |
| X6 | L483 | `assertRetiredRulesAbsent(JSON.stringify(rulePins), 'rule pins');` | 삭제 |
| X7 | L504-505 | verification·planning에 대한 `assertRetiredRulesAbsent` | 삭제 |
| X8 | L508 | role 루프의 `assertRetiredRulesAbsent(profile, ...)` | 삭제 |
| X9 | L515-520 | 빈 줄, registry `assertRetiredRulesAbsent`, `for (const reference of ['verification', 'planning'])` 루프 | 삭제 |
| X10 | L585-597 | test `'policy and fragment sources omit the retired final order phrases'`와 뒤 빈 줄 | 삭제 |
| X11 | L727-750 | test `` `${platform} sources and rendered profiles omit the retired verification sentences` ``와 뒤 빈 줄 | 삭제 |
| X12 | L751-763 | test `` `${platform} sources and rendered profiles omit the retired final order phrases` ``와 뒤 빈 줄 | 삭제 |

full-regression test(L465-521)에서 남기는 것: test 이름, `designPath`와 RP-499 origin assertion, RP-1014 부재 assertion(AJ-3), `planningReview`, 문단 시작 순서 검사(RP-409/RP-1008, RP-565/RP-1009/RP-1010/RP-1011, RP-871)와 1회 출현 검사, RP-569/RP-869/RP-1004 검사, planning의 RP-1012 인접쌍과 1회 출현 검사, role 루프의 RP-1013 경계 검사.

파일 전체에서 남기는 것: AJ-4의 부재 assertion 전부와 위 표에 없는 모든 test. 삭제 뒤에도 `registrySource`, `readAgent`, `verificationDocument`, `planning`은 계속 쓰이므로 사용하지 않는 식별자가 남지 않습니다.

삭제한 test 이름을 참조하는 다른 파일: `tests/installer-parity.json`, `scripts/check-installer-parity.mjs`에는 없습니다. `docs/superpowers/plans/2026-11-22-qa-owned-verification.md`의 언급은 역사 기록이라 바꾸지 않습니다.

## 5. 파일과 계약 변경 표

| 파일 / 계약 | 변경 여부 | 이유 |
| --- | --- | --- |
| `shared/skill/references/verification-common.md` | 변경 | §4.1 문장 하나 |
| `lib/prompts/agent-fragments.json` | 변경 | §4.2 문장 하나 삽입 |
| `tests/node/fixtures/rule-pins.json` | 변경 | RP-843 text·origin 갱신, RP-1015 추가 |
| `tests/node/test-scope-contract.test.mjs` | 변경 | §4.3 삭제와 §4.2 한 줄 추가 |
| `tests/node/agent-fragments.test.mjs` | 변경 | 1단계 순서 목록에 RP-1015 추가 |
| `MANIFEST.sha256` | 재생성 | `verification-common.md`, `agent-fragments.json` 해시 줄만 바뀜 |
| `tests/node/fixtures/installed-layout-golden.json` | 재생성(키 한정) | 모든 레이아웃의 `skills/arc/references/verification-common.md`, Tester 프로필을 설치하는 레이아웃의 `agents/arc-tester.md`·`agents/arc-tester.toml` 키만. 다른 키가 바뀌면 멈추고 보고 |
| `{platform}/skill/references/verification.md` | 변경 없음 | 공통 문구는 verification-common에 있음 |
| `{platform}/agents/arc-tester.md` 템플릿 | 변경 없음 | fragment는 설치 시 렌더됨 |
| `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json` | 변경 없음 | `update-role-policy.mjs --check`로 확인 |
| `tests/installer-parity.json`, `scripts/check-installer-parity.mjs` | 변경 없음 | 삭제한 test 이름을 참조하지 않음 |
| 다른 handoff-prep, planning, SKILL.md | 변경 없음 | 범위 밖 |
| 역사 문서 | 변경 없음 | 기록 보존 |
| 계약: Tester 행동 | 변경(명시화) | task mode와 plan-approved capture의 baseline mode에서 full regression 명령은 실행하지 않고 instruction conflict로 반환. 기존 금지와 같은 방향이며 새 권한 없음 |
| 계약: Orchestrator의 Baseline mode 배정 | 변경 없음(의미) | 문구만 명확하게 |

## 6. 완료 기준

- C1: `verification-common.md`에 §4.1의 새 문장이 정확히 1회 있고, `assigns that step`은 이 파일과 `rule-pins.json`에 없습니다. RP-843의 text가 새 문장과 같고 origin에 이 설계 경로가 있습니다.
- C2: `tester.verification-steps` 1단계에서 RP-839 → RP-1015 → RP-944 → RP-945 순서가 지켜지고, 4개 플랫폼의 렌더된 Tester 프로필에 RP-1015 문장이 정확히 1회 있습니다.
- C3: `rule-pins.json`에 RP-1015가 §4.2의 필드대로 있고 RP-1014는 없습니다. 스키마 검사와 "every rule pin appears" 검사를 통과합니다.
- C4: `test-scope-contract.test.mjs`에 `retiredPhrases`, `retiredFinalOrderPhrases`, `retiredRules`, `assertRetiredRulesAbsent`, `Wait once for long commands`가 없고, X3, X10, X11, X12의 test 이름도 없습니다. §4.3의 유지 목록 assertion은 모두 남아 있습니다.
- C5: 삭제한 test 이름을 참조하는 비역사 파일이 없습니다.
- C6: `MANIFEST.sha256`에서 §5의 두 줄만 바뀌고 `node scripts/update-manifest.mjs --check`가 통과합니다.
- C7: golden에서 §5의 키만 바뀌고 `tests/node/installed-layout-golden.test.mjs`가 통과합니다.
- C8: `node scripts/update-role-policy.mjs --check`가 통과하고 role-policy 파일은 그대로입니다.
- C9: §7의 관련 테스트가 모두 통과합니다.

## 7. 필수 검사 (관련 테스트와 check script만)

- Node: `tests/node/test-scope-contract.test.mjs`, `tests/node/agent-fragments.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/instruction-language.test.mjs`, `tests/node/run-mode-contract.test.mjs`, `tests/node/profile-render.test.mjs`, `tests/node/installed-layout-golden.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/composite-instructions.test.mjs`, `tests/node/global-config.test.mjs`
- Python: `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py`
- Check script: `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`
- Runner가 serial로 선언한 파일은 별도 명령으로 `--test-concurrency=1`로 실행합니다.

## 8. 위험

- R1: golden이나 MANIFEST가 예상보다 많은 키에서 바뀔 수 있습니다. §5 목록 밖의 변화가 나오면 멈추고 보고합니다.
- R2: 퇴역 문구 검사를 지우면 옛 문구가 다시 들어와도 이 파일로는 잡지 못합니다. 사용자 결정 D-del로 받아들인 결과이며, 양성 pin 검사와 Orchestrator 검토가 일부를 대신합니다.
- R3: 새 Tester 문장이 Full regression baseline Tester를 막을 수 있습니다. "for a plan-approved capture"로 범위를 좁혀 줄였습니다.
- R4: 줄 번호는 HEAD `e89d7c57` 기준입니다. Implementer는 아래쪽부터 지우거나 내용으로 위치를 찾습니다.

## 9. 범위 밖 관찰 (이번에 고치지 않음)

Tester fragment의 RP-839는 "In baseline mode, run only the plan-approved capture commands"인데, Full regression baseline Tester도 `mode: baseline`으로 배정되고 brief는 approval record를 인용합니다. Tester 프로필에는 full regression baseline 경로가 없어서 그런 brief를 instruction conflict로 볼 수 있는 기존 공백이 있습니다. 이번 새 문장은 이 공백을 키우지 않도록 범위를 좁혔습니다.

## 10. 개정 v2 (2026-12-14, 사용자 결정 반영)

v1 승인 질문에서 사용자는 두 가지를 넓혔습니다. 아래 내용이 §2~§9의 해당 부분보다 우선합니다.

| ID | 결정 | 대체 대상 |
| --- | --- | --- |
| U-4 | retired 이름이 없는 옛 문장 부재 검사와 RP-1014 ID 부재 검사까지 삭제 | AJ-3, AJ-4 |
| U-5 | Tester 프로필에 Full regression baseline 수행 경로를 이번에 추가 | §9 (범위 밖 관찰) |

### 10.1 U-4: 추가 삭제 (`tests/node/test-scope-contract.test.mjs`, 줄 번호는 HEAD `e89d7c57` 기준)

| # | 줄 | 내용 | 처리 |
| --- | --- | --- | --- |
| Y1 | L19 | `const oldFinalPlanRecheckSentence = ...` | 삭제 |
| Y2 | L26 | `const oldReviewerVerificationPhrase = ...` | 삭제 |
| Y3 | L405 | `assert.ok(!paragraph.includes('adds no question'), platform);` | 이 줄만 삭제 |
| Y4 | L468 | `RP-1014` 부재 assertion | 이 줄만 삭제 |
| Y5 | L541-543 | test `'ARC agent fragments omit the project suite instruction'`와 뒤 빈 줄 | test 삭제 |
| Y6 | L556 | `oldFinalPlanRecheckSentence` 부재 assertion | 이 줄만 삭제 |
| Y7 | L613 | `oldReviewerVerificationPhrase` 부재 assertion | 이 줄만 삭제 |
| Y8 | L635 | `oldFinalPlanRecheckSentence` 부재 assertion | 이 줄만 삭제 |
| Y9 | L660-665 | test `` `${platform} verification omits the runtime commands section` ``와 뒤 빈 줄 | test 삭제 |
| Y10 | L675-676 | `runId`, `baseline record reference` 부재 assertion | 이 두 줄만 삭제 |
| Y11 | L690 | `.claude/worktrees` 옛 문장 부재 assertion | 이 줄만 삭제 |
| Y12 | L715-719 | test `` `${platform} ARC references omit the project suite instruction` ``와 뒤 빈 줄 | test 삭제 |
| Y13 | L764-771 | test `` `${platform} agent templates and rendered profiles omit the project suite instruction` ``와 뒤 빈 줄 | test 삭제 |

규칙:
- 같은 test 안의 양성 assertion(존재·순서·인접·1회 출현 검사)은 모두 남깁니다.
- 줄 삭제 뒤 assertion이 하나도 남지 않는 test는 test째 지웁니다. 사용하지 않게 된 상수·import(예: `runtimeCommandsAnchor`, `readdirSync`, `renderAgent`)도 지웁니다. 다른 곳에서 쓰이면 남깁니다.
- 이 파일에서 문구 부재(`!...includes`, `doesNotMatch`)를 검사하는 assertion이 위 목록 밖에 더 있으면 지우지 말고 Orchestrator에 보고합니다.
- C4에 추가: `oldFinalPlanRecheckSentence`, `oldReviewerVerificationPhrase`, `project suite`, `'adds no question'`, `baseline record reference`, `'rule pins must omit RP-1014'` 문자열이 이 파일에 없습니다. (v2.1 정정: 처음 문구 `'RP-1014'`는 §10.3이 요구하는 `pinText('RP-1014')` 양성 검사와 상충했습니다. 의도는 RP-1014 부재 assertion(Y4) 삭제이므로 그 assertion의 문자열로 좁힙니다.)

### 10.2 pin ID 변경

RP-1014 부재 검사를 지우므로 §4.2의 새 금지 문장 pin은 **RP-1014**로 씁니다. U-5의 새 문장은 **RP-1015**입니다. 두 pin 모두 `"doc": "agent:tester"`, `"platforms": ["claude","codex","gemini","grok"]`, `"origin": ["docs/superpowers/specs/2026-12-14-review-notes-cleanup-design.md"]`, 배열 끝(RP-1013 뒤)에 RP-1014, RP-1015 순서로 넣습니다. category는 RP-1014 `prohibition`, RP-1015 `role-boundary`입니다(스키마 허용 값: approval, external, git, permission, prohibition, role-boundary).

### 10.3 U-5: Full regression baseline 수행 경로 (`tester.verification-steps` 1단계)

- 위치: RP-839 문장 → RP-1014(§4.2 금지 문장) → RP-1015(아래 새 문장) → RP-944 순서.
- RP-1015 문장: `When a baseline-mode brief instead cites a full regression approval record, run only its suite commands, or only the shard the brief names with `shard: <id> of <n>`, in the base worktree the brief supplies, write logs only to the brief's temporary location, and report per-test-name results for each suite command with its exit code and log path; classify no failure and edit nothing.`
- 근거: `verification-common.md` **Full regression baseline**(Tester는 같은 suite 명령을 base worktree에서 실행하고, Baseline mode의 실행 규칙을 따르며, suite 명령마다 test 이름별 결과·exit code·log 경로를 보고)와 handoff-prep의 `mode: baseline` brief 입력(approval record, suite 명령, shard manifest, 임시 위치)을 Tester 쪽 행동으로 옮긴 것입니다. 새 권한이나 새 정책은 없습니다.
- RP-1014와의 관계: RP-1014는 task mode와 plan-approved capture에만 적용되고, RP-1015는 approval record를 인용한 baseline brief에만 적용되므로 겹치지 않습니다.
- 검사:
  - `tests/node/agent-fragments.test.mjs`: `order(step(1), ['RP-839', 'RP-1014', 'RP-1015', 'RP-944', 'RP-945']);`
  - `tests/node/test-scope-contract.test.mjs` task-mode test의 플랫폼 루프: RP-1014, RP-1015 각각 `assertOccursOnce(renderPlatformProfile(platform, 'tester'), pinText(...))`.
- 정책 문서(`verification-common.md`, handoff-prep)와 `role-policy.json`은 바꾸지 않습니다.

### 10.4 완료 기준 변경

- C2 → 1단계 순서 RP-839 → RP-1014 → RP-1015 → RP-944 → RP-945. 4개 플랫폼의 렌더된 Tester 프로필에 RP-1014, RP-1015가 각각 정확히 1회 있습니다.
- C3 → `rule-pins.json`에 RP-1014, RP-1015가 §10.2 필드대로 있고, 스키마 검사와 "every rule pin appears" 검사를 통과합니다.
- C4 → §4.3과 §10.1을 모두 반영합니다.
- C10: `verification-common.md`와 `{platform}/skill/references/handoff-prep.md`는 §4.1의 한 문장 외에는 바뀌지 않습니다.
- MANIFEST·golden의 예상 변경 범위(§5)는 그대로입니다.

### 개정 이력

| 버전 | 날짜 | 내용 |
| --- | --- | --- |
| v1 | 2026-12-14 | Architect 초안 |
| v2 | 2026-12-14 | U-4(옛 문장 부재 검사 삭제, pin ID 재배정), U-5(Full regression baseline Tester 경로) |
| v2.1 | 2026-12-14 | Tester가 찾은 §10.1 C4 문구와 §10.3의 상충을 Orchestrator가 정정(의미 변경 없음) |
| v3 | 2026-12-14 | Reviewer 비차단 지적: RP-839 범위를 plan-approved capture로 좁힘(§11) |

## 11. 개정 v3 (2026-12-14, Reviewer 비차단 지적, 사용자 결정 U-6)

v2 구현에 대한 Reviewer 검토(승인, 비차단 1건)에서 기존 Tester 문장 RP-839의 "only"가 RP-1015와 문자 그대로 충돌한다는 지적이 나왔습니다. RP-839는 "In baseline mode, run only the plan-approved capture commands"라고 조건 없이 말하므로, approval record를 인용한 Full regression baseline brief를 Tester가 instruction conflict로 볼 수 있습니다. 사용자는 이번에 RP-839를 좁혀 고치기로 했습니다(U-6).

### 11.1 변경

- 위치: `lib/prompts/agent-fragments.json`의 `tester.verification-steps` 1단계, RP-839 문장(위치와 뒤 문장 순서는 그대로).
- 바꾸기 전: `In baseline mode, run only the plan-approved capture commands in the base worktree the brief supplies, write logs and captures only to the brief's temporary location, and report each capture's command, exit code and output path; classify no failure and edit nothing.`
- 바꾼 후: `In baseline mode for a plan-approved capture, run only its capture commands in the base worktree the brief supplies, write logs and captures only to the brief's temporary location, and report each capture's command, exit code and output path; classify no failure and edit nothing.`
- `tests/node/fixtures/rule-pins.json`의 RP-839: `text`를 새 문장으로 바꾸고 `origin`에 이 설계 경로를 추가합니다. 기존 origin, id, doc, platforms, category는 그대로입니다.
- 순서 검사(`RP-839 → RP-1014 → RP-1015 → RP-944 → RP-945`)와 다른 테스트는 바꾸지 않습니다. 역사 문서(`docs/superpowers/specs/2026-11-29-*`)의 옛 문장은 그대로 둡니다.
- 생성 파일: MANIFEST는 `lib/prompts/agent-fragments.json` 줄, golden은 이미 v2에서 바뀐 `agents/arc-tester.*` 8개 키만 다시 바뀝니다. 예상 범위(§5, MANIFEST 2줄·golden 24키 vs `e89d7c57`)는 그대로입니다.

### 11.2 완료 기준

- C11: `agent-fragments.json`과 `rule-pins.json`에 §11.1의 새 RP-839 문장이 각각 정확히 1회 있고 옛 문장 `In baseline mode, run only the plan-approved capture commands`는 두 파일에 없습니다. RP-839 origin에 이 설계 경로가 있습니다. 4개 플랫폼의 렌더된 Tester 프로필에 새 문장이 1회 있습니다.
- C1~C10(v2.1)은 그대로 유지됩니다. MANIFEST·golden 변경 범위도 §5 그대로입니다.
- 검사는 §7과 같습니다(관련 테스트와 check script만, full regression 없음).
