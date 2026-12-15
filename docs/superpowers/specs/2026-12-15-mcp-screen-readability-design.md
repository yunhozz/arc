# MCP 화면 가독성 개선 설계

- 난이도: L4 Scoped (Activity 영역을 어떻게 바꿀지 결정이 필요했음)
- 작성: Architect 초안, Orchestrator 정리
- 승인: 사용자 2026-12-15 ("안 2로 하고, Recent errors는 따로 메뉴로", 안내문 삭제, "진행")
- 대상: `lib/tui/mcp.mjs`, `tests/node/tui-mcp.test.mjs`
- 기준 커밋: `8cdc819e` (브랜치 `feat/mcp-bridge-tester-improvements`)

## 1. 요청

- MCP 화면의 `Apply`를 다른 화면처럼 초록색으로 바꾼다.
- Activity부터 아래 부분의 가독성을 높인다.

## 2. 지금 화면이 읽기 어려운 이유

1. 값이 시작하는 열이 세 가지다. 위쪽 필드는 20칸, Platform 표와 `Activity`·`Top tools`는 11칸이다.
2. 한 줄에 단위 없는 수치 세 개가 이어져 `Last 5 min 23`이 모호하게 읽힌다.
3. 50열에서 오류 수와 세 번째 도구 수치가 잘린다.
4. 범위가 표시되지 않는다. 도구별 수치는 서버 시작 뒤 누적(`lib/mcp/activity.mjs:19`), 호출·오류 수는 최근 5분(`:39-48`), 오류 목록은 최근 20건(`:33-35`)이다.
5. Recent errors의 열이 정렬되지 않고, 플랫폼이 빠져 있으며, 시각 형식이 위 표와 다르다.
6. 색이 없다.
7. 회색 안내문이 바로 위 행에 붙어 목록의 일부처럼 보인다.
8. 80×24에서는 오류 목록이 보이지 않는다.

## 3. 결정

| ID | 결정 | 출처 |
|---|---|---|
| D1 | Activity는 막대 대시보드(검토안 2)로 바꾼다 | 사용자 |
| D2 | Recent errors는 메인 화면에서 빼고, 메뉴 행으로 여는 별도 화면에 둔다 | 사용자 |
| D3 | `Calls that fell back to direct node calls are not counted.` 안내문을 삭제한다. 2026-12-14 MCP 서버 설계 443행의 "하단 회색 고지문"을 이 결정이 대체한다 | 사용자 |
| D4 | `Apply`는 다른 화면의 확인 행과 같은 색(`actionKinds`의 `confirm`)으로 그린다 | 사용자 |

검토했지만 채택하지 않은 안: 필드 3행(A), 기존 2행 유지(B), 섹션 + 한 줄 Top tools(안 1), 도구 통합 표(안 3), 박스형 수치, 두 열 배치, 탭 전환.

## 4. 메인 MCP 화면

### 4-1. 메뉴 행

- `serverActions = ['Server', 'Recent errors', 'Apply']`, `rowsAfterInfo: 3`, `gapAfterRow: 1`. 하단은 빈 줄, `Recent errors`, 빈 줄, `Apply`, `Back` 순서다.
- `ui.menu`의 선택 옵션 `gapAfterRow`(행 인덱스)는 그 행 바로 뒤에 선택할 수 없는 빈 줄 하나를 넣는다. 빈 줄은 ↑/↓ 이동과 클릭 대상에서 빠지고 `rowKinds`, `rowTones`, `rowSpans`는 빈 줄 자리에 `undefined`를 둔다. 정보 행을 줄이거나 메뉴를 스크롤하게 만들 때는 넣지 않는다(남는 행이 있을 때만 그린다). 옵션을 쓰지 않는 호출자의 출력은 바뀌지 않는다.
- `actionKinds: [undefined, undefined, 'confirm']`. Apply는 `actionConfirm`(`[52,211,153]`, 굵게, `lib/tui/render.mjs:170-171`), Server와 Recent errors는 기본색, Back은 `actionCancel`이다. Apply는 바꿀 값이 없을 때도 초록색이다. 확인 화면(Turn on/off)의 색은 바꾸지 않는다.
- `Recent errors` 행은 `formatRow`로 20칸 레이블 뒤에 값을 붙이며 1초 갱신마다 다시 그린다.
  - 오류가 있을 때: `Recent errors       3 · newest 11m ago`
  - 0건: `Recent errors       None`
  - 꺼짐 또는 응답 없음: `Recent errors       —`
- 0건이어도 행을 숨기거나 회색으로 바꾸지 않는다. `ui.menu`의 행 목록은 한 번 호출하는 동안 고정이고(`lib/tui/interface.mjs:38`), 선택 행 색 변경은 `interface.mjs` 변경이 필요하다.
- 흐름: 행 이름으로 분기한다. `selected`, `wanted`, `notice`는 지금처럼 메뉴 밖 변수에 남는다. `Recent errors`를 고르면 오류 화면을 열고, 돌아오면 선택은 Recent errors에 남고 바꾼 Server 값과 안내문도 유지된다. enable/disable은 호출하지 않는다. `onHorizontal`과 `formatRow`의 `selected === 0` 판정은 그대로다.
- 정보 행 예산은 `rows - 11`이다(`interface.mjs:58`, `:62`). Recent errors와 Apply 사이 빈 줄은 이 예산에 넣지 않고, 정보 행이 예산을 다 쓰지 않았을 때 남는 행에만 그린다. 그래서 정보 행과 메뉴 행은 이 빈 줄 때문에 사라지지 않는다.
- 10행 이상이면 네 행이 모두 보이고, 9행 이하에서는 기존처럼 스크롤하고 위치를 표시한다. 이때 빈 줄은 없다.

### 4-2. Activity 영역

구성(위쪽 Address~Platform 표는 바꾸지 않는다):

```
  ── Activity · last 5 min ─────────────
  Calls 23        Errors 1        In flight 1
  ── Top tools · since start ───────────
  arc_status             64  ▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆
  arc_record             31  ▆▆▆▆▆▆▆▆▆▆
  arc_prepare_dispatch   18  ▆▆▆▆▆▆
```

- 제목선: `── 이름 · 범위 ` 뒤를 `─`로 채워 길이 `min(폭−3, 38)`. 색은 화면 제목 행과 같은 방식이다(`render.mjs:159-160`): 선은 `rule`, 이름은 `title` 굵게, `· 범위`는 `muted`.
- 수치 띠: `Calls N`, `Errors N`, `In flight N`을 16칸 간격으로 둔다. 좁으면 칸 사이를 2칸까지 줄인다. 레이블은 `muted`, 값은 기본색, 값이 0이면 `muted`, `Errors`는 1 이상이면 `error`.
- Top tools 막대: 호출 수 상위 3개. 문자는 `▆`(아래 3/4 블록. 위아래 막대가 붙어 보이지 않도록 행 사이에 틈을 둔다), 색은 `rule` 초록. 길이는 `round(횟수/최대값 × 막대폭)`, 호출이 있으면 최소 1칸. 막대폭은 `min(20, 가용폭−이름열−숫자열−2)`이며, 4보다 작거나 행이 모자라면 한 줄 형식(`arc_status 64   arc_record 31   …`, 들어가는 묶음만 넣고 빠지면 `…`)으로 그린다.
- 빈 상태: 띠는 `Calls 0         Errors 0        In flight 0`, Top tools는 회색 `No calls yet`.
- 응답 없음: Activity 영역을 그리지 않는다.
- 칸 맞춤은 escape 뒤 `cellWidth` 기준으로 한다.

행 우선순위(앞 항목이 안 들어가면 뒤 항목도 넣지 않는다. 높이가 늘 때 보이던 것이 사라지지 않는다):

1. 고정 영역, Activity 제목선, 수치 띠
2. Top tools 제목선과 한 줄 형식(빈 상태는 `No calls yet`)
3. 막대 형식으로 확장(도구 3개면 2행 추가)
4. 빈 줄. 위 내용이 모두 들어간 뒤 남는 행에만 그린다. 순서는 (a) Platform 표(Grok)와 Activity 제목선 사이, (b) 수치 띠와 Top tools 제목선 사이, (c) Recent errors와 Apply 사이이다. 빈 줄은 내용보다 먼저 줄어, 빈 줄 때문에 보이던 내용이 사라지지 않는다. (a)와 (b)는 Activity 영역이 있고 해당 제목선이 그려질 때만 있다.

### 4-3. 높이 예시 (80열, 도구 3개)

- 24행: 고정 영역, Activity 제목선과 띠, Top tools 한 줄. 빈 줄 없음
- 25행: (a) 빈 줄 추가
- 26행: 막대로 확장. 남는 행이 없어 빈 줄 없음
- 27행: (a), 28행: (a)(b), 29행 이상: (a)(b)(c) 모두
- 9행 이하: 메뉴 스크롤

80×30, 데이터 있음:

```
  Grok       ◌ Not supported    —   —

  ── Activity · last 5 min ─────────────
  Calls 23        Errors 1        In flight 1

  ── Top tools · since start ───────────
  arc_status             64  ▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆
  arc_record             31  ▆▆▆▆▆▆▆▆▆▆
  arc_prepare_dispatch   18  ▆▆▆▆▆▆

  Recent errors       3 · newest 11m ago

  Apply
  Back
```

## 5. Recent errors 화면

- 기존 `ui.menu`로 만든다: `ui.menu('Recent errors', [], {backRow: true, info, infoSpans, refreshMs: 1000, titleDetails, onVertical, hint: 'page'})`. `interface.mjs`와 `render.mjs`는 바꾸지 않는다. `ui.page`는 색과 갱신을 지원하지 않아 쓰지 않는다.
- 제목은 `Recent errors`, 켜져 있으면 스피너와 `live · 1s`. 한 화면에 다 안 들어가면 `1-15/20 · live · 1s`처럼 위치를 붙인다(`interface.mjs:76` 형식).
- 표: 머리행 `Platform   Tool               Error           When`(기본색).
  - Platform: 11칸, `platformAccent` span. registry에 없는 id는 escape한 id, 빈 값은 `—`.
  - Tool: 전체 목록 중 가장 긴 이름 + 3칸. 스크롤해도 열 위치가 바뀌지 않는다.
  - Error: `errorLabels` 문구, `error` span. 모르는 kind는 원문.
  - When: `relativeCall` 상대 시각. 시각이 이상하면 `—`.
  - 최신이 위.
- 서버가 주는 목록 전체(최대 20건)를 보여 준다. 한 화면의 행 수는 `rows - 9`(80×24에서 15행). ↑/↓와 휠은 한 줄씩 움직이고 선택은 늘 Back에 있다.
- 1초마다 메인 화면과 같은 읽기(`readState`, timeout 800)와 공용 cache로 갱신한다. 갱신 코드는 함수로 분리해 두 화면이 함께 쓴다. 스크롤한 상태에서 새 오류가 들어오면 보던 행이 움직이지 않게 offset을 보정한다.
- 빈 상태(회색): 0건 `No errors since the server started.`, 꺼짐 `MCP is off.`, 응답 없음 `The MCP server is not responding.`
- 좁은 폭: 행이 폭−3을 넘으면 모든 행과 머리행에서 When 열을 함께 뺀다. 그래도 넘으면 `fitChoiceRow`로 자른다.
- Back(Enter 또는 클릭)은 메인 화면으로 돌아간다. Esc는 다른 화면처럼 홈으로 간다.

## 6. 파일과 테스트

| 파일 | 변경 |
|---|---|
| `lib/tui/mcp.mjs` | `serverActions`, `actionKinds`, `rowsAfterInfo: 3`, 예산 `rows - 11`, `formatRow`, `mcpDetails`의 Activity 부분 재작성, 안내문 삭제, 오류 행 함수와 오류 화면 함수 추가, 갱신 코드 분리 |
| `tests/node/tui-mcp.test.mjs` | 기존 단언 수정, 새 테스트 |
| `render.mjs`, `terminal.mjs`, `palette.mjs`, `lib/mcp/*` | 변경 없음 |
| `interface.mjs` | `ui.menu`에 선택 옵션 `gapAfterRow` 추가(2026-12-16 개정). 옵션 없는 호출자는 그대로 |
| `tests/node/tui-app.test.mjs` | `gapAfterRow` 단위 테스트 추가 |
| `tests/node/tui-app-pty.test.mjs` | 변경 없음 예상. 안내문 문구나 Apply 위치에 의존하는 단언이 있으면 같은 의미로 고친다 |

기존 단언 수정: Activity·Top tools·오류 문구, 안내문이 마지막 행이라는 단언(안내문 삭제), Apply까지의 ↓ 횟수(Apply 인덱스 1→2), 24행·9행 하단 행 단언(네 행, 10행 기준).

새 테스트:

1. Apply는 `actionConfirm`, Server와 Recent errors는 확인 색 없음, Back은 `actionCancel`.
2. Recent errors 행 문구(N건, `None`, `—`)와 1초 갱신 반영.
3. Recent errors 선택 → 오류 화면 → Back 후 선택, `wanted`, `notice` 유지, enable/disable 0회.
4. 오류 화면 머리행, accent, `error` span, 상대 시각, 열 고정.
5. 20건, 80×24에서 15행, 제목 `1-15/20`, ↓와 휠 스크롤 중 선택은 Back.
6. 스크롤 상태에서 새 오류가 들어와도 보던 행 유지.
7. 오류 화면 50열·40열, 세 가지 빈 상태.
8. 메인 Activity의 24, 26행 우선순위, 빈 상태, 응답 없음.
9. 막대 길이 비율, 막대폭 4 미만에서 한 줄 형식, `▆` 폭 1칸, `█` 미사용.
10. 메인 화면에 오류 표와 안내문이 없음.

관련 검사: `node --test tests/node/tui-mcp.test.mjs tests/node/tui-app.test.mjs tests/node/tui-app-pty.test.mjs`, `node scripts/update-manifest.mjs --check`

## 7. 완료 기준

- **AC1** Apply는 다른 화면의 확인 행과 같은 `actionConfirm`, `[52,211,153]`, 굵게다. Server와 Recent errors는 기본색, Back은 `actionCancel`이다. 확인 화면의 색은 바뀌지 않는다.
- **AC2** 메인 화면에는 오류 표와 `Calls that fell back...` 안내문이 없다. Activity 제목선, 수치 띠, Top tools 막대(또는 한 줄 형식)가 4-2절의 규칙과 우선순위를 따른다. Platform 표와 Activity 사이, 수치 띠와 Top tools 사이에 빈 줄이 있고 24행 이하에서는 내용이 사라지지 않도록 빈 줄이 먼저 빠진다.
- **AC3** 메뉴 행은 Server, (정보), 빈 줄, Recent errors, 빈 줄, Apply, Back 순서다. `rowsAfterInfo: 3`, `gapAfterRow: 1`, 정보 예산 `rows - 11`이다. Recent errors와 Apply 사이 빈 줄은 선택·클릭 대상이 아니고 남는 행이 있을 때만 그린다(80×29 이상, 도구 3개). 10행 이상이면 네 행이 모두 보이고 9행 이하에서는 스크롤한다.
- **AC4** Recent errors 행은 건수와 최근 시각, `None`, `—`을 보여 주고 1초마다 갱신된다.
- **AC5** Recent errors를 고르면 오류 화면이 열리고, Back으로 돌아오면 선택, 바꾼 값, 안내 notice가 유지된다. enable/disable은 호출되지 않는다.
- **AC6** 오류 화면은 머리행이 있는 표이고 accent, 빨간 Error, 상대 시각을 쓴다. 최대 20건을 스크롤로 모두 볼 수 있고 위치가 제목에 표시되며 1초마다 갱신된다. 스크롤 위치는 새 오류가 와도 유지된다.
- **AC7** 40열 이상에서 어떤 행도 폭을 넘지 않는다. 오류 화면의 When 열은 모든 행에서 함께 빠진다. 수치 띠의 오류 수는 잘리지 않는다.
- **AC8** 메인 화면과 오류 화면의 빈 상태가 정해진 문구로 보인다.
- **AC9** Server는 표시값만 바꾸고 Apply만 확인 화면으로 가는 흐름, 클릭, 스크롤이 그대로다. 다른 화면의 출력은 바뀌지 않는다.

## 8. 위험과 남은 확인

- 24행에서는 Top tools가 한 줄 형식으로만 보인다.
- `▆`, `─`는 동아시아 모호 폭 문자라 터미널 설정에 따라 줄이 어긋날 수 있다. 이미 쓰는 문자와 같은 위험이다.
- 모르는 플랫폼 id에 대한 `platformLabel`의 동작은 구현할 때 확인한다.

## 개정 이력

| 날짜 | 내용 | 승인 |
|---|---|---|
| 2026-12-15 | 최초 승인 | 사용자 |
| 2026-12-15 | 막대 문자를 `█`에서 `▆`로 변경(막대 사이 구분) | 사용자 요청 |
| 2026-12-16 | Grok와 Activity, 수치 띠와 Top tools, Recent errors와 Apply 사이에 빈 줄 추가. 빈 줄은 남는 행에만 그림(`gapAfterRow`) | 사용자 요청 |
