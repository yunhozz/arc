# ARC 난이도 단계(L0–L6) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 요청을 7개 난이도 단계(L0 Lookup, L1 Spike, L2 Direct, L3 Small, L4 Scoped, L5 Planned, L6 Architectural)로 나눈다. 변경 단위 기준 U1–U5, L6 진입 조건 A1–A2, 분류 순서, Orchestrator 브리핑을 Claude·Codex·Gemini·Grok 스킬에 똑같이 적용한다.

**Architecture:** 단계 표, U/A 조건, 분류 순서, 브리핑 형식은 `shared/skill/references/planning-common.md`의 새 절(`difficulty-levels`) 한 곳에 둔다. 각 플랫폼 `planning.md`에는 이 절을 가리키는 문단만 둔다. 나머지 공통 문서와 플랫폼 문서는 필요한 문장만 고친다. 런타임 코드와 런타임 depth 값은 바꾸지 않는다.

**Tech Stack:** Markdown 스킬 문서, Node `node --test`, Python `unittest`

**Spec:** 없음(L5 Planned, spec 단계 없음). 기준은 2026-11-29 대화에서 승인된 짧은 설계(D1 방안 B + U1–U5, D2 브리핑 안 범위 승인, D3 L3 TDD 적용, J4 L3 제외 위험 세 가지, 단계별 고유 이름, 브리핑과 `path` 값에서 L번호 제외)다. 설계 사본: `/private/tmp/claude-501/-Users-yunho-Desktop-project-arc/70dce5da-2d2e-4b99-ab02-e23558a840f3/scratchpad/t1-approved-design.md`

## 승인된 설계 요약

| ID | Name | 뜻 | 내부 대응 | 진입 조건(모두) | 흐름 |
|---|---|---|---|---|---|
| L0 | Lookup | 조회 | 편집 없음(`n/a`) | 파일 편집 없음, 질문·조사만 | 바로 답하거나 Scouter |
| L1 | Spike | 탐색 | Spike | 알아보는 것이 목적, 결과물 유지 안 함, 질문·방법 정의 가능 | 질문·방법 승인 → 탐색 → 보고. 후속 구현은 다시 분류 |
| L2 | Direct | 직접 수정 | direct path(F1–F8) | F1–F8 모두 proven. F2의 "one local change"는 변경 단위 하나(U1–U5). 저위험(F4 유지) | Orchestrator 직접 수정 |
| L3 | Small | 소규모 변경 | 신규 | U1–U5, 열린 결정 없음, 의존 단계·구성요소 간 공유 상태·수명주기·통합 순서 문제 없음, 검증 경로 하나. 동작 변경 가능. 보안·권한, 공개 인터페이스, 데이터 손실·이전 제외 | 브리핑 동의 = 범위 승인 → fresh Implementer(TDD) → fresh Tester. 위험이 요구하면 Reviewer |
| L4 | Scoped | 범위 설계 | Bounded, plan skipped | L3에서 막힌 이유가 열린 결정뿐이고, 결정 뒤에도 U1·U4·U5와 검증 경로 하나 유지 | Architect 짧은 설계 → 승인 → Implementer |
| L5 | Planned | 계획 | Bounded, plan required | 의존 단계, 구성요소 간 통합, 검증 경로 여러 개 중 하나 이상. A1/A2 없음 | 짧은 설계 → 계획 → 계획 승인 |
| L6 | Architectural | 명세 | Architectural | A1 또는 A2 | 시작 확인 → spec → 계획 → 통합 승인 |

- U1: 한 문장으로 설명되는 의도 하나, 모든 위치에 같은 규칙. U2: 위치별 판단 없음. U3: 기존 계약의 의미를 새로 정하지 않음. U4: 편집 순서 무관(기존 명령으로 재생성되는 생성물 포함). U5: 위치 목록이 검색으로 미리 확정됨.
- A1: 따로 구현하는 작업 2개 이상이 첫 작업 전에 정해야 하는 같은 새 계약(형식, 스키마, 인터페이스, 프로토콜)을 따라야 함. A2: 저장 데이터·상태 형식, 데이터 이전, 공개 인터페이스(CLI, 런타임이 검사하는 스키마)가 생기거나 바뀜.
- 분류 순서: (1) 목적 먼저: 편집 없음 → L0, 탐색만 → L1. 탐색+구현을 함께 요청하면 전체를 L2–L6으로 분류. (2) 편집 작업은 L2부터 올라가며 조건을 처음 모두 충족하는 단계 선택. (3) 올릴 때마다 충족하지 못한 조건 ID 기록. (4) 미확인 조건은 파일 몇 개를 빠르게 읽어 확인한 뒤 분류, 미확인만으로 올리지 않음. F1–F8 판정 의미는 그대로. (5) 위험은 단계를 올리지 않음(L2의 F4 예외), 열린 결정(U2/U3 미충족)이나 L5/L6 조건만 올림.
- `Bounded`는 단계 이름이 아니다. 내부 규칙 문장과 런타임에서 L4 Scoped + L5 Planned를 묶는 말이며, 런타임 depth 값 `Bounded`는 계획 문서가 있을 때(L5)만 쓴다.

## Global Constraints

- 단계 이름: L0 Lookup, L1 Spike, L2 Direct, L3 Small, L4 Scoped, L5 Planned, L6 Architectural(사용자 확정).
- 사용자에게 보이는 브리핑에는 L번호를 쓰지 않는다. 이름과 출력 언어 뜻풀이만 쓴다. 예: `난이도: Small (소규모 변경)`. 설계 전 L4/L5 미확정이면 `Scoped–Planned (설계 후 확정)`.
- Pre-action gate record의 `path` 값은 이름만 쓴다(예: Small). 규칙 표와 조건 정의에는 L0–L6 ID를 둔다.
- 내부 규칙 문장과 런타임의 `Bounded`는 유지한다.
- 네 플랫폼에 같은 문장을 넣는다. host 중립으로 쓴다.
- 고치지 않음: 런타임(`schema.mjs`, `evaluate.mjs`, `target-preparation.mjs`)과 그 테스트, `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json`, `lib/prompts/agent-fragments.json`, 관리 구역 `[ARC role policy: contract begin]…[contract end]`, watch(별도 브랜치 `fix/watch-remove-ctrl-h`에서 완료).
- 새 문자열 고정 테스트는 추가하지 않는다(J7). 기존 고정 문자열만 새 문장에 맞춘다.
- 커밋 메시지: `type(scope): 한국어 설명`. 작업 하나당 집중 커밋 하나, 커밋은 Orchestrator가 한다.
- Python은 `PYTHONDONTWRITEBYTECODE=1`로 실행한다.

## 원본과 생성물

- 직접 편집하는 원본: `shared/skill/references/*-common.md`, `{claude,codex,gemini,grok}/skill/SKILL.md`, `{…}/skill/references/{planning,handoff}.md`. 플랫폼 references는 "Shared text for this section: …" 문단으로 공통 문서를 가리키고, 테스트는 `tests/node/fixtures/effective-doc.mjs:7-17`에서 둘을 이어 읽는다.
- 생성 구역(손대지 않음): `SKILL.md:74` 이후와 `planning.md:123-133`의 관리 구역. `scripts/update-role-policy.mjs`가 `lib/policy/role-policy.json`으로 만든다. `--check`로 변경 없음만 확인한다.
- 다시 만드는 생성물: `MANIFEST.sha256`(`node scripts/update-manifest.mjs`), `tests/node/fixtures/installed-layout-golden.json`(`node tests/node/fixtures/installed-layout.mjs --diff`로 확인 후 `--write`; 근거 `tests/node/fixtures/installed-layout.mjs:66-77`, `tests/node/installed-layout-golden.test.mjs:36-39`).

## 사전 조건

- P-0 (완료, Orchestrator 조회 2026-11-29): 아래 "소비자 조회 결과" 참조.
- P-1 (참고용, T1 선행 조건 아님): 원본 checkout(`master` `327996c8`)에서 fresh Tester `mode: baseline`이 T1 Node 집중 묶음, Python 전체, 전체 Node 회귀를 T1과 병렬로 측정한다(사용자 승인 2026-11-29). 결과는 참고 자료이며 실패 분류를 대신하지 않는다. 실패 분류는 verification의 **Baseline** 절차를 따른다: diff 정적 검사로 관련 여부를 판단하고, 관련 있거나 판단할 수 없는 실패만 `.git/arc/base/arc-difficulty-tiers` base worktree에서 그 테스트만 다시 돌린다.
- P-2: worktree에 `build/native`가 없다(원본 checkout `/Users/yunho/Desktop/project/arc/build/native`에는 `darwin-arm64`, `index.json`이 있음). `build/`는 `.gitignore:4`로 무시된다. Orchestrator가 원본의 `build/native`를 worktree의 같은 경로로 복사한 뒤 P-1을 실행한다. 추적 파일은 바뀌지 않는다. `node_modules`도 없으므로, `smol-toml` 등에 의존하는 테스트가 baseline에서 환경 실패하면 기준선 실패로 기록하고 집중 묶음에서 제외 여부를 보고한다.

## 소비자 조회 결과 (P-0)

- 바뀌는 문장의 테스트 고정은 `tests/node/fixtures/rule-pins.json`에만 있다. `instruction-contracts.json`, `tests/installer-parity.json`, `tests/test_harness_contract.py`, 다른 `tests/node/*.mjs`에는 없다.
  - "one local change, no dependent stages": `rule-pins.json:2965`
  - "direct with all F1–F8 proven, Spike, Bounded or Architectural", "unless the direct path is selected": `:850`, `:5269`
  - "After initial design approval, or within": `:9290`(`handoff-common.md:19`). T1은 이 줄 끝에 문장을 덧붙이므로, 고정 문자열이 부분 문자열로 그대로 남아야 한다.
  - "Applicable design/spec/plan approvals/artifacts or valid omissions": `:9695`(`handoff-common.md:26`). Small 근거는 이 문자열을 깨지 않는 위치(예: `; for Spike, …` 뒤)에 넣는다.
  - "One local, understood, reversible change"(F2), "prove none of F2–F5", `coordination-common.md:79` 문장, "Ordinary behavior fails these": 고정 없음.
- `docs/harness-operation.md`는 `MANIFEST.sha256` 대상이 아니고 이를 고정하는 테스트도 없다. T2는 manifest를 바꾸지 않는다.
- 플랫폼 `planning.md` 위치: Design conversation 줄은 claude·gemini·grok `:27`, codex `:29`. `| Direct-path F1–F8 scope approval |` 행은 claude·gemini·grok `:156`, codex `:159`.
- manifest·설치 관련 테스트: `tests/node/manifest.test.mjs`, `tests/node/installed-layout-golden.test.mjs`, `tests/node/install-mode-n-platform.test.mjs`, `tests/node/management-operations.test.mjs`, `tests/node/consumer.test.mjs`, `tests/node/native-loader.test.mjs`.

---

### Task T1: 난이도 단계 정책과 고정 문자열·생성물을 함께 반영

**목표:** 단계 표, U1–U5, A1–A2, 분류 순서, 브리핑, Small 흐름, Full Auto 행을 공통 문서와 네 플랫폼에 반영하고, 같은 작업에서 고정 문자열·manifest·golden을 맞춘다. 문장이 바뀌면 고정 문자열·manifest·golden 검사가 바로 깨지므로 나눌 수 없다.

**선행:** P-2

**Files (변경):**

1. `shared/skill/references/planning-common.md`
   - `<a id="design-path-and-plan-depth"></a>`(:57) 바로 앞에 `<a id="difficulty-levels"></a>`와 `## Difficulty levels` 절을 넣는다. 내용:
     - 머리 문장: `Bounded` names no level; in rule text and runtime it covers L4 Scoped and L5 Planned (the short-design family), and the runtime depth value `Bounded` is used only with a plan document (L5).
     - 단계 표 `| ID | Name | Entry conditions (all) | Flow |`: 위 요약 표 7행을 영어로 옮긴다. 뜻풀이는 브리핑 규칙에만 둔다.
     - Change unit: U1–U5와 "Ten locations meeting U1–U5 are one change; two locations needing different edits are two."
     - Architectural entry: A1, A2와 "Without A1/A2, high risk does not raise to L6; risk sets verification strength only."
     - Classification order: 위 (1)–(5). (4)에는 F1–F8 판정 의미를 바꾸지 않는다는 문장과 `handoff.md#orchestrator-direct-path-for-small-tasks` 링크를 넣는다(`handoff-fast-gate` id는 `handoff-common.md`에만 있어 플랫폼 `handoff.md`에서 풀리지 않는다).
     - Briefing: Pre-action gate record 줄 바로 아래에 출력 언어로 쓴다. 항목은 Level(name and gloss, no L-number) / Basis / Why not the lower level / Why not the higher level(levels named by name) / Scope(files, criteria, checks; for Small, agreeing approves this scope). 설계 전 L4/L5 미확정이면 `Scoped–Planned` pending design. 단계가 바뀌면 새 브리핑. 한국어 출력 예시 블록: `난이도: Small (소규모 변경)` / `근거: …` / `아래 단계가 아닌 이유: 동작이 바뀜 (Direct는 위험이 낮은 경우만 허용)` / `위 단계가 아닌 이유: …` / `범위: … — 동의하면 이 범위로 승인`.
     - Records: `path` 값과 브리핑은 이름만 쓴다. 그 밖의 정식 기록은 ID+이름(J10). 올릴 때 충족하지 못한 조건 ID를 기록한다.
   - :37 → `Before dispatching a drafting role, evaluate F1–F8 direct-path eligibility, Small eligibility under [difficulty levels](#difficulty-levels) and Bounded plan-omission eligibility independently.`(뒷문장 유지)
   - :50 → `Bounded keeps its design approval; Spike, the direct path (F1–F8), Small and non-behavior paths are unchanged.`
   - :62 끝 문장 → `Direct path uses scope record only. Small uses its agreed briefing scope only ([difficulty levels](#difficulty-levels)).`(`Direct path uses scope record only.`는 `rule-pins.json` RP-205가 마침표까지 고정하므로 그대로 둔다)
   - :64 → `Bounded skips only for one change unit (U1, U4 and U5 under [difficulty levels](#difficulty-levels)), no dependent stages/cross-component shared state/lifecycle/integration-order concerns and one verification path.`(뒷부분 유지)
   - :65 → `Record dependencies/depth reasons; also post the difficulty level, design path, depth and risk judgments in the SKILL.md Pre-action gate record and the difficulty briefing below it.`(뒷부분 유지)
   - :66 끝에 `Small Implementer starts need the agreed briefing scope as their scope approval and the same gates.`
   - :121-127 표: 첫 칸 유지, 둘째 칸 앞에 단계 이름(`L1 Spike:`, `L4 Scoped:`, `L5 Planned:`, `L6 Architectural:`). Spike 행 아래 `| Small | L3 Small: Briefing agreement approves scope; record U1–U5 and the other Small conditions; no design/plan/spec. Target choice, then handoff with TDD and fresh Tester |` 추가.
2. `shared/skill/references/coordination-common.md:79`: planning-common :37과 같은 내용으로 Small 판정을 넣는다.
3. `shared/skill/references/handoff-common.md`
   - :19 끝에 `For Small, request this choice with the briefing; briefing agreement alone selects no target.`(`rule-pins.json:9290` 부분 문자열 유지)
   - :26(gate 1번) `; for Spike, …` 뒤에 `; for Small, the agreed briefing scope (files/criteria/checks) and its recorded conditions`(`rule-pins.json:9695` 부분 문자열 유지)
   - :84 `Add no plans/automatic commits…` 앞에 Small 문단: briefing scope와 각 조건 근거 기록, 브리핑 동의 = 범위 승인(대상 선택은 handoff gate에 따로 기록), fresh Implementer가 로컬 `test-driven-development`를 따름(TDD 면제 없음), fresh Tester(`mode: task`), 위험 규칙이 요구할 때만 Reviewer, 조건이 깨지면 수정을 멈추고 기록한 뒤 새 브리핑으로 재분류.
   - :89 끝에 `The change-unit criteria U1–U5 ([difficulty levels](planning.md#difficulty-levels)) are the observable evidence for F2's one change unit.`(기존 "File count, LOC…" 문장 유지)
4. `shared/skill/references/verification-common.md:62` 문단 끝에 `Risk sets verification strength only, never the difficulty level; Small excludes only security/permissions, public interfaces and data loss/migration ([difficulty levels](planning.md#difficulty-levels)).`("Ordinary behavior fails these" 유지)
5. `{claude,codex,gemini,grok}/skill/SKILL.md:18`(한 줄 한 문단 유지)
   - `path` 괄호 → `` `path` (difficulty level name under [difficulty levels](references/planning.md#difficulty-levels): Direct with all F1–F8 proven, Spike, Small, Scoped, Planned or Architectural) ``
   - 문단 끝 → `Post the difficulty briefing right below the line. Feature, behavior and bug-fix implementation starts with Architect design unless the direct path is selected with all F1–F8 proven or Small is selected with all its conditions proven and its briefing scope agreed.`
6. `{claude,codex,gemini,grok}/skill/references/handoff.md`
   - :80 `one local change` → `one change unit (U1–U5 under [difficulty levels](planning.md#difficulty-levels))`(나머지 유지)
   - F2(claude :90) → `- **F2**: One change unit (U1–U5), understood and reversible, with understood impact and outcome.`
7. `{claude,codex,gemini,grok}/skill/references/planning.md`
   - Design conversation 첫 문단(claude·gemini·grok :27, codex :29) → `Spike, the direct path (F1–F8), Small and non-behavior paths keep their existing rules and need no conversation.`
   - `<a id="design-and-planning"></a>` 바로 앞(decision-inventory 절 뒤)에 `<a id="difficulty-levels"></a>`, `## Difficulty levels`, `Shared text for this section: [planning-common.md#difficulty-levels](planning-common.md#difficulty-levels). It applies here exactly as if written in place.`
   - Full Auto 표 `| Direct-path F1–F8 scope approval |` 행(claude·gemini·grok :156, codex :159) 바로 아래에 `| Small briefing scope approval | auto | All L3 Small conditions still proven; otherwise user |`
8. `tests/node/fixtures/rule-pins.json`: `:850`(RP-062), `:5269`(RP-374), `:2965`, `:3011`(RP-215), `:5282`(RP-375, `4. ` 접두어 유지), `:5456`(RP-386), `:9515`(RP-657)를 새 문장에 맞춘다. id/doc/platforms/origin 유지. `:864`, `:2113`, `:9290`, `:9695`는 바꾸지 않는다.
9. `MANIFEST.sha256`: `node scripts/update-manifest.mjs`로 재생성.
10. `tests/node/fixtures/installed-layout-golden.json`: `--diff` 확인 후 `--write`.

**Files (변경 없음):** `lib/policy/role-policy.json`과 관리 구역(PJ-12), `lib/prompts/agent-fragments.json`, `handoff-prep-common.md`, `tests/node/run-mode-contract.test.mjs`, `composite-instructions.test.mjs`, `instruction-layout.test.mjs`, `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/node/fixtures/instruction-contracts.json`, 런타임 코드, `docs/`.

**고정하는 소비자와 근거:**
- `tests/node/rule-pins.test.mjs:67-73`(고정 문자열이 공백 정규화된 부분 문자열로 문서에 존재), `:43-65`(id 형식, (doc, text) 중복 없음), `:129-134`(고정 문자열이 다른 테스트 파일에 없음).
- `tests/node/run-mode-contract.test.mjs:24-27`(`**Pre-action gate record:**` 줄 하나, 백틱 토큰 `mode`/`run`/`supervised`/`full-auto` 순서), `:30-37`(플랫폼 `planning.md`가 Full Auto 절로 끝남 → 새 절은 그 앞).
- `tests/node/composite-instructions.test.mjs:28-34`(Pre-action 문단이 Role routing gate 바로 다음).
- `tests/node/instruction-layout.test.mjs:18-21`, `:36-39`: 영향 없음.
- `tests/test_arc_policy.py:363-366`(문서 세트 표 첫 칸 정확 비교 → 첫 칸 유지), `:842-843`, `:882`, `:1047`(Full Auto 행 시작), `:891`, `:1029-1037`(start-confirmation 뒤 decision-inventory 앵커 → 새 절은 그 사이에 넣지 않음), `:1052`.
- `tests/test_claude_payload.py:485`(claude `planning.md` 로컬 본문에 Spike/Bounded/Architectural/plan depth 존재 → 유지됨).
- `tests/node/installed-layout-golden.test.mjs:36-39`, `MANIFEST.sha256`(`check:manifest`).

**Steps:**
- [ ] 1. RED: 고정 문자열 7개를 새 문장으로 먼저 바꾸고 `node --test tests/node/rule-pins.test.mjs`가 해당 RP·플랫폼에서 실패하는지 확인한다.
- [ ] 2. 위 1–7번 문서를 고친다.
- [ ] 3. `node --test tests/node/rule-pins.test.mjs tests/node/run-mode-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-layout.test.mjs tests/node/test-scope-contract.test.mjs` → PASS
- [ ] 4. `node scripts/update-manifest.mjs` 후 `node scripts/update-manifest.mjs --check` → PASS, `node --test tests/node/manifest.test.mjs` → PASS
- [ ] 5. `node tests/node/fixtures/installed-layout.mjs --diff`: 16개 조합에서 `skills/arc/SKILL.md`, `skills/arc/references/{planning,handoff,planning-common,handoff-common,coordination-common,verification-common}.md`와 manifest 관련 항목만 바뀌어야 한다. 그 밖의 파일이 나오면 멈추고 보고한다. 확인 후 `--write`, `node --test tests/node/installed-layout-golden.test.mjs` → PASS
- [ ] 6. `node scripts/update-role-policy.mjs --check` → PASS
- [ ] 7. `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest tests.test_arc_policy tests.test_claude_payload tests.test_harness_contract` → 새 실패 0건(분류는 verification **Baseline** 절차)

**완료 기준:**
- C1: 단계 표 7행, U1–U5, A1–A2, 분류 순서 1–5, 브리핑 규칙(L번호 없음, `Scoped–Planned` 표기, `path`는 이름만)이 `planning-common.md#difficulty-levels`에 있다. 네 플랫폼 `planning.md`에 가리키는 문단과 Full Auto 행이 같은 문장으로 있다.
- C2: SKILL.md, handoff.md, planning.md 편집 부분이 네 플랫폼에서 같은 바이트다(위치 차이만 허용).
- C3: 관리 구역, 런타임, `role-policy.json`, `agent-fragments.json`이 바뀌지 않았다.
- C4: 위 Node·Python 검사와 manifest·role-policy·golden 검사가 통과한다. Python은 새 실패가 없다(분류는 verification **Baseline** 절차).

**필요한 검사와 증거:** fresh Tester `mode: task`가 3–7단계를 다시 돌리고, `git diff --stat`이 위 Files 목록 안에 있는지, 네 플랫폼 문장이 같은지, golden `--diff` 결과를 확인한다.

**보류 조건:** golden `--diff`에 예상 밖 파일, Python 기준선 밖 실패, 계획에 없는 고정 문자열이 나오면 보류한다.

**커밋(Orchestrator):** `docs(skill): 난이도 단계 L0–L6과 변경 단위 기준 도입`

---

### Task T2: 운영 문서의 Design depth 표를 7단계 요약으로 교체

**목표:** `docs/harness-operation.md:389-395`의 Design depth 표를 7단계 요약 표(`| Level | When | Flow |`, 행 `L0 Lookup` … `L6 Architectural`)로 바꾼다. 문서가 영어이므로 영어로 쓰고 ID+이름을 쓴다. 표 아래에 `Bounded` 내부 용어를 설명하는 한 줄을 둔다.

**선행:** T1 수락·커밋(이름과 문장을 T1과 맞춘다).

**Files:** 변경 `docs/harness-operation.md:389-395`. `MANIFEST.sha256`은 대상이 아니므로 바꾸지 않는다(P-0). 그 밖의 docs와 README는 바꾸지 않는다.

**고정하는 소비자:** 없음(P-0: `docs/harness-operation.md`를 고정하는 테스트 없음).

**Steps:**
- [ ] 1. 표를 교체한다.
- [ ] 2. `node scripts/update-manifest.mjs --check` → PASS(변경 없음 확인)

**완료 기준:** 7행이 T1의 이름·진입 조건·흐름과 어긋나지 않고, 수정이 389-395 범위 안에 있다.

**필요한 검사:** T2는 문서 한 곳 변경이므로 fresh Tester `mode: task`가 2단계와 T1 표 대조를 한다.

**커밋(Orchestrator):** `docs(harness): 운영 문서 난이도 표를 7단계로 갱신`

---

## 최종 검증

- 집중 묶음: `node --test tests/node/rule-pins.test.mjs tests/node/run-mode-contract.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-layout.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/test-scope-contract.test.mjs tests/node/manifest.test.mjs`, `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`, `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests`(새 실패 0건, 분류는 verification **Baseline** 절차).
- 겹치는 파일: 없음(T2는 manifest를 바꾸지 않음).
- 최종 Tester: T1·T2 수락 뒤 fresh Tester `mode: final` 1회, 위 집중 묶음 전체.
- 잠정 트리거 판단: 설치 바이트(manifest, golden)가 바뀌므로 전체 Node 회귀(`npm test`) 1회를 권한다. 전체 회귀는 사용자 승인 시에만 실행한다. 승인이 없으면 대체 검사로 위 집중 묶음과 `tests/node/install-mode-n-platform.test.mjs`, `tests/node/management-operations.test.mjs`, `tests/node/consumer.test.mjs`, `tests/node/native-loader.test.mjs`를 돌린다.
- 최종 Reviewer: 모든 작업 수락과 최종 Tester 뒤 fresh Reviewer 1회. 중점: 플랫폼 간 같은 문장, 설계와 사용자 지시 반영(L번호 없는 브리핑, 이름만 쓰는 `path`), F1–F8 의미 유지, Small의 TDD·Tester 의무, `Bounded` 묶음 정의의 일관성.
- Reviewer 지적: Implementer → Reviewer 반복(Tester 재배정 없음).

## Planner 작성자 판단 (설계 승인 이후)

- PJ-1: 문서 세트 표는 첫 칸을 유지하고 둘째 칸 앞에 단계 이름을 넣는다. `tests/test_arc_policy.py:363-366`이 첫 칸을 정확히 비교하기 때문이다.
- PJ-2: 새 절 위치는 `planning-common.md`에서 design-path-and-plan-depth 앞, 플랫폼 `planning.md`에서 decision-inventory 절 뒤·`design-and-planning` 앵커 앞(`run-mode-contract.test.mjs:30-37`, `test_arc_policy.py:1029-1037`).
- PJ-3: `path` 값 이름은 Direct with all F1–F8 proven, Spike, Small, Scoped, Planned, Architectural. Lookup은 기존 문장대로 `n/a`이고 이유에 Lookup을 적는다.
- PJ-4: Small의 대상 선택은 브리핑과 함께 요청하되, 브리핑 동의만으로 대상이 정해지지 않는다.
- PJ-5: Small에 새 커밋 규칙을 추가하지 않는다(기존 생략 경로 규칙: 자동 커밋 없음).
- PJ-6: `installed-layout-golden.json` 재생성을 T1에 넣는다.
- PJ-7: 설계 전 미확정이면 브리핑은 `Scoped–Planned`, `depth`는 기존대로 `pending`.
- PJ-8: Full Auto 행 문장은 `All L3 Small conditions still proven; otherwise user`(규칙 표에서는 ID 사용).
- PJ-9: 브리핑과 `path` 값 밖의 정식 기록은 ID+이름.
- PJ-10: 공통 영어 문서에는 브리핑 항목과 예시를 모두 영어로 쓴다(영어 전용 지침 파일은 `tests/node/instruction-language.test.mjs`가 한글을 금지). 사용자에게는 출력 언어로 쓴다는 규칙은 유지한다. (v4 R-4)
- PJ-11: 작업은 T1 정책 묶음과 T2 운영 문서 둘로 나눈다.
- PJ-12: 관리 구역 [planning.planner-brief] 문장은 그대로 둔다(편집 문장이 Small을 더할 뿐 충돌 없음).

## Orchestrator 검토 반영 (저장 전)

- P-0 조회 결과를 반영했다: 추가 고정 `rule-pins.json:9290`, `:9695`는 유지되도록 삽입 위치를 정했다. T2의 manifest 조건부 항목을 "변경 없음"으로 확정했다.
- P-2 해결 방법(원본 checkout의 무시된 `build/native` 복사)을 적었다.
- 최종 검증 대체 검사 목록을 P-0 결과로 확정했다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-11-29 (user "1. 승인") | initial | T1, T2 | 최초 승인 |
| v2 | 2026-11-29 (user "승인") | plan revision (R-1 문장부호, R-2 기준선 처리·선행 조건) | T1 | R-1: RP-205(`Direct path uses scope record only.`) 고정을 깨지 않도록 Small 문장을 별도 문장으로 분리. R-2: P-1을 참고용 병렬 측정으로 바꾸고 T1 선행에서 제외, 실패 분류는 verification Baseline 절차 |
| v3 | 2026-11-29 (user "1. 승인") | plan revision (R-3 링크 앵커) | T1 | R-3: Classification order (4)의 링크를 플랫폼 `handoff.md`에서 풀리는 `#orchestrator-direct-path-for-small-tasks`로 교체(`tests/test_harness_contract.py` `test_maintained_local_links_resolve` 실패 원인) |
| v4 | 2026-11-29 (user "영어 예시로 교체") | plan revision (R-4 예시 언어) | T1 | R-4: `planning-common.md` Briefing and records의 한국어 예시 블록을 영어 예시로 교체(최종 `npm test`의 `instruction-language.test.mjs` 실패 원인), PJ-10 개정 |
| v5 | 2026-11-29 (user "Scoped 확장 + Planned 보강 + 기본값", "M-1, M-3, M-4 수정") | plan revision (R-5 최종 Reviewer 지적 반영) | T1, T3 병합분 | R-5: I-1 단계 공백(Small 제외 영역·lifecycle 작업이 어느 단계에도 안 맞음) → Scoped 진입 조건에 Small 제외 영역 추가, Planned에 shared state·lifecycle·integration-order 추가, 해당 없으면 Planned 기본값. M-1 플랫폼 verification.md 저위험 행 이름, M-3 위험·단계 예외 문장, M-4 baseline 공유 상태 직렬화가 유일한 대기임을 명시. M-2(role-policy 생성 문단)는 후속 과제 |
