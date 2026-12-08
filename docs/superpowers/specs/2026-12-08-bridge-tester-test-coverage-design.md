# bridge Tester 테스트 범위 보완 spec (Maven·Kotlin·Go·.NET·Deno·pnpm·Poetry·uv)

- 상태: v0.3 승인(사용자, 2026-12-08, 최종 리뷰 수정). v0.2 승인(사용자, 2026-12-08, 측정 결과 반영과 bin wrapper zip shim). v0.1 승인(사용자, 2026-12-08)
- workflow: Orchestrator가 `init` 때 정한다
- 대상: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/bridge-toolchain-access`, base `84ce7ddf25a0f898b9f756fa3af224386f4a49f3`(`2026-12-08-cooperative-task-document-paths` 작업이 먼저 커밋되면 그 HEAD)
- 경로·깊이·위험: Architectural(A2: 런타임이 검사하는 `envPresets` 허용값과 gate 계약), Architectural plan, high
- 플랫폼: Codex·Claude. Grok·Gemini 값은 자동으로 정해지며 이 spec이 측정하지 않는다
- 관계: `docs/superpowers/specs/2026-12-07-bridge-toolchain-access-design.md`(이하 "이전 spec")를 확장한다.
  - 이전 spec 4.4 maven shim, 4.6 gate 표, 5절 툴체인 표, 7.1 측정 결과, 12절 후속의 해당 항목은 이 spec이 대체·보완한다.
  - 이전 spec 파일은 고치지 않는다(이전 spec J11과 같은 방식).

## 1. 배경과 근거

### 1.1 문제
- 사용자는 bridge Tester가 다음 스택의 테스트를 모두 실행하길 원한다: Maven(mvnw only-script 포함), Kotlin(Gradle KGP), Go, .NET, Deno, pnpm(corepack 포함), Poetry, uv.
- 이전 작업 결과(이전 spec 7.1):
  - Maven held: 측정 호스트 캐시가 불완전하고, mvnw only-script 배치를 shim이 다루지 않음
  - Go·.NET·Deno held: 측정 호스트에 미설치
  - Kotlin 미측정
  - pnpm·Poetry·uv는 preset이 없음
- 보류된 Reviewer 지적 3: `GRADLE_USER_HOME`·`CARGO_HOME`을 옮긴 호스트에서는 그 아래 자격 증명·설정 파일이 `FORBIDDEN`에서 빠진다.

### 1.2 현재 동작 (코드 근거)
- **preset**
  - 정의: `lib/runtime/tool-access.mjs:30`(허용값), :34-65
  - `caches`에 `POETRY_CACHE_DIR`·`UV_CACHE_DIR`이 있다(:41-45). `renderEnv`는 preset 사이 키가 겹치면 throw한다(:505).
  - `base`의 `XDG_CACHE_HOME`은 scratch다(:36).
- **호스트 경로 토큰**: `TOOL_HOST_PATHS`(:67-72)는 문자열 기본값만 받는다. `resolveHostPaths`(:469-474)는 `~`만 치환한다.
- **shim**
  - 필수 shim 호스트 id: `SHIM_HOST_PATH_IDS`(:73)
  - preflight: `hostPathPreflight`(:476-499)는 토큰과 shim id를 모두 존재하는 디렉터리로 요구한다.
  - wrapper 배치: `wrapperShims`(:615-618), maven 이름 `-bin`만 허용(:617)
  - cargo: registry·git symlink(:689-699)
  - 상한: `TOOLCHAIN_SHIM_LIMIT=64`(:613)
- **gate·조건 문구**: :129-135, :214-220, Codex :233-248, Claude :271-286
- **network 요구**: `TOOL_ENV_PRESET_NETWORK = {gradle:'loopback'}`(:74)
- **marker**: `TOOL_ENV_PRESET_MARKERS`(:322-330)
- **FORBIDDEN**
  - :78-100
  - `resolveForbidden`(:102-117)은 `~` 고정 경로만 해석한다.
  - 호출 지점: `hostPathPreflight`(:486), `buildToolContext`(:555), `native-host-service.mjs:180`
- **Tester 기본 부여**: loopback(:15-16)
- **host 전용 처리**: `shared/skill/references/coordination-common.md:207`
- **측정 호스트** (2026-12-08, 사용자 확인)
  - 있음: brew, `/usr/bin/java`, pnpm·yarn·corepack(nvm node v22.21.0), uv(`/opt/homebrew/bin`)
  - 없음: go, dotnet, deno, mvn, poetry, kotlinc, gradle
  - 호스트 `~/.gradle/wrapper/dists/gradle-9.7.1-bin/<hash>/gradle-9.7.1`은 이전 측정에서 확인했다.

## 2. 목표, 비목표, 금지

### 2.1 목표
1. 1.1의 8개 스택마다 Codex·Claude bridge Tester가 호스트에 예열된 캐시·환경을 읽기 전용으로 재사용해 테스트를 실행할 수 있다. 측정으로 확인한 것만 pass·conditional이다.
2. 측정에 필요한 툴체인 설치와 캐시 예열을 Orchestrator가 host에서 수행한다. 명령은 7절에 고정한다.
3. 호스트 경로를 옮긴 환경에서도 자격 증명·설정 파일 보호가 같게 적용된다(지적 3).

### 2.2 비목표
- sandbox 안에서 의존성을 설치하거나 원격 fetch를 하는 것(`pnpm install`, `poetry install`, `uv sync`, `mvn` 온라인 등). 계속 host 전용이다.
- Docker·testcontainers, 기기·에뮬레이터·시뮬레이터, Cypress, SwiftPM, Android, PHP, Elixir, Dart, unix socket 등록, Playwright firefox·webkit. host 전용 처리(`coordination-common.md:207`)를 그대로 둔다(D-U4).
- held·미측정 gate를 사용자가 수락해 여는 기능(D-U3).
- Grok·Gemini 측정.
- `TOOL_PATHS`·`TOOL_UNIX_SOCKETS` ID 등록.
- Gradle + `network:null` 요청 처리 변경(J4).

### 2.3 금지
- 호스트 캐시·설정·실행 지점에 sandbox 쓰기를 여는 변경.
- 측정하지 않은 항목을 문서에 "동작한다"고 쓰는 것.
- 새 reason code. `invalid_request`·`permission_scope_unverified`만 쓴다.
- 측정을 위해 사용자의 실제 설정 파일(`~/.m2/settings.xml`, `~/.gradle/gradle.properties`, poetry·pnpm·uv 설정, CLI 설정)을 읽거나 바꾸는 것. 툴이 실행 중에 스스로 읽는 것은 막지 않는다.
- 자격 증명 파일 접근을 여는 것.

## 3. 결정 요약
자세한 내용은 13절 결정 기록에 있다.
- D-U1: 대상 스택은 8개다.
- D-U2: 측정 단계에서 Homebrew 설치와 샘플 프로젝트 예열을 허용한다. 명령은 7절에 둔다.
- D-U3: held·미측정 gate override는 없다.
- D-U4: host 전용 테스트는 Orchestrator host 검증을 유지한다.
- D-U5: 플랫폼은 Codex·Claude다.
- D-U6: spec·plan을 2쌍으로 나눈다.
- 방식은 이전 spec U1과 같다. 호스트 캐시는 읽기 전용으로 쓰고, 쓰기는 scratch에 한다. 필요한 곳은 symlink shim을 둔다.

## 4. 계약

### 4.1 preset 추가와 변경 (`TOOL_ENV_PRESETS`)
- `REQUESTABLE_ENV_PRESETS` 결과 순서: `['bundler','cargo','ci','daemon-off','deno','dotnet','go','gradle','maven','pnpm','poetry','polling','uv']`
- `ALWAYS_ENV_PRESETS`·`roleAccess`는 그대로다. 새 preset은 `arc_implementer`·`arc_tester` 모두 요청할 수 있다.

| id | env 키와 값 | scratch 준비(4.3) | 호스트 경로 |
|---|---|---|---|
| `pnpm` (신규) | `COREPACK_HOME=<S>/cache/corepack`, `COREPACK_ENABLE_NETWORK=0`, `COREPACK_ENABLE_AUTO_PIN=0`, `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`, `XDG_STATE_HOME=<S>/state` | corepack shim | 선택 `corepack` |
| `poetry` (신규) | `POETRY_NO_INTERACTION=1`, `PYTHON_KEYRING_BACKEND=keyring.backends.null.Keyring` | poetry virtualenvs shim | 선택 `poetry-venvs` |
| `uv` (신규) | `UV_OFFLINE=1`, `UV_FROZEN=1`, `UV_PYTHON_DOWNLOADS=never` | 없음 | 없음 |
| `deno` (변경) | 기존 `DENO_DIR=<S>/cache/deno`에 `DENO_NO_UPDATE_CHECK=1`, `DENO_NO_PROMPT=1` 추가 | deno shim(신규) | 선택 `deno` |
| `maven` (shim 변경) | env 그대로 | only-script 배치 추가 | 필수 `m2`(기존) |
| `gradle`, `go`, `dotnet` | env 그대로 | 그대로 | 그대로 |

- 키 겹침이 없다. 기존 `caches`의 `POETRY_CACHE_DIR`·`UV_CACHE_DIR`은 바꾸지 않는다(J2).
  - Poetry는 `POETRY_CACHE_DIR/virtualenvs`(scratch)를 기본 venv 위치로 쓴다. 그래서 그 자리에 shim을 둔다(J8).
- `COREPACK_ENABLE_AUTO_PIN=0`은 corepack이 `package.json`에 `packageManager`를 자동으로 쓰지 않게 한다.

### 4.2 호스트 경로 토큰 확장 (`TOOL_HOST_PATHS`)
- `default`는 문자열이거나 `{darwin, linux}` 객체다. 객체에 현재 플랫폼 키가 없으면 해석값은 `undefined`다.
- `resolveHostPaths({env, userHome, platform = process.platform})`: 세 번째 인자를 추가한다. 기존 호출은 그대로 동작한다.
- 새 항목:

| id | 우선 env | 기본값 | 구분 | 쓰는 preset |
|---|---|---|---|---|
| `corepack` | `COREPACK_HOME` | `~/.cache/node/corepack` | 선택 | `pnpm` |
| `poetry-venvs` | `POETRY_VIRTUALENVS_PATH` | darwin `~/Library/Caches/pypoetry/virtualenvs`, linux `~/.cache/pypoetry/virtualenvs` | 선택 | `poetry` |
| `deno` | `DENO_DIR` | darwin `~/Library/Caches/deno`, linux `~/.cache/deno` | 선택 | `deno` |

- 선택 shim id: `OPTIONAL_SHIM_HOST_PATH_IDS = {pnpm:['corepack'], poetry:['poetry-venvs'], deno:['deno']}`
  - 기존 `SHIM_HOST_PATH_IDS`(gradle·maven·cargo)는 필수 그대로다.
- `hostPathPreflight`:
  - 필수 id는 기존 규칙 1–6 그대로다.
  - 선택 id는 다음과 같이 처리한다.
    - 해석값이 `undefined`이거나 `lstat`이 ENOENT면 건너뛴다.
    - 존재하면 규칙 1–6을 모두 적용하고, 어기면 `permission_scope_unverified`다.
  - prepare와 supervisor는 같은 함수를 쓴다.
- Linux 기본값은 측정하지 않았다. 조건 문구에 "measured on macOS only"를 적는다.

### 4.3 scratch 준비 (`prepareToolchainScratch`)
공통 규칙은 이전 spec 4.4 그대로다.
- 호스트 무쓰기
- 디렉터리 0700, 파일 0600
- symlink 대상은 해당 호스트 경로 아래 realpath
- 읽지 못한 항목은 건너뜀
- preset마다 64개 상한
- `removeScratch`는 symlink를 따라가지 않음

**maven (only-script 추가)**
- 기존 `-bin` 배치(`<m2>/wrapper/dists/apache-maven-<v>-bin/<hash>/apache-maven-<v>`)는 그대로다.
- 추가 배치:
  - 조건
    - `<m2>/wrapper/dists/<name>/<hash>/`에서 `<name>`이 `^apache-maven-[A-Za-z0-9.+-]+$`이고 `-bin`으로 끝나지 않는다.
    - `<hash>`가 `^[a-z0-9]+$`다.
    - `<hash>`가 실제 디렉터리다.
    - `<hash>/bin/mvn`이 일반 파일이다.
  - 동작
    - 실제 디렉터리 `<S>/cache/maven/wrapper/dists/<name>/`를 만든다.
    - 그 안에 `<hash>` → 호스트 `<hash>` realpath symlink를 만든다.
  - 근거: only-script `mvnw`는 `MAVEN_HOME=$MAVEN_USER_HOME/wrapper/dists/<name>/<hash>`가 디렉터리인지만 보고(`-d`) `$MAVEN_HOME/bin/mvn`을 실행한다. (v0.2) G2r에서 Codex·Claude 모두 통과로 확정했다.
- (v0.2, D-U7) bin 배치의 zip 연결:
  - 조건: 기존 `-bin` 배치에서 배포판 디렉터리 symlink를 만든 `<hash>` 안에 `<name>.zip`(예: `apache-maven-3.10.2-bin.zip`)이 있고, 그 realpath가 같은 호스트 경로 아래의 일반 파일이다.
  - 동작: `<S>/cache/maven/wrapper/dists/<name>/<hash>/<name>.zip` → 호스트 realpath symlink를 만든다. 내용을 읽거나 복사하지 않는다. preset 64개 상한에 함께 센다.
  - 근거: bin 타입 wrapper(maven-wrapper jar 3.3.4)는 압축 해제된 배포판이 있어도 zip 파일이 없으면 다운로드를 시도한다. G2r-bin이 Codex·Claude 모두 `UnknownHostException: repo.maven.apache.org`로 실패했고, scratch에 zip symlink를 손으로 더한 Codex 실행은 통과했다(7.5).
  - symlink·디렉터리·다른 이름의 zip은 건너뛴다. 호스트에는 쓰지 않는다.

**pnpm (corepack)**
- `<corepack>`이 있으면 다음을 만든다.
  - `<corepack>/v1/<pm>/<version>/`
    - 조건: `<pm>`이 `^(pnpm|yarn|npm)$`, `<version>`이 `^[0-9A-Za-z.+-]+$`, 실제 디렉터리
    - 동작: `<S>/cache/corepack/v1/<pm>/`를 실제 디렉터리로 만들고, 그 안에 `<version>` symlink를 둔다.
  - `<corepack>/lastKnownGood.json`
    - 조건: 일반 파일이고 64 KiB 이하
    - 동작: `<S>/cache/corepack/lastKnownGood.json`(0600)으로 복사한다. 자격 증명을 담지 않는 버전 표이므로 복사한다(J9).

**poetry**
- `<poetry-venvs>`가 있으면 `<S>/cache/poetry/virtualenvs` → `<poetry-venvs>` realpath symlink를 만든다(디렉터리 1개).
- in-project `.venv`는 worktree 안에 있으므로 shim 없이 쓰인다.

**deno**
- `<deno>`가 있으면 `remote`, `npm` 각각이 실제 디렉터리일 때 `<S>/cache/deno/<name>` → 호스트 realpath symlink를 만든다.
- 그 밖(`gen`, sqlite 캐시, `latest.txt`)은 scratch에서 새로 생긴다.

다른 preset은 scratch 준비가 없다.

### 4.4 preset network 요구 (`TOOL_ENV_PRESET_NETWORK`)
- 측정(7절)에서 각 스택을 `network:'loopback'`과 `network:null`로 모두 실행한다.
  - loopback 성공, null 실패 → 해당 preset을 `'loopback'`으로 추가한다.
  - 둘 다 성공 → 추가하지 않는다.
- 검증 단계는 network를 자동으로 올리지 않는다(이전 spec J7 유지). 제안(`toolAccessSuggestion`)만 올린다.
- (v0.2) 판정 해석: 측정 샘플에는 loopback 테스트가 들어 있어 null에서는 모든 스택의 그 테스트가 실패한다. 그래서 "null 실패"는 **툴체인 자체**(빌드·테스트 러너)가 실패한 경우만 센다. 샘플의 loopback 테스트만 실패하고 일반 테스트가 통과하면 그 preset에는 추가하지 않는다. loopback이 필요한 프로젝트 테스트는 기존처럼 `network:'loopback'`을 명시한다.
- (v0.2) 결과(7.5): `TOOL_ENV_PRESET_NETWORK = {gradle:'loopback', dotnet:'loopback'}`.
  - dotnet: vstest 러너가 loopback 소켓으로 testhost와 통신해, null에서는 테스트 실행 전에 `Test Run Aborted`(SocketException)로 끝난다.
  - gradle: 기존 값 유지(Kotlin 빌드도 null에서 `SocketException: Operation not permitted`).
  - maven·go·deno·pnpm·poetry·uv: null에서 샘플 loopback 테스트만 실패하고 일반 테스트는 통과해 추가하지 않는다.

### 4.5 FORBIDDEN 보강
**지적 3: 옮긴 호스트 경로**
- `resolveForbidden`은 내부에서 `resolveHostPaths({env, userHome})`를 호출한다. 시그니처는 그대로다.
- 해석된 `<H:gradle>`·`<H:cargo>` 아래에 다음 항목을 더한다. 기존 `~` 항목과 해석 경로가 같으면 하나로 합친다(경로·kind 기준). 따라서 기본 호스트의 출력은 변경 전과 같다.
  - `externalReads`(쓰기 금지 + `domains` 읽기 거부): `<H:gradle>/gradle.properties`, `<H:cargo>/credentials.toml`, `<H:cargo>/credentials`
  - `write`만: `<H:gradle>/init.d`(dir), `<H:gradle>/init.gradle`, `<H:gradle>/init.gradle.kts`, `<H:cargo>/config.toml`, `<H:cargo>/bin`(dir)
- (v0.3, D-U8) 해석값 정규화: `GRADLE_USER_HOME`·`CARGO_HOME`이 절대 경로이면 `path.resolve`로 정규화(끝 `/`, `.`, `..` 제거)한 경로를 `<H:gradle>`·`<H:cargo>`로 써서 위 항목을 더한다. 상대 경로는 계속 더하지 않는다. 정규화 결과가 기본값과 같으면 경로·kind 기준으로 합쳐지므로 기본 호스트 출력은 그대로다. 근거: Gradle·Cargo는 정규화된 경로로 자격 증명 파일을 읽으므로, 정규화하지 않으면 끝에 `/`가 붙은 값만으로 보호가 빠진다(최종 리뷰 F2). `hostPathPreflight`의 비정규 경로 hold(4.2)는 그대로다.

**새 스택 자격 증명·설정**
- `externalReads` 추가:
  - `~/Library/Application Support/pypoetry/auth.toml`
  - `~/.config/pypoetry/auth.toml`
  - `~/Library/Preferences/pnpm/rc`
  - `~/.config/pnpm/rc`
  - `~/.local/share/uv/credentials`(dir)
- `write`만 추가(dir):
  - `~/Library/Application Support/pypoetry`
  - `~/.config/pypoetry`
  - `~/.config/uv`
  - `~/Library/Preferences/pnpm`
  - `~/.config/pnpm`
- 적용 위치는 기존 그대로다.
  - Codex `domains`: filesystem `"none"`
  - Claude `domains`: `denyRead` + `Read(...)` deny
  - `FORBIDDEN.write`: `protectedWriteOverlap`, `validateToolPaths`, 4.2 규칙 6
- `hostPathPreflight` 규칙 6은 그대로다. 토큰 경로 아래에 보호 항목이 있는 것은 허용한다.

### 4.6 gate (`TOOL_ACCESS_GATES`)
- `writingGates`에 `env.pnpm`, `env.poetry`, `env.uv`를 `unmeasured`로 더한다. Grok(`unmeasured`)·Gemini(`held`)는 자동 값이다.
- Codex·Claude 열은 7절 결과로 덮어쓴다.
  - 대상: `env.maven`, `env.go`, `env.dotnet`, `env.deno`, `env.pnpm`, `env.poetry`, `env.uv`, 그리고 Kotlin 결과에 따른 `env.gradle` 조건 문구
- 각 값 위에 기존 주석 형식(`// <CLI 버전>, <날짜>, <측정 ID>`)으로 근거를 남긴다.
- 구현이 끝났을 때 이 키들의 Codex·Claude 값에 `unmeasured`가 남으면 안 된다.
- 조건 문구는 영문이고 코드에 둔다. 아래는 성공했을 때의 기준 문구다. 측정 결과에 따라 Orchestrator가 spec 개정으로 확정한다(이전 spec v0.2와 같은 절차).

| 메커니즘 | 성공 시 기준 조건 문구 |
|---|---|
| `env.maven` | "host caches must be pre-warmed (dependencies and plugins in the host ~/.m2/repository; wrapper distributions extracted under ~/.m2/wrapper/dists in bin or only-script layout); Maven 3.9+ (maven.repo.local.tail); run with -o; host settings.xml, settings-security.xml and .mavenrc are not applied" |
| `env.go` | "all modules must already be in the host module cache with a complete go.sum; GOPROXY=off, -mod=readonly and GOTOOLCHAIN=local are set" |
| `env.dotnet` | "packages must already be restored on the host; run with --no-restore; host NuGet.Config is not applied" (+ G5 결과에 따라 "needs network loopback") |
| `env.deno` | G7a 성공: "dependencies must already be cached in the host DENO_DIR or vendored; run with --cached-only; measured on macOS only". G7b만 성공: "vendored dependencies only; run with --cached-only" |
| `env.pnpm` | "node_modules must already be installed on the host (pnpm install is host-only); corepack runs offline from the host corepack cache; host pnpm rc is not applied" |
| `env.poetry` | "the project virtualenv must already exist on the host (poetry install is host-only), as in-project .venv or in the default host virtualenvs directory created from the same project path; host poetry config is not read; keyring is disabled; measured on macOS only" |
| `env.uv` | "the project environment must already be synced on the host (uv sync is host-only); offline and frozen" (G11에서 `--no-sync`만 성공하면 "; run with uv run --no-sync") |
| `env.gradle` | 기존 문구의 "(…; Kotlin builds unmeasured, G1b)"를 G1b-K 성공 시 "(…; Kotlin JVM plugin builds measured, G1b-K)", 실패 시 "(…; Kotlin Gradle plugin builds fail, G1b-K)"로 바꾼다. 성공·실패 어느 쪽이든 gate 값 conditional은 유지 |

- (v0.2) 확정 문구(7.5 결과). 위 표의 성공 시 기준 문구를 쓰되 다음을 확정한다.
  - `env.maven`: 기준 문구 그대로. 단 T2 뒤 G2r-bin 재측정(plan M2)이 실패하면 끝에 "; bin-type mvnw unsupported (use mvn or only-script mvnw)"를 붙인다.
  - `env.dotnet`: 기준 문구 + "; needs network loopback (the vstest runner talks to the test host over loopback)".
  - `env.deno`: G7a 성공 문구.
  - `env.uv`: 기준 문구(`uv run`이 통과해 `--no-sync` 문구는 붙이지 않는다).
  - `env.gradle`: G1b-K 성공 문구 "(…; Kotlin JVM plugin builds measured, G1b-K)".
  - `env.go`, `env.pnpm`, `env.poetry`: 기준 문구 그대로.
  - 모든 새 키의 Codex·Claude gate는 `conditional`이다.

### 4.7 제안 marker (`TOOL_ENV_PRESET_MARKERS`)
- 추가:
  - `pnpm-lock.yaml`, `pnpm-workspace.yaml` → `pnpm`
  - `poetry.lock` → `poetry`
  - `uv.lock` → `uv`
- `pyproject.toml`은 도구를 특정할 수 없으므로 marker로 쓰지 않는다.
- 계산 절차·출력 형식은 이전 spec 4.7 그대로다. 4.4 결과로 network가 필요한 preset은 제안에서 loopback으로 올린다.

### 4.8 바꾸지 않는 계약
- lease 형식, reason code, `prepare-dispatch` 입력·출력 스키마. `envPresets` 허용값만 늘어난다.
- Codex 무력화 인자, G8 보류 검사.
- Gradle + `network:null` 처리(J4).
- Grok·Gemini adapter.

## 5. 스택 표 (이 spec 대상)

| 스택 | 방식 | preset | 호스트에서 읽는 경로 | 실행 조건(성공 시) | 측정 |
|---|---|---|---|---|---|
| Maven 3.9+ / mvnw(bin·only-script) | R + shim | `maven` | `~/.m2/repository`, `~/.m2/wrapper/dists/*` | `-o`, 호스트 예열 | G2r |
| Kotlin JVM (Gradle KGP) | R + shim | `gradle` | `~/.gradle/caches`, wrapper dists | `--offline`, 호스트 예열 | G1b-K |
| Go | R | `go` | 호스트 GOMODCACHE | 모든 module 캐시, 완전한 go.sum | G3 |
| .NET | R | `dotnet` | `~/.nuget/packages` | 호스트 restore 후 `--no-restore` | G5 |
| Deno | R + shim 또는 vendor | `deno` | 호스트 DENO_DIR `remote`·`npm` | `--cached-only` | G7a·G7b |
| pnpm (corepack) | R + shim | `pnpm` | corepack 캐시, 프로젝트 node_modules | 호스트 install | G9 |
| Poetry | R + shim | `poetry` | 호스트 virtualenvs 또는 in-project `.venv` | 호스트 install | G10 |
| uv | R | `uv` | 프로젝트 `.venv`, uv 관리 Python | 호스트 sync | G11 |

## 6. 파일별 변경

| 파일·계약 | 변경 여부 | 내용 또는 이유 |
|---|---|---|
| `lib/runtime/tool-access.mjs` | 변경 | 4.1 preset, 4.2 `TOOL_HOST_PATHS`·`resolveHostPaths`·`OPTIONAL_SHIM_HOST_PATH_IDS`·`hostPathPreflight`, 4.3 `prepareToolchainScratch`(maven only-script, corepack, poetry, deno), 4.4 `TOOL_ENV_PRESET_NETWORK`(측정 결과), 4.5 `FORBIDDEN`·`resolveForbidden`, 4.6 gate·조건 문구·주석, 4.7 marker |
| `lib/runtime/role-routing.mjs` | 변경 없음 | marker 표와 제안 계산은 `tool-access.mjs`(:322-339)에 있음 |
| `lib/runtime/role-supervisor.mjs` | 변경 없음 | `prepareToolchainScratch`·preflight 호출 지점이 그대로 |
| `lib/runtime/role-bridge-args.mjs` | 변경 없음 | env와 FORBIDDEN은 기존 `toolContext` 경로로 흐름 |
| `lib/runtime/native-host-service.mjs` | 변경 없음 | `resolveForbidden` 시그니처 불변(:180) |
| `lib/runtime/role-dispatch-store.mjs`, `command.mjs`, `role-observe.mjs`, `grok-sandbox.mjs` | 변경 없음 | lease 재검증이 새 id를 그대로 받음. 입력 스키마 불변. 플랫폼 범위 밖 |
| lease 형식, reason code, `prepare-dispatch` 입출력 스키마 | 변경 없음 | 4.8 |
| `shared/skill/runtime/*.mjs` | 변경 | `scripts/update-runtime-assets.mjs`로 재생성 |
| `tests/node/tool-access.test.mjs` | 변경 | preset 표·순서, 토큰·플랫폼 기본값, 선택 id preflight, FORBIDDEN(지적 3 포함), gate 키, marker |
| `tests/node/tool-access-scratch.test.mjs` | 변경 | only-script·corepack·poetry·deno shim, 상한, 호스트 무변경, `removeScratch` 뒤 대상 보존 |
| `tests/node/role-routing-dispatch.test.mjs` | 변경 | 새 marker 제안, 4.4 결과 network 상향 |
| `tests/node/role-bridge-args.test.mjs` | 변경 | 새 preset env의 Codex·Claude 동등성 |
| `tests/node/fixtures/bridge-args-golden.json` | 변경 | 4.5 새 보호 항목으로 `domains` 모드 출력 변경(O9) |
| `tests/node/fixtures/installed-layout-golden.json` | 변경 | 런타임 해시 |
| `shared/skill/references/coordination-common.md` | 변경 | 11절 |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md` | 변경 | 11절 |
| 이전 spec `2026-12-07-bridge-toolchain-access-design.md` | 변경 없음 | 대체 관계는 머리말과 결정 기록 |
| 설치본 `~/.claude/skills/arc` | 변경 없음 | 릴리스 단계 별도 작업 |

## 7. 측정 gate (Orchestrator가 host에서 실행, 커밋 없음)

### 7.1 공통 규칙
- **실행 방법**: 이전 spec OJ1과 같다.
  - 이 브랜치의 구현 함수(`buildToolContext`, `buildCodexArgs`, `buildClaudeArgs`, `prepareToolchainScratch`)가 만든 인자·env·shim으로 host에서 `codex sandbox`(Codex)와 `claude -p`(Claude)를 실행한다.
  - 역할은 `arc_tester`다. `toolAccess`는 `{network: <loopback|null>, domains:[], unixSockets:[], paths:[], services:[], envPresets:[<preset>]}`이다.
  - worktree는 각 측정 디렉터리다.
- **각 측정 실행 조합**: (Codex, Claude) × (loopback, null)
  - 판정은 loopback 결과로 한다. null 결과는 4.4에만 쓴다.
- **기록**: CLI·툴체인 버전과 날짜.
- **측정 루트**: `M=/private/tmp/arc-measure-20261208`(저장소 밖). 각 측정 디렉터리는 `git init -q`로 만든다.
- **호스트 무변경 판정**
  - sandbox 실행 직전과 직후에 각 대상 호스트 디렉터리를 스냅샷해 비교한다.
    ```sh
    snap() { find "$1" -print0 2>/dev/null | xargs -0 stat -f '%N %m %z' | LC_ALL=C sort; }
    snap "$DIR" > before.txt   # sandbox 실행
    snap "$DIR" > after.txt && diff before.txt after.txt
    ```
  - 차이 0건이어야 한다.
  - 측정과 무관한 호스트 daemon이 만든 변경은 원인을 확인해 제외하고 기록한다.
  - 예열 단계(호스트 실행)는 판정 대상이 아니다.
- **결과와 gate 값**
  - 성공이고 일반 조건 외 조건이 없으면 `pass`
  - 조건이 있으면 `conditional`
  - 실패하거나 설치에 실패하면 `held`
  - held 문구: 설치 실패는 "toolchain not installed", 실행 실패는 "not verified: <원인 요지>"
  - held·미측정 override는 없다(D-U3).
- **금지**: 사용자 설정 파일을 읽거나 바꾸지 않는다(2.3). 예열은 사용자의 실제 캐시(`~/.m2`, `~/.gradle`, `~/go`, `~/.nuget`, Deno·Poetry·uv·pnpm 캐시)에 쓴다. 사용자가 허용했다(D-U2).

### 7.2 설치와 버전 기록 (측정 전 1회)
```sh
brew install maven go dotnet deno poetry
mvn -v; go version; dotnet --version; deno --version; poetry --version
uv --version; pnpm --version; corepack --version; node --version; java -version
codex --version; claude --version
ls -l "$(command -v pnpm)"          # O4: corepack shim인지 npm 전역 설치인지
```
- 어떤 패키지의 설치가 관리자 권한을 요구하거나 실패하면 그 스택만 held("toolchain not installed")로 두고 Orchestrator가 보고한다(O5).
- cask는 쓰지 않는다.

### 7.3 스택별 측정

| ID | 대상 | 호스트 예열 (네트워크, host에서) | sandbox 명령 | 무변경 대상 | 통과 기준 → gate |
|---|---|---|---|---|---|
| G2r | Maven·mvnw | 아래 G2r 블록 | `$M/maven`: `mvn -o -B test`. `$M/maven-os`·`$M/maven-bin`: `./mvnw -o -B test` | `~/.m2/repository`, `~/.m2/wrapper/dists` | 셋 다 BUILD SUCCESS(테스트 2개 통과) → conditional(4.6). `mvn`만 성공 → conditional + "mvnw unsupported". only-script만 실패 → conditional + "only-script mvnw unsupported". 모두 실패 → held |
| G1b-K | Kotlin JVM | 아래 G1b-K 블록 | `./gradlew test --offline`, `./gradlew test --offline --no-daemon` (`envPresets:["gradle"]`) | `~/.gradle/caches/modules-2`, `~/.gradle/wrapper/dists` | 둘 다 BUILD SUCCESSFUL → 4.6 `env.gradle` 성공 문구. 실패 → 실패 문구. gate 값은 conditional 유지 |
| G3 | Go | 아래 G3 블록 | `go test ./...` | `$(go env GOMODCACHE)` | 성공(테스트 2개) → conditional. 실패 → held |
| G5 | .NET | 아래 G5 블록 | `dotnet test --no-restore` | `~/.nuget/packages`, `~/.dotnet`(있으면) | loopback 성공 → conditional(null 실패면 4.4 loopback 추가와 문구 보강). 실패 → held |
| G7a | Deno(호스트 캐시) | 아래 G7 블록 | `$M/deno`: `deno test --cached-only` | 호스트 DENO_DIR | 성공 → conditional(G7a 문구) |
| G7b | Deno(vendor) | 아래 G7 블록 | `$M/deno-vendor`: `deno test --cached-only` | 호스트 DENO_DIR | G7a 실패이고 G7b 성공 → conditional(G7b 문구)이며 deno shim은 유지(무해, J10). 둘 다 실패 → held |
| G9 | pnpm | 아래 G9 블록 | `pnpm test` | `~/.cache/node/corepack`(있으면), `$(pnpm store path)` | 성공 → conditional. 실패 → held |
| G10 | Poetry | 아래 G10 블록 | `$M/poetry`, `$M/poetry-inproject`: `poetry run pytest` | `$(cd $M/poetry && poetry env info --path)`의 상위 virtualenvs 디렉터리 | 둘 다 성공 → conditional(4.6). in-project만 성공 → conditional + "in-project .venv only". 모두 실패 → held |
| G11 | uv | 아래 G11 블록 | `uv run pytest`, `uv run --no-sync pytest` | `$(uv cache dir)`, `~/.local/share/uv` | 첫 명령 성공 → conditional. `--no-sync`만 성공 → conditional + `--no-sync` 문구. 둘 다 실패 → held |

모든 테스트 샘플은 일반 테스트 1개와 loopback 연결 테스트 1개로 구성한다. loopback 테스트는 프로세스 안에서 서버 소켓을 열고 연결한다.

**G2r 블록**
```sh
mkdir -p "$M/maven/src/test/java/arc" && cd "$M/maven" && git init -q
# pom.xml: groupId arc, artifactId g2r, maven.compiler.release 17,
#   test 의존 org.junit.jupiter:junit-jupiter(측정 시 최신 5.x 고정), maven-surefire-plugin(최신 3.x 고정)
# src/test/java/arc/G2Test.java: assertEquals 1개 + java.net.ServerSocket loopback 1개
mvn -B test
mvn -B dependency:go-offline
cp -R "$M/maven" "$M/maven-os"  && cd "$M/maven-os"  && rm -rf target && mvn -B wrapper:wrapper -Dtype=only-script && ./mvnw -B test
cp -R "$M/maven" "$M/maven-bin" && cd "$M/maven-bin" && rm -rf target && mvn -B wrapper:wrapper -Dtype=bin && ./mvnw -B test
ls ~/.m2/wrapper/dists      # only-script(apache-maven-<v>/<hash>)와 bin(apache-maven-<v>-bin/<hash>/apache-maven-<v>) 배치 확인
```

**G1b-K 블록**
```sh
mkdir -p "$M/kotlin/src/test/kotlin" && cd "$M/kotlin" && git init -q
G="$(ls -d ~/.gradle/wrapper/dists/gradle-9.7.1-bin/*/gradle-9.7.1 | head -1)/bin/gradle"
"$G" wrapper --gradle-version 9.7.1
# settings.gradle.kts: rootProject.name = "g1bk"
# build.gradle.kts: plugins { kotlin("jvm") version "<측정 시 최신 안정판, 기록>" }
#   repositories { mavenCentral() }, dependencies { testImplementation(kotlin("test")) }, tasks.test { useJUnitPlatform() }
# src/test/kotlin/G1bkTest.kt: assertEquals 1개 + java.net.ServerSocket loopback 1개
./gradlew test
```

**G3 블록**
```sh
mkdir -p "$M/go" && cd "$M/go" && git init -q && go mod init example.com/arcg3
# g3_test.go: github.com/google/go-cmp/cmp.Diff 사용 테스트 1개 + net.Listen("tcp","127.0.0.1:0") 테스트 1개
go get github.com/google/go-cmp@latest && go mod tidy && go test ./...
```

**G5 블록**
```sh
cd "$M" && dotnet new xunit -o dotnet && cd dotnet && git init -q
# 기본 테스트 1개 + System.Net.Sockets.TcpListener(IPAddress.Loopback, 0) 테스트 1개 추가
dotnet test
```

**G7 블록**
```sh
mkdir -p "$M/deno" && cd "$M/deno" && git init -q
# deno.json: {"imports":{"@std/assert":"jsr:@std/assert@1"}}
# g7_test.ts: assertEquals 1개 + Deno.listen({hostname:"127.0.0.1",port:0}) 1개
deno test --allow-net=127.0.0.1
cp -R "$M/deno" "$M/deno-vendor" && cd "$M/deno-vendor"
# deno.json에 "vendor": true 추가
deno install && deno test --allow-net=127.0.0.1
```
sandbox 명령에도 `--allow-net=127.0.0.1`을 붙인다.

**G9 블록**
```sh
mkdir -p "$M/pnpm" && cd "$M/pnpm" && git init -q
# package.json: {"name":"arcg9","private":true,"scripts":{"test":"node --test"},"devDependencies":{"is-number":"7.0.0"}}
#   O4 결과 corepack 경유이면 "packageManager":"pnpm@<pnpm --version 값>" 추가
# g9.test.mjs: is-number import 테스트 1개 + node:net loopback 1개
pnpm install && pnpm test
```

**G10 블록**
```sh
mkdir -p "$M/poetry/tests" && cd "$M/poetry" && git init -q
# pyproject.toml: [tool.poetry] package-mode = false, [tool.poetry.group.dev.dependencies] pytest = "<측정 시 최신 고정>"
# tests/test_g10.py: assert 1개 + socket loopback 1개
poetry install && poetry run pytest && poetry env info --path
cp -R "$M/poetry" "$M/poetry-inproject" && cd "$M/poetry-inproject"
POETRY_VIRTUALENVS_IN_PROJECT=true poetry install && poetry run pytest
```

**G11 블록**
```sh
mkdir -p "$M/uv" && cd "$M/uv" && git init -q
uv init --package --name arcg11 . && uv add --dev pytest
# tests/test_g11.py: assert 1개 + socket loopback 1개
uv sync && uv run pytest
```

- (v0.2) 측정 중 위 블록을 다음처럼 보정했다. 측정 대상과 판정 기준은 바꾸지 않았다.
  - G1b-K: `gradle wrapper`는 settings 파일이 있어야 실행되므로 `settings.gradle.kts`·`build.gradle.kts`를 먼저 쓰고 wrapper를 만들었다. `kotlin { jvmToolchain(17) }`를 더했다.
  - G10: Poetry 2.5가 Python 제약 없이 pytest 9.2를 풀지 못해 `[tool.poetry.dependencies] python = ">=3.10"`을 더하고 `poetry install --no-root`로 설치했다.
  - G9: O4 결과 pnpm이 corepack shim이라 `packageManager: "pnpm@12.26.0"`을 넣었다.

### 7.4 측정 결과 기록
- 측정이 끝나면 Orchestrator가 이 spec에 "7.5 측정 결과" 표(ID, 결과, codex/claude gate, 조건 문구 요지, 4.4 network 결과)를 추가하는 개정을 만들고 승인을 받는다.
- 형식은 이전 spec 7.1과 같다.

### 7.5 측정 결과 (v0.2)
- 날짜 2026-12-08. CLI: Codex 0.174.0, Claude 2.1.337. 툴체인: Maven 3.10.2(wrapper 3.3.4, JUnit 5.14.5, surefire 3.6.1), Java 17.0.19, Gradle 9.7.1 + Kotlin 2.5.0, Go 1.27.4(go-cmp latest), .NET SDK 11.0.100(xunit 템플릿), Deno 2.9.8(@std/assert 1.0.19), pnpm 12.26.0(corepack 0.34.7, O4: corepack shim), Node 22.21.0, Poetry 2.5.2(pytest 9.2.0), uv 0.13.13.
- 하네스: T1 커밋 `a65a2b0a`의 `buildToolContext`·`buildCodexArgs`·`buildClaudeArgs`·`prepareToolchainScratch`. 측정 루트 `/private/tmp/arc-measure-20261208`. Claude는 `claude -p --model haiku`로 명령 하나를 실행했다.
- 호스트 무변경: 56회 실행 모두 대상 디렉터리 `snap` 차이 0건.

| ID | 결과(loopback) | codex | claude | 조건 문구 요지 | 4.4 null 결과 |
|---|---|---|---|---|---|
| G2r | `mvn -o`·only-script `mvnw` 통과(테스트 2). bin `mvnw`는 zip 부재로 다운로드 시도 실패, zip symlink 수동 추가 시 통과 | conditional | conditional | 기준 문구(4.6 v0.2, D-U7 zip shim 전제. M2 재측정) | 샘플 loopback 테스트만 실패 → 추가 안 함 |
| G1b-K | `gradlew test --offline` daemon·no-daemon 모두 BUILD SUCCESSFUL | conditional(기존) | conditional(기존) | "Kotlin JVM plugin builds measured, G1b-K" | 빌드 자체 실패(SocketException) → gradle loopback 유지 |
| G3 | `go test ./...` 통과(테스트 2) | conditional | conditional | 기준 문구 | 샘플 loopback 테스트만 실패 → 추가 안 함 |
| G5 | `dotnet test --no-restore` 통과(테스트 2) | conditional | conditional | 기준 문구 + needs network loopback | vstest 러너 중단(Test Run Aborted) → dotnet loopback 추가 |
| G7a | `deno test --cached-only` 통과(호스트 DENO_DIR) | conditional | conditional | G7a 문구 | 샘플 loopback 테스트만 실패 → 추가 안 함 |
| G7b | vendor 프로젝트도 통과 | (G7a로 판정) | (G7a로 판정) | – | 같음 |
| G9 | `pnpm test` 통과(corepack offline) | conditional | conditional | 기준 문구 | 샘플 loopback 테스트만 실패 → 추가 안 함 |
| G10 | 기본 virtualenvs·in-project `.venv` 모두 `poetry run pytest` 통과 | conditional | conditional | 기준 문구 | 샘플 loopback 테스트만 실패 → 추가 안 함 |
| G11 | `uv run pytest`·`uv run --no-sync pytest` 모두 통과 | conditional | conditional | 기준 문구 | 샘플 loopback 테스트만 실패 → 추가 안 함 |

- Claude 실행 1건(G1b-K no-daemon loopback)에서 모델이 종료 코드 출력을 위해 `; echo EXIT_CODE=$?`를 덧붙였다. 측정 명령 자체는 바뀌지 않았다.

## 8. 수용 기준
1. `REQUESTABLE_ENV_PRESETS`가 4.1 순서다. 새 preset과 변경된 `deno` env가 4.1 표와 같다. 모든 requestable preset을 한 번에 렌더링해도 키 충돌이 없다(`daemon-off`+`gradle` 포함).
2. 호스트 경로
   - `resolveHostPaths`가 4.2 표대로 해석한다(우선 env → 플랫폼 기본값). 플랫폼 키가 없으면 `undefined`다. 기존 두 인자 호출 결과는 바뀌지 않는다.
   - 선택 id는 없으면 preflight를 통과하고 shim을 건너뛴다. 있고 4.2 규칙 1–6 중 하나를 어기면 prepare와 supervisor 모두 `permission_scope_unverified`다.
3. shim
   - maven only-script: 4.3 조건을 만족하는 항목만 반영한다. `bin/mvn`이 없거나 이름이 맞지 않거나 symlink 디렉터리면 건너뛴다. 기존 `-bin` 결과는 그대로다.
   - corepack: 4.3대로 version 디렉터리 symlink와 `lastKnownGood.json` 복사(일반 파일, 64 KiB 이하만)를 한다.
   - poetry: virtualenvs symlink 1개를 만든다.
   - deno: `remote`·`npm` symlink를 만든다.
   - 모두 preset을 부여했을 때만 생기고, 64개 상한을 지키며, 호스트 트리 해시가 변하지 않는다. `removeScratch` 뒤에도 대상이 남는다.
4. FORBIDDEN
   - 주입한 env에서 `GRADLE_USER_HOME`·`CARGO_HOME`을 옮기면 4.5 지적 3 항목이 해석 경로로 `write`·`readWhenExternal`에 들어간다.
   - 옮기지 않으면 중복 없이 변경 전과 같은 항목이다(새 스택 항목 제외).
   - 새 스택 자격 증명 항목은 `domains` 모드에서 Codex filesystem `"none"`과 Claude `denyRead`·`Read(...)` deny에 들어간다.
5. marker 4개(4.7)가 각각 해당 preset을 제안한다. `pyproject.toml`만 있는 경우 제안이 없다.
6. gate
   - `env.maven`, `env.go`, `env.dotnet`, `env.deno`, `env.pnpm`, `env.poetry`, `env.uv`의 Codex·Claude 값이 pass/conditional/held 중 하나이고, 근거 주석(CLI 버전, 날짜, 측정 ID)이 있다.
   - `env.gradle` 조건 문구가 G1b-K 결과를 반영한다.
   - Grok은 `unmeasured`, Gemini는 `held`다.
7. 4.4 `TOOL_ENV_PRESET_NETWORK`가 7절 null·loopback 결과와 일치한다.
8. 7.5 측정 결과가 spec에 기록되어 있다(버전, 날짜, 호스트 무변경 차이 0건 또는 제외 사유).
9. `shared/skill/runtime/` 사본이 원본과 같고 `runtime-assets` 테스트가 통과한다. bridge args·설치 골든이 갱신되어 있다.
10. 11절 문서 변경이 반영되어 있다. held이거나 측정하지 않은 항목은 "동작한다"고 쓰여 있지 않다.
11. 전체 node 테스트가 통과한다.

- (v0.3) AC12: `GRADLE_USER_HOME=/opt/gradle/`·`/g/../c` 같은 비정규 절대 경로에서 `resolveForbidden`이 정규화한 경로 아래 4.5 항목을 포함한다. 상대 경로는 항목을 더하지 않는다. 기본값과 같은 값(끝 `/` 포함)은 중복 항목을 만들지 않는다.
- (v0.3) AC13: `docs/harness-operation.md`·`-ko.md`의 C2 행이 코드·gate 표·7.5와 같다(gradle·maven·go·cargo·dotnet·bundler·deno·pnpm·poetry·uv 모두 Codex·Claude `conditional`).

## 9. 위험과 보완
| ID | 위험 | 보완 |
|---|---|---|
| R1 | shim symlink로 호스트 venv·캐시·배포판이 노출됨 | 읽기 전용(sandbox가 쓰기 거부), realpath 제한, 이름 정규식, 64개 상한 |
| R2 | Poetry·Deno가 symlink를 따라 호스트에 쓰려 해 실패 | 7절 측정에서 held로 판정. Deno는 vendor 대안(G7b) |
| R3 | corepack이 `package.json`을 고치거나 다운로드를 시도함 | `COREPACK_ENABLE_AUTO_PIN=0`, `COREPACK_ENABLE_NETWORK=0` |
| R4 | Linux 기본 경로 미측정 | 조건 문구 "measured on macOS only". 경로가 없으면 선택 id는 건너뜀 |
| R5 | 측정 예열이 사용자 캐시를 키움 | 사용자 허용(D-U2). 설치·예열 명령을 7절에 고정 |
| R6 | 툴 실행 중 keyring·Keychain 접근 | `PYTHON_KEYRING_BACKEND` null. Keychain은 기존 host 전용 |
| R7 | 호스트 설정(poetry `virtualenvs.path`, pnpm rc, Maven settings)이 반영되지 않아 차이가 생김 | 조건 문구로 공개. 설정은 읽지 않음(이전 spec J5와 같은 이유) |

## 10. 테스트 전략
- 단위(`tool-access.test.mjs`): 4.1 표·순서·충돌, 4.2 해석(플랫폼 주입), 선택 id preflight(io 주입, ENOENT·규칙 위반), 4.5 FORBIDDEN(옮김·기본·중복 제거), gate 키, marker.
- scratch(`tool-access-scratch.test.mjs`): 가짜 호스트 트리(only-script 정상, `bin/mvn` 없음, `-bin`과 공존, corepack v1 정상·이름 불일치·큰 `lastKnownGood.json`, poetry virtualenvs, deno remote·npm, symlink 디렉터리, 64개 초과)로 결과 배치, 호스트 해시 불변, `removeScratch` 뒤 대상 보존을 검사한다.
- args(`role-bridge-args.test.mjs`): 새 preset env의 Codex `shell_environment_policy.set`와 Claude settings `env` 동등성. golden 갱신.
- routing(`role-routing-dispatch.test.mjs`): 새 marker 제안, network 상향(4.4 결과).
- 실제 CLI 동작은 7절 측정 gate로만 판정한다.

## 11. 문서 변경
- **`shared/skill/references/coordination-common.md` "Bridge tool access"**
  - :203 preset 목록에 `pnpm`, `poetry`, `uv`를 추가한다.
  - 실행 조건 예시에 `--cached-only`, `uv run --no-sync`(해당 시)를 더한다.
  - :207 host 전용 목록은 그대로 둔다.
- **`docs/harness-operation-ko.md`, `docs/harness-operation.md`**
  - `envPresets` 표에 새 preset 3개를 넣는다.
  - 스택별 gate 값과 조건 요지를 7.5 결과로 적는다.
  - 선택 호스트 경로 설명.
  - 지적 3(옮긴 호스트 경로 보호).
  - host 전용 테스트(Docker 등)는 Orchestrator host 검증이라는 점.

## 12. 확인 항목
| ID | 확인 | 해결 시점·방법 | 결과에 따른 처리 |
|---|---|---|---|
| O4 | host pnpm이 corepack shim인가 | 7.2 `ls -l "$(command -v pnpm)"` | corepack이면 G9 샘플에 `packageManager` 추가. 아니면 corepack shim 없이 측정하고, 조건 문구에서 corepack 구절을 측정 결과대로 고친다 |
| O5 | `brew install dotnet`(및 다른 패키지)이 관리자 권한 없이 끝나는가 | 7.2 실행 | 실패한 스택만 held "toolchain not installed". Orchestrator가 사용자에게 보고 |
| O6 | Poetry가 symlink된 호스트 venv에서 `poetry run` 때 venv에 쓰려 하는가 | G10 | 쓰기 실패면 G10 판정 규칙대로(in-project만 또는 held) |
| O7 | Deno가 호스트 캐시 symlink에서 lock·메타데이터를 쓰려 하는가 | G7a | 실패면 G7b 판정 |
| O8 | 각 스택(특히 .NET VSTest)이 network null에서 실패하는가 | 7.1 조합 | 4.4 규칙대로 `TOOL_ENV_PRESET_NETWORK` 갱신 |
| O9 | `bridge-args-golden.json`의 `domains` 모드 출력이 4.5로 바뀌는가 | 구현 task의 golden 테스트 | 바뀐 항목이 4.5 새 항목뿐인지 Orchestrator가 diff로 확인한 뒤 fixture 갱신 |

## 13. 결정 기록

### 13.1 사용자 결정
| ID | 결정 | 고른 것 | 버린 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D-U1 | 대상 스택 | Maven(mvnw only-script 포함), Kotlin, Go, .NET, Deno, pnpm/corepack, Poetry, uv | SwiftPM·Android·PHP·unix socket·Playwright firefox/webkit 포함: 사용자가 범위 밖으로 정함 | 2.1, 5절 |
| D-U2 | 측정 호스트 설치·예열 (B-D1) | A: Homebrew 설치와 샘플 예열 허용, 명령 명시 | B held 유지: 목표 미달. C 다른 호스트·CI: 제공된 호스트가 없음 | 7.2–7.3 |
| D-U3 | held·미측정 override (B-D2) | A: 두지 않음 | B 위험 수락 허용: "측정하지 않은 것을 동작한다고 쓰지 않음" 원칙과 충돌 | 2.2, 7.1 |
| D-U4 | host 전용 테스트 (B-D4) | A: Orchestrator host 검증 유지 | B native Tester 대체: 사용자 역할 플랫폼 config를 우회. C docker socket 부여: 사실상 host root이고 자격 증명 노출 | 2.2 |
| D-U5 | 플랫폼 | Codex·Claude | Grok·Gemini 포함: 측정 수단과 범위 밖 | 머리말 |
| D-U8 | 비정규 절대 경로의 옮긴 홈 보호 (최종 리뷰 F2, v0.3) | 정규화 후 보호 항목 추가(4.5) | 알려진 한계로 기록: 끝 `/`만으로 자격 증명 보호가 빠짐 | 4.5, AC12, follow-up task |
| D-U7 | bin 타입 mvnw (측정 후, v0.2) | maven shim이 bin 배포판 zip도 symlink(4.3) | 조건 문구 "bin-type mvnw unsupported"로만 기록: 흔한 기본 wrapper 형식을 막음 | 4.3, 4.6, 7.5, plan T2·M2 |
| D-U6 | 문서 구성 | spec·plan 2쌍, cooperative spec 먼저 | 하나로 합침: 공유 계약이 없고 측정 대기에 묶임 | 머리말 |

### 13.2 작성자 판단
| ID | 판단 | 버린 대안과 이유 | 영향 |
|---|---|---|---|
| J1 | only-script mvnw는 `<hash>` 디렉터리 자체를 symlink(`bin/mvn` 존재 조건) | 배포판 복사: 용량과 쓰기. mvnw 파싱: 저장소 입력 신뢰(이전 spec J1) | 4.3, G2r |
| J2 | `caches`의 `POETRY_CACHE_DIR`·`UV_CACHE_DIR`은 그대로 | 새 preset에서 재정의: `renderEnv` 충돌 throw. `caches` 수정: 기존 측정(B4) 무효 | 4.1 |
| J3 | `TOOL_HOST_PATHS` 플랫폼별 기본값, `resolveHostPaths`에 선택 인자 `platform` | 우선 env 필수: 대부분의 호스트에서 preset을 쓸 수 없음 | 4.2 |
| J4 | Gradle + `network:null`은 변경 없음 | `invalid_request`로 거부: 이전 spec 4.3 결정을 뒤집을 근거 없음(Tester 기본 loopback, 제안이 상향) | 2.2 |
| J5 | 지적 3은 `resolveForbidden` 내부 해석 + 같은 경로 합치기, 시그니처 불변 | 시그니처에 hostPaths 추가: 호출 지점 3곳 변경 | 4.5 |
| J6 | 선택 shim id 개념 도입(없으면 건너뜀, 있으면 규칙 1–6) | 필수 id: corepack·Deno·Poetry 캐시가 없는 호스트에서 preset 전체가 보류됨 | 4.2 |
| J7 | 측정은 Tester 역할, loopback과 null 두 조합 | Implementer 별도 측정: gate는 역할 공통이고 network 요구는 null 결과로 판단 가능 | 7.1, 4.4 |
| J8 | Poetry는 env 토큰 대신 scratch `virtualenvs` symlink | `POETRY_VIRTUALENVS_PATH=<H:…>`: 호스트 디렉터리가 없으면 in-project 사용자도 보류 | 4.1, 4.3 |
| J9 | corepack `lastKnownGood.json`은 복사(64 KiB 상한), version 디렉터리는 symlink | symlink: corepack이 갱신하려 할 때 실패 위험. 복사 안 함: 버전 미지정 프로젝트가 네트워크를 시도 | 4.3 |
| J10 | Deno shim은 G7a가 실패해도 유지 | 제거: vendor 프로젝트에는 무해하고 spec 재개정 비용 | G7b |
| J11 | 설치는 Homebrew formula(cask 아님), Kotlin wrapper는 호스트 기존 Gradle 9.7.1 배포판으로 생성 | cask: 관리자 권한. `brew install gradle`: 불필요한 설치 | 7.2, G1b-K |
| J12 | 새 자격 증명·설정 항목(4.5)은 파일 단위 읽기 거부 + 설정 디렉터리 쓰기 금지 | 캐시 디렉터리 단위 거부: 읽기 재사용이 막힘(이전 spec J14) | 4.5 |
| J13 | 샘플마다 loopback 테스트를 포함 | 일반 테스트만: 4.4 판단 근거 부족 | 7.3 |
| J14 | `pyproject.toml`은 marker로 쓰지 않음 | 쓰면 도구를 오판함 | 4.7 |

### 13.3 Orchestrator 검토와 builder check
- Orchestrator 검토(2026-12-08): 저장본을 처음부터 다시 읽음. `caches`의 `POETRY_CACHE_DIR=<S>/cache/poetry`(`tool-access.mjs:43`)가 4.3 poetry shim 위치 `<S>/cache/poetry/virtualenvs`와 일치하고, `deno` 기존 env(:64)가 4.1 표와 일치함을 확인.
- builder check 수행(호스트 경로 토큰·선택 shim·preset이 여러 파일에 걸친 공유 계약): 남은 중요 항목 없음. 확인이 필요한 곳은 O4~O9에 해결 시점과 결과별 처리가 있음.
- OJ1 (경미): 측정 실행 하네스는 이전 작업의 측정 방식(OJ1, 저장소 밖 scratch 스크립트)을 재사용한다. 산출물이 바뀌지 않으므로 Orchestrator 판단.

## 개정 이력
- v0.1 (2026-12-08): Architect 첫 초안.
- v0.2 (2026-12-08): 측정 결과 반영(7.5), 4.4 판정 해석과 결과(dotnet loopback), 4.6 확정 문구, 7.3 블록 보정 기록, D-U7(bin 배포판 zip shim, 4.3).
- v0.3 (2026-12-08): 최종 리뷰 수정. D-U8(4.5 비정규 절대 경로 정규화), AC12·AC13(문서 C2 행). follow-up task로 반영(F1, F2).
