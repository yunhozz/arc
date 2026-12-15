# MCP 화면 Apply, bridge Tester 접근 점검, MCP 우선 호출 구현 계획

> **실행 방식:** ARC 절차를 따릅니다. 작업마다 새 Implementer와 새 Tester를 배정하고, 작업별로 커밋합니다. 모든 작업이 끝나면 final-mode Tester와 최종 Reviewer를 거칩니다. 단계는 체크박스(`- [ ]`)로 추적합니다.

**목표:** MCP 화면에서 `Apply`를 눌러야 변경이 적용되게 하고, bridge Tester의 접근 점검과 MCP 우선 호출을 네 플랫폼 지침에 넣습니다.

**접근:** TUI는 `menu()`에 선택 옵션 하나를 추가하고 `runMcpScreen`의 상태를 메뉴 바깥으로 옮깁니다. 지침은 공통 reference와 네 `SKILL.md`를 고치고, pin·golden·MANIFEST를 함께 맞춥니다. 런타임 코드와 스키마는 바꾸지 않습니다. MCP 서버가 bridge에 넘기는 환경 변수 목록에는 개발 도구 경로를 더합니다.

**기술:** Node.js(>=22) ESM, `node --test`, Python `unittest`, Markdown 지침

**설계:** `docs/superpowers/specs/2026-12-15-mcp-bridge-tester-improvements-design.md` v3, SHA-256 `445d95a90005e35520879fdac0a01d8c06a9b1be7b759c78d2947cb99573b051`. 아래의 "설계 (a)~(h)"는 이 문서의 항목입니다. 영문 문구는 설계의 원문을 그대로 씁니다.

**대상:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/mcp-bridge-tester-improvements`, 기준 `6fc49c1ec28fd710d2f90f230e58933c3d34e7bc`

**난이도·위험:** Planned, significant

**승인:** v1의 R1~R4는 승인받았습니다. 설계 v2와 plan v4는 2026-12-15에 함께 승인받았습니다. 같은 날 P1 결과 보고 뒤 T3 보강과 T4 추가(설계 v3, plan v5)를 승인받았습니다.

## 공통 제약

- `lib/runtime/**`, `shared/skill/runtime/**`, `lib/prompts/agent-fragments.json`, 플랫폼별 `coordination.md`는 바꾸지 않습니다. `src/mcp/**`와 `lib/mcp/**`는 T4의 `config` 파일만 바꿉니다.
- `SKILL.md`의 관리 블록은 바꾸지 않습니다. 새 제목도 만들지 않습니다.
- Role gate → Role routing gate → Pre-action gate record의 연속 순서를 유지합니다.
- pin 문구를 `rule-pins.json` 밖의 테스트 파일에 그대로 쓰지 않습니다. 구조 테스트는 짧은 조각이나 정규식을 씁니다.
- `MANIFEST.sha256`과 golden은 스크립트로만 만듭니다.
- 샌드박스 안에서 Chrome을 실행하지 않습니다. 의존성을 추가하지 않습니다.
- native Implementer가 쓰는 동안에는 이 checkout에서 bridge dispatch를 돌리지 않습니다. bridge Tester가 도는 동안에는 이 checkout에 쓰거나 커밋하지 않습니다.

## 순서

| 항목 | 내용 | 선행 | 커밋 |
|---|---|---|---|
| 문서 커밋 | 설계와 plan | plan 승인 | 1개 |
| P1 | 실제 bridge 확인(AC6, AC7). T3의 시작 조건 | plan 승인 | 없음 |
| T1 | MCP 화면의 `Apply` | 문서 커밋 | 1개 |
| T2 | MCP 우선 호출 지침 | T1 커밋 | 1개 |
| T3 | bridge Tester 접근 점검 지침 | T2 커밋, P1 결과 | 1개 |
| T4 | MCP 서버의 개발 도구 경로 전달 | T3 커밋 | 1개 |
| 최종 검증 | final-mode Tester → 최종 Reviewer | T1~T4 수락 | 수정이 있을 때만 |

- **T1~T4를 직렬로 두는 이유:** 넷 다 `MANIFEST.sha256`을 바꿉니다. T1, T3, T4는 `docs/harness-operation*.md`를, T2와 T3은 `coordination-common.md`, `rule-pins.json`, `composite-instructions.test.mjs`, golden을 함께 바꿉니다.
- **T2와 T3을 나누는 이유:** 완료 기준과 pin이 서로 다르고 따로 수락할 수 있습니다. AC6이 실패해도 T2는 막히지 않습니다.
- **P1을 작업으로 두지 않는 이유:** 저장소 파일을 바꾸지 않아 Implementer도 커밋도 없습니다. 결과에 좌우되는 것은 T3의 문구뿐입니다.
- **병렬 가능:** P1의 workspace는 다른 저장소이므로 T1, T2와 동시에 진행할 수 있습니다.

## P1: 실제 bridge 확인 (T3 시작 조건)

**목표:** 설치된 런타임의 Codex bridge Tester(P1-a~P1-e)와 Claude bridge Tester(P1-f)로 AC6과 AC7을 확인하고, 다른 도구에서도 지침이 맞는지 확인합니다.

### 준비 (Orchestrator, 호스트)

- [ ] 이 저장소와 모든 worktree 밖에 새 임시 폴더 `<probe>`를 만들고 별도 Git 저장소로 초기화합니다. 이 폴더가 dispatch의 `cwd`이자 workspace입니다. `ARC_SCRATCH_DIR`은 dispatch마다 런타임이 만들고 끝나면 지우므로 프로젝트를 둘 수 없습니다.
- [ ] `<probe>`에 JavaScript로 된 최소 Next 앱을 둡니다. `app/layout.js`가 `next/font/google`의 폰트 하나를 씁니다. 설계 실측과 같은 `next` 16.5.1, `agent-browser` 0.45.1을 로컬 의존성으로 고정합니다.
- [ ] `.gitignore`에 `node_modules/`, `.next/`, `next-env.d.ts`를 넣습니다.
- [ ] 호스트에서 `npm install`을 실행합니다. `next build`는 미리 실행하지 않습니다. 폰트 캐시가 남으면 AC7의 증거가 되지 않습니다.
- [ ] 파일을 커밋해 `git status --porcelain`이 비어 있는지 확인합니다.
- [ ] `routing-status`로 설치된 런타임 버전과 Tester 경로가 Codex bridge인지 기록합니다.

모든 확인은 이 작업과 별개의 workflow ID를 쓰고, `mode: task`로 하나씩 실행합니다. `allowedPaths`는 P1-d의 생성 task에만 넣습니다. 실패를 구분하기 쉽도록 dispatch를 나눕니다.

### P1-a: `browser-cdp`와 `agent-browser` (AC6)

`toolAccess`:

    {"network": null, "domains": [], "unixSockets": [], "paths": [], "services": ["browser-cdp"], "envPresets": []}

- [ ] Tester는 `ARC_SCRATCH_DIR`에 Node 스크립트를 하나 만들어 포그라운드로 실행합니다. 스크립트는 `127.0.0.1`의 빈 포트에 고유한 문구가 있는 페이지를 띄우고, 아래 명령을 차례로 실행한 뒤 서버를 닫습니다.
- [ ] `ARC_HOST_SERVICES_FILE`의 `browser-cdp` 항목에서 `url`을 읽습니다. `node_modules/.bin/agent-browser`의 `open`, `snapshot`, `screenshot`, `get text`, `close`마다 `--cdp <url>`을 붙입니다.
- [ ] 스크린샷은 `ARC_EVIDENCE_DIR`에 저장합니다.

**통과 조건**
- 모든 명령이 exit 0이고 `get text` 결과에 고유 문구가 있습니다.
- 회수된 PNG에 그 페이지가 보입니다. Orchestrator가 이미지를 직접 엽니다.
- dispatch 결과의 `hostServices`가 `started: true`, `cleanup: "ok"`입니다.
- Tester가 브라우저를 직접 실행하지 않았습니다.

**기록할 것:** 추가로 필요했던 환경 변수나 옵션. 특히 `agent-browser`가 소켓이나 상태 파일을 홈 경로에 쓰려는지 봅니다. 설계 실측은 `HOME`을 작업 폴더 안으로 바꾼 상태였으므로, 먼저 `HOME`을 바꾸지 않고 실행합니다. 홈 쓰기 거부로 실패하면 그 오류를 기록하고, 같은 dispatch에서 `HOME=$ARC_SCRATCH_DIR/home`으로 한 번 더 실행합니다. 이때만 통과하면 아래 분기의 "설계에 없는 설정"에 해당합니다.

### P1-b: 도메인 허용과 `next build` (AC7)

`toolAccess`:

    {"network": "domains", "domains": ["fonts.googleapis.com", "fonts.gstatic.com"], "unixSockets": [], "paths": [], "services": [], "envPresets": []}

- [ ] 시작 전에 `.next`가 없는지 확인합니다.
- [ ] `node_modules/.bin/next build`를 포그라운드로 실행합니다.

**통과 조건:** exit 0, 로그에 폰트 다운로드 실패가 없음, 전후 `git status --porcelain`이 비어 있음, `permission_violation_observed` 없음.

### P1-c: 네트워크 방식별 접속

**목표:** 도메인을 허용했을 때 되는 방식과 안 되는 방식을 나눕니다. 도구 이름이 아니라 통신 방식이 결과를 정하므로, 방식마다 대표를 하나 이상 고릅니다.

`toolAccess`:

    {"network": "domains", "domains": ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "proxy.golang.org", "sum.golang.org", "index.crates.io", "static.crates.io", "repo.maven.apache.org", "services.gradle.org", "github.com"], "unixSockets": [], "paths": [], "services": [], "envPresets": []}

툴체인 preset은 오프라인 설정을 포함하므로 넣지 않습니다. 캐시와 결과는 모두 `ARC_SCRATCH_DIR`에 둡니다.

| 방식 | 대표 |
|---|---|
| 프록시 환경 변수를 쓰는 도구 | `npm view`, `uv` 또는 `pip`, Python `urllib`, `go mod download`, `cargo fetch`, `git ls-remote` |
| Node 내장 `fetch` | v22.18.0과, 호스트에서 임시 폴더에 미리 받은 Node 24. 버전에 따라 되는지 확인 |
| 빌드 중 앱 코드의 외부 호출 | 허용한 도메인을 정적 생성 때 `fetch`하는 Next 페이지(별도 앱) |
| JVM | Maven 의존성 받기, Gradle wrapper 배포판 받기 |
| 다른 도메인으로 넘어가는 다운로드 | GitHub release 파일. 넘어간 도메인이 목록에 없을 때의 오류를 기록 |
| HTTP가 아닌 TCP | 허용한 호스트의 443 포트에 프록시 없이 직접 연결. 외부 DB와 같은 방식 |
| 비밀 환경 변수 | 가짜 값을 넣은 `ARC_PROBE_TOKEN`이 Tester에게 보이는지. 값은 출력하지 않음 |

- [ ] 항목별로 버전, 명령, exit code, 오류 첫 줄을 기록합니다. 하나가 실패해도 나머지를 계속합니다.

이 확인은 접속 여부만 봅니다. 의존성 설치는 호스트에서 한다는 기존 규칙은 바꾸지 않습니다.

### P1-d: 쓰기 위치별 동작

**목표:** 도구가 아니라 쓰는 위치로 나누어 (a) 4번 문구가 맞는지 확인합니다.

호스트에 이미 있는 Gradle 배포판을 쓰는, 외부 의존성 없는 Java 프로젝트를 별도 임시 Git 저장소로 만듭니다. `.gradle/`과 `build/`는 무시합니다.

| 위치 | 실행 | 기대 |
|---|---|---|
| Git이 무시하는 경로 | `./gradlew build --offline`, 기본 접근, `allowedPaths` 없음 | exit 0, 위반 없음 |
| 새로 생기는 비무시 파일 | 파일을 만드는 Gradle task, 그 경로만 `allowedPaths` | 생성, 위반 없음 |
| 이미 추적 중인 파일 수정 | snapshot 갱신을 흉내 낸 task, 그 경로만 `allowedPaths` | 수정, 위반 없음 |
| 작업 폴더 밖과 홈 | 새 이름의 파일 쓰기 시도 | 거부. `ARC_SCRATCH_DIR`로 돌리면 성공 |
| `.git` | 새 이름의 파일 쓰기 시도(hook 설치와 같은 위치) | 거부 |

`allowedPaths` 없이 비무시 파일을 바꾸면 실패하는 동작은 기존 런타임 테스트가 다루므로 다시 하지 않습니다.

### P1-e: 브라우저 사용 방식

P1-a와 같은 dispatch에서 이어서 확인합니다. Vite는 `<probe>`의 로컬 의존성으로 호스트에서 미리 설치합니다.

| 방식 | 기대 |
|---|---|
| Vite 개발 서버와 HMR(WebSocket) | 파일을 바꾸면 화면이 갱신됨. 바꿀 파일은 Git이 무시하는 경로에 둠 |
| `127.0.0.1`과 `localhost` 주소 | 둘 다 열림. `localhost`가 IPv6로만 열리는 경우의 결과를 기록 |
| 클릭, 입력, 같은 출처 API 호출 | 성공 |
| 파일 업로드와 다운로드 | 결과 기록. 브라우저는 샌드박스 밖의 별도 격리에서 파일을 읽음 |
| 외부 이미지가 있는 페이지 | 페이지는 열리고 외부 이미지만 실패 |

Playwright client 방식은 이미 별도로 측정되어 있고 이번에 문구를 바꾸지 않으므로 제외합니다.

### P1-f: Claude bridge Tester

**전제:** 역할의 플랫폼이 호스트와 같으면 native가 됩니다(`lib/runtime/role-routing.mjs:572`). Claude Code 세션에서 Tester를 Claude로 바꾸면 bridge가 아니므로, **Codex CLI 세션이 Orchestrator**가 되어야 합니다.

**시점:** P1-a~P1-e와 T2 커밋이 끝나고 진행 중인 dispatch가 없을 때입니다. 재설치하면 routing revision이 바뀌어 기존 세션의 native 프로필을 쓸 수 없으므로, T2와 T3 사이가 중단이 가장 적습니다.

- [ ] Orchestrator가 handoff 기록을 최신으로 저장하고, Codex 세션에 넣을 P1-f 지시문을 파일로 준비합니다. 지시문에는 `<probe>` 경로, 확인 항목, `toolAccess`, 통과 조건, 결과 저장 위치를 넣습니다.
- [ ] 사용자가 같은 ARC 버전(0.8.0)으로 Configure에서 Tester를 Claude로 바꾸고, Hosts에 Codex를 유지한 채 Apply합니다.
- [ ] 사용자가 새 Codex CLI 세션에서 지시문을 실행합니다. `routing-status`의 Tester가 `route: bridge`, `platform: claude`인지 먼저 확인하고, 아니면 멈춥니다.
- [ ] P1-a~P1-e와 같은 항목을 실행합니다. `.next`와 생성 파일은 지우고 시작합니다. 결과는 Codex와 나란히 기록합니다.
- [ ] 사용자가 Tester 설정을 되돌릴지 정하고, 새 Claude Code 세션에서 handoff 기록으로 T3을 이어 갑니다. 새 세션은 바뀐 revision과 Tester 경로를 다시 확인합니다.

Tester를 Claude로 둔 채 Claude Code에서 이어 가면 T3과 최종 검증의 Tester는 native로 실행됩니다.

### 결과에 따른 분기

| 결과 | 처리 |
|---|---|
| P1-a, P1-b, P1-d 통과, P1-e의 외부 이미지 외 항목 통과 | T3을 시작 |
| P1-c에서 접속되지 않는 방식이 있음 | T3을 막지 않습니다. 설계 (a) 2번의 `fetch` 예시를 실측한 방식, 도구, 버전으로 넓혀, 해당 명령은 호스트 전용으로 다루게 합니다. 비밀 환경 변수가 보이면 문구와 런타임이 다른 것이므로 T3을 보류하고 알립니다 |
| Codex와 Claude의 결과가 다름 | 공통으로 맞는 문구만 일반 규칙으로 두고, 차이는 플랫폼을 밝혀 적습니다. 설계 문구의 의미가 바뀌면 사용자 확인을 받습니다 |
| P1-d 실패 | (a) 4번 문구의 근거가 깨지므로 T3을 보류하고 사용자에게 알립니다 |
| P1-e만 실패 | 원인과 증거를 사용자에게 알리고, 문구를 제한할지 정한 뒤 T3을 시작합니다 |
| AC6 실패 | `agent-browser` 문구를 보류하고 사용자에게 증거와 선택지를 알립니다. 보류 대상은 (a) 3번의 `agent-browser` 부분, (b)의 `browser-cdp` 설명, (d) 두 항목입니다. 사용자가 축소 범위나 다른 방법을 정하기 전에는 T3을 시작하지 않습니다 |
| AC7 실패 | (a) 2번 문구의 근거가 깨지므로 T3을 보류하고 사용자에게 알립니다 |
| 설계에 없는 설정이 있어야 통과 | 문구에 그 조건이 빠진 것이므로 설계 변경으로 보고 사용자 확인을 받습니다 |
| 환경 차단 | 미검증으로 기록하고 T3을 보류합니다. 자동으로 재시도하지 않습니다 |

어느 경우에도 T1과 T2는 계속합니다. 증거(dispatch ID, 런타임 버전, 로그, 스크린샷 경로)는 handoff 기록에 남깁니다. `<probe>`는 최종 검증이 끝난 뒤 정리합니다.

## T1: MCP 화면의 `Apply`

**완료 기준:** AC1, AC2, AC3, AC4

**파일**
- 변경: `lib/tui/interface.mjs`, `lib/tui/mcp.mjs`
- 테스트: `tests/node/tui-app.test.mjs`, `tests/node/tui-mcp.test.mjs`, `tests/node/tui-app-pty.test.mjs`
- 문서: `docs/harness-operation.md`, `docs/harness-operation-ko.md`의 54행 문단(MCP 켜고 끄기)
- 생성: `MANIFEST.sha256`

**정해진 동작**
- `menu()`에 `rowsAfterInfo`(정수)를 추가합니다. `infoAfterRows: true`일 때만 쓰며, `Back`을 포함해 정보 아래로 내릴 행 수입니다. 지정하지 않으면 현재 동작입니다. MCP 화면은 `2`를 씁니다.
- 지정하면 정보와 하단 행 사이에 빈 줄이 하나 생깁니다. 공간이 모자라면 정보, 빈 줄 순으로 사라집니다.
- 정보를 자를 때 `information`, `tones`, `spans`를 같은 길이로 자른 뒤 빈 줄을 넣습니다. 지금은 `information`만 잘리므로, 그대로 두면 빈 줄에 잘린 행의 색이 들어갑니다.
- `wanted`와 선택 행은 `while` 밖에 둡니다. 성공하면 `wanted`만 초기화합니다.
- `No changes to apply.`는 `notice`로 표시하고, `Server` 값을 바꾸거나 확인 화면을 열면 지웁니다.
- `menu()`의 높이 계산에는 여유 행이 하나 있습니다. `rowsAfterInfo`를 지정했고 모든 행이 들어가는 높이이면 안내의 첫 행이 이 여유를 씁니다. 그래야 높이 9행에서 안내가 떠도 세 행이 모두 보입니다(AC3).
- `Apply`에 별도 색은 넣지 않습니다.

### 단계

- [ ] **1. 실패하는 테스트 작성**

`tui-app.test.mjs` (행 `['Server', 'Apply']`, `backRow`, `infoAfterRows`, `rowsAfterInfo: 2`):

| 조건 | 기대 |
|---|---|
| 80x24, 정보 `['Details']` | `screen.rows`가 `['Server', 'Details', '', 'Apply', 'Back']` |
| 같은 화면에서 정보 행, 빈 줄, `Apply` 차례로 클릭 | 앞의 둘은 무시되고 `1`을 반환 |
| `titleDetails: {rule: true}`, 높이 11 / 10 / 9 | 정보 1행과 빈 줄 / 빈 줄만 / 둘 다 없음. 모두 `position` 없음 |
| 같은 조건, 높이 8 | `position`이 있고 스크롤됨 |
| 높이 9, `notice` 1행 | 렌더 결과에 세 행과 안내가 모두 있음 |
| 정보가 잘리고 `infoSpans`를 쓰는 경우 | 빈 줄의 span이 비어 있음 |

`tui-mcp.test.mjs`:

| 조건 | 기대 |
|---|---|
| `Server`에서 클릭, Enter, ←, → 각각 | 표시값만 바뀜. 제목은 계속 `MCP Server`이고 enable/disable 호출 없음 |
| 변경 없이 `Apply` | `No changes to apply.` 표시, 화면 유지 |
| 안내가 뜬 뒤 `Server` 변경 | 안내가 사라짐 |
| 변경 후 `Apply` → 확인 | 해당 operation 1회. 이후 바꾼 값이 초기화됨 |
| 변경 후 `Apply` → 취소 | operation 없음. 바꾼 값과 `Apply` 선택 유지 |
| 적용 결과가 `ok`가 아님 | 결과 페이지를 닫으면 바꾼 값 유지 |
| 변경 후 `Back` → 화면 다시 열기 | 서버의 현재 값 표시 |
| 높이 24와 9 | 하단이 빈 줄·`Apply`·`Back` / 세 행 모두 표시 |

`[right, enter]`로 확인 화면을 열던 기존 테스트 세 묶음(`Back after a Server change…`, `Off calls disable…`, `On confirms…`)은 `Apply`를 거치도록 입력만 바꿉니다. 기존 단언의 의미는 유지합니다.

`tui-app-pty.test.mjs`: 기존 MCP 테스트에 `Apply`가 `Back` 위에 있다는 단언과, Enter로 `< On >`이 되고 `CALLS=0`이라는 단언을 더합니다.

- [ ] **2. RED 확인:** `node --test tests/node/tui-app.test.mjs tests/node/tui-mcp.test.mjs tests/node/tui-app-pty.test.mjs`. 새 단언이 동작 부재로 실패해야 합니다. 기존 `infoAfterRows` 테스트(`tui-app.test.mjs:1140`)는 통과해야 합니다.
- [ ] **3. 구현:** `interface.mjs`, `mcp.mjs` 순서로 고칩니다. 정보 예산은 `rows - 10`입니다.
- [ ] **4. GREEN 확인:** 2단계 명령이 모두 통과합니다. `tui-app.test.mjs:1140`은 수정하지 않은 채 통과해야 합니다(AC4).
- [ ] **5. 문서:** 영문과 국문의 54행 문단에 "값을 바꾼 뒤 `Apply`를 누르고 확인해야 적용된다"는 내용을 넣습니다.
- [ ] **6. 생성물:** `node scripts/update-manifest.mjs`를 실행합니다.

**필수 검사 (task Tester)**

| 검사 | 이유 |
|---|---|
| `tui-app`, `tui-mcp`, `tui-app-pty` | 바뀐 모듈과 테스트 |
| `tui-setup`, `tui-custom-preset`, `tui-action-rows`, `tui-terminal` | `menu()` 사용이 확인되는 파일만 포함(AC4). Tester가 import를 읽어 확인 |
| `manifest` 테스트, `node scripts/update-manifest.mjs --check` | MANIFEST 변경 |
| `node tests/node/fixtures/installed-layout.mjs --diff` | 설치 결과에 영향이 없는지 확인 |

**고정하는 소비자:** `MANIFEST.sha256`(`lib/` 포함), 위 세 테스트 파일. golden은 바뀌지 않을 것으로 예상합니다.

**보류 조건:** `--diff`에 차이가 나오면 golden을 고치지 말고 Orchestrator에 보고합니다. PTY 테스트가 건너뛰어지거나 샌드박스에 막히면 환경 차단으로 보고합니다.

**커밋:** `feat(tui): MCP 화면에 Apply 추가` (위 파일만)

## T2: MCP 우선 호출 지침

**완료 기준:** AC8, AC9, AC10, AC11

**파일**
- 변경: `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md` — 설계 (e), (h)
- 변경: `shared/skill/references/coordination-common.md` — 설계 (f), (g)
- 테스트: `tests/node/fixtures/rule-pins.json`, `tests/node/composite-instructions.test.mjs`
- 생성: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**문구 위치**
- (e) Runtime call gate는 별도 문단으로 Role gate 바로 앞에 둡니다.
- (f) `Invoke`는 `On the CLI path, invoke`로 이어집니다. 그 뒤 입력, 출력, 종료 코드 설명은 그대로 둡니다.
- (g) 첫 추가문은 "The Orchestrator chooses the path…" 문단 뒤에, 둘째는 규칙 2의 같은 목록 항목 끝에 둡니다. 규칙 1, 3, 4와 명령 표는 바꾸지 않습니다(AC10).

**pin**

| ID | 문서 | 처리 |
|---|---|---|
| RP-060 | core | 바뀐 `routing-status` 문장으로 교체 |
| RP-373 | core | 같은 문장을 포함하므로 교체 |
| RP-062, RP-374 | core | `mode` 설명을 포함하므로 교체 |
| RP-911 | core | Task boundary gate 전체. 원문을 바꾸지 않으므로 유지 |
| RP-711 | coordination | `On the CLI path, invoke …`로 교체 |
| RP-1023 | core | gate의 첫 문장(첫 호출 전 경로 선택) |
| RP-1024 | core | 노출된 도구를 호출하고, 스키마가 없으면 먼저 불러오기 |
| RP-1025 | core | CLI는 예외에만 사용 |
| RP-1026 | core | `mode`의 호출 경로 기록 |
| RP-1027 | coordination | dispatch 절의 MCP 우선 문장 |
| RP-1028 | coordination | MCP가 기본이고 규칙 1, 2만 호출 전 예외 |
| RP-1029 | coordination | 예외는 해당 호출에만 적용 |
| RP-1030 | coordination | deferred 도구는 노출된 것 |
| RP-1031 | coordination | 노출되지 않았다고 판단하는 조건 |

새 pin은 네 플랫폼 모두에 적용합니다. 기존 pin의 플랫폼 범위는 유지합니다. RP-059, RP-061은 그대로입니다.

### 단계

- [ ] **1. 테스트 먼저:** pin을 위 표대로 고칩니다. `composite-instructions.test.mjs`에는 네 플랫폼의 `**Runtime call gate:**` 문단이 정확히 한 번, `**Role gate:**` 바로 앞에 있다는 검사를 추가합니다. 기존 순서 검사(21-35행)는 바꾸지 않습니다.
- [ ] **2. RED 확인:** `node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs`. 새 문구와 gate가 없다는 이유로 실패해야 합니다.
- [ ] **3. 지침 수정:** 공통 reference, 네 `SKILL.md` 순서로 고칩니다.
- [ ] **4. GREEN 확인:** 2단계 명령과 `tests/node/run-mode-contract.test.mjs`가 통과합니다.
- [ ] **5. 생성물:** `node tests/node/fixtures/installed-layout.mjs --diff`로 바뀐 파일이 `SKILL.md`와 `coordination-common.md`뿐인지 본 다음 `--write`를 실행합니다. 이어서 `node scripts/update-manifest.mjs`를 실행합니다.

**필수 검사 (task Tester)**

| 검사 | 이유 |
|---|---|
| `rule-pins`, `composite-instructions` | 바뀐 pin과 구조 |
| `run-mode-contract` | Pre-action gate record를 읽음 |
| `instruction-layout`, `instruction-language`, `package-references` | 크기, 언어, 링크와 anchor |
| `test-scope-contract`, `skill-sources`, `role-policy` | 지침 원본 또는 `SKILL.md`를 읽음 |
| `installed-layout-golden`, `manifest` | 생성물 |
| `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py` | `SKILL.md`와 reference를 읽음 |
| `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check` | MANIFEST와 관리 블록 유지 |
| AC10 대조 | `git diff`로 규칙 1, 3, 4와 명령 표가 그대로인지 확인 |

**보류 조건:** 기존 순서, 크기, 제목 검사를 고쳐야 통과하는 상황이면 멈추고 보고합니다.

**커밋:** `docs(skill): ARC 런타임 호출에서 MCP를 먼저 선택` (위 파일만)

## T3: bridge Tester 접근 점검 지침

**완료 기준:** AC5. AC6과 AC7은 P1의 증거로 연결합니다.

**시작 조건:** T2 커밋, P1-a~P1-f 완료와 위 분기 충족(또는 사용자 결정)

**파일**
- 변경: `shared/skill/references/coordination-common.md` — 설계 (a), (b), (c)
- 변경: `shared/skill/references/verification-common.md` — 설계 (d)
- 개정 문서: 설계 v3과 plan v5. Orchestrator가 관리하며 이 작업의 커밋에 함께 넣습니다. Implementer와 Tester는 건드리지 않습니다
- 문서: `docs/harness-operation.md`, `docs/harness-operation-ko.md`의 `Bridge tool access` 첫머리(346-348행 부근)
- 테스트: `tests/node/fixtures/rule-pins.json`, `tests/node/composite-instructions.test.mjs`
- 생성: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**문구 위치**
- (a)는 Bridge tool access의 맨 앞, `The Orchestrator requests` 문단 앞에 둡니다. 인용 부호 없이 문단과 1~8 번호 목록으로 넣습니다.
- (b)의 `browser-cdp` 설명은 마지막 문단의 Playwright client 설명 앞에 둡니다.
- (c)는 "Before sending the brief, Orchestrator also checks that:" 목록의 마지막 항목입니다.
- (d)의 첫 항목은 `service` 뒤에 괄호로 넣습니다: ``…or the `browser-playwright-chromium` service (on a bridge route, `agent-browser` connects to a granted `browser-cdp` service and never launches its own browser);``
- (d)의 둘째 항목은 다음 문장입니다: ``For `browser-playwright-chromium` checks and bridge `browser-cdp` checks, connect to the service and write evidence as described in [Bridge tool access](coordination-common.md#coordination-bridge-tool-access).``

**pin**

| ID | 문서 | 처리 |
|---|---|---|
| RP-761 | coordination | 바뀐 loopback 문장으로 교체 |
| RP-974 | verification | (d) 첫 항목을 포함한 문장으로 교체 |
| RP-966 | verification | (d) 둘째 항목으로 교체 |
| RP-755, RP-762~766, RP-963, RP-964, RP-975, RP-983 | | 원문이 유지되므로 변경 없음. 실패하면 문구를 잘못 건드린 것 |
| RP-1032 | coordination | 모든 bridge Tester dispatch 전에 `Access check` 작성 |
| RP-1033 | coordination | 기본 부여는 점검의 증거가 아님 |
| RP-1034~RP-1041 | coordination | (a)의 1~8번에서 핵심 문장 하나씩, 번호 순서대로 |
| RP-1042 | coordination | 접근 점검이 필요 여부를 정함 |
| RP-1043 | coordination | `--cdp <url>` 사용 |
| RP-1044 | coordination | `browser-cdp`는 로컬 주소만 접근 |
| RP-1045 | coordination | 발송 전 점검 항목 |
| RP-1046 | coordination | (a) 2번: 숨은 접속을 끄거나 도메인을 요청 |
| RP-1047 | coordination | (a) 2번: 접속되지 않은 방식은 호스트 전용 |
| RP-1048 | coordination | (a) 2번: `GIT_CONFIG_GLOBAL=/dev/null` |
| RP-1049 | coordination | (a) 2번: Claude bridge의 `--webpack` |
| RP-1050 | coordination | (a) 3번: 다운로드 확인은 호스트 전용 |
| RP-1051 | coordination | (a) 5번: 승인 거부는 보고하고 우회하지 않음 |

RP-1034~RP-1041에는 다음 문장을 씁니다: 1번 `NEVER leave an entry out`, 2번 `NEVER request full`, 3번 `Tester NEVER launches a browser`, 4번 `Put a tracked or non-ignored path`, 5번 `Tester does not attempt one`, 6번 `pass all six keys`, 7번 `The brief carries`, 8번 `correct the list and offer`를 포함하는 문장 전체입니다.

### 단계

- [x] **1. 테스트 먼저:** pin을 위 표대로 고칩니다. `composite-instructions.test.mjs`의 loopback 검사(118-128행)는 새 문장이 네 플랫폼에서 정확히 한 번 나오는지 보도록 맞춥니다. `Access check` 문단이 Bridge tool access의 첫 문단이고 1~8번이 이어진다는 검사도 추가합니다.
- [x] **2. RED 확인:** `node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs`. 새 문구가 없다는 이유로 실패해야 합니다.
- [x] **3. 지침 수정:** 설계 (a)~(d)를 적용합니다.
- [x] **4. GREEN 확인:** 2단계 명령과 `tests/node/test-scope-contract.test.mjs`가 통과합니다.
- [x] **5. 문서:** 영문과 국문에 점검 시점, 기본 부여의 한계, 도메인과 브라우저 요청, 호스트 전용 항목을 짧게 요약합니다.
- [x] **6. 생성물:** `--diff`로 바뀐 파일이 두 공통 reference뿐인지 본 다음 `--write`를 실행합니다. 이어서 `node scripts/update-manifest.mjs`를 실행합니다.

**필수 검사 (task Tester)**

| 검사 | 이유 |
|---|---|
| `rule-pins`, `composite-instructions` | 바뀐 pin과 구조 |
| `test-scope-contract` | Final behavior checks 문단의 위치(185-196행) |
| `instruction-layout`, `instruction-language`, `package-references` | 언어, 링크와 anchor |
| `installed-layout-golden`, `manifest`, `node scripts/update-manifest.mjs --check` | 생성물 |
| `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py` | 지침을 읽음 |
| AC5 대조 | 설계 문구와 원문 비교. 기존 gate, 역할 권한, native 규칙과의 모순 확인 |

**보류 조건:** P1 분기, 또는 기존 규칙과 모순되는 문구를 발견한 경우입니다.

**커밋:** `docs(skill): bridge Tester 접근 점검 절차 추가` (위 파일만)

## T4: MCP 서버의 개발 도구 경로 전달

**완료 기준:** AC12

**시작 조건:** T3 커밋

**파일**
- 변경: `src/mcp/config.mts` — 설계 5-1절의 11개 이름을 `ENV_WHITELIST`에 추가
- 생성: `lib/mcp/config.mjs`(`node scripts/build-mcp.mjs`), `MANIFEST.sha256`
- 테스트: `tests/node/mcp-env.test.mjs`
- 문서: `docs/superpowers/specs/2026-12-14-arc-mcp-server-design.md`의 `env` 항목과 개정 기록, `docs/harness-operation.md`와 `docs/harness-operation-ko.md`의 54행 문단에 "환경 값은 설치, 업그레이드, MCP를 켤 때 저장되며 `JAVA_HOME` 등을 바꾸면 다시 적용해야 한다"는 문장

### 단계

- [x] **1. 테스트 먼저:** 11개 이름이 그대로 통과하는 검사를 추가합니다. 기존 제외 검사에 `JAVA_TOOL_OPTIONS`, `GRADLE_OPTS`, `MAVEN_OPTS`, `CARGO_REGISTRY_TOKEN`을 더합니다.
- [x] **2. RED 확인:** `node --test tests/node/mcp-env.test.mjs`. 추가한 이름이 빠진다는 이유로 실패해야 합니다.
- [x] **3. 구현과 생성:** 소스를 고치고 `node scripts/build-mcp.mjs`를 실행합니다. 생성물은 직접 고치지 않습니다.
- [x] **4. GREEN 확인:** 2단계 명령이 통과합니다.
- [x] **5. 문서와 생성물:** 문서를 고치고 `node scripts/update-manifest.mjs`를 실행합니다.

**필수 검사 (task Tester)**

| 검사 | 이유 |
|---|---|
| `mcp-env` | AC12 |
| `mcp-build` | 소스와 생성물 일치 |
| `lib/mcp/config.mjs`를 쓰는 그 밖의 `mcp-*` 테스트 | 설정 저장과 서버 시작. Tester가 import를 추적해 확정 |
| `manifest`, `node scripts/update-manifest.mjs --check` | 생성물 |
| 원문 대조 | 이름 11개가 설계와 같고 비밀이나 옵션 변수가 없음 |

실제 `~/.arc/mcp`와 실행 중인 MCP 서버는 건드리지 않습니다.

**커밋:** `fix(mcp): bridge에 개발 도구 경로 환경 변수 전달` (위 파일만)

## 최종 검증

T1~T4를 모두 수락하고 커밋한 뒤, 새 Tester 하나를 `mode: final`, `finalScope: initial`로 배정합니다. **Orchestrator는 final-mode Tester를 배정하기 전에 전체 회귀 실행 여부를 사용자에게 묻습니다.** 이 plan은 그 결과를 완료 기준으로 쓰지 않습니다.

### 결합 테스트

| 테스트 | 출처 |
|---|---|
| `tui-app`, `tui-mcp`, `tui-app-pty` | T1 |
| `tui-setup`, `tui-custom-preset`, `tui-action-rows`, `tui-terminal` (T1 Tester가 확인한 것) | T1 |
| `rule-pins`, `composite-instructions`, `instruction-layout`, `instruction-language`, `package-references`, `test-scope-contract`, `installed-layout-golden` | T2, T3 |
| `run-mode-contract`, `skill-sources`, `role-policy` | T2 |
| `manifest` | T1, T2, T3, T4 |
| `mcp-env`, `mcp-build`와 T4 Tester가 확정한 `mcp-*` 테스트 | T4 |
| `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py` | T2, T3 |

Node 파일은 `node --test` 명령 하나로, Python 파일은 별도 명령으로 실행합니다.

### 계약 테스트와 검사 스크립트

- 계약 테스트: 위 목록의 지침·생성물 테스트에 `plan-level-records-contract`, `role-dispatch-policy`를 더합니다.
- 검사 스크립트: `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`(차이 없음)

### 다시 확인할 파일

뒤 작업이 앞 작업의 파일을 바꿉니다. Orchestrator가 실제 커밋으로 목록을 확정합니다.

- T1 이후: `MANIFEST.sha256`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- T3 이후: `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `MANIFEST.sha256`
- T2 이후: `coordination-common.md`, `rule-pins.json`, `composite-instructions.test.mjs`, golden, `MANIFEST.sha256`

### 트리거 잠정 판단

| 트리거 | 판단 | 대체 검사 |
|---|---|---|
| (1) 공유 모듈 | 해당. `menu()`는 여러 화면이, 공통 지침은 네 플랫폼이 사용 | `lib/tui/interface.mjs`의 역방향 의존성을 추적해 결합 목록에 없는 TUI 테스트를 추가(후보: `tui-render`, `tui-terminal-pty`, `tui-package-consumer`). 지침은 원본을 설치·렌더링하는 테스트를 추적(후보: `gemini-install`, `grok-install`, `global-config`, `package`, `plan`, `upgrade-harness`) |
| (2) 외부 변경 통합 | 현재 없음 | 기준 이후 통합이 생기면 다시 판단 |
| (3) 의존성·런타임·설정 | 해당. MCP 서버 설정에 저장되는 변수가 늘어남 | `mcp-*` 테스트 |
| (4) 공개 인터페이스 | 해당 없음. 선택 옵션 추가뿐이고 제거나 이름 변경이 없음 | 없음 |

추적 결과에 `role-bridge-run.test.mjs`나 `role-routing-dispatch.test.mjs`가 들어오면 `--test-concurrency=1`로 따로 실행합니다.

### 최종 동작 확인

| 기준 | 방법 | 증거 |
|---|---|---|
| AC1~AC3 | `expect`로 PTY에서 `runMcpScreen`을 실행합니다. 실행 스크립트는 scratch에 두고 가짜 상태와 API를 주입합니다. 키 입력과 마우스 클릭, 높이 24행과 9행을 확인합니다. 실제 `~/.arc/mcp`와 서비스는 건드리지 않습니다 | 화면 출력 로그, API 호출 기록 |
| AC6, AC7 | 다시 실행하지 않습니다. 런타임이 바뀌지 않으므로 P1 증거를 인용합니다 | P1의 dispatch ID, 로그, 스크린샷 |
| AC12 | `mcp-env` 테스트로 확인합니다. 설치된 서버로 하는 확인은 재설치 뒤에 합니다 | 테스트 로그 |
| AC5, AC8~AC11 | 없음. 지침 문구라서 실행해 볼 표면이 없습니다 | 테스트와 원문 대조 |

PTY 확인에는 기본 loopback 외의 접근이 필요하지 않습니다. 샌드박스가 PTY를 막으면 미검증으로 보고하고 사용자가 처리 방법을 정합니다.

### 최종 Reviewer

final-mode Tester가 끝나면 Reviewer가 `6fc49c1e..HEAD` 전체를 한 번 검토합니다. 중점은 세 가지입니다.
- 새 규칙과 기존 gate, 역할 권한의 모순
- AC10의 의미 유지
- `menu()`를 쓰는 다른 화면의 동작 유지

Reviewer 지적은 Implementer → Reviewer로 반복하고, 해결 뒤 후속 커밋 하나로 남깁니다.

## 완료 뒤에도 남는 미검증

- 새 지침을 실제 세션이 따르는지. 재설치와 사용자 승인이 필요합니다.
- MCP로 시작한 bridge Tester의 `./gradlew`. 이 브랜치를 재설치한 뒤 확인합니다.
- Claude bridge의 도구별 접속과 `allowedPaths` 쓰기, 명령 승인 거부가 일정하지 않은 원인
- P1에서 측정하지 않은 도구와 버전(.NET, Bundler, Deno, Poetry 등)의 도메인 접속
- `agent-browser` 명령마다 `--cdp`가 꼭 필요한지

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P-1 | R4(T2)와 R2·R3(T3)을 나눠 직렬로 진행 | 기준이 다르고, P1 결과가 T3에만 영향 |
| P-2 | P1은 T3의 시작 조건 | 저장소 변경과 커밋이 없음 |
| P-3 | 옵션 이름은 `rowsAfterInfo`, `Back` 포함 개수 | 기존 `infoAfterRows`와 짝이 맞음 |
| P-4 | 안내 첫 행은 높이 계산의 여유 행 사용 | AC3과 변경 없음 안내를 함께 만족 |
| P-5 | (d)의 UI 문장은 기존 문장을 넓혀 작성 | 설계가 내용만 정하고 원문을 주지 않음 |
| P-6 | `composite-instructions.test.mjs`도 변경 | 설계 6절 표에는 없지만 loopback 문장을 직접 검사하고, 새 gate 위치를 고정할 곳 |

## 개정 이력

| 버전 | 날짜 | 내용 | 승인 |
|---|---|---|---|
| v1 | 2026-12-15 | 첫 초안과 Orchestrator 검토 반영(pin 처리 확정, P1의 `HOME` 확인 추가) | 대기 |
| v2 | 2026-12-15 | 사용자 질문에 따라 P1을 도구별 접속, Gradle 파일 생성, Vite로 확대 | 대기 |
| v3 | 2026-12-15 | 사용자 질문에 따라 P1을 도구 이름이 아니라 통신 방식, 쓰기 위치, 브라우저 사용 방식 기준으로 재구성 | 대기 |
| v4 | 2026-12-15 | 사용자 요청에 따라 Claude bridge Tester 확인(P1-f) 추가 | 사용자 승인 |
| v5 | 2026-12-15 | P1 결과 반영: T3 문구와 pin 보강(RP-1046~RP-1051), T4(MCP 서버의 개발 도구 경로 전달) 추가 | 사용자 승인 |
