# Playwright chromium 호스트 서비스 개방 구현 계획

> **에이전트 작업자용:** 필수 하위 스킬: superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans. 단계는 체크박스(`- [ ]`)로 추적한다.

**목표:** bridge Tester가 Playwright 전용 프로토콜(`connect`)로 샌드박스 격리된 번들 Chromium을 쓸 수 있도록 `service.browser-playwright-chromium`을 Claude/Codex에서 `conditional`로 연다.

**구조:** Orchestrator가 호스트에 전역 `playwright@<X.Y.Z>`와 chromium 번들을 설치하고 MI-B를 3회 측정한다. 통과하면 Implementer가 `host-service.mjs`에 chromium 프로필, launcher, preflight 버전·번들 검사를 TDD로 넣는다. 이어서 `tool-access.mjs` gate·조건, 공통 문서, rule-pins, 운영 문서를 맞춘다. 실패하면 AC10에 따라 기록만 남기고 끝낸다.

**기술 스택:** Node ESM, `node:test`, macOS `sandbox-exec`, 전역 Playwright `chromium.launchServer`

**Spec:** `docs/superpowers/specs/2026-12-03-playwright-chromium-service-design.md` (최초 승인 2026-12-03 sha256 `6b7d5804b09fd2410b30d71b9c96047f734b3a20f361b4edd70ca74eb399d1b8`; 5.3·J5 launcher 개정본 sha256 `9b549d4f319f61ba3fef73417777aa4164a6cf83950b914baa95202403a60a4e`, plan과 함께 승인 요청). 상위 spec은 `docs/superpowers/specs/2026-11-24-bridge-sandbox-tool-access-design.md` 4.6이다.

**난이도:** Planned (L5)

## 전역 제약
- runtime은 `lib/runtime/`만 편집한다. `shared/skill/runtime/`은 `node scripts/update-runtime-assets.mjs`로 생성한다. MANIFEST는 `node scripts/update-manifest.mjs`로 갱신한다. 설치본(`~/.claude`, `~/.codex`)은 편집하지 않는다.
- runtime 바이트를 바꾸는 task는 같은 task 안에서 `tests/node/runtime-versions.test.mjs`의 `baselineHash`만 갱신한다. 새 runtime 모듈은 추가하지 않으므로 인벤토리 세 곳은 바꾸지 않는다.
- 플랫폼 분기 금지: `host-service.mjs`와 `tool-access.mjs`에 `'codex'`·`'claude'`·`'grok'`·`'gemini'` 문자열 비교를 두지 않는다.
- 저장소 코드와 worktree `node_modules`는 호스트 서비스에서 import하거나 실행하지 않는다. launcher의 cwd는 hostDir이다.
- 외부 차단은 sandbox 프로필이 맡는다. proxy 인자는 1차 방어일 뿐이다.
- `network.full`, firefox, webkit, Gemini(`held`), Grok(`unmeasured`)의 값은 바꾸지 않는다. Gemini/Grok 호출은 0회다.
- macOS 전용이다. `sandbox-exec`가 없으면 preflight가 보류한다.
- 테스트는 `os.tmpdir()` 아래 임시 경로와 주입된 io만 쓴다. `node --test` 옵션은 파일 경로 앞에 둔다.
- top-level task 1개 = focused commit 1개다. Orchestrator가 수용한 뒤 커밋한다. 커밋 메시지는 `type(scope): 한국어 설명` 형식이다. bridge가 실행되는 동안에는 커밋과 ref 이동을 하지 않는다.
- 호스트 전용 실행(전역 설치, MI-B, `role-bridge-run.test.mjs`, 전체 `npm test`, live)은 Orchestrator가 맡는다. Implementer와 Tester는 sandbox에서 focused 테스트만 돌린다.
- 테스트 판정은 H0 기준선(`B0-host`) 대비 새 실패 0건이다.

## 확인할 약한 근거
| ID | 항목 | 확인 위치 | 판정 규칙 |
|---|---|---|---|
| W1 | 버전 거부 규칙 | T1 테스트로 고정 | `^(\d+)\.(\d+)\.\d+` 형식의 major.minor가 `PLAYWRIGHT_MEASURED_VERSION`과 같으면 통과. 형식이 다르거나 major.minor가 다르면 `permission_scope_unverified`. `playwright-core`만 설치된 경우도 같은 규칙으로 허용(P-J4) |
| W2 | 브라우저 프로세스 그룹 | H1 단계 4 | 측정마다 `ps -o pid,pgid,ppid,command`로 launcher와 브라우저 pgid를 기록. 브라우저가 그룹 종료로 회수되지 않으면(기준 5 실패) AC10으로 끝내거나 범위 변경을 보고하고 멈춤. `role-supervisor.mjs`는 고치지 않음 |
| W3 | headless shell 번들 | H0 단계 3, H1 단계 4 | `ls ~/Library/Caches/ms-playwright`로 `chromium-<rev>`와 `chromium_headless_shell-<rev>` 확인. `headless:true`로 실제 실행된 실행 파일을 `ps`로 확인. 실제 쓴 번들만 `PLAYWRIGHT_CHROMIUM_BUNDLES`와 preflight 실행 파일에 넣음(J3) |
| W4 | coordination 사본과 `role-routing-dispatch.test` 기대값 | Planner 확인 | 저장소 안 사본은 `shared/skill/references/coordination-common.md:201` 하나. 플랫폼별 사본은 `installed-layout-golden.json` 해시로 반영. `role-routing-dispatch.test.mjs:1200-1203`은 gate 개방 뒤 probe 횟수가 2가 되므로 T2에서 고침 |

---

### H0 (Orchestrator, 호스트): 기준선, 전역 설치, 버전 고정
**선행:** 설계·plan 승인. bridge 실행 없음.
- [x] 1. `npm test`를 실행해 기준 실패 목록 `B0-host`와 `role-bridge-run.test.mjs` 결과를 기록한다.
- [x] 2. `npm install --global playwright@<X.Y.Z>`(측정 시점 안정판의 정확한 버전, `playwright-core` 아님)를 실행하고 `$(npm root -g)/playwright/package.json`의 version을 확인한다.
- [x] 3. 전역 바이너리로 `playwright install chromium`을 실행한다(기본 경로). `ls ~/Library/Caches/ms-playwright`로 리비전 디렉터리를 기록한다(W3).
- [x] 4. 기록: Playwright 버전, `node --version`, `process.execPath`와 그 설치 디렉터리가 홈 아래인지, `npm root -g` realpath, 번들 디렉터리 realpath. 이 값은 H1과 T1·T2 brief에 넣는다.

**수용 기준:** 위 값이 모두 기록되어 있다. 설치 실패 시 멈추고 사용자에게 보고한다(재시도·대체 설치 없음).

### H1 (Orchestrator, 호스트): MI-B 측정 3회 (AC1, AC10 분기)
**선행:** H0. 측정 스크립트는 scratchpad에 두고 저장소에는 두지 않는다.
- [x] 1. 측정용 launcher를 만든다. `node:module`·`node:path`·`node:fs`만 import하고 인자는 `<root> <name> chromium <dir>`이다. `createRequire(path.join(root,name,'package.json'))(name).chromium.launchServer({host:'127.0.0.1', port:0, headless:true, chromiumSandbox:false, proxy:{server:'127.0.0.1:9', bypass:'127.0.0.1,localhost'}})`를 호출하고 stdout 첫 줄에 `{"wsEndpoint","version"}`를 쓴다. SIGTERM 수신 시 `server.close()` 후 종료한다. 이 원문이 T1의 `PLAYWRIGHT_LAUNCHER_SOURCE` 기준본이다.
- [x] 2. 설계 5.2 시작 프로필로 `sandbox-exec -f <dir>/chromium.sb <execPath> <dir>/launch.mjs ...`를 `detached`, cwd=hostDir로 실행한다. `log stream`으로 거부 로그를 보며 허용을 최소화한다.
- [x] 3. 같은 형식으로 3회 반복하고 기준 1~5를 판정한다.
  1. 같은 버전의 전역 클라이언트로 `chromium.connect(wsEndpoint)`
  2. localhost 페이지와 스크린샷
  3. 기본 context와 `newContext({proxy:{server:'direct://'}})` 모두에서 example.com 실패
  4. `file://<홈 파일>`과 `~/Library` 아래 파일 실패(`/etc/hosts`는 기록만)
  5. stop(그룹 SIGTERM → `CANCEL_GRACE_MS` → SIGKILL) 뒤 launcher와 브라우저 프로세스 0개
- [x] 4. 확인 기록(W2, W3): 회차별 pgid 관계, 실제 실행 파일 경로, 시작 소요 시간(`probeTimeoutMs` 초과 시 범위 변경 보고), env 재정의 필요 여부(예: TMPDIR), 최종 프로필 전문, 추가한 홈 아래 허용(D-f).
- [x] 5. 분기
  - **통과:** T1·T2 brief에 최종 프로필 전문, launch 옵션, `X.Y.Z`, Chromium rev, 번들 디렉터리 이름, 실행 파일 상대 경로(J3), launcher 원문, D-f 추가 허용 목록을 넣는다.
  - **기준 4가 홈 아래 추가 허용 없이는 실패:** 최소 허용을 유지하고 계속한다. 허용 목록을 T2 조건 문구에 넣는다(D-f).
  - **기준 1~3 또는 5 실패:** AC10. T1~T3과 이후 단계를 취소하고, 측정 기록을 이 plan의 `## MI-B 측정 기록` 절에 추가한 뒤 설계와 plan만 커밋한다. chromium은 `held`로 남는다.
  - **기준 5가 별도 프로세스 그룹 때문에 실패:** 위와 같이 AC10으로 끝내거나, 회수 범위 확장을 범위 변경으로 사용자에게 보고하고 멈춘다(`role-supervisor.mjs` 변경은 미승인).

**수용 기준:** AC1(3회 모두 통과, 기록 남음) 또는 AC10 종료.

---

### T1 (Implementer, TDD): chromium launcher·프로필·preflight (AC3, AC4, AC5, AC6, AC7 일부)
**선행:** H1 통과와 brief 값.

**allowedPaths:**
- `lib/runtime/host-service.mjs`
- `shared/skill/runtime/host-service.mjs`(생성)
- `tests/node/host-service.test.mjs`
- `tests/node/role-bridge-run.test.mjs`(`serviceDispatch` fixture `:990-1010`과 `later host service start failure…` 테스트 `:1255-1268`만, R1)
- `lib/runtime/tool-access.mjs`(`checkHostServices` wiring만, R1)
- `shared/skill/runtime/tool-access.mjs`(생성, R1)
- `tests/node/tool-access.test.mjs`(userHome wiring 테스트 추가만, R1)
- `tests/node/runtime-versions.test.mjs`(`baselineHash`만)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`

**인터페이스 (`host-service.mjs`):**
- `PLAYWRIGHT_MEASURED_VERSION = '<X.Y.Z>'`
- `PLAYWRIGHT_BROWSERS_DIR = 'Library/Caches/ms-playwright'` (userHome 기준 상대 경로, J2)
- `PLAYWRIGHT_CHROMIUM_BUNDLES = Object.freeze([...H1 확정 리비전 디렉터리 이름])`
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE = '<bundle>/<상대 경로>'` (J3)
- `PLAYWRIGHT_LAUNCHER_SOURCE: string` (H1 단계 1 원문)
- `playwrightVersionMatches(version: string) -> boolean` (W1)
- `hostServicePreflight({services, userHome, io}) -> Promise<string|null>`. playwright 분기는 모두 만족해야 통과한다: browser가 `'chromium'`; `SANDBOX_EXEC`가 X_OK; `resolveGlobalPlaywright` 결과가 non-null이고 버전 일치; userHome이 절대 경로; `path.join(userHome, PLAYWRIGHT_BROWSERS_DIR, PLAYWRIGHT_CHROMIUM_EXECUTABLE)`이 X_OK. 하나라도 아니면 `'permission_scope_unverified'`. 주입은 `io.access ?? fsp.access`, `io.resolveGlobalPlaywright`.
- `renderSandboxProfile({kind, browser, userHome, dataDir, bundleDirs}) -> string`: playwright·chromium이면 H1 확정 전문, 모든 경로는 `profilePath`를 거친다. `bundleDirs`가 빈 배열이면 throw. firefox/webkit은 기존 메시지 `'playwright sandbox profile unmeasured (MI-B)'`로 throw. cdp 출력은 불변.
- `startHostService` chromium 분기
  - 파일: `<dir>/launch.mjs`(wx, 0600), `<dir>/chromium.sb`(wx, 0600)
  - spawn: `SANDBOX_EXEC ['-f', <dir>/chromium.sb, process.execPath, <dir>/launch.mjs, root, name, 'chromium', dir]`, 옵션 `{cwd: hostDir, detached: true, stdio: ['ignore','pipe','ignore'], shell: false}`
  - `bundleDirs`: 번들 디렉터리들, `path.join(root, name)`. Node 설치 디렉터리는 홈 아래일 때만.
  - stdout 첫 줄을 `timeoutMs` 안에 읽고 JSON 파싱. `wsEndpoint`가 `^ws://127\.0\.0\.1:\d{1,5}/\S+$`, version이 비어 있지 않은 문자열이어야 한다. endpoint = `{wsEndpoint, version}`(spec `:313`).
  - 시간 초과, 조기 종료, 파싱 실패, 형식 불일치, resolver null이면 기존 `stop()`(그룹 종료) 후 `execution_failed`.
  - stop 순서는 CDP와 같다. firefox/webkit은 spawn 없이 `execution_failed`.

- [x] **1 (RED):** `tests/node/host-service.test.mjs`에 추가·변경
  - `chromium preflight holds unless sandbox-exec, global playwright, matching version and bundle executable are present`: resolver null → hold; `version:'9.9.0'` → hold; 같은 major.minor·patch만 다름 → `null`; `'x'` → hold; 번들 access ENOENT → hold; sandbox access 실패 → hold; userHome 없음 → hold; firefox/webkit은 모두 갖춰도 hold; access 호출 경로에 `path.join(home, 'Library/Caches/ms-playwright', PLAYWRIGHT_CHROMIUM_EXECUTABLE)` 포함. 기존 `:33-56` 테스트는 측정 버전과 access 주입으로 바꾸고 playwright-core 허용 단언은 유지.
  - `chromium profile matches the MI-B form`: 임시 realpath 디렉터리로 렌더링한 결과가 H1 전문과 문자열로 같다.
  - `chromium profile rejects unsafe paths and an empty bundle list`: home·data·bundle 경로에 `"`·`\`·개행 → throw, `bundleDirs:[]` → throw.
  - `firefox and webkit profiles remain unmeasured`(기존 `:173` 변경).
  - `chromium start spawns the sandboxed launcher and returns the first-line endpoint`: fake spawn stdout에 JSON 한 줄; command·args·options가 인터페이스와 같음; endpoint deepEqual; `launch.mjs`·`chromium.sb` mode 0600.
  - `chromium start is execution_failed and kills the group on timeout, early exit, invalid JSON or a non-loopback endpoint`: `kill` 호출에 `[-pid,'SIGTERM']`, `[-pid,'SIGKILL']`, 오류에 `cleanup`.
  - `chromium stop returns ok, and warning on non-ESRCH signal failure or removal failure`
  - `firefox and webkit start fail without spawning`(기존 `:178` 변경).
  - `launcher source imports only node builtins and the global package`(AC5): 모든 정적 import 지정자가 `/^node:/`; `import(`와 `'./'`·`'../'` 지정자 없음; `createRequire(path.join(root, name, 'package.json'))`와 `.chromium.launchServer(` 포함.
- [x] **2:** `node --test tests/node/host-service.test.mjs` → 새 테스트 FAIL 확인.
- [x] **3 (GREEN):** 인터페이스대로 구현. `:98` 주석 `// Playwright launches remain disabled ...`은 chromium만 허용한다는 뜻으로 고친다.
- [x] **4:** `tests/node/role-bridge-run.test.mjs` fixture: `package.json` version은 `PLAYWRIGHT_MEASURED_VERSION`을 import해 쓰고, `fs.access` mock은 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`로 끝나는 경로도 resolve. 실행은 Orchestrator가 호스트에서 한다.
- [x] **4a (R1, RED → GREEN):** preflight `userHome` wiring을 T2에서 이 task로 옮긴다. `tests/node/tool-access.test.mjs`에 `host service preflight receives userHome for the chromium bundle check`를 추가한다: `toolAccessPreflight({platform:'codex', grants:{...services:['browser-playwright-chromium']}, userHome, io})`, io에 `access` 기록기와 측정 버전을 반환하는 `resolveGlobalPlaywright` 주입; access 경로에 userHome 기준 번들 실행 파일 포함, 결과 `[]`; 번들 없으면 `['permission_scope_unverified']`. FAIL 확인 후 `checkHostServices({grants, userHome, io})`가 `hostServicePreflight({services: grants.services ?? [], userHome, io})`를 호출하도록 고친다(`toolAccessPreflight` context에 이미 `userHome` 있음: `role-routing.mjs:407`, `role-supervisor.mjs:466`). gate 값·조건은 바꾸지 않는다(T2 범위).
- [x] **4b (R1):** `tests/node/role-bridge-run.test.mjs`의 `later host service start failure stops prior services in reverse order without spawning CLI`(`:1255`)는 firefox가 이제 preflight에서 보류되어(설계 비목표, firefox `held`) 시작 단계에 도달하지 못한다. 테스트 의도("나중 서비스의 시작 실패가 앞 서비스를 역순으로 정리하고 CLI를 띄우지 않음")를 유지하되, 실패하는 나중 서비스를 `browser-playwright-chromium`으로 바꾼다: `fakeServices: ['browser-playwright-chromium'], failedService: 'browser-playwright-chromium'`, 기대 events `['start service', 'start browser-playwright-chromium', 'stop service', 'collect', 'remove scratch', 'remove host dir']`. 다른 단언은 유지한다. 실행은 Orchestrator가 호스트에서 한다.
- [x] **5 (생성):** `baselineHash` 갱신 → `node scripts/update-runtime-assets.mjs` 후 `--check` exit 0 → `node tests/node/fixtures/installed-layout.mjs --diff`에서 차이가 `host-service.mjs`·`tool-access.mjs` 해시뿐이면 `--write`(R1) → `node scripts/update-manifest.mjs` 후 `--check` exit 0.
- [x] **6 (focused, sandbox):** 모두 PASS
  ```
  node --test tests/node/host-service.test.mjs tests/node/tool-access.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs
  ```
- [x] **7 (Orchestrator 호스트):** `node --test tests/node/role-bridge-run.test.mjs`가 B0(102/102)와 같고 서비스 테스트(`:1243-1268`, 4b 변경 포함) PASS. 변경 파일이 allowedPaths 안인지 확인.
- [x] **8 (Tester task mode, 수용 전 필수):** fresh Tester가 1~7(4a·4b 포함) 증거를 검토하고 경계 사례(시간 초과, 그룹 kill, 버전)를 재확인.
- [x] **9:** 수용·커밋 `feat(runtime): Playwright chromium 호스트 서비스 launcher와 격리 프로필 추가`
  - 진행 기록(2026-12-03): Implementer #1(d84769f2) 단계 1~6, 계획 v2(R1) 후 Implementer #2(9babb51c) 4a·4b·5·6. 필수 검사 303/303(Tester 91cf92a3 segment 2, verdict proven), 호스트 `role-bridge-run.test.mjs` 102/102. Tester 발견 사항(낮음): `playwrightVersionMatches`가 `1.65.2-beta`·`1.65.2garbage`를 허용 — W1 정규식과 일치, 최종 Reviewer에서 처리 여부 결정.

**고정 소비자:** `tests/node/host-service.test.mjs:33-56,173-181`, `tests/node/role-bridge-run.test.mjs:990-1010`, `baselineHash`, `shared/skill/runtime/host-service.mjs`, `MANIFEST.sha256`, golden 해시.

### T2 (Implementer, TDD): gate·조건 갱신과 공통 문서 문장 (AC2, AC6 연결, AC7, AC8 일부)
**선행:** T1 수용·커밋.

**allowedPaths:**
- `lib/runtime/tool-access.mjs`
- `shared/skill/runtime/tool-access.mjs`(생성)
- `tests/node/tool-access.test.mjs`
- `tests/node/role-routing-dispatch.test.mjs`(`:1179-1205`만)
- `shared/skill/references/coordination-common.md`(`:201`만)
- `tests/node/fixtures/rule-pins.json`(`:10997`만)
- `tests/node/runtime-versions.test.mjs`(`baselineHash`만)
- `MANIFEST.sha256`
- `tests/node/fixtures/installed-layout-golden.json`

**변경 값:**
- `writingGates`(`tool-access.mjs:103-106`, Claude·Codex 공용; Grok/Gemini는 `uniformGates`로 영향 없음)
  ```
  // Playwright <X.Y.Z> / Chromium <rev>, 2026-12-xx, MI-B
  'service.browser-playwright-chromium': 'conditional',
  // Chrome 158.0.8127.37, 2026-11-24, MI-B
  'service.browser-playwright-firefox': 'held',
  'service.browser-playwright-webkit': 'held',
  ```
- 조건(`:110-116`): `playwrightCondition`을 두 개로 나눈다.
  - chromium: `'home and ~/Library reads denied except the Chromium bundle, global Playwright package and Node directories (MI-B)<D-f 추가 시: "; additional reads allowed: <목록> (D-f)">; files outside home such as /etc remain readable through file://; the browser can reach every host loopback port; the wsEndpoint has a GUID path but no authentication; client and server Playwright versions must match (major.minor mismatch holds at preflight)'`
  - firefox/webkit: `'not measured (chromium only scope)'`
- (R1) `checkHostServices`의 `userHome` wiring은 T1 단계 4a로 옮겼다. T2에서는 바꾸지 않는다.
- `coordination-common.md:201` 문장과 rule-pins `text`:
  `On Codex and Claude, the Chromium Playwright service gate has the value \`conditional\`, and the gates for full network access and the Firefox and WebKit Playwright services have the value \`held\`. On Gemini all of these gates are \`held\`; on Grok they are \`unmeasured\`.`

- [x] **1 (RED):** `tests/node/tool-access.test.mjs`
  - `:205-212` 루프 교체: chromium은 claude·codex `conditional`·조건 문구 정확 일치, gemini `held`, grok `unmeasured`; firefox/webkit은 claude·codex `held`·조건 `'not measured (chromium only scope)'`; `network.full`은 전 플랫폼 기존 값.
  - (R1) userHome wiring 테스트는 T1 단계 4a로 옮겼다.
- [x] **2 (RED):** `tests/node/role-routing-dispatch.test.mjs` `services preflight hold`(W4): `:1199` 유지. `:1200-1203`을 바꾼다 — 기본 gate chromium도 preflight hold, npm probe 2회; firefox 기본 gate 요청은 hold, probe 2회 그대로(gate에서 preflight 전 차단); `leaseCount` 0.
- [x] **3:** `node --test tests/node/tool-access.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/composite-instructions.test.mjs` → 새·변경 단언 FAIL 확인.
- [x] **4 (GREEN):** gate, 조건, coordination-common, rule-pins 변경(wiring은 R1로 T1에서 완료).
- [x] **5 (생성):** T1 단계 5와 같음. golden `--diff`는 `tool-access.mjs`와 플랫폼별 `coordination-common.md`(및 이를 포함하는 생성 사본) 해시만 바뀌어야 `--write`. 다른 차이가 있으면 멈추고 보고.
- [x] **6 (focused, sandbox):**
  ```
  node --test tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/host-service.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/composite-instructions.test.mjs tests/node/instruction-language.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs
  ```
- [x] **7 (Orchestrator 호스트):** `role-bridge-run.test.mjs`가 B0와 같음. allowedPaths 확인.
- [x] **8 (Tester task mode, 수용 전 필수):** 권한 경계 변경이므로 fresh Tester가 확인 — 다른 플랫폼·메커니즘 값 불변(AC2), 조건 문구, preflight wiring.
- [x] **9:** 수용·커밋 `feat(runtime): Claude·Codex Playwright chromium gate를 조건부로 개방`
  - 진행 기록(2026-12-03): Implementer ab3495e1 단계 1~6(RED 2건 → GREEN 423/423; 계획의 `tool-access.test.mjs:205-212` 인용은 실제 `:232-236` 루프를 가리킴). chromium 조건에 D-f 추가 허용(홈 상위 디렉터리 메타데이터 읽기, Node 디렉터리 아래 다른 전역 npm 패키지 읽기) 반영. 호스트 `role-bridge-run.test.mjs` 102/102. Tester e953735b 필수 검사 423/423, 기준 1~7 proven.

**고정 소비자:** `tool-access.test.mjs:209-211`, `role-routing-dispatch.test.mjs:1182-1203`, `role-bridge-run.test.mjs:996-1000`(codex gate override로 기본값 변경과 무관함 확인), `rule-pins.json:10997`, golden 플랫폼별 `coordination-common.md` 해시, MANIFEST.

### T3 (Implementer): 운영 문서 (AC8)
**선행:** T2 수용·커밋.

**allowedPaths:** `docs/harness-operation.md`, `docs/harness-operation-ko.md` (두 문서는 MANIFEST 대상이 아님을 Orchestrator가 확인함)

- [x] **1:** 두 문서의 같은 위치를 같은 의미로 고친다.
  - C4 `:364`: chromium 호스트 서비스는 MI-B로 격리를 측정했고, firefox·webkit은 측정하지 않았다(chromium only scope).
  - M6 `:392`: chromium 서비스는 `sandbox-exec` 안에서 전역 `playwright`의 `chromium.launchServer`로 시작; endpoint는 `{"wsEndpoint","version"}`; client·server major.minor가 같아야 하고 다르면 preflight 보류; firefox/webkit 보류. "MI-B는 … 측정할 수 없었습니다" 문장은 측정 결과로 대체.
  - `:421`: "Playwright 서비스 ID는 … 보류" 문장을 firefox·webkit 서비스로 좁힌다.
  - gate 표 `:453-455`: chromium 행 `conditional | conditional | held | unmeasured | B10·B11·MI-B. <T2 조건 요약>`(열 순서는 기존 표 머리 기준); firefox·webkit 행은 값 유지, 근거를 "chromium 전용 범위로 미측정"으로.
  - 위험 `:467`: 홈 밖 `file://`, 모든 loopback 포트, 인증 없는 GUID endpoint, 버전 일치 필요, macOS 전용, D-f 추가 허용(있을 때).
- [x] **2:** `node scripts/update-manifest.mjs --check` exit 0, `node --test tests/node/manifest.test.mjs` PASS.
- [x] **3 (Orchestrator):** 한영 문서 대응 위치와 T2 조건 문구 일치를 대조. 문서 전용이라 Tester는 붙이지 않고 최종 Reviewer가 검토.
- [x] **4:** 수용·커밋 `docs(harness): Playwright chromium 서비스 개방 반영`
  - 진행 기록(2026-12-03): Implementer 92a8427e가 한영 문서 `:364`·`:392`·`:421`·`:453-455`·`:467`을 수정. manifest `--check` exit 0, `manifest.test.mjs` 87/87. Orchestrator 대조: 한영 대응 위치·의미 일치, gate 표 열 순서(Claude·Codex·Gemini·Grok) 일치, chromium 근거가 T2 조건 문구(D-f 포함)와 일치.

---

## 최종 검증 (모든 task 수용 후)
- [x] **F1 (Orchestrator 호스트):** 전체 `npm test`가 `B0-host` 대비 새 실패 0건. `role-bridge-run.test.mjs`·`role-bridge-resume.test.mjs` 실행. 출력은 Tester에 전달.
- [x] **F2 (Tester, final mode):** 계약 테스트와 검사 스크립트 전체를 실행하고 F1 출력을 판정. 새 실패는 Implementer → Tester 재확인으로 해결(최종 Reviewer 시작 전).
  - 진행 기록(2026-12-03): F1 호스트 `npm test` exit 0(4105 pass/0 fail/22 skip + 250/250), bridge 161/161. F2 Tester c0031e1f segment 2: 계약 병렬 275/275 + 직렬 `role-routing-dispatch` 148/148, 검사 스크립트·복제본 일치, AC1~AC8 proven.
  - 계약 테스트: `host-service`, `tool-access`, `tool-access-scratch`, `role-routing-dispatch`, `role-bridge-args`, `bridge-args-golden`, `composite-instructions`, `instruction-language`, `runtime-versions`, `runtime-assets`, `manifest`, `installed-layout-golden`, (호스트) `role-bridge-run`, `role-bridge-resume`
  - 검사 스크립트: `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`(차이 0)
  - 복제본 동일 바이트: `shared/skill/runtime/{host-service,tool-access}.mjs`(AC7)
- [ ] **F3 (Orchestrator 호스트, live AC9, F2 이후):** Claude와 Codex에서 Tester bridge 디스패치 1회씩(`toolAccess.services:['browser-playwright-chromium']`). 확인: `services.json` wsEndpoint에 같은 버전 클라이언트로 `connect`; localhost 페이지 로드·스크린샷이 `evidence/`에서 artifactDir로 복사; `toolAccess.hostServices[].cleanup === 'ok'`; 종료 뒤 hostDir·scratch 없음; `ps` 기준 잔여 launcher·브라우저 0개.
  - 진행 기록(2026-12-03): 사용자가 브랜치 빌드를 설치한 뒤 Codex Tester bridge edb13469 통과(1.65.2 connect, localhost 제목·스크린샷, cleanup ok, scratch·hostDir 삭제, 잔여 프로세스 0). Claude 대상은 Claude 호스트에서 Tester가 native로 배정되어 `toolAccess`를 쓸 수 없어 미검증(AC9 Claude 미검증).
  - 보류 조건: 실행 경로가 worktree 코드를 실제로 쓰는지 사전 확인(기존 plan O3 방식). 설치본 갱신이 필요하면 호스트 작업 범위를 사용자에게 확인.
  - 실패 처리: 멈추고 보고. 수정은 Implementer → Tester(최종 Reviewer 이전), gate를 `held`로 되돌릴지는 사용자 결정.
- [x] **F4 (Reviewer, 1회):** F2·F3 이후 전체 변경(T1~T3) 독립 검토. 중점: 프로필 우회 경로, 그룹 종료 누락, 저장소 코드 import 여부, 조건 문구·문서 일치. 발견 사항은 Implementer → Reviewer 재확인(Tester 재배정 없음). 수정은 미커밋으로 두고 해결 뒤 후속 커밋 1개.
  - 진행 기록(2026-12-03): Reviewer APPROVE, 발견 4건(Node 디렉터리 허용 상한 없음 중간, 클라이언트 버전 문구·버전 접미사·execPath realpath 낮음)과 nit. 사용자 결정으로 모두 T4(개정 v3)에서 수정.

### T4 (Implementer, TDD): F4 후속 수정 (개정 v3, 설계 5.5 R2-1~R2-4, AC11)
**선행:** F4 판정(APPROVE, 발견 4건)과 사용자 결정(4건 모두 수정). R2-1 축소 프로필은 Orchestrator가 호스트에서 3회 측정함(설계 5.5).

**allowedPaths:**
- `lib/runtime/host-service.mjs`, `shared/skill/runtime/host-service.mjs`(생성)
- `lib/runtime/tool-access.mjs`(chromium 조건 문구만), `shared/skill/runtime/tool-access.mjs`(생성)
- `tests/node/host-service.test.mjs`, `tests/node/tool-access.test.mjs`(조건 문구 단언만)
- `tests/node/role-bridge-run.test.mjs`(fixture가 Node 디렉터리 허용에 의존하면 그 부분만)
- `tests/node/runtime-versions.test.mjs`(`baselineHash`만), `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- `docs/harness-operation.md`, `docs/harness-operation-ko.md`(`:392`, `:453`, `:466-467`)

**변경 값:**
- chromium 조건 문구(정확히):
  `home and ~/Library reads denied except the Chromium bundle and global Playwright package directories and the Node executable file (MI-B); additional reads allowed: metadata-only reads of home ancestor directories of allowed paths (D-f); files outside home such as /etc remain readable through file://; the browser can reach every host loopback port; the wsEndpoint has a GUID path but no authentication; the server Playwright version must match the measured major.minor (mismatch holds at preflight) and the client must use the same major.minor (a client mismatch fails at connect)`
- `renderSandboxProfile({..., bundleDirs, readFiles})`: `readFiles` 항목은 `profilePath`로 realpath 검증 후 `(allow file-read* (literal "<file>"))`로, 번들 subpath 규칙 바로 뒤에 렌더링. 상위 디렉터리 metadata literal 계산 대상에 포함. `readFiles`는 선택 인자(기본 빈 목록).
- `startHostService` chromium 분기: `nodeDir` subpath 추가를 없애고, `realpathSync(process.execPath)`가 realpath 홈 안이면 `readFiles`에 넣는다. spawn env는 `process.env` 복사본에서 `PLAYWRIGHT_BROWSERS_PATH`를 지운 값.
- `playwrightVersionMatches`: `/^(\d+)\.(\d+)\.(\d+)$/`로 검사하고 major.minor 비교.
- 운영 문서(한영 같은 의미): M6 `:392`와 gate 표 `:453`의 버전·D-f 문구를 위 조건과 맞추고, 위험 `:467`의 "macOS 전용"을 "macOS(Apple Silicon) 전용"으로, D-f를 metadata 읽기만으로, 버전 문장을 서버 preflight·클라이언트 connect 실패로 고친다. `:466` 빈 줄 제거.

- [x] **1 (RED):** `host-service.test.mjs`: `readFiles` literal 렌더링과 상위 metadata, `readFiles`의 위험 경로 거부, start 수준에서 홈 안 execPath는 `readFiles`로 들어가고 Node 디렉터리 subpath는 없음, 홈 밖 execPath는 추가 없음, 홈 경로가 심볼릭 링크일 때 realpath 비교, spawn env에 `PLAYWRIGHT_BROWSERS_PATH` 없음, `playwrightVersionMatches('1.65.2-beta')`·`('1.65.2garbage')`·`('1.65')` false. `tool-access.test.mjs`: 새 조건 문구 정확 일치.
- [x] **2:** `node --test tests/node/host-service.test.mjs tests/node/tool-access.test.mjs` → 새 단언 FAIL 확인.
- [x] **3 (GREEN):** 구현과 문서 수정.
- [x] **4 (생성):** T1 단계 5와 같음. golden `--diff`는 `host-service.mjs`·`tool-access.mjs` 해시만 바뀌어야 `--write`.
- [x] **5 (focused, sandbox):** T2 단계 6 명령을 병렬 명령과 `role-routing-dispatch.test.mjs` 직렬 명령(`--test-concurrency=1`)으로 나눠 실행, 모두 PASS.
- [x] **6 (Orchestrator 호스트):** `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs` 102/102와 전체 `npm test` 새 실패 0건.
- [x] **7 (Tester task mode, 수용 전 필수):** fresh Tester가 1~5와 AC11 단위 범위를 확인(권한 경계 변경이고, 런타임 수용 기록이 Tester 검사를 요구함).
- [x] **8 (Reviewer 재확인):** F4 Reviewer가 발견 1~4와 nit 처리 결과를 재확인. 새 발견은 Implementer → Reviewer.
- [x] **9:** 수용·커밋(릴리스 런타임으로 되돌린 기존 워크플로에서 기록) `fix(runtime): Playwright chromium 프로필의 Node 허용 축소와 버전 검사 강화`
  - 진행 기록(2026-12-03): Implementer 83092b08 RED 9건 → GREEN 병렬 282/282·직렬 148/148. 호스트 `role-bridge-run` 102/102, `npm test` 실패 0(4112 pass). Tester 545cc57b R2-1~R2-4 proven. Reviewer 재확인 APPROVE(발견 4건·nit 해결). 비차단 후속: 한글 문서 오타 1글자는 Orchestrator가 수정, spawn 인자가 realpath가 아닌 `process.execPath`인 점은 홈 아래 symlink node에서 안전하게 실패하는 경우로 기록만 함.
- [x] **10 (live, 커밋 뒤 사용자 설치 갱신):** 설치본을 이 브랜치로 갱신한 뒤 Codex Tester bridge 디스패치 1회(F3와 같은 확인 + `file://`로 전역 npm 다른 패키지 읽기 거부). 실패하면 멈추고 보고, 수정은 후속 task.
  - 진행 기록(2026-12-03): PR #98 본문 기준, 520b6a63 설치본으로 Codex Tester bridge 실제 디스패치 통과. 이 PC에는 실행 기록이 없어 새로 측정하지 않음.

**task 간 파일 겹침:** `runtime-versions.test.mjs` `baselineHash`(T1, T2), `MANIFEST.sha256`(T1, T2), `installed-layout-golden.json`(T1, T2), `role-bridge-run.test.mjs`(T1 fixture를 F1에서 재확인).

**전체 회귀 트리거:** runtime 모듈 두 개와 설치 자산이 바뀌고 preflight가 prepare·supervisor 양쪽에서 호출되므로 전체 `npm test`(F1)를 실행한다.

## 작성자 판단
| ID | 판단 | 이유 |
|---|---|---|
| P-J1 | launcher는 `PLAYWRIGHT_LAUNCHER_SOURCE` 원문을 `<dir>/launch.mjs`로 써서 실행(main 모드 아님) | 설치본 runtime이 홈 아래에 있고 상대 import(`./role-dispatch-policy.mjs`)가 있어 홈 읽기 거부 프로필에서 main 모드 불가. 프로필 허용 범위를 넓히지 않음. spec 5.3·J5 개정으로 반영 |
| P-J2 | 복제본·`baselineHash`·MANIFEST·golden 재생성을 T1·T2 각각에 넣음 | 각 커밋 단독 green, 저장소 관례 |
| P-J3 | coordination-common 문장을 T2에 넣음 | gate 값과 같은 커밋으로 일관성 유지 |
| P-J4 | `playwright-core`만 있어도 버전 규칙이 같으면 허용 | 기존 동작·테스트 유지. 설치 대상만 `playwright` |
| P-J5 | preflight에 `userHome` 추가, wiring도 T1(R1로 T2에서 이동) | 번들이 userHome 기준 경로. wiring이 T2에 있으면 T1 커밋에서 `role-bridge-run.test.mjs:1244`가 실패해 커밋 단독 green이 깨짐 |
| P-J6 | 조건·coordination·문서 문구를 위처럼 고정 | 설계는 요소만 정함 |
| P-J7 | `role-routing-dispatch` 기본 gate 단언을 probe 2회 + firefox 비probe로 | held gate는 preflight 전에 막힌다는 원래 의도 유지 |
| P-J8 | 문서 `:421`, `:467`도 고침 | AC8 일치 |
| P-J9 | T3에는 Tester를 붙이지 않음 | 문서 전용, 고정 테스트 없음, 최종 Reviewer 검토 |

## 미결 결정
- 없음.

## MI-B 측정 기록
(H1 이후 Orchestrator가 추가)

(2026-12-03, Orchestrator 호스트 측정. 측정 스크립트는 저장소 밖 scratchpad에 둠)

### H0 기록
- 기준선 `B0-host`: 워크트리에 `npm ci`와 `npm run build:native`를 실행한 뒤(사용자 승인, 둘 다 git이 무시하는 로컬 산출물) `npm test`가 fail 0(pass 4089, skipped 22)이고, `node --test tests/node/role-bridge-run.test.mjs`가 102/102 pass. 준비 전 첫 실행의 50건 실패는 `node_modules`와 `build/native/index.json`이 없어서 생긴 환경 실패로, 기준선에서 제외함.
- Playwright `1.65.2`(npm `latest`, 전역 `playwright`), Node `v22.21.0`, `process.execPath` = `/Users/ma-24-007/.nvm/versions/node/v22.21.0/bin/node`(홈 아래). `npm root -g` realpath = `/Users/ma-24-007/.nvm/versions/node/v22.21.0/lib/node_modules`.
- 번들: `chromium-1255`, `chromium_headless_shell-1255`(Chrome Headless Shell 159.0.8154.6), `ffmpeg-1013`이 `~/Library/Caches/ms-playwright`에 있음. 실제 실행 파일은 `chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`(W3).

### H1 결과: 통과 (AC1)
- 최종 형식(headless shell 번들만 허용)으로 3회 반복, 3회 모두 기준 1~5 통과. 시작 소요는 264~283ms(`PROBE_TIMEOUT_MS` 10000 이내). env 재정의는 필요 없었음.
- 최종 프로필(사용자 경로는 측정 환경 값; 구현은 userHome·번들·전역 루트·Node 디렉터리의 realpath로 렌더링):
  ```
  (version 1)
  (allow default)
  (deny file-read* file-write* (subpath "<userHome>"))
  (allow file-read* (subpath "<userHome>/Library/Caches/ms-playwright/chromium_headless_shell-1255"))
  (allow file-read* (subpath "<globalRoot>/playwright"))
  (allow file-read* (subpath "<nodeDir>"))            ; nodeDir가 홈 아래일 때만
  (allow file-read-metadata (literal "<허용 경로의 홈 아래 상위 디렉터리 각각>"))
  (allow file-read* file-write* (subpath "<serviceDir>"))
  (deny network-outbound)
  (allow network-outbound (remote ip "localhost:*"))
  ```
- launch 옵션: `{host:'127.0.0.1', port:0, headless:true, chromiumSandbox:false, proxy:{server:'127.0.0.1:9', bypass:'127.0.0.1,localhost'}}`. launcher 원문은 node 내장 모듈(`node:module`, `node:path`)만 import하고, stdout 첫 줄에 `{"wsEndpoint","version"}`을 쓰며, SIGTERM 수신 시 `server.close()` 후 종료함.
- 기준 3 판정 보강: 설계의 `newContext({proxy:{server:'direct://'}})`는 브라우저 수준 프록시를 우회하지 못함(`ERR_PROXY_CONNECTION_FAILED`). 그래서 이 단언만으로는 프로필 차단을 증명하지 못함. 대신 프록시 없이 띄운 진단 실행으로 프로필 단독 차단을 확인함: example.com은 `ERR_NAME_NOT_RESOLVED`, `http(s)://1.1.1.1`은 `ERR_ACCESS_DENIED`. 같은 호스트에서 샌드박스 밖 `curl http://1.1.1.1/`은 301로 응답함.
- 기준 4: `file://~/.zshrc`, `file://~/Library/Preferences/.GlobalPreferences.plist`는 `ERR_FILE_NOT_FOUND`. `/etc/hosts`는 읽힘(기록만).
- W2(프로세스 그룹): 브라우저는 launcher와 다른 프로세스 그룹에서 실행됨(예: launcher pgid 1835, 브라우저 pgid 1836). 정상 stop(그룹 SIGTERM)에서는 launcher가 `server.close()`로 브라우저를 종료해 잔여 0개. 진단 실행에서 launcher 그룹에 SIGKILL만 보내도, `--remote-debugging-pipe`가 닫히면서 브라우저가 스스로 종료되어 잔여 0개. 그래서 `role-supervisor.mjs`의 회수 범위를 넓힐 필요는 없다고 판단함.
- D-f 추가 허용(홈 아래): headless shell 번들 디렉터리, 전역 `playwright` 패키지, Node 설치 디렉터리 읽기(설계에 이미 있음). 여기에 더해 Node 모듈 해석의 `realpath`가 상위 디렉터리 `lstat`을 요구해서, 허용 경로의 홈 아래 상위 디렉터리마다 `file-read-metadata`(literal, 내용이 아닌 메타데이터만)를 허용함. Node 디렉터리 전체 읽기 허용 때문에 그 아래 다른 전역 npm 패키지도 읽힘. T2 조건 문구와 T3 위험에 기록함.
- T1·T2 brief 값: `PLAYWRIGHT_MEASURED_VERSION='1.65.2'`, `PLAYWRIGHT_CHROMIUM_BUNDLES=['chromium_headless_shell-1255']`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE='chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell'`, Chromium rev `1255`(Chrome Headless Shell 159.0.8154.6).

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-03 (최초 승인) | 최초 승인 | — | 설계 개정(5.3·J5)과 함께 승인 |
| v2 | 2026-12-03 (사용자 R1 선택) | 작업 경계·검사 범위 변경 | T1, T2 | T1 후 호스트 role-bridge-run.test.mjs 새 실패 2건: preflight userHome wiring이 T2에 있어 :1244 보류, firefox가 preflight에서 보류되어 :1255가 시작 실패 경로에 도달 못 함. wiring을 T1로 옮기고 :1255의 실패 서비스를 chromium으로 바꿈 |
| v3 | 2026-12-03 (사용자: F4 발견 4건 모두 후속 수정) | 후속 task 추가 | T4 | F4 Reviewer 발견: Node 디렉터리 허용 상한 없음(중간), 클라이언트 버전 preflight 문구 불일치, 버전 접미사 허용, execPath realpath 미비교(낮음). 설계 5.5(R2-1~R2-4)와 T4 추가. R2-1 축소 프로필은 호스트 3회 측정. 기존 워크플로가 런타임 해시에 묶여 있어 커밋을 live 확인보다 앞에 둠(사용자 결정) |
