# TUI·`arc watch` 마우스 hover 힌트, watch 스크롤 최적화와 ARC 후속 조치(FU-1·FU-2) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: task마다 새 Implementer와 새 Tester(task 모드)를 배정한다. 모든 task 수용 후 Tester final 모드, 그다음 Reviewer 1회 검토.)

- 작성: Planner (초안), 검토·확정: Orchestrator
- 상태: 승인됨 (사용자, 2026-12-06)

**Goal:**
- TUI(`menu`, `text`)와 `arc watch` 전체 화면에서 마우스 포인터가 클릭할 수 있는 대상 위에 있으면 흐린 배경으로 힌트를 표시한다.
- `arc watch` 전체 화면 스크롤의 버벅임을 줄인다(기준 조건에서 `frame` 평균 7.2ms → 1ms 이하).
- 클릭 동작, 스크롤 위치, `--inline`/`--json` 출력, Shift/Option 드래그 선택은 바뀌지 않는다.
- (FU-1) 시작 기록이 없는 native dispatch를 prepare 결과에 진단(`unobservedNative`, `prior_native_lease_unobserved`)으로 알리고 observe 기록 절차를 문서로 보완한다. 판정은 바꾸지 않는다.
- (FU-2) follow-up task 등록 거부와 검증 독립성 거부의 원인을 메시지로 구분하고 follow-up 순서를 문서화한다. runtime 수락 조건은 바꾸지 않는다.

**Architecture:**
- `lib/terminal/mouse.mjs`: SGR motion → `move {row,col}`, wheel에 좌표. 마지막 task(T7)에서 `?1003`을 켠다.
- `lib/tui/terminal.mjs`: 같은 셀 연속 `move` 버림. `formatLine`이 run의 `hover:true`를 hover 배경으로 출력.
- `lib/tui/render.mjs`: `screen.hover` overlay.
- `lib/tui/interface.mjs`: click과 hover가 같은 resolver를 쓰고, hover가 바뀌면 `repaint`로 그린다.
- `lib/watch/viewport.mjs`: 줄 폭 캐시와 폭 안 줄 통과(P1), pointer와 pill hover.
- `lib/watch/index.mjs`: 입력 다시 그리기를 `setImmediate` 한 번으로 합침(P2), 바뀐 행만 출력(P3), `move` 처리.
- `lib/runtime/role-routing.mjs`·`role-dispatch-policy.mjs`: `unobservedNative`, reason code `prior_native_lease_unobserved`(T8).
- `lib/runtime/verification.mjs`: 원인별 hold 메시지(T9).
- `shared/skill/runtime/*`는 `scripts/update-runtime-assets.mjs`로 만든 바이트 복사본, `shared/skill/references/*-common.md`는 영어 절차 문서.

**Tech Stack:** Node ≥22 ESM, `node:test`, 가짜 TTY/세션 테스트와 PTY 테스트, `scripts/update-manifest.mjs`

**Spec(설계):** `docs/superpowers/specs/2026-12-06-tui-mouse-hover-design.md` (사용자 승인 2026-12-06, U1=흐린 배경, U2=watch 스크롤 최적화 포함, U3=FU-1 비차단 진단+문서, U4=FU-2 원인 메시지+절차 문서, SHA-256 `07b844045c9cc94fe38f222d643230df63242dead0dd6debfb520cc26937e500`). 설계는 이 계획과 함께 커밋한다.

## 실행 환경과 기준

- 저장소 `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/tui-mouse-watch-fullscreen`, 기준 HEAD `5b0153b8`
- Implementer는 task마다 새로 배정한다. `allowedPaths`는 각 task의 **Files** 목록 그대로.
- 커밋은 Orchestrator가 task 수용 후 task당 하나. 형식 `type(scope): 한국어 설명`.
- **task마다 새 Tester(task 모드)가 "필수 검사"를 실행하고 근거를 보고해야 수용한다.** Reviewer는 모든 task 수용과 final Tester 뒤 1회.

## Global Constraints

- 마우스 모드 문자열(정확한 값, T7에서만 변경): on `\x1b[?1000h\x1b[?1003h\x1b[?1006h`, off `\x1b[?1003l\x1b[?1000l\x1b[?1006l`. 켜는 조건은 기존과 같다.
- hover 색: truecolor `48;2;24;40;34`, 256색 `48;5;236`(고정값, `toAnsi256` 미사용), 16색 `100`. `none`이면 힌트 없음. watch pill hover는 `\x1b[100m…\x1b[0m`.
- watch 전체 화면 출력 형식
  - 전체 쓰기(처음, resize, Ctrl-L, 행 수 변화): 기존과 바이트 동일 — `\x1b[?2026h\x1b[H` + 각 행 `\x1b[2K`+내용을 `\r\n`으로 연결 + `\x1b[?2026l`.
  - 부분 쓰기: `\x1b[?2026h` + 바뀐 행마다 `\x1b[{행+1};1H\x1b[2K`+내용 + `\x1b[?2026l`.
  - 바뀐 행이 없으면 쓰지 않는다.
- 바이트 보존: hover 없는 TUI 프레임, `clipFrameLine` 결과(F3), `--json`/`--inline`/비TTY/`TERM=dumb` 출력, 종료 재출력(`history`).
- 동작 불변: 스크롤 위치, 휠 한 칸 3줄, pill 위치와 클릭, 리사이즈 재줄바꿈.
- 의존성 격리: `lib/watch/*`는 `lib/terminal/mouse.mjs`만 쓰고 `lib/tui/*`를 import하지 않는다. `tests/node/terminal.test.mjs`, `tests/node/watch-import-graph.test.mjs`는 수정 없이 통과.
- 바꾸지 않는 것: `lib/tui/setup.mjs`, `lib/tui/custom-preset.mjs`, help 문구, `docs/`, 선행 spec, `createTuiInterface` 반환 키 `['busy','menu','page','text']`(`tui-app.test.mjs:415`).
- `lib/`를 고친 task는 `node scripts/update-manifest.mjs` 후 `npm run check:manifest`.
- `lib/runtime/`을 고친 task는 `node scripts/update-runtime-assets.mjs` → `--check` → `update-manifest` → `check:manifest` 순서. `shared/skill/runtime/*`는 직접 편집하지 않는다.
- T8·T9는 4개 플랫폼 `SKILL.md`, `lib/policy/role-policy.json`, `lib/runtime/acceptance.mjs`, `finalTesterCheckOf`를 바꾸지 않는다. references 추가분은 영어, 기존 rule pin 문장은 수정하지 않는다.
- 전체 회귀(`npm test`)는 task 검사에서 돌리지 않는다. 사용자가 이 워크플로의 전체 회귀를 승인했다(2026-12-06, 계획 질문 답변 "전체 회귀 포함 (추천)"). final 모드 시작 HEAD에서 final Tester가 1회 실행하며, 승인 기록에 따라 기준 커밋에서 baseline Tester가 같은 명령을 먼저 실행한다.
- 시간 기준 벤치마크는 CI 테스트에 넣지 않는다. 수동 검증 명령으로 두고 Tester가 측정값을 보고한다.

## Review Focus

1. 입력 유실: hover 갱신은 `repaint`만. 같은 청크의 `move`+click에서 click 처리. (T3)
2. 이동 이벤트 폭주: session dedupe, resolver 동일 시 skip, 같은 프레임 skip, page `move` 출력 0. (T1, T3, T6)
3. 불변식: hover 위치 = click 위치(같은 resolver). (T3)
4. selected 우선. (T2)
5. 바이트 동일: hover 없음, `none`, watch color off, F3, 전체 쓰기 형식. (T2, T4, T5, T6)
6. 예약 그리기와 종료: `stop` 뒤 예약된 그리기 없음, 종료 출력 순서 1회. (T5)
7. 부분 쓰기 정확성: 바뀐 행만, SGR 누출 없음, 전체 쓰기 조건 누락 없음. (T5)
8. 종료 시 1003 해제. (T7)
9. FU-1 판정 불변: decision과 기존 code 순서 동일, 새 code는 실제 원인((a) 같은 task·role, (b) final 이후 미시작 Reviewer)에만, 미시작 Reviewer를 correction loop로 인정하지 않음. (T8)
10. FU-2 category 불변: `ruleIds`·decision 동일, 메시지만 원인별, 독립성 판정이 `independent()`와 같음. (T9)
11. runtime 복사본 바이트 동일, 고정 문장 보존, 영어 문서와 anchor 유효. (T8, T9)

## 파일 및 계약 변경 표기

| 파일 | 변경 | task |
|---|---|---|
| `lib/terminal/mouse.mjs` | `move`, wheel 좌표(T1). 1003 문자열(T7) | T1, T7 |
| `lib/tui/terminal.mjs` | `move` dedupe·주석(T1). `BASIC.hover`, `formatLine` hover(T2) | T1, T2 |
| `lib/tui/render.mjs` | `screen.hover` overlay(계약 확장) | T2 |
| `lib/tui/interface.mjs` | resolver, hover 상태, `repaint` 경로 | T3 |
| `lib/watch/text-width.mjs` | `graphemeWidth` export 추가(동작 불변) | T4 |
| `lib/watch/viewport.mjs` | 줄 폭 캐시·통과 경로(T4). `point`/`unpoint`, pill hover(T6) | T4, T6 |
| `lib/watch/index.mjs` | 다시 그리기 합치기, 행 비교 출력(T5). `move` 처리(T6) | T5, T6 |
| `MANIFEST.sha256` | 재생성 | T1–T9 |
| `lib/runtime/role-routing.mjs` | `unobservedNative`, 원인 code 부착(판정 불변) | T8 |
| `lib/runtime/role-dispatch-policy.mjs` | `RELEASE_CONDITIONS.prior_native_lease_unobserved` 추가 | T8 |
| `lib/runtime/verification.mjs` | 원인별 hold 메시지(category 불변) | T9 |
| `shared/skill/runtime/role-routing.mjs`, `role-dispatch-policy.mjs` | 재생성 | T8 |
| `shared/skill/runtime/verification.mjs` | 재생성 | T9 |
| `shared/skill/references/coordination-common.md` | native observe 절차와 진단 필드 설명 추가 | T8 |
| `shared/skill/references/verification-common.md`, `commit-common.md` | follow-up 순서 추가와 연결 | T9 |
| `lib/runtime/acceptance.mjs`, `lib/policy/role-policy.json`, 4개 플랫폼 `SKILL.md` | 변경 없음(규칙 불변, U4) | – |
| `lib/tui/setup.mjs`, `custom-preset.mjs` | 변경 없음(기존 `rowActions` 재사용) | – |
| `lib/watch/render.mjs`, `status-line.mjs`, `args.mjs`, `brief.mjs` | 변경 없음 | – |
| help, `docs/*`, 선행 spec | 변경 없음(J14) | – |
| `tests/node/terminal.test.mjs`, `watch-import-graph.test.mjs` | 변경 없음(격리 유지) | – |

---

### Task T1: 파서의 `move`·wheel 좌표와 session dedupe

**목표·범위:**
- `parseMouse` SGR `M` 해석 순서: (1) `code & 32` → `{name:'move',row:y-1,col:x-1}`(버튼·수정자 비트 무시), (2) `code===0` → click, (3) `64`/`65` → `{name:'wheel',direction,row:y-1,col:x-1}`.
- release, X10, pending은 기존과 같다. `MOUSE_ON`/`MOUSE_OFF`는 바꾸지 않는다.
- `deliver`: 직전 전달한 `move`와 같은 셀의 `move`는 버린다. `move`가 아닌 이벤트 전달, `discardInput`/`dispose` 시 직전 셀 기록 초기화.
- 이벤트 계약 주석에 `move (row,col)`, `wheel (direction,row,col)` 반영.

**Files:** `lib/terminal/mouse.mjs`, `lib/tui/terminal.mjs`, `tests/node/tui-terminal.test.mjs`, `tests/node/watch-viewport.test.mjs`, `MANIFEST.sha256`

**선행:** 없음

**계약 변경:** 이벤트 계약 확장(`move` 추가, wheel 좌표). 기존 소비자는 `direction`만 읽는다.

**고정 소비자(갱신):**
- `tests/node/tui-terminal.test.mjs:265-266` wheel에 `row:0,col:0`.
- `:269-273` 입력에서 `\x1b[<32;5;3M`을 빼고 이름을 `SGR release and other buttons are consumed silently`로.
- `:310-311` 좌표 추가, `:314`는 `move{row:2,col:4}`.
- `tests/node/watch-viewport.test.mjs:225-241` wheel에 좌표.

**단계(TDD):**
- [ ] RED: 위 갱신과 다음 테스트 추가
  - `SGR motion becomes a 0-based move`(32/33/34/35/36/40/48/52, `m`이면 이벤트 없음)
  - `repeated moves on the same cell are delivered once`
  - `a non-move event resets move dedupe`
  - `move then click in one chunk keeps the click`
  - `busy input drops move events`
  - `parseMouse` 표에 `\x1b[<35;10;5M`, `\x1b[<64;3;7M`
  - `decodeWatchInput`가 `move`를 디코딩
- [ ] 실패 확인 → 구현 → PASS: `node --test tests/node/tui-terminal.test.mjs tests/node/watch-viewport.test.mjs tests/node/terminal.test.mjs tests/node/watch-import-graph.test.mjs`
- [ ] manifest 재생성, `npm run check:manifest` PASS

**수용 기준:** 위 명령 PASS. MOUSE 문자열 단언(`tui-terminal.test.mjs:7,11,20,251`) 수정 없이 PASS. `lib/watch`에 `lib/tui` import 없음.

**필수 검사(새 Tester):** 위 4개 파일, `check:manifest`, diff가 Files 범위 안인지.

**커밋:** `feat(tui,watch): 마우스 이동을 move 이벤트로 해석하고 wheel에 좌표 추가`

---

### Task T2: hover 배경 스타일과 `screen.hover` overlay

**목표·범위:**
- `BASIC.hover='100'`.
- `formatLine`의 `run.hover`: 16색은 params에 `;100`(비었으면 `100`), truecolor는 `run.bg` 대신 `48;2;24;40;34`, 256색은 `48;5;236`, `none`은 원문. `hover` 없는 run은 기존 경로 그대로.
- `renderScreen`의 `screen.hover = {row, from?, to?, rows?}`
  - row는 반환 `text`의 줄 index. 대상 줄은 `rows ?? [row]`.
  - `from`/`to`가 있으면(카드) 그 구간을 clip해 칠한다(테두리 포함).
  - 없으면 열 2부터 줄 끝까지에서 앞뒤 공백과 U+2500–U+257F를 잘라 낸 구간을 칠한다.
  - selected로 그려지는 줄은 건너뛴다.
  - 기존 run을 경계에서 나누고 안쪽 조각은 기존 속성 유지 + `hover:true`. 빈틈에는 `{role:'hover',hover:true}`. 정렬·비겹침 유지.

**Files:** `lib/tui/terminal.mjs`, `lib/tui/render.mjs`, `tests/node/tui-render.test.mjs`, `tests/node/tui-terminal.test.mjs`, `MANIFEST.sha256`

**선행:** 없음(T1과 파일이 겹쳐 T1 다음 순차).

**계약 변경:** screen `hover`(선택), run `hover:true`, role `hover`.

**단계(TDD):**
- [ ] RED `tui-terminal`: `hover runs use the hover background per color depth`(깊이별 정확한 SGR, fg 결합, 16색 `1;32;100`)
- [ ] RED `tui-render`: 메뉴 행 overlay에서 `fg` 유지, 공백·box 문자 잘림, 카드 `from..to`가 `rows` 모든 줄에 칠해짐, selected 줄에 hover run 없음, hover 없으면 기존과 `deepEqual`, 범위 밖 row 무시
- [ ] 실패 확인 → 구현 → PASS: `node --test tests/node/tui-render.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/tui-action-rows.test.mjs`
- [ ] manifest 재생성, `check:manifest`

**수용 기준:** 위 명령 PASS, 기존 render/formatLine 테스트 수정 없이 PASS. 256색 hover 값(236)이 selectedPad 256 변환값(23)과 다름.

**필수 검사(새 Tester):** 위 6개 파일, `check:manifest`, diff 범위.

**커밋:** `feat(tui): hover 배경 run과 screen.hover overlay 추가`

---

### Task T3: interface resolver와 menu/text/page hover 상태

**목표·범위:**
- 모듈 내부 resolver(export 없음)
  - `menuTarget(rendered, point, {body, infoCount, visibleCount, offset, actionCount})` → `{action,row,from?,to?}|null`
    - `line = point.row-(rendered.originRow??0)`, `index = rendered.rowAt?.[line]`
    - body 배열 `rowActions`: `textCol=col-2`가 들어가는 범위 → `{from:from+2,to:to+2}`
    - body 정수 → `{action,row}`; body 없음 → `offset+index-infoCount`
    - `0≤action<actionCount`가 아니면 `null`
  - `textTarget(rendered, point)`: index가 2 또는 3이면 `{action:index,row}`
  - `sameTarget(a,b)`
- click은 resolver를 쓴다(동작 불변).
- menu
  - `move`: 대상이 같으면 그리지 않고 다음 이벤트 대기(`skipDraw`, 대기 이벤트·tick 유지). 다르면 `hover` 갱신, `repainting=true`(`session.repaint ?? session.render`).
  - `move`가 아닌 이벤트는 hover와 pointer를 지운다.
  - 카드 hover면 `screen.hover.rows`에 같은 action·from·to를 가진 모든 화면 줄.
  - tick 렌더 뒤 pointer로 재판정한 결과가 다르면 hover 갱신 후 1회 더 repaint.
- text: `move`는 대상이 같으면 그리지 않고, 다르면 `repaint`.
- page: `move`는 그리지 않는다.

**Files:** `lib/tui/interface.mjs`, `tests/node/tui-app.test.mjs`, `MANIFEST.sha256`

**선행:** T1, T2

**계약 변경:** 외부 API 변경 없음(반환 키 4개 유지).

**단계(TDD):** `mouseTerminal` 헬퍼(`tui-app.test.mjs:866`)에 `repaint` spy 추가.
- [ ] RED
  - hover 유무와 click 반환 일치(menu, `originRow` 0/-1, 카드 경계, text Save/Back)
  - 같은 대상 위 이동은 render/repaint 0회
  - hover 변경은 `repaint`만 호출
  - 같은 청크 `move`+click에서 click 동작
  - 키 입력 뒤 hover 해제
  - page `move`는 render 수 불변
  - 잘린 행·`null` `rowActions` 행은 hover 없음
- [ ] 실패 확인 → 구현 → PASS: `node --test tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/tui-action-rows.test.mjs tests/node/tui-app-pty.test.mjs`
- [ ] manifest 재생성, `check:manifest`

**수용 기준:** 위 명령 PASS. 기존 click/wheel 테스트(`tui-app.test.mjs:875~`, `tui-setup.test.mjs:766`, `tui-custom-preset.test.mjs:341`) 수정 없이 PASS.

**필수 검사(새 Tester):** 위 5개 파일, `check:manifest`, diff 범위.

**커밋:** `feat(tui): 클릭 대상 resolver를 공유해 menu·text에 hover 힌트 표시`

---

### Task T4: watch 줄 자르기 비용 제거(P1, P4 선택)

**목표·범위:**
- `text-width.mjs`: 기존 `graphemeWidth` export(동작 불변).
- `viewport.mjs`
  - `lineWidth(line)`: `/(\x1b\[[0-9;:]*m)/`로 나눈 비 SGR 조각 폭의 합. 조각이 `/^[\x20-\x7e]*$/`이면 `length`(ASCII 빠른 경로), 아니면 `displayWidth`. 기존 `clipFrameLine` 누적 폭과 정의가 같다.
  - entry 줄 폭은 entry에 lazy 캐시. `renderItem` 재호출(`push`, `layout` 폭 변경) 시 무효화.
  - `clipFrameLine(line, maxWidth, width?)`: `width ≤ maxWidth`면 `line` 그대로 반환(조기 반환이 없으면 조각을 다시 이은 결과가 원문이므로 바이트 동일). 넘치면 기존 루프, 글자 폭은 `graphemeWidth(segment)`.
  - pill 줄과 status 줄은 캐시 없이 같은 함수(빠른 경로 적용).
  - P4: P1 적용 뒤 벤치마크가 1ms를 넘을 때만 누적 줄 수 이분 탐색으로 시작 entry를 찾는다. 넘지 않으면 생략하고 측정값을 보고한다.

**Files:** `lib/watch/viewport.mjs`, `lib/watch/text-width.mjs`, `tests/node/watch-viewport.test.mjs`, `MANIFEST.sha256`

**선행:** T1, T3(v2: 기능상 독립이지만 `MANIFEST.sha256`을 T2·T3과 함께 재생성하므로 runtime 의존을 T3 뒤로 직렬화).

**계약 변경:** `text-width.mjs` export 1개 추가. `frame()` 반환 형식·바이트 불변.

**단계(TDD):**
- [ ] RED/회귀 `watch-viewport.test.mjs`
  - `frame lines are byte-identical to the reference clipper`: HEAD의 `clipFrameLine`을 테스트 안에 참조 구현으로 복사(`displayWidth` import). 말뭉치: ASCII, SGR 포함, CJK, 결합 문자, ZWJ 이모지, `️`, 제어문자, 정확히 `maxWidth`·`maxWidth±1` 폭, SGR 중간에서 잘리는 경우. 여러 columns에서 `frame().lines`가 참조 결과와 같다.
  - `width cache follows relayout`
  - 기존 clip 테스트(`:155-181`) 수정 없이 PASS
- [ ] 구현 후 PASS: `node --test tests/node/watch-viewport.test.mjs tests/node/watch-render.test.mjs tests/node/watch-cli.test.mjs tests/node/watch-import-graph.test.mjs tests/node/terminal.test.mjs`
- [ ] 벤치마크(수동, 저장소 루트, 변경 전 HEAD `5b0153b8`과 변경 후 각각 실행). 출력은 1000프레임 총 초 = 프레임당 ms.

  ```
  node --input-type=module -e "import {createWatchViewport} from './lib/watch/viewport.mjs';const v=createWatchViewport({renderItem:item=>[item.text]});v.layout({width:120,bodyRows:50});v.push(Array.from({length:5000},(_,i)=>({kind:'event',text:('\x1b[2m'+String(i).padStart(5)+'\x1b[0m event ').padEnd(88,'x')})));v.scroll(-2000);const s=['status'],d={columns:121,rows:51,color:true};for(let i=0;i<50;i++)v.frame(s,d);const t=process.hrtime.bigint();for(let i=0;i<1000;i++)v.frame(s,d);console.log((Number(process.hrtime.bigint()-t)/1e9).toFixed(3)+' ms/frame (1000 frames)');"
  ```

  기준: 변경 후 ≤ 1ms, 전·후 수치 모두 보고.
- [ ] manifest 재생성, `check:manifest`

**수용 기준:** 위 테스트 PASS, F3 참조 비교 PASS, 벤치마크 ≤1ms(전·후 보고), `frame()` 반환 형식 `{lines,pill}` 불변.

**필수 검사(새 Tester):** 위 5개 파일, 벤치마크 2회(전·후), `check:manifest`, diff 범위.

**커밋:** `perf(watch): 프레임 줄 자르기에서 폭 계산을 캐시하고 짧은 줄은 그대로 통과`

---

### Task T5: watch 다시 그리기 합치기(P2)와 바뀐 행만 출력(P3)

**목표·범위:** `index.mjs` 전체 화면 경로만.
- 스케줄러 `io.setImmediate ?? setImmediate`, `io.clearImmediate ?? clearImmediate`(테스트 주입).
- `requestDraw({full=false}={})`: `pendingFull ||= full`, 예약이 없으면 한 번 예약. 실행 시 `stopped`면 아무것도 안 함, 아니면 `drawFullscreen(true)`.
- `onKey`: `if (decoded.events.length) drawFullscreen(true)`를 `requestDraw(...)`로. `clear`(Ctrl-L)는 `full:true`. `interrupt`는 즉시 `stop`.
- `stop`은 예약된 그리기를 취소한다.
- resize, 시작 그리기, 주기 tick 그리기는 기존처럼 동기. resize와 처음 그리기는 full.
- `drawFullscreen`: `lines` 계산 후 `full`/`pendingFull`, 이전 프레임 없음, 행 수 변화, `\x1b[H` 계열 직접 출력 뒤에는 기존 형식 그대로 전체 쓰기. 그 밖에는 바뀐 행만 `\x1b[{i+1};1H\x1b[2K`+줄로 모아 `?2026h`/`?2026l`로 감싼다. 바뀐 행이 없으면 쓰지 않는다. `prevLines` 저장. `dirty`, `lastBusy` 판단은 기존과 같다.

**Files:** `lib/watch/index.mjs`, `tests/node/watch-cli.test.mjs`, `MANIFEST.sha256`

**선행:** 없음(기능상 T4와 독립이나 T4 다음 순차). T6보다 반드시 먼저.

**계약 변경:** 내부 출력에 부분 쓰기 추가. 전체 쓰기 형식 바이트 불변. `io.setImmediate`/`io.clearImmediate` 주입 지점(선택).

**고정 소비자(갱신):** `tests/node/watch-cli.test.mjs:698-716` `watchTerminal` 헬퍼
- `s.io.setImmediate`/`clearImmediate`에 수동 큐 주입. `key()`는 emit 뒤 flush, flush하지 않는 `keyRaw()` 추가.
- `frame()`은 마지막 전체 프레임에 이후 부분 쓰기를 적용해 화면을 재구성. 전체 프레임 검증(`:707-711`) 유지, 부분 쓰기 형식도 검증.
- 기존 단언(`:730-830` 등)은 헬퍼 변경만으로 의미 불변으로 통과. `:1019`처럼 data를 직접 emit하는 테스트는 Implementer가 flush 필요 여부 확인.

**단계(TDD):**
- [ ] RED
  - `consecutive wheel input coalesces into one write`: (a) 한 청크에 wheel 10개 → flush 후 frame write 1회, (b) 10개 청크를 `keyRaw`로 연속 → flush 후 1회
  - `a scheduled draw never runs after stop`: wheel 후 flush 전에 Ctrl-C → flush 뒤 `watchLeave` 이후 `history` 외 쓰기 없음
  - `only changed rows are rewritten`: busy 상태에서 변화 없는 입력이면 부분 쓰기에 status(spinner) 행만, 바이트 수 < 전체 프레임, 바뀐 행이 없으면 write 0회
  - `resize and Ctrl-L rewrite the full frame`
  - `scroll results are unchanged`: 같은 입력 시퀀스에서 재구성 화면이 전체 쓰기 기준과 같다
- [ ] 실패 확인 → 구현 → PASS: `node --test tests/node/watch-cli.test.mjs tests/node/watch-viewport.test.mjs tests/node/watch-brief.test.mjs tests/node/watch-status-line.test.mjs tests/node/watch-render.test.mjs tests/node/watch-import-graph.test.mjs tests/node/terminal.test.mjs`
- [ ] manifest 재생성, `check:manifest`

**수용 기준:**
- 위 명령 PASS.
- 연속 wheel N개(한 청크·같은 tick 여러 청크)에 frame write 1회.
- `stop` 뒤 예약 그리기 출력 없음, 종료 출력 단언(`:748`, `:776`) PASS.
- 전체 쓰기 바이트 기존과 동일(`watchFrameStart` 형식).
- inline/json/비TTY 테스트 수정 없이 PASS.
- 바뀌지 않은 행은 다시 쓰지 않음(spinner·hover만 바뀐 경우 바이트 < 전체, 변화 없으면 write 0). 스크롤 시 바이트 감소는 요구하지 않음(spec).

**필수 검사(새 Tester):** 위 7개 파일, `check:manifest`, diff 범위.

**커밋:** `perf(watch): 입력 다시 그리기를 한 번으로 합치고 바뀐 행만 출력`

---

### Task T6: watch pointer와 pill hover

**목표·범위:**
- `viewport.mjs`
  - `point(row,col)`: pointer 갱신, `lastPill!==null && lastColor && hitPill(row,col)!==Boolean(lastPill.hover)` 반환.
  - `unpoint()`: pointer 지움, 직전에 hover로 그려졌으면 `true`.
  - `frame`: `color`가 참이고 pointer가 pill 안이면 `\x1b[100m${PILL_TEXT}\x1b[0m`, `pill.hover=true`. 그 밖에는 기존과 같고 `hover` 키 없음. `lastColor` 저장.
- `index.mjs`
  - `move`: `point`가 `true`일 때만 `requestDraw()`.
  - wheel/click: `point` 뒤 기존 동작 + `requestDraw()`.
  - 키와 Ctrl-L: `unpoint` 뒤 기존 동작. 전체 화면 resize: `unpoint` 뒤 기존 동작.
  - tick 그리기는 pointer 유지. `lib/tui` import 추가 없음.

**Files:** `lib/watch/viewport.mjs`, `lib/watch/index.mjs`, `tests/node/watch-viewport.test.mjs`, `tests/node/watch-cli.test.mjs`, `MANIFEST.sha256`

**선행:** T1, T4, T5

**계약 변경:** viewport `point`/`unpoint`, `pill.hover`(선택 키). 기존 `deepEqual`(`watch-viewport.test.mjs:35,180,193,208,209`) 유지.

**단계(TDD):**
- [ ] RED `watch-viewport`: pill 진입 시 `true`·`\x1b[100m`·`hover:true`, pill 안 이동 `false`, 이탈 시 반전 복귀, `color:false`면 항상 `false`·평문, `unpoint`, 20열 clip `\x1b[100m[ ↓ Jump to bottom \x1b[0m`
- [ ] RED `watch-cli`: pill 진입·안 이동·이탈 move마다 flush 뒤 frame write +1, +0, +1(부분 쓰기는 pill 행만), pill 밖 move 0회, 키 입력 뒤 `\x1b[100m` 사라짐
- [ ] 실패 확인 → 구현 → PASS: `node --test tests/node/watch-viewport.test.mjs tests/node/watch-cli.test.mjs tests/node/watch-import-graph.test.mjs tests/node/terminal.test.mjs tests/node/watch-brief.test.mjs tests/node/watch-status-line.test.mjs tests/node/watch-render.test.mjs`
- [ ] T4 벤치마크 재실행(≤1ms)
- [ ] manifest 재생성, `check:manifest`

**수용 기준:** 위 명령 PASS, 벤치마크 ≤1ms, `lib/watch`에 `lib/tui` import 없음, inline/json 테스트 수정 없이 PASS.

**필수 검사(새 Tester):** 위 7개 파일, 벤치마크, import grep, `check:manifest`, diff 범위.

**커밋:** `feat(watch): 마우스가 Jump to bottom 위에 있으면 흐린 배경으로 표시`

---

### Task T7: any-motion(1003) 켜기와 종료 해제

**목표·범위:** `MOUSE_ON='\x1b[?1000h\x1b[?1003h\x1b[?1006h'`, `MOUSE_OFF='\x1b[?1003l\x1b[?1000l\x1b[?1006l'`. 호출부 코드는 바꾸지 않는다.

**Files:** `lib/terminal/mouse.mjs`, `tests/node/tui-terminal.test.mjs`, `tests/node/tui-terminal-pty.test.mjs`, `tests/node/watch-cli.test.mjs`, `MANIFEST.sha256`

**선행:** T3, T6

**고정 소비자(갱신):** `tests/node/tui-terminal.test.mjs:7,11,20,251`, `:304`(`/1000|1003|1006/`), `tests/node/tui-terminal-pty.test.mjs:41-42`, `tests/node/watch-cli.test.mjs:693-694`, `:925`(1003 추가). `tui-package-consumer.test.mjs:24`는 변경 없음.

**단계:**
- [ ] RED: 기대값 갱신, PTY 종료 출력에 `\x1b[?1003l` 단언. 입력 주입이 가능하면 `\x1b[<35;5;3M`이 echo되지 않는지 확인.
- [ ] PASS: `node --test tests/node/tui-terminal.test.mjs tests/node/tui-terminal-pty.test.mjs tests/node/watch-cli.test.mjs tests/node/tui-package-consumer.test.mjs tests/node/tui-app-pty.test.mjs`
- [ ] manifest 재생성, `check:manifest`

**수용 기준:** 위 명령 PASS. TUI와 watch 모든 종료 경로 출력에 `\x1b[?1003l` 정확히 1회. `TERM=dumb`와 inline 출력에 1000/1003/1006 없음.

**필수 검사(새 Tester):** 위 5개 파일, `check:manifest`, diff 범위.

**커밋:** `feat(tui,watch): 마우스 이동 보고(1003)를 켜고 종료 시 해제`

---

### Task T8: native dispatch 시작·완료 기록 누락 진단(FU-1)

**목표·범위:** 판정(allow/hold/deny)과 기존 reason code 순서는 바꾸지 않는다. 진단 필드 하나와, 실제 원인일 때만 붙는 reason code 하나를 추가한다.
- `lib/runtime/role-routing.mjs` `prepareRoleDispatch`
  - `listLeases`(현재 :518) 직후 `unobservedNative`를 계산한다. 대상은 같은 `workflowId`이면서 `route==='native'`, `state==='reserved'`, `nativeAgentId===null`인 lease. `createdAt` 오름차순 최대 20건, 항목은 `{dispatchId, role: displayRoutingRole(role) ?? role, taskId, createdAt}`. lease 목록을 읽은 경로에서는 판정과 관계없이 `result.unobservedNative`를 항상 넣는다(allow 포함). 이번 요청의 lease는 목록을 읽은 뒤 만들어지므로 자동으로 빠진다.
  - 원인 판정(module 내부 helper, export 없음). 하나라도 해당하면 code `prior_native_lease_unobserved`를 붙인다.
    - (a) duplicate: 같은 workflow·task·role의 live lease(현재 :525 조건) 중 `unobservedNative` 대상이 있으면 `duplicate_dispatch` 바로 뒤에 붙인다. 다른 task에서 `requestId`만 재사용한 경우는 붙이지 않는다.
    - (b) Reviewer: 요청 role이 `arc_reviewer`이고 `finalCodes`에 `final_tester_required`가 있으며, 같은 workflow에 `unobservedNative` 대상 Reviewer lease가 있고 그 `createdAt`이 완료된 `mode: final` Tester lease 중 하나의 `updatedAt` 이상일 때(:393-394 기준과 같음). finalCodes 반복 직후에 붙인다.
  - reason 객체는 `reason('prior_native_lease_unobserved')`의 `releaseCondition` 끝에 ` Unobserved native dispatches: <id>, <id>.`를 붙인다(:562 선례).
  - `finalTesterCheckOf`(:367-420)는 바꾸지 않는다. 미시작 Reviewer는 correction loop 근거가 아니다.
  - classify 오류 catch 경로(:564-566)에서는 `finalTesterCheck`처럼 `unobservedNative`도 지운다. `ARC_ROUTING_LOCK_RELEASE` allow 경로(:560-562)에서는 유지한다.
- `lib/runtime/role-dispatch-policy.mjs` `RELEASE_CONDITIONS`(:83-120)에 추가:
  `prior_native_lease_unobserved: 'An earlier native dispatch of this workflow was reserved but its start was never recorded. For each listed dispatch, record observe started with nativeAgentId and then completed or failed, or record cancelled if it never ran, then prepare again.'`
  기존 문구(특히 :100, :105)는 바꾸지 않는다.
- `shared/skill/runtime/role-routing.mjs`, `role-dispatch-policy.mjs`는 `node scripts/update-runtime-assets.mjs`로만 재생성한다(바이트 복사, 직접 편집 금지).
- `shared/skill/references/coordination-common.md`(영어). 고정 문장은 수정하지 않고 덧붙인다.
  - 2단계(:101) 끝: `` `unobservedNative` lists up to 20 reserved native dispatches of the workflow whose start was never recorded; when one of them causes `duplicate_dispatch` or `final_tester_required`, the reasons also include `prior_native_lease_unobserved` with those dispatch IDs. ``
  - 3단계(:104) observe 문장 뒤: `` Record `started` right after the spawn returns the agent ID and the terminal event right after the child returns; DO NOT prepare the next dispatch of the same workflow before both are recorded. The final Reviewer correction loop counts only a Reviewer whose `started` event is recorded. ``

**Files:** `lib/runtime/role-routing.mjs`, `lib/runtime/role-dispatch-policy.mjs`, `shared/skill/runtime/role-routing.mjs`, `shared/skill/runtime/role-dispatch-policy.mjs`, `shared/skill/references/coordination-common.md`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/role-bridge-resume.test.mjs`(v3), `tests/node/runtime-versions.test.mjs`(v3), `tests/node/fixtures/installed-layout-golden.json`(v3), `MANIFEST.sha256`

**선행:** T7(`MANIFEST.sha256`만 겹침, 기능 의존 없음)

**계약 변경:** prepare-dispatch 출력에 `unobservedNative` 필드, reason code `prior_native_lease_unobserved` 추가(추가만). 기존 필드·code·문구·lease 형식 불변.

**고정 소비자(불변 확인):**
- `tests/node/role-dispatch-policy.test.mjs:23-24`(`final_tester_required` 문구), `tests/node/dispatch-lease-v2.test.mjs:173-175`(다른 releaseCondition), `tests/node/status-labels.test.mjs:10-13`(미등록 code throw)
- codes 정확 비교: `tests/node/role-routing-dispatch.test.mjs:167`, `:174`, `:635`, `:1334`, `:1828`, `:732`, `:806`, `:877`, `:899`, `:902`, `:910-911`, `tests/node/role-bridge-resume.test.mjs:366` — 새 code가 붙지 않아야 한다.
- `role-routing-dispatch.test.mjs:733-736`(`finalTesterCheck` deepEqual), `:1669`(lease 키 목록)
- v3: `tests/node/role-bridge-resume.test.mjs:366`(같은 task·role의 미시작 native lease 재prepare)과 `tests/node/role-routing-dispatch.test.mjs:876`(완료된 final 뒤 reserved Reviewer lease)은 설계상 원인 조건 (a)·(b)에 해당하므로 codes에 `prior_native_lease_unobserved`를 포함하도록 갱신한다. decision(deny/hold)은 그대로.
- v3: runtime 바이트가 바뀌므로 `tests/node/runtime-versions.test.mjs`의 `baselineHash`와 `tests/node/fixtures/installed-layout-golden.json`을 저장소 관례(예: `7dd076e0`)대로 갱신한다(T9도 같음).
- `tests/node/fixtures/rule-pins.json:10256`·`:13873`, `is also accepted for a reserved native lease` pin(부분 문자열 검사, `rule-pins.test.mjs:67-70`)

**단계(TDD):**
- [ ] 시작 전 `node scripts/update-runtime-assets.mjs --check` PASS 확인(drift가 있으면 중단·보고).
- [ ] RED `role-routing-dispatch.test.mjs`(`finalGateFixture`/`seedLease`의 `started:false, state:'reserved'`)
  - `unobservedNative lists reserved native leases without a start`: 같은 workflow만, 다른 workflow·started·bridge·cancelled 제외, createdAt 오름차순, 23건 → 20건, allow 결과에도 필드 있음
  - `duplicate caused by an unobserved native lease adds prior_native_lease_unobserved`: 같은 task·role 재prepare → `deny`, codes `['duplicate_dispatch','prior_native_lease_unobserved']`, releaseCondition에 dispatchId. 다른 task로 requestId만 재사용 → `['duplicate_dispatch']`
  - `unstarted reviewer after a completed final is reported, not accepted as a correction loop`: `hold`, codes `['final_tester_required','prior_native_lease_unobserved']`, `finalTesterCheck.correctionLoop===null`. observe `started`(`nativeAgentId`)·`completed` 기록 후 재prepare → `allow`
  - CLI 경로: `runCli(f,'prepare-dispatch',…)` JSON에 `unobservedNative` 배열
- [ ] RED `role-dispatch-policy.test.mjs`: `reason('prior_native_lease_unobserved').releaseCondition`이 위 문구와 정확히 같다.
- [ ] 실패 확인 → 구현 → `node scripts/update-runtime-assets.mjs` → 문서 수정
- [ ] PASS: `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/status-labels.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/package-references.test.mjs`
- [ ] `node scripts/update-runtime-assets.mjs --check` PASS
- [ ] manifest 재생성, `npm run check:manifest` PASS

**수용 기준:** 위 명령과 두 `--check` PASS. 고정 소비자 단언 수정 없이 PASS. 새 code는 (a)·(b)일 때만 붙고 decision은 새 code가 없을 때와 같다. `shared/skill/runtime/*`가 `lib/runtime/*`와 바이트 동일. 새 테스트에 rule pin 문장 없음(`rule-pins.test.mjs:129`). 문서 추가분은 영어. 4개 플랫폼 `SKILL.md`와 `lib/policy/role-policy.json` 불변.

**필수 검사(새 Tester):** 위 10개 파일, `update-runtime-assets --check`, `check:manifest`, diff 범위, `git diff`로 기존 releaseCondition과 고정 문장 불변 확인.

**커밋:** `fix(runtime): 시작 기록이 없는 native dispatch를 prepare 결과에 진단으로 표시`

---

### Task T9: follow-up task 거부 원인 메시지(FU-2)

**목표·범위:** hold category(`ruleIds`)·decision·수락과 독립 검증 조건은 바꾸지 않는다. `reason` 문자열만 원인별로 나눈다. `lib/runtime/acceptance.mjs`는 바꾸지 않는다.
- `lib/runtime/verification.mjs` `record()`
  - :148 일반 contract 검사: `t.followUp===undefined`이고 `requiredChecks`가 빈 배열이어서 실패하면 메시지를 `A task without followUp requires requiredChecks; register a final Reviewer correction as a follow-up task with followUp: {findingIds}`로. 그 밖의 실패는 기존 메시지. category `task-contract` 동일.
  - :149-156 follow-up 검사: 해당 원인을 아래 순서로 `; `로 이어 하나의 메시지로(category `task-contract` 유지).
    1. `followUp` 형식 오류(키, `findingIds` 목록·중복·빈 목록): `followUp must be {findingIds} with at least one unique finding ID` — 바로 반환
    2. `requiredChecks`가 비어 있지 않음: `A follow-up task requires requiredChecks: []; the final Reviewer recheck replaces Tester checks`
    3. 커밋되지 않은 non-follow-up task: `Commit every plan task before registering a follow-up task; not committed: <id>, <id>`
    4. finding별: 없음 `Unknown finding <id>` / final-review 아님 `Finding <id> is not a final-review finding; record the final review as a cooperative review and open the finding from it` / closed `Finding <id> is already closed` / 다른 follow-up 소속 `Finding <id> already belongs to follow-up task <taskId>`
  - :189를 나눈다(category `verification-independence` 유지).
    - role 불일치: `` `Verification actor role must be ${expected} for ${operation}; final-review findings use a followUp task and a final Reviewer recheck` ``
    - Orchestrator와 같은 actor: `The verification actor must differ from the Orchestrator actor`
    - `independent()` 실패: 형식 오류 `Verification actor must be {id, role} with a non-empty id` / 배정된 agent `` `Verification actor ${id} is an assigned agent; use an independent ${role}` `` / 재사용 `` `Verification actor ${id} was already used with another role or, as a Tester, for another task; use a fresh ${role}` ``
    - 판정은 `independent()` 결과와 같게 하고 원인 구분 helper만 추가한다.
- `shared/skill/runtime/verification.mjs`는 `node scripts/update-runtime-assets.mjs`로 재생성.
- `shared/skill/references/verification-common.md`(영어): followUp 계약 문단(:141) 끝에 덧붙인다: `` Order: record the final review as a cooperative `review`, open each finding from it, register the follow-up task after every plan task is committed, let its assigned Implementer resolve the findings, run the final Reviewer recheck, then accept. A hold reason names the failed condition. ``
- `shared/skill/references/commit-common.md`: :25 follow-up task 문장 뒤에 `` See the follow-up task order in [verification](verification.md#verification-lifecycle-in-the-cooperative-cli). `` 새 heading 없음.

**Files:** `lib/runtime/verification.mjs`, `shared/skill/runtime/verification.mjs`, `shared/skill/references/verification-common.md`, `shared/skill/references/commit-common.md`, `tests/node/runtime-verification.test.mjs`, `tests/node/runtime-versions.test.mjs`(v3), `tests/node/fixtures/installed-layout-golden.json`(v3), `MANIFEST.sha256`

**선행:** T8(`MANIFEST.sha256`·`update-runtime-assets` 직렬화, 기능 의존 없음)

**계약 변경:** cooperative verification hold의 `reason` 문자열. `ruleIds`·decision 불변.

**고정 소비자(불변 확인):** `tests/node/runtime-verification.test.mjs:432`, `:445`, `:452`, `:458`(`ruleIds`만 비교), `:475`, `:485`, `:494`; `tests/node/runtime-acceptance.test.mjs:224-290`; `tests/node/runtime-cooperative.test.mjs:924-935`; `tests/node/fixtures/rule-pins.json:14583`. 기존 메시지 문자열을 비교하는 테스트는 없음(grep).

**단계(TDD):**
- [ ] RED `runtime-verification.test.mjs`(`followUpFixture` 재사용): 각 경우 `ruleIds` 불변과 `reason` 정확한 값
  - follow-up 원인: requiredChecks 비어 있지 않음, plan task 미커밋(id 목록), check 출처 finding, closed, unknown, 다른 follow-up 소속, 형식 오류, 복수 원인 `; ` 연결
  - `followUp` 없이 `requiredChecks: []` → 안내 메시지
  - :189 원인: role 불일치(final-review 안내 포함), Orchestrator와 같은 actor, 배정된 agent, 재사용 actor
- [ ] 실패 확인 → 구현 → `node scripts/update-runtime-assets.mjs` → 문서 수정
- [ ] PASS: `node --test tests/node/runtime-verification.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/package-references.test.mjs`
- [ ] `node scripts/update-runtime-assets.mjs --check` PASS
- [ ] manifest 재생성, `npm run check:manifest` PASS

**수용 기준:** 위 명령과 두 `--check` PASS. 기존 테스트 수정 없이 PASS. 모든 새 메시지 경로에서 category·decision 불변. `acceptance.mjs`와 독립성 조건 불변. 문서 추가분은 영어, 고정 문장과 링크 anchor 유효.

**필수 검사(새 Tester):** 위 8개 파일, `update-runtime-assets --check`, `check:manifest`, diff 범위, `lib/runtime/acceptance.mjs` 무변경.

**커밋:** `fix(runtime): follow-up task 등록과 검증 독립성 거부 사유를 원인별로 표시`

---

### Task T10: T8 문서 문장의 금지 표현 수정(v4)

**배경:** final Tester(dispatch 9824e82e)의 전체 회귀에서 `tests/node/composite-instructions.test.mjs:229` `instruction facts match the runtime behavior …`가 새로 실패했다(격리 재실행에서도 재현). 이 테스트는 composite 지침에 `is recorded.` 표현이 있으면 실패한다(:232). T8이 `shared/skill/references/coordination-common.md` 3단계(:104)에 넣은 문장 `The final Reviewer correction loop counts only a Reviewer whose \`started\` event is recorded.`가 여기에 해당한다.

**목표·범위:** 의미를 바꾸지 않고 그 한 문장만 바꾼다. 테스트의 금지 정규식은 바꾸지 않는다.
- `shared/skill/references/coordination-common.md`: 위 문장을 `The final Reviewer correction loop counts only a Reviewer with a recorded \`started\` event.`로 교체. 다른 문장 불변.
- `tests/node/fixtures/installed-layout-golden.json`: 설치본 `coordination-common.md` 해시만 실제 파일 해시로 갱신(T8 선례). runtime 모듈은 바뀌지 않으므로 `runtime-versions.test.mjs`의 `baselineHash`는 그대로.
- `MANIFEST.sha256`: 생성 스크립트로 재생성.

**Files:** `shared/skill/references/coordination-common.md`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**선행:** T9(`MANIFEST.sha256`·golden 겹침)

**계약 변경:** 없음(문서 문장 표현만).

**단계:**
- [ ] RED: `node --test tests/node/composite-instructions.test.mjs` 실패(:229) 확인
- [ ] 문장 교체 → golden 해시 갱신 → `node scripts/update-manifest.mjs`
- [ ] PASS: `node --test tests/node/composite-instructions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/package-references.test.mjs tests/node/runtime-versions.test.mjs`
- [ ] `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest` PASS

**수용 기준:** 위 명령 PASS, diff는 Files 안, `coordination-common.md` 변경은 그 한 문장뿐, `composite-instructions.test.mjs` 무변경.

**필수 검사(새 Tester):** 위 6개 파일, 두 검사, diff 범위.

**커밋:** `fix(docs): Reviewer correction loop 안내 문장을 금지 표현 없이 다시 씀`

---

## 의존 관계

- 기능 의존: T3 ← T1, T2 / T4 ← T1, T3(v2: manifest 직렬화) / T6 ← T1, T4, T5 / T7 ← T3, T6. T4·T5는 hover task와 독립. T8·T9는 hover·스크롤 task 및 서로와 기능상 독립.
- 실행 순서(파일·manifest가 겹쳐 순차): T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9. 어느 순서든 T5는 T6보다 먼저. T8·T9는 `MANIFEST.sha256`와 `update-runtime-assets` 실행이 겹쳐 직렬.
- v4: T10 ← T9(`MANIFEST.sha256`·golden 겹침), T9 다음 순차.
- 병렬 진행 없음.

## 최종 검증 (모든 task 수용 후)

**합친 관련 테스트(출처):**
- T1: `tui-terminal`, `watch-viewport`, `terminal`, `watch-import-graph`
- T2: `tui-render`, `tui-terminal`, `tui-app`, `tui-setup`, `tui-custom-preset`, `tui-action-rows`
- T3: `tui-app`, `tui-setup`, `tui-custom-preset`, `tui-action-rows`, `tui-app-pty`
- T4: `watch-viewport`, `watch-render`, `watch-cli`, `watch-import-graph`, `terminal`
- T5, T6: `watch-cli`, `watch-viewport`, `watch-brief`, `watch-status-line`, `watch-render`, `watch-import-graph`, `terminal`
- T7: `tui-terminal`, `tui-terminal-pty`, `watch-cli`, `tui-package-consumer`, `tui-app-pty`
- T8: `role-routing-dispatch`, `role-dispatch-policy`, `role-bridge-resume`, `dispatch-lease-v2`, `status-labels`, `runtime-assets`, `runtime-versions`, `rule-pins`, `instruction-language`, `package-references`
- T9: `runtime-verification`, `runtime-acceptance`, `runtime-cooperative`, `runtime-assets`, `runtime-versions`, `rule-pins`, `instruction-language`, `package-references`
- T10(v4): `composite-instructions`, `installed-layout-golden`, `rule-pins`, `instruction-language`, `package-references`, `runtime-versions`

**계약·검사 스크립트:** `npm run check:manifest`, `node scripts/update-runtime-assets.mjs --check`, `npm run check:role-policy`(무변경 확인), `tests/node/manifest.test.mjs`, `package.test.mjs`, `installed-layout-golden.test.mjs`, `release-artifact.test.mjs`, `rule-pins.test.mjs`, `instruction-language.test.mjs`

**전체 회귀:** 사용자 승인됨. `npm test` 명령 집합은 final Tester 배정 전에 package scripts·러너 설정에서 확인해 기록한다.

**성능:** T4 벤치마크로 최종 HEAD 평균 ≤1ms(수동 근거).

**바이트 보존:** inline/json/비TTY(기존 `watch-cli` 단언 수정 없음 + `:925` 강화), `TERM=dumb`(`tui-terminal`), hover 없는 TUI 프레임(기존 `tui-render`·`tui-app`), F3(T4 참조 비교), 전체 쓰기 형식(T5 헬퍼).

**재확인할 파일 겹침:** `lib/terminal/mouse.mjs`(T1, T7), `lib/tui/terminal.mjs`(T1, T2), `lib/watch/viewport.mjs`(T4, T6), `lib/watch/index.mjs`(T5, T6), `tests/node/tui-terminal.test.mjs`(T1, T2, T7), `tests/node/watch-viewport.test.mjs`(T1, T4, T6), `tests/node/watch-cli.test.mjs`(T5, T6, T7), `MANIFEST.sha256`(T1–T9), `shared/skill/runtime/*`(T8, T9 재생성), `runtime-assets`·`rule-pins`·`instruction-language` 테스트(T8, T9 공통).

**provisional trigger:** 공유 터미널 입력 경로, 모든 TUI 화면, watch 출력 방식, runtime dispatch 게이트 출력과 cooperative hold 메시지를 바꾸므로 significant. final Tester(mode: final)가 합친 목록, 계약 검사, 벤치마크, 전체 회귀 `npm test`(사용자 승인)를 실행한다.

**수동 확인(사용자):** iTerm2, Terminal.app, Ghostty, VS Code 터미널, tmux(`mouse on`)에서
- hover 힌트가 menu, setup 카드, text Save/Back, watch pill에 표시되는가
- selected 행에는 hover가 없는가
- Shift/Option 드래그 선택이 되는가
- 종료 뒤 셸에서 마우스를 움직여도 문자가 새지 않는가
- 이벤트가 많은 watch에서 트랙패드 관성 스크롤이 부드러운가
- 부분 쓰기 뒤 화면 잔상이나 색 누출이 없는가
- Terminal.app이 1003을 지원하지 않으면 클릭만 동작하는가
- FU-1·FU-2는 화면 동작이 없어 수동 확인 없음(출력 계약은 자동 테스트).

**Reviewer:** 모든 task 수용과 final Tester 완료 뒤 1회 검토(Review Focus 1–11). 지적 사항은 Implementer → Reviewer로 재확인.

## 작성자 판단

- P-A1 1003은 T7에서 마지막에 켠다(중간 커밋에서 실제 motion 보고 없음).
- P-A2 resolver는 export하지 않는다(반환 키 고정 테스트 보존).
- P-A3 hover 색: truecolor `[24,40,34]`는 selectedPad `[9,70,53]`·selected `[6,95,70]`보다 어두운 같은 녹색 기조. 256색 `236`은 `toAnsi256([24,40,34])`=23이 selectedPad와 겹치기 때문.
- P-A4 run 표현 `hover:true`와 빈틈용 role `hover`.
- P-A5 tick 때 레이아웃 변화 시 재판정 후 최대 1회 repaint.
- P-A6 watch pill hover `\x1b[100m`(watch는 `color` 불리언만 가짐).
- P-A7 테스트는 기존 파일에 추가(새 파일 없음).
- P-A8 motion 관련 기존 테스트 이름에서 "motion" 제거.
- P-A9 벤치마크는 수동 명령, CI에는 결정적 단언만.
- P-A10 `setImmediate`는 `io`로 주입 가능.
- P-A11 resize는 기존처럼 즉시 전체 쓰기(`watch-cli.test.mjs:735-743`가 동기 단언).
- P-A12 바뀐 행이 없으면 write하지 않음.
- P-A13 `graphemeWidth` export 사용, `width ≤ maxWidth`일 때 원문 반환해도 바이트 동일.
- P-A14 카드 hover는 `screen.hover.rows`로 사각형 전체(spec J4).
- O1 (Orchestrator) 스크롤 시 바이트 감소 기준은 spec에서 제외했다. 행 비교로는 1줄 스크롤에도 대부분 행이 바뀌며, DECSTBM/SU·SD 스크롤 영역 이동은 터미널 호환성 위험이 있다. 체감 버벅임의 주 원인(프레임 계산 7.2ms, 입력마다 즉시 그리기)은 T4·T5로 해결한다.
- P-B1 `unobservedNative`는 lease 목록을 읽는 경로에서 decision과 관계없이 항상 넣는다. 그보다 앞서 반환하는 경로에는 없고, classify 오류 catch 경로에서는 지운다(`blankResult` 변경은 영향 범위가 넓어 피함).
- P-B2 원인 dispatchId는 releaseCondition 끝에 붙인다(`role-routing.mjs:562` 선례).
- P-B3 duplicate 원인은 같은 workflow·task·role의 live lease일 때만(다른 task의 requestId 재사용은 제외).
- P-B4 Reviewer 원인은 correction loop 기준을 그대로 쓰고 `finalTesterCheckOf`와 그 출력은 바꾸지 않는다.
- P-B5 createdAt 오름차순 최대 20건, role 표기는 `displayRoutingRole`.
- P-B6 FU-2 복수 원인은 정해진 순서로 `; ` 연결, 형식 오류면 바로 반환. `followUp` 없이 `requiredChecks: []`인 경우도 안내 메시지로 구분(category 같음).
- P-B7 문서는 새 heading 없이 기존 문단에 덧붙이고 기존 anchor로 링크(고정 문장 보호, 플랫폼 조합 영향 없음).
- P-B8 테스트는 기존 파일에 추가.
- P-B9 T8·T9는 기능상 독립이지만 manifest와 runtime 재생성 때문에 직렬.

## 열린 결정

없음.

## 개정 이력

| 버전 | 내용 | 승인 |
|---|---|---|
| v1 | 최초 계획(T1–T9: hover T1–T3·T6·T7, 스크롤 최적화 T4·T5, ARC 후속 조치 T8·T9), final 전체 회귀 승인 반영 | 승인 (사용자, 2026-12-06) |
| v2 | T4 의존에 T3 추가(contract): T2 수락이 `MANIFEST.sha256` 겹침으로 "Index includes another task changes" hold. 실행 순서·기능·수용 기준 불변. 영향 task T3–T9 | 승인 (사용자, 2026-12-06) |
| v3 | T8·T9 Files에 `runtime-versions.test.mjs`·`installed-layout-golden.json` 추가(runtime 해시 pin·설치 golden 관례 갱신), T8에 `role-bridge-resume.test.mjs` 추가와 기존 단언 2곳(role-bridge-resume :366, role-routing-dispatch :876)을 새 원인 code 포함으로 갱신(contract, decision 불변). 영향 task T8·T9 | 승인 (사용자, 2026-12-06) |
| v4 | final 전체 회귀에서 `composite-instructions.test.mjs:229` 새 실패(T8 문서 문장의 `is recorded.`). 새 task T10으로 그 문장을 같은 의미의 `with a recorded \`started\` event`로 교체, 최종 검증 관련 테스트에 `composite-instructions` 추가(contract 아님, 문서 표현). 영향 task T10 | 승인 (사용자, 2026-12-06) |
