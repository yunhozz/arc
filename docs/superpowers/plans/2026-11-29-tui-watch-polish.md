# TUI·watch 다듬기, 총 개수 제한 삭제, 설계 대화 지침 보강 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: task마다 새 Implementer, 필요할 때 새 Tester(task 모드), 마지막에 Tester final 모드, 그다음 Reviewer 1회)

**Goal:** 다음 세 가지를 Part A로 구현합니다.
- `arc watch` 머리글에 모델과 effort를 표시하고, AGENT/USER 색을 맞바꿉니다.
- TUI 역할 도식을 허브 카드 형태로 다시 만들고 선택 경로에 흐름 애니메이션을 넣습니다.
- 서브에이전트 총 개수 제한을 없앱니다.

Part B로는 설계 대화 지침을 보강합니다. 순서를 고정하고, 짧은 경로 조건을 좁히고, builder check(필요할 때만)와 visual companion 규칙을 추가합니다.

**Architecture:**
- limits: `limits.toml` v2(`version = 2`와 `max_concurrent_subagents`만)를 씁니다. v1 3키 파일은 엄격하게 검증한 뒤 total을 무시하고 읽습니다. 런타임은 동시 한도만 검사합니다.
- TUI: renderBody가 `rowSpans`를 돌려주고, `renderScreen`과 `formatLine`이 이를 칠합니다. `diagramRows`는 문자열(`rows`)과 색(`rowSpans`)을 분리해서 만듭니다. 흐름은 `rowSpans`에만 영향을 줍니다.
- watch: 시작할 때 설정을 한 번 읽습니다. 그 값을 세션의 관찰값과 필드별로 병합해 내부 필드 `headerModel`·`headerEffort`로만 전달합니다.

**Tech Stack:** Node ≥22 ESM(`node:test`), Python unittest(정책 테스트), Markdown 정책 문서, JSON 정책·fragment 원본, 생성 스크립트 `scripts/update-*.mjs`

**Spec:** `docs/superpowers/specs/2026-11-29-tui-watch-polish-design.md`(v3, J-T8 개정, SHA-256 `83e18e36164123be3ba067b76c92f98f7bd19930d8ee6b4449a3b3b4437ec293`)

## 실행 환경과 기준

- worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/tui-watch-polish`, 브랜치 `feat/tui-watch-polish`, 기준 HEAD `504d0eda`
- 작업 트리의 변경은 spec 파일 1개(미추적)뿐입니다.
- Implementer는 composite routing상 bridge Codex입니다. task마다 새로 배정합니다.

## Global Constraints

- 화면 문자열은 `escapeTerminalText`를 거칩니다. 터미널 명령은 `lib/tui/terminal.mjs`만 냅니다.
- 새 글리프는 U+2500–U+259F와 `✦`만 씁니다. `▶`, `●`, `◆` 같은 모호 폭 문자는 쓰지 않습니다.
- 80열에서 도식이 쓸 수 있는 폭은 77칸입니다(여백 2칸과 마지막 열 제외).
- 플랫폼 대칭: 색은 플랫폼 id로 찾고, 모르는 id는 `accentOther`를 씁니다. 문서는 host 중립으로 쓰고, 네 플랫폼(claude, codex, gemini, grok)에 같은 문구를 넣습니다.
- 다음은 바꾸지 않습니다.
  - `--json` 출력 바이트
  - watch `PLATFORM_COLORS`
  - routing JSON과 `models.toml` 형식
  - Esc 동작
  - `frameMs` 80ms, `refreshMs` 600ms
  - 패키지 버전
- `lib/`, `shared/skill/`, 플랫폼 디렉터리(`claude/`, `codex/`, `gemini/`, `grok/`), `scripts/`를 고치는 task는 끝에 `node scripts/update-manifest.mjs`로 `MANIFEST.sha256`을 다시 만들고 `--check`로 확인합니다. MANIFEST 대상 목록에 `lib`과 `shared/skill`이 들어 있습니다(`scripts/update-manifest.mjs:20`).
- `lib/runtime/*.mjs`나 `lib/policy/role-policy.json`을 고치면 `node scripts/update-runtime-assets.mjs`를 실행하고 `--check`로 확인합니다.
- `lib/policy/role-policy.json`을 고치면 `node scripts/update-role-policy.mjs`를 실행하고 `--check`로 확인합니다.
- Python은 `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p <file>`로 실행합니다. 실패는 verification의 **Baseline** 규칙(정적 diff 검사 뒤 필요한 테스트 이름만 base worktree에서 재실행)으로 분류합니다.
- 전체 회귀는 final Tester에서만 실행합니다.
- 기존 테스트 이름은 바꾸지 않습니다. `tests/installer-parity.json`이 테스트 이름에 대응을 고정하고 있습니다(`scripts/check-installer-parity.mjs`).
- `rule-pins.json` 규칙
  - 고정 문구는 다른 테스트 파일에 같은 문구로 나오면 안 됩니다(`rule-pins.test.mjs` 129–169행).
  - 새 ID는 현재 마지막 `RP-885` 다음부터 연속으로 매깁니다.
  - `origin`에는 spec 절을 적습니다. 예: `"docs/superpowers/specs/2026-11-29-tui-watch-polish-design.md#A.7.4"`
- 커밋 메시지는 `type(scope): 한국어 설명` 형식입니다. task 하나에 커밋 하나이고, 커밋은 Orchestrator가 수용한 뒤 만듭니다.

## Review Focus

1. **limits 파일 경계 입력**
   - 대상: v1 파일의 주석·빈 줄·CRLF, v2 파일에 남은 `max_total_subagents`, `version = 2`에 키가 3개인 파일
   - 기대: v2+total 3키는 거부하고, 주석이 섞인 v1·v2는 받습니다.
   - 담당: A1의 `readHostLimits`, `parseLimits` 테스트
2. **full과 compact 경계**
   - 대상: 72·73·80열, 긴 모델 id, 차단 카드 6개, 알림 2행에서 22–24행
   - 기대: full 조건과 compact 전환이 공식과 같고, 선택 카드가 스크롤로 잘리지 않습니다(기준 행 r0/r10).
   - 담당: A6
3. **선택 이동과 resize 중 흐름**
   - 대상: 컨트롤 행에서 카드로, 카드에서 카드로 이동할 때, 그리고 resize로 T가 바뀔 때
   - 기대: 이동 직후 프레임은 `p=0`이고, 컨트롤 행에서는 흐름 span이 없습니다. resize 뒤에도 예외 없이 새 T로 계산합니다.
   - 담당: A7
4. **watch settings 출처**
   - 대상: 범위 밖이나 hidden 행에서 온 settings, 이벤트 플랫폼과 routing 플랫폼 불일치, 손상된 `models.toml`·routing JSON
   - 기대: 머리글 상태는 갱신됩니다. 불일치하면 composite를 무시합니다. 손상되면 notice 없이 값이 없는 것으로 봅니다.
   - 담당: A8
5. **16색과 무색 출력**
   - 대상: 16색의 `flowTail2`, `NO_COLOR`
   - 기대: 16색에서는 경로 Strong 코드로 대체하고, 무색에서는 이스케이프가 0개입니다.
   - 담당: A5, A7

각 항목을 검증하는 테스트는 담당 task의 RED 단계에 들어 있습니다.

---

## 확정한 사실 (spec "남은 불확실성"과 B.8)

| 항목 | 확인 결과와 근거 | plan 반영 |
|---|---|---|
| TP5 `viewportGuard` | 다릅니다. `diagram.mjs:17-23`은 `{mode,rows}`를 돌려주고, `custom-preset.mjs:31-37`은 `{rows,notices,selected,position,compactFooter}`를 돌려줍니다. | TP5는 변경 없음. `custom-preset.mjs`는 A4의 힌트 문구만 바꿉니다(PJ9). |
| settings가 걸러지는 단계 | `watcher.mjs:246`의 `isVisible(e.kind,verbose)`에서 걸러집니다. `VERBOSE_KINDS`에 `settings`가 있습니다(`model.mjs:7`). | 234–237행 루프의 `if(!inside)continue` 앞에서 행 상태를 갱신합니다(A8). |
| `cli.test.mjs:8` | `--max-total-subagents`가 상태 2로 거부되는지 확인합니다. lib에는 이 플래그가 없습니다. | 변경 없음 |
| runtime 재생성 검사 모드 | `scripts/update-runtime-assets.mjs --check`가 있고, 내용이 어긋나면 exit 1입니다. | 각 task의 필수 검사에 넣었습니다. |
| renderBody에 `motion` 전달 | `interface.mjs:22`가 `{selected,blink,frame,...viewport}`만 넘깁니다. `session.motion`은 `terminal.mjs:98`에 있습니다. | renderBody 인자에 `motion:session.motion===true`를 더합니다(A5). |
| B.8-1 네 플랫폼 `planning.md` 설계 대화 절 | 24–36행의 아홉 문장이 네 파일에서 같습니다(정확한 줄 단위 grep에서 9/9/9/9). | 차이가 없으므로 흡수할 것이 없고 open decision도 없습니다. |
| B.8-2 `agent-fragments.json` 54·66·78행 | 각각 `architect.target-evidence`, `architect.visual-question`, `architect.workflow-contract`입니다. 모두 Architect 조각입니다. | 66·78행만 고칩니다. |
| B.8-3 SKILL.md 47·79행 | 47행은 limits 행(Part A)입니다. 79행은 `role.orchestrator-boundary` 관리 구역이고 짧은 경로 문구가 없습니다. | Part B에서는 변경 없음 |
| B.8-4 rule-pins와 parity 동작 | `rule-pins.test.mjs`는 `effectiveText(platform, doc)` 안에 문구가 있는지 봅니다. `effectiveText`는 플랫폼 문서와 `*-common.md`를 합친 텍스트입니다. 그래서 공통 절로 옮겨도 doc `planning` 고정은 그대로 통과합니다. 같은 문구가 다른 테스트 파일에 있으면 실패합니다. `parity-check`는 레거시 테스트 ID와 대상 테스트 이름의 대응만 봅니다. | 테스트 이름은 바꾸지 않습니다. 고정 문구를 다른 테스트에 복사하지 않습니다. |
| `planning.planner-brief` 배치 | `roles:["orchestrator"]`입니다. 에이전트 md는 audience 필터(`render.mjs:49`)로 빠지고, `core` projection에도 없습니다. 배치 위치는 네 플랫폼 `planning.md` 관리 구역과 `shared/skill/runtime/role-policy.json`뿐입니다. repo grep에서 `For a clear request`는 각 `planning.md`에 2건(24–36행 1건, 관리 구역 1건)이고, 그 밖에는 `role-policy.json`, `agent-fragments.json`, runtime 사본에만 있습니다. | 에이전트 md는 변경 없음 |
| `role-policy.test.mjs` 고정 방식 | 286–296행이 brief를 `'For design and brainstorming'`에서 나누고, 앞부분에 Planner 개정·배정 동사가 없는지 검사합니다. 새 문장 1도 같은 구절로 시작하고, 문장 3은 뒷부분에 들어갑니다. | 변경 없음(실행만) |
| `runtime-assets.test.mjs` 고정 방식 | 모듈 목록과 생성기 동작만 고정합니다. 파일 내용은 고정하지 않습니다. | 변경 없음(실행만) |
| B.5 "Planner 확인" 테스트 분류 | `test_arc_policy.py`: Part B 문구 고정 없음 → Part B 변경 없음(301행은 Part A의 A2에서 변경). `instruction-contracts.json`: 관련 문구 0건 → 변경 없음. `agent-fragments.test.mjs`: fragment id로만 참조 → 변경 없음. `parity-check.test.mjs`, `role-policy.test.mjs`, `runtime-assets.test.mjs`: 변경 없음 | AC-G8의 "변경 없음" 목록에 포함 |
| watch import 제약 | `watch-import-graph.test.mjs`는 watch에서 `management/`, `installer/`, `safe-fs/` import를 금지합니다. | watch는 `lib/models/config.mjs`(`loadModelConfig`, `resolveModelSettings`, `effortField`)와 `lib/runtime/role-routing-config.mjs`(`parseRoleRoutingConfig`)만 씁니다. `lib/platforms/index.mjs`와 `lib/models/index.mjs`는 쓰지 않습니다. |

## 작성자 판단 (Planner)

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | TP6(Status의 `Total subagents` 행 삭제, `mode.mjs:56`)를 A1에 넣습니다. | A1 뒤에 `limits.max_total_subagents`가 없어져 Status에 `undefined`가 표시됩니다. 커밋마다 정상 상태를 유지하려면 같은 task에 있어야 합니다. |
| PJ2 | `limits-common.md` 등 A.7.4 문구는 아래 A2의 정확한 문장으로 정합니다. | spec이 방향만 정했으므로 문장은 작성자가 정합니다. |
| PJ3 | `rowSpans` run에 선택 필드 `code16Role`을 둡니다. `formatLine`은 16색에서 `BASIC[run.code16Role ?? run.role]`을 씁니다. `BASIC.flowTail2`의 기본값은 `'97'`입니다. | spec은 `flowTail2`의 16색을 "경로 Strong 코드"로 정했습니다. role 하나의 고정 코드로는 표현할 수 없습니다. |
| PJ4 | Strong role의 span은 `bold:true`로 냅니다. 비선택 테두리는 `dim:true`입니다. | 16색 Strong 코드가 `1;…`이므로 truecolor와 256색도 굵게 맞춥니다. |
| PJ5 | 비선택 차단 카드: 테두리 `diagramWarn`, 라벨 `diagramWarnStrong`. 선택된 차단 카드: 테두리와 라벨 모두 `diagramWarnStrong`. compact의 차단 라벨은 ` !`까지 포함해 `diagramWarn`입니다. | A.4.5 표를 비선택·선택 규칙에 그대로 대응시켰습니다. |
| PJ6 | 궤도 두 팔은 "연결점에서 둘레를 양방향으로 따라간 셀 목록의 처음 O개"로 계산합니다. 마지막 단계에서 두 팔이 같은 셀이면 하나로 합칩니다. | 80열의 표와 같고, 다른 폭에서도 일반식(P−1이 항상 홀수)과 맞습니다. |
| PJ7 | watch 설정 로더는 `lib/watch/anchor-store.mjs`에 `loadWatchModelSettings`로 둡니다. `index.mjs`가 시작할 때 1회 호출합니다. | anchor 마커 검증 로직(`validMarker`)을 다시 쓸 수 있습니다. spec A.8이 위치를 Planner에게 맡겼습니다. |
| PJ8 | watcher는 원문 id만 붙이고, 표시명 변환은 render가 합니다. | 표시 전용 로직을 한곳에 둡니다. |
| PJ9 | (Orchestrator 검토로 개정) `custom-preset.mjs`의 `←/→: Details` 알림도 A4에서 `←/→ Details`로 바꿉니다. | TP1의 목적은 키 안내 서식 통일입니다. 같은 키 안내가 화면마다 다르면 사용자가 지적한 어색함이 남습니다. 문구 하나라 범위 영향이 작습니다. |
| PJ10 | Part B는 두 task로 나눕니다. B1은 설계 대화·짧은 경로·시작 요약·brief 금지·builder check·적응 목록입니다. B2는 visual companion입니다. | 순서 6번, 정책 문장 1·3, 적응 목록이 모두 `#builder-check`를 가리켜 서로 떼어 낼 수 없습니다. |
| PJ11 | 네 플랫폼 `planning.md`에 `<a id="builder-check">`와 `### Builder check` 공유 링크 절을 둡니다(Architectural start confirmation 절 바로 뒤). | `planning.md#builder-check` 링크가 실제 앵커를 가리켜야 합니다. 기존 공유 절 패턴과 같습니다. |
| PJ12 | `planning-common.md` 안에서는 `planning.md#…` 형식으로 링크합니다. 예: 규칙 8의 `#full-auto-run-mode`는 `planning.md#full-auto-run-mode`가 됩니다. | 공통 파일 안의 기존 관례입니다(55행). |
| PJ13 | J-V4(events 전달 형식)와 J-V6(로컬 전용)은 문구를 바꾸지 않습니다. | spec이 기존 27·15행으로 충족한다고 명시했습니다. |
| PJ14 | `composite-instructions.test.mjs:205`의 needle `` `max_total_subagents` ``를 `Total creation is unlimited`로 바꿉니다. | 옛 키를 요구하는 고정을 없애고 새 의미를 고정합니다. |

## Open decisions

없습니다. PJ9는 범위를 해석한 것이므로 Orchestrator가 확인해 주십시오.

---

## 파일 지도 (변경 / 변경 없음)

**Part A 변경**
- `lib/limits.mjs`, `lib/installer/limits.mjs`, `lib/installer/plan.mjs`, `lib/management/operations.mjs`: A1
- `lib/runtime/role-dispatch-store.mjs`, `lib/runtime/role-routing.mjs`와 각 runtime 사본(`shared/skill/runtime/`): A1
- `lib/tui/mode.mjs`: A1
- `lib/tui/setup.mjs`: A3 → A6 → A7 (순서대로)
- `lib/tui/render.mjs`: A4 → A5
- `lib/tui/interface.mjs`: A4 → A5
- `lib/tui/custom-preset.mjs`: A4(힌트 문구만, PJ9)
- `lib/tui/terminal.mjs`, `lib/color/palette.mjs`: A5
- `lib/tui/diagram.mjs`: A6 → A7
- `lib/models/display-name.mjs`(신규), `lib/watch/anchor-store.mjs`, `lib/watch/index.mjs`, `lib/watch/watcher.mjs`: A8
- `lib/watch/render.mjs`: A8 → A9
- `shared/skill/references/limits-common.md`, `{4}/skill/references/limits.md`, `{4}/skill/SKILL.md`: A2
- `shared/skill/references/coordination-common.md`: A2(28행) → B1(35·79행)
- `tests/node/fixtures/rule-pins.json`: A2 → B1 → B2
- `MANIFEST.sha256`: 모든 구현 task

**Part B 변경**
- `shared/skill/references/planning-common.md`, `{4}/skill/references/planning.md`(직접 수정과 관리 구역 재생성), `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json`(재생성): B1
- `lib/prompts/agent-fragments.json`: B1(78행) → B2(66행)
- `shared/skill/references/arc-visual-companion-common.md`: B2

**변경 없음**(괄호는 이유)
- `role-bridge.mjs`, `role-dispatch-policy.mjs` (동시 한도만 씀)
- `lib/management/status.mjs`, `upgrade-state.mjs`, `upgrade.mjs`, `reapply.mjs` (`parseLimits`를 거침)
- `normalize-codex.mjs`, `normalize-claude.mjs` (이미 settings를 냄)
- watch `bodyColor` (파생 규칙으로 충분)
- `PLATFORM_COLORS`, `--json`, routing JSON, `models.toml`, README와 운영 문서
- `tests/node/cli.test.mjs` (거부 동작이 그대로)
- `tests/node/{dispatch-lease-v2,gemini-bridge,grok-bridge,host-gemini-grok}.test.mjs`, `tests/node/role-fixtures.mjs` (v1 파일과 v1 객체는 계속 유효)
- `{4}/agents/*` (fragment 마커만 있고, `planner-brief`는 배치되지 않음)
- upstream `brainstorming.md`, `builder-check-prompt.md`, `visual-companion.md`, `scripts/*` (upstream 보존)
- `planning-common.md:28` (예외 문구 불필요)
- `{4}/skill/references/arc-visual-companion.md` (공유 링크 구조)
- Planner 조각 (builder check는 Orchestrator가 수행)
- `tests/node/fixtures/installed-layout-golden.json`, `instruction-contracts.json` (새 파일 없음, 문구 고정 없음)
- `role-policy.test.mjs`, `runtime-assets.test.mjs`, `agent-fragments.test.mjs`, `parity-check.test.mjs` (실행만)

---

## T0: 삭제 (Orchestrator 실행 전 개정)

- 사전 기준선 실행은 verification **Baseline mode**의 조건(나중에 base 커밋에서 다시 만들 수 없는 출력, 또는 나중 생성이 수용을 막는 경우)에 해당하지 않으므로 두지 않습니다.
- 실패는 각 Tester가 **Baseline** 규칙으로 분류합니다. 승인 base는 `504d0eda`입니다. base 재실행이 필요하면 Orchestrator가 `<git-common-dir>/arc/base/tui-watch-polish`에 base worktree를 준비합니다.

---

# Part A

### Task A1: limits v2와 런타임 총 개수 검사 삭제 (TP6 포함)

**목표·범위**
- `limits.toml`을 v2로 씁니다. 읽기는 v1과 v2를 엄격하게 받습니다.
- 런타임 누적 검사(`maxTotal`)를 삭제합니다.
- 관리 옵션에서 `maxTotalSubagents` 읽기를 삭제합니다.
- 설치 요약 문구를 바꿉니다.
- Status 화면에서 `Total subagents` 행을 삭제합니다.

**수용 기준**: AC-L1, AC-L2, AC-L3, AC-L4, AC-L5(Status·관리 옵션 부분), AC-L7, AC-X1, AC-P1(TP6)

**수정 허용 경로**
- `lib/limits.mjs`
- `lib/installer/limits.mjs`
- `lib/installer/plan.mjs`
- `lib/management/operations.mjs`
- `lib/runtime/role-dispatch-store.mjs`
- `lib/runtime/role-routing.mjs`
- `lib/tui/mode.mjs`
- `shared/skill/runtime/role-dispatch-store.mjs`
- `shared/skill/runtime/role-routing.mjs`
- `MANIFEST.sha256`
- `tests/node/limits.test.mjs`
- `tests/node/role-dispatch-store.test.mjs`
- `tests/node/role-routing-dispatch.test.mjs`
- `tests/node/plan.test.mjs`
- `tests/node/management-status.test.mjs`
- `tests/node/upgrade-state.test.mjs`
- `tests/node/upgrade-reapply.test.mjs`
- `tests/node/install-mode-models-upgrade.test.mjs`
- `tests/node/consumer.test.mjs`
- `tests/node/npm-upgrade-consumer.test.mjs`
- `tests/node/upgrade-harness.test.mjs`
- `tests/node/tui-app.test.mjs`
- `tests/node/tui-app-pty.test.mjs`

**선행 task**: 없음

**Interfaces**
- Produces
  - `resolveLimits({existing, overrides}) -> {version:2, max_concurrent_subagents:number}`
    - 기본값은 5입니다. 입력의 `max_total_subagents`는 무시합니다.
    - 0, 음수, 정수가 아닌 값은 `Invalid max_concurrent_subagents`를 throw합니다.
  - `parseLimits(bytes: Buffer) -> {version:2, max_concurrent_subagents}`
    - v2는 정확히 2키여야 합니다.
    - v1은 정확히 3키이고 두 값이 모두 1 이상의 안전 정수여야 합니다.
    - 나머지는 거부합니다.
  - `serializeLimits(limits) -> Buffer`로 `version = 2\nmax_concurrent_subagents = N\n`을 씁니다. v1 3키 객체와 v2 객체를 모두 입력으로 받습니다. `role-fixtures.mjs:188`이 v1 객체를 넘기므로 필요합니다.
  - `readHostLimits(hostHome) -> {maxConcurrent:number}`
    - v1(3키)과 v2(2키)를 받습니다.
    - 알 수 없는 키, 중복 키, version 3, 값 0, v2에 total 키가 있는 경우는 `Invalid limits file`을 throw합니다.
- Consumes: 없음

**구현 지점**
- `lib/installer/limits.mjs`의 `validate`: version 분기를 추가합니다. 숫자와 bigint를 모두 받습니다.
- `role-dispatch-store.mjs` 106–118행: 키 집합 검사를 version별로 바꾸고, 주석(doc comment)도 고칩니다.
- `role-routing.mjs:279`: `||bridges.filter(…workflowId…).length>=limits.maxTotal` 절을 삭제합니다.
- `plan.mjs:44`: 삭제합니다.
- `plan.mjs:86`: `` `ARC limits: concurrent ${limits.max_concurrent_subagents} (policy: ${arc}/limits.toml)` ``로 바꿉니다.
- `operations.mjs:52,102`: `maxTotalSubagents` 스프레드를 삭제합니다.
- `mode.mjs:56`: 행을 삭제합니다.

**TDD**
- [ ] **RED 1** `limits.test.mjs`의 기존 테스트 본문을 고칩니다. 테스트 이름은 유지합니다.
  - `resolveLimits({existing:null,overrides:{}})`가 `{version:2,max_concurrent_subagents:5}`와 같습니다.
  - `resolveLimits({existing:{version:1,max_total_subagents:2,max_concurrent_subagents:9},overrides:{max_total_subagents:3}})`가 `{version:2,max_concurrent_subagents:9}`와 같습니다.
  - `serializeLimits({version:1,max_total_subagents:100,max_concurrent_subagents:5}).toString()`이 `'version = 2\nmax_concurrent_subagents = 5\n'`입니다.
  - `parseLimits(Buffer.from('version = 1\nmax_total_subagents = 7\nmax_concurrent_subagents = 3\n'))`가 `{version:2,max_concurrent_subagents:3}`과 같습니다.
  - `parseLimits`가 v2 2키를 받습니다.
  - 거부 목록: `version=2`+total 3키, `version=3`+2키, `version=1`+2키, total `"100"`(문자열), `usage=0` 추가 키, v1 total `0`
- [ ] **RED 2** `role-dispatch-store.test.mjs` 103–107행
  - `serializeLimits(v1 객체)`를 쓴 파일에서 `readHostLimits`가 `{maxConcurrent:3}`과 같습니다.
  - 주석·빈 줄·끝 주석이 섞인 v1 파일에서 `{maxConcurrent:2}`입니다.
  - `'# h\r\nversion = 2\r\nmax_concurrent_subagents = 4\r\n'`에서 `{maxConcurrent:4}`입니다. (Review Focus 1)
  - 거부 목록: `version = 2`+total+concurrent, `version = 3`, v1 2키, total 0, 값 `x`, 추가 키
- [ ] **RED 3** `role-routing-dispatch.test.mjs`에 새 테스트 `bridge creation per workflow is limited only by concurrency`(AC-L3)를 추가합니다.
  - 동시 한도 2, 같은 workflow에서 터미널 상태 lease 5개가 있을 때 `prepare-dispatch` 결과에 `capacity_exhausted`가 없습니다.
  - 비터미널 lease 2개가 있으면 `capacity_exhausted`입니다.
  - 기존 fixture 패턴을 그대로 씁니다.
- [ ] **RED 4** 소비자 테스트를 고칩니다.
  - `plan.test.mjs`: `ARC limits: concurrent N (policy:` 문구, `Effective concurrency` 부재
  - `management-status.test.mjs` 20–25행: 기대값 `{version:2,max_concurrent_subagents:…}`
  - `upgrade-state.test.mjs:31`: `limits.max_concurrent_subagents`를 검사
  - `install-mode-models-upgrade.test.mjs:42`: `plan.limits`가 `{version:2,max_concurrent_subagents:3}`과 같음
  - `consumer.test.mjs`, `npm-upgrade-consumer.test.mjs`
    - 옵션 `maxTotalSubagents:27`을 넘겨도 쓰인 파일이 `version = 2`입니다.
    - `doesNotMatch(/max_total_subagents/)`
    - 기존 v1 fixture로 업그레이드한 뒤 다음 쓰기에서 v2가 됩니다(AC-L4).
  - `upgrade-reapply.test.mjs`: 옛 3키 파일로 reapply가 성공하고, 결과 파일이 v2입니다.
  - `upgrade-harness.test.mjs:35`: limits 인자는 그대로 두고 기대값만 고칩니다.
  - `tui-app*.test.mjs`: Status 화면에 `Total subagents`가 없습니다.
- [ ] **RED 확인** 위 파일들을 각각 `node --test tests/node/<file>`로 실행합니다. 새 기대값이 FAIL이어야 합니다.
- [ ] **GREEN** 위 구현 지점을 수정합니다.
- [ ] **재생성** `node scripts/update-runtime-assets.mjs`, 이어서 `node scripts/update-manifest.mjs`
- [ ] **GREEN 확인과 필수 검사**
  - `node --test tests/node/{limits,role-dispatch-store,role-routing-dispatch,plan,management-status,upgrade-state,upgrade-reapply,install-mode-models-upgrade,consumer,npm-upgrade-consumer,upgrade-harness,tui-app,tui-app-pty}.test.mjs`
  - 기존 동작 확인: `node --test tests/node/{role-bridge-run,role-bridge-resume,dispatch-lease-v2,gemini-bridge,grok-bridge,host-gemini-grok,cli}.test.mjs` (AC-X1)
  - `node --test tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs`
  - `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`
- **관련 테스트와 이유**
  - 위 목록: 바뀐 반환 형태를 고정합니다.
  - bridge 테스트: v1 파일 호환과 동시 한도 유지를 확인합니다.
  - `cli.test.mjs`: 플래그 거부가 그대로인지 확인합니다.
- **고정 소비자**: `role-fixtures.mjs:188`(v1 객체, 변경 없음), `MANIFEST.sha256`, runtime 사본 2개
- **Tester**: 필수(task 모드). 저장 형식과 런타임 위험 때문입니다.
- **커밋**: `feat(limits): 총 개수 제한을 없애고 limits.toml v2로 전환`

### Task A2: 프롬프트 정책 문서의 총 개수 제한 삭제

**목표·범위**: A.7.4의 문서 변경과 pin 갱신

**수용 기준**: AC-L6, AC-L7

**수정 허용 경로**
- `shared/skill/references/limits-common.md`
- `shared/skill/references/coordination-common.md`
- `claude/skill/references/limits.md`, `codex/skill/references/limits.md`, `gemini/skill/references/limits.md`, `grok/skill/references/limits.md`
- `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`
- `tests/node/fixtures/rule-pins.json`
- `tests/node/composite-instructions.test.mjs`
- `tests/test_arc_policy.py`
- `MANIFEST.sha256`

**선행 task**: A1

**정확한 문구(PJ2)**

`limits-common.md` 8행은 다음 문단으로 통째로 바꿉니다.
> Before the first creation, Orchestrator reads this reference and the adjacent `../limits.toml` (installed at `skills/arc/limits.toml`). Require `version = 2` and a positive safe-integer `max_concurrent_subagents`; a `version = 1` file with exactly `max_total_subagents` and `max_concurrent_subagents` is also valid, and its `max_total_subagents` is ignored. The installation default is `5`. Total creation is unlimited. Missing, malformed or unreadable policy blocks creation. Report it without assuming defaults. Freeze settings for one ARC session/tree; reinstalling affects new sessions.

13행 끝 구절
- 현재: "but count every created descendant, including nested/non-ARC agents."
- 변경: "but count every active descendant, including nested/non-ARC agents."

14행은 다음으로 통째로 바꿉니다.
> - A follow-up or resume using the same instance needs no new reservation; fresh instances, new-instance retries and replacements each need a concurrency reservation.

17–20행은 다음 문장 하나로 바꿉니다.
> Reserve the full proposed parallel batch before dispatch so that `active + pending reservations + proposed <= max_concurrent_subagents`, within actual available runtime capacity.

27행
- `reports unknown budget`을 `reports unknown active capacity`로 바꿉니다.

34행
- 다음 앞부분을:
  > ARC enforces the bridge limits at `prepare-dispatch`: active bridge dispatches (…) MUST NOT exceed `max_concurrent_subagents` of the installed `limits.toml`, and the bridge dispatches created per workflow MUST NOT exceed `max_total_subagents`. `resume` rechecks only `max_concurrent_subagents`; it does not increase the cumulative count. Every bridge dispatch also counts as a created instance in the Orchestrator ledger; the native plus bridge total is kept in that ledger (prompt policy).
- 다음으로 바꿉니다.
  > ARC enforces the bridge limit at `prepare-dispatch`: active bridge dispatches (`reserved`, `starting`, `running`, `unknown`) MUST NOT exceed `max_concurrent_subagents` of the installed `limits.toml`. `resume` rechecks `max_concurrent_subagents`. Every active bridge dispatch also counts as an active instance in the Orchestrator ledger; the native plus bridge active total is kept in that ledger (prompt policy).
- `; `limits.toml` format is unchanged`을 삭제하고, 그 문장은 `others 20 minutes.`로 끝냅니다.

그 밖의 문서
- `coordination-common.md:28`: `maintain cumulative ledger/reservations`를 `maintain active ledger/reservations`로 바꿉니다.
- 네 플랫폼 `limits.md:16`: `Cumulative limits and scheduling are prompt policy`를 `Limits and scheduling are prompt policy`로 바꿉니다.
- 네 플랫폼 `SKILL.md:47`: `capacity, reservations, cumulative ledger`를 `capacity, reservations, active ledger`로 바꿉니다.

**TDD**
- [ ] **RED**
  - `rule-pins.json`
    - RP-002 text: `Before the first specialist creation; capacity, reservations, active ledger`
    - RP-077 text: `Read limits before first creation and maintain active ledger/reservations.`
    - RP-526 text: 위 34행 새 문장 가운데 `ARC enforces the bridge limit at …` 부터 `` `resume` rechecks `max_concurrent_subagents`. `` 까지
    - 새 pin 추가
      - RP-886 (doc `limits`, platforms 4개, category `role-boundary`): `Require `version = 2` and a positive safe-integer `max_concurrent_subagents`` 부터 `Total creation is unlimited.` 까지
      - RP-887 (doc `limits`): 14행 새 문장
  - `composite-instructions.test.mjs:205`: needle 교체(PJ14)와 `assert.doesNotMatch(limits, /MUST NOT exceed `max_total_subagents`/)`
  - `test_arc_policy.py:301`: phrase 목록에서 `"max_total_subagents"`, `"100"`을 빼고 `"version = 2"`, `"Total creation is unlimited"`를 넣습니다. 메서드 이름은 유지합니다.
- [ ] **RED 확인**: `node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs`가 FAIL이어야 합니다.
- [ ] **GREEN**: 위 문구를 적용합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{rule-pins,composite-instructions,instruction-language,manifest}.test.mjs`
  - `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p test_arc_policy.py` (실패는 **Baseline** 규칙으로 분류)
  - `node scripts/update-manifest.mjs --check`
  - `grep -rn --include="*.md" "max_total_subagents" shared/skill claude/skill codex/skill gemini/skill grok/skill`: "ignored" 문장 1건만 남아야 합니다. (Orchestrator 개정: 검사 대상은 정책 Markdown입니다. `shared/skill/runtime/role-dispatch-store.mjs`의 v1 호환 참조는 A1의 의도된 코드입니다.)
- **관련 테스트와 이유**
  - `rule-pins`: 문구 고정
  - `composite-instructions`: limits 문서 needle
  - `instruction-language`: 공통 파일 언어 검사
  - `test_arc_policy`: 정책 문구와 부재 정규식
- **Tester**: 필수(task 모드). Python 정책 테스트 실패를 **Baseline** 규칙으로 분류해야 합니다.
- **커밋**: `docs(limits): 정책 문서에서 총 개수 제한을 삭제`

### Task A3: Configure 컨트롤 정리 (Total 삭제, TP2, TP4)

**목표·범위**
- `setup.mjs`에서 Total 관련 키, 기본값, 컨트롤, `totalIndex`를 삭제합니다.
- `concurrentIndex = hostsIndex+3`, `applyIndex = hostsIndex+4`
- TP2: `hostsRow`를 `'Hosts                 '`(22칸)로 시작합니다.
- TP4: `` `Apply — ${plan.modeLabel}` ``

**수용 기준**: AC-L5(Configure), AC-P1(TP2, TP4)

**수정 허용 경로**
- `lib/tui/setup.mjs`
- `MANIFEST.sha256`
- `tests/node/tui-setup.test.mjs`
- `tests/node/tui-app.test.mjs`
- `tests/node/tui-app-pty.test.mjs`
- `tests/node/upgrade-reapply.test.mjs`

**선행 task**: A1, A2

**TDD**
- [ ] **RED** `tui-setup.test.mjs`
  - `installSettingsDraft` 결과에 `maxTotalSubagents` 키가 없습니다.
  - `installPrepareOptions` 결과에 `maxTotalSubagents`가 없습니다.
  - Configure의 컨트롤 행은 다음 6행입니다.
    - `Hosts                 Claude, Codex`
    - `Run mode              < Supervised >`
    - `Language              < English >`
    - `Concurrent subagents  5`
    - `Apply — …`
    - `Back`
  - `ROLES.length+3`을 고르면 `Concurrent subagents` 텍스트 입력이 열립니다.
  - `upgrade-reapply.test.mjs:266`은 `startsWith('Apply — ')`로 바꿉니다.
  - `tui-app*.test.mjs`: `Total subagents`와 `Apply - `가 없습니다.
- [ ] **RED 확인**: `node --test tests/node/tui-setup.test.mjs`가 FAIL이어야 합니다.
- [ ] **GREEN**: 위 범위를 구현합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{tui-setup,tui-app,tui-app-pty,upgrade-reapply,manifest}.test.mjs`
  - `node scripts/update-manifest.mjs --check`
- **고정 소비자**: 위 테스트들. `capability-surfaces.test.mjs:238`의 `! Hosts:` 알림은 영향이 없습니다.
- **Tester**: 필수(task 모드). PTY 테스트가 있습니다.
- **커밋**: `feat(tui): Configure에서 Total subagents를 삭제하고 컨트롤 표기를 다듬기`

### Task A4: 힌트 콜론 제거와 page 위치 표기 (TP1, TP3)

**목표·범위**
- `navigationHint`의 다섯 분기에서 `↑/↓:`를 `↑/↓`로, `←/→:`를 `←/→`로 바꿉니다.
- `custom-preset.mjs`의 `←/→: Details` 알림을 `←/→ Details`로 바꿉니다(PJ9).
- `interface.mjs:34`의 position을 `` `${offset+1}-${Math.min(offset+size,wrapped.length)}/${wrapped.length}` ``로 바꿉니다.

**수용 기준**: AC-P1(TP1, TP3)

**수정 허용 경로**
- `lib/tui/render.mjs`
- `lib/tui/interface.mjs`
- `lib/tui/custom-preset.mjs`
- `MANIFEST.sha256`
- `tests/node/tui-custom-preset.test.mjs`
- `tests/node/tui-render.test.mjs`
- `tests/node/tui-terminal.test.mjs`
- `tests/node/tui-setup.test.mjs`
- `tests/node/tui-app.test.mjs`
- `tests/node/tui-app-pty.test.mjs`

**선행 task**: A3

**TDD**
- [ ] **RED**
  - `navigationHint('menu',{horizontal:true})`가 `'↑/↓ Select · ←/→ Change · Enter Continue · Esc Home'`입니다.
  - `navigationHint('page')`가 `'↑/↓ Scroll · Enter Back · Esc Home'`입니다.
  - `navigationHint('text')`와 `navigationHint('checklist')`에 `:`가 없습니다.
  - page 렌더 position이 `'1-3/3'`입니다.
  - `tui-terminal.test.mjs:207-208`의 기대 문자열을 갱신합니다.
  - custom-preset 알림에 `←/→ Details`가 있고 `←/→:`가 없습니다.
  - 고칠 대상은 현재 grep 기준 `↑/↓:`, `←/→:`, `Rows \d`가 들어간 tui 테스트 전부입니다.
- [ ] **RED 확인**: `node --test tests/node/tui-render.test.mjs`가 FAIL이어야 합니다.
- [ ] **GREEN**: 위 범위를 구현합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{tui-render,tui-terminal,tui-setup,tui-app,tui-app-pty,tui-custom-preset,manifest}.test.mjs`
  - `node scripts/update-manifest.mjs --check`
- **Tester**: 필수(task 모드). PTY 문자열이 많습니다.
- **커밋**: `feat(tui): 키 힌트 콜론과 page 위치 표기를 줄이기`

### Task A5: 렌더 기반 (`rowSpans`, BASIC role, `PLATFORM_ACCENTS`, `motion` 전달)

**목표·범위**: 도식 색을 그릴 수 있는 공통 경로를 만듭니다. 이 task에는 도식 사용처가 없습니다.

**수용 기준**: AC-D4(formatLine·renderScreen 부분), AC-D9(repaint 생략의 전제)

**수정 허용 경로**
- `lib/color/palette.mjs`
- `lib/tui/render.mjs`
- `lib/tui/terminal.mjs`
- `lib/tui/interface.mjs`
- `MANIFEST.sha256`
- `tests/node/tui-render.test.mjs`
- `tests/node/tui-terminal.test.mjs`
- `tests/node/tui-app.test.mjs` (Orchestrator 개정: `renderBody` 인자 객체 전체 비교 기대값에 `motion` 추가)

**선행 task**: A4

**Interfaces**
- Produces
  - `palette.mjs`
    - `export const PLATFORM_ACCENTS = Object.freeze({codex:{rgb:[94,196,214],role:'accentCodex',strong:'accentCodexStrong'}, claude:{rgb:[217,119,87],…'accentClaude'…}, gemini:{rgb:[167,139,250],…}, grok:{rgb:[203,213,225],…}, other:{rgb:[150,170,160],role:'accentOther',strong:'accentOtherStrong'}})`
    - `export function platformAccent(id:string) -> entry` (모르는 id는 `other`)
    - `export function mixColor(from:number[], to:number[], t:number) -> number[]`
  - `terminal.mjs` BASIC에 다음을 추가합니다.
    - `accentCodex:'36'`, `accentCodexStrong:'1;96'`
    - `accentClaude:'91'`, `accentClaudeStrong:'1;91'`
    - `accentGemini:'35'`, `accentGeminiStrong:'1;95'`
    - `accentGrok:'37'`, `accentGrokStrong:'1;97'`
    - `accentOther:'2'`, `accentOtherStrong:'1'`
    - `diagramMuted:'2'`, `diagramWarn:'33'`, `diagramWarnStrong:'1;33'`, `diagramLink:'32'`
    - `flowHead:'1;97'`, `flowTail1:'97'`, `flowTail2:'97'`, `hub:'1;92'`
  - `formatLine`: 16색에서 `BASIC[run.code16Role ?? run.role]`을 씁니다(PJ3).
  - `renderScreen(screen)`이 `screen.rowSpans: Array<Array<{from,to,role,fg?,bold?,dim?,code16Role?}>|undefined>`를 받습니다.
    - 열 기준은 여백 2칸을 뺀 위치입니다.
    - 선택 행 분기(101행) 다음, rowKinds 분기 앞에 칠합니다.
    - `add()`가 `dim`과 `code16Role`을 받고 run 병합 조건에 넣습니다.
    - 74행에서 빈 행을 끼울 때 `rowSpans`도 같은 자리에 splice합니다.
  - `interface.mjs` menu
    - `renderBody?.({selected,blink,frame,motion:session.motion===true,...viewport})`
    - body에 `rowSpans`가 있으면 `screen.rowSpans=body.rowSpans`

**TDD**
- [ ] **RED** `tui-render.test.mjs`
  - `renderScreen({title:'T',rows:['ab'],rowSpans:[[{from:0,to:1,role:'accentCodex',fg:[94,196,214],dim:true}]],showSelection:false})`의 styles 첫 본문 줄 run이 `{from:2,to:3,role:'accentCodex',fg:[94,196,214],dim:true}`를 포함합니다.
  - rowKinds 때문에 빈 행이 끼어들어도 span이 원래 텍스트 줄에 남습니다.
  - `platformAccent('nope').role === 'accentOther'`
- [ ] **RED** `tui-terminal.test.mjs`
  - `formatLine('ab',{runs:[{from:0,to:1,role:'accentCodexStrong',fg:[94,196,214],bold:true}]},'16')`가 `'\x1b[0;1;96ma\x1b[0mb'`로 시작합니다.
  - `code16Role:'accentClaudeStrong'`과 `role:'flowTail2'`이면 16색에서 `1;91`을 씁니다. (Review Focus 5)
  - truecolor에서 `38;2;94;196;214`가 나옵니다.
  - `'none'`에서는 입력 문자열 그대로 나옵니다.
  - 가짜 session에서 `motion:true`이면 renderBody 인자의 `motion===true`입니다.
- [ ] **RED 확인**: 두 파일이 FAIL이어야 합니다.
- [ ] **GREEN**: 위 Interfaces를 구현합니다. `render.mjs`의 기존 `mix`는 `mixColor`로 바꿔 써도 됩니다(동작 동일).
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{tui-render,tui-terminal,tui-setup,tui-app,manifest}.test.mjs`
  - `node scripts/update-manifest.mjs --check`
- **Tester**: 이 task 단독으로는 선택입니다. A6에서 묶어 검증해도 됩니다. Orchestrator가 판단합니다.
- **커밋**: `feat(tui): 행별 색 구간과 플랫폼 색 표 추가`

### Task A6: 허브 카드 도식 재작성 (정적 형태와 색)

**목표·범위**: A.4.2–A.4.6을 구현합니다. 흐름은 아직 없고 `flowElapsed`는 항상 `null` 정지 표현입니다.

**수용 기준**: AC-D1, AC-D2, AC-D3, AC-D4, AC-D5, AC-D6, AC-D9(정지 표현), AC-D10(compact·guard)

**수정 허용 경로**
- `lib/tui/diagram.mjs`
- `lib/tui/setup.mjs`
- `MANIFEST.sha256`
- `tests/node/tui-render.test.mjs`
- `tests/node/tui-setup.test.mjs`
- `tests/node/tui-app.test.mjs`
- `tests/node/tui-app-pty.test.mjs`

**선행 task**: A5

**Interfaces**
- Produces(`diagram.mjs`)
  - `export function cardGeometry(w:number) -> {w, bw:w+4, c:floor(bw/2), X:[c, bw+2+c, 2(bw+2)+c], M:X[1], left:[X[i]-c…], right:[left[i]+bw-1…]}`
  - `export function diagramRows(roleRows, {columns=80, rows=24, selectedRole, blink, blocked=new Set(), footerRows=6, registry, flowElapsed=null}) -> {mode:'full'|'compact'|'guard', rows:string[], rowSpans:Array<Array<span>>}`
    - `blink`는 받기만 하고 쓰지 않습니다.
    - `rowSpans.length === rows.length`
- 규칙(spec의 값 그대로)
  - 카드 폭
    - `w = max(20, cells(label)+6, cells(model), cells(platform+' · '+effort))`
    - 상한 `cap = floor((columns-3-4)/3)-4`, `w = min(w, cap)`
  - full 조건: `cap >= 18`, `columns-3 >= 3*(w+4)+4`, `11+footerRows+5 <= rows`를 모두 만족합니다.
  - (Orchestrator 개정, spec A.4.2 보강) 모델이 아닌 필드도 상한 안에 들어가야 full입니다: 모든 카드에서 `cells(label)+6 <= cap`이고 `cells(platform+' · '+effort) <= cap`. 하나라도 넘으면 compact입니다. 자르기는 모델에만 적용합니다.
  - guard: `columns<40 || rows<16`
  - 그 밖은 compact입니다.
  - 상한에 걸리면 모델만 `…`로 자릅니다.
  - 행 r0–r10의 글리프는 A.4.2 그대로입니다.
    - 위 줄 카드: `╭─ label ─…╮`, 아래 테두리의 `X`에 `┬`
    - 아래 줄 카드: 위 테두리의 `X`에 `┴`, 아래 테두리에 `╰─ label ─…╯`
    - 선택 카드: `┏━┓┃┗┛`, 연결점 `┯`/`┷`, 라벨 앞 `> `
    - 차단: 라벨 뒤 ` !`
    - r4: `X0`에 `╰`, `M`에 `┼`, `X2`에 `╯`. r6: 같은 자리에 `╭`, `┼`, `╮`
    - r5: `M-7` 열에서 `✦ Orchestrator`
- span(PJ4, PJ5)
  - 비선택 카드: 테두리 `accent.role`+`dim`, 라벨 `accent.strong`+`bold`, 플랫폼 이름 `accent.role`
  - `·`와 effort: `diagramMuted` `[128,128,128]`
  - 버스·연결점: `diagramLink` `[36,140,106]`
  - 선택 경로(접근 셀): `strong`+`bold`. 차단이면 `diagramWarnStrong`
  - `✦`: `sparkle` `[110,231,183]`
  - `Orchestrator`: `hub` `[110,231,183]` bold
  - compact: 플랫폼 열 accent, effort 열 `diagramMuted`, 차단 라벨 `diagramWarn`
- compact 열 정렬
  - 열 폭은 각 열의 최대 폭 + 2입니다.
  - 넘치면 모델 열을 최소 4칸까지 `…`로 줄이고, 그다음 플랫폼 열을 줄이고, 마지막으로 행 전체에 `shorten`을 적용합니다.
  - rows 끝에는 기존처럼 빈 행 하나를 둡니다.
- `setup.mjs` renderBody
  - `flowElapsed:null`을 넘깁니다(A7에서 교체).
  - 선택 기준 행은 `state.selected<3?0:10`입니다(179행의 `8`을 `10`으로).
  - `rowSpans`를 `[...diagram.rowSpans(본문 몫), ...controls.map(()=>undefined)]`로 만들어 rows와 같은 offset으로 잘라서 돌려줍니다.

**TDD**
- [ ] **RED** `tui-render.test.mjs`. 152–320행의 옛 박스, `effort: `, compact, blink 기대값을 교체합니다.
  - `full 80x24 hub cards match the approved mockup`(AC-D1)
    - fixture: Scouter codex `gpt-5.5` low, Architect codex `gpt-6.2-sol` high, Planner claude `opus` high, Implementer·Tester codex `gpt-6.2-sol` medium, Reviewer claude `opus` high, `selectedRole:1`
    - 기대: `mode==='full'`, `rows.length===11`, `rows`가 spec A.4.1 A 목업 11줄에서 각 줄 앞 2칸을 뺀 값과 `deepEqual`
    - footerRows 6·7·8(알림 0–2행)에서도 full입니다.
  - AC-D2: blink true/false, flowElapsed null/0/7에서 `rows`가 같습니다.
  - AC-D3: `rows[7][12]==='┴'`, `rows[10].startsWith('╰─ Implementer ')`, `rows[4]`의 12·38·64열이 `╰┼╯`, `rows[6]`이 `╭┼╮`
  - AC-D4
    - `rows[1]`의 Codex 카드 테두리 span role이 `accentCodex`이고 dim입니다.
    - Claude 카드는 `accentClaude`입니다.
    - `registry`에 gemini·grok 역할이 있으면 `accentGemini`/`accentGrok`입니다.
    - 모르는 id는 `accentOther`입니다.
    - effort span은 `diagramMuted`입니다.
  - AC-D6
    - 40자 모델 id는 카드 안에서 `…`로 끝납니다.
    - 열 수가 cap<18이 되면 `mode==='compact'`입니다.
  - AC-D5
    - 72×24에서 compact 행이 A.4.3 형식이고 열이 정렬되며 ` !`가 붙습니다.
    - 50열에서 모델 열이 `…`로 줄어듭니다.
    - 39×24와 80×15에서 guard입니다.
  - AC-D10: compact와 guard의 `rowSpans`가 `flowElapsed` 0과 5에서 같습니다.
  - Review Focus 2: 80×22에서 알림 0이면 full이고, 알림 2이면 `11+8+5>22`라서 compact입니다.
- [ ] **RED** `tui-setup.test.mjs`. 250–257행과 551–556행을 갱신합니다.
  - Reviewer를 고르면 스크롤 기준 행이 10이고 선택 카드가 보입니다.
  - renderBody의 `rowSpans.length`가 rows와 같습니다.
- [ ] **RED 확인**: 두 파일이 FAIL이어야 합니다.
- [ ] **GREEN**: `diagram.mjs`를 다시 쓰고 `setup.mjs`를 연동합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{tui-render,tui-setup,tui-app,tui-app-pty,tui-terminal,manifest}.test.mjs`
  - `node scripts/update-manifest.mjs --check`
- **고정 소비자**: `tui-app.test.mjs:448-460`, `tui-app-pty.test.mjs`(도식 문자열)
- **Tester**: 필수(task 모드). 스냅샷과 PTY 확인이 필요합니다.
- **커밋**: `feat(tui): 역할 도식을 허브 카드로 다시 만들기`

### Task A7: 선택 경로 흐름 애니메이션

**목표·범위**: A.4.7을 구현합니다.

**수용 기준**: AC-D7(a)–(g), AC-D8, AC-D9, AC-D10(컨트롤 행)

**수정 허용 경로**
- `lib/tui/diagram.mjs`
- `lib/tui/setup.mjs`
- `MANIFEST.sha256`
- `tests/node/tui-render.test.mjs`
- `tests/node/tui-setup.test.mjs`
- `tests/node/tui-terminal.test.mjs`
- `tests/node/tui-app-pty.test.mjs`

**선행 task**: A6

**Interfaces**
- Produces(`diagram.mjs`)
  - `export function flowSteps(geometry, index:0..5) -> Array<Array<[row:number, col:number]>>`
    - 접근 구간 A
      - `(r4,M)`에서 `X[i]` 쪽으로 한 셀씩 가고, 마지막에 `(r3,X[i])`
      - 아래 줄 카드는 r4→r6, r3→r7
    - 궤도 구간 O(PJ6)
      - 연결점에서 둘레를 따라 L(왼쪽 먼저)과 R(오른쪽 먼저) 두 방향의 셀 목록을 만들고, 각각 처음 `O=bw+2`개를 씁니다.
      - 단계 k의 원소는 `[L[k-1], R[k-1]]`이고, 같은 셀이면 하나만 둡니다.
      - 아래 줄 카드는 r3→r7, r2→r8, r1→r9, r0→r10
  - `export function flowPhase(T:number, elapsed:number) -> {F, period, p, head:number[], tail1:number[], tail2:number[], spark:boolean}`
    - `F=ceil(T/3)`, `period=F+4`, `p=elapsed mod period`
    - 이동 구간 `p<F`: `s(q)=min(T-1,3q+2)`이고 `s(-1)=s(-2)=-1`
      - `head=[s(p)]`
      - `tail1 = s(p-1)+1 … s(p)-1`
      - `tail2 = s(p-2)+1 … s(p-1)`
    - 휴지 구간 `p≥F`: `head`, `tail1`, `tail2` 모두 빈 배열
    - `spark = p<2 && p<F`
- `diagramRows` 색
  - `flowElapsed`가 숫자이고 선택 역할이 있을 때만 흐름 span을 냅니다.
  - 흐름 색
    - head: `flowHead`, `fg=mixColor(accent,[255,255,255],0.7)`, bold
    - tail1: `flowTail1`, 0.4
    - tail2: `flowTail2`, 0.15, `code16Role=<경로 strong>`
    - 차단 카드는 accent를 `[251,191,36]`(`diagramWarnStrong`)로 씁니다.
  - 우선순위: head > tail1 > tail2 > Strong > `diagramLink`
  - 흐름 span은 셀 글자가 U+2500–U+257F일 때만 냅니다(J22).
  - `spark`면 `(r5,M-7)`의 `✦`에 `flowHead`를 칠합니다.
- `setup.mjs` renderBody
  - `ui.menu` 호출 전에 루프 지역 변수 `let flowStart=0, flowSelected;`을 둡니다.
  - renderBody 안에서 `state.selected!==flowSelected`이면 `flowSelected=state.selected; flowStart=state.frame`으로 다시 잡습니다.
  - `flowElapsed = state.motion ? state.frame-flowStart : null`

**TDD**
- [ ] **RED** `tui-render.test.mjs`. `g=cardGeometry(20)`으로 둡니다.
  - (a) 접근 구간
    - `flowSteps(g,i).length`가 i=0..5에서 `[54,28,54,54,28,54]`입니다.
    - `flowSteps(g,0)[0]`은 `[[4,38]]`, `[26]`은 `[[4,12]]`, `[27]`은 `[[3,12]]`입니다.
    - `flowSteps(g,1)`의 처음 두 단계는 `[[4,38]]`, `[[3,38]]`입니다.
    - `flowSteps(g,3)[27]`은 `[[7,12]]`입니다.
  - (b) 궤도 구간
    - `flowSteps(g,0)[28]`은 `[[3,11],[3,13]]`입니다.
    - 마지막 단계는 `[[0,11]]`(한 셀)입니다. `flowSteps(g,3)`의 마지막은 `[[10,11]]`입니다.
    - 궤도 셀(인덱스 28–53)의 합집합이 51개로 서로 다르고, `(3,12)`를 포함하지 않습니다.
    - 팔 L은 `(3,11)…(3,0),(2,0),(1,0),(0,0),(0,1)…` 순서입니다.
  - (c)–(e) 위상
    - `flowPhase(54,0)`은 `{F:18,period:22,p:0,head:[2],tail1:[0,1],tail2:[],spark:true}`와 같습니다.
    - `flowPhase(54,1)`은 head `[5]`, tail1 `[3,4]`, tail2 `[0,1,2]`, spark true입니다.
    - `flowPhase(54,2).spark`는 false입니다.
    - `flowPhase(54,17).head`는 `[53]`입니다.
    - `flowPhase(54,18).head`는 `[]`입니다(휴지).
    - `flowPhase(54,22).p`는 0입니다.
    - `flowPhase(28,0)`은 F 10, period 14입니다.
  - (f) `flowElapsed`가 라벨 셀(`r0`의 `A` 글자 위치)을 head로 지나는 프레임에도, 그 셀에는 flow span이 없습니다.
  - (g) 차단된 Architect를 선택하면 접근 셀이 `diagramWarnStrong`이고, head fg가 `mixColor([251,191,36],[255,255,255],0.7)`입니다.
  - AC-D2와 AC-D10
    - `flowElapsed` 0–30에서 `rows`가 같습니다.
    - `selectedRole:undefined`이면 flow role span이 0개입니다.
    - compact에서도 flow role span이 0개입니다.
  - AC-D9: `flowElapsed:null`이면 접근 셀은 Strong이고 flow role span이 0개입니다.
- [ ] **RED** `tui-setup.test.mjs` AC-D8
  - 가짜 ui의 renderBody를 `{selected:1,frame:9,motion:true}`, 이어서 `{selected:4,frame:9,motion:true}`로 호출합니다.
  - 두 번째 결과의 head가 step 2 셀(아래 가운데 카드 기준 궤도 첫 단계 `(r7,37)`·`(r7,39)`)이고 `flowHead`입니다. (Orchestrator 개정: 가운데 카드의 접근 구간은 `(r6,38)`·`(r7,38)` 두 셀이므로 step 2는 궤도 첫 단계입니다.)
  - `motion:false`이면 flow span이 없습니다.
  - Review Focus 3: 컨트롤 행(index 6)에서 카드로 돌아오면 p=0입니다. resize로 columns 72→80→100을 번갈아 써도 예외가 없습니다.
- [ ] **RED** `tui-terminal.test.mjs`
  - `NO_COLOR`일 때 같은 screen을 연속 repaint하면 두 번째 출력이 쓰이지 않습니다.
  - 무색 출력에 색 SGR(`/\x1b\[[0-9;]*m/`)이 0개입니다. (Review Focus 5) (Orchestrator 개정: 화면 동기화·줄 지우기 제어 시퀀스는 base부터 있는 동작이라 셈에서 뺍니다.)
- [ ] **RED 확인**: 세 파일이 FAIL이어야 합니다.
- [ ] **GREEN**: 위 Interfaces를 구현합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{tui-render,tui-setup,tui-terminal,tui-app,tui-app-pty,manifest}.test.mjs`
  - PTY: `TERM=dumb` 경로 포함(AC-D9). 기존 `tui-app-pty`에 사례가 없으면 추가합니다.
  - `node scripts/update-manifest.mjs --check`
- **Tester**: 필수(task 모드). 위상과 둘레 계산 위험 때문입니다. 수동 확인(spec A.10의 네 환경)은 선택입니다.
- **커밋**: `feat(tui): 선택 카드로 향하는 경로 흐름 애니메이션`

### Task A8: watch 머리글의 모델과 effort

**목표·범위**: A.6.1–A.6.3

**수용 기준**: AC-W1, AC-W2, AC-W4

**수정 허용 경로**
- `lib/models/display-name.mjs`
- `lib/watch/anchor-store.mjs`
- `lib/watch/index.mjs`
- `lib/watch/watcher.mjs`
- `lib/watch/render.mjs`
- `MANIFEST.sha256`
- `tests/node/model-display-name.test.mjs`
- `tests/node/watch-render.test.mjs`
- `tests/node/watch-watcher.test.mjs`
- `tests/node/watch-cli.test.mjs`

**선행 task**: A7 (MANIFEST 순서 때문입니다. 내용상으로는 독립입니다.)

**Interfaces**
- Produces
  - `display-name.mjs`: `export function modelDisplayName(id:string) -> string`
    - 마지막 `/` 뒤만 씁니다.
    - `[...]` 꼬리와 `^\d{8}$` segment를 버립니다.
    - `-`로 나누고, 연속된 `^\d+$` segment는 `.`로 잇습니다.
    - `gpt`는 `GPT`로, 다른 문자 segment는 첫 글자만 대문자로 씁니다.
    - 공백으로 잇습니다.
    - 결과가 비면 `sanitizeText`를 거친 원문을 씁니다. `lib/watch/policy.mjs`의 `sanitizeText`는 import하지 않고 인자 없이 동작해야 하므로, 이 모듈은 문자열 정리만 합니다. sanitize는 render 쪽에서 합니다.
  - `anchor-store.mjs`: `export async function loadWatchModelSettings({homes, registry=DEFAULT_PLATFORM_REGISTRY, readText=f=>fsp.readFile(f,'utf8')}) -> {composite: Record<'arc_*', {platform,model,effort}>|null, standalone: Record<platformId, Record<'arc_*', {model,effort}>>}`
    - composite: `resolveDispatchStore`와 같은 마커 검증으로 고른 anchor 하나의 `activeConfigPath`를 읽어 `parseRoleRoutingConfig(text,{runtimePlatforms:registry})`의 roles를 씁니다.
    - standalone: 각 home의 `skills/arc/models.toml`에 `resolveModelSettings(loadModelConfig(text,id,{runtimePlatforms:registry}),{runtimePlatforms:registry}).roles`를 적용합니다. effort 키는 `effortField(id,{runtimePlatforms:registry})`입니다.
    - 실패한 항목은 비워 두고, throw나 notice를 내지 않습니다.
  - `watcher.mjs`
    - `createWatcher({…, modelSettings})`를 받습니다.
    - normalize 루프(234행 부근, `if(!inside)continue` 앞)에서 `e.kind==='settings'`이면 `row.observedModel = e.model ?? row.observedModel`, `row.observedEffort = e.effort ?? row.observedEffort`로 갱신합니다.
    - `kind==='agent'`이고 `role`이 있는 이벤트를 push할 때 필드별로 병합합니다.
      - `headerModel = observedModel ?? composite['arc_'+role]?.model(플랫폼이 같을 때) ?? standalone[platform]?.['arc_'+role]?.model`
      - `headerEffort`도 같은 순서입니다.
  - `index.mjs`: followWatch에서 `createWatcher` 앞에 `loadWatchModelSettings`를 한 번 `await`하고 결과를 넘깁니다.
  - `render.mjs` `renderHuman`
    - `roleName`과 `event.headerModel`이 있으면 접미 `` ` - ${modelDisplayName}` `` + (effort가 있으면 `` ` (${effort})` ``)를 만듭니다.
    - 색 있음: `roleBadge()` 뒤에 `paint(suffix,'2')`를 붙입니다.
    - 무색: `roleName+suffix`
    - `canWrap`일 때 남은 폭이 8 미만이면 접미를 생략하고, 넘치면 `…`로 자릅니다.
    - `renderJson`의 필드 목록은 바꾸지 않습니다.

**TDD**
- [ ] **RED** 신규 `model-display-name.test.mjs`(AC-W2)
  - 입출력 7쌍이 spec A.6.3 표와 같습니다.
  - 추가 사례: `openai/gpt-5.5`→`GPT 5.5`, `opus[1m]`→`Opus`, `''`→`''`
- [ ] **RED** `watch-render.test.mjs`. 190–212행 부근에 추가합니다.
  - 무색, 폭 120, `{kind:'agent',role:'planner',platform:'codex',headerModel:'gpt-6.2-sol',headerEffort:'medium',text:'hi'}`의 결과에 `PLANNER - GPT 6.2 Sol (medium)`이 들어 있습니다.
  - effort가 없으면 `PLANNER - GPT 6.2 Sol`, 모델이 없으면 `PLANNER`만 있습니다.
  - 색 있음이면 배지 뒤에 `\x1b[2m - GPT 6.2 Sol (medium)\x1b[0m`이 옵니다.
  - wrap 모드, 폭이 좁으면 `…`로 자릅니다. 남은 폭이 8 미만이면 접미가 없습니다.
  - `kind:'user'`에는 접미가 없습니다.
- [ ] **RED** `watch-watcher.test.mjs`(AC-W1)
  - Codex transcript에서 `thread_settings_applied`(model `gpt-6.2-sol`, effort `high`) 뒤의 agent 이벤트가 `headerModel`·`headerEffort`를 가집니다. verbose가 아니어도 그렇습니다.
  - 관찰값이 없으면 composite 값을 씁니다. 플랫폼이 다르면 composite를 무시하고 standalone을 씁니다.
  - Claude settings는 model만 있으므로 effort는 설정 파일에서 채웁니다(필드별 병합).
  - Review Focus 4
    - hidden 행이나 범위 밖에서 온 settings도 상태를 갱신합니다.
    - 손상된 `models.toml`을 `loadWatchModelSettings`에 주면 `standalone[id]`가 없고 throw하지 않습니다.
- [ ] **RED** `watch-cli.test.mjs`(AC-W4): 같은 fixture에서 `--json` 출력이 변경 전 기대 문자열과 바이트 단위로 같습니다(`headerModel` 미포함).
- [ ] **RED 확인**: 네 파일이 FAIL이어야 합니다.
- [ ] **GREEN**: 위 Interfaces를 구현합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{model-display-name,watch-render,watch-watcher,watch-cli,watch-import-graph,watch-markdown,manifest}.test.mjs`
  - `node scripts/update-manifest.mjs --check`
- **관련 테스트와 이유**: `watch-import-graph`가 금지 import를 고정합니다.
- **Tester**: 필수(task 모드). 여러 파일을 잇는 데이터 경로입니다.
- **커밋**: `feat(watch): 역할 배지 옆에 모델과 effort 표시`

### Task A9: AGENT/USER 색 교환

**목표·범위**: `render.mjs:36`의 `tagColor`에서 `user:'32'`, `agent:'1;97'`로 바꿉니다. `bodyColor`는 고치지 않습니다.

**수용 기준**: AC-W3, AC-W4

**수정 허용 경로**
- `lib/watch/render.mjs`
- `MANIFEST.sha256`
- `tests/node/watch-render.test.mjs`
- `tests/node/watch-markdown.test.mjs`
- `tests/node/watch-cli.test.mjs`

**선행 task**: A8

**TDD**
- [ ] **RED**
  - `tagColor({kind:'user'})==='32'`, `tagColor({kind:'agent'})==='1;97'`
  - `bodyColor` user `'32'`, agent `'97'`
  - 다른 종류(prompt, tool 등)의 값은 그대로입니다.
  - `watch-markdown.test.mjs:135-149`의 baseCode 기대값과 `watch-cli.test.mjs:252-253,297-299`를 갱신합니다.
- [ ] **RED 확인**: FAIL이어야 합니다.
- [ ] **GREEN**: 값 두 개를 바꿉니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{watch-render,watch-markdown,watch-cli,manifest}.test.mjs`
  - `node scripts/update-manifest.mjs --check`
- **Tester**: 선택. 값 교체뿐입니다. Orchestrator가 판단합니다.
- **커밋**: `feat(watch): AGENT와 USER 색 맞바꾸기`

---

# Part B

### Task B1: 설계 대화 순서, 짧은 경로, 시작 요약, brief 금지, builder check(필요할 때만), 적응 목록

**목표·범위**: B.4.1–B.4.4, B.4.6

**수용 기준**: AC-G1, AC-G2, AC-G3, AC-G4, AC-G6, AC-G7, AC-G8

**수정 허용 경로**
- `shared/skill/references/planning-common.md`
- `shared/skill/references/coordination-common.md`
- `claude/skill/references/planning.md`, `codex/skill/references/planning.md`, `gemini/skill/references/planning.md`, `grok/skill/references/planning.md`
- `lib/prompts/agent-fragments.json`
- `lib/policy/role-policy.json`
- `shared/skill/runtime/role-policy.json`
- `MANIFEST.sha256`
- `tests/node/fixtures/rule-pins.json`
- `tests/test_arc_policy.py` (Orchestrator 개정: 이동한 규칙을 플랫폼 원문에서 찾던 `test_author_judgments_not_open_decisions_under_full_auto`와 `test_document_omissions_and_implementer_gate_remain`을 공용 텍스트를 합친 문서 기준으로 바꿉니다. 갱신 pin에 RP-645(checklist 구절)와 RP-678(Full Auto 링크)을 더합니다.)

**선행 task**: A2 이후 어느 시점이든 됩니다. 이 plan의 순서는 A9 다음입니다. `rule-pins.json`, `coordination-common.md`, MANIFEST를 순서대로 쓰기 위해서입니다.

**정확한 문구**

(1) `planning-common.md`에 새 절 `<a id="design-conversation"></a>` / `### Design conversation`을 넣습니다. 위치는 `#planner-drafting-preparation-and-consolidated-feedback` 절 끝(45행 문단 뒤), `#architectural-start-confirmation` 앞입니다.
- 첫 문단: 플랫폼 27행 문장 그대로
- 그다음 "Follow this order:"와 번호 목록
  1. Restate: restate the request in your own words and report the facts found; when the user's reason is unknown, ask one open question without options.
  2. Approach selection: when a choice is open, show 2–3 approaches in a separate response with a recommendation and a selection question. DO NOT write a document that assumes an approach before the user selects it.
  3. Section playback: present each section in 200–300 words ending with a confirmation question, adding a text sketch for screens. When the shape is the user's decision and no visual companion offer has been made yet, return the offer first as a separate message under [visual companion](arc-visual-companion.md#visual-companion).
  4. Start summary (Architectural) or short design (Bounded).
  5. Document.
  6. For Architectural specs, Orchestrator's [builder check](planning.md#builder-check) during save and review when needed.
- 그다음 "Rules:"와 기존 규칙 1–8
  - 기존 문장 그대로 옮기고, 규칙 8의 링크만 `planning.md#full-auto-run-mode`로 바꿉니다(PJ12).
  - 규칙 4는 다음으로 바꿉니다.
    > 4. Short path and opt-out: only when no choice is open, one reasonable approach exists and the reason the others do not fit fits in one line, the first response MAY carry a short design and ask for approval (Architectural: a short start summary and ask for start confirmation). The short path is separate from difficulty levels. When the user says to just proceed, stop asking, decide the remaining items as author judgments and list them in the final design or start summary.

(2) 네 플랫폼 `planning.md` 24–36행은 다음 네 줄만 남깁니다.
```
<a id="design-conversation"></a>
### Design conversation

Shared text for this section: [planning-common.md#design-conversation](planning-common.md#design-conversation). It applies here exactly as if written in place.
```
같은 파일의 `### Architectural start confirmation` 절(38–41행) 뒤에 다음 절을 추가합니다(PJ11).
```
<a id="builder-check"></a>
### Builder check

Shared text for this section: [planning-common.md#builder-check](planning-common.md#builder-check). It applies here exactly as if written in place.
```

(3) `planning-common.md:51`
- `path/depth/risk judgment,` 뒤에 `selected approach and the user's selection basis (or, on the short path, the one-line reason the others do not fit),`를 넣습니다.

(4) `planning-common.md:52` 끝에 다음 문장을 더합니다.
> When an approach choice was open and no user selection is recorded, Orchestrator does not request start confirmation and first obtains the approach-selection response.

(5) `planning-common.md:45`
- `Architectural plan drafting starts only after the spec is saved, reviewed and revised and its reviewed path`를 `Architectural plan drafting starts only after the spec is saved, reviewed and revised, including Orchestrator's builder check when needed, and its reviewed path`로 바꿉니다.

(6) `planning-common.md:42` checklist
- `completeness;` 뒤에 `builder check (Architectural spec: performed when needed under [builder check](planning.md#builder-check), or its skip reason recorded);`를 넣습니다.

(7) `planning-common.md`에 새 절 `<a id="builder-check"></a>` / `### Builder check`를 넣습니다. 위치는 `#architectural-start-confirmation` 절 뒤, `#difficulty-levels` 앞입니다. 내용은 번호 목록 1–9입니다.
1. Scope: Architectural specs only, and only when needed. Bounded short designs, Spike, the direct path (F1–F8) and Small have no builder check.
2. When needed: during save and review Orchestrator performs it when at least one applies: the review checklist shows places an implementer would have to guess (an undefined contract, path or criterion, or sections that contradict each other); the spec defines a shared contract across several parts or components; or a decision changed in the spec stage after the design conversation, or Orchestrator's direct revision was large. Otherwise skip it and record "builder check skipped: <one-line reason>" in the spec's decision record.
3. Notice: when spec drafting starts, Orchestrator tells the user that during save and review it may, when needed, reread the document as the person who will plan the build and bring questions back once.
4. Performer: Orchestrator performs it itself and assigns no other role or subagent. The criterion is the prompt text of `references/builder-check-prompt.md`, reading DOMAIN as the relevant field (upstream: "Without a subagent tool, read the document as that builder yourself.").
5. Timing: within Orchestrator's save and fixed-checklist review of the Architect's first spec draft, finished before the plan Planner is assigned.
6. Method: reread the saved file from the start, not conversation memory, and find only places that must be guessed and would change the plan if guessed wrong. Sort them into already answered (the conversation or project has the answer; put it in the document), minor (a reasonable implementer could decide it and the deliverable does not change; decide it as Orchestrator's judgment and record ID, judgment and reason in the decision record) and user decision (only the user can answer and the result changes; gather them by importance into one user message). When nothing remains, record "nothing important left".
7. Revision and questions: Orchestrator directly revises and rereviews the same spec. Ask the user-decision group once and record the answers in the spec; new product decisions outside approved scope still need user input first. The round happens once; DO NOT repeat the builder check. When an answer changes the design direction itself, return to the Architect path under the existing rules.
8. Approval attachment: judgments made in the builder check join the [combined approval](planning.md#architectural-combined-approval) attachment list.
9. Role fragments are unchanged by the builder check.

(8) `coordination-common.md:79` 문단 끝에 다음을 더합니다.
> DO NOT send a drafting brief that requires a complete spec before the open approach selection and start confirmation (Bounded: design approval), a finished document containing the approach comparison, or a design that assumes an approach the user has not selected. Architect receiving such a brief points out the order violation and returns the next design conversation response in order.

(9) `coordination-common.md:35`
- `…, preserving upstream text.` 뒤에 다음을 더합니다.
  > Mappings: builder check → Orchestrator rereads the saved spec as that builder during save and review when needed (upstream "read the document as that builder yourself"), [planning.md#builder-check](planning.md#builder-check); visual companion → [arc-visual-companion.md](arc-visual-companion.md); design conversation order → [planning.md#design-conversation](planning.md#design-conversation).

(10) `agent-fragments.json:78`
- `For a clear request, the first response MAY be a short design for approval;`를 다음으로 바꿉니다.
  > Only when no choice is open, one reasonable approach exists and the reason the others do not fit fits in one line, the first response MAY be a short design for approval (Architectural: a short start summary);

(11) `role-policy.json` `planning.planner-brief` 문장 세 곳: spec B.4.1 표와 B.4.4-11 표의 "바꿀 문장"을 글자 그대로 적용합니다. 첫 행은 J-T8 개정 문장입니다(끝 "when needed:"). 셋째 문장은 "…including Orchestrator's builder check and its applied revision when one was needed, and its path, version and SHA-256 are fixed"입니다.

**TDD**
- [ ] **RED** `rule-pins.json`
  - 갱신
    - RP-040(Architect fragment): 짧은 경로 구절을 (10)으로 교체
    - `4. Short path and opt-out…` pin(9395행): 새 규칙 4
    - Start summary pin(5472행): (3) 반영
    - RP-598(8709행): (6) 반영
    - 9664행 pin: (5) 반영
  - 그대로 둠: `not extra agents` pin(4519행, `planning-common.md:28` 변경 없음)
  - 신규(다음 빈 번호부터)
    - doc `planning`: 순서 2번 문장, 순서 6번 문장, (4)의 문장, builder check 2번의 "Otherwise skip it…" 문장, 4번의 "assigns no other role or subagent" 문장, 7번의 "DO NOT repeat the builder check" 문장
    - doc `coordination`: (8)의 두 문장, (9)의 Mappings 문장
    - platforms는 네 개 모두
- [ ] **RED 확인**: `node --test tests/node/rule-pins.test.mjs`가 FAIL이어야 합니다.
- [ ] **GREEN**: (1)–(11)을 적용합니다. 순서는 네 `planning.md` 직접 수정 → `role-policy.json` → 재생성입니다.
- [ ] **재생성**
  - `node scripts/update-role-policy.mjs` (네 `planning.md` 관리 구역)
  - `node scripts/update-runtime-assets.mjs`
  - `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{rule-pins,role-policy,agent-fragments,runtime-assets,manifest,parity-check,instruction-language,superpowers}.test.mjs`
  - `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p test_arc_policy.py` (부재 정규식 회귀, 실패는 **Baseline** 규칙으로 분류)
  - `node scripts/update-role-policy.mjs --check`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`
  - AC-G1 grep(J-T5 범위): `grep -rnE "clear enough|For a clear request" shared/skill claude/skill codex/skill gemini/skill grok/skill claude/agents codex/agents gemini/agents grok/agents lib/prompts lib/policy`가 0건이어야 합니다.
  - AC-G4 grep: builder check를 하위 에이전트에 배정하는 문구가 없는지 `grep -rniE "builder check.*(subagent|Planner|Scouter|Reviewer)"`로 보고 문맥을 확인합니다. "assigns no other role or subagent"만 남아야 합니다.
  - AC-G8: `git show --stat <B1 커밋>`을 B.5 변경 없음 목록과 대조합니다(Orchestrator가 커밋 뒤에 수행).
- **고정 소비자**
  - `rule-pins.json`
  - 네 `planning.md` 관리 구역
  - `shared/skill/runtime/role-policy.json`
  - MANIFEST
  - `role-policy.test.mjs` 286–296행(분할 구절 유지 확인)
- **Tester**: 필수(task 모드). 정책 생성물 확인과 Python 실패 분류가 필요합니다.
- **커밋**: `docs(planning): 설계 대화 순서와 필요할 때 하는 builder check를 지침에 추가`

### Task B2: visual companion 보강

**목표·범위**: B.4.5 (a)–(d)와 Architect 조각 66행

**수용 기준**: AC-G5, AC-G7, AC-G8

**수정 허용 경로**
- `shared/skill/references/arc-visual-companion-common.md`
- `lib/prompts/agent-fragments.json`
- `MANIFEST.sha256`
- `tests/node/fixtures/rule-pins.json`

**선행 task**: B1

**정확한 문구**
- 14행 bullet 뒤에 다음 세 bullet을 넣습니다.
  - (b) "- Preview location: pass `vc` under the host-provided session temporary directory as `--project-dir`; without one, use an OS temporary directory outside the repository and worktree, or run without `--project-dir`. Use a location inside the repository only when the user explicitly chooses it, then follow the upstream `.gitignore` guidance."
  - (c) "- If bash or node cannot run, continue with text sketches and tell the user in one line; DO NOT change permissions or the sandbox."
  - (d) "- NEVER commit mockup files; record decisions in the spec."
- 17행 (a)를 다음으로 바꿉니다.
  > 1. At the first moment a screen, layout, flow or shape the user will see becomes a user decision, Architect MUST return a visual question (just in time, not in advance) with reason, options, user decision and complete content draft; no screen writing, server/browser operation or approval request.
- `agent-fragments.json:66`의 `For a useful visual question, return`을 다음으로 바꿉니다.
  > At the first moment a screen, layout, flow or shape the user will see becomes a user decision, return a visual question in the response body with
  - 문장 뒷부분 `the reason, question/options, complete content draft and user decision point.`은 유지합니다.
  - `DO NOT write screens`는 `DO NOT write screens or files`로 바꿉니다.

**TDD**
- [ ] **RED**: (a)–(d) 각 문장과 조각 66행 새 앞 구절을 신규 pin으로 넣습니다(doc `arc-visual-companion`과 `agent:architect`, platforms 네 개). FAIL을 확인합니다.
- [ ] **GREEN**: 위 문구를 적용합니다.
- [ ] **재생성**: `node scripts/update-manifest.mjs`
- [ ] **필수 검사**
  - `node --test tests/node/{rule-pins,agent-fragments,instruction-language,manifest,superpowers}.test.mjs`
  - `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests -p test_arc_policy.py`
  - `node scripts/update-manifest.mjs --check`
  - AC-G8: `git show --stat` 대조
- **Tester**: 선택. 문구와 pin만 바뀝니다. B1 Tester 결과가 정상이면 생략할 수 있고, Orchestrator가 판단합니다.
- **커밋**: `docs(visual): visual companion 제안 시점·위치·실패·커밋 규칙 보강`

---

## 전체 검증 계획

### Final Tester (final 모드, 모든 task 수용 뒤)

- **전체 회귀**
  - `npm test` (`node --test tests/node/*.test.mjs`)
  - `PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests` (실패는 **Baseline** 규칙으로 분류)
- **계약 검사 스크립트**
  - `node scripts/update-manifest.mjs --check`
  - `node scripts/update-runtime-assets.mjs --check`
  - `node scripts/update-role-policy.mjs --check`
  - `node scripts/check-installer-parity.mjs --complete`
- **계약 테스트**
  - 정책·문서: `rule-pins`, `role-policy`, `agent-fragments`, `composite-instructions`, `instruction-language`, `superpowers`, `test_arc_policy.py`
  - 생성물·패키지: `runtime-assets`, `manifest`, `parity-check`, `package`, `release-artifact`, `installed-layout-golden`
  - watch: `watch-import-graph`
- **PTY 확인**: `tui-app-pty`, `tui-terminal-pty`
- **grep 확인**: AC-G1 금지 문구 0건, `max_total_subagents` 요구 0건

### 여러 task가 겹치는 파일 (재확인 대상)

| 파일 | 쓰는 task |
|---|---|
| `lib/tui/setup.mjs` | A3 → A6 → A7 |
| `lib/tui/render.mjs` | A4 → A5 |
| `lib/tui/interface.mjs` | A4 → A5 |
| `lib/tui/diagram.mjs` | A6 → A7 |
| `lib/watch/render.mjs` | A8 → A9 |
| `coordination-common.md` | A2 → B1 |
| `agent-fragments.json` | B1 → B2 |
| `rule-pins.json` | A2 → B1 → B2 |
| `MANIFEST.sha256` | 모든 구현 task |
| tui 테스트 파일 | A1, A3–A7 |

- `shared/skill/runtime/*`: A1(모듈 2개), B1(`role-policy.json`)

모든 task가 순차이므로 병렬 충돌은 없습니다. final에서 전체 재검사로 겹침을 확인합니다.

### 잠정 trigger 판단

- 전체 회귀는 final 모드에서 1회 실행합니다.
- task별 대체 검사는 각 task "필수 검사"의 `node --test` 파일 목록과 생성물 `--check`입니다. 이유: 변경 파일의 직접 소비자를 grep으로 찾아 넣었고, 공유 생성물은 `--check`로 결정적으로 검증되기 때문입니다.
- 다음 경우에는 Orchestrator가 해당 task 범위의 추가 회귀를 승인하는 것을 권합니다.
  - task 모드 Tester에서 기준선 밖 실패가 나온 경우
  - A1에서 upgrade·consumer 테스트가 간헐적으로 실패하는 경우

### Final Reviewer

모든 task가 수용되고 final Tester(새 실패와 간헐 실패의 처리 포함)가 끝난 뒤, 전체 변경을 한 번 독립 검토합니다.
- 중점: 위험이 중간인 부분(limits v2 호환, ledger 문구, 네 플랫폼 정책 문서 대칭), Review Focus 5항목, AC-G9 한계 명시 확인
- 검토 지적은 Implementer → Reviewer 재확인으로 처리하고 Tester는 다시 배정하지 않습니다. 고친 내용은 재확인이 끝날 때까지 커밋하지 않고, 수용한 뒤 후속 커밋 1개로 만듭니다.

### 한계 (AC-G9)

Part B의 텍스트 테스트는 문구가 있는지만 증명합니다. 실제 Architect와 Orchestrator가 그대로 행동하는지는 다음 설계 대화에서 사용자가 관찰해야 확인됩니다(operator-attested). 최종 보고에 이 한계를 적어야 합니다.

---

## 자기 검토

1. **spec 대응**
   - A.4 → A5·A6·A7, A.5 → A1(TP6)·A3(TP2·TP4)·A4(TP1·TP3), TP5 → 변경 없음 확정, A.6 → A8·A9, A.7 → A1·A2
   - B.4.1–B.4.4·B.4.6 → B1, B.4.5 → B2
   - AC는 모두 task에 매핑했습니다. AC-L7·AC-G7은 각 task의 재생성 단계와 `--check`, AC-G8은 B 커밋 대조, AC-G9는 final 보고가 맡습니다.
   - J-T8(필요 판단 기준 세 가지, 생략 이유 기록, "when needed" 문장)은 B1의 (1) 6번, (5), (6), (7) 1·2·3번, (9), (11)에 반영했습니다.
   - 빠진 항목은 없습니다.
2. **단계 점검**
   - 문서 task에는 정확한 문구를 넣었습니다(spec이 방향만 준 곳은 PJ2).
   - 코드 task에는 시그니처, 값, 테스트 단언을 넣었습니다.
   - 함수 본문은 위상·둘레 알고리즘만 서술했습니다(PJ6).
   - "적절히" 같은 결정 없는 줄이 남아 있지 않은지 확인했습니다.
3. **타입 일관성**
   - 이름이 task 사이에서 같은지 확인했습니다: `cardGeometry`, `flowSteps`, `flowPhase`, `diagramRows`(A6·A7), `platformAccent`·`mixColor`·`PLATFORM_ACCENTS`(A5→A6·A7), `code16Role`(A5→A7), `headerModel`·`headerEffort`(A8 watcher→render), `loadWatchModelSettings`(A8), `readHostLimits -> {maxConcurrent}`(A1)
4. **Review Focus**: 다섯 항목의 테스트가 A1, A6, A7, A8, A5·A7의 RED 단계에 있습니다.
5. **비율**
   - 본문은 spec보다 짧거나 비슷한 수준입니다. 코드 블록은 앵커 문구뿐입니다.
   - 문서 문구 인용이 길어진 이유는 rule-pins 대상 문장을 Implementer가 정확히 써야 하기 때문입니다.

### Orchestrator 검토 결과

- PJ9: 개정(A4에서 `←/→: Details`도 바꿈).
- PJ1(TP6를 A1에 넣음): 수용.
- Part B를 Part A 뒤에 두는 순서: 수용(`rule-pins` ID 순서 유지).
