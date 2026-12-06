# TUI·`arc watch` 마우스 hover 힌트, watch 스크롤 최적화, ARC 후속 조치 설계

- 상태: 승인됨 (사용자, 2026-12-06)
- 깊이: Planned (짧은 설계 → 계획 → 계획 승인; 설계는 계획과 함께 커밋)
- 작성: Architect (설계 초안), 확정·저장: Orchestrator (사용자 선택 U1=흐린 배경 반영)
- 선행 설계: `docs/superpowers/specs/2026-12-06-tui-mouse-watch-fullscreen-design.md` (이 설계가 그 J1·J11 일부를 대체한다. 선행 파일은 수정하지 않는다.)

## 배경과 목표

사용자 요청: "클릭은 둘다 잘 되는것 같은데, 마우스가 해당 버튼 위에 있을 때 사용자에게 힌트를 줬으면 좋겠어. 예를 들어, 흐린 배경을 표시하거나 밑줄을 표시하는 등"

목표: TUI(`menu`, `text` 모드)와 `arc watch` 전체 화면에서 마우스 포인터가 클릭할 수 있는 대상 위에 있으면 흐린 배경으로 힌트를 표시한다. 클릭 동작, `--inline`/`--json` 출력, Shift(Option) 드래그 텍스트 선택은 바뀌지 않는다.

핵심 불변식: 힌트가 표시된 위치와 클릭하면 action이 일어나는 위치는 정확히 같다. hover와 click은 같은 대상 판정 함수(resolver)를 쓴다.

## 접근 방식 (Approaches)

| 안 | 렌더 | 결과 |
|---|---|---|
| A 밑줄 | SGR `4` | 제외 (사용자가 B 선택) |
| B 흐린 배경 | truecolor/256은 어두운 bg, 16색은 `100` | **선택** (사용자) |
| C 둘 다 | A+B | 제외 |

마우스 이동 보고: `?1003h`(any-motion) 선택. `?1002h`는 버튼을 누른 상태에서만 이동을 보고하므로 hover에 쓸 수 없다.

## 설계

1. **마우스 모드** (J1, 선행 J1 대체)
   - `MOUSE_ON = '\x1b[?1000h\x1b[?1003h\x1b[?1006h'`
   - `MOUSE_OFF = '\x1b[?1003l\x1b[?1000l\x1b[?1006l'`
   - 켜는 조건은 기존과 같다(alt screen 또는 watch 전체 화면). 1003을 지원하지 않는 터미널은 1000으로 클릭만 동작한다.
2. **파서** (J2, 선행 J11의 "motion 버림" 대체, `parseMouse`)
   - SGR `M`이면서 `code & 32`이면 `move {row,col}`(0-based). 버튼 비트와 수정자 비트(+4/+8/+16)는 무시한다.
   - wheel(64/65) 이벤트에 `row,col`을 추가한다(기존 소비자는 `direction`만 읽어 호환).
   - click(`code===0`), release(`m`), X10, pending 처리는 기존과 같다.
3. **TUI 대상 판정** (J3)
   - `interface.mjs`의 click 처리 로직(`clickedRow` → `rowActions` 열 범위 또는 `offset+index`)을 resolver로 추출하고 click과 hover가 함께 쓴다. 반환은 `{action,row,from,to}` 또는 `null`. 정확한 시그니처는 계획에서 정한다.
   - 대상: menu action 행(체크리스트 포함), `renderBody`의 `rowActions`(정수면 행 전체, 배열이면 D4 카드 열 범위, compact 다이어그램 행 포함), text 모드의 Save/Back.
   - 비대상: info/notice/footer/position 행, 잘린 행(`rowAt`이 null), `rowActions`가 null인 행, page 모드, busy 화면.
4. **표시 영역** (J4)
   - `screen.hover = {row, from?, to?}`를 받으면 `renderScreen`이 해당 줄에 hover 배경 run을 덧씌운다. 기존 run은 경계에서 나누어 배경만 바꾸고 글자색 등 다른 속성은 유지한다.
   - 메뉴·text 행: 범위(텍스트 열 +2)에서 앞뒤 공백과 box-drawing 문자(U+2500–U+257F)를 잘라 낸 글자 구간.
   - 다이어그램 카드: `from..to` 구간 전체(테두리 포함)를 칠해 카드 사각형 전체가 강조된다.
5. **selected와 겹칠 때** (J5): 키보드 selected 배경이 우선하고 그 줄에는 hover 힌트를 그리지 않는다.
6. **hover 상태와 해제** (J6)
   - TUI에서는 `move` 이벤트만 hover를 만든다. `move`가 아닌 모든 입력(키, wheel, click, text, paste, enter), resize, 새 `menu`/`text` 화면, busy 진입에서 hover를 지운다. 애니메이션 tick에서는 유지한다.
   - watch는 viewport가 pointer를 보관하고 frame에서 판정한다(J12).
7. **창 이탈** (J7): 터미널은 포인터가 창을 떠나는 것을 보고하지 않으므로 마지막 hover가 다음 입력·이동 때까지 남을 수 있다(알려진 한계). `?1004` focus 보고와 idle timeout은 기각.
8. **이벤트 양과 성능** (J8)
   - session은 직전 `move`와 같은 셀에서 온 `move`를 버린다.
   - interface는 resolver 결과가 바뀌지 않으면 렌더·출력하지 않는다.
   - 바뀌면 `render`가 아니라 `repaint` 경로를 쓴다(`render`는 `discardInput()`을 호출해 같은 청크의 다음 click을 잃을 수 있음).
9. **page/text 모드의 move** (J9): page 모드의 `move`, text 모드에서 대상이 바뀌지 않은 `move`는 다시 그리지 않는다(이동만으로 출력 폭주·입력 유실 방지).
10. **색 깊이** (J10)
    - hover role 배경: truecolor `[24,40,34]` 계열의 어두운 배경(계획에서 기존 팔레트와 맞춰 확정), 256색은 그에 대응하는 어두운 회색 계열, 16색은 `100`(bright black bg).
    - `colorDepth==='none'`(NO_COLOR): 힌트 없음. watch에서 `color`가 false이면 pill 힌트 없음. `TERM=dumb`: 마우스가 꺼져 있어 변경 없음.
11. **스타일 계약** (J11)
    - style run에 hover 배경을 표현하는 수단(예: hover role 또는 `bg` 속성)을 추가한다. `BASIC`에 hover role(16색 `100`)을 추가한다.
    - hover가 없으면 출력은 기존과 바이트 단위로 같다.
12. **watch** (J12)
    - viewport가 `pointer {row,col}`를 보관한다(예: `point(row,col)`, `unpoint()`).
    - `frame`이 pill 위치를 계산할 때 pointer가 pill 범위 안이면 pill을 hover 스타일로 그린다. pill은 평소 반전(`\x1b[7m`)이므로, hover 시에는 반전 대신 hover 배경으로 그려 상태 변화가 보이게 한다(정확한 SGR은 계획에서 확정).
    - `index.mjs`: `move`는 pointer만 갱신하고 pill hover 여부가 바뀔 때만 다시 그린다. wheel은 좌표로 pointer 갱신. 키 입력, resize, Ctrl-L은 pointer를 지운다. "이벤트가 하나라도 있으면 다시 그리기"를 "`move`가 아닌 이벤트가 있거나 hover가 바뀌었을 때"로 바꾼다.
    - 의존성 격리: watch 경로는 `lib/terminal/mouse.mjs`만 쓰고 `lib/tui/*`를 import하지 않는다.
13. **보존 사항** (J13)
    - inline/json/파이프/`TERM=dumb` 경로 출력은 바이트 단위로 같다.
    - 종료 해제는 기존 경로(TUI `dispose`, watch `stop`)의 `MOUSE_OFF`가 1003도 함께 해제한다.
    - Shift/Option 드래그는 터미널이 가로채므로 영향 없음. 수정자 없는 드래그는 `move`로만 처리된다.
14. **문서** (J14): 새 조작 없이 시각 효과만 추가되므로 help·docs는 바꾸지 않는다. 선행 spec 파일도 수정하지 않는다.

## 추가 범위: `arc watch` 스크롤 버벅임 최적화

사용자 요청(설계 승인 후 추가): "`arc watch`에서 스크롤 시 버벅임이 있는데 최적화하는 것도 포함해줘"

측정 근거(Orchestrator, HEAD 5b0153b8): 이벤트 5000개(각 1줄, 약 80열)를 쌓고 2000줄 위로 스크롤한 상태에서 `viewport.frame`(121열×51행)을 1000회 호출했더니 프레임당 평균 약 7.2ms가 걸렸다. CPU 프로파일 self time:
- `displayWidth`(`text-width.mjs`): 약 4.7s
- `clipFrameLine`(`viewport.mjs`): 약 1.3s
- `graphemeWidth`: 약 0.55s
- GC: 약 0.5s

`clipFrameLine`이 매 프레임 모든 보이는 줄을 grapheme 단위로 나누고, 글자마다 `displayWidth`(내부에서 다시 Segmenter 생성 순회)를 호출하는 것이 주 비용이다. 그 밖의 요인:
- 입력 청크마다 즉시 `drawFullscreen(true)`가 전체 프레임을 다시 쓴다. 트랙패드 관성 스크롤처럼 wheel이 연속으로 오면 같은 tick 안에서 여러 프레임을 계산하고 출력한다.
- 매 프레임 모든 행을 `\x1b[2K`+전체 내용으로 다시 쓴다(행 단위 비교 없음).
- `frame`이 맨 앞 entry부터 선형 탐색한다(5000개 기준 부차적).

설계:
- **P1 줄 자르기 비용 제거**
  - `clipFrameLine`은 폭 계산 결과를 재사용한다. 예: entry 줄을 렌더할 때 폭을 함께 저장하거나, 레이아웃 폭 기준으로 잘린 결과를 캐시한다.
  - 줄 폭이 `maxWidth` 이하인 대다수 줄은 grapheme 순회 없이 그대로 통과시킨다. ASCII-only 빠른 경로도 허용한다.
  - grapheme 순회 안에서 `displayWidth` 대신 grapheme 폭 함수를 직접 쓴다.
  - 결과 바이트는 현재 `clipFrameLine`과 같아야 한다(F3 보존).
- **P2 다시 그리기 합치기**: 입력 처리 후 즉시 그리지 않고, 한 번의 비동기 tick(예: `setImmediate`, 또는 약 16ms 상한 스케줄)으로 미뤄 같은 시점의 연속 wheel·move를 프레임 1장으로 합친다. 종료(`stop`) 뒤에는 예약된 그리기가 실행되지 않아야 한다.
- **P3 변경 행만 출력**: 직전 프레임과 행 단위로 비교해 바뀐 행만 커서 이동 후 다시 쓴다. resize, Ctrl-L, 처음 그리기에서는 전체를 다시 쓴다. 출력은 기존처럼 `?2026h`/`?2026l`로 감싼다.
- **P4 (선택)** `frame`의 시작 entry 탐색을 누적 줄 수 기반으로 줄인다. 측정상 효과가 미미하면 생략한다.
- **목표(수용 기준)**: 같은 벤치마크 조건에서 `frame` 평균 1ms 이하. 연속 wheel 이벤트 N개를 한 청크로 받으면 출력 write는 1회. 바뀌지 않은 행은 다시 쓰지 않는다(spinner·hover만 바뀐 경우 출력 바이트가 전체 프레임보다 작고, 바뀐 행이 없으면 쓰지 않음). 스크롤 시에는 본문 행이 대부분 바뀌므로 바이트 감소를 요구하지 않는다(DECSTBM/SU·SD 스크롤 영역 이동은 터미널 호환성 위험으로 제외).
- 동작 불변: 스크롤 위치, pill 위치·클릭, 리사이즈 재줄바꿈, 종료 재출력, `--inline`/`--json` 출력은 바뀌지 않는다. 휠 한 칸 3줄(J4 선행)도 유지한다.

## 추가 범위: ARC 후속 조치 FU-1·FU-2

사용자 요청(계획 검토 중 추가): "아까 후속 수정 건도 포함해서 같이 진행해". 대상은 직전 워크플로 handoff의 FU-1, FU-2. 설계 초안은 Architect가 작성했다.

### FU-1: native dispatch 시작·완료 기록 누락 진단 (U3=비차단 진단 + 문서)

사실: runtime은 native route lease를 `observe started`(`nativeAgentId`)가 있어야 시작된 것으로 본다(`lib/runtime/role-routing.mjs:362-364`). Reviewer correction loop 판정(`:391-398`)은 started Reviewer를 요구하므로, 기록이 빠지면 `final_tester_required`(`:406`)와 `duplicate_dispatch`(`:518-525,543`)로 거부된다. 두 사유의 releaseCondition(`lib/runtime/role-dispatch-policy.mjs:100,105`)은 실제 원인(이전 native lease 미기록)을 가리키지 않는다.

설계:
- `prepareRoleDispatch`가 `listLeases` 직후 같은 workflowId에서 `route==='native'`, `state==='reserved'`, `nativeAgentId===null`이고 이번 요청 이전에 생성된 lease를 찾는다.
- 결과에 항상 `unobservedNative: [{dispatchId, role, taskId, createdAt}]`(최대 20건)를 붙인다. allow/hold/deny 판정은 바꾸지 않는다.
- 그 lease가 이번 거부의 원인이면(같은 task·role로 `duplicate_dispatch`, 또는 Reviewer 요청의 `final_tester_required`에서 완료된 final Tester 이후 생성된 미시작 Reviewer lease) 사유 `prior_native_lease_unobserved`를 함께 붙이고 dispatchId를 명시한다.
- `RELEASE_CONDITIONS`에 새 코드 추가(`reason()`은 미등록 코드에 throw). 문구: 나열된 native dispatch에 started(`nativeAgentId`) 뒤 completed/failed를 기록하거나, 실행하지 않았으면 cancelled를 기록한 뒤 다시 prepare.
- 미시작 Reviewer를 correction loop 근거로 인정하지 않는다(초기 리뷰 수행 증거가 없어 게이트 약화).
- 문서 `shared/skill/references/coordination-common.md`의 native `observe` 절차에 "spawn 직후 started, 반환 직후 terminal 이벤트를 기록하고, 기록 전에는 같은 workflow의 다음 prepare를 하지 않는다", "Reviewer correction loop는 started 기록으로 인정된다"를 추가한다. 고정(pinned) 문장은 수정하지 않는다.

### FU-2: follow-up task 거부 원인 메시지 (U4=원인 메시지 + 절차 문서)

사실: runtime은 이미 문서 규칙대로 동작한다. `followUp:{findingIds}`·`requiredChecks:[]`로 등록한 follow-up task는 Tester 없이 Reviewer recheck로 수락된다(`lib/runtime/verification.mjs:148-156`, `lib/runtime/acceptance.mjs:26-36`). 실패 시 메시지가 일반 문구 하나(`verification.mjs:149-156`, `:189`)여서 원인을 알 수 없다.

설계:
- `verification.mjs` follow-up 등록 실패 메시지를 원인별로 나눈다: 커밋되지 않은 plan task 목록, finding이 final-review 출처가 아님, `requiredChecks`가 비어 있지 않음, finding이 이미 다른 follow-up task에 속함 등.
- `:189` 메시지를 role 불일치(“final-review 지적은 followUp task와 Reviewer recheck를 쓴다” 안내 포함), Orchestrator와 같은 actor, 독립성 위반으로 나눈다.
- hold category 문자열(`task-contract`, `verification-independence`)은 유지한다.
- 문서 `verification-common.md`의 followUp 계약에 순서(final review를 cooperative `review`로 기록 → finding open → follow-up task 등록 → Implementer resolve → Reviewer recheck → 수락)를 명시하고, `commit-common.md`의 follow-up task 언급에서 그 절로 연결한다.
- runtime 수락 조건과 독립 검증 요건은 바꾸지 않는다.

### 공통

- `shared/skill/runtime/*`는 `scripts/update-runtime-assets.mjs`로 재생성하고 직접 편집하지 않는다.
- 4개 플랫폼 `SKILL.md`, `lib/policy/role-policy.json`은 변경하지 않는다(규칙 불변, 절차 설명만 보완).
- 계약 변경: prepare-dispatch 출력에 `unobservedNative` 필드와 reason code 추가(추가만), verification hold 메시지 문자열 변경.
- 설치본 `~/.claude/skills/arc/runtime`은 재설치 전까지 바뀌지 않는다.
- hover·스크롤 작업과 겹치는 파일은 `MANIFEST.sha256`(재생성)뿐이다.

## 결정 목록 (Decision inventory)

사용자 결정:
- U1. 힌트 모양: 흐린 배경.
- 이 설계 승인.
- U2. `arc watch` 스크롤 버벅임 최적화를 범위에 포함.
- U3. 후속 조치 FU-1·FU-2를 범위에 포함. FU-1은 비차단 진단 + 문서.
- U4. FU-2는 원인 메시지 + 절차 문서(runtime 조건 불변).

작성자 판단: 위 J1–J14, P1–P4, FU 설계의 진단 대상 한정(reserved 미시작 lease), 보고 최대 20건, 미시작 Reviewer 불인정, hold category 유지, 플랫폼 SKILL.md 불변.

열린 결정: 없음.

## 위험

- 비정상 종료(SIGKILL 등)로 1003이 켜진 채 남으면 셸에서 마우스를 움직이기만 해도 이스케이프 문자가 출력된다. 정상 종료와 시그널 경로는 기존 handler가 처리한다.
- 밝은 테마에서는 흐린 배경이 어두운 막대처럼 보일 수 있다(사용자가 감수하고 선택).
- Terminal.app의 1003 지원, tmux(`mouse on`) 중계는 수동 확인이 필요하다.

## 파일 및 계약 변경 표기

변경:
- `lib/terminal/mouse.mjs`: `MOUSE_ON`/`MOUSE_OFF` 문자열, `move` 이벤트, wheel 좌표(이벤트 계약 확장).
- `lib/tui/terminal.mjs`: hover 배경 출력, hover role, 같은 셀 `move` dedupe, 이벤트 주석.
- `lib/tui/render.mjs`: `screen.hover` overlay(screen 계약 확장).
- `lib/tui/interface.mjs`: resolver 추출, menu/text hover 상태와 `repaint` 경로, page/text의 `move` 무시.
- `lib/watch/viewport.mjs`: pointer API, pill hover 스타일.
- `lib/watch/index.mjs`: `move` 처리, 조건부 다시 그리기, pointer 해제.
- `MANIFEST.sha256`: 해당 파일이 목록에 있으면 재생성.
- 테스트: `tests/node/tui-terminal.test.mjs`, `tests/node/tui-terminal-pty.test.mjs`, `tests/node/watch-cli.test.mjs`의 MOUSE 문자열 단언 갱신, hover 테스트 추가(파일은 계획에서 확정).

변경 없음: `lib/tui/setup.mjs`, `lib/tui/custom-preset.mjs`(기존 `rowActions` 재사용), `tests/node/terminal.test.mjs`(격리 조건 유지, 수정 없이 통과), help·docs, 선행 spec.

## 검증

1. `parseMouse`: `\x1b[<35;10;5M` → `move{row:4,col:9}`, 32/33/34와 수정자 조합도 `move`, `…m` 무시, `0` click 유지, `64` wheel에 `direction`과 좌표, pending·X10 회귀 없음.
2. `MOUSE_ON`/`MOUSE_OFF` 정확한 문자열, TUI `dispose`와 watch 종료가 `MOUSE_OFF`를 쓰는지.
3. render: 메뉴 행 hover run, selected 줄에서는 hover 없음, 카드는 `from..to` 전체, hover 없으면 기존 프레임과 바이트 동일, depth `none`이면 영향 없음.
4. interface: 여러 좌표에서 hover 대상 존재 여부와 click action 반환이 일치(menu, D4, text), 같은 대상 위 `move`는 render/repaint 0회, `move`+click 같은 청크에서 click 처리, 키 입력 후 hover 해제, page 모드 `move` 출력 0.
5. watch: pill 진입·이탈 시 각 1회 다시 그림, pill 안 이동은 다시 그리지 않음, color off이면 hover 스타일 없음, inline/json 기존 테스트 바이트 동일, 격리 테스트 통과.
6. 수동 확인: iTerm2, Terminal.app, Ghostty, VS Code 터미널, tmux에서 힌트 표시, Shift/Option 드래그 선택, 종료 후 셸에서 마우스 이동 시 문자 누출 없음.
