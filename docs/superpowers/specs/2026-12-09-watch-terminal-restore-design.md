# `arc watch` 비정상 종료 시 터미널 복구 짧은 설계 (방법 B)

- 상태: v0.2 승인(사용자, 2026-12-09, plan과 함께 "승인": §5 `instruction-contracts.json` 행 추가, §4 D7 추가). v0.1 승인(사용자, 2026-12-09, "승인"). 방법 선택: 사용자 "B로 진행"
- 작성: Architect(초안). 저장·검토: Orchestrator
- 대상: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `fix/watch-idle-buffer-leak`(PR #103, 사용자 선택 "2"), base `2f9c8fb4084762c1fe80ba1a6d8c81fbc515b8b4`
- 경로·깊이·위험: Planned(짧은 설계 → plan), medium(프로세스 구조와 신호 처리 변경)

## 1. 배경
- `arc watch` 전체 화면 모드가 V8 heap OOM(`SIGABRT`)으로 죽은 뒤, 셸 프롬프트에 SGR 마우스 보고(`35;43;29M…`)가 계속 입력됐다. 마우스 추적, alternate screen(`?1049h`), 숨긴 커서(`?25l`)가 복구되지 않았기 때문이다.
- 원인 누수는 PR #103(`createLineParser` 빈 조각 보관)에서 고쳤다. 이 설계는 어떤 이유로 죽더라도 터미널을 되돌리는 것을 다룬다.
- 현재 동작 (코드 근거)
  - `lib/watch/index.mjs`의 `stop()`(181–217행)이 정상 종료 때 `MOUSE_OFF+'\x1b[?25h\x1b[?1049l'`을 쓴다. 신호는 `SIGINT`/`SIGTERM`/`SIGHUP`만 등록한다(332–347행).
  - `lib/tui/terminal.mjs`(70–79, 150–151행)는 메뉴와 관리 TUI가 함께 쓰는 세션이다. `'exit'`에서 `\x1b[0m\x1b[?2004l`+`MOUSE_OFF`+`\x1b[?25h`+`\x1b[?1049l`을 쓴다.
  - V8 fatal OOM, `SIGABRT`, `SIGSEGV`, `SIGKILL`에서는 프로세스 안의 JS가 실행되지 않는다.

## 2. 범위
- `arc watch`만 다룬다. 플랫폼·worktree 선택 메뉴 단계도 포함한다.
- 관리 TUI(`arc` 단독 실행)의 동작은 바뀌지 않는다.

## 3. 접근
- stdin과 stdout이 모두 TTY인 상태에서 `arc watch`를 실행하면, 얇은 감시 프로세스(부모)가 실제 watch를 자식 프로세스로 실행한다. 자식은 stdio를 그대로 물려받는다.
- 자식은 전용 파이프로 터미널 상태를 1바이트씩 보고한다.
  - `A`: alternate screen 진입
  - `M`: alternate screen 없이 커서·붙여넣기 모드만 변경
  - `R`: 복구 완료
- 자식이 종료됐을 때 마지막 상태가 `A` 또는 `M`이면 부모가 다음을 처리한다.
  1. `\x1b[0m\x1b[?2004l`+`MOUSE_OFF`+`\x1b[?25h`를 쓴다.
  2. 마지막 상태가 `A`일 때만 `\x1b[?1049l`을 덧붙인다.
  3. stderr에 한 줄 안내를 출력한다(예: `Error: arc watch terminated by SIGABRT.`).
- 상태 보고가 없었거나 마지막 상태가 `R`이면 부모는 아무것도 출력하지 않는다.

## 4. 대안과 결정 (Approaches)
| 대안 | 결정 | 이유 |
|---|---|---|
| A. 프로세스 내부 `'exit'`·예외 처리 | 제외 | OOM과 `SIGABRT`에서는 JS가 실행되지 않아, 실제 사고를 막지 못한다 |
| B. 감시용 부모 프로세스 | **선택**(사용자) | OOM과 kill을 포함한 모든 종료를 처리한다. 비용은 TTY 실행 때 프로세스 하나 |
| C. 부모 종료를 감지하는 별도 감시 프로세스 | 제외 | 셸 프롬프트와 출력 순서가 엇갈려 프롬프트가 지워질 수 있다. 백그라운드 출력은 TOSTOP/`SIGTTOU` 문제가 있다 |

### 작성자 판단 (사용자 승인 범위에 포함)
1. **신호로 죽었을 때 종료 코드**: `128+신호번호`(예: `SIGABRT` → 134). 부모가 같은 신호로 스스로 죽는 방식은 제외했다. 부모까지 core dump를 남길 수 있고, `$?` 값은 같다. zsh의 "abort" 문구 대신 안내 한 줄이 나온다.
2. **관리 TUI 제외**: 이미 JS 수준 종료를 복구하고, 실행 시간이 짧아 OOM 위험이 낮다.
3. **신호 처리**: 기존 계약 "Watch 중 Ctrl-C나 종료 신호는 0으로 종료"(`docs/harness-operation-ko.md:196`)를 유지한다. 부모는 `SIGINT`·`SIGQUIT`을 무시하고 `SIGTERM`·`SIGHUP`을 자식에게 전달한다.
4. **크래시 메시지**: alternate screen에 출력된 자식의 크래시 메시지는 복구하면서 사라진다. 부모가 stderr를 중계하지 않는다. 중계하면 자식의 stderr가 TTY가 아니게 된다.
5. **termios(raw mode)**: 부모는 건드리지 않는다. zsh·bash가 프롬프트를 출력하면서 되돌린다.
6. **동작 조건**: stdin·stdout이 모두 TTY일 때만 감시 프로세스를 쓴다. `--json` 파이프나 비TTY 실행은 지금처럼 단일 프로세스다.

### 세부 판단
- **D1 상태 채널**: 부모는 `stdio:['inherit','inherit','inherit','pipe']`로 spawn하고 env `ARC_WATCH_STATE_FD=3`을 넘긴다. 자식 helper는 `fs.writeSync`로 1바이트를 쓰고 모든 오류(EPIPE 등)를 무시한다. env가 없으면 아무 동작도 하지 않는다. 순서 불변식: `A`/`M`은 진입 시퀀스를 쓰기 **전**, `R`은 복구 시퀀스를 쓴 **후**에 보고한다.
- **D2**: 부모는 `process.stdin`을 만들지 않고 `tty.isatty(0)`·`tty.isatty(1)`로 판정한다. 키 입력을 가로채거나 공유 fd의 non-blocking 설정이 바뀌는 것을 막는다.
- **D3**: 자식 명령은 `[process.execPath, ...process.execArgv, <bin/arc.mjs>, 'watch', ...args]`. 인자 파싱은 자식이 맡는다. `ARC_WATCH_STATE_FD`가 있으면 감시 프로세스를 다시 띄우지 않는다(재귀 방지).
- **D4**: spawn이 실패하면 오류 한 줄을 출력하고 종료 코드 1. 단일 프로세스로 대신 실행하지 않는다.
- **D5**: 감시 프로세스는 `runRoot`가 실제 process stdio를 쓸 때만 동작한다. `io.input`/`io.output`을 주입하는 테스트는 감시 프로세스를 거치지 않는다.
- **D6**: alternate screen이 아닌 상태에서 `?1049l`을 쓰면 DECRC로 커서가 이동하므로, `?1049l`은 마지막 상태가 `A`일 때만 쓴다.
- **D7** (v0.2): 마지막 상태가 `A`/`M`인데 자식이 신호 없이 끝난 경우도 복구한다. 코드가 0이 아닌 N이면 `Error: arc watch exited with code N.`을 출력하고 N으로 종료한다. 코드가 0이면 복구만 하고 안내는 출력하지 않는다. 알 수 없는 신호 이름이면 종료 코드 1이다.

## 5. 파일·계약 변경 목록
| 파일 | 변경 | 내용 |
|---|---|---|
| `lib/cli/root.mjs` | 변경 | watch 분기를 `process.stdin`을 읽는 4행 앞으로 옮기고 감시 프로세스 조건 판정(D2) |
| `tests/node/fixtures/instruction-contracts.json` | 변경 (v0.2) | `protected["lib/cli/root.mjs"]`(194행) 해시 pin 갱신. `tests/node/instruction-layout.test.mjs:107-109`가 비교한다 |
| `lib/watch/supervisor.mjs` | 신규 | spawn, 상태 수신, 신호 처리, 복구, 종료 코드 전달 |
| `lib/terminal/state-channel.mjs` | 신규 | `reportTerminalState(kind,{env})` helper |
| `lib/watch/index.mjs` | 변경 | 진입 직전 `A`, `stop()` 복구 쓰기 직후 `R` 보고. 테스트용 io 주입 지점 |
| `lib/tui/terminal.mjs` | 변경 | 진입 전 `useAlt?'A':'M'`, `dispose` 복구 쓰기 후 `R` 보고. env가 없으면 아무 동작도 하지 않음 |
| `bin/arc.mjs` | 변경 없음 | 진입은 `runRoot`가 맡음 |
| `lib/watch/menu.mjs`, `lib/watch/worktree-menu.mjs` | 변경 없음 | `createTerminalSession`으로 함께 처리 |
| `lib/terminal/mouse.mjs` | 변경 없음 | 상수만 재사용 |
| tests | 신규·변경 | 6절 참고 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | Watch 표 "화면" 행(195행 부근)에 비정상 종료 복구와 종료 코드 `128+n`을 한 문장 추가 |
| `README.md`, `README-ko.md` | 변경 없음 | 개요 문서라 해당 내용 없음 |
| `MANIFEST.sha256` | 변경 | `node scripts/update-manifest.mjs`로 재생성 |
| `package.json` | 변경 없음 | `files`에 `lib/` 포함 |

## 6. 완료 기준과 검증
### 완료 기준
1. 진입(`A`) 뒤 자식이 강제 abort되면, 마지막 `?1049h` 이후 출력에 마우스 끄기·커서 표시·`?1049l`이 있고, 안내 한 줄이 출력되며, 종료 코드는 134다.
2. Ctrl-C로 정상 종료하면 종료 코드 0이고 부모의 추가 출력이 없다. 기록 재출력은 지금과 같다.
3. 부모가 `SIGTERM`을 받으면 자식이 정상적으로 멈추고 종료 코드 0으로 끝난다.
4. `R` 이후 0이 아닌 코드로 종료하면 그 코드를 그대로 전달하고 복구 시퀀스를 출력하지 않는다.
5. 메뉴 단계에서 자식이 죽어도 복구된다.
6. 비TTY 실행과 관리 TUI의 기존 테스트가 모두 통과한다.

### 검증
- 단위: io 주입으로 `followWatch`와 `createTerminalSession`이 `A`/`M`/`R`을 올바른 순서로 보고하는지, env가 없으면 아무 동작도 하지 않는지 확인한다.
- PTY 통합: `tests/node/tui-terminal-pty.test.mjs`처럼 darwin은 `expect`, linux는 `script`를 쓴다. 자식 entry 주입 지점이 필요하다.
  - fixture 자식이 fd 3에 `A`를 쓰고 `?1049h`+`MOUSE_ON`을 출력한 뒤 `process.abort()` → 복구 시퀀스, 안내, 134
  - `R` 후 exit 3 → 코드 전달, 추가 출력 없음
  - `SIGTERM` 전달
- `npm run check:manifest`

## 7. 위험·보류
- PTY 테스트가 불안정할 수 있다. 기존 PTY 테스트의 timeout 패턴을 재사용한다.
- 터미널을 닫아 `SIGHUP`이 오면 프로세스 그룹 전체가 받으므로 자식이 두 번 받을 수 있다. `stop()`이 멱등이라 문제없다.
- Node `'exit'`·libuv tty 동작은 설계 단계에서 실행해 보지 않았다. 구현 단계 테스트로 확인한다.
