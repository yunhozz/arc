# Linux browser-cdp 격리와 Windows hold 구현 계획 (P4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Linux에서 `browser-cdp`를 비특권 Landlock + seccomp 격리(`arc-sandbox`)와 호스트 CDP relay로 bridge 경로에 제공한다. Windows `browser-cdp`는 `isolation_unavailable`로 hold한다. macOS 동작은 바꾸지 않는다.

**Architecture:**
- Linux preflight는 다음을 차례로 확인한다.
  1. Chrome 탐색(§9.2)
  2. C12 로더로 검증한 `arc-sandbox`의 `--check`
  3. `arcTempRoot`
- 실행: `arc-sandbox --exec-root /opt/google/chrome --data-dir <udd> -- <chrome> <args>`.
- fd 3/4 CDP pipe는 호스트 프로세스의 relay가 WebSocket으로 중계한다. relay는 `127.0.0.1:0`에서 listen하고, Host·Origin을 검사하며, 128비트 토큰 경로와 활성 연결 1개 규칙을 쓴다.
- 위임 에이전트가 받는 `services.json` `{port, url}` 형식과 darwin 경로는 그대로다.

**Tech Stack:**
- TypeScript: `src/runtime/*.mts`를 `scripts/build.mjs`로 빌드해 `lib/runtime/*.mjs`를 만든다. 테스트는 이 빌드 산출물을 import한다.
- Node 22: `node:test`, `node:http`, `node:crypto`
- C: Linux syscall을 직접 호출하고 헤더에 의존하지 않는다.
- node-gyp `binding.gyp`
- GitHub Actions: `ubuntu-24.04`, `ubuntu-24.04-arm`

**Spec:** `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` v14
- SHA-256: `2aa16724414ed3c61d8ca50b5eed4ff9c62c0ee91d50277480bcac029374c04c`
- 개정: 2026-12-23. 승인본(SHA-256 `1f45d77a…`)을 P1·P2가 끝난 코드(`645dc7b3`, v0.8.8)에 맞췄다. 바뀐 점은 [개정 내역](#개정-내역)에 있다.

**Plan 간 의존 (spec §17.2 #5)**
- P1과 P2는 끝났고 커밋됐다. 이 plan이 쓰는 C3, C8, C12, `binding.gyp`·`build-native.mjs`의 OS 분기, `arcTempRoot`, `HostIo.platform`은 이미 있다.
- P3는 P4 다음에 시작한다(사용자 결정: P4 → P3 → P5).
- **P5**는 prebuild 바이너리 재빌드와 필수 tuple 목록을 맡는다(J70). 그 전에는 설치본에 `arc-sandbox`가 없으므로 Linux cdp가 `isolation_unavailable`로 hold된다(PJ6).

## 개정 내역

| 항목 | 승인본 | 개정 | 이유 |
|---|---|---|---|
| OS 주입 이름 | `hostOs` | `hostPlatform`과 `temp` | P2가 `buildToolContext`에 이 이름으로 구현했다 |
| 행 번호 | P2 이전 코드 | 현재 코드 | P2가 같은 파일을 바꿨다 |
| win32 cdp | 새 판정 추가 | 기존 `browser_missing`을 `isolation_unavailable`로 바꾸고 `message` 추가 | P2가 임시로 `browser_missing`을 반환한다. 상수만 export하면 안내 문구가 표시되지 않는다(완료 기준 7) |
| Linux `/private/tmp` 단언 | 없음 | 기존 테스트 2곳을 새 값으로 변경 | P2가 Linux 값을 "이전과 같음"으로 고정했다 |
| macOS 전용 시작 테스트 | `io.platform:'darwin'`만 명시 | Linux에서는 사유를 적고 skip | `linux-cdp` job이 같은 파일을 실행하는데 `/private/tmp`와 `sandbox-exec`가 없다 |
| Chrome env와 cwd | `cwd: hostDirFor(id)`, env 언급 없음 | `cwd`와 `TMPDIR`·`XDG_CONFIG_HOME`·`XDG_CACHE_HOME`을 `udd`로 지정 | 측정에 쓴 조건이다. 기본값이면 Chrome이 막힌 경로에 쓰려고 한다 |
| Landlock ABI 9 | 목록에 없음 | ABI ≥ 9이면 `RESOLVE_UNIX`(0x10000)를 handled에 포함 | spec §9.3은 "커널이 지원하는 전체"다. 거부가 늘어날 뿐 완화가 아니다 |
| Playwright 런처 경쟁 | 없음 | T2에 포함 | P2 최종 검토가 P4로 넘긴 항목이다. 신호 처리기가 시작 알림보다 늦게 등록된다 |
| `scratch_unverified` 해제 안내 | 없음 | Linux의 `TMPDIR`도 안내 | 지금 문구는 Windows의 `TEMP`만 말한다 |
| T1 실행 방법 | probe 전용 workflow | probe 브랜치의 `native-prebuilds.yml`을 `workflow_dispatch`로 실행 | 사용자가 위임한 범위가 이 workflow다 |
| T1 #13 | 정적 확인만 | 로그인 없는 실행의 경로 관찰 추가 | 배포본이 실행 파일이라 코드 조각만으로 판단하기 어렵다. 인증 정보는 쓰지 않는다 |
| Windows CI | 언급 없음 | T2·T5가 기존 Windows job도 통과해야 한다 | 이 job이 같은 테스트 파일을 실행한다 |

### T1 측정 뒤 개정 (2026-12-23)

| 항목 | 개정 | 근거(run 51207861407) |
|---|---|---|
| Claude Linux scratch(#13) | 분기 A·B 대신 `<arcTempRoot>/claude-<uid>`를 쓰고 Claude 자식 환경에 `CLAUDE_CODE_TMPDIR`을 지정한다(spec D16, 사용자 결정) | run 51209497146: sandbox 안에서 이 변수를 지정했을 때만 `<S>`에 쓸 수 있었다 |
| Linux cdp 시작 대기 | 최소 30초 | 첫 격리 기동 18.3초와 10.3초(run 51209497146), 제품 제한 10초 |
| mask 표 | T3에 값으로 고정 | S-native, S-abi4 |
| relay 범위(#4) | 변경 없음 | 두 경로, 동시 연결 1개, 409 상황에서도 동작 |
| 업데이터(#8) | 규칙 변경 없음 | `cron/google-chrome` 스크립트만 있고, 격리 안에는 셸 실행 권한이 없다 |

### T2 뒤 개정 (2026-12-23)

| 항목 | 개정 | 이유 |
|---|---|---|
| Windows 안내 문구의 전달(T5) | 샌드박스 hold(D14)의 우선순위와 `reasons`는 그대로 두고, `browser-cdp`를 요청했으면 같은 응답의 `toolAccess.unavailable`에 `isolation_unavailable` 항목과 문구를 함께 넣는다 | D14 hold가 service preflight보다 먼저 반환해 안내 문구가 사용자에게 도달하지 않는다(완료 기준 7) |
| `isolation_unavailable`의 문구(T5) | `message`는 win32에서만 붙인다 | Linux도 같은 코드를 쓰게 되는데 문구는 Windows 전용이다 |
| `role-bridge-run.test.mjs`(T5) | T5의 Paths와 검사에 추가 | service fixture가 Linux에서 macOS 시작 경로를 mock으로 통과시킨다 |

### T5 뒤 개정 (2026-12-23)

| 항목 | 개정 | 이유 |
|---|---|---|
| runtime hash의 위치(TI) | `pinned-outputs.json`이 아니라 `tests/node/runtime-versions.test.mjs`의 `baselineHash`를 바꾼다 | `pinned-outputs.json`은 갱신 안내만 담고 있고 값은 테스트 파일에 있다 |
| TI의 변경 파일 | `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`로 확정 | T5 커밋의 사본에서 재생성해 확인했다. baseline과 golden은 바뀌지 않고 `lib/runtime`과 `shared/skill/runtime`은 Git이 추적하지 않는다 |

### 최종 검증 뒤 개정 (2026-12-23)

| 항목 | 개정 | 이유 |
|---|---|---|
| 후속 task TF1 추가 | 테스트용 패키지 파일 목록 두 곳에 `native/sandbox_linux.c`를 넣는다 | 최초 final-mode Tester에서 93개가 실패했다. T3가 보호 파일을 추가하면서 테스트 fixture의 목록을 빠뜨렸다. 제품 코드의 목록에는 들어 있다 |

### 최종 리뷰 뒤 개정 (2026-12-23)

| 항목 | 개정 | 이유 |
|---|---|---|
| 후속 task TF2 추가 | seccomp `socketpair()` type 제한과 relay 연결별 세션 | 최종 Reviewer의 F-1(blocking)과 F-3. F-1은 run 51252523058에서 재현했고 수정 뒤 Chrome과 agent-browser가 동작했다. F-3은 사용자가 지금 고치기로 했다 |
| 기동 실패 사유(F-2) | spec §9.3·§11을 구현에 맞춤, 코드 변경 없음 | 사용자 결정 |

## Global Constraints

- **macOS 동작 불변**(완료 기준 8). darwin에서 다음 값과 경로는 그대로다.
  - `hostDirFor`: `/private/tmp/arc-host-<8>`
  - Playwright probe cwd: `/private/tmp`
  - Codex `scratchRoot`: `/private/tmp/arc-bridge-<id8>`
  - `nativeScratchFor`: `/private/tmp/arc-native-<8>`
  - `claudeScratchParent`: `/private/tmp/claude-<uid>`
  - sandbox-exec 프로파일과 Chrome 인자(`host-service.mts:165-203,327-333`)
- **`services.json` 항목 `{port, url}`**: 모든 OS에서 형식을 바꾸지 않는다(C6).
- **`tool-access` 판정값**: `service.browser-cdp`는 `conditional`을 유지한다. `tool-access.mts`의 gate 표(`:184-222`) 판정값도 바꾸지 않는다(§1, §9.7 경계).
- **Linux cdp 경로**: bridge 경로에서만 동작한다. `native-host-service.mts`는 cdp 때문에 바꾸지 않는다(J69, §9.2).
- **Linux Chrome 후보**: `/opt/google/chrome/chrome`, `/usr/bin/google-chrome-stable`, `/usr/bin/google-chrome` 순서로 본다. realpath가 `/opt/google/chrome/` 아래인 첫 번째 실행 파일을 쓴다. Chromium과 snap은 제외한다.
- **Linux Chrome 인자**: 정확히 `--headless=new --remote-debugging-pipe --user-data-dir=<dataDir> --no-first-run --no-default-browser-check --disable-extensions --no-sandbox --use-gl=swiftshader about:blank`. `--disable-gpu --disable-software-rasterizer`는 쓰지 않는다.
- **seccomp 규칙**(§9.3, D15). 기본 동작은 ALLOW다.

  | 대상 | 처리 |
  |---|---|
  | arch 불일치 | `KILL_PROCESS` |
  | x32 bit | `KILL_PROCESS` |
  | `socket()` | `AF_NETLINK`+`NETLINK_ROUTE`, `AF_UNIX` STREAM·SEQPACKET만 허용. 그 밖은 `EACCES` |
  | `connect()` | 항상 `EACCES` |
  | `socketpair()` | `AF_UNIX`이고 type이 `SOCK_STREAM` 또는 `SOCK_SEQPACKET`일 때만 허용(TF2) |
  | `io_uring_*` | `ENOSYS` |

- **Landlock**(§9.3)
  - ABI < 3이거나 LSM이 비활성이면 `landlock_unavailable`.
  - ABI ≥ 4면 TCP bind/connect를 handled로 두고, 허용 포트는 없다.
  - ABI ≥ 6이면 abstract unix socket과 signal을 scope로 막는다.
  - ABI ≥ 9면 `RESOLVE_UNIX`를 handled에 넣고 어떤 경로에도 주지 않는다.
  - `MAKE_SOCK`는 data-dir에만 준다.
- **완화 금지**: 거부를 완화하는 대안은 사용자 결정 없이 채택하지 않는다. 격리를 준비하거나 확인하지 못하면 preflight에서 hold하고, 그 뒤 Chrome이 기동하지 못하면 `execution_failed`로 끝난다(§9.3, D6, J85).
- **Linux cdp 시작 대기**: `startHostService`가 linux cdp에서 `Math.max(timeoutMs, LINUX_CDP_START_TIMEOUT_MS)`를 쓴다. 값은 30000이다. 호출부(`role-supervisor.mts:979`, 10초 전달)와 macOS 값은 바꾸지 않는다.
- **Windows 안내 문구**(unavailable 항목의 `message`): "Chrome connection is not available on Windows yet: no isolation equivalent to macOS was verified (home-read blocking)."
- **relay**(§9.4, J68)
  - `Host`가 정확히 `127.0.0.1:<port>` 또는 `localhost:<port>`가 아니면 403.
  - `Origin` 헤더가 있으면 403.
  - 제공하는 경로는 `GET /json/version`과 `/devtools/browser/<id>`(hex 32자)뿐이다. 나머지는 404.
  - 인증은 두지 않는다.
  - 활성 WebSocket은 1개다. 추가 upgrade는 409로 거부하고, 기존 연결이 닫힌 뒤에는 다시 받는다.
- **PREFLIGHT_PROBLEMS**: `isolation_unavailable`, `landlock_unavailable`, `seccomp_unavailable`, `scratch_unverified`를 추가한다.
- **ROOTS 밖 새 파일**: 그 파일을 만드는 task 안에서 `scripts/update-manifest.mjs`의 방문 목록, `package.json` `files`, `lib/installer/manifest.mjs` `FIXED`에 함께 추가한다(J70).
- **산출물 재생성**: 이 plan의 통합 task(TI)가 산출물, MANIFEST, baseline, pin을 다시 만든다(§17.3, J72).
- **로컬 테스트 준비**: 로컬에서 테스트를 실행하기 전에 `node scripts/build.mjs`를 실행한다.
- **테스트 환경**: proxy 변수(`NODE_USE_ENV_PROXY` 포함)를 모두 해제하고 `ARC_MCP_SYSTEM=off`로 실행한다.
- **CI 실행**: Orchestrator가 임시 `ci/` 브랜치를 push해 `native-prebuilds.yml`을 실행하고, 끝나면 그 브랜치를 지운다. 이 범위는 사용자가 위임했다. feature 브랜치 push는 따로 승인받는다.
- **CI 결과 전달**: Tester는 GitHub에 접속하지 않는다. Orchestrator가 받은 로그와 artifact의 절대 경로를 brief에 적는다.
- **전체 회귀 명령**: 이 plan에 두지 않는다.

## Review Focus

1. **Linux `TMPDIR` 이상값**: `TMPDIR`이 상대 경로, 없는 경로, 파일이거나 symlink여도 `/tmp`로 조용히 대체하지 않는다. realpath 결과가 절대 경로의 디렉터리가 아니면 `scratch_unverified`로 끝낸다. 테스트: T2 `arcTempRoot linux rejects …`.
2. **relay Host 변형**: 다음은 모두 403이다. 테스트: T4 `relay rejects foreign Host and any Origin`.
   - Host 없음
   - `LOCALHOST:<port>`
   - 다른 포트
   - `[::1]:<port>`
   - 포트 없는 `127.0.0.1`
   - `Origin: null`
3. **크거나 쪼개진 메시지**: 다음 경우에도 메시지가 깨지지 않고 순서가 유지된다. 테스트: T4 `relay frames large, fragmented and split messages`.
   - 64KiB를 넘는 프레임(64비트 길이)
   - fragmentation
   - pipe chunk 하나에 여러 `\0` 메시지
   - 메시지 하나가 여러 chunk로 나뉨
4. **세션 중 Chrome 종료**: relay가 WebSocket을 1011로 닫고 서버도 닫는다. `stop()`을 다시 불러도 같은 결과이고, 프로세스가 남지 않는다. 테스트: T4 `relay closes when the browser pipe ends`, T5 `linux cdp stop is idempotent`.
5. **`/opt/google/chrome/` 밖을 가리키는 후보**: 예를 들어 `/usr/bin/google-chrome`이 snap wrapper를 가리키면 그 후보를 건너뛴다. 남는 후보가 없으면 `browser_missing`. 테스트: T5 `linux chrome discovery requires realpath under /opt/google/chrome`.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1 | none | §14 #10·#13·#4 실측 결과가 T2~T5의 규칙과 분기를 정한다 |
| B2 | T2, T3 | T1 | T2는 #13 결과를 쓴다. T3는 #10 확정 규칙과 mask 표를 쓴다. 두 task의 Paths는 겹치지 않는다 |
| B3 | T4 | T1, T2 | `host-service.mts`와 `runtime-exports.json`을 T2와 같이 편집한다. #4 결과가 필요하다 |
| B4 | T5 | T3, T4 | `arc-sandbox`, relay, C12 해석을 통합한다. `native-prebuilds.yml`은 T3와, `host-service.mts`는 T4와 같은 파일이다 |
| B5 | TI | T2, T3, T4, T5 | deferred artifact를 재생성하고 확인한다(§17.3) |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `lib/runtime/*.mjs`, `shared/skill/runtime/*` | `node scripts/build.mjs && node scripts/update-runtime-assets.mjs` | `node scripts/update-runtime-assets.mjs --check` | TI |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | TI |
| 설치 baseline(`update:baselines` 출력) | `npm run update:baselines` | `npm run check:baselines` | TI |
| `tests/node/runtime-versions.test.mjs` `baselineHash` | 다시 계산한 runtime hash를 넣는다(안내: `pinned-outputs.json:5-11`) | `node --test tests/node/runtime-versions.test.mjs` | TI |
| `prebuilds/index.json`, `prebuilds/linux-{x64,arm64}-gnu/arc-sandbox`, `manifest.mjs` 필수 실행 파일 목록 | 5개 tuple 재빌드(J40, J70) | `node --test tests/node/native-loader.test.mjs` | P5(plan 외부) |
| `README*.md`, `docs/harness-operation*.md`(browser-cdp Linux 조건) | 수동 편집 | `npm run check:baselines` | P5(plan 외부, §10 문서) |

**in-task 공유 artifact**: `tests/node/fixtures/runtime-exports.json`
- T2, T4, T5가 export를 추가할 때마다 직접 갱신한다. 생성 스크립트는 없다(scout Q2).
- 이 파일은 `runtime-ts-contract.test.mjs`가 읽는다.
- 모듈 수는 바꾸지 않는다. P4는 새 runtime 모듈을 만들지 않는다.
- 세 task는 순서대로 진행한다.

## 작성자 판단 (spec 근거가 있거나 deliverable이 바뀌지 않는 것)

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | relay를 `host-service.mts` 안에 둔다 | 새 runtime 모듈을 만들면 `RUNTIME_MODULE_PATHS`, `COOPERATIVE_RUNTIME_MODULES`, `runtime-ts-contract` 모듈 수, runtime-hash 입력이 늘어난다. spec §13 파일 목록과도 맞다 |
| PJ2 | `arc-sandbox`는 범용 CLI `--exec-root <dir> --data-dir <dir> -- <program> [args…]`로 만든다. Chrome 인자는 TS에서 구성하고, 고정 허용 경로는 C 소스에 둔다 | §12.1의 `arc-sandbox -- /bin/sh -c …` 자체 검사가 제품과 같은 규칙을 거치게 하기 위해서다. exec-root에는 rx만 준다 |
| PJ3 | 종료 코드: 0 정상, 64 사용법, 65 `landlock_unavailable`, 66 `seccomp_unavailable`, 67 설정 실패, 127 execve 실패 | spec은 코드 이름만 정했다 |
| PJ4 | `--check` 모드: stdout에 `landlock-abi <n>`을 쓰고, 자식 프로세스에서 seccomp 설치를 시험한다. `--print-rules` 모드: 한 줄에 `<hex mask> <path>`를 쓴다 | preflight와 테스트가 같은 규칙을 관찰할 수 있다 |
| PJ5 | 고정 허용 경로가 없으면(ENOENT) 그 규칙만 건너뛴다. 그 밖의 오류는 67 | aarch64에는 `/lib64`, `/usr/lib64`가 없을 수 있다 |
| PJ6 | C12 `resolveNativeExecutableFrom('arc-sandbox', …)`가 실패하면 preflight는 `isolation_unavailable`. P5 재빌드 전에는 core에 바이너리가 없으므로 이 경로로 hold된다 | 격리 수단을 검증할 수 없다. §11 코드를 재사용한다 |
| PJ7 | `/json/version` 필드 매핑: `Browser`=product, `Protocol-Version`=protocolVersion, `User-Agent`=userAgent, `V8-Version`=jsVersion, `WebKit-Version`=revision, 그리고 `webSocketDebuggerUrl` | 기존 CDP 클라이언트와 호환된다 |
| PJ8 | 경로는 정확히 일치해야 한다(query가 붙으면 404). GET이 아니면 404. Host가 없으면 403 | §9.4 문언을 그대로 따랐다 |
| PJ9 | 메시지 최대 128 MiB, 넘으면 1009. binary는 1003. mask 없는 프레임은 1002. ping에는 pong | RFC 6455 기본 처리다 |
| PJ10 | §9.5 문장은 기존 문구 뒤에 `'; '`로 잇는다 | 기존 조건 문구가 `;`로 구분되어 있다 |
| PJ11 | Linux에서 `arcTempRoot`가 실패하면 `resolveGlobalPlaywright`는 `null`을 반환한다(결과는 `playwright_missing`) | §9.7 "probe가 실패하지 않게"를 따른다. Playwright는 J47로 hold다 |
| PJ12 | Claude Linux scratch의 루트는 Codex와 같은 `arcTempRoot`로 통일하고, 사용자가 지정한 `CLAUDE_CODE_TMPDIR`은 위임한 Claude 자식에서만 덮어쓴다 | D16. 경로 규칙이 하나면 복구 때도 같은 값을 계산한다 |
| PJ13 | Linux에서 준비 완료는 relay가 pipe로 보낸 `Browser.getVersion`이 `timeoutMs` 안에 성공하는 것으로 판단한다 | pipe 모드에서는 `DevToolsActivePort`가 없다 |
| PJ14 | 테스트에서 호스트 OS는 `HostIo.platform`과 `buildToolContext({hostPlatform, temp})`로 주입한다. 기본값은 `process.platform` | §12.1 OS 주입형 테스트 |
| PJ15 | `tests/node/fixtures/rule-pins.json`은 변경하지 않는다 | 검색해 보니 §9.5 문구를 고정한 pin이 없다. 이 문구를 고정한 곳은 `tool-access.test.mjs:736-738`(T5)과 `docs/harness-operation.md`(P5)다 |

---

### Task T1: §14 #10·#13 실측(#4·#8·#5 포함)

**Files:** feature 브랜치는 바꾸지 않는다. probe 브랜치에서만 작업한다.
- Modify (probe 브랜치 `ci/browser-cdp-linux-probe`, 기점 504da312. 아직 push하지 않은 feature 브랜치는 공개하지 않는다)
  - `ci-probe/linux.mjs`
  - `ci-probe/linux/landlock.c`
  - `ci-probe/common.mjs`(필요할 때만)
  - `.github/workflows/native-prebuilds.yml`: probe 브랜치에서만 Linux probe job 하나로 바꾼다. trigger는 `workflow_dispatch`뿐이다.

**Parallel:**
- Batch: B1
- After: none
- Paths: `ci-probe/linux.mjs`, `ci-probe/common.mjs`, `ci-probe/linux/landlock.c`, `.github/workflows/native-prebuilds.yml`(모두 probe worktree 한정)
- Shared: none
- Serial reason: none

**Interfaces:**
- Consumes: 504da312의 probe C 헬퍼와 L-S3 진단 모드(SEQPACKET 허용).
  - 원본은 probe worktree 안에 있다.
  - 원본은 검증된 규칙의 근거로만 쓰며, 제품 코드로 복사하지 않는다.
- Produces: Orchestrator 측정 기록(`.git/arc/handoff/windows-p4-browser-cdp-linux.md`의 측정 절). 담을 내용:
  - (a) ABI 8과 ABI 4 제한 각각에서 확정 규칙의 판정: Chrome 기동, `Browser.getVersion`, 홈 file:// 오류 문자열, 외부 HTTP·WebSocket 오류 문자열, selftest 표, 정리 후 잔존 수
  - (b) Landlock 허용 경로별 mask 표. T3가 이 값을 고정한다.
  - (c) #13 Claude Code Linux sandbox 임시 경로 규칙. 코드 근거를 인용한다.
  - (d) #4 agent-browser가 요청한 경로 목록과 동시 WebSocket 수
  - (e) #8 업데이터 관찰
  - (f) #5 CI에서 실행할 수 있는지

**Steps**
- [ ] **Step 1: 브랜치와 brief 준비(Orchestrator).** probe 브랜치와 worktree를 504da312에서 만든다. Implementer brief에 다음을 적는다.
  - 실제 경로, 브랜치, HEAD
  - 현재 `--selftest`는 `strict`만 받는다는 점
- [ ] **Step 2: 확정 규칙 모드 `final` 추가(Implementer).** L-S3의 SEQPACKET 허용 진단 모드를 `final` 모드로 정리한다. 규칙은 Global Constraints의 seccomp·Landlock 그대로다. 다음 판정을 추가한다.
  - 홈 마커 file:// navigate의 `errorText`
  - `http://example.com/` navigate의 결과
  - `Runtime.evaluate`로 연 `new WebSocket('ws://example.com')`의 error·close
  - 기존 selftest 전부. `final`에서는 `unixSeqpacket` 기대값이 0(성공)이다.
  - 격리 없는 Chrome으로 같은 홈 파일과 외부 주소를 여는 대조군. 대조군이 성공해야 차단 판정이 의미가 있다.
  - 정리 후 잔존 프로세스 수

  실행 조건:
  - runner의 native ABI와 ABI 4 제한을 각각 실행한다.
  - `final` 실행은 각각 3회 반복한다.
  - Landlock 허용 경로와 mask를 `<hex> <path>` 형식으로 출력한다.
- [ ] **Step 3: #4 probe.**
  1. 격리 없는 Chrome을 `--remote-debugging-pipe`로 띄운다.
  2. 최소 relay를 붙인다. probe 전용이며 `/json/version`과 `/devtools/browser/<id>`만 응답한다. 그 밖의 요청 경로는 기록한다.
  3. agent-browser 0.45.1을 `--cdp <url>`로 붙여 `open about:blank`, `snapshot`, `screenshot`을 실행한다.
  4. 요청 경로와 동시 WebSocket 수를 기록한다.
- [ ] **Step 4: #13 확인.**
  1. `@anthropic-ai/claude-code` 2.1.356을 새 prefix에 설치한다.
  2. 번들에서 sandbox 임시 디렉터리를 만드는 식을 찾는다(`claude-` 근처, `tmpdir`, `TMPDIR`, `/tmp/claude`).
  3. 찾은 코드 조각을 artifact로 저장한다.
  4. 빈 HOME과 인증 정보 없는 환경에서 `claude -p`를 시간제한을 두고 실행하고, `strace -f -e trace=file`로 만들거나 연 임시 경로를 기록한다. `TMPDIR`을 지정하지 않은 경우와 다른 디렉터리로 지정한 경우를 비교한다.

  인증 정보는 쓰지 않는다. 로그인 오류로 끝나도 관찰 결과만 기록한다. 경로가 나타나지 않으면 "모호함"이다.
- [ ] **Step 5: #8과 #5 기록.**
  - #8: `/opt/google/chrome` 아래 업데이터 계열 실행 파일과 `/etc/cron.daily/google-chrome`이 있는지 기록한다.
  - #5: 구 커널 runner가 없으면 "CI 불가 → §12.3 #6"으로 기록한다.
- [ ] **Step 6: 실행과 정리(Orchestrator).** `ci/browser-cdp-linux-probe` push → `native-prebuilds.yml` 실행 → artifact 수집 → 원격 브랜치 삭제. 모두 위임 범위이며 결과를 보고한다.
- [ ] **Step 7: 판정(Tester, task mode).** artifact 원본을 아래 완료 기준과 대조해 판정 표로 보고한다.

**완료 기준**
- ABI 8 확정 규칙에서 다음이 모두 성립한다.
  - Chrome이 기동하고 `Browser.getVersion`이 성공한다.
  - 홈 file://이 `net::ERR_ACCESS_DENIED`다.
  - 외부 HTTP·WebSocket이 `ERR_INTERNET_DISCONNECTED`이거나 연결 실패 계열이며, 받은 응답이 0이다.
  - selftest가 기대값과 일치한다.
  - 정리 후 잔존 프로세스가 0이다.
- ABI 4 제한에서도 같은 결과다.
- (b)~(f)가 모두 기록되어 있다.

**분기**

| 결과 | 처리 |
|---|---|
| #10 실패(기동 실패·멈춤, 홈 읽기 성공, 외부 응답 수신 중 하나) | T3~T5·TI를 hold한다. Orchestrator가 사용자에게 보고한다(§9.3). 개정 plan은 T2와 "linux cdp preflight → `isolation_unavailable`"로 줄어든다 |
| #13이 가정과 다름(측정 결과 이 행에 해당) | 사용자 결정 D16에 따라 T2에서 `CLAUDE_CODE_TMPDIR`을 지정한다 |
| #13이 모호함 | Claude bridge Linux cdp를 `scratch_unverified`로 hold한다 |
| #4에서 `/json/list`나 page WebSocket이 필요함 | T4·T5를 hold하고 §9.4 재결정을 Orchestrator에 반환한다 |
| #4에서 동시 연결이 2개 이상 필요함 | J68에 따라 Linux cdp를 hold하고 재결정한다 |
| #8에서 Chrome 디렉터리 안에 업데이터 실행 파일이 있음 | 기록하고 Orchestrator에 보고한다 |

**관련 테스트·검사**: probe workflow run(CI 전용).
**pin 검색**: feature 브랜치 변경이 없으므로 해당 없다.
**커밋**: 없다. Orchestrator가 accepted no-change로 기록한다.

---

### Task T2: `arcTempRoot` Linux 행과 Linux·win32 경로 판정(§9.7 Linux 행, §9.1)

**Files:**
- Modify: `src/runtime/host-service.mts`
  - `:74` `arcTempRoot`의 linux 행과 `TempOptions` 키 `isDirectory`
  - `:67` `hostDirFor`
  - `resolveGlobalPlaywright`의 linux 실패 처리(PJ11)
  - `PREFLIGHT_PROBLEMS`
  - `:124` win32 cdp 판정과 `hostServicePreflight`의 `message`
  - `:42-66` `PLAYWRIGHT_LAUNCHER_SOURCE`의 신호 처리기 순서
- Modify: `src/runtime/tool-access.mts`
  - `:283` `claudeScratchParent`
  - `:375-376` Claude `scratchRoot`·`scratchParent`
  - `Adapter` 타입과 `buildToolContext`에서 `scratchParent`로 `platform`, `temp` 전달
- Modify: `src/runtime/role-supervisor.mts`
  - `buildBridgeInvocation`이 `buildToolContext`에 `hostPlatform: hostOs`를 넘기고, Linux의 Claude 위임이며 `toolContext`가 있으면 `childEnv: {CLAUDE_CODE_TMPDIR: <arcTempRoot>}`를 반환한다. Grok `childEnv`는 그대로다.
- Modify: `src/runtime/role-dispatch-policy.mts:103`(`scratch_unverified` 해제 안내)
- Modify: `tests/node/fixtures/runtime-exports.json`(새 export `WINDOWS_CDP_UNAVAILABLE_MESSAGE`)
- Test: `tests/node/host-service.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`

**Parallel:**
- Batch: B2
- After: T1
- Paths: `src/runtime/host-service.mts`, `src/runtime/tool-access.mts`, `src/runtime/role-supervisor.mts`, `src/runtime/role-dispatch-policy.mts`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/host-service.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `tests/node/fixtures/runtime-exports.json` (in-task), `lib/runtime/*.mjs` (deferred), `MANIFEST.sha256` (deferred), `tests/node/fixtures/pinned-outputs.json` (deferred)
- Serial reason:
  - T1 #13 결과가 Claude scratch 규칙을 정한다.

**Interfaces:**
- Consumes (P2에서 구현됨)
  - `arcTempRoot(platform:NodeJS.Platform = process.platform, {tmpdir, realpath, owned}={}): string`
  - adapter `scratchRoot({id8, uid, platform, temp})`
  - `buildToolContext({..., hostPlatform, temp})`
  - `HostIo.platform`
  - `nativeScratchFor`의 platform 전달
- Produces
  - `arcTempRoot` linux 행
    - 결과: `realpath(tmpdir())`
    - 결과가 절대 경로이고 io 키 `isDirectory?: (dir:string)=>boolean`(기본값 `fs.statSync(dir).isDirectory()`)가 true여야 한다.
    - 아니면 win32와 같은 오류(`Temp directory could not be verified`, `reasonCode: 'scratch_unverified'`)를 던진다.
  - `hostDirFor(dispatchId: string, options?: {platform?: NodeJS.Platform; uid?: number; temp?: TempOptions}): string`
    - linux: `${arcTempRoot('linux')}/arc-host-${uid}-${id8}`. uid 기본값은 `process.geteuid()`.
    - darwin: 기존 값.
    - win32: 기존 값. host 서비스가 모두 hold되므로 쓰이지 않는다.
    - 호출부는 인자를 바꾸지 않는다. Linux에서 `arcTempRoot`가 실패하면 `scratch_unverified`가 그대로 전달되어야 한다.
  - `PREFLIGHT_PROBLEMS`에 `'isolation_unavailable'`, `'scratch_unverified'`
  - `claudeScratchParent({uid, platform = process.platform, temp})`
    - darwin·win32: 기존 값.
    - linux: `${arcTempRoot('linux', temp)}/claude-${uid}`.
    - 알려진 한계: 복구(`reapRecordedHostServices`)는 현재 프로세스의 `os.tmpdir()`로 경로를 다시 계산한다. 위임을 시작한 세션과 `TMPDIR`이 다르면 scratch와 host 폴더가 남을 수 있다. 프로세스 정리에는 영향이 없다.
  - `WINDOWS_CDP_UNAVAILABLE_MESSAGE`(§9.1 문구). win32 cdp의 unavailable 항목은 `{mechanism, problem, message}`다. 다른 항목은 `{mechanism, problem}` 그대로다.

**Steps**
- [x] **Step 1: 실패하는 테스트 작성.**
  - `tests/node/host-service.test.mjs`
    - `arcTempRoot linux resolves os.tmpdir realpath`: 주입 `tmpdir:()=>'/t/link'`, `realpath:()=>'/t/real'`, `isDirectory:()=>true`이면 `'/t/real'`.
    - `arcTempRoot linux rejects relative, missing, file and non-absolute realpath`: 각각 `reasonCode==='scratch_unverified'`로 throw한다.
    - `hostDirFor keeps darwin name and adds uid on linux`
      - `hostDirFor('ab-cd-ef12-3456',{platform:'darwin'})==='/private/tmp/arc-host-abcdef12'`
      - linux에서 uid 1001이면 `<root>/arc-host-1001-abcdef12`
    - `win32 cdp preflight is isolation_unavailable`
      - `hostServicePreflight({services:['browser-cdp'], io:{platform:'win32', access: async()=>{}}})`의 결과가 `{reason:'permission_scope_unverified', unavailable:[{mechanism:'service.browser-cdp', problem:'isolation_unavailable', message: WINDOWS_CDP_UNAVAILABLE_MESSAGE}]}`다. 기존 `:66-73`의 `browser_missing` 기대값을 바꾼다.
      - `access`는 한 번도 호출되지 않는다(D13).
    - `PREFLIGHT_PROBLEMS includes new codes`
    - `linux playwright probe returns null when temp root is unverified`
    - `playwright launcher registers signal handlers before announcing`: 시작 알림을 받자마자 SIGTERM을 보내도 `close()`를 거쳐 종료 0이다. 수명 타이머가 먼저 끝나는 경우도 같다.
    - 기존 `:760-763`의 `arcTempRoot('linux')` 단언을 새 규칙으로 바꾼다.
    - 기존 darwin 상수 테스트에는 `platform:'darwin'`을 명시한다. 기대값은 바꾸지 않는다.
  - `tests/node/role-dispatch-policy.test.mjs`: `scratch_unverified` 안내가 `/^Set /`를 유지하고 `TMPDIR`과 `TEMP`를 모두 언급한다.
  - `tests/node/tool-access-scratch.test.mjs`, `tests/node/tool-access.test.mjs`
    - `linux scratch roots use arcTempRoot`: `temp`를 주입한 `buildToolContext({platform:'codex', hostPlatform:'linux', temp, …}).scratch`가 `<root>/arc-bridge-<id8>`이고 `nativeScratchFor`가 `<root>/arc-native-<id8>`다. `tool-access.test.mjs:1026-1038`의 `T6-posix-unchanged`에서 linux 부분만 새 값으로 바꾸고 darwin은 그대로 둔다.
    - `tool-access-scratch.test.mjs:199-210`은 Linux에서 실행해도 통과하도록 OS별 기대값을 쓴다.
    - darwin 기대값은 그대로 둔다.
    - `claude scratchParent on linux uses arcTempRoot`: 주입한 루트 아래 `claude-<uid>`와 `claude-<uid>/arc-bridge-<id8>`이고, 검증 실패는 `scratch_unverified`다. darwin은 그대로다.
  - `buildBridgeInvocation` 테스트(기존 파일에 추가)
    - `linux claude child env sets CLAUDE_CODE_TMPDIR to the scratch root`: 값이 `path.dirname(toolContext.parent)`와 같다. 첫 실행과 resume 모두 해당한다.
    - darwin·win32의 Claude, Linux의 Codex, `toolContext`가 없는 Claude에는 이 변수가 없다.
- [x] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test tests/node/host-service.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/tool-access.test.mjs tests/node/role-dispatch-policy.test.mjs` → 새 테스트가 FAIL한다.
- [x] **Step 3: 구현.**
  - win32이고 `kind==='cdp'`이면 탐색 전에 `'isolation_unavailable'`을 반환한다.
  - linux `resolveGlobalPlaywright`는 `arcTempRoot`가 실패하면 `null`을 반환한다.
  - `hostDirFor`, `claudeScratchParent`, Claude `scratchRoot`·`scratchParent`를 위 시그니처로 바꾼다. platform 기본값은 `process.platform`이다.
  - 런처 소스에서 `close`와 신호 처리기를 서버 생성 직후, 타이머와 stdout 기록보다 먼저 둔다.
  - `scratch_unverified` 안내: "Set TMPDIR (TEMP on Windows) to a local directory owned by the current user, then try again."
  - 기존 인자 없는 호출(`role-supervisor.mts:500,555`, `native-host-service.mts:211`, `tool-access.mts:666`)은 기본값으로 동작한다.
  - `runtime-exports.json`을 직접 갱신한다.
- [x] **Step 4: 통과 확인.**
  - Step 2 명령과 `node --test tests/node/runtime-ts-contract.test.mjs` → PASS.
  - darwin pin 소비자 `node --test tests/node/native-host-service.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/tui-app.test.mjs` → 기대값을 바꾸지 않고 PASS.
- [x] **Step 5: Commit(Orchestrator, 수락 후).** `git add src/runtime/host-service.mts src/runtime/tool-access.mts src/runtime/role-supervisor.mts src/runtime/role-dispatch-policy.mts tests/node/role-bridge-run.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/host-service.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/tool-access.test.mjs tests/node/fixtures/runtime-exports.json && git commit -m "feat(runtime): Linux arcTempRoot 경로와 Windows cdp hold"`

**완료 기준**
- Step 4의 테스트가 모두 PASS한다.
- darwin pin 소비자의 기대값이 바뀌지 않는다.
- `role-supervisor.mts`는 위 `buildBridgeInvocation` 변경만 하고, `native-host-service.mts`는 편집하지 않는다.

**필요 검사**: fresh Tester(task mode)가 로컬 macOS에서 Step 4의 명령을 실행하고, `git diff`로 darwin 문자열이 바뀌지 않았는지 확인한다.

**pin 검색 결과**: `/private/tmp/(arc-|claude-)`, `hostDirFor`, `nativeScratchFor`, `PREFLIGHT_PROBLEMS`를 고정한 곳은 다음 10곳이다.
- `fixtures/runtime-exports.json`
- `host-service`, `native-host-service`, `role-bridge-args`, `role-bridge-resume`, `role-bridge-run`, `role-routing-dispatch`, `tool-access-scratch`, `tool-access`, `tui-app` 테스트

darwin 값은 바꾸지 않고 다시 실행한다. Linux 값을 고정한 곳은 `host-service.test.mjs:760-763`과 `tool-access.test.mjs:1026-1038`이며 이 task에서 바꾼다. runtime-hash pin은 TI에서 처리한다.

**변경 없음**
- `native-host-service.mts`: J69, Δ12.
- `role-supervisor.mts`의 supervisor·정리 경로: 기본 인자로 충분하다.

---

### Task T3: `arc-sandbox` 네이티브 런처와 CI 자체 검사(§9.3, §10, §12.1)

**Files:**
- Create: `native/sandbox_linux.c`
- Modify: `native/binding.gyp`. `OS=="linux"`에서만 실행 파일이고 다른 OS에서는 `type: none`인 타깃 `arc-sandbox`를 추가한다. `arc-launcher`와 같은 형태다.
- Modify: `scripts/build-native.mjs`
  - linux tuple에서 `arc-sandbox`를 산출한다.
  - P1의 `executables` 기록 경로로 `{"arc-sandbox": {file: "arc-sandbox", sha256}}`를 기록한다.
  - digest 입력에 `native/sandbox_linux.c`를 넣는다.
- Modify (J70, Δ13): `scripts/update-manifest.mjs`(방문 목록), `package.json`(`files`), `lib/installer/manifest.mjs`(`FIXED`). 세 곳 모두에 `native/sandbox_linux.c`를 추가한다.
- Modify: `.github/workflows/native-prebuilds.yml`
  - linux matrix job에 호스트 자체 검사 step을 추가한다.
  - trigger paths에 `tests/node/arc-sandbox.test.mjs`를 추가한다.
- Create: `tests/node/arc-sandbox.test.mjs`. `run-suites.mjs`가 자동으로 포함한다(scout Q4).

**Parallel:**
- Batch: B2
- After: T1
- Paths: `native/sandbox_linux.c`, `native/binding.gyp`, `scripts/build-native.mjs`, `scripts/update-manifest.mjs`, `package.json`, `lib/installer/manifest.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/arc-sandbox.test.mjs`
- Shared: `MANIFEST.sha256` (deferred), `prebuilds/index.json` (P5), `prebuilds/linux-*/arc-sandbox` (P5)
- Serial reason:
  - T1 #10이 확정한 규칙과 mask 표를 구현한다.
  - `executables` 기록, OS 분기, `FIXED`는 기존 구조를 확장한다. 지금 `executables`는 Windows에서만 기록된다.

**Interfaces:**
- Consumes
  - T1 측정 기록 (a)(b)
  - P1의 `build-native.mjs` `executables` 기록 함수와 `binding.gyp` 조건 구조
- Produces: 실행 파일 `arc-sandbox`

  | 호출 | 동작 |
  |---|---|
  | `arc-sandbox --check` | 종료 0, stdout `landlock-abi <n>\n`. 실패하면 65 또는 66 |
  | `arc-sandbox --print-rules --exec-root <dir> --data-dir <dir>` | 종료 0, 한 줄에 `<hex mask> <realpath>` |
  | `arc-sandbox --exec-root <dir> --data-dir <dir> -- <program> [args…]` | `execve`. fd 3/4를 포함해 상속된 fd를 닫지 않는다 |

  종료 코드는 PJ3를 따른다.

**Steps**
- [x] **Step 1: 실패하는 테스트 작성.** 파일은 `tests/node/arc-sandbox.test.mjs`다.
  - 대상 바이너리는 `process.env.ARC_SANDBOX_BIN`이다. 값이 없거나 Linux가 아니면 `{skip:'linux arc-sandbox binary required'}`.
  - 격리 실행 형식: `arc-sandbox --exec-root /usr --data-dir <tmp>/dd -- /bin/sh -c 'exec python3 -I -S -c "<script>"'`. 스크립트는 결과를 JSON 한 줄로 출력한다.
  - 테스트 항목
    - `check reports landlock abi >= 3`
    - `print-rules matches the T1 mask table`
      - 고정 경로별 mask가 다음과 같다(T1 (b)).

        | 경로 | mask |
        |---|---|
        | exec-root, `/lib`, `/lib64`, `/usr/lib`, `/usr/lib64`, `/usr/local/lib` | `0xd` |
        | data-dir | `0x73be` |
        | `/dev` | ABI ≥ 5 `0x800c`, 그 밖 `0xc` |
        | `/dev/null` | `0x2` |
        | `/proc`, `/sys/devices/system/cpu`, `/etc/fonts`, `/usr/share/fonts`, `/usr/share/fontconfig`, `/usr/share/glib-2.0/schemas` | `0xc` |
        | `/etc/ld.so.cache`, `/etc/resolv.conf`, `/etc/hosts`, `/etc/nsswitch.conf`, `/etc/localtime` | `0x4` |

      - 존재하는 경로는 모두 행이 있다. 존재하지 않는 경로는 행이 없다.
      - data-dir 행에는 `MAKE_SOCK(0x200)`이 있다. 그 밖의 행에는 `0x200`이 없다.
      - exec-root 행은 `EXECUTE|READ_FILE|READ_DIR`뿐이다.
    - `socket rules`
      - `errno 13`이어야 하는 것: `AF_INET` STREAM·DGRAM, `AF_INET6`, `AF_VSOCK(40)`, `AF_UNIX` DGRAM, `AF_UNIX` DGRAM|SOCK_NONBLOCK, `AF_NETLINK`+`NETLINK_AUDIT(9)`, `socketpair(AF_INET…)`
      - 성공해야 하는 것: `AF_UNIX` STREAM, `AF_UNIX` SEQPACKET, `AF_NETLINK`+`NETLINK_ROUTE(0)`, `socketpair(AF_UNIX, STREAM)`
    - `connect is denied`: 격리 밖에 pathname 리스너 `<tmp>/host.sock`과 abstract 리스너 `\0arc-test-<rand>`를 둔다. 격리 안에서 connect하면 둘 다 EACCES이고, 리스너가 받은 연결은 0건이다.
    - `bind limited to data-dir`: `<tmp>/dd/s.sock`은 성공하고 `<tmp>/outside.sock`은 EACCES다.
    - `io_uring returns ENOSYS`: ctypes `syscall(425,1,buf)`가 errno 38이다.
    - `home read denied`: `$HOME/arc-sandbox-marker-<rand>`를 열면 errno 13이다.
    - `x32 syscall kills (x86_64 only)`: `syscall(39|0x40000000)`을 부르면 자식이 SIGSYS로 끝난다.
    - `program outside exec-root exits 67`
    - `usage error exits 64`
- [x] **Step 2: 실패 확인.** 로컬 macOS에서 `node --test tests/node/arc-sandbox.test.mjs`가 skipped인지 확인한다. Linux에서의 실패는 CI에서 확인한다.
- [x] **Step 3: `native/sandbox_linux.c` 구현.**
  - 근거는 T1에서 확정한 probe 브랜치의 `ci-probe/linux/landlock.c`다. 참고만 하고 제품 코드는 새로 작성한다.
  - 소스에 직접 정의할 상수(§9.3)
    - Landlock syscall(x86_64와 aarch64 공통): `create_ruleset 444`, `add_rule 445`, `restrict_self 446`
    - x86_64: `socket 41`, `connect 42`, `socketpair 53`
    - aarch64: `socket 198`, `socketpair 199`, `connect 203`
    - `io_uring_setup/enter/register`: 425/426/427
    - `AUDIT_ARCH_X86_64 0xC000003E`, `AUDIT_ARCH_AARCH64 0xC00000B7`, `__X32_SYSCALL_BIT 0x40000000`
    - `SECCOMP_RET_KILL_PROCESS 0x80000000`, `SECCOMP_RET_ERRNO 0x00050000`, `SECCOMP_RET_ALLOW 0x7fff0000`
    - `EACCES 13`, `ENOSYS 38`
    - `AF_UNIX 1`, `AF_NETLINK 16`, `NETLINK_ROUTE 0`, `SOCK_STREAM 1`, `SOCK_SEQPACKET 5`, `SOCK_CLOEXEC 0x80000`, `SOCK_NONBLOCK 0x800`
  - Landlock handled 값
    - handled fs: ABI1 `0x1fff`, ABI≥2 `|0x2000`, ABI≥3 `|0x4000`, ABI≥5 `|0x8000`, ABI≥9 `|0x10000`
    - net(ABI≥4): `1|2`
    - scope(ABI≥6): `1|2`
    - ruleset_attr 크기: ABI<4는 8, ABI 4~5는 16, ABI≥6은 24
    - `LANDLOCK_CREATE_RULESET_VERSION 1`, `LANDLOCK_RULE_PATH_BENEATH 1`
    - data-dir mask: `0x73be & handled`. T1 (b)와 일치해야 한다.
  - 적용 순서(§9.3 1→5)
    1. `PR_SET_NO_NEW_PRIVS`
    2. ruleset 생성
    3. 허용 경로 추가(§9.3 목록, exec-root rx, data-dir)
    4. `restrict_self`
    5. seccomp(`PR_SET_SECCOMP`, `SECCOMP_MODE_FILTER`)
    6. `execve`
  - BPF 순서: arch → x32 → socket → connect → socketpair → io_uring → ALLOW.
  - socket type은 `args[1]` 하위 32비트를 `& ~(SOCK_CLOEXEC|SOCK_NONBLOCK)`한 값으로 판정한다.
  - 파일 규칙에는 handled에 속하는 파일 권한만 넣는다.
  - 오류 처리
    - program realpath가 exec-root 밖이면 67.
    - Landlock이 ENOSYS·EOPNOTSUPP이거나 ABI<3이면 65.
    - seccomp 설치에 실패하면 66.
    - `--check`는 fork한 자식에서 seccomp 설치를 시험한다.
- [x] **Step 4: 빌드와 배포 목록.**
  - `binding.gyp` `OS=="linux"` 조건에 `{"target_name":"arc-sandbox","type":"executable","sources":["sandbox_linux.c"]}`를 추가한다.
  - `build-native.mjs`가 `arc-sandbox`를 산출하고 sha256을 기록하게 한다.
  - `native/sandbox_linux.c`를 `update-manifest.mjs`, `package.json` `files`, `manifest.mjs` `FIXED`에 추가한다.
  - darwin·win32 산출은 바꾸지 않는다.
- [x] **Step 5: CI.** linux matrix job에서 컨테이너 빌드가 끝난 뒤 호스트 커널에서 다음 step을 실행한다. `ubuntu-24.04`와 `ubuntu-24.04-arm` 둘 다 대상이다.
  ```
  chmod +x build/native/$TUPLE/arc-sandbox && ARC_SANDBOX_BIN=$PWD/build/native/$TUPLE/arc-sandbox node --test tests/node/arc-sandbox.test.mjs
  ```
- [x] **Step 6: 통과 확인.**
  - CI(위임된 임시 브랜치): `linux (ubuntu-24.04, linux-x64-gnu)`, `linux (ubuntu-24.04-arm, linux-arm64-gnu)` → `arc-sandbox.test.mjs` 전부 PASS. arm에서는 x32 테스트만 skip이다. 기존 `safe-fs`·`native-loader` 테스트와 macos·windows job도 PASS.
  - 로컬: `node --test tests/node/safe-fs.test.mjs tests/node/native-loader.test.mjs tests/node/manifest.test.mjs` → PASS. 단 `MANIFEST.sha256` 해시가 낡아서 생긴 실패만 TI로 미룬다. FIXED나 허용 목록 관련 실패는 T3 결함이다.
- [x] **Step 7: Commit(Orchestrator, 수락 후).** `git add native/sandbox_linux.c native/binding.gyp scripts/build-native.mjs scripts/update-manifest.mjs package.json lib/installer/manifest.mjs .github/workflows/native-prebuilds.yml tests/node/arc-sandbox.test.mjs && git commit -m "feat(native): Linux arc-sandbox Landlock·seccomp 런처"`

**완료 기준**
- 두 Linux CI job에서 자체 검사가 PASS한다.
- darwin 빌드가 바뀌지 않는다.
- `prebuilds/`는 커밋하지 않는다(P5).

**필요 검사**: fresh Tester(task mode)가 전달받은 CI 로그를 확인하고 Step 6 로컬 명령을 실행한다. 이 task는 위험 의존이 있어 Tester를 생략할 수 없다.

**pin 검색 결과**
- `native-loader.test.mjs`(P1 소유)
- `manifest.test.mjs`(FIXED)
- `MANIFEST.sha256`(deferred to TI)
- 그 밖의 pin은 검색 범위 안에서 찾지 못했다.

---

### Task T4: 호스트 CDP relay(§9.4, J68)

**Files:**
- Modify: `src/runtime/host-service.mts`(`startCdpRelay`)
- Modify: `tests/node/fixtures/runtime-exports.json`
- Test: `tests/node/host-service.test.mjs`

**Parallel:**
- Batch: B3
- After: T1, T2
- Paths: `src/runtime/host-service.mts`, `tests/node/host-service.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `tests/node/fixtures/runtime-exports.json` (in-task), `lib/runtime/*.mjs` (deferred), `tests/node/fixtures/pinned-outputs.json` (deferred)
- Serial reason:
  - T2와 같은 파일을 편집한다.
  - T1 #4 결과가 relay 범위를 확정한다.

**Interfaces:**
- Consumes: Node 표준 모듈만 쓴다.
- Produces
  - `startCdpRelay({toBrowser, fromBrowser, timeoutMs}: {toBrowser: NodeJS.WritableStream; fromBrowser: NodeJS.ReadableStream; timeoutMs: number}): Promise<{port:number; url:string; close():Promise<void>; closed:Promise<void>}>`
    - `127.0.0.1:0`에서 listen한다.
    - pipe로 보낸 `Browser.getVersion`이 성공하면 resolve한다. 실패하거나 시간을 넘기면 `startFailed()`로 reject한다(PJ13).
    - `url`은 `http://127.0.0.1:<port>`다.
    - `fromBrowser`가 끝나면 열린 소켓을 1011로 닫고 서버를 닫은 뒤 `closed`를 resolve한다.
  - `CDP_RELAY_MAX_MESSAGE_BYTES = 134217728`

**Steps**
- [x] **Step 1: 실패하는 테스트 작성(`host-service.test.mjs`).**
  - 가짜 브라우저: PassThrough 두 개로 만든다. `\0` 구분 JSON을 읽는다. `Browser.getVersion`에는 `{protocolVersion:'1.3', product:'Chrome/158.0.8127.37', revision:'@r', userAgent:'UA', jsVersion:'15.8'}`로, 그 밖의 메서드에는 `{id, result:{echo: method}}`로 응답한다.
  - `relay serves /json/version with tokenized browser url`
    - 응답은 200이다.
    - `Browser==='Chrome/158.0.8127.37'`, `Protocol-Version==='1.3'`다.
    - `webSocketDebuggerUrl`이 `/^ws:\/\/127\.0\.0\.1:<port>\/devtools\/browser\/[0-9a-f]{32}$/`와 맞는다.
    - `Host: localhost:<port>`도 200이다.
  - `relay rejects foreign Host and any Origin`
    - `http.request`로 Host 없음, `LOCALHOST:<port>`, `127.0.0.1:<port+1>`, `[::1]:<port>`, `127.0.0.1`, `example.com:<port>`를 보내면 403이다.
    - `Origin: http://127.0.0.1:<port>`와 `Origin: null`도 403이다.
    - upgrade 요청에도 같은 결과다.
  - `relay returns 404 for other paths and tokens`: `/json/list`, `/json`, `/json/version?x=1`, `/devtools/page/<id>`, 다른 토큰으로의 upgrade, `POST /json/version`.
  - `relay forwards CDP messages with id remapping`
    - `{id:1,method:'Target.getTargets'}`를 보내면 `{id:1,result:{echo:'Target.getTargets'}}`를 받는다.
    - 브라우저 쪽 id는 relay 내부 id와 겹치지 않는다.
    - id가 없는 이벤트는 그대로 전달된다.
  - `relay frames large, fragmented and split messages`(raw `net`)
    - 70,000바이트(16비트 길이), 70KiB·5MiB(64비트 길이) 메시지
    - FIN=0 + continuation 3조각이 메시지 1개로 전달된다.
    - chunk 하나에 든 메시지 2개가 2개로 나와야 한다. 3 chunk로 나뉜 메시지 1개는 1개로 나와야 한다.
  - `relay enforces frame rules`: mask가 없으면 1002, binary면 1003, 헤더 길이가 최대치를 넘으면 1009, ping에는 같은 payload의 pong.
  - `relay allows one active websocket`(J68, Δ15): 첫 연결이 열린 동안 두 번째 upgrade는 409이고, 첫 연결이 닫힌 뒤에는 연결된다.
  - `relay closes when the browser pipe ends`: 클라이언트가 1011을 받는다. `closed`가 resolve된다. 새 연결은 ECONNREFUSED다.
  - `relay start fails when Browser.getVersion times out`: `reasonCode==='execution_failed'`로 실패하고, 서버는 닫혀 있다.
- [x] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test tests/node/host-service.test.mjs` → FAIL.
- [x] **Step 3: 구현.**
  - `node:http` `request`·`upgrade`에서 Host·Origin을 먼저 검사한 뒤 경로를 판정한다.
  - 토큰은 `randomBytes(16).toString('hex')`다.
  - handshake는 `Sec-WebSocket-Version: 13`과 key가 있어야 한다. 없으면 400이다. accept는 SHA-1(key + RFC 6455 GUID)의 base64다.
  - pipe 쪽은 `\0` 단위로 버퍼링하고, 보낼 때는 `JSON + '\0'`로 쓴다.
  - id는 relay 카운터와 `Map<relayId, clientId>`로 다시 매핑한다. 연결이 닫히면 그 연결의 매핑을 버린다.
- [x] **Step 4: 통과 확인.** Step 2 명령과 `node --test tests/node/runtime-ts-contract.test.mjs` → PASS. `runtime-exports.json`은 직접 갱신한다.
- [x] **Step 5: Commit(Orchestrator, 수락 후).** `git add src/runtime/host-service.mts tests/node/host-service.test.mjs tests/node/fixtures/runtime-exports.json && git commit -m "feat(runtime): Linux CDP pipe relay"`

**완료 기준**
- macOS 로컬에서 PASS한다.
- T5 전에는 relay를 호출하는 곳이 없다.

**필요 검사**: fresh Tester(task mode)가 `node scripts/build.mjs && node --test tests/node/host-service.test.mjs tests/node/tool-access.test.mjs tests/node/runtime-ts-contract.test.mjs`를 실행한다.

**pin 검색 결과**: `runtime-exports.json`(in-task), runtime-hash(TI).

---

### Task T5: Linux cdp 실행 통합, preflight, §9.5 문구, 실제 Chrome CI(C6, §9.2, §9.3 검사, §9.5)

**Files:**
- Modify: `src/runtime/host-service.mts`
  - `LINUX_CHROME_CANDIDATES`, `LINUX_CHROME_DIR`, `linuxCdpArgs`, `resolveLinuxChrome`
  - linux `hostServiceProblem`과 `startHostService`
  - `PREFLIGHT_PROBLEMS`에 `landlock_unavailable`, `seccomp_unavailable` 추가
  - `HostIo.resolveSandbox`, `HostIo.runSandboxCheck`
- Modify: `src/runtime/tool-access.mts`(cdp 조건 문구)
- Modify: `src/runtime/role-routing.mts`(`platformSandboxHold` 분기의 `toolAccess.unavailable`)
- Modify: `.github/workflows/native-prebuilds.yml`
  - job `linux-cdp`를 추가한다.
  - trigger paths에 `src/runtime/host-service.mts`, `src/runtime/tool-access.mts`, `tests/node/host-service.test.mjs`를 추가한다.
- Modify: `tests/node/fixtures/runtime-exports.json`
- Test: `tests/node/host-service.test.mjs`, `tests/node/tool-access.test.mjs`(cdp 문구 pin), `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`

**Parallel:**
- Batch: B4
- After: T3, T4
- Paths: `src/runtime/host-service.mts`, `src/runtime/tool-access.mts`, `src/runtime/role-routing.mts`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/host-service.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `tests/node/fixtures/runtime-exports.json` (in-task), `lib/runtime/*.mjs` (deferred), `tests/node/fixtures/pinned-outputs.json` (deferred), `docs/harness-operation*.md` (P5)
- Serial reason:
  - T3의 CLI·CI 산출물과 T4의 relay를 통합한다.
  - `host-service.mts`는 T4와, `native-prebuilds.yml`은 T3와 같은 파일이다.

**Interfaces:**
- Consumes
  - T2: `arcTempRoot`, `hostDirFor`, `HostIo.platform`
  - T3: CLI와 종료 코드
  - T4: `startCdpRelay`
  - P1 C12: `resolveRuntimeExecutable('arc-sandbox')`(`src/runtime/host-native.mts:446`). 저장소에서 실행하면 `prebuilds/`를, 설치본에서는 core의 `native/`를 본다.
- Produces
  - `LINUX_CHROME_CANDIDATES = ['/opt/google/chrome/chrome','/usr/bin/google-chrome-stable','/usr/bin/google-chrome']`
  - `LINUX_CHROME_DIR = '/opt/google/chrome'`
  - `LINUX_CDP_START_TIMEOUT_MS = 30000`
  - `resolveLinuxChrome(io?: {realpath?: (p:string)=>Promise<string>; access?: HostIo['access']}): Promise<string|null>`
  - `linuxCdpArgs(dataDir: string): string[]`
  - `HostIo.resolveSandbox?: () => string`. 기본값은 위 호출이다.
  - `HostIo.runSandboxCheck?: (file:string) => {status:number|null; stdout:string}`

**Steps**
- [x] **Step 1: 실패하는 테스트 작성.**
  - `host-service.test.mjs`(주입형, 로컬)
    - `linux chrome discovery requires realpath under /opt/google/chrome`
      - 둘째 후보의 realpath가 `/opt/google/chrome/google-chrome`이면 채택한다.
      - 셋째 후보만 있고 realpath가 `/snap/bin/chromium`이면 `null`이고 preflight는 `browser_missing`이다.
      - `/opt/google/chromex/chrome`은 거부한다.
    - `linux cdp preflight order`(`io.platform:'linux'`)

      | 조건 | 결과 |
      |---|---|
      | Chrome 없음 | `browser_missing` |
      | `resolveSandbox`가 throw | `isolation_unavailable`(PJ6) |
      | `runSandboxCheck` status 65 | `landlock_unavailable` |
      | `runSandboxCheck` status 66 | `seccomp_unavailable` |
      | 그 밖의 비0 또는 `null` | `isolation_unavailable` |
      | `arcTempRoot` 실패 | `scratch_unverified` |
      | 모두 통과 | `null` |

      `/usr/bin/sandbox-exec`에는 access하지 않는다.
    - `linux cdp preflight without core native artifacts holds isolation_unavailable`: `arc-sandbox` 기록이 없는 index를 가리키는 C12 해석을 `resolveSandbox`로 주입하면 결과는 `isolation_unavailable`이다. P5가 바이너리를 넣어도 깨지지 않도록 저장소의 `prebuilds/` 상태에 기대지 않는다.
    - `linux cdp start spawns arc-sandbox with pipe stdio`. 가짜 spawn의 `stdio[3]`·`stdio[4]`를 T4 가짜 브라우저에 연결한다.
      - file: `resolveSandbox()`의 값
      - args: `['--exec-root','/opt/google/chrome','--data-dir',<hostDir>/browser-cdp/udd,'--',<chrome>, ...linuxCdpArgs(udd)]`
      - options: `detached:true`, `shell:false`, `stdio:['ignore','ignore','ignore','pipe','pipe']`, `cwd: udd`, `env`는 전달받은 값에 `TMPDIR`·`XDG_CONFIG_HOME`·`XDG_CACHE_HOME`을 `udd`로 덮어쓴 값
      - endpoint는 키가 정확히 `{port, url}`이다.
      - `chrome.sb`를 만들지 않는다.
    - `linux cdp waits at least 30 seconds to start`: `timeoutMs: 10000`을 넘겨도 relay에 30000이 전달된다. darwin은 넘긴 값 그대로다.
    - `linux cdp stop is idempotent`: `stop()`을 두 번 불러도 같은 결과다. 호출 순서는 relay close → `kill(-pid,'SIGTERM')` → 대기 → `kill(-pid,'SIGKILL')`이다.
    - `linux cdp persist is rejected`: `execution_failed`.
    - `linux cdp start failure cleans up`: relay 준비가 실패하면 그룹을 종료하고 `execution_failed`와 `cleanup`을 돌려준다.
    - darwin 회귀: 기존 cdp·Playwright 시작 테스트에 `io.platform:'darwin'`을 명시하고 기대값은 그대로 둔다. `/private/tmp`나 `sandbox-exec`가 실제로 필요한 테스트는 Linux에서 사유를 적고 skip한다.
  - `host-service.test.mjs`(실제 Chrome). 실행 조건은 `{skip: process.platform!=='linux' || !process.env.ARC_LINUX_CDP_E2E}`다.
    - 테스트 이름: `linux cdp blocks home and external network through relay`
    - 시작: `resolveSandbox: () => process.env.ARC_SANDBOX_BIN`을 주입하고 `startHostService({id:'browser-cdp', dispatchId:<uuid>, userHome: os.homedir()})`를 호출한다.
    - 연결: `/json/version`에서 URL을 얻어 전역 `WebSocket`으로 연결한다. 이어서 `Target.createTarget`, `Target.attachToTarget({flatten:true})`, `Page.enable`을 보낸다.
    - 단언
      - 홈 마커 file:// → `'net::ERR_ACCESS_DENIED'`
      - `http://example.com/` → `'net::ERR_INTERNET_DISCONNECTED'`
      - `ws://example.com` → `onerror`, open 0회
      - `stop()` 뒤 `kill(-pid,0)`이 ESRCH이고 해당 pgid 행이 없다.
  - `role-routing-dispatch.test.mjs`
    - `windows sandbox hold also reports the browser-cdp guidance`: `hostOs:'win32'`에서 bridge Tester가 `browser-cdp`를 요청하면 `reasons`는 기존 `platform_sandbox_unmeasured` 하나이고 `toolAccess`는 `{conditions: [], unavailable: [{mechanism:'service.browser-cdp', problem:'isolation_unavailable', message}]}`다. lease는 만들어지지 않는다.
    - `browser-cdp`를 요청하지 않으면 응답이 지금과 같다.
  - `host-service.test.mjs`: linux의 `isolation_unavailable` 항목에는 `message`가 없다.
  - `tool-access.test.mjs:736-738`: pin을 "기존 문구 + `'; '` + §9.5 문장"으로 바꾼다. §9.5 문장 전문은 다음과 같다.

    "Linux: Landlock allowlist denies home and other unlisted paths; seccomp denies all sockets except NETLINK_ROUTE, AF_UNIX stream/seqpacket creation and socketpair, and denies every connect() inside the browser; the host relay exposes an unauthenticated loopback CDP port that rejects requests with an Origin header or a foreign Host (R-1). Windows: held (isolation_unavailable)."
- [x] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test tests/node/host-service.test.mjs tests/node/tool-access.test.mjs` → FAIL. E2E는 macOS에서 skip이다.
- [x] **Step 3: 구현.**
  - linux `cdp`의 `hostServiceProblem`은 Step 1 순서로 판정한다. `runSandboxCheck` 기본값은 `spawnSync(file,['--check'],{timeout: PROBE_TIMEOUT_MS, encoding:'utf8', shell:false})`다.
  - `startHostService` linux `cdp` 순서
    1. `udd`를 0o700으로 만든다.
    2. spawn한다.
    3. `exit`가 오면 relay를 닫는다.
    4. `startCdpRelay({toBrowser: child.stdio[3], fromBrowser: child.stdio[4], timeoutMs})`를 시작한다. 여기서 `timeoutMs`는 위 최소 30초 규칙을 적용한 값이다. 브라우저가 먼저 종료하면 기다리지 않고 실패한다.
  - `stop()`은 relay를 먼저 닫고 기존 그룹 종료(`:275-297`)를 한다.
  - darwin 분기는 그대로 둔다.
  - `:228` 문구를 바꾸고, `runtime-exports.json`을 갱신한다.
- [x] **Step 4: CI job `linux-cdp`.**
  - 실행 환경: `runs-on: ubuntu-24.04`, `needs: linux`.
  - 준비: artifact `native-linux-x64-gnu`를 받아 `chmod +x`한다. 이어서 `npm ci --ignore-scripts && node scripts/build.mjs`.
  - 테스트: `ARC_SANDBOX_BIN=<artifact>/arc-sandbox ARC_LINUX_CDP_E2E=1 node --test tests/node/host-service.test.mjs tests/node/arc-sandbox.test.mjs`
  - agent-browser step
    1. agent-browser 0.45.1을 설치한다.
    2. 인라인 `node -e`로 `startHostService`를 띄운다. 이 스크립트는 workflow 안에만 둔다.
    3. `agent-browser --cdp <url> open about:blank`와 `agent-browser --cdp <url> snapshot`이 종료 0인지 확인한다.
- [x] **Step 5: 통과 확인.**
  - 로컬: Step 2 명령, `runtime-ts-contract.test.mjs`, darwin pin 소비자(`native-host-service`, `role-bridge-args`, `role-bridge-resume`, `role-bridge-run`, `role-routing-dispatch`, `tool-access-scratch`, `tui-app`) → 기대값을 바꾸지 않고 PASS.
  - CI(위임된 임시 브랜치): `linux-cdp` PASS, agent-browser 0, 기존 `linux`·`macos`·`windows` job PASS.
- [x] **Step 6: Commit(Orchestrator, 수락 후).** `git add src/runtime/host-service.mts src/runtime/tool-access.mts src/runtime/role-routing.mts tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs .github/workflows/native-prebuilds.yml tests/node/host-service.test.mjs tests/node/tool-access.test.mjs tests/node/fixtures/runtime-exports.json && git commit -m "feat(runtime): Linux browser-cdp를 arc-sandbox와 relay로 실행"`

**완료 기준**
- 로컬 테스트가 PASS하고 darwin 기대값이 바뀌지 않는다.
- CI `linux-cdp`에서 완료 기준 6(bridge 경로)의 증거를 얻는다: 홈과 외부 차단, 잔존 0, agent-browser 동작.
- `tool-access.mts`의 gate 표(`:184-222`)에 diff가 없다.

**필요 검사**: fresh Tester(task mode)가 로컬 명령을 실행하고 전달받은 CI 로그를 확인한다. `git diff src/runtime/tool-access.mts`에서 cdp 조건 문구 외의 판정값이 바뀌지 않았는지도 확인한다.

**pin 검색 결과**
- `tool-access.test.mjs:736-738`(이 task에서 갱신)
- `runtime-exports.json`(in-task)
- runtime-hash(TI)
- `docs/harness-operation.md`(P5)
- `rule-pins.json`은 해당 없음(PJ15)

---

### Task TI: P4 산출물·MANIFEST·baseline·pin 재생성(§17.3, J72)

**Files:**
- Modify (재생성 결과만): `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`(`baselineHash`)
  - 재생성 명령은 Git이 추적하지 않는 `lib/runtime/*.mjs`와 `shared/skill/runtime/*`도 쓴다.
  - `rendering-baseline.json`과 `installed-layout-golden.json`은 바뀌지 않아야 한다. 바뀌면 멈추고 보고한다.

**Parallel:**
- Batch: B5
- After: T2, T3, T4, T5
- Paths: `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`
- Shared: 위 deferred artifact 전부 (in-task)
- Serial reason: deferred artifact에 영향을 주는 모든 P4 task가 끝난 뒤 한 번 재생성한다.

**Interfaces:**
- Consumes: T2~T5 커밋
- Produces: P4 변경분이 반영된 green 브랜치

**Steps**
- [x] **Step 1: 재생성.** 다음을 차례로 실행한다.
  ```
  node scripts/build.mjs && node scripts/update-runtime-assets.mjs && node scripts/update-manifest.mjs && npm run update:baselines
  ```
  `runtime-versions.test.mjs`의 `baselineHash`는 다시 계산한 값으로 바꾸고, 그 뒤 `node scripts/update-manifest.mjs`를 한 번 더 실행한다. `host-service.mjs`와 `tool-access.mjs`가 `COOPERATIVE_RUNTIME_MODULES`(`bootstrap.mts:15`)에 들어 있기 때문이다.
- [x] **Step 2: 확인.** 다음이 모두 PASS해야 한다.
  ```
  node scripts/update-runtime-assets.mjs --check && npm run check:manifest && npm run check:baselines && npm run check:role-policy && node --test tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs
  ```
- [x] **Step 3: Commit(Orchestrator, 수락 후).** `git add <Paths> && git commit -m "chore: P4 runtime 산출물과 manifest 재생성"`

**완료 기준**: Step 2가 모두 PASS한다. diff는 재생성 결과뿐이다.

**필요 검사**: fresh Tester(task mode)가 Step 2를 실행한다. 이어서 T3 Step 6에서 미룬 `manifest.test.mjs` 실패가 해소됐는지 확인한다.

---

### Task TF1: 테스트용 패키지 목록에 `native/sandbox_linux.c` 추가(최종 검증 후속)

**Files:**
- Modify: `tests/node/fixtures/platforms/package-root.mjs`(복사 목록), `tests/node/fixtures/pinned-outputs.json`(`manifest` 항목의 `sources`)
- 제품 코드, `MANIFEST.sha256`, runtime hash는 바꾸지 않는다.

**Parallel:**
- Batch: 최종 검증 후속
- After: TI
- Paths: 위 두 파일
- Shared: none
- Serial reason: none

**Steps**
- [x] **Step 1: RED 확인.** `node --test tests/node/anchor-flip.test.mjs`가 `Missing entry or hash mismatch: native/sandbox_linux.c`로 실패한다.
- [x] **Step 2: 수정.** 두 목록의 `native/launcher_win.c` 뒤에 `native/sandbox_linux.c`를 넣는다.
- [x] **Step 3: 확인.** 실패했던 9개 파일과 `related-tests`, `test-baselines`가 PASS하고 `npm run check:manifest`, `npm run check:baselines`가 종료 코드 0이다.
- [x] **Step 4: Commit(Orchestrator, final-mode recheck와 수락 후).** `git commit -m "test: 테스트용 패키지 목록에 sandbox_linux.c 추가"`

**완료 기준**
- 최초 최종 검증에서 실패한 93개 테스트가 이름별로 모두 통과한다.
- 두 파일 밖의 구현 변경이 없다.

**관련 테스트·검사**: `anchor-flip`, `anchor-migration`, `capability-surfaces`, `gemini-composite`, `hardcoding-residual`, `install-mode-n-platform`, `management-status`, `mcp-management`, `upgrade-reapply`(실패했던 파일), `related-tests`, `test-baselines`(`pinned-outputs.json`을 읽음). 새 final-mode Tester가 `finalScope: recheck`로 확인한다.

**최종 검증 결과** (2026-12-23, HEAD 6b99e434)
- 최초 final-mode Tester: 관련 테스트 151개 파일에서 93개 실패(이 task의 원인), 그 밖의 실패 없음. 검사 스크립트 6개 통과.
- recheck: 19개 파일 545개와 추가 9개 파일이 모두 통과. 실패했던 93개는 이름별로 통과 확인. 기준 모두 충족.
- CI run 51244299203: 6개 job 성공(macOS arm64는 runner 부족으로 두 번 취소된 뒤 세 번째에 통과). 실제 Chrome 격리와 agent-browser 연결 통과.
- 전체 회귀: 실행하지 않음(사용자 결정). Windows CI의 기존 간헐 실패는 P3에서 처리한다(사용자 결정).

---

### Task TF2: 최종 리뷰 후속 — `socketpair()` type 제한과 relay 연결별 세션(§9.3 J84, §9.4 J86)

**Files:**
- Modify: `native/sandbox_linux.c`, `tests/node/arc-sandbox.test.mjs`
- Modify: `src/runtime/host-service.mts`(`startCdpRelay`만), `tests/node/host-service.test.mjs`
- Modify(재생성): `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`(`baselineHash`)

**Parallel:**
- Batch: 최종 리뷰 후속
- After: TF1
- Paths: 위 여섯 파일
- Shared: none
- Serial reason: none

**Interfaces:** export와 `startCdpRelay` 서명은 바꾸지 않는다.

**Steps**
- [x] **Step 1: RED.** 다음 테스트를 먼저 쓰고 실패를 확인한다.
  - `arc-sandbox.test.mjs`의 `socket rules`: `socketpair(AF_UNIX, …)`가 DGRAM, DGRAM|NONBLOCK, RAW에서 13, STREAM과 SEQPACKET에서 0. Linux 전용이므로 RED와 GREEN은 CI 또는 Linux 컨테이너에서 확인한다.
  - `host-service.test.mjs` relay 테스트
    - 연결마다 `Target.attachToBrowserTarget`을 한 번 보내고, 응답 전에 온 클라이언트 메시지는 순서대로 그 세션으로 보낸다.
    - `sessionId`가 없는 클라이언트 메시지에는 연결 세션을 붙인다. 연결 세션으로 온 응답과 이벤트에서는 `sessionId`를 뺀다. 그 밖의 `sessionId`는 그대로 전달한다.
    - 연결이 어떤 이유로 끊기든 그 세션에 `Target.detachFromTarget`을 정확히 한 번 보낸다. attach 응답 전에 끊겨도 응답을 받으면 해제한다. relay가 닫히는 중이면 보내지 않는다.
    - 이전 연결의 이벤트와 응답은 다음 연결에 전달되지 않는다. relay 자신의 attach·detach 이벤트도 클라이언트에 보이지 않는다.
    - `sessionId`가 있는 이벤트는 연결 세션 또는 이 연결이 받은 `Target.attachedToTarget`의 `params.sessionId`에 속할 때만 전달한다. 이전 연결 세션이나 이전 탭 세션의 이벤트가 새 attach 응답 뒤에 와도 버린다. (2026-12-23 추가: Tester가 가짜 브라우저로 재현. 실제 Chrome 재연결 60회에서는 생기지 않았지만 순서에 기대지 않는다)
    - attach가 오류로 끝나면 그 연결을 1011로 닫고, 다음 연결은 다시 시도한다.
  - 실제 Chrome E2E(`linux cdp blocks home…`): 첫 연결이 `Target.setAutoAttach {autoAttach:true, waitForDebuggerOnStart:true, flatten:true}`를 켜고 끊은 뒤, 두 번째 연결이 만든 탭에서 `Target.attachedToTarget`이 한 번만 오고 `Runtime.evaluate`가 응답한다.
- [x] **Step 2: 구현.** seccomp의 `socketpair()`에 `socket()`과 같은 type 검사를 넣는다. relay의 backpressure, 크기 상한, id 재번호, 409 규칙은 유지한다. 대기 중인 메시지 때문에 메모리가 무한히 늘지 않도록 attach 응답 전에는 클라이언트 읽기를 멈춘다.
- [x] **Step 3: 재생성.** TI와 같은 명령을 쓴다.
- [x] **Step 4: 확인.** `host-service`, `arc-sandbox`, `runtime-versions`, `runtime-ts-contract`, `manifest`, `installed-layout-golden`과 TI Step 2의 검사 스크립트가 PASS한다. 임시 브랜치의 `native-prebuilds.yml`에서 `linux` 2개와 `linux-cdp`가 성공하고 E2E가 skip되지 않는다.
- [x] **Step 5: Commit(Orchestrator, 같은 Reviewer의 재확인과 수락 후).** `git commit -m "fix(runtime): Linux cdp 격리의 socketpair 제한과 연결별 세션"`

**완료 기준**
- F-1: 격리 안에서 DGRAM·RAW `socketpair()`가 `EACCES`이고 실제 Chrome과 agent-browser가 동작한다.
- F-3: 이전 연결의 CDP 상태가 다음 연결에 남지 않는다.
- 기존 relay 테스트와 darwin 동작은 바뀌지 않는다.

**결과** (2026-12-23)
- 최종 Reviewer: 최초 `changes required`(F-1 필수, F-2·F-3 비필수) → TF2 수정 뒤 `approve`. 재확인에서 나온 비필수 지적 N-1(E2E 대기 방식)과 N-2(spec 해시)는 반영했다. N-3(spec §9.4의 필터 문구가 `sessionId` 없는 root 이벤트까지 버리는 것처럼 읽힘, 구현은 전달)은 P3의 spec 개정에서 고친다.
- Tester: 처음에는 새 attach 응답 뒤에 온 이전 세션의 이벤트가 전달되는 것을 가짜 브라우저로 재현했다. relay가 연결에 속한 세션의 이벤트만 전달하도록 고친 뒤 세 기준을 모두 입증했다. 관련 6개 파일 291개 중 277 pass, 0 fail, 14 skip.
- 실제 macOS Chrome: 재연결 60회에서 새 클라이언트로 전달된 이전 이벤트 0개. 클라이언트가 만든 `Target.attachToBrowserTarget` 세션과 그 아래 탭의 이벤트는 전달됐다.
- CI run 51257229130: `linux` 2개와 `linux-cdp` 성공. 실제 Chrome E2E와 agent-browser 연결 통과.

---

## 최종 검증 (모든 task 승인 후)

**관련 테스트 합집합** (괄호 안은 출처 task)
- 로컬 macOS(먼저 `node scripts/build.mjs`)
  - `host-service` (T2, T4, T5)
  - `tool-access` (T2, T5)
  - `tool-access-scratch` (T2, T5)
  - `runtime-ts-contract` (T2, T4, T5, TI)
  - darwin pin 소비자 `native-host-service`, `role-bridge-args`, `role-bridge-resume`, `role-bridge-run`, `role-routing-dispatch`, `tui-app` (T2, T5)
  - `safe-fs`, `native-loader`, `manifest` (T3, TI)
  - `arc-sandbox` (T3, skip)
  - `runtime-versions` (TI)
- CI 전용(위임된 임시 브랜치)
  - `Native installer prebuilds`의 `linux` 2개 job (T3)
  - `linux-cdp` (T5)
  - `macos` 2개 job, `windows` job (회귀)
- `role-dispatch-policy`(T2), `installed-layout-golden`(TI)도 로컬에서 실행한다.

**계약 테스트·검사 스크립트**(TI Step 2): `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `npm run check:baselines`, `npm run check:role-policy`

**task 간 파일 겹침(재확인 대상)**
- `host-service.mts`: T2 → T4 → T5
- `tool-access.mts`: T2 → T5
- `host-service.test.mjs`: T2 → T4 → T5
- `tool-access.test.mjs`: T2 → T5
- `runtime-exports.json`: T2 → T4 → T5
- `native-prebuilds.yml`: T3 → T5
- `package.json`, `scripts/update-manifest.mjs`, `lib/installer/manifest.mjs`: T3 → P5
- `runtime-versions.test.mjs`: TI

**trigger 판정(임시)**
- 판정: 해당한다. 보안 경계를 재구현하는 고위험 변경이고 공유 runtime 파일을 바꾸므로 final-mode Tester가 필요하다고 본다.
- 대체 검사 목록: 위 합집합, CI 3종, TI 검사 스크립트.
- 이유: Linux 동작은 CI에서만 검증할 수 있다. darwin pin 소비자로 완료 기준 8을 확인한다.

**전체 회귀**: 사용자의 명시적 요청이나 거절 기록이 없다. final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻는다.

**최종 동작 확인**
- 하는 것: `ubuntu-24.04` CI `linux-cdp`에서 실제 Chrome E2E와 agent-browser `--cdp`를 돌린다. 도구는 GitHub Actions와 agent-browser이고, 실행 범위는 위임된 임시 브랜치다.
- 하지 않는 것: macOS 실제 Chrome 확인. darwin 경로를 바꾸지 않았고 pin 소비자로 확인되기 때문이다.
- §12.3 #6(일반 Ubuntu 24.04 데스크톱, ABI 4)은 출시 전 사용자 확인 항목으로 남긴다.

**최종 Reviewer**
- 시점: 모든 task 승인, required Tester 완료, final-mode Tester 완료 뒤.
- 범위: 독립 Reviewer 1명이 T2~T5와 TI의 전체 변경을 한 번 검토한다.
- 중점
  - seccomp BPF 순서와 arch 검사
  - mask가 T1 표와 일치하는지
  - relay의 Host·Origin·토큰·409·프레임 처리
  - C12 해석 실패 시 hold
  - darwin 무변경
  - Chrome env·cwd가 측정 조건과 같은지

## 자체 검토

1. **spec 대응**

   | spec 항목 | task |
   |---|---|
   | C6 | T2(win32), T5(linux) |
   | §9.1 | T2 |
   | §9.2(J69 포함) | T5, native 무변경 |
   | §9.3 | T1, T3, T5 |
   | §9.4(J68) | T4 |
   | §9.5 | T5 |
   | §9.6 | T1 #8 |
   | §9.7 Linux 행 | T2 |
   | §10·J70(`sandbox_linux.c` 목록) | T3 |
   | §17.3·J72 | TI |
   | §14 #4·#5·#8·#10·#13 | T1 |
   | C12 사용 | T5 |

   P5에 남는 범위: 바이너리 재빌드, 필수 tuple 목록, 문서. 미대응 항목은 없다.
2. **step 점검**: 고정 경로 mask는 T1 측정값을 T3 표에 적었다. TI의 baseline 출력 경로는 brief에서 확정한다.
3. **타입 일관성**: 다음 이름을 모든 task에서 같은 형태로 쓴다. `arcTempRoot`(P2 시그니처 + `isDirectory`), `hostDirFor(dispatchId,{platform,uid,temp})`, `scratchRoot({id8,uid,platform})`, `buildToolContext({hostPlatform, temp})`, `startCdpRelay({toBrowser,fromBrowser,timeoutMs})`, `resolveLinuxChrome`, `linuxCdpArgs`, `HostIo.platform`·`resolveSandbox`·`runSandboxCheck`, `resolveRuntimeExecutable`, 종료 코드 64~67과 127.
4. **Review Focus**: 다섯 항목 모두 담당 task의 테스트를 지정했다.
5. **분량**: 시그니처, 상수, 단언 중심으로 썼다. 상수는 spec이 "소스에 직접 정의"하라고 한 값이다.
