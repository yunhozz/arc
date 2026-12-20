# Status 화면에 MCP 연결 지도 통합 설계

- 날짜: 2026-12-19
- 난이도 권장: Planned (§14)
- 대상 브랜치: `feat/ui-skills`
- 이 문서가 대체하는 설계: `docs/superpowers/specs/2026-12-15-mcp-screen-readability-design.md`의 §4 메인 MCP 화면 (§12 참고)

## 1. 목적과 배경

TUI 홈의 `MCP` 메뉴를 없애고 그 내용을 `Status` 화면에 합친다. 두 화면을 이어 붙이지 않는다. 대신 처음 쓰는 사람도 한눈에 상태를 읽을 수 있는 한 화면으로 새로 만든다.

사용자 피드백 (원문):
- "Activity와 Top Tools 부분이 arc를 처음 사용하는 사람에겐 직관적이지 않고, 단순히 5분까지의 카운팅 정보만 있어서 유용한지 모르겠음."
- "문장으로 상태를 보여주는 것도 너무 구린 것 같아. 센스적인 UI/UX가 필요해."

정리하면 이렇다.
- 숫자 카운터와 문장 대신 모양, 색, 움직임으로 상태를 보여 준다.
- 서버 켜기/끄기, 최근 오류, 업그레이드 같은 실제 조작은 그대로 남긴다.

## 2. 결정 기록

| ID | 결정 | 근거 |
|---|---|---|
| D1 | 레이아웃은 "연결 지도"로 한다. 각 AI 도구가 ARC MCP 서버 상자에 선으로 이어진 그림이다. 다음을 모두 포함한다: 꺼짐, 무응답, 등록만 되고 안 쓰임, 최근 오류 상태 / 최근 호출을 보여 주는 흐르는 점 / 70열 미만에서의 세로 배치. 기존 판단 J1–J5는 유지한다 | 사용자 선택 ("연결 지도로 가자") |
| D2 | 선택 행을 세 묶음으로 나누고 묶음 사이에 빈 줄 하나를 둔다: [MCP server, Recent errors] 빈 줄 [Upgrade] 빈 줄 [Apply, Back]. 새 버전이 없으면 Upgrade 묶음과 그 빈 줄을 없앤다. 최근 오류가 없으면 지도 아래 오류 줄을 비우고 Recent errors 값은 `none`(회색)으로 한다. 업그레이드가 없을 때 헤더에는 `✓ latest`(초록)를 표시한다 | 사용자 지시 ("Upgrade 부분 따로, Apply/Back 부분 따로 해서 각각 한칸 공백으로 구분해") |
| D3 | 서버 상자의 응답 시간 옆에 응답 시간 추이 sparkline을 넣는다. TUI가 화면을 열어 둔 동안 매초 poll한 결과로 만들며 서버는 바꾸지 않는다 | 사용자 지시 ("넣어줘") |
| D4 | MCP 꺼짐 안내 문구를 현재 동작에 맞게 고친다. 현재 동작은 "MCP가 꺼졌거나 연결되지 않으면 워크플로가 멈춘다"이다(`README.md:78`). 고칠 곳은 `lib/tui/mcp.mjs:8`과 Apply 확인 화면의 끄기 문구 `:192`이다. 확인 화면의 흐름은 바꾸지 않는다 | 사용자 지시 ("고쳐") |
| D5 | `tests/node/runtime-git.integration.test.mjs`에서 정의되지 않은 `runCli`를 쓰는 결함을 이번 작업에 포함해 고친다 | 사용자 지시 ("runCli도 같이 고쳐줘") |
| D6 | 좌우로 값을 바꾸는 행의 표시를 `< 값 >`에서 `◀ 값 ▶`로 바꾼다. 공용 함수 `arrowValue`(`lib/tui/render.mjs:22`)를 바꿔 Status뿐 아니라 Configure의 설치 설정(`lib/tui/setup.mjs:170`)과 사용자 지정 설정(`lib/tui/custom-preset.mjs:212`) 등 모든 화면에 적용한다. 선택된 행의 깜박임은 지금처럼 두 모양을 번갈아 보여 준다: `◀ 값 ▶` ↔ ` ◀값▶ `. `cellWidth` 목록에 `◀`(U+25C0)와 `▶`(U+25B6)를 1칸으로 추가한다 | 사용자 지시 ("◀ On ▶로 유지해. 다른 화면에서도 <, > 쓰는 곳들을 모두 삼각형으로 전환해줘") |

유지하는 기존 판단 (J1–J5):
- J1: 홈의 MCP 한 줄 요약을 유지한다. 문구는 §9에서 정한다.
- J2: 메뉴 이름은 `Status` 그대로다.
- J3: 홈 메뉴는 Configure, Status, Uninstall, Exit다.
- J4: Apply 확인 화면(설정 파일 경로, sandbox 경고)과 Recent errors 화면의 동작을 유지한다.
- J5: Status를 열 때 하는 업데이트 확인(busy)은 지금처럼 화면을 열기 전에 한 번만 한다.

## 3. 검토한 접근

| 안 | 모습 | 장점 | 단점 | 결과 |
|---|---|---|---|---|
| 플랫폼 카드 | 플랫폼마다 둥근 테두리 카드 4장을 가로로 놓고, 위에 서버 배지 | 깔끔하다 | MCP가 무엇인지, 즉 도구가 서버에 붙는 구조는 그림으로 드러나지 않는다. 카드 폭 16칸이라 상태 이름이 잘린다. 배경색 배지를 쓰려면 렌더 변경이 필요하다 | 탈락 |
| **연결 지도** | 플랫폼에서 서버 상자로 이어지는 선. 선의 모양, 색, 움직임이 상태다 | 처음 쓰는 사람이 구조를 그림으로 이해한다. 카운터 없이 "지금 쓰이는지"를 움직임으로 보여 준다. 기존 `ui.menu`의 info 줄과 span만으로 그릴 수 있다 | 폭이 좁으면 세로 배치가 필요하다 | **선택 (D1)** |
| 상태 보드 + 상세 패널 | 왼쪽 목록, 오른쪽에 고른 항목의 상세 | 정보가 가장 많다 (설정 경로, 플랫폼별 오류) | `ui.menu`가 2열 배치를 지원하지 않아 `interface.mjs`와 `render.mjs` 변경이 크다. 설정 경로는 이미 Apply 확인 화면에 나온다 | 탈락 |

## 4. 화면 명세

### 4-1. 화면 구성 (위에서 아래 순서)

1. 제목줄과 구분선. 기존 `titleDetails`를 쓴다.
   - MCP가 켜져 있으면 왼쪽에 스피너, 오른쪽에 `live · 1s`를 표시한다.
2. 헤더 한 줄: ARC 버전, 업그레이드 배지, 실행 설정.
3. 빈 줄.
4. 연결 지도: 상자 위 테두리 1줄 + 플랫폼 줄(최소 4줄) + 상자 아래 테두리 1줄.
5. 오류 줄 1줄. 최근 오류가 없으면 비워 두되 자리는 남긴다(§13 AJ4).
6. Notes(진단 메시지)가 있으면 그 수만큼 줄을 둔다.
7. 선택 행 묶음 (D2).
8. 바닥: 빈 줄, 구분선, 키 안내.

화면 폭 판단:
- 지도의 텍스트 폭은 최대 67칸이다. info 줄은 렌더러가 앞에 2칸을 붙이고 `fitChoiceRow`가 `columns − 3`까지만 허용한다.
- 그래서 터미널 폭이 70열 이상이면 가로 지도를, 70열 미만이면 세로 지도(§4-6)를 그린다.

### 4-2. 기본 상태 (80×24): 켜짐, 업그레이드 있음, 최근 오류 1건

```
⠹ Status                                                             live · 1s
──────────────────────────────────────────────────────────────────────────────
  ARC v0.9.2  ↑ 0.9.3          Supervised · Korean · 4 subagents

                                        ╭─ ARC MCP ─────────────────╮
    Claude  ● ━━━━━━━━━━━━━ 12s ago ━━━━┥  ● ON  3 ms    ▁▂▃▂▁▁▂▁▁▂ │
    Codex   ● ━━━━━━━━━━━━ 3m ago ⚠ ━━━━┥  127.0.0.1:51790          │
    Gemini  ○   Not Available           │  up 2h 14m · v0.9.2       │
    Grok    ● ┄┄┄┄┄┄┄┄ not used yet ┄┄┄┄┤  ⟳ 1 call in progress     │
                                        ╰───────────────────────────╯
    ⚠ Codex · arc_record · runtime error · 11m ago

> MCP server          ◀ On ▶
  Recent errors       1 · newest 11m ago

  Upgrade             0.9.2 → 0.9.3

  Apply
  Back

──────────────────────────────────────────────────────────────────────────────
↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

전체 22줄이고 2줄이 남는다. 남는 줄은 Notes에 쓴다.

### 4-3. MCP 꺼짐 (80×24)

```
Status
──────────────────────────────────────────────────────────────────────────────
  ARC v0.9.2  ✓ latest         Supervised · Korean · 4 subagents

                                        ╭─ ARC MCP ─────────────────╮
    Claude  ● ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ off │  ○ OFF                    │
    Codex   ● ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ off │  ⚠ workflows stop         │
    Gemini  ○   Not Available           │  127.0.0.1:51790          │
    Grok    ● ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ off │                           │
                                        ╰───────────────────────────╯


> MCP server          ◀ Off ▶
  Recent errors       —

  Apply
  Back

──────────────────────────────────────────────────────────────────────────────
↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

- 스피너, `live · 1s`, sparkline은 표시하지 않는다.
- 상자 테두리는 노랑이다.

### 4-4. 켜짐인데 응답 없음 (80×24)

```
⠹ Status                                                             live · 1s
──────────────────────────────────────────────────────────────────────────────
  ARC v0.9.2  ✓ latest         Supervised · Korean · 4 subagents

                                        ╭─ ARC MCP ─────────────────╮
    Claude  ● ━━━━━━━━━━━━╳━━━━━━━━━━━━━┥  ● NO RESPONSE ▂▃▂▂▁╳╳╳╳╳ │
    Codex   ● ━━━━━━━━━━━━╳━━━━━━━━━━━━━┥  timeout                  │
    Gemini  ○   Not Available           │  127.0.0.1:51790          │
    Grok    ● ┄┄┄┄┄┄┄┄┄┄┄┄╳┄┄┄┄┄┄┄┄┄┄┄┄┄┤  ⚠ workflows stop         │
                                        ╰───────────────────────────╯


> MCP server          ◀ On ▶
  Recent errors       —

  Apply
  Back

──────────────────────────────────────────────────────────────────────────────
↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

- 선, `╳`, 상자 테두리, `● NO RESPONSE`는 빨강이다.
- 둘째 줄에는 원인을 보여 준다: `timeout`, `connection refused`, `unauthorized` (`src/mcp/status-client.mts:3`의 reason).

### 4-5. 업그레이드 없음, 최근 오류 없음 (80×24)

```
⠹ Status                                                             live · 1s
──────────────────────────────────────────────────────────────────────────────
  ARC v0.9.2  ✓ latest         Supervised · Korean · 4 subagents

                                        ╭─ ARC MCP ─────────────────╮
    Claude  ● ━━━━━━━━━━━━━ 12s ago ━━━━┥  ● ON  3 ms    ▁▂▃▂▁▁▂▁▁▂ │
    Codex   ● ━━━━━━━━━━━━━━ 3m ago ━━━━┥  127.0.0.1:51790          │
    Gemini  ○   Not Available           │  up 2h 14m · v0.9.2       │
    Grok    ● ┄┄┄┄┄┄┄┄ not used yet ┄┄┄┄┤                           │
                                        ╰───────────────────────────╯


> MCP server          ◀ On ▶
  Recent errors       none

  Apply
  Back

──────────────────────────────────────────────────────────────────────────────
↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

### 4-6. 좁은 화면 (70열 미만, 60×24 예시)

```
⠹ Status                                           live · 1s
───────────────────────────────────────────────────────────
  ARC v0.9.2  ↑ 0.9.3     Supervised · Korean · 4 subage…

  ╭─ ARC MCP ─────────────────╮
  │  ● ON  3 ms    ▁▂▃▂▁▁▂▁▁▂ │
  │  127.0.0.1:51790          │
  │  up 2h 14m · v0.9.2       │
  ╰───┰───────────────────────╯
      ┝━━━━ ● Claude   12s ago
      ┝━━━━ ● Codex    3m ago ⚠
      │     ○ Gemini   Not Available
      └┄┄┄┄ ● Grok     not used yet
  ⚠ Codex · arc_record · runtime error · 11m ago

> MCP server          ◀ On ▶
  Recent errors       1 · newest 11m ago
  Upgrade             0.9.2 → 0.9.3
  Apply
  Back
───────────────────────────────────────────────────────────
↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```

- 세로 배치에서는 상자 안쪽을 3줄로 줄인다. 넷째 줄(진행 중 호출 또는 재시작 경고)은 높이가 남을 때만 그린다.
- 마지막 플랫폼 줄의 줄기 문자:
  - 실선 연결이면 `┕━━━━`
  - 점선 연결이면 `└┄┄┄┄`
  - 연결이 없으면 `└`
- 높이가 모자라면 아래 순서로 줄인다.
  1. 묶음 사이 빈 줄 (기존 gap 규칙: 모두 들어갈 때만 그린다)
  2. Notes를 줄이고 `… +N more`로 표시
  3. 세로 배치의 넷째 줄
  4. 그래도 모자라면 기존 메뉴 스크롤 (위치 표시 포함)
- 이 화면 예시는 묶음 빈 줄이 빠진 상태다.

### 4-7. 그 밖의 상태

- **MCP 설정 없음** (`setup !== 'ok'`):
  - 상자 첫 줄은 `◌ NOT SET UP`(노랑), 둘째 줄은 `run Configure`.
  - 연결선은 그리지 않는다. 플랫폼 줄에는 ARC 상태만 보여 준다.
  - 선택 행은 지금 MCP 화면과 같이 유지한다.
- **ARC가 설치된 플랫폼이 하나도 없음**:
  - 지도의 플랫폼 줄은 모두 `○`와 상태 이름이고, 상자는 `◌ NOT SET UP`이다.
  - 선택 행은 `Back` 하나다. 이는 지금 `runMcpScreen`의 "Install ARC with Configure first." 동작(`lib/tui/mcp.mjs:268-271`)을 대체한다.
  - 헤더 오른쪽에 `◌ run Configure`(노랑)를 표시한다.
- **서버 버전과 설치된 ARC 버전이 다름** (`status.server.packageVersion !== packageVersion`):
  - 상자 넷째 줄에 `⚠ restart: v0.9.1 running`(노랑)을 표시한다. 진행 중 호출 줄보다 우선한다.
  - README의 "업그레이드 후 껐다 켜기" 안내(`README.md:77`)를 화면에서 바로 알려 주는 역할이다(§13 AJ5).

## 5. 지도 세부 규칙

### 5-1. 가로 지도 기하 (텍스트 좌표, 렌더러가 붙이는 2칸 앞여백 제외)

- 플랫폼 줄 = 앞여백 2칸 + 이름 8칸 + 상태 점과 공백 2칸 + 연결 구간 26칸 + 이음 문자 1칸 + 상자 안쪽 27칸 + `│` 1칸 = 67칸.
  - 이름이 8칸을 넘으면 `…`로 자른다.
- 연결 구간 26칸 = 앞 선 + 공백 + 라벨 + 공백 + 뒤 선 4칸.
  - 앞 선 길이는 `26 − 4 − (라벨 폭 + 2)`이고 최소 2칸이다.
- 상자 위 테두리는 텍스트 38칸 위치에서 `╭─ ARC MCP ` + `─` + `╮` 형태로 시작한다.
- 상자 안쪽 첫 줄은 상태 영역 16칸 + sparkline 10칸 + 공백 1칸이다.
  - 켜짐: `  ● ON  ` + 응답 시간을 8칸에 맞춤
  - 무응답: `  ● NO RESPONSE `
- 상자 안쪽 줄 수는 `max(플랫폼 수, 4)`다. 플랫폼이 4개보다 적으면 빈 플랫폼 줄로 채운다.
- 플랫폼 순서는 `registry.byDisplayOrder()`를 따른다(지금 MCP 표와 같다).

### 5-2. 플랫폼 줄의 상태 점 (ARC 설치 상태)

`stateLabel`(`lib/tui/mode.mjs:7-19`)의 상태 이름은 바꾸지 않는다.

| stateLabel | 점 | 색 |
|---|---|---|
| Available | `●` | 초록 (ok) |
| Available (auth unverified), Incomplete, Unsupported version, Not verified | `●` | 노랑 (warn) |
| Unauthorized | `●` | 빨강 (error) |
| Not Available | `○` | 회색 (muted) |

- ARC가 설치되지 않은 플랫폼(`status.state !== 'installed'`)은 선을 그리지 않는다. 연결 구간 자리에 상태 이름을 회색으로 쓴다. 예: `  Not Available`.
- 설치는 됐지만 Available이 아닌 플랫폼은 연결 라벨 자리에 상태 이름을 같은 색으로 보여 준다. 예: `Unauthorized`. 마지막 호출 시간보다 이쪽을 우선한다.

### 5-3. 연결선 (MCP 등록 상태와 사용 여부)

등록 상태는 `registrationsOf`(`lib/tui/mcp.mjs:28`)에서, 사용 기록은 `status.activity.byPlatform[id]`에서 읽는다.

| 조건 | 선 | 라벨 | 이음 문자 | 색 |
|---|---|---|---|---|
| 켜짐·응답, `registered`, calls > 0 | `━` | `12s ago` (`relativeCall`, `mcp.mjs:44-47`) | `┥` | 마지막 호출이 60초 안이면 밝은 초록, 그보다 오래됐으면 ruleFg `[36,140,106]` |
| 켜짐·응답, `registered`, 호출 기록 없음 | `┄` | `not used yet` | `┤` | 회색 |
| `not_registered` 또는 `not_installed` (설치된 플랫폼) | `╌` | `not linked` | `┤` | 노랑 |
| `user_entry` | `╌` | `user entry` | `┤` | 노랑 |
| `failed` | `━` 가운데 `╳` | `link failed` | `┥` | 빨강 |
| `unsupported` 또는 `mcp.supported`가 false | 없음 | `not supported` | `│` | 회색 |
| MCP 꺼짐 (`enabled: false`) | `─ ` 반복 | `off` | `│` | 회색 |
| 켜짐인데 응답 없음 | 원래 선 모양 + 가운데 `╳`, 라벨 없음 | — | 원래 이음 문자 | 빨강 |
| MCP 설정 없음 | 없음 | ARC 상태 이름 | `│` | 회색 |

- 최근 오류 표시: 가장 최근 오류(`recentErrors[0]`)가 60분 안에 발생했으면 두 가지를 표시한다.
  - 그 플랫폼의 라벨 뒤에 ` ⚠`(빨강)
  - 지도 아래 오류 줄 `⚠ <플랫폼> · <tool> · <오류 종류> · <경과 시간>`
  - 오류 종류는 `errorLabels`(`mcp.mjs:19-23`)를 쓴다.
  - 60분이 지났거나 오류가 없으면 오류 줄은 비운다(D2, §13 AJ3).

### 5-4. 서버 상자

| 상태 | 1줄 | 2줄 | 3줄 | 4줄 | 테두리 색 |
|---|---|---|---|---|---|
| 켜짐·응답 | `● ON` + 응답 시간 + sparkline | 주소 `127.0.0.1:<port>` | `up <uptime> · v<server version>` | 재시작 경고 > `⟳ N call(s) in progress`(inFlight > 0) > 빈 줄 | ruleFg |
| 켜짐·무응답 | `● NO RESPONSE` + sparkline | 원인 | 주소 | `⚠ workflows stop` | 빨강 |
| 꺼짐 | `○ OFF` | `⚠ workflows stop` | 주소 | 빈 줄 | 노랑 |
| 설정 없음 | `◌ NOT SET UP` | `run Configure` | 빈 줄 | 빈 줄 | 노랑 |

- `ARC MCP` 제목: 민트 굵게 (titleFg `[110,231,183]`).
- 응답 시간 색: 100 ms 미만 초록, 100–500 ms 노랑, 500 ms 초과 빨강.

## 6. 색과 기호

| 요소 | 기호 | 색 / 굵기 | `cellWidth` |
|---|---|---|---|
| 헤더 `ARC` | — | 민트 굵게 | — |
| 업그레이드 배지 | `↑ 0.9.3` | 노랑 굵게 | `↑` 1 (기존 화이트리스트) |
| 최신 배지 | `✓ latest` | 초록 | `✓` U+2713: **지금 2 → 1로 추가 필요** |
| 최신 버전 확인 실패 | `? latest unavailable` | 회색 | 1 |
| 실행 설정 | `Supervised · Korean · 4 subagents` | 회색 | 1 |
| 플랫폼 이름 | — | `platformAccent(id)` | — |
| 상태 점 | `● ○ ◌` | §5-2 | 1 (기존) |
| 연결선 | `━ ┄ ╌ ─ ╳` | §5-3 | 1 (U+2500–259F) |
| 이음 문자, 상자, 세로 줄기 | `┥ ┤ │ ╭ ╮ ╰ ╯ ┰ ┝ ┕ └` | ruleFg 또는 상태색 | 1 |
| sparkline | `▁▂▃▄▅▆▇█`, 실패 `╳`, 빈 칸 `·` | ruleFg, 실패 빨강, 빈 칸 회색 | 1 |
| 흐르는 점 | `●` | `[240,255,248]` 굵게 | 1 |
| 진행 중 | `⟳` | 청록 | `⟳` U+27F3: **지금 2 → 1로 추가 필요** |
| 경고 | `⚠` | 노랑 또는 빨강 | 1 (기존) |
| 화살표 | `→` | 기본 | 1 (기존 범위) |
| 값 바꾸기 표시 (D6) | `◀ ▶` | 행 기본색 | `◀` U+25C0, `▶` U+25B6: **지금 2 → 1로 추가 필요** |

배경색은 쓰지 않는다. 참고로 `lib/tui/render.mjs:167`은 info span의 `bg`를 넘기지 않으며, 이 설계는 그 부분을 바꾸지 않는다.

## 7. 행과 키

| 행 | 값 | 키 | 동작 |
|---|---|---|---|
| `MCP server` | `arrowValue('On'/'Off')` (`render.mjs:22`, D6에 따라 `◀ On ▶`) | ←/→ 또는 Enter | 원하는 값(`wanted`)만 바꾸고 notice를 지운다. 지금 동작(`mcp.mjs:355-372`)과 같다 |
| `Recent errors` | `none`(회색) / `N · newest <경과>`(빨강) / `—`(꺼짐·무응답, 회색) | Enter | 기존 Recent errors 화면(`mcp.mjs:297-332`)을 연다. 돌아오면 선택 위치, `wanted`, notice를 유지한다 |
| `Upgrade` | `<현재> → <최신>` | Enter | 지금 Status의 Upgrade(`app.mjs:176-177`)처럼 준비된 update 작업을 실행하고 Result 화면으로 간다. `canUpgrade`일 때만 보인다. actionKind는 `confirm` |
| `Apply` | — | Enter | 바뀐 값이 없으면 notice `No changes to apply.`를 띄운다. 바뀐 값이 있으면 확인 화면(J4, 문구는 D4) → enable/disable → 실패 시 결과 화면을 거친다. 성공하면 Status에 남는다. actionKind는 `confirm` |
| `Back` | — | Enter | 홈으로 간다 |

- 묶음 사이 빈 줄(D2)은 선택할 수 없고 ↑/↓ 이동과 클릭 대상에서도 빠진다.
- 키 안내는 `↑/↓ Select · ←/→ Change · Enter Continue · Esc Home`이다. Esc는 홈으로 간다.
- 행 이름은 20칸에 맞춘다(지금 MCP 화면과 같다).

## 8. 갱신과 애니메이션

- **poll**:
  - Status 화면과 Recent errors 하위 화면이 열려 있는 동안 1초마다 `readMcpState({timeoutMs: 800})`를 부른다.
  - 앞선 읽기가 끝나지 않았으면 이번 차례는 건너뛴다(`mcp.mjs:277-296`과 같다).
  - MCP가 꺼져 있어도 poll은 계속한다. 꺼져 있을 때는 설정 파일만 읽고 네트워크 요청은 하지 않는다(`status-client.mts:11`). 화면 밖에서 상태가 바뀌어도 반영하기 위해서다.
  - 스피너와 `live · 1s`는 켜져 있을 때만 표시한다.
- **poll이 멈추는 때**: Back/Esc로 홈에 갈 때, Apply 확인 화면에 들어갈 때, enable/disable busy 중, Upgrade를 고를 때. 지금처럼 `finally`에서 멈춘다.
- **sparkline**:
  - 칸 수는 10이다. 왼쪽이 오래된 값, 오른쪽이 최신 값이다.
  - poll이 끝날 때마다 표본 하나를 더한다: 응답 성공이면 `latencyMs`, 무응답이면 실패 표본. 꺼짐이나 설정 없음이면 표본을 더하지 않는다.
  - 높이 척도는 `max(창 안 최댓값, 50 ms)`를 꼭대기(`█`)로 한 8단계다. 50 ms 하한은 작은 흔들림이 크게 보이지 않게 하려는 것이다.
  - 표본이 10개가 되기 전 빈 칸은 `·`로 그린다.
  - Status 화면을 떠나면 표본을 버린다. Recent errors 하위 화면에 다녀오는 동안은 유지한다.
- **흐르는 점**:
  - 직전 poll과 비교해 어떤 플랫폼의 `byPlatform[id].calls`가 늘었으면 그 플랫폼의 펄스를 시작한다. 시작 시각을 기록한다.
  - 점은 플랫폼에서 서버 쪽으로 80 ms마다 2칸씩 이동한다. 26칸을 지나는 데 약 1초가 걸린다.
  - 위치는 `now() − 시작 시각`으로 계산한다. 그래서 `info` 함수에 frame을 넘기지 않아도 된다.
  - 라벨 위에서는 점을 그리지 않는다.
  - 펄스 중에 또 늘어나면 처음부터 다시 시작한다.
  - 첫 poll에는 비교 기준이 없으므로 펄스를 만들지 않는다.
  - 값이 줄면(서버 재시작으로 카운터 초기화) 펄스 없이 기준값만 바꾼다.
  - `session.motion !== true`인 환경(frameMs 0 또는 색 없음, `terminal.mjs:56,160`)에서는 점이 움직이지 않는다. 대신 그 선을 다음 poll까지 밝은 색으로 그린다.
  - 이미 `onHorizontal`이 있으므로 motion 환경에서는 메뉴가 frameMs(80 ms) 간격으로 다시 그린다(`interface.mjs:40`). 그래서 animation용 tick을 따로 만들 필요가 없다.
- **경과 시간 라벨**(`12s ago`)과 60초 밝기 기준은 그릴 때의 `now()`로 계산한다.

## 9. 홈 화면 (J1, J3)

- `lib/tui/app.mjs:18`의 `home`에서 `{id:'mcp',label:'MCP'}`를 뺀다. 결과는 Configure, Status, Uninstall, Exit이다.
- `app.mjs:179-182`의 `mcp` 분기를 없애고, `status` 분기(`:171-177`)가 새 Status 화면을 부르게 한다. 업데이트 확인(J5)은 지금처럼 먼저 한다.
- 홈의 MCP 한 줄(`mcpHomeLine`, `mcp.mjs:30-35`)은 유지하고, 켜짐 문구에서 5분 호출 수를 뺀다(§13 AJ1).
  - 켜짐·응답이고 호출 기록이 있음: `MCP ● On · last call 12s ago` (ok). 시간은 모든 플랫폼 `lastCallAt` 중 가장 최근 값이다.
  - 켜짐·응답이고 호출 기록이 없음: `MCP ● On · not used yet` (ok)
  - 나머지 상태(`◌ Not set up`, `⚠ Off`, `● Not responding`)는 그대로 둔다.

## 10. 데이터 출처

| 화면 요소 | 출처 |
|---|---|
| 현재·최신 버전, 업그레이드 가능 여부, 확인 실패 메시지 | `statusVersion` `lib/tui/mode.mjs:38-45`. 입력은 `prepareRequest({kind:'update'})` `app.mjs:173` |
| 실행 모드, 언어, 동시 서브에이전트 (값이 다르면 `mixed`) | `mode.mjs:52-60`, `statuses[].settings` |
| 혼합 라우팅, 미확인 상태 | `homeModeLine` `mode.mjs:29-36`. composite이면 헤더 오른쪽에 `· <mixedLabel>`, unverified이면 `· unverified`(노랑) |
| 플랫폼 ARC 상태 | `stateLabel` `mode.mjs:7-19`, `collectStatus` `app.mjs:164` |
| Notes | `mode.mjs:68-109`의 진단 메시지 묶음과 versionNote. 표시 형식은 `• <message> (<platforms>)`(노랑) |
| MCP 설정·켜짐·응답·원인·응답 시간 | `readMcpState` `src/mcp/status-client.mts:5-51` |
| 서버 버전·가동 시간·포트 | `statusPayload` `src/mcp/server.mts:64-81` (`status.server.packageVersion`, `uptimeMs`, `port`), 없으면 `config.port` |
| 플랫폼 등록 상태 | `status.registrations` ?? `config.registrations` (`mcp.mjs:28`), 상태 값 집합은 `server.mts:87-99`. MCP 지원 여부는 registry `mcp.supported` (`mcp.mjs:110-111,143`) |
| 진행 중 호출, 플랫폼별 호출 수·마지막 호출, 최근 오류 | `activity.snapshot()` `src/mcp/activity.mts:55-74` (`inFlight`, `byPlatform[id].{calls,lastCallAt}`, `recentErrors`는 최신순 `:50`, 최대 20 `:17`) |
| 설치된 ARC 버전 (재시작 경고 비교용) | `packageVersion` `app.mjs:17` |

서버 쪽(`src/mcp/*`)은 바꾸지 않는다. 쓰지 않게 되는 필드는 `callsInWindow`, `errorsInWindow`, `callsByTool`, `windowMs`이며 서버에는 그대로 남는다.

## 11. 바꿀 파일

| 파일 | 변경 |
|---|---|
| `lib/tui/app.mjs` | 홈 항목에서 MCP 삭제(`:18`), `mcp` 분기 삭제(`:179-182`), `status` 분기가 새 화면을 부르고 Upgrade 결과를 `prepared`로 받음 |
| `lib/tui/status.mjs` (신규, §13 AJ2) | `runStatusScreen`과 지도 렌더러(가로·세로), sparkline, 펄스 |
| `lib/tui/mcp.mjs` | 삭제: `mcpDetails`, `activityStrip`, `topToolRows`, `sectionHeading`, `mcpScreenRows`, `runMcpScreen`(`:53-181`, `:262-396`). 유지·공용화: `mcpHomeLine`(문구는 §9), `mcpConfirmRows`, `confirmTargets`, 오류 화면(`showErrors`, `errorTable`, `prependedCount`), poll 도우미. 문구 변경: `:8`과 `:192` (D4, 아래) |
| `lib/tui/mode.mjs` | `statusInfo`(`:47-111`)를 헤더 값과 Notes 행을 돌려주는 함수로 바꾼다. `stateLabel`, `statusVersion`, `homeModeLine`은 유지 |
| `lib/tui/interface.mjs` | `gapAfterRow`가 정수 배열도 받게 한다(`:37`, `:67`, `:76-77`). 모든 빈 줄이 들어갈 때만 그리고, 아니면 모두 뺀다. 정수 하나를 주는 기존 호출자의 출력은 바뀌지 않는다 |
| `lib/tui/render.mjs` | `cellWidth` 화이트리스트(`:12`)에 `✓`(U+2713), `⟳`(U+27F3), `◀`(U+25C0), `▶`(U+25B6) 추가. `arrowValue`(`:22`)를 `◀ 값 ▶` / ` ◀값▶ `로 변경 (D6) |
| `tests/node/runtime-git.integration.test.mjs` | `runCli` 수정 (§15, D5) |
| 문서 | §11-2 |

D4 문구 (§13 AJ6):
- `mcp.mjs:8`: `⚠ MCP is off. ARC workflows stop until it is turned on.` 지도에서는 상자 안에 짧게 `⚠ workflows stop`으로 쓴다.
- `mcp.mjs:192` (끄기 확인 화면): `ARC workflows stop while MCP is off. Turn it on again in Status to resume.`
- 확인 화면의 구성, 대상 경로 목록, 켜기 쪽 sandbox 경고는 그대로 둔다.

### 11-1. 바꿀·추가할 테스트

| 파일 | 내용 |
|---|---|
| `tests/node/tui-mcp.test.mjs` | MCP 화면 테스트를 새 Status 화면 기준으로 옮기거나 삭제한다. Activity, Top tools, 높이 예산(`rows − 11`) 테스트는 삭제. 확인 화면, 오류 화면, `mcpHomeLine` 테스트는 새 문구로 수정 |
| `tests/node/tui-status.test.mjs` (신규, 이름은 Planner 판단) | 지도 렌더(§4 화면 다섯 개를 80×24와 60×24에서 정확히 비교), §5-2와 §5-3 표의 모든 행, 오류 줄과 `⚠` 60분 기준, 서버 상자 4가지 상태, 재시작 경고, sparkline(추가, 척도, 실패 표본, 떠날 때 초기화), 펄스(시작, 위치, 재시작, 첫 poll과 감소 시 무시, motion이 없을 때의 대체 표시), 행 순서와 묶음 빈 줄(업그레이드 유무), 키 동작, Apply 확인 뒤에만 enable/disable 호출, 업그레이드 반환, 플랫폼 0개일 때 Back만 표시 |
| `tests/node/tui-app.test.mjs` | 홈 항목 4개, Status 진입 시 업데이트 확인 1회, Upgrade 실행 경로, MCP 분기가 없음 |
| `tests/node/grok-platform.test.mjs` | Grok이 지도 플랫폼 줄과 확인 대상에 나오는지 (지금 MCP 화면 기준 테스트를 옮김) |
| `tests/node/mcp-env.test.mjs` | `runMcpScreen` 호출을 새 함수로 바꿈. 확인 대상 경로와 env 동작은 그대로 |
| `tests/node/tui-render.test.mjs` | `cellWidth('✓') === 1`, `cellWidth('⟳') === 1`, 지도에 쓰는 기존 기호가 폭 1인지 |
| `interface` 테스트 (`gapAfterRow`를 다루는 기존 파일) | 배열 gap, 높이가 모자랄 때 모두 빠짐, 빈 줄은 선택·클릭 대상이 아님, 정수 옵션의 출력이 기존과 같음 |
| D6 표시 변경 | `< On >`·`< Off >` 같은 기대값을 고정한 테스트를 `◀ 값 ▶`로 수정: `tests/node/tui-setup.test.mjs`, `tests/node/tui-custom-preset.test.mjs`, `tests/node/tui-app-pty.test.mjs`, `tests/node/capability-surfaces.test.mjs`, `tests/node/tui-mcp.test.mjs` (Planner가 검색으로 전체 목록 확정). `arrowValue`의 두 깜박임 모양을 직접 확인하는 테스트 추가 |
| 그 밖의 후보 | `tests/node/tui-app-pty.test.mjs`, `tests/node/tui-action-rows.test.mjs`에 홈 MCP 항목이나 MCP 화면 의존이 있으면 함께 수정 (Planner가 확인) |

관련 검사: 위 테스트 파일들의 `node --test`, 그리고 `ARC_RUN_GIT_INTEGRATION=1`로 `tests/node/runtime-git.integration.test.mjs` 실행. 이 파일의 머리 주석(`:1-2`)에 따라 git 통합 파일은 Orchestrator가 격리된 임시 저장소에서 실행한다.

### 11-2. 갱신할 문서

| 파일 | 변경 |
|---|---|
| `README.md:77` | `arc` → MCP → `arc` → Status (MCP server를 Off로 하고 Apply, 다시 On으로 하고 Apply) |
| `README.md:78` | "Use Status, MCP, or Upgrade" → "Use Status or Upgrade" |
| `README.md:86` | `arc` → MCP 행을 Status 행으로 합침: 버전·플랫폼 상태·MCP 연결 지도 확인, MCP 켜기/끄기, 업그레이드 |
| `README-ko.md:71,72,80` | 위와 같은 내용의 한국어 |
| `docs/harness-operation.md:56`, `docs/harness-operation-ko.md:56` | 그림 대체 텍스트의 `arc → MCP` → `arc → Status` |
| `docs/images/mcp-lifecycle.svg:42` (필요하면 `:3` 제목·설명도) | 라벨 `arc → MCP` → `arc → Status` |
| `README.md:65`, `README-ko.md:65`, `docs/harness-operation*.md:54` (긴 줄) | MCP 메뉴 언급이 있으면 같은 방식으로 수정 (Planner가 확인) |

## 12. 대체되는 기존 설계

`docs/superpowers/specs/2026-12-15-mcp-screen-readability-design.md` 가운데:
- **대체하는 부분**:
  - §4 메인 MCP 화면 전체: 행 순서 Server, (정보), Recent errors, Apply, Back / `rowsAfterInfo: 3` / 정보 예산 `rows − 11`
  - §4-2 Activity 영역
  - §4-3 높이 예시
  - AC3 행 순서
  - Activity와 Top tools 관련 결정
- **유지하는 부분**: §5 Recent errors 화면과 그 완료 기준(AC5 포함), `gapAfterRow` 옵션의 의미. 이번 설계는 정수 하나를 받던 이 옵션을 배열로 확장한다.

## 13. 작성자 판단 (AJ)

| ID | 판단 | 이유 |
|---|---|---|
| AJ1 | 홈 MCP 한 줄의 켜짐 문구를 `last call <경과>` / `not used yet`으로 바꾼다 | 사용자가 5분 카운터를 이해하기 어렵다고 했다. J1(한 줄 유지)과 충돌하지 않는다 |
| AJ2 | 새 화면을 `lib/tui/status.mjs`로 분리하고 `mcp.mjs`에는 공용 조각만 남긴다 | 화면 이름과 파일 이름을 맞추고 `mcp.mjs`의 역할을 좁힌다 |
| AJ3 | 오류 줄과 `⚠`는 가장 최근 오류가 60분 안일 때만 보여 준다 | `recentErrors`는 서버 시작 이후 누적이라, 오래된 오류가 계속 경고로 남는 것을 막는다. 전체 목록은 Recent errors 화면에 있다 |
| AJ4 | 오류 줄은 비어 있어도 자리를 남긴다. 빈 문자열 대신 공백 한 칸을 넣어 `interface.mjs:54`의 끝 빈 줄 제거를 피한다 | 오류가 생기거나 사라질 때 선택 행이 위아래로 움직이지 않게 한다 |
| AJ5 | 서버와 설치 버전이 다르면 상자 넷째 줄에 재시작 경고를 띄운다 | 기존 데이터만으로 가능하고, README의 업그레이드 후 재시작 안내를 화면에서 바로 보여 준다 |
| AJ6 | D4의 정확한 문구 (§11) | README `:78`의 의미를 따랐다 |
| AJ7 | sparkline은 10칸, 50 ms 하한, 8단계 | 상자 폭 27칸 안에 들어가고 작은 흔들림을 과장하지 않는다 |
| AJ8 | 펄스는 시간 기반, 80 ms마다 2칸, 약 1초 | poll 간격과 맞추고 `interface.mjs`를 바꾸지 않아도 된다 |
| AJ9 | MCP가 꺼져 있어도 1초 poll을 계속한다 | 지금 동작과 같고, 화면 밖 변경을 반영한다. 꺼져 있을 때는 네트워크 요청이 없다 |
| AJ10 | 응답 시간 색 기준 100/500 ms | 로컬 서버 기준으로 정상과 지연을 구분하기 위해서다 |

## 14. 완료 기준

- **AC1** 홈 메뉴는 Configure, Status, Uninstall, Exit이고 MCP 항목이 없다. 홈 MCP 한 줄은 §9 문구를 따른다.
- **AC2** 70열 이상에서 Status는 §4-2, §4-3, §4-4, §4-5 화면과 같다. 텍스트 위치와 문자를 테스트로 비교한다. 지도 줄 폭은 67칸이고 어떤 줄도 `columns − 3`을 넘지 않는다.
- **AC3** 플랫폼 상태 점과 연결선은 §5-2, §5-3 표의 모든 행대로 그려진다. `stateLabel` 문구는 바뀌지 않는다.
- **AC4** 서버 상자는 §5-4의 네 가지 상태와 재시작 경고, 진행 중 호출 표시를 따른다.
- **AC5** sparkline은 §8 규칙(10칸, 척도, 실패 표본, 빈 칸, 화면을 떠나면 초기화)을 따른다.
- **AC6** 흐르는 점은 호출 수가 늘 때만 시작한다. 첫 poll과 값 감소는 무시한다. motion이 없는 환경에서는 대체 표시를 쓴다.
- **AC7** 선택 행 순서는 [MCP server, Recent errors] 빈 줄 [Upgrade] 빈 줄 [Apply, Back]이다. 업그레이드가 없으면 Upgrade 묶음과 그 빈 줄이 없다. 빈 줄은 선택·클릭 대상이 아니고, 모든 빈 줄이 들어갈 때만 그린다.
- **AC8** enable/disable은 Apply 확인 화면에서 확정한 뒤에만 호출된다(J4). 끄기 확인 문구와 꺼짐 안내는 D4 문구다.
- **AC9** Recent errors 화면 동작과 복귀 시 상태 유지는 기존과 같다.
- **AC10** Upgrade는 `canUpgrade`일 때만 보이고 기존 업그레이드 실행과 Result 화면으로 이어진다. Status를 열 때 업데이트 확인은 한 번이다.
- **AC11** 70열 미만에서는 §4-6 세로 지도와 높이 축소 순서를 따른다.
- **AC12** poll은 1초 간격이고 §8의 시점에 멈춘다. `src/mcp/*`는 바뀌지 않는다.
- **AC13** `cellWidth('✓')`, `cellWidth('⟳')`, `cellWidth('◀')`, `cellWidth('▶')`는 1이다. 지도에 쓰는 모든 기호의 폭은 1이다.
- **AC14** §11-2 문서에서 `arc → MCP` 안내가 Status로 바뀌었다.
- **AC15** `tests/node/runtime-git.integration.test.mjs`에 정의되지 않은 `runCli` 호출이 없고, `ARC_RUN_GIT_INTEGRATION=1`에서 이 파일의 테스트가 통과한다 (§15).
- **AC16** `arrowValue`는 `◀ 값 ▶`(깜박임 때 ` ◀값▶ `)를 돌려주고, 이를 쓰는 모든 화면(Status, 설치 설정, 사용자 지정 설정)에 같은 모양이 나온다. `cellWidth('◀')`와 `cellWidth('▶')`는 1이다. 코드와 테스트에 `< On >` 형태의 화살표 값 표시가 남지 않는다.

## 15. `runCli` 결함 수정 (D5)

- **원인**:
  - `tests/node/runtime-git.integration.test.mjs:252`의 `saveRevision` 도우미(`laterAssignmentFixtures` 안)가 `runCli([...'handoff-record','save-revision',...])`를 부른다.
  - 그런데 이 파일은 `runCli`를 정의하지도, 가져오지도 않는다. import는 `:3-11`과 `:98`, `:141`, `:207`의 `executeWorkflowRequest`뿐이다.
  - 그래서 이 도우미를 쓰는 테스트가 `ReferenceError`로 실패한다.
  - argv 어댑터가 observe 전용으로 축소되면서(커밋 e95d3a01) 사라진 진입점이다.
- **현재 대체 진입점**: `executeWorkflowRequest`
  - `src/runtime/command.mts:126-133`이 `command: 'handoff-record save-revision'` 요청을 `executeHandoffRecord`(`:45-66`)로 보낸다.
  - `executeHandoffRecord`는 `saveRevisionCopy`(`src/runtime/handoff-record.mts:75`)를 부르고, 결과 `{decision:'allow', path, contentHash, created}`를 돌려준다. 이때 exitCode는 0이다(`command.mts:24-26`).
  - MCP 도구 `handoff-record save-revision`(`src/mcp/tools.mts:115`)도 같은 진입점을 쓴다.
  - 이 함수는 이미 같은 fixture 범위에서 `:207`에 import되어 있고 `cli`(`:233-236`)에서 쓰인다.
- **수정 내용**: `saveRevision`을 다음과 같이 바꾼다.
  ```js
  const saveRevision=async(name,bytes,kind='plan')=>{
   const sourcePath=kind==='plan'?planPath:specPath;
   await fs.writeFile(sourcePath,bytes);
   const {exitCode,result}=await executeWorkflowRequest({command:'handoff-record save-revision',cwd:root,slug:'fixture',input:{sourcePath,contentHash:hash(bytes),name}});
   assert.equal(exitCode,0,JSON.stringify(result));
   assert.equal(result.decision,'allow',JSON.stringify(result));
   return result.path;
  };
  ```
  - 요청에 `workflowId`를 넣지 않는다. `handoffSlug`(`command.mts:39-43`)는 `workflowId`가 있으면 오류를 낸다.
  - 입력 키는 정확히 `sourcePath`, `contentHash`, `name` 세 개여야 한다(`:53-55`).
- **바꾸지 않는 것**: 런타임 코드, 그리고 다른 테스트의 호출 방식.

## 16. 위험과 남은 확인

- **한국어 로케일의 모호한 폭 문자**: 상자·선 문자(U+2500–257F), `● ○ ■`, 블록 문자는 East Asian Ambiguous다. 터미널에서 "모호한 문자를 넓게" 설정을 켜면 2칸으로 그려져 지도가 어긋날 수 있다. 기존 화면도 같은 문자를 쓰고 있어 이번 범위에서는 대응하지 않는다. `✓`와 `⟳`는 Neutral이라 1칸으로 추가해도 된다.
- **span 좌표**: info span의 `from`/`to`는 문자 단위다(`[...text].length`). 지도의 모든 기호가 1칸이라는 전제(AC13)가 깨지면 색 위치가 밀린다.
- **info span 배경색**: `render.mjs:167`은 `bg`를 넘기지 않는다. 이 설계는 배경색을 쓰지 않으므로 변경하지 않는다.
- **플랫폼 수**: 플랫폼이 4개를 넘으면 상자 안쪽 줄을 늘린다. 그러면 80×24에서 Notes 공간이 줄어든다.
- **세로 배치의 높이**: 60×24이고 업그레이드와 진행 중 호출이 함께 있으면 묶음 빈 줄이 빠진다. 의도한 동작이다.
- **애니메이션 비용**: motion 환경에서는 80 ms마다 다시 그린다. 이미 지금 MCP 화면이 같은 주기로 다시 그리고 있다.
- **D5**: 브리프에는 실패 위치가 `:286`으로 적혀 있지만, 현재 파일에서는 `:252`다. Planner가 검색으로 위치를 다시 확인한다.

## 17. 권장 난이도

Planned를 권장한다.
- 소스 6개(신규 1개 포함), 테스트 6개 안팎, 문서 4개와 그림 1개를 바꾼다.
- `interface.mjs`와 `render.mjs`를 먼저 바꾸고 화면을 그 위에 얹어야 하는 순서 의존이 있다.
- 시간에 따라 달라지는 동작(poll, sparkline, 펄스)의 테스트를 설계해야 한다.
- 그래서 Scoped 한 번으로 끝내기에는 크다.
- 반면 서버나 계약은 바꾸지 않고 TUI 안에서 끝나므로 Architectural이 필요하지 않다.
