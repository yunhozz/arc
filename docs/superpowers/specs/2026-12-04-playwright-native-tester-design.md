# Playwright 브라우저 검증의 native Tester 확장과 Codex 호스트 경로 마무리 설계 (Architectural)

- 작성일: 2026-12-04
- 대상: `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/playwright-chromium-service`(PR #98에 추가), 기준 HEAD `a1a0cd2021c1de5a26a6651f2e3b17870c4ef42f`
- 선행 문서: `docs/superpowers/specs/2026-12-03-playwright-chromium-service-design.md`(AC9, J4, 5.x), `docs/superpowers/specs/2026-12-03-pr98-followups-design.md`(`:52`, `:362`, `:420-422`)
- 후속 plan: `docs/superpowers/plans/2026-12-04-playwright-native-tester.md`(이 spec 승인 뒤 Planner가 작성)

## 1. 의도

PR #98의 `browser-playwright-chromium` 서비스는 bridge Tester만 쓸 수 있다. native Tester가 `toolAccess`를 요청하면 `permission_scope_unverified`로 거부된다(`lib/runtime/tool-access.mjs:285`). 서비스 시작, `services.json`, scratch는 모두 bridge supervisor 전용이다(`lib/runtime/role-supervisor.mjs:696-736`).

사용자 요구는 두 가지다.
- "Claude·Codex 등 어느 플랫폼의 native든 Tester가 브라우저 UI를 검증할 수 있으면 된다."
- "Codex가 호스트일 때 Tester로 Claude Code를 호출할 때" 검증되지 않던 경로를 마무리한다.

## 2. 목표 / 비목표 / 반목표

**목표**
- G1. Claude 호스트와 Codex 호스트의 native Tester가 격리된 Playwright Chromium 서버로 localhost UI를 검증하고 증거를 남긴다.
- G2. 서비스 요청이 시작 전에 보류되면, 원인(설치·버전·브라우저·sandbox-exec)을 결과에서 알 수 있다.
- G3. bridge와 native Tester 모두 정해진 방법으로 Playwright 클라이언트를 불러온다.
- G4. live ①②③을 이 작업 안에서 확인한다(U3).

**비목표**
- native에서 `browser-cdp`, Firefox, WebKit, network, 경로, 소켓, env preset을 허용하는 것
- 어느 플랫폼에서든 gate 값을 바꾸는 것
- Gemini와 Grok 경로
- ARC가 Playwright를 자동 설치하는 것
- Linux 지원
- bridge supervisor의 서비스 수명 관리를 바꾸는 것
- Tester 프로필을 바꾸는 것(J12)

**반목표**
- native 클라이언트가 격리된다고 표시하지 않는다. 격리되는 것은 브라우저 프로세스뿐이다.
- runtime이 terminal로 만드는 native 경로에서 서비스 프로세스, scratch, hostDir가 남지 않는다. 남는다면 최대 수명 안에서 끝나고 `warning`으로 기록된다.
- 보류 상세는 경로, 입력값, 비밀값을 되돌려 주지 않는다.
- `start-host-service`는 native가 아닌 route나 서비스가 없는 lease에 대해 서버를 띄우지 않는다.

## 3. 제약

- 호스트 측정과 전역 설치는 Orchestrator가 호스트 전용 작업으로 수행한다(`docs/harness-operation-ko.md:393`).
- 측정 버전: Playwright 1.65.2 / headless shell 1255, macOS arm64, `sandbox-exec` 프로필(`lib/runtime/host-service.mjs:16-19`, `:101-138`).
- 개발 중인 worktree runtime은 설치본과 바이트가 달라 실제 dispatch가 `activation_unverified`로 보류된다. 그래서 live는 설치본을 이 빌드로 갱신한 뒤에만 할 수 있다(pr98-followups R21 H10).
- Codex 호스트의 runtime 명령은 호출마다 사용자의 승격 승인을 받아야 한다. 없으면 `host_sandbox_blocked`이다(`shared/skill/references/coordination-common.md:132-133`).
- Codex 하위 Tester가 승격 승인을 요청할 수 있는지는 저장소에 근거가 없다(`codex/agents/arc-tester.md:20`, `:33`, `require_escalated`류 표기 없음).

## 4. 측정 기록

**측정 전 발견 (2026-12-04)**
- 호스트에 전역 Playwright가 없었다(`npm ls -g playwright` 빈 결과, `~/Library/Caches/ms-playwright` 없음). PR #98 측정 뒤 설치가 제거된 상태였다.
- 이 상태에서는 대상 플랫폼과 무관하게 `hostServicePreflight`가 `permission_scope_unverified`를 반환한다(`host-service.mjs:60-87`). 즉 chromium 서비스를 요청하는 bridge Tester는 모두 preflight에서 보류된다.
- Codex 호스트→Claude Tester 실패 당시 설치가 있었는지는 확인하지 못했다. 이것을 가장 유력한 원인으로 본다.
- 사용자 승인으로 `playwright@1.65.2`를 전역 재설치하고 `playwright install chromium`(chromium_headless_shell-1255, chromium-1255)을 실행했다. 그 뒤 preflight는 `null`이다.

**M1 (2026-12-04, Claude CLI 2.1.336, Claude 호스트)**
- 절차: HEAD a1a0cd20의 `lib/runtime` 함수를 차례로 호출했다.
  1. `buildToolContext({platform:'claude', role:'arc_tester', toolAccess:{services:['browser-playwright-chromium'], ...}})`
  2. hostDir 생성
  3. `startHostService`
  4. `writeServicesFile`
  5. `buildClaudeArgs`가 만든 인자 그대로 `claude -p` 1회 실행
- 적용된 sandbox 설정: `enabled`, `failIfUnavailable`, `allowUnsandboxedCommands:false`, `network.allowedDomains:[localhost,127.0.0.1]`, `allowLocalBinding`, `allowUnixSockets:[<scratch>/sock]`
- 자식 프로세스: permissionMode default, tools Bash/Read, `dangerouslyDisableSandbox` 미사용
- 결과: 모두 통과했다. stop `ok`, 잔여 브라우저 프로세스 0개.
  - [a] `ARC_HOST_SERVICES_FILE` 읽기
  - [b] `createRequire(<npm root -g>/playwright/package.json)('playwright')`
  - [c0] 127.0.0.1 listen
  - [c1] `chromium.connect(wsEndpoint)`(159.0.8154.6)
  - [c2] localhost goto/title
  - [c3] `ARC_EVIDENCE_DIR` 스크린샷
- 결론: 원인 후보 1(WebSocket 차단), 2(클라이언트 해결 불가), 3(`services.json` 읽기 실패)은 Claude 호스트에서 반증됐다.
- 한계
  - supervisor를 거친 실제 dispatch가 아니다. 그래서 후보 4(`claudeProjectSettingsWidenScope`)와 5(Codex 호스트 승격 누락 또는 sandbox 중첩)는 반증되지 않았다.
  - sandbox 실제 적용은 설정과 우회 미사용으로만 간접 확인했다.
  - 외부 차단 음성 대조를 하지 않았다.
  - 측정 버전(2.1.336)이 gate 주석(2.1.327)과 다르다.
  - 클라이언트 경로를 절대 경로로 줬다. 평범한 `require('playwright')`는 실패할 것이다.

**M3 (codex-cli 0.174.0, `codex exec --sandbox workspace-write -C <repo> --ephemeral`, 사용자 기본 config)**
- 조건: 서버는 sandbox 밖에서 `startHostService`로 띄웠다(1.65.2). `services.json`은 Orchestrator가 `/private/tmp/arc-native-<id8>/services.json`에 썼다.
- 1차: [a] 통과, [b] 통과. 자식 안에서 `listen 127.0.0.1`이 `EPERM`이어서 이후 단계에 도달하지 못했다. 외부 fetch는 BLOCKED(`ENOTFOUND`).
- 2차(테스트 페이지는 sandbox 밖에서 제공): [a] 통과, [b] 통과. [c1] `chromium.connect`가 `WebSocket error: connect EPERM 127.0.0.1:<port>`로 실패했다. 외부 접속은 BLOCKED. 증거 쓰기는 도달하지 못해 확인하지 못했다.
- 정리: stop ok, 잔여 0개, hostDir와 native 디렉터리 삭제.
- 결론: Codex workspace-write sandbox는 loopback outbound connect를 차단한다. 따라서 U2 "가"를 적용한다.
- 한계
  - `codex exec`로 만든 근사 조건이다. Codex native 하위 Tester의 실제 sandbox와 승격 요청 가능 여부는 측정하지 않았다.
  - `/private/tmp` 쓰기 가능 여부를 확인하지 못했다.

## 5. 접근안

| 안 | 내용 | 장단점 | 결정 |
|---|---|---|---|
| A. 새 runtime 명령으로 Orchestrator가 서버 기동 | bridge와 같은 격리 서버와 `services.json` 형식을 native lease에 묶어 제공 | 브라우저 격리·정리 유지. 새 명령·저장 형식·문서 필요 | **채택 (U1)** |
| B. 문서만: native Tester가 Playwright 직접 실행 | 코드 변경 없음 | 브라우저 비격리(홈 전체 읽기), 정리를 Tester에 맡김, Codex sandbox에서 기동 불확실 | 기각 |
| C. 브라우저가 필요할 때 다른 플랫폼 bridge로 우회 | 기존 경로 | "native든" 조건 불충족, Codex 호스트에서 Q2에 막힘 | 기각 |
| D. native에 `toolAccess` 전체 허용 | — | native 권한은 prompt contract뿐(`role-dispatch-policy.mjs:163`)이라 gate를 보장할 수 없음 | 기각 |

## 6. 구현 방식

### 6.1 native `prepare-dispatch`의 서비스 요청 (J2, J10)

- 변경 위치: `toolAccessReasons`의 `route === 'native'` 분기(`tool-access.mjs:285`)
- 허용 조건: 정규화된 `toolAccess`가 정확히 `{network:null, domains:[], unixSockets:[], paths:[], services:['browser-playwright-chromium'], envPresets:[]}`일 때만 허용한다. 그 밖의 native 요청은 지금처럼 `permission_scope_unverified`이다.
- 허용될 때
  - mechanism은 `service.browser-playwright-chromium` 하나만 평가한다. `effectiveGrants`의 loopback 승격과 scratch/env mechanism은 native에 적용하지 않는다.
  - 기존 gate(`conditional`)와 조건 문구를 그대로 쓴다.
  - preflight는 해당 플랫폼 adapter의 `checkHostServices`만 실행한다. `codexUserProfileConflict`와 `claudeAllowWriteDirsExist`는 bridge 전용이라 native에서는 건너뛴다.
- `conditions` 끝에 고정 항목 `{mechanism:'route.native', condition: NATIVE_CLIENT_CONDITION}`을 붙인다(J11). 문구는 다음과 같다.
  > `only the browser process is isolated; the native Tester client runs outside any ARC sandbox (Claude: host Bash; Codex: each browser command needs escalation approval, otherwise report an environment constraint (host only))`
- lease 기록: 기존 v4 lease의 `toolAccess`에 정규화 값을 그대로 기록한다(`role-routing.mjs:509`). `validateLease`는 route와 무관하게 이 값을 받으므로 lease 형식은 바뀌지 않는다(`role-dispatch-store.mjs:65-80`).

### 6.2 preflight 보류 상세 (J4)

- 반환 형식: `hostServicePreflight`는 문자열 대신 `null | {reason:'permission_scope_unverified', unavailable:[{mechanism, problem}]}`을 반환한다. `checkHostServices`와 `toolAccessPreflight`는 이 값을 그대로 전달한다.
- `problem` 값은 닫힌 집합이다.

| problem | 조건 |
|---|---|
| `playwright_missing` | `resolveGlobalPlaywright()`가 `null` |
| `playwright_version_mismatch` | major.minor가 `PLAYWRIGHT_MEASURED_VERSION`과 다름 |
| `sandbox_exec_missing` | `SANDBOX_EXEC` 실행 불가 |
| `user_home_unverified` | `userHome`이 절대 경로가 아님 |
| `browser_missing` | Chromium 실행 파일 또는 `CHROME_EXECUTABLE`(cdp) 실행 불가 |
| `service_unmeasured` | firefox/webkit 등 측정 범위 밖 |

- prepare 결과: 보류될 때 `result.toolAccess = {conditions: [], unavailable: [...]}`를 설정한다. 성공할 때는 지금처럼 `{conditions}`이다(`role-routing.mjs:453-455`).
- `reasons`에는 지금처럼 `reason('permission_scope_unverified')`만 들어간다. `reason()`과 `RELEASE_CONDITIONS`는 바뀌지 않는다(`role-dispatch-policy.mjs:120-123`).
- bridge와 native에 모두 적용한다. 경로와 버전 문자열은 넣지 않는다.

### 6.3 새 명령 `start-host-service` (J1)

- 등록: 라우팅 명령 배열(`lib/runtime/command.mjs:85`)에 추가한다.
  - 옵션: `--cwd`(절대·정규화 경로), `--workflow`(필수), `--input -`
  - `ARC_BRIDGE_CHILD` 거부(`:88`)가 그대로 적용된다.
- stdin 키 집합(`:114`): 필수 `['hostPlatform','executionEnvironment','dispatchId']`, 선택 없음.
- **사전 조건** (routing lock 안에서 검사, 하나라도 어긋나면 `deny`, `invalid_request`)
  - lease가 존재한다.
  - `workflowId`와 `hostPlatform`이 일치한다.
  - `route === 'native'`이다.
  - `state`가 `reserved` 또는 `running`이다.
  - `toolAccess.services`가 `['browser-playwright-chromium']`이다.
  - native 기록 디렉터리가 아직 없다(멱등성 규칙).
  - 위반은 `invalidFields`로 표시한다. 예: `{field:'dispatchId', problem:'invalid_state', expected:'native dispatch with requested host services and no started services'}`
- **멱등성**
  - 같은 dispatch에 대한 두 번째 호출은 성공 여부와 무관하게 `deny`이다. 자동 재시도는 없다.
  - 실패한 dispatch는 Orchestrator가 `cancel`(reserved)이나 `observe` failed로 닫고, 새 `prepare-dispatch`를 만든다.
  - 성공 출력의 경로는 모두 `dispatchId`에서 결정적으로 나온다. 출력을 잃어도 다시 계산할 수 있다.
- **처리 순서** (lock 안)
  1. `hostServicePreflight`를 다시 실행한다. 실패하면 `hold`, `permission_scope_unverified`, `toolAccess.unavailable`.
  2. `buildToolContext`의 보호 경로 겹침 검사(`tool-access.mjs:324-326`)와 같은 검사를 native scratch와 hostDir에 적용한다. 겹치면 `hold`, `permission_scope_unverified`.
  3. native 기록 디렉터리 `<anchorHome>/arc-role-dispatch-native/<dispatchId>/`를 `0700`, `wx`로 만든다(J3).
  4. native scratch `/private/tmp/arc-native-<id8>/`(`id8` = `dispatchId`에서 `-`를 뺀 앞 8자)를 `createScratch({scratch, parent:null, uid, artifactDir:<기록 디렉터리>, fallbackDir, quarantineKey:`${dispatchId}-0`})`로 만들고, 그 안에 `evidence/`를 만든다.
  5. hostDir `hostDirFor(dispatchId)`를 `0700`으로 만들고 identity를 기록한다.
  6. 스냅샷 `host-services.json`을 pending으로 쓴다. 형식은 v1 `{version:1, dispatchId, segment:0, hostDir:{dev,ino}, scratch:{dev,ino}, services:[], pending}`이며 `role-supervisor.mjs:272-289`와 같다.
  7. `startHostService({..., persist:{maxLifetimeMs}})`를 호출한다(6.4). `onSpawn`에서 `{id, pid, pgid, startTime}`을 스냅샷에 기록한다.
  8. `writeServicesFile(scratch, records)`로 `client`를 포함해 쓴다(6.5).
  9. lease의 `updatedAt`을 갱신한다. 상태는 바꾸지 않는다. 오래된 `reserved` 판정 타이머를 다시 시작하기 위해서다.
- **실패 처리**: 4–8단계에서 실패하면 즉시 정지 함수(6.6)로 정리하고 `hold`, `execution_failed`와 `cleanup`(`ok`/`warning`)을 반환한다. 기록 디렉터리가 남아 재호출을 막는다.
- **오류 분류**: 잠금, 설정, anchor home 오류는 기존 `classify` 규칙을 따른다(`activation_unverified` 또는 `host_sandbox_blocked`). 새 reason 코드는 만들지 않는다(J13).
- **출력 JSON 정확 키 집합** (모든 decision 공통)
  ```
  {workflowId, decision, hostPlatform, executionEnvironment, dispatchId,
   hostServices, servicesFile, scratch, evidenceDir, artifactDir, maxLifetimeMs,
   toolAccess, reasons}
  ```
  - `allow`
    - `hostServices`: `[{id, endpoint:{wsEndpoint, version}, client:{packageJson, name}}]`
    - `servicesFile`: `<scratch>/services.json`
    - `evidenceDir`: `<scratch>/evidence`
    - `artifactDir`: native 기록 디렉터리
    - `maxLifetimeMs`: 정수
    - `toolAccess`: `{conditions, unavailable:[]}`
    - `reasons`: `[]`
  - `deny`·`hold`
    - `hostServices`: `[]`
    - 경로 4개와 `maxLifetimeMs`: `null`
    - `toolAccess`: `{conditions:[], unavailable:[...]}`
    - `reasons`: 비어 있지 않음
  - 선택 키: `deny`에서만 `invalidFields`, 4–8단계 실패에서만 `cleanup`
  - exit code는 기존 규칙(`:146`)을 따른다.
- **Codex 호스트**: `start-host-service`는 anchor home(`CODEX_HOME`)에 쓰고 sandbox 밖에서 `sandbox-exec`를 실행한다. 그래서 다른 runtime 명령처럼 호출마다 승격 승인이 필요하고, 없으면 `host_sandbox_blocked`이다. Codex sandbox 안에서 `sandbox-exec`를 중첩 실행할 수 있는지는 측정하지 않았으므로 승격을 요구한다.

### 6.4 분리 실행과 launcher 수명 (J1, J6)

- **`startHostService` 옵션 `persist: null | {maxLifetimeMs}`**
  - 기본값 `null`은 bridge용이며 기존 동작을 유지한다.
  - spawn 옵션은 지금 그대로다. `detached:true`로 새 세션과 프로세스 그룹이 만들어져 SIGHUP을 받지 않는다(`host-service.mjs:235`, `:251-252`).
  - endpoint를 받은 뒤 `persist`가 있으면 다음을 차례로 수행한다. 그러면 runtime CLI가 결과를 출력하고 종료해도 서비스가 살아남는다.
    1. `waitForPlaywrightEndpoint`의 cleanup으로 리스너를 해제한다.
    2. `child.stdout.destroy()`
    3. `child.off('exit'|'error', markExited)`
    4. `child.unref()`
  - 반환하는 `stop`은 native에서 쓰지 않는다. 정지는 스냅샷 기반 회수로만 한다(6.6).
  - `persist`는 `kind:'playwright'`에만 허용한다. cdp는 native 범위 밖이다(J10).
- **launcher(`PLAYWRIGHT_LAUNCHER_SOURCE`)**
  - 인자: `process.argv.slice(2)`가 `[root, name, browser, dir, maxLifetimeMs]`이다(`dir`은 이미 전달 중, `:251`).
  - `maxLifetimeMs`는 `^\d{1,10}$` 10진 문자열이고 `"0"`은 수명 제한 없음이다. bridge는 이 인자를 생략하거나 `"0"`을 넘긴다. 형식이 틀리면 `process.exit(2)`.
  - endpoint 줄을 쓰기 전에 `process.stdout.on('error', () => {})`를 등록해, 부모가 파이프를 닫아 생기는 `EPIPE`를 무시한다. 첫 줄 뒤에는 stdout에 쓰지 않는다.
  - endpoint를 쓴 뒤 `maxLifetimeMs > 0`이면 `setTimeout(close, maxLifetimeMs)`를 건다. 이 타이머는 unref하지 않는다.
  - `close`는 지금처럼 `server.close()` 후 `process.exit(0)`이다. 재진입 방지 플래그를 추가해 타이머와 신호가 겹쳐도 한 번만 실행된다.
  - 신호: SIGTERM과 SIGINT는 지금처럼 `close`를 부른다. SIGKILL은 회수 쪽의 프로세스 그룹 종료로 처리한다(`reapHostServiceGroup`, `role-supervisor.mjs:318`).
- **수명 값**: `maxLifetimeMs = lease.timeoutMinutes * 60000`. Tester 역할 제한과 같다(`role-routing.mjs:509`의 `policy.roleTimeoutMinutes[role]`). 시간이 지나면 launcher가 스스로 끝나고, 회수(6.6)는 이미 끝난 그룹을 `ESRCH`로 보고 `ok`로 처리한다.

### 6.5 `services.json`의 `client` (J5)

- `startHostService`는 Playwright일 때 `{id, started, endpoint, client:{packageJson:path.join(root, name, 'package.json'), name}, stop}`을 반환한다. `endpoint` 키는 바뀌지 않는다.
- `writeServicesFile`은 `client`가 있는 항목을 `{...endpoint, client}`로 쓴다. bridge와 native에 공통이다.
- bridge `record.json`의 `toolAccess.hostServices[{id, started, endpoint, cleanup}]`은 바뀌지 않는다(`role-supervisor.mjs:566-569`).
- Tester 안내 문구: `createRequire(client.packageJson)(client.name)`로 불러온 뒤 `chromium.connect(wsEndpoint)`를 호출한다.

### 6.6 native 정지와 회수 (J1, J14)

- **함수**: `lib/runtime/native-host-service.mjs`의 `stopNativeHostServices(anchorHome, lease, {graceMs})`
  - 반환: `null | {hostServices:[{id, started, cleanup}], evidence:{copied, skipped, truncated}, artifactDir, hostServiceRecovery?}`
- **순서**
  1. 기록 디렉터리가 없거나 `record.json`이 이미 있으면 `null`을 반환한다. 서비스를 시작하지 않았거나 이미 정리한 경우다.
  2. 스냅샷을 검증하고, 기록된 그룹을 역순으로 `reapHostServiceGroup`으로 회수한다(SIGTERM, `graceMs`, SIGKILL, start time 대조).
  3. `collectEvidence({scratch, artifactDir:<기록 디렉터리>, identity})`
  4. `removeScratch(scratch)`, hostDir 삭제
  5. `record.json`을 `wx`로 쓴다. 내용은 반환값과 같은 형식에 `endpoint`를 더한 것이다.
- **공통 회수 로직**
  - `reapRecordedHostServices`(`role-supervisor.mjs:364-`)의 검증과 회수 본체를 공통 함수로 분리한다. 인자는 `{artifactDir, lease, scratch, scratchParent, anchorHome, graceMs}`이다.
  - bridge 호출부(`role-bridge.mjs:124-135`)는 지금처럼 adapter 값을 넘기므로 동작이 같다.
  - native는 `scratch=/private/tmp/arc-native-<id8>`, `scratchParent=null`을 넘긴다.
- **호출 지점**: native lease를 terminal로 쓰는 모든 runtime 경로에서, terminal lease를 쓰기 직전에 lock 안에서 호출한다.
  1. `recordNativeEvent`가 `completed`/`failed`/`cancelled`를 기록할 때(`role-bridge.mjs:204-206`)
  2. `cancelRoleDispatch`의 native reserved 분기(`role-bridge.mjs:342-346`)
  3. `cleanupDispatches`의 cancelled 기록 직전(`role-routing.mjs:315-318`)
  4. `autoCancelStaleReserved`(`role-dispatch-store.mjs:143-159`): 선택 인자 `beforeCancel(lease)`를 추가하고, `role-routing.mjs:464`(prepare)와 `role-bridge.mjs:275`(resume) 두 호출부 모두에서 native 정지 함수를 주입한다. store는 native 모듈을 import하지 않는다.
- **실패 시**: 정지 결과가 `warning`이어도 lease는 terminal로 쓰고 `hostServiceRecovery:'warning'`을 남긴다. operator가 attest한 event를 막지 않기 위해서다.
- **중간 소실**: `record.json`을 쓰기 전에 프로세스가 죽으면 lease는 non-terminal로 남는다. native lease는 `cleanupEligibleLease`(`:54-56`) 대상이므로 `cleanup-dispatches`가 다시 회수한다.
- **observe 결과**: native terminal 결과(`fromLease` 뷰)에 반환값을 `toolAccess` 키로 붙인다. 서비스가 없던 native lease의 결과는 바뀌지 않는다.
- **보존**: 기록 디렉터리와 수집된 증거는 `pruneTerminalLeases`가 삭제하지 않는다. bridge segment 디렉터리를 남기는 것과 같다.

### 6.7 Tester 쪽 실행 (J8, J9)

- runtime이 `services.json`과 `evidence/`를 만든다. Tester는 `servicesFile`을 읽고 `evidenceDir`에 쓰기만 한다.
- Claude native: 호스트 Bash에서 그대로 실행한다. 호스트 settings에 sandbox 설정이 없다.
- Codex native(U2 "가"): 클라이언트 실행과 증거 쓰기 명령마다 격리 밖 실행 승인을 요청한다.
  - 요청할 수 없거나 거부되면, 기존 규칙대로 "environment constraint (host only)"로 차단된 검사와 미검증 범위를 보고한다. 이후 Orchestrator가 호스트 검증을 수행한다(`coordination-common.md:203`).
  - 새 규칙은 만들지 않는다.
- Orchestrator brief에는 `servicesFile`, `evidenceDir`, `client` 사용법, 검증할 URL을 넣는다(`shared/skill/references/verification-common.md:102-105`). Tester 프로필은 바꾸지 않는다(J12).

### 6.8 문서

- `coordination-common.md`
  - `:104`: native terminal `observe` 결과의 `toolAccess`
  - `:132`: 승격 대상에 `start-host-service`를 넣는 문장을 덧붙인다. 기존 명령 목록 문장은 고치지 않는다(cleanup pin `:7319`, `:7420` 불변).
  - `:201`: 문장 교체. native는 `browser-playwright-chromium` 서비스만 요청할 수 있고 `start-host-service`로 시작한다.
  - `:203`: `client` 불러오기, native 경로, Codex 승인과 host-only 경로
- `limits-common.md`: native 서비스 최대 수명은 역할 제한을 따른다는 한 문장
- `verification-common.md:102-105`: Playwright 안내 참조 한 문장
- `docs/harness-operation.md`, `docs/harness-operation-ko.md`(같은 의미)
  - gate 표 `:453`의 native 주석
  - `:466-468` 갱신
  - 설치 절차(`npm install --global playwright@1.65.2`, `npx playwright install chromium`)와 보류 `problem` 값의 의미
  - native 사용 절차와 Codex 호스트 live 절차
- 새 영어 문장은 호스트 중립을 유지한다.

## 7. 파일·계약 변경 표

| 대상 | 변경 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/command.mjs` | 변경 | `:85` 명령 배열, `:114` 키 표, `:137-142` 분기에 `start-host-service` |
| `lib/runtime/tool-access.mjs` | 변경 | `:285` native 분기(6.1), `NATIVE_CLIENT_CONDITION`, native scratch root 상수, preflight 상세 전달(6.2) |
| `lib/runtime/host-service.mjs` | 변경 | preflight 반환 형식, `persist`, launcher 인자·EPIPE·타이머, `client` 반환, `writeServicesFile`의 `client` |
| `lib/runtime/native-host-service.mjs` (새 파일) | 변경 | `startNativeHostServices`, `stopNativeHostServices`, 기록 디렉터리 처리 |
| `lib/runtime/role-supervisor.mjs` | 변경 | 스냅샷 쓰기·회수 공통 함수 분리. bridge 동작은 같음 |
| `lib/runtime/role-bridge.mjs` | 변경 | `recordNativeEvent`(`:204-206`), native `cancel`(`:342-346`)에 정지 호출 |
| `lib/runtime/role-routing.mjs` | 변경 | 보류 상세(`:453-455`), `cleanupDispatches` 회수(`:315-318`), `autoCancelStaleReserved` hook 주입(`:464`) |
| `lib/runtime/role-bridge.mjs` (resume) | 변경 | `:275` `autoCancelStaleReserved` hook 주입 |
| `lib/runtime/role-dispatch-store.mjs` | 변경 | `autoCancelStaleReserved` 선택 인자 `beforeCancel`만. `validateLease`와 키 집합은 변경 없음 |
| lease JSON 형식(v4) | 변경 없음 | native의 non-null `toolAccess`를 이미 받음(`:65-80`, `role-routing.mjs:509`) |
| `lib/runtime/role-dispatch-policy.mjs` | 변경 없음 | 기존 reason 코드만 사용. `:93`은 native event를 이미 포함 |
| `lib/runtime/role-bridge-args.mjs` | 변경 없음 | M1에서 Claude bridge 격리 설정이 동작함 |
| gate 값(`writingGates`, adapter gates) | 변경 없음 | 측정이 바뀐 것이 없음 |
| bridge `record.json` 형식 | 변경 없음 | `client`는 `services.json`에만 씀 |
| bridge 서비스 수명(`finishToolAccess`) | 변경 없음 | 비목표 |
| `codex/agents/arc-tester.md`와 Claude 대응 프로필 | 변경 없음 | J12 |
| `shared/skill/runtime/*` | 변경 | `scripts/update-runtime-assets.mjs`로 복제본 재생성(새 모듈 포함) |
| `lib/installer/runtime-assets.mjs` | 변경 | `RUNTIME_MODULE_PATHS`에 새 모듈 |
| `lib/installer/manifest.mjs` | 변경 없음 | `:60-61`이 `RUNTIME_MODULE_PATHS`에서 목록을 만들어 새 모듈이 자동으로 포함됨 |
| `lib/runtime/bootstrap.mjs` | 변경 | `COOPERATIVE_RUNTIME_MODULES`에 `native-host-service.mjs` 추가. 설치본 activation 해시 검증(`role-routing.mjs:106`) 대상이 되게 함 |
| MANIFEST, installed-layout-golden | 변경 | 생성 스크립트로 재생성 |
| `tests/node/runtime-versions.test.mjs` | 변경 | `:11` baselineHash 갱신, `:21-24` `expectedModules`에 `native-host-service.mjs` 추가 |
| `shared/skill/references/coordination-common.md`, 플랫폼별 렌더 사본 | 변경 | 6.8. 렌더 사본은 생성 스크립트로 재생성 |
| `shared/skill/references/limits-common.md` | 변경 | 6.8 |
| `shared/skill/references/verification-common.md` | 변경 | 6.8 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | 6.8 |
| `tests/node/fixtures/rule-pins.json` | 변경 | 새 규칙 문장 pin 추가. 기존 cleanup pin(`:7319`, `:7337`, `:7420`) 문장은 수정하지 않음 |
| Node 테스트 | 변경 | 8장 |
| `tests/test_arc_policy.py`, `tests/test_claude_payload.py` | 변경 없음 | 관련 표면 문자열 0건. 회귀 실행에 포함 |
| 이전 spec·plan 문서 | 변경 없음 | 기록 문서 |

**A2 해당 근거**
- 저장 상태 형식: native 기록 디렉터리(`host-services.json`, `record.json`, `evidence/`), native lease의 `toolAccess` 사용, `services.json`의 `client`
- runtime 스키마: native `prepare-dispatch` 허용 입력, `result.toolAccess.unavailable`, native terminal `observe` 결과의 `toolAccess`
- 새 CLI 명령: `start-host-service`

## 8. 테스트 전략

| 테스트 | 확인 내용 |
|---|---|
| `role-routing-dispatch` | native 서비스 요청 허용과 그 밖의 거부, `conditions`의 `route.native`, 보류 상세(bridge와 native, `problem` 6종, 경로 미포함) |
| command 테스트 | `start-host-service`의 키 집합, deny 사유, 두 번째 호출 deny, 모든 decision의 출력 키 집합, exit code |
| host-service 테스트 | `persist` 시 `stdout.destroy`와 `unref` 호출(가짜 spawn), `persist` 없을 때 기존 동작, `client` 반환, `services.json`의 `client` |
| launcher | 가짜 `playwright` 패키지 root로 실행해 확인: `maxLifetimeMs` 경과 후 exit 0, 잘못된 인자 exit 2, stdout을 닫은 뒤 생존, 신호와 타이머 중복 시 close 1회 |
| `native-host-service` 새 테스트 | 시작 실패 정리, 정지 순서(회수 → 수집 → 삭제 → `record.json`), `record.json`이 있으면 `null`, `warning` 경로 |
| `role-dispatch-cleanup` | `cleanup-dispatches`, `autoCancelStaleReserved`, native `cancel`의 정지 호출, 중간 소실 뒤 재회수 |
| `role-bridge-run` | native `observe` terminal 결과의 `toolAccess`, bridge 회수 동작 불변 |
| `role-bridge-args.test.mjs` | `:195` 근처에 Claude 대상 Tester+chromium 인자(sandbox network, `allowUnixSockets`, denyRead 없음) |
| `role-bridge-run.test.mjs` | `:1158-1190` 근처에 Claude 대상 chromium 케이스 |
| 생성물 검사 | 복제본, MANIFEST, golden, 해시 |

- 회귀: 전체 Node 테스트와 Python 테스트

## 9. live 확인 (U3)

**사전 조건**
1. 사용자의 별도 승인을 받아 설치본을 이 브랜치 빌드로 갱신하고 Configure를 적용한다. 프로필이 바뀌었으면 새 세션을 쓴다. 진행 중인 워크플로는 `version-transition` 절차를 따른다(pr98-followups R19, R21 H10).
2. 각 호스트에 전역 `playwright@1.65.x`와 chromium 번들이 있어야 한다. Codex 호스트가 별도 머신이면 그 호스트에서도 확인한다.
3. 라우팅 구성: 2026-12-04 현재 활성 구성(rev `db95891d`)의 `arc_tester`는 `codex`이다. 그래서 ②는 이 구성에서 하고, ①과 ③은 `arc_tester`를 `claude`로 바꾼 구성에서 한다. 구성 변경(Configure)은 사용자가 승인한 뒤에만 하고, 활성 bridge dispatch가 없을 때 한다(`coordination-common.md` Shared dispatch rules). 바꾼 뒤에는 새 revision으로 `routing-status`를 다시 확인하고, native 프로필 revision tag가 맞지 않으면 새 세션에서 한다. live를 마치면 원래 구성으로 되돌릴지 사용자에게 확인한다.

**① Claude 호스트 native Tester** (Orchestrator, 라우팅에서 Tester가 claude)
1. `prepare-dispatch`(`toolAccess`는 services만)
2. `start-host-service`
3. native Tester 생성. brief에 `servicesFile`, `client`, `evidenceDir`, localhost URL을 넣는다.
4. `observe` started
5. Tester가 connect, goto, 스크린샷 저장
6. `observe` completed

**② Codex 호스트 native Tester** (사용자 Codex 세션, 라우팅에서 Tester가 codex)
- runtime 명령마다 승격 승인을 받는다.
- Tester가 브라우저 명령마다 승인을 요청할 수 있었는지 기록한다. 요청할 수 없었다면 host-only 보고와 Orchestrator 호스트 검증 기록을 남긴다.

**③ Codex 호스트→Claude bridge Tester** (사용자 Codex 세션, Tester가 claude)
1. `prepare-dispatch`(승격, `toolAccess` services). 보류되면 `toolAccess.unavailable`을 기록한다.
2. `run-dispatch`
3. `observe`
- 원인 후보 4·5 중 어느 쪽인지, 둘 다 재현되지 않았는지 기록한다.

**증거 기준** (각 1회)
- dispatchId, 호스트와 대상 CLI 버전, Playwright 버전
- localhost 페이지 스크린샷 1개 이상: native는 기록 디렉터리의 `evidence/`, bridge는 segment 디렉터리의 `evidence/`
- 서비스 `cleanup:'ok'`, scratch와 hostDir 삭제
- 정리 뒤 호스트에서 `chrome-headless-shell`과 launcher 잔여 프로세스 0개

## 10. 위험

| 위험 | 대응 |
|---|---|
| 분리된 서비스가 고아로 남음 | 6.6의 네 호출 지점, `cleanup-dispatches` 재회수, launcher 최대 수명 |
| lock 안에서 정지와 증거 수집을 해 다른 명령이 지연됨 | 회수는 서비스 1개당 `graceMs`+500ms 상한, 증거는 `EVIDENCE_LIMITS` 상한, lock 재시도는 기존 규칙 |
| stdout `EPIPE`로 launcher가 종료됨 | `stdout` error 무시, 첫 줄 뒤 쓰기 없음, launcher 테스트와 ①로 확인 |
| native 클라이언트가 격리되지 않음 | `route.native` 조건 문구와 문서에 명시(반목표) |
| Codex 하위 Tester가 승인을 요청하지 못함 | 기존 host-only 경로, ②에서 기록 |
| 브라우저가 모든 loopback 포트에 접근, wsEndpoint 무인증 | 기존 조건 유지 |
| live가 사용자 세션과 설치본 갱신에 의존 | 9장 사전 조건. 결과가 나오기 전까지 수용 보류 |
| PID 재사용 | 스냅샷 start time 대조(기존 `reapHostServiceGroup`) |

## 11. 수용 기준

| AC | 내용 | 검증 |
|---|---|---|
| AC1 | native `prepare-dispatch`는 6.1의 정확한 `toolAccess`만 허용하고 그 밖은 `permission_scope_unverified`. 허용 시 `conditions`에 서비스 조건과 `route.native` 포함 | 단위 |
| AC2 | 서비스 preflight 보류 시 `result.toolAccess.unavailable`에 6.2의 `problem`이 들어가고, 경로·버전 문자열은 없으며, `reasons`는 바뀌지 않음(bridge와 native) | 단위 |
| AC3 | `start-host-service`의 입력·출력 키 집합이 6.3과 정확히 같음. 모든 deny 조건과 두 번째 호출 deny. Codex 호스트에서 승격이 없으면 `host_sandbox_blocked` | 단위(command), 문서 |
| AC4 | `persist`가 있으면 CLI 종료 뒤에도 서비스가 살아 있고 connect 성공. 없으면 bridge 동작이 같음 | 단위 + live ① |
| AC5 | launcher가 `maxLifetimeMs` 뒤 exit 0, 잘못된 인자 exit 2, `EPIPE`에도 생존, close 1회 | 단위 |
| AC6 | 6.6의 네 경로 모두 회수 → 수집 → 삭제 → `record.json` → lease 순서. `record.json`이 있으면 다시 정리하지 않음. `warning`이어도 terminal로 씀 | 단위 |
| AC7 | `services.json`의 Playwright 항목에 `client:{packageJson, name}`(bridge와 native). bridge `record.json`은 불변 | 단위 |
| AC8 | Claude 대상 Tester+chromium의 bridge 인자와 실행 케이스 추가 | 단위 |
| AC9 | 복제본, MANIFEST, golden, 해시, 렌더 사본, `rule-pins.json` 일치 | 생성물 검사 |
| AC10 | 6.8 문서가 두 언어로 같은 의미 | 리뷰 |
| AC11 | live ① 통과(9장 증거 기준) | live |
| AC12 | live ② 통과. 승인 요청 가능 여부를 기록하고, 불가하면 host-only 경로의 스크린샷과 정리 증거를 남김 | live |
| AC13 | live ③ 통과. Q2 원인 결론(재현 여부와 해당 후보)을 기록 | live |
| AC14 | 전체 Node 테스트와 Python 테스트 통과 | 회귀 |

## 12. 결정 기록

**사용자 결정 (원문)**
- U1 접근: "A. 새 runtime 명령 (권장)"
  - 기각: B(브라우저 비격리, 정리를 Tester에 맡김), C(native 조건 불충족), D(gate 보장 불가)
  - 결과: 6.3–6.6, A2
- U2 Codex native 접속 차단 시: "가. 명령마다 승인 (권장)"
  - 기각: 나(Orchestrator 대리 실행. 독립성이 약해지고 왕복이 늘어남). 승인을 요청할 수 없을 때는 기존 host-only 규칙이 남는다.
  - 결과: J8, AC12
- U3 live 범위: "가. 세 가지 모두 (권장)"
  - 기각: 나(①만 하고 나머지는 머지 후. Q2 확인이 머지 뒤로 밀림)
  - 결과: 9장, AC11–13, 머지 전 설치본 갱신 의존
- 측정 승인: "M1 실행 승인", "재설치 후 M1 계속", "M3 실행 승인", "1회 더 실행"
- 시작 확인: "이대로 시작"
- 실행 대상: "현재 브랜치 (PR #98에 추가)"

**author judgment**

| ID | 결정 | 기각한 대안 / 이유 | 결과 |
|---|---|---|---|
| J1 | 서비스 수명을 native lease에 묶음. 시작은 새 명령 하나, 정지는 terminal 경로와 회수 | 독립 서비스 ID(수명·정리 체계 중복), 정지 전용 명령(terminal event와 중복) | 6.3, 6.6 |
| J2 | native는 services만 허용, bridge 전용 mechanism과 preflight 생략 | 전체 `effectiveGrants` 적용(native에 의미 없음) | 6.1 |
| J3 | native scratch `/private/tmp/arc-native-<id8>/`, 기록 `<anchorHome>/arc-role-dispatch-native/<dispatchId>/` | worktree segment 디렉터리(`cleanup-dispatches`가 다른 cwd에서 찾지 못함), lease 디렉터리 안(lease 목록·정리와 섞임) | 6.3, 6.6 |
| J4 | 보류 상세는 `result.toolAccess.unavailable` | `reason()` 확장(`RELEASE_CONDITIONS` 계약 변경), 새 reason 코드 | 6.2 |
| J5 | `client`를 `services.json`에 기록 | 문서 안내만(Tester가 `npm root -g`를 직접 해결), endpoint에 포함(`record.json`까지 바뀜) | 6.5 |
| J6 | launcher 인자로 최대 수명 = `timeoutMinutes` | 별도 감시 프로세스(새 상주 프로세스) | 6.4 |
| J7 | Claude bridge+chromium 테스트 추가 | — | AC8 |
| J8 | Codex native는 명령마다 승인, 불가하면 기존 host-only | — | 6.7 |
| J9 | `services.json`·`evidence/`는 runtime이 만들고 Tester는 읽기·쓰기만 | Tester가 생성(Codex sandbox 쓰기 미확인) | 6.3 |
| J10 | native 서비스는 chromium만 | cdp 포함(요청 범위 밖, launcher가 없어 수명 제한 불가) | 6.1 |
| J11 | `route.native` 고정 조건 | 문서만(결과에서 비격리 사실이 보이지 않음) | 6.1 |
| J12 | Tester 프로필 변경 없음, 안내는 참조 문서와 brief | 프로필 변경(Configure·새 세션·pin 영향) | 6.7 |
| J13 | 새 reason 코드 없음 | 전용 코드(정책 표 변경) | 6.3 |
| J14 | native terminal 직전에 lock 안에서 정지, 실패해도 terminal로 씀 | lock 밖 정지(중복 회수 경쟁), 실패 시 terminal 거부(operator event 차단) | 6.6 |
| J15 | `start-host-service` 재호출은 deny | 재생 응답(상태 판정 복잡), 재시도 허용(부분 변경 위에서 다시 시작) | 6.3 |

**이미 답한 항목**
- Claude bridge 격리 설정은 바꾸지 않는다(M1).
- Codex sandbox는 loopback connect를 차단한다(M3).
- lease version은 바꾸지 않는다(7장).
- `role-dispatch-policy.mjs`와 Python 테스트는 바꾸지 않는다(7장).

## 개정 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| v1 | 2026-12-04 | 승인본 (sha256 `75ba103e…47e1`) |
| v2 | 2026-12-04 | plan 작성 중 확인한 파일 표 정정(Orchestrator): `bootstrap.mjs`·`runtime-versions.test.mjs` 모듈 목록 추가, `manifest.mjs` 변경 없음, resume 경로(`role-bridge.mjs:275`) hook 추가, `coordination-common.md:132` 덧붙이기 방식. 새 제품 결정 없음 |

## 13. 미결

- 사용자 결정: 없음
- 실행 결과 대기
  - live ①②③
  - 설치본 갱신 승인(별도)
  - ②에서 Codex 하위 Tester의 승인 요청 가능 여부
- 남은 미확인: launcher의 `EPIPE` 무시가 실제 chromium 로그 경로에서도 충분한지. AC5와 live ①로 확인한다.
- 남은 위험: J14(lock 안 정지)의 지연 영향은 수치로 측정하지 않았다. 상한 근거만 있다.
