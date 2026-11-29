# Architect 역할 분리 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

- 문서 버전: v2 (v1: Planner 첫 초안과 delta 보정을 Orchestrator가 통합. SC1·SC2를 spec v3 J32·J33으로 확정하여 조건부 OD-1 제거 / v2: T1 실행 중 발견한 버전·역할 수 고정 테스트 8개를 T1 변경 대상으로 옮기고, T1 임시 Architect 소유권 표식 제거를 T2에 배정(PJ25) / v3: T2에 `plan.test.mjs` 렌더링 다이제스트 갱신과 plan·install-mode 실행 확인 추가(PJ26) / v4: T2 변경에 따른 기대값 고정 테스트 3개를 T2 변경 대상에 추가(PJ27) / v5: spec v4에 따라 `role.orchestrator-boundary` 첫 문장 변경과 그 생성물·기대값 갱신을 T4에 추가(PJ28) / v6: 최종 검증에서 발견한 `manifest.test.mjs` 프로필 수 기대값 갱신을 최종 검증 후속 수정에 추가(PJ29))

**Goal:** Planner가 맡던 설계 대화·시작 요약·spec 첫 초안을 새 Architect 역할로 옮기고, Planner는 plan 첫 초안만 쓰게 합니다. 대상은 4개 플랫폼의 모델·라우팅·설치·정책·프롬프트·런타임·화면·문서 전체입니다(파트 2, AC2-01–AC2-11).

**Architecture:**
- 새 역할 키 `arc_architect`(런타임 `architect`)를 `arc_scouter` 다음에 넣습니다.
- 모델 스키마 v5와 라우팅 v4로 올리고, 직전 버전 입력은 `arc_planner` 값을 복사해 정규화합니다.
- 설치 inventory, 프롬프트 조각, 정책, 런타임 stage 결속, TUI·watch, 문서를 차례로 바꿉니다.
- 관리 블록, runtime 사본, MANIFEST, installed-layout golden은 생성기로만 갱신합니다.

**Tech Stack:** Node.js ESM(`node --test`), Python 3 unittest(스킬 스크립트), JSON 정책과 조각 원본, Markdown·TOML 프로필.

**Spec:** `docs/superpowers/specs/2026-11-28-ecc-role-reinforcement-design.md` v3, sha256 `ae7f493eb3542c063a64a4cfa015f33fa2af3d862ea55a93385ec82b71294e17`(§8 파트 2, §9 O-2–O-4, §10 파트 2 표, §12, §13)

**선행 plan:** `docs/superpowers/plans/2026-11-28-role-prompt-reinforcement.md`(plan 1)
- plan 1의 모든 task가 수락되고 커밋된 HEAD에서 시작합니다. 그 SHA를 `BASE`로 기록합니다.
- 이 plan은 plan 1이 바꾼 조각 `reviewer.review-steps`, `tester.verification-steps`, `implementer.execution-steps`를 고치지 않습니다.
- plan 1이 만든 RP-811–RP-823과 `tests/node/agent-fragments.test.mjs`의 `pinText`·`fragmentText` helper를 그대로 씁니다.

**작업 대상:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/ecc-role-reinforcement`(U7, 현재 checkout)

## Global Constraints

- C1: 플랫폼 대칭. claude, codex, gemini, grok 4개 모두에 반영하고, 문서는 host 중립으로 씁니다.
- C2: 관리 블록과 생성물은 생성기로만 갱신합니다: `npm run update:role-policy`, `node scripts/update-runtime-assets.mjs`, `node scripts/update-manifest.mjs`, `node tests/node/fixtures/installed-layout.mjs --write`(`--diff` 확인 뒤)
- C3: 문자열 고정 테스트는 정해진 규칙 ID와 조각 범위 안에서만 바꿉니다.
- C3-a(pin 중복 금지): pin 문구는 `rule-pins.json`, `installer-parity.json`, `installed-layout-golden.json`을 뺀 어떤 테스트 파일에도 글자 그대로 나오면 안 됩니다(`rule-pins.test.mjs:128-168`). 새로 단언하는 문구는 모두 `rule-pins.json`에 새 RP로 올리고, 테스트에서는 `pinText(id)`·`fragmentText(registry,id)`로 참조합니다.
- C3-b(RP 번호): 새 RP ID는 RP-824부터 task 순서(T1 → T2 → T4)대로 빈 번호 없이 이어서 씁니다. task마다 마지막으로 쓴 ID를 Tester 증거에 적고, 다음 task는 그 다음 번호부터 씁니다. T3은 pin을 추가하지 않습니다.
- C4: Python은 `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest <file>`로 실행합니다(J21). 의도된 기준선 실패 36건이 있으므로, 새 실패인지는 `BASE`와 비교해 판정합니다.
- C5: 과거 `docs/superpowers/**`는 고치지 않습니다.
- 키와 순서(J1): `arc_scouter, arc_architect, arc_planner, arc_implementer, arc_tester, arc_reviewer`. 런타임 순서는 `orchestrator, scouter, architect, planner, implementer, tester, reviewer`입니다.
- Architect의 model·effort·bridge 인자·도구는 같은 플랫폼의 `arc_planner` 값과 같습니다(J2, J4). 도구는 `Read, Grep, Glob`, 제한 시간은 20분입니다.
- `plannerLedger`, `planner-call`, `planner-*` evidence kind, `runtime.planner-call`, `schema.mjs`는 그대로 둡니다(J5).
- 커밋 메시지는 `type(scope): 한국어 설명` 형식입니다.

## Review Focus

1. **5프로필 standalone 설치의 업그레이드:** `arc-architect`만 없는 기존 설치가 업그레이드에 성공하고 프로필이 생겨야 합니다. 테스트는 T1 `upgrade-state.test.mjs`에 둡니다(J33).
2. **5역할 composite marker와 v3 routing config의 업그레이드:** 업그레이드는 성공해야 하고, v4 config(키 6개)인데 marker에 `arc_architect`가 빠졌으면 거부해야 합니다. 테스트는 T1 `role-routing-install.test.mjs`에 둡니다.
3. **v4 모델 파일 처리:** `arc_qa`가 든 v4 모델 파일은 계속 거부합니다. `arc_architect`가 이미 손으로 들어간 v4 이하 파일은 덮어쓰지 않습니다. 테스트는 T1 `models.test.mjs`와 `role-routing-config.test.mjs`에 둡니다.
4. **역할과 stage 종류의 결속:** architect를 plan stage에, planner를 spec stage에 배정하면 hold합니다. 기존 Bounded 이유 문구는 그대로 둡니다. SubagentStart 관찰 후보에 architect가 들어갑니다. 테스트는 T2 `runtime-evaluate.test.mjs`와 `runtime-codex.test.mjs`에 둡니다.
5. **설치된 Python 스크립트:** v5 `models.toml`을 읽고 v4 파일을 정규화해야 합니다(J32). 테스트는 T1 `tests/test_codex_models.py`와 `tests/test_claude_payload.py`에 둡니다.

---

## 파일 구조와 변경 표기

| 파일·계약 | 표기 | task |
|---|---|---|
| `lib/models/config.mjs` | 변경 | T1 |
| `lib/models/profiles.mjs` | 변경(`arc_architect` 도구) | T1 |
| `{claude,codex,gemini,grok}/skill/models.toml` | 변경 | T1 |
| `claude/skill/scripts/model_config.py`, `codex/skill/scripts/model_config.py`, `codex/skill/scripts/apply-models.py` | 변경(J32) | T1 |
| `lib/runtime/role-routing-config.mjs`, `role-bridge-args.mjs`, `role-dispatch-policy.mjs` | 변경 | T1 |
| `lib/platforms/formats/{markdown,toml,gemini-markdown,grok-markdown}.mjs` | 변경(정규식) | T1 |
| `lib/installer/targets.mjs:12`, `manifest.mjs:52` | 변경(역할 목록) | T1 |
| `lib/installer/role-routing.mjs` | 변경(marker 직전 inventory) | T1 |
| `lib/installer/upgrade-state.mjs` | 변경(J33) | T1 |
| `lib/prompts/agent-fragments.json` | 변경(파트 2 조각만) | T1 |
| `lib/prompts/render.mjs` | 변경(EXPECTED, `:211`) | T1 |
| `{claude,gemini,grok}/agents/arc-architect.md`, `codex/agents/arc-architect.toml` | 신설 | T1(본문), T2(관리 블록) |
| `{claude,gemini,grok}/agents/arc-planner.md`, `codex/agents/arc-planner.toml` | 변경 | T1(머리말, 표식), T2(관리 블록) |
| `lib/tui/setup.mjs`, `lib/tui/diagram.mjs` | 변경 | T1 |
| `lib/policy/role-policy.json`, `render.mjs`, `placement.mjs` | 변경 | T2 |
| `lib/runtime/operations.mjs`, `evaluate.mjs`, `identity.mjs` | 변경 | T2 |
| `shared/skill/runtime/*.mjs`, `shared/skill/runtime/role-policy.json` | 변경(생성기) | T1, T2 |
| `{platform}/skill/references/{planning,coordination}.md` 관리 블록 | 변경(생성기) | T2 |
| `lib/watch/labels.mjs`, `model.mjs`, `render.mjs` | 변경 | T3 |
| `{claude,codex,gemini,grok}/skill/SKILL.md` | 변경 | T4 |
| `shared/skill/references/{planning,coordination,handoff,arc-visual-companion}-common.md` | 변경 | T4 |
| `{platform}/skill/references/{planning,coordination,handoff}.md` 본문 | 변경 | T4 |
| `{claude,gemini,grok}/skill/references/git-recovery.md` | 변경(`:31`) | T4 |
| `lib/installer/global-config.mjs` | 변경(S-NEW) | T4 |
| `gemini/GEMINI.md`, `gemini/instructions.md`, `grok/AGENTS.md`, `grok/instructions.md` | 변경(S-NEW) | T4 |
| `README.md` | 변경 | T4 |
| `MANIFEST.sha256` | 변경(생성기) | T1–T4 각각 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(생성기) | T1, T2, T4 각각(T3은 차이 0건 확인) |
| `lib/models/static-catalog.mjs` | 변경 없음 | `ROUTING_ROLES`를 가져다 씀(`:2,:35`) |
| `lib/runtime/role-routing.mjs` | 변경 없음 | `ROUTING_ROLES`를 가져다 씀 |
| `lib/installer/preset.mjs`, `uninstall.mjs`, `plan.mjs`, `legacy-profiles.mjs`, `lib/management/{operations,status}.mjs` | 변경 없음 | `target.profileNames`·버전 상수를 쓰는 일반 코드 |
| `lib/runtime/schema.mjs`, `cooperative*.mjs`, `target-preparation.mjs`, `bootstrap.mjs`, `capabilities.mjs`, `role-bridge.mjs`, `adapters/*`, `platform-registry.mjs` | 변경 없음 | J5, J19 |
| 나머지 역할 프로필(scouter, implementer, tester, reviewer × 4) | 변경 없음 | 표식과 규칙 본문 불변 |
| `shared/skill/references/verification-common.md`, `codex/skill/references/git-recovery.md`, 그 외 references | 변경 없음 | spec §10 |
| `tests/fixtures/models-{claude,codex}-v1.toml` | 변경 없음 | 과거 입력 fixture |
| `scripts/check-installer-parity.mjs`, `tests/installer-parity.json`, `package.json` | 변경 없음 | spec §10 |
| 과거 `docs/superpowers/**`, 사용자 홈 | 변경 없음 | C5, U6 |

## 테스트 파일 배정(spec §8.13을 대체, grep 근거)

**근거:**
- 1차 grep: `arc_planner|'planner'|"planner"|Planner|ROLES|ROUTING_ROLES`, `tests/` 아래 74개 파일
- 보조 grep: `agents/arc-|contract begin|arc-planner|five`. 1차에 없는 inventory·layout 테스트를 찾았습니다.
- 각 파일을 소유 task 하나에 배정했습니다.
- "변경 없음"으로 적은 파일은 그 task의 실행 목록에 들어가며, 그대로 통과해야 합니다.

**T1 소유**
- fixture
  - `tests/node/fixtures/bridge-args-golden.json`: 변경
  - `tests/node/fixtures/bridge-args-golden.mjs`: 변경(`:13` readRoles에 `arc_architect`)
  - `tests/node/fixtures/installed-layout-golden.json`: 변경(생성기, arc-architect 경로). 재생성은 T1·T2·T4가 각자 합니다.
  - `tests/node/role-fixtures.mjs`: 변경(`:135` 역할 목록)
  - `tests/node/fixtures/install-mode.mjs`: 변경 없음. v2 5역할 입력이라 정규화 대상이고, 직전 버전 fixture로 그대로 씁니다.
  - `tests/node/fixtures/legacy-composite.mjs`: 변경 없음
  - `tests/fixtures/models-{claude,codex}-v1.toml`: 변경 없음
- 모델·플랫폼
  - 변경: `models`, `model-catalog`(`:214`), `preset`, `platform-registry`, `plan`, `profile-render`(`:8`), `tool-access`(`:40`), `agent-fragments`, `test-scope-contract`
  - 변경 없음: `derive-install-plan`(ROLES를 가져다 씀), `parity-check`(parity ledger와 짝이며 spec §10)
- 라우팅·bridge
  - 변경: `role-routing-config`, `role-routing-dispatch`, `role-routing-install`, `role-bridge-args`, `role-dispatch-policy`(보조), `composite-instructions`(`:118`), `gemini-platform`, `grok-platform`
  - 실행 확인: `role-routing-anchor`, `role-routing-publish`, `role-bridge-run`, `role-bridge-resume`, `role-bridge-support`, `role-observe`, `dispatch-lease-v2`, `gemini-bridge`, `grok-bridge`, `gemini-composite`, `grok-composite`
  - 변경 없음 기대: `anchor-migration`, `capability-surfaces`, `host-gemini-grok`, `composite-live`(ROUTING_ROLES를 가져다 쓰거나 arc_planner를 표본으로 씀)
  - 변경(v2, PJ25, 기대값만): `anchor-flip`, `hardcoding-residual`, `gemini-composite`, `grok-composite`. 라우팅 v3·5역할 고정값을 v4·6역할로 바꿉니다.
- TUI
  - 변경: `tui-setup`, `tui-app`, `tui-app-pty`(`:127`), `tui-render`, `tui-custom-preset`
- 설치·업그레이드
  - 변경: `install-mode-n-platform`, `upgrade-harness`(`:119,:130,:135`), `upgrade-reapply`, `upgrade-state`(보조, J33), `management-operations`, `management-status`
  - 실행 확인: `install-mode-review-followup`, `install-mode-switch`, `installed-layout-golden`(test 파일은 바꾸지 않음)
  - 변경(v2, PJ25, 기대값만): `install-mode-publication`(composite 프로필 목록에 라우팅 Architect 경로), `install-mode-models-upgrade`(6프로필, 모델 v5), `grok-install`(기본 models.toml v5), `targets`(프로필 목록 6개)
  - fixture `tests/node/fixtures/install-mode.mjs`: v2 5역할 입력은 유지하고 현행 6역할 게시 입력·설치 기대 목록을 분리(T1 hold 4 승인, test fixture만)
- 보조 실행 확인(변경 없음 기대, 경로를 golden이나 ROLES에서 얻음): `all-targets`, `consumer`, `install`, `install-mode`, `install-mode-uninstall`, `uninstall`, `manifest`, `legacy-profile-cleanup`, `transaction`, `upgrade-snapshot-scope`, `gemini-install`, `role-dispatch-store`, `role-bridge-observe-wait`, `role-supervisor-descendants`, `grok-capability-evidence`, `tool-access-scratch`
  - 이 중 다른 이유로 실패하는 파일이 있으면 Implementer는 수정하기 전에 Orchestrator에 보고합니다.
  - `install-mode`의 `isOwnedStandaloneProfile ... contract-less bytes` 1건은 T1 임시 Architect 소유권 표식 때문에 T1 수락 시점에 실패로 남는 것을 허용합니다. T2에서 해소합니다(PJ25).
- Python
  - 변경: `tests/test_codex_models.py`, `tests/qa_model_cases.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py`
  - 실행 확인: `tests/test_token_usage.py`

**T2 소유**
- 변경: `role-policy`(`:57,:99,:143`), `runtime-evaluate`(`:14`, 결속 테스트), `runtime-codex`, `runtime-claude`(`:19`), `runtime-cooperative`, `tests/test_arc_policy.py`
- 실행 확인: `runtime-assignment`, `runtime-assets`, `runtime-store`, `runtime-target-preparation`, `installed-layout-golden`, `install-mode`(v2: 임시 표식 제거 후 `contract-less bytes` 테스트 통과, PJ25)
- `test-scope-contract`는 T1 소유입니다. T2는 그 파일의 `:317` 정책 역할 목록에 architect를 추가합니다.

**T3 소유**
- 변경: `watch-labels`, `watch-render`(`:204`), `watch-watcher`(`:778,:784`)
- 실행 확인: `watch-cli`, `watch-dispatch`, `watch-normalize-codex`, `watch-policy`, `installed-layout-golden`

**T4 소유**
- 변경: `global-config`, `rule-pins`(test 파일), `tests/node/fixtures/instruction-contracts.json`
- 실행 확인: `instruction-language`, `installed-layout-golden`

**겹침(최종 검증에서 재확인)**
- `tests/node/fixtures/rule-pins.json`
  - T1은 `"doc": "agent:*"` 항목을 고치고 RP-824부터 추가합니다.
  - T2는 정책 블록 문구를 고정한 항목을 고치고 이어서 추가합니다.
  - T4는 스킬·전역 지침 항목을 고치고 이어서 추가합니다(`:594`, `:666` 등).
- `tests/node/rule-pins.test.mjs`: 소유는 T4입니다. T1이 doc 매핑에 `agent:architect`를 추가해야 하면 T1도 고칩니다.
- `tests/node/test-scope-contract.test.mjs`: T1은 `:26`, `:293`을 고치고, T2는 `:317`을 고칩니다.
- `tests/node/fixtures/installed-layout-golden.json`: T1, T2, T4가 각자 재생성합니다.

---

### Task T1: 6역할 키, Architect 프로필, 설치 inventory, TUI

**목표:** 역할 집합을 6개로 늘립니다(spec O-2 묶음 (a)+(c)).
- 직전 버전 모델·라우팅·marker·standalone 설치를 받아들입니다.
- Architect·Planner 프로필 본문(조각)을 나눕니다.
- TUI를 3+3으로 그립니다.

**한 task로 묶는 이유(PJ1):** 프로필 집합을 6개 모듈이 각자 계산합니다.
- `profiles.mjs:105`(모델 ROLES), `targets.mjs:12`, `manifest.mjs:52,56`, `prompts/render.mjs:211`, `validateAgentTemplates`의 크기 비교(`render.mjs:236`), `role-routing.mjs:66,125`(exact marker)
- TUI는 ROLES를 바로 씁니다(`setup.mjs:141,175`).
- 어느 하나만 바꾸면 설치, 렌더링, marker 검사가 깨집니다.

**AC:** AC2-01, AC2-02, AC2-03, AC2-04, AC2-07(조각 부분), AC2-09, AC2-10(TUI), AC2-11

**선행:** plan 1 전체 수락(`BASE`)

**Files:**
- Modify: 위 표의 T1 행 전체
- Create: `claude/agents/arc-architect.md`, `codex/agents/arc-architect.toml`, `gemini/agents/arc-architect.md`, `grok/agents/arc-architect.md`
- Test: 위 "T1 소유" 목록

**Interfaces:**
- Produces
  - `ROLES`(6개)와 `MODEL_SCHEMA_VERSION = 5`(`lib/models/config.mjs`)
  - `ROUTING_ROLES`(6개)와 `ROUTING_CONFIG_VERSION = 4`(`lib/runtime/role-routing-config.mjs`)
  - 프로필 파일 `arc-architect.{md,toml}` 4개. 이 단계에서는 관리 블록이 없고 T2에서 생깁니다.
  - 조각 ID `architect.target-evidence`, `architect.workflow-contract`, `architect.visual-question`, `drafting.exploration-budget`
  - RP-824–RP-830(아래 Step 1)
- Consumes: plan 1의 `pinText`, `fragmentText`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `tests/node/models.test.mjs`
    - `:13` `roles`를 6키로 바꿉니다.
    - test `pre-v5 model configs gain arc_architect copied from arc_planner`: v1 fixture(`tests/fixtures/models-claude-v1.toml`, codex v1), v2 `custom`, v3, v4 입력마다 `result.version===5`, `deepEqual(result.roles.arc_architect, result.roles.arc_planner)`
    - test `pre-v5 input keeps an existing arc_architect`: v4 입력에 다른 값의 `arc_architect`를 넣으면 그 값이 유지됩니다.
    - test `v5 model config requires arc_architect`: v5에서 키를 빼면 `/roles must contain exactly/`로 throw합니다.
    - test `arc_qa stays rejected from version 4`: v4는 `/version 4 must not contain arc_qa/`, v5는 `/version 5 must not contain arc_qa/`
    - test `default models.toml files copy arc_planner into arc_architect`(AC2-03): 4개 플랫폼 원문이 `/^version = 5$/m`이고, 로드한 값에서 `arc_architect`가 `arc_planner`와 같습니다.
  - `tests/node/role-routing-config.test.mjs`
    - test `v1–v3 routing configs copy arc_planner route into arc_architect`: `deepEqual(roles.arc_architect, roles.arc_planner)`
    - test `v4 routing config requires arc_architect`: throw `Invalid role routing configuration`
    - test `serialize writes version 4 with six roles`
    - test `v3 routing config with arc_qa stays rejected`
  - `tests/node/role-bridge-args.test.mjs`: test `arc_architect bridge args equal arc_planner per platform`(4개 플랫폼). golden fixture 두 파일을 갱신합니다.
  - `tests/node/role-dispatch-policy.test.mjs`: `ROLE_TIMEOUT_MINUTES.arc_architect===20`
  - `tests/node/tool-access.test.mjs:40`: `['arc_architect', {}, false]` 행을 추가합니다.
  - `tests/node/profile-render.test.mjs:8`: roles에 `architect`를 추가합니다. arc-architect 렌더링 결과의 frontmatter name은 `arc-architect`, description은 spec J22 값이고, model·effort는 같은 플랫폼 arc-planner와 같습니다.
  - `tests/node/fixtures/rule-pins.json`(C3-a, C3-b)
    - 추가: RP-824 결정 기록 문장(`## 결정 기록`이 들어간 문장 전체, `agent:architect`), RP-825 `Draft only designs, start summaries and specs for Orchestrator.`(`agent:architect`), RP-826 `NEVER draft a plan; a fresh Planner drafts every plan after the spec is saved and reviewed, or after Bounded design approval.`(`agent:architect`), RP-827 `Architect owns design/spec drafts; Planner owns plan drafts;`(`agent:scouter`), RP-828 `Draft only plans for Orchestrator.`(`agent:planner`), RP-829 `Bounded plan drafting requires the approved design`이 들어간 Architectural 문장 전체(`agent:planner`), RP-830 `not a call-count limit for Architect or Planner`(drafting 조각, `agent:architect`·`agent:planner` 양쪽 렌더링 확인)
    - 기존 `"doc": "agent:planner"` 항목: 문장이 Architect로 옮겨가면 doc을 `agent:architect`로 바꿉니다. 문장이 바뀌면 text를 갱신합니다. 문장이 삭제되면 그 RP를 지웁니다.
    - `agent:architect` doc 값이 검증기에 없으면 `rule-pins.test.mjs`의 doc 대상 매핑에 추가합니다.
  - `tests/node/agent-fragments.test.mjs`(AC2-07, 4개 플랫폼). 단언 문구는 모두 `pinText`·`fragmentText`로 참조합니다.
    - test `Architect profile carries design, start summary, spec and decision record rules`: RP-824–RP-826과 visual-question 조각 문구가 있고, `planner.task-shape`, `planner.commit-boundary`, `planner.final-plan-recheck` 조각 문구가 0회입니다.
    - test `Planner profile carries plan rules only`: RP-828–RP-829와 위 planner 조각 문구가 있고, RP-824–RP-826과 visual-question 조각 문구가 0회입니다.
    - test `scouter boundary names Architect and Planner owners`: RP-827
  - `tests/node/test-scope-contract.test.mjs`: `:26` profileRoles에 `architect`를 추가합니다. architect 프로필은 `plannerFinalPlanRecheckSentence`를 0회 포함합니다.
  - TUI
    - `tests/node/tui-render.test.mjs`
      - test `full diagram draws three over three`: 첫 행에 `Scouter`, `Architect`, `Planner` 박스 상단이 있고, 9행(index 8)에 `Implementer`, `Tester`, `Reviewer` 박스 상단이 있습니다.
      - test `compact diagram lists six roles`: 처음 6행이 ROLES 순서의 표시 이름으로 시작합니다.
    - `tests/node/tui-setup.test.mjs`
      - `roleDisplayName('arc_architect')==='Architect'`
      - full 모드에서 `selected=1`이면 행 0, `selected=3`이면 행 8입니다(J28).
    - `tui-app`, `tui-custom-preset`, `tui-app-pty:127`: 이름 목록에 `Architect`를 추가합니다.
  - 설치·업그레이드
    - `tests/node/role-routing-install.test.mjs`
      - test `composite upgrade accepts a five-role marker from a v3 routing config`
        - fixture: 현재 설치기로 설치한 뒤 active routing config에서 `arc_architect`를 지우고 `version:3`으로 다시 씁니다. marker의 `profiles.arc_architect`를 지우고 `configHash`를 다시 계산합니다. arc-architect 프로필 파일은 삭제합니다.
        - 단언: 업그레이드가 성공하고, arc-architect 프로필이 존재하며, marker profiles에 `arc_architect`가 있습니다.
      - test `composite marker missing arc_architect under a v4 routing config is rejected`: `/does not match configuration|Marker mismatch/`
    - `tests/node/upgrade-state.test.mjs`
      - test `standalone upgrade accepts five installed profiles`: arc-architect만 없으면 통과합니다.
      - test `standalone upgrade still rejects another missing profile`: arc-planner가 없으면 `/Incomplete ARC installation: missing profile/`
    - `tests/node/upgrade-harness.test.mjs`: `:130` `/^version = 5$/m`, `:119,:135` modelRoles를 6키로 바꿉니다.
    - 그 외 `install-mode-n-platform`, `management-*`, `upgrade-reapply`, `plan`, `preset`, `platform-registry`, `model-catalog:214`, `composite-instructions:118`, `gemini-platform`, `grok-platform`, `role-routing-dispatch`, `role-fixtures.mjs:135`: 6역할과 arc-architect 경로를 반영합니다.
  - Python
    - `tests/test_codex_models.py`, `tests/test_claude_payload.py`: v5 6역할 수용, v1–v4의 `arc_architect` 복사, v5 키 누락 거부, "six ARC roles" 문구
    - `qa_model_cases.py`, `test_harness_contract.py`: 6역할 목록 반영. `test_harness_contract.py`의 J32(하네스 3차 spec) 보호 범위 밖에 새 pin 문구를 넣지 않습니다.

- [ ] **Step 2: 실패 확인**
  - Run: `node --test tests/node/models.test.mjs tests/node/role-routing-config.test.mjs tests/node/role-bridge-args.test.mjs tests/node/agent-fragments.test.mjs tests/node/tui-render.test.mjs tests/node/role-routing-install.test.mjs tests/node/upgrade-state.test.mjs tests/node/rule-pins.test.mjs`
  - Expected: 새 테스트가 FAIL합니다(`arc_architect` 없음, `version = 4`, 프로필 없음, RP-824 미렌더링).

- [ ] **Step 3: 모델 키와 스키마 구현(`lib/models/config.mjs`)**
  - `ROLES`를 6키로 바꾸고 `MODEL_SCHEMA_VERSION = 5`로 올립니다.
  - `platformOf`와 `readModelFileVersion`의 허용 목록에 4를 추가합니다. 메시지는 `Expected integer schema version 1, 2, 3, 4 or 5; reinstall or update models.toml`입니다.
  - `normalizeLegacyRoles`의 arc_qa 검사를 `config.version >= 4`로 바꾸고, 메시지는 `` `version ${config.version} must not contain ${legacy}` ``로 합니다(PJ4).
  - 새 `function addArchitectRole(config: object): object`
    - 조건: `config.version < MODEL_SCHEMA_VERSION`
    - `roles`·`custom`이 객체이고 `arc_architect`가 없으며 `arc_planner`가 있으면 `structuredClone(arc_planner)`를 넣습니다.
    - v1·v2의 preset 표도 통째로 복사합니다.
    - 역할 표는 ROLES 순서로 다시 만듭니다(PJ5).
    - `validateModelConfig`에서 `normalizeLegacyRoles` 바로 다음에 호출합니다.
  - `lib/models/profiles.mjs`: `arc_architect: ['Read', 'Grep', 'Glob']`를 `arc_planner` 앞에 둡니다.
  - `{claude,codex,gemini,grok}/skill/models.toml`
    - `version = 5`로 바꿉니다.
    - `[roles.arc_scouter]` 다음에 `[roles.arc_architect]`를 넣고, 같은 파일의 `arc_planner` model·effort 값을 그대로 씁니다.
  - Python(J32)
    - `claude/skill/scripts/model_config.py`와 `codex/skill/scripts/model_config.py`
      - `ROLE_FILES` 튜플에 `'architect'`를 scouter 다음에 넣습니다. claude의 tools 맵에는 `'architect': ['Read','Grep','Glob']`를 추가합니다.
      - `_MODEL_SCHEMA_VERSION = 5`, 허용 버전 `(1, 2, 3, 4, _MODEL_SCHEMA_VERSION)`
      - arc_qa 거부 조건은 `version >= 4`, 메시지는 `f"version {v} must not contain arc_qa"`입니다.
      - version < 5이면 JS와 같은 규칙으로 `arc_architect`를 복사합니다.
      - "five ARC roles"는 "six ARC roles"로, "update to version 4 role settings"는 "update to version 5 role settings"로 바꿉니다.
    - `codex/skill/scripts/apply-models.py`: "five agent profiles"를 "six agent profiles"로 바꿉니다.

- [ ] **Step 4: 라우팅과 bridge 구현**
  - `lib/runtime/role-routing-config.mjs`
    - `ROUTING_ROLES`를 6키로, `ROUTING_CONFIG_VERSION = 4`로 바꿉니다. 허용 버전은 `[1, 2, 3, ROUTING_CONFIG_VERSION]`입니다.
    - arc_qa 거부 조건을 `config.version >= 3`으로 바꿉니다(PJ4).
    - arc_qa 정규화 다음, exact 검사 전에 다음을 처리합니다: `config.version < ROUTING_CONFIG_VERSION`이고 `arc_architect`가 없으며 `arc_planner`가 있으면 `structuredClone(roles.arc_planner)`를 ROUTING_ROLES 순서로 넣습니다.
  - `lib/runtime/role-bridge-args.mjs`
    - `:9` ROLES를 6키로 바꿉니다.
    - 플랫폼별 표(`:14,:18,:23,:29`)에 `arc_architect`를 넣습니다. 값은 같은 표의 `arc_planner`와 같은 객체입니다.
  - `lib/runtime/role-dispatch-policy.mjs:44`: `arc_architect: 20`
  - `lib/platforms/formats/{markdown,toml,gemini-markdown,grok-markdown}.mjs`: 정규식을 `^arc_(scouter|architect|planner|implementer|tester|reviewer)$`로 바꿉니다.

- [ ] **Step 5: 설치 inventory와 marker 호환 구현**
  - `lib/installer/targets.mjs:12`, `lib/installer/manifest.mjs:52`: 역할 배열을 `['scouter','architect','planner','implementer','tester','reviewer']`로 바꿉니다.
  - `lib/installer/role-routing.mjs`(PJ6)
    - 새 `function lacksArchitectRole(bytes: Buffer): boolean`: JSON의 `roles`에 `arc_architect` 키가 없으면 true입니다.
    - `:66`: `previousFile.bytes`가 lacksArchitectRole이면 marker 기대 역할에서 `arc_architect`를 뺍니다.
    - `:124-126`: `activeFile.bytes`가 lacksArchitectRole이면 `expectedRoles`에서 `arc_architect`를 뺍니다. 이때 arc_architect의 `file.exists && !entry`는 계속 mismatch입니다.
    - v4 config에서는 제외하지 않으므로, marker에 항목이 빠지면 거부됩니다(J27).
  - `lib/installer/upgrade-state.mjs:29`(PJ7, J33)
    - `missing` 계산에서 `standaloneProfileFile(descriptor.runtime,'arc_architect')` 경로를 뺍니다. 직전 inventory로 보는 것입니다.
    - 나머지 누락 규칙(`:33-37`)은 그대로 둡니다.

- [ ] **Step 6: 조각과 프로필 구현(`lib/prompts/agent-fragments.json`, `lib/prompts/render.mjs`)**
  - 기존 문장은 글자 그대로 옮깁니다. 새 문장과 바뀌는 문장만 아래에 적었습니다.
  - `architect.target-evidence`
    - 기존 `planner.target-evidence`에서 첫 문장의 `spec/plan draft`를 `spec draft`로 바꿉니다.
    - "Architectural plan drafting requires …; NEVER draft a plan before or in parallel with the spec." 문장을 RP-826 문장으로 바꿉니다.
    - 나머지 문장은 그대로 둡니다.
  - `planner.target-evidence`
    - 첫 문장의 `spec/plan draft`를 `plan draft`로 바꿉니다.
    - `Initial design proposals and brainstorming MAY precede selection.`을 삭제합니다.
    - Architectural 문장을 다음으로 바꿉니다(RP-829): `Architectural plan drafting requires the saved, Orchestrator-reviewed spec's path, version and SHA-256; Bounded plan drafting requires the approved design; NEVER draft a plan before or in parallel with the spec, and NEVER draft designs, start summaries or specs.`
    - `; Bounded work has no spec stage`를 삭제합니다.
  - `architect.workflow-contract`: 기존 `planner.workflow-contract`의 bullet에서 만듭니다.
    - 첫 bullet: `Draft only designs, start summaries and specs for Orchestrator.`(RP-825) 이후 문장은 그대로 둡니다.
    - 두 번째 bullet(brief, visual-companion): 그대로 둡니다.
    - brainstorming bullet
      - `The same design Planner continues`를 `The same Architect continues`로 바꿉니다.
      - `continue as the spec Planner`를 `continue as the spec author`로 바꿉니다.
      - 끝에 다음 문장을 추가합니다(RP-824): ``Every Architectural spec includes a decision record section (`## 결정 기록` in Korean documents) covering user decisions and significant author judgments; each entry states the decision, the chosen option, rejected alternatives with reasons, and consequences. A Bounded short design needs no separate section because its Approaches part serves that purpose.``(PJ13)
    - 분류 bullet: `In spec and plan stages`를 `In the spec stage`로 바꿉니다.
    - skill bullet(`If a skill requires writing …`): 그대로 둡니다.
  - `planner.workflow-contract`
    - 첫 bullet: `Draft only plans for Orchestrator.`(RP-828) 이후는 그대로 둡니다.
    - 두 번째 bullet: `questions, decisions and visual-companion requests`를 `questions and decisions`로 바꿉니다.
    - brainstorming bullet은 삭제합니다.
    - 분류 bullet
      - `In spec and plan stages`를 `In the plan stage`로 바꿉니다.
      - `answered by the design or confirmed start summary`를 `answered by the reviewed spec, design or confirmed start summary`로 바꿉니다.
      - `absent from the design or confirmed start summary`를 `absent from the reviewed spec, design or confirmed start summary`로 바꿉니다.
      - `why the design review or start confirmation missed it`을 `why the design review, start confirmation or spec review missed it`으로 바꿉니다.
    - Architectural plan bullet, plan 반환 bullet, skill bullet: 그대로 둡니다.
  - `drafting.exploration-budget`
    - `planner.exploration-density`에서 `Use brief evidence first …` bullet, `Follow the brief's Read/Grep budget …` bullet, `Orchestrator MAY set a handback size limit in the brief.` bullet을 옮깁니다.
    - `not a Planner call-count limit`을 `not a call-count limit for Architect or Planner`로 바꿉니다(RP-830).
  - `planner.exploration-density`: `When the brief's depth is Bounded …` bullet만 남깁니다.
  - `architect.visual-question`: `planner.visual-question`의 ID만 바꿉니다. 그러면 `planner.visual-question`은 없어집니다.
  - `scouter.additional-boundaries`: `Planner owns design/spec/plan drafts;`를 RP-827 문구로 바꿉니다.
  - targets
    - Architect: Planner와 같은 common·플랫폼 incident 조각 다음에 `architect.target-evidence`, `architect.workflow-contract`, `drafting.exploration-budget`, `architect.visual-question`
    - Planner: `planner.target-evidence`, `planner.workflow-contract`, `drafting.exploration-budget`, `planner.exploration-density`, `planner.task-shape`, `planner.commit-boundary`, `planner.final-plan-recheck`
  - `lib/prompts/render.mjs`: EXPECTED에 Architect 경로 4개를 추가하고 Planner 4개를 갱신합니다. `:211` 배열에는 `'architect'`를 scouter 다음에 넣습니다.
  - 프로필 파일
    - arc-architect: arc-planner 사본에서 `name: arc-architect`, description(J22), 제목 `# Architect`, 표식 목록을 바꿉니다. 관리 블록은 넣지 않습니다(T2).
    - arc-planner: description을 `Draft implementation plans for Orchestrator`로 바꾸고 표식을 갱신합니다. 관리 블록은 그대로 둡니다.
    - Codex(`.toml`): 같은 필드 구조를 따르고, model·`model_reasoning_effort`는 arc-planner.toml 값을 그대로 씁니다.

- [ ] **Step 7: TUI 구현**
  - `lib/tui/setup.mjs:26`: `installRoleNames=['Scouter','Architect','Planner','Implementer','Tester','Reviewer']`. `:177`은 그대로 둡니다.
  - `lib/tui/diagram.mjs:63-67`
    - 하단을 `bus(center,right,[center,middle,right])`와 `...group([3,4,5],0,true)`로 바꿉니다.
    - 쓰지 않게 된 `indent`, `bottomLeft`, `bottomRight` 선언을 제거합니다(PJ20).

- [ ] **Step 8: 생성기**
  - Run: `node scripts/update-runtime-assets.mjs`, 그다음 `node scripts/update-manifest.mjs`
  - Expected: `shared/skill/runtime/{role-routing-config,role-bridge-args,role-dispatch-policy}.mjs`와 `MANIFEST.sha256`만 생성물로 바뀝니다.
  - Run: `node tests/node/fixtures/installed-layout.mjs --diff`
    - 기대 차이: arc-architect 설치 항목, arc-planner 내용, `models.toml`, Python 스크립트, runtime 사본. 다른 차이가 나오면 `--write` 전에 Orchestrator에 보고합니다.
    - 기대 차이뿐이면 `node tests/node/fixtures/installed-layout.mjs --write`를 실행합니다.

- [ ] **Step 9: 통과 확인**
  - Run(Node): `node --test tests/node/{models,model-catalog,preset,platform-registry,plan,profile-render,tool-access,agent-fragments,test-scope-contract,rule-pins,installed-layout-golden,derive-install-plan,parity-check,role-routing-config,role-routing-dispatch,role-routing-anchor,role-routing-publish,role-routing-install,role-bridge-args,role-bridge-run,role-bridge-resume,role-bridge-support,role-observe,role-dispatch-policy,dispatch-lease-v2,gemini-bridge,grok-bridge,gemini-composite,grok-composite,composite-instructions,composite-live,anchor-flip,anchor-migration,capability-surfaces,hardcoding-residual,host-gemini-grok,gemini-platform,grok-platform,tui-setup,tui-app,tui-app-pty,tui-render,tui-custom-preset,install-mode-n-platform,install-mode-publication,install-mode-review-followup,install-mode-switch,upgrade-harness,upgrade-reapply,upgrade-state,management-operations,management-status,all-targets,consumer,install,install-mode,install-mode-models-upgrade,install-mode-uninstall,uninstall,manifest,legacy-profile-cleanup,transaction,upgrade-snapshot-scope,gemini-install,grok-install,targets,role-dispatch-store,role-bridge-observe-wait,role-supervisor-descendants,grok-capability-evidence,tool-access-scratch}.test.mjs`
  - Run(Python): `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_codex_models.py tests/qa_model_cases.py tests/test_claude_payload.py tests/test_harness_contract.py tests/test_token_usage.py`
  - Run(확인 스크립트): `node scripts/update-runtime-assets.mjs --check && npm run check:manifest && npm run check:role-policy`
  - Expected: Node는 PASS합니다. Python 실패는 `BASE`와 같은 기준선 집합입니다. 세 확인 스크립트는 통과합니다. `check:role-policy`는 변경 없이 통과합니다(POLICY_TARGETS에는 아직 architect가 없음).

- [ ] **Step 10: Tester(task 모드) → 수락 → 커밋**
  - Tester 범위: Step 9 명령 전체와 Python 기준선 비교, golden `--diff` 0건
  - 증거: 명령별 결과, 새 실패 0건, 마지막 RP ID, `git diff --name-only BASE`가 T1 파일 목록과 일치
  - 커밋: `feat(roles): Architect 역할 키와 프로필 추가`

---

### Task T2: 정책, 런타임 역할, stage 결속

**목표:**
- role-policy를 7역할로 바꾸고 `role.architect-draft-only`를 추가합니다.
- Planner 규칙을 plan으로 좁힙니다.
- 런타임에 architect를 추가하고 spec·plan stage 결속을 겁니다.

**한 task로 묶는 이유(PJ2):**
- spec O-2 (b): 검증기가 역할 목록과 필수 규칙을 함께 검사합니다(`render.mjs:14,23`, `evaluate.mjs:27` `same(policy.runtime.roles,ROLES)`).
- `operations.mjs`에 architect·draft만 넣고 결속을 빼면, architect 배정이 `evaluate.mjs:87`의 planner 분기를 건너뛰어 stage 게이트 없이 허용됩니다.

**AC:** AC2-05, AC2-06, AC2-07(관리 블록), AC2-11

**선행:** T1 수락

**Files:**
- Modify: `lib/policy/role-policy.json`, `lib/policy/render.mjs`, `lib/policy/placement.mjs`, `lib/runtime/operations.mjs`, `lib/runtime/evaluate.mjs`, `lib/runtime/identity.mjs`
- Modify(v2, PJ25): T1 임시 Architect 소유권 표식 제거. `lib/models/profiles.mjs`의 `hasStandaloneOwnershipMarker` Architect 분기와 Architect 프로필 4개의 `ARC managed Architect profile` 줄을 지워, 소유권 판정을 정책 블록 시작줄 하나로 되돌립니다. 호출부 `lib/platforms/formats/{markdown,toml,gemini-markdown,grok-markdown}.mjs`는 함수를 그대로 쓰거나 T1 이전 검사로 되돌립니다.
- Generated: Architect 프로필 4개(새 블록), Planner 프로필 4개(블록), `{platform}/skill/references/coordination.md` 4개와 `planning.md` 4개(블록), `shared/skill/runtime/{operations,evaluate,identity}.mjs`, `shared/skill/runtime/role-policy.json`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Modify(v3, PJ26): `tests/node/plan.test.mjs`의 `renderingBaseline` 다이제스트 8개(값만). 관리 블록과 표식 제거로 렌더링 프로필이 바뀝니다. 생성기와 golden `--write` 뒤 최종 상태에서 갱신합니다.
- Modify(v4, PJ27, 기대값만): `tests/test_harness_contract.py`(`normal planner gate` → `normal drafting-role gate`, 치환 8), `tests/node/grok-platform.test.mjs`(정책 controls 항목 수 16 → 17), `tests/node/platform-registry.test.mjs`(T1 임시 Architect 표식 기대 → 정책 블록 시작줄)
- Test: T2 소유 목록, 정책 역할 목록 고정 단언(`review.*`는 J17-b에 따라 바꾸지 않음), rule-pins.json의 정책 항목

**Interfaces:**
- Consumes: T1의 arc-architect 프로필 파일(POLICY_TARGETS가 `ROLES.slice(1)`로 경로를 만듦)
- Produces
  - 런타임 `ROLES` 7개와 `ROLE_OPERATIONS.architect = ['read','draft']`
  - 규칙 ID `role.architect-draft-only`
  - hold 결과 `{ruleIds:['runtime.planner-call'], requiredEvidence:['planner-stage-role']}`
  - T1 다음 번호부터의 정책 RP

- [ ] **Step 1: 실패하는 테스트 작성**
  - `tests/node/fixtures/rule-pins.json`
    - 추가(T1 다음 번호부터): `role.architect-draft-only`의 첫 문장, 새 `role.planner-draft-only`의 첫 문장, `planning.planner-brief` 치환 결과 중 단언에 쓰는 문장들
    - 기존 RP 중 `role.planner-draft-only`, `planning.planner-brief`, 블록 문구를 고정한 항목의 text를 새 문구로 갱신합니다.
  - `tests/node/role-policy.test.mjs`
    - `:57` assignment 기대값: `'role.scouter-read-only'` 다음에 `'role.architect-draft-only'`, 그다음 `'role.planner-draft-only'`
    - `:143` audience에 `'architect'`
    - test `policy roles are seven in canonical order`
    - test `six-role policy is rejected`: `/expected seven known roles in canonical order/`
    - test `missing architect required rule is rejected`
    - test `architect contract block`(4개 플랫폼): 포함 `[role.architect-draft-only]`, `[scope.non-escalation]`, `[git.specialists-deny]`, `[external.explicit-user-authority]`, `[approval.run-mode]`. 불포함 `[review.`, `[role.planner-draft-only]`
    - test `planner draft rule is plan only`: planner 블록의 `[role.planner-draft-only]` 줄에 `design/brainstorming`과 `first spec`이 없고, 새 planner 첫 문장 RP가 있습니다. 문구는 `pinText`로 참조합니다. plan 1 helper를 import할 수 없으면 같은 의미의 지역 `pinText(id)`를 둡니다(PJ24).
  - `tests/test_arc_policy.py`: 7역할과 새 규칙을 반영합니다.
  - `tests/node/test-scope-contract.test.mjs:317`: roles에 `'architect'`를 scouter 다음에 넣습니다.
  - `tests/node/runtime-evaluate.test.mjs`
    - `:14` 표에 `['architect','draft','write']`
    - `plannerAssignment(kind, role='planner')`로 매개변수를 넓힙니다(`scope.roles=[role]`, `descriptor.role=role`).
    - test `architect binds spec stage`: Architectural, `('spec','architect')`이면 allow이고, 기록된 assignment의 `plannerStageId==='spec'`입니다.
    - test `planner on spec stage holds`: Architectural, `('spec','planner')`이면 hold, `ruleIds` `['runtime.planner-call']`, `requiredEvidence` `['planner-stage-role']`
    - test `architect on plan stage holds`: 같은 결과
    - 기존 `:176` Bounded spec 테스트의 이유 `Bounded depth has no spec stage`는 그대로 유지합니다.
  - `tests/node/runtime-codex.test.mjs`: test `SubagentStart lists pending architect assignment as stage candidate`. `stageCandidates[0].stageId`가 assignment의 `plannerStageId`입니다.
  - `tests/node/runtime-claude.test.mjs:19`: 표에 architect 행을 추가합니다.
  - `tests/node/runtime-cooperative.test.mjs`
    - test `actor role architect validates`
    - test `stored five-role state still validates`: 기존 fixture 상태를 그대로 쓰고 architect 항목은 없습니다(AC2-05).

- [ ] **Step 2: 실패 확인**
  - Run: `node --test tests/node/role-policy.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-codex.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/rule-pins.test.mjs`
  - Expected: FAIL. architect 역할과 규칙이 없습니다.

- [ ] **Step 3: 정책 원본(`lib/policy/role-policy.json`)**
  - roles: `scouter` 다음에 `{"id":"architect","description":"Return design, start summary and spec drafts to Orchestrator."}`를 넣습니다. planner description은 `Return plan drafts to Orchestrator.`입니다(J23).
  - `scope.non-escalation`, `git.specialists-deny`, `external.explicit-user-authority`, `approval.run-mode`의 roles에서 `"planner"` 앞에 `"architect"`를 넣습니다. 본문은 바꾸지 않습니다.
  - `role.planner-draft-only` 바로 앞에 새 규칙을 둡니다(PJ11).
    - `role.architect-draft-only`, roles `["architect"]`, effect `allow`, operations `["draft-response"]`, evidence `["prepared-target-evidence"]`, authority `orchestrator`, controls 4개 플랫폼 모두 `prompt`
    - text: `Return design/brainstorming drafts, start summaries and complete first spec drafts with dependencies, criteria, holds and verification needs in the response. During initial drafting and revisions, report progress only to Orchestrator: briefly state the stage, feedback being applied, actual blocker or next step, without draft prose or excerpts. Return the complete first draft and self-review for Orchestrator review; Orchestrator directly revises the same spec when needed. Raw responses may appear in app/tool surfaces; prompt policy cannot hide them. DO NOT save documents, implement, run checks, prepare targets, request user approval or decide acceptance. The first required document draft uses the verified source and selected target intent before target preparation. Require a verified prepared target before saving or handoff. Route decisions to Orchestrator.`
  - `role.planner-draft-only` text: `Return complete first plan drafts with dependencies, criteria, holds and verification needs in the response. During initial drafting and revisions, report progress only to Orchestrator: briefly state the stage, feedback being applied, actual blocker or next step, without draft prose or excerpts. Return the complete first draft and self-review for Orchestrator review; Orchestrator directly revises the same plan when needed. Raw responses may appear in app/tool surfaces; prompt policy cannot hide them. DO NOT save documents, implement, run checks, prepare targets, request user approval or decide acceptance. The first required document draft uses the verified source and selected target intent before target preparation. Require a verified prepared target before saving or handoff. Route decisions to Orchestrator.`
    - evidence는 그대로 둡니다(`approved-spec-before-dependent-plan` 포함, J8).
  - `review.*` roles는 바꾸지 않습니다(J17-b).
  - `planning.planner-brief` text 치환(ID 유지, PJ14)
    1. `Follow planning.md's Planner drafting preparation and review procedure` → `Follow planning.md's drafting preparation and review procedure for the drafting role (Architect or Planner)`
    2. `Before Planner dispatch` → `Before drafting-role dispatch`
    3. `Reuse the same Planner instance only within the design/brainstorming stage while its role, context and source remain valid, except that on the Architectural path that Planner continues as the spec Planner after start confirmation through a spec-stage delta brief; use a fresh Planner instance for each plan stage, and for an Architectural spec stage when that Planner is unavailable or its role, context or source is no longer valid, whose initial brief contains` → `Reuse the same Architect instance only within the design/brainstorming stage while its role, context and source remain valid, except that on the Architectural path that Architect continues as the spec author after start confirmation through a spec-stage delta brief; use a fresh Planner instance for each plan stage, reusing it only for a budget-hold delta within that stage, and a fresh Architect for an Architectural spec stage when that Architect is unavailable or its role, context or source is no longer valid; each fresh instance's initial brief contains`
    4. `Planner returns a complete proportional first draft and self-review.` → `The drafting role returns a complete proportional first draft and self-review.`
    5. `each Planner response is exactly one of` → `each Architect response is exactly one of`
    6. `Planner MAY return a short design` → `Architect MAY return a short design`
    7. `DO NOT invoke Planner only for reformatting` → `DO NOT invoke Architect or Planner only for reformatting`
    8. `under the normal Planner gate` → `under the normal drafting-role gate`
    9. `For Bounded work, obtain design approval before plan drafting.` → `For Bounded work, Architect drafts the short design; obtain design approval before a fresh Planner drafts any required plan.`
    10. `let the design Planner continue as the spec Planner (a fresh spec Planner when it is unavailable or invalid), then draft the plan with a fresh Planner, assigning the plan Planner only after` → `let the design Architect continue as the spec author (a fresh Architect when it is unavailable or invalid), then draft the plan with a fresh Planner, assigning the Planner only after`
    11. `based on Planner status` → `based on drafting-role status`
  - runtime.roles(`:693` 부근)에서 `"planner"` 앞에 `"architect"`를 넣습니다.

- [ ] **Step 4: 렌더러와 투영**
  - `lib/policy/render.mjs:7`: ROLES에 `'architect'`를 scouter 다음에 넣습니다.
  - `lib/policy/render.mjs:14` 메시지: `expected seven known roles in canonical order`
  - `lib/policy/render.mjs:23` 필수 규칙 표: `architect:'role.architect-draft-only'`를 추가합니다.
  - `lib/policy/placement.mjs:5` assignment: `'role.planner-draft-only'` 앞에 `'role.architect-draft-only'`를 넣습니다.

- [ ] **Step 5: 런타임**
  - `lib/runtime/operations.mjs`: ROLES를 `['orchestrator','scouter','architect','planner','implementer','tester','reviewer']`로 바꾸고, `ROLE_OPERATIONS.architect=['read','draft']`를 추가합니다.
  - `lib/runtime/evaluate.mjs`
    - `:87`: `if(d.role==='planner'||d.role==='architect'){`
    - `:91`의 Bounded spec 검사 바로 다음에 추가합니다(PJ9): `if((d.role==='architect')!==(stage.document.kind==='spec'))return result('hold','runtime.planner-call','Architect binds only spec stages and Planner only plan stages',['planner-stage-role']);`
    - `:101`: `...((d.role==='planner'||d.role==='architect')?{plannerStageId:d.plannerCall.stageId}:{})`
  - `lib/runtime/identity.mjs:44`: `a.role==='planner'||a.role==='architect'`

- [ ] **Step 6: 생성기**
  - Run: `npm run update:role-policy`, `node scripts/update-runtime-assets.mjs`, `node scripts/update-manifest.mjs`
  - Run: `node tests/node/fixtures/installed-layout.mjs --diff`. 기대 차이는 Architect·Planner 프로필 블록, 4개 플랫폼의 `coordination.md`·`planning.md` 블록, `shared/skill/runtime/*`입니다. 그 밖의 차이가 있으면 `--write` 전에 보고하고, 없으면 `--write`를 실행합니다.
  - Expected: `git diff --name-only`가 Files 목록과 정확히 같습니다. SKILL.md, handoff, handoff-prep, commit, verification, 나머지 역할 프로필의 블록 바이트는 바뀌지 않습니다(AC2-06).

- [ ] **Step 7: 통과 확인**
  - Run: `node --test tests/node/{role-policy,runtime-evaluate,runtime-codex,runtime-claude,runtime-cooperative,runtime-assignment,runtime-assets,runtime-store,runtime-target-preparation,test-scope-contract,agent-fragments,profile-render,rule-pins,installed-layout-golden,plan,install-mode}.test.mjs`(v3: `plan`, `install-mode` 추가, PJ26)
  - Run: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_arc_policy.py tests/test_harness_contract.py`
  - Run: `node scripts/update-runtime-assets.mjs --check && npm run check:manifest && npm run check:role-policy`
  - Expected: PASS. Python 실패는 `BASE` 기준선 집합과 같습니다.

- [ ] **Step 8: Tester(task 모드) → 수락 → 커밋**
  - Tester 범위: Step 7 명령과 Step 6의 diff 목록 대조, 마지막 RP ID
  - 커밋: `feat(policy): Architect 정책과 런타임 stage 결속 추가`

---

### Task T3: watch Architect 라벨

**목표:** watch가 `arc-architect`, `arc_routing_architect` 이름을 architect로 인식하고 `ARCHITECT` 배지를 표시합니다.

**AC:** AC2-01(watch 목록), AC2-10(watch)

**선행:** T1(역할 순서 확정). 논리 의존은 그것뿐이고, 이후 순서는 MANIFEST 직렬화 때문에 T2 다음에 둡니다.

**Files:**
- Modify: `lib/watch/labels.mjs:6`, `lib/watch/model.mjs:8,40`, `lib/watch/render.mjs:11,15`, `MANIFEST.sha256`
- Test: `tests/node/watch-labels.test.mjs`, `watch-render.test.mjs`, `watch-watcher.test.mjs`

**Interfaces:**
- Produces: `ROLE_NAMES = ['scouter','architect','planner','implementer','tester','reviewer']`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `watch-labels.test.mjs`: `arc-architect`, `arc_architect`, `arc-routing-architect`가 모두 `'architect'`로 인식됩니다.
  - `watch-render.test.mjs:204`: `arcRoles`에 `['architect','ARCHITECT','1;38;5;231;48;5;30']`를 추가합니다.
  - `watch-watcher.test.mjs:778,784`: 목록에 architect와 `ARCHITECT`를 추가합니다.
- [ ] **Step 2: 실패 확인**
  - Run: `node --test tests/node/watch-labels.test.mjs tests/node/watch-render.test.mjs tests/node/watch-watcher.test.mjs`
  - Expected: FAIL
- [ ] **Step 3: 구현**
  - `labels.mjs:6` 정규식: `(scouter|architect|planner|implementer|tester|reviewer|qa)`
  - `model.mjs:8` ROLE_NAMES를 6개로 바꾸고, `:40` JSDoc 유니온에 `'architect'`를 추가합니다.
  - `render.mjs`
    - roleLabels에 `['architect','ARCHITECT']`를 추가합니다.
    - roleBadgeColors에 `['architect','1;38;5;231;48;5;30']`을 추가합니다. 배경 30은 기존 117, 98, 214, 228, 161, 255와 겹치지 않습니다(J30, PJ10).
- [ ] **Step 4: 생성기**
  - Run: `node scripts/update-manifest.mjs`. `lib/watch`가 manifest 대상이 아니면 변화가 없습니다.
  - Run: `node tests/node/fixtures/installed-layout.mjs --diff`. 차이 0건이어야 합니다. 차이가 있으면 `--write`로 고치지 않고 Orchestrator에 보고합니다.
- [ ] **Step 5: 통과 확인**
  - Run: `node --test tests/node/{watch-labels,watch-render,watch-watcher,watch-cli,watch-dispatch,watch-normalize-codex,watch-policy,installed-layout-golden}.test.mjs && npm run check:manifest`
  - Expected: PASS
- [ ] **Step 6: Tester(task 모드) → 수락 → 커밋**
  - 커밋: `feat(watch): Architect 라벨과 색 추가`

---

### Task T4: 스킬 문서, 전역 지침, 플랫폼 지침, README

**목표:** 모든 지침 문서에서 설계·명세의 첫 초안 작성자를 Architect로, 계획의 첫 초안 작성자를 Planner로 바꿉니다(P1–P6). 전역 문장을 S-NEW로 통일합니다.

**AC:** AC2-08, AC2-11

**선행:** T2(planning.md·coordination.md 관리 블록이 먼저 확정되어야 본문만 고칠 수 있음)

**Files:**
- Modify: 표의 T4 행 전체, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`(생성기)
- Modify(v5, PJ28): `lib/policy/role-policy.json`의 `role.orchestrator-boundary` 첫 문장만 spec v4 문구로 바꿉니다. 생성물은 `npm run update:role-policy`와 `node scripts/update-runtime-assets.mjs`로 갱신합니다(SKILL.md 등 관리 블록, `shared/skill/runtime/role-policy.json`). 이 변경으로 깨지는 기대값만 갱신합니다: `tests/node/plan.test.mjs` 렌더링 다이제스트(값만), 이 문구를 고정한 rule-pins 항목, `tests/test_arc_policy.py`·`tests/test_harness_contract.py`·`tests/node/role-policy.test.mjs`의 해당 단언.
- Test: `tests/node/global-config.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/fixtures/rule-pins.json`(스킬·전역 항목), `tests/node/fixtures/instruction-contracts.json`

**Interfaces:**
- Consumes
  - T2의 규칙 문구(`planning.planner-brief` 치환 결과). 문서 본문의 표현을 이것과 맞춥니다.
  - T1의 조각 ID(`architect.*`). 문서가 조각 이름을 언급하는 곳에서 씁니다.
- Produces: T2 다음 번호부터의 S-NEW·SKILL.md role gate RP

- [ ] **Step 1: 실패하는 테스트 작성**
  - `rule-pins.json`
    - 추가(T2 다음 번호부터): S-NEW 문장, SKILL.md role gate 새 문구
    - 기존 SKILL.md role gate(`:594`), 전역 문장(`:666`), planning·coordination 본문 항목(`:2384–2412`, `:2812–2915` 등)을 새 문구로 바꿉니다. 기존 문장이 다른 RP의 일부로 남아 있으면 그 RP도 갱신합니다.
  - `tests/node/global-config.test.mjs`
    - test `global block uses S-NEW`: 렌더링된 관리 블록에 `pinText(S-NEW RP)`가 그대로 있고, 바로 뒤에 ` Orchestrator reviews and directly revises`가 이어집니다.
    - test `platform instruction files share S-NEW`: `gemini/GEMINI.md`, `gemini/instructions.md`, `grok/AGENTS.md`, `grok/instructions.md` 각각에 S-NEW가 1회 있고, 기존 문장 `authored only by the Planner; route drafting skills to the Planner`은 0회입니다. 기존 문장은 pin에서 사라지므로 리터럴 단언을 써도 됩니다.
    - test `no instruction surface names Planner as design or spec author`
      - 대상: `{claude,codex,gemini,grok}/skill/SKILL.md`, `{claude,codex,gemini,grok}/skill/references/*.md`, `shared/skill/references/*.md`, 위 4개 지침 파일, `README.md`
      - 패턴 `/design Planner|spec Planner|Only Planner authors design|Planner owns design|authored only by the Planner/`가 0건이어야 합니다. 짧은 패턴이라 C3-a에 걸리지 않습니다.
- [ ] **Step 2: 실패 확인**
  - Run: `node --test tests/node/global-config.test.mjs tests/node/rule-pins.test.mjs`
  - Expected: FAIL
- [ ] **Step 3: 구현(본문만 고치고 관리 블록은 건드리지 않음)**
  - `lib/installer/global-config.mjs:44`: 첫 문장을 S-NEW로 바꿉니다.
  - 지침 파일 4개: 같은 위치의 기존 문장을 S-NEW로 바꿉니다(J31).
  - `{platform}/skill/SKILL.md` 4개: role gate를 `Only Architect authors design/brainstorming drafts and first complete spec drafts; only Planner authors first complete plan drafts`로 바꿉니다. 역할 목록에 Architect를 넣고, 설계·명세는 Architect, 계획은 Planner로 라우팅하는 문구를 넣습니다.
  - `shared/skill/references/planning-common.md`
    - P1–P6 반영: "design Planner"는 "Architect", "spec Planner"는 "Architect(spec author)", 공통 절차는 "drafting role(Architect 또는 Planner)"으로 바꿉니다.
    - P4 재사용 규칙을 넣습니다.
    - "Architectural spec은 `## 결정 기록` 절을 포함한다" 요구와 J25 예외를 넣습니다.
  - `shared/skill/references/coordination-common.md`: 역할 목록과 소유를 바꿉니다.
  - `handoff-common.md:82`: `normal Architect/Planner/Implementer flow`
  - `arc-visual-companion-common.md:10,17`: Planner를 Architect로 바꿉니다.
  - 플랫폼별 `planning.md`, `coordination.md` 본문, `handoff.md:80`(`without Architect/Planner/Implementer`)
  - `{claude,gemini,grok}/skill/references/git-recovery.md:31`: `Scouter/Architect/Planner/Reviewer cannot execute commands`
  - `README.md`: 역할 목록에 Architect를 넣고, Planner 단독 작성 문구를 S-NEW와 같은 의미로 바꿉니다.
- [ ] **Step 4: 생성기**
  - Run: `npm run check:role-policy`(본문 수정이 블록을 건드리지 않았는지 확인, 변경 없음), 그다음 `node scripts/update-manifest.mjs`
  - (v5, PJ28) 정책 원본 변경 뒤에는 `npm run update:role-policy`, `node scripts/update-runtime-assets.mjs`를 먼저 실행합니다. golden 기대 차이에 관리 블록과 runtime `role-policy.json`이 추가됩니다.
  - Run: `node tests/node/fixtures/installed-layout.mjs --diff`. 기대 차이는 SKILL.md, references, 지침 파일, 전역 블록 중 golden에 들어 있는 것들입니다. 그 밖의 차이가 있으면 보고하고, 없으면 `--write`를 실행합니다.
- [ ] **Step 5: 통과 확인**
  - Run: `node --test tests/node/{global-config,rule-pins,instruction-language,composite-instructions,test-scope-contract,agent-fragments,installed-layout-golden,role-policy,plan,runtime-assets}.test.mjs`(v5: `role-policy`, `plan`, `runtime-assets` 추가)
  - Run: `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest tests/test_harness_contract.py tests/test_arc_policy.py`
  - Run: `node scripts/update-runtime-assets.mjs --check && npm run check:manifest && npm run check:role-policy`
  - 수동 triage: `rg -n "Planner" {claude,codex,gemini,grok}/skill shared/skill/references gemini/GEMINI.md gemini/instructions.md grok/AGENTS.md grok/instructions.md README.md lib/installer/global-config.mjs`
    - 남은 모든 줄이 plan 작성 주체이거나 내부 식별자(`plannerLedger`, `planner-call`)여야 합니다.
    - 같은 산출물에 작성자가 둘인 문구는 0건이어야 합니다(AC2-08).
  - Expected: PASS, triage 0건
- [ ] **Step 6: Tester(task 모드) → 수락 → 커밋**
  - Tester 범위: Step 5 명령과 triage 결과, 마지막 RP ID
  - 커밋: `docs(skill): 설계·명세는 Architect, 계획은 Planner로 문서 정리`

---

## 최종 검증

1. **Tester `mode: final`**(T4 수락 뒤)
   - 범위
     - T1–T4 실행 목록의 합집합
     - plan 1의 관련 테스트 목록
     - Python 6개 파일(`test_codex_models`, `qa_model_cases`, `test_claude_payload`, `test_harness_contract`, `test_arc_policy`, `test_token_usage`)을 `BASE`와 비교
     - 확인 스크립트: `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`
     - golden: 최종 HEAD에서 `node tests/node/fixtures/installed-layout.mjs --diff`가 0건
     - RP 번호: RP-811부터 빈 번호 없이 이어지고 중복 ID 0건
     - T4 Step 5의 AC2-08 triage
     - `git diff --name-only BASE..HEAD`와 이 plan의 파일 표 대조
   - 겹침 재확인
     - `MANIFEST.sha256`(T1–T4)
     - `lib/prompts/agent-fragments.json`(plan 1, T1). plan 1의 세 조각이 T1 뒤에도 바이트 그대로인지 확인합니다.
     - `tests/node/fixtures/rule-pins.json`(plan 1, T1, T2, T4)
     - `tests/node/fixtures/installed-layout-golden.json`(plan 1, T1, T2, T4)
     - `tests/node/test-scope-contract.test.mjs`(T1, T2)
     - `shared/skill/runtime/*`(T1, T2)
     - `{platform}/agents/arc-planner.*`(T1 머리말·표식, T2 블록)
     - `{platform}/skill/references/{planning,coordination}.md`(T2 블록, T4 본문)
   - 전체 Node 회귀 `npm test`는 별도 사용자 승인을 받은 경우에만 실행합니다(PJ17). 승인하지 않으면 위 합집합에 T1 보조 실행 확인 목록 전체를 더한 것으로 대체합니다.
     - 권장 이유: 프로필 inventory 변경이 역할 grep에 걸리지 않는 설치 테스트까지 영향을 줍니다. 보조 grep에서 `agents/arc-`를 참조하는 파일이 20개 넘게 나왔습니다.
   - (v6, PJ29) 최종 검증 후속 수정: `tests/node/manifest.test.mjs`의 `descriptor-verifies bytes and mutable model inputs` 프로필 수 기대값 5 → 6(값만), `tests/node/fixtures/instruction-contracts.json`의 `protected` 해시 8개(T4 파일). 수정 뒤 대상 테스트와 깨끗한 worktree의 `manifest.test.mjs`를 다시 확인하고 후속 커밋 1개로 만듭니다.
2. **최종 Reviewer 1회**(J29, spec O-4)
   - 시점: plan 1과 plan 2의 모든 task가 수락되고, required Tester와 final-mode Tester가 끝난 뒤
   - 범위: 계획 문서 커밋부터 최종 HEAD까지의 전체 변경
   - 중점
     - 업그레이드 호환(Review Focus 1–3)
     - stage 결속(Review Focus 4)
     - Python과 JS 정규화의 일치
     - 조각 분할 뒤 Architect·Planner 규칙의 중복과 누락
     - S-NEW 문자 일치
   - 지적 처리: Implementer → Reviewer 재확인(Tester 재배정 없음). 수정은 커밋하지 않고 모았다가, 수락 뒤 후속 커밋 1개로 만듭니다.

## 작성자 판단(PJ)

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | O-2 (a)와 (c), 설치 목록, marker·standalone 호환, TUI를 T1 하나로 묶음 | 프로필 집합을 6개 모듈이 각자 계산(`profiles.mjs:105`, `targets.mjs:12`, `manifest.mjs:52,56`, `render.mjs:211,236`, `role-routing.mjs:66,125`), TUI는 ROLES를 바로 씀 |
| PJ2 | (b)와 evaluate·identity 결속을 T2로 묶음 | 결속 없이 architect·draft만 넣으면 stage 게이트를 우회하는 중간 상태가 생김(`evaluate.mjs:87`) |
| PJ3 | 기본 `models.toml`을 `version = 5`로, 허용 버전 목록에 4 추가 | MODEL_SCHEMA_VERSION 5와 일치(`config.mjs:12,76`) |
| PJ4 | arc_qa 거부: 모델은 v≥4, 라우팅은 v≥3, 메시지에 실제 버전 | 기존 거부 범위 유지, spec 8.4 "현재 버전 기준" |
| PJ5 | 복사는 키가 없을 때만, ROLES 순서로 재구성. v1·v2 preset 표와 custom 포함 | 손수 넣은 값 보존, 직렬화 순서 안정 |
| PJ6 | marker의 직전 inventory 판정 신호는 원문 routing config에 `arc_architect` 키가 없는 것(`lacksArchitectRole`) | 5역할 marker와 "6역할인데 항목 누락"을 구분하는 유일한 저장 근거(J27) |
| PJ7 | standalone은 `arc-architect`만 빠져 있으면 직전 inventory로 인정 | spec v3 J33 |
| PJ8 | Python 모델 스크립트 3개를 JS와 같은 규칙으로 갱신 | spec v3 J32 |
| PJ9 | 결속 hold는 Bounded 검사 다음에 둠. `runtime.planner-call`, 이유 문구, evidence `planner-stage-role` | 기존 테스트 이유 유지(`runtime-evaluate.test.mjs:176`), 규칙 ID 유지(J5) |
| PJ10 | watch architect 색 `1;38;5;231;48;5;30` | 기존 배경과 겹치지 않음(J30) |
| PJ11 | 새 규칙과 assignment 투영에서 architect를 planner 앞에 둠, roles 배열은 scouter 다음 | 역할 순서와 일치 |
| PJ12 | 조각 분할 대응(T1 Step 6) | 산출물 기준(J7, J20) |
| PJ13 | 영어 조각에서 결정 기록 절 표기는 "`## 결정 기록` in Korean documents" | spec 8.2 제목 고정과 출력 언어 정책의 조화 |
| PJ14 | `planning.planner-brief` 치환 11개 | 8.7 주체 교체, P3·P4 반영 |
| PJ15 | `role.architect-draft-only`와 `role.planner-draft-only`의 전체 문구(T2 Step 3) | 기존 본문에서 최소 변경 |
| PJ16 | rule-pins.json은 RP 출처별로 T1·T2·T4가 나눠 고치고, 번호 순서는 PJ22를 따름. test 파일 소유는 T4 | 출처 문구가 세 task에서 바뀜 |
| PJ17 | 최종 `npm test` 전체 회귀 권장(승인 필요) | inventory 영향 범위 |
| PJ18 | `bridge-args-golden.mjs` readRoles에 `arc_architect` 추가 | AC2-09 |
| PJ19 | Codex arc-architect.toml의 model·effort를 arc-planner.toml에서 복사 | J2 |
| PJ20 | diagram의 쓰지 않게 된 `indent`, `bottomLeft`, `bottomRight` 제거 | 같은 task에서 생긴 미사용 코드 |
| PJ21 | T1의 Architect 프로필은 관리 블록 없이 커밋하고 T2에서 생성기로 넣음 | C2, POLICY_TARGETS가 T2에서 확장됨 |
| PJ22 | 새 단언 문구는 RP-824부터 빈 번호 없이 이어서 RP로 올리고 `pinText`·`fragmentText`로 참조 | C3-a, `rule-pins.test.mjs:128-168`, plan 1 helper 재사용 |
| PJ23 | golden은 T1, T2, T4가 각자 `--diff`로 확인한 뒤 `--write`. T3은 차이 0건만 확인 | 해시와 내용이 task마다 바뀜, spec v2 §7.6의 재생성 방식 |
| PJ24 | helper를 import할 수 없는 파일에서는 같은 의미의 지역 `pinText`를 둠 | plan 1 helper가 `agent-fragments.test.mjs` 안에 있음 |
| PJ25 | (v2) 버전·역할 수 고정 테스트 8개는 T1에서 기대값만 갱신. T1 임시 Architect 소유권 표식은 T2가 정책 블록을 넣으며 제거 | spec §O-2 (a) "그 고정 테스트"가 역할 키 묶음에 포함, T1 실행 중 발견(사용자 "v2 개정 승인") |
| PJ26 | (v3) T2는 `plan.test.mjs` 렌더링 다이제스트 8개를 최종 상태에서 갱신하고, Step 7에서 `plan`·`install-mode`를 실행 | 관리 블록·표식 제거가 렌더링 프로필을 바꿈(plan 1 v2와 같은 원인), 사용자 "v3 개정 승인" |
| PJ27 | (v4) T2 변경으로 깨지는 기대값 고정 테스트 3개(`test_harness_contract.py`, `grok-platform`, `platform-registry`)는 T2에서 기대값만 갱신 | 치환 8, 규칙 수 증가, PJ25 표식 제거의 직접 결과. T2 실행 중 발견(사용자 "v4 개정 승인") |
| PJ28 | (v5) `role.orchestrator-boundary` 첫 문장을 T4에서 바꾸고 생성물·기대값을 갱신 | spec v4. 규칙이 SKILL.md 관리 블록에 투영되어 본문 수정만으로는 AC2-08 불가. T4 실행 중 발견(사용자 "개정 승인") |
| PJ29 | (v6) 최종 검증 후속 수정으로 `manifest.test.mjs` 프로필 수 기대값만 갱신 | 6프로필의 직접 결과. 사용자 checkout의 무시 파일 때문에 생긴 환경 실패가 이 실패를 가렸음(사용자 "v6 개정 승인") |

## 열린 결정

없음. (Planner 초안의 조건부 OD-1(standalone 업그레이드)은 Orchestrator가 spec 반목표와 AC2-04에서 따라 나오는 범위로 판정해 spec v3 J33으로 확정했습니다.)

## 자체 검토

- **spec 대응**
  - 8.4: T1 Step 3–4(Python 스크립트 포함)
  - 8.5: T1 Step 4
  - 8.6: T2 Step 5
  - 8.7: T2 Step 3–4
  - 8.8: T1 Step 6
  - 8.9: T1 Step 5(standalone 포함), T4(전역 블록)
  - 8.10: T1 Step 7, T3
  - 8.11: T4
  - 8.12의 AC2-01–11은 task마다 연결했습니다.
  - 8.13: 배정표가 대체합니다.
  - 9 O-1–O-4: 선행 조건과 최종 검증
- **step 점검:** 새 문구는 전문이나 치환 쌍, 또는 RP ID로 적었습니다. 나머지는 "글자 그대로 이동"으로 정했습니다. 조건부 범위 표현은 "실패 시 Orchestrator 보고"로만 남겼습니다.
- **이름 일관성:** 다음 이름이 T1–T4에서 같습니다: `arc_architect`, `architect`, `role.architect-draft-only`, `architect.*`, `drafting.exploration-budget`, `lacksArchitectRole`, `addArchitectRole`, `planner-stage-role`, RP-824–RP-830.
- **Review Focus:** 5개 항목 모두 소유 task의 테스트에 들어 있습니다.
- **비례:** 코드 본문은 넣지 않았습니다. 결정된 값, 문구, 테스트 단언만 담았습니다.
