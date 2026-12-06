# TUI 마우스 지원과 `arc watch` 전체 화면·Jump to bottom 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: task마다 새 Implementer, 필요할 때 새 Tester(task 모드), 모든 task 수용 후 Tester final 모드, 그다음 Reviewer 1회)

**Goal:** TUI 메뉴에서 마우스 클릭과 휠을 쓸 수 있게 합니다. `arc watch`는 기본적으로 전체 화면(앱이 스크롤을 소유)으로 동작하고, 위로 스크롤한 동안 `Jump to bottom (click)` 표시를 띄웁니다.

**Architecture:**
- `lib/tui/terminal.mjs`
  - alt screen일 때만 SGR 마우스(`?1000h`+`?1006h`)를 켭니다.
  - 순수 함수 `parseMouse`로 `click`/`wheel` 이벤트를 만듭니다.
- `renderScreen`은 화면 줄 → 원본 행 hit map(`rowAt`)을 돌려주고, `interface.mjs`가 이를 써서 클릭을 처리합니다. `renderBody` 메뉴는 `rowActions`(body 행 → action index)를 함께 돌려줍니다(설계 D3).
- watch
  - 신규 순수 모듈 `lib/watch/viewport.mjs`가 버퍼·스크롤·프레임·pill hit-test·키 해석을 맡습니다.
  - `lib/watch/index.mjs`는 전체 화면과 inline을 분기하고 출력·수명주기만 담당합니다.

**Tech Stack:** Node ≥22 ESM, `node:test`, 가짜 TTY(EventEmitter) 테스트와 PTY 테스트, 생성 스크립트 `scripts/update-manifest.mjs`

**Spec(설계):** `docs/superpowers/specs/2026-12-06-tui-mouse-watch-fullscreen-design.md`(사용자 승인 2026-12-06, D3·D4 반영, SHA-256 `ae48dad5ef13ba470c031f56d36c75a1801d73278e857a15065d439bf356d7b7`)

## 실행 환경과 기준

- 저장소 `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/tui-mouse-watch-fullscreen`(현재 checkout에서 생성), 기준 HEAD `9dcdde994fce0d85a969cfabb1b6c6821af70fc0`
- Implementer는 codex bridge로 실행되며 task마다 새로 배정합니다. `allowedPaths`는 각 task의 **Files** 목록을 그대로 씁니다(워크트리 상대 경로).
- 커밋은 Orchestrator가 task를 수용한 뒤 task당 하나만 만듭니다. 형식은 `type(scope): 한국어 설명`입니다.

## Global Constraints

- 터미널 모드 문자열(정확한 값)
  - 마우스 on `\x1b[?1000h\x1b[?1006h`, off `\x1b[?1000l\x1b[?1006l`
  - 1002/1003은 쓰지 않습니다(J1).
  - 마우스는 alt screen을 쓸 때만 켭니다. `TERM=dumb`에서는 켜지 않습니다.
- 휠 한 칸은 page·watch에서 3줄이고, menu·checklist·text에서는 ↑/↓ 한 번과 같습니다. ↑/↓는 1줄, PgUp/PgDn은 1페이지, Home/End는 끝까지입니다(J3, J4).
- watch 보관 한도는 원본 이벤트 5000개입니다. 더 오래된 이벤트는 화면에서도, 종료 시 재출력에서도 빠집니다(J7).
- pill 문구는 정확히 `Jump to bottom (click)`이고 설계 그림의 `[ ↓ Jump to bottom (click) ]` 형태를 따릅니다. status block 바로 위 줄에, 스크롤 offset > 0인 동안 항상 표시합니다. 새 이벤트 개수는 붙이지 않습니다(J5).
- 다음은 바꾸지 않습니다.
  - `--json` 출력 바이트
  - `--inline`, 비 TTY, `TERM=dumb` 경로의 출력 바이트(기존과 동일)
  - watch 정규화(`normalize-*`)·렌더(`lib/watch/render.mjs`)·감시(`watcher.mjs`) 로직
  - `lib/watch/menu.mjs`, `lib/watch/worktree-menu.mjs`, `lib/tui/app.mjs`, `mode.mjs`, `diagram.mjs`
  - `lib/installer/manifest.mjs`, `lib/release/artifact.mjs`
  - `custom-preset.mjs`, `setup.mjs`의 키보드 동작과 화면 출력(추가되는 `rowActions` 필드 외)
- `lib/`를 고치는 task는 끝에 `node scripts/update-manifest.mjs`로 `MANIFEST.sha256`을 다시 만들고, `npm run check:manifest`로 확인합니다. `docs/`는 manifest 대상이 아닙니다.
- 기존 테스트 이름은 바꾸지 않습니다. 새 테스트만 추가합니다. `tests/installer-parity.json`은 legacy 테스트 매핑만 고정하므로 새 테스트 등록이 필요 없습니다(Orchestrator 확인).
- 전체 회귀(`npm test`)는 task 검사에서 돌리지 않습니다. final Tester 전에 Orchestrator가 사용자에게 전체 회귀 여부를 묻습니다.

## Review Focus

1. **청크 경계에서 잘린 마우스 시퀀스** — `\x1b[<0;1`과 `2;3M`이 두 청크로 나뉘거나 `\x1b[<`에서 입력이 멈춘 경우. 텍스트나 escape로 새지 않고, 합쳐지면 click 하나가 되며, 멈춘 잔여 시퀀스는 35ms 뒤 escape 이벤트 없이 버립니다. 담당: T1
2. **화면 줄 수가 터미널 행 수와 같을 때 클릭 좌표** — 프레임이 `rows`줄이라 끝 개행으로 스크롤이 1줄 밀리는 경우에도 클릭한 줄과 실행된 항목이 일치합니다. 담당: T2(`originRow`)
3. **스크롤한 상태에서 새 이벤트, 5000개 초과, 리사이즈** — 맨 위 줄 유지, 앞부분이 잘리면 offset clamp, 리사이즈 뒤에도 같은 맨 위 이벤트. 담당: T3
4. **watch 종료 경로별 터미널 복원** — Ctrl-C, SIGINT/SIGTERM/SIGHUP, abort, EPIPE, 시작 실패 모두에서 마우스 off, `\x1b[?25h`, `\x1b[?1049l`, 기록 재출력이 정확히 한 번, raw mode는 `[true,false]`. 담당: T4
5. **ESC가 앞선 Ctrl-C와 알 수 없는 키** — `\x1b\x03`, `\x1b[2~`, Option 조합 등에서 Ctrl-C는 항상 종료하고 알 수 없는 시퀀스는 텍스트로 나오지 않습니다. 담당: T3(`decodeWatchInput`), T4
6. **`renderBody` 메뉴 클릭 매핑** — 여러 줄 항목·페이저·offset 스크롤이 있는 custom preset/setup 화면과 setup 도식 카드 열 범위에서 클릭한 위치가 해당 action으로 실행됩니다. 담당: T2

---

## 파일 및 계약 변경 표기

| 파일 | 변경 | task |
|---|---|---|
| `lib/tui/terminal.mjs` | 변경: 마우스 on/off, `parseMouse`·`MOUSE_ON`·`MOUSE_OFF` export, `click`/`wheel` 이벤트, unknown CSI 정규식에 `<=>` 추가, 이벤트 계약 주석 갱신(T1). draw 결과에 `rowAt` 통과와 `originRow` 추가(T2) | T1, T2 |
| `lib/tui/render.mjs` | 변경: `renderScreen` 반환에 `rowAt` 추가(계약 확장) | T2 |
| `lib/tui/interface.mjs` | 변경: menu·text·page의 click/wheel 처리, `renderBody`의 `rowActions` 사용 | T2 |
| `lib/tui/custom-preset.mjs` | 변경: 모든 `renderBody`(모델·effort 메뉴와 pager, 플랫폼 선택, role editor)가 `rowActions` 반환 | T2 |
| `lib/tui/setup.mjs` | 변경: 도식 화면 `renderBody`가 `rowActions`(열 범위 포함, D4) 반환 | T2 |
| `lib/watch/viewport.mjs` | 신규 | T3 |
| `lib/watch/args.mjs` | 변경: `--inline` | T4 |
| `lib/watch/index.mjs` | 변경: 전체 화면/inline 분기, help, brief keys | T4 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | T5 |
| `MANIFEST.sha256` | 재생성 | T1–T4 |
| `lib/watch/brief.mjs` | 변경 없음: keys 배열을 index.mjs가 넘깁니다 | – |
| `lib/watch/status-line.mjs` | 변경 없음: `statusBlockLines`를 그대로 프레임 꼬리로 씁니다 | – |
| `README.md:82`, `README-ko.md:80` | 변경 없음: `docs/harness-operation*.md#watch` 링크만 있음 | – |
| `tests/node/tui-package-consumer.test.mjs:24` | 변경 없음: `doesNotMatch(/\x1b\[\?1049h/)`라 마우스 on 추가와 무관 | – |
| `tests/node/watch-import-graph.test.mjs` | 변경 없음: 금지 대상은 `management|installer|safe-fs`뿐이며 새 import 경로는 허용 범위 | – |

---

### Task T1: terminal 마우스 모드와 SGR/X10 파싱

**목표·범위:**
- `createTerminalSession`
  - alt screen(`TERM!=='dumb'`)일 때 시작 출력 끝에 `MOUSE_ON`을 붙입니다. 시작 출력은 `\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l\x1b[?2004h\x1b[?1000h\x1b[?1006h`가 됩니다.
  - dispose 출력은 `\x1b[0m\x1b[?2004l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l`입니다. 마우스 off는 alt일 때만 넣습니다. `\x1b[0m\x1b[?2004l` 접두는 PTY 정규식이 고정하고 있어 그대로 둡니다.
- `export const MOUSE_ON='\x1b[?1000h\x1b[?1006h'`, `export const MOUSE_OFF='\x1b[?1000l\x1b[?1006l'`
- `export function parseMouse(text)` → `{length, event:null|{name:'click',row,col}|{name:'wheel',direction:'up'|'down'}}` | `'pending'` | `null`
  - SGR `\x1b[<b;x;y(M|m)`(J11): `b===0`이고 `M`이면 `click {row:y-1,col:x-1}`, `b===64` wheel up, `b===65` wheel down. release(`m`), motion(32 비트), 그 밖의 버튼·수식키 조합은 소비하고 `event:null`.
  - X10 `\x1b[M`+3문자는 소비하고 버립니다.
  - `\x1b[<`나 `\x1b[M`으로 시작했지만 아직 다 오지 않았으면 `'pending'`.
  - 마우스 시퀀스가 아니면 `null`.
- `parse()`
  - escape 분기에서 `parseMouse`를 arrow 다음, unknown 정규식보다 먼저 호출합니다.
  - `'pending'`이면 35ms 타이머를 겁니다. 만료되면 pending을 비우되 **escape 이벤트를 내지 않습니다**.
  - 이벤트는 `deliver('click',{row,col})`, `deliver('wheel',{direction})`. busy 중에는 기존대로 모두 버려집니다.
- unknown CSI 정규식을 `/^\x1b\[[0-9;?<=>]*[ -/]*[@-~]/`로 바꿉니다.
- 이벤트 계약 주석에 `click (row,col 0-based screen)`, `wheel (direction)`을 추가합니다.

**Files (allowedPaths):** `lib/tui/terminal.mjs`, `tests/node/tui-terminal.test.mjs`, `tests/node/tui-terminal-pty.test.mjs`, `MANIFEST.sha256`

**선행:** 없음

**고정 소비자(갱신 필요):** `tests/node/tui-terminal.test.mjs:7`, `:11`, `:20`, `:251`(시작·dispose 이스케이프 정확 비교). `:15`, `:16`(TERM=dumb)은 바뀌지 않아야 합니다. `tests/node/tui-terminal-pty.test.mjs:11` 정규식 `\x1b\[0m\x1b\[\?2004l`은 위 순서라면 그대로 통과합니다.

**단계(TDD):**
- [ ] RED: `tui-terminal.test.mjs`에 아래 테스트를 추가하고 기존 기대값 4곳을 갱신합니다.
  - `SGR left press becomes a 0-based click`: `\x1b[<0;5;3M` → `{name:'click',row:2,col:4}`
  - `SGR wheel becomes wheel events`: `\x1b[<64;1;1M` → up, `\x1b[<65;1;1M` → down
  - `SGR release, motion and other buttons are consumed silently`: `\x1b[<0;5;3m`, `\x1b[<32;5;3M`, `\x1b[<2;5;3M`, `\x1b[<8;5;3M` 뒤 `a` → 다음 이벤트 `text 'a'`
  - `X10 mouse bytes are consumed`: `\x1b[M !!a` → `text 'a'`
  - `a mouse sequence split across chunks yields one click`: `\x1b[<0;1` + `2;3M`
  - `an unfinished mouse prefix is dropped without escape`: `\x1b[<0;1` 후 40ms 뒤 `a` → `text 'a'`, escape 없음
  - `private CSI parameters do not leak as text`: `\x1b[>0c`, `\x1b[=1u`
  - `TERM=dumb never enables mouse`: 시작·dispose 출력에 `1000`/`1006` 없음
  - `parseMouse` 단위 assert: 위 값들, `parseMouse('\x1b[<0;1')==='pending'`, `parseMouse('\x1b[A')===null`
- [ ] PTY: `tui-terminal-pty.test.mjs`에 `mouse modes are enabled in alt screen and restored on exit` 추가. 출력에 `\x1b[?1000h\x1b[?1006h`와 `\x1b[?1000l\x1b[?1006l`가 있어야 합니다. 하네스가 PTY 입력 주입을 지원하면 SGR 바이트가 텍스트로 echo되지 않는지도 확인합니다.
- [ ] 실패 확인: `node --test tests/node/tui-terminal.test.mjs tests/node/tui-terminal-pty.test.mjs`
- [ ] 구현 후 같은 명령 PASS 확인
- [ ] `node scripts/update-manifest.mjs` 실행, `npm run check:manifest` PASS 확인
- [ ] 커밋(Orchestrator): `feat(tui): alt screen에서 SGR 마우스를 켜고 click·wheel 이벤트로 해석`

**수락 기준:** 위 테스트 통과, 기존 `tui-terminal`·`tui-terminal-pty` 테스트 모두 통과, manifest check 통과. TERM=dumb 출력 바이트 불변.

**필수 검사(Tester task 모드):** `node --test tests/node/tui-terminal.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-package-consumer.test.mjs`, `npm run check:manifest`. 이유: tui-terminal 직접 대상, tui-terminal-pty 실제 PTY 모드 on/off, tui-app-pty 세션 시작 바이트 소비자, tui-package-consumer 설치 소비자 이스케이프 검사.

---

### Task T2: render hit map, `renderBody` 행 매핑, interface 클릭·휠

**목표·범위:**
- `renderScreen` 반환을 `{text, selectionEnabled, styles, rowAt}`로 넓힙니다.
  - `rowAt: Array<number|null>`, 길이는 보이는 줄 수와 같습니다.
  - 값은 호출자가 넘긴 `screen.rows`의 원본 index입니다(renderScreen이 끼워 넣는 spacer 행 이전 기준).
  - heading, spacer, position, notice, footer(hint 포함, J12), fit이 잘린(`complete:false`) 행은 `null`입니다.
- `terminal.mjs` draw 반환에 `originRow`를 추가합니다. 값은 프레임 0번 줄의 화면 행 `Math.min(0, rows - 1 - lines.length)`(`rows = output.rows ?? 24`). render/repaint 결과로 `rowAt`과 `originRow`가 전달됩니다.
- `renderBody` 계약 확장(설계 D3·D4): 반환 객체에 선택 필드 `rowActions: Array<number|null|Array<{from:number,to:number,action:number}>>`(길이 = `body.rows.length`)를 둡니다.
  - 숫자: 그 body 행 어디를 클릭해도 실행할 menu action index(`rows` index, backRow면 `rows.length`가 Back). 여러 줄로 감싼 항목은 모든 줄이 같은 action을 가집니다.
  - 배열(D4): 한 줄에 여러 action이 놓인 행. `from`/`to`는 body 행 텍스트 기준 셀 열 범위(반열림 `[from,to)`, `rowSpans`와 같은 좌표계)이며, 클릭 열이 어느 범위에도 들지 않으면 무시합니다.
  - `null`: 정보·여백·연결선 등 클릭 대상이 아닌 행.
  - `lib/tui/custom-preset.mjs`: 모델 메뉴(`renderModelMenu`, offset·starts/lengths 반영), effort 메뉴(`renderEffortMenu`), 두 메뉴가 쓰는 `detailPager().render`, 플랫폼 선택(`selectPlatform`), role editor(`renderBody` at :219)가 모두 `rowActions`를 반환합니다.
  - `lib/tui/setup.mjs`: 도식 화면 `renderBody`(:190)가 `rowActions`를 반환합니다. 한 줄이 한 action인 행은 숫자로, 도식 카드처럼 한 줄에 여러 action이 놓이는 행은 각 카드의 셀 열 범위 배열로 매핑합니다(D4). 카드 사이 연결선·여백은 어느 범위에도 넣지 않습니다.
  - 키보드 동작과 화면 텍스트·스타일은 바뀌지 않습니다.
- `interface.mjs`
  - 공통: 프레임 줄 `line = e.row - (rendered.originRow ?? 0)`, 원본 행 `index = rendered.rowAt?.[line]`. `rowAt`이 없는 가짜 세션 결과(기존 테스트)에서는 클릭을 무시합니다.
  - menu(`renderBody` 없음): `information.length ≤ index < information.length + visible.length`이면 선택값을 `offset + index - information.length`로 바꾸고 Enter와 같은 값을 반환합니다(backRow면 `null`). J2. 체크리스트는 menu 반환값으로 토글하므로 "클릭 = 토글"이 됩니다. 정보 행 클릭은 무시합니다.
  - menu(`renderBody` 있음): `value = body.rowActions?.[index]`. 숫자이면 그 action, 배열이면 `textCol = e.col - 2`(renderScreen이 각 행 앞에 붙이는 2셀 접두 `> `/`  ` 제외)가 `[from,to)`에 드는 항목의 action을 선택하고 Enter와 같은 값을 반환합니다(Back이면 `null`). `rowActions`가 없거나, 값이 `null`이거나, 맞는 범위가 없으면 무시합니다.
  - 휠: `e.name`을 `'up'`/`'down'`으로 바꿔 기존 ↑/↓ 분기(onVertical 포함)로 보냅니다.
  - text: rows index 2(Save)·3(Back) 클릭은 `selected`만 바꾸고 실행하지 않습니다. 다른 행 클릭 무시. 휠은 ↑/↓.
  - page: 휠은 `offset ± 3`, `[0,last]`로 clamp. 클릭 무시.
  - busy: 세션이 busy 중 입력을 버리므로 추가 처리 없음(J2). 테스트로 고정합니다.

**Files (allowedPaths):** `lib/tui/render.mjs`, `lib/tui/terminal.mjs`, `lib/tui/interface.mjs`, `lib/tui/custom-preset.mjs`, `lib/tui/setup.mjs`, `tests/node/tui-render.test.mjs`, `tests/node/tui-app.test.mjs`, `tests/node/tui-terminal.test.mjs`, `tests/node/tui-custom-preset.test.mjs`, `tests/node/tui-setup.test.mjs`, `MANIFEST.sha256`

**선행:** T1(`click`/`wheel` 이벤트)

**고정 소비자:** `tui-render.test.mjs`는 `renderScreen` 반환 전체를 deepEqual하지 않습니다(Orchestrator 확인). `tui-app`, `tui-action-rows`, `tui-setup`, `tui-custom-preset`의 가짜 세션은 `rowAt` 없는 결과를 돌려주므로, 클릭 무시 경로가 유지되어야 합니다. `renderBody` 반환을 deepEqual하는 기존 단언이 있으면 `rowActions`를 더해 갱신합니다(Implementer가 실패로 확인).

**단계(TDD):**
- [ ] RED `tui-render.test.mjs`
  - `rowAt maps visible lines to original rows across inserted spacers`
  - `rowAt is null for clipped rows`
  - `rowAt length equals visible lines`
- [ ] RED `tui-terminal.test.mjs`: `render result carries rowAt and originRow`(rows=24에서 짧은 프레임 `originRow===0`, 24줄 프레임 `-1`)
- [ ] RED `tui-app.test.mjs`
  - `clicking a menu row selects and returns it`
  - `clicking Back returns null`
  - `clicking an info row or the hint does nothing`
  - `wheel moves menu selection like arrows (wraps)`
  - `checklist click toggles via menu return`(`hint:'checklist'`, backRow)
  - `text click selects Save/Back without returning`
  - `page wheel scrolls by 3 and clamps`
  - `mouse input during busy is discarded`
  - `click on a scrolled menu maps through offset`
  - `fake session without rowAt ignores clicks`
  - `renderBody rowActions route clicks; null rows and missing rowActions are ignored`
  - `renderBody column ranges pick the action under the clicked column; gaps are ignored`(접두 2셀 보정 포함)
- [ ] RED `tui-custom-preset.test.mjs`
  - `model menu rowActions map wrapped and scrolled rows to their model`
  - `effort menu and pager rowActions match visible rows`
  - `platform selection and role editor rowActions include Back/confirm rows`
- [ ] RED `tui-setup.test.mjs`: `diagram screen rowActions map single-action rows and card column ranges`(카드 범위가 화면 텍스트의 카드 위치와 일치, 연결선·여백은 범위 밖)
- [ ] 실패 확인 → 구현 → PASS: `node --test tests/node/tui-render.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-app.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/tui-setup.test.mjs`
- [ ] manifest 재생성, check
- [ ] 커밋: `feat(tui): 메뉴·체크리스트·텍스트·페이지·renderBody 화면에서 마우스 클릭과 휠 처리`

**수락 기준:** J2·J3·J4(page)·J12와 D3·D4를 지키는 위 테스트 통과. 기존 TUI 테스트 모두 통과, 키보드 동작·화면 바이트 불변. `lib/watch/menu.mjs`, `worktree-menu.mjs`는 변경 없이 클릭을 상속(`watch-worktree-menu`로 회귀 확인).

**필수 검사(Tester task 모드):** `node --test tests/node/tui-render.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-app.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-action-rows.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/watch-worktree-menu.test.mjs`, `npm run check:manifest`. 이유: action-rows·setup·custom-preset은 interface 소비자이자 이번 변경 대상, watch-worktree-menu는 watch 선택 화면 상속.

---

### Task T3: watch viewport 모듈

**목표·범위:** 신규 `lib/watch/viewport.mjs`. 순수 모듈이며 I/O가 없습니다. import는 `../tui/terminal.mjs`의 `parseMouse`뿐입니다.

- `export const VIEWPORT_LIMIT = 5000`
- `export function createWatchViewport({renderItem, limit = VIEWPORT_LIMIT})`, `renderItem(item, width) => string[]`
  - `push(items)`(item `{kind:'brief'|'event', ...}`): 원본 보관, `event` 수가 `limit` 초과 시 가장 오래된 event부터 버림. offset 0이면 맨 아래 추적, offset > 0이면 새로 생긴 줄 수만큼 offset을 늘려 맨 위 줄 고정(J6), 이후 max로 clamp.
  - `layout({width, bodyRows})`: 폭이 바뀌면 모든 item 재줄바꿈(J7). 스크롤 상태에서는 맨 위 item의 첫 줄이 다시 맨 위에 오도록 offset 재계산.
  - `scroll(delta)`(양수 = 아래), `page(direction)`, `home()`, `end()`, `clear()`(J9: 모든 item 삭제, offset 0)
  - `frame(statusLines, {columns, rows, color}) => {lines, pill}`: `lines.length === rows`, 본문 `rows - statusLines.length`줄 뒤 status. offset > 0이면 본문 마지막 줄을 pill 줄 `[ ↓ Jump to bottom (click) ]`(가운데 정렬, color면 강조, 아니면 이스케이프 0개)로 바꿈. `pill = {row, from, to}` 또는 `null`.
  - `hitPill(row, col)`: 마지막 `frame`의 pill 범위로 판정.
  - `history()`: 보관 item 전체를 현재 폭으로 그린 줄(status·pill 제외, J8).
  - `atBottom()`
- `export function decodeWatchInput(text) => {events, rest}`
  - `\x03` → `interrupt`, `\x0c` → `clear`, `\x1b[A`/`\x1bOA` → `up`, `\x1b[B`/`\x1bOB` → `down`, `\x1b[5~` → `pageup`, `\x1b[6~` → `pagedown`, `\x1b[H`/`\x1bOH`/`\x1b[1~`/`\x1b[7~` → `home`, `\x1b[F`/`\x1bOF`/`\x1b[4~`/`\x1b[8~` → `end`
  - 마우스는 `parseMouse` 결과 사용. 완성되지 않은 escape 접두나 `'pending'` 마우스는 `rest`로 반환.
  - 그 밖의 문자와 알 수 없는 시퀀스는 소비하고 버림. `\x1b` 뒤 알 수 없는 문자면 `\x1b`만 버리고 계속 해석하므로 `\x1b\x03`도 `interrupt`.

**Files (allowedPaths):** `lib/watch/viewport.mjs`, `tests/node/watch-viewport.test.mjs`(신규), `MANIFEST.sha256`

**선행:** T1(`parseMouse`), T2(`MANIFEST.sha256`을 함께 고치므로 순차 진행, 개정 v2).

**단계(TDD):**
- [ ] RED `watch-viewport.test.mjs`
  - `follows new events at the bottom`
  - `scrolled view keeps its top line when events arrive and shows the pill`(pill 줄은 `rows - status.length - 1`)
  - `pill text is exact and has no escapes without color`
  - `end and hitPill return to bottom; hint/status rows are not hits`
  - `wheel 3, arrows 1, page = body rows, home/end extremes clamp`
  - `limit drops oldest events and clamps offset`(limit=3 주입)
  - `layout rewraps at a new width and keeps the top event while scrolled`
  - `clear empties history and offset`
  - `history excludes status and pill and includes brief`
  - `frame always returns exactly rows lines`(이벤트 0개, rows < status+1)
  - `decodeWatchInput maps keys, mouse and Ctrl-C after ESC; keeps partial sequences in rest`
- [ ] RED 확인 → 구현 → PASS: `node --test tests/node/watch-viewport.test.mjs tests/node/watch-import-graph.test.mjs`
- [ ] manifest 재생성, check
- [ ] 커밋: `feat(watch): 전체 화면용 viewport(버퍼·스크롤·pill·키 해석) 추가`

**수락 기준:** J4·J5·J6·J7·J9의 viewport 측 동작이 테스트로 고정되고 통과. import graph 테스트 통과, manifest check 통과.

**필수 검사(Tester task 모드):** `node --test tests/node/watch-viewport.test.mjs tests/node/watch-import-graph.test.mjs`, `npm run check:manifest`.

---

### Task T4: watch 전체 화면 통합(`--inline`, 종료 시 재출력, Ctrl-L, help)

**목표·범위:**
- `args.mjs`: 기본 options에 `inline:false` 추가. 값 없는 플래그. 키 순서 `{tail,verbose,json,width,help,inline}`.
- `index.mjs` `followWatch`
  - `fullscreen = input.isTTY && output.isTTY && !options.json && typeof input.setRawMode==='function' && env.TERM!=='dumb' && !options.inline`(J10). 아니면 기존 경로 그대로(바이트 동일).
  - 시작: raw mode와 `resume`을 기존처럼 켜고 `'\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l'+MOUSE_ON`을 씁니다. `createWatchViewport({renderItem})`: event → `renderHuman(event,{width,color,verbose,wrap:true}).split('\n')`, brief → `renderBrief(header.brief,{version,keys,width,color})`.
  - 줄바꿈 폭 `bodyWidth = Math.min(options.width ?? columns, columns - 1)`(마지막 열 autowrap 회피).
  - `write(events, leadingLines)`: fullscreen이면 `viewport.push` 후 dirty 표시.
  - draw: `'\x1b[?2026h\x1b[H' + frame.lines.map(l=>'\x1b[2K'+l).join('\r\n') + '\x1b[?2026l'`(끝 개행 없음, J13). 시점: 기존 100ms 타이머(dirty 또는 busy 스피너), 입력 처리 직후, resize 직후. status 줄은 `statusBlockLines({...,width: bodyWidth})`.
  - 입력: `onKey`가 `decodeWatchInput(rest + chunk)` 사용. interrupt → `stop()`, clear → `viewport.clear()` 후 다시 그림(J9), up/down → `scroll(∓1)`, wheel → `scroll(∓3)`, pageup/pagedown → `page`, home/end, click은 `hitPill`이 참일 때만 `end()`(J12).
  - resize: `viewport.layout({width: bodyWidth, bodyRows})` 후 다시 그림.
  - `stop()`(fullscreen, 모든 경로에서 한 번만): 리스너 해제와 raw mode 해제(기존 순서·예외 처리 유지), `MOUSE_OFF+'\x1b[?25h\x1b[?1049l'` 출력, `history()`가 비어 있지 않으면 `lines.join('\n')+'\n'`를 메인 버퍼에 출력(J8). inline `eraseBlock`은 호출하지 않음.
  - brief keys: fullscreen `['Ctrl-C stop','Ctrl-L clear','↑↓ PgUp PgDn scroll','End bottom']`, inline `['Ctrl-C stop','Ctrl-L clear']`, keys 미사용 경로 기존 `['Ctrl-C stop']`.
- `WATCH_HELP`
  - Output 절 `--width` 다음 줄: `  --inline            Print events into the terminal scrollback instead of the full-screen view`
  - 마지막 줄 바로 앞 문단(마지막 줄은 `watch-cli.test.mjs:133`이 고정): `In a TTY, watch opens a full-screen view. Scroll with the mouse wheel, ↑/↓, PgUp/PgDn, Home and End. While scrolled up the view stays in place and "Jump to bottom (click)" appears above the status block; click it or press End to follow new events again. Up to 5000 recent events are kept and printed to the terminal on exit. To select text, hold Shift (Option in iTerm2) while dragging. --inline, --json, piped output and TERM=dumb keep the scrolling output.`

**Files (allowedPaths):** `lib/watch/args.mjs`, `lib/watch/index.mjs`, `tests/node/watch-cli.test.mjs`, `tests/node/watch-brief.test.mjs`, `MANIFEST.sha256`

**선행:** T3(viewport), T1(`MOUSE_ON`/`MOUSE_OFF`)

**고정 소비자(갱신 필요):**
- `watch-cli.test.mjs:110`: `parseWatchArgs([])` 기본 options deepEqual에 `inline:false` 추가.
- input·output 모두 TTY이고 inline 바이트를 단언하는 테스트(`:168–189`, `:644–660` 등)에는 `--inline`을 붙여 inline 커버리지 유지.
- `:661`, `:670`(raw mode 복원)은 그대로 두어 fullscreen 경로도 검증. 필요하면 inline 경우를 반복문으로 추가.
- `menuTerminal`(`:731–752`)은 `\x1b[?2026h`로 시작하는 쓰기마다 키를 주입하므로, fullscreen 프레임 때문에 runWatch→followWatch 테스트에서 키가 추가 주입되는지 확인.
- `:133`: help 마지막 줄 유지.

**단계(TDD):**
- [ ] RED `watch-cli.test.mjs`
  - `--inline is a flag and rejects values`
  - `TTY watch opens full screen with mouse and restores on Ctrl-C`
  - `every stop path restores the full-screen terminal exactly once`(SIGINT/SIGTERM/SIGHUP/abort/EPIPE)
  - `scrolling up shows the pill and keeps the view while events arrive; clicking the pill or End returns to bottom`
  - `wheel, PgUp/PgDn and Home move the view`
  - `Ctrl-L clears kept history so it is not reprinted`
  - `resize rewraps to the new width`
  - `--width applies as the wrap width in full screen`
  - `--inline, --json, non-TTY and TERM=dumb keep previous bytes`
  - `help documents --inline, keys and Shift/Option selection`
  - `full-screen brief lists scroll keys`
- [ ] RED `watch-brief.test.mjs`: `four keys render within width`(80·40열). `brief.mjs`는 바꾸지 않습니다. 기존 줄바꿈 규칙이 감당하지 못하면 Orchestrator에 보고합니다.
- [ ] RED 확인 → 구현 → PASS: `node --test tests/node/watch-cli.test.mjs tests/node/watch-brief.test.mjs tests/node/watch-viewport.test.mjs tests/node/watch-status-line.test.mjs`
- [ ] manifest 재생성, check
- [ ] 커밋: `feat(watch): 기본 전체 화면과 Jump to bottom, --inline 옵션 추가`

**수락 기준:** 설계 §2 항목(자동 추적, pill, End·클릭, 키, Ctrl-L, 리사이즈, 종료 시 재출력, inline/json/non-TTY/dumb 동일 출력)이 테스트로 고정되고 통과. `--json` 바이트 불변. 모든 종료 경로에서 터미널 복원.

**필수 검사(Tester task 모드):** `node --test tests/node/watch-cli.test.mjs tests/node/watch-brief.test.mjs tests/node/watch-viewport.test.mjs tests/node/watch-status-line.test.mjs tests/node/watch-worktree-menu.test.mjs tests/node/watch-import-graph.test.mjs tests/node/watch-render.test.mjs`, `npm run check:manifest`.

---

### Task T5: 운영 문서

**목표·범위:** `docs/harness-operation.md`의 `### Watch` 절과 `docs/harness-operation-ko.md`의 같은 절.
- Display 행에 전체 화면 기본, Jump to bottom 표시와 클릭·End, 종료 시 재출력(최근 5000개), Ctrl-L 기록 삭제, `--inline`/`--json`/비 TTY/`TERM=dumb`는 기존 방식이라는 내용.
- `Keys` 행: 휠·↑/↓·PgUp/PgDn·Home·End·Ctrl-C·Ctrl-L
- TUI 메뉴 클릭(선택+실행, 체크리스트 토글)과 휠.
- 텍스트 선택 안내(Shift, iTerm2는 Option, J14).
- 예시 박스의 Keys 줄을 fullscreen keys로 갱신하고 박스 폭을 맞춤.
- 두 언어 문서 내용 일치. README는 변경 없음.

**Files (allowedPaths):** `docs/harness-operation.md`, `docs/harness-operation-ko.md`

**선행:** T4

**단계:**
- [ ] 문서 수정
- [ ] 커밋: `docs(watch): 전체 화면·마우스·Jump to bottom 사용법 문서화`

**수락 기준:** 두 문서가 T4의 help·키·동작과 일치하고 두 언어 내용이 같습니다.

**필수 검사:** 테스트 코드 변경이 없어 Tester task 검사는 없습니다. Orchestrator가 diff로 help·문서 일치를 확인합니다.

---

### Task T6: watch 경로의 TUI 의존 제거(개정 v3)

**배경:** final 전체 회귀에서 `tests/node/terminal.test.mjs`의 `watch path does not import tui, safe-fs or installer`가 실패했습니다. watch 경로는 `/tui|safe-fs|installer/` 모듈을 불러오지 않아야 합니다. 그런데 `lib/watch/viewport.mjs`(T3)와 `lib/watch/index.mjs`(T4)가 `../tui/terminal.mjs`를 import합니다.

**목표·범위:**
- `MOUSE_ON`·`MOUSE_OFF`·`parseMouse`를 새 공유 모듈 `lib/terminal/mouse.mjs`로 옮깁니다. `lib/color/palette.mjs`와 같은 방식입니다.
- `lib/tui/terminal.mjs`는 세 이름을 공유 모듈에서 import해 사용하고, 같은 이름으로 re-export합니다. 기존 소비자와 테스트의 import 경로는 그대로 유지합니다.
- `lib/watch/viewport.mjs`와 `lib/watch/index.mjs`는 공유 모듈을 직접 import합니다.
- 동작과 바이트 출력은 바뀌지 않습니다.
- 공유 모듈은 `tui`·`safe-fs`·`installer` 경로를 import하지 않습니다.

**Files (allowedPaths):** `lib/terminal/mouse.mjs`(신규), `lib/tui/terminal.mjs`, `lib/watch/viewport.mjs`, `lib/watch/index.mjs`, `MANIFEST.sha256`. 필요하면 `tests/node/watch-import-graph.test.mjs` 또는 `tests/node/tui-terminal.test.mjs`도 수정할 수 있으며, 수정 범위는 import 경로와 격리 단언 추가로 제한합니다.

**선행:** T5

**단계:**
- [ ] RED: `node --test tests/node/terminal.test.mjs` 실패 확인(현 상태)
- [ ] 이동·re-export·import 변경, MANIFEST 재생성
- [ ] GREEN: 관련 테스트와 manifest 검사 통과
- [ ] 커밋: `fix(watch): 마우스 파서를 공유 모듈로 옮겨 watch 경로의 TUI 의존 제거`

**수락 기준:**
- `tests/node/terminal.test.mjs`가 전부 통과합니다.
- T1·T3·T4 관련 테스트가 그대로 통과합니다.
- `lib/tui/terminal.mjs`의 export 목록이 바뀌지 않습니다.
- watch 경로에서 `lib/tui/` 모듈이 로드되지 않습니다.

**필수 검사:** `node --test tests/node/terminal.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/watch-viewport.test.mjs tests/node/watch-cli.test.mjs tests/node/watch-import-graph.test.mjs`, `npm run check:manifest`.

---

### Task T7: 최종 Reviewer 결함 F1–F3 수정(개정 v4)

**배경:** 최종 Reviewer가 "changes requested"로 판정했습니다. Orchestrator가 코드에서 세 결함을 확인했고, 사용자가 세 건 모두 수정하기로 결정했습니다.

**목표·범위:**
- **F1 (high, `lib/tui/terminal.mjs` `draw`)**
  - 현재: `originRow`를 현재 프레임 줄 수만으로 계산합니다. 하지만 실제 화면 밀림은 출력한 개행 수 `max(lastLines, lines.length)`가 `rows` 이상일 때 1행 생깁니다. 그래서 화면 높이를 꽉 채운 프레임 다음에 짧은 프레임을 그리면, 클릭이 한 줄 위 항목을 실행합니다.
  - 수정: `lastLines`를 갱신하기 전에 `originRow`를 `max(lastLines, lines.length) >= rows ? -1 : 0`으로 계산합니다. 같은 프레임이라 일찍 반환하는 경로(`repaint`)에서는 마지막으로 계산한 origin을 반환합니다. 렌더링 바이트는 바꾸지 않습니다.
- **F2 (medium, `lib/watch/viewport.mjs` `layout`)**
  - 현재: 폭이 같고 `bodyRows`만 바뀌어도(busy 전환, 행 수만 바뀌는 리사이즈) 맨 위 줄을 항목 경계로 맞춥니다. 그래서 스크롤 위치가 튑니다.
  - 수정: 폭이 같으면 다시 렌더링하지 않고 맨 위 줄 index를 그대로 유지합니다(J6). 폭이 바뀐 경우에만 기존처럼 항목 경계로 맞춥니다.
- **F3 (medium, `lib/watch/viewport.mjs` `frame`)**
  - 현재: 본문 폭이 45 미만이면 줄바꿈이 꺼지거나, pill이 화면보다 넓어질 때 줄이 넘쳐 전체 화면 프레임이 무너집니다.
  - 수정: `frame()`이 본문, pill, status의 각 줄을 표시 폭 `columns-1` 이하로 자릅니다. ANSI SGR 색상 코드는 보존하고, 잘린 줄은 색상 reset으로 끝냅니다. `lib/watch/status-line.mjs`의 `clipLine` 방식을 참고합니다. `hitPill`은 잘린 pill 범위 기준으로 판정합니다.
- inline/json/비 TTY/dumb 출력 바이트는 바꾸지 않습니다. watch 스트림 경로에 `lib/tui` import를 추가하지 않습니다.

**Files (allowedPaths):** `lib/tui/terminal.mjs`, `lib/watch/viewport.mjs`, 필요한 경우 `lib/watch/index.mjs`·`lib/watch/status-line.mjs`(clip 함수 export만), `tests/node/tui-terminal.test.mjs`, `tests/node/tui-app.test.mjs`, `tests/node/watch-viewport.test.mjs`, `tests/node/watch-cli.test.mjs`, `MANIFEST.sha256`

**선행:** T6

**단계:**
- [ ] RED: F1–F3 재현 테스트
  - F1: `lastLines=rows` 프레임 다음 짧은 프레임에서 `originRow=-1`인지, 그리고 클릭이 올바른 항목을 고르는지
  - F2: 스크롤 중 `bodyRows` 변경 시 맨 위 줄이 유지되는지
  - F3: 40열에서 프레임의 모든 줄이 `columns-1` 이하인지, 줄 수가 `rows`인지, 잘린 pill 클릭이 동작하는지
- [ ] 수정, MANIFEST 재생성
- [ ] GREEN과 관련 회귀
- [ ] 커밋: `fix(tui,watch): 꽉 찬 프레임 뒤 클릭 행 보정, 스크롤 위치 유지, 좁은 화면 줄 자르기`

**수락 기준:**
- F1–F3 재현 테스트가 통과합니다.
- 기존 T1–T6 관련 테스트와 `tests/node/terminal.test.mjs`가 유지됩니다.
- TUI 렌더 바이트와 inline 바이트는 바뀌지 않습니다.

**필수 검사:** `node --test tests/node/terminal.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/tui-app.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-render.test.mjs tests/node/watch-viewport.test.mjs tests/node/watch-cli.test.mjs tests/node/watch-status-line.test.mjs tests/node/watch-import-graph.test.mjs`, `npm run check:manifest`.

---

## 의존 관계

T1 → T2 → T3 → T4 → T5 → T6 → T7 (순차). T2와 T3은 모두 `MANIFEST.sha256`을 재생성하므로 병렬로 진행하지 않습니다(개정 v2). T6은 final 검증 실패를 고치는 후속 task(개정 v3)이고, T7은 최종 Reviewer 결함을 고치는 후속 task(개정 v4)입니다.

## 최종 검증 (모든 task 수용 후)

**합친 관련 테스트(출처 task):**
- T1: `tui-terminal`, `tui-terminal-pty`, `tui-app-pty`, `tui-package-consumer`
- T2: `tui-render`, `tui-app`, `tui-action-rows`, `tui-setup`, `tui-custom-preset`, `watch-worktree-menu`
- T3: `watch-viewport`, `watch-import-graph`
- T4: `watch-cli`, `watch-brief`, `watch-status-line`, `watch-render`

**계약 테스트·검사 스크립트:** `npm run check:manifest`, `tests/node/manifest.test.mjs`, `tests/node/package.test.mjs`, `tests/node/installed-layout-golden.test.mjs`, `tests/node/release-artifact.test.mjs`(MANIFEST·패키지 파일 목록 소비자, 신규 lib 파일 포함).

**재확인이 필요한 task 간 파일 겹침:** `lib/tui/terminal.mjs`(T1, T2), `tests/node/tui-terminal.test.mjs`(T1, T2), `MANIFEST.sha256`(T1–T4, 마지막 값이 최종).

**provisional trigger 판단:** 공유 터미널 세션(모든 TUI 화면)과 watch 기본 동작을 바꾸므로 significant. final Tester(mode: final)는 위 합친 목록과 계약 검사를 실행합니다. 전체 회귀(`npm test`)는 final Tester 배정 전에 Orchestrator가 사용자에게 묻습니다.

**최종 동작 확인:** 실제 터미널(iTerm2/Terminal.app/ghostty)에서의 클릭·휠·Shift 드래그 선택·종료 후 기록 잔존은 자동화 도구가 없어 사용자 수동 확인 항목으로 완료 보고에 남깁니다. 자동 PTY 확인은 T1 PTY 테스트로 대체합니다.

**Reviewer:** 모든 task 수용과 final Tester 완료 뒤 전체 변경에 대해 Reviewer 1회. 집중 영역은 Review Focus 6개 항목, 터미널 모드 복원, inline/json 바이트 보존.

## 작성자 판단

- AJ1: 마우스 파서는 `terminal.mjs`의 순수 export `parseMouse`로 만들어 TUI 세션과 watch가 함께 씁니다.
- AJ2: watch 키 해석 `decodeWatchInput`은 신규 `viewport.mjs`에 둡니다.
- AJ3: 클릭 좌표 보정에 `originRow = min(0, rows-1-lines)`를 씁니다.
- AJ4: fit이 잘린 행은 `rowAt=null`(Enter도 막혀 있으므로 클릭도 같게).
- AJ5: 완성되지 않은 마우스 접두는 35ms 뒤 escape 이벤트 없이 버립니다.
- AJ6: page 모드 휠은 3줄, menu에서는 ↑/↓와 같고 끝에서 순환합니다.
- AJ7: fullscreen 줄바꿈 폭은 `min(--width ?? columns, columns-1)`.
- AJ8: 리사이즈 중 스크롤 상태이면 맨 위 이벤트 첫 줄을 고정합니다.
- AJ9: 입력·resize 직후 즉시 다시 그리고, 새 이벤트와 스피너는 기존 100ms 타이머로 그립니다.
- AJ10: help·brief keys·pill 문구를 계획에 고정했습니다.
- AJ11: Ctrl-L은 brief를 포함해 버퍼 전체를 비웁니다.
- AJ12: MANIFEST는 lib를 고치는 task마다 재생성합니다.
- AJ13: 기존 watch TTY 테스트는 inline 바이트를 단언하는 경우에만 `--inline`을 붙입니다.
- AJ14(Orchestrator, D4 반영): 열 범위는 body 행 텍스트 기준 셀 좌표(`rowSpans`와 동일)로 두고, interface가 renderScreen의 2셀 행 접두를 빼서 비교합니다.

## 열린 결정

없음. (OD1은 사용자 결정 "클릭도 지원"으로 설계 D3에, 도식 열 단위 클릭은 계획 승인 단계 사용자 결정으로 설계 D4에 기록)

## 진행 기록

| Task | 상태 | 커밋 |
|---|---|---|
| T1 | 대기 | – |
| T2 | 대기 | – |
| T3 | 대기 | – |
| T4 | 대기 | – |
| T5 | 대기 | – |

## 개정 이력

| 버전 | 변경 | 분류 | 승인 | 영향 task |
|---|---|---|---|---|
| v1 | 최초 승인 | – | user:plan-approval-2026-12-06 | – |
| v2 | 의존 관계를 T2·T3 병렬에서 T1 → T2 → T3 → T4 → T5 순차로 변경(두 task 모두 `MANIFEST.sha256` 재생성) | contract | user:plan-revision-v2-2026-12-06 | T3 |
| v3 | final 전체 회귀 실패(watch 경로의 TUI import) 수정용 후속 task T6 추가: 마우스 파서를 공유 모듈 `lib/terminal/mouse.mjs`로 이동 | scope | user:plan-revision-v3-2026-12-06 | T6 |
| v4 | 최종 Reviewer 결함 F1(꽉 찬 프레임 뒤 클릭 행 어긋남)·F2(busy 전환 시 스크롤 위치 튐)·F3(좁은 화면 줄 넘침) 수정용 후속 task T7 추가 | scope | user:plan-revision-v4-2026-12-06 | T7 |
