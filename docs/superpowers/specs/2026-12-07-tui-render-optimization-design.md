# TUI 렌더링 최적화 설계

- 상태: 승인됨 (2026-12-07, 사용자 "승인")
- 깊이: Planned (짧은 설계 → 계획 → 계획 승인; 설계는 계획과 함께 커밋)
- 작성: Architect, 저장·검토: Orchestrator
- 기준: branch `perf/tui-render-optimization`, HEAD `1a5e2f59`

## 배경과 목표

사용자 요청: Scouter 정적 조사(측정은 하지 않음)에서 찾은 TUI 최적화 4건을 모두 진행("1~4번 모두 진행해").

현재 사실:
- `lib/tui/terminal.mjs` `draw()`는 프레임 문자열이 조금이라도 다르면 모든 줄(`\x1b[2K`+줄+`\n`)을 다시 쓴다. `repaint`이면서 프레임이 완전히 같을 때만 쓰기를 건너뛴다.
- 메뉴 루프(`lib/tui/interface.mjs:42-56`)는 매 tick(80ms, wordmark 애니메이션·pulse·hover)마다 `info`/`notice`를 다시 줄바꿈하고, `renderScreen`과 `formatLine`을 모든 줄에 다시 실행한다.
- `renderScreen`의 `add()`는 호출할 때마다 `[...visible[line]]`을 새로 만든다. wordmark 줄은 글자마다 `add`를 부르므로 줄당 O(n²)이다. 같은 스타일 run을 합칠 때 `JSON.stringify`로 색을 비교하고, `draw()`는 줄마다 `styles.find`를 실행한다.
- setup 도식(`diagramRows`)은 tick마다 흐름 애니메이션(`flowElapsed`)만 바뀌는데도 카드·버스·줄 조립·`flowSteps`를 매번 처음부터 다시 계산한다.

목표: 터미널에 보이는 결과는 그대로 두고, tick당 CPU 사용과 쓰는 바이트를 줄인다.
비목표: 화면 모양·색·레이아웃·입력 동작 변경, 새 키 바인딩, watch 화면(`lib/watch/*`) 최적화, `setup.mjs`의 `controlsFor`·`diagramActions` 최적화(측정에서 병목으로 나올 때만 별도 요청으로 다룸).
안티 목표: 출력 차이(1바이트라도 의도하지 않은 차이), 클릭·hover 좌표 어긋남, 오래된 캐시 내용이 화면에 남음.

## 접근 방식 (Approaches)

| 항목 | 안 | 결과 |
|---|---|---|
| 1 | A. `render`는 전체 쓰기, `repaint`(tick·hover)만 바뀐 줄 쓰기 | **선택**(작성자 판단 J1): 성능에 중요한 경로는 tick이고 tick은 `repaint`를 쓴다. 키 입력과 화면 전환이 곧 전체 다시 그리기이므로 다른 프로그램이 남긴 출력이 오래 남지 않는다 |
| 1 | B. `render`와 `repaint` 모두 바뀐 줄만 쓰기 | 제외: 키 입력 속도의 경로에서는 얻는 것이 작고, 다른 출력이 남는 시간이 길어지며, 기존 바이트 단위 테스트가 바뀐다 |
| 1 | C. B에 Ctrl-L 전체 다시 그리기 추가 | 제외: 새 키와 계약이 생긴다. A를 쓰면 필요 없다 |
| 2 | A. `render.mjs` 안의 순수 함수 memo(입력 문자열과 columns를 키로 사용) | **선택**(J4): 키가 실제 입력이라 stale 위험이 없고 모든 호출처(interface, renderScreen, setup)에 적용된다 |
| 2 | B. 메뉴 루프 안에서 직전 tick의 결과 재사용 | 제외: `info`/`notice` 함수의 반환이 바뀌는지 판단하려면 결국 내용을 비교해야 하고, 적용 범위가 interface 한 곳뿐이다 |
| 4 | A. `diagramRows` 안에 단일 항목 memo(`flowElapsed`를 뺀 모든 입력을 키로 사용) + `flowSteps` memo | **선택**(J7): `setup.mjs`를 바꿀 필요가 없다 |
| 4 | B. setup `renderBody` closure에 캐시 | 제외: 무효화 키를 setup이 따로 관리해야 하고 diagram 내부 구조가 바깥으로 드러난다 |

## 설계

### 항목 3. 줄 단위 중복 제거 (`render.mjs` 100-156, `terminal.mjs` 15-39·88)
- `renderScreen` 루프에서 줄마다 code point 배열과 길이를 한 번만 만든다. selected/hover padding으로 `visible[line]`이 늘어나면 캐시한 길이도 함께 갱신한다. `add()`가 쓰는 상한은 지금과 똑같이 padding을 반영한 code point 길이여야 한다.
- run 병합 조건의 `JSON.stringify(fg/bg)`를 요소 비교(`a===b`, 또는 두 배열의 길이와 각 요소가 모두 `===`)로 바꾼다. 색 값은 유한한 숫자 배열이거나 undefined라고 가정한다.
- `draw()`는 `styles`를 줄 index 배열로 한 번 바꾼 뒤 조회한다(`styles.find` 제거).
- `formatLine`의 `[...line]`은 지금처럼 한 번만 만든다. 외부 계약(`formatLine(line,style,depth)`)은 바꾸지 않는다.
- 불변식: style run은 code point index, 레이아웃은 cell 폭을 쓴다. `renderScreen` 반환값(`text`, `styles`, `rowAt`, `selectionEnabled`)과 `formatLine` 출력이 바이트 단위로 같다.

### 항목 2. `cellWidth` 빠른 경로와 줄바꿈 memo (`render.mjs:10, 20-41`)
- `cellWidth`: `character.length===1 && character.charCodeAt(0)<0x300`이면 바로 1을 반환한다. U+0300 아래에는 Mark나 특수 폭 문자가 없으므로 결과가 같다. 여러 글자 문자열이나 빈 문자열은 기존 경로로 계산한다.
- `wrapDetailRow(row,columns)`: `typeof row==='string'`일 때만 `(정규화한 columns, row)`를 키로 결과를 memo한다. 크기 제한이 있는 Map을 쓰고 상한(예: 512)을 넘으면 비운다. 호출한 쪽이 결과를 고쳐도 캐시가 오염되지 않도록, 공개 함수 `wrapDetailRow`는 배열과 줄 객체의 얕은 복사본을 반환한다. `wrapDetailRows`는 내부적으로 복사 없이 `text`만 읽는다.
- 메뉴 루프는 지금처럼 `info`/`notice` 함수와 `renderBody`를 매 tick 호출한다. 비용은 memo가 흡수한다.
- 불변식: 모든 입력에서 반환값이 기존과 깊은 비교로 같다. 줄바꿈 결과는 오직 `(row, columns)`로 정해진다.

### 항목 1. 바뀐 줄만 쓰기 (`terminal.mjs` `draw()` 86-97)
- 직전 프레임을 줄별 문자열 배열(`'\x1b[2K'+formatLine(...)`)로 보관한다.
- 바뀐 줄만 쓰는 경로는 아래 조건을 모두 만족할 때만 쓴다. 하나라도 어긋나면 지금의 전체 쓰기를 그대로 쓴다.
  - `repaint` 호출이다(`render`는 항상 전체 쓰기, J1).
  - 직전 프레임이 있다(리사이즈 때 `lastFrame` 초기화는 유지).
  - 줄 수가 직전과 같다(J2).
  - 이번 `originRow===0`이고 직전 `lastOriginRow===0`이다. 스크롤 조건(`originRow=-1`)이 생긴 직후에는 줄의 실제 화면 위치가 밀려 있으므로 전체 쓰기로 돌아간다.
- 쓰기: 커서는 마지막 줄 아래 N(=줄 수)행 0열에 있다. 첫 번째로 바뀐 줄 i까지 `\x1b[{N-i}A\r`로 올라간 뒤, 바뀐 줄은 `'\x1b[2K'+줄+'\n'`로 쓰고, 바뀌지 않은 줄이 이어지는 구간은 `\x1b[{k}B`로 건너뛴다. 끝나면 `\x1b[{N-마지막-1}B`로 N행에 돌아간다. 출력 전체를 `\x1b[?2026h … \x1b[?2026l`로 감싸 한 번에 write한다.
- 바뀐 줄이 하나도 없으면 아무것도 쓰지 않는다(지금의 `repaint` 조기 반환을 일반화, J3).
- `originRow`/`rowAt` 계산식과 반환값은 바꾸지 않는다. 그래서 `menuTarget`/`textTarget`의 클릭·hover 좌표는 영향을 받지 않는다. `render`에서 입력을 버리는 동작과 `repaint`에서 입력을 유지하는 동작도 그대로 둔다.
- inline 모드(`TERM=dumb`): tick이 없고 마우스도 꺼져 있어 `repaint`는 드물게만 쓰인다. 커서 상대 이동만 쓰므로 alt 화면이 아니어도 같은 방식이 동작한다.
- 다른 프로그램이 남긴 출력(수용된 트레이드오프, watch 변경 행 출력 설계 `2026-12-06-tui-mouse-hover-design.md` P3와 같은 성격): 다른 출력이 섞여 들어오면 그 줄이 바뀌거나 다음 `render`(키 입력, 화면 전환) 또는 리사이즈가 일어날 때까지 바뀌지 않은 줄에 남을 수 있다. 현재 TUI에는 Ctrl-L이 없다(`\x0c`는 제어 문자로 버려짐). A안에서는 키를 한 번 누르면 전체를 다시 그리므로 새로 추가하지 않는다(J1).

### 항목 4. setup 도식 캐시 (`diagram.mjs` 36-65, 104-144, 217-303)
- `diagramRows`는 `flowElapsed`(와 쓰이지 않는 `blink`)를 뺀 입력으로 단일 항목 memo를 둔다. 키 구성:
  - `roleRows` 각 행의 `role`/`platform`/`model`/`effort` 내용(참조가 아니라 내용)
  - `columns`, `rows`, `selectedRole`, `blocked` 내용, `footerRows`
  - `registry` 참조
- 캐시에 저장하는 것: 모드, geometry, 흐름을 칠하기 전의 `lines`(`tierRows`가 `paintFlow` 직전에 만든 값), `selectedRow`, compact/guard 결과.
- tick마다 하는 일: 캐시한 `lines`를 `lines.map(line=>({...line}))`로 복사하고, 복사본에만 `paintFlow`를 적용한다. `paintFlow`는 `line.spans`만 새 배열로 바꾸고 span 객체는 고치지 않는다. 그 뒤 `result()`로 반환할 배열을 새로 만든다.
- `flowSteps(geometry,index)`는 geometry 객체를 키로 하는 WeakMap(값은 index별 Map)으로 memo한다.
- `setup.mjs`는 바꾸지 않는다. 같은 줄의 `wrapDetailRows(notices)`는 항목 2의 memo가 처리한다.
- 불변식: 같은 입력이면 `diagramRows` 반환값이 기존과 깊은 비교로 같다. 이전 tick에 칠한 흐름이 다음 tick 결과에 섞이지 않는다.

## 출력 동일성 검증
- 기존 테스트(`tests/node/tui-terminal.test.mjs`, `tui-render.test.mjs`, `tui-app.test.mjs`, `tui-setup.test.mjs`, `tui-action-rows.test.mjs`, `tui-custom-preset.test.mjs`, `tui-terminal-pty.test.mjs`, `tui-app-pty.test.mjs`, `tui-package-consumer.test.mjs`)는 수정하지 않고 그대로 통과해야 한다. 기존 바이트 단위 단언(예: `tui-terminal.test.mjs:270`, `:428`)은 `render` 경로라 A안에서도 바뀌지 않는다.
- 기준선 비교 하네스(커밋하지 않음, scratchpad, J5): `git show 1a5e2f59:<path>`로 받은 기준선 `render.mjs`/`terminal.mjs`/`diagram.mjs` 복사본과 새 구현에 같은 입력 묶음을 넣고 결과를 비교한다.
  - 입력 묶음: wordmark full/compact, frame 0..35, selected+padding, hover(행 전체/범위), status/platform-status/diagnostic 톤, notices, footer, 도식 full/compact/guard, 여러 columns·rows·`flowElapsed` 순서.
  - 비교 대상: `renderScreen` 반환값, `formatLine` 출력(none/16/256/truecolor), `diagramRows` 반환값, `cellWidth`(U+0000..U+FFFF 전체와 보조 평면 샘플, `''`, 여러 글자 문자열).
- 새 커밋 테스트:
  - 항목 1: 테스트 안에 `\x1b[2K`, `\x1b[nA`, `\x1b[nB`, `\r`, `\n`, 텍스트, 스크롤만 해석하는 작은 화면 모델을 둔다. 전체 쓰기와 바뀐 줄 쓰기를 차례로 적용한 최종 화면이 같은지 확인한다. 바이트 단언도 추가한다:
    - 한 줄만 바뀐 `repaint`는 그 줄만 쓴다.
    - 바뀐 줄이 없으면 아무것도 쓰지 않는다.
    - 줄 수가 바뀌거나, `originRow=-1`이거나, 리사이즈 뒤이거나, `render`이면 전체를 쓴다.
    - `originRow`/`rowAt`이 기존과 같다.
  - 항목 2: `cellWidth`를 기존 식과 대조하는 범위 테스트. `wrapDetailRow` 결과를 고쳐도 다음 호출 결과가 바뀌지 않는지 확인한다.
  - 항목 4: 같은 입력에서 `flowElapsed` t0→t1로 호출한 결과(캐시 적중)와, 다른 입력을 한 번 거친 뒤 t1로 호출한 결과(캐시 미스)가 같은지 확인한다. 입력(모델, 선택, columns, blocked)을 바꾸면 결과가 새로 계산되는지도 확인한다.
- `MANIFEST.sha256`: `lib/tui` 파일이 목록에 있으므로 마지막에 `node scripts/update-manifest.mjs`로 한 번 다시 생성한다.

## 측정 (선택, 커밋하지 않음, J6)
scratchpad 벤치 스크립트로 가짜 TTY(쓴 바이트 수 집계)에서 wordmark 메뉴와 setup 도식 화면을 N tick 돌린다. 작업 전후에 tick당 평균 ms와 tick당 쓴 바이트를 기록하고, 결과 수치는 완료 보고에 싣는다.

## 작업 분해 (순서와 이유)
1. T0 기준선: 기준선 비교 하네스와 벤치 기준값을 만든다(scratchpad).
2. T1 항목 3: `render.mjs`와 `terminal.mjs:88`. 출력이 같아야 하는 순수한 변경이라 위험이 가장 낮다. 항목 1과 `terminal.mjs` `draw()`의 같은 줄을 고치므로 먼저 끝낸다.
3. T2 항목 2: `render.mjs`(T1과 같은 파일이라 순서대로). 항목 4가 쓰는 `cellWidth`/`wrapDetailRows`가 먼저 정리된다.
4. T3 항목 1: `terminal.mjs` `draw()`. T1의 줄 index 구조 위에 줄별 프레임 배열을 얹는다.
5. T4 항목 4: `diagram.mjs`. T2 다음이면 되고, 파일과 테스트가 T3과 겹치지 않으므로 T3과 병렬로 진행할 수 있다.
6. T5 마무리: MANIFEST 재생성, 전체 테스트, 하네스·벤치 재실행.

## 위험
- R1 바뀐 줄 쓰기의 커서 위치 오류: 스크롤이 생긴 프레임 직후나 줄 수가 바뀔 때 생긴다. 조건을 보수적으로 두고 화면 모델 테스트로 막는다.
- R2 다른 프로그램의 출력이 남음: 수용한 트레이드오프이며, 다음 `render`나 리사이즈 때 지워진다.
- R3 memo 결과를 호출한 쪽이 고치는 aliasing: 복사본을 반환하고 테스트로 확인한다.
- R4 `registry`를 제자리에서 고치면 도식 캐시가 stale해진다: registry는 정적 설치 레지스트리이므로 참조를 키로 쓰는 것을 수용한다.
- R5 `render.mjs` 모듈 수준 memo 메모리: 상한을 두어 막는다.

## 수용 기준
- 항목 1: `repaint`에서 줄 하나만 바뀌면 그 줄과 커서 이동만 쓴다. 바뀐 줄이 없으면 쓰지 않는다. 전체 쓰기로 돌아가는 조건 5가지(`render`, 직전 프레임 없음 또는 리사이즈, 줄 수 변경, 이번 `originRow=-1`, 직전 `originRow=-1`)를 테스트로 확인한다. 화면 모델 기준 최종 화면이 전체 쓰기와 같다. `?2026h/l`로 감싼다. 클릭·hover 좌표가 기존 테스트에서 바뀌지 않는다.
- 항목 2: 범위 테스트에서 `cellWidth` 결과가 같다. `wrapDetailRow`/`wrapDetailRows` 결과가 같고 aliasing이 없다. `renderBody`와 `info`/`notice` 함수가 매 tick 계속 호출된다.
- 항목 3: 하네스 입력 묶음 전체에서 `renderScreen` 반환값과 `formatLine` 출력이 기준선과 바이트 단위로 같다. `JSON.stringify`와 줄별 `styles.find`가 남아 있지 않다.
- 항목 4: 하네스와 새 테스트에서 `diagramRows` 반환값이 기준선과 같다. 흐름 칠하기가 다음 tick에 섞이지 않는다. 입력이 바뀌면 새로 계산한다.
- 공통: 기존 TUI 테스트를 수정 없이 통과하고, MANIFEST를 다시 생성하며, 벤치 전후 수치를 보고한다.

## 결정 목록 (Decision inventory)

사용자 결정:
- 1~4번 모두 진행("1~4번 모두 진행해").
- 항목 1에서 다른 프로그램의 출력이 바뀌지 않은 줄에 남을 수 있음을 수용(설계 승인으로 확정).
- 이 설계 승인(대기).

작성자 판단:
- J1. 바뀐 줄 쓰기는 `repaint`에만 적용하고 `render`는 전체 쓰기를 유지한다. Ctrl-L은 추가하지 않는다. 이유: 성능에 중요한 경로는 tick이고, 키 입력이 전체 다시 그리기 역할을 하며, 기존 바이트 테스트가 유지된다.
- J2. 줄 수가 바뀌면 전체 쓰기로 돌아간다. 이유: 지우는 줄과 스크롤을 함께 계산하는 기존 로직을 그대로 쓰는 편이 안전하고, tick 사이에는 대부분 줄 수가 같다.
- J3. 바뀐 줄이 없으면 아무것도 쓰지 않는다(동기화 출력 쌍도 생략). 이유: 출력할 내용이 없고, 지금의 `repaint` 조기 반환과 같은 의미다.
- J4. 줄바꿈 memo는 `render.mjs`의 순수 함수 memo로 둔다. 크기 상한을 두고, 공개 함수는 복사본을 반환한다. 이유: stale 위험이 없고 모든 호출처에 적용된다.
- J5. 기준선 비교 하네스는 scratchpad에만 두고 커밋하지 않는다. 커밋 테스트는 불변식과 대조 테스트로 둔다. 이유: 기준선 복사본을 저장소에 두면 유지보수 부담만 생긴다.
- J6. 벤치 스크립트는 커밋하지 않고 수치만 보고한다. 이유: 저장소 계약을 늘리지 않는다.
- J7. 도식 캐시는 `diagram.mjs` 안의 단일 항목 memo로 두고, 키는 `roleRows`·`blocked`의 내용과 `registry` 참조로 만든다. 이유: `setup.mjs`를 바꾸지 않아도 되고, 내용으로 비교하면 제자리 수정에도 안전하다.
- J8. `controlsFor`·`diagramActions`는 최적화하지 않는다(비목표). 이유: 요청 범위 밖이다.

이미 답한 것: 범위(1~4), 출력 동일성 요구, `?2026h/l` 유지, `render`/`repaint` 구분 유지, inline 지원.

열린 결정: 없음.

## 파일 및 계약 변경 표기

변경:
- `lib/tui/terminal.mjs`: `draw()`의 줄별 프레임 보관과 바뀐 줄 쓰기(항목 1), 줄 index style 조회(항목 3). 공개 반환 계약은 그대로다.
- `lib/tui/render.mjs`: `cellWidth` 빠른 경로와 `wrapDetailRow` memo(항목 2), `renderScreen` 줄별 code point 캐시와 색 요소 비교(항목 3). export 시그니처와 반환값은 그대로다.
- `lib/tui/diagram.mjs`: `diagramRows` memo, `flowSteps` memo, 복사본에 `paintFlow` 적용(항목 4). export 계약은 그대로다.
- 테스트: `tests/node/tui-terminal.test.mjs`(항목 1), `tests/node/tui-render.test.mjs`(항목 2·3), `tests/node/tui-setup.test.mjs` 또는 새 `tests/node/tui-diagram.test.mjs`(항목 4, 계획에서 정함).
- `MANIFEST.sha256`: 재생성.

변경 없음:
- `lib/tui/interface.mjs`: 비용을 `render.mjs` memo가 흡수하고, `menuTarget`/`originRow` 사용도 그대로다.
- `lib/tui/setup.mjs`: 캐시가 `diagram.mjs` 안에 있다.
- `lib/watch/*`, `lib/terminal/mouse.mjs`, `lib/color/palette.mjs`: 범위 밖이다.
- 문서(`docs/harness-operation*.md`): 사용자에게 보이는 동작이 바뀌지 않는다.
