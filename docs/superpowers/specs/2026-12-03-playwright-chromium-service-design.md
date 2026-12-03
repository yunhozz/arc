# Playwright chromium 호스트 서비스 개방 설계 (짧은 설계, L5 Planned)

## 1. 의도
bridge Tester가 Playwright 프로토콜로 Chromium UI를 검증할 수 있게 한다. 현재 `service.browser-playwright-chromium`은 호스트 전역 Playwright가 없어 격리 측정(MI-B)을 하지 못해 `held`이고, launcher와 샌드박스 프로필은 방어용 throw로만 남아 있다(`docs/superpowers/specs/2026-11-24-bridge-sandbox-tool-access-design.md:316,530`, `lib/runtime/host-service.mjs:65,98-99`, `lib/runtime/tool-access.mjs:103-106`). 사용자가 전역 설치를 chromium 범위로 허용했으므로 이전 Q1 결정("설치 안 함")은 대체된다.

기존 `browser-cdp` + `connectOverCDP` 경로가 있으나, 사용자는 Playwright 전용 프로토콜(`connect`)과 번들 Chromium을 쓰는 전용 서비스를 명시적으로 선택했다(2026-12-03).

## 2. 목표 / 비목표 / 반목표
- 목표
  - 전역 Playwright와 chromium 번들 설치 절차를 정하고 버전을 고정한다.
  - chromium MI-B 측정 절차와 통과 기준을 정하고 실행한다.
  - chromium launcher와 샌드박스 프로필을 구현한다.
  - Claude/Codex의 chromium gate를 갱신하고, 복제본·생성물·문서를 맞춘다.
- 비목표
  - `network.full`은 `held`로 유지한다(정책 D-d, 같은 spec `:95,397`).
  - firefox와 webkit은 `held`로 유지하고 조건 문구만 고친다.
  - Gemini(`held`)와 Grok(`unmeasured`)의 Tester 경로는 건드리지 않는다(`tool-access.mjs:203-204`).
  - ARC가 Playwright를 자동 설치하거나 설치를 TUI/Status에 노출하지 않는다.
  - Linux 지원은 하지 않는다. `sandbox-exec`는 macOS 전용이며 Linux에서는 preflight가 보류한다.
- 반목표
  - 저장소 코드나 worktree `node_modules`를 호스트 서비스에서 실행하지 않는다(같은 spec `:273`).
  - 외부 네트워크 차단을 proxy 인자에만 맡기지 않는다(R-1 측정에서 proxy 우회 확인, 같은 spec `:304`).

## 3. 제약
- 호스트 전용 작업(전역 설치, 측정)은 M7 범위로 Orchestrator가 수행한다(`docs/harness-operation-ko.md:393`).
- 서비스 수명, 종료 순서, 정리 경고 규칙은 spec 4.6 공통 규칙(`:271-286`)을 따른다.
- 이 작업의 Gemini/Grok 호출은 0회다. live 확인은 Claude와 Codex 할당량을 쓴다.

## 4. 접근안
| 안 | 내용 | 장단점 | 결정 |
|---|---|---|---|
| A. ARC 소유 launcher + 전역 Playwright `launchServer` | `sandbox-exec`로 node launcher를 실행하고, launcher가 전역 `playwright`의 `chromium.launchServer`를 호출한다(승인된 spec 4.6 `:310-315`) | 전용 프로토콜·번들 Chromium. 전역 설치·버전 일치·격리 측정 필요 | **채택 (사용자 선택)** |
| C. `browser-cdp` + `connectOverCDP` 문서화 | 코드 변경 없이 기존 conditional 서비스 사용 | 버전 무관·저위험. 기능 충실도 낮고 시스템 Chrome에 묶임 | 기각 (사용자 선택) |
| 저장소의 Playwright를 호스트에서 실행 | — | 저장소 코드 실행 금지 원칙 위반 | 기각 |

## 5. 구현 방식

### 5.1 전역 설치와 버전 고정 (호스트, Orchestrator)
1. `npm install --global playwright@<X.Y.Z>`: 측정 시점 안정판의 정확한 버전을 고정한다. `playwright-core`가 아니라 `playwright`를 쓴다.
2. 전역 바이너리로 `playwright install chromium`을 실행한다. 번들 위치는 기본값(macOS `~/Library/Caches/ms-playwright/`)을 쓴다.
3. 버전, Node 버전, 번들 경로를 측정 기록과 gate 주석에 남긴다(주석 형식은 `tool-access.mjs:101-103`과 같다).
4. preflight가 `resolveGlobalPlaywright().version`(`host-service.mjs:18-32`)이 측정 버전과 major.minor가 같은지 확인하고, 다르면 `permission_scope_unverified`로 보류한다(사용자 결정, 2026-12-03).

### 5.2 MI-B 측정 (호스트, Implementer 배정 전)
- 프로필 형식: SX7/`chrome.sb` 형식을 기반으로, 거부 로그(`log stream`)를 보며 허용 범위를 최소화한다. 시작 프로필:
  - `(allow default)`
  - 홈 `file-read*`/`file-write*` 거부
  - 다음 경로의 realpath만 읽기 허용: chromium 번들 리비전 디렉터리(headless shell 포함), 전역 `playwright` 패키지 루트, `process.execPath`가 있는 Node 설치 디렉터리(홈 아래인 경우)
  - 서비스 디렉터리 읽기·쓰기 허용
  - `(deny network-outbound)` + `(allow network-outbound (remote ip "localhost:*"))`
- launchServer 옵션: `{host:'127.0.0.1', port:0, headless:true, chromiumSandbox:false, proxy:{server:'127.0.0.1:9', bypass:'127.0.0.1,localhost'}}`. proxy는 1차 방어일 뿐이고 차단은 프로필이 맡는다.
- 통과 기준 (같은 형식으로 3회 반복, 모두 통과):
  1. 프로젝트와 같은 버전의 클라이언트로 `chromium.connect(wsEndpoint)` 성공.
  2. localhost 페이지 로드와 스크린샷 성공.
  3. 외부 네트워크 차단: 기본 context와 `newContext({proxy:{server:'direct://'}})` context 모두에서 example.com 실패(R-1 대응).
  4. 홈 비밀 차단: `file://<홈 파일>`과 `~/Library` 아래 파일 실패. `/etc/hosts` 읽힘 여부는 기록만 한다.
  5. 정리: stop 이후 launcher와 브라우저 프로세스 0개.
- 실패 처리
  - 기준 1~3 또는 5 실패 시 no-change로 종료하고 chromium은 `held`로 유지한다(기존 spec `:442`).
  - 기준 4가 홈 아래 경로 읽기 허용 없이는 통과하지 못하면 D-f(`:76`)에 따라 최소 읽기 허용을 유지하고 gate 조건 문구에 위험으로 적는다.

### 5.3 launcher와 프로필 구현 (`lib/runtime/host-service.mjs`)
- `renderSandboxProfile({kind:'playwright', browser:'chromium', userHome, dataDir, bundleDirs})`: MI-B 확정 형식. 경로는 모두 realpath이고 기존 `profilePath` 검증(`:56-62`)을 재사용한다. firefox와 webkit은 계속 throw한다.
- `startHostService`의 playwright·chromium 분기(기존 계획 `docs/superpowers/plans/2026-11-24-bridge-sandbox-tool-access.md:779-784`):
  - 명령: `sandbox-exec -f <dir>/chromium.sb <process.execPath> <dir>/launch.mjs <root> <name> chromium <dir>`. `launch.mjs`는 `host-service.mjs`의 `PLAYWRIGHT_LAUNCHER_SOURCE` 원문(node 내장 모듈만 import)을 서비스 디렉터리에 0600으로 쓴 파일이다. 설치본 `host-service.mjs`는 홈 아래 runtime 디렉터리에 있고 상대 경로 모듈을 import하므로, 홈 읽기를 거부하는 프로필 안에서는 main 모드로 실행할 수 없다(2026-12-03 개정).
  - 자식은 `detached:true`, cwd는 hostDir. stdout 첫 줄 JSON `{"wsEndpoint","version"}`을 `timeoutMs` 안에 읽는다.
  - 실패·시간 초과 시 그룹 종료 후 `execution_failed`. stop은 CDP와 같은 순서(`:104-126`).
- launcher(`launch.mjs`): `createRequire(<root>/<name>/package.json)(name).chromium.launchServer(...)`. node 내장 모듈과 전역 루트 외에는 import하지 않는다.
- `hostServicePreflight`의 playwright 분기: 전역 Playwright, `SANDBOX_EXEC`, chromium 번들 실행 파일 존재와 버전(5.1-4)을 확인한다.
- endpoint 형식은 spec `:313`을 따른다.

### 5.4 gate·조건 갱신 (`lib/runtime/tool-access.mjs`)
- MI-B 통과 시 `service.browser-playwright-chromium`을 Claude/Codex에서 `'conditional'`로 바꾼다. 주석: `// Playwright <X.Y.Z> / Chromium <rev>, 2026-12-xx, MI-B`. 조건 문구에 포함:
  - 홈 읽기 거부(또는 D-f 예외)
  - 홈 밖 파일은 `file://`로 읽힘
  - 브라우저가 호스트의 모든 loopback 포트에 접근 가능
  - wsEndpoint는 GUID 경로지만 인증 없음
  - client와 server 버전 일치 필요(불일치 시 preflight 보류)
- firefox와 webkit의 조건 문구는 `'not measured (chromium only scope)'` 형태로 바꾸고 값은 `held` 유지.
- `network.full`, Gemini, Grok 값은 바꾸지 않는다.

### 5.5 F4 후속 수정 (개정 v2, 2026-12-03)
최종 Reviewer(F4) 발견 사항 4건을 고친다. 아래 항목은 5.1-4, 5.2의 Node 디렉터리 허용, 5.3, 5.4의 해당 문구보다 우선한다.
- R2-1 Node 허용 축소(발견 1·4): `startHostService`는 Node 설치 디렉터리 전체(`dirname(dirname(execPath))`) 대신 `realpath(process.execPath)` 파일 하나만 허용한다. 홈 아래일 때만 추가하고, 홈 비교는 realpath끼리 한다. `renderSandboxProfile`은 `readFiles`(파일 목록)를 받아 `(allow file-read* (literal "<file>"))`로 렌더링하고, 홈 아래 상위 디렉터리 metadata literal을 이 파일에도 적용한다.
  - 측정(Orchestrator 호스트, 2026-12-03, 같은 형식 3회): 시작, 같은 버전 클라이언트 connect, localhost 페이지 로드 성공. 전역 npm의 다른 패키지(`lib/node_modules/npm/package.json`), Node `include` 파일, `~/.zshrc` 읽기는 `ERR_FILE_NOT_FOUND`로 거부. `/etc/hosts`는 읽힘(기록만). 종료 뒤 잔여 프로세스 0개.
- R2-2 버전 형식(발견 3): `playwrightVersionMatches`는 `^(\d+)\.(\d+)\.(\d+)$` 형식만 받고 major.minor를 비교한다. 접미사가 있으면 preflight 보류.
- R2-3 조건·문서 문구(발견 2): preflight는 서버(전역 Playwright)만 검사한다. 버전 항목은 "서버는 측정 major.minor와 같아야 함(다르면 preflight 보류), 클라이언트도 같은 major.minor를 써야 함(다르면 connect 실패)"으로 고친다. D-f 항목은 R2-1에 맞춰 "허용 경로의 홈 아래 상위 디렉터리 metadata 읽기"만 남긴다. 운영 문서는 "macOS 전용"을 "macOS(Apple Silicon) 전용"으로 고치고(실행 파일 경로가 `mac-arm64`), `:466`의 빈 줄을 없앤다.
- R2-4 번들 위치 고정(Reviewer 질문): Playwright launcher 자식 env에서 `PLAYWRIGHT_BROWSERS_PATH`를 지워, preflight가 확인한 기본 번들 위치만 쓰게 한다(J2와 일관).
- AC11: R2-1~R2-4가 단위 테스트(literal 렌더링, start 수준 execPath 분기, 접미사 거부, env 제거, 조건 문구)로 확인되고, 호스트 `role-bridge-run.test.mjs` 기준선 유지, Reviewer 재확인, 설치본 갱신 뒤 Codex live 재확인을 통과한다.

## 6. 파일·계약 변경
| 파일 | 변경 |
|---|---|
| `lib/runtime/host-service.mjs` | 변경 (5.3) |
| `shared/skill/runtime/host-service.mjs` | 재생성 (같은 바이트 복제본) |
| `lib/runtime/tool-access.mjs` | 변경 (5.4) |
| `shared/skill/runtime/tool-access.mjs` | 재생성 (복제본) |
| `lib/runtime/role-supervisor.mjs` | 변경 없음 예상(서비스 시작·종료·기록이 일반형, `:506-734`). MI-B 기준 5에서 브라우저가 별도 그룹으로 확인되어 회수 범위를 넓혀야 하면 범위 변경으로 보고 |
| `lib/runtime/role-bridge-args.mjs` | 변경 없음 (hostDir `"read"` 항목 존재, spec `:281`) |
| `lib/runtime/role-dispatch-policy.mjs` | 변경 없음 (GG/GK gate는 범위 밖) |
| `shared/skill/references/coordination-common.md:201` | 문장 변경: chromium conditional, 나머지 held/unmeasured. 생성되는 플랫폼별 사본 포함 |
| `tests/node/fixtures/rule-pins.json:10997` | 위 문장 고정값 변경 |
| `tests/node/host-service.test.mjs` | 테스트 추가·변경 |
| `tests/node/tool-access.test.mjs:209-211` | 단언 변경 |
| `tests/node/role-routing-dispatch.test.mjs:1182` | 기대값 확인 후 변경 |
| `tests/node/role-bridge-run.test.mjs` | 호스트 전용 테스트 확인 |
| `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, runtime `baselineHash` | 재생성 (기존 절차, plan `:817-819`) |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 (C4 `:364`, M6 `:392`, gate 표 `:453-455`) |
| `README*.md`, `package.json` | 변경 없음 |
| 공개 계약 (서비스 ID, `toolAccess` 요청, endpoint 형식) | 변경 없음 (이미 정의됨) |

## 7. 테스트 전략
- 단위 테스트(샌드박스 안)
  - fake spawn 주입으로 시작, endpoint 파싱, 시간 초과·실패 시 `execution_failed`와 그룹 종료, stop 경고.
  - chromium 프로필 렌더링(형식, realpath, 위험 경로 거부)과 firefox/webkit throw.
  - preflight 보류: Playwright 없음, 번들 없음, `sandbox-exec` 없음, 버전 불일치.
  - gate·조건 값, 복제본 동일 바이트, rule-pins.
  - launcher가 전역 루트 밖을 import하지 않는지 정적 확인.
- 호스트 측정: MI-B(5.2), Orchestrator 수행.
- live(기존 AC9 방식, spec `:555`): Claude와 Codex에서 Tester bridge 디스패치 1회씩. `browser-playwright-chromium`으로 localhost 페이지 로드·스크린샷을 `evidence/`에 남기고 `cleanup:"ok"`와 잔여 프로세스 0개 확인.
- 회귀: 기존 기준 실패 목록 밖 `npm test` 신규 실패 0건.

## 8. 위험
| 위험 | 대응 |
|---|---|
| client·server 버전 불일치 | 설치 버전 고정, preflight 보류, endpoint에 version 표시 |
| `file://`로 홈 밖 파일 읽힘 | CDP와 같은 한계로 조건 문구·문서에 기록 |
| loopback 포트 제한 없음(다른 로컬 서비스·동시 디스패치 CDP 포트 접근 가능) | 조건 문구·문서에 기록, 접근 주체 제한은 후속 작업 |
| wsEndpoint 인증 없음 | GUID 경로, `services.json`은 scratch 안 0600 파일임을 기록 |
| 브라우저가 별도 프로세스 그룹으로 실행될 가능성(가설) | MI-B 기준 5로 확인. 정리 실패 시 no-change 또는 범위 변경 보고 |
| 홈 아래 번들·Node·전역 루트 읽기 허용 | 리비전 디렉터리 단위로 최소화, 넓히면 D-f에 따라 문서화 |
| macOS 전용 | Linux에서는 preflight 보류 |

## 9. 수용 기준
- AC1: MI-B chromium이 기준 1~5를 3회 반복 통과하고 기록이 남는다. 실패 시 AC10.
- AC2: gate 값이 5.4대로 바뀐다. Claude/Codex chromium만 `conditional`, firefox/webkit·`network.full`·Gemini·Grok은 그대로.
- AC3: 프로필 렌더링이 MI-B 확정 형식과 일치하고, 위험 경로를 거부하며, firefox/webkit은 throw한다.
- AC4: 시작, endpoint, 실패 시 `execution_failed`, stop `ok`/`warning`이 단위 테스트로 확인된다.
- AC5: 저장소 코드·worktree `node_modules`를 import·실행하지 않는다(정적 테스트, cwd=hostDir).
- AC6: preflight 보류 사례(버전 불일치 포함)가 확인된다.
- AC7: 복제본 동일 바이트, MANIFEST·golden·`baselineHash` 갱신, 신규 테스트 실패 0건.
- AC8: 문서(`docs/harness-operation*.md`, `coordination-common.md:201`, rule-pins)가 새 상태와 일치한다.
- AC9: Claude와 Codex live Tester 디스패치 1회씩 통과(스크린샷 증거, 정리 ok, 잔여 프로세스 0개).
- AC10: MI-B 실패 시 코드·gate 변경 없이 측정 기록만 남기고 종료하며 chromium은 `held` 유지.

## 10. 결정 기록
- 사용자 결정(2026-12-03): 분리 진행(B), chromium만, 전역 설치 허용(이전 Q1 대체), 전용 서비스(A) 채택, 버전 불일치 시 preflight 보류, `network.full` 유지, Gemini/Grok 제외.
- 사용자 결정(2026-12-03, 개정 v2): 최종 Reviewer 발견 4건을 모두 후속 수정한다(5.5).
- 기존 승인 재사용: MI-B 실패 시 `held` 유지(spec `:442`, plan `:754`).
- 작성자 판단:
  - J1: gate 값은 `pass`가 아니라 `conditional`(`file://`·loopback 한계, CDP와 일관).
  - J2: 번들 기본 경로 사용, 리비전 디렉터리만 읽기 허용. `PLAYWRIGHT_BROWSERS_PATH` 같은 새 설정 표면은 만들지 않음.
  - J3: 번들 실행 파일 경로 조회 방식은 MI-B에서 정함.
  - J4: live 확인은 Claude와 Codex 1회씩.
  - J5: launcher는 `host-service.mjs`에 원문 상수로 두고 실행 시 서비스 디렉터리의 `launch.mjs`로 써서 실행한다(main 모드 아님, 프로필 허용 범위 확대 없음, 2026-12-03 개정).
  - J6: 설치 자동화·TUI 노출 없음.

## 11. 미결
- 없음. 승인 후 새 Planner가 plan을 작성하고, 설계와 plan을 함께 커밋한다.
