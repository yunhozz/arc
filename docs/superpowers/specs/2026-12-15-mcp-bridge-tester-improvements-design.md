# MCP 화면 Apply, bridge Tester 접근 점검, MCP 우선 호출 (short design)

- 저장소: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/mcp-bridge-tester-improvements`, 기준 `6fc49c1e` (v0.8.0)
- 난이도: **Planned**. 위험: **significant**. 이 설계 다음에 plan을 쓰고 plan 승인을 받습니다. 설계는 plan과 함께 커밋합니다.
- 설계 승인: 2026-12-15 사용자 승인. R1–R3과 R4를 차례로 승인받았습니다.

## 1. 요청과 배경

| ID | 요청 | 원인 |
|---|---|---|
| R1 | MCP 메뉴의 On/Off를 클릭으로 토글하고, `Back` 위에 `Apply`와 빈 줄을 둔다 | `menu()`가 클릭을 바로 선택으로 반환한다(`lib/tui/interface.mjs:122-124`). 값은 ←/→에서만 바뀌고(`lib/tui/mcp.mjs:195-197`), 변경이 없으면 선택을 무시한다(`:205`) |
| R2 | bridge Tester가 외부 네트워크 때문에 `next build`, `agent-browser` 검사를 끝내지 못한다 | 기본 접근은 loopback뿐이다. 도메인 권한은 이미 있지만 bridge Tester 약 240건 중 사용은 0건이다 |
| R3 | bridge Tester에 쓰기 권한이 없어 보인다 | 작업 폴더 쓰기는 된다. `allowedPaths` 밖의 Git 비무시 변경이 `permission_violation_observed`로 실패한다. 홈 경로 쓰기는 거부된다 |
| R4 | MCP가 켜져 있는데 Orchestrator가 MCP를 쓰지 않는다 | `SKILL.md`의 진입 gate와 Composite dispatch 절(`coordination-common.md:144`)에 MCP 우선 안내가 없다. deferred 도구를 어떻게 볼지도 적혀 있지 않다 |

### 실측 (2026-12-15)

codex-cli 0.177.4의 `codex sandbox`, Node v22.18.0, 저장소 밖 임시 폴더에서 확인했습니다. 실제 bridge dispatch가 아닙니다.

| 시도 | 결과 |
|---|---|
| `next/font/google`을 쓰는 Next 16.5.1 앱의 `next build`, loopback만 | Turbopack, webpack 모두 실패 |
| 같은 앱, `fonts.googleapis.com`과 `fonts.gstatic.com` 허용 | 둘 다 성공 |
| 외부 폰트가 없는 앱, loopback만 | 성공 (Turbopack) |
| 도메인을 허용하고 Node v22.18.0 내장 `fetch` | `ENOTFOUND` |
| 샌드박스 안에서 Chrome 실행 | exit 134. macOS 크래시 알림이 뜨므로 반복하지 않는다 |
| 샌드박스 밖 일반 Chrome에 `agent-browser` 0.45.1 `--cdp`로 연결 | `open`, `snapshot`, `screenshot`, `get text`, `close` 성공 |

### 실제 bridge 실측 (2026-12-15, plan의 P1)

ARC 0.8.0, codex-cli 0.177.4, Claude Code 2.1.347, Next 16.5.1, agent-browser 0.45.1입니다.

| 항목 | Codex bridge | Claude bridge |
|---|---|---|
| `browser-cdp`와 `agent-browser` | 통과. 파일 다운로드만 미지원 | 같음 |
| 폰트 도메인 두 개를 허용한 `next build` | Turbopack 통과 | Turbopack 실패, `--webpack` 통과 |
| 도메인 허용 시 도구별 접속 | curl, npm, pip, uv, Go, Cargo, `git ls-remote`, Node 24.24 `fetch` 통과. Node 22.18 `fetch`, Maven, Gradle wrapper, 직접 TCP 실패 | 미측정. 첫 명령이 승인 요구로 거부됨 |
| `./gradlew build --offline` | 통과 (CLI로 시작) | 실패 (MCP로 시작, Java를 찾지 못함) |
| `allowedPaths`의 새 파일과 추적 파일 쓰기 | 통과 | 미측정 |

Java 실패는 bridge 플랫폼이 아니라 시작 경로 때문입니다. MCP 서버는 `ENV_WHITELIST`에 있는 변수만 전달하는데 `JAVA_HOME`이 없습니다. R4로 MCP를 먼저 쓰게 되면 R3의 문제가 더 자주 드러나므로 5-1절에서 고칩니다.

## 2. 접근

| 접근 | 결과 |
|---|---|
| 런타임이 점검표를 필수로 받고 없으면 보류 | 제외. 사용자가 지침 강화를 선택 |
| 런타임이 필요한 권한을 제안 | 제외. 같은 이유이며, 필요한 도메인을 프로젝트 파일만으로 알기 어려움 |
| **지침 강화** | **선택** |

이전 지침이 쓰이지 않은 원인과 대응입니다. 원인은 문구를 읽고 한 추정입니다.

| 원인 | 대응 |
|---|---|
| "필요할 때만 요청"뿐이고 확인 시점이 없음 | `prepare-dispatch` 직전의 번호 절차로 고정 |
| 기본 loopback으로 `allow`가 나와 확인이 끝난 것처럼 보임 | 기본값은 점검 증거가 아니라고 명시 |
| 생략해도 흔적이 없음 | `none`과 근거를 포함한 목록을 brief에 기록 |
| 발송 전 점검 목록에 항목이 없음 | 항목 추가 |
| `verification-common.md:20`이 bridge 조건 없이 `agent-browser`를 권함 | 서비스 연결 조건 추가 |

## 3. R1: MCP 화면

```text
Server              < Off >
(상태 정보)

Apply
Back
```

- `lib/tui/mcp.mjs`
  - 행은 `Server`, `Apply`, `Back`입니다. 바꾼 값과 선택 행은 메뉴가 다시 열려도 유지합니다.
  - `Server`의 클릭, Enter, ←/→는 표시값만 바꿉니다. `Apply`만 기존 확인 화면으로 갑니다.
  - 변경 없이 `Apply`를 누르면 `No changes to apply.`를 표시하고 머뭅니다.
  - 확인을 취소하거나 적용에 실패하면 바꾼 값을 유지하고, 성공하면 초기화합니다. `Back`은 변경을 버립니다.
  - 정보 행 예산은 `Apply`와 빈 줄만큼 줄입니다(현재 `rows - 8`, 변경 후 `rows - 10`).
- `lib/tui/interface.mjs`
  - `infoAfterRows`에서 정보 아래로 내릴 행 수를 지정하는 선택 옵션을 추가합니다. 기본값은 현재처럼 `Back`만입니다.
  - 지정하면 정보와 하단 행 사이에 빈 줄을 넣습니다. 공간이 부족하면 정보, 빈 줄 순으로 줄입니다.
  - 클릭을 바로 반환하는 공통 동작은 바꾸지 않습니다.

## 4. R2·R3: bridge Tester 접근 점검

### (a) `shared/skill/references/coordination-common.md` › Bridge tool access, 맨 앞에 추가

> **Access check before a bridge Tester.** Before every `prepare-dispatch` for an `arc_tester` whose route is `bridge`, in every `mode`, Orchestrator writes an `Access check` list and derives `toolAccess` and `allowedPaths` from it. A default grant is not evidence of this check: it covers loopback and toolchain presets, never an external domain or a browser.
> 1. List every command and behavior check in the planned brief. For each, read what it actually runs (script definition, configuration, the sources it builds, earlier logs) and record its external domains, browser use, written paths and host-only operations. Write `none` with its basis, or `unknown` when it cannot be determined; NEVER leave an entry out.
> 2. Domains: request `network: "domains"` with the exact names (1 to 16, no wildcard). For example, a Next.js build that uses `next/font/google` needs `fonts.googleapis.com` and `fonts.gstatic.com`. Also find the accesses a tool makes on its own, such as telemetry, and either disable them in the command (for Next.js, `NEXT_TELEMETRY_DISABLED=1`) or request their domain; a Codex bridge stops the whole command at the first denied domain. A domain grant reaches only tools that use the proxy environment variables. The built-in `fetch` of Node v22.18.0, Maven, the Gradle wrapper download and direct TCP did not connect, so treat a command that depends on one of them as host-only. A domain grant also removes secret environment variables (for example names containing `TOKEN` or `API_KEY`) and denies reads of credential files such as `~/.npmrc`, so a check that needs them is host-only. It denies `~/.gitconfig` too, so set `GIT_CONFIG_GLOBAL=/dev/null` for `git` and for commands that call it. On a Claude bridge, `next build` with `next/font/google` failed on Turbopack with both domains granted but passed with `--webpack`: use `--webpack` when the criterion does not depend on Turbopack, otherwise treat the build as host-only. NEVER request `full` to avoid listing domains.
> 3. Browser: request `browser-cdp` for `agent-browser`, or `browser-playwright-chromium` for a Playwright client. The supervisor starts the browser outside the sandbox and stops it. Tester NEVER launches a browser inside the bridge sandbox, and Orchestrator does not launch one from a shell for it. `agent-browser` cannot save a file download over `--cdp`, so a download check is host-only.
> 4. Written paths: use scratch first. A Git-ignored worktree path needs no entry. Put a tracked or non-ignored path that the command changes in `allowedPaths`, and state in the brief that only that command may change it and who restores or removes the result. Redirect a path outside the worktree to scratch through a preset or environment variable; otherwise the command is host-only.
> 5. Host-only: list the item in the brief as an expected environment constraint. Tester does not attempt one that would launch an app or a browser or change host state. When the bridge CLI refuses a command because it requires approval, Tester reports the exact command and message as an environment constraint and does not work around the refusal. The user choice under **Command execution** in [verification](verification.md#test-scope-and-result-comparison) still applies.
> 6. An explicit request replaces the default, so pass all six keys and include the preset of each toolchain marker the checks use. If an `allow` returns a `toolAccessSuggestion` the checks need, `cancel` that reserved dispatch and prepare again with a new `requestId` and the whole suggested object.
> 7. The brief carries the `Access check` list, the granted access and every `toolAccess.conditions` entry. For an `unknown` entry it tells Tester to report the denied host or path.
> 8. When a report shows a need the list missed, correct the list and offer the user a new bridge Tester with the corrected request for the blocked checks, alongside the existing choices.

### (b) 같은 절의 기존 문장

- 첫 문장 뒤에 추가: "For a bridge Tester, the access check above decides that need."
- loopback 문장 교체: "Implementer and Tester connect over loopback only to servers that their assigned commands start and, for Tester, to the endpoint of a granted host service."
- 서비스 설명에 추가: "For `browser-cdp`, read `url` from its `services.json` entry and pass `--cdp <url>` to every `agent-browser` command. Save screenshots in `ARC_EVIDENCE_DIR`. This browser reaches only `127.0.0.1` and `localhost`, even when the dispatch has granted domains; a criterion that depends on an external page resource stays unverified."

### (c) 같은 파일의 발송 전 점검 목록에 추가

"A bridge Tester brief carries the `Access check` list, and the granted `toolAccess` and `allowedPaths` match it."

### (d) `shared/skill/references/verification-common.md`

- Final behavior checks의 웹 UI 후보 뒤: "on a bridge route, `agent-browser` connects to a granted `browser-cdp` service and never launches its own browser".
- UI browser acceptance checks: Bridge tool access를 따르는 대상에 bridge의 `browser-cdp`를 추가합니다.

## 5. R4: MCP 우선 호출

### (e) 네 플랫폼 `skill/SKILL.md`, Role gate 바로 앞

`tests/node/composite-instructions.test.mjs:21-35`가 Role gate → Role routing gate → Pre-action gate record의 연속 순서를 고정하므로 그 앞에 둡니다.

> **Runtime call gate:** Before the first ARC runtime call of a session, including `routing-status` and `handoff-record`, read [Runtime invocation path](references/coordination.md#coordination-runtime-invocation-path) and choose the path. When the host exposes the `arc_*` tools of MCP server `arc`, call the tool; a tool listed by name whose schema is not loaded yet is exposed, so load it first. Use the CLI only for the exceptions in that section.

Role routing gate의 "run `routing-status`"는 "run `routing-status` on the path chosen under the Runtime call gate"로 바꿉니다.

### (f) `coordination-common.md` › Composite Platform Role Dispatch

"Invoke `$ARC_RUNTIME_ENTRY` as described in …"를 다음으로 바꾸고, 뒤의 입력과 종료 코드 설명은 유지합니다.

> Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path): each command below is the tool in that section's table, with the same JSON object as `input`. On the CLI path, invoke `$ARC_RUNTIME_ENTRY` as described in …

### (g) `coordination-common.md` › Runtime invocation path

- 첫 문단 뒤: "Choose the path before the first runtime call. MCP is the default; rules 1 and 2 are its only exceptions before a call, and rule 3 covers failures. An exception or fallback applies to that call only, and the next call starts from this choice again."
- 규칙 2 뒤: "A tool that the host lists by name without a loaded schema (a deferred tool) is exposed: load it with the host's tool search, then call it. Conclude that the tools are not exposed only when the host's tool list and tool search show no ARC tool or the schema cannot be loaded."

### (h) 네 플랫폼 `skill/SKILL.md`의 Pre-action gate record

`mode` 설명: "standalone, or composite with routing revision; when the task makes ARC runtime calls, also the call path `mcp`, or `cli` with the exception that applies". 새 필드는 만들지 않습니다.

### MCP 서버 메타데이터는 바꾸지 않는 이유

원인은 지침의 순서와 누락입니다. 서버 `instructions`는 호출이 금지된 역할에도 보여 사용을 권하게 될 수 있습니다. 설치 후에도 CLI로 시작하면 후속 작업으로 검토합니다.

## 5-1. MCP로 시작한 bridge의 개발 도구 경로

`src/mcp/config.mts`의 `ENV_WHITELIST`에 아래 이름을 더합니다. 모두 경로만 담습니다.

- `JAVA_HOME` (실측으로 확인한 누락)
- 런타임이 호스트 캐시를 찾을 때 읽는 이름(`lib/runtime/tool-access.mjs`의 `TOOL_HOST_PATHS`): `GRADLE_USER_HOME`, `CARGO_HOME`, `NUGET_PACKAGES`, `COREPACK_HOME`, `DENO_DIR`, `POETRY_VIRTUALENVS_PATH`
- 기본 위치가 아닌 곳에 설치한 도구를 찾는 이름: `RUSTUP_HOME`, `DOTNET_ROOT`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`

이름을 정확히 나열하고 접두사로 넓히지 않습니다. 인증 값이나 옵션을 담는 이름(`JAVA_TOOL_OPTIONS`, `GRADLE_OPTS`, `MAVEN_OPTS`, `*_TOKEN`)은 넣지 않습니다. 값은 기존처럼 설치, 업그레이드, MCP On 시점에 저장되므로, 값을 바꾸면 Configure나 On을 다시 실행해야 합니다.

## 6. 변경 범위

| 대상 | 구분 | 이유 |
|---|---|---|
| `lib/tui/mcp.mjs`, `lib/tui/interface.mjs` | 변경 | R1 |
| `tests/node/tui-mcp.test.mjs`, `tests/node/tui-app.test.mjs`, `tests/node/tui-app-pty.test.mjs` | 변경 | R1 흐름과 `infoAfterRows` 검사. 필요한 부분만 |
| `shared/skill/references/coordination-common.md` | 변경 | (a)–(c), (f), (g) |
| `shared/skill/references/verification-common.md` | 변경 | (d) |
| `claude`, `codex`, `gemini`, `grok`의 `skill/SKILL.md` | 변경 | (e), (h) |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | 접근 점검 요약, MCP 화면의 `Apply` |
| `tests/node/composite-instructions.test.mjs` | 변경 | loopback 문장을 직접 검사하고, 새 gate의 위치를 고정함 |
| `tests/node/fixtures/rule-pins.json` | 변경 | 바뀐 문장과 새 규칙의 pin. 정확한 목록은 plan에서 확정 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 설치 결과 해시. `node tests/node/fixtures/installed-layout.mjs --write`로 재생성 |
| `MANIFEST.sha256` | 변경 | 기존 스크립트로 재생성 |
| `lib/runtime/**`, `shared/skill/runtime/**` | 변경 없음 | 강제와 스키마 변경 없음 |
| `src/mcp/config.mts`, 생성물 `lib/mcp/config.mjs` | 변경 | 5-1절의 이름 추가 |
| `tests/node/mcp-env.test.mjs` | 변경 | 추가한 이름과 제외할 이름 검사 |
| `docs/superpowers/specs/2026-12-14-arc-mcp-server-design.md` | 변경 | `env` 목록과 개정 기록 |
| 그 밖의 `src/mcp/**`, `lib/mcp/**` | 변경 없음 | 5절 |
| `lib/prompts/agent-fragments.json` | 변경 없음 | Tester는 brief로 규칙을 받음 |
| 플랫폼별 `coordination.md` | 변경 없음 | 공통 절을 참조하고 새 제목이 없음 |
| `planning-common.md`, `handoff-common.md`, `git-recovery-common.md`, `cooperative-cli.md`, `worktree-creation.md` | 변경 없음 | MCP 우선 문구가 이미 있음 |
| 게이트 값, `prepare-dispatch` 스키마, lease 형식 | 변경 없음 | `domains`·`services`는 Tester 전용, `network.full`은 held 유지 |

## 7. 완료 기준

- **AC1** `Server`의 클릭, Enter, ←/→는 표시값만 바꾸고 확인 화면과 enable/disable을 호출하지 않는다.
- **AC2** 값이 바뀐 상태의 `Apply`만 확인 화면을 열고, 확인해야 적용된다. `Back`은 변경을 버린다.
- **AC3** 하단은 빈 줄, `Apply`, `Back` 순서다. 높이 9행 이상이면 `Server`, `Apply`, `Back`이 모두 보이고, 더 작으면 기존처럼 스크롤한다.
- **AC4** 새 옵션을 쓰지 않는 메뉴의 출력은 그대로다.
- **AC5** (a)–(d)가 네 플랫폼의 지침에 적용되고 기존 규칙과 모순되지 않는다.
- **AC6** 실제 bridge Tester가 `browser-cdp`에 `agent-browser`로 연결해 로컬 페이지의 스크린샷을 남긴다.
- **AC7** 실제 bridge Tester가 두 폰트 도메인을 허용받아 `next/font/google` 앱의 `next build`를 끝낸다.
- **AC8** 네 플랫폼의 `SKILL.md`가 첫 런타임 호출 전에 경로를 정하게 하고, dispatch 절이 MCP를 먼저 안내한다.
- **AC9** deferred 도구는 노출된 것으로 보고 먼저 불러오라는 규칙과, 예외는 해당 호출에만 적용된다는 규칙이 있다.
- **AC10** 긴 대기 `observe`, Grok, 서버 장애 시 CLI 규칙과 mutation 재전송 금지 규칙의 의미가 그대로다.
- **AC11** gate 기록에 호출 경로와 CLI 사용 이유가 들어간다.
- **AC12** MCP 서버 설정에 5-1절의 변수가 값이 있을 때 저장되고, 제외 대상 이름은 저장되지 않는다.

## 8. 검사

- AC1–AC4: `tests/node/tui-mcp.test.mjs`, `tests/node/tui-app.test.mjs`, `tests/node/tui-app-pty.test.mjs`
- AC5, AC8–AC11: `rule-pins`, `composite-instructions`, `test-scope-contract`, `package-references`, `installed-layout-golden`, `instruction-layout`, `manifest` 테스트와 `SKILL.md` 문구를 읽는 테스트
- AC12: `tests/node/mcp-env.test.mjs`
- AC6, AC7: 현재 설치된 런타임으로 확인할 수 있으므로 (a)–(d) 문구를 확정하기 전에 합니다. 저장소 밖 임시 프로젝트를 쓰고, 샌드박스 안에서 Chrome을 실행하지 않습니다. AC6이 실패하면 `agent-browser` 문구를 보류하고 사용자에게 알립니다.
- 설치 후 확인(완료 기준 아님): 재설치한 새 세션의 첫 `routing-status`가 `arc_routing_status`로 호출되는지 봅니다. MCP로 시작한 bridge Tester에서 `./gradlew build --offline`이 되는지도 봅니다. 재설치는 사용자 승인이 필요하며, 그전까지 실제 준수 여부는 미검증입니다.

## 9. 결정 목록

- **사용자 결정**
  - 네 요청을 한 작업으로 새 브랜치에서 진행
  - 런타임 강제 대신 지침 강화
  - 샌드박스 밖 브라우저에 `agent-browser`로 연결
  - `Apply`와 빈 줄 배치
  - MCP가 켜져 있으면 MCP 사용
  - P1 결과에 따른 (a) 보강과 `JAVA_HOME` 전달 수정 추가
- **이미 정해진 것**
  - `network.full` 미사용, `domains`·`services`는 Tester 전용, native 기본값 없음
  - 긴 대기, Grok, 서버 장애 시 CLI 유지
- **작성자 판단**
  - **J1** 호스트 전용 작업은 기존 규칙(Tester의 증거 보고 후 사용자 선택)을 유지
  - **J2** 점검은 bridge Tester의 모든 `mode`에 적용. Implementer와 native는 범위 밖
  - **J3** 새 제목 없이 기존 절에 추가
  - **J4** Tester 프로필은 변경 없음
  - **J5** 변경 없는 `Apply`는 안내 후 머묾. 취소나 실패 시 값 유지
  - **J6** 누락을 발견하면 자동 재시도하지 않고 사용자 선택지에 추가
  - **J7** npm 조건 문구(B2)는 실제 bridge에서 확인하기 전까지 유지
  - **J8** 별도 Runtime call gate를 둠. `handoff-record`에도 적용되기 때문
  - **J9** 호출 경로는 새 필드 대신 `mode`에 기록
  - **J10** MCP 서버 메타데이터는 변경 없음
  - **J11** 실제 세션 확인은 설치 후로 분리
  - **J12** `JAVA_HOME` 외의 이름은 런타임이 읽는 경로와 도구 설치 위치로 한정

## 10. 미검증

- `agent-browser` 명령마다 `--cdp`가 꼭 필요한지. 붙이는 형식은 실측에서 성공했습니다.
- Claude bridge의 도구별 접속, Gradle, `allowedPaths` 쓰기.
- Claude bridge에서 같은 명령이 실행되기도 하고 승인 요구로 거부되기도 한 원인, Turbopack만 폰트를 받지 못한 원인.
- MCP로 시작한 Codex bridge의 Gradle. 같은 환경 목록을 쓰므로 같은 문제가 있을 것으로 추정합니다.
- 지침 변경의 실제 준수 여부.

## 11. 난이도

- **Planned인 이유:** 의도가 여럿이고(U1 미충족), TUI 동작과 정책 문구의 검증 경로가 다릅니다.
- **Architectural이 아닌 이유:** 여러 작업이 따라야 할 새 형식이 없고(A1), 저장 형식, CLI, 런타임 스키마를 바꾸지 않습니다(A2).

## 개정 이력

| 버전 | 날짜 | 내용 | 승인 |
|---|---|---|---|
| v1 | 2026-12-15 | R1–R4 통합 | 사용자 승인 |
| v2 | 2026-12-15 | 조사 결과 반영: (e)의 위치를 Role gate 앞으로 조정(기존 순서 테스트 유지, 규칙 의미 동일), 영향받는 테스트(`composite-instructions.test.mjs` 포함)와 golden fixture 추가. (a) 2번에 도메인 허용 시 비밀 환경 변수와 인증 파일이 차단된다는 기존 런타임 동작을 명시 | 사용자 승인 (plan과 함께) |
| v3 | 2026-12-15 | P1 실측 반영: (a) 2, 3, 5번 보강(숨은 접속, 접속되지 않는 방식, `GIT_CONFIG_GLOBAL`, Claude bridge의 Turbopack, 다운로드, 승인 거부), 5-1절과 AC12 추가 | 사용자 승인 |
