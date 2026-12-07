# TUI 렌더링 최적화 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: task마다 새 Implementer와 새 Tester(task 모드)를 배정한다. 모든 task를 수용한 뒤 Tester final 모드, 그다음 Reviewer가 1회 검토한다.)

- 작성: Planner(초안). 검토·확정: Orchestrator.
- 상태: 승인됨 (2026-12-07, 사용자 "승인"). 깊이: Planned.

**Goal:** 터미널에 보이는 결과는 바이트 단위로 그대로 두고, TUI tick당 CPU 사용과 쓰는 바이트를 줄인다(설계 항목 1~4).

**Architecture:**
- `lib/tui/render.mjs`
  - `renderScreen`은 줄마다 code point 배열과 길이를 한 번만 만들고, 색은 요소 단위로 비교한다(항목 3).
  - `cellWidth`에 빠른 경로를 둔다. `wrapDetailRow`는 크기 상한이 있는 순수 함수 memo를 쓴다(항목 2).
- `lib/tui/terminal.mjs` `draw()`
  - style을 줄 index로 조회한다(항목 3).
  - `repaint`에서만 바뀐 줄을 쓴다(항목 1).
- `lib/tui/diagram.mjs`
  - `diagramRows`에 단일 항목 memo를 두고, 흐름은 복사본에만 칠한다. 내부에서 `flowSteps` 결과를 memo한다(항목 4).
- `interface.mjs`와 `setup.mjs`는 바꾸지 않는다.

**Tech Stack:** Node ≥22 ESM, `node:test`, 가짜 TTY(`tests/node/helpers/tui-terminal.mjs`), `scripts/update-manifest.mjs`

**Spec(설계):** `docs/superpowers/specs/2026-12-07-tui-render-optimization-design.md`
- 사용자 승인 "승인"(승인 시점 SHA-256 `8237f8189b6fd62fbe76afe3f8e1d941c467921848de79aa33324ce58ff0d382`; 이후 상태 줄만 "승인됨"으로 갱신)
- 결정 J1–J8을 따른다. 설계는 이 계획과 함께 커밋한다.

## 실행 환경과 기준
- 저장소 `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `perf/tui-render-optimization`, 기준 HEAD `1a5e2f59`.
- 하네스·벤치 위치 `<H>`: `build/tui-render-harness/`(절대 경로 `/Users/ma-24-007/Desktop/workspace/arc/build/tui-render-harness/`). `/build/`는 `.gitignore` 대상이고 `scripts/update-manifest.mjs`의 제외 목록에도 있으므로 커밋되지 않고 MANIFEST에도 영향이 없다(J5, J6). 커밋하지 않는다.
- Implementer는 task마다 새로 배정한다. `allowedPaths`는 각 task의 **Files** 목록 그대로다.
- 커밋은 Orchestrator가 task를 수용한 뒤 task당 하나씩 만든다. 형식은 `type(scope): 한국어 설명`이다. T0은 커밋하지 않는다.
- task마다 새 Tester(task 모드)가 "필수 검사"를 실행하고 근거를 보고해야 수용한다. Reviewer는 모든 task를 수용하고 final Tester가 끝난 뒤 1회만 검토한다.
- 순서: T0 → T1 → T2 → T3 → T4 → T5. 모두 순차 진행이다(P4).

## Global Constraints
- 출력 바이트 보존
  - `renderScreen` 반환값(`text`, `styles`, `rowAt`, `selectionEnabled`), `formatLine` 출력, `diagramRows` 반환값, `cellWidth`/`wrapDetailRow`/`wrapDetailRows` 반환값은 기준선과 깊은 비교 또는 바이트 비교로 같아야 한다.
  - `render` 경로의 터미널 출력은 바이트 단위로 같아야 한다(J1).
- export 시그니처는 바꾸지 않는다: `formatLine(line,style,depth)`, `renderScreen(screen,{columns,rows})`, `wrapDetailRow(row,columns)`, `wrapDetailRows(rows,columns)`, `cellWidth(character)`, `diagramRows(roleRows,options)`, `flowSteps(geometry,index)`, `createTerminalSession` 반환 키.
- 바꾸지 않는 파일: `lib/tui/interface.mjs`, `lib/tui/setup.mjs`, `lib/watch/*`, `lib/terminal/mouse.mjs`, `lib/color/palette.mjs`, `docs/harness-operation*.md`.
- 기존 테스트 파일의 기존 테스트는 수정하지 않는다. 새 테스트만 추가한다.
- 동기화 출력 `\x1b[?2026h … \x1b[?2026l`은 유지한다. 바뀐 줄이 없으면 이 쌍도 쓰지 않는다(J3).
- `lib/tui`를 고친 task는 커밋 전에 `node scripts/update-manifest.mjs`를 실행하고 `npm run check:manifest` 통과를 확인한다(P10).
- task 검사에서는 전체 회귀(`npm test`)를 돌리지 않는다(T5 참조). 시간 측정 벤치는 CI 테스트에 넣지 않는다.

## Review Focus
1. 바뀐 줄 쓰기의 커서 위치: 스크롤 직후, 줄 수 변화, 마지막 줄 변경(0칸 이동 생략), 비인접 변경 구간 건너뛰기. (T3)
2. 직전 `originRow=-1` 상태에서 같은 프레임을 `repaint`하면 쓰지 않고 -1을 반환(`tui-terminal.test.mjs:420-433`). (T3)
3. memo aliasing: `wrapDetailRow` 결과를 호출한 쪽이 고쳐도 캐시가 오염되지 않는다. 도식에서 칠한 흐름이 다음 tick에 섞이지 않는다. compact/guard 결과는 새 바깥 배열로 반환한다. (T2, T4)
4. 도식 캐시의 stale 방지: `roleRows`·`blocked`를 제자리에서 고쳐도 다시 계산한다. `null`과 `undefined`를 구분한다. (T4)
5. padding이 붙은 selected/hover 줄에서 `add()` 상한이 padding을 반영한 길이를 쓴다. (T1)

## 파일 및 계약 변경 표기

| 파일 | 변경 | task |
|---|---|---|
| `lib/tui/render.mjs` | `renderScreen` 줄별 캐시와 색 요소 비교(T1). `cellWidth` 빠른 경로와 `wrapDetailRow` memo(T2). export 계약은 그대로 | T1, T2 |
| `lib/tui/terminal.mjs` | `draw()` 줄 index style 조회(T1). 줄별 프레임 보관과 바뀐 줄 쓰기(T3). 반환 계약은 그대로 | T1, T3 |
| `lib/tui/diagram.mjs` | `diagramRows` 단일 항목 memo, 내부 `flowSteps` memo, 복사본에만 `paintFlow` 적용. export 계약은 그대로 | T4 |
| `tests/node/tui-render.test.mjs` | 테스트 추가: 항목 3 run 병합(T1), 항목 2(T2), 항목 4(T4, P1) | T1, T2, T4 |
| `tests/node/tui-terminal.test.mjs` | 테스트 추가: 화면 모델과 바뀐 줄 바이트 단언 | T3 |
| `MANIFEST.sha256` | 재생성 | T1–T4 |
| `build/tui-render-harness/*` | 하네스·벤치(git 무시 대상, 커밋하지 않음) | T0 |
| `lib/tui/interface.mjs`, `setup.mjs` | 변경 없음: 비용은 memo가 흡수하고 캐시는 `diagram.mjs` 안에 있음 | – |
| `lib/watch/*`, `lib/terminal/mouse.mjs`, `lib/color/palette.mjs`, docs | 변경 없음: 범위 밖이며 사용자에게 보이는 동작이 바뀌지 않음 | – |
| `tests/node/tui-setup.test.mjs` 등 나머지 TUI 테스트 | 변경 없음: 수정 없이 통과해야 함 | – |

---

### Task T0: 기준선 비교 하네스와 벤치 (커밋하지 않음)

**목표·범위:**
- 기준선 트리 준비: `mkdir -p <H>/baseline && git archive 1a5e2f59 lib | tar -x -C <H>/baseline`. 읽기 전용 Git 명령이고 저장소의 추적 상태를 바꾸지 않는다.
- 파일을 하나씩 받는 `git show` 대신 트리째 받는 이유: `render.mjs`와 `diagram.mjs`가 `../color/palette.mjs`, `../platforms/index.mjs`를 import하므로 상대 경로가 풀리려면 `lib` 트리 전체가 필요하다(P11).
- `<H>/compare.mjs`
  - 기준선 `<H>/baseline/lib/tui/*.mjs`와 현재 `lib/tui/*.mjs`를 절대 경로로 import한다.
  - 같은 입력 묶음을 넣고 결과를 `assert.deepStrictEqual`로 비교한다.
  - 일치하지 않는 항목은 이름을 출력하고 exit 1로 끝난다.
  - 입력 묶음은 설계 "출력 동일성 검증"을 그대로 따른다.
    - `renderScreen`: wordmark full/compact, frame 0..35, selected와 padding, hover(행 전체 `{row}`/`{rows}`, 범위 `{row,from,to}`), status/platform-status/diagnostic/diagnostic-cont/note/dim 톤, rowKinds, rowSpans, notices, footer/compactFooter, busy/text/page 모드, columns {30,40,60,80,100,120}과 rows {4,12,18,24,40}의 조합.
    - `formatLine`: 위 결과 전체에 대해 depth `none`/`16`/`256`/`truecolor`.
    - `diagramRows`: `tui-render.test.mjs:181-185`와 같은 역할 6행, `tests/node/fixtures/platforms/diagram.mjs`의 `diagramRegistry`, full/medium/compact/guard가 모두 나오는 columns·rows, `selectedRole` {undefined,0..5}, `blocked`, `flowElapsed`(null, 0..40 순서와 역순, 중간에 다른 입력 끼우기).
    - `cellWidth`: U+0000..U+FFFF 전체, 보조 평면 샘플(U+1F600, U+20000, U+E0100), `''`, `'ab'`, `'é'`.
    - `wrapDetailRow`/`wrapDetailRows`: 여러 행 종류와 columns.
  - 자체 점검: 일부러 다른 입력 한 쌍을 비교해서 불일치가 검출되는지 확인한다. 비교기가 아무것도 걸러내지 못하는 상태를 막기 위해서다.
- `<H>/bench.mjs`
  - helper와 같은 방식의 가짜 TTY(쓴 바이트 집계)를 쓴다. `columns:100, rows:30`, env `{COLORTERM:'truecolor'}`.
  - 시나리오 A: wordmark 메뉴 `repaint` frame을 1씩 늘린다.
  - 시나리오 B: `diagramRows(...,{selectedRole:1,flowElapsed:t})` 결과를 `{title:'Configure',rows,rowSpans,showSelection:false}`로 만들어 `repaint`한다.
  - 예열 200 tick 뒤 2000 tick을 돌리고, 기준선과 현재 각각에 대해 tick당 평균 ms와 tick당 바이트를 출력한다.

**Files:** `build/tui-render-harness/**`만 해당한다. 추적되는 저장소 파일은 바꾸지 않는다.

**선행:** 없음.

**수행 주체(P3):** Implementer가 만든다(allowedPaths는 `build/tui-render-harness` 하위만). 커밋하지 않는다. Orchestrator는 산출물과 실행 결과를 확인한 뒤 T1으로 넘어간다.

**수용 기준:**
- HEAD `1a5e2f59` 상태에서 `node <H>/compare.mjs`가 불일치 0, 자체 점검 통과, exit 0으로 끝난다.
- `node <H>/bench.mjs`가 두 시나리오의 기준값을 출력한다. Orchestrator가 이 기준값을 기록한다.
- `git status --short`에 새 항목이 없다(무시 대상 확인).

**필수 검사(Tester task 모드):** 위 두 명령의 실행 결과와 출력 원문, 하네스 입력 묶음 목록이 설계 항목을 모두 포함하는지 확인한 결과, `git status --short`.

**진행 기록 (2026-12-07):**
- 하네스: `compare.mjs`, `bench.mjs`, `inputs.mjs`, `baseline/`(`1a5e2f59`의 `lib/`와 `vendor/` 추출; `lib/models/config.mjs`가 `vendor/toml`을 import하므로 `vendor/`도 필요).
- `compare.mjs`: 불일치 0, 자체 점검 통과. 비교 건수 `renderScreen` 1,350 / `formatLine` 61,480 / `diagramRows` 1,288 / `cellWidth` 65,542 / `wrapDetailRow` 64 / `wrapDetailRows` 16.
- `bench.mjs` 기준값(100×30 truecolor, 예열 200 + 2,000 tick, Tester 실행): A wordmark 메뉴 0.2083 ms/tick·2264.50 bytes/tick, B setup 도식 0.2527 ms/tick·3123.61 bytes/tick.
- 이 진행 기록이 T0의 커밋 대상이다(하네스는 git 무시 대상이라 커밋하지 않음).

---

### Task T1: 항목 3, 줄 단위 중복 제거 (`render.mjs`, `terminal.mjs:88`)

**목표·범위:**
- `renderScreen` 루프(104-156행)
  - 줄마다 `characters=[...visible[line]]`와 `lineLength=characters.length`를 한 번만 만든다.
  - `add()`의 상한은 `lineLength`를 쓴다.
  - selected padding(128행)과 hover padding(152행)으로 `visible[line]`이 늘어날 때 `lineLength+=padding`으로 갱신한다.
  - padding 폭 계산(116행)과 wordmark 루프(117행)는 같은 `characters`를 재사용한다.
  - 기존 `length` 변수의 의미(padding 전 길이)는 유지한다.
- run 병합 조건(112행)
  - `JSON.stringify` 비교를 `sameColor(a,b)`로 바꾼다. `a===b`이거나, 둘 다 배열이고 길이가 같으며 모든 요소가 `===`이면 같다고 본다.
  - 모듈 내부 함수로 두고 export하지 않는다.
- `terminal.mjs` 88행
  - `const byLine=[];for(const style of result.styles)byLine[style.line]=style;`을 한 번 만들고, 그 뒤 `byLine[index]`로 조회한다(`styles.find` 제거).
  - `renderScreen`은 줄마다 style을 최대 1개 push하므로 결과가 같다.
- `formatLine`은 바꾸지 않는다.

**Files:** `lib/tui/render.mjs`, `lib/tui/terminal.mjs`, `tests/node/tui-render.test.mjs`, `MANIFEST.sha256`

**선행:** T0

**고정 소비자(lookup 근거, 갱신 없음):**
- `tests/node/tui-render.test.mjs`(renderScreen, run 테스트 7-175행)
- `tests/node/tui-terminal.test.mjs:218-230`(formatLine 병합, 16색 home 바이트 0)
- `tests/node/tui-app.test.mjs:866-876`(mouseTerminal의 renderScreen)
- `tests/node/tui-setup.test.mjs:11`(renderScreen import)
- `tui-action-rows`, `tui-custom-preset`
- `MANIFEST.sha256:199,201`

**단계(TDD):** 출력이 같아야 하는 리팩터링이므로 RED는 없다. 동일성은 하네스와 아래 특성 테스트로 확인한다.
- [ ] 특성 테스트를 `tui-render.test.mjs`에 추가한다. 기준선에서도 통과해야 한다.
  - `adjacent row spans with equal color contents merge regardless of array identity`
    - 입력: rowSpans `[{from:0,to:1,role:'x',fg:[1,2,3]},{from:1,to:2,role:'x',fg:[1,2,3]}]`(fg는 서로 다른 배열 인스턴스).
    - 기대: run 1개 `{from:2,to:4,...}`.
  - 같은 위치에 fg가 `[1,2,3]`과 `[1,2,4]`인 경우와, fg가 `undefined`와 `[1,2,3]`인 경우는 각각 run 2개로 남는다.
  - `selected and full-row hover padding extend the styled length`
    - selected 행: `selectedPad` run의 `to`가 padding을 반영한 code point 길이와 같다.
    - hover `{row}` 행: hover run의 `to`가 padding 끝과 같다.
- [ ] 실행: `node --test tests/node/tui-render.test.mjs`. 기대: 구현 전에도 PASS.
- [ ] 구현.
- [ ] 실행: `node --test tests/node/tui-render.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-action-rows.test.mjs tests/node/tui-custom-preset.test.mjs`. 기대: 모두 PASS.
- [ ] `node <H>/compare.mjs`. 기대: 불일치 0.
- [ ] `node scripts/update-manifest.mjs`를 실행한 뒤 `npm run check:manifest`. 기대: 통과.
- [ ] 커밋(Orchestrator): `perf(tui): renderScreen 줄별 code point 계산과 style 조회 중복 제거`

**수용 기준(설계 항목 3):**
- 하네스 입력 묶음 전체에서 `renderScreen`과 `formatLine` 결과가 기준선과 같다.
- `lib/tui/render.mjs`에 `JSON.stringify`가 없다(Grep 0건).
- `lib/tui/terminal.mjs`에 `styles.find`가 없다(Grep 0건).
- 기존 테스트를 수정하지 않았고 모두 통과한다.

**필수 검사(Tester task 모드):**
- 위 `node --test` 묶음, `compare.mjs`, `check:manifest`.
- Grep 두 건.
- diff에서 기존 테스트 줄이 바뀌지 않았는지 확인한다.

**관련 테스트와 이유:**
- tui-render: 직접 대상.
- tui-terminal: `draw`·`formatLine` 경로.
- tui-app/setup/action-rows/custom-preset: `renderScreen` 결과를 소비한다.

---

### Task T2: 항목 2, `cellWidth` 빠른 경로와 줄바꿈 memo (`render.mjs:10, 20-41`)

**목표·범위:**
- `cellWidth(character)`: `character.length===1&&character.charCodeAt(0)<0x300`이면 1을 반환한다. 그 밖의 입력(빈 문자열, 여러 글자, surrogate pair)은 기존 식을 그대로 쓴다.
- 내부 함수 `wrapCached(row,columns)`
  - `available=Math.max(2,Math.floor(Number(columns)||80)-3)`을 계산한다.
  - `typeof row==='string'`일 때만 키 `available+'\u0000'+row`로 모듈 수준 `Map`에 결과를 저장한다.
  - 저장 직전에 `size>=WRAP_MEMO_LIMIT`이면 `clear()`한다. `WRAP_MEMO_LIMIT=512`(P2).
  - 결과는 오직 `available`과 `row`로 정해지므로 키가 입력 전체를 나타낸다.
- `wrapDetailRow(row,columns)`는 `wrapCached(...).map(line=>({...line}))`로 배열과 줄 객체의 얕은 복사본을 반환한다.
- `wrapDetailRows(rows,columns)`는 `rows.flatMap(row=>wrapCached(row,columns).map(line=>line.text))`로 복사 없이 `text`만 읽는다.
- 문자열이 아닌 `row`는 캐시하지 않고 매번 계산한다.
- `interface.mjs`는 바꾸지 않는다. `info`/`notice`/`renderBody`는 지금처럼 매 tick 호출된다.

**Files:** `lib/tui/render.mjs`, `tests/node/tui-render.test.mjs`, `MANIFEST.sha256`

**선행:** T1(같은 파일)

**고정 소비자:**
- `tests/node/tui-render.test.mjs:59-72, 95-100`(줄바꿈, `cellWidth`)
- `tests/node/tui-setup.test.mjs:11`(`cellWidth`, `wrapDetailRows`)
- `lib/tui/diagram.mjs:3`(`cellWidth`, `wrapDetailRows`)
- `tests/node/watch-worktree-menu.test.mjs`, `capability-surfaces.test.mjs`: 패턴 일치 2건씩. 어떤 함수인지는 Tester가 실행으로 확인한다.
- `MANIFEST.sha256:199`

**단계(TDD):** 동작이 바뀌지 않으므로 아래 테스트는 특성/불변식 테스트다. 기준선에서 통과하고 구현 뒤에도 통과해야 한다. aliasing 테스트는 복사본을 빠뜨린 memo를 잡아낸다.
- [ ] 테스트를 `tui-render.test.mjs`에 추가한다.
  - `cellWidth matches the reference formula across the BMP and edge inputs`
    - 테스트 안에 기준 식 `reference=c=>/[\p{Mark}]/u.test(c)?0:/[←-↓─-▟■✦✧⠀-⣿]/u.test(c)?1:c.codePointAt(0)>=0x1100?2:1`을 그대로 둔다.
    - U+0000..U+FFFF 전체(`String.fromCharCode`), `'😀'`, `String.fromCodePoint(0x20000)`, `'\u{E0100}'`, `''`, `'ab'`, `'é'`에서 `api.cellWidth(c)===reference(c)`.
  - `wrapDetailRow results are copies that callers can mutate`
    - `a=wrapDetailRow('alpha beta gamma',12)`를 받은 뒤 `a[0].text='x'`, `a.push({})`로 고친다.
    - 같은 입력의 다음 호출이 첫 번째 호출 전에 계산해 둔 `expected`와 `deepEqual`이다.
    - 같은 입력의 두 호출 결과가 서로 다른 배열이다(`notStrictEqual`).
  - `wrapping memo stays correct across columns and past its capacity`
    - 같은 행을 columns 20과 40으로 번갈아 호출해도 각각 처음 결과와 같다.
    - 서로 다른 600개 행을 호출한 뒤 첫 행을 다시 호출해도 결과가 같다.
    - `wrapDetailRows(rows,c)`는 `rows.flatMap(r=>wrapDetailRow(r,c).map(l=>l.text))`와 같다.
    - 문자열이 아닌 행(`42`, `undefined`)의 결과도 기준 결과와 같다.
- [ ] 실행: `node --test tests/node/tui-render.test.mjs`. 기대: 구현 전에도 PASS.
- [ ] 구현.
- [ ] 실행: `node --test tests/node/tui-render.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-app.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/watch-worktree-menu.test.mjs tests/node/capability-surfaces.test.mjs`. 기대: PASS.
- [ ] `node <H>/compare.mjs`. 기대: 불일치 0(`cellWidth` 범위와 `wrapDetailRow` 포함).
- [ ] `node scripts/update-manifest.mjs`를 실행한 뒤 `npm run check:manifest`. 기대: 통과.
- [ ] 커밋: `perf(tui): cellWidth 빠른 경로와 상세 줄바꿈 memo 추가`

**수용 기준(설계 항목 2):**
- 범위 테스트와 하네스에서 `cellWidth` 결과가 같다.
- `wrapDetailRow`/`wrapDetailRows` 결과가 같고 aliasing이 없다.
- `interface.mjs`가 바뀌지 않았다. 기존 `tui-app.test.mjs:550-562`("home ticks repaint…")와 `tui-terminal.test.mjs:162`("menu supplies session motion to renderBody…")가 통과하므로 매 tick 호출이 유지된다.

**필수 검사(Tester task 모드):**
- 위 `node --test` 묶음, `compare.mjs`, `check:manifest`.
- `git diff --stat`에 `interface.mjs`가 없는지 확인한다.

**관련 테스트와 이유:**
- tui-render: 직접 대상.
- tui-setup/custom-preset: notices와 도식 줄바꿈.
- tui-app: tick 호출.
- watch-worktree-menu/capability-surfaces: 같은 export를 쓰는 다른 소비자.

---

### Task T3: 항목 1, 바뀐 줄만 쓰기 (`terminal.mjs` `draw()` 86-97, `onResize` 100)

**목표·범위:**
- 상태 `lastRows`(줄별 문자열 배열)를 추가한다. `onResize`에서 `lastFrame`과 함께 `lastRows=undefined`로 초기화한다.
- `draw(repaint)` 순서는 아래와 같다. 1, 2번은 기존 식 그대로다.
  1. `rows=lines.map((line,i)=>'\x1b[2K'+formatLine(line,byLine[i],colorDepth)+'\n')`, `frame=rows.join('')`. 기존 `frame` 문자열과 같다.
  2. 기존 조기 반환 `if(repaint&&lastFrame===frame&&lastLines===lines.length)return {...result,originRow:lastOriginRow};`를 그대로 맨 앞에 둔다(P5). `tui-terminal.test.mjs:431-432`를 보존하기 위해서다.
  3. `result.originRow=Math.max(lastLines,lines.length)>=(output.rows??24)?-1:0`. 기존 식이다.
  4. 바뀐 줄 경로는 아래 조건을 모두 만족할 때만 쓴다. 하나라도 어긋나면 기존 전체 쓰기 코드를 그대로 실행한다.
     - `repaint`
     - `lastRows!==undefined`
     - `lastRows.length===lines.length`
     - `result.originRow===0`
     - `lastOriginRow===0`
  5. 바뀐 줄 출력 알고리즘(N=줄 수). 바이트 형식이 정확해야 하므로 식을 고정한다.
     ```
     changed = i where rows[i]!==lastRows[i]   // 비어 있으면 2번에서 이미 반환됨
     out = `\x1b[${N-changed[0]}A\r`; cursor = changed[0]
     for i of changed: if(i>cursor) out += `\x1b[${i-cursor}B`; out += rows[i]; cursor = i+1
     if(N-cursor>0) out += `\x1b[${N-cursor}B`   // 0칸 이동은 쓰지 않음(P6)
     output.write('\x1b[?2026h'+out+'\x1b[?2026l')
     ```
  6. 어느 경로든 끝에서 `lastFrame=frame; lastRows=rows; lastLines=lines.length; lastOriginRow=result.originRow`로 갱신한다.
- `render`/`repaint`의 입력 처리(버림/유지), `rowAt`과 `originRow` 계산식, 반환 형태는 바꾸지 않는다.

**Files:** `lib/tui/terminal.mjs`, `tests/node/tui-terminal.test.mjs`, `MANIFEST.sha256`

**선행:** T1(같은 줄 88행의 `byLine`). T2와는 독립이지만 순서상 T2 다음이다.

**고정 소비자:**
- `tests/node/tui-terminal.test.mjs`
  - 192-204: NO_COLOR에서 같은 프레임 `repaint`를 건너뜀
  - 205-210: 바뀐 프레임은 길이 증가, resize는 다시 그림
  - 211-214: 동기화 출력과 write 1회
  - 225-230: 16색 tick 0바이트
  - 407-418: `rowAt`/`originRow`
  - 420-433: 스크롤 상속
  - 435 이후: 클릭 좌표
- `tests/node/tui-terminal-pty.test.mjs`, `tests/node/tui-app-pty.test.mjs`: 실제 PTY 출력. Grep 결과 바이트 단언은 없었다.
- `MANIFEST.sha256:201`

**단계(TDD, RED 있음):**
- [ ] `tui-terminal.test.mjs`에 테스트 helper `screenModel(bytes,height)`를 추가한다. 반환값은 줄별 문자열 배열이다.
  - 커서 행 r, 행마다 문자열을 둔다.
  - `\x1b[2K`: 현재 행을 `''`로 만든다.
  - `\x1b[nA`/`\x1b[nB`: r을 `[0,height-1]` 안에서 이동한다(n 생략 시 1).
  - `\n`: r+1. `r===height`가 되면 맨 윗줄을 버리고 빈 줄을 추가해 스크롤한 뒤 r=height-1.
  - `\r`: 무시한다(텍스트는 항상 0열 `2K` 직후에 쓰임).
  - SGR(`…m`)과 일반 텍스트: 현재 행 문자열 끝에 그대로 붙인다.
  - 그 밖의 CSI(`?2026h/l`, `?1049h`, `H`, `2J`, `?25l` 등): 무시한다.
- [ ] RED 테스트를 추가한다. 화면은 `menu=rows=>({title:'Menu',rows,compactFooter:true})`이고 selected를 두지 않아 padding이 없다. 줄은 `Menu`, `  One`, `  Two`, `  Three`이며 N=4다.
  - `a repaint that changes one line writes only that line`
    - env `{NO_COLOR:''}`와 `{TERM:'dumb'}` 각각에서 `render(menu(['One','Two','Three']))`, `before=io.text().length`, `repaint(menu(['One','Twx','Three']))` 순서로 실행한다.
    - `io.text().slice(before)==='\x1b[?2026h\x1b[2A\r\x1b[2K  Twx\n\x1b[1B\x1b[?2026l'`
  - `non-adjacent changes skip unchanged lines and omit a zero move`
    - 이어서 `repaint(menu(['Onx','Twx','Threx']))`
    - 기대 출력: `'\x1b[?2026h\x1b[3A\r\x1b[2K  Onx\n\x1b[1B\x1b[2K  Threx\n\x1b[?2026l'`
  - `a repaint with no changed line writes nothing`: 바뀐 줄 쓰기 직후 같은 화면을 `repaint`하면 증가 바이트 0.
  - `full redraw fallbacks`: 각각 출력이 `'\x1b[?2026h'`+(직전 줄 수가 있으면 `\x1b[{lastLines}A\r`)+모든 줄 `'\x1b[2K'+line+'\n'`로 시작하는지 단언한다.
    - (a) `render`로 한 줄만 바꿨을 때
    - (b) 새 session의 첫 `repaint`(직전 프레임 없음)
    - (c) `io.resize(80,24)` 직후의 출력
    - (d) 줄 수가 바뀐 `repaint`(행 4개)
    - (e) 23행 메뉴(rows 24, `originRow=-1`)에서 한 행만 바꾼 `repaint`
    - (f) `menu(23)`→`menu(9)` `render` 뒤(직전 -1) 한 행만 바꾼 `repaint` → `'\x1b[?2026h\x1b[10A\r'+painted+'\x1b[?2026l'`
  - `changed-line repaint keeps originRow and rowAt`
    - 바뀐 줄 `repaint` 결과의 `{text,rowAt,originRow,selectionEnabled}`가 새 session에서 같은 화면을 `render`한 결과와 같고, `originRow===0`이다.
  - `changed-line repaints leave the same screen as full redraws`
    - env `{COLORTERM:'truecolor'}`, rows 24. 두 session에 같은 화면 순서를 넣는다. `full`은 매번 `render`, `partial`은 첫 번째만 `render`하고 이후 `repaint`한다.
    - 순서: wordmark home `{wordmark:true,rows:['Setup','Exit'],selected:0}` frame 0..12 사이에 `hover:{row:9}` 켜기/끄기 → 위 `menu` 변경들 → 4행 메뉴 → 23행 → 9행 → 9행에서 한 행 변경.
    - 단계마다 `screenModel(full.text(),24)`와 `screenModel(partial.text(),24)`가 `deepEqual`이다.
- [ ] 실행: `node --test tests/node/tui-terminal.test.mjs`. 기대: 처음 두 바이트 단언 테스트가 FAIL(현재는 전체 쓰기). 나머지는 통과할 수 있다.
- [ ] 구현.
- [ ] 실행: `node --test tests/node/tui-terminal.test.mjs tests/node/tui-app.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/tui-app-pty.test.mjs`. 기대: PASS.
- [ ] `node <H>/bench.mjs`(참고용). 시나리오 A·B의 tick당 바이트가 기준값보다 줄었는지 기록한다.
- [ ] `node scripts/update-manifest.mjs`를 실행한 뒤 `npm run check:manifest`. 기대: 통과.
- [ ] 커밋: `perf(tui): repaint에서 바뀐 줄만 다시 씀`

**수용 기준(설계 항목 1):**
- 한 줄만 바뀌면 그 줄과 커서 이동만 쓴다. 바뀐 줄이 없으면 쓰지 않는다.
- 전체 쓰기로 돌아가는 5가지 조건과 리사이즈를 테스트로 확인한다.
- 화면 모델 기준으로 최종 화면이 전체 쓰기와 같다.
- `?2026h/l`로 감싼다.
- 클릭·hover 좌표 테스트(`tui-terminal.test.mjs:435` 이후, `tui-app.test.mjs:866` 이후)를 수정하지 않았고 통과한다.

**필수 검사(Tester task 모드):**
- 위 `node --test` 묶음(PTY 포함). PTY를 쓸 수 없는 환경이면 건너뛴 사실을 보고한다.
- RED 실행 근거(구현 전 FAIL 출력)와 `check:manifest`.
- diff에서 기존 테스트 줄이 바뀌지 않았는지 확인한다.

**관련 테스트와 이유:**
- tui-terminal: 직접 대상.
- tui-app: 좌표와 tick 경로.
- PTY 두 개: 실제 터미널 출력 경로.

---

### Task T4: 항목 4, setup 도식 캐시 (`diagram.mjs` 36-65, 104-144, 217-303)

**목표·범위:**
- 내부 `stepsOf(geometry,index)`
  - `WeakMap<geometry, Map<index, steps>>`로 `flowSteps` 결과를 memo한다.
  - `paintFlow`는 `flowSteps` 대신 이 함수를 쓴다.
  - export한 `flowSteps`는 바꾸지 않는다. 외부 호출자가 결과를 고쳐도 캐시가 오염되지 않게 하기 위해서다(P7).
- `tierRows` 분리
  - `paintFlow` 직전의 `lines`와 `selectedRow`를 만드는 부분과, 흐름을 칠하는 부분을 나눈다.
- `diagramRows` 단일 항목 memo
  - 기본값을 적용한 뒤 키 배열을 만든다.
    ```
    [columns, rows, selectedRole, footerRows, registry, blocked.size, ...[...blocked].sort((a,b)=>a-b), roleRows.length, ...roleRows.flatMap(r=>[r.role,r.platform,r.model,r.effort])]
    ```
  - 직전 키와는 길이 비교와 요소별 `Object.is`로 비교한다(P8). `null`과 `undefined`를 구분하고, registry는 참조로 비교한다.
  - 저장하는 것: `{mode, base}`
    - guard/compact이면 `base`는 결과 객체다.
    - full이면 `{lines, geometry, selectedRole, route:selected.strong, selectedRow}`다.
  - 적중했을 때
    - guard/compact: `{...base, rows:[...base.rows], rowSpans:[...base.rowSpans]}`를 반환한다(P9).
    - full: `copy=base.lines.map(line=>({...line}))`를 만들고, 선택이 있고 `Number.isFinite(flowElapsed)`이면 복사본에만 `paintFlow`를 적용한다. 그 뒤 `{...result('full',copy), selectedRow}`를 반환한다.
  - 미스일 때 같은 저장 과정을 거친 뒤, 적중 경로로 반환한다. 반환 경로를 하나로 두어 적중과 미스의 결과가 같도록 하기 위해서다.
  - `blink`와 `flowElapsed`는 키에서 뺀다.
- `setup.mjs`는 바꾸지 않는다.

**Files:** `lib/tui/diagram.mjs`, `tests/node/tui-render.test.mjs`(P1), `MANIFEST.sha256`

**선행:** T2(`cellWidth`/`wrapDetailRows` 정리). T3 다음에 순차로 진행한다(P4).

**고정 소비자:**
- `tests/node/tui-render.test.mjs:178` 이후(도식 mockup과 흐름 테스트)
- `tests/node/tui-setup.test.mjs:709-712`
- `tests/node/capability-surfaces.test.mjs:14`
- `tests/node/tui-custom-preset.test.mjs:81`(diagram fixture)
- `lib/tui/setup.mjs:213-221`: 읽기만 하고 slice한다. span 배열과 span 객체를 읽기 전용으로 공유해도 안전하다.
- `MANIFEST.sha256:196`

**단계(TDD):** 대조와 불변식 테스트다. 캐시가 없는 기준선에서도 통과하고, 캐시를 잘못 구현하면(제자리 칠하기, 참조 키, 반환 객체 공유) 실패한다.
- [ ] `tui-render.test.mjs`의 도식 helper(`diagramRoles`, `renderDiagram`, `diagramRegistry`) 아래에 테스트를 추가한다.
  - `diagram flow ticks match a fresh computation after a cache miss`
    - 공통 옵션 `{registry:diagramRegistry,selectedRole:1}`.
    - `t0=render(flowElapsed:0)`, `t1=render(flowElapsed:1)`, `render(columns:100)`(미스 유도), `t1b=render(flowElapsed:1)` 순서로 호출한다.
    - `deepEqual(t1,t1b)`이고 `notDeepEqual(t0,t1)`이다.
  - `painted flow does not leak into the next tick`
    - `n0=render(flowElapsed:null)`, `render(flowElapsed:1)`, `n1=render(flowElapsed:null)` 순서로 호출한다.
    - `deepEqual(n0,n1)`. `selectedRole` 0, 3, 5에서도 반복한다.
  - `diagram inputs changed in place are recomputed`
    - 같은 `roleRows` 배열에서 `roles[1].model='opus-x'`로 고치면 결과 rows에 `opus-x`가 들어 있다.
    - 같은 `blocked` Set에 `add(2)`하면 `Planner !`가 들어 있다.
    - `selectedRole` 1→3이면 `selectedRow`가 바뀐다.
    - columns 80→44이면 mode가 compact로 바뀐다.
    - 비교값은 각각 새 객체 입력으로 계산한 결과와 `deepEqual`이다.
  - `returned diagram arrays can be mutated without affecting later calls`
    - full, compact, guard 각각에서 결과의 `rows.push('x')`, `rowSpans.pop()`을 한 뒤 다음 호출 결과가 처음 결과와 같다.
- [ ] 실행: `node --test tests/node/tui-render.test.mjs`. 기대: 구현 전에도 PASS.
- [ ] 구현.
- [ ] 실행: `node --test tests/node/tui-render.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/capability-surfaces.test.mjs tests/node/tui-app.test.mjs`. 기대: PASS.
- [ ] `node <H>/compare.mjs`. 기대: `diagramRows`를 포함해 불일치 0.
- [ ] `node scripts/update-manifest.mjs`를 실행한 뒤 `npm run check:manifest`. 기대: 통과.
- [ ] 커밋: `perf(tui): setup 도식 배치를 캐시하고 흐름만 tick마다 칠함`

**수용 기준(설계 항목 4):**
- 하네스와 새 테스트에서 `diagramRows` 결과가 기준선과 같다.
- 칠한 흐름이 다음 tick에 섞이지 않는다.
- 입력이 바뀌면(제자리 수정 포함) 새로 계산한다.
- `setup.mjs`가 바뀌지 않았다.

**필수 검사(Tester task 모드):**
- 위 `node --test` 묶음, `compare.mjs`, `check:manifest`.
- `git diff --stat`에 `setup.mjs`가 없는지 확인한다.

**관련 테스트와 이유:**
- tui-render: 도식 mockup과 새 테스트.
- tui-setup/custom-preset/capability-surfaces: `diagramRows`의 다른 소비자.
- tui-app: setup 화면 경로.

---

### Task T5: 마무리, 최종 검증과 수치 보고 (코드 변경 없음)

**목표·범위:**
- 새 코드 변경은 없다. MANIFEST는 T1–T4에서 이미 재생성했으므로 여기서는 `check:manifest`만 다시 확인한다.
- final 모드 Tester 활동이다(아래 "최종 검증").
- `<H>/compare.mjs`와 `<H>/bench.mjs`를 최종 HEAD에서 다시 실행하고, 기준선과 현재의 tick당 ms와 바이트를 표로 만들어 완료 보고에 싣는다(J6).
- 그다음 Reviewer가 전체 변경(`1a5e2f59..HEAD`)을 1회 검토한다.

**선행:** T1–T4 수용·커밋.

**수용 기준:**
- 공통 기준: 기존 TUI 테스트를 수정 없이 통과하고, MANIFEST가 유효하며, 벤치 전후 수치를 보고한다.
- final Tester 보고와 그 후속 처리가 끝나야 한다.
- Reviewer 지적은 Implementer → Reviewer 재확인으로 해결한다(Tester를 다시 배정하지 않음). 수정은 Reviewer 재확인까지 커밋하지 않고 두었다가, 수용한 뒤 후속 커밋 1개로 만든다.

## 최종 검증 (모든 task 수용 후)
- **합친 관련 테스트(final Tester, 출처 task):**
  - `tui-render`(T1, T2, T4), `tui-terminal`(T1, T3), `tui-app`(T1–T4), `tui-setup`(T1, T2, T4), `tui-action-rows`(T1), `tui-custom-preset`(T1, T2, T4)
  - `tui-terminal-pty`, `tui-app-pty`(T3)
  - `tui-package-consumer`(설계 나열, 패키지 소비 경로)
  - `capability-surfaces`(T2, T4), `watch-worktree-menu`(T2)
  - 명령: `node --test tests/node/tui-render.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-action-rows.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/capability-surfaces.test.mjs tests/node/watch-worktree-menu.test.mjs`
- **계약·검사 스크립트:** `npm run check:manifest`. Grep: `render.mjs`에 `JSON.stringify` 0건, `terminal.mjs`에 `styles.find` 0건. diff에서 `interface.mjs`·`setup.mjs`·`lib/watch/*`·기존 테스트 줄이 변경 0인지 확인.
- **하네스·벤치:** `node <H>/compare.mjs`(불일치 0), `node <H>/bench.mjs`(전후 수치).
- **task 사이 파일 겹침(재확인 대상):**
  - `render.mjs`(T1→T2): T2 뒤에 T1의 특성 테스트를 다시 확인한다.
  - `terminal.mjs`(T1→T3): `byLine`이 유지되는지 확인한다.
  - `tui-render.test.mjs`(T1, T2, T4): 추가한 테스트끼리 helper 이름이 충돌하지 않는지 확인한다.
  - `MANIFEST.sha256`(T1–T4).
- **전체 회귀:** 실행하지 않는다(사용자 결정 D1 "관련 테스트만"). 대체 검사: 위의 합친 관련 테스트, `check:manifest`, 하네스 비교. 변경 파일 3개의 import 소비자를 Grep으로 모두 덮었기 때문이다.
- **최종 동작 확인:** 실제 터미널 수동 확인은 계획하지 않는다. PTY 테스트 2개가 실제 터미널 출력 경로를 실행하고, 화면 모델 테스트와 하네스가 출력 동일성을 확인한다. 시각적 확인이 필요하면 Orchestrator가 사용자에게 요청한다.
- **Reviewer:** 위 final Tester 활동이 모두 끝난 뒤 전체 변경을 1회 검토한다. 중점은 Review Focus 1–5다.

## 가정
- A1. `registry`는 정적 설치 레지스트리이고, setup은 같은 참조를 tick마다 넘긴다(`setup.mjs:62,123`). 기본값 `installerRegistryOf()`가 매번 새 객체를 반환하더라도 캐시가 미스될 뿐 결과는 맞다(R4).
- A2. 색 값은 유한한 숫자 배열이거나 `undefined`다(설계 항목 3).
- A3. 출력 TTY는 ONLCR을 유지한다. 그래서 `\n`이 다음 행 0열로 이동한다. 기존 `draw()`도 같은 가정에 의존한다.
- A4. 테스트 파일은 `run-suites.mjs`가 `*.test.mjs`를 자동으로 찾는다. MANIFEST는 `tests/`를 포함하지 않는다.

## 작성자 판단 (열린 결정 아님)
- **P1** 항목 4 테스트는 `tests/node/tui-render.test.mjs`에 둔다. 기존 도식 helper와 fixture(178-190행)가 이 파일에 있어 중복을 피할 수 있고, T3의 테스트 파일과 겹치지 않는다.
- **P2** memo 상한은 512다. 키는 정규화한 `available`과 `row`이고, 상한을 넘으면 `clear()`한다(R5).
- **P3** T0은 Implementer가 `build/tui-render-harness/`에만 쓰는 커밋 없는 task로 둔다(Orchestrator 수정: runtime `allowedPaths`는 작업 트리 기준 상대 경로만 받으므로 scratchpad 대신 git·MANIFEST 제외 대상인 `build/` 아래를 쓴다). 하네스 실행은 task마다 Tester가 맡는다.
- **P4** T3와 T4는 순차로 진행한다. 같은 작업 트리에서 병렬로 MANIFEST를 다시 만들면 커밋 시점의 `check:manifest`가 깨지기 때문이다.
- **P5** 같은 프레임 조기 반환을 바뀐 줄 경로보다 먼저 검사한다. 기존 테스트 `tui-terminal.test.mjs:431-432`를 보존하고, 설계 J3와 같은 의미다.
- **P6** 0칸 커서 이동(`\x1b[0B`)은 쓰지 않는다. 터미널은 0을 1로 해석하기 때문이다.
- **P7** `flowSteps` memo는 내부 wrapper에 둔다. export한 함수는 그대로라서 외부 aliasing 위험이 없다.
- **P8** 도식 키는 JSON이 아니라 요소별 `Object.is`로 비교한다. `escapeTerminalText(undefined)`와 `escapeTerminalText(null)`의 결과가 다르므로 둘을 구분해야 한다.
- **P9** compact/guard 캐시가 적중하면 새 바깥 배열로 반환한다. full 결과의 span 배열과 객체는 읽기 전용으로 공유한다. 소비자는 읽기만 한다(`setup.mjs:215,221`, `renderScreen`).
- **P10** MANIFEST는 `lib/tui`를 바꾸는 task마다 다시 생성한다. 설계의 "마지막에 한 번"보다 엄격하고, 결과물에는 차이가 없다.
- **P11** 기준선은 파일별 `git show` 대신 `git archive 1a5e2f59 lib | tar -x`로 트리째 받는다. 상대 import가 풀려야 하기 때문이다. 읽기 전용이다.

## 열린 결정
- 없음. D1(final 전체 회귀 실행 여부)은 사용자가 "관련 테스트만"으로 결정했다.

## 자체 검토 체크리스트
- [x] 설계 범위 대응: 항목 1→T3, 항목 2→T2, 항목 3→T1, 항목 4→T4, 하네스·벤치→T0·T5, MANIFEST→T1–T4. 수용 기준 4개 항목과 공통 기준을 각 task 기준에 연결했다.
- [x] 전체 쓰기로 돌아가는 조건 5가지와 리사이즈, 변경 없음, 비인접 변경, 마지막 줄 변경(0칸 생략)을 바이트 단언으로 테스트한다. inline(`TERM=dumb`)도 포함한다.
- [x] 기존 테스트와 충돌하는 지점(`tui-terminal.test.mjs:431-432`)을 P5로 해결했다.
- [x] 이름 일관성: `byLine`(T1→T3), `wrapCached`/`WRAP_MEMO_LIMIT`(T2), `stepsOf`/`lastRows`(T3, T4). export 시그니처는 변경하지 않았다.
- [x] 출력이 같아야 하는 task(T1, T2, T4)는 RED가 없는 이유와 동일성 확인 방법(하네스와 특성 테스트)을 적었다. RED는 T3에만 있다.
- [x] Reviewer는 task별 검사가 아니라 final 1회로만 두었다. task마다 Tester(task 모드)가 필수 검사를 실행한다.
- [x] 전체 회귀는 사용자 결정 D1에 따라 실행하지 않고 관련 테스트로 대체한다.
