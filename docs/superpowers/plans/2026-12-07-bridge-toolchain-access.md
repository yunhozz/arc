# bridge 툴체인 접근 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: top-level task마다 새 Implementer(Codex bridge, TDD)와 새 Tester(Codex bridge, task 모드)를 배정한다. 측정 M1은 Orchestrator가 host에서 실행하며 커밋하지 않는다. 모든 task를 수용·커밋한 뒤 Tester final 모드, 그다음 Reviewer가 전체 변경을 1회 검토한다.)

- 작성: Planner(초안). 검토·확정: Orchestrator.
- 상태: 초안(승인 전). 깊이: Architectural, 위험 high. workflow: `tester-toolchain-access`
- approvalRef: (plan 승인 후 Orchestrator가 기록)

**Goal:** bridge Implementer·Tester가 호스트 캐시를 읽기 전용으로 재사용하고 쓰기는 scratch에만 해서 같은 툴체인 테스트를 같은 방식으로 실행하게 한다. 권한은 ARC가 부여한 것만 인정한다.

**Architecture:**
- `lib/runtime/tool-access.mjs`에 둘 것
  - preset 7개
  - `<H:id>` 토큰 해석·검증
  - gate·조건 문구
  - FORBIDDEN 추가분
  - `validateToolPaths`
  - shim 생성 `prepareToolchainScratch`
  - 제안 순수 함수 `suggestToolAccess`
- `role-supervisor.mjs`는 scratch를 만든 직후 shim을 준비한다.
- `role-bridge-args.mjs`는 Codex sandbox mode 쓰기 역할에 무력화 인자 두 개를 넘긴다.
- `role-routing.mjs`는 marker로 `toolAccessSuggestion`을 계산한다.
- gate 값과 G8 보류 검사는 Orchestrator 측정(M1) 결과를 따른다.

**Tech Stack:** Node ≥22 ESM, `node:test`, `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`

**Spec:** `docs/superpowers/specs/2026-12-07-bridge-toolchain-access-design.md`
- v0.1, SHA-256 `2fd241bf60d2b2db57edc1f9c69f02687709c51454ebb2cc481b8c65c3235d65`
- 승인 `user-approval-spec-v0.1-2026-12-07`(J1–J15, OJ1, OJ2, D-U1–D-U7 포함)
- 이 계획은 spec을 고치지 않는다. 측정 결과로 spec 문구를 바꾸는 일(C2)은 Orchestrator가 한다.

## 실행 환경과 기준
- 저장소 `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/bridge-toolchain-access`, 기준 HEAD `4d9135385ace0dabd99acbe3c923571bc7e3ecb0`.
- Implementer `allowedPaths`: 각 task의 **Files** 목록, `shared/skill/runtime/`의 해당 사본, `MANIFEST.sha256`.
- 커밋
  - Orchestrator가 task를 수용한 뒤 task당 하나씩 만든다.
  - 형식은 `type(scope): 한국어 설명`이다.
  - M1은 커밋하지 않는다.
- 순서: T1 → T2 → T3 → T4 → T5 → M1 → T6 → T7 → T8. 모두 순차로 진행한다(P-J2).
- 공통 마무리 단계 "사본·MANIFEST 갱신". `lib/runtime` 또는 `shared/skill`을 고친 모든 task는 커밋 전에 다음을 실행한다.
  1. `node scripts/update-runtime-assets.mjs`
  2. `node scripts/update-manifest.mjs`
  3. `node scripts/update-runtime-assets.mjs --check` → 차이 없음
  4. `npm run check:manifest` → 통과
  5. `node --test tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs` → PASS

## Global Constraints
- 새 reason code를 만들지 않는다. `invalid_request`와 `permission_scope_unverified`만 쓴다. shim 실패는 기존 `execution_failed`다.
- `TOOL_PATHS`는 `{}`로 유지한다(등록 ID 0개).
- `roleAccess`, lease 형식, `prepare-dispatch` 입력 스키마, `command.mjs`는 바꾸지 않는다.
- `ALWAYS_ENV_PRESETS`는 `['base','caches']` 그대로다.
- env 이름 규칙은 `^[A-Za-z_][A-Za-z0-9_]*$`, 토큰 정규식은 `<H:([a-z][a-z0-9-]*)>`다.
- 호스트에는 아무것도 쓰지 않는다. 새 디렉터리는 0700, 새 파일은 0600이다.
- 제안(`toolAccessSuggestion`)은 lease·`toolAccess.conditions`·실행 인자에 영향을 주지 않는다.
- Grok·Gemini gate는 자동 값(Grok `unmeasured`, Gemini `held`)이다.
- 측정하지 않았거나 held인 항목을 문서에 "동작한다"고 쓰지 않는다.
- `shared/skill/runtime/*.mjs`를 손으로 고치지 않는다(J13).
- 기존 spec `2026-11-24-bridge-sandbox-tool-access-design.md`는 고치지 않는다(J11).
- 툴체인은 설치하지 않는다(OJ2). 측정할 수 없으면 `held`로 두고 "toolchain not installed"를 적는다.
- task 검사에서는 전체 회귀를 돌리지 않는다.
- 테스트의 임시 디렉터리는 `fs.realpath(await fs.mkdtemp(...))` 값을 쓴다(macOS `/var` → `/private/var`, 4.2 규칙 3).

## Review Focus
1. macOS 임시 디렉터리·홈 경로가 symlink를 거치는 경우: `realpath !== value`이면 거부해야 한다. 정상 입력 테스트는 realpath를 넣어야 한다. (T1)
2. shim 준비 실패 시 scratch 정리: `prepare`가 `createdScratch`를 대입한 뒤 실패하면 scratch가 `removeScratch`로 지워져야 한다. 호스트 symlink 대상은 남아야 한다. (T3)
3. 호스트 dists의 `<hash>` 또는 `<dist>`가 symlink이거나 realpath가 `<H:id>` 밖이면 shim을 만들지 않는다. 그 항목은 건너뛰고 실패로 보지 않는다. (T3)
4. cwd가 worktree 루트와 같거나 그 하위일 때 marker 중복 제거와 상대 경로. 명시 `toolAccess`가 무효(deny)이거나 hold이면 필드가 없어야 한다. (T5)
5. Codex `exec resume`에도 무력화 인자가 붙어야 한다. profile mode·읽기 전용 역할에는 붙지 않아야 한다. (T4)

## 파일 및 계약 변경 표기

| 파일·계약 | 변경 | task |
|---|---|---|
| `lib/runtime/tool-access.mjs` | 변경: preset·토큰·gate(T1), FORBIDDEN·`validateToolPaths`(T2), `prepareToolchainScratch`(T3), `suggestToolAccess`·marker 표(T5), gate 측정값·조건 문구(T6) | T1,T2,T3,T5,T6 |
| `lib/runtime/role-supervisor.mjs` | 변경: `scratchIo.prepare` 주입과 호출 | T3 |
| `lib/runtime/role-bridge-args.mjs` | 변경: Codex sandbox mode 무력화 인자. preset env 경로(:305-307)는 변경 없음 | T4 |
| `lib/runtime/role-routing.mjs` | 변경: `toolAccessSuggestion`(T5). G8 보류 검사(T7, 결과가 넓힘 또는 측정 불가일 때만) | T5,T7 |
| `lib/runtime/role-observe.mjs` | G8-claude가 넓힘 또는 측정 불가이면 변경(T7), 넓히지 않음이면 변경 없음 | T7 |
| `lib/runtime/grok-sandbox.mjs` | G8-grok이 넓힘 또는 측정 불가이면 변경(T7), 넓히지 않음이면 변경 없음 | T7 |
| `lib/runtime/role-dispatch-policy.mjs`, `role-dispatch-store.mjs`, `native-host-service.mjs`, `command.mjs`, `host-service.mjs`, `role-bridge.mjs`, `capabilities.mjs` | 변경 없음(spec 6절 이유 그대로) | – |
| `shared/skill/runtime/*.mjs` | 변경: 생성 스크립트로만 다시 만든다(J13). `lib/runtime`을 바꾼 각 task에서 갱신 | T1–T7 |
| `MANIFEST.sha256` | 변경: `update-manifest.mjs`로만 갱신 | T1–T8 |
| `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs` | 변경 없음(기존 생성 명령) | – |
| `tests/node/tool-access.test.mjs` | 변경 | T1,T2,T5,T6 |
| `tests/node/tool-access-scratch.test.mjs` | 변경 | T3,T6 |
| `tests/node/role-bridge-args.test.mjs` | 변경: AC5 동등성(T1), 무력화 인자(T4) | T1,T4 |
| `tests/node/role-bridge-run.test.mjs` | 변경: supervisor 쪽 AC6(T1), `prepare` 순서·실패(T3) | T1,T3 |
| `tests/node/role-routing-dispatch.test.mjs` | 변경: prepare 쪽 AC6(T1), 제안(T5), G8 보류(T7, 해당할 때) | T1,T5,T7 |
| `tests/node/role-observe.test.mjs`, `tests/node/grok-sandbox.test.mjs` | 해당 소스 행과 같은 조건 | T7 |
| `tests/node/runtime-assets.test.mjs`, `tests/node/runtime-capabilities.test.mjs`, `tests/node/manifest.test.mjs` | 변경 없음(기존 검사가 그대로 적용) | – |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md`, `shared/skill/references/coordination-common.md` | 변경(spec 13절) | T8 |
| 기존 spec, 이 spec, 버전·CHANGELOG, lease 형식, reason code, `prepare-dispatch` 입력 스키마 | 변경 없음 | – |
| `prepare-dispatch` 출력 스키마 | 변경: `toolAccessSuggestion` 추가 | T5 |

---

### Task T1: 툴체인 env preset과 `<H:id>` 호스트 경로 토큰

**목표:** spec 4.1–4.3, 4.5, 4.6 초기값. AC4, AC5, AC6과 AC12의 Grok·Gemini 부분.

**Files:**
- Modify: `lib/runtime/tool-access.mjs`
  - `REQUESTABLE_ENV_PRESETS`(:30), `TOOL_ENV_PRESETS`(:34-52), `writingGates`(:91-119), codex·claude adapter(:179-215), `renderEnv`(:329-338), `buildToolContext`(:346-363)
- Test: `tests/node/tool-access.test.mjs`, `tests/node/role-bridge-args.test.mjs`(AC5 테스트만), `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`
- Generated: `shared/skill/runtime/tool-access.mjs`, `MANIFEST.sha256`

**Interfaces (Produces):**
- `REQUESTABLE_ENV_PRESETS` = `['bundler','cargo','ci','daemon-off','deno','dotnet','go','gradle','maven','polling']`
- `TOOL_ENV_PRESETS.{gradle,maven,go,cargo,dotnet,bundler,deno}`: spec 4.1 표의 키·값을 그대로 쓴다(`<S>`·`<H:id>` 토큰 포함).
- `TOOL_HOST_PATHS = deepFreeze({gradle:{env:'GRADLE_USER_HOME',default:'~/.gradle'}, m2:{env:null,default:'~/.m2'}, cargo:{env:'CARGO_HOME',default:'~/.cargo'}, nuget:{env:'NUGET_PACKAGES',default:'~/.nuget/packages'}})`
- `TOOL_ENV_PRESET_NETWORK = Object.freeze({gradle:'loopback'})`
- `hostPathTokens(presetIds: string[]) -> string[]`: 참조된 토큰 id. 정렬, 중복 없음. 표에 없는 id나 `<S>`·`<H:id>` 외의 `<…>`이면 throw.
- `resolveHostPaths({env, userHome}) -> {gradle, m2, cargo, nuget}`(문자열, 동기, 검증 없음, 하위 프로세스 없음)
- `hostPathPreflight({grants, userHome, homes, env, worktree, io}) -> Promise<null | 'permission_scope_unverified'>`
  - `grants.envPresets`가 참조하는 토큰만 검사한다(4.2 규칙 1~6).
  - `io`는 `realpath`·`stat`을 가진 promise API다.
  - Codex·Claude adapter `preflight` 배열의 마지막에 넣는다.
- `renderEnv(presetIds, scratch, hostPaths = {}) -> [key, value][]`
  - 정렬된 쌍을 돌려준다.
  - 필요한 `hostPaths[id]`가 없으면 throw한다.
  - 키가 중복되면 throw한다(기존 동작).
- `buildToolContext(...)` 반환에 `hostPaths`(=`resolveHostPaths({env, userHome})`)를 추가하고, `env: renderEnv(grants.envPresets, scratch, hostPaths)`로 바꾼다.
- gate
  - `writingGates`에 `env.gradle`·`env.maven`·`env.go`·`env.cargo`·`env.dotnet`·`env.bundler`·`env.deno`를 `'unmeasured'`로 넣는다.
  - codex adapter: `'env.gradle': 'conditional'`. 주석은 `// Codex 0.174.0, 2026-12-07, S1-c/d`이다.
  - `conditions['env.gradle']`는 spec 4.6의 영문 조건 문구를 그대로 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tool-access.test.mjs`)
  - `requestable env presets include toolchain presets in order`
    - `deepStrictEqual(REQUESTABLE_ENV_PRESETS, ['bundler','cargo','ci','daemon-off','deno','dotnet','go','gradle','maven','polling'])`
    - `ALWAYS_ENV_PRESETS`가 `['base','caches']`인지 확인한다.
  - `toolchain preset values match spec 4.1`
    - 7개 preset의 키·값을 spec 표와 문자열로 비교한다.
    - 예: `TOOL_ENV_PRESETS.gradle`는 `{GRADLE_USER_HOME:'<S>/cache/gradle', GRADLE_RO_DEP_CACHE:'<H:gradle>/caches'}`.
    - `TOOL_ENV_PRESETS.gradle`에 `GRADLE_OPTS` 키가 없어야 한다.
  - `every host path token is registered`
    - 모든 preset 값에서 `<H:id>`를 모은 집합이 `TOOL_HOST_PATHS` 키의 부분집합이다.
    - `<S>`·`<H:…>` 외의 `<…>`가 없다.
  - `hostPathTokens rejects unknown token in injected table`: 주입한 `<H:nope>`, `<X>`에서 throw.
  - `resolveHostPaths prefers env then default`
    - `{env:{GRADLE_USER_HOME:'/g'}, userHome:'/u'}` → `gradle:'/g'`, `m2:'/u/.m2'`, `cargo:'/u/.cargo'`, `nuget:'/u/.nuget/packages'`.
    - `CARGO_HOME`, `NUGET_PACKAGES`도 각각 우선한다.
  - `renderEnv substitutes scratch and host tokens`
    - `renderEnv(['gradle'],'/s',{gradle:'/h'})`에 `['GRADLE_RO_DEP_CACHE','/h/caches']`, `['GRADLE_USER_HOME','/s/cache/gradle']`가 들어 있다.
    - maven의 `MAVEN_OPTS` 값은 `-Dmaven.repo.local=/s/cache/m2 -Dmaven.repo.local.tail=/h2/repository`다.
  - `renderEnv throws when host path missing`: `renderEnv(['gradle'],'/s',{})`는 throw.
  - `daemon-off and gradle render without key conflict`: `renderEnv(['daemon-off','gradle'],…)`는 throw하지 않는다(AC4).
  - `renderEnv throws on duplicate keys in injected table`: 기존 중복 throw 테스트를 유지하거나 보강한다(AC4).
  - `unknown preset is invalid_request`: `toolAccessReasons({platform:'codex',role:'arc_tester',route:'bridge',toolAccess:{…envPresets:['sbt']}})` → `['invalid_request']`.
  - `unmeasured preset gate is permission_scope_unverified`: codex `maven`, claude `gradle` → `['permission_scope_unverified']`(AC4).
  - `codex gradle preset is conditional with spec condition`
    - codex `envPresets:['gradle'], network:'loopback'` → conditions에 `{mechanism:'env.gradle', condition:<spec 4.6 문구>}`가 있다.
  - `new gates default by platform`: 새 키 7개에 대해 grok은 전부 `unmeasured`, gemini는 전부 `held`, claude는 `unmeasured`, codex는 gradle만 `conditional`.
  - `hostPathPreflight rejects each rule violation`
    - 표 기반 6건이다. 임시 홈은 realpath로 만든다.
      1. `GRADLE_USER_HOME='rel/g'`, 그리고 `'/a/../b'`
      2. 공백을 포함한 디렉터리 `'<tmp>/My Gradle'`
      3. symlink로 들어가는 경로
      4. 없는 경로
      5. `userHome` 자체, 그리고 `homes.codex` 상위·하위
      6. `<home>/.ssh/gradle`
    - 각각 `'permission_scope_unverified'`다.
    - 정상 디렉터리는 `null`이다.
    - 토큰 아래에 FORBIDDEN 항목이 있는 경우(`<H:gradle>` = `<home>/.gradle`, 주입 forbidden에 `<home>/.gradle/gradle.properties`)도 `null`이다.
    - preset이 토큰을 참조하지 않으면(`go`) 검사하지 않는다.
  - `buildToolContext exposes hostPaths and renders host tokens`
    - `toolContext.hostPaths.gradle`는 env 값이다.
    - `toolContext.env`에 `GRADLE_RO_DEP_CACHE=<값>/caches`가 있다.

  `role-bridge-args.test.mjs`:
  - `codex and claude render identical toolchain env` (AC5)
    - 같은 `toolContext`(`envPresets:['daemon-off','gradle','maven']`, network loopback)로 Codex args를 만든다. 그 `shell_environment_policy.set.<K>=<JSON>`에서 뽑은 `[K,V]` 집합이 Claude settings `env` 객체의 엔트리 집합과 같다.
    - `<S>`·`<H:id>` 치환이 끝난 값이어야 한다.

  `role-routing-dispatch.test.mjs`:
  - `prepare holds toolchain preset when host path violates rule` (AC6, prepare 쪽)
    - codex `arc_tester`, 명시 `toolAccess{network:'loopback', envPresets:['gradle']}`.
    - `context.env.GRADLE_USER_HOME`에 위 6가지 위반을 하나씩 넣는다 → reasons `['permission_scope_unverified']`.
    - 정상 값이면 allow이고, 이때 기본값(`~/.gradle` 없음 → 규칙 4 위반)과 env 우선을 확인한다.

  `role-bridge-run.test.mjs`:
  - `supervisor rejects toolchain preset when host path violates rule` (AC6, supervisor 쪽)
    - 같은 6가지를 supervisor 입력 env로 넣는다 → `permission_scope_unverified` 실패.
    - 기존 fixture에 lease `toolAccess`를 넣는 방식은 기존 toolAccess 테스트를 따른다.

- [ ] **Step 2: 실패 확인**
  - Run: `node --test tests/node/tool-access.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs`
  - Expected: 새 테스트가 FAIL한다(예: `REQUESTABLE_ENV_PRESETS` 불일치, `hostPathPreflight` 미정의).
- [ ] **Step 3: 구현** (위 Interfaces 그대로)
  - `hostPathPreflight`의 규칙 6은 `resolveForbidden({worktree, userHome, homes, env})`의 `write`와 `readWhenExternal`에 대해 `containsPath(entry, token)` 한 방향만 거부한다.
  - 규칙 5는 `token === userHome`과 `homes` 각 값의 양방향 포함을 거부한다.
- [ ] **Step 4: 통과 확인**: Step 2 명령 → PASS. 기존 테스트도 PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**(공통 단계)
- [ ] **Step 6: 커밋** `feat(runtime): 툴체인 env preset과 호스트 경로 토큰 추가`

**선행:** 없음.

**수용 기준:**
- AC4, AC5를 만족한다.
- AC6을 prepare·supervisor 양쪽 6건으로 만족한다.
- AC12 중 Grok·Gemini 자동 값을 만족한다.
- 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:**
- `tool-access.test.mjs`·`role-routing-dispatch.test.mjs`·`role-bridge-run.test.mjs`(`REQUESTABLE_ENV_PRESETS`·`renderEnv`를 단정함, grep 근거)
- `shared/skill/runtime/tool-access.mjs`(runtime-assets.test.mjs)
- `MANIFEST.sha256`(manifest.test.mjs)

**관련 테스트와 이유:**
- `tool-access.test.mjs`: 바뀐 모듈을 직접 검사한다.
- `role-bridge-args.test.mjs`: `toolContext.env`를 소비하는 args를 검사한다(AC5).
- `role-routing-dispatch.test.mjs`: prepare preflight 경로를 검사한다.
- `role-bridge-run.test.mjs`: supervisor preflight 경로를 검사한다.
- `tool-access-scratch.test.mjs`: 같은 모듈을 import하고 `FORBIDDEN`·`renderEnv`를 참조한다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`: 사본과 해시를 데이터로 읽는다.

**Tester:** 필요하다(task 모드). 권한 계약과 공유 모듈을 바꾸므로 significant다. 위 관련 테스트와 공통 단계 검사를 실행하고 결과를 근거로 남긴다.

---

### Task T2: FORBIDDEN 보강과 `validateToolPaths` (틀만, ID 0개)

**목표:** spec 4.8, 4.9. AC9, AC10.

**Files:**
- Modify: `lib/runtime/tool-access.mjs` `externalReads`(:56-59), `FORBIDDEN.write`(:61-65), 새 export
- Test: `tests/node/tool-access.test.mjs`, `tests/node/role-bridge-args.test.mjs`(domains 모드 반영 단정)
- Generated: 사본, `MANIFEST.sha256`

**Interfaces:**
- Consumes: T1의 `TOOL_HOST_PATHS`, `resolveHostPaths`
- Produces:
  - `externalReads`에 `file()` 8개를 추가한다: `~/.gradle/gradle.properties`, `~/.m2/settings.xml`, `~/.m2/settings-security.xml`, `~/.cargo/credentials.toml`, `~/.cargo/credentials`, `~/.nuget/NuGet/NuGet.Config`, `~/.gem/credentials`, `~/.bundle/config`
  - `FORBIDDEN.write`에만 추가하는 항목
    - `dir()`: `~/.gradle/init.d`, `~/.cargo/bin`, `~/.rustup`, `~/.sbt`, `~/.nuget/NuGet`
    - `file()`: `~/.gradle/init.gradle`, `~/.gradle/init.gradle.kts`, `~/.mavenrc`, `~/.cargo/config.toml`, `~/.gemrc`
  - `async validateToolPaths(toolPaths, {forbidden, hostPaths, userHome, homes, io = fsp}) -> Array<{id, rule: 1|2|3|4}>`
    - 위반 목록을 돌려준다. 빈 배열이면 유효하다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `forbidden includes toolchain credential reads`: `FORBIDDEN.readWhenExternal`과 `FORBIDDEN.write`에 위 8개가 모두 있다.
  - `forbidden write includes toolchain config and exec points`: 위 10개가 `write`에만 있고 `readWhenExternal`에는 없다.
  - `domains mode denies toolchain credential reads` (`role-bridge-args.test.mjs`)
    - `network:'domains'`에서 Codex filesystem 표에 `<home>/.m2/settings.xml` = `"none"`이 있다.
    - Claude settings에서는 `sandbox.filesystem.denyRead`에 들어 있고, `permissions.deny`에 `Read(<home>/.m2/settings.xml)` 형태가 있다.
    - 나머지 7개도 표 기반으로 확인한다.
  - `validateToolPaths rejects each rule` (주입 표, realpath 임시 홈)
    - 규칙 1: `<H:gradle>` 루트 자체, `<H:gradle>` 밖 경로
    - 규칙 2: `<home>/.gradle/init.d` 하위 또는 상위가 FORBIDDEN과 겹침
    - 규칙 3: `<H:gradle>/init.d`, `/bin`, `/wrapper`, `/x.properties`, `/config.toml`, `/settings.xml`, `/credentials`
    - 규칙 4: 상대 경로, symlink, 홈·CLI home 겹침
    - 각 결과는 `[{id, rule:N}]`이다.
  - `validateToolPaths allows cache subdirectory`: `<H:gradle>/caches/modules-2` → `[]`.
  - `TOOL_PATHS stays empty and valid`: `deepStrictEqual(TOOL_PATHS, {})`, 그리고 `validateToolPaths(TOOL_PATHS, …)`는 `[]`.
- [ ] **Step 2: 실패 확인**: `node --test tests/node/tool-access.test.mjs tests/node/role-bridge-args.test.mjs` → 새 테스트 FAIL.
- [ ] **Step 3: 구현**
  - 규칙 3은 툴체인 루트 바로 아래 첫 경로 구성요소의 이름으로 판정한다(`init.d`, `bin`, `wrapper`, `*.properties`, `config*`, `settings*`, `credentials*`).
- [ ] **Step 4: 통과 확인**: Step 2 명령 → PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**
- [ ] **Step 6: 커밋** `feat(runtime): 툴체인 자격 증명·설정 경로를 FORBIDDEN에 추가`

**선행:** T1(`TOOL_HOST_PATHS`, 같은 파일).

**수용 기준:** AC9, AC10. 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:**
- `tool-access.test.mjs`·`tool-access-scratch.test.mjs`(`FORBIDDEN` 단정, grep 근거)
- 사본, MANIFEST

**관련 테스트와 이유:**
- `tool-access.test.mjs`: 바뀐 모듈.
- `role-bridge-args.test.mjs`: FORBIDDEN을 filesystem 표와 deny로 렌더링한다.
- `tool-access-scratch.test.mjs`: FORBIDDEN을 참조한다.
- `role-routing-dispatch.test.mjs`: `protectedWriteOverlap` 경로를 쓴다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`.

**Tester:** 필요하다(task 모드). 보안 경계(쓰기 금지·읽기 거부) 변경이다.

---

### Task T3: scratch 툴체인 준비(shim)와 supervisor 연결

**목표:** spec 4.4. AC7.

**Files:**
- Modify: `lib/runtime/tool-access.mjs`(새 export), `lib/runtime/role-supervisor.mjs`(:520 `scratchIo` 기본값, :716 다음 호출)
- Test: `tests/node/tool-access-scratch.test.mjs`, `tests/node/role-bridge-run.test.mjs`
- Generated: 사본 2개, `MANIFEST.sha256`

**Interfaces:**
- Consumes: T1의 `toolContext.hostPaths`, `grants.envPresets`
- Produces:
  - `async prepareToolchainScratch({scratch, grants, hostPaths, io = fsp}) -> {created: string[]}`
    - `created`는 만든 shim의 scratch 기준 상대 경로이고 정렬한다.
    - 호스트에는 쓰지 않는다.
  - `TOOLCHAIN_SHIM_LIMIT = 64`
  - supervisor: `scratchIo = {create, collect, remove, prepare: prepareToolchainScratch, ...options.scratchIo}`
    - 호출 위치: `createdScratch = invocation.toolContext;` 바로 다음이다(P-J4).
    - 호출: `await scratchIo.prepare({scratch, grants, hostPaths: invocation.toolContext.hostPaths, io: fsp})`
    - 예외가 나면 `return await earlyFailure('execution_failed')`.

- [ ] **Step 1: 실패하는 테스트 작성** (`tool-access-scratch.test.mjs`. 가짜 호스트는 realpath 임시 디렉터리)
  - `gradle shim mirrors valid wrapper dists only`
    - 호스트 `wrapper/dists` 구성
      - 정상: `gradle-9.7.1-bin/abc123/gradle-9.7.1/`와 `gradle-9.7.1-bin.zip.ok`
      - `.ok` 없음
      - `<hash>`가 symlink인 디렉터리
      - 이름 불일치: `foo-bin`, 대문자 hash
      - `<dist>`의 realpath가 `<H:gradle>` 밖(symlink)
    - 결과: 정상 항목만 생긴다.
      - `<S>/cache/gradle/wrapper/dists/gradle-9.7.1-bin/abc123/`는 lstat 기준 실제 디렉터리이고 mode는 0700이다.
      - `gradle-9.7.1`은 symlink이고, `readlink` 값은 호스트 realpath다.
      - `gradle-9.7.1-bin.zip.ok`는 크기 0이고 mode는 0600이다.
  - `gradle shim writes exact gradle.properties`
    - 내용이 `'org.gradle.vfs.watch=false\nkotlin.compiler.execution.strategy=in-process\n'`와 정확히 같다(두 줄). mode는 0600이다.
  - `gradle shim caps entries at 64`: 정상 항목 65개 → shim 64개. 정렬 순서로 앞의 64개다.
  - `maven shim mirrors apache-maven dists without ok marker`
    - `<H:m2>/wrapper/dists/apache-maven-3.9.9-bin/h1/apache-maven-3.9.9` → `<S>/cache/maven/wrapper/dists/…` symlink가 생긴다.
    - `.ok` 파일은 없다.
  - `cargo shim links registry and git when real directories`
    - 실제 디렉터리이면 symlink 2개가 생긴다.
    - `registry`가 symlink이면 건너뛴다.
  - `shims only for granted presets`: `envPresets`가 `['base','caches']`뿐이거나 `['go']`이면 `<S>/cache/{gradle,maven,cargo}`가 없다.
  - `unreadable host entries are skipped`: `io.readdir`가 EACCES를 던지면 throw하지 않는다. `gradle.properties`는 여전히 쓴다.
  - `host tree unchanged and survives removeScratch`
    - 준비 전후 호스트 트리의 해시(경로·mtime·크기)가 같다.
    - `removeScratch` 뒤에도 symlink 대상 디렉터리가 남아 있다.

  `role-bridge-run.test.mjs`:
  - `supervisor prepares toolchain scratch after create`: 주입한 `scratchIo.create`·`prepare` 호출 순서가 `create` → `prepare`이고, `prepare`가 받은 `scratch`·`hostPaths`가 toolContext 값과 같다.
  - `supervisor prepare failure is execution_failed and removes scratch`: `prepare`가 throw하면 결과 reason은 `execution_failed`이고 `scratchIo.remove`가 호출된다.
- [ ] **Step 2: 실패 확인**: `node --test tests/node/tool-access-scratch.test.mjs tests/node/role-bridge-run.test.mjs` → 새 테스트 FAIL.
- [ ] **Step 3: 구현** (Interfaces 그대로, spec 4.4 정규식 그대로)
  - symlink 대상은 `io.realpath(<hash>/<dist>)`가 `hostPaths[id]` 아래일 때만 쓴다.
  - 디렉터리는 `mkdir({recursive:true, mode:0o700})`, 파일은 `writeFile(…, {mode:0o600, flag:'wx'})`로 만든다.
- [ ] **Step 4: 통과 확인**: Step 2 명령 → PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**
- [ ] **Step 6: 커밋** `feat(runtime): scratch에 Gradle·Maven·Cargo shim 준비`

**선행:** T1. 같은 파일이라 T2 다음에 순차로 한다.

**수용 기준:** AC7 전 항목. 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:** `tool-access-scratch.test.mjs`, `role-bridge-run.test.mjs`(`scratchIo` 주입, grep 근거), 사본, MANIFEST.

**관련 테스트와 이유:**
- `tool-access-scratch.test.mjs`·`tool-access.test.mjs`: 바뀐 모듈.
- `role-bridge-run.test.mjs`: 바뀐 supervisor를 직접 실행한다.
- `role-supervisor-descendants.test.mjs`: role-supervisor를 직접 검사한다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`.

**Tester:** 필요하다(task 모드). 실행 lifecycle과 파일시스템(symlink)이 바뀌므로 significant다.

---

### Task T4: Codex sandbox mode 사용자 추가 권한 무력화

**목표:** spec 4.10 Codex. AC11의 코드 부분(G8-codex는 M1).

**Files:**
- Modify: `lib/runtime/role-bridge-args.mjs:303`
- Test: `tests/node/role-bridge-args.test.mjs`
- Generated: 사본, `MANIFEST.sha256`

**Interfaces:**
- Produces: `permissions.sandboxMode === 'workspace-write' && !profileMode`이면 `-c sandbox_mode="workspace-write"` 바로 뒤에 다음 네 인자를 넣는다.
  - `'-c','sandbox_workspace_write.writable_roots=[]','-c','sandbox_workspace_write.network_access=false'`
  - 상수 이름은 `CODEX_SANDBOX_NEUTRALIZE_ARGS`다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `codex writer sandbox mode neutralizes user writable roots and network`
    - `arc_implementer`, toolContext null(또는 network null이고 paths 없음) args에서 `sandbox_mode="workspace-write"` 다음 인덱스부터 네 인자가 정확히 이 순서로 있다.
    - 기존 단정(:1건)은 새 순서로 고친다.
  - `codex resume carries neutralize args`: `resume: true`, `threadId` args에도 같은 위치에 있다.
  - `codex profile mode has no neutralize args`: `arc_tester` + `DEFAULT_TESTER_ACCESS`(codexProfile)이면 `sandbox_workspace_write.` 문자열이 없다.
  - `codex read-only role has no neutralize args`: 읽기 전용 역할(`sandbox_mode="read-only"`)에는 없다.
- [ ] **Step 2: 실패 확인**: `node --test tests/node/role-bridge-args.test.mjs` → FAIL.
- [ ] **Step 3: 구현**: :303 분기에서 쓰기 역할일 때만 상수를 이어 붙인다.
- [ ] **Step 4: 통과 확인**: 같은 명령 → PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**
- [ ] **Step 6: 커밋** `fix(runtime): Codex sandbox mode에서 사용자 추가 쓰기·네트워크 권한 무력화`

**선행:** 없음(T1과 독립). 사본·MANIFEST가 겹치므로 T3 다음에 순차로 한다.

**수용 기준:** AC11 args 부분(새 실행·resume, profile·읽기 전용 제외). 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:** `role-bridge-args.test.mjs`의 `sandbox_mode="workspace-write"` 단정 1건(grep 근거), 사본, MANIFEST.

**관련 테스트와 이유:**
- `role-bridge-args.test.mjs`: 바뀐 모듈.
- `role-bridge-run.test.mjs`: `buildBridgeArgs`로 실제 args를 만든다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`.

**Tester:** 필요하다(task 모드). 권한 범위와 기존 Implementer 동작이 바뀐다(R2).

---

### Task T5: `toolAccessSuggestion`

**목표:** spec 4.7. AC8.

**Files:**
- Modify: `lib/runtime/tool-access.mjs`(새 export), `lib/runtime/role-routing.mjs`(prepare-dispatch allow 결과에 필드 추가)
- Test: `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`
- Generated: 사본 2개, `MANIFEST.sha256`

**Interfaces:**
- Consumes: T1의 `TOOL_ENV_PRESET_NETWORK`, gate 표
- Produces:
  - `TOOL_ENV_PRESET_MARKERS`: spec 4.7 표. 고정 이름은 `Set`으로, `*.csproj`·`*.fsproj`·`*.sln`은 접미사로 둔다.
  - `markerPreset(name: string) -> string | null`
  - `suggestToolAccess({platform, baseAccess, markers, policy}) -> {markers, missingEnvPresets, toolAccess, unavailable} | null`
    - 순수 함수다.
    - `markers: Array<{path, envPreset}>`
    - gate 조회는 `toolAccessReasons`와 같은 방식이다(`policy?.toolAccessGates` 우선).
  - role-routing 내부 `findToolchainMarkers({root, cwd, io})`
    - 루트와 cwd에서 `readdir`를 1단계만 한다.
    - 경로는 루트 기준 상대 경로이고, 중복은 제거하며, path 순으로 정렬한다.
    - 읽기에 실패하면 `null`이다.
  - 출력 조건: `route==='bridge'`이고, role이 `arc_implementer` 또는 `arc_tester`이며, 최종 결과에 reasons가 없을 때만 `result.toolAccessSuggestion`을 넣는다.
  - lease 기록 뒤에 계산하고 lease 입력으로 쓰지 않는다.
  - 기준 부여
    - 명시 `toolAccess`의 정규화 값
    - `toolAccessDefault.applied`이면 `DEFAULT_TESTER_ACCESS`
    - 그 밖에는 빈 부여

- [ ] **Step 1: 실패하는 테스트 작성**
  - `tool-access.test.mjs`:
    - `markerPreset maps spec markers`: `gradlew`→`gradle`, `App.csproj`→`dotnet`, `deno.jsonc`→`deno`, `README.md`→`null`.
    - `suggestToolAccess from empty base raises network for gradle`: codex, 빈 기준, markers `[{path:'gradlew',envPreset:'gradle'}]`이면 다음과 같다.
      ```json
      {"markers":[{"path":"gradlew","envPreset":"gradle"}],"missingEnvPresets":["gradle"],
       "toolAccess":{"network":"loopback","domains":[],"unixSockets":[],"paths":[],"services":[],"envPresets":["gradle"]},"unavailable":[]}
      ```
    - `suggestToolAccess filters gated presets into unavailable`: codex, `Cargo.toml`+`gradlew` → `missingEnvPresets:['gradle']`, `unavailable:[{envPreset:'cargo',gate:'unmeasured'}]`.
    - `suggestToolAccess keeps explicit base and sorts presets`: 기준 `{network:'domains',domains:['example.com'],…,envPresets:['ci']}` + gradle → network는 `domains` 그대로이고 envPresets는 `['ci','gradle']`.
    - `suggestToolAccess with DEFAULT_TESTER_ACCESS base`: 기준 network가 `loopback` 그대로이고 envPresets에 추가된다.
    - `suggestToolAccess returns null when nothing missing or unavailable`: preset이 이미 있으면 `null`, markers가 비어도 `null`.
    - `suggestion toolAccess null when only unavailable`: `missingEnvPresets:[]`이면 `toolAccess:null`.
  - `role-routing-dispatch.test.mjs` (worktree fixture에 `gradlew` 파일, cwd 하위 디렉터리에 `go.mod`):
    - `prepare-dispatch emits toolAccessSuggestion for bridge tester`: 필드가 4.7 형태이고 `markers[].path`는 루트 기준(`sub/go.mod`)이다.
    - `prepare-dispatch suggestion does not affect lease or args`
      - 같은 입력을 marker 있음·없음으로 준비한다.
      - lease `toolAccess`와 `toolAccessDefault`가 같다.
      - `result.toolAccess.conditions`도 같다.
    - `prepare-dispatch omits suggestion`: marker 없음, 빠진 preset 없음, native route, `arc_reviewer`, deny(무효 `toolAccess`)와 hold(`permission_scope_unverified`) 각각에서 `'toolAccessSuggestion' in result === false`.
    - `prepare-dispatch suggestion skipped on readdir failure`: 주입 io가 실패하면 필드가 없고 reasons도 없다.
- [ ] **Step 2: 실패 확인**: `node --test tests/node/tool-access.test.mjs tests/node/role-routing-dispatch.test.mjs` → FAIL.
- [ ] **Step 3: 구현** (Interfaces 그대로)
- [ ] **Step 4: 통과 확인**: Step 2 명령 → PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**
- [ ] **Step 6: 커밋** `feat(runtime): prepare-dispatch에 toolAccessSuggestion 추가`

**선행:** T1.

**수용 기준:** AC8 전 항목. 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:** `role-routing-dispatch.test.mjs`(출력 객체 단정), 사본, MANIFEST.

**관련 테스트와 이유:**
- `tool-access.test.mjs`·`role-routing-dispatch.test.mjs`: 바뀐 모듈.
- `role-routing-publish.test.mjs`·`role-routing-config.test.mjs`·`role-routing-anchor.test.mjs`·`role-routing-install.test.mjs`: role-routing을 직접 import한다. 출력 deepEqual 단정이 있을 수 있어 Tester가 확인한다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`.

**Tester:** 필요하다(task 모드). 공개 출력 스키마가 바뀐다.

---

### M1: host 측정 G1–G8, AC2, AC3 (Orchestrator, 커밋 없음)

**선행:** T1–T5 수용·커밋. 측정은 이 브랜치의 구현 함수가 만든 인자·env·shim을 쓴다(OJ1).

**방법:** spec 7절 공통 규칙과 표를 그대로 따른다.
- `codex sandbox`(Codex)와 `claude -p`(Claude)로 실행한다.
- 호스트 무변경은 스냅샷(파일 목록·mtime)을 비교해 판정한다.
- 툴체인을 설치하지 않는다(OJ2).

| 항목 | 대상 | 결과 기록 |
|---|---|---|
| AC2 | Codex `arc_tester` profile+loopback, `envPresets:['gradle']`, S1 프로젝트, `./gradlew test --offline`(daemon 켬·끔), loopback 테스트 | 성공/실패, 호스트 무변경 |
| G1 | Claude Gradle | Claude `env.gradle` 값 |
| G1b | Gradle 속성 효과(kotlinc·Kotlin 프로젝트 캐시 예열 여부 포함) | shim 키 유지·제거, 조건 문구 괄호 |
| G1c | Codex `arc_implementer` gradle+loopback / gradle+null | AC3, null 결과 문구 |
| G2–G7 | Maven, Go, Cargo, .NET, Bundler, Deno (Codex·Claude 각각) | gate 값과 조건 문구. 툴체인이 없으면 `held` "toolchain not installed" |
| G8-codex | 무력화 회귀 | 통과·실패 항목 |
| G8-claude/grok/gemini | 사용자 수준 설정 | 넓힘 / 넓히지 않음 / 측정 불가, 넓힘 키 목록 |

**산출:** 이 계획 "측정 기록" 표. 측정 ID마다 CLI 버전, 날짜, 결과, gate 값, 조건 문구, 근거를 적는다.

**hold:**
- G8-codex가 실패하면 T6–T8을 멈춘다. Orchestrator가 4.10 Codex 계약 재판단을 사용자에게 보고한다(spec 7절).
- 측정 결과가 spec 문구 수정을 요구하면 T6·T7 착수 전에 Orchestrator가 spec에 기록하고 필요한 승인 절차를 마친다. 해당하는 경우는 G1b 키 제거, G2 maven shim 제거, G1c null, G8 키 목록이다(C2).

---

### Task T6: 측정 gate 값과 조건 문구 반영

**목표:** spec 4.6 "구현이 끝났을 때 Codex·Claude 열에 `unmeasured`가 남으면 안 된다". AC12(값 부분). M1의 분기를 반영한다.

**Files:**
- Modify: `lib/runtime/tool-access.mjs`(codex·claude adapter gates·conditions, G1b·G2 분기일 때 `prepareToolchainScratch`)
- Test: `tests/node/tool-access.test.mjs`, `tests/node/tool-access-scratch.test.mjs`(G1b·G2 분기일 때만 변경. 아니면 변경 없음, 이유: shim 계약 불변)
- Generated: 사본, `MANIFEST.sha256`

**입력:** Orchestrator의 "측정 기록" 표(brief에 인용). Implementer는 값을 추정하지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `measured toolchain gates have no unmeasured for codex and claude`
    - 새 메커니즘 7개 × {codex, claude}가 모두 `['pass','conditional','held']` 중 하나다.
    - grok은 `unmeasured`, gemini는 `held`다.
  - `measured toolchain gates match measurement record`: 측정 기록의 값·조건 문구를 표로 넣어 비교한다.
  - `toolchain gate comments cite version date and measurement`
    - 소스 텍스트에서 새 키 각각의 바로 위 주석이 `// <CLI> <버전>, <날짜>, G<ID>` 형식이다.
    - held이고 툴체인이 없는 경우는 "toolchain not installed"를 포함한다.
  - (G1b에서 속성 제거 시) `gradle.properties` 단정을 새 내용으로 바꾼다.
  - (G2에서 mvnw 실패 시) maven shim 테스트를 "maven 부여 시 `<S>/cache/maven/wrapper` 없음"으로 바꾼다. `env.maven` 조건 문구에 "mvnw unsupported"를 포함한다.
- [ ] **Step 2: 실패 확인**: `node --test tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs` → FAIL.
- [ ] **Step 3: 구현**: 측정 기록 그대로 반영하고 근거 주석을 기존 형식으로 단다. `env.gradle` codex 조건의 마지막 괄호는 G1b 결과에 따라 고친다.
- [ ] **Step 4: 통과 확인**: 같은 명령 → PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**
- [ ] **Step 6: 커밋** `feat(runtime): 툴체인 preset gate 측정값 반영`

**선행:** M1(G8-codex 통과 포함), spec 기록(C2, 해당할 때).

**수용 기준:** AC12 값·주석 부분. 분기가 있으면 AC7(갱신된 shim). 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:** T1의 gate 테스트(`codex gradle preset is conditional…`, `new gates default by platform`은 claude 열 단정을 새 값으로 바꿈), 사본, MANIFEST.

**관련 테스트와 이유:**
- `tool-access.test.mjs`·`tool-access-scratch.test.mjs`: 바뀐 모듈.
- `role-routing-dispatch.test.mjs`: gate 값이 prepare 판정을 바꾼다.
- `role-bridge-args.test.mjs`: conditions·env를 소비한다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`.

**Tester:** 필요하다(task 모드). 권한 gate 값이 바뀐다.

---

### Task T7: G8 사용자 수준 설정 넓힘 보류 (조건부)

**목표:** spec 4.10 Claude·Grok·Gemini, D-U7. AC12(G8 반영 부분).

**발생 조건과 no-change 처리:**
- G8 세 플랫폼이 모두 "넓히지 않음"이면 T7은 변경 없음이다. 이유와 측정 근거를 진행 기록에 적고 커밋하지 않는다.
- 플랫폼마다 "넓힘" 또는 "측정 불가"(D-U7)일 때만 그 플랫폼 부분을 구현한다.
- 넓힘 키 목록은 spec에 기록된 G8 목록을 그대로 쓴다.

**Files (해당 플랫폼만):**
- Claude: Modify `lib/runtime/role-observe.mjs`(`claudeProjectSettingsWidenScope` :446 옆), Test `tests/node/role-observe.test.mjs`
- Grok: Modify `lib/runtime/grok-sandbox.mjs`(:34-36 판정 재사용), Test `tests/node/grok-sandbox.test.mjs`
- Gemini: 검출 함수는 `lib/runtime/role-routing.mjs` 안(P-J6)
- 공통: Modify `lib/runtime/role-routing.mjs:508-511`, Test `tests/node/role-routing-dispatch.test.mjs`
- Generated: 해당 사본, `MANIFEST.sha256`

**Interfaces:**
- `async claudeUserSettingsWidenScope({userHome, claudeHome, io}) -> boolean`
  - `~/.claude/settings.json`과 `<claudeHome>/settings.json`의 `sandbox` 아래에 G8 키가 실제로 있으면 `true`다.
  - 파일이 없으면 `false`다.
  - 읽기·파싱에 실패하면 `true`(보류)다.
- `grokUserConfigWidensScope(bytes) -> boolean`: 사용자 config의 `sandbox*` 테이블에 G8 키가 있으면 `true`다.
- `geminiUserSandboxWidensScope({env, userHome, io}) -> Promise<boolean>`: `SEATBELT_PROFILE` 또는 사용자 settings sandbox 항목이 G8 목록에 해당하면 `true`다.
- routing: `route==='bridge'`이고 role이 `arc_implementer`·`arc_tester`이며 플랫폼이 해당하는 경우, 기존 Claude 프로젝트 설정 검사와 같은 지점에서 `true`이면 `result.reasons=[reason('permission_scope_unverified')]`.

- [ ] **Step 1: 실패하는 테스트 작성** (해당 플랫폼별)
  - `claude user settings with widening key are detected`: 임시 홈에 `{"sandbox":{<G8 키>:…}}` → `true`. 키가 없거나 다른 키뿐이면 `false`.
  - `grok user config sandbox widening detected`: `[sandbox…]` 테이블에 G8 키 → `true`.
  - `prepare-dispatch holds writer bridge when user settings widen scope`: 해당 플랫폼 `arc_tester`·`arc_implementer` → `['permission_scope_unverified']`. `arc_reviewer`·native는 영향이 없다.
  - `prepare-dispatch allows when user settings lack widening keys`
- [ ] **Step 2: 실패 확인**: `node --test tests/node/role-routing-dispatch.test.mjs tests/node/role-observe.test.mjs tests/node/grok-sandbox.test.mjs` → FAIL.
- [ ] **Step 3: 구현** (Interfaces 그대로)
- [ ] **Step 4: 통과 확인**: 같은 명령 → PASS.
- [ ] **Step 5: 사본·MANIFEST 갱신**
- [ ] **Step 6: 커밋** `feat(runtime): 사용자 수준 sandbox 설정 넓힘 보류`

**선행:** M1의 G8 결과와 spec 키 목록 기록(C2). 사본·MANIFEST가 겹치므로 T6 다음에 한다.

**수용 기준:** AC12 G8 부분(코드와 spec 반영 일치). 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물:** `role-routing-dispatch.test.mjs`(Claude 프로젝트 설정 보류 단정), `role-observe.test.mjs`, `grok-sandbox.test.mjs`, 사본, MANIFEST.

**관련 테스트와 이유:**
- 위 세 파일: 바뀐 모듈을 직접 검사한다.
- `role-bridge-run.test.mjs`: role-observe·grok-sandbox를 supervisor가 import한다.
- `runtime-assets.test.mjs`·`manifest.test.mjs`.

**Tester:** 변경이 있으면 필요하다(task 모드, dispatch 보류 정책 변경). 변경 없음이면 Tester도 없다.

---

### Task T8: 문서 반영

**목표:** spec 13절. AC14.

**Files:**
- Modify: `docs/harness-operation-ko.md`, `docs/harness-operation.md`
  - C2 행
  - M2 설명과 `envPresets` 표(L420 근처)
  - M3 행(4.9 규칙)
  - U4 정책
  - `toolAccessSuggestion`
- Modify: `shared/skill/references/coordination-common.md` "Bridge tool access"(:199-201)
  - 요청 가능한 preset 목록
  - 제안의 전체 `toolAccess`를 그대로 쓰는 법
  - 실행 조건은 `toolAccess.conditions`를 따른다는 점
  - 사용자 CLI 추가 권한은 반영되지 않는다는 점
- Generated: `MANIFEST.sha256`(`shared/skill` 포함)

- [ ] **Step 1: 반영 대상 확인**: T6 측정 기록의 gate 값과 조건으로 표를 채운다. held·미측정 항목은 "held(측정 결과)" 또는 "host 전용"으로 쓰고 "동작한다"고 쓰지 않는다.
- [ ] **Step 2: 문서 수정**
  - `fixtures/rule-pins.json`에 고정된 coordination-common 문장은 바꾸지 않는다.
  - 앵커 `coordination-bridge-tool-access`를 유지한다.
- [ ] **Step 3: 검사**
  - `node scripts/update-manifest.mjs`
  - `npm run check:manifest`
  - `npm run check:role-policy`
  - `node --test tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/manifest.test.mjs` → PASS
- [ ] **Step 4: 커밋** `docs: 툴체인 preset과 사용자 권한 정책 문서화`

**선행:** T6. T7(또는 T7 no-change 기록).

**수용 기준:** AC14. 문서의 gate 값이 코드의 `TOOL_ACCESS_GATES`와 같다.

**이 변경에 걸리는 기존 테스트·생성물:**
- `instruction-language.test.mjs:22`(coordination-common을 읽음)
- `fixtures/rule-pins.json`(coordination-common 앵커·문구를 참조, rule-pins·composite-instructions 등이 읽음)
- `MANIFEST.sha256`

**관련 테스트와 이유:**
- 위 네 테스트: 바뀐 파일을 데이터로 읽거나 고정 문구·해시로 비교한다.
- Tester는 같은 범주 안에서 `agent-fragments`·`global-config`·`role-policy`·`test-scope-contract`를 이유와 함께 추가할 수 있다.

**Tester:** 필요하다(task 모드). 테스트가 데이터로 읽는 파일을 바꾸므로 low risk가 아니다. AC14 문구 확인도 포함한다: held·미측정 항목에 "동작한다"·"works"가 없어야 한다.

---

## 최종 검증 (모든 task 수용·커밋 뒤)

**1. final-mode Tester (새로 배정 1회, 실행 대상 worktree의 고정 HEAD)**
- 계약 테스트(이 변경과 관계된 것): `runtime-assets.test.mjs`(AC13), `manifest.test.mjs`, `rule-pins.test.mjs`, `instruction-language.test.mjs`, `test-scope-contract.test.mjs`. 저장소 전체 contract test 목록은 Orchestrator가 brief에서 확정한다.
- 검사 스크립트: `node scripts/update-runtime-assets.mjs --check`(AC13), `npm run check:manifest`, `npm run check:role-policy`.
- 합친 관련 테스트(출처 task):
  - `tool-access.test.mjs`(T1,T2,T3,T5,T6)
  - `tool-access-scratch.test.mjs`(T1,T2,T3,T6)
  - `role-bridge-args.test.mjs`(T1,T2,T4,T6)
  - `role-bridge-run.test.mjs`(T1,T3,T4,T7)
  - `role-routing-dispatch.test.mjs`(T1,T2,T5,T6,T7)
  - `role-supervisor-descendants.test.mjs`(T3)
  - `role-routing-publish/config/anchor/install.test.mjs`(T5)
  - `role-observe.test.mjs`·`grok-sandbox.test.mjs`(T7, 변경 시)
  - `composite-instructions.test.mjs`(T8)
  - `runtime-assets.test.mjs`·`manifest.test.mjs`(T1–T8)
- 다시 바뀐 파일: 여러 task가 같은 파일을 바꾸므로 Orchestrator가 `git diff --name-only <task commit> HEAD`로 계산한다.
  - 대상: `tool-access.mjs`, `tool-access.test.mjs`, `tool-access-scratch.test.mjs`, `role-routing.mjs`, `role-routing-dispatch.test.mjs`, `role-bridge-args.test.mjs`, `role-bridge-run.test.mjs`, `shared/skill/runtime/*`, `MANIFEST.sha256`
- trigger 잠정 판단과 대체 검사:
  - (1) 공유 모듈: 해당한다. `tool-access.mjs`·`role-routing.mjs`·`role-supervisor.mjs`·`role-bridge-args.mjs`(와 role-observe·grok-sandbox)는 prepare·supervisor·args·dispatch-store가 import하고 `shared/skill/runtime` 사본으로 배포된다. 대체 검사: 정적 import·경로 문자열·사본을 따라 역의존을 추적해 닿는 테스트를 실행한다.
  - (2) 통합 변경: 해당하지 않는다(잠정). base `4d913538` 위에서 merge·rebase·cherry-pick을 계획하지 않았다. Orchestrator가 통합 이력으로 확인한다.
  - (3) 의존성·빌드·테스트 설정: 해당하지 않는다. `package.json`, lockfile, `run-suites.mjs`를 바꾸지 않는다.
  - (4) 공개 인터페이스: 해당한다. export `renderEnv`의 시그니처가 바뀌고(세 번째 인자) `buildToolContext` 반환 키와 `prepare-dispatch` 출력 필드가 추가된다. 대체 검사: `renderEnv`, `buildToolContext`, `prepareToolchainScratch`, `toolAccessSuggestion`의 저장소 안 호출자를 검색하고 그 테스트를 실행한다. 저장소 밖 소비자는 검증하지 않음을 보고한다.
- 최종 동작 검사
  - M1 결과(AC2, AC3, G1–G8)를 재사용한다. 근거: M1이 T1–T5의 같은 함수로 측정했다.
  - 다만 T6에서 shim·env가 바뀌었으면(G1b·G2 분기) Orchestrator가 host에서 해당 G 측정을 최종 HEAD 함수로 다시 실행한다(`codex sandbox`·`claude -p`, 가정: G8-codex 통과).
- AC15 전체 node 테스트: `npm test`. C1 확인 결과에 따라 이 줄을 유지하거나, final-mode Tester 배정 전에 사용자에게 전체 회귀 여부를 묻는다.
- 새 실패는 Implementer → final-mode Tester 재검사로 처리한다.

**2. 최종 Reviewer (1회):**
- final-mode Tester 작업이 끝난 뒤 `base..HEAD` 전체 변경을 검토한다. 끝났다는 것은 보고 전달, 새 실패 해결, 후보 처리, 승인된 전체 회귀 완료를 뜻한다.
- 중점
  - Review Focus 5개
  - 2.3 금지 항목(호스트 설정·실행 지점 쓰기 가능화, 제안 자동 적용, 미측정 "동작한다", 새 reason code)
  - AC1(spec 1.3 근거 기록)
  - 문서·코드 gate 값 일치
- Reviewer 지적은 Implementer → Reviewer 재검사로 처리한다. 수정은 재검사가 끝날 때까지 커밋하지 않고, 이후 집중 후속 커밋 1개로 만든다.

## spec ↔ plan 추적

| spec 항목 | task·검증 |
|---|---|
| 1.3 측정 근거 / AC1 | spec 기존 기록. 최종 Reviewer 확인 |
| 2.1 목표 1 / AC2 | T1, T3 + M1(AC2) |
| 2.1 목표 1 / AC3 | T1, T3 + M1(G1c) |
| 2.1 목표 2, 4.1, 4.5 / AC4 | T1 |
| 4.2 토큰·preflight / AC6 | T1 |
| renderEnv·env 동등성 / AC5 | T1 |
| 4.3 network 요구 | T1(상수), T5(제안 상향) |
| 4.4 shim / AC7 | T3, (G1b·G2 분기) T6 |
| 4.6 초기 gate | T1 |
| 4.6 측정값, U6 / AC12 | M1 → T6 |
| 4.7 제안 / AC8 | T5 |
| 4.8 FORBIDDEN, U5 / AC9 | T2 |
| 4.9 `validateToolPaths`, U2 / AC10 | T2 |
| 4.10 Codex, U4 / AC11 | T4 + M1(G8-codex) |
| 4.10 Claude·Grok·Gemini, D-U7 / AC12(G8) | M1 → T7 |
| 2.2 비목표 (`TOOL_PATHS` ID 0, Grok·Gemini 미동작, 플래그 자동 부여 없음) | T2(`TOOL_PATHS={}` 테스트), T1(Grok·Gemini gate 테스트), Global Constraints |
| 2.3 금지 | Global Constraints, T2, T5(lease 무영향 테스트), T8, 최종 Reviewer |
| 5절 툴체인 표 | T1, T3, T6, T8 |
| 6절 파일별 변경 | "파일 및 계약 변경 표기" 표 |
| 7절 측정 gate | M1 |
| 10절 테스트 전략 | T1–T7 테스트 단계 |
| 13절 문서 / AC14 | T8 |
| AC13 사본 | 각 task 공통 단계 + 최종 검사 스크립트 |
| AC15 전체 node 테스트 | 최종 검증 `npm test`(C1) |
| R1–R8 | R1: T3 / R2: T4, T5, T8 / R3: T1 조건 문구 / R4: M1(G1b)→T6 / R5: T1(같은 함수, 양쪽 테스트) / R6: T6 / R7: M1 / R8: T1 조건, T8 |

## 측정 기록 (M1, Orchestrator가 채움)

| ID | CLI·버전 | 날짜 | 결과 | gate 값 | 조건 문구 | 근거·비고 |
|---|---|---|---|---|---|---|
| AC2 | codex-cli 0.174.0 | 2026-12-08 | daemon 켬·끔 BUILD SUCCESSFUL, plain·loopback PASSED, 호스트 무변경 | – | – | `codex sandbox` + branch `buildCodexArgs`·`prepareToolchainScratch` |
| G1 | claude 2.1.337 | 2026-12-08 | daemon 켬·끔 성공(2 tests, 0 failures), 호스트 무변경 | claude conditional | spec 4.6 `env.gradle` 문구 | `claude -p --safe-mode --settings` |
| G1b | codex-cli 0.174.0 / claude 2.1.337 | 2026-12-08 | properties 있음·없음 모두 성공, 없으면 FSEvents 경고. Kotlin 미측정(플러그인 캐시 없음) | 키 유지 | 괄호: "vfs.watch=false suppresses the FSEvents watcher warning; Kotlin builds unmeasured, G1b" | spec 개정 없음 |
| G1c | codex-cli 0.174.0 | 2026-12-08 | loopback 성공(AC3). null은 daemon 켬·끔 모두 SocketException 실패 | – | "Gradle needs network loopback, also with --no-daemon (G1c)" | spec 4.3 개정(C2) |
| G2 | codex-cli 0.174.0 | 2026-12-08 | sandbox 밖 기준 실행도 오프라인 실패(호스트 Maven 캐시 불완전). mvnw only-script 형식 미지원 | codex held / claude held | "not verified: measurement host Maven cache incomplete; mvnw only-script layout not mirrored" | maven shim 유지 |
| G3 | – | 2026-12-08 | go 미설치 | held / held | "toolchain not installed" | OJ2 |
| G4 | codex-cli 0.174.0 / claude 2.1.337 | 2026-12-08 | `cargo test --offline` 2 passed, 호스트 무변경 | conditional / conditional | "crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied" | |
| G5 | – | 2026-12-08 | dotnet 미설치 | held / held | "toolchain not installed" | OJ2 |
| G6 | codex-cli 0.174.0 / claude 2.1.337 | 2026-12-08 | `bundle exec rake test` 2 runs 0 failures, 호스트 무변경 | conditional / conditional | "gems must already be installed on the host (bundle install is host-only)" | |
| G7 | – | 2026-12-08 | deno 미설치 | held / held | "toolchain not installed" | OJ2 |
| G8-codex | codex-cli 0.174.0 | 2026-12-08 | worktree·`<S>` 쓰기 성공, 사용자 writable_roots `~/.gradle` 쓰기 거부, 외부 DNS 거부 | 통과 | – | 4.10 Codex 계약 유지 |
| G8-claude | claude 2.1.337 | 2026-12-08 | 측정 불가(임시 CLAUDE_CONFIG_DIR에서 Not logged in). 사용자 설정에 sandbox 키 없음 | 측정 불가 → T7 | spec 4.10 키 목록 | D-U7 |
| G8-grok | grok 1.0.104 | 2026-12-08 | 측정 불가(사용자 config 변경 필요). sandbox 키 없음 | 측정 불가 → T7 | spec 4.10 키 목록 | D-U7 |
| G8-gemini | gemini 0.72.0 | 2026-12-08 | 측정 불가(사용자 config 변경 필요). sandbox 설정 없음 | 측정 불가 → T7 | spec 4.10 키 목록 | D-U7 |

## 진행 기록

| task | 상태 | Implementer | Tester | 커밋 | 비고 |
|---|---|---|---|---|---|
| T1 | 완료 | e7e589f9 | 252ed489 | 828c234c | |
| T2 | 완료 | 188f101d (T2–T5 묶음, 사용자 결정) | d8b9767a | 58140879 | |
| T3 | 완료 | 188f101d | d8b9767a | 58140879 | |
| T4 | 완료 | 188f101d | d8b9767a | 58140879 | |
| T5 | 완료 | 188f101d | d8b9767a | 58140879 | |
| M1 | 완료 | (Orchestrator) | – | 없음 | spec v0.2 개정 필요(C2: G1c, G8 키 목록) |
| T6 | 완료 | 6aa0b62d (T6+T7 묶음, 사용자 결정) | f961c5a1, 576c0c5a, 1d54b736 | 04967ada | |
| T7 | 완료 | 6aa0b62d | 1d54b736 | 04967ada | Tester 지적(fail-open) 2회 수정 후 통과 |
| T8 | 완료 | 792bc4e1 | 96b9601d | 468f7c6a | |
| final Tester | 완료 | – | 309cac62 | 3966f58d | npm test pin·golden 4건은 사용자 실행으로 갱신. sandbox 전용 실패 15건은 호스트에서 통과. 호스트 재실행 실패 3건(TUI)은 base에서도 실패 |
| final Reviewer | 완료(approve) | 14294693 (지적 1·2 수정) | – | (fix 커밋) | 지적 3(GRADLE_USER_HOME 변경 시 FORBIDDEN 범위)은 후속 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P-J1 | spec 11절의 T1을 T1(preset·토큰·gate)과 T2(FORBIDDEN·`validateToolPaths`)로 나누고, 측정은 커밋 없는 M1로, gate 반영은 T6, G8 보류는 T7, 문서는 T8로 둔다 | 검토자가 권한 데이터와 보안 경계를 따로 거부할 수 있다. 측정은 Orchestrator 작업이라 Implementer task가 아니다 |
| P-J2 | 모두 순차로 진행한다(T4도 T3 다음) | 모든 task가 `shared/skill/runtime`·`MANIFEST.sha256`을 함께 바꾸고, 대부분 `tool-access.mjs`도 함께 바꾼다 |
| P-J3 | 사본·MANIFEST는 spec 11절의 "T7 마지막"이 아니라 `lib/runtime`을 바꾼 각 task에서 갱신한다 | `runtime-assets.test.mjs`·`manifest.test.mjs`가 중간 커밋에서 실패하지 않게 한다. 최종 결과물은 같다 |
| P-J4 | `prepare` 호출은 `createdScratch` 대입 직후에 둔다 | 실패 시 기존 정리 경로가 scratch를 지운다(spec 4.4의 "create 성공 직후" 안) |
| P-J5 | supervisor 테스트 파일은 `tests/node/role-bridge-run.test.mjs`로 정한다 | 기존 `scratchIo` 주입 테스트가 있다(spec 6절이 Planner에게 위임) |
| P-J6 | Gemini 사용자 sandbox 검출은 `role-routing.mjs` 안에 둔다 | spec 6절이 Gemini 전용 파일을 두지 않았고, routing 행이 G8 보류를 포함한다 |
| P-J7 | G8 보류는 prepare-dispatch에만 두고 supervisor에는 넣지 않는다 | spec 4.10이 위치를 routing :508-510으로 정했다. supervisor :457의 기존 Claude 프로젝트 설정 재검사와 대칭이 아니므로 Reviewer에게 알린다 |
| P-J8 | `validateToolPaths(toolPaths, {forbidden, hostPaths, userHome, homes, io = fsp})`는 위반 목록 `[{id, rule}]`을 돌려준다 | spec이 이름과 인자만 정했다. 규칙 4(symlink)에는 fs 주입이 필요하다 |
| P-J9 | `hostPathPreflight`는 grants에서 토큰을 직접 해석하고, `buildToolContext`는 `hostPaths`를 반환한다 | prepare·supervisor가 같은 함수를 쓰고(R5), lease 형식을 바꾸지 않는다(J4) |
| P-J10 | marker 수집은 role-routing 내부 함수로, 계산은 tool-access의 순수 함수 `suggestToolAccess`로 나눈다 | spec 6절 구분을 따른다. IO는 routing이 맡는다 |
| P-J11 | 테스트의 임시 경로는 realpath로 만든다 | macOS `/var` symlink 때문에 4.2 규칙 3이 오탐한다 |
