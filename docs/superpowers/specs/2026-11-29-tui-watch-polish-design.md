# TUI·watch 다듬기, 서브에이전트 총 개수 제한 삭제, 설계 대화 지침 보강 설계

- 경로: `docs/superpowers/specs/2026-11-29-tui-watch-polish-design.md`
- 작업 위치: worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/tui-watch-polish`, 브랜치 `feat/tui-watch-polish`, 기준 HEAD `504d0eda`(내용은 master와 같음)
- 경로: Architectural(A2). spec과 plan을 한 번에 승인받는 대상입니다.

## 0. 문서 구성과 결정 출처

- **Part A (TUI·watch·limits)**
  - `arc watch` 머리글의 모델 표시와 색 교환
  - TUI 역할 도식 재디자인과 선택 경로 애니메이션, 그 밖의 다듬기
  - 서브에이전트 총 개수 제한 삭제
- **Part B (설계 대화 지침 보강)**
  - Architect가 brainstorming 절차를 항상 따르도록 지침을 고칩니다.
  - Part A와는 서로 독립입니다. 수용 기준, 테스트, plan task를 따로 둡니다.
- **결정 출처**
  - 사용자 결정: Part A는 Q1·Q2·Q3·J7·M1, Part B는 Q-G1과 play back 1–4 확인입니다. 모두 Orchestrator가 사용자 답을 원문 그대로 전달했습니다.
  - Q-G4·Q-G5: Orchestrator가 사실을 기록했습니다.
  - 작성자 판단: 결정 기록에 J 번호로 구분했습니다.
- **이번 세션에서 소급 적용한 brainstorming 절차** (Part B가 고치려는 이탈이 이 문서에서도 일어났으므로 기록합니다)
  - Part A 첫 초안은 접근을 고르기 전에 A안을 전제로 쓰였습니다. 원인은 처음부터 완전한 spec을 요구한 brief였습니다. 그 뒤 사용자가 Q1(A)을 골랐습니다.
  - 가운데 카드 흐름(Q3)은 접근 세 가지를 별도 메시지로 보이고 선택받았습니다.
  - visual companion 제안은 사용자가 수락했고, 목업으로 비교했습니다.
  - Part B는 되짚기, 접근 선택(Q-G1), 부분별 play back 1–4, 시작 요약과 시작 확인 순서로 진행했습니다.
  - builder check: spec v3를 저장한 뒤(SHA-256 d7bbcee5…) Orchestrator가 당시 규칙(B.4.4 개정 전 안)에 따라 새 Planner로 수행했습니다.
    - 질문 3건은 spec 작성자 Architect가 분류했습니다: 이미 답함 1건(BC1), 작성자 판단 2건(J-T4, J-T5), 사용자 결정 0건.
    - 승인된 J-T2를 BC1에 따라 개정하고 사용자에게 알렸고, 사용자 이의는 없었습니다.
    - 그 뒤 사용자 지시("builder check는 Planner에게 위임하지 말고 Architect가 스스로 판단해서 spec 수정하도록 해줘")에 따라 수행자를 Architect로 바꾸는 개정 초안이 나왔습니다. 적용 전에 사용자가 다시 지시했습니다("builder check는 저장과 검토 과정에서 Orchestrator가 할 수 있도록 해줘"). 그래서 최종 수행자는 Orchestrator입니다(PB2).
    - 최종 개정(B.4.4)에 대해서는 Orchestrator가 저장·검토 중 builder 관점으로 1회 점검했습니다. 결과는 결정 기록 BC2에 있습니다.
    - 질문 라운드는 1회로 끝났습니다.

---

# Part A. TUI·watch·limits

## A.1 의도

1. `arc watch`: 역할 배지 옆에 실제 모델과 effort를 흐린 글씨로 보입니다. 예: `IMPLEMENTER - GPT 6.2 Sol (medium)`. `AGENT`와 `USER`는 라벨 색과 본문 색을 모두 서로 맞바꿉니다.
2. TUI의 어색한 부분을 다듬습니다. 특히 Configure 역할 도식이 "너무 딱딱하고 단순하다"는 지적에 따라 다시 디자인합니다. 카드를 선택하면 Orchestrator에서 카드로 향하는 선의 움직임을 보입니다.
3. Configure의 `Total subagents`를 삭제하고 총 생성 개수를 무제한으로 합니다. 동시 제한(`max_concurrent_subagents`)은 유지합니다.

## A.2 목표·비목표·반목표

- **목표**
  - 80x24에서 full 도식이 보입니다.
  - 플랫폼별 색을 씁니다.
  - 선택한 카드가 사라지지 않습니다.
  - 선택 경로와 카드 테두리를 따라 빛이 흐릅니다.
  - 무색이나 모션이 없는 환경에서도 선택과 차단을 구분할 수 있습니다.
  - watch 머리글에 모델과 effort를 보입니다.
  - total 제한을 설정, 런타임, 프롬프트 정책, 생성물 모두에서 없앱니다.
- **비목표**: 다음은 바꾸지 않습니다.
  - `--json` 출력 계약
  - watch `PLATFORM_COLORS`
  - 역할 편집기 흐름
  - routing JSON과 models.toml 형식
  - Esc 동작
  - 결과 문구의 이모지
  - 상태 어휘의 대소문자
  - 터미널 타이머 주기(`frameMs` 80ms, `refreshMs` 600ms)
- **반목표**: 다음 중 하나라도 생기면 실패입니다.
  - 옛 3키 `limits.toml`을 가진 설치가 깨집니다.
  - 80x24에서 compact로만 보입니다.
  - 무색 환경에서 선택 카드를 구분할 수 없습니다.
  - 동시 제한이 풀립니다.
  - 애니메이션 때문에 행 문자열이 프레임마다 바뀝니다.

## A.3 제약

- 화면 문자열은 `escapeTerminalText`를 거칩니다. 터미널 명령은 `terminal.mjs`만 냅니다.
- 폭은 `cellWidth` 규칙을 따릅니다.
  - 새 글리프는 U+2500–U+259F 박스 문자와 `✦`만 씁니다.
  - 모호 폭 문자(`▶`, `●`, `◆` 등)는 쓰지 않습니다.
- `renderScreen`은 행마다 2칸 여백을 두고 마지막 열을 비웁니다. 그래서 80열에서 도식이 쓸 수 있는 폭은 77칸입니다.
- 플랫폼 대칭 원칙: 색은 플랫폼 id로 찾고, 모르는 플랫폼은 중립색을 씁니다.
- 생성물 재생성
  - runtime 사본: `scripts/update-runtime-assets.mjs`
  - MANIFEST: `scripts/update-manifest.mjs`
- Python 테스트는 `PYTHONDONTWRITEBYTECODE=1`로 실행하고, 기준선 실패 대조표와 비교합니다.

## A.4 역할 도식 재디자인

### A.4.1 접근 비교 (Q1: 사용자 결정 A)

**A. 허브 카드(채택)**
- 지금의 3+3 배치와 Orchestrator 허브를 유지합니다.
- 둥근 카드에 2줄을 넣습니다: 플랫폼, `모델 · effort`. (2026-11-30 사용자 개정, 이전: 모델 / `플랫폼 · effort`)
- 아래 줄 카드는 라벨이 아래 테두리에 오는 거울 배치라서 연결선이 끊기지 않습니다.
- 높이는 11행입니다(현행 13행).

```
  ╭─ Scouter ────────────╮  ┏━ > Architect ━━━━━━━━┓  ╭─ Planner ────────────╮
  │ Codex                │  ┃ Codex                ┃  │ Claude               │
  │ gpt-5.5 · low        │  ┃ gpt-6.2-sol · high   ┃  │ opus · high          │
  ╰───────────┬──────────╯  ┗━━━━━━━━━━━┯━━━━━━━━━━┛  ╰───────────┬──────────╯
              ╰─────────────────────────┼─────────────────────────╯
                                 ✦ Orchestrator
              ╭─────────────────────────┼─────────────────────────╮
  ╭───────────┴──────────╮  ╭───────────┴──────────╮  ╭───────────┴──────────╮
  │ Codex                │  │ Codex                │  │ Claude               │
  │ gpt-6.2-sol · medium │  │ gpt-6.2-sol · medium │  │ opus · high          │
  ╰─ Implementer ────────╯  ╰─ Tester ─────────────╯  ╰─ Reviewer ───────────╯
```

**B. 흐름 레일(기각)**: 9행입니다. 순서가 고정된 파이프라인처럼 오해되고, 모델 이름이 잘립니다.

```
  ✦ Orchestrator
  │
  ├─> Scouter          ─> Architect        ─> Planner
  │   Codex gpt-5.5       Codex gpt-6.2-sol   Claude opus
  │   low                 high                high
  ╰─> Implementer      ─> Tester           ─> Reviewer
      Codex gpt-6.2-sol   Codex gpt-6.2-sol   Claude opus
      medium              medium              high
```

**C. 표 대시보드(기각)**: 11행입니다. 딱딱함이 그대로이고 허브 개념이 사라집니다.

```
  ✦ Orchestrator
  ╭─────────────┬──────────┬───────────────┬─────────╮
  │ Role        │ Platform │ Model         │ Effort  │
  ├─────────────┼──────────┼───────────────┼─────────┤
  │ Scouter     │ Codex    │ gpt-5.5       │ low     │
  │ ...                                              │
  ╰─────────────┴──────────┴───────────────┴─────────╯
```

### A.4.2 full 모드 형태

**카드 크기**
- 내부 폭: `w = max(20, cells(label)+6, cells(platform), cells(model+' · '+effort))` (2026-11-30 개정)
- 상한: `floor((columns-3-4)/3)-4`. 상한이 18보다 작으면 compact로 갑니다.
- 카드 폭: `bw = w+4`
- full 모드에서는 모델 이름을 자르지 않습니다(2026-11-30 사용자 결정: "카드 크기를 높이, 너비 모두 늘려도 되니까 모델 이름이 다 나오도록"). `model · effort`가 폭 `w`를 넘으면 모델을 여러 줄로 나눕니다. 줄바꿈 위치는 폭 안의 마지막 `-`, `/`, `.`, `_`, `:` 뒤를 먼저 고르고, 없으면 글자 경계에서 나눕니다. ` · effort`는 마지막 모델 줄에 들어가면 붙이고, 아니면 다음 줄에 `· effort`로 둡니다. effort가 비면 모델만 씁니다. `effort: ` 접두는 없앱니다.
- 카드 내용 높이 `H`는 여섯 카드 중 가장 많은 내용 줄 수(최소 2: 플랫폼 1줄 + 모델 줄들)이며, 여섯 카드 모두 `H`로 그립니다. 도식 높이는 `2H+7`입니다(H=2이면 11행). 아래의 r 번호는 H=2 기준이며, 일반적으로 위 카드 아래 테두리는 `r(H+1)`, 버스는 `r(H+2)`, 허브는 `r(H+3)`, 아래 버스는 `r(H+4)`, 아래 카드 위 테두리는 `r(H+5)`, 아래 카드 아래 테두리는 `r(2H+6)`입니다. 흐름 경로와 둘레, 스크롤 기준 행도 이 일반식을 따릅니다.
- 라벨(`cells(label)+6`), 플랫폼 이름 또는 `· effort`가 상한을 넘는 카드가 하나라도 있으면 compact로 갑니다. full 모드에서는 아무 필드도 자르지 않습니다. full 높이 조건은 `2H+7+footerRows+5 <= rows`입니다. (2026-11-30 개정) 도식(또는 compact 표)과 Configure 메뉴 사이에는 빈 줄 1행을 두며, 이 행은 footerRows에 포함됩니다(2026-11-30 사용자 개정).

**행 번호(도식 기준, 0부터)**

| 행 | 내용 |
|---|---|
| r0 | 위 카드 위 테두리(라벨) |
| r1–r2 | 위 카드 내용 |
| r3 | 위 카드 아래 테두리(연결점) |
| r4 | 위 버스 |
| r5 | 허브 |
| r6 | 아래 버스 |
| r7 | 아래 카드 위 테두리(연결점) |
| r8–r9 | 아래 카드 내용 |
| r10 | 아래 카드 아래 테두리(라벨) |

**열 번호**
- `c = floor(bw/2)`, 카드 가운데 열 `X = [c, bw+2+c, 2(bw+2)+c]`, 허브 열 `M = X[1]`
- 카드 i의 왼쪽 모서리 열 `Lc_i = X[i]-c`, 오른쪽 모서리 열 `Rc_i = Lc_i+bw-1`
- 80열에서는 `bw=24`, `X=[12,38,64]`, `M=38`이고, 카드 열 범위는 0..23, 26..49, 52..75입니다.

**카드와 연결 모양**
- 위 줄 카드
  - 위 테두리에 라벨: `╭─ <label> ─…╮`
  - 아래 테두리의 `X`에 `┬`
- 아래 줄 카드
  - 위 테두리의 `X`에 `┴`
  - 아래 테두리에 라벨: `╰─ <label> ─…╯`
- r4는 `X[0]`의 `╰`, `M`의 `┼`, `X[2]`의 `╯`를 잇습니다. r6은 같은 자리에 `╭`, `┼`, `╮`입니다.
- r5의 `✦ Orchestrator`는 `M-7` 열에서 시작합니다.
- 선택한 카드
  - 테두리 전체를 굵은 선 `┏━┓┃┗┛`로 그리고, 연결점은 `┯` 또는 `┷`입니다.
  - 라벨 앞에 `> `를 붙입니다.
  - 모양은 `blink`, `frame`, 흐름 위상의 영향을 받지 않습니다.
- 차단된 역할: 라벨 뒤에 ` !`를 붙입니다.

**80x24 Configure 전체 화면**(알림 없음, Architect 선택)

```
Configure
  (도식 11행: A.4.1 A 목업)
  Hosts                 Claude, Codex
  Run mode              < Supervised >
  Language              < English >
  Concurrent subagents  5

  Apply — Mixed (Claude + Codex)
  Back

  ───────────────────────────────────────────────────────────── (79칸)
  ↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

합계 22행이고, 알림 2행까지 24행 안에 들어갑니다.

### A.4.3 compact 모드

- 역할 한 줄 형식을 정렬된 열로 바꿉니다. 열 폭은 각 열의 최대 폭에 2를 더한 값입니다.
- 폭이 넘치면 다음 순서로 줄입니다.
  1. 모델 열을 최소 4칸까지 `…`로 줄입니다.
  2. 플랫폼 열을 줄입니다.
  3. 행 전체에 `shorten`을 적용합니다.
- Orchestrator 행과 흐름 애니메이션은 없습니다(J5).

```
Configure
> Scouter      Codex   gpt-5.5      low
  Architect    Codex   gpt-6.2-sol  high
  Planner      Claude  opus         high
  Implementer  Codex   gpt-6.2-sol  medium
  Tester       Codex   gpt-6.2-sol  medium
  Reviewer !   Claude  opus         high
  Hosts                 Claude, Codex
  Run mode              < Supervised >
  Language              < English >
  Concurrent subagents  5

  Apply — Mixed (Claude + Codex)
  Back

  ! Reviewer: Claude - Unavailable (unauthorized)
  ────────────────────────────────────────────
  ↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

### A.4.4 모드 조건

- **full**: 두 조건을 모두 만족할 때입니다. `rows>=24` 조건은 삭제합니다(J4).
  - `columns-3 >= 3*(w+4)+4`이고 `w ≥ 18`
  - `11 + footerRows + 5 <= rows` (`footerRows` = 알림 행 수 + 컨트롤 6행)
- **guard**: `columns<40 || rows<16`
- **스크롤 기준 행**: 위 줄 카드를 선택하면 r0, 아래 줄 카드를 선택하면 r10입니다.

### A.4.5 색 체계

renderBody는 `rowSpans: Array<Array<{from,to,role,fg?,bold?,dim?}>>`를 돌려줍니다. 열 위치는 여백을 뺀 기준입니다.

| 대상 | role | truecolor/256 RGB | 16색 |
|---|---|---|---|
| Codex | `accentCodex` / `accentCodexStrong` | [94,196,214] | `36` / `1;96` |
| Claude | `accentClaude` / `accentClaudeStrong` | [217,119,87] | `91` / `1;91` |
| Gemini | `accentGemini` / `accentGeminiStrong` | [167,139,250] | `35` / `1;95` |
| Grok | `accentGrok` / `accentGrokStrong` | [203,213,225] | `37` / `1;97` |
| 모르는 플랫폼 | `accentOther` / `accentOtherStrong` | [150,170,160] | `2` / `1` |
| 카드 안 글자(플랫폼 이름, 모델, `·`, effort) | 기본 흰색(2026-11-30 개정, 이전: effort·`·`는 `diagramMuted`) | 터미널 기본 전경색 | 없음 |
| 차단 카드 테두리·라벨 | `diagramWarn` / `diagramWarnStrong` | [251,191,36] | `33` / `1;33` |
| 버스와 허브 쪽 선(선택 경로가 아닌 것) | 기본 흰색(2026-11-30 개정, 이전: `diagramLink` 초록) | 터미널 기본 전경색 | 없음 |
| 카드 테두리 위 연결점 `┬`/`┴`/`┯`/`┷` | 그 카드의 테두리 색(비선택: 플랫폼 색+dim, 선택: Strong, 차단: 경고색) (2026-11-30 개정) | 카드 테두리와 같음 | 카드 테두리와 같음 |
| 흐름 머리 | `flowHead` | `mix(accent,[255,255,255],0.7)` bold | `1;97` |
| 흐름 꼬리 1 | `flowTail1` | `mix(accent,[255,255,255],0.4)` | `97` |
| 흐름 꼬리 2 | `flowTail2` | `mix(accent,[255,255,255],0.15)` | 경로 Strong 코드 |
| `✦` | 흰색 bold(2026-11-30 개정, 이전: `sparkle` 초록) | 터미널 기본 전경색 | `1` |
| `Orchestrator` | 흰색 bold(2026-11-30 개정, 이전: `hub` 초록) | 터미널 기본 전경색 | `1` |

- 비선택 카드
  - 테두리: 플랫폼 색 + dim
  - 라벨: Strong
  - 플랫폼 이름, 모델, `·`, effort: 기본 흰색(2026-11-30 개정: 박스만 플랫폼 색)
- 선택 카드: 테두리와 라벨이 항상 Strong입니다. 선택 경로의 선(접근 셀)은 정지 상태에서 흰색 bold입니다(2026-11-30 개정, 이전: 경로 Strong). 흐름 머리·꼬리 색과 차단 경고색은 바꾸지 않습니다. 움직임은 A.4.7이 맡습니다. v1에 있던 blink 펄스는 폐지합니다.
- 무색(`NO_COLOR`, `TERM=dumb`): 색이 모두 빠집니다. 선택은 굵은 테두리와 `> `, 차단은 ` !`로 구분합니다.
- compact
  - 플랫폼 열: 플랫폼 색
  - effort 열: `diagramMuted`
  - 차단 라벨: `diagramWarn`
  - 선택 행: 기존 선택 배경을 우선합니다.
- 색 표는 `lib/color/palette.mjs`의 `PLATFORM_ACCENTS`에 둡니다(J3).

### A.4.6 렌더 경로 변경

- `lib/tui/interface.mjs:22`
  - renderBody의 `rowSpans`를 screen으로 넘깁니다.
  - 모션 여부를 renderBody에 알려야 하면 인자에 `motion`을 추가합니다(A.4.7.4).
- `lib/tui/render.mjs`
  - `rowSpans` 분기를 추가합니다. 여백만큼 +2 보정하고, run마다 `fg`·`bold`·`dim`을 적용합니다.
  - 74행에서 빈 행을 끼워 넣을 때 `rowSpans`도 함께 splice합니다.
- `lib/tui/terminal.mjs`: BASIC에 A.4.5의 role을 추가합니다.
- `diagramRows`
  - 입력: `{columns, rows, selectedRole, blocked, footerRows, registry, flowElapsed}`. `blink`는 받기만 하고 쓰지 않습니다. `flowElapsed`는 null이 될 수 있습니다.
  - 반환: `{mode, rows, rowSpans}`
- `lib/tui/setup.mjs` renderBody
  - `state.selected`가 바뀌면 `flowStart = frame`으로 다시 잡습니다.
  - `flowElapsed = frame - flowStart`를 넘깁니다. 모션이 꺼져 있으면 `null`을 넘깁니다.

### A.4.7 선택 카드 경로 흐름 애니메이션

**사용자 결정**
- 움직임 표현은 M1 색 혜성입니다. 글리프는 그대로 두고 색만 이동합니다.
- 가운데 카드 처리(Q3)는 P2 카드 테두리 한 바퀴이고, 모든 카드에 적용합니다.

#### A.4.7.1 경로 정의

흐름은 단계 `s = 0..T-1`로 진행합니다. 각 단계는 셀 1개 또는 2개입니다.

**(1) 접근 구간 A**: 허브에서 바깥쪽 순서로, 각 단계에 셀 1개입니다. 위 줄 카드를 기준으로 적었습니다.

| 선택 카드 | 셀 | 길이(80열) |
|---|---|---|
| 위 왼쪽 (Scouter) | `(r4,M)` → `(r4,M-1)` … `(r4,X[0])` → `(r3,X[0])` | 28 |
| 위 가운데 (Architect) | `(r4,M)` → `(r3,M)` | 2 |
| 위 오른쪽 (Planner) | `(r4,M)` → `(r4,M+1)` … `(r4,X[2])` → `(r3,X[2])` | 28 |

- 아래 줄 카드(Implementer, Tester, Reviewer)는 r4를 r6으로, r3을 r7로 바꿉니다.
- 일반식: `len(A) = |X[i]-M|+2`

**(2) 궤도 구간 O**: 연결점에 닿은 다음 단계부터 두 팔이 동시에 한 셀씩 나아갑니다. 단계 `s = len(A)-1+k`에서 `k = 1..O`이고, 각 단계는 팔 L의 셀과 팔 R의 셀 한 쌍입니다. 위 줄 카드 기준입니다.

| 팔 | 경로 | 셀 수(80열) |
|---|---|---|
| L | r3에서 `X-1`부터 `Lc`까지 왼쪽으로 | c개(12) |
| | 열 `Lc`를 따라 r2, r1, r0 | 3 |
| | r0에서 `Lc+1`부터 오른쪽으로 | |
| R | r3에서 `X+1`부터 `Rc`까지 오른쪽으로 | bw-1-c개(11) |
| | 열 `Rc`를 따라 r2, r1, r0 | 3 |
| | r0에서 `Rc-1`부터 왼쪽으로 | |

- 아래 줄 카드는 r3→r7, r2→r8, r1→r9, r0→r10으로 바꿉니다.
- 둘레 셀 수는 `P = 2bw+4`이고, `O = ceil((P-1)/2) = bw+2`입니다.
- 마지막 단계 `k=O`에서 두 팔이 같은 셀에 닿으면 그 셀 하나만 칠합니다. 80열에서는 위 줄 카드가 `(r0,X-1)`, 아래 줄 카드가 `(r10,X-1)`입니다.
- 팔 L 26셀과 팔 R 26셀은 이 한 셀에서만 겹치므로, 합하면 연결점을 뺀 둘레 51셀이 정확히 한 번씩 덮입니다.

**(3) 총 단계 `T = len(A) + O`** (80열)

| 카드 | T |
|---|---|
| 위·아래 왼쪽, 위·아래 오른쪽 | 54 |
| 위·아래 가운데 | 28 |

- 선택된 역할이 없으면(컨트롤 행 선택) 흐름이 없습니다.
- 허브 `✦` 셀(r5, `M-7`)은 출발 섬광 전용이고 단계에 넣지 않습니다.

#### A.4.7.2 표현 방식과 가운데 카드 처리 비교

| 안 | 내용 | 판정 |
|---|---|---|
| M1 | 글리프는 그대로, 경로 셀의 색만 이동 | **사용자 결정** |
| M2 | 머리 셀의 글리프를 바꿈 | 문자열이 바뀌어 기각 |
| M3 | 경로 전체 점멸 | 방향이 안 보여 기각 |
| P1 | 가운데 카드만 버스 양 끝에서 모임 | 출발점이 Orchestrator로 읽히지 않고 방향이 반대라 기각 |
| P2 | 연결점 도착 후 카드 테두리를 두 갈래로 한 바퀴, 모든 카드 | **사용자 결정** |
| P5 | 연결 테두리 한 줄 물결 | 사용자가 P2를 골라 기각 |

#### A.4.7.3 주기와 머리·꼬리 (J23, J19 수정)

**속도와 주기**
- 기존 Configure pulse 틱(80ms, `frame++`)을 그대로 씁니다.
- 속도는 프레임당 3단계로 일정합니다.
- 이동 프레임 수 `F = ceil(T/3)`, 휴지 4프레임, 주기 `F+4` 프레임입니다.

| 카드(80열) | F | 주기 |
|---|---|---|
| 양쪽 | 18 | 22프레임, 약 1.76초 |
| 가운데 | 10 | 14프레임, 약 1.12초 |

**위상**
- `p = flowElapsed mod (F+4)`
- 이동 구간(`p < F`)의 머리 단계는 `s(p) = min(T-1, 3p+2)`입니다. 단 `s(-1) = s(-2) = -1`로 둡니다.
  - 머리: 단계 `s(p)`의 셀(1개 또는 2개)
  - 꼬리 1: 단계 `s(p-1)+1 … s(p)-1`. 이번 프레임에 건너뛴 셀입니다.
  - 꼬리 2: 단계 `s(p-2)+1 … s(p-1)`
- 휴지 구간(`p ≥ F`): 머리와 꼬리가 없습니다. 접근 경로는 선택 카드의 Strong 색이고, 테두리는 원래 Strong입니다.
- `p ∈ {0,1}`이면 허브 `✦`를 `flowHead`로 칠합니다.

#### A.4.7.4 정지 표현 (J18)

- 모션이 꺼진 경우(`flowElapsed=null`) 경로 전체를 Strong 색으로 칠하고, 머리·꼬리·허브 섬광은 없습니다.
  - Configure는 `motion` 참일 때만 `frame`이 증가합니다(`interface.mjs:10,24`).
  - `motion = frameMs>0 && colorDepth!=='none'`이고(`terminal.mjs:36-39,98`), `TERM=dumb`이 아니면 `frameMs>0`입니다. 실제로는 모션이 꺼진 환경이 곧 무색 환경입니다.
- 무색: 경로를 표시하지 않습니다. 선택은 굵은 테두리와 `> `로 충분합니다.
- 기각 S2(경로를 굵은 글리프로 고정): 굵기가 섞인 글리프에 폰트 위험이 있고 고정 문자열이 늘어납니다.

#### A.4.7.5 문자열 불변

- 도식 `rows`는 `(roleRows, selectedRole, blocked, columns, rows)`로만 정해집니다.
- `frame`, `blink`, `flowElapsed`는 `rowSpans`에만 영향을 줍니다.
- 그래서 무색 환경에서는 프레임마다 출력이 같고, `draw(repaint)`가 다시 쓰지 않습니다.

#### A.4.7.6 색 규칙

- 우선순위: 머리 > 꼬리1 > 꼬리2 > 경로·테두리 Strong > `diagramLink`
- J22: 박스 문자(U+2500–U+257F)가 아닌 셀은 흐름 색을 칠하지 않습니다. 라벨 행(r0/r10)의 라벨 글자와 앞뒤 공백이 해당합니다. 이 셀들도 단계에는 포함되어 시간은 흐릅니다. 그래서 빛이 라벨 뒤로 지나가는 것처럼 보입니다.
- 차단된 카드를 선택하면 경로의 Strong은 `diagramWarnStrong`이고, 머리와 꼬리는 경고색에 흰색을 섞습니다.
- compact와 guard 모드, 컨트롤 행을 선택한 동안에는 흐름이 없고, `rowSpans`가 프레임과 무관합니다.

## A.5 기타 TUI 다듬기 (범위 고정)

| ID | 변경 | 위치 |
|---|---|---|
| TP1 | 힌트 콜론 제거: `↑/↓: Select` → `↑/↓ Select`, `←/→: Change` → `←/→ Change`. 모든 모드에 적용 | `render.mjs:12-18` |
| TP2 | Configure `Hosts: …`를 22칸 라벨 열로 정렬 | `setup.mjs:149` |
| TP3 | page 위치 표기 `Rows 1-3 of 3` → `1-3/3` | `interface.mjs:34` |
| TP4 | `Apply - <mode>` → `Apply — <mode>`. ` - Unavailable` 접미는 바꾸지 않음 | `setup.mjs:164` |
| TP5 | `viewportGuard`가 두 파일에서 같으면 `render.mjs` 공통 export로 합침. 다르면 변경 없음 | `diagram.mjs:17-23`, `custom-preset.mjs:31-37` |
| TP6 | Status 화면에서 `Total subagents` 행 삭제 | `mode.mjs:56` |

## A.6 watch 머리글과 색

### A.6.1 형식

- 색 있음: 배지 ` PLANNER ` 뒤에 흐린 접미(코드 `2`, J13) ` - GPT 6.2 Sol (medium)`를 붙입니다.
- 무색: `AGENT    PLANNER - GPT 6.2 Sol (medium)`
- 값이 일부만 있을 때
  - 모델만 있으면 ` - GPT 6.2 Sol`
  - 모델이 없으면 접미를 생략합니다.
- 줄바꿈 모드: `avail`을 넘으면 `…`로 자르고, 남은 폭이 8칸 미만이면 생략합니다.
- 적용 대상: `kind==='agent'`이고 배지가 있는 이벤트만입니다.

### A.6.2 모델 출처 우선순위 (필드별 병합)

1. 관찰값: 세션의 마지막 `settings` 이벤트입니다. `--verbose`와 무관하게 상태를 갱신합니다.
   - Codex: `model`, `reasoning_effort` (`normalize-codex.mjs:143`)
   - Claude: 첫 assistant `message.model` (`normalize-claude.mjs:168-170`)
2. composite 설정: routing JSON `config.roles[role]`입니다. 이벤트 플랫폼과 같을 때만 씁니다.
3. standalone 설정: 이벤트 플랫폼 home의 `skills/arc/models.toml`입니다.

- 설정 파일은 watch 시작 때 한 번 읽습니다(J16). 읽기에 실패하면 값이 없는 것으로 보고 notice를 내지 않습니다.
- 값은 내부 필드 `headerModel`·`headerEffort`로만 전달하므로 `--json` 출력은 그대로입니다(J14).

### A.6.3 표시명 규칙

신규 `lib/models/display-name.mjs`의 `modelDisplayName(id)`입니다.
1. 마지막 `/` 뒤만 씁니다. `[...]` 꼬리와 8자리 날짜 segment는 버립니다.
2. `-`로 나누고, 연속된 정수 segment는 `.`로 잇습니다.
3. `gpt`는 `GPT`로, 다른 문자 segment는 첫 글자만 대문자로 씁니다.
4. 결과가 비면 sanitize한 원문을 씁니다.

effort는 원문 소문자를 괄호 안에 씁니다.

| 입력 | 출력 |
|---|---|
| `gpt-6.2-sol` | `GPT 6.2 Sol` |
| `gpt-5.5` | `GPT 5.5` |
| `claude-opus-5-5` | `Claude Opus 5.5` |
| `claude-opus-4-5-20251101` | `Claude Opus 4.5` |
| `opus` | `Opus` |
| `gemini-4-neon` | `Gemini 4 Neon` |
| `grok-4.6` | `Grok 4.6` |

### A.6.4 AGENT/USER 색 교환 (Q2: 사용자 결정 b, 본문까지)

| 종류 | 현행 tag / body | 변경 tag / body |
|---|---|---|
| user | `1;97` / `97` | `32` / `32` |
| agent | `32` / `32` | `1;97` / `97` |

- 바꾸는 곳은 `lib/watch/render.mjs:36` `tagColor`의 두 값뿐입니다.
- `bodyColor`(40–43행)는 고치지 않습니다. 기존 파생 규칙이 그대로 위 body 값을 만듭니다.
- 마크다운 `baseCode`(89행)에도 이 값이 이어집니다.
- 다른 종류의 코드와 배지 색은 바꾸지 않습니다.

## A.7 총 개수 제한 삭제

### A.7.1 limits.toml 형식 (J7: 사용자 확인 L-B)

| 안 | 내용 | 판정 |
|---|---|---|
| L-A | version 1을 유지하고 2키로 씀 | 같은 version에 두 형식이 생겨 기각 |
| **L-B** | `version = 2`와 `max_concurrent_subagents`만 씀. v2(정확히 2키)와 v1(정확히 3키를 엄격 검증한 뒤 total 무시)을 읽음 | 채택 |
| L-C | sentinel 값으로 total 유지 | 기각 |

- `lib/limits.mjs` `resolveLimits`: `{version:2, max_concurrent_subagents}`를 돌려줍니다. 기본값은 5이고 total은 무시합니다.
- `lib/installer/limits.mjs`: v1과 v2를 분기해 검증합니다. `serializeLimits`는 `version = 2\nmax_concurrent_subagents = N\n`을 씁니다.
- 업그레이드 경로(`upgrade-state.mjs`, `upgrade.mjs`, `status.mjs`, `reapply.mjs`, `plan.mjs:16`)는 변경 없습니다. `parseLimits`를 거치기 때문입니다.
- `lib/runtime/role-dispatch-store.mjs` `readHostLimits`: v1과 v2를 엄격하게 읽고 `{maxConcurrent}`를 돌려줍니다. 다른 키, 중복 키, 다른 version은 거부합니다.

### A.7.2 런타임 검사

- `lib/runtime/role-routing.mjs:279`: 누적 `maxTotal` 조건을 삭제합니다.
- `role-bridge.mjs:210-211`, `role-dispatch-policy.mjs:88`: 변경 없음.
- runtime 사본과 MANIFEST를 다시 만듭니다.

### A.7.3 관리 옵션과 TUI

- `lib/management/operations.mjs:52,102`: `maxTotalSubagents` 읽기를 삭제합니다. 넘겨도 무시합니다(J9).
- `lib/installer/plan.mjs`: 44행을 삭제하고, 86행을 `ARC limits: concurrent N (policy: …/limits.toml)`로 바꿉니다.
- `lib/tui/setup.mjs`
  - Total 관련 키, 기본값, 컨트롤, `totalIndex`를 삭제합니다.
  - `concurrentIndex = hostsIndex+3`, `applyIndex = hostsIndex+4`

### A.7.4 프롬프트 정책 문서

`shared/skill/references/limits-common.md`

| 행 | 변경 |
|---|---|
| 8 | `version = 2`와 `max_concurrent_subagents` 요구, v1 total 무시, 기본값 `5`, "Total creation is unlimited" 명시 |
| 13–14 | "count every active descendant". 누적 환불 문장은 다음으로 바꿈: 같은 인스턴스 재사용에는 새 예약이 필요 없고, 새 인스턴스·재시도·교체에는 동시 예약이 필요함 |
| 19–20 | 동시 조건만 남김 |
| 27 | "unknown active capacity" |
| 34 | workflow 누적 문장 삭제, "`resume` rechecks `max_concurrent_subagents`", "counts as an active instance … native plus bridge active total", "`limits.toml` format is unchanged" 삭제 |

그 밖의 문서
- `shared/skill/references/coordination-common.md:28`: "active ledger/reservations"
- `{claude,codex,gemini,grok}/skill/references/limits.md:16`: "Limits and scheduling"
- `{claude,codex,gemini,grok}/skill/SKILL.md:47`: "active ledger"

## A.8 파일 변경 표

**변경**
- lib/tui: `diagram.mjs`(재작성), `setup.mjs`, `render.mjs`, `terminal.mjs`, `interface.mjs`, `mode.mjs`, `custom-preset.mjs`(TP5 조건부)
- `lib/color/palette.mjs`
- lib/watch: `render.mjs`, `watcher.mjs`, 설정값을 로딩하는 `index.mjs` 또는 `anchor-store.mjs`(어느 쪽인지는 Planner가 결정)
- limits: `lib/limits.mjs`, `lib/installer/limits.mjs`, `lib/installer/plan.mjs`, `lib/management/operations.mjs`, `lib/runtime/role-dispatch-store.mjs`, `lib/runtime/role-routing.mjs`
- A.7.4의 문서들

**신규**: `lib/models/display-name.mjs`

**재생성**: 해당 `shared/skill/runtime/*.mjs`, `MANIFEST.sha256`

**변경 없음**(괄호는 이유)
- `role-bridge.mjs`, `role-dispatch-policy.mjs` (동시값만 씀)
- 업그레이드와 상태 경로 (`parseLimits`가 흡수)
- `normalize-codex.mjs`, `normalize-claude.mjs` (이미 settings를 냄)
- watch `bodyColor` (파생 규칙으로 충분)
- routing JSON, models.toml, `--json`, watch `PLATFORM_COLORS`, README (total 언급 없음)
- (최종 리뷰 F1로 개정) 운영 문서 `docs/harness-operation.md`는 변경: 65행 Configure 기본값과 397행 예약 문장에 total이 남아 있어 삭제합니다.
- CLI 인자 (lib에 total 플래그 없음. `cli.test.mjs:8`은 Planner 확인)
- 터미널 타이머 주기, 패키지 버전

## A.9 수용 기준

| ID | 기준 | 검증 |
|---|---|---|
| AC-D1 | 80x24, 컨트롤 6행, 알림 0–2행에서 `mode:'full'`이고 11행이며, A.4.1 A 목업과 글자 단위로 같다 | unit `tui-render` 스냅샷 |
| AC-D2 | 선택 카드의 굵은 테두리와 `> 라벨`이 모든 `blink`/`frame`/`flowElapsed`에서 같고, `rows` 문자열이 이 값들과 무관하다 | unit(여러 프레임 비교) |
| AC-D3 | 아래 줄 카드는 위 테두리에 `┴`, 아래 테두리에 라벨이 있다. 버스 끝은 `╰ ┼ ╯` / `╭ ┼ ╮` | unit 스냅샷 |
| AC-D4 | `rowSpans`의 role과 색이 A.4.5와 같다. truecolor/256/16에서 색이 나오고 `none`에는 이스케이프가 없다 | unit `tui-render`, `formatLine` |
| AC-D5 | full 조건이 안 되면 A.4.3의 정렬 compact이고, ` !`와 `…` 규칙을 따른다. 40x16 미만이면 guard | unit `tui-setup` |
| AC-D6 | (2026-11-30 개정) full 모드에서 긴 모델 id는 자르지 않고 A.4.2 규칙으로 줄바꿈하며, 여섯 카드가 같은 높이 H를 쓰고 도식 높이는 `2H+7`이다. 상한이 18보다 작거나, 라벨·플랫폼·`· effort`가 상한을 넘거나, `2H+7+footerRows+5 > rows`이면 compact | unit |
| AC-D7 | (a) 80열에서 여섯 카드의 접근 셀이 A.4.7.1(1)과 같고 T가 54/28/54/54/28/54이다. (b) 궤도 두 팔의 셀 순서가 A.4.7.1(2)와 같고, `k=O`에서 위 줄은 `(r0,X-1)`, 아래 줄은 `(r10,X-1)` 한 셀이며, 둘레 51셀을 정확히 한 번씩 덮는다. (c) `F=ceil(T/3)`, 주기 `F+4`, `s(p)`·꼬리1·꼬리2 공식이 A.4.7.3과 같다. (d) 휴지 구간에 머리와 꼬리가 없다. (e) `p∈{0,1}`에서 `✦`가 `flowHead`다. (f) 박스 문자가 아닌 셀에는 흐름 색이 없다(J22). (g) 차단 카드를 선택하면 경고색 계열이다 | unit `tui-render`(카드·위상별 spans) |
| AC-D8 | 선택이 바뀐 다음 프레임에서 `p=0`이다 | unit `tui-setup` |
| AC-D9 | `flowElapsed=null`이면 정지 표현이다. 연속 프레임 출력이 같아 repaint가 생략된다. 무색에서는 경로 색이 없다 | unit `tui-terminal`/`tui-render`, PTY(`TERM=dumb`) |
| AC-D10 | compact, guard, 컨트롤 행 선택 중에는 흐름 spans가 없다 | unit |
| AC-P1 | TP1–TP6 문자열이 A.5와 같다 | unit, PTY |
| AC-W1 | 관찰값, composite 설정, standalone 설정 순으로 필드별 병합한 접미가 A.6.1 형식이고, 값이 없으면 접미가 없다 | unit `watch-render`, `watcher` |
| AC-W2 | A.6.3 표의 입력과 출력이 같다 | unit 신규 `model-display-name` |
| AC-W3 | tag가 user `32`, agent `1;97`이고, body와 마크다운 baseCode가 user `32`, agent `97`이다. 다른 종류는 그대로다 | unit `watch-render`, `watch-markdown`, `watch-cli` |
| AC-W4 | `--json` 출력이 바이트 단위로 같다 | unit `watch-cli` |
| AC-L1 | `serializeLimits`는 v2 2키를 쓴다. `parseLimits`는 v1(3키)과 v2를 받고 나머지는 거부한다 | unit |
| AC-L2 | `readHostLimits`는 v1과 v2에서 `{maxConcurrent}`를 내고, 알 수 없는 키와 version 3은 거부한다 | unit |
| AC-L3 | 같은 workflow에서 bridge를 몇 개 만들어도 `capacity_exhausted`는 동시 한도로만 난다 | unit `role-routing` |
| AC-L4 | 옛 3키 파일을 가진 설치에서 upgrade/status/reapply가 성공하고, 다음 쓰기에서 v2가 된다 | unit `upgrade-reapply`, `install-mode-models-upgrade`, consumer |
| AC-L5 | Configure와 Status에 `Total subagents`가 없고, 관리 옵션 `maxTotalSubagents`는 결과에 영향이 없다 | unit, PTY |
| AC-L6 | A.7.4가 반영되고, 정책 테스트와 rule-pins가 갱신되며, `max_total_subagents` 요구가 남지 않는다 | `tests/test_arc_policy.py`, `rule-pins.json` |
| AC-L7 | runtime 사본과 MANIFEST가 원본과 일치한다 | 동기화·MANIFEST 테스트 |
| AC-X1 | 동시 제한 동작(기본값 5, native 동시성, drift 검사)이 그대로다 | 기존 테스트 |

## A.10 검증과 바뀌는 고정 문자열

**바뀌는 고정 문자열**
- `tests/node/tui-render.test.mjs:152-320`: 박스, `effort: `, compact 형식, blink 소멸 기대값
- `tui-setup.test.mjs:250-257,551-556`, `tui-app.test.mjs:448-460`, `tui-app-pty.test.mjs`
- `↑/↓:` 힌트, `Rows a-b of n`, `Apply - `가 들어간 테스트 전부 (Planner가 grep으로 확정)
- watch: `watch-render.test.mjs:190-212`, `watch-markdown.test.mjs:135-149`, `watch-cli.test.mjs:252-253,297-299`
- limits: 단위 테스트들, `install-mode-models-upgrade`, `upgrade-reapply`, `consumer`, `npm-upgrade-consumer`, `cli.test.mjs:8`, `tests/node/fixtures/rule-pins.json:7600`, `tests/test_arc_policy.py:301`

**실행**
- 바뀐 Node 테스트 파일마다 `node --test <file>`
- Python은 `PYTHONDONTWRITEBYTECODE=1`로 실행하고 기준선과 비교
- runtime과 MANIFEST를 재생성한 뒤 동기화 테스트
- 전체 회귀는 최종 Tester의 final 모드에서만 실행

**수동 확인(선택)**
- 80x24 PTY에서 `COLORTERM=truecolor`, `TERM=xterm`, `NO_COLOR=1`, `TERM=dumb` 네 경우를 봅니다. 여섯 카드를 차례로 선택하며 흐름 방향, 궤도가 만나는 지점, 라벨 통과, 휴지, 재출발을 확인합니다.
- watch fixture로 머리글과 색을 확인합니다.

## A.11 위험

- **R1**: 업그레이드 직후 다시 설치하기 전까지 `activation_unverified`가 납니다. 기존 동작과 같습니다.
- **R2**: 다운그레이드하면 옛 `parseLimits`가 v2를 거부합니다. 사용자가 직접 고쳐야 합니다.
- **R3**: CJK 모호 폭 환경에서 박스 정렬이 깨질 수 있습니다. 기존 위험이고, M1은 글리프를 추가하지 않습니다.
- **R4**: 모르는 모델 id는 대문자 처리가 어색할 수 있습니다. 표시 전용입니다.
- **R5**: Claude의 effort는 설정값이라 실제와 다를 수 있습니다(J11).
- **R6**: 고정 문자열을 바꿔야 하는 테스트가 약 25개 파일입니다. `setup.mjs`에서 변경이 겹칩니다.
- **R7**: 16색에서 Claude 색 `91`이 오류 빨강과 비슷합니다. 차단은 노랑과 ` !`로 구분합니다.
- **R8**: 모션이 켜진 동안 이동 구간에는 80ms마다 출력합니다. 이동 비율은 양쪽 카드 18/22, 가운데 카드 10/14입니다. 휴지 구간에는 출력을 생략합니다. 느린 원격 터미널에서는 부담이 될 수 있습니다. 홈 wordmark 애니메이션과 같은 수준이고, 필요하면 속도나 휴지를 조정합니다(J23 범위).

## A.12 계획 단계 의존성

1. limits 핵심: `lib/limits.mjs`, `installer/limits.mjs`, `role-dispatch-store.mjs`, `role-routing.mjs`, runtime·MANIFEST 재생성. 이어서 관리 옵션과 `plan.mjs`
2. 1 이후: TUI 설정 제거(`setup.mjs`, `mode.mjs`), 프롬프트 문서와 pins
3. 렌더 기반(`rowSpans`, BASIC, `PLATFORM_ACCENTS`) → 도식 재작성과 `setup.mjs` 연동. 2와 같은 파일을 쓰므로 그다음에 순서대로
4. 3 이후: 경로 흐름 애니메이션(A.4.7)
5. TP1–TP5: 같은 파일은 순서대로
6. watch: 독립적이라 병렬로 가능
7. Part B는 Part A와 독립입니다. 다만 MANIFEST, rule-pins, runtime 재생성(`scripts/update-runtime-assets.mjs`)을 함께 쓰므로, 공유 파일을 고치는 순서는 plan에서 정합니다.

---

# Part B. 설계 대화 지침 보강

## B.1 의도

- 사용자 요청: "Architect가 brainstorming 스킬을 항상 따르도록 지침 수정 task도 포함해서 spec 작성해."
- 이번 세션의 이탈 네 가지:
  1. 접근을 고르기 전에 완전한 문서를 작성했습니다.
  2. 모양을 사용자가 정할 UI인데 목업을 제안하지 않았습니다.
  3. 프로젝트 규모인데 builder check를 하지 않았습니다.
  4. 부분별 play back이 없었습니다.
- 이것이 다시 생기지 않도록 지침의 구멍을 막습니다.

## B.2 목표·비목표·반목표

- **목표**
  - 설계 대화 순서를 고정합니다.
  - 짧은 경로 조건을 brainstorming 원문 수준으로 좁힙니다.
  - 시작 요약에 고른 접근을 기록합니다.
  - 접근을 고르기 전에 완전한 문서를 요구하는 brief를 금지합니다.
  - builder check 실행 담당과 절차를 정합니다.
  - 목업 제안 의무와 파일 위치·실패·커밋 규칙을 정합니다.
  - 네 플랫폼에 같은 문구를 적용합니다(host 중립).
- **비목표**
  - brainstorming 원문을 수정하지 않습니다.
  - 역할 권한 정책을 바꾸지 않습니다.
  - 실행 코드 검사를 추가하지 않습니다(접근 B 기각).
- **반목표**
  - 정상적인 짧은 경로나 사용자 opt-out까지 막히면 실패입니다.
  - builder check가 반복 라운드로 늘어나면 실패입니다.
  - 목업 파일이 저장소를 오염시키면 실패입니다.

## B.3 접근 (Q-G1: 사용자 결정 A)

| 안 | 내용 | 판정 |
|---|---|---|
| **A** | 지침 문구 보강, 문구 고정 테스트 | 채택: 원인이 순서 규칙의 구멍이라 효과 대비 비용과 위험이 가장 작음 |
| B | A에 단계 기록과 runtime 검사 추가 | 기각: 플랫폼 강제 수단이 없어 자기 신고가 되고, 코드가 늘며, 짧은 경로를 막을 위험이 있음 |
| C | brainstorming 원문 우선으로 재구성 | 기각: 계획 지침을 크게 다시 써야 해서 충돌 위험이 큼 |

## B.4 확정 내용

### B.4.1 설계 대화 순서와 짧은 경로 (play back 1 사용자 확인)

`shared/skill/references/planning-common.md`에 공유 절 `#design-conversation`을 신설합니다. 현재 `{claude,codex,gemini,grok}/skill/references/planning.md:24-36`의 규칙 1–8을 옮기고(J-T1) 다음을 더합니다.

- **순서**(feature/design/behavior 작업. Spike, 직접 경로(F1–F8), Small, 비행동 경로는 현행 유지)
  1. 되짚기: 요청을 자기 말로 바꿔 말하고, 찾은 사실을 알립니다. 이유를 모르면 선택지 없는 열린 질문 하나만 합니다.
  2. 열린 선택이 있으면 접근 2–3개를 별도 응답으로 보이고, 권장안과 선택 질문을 붙입니다. 사용자가 고르기 전에는 그 접근을 전제로 문서를 쓰지 않습니다.
  3. 부분별 play back: 200–300단어로 쓰고 확인 질문으로 끝냅니다. 화면이면 텍스트 스케치를 붙입니다. 모양을 사용자가 정해야 하는데 아직 목업 제안을 하지 않았다면, 제안을 먼저 별도 메시지로 보냅니다(B.4.5).
  4. 시작 요약(Architectural) 또는 짧은 설계(Bounded)
  5. 문서
  6. Architectural이면 Orchestrator가 저장·검토 중 필요할 때 builder check(B.4.4)
- **짧은 경로 조건**
  - 현행 "When the request is clear enough"를 다음으로 바꿉니다: 열린 선택이 없고, 합리적인 방법이 하나이며, 다른 방법이 맞지 않는 이유를 한 줄 적을 수 있을 때.
  - 짧은 경로는 첫 응답에서 짧은 설계나 짧은 시작 요약을 내는 방식입니다. 난이도 단계와는 별개입니다.
  - 사용자가 "그냥 진행"이라고 하면 질문을 멈추는 opt-out은 그대로 둡니다.
- **유지하는 규칙**: 응답 형태 한 가지, 질문 하나, 이유 먼저, 원문 그대로 전달, 공회전 금지, 재사용과 교정, Full Auto
- **플랫폼별 문서**: 네 플랫폼 `planning.md`는 `<a id="design-conversation">` 앵커와 "Shared text for this section: [planning-common.md#design-conversation](…)" 링크만 남깁니다.
- **Architect 조각**: `lib/prompts/agent-fragments.json:78`의 "For a clear request, the first response MAY be a short design for approval"을 같은 조건으로 바꿉니다.
- **정책 원본**(BC1, J-T2 개정): `lib/policy/role-policy.json`의 `planning.planner-brief`(459행)를 고칩니다.

  | 현재 문장 | 바꿀 문장 |
  |---|---|
  | "For design and brainstorming, follow planning.md's design conversation:" | "For design and brainstorming, follow planning.md's design conversation in its fixed order (restate, approach selection when a choice is open, section playback, start summary or short design, document, then, for Architectural specs, Orchestrator's builder check during save and review when needed:" |
  | "For a clear request, Architect MAY return a short design for approval at once;" | "Only when no choice is open, one reasonable approach exists and the reason the others do not fit fits in one line, Architect MAY return a short design (Architectural: a short start summary) at once;" |

  생성물을 다시 만듭니다.
  - 네 플랫폼 `planning.md` 관리 구역(claude는 128–138행): `scripts/update-role-policy.mjs`
  - `shared/skill/runtime/role-policy.json`: `scripts/update-runtime-assets.mjs`

### B.4.2 시작 요약과 시작 확인

- `planning-common.md:51`의 항목 목록에 "selected approach and the user's selection basis (or, on the short path, the one-line reason the others do not fit)"을 더합니다.
- `planning-common.md:52`: 열린 접근 선택이 있었는데 사용자 선택이 기록되지 않았으면 Orchestrator는 시작 확인을 요청하지 않고, 접근 선택 응답부터 받습니다.

### B.4.3 drafting brief 금지 조항

`coordination-common.md:79`(Drafting dispatch efficiency)에 더합니다.
- 다음 brief는 금지입니다.
  - 열린 접근 선택과 시작 확인(Bounded는 설계 승인) 전에 완전한 spec을 요구하는 brief
  - 접근 비교를 포함한 완성 문서를 요구하는 brief
  - 아직 고르지 않은 접근을 전제로 설계를 요구하는 brief
- Architect가 그런 brief를 받으면 순서 위반을 지적하고, 순서상 다음 설계 대화 응답을 반환합니다.

### B.4.4 builder check (play back 2 사용자 확인, 사용자 지시로 수행자 두 차례 개정)

`planning-common.md`의 Architectural 흐름에 `#builder-check` 단계를 신설합니다. builder check는 Orchestrator가 spec을 저장하고 검토하는 과정의 일부입니다.

1. **적용 범위**: Architectural spec에만, 필요할 때 수행합니다(사용자 결정, J-T8). Bounded 짧은 설계, Spike, 직접 경로, Small에는 적용하지 않습니다(brainstorming.md:214-217, 241-243).
   - **판단**: Orchestrator가 저장·검토 중 판단합니다. 다음 중 하나라도 해당하면 수행합니다.
     - 검토 checklist에서 구현자가 추측해야 할 곳(정의되지 않은 계약·경로·기준, 서로 어긋나는 절)이 보입니다.
     - spec이 여러 부분이나 여러 컴포넌트에 걸친 공유 계약을 정의합니다.
     - 설계 대화 뒤 spec 단계에서 결정이 바뀌었거나, Orchestrator 직접 개정이 컸습니다.
   - 해당하지 않으면 생략하고, 결정 기록에 "builder check 생략: <이유 한 줄>"을 남깁니다.
2. **사전 알림**: spec 작성에 착수할 때 Orchestrator가 사용자에게 알립니다. 저장·검토 때 필요하면 "계획을 세울 사람" 관점으로 문서를 다시 읽고, 질문이 있으면 한 번 가져올 수 있다는 내용입니다.
3. **수행자** (사용자 결정, PB2 개정)
   - Orchestrator가 수행합니다. 다른 역할이나 하위 에이전트를 배정하지 않습니다.
   - 점검 기준은 `references/builder-check-prompt.md`의 프롬프트 원문입니다. DOMAIN은 해당 분야로 읽습니다.
   - 근거: upstream 원문 "Without a subagent tool, read the document as that builder yourself."(brainstorming.md:266-267). spec 작성자가 아닌 Orchestrator가 읽으므로 작성자 자기 점검보다 독립성이 있습니다.
4. **시점** (J-T7)
   - Orchestrator가 Architect의 첫 spec 초안을 저장하고 고정 checklist로 검토하는 과정에서 수행합니다. 기존 검토 checklist(`planning-common.md` drafting 4번)에 "builder check" 항목을 더합니다.
   - plan Planner 배정 전에 끝냅니다.
5. **수행 방법**
   - Orchestrator는 대화 기억이 아니라 저장된 파일을 처음부터 다시 읽습니다.
   - 프롬프트 기준에 따라 "추측해야 하고, 틀리면 계획이 달라지는 곳"만 찾습니다.
   - 세 묶음으로 나눕니다.
     - 이미 답함: 대화나 프로젝트에 답이 있는 것. 답을 문서에 넣습니다.
     - 사소함: 합리적인 구현자가 정할 수 있고 만들어지는 것이 바뀌지 않는 것. Orchestrator 판단으로 정하고 ID, 판단, 이유를 결정 기록에 적습니다.
     - 사용자 결정: 사용자만 답할 수 있고 결과가 달라지는 것. 중요도 순으로 사용자 메시지 하나에 모읍니다.
   - 남은 것이 없으면 "nothing important left"로 기록합니다.
6. **개정과 질문**
   - Orchestrator가 같은 spec을 직접 개정하고 다시 검토합니다(현행 개정 주체, `planning-common.md:42,126`).
   - 사용자 결정 묶음은 한 번만 묻고, 답은 spec에 기록합니다. 범위 밖의 새 제품 결정은 현행대로 사용자 입력을 먼저 받습니다.
   - 이 라운드는 1회이고, builder check를 다시 수행하지 않습니다.
   - 사용자 답이 설계 방향 자체를 바꾸면 현행 규칙대로 Architect 경로로 되돌립니다.
7. **승인 첨부**: builder check에서 정한 판단을 combined approval 첨부 목록에 넣습니다.
8. **역할 조각**: Architect·Planner 조각은 builder check 때문에 바꾸지 않습니다.
9. **기존 규칙과의 관계**: `planning-common.md:28`의 "instruct existing roles, not extra agents"와 `agent-fragments.json:10,74`의 "DO NOT create agents / Skills add no agents"는 그대로 맞으므로 예외 문구가 필요 없습니다.
10. **`planning-common.md:45` 수정**: "plan drafting starts only after the spec is saved, reviewed and revised" 뒤에 "including Orchestrator's builder check when needed"를 더합니다.
11. **정책 `planning.planner-brief` 문장 수정** (B.4.1의 두 문장에 더해)

    | 현재 문장 | 바꿀 문장 |
    |---|---|
    | "assigning the Planner only after the spec is saved and reviewed and its path, version and SHA-256 are fixed" | "assigning the plan Planner only after the spec is saved and reviewed, including Orchestrator's builder check and its applied revision when one was needed, and its path, version and SHA-256 are fixed" |
    | "use a fresh Planner instance for each plan stage," | 그대로 둡니다. |

### B.4.5 visual companion 보강 (play back 3 사용자 확인)

- 기존 `shared/skill/references/arc-visual-companion-common.md`가 이미 다루는 항목
  - 별도 메시지 제안과 수락 대기, 거절 후 재제안 금지(18행)
  - 질문마다 판단(19행)
  - Orchestrator가 서버·경로·화면·events·정리 담당, 오래된 화면 정리, 채팅 답 우선(20·27행)
  - 외부 공개 금지(15행)
  - Architect는 질문과 내용 초안만 반환(10·17행)
- 새 절을 만들지 않고 같은 파일의 `#visual-companion` 절에 다음만 보탭니다.
  - **(a) 제안 의무와 시점**
    - 17행 "returns a useful visual question"을 바꿉니다: 사용자가 볼 화면·배치·흐름·모양이 사용자 결정이 되는 첫 순간에 반드시 visual question을 반환합니다(just-in-time, 미리 하지 않음).
    - 같은 뜻으로 `agent-fragments.json:66`도 고칩니다(J-V3: 정의는 응답 본문에, 파일은 쓰지 않음).
  - **(b) 위치**(J-V1, 14행 구체화)
    - `--project-dir`은 host가 제공하는 세션 임시 디렉터리 아래 `vc`입니다.
    - 그런 디렉터리가 없으면 저장소와 worktree 밖의 OS 임시 디렉터리를 쓰거나 `--project-dir` 없이 실행합니다.
    - 저장소 안은 사용자가 명시적으로 고를 때만 씁니다. 이 경우 원문의 `.gitignore` 안내를 따릅니다.
  - **(c) 실패**(J-V2): bash나 node를 실행할 수 없으면 텍스트 스케치로 계속하고, 사용자에게 한 줄로 알립니다. 권한과 샌드박스는 바꾸지 않습니다.
  - **(d) 커밋 금지**(J-V5): 목업 파일은 커밋하지 않습니다. 결정은 spec에 기록합니다.
  - 전달 형식(J-V4): events 요약은 "Orchestrator 해석"으로 표시해 Architect에게 보냅니다. 기존 27행과 설계 대화 규칙 5를 확인하는 수준입니다.
  - 로컬 전용(J-V6)은 기존 15행으로 충족합니다.

### B.4.6 brainstorming 적응 목록

`coordination-common.md:35`의 "Adapt local `brainstorming` role/save/early-spec-commit instructions"에 다음 매핑을 더합니다. upstream 원문은 보존합니다.
- builder check → Orchestrator가 저장·검토 중 저장된 spec을 builder 관점으로 다시 읽음(upstream "read the document as that builder yourself"), `planning.md#builder-check`
- visual companion → `arc-visual-companion.md`
- 설계 대화 순서 → `planning.md#design-conversation`

## B.5 변경과 변경 없음 (play back 4 사용자 승인)

**변경**
- `shared/skill/references/planning-common.md`: `#design-conversation` 공유 절 신설, 45·51·52행, drafting 검토 checklist(4번)에 builder check 항목, `#builder-check` 신설
- `{claude,codex,gemini,grok}/skill/references/planning.md:24-36`: 공유 링크로 교체, 앵커 유지
- `shared/skill/references/coordination-common.md:35,79`
- `shared/skill/references/arc-visual-companion-common.md`: 14·17행 부근, (a)–(d)
- `lib/prompts/agent-fragments.json`: Architect 조각 66·78행 부근만(짧은 경로, 목업 제안 의무)
- `lib/policy/role-policy.json`의 `planning.planner-brief`: 문장 3곳(설계 대화 순서, 짧은 경로, plan Planner 배정 조건)(BC1, J-T2 개정)
- `{claude,codex,gemini,grok}/skill/references/planning.md`: 관리 구역 재생성(`scripts/update-role-policy.mjs`)
- `shared/skill/runtime/role-policy.json`: 재생성(`scripts/update-runtime-assets.mjs`)
- `MANIFEST.sha256` 재생성
- `tests/node/fixtures/rule-pins.json`: 바뀌는 고정 문장 갱신(현재 일치하는 것 5건 이상, 예: "clear enough", "useful visual question", "not extra agents", "short design for approval"), 새 핵심 문장 추가

**Planner 확인 후 분류**: 문구 고정이 있으면 변경, 없으면 변경 없음
- `tests/test_arc_policy.py`, `tests/node/fixtures/instruction-contracts.json`, `tests/node/agent-fragments.test.mjs`, `tests/node/parity-check.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/runtime-assets.test.mjs`
- `planning.planner-brief`가 에이전트 md 관리 구역에도 배치되는지(`lib/policy/placement.mjs`). 배치되면 해당 에이전트 md를 변경으로 옮김

**변경 없음**(괄호는 이유)
- `shared/skill/references/brainstorming.md`, `builder-check-prompt.md`, `visual-companion.md`, `scripts/*` (upstream 보존, provenance 해시 일치)
- `lib/policy/role-policy.json`의 `planning.planner-brief` 외 항목(`role.architect-draft-only` 포함) (이번 원인과 무관, J-T2)
- `shared/skill/runtime/*` 가운데 role-policy.json 외 파일 (Part B 기준)
- `{4 플랫폼}/agents/arc-*.md`의 관리 구역 (배치 확인 결과에 따름)
- Planner 조각(`agent-fragments.json`) (builder check를 Orchestrator가 수행)
- `planning-common.md:28` (하위 에이전트를 추가하지 않아 예외 불필요)
- `{4 플랫폼}/skill/references/arc-visual-companion.md` (공유 링크 구조)
- `{4 플랫폼}/skill/SKILL.md` (planning.md 링크로 충분)
- `README.md:22` (역할 요약은 그대로 맞음)
- `tests/node/fixtures/installed-layout-golden.json` (새 파일 없음)
- `lib/runtime/*` (실행 코드 변경 없음)

## B.6 수용 기준

| ID | 기준 | 검증 |
|---|---|---|
| AC-G1 | `planning-common.md#design-conversation`에 순서 1–6, 새 짧은 경로 조건, play back 의무, 기존 규칙 1–8이 있다. 네 플랫폼 `planning.md`는 앵커와 공유 링크만 가진다. `planning.planner-brief`와 네 플랫폼 생성 구역에 새 짧은 경로 조건과 고정 순서 문장이 있다. J-T5 범위의 지침 원천에 `clear enough`와 `For a clear request`가 없다(`docs/superpowers/**` 제외) | rule-pins 신규·갱신, parity-check, grep(J-T5 범위) |
| AC-G2 | 시작 요약 항목에 고른 접근과 선택 근거(짧은 경로면 이유 한 줄)가 있고, 열린 선택에 사용자 선택이 없으면 시작 확인을 요청하지 않는다는 문장이 있다 | rule-pins |
| AC-G3 | B.4.3의 금지 조항과 Architect 지적 반환 문장이 `coordination-common.md`에 있다 | rule-pins |
| AC-G4 | `#builder-check`에 적용 범위, 필요 판단 기준과 생략 시 이유 기록, 사전 알림, 수행자(Orchestrator, 하위 에이전트 배정 없음), 시점(저장·검토 중, plan Planner 전), 저장 파일 재독, 세 묶음, 직접 개정, 질문 1라운드, 재수행 금지, 승인 첨부가 있다. drafting 검토 checklist에 builder check 항목이 있다. `planning-common.md:45`의 plan 시작 조건과 `planning.planner-brief`의 plan Planner 배정 조건에 builder check가 들어 있다. builder check를 하위 에이전트에 배정하는 문구는 없다 | rule-pins, `role-policy` 테스트, grep |
| AC-G5 | `arc-visual-companion-common.md`에 (a) 제안 의무와 시점, (b) 위치, (c) 실패 처리, (d) 커밋 금지가 있다. Architect 조각 66행이 같은 뜻이다 | rule-pins |
| AC-G6 | `coordination-common.md:35` 적응 목록에 세 매핑이 있다. upstream 파일이 provenance 해시와 바이트 단위로 같다 | rule-pins, `superpowers.test.mjs`(기존) |
| AC-G7 | 갱신·추가한 rule-pins와 parity·manifest·agent-fragments 테스트가 통과하고, MANIFEST가 재생성되어 일치한다. 정책 생성 구역과 runtime 사본이 원본과 일치한다(update-role-policy 검사, runtime-assets 검사) | `node --test`(해당 파일), manifest 테스트 |
| AC-G8 | Part B task 커밋의 diff에 B.5 변경 없음 목록의 경로가 없다(J-T4) | `git show --stat <Part B 커밋>`과 목록 대조 |
| AC-G9 | 이 spec Part B와 최종 보고에 한계가 적혀 있다: 텍스트 테스트는 문구가 있는지만 증명하고, 실제 Architect·Orchestrator 행동은 다음 설계 대화에서 사용자가 관찰해야 확인된다(operator-attested) | 문서 검토(Reviewer), 최종 보고 |

## B.7 한계와 위험

- 지침은 프롬프트 수준이라 지켜진다는 보장이 없습니다. 플랫폼에 강제 수단이 없습니다(`platform.claude` 정책). AC-G9로 이 한계를 명시합니다.
- `planning.md`에서 공통 절로 옮길 때 기존 앵커 링크가 깨질 위험이 있습니다. 앵커는 유지하고 parity 검사로 확인합니다.
- builder check를 수행하면 질문 라운드가 최대 1회 늘어납니다. 하위 에이전트는 늘지 않습니다. 필요 판단이 Orchestrator 재량이라 필요한 경우를 놓칠 수 있습니다. 판단 기준 세 가지와 생략 이유 기록으로 보완합니다.
- 독립성: upstream은 새 하위 에이전트를 권합니다. 이번 방식은 spec 작성자가 아닌 Orchestrator가 저장 파일을 다시 읽으므로 작성자 자기 점검보다는 독립적이지만, 설계 대화 맥락을 공유해 같은 전제를 놓칠 수 있습니다. 대화 기억이 아닌 저장 파일 재독과 upstream 프롬프트 기준, 최종 Reviewer로 보완합니다. 사용자 지시에 따른 선택입니다.
- 네 플랫폼 `planning.md`는 24–36행(직접 수정)과 관리 구역(재생성)을 함께 바꾸므로 같은 task 안에서 순서대로 처리합니다.
- `shared/skill/runtime/role-policy.json` 재생성과 MANIFEST가 Part A와 겹칩니다.
- 이 spec 자체가 새 규칙을 처음 적용하는 사례입니다(0장 기록).

## B.8 Planner 확인 사항

- 네 플랫폼 `planning.md`의 설계 대화 절이 지금 서로 같은지. 다르면 차이를 공통 절에 흡수할지 결정해 open decision으로 반환
- `agent-fragments.json` 54·66·78행이 Architect 조각인지
- SKILL.md 47·79행 부근에 짧은 경로 관련 문구가 있는지. 있으면 변경으로 재분류
- rule-pins와 parity 검사가 동작하는 방식, B.5의 "Planner 확인" 테스트 분류

---

## 결정 기록

### Part A

| ID | 구분 | 결정 | 채택 | 기각 대안과 이유 | 결과 |
|---|---|---|---|---|---|
| Q1 | 사용자 결정 | 도식 방향 | A 허브 카드와 선택 경로 움직임 | B: 순차로 오해, 잘림 / C: 딱딱함 | A.4 |
| Q2 | 사용자 결정 | AGENT/USER 교환 범위 | b 본문까지 | a 라벨만: 사용자가 본문 교환을 원함 | A.6.4, AC-W3 |
| Q3 | 사용자 결정 | 가운데 카드 흐름 | P2 카드 테두리 한 바퀴(모든 카드) | P1: 출발점과 방향이 어긋남 / P5: 사용자 선택에 따름 | A.4.7.1, AC-D7 |
| M1 | 사용자 결정 | 움직임 표현(구 J17) | 색 혜성, 글리프 불변 | M2: 문자열 변동 / M3: 방향 없음 / v1 blink 펄스 폐지 | A.4.7 |
| J7 | 사용자 확인 | limits 형식 | L-B | L-A·L-C | A.7.1 |
| J1 | 작성자 판단 | 아래 줄 카드 라벨 위치 | 아래 테두리(거울) | 연결점 이동: 비대칭 / 내부 행: 13행 | A.4.2 |
| J2 | 작성자 판단 | 선택 표현 | 굵은 테두리, `> `, Strong | 박스 소멸 / 색만 | AC-D2 |
| J3 | 작성자 판단 | 플랫폼 색 위치 | `PLATFORM_ACCENTS` | watch 색과 통합: 범위 확장 | A.4.5 |
| J4 | 작성자 판단 | full 조건 | 높이 공식만 | `rows>=24` 유지: 80x22에서 손실 | A.4.4 |
| J5 | 작성자 판단 | compact의 Orchestrator 행과 흐름 | 생략 | 포함: 행 낭비 | A.4.3 |
| J6 | 작성자 판단 | TUI 카드 모델 표기 | 원문 id | 표시명: 편집기와 불일치 | A.4.2 |
| J8 | 작성자 판단 | v1 읽기 | 엄격 검증 후 total 무시 | 느슨한 허용 | AC-L1·L2 |
| J9 | 작성자 판단 | 관리 옵션 | 읽기 삭제, 넘겨도 무시 | 거부: 회귀 | AC-L5 |
| J10 | 작성자 판단 | ledger | 누적만 삭제 | 전체 삭제 | A.7.4 |
| J11 | 작성자 판단 | watch 출처 | 관찰 → composite → standalone, 필드별 | 관찰만 / 설정만 | AC-W1 |
| J12 | 작성자 판단 | 표시명 함수 위치 | `lib/models/display-name.mjs` | watch 내부 | A.6.3 |
| J13 | 작성자 판단 | 흐린 색 | `2` | `38;5;245` | A.6.1 |
| J14 | 작성자 판단 | JSON | 불변 | 필드 추가: 계약 변경 | AC-W4 |
| J15 | 작성자 판단 | 다듬기에서 제외할 것 | Esc, 이모지, 대소문자, 폭 함수 통합, 간격 | 제품 결정이거나 연쇄 변경, 위험 | A.5 |
| J16 | 작성자 판단 | 설정 파일 갱신 | 시작 때 1회 | 실시간 재로딩 | A.6.2 |
| J18 | 작성자 판단 | 정지 표현 | 경로 Strong 고정, 무색은 표시 없음 | S2 굵은 글리프 | A.4.7.4 |
| J19 | 작성자 판단(수정) | 주기 | 카드별 `ceil(T/3)+4` | 고정 12프레임: P2 경로 길이와 맞지 않음 | A.4.7.3 |
| J20 | 작성자 판단 | 재출발 | 선택이 바뀌면 `flowStart=frame` | 전역 위상 | AC-D8 |
| J21 | 작성자 판단 | 출발 표시 | `p∈{0,1}`에서 `✦` 섬광 | 표시 없음 | A.4.7.3 |
| J22 | 작성자 판단(사용자에게 알림, 이의 없음) | 라벨 셀 | 단계에는 포함, 색은 무색 | 라벨에도 색: 가독성 저하와 깜빡임 | A.4.7.6 |
| J23 | 작성자 판단(사용자에게 알림, 이의 없음) | 속도 | 프레임당 3단계 일정 속도, 휴지 4 | 이동 프레임 수 고정: 긴 경로가 끊겨 보임 | A.4.7.3 |

### Part B

| ID | 구분 | 결정 | 채택 | 기각 대안과 이유 | 결과 |
|---|---|---|---|---|---|
| Q-G1 | 사용자 결정 | 접근 | A 문구 보강 | B: 자기 신고 수준, 비용 / C: 충돌 위험 | B.3 |
| PB1 | 사용자 확인 | 설계 대화 순서와 짧은 경로 | 순서 1–6, 원문 수준 조건 | "clear enough" 유지: 이탈을 허용함 | B.4.1 |
| PB2 | 사용자 결정(play back 2 확인 후 사용자 지시로 세 차례 개정) | builder check 수행자와 절차 | Orchestrator가 저장·검토 중 필요할 때 저장 spec을 builder 관점으로 재독, 세 묶음, 직접 개정, 1라운드, 작은 작업 제외 | 새 Planner(play back 2 당시 안): 사용자가 "Planner에게 위임하지 말고"라고 지시 / spec Architect 자기 점검: 사용자가 "저장과 검토 과정에서 Orchestrator가"라고 다시 지시 / Reviewer·Scouter: 관점이 다르고 지시와 불일치 | B.4.4, AC-G4, B.7 |
| PB3 | 사용자 확인 | visual companion(구 Q-G3) | 정의는 Architect, 실행은 Orchestrator, J-V1–V6 | 저장소 안 `.superpowers/`: 보존 규칙과 충돌 | B.4.5 |
| PB4 | 사용자 승인 | 범위와 확인 방법 | B.5, AC-G1–G9 | 행동 테스트 추가: 증명 불가 | B.5–B.6 |
| Q-G4 | 기록(Orchestrator) | 진행 중인 작업에 소급 적용 | 적용(목업 수락, builder check 예정) | 미적용 | 0장 |
| Q-G5 | 기록(Orchestrator) | 문서 배치 | 같은 파일의 별도 부분 | 별도 파일 | 0장 |
| J-T1 | 작성자 판단 | 설계 대화 절 위치 | 공통 절로 이동 | 네 파일을 똑같이 수정: 문구가 어긋날 위험 | B.4.1 |
| J-T2 | 작성자 판단(builder check BC1로 개정, 사용자에게 알림, 이의 없음) | role-policy.json | `planning.planner-brief`만 변경, 나머지 정책 항목은 변경 없음 | 정책 변경 없음: 옛 규칙이 생성 구역에 남아 PB1·PB2와 모순, 이탈 경로 유지 / 정책 전면 개정: 범위 밖 | B.4.1, B.4.4, B.5, AC-G1·G4·G7 |
| J-T4 | 작성자 판단 | AC-G8 검사 기준 | Part B task 커밋 diff만 검사 | 기준 커밋 전체 비교: Part A가 같은 경로를 정당하게 바꿔 판정 불가 | AC-G8 |
| J-T5 | 작성자 판단 | AC-G1 grep 범위 | `shared/skill/**`, `{4 플랫폼}/skill/**`, `{4 플랫폼}/agents/**`, `lib/prompts/**`, `lib/policy/**`. 금지 문구 `clear enough`, `For a clear request`. rule-pins는 옛 고정 제거·새 고정. `docs/superpowers/**` 제외 | 과거 문서까지 수정: 기록 문서이고 이 spec도 옛 문구를 인용 | AC-G1 |
| J-T7 | Orchestrator 판단(사용자 지시 반영) | builder check 시점 | Orchestrator의 첫 spec 저장·검토 과정 안, plan Planner 전 | 별도 단계로 Architect 재호출: 사용자 지시와 불일치 | B.4.4 |
| J-T8 | 사용자 결정("builder check는 필요시 하는 걸로 해줘"), 판단 기준은 Orchestrator 판단 | builder check 수행 조건 | 필요할 때만. 기준 세 가지(추측 필요 지점, 다부분·공유 계약, spec 단계 결정 변경·큰 직접 개정), 생략 시 이유 한 줄 기록 | 항상 수행: 사용자 지시와 불일치 / 기준 없이 재량만: 생략 근거를 추적할 수 없음 | B.4.4, AC-G4 |
| J-T3 | 작성자 판단 | 행동 검증 | 한계 명시, 운영자 관찰 | 행동 테스트: 증명 불가 | AC-G9 |
| J-V1 | 작성자 판단(PB3에서 확인) | 목업 위치 | 세션 임시 디렉터리 아래 `vc` | 저장소 안 | B.4.5(b) |
| J-V2 | 작성자 판단(PB3에서 확인) | 실행 실패 | 텍스트로 계속, 권한 변경 없음 | 권한 요청이나 우회 | B.4.5(c) |
| J-V3 | 작성자 판단(PB3에서 확인) | Architect 몫 | 정의를 응답 본문으로 반환 | Architect가 파일 작성 | B.4.5(a) |
| J-V4 | 작성자 판단(PB3에서 확인) | 전달 형식 | 터미널 답 우선, 해석 표시 | events 우선 | B.4.5 |
| J-V5 | 작성자 판단(PB3에서 확인) | 커밋 | 금지 | 커밋해서 보존 | B.4.5(d) |
| J-V6 | 작성자 판단(PB3에서 확인) | 공개 | 로컬 전용(기존 15행) | 외부 공개 | B.4.5 |
| BC1 | 기록 | builder check 1라운드(개정 전 규칙, 새 Planner 수행) | 이미 답함 1건(BC1: 정책의 옛 규칙), 작성자 판단 2건(J-T4·J-T5), 사용자 결정 0건 | — | 0장 |
| BC2 | 기록(Orchestrator) | 최종 B.4.4 개정에 대한 저장·검토 중 builder 관점 점검 | 사소함 1건: Architect 재사용 범위 문장(J-T6 초안)은 Architect 재호출이 없어져 불필요, 철회. 그 밖에는 nothing important left | — | 0장 |

---

## 남은 불확실성 (Planner 확인)

- TP5(`viewportGuard`가 두 파일에서 같은지)
- verbose가 아닐 때 settings 이벤트가 걸러지는 단계
- `cli.test.mjs:8`
- runtime 재생성 스크립트의 검사 모드
- renderBody에 `motion`을 전달하는 방법
- B.8의 네 항목
- `planning.planner-brief`의 배치 위치(에이전트 md 포함 여부)
- `role-policy` 테스트와 `runtime-assets` 테스트의 고정 방식
