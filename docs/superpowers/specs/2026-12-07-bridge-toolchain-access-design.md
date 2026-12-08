# bridge 툴체인 접근 spec (호스트 캐시 읽기 재사용 + scratch 쓰기)

- 상태: v0.2 (v0.1 승인 후 M1 측정 결과 반영 개정, 승인 대기)
- workflow: `tester-toolchain-access`
- 대상: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/bridge-toolchain-access`, base `4d9135385ace0dabd99acbe3c923571bc7e3ecb0`
- 경로·깊이·위험: Architectural, Architectural plan, high
- 측정 환경 (S0·S1, 2026-12-07): Darwin 27.2.0, codex-cli 0.174.0(`codex sandbox` seatbelt), claude 2.1.337(`claude -p`), Gradle 9.7.1 wrapper, JUnit Jupiter 6.0.3
- 관계: `docs/superpowers/specs/2026-11-24-bridge-sandbox-tool-access-design.md`(이하 "기존 spec")의 M2·M3·M5를 확장한다. 기존 spec 4.2 `caches` 행의 "GRADLE_USER_HOME, `~/.m2`, CARGO_HOME, GOMODCACHE는 옮기지 않는다"(L171)와 env 값 규칙(L176)은 이 spec이 대체한다(결정 기록 D-U1, J11). 기존 spec 파일은 고치지 않는다.

## 1. 배경과 측정 근거

### 1.1 문제
- Codex bridge Tester에서 Gradle이 `~/.gradle`에 쓰지 못해 실패했다. 같은 작업을 Codex Implementer가 하면 성공했다.
- Gradle에만 해당하는 문제가 아니다. 다른 툴체인도 홈 아래 캐시·배포판·lock에 쓰기 때문에 같은 차이가 생긴다.

### 1.2 현재 동작 (코드 근거)
- `lib/runtime/tool-access.mjs:15-23`: bridge `arc_tester`의 기본 부여는 `network:'loopback'`이다.
- `tool-access.mjs:194`: Codex adapter는 `network !== null`, `paths`, `unixSockets` 중 하나라도 있으면 `codexProfile`을 붙인다.
- `lib/runtime/role-bridge-args.mjs:288-303`: profile mode는 `sandbox_mode` 대신 `permissions.arc_bridge.extends=":workspace"`와 filesystem 표를 쓴다.
  - 쓰기 항목은 `grants.paths`에서만 나온다(:252-255).
  - `TOOL_PATHS`는 `{}`이다(tool-access.mjs:31).
- 기존 spec SX1(L43): legacy `sandbox_workspace_write.*`는 profile에서 무시된다.
- profile mode가 아닌 Codex 쓰기 역할은 `-c sandbox_mode="workspace-write"`만 넘긴다(role-bridge-args.mjs:303). 그래서 사용자 `[sandbox_workspace_write] writable_roots`·`network_access`를 그대로 물려받는다.
- `caches` preset에는 Gradle·Maven·Cargo·Go module cache 이동이 없다(tool-access.mjs:41-45).
- `renderEnv`는 preset 사이 env 키가 겹치면 throw한다(:333). `daemon-off`가 이미 `GRADLE_OPTS`를 쓴다(:47).
- Grok·Gemini는 always gate가 `unmeasured`/`held`라 `effectiveGrants`가 null이다(:216-217, :275). 그래서 env preset이 적용되지 않는다.
- Claude 프로젝트 설정의 `sandbox` 키는 쓰기 역할 dispatch를 보류시킨다(role-observe.mjs:426-440, role-routing.mjs:508-510). 사용자 수준 설정은 검사하지 않는다.
- 명시한 `toolAccess`는 Tester 기본 부여를 대체한다(role-routing.mjs:473-488, coordination-common.md:201).
- lease는 `validateToolAccess`로 `toolAccess`를 다시 검증한다(role-dispatch-store.mjs:73).
- `prepare-dispatch` 결과 객체는 `command.mjs`에서 필드를 거르지 않고 그대로 출력된다(`command.mjs:84`, `shape=result=>result`).

### 1.3 측정 요약 (Orchestrator가 host에서 측정, 2026-12-07, 커밋 없음)

| ID | 조건 | 결과 | 판정 |
|---|---|---|---|
| S0-1 | Codex 0.174.0 `workspace-write` + 사용자 config | `~/.gradle` 쓰기 성공 | 사용자 `writable_roots`가 적용됨 |
| S0-2 | S0-1 + `-c sandbox_workspace_write.writable_roots=[]` `-c sandbox_workspace_write.network_access=false` | `~/.gradle` 쓰기 거부 | 사용자 추가 권한을 CLI로 무력화할 수 있음 |
| S0-3 | Codex `arc_bridge` profile + loopback (buildCodexArgs, arc_tester, DEFAULT_TESTER_ACCESS) | `~/.gradle` 거부, scratch 쓰기 성공 | 원인 확정: 사용자 `writable_roots`는 sandbox mode인 Implementer에만 적용됨 |
| S0-Claude | Claude 2.1.337, ARC Tester settings | `~/.gradle` 쓰기 거부 | Claude도 같은 문제 |
| S0-config | 사용자 `~/.codex/config.toml` | `[sandbox_workspace_write]`에 `writable_roots`·`network_access` 키가 있음 (값은 읽지 않음) | – |
| S1-a | Codex profile + loopback, Gradle 9.7.1 wrapper 최소 프로젝트, 기본 env | `FileNotFoundException …gradle-9.7.1-bin.zip.lck (Operation not permitted)` | 현장 오류 재현 |
| S1-b | + `GRADLE_USER_HOME=<S>/cache/gradle`, `GRADLE_RO_DEP_CACHE=~/.gradle/caches`, shim 없음 | `UnknownHostException: services.gradle.org` | wrapper 배포판 재사용 수단이 필요함 |
| S1-c/d | + shim (`<S>/cache/gradle/wrapper/dists/gradle-9.7.1-bin/<hash>/` 실제 디렉터리, `gradle-9.7.1` → 호스트 압축 해제본 symlink, 빈 `gradle-9.7.1-bin.zip.ok`) | `./gradlew test --offline` BUILD SUCCESSFUL, 약 4초. daemon 끔·켬 모두. JUnit 테스트와 loopback `ServerSocket` 테스트 모두 PASSED. scratch `modules-2`는 메타데이터 44K뿐(jar는 RO cache에서 읽음) | Codex Gradle 방식 성립 |
| S1-note | 같은 실행 | "Could not start the FSEvents stream" 경고(무해). 실행 중 호스트 `~/.gradle` 변경은 미리 떠 있던 무관한 호스트 daemon 때문으로 확인 | – |
| 미측정 | Claude S1, Kotlin, Maven, Go, Cargo, .NET, Bundler, Deno, Grok·Gemini 전부 | – | 7절 gate |

## 2. 목표, 비목표, 금지

### 2.1 목표
1. 캐시가 미리 채워진 호스트에서 bridge Implementer와 Tester가 같은 툴체인 테스트를 같은 방식으로 실행한다. 호스트 캐시에는 쓰지 않는다.
2. 툴체인별 접근을 dispatch마다 `envPresets`로 요청한다. `prepare-dispatch`는 빠진 preset을 제안만 한다.
3. Implementer와 Tester의 파일·네트워크 범위는 ARC가 부여한 것만으로 정해진다. 사용자가 CLI 설정에 넣은 추가 권한은 반영하지 않는다(U4).
4. 툴체인별 결과를 adapter마다 측정 gate 값(pass/conditional/held)과 버전·날짜로 기록한다.

### 2.2 비목표
- 의존성 설치·원격 fetch를 sandbox 안에서 하는 것. 이것은 계속 host 전용이다(coordination-common "Bridge tool access").
- 호스트 캐시 쓰기 경로를 실제로 등록하는 것. `TOOL_PATHS` ID는 0개로 유지하고, 등록은 별도 측정과 승인으로 한다.
- Grok·Gemini에서 preset을 동작시키는 것. 두 플랫폼의 gate는 지금 값 그대로 둔다.
- Android, sbt, Bazel, Xcode/DerivedData, SwiftPM, CocoaPods, pnpm/yarn berry install 지원.
- `--offline`처럼 명령줄 플래그를 자동으로 붙이는 것.

### 2.3 금지
- sandbox 안 프로세스가 호스트 툴체인 홈의 설정·실행 지점(init 스크립트, 설정 파일, `bin/`)에 쓸 수 있게 되는 변경.
- 제안(`toolAccessSuggestion`)을 lease나 실행에 자동으로 적용하는 것.
- 측정하지 않은 항목을 문서에 "동작한다"고 쓰는 것.
- 새 reason code. 기존 `invalid_request`와 `permission_scope_unverified`만 쓴다.

## 3. 결정 요약
자세한 내용은 15절 결정 기록에 있다.
- U1 방식: 호스트 캐시는 읽기 전용, 쓰기는 scratch. 툴체인별 env preset과 Gradle wrapper dists shim을 쓴다. 호스트 쓰기 경로 등록(B)은 틀만 만든다.
- U2 B 범위: 규칙·검증·FORBIDDEN 보강까지. 등록 ID는 0개다.
- U3 활성화: dispatch마다 `envPresets`를 요청한다. `prepare-dispatch`는 marker로 빠진 preset을 제안만 한다. Implementer와 Tester 모두에 적용한다.
- U4 사용자 추가 권한: ARC가 부여한 권한만 인정한다.
  - Codex sandbox mode에서는 무력화 인자 두 개를 넘긴다.
  - Claude·Grok·Gemini는 G8로 측정한 뒤, 사용자 설정이 범위를 넓히면 보류한다.
- U5: `domains` 모드에서 툴체인 자격 증명 파일 읽기를 거부한다.
- U6: S0·S1은 측정을 마쳤다. 나머지 툴체인은 측정 gate로 둔다.

## 4. 계약

### 4.1 env preset 추가 (`TOOL_ENV_PRESETS`)
- `REQUESTABLE_ENV_PRESETS`에 다음 7개를 더한다: `gradle`, `maven`, `go`, `cargo`, `dotnet`, `bundler`, `deno`.
- 결과 순서: `['bundler','cargo','ci','daemon-off','deno','dotnet','go','gradle','maven','polling']`.
- `ALWAYS_ENV_PRESETS`는 `base`·`caches` 그대로다.
- `roleAccess`는 바꾸지 않는다. preset은 `arc_implementer`·`arc_tester` 모두 요청할 수 있다(U3).

| id | env 키와 값 | scratch 준비(4.4) | network 요구(4.3) |
|---|---|---|---|
| `gradle` | `GRADLE_USER_HOME=<S>/cache/gradle`, `GRADLE_RO_DEP_CACHE=<H:gradle>/caches` | Gradle shim + `gradle.properties` | `loopback` |
| `maven` | `MAVEN_OPTS=-Dmaven.repo.local=<S>/cache/m2 -Dmaven.repo.local.tail=<H:m2>/repository`, `MAVEN_USER_HOME=<S>/cache/maven` | Maven wrapper shim | 없음 |
| `go` | `GOFLAGS=-mod=readonly`, `GOPROXY=off`, `GOTOOLCHAIN=local` | 없음 | 없음 |
| `cargo` | `CARGO_HOME=<S>/cache/cargo`, `CARGO_NET_OFFLINE=true` | Cargo shim | 없음 |
| `dotnet` | `DOTNET_CLI_HOME=<S>/cache/dotnet`, `NUGET_PACKAGES=<H:nuget>`, `NUGET_HTTP_CACHE_PATH=<S>/cache/nuget-http`, `DOTNET_CLI_TELEMETRY_OPTOUT=1`, `DOTNET_NOLOGO=1`, `DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1`, `MSBUILDDISABLENODEREUSE=1` | 없음 | 없음 |
| `bundler` | `BUNDLE_USER_CACHE=<S>/cache/bundle`, `BUNDLE_USER_PLUGIN=<S>/cache/bundle-plugin`, `GEM_SPEC_CACHE=<S>/cache/gem-spec` | 없음 | 없음 |
| `deno` | `DENO_DIR=<S>/cache/deno` | 없음 | 없음 |

- 새 preset끼리, 그리고 기존 preset과 env 키가 겹치지 않는다. `gradle`은 `GRADLE_OPTS`를 쓰지 않는다(J3). 따라서 `gradle`과 `daemon-off`를 함께 요청할 수 있다.
- env 이름 규칙 `^[A-Za-z_][A-Za-z0-9_]*$`는 그대로다.
- Go는 GOMODCACHE를 옮기지 않는다. 호스트 module cache를 기본 위치에서 읽는다. `GOCACHE`는 이미 `caches`에서 `<S>`로 옮겨져 있다.

### 4.2 `<H:id>` 호스트 경로 토큰
- 값 문법은 기존 spec L176을 대체한다. env 값은 고정 문자열에 `<S>`와 `<H:id>`를 0개 이상 섞은 것이다.
  - 토큰 정규식: `<H:([a-z][a-z0-9-]*)>`
  - id는 아래 `TOOL_HOST_PATHS` 표에 있어야 한다.
  - 표에 없는 id나 그 밖의 `<…>` 형태는 데이터 오류다. 모듈 테스트에서 실패해야 한다.

| id | 우선 env | 기본값 | 쓰는 preset |
|---|---|---|---|
| `gradle` | `GRADLE_USER_HOME` | `~/.gradle` | `gradle` |
| `m2` | (없음) | `~/.m2` | `maven` |
| `cargo` | `CARGO_HOME` | `~/.cargo` | `cargo` |
| `nuget` | `NUGET_PACKAGES` | `~/.nuget/packages` | `dotnet` |

- 해석(동기, `resolveHostPaths({env, userHome})`):
  - 입력은 dispatch에 넘어온 호스트 env다. prepare에서는 `context.env`, supervisor에서는 `cliEnv`다.
  - 우선 env 값이 있으면 그것을 쓰고, 없으면 `~/`를 `userHome`으로 바꾼 기본값을 쓴다.
  - 하위 프로세스(`go env` 등)는 실행하지 않는다.
- 검증(비동기 preflight `hostPathPreflight`, Codex·Claude adapter `preflight` 목록에 추가). 부여된 preset이 참조하는 각 토큰은 다음을 모두 만족해야 한다. 하나라도 어기면 `permission_scope_unverified`다.
  1. 절대 경로이고 `path.resolve(value) === value`.
  2. 문자가 `[A-Za-z0-9._/@+-]` 안에만 있다. `MAVEN_OPTS` 공백 분리를 지키기 위해서다.
  3. `realpath(value) === value`. 경로 구성요소에 symlink가 없어야 한다.
  4. 존재하는 디렉터리다.
  5. 홈 자체가 아니고, CLI home과 어느 방향으로도 포함 관계가 아니다.
  6. `FORBIDDEN.write`·`readWhenExternal` 항목 안(같거나 하위)에 있지 않다. 반대로 토큰 경로 아래에 그런 항목이 있는 것은 허용한다(예: `~/.gradle/gradle.properties`). 그 항목은 계속 쓰기 금지이고 `domains` 모드에서는 읽기도 거부된다.
- prepare와 supervisor는 같은 함수를 쓴다. 두 시점의 해석 결과가 다르면 supervisor 검증이 실패한다(기존 preflight 재검증 흐름).
- `renderEnv(presetIds, scratch, hostPaths)`: `<S>`와 `<H:id>`를 치환한다. 필요한 `hostPaths[id]`가 없으면 throw한다.

### 4.3 preset의 network 요구
- `TOOL_ENV_PRESET_NETWORK = {gradle: 'loopback'}`. Gradle daemon과 클라이언트가 loopback으로 통신하기 때문이다(S1).
- 검증 단계는 network를 자동으로 올리지 않는다. `gradle` + `network:null` 요청도 유효하다.
- G1c 결과(2026-12-08, Codex 0.174.0): `gradle` + `network:null`(sandbox mode + 무력화)은 daemon 켬·`--no-daemon` 모두 `java.net.SocketException: Operation not permitted`로 실패한다. Gradle은 `--no-daemon`에서도 loopback이 필요하다. 이 조합은 유효한 요청으로 남기되 조건 문구에 적고, 제안(4.7)이 loopback을 올린다.
- 제안(4.7)만 network를 `null`에서 `loopback`으로 올린다.

### 4.4 scratch 준비 (shim) 계약
- 함수: `prepareToolchainScratch({scratch, grants, hostPaths, io})` (tool-access.mjs).
  - 호출 위치: role-supervisor.mjs의 `scratchIo.create` 성공 직후(현재 :714). `scratchIo`에 `prepare`로 주입할 수 있게 한다.
  - 실패하면 `earlyFailure('execution_failed')`.
- 공통 규칙:
  - 호스트에는 아무것도 쓰지 않는다.
  - 새 디렉터리는 0700, 새 파일은 0600이다.
  - symlink 대상은 해당 `<H:id>` 아래의 realpath여야 한다. 아니면 그 항목을 건너뛴다.
  - 호스트 항목을 읽지 못하면 건너뛴다(실패 아님).
  - 항목은 preset마다 최대 64개다.
  - scratch 삭제는 기존 `removeScratch`를 쓴다. 이 함수는 symlink를 따라가지 않는다(tool-access.mjs:439, `fsp.rm`).
  - `collectEvidence`는 `<S>/evidence`만 읽으므로 shim은 증거로 수집되지 않는다(:496).
- `gradle`:
  1. `<H:gradle>/wrapper/dists/<name>/<hash>/`를 순회한다. 조건:
     - `<name>`은 `^gradle-[A-Za-z0-9.+-]+-(bin|all)$`, `<hash>`는 `^[a-z0-9]+$`.
     - 각 디렉터리는 lstat 기준 실제 디렉터리.
  2. 그 안의 `<dist>`가 `^gradle-[A-Za-z0-9.+-]+$`이고, `<hash>/<dist>/`가 실제 디렉터리이며, `<hash>/<name>.zip.ok`가 일반 파일인 경우에만 다음을 만든다.
     - 실제 디렉터리 `<S>/cache/gradle/wrapper/dists/<name>/<hash>/`
     - 그 안에 `<dist>` → 호스트 `<hash>/<dist>` realpath를 가리키는 symlink
     - 빈 `<name>.zip.ok`
  3. `<S>/cache/gradle/gradle.properties`를 정확히 다음 두 줄로 쓴다. 효과는 미측정이다(G1b).
     ```
     org.gradle.vfs.watch=false
     kotlin.compiler.execution.strategy=in-process
     ```
- `maven`: `<H:m2>/wrapper/dists/<name>/<hash>/<dist>`를 같은 방식으로 `<S>/cache/maven/wrapper/dists/…`에 symlink한다.
  - `<name>`은 `^apache-maven-[A-Za-z0-9.+-]+-bin$`, `<dist>`는 `^apache-maven-[A-Za-z0-9.+-]+$`.
  - `.ok` 표식은 쓰지 않는다. mvnw가 배포판을 판정하는 방식과 이 배치가 동작하는지는 미측정이다(G2). G2가 실패하면 maven shim을 빼고 조건 문구에 "mvnw 미지원"을 적는다.
- `cargo`: `<H:cargo>/registry`와 `<H:cargo>/git`이 실제 디렉터리면 `<S>/cache/cargo/registry`, `<S>/cache/cargo/git`을 각각 그쪽으로 symlink한다. 미측정이다(G4). Cargo가 symlink를 따라 호스트에 쓰려 하면 sandbox가 거부하고 G4는 held가 된다.
- 다른 preset은 scratch 준비가 없다.

### 4.5 요청 검증
- `validateToolAccess`의 형태와 키 집합은 그대로다. 바뀌는 것은 `envPresets` 허용값뿐이다(4.1).
- 각 preset의 gate 메커니즘은 `env.<id>`다(4.6). 판정 순서는 기존 spec 5.4 그대로다.
  - gate가 pass/conditional이 아니면 `permission_scope_unverified`.
  - conditional이면 `toolAccess.conditions[]`에 드러낸다.
- lease 형식은 바뀌지 않는다. 새 id는 기존 `envPresets` 배열 값이다(J4).

### 4.6 gate 초기값 (`TOOL_ACCESS_GATES` 추가분)
- `writingGates`에 새 키를 `unmeasured`로 더한다. Codex·Claude adapter에서 측정값으로 덮어쓴다.
- Grok(`uniformGates('unmeasured')`)과 Gemini(`uniformGates('held')`)는 키 목록을 따라 자동으로 같은 값을 받는다.

| 메커니즘 | codex | claude | grok | gemini | 근거 |
|---|---|---|---|---|---|
| `env.gradle` | conditional | unmeasured → G1 | unmeasured | held | S1-c/d |
| `env.maven` | unmeasured → G2 | unmeasured → G2 | unmeasured | held | – |
| `env.go` | unmeasured → G3 | unmeasured → G3 | unmeasured | held | – |
| `env.cargo` | unmeasured → G4 | unmeasured → G4 | unmeasured | held | – |
| `env.dotnet` | unmeasured → G5 | unmeasured → G5 | unmeasured | held | – |
| `env.bundler` | unmeasured → G6 | unmeasured → G6 | unmeasured | held | – |
| `env.deno` | unmeasured → G7 | unmeasured → G7 | unmeasured | held | – |

- `env.gradle`의 Codex 조건 문구(영문, 코드에 둠):
  "host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon (G1c); scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin builds unmeasured, G1b)".
  v0.2: G1b·G1c 결과로 고친 문구다. Claude `env.gradle`도 같은 문구를 쓴다(G1).
- 구현이 끝났을 때 Codex·Claude 열에 `unmeasured`가 남으면 안 된다(U6, AC12).
  - 값을 바꿀 때는 기존 주석 형식(`// <CLI 버전>, <날짜>, <측정 ID>`)으로 근거를 남긴다.
  - 호스트에 툴체인이 없어 측정하지 못하면 `held`로 두고 주석에 "toolchain not installed"를 적는다.

### 4.7 `toolAccessSuggestion` (`prepare-dispatch` 출력 추가)
- 대상: route가 `bridge`이고 role이 `arc_implementer`·`arc_tester`이며, 결과에 reason이 없는(allow) 경우에만 계산한다. native route, 다른 역할, hold·deny에서는 필드가 없다.
- marker 검사(J8):
  - 위치: worktree 루트(`resolveWorktree(context.cwd).realpath`)와 `context.cwd`에서 `readdir` 1단계만 본다.
  - 이름만 일치시키고, 파일 내용 파싱이나 재귀는 하지 않는다.
  - 읽기에 실패하면 제안을 만들지 않는다. 오류가 아니다.

| marker (이름) | preset |
|---|---|
| `gradlew`, `build.gradle`, `build.gradle.kts`, `settings.gradle`, `settings.gradle.kts` | `gradle` |
| `pom.xml`, `mvnw` | `maven` |
| `go.mod` | `go` |
| `Cargo.toml` | `cargo` |
| `*.csproj`, `*.fsproj`, `*.sln` | `dotnet` |
| `Gemfile` | `bundler` |
| `deno.json`, `deno.jsonc` | `deno` |

- 계산 절차:
  1. 기준 부여를 정한다. 명시 `toolAccess`가 있으면 그것(정규화 값), 기본 부여가 적용됐으면 `DEFAULT_TESTER_ACCESS`, 둘 다 아니면 `{network:null, domains:[], unixSockets:[], paths:[], services:[], envPresets:[]}`이다.
  2. marker로 필요한 preset 가운데 기준 `envPresets`에 없는 것을 고른다. 대상 플랫폼 gate가 pass/conditional이면 `missingEnvPresets`에, 아니면 `unavailable`에 gate 값과 함께 넣는다.
  3. `toolAccess`는 기준 부여에 `missingEnvPresets`를 더한 값이다(정렬). 더한 preset이 4.3의 network를 요구하고 기준 network가 `null`이면 `loopback`으로 올린다. `missingEnvPresets`가 비면 `toolAccess`는 `null`이다.
  4. `missingEnvPresets`와 `unavailable`이 모두 비면 필드를 넣지 않는다.
- 형태:
  ```json
  "toolAccessSuggestion": {
    "markers": [{"path": "gradlew", "envPreset": "gradle"}],
    "missingEnvPresets": ["gradle"],
    "toolAccess": {"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": ["gradle"]},
    "unavailable": [{"envPreset": "cargo", "gate": "unmeasured"}]
  }
  ```
  - `markers[].path`는 worktree 루트 기준 상대 경로다.
  - 배열은 정렬한다(`markers`는 path 순).
- 제안은 lease, `toolAccess.conditions`, 실행 인자에 영향을 주지 않는다. Orchestrator가 제안을 쓰려면 새 `prepare-dispatch`에 명시 `toolAccess`로 요청한다.
- `toolAccessDefault` 의미는 바뀌지 않는다.

### 4.8 `FORBIDDEN` 추가 (U2, U5)
- `externalReads`에 다음 파일을 더한다. 이 목록은 `FORBIDDEN.write`에도 펼쳐져 들어가므로 쓰기 금지와 `domains` 모드 읽기 거부가 함께 적용된다.
  - `~/.gradle/gradle.properties`
  - `~/.m2/settings.xml`, `~/.m2/settings-security.xml`
  - `~/.cargo/credentials.toml`, `~/.cargo/credentials`
  - `~/.nuget/NuGet/NuGet.Config`
  - `~/.gem/credentials`
  - `~/.bundle/config`
- `FORBIDDEN.write`에만 더하는 항목:
  - 디렉터리: `~/.gradle/init.d`, `~/.cargo/bin`, `~/.rustup`, `~/.sbt`, `~/.nuget/NuGet`
  - 파일: `~/.gradle/init.gradle`, `~/.gradle/init.gradle.kts`, `~/.mavenrc`, `~/.cargo/config.toml`, `~/.gemrc`
- 적용 위치는 기존 그대로다.
  - Codex `domains`: `readWhenExternal` → filesystem `"none"`.
  - Claude `domains`: `denyRead` + `Read(...)` deny.
  - `FORBIDDEN.write`: `protectedWriteOverlap`, 4.9 검증, 4.2 규칙 6.

### 4.9 `TOOL_PATHS` 등록 규칙 (틀만, ID 0개)
- `TOOL_PATHS`는 `{}`로 유지한다. 기존 spec 4.3 규칙에 다음을 더한다. 검증 함수 `validateToolPaths(toolPaths, {forbidden, hostPaths, userHome, homes})`를 두고, 테스트에서 주입한 표로 실행한다.
  1. 값은 `TOOL_HOST_PATHS` 루트 아래의 엄격한 하위 디렉터리여야 한다(예: `<H:gradle>/caches/<sub>`). 루트 자체는 lock 파일을 두므로 거부한다.
  2. `FORBIDDEN.write`·`readWhenExternal`과 어느 방향으로든 겹치면 거부한다.
  3. 설정·실행 지점은 거부한다: 툴체인 루트의 `init.d`, `bin`, `wrapper`, `*.properties`, `config*`, `settings*`, `credentials*`.
  4. 기존 규칙(절대 realpath, symlink 거부, 홈·CLI home 겹침 거부)은 그대로다.
- ID를 추가하려면 해당 툴체인 측정과 별도 사용자 승인이 필요하다(U2).

### 4.10 사용자 추가 권한 정책 (U4: ARC가 부여한 권한만 인정)
- Codex:
  - `buildCodexArgs`가 쓰기 역할(`permissions.sandboxMode === 'workspace-write'`)을 profile mode가 아닌 sandbox mode로 실행할 때, `-c sandbox_mode="workspace-write"` 바로 뒤에 다음을 넘긴다. S0-2에서 측정한 형태다.
    ```
    -c sandbox_workspace_write.writable_roots=[]
    -c sandbox_workspace_write.network_access=false
    ```
  - `exec resume`에도 같은 settings가 붙는다.
  - profile mode는 legacy 키를 이미 무시하므로(SX1) 바꾸지 않는다.
  - 읽기 전용 역할은 바꾸지 않는다.
  - observe의 `sandboxMode` 대조(role-observe.mjs:183)는 type만 보므로 바꾸지 않는다.
- Claude, Grok, Gemini: G8에서 사용자 수준 설정이 ARC가 정한 쓰기·네트워크 범위를 넓히는지 측정한다. 결과에 따라 다음과 같이 한다.

| 결과 | 동작 |
|---|---|
| 넓힘 | `prepare-dispatch`가 쓰기 역할(bridge `arc_implementer`·`arc_tester`)에서 사용자 설정에 넓히는 키(G8에서 확정한 목록)가 있으면 `permission_scope_unverified`로 보류한다. 위치는 Claude 프로젝트 설정 검사(role-routing.mjs:508-510)와 같은 지점이다 |
| 넓히지 않음 | 변경 없음 |
| 측정 불가 | "넓힘"과 같이 처리한다(D-U7). 넓히는 것으로 알려진 키가 사용자 설정에 실제로 있을 때만 보류한다 |

- 검출 대상:
  - Claude: 사용자 수준 settings(`~/.claude/settings.json`, Claude CLI home의 `settings.json`)의 `sandbox` 하위 키.
  - Grok: 사용자 config의 `sandbox*` 테이블(grok-sandbox.mjs:34-36 판정 재사용).
  - Gemini: 사용자 sandbox 프로필 선택(`SEATBELT_PROFILE` env, 사용자 settings의 sandbox 항목).
  - 정확한 키 목록은 G8 결과로 이 spec에 적은 뒤 구현한다.
- G8 결과(2026-12-08, v0.2):
  - Codex(G8-codex): 무력화 인자로 사용자 `writable_roots=["~/.gradle"]`·`network_access=true`가 무효가 됨을 확인했다(worktree·`<S>` 쓰기 성공, `~/.gradle` 쓰기 거부, 외부 DNS 거부). 4.10 Codex 계약 유지.
  - Claude·Grok·Gemini: 모두 **측정 불가**. Claude는 임시 `CLAUDE_CONFIG_DIR`에서 로그인 정보가 따라오지 않고(Not logged in), Grok·Gemini는 사용자 실제 config를 바꿔야만 측정할 수 있다. 측정 시점 사용자 설정에는 세 플랫폼 모두 해당 키가 없다. D-U7에 따라 "넓힘"과 같이 처리한다(키가 실제로 있을 때만 보류).
- G8 키 목록(v0.2 확정):
  - Claude(`~/.claude/settings.json`, Claude CLI home `settings.json`): `sandbox.enabled`(값 `false`), `sandbox.filesystem.allowWrite`, `sandbox.network` 아래 모든 키, `sandbox.excludedCommands`, `sandbox.allowUnsandboxedCommands`(값 `true`). `sandbox.filesystem.denyRead` 같은 좁히는 키는 제외한다.
  - Grok(사용자 config): `isGrokSecurityPath`(grok-sandbox.mjs:34-36)가 참인 경로 가운데 첫 segment가 `sandbox*`인 키 전부.
  - Gemini: env `SEATBELT_PROFILE` 또는 `GEMINI_SANDBOX`가 설정되어 있음, 또는 사용자 `~/.gemini/settings.json`에 `sandbox` 키가 있음.
- 결과: 어느 기기에서든 Implementer와 Tester의 범위는 ARC `toolAccess`로만 정해진다. 지금까지 사용자 `writable_roots`나 `network_access`에 기대던 Codex Implementer 작업은 preset을 요청해야 한다(9절 R2).

## 5. 툴체인 표
범례: C=항상 켜진 `caches`, R=scratch에 쓰고 호스트 것을 읽어 재사용, H=호스트 전용.

| 툴체인 | 방식 | preset | 호스트에서 읽는 경로 | 실행 조건 | 위험 | gate |
|---|---|---|---|---|---|---|
| npm, pip, uv, poetry, yarn v1, pyc, Homebrew | C | (기존) | – | – | 낮음 | 기존 B4 (npm·py·uv만 측정) |
| Gradle (wrapper) | R + shim | `gradle` | `<H:gradle>/caches`, `<H:gradle>/wrapper/dists/*` | `--offline`, 캐시 예열, daemon은 loopback | 중간: 호스트 Gradle 설정 미반영 | Codex conditional(S1) / Claude G1 / Kotlin G1b / Implementer G1c |
| Maven 3.9+ / mvnw | R + shim | `maven` | `<H:m2>/repository`, `<H:m2>/wrapper/dists/*` | `-o`, Maven 3.9 이상 | 중간: 3.9 미만 실패 | G2 |
| Go | R | `go` | 호스트 GOMODCACHE | 모든 module이 캐시에 있고 go.sum이 완전함 | 낮음~중간 | G3 |
| Cargo | R 후보 + shim | `cargo` | `<H:cargo>/registry`, `<H:cargo>/git` | `--offline` | 높음: index cache 쓰기 | G4 |
| .NET / NuGet | R | `dotnet` | `<H:nuget>` | 호스트에서 restore한 뒤 `--no-restore` | 중간 | G5 |
| Ruby / Bundler | R | `bundler` | 설치된 gem | gem 설치는 H | 낮음 | G6 |
| Deno | R 후보 | `deno` | – | vendor/로컬 의존만 | 중간: 재사용 수단 없음 | G7 |
| Playwright 브라우저 | 기존 M6 | – | – | – | – | 기존 |
| Android, sbt/Ivy/Coursier, Bazel, Xcode/DerivedData, SwiftPM, CocoaPods, pnpm·yarn berry install | H | 없음 | – | host에서 검증 | 중첩 sandbox, 전역 플러그인, 기기 접근 | 측정 대상 아님 |

## 6. 파일별 변경

| 파일·계약 | 변경 여부 | 내용 또는 이유 |
|---|---|---|
| `lib/runtime/tool-access.mjs` | 변경 | 4.1 preset·`REQUESTABLE_ENV_PRESETS`, 4.2 `TOOL_HOST_PATHS`·`resolveHostPaths`·`hostPathPreflight`·`renderEnv` 시그니처, 4.3 `TOOL_ENV_PRESET_NETWORK`, 4.4 `prepareToolchainScratch`, 4.6 gate·조건 문구, 4.7 제안 계산 함수(`suggestToolAccess`, 순수 함수 + marker 목록 입력), 4.8 FORBIDDEN, 4.9 `validateToolPaths`, `buildToolContext`에서 hostPaths 해석 |
| `lib/runtime/role-bridge-args.mjs` | 변경 | 4.10 Codex sandbox mode 무력화 인자. preset env는 기존 `toolContext.env` 경로(:214, :305-307)로 흐르므로 그 부분은 바꾸지 않음 |
| `lib/runtime/role-supervisor.mjs` | 변경 | `scratchIo.create` 직후 `prepareToolchainScratch` 호출(4.4), `scratchIo.prepare` 주입 지점 |
| `lib/runtime/role-routing.mjs` | 변경 | 4.7 `toolAccessSuggestion`. G8 결과가 "넓힘"(Claude·Grok·Gemini 중 해당 플랫폼)이거나 측정 불가(D-U7)이면 4.10 보류 검사 추가 |
| `lib/runtime/role-observe.mjs` | G8 Claude 결과가 "넓힘"(또는 측정 불가, D-U7)이면 변경, "넓히지 않음"이면 변경 없음 | Claude 사용자 수준 settings 검출 함수를 `claudeProjectSettingsWidenScope` 옆에 추가 |
| `lib/runtime/grok-sandbox.mjs` | G8 Grok 결과가 "넓힘"(또는 측정 불가, D-U7)이면 변경, "넓히지 않음"이면 변경 없음 | 사용자 config 넓힘 키 검출 함수 |
| `lib/runtime/role-dispatch-policy.mjs` | 변경 없음 | toolAccess 관련 코드가 없음. args form 상수는 그대로 |
| `lib/runtime/role-dispatch-store.mjs` | 변경 없음 | lease가 `validateToolAccess`로 재검증하므로 새 id를 그대로 받음(:73) |
| `lib/runtime/native-host-service.mjs` | 변경 없음 | native는 browser service만 허용 |
| `lib/runtime/command.mjs` | 변경 없음 | `prepare-dispatch` 입력 키가 그대로(:122-128). 출력은 routing 결과 객체를 그대로 직렬화(:84) |
| `lib/runtime/host-service.mjs`, `role-bridge.mjs`, `capabilities.mjs` | 변경 없음 | 관련 계약 없음 |
| `shared/skill/runtime/*.mjs` | 변경 | `scripts/update-runtime-assets.mjs`로 다시 생성. 손으로 고치지 않음(J13) |
| `scripts/update-runtime-assets.mjs` | 변경 없음 | 기존 생성 명령 |
| `tests/node/tool-access.test.mjs` | 변경 | preset·토큰·gate·FORBIDDEN·`validateToolPaths`·제안 함수 |
| `tests/node/tool-access-scratch.test.mjs` | 변경 | shim 생성·호스트 무변경·symlink 삭제 |
| `tests/node/role-bridge-args.test.mjs` | 변경 | Codex 무력화 인자, preset env 렌더링 동등성 |
| `tests/node/role-routing-dispatch.test.mjs` | 변경 | `toolAccessSuggestion`, G8 보류(해당 시) |
| `tests/node/role-supervisor-descendants.test.mjs` 또는 supervisor 관련 테스트 | 변경 | `prepare` 호출 순서·실패 처리. 정확한 파일은 Planner가 정함 |
| `tests/node/role-observe.test.mjs`, `tests/node/grok-sandbox.test.mjs` | 해당 소스 파일 행과 같은 조건 | 검출 함수 테스트 |
| `tests/node/runtime-assets.test.mjs` | 변경 없음 | 기존 사본 동일성 검사가 그대로 적용됨 |
| `tests/node/runtime-capabilities.test.mjs` | 변경 없음 | `toolPaths`는 CLI probe 개념으로 관계 없음 |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md` | 변경 | 13절 |
| `shared/skill/references/coordination-common.md` | 변경 | 13절 |
| 기존 spec `2026-11-24-bridge-sandbox-tool-access-design.md` | 변경 없음 | 대체 관계는 이 spec 결정 기록에 둠(J11) |
| lease 형식, reason code, `prepare-dispatch` 입력 스키마 | 변경 없음 | 4.5 |
| `prepare-dispatch` 출력 스키마 | 변경 | `toolAccessSuggestion` 추가 |
| 버전·CHANGELOG | 변경 없음 | 릴리스는 별도 |

## 7. 측정 gate (Orchestrator가 host에서 실행, 커밋 없음)
공통 규칙:
- 인자는 구현된 `buildCodexArgs`·`buildClaudeArgs`가 만든 것을 쓴다(구현 전이면 S0·S1과 같은 생성 방식).
- CLI 버전과 날짜를 기록한다.
- 호스트 무변경 판정: 측정 전후로 대상 호스트 디렉터리의 파일 목록과 mtime을 스냅샷해 비교한다. 측정과 무관한 호스트 daemon이 만든 변경은 원인을 확인해 제외하고, 그 사실을 기록한다.
- 결과와 gate 값의 관계:
  - 성공이고 일반 조건 외 조건이 없으면 `pass`.
  - 조건이 있으면 `conditional`(조건 문구 기록).
  - 실패하거나 툴체인이 없으면 `held`.

| ID | 대상 | 방법 | 통과 기준 | 결과 → gate |
|---|---|---|---|---|
| G1 | Claude Gradle | S1 프로젝트, ARC Tester settings + `gradle` preset env + loopback, `./gradlew test --offline`(daemon 켬·끔) | BUILD SUCCESSFUL, 두 테스트 PASSED, `<H:gradle>/caches/modules-2`·`wrapper/dists` 무변경 | 성공 → Claude `env.gradle` conditional(Codex와 같은 조건). 실패 → held |
| G1b | Gradle 속성 효과 (Codex·Claude) | 캐시 예열된 `kotlin("jvm")` 프로젝트와 S1 프로젝트, scratch `gradle.properties`가 있을 때와 없을 때 | 빌드 성공, FSEvents 경고 유무, Kotlin compile 성공 | 속성이 실패를 일으키면 해당 키를 shim에서 뺌(spec 개정). Kotlin이 실패하면 조건 문구에 "Kotlin Gradle plugin builds fail" 추가 |
| G1c | Codex Implementer Gradle | `arc_implementer`, `gradle` + loopback(profile mode)과 `gradle` + `network:null`(sandbox mode + 무력화) | loopback 쪽은 G1 기준과 같음. null 쪽은 결과만 기록 | loopback 성공은 AC3의 근거. null 결과는 조건 문구와 4.3에 반영 |
| G2 | Maven 3.9+ / mvnw | 캐시 예열된 Maven 프로젝트, `./mvnw -o test`와 `mvn -o test` | 성공, `<H:m2>/repository`·`wrapper/dists` 무변경 | 둘 다 성공 → conditional("Maven 3.9+, -o"). mvn만 성공 → conditional + "mvnw unsupported", maven shim 제거. 실패 → held |
| G3 | Go | 캐시된 의존 module, `go test ./...` | 성공, 호스트 module cache 무변경 | 성공 → conditional("all modules cached, complete go.sum"). 실패 → held |
| G4 | Cargo | 캐시된 crate, `cargo test --offline` | 성공, `<H:cargo>` 무변경 | 성공 → conditional. 실패 → held |
| G5 | .NET | 호스트에서 restore한 뒤 `dotnet test --no-restore` | 성공, `<H:nuget>`·`~/.dotnet` 무변경 | 성공 → conditional("--no-restore"). 실패 → held |
| G6 | Bundler | gem이 설치된 프로젝트, `bundle exec rake test` 또는 `bundle exec rspec` | 성공, 호스트 gem 경로 무변경 | 성공 → pass 또는 conditional. 실패 → held |
| G7 | Deno | vendor 사용 프로젝트, `deno test` | 성공 | 성공 → conditional("vendored dependencies only"). 실패 → held |
| G8-codex | Codex 무력화 회귀 | 쓰기 역할 sandbox mode + 무력화 인자 | worktree 쓰기 성공, `<S>` 쓰기 성공, 사용자 `writable_roots` 경로 쓰기 거부, 외부 네트워크 거부 | S0-2에서 `~/.gradle` 거부는 이미 확인. 실패 항목이 있으면 4.10 Codex 계약을 다시 판단(Orchestrator가 사용자에게 보고) |
| G8-claude | Claude 사용자 수준 settings | 사용자 실제 설정을 바꾸지 않는 방법(임시 config dir 등)으로 사용자 settings `sandbox.filesystem.allowWrite`·`sandbox.network.*`이 ARC `--settings`, `--safe-mode`와 합쳐지는지 확인 | 합쳐짐 여부와 넓히는 키 목록 | 4.10 결과 표 |
| G8-grok | Grok 사용자 config | 사용자 `sandbox*` 설정이 ARC custom profile(`extends="workspace"`)의 쓰기·네트워크를 넓히는지 | 같음 | 4.10 결과 표 |
| G8-gemini | Gemini 사용자 sandbox 프로필 | 사용자 프로필 선택이 `--sandbox` 범위를 넓히는지 | 같음 | 4.10 결과 표 |

### 7.1 M1 측정 결과 (v0.2, 2026-12-08, Darwin 27.2.0, codex-cli 0.174.0, claude 2.1.337)
호스트 무변경은 모든 항목에서 대상 디렉터리 스냅샷(파일 목록·mtime·크기) 차이 0건이었다.

| ID | 결과 | gate (codex / claude) | 조건 문구 요지 |
|---|---|---|---|
| AC2 | Codex `arc_tester` profile+loopback+`gradle`, `./gradlew test --offline` daemon 켬·끔 모두 BUILD SUCCESSFUL, plain·loopback PASSED | – | – |
| G1 | Claude 같은 조건, daemon 켬·끔 성공(2 tests, 0 failures) | conditional / conditional | 4.6 `env.gradle` 문구 |
| G1b | scratch `gradle.properties` 있음·없음 모두 성공. 없으면 FSEvents 경고. Kotlin Gradle plugin이 호스트 캐시에 없어 Kotlin 빌드 미측정(OJ2, 설치 안 함) | 키 유지, spec 개정 없음 | 4.6 괄호 갱신 |
| G1c | `arc_implementer` loopback 성공(AC3). `network:null`은 daemon 켬·끔 모두 SocketException 실패 | – | 4.3·4.6 갱신 |
| G2 | 측정 호스트 Maven 캐시가 플러그인 jar를 갖추지 못해 sandbox 밖 기준 실행도 오프라인 실패. 호스트 mvnw 배포판은 only-script 형식(`dists/apache-maven-<v>/<hash>/`)이라 현재 shim(`-bin` 형식)이 다루지 않음 | held / held | "not verified: measurement host Maven cache incomplete; mvnw only-script layout not mirrored" |
| G3 | go 미설치 | held / held | "toolchain not installed" |
| G4 | `cargo test --offline`(anyhow 1.0.104 캐시) Codex·Claude 성공 | conditional / conditional | "crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied" |
| G5 | dotnet 미설치 | held / held | "toolchain not installed" |
| G6 | `bundle exec rake test`(minitest 5.20.0) Codex·Claude 성공 | conditional / conditional | "gems must already be installed on the host (bundle install is host-only)" |
| G7 | deno 미설치 | held / held | "toolchain not installed" |
| G8 | 4.10 G8 결과 참고 | – | – |

- G2 shim: 성공 분기가 없으므로 maven shim은 제거하지 않고 둔다(무해). only-script 형식 지원은 12절 후속으로 둔다.

## 8. 수용 기준
1. 이 spec 1.3에 원인과 S0·S1 근거가 버전·날짜와 함께 기록되어 있다.
2. Codex Tester(profile + loopback)가 `envPresets:["gradle"]`로 캐시가 예열된 wrapper 프로젝트에서 다음을 만족한다.
   - `./gradlew test --offline`이 daemon 켬·끔 모두 성공한다.
   - 같은 dispatch에서 loopback 테스트가 통과한다.
   - 7절 규칙으로 `<H:gradle>/caches/modules-2`·`wrapper/dists` 무변경이 확인된다.
3. Codex Implementer도 `gradle` + loopback으로 AC2와 같은 결과를 낸다(G1c).
4. 검증:
   - 알 수 없는 preset → `invalid_request`.
   - gate가 `unmeasured`/`held`인 preset → `permission_scope_unverified`.
   - `["daemon-off","gradle"]` 요청은 env 키 충돌 없이 렌더링된다.
   - 주입한 표에서 preset 사이 키가 겹치면 `renderEnv`가 throw한다.
5. 같은 부여에서 Codex `shell_environment_policy.set.*`와 Claude settings `env`의 키·값 집합이 같다. `<S>`·`<H:id>` 치환 결과도 포함한다.
6. `<H:id>` 규칙 4.2의 1~6을 하나씩 어기는 입력마다 prepare와 supervisor 모두 `permission_scope_unverified`가 된다. 우선 env가 있으면 그 값을, 없으면 기본값을 쓴다.
7. shim:
   - `gradle`(`maven`, `cargo`도 각각) 부여 시에만 생긴다.
   - 4.4 조건을 만족하는 호스트 항목만 반영한다.
   - 호스트에 쓰지 않는다.
   - `gradle.properties`는 정확히 두 줄이다.
   - `removeScratch` 뒤에도 symlink 대상인 호스트 디렉터리가 남아 있다.
   - `prepare` 실패는 `execution_failed`다.
8. `toolAccessSuggestion`이 4.7대로 나온다.
   - 다음 경우에는 필드가 없다: marker 없음, 빠진 preset 없음, native route, 다른 역할, hold·deny.
   - lease `toolAccess`와 실행 인자는 제안이 있든 없든 같다.
   - `gradle` 제안은 기준 network `null`을 `loopback`으로 올린다.
9. `domains` 모드에서 4.8의 자격 증명 파일이 Codex filesystem `"none"` 항목과 Claude `denyRead`·`Read(...)` deny에 들어간다. 4.8의 쓰기 금지 항목이 `FORBIDDEN.write`에 있다.
10. `validateToolPaths`는 주입한 표에서 4.9의 1~4 위반을 각각 거부하고, 캐시 하위 디렉터리는 허용한다. `TOOL_PATHS`는 `{}`이다.
11. Codex 쓰기 역할 sandbox mode args에 4.10의 무력화 인자 두 개가 `sandbox_mode` 다음에 있다(새 실행과 resume 모두). profile mode와 읽기 전용 역할 args에는 없다. G8-codex가 통과했다.
12. 4.6의 모든 새 메커니즘에서 Codex·Claude 값이 pass/conditional/held 중 하나이고 근거 주석(버전, 날짜, G ID)이 있다. Grok은 `unmeasured`, Gemini는 `held`이다. G8 결과와 그에 따른 4.10 처리가 spec과 코드에 반영되어 있다.
13. `scripts/update-runtime-assets.mjs`로 다시 만든 `shared/skill/runtime/` 사본이 원본과 같고, `runtime-assets` 테스트가 통과한다.
14. 13절 문서 변경이 반영되어 있다. 측정하지 않았거나 held인 항목은 "동작한다"고 쓰여 있지 않다.
15. 전체 node 테스트가 통과한다.

## 9. 위험과 보완
| ID | 위험 | 보완 |
|---|---|---|
| R1 | shim symlink를 통해 호스트 배포판이 노출됨 | 읽기 전용(쓰기는 sandbox가 거부), 대상은 `<H:id>` realpath 아래로 제한, 이름 정규식, 64개 상한 |
| R2 | U4로 Codex Implementer가 사용자 `writable_roots`·`network_access`를 잃어 기존 작업이 실패함 | `toolAccessSuggestion`, 문서·coordination-common 안내, AC3. 의존성 설치는 원래 host 전용 |
| R3 | 호스트 `~/.gradle/gradle.properties`(jvmargs, 프록시)가 적용되지 않아 메모리 부족 등 차이가 생김 | 조건 문구로 공개. 복사는 자격 증명 노출 위험 때문에 하지 않음(J5) |
| R4 | `kotlin.compiler.execution.strategy=in-process`가 모든 Gradle 빌드의 컴파일 방식을 바꿈 | G1b에서 측정. 문제가 있으면 제거 |
| R5 | `<H:id>` 해석이 prepare와 supervisor 사이에 달라짐(env 차이) | 같은 함수, supervisor 재검증 |
| R6 | Cargo·Deno는 쓰기 패턴 때문에 held가 될 가능성이 높음 | gate held, 문서에 host 전용으로 표기 |
| R7 | G8 측정이 사용자 실제 설정을 건드릴 위험 | 임시 config dir 사용. 실제 설정을 바꿔야만 측정할 수 있으면 측정 불가로 기록(OD1) |
| R8 | 캐시가 예열되지 않으면 오프라인 실패 | 조건 문구. Tester는 환경 제약(host only)으로 보고 |

## 10. 테스트 전략
- 단위(`tool-access.test.mjs`):
  - preset 표·정렬 순서, 토큰 정규식.
  - `TOOL_HOST_PATHS` 데이터 검증(모든 토큰 id가 등록되어 있음).
  - `resolveHostPaths`(env 우선·기본값).
  - `hostPathPreflight`의 6개 위반 사례(io 주입).
  - `renderEnv` 치환·누락 throw·중복 throw.
  - gate 표(새 키, Grok·Gemini 자동 값).
  - FORBIDDEN 추가분, `validateToolPaths`.
  - `suggestToolAccess`: 기준 부여 3종 × marker 조합, gate 필터, network 상향, 비었을 때 필드 없음.
- scratch(`tool-access-scratch.test.mjs`):
  - 임시 디렉터리로 가짜 호스트 dists를 만든다(정상 항목, `.ok` 없음, symlink 디렉터리, 이름 불일치, 64개 초과).
  - 결과 배치를 검증하고, 호스트 트리의 해시가 변하지 않았는지, `removeScratch` 뒤 대상이 남아 있는지 확인한다.
- args(`role-bridge-args.test.mjs`):
  - Codex 무력화 인자 위치(새 실행·resume, sandbox/profile, 쓰기/읽기 역할).
  - Codex `shell_environment_policy.set`와 Claude settings `env`의 동등성.
- routing(`role-routing-dispatch.test.mjs`): 제안 출력, lease 무영향, 비대상 경로에서 필드 없음. G8 결과 보류(해당 시).
- supervisor: `scratchIo.prepare` 호출 순서와 실패 시 `execution_failed`.
- 실제 CLI 동작은 단위 테스트로 보장하지 않는다. 7절 측정 gate로만 판정한다.

## 11. task 분할 제안과 의존성 (Planner가 확정)
1. T1 계약 데이터: tool-access의 preset, 토큰, gate, FORBIDDEN, `validateToolPaths`. 다른 모든 task의 선행이다.
2. T2 scratch 준비와 supervisor 연결. T1 이후.
3. T3 Codex 무력화 인자. T1과 독립이다.
4. T4 `toolAccessSuggestion`. T1 이후.
5. T5 측정 G1–G8과 gate 값 반영. T1–T4 이후. 결과에 따라 T6이 생길 수 있다.
6. T6 G8 보류 검사. G8 결과에 따라 생긴다.
7. T7 사본 재생성, 문서. 마지막.

## 12. 범위 밖 후속
- `TOOL_PATHS` ID 등록(툴체인별 측정과 승인).
- Grok·Gemini의 preset gate 측정.
- H 툴체인 지원.

## 13. 문서 변경
- `docs/harness-operation-ko.md`, `docs/harness-operation.md`:
  - C2 행: Gradle·Maven·Go 등은 미측정이 아니라 preset과 gate 값으로 표기.
  - M2 설명과 `envPresets` 표(현재 L420 근처): 새 preset 7개.
  - M3 행: 4.9 규칙.
  - U4 정책(사용자 추가 권한 미반영, Codex 무력화, G8 결과).
  - `toolAccessSuggestion` 설명.
- `shared/skill/references/coordination-common.md` "Bridge tool access":
  - Implementer·Tester가 요청할 수 있는 preset 목록.
  - 제안 필드 사용법: 명시 요청은 기본값을 대체하므로 제안의 전체 `toolAccess`를 그대로 쓴다.
  - `--offline`·`-o`·`--no-restore` 같은 실행 조건은 `toolAccess.conditions`를 따른다.
  - 사용자 CLI 설정의 추가 권한은 반영되지 않는다는 점.

## 14. 미해결 질문
- 없음. OD1은 사용자가 결정했다(D-U7).
- (기록) OD1: G8에서 Claude·Grok·Gemini 사용자 설정이 범위를 넓히는지 측정할 수 없을 때(실제 설정을 바꿔야만 측정할 수 있거나 CLI가 없을 때)의 처리.
  - 선택지 a (추천): "넓힘"과 같이 처리한다. 넓히는 것으로 알려진 키가 사용자 설정에 실제로 있을 때만 보류한다.
  - 선택지 b: 변경하지 않고, 측정 불가를 문서에 기록한다.
  - 선택지 c: 해당 플랫폼의 쓰기 역할 bridge dispatch를 모두 보류한다.
  - 시작 확인에서 빠진 이유: U4 선택지 1은 "넓히면 보류"만 정했고, 측정 불가인 경우는 제시되지 않았다.

## 15. 결정 기록

### 15.1 사용자 결정
| ID | 결정 | 고른 것 | 버린 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D-U1 | 쓰기 위치 | A: 호스트 캐시 읽기 + scratch 쓰기(preset + Gradle shim), B는 틀만 | B만(호스트 캐시 하위 쓰기 등록): 캐시가 실행 코드여서 오염 위험이 있고 측정이 툴체인마다 필요함. C만(사용자 `writable_roots`를 profile에도 반영): 사용자마다 결과가 달라지고 검증 밖의 경로가 들어옴 | 4.1–4.4. 기존 spec L171·L176을 대체 |
| D-U2 | B 범위 | 규칙·검증·FORBIDDEN 보강, ID 0개 | 측정된 ID 몇 개를 바로 등록: 측정과 승인이 별도로 필요함 | 4.8, 4.9 |
| D-U3 | 활성화 | dispatch마다 `envPresets` + marker 제안(자동 적용 없음), Implementer·Tester 모두 | 항상 켬: 불필요한 호스트 경로 노출과 키 충돌. marker 자동 적용: 저장소 내용이 권한을 정하게 됨 | 4.5, 4.7 |
| D-U4 | 사용자 추가 권한 | ARC가 부여한 권한만 인정(Codex 무력화, 다른 플랫폼은 G8 뒤 보류) | 양쪽에 반영: TOML 파서가 필요하고, 측정 밖의 쓰기가 들어오며, `network_access`가 held인 full network와 충돌함. 현상 유지 + 보고: 불일치가 남음 | 4.10, R2, OD1 |
| D-U5 | 자격 증명 읽기 | `domains` 모드에서 거부(`readWhenExternal` 추가) | 추가하지 않음: 외부 통신이 열린 모드에서 자격 증명이 노출될 수 있음 | 4.8 |
| D-U7 | G8 측정 불가 시 처리 (OD1) | "넓힘"과 같이 처리: 넓히는 것으로 알려진 키가 사용자 설정에 실제로 있을 때만 `permission_scope_unverified`로 보류 | 문서에만 기록: 해당 플랫폼에 불일치가 남음. 플랫폼 전체 보류: 그 플랫폼을 쓰기 역할로 쓸 수 없게 됨 | 4.10, 6절의 role-observe·grok-sandbox·role-routing 행(측정 불가 시 변경) |
| D-U6 | 측정 순서 | S0·S1 먼저(완료), 나머지는 spec 측정 gate | 모두 미리 측정한 뒤 spec 작성: 일정이 지연되고, Gradle 해결이 늦어짐 | 4.6, 7절 |

### 15.2 작성자 판단
| ID | 판단 | 버린 대안과 이유 | 영향 |
|---|---|---|---|
| J1 | Gradle shim은 저장소를 파싱하지 않고 호스트 dists 구조를 본뜸 | `gradle-wrapper.properties` 파싱: 저장소 입력을 신뢰해야 함 | 4.4 |
| J2 | `<H:id>`는 env 값 → 기본값 순으로 해석. 절대 realpath, symlink 없음, 안전 문자, 금지 목록 내부 거부. 하위 프로세스 없음 | `go env` 등 실행: 부작용과 비결정성 | 4.2 |
| J3 | `gradle`은 `GRADLE_OPTS`를 쓰지 않고, 속성은 scratch `gradle.properties`로 넣음 | `GRADLE_OPTS`: `daemon-off`와 충돌. `JAVA_TOOL_OPTIONS`: 테스트 JVM stderr 오염 | 4.1, 4.4, G1b |
| J4 | lease에 새 키를 두지 않음 | 새 lease 필드: 저장 형식 변경 | 4.5 |
| J5 | 호스트 Gradle 설정·init 스크립트는 옮기지 않고 조건 문구로 공개 | 복사: 자격 증명 노출과 실행 지점 주입 | R3 |
| J6 | `--offline`·`-o`·`--no-restore`는 env로 넣지 않고 조건으로 요구 | 해당 env가 없음 | 4.6 조건 |
| J7 | preset의 network 요구는 제안에만 반영하고 검증은 자동으로 올리지 않음 | 자동 상향: 요청보다 넓은 부여 | 4.3, 4.7 |
| J8 | marker는 루트와 cwd 1단계, 이름만 봄 | 재귀·파싱: 비용과 예측 불가 | 4.7 |
| J9 | 제안 형태 `{markers, missingEnvPresets, toolAccess, unavailable}`, allow일 때만 | hold·deny에도 출력: 원인 판단이 섞임 | 4.7 |
| J10 | Android, sbt, Bazel, Xcode, SwiftPM, CocoaPods, pnpm·yarn berry install은 H | preset 추가: 중첩 sandbox, 기기 접근, 측정 불가 | 5절 |
| J11 | 기존 spec은 고치지 않고 대체 관계를 여기에 기록 | 기존 spec 개정: 승인된 기록을 바꿈 | 머리말 |
| J12 | 초기 gate: Codex `env.gradle` conditional, 나머지 unmeasured, Grok·Gemini 자동 값 | 측정 전 pass: 근거 없음 | 4.6 |
| J13 | `shared/skill/runtime` 사본은 생성 스크립트로 만듦 | 손 편집: 사본 불일치 | 6절 |
| J14 | 자격 증명·쓰기 금지 목록은 4.8과 같음 | 더 넓은 디렉터리 단위 거부: `~/.gradle/caches` 읽기 재사용이 막힘 | 4.8 |
| J15 | `TOOL_PATHS`는 캐시 루트의 엄격한 하위만, 설정·실행 지점과 lock 루트는 거부 | 루트 등록: lock과 설정 오염 | 4.9 |

### 15.3 Orchestrator 검토와 builder check
- builder check 수행: 이 spec은 여러 구성요소(tool-access, supervisor, routing, Codex·Claude args, 문서)가 따르는 공유 계약을 정의하므로 필요 조건에 해당한다. 저장된 파일을 처음부터 다시 읽고 계획 작성자가 추측해야 하는 곳만 찾았다.
- 이미 답이 있는 것: `prepare-dispatch` 출력은 `command.mjs:84`(`shape=result=>result`)에서 그대로 직렬화되므로 `command.mjs`는 변경 없음(1.2, 6절 반영).

| ID | 판단 | 이유 |
|---|---|---|
| OJ1 | AC2·AC3과 7절 측정은 이 브랜치의 구현 함수(`buildToolContext`, `buildCodexArgs`, `buildClaudeArgs`, `prepareToolchainScratch`)가 만든 인자·env·shim으로 host에서 `codex sandbox`(Codex)와 `claude -p`(Claude)를 실행해 판정한다. 설치된 ARC 런타임을 통한 실제 bridge dispatch end-to-end는 이 작업의 수용 조건이 아니다 | 설치 런타임(`~/.claude/skills/arc/runtime`)은 이 브랜치로 갱신되지 않는다. 설치는 릴리스 단계의 별도 작업이다. `codex sandbox`와 `codex exec`의 차이는 측정 기록에 한계로 적는다 |
| OJ2 | 2026-12-07 host 기준 `mvn`, `go`, `dotnet`, `deno`, `kotlinc`가 없다(`~/.m2/repository`·`~/.m2/wrapper`, `cargo`, `ruby`/`bundle`, `grok`, `gemini`는 있음). 측정에 필요한 툴체인이 없으면 4.6 규칙대로 해당 gate는 `held`("toolchain not installed")다. 측정을 위해 툴체인을 설치하지 않는다 | 의존성 설치는 범위 밖이고 host 상태를 바꾼다 |

- 남은 사용자 결정: 없음. OD1은 D-U7로 결정되었다.

## 개정 이력
- v0.1 (2026-12-07): Architect 첫 초안.
- v0.1 (2026-12-07, 승인 전 Orchestrator 검토, OD1 결정 반영 포함): workflow ID를 실제 값 `tester-toolchain-access`로 고침, `command.mjs` 출력 근거 추가, 15.3 builder check 기록 추가.
- v0.2 (2026-12-08, Orchestrator, C2): M1 측정 결과 반영. 4.3 G1c 결과, 4.6 `env.gradle` 조건 문구(G1b·G1c), 4.10 G8 결과와 키 목록, 7.1 측정 결과 표 추가.
