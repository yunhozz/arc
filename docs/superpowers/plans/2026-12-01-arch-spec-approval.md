# Architectural spec 승인·plan 승인 분리 구현 계획

> **For agentic workers:** 이 계획은 ARC 역할 흐름으로 실행합니다. 작업마다 Implementer → fresh Tester(`mode: task`) → Orchestrator 수락·커밋 순서입니다. 진행 상황은 체크박스(`- [ ]`)로 기록합니다.

**목표**

L6 Architectural의 승인 단위를 "spec+plan 한 번에 승인"에서 다음 두 단계로 바꿉니다(D1).

1. spec 승인
2. plan 승인. spec 승인 뒤에 spec이 바뀌었으면 그 diff를 plan 승인 요청에 첨부합니다(D2).

흐름: start confirmation → spec 초안·저장·검토(builder check 포함) → **spec 승인** → fresh Planner → plan 초안·저장·검토 → **plan 승인(spec diff 포함)** → planning 문서 커밋 1개 → Implementer

**구조**

- 런타임은 바꾸지 않습니다(J2, E2). plan 승인 기록 A_p가 승인된 spec과 plan을 모두 덮고, 모든 문서의 `approvalRef`는 A_p를 가리킵니다. spec 승인 A_s는 정본 기록과 plan 승인 요청 문안에만 남깁니다.
- 실행 중 문서 개정의 승인 규칙(planning-common L247, handoff-prep-common L39)은 유지합니다(E1).
- 기존 anchor `architectural-combined-approval`은 유지합니다. 플랫폼 `planning.md`에는 새 anchor `architectural-spec-and-plan-approvals`를 그 앞줄에 더합니다(J10).
- R 항목은 R0–R6 7개를 그대로 둡니다. `test_arc_policy.py:920`이 R0..R6 목록을 정확히 검사하기 때문입니다. 새 규칙(D2, J5, J6, J8, J9)은 기존 R 항목 안에 넣습니다.

**기술 스택:** Node ≥22 `node:test`, Python `unittest`, JSON fixture, `scripts/*.mjs` 생성기

**설계 근거:** `.git/arc/handoff/arch-spec-approval.md`의 "Design" 절에 D1, D2, E1, E2, J1–J10, AC1–AC6이 있습니다. 이 설계는 2026-12-01에 승인되었습니다.

## 실행 대상

| 항목 | 값 |
|---|---|
| 작업 위치 | `/Users/ma-24-007/Desktop/workspace/arc` (현재 checkout) |
| 브랜치 | `chore/task-boundary-gate` (2026-12-01 사용자 선택 "현재 브랜치 그대로") |
| 기준 HEAD | `f7313e92`. 이 계획의 docs 커밋을 만든 뒤에는 그 커밋이 작업 base입니다. |
| 정본 기록 | `.git/arc/handoff/arch-spec-approval.md` |
| 수준 | L5 Planned |
| 위험도 | significant |
| Run mode | Supervised |

## Global Constraints

**Git**

- Implementer와 Tester는 Git 상태를 바꾸지 않습니다. 읽기 전용 `git diff`, `git status`, `git grep`, `git show`만 씁니다.
- 커밋은 Orchestrator가 수락한 뒤 작업당 1개를 만듭니다. 형식은 `type(scope): 한국어 설명`입니다.
- 실행 중에 계획을 개정하면 다음 작업 커밋에 `Plan-Revision` trailer로 함께 넣습니다.

**편집 범위**

- 작업별 "편집 허용 파일"만 고칩니다. 범위 밖 파일을 고쳐야 하면 멈추고 보고합니다.
- bridge Implementer의 allowedPaths는 나중에 넓힐 수 없습니다. 그래서 hash pin과 fixture 파일은 처음부터 모두 허용 목록에 넣었습니다.

**문구**

- 저장소 문구는 영어로 쓰고, 플랫폼 이름을 넣지 않습니다.
- 금지 구절을 새 문장에 넣지 않습니다.
  - `test_arc_policy.py`의 "review only", "if needed", "and focused questions"
  - `REMOVED_WORDING`(`test_arc_policy.py:880-894`). 특히 `spec approval precedes dependent planning`, `written-spec approval before`, `After written-spec approval`, `obtains written-spec approval`, `Required written-spec approval precedes`, `| Written spec approval |`, `sequential design/spec/plan approvals`
- 새 pin 문장은 다른 테스트 파일에 리터럴로 쓰지 않습니다(`rule-pins.test.mjs`). 테스트에서는 `pinText('RP-xxx')`로 참조합니다.
- `[planning.planner-brief]`의 "For design and brainstorming" 앞부분에 `send|return|route|request|ask|assign … Planner|correction|revision` 패턴을 새로 만들지 않습니다(`role-policy.test.mjs:291-294`).
- 4개 플랫폼 `planning.md`의 승인 절은 바이트까지 같아야 합니다(`test_arc_policy.py:911-921`).

**실행**

- 모든 명령은 foreground로 실행합니다. `&`는 쓰지 않습니다.
- 로그 폴더를 먼저 만듭니다: `mkdir -p "$TMPDIR/arc-arch-spec-approval"`. 이하 `<LOG>`라고 부르며, 작업 위치 밖에 있습니다.
- Node는 `node --test --test-reporter=tap --test-timeout=300000 tests/node/<file>.test.mjs …` 형태로 실행합니다. 디렉터리만 넘기지 않습니다.
- Python은 `python3 -B -m unittest …` 형태로 실행합니다.

**재생성 순서**

1. `node scripts/update-role-policy.mjs`(`--check` 없이)를 실행합니다. 4개 `planning.md`의 managed section이 다시 만들어집니다.
2. `node scripts/update-runtime-assets.mjs`(`--check` 없이)를 실행합니다. `lib/policy/role-policy.json`이 `shared/skill/runtime/role-policy.json`으로 복사됩니다(`update-runtime-assets.mjs:20-21`).
3. `node scripts/update-manifest.mjs`를 실행합니다.
4. `instruction-contracts.json` `protected`의 role-policy 해시 2개를 갱신합니다. 값은 `shasum -a 256 lib/policy/role-policy.json shared/skill/runtime/role-policy.json` 결과이며, 두 값은 같아야 합니다.
5. golden을 수동으로 갱신합니다. `installed-layout-golden.test.mjs` 실패 diff에 나온 실제 해시를 옮겨 적습니다(선례: bridge-full-regression 계획 Step 3).
6. `renderingBaseline`을 수동으로 갱신합니다. `plan.test.mjs` 실패에 나온 실제 digest를 옮겨 적습니다.

- `node scripts/build-native.mjs`는 `build/native/<tuple>/`이 없을 때만 실행합니다.

**TDD:** pin과 테스트 단언을 먼저 고쳐 RED를 확인합니다. 그다음에 원천 문구를 고칩니다.

---

## T1 Architectural spec·plan 승인 분리 (규칙 문서 + role-policy + fragment + pin + 해시)

**선행 조건:** 계획 승인, 계획 docs 커밋

**목표:** AC1–AC6. 모든 사본에 새 흐름을 반영하고, 런타임 diff는 0줄로 둡니다.

**편집 허용 파일 (정확한 목록)**

규칙 문서:

- `shared/skill/references/planning-common.md`
- `{claude,codex,gemini,grok}/skill/references/planning.md` (원천 문구와 생성기가 쓰는 managed section)
- `{claude,codex,gemini,grok}/skill/references/handoff-prep.md` (RP-033 문장만)
- `shared/skill/references/handoff-prep-common.md` (L20만)
- `shared/skill/references/coordination-common.md` (L79의 괄호 하나만)

정책과 fragment:

- `lib/policy/role-policy.json` (`[planning.planner-brief]`의 `text`만)
- `shared/skill/runtime/role-policy.json` (생성기 결과)
- `lib/prompts/agent-fragments.json` (L50, L54, L78의 문장만)

테스트와 fixture:

- `tests/node/fixtures/rule-pins.json`
- `tests/node/fixtures/instruction-contracts.json` (`protected`의 role-policy 해시 2개만)
- `tests/node/fixtures/installed-layout-golden.json` (해시 값만)
- `tests/node/plan.test.mjs` (`renderingBaseline` 값만)
- `tests/node/agent-fragments.test.mjs`
- `tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/test_claude_payload.py`

재생성 결과와 진행 기록:

- `MANIFEST.sha256`
- 이 계획의 진행 기록은 Orchestrator만 고칩니다.

**변경하지 않는 파일과 이유**

| 파일 | 이유 |
|---|---|
| `lib/runtime/**`, `shared/skill/runtime/*.mjs` | J2, E2: 하나의 승인 기록이 문서 세트를 덮는다는 런타임 계약이 그대로입니다. |
| `tests/node/runtime-target-preparation.test.mjs` | "combined"는 테스트 이름과 식별자에만 있습니다(Orchestrator 확인). |
| `tests/node/run-mode-contract.test.mjs` | Full Auto 표의 머리와 token만 검사하고 행 이름이나 행 수는 고정하지 않습니다(`:30-47`, Orchestrator 확인). |
| `shared/skill/references/handoff-common.md` L162, `verification-common.md` L126/L157 | 문서 세트를 가리키는 문구이며 이번 변경과 무관합니다(설계 No change). |
| `planning-common.md` L247, `handoff-prep-common.md` L39 (RP-383, RP-674) | 실행 중 개정 승인 규칙입니다. E1에 따라 유지합니다. |
| `planning-common.md` L140, RP-206 ("combined probe", "combined scope") | 승인과 무관한 단어입니다. |
| `{platform}/skill/SKILL.md` | 저장소 전체 grep에서 0건입니다. |
| `{platform}/agents/arc-*` | 자리표시자이며 설치 시 렌더링됩니다. |
| `tests/node/runtime-versions.test.mjs` | `expectedModules`에 `role-policy.json`이 없습니다(`:20-24`). HSR 검사는 lib와 shared가 같은지만 봅니다(`:58-59`). |
| `tests/node/test-scope-contract.test.mjs`, `tests/installer-parity.json` | 바뀌는 문단과 매핑되는 항목이 없습니다. |

### Step 0: 위치 확인 (읽기 전용)

- [ ] 다음 grep을 실행합니다. 일치하는 파일이 허용 목록과 위 무변경 표 안에만 있어야 합니다. 그 밖의 파일에서 일치하면 보류합니다.
  ```
  git grep -n -F -e 'combined approval' -e 'combined spec+plan' -e 'separate spec approval' -e 'approval between the spec and plan' -e 'enters the document set before dependent planning' -e '(for the Architectural plan stage, the reviewed spec path, version and SHA-256)' -e 'the reviewed spec path/version/SHA-256 and review evidence' -- ':!docs'
  ```
- [ ] 새 pin 번호는 RP-951부터 씁니다. 현재 최대 번호는 RP-950입니다.
- [ ] **pin 갱신 규칙:** 아래 Step 2에서 바꾸는 old 문자열을 `text`에 포함한 pin은 모두 ID를 유지하고 `text`만 고칩니다. 아래 표에 없는 pin이 이 조건에 걸리면 같은 규칙으로 고치고 그 ID를 보고합니다. 보류 사유가 아닙니다.

**pin 변경표** (ID는 유지하고 `text`만 교체합니다. old 텍스트는 해당 pin의 `text` 전체입니다.)

| pin | 위치 | 처리 |
|---|---|---|
| RP-033 | 4개 `handoff-prep.md` L60 | → 문장 H1 |
| RP-037 | fragment L50 (planner) | → F1 |
| RP-038 | fragment L78 (architect) | → F3b |
| RP-208 | planning-common L169 | → C3 |
| RP-211 | planning-common L170 | → C4 |
| RP-225 | planning.md R0 첫 문장 | → R0의 첫 문장 |
| RP-226 | R0 둘째 문장 | 변경 없음 |
| RP-227 | R0 셋째 문장 | → `Request no other approval between the spec and plan stages.` |
| RP-228 | R1 첫 문장 | → R1의 첫 문장 |
| RP-229 | R1 셋째 문장 | → R1의 `Request one plan approval … cite it.` |
| RP-230 | R2 첫 문장 | → R2의 첫 문장 |
| RP-231 | R2 둘째 문장 | → R2의 `Orchestrator revises … revised spec or plan set.` |
| RP-232 | `Partial approvals never carry over.` | 변경 없음 |
| RP-233 | R3 첫 문장 | → R3의 첫 문장 |
| RP-234, RP-235, RP-381 | R4, R5 | 변경 없음 |
| RP-236 | R6 첫 문장 | → `Commit and Implementer (R6): Before plan approval, commit no planning document and start no Implementer; spec approval alone authorizes neither.` |
| RP-243 | planning-common L214 | → C7 |
| RP-247 | planning-common L219 | → C8 |
| RP-252 | planning-common L223 | → C9 |
| RP-257 | planning-common L225 | → C10 |
| RP-356 | Full Auto 표 | → 행 A1 |
| RP-378 | R0 전체 항목 | → R0 항목 전체 |
| RP-379 | R2 전체 항목 | → R2 항목 전체 |
| RP-380 | R3 전체 항목 | → R3 항목 전체 |
| RP-382 | R6 전체 항목 | → R6 항목 전체 |
| RP-660 | planning-common L52 괄호 | → C12 괄호 |
| RP-662 | planning.md L46 item 5 | → P5 |
| RP-668, RP-934 | planning-common L235 | → C11. RP-934는 표 행 전체이고, RP-668은 앞뒤 `\| L6 Architectural \| … \|`를 뺀 셀 내용입니다. |
| RP-673 | handoff-prep-common L20 | → H2 |
| RP-679 | coordination-common L79 괄호 | → C12 괄호 |
| RP-833 | `[planning.planner-brief]` 렌더 문장 | 괄호는 C12로, "then obtain one combined spec+plan approval" 부분은 role-policy new로 바꿉니다. pin `text`에 들어 있는 부분만 바꿉니다. |
| RP-383, RP-674, RP-206 | 실행 중 개정 문구, 무관 문구 | 변경 없음 |
| 새 RP-951 | R1 둘째 문장(정합성 확인) | 추가. 4개 플랫폼, `doc: planning`, `category: approval` |
| 새 RP-952 | R3 둘째 문장(spec diff) | 추가 |
| 새 RP-953 | R3 셋째 문장(기록) | 추가 |
| 새 RP-954 | Full Auto 행 A2 | 추가 |

### Step 1: pin과 테스트 먼저 수정 (RED)

- [ ] `rule-pins.json`: 위 표대로 고칩니다. 새 pin의 `origin`은 그 pin을 확인하는 테스트 줄입니다.
- [ ] `instruction-contracts.json`: 이 Step에서는 고치지 않습니다. 재생성 순서 4에서 실제 해시로 고칩니다.
- [ ] `tests/test_arc_policy.py`
  - L143 `"one combined approval"` → `"plan approval (with any spec diff)"`
  - L388 정규식 끝 `.*obtain the combined approval` → `.*obtain the spec approval.*obtain the plan approval`
  - L835-836 토큰
    - `"architectural: dependent plan drafting/save/review/revision"` → `"architectural: spec approval → dependent plan drafting/save/review/revision"`
    - `"one combined approval; planned: plan approval"` → `"plan approval (with any spec diff); planned: plan approval"`
  - L877 `'## Architectural combined approval'` → `'## Architectural spec and plan approvals'`. L876의 anchor는 그대로 둡니다.
  - L879 `FULL_AUTO_GATES` → `("Architectural spec approval", "Architectural plan approval (with any spec diff)", "Plan approval")`
  - `REMOVED_WORDING`에 다음 4개를 추가합니다(AC1): `'one combined spec+plan approval'`, `'receive one combined approval'`, `'without a separate spec approval'`, `'Request no approval between the spec and plan stages'`
  - 테스트 메서드 이름(`test_combined_approval_*`)은 유지합니다(AJ-P8).
- [ ] `tests/test_claude_payload.py` L652-653: test_arc_policy L835-836과 같은 두 토큰으로 바꿉니다.
- [ ] `tests/test_harness_contract.py`
  - L165 정규식 리터럴 `the reviewed architectural spec enters the document set before dependent planning; approval follows once for the full set`를 C7의 소문자 형태로 바꿉니다: `the reviewed architectural spec takes its own approval before dependent planning; the plan approval then covers the approved spec, any attached spec diff and every plan`
  - L367-368: 같은 두 토큰으로 바꿉니다.
  - L570-572의 문장 리터럴: 아래 C9 전문으로 바꿉니다.
  - L587 `"one combined approval"` → `"plan approval (with any spec diff)"`
  - L41(실행 중 개정 규칙)은 바꾸지 않습니다.
- [ ] `tests/node/agent-fragments.test.mjs` L120
  - 테스트 이름을 `'rendered planner profiles require an approved spec and separate spec and plan approvals'`로 바꿉니다.
  - `removed` 배열에 `'one combined approval'`을 추가합니다.
  - architect 렌더링 검사(L133 이후 테스트)에 `'without a separate spec approval'`이 없다는 단언을 추가합니다.
- [ ] RED를 확인합니다. 새 단언과 바뀐 pin만 실패해야 합니다.
  ```
  node --test --test-reporter=tap --test-timeout=300000 tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs > <LOG>/t1-red.tap 2>&1
  python3 -B -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload > <LOG>/t1-red-py.log 2>&1
  ```

### Step 2: 원천 문구 수정

아래 문장은 의도한 최종 문안입니다. 금지 구절이나 pin 중복 때문에 표현을 바꿔야 하면, 의미는 유지하고 바꾼 내용을 보고합니다.

**4개 플랫폼 `planning.md` (4개 모두 같은 문안)**

- 승인 절 머리를 아래 3줄로 바꿉니다.
  - old: `<a id="architectural-combined-approval"></a>` 다음 줄 `## Architectural combined approval`. claude, gemini, grok은 L60-61, codex는 L62-63입니다.
  - new:
    ```
    <a id="architectural-spec-and-plan-approvals"></a>
    <a id="architectural-combined-approval"></a>
    ## Architectural spec and plan approvals
    ```
- **R0** (RP-378 전체 교체):
  `1. Sequential drafting (R0): Assign the fresh plan Planner only after the Architect (spec author) returned the complete draft and self-review, Orchestrator saved it in the prepared target, reviewed it and made needed revisions, the user approved that spec under R1, and the approved spec's path, version and SHA-256 and its spec approval reference are fixed and cited in the plan brief. NEVER draft a plan early or dispatch the Architect for the spec and the Planner for the plan in parallel. Request no other approval between the spec and plan stages.`
- **R1** (old 항목 `2. Approval unit (R1): …` 전체 교체):
  `2. Approval units (R1): Request spec approval for the exact spec version and SHA-256 after Orchestrator's review and any needed builder check are complete, attaching the builder-check judgments and the spec's complete author-judgment list ([decision inventory](#decision-inventory)); record it in the canonical handoff record and cite it in the plan approval request. Before requesting plan approval, verify spec↔plan consistency: every spec requirement and acceptance criterion maps to plan tasks or final verification, and the plan cites the approved spec version and SHA-256. Request one plan approval for the exact versions and SHA-256 of every in-scope plan and of the current spec, attaching the complete author-judgment list of every plan and any spec diff under R3; record it once and make every document's `approvalRef` cite it.`
- **R2** (RP-379 전체 교체):
  `3. Partial answers (R2): A reply that approves only part of the spec, or only part of the plans and any attached spec diff, is a revision request. Orchestrator revises the documents directly, asking the user first for decisions outside approved scope; after any spec change it rechecks spec↔plan consistency; then it requests the same approval again for the whole revised spec or plan set. Partial approvals never carry over.`
- **R3** (RP-380 전체 교체):
  `4. Invalidation (R3): Any content change to a document after its approval request voids that request; request that approval again for the current version. A spec change after spec approval enters approval only through the plan approval request, which attaches the spec diff: the approved spec version and SHA-256 → the current version and SHA-256, the changed hunks, the reason, whether each change stays within the confirmed start scope, and the author judgments the change adds. Orchestrator records the change in the spec's decision record and adds no revision-history row before the planning-document commit.`
- **R4, R5:** 바꾸지 않습니다.
- **R6** (RP-382 전체 교체):
  `7. Commit and Implementer (R6): Before plan approval, commit no planning document and start no Implementer; spec approval alone authorizes neither. After plan approval, make one planning-document commit for the approved spec and every approved plan under [handoff-prep](handoff-prep.md#planning-document-commit).`
- **P5** (decision inventory item 5, RP-662 전체 교체):
  `5. Approval attachments: the Architectural spec approval request attaches the spec's complete author-judgment list and the builder-check judgments, and the plan approval request attaches the complete author-judgment list of every plan and the judgments any spec diff adds ([spec and plan approvals](#architectural-combined-approval)); the Planned plan approval request attaches the author judgments made since design approval. Attachments do not change the approval units.`
- **Full Auto 표:** `| Architectural spec+plan combined approval | auto | Only with zero open decisions; otherwise user |` 한 행을 아래 두 행으로 바꿉니다.
  - A1: `| Architectural spec approval | auto | Only with zero open decisions; otherwise user |`
  - A2: `| Architectural plan approval (with any spec diff) | auto | Only with zero open decisions, including the attached spec diff; otherwise user |`
- managed section(L132 근처)은 손으로 고치지 않습니다. 재생성 순서 1의 생성기가 씁니다.

**`shared/skill/references/planning-common.md`**

- C1 L103 (pin 없음)
  - old: `judgments made in the builder check join the [combined approval](planning.md#architectural-combined-approval) attachment list.`
  - new: `judgments made in the builder check join the [spec approval](planning.md#architectural-combined-approval) request's attachment list.`
- C2 L119 (pin 없음)
  - old: `| L6 | Architectural | A1 or A2 | Start confirmation → spec → plan → combined approval |`
  - new: `| L6 | Architectural | A1 or A2 | Start confirmation → spec → spec approval → plan → plan approval |`
- C3 L169 (RP-208)
  - new: `Architectural replaces design approval with one [start confirmation](planning.md#architectural-start-confirmation), then complete Architect spec/self-review, Orchestrator save/review/revision and the user's spec approval; a fresh plan Planner then drafts from the approved spec, and the plans receive a separate plan approval under [spec and plan approvals](planning.md#architectural-combined-approval).`
- C4 L170 (RP-211)
  - new: `Architectural always uses `writing-plans` and the separate spec and plan approvals regardless of size/locality/risk.`
- C5 L179 heading
  - `## Architectural combined approval` → `## Architectural spec and plan approvals`
  - L178 anchor는 그대로 두고, 이 파일에는 새 anchor를 추가하지 않습니다(AJ-P6).
- C6 L212 Plan 행 (pin 없음)
  - old: `Architectural: confirmed start scope and the reviewed spec path/version/SHA-256 and review evidence;`
  - new: `Architectural: confirmed start scope, the approved spec path/version/SHA-256, its review evidence and spec approval reference;`
- C7 L214 (RP-243)
  - old: `The reviewed Architectural spec enters the document set before dependent planning; approval follows once for the full set.`
  - new: `The reviewed Architectural spec takes its own approval before dependent planning; the plan approval then covers the approved spec, any attached spec diff and every plan.`
- C8 L219 (RP-247)
  - new: `Complete means every required document written and approved (Architectural: spec approval, then plan approval covering the approved spec and every plan; Planned: plan approval) and no unresolved decision requiring another document.`
- C9 L223 (RP-252)
  - new: `Order: initial design approval → explicit target and source snapshot → first required draft/self-review → focused preparation gate → actual preparation/comparison → save/review/revision → Architectural: spec approval → dependent plan drafting/save/review/revision → spec↔plan consistency check → plan approval (with any spec diff); Planned: plan approval → full set → verify existing commits/batch remaining approvals → final Git → Implementer.`
- C10 L225 (RP-257)
  - new: `Defer local `brainstorming`'s early spec commit: save/self-review/review the uncommitted spec, obtain the spec approval, draft/save/review all plans, obtain the plan approval, then final batch.`
- C11 L235 (RP-934, RP-668)
  - new: `| L6 Architectural | Start confirmation → reviewed written spec → spec approval → all `writing-plans` plans → plan approval (with any spec diff). First spec draft before target preparation; full set before batch/final checks/handoff |`
- C12 L52 괄호 (RP-660). 이 괄호는 L79 괄호, role-policy 괄호와 같은 문구입니다.
  - old: `(for the Architectural plan stage, the reviewed spec path, version and SHA-256)`
  - new: `(for the Architectural plan stage, the reviewed and approved spec path, version and SHA-256 and the spec approval reference)`
- L247은 바꾸지 않습니다.

**4개 `handoff-prep.md` L60 (RP-033)**

- H1 old 부분: `Architectural paths permit no document commit before the one combined spec+plan approval; after it, record the spec and every plan in one planning-document commit.`
- H1 new: `Architectural paths permit no document commit before the plan approval that covers the approved spec and every plan, and spec approval alone permits none; after plan approval, record the spec and every plan in one planning-document commit.`

**`handoff-prep-common.md` L20 (RP-673)**

- H2 old 부분: `(Architectural combined spec+plan approval; Planned plan approval)`
- H2 new: `(Architectural spec approval and plan approval; Planned plan approval)`
- L39는 바꾸지 않습니다.

**`coordination-common.md` L79 (RP-679, 파일 안에서 유일한 괄호)**

- old와 new는 C12 괄호와 같습니다.

**`lib/policy/role-policy.json` `[planning.planner-brief]` (RP-833)**

- 괄호: C12와 같은 old를 같은 new로 바꿉니다. 이 괄호는 "For design and brainstorming" 앞에 있으므로 금지 패턴이 새로 생기지 않는지 확인합니다.
- 끝부분
  - old: `assigning the plan Planner only after the spec is saved and reviewed, including Orchestrator's builder check and its applied revision when one was needed, and its path, version and SHA-256 are fixed; NEVER draft them concurrently; then obtain one combined spec+plan approval.`
  - new: `assigning the plan Planner only after the spec is saved and reviewed, including Orchestrator's builder check and its applied revision when one was needed, approved by the user, and its path, version and SHA-256 are fixed; NEVER draft them concurrently; then obtain a separate plan approval covering the approved spec and the plans.`

**`lib/prompts/agent-fragments.json`**

- F1 L50 planner (RP-037)
  - new: `Architectural plan drafting requires the saved, Orchestrator-reviewed and user-approved spec's path, version and SHA-256 and its spec approval reference; Planned plan drafting requires the approved design; NEVER draft a plan before or in parallel with the spec, and NEVER draft designs, start summaries or specs. The spec receives its own approval before plan drafting, and the plans receive a separate plan approval.`
- F2 L54 architect
  - old: `The spec and plans receive one combined approval; Scoped and Planned work have no spec stage.`
  - new: `The spec receives its own approval before plan drafting and the plans a separate plan approval; Scoped and Planned work have no spec stage.`
- F3 L78 architect (RP-038)
  - old: `without a separate spec approval; a fresh plan Planner drafts next.`
  - new: `and then requests the user's spec approval; a fresh plan Planner drafts after that approval.`
  - 적용하면 문장은 `…directly revises the same spec when needed and then requests the user's spec approval; …` 형태가 됩니다.
  - RP-038 `text`(F3b)는 `and then requests the user's spec approval; a fresh plan Planner drafts after that approval.`로 둡니다.
- fragment 수와 target 매핑은 바꾸지 않습니다.

### Step 3: 재생성

- [ ] Global Constraints의 재생성 순서 1–6을 차례로 실행합니다.
- [ ] MANIFEST에서 바뀐 줄이 허용 목록 파일과 생성 결과뿐인지 확인합니다.
- [ ] golden diff가 다음 항목에만 나오는지 확인합니다: 설치된 `planning.md`, `handoff-prep.md`, coordination 문서, `skills/arc/runtime/role-policy.json`, planner·architect 프로필.

### Step 4: GREEN

- [ ] 아래 Tester 명령이 모두 통과하는지 확인합니다.

**완료 기준**

| AC | 확인할 내용 |
|---|---|
| AC1 | 모든 사본에 새 흐름 문구가 있습니다. 승인 전 단계를 가리키는 "combined spec+plan approval", "one combined approval", "without a separate spec approval"은 grep에서 0건입니다. L247, L39의 실행 중 개정 문구는 남아 있습니다. |
| AC2 | R0–R6에 다음이 모두 들어 있습니다: Planner 배정 전 spec 승인, D2 diff 규칙, J5, J8, J9, spec 승인만으로는 커밋도 Implementer도 없음. 항목은 R0..R6 7개입니다. |
| AC3 | `role-policy.json` 두 사본이 같고, fragment가 반영되었고, `update-role-policy --check`가 통과합니다. |
| AC4 | `git diff --stat -- lib/runtime shared/skill/runtime ':!shared/skill/runtime/role-policy.json'` 출력이 비어 있습니다. 런타임 관련 테스트에 새 실패가 없습니다. |
| AC5 | pin, `instruction-contracts` protected 해시, golden, `renderingBaseline`, MANIFEST가 모두 일치합니다. Node와 Python에 새 실패가 없습니다. |
| AC6 | `#architectural-combined-approval` 링크가 모두 그대로 해석됩니다(`instruction-layout`, `test_arc_policy` anchor 검사). 새 anchor는 4개 `planning.md`에 1개씩 있습니다. |
| 범위 | 변경된 파일이 모두 허용 목록 안에 있습니다(`git status --porcelain`). |

**관련 테스트와 선정 이유 (Tester task mode 최소 목록)**

| 테스트 / 검사 | 이유 |
|---|---|
| `tests/node/rule-pins.test.mjs` | `rule-pins.json`이 바뀝니다. 렌더링된 문서와 프로필에서 pin을 찾습니다. |
| `tests/node/agent-fragments.test.mjs` | 변경 파일이며 fragment를 렌더링합니다. |
| `tests/node/role-policy.test.mjs` | `planner-brief` projection과 금지 패턴을 검사합니다(`:280-295`). |
| `tests/node/run-mode-contract.test.mjs` | Full Auto 표와 fragment를 읽습니다. |
| `tests/node/instruction-layout.test.mjs` | effective 문서, 링크, `protected` 해시를 검사합니다(`:108`). |
| `tests/node/plan.test.mjs` | `renderingBaseline` 해시를 비교합니다. |
| `tests/node/installed-layout-golden.test.mjs` | 설치 산출물 해시를 비교합니다. |
| `tests/node/manifest.test.mjs` | MANIFEST와 policy 산출물이 최신인지 검사합니다. |
| `tests/node/upgrade-harness.test.mjs` | fragment를 참조합니다. |
| `tests/node/parity-check.test.mjs`, `tests/node/instruction-language.test.mjs` | `role-policy.json`을 데이터로 읽습니다. |
| `tests/node/runtime-versions.test.mjs`, `tests/node/runtime-target-preparation.test.mjs` | AC4를 확인합니다(정책과 런타임 일치, 승인 런타임 무변화). |
| `tests.test_arc_policy`, `tests.test_harness_contract`, `tests.test_claude_payload` | 변경 파일이며, 승인 절과 금지 구절을 검사합니다. |
| `update-manifest --check`, `update-role-policy --check`, `update-runtime-assets --check`, `check-installer-parity --complete` | 계약 검사입니다. |

**Tester 명령 (fresh Tester, `mode: task`)**

```
mkdir -p "$TMPDIR/arc-arch-spec-approval"
node --test --test-reporter=tap --test-timeout=300000 tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/run-mode-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/plan.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs tests/node/upgrade-harness.test.mjs tests/node/parity-check.test.mjs tests/node/instruction-language.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-target-preparation.test.mjs > <LOG>/t1-related.tap 2>&1
python3 -B -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload -v > <LOG>/t1-py.log 2>&1
node scripts/update-manifest.mjs --check > <LOG>/t1-manifest.log 2>&1
node scripts/update-role-policy.mjs --check > <LOG>/t1-role-policy.log 2>&1
node scripts/update-runtime-assets.mjs --check > <LOG>/t1-assets.log 2>&1
node scripts/check-installer-parity.mjs --complete > <LOG>/t1-parity.log 2>&1
git status --porcelain
```

- 실패는 base 기준 정적 검사로 분류합니다.
- 알려진 baseline 실패는 `native-readdir` 2건(호스트 SDK 링커)과 `install-mode-n-platform.test.mjs` sandbox 시간 초과입니다. 판정 기준은 "새 실패 없음"입니다.

**이 작업이 바꾸는 내용을 고정하는 소비자**

- 위 테스트들
- `rule-pins.json`, `instruction-contracts.json` `protected`(L190, L195), `installed-layout-golden.json`, `plan.test.mjs` `renderingBaseline`, `MANIFEST.sha256`
- 생성된 managed section(4개 `planning.md`)과 설치 시 프로필 렌더링

**보류 조건**

다음 중 하나라도 생기면 멈추고 보고합니다.

- Step 0 grep이 허용 목록이나 무변경 표 밖의 파일에서 일치합니다.
- old 문자열이 없거나, 한 파일 안에서 여러 곳과 일치합니다. 단, 4개 플랫폼 사본은 각 파일에서 한 곳과 일치해야 합니다.
- golden이나 MANIFEST diff에 범위 밖 항목이 나옵니다.
- 금지 구절이나 pin 중복을 피하려면 문장 의미가 바뀝니다.
- 공통 heading 변경 때문에 effective 문서 조립이 깨지고, 고치려면 허용 목록 밖 파일을 수정해야 합니다.

**커밋 메시지:** `docs(skill): Architectural spec 승인과 plan 승인을 분리`

**진행 기록**

| Step | 상태 | Implementer | Tester | 커밋 |
|---|---|---|---|---|
| T1 (Step 0–4) | 수락 | 8ad6196d (resume 3회: 보조 스크립트 오류, golden 범위 확인, RP-663·RP-829 pin 규칙 적용) | 94c6db78 (task, AC1–AC6 proven, Node 398/399 skip 1, Python 196) | 이 커밋 |
| T2 (G1–G10) | 수락 | 25483a3a (G1–G8, resume 1회: 보조 스크립트 오류) → 95c38b58 (v1.2 개정으로 교체, G9–G10) | — (최종 Reviewer 수정 루프, Reviewer ba4b0b96 재확인 2회 승인) | 이 커밋 |

---

## T2 최종 Reviewer F1 반영: spec 승인 뒤 변경 시 "현재 spec" 표현 통일 (v1.1)

**선행 조건:** T1 커밋 `c208060a`, plan v1.1 승인. 최종 Reviewer 수정 루프이므로 Implementer → 같은 최종 Reviewer 재확인 순서로 진행합니다. Tester는 다시 배정하지 않습니다. 수정은 Reviewer 재확인이 끝날 때까지 커밋하지 않습니다.

**목표:** 승인 뒤 spec이 바뀐 경우(R3, D2) plan이 인용하고 plan 승인이 덮는 대상을 "현재 spec(spec diff가 없으면 승인된 버전)"으로 통일합니다. 일반 흐름(approved = current)의 의미는 바뀌지 않습니다.

**편집 허용 파일 (정확한 목록)**

- `{claude,codex,gemini,grok}/skill/references/planning.md` (R1, R6, managed section은 생성기 결과)
- `{claude,codex,gemini,grok}/skill/references/handoff-prep.md` (RP-033 문장만)
- `shared/skill/references/planning-common.md` (L212, L214, L219만)
- `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json` (`[planning.planner-brief]` 한 구절만, shared는 생성기 결과)
- `lib/prompts/agent-fragments.json` (L50 planner 문장만)
- `tests/node/fixtures/rule-pins.json`, `tests/node/fixtures/instruction-contracts.json`(role-policy 해시 2개만), `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`(`renderingBaseline`만)
- `MANIFEST.sha256`

**문구 변경표** (old는 현재 HEAD `c208060a`의 정확한 부분 문자열. 4개 플랫폼 사본은 각 파일에서 한 곳씩 일치해야 합니다.)

| ID | 위치 | old | new | pin |
|---|---|---|---|---|
| G1 | 4개 `planning.md` R1 | `and the plan cites the approved spec version and SHA-256.` | `and the plan cites the current spec version and SHA-256, which is the approved version unless a spec diff under R3 is attached.` | RP-951 |
| G2 | 4개 `planning.md` R6 | `make one planning-document commit for the approved spec and every approved plan` | `make one planning-document commit for the current spec and every approved plan` | RP-237, RP-382 |
| G3 | `planning-common.md` L212 | `the approved spec path/version/SHA-256, its review evidence and spec approval reference;` | `the approved spec path/version/SHA-256 (after a spec change under R3, the current spec version with its pending spec diff), its review evidence and spec approval reference;` | 없음 |
| G4 | `planning-common.md` L214 | `the plan approval then covers the approved spec, any attached spec diff and every plan.` | `the plan approval then covers the current spec (its approved version plus any attached spec diff) and every plan.` | RP-243 |
| G5 | `planning-common.md` L219 | `then plan approval covering the approved spec and every plan;` | `then plan approval covering the current spec, including any attached spec diff, and every plan;` | RP-247 |
| G6 | 4개 `handoff-prep.md` L60 | `before the plan approval that covers the approved spec and every plan,` | `before the plan approval that covers the current spec, including any attached spec diff, and every plan,` | RP-033 |
| G7 | `agent-fragments.json` L50 | `user-approved spec's path, version and SHA-256 and its spec approval reference;` | `user-approved spec's path, version and SHA-256 and its spec approval reference (after a post-approval spec change, the current spec version and SHA-256 with its pending spec diff);` | RP-037, RP-829 |
| G8 | `role-policy.json` `[planning.planner-brief]` | `then obtain a separate plan approval covering the approved spec and the plans.` | `then obtain a separate plan approval covering the current spec, including any spec diff made after its approval, and the plans.` | 해당 pin이 있으면 같은 규칙 |

- pin 갱신 규칙은 T1 Step 0과 같습니다. 바꾼 old 문자열을 `text`에 포함한 pin은 ID를 유지하고 해당 부분만 고칩니다. 표 밖의 pin이 걸리면 갱신하고 ID를 보고합니다.
- G8은 "For design and brainstorming" 뒤에 있는지 확인하고, 앞에 있으면 `role-policy.test.mjs:291-294` 금지 패턴이 생기지 않는지 확인합니다.
- 재생성: T1 Global Constraints의 재생성 순서 1–6을 그대로 따릅니다. golden diff는 설치된 `planning.md`, `planning-common.md`, `handoff-prep.md`, `skills/arc/runtime/role-policy.json`, planner 프로필에만 나와야 합니다.

**v1.2 추가 (최종 Reviewer 재확인 N1): spec 변경 뒤 Planner를 다시 배정할 때 brief 필수 항목**

- 편집 허용 파일에 `shared/skill/references/coordination-common.md`(L79 괄호만)를 추가합니다. `planning-common.md`는 L52 괄호도 허용합니다.
- 이미 적용된 G1–G8 미커밋 변경은 유지하고, 그 위에 아래 G9–G10을 적용합니다.

| ID | 위치 | old | new | pin |
|---|---|---|---|---|
| G9 | `planning-common.md` L52, `coordination-common.md` L79, `role-policy.json` 두 사본 `[planning.planner-brief]` (4개 `planning.md` managed section은 생성기 결과) | `(for the Architectural plan stage, the reviewed and approved spec path, version and SHA-256 and the spec approval reference)` | `(for the Architectural plan stage, the reviewed and approved spec path, version and SHA-256 and the spec approval reference, and after a post-approval spec change under R3 also the current spec version and SHA-256 with its pending spec diff)` | RP-660, RP-679, RP-833 |
| G10 | 4개 `planning.md` R0 | `the approved spec's path, version and SHA-256 and its spec approval reference are fixed and cited in the plan brief.` | `the approved spec's path, version and SHA-256 and its spec approval reference are fixed and cited in the plan brief; a plan Planner assigned after a spec change under R3 also receives the current spec version and SHA-256 with its pending spec diff.` | RP-225, RP-378 |

- golden diff 허용 범위에 설치된 `coordination-common.md`를 추가합니다.

**확인 (Implementer 실행)**

- T1의 "Tester 명령" 목록 전체, `git diff --check`
- 4개 플랫폼 승인 절 바이트 동일성
- `git diff --stat -- lib/runtime shared/skill/runtime ':!shared/skill/runtime/role-policy.json'` 출력이 비어 있음

**보류 조건:** T1과 같습니다. 그리고 변경표 밖의 문장을 바꿔야 하면 보류합니다.

**커밋 메시지 (Reviewer 재확인 후):** `fix(skill): 승인 뒤 spec 변경 시 plan 승인 대상을 현재 spec으로 명시`

## 의존과 준비 기록

- 작업은 T1 하나입니다(AJ-P1). 그 뒤 final-mode Tester → 최종 Reviewer 순서로 진행합니다.
- 공유 자원: 같은 checkout을 씁니다. T1이 끝날 때까지 다른 writer를 두지 않습니다.
- 먼저 시작할 수 있는 작업: T1 Implementer

## 최종 검증

### 1. Final-mode Tester (fresh, T1 커밋 후 1회)

- 시작과 끝에 HEAD와 `git status --porcelain`을 기록합니다.
- 계약 테스트
  - `tests/node/*contract*.test.mjs` (목록은 Tester가 읽기 전용으로 확인합니다)
  - T1 관련 Node 테스트 전체와 `package.test.mjs`
  - Python 전체: `python3 -B -m unittest discover -s tests -p 'test_*.py' -v`
- 검사 스크립트: `update-manifest`, `update-role-policy`, `update-runtime-assets`의 `--check`, 그리고 `check-installer-parity --complete`
- 다시 바뀐 파일
  - 예상 결과는 없음입니다. 작업이 하나이고 계획 커밋은 문서이기 때문입니다.
  - Orchestrator는 `git diff --name-only <T1 commit> HEAD`와, task Tester가 검증하지 않은 비문서 변경을 계산합니다.

**trigger 잠정 판단**

1. **공유 모듈: 해당합니다.**
   - 근거: `planning-common.md`, `coordination-common.md`, `handoff-prep-common.md`는 4개 플랫폼 문서에 결합되어 설치됩니다. `agent-fragments.json`은 모든 프로필 생성의 입력이고, `role-policy.json`은 managed section과 런타임 정책의 원천입니다.
   - 대체 검사: `planning-common`, `coordination-common`, `handoff-prep-common`, `agent-fragments`, `renderAgentProfile`, `renderPolicySection`, `role-policy.json`, `policyHash`의 역의존을 읽기 전용 grep으로 찾고, 걸리는 테스트를 실행합니다.
   - 예상 집합: 위 계약 테스트, `dispatch-lease-v2`, `gemini-bridge`, `grok-bridge`, `host-gemini-grok`, `git-query`, `gemini-platform`, `grok-platform`, `grok-install`, `grok-capability-evidence`
2. **통합: 해당하지 않습니다.** base 이후 merge, rebase, cherry-pick이 없습니다.
3. **의존성·설정: 일부 해당합니다.**
   - `role-policy.json`이 바뀌므로 런타임 `policyHash`가 바뀝니다.
   - `package.json`, lockfile, 런타임 모듈, 러너 설정은 바뀌지 않습니다.
   - 대체 검사: 1번 집합 가운데 `policyHash`를 쓰는 bridge·dispatch 테스트와 `runtime-versions`(HSR)
4. **공개 인터페이스: 해당하지 않습니다.** CLI, schema, export가 그대로이고 기존 anchor도 유지됩니다.

**full regression:** 승인되지 않았습니다. 1번과 3번이 해당하므로, Orchestrator가 위 대체 검사로 충분한지 판단합니다. 부족하면 사용자에게 full regression을 제안합니다.

**새 실패:** Implementer → Tester 재검사로 처리합니다.

### 2. 최종 Reviewer (최종 Tester 작업이 끝난 뒤 전체 변경을 대상으로 1회)

- 검토할 것
  - R0–R6가 서로 맞는지: R1 첨부, R3 diff, R6 커밋 규칙
  - E1(L247), E2(J2 런타임 기록)와 모순이 없는지
  - Full Auto 두 행의 Rule
  - 4개 플랫폼 문안이 같은지
  - AC6 링크
  - pin, golden, `renderingBaseline`, `instruction-contracts` 변경이 범위 안인지
- 지적은 Implementer → Reviewer 순서로 처리합니다. 수정은 커밋하지 않은 상태로 두고, 수락한 뒤 follow-up 커밋 1개로 만듭니다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| AJ-P1 | T1 하나로 구성합니다. | 규칙 문서, 정책, fragment, pin, 해시가 같은 계약을 함께 고정합니다. 나누면 중간 상태가 서로 모순되고 재생성을 두 번 해야 합니다. |
| AJ-P2 | 새 규칙을 R0–R6 7개 항목 안에 넣습니다. | `test_arc_policy.py:920`이 R0..R6 목록을 정확히 검사합니다. |
| AJ-P3 | fragment L78(RP-038)을 고칩니다. | D1과 정면으로 모순되는 문장입니다. 범위에 든 파일이며 AC1에 해당합니다. |
| AJ-P4 | `instruction-contracts.json` protected의 role-policy 해시 2개를 갱신합니다. | `instruction-layout.test.mjs:108`이 원본 바이트를 고정합니다. AC5의 해시 소비자입니다. |
| AJ-P5 | (Orchestrator 검토에서 철회) `run-mode-contract.test.mjs`는 변경하지 않습니다. | 행 이름이나 행 수를 고정하지 않는다는 것을 확인했습니다(`:30-47`). |
| AJ-P6 | 새 anchor는 4개 `planning.md`에만 두고, 공통 문서는 heading 텍스트만 바꿉니다. | J10은 사용자 링크가 닿는 곳에 anchor를 요구합니다. 공통 문서의 pointer는 기존 anchor를 씁니다. |
| AJ-P7 | 문서 안 링크 대상은 기존 anchor를 그대로 쓰고, 표시 텍스트만 바꿉니다. | AC6을 지키면서 바뀌는 범위를 줄입니다. |
| AJ-P8 | Python 테스트 메서드 이름 `test_combined_*`는 유지합니다. | 식별자일 뿐 계약과 무관합니다. |
| AJ-P9 | R4, R5 문안은 바꾸지 않습니다. | R3가 승인 뒤 spec 변경 경로를 정의하므로, R4와 R5의 기존 의미가 그대로 유효합니다. |
| AJ-P10 | 바뀐 문구 4종을 `REMOVED_WORDING`에 추가합니다. | AC1을 회귀 테스트로 고정합니다. |
| AJ-P11 | planning-common의 L52, L103, L119, L212, L214도 고칩니다. | 범위에 든 파일 안에 있는 같은 흐름의 문장입니다. 고치지 않으면 AC1을 위반합니다. |

## 열린 결정

없습니다.

## Orchestrator 검토 수정 (저장 전 반영)

- RP-243(L214, C7)과 `test_harness_contract.py:165` 리터럴을 추가했습니다. Planner 초안에는 L214 pin이 없다고 되어 있었지만 실제로는 pin이 있습니다.
- 같은 괄호 문구가 `planning-common.md:52`(RP-660), coordination L79(RP-679), planner-brief(RP-833)에 있습니다. 세 곳 모두 C12로 통일했습니다.
- `run-mode-contract.test.mjs`를 허용 목록에서 뺐습니다(AJ-P5 철회).
- shared role-policy 복사본의 생성기를 `update-runtime-assets.mjs`로 확정했습니다.
- Step 0에 "표에 없는 pin이 old 문자열을 포함하면 같은 규칙으로 갱신하고 보고" 규칙을 추가했습니다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-01 16:33 +0900 | initial | T1 | 최초 승인 (approved sha256 e922ba5c5fb59a1856ba5505591537f4f76d19ba7332a9cd46f939d39301c80a; 이 행은 승인 기록) |
| v1.1 | 2026-12-01 17:01 +0900 | contract (Reviewer correction) | T2 (new) | 최종 Reviewer F1 반영: spec 승인 뒤 변경 시 plan 인용·승인 대상을 현재 spec으로 통일 (approved sha256 9e9f53595694ffd087f7c2adc052db20b10795b56a1057ed577f626fd1ca1113) |
| v1.2 | 2026-12-01 17:08 +0900 | contract (Reviewer correction) | T2 | 최종 Reviewer 재확인 N1 반영: spec 변경 뒤 Planner brief에 현재 spec 버전·diff 포함 (G9–G10, approved sha256 ac9a530cb31e408ff969cb7e3495f214802bb2d302fd2a97398aa19407ed9785) |
