# `arc watch` 비정상 종료 시 터미널 복구 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: top-level task마다 새 Implementer(TDD)와 새 Tester(task 모드)를 배정한다. 모든 task를 수용·커밋한 뒤 final 모드 Tester를 돌리고, 그다음 Reviewer가 전체 변경을 1회 검토한다.)

- 작성: Planner(초안). 검토·확정: Orchestrator.
- 상태: v3 승인(사용자, 2026-12-09, T4 추가). v2 승인(사용자, 2026-12-09, T3 추가). v1 승인(사용자, 2026-12-09, 설계 v0.2와 함께). 깊이: Planned, 위험 medium.
- approvalRef: v1 `user:2026-12-09:approve-plan`, v2 `user:2026-12-09:approve-plan-v2-t3`, v3 `user:2026-12-09:approve-plan-v3-t4`

**Goal:** `arc watch`가 OOM·`SIGABRT`·kill을 포함한 어떤 이유로 죽어도 마우스 추적, 커서, alternate screen을 되돌린다. 신호로 죽으면 종료 코드 `128+n`과 안내 한 줄을 남긴다.

**Architecture:**
- `lib/terminal/state-channel.mjs`: `reportTerminalState(kind,{env})`. `ARC_WATCH_STATE_FD`가 가리키는 fd에 `A`/`M`/`R` 1바이트를 쓴다. 오류는 모두 무시하고, env가 없으면 아무 일도 하지 않는다(D1).
- `lib/tui/terminal.mjs`, `lib/watch/index.mjs`: 진입 시퀀스를 쓰기 **전**에 `A`/`M`, 복구 시퀀스를 쓴 **후**에 `R`을 보고한다.
- `lib/watch/supervisor.mjs`: TTY 조건을 판정하고 자식을 spawn한다(`stdio:['inherit','inherit','inherit','pipe']`). 상태를 받고, 신호를 처리하고, 복구 시퀀스를 쓰고, 종료 코드를 전달한다.
- `lib/cli/root.mjs`: `process.stdin`/`process.stdout`을 읽기 전에 watch 감시 분기를 판정한다(D2·D5).

**Tech Stack:** Node ≥22 ESM, `node:test`, `node:child_process`, `node:tty`, PTY 드라이버(darwin `expect`, linux `script`), `scripts/update-manifest.mjs`

**설계:** `docs/superpowers/specs/2026-12-09-watch-terminal-restore-design.md`
- 문서 종류 `design`. v0.1 SHA-256 `6e1feeee2069d2095e0de8dd80da37a86d5223c8eceabe7e08082dcc2153a4b9`(승인: 사용자, 2026-12-09). v0.2(§5 `instruction-contracts.json` 행, §4 D7)는 이 plan과 함께 승인됐다(사용자, 2026-12-09).
- 방법 B, 작성자 판단 1–6과 D1–D7을 따른다.

## 실행 환경과 기준
- 저장소 `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `fix/watch-idle-buffer-leak`(PR #103, 사용자 선택), 기준 HEAD `2f9c8fb4084762c1fe80ba1a6d8c81fbc515b8b4`
- 순서: **T1 → T2**(직렬), 그다음 **T3**(v2 추가, T1·T2와 파일이 겹치지 않음), 그다음 **T4**(v3 추가)
  - 두 task 모두 `MANIFEST.sha256`을 바꾼다.
  - T2의 PTY `menu` 시나리오는 T1의 `createTerminalSession` 보고에 의존한다.
  - 같은 checkout을 쓰므로 T1 수용·커밋 전에는 T2 Implementer를 배정하지 않는다.
- Implementer `allowedPaths`: 각 task의 **Files**와 `MANIFEST.sha256`. Implementer는 설계·plan을 편집하지 않는다.
- 커밋: Orchestrator가 task를 수용한 뒤 task마다 1개 만든다. 형식은 `type(scope): 한국어 설명`이다. 설계와 plan은 첫 task 전에 planning-document 커밋 1개로 커밋한다.
- 공통 마무리 "manifest 갱신"(T1, T2): `node scripts/update-manifest.mjs` → `npm run check:manifest` 통과 → `node --test tests/node/manifest.test.mjs` PASS
- 새 파일(`lib/watch/supervisor.mjs`, `lib/terminal/state-channel.mjs`)의 등록이 필요 없는 근거
  - `scripts/update-manifest.mjs:24`가 `lib`를 재귀로 담는다. MANIFEST 재생성만 하면 된다.
  - `lib/installer/manifest.mjs:58-60`의 required 목록에 `lib/watch/*`·`lib/terminal/*`는 없다. 기존 `lib/watch/index.mjs`도 등록되지 않았다.
  - `lib/installer/runtime-assets.mjs:3-43`은 `lib/runtime/*`만 담는다.
  - `tests/node/fixtures/` 전체에 `lib/watch/`·`lib/terminal/` 참조가 0건이다.
  - `package.json` `files`에 `lib/`가 있다. `tests/node/run-suites.mjs:7-8`이 `*.test.mjs`를 자동으로 찾는다.
  - `scripts/check-installer-parity.mjs`: installer 목록이 바뀌지 않으므로 대상이 아니다.

## 작성자 판단 (설계 범위 안)
| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | 테스트 주입 지점 두 개: `followWatch`의 `io.reportTerminalState`(기본 `kind=>reportTerminalState(kind,{env})`), `createTerminalSession`의 `reportState` 옵션(기본값 동일) | 설계 §5 "테스트용 io 주입 지점"과 §6 단위 검증을 구체화. 출력과 같은 timeline에서 순서를 검증하기 위해 필요 |
| PJ2 | `root.mjs`의 watch 분기를 `runRoot` 첫 줄(현 4행 앞)로 옮기고, `supervisor.mjs`는 그 분기 안에서만 dynamic import | D2: 현재 4행이 `process.stdin`을 만든다. `tests/node/cli.test.mjs:12`, `tests/node/upgrade-cli.test.mjs:17`이 `bin/arc.mjs`·`lib/cli/root.mjs`·`package.json`만 복사해 실행하므로 정적 import를 추가하면 깨진다 |
| PJ3 | 감시 조건은 `shouldSuperviseWatch({io,env,isatty})` 순수 함수로 `supervisor.mjs`에 둔다. 조건: `io.input`·`io.output`이 모두 없음, `env.ARC_WATCH_STATE_FD` 없음, `isatty(0)&&isatty(1)` | D2·D3·D5를 한곳에서 단위 테스트 |
| PJ4 | 설계 D7(v0.2)로 옮김 | — |
| PJ5 | 설계 D7(v0.2)로 옮김 | — |
| PJ6 | 부모는 출력에 `fs.writeSync(1|2, …)`를 쓰고 오류를 무시한다. `process.stdout`/`process.stdin`은 만들지 않는다 | D2와 같은 취지 |
| PJ7 | 문서 변경(`docs/harness-operation*.md`)은 T2에 넣는다 | 종료 코드 `128+n` 계약을 도입하는 task와 같은 커밋이어야 문서와 동작이 맞는다. 문서를 pin하는 테스트·스크립트는 0건 |
| PJ8 | 상태 채널 helper는 `A`/`M`/`R` 이외의 kind와 정수 ≥3이 아닌 fd 값을 무시한다 | D1 "모든 오류 무시"의 구체화 |

---

## T1: 터미널 상태 보고 채널과 보고 지점

**목표·범위:** 상태 채널 helper를 추가한다. 메뉴·관리 TUI 공용 세션과 watch 전체 화면이 D1 순서 불변식대로 `A`/`M`/`R`을 보고하게 한다. env가 없으면 지금과 똑같이 동작한다.

**Files**
- 신규: `lib/terminal/state-channel.mjs`, `tests/node/terminal-state-channel.test.mjs`
- 변경
  - `lib/tui/terminal.mjs`: 151행 진입 write 직전에 `useAlt?'A':'M'`. 76행 `dispose` 복구 write 직후(같은 try/finally 안)에 `R`. 52행 시그니처에 `reportState` 추가.
  - `lib/watch/index.mjs`: 346행 진입 write 직전에 `A`. 201행 `restore(MOUSE_OFF…)` 직후, 기록 재출력 전에 `R`. 147행 부근에 `io.reportTerminalState` 기본값.
  - `tests/node/tui-terminal.test.mjs`, `tests/node/watch-cli.test.mjs`(보고 순서 테스트 추가)
  - `MANIFEST.sha256`
- 변경 없음
  - `lib/watch/menu.mjs`, `lib/watch/worktree-menu.mjs`: `createTerminalSession`으로 함께 처리된다. env는 `runWatch` 85·119·124행에서 전달된다.
  - `lib/terminal/mouse.mjs`: 상수만 재사용한다.

**선행:** 없음

**이 task가 바꾸는 것을 pin하는 소비자**
- `tests/node/tui-terminal.test.mjs:24,33`: dispose 출력 바이트를 정확히 비교한다. 보고는 별도 fd로 가므로 출력은 그대로여야 한다.
- `tests/node/watch-cli.test.mjs:693-694`: `watchEnter`/`watchLeave` 바이트. 출력은 그대로여야 한다.
- `tests/node/tui-terminal-pty.test.mjs:11-12,42-44`: 실제 PTY 출력. env에 FD가 없으므로 no-op.
- `tests/node/watch-import-graph.test.mjs:6,21`: watch graph에서 `management|installer|safe-fs`를 금지한다. 새 helper는 `node:fs`만 import한다.
- `tests/node/terminal.test.mjs:10`: `watch --help` 경로에서 `/tui|safe-fs|installer/` specifier를 금지한다. `../terminal/state-channel.mjs`는 해당하지 않는다.
- `MANIFEST.sha256:201`(`lib/tui/terminal.mjs`), `:209`(`lib/watch/index.mjs`), 새 항목

**단계**
- [ ] RED: `tests/node/terminal-state-channel.test.mjs`
  - env 없음 → 아무것도 쓰지 않는다.
  - 임시 파일을 `fs.openSync`로 열고 그 fd를 `ARC_WATCH_STATE_FD`로 넘긴다 → `A`,`M`,`R`이 순서대로 1바이트씩 기록된다.
  - 닫힌 fd·비정수 값·잘못된 kind → 예외 없이 무시한다.
- [ ] RED: `tests/node/tui-terminal.test.mjs`
  - `reportState`를 주입하고 출력 timeline과 합쳐 확인한다: 진입 write 전에 `A`(env `TERM:'dumb'`이면 `M`), dispose 복구 write 후에 `R`.
  - dispose를 두 번 불러도 `R`은 한 번만 보고된다.
- [ ] RED: `tests/node/watch-cli.test.mjs`(`watchTerminal` helper 사용)
  - 전체 화면: `io.reportTerminalState` 기록이 `watchEnter` write 전에 `A`, `watchLeave` write 후이자 기록 재출력 전에 `R`이다.
  - `--inline`/`--json`(비전체 화면) → 보고 0회
  - 주입하지 않고 env에 FD도 없으면 기존 출력과 같다.
- [ ] GREEN: helper와 보고 지점을 구현한다.
- [ ] `node --test tests/node/terminal-state-channel.test.mjs tests/node/tui-terminal.test.mjs tests/node/watch-cli.test.mjs` PASS
- [ ] 회귀: `node --test tests/node/tui-terminal-pty.test.mjs tests/node/tui-app-pty.test.mjs tests/node/watch-worktree-menu.test.mjs tests/node/watch-import-graph.test.mjs tests/node/terminal.test.mjs` PASS(PTY 드라이버가 없으면 skip 사유를 기록)
- [ ] 공통 마무리 "manifest 갱신"

**수용 기준**
1. D1 순서 불변식을 단위 테스트로 증명한다(`A`/`M`은 진입 전, `R`은 복구 후).
2. env 없음·주입 없음일 때 기존 출력 바이트가 변하지 않는다(위 pin 테스트 PASS).
3. 관리 TUI 동작이 변하지 않는다(`tui-terminal*`, `tui-app-pty` PASS. 설계 기준 6 일부).
4. `npm run check:manifest` 통과

**수용 전 필수 확인:** 새 Tester(task 모드). 위 focused·회귀 명령, `npm run check:manifest`, diff가 Files 범위 안인지 확인한다.
**보류:** 없음. PTY 드라이버가 없으면 해당 PTY 테스트는 skip으로 기록하고 Orchestrator가 판단한다.

---

## T2: 감시 프로세스, root 분기, 문서

**목표·범위:** stdin·stdout이 모두 TTY인 실제 process stdio에서 `arc watch`를 실행하면 감시 프로세스가 자식을 실행하게 한다. 비정상 종료 때 복구 시퀀스, 안내, 종료 코드를 처리한다(설계 §3, 작성자 판단 1·3·4·5·6, D1–D7).

**Files**
- 신규
  - `lib/watch/supervisor.mjs`
    - `shouldSuperviseWatch`(PJ3)
    - `superviseWatch(args, deps)`: deps는 `command`(기본 D3 `[process.execPath,...process.execArgv,<bin/arc.mjs 경로>,'watch',...args]`), `env`, `spawn`, `proc`, `write`
    - `restoreSequence(state)`: `'\x1b[0m\x1b[?2004l'+MOUSE_OFF+'\x1b[?25h'`, 상태가 `A`일 때만 `+'\x1b[?1049l'`(D6)
    - `exitCodeFor({code,signal})`
  - `tests/node/watch-supervisor.test.mjs`(fake spawn 단위)
  - `tests/node/watch-supervisor-pty.test.mjs`(PTY 통합)
  - `tests/node/fixtures/watch-supervisor-child.mjs`(모드별 fixture 자식)
- 변경
  - `lib/cli/root.mjs`: watch 분기를 4행 앞으로 옮긴다. 감시 조건이 참이면 `superviseWatch(args.slice(1))`를 반환하고, 아니면 지금처럼 `runWatch(args.slice(1),io)`
  - `tests/node/fixtures/instruction-contracts.json:194`: `lib/cli/root.mjs`의 새 SHA-256(설계 v0.2 §5)
  - `docs/harness-operation.md:195`(`| Display`), `docs/harness-operation-ko.md:195`(`| 화면`): 비정상 종료 복구와 종료 코드 `128+n`을 한 문장 추가한다. 196행 "Ctrl-C나 종료 신호는 0" 계약은 유지한다.
  - `MANIFEST.sha256`
- 변경 없음
  - `bin/arc.mjs`: `process.exitCode=await runRoot()`가 코드를 그대로 전달한다(`bin/arc.mjs:3`).
  - `README*`, `package.json`: 설계 §5와 같다.

**선행:** T1 수용·커밋. MANIFEST가 겹치고, PTY `menu` 시나리오가 T1 보고에 의존한다.

**이 task가 바꾸는 것을 pin하는 소비자**
- `tests/node/instruction-layout.test.mjs:107-109`가 `fixtures/instruction-contracts.json` `protected["lib/cli/root.mjs"]`(:194) 해시를 비교한다. 반드시 함께 갱신한다.
- `tests/node/cli.test.mjs:12`, `tests/node/upgrade-cli.test.mjs:17`: `root.mjs`만 복사해 실행한다. `root.mjs`에 node 내장 외의 정적 import를 추가하면 안 된다.
- `tests/node/terminal.test.mjs:7,10`: 비TTY `runRoot([])`, `runRoot(['watch','--help'])`. 이 경로에서는 감시하지 않고, `/tui|safe-fs|installer/` import도 없어야 한다.
- `tests/node/watch-cli.test.mjs:12`(`runRoot` import, io 주입): D5에 따라 감시 프로세스를 거치지 않아야 한다.
- `tests/node/package.test.mjs:25-26`, `lib/release/artifact.mjs:104`: `lib/cli/root.mjs` 존재만 본다. 영향 없음.
- `MANIFEST.sha256:82`(`lib/cli/root.mjs`)와 새 항목

**단계**
- [ ] RED: `tests/node/watch-supervisor.test.mjs`. fake child(EventEmitter, `stdio[3]` PassThrough)로 확인한다.
  - spawn 인자: `stdio:['inherit','inherit','inherit','pipe']`, env에 `ARC_WATCH_STATE_FD:'3'`, 명령이 D3 형태
  - 마지막 상태별 출력: `A`+`SIGABRT` → `restoreSequence('A')`(`?1049l` 포함), stderr `Error: arc watch terminated by SIGABRT.`, 반환 134. `M`+신호 → `?1049l` 없음(D6). `R` 또는 보고 없음 → 출력 0바이트, 코드 그대로(기준 4). D7 경우(코드 N, 코드 0, 알 수 없는 신호).
  - 상태 바이트는 `close` 시점까지 모두 반영한다.
  - 신호: `SIGINT`·`SIGQUIT` 리스너는 있지만 `child.kill`을 부르지 않는다. `SIGTERM`·`SIGHUP`은 `child.kill(같은 신호)`. 종료 후 리스너가 모두 제거된다.
  - spawn `error` → stderr 한 줄, 반환 1, 단일 프로세스로 대신 실행하지 않는다(D4).
  - `shouldSuperviseWatch`: io 주입이면 false(D5), FD env가 있으면 false(D3), isatty 하나라도 false면 false, 모두 충족하면 true
- [ ] RED: `tests/node/watch-supervisor-pty.test.mjs`. `tests/node/tui-terminal-pty.test.mjs:3-12`의 드라이버 선택, skip, 12초 timeout, `expect`/`script` 패턴을 재사용하고 명령 앞에 `ulimit -c 0`을 둔다. 드라이버 program은 `superviseWatch([],{command:[execPath,<fixture>,mode]})`다.
  - `abort`: fixture가 fd 3에 `A`를 쓰고 `?1049h`+`MOUSE_ON`을 출력한 뒤 `process.abort()` → 마지막 `?1049h` 이후에 `MOUSE_OFF`, `?25h`, `?1049l`, `terminated by SIGABRT` 한 줄, 종료 코드 134(기준 1)
  - `menu`: fixture가 실제 `createTerminalSession()`을 만든 뒤(상속 env FD로 T1 보고) `process.abort()` → 복구와 134(기준 5)
  - `exit3`: `A` → 복구 출력 → `R` → `process.exit(3)` → 종료 코드 3, 부모 추가 출력 없음(기준 4)
  - `sigterm`: 드라이버가 부모에 `SIGTERM` → fixture가 복구, `R`, exit 0 → 종료 코드 0, 부모 추가 출력 없음(기준 3)
  - `interrupt`: fixture가 raw mode에서 `\x03`을 받으면 복구, `R`, exit 0 → 종료 코드 0, 추가 출력 없음(기준 2의 감시 프로세스 부분)
  - `root`: PTY에서 `node bin/arc.mjs watch --help` → 종료 코드 0, `Usage: arc watch` 출력, 부모 추가 출력 없음
- [ ] GREEN: `supervisor.mjs`, `root.mjs` 분기(PJ2), fixture를 구현한다.
- [ ] `instruction-contracts.json:194`를 `shasum -a 256 lib/cli/root.mjs` 값으로 갱신한다.
- [ ] 문서 두 파일에 한 문장씩 추가한다(영·한 의미 일치).
- [ ] `node --test tests/node/watch-supervisor.test.mjs tests/node/watch-supervisor-pty.test.mjs` PASS
- [ ] 회귀: `node --test tests/node/watch-cli.test.mjs tests/node/terminal.test.mjs tests/node/cli.test.mjs tests/node/upgrade-cli.test.mjs tests/node/cli-pty.test.mjs tests/node/instruction-layout.test.mjs tests/node/package.test.mjs tests/node/watch-import-graph.test.mjs` PASS
- [ ] 공통 마무리 "manifest 갱신"

**수용 기준**
1. 설계 §6 기준 1·3·4·5를 PTY 테스트로, 기준 2의 감시 프로세스 부분을 `interrupt`·`exit3` PTY 테스트로 증명한다.
2. D2: 부모 경로에서 `process.stdin`/`process.stdout`을 쓰지 않는다. 코드 확인과 단위 테스트로 확인한다.
3. D4·D5·D6·D7, 재귀 방지, 리스너 제거를 단위 테스트로 증명한다.
4. 비TTY·io 주입 경로의 기존 테스트가 PASS다(기준 6 일부).
5. `instruction-layout`, `npm run check:manifest`가 통과하고, 문서 두 파일의 한 문장이 영·한 일치한다.

**수용 전 필수 확인:** 새 Tester(task 모드). 위 focused·회귀 명령, `npm run check:manifest`, PTY 드라이버 존재와 skip 여부, diff가 Files 범위 안인지 확인한다. Tester는 PTY 테스트를 3회 반복 실행해 불안정한지도 기록한다.
**보류:** PTY 드라이버가 없어 skip되면 기준 1·3·5의 증거가 없으므로 수용을 보류하고 Orchestrator에 반환한다. `process.abort()` 뒤 Node/libuv 동작이 설계 가정과 다르면(설계 §7) 중지하고 반환한다.

---

## T3: 기존 테스트 2건의 실행 환경 독립화 (v2 추가)

**배경:** T2 검증 중 base `2f9c8fb4`에서도 재현되는 기존 실패 2건을 확인했다. 사용자가 "지금 고치기"를 선택했고, Codex뿐 아니라 모든 플랫폼의 bridge 환경을 고려하라고 지시했다.
- `tests/node/cli.test.mjs:15` "shell wrapper forwards root status and output": 프록시 env(`NODE_USE_ENV_PROXY`+`HTTP(S)_PROXY`)가 있으면 모든 Node 프로세스가 `(node:<pid>) [UNDICI-EHPA] Warning…`을 stderr에 쓰고, PID가 달라 직접 실행과 wrapper 실행의 stderr 비교가 실패한다.
- `tests/node/watch-cli.test.mjs:1101` "--inline, --json, non-TTY and TERM=dumb keep previous bytes": 모드마다 다른 무작위 임시 cwd가 시작 요약 박스 안에서 줄바꿈되어 `<cwd>` 정규화가 깨진다. 기본 macOS `TMPDIR`처럼 임시 경로가 길면 실패한다.
- bridge 환경 근거: `lib/runtime/tool-access.mjs:36` base preset이 모든 플랫폼 bridge에서 `TMPDIR`를 dispatch scratch(`<S>/tmp`, 긴 경로)로 바꾸고, `:46` `ci` preset이 `CI=1`·`NO_COLOR=1`을 넣는다. 플랫폼 CLI(예: Codex)는 sandbox 명령에 프록시 env를 넣을 수 있다.

**목표·범위:** 두 테스트가 실행 환경과 상관없이 같은 결과를 내게 한다. 테스트 의도와 기존 단정의 강도는 유지한다. 제품 코드는 바꾸지 않는다.

**Files**
- 변경: `tests/node/cli.test.mjs`, `tests/node/watch-cli.test.mjs`
- 변경 없음: `lib/**`, `MANIFEST.sha256`(두 테스트 파일을 고정하는 manifest·해시 pin 없음, 검색 근거: `MANIFEST.sha256`, `tests/node/fixtures/*.json`, `scripts/*.mjs`에 0건)

**선행:** T2 수용·커밋(커밋 순서). 파일은 T1·T2와 겹치지 않는다.

**방법**
1. `cli.test.mjs:15`: 직접 실행과 `install.command` 실행 모두 `NODE_NO_WARNINGS=1`을 넣은 같은 env로 실행해 status, stdout, stderr를 비교한다. Node 런타임 경고는 이 테스트의 확인 대상이 아니다.
2. `watch-cli.test.mjs:1101`: 비교 결과가 임시 경로 길이에 좌우되지 않게 한다(예: 모든 모드가 같은 cwd를 쓰게 하거나, 줄바꿈된 경로까지 정규화). 구체적인 방법은 Implementer가 정한다. 모드 사이 바이트 동일, 박스 끝 모양, JSON·pipe 출력 형식 단정은 약해지면 안 된다.

**이 task가 바꾸는 것을 pin하는 소비자:** 없음(위 검색 근거).

**단계**
- [ ] RED: 프록시 env(`NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9`)에서 `cli.test.mjs`의 해당 테스트 실패를 확인한다.
- [ ] RED: 긴 `TMPDIR`(기본 macOS `TMPDIR`, 또는 100자 이상 경로)에서 `watch-cli.test.mjs`의 해당 테스트 실패를 확인한다.
- [ ] GREEN: 위 방법으로 수정한다.
- [ ] bridge 환경 행렬로 두 파일 전체를 실행한다: (a) 현재 env, (b) 프록시 env, (c) 긴 `TMPDIR`, (d) `TMPDIR=/tmp`, (e) `CI=1 NO_COLOR=1`, (f) (b)+(c)+(e) 조합. 명령: `node --test tests/node/cli.test.mjs tests/node/watch-cli.test.mjs`

**수용 기준**
1. 행렬 (a)–(f) 모두에서 `cli.test.mjs`, `watch-cli.test.mjs` 전체가 통과한다.
2. 기존 단정의 강도가 유지된다(diff 검토: 삭제·완화된 단정 없음).
3. 제품 코드와 manifest가 바뀌지 않는다.

**수용 전 필수 확인:** 새 Tester(task 모드). 행렬 (a)–(f), diff 범위 확인.
**보류:** 없음.

---

## T4: runtime 배포 사본 동기화와 cooperative 해시 pin 갱신 (v3 추가)

**배경:** final 모드 Tester의 전체 회귀(`npm test`)에서 4566개 중 181개가 실패했다. 원인: 누수 수정 커밋 `2f9c8fb4`가 `lib/runtime/role-observe.mjs`만 바꾸고 배포 사본 `shared/skill/runtime/role-observe.mjs` 동기화와 해시 pin 갱신을 빠뜨렸다. `node scripts/update-runtime-assets.mjs --check`가 "Runtime payload drift"로 실패하고, 설치 관련 테스트가 "Installed runtime or policy differs from the current package"로 연쇄 실패한다. master에서는 두 사본이 같았다.

**목표·범위:** 이미 들어간 한 줄 수정을 배포 사본과 pin에 반영한다. 제품 동작 변경 없음. 저장소 관행(예: `b6b640b9`)을 따른다.

**Files**
- 변경: `shared/skill/runtime/role-observe.mjs`(`node scripts/update-runtime-assets.mjs`로 생성), `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/installed-layout-golden.json`(role-observe 해시), `MANIFEST.sha256`(`node scripts/update-manifest.mjs`)
- 변경 없음: `lib/**`(이미 반영됨), runtime 버전 문자열 `cooperative-9`(기존 관행상 해시 pin만 갱신)

**이 task가 바꾸는 것을 pin하는 소비자:** `runtime-versions.test.mjs`, `installed-layout-golden.json`, `MANIFEST.sha256`, `update-runtime-assets --check`. 그 밖의 pin이 있으면 Implementer가 찾아 보고한다.

**선행:** T3 커밋.

**단계**
- [ ] RED: `node scripts/update-runtime-assets.mjs --check` 실패, `node --test tests/node/runtime-versions.test.mjs` 실패를 확인한다.
- [ ] 생성 스크립트로 사본을 동기화하고 pin과 manifest를 갱신한다(손으로 사본을 고치지 않는다).
- [ ] GREEN: 아래 확인을 실행한다.

**확인:** `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `node --test tests/node/runtime-versions.test.mjs tests/node/role-observe.test.mjs tests/node/install-mode.test.mjs tests/node/anchor-flip.test.mjs tests/node/management-operations.test.mjs`

**수용 기준**
1. `update-runtime-assets --check`, `check:manifest` 통과.
2. 위 테스트 파일 통과.
3. `shared/skill/runtime/role-observe.mjs`가 `lib/runtime/role-observe.mjs`와 바이트가 같고, 다른 runtime 파일은 바뀌지 않는다.

**수용 전 필수 확인:** 새 Tester(task 모드).

---

## 최종 검증 (모든 task 수용·커밋 후, final 모드 Tester)

**합친 관련 테스트(출처 task)**
- T1: `terminal-state-channel`, `tui-terminal`, `tui-terminal-pty`, `tui-app-pty`, `watch-worktree-menu`
- T1·T2: `watch-cli`, `watch-import-graph`, `terminal`, `manifest`
- T2: `watch-supervisor`, `watch-supervisor-pty`, `cli`, `upgrade-cli`, `cli-pty`, `instruction-layout`, `package`
- T3: `cli`, `watch-cli`(bridge 환경 행렬 포함)
- T4: `runtime-versions`, `role-observe`, `update-runtime-assets --check`
- 명령: `node --test tests/node/<위 파일>.test.mjs …`(한 번에 지정)

**계약 테스트·확인 스크립트**
- `npm run check:manifest`
- `tests/node/instruction-layout.test.mjs`(protected 해시)
- `tests/node/watch-import-graph.test.mjs`
- `check:role-policy`, `update-runtime-assets --check`, installer parity: 바뀌는 입력이 없어 대상이 아니다.

**계획된 최종 동작 확인**
1. 실제 `node bin/arc.mjs watch`를 PTY에서 실행한다(darwin `expect`, linux `script`).
   - 메뉴 선택 → 전체 화면 진입 → `\x03` → 종료 코드 0, `terminated` 문구 없음, 기록 재출력이 지금과 같음(기준 2)
   - 같은 방식으로 진입한 뒤 자식 pid에 `kill -ABRT` → 복구 시퀀스, 안내, 134(기준 1의 실제 경로)
   - 가정한 gate 상태: PTY 드라이버가 있고, Tester가 프로세스 신호를 보낼 수 있으며, 메뉴에 선택 가능한 플랫폼 소스가 1개 이상 있다. 메뉴를 다룰 수 없으면 T2 fixture PTY 결과로 대체하고 사유를 기록한다.
2. 비TTY `node bin/arc.mjs watch < /dev/null` → 종료 코드 2, 기존 오류 문구(감시 프로세스 미동작, 기준 6)

**전체 회귀:** 사용자 승인(2026-12-09, "전체 회귀 진행"). final 모드 Tester가 실행한다.

**잠정 트리거 판단:** 전체 회귀가 유용할 수 있다. 모든 TTY `arc watch` 실행의 진입 구조가 바뀌고, 관리 TUI와 공유하는 `lib/tui/terminal.mjs`를 수정한다. 대체 확인은 위의 합친 관련 테스트, 계약 스크립트, 최종 동작 확인 1·2다. 전체 회귀 명령은 적지 않는다. final 모드 Tester 배정 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻는다.

**ARC 흐름:** task마다 새 Implementer(TDD)와 새 Tester(task 모드) → Orchestrator 수용 → focused 커밋. T1·T2를 모두 수용한 뒤 final 모드 Tester → Reviewer가 전체 변경을 1회 검토한다. Reviewer 지적은 Implementer → Reviewer로 해소한다.

## 개정 이력
| 버전 | 날짜 | 승인 | 내용 |
|---|---|---|---|
| v1 | 2026-12-09 | 사용자 "승인" | T1·T2 |
| v2 | 2026-12-09 | 사용자 "승인. codex bridge 뿐만 아니라 모든 플랫폼의 bridge 환경임을 고려해줘." | T3 추가(기존 테스트 2건 환경 독립화, bridge 환경 행렬), 전체 회귀 승인 기록 |
| v3 | 2026-12-09 | 사용자 "승인" | T4 추가(전체 회귀에서 드러난 runtime 배포 사본·해시 pin 누락 수정) |
