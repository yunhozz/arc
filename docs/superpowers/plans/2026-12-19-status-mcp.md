# Status 화면에 MCP 연결 지도 통합 구현 계획

> **실행 방식:** ARC Orchestrator가 작업마다 fresh Implementer → fresh Tester → 인수 → 커밋 순서로 진행한다. 체크박스는 진행 표시일 뿐 커밋 단위가 아니다. 작업 하나가 구현 커밋 하나다.

**Goal:** 홈의 MCP 메뉴를 없애고, Status 화면을 "연결 지도" 한 화면으로 다시 만든다. 같은 작업에서 `◀ 값 ▶` 표시 전환, D4 문구 수정, `runCli` 결함 수정도 한다.

**Architecture:** 먼저 공용 렌더 기초(`cellWidth`, `arrowValue`, 배열 `gapAfterRow`)를 바꾼다. 그 위에 지도를 그리는 순수 함수(`lib/tui/status.mjs`)와 화면 실행기(`runStatusScreen`)를 차례로 올린다. 실행기는 기존 MCP 화면의 오류 화면, poll, 확인 화면 조각을 함께 쓴다. 마지막에 `app.mjs`를 새 화면에 연결하고 옛 MCP 화면을 지운다. 그래서 작업이 끝날 때마다 트리는 빌드되고 테스트가 통과한다. 시간에 따라 바뀌는 동작은 `now`, `setInterval`, `clearInterval`, `readState`, `motion`을 주입해서 시험한다.

**Tech Stack:** Node.js 22+, ESM(`.mjs`), `node:test`, `expect`(PTY 테스트)

**Spec:** `docs/superpowers/specs/2026-12-19-status-mcp-design.md`, SHA-256 `4a6a41d0e944b7ba054d1adf6e6d7574fbed67588bde9ef67beee6f4533f5ada`, 사용자 승인 완료. 아래의 "설계 §N"은 이 문서를 가리킨다.

- 난이도: Planned
- 대상: worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/ui-skills`, branch `feat/ui-skills`, 기준 HEAD `e51b671b`
- 저장 경로: `docs/superpowers/plans/2026-12-19-status-mcp.md`

## 전역 제약

- `src/mcp/*`와 `src/runtime/*`는 바꾸지 않는다(AC12, 설계 §15). 따라서 `node scripts/build.mjs`는 필요 없다.
- `lib/tui/*.mjs`는 `MANIFEST.sha256`가 보호하는 파일이다. 새로 만드는 `lib/tui/status.mjs`도 디렉터리 순회로 목록에 들어간다. `lib/tui`를 고친 작업은 마지막에 MANIFEST를 갱신하고 CHECK-M을 통과해야 한다. `README*.md`, `docs/**`, `tests/**`는 manifest 대상이 아니다.
- `stateLabel` 문구는 바꾸지 않는다(AC3). 서버 응답 필드는 그대로 둔다(설계 §10).
- 배경색은 쓰지 않는다(설계 §6). 지도에 쓰는 기호는 모두 `cellWidth` 1이다(AC13). span의 `from`/`to`는 문자 단위다.
- 동작을 바꿀 때는 실패하는 테스트를 먼저 쓴다.
- Implementer와 Tester는 Git 상태를 바꾸지 않고 네트워크를 쓰지 않는다. `tests/node/runtime-git.integration.test.mjs`를 `ARC_RUN_GIT_INTEGRATION=1`로 실행하는 일은 Orchestrator만 한다(파일 머리 주석 `:1-2`).
- 구현 작업은 병렬로 진행하지 않는다. 대부분의 작업이 `MANIFEST.sha256`과 `tests/node/tui-app.test.mjs`를 함께 바꾸기 때문이다.

### 공통 명령 (worktree 루트에서 실행)

| 이름 | 명령 | 통과 조건 |
|---|---|---|
| NODE(files) | `ARC_MCP_SYSTEM=off node --test <files>` | `fail 0` |
| MANIFEST | `node scripts/update-manifest.mjs` | `Updated manifest (N files)` |
| CHECK-M | `node scripts/update-manifest.mjs --check` | `Protected payload manifest verified` |
| GIT-INT | `ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/runtime-git.integration.test.mjs` | `fail 0` (Orchestrator만 실행) |

- `tests/node/tui-app-pty.test.mjs`는 `expect`가 없으면 건너뛴다(`skip:!available`). Tester는 skip 수를 보고한다. skip이 있으면 그 테스트는 통과로 치지 않고 Orchestrator가 판단한다.

## 검토에서 먼저 볼 입력

각 입력의 테스트는 괄호 안 작업에 넣는다.

1. 상태 이름이 연결 구간보다 길다. `Available (auth unverified)`는 27칸, `Unsupported version`은 19칸이다. 줄이 67칸을 넘거나 상자가 밀리면 안 된다. (T2, 열린 결정 O1)
2. 플랫폼이 5개 이상이다(테스트 registry `eta`, `zeta`). 상자 안쪽 줄이 늘어나도 80×24에서 선택 행이 가려지면 안 된다. (T2, T3)
3. 플랫폼 이름이 8칸을 넘거나 제어 문자를 포함한다. `…`로 자르고 escape한다. (T2)
4. `lastCallAt`이나 오류 `at`이 형식에 맞지 않거나 미래 시각이다. `—` 또는 `0s ago`로 그리고 예외가 나면 안 된다. (T2)
5. poll 읽기가 실패하거나 1초를 넘긴다. 그 차례는 건너뛰고 표본과 펄스 기준값을 바꾸지 않는다. (T3)

## 파일 구조

| 파일 | 책임 | 작업 |
|---|---|---|
| `lib/tui/render.mjs` | `cellWidth` 목록, `arrowValue` | T1 |
| `lib/tui/interface.mjs` | 배열 `gapAfterRow`, 선택 행 span `choiceSpans` (O2 A안) | T1 |
| `lib/tui/status.mjs` (신규) | 지도·헤더·sparkline·펄스·높이 배분 순수 함수(T2), `runStatusScreen`(T3) | T2 → T3 |
| `lib/tui/mode.mjs` | `stateLabel` export와 `statusSummary` 추가(T2), `statusInfo` 삭제(T4) | T2 → T4 |
| `lib/tui/mcp.mjs` | 공용 조각 export(T2), poll·오류 화면 추출과 D4 끄기 확인 문구(T3), 옛 화면 삭제와 홈 문구(T4) | T2 → T3 → T4 |
| `lib/tui/app.mjs` | 홈 항목, `status` 분기 연결, `mcp` 분기 삭제 | T4 |
| `tests/node/tui-status.test.mjs` (신규) | 지도 렌더(T2), 실행기(T3) | T2 → T3 |
| `tests/node/runtime-git.integration.test.mjs` | `saveRevision` 수정 | T6 |
| `README.md`, `README-ko.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `docs/images/mcp-lifecycle.svg` | 안내 문구 | T5 |
| `MANIFEST.sha256` | 보호 파일 해시 | T1–T4 |

### 이 기능의 동작을 고정한 소비자 (검색으로 확인)

| 파일 | 고정한 내용 | 처리 작업 |
|---|---|---|
| `tests/node/tui-render.test.mjs:727-728` | `arrowValue` 기대값 `< KR >`, ` <KR> ` | T1 |
| `tests/node/tui-setup.test.mjs:30,149,152,154,405,437,564-568,573,578` | `< Supervised >` 같은 화살표 값 | T1 |
| `tests/node/tui-custom-preset.test.mjs:60,132,142,150,152,154,164,172,174,176,188,235,238,243,250,260,261,274,277` | 화살표 값 | T1 |
| `tests/node/capability-surfaces.test.mjs:118,248` | `Platform < Claude >`, `Effort < default >` | T1 |
| `tests/node/tui-app-pty.test.mjs:145,184,188` | `< English >`, `< Korean >`, `< On >`, `< Off >` | T1 |
| `tests/node/tui-app-pty.test.mjs:35,44,73-77,80,83,87,101,104,121,124,162-164,183-191` | 홈 이동 횟수(Uninstall은 `down` 3번), 옛 Status 행, MCP 화면 | T4 |
| `tests/node/tui-mcp.test.mjs:211,270,314,330,342,351,361,371,394,485,659,764` | `Server +< On >` 형태 | T1 |
| `tests/node/tui-mcp.test.mjs` 나머지 (`mcpScreenRows`, `runMcpScreen`, `[A]`·`[B]`, Activity·Top tools, 높이 `rows − 11`, `[C]`·`[D]`) | 옛 MCP 화면, 끄기 확인 문구, 홈 한 줄 | T3(`[C]` 문구) → T4 |
| `tests/node/tui-app.test.mjs:1225-1309` | `rowsAfterInfo`, `gapAfterRow` | T1 |
| `tests/node/tui-app.test.mjs` 홈·Status 범위 (`:17-48`, `:277-337`, `:371-470`, `:484-503`, `:545-675`, `:787-942`, 그리고 `down(2)`·`down(3)`이 있는 줄) | 홈 5개 항목, `'MCP'`, 옛 Status 행(`Installed on`, `Version`, `Notes`), `statusInfo`, Upgrade 기본 선택 Back | T4 |
| `tests/node/grok-platform.test.mjs:12,63-67,216,226,235` | `statusInfo` 출력 | T4 |
| `tests/node/management-status.test.mjs:63-65` | Status 화면의 `/^Codex +/` 행 | T4 |
| `tests/node/mcp-env.test.mjs:12,212-218` | `mcpScreenRows`, `mcpHomeLine` | T4 |
| 바꾸지 않음: `tests/node/tui-action-rows.test.mjs:50`, `tests/node/tui-terminal.test.mjs:129,157`, `tests/node/tui-render.test.mjs:111,160`, `tests/node/tui-app.test.mjs:470,610`, `tests/node/derive-install-plan.test.mjs`, `tests/node/gemini-platform.test.mjs`, `tests/node/upgrade-cli.test.mjs:143` | 렌더러나 `createTuiInterface`에 직접 넣은 고정 행이나 `homeStatusLine`만 쓰고, 홈이나 Status 실행 경로를 지나지 않는다 | — |

---

### Task T1: 렌더·인터페이스 기초 (D6, 기호 폭, 배열 gap)

**목표:** `◀ 값 ▶` 표시를 모든 화면에 적용한다. 지도 기호의 폭을 1칸으로 맞춘다. `gapAfterRow`가 배열도 받게 한다. (AC13, AC16, AC7의 인터페이스 부분)

**선행:** 없음.

**Files:**
- Modify: `lib/tui/render.mjs` (`:12`, `:22`), `lib/tui/interface.mjs` (`:37`, `:67`, `:76-77`), `MANIFEST.sha256`
- Test (modify): `tests/node/tui-render.test.mjs`, `tests/node/tui-app.test.mjs` (`gapAfterRow` 묶음 `:1266-1309`), `tests/node/tui-setup.test.mjs`, `tests/node/tui-custom-preset.test.mjs`, `tests/node/capability-surfaces.test.mjs`, `tests/node/tui-mcp.test.mjs` (화살표 기대값만), `tests/node/tui-app-pty.test.mjs` (`:145`, `:184`, `:188`의 화살표만)

**Interfaces:**
- Produces: `arrowValue(text, frame, active) → string`. 시그니처는 그대로다. 값은 `'◀ '+text+' ▶'`이고, `active`이면서 `Math.floor(frame/5)%2===1`일 때는 `' ◀'+text+'▶ '`이다.
- Produces: `menu(..., {gapAfterRow?: number | number[]})`. 배열의 각 값은 그 인덱스의 행 뒤에 빈 줄 하나를 뜻한다. 범위 밖 값은 버리고, 정렬하고, 중복을 없앤다. 모든 빈 줄은 `available − information.length ≥ display.length + gaps.length`일 때만 함께 그리고, 아니면 모두 뺀다. 빈 줄은 선택 대상(`choiceIndices`)과 클릭 대상이 아니다. `beforeGap`은 `before` 이하 위치에 있는 gap 수만큼 늘린다. 정수 하나를 주면 지금과 출력이 같아야 한다.

- [x] **1단계: 실패하는 테스트 작성**
  - `tui-render.test.mjs:728`: 기대값을 `◀ KR ▶`와 ` ◀KR▶ `로 바꾸고, 길이 6과 `cellWidth` 합 6을 함께 확인한다.
  - 새 테스트 `cellWidth gives one cell to status map symbols`: `✓ ⟳ ◀ ▶`가 1인지, 지도 기호 `━ ┄ ╌ ─ ╳ ┥ ┤ │ ╭ ╮ ╰ ╯ ┰ ┝ ┕ └ ▁ ▂ ▃ ▄ ▅ ▆ ▇ █ · ● ○ ◌ ⚠ ↑ → … ⠹`가 모두 1인지 확인한다.
  - `tui-app.test.mjs`의 `gapMenu` 묶음에 세 테스트를 추가한다.
    - `gapAfterRow array adds every blank line only when all fit`: 행 5개, `[1,2]`, 높이가 충분할 때와 1줄 모자랄 때를 비교한다. 모자라면 빈 줄이 하나도 없어야 한다.
    - `gapAfterRow array blanks are skipped by arrows and clicks`
    - `gapAfterRow integer output is unchanged`: 기존 `:1273-1309` 기대값을 그대로 쓴다.
- [x] **2단계: 실패 확인.** `NODE(tests/node/tui-render.test.mjs tests/node/tui-app.test.mjs)` → 새 테스트가 FAIL한다.
- [x] **3단계: 구현.** `render.mjs:12`의 문자 클래스에 `✓⟳◀▶`를 넣는다. `:22`의 `arrowValue`를 바꾼다. `interface.mjs`의 `gap`, `gapAt`, `withGap`, `beforeGap` 계산을 배열 기준으로 일반화한다. 정수 하나는 `[n]`으로 정규화한다.
- [x] **4단계: 화살표 값을 고정한 테스트를 모두 바꾼다.** 소비자 표의 T1 줄이 대상이다. `< X >`는 `◀ X ▶`, ` <X> `는 ` ◀X▶ `가 된다. PTY의 `expect -re {> Language +< English >}`는 `◀ English ▶`로, `:184`·`:188`도 같은 방식으로 바꾼다. `tui-mcp.test.mjs:659,764`의 정규식 `/ +< On >$/`는 `/ +◀ On ▶$/`가 된다.
- [x] **5단계: 남은 것이 없는지 검색.** `lib/`와 `tests/`에서 `< [A-Za-z][^<>]* >` 형태의 화살표 값과 `' <'`, `'> '`(선택 표시 `'> '`는 제외)를 찾는다. 화살표 값이 0건이어야 한다(AC16).
- [x] **6단계 (O2 A안 확정):** `menu`에 `choiceSpans?: (action, state) => Span[] | undefined`를 추가한다. 보이는 선택 행의 `screen.rowSpans` 자리에 넣는다. 테스트 `choiceSpans colors a choice row value without changing selection or kinds`를 추가한다.
- [x] **7단계: 통과 확인.** 아래 필수 검사를 실행한다.
- [x] **8단계: MANIFEST → CHECK-M**
- [x] **9단계: 커밋 (Orchestrator)**

**완료 기준:**
- T1-C1: `arrowValue`의 두 모양과 길이 (AC16)
- T1-C2: `cellWidth`의 네 기호와 지도 기호가 1 (AC13)
- T1-C3: 배열 gap은 모두 그리거나 모두 빼고, 선택·클릭 대상이 아니다. 정수 gap의 출력은 그대로다 (AC7의 인터페이스 부분)
- T1-C4: 코드와 테스트에 `< 값 >` 화살표 표시가 없다 (AC16)

**필수 검사:** `NODE(tests/node/tui-render.test.mjs tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/capability-surfaces.test.mjs tests/node/tui-mcp.test.mjs tests/node/tui-app-pty.test.mjs)`, CHECK-M, 5단계 검색 결과

**관련 테스트와 이유:** 다섯 화면 파일은 `arrowValue` 출력을 고정한다. `tui-app`은 `menu`의 gap을 고정한다. `tui-render`는 폭과 `arrowValue`를 고정한다.

**보류 조건:** 없음 (O2 확정).

---

### Task T2: 연결 지도 순수 렌더러

**목표:** 화면 상태와 시각을 받아 헤더, 지도, 오류 줄, Notes, sparkline, 펄스 위치를 돌려주는 순수 함수를 만든다. 화면에는 아직 연결하지 않는다. (AC2–AC6, AC11의 렌더 부분, AC13)

**선행:** T1

**Files:**
- Create: `lib/tui/status.mjs`, `tests/node/tui-status.test.mjs`
- Modify: `lib/tui/mode.mjs` (`stateLabel` export, `statusSummary` 추가. `statusInfo`는 남긴다), `lib/tui/mcp.mjs` (export만 추가), `MANIFEST.sha256`

**Interfaces:**
- Consumes: T1의 `cellWidth`. 그리고 `fitChoiceRow`, `escapeTerminalText`, `platformAccent`.
- Produces (`mcp.mjs`에서 export, 동작 변경 없음): `duration(ms)`, `relativeCall(iso, now)`, `errorLabels`, `registrationsOf(state)`, `healthy(state)`, `isInstalled(status)`, `errorListOf(state)`, `ruleFg`, `titleFg`
- Produces (`mode.mjs`):
  - `stateLabel(status, runtime) → string`: 기존 함수를 export만 한다.
  - `statusSummary(installState, statuses, registry = installerRegistryOf(), {version} = {}) → {platforms: {runtime, status, state}[], settings: {runMode, language, subagents} | null, mixed: string | null, unverified: boolean, notes: string[]}`
    - `settings`의 값이 서로 다르면 `'mixed'`다. 계산은 `mode.mjs:52-60`과 같다.
    - `mixed`는 composite일 때 `mixedLabel`이다.
    - `notes`는 `• <message> (<labels>)` 묶음 뒤에 versionNote `• <note>`를 둔다. 계산은 `:68-109`와 같고, `Notes` 제목 줄은 없다.
- Produces (`status.mjs`):
  - `MAP_WIDTH = 67`, `NARROW_BELOW = 70`
  - `sparkline(samples: (number|'fail')[]) → {text, spans}`
    - 항상 10칸이다. 표본이 모자라면 왼쪽을 `·`(muted)로 채운다.
    - 높이 단계는 `top = max(성공 표본 최댓값, 50)`, 인덱스는 `clamp(ceil(v/top*8)−1, 0, 7)`이다. 문자는 `▁▂▃▄▅▆▇█`, 색은 `ruleFg`다.
    - 실패 표본은 `╳`(error)다.
  - `addSample(samples, state) → samples`
    - 켜짐·응답이면 `latencyMs`, 켜짐·무응답이면 `'fail'`을 더한다. 꺼짐이나 설정 없음이면 그대로 돌려준다.
    - 최근 10개만 남기고, 새 배열을 돌려준다.
  - `createPulses() → {baseline: Map|undefined, started: Map<id,number>, flash: Set<id>}`
  - `trackCalls(pulses, state, at) → void`
    - 첫 호출은 기준값만 정한다.
    - `byPlatform[id].calls`가 늘면 `started.set(id, at)`을 하고 `flash`에 넣는다. 펄스 중이면 다시 시작한다.
    - 값이 줄면 기준값만 바꾼다. `flash`는 매번 이번 poll 결과로 바꾼다.
  - `pulseCell(startedAt, now) → number | undefined`: `Math.floor((now−startedAt)/80)*2`. 26 이상이면 `undefined`다.
  - `statusHeader({version, summary, installedCount, columns, horizontal}) → {text, spans}`
  - `mapRows({state, summary, registry, packageVersion, samples, pulses, motion, now, columns, fourthLine = true}) → {text, spans}[]`: 70열 이상이면 가로 지도, 미만이면 세로 지도다.
  - `errorLine(state, {now, registry, horizontal}) → {text, spans}`: 표시할 오류가 없으면 text는 `' '`이다(AJ4).
  - `recentErrorsValue(state, now) → {text, tone}`: `none`/muted, `N · newest <경과>`/error, `—`/muted
  - `statusLayout(input, {columns, rows, choiceCount, noticeCount}) → {text, tone?, spans?}[]`: 헤더, 빈 줄, 지도, 오류 줄, Notes를 높이에 맞게 줄인 info 행이다. 규칙은 아래 3단계에 있다.

- [x] **1단계: 실패하는 테스트 작성** (`tests/node/tui-status.test.mjs`, fixture는 `tui-mcp.test.mjs:12-44` 형식, `now` 고정)
  - `[map-80] horizontal map matches §4-2 to §4-5 text`: 각 상태를 `renderScreen`으로 80×24 렌더한다. 헤더부터 오류 줄까지 설계 §4-2·§4-3·§4-4·§4-5의 줄과 같은지 비교한다. 모든 지도 줄의 `cellWidth` 합이 67 이하이고 `columns − 3`을 넘지 않는지도 확인한다. sparkline 10칸은 비교에서 빼고 `[spark]`에서 따로 확인한다(아래 수정 메모 2).
  - `[map-60] vertical map matches §4-6`: 상자, 줄기 문자 `┝━━━━`·`│    `·`┕━━━━`·`└┄┄┄┄`·`└`, 이름 `padEnd(8)`. `fourthLine:false`이면 상자 안쪽이 3줄이다.
  - `[dot] every §5-2 row`: 상태 이름마다 점 문자와 span role(ok/warn/error/muted)
  - `[line] every §5-3 row`: 조건마다 선 문자, 라벨, 이음 문자, 색
    - 앞 선 길이는 `26−4−(라벨폭+2)`, 최소 2
    - 60초 안이면 role `ok`, 아니면 `ruleFg`
    - `failed`이면 앞 선 가운데 `╳`
    - 무응답이면 영역 인덱스 12에 `╳`, 라벨 없음
    - 꺼짐이면 `'─ '.repeat(11)+'off '`와 `│`
    - 설치 안 됨·미지원·설정 없음이면 `'  '+라벨`을 26칸에 맞추고 `│`
  - `[error] ⚠ only within 60 minutes`: 59분과 61분을 비교한다. 라벨 뒤 ` ⚠`, 오류 줄의 형식, `errorLabels`
  - `[box] four states, restart warning over in-flight`: §5-4 표의 네 상태. `connection_refused`는 `connection refused`로 보인다. 응답 시간 99/100/500/501 ms의 색. 버전이 다를 때 `⚠ restart: v<server> running`이 `⟳ N call(s) in progress`보다 먼저 나온다.
  - `[spark] scale, fail, empty`: `[3,9,15]`이면 `·······▁▂▃`. 상한 50 ms를 확인한다. `'fail'`이면 `╳`. `addSample`은 꺼짐과 설정 없음에서 표본을 더하지 않고 11번째에서 가장 오래된 것을 버린다.
  - `[pulse] start, move, restart, ignore first and decrease`
    - `trackCalls` 첫 호출은 펄스를 만들지 않는다. 증가하면 시작하고, 감소하면 펄스 없이 기준값만 바뀐다.
    - `pulseCell(0, 0)=0`, `pulseCell(0, 80)=2`, `pulseCell(0, 1040)=undefined`
    - `mapRows`가 점을 `[240,255,248]` 굵게 그리고, 라벨 위(앞뒤 공백 포함)에는 그리지 않는다.
  - `[pulse-static] motion false paints the flashed line until next poll`
  - `[header] badges and settings`
    - `↑ 0.9.3`(warn 굵게), `✓ latest`(ok), `? latest unavailable`(muted)
    - 왼쪽 묶음은 가로 배치에서 29칸, 세로 배치에서 24칸이다.
    - composite이면 `· <mixed>`, unverified이면 `· unverified`(warn)를 붙인다. 설치 0개면 `◌ run Configure`(warn)다.
  - `[layout] shrink order`: 높이를 줄여 가며 확인한다. 순서는 Notes를 `… +N more`로 줄이기, 그다음 세로 배치의 넷째 줄 빼기다. 묶음 빈 줄은 인터페이스가 먼저 빼므로 여기서는 `choiceCount`만 계산한다.
  - 검토 입력 1–4번 테스트: 5개 플랫폼, 긴 이름과 제어 문자, 잘못된 시각, 긴 상태 이름(O1 결정에 따른 기대값)
  - `[summary] statusSummary`: `tui-app.test.mjs:855-917`의 `statusInfo` 사례를 새 반환 형태로 옮긴다. Grok의 `GROK_HOME is not verified (Grok)` note도 포함한다.
- [x] **2단계: 실패 확인.** `NODE(tests/node/tui-status.test.mjs)` → 모듈이 없어서 FAIL한다.
- [x] **3단계: 구현.**
  - 가로 기하는 설계 §5-1을 따른다. 플랫폼 줄은 `'  '+이름8+점+' '+영역26+이음1+안쪽27+'│'`이다. 상자 위 테두리는 텍스트 38칸 위치에서 시작한다. 안쪽 줄 수는 `max(플랫폼 수, 4)`다.
  - `statusLayout`의 높이 배분:
    - `available = rows − 2 − noticeCount − 4`
    - `fixed = 헤더1 + 빈 줄1 + 지도 줄 + 오류 줄1 + 인터페이스가 붙이는 빈 줄1`
    - `room = available − fixed − choiceCount`
    - Notes의 줄바꿈 후 줄 수가 `room`보다 많으면 `room−1`줄을 보여 주고 `… +N more`(tone note)를 붙인다.
    - 그래도 `room < 0`이고 세로 배치이면 넷째 줄을 뺀다.
    - 남는 부족분은 메뉴 스크롤에 맡긴다.
- [x] **4단계: 통과 확인.** 필수 검사를 실행한다.
- [x] **5단계: MANIFEST → CHECK-M**
- [x] **6단계: 커밋 (Orchestrator)**

**완료 기준:**
- T2-C1: §4-2–§4-5 줄 일치, 67칸, `columns − 3` 이하 (AC2)
- T2-C2: §5-2와 §5-3의 모든 행, `stateLabel` 문구 그대로 (AC3)
- T2-C3: 상자 네 상태, 재시작 경고, 진행 중 호출 (AC4)
- T2-C4: sparkline 규칙 (AC5의 렌더 부분)
- T2-C5: 펄스의 시작·위치·재시작·무시, 그리고 motion이 없을 때의 대체 표시 (AC6의 렌더 부분)
- T2-C6: 세로 지도와 줄이는 순서 (AC11의 렌더 부분)
- T2-C7: `statusInfo`의 기존 테스트가 그대로 통과한다(아직 사용 중)

**필수 검사:** `NODE(tests/node/tui-status.test.mjs tests/node/tui-mcp.test.mjs tests/node/tui-app.test.mjs tests/node/grok-platform.test.mjs)`, CHECK-M

**관련 테스트와 이유:** `tui-status`는 새 함수를 검사한다. `tui-mcp`, `tui-app`, `grok-platform`은 `mcp.mjs`와 `mode.mjs`의 export를 추가해도 기존 동작이 그대로인지 확인한다.

**보류 조건:** 없음 (O1 B안 확정).

---

### Task T3: Status 화면 실행기

**목표:** `runStatusScreen`이 poll, sparkline, 펄스, 선택 행과 묶음 빈 줄, Apply 확인, Recent errors, Upgrade 반환을 처리한다. 앱에는 아직 연결하지 않는다. 끄기 확인 문구를 D4로 바꾼다. (AC5–AC10, AC12)

**선행:** T2

**Files:**
- Modify: `lib/tui/status.mjs` (`runStatusScreen` 추가), `lib/tui/mcp.mjs`, `MANIFEST.sha256`
  - `mcp.mjs`에서 바꿀 것:
    - `showErrors`(`:297-332`)를 `showRecentErrors`로, poll(`:277-296`)을 `startPoll`로 추출한다. `runMcpScreen`도 이 둘을 쓰게 한다.
    - `confirmTargets`를 export한다.
    - `errorsSummary`의 `'None'`은 그대로 둔다. 옛 화면은 T4에서 지운다.
    - `:192` 문구를 바꾼다.
- Test: `tests/node/tui-status.test.mjs` (실행기 사례 추가), `tests/node/tui-mcp.test.mjs` (`[C]` `:100`과 끄기 확인 문구를 고정한 다른 줄)

**Interfaces:**
- Consumes: T2의 모든 status 함수, `mcpConfirmRows`, T1의 배열 `gapAfterRow`와 `choiceSpans`
- Produces (`mcp.mjs`):
  - `startPoll({read, onResult, setInterval, clearInterval}) → stop()`
    - 1000 ms마다 `read()`를 부른다. 앞선 읽기가 끝나지 않았으면 그 차례는 건너뛴다.
    - 성공하면 `onResult(state)`를 부르고, 실패하면 아무것도 하지 않는다.
    - `stop()`을 부른 뒤에는 결과를 무시한다.
  - `showRecentErrors({ui, getState, startPoll: () => stop, now, registry}) → Promise<void>`: 동작은 `:297-332`와 같다.
  - `confirmTargets(kind, cache, platforms, context, registry)`
- Produces (`status.mjs`): `runStatusScreen({ui, context, api: {enable, disable}, registry, statuses, installState, version, packageVersion, readState = readMcpState, initialState, motion = false, setInterval = globalThis.setInterval, clearInterval = globalThis.clearInterval, now = () => Date.now()}) → Promise<'upgrade' | undefined>`
  - 행은 `['MCP server','Recent errors',...(version.canUpgrade?['Upgrade']:[]),'Apply']`와 backRow다.
  - `gapAfterRow`는 업그레이드가 있으면 `[1,2]`, 없으면 `[1]`이다.
  - `actionKinds`는 `[undefined, undefined, ...(canUpgrade?['confirm']:[]), 'confirm']`이다.
  - 기본 선택은 0(§4-2의 `>`)이다. ARC가 설치된 플랫폼이 0개면 행은 `[]`이고 Back만 있다. 이때 poll은 하지 않는다.
  - `titleDetails`는 켜져 있을 때 `{spinner:true, suffix:'live · 1s', rule:true}`, 아니면 `{rule:true}`다.
  - `hint`는 기본 메뉴(`←/→ Change` 포함)다.
  - 행 이름은 `padEnd(20)`에 맞춘다. 값은 `arrowValue(On/Off)`, `recentErrorsValue`, `<현재> → <최신>`이다.
  - `onHorizontal`은 0번 행에서만 `wanted`를 바꾸고 notice를 지운다.
  - Apply, Recent errors, 확인 화면의 흐름은 `mcp.mjs:365-395`와 같다. 성공하면 Status에 남는다.
  - Upgrade를 고르면 `'upgrade'`를 돌려준다. Back과 Esc는 `undefined`를 돌려주거나 `ARC_TUI_HOME`을 그대로 전파한다. 어느 경우든 `finally`에서 poll을 멈춘다.
  - 표본과 펄스는 실행기 안에서 유지한다. Recent errors와 Apply 확인 화면에 다녀와도 남고, 실행기가 반환하면 버린다.
  - interval poll 결과만 `addSample`과 `trackCalls`에 넣는다. 처음 상태와 Apply 뒤에 다시 읽은 상태는 `cache`만 바꾼다.

- [x] **1단계: 실패하는 테스트 작성** (가짜 `ui.menu`가 options를 받아 `info({columns, rows})`, `formatRow`, `onHorizontal`을 직접 부르는 방식. `tui-mcp.test.mjs`의 기존 fixture 형식을 쓴다. 가짜 `setInterval`은 콜백을 저장해 두고 테스트가 `await tick()`으로 실행한다. `now`는 변수다.)
  - `[rows] order and gaps with and without upgrade` (AC7, AC10)
  - `[rows] zero installed platforms show Back only and no poll` (설계 §4-7)
  - `[poll] reads every second with timeoutMs 800, skips while pending, keeps polling when off, stops on Back, Esc, Apply confirm, busy and Upgrade` (AC12): 가짜 `clearInterval` 호출 수와 시점으로 확인한다.
  - `[spark] samples accumulate across polls, survive Recent errors, reset on re-entry` (AC5)
  - `[pulse] first poll no pulse, increase pulses at injected now, motion false uses flash` (AC6)
  - `[apply] enable/disable only after confirm; No changes to apply.; failure shows result page; success stays` (AC8): `mcpConfirmRows('off')`의 마지막 줄이 `ARC workflows stop while MCP is off. Turn it on again in Status to resume.`인지 확인한다.
  - `[errors] Recent errors returns with selection, wanted and notice kept` (AC9)
  - `[upgrade] returns 'upgrade' and stops poll` (AC10)
  - `[layout-80] full screen through createTuiInterface at 80×24 equals §4-2 lines`: 렌더 결과에서 제목줄 스피너 문자와 sparkline 칸만 빼고 줄 단위로 같아야 한다. 묶음 빈 줄도 포함한다.
  - `[layout-60] §4-6 drops gaps then fourth line`
  - 검토 입력 5번: `read`가 reject하거나 1초 넘게 걸리면 표본, 기준값, `cache`가 그대로다.
- [x] **2단계: 실패 확인.** `NODE(tests/node/tui-status.test.mjs)` → `runStatusScreen`이 없어서 FAIL한다.
- [x] **3단계: 구현.** `mcp.mjs`를 추출하고 `:192` 문구를 바꾼다. `tui-mcp.test.mjs`의 끄기 확인 문구 기대값을 갱신한다(`direct node calls`로 검색. `:8` `offWarning`을 고정한 줄은 T4에서 다룬다). 그다음 `runStatusScreen`을 쓴다.
- [x] **4단계: 통과 확인.** 필수 검사를 실행한다.
- [x] **5단계: MANIFEST → CHECK-M**
- [x] **6단계: 커밋 (Orchestrator)**

**완료 기준:**
- T3-C1: 행 순서, 빈 줄, Back만 표시 (AC7, 설계 §4-7)
- T3-C2: poll 간격·건너뛰기·멈춤 시점 (AC12)
- T3-C3: 표본과 펄스의 수명 (AC5, AC6)
- T3-C4: Apply 확인 뒤에만 enable/disable, D4 끄기 문구 (AC8)
- T3-C5: Recent errors에서 돌아와도 상태 유지 (AC9)
- T3-C6: Upgrade 반환 (AC10의 실행기 부분)
- T3-C7: 80×24 전체 화면이 §4-2와 같다 (AC2), 60×24가 §4-6을 따른다 (AC11)
- T3-C8: 기존 `runMcpScreen` 테스트가 추출 후에도 통과한다

**필수 검사:** `NODE(tests/node/tui-status.test.mjs tests/node/tui-mcp.test.mjs tests/node/tui-app.test.mjs tests/node/mcp-env.test.mjs tests/node/tui-app-pty.test.mjs)`, CHECK-M

**관련 테스트와 이유:** `tui-mcp`, `mcp-env`, `tui-app-pty`는 추출 대상인 옛 MCP 화면과 끄기 확인 화면을 실행한다. `tui-app`은 `menu`와 홈을 함께 실행한다.

---

### Task T4: 앱 연결, 옛 MCP 화면 제거, 홈 문구

**목표:** 홈을 Configure, Status, Uninstall, Exit로 바꾸고 Status가 새 화면을 열게 한다. 옛 MCP 화면 코드와 `statusInfo`를 지운다. 홈 MCP 한 줄의 문구를 바꾼다. (AC1, AC10, AC8의 꺼짐 안내)

**선행:** T3

**Files:**
- Modify:
  - `lib/tui/app.mjs`
    - `:12`: import를 `mcpHomeLine`과 `runStatusScreen`으로 바꾼다.
    - `:15`: `statusInfo` import를 뺀다.
    - `:18`: MCP 항목을 뺀다.
    - `:171-177`: `runStatusScreen`을 부른다.
    - `:179-182`: 분기를 지운다.
  - `lib/tui/mcp.mjs`: 다음을 지운다.
    - 함수 `sectionHeading`, `activityStrip`, `topToolRows`, `mcpDetails`, `mcpScreenRows`, `runMcpScreen`(`:53-181`, `:262-396`)
    - 상수 `installFirst`(`:7`), `offWarning`(`:8`), `registrationLabels`
    - `errorsSummary`
    - 사용하지 않게 된 import
  - `lib/tui/mode.mjs`: `statusInfo`를 지운다.
  - `MANIFEST.sha256`
- Test (modify): `tests/node/tui-app.test.mjs`, `tests/node/tui-app-pty.test.mjs`, `tests/node/tui-mcp.test.mjs`, `tests/node/grok-platform.test.mjs`, `tests/node/management-status.test.mjs`, `tests/node/mcp-env.test.mjs`

**Interfaces:**
- Consumes: `runStatusScreen`(T3), `statusSummary`(T2)
- Produces: `mcpHomeLine(state, {now = Date.now()} = {}) → {text, tone}`
  - 켜짐·응답이고 기록이 있으면 `MCP ● On · last call <relativeCall(모든 플랫폼 lastCallAt 최댓값)>`(ok)
  - 기록이 없으면 `MCP ● On · not used yet`(ok)
  - 나머지 세 상태는 그대로 둔다.
- `app.mjs`의 `status` 분기: 업데이트 확인은 지금처럼 busy로 한 번 한다(J5). 다음으로 `const result = await runStatusScreen({ui, context, api:{enable: api.enableMcp ?? mcp.enable, disable: api.disableMcp ?? mcp.disable}, registry, statuses, installState, version, packageVersion, readState: api.readMcpState, initialState: mcpState, motion: session.motion === true})`를 부른다. 결과가 `'upgrade'`가 아니면 `prepared = null`로 둔다. `mcp`는 `context.mcp ?? createMcpStep()`이다.

- [x] **1단계: 실패하는 테스트 작성**
  - `tui-app.test.mjs:800-803`: 제목과 기대값을 `['MCP ◌ Not set up','','Configure','Status','Uninstall','Exit']`로 바꾼다. `:438`, `:462`(`rows.length===6`), `:468`도 같다.
  - 새 테스트 `Status opens the status map once per entry with one update lookup`: `requests.length===1`과 지도 줄이 있는지 확인한다.
  - `status upgrade` 묶음(`:805-942`): Upgrade 행이 지도 아래 세 번째 묶음에 있는지, 기본 선택이 `MCP server`인지, 업그레이드가 없으면 Upgrade 행이 없는지 확인한다. `down(2), enter`로 Upgrade를 고르면 준비된 snapshot이 한 번 실행되는지도 확인한다.
  - `tui-mcp.test.mjs` `[D]`: 새 홈 문구 두 가지
- [x] **2단계: 실패 확인.** `NODE(tests/node/tui-app.test.mjs tests/node/tui-mcp.test.mjs)` → FAIL
- [x] **3단계: 구현** (위 Files와 Interfaces)
- [x] **4단계: 기존 소비자 갱신** (소비자 표의 T4 줄)
  - 홈 인덱스가 바뀐다. MCP(2)가 없어지고 Uninstall은 3에서 2로, Exit는 4에서 3으로 간다. `tui-app.test.mjs`의 `down(3)`/`down(2)`와 PTY의 `down\ndown\ndown`으로 Uninstall에 가는 곳을 하나씩 확인해 고친다.
  - 옛 Status 행(`Installed on`, `Version`, `Notes`, `Claude         Available`)을 고정한 `tui-app.test.mjs`의 Status 테스트를 새 기준으로 옮긴다. 플랫폼 상태는 지도 줄의 라벨과 점, mode는 헤더의 `· Mixed (...)`, version은 헤더 배지, notes는 `• ...` 행이다. `statusInfo` 테스트(`:855-917`)는 T2의 `[summary]`로 옮겼으니 지운다.
  - `tui-app.test.mjs:25,33`과 `grok-platform.test.mjs:63-67,216,226,235`: `statusSummary(...).platforms`의 `state`, 그리고 `mapRows` 줄에 Grok과 상태가 나오는지 확인한다. 확인 대상 경로에 Grok이 나오는 경우는 `confirmTargets`로 확인한다(설계 §11-1).
  - `management-status.test.mjs:65`: Status 화면에서 `Codex` 지도 줄의 상태 라벨이 `[label]`인지 확인한다.
  - `mcp-env.test.mjs:12,213-218`: `mcpScreenRows` 대신 `mapRows(...)`의 text를 쓴다. `Responding` 대신 `● ON`을 찾고, env 표지가 출력에 없다는 단언은 그대로 둔다.
  - `tui-mcp.test.mjs`
    - 지울 것: `mcpScreenRows`/`runMcpScreen`/Activity/Top tools/높이 `rows − 11`/`[A]`/`[B]` 테스트
    - 남길 것: 확인 화면, 오류 표, `prependedCount`, 오류 화면 테스트. 대상 함수가 `showRecentErrors`로 바뀌었으면 그쪽을 시험한다.
  - `tui-app-pty.test.mjs`
    - `:44`: 홈 순서에서 MCP를 뺀다. 옛 Status 행 단언은 지도 기준으로 바꾼다.
    - `:73-77`: `> Back`에서 위로 가는 대신 `down\ndown`으로 `> Upgrade`에 간다. 기대 문자열은 `0.9.x → ...` 형식이다.
    - `:162-164`: 헤더 `Mixed (Claude + Codex)`, 지도의 `Codex` 줄에 `Unauthorized`
    - `:183-191`: 새 테스트 `Status shows MCP server Off and workflows stop`으로 바꾼다. `down\nenter`, `> MCP server +◀ Off ▶`, `⚠ workflows stop`, `MCP ⚠ Off`를 확인한다.
- [x] **5단계: 검색 확인.** `lib/`와 `tests/`에서 `runMcpScreen|mcpScreenRows|'MCP Server'|calls in 5 min|direct node calls|statusInfo|label:'MCP'` 결과가 0건이어야 한다.
- [x] **6단계: 통과 확인 → MANIFEST → CHECK-M**
- [x] **7단계: 커밋 (Orchestrator)**

**완료 기준:**
- T4-C1: 홈 항목 4개, 홈 한 줄 문구 (AC1)
- T4-C2: Status 진입 때 업데이트 확인 1회, Upgrade → Result (AC10)
- T4-C3: 꺼짐 안내는 상자 안 `⚠ workflows stop`이고, 옛 문장은 남지 않는다 (AC8, D4)
- T4-C4: 5단계 검색 0건
- T4-C5: `src/mcp/*`에 변경이 없다 (AC12)

**필수 검사:** `NODE(tests/node/tui-app.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-mcp.test.mjs tests/node/tui-status.test.mjs tests/node/grok-platform.test.mjs tests/node/management-status.test.mjs tests/node/mcp-env.test.mjs tests/node/tui-action-rows.test.mjs tests/node/capability-surfaces.test.mjs)`, CHECK-M, 5단계 검색, `git diff --stat e51b671b -- src/mcp` 결과가 비어 있음

**관련 테스트와 이유:** 소비자 표의 T4 파일들은 홈, Status, MCP 화면, `statusInfo`를 고정한다. `tui-action-rows`와 `capability-surfaces`는 같은 렌더 경로를 쓰므로 회귀 확인용이다.

---

### Task T5: 문서와 그림

**목표:** `arc` → MCP 안내를 모두 `arc` → Status로 바꾼다. (AC14)

**선행:** T4 (화면 이름과 행 이름이 확정된 뒤)

**Files (modify):**
- `README.md`
  - `:65`: `Use \`arc\` → Status ...`
  - `:77`: Status에서 MCP server를 Off로 바꾸고 Apply, 다시 On으로 바꾸고 Apply
  - `:78`: `Use Status or Upgrade`
  - `:85-86`: 두 행을 Status 한 행으로 합친다. 버전, 플랫폼 상태, MCP 연결 지도 확인, MCP 켜기/끄기, 업그레이드
- `README-ko.md` `:65,71,72,79-80`: 같은 내용의 한국어
- `docs/harness-operation.md`, `docs/harness-operation-ko.md`
  - `:54`: `arc` → MCP 두 곳, `Server 값`을 `MCP server 값`으로, `MCP 화면`을 `Status 화면`으로
  - `:56`: 대체 텍스트
- `docs/images/mcp-lifecycle.svg` `:3`(설명), `:42`(라벨 `arc → Status`)

- [x] **1단계: 고치기 전 검색.** `→ MCP|Status, MCP|Status, MCP 또는|MCP screen|MCP 화면|Server 값|Server value` 결과를 기록한다.
- [x] **2단계: 수정**
- [x] **3단계: 다시 검색.** 1단계 패턴 결과가 0건이어야 한다. svg는 `node -e "const s=require('fs').readFileSync('docs/images/mcp-lifecycle.svg','utf8');if(!/<\/svg>\s*$/.test(s))process.exit(1)"`로 끝 태그를 확인하고, 바뀐 줄 diff로 태그가 균형인지 확인한다.
- [x] **4단계: 커밋 (Orchestrator)**

**완료 기준:** T5-C1: 설계 §11-2의 모든 위치 갱신, 검색 0건 (AC14)

**필수 검사:** 3단계 검색과 svg 확인. manifest 대상이 아니므로 CHECK-M은 필요 없다. 그래도 Tester는 CHECK-M이 그대로 통과하는지 확인한다.

**관련 테스트:** 없음. README와 docs 문구를 고정한 테스트가 없다(검색 확인).

---

### Task T6: `runCli` 결함 수정 (D5)

**목표:** `saveRevision` 도우미가 `executeWorkflowRequest`를 쓰게 한다. (AC15)

**선행:** 없음. 다른 작업과 파일이 겹치지 않으므로 순서는 자유다. 여기서는 마지막에 둔다.

**Files:** Modify `tests/node/runtime-git.integration.test.mjs:248-259` (호출은 `:252`)

- [x] **1단계: 실패 확인 (Orchestrator).** 고치기 전에 GIT-INT를 실행한다. `saveRevision`을 쓰는 테스트(`:597`, `:671`, `:686`, `:803` 등)가 `ReferenceError: runCli is not defined`로 실패하는지 기록한다. 다른 원인으로 실패하는 테스트가 있으면 baseline 실패로 따로 기록한다.
- [x] **2단계: 구현.** 설계 §15의 코드대로 바꾼다. `workflowId`는 넣지 않는다. 입력 키는 `sourcePath`, `contentHash`, `name` 세 개다. `executeWorkflowRequest`는 `:207`에서 이미 import되어 있다.
- [x] **3단계: 정적 확인 (Tester).** `node --check tests/node/runtime-git.integration.test.mjs`. 파일 안에 `runCli`가 없어야 한다. `ARC_MCP_SYSTEM=off node --test tests/node/runtime-git.integration.test.mjs`(skip 경로)가 `fail 0`이어야 한다.
- [x] **4단계: GIT-INT (Orchestrator, 격리된 임시 저장소)** → `fail 0`
- [x] **5단계: 커밋 (Orchestrator)**

**완료 기준:** T6-C1: `runCli` 0건, GIT-INT 통과 (AC15)

**보류 조건:** 1단계에서 `runCli`와 관계없는 baseline 실패가 있으면 AC15 인수를 보류하고 Orchestrator가 판단한다. 다른 작업은 이 보류와 무관하다.

---

## 최종 검증

- **최종 Tester (final mode), 관련 테스트 합집합:**
  - `tests/node/tui-render.test.mjs` (T1)
  - `tests/node/tui-setup.test.mjs` (T1)
  - `tests/node/tui-custom-preset.test.mjs` (T1)
  - `tests/node/capability-surfaces.test.mjs` (T1, T4)
  - `tests/node/tui-app.test.mjs` (T1–T4)
  - `tests/node/tui-app-pty.test.mjs` (T1, T3, T4)
  - `tests/node/tui-mcp.test.mjs` (T1, T3, T4)
  - `tests/node/tui-status.test.mjs` (T2, T3)
  - `tests/node/grok-platform.test.mjs` (T2, T4)
  - `tests/node/management-status.test.mjs` (T4)
  - `tests/node/mcp-env.test.mjs` (T3, T4)
  - `tests/node/tui-action-rows.test.mjs` (T4)
  - `tests/node/runtime-git.integration.test.mjs` (T6, skip 경로)
  - 실행: 위 파일 전체로 `NODE(...)`
- **계약·검사 스크립트:** CHECK-M. GIT-INT는 Orchestrator가 실행한다. T1 5단계, T4 5단계, T5 3단계 검색을 다시 실행한다.
- **작업 사이에 겹치는 파일 (다시 확인 필요):**
  - `tests/node/tui-app.test.mjs` (T1, T2 읽기, T4)
  - `tests/node/tui-mcp.test.mjs` (T1, T3, T4)
  - `tests/node/tui-app-pty.test.mjs` (T1, T4)
  - `lib/tui/mcp.mjs` (T2, T3, T4)
  - `lib/tui/status.mjs` (T2, T3)
  - `lib/tui/mode.mjs` (T2, T4)
  - `MANIFEST.sha256` (T1–T4)
- **잠정 판단:** 공유 렌더러(`render.mjs`, `interface.mjs`)가 바뀌므로 위 합집합을 대체 검사로 쓴다. 다른 TUI 화면 중 `menu`를 쓰는 화면(설치, 사용자 지정, 제거, 강제 종료)은 `tui-app`, `tui-setup`, `tui-custom-preset`, `tui-app-pty`가 함께 덮는다.
- **최종 동작 확인:** `tui-app-pty.test.mjs`의 실제 PTY 경로를 이 확인으로 쓴다(`expect` 필요). 실제 HOME에서 `arc`를 띄워 보는 수동 확인은 계획에 넣지 않는다. 작업 중 HOME 설치를 피하기 위해서다. 사용자가 원하면 Orchestrator가 따로 요청한다.
- **전체 회귀:** 이 계획에는 명령을 넣지 않는다. 최종 Tester를 배정하기 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻는다.
- **최종 Reviewer:** 모든 작업이 인수되고 최종 Tester가 끝난 뒤, 전체 변경(`e51b671b..HEAD`)을 한 번 검토한다. 중점은 다음과 같다.
  - 설계 §4–§9 일치
  - 시각 주입이 빠진 곳(`Date.now()` 직접 호출)
  - poll 타이머 누수
  - span 좌표와 폭 1 전제
  - 삭제된 export를 다른 곳에서 참조하는지

## 작성자 판단 (PJ)

| ID | 판단 | 근거 |
|---|---|---|
| PJ1 | 기본 선택 행은 `MCP server`다. 플랫폼이 0개면 Back이다 | 설계 §4-2 화면의 `>` 위치. Upgrade가 기본이 아니므로 실수로 업그레이드하지 않는다 |
| PJ2 | 헤더 왼쪽 묶음은 가로 배치에서 29칸, 세로 배치에서 24칸으로 맞춘다. `newerWithoutHarness`이면 `↑ <latest>` 배지는 보이지만 Upgrade 행은 없다 | §4-2·§4-5의 열 위치. `mode.mjs:92`의 기존 판단을 따른다 |
| PJ3 | sparkline 인덱스는 `clamp(ceil(v/top*8)−1,0,7)`이고, 빈 칸 `·`은 왼쪽에 둔다. interval poll만 표본을 더하고 읽기 실패는 표본을 더하지 않는다 | §8은 "8단계"만 정했다. 최신 값이 오른쪽이다 |
| PJ4 | 펄스는 `━` 선에만 그린다. 라벨과 그 앞뒤 공백 위에는 그리지 않는다. 기준값은 첫 interval poll에서 정하고, 확인 화면에 다녀와도 유지한다 | §8 |
| PJ5 | motion이 없을 때는 앞뒤 선 전체를 `[240,255,248]` 굵게 칠한다 | §6의 흐르는 점 색 |
| PJ6 | `failed`의 `╳`는 앞 선의 `floor(길이/2)` 위치에 둔다. 무응답의 `╳`는 영역 인덱스 12에 둔다 | §4-4 화면 |
| PJ7 | 선이 없는 행(설치 안 됨, 미지원, 설정 없음)은 `'  '+라벨`을 26칸에 맞추고 이음 문자는 `│`다. 꺼짐 무늬는 설치되고 MCP를 지원하는 플랫폼에만 쓴다 | §4-3 Gemini 줄 |
| PJ8 | reason은 `_`를 공백으로 바꿔 보여 준다(`connection refused`) | §4-4 |
| PJ9 | 밝은 초록은 role `ok`, `⟳`는 role `ok`에 fg `[45,212,191]`, 펄스는 role `title`에 fg `[240,255,248]` 굵게 | `TONE_FG`에 청록 role이 없다(`render.mjs:71`) |
| PJ10 | 플랫폼이 0개이면 poll과 스피너가 없다 | §4-7에서 상자가 항상 `◌ NOT SET UP`이다 |
| PJ11 | `offWarning`(`:8`)과 `installFirst`(`:7`)는 유일한 사용처와 함께 지운다. D4 꺼짐 안내는 상자 안 `⚠ workflows stop`(§11)과 끄기 확인 문구(`:192`)로 전달한다 | §4-3 화면에 긴 문장이 없다. 사용하지 않는 상수를 남기지 않는다 |
| PJ12 | `runStatusScreen`은 `'upgrade'`를 돌려주고, `app.mjs`가 `prepared`를 실행한다 | §11 "Upgrade 결과를 prepared로 받음" |
| PJ13 | `statusSummary`는 T2에서 추가하고 `statusInfo`는 T4에서 지운다 | 작업마다 트리가 통과해야 한다 |
| PJ14 | Notes는 제목 줄 없이 `• ...`(tone note)만 쓰고, 넘치면 `… +N more`로 줄인다. 설정이 섞이면 `mixed subagents`다 | §4-1 6번, §4-6 |
| PJ15 | 정확히 비교하는 테스트에서 sparkline 10칸은 따로 확인한다. 60열 헤더는 `fitChoiceRow` 결과를 기준으로 한다 | 아래 수정 메모 2, 3 |
| PJ16 | 테스트 파일 이름은 `tests/node/tui-status.test.mjs`다 | 설계 §11-1에서 Planner 판단으로 남김 |
| PJ17 | 작업을 T3(실행기)와 T4(연결·삭제)로 나눈다 | 실행기는 승인하고 연결은 거절하는 검토가 가능하다. 각 작업이 통과 상태를 유지한다 |

## 확정된 결정 (사용자 답변, 2026-12-19)

- **O1 → B안.** `Available (auth unverified)`는 연결 라벨에서 Available과 같이 다룬다. 플랫폼 줄의 상태 점은 노랑(warn)으로 구분하고, 라벨 자리에는 호출 시간이나 `not used yet`을 보여 준다. 그 밖에 라벨 자리(최대 18칸, 선이 없는 행은 24칸)를 넘는 상태 이름은 `…`로 자른다. 영향: T2 긴 상태 이름 테스트 기대값, T4 Grok 단언.
- **O1 추가 결정 (사용자, 구현 중).** `Available (auth unverified)`의 점은 노랑 `●` 대신 노랑 `◌`로 그린다. 색을 구분하기 어려워도 Available과 구별된다. 설계 §5-2 표의 해당 행보다 이 결정이 우선한다. 나머지 warn 상태는 `●`를 유지한다.
- **밝은 배경용 색은 이번 범위에서 제외한다 (사용자).**
- **T3-C7 해석 (Orchestrator).** 공통 화면 틀(`render.mjs`)은 바꾸지 않는다. 제목 구분선 38칸, 제목줄 오른쪽 글자와 바닥 구분선의 위치, 60×24에서 첫 실행 행 앞에 들어가는 빈 줄은 기존 렌더러를 따른다.
- **무응답일 때 선 모양 (Orchestrator).** 무응답 상태에는 활동 기록이 없으므로, 실행기가 마지막 정상 상태의 `byPlatform`만 기억해 선 모양을 유지한다. 예전 오류와 진행 중 호출은 보여 주지 않는다.
- **T3 이후 추가 결정 (사용자).** 작업 LD1로 T4 전에 구현한다.
  - 켜짐인데 응답이 없으면 지도 아래 오류 줄에 `⚠ Not responding · turn MCP off and on to restart`(warn)를 보여 준다.
  - Status를 열 때 기다리는 화면은 `Working` 대신 `Loading`이다. Apply와 업그레이드 같은 실행은 `Working`을 유지한다.
  - 즉시 재시도 키는 넣지 않는다.
- **작업 NAV1 분리 (Orchestrator).** 홈 메뉴 순서에 기대던 `capability-surfaces`와 `grok-install` 테스트가 T4 수정 대상에서 빠져 있었다. 이름으로 `Uninstall`을 찾게 고치는 작업 NAV1로 나눠 T4보다 먼저 커밋했다.
- **작업 TOP1 추가 (최종 검증에서 발견).** 화면이 터미널 높이를 꽉 채우면 맨 윗줄이 밀려나고 갱신할 때마다 한 줄씩 스크롤됐다. 원인은 `terminal.mjs`가 마지막 줄 뒤에도 줄바꿈을 쓰는 예전 동작이고, 새 Status가 60×24를 채우면서 드러났다. 맨 아래 줄에서는 줄바꿈하지 않게 고쳤다. 배치 줄 수는 줄이지 않는다.
- **작업 FR1 추가 (Orchestrator, 최종 Reviewer 지적).** 설치가 모두 `incomplete`여도 `canUpgrade`이면 `Upgrade`와 `Back`을 보여 주고 기본 선택은 `Back`이다. 설계 §4-7의 "`Back` 하나"가 AC10과 충돌해 기존 기능이 사라졌던 것을 되돌린 것이며, T3의 "행은 `[]`" 규칙보다 우선한다. MCP 지원 여부는 설치 registry의 `mcp` 값으로 판정한다.
- **작업 SM1 추가 (최종 검증에서 발견).** 낮은 터미널에서 지도가 자리를 다 차지해 메뉴가 사라졌다. 설계 §4-6의 마지막 단계(위치 표시가 있는 메뉴 스크롤)를 지키기 위해, 지도를 그리면 메뉴 한 줄과 위치 표시가 들어가지 않는 높이에서는 지도 대신 홈 화면의 MCP 요약 한 줄을 보여 준다. 알림이 없으면 70열 미만은 19줄 이하, 70열 이상은 16줄 이하에서 적용된다.
- **전체 테스트 (사용자 승인).** 최종 Tester의 환경에서 실행이 멈춰, 사용자 승인에 따라 Orchestrator가 별도 사본에서 변경 전(`e51b671b`)과 후(`c6efdec3`)를 실행했다. Python은 양쪽 모두 218개 통과했다. Node는 양쪽 모두 21개가 실패했고, 이름과 원인이 같아 새로 생긴 실패는 없다.
- **O2 → A안.** `menu`에 선택 행 span 옵션 `choiceSpans`를 추가해(T1 6단계, 이제 조건 없이 수행) `Recent errors` 값만 색을 칠한다: 오류가 있으면 값 빨강, 없으면 `none` 회색, 꺼짐·무응답의 `—` 회색. 행 이름은 기본색.
- **PJ11 확인.** 긴 꺼짐 안내 상수(`mcp.mjs:8`)와 `installFirst`(`:7`)는 유일한 사용처와 함께 지운다. D4는 상자 안 `⚠ workflows stop`과 끄기 확인 문구(`:192`)로 전달한다.
