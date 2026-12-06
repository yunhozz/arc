# TUI 마우스 지원과 `arc watch` 전체 화면·Jump to bottom 설계

- 상태: 승인됨 (사용자, 2026-12-06; D3·D4 사용자 결정 반영)
- 깊이: Planned (짧은 설계 → 계획 → 계획 승인; 설계는 계획과 함께 커밋)
- 작성: Architect (설계 대화), 저장·검토: Orchestrator

## 배경과 목표

사용자 요청: "TUI 및 `arc watch` 화면에서 Claude Code CLI처럼 마우스 클릭이 가능하도록 해줘. `arc watch`에도 클로드코드와 마찬가지로 `Jump to bottom (click)` 추가해서 사용자가 스크롤을 위로 올려 아래 내용이 생략되었을 때 띄우도록 해줘."

이유(사용자 원문): "`arc watch` 기능 특성상 이전 기록을 볼 일이 많고, 이에 따라 위로 스크롤하는 일이 잦아서 계속 아래로 내려야하는 불편함이 있음"

현재 사실:
- TUI 세션(`lib/tui/terminal.mjs` `createTerminalSession`)은 alt screen(`TERM!=dumb`)·raw mode·bracketed paste를 쓰지만 마우스 트래킹은 꺼져 있다. 알 수 없는 CSI는 버리며, 정규식(`terminal.mjs:94`)이 SGR 마우스의 `<` 파라미터를 매칭하지 못해 텍스트로 샐 수 있다.
- `arc watch` 본 스트림(`lib/watch/index.mjs` `followWatch`)은 메인 버퍼에 append 출력하고 터미널 자체 스크롤백에 의존한다. 따라서 앱은 사용자의 스크롤 위치를 알 수 없고 Jump to bottom을 띄울 수 없다.

## 접근 방식 (Approaches)

| 안 | 내용 | 결과 |
|---|---|---|
| A | watch를 기본적으로 전체 화면(alt screen, 앱 소유 스크롤)으로 바꾸고 `--inline`으로 기존 방식 유지 | **선택** (사용자: "A로 진행해줘") |
| B | 기본은 그대로, `--fullscreen`일 때만 전체 화면 | 제외: 자주 겪는 불편이 기본 상태에 남음 |
| — | append 유지 + 표시만 추가 | 불가: 앱이 스크롤 위치를 알 수 없고, 메인 버퍼에서 마우스 트래킹을 켜면 네이티브 휠 스크롤이 깨짐 |
| — | 키 입력 시 터미널 자동 바닥 이동에 의존 | 제외: 터미널마다 다르고 클릭·표시 요구 불충족 |

## 설계

### 1. TUI 메뉴 마우스 지원
- 메뉴 줄 클릭: 그 줄 선택 + 실행(Enter와 동일).
- 체크리스트: 클릭한 항목 토글.
- 텍스트 입력 화면: 클릭은 줄 선택만.
- 휠: 메뉴·체크리스트·텍스트에서 ↑/↓와 동일, page 모드에서는 스크롤.
- busy 상태에서는 마우스 입력 무시.
- `lib/watch/menu.mjs`, `lib/watch/worktree-menu.mjs`의 선택 화면은 같은 세션·interface를 쓰므로 그대로 상속한다.
- `renderBody`로 화면을 직접 그리는 메뉴(custom preset 플랫폼 선택, 좁은 터미널의 모델·effort 메뉴, setup 도식 화면)도 클릭을 지원한다. `renderBody`가 body 줄 → action index 매핑(`rowActions`)을 함께 돌려주고, interface가 이를 써서 클릭을 선택+실행으로 처리한다(D3). 한 줄에 여러 항목이 놓인 행은 열 범위별 action으로 매핑해 클릭한 위치의 항목을 실행한다(D4).

### 2. `arc watch` 전체 화면

```
 arc watch 0.7.x  ...brief...
 12:01 claude  ...
 12:03 codex   task T2 started
              [ ↓ Jump to bottom (click) ]
 ⠋ watching ~/project/arc
```

- 맨 아래에 있을 때는 새 이벤트를 자동으로 따라간다.
- 위로 스크롤해 아래 내용이 가려져 있는 동안에는 화면이 그 자리에 머물고 **항상** `Jump to bottom (click)` 표시가 나타난다. 표시 클릭 또는 End 키로 맨 아래로 돌아간다.
- 키: 휠, ↑/↓(1줄), PgUp/PgDn(1페이지), Home(맨 위), End(맨 아래), Ctrl-C(종료), Ctrl-L(화면과 기록 비우기).
- 리사이즈 시 새 폭으로 다시 줄바꿈한다.
- 종료 시 쌓인 기록을 메인 버퍼에 다시 출력해 종료 후에도 기록이 남는다.
- `--inline`, `--json`, 비 TTY 출력, `TERM=dumb`에서는 지금과 똑같이 동작한다.
- 화면 안 드래그 텍스트 선택은 Shift(iTerm2는 Option)를 누른 채 드래그해야 하며, help와 문서에 명시한다.

## 결정 목록 (Decision inventory)

사용자 결정:
- 접근안 A.
- 이 설계 승인.
- D3 (계획 단계 OD1, 2026-12-06): `renderBody` 메뉴도 클릭 지원("클릭도 지원"). 대안 "클릭 무시, 휠만 동작"은 사용자가 선택하지 않음. 영향: `lib/tui/custom-preset.mjs`, `lib/tui/setup.mjs`와 그 테스트가 변경 대상으로 바뀜.
- D4 (계획 승인 단계, 2026-12-06): setup 도식처럼 한 줄에 여러 항목이 놓인 행도 클릭한 열 위치로 항목을 구분해 실행("도식 열 단위 클릭 추가"). 대안 "그런 행은 클릭 무시"는 사용자가 선택하지 않음. 영향: `rowActions` 값에 열 범위 목록 형태가 추가됨.

작성자 판단:
- J1. 마우스 모드는 SGR `?1000h` + `?1006h`, alt screen일 때만 켠다. dispose에서 `?1000l?1006l`로 해제. 1002/1003 불필요.
- J2. 메뉴 행 클릭 = 선택+실행, checklist 클릭 = 토글, text 모드 클릭 = 선택만, busy 중 무시.
- J3. 휠은 menu·checklist·text에서 up/down, page 모드에서 offset 스크롤.
- J4. 휠 한 칸 3줄, ↑/↓ 1줄, PgUp/PgDn 1페이지, Home/End 끝.
- J5. pill은 스크롤 offset > 0인 동안 항상 표시, 새 이벤트 개수 없음, 위치는 status block 바로 위.
- J6. 위로 스크롤한 상태에서는 위쪽 기준으로 위치 고정, 맨 아래일 때만 자동 추적.
- J7. 원본 이벤트를 최근 5000개까지 보관하고 리사이즈 시 `renderHuman`으로 재렌더링. 더 오래된 이벤트는 화면·종료 재출력에서 빠짐.
- J8. 종료 시 alt screen 해제 후 보관 기록(brief 포함, status block 제외)을 메인 버퍼에 재출력.
- J9. Ctrl-L은 내부 버퍼를 비우고 다시 그림. 비운 내용은 종료 시 재출력하지 않음.
- J10. 전체 화면 조건: input·output TTY, `--json` 아님, `setRawMode` 있음, `TERM!=='dumb'`, `--inline` 아님. `--width`는 전체 화면에서도 줄바꿈 폭으로 적용.
- J11. 파서는 SGR `\x1b[<b;x;y(M|m)` 처리: 버튼 0 press → `click {row,col}`(0-based), 64/65 → `wheel {direction}`, release·motion·기타 버튼은 버림. X10 `\x1b[M`+3바이트는 소비 후 버림. 청크 경계에서 잘린 시퀀스는 pending 보류. unknown CSI 정규식에 `<=>` private 파라미터 포함(누출 수정).
- J12. 하단 hint 문구는 클릭 대상 아님.
- J13. 화면 갱신은 기존 100ms 타이머와 `?2026h` 동기 출력으로 전체 프레임 재그리기.
- J14. 텍스트 선택 방법(Shift/Option 드래그)을 help와 docs에 명시.

열린 결정: 없음.

## 파일 및 계약 변경 표기

변경:
- `lib/tui/terminal.mjs`: 마우스 on/off, SGR/X10 파싱, `click`/`wheel` 이벤트, unknown CSI 누출 수정, 이벤트 계약 주석 갱신.
- `lib/tui/render.mjs`: `renderScreen` 반환에 화면 줄 → 원본 행 index hit map 추가(반환 계약 확장).
- `lib/tui/interface.mjs`: menu·checklist·text·page 모드의 click/wheel 처리, `renderBody`의 `rowActions` 사용(D3).
- `lib/tui/custom-preset.mjs`, `lib/tui/setup.mjs`: `renderBody`가 `rowActions`를 돌려주도록 변경(D3).
- `lib/watch/index.mjs`: 전체 화면/inline 분기, help에 `--inline`·키·선택 안내, brief keys 문구.
- `lib/watch/args.mjs`: `--inline` 옵션.
- 신규 `lib/watch/viewport.mjs`(가칭): 버퍼, 스크롤 상태, 프레임 구성, pill hit-test.
- `docs/harness-operation.md`, `docs/harness-operation-ko.md`: watch 표시·키 표, 전체 화면·종료·선택 안내.
- `MANIFEST.sha256`: `lib/tui`, `lib/watch` 파일이 목록에 있으므로 재생성.
- 테스트: `tests/node/tui-terminal.test.mjs`, `tui-render.test.mjs`, `tui-app.test.mjs`(또는 interface 관련), `tui-custom-preset.test.mjs`, `tui-setup.test.mjs`, `tui-terminal-pty.test.mjs`, `watch-cli.test.mjs`, `watch-brief.test.mjs`, 신규 viewport 단위 테스트.

변경 없음:
- `lib/watch/menu.mjs`, `lib/watch/worktree-menu.mjs`: 세션·interface로 상속.
- `lib/tui/app.mjs`, `mode.mjs`, `diagram.mjs`: 입력이 interface.mjs를 거침.
- `lib/installer/manifest.mjs`, `lib/release/artifact.mjs`: 필수 자산 목록 변동 없음.
- watch 정규화·렌더·감시 로직(`normalize-*`, `render.mjs`, `watcher.mjs`): 표시 계층만 변경.
- `--json` 출력 계약.

## 검증

`npm test`(`tests/node/run-suites.mjs`)와 PTY 테스트로:
- SGR 클릭·휠이 click/wheel 이벤트로 변환되는지, 미지원 시퀀스가 텍스트로 새지 않는지
- 메뉴 클릭으로 선택·실행되는지
- watch 전체 화면의 스크롤, pill, End, 리사이즈, 종료 시 재출력
- `--inline`, `--json`, 비 TTY, `TERM=dumb` 경로 출력이 기존과 같은지
