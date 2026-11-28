# 역할 지침 보강(파트 1) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

- 문서 버전: v2

| 버전 | 내용 | 승인 |
|---|---|---|
| v1 | Planner 첫 초안 + Orchestrator 검토 | 2026-11-28 결합 승인 |
| v2 | `tests/node/plan.test.mjs`의 `renderingBaseline` 해시 8개 갱신을 T1–T3 파일 범위와 단계에 추가(P1-T1 실행 중 발견한 누락, mechanical) | 2026-11-28 사용자 "v2 개정 승인" |

**Goal:** `lib/prompts/agent-fragments.json`의 세 조각에 ECC 참고 지침을 넣어 4개 플랫폼의 Reviewer, Tester, Implementer 렌더링 프로필에 반영합니다. 세 조각은 `reviewer.review-steps`, `tester.verification-steps`, `implementer.execution-steps`입니다.

**Architecture:**
- 조각 원본 1곳만 고칩니다. 설치할 때 렌더러(`renderAgentProfile`)가 4개 플랫폼 프로필의 표식을 펼칩니다.
- 조각 ID, targets, `render.mjs` EXPECTED, 저장소 프로필 원본, role-policy는 건드리지 않습니다.
- 새 문구는 `rule-pins.json` 고정값으로 단언합니다. 배치와 금지어는 `agent-fragments.test.mjs`에서 단언합니다.

**Tech Stack:** Node.js `node:test`, Python `unittest`, JSON 조각 레지스트리, `scripts/update-manifest.mjs`

**Spec:** `docs/superpowers/specs/2026-11-28-ecc-role-reinforcement-design.md` v3, sha256 `ae7f493eb3542c063a64a4cfa015f33fa2af3d862ea55a93385ec82b71294e17`. 대상 범위는 §7(AC1-01–AC1-06)이고, §9 O-1·O-4, §10 파트 1, §12 J9–J12·J17·J21·J29, §13을 따릅니다. (Planner 초안은 v1 `cfc65b53…dc44346` 기준입니다. v2는 이 계획의 PJ5를 spec에 반영한 개정이고, v3은 파트 2만 바꾼 개정이라 이 계획의 범위에는 영향이 없습니다.)

**기준:** `feat/ecc-role-reinforcement` @ `0ca7925576fb1c69f7f03d2a912db8124014745e`. 작업 위치는 현재 checkout입니다(U7).

## Global Constraints

- **조각 범위:** 고치는 조각은 `reviewer.review-steps`, `tester.verification-steps`, `implementer.execution-steps` 세 개뿐입니다(§7.1, J9). 조각 ID, targets, `lib/prompts/render.mjs`는 바꾸지 않습니다.
- **변경 금지 파일:** `lib/policy/role-policy.json`, `shared/skill/references/verification-common.md`, `{claude,gemini,grok}/agents/arc-*.md`, `codex/agents/arc-*.toml`(AC1-05).
- **문구 양:** 역할마다 추가 문장은 8개 이내입니다(J17). 이 계획의 문구는 Reviewer 7개(1개 삭제), Tester 4개, Implementer 4개입니다.
- **번호와 기존 문장:** 기존 단계 번호를 다시 매기지 않습니다. 기존 고정값 문장(예: RP-488, RP-490, RP-491, RP-540)은 바이트 그대로 둡니다. 기존 고정값을 고쳐야 GREEN이 되는 상황이면 멈추고 보고합니다.
- **쓰지 않는 문자:** 새 문구에 `\`, `"""`, `\r`를 쓰지 않습니다. 이유는 Codex TOML 렌더링(`lib/prompts/render.mjs:230-231`)과 `validateAgentRegistry`입니다.
- **쓰지 않는 구절:** 기존 부정 검사가 막는 구절을 쓰지 않습니다.
  - `project suite`
  - `Use browsers`
  - `allowlisted browser tools`
  - `Expected TDD RED`(Reviewer)
  - `Wait once for long commands`
  - `test-scope-contract.test.mjs:42-47`의 retiredFinalOrderPhrases
- **판정어 금지:** Reviewer 조각에 approve, warn, block, verdict 계열 판정어를 넣지 않습니다(A2).
- **고정값 문구 중복 금지:** `tests/node/rule-pins.test.mjs:128-168`이 고정값 문구가 다른 테스트 파일에 나타나지 않는지 검사합니다. 새 문구는 `rule-pins.json`에만 적고, 다른 테스트는 `pinText`로 참조합니다.
- **생성물 갱신:** 해시가 바뀌는 task마다 그 task 안에서 생성기로 갱신합니다(C2, O-3).
  - `MANIFEST.sha256`: `node scripts/update-manifest.mjs`
  - golden fixture: `node tests/node/fixtures/installed-layout.mjs --write`
- **Python 실행과 판정:** `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest <file>` 형식으로 실행합니다(J21, C4). 기준선의 의도된 실패 36건이 있으므로, 새 실패인지는 기준 HEAD에서 실패한 테스트 이름과 비교해 판정합니다.
- **과거 문서:** 과거 `docs/superpowers/**`는 고치지 않습니다(C5).
- **커밋 메시지:** `type(scope): 한국어 설명` 형식입니다.

## Review Focus

1. **Codex TOML 렌더링:** 새 문구의 특수 문자가 `parseToml` 실패나 이스케이프 변형을 일으킬 수 있습니다. codex 플랫폼 고정값(`RP-8xx/codex`)이 렌더링 결과에 그대로 나타나야 합니다. `rule-pins.test.mjs`의 "every rule pin appears…"가 각 task에서 검사합니다.
2. **기존 고정값 경계 파손:** 문장을 덧붙이는 경계(Tester step 3·5 끝, Implementer step 6 끝, Reviewer 두 번째 bullet)에 걸친 기존 고정값이 깨질 수 있습니다. 같은 테스트가 잡고, 실패하면 멈추고 보고합니다.
3. **Reviewer 판정 문구 유입:** 심각도 설명이 수락이나 차단 판정처럼 읽히면 안 됩니다. T1의 금지어 테스트가 잡습니다.
4. **배정 없는 정리:** Implementer 정리 규칙이 배정 없는 리팩터링 허가로 읽히면 안 됩니다. T3의 배치 테스트가 step 6 안의 위치와 "only when assigned" 고정값(RP-822)을 단언합니다. 실제 행동 준수는 검증하지 못합니다(§13).
5. **golden fixture 변화 범위:** 해당 역할 프로필 8개가 아닌 설치 파일이 바뀌면 안 됩니다. 각 task의 `--diff` 확인 단계가 잡습니다.

---

## 파일 구조와 변경 표기

| 파일·계약 | 표기 | 이유 |
|---|---|---|
| `lib/prompts/agent-fragments.json` | 변경(T1, T2, T3 각각 한 조각) | §7.2–7.4 |
| `MANIFEST.sha256` | 변경(각 task, `lib/prompts/agent-fragments.json` 한 줄) | 조각 해시, AC1-06 |
| `tests/node/fixtures/rule-pins.json` | 변경(RP-811–RP-823 추가, 기존 항목 불변) | 새 문구 고정, C3 |
| `tests/node/agent-fragments.test.mjs` | 변경(배치·금지어 테스트 추가) | AC1-01–AC1-03 배치와 금지 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(생성기 재생성, 역할마다 8개 해시) | 렌더링 결과 해시(PJ5, spec v2 §10) |
| `tests/node/plan.test.mjs` | 변경(`renderingBaseline` 해시 8개만, 각 task) | 설치 계획 전체 해시 고정값(`:225-246`)이 프로필 렌더링을 포함함(v2) |
| `tests/node/rule-pins.test.mjs`, `test-scope-contract.test.mjs`, `manifest.test.mjs`, `installed-layout-golden.test.mjs` | 변경 없음 | 기존 검사가 새 고정값과 fixture를 그대로 읽음 |
| `tests/test_harness_contract.py`, `tests/test_claude_payload.py` | 변경 없음 | 기존 계약이 새 문구와 충돌하지 않음. 실행만 함 |
| `lib/prompts/render.mjs` | 변경 없음 | 조각 ID와 targets 불변 |
| `{claude,gemini,grok}/agents/arc-{reviewer,tester,implementer}.md`, `codex/agents/arc-{reviewer,tester,implementer}.toml` | 변경 없음 | 표식만 담고 있음 |
| `lib/policy/role-policy.json`, `shared/skill/references/verification-common.md`, `shared/skill/runtime/*` | 변경 없음 | J9 |
| 명세·계획 문서 | 이 task들의 변경 대상 아님 | Orchestrator의 문서 커밋 규칙을 따름(PJ11) |

## 공통 관련 테스트(모든 task, task 모드)

| 명령 | 이유 |
|---|---|
| `node --test tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs tests/node/test-scope-contract.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/run-mode-contract.test.mjs tests/node/plan.test.mjs tests/node/package.test.mjs tests/node/upgrade-harness.test.mjs` | 앞 4개: §7.6. golden: PJ5. 뒤 4개: `agent-fragments.json`이나 `renderAgentProfile`을 직접 읽는 파일(PJ6) |
| `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_harness_contract.py` | §7.6, 렌더링 프로필 계약 |
| `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_claude_payload.py` | §7.6, Claude payload와 MANIFEST 계약 |
| `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_arc_policy.py` | 렌더링 프로필을 직접 읽음(PJ6) |
| `npm run check:manifest` | §7.6 확인 스크립트, AC1-06 |

**판정 규칙:**
- Node는 모든 테스트 통과가 기대값입니다. Node 실패도 기준선 기록과 이름으로 비교합니다.
- Python은 실패한 테스트 이름 집합이 T1 Step 0의 기준선 기록과 같으면 "새 실패 없음"으로 판정합니다.

## AC1-05 공통 확인(모든 task 끝)

1. `git diff --exit-code 0ca7925576fb1c69f7f03d2a912db8124014745e -- lib/prompts/render.mjs lib/policy/role-policy.json shared/skill/references/verification-common.md claude/agents codex/agents gemini/agents grok/agents`
   - 기대값: 종료 코드 0
2. 세 조각 외의 조각 원문, 조각 ID 순서, targets가 기준과 같은지 확인합니다.

   ```
   node -e "const a=JSON.parse(require('child_process').execFileSync('git',['show','0ca7925576fb1c69f7f03d2a912db8124014745e:lib/prompts/agent-fragments.json'])),b=require('./lib/prompts/agent-fragments.json'),c=['reviewer.review-steps','tester.verification-steps','implementer.execution-steps'],k=r=>JSON.stringify([r.fragments.map(f=>[f.id,c.includes(f.id)?null:f.text]),r.targets]);process.exit(k(a)===k(b)?0:1)"
   ```

   - 기대값: 종료 코드 0
3. `git diff --name-only 0ca7925576fb1c69f7f03d2a912db8124014745e`
   - 기대값: 다음 6개만 나옵니다. 명세·계획 문서는 따로 셉니다.
     - `MANIFEST.sha256`
     - `lib/prompts/agent-fragments.json`
     - `tests/node/agent-fragments.test.mjs`
     - `tests/node/fixtures/installed-layout-golden.json`
     - `tests/node/fixtures/rule-pins.json`
     - `tests/node/plan.test.mjs`

## 고정값 항목 형식(T1–T3 공통)

`tests/node/fixtures/rule-pins.json`의 `rules` 배열 끝(RP-810 뒤)에 다음 형식으로 추가합니다.

```json
{
  "id": "RP-811",
  "category": "role-boundary",
  "doc": "agent:reviewer",
  "platforms": ["claude", "codex", "gemini", "grok"],
  "text": "<아래 표의 문구 그대로>",
  "origin": ["docs/superpowers/plans/2026-11-28-role-prompt-reinforcement.md (T1, AC1-01)"]
}
```

- 들여쓰기와 배열 줄바꿈은 기존 항목 스타일(2칸, 배열 원소 한 줄에 하나)을 따릅니다.
- category는 모두 `role-boundary`입니다(PJ3, PJ10).

---

### Task T1: Reviewer 지적 기준·심각도·점검표 보강

**Goal:** `reviewer.review-steps`에 R1–R5를 넣고, 기존 문장 "State when no substantive findings exist."를 R2로 흡수합니다(§7.2).

**Files:**
- Modify: `lib/prompts/agent-fragments.json:90`(`reviewer.review-steps` text만)
- Modify: `tests/node/fixtures/rule-pins.json`(RP-811–RP-815 추가)
- Modify: `tests/node/agent-fragments.test.mjs`(테스트 2개와 고정값 import 추가)
- Modify(생성): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Modify: `tests/node/plan.test.mjs`(`renderingBaseline` 해시 8개만, v2)
- 변경 없음: Global Constraints와 파일 표의 "변경 없음" 항목

**Predecessors:** 없음. 시작 HEAD는 계획 문서 커밋 뒤의 HEAD이고, 코드 기준은 `0ca79255`입니다.

**Acceptance criteria:**
- AC1-01: R1–R5 고정값 RP-811–RP-815가 조각 안에 있습니다. 판정어와 옛 문장이 없습니다.
- AC1-04(Reviewer × 4): 4개 플랫폼 렌더링 결과에 RP-811–RP-815가 있고, 표식이 남지 않습니다.
- AC1-05: 공통 확인 통과
- AC1-06: `npm run check:manifest` 통과

**Interfaces:**
- Produces(이후 task가 재사용):
  - `agent-fragments.test.mjs` 머리의 `import pins from './fixtures/rule-pins.json' with { type: 'json' };`
  - 도우미 `const pinText = (id) => { const rule = pins.rules.find((r) => r.id === id); assert.ok(rule, id); return rule.text; };`
  - 도우미 `const fragmentText = (registry, id) => registry.fragments.find((f) => f.id === id).text;`
- RP-811–RP-815 문구는 아래 표와 같습니다.

**새 조각 문구.** 두 번째 bullet `- Return actionable findings, relevant questions, next actions and workspace/path issues with file/page/source references. State when no substantive findings exist.`를 다음 6줄로 바꿉니다. 첫 줄은 기존 문장에서 두 번째 문장만 지운 것이고, 이어지는 5줄이 새 bullet입니다. 나머지 bullet은 그대로 둡니다.

```
- Return actionable findings, relevant questions, next actions and workspace/path issues with file/page/source references.
- Report a finding only when you can give both a file:line or page/source reference and a concrete failure scenario: which input or condition yields which wrong result. Report an item lacking either as a question, outside the finding count; DO NOT state numeric confidence.
- Zero substantive findings is a valid result; state it plainly and DO NOT pad findings with minor items. Style preference is not a finding; only violations of criteria or project rules are.
- Tag each finding with one severity: `critical` (data loss, security breach, approval/permission/policy-boundary bypass or an unmet core criterion), `high` (an unmet criterion or a common-path malfunction), `medium` (an edge-condition malfunction or a contract mismatch with maintenance risk) or `low` (a local correctness or clarity issue).
- Within the changed scope, check only applicable security items: shell, path, query or template injection and input validation; path escape and symlinks; secrets in logs, errors or stored output; authorization or permission bypass; unsafe deserialization or dynamic execution; new external request targets or dependencies.
- Check for silent failures: empty catches or swallowed errors, ignored return values or unhandled promise rejections, errors replaced by defaults or empty results, failures reported as success, missing exit-code propagation and unreported partial completion.
```

**RP 고정값:** 각 text는 위 줄에서 앞의 `- `를 뺀 전체입니다.

| ID | 요구사항 | text의 시작 |
|---|---|---|
| RP-811 | R1 | `Report a finding only when you can give both …` |
| RP-812 | R2 | `Zero substantive findings is a valid result; …` |
| RP-813 | R3 | `Tag each finding with one severity: …` |
| RP-814 | R4 | `Within the changed scope, check only applicable security items: …` |
| RP-815 | R5 | `Check for silent failures: …` |

- [ ] **Step 0: 기준선 기록(파일 수정 없음).** 기준 HEAD에서 "공통 관련 테스트"의 Node 명령 1개와 Python 명령 3개를 실행합니다. 각 명령의 종료 코드와 실패한 테스트 이름 목록을 보고용으로 남깁니다. 이 기록이 T1–T3에서 새 실패를 판정하는 비교 기준입니다(C4, PJ7). `npm run check:manifest`도 실행해 기준 통과 여부를 기록합니다.
- [ ] **Step 1: 실패하는 테스트 작성**
  - `rule-pins.json`에 RP-811–RP-815를 추가합니다(origin `(T1, AC1-01)`).
  - `agent-fragments.test.mjs`에 Interfaces의 import와 도우미를 추가하고, 다음 테스트 2개를 추가합니다.

  ```js
  test('reviewer review steps add evidence, zero-finding, severity, security and silent-failure bullets after the findings bullet', async () => {
    const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
    const lines = fragmentText(registry, 'reviewer.review-steps').split('\n');
    const indexes = ['RP-811', 'RP-812', 'RP-813', 'RP-814', 'RP-815']
      .map((id) => lines.findIndex((line) => line === `- ${pinText(id)}`));
    assert.ok(indexes[0] > 0, 'RP-811 bullet missing');
    assert.ok(lines[indexes[0] - 1].startsWith('- Return actionable findings'));
    assert.deepEqual(indexes, indexes.map((_, i) => indexes[0] + i));
  });

  test('reviewer review steps carry no verdict wording or retired zero-findings sentence', async () => {
    const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
    const text = fragmentText(registry, 'reviewer.review-steps');
    assert.doesNotMatch(text, /\b(?:approve[sd]?|warn(?:s|ing)?|block(?:s|ed|ing)?|verdict)\b/i);
    assert.ok(!text.includes('State when no substantive findings exist'));
  });
  ```

- [ ] **Step 2: 실패 확인.** `node --test tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs`를 실행합니다.
  - 기대값: FAIL
  - 실패 내용 1: "every rule pin appears…"가 `RP-811/claude`에서 실패
  - 실패 내용 2: 배치 테스트가 `RP-811 bullet missing`으로 실패
  - 실패 내용 3: 금지어 테스트가 옛 문장 단언에서 실패
  - 판정어 정규식 단언은 지금도 통과합니다. 회귀 방지용입니다.
- [ ] **Step 3: 조각 수정.** 위 "새 조각 문구"를 `reviewer.review-steps`에 반영합니다.
  - JSON 문자열 안에서 줄 구분은 `\n`입니다.
  - 마지막 bullet `- DO NOT run Tester, plan or decide acceptance. `(끝 공백 포함)와 다른 bullet은 바이트 그대로 둡니다.
- [ ] **Step 4: MANIFEST 재생성.** `node scripts/update-manifest.mjs`를 실행한 뒤 `npm run check:manifest`를 실행합니다.
  - 기대값: 통과
  - `git diff MANIFEST.sha256`에서는 `lib/prompts/agent-fragments.json` 한 줄만 바뀝니다.
- [ ] **Step 5: golden 재생성.** `node tests/node/fixtures/installed-layout.mjs --diff`를 실행합니다.
  - 기대값: 다음 8줄만 나옵니다.
    - `~ claude/write/en agents/arc-reviewer.md`
    - `~ claude/write/ko agents/arc-reviewer.md`
    - `~ codex/write/en agents/arc-reviewer.toml`
    - `~ codex/write/ko agents/arc-reviewer.toml`
    - `~ gemini/write/en agents/arc-reviewer.md`
    - `~ gemini/write/ko agents/arc-reviewer.md`
    - `~ grok/write/en agents/arc-reviewer.md`
    - `~ grok/write/ko agents/arc-reviewer.md`
  - 다른 줄이 있으면 `--write` 전에 멈추고 보고합니다.
  - 8줄만 나오면 `node tests/node/fixtures/installed-layout.mjs --write`를 실행합니다.
  - `build/native`가 없어 실행할 수 없으면 환경 차단으로 보고합니다.
- [ ] **Step 5b: 설치 계획 해시 갱신(v2).** golden `--diff`가 기대한 8줄만 보였을 때에만, `node --test tests/node/plan.test.mjs`의 `preserves public rendering baseline` 8개 실패가 보고한 actual digest로 `tests/node/plan.test.mjs`의 `renderingBaseline` 값 8개만 바꿉니다. 키, 다른 줄, 다른 테스트는 바꾸지 않습니다. 다른 테스트가 새로 실패하거나 8개 외의 키가 바뀌면 멈추고 보고합니다.
- [ ] **Step 6: 통과 확인.** "공통 관련 테스트"의 명령을 모두 실행합니다.
  - 기대값: Node 전부 PASS, `check:manifest` 통과
  - Python 실패 이름 집합은 Step 0과 같아야 합니다.
- [ ] **Step 7: AC1-05 공통 확인.** 1–3을 실행합니다.
  - 기대값: 종료 코드 0과 파일 6개 목록
  - 추가로 문장 수를 보고합니다. 추가 7문장, 삭제 1문장이면 J17을 지킨 것입니다.
- [ ] **Step 8: 보고.** 바뀐 파일, 각 명령의 결과, Step 0과의 비교, 제한(행동 준수는 검증하지 않음)을 보고합니다.
- **Task 검증(수락 전 필수):** fresh Tester가 `mode: task`로 위 관련 테스트와 AC1-05 확인을 독립적으로 다시 실행하고, AC1-01·AC1-04(Reviewer)·AC1-05·AC1-06을 판정합니다. 보류 조건은 새 실패가 있거나 golden 변화 범위를 벗어난 경우입니다.
- **커밋(Orchestrator, 수락 뒤):**

  ```bash
  git add lib/prompts/agent-fragments.json MANIFEST.sha256 tests/node/agent-fragments.test.mjs tests/node/fixtures/rule-pins.json tests/node/fixtures/installed-layout-golden.json tests/node/plan.test.mjs
  git commit -m "feat(prompts): Reviewer 지적 성립 조건과 심각도·점검표 추가"
  ```

---

### Task T2: Tester 실패 증거와 간헐 실패 보고 보강

**Goal:** `tester.verification-steps`에 T1–T4를 넣고, 기존 단독 재실행 문장(기본 3회)을 그대로 둡니다(§7.3, A5, J11).

**Files:**
- Modify: `lib/prompts/agent-fragments.json:82`(`tester.verification-steps` text만)
- Modify: `tests/node/fixtures/rule-pins.json`(RP-816–RP-819 추가)
- Modify: `tests/node/agent-fragments.test.mjs`(테스트 1개 추가)
- Modify(생성): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Modify: `tests/node/plan.test.mjs`(`renderingBaseline` 해시 8개만, v2)

**Predecessors:** T1 수락·커밋. 이유는 같은 파일 6개를 고치기 때문입니다(PJ1).

**Acceptance criteria:**
- AC1-02: RP-816–RP-819가 조각 안에 있습니다. 기존 고정값 RP-488, RP-490, RP-491이 계속 통과합니다(재실행 기본 3회 보존).
- AC1-04(Tester × 4): 4개 플랫폼 렌더링 결과에 새 문구가 있습니다.
- AC1-05: 공통 확인 통과
- AC1-06: `npm run check:manifest` 통과

**Interfaces:**
- Consumes: T1의 `pinText`, `fragmentText`, `pins` import
- Produces: RP-816–RP-819

**새 조각 문구(덧붙이기만 함)**

- step 3 끝(`… unverified reason and remaining scope.` 바로 뒤)에 공백 하나와 다음 두 문장을 붙입니다.

  ```
  For each failure or environment block, record the exact command and exit code, the key failure excerpt (test name, assertion and first stack frame) and absolute paths of generated logs, screenshots or trace files. Save new evidence files only in the temporary location the brief permits under Tester `temporary-write` scope.
  ```

- step 5 끝(`… report passes-in-isolation and rerun count.` 바로 뒤)에 공백 하나와 다음 두 문장을 붙입니다.

  ```
  For each intermittent candidate, also report total reruns, pass and fail counts and clues to observed differences (execution order, timing, ports or shared state), using the existing terms new failure, new-failure candidate, intermittent candidate and environment block. A pass in isolation never clears the original failure.
  ```

**RP 고정값**

| ID | 요구사항 | text |
|---|---|---|
| RP-816 | T1 | step 3 첫 문장 전체 |
| RP-817 | T2 | step 3 둘째 문장 전체 |
| RP-818 | T3 | step 5 첫 문장 전체 |
| RP-819 | T4 | step 5 둘째 문장 전체 |

모두 `doc: "agent:tester"`, origin `(T2, AC1-02)`입니다.

- [ ] **Step 1: 실패하는 테스트 작성.** 고정값 4개를 추가하고 다음 테스트를 추가합니다.

  ```js
  test('tester steps add failure evidence to step 3 and intermittent reporting after the isolated rerun rule', async () => {
    const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
    const lines = fragmentText(registry, 'tester.verification-steps').split('\n');
    const step = (n) => lines.find((line) => line.startsWith(`${n}. `));
    const order = (line, ids) => {
      let end = 0;
      for (const id of ids) {
        const start = line.indexOf(pinText(id), end);
        assert.ok(start >= end, `${id} missing or out of order`);
        end = start + pinText(id).length;
      }
    };
    order(step(3), ['RP-816', 'RP-817']);
    order(step(5), ['RP-488', 'RP-818', 'RP-819']);
  });
  ```

- [ ] **Step 2: 실패 확인.** `node --test tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs`를 실행합니다.
  - 기대값: FAIL(`RP-816/claude`, `RP-816 missing or out of order`)
- [ ] **Step 3: 조각 수정.** 위 두 위치에 덧붙입니다. 다른 문자는 바꾸지 않습니다.
- [ ] **Step 4: MANIFEST 재생성.** T1 Step 4와 같습니다.
- [ ] **Step 5: golden 재생성.** T1 Step 5와 같되, 기대 8줄의 파일명이 `agents/arc-tester.{md,toml}`입니다.
- [ ] **Step 6: 통과 확인.** "공통 관련 테스트" 전부를 실행합니다. 판정 기준은 T1 Step 0 기록입니다.
- [ ] **Step 7: AC1-05 공통 확인과 문장 수 보고.** 추가 4문장입니다.
- [ ] **Step 8: 보고.**
- **Task 검증(수락 전 필수):** fresh Tester가 `mode: task`로 실행합니다. 판정 대상은 AC1-02·AC1-04(Tester)·AC1-05·AC1-06입니다. T1의 고정값과 테스트도 같은 명령 안에서 다시 확인됩니다.
- **커밋(Orchestrator, 수락 뒤):** 파일 목록은 T1과 같습니다. 메시지는 `feat(prompts): Tester 실패 증거와 간헐 실패 보고 보강`입니다.

---

### Task T3: Implementer 빌드 오류 최소 수정과 미사용 코드 정리 지침 추가

**Goal:** `implementer.execution-steps` step 6에 I1–I2를 "배정된 경우에만" 조건과 함께 넣습니다. step 6의 기존 문장 바로 뒤에 두어 기존 규칙과 충돌하지 않게 합니다(I3)(§7.4, J12).

**Files:**
- Modify: `lib/prompts/agent-fragments.json:46`(`implementer.execution-steps` text만)
- Modify: `tests/node/fixtures/rule-pins.json`(RP-820–RP-823 추가)
- Modify: `tests/node/agent-fragments.test.mjs`(테스트 1개 추가)
- Modify(생성): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Modify: `tests/node/plan.test.mjs`(`renderingBaseline` 해시 8개만, v2)

**Predecessors:** T2 수락·커밋(PJ1)

**Acceptance criteria:**
- AC1-03: RP-820–RP-823이 step 6 안, `Clean up only artifacts you created.` 뒤에 있습니다. RP-822가 "only when assigned"를 담습니다.
- AC1-04(Implementer × 4): T3 수락 시점에 4개 플랫폼 × 3개 역할 전체가 충족됩니다.
- AC1-05: 공통 확인 통과
- AC1-06: `npm run check:manifest` 통과

**Interfaces:**
- Consumes: T1의 도우미
- Produces: RP-820–RP-823

**새 조각 문구.** step 6 끝(`… Clean up only artifacts you created.` 바로 뒤)에 공백 하나와 다음 네 문장을 붙입니다.

```
When assigned build, type or lint errors, apply only the minimal diff at the location each error points to; DO NOT rename, restructure, add features or fix unrelated warnings. Record each error's cause and fix, and rerun that build or check right after the fix. Remove unused code only when assigned: first search static references (imports/exports, string and dynamic references, tests, documents, public API, `bin` and package `files`), and report instead of deleting any item whose lack of references is uncertain. Delete in small related batches, run each batch's related tests before the next batch and stop and report at the first failing batch.
```

**RP 고정값.** RP-820–RP-823은 위 네 문장 각각의 전체이고, 순서도 같습니다. 모두 `doc: "agent:implementer"`, origin `(T3, AC1-03)`입니다.

- [ ] **Step 1: 실패하는 테스트 작성.** 고정값 4개를 추가하고 다음 테스트를 추가합니다.

  ```js
  test('implementer step 6 adds assigned-only build-error and unused-code rules after own-artifact cleanup', async () => {
    const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
    const step6 = fragmentText(registry, 'implementer.execution-steps').split('\n').find((line) => line.startsWith('6. '));
    let end = step6.indexOf('Clean up only artifacts you created.');
    assert.ok(end > 0, 'own-artifact cleanup sentence missing');
    for (const id of ['RP-820', 'RP-821', 'RP-822', 'RP-823']) {
      const start = step6.indexOf(pinText(id), end);
      assert.ok(start >= end, `${id} missing or out of order`);
      end = start + pinText(id).length;
    }
  });
  ```

- [ ] **Step 2: 실패 확인.** `node --test tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs`를 실행합니다.
  - 기대값: FAIL(`RP-820/claude`, `RP-820 missing or out of order`)
- [ ] **Step 3: 조각 수정.** step 6 끝에 덧붙입니다.
  - step 번호 1–12와 step 4(RP-540 포함 줄)는 그대로 둡니다.
  - `foreground command execution rule…` 테스트가 step 4 줄 시작을 검사합니다.
- [ ] **Step 4: MANIFEST 재생성.** T1 Step 4와 같습니다.
- [ ] **Step 5: golden 재생성.** T1 Step 5와 같되, 기대 8줄의 파일명이 `agents/arc-implementer.{md,toml}`입니다.
- [ ] **Step 6: 통과 확인.** "공통 관련 테스트" 전부를 실행합니다.
  - `test_harness_contract.py`의 ROLE_LOCAL 계약은 `arc-implementer`를 읽으므로 반드시 포함합니다.
- [ ] **Step 7: AC1-05 공통 확인과 문장 수 보고.** 추가 4문장입니다.
- [ ] **Step 8: 보고.**
- **Task 검증(수락 전 필수):** fresh Tester가 `mode: task`로 실행합니다. 판정 대상은 AC1-03·AC1-04(전체 4×3)·AC1-05·AC1-06입니다.
- **커밋(Orchestrator, 수락 뒤):** 파일 목록은 T1과 같습니다. 메시지는 `feat(prompts): Implementer 빌드 오류 최소 수정과 미사용 코드 정리 지침 추가`입니다.

---

## 최종 검증(계획 1의 범위와 시점)

- **최종 Reviewer:** 계획 1에는 별도의 최종 Reviewer가 없습니다(명세 O-4, J29). 계획 1의 세 task는 각 task의 Tester 검증과 Orchestrator 수락만으로 끝납니다. 계획 2의 모든 task가 수락되고 required Tester와 final 모드 Tester가 끝나면, 두 계획의 전체 변경(`0ca79255..HEAD`)을 최종 Reviewer가 한 번 검토합니다.
- **계획 2 착수:** 계획 2는 T3이 수락·커밋된 HEAD에서 시작합니다(O-1). 계획 1 끝에서 final 모드 Tester를 따로 두지 않고, 계획 2의 final 모드 검증에 합칩니다(PJ12).
- **합산 final 검증에 넘길 계획 1의 계약 테스트:**
  - `tests/node/agent-fragments.test.mjs`
  - `tests/node/rule-pins.test.mjs`
  - `tests/node/test-scope-contract.test.mjs`
  - `tests/node/manifest.test.mjs`
  - `tests/node/installed-layout-golden.test.mjs`
  - `tests/node/run-mode-contract.test.mjs`
  - `tests/node/plan.test.mjs`
  - `tests/node/package.test.mjs`
  - `tests/node/upgrade-harness.test.mjs`
  - `tests/test_harness_contract.py`
  - `tests/test_claude_payload.py`
  - `tests/test_arc_policy.py`
- **합산 final 검증에 넘길 확인 스크립트:**
  - `npm run check:manifest`
  - `node scripts/update-role-policy.mjs --check`
  - `node scripts/update-runtime-assets.mjs --check`
  - 뒤의 두 개는 계획 1에서 바뀌지 않았다는 증거입니다.
- **task 사이 파일 겹침:**
  - T1–T3이 모두 같은 6개 파일을 고칩니다: `lib/prompts/agent-fragments.json`, `MANIFEST.sha256`, `tests/node/fixtures/rule-pins.json`, `tests/node/agent-fragments.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`.
  - 각 task의 관련 테스트 명령이 앞 task의 고정값과 테스트를 포함하므로, task 안에서 자동으로 다시 확인됩니다.
  - 계획 2도 `agent-fragments.json`, `MANIFEST.sha256`과 golden fixture를 다시 고칠 가능성이 높습니다. 그러면 합산 final 검증에서 위 테스트를 다시 확인해야 합니다.
- **trigger 판단:** 공유 계약 fixture(`rule-pins.json`, golden)가 여러 task에서 다시 바뀌므로, 이 fixture에 의존하는 테스트 재실행이 필요합니다. 최종 판정은 계획 2의 final 검증 brief에서 Orchestrator가 `verification.md` 기준으로 확정합니다.

## 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | task 3개(역할별), T1→T2→T3 순서 | 역할마다 독립적으로 거절할 수 있음. 같은 파일 6개를 고치므로 순서대로 진행 |
| PJ2 | 영어 문구 원문과 배치를 계획에서 확정(Reviewer는 두 번째 bullet 뒤 5개 bullet, Tester는 step 3·5 끝, Implementer는 step 6 끝), 번호 재부여 없음 | 고정값은 정확히 일치해야 함. 기존 고정값과 step 4 줄 시작 검사를 보호함 |
| PJ3 | 새 문구의 단언은 `rule-pins.json` RP-811–RP-823으로 함 | C3. 다른 테스트 파일에 고정값 문구를 적지 못함(`rule-pins.test.mjs:128`). 4개 플랫폼 렌더링 검사(AC1-04)를 그대로 재사용 |
| PJ4 | 배치·금지어 테스트는 `agent-fragments.test.mjs`에 두고 `pinText`로 참조 | 표식·순서 검사가 이미 이 파일에 있음. 문구 중복 금지 |
| PJ5 | golden fixture를 각 task 안에서 `--diff` 확인 뒤 `--write`로 재생성 | 렌더링 해시가 바뀜. spec v2 §7.6·§10에 반영됨 |
| PJ6 | 관련 테스트에 직접 읽는 파일을 더함: `run-mode-contract`, `plan`, `package`, `upgrade-harness`, `test_arc_policy.py` | 이 파일들이 `agent-fragments.json`이나 `renderAgentProfile`을 직접 읽음(task 모드의 직접 사용 범주) |
| PJ7 | T1 Step 0에서 기준 HEAD의 실패 이름을 기록 | C4의 기준 HEAD 비교를 같은 작업 위치에서 수정 전에 확보 |
| PJ8 | R3에 "판정이 아님" 문장을 따로 넣지 않음 | 기존 "DO NOT … decide acceptance"가 A2를 담음. block·verdict 단어 자체를 금지어로 검사하기 위해 |
| PJ9 | T3 분류 용어 앞에 "only"를 쓰지 않음 | 기존 step 5의 baseline 분류와 충돌하지 않게 하기 위해 |
| PJ10 | 고정값 category는 `role-boundary`, origin은 `docs/superpowers/plans/2026-11-28-role-prompt-reinforcement.md (Tn, AC1-0x)` | 기존 계획 출처 형식 |
| PJ11 | 명세·계획 문서는 task 커밋에 넣지 않음 | Orchestrator의 문서 커밋 규칙 소관 |
| PJ12 | 계획 1 끝에 final 모드 Tester를 따로 두지 않고 계획 2의 final 검증에 합침 | O-4, J29. 최종 Reviewer가 하나이므로 final 검증 시점도 하나 |
| PJ14 | `plan.test.mjs` `renderingBaseline`은 golden `--diff` 확인 뒤 관찰된 digest로 갱신(v2) | 해시는 렌더링 결과에서 결정됨. golden diff가 변화 범위를 독립적으로 제한함 |
| PJ13 | T2(증거 파일 위치)는 `temporary-write` 용어를 명세(J11) 그대로 인용 | 기존 권한 범위를 새로 정의하지 않음 |

열린 결정: 없음.

## 자체 검토

1. **명세 대응**
   - R1–R5는 T1에 있습니다. 옛 문장은 지우고 금지어 테스트로 확인합니다.
   - T1–T4는 T2에 있고, A5는 RP-488·RP-490으로 보존을 확인합니다.
   - I1–I3은 T3에 있습니다.
   - AC1-04는 rule-pins의 플랫폼별 렌더링 검사와 기존 표식 검사로 확인합니다.
   - AC1-05는 공통 확인 1–3으로, AC1-06은 각 task의 Step 4로 확인합니다.
   - J17 문장 수는 7(삭제 1), 4, 4입니다.
   - 빈 곳: 행동 준수는 검증하지 못합니다(§13에서 인정된 한계).
2. **단계 점검:** 각 단계에 정확한 문구, 명령, 기대 출력이 있습니다. golden `--diff`의 기대 8줄과 그 밖의 줄이 나오면 멈추는 조건도 명시했습니다.
3. **이름 일관성:** T1이 정의한 `pinText`·`fragmentText`·`pins`를 T2·T3이 그대로 씁니다. RP ID는 811–823으로 이어지고 겹치지 않습니다(기존 마지막 RP-810, Orchestrator 확인).
4. **Review Focus:** 5개 항목 모두 담당 task의 테스트나 확인 단계가 있습니다. 4번의 행동 측면만 검증 밖에 남습니다.
5. **한계**
   - 다른 기존 고정값이 덧붙이는 경계에 걸쳐 있는지는 정적으로 전부 확인하지 못했습니다. 각 task의 Step 6이 잡고, 걸리면 멈추고 보고하도록 했습니다.
   - Python 3개 파일 안의 부정 검사도 일부만 읽었습니다.
