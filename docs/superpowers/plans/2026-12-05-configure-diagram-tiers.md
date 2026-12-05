# Configure 도식 3층 배치 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Configure 역할 도식을 크기별(Large/Medium/compact/guard) 3층 허브 배치로 바꿉니다. 역할 행에서 ←/→로 같은 층 이웃 카드로 이동하는 기능을 더합니다.

**Architecture:** `lib/tui/interface.mjs`의 `menu`에 두 가지를 더합니다. `onHorizontal`이 범위 안의 정수를 반환하면 그 행으로 선택을 옮기고, `renderBody`가 문자열 `hint`를 반환하면 기본 안내 문구 대신 씁니다. `lib/tui/diagram.mjs`는 3층 레이아웃, 두 카드 형태, 형태 선택, 기하(`cardGeometry`)와 흐름 경로(`flowSteps`)를 새로 만듭니다. export 이름과 `diagramRows`의 반환 형태는 유지합니다. `lib/tui/setup.mjs`는 역할 행의 ←/→에 층 이웃 index를 반환하고, 행 종류에 맞는 hint를 body로 넘깁니다.

**Tech Stack:** Node.js ESM, `node:test`, `node:assert/strict`, expect 기반 PTY 테스트(darwin + `expect`가 있을 때만 실행)

**Design:** `docs/superpowers/specs/2026-12-05-configure-diagram-tiers-design.md` (사용자 승인 2026-12-05, "승인, 별도 워크트리")

## 실행 대상과 기준

- 워크트리: `/Users/yunho/Desktop/project/arc/.claude/worktrees/configure-diagram-tiers`
- 브랜치: `feat/configure-diagram-tiers`
- 기준 HEAD: `b29a37cc5f5df087121db607f10564169dbb4b6c` (= master)
- 수준: Planned. 위험도: 낮음–중간(공유 계약인 `menu` 변경)

## Global Constraints

- 모든 화면 문자열은 영어입니다(J7).
- 새 16색 style role을 추가하지 않습니다. 범례와 화살표는 `diagramMuted`를 씁니다.
- 출력에 U+25B2–U+25C0 문자가 없어야 합니다. 모든 도식 행의 `cellWidth` 합은 `columns-3` 이하여야 합니다.
- 연결선에는 글자 라벨을 두지 않습니다. 점선 `┄`는 Scouter 연결에만 씁니다.
- 다음은 바꾸지 않습니다: `flowPhase`, `paintFlow`의 색칠 대상 규칙, `compactDiagram`, `viewportGuard`.
- export 이름 `diagramRows`, `cardGeometry`, `flowSteps`, `flowPhase`를 유지합니다.
- `lib/tui/terminal.mjs`, `lib/tui/custom-preset.mjs`, `lib/color/palette.mjs`, `lib/tui/render.mjs`는 바꾸지 않습니다.
- 테스트 기준 문자열은 design 문서의 목업을 그대로 복사합니다.
  - Large: design 56–70행. 마지막 범례 행 앞에 빈 행 `''`가 있습니다.
  - Medium: design 76–86행
  - 행 끝에 공백이 없습니다.
- 단일 파일 실행: `node --test tests/node/<file>.test.mjs`
- 테스트 이름으로 거르기: `node --test --test-name-pattern="<regex>" tests/node/<file>.test.mjs`
- 전체 실행: `npm test` (= `node tests/node/run-suites.mjs`)

## Design §13 확인 결과 (코드 근거)

- **platformLabel 최대 폭**
  - `lib/platforms/index.mjs:32`: `registry.getPlatform(id)?.runtime.label ?? id`
  - 기본 registry의 label은 `Codex` 5, `Claude` 6, `Gemini` 6, `Grok` 4입니다(`lib/runtime/platform-registry.mjs:80,95,110,128`). 최대 6이므로 15/18 조건을 모두 통과합니다.
  - 테스트 fixture `diagramRegistry('플랫폼'.repeat(5))`는 30셀입니다. 이 fixture로 J5 강등(Medium → compact)을 확인합니다.
- **기존 도식 단언 중 수정이 필요한 것**
  - `tests/node/tui-render.test.mjs:191-427`: hubMockup, box, blink, flow, threshold, registry, color, connector 테스트를 모두 다시 씁니다. `:51-52`(`navigationHint`)는 유지합니다.
  - `tests/node/tui-setup.test.mjs`
    - `:286`, `:297`, `:300`: `^╭`가 행 0에 있다는 단언
    - `:383`: `rows[0]`이 `┏━ > Scouter`라는 단언
    - `:616`: `rows[10]`이 `┗━ > Implementer`라는 단언
    - `:619`: `selected===10`, `┗━ > Reviewer` 단언
    - `:192`는 행 전체를 이어 붙여 검사하므로 유지합니다.
  - `tests/node/tui-app.test.mjs:462`: `first[0]`이 `^┏━ > Scouter`라는 단언. 120x40에서는 Large이고 Scouter는 행 4입니다. `:366`, `:468`은 이어 붙인 텍스트를 검사하므로 유지합니다.
  - `tests/node/capability-surfaces.test.mjs:252-254`: 180x50이면 Large입니다. 행 1에 `│ Zeta +│`, 행 2에 `│ zeta-model · default +│`이 그대로 있으므로 변경이 필요 없을 것으로 예상합니다. Tester가 실행해서 확인합니다.
  - `tests/node/tui-app-pty.test.mjs`: `:21`, `:50`, `:62`는 `{┏━ > Scouter}`와 `{Esc Home}`만 기대하므로 유지합니다. PTY 크기는 120x40입니다(`:13`).
  - `tests/node/fixtures/platforms/diagram.mjs`: 변경하지 않습니다.
- **menu 단위 테스트 위치:** `tests/node/tui-app.test.mjs:597-609`의 `createTuiInterface(session).menu(...)`와 `terminal([...])` 헬퍼
- **README와 문서:** `README*.md`에는 Configure 도식 설명이나 스크린샷이 없습니다. `docs/`에는 과거 spec/plan 기록만 있고, 변경하지 않습니다.
- **기존 핸들러 반환값:** `custom-preset.mjs:72`의 `move`, `:184`의 `onHorizontal`, `setup.mjs:169`는 모두 `undefined`를 반환합니다. 새 계약의 영향을 받지 않습니다.
- **manifest와 scripts:** `scripts/`와 `*.json`에서 `lib/tui`나 `diagram.mjs`를 참조하는 곳이 없습니다.

## 작성자 판단 (Planner)

| ID | 판단 | 이유 |
|---|---|---|
| P1 | 테두리 조건은 실제 선택 여부와 관계없이 모든 카드에 선택형 label `'> '+label`(blocked이면 ` !` 포함)로 평가합니다 | 선택만으로 형태가 바뀌면 안 됩니다(기준 8). design 표도 `> Implementer !`=15를 예로 듭니다 |
| P2 | `w`는 지금 규칙대로 한 번만 계산하고 Large와 Medium이 같이 씁니다. 지금 규칙은 `max(20, L+6, P, model+effort)`를 `cap`으로 자르고, `L+6` 또는 `P`가 `cap`을 넘거나 effort가 `cap`을 넘으면 compact입니다 | design 5.3 "지금처럼 내용 기준". 두 목업 모두 w=20입니다 |
| P3 | compact 전환 조건을 `cap<18`에서 `cap<20`으로 바꿉니다 | design 5.3-2, J6 |
| P4 | `─→`는 카드 local 행 1에, `←─`는 local 행 2에 그립니다(카드 사이 2칸) | Large(본문 2번째 줄)와 Medium(아래 테두리 행) 목업에 모두 맞습니다 |
| P5 | 정적 강조 셀은 `flowSteps`의 접근 구간 중 joint나 `├` 직전까지입니다. 위·아래층 카드는 `│` 세로선, D열의 `┬`/`┼`, bus의 D부터 joint 열까지(joint 열 포함)이고, Scouter는 `┄` 셀입니다 | design 5.4 "허브에서 joint까지 갈래". 경로 정의와 같은 셀 집합을 씁니다 |
| P6 | Medium 아래 테두리의 platform 글자는 선택되지 않았으면 스타일이 없습니다(본문과 같음). 선택되면 label 행처럼 줄 전체가 strong입니다 | 새 role 없이 현재 규칙을 따릅니다 |
| P7 | 층 이웃 표 `[[1,2],[0],[3,4,5]]`는 `setup.mjs`의 local 상수로 둡니다. hint 두 문자열도 `setup.mjs`의 리터럴로 둡니다. `render.mjs`는 바꾸지 않습니다 | design 9절이 허용하는 쪽이고 변경 범위가 가장 작습니다 |
| P8 | 테두리 돌기: 진입점을 뺀 테두리를 ring으로 펼치고, step s는 `[ring[s], ring[N-1-s]]`로 둡니다. 첫 팔은 위/아래 테두리 joint에서는 열이 줄어드는 쪽, 측면 `├`에서는 행이 줄어드는 쪽으로 갑니다. N이 홀수이면 마지막 step은 `[ring[(N-1)/2]]` 한 셀입니다 | 현재 `orbit[0]=[[r,t-1],[r,t+1]]` 관례를 일반화했습니다 |
| P9 | `cardGeometry(w, height=2)` 시그니처는 유지하고 반환 필드만 새로 정합니다(Task 2 Interfaces). 옛 필드 `c`, `X`, `M`, `hubRow`, `lowerLabelRow`는 없앱니다 | 이 함수를 쓰는 곳은 `diagram.mjs`와 `tui-render.test.mjs`뿐입니다 |
| P10 | `diagramRows` 반환값에 필드를 더하지 않습니다(`mode`, `rows`, `rowSpans`, `selectedRow`). 테스트는 Large와 Medium을 `rows.length`(fixture 기준 15/11)로 구분합니다 | 계약 변경을 최소로 합니다 |
| P11 | 범례 행은 정확히 `→ next stage  ← fix loop  ┄ research  ✦ all handoffs via Orchestrator`이고 행 전체가 `diagramMuted`입니다. 바로 앞에 빈 행 `''`를 둡니다 | design 3.1, J10 |

## Review Focus

1. 같은 크기에서 선택 카드나 blocked만 바꿨을 때 형태(Large/Medium/compact)가 바뀌면 안 됩니다. → Task 2 `form is independent of selection and blocked state`
2. 본문에 CJK 같은 2셀 문자가 있어도 rowSpans(code point index)와 셀 좌표가 어긋나면 안 됩니다. → Task 2의 Hangul registry Large 테스트
3. notice가 늘면 80x24에서 Medium이 compact로 바뀌어야 합니다. → 기존 `tui-setup.test.mjs:294-301`(Task 2에서 정규식만 수정)
4. Back과 Apply 같은 설정 행에서 ←/→를 누르면 아무 일도 없어야 합니다. → Task 3
5. `onHorizontal`이 Back index(`rows.length`, backRow일 때 범위 안)를 반환하면 Back이 선택되어야 합니다. → Task 1

---

### Task 1: `menu`의 `onHorizontal` 정수 반환과 `body.hint` 계약

**Files:**
- Modify: `lib/tui/interface.mjs:22`(body 반영 구간), `:26`(left/right 분기)
- Test: `tests/node/tui-app.test.mjs`(`:597-609` 근처 menu 테스트 묶음에 추가)
- allowedPaths: `lib/tui/interface.mjs`, `tests/node/tui-app.test.mjs`

**Predecessors:** 없음

**Interfaces:**
- Produces
  - `menu(..., {onHorizontal})`: 핸들러 반환값 `n`이 `Number.isInteger(n) && 0<=n && n<actions.length`이면 `selected=n`으로 둡니다. 그 밖의 값은 무시합니다. `actions`는 backRow이면 Back을 포함합니다.
  - `renderBody` 반환 body의 `typeof body.hint==='string'`이면 `screen.hint=body.hint`로 덮어씁니다. 아니면 `navigationHint(...)`를 씁니다.
- Consumers that pin this contract: `custom-preset.mjs:111,126,218`, `setup.mjs:169`, 아래 세 테스트 파일

**Related tests:** `tests/node/tui-app.test.mjs`(menu 계약), `tests/node/tui-custom-preset.test.mjs`(pager 불변, 기준 12), `tests/node/tui-setup.test.mjs`(기존 순환 핸들러)

- [x] **Step 1: 실패하는 테스트 작성.** 이벤트 객체는 기존 `enter` 상수와 같은 형태(`{name:...}`)로 씁니다. Implementer는 헬퍼 모양을 확인합니다.
  - `menu moves selection to an in-range integer returned by onHorizontal`
    - 준비: `terminal([{name:'right'},enter])`, `menu('M',['a','b','c'],{onHorizontal:s=>{calls.push([s.selected,s.direction]);return 2;}})`
    - 단언: 결과 `2`, `calls` deepEqual `[[0,'right']]`
  - `menu keeps selection for undefined, out-of-range and non-integer onHorizontal results`
    - 입력: `[undefined,-1,3,1.5,'1',NaN,null]` 각각에 대해 `selected:1`, rows `['a','b','c']`, `terminal([{name:'left'},enter])`
    - 단언: 결과 `1`
  - `menu onHorizontal may select the Back row`
    - 준비: rows `['a','b','c']`, `backRow:true`, 핸들러가 `3`을 반환
    - 단언: 결과 `null`
  - `menu uses a string body hint and falls back otherwise`
    - body `{rows:['a'],selected:0,hint:'custom hint'}` → `session.screens[0].hint==='custom hint'`
    - body에 `hint:5`를 주거나 hint가 없고 `onHorizontal(){}`가 있으면 → `'↑/↓ Select · ←/→ Change · Enter Continue · Esc Home'`
- [x] **Step 2:** `node --test --test-name-pattern="onHorizontal|body hint" tests/node/tui-app.test.mjs` 실행. 기대: FAIL(정수 반환을 무시해 선택이 그대로이고, hint가 기본값)
- [x] **Step 3: 구현**
  - `:26`에서 `onHorizontal(...)`의 반환값을 받아 범위 검사 후 `selected`에 대입합니다.
  - `:22` body 반영 블록에서 `typeof body.hint==='string'`이면 `screen.hint`를 덮어씁니다.
- [x] **Step 4:** `node --test tests/node/tui-app.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/tui-setup.test.mjs` 실행. 기대: PASS
- [x] **Step 5: Commit** (Orchestrator 수락 후): `feat(tui): menu onHorizontal 정수 반환과 body hint 지원`

**Acceptance:** design 기준 12. 기준 10·11의 기반

**Tester (fresh, `mode: task`):** Step 4 명령을 실행합니다. custom-preset pager 테스트가 그대로 통과하는지, diff가 allowedPaths 밖을 건드리지 않았는지 확인합니다.

---

### Task 2: 3층 도식 레이아웃, 기하, 흐름 (`diagram.mjs`)

**Files:**
- Modify: `lib/tui/diagram.mjs:27-56`(`cardGeometry`, `flowSteps`), `:95-135`(`paintFlow`의 허브 좌표만), `:183-249`(`card`, `diagramRows`)
- Test: `tests/node/tui-render.test.mjs:191-427` 교체와 추가
- 기존 단언 좌표만 수정: `tests/node/tui-setup.test.mjs:286,297,300,383,616,619`, `tests/node/tui-app.test.mjs:462`
- allowedPaths: `lib/tui/diagram.mjs`, `tests/node/tui-render.test.mjs`, `tests/node/tui-setup.test.mjs`, `tests/node/tui-app.test.mjs`

**Predecessors:** Task 1 수락 후 시작합니다. 코드 의존은 없지만 `tui-app.test.mjs`를 같이 고치므로 순서를 지킵니다.

**Interfaces:**
- Produces: `cardGeometry(w:number, height:number=2)`. 반환 필드와 식(design 5.1/5.2):
  - 열: `w, bw=w+4, g=2, j=bw-4, o=floor((bw+2)/2), D=bw+g+j`
  - 행 크기: `h=height, S=h+2, k=max(2,ceil(S/2)), H=h+2+k, T=H-floor(S/2)`
  - 버스와 아래층: `upperBusRow=h+2, lowerBusRow=H+k, lowerTopRow=H+k+1`
  - 카드 위치(role index 0..5): `left=[0,o,o+bw+g,0,bw+g,2(bw+g)]`, `top=[T,0,0,lowerTopRow,lowerTopRow,lowerTopRow]`, 모든 카드 높이 `S`
  - joint 열: `left[i]+j`(i≠0)
- Produces: `flowSteps(geometry, index) → Array<Array<[row,col]>>`(형태는 지금과 같음)
  - 경로 순서: 세로 `│` 셀(허브에서 먼 쪽으로) → D의 `┬`/`┼` → bus를 따라 joint 열까지(포함) → joint 또는 `├` → 테두리 돌기(P8)
  - Scouter: 허브 행에서 `D-9`부터 `bw`까지 → `(H,bw-1)` → 테두리
- Unchanged: `flowPhase`
- `diagramRows(...)`: 인자와 반환 키는 같습니다.
  - `selectedRow = top[selectedRole]`
  - Large는 `h=max(2,1+modelLines 수)`로 `cardGeometry(w,h)`를 호출하고, Medium은 `h=max(1,modelLines 수)`로 호출합니다.
- `paintFlow`: spark와 `✦` 판정에 `geometry.H`와 `geometry.D-7`을 씁니다.
- Consumers: `lib/tui/setup.mjs:179-187`(`mode`, `rows`, `rowSpans`, `selectedRow`), `tui-render.test.mjs`, `tui-setup.test.mjs`, `tui-app.test.mjs:462`, `capability-surfaces.test.mjs:252-254`(변경 없음 예상)

**Related tests:** `tui-render.test.mjs`(주), `tui-setup.test.mjs`·`tui-app.test.mjs`(행 index), `capability-surfaces.test.mjs`(Large 행 1·2), `tui-app-pty.test.mjs`(120x40 Large 화면)

**구현 메모:** 행은 `diagramLine` part 목록으로 조립합니다. rowSpans는 code point index이므로, 셀 격자를 쓴다면 2셀 문자를 한 code point로 다뤄야 합니다. 행 끝 공백은 내보내지 않습니다.

**형태 선택 순서 (design 5.3)**
1. `columns<40` 또는 `rows<16`이면 guard
2. `cap<20`이면 compact
3. P2의 compact 조건 검사
4. Large 줄 수 `2(h+2)+2k+3`에 대해 `+footerRows+5≤rows`이고 테두리 조건(P1)을 통과하면 Large
5. 아니면 Medium 줄 수 `2(h+2)+2k+1`로 같은 검사
6. 둘 다 안 되면 compact

**테두리 조건 (bw 기준):** joint가 있는 아래층 위 테두리 `3+L'+2≤j`, joint가 없는 위 테두리 `L'≤bw-6`, Medium 위층 아래 테두리 `3+P+2≤j`, Medium Scouter와 아래층 아래 테두리 `P≤bw-6`

- [x] **Step 1: 실패하는 렌더 테스트 작성** (`tui-render.test.mjs`)
  - `large 80x28 matches the approved tiered mockup` (기준 1, 15)
    - `footerRows` 6/7/8 각각, `rows:28`: `mode==='full'`, `rows` deepEqual Large 목업(15행), `rowSpans.length===15`
    - `columns:120, rows:40`의 `rows`도 같은 목업(왼쪽 정렬, 폭 불변)
  - `medium 80x24 matches the approved flat mockup` (기준 2): `footerRows` 6/7/8, `rows:24`에서 `rows` deepEqual Medium 목업(11행)
  - `tier geometry keeps equal hub spacing and fixed columns` (기준 7)
    - Large: `rows[3][33]`·`rows[3][59]==='┬'`, `rows[4][46]==='┬'`, `rows[5][46]`·`rows[7][46]==='│'`, `rows[6][39]==='✦'`, `rows[6].slice(24,38)==='┄'.repeat(14)`, `rows[6][23]==='├'`, `rows[8]`의 20/46/72열이 `╭`/`┼`/`╮`, `rows[9]`의 20/46/72열이 `┴`
    - Medium: `rows[5][39]==='✦'`, `rows[7][46]==='┼'`, `rows[2][33]==='┬'`
    - 간격: (허브 행 − 위층 하단 행 − 1) = (아래층 상단 행 − 허브 행 − 1) = 2
  - `diagram thresholds follow tier forms` (기준 3, 4)
    - `footerRows:8`: rows 27→11행, 28→15행, 23→`compact`, 24→11행
    - `rows:24, footerRows:8`: columns 78→`compact`, 79→11행
    - 기본 옵션(80x24, footerRows 6): `{rows:22}`→full, `{rows:21}`→compact, `{rows:22,footerRows:7}`→compact, `{rows:23,footerRows:7}`→full
    - guard(`{columns:39}`, `{rows:15}`)와 `{columns:40,rows:16}`→compact는 기존 값과 같습니다. 기존 compact 정확값(`:361-365`)과 guard 정확값(`:366-368`)을 유지하고, 같은 compact rows가 `columns:78`에서도 나와야 합니다.
  - `diagram rows fit width and avoid triangle glyphs` (기준 5): `[79,24]`, `[80,24]`, `[80,28]`, `[120,40]`, `[200,60]` 각각 selectedRole `undefined`와 0..5에서, 모든 행의 `diagramCells(row)<=columns-3`이고 `/[▲-◀]/u`가 없습니다.
  - `diagram rows carry no flow labels` (기준 6): Large(범례 행 제외)와 Medium 행을 이어 붙인 텍스트에 `research`, `design`, `plan`, `implement`, `test`, `review`, `plan approved`, `execute`, `assign · accept`가 없습니다(대소문자 구분). 범례 행은 P11 문자열과 같습니다.
  - `selection changes only the selected card` (기준 8)
    - Large와 Medium에서 selectedRole 0..5마다 비선택 출력과 비교합니다. 달라진 행은 해당 카드의 행 범위(`top..top+S-1`)뿐이고, 그 행에서도 카드 열 범위(`left..left+bw-1`) 밖의 문자는 같습니다.
    - 카드 범위 안에 `┏`, `> {Role}`, `┛`이 있습니다. Scouter이면 `rows[H][bw-1]==='┠'`입니다.
    - `selectedRow`: Large 0/4/9, Medium 0/4/8
  - `form is independent of selection and blocked state` (Review Focus 1): 79x24 footer 8과 80x28 footer 8에서, blocked 없음/전부와 selectedRole 0..5의 모든 조합에서 `rows.length`가 같습니다.
  - `blocked labels and border fallback` (기준 9, J5)
    - blocked `{1,5}`: Medium `rows[0]`이 `/╭─ Architect ! ─/`, `rows[8]`이 `/╭─ Reviewer ! ─/`에 맞고, `diagramWarn` dim span이 있습니다.
    - 전부 blocked, selectedRole 3, `columns:79`: full이고 `rows[8]`이 `/^┏━ > Implementer ! ━┷━━┓/`에 맞습니다.
    - role 이름 `'Implementer+++'`(14셀): 80x28과 80x24 모두 `compact`
    - `diagramRegistry('ABCDEFGHIJKLMNOP')`(16셀, platform `zeta`): 80x24 footer 8에서 `compact`, 80x28 footer 8에서 15행
  - `diagram resolves injected registry labels` (기존 `:377` 교체, Review Focus 2)
    - Zeta Medium `rows[1]`이 `/│ gpt-6.2-sol · high +│/`, `rows[2]`가 `/╰─ Zeta ─/`에 맞습니다. compact `rows[1]`은 기존 값과 같습니다.
    - 와이드 registry(30셀): columns 107/108이면 compact. 109x28이면 15행이고 `rows[1]`이 `/│ 플랫폼플랫폼플랫폼플랫폼플랫폼 +│/`에 맞으며, 모든 행이 106셀 이하이고 아래층 행은 106셀입니다. 109x24이면 compact(Medium 위층 테두리 조건 실패). Large `rows[1]`에서 Planner 카드 왼쪽 테두리(셀 열 `o+bw+g`)의 span이 accent role입니다(셀→code point 변환으로 검사).
  - `flow approaches all six cards through tier branches` (기준 13)
    - `cardGeometry(20,2)`: 길이 `[41,42,42,55,29,55]`
    - Architect 앞 16 step: `[[5,46]],[[4,46]],[[4,45]]…[[4,33]],[[3,33]]`
    - Tester 앞 3 step: `[[7,46]],[[8,46]],[[9,46]]`
    - Scouter 앞 15 step: `[[6,37]]…[[6,24]],[[6,23]]`
    - 각 orbit은 진입점을 뺀 카드 테두리 51셀을 중복 없이 덮습니다.
    - orbit[0]: Architect `[[3,32],[3,34]]`, Scouter `[[5,23],[7,23]]`
    - 마지막 step: Architect `[[0,16]]`, Scouter `[[5,0]]`, Implementer `[[12,3]]`, Tester `[[12,29]]`
  - `flow lengths grow with medium and tall geometry` (기준 13, 16): `cardGeometry(20,1)` → `[40,41,41,54,28,54]`, `cardGeometry(20,3)` → `[42,44,44,57,31,57]`이고 `H===8`, `k===3`, `T===6`
  - `wrapped model grows h, k and line counts` (기준 16): Architect 모델 `'a'.repeat(25)`, columns 80, footerRows 8에서 rows 32 → 19행이고 `rows[8][39]==='✦'`, rows 31 → 13행이고 `rows[6][39]==='✦'`, rows 25 → `compact`
  - flowPhase 테스트(`:268-278`)는 그대로 둡니다.
  - `diagram flow colors leave all frame text and non-box glyphs intact` (`:300` 교체)
    - Medium, Architect 선택, elapsed 0..40: 행 텍스트 불변
    - spark `(5,39)`: `elapsed % period < 2`이면 `flowHead`. `period=ceil(L/3)+4`, `L=flowSteps(geometry,1).length`
    - flow span은 상자 문자나 허브 `✦`에만 붙습니다.
    - elapsed 0: `(3,45)`가 `flowHead`, `(4,46)`·`(3,46)`이 `flowTail1`
    - compact(72)와 guard(39)에서는 flow span이 없습니다.
  - `blocked selected flow` (`:324` 교체)
    - Architect blocked·선택: 정지 상태 `(3,46)` 역할이 `diagramWarnStrong`
    - elapsed 15(휴지)는 정지 상태와 deepEqual
    - elapsed 1: head `(3,42)`, tail1 `(3,43)`, tail2 `(3,46)`. 색 값은 기존 `[254,236,189]`, `[253,217,124]`, `[252,201,69]`와 `code16Role:'diagramWarnStrong'`
  - `diagram colors, muted arrows and legend` (`:392` 교체, 기준 14)
    - platform `['codex','claude','gemini','grok','unknown','codex']`, Medium: 테두리 `(1,13)`=accentClaude, `(1,39)`=accentGemini, `(5,0)`=accentCodex, `(9,0)`=accentGrok, `(9,26)`=accentOther(모두 dim). `(0,16)`은 accentClaudeStrong·bold. `(1,37)`·`(1,38)`은 `diagramMuted`. `(3,40)`, `(3,46)`, `(4,46)`, `(5,30)`, `(7,46)`에는 span 없음
    - Large 범례 행은 전체가 `diagramMuted` 한 span
    - 모든 span role이 `{accent*, accent*Strong, accentOtherStrong, diagramMuted, diagramWarn, diagramWarnStrong, flowHead, flowTail1, flowTail2}` 안에 있습니다.
    - 16색에서 `formatLine(rows[5])`가 `'┄'.repeat(14)+' \x1b[0;1m✦\x1b[0m \x1b[0;1mOrchestrator\x1b[0m'`을 포함합니다.
  - `selected branch is statically emphasized` (design 5.4, P5)
    - Medium Architect 선택: 16색 `formatLine(rows[3])`이 `' '.repeat(33)+'\x1b[0;1m╰────────────┬\x1b[0m────────────╯'`과 같고, `(4,46)`은 bold
    - Scouter 선택: `(5,24..37)`이 bold
    - blocked면 같은 셀이 `diagramWarnStrong`
  - `connector cells keep the card border style` (`:412` 교체): Medium joint `(2,33)`은 `┬`/`┯`, `(8,46)`은 `┴`/`┷`이고 카드 테두리 style. Tester 선택 elapsed 0에서 `(8,46)`이 `flowHead`
- [x] **Step 2:** `node --test tests/node/tui-render.test.mjs` 실행. 기대: 새 테스트 FAIL(옛 3x2 배치)
- [x] **Step 3: 구현**
  - `cardGeometry`, `flowSteps`, 카드 두 형태, 형태 선택, 화살표(P4), 범례(P11), 강조(P5), `paintFlow` 허브 좌표, `selectedRow`를 `diagram.mjs`에 구현합니다.
  - `compactDiagram`, `viewportGuard`, `modelLines`, `flowPhase`는 바꾸지 않습니다.
- [x] **Step 4: 좌표 단언 수정**
  - `tui-setup.test.mjs`: `:286`, `:297`, `:300` → `/^ {13}╭─ Architect /`; `:383` → `full.rows[4]`이 `/^┏━ > Scouter/`이고 `full.selected===4`; `:616` → `rows[8]`이 `/^┏━ > Implementer /`; `:619` → `full.selected===8`, `/┏━ > Reviewer /`
  - `tui-app.test.mjs:462` → `first[4]`
- [x] **Step 5:** `node --test tests/node/tui-render.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-app.test.mjs tests/node/capability-surfaces.test.mjs tests/node/tui-app-pty.test.mjs` 실행. 기대: PASS(PTY는 환경에 따라 skip 가능)
- [x] **Step 6: Commit** (Orchestrator 수락 후): `feat(tui): Configure 역할 도식을 3층 허브 배치로 다시 그리기`

**Acceptance:** design 기준 1–9, 13–16

**Tester (fresh, `mode: task`):** Step 5 명령을 실행하고 PTY 실행/skip 여부를 보고합니다. 목업 문자열이 design 56–70행·76–86행과 바이트 단위로 같은지 대조하고, `capability-surfaces` 단언이 수정되지 않았는지 확인합니다.

---

### Task 3: Configure ←/→ 층 이동과 행별 hint (`setup.mjs`)

**Files:**
- Modify: `lib/tui/setup.mjs:167-187`(`onHorizontal`, `renderBody`의 반환 hint와 guard 분기)
- Test: `tests/node/tui-setup.test.mjs`, `tests/node/tui-app-pty.test.mjs`
- allowedPaths: `lib/tui/setup.mjs`, `tests/node/tui-setup.test.mjs`, `tests/node/tui-app-pty.test.mjs`

**Predecessors:** Task 1(정수 반환과 body.hint 계약), Task 2(같은 테스트 파일, 행 좌표)

**Interfaces:**
- Consumes: Task 1의 `onHorizontal` 정수 반환과 `body.hint` 덮어쓰기
- Produces
  - setup의 `onHorizontal({selected,direction})`: `selected<ROLES.length`이면 층 표 `[[1,2],[0],[3,4,5]]`에서 같은 층 이웃 index를 반환하고, 끝이나 Scouter이면 `undefined`. Run mode와 Language 행은 지금처럼 순환하고 `undefined`. 그 밖의 행은 아무 일도 하지 않고 `undefined`
  - `renderBody`는 모든 분기(guard, compact, full)에서 `hint`를 반환합니다. 역할 행은 `'↑/↓ Select · ←/→ Move · Enter Continue · Esc Home'`, 그 밖은 `'↑/↓ Select · ←/→ Change · Enter Continue · Esc Home'`

**Related tests:** `tui-setup.test.mjs`(핸들러와 hint), `tui-app-pty.test.mjs`(실제 키), `tui-app.test.mjs`·`tui-custom-preset.test.mjs`(회귀)

- [x] **Step 1: 실패하는 테스트 작성**
  - `tui-setup.test.mjs`: `Configure ←/→ moves between neighbors in the same role tier` (기준 10, J2, J3)
    - `[selected,direction,expected]`: `[1,'right',2]`, `[2,'left',1]`, `[1,'left',undefined]`, `[2,'right',undefined]`, `[0,'left',undefined]`, `[0,'right',undefined]`, `[3,'right',4]`, `[4,'right',5]`, `[5,'right',undefined]`, `[4,'left',3]`, `[5,'left',4]`, `[3,'left',undefined]`
    - 각각 `options.onHorizontal({selected,direction,columns,rows})`의 반환을 `[120,40]`, `[80,24]`, `[60,20]`, `[39,16]` 모두에서 같은 값으로 단언합니다.
  - `Configure ←/→ on settings rows cycles only Run mode and Language` (기준 10): selected 6, 9, 10, 11에서 left/right 반환 `undefined`이고 `installBody(options,s)` 전후 deepEqual. 7과 8은 반환 `undefined`이고 값이 순환합니다(기존 `:275-301`, `:473-481` 유지).
  - `Configure hint names Move on role rows and Change on settings rows` (기준 11): `installBody(options,s,cols,rows).hint`가 s 0..5에서 Move 문구, s 6..11에서 Change 문구. `[120,40]`(full), `[60,20]`(compact), `[39,16]`(guard) 모두에서 확인
  - `tui-app-pty.test.mjs`: `Configure left/right moves within the design tier in PTY` (기준 10, 11)
    - 단계: `entry+'down\nexpect -exact {┏━ > Architect}\nexpect -exact {←/→ Move}\nsend -- "\\033\\[C"\nafter 80\nexpect -exact {┏━ > Planner}\nsend -- "\\033\\[D"\nafter 80\nexpect -exact {┏━ > Architect}\nback\nexpect -exact {Esc Exit}\nback'`
    - 단언: 출력이 `/CODE=0 CALLS=0 PREPARES=0/`에 맞습니다.
- [x] **Step 2:** `node --test tests/node/tui-setup.test.mjs tests/node/tui-app-pty.test.mjs` 실행. 기대: 새 테스트 FAIL(반환 `undefined`, hint가 Change)
- [x] **Step 3: 구현**
  - `setup.mjs`에 local 층 표와 이웃 계산을 둡니다(P7).
  - `onHorizontal`이 역할 행에서 이웃 index를 반환하게 합니다.
  - `renderBody`의 세 분기 반환값에 `hint`를 넣습니다.
- [x] **Step 4:** `node --test tests/node/tui-setup.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-app.test.mjs tests/node/tui-custom-preset.test.mjs` 실행. 기대: PASS
- [x] **Step 5: Commit** (Orchestrator 수락 후): `feat(tui): Configure 역할 행 ←/→ 층 이동과 행별 안내 문구`

**Acceptance:** design 기준 10, 11. 기준 12의 setup 측

**Tester (fresh, `mode: task`):** Step 4 명령을 실행하고 PTY 실행 여부를 보고합니다. ↑/↓ 선형 순서 회귀(기존 PTY와 setup 테스트)를 확인합니다.

---

### Task 4: payload manifest 재생성 (`MANIFEST.sha256`)

실행 중 추가된 보정 작업입니다(2026-12-05, 사용자 승인: "보정 작업 추가"). 최종 `npm test`에서 `lib/tui/diagram.mjs`, `lib/tui/interface.mjs`, `lib/tui/setup.mjs`의 해시가 `MANIFEST.sha256`과 달라 `verifyPayload` 실패 4건과 `npm run check:manifest` 실패가 났습니다. 기존 커밋 관례대로 코드 변경과 함께 manifest를 갱신해야 했는데 T1–T3 범위에 빠져 있었습니다.

**Files:**
- Modify: `MANIFEST.sha256` (기존 명령으로 재생성)
- allowedPaths: `MANIFEST.sha256`

**Predecessors:** T1, T2, T3

- [x] **Step 1:** `npm run check:manifest` 실행. 기대: FAIL(`Protected payload manifest is stale`)
- [x] **Step 2:** `node scripts/update-manifest.mjs` 실행으로 `MANIFEST.sha256`만 재생성합니다. diff가 TUI 파일 세 개의 항목에 한정되는지 확인합니다.
- [x] **Step 3:** `npm run check:manifest` 실행. 기대: PASS. 이어서 manifest 실패 4건(`plan revalidation preserves shallow containers and deep managed snapshots for existing homes`, `damaged target diagnostics do not hide another installed target or its settings`, `management status and TUI Status use refreshed Codex authentication without exposing credentials`, `release consumer opens TUI only on explicit launch and installs independent platform endpoints`)이 들어 있는 테스트 파일을 단독 실행해 통과를 확인합니다.
- [x] **Step 4: Commit** (Orchestrator 수락 후): `chore(manifest): Configure 도식 변경에 맞춰 payload manifest 갱신`

**Acceptance:** `npm run check:manifest` 통과, manifest 관련 실패 4건 해소, `MANIFEST.sha256` 외 변경 없음

**Tester (fresh, `mode: task`):** Step 3 명령을 다시 실행하고 diff 범위를 확인합니다.

---

## 최종 검증

- 모든 task가 수락된 뒤 fresh Tester(`mode: final`)가 `npm test`를 실행합니다(parallel 묶음과 serial 묶음 모두).
- 계약과 회귀 테스트: `tui-app.test.mjs`, `tui-custom-preset.test.mjs`, `tui-setup.test.mjs`, `tui-render.test.mjs`, `tui-app-pty.test.mjs`, `capability-surfaces.test.mjs`
- check 스크립트: `npm run check:manifest`, `npm run check:role-policy`(영향 없음 예상, 비용이 낮아 실행)
- 여러 task가 같이 고치는 파일(재확인 대상): `tests/node/tui-app.test.mjs`(T1, T2), `tests/node/tui-setup.test.mjs`(T2, T3)
- PTY는 darwin과 `expect`가 있어야 실행됩니다. skip되면 기준 10의 실제 키 검증 증거가 없다는 점을 보고합니다.
- **최종 Reviewer (1회, 전체 변경):** 공유 `menu` 계약이 바뀌므로 위험도 낮음–중간으로 둡니다. 검토 범위:
  - `interface.mjs` 계약이 기존 호출부에 주는 영향
  - `diagram.mjs`의 형태 선택과 테두리 조건이 design 4·5절 식과 맞는지
  - flow 경로와 강조 셀의 일치(P5, P8)
  - setup hint와 이웃 규칙
  - 목업 일치
  - 새 style role이 없는지

## 의존 관계, 위험, 보류

- 순서는 T1 → T2 → T3입니다. T2는 코드상 T1과 독립이지만 같은 테스트 파일을 고치므로 순서대로 진행합니다.
- 위험
  - flow 테스트 재작성 범위가 큽니다(design 14).
  - selected 셀 비교 테스트가 cell/code point 변환을 잘못하면 거짓 통과할 수 있습니다.
  - 홀수 `bw`에서 drop 열이 한 칸 치우칩니다(design이 허용).
  - 80x24에서 notice가 2줄 이상이면 compact로 바뀝니다(현재와 같은 성질).
- 보류 항목은 없습니다.

## 가정

- `terminal()` 헬퍼의 이벤트는 `{name}` 객체이고 viewport는 120x40입니다(`tui-app.test.mjs:604` 근거). Implementer가 확인합니다.
- 사용자 지정 role 이름이 14셀 이상이면 P1과 P2에 따라 compact로 바뀝니다. 실제 role 이름은 최대 11셀이라 일어나지 않습니다.

## 진행 기록

(Orchestrator가 task 수락과 커밋마다 기록합니다.)

| Task | 커밋 | Implementer | Tester | 결과 |
|---|---|---|---|---|
| T1 | `88d108e7` | `f5491b03` | `4c8c01d7` (task) | 수락. cooperative check intent를 Tester 실행 뒤에 준비했습니다(순서 편차, T2부터 바로잡음). |
| T2 | `240b17c7` | `cb4fd125` | `e543f652` (task) | 수락. 승인된 편차: 카드 폭 규칙을 `w ≥ L'+5`(blocked 포함 선택 라벨 최악값)와 Medium platform 테두리 조건으로 넓혔고, 필요한 w가 cap을 넘을 때만 형태를 낮춥니다. |
| T3 | `46e0bf1c` | `00d36941` | `acf0612c` (task) | 수락. GREEN 310 통과, PTY 실행. |
| T4 | `67b3284b` | `11dfb929` | `680a8068` (task) | 실행 중 추가(사용자 승인). `check:manifest` 통과. |

- 최종 Tester 1차 `d1b9c73d` (HEAD `46e0bf1c`): 실패 14건. manifest 불일치 4건과 `check:manifest` 실패가 있어 T4를 추가했고, 나머지 10건은 sandbox의 `listen EPERM`과 visual-companion 시간 초과였습니다.
- 최종 Tester 2차 `8333276e` (HEAD `67b3284b`): parallel 4174 통과/10 실패/33 skip, serial 277 통과/0 실패/3 skip. PTY 실행. `check:manifest`, `check:role-policy` 통과. 실패 10건은 모두 sandbox 환경 오류였습니다. Orchestrator가 같은 HEAD에서 sandbox 밖으로 해당 테스트 11건을 다시 실행했고 모두 통과했습니다(Orchestrator 관찰이며 Tester 증거가 아님).
- 최종 Reviewer `ee4b8342`: 승인. blocking과 should-fix는 0건이고 low 문서 불일치 2건이 있었습니다.
  - Task 2 blocked Implementer 기대 문자열 errata: `━━━┷━━┓`를 `━┷━━┓`로 고쳤습니다(이 커밋).
  - joint 없는 위 테두리(Scouter, Architect, Planner)의 폭 조건은 구현이 `L'+4`로 design의 `L'+2`보다 2칸 엄격합니다. base의 `cells(label)+6` 규칙을 이어받은 것이고, 고정 역할 이름에서는 표시 차이가 없어 승인된 폭 규칙 편차의 일부로 기록합니다.
