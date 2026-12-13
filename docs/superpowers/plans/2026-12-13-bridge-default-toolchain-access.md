# bridge Implementer·Tester 기본 toolAccess(loopback + 툴체인 preset) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** bridge `arc_implementer`와 `arc_tester`의 assignment에 `toolAccess`가 없으면 기본값을 줍니다. 기본값은 loopback에, marker로 찾았고 게이트가 `pass`/`conditional`이며 preflight를 통과한 preset을 더한 것입니다. `dotnet`은 빼고, 정책 문서와 rule pin, harness 문서를 이 동작에 맞춥니다.

**Architecture:** 판단은 `tool-access.mjs`의 순수 함수 두 개가 맡습니다. `defaultToolAccess`는 대상 role·route인지를 보고, `defaultEnvPresetCandidates`는 marker와 게이트로 preset 후보를 고릅니다. `prepareRoleDispatch`는 routing lock 전에 marker를 한 번만 찾습니다. lock 안에서는 기존 `toolAccessReasons`·`effectiveGrants`·`toolAccessPreflight`를 세 단계로 다시 씁니다(기준 부여, preset별, 결합). 출력 필드의 모양, lease 형식, `roleAccess`는 그대로입니다.

**Tech Stack:** Node.js ESM, `node:test`

**Design:** `docs/superpowers/specs/2026-12-13-bridge-default-toolchain-access-design.md` (SHA-256 `fa19222d4adb7ddd87ed833328b8dd56f29f2acbf2bea2a2ac328b3b7a971270`, 2026-12-13 사용자 승인, Planned)

**기준:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/bridge-default-toolchain-access`, base `727b2353`

## Global Constraints

- 기본값은 bridge이면서 `arc_implementer` 또는 `arc_tester`일 때만 적용합니다.
  - native는 `{applied:false, reason:'route_native'}`입니다.
  - 그 밖의 role에는 `toolAccessDefault` 필드가 없습니다(설계 §3-9).
- `DEFAULT_TOOL_ACCESS = {network:"loopback", domains:[], unixSockets:[], paths:[], services:[], envPresets:[]}`이고 deepFreeze합니다(설계 §3-2, J7).
- `DEFAULT_EXCLUDED_ENV_PRESETS = ['dotnet']`이고 freeze합니다(J4).
- 명시 `toolAccess`는 `network:null`이어도 기본값과 marker preset을 모두 대체합니다. 이때 `toolAccessDefault = {applied:false, reason:'explicit_request'}`입니다(설계 §3-8).
- 기준 부여(loopback)가 실패하면 `{applied:false, reason}`, lease `toolAccess:null`이고 hold하지 않습니다. 이때 preset도 붙이지 않습니다.
- 출력 필드는 늘리지 않습니다. `toolAccessDefault`는 `{applied:true, access}` 또는 `{applied:false, reason}`이고, `toolAccessSuggestion`의 모양은 그대로입니다(J5).
- 변경하지 않는 것:
  - `roleAccess`, `validateToolAccess`, `effectiveGrants`, `toolAccessReasons`, `suggestToolAccess`
  - 게이트 값, `toolchainConditions` 문구, `TOOL_ENV_PRESET_MARKERS`, preflight 함수들(설계 §9)
- lease 저장식 `toolAccess:(toolAccess??granted)??null`(`role-routing.mjs:629`)은 그대로 둡니다.
- `lib/runtime/*.mjs`와 `shared/skill/runtime/*.mjs`는 byte 단위로 같아야 합니다. 런타임이나 reference가 바뀌면 다음 순서로 재생성합니다.
  1. `node scripts/update-runtime-assets.mjs`
  2. `node tests/node/fixtures/installed-layout.mjs --write`
  3. `node scripts/update-manifest.mjs`
- 전체 회귀 명령은 어느 task의 필수 검사에도 넣지 않습니다.

## Review Focus

1. 결합 확인이 실패할 때 loopback만 쓰는 방어 분기(설계 §3-5): 현재 preflight 구조에서는 재현할 수 없어 테스트가 없습니다. 최종 Reviewer가 코드로 확인합니다.
2. gemini·grok bridge Implementer: 이 플랫폼은 모든 게이트가 `held`/`unmeasured`(`tool-access.mjs:349-350`)여서 기준 부여가 `permission_scope_unverified`로 실패합니다. 결과는 `applied:false`이고 dispatch는 allow여야 합니다. P1의 필수 검사 `grok-bridge`·`gemini-bridge`·`capability-surfaces`가 회귀를 확인합니다.
3. 명시 요청이 hold되는 경로(예: 잘못된 envPreset)에서도 Implementer에 `explicit_request`가 붙습니다. Tester와 같은 규칙입니다. 이 필드만으로 decision을 판단하지 않는지 최종 Reviewer가 확인합니다.
4. cwd 하위 디렉터리의 marker와 루트 marker를 합칩니다. 개정한 `:2438` 테스트(`sub/go.mod` + 루트 `gradlew`)가 확인합니다.
5. maven·cargo·gradle은 필수 host path(`SHIM_HOST_PATH_IDS`, `<H:m2>`)가 없으면 preflight에서 빠지고 제안 `missingEnvPresets`에 남습니다. 그 사유는 출력에 나오지 않습니다. 설계가 인정한 한계(§4)이고, harness 문서에 적습니다.

---

### Task P1: 런타임 기본값 계산(tool-access, role-routing)과 사본

**Goal:** 설계 §3·§4를 구현합니다. 테스트는 T1–T17이고, 런타임 사본, golden, manifest, 런타임 해시 pin을 갱신합니다.

**Predecessors:** 없음(plan 승인과 planning-document commit 후 시작)

**Criteria:** AC1, AC2, AC3, AC4. AC6 중 T1–T17과 T19의 동기화 부분.

**Files:**

- 변경: `lib/runtime/tool-access.mjs`
  - `:15-23`: `DEFAULT_TESTER_ACCESS`를 `DEFAULT_TOOL_ACCESS`로, `defaultTesterAccess`를 `defaultToolAccess`로 이름을 바꿉니다. 옛 이름은 남기지 않습니다(J7).
  - 바로 아래에 `DEFAULT_EXCLUDED_ENV_PRESETS`를 둡니다. 주석: `// 2026-12-13 실측: dotnet preset 사용 시 Codex가 api.nuget.org 접속 차단으로 명령 종료(2/2). 후속 F1`
  - `suggestToolAccess`(`:394`) 앞에 `defaultEnvPresetCandidates`를 둡니다. 이 위치여야 `gateFor`(`:370`)를 쓸 수 있습니다.
- 변경: `lib/runtime/role-routing.mjs`
  - `:477-478` 직후(lock 전)에서 marker를 탐색합니다.
  - `:496-530`의 기본값 분기를 바꿉니다.
  - `:499`의 `explicit_request`를 두 role로 넓힙니다.
  - `:652-658`은 미리 구한 marker를 다시 쓰고, `:653`의 `resolveWorktree`를 지웁니다.
  - 변경 없음:
    - `:535`(claude 설정 검사용 `resolveWorktree`. 설계 범위 밖)
    - `:629` 저장식
    - `findToolchainMarkers`(`:444-455`)
- 변경(복사): `shared/skill/runtime/tool-access.mjs`, `shared/skill/runtime/role-routing.mjs`
- 변경(재생성): `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`(`:182`, `:188`, `:301`, `:307`)
- 변경: `tests/node/runtime-versions.test.mjs:10-11`
  - `previousRuntimeHash` ← 현재 `baselineHash` 값 `sha256:c8ceb01268d54bb49316d957ab5526d9685f0966257eca292e794e7455877d4c`
  - `baselineHash` ← P1 적용 후 `cooperativeVersions().runtimeHash`
  - 근거: 선례 plan 2026-12-11 v2. 이 테스트는 `:24`의 `tool-access.mjs`·`role-routing.mjs`를 해시에 포함합니다.
- 변경: `tests/node/tool-access.test.mjs`(T1–T6)
- 변경: `tests/node/role-routing-dispatch.test.mjs`(T7–T16과 기존 테스트 수정)
- 변경: `tests/node/role-bridge-args.test.mjs`(`:192-202`의 import 이름 변경과 T17)
- 변경 없음:
  - `lib/runtime/role-dispatch-store.mjs`: v4 lease 키와 `validateToolAccess`가 그대로이고, 기본값은 Implementer `roleAccess` 범위 안입니다.
  - bridge 인자 구성 모듈: lease를 기존대로 소비합니다.
  - `coordination-common.md`, `rule-pins.json`, harness 문서: P2에서 바꿉니다.

**Interfaces (Produces):**

- `export const DEFAULT_TOOL_ACCESS`: 값은 Global Constraints와 같습니다.
- `export const DEFAULT_EXCLUDED_ENV_PRESETS = Object.freeze(['dotnet'])`
- `export function defaultToolAccess({role, route}): {access} | {reason}`
  - role이 `arc_implementer`·`arc_tester`가 아니면 `{reason:'role_excluded'}`
  - route가 `'bridge'`가 아니면 `{reason:'route_native'}`
  - 그 밖에는 `{access: DEFAULT_TOOL_ACCESS}`
  - 검사 순서는 role → route(현행 순서 유지)입니다.
- `export function defaultEnvPresetCandidates({platform, markers, policy}): string[]`
  - `markers`는 `{path, envPreset}[]`이고 null은 받지 않습니다. 호출자가 `markers ?? []`를 넘깁니다.
  - envPreset을 중복 없이 code-unit 순서로 정렬합니다.
  - `DEFAULT_EXCLUDED_ENV_PRESETS`를 뺍니다.
  - `gateFor(\`env.${p}\`, platform, policy?.toolAccessGates)`가 `'pass'` 또는 `'conditional'`인 것만 남깁니다. 값이 `undefined`이면 뺍니다.

**role-routing 구현 요점(설계 §3에서 확정):**

- lock 전 탐색
  - 코드: `const markers=target&&(role==='arc_implementer'||role==='arc_tester')?await findToolchainMarkers({root:target.realpath,cwd:context.cwd,io:fs}):null;`
  - route는 lock 안에서야 알 수 있습니다. 그래서 role로만 거르고, native에서도 탐색합니다(PJ2).
- lock 안 시도 helper: `tryGrant(access)` → `{conditions}` 또는 `{failure}`
  - `toolAccessReasons({platform,role,route,toolAccess:access,policy})`
  - reasons가 없으면 `toolAccessPreflight({platform,role,route,grants:effectiveGrants(platform,role,access),worktree:context.cwd,userHome:context.userHome,homes,env:context.env,io:fs})`
  - 지금 `:516-527`에 있는 내용을 하나로 묶은 것입니다.
- 분기
  - `toolAccess!==undefined`이고 role이 둘 중 하나이면 `explicit_request`를 넣고, 나머지는 현행대로 둡니다.
  - `else if(role==='arc_implementer'||role==='arc_tester')`이면:
    1. `defaultToolAccess`를 호출합니다.
    2. `tryGrant(access)`가 실패하면 `failure`를 기록하고 끝냅니다.
    3. 성공하면 `defaultEnvPresetCandidates({platform,markers:markers??[],policy})`로 후보를 받습니다. 각 후보 `p`에 `tryGrant({...access,envPresets:[p]})`를 돌려 통과한 것만 `included`에 넣습니다.
    4. `included.length`가 0보다 크면 `tryGrant({...access,envPresets:included})`로 결합 확인을 합니다. 성공하면 그 부여와 조건을 쓰고, 실패하면 기준 부여와 기준 조건을 씁니다.
    5. 결과를 넣습니다: `granted`, `result.toolAccess={conditions}`, `toolAccessDefault`(현행 `:529` 형태)
- 제안 블록(`:652`)
  - 조건은 그대로 두고, `const target…`과 `findToolchainMarkers` 두 줄을 지웁니다.
  - lock 전에 구한 `markers`를 씁니다(`markers?.length`).

**Consumers that pin this change (lookup evidence):**

- 옛 export 이름(Grep `DEFAULT_TESTER_ACCESS|defaultTesterAccess`):
  - `role-routing.mjs:512-513`(lib, shared)
  - `tests/node/tool-access.test.mjs:20-42, :924-926`
  - `tests/node/role-routing-dispatch.test.mjs:1923-1932`
  - `tests/node/role-bridge-args.test.mjs:193-199`
  - 이 밖에는 없음(docs/superpowers 제외).
- `toolAccessDefault`/`toolAccessSuggestion`/lease `toolAccess null` 단언: `role-routing-dispatch.test.mjs:1930-2019`, `:2438-2557`
- `prepareRoleDispatch`로 Implementer를 준비하는 그 밖의 테스트(Grep): `grok-bridge.test.mjs`, `composite-live.test.mjs`(각 1건). bridge 실행 consumer(Grep): `role-bridge-run`, `role-bridge-resume`, `gemini-bridge`, `capability-surfaces`, `dispatch-lease-v2`, `role-routing-anchor`
- 사본: `tests/node/runtime-assets.test.mjs`(inventory와 byte 일치)
- 해시 pin: `runtime-versions.test.mjs:10-11, :24, :36, :48, :59`
- golden과 manifest: 위 경로들(Grep)

- [ ] **Step 1: 실패하는 테스트 작성.** 새 테스트 이름 앞에는 `toolchain default`를 붙입니다.
  - `tool-access.test.mjs`
    - T1(`:20-28` 개정): `toolchain default DEFAULT_TOOL_ACCESS is a frozen loopback-only grant valid for Implementer and Tester`
      - deepEqual `request({network:'loopback'})`
      - 객체와 배열이 모두 frozen
      - `validateToolAccess(impl, …)`와 `validateToolAccess(tester, …)`가 둘 다 원래 값과 deepEqual
    - T2(`:30-36` 개정): `toolchain default defaultToolAccess applies to bridge Implementer and Tester`
      - bridge impl과 bridge tester는 `{access: DEFAULT_TOOL_ACCESS}`
      - native(두 role)는 `{reason:'route_native'}`
      - `arc_reviewer` bridge는 `{reason:'role_excluded'}`
    - `:38-42`와 `:924-926`: import 이름만 `DEFAULT_TOOL_ACCESS`로 바꾸고, 테스트 이름의 `DEFAULT_TESTER_ACCESS`도 바꿉니다.
    - T3: `toolchain default defaultEnvPresetCandidates filters excluded and gated presets`
      - markers는 `TOOL_ENV_PRESET_MARKERS`의 모든 종류이고, 중복이 생기도록 `gradlew`와 `build.gradle`을 함께 넣습니다. dotnet은 `App.csproj`입니다.
      - codex와 claude는 `['bundler','cargo','deno','go','gradle','maven','pnpm','poetry','uv']`
      - `policy={toolAccessGates:{...TOOL_ACCESS_GATES,'env.go':{codex:'held',claude:'held'}}}`이면 결과에서 `go`만 빠집니다.
      - grok과 gemini는 `[]`, markers `[]`도 `[]`
    - T4: `toolchain default DEFAULT_EXCLUDED_ENV_PRESETS is frozen dotnet only`
      - deepEqual `['dotnet']`, frozen
      - 모든 항목이 `REQUESTABLE_ENV_PRESETS`에 들어 있음
    - T5: `toolchain default marker presets render without duplicate env keys`
      - 입력: `renderEnv([...ALWAYS_ENV_PRESETS,'bundler','cargo','deno','go','gradle','maven','pnpm','poetry','uv'],'/s',{gradle:'/h/gradle',m2:'/h/m2',cargo:'/h/cargo',nuget:'/h/nuget',corepack:'/h/corepack','poetry-venvs':'/h/pv',deno:'/h/deno'})`
      - throw하지 않고, 결과 길이가 각 preset 키 수의 합과 같습니다.
    - T6: `toolchain default suggestion over a preset-bearing base leaves only dotnet`
      - `baseAccess={...DEFAULT_TOOL_ACCESS, envPresets:['go','uv']}`, markers는 `go.mod`, `uv.lock`, `App.csproj`, platform은 codex
      - `missingEnvPresets`는 `['dotnet']`, `toolAccess.envPresets`는 `['dotnet','go','uv']`, network는 `'loopback'`
  - `role-routing-dispatch.test.mjs`. 공통 fixture는 `createRoutingFixture`, `okClis`, `prepare`, `request`, `readLease`, `toolAccessRequest`이고, preset 기대값은 키 6개를 모두 쓴 객체로 적습니다.
    - T7(`:2000-2007` "implementer gets no default"를 대체): `toolchain default bridge Implementer gets loopback without markers`
      - codex(`roles:{arc_implementer:'codex'}`)와 claude(`hostPlatform:'codex', roles:{arc_implementer:'claude'}`) 하위 테스트
      - allow, `toolAccessDefault`는 `{applied:true, access:DEFAULT_TOOL_ACCESS}`, lease `toolAccess`도 deepEqual
      - codex: `toolAccess.conditions`에 `mechanism==='codexProfile'`이 있음
      - claude: `toolAccess`는 `{conditions:[]}`
      - `toolAccessSuggestion` 없음
    - T8: `toolchain default go and uv markers join the Implementer and Tester default`
      - 루트에 `go.mod`, `uv.lock`, role은 `arc_implementer`와 `arc_tester`(codex)
      - access는 `{network:'loopback',domains:[],unixSockets:[],paths:[],services:[],envPresets:['go','uv']}`이고 lease도 같음
      - conditions에 `env.go`가 있고, 문구가 `'all modules must already be in the host module cache'`로 시작함
      - conditions에 `env.uv`가 있음
      - `toolAccessSuggestion` 없음
    - T9: `toolchain default gradle is dropped without a host gradle directory and kept with one`
      - 루트에 `gradlew`, codex Implementer
      - (a) 그대로: access.envPresets는 `[]`, network는 loopback, 제안 `missingEnvPresets`는 `['gradle']`
      - (b) `const g=path.join(await fs.realpath(f.base),'gradle'); await fs.mkdir(g); f.env.GRADLE_USER_HOME=g;`(`:2528-2530` 패턴): envPresets는 `['gradle']`, conditions에 `env.gradle`이 있음, 제안 없음
    - T10: `toolchain default dotnet stays out of the default and in the suggestion`
      - `App.csproj`, codex Implementer
      - access는 `DEFAULT_TOOL_ACCESS`
      - 제안은 `{markers:[{path:'App.csproj',envPreset:'dotnet'}], missingEnvPresets:['dotnet'], toolAccess:{…loopback, envPresets:['dotnet']}, unavailable:[]}`
    - T11: `toolchain default held gate drops the preset into unavailable`
      - `policyWith({toolAccessGates:{...TOOL_ACCESS_GATES,'env.go':{codex:'held'}}})`, `go.mod`, codex Implementer
      - access.envPresets는 `[]`
      - 제안은 `missingEnvPresets:[]`, `toolAccess:null`, `unavailable:[{envPreset:'go',gate:'held'}]`
    - T12: `toolchain default Implementer without loopback proceeds and reports the reason`
      - codex Implementer, `go.mod`, `f.codexHome/config.toml`에 `[permissions.arc_bridge]\n`(`:1956` 패턴)
      - decision은 allow, `toolAccessDefault`는 `{applied:false, reason:'permission_scope_unverified'}`
      - lease `toolAccess`는 `null`이고, 결과에 `toolAccess` 키가 없음
    - T13: `toolchain default explicit Implementer toolAccess replaces the default`
      - `go.mod`, codex Implementer
      - 명시값 `toolAccessRequest({network:null, envPresets:[]})`와 `toolAccessRequest({network:'loopback', envPresets:['ci']})` 각각에 대해:
        - `toolAccessDefault`는 `{applied:false, reason:'explicit_request'}`
        - lease는 명시값과 deepEqual(`go` 없음)
        - 제안 `missingEnvPresets`는 `['go']`
    - T14: `toolchain default native Implementer reports route_native`
      - `roles:{arc_implementer:'claude'}`(host claude), `go.mod`
      - `{applied:false, reason:'route_native'}`, lease는 `null`
    - T15(`:2544` 개정, 이름 변경): `toolchain default readdir failure keeps the loopback default and skips suggestion`
      - `arc_tester`와 `arc_implementer`(codex) 각각
      - `:2549-2553` mock을 그대로 쓰고 루트에 `gradlew`를 둠
      - allow, reasons `[]`, `toolAccessDefault`는 `{applied:true, access:DEFAULT_TOOL_ACCESS}`, 제안 없음
    - T16: `toolchain default Reviewer gets no default field`
      - `roles:{arc_reviewer:'codex'}`, `go.mod`
      - allow, `toolAccessDefault`와 `toolAccessSuggestion`이 둘 다 없음
    - 기존 `:2438` 개정
      - `toolAccessDefault.access.envPresets`는 `['go']`
      - 제안은 markers 2개를 유지하고 `missingEnvPresets:['gradle']`, `toolAccess:toolAccessRequest({network:'loopback', envPresets:['go','gradle']})`, `unavailable:[]`
    - 기존 `:2487` 분리
      - (a) `prepare-dispatch suggestion does not affect an explicit lease or args`: before와 after 모두 명시 `toolAccessRequest({network:'loopback', envPresets:[]})`. 나머지 단언(제안 markers, lease, `toolAccessDefault`, conditions, argsDigest가 같음)은 현행대로입니다.
      - (b) `toolchain default marker changes the default lease and args`: before(marker 없음)의 lease envPresets는 `[]`, `go.mod` 추가 후는 `['go']`이고, `argsDigest`가 달라야 합니다.
    - `:1922-1935`: import 이름만 바꿉니다. `:1946-1988`, `:1990-1998`, `:2009-2019`는 바꾸지 않습니다(Tester 회귀 가드).
  - `role-bridge-args.test.mjs`
    - `:192-202`: import를 `DEFAULT_TOOL_ACCESS`로 바꾸고, 이름을 `default tool access yields loopback binding arguments`로 바꿉니다.
    - T17: `toolchain default Implementer lease with go and uv renders preset env`
      - access는 `toolAccess({network:'loopback', envPresets:['go','uv']})`, role은 `'arc_implementer'`
      - codex: `codexEnvFromArgs(buildCodexArgs({role:'arc_implementer', profile:codexProfile('arc_implementer'), worktree:'/w', resultPath:'/result', toolContext:codexContext('arc_implementer','/w',access)}))`에 `GOFLAGS:'-mod=readonly'`, `GOPROXY:'off'`, `UV_OFFLINE:'1'`, `UV_FROZEN:'1'`
      - codex 인자에 `permissions.arc_bridge.network.allow_local_binding=true`가 있음
      - claude: `--settings` JSON `env`에 같은 4개 키
- [ ] **Step 2: RED 확인**
  - 명령: `node --test --test-name-pattern="toolchain default|DEFAULT_TOOL_ACCESS|default tool access|toolAccessSuggestion|suggestion" tests/node/tool-access.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-args.test.mjs`
  - FAIL이어야 하는 것: T1–T4, T6, 이름을 바꾼 import 테스트(export 없음), T7–T13, T14(필드 없음), T15의 Implementer 사례, 개정 `:2438`(`missingEnvPresets`가 `['go','gradle']`), `:2487`(b)
  - PASS여야 하는 것(가드): T5, T16, T17, `:2487`(a)
  - 이 분류와 다른 결과가 나오면 멈추고 보고합니다.
- [ ] **Step 3: 구현**: 위 Interfaces와 구현 요점대로 `tool-access.mjs`와 `role-routing.mjs`를 고칩니다.
- [ ] **Step 4: GREEN 확인**: `node --test tests/node/tool-access.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-args.test.mjs` → PASS
- [ ] **Step 5: 사본과 생성물 재생성**
  - Global Constraints의 재생성 명령 3개를 차례로 실행합니다.
  - `runtime-versions.test.mjs:10-11` pin을 위 Files대로 갱신합니다.
- [ ] **Step 6: 필수 관련 검사(아래 표)를 모두 PASS로 확인**
- [ ] **Step 7: Orchestrator가 수용한 뒤 commit**(Orchestrator 수행): `feat(runtime): bridge Implementer·Tester 기본 toolAccess에 loopback과 툴체인 preset 포함`

**필수 관련 검사(Tester mode: task)**

| 검사 | 이유 |
|---|---|
| `node --test tests/node/tool-access.test.mjs` | 직접 변경(T1–T6) |
| `node --test tests/node/role-routing-dispatch.test.mjs` | 직접 변경(T7–T16, 기존 테스트 개정, Tester 회귀 가드) |
| `node --test tests/node/role-bridge-args.test.mjs` | export 이름 consumer, T17 |
| `node --test tests/node/role-bridge-run.test.mjs tests/node/role-bridge-resume.test.mjs` | 준비→실행 consumer. Implementer lease가 이제 null이 아닙니다. `role-bridge-resume`의 실제 `ps` 사례가 sandbox에서 skip되면 그 사실과 사유를 보고하고 미검증으로 남깁니다. |
| `node --test tests/node/grok-bridge.test.mjs tests/node/gemini-bridge.test.mjs tests/node/capability-surfaces.test.mjs` | gemini·grok Implementer 결과에 새 `toolAccessDefault` 필드가 생깁니다(Review Focus 2) |
| `node --test tests/node/dispatch-lease-v2.test.mjs tests/node/role-routing-anchor.test.mjs` | lease v4 호환, anchor 경로 |
| `node --test tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs` | 사본, inventory, 해시 pin |
| `node --test tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` | 재생성 결과 |
| `cmp lib/runtime/tool-access.mjs shared/skill/runtime/tool-access.mjs`, `cmp lib/runtime/role-routing.mjs shared/skill/runtime/role-routing.mjs`, `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest` | 사본과 manifest 일치(T19 일부) |
| `rg -n "DEFAULT_TESTER_ACCESS\|defaultTesterAccess" lib shared tests` → 출력 없음 | 이름을 바꾼 export가 남아 있지 않은지(공개 인터페이스 trigger의 대체 검사) |

Holds:

- base에서 이미 실패하는 검사(예: `runtime-versions` pin이 base에서 이미 맞지 않음)는 baseline 실패로 따로 기록하고, 영향받는 판단만 보류합니다.
- `composite-live.test.mjs`는 live 환경이 필요하므로 필수 검사가 아닙니다.
- P1 commit부터 P2 commit까지는 RP-761 문장(Tester 전용)이 실제 동작보다 좁은 상태입니다. 설계 §13이 승인한 직렬 분할에 따른 것이므로, P2 수용 전에는 최종 검증을 시작하지 않습니다.

---

### Task P2: 정책 문장, rule pin, 플랫폼 지침 검사, harness 문서

**Goal:** 설계 §5·§7과 §9의 문서 행을 반영합니다. 테스트는 T18입니다.

**Predecessors:** P1(수용과 commit 완료). 문장이 설명하는 동작이 먼저 들어가 있어야 합니다.

**Criteria:** AC5. AC6 중 T18과 T19 문서·생성물 부분.

**Files:**

- 변경: `shared/skill/references/coordination-common.md`
  - `:214`: `` `prepare-dispatch` grants a bridge `arc_tester` dispatch …`` 부터 ``… that its assigned commands start.``까지(현재 RP-761 text와 같은 구간)를 설계 §7의 인용 전문으로 교체합니다. 같은 문단의 나머지 문장은 그대로 둡니다.
  - `:216`: 설계 §7의 두 문장을 그대로 교체합니다.
- 변경: `tests/node/fixtures/rule-pins.json:10986`
  - `text`를 설계 §7 전문으로 바꿉니다(문장 경계와 byte가 같아야 함).
  - `origin`(`:10987-10991`)은 기존 3개 항목을 유지하고, 끝에 `"docs/superpowers/plans/2026-12-13-bridge-default-toolchain-access.md P2"`를 더합니다.
- 변경: `tests/node/composite-instructions.test.mjs:118-125`(T18)
- 변경: `docs/harness-operation.md`, `docs/harness-operation-ko.md`(두 파일 모두 같은 줄 번호)
  - `:371` C8 행 3번째 열
    - ko: `Implementer·Tester bridge 기본 \`loopback\`, 그 밖은 요청.`
    - en: `Implementer and Tester bridge default \`loopback\`; otherwise request.`
  - `:391` M2 행 3번째 열의 끝에 한 문장을 더합니다.
    - ko: `bridge Implementer·Tester 기본값에는 marker로 찾은 툴체인 preset 중 게이트와 preflight를 통과한 것이 자동으로 들어가고, \`dotnet\`은 빠집니다(명시 요청 가능).`
    - en: `Bridge Implementer and Tester defaults include each marker-detected toolchain preset that passes its gate and preflight, except \`dotnet\`, which remains requestable.`
  - `:430` 제목
    - ko: `#### 툴체인 preset 기본값과 제안`
    - en: `#### Toolchain preset defaults and suggestions`
  - `:432` 앞에 요약 문단을 새로 넣습니다.
    - en: `When a bridge Implementer or Tester assignment has no \`toolAccess\`, \`prepare-dispatch\` grants loopback plus each preset whose marker it finds, whose platform gate is \`pass\` or \`conditional\` and whose preflight succeeds, except \`dotnet\`. \`toolAccessDefault.access.envPresets\` lists the included presets. A marker preset left out because of the \`dotnet\` exclusion or a failed preflight appears in \`toolAccessSuggestion.missingEnvPresets\`, and a \`held\` or \`unmeasured\` one appears in \`unavailable\`. The output does not give the preflight reason; an explicit request for the suggested \`toolAccess\` holds with \`permission_scope_unverified\` and shows it. If a preset blocks work the task needs, such as a dependency change under \`GOFLAGS=-mod=readonly\` or \`UV_FROZEN\`, send an explicit \`toolAccess\` such as loopback with \`envPresets: []\`; dependency installs remain host only.`
    - ko: 위 문단의 같은 뜻을 한국어로 씁니다. 식별자와 값은 그대로 둡니다.
  - `:434`
    - ko: `Tester 기본 부여` → `기본 부여`
    - en: `replaces the Tester default` → `replaces the default`
  - `:482` `env.dotnet` 행 마지막 열의 끝에 덧붙입니다.
    - ko: ` 기본값 자동 포함 제외(2026-12-13), 명시 요청 가능.`
    - en: ` Excluded from the automatic default (2026-12-13); explicit requests remain available.`
- 변경(재생성): `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256:250`(`coordination-common.md` 해시)
- 변경 없음:
  - `{claude,codex,gemini,grok}/skill/references/coordination.md`: RP-761 관련 문장이 없습니다(Grep). 생성 사본이 아니라 손으로 관리하는 앞부분입니다(`effective-doc.mjs:7-17`).
  - `tests/node/test-scope-contract.test.mjs:71`: 퇴역 문구 `NEVER enable additional access by default for Tester.`는 새 문장에 없으므로 그대로 PASS합니다.
  - 런타임 모듈과 `runtime-versions` pin: 런타임 해시에 reference는 들어가지 않습니다.
  - 선례 spec 두 개(J10)

**Consumers that pin this change (lookup evidence):**

- RP-761 문장: `rule-pins.json:10986`, `coordination-common.md:214`
- `rule-pins.test.mjs`: pin text가 모든 플랫폼 effective 문서에 있는지 검사합니다. 유효성 단언은 `:48-56`입니다.
- `composite-instructions.test.mjs:118-125`
- `test-scope-contract.test.mjs:71`(퇴역 문구 목록)
- `:216`의 옛 문장 `replaces the Tester default`는 `coordination-common.md:216`과 `docs/harness-operation.md:434`에만 있습니다(Grep).
- golden과 MANIFEST(위 Grep)

- [ ] **Step 1: 실패하는 테스트와 pin 작성**
  - `rule-pins.json`의 RP-761 `text`와 `origin`을 고칩니다.
  - T18: 이름을 `coordination references grant Implementer and Tester the loopback and toolchain default`로 바꿉니다. 각 플랫폼에서 다음을 확인합니다.
    - `document.split(pinText('RP-761')).length - 1 === 1`(유지)
    - 옛 문장 조각 ``grants a bridge `arc_tester` dispatch``가 없음
    - `'An explicit request replaces the Tester default.'`가 없음
    - `'An explicit request replaces the default.'`가 정확히 1회
    - ``The Implementer or Tester brief carries every entry of the granted `toolAccess.conditions` ``가 정확히 1회
- [ ] **Step 2: RED 확인**: `node --test tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs`
  - Expected: FAIL. T18은 count 0, rule-pins는 RP-761 text가 문서에 없어서 실패합니다.
- [ ] **Step 3: `coordination-common.md:214, :216` 수정**: 설계 §7과 byte 단위로 같게 고칩니다.
- [ ] **Step 4: GREEN 확인**: 같은 명령 → PASS
- [ ] **Step 5: harness 문서 en·ko 수정**: 위 Files의 4개 위치
- [ ] **Step 6: 재생성**: `node tests/node/fixtures/installed-layout.mjs --write` → `node scripts/update-manifest.mjs`
- [ ] **Step 7: 필수 관련 검사(아래 표)를 모두 PASS로 확인**
- [ ] **Step 8: Orchestrator가 수용한 뒤 commit**(Orchestrator 수행): `docs(policy): bridge Implementer·Tester 기본 toolAccess 정책과 운영 문서 갱신`

**필수 관련 검사(Tester mode: task)**

| 검사 | 이유 |
|---|---|
| `node --test tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs` | 직접 변경(T18, RP-761) |
| `node --test tests/node/parity-check.test.mjs tests/node/test-scope-contract.test.mjs` | 플랫폼 payload parity, 퇴역 문구 목록 |
| `node --test tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs` | 재생성 결과 |
| `npm run check:manifest`, `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check` | 생성물과 managed section 일치, P1 사본이 그대로인지 |
| `rg -n "replaces the Tester default\|by default for Tester\b\|Tester 기본 부여" shared docs/harness-operation.md docs/harness-operation-ko.md` → 출력 없음 | 옛 문구가 남아 있지 않은지 |
| harness 문서 en·ko diff 증거(4개 위치 × 2파일) | 자동 테스트가 없음(`tests/node`에 `harness-operation` 참조 없음, Grep). Tester가 diff로 위치와 문구를 대조합니다. |

Holds: P1이 수용되고 commit되기 전에는 시작하지 않습니다.

---

## 최종 검증

**결합 관련 테스트(출처 task)**

- `tool-access`, `role-bridge-args`(P1)
- `role-routing-dispatch`(P1)
- `role-bridge-run`, `role-bridge-resume`, `grok-bridge`, `gemini-bridge`, `capability-surfaces`, `dispatch-lease-v2`, `role-routing-anchor`(P1)
- `runtime-assets`, `runtime-versions`(P1)
- `installed-layout-golden`, `manifest`(P1, P2)
- `composite-instructions`, `rule-pins`, `parity-check`, `test-scope-contract`(P2)

**계약 검사와 check script:**

- `npm run check:manifest`
- `npm run check:role-policy`
- `node scripts/update-runtime-assets.mjs --check`
- `cmp` 2건(`tool-access.mjs`, `role-routing.mjs`)
- 옛 이름·문구를 찾는 `rg` 2건
- `rule-pins`·`parity-check`·`installed-layout-golden`·`manifest` 테스트

**task 사이 파일 겹침(재확인 필요):**

- `installed-layout-golden.json`, `MANIFEST.sha256`: P1과 P2가 모두 재생성합니다. 최종 상태는 P2의 재생성 결과여야 합니다. `role-routing.mjs`·`tool-access.mjs` 해시 행은 P1 값이 그대로 남아 있어야 합니다.
- `tests/node/composite-instructions.test.mjs`: P2만 고칩니다(겹침 없음).

**최종 동작 검사**

- final-mode Tester: 없음. 이유는 다음과 같습니다.
  - 관찰 표면은 `prepare-dispatch` 출력(`toolAccessDefault.access.envPresets`, `toolAccess.conditions`, `toolAccessSuggestion`)입니다.
  - 이것을 실제 CLI로 재현하려면 활성화된 multi-home 설치, limits, 플랫폼 CLI가 필요합니다. 그런 환경은 `createRoutingFixture`만 만들고, Tester는 설치나 구성을 하지 않습니다.
  - 출력 의미는 T7–T16이 `prepareRoleDispatch`로 직접 확인합니다.
- Orchestrator 호스트 확인(AC7, 설계상 권장, 자동 검사 아님)
  - 대상
    - scratch 프로젝트: `/private/tmp/claude-501/s/553476968596/scratchpad/tc/` 아래의 프로젝트들. 구동 스크립트는 `/private/tmp/claude-501/s/553476968596/scratchpad/tc/driver.py`
    - gradle 프로젝트: `/private/tmp/claude-501/s/553476968596/scratchpad/gradle-spike/proj`
  - 방법: 이 브랜치 런타임이 활성화된 호스트에서 `toolAccess` 없는 bridge Implementer(codex)로 실행합니다.
  - 관찰할 것
    - 각 `prepare-dispatch` 출력의 `toolAccessDefault`(`applied:true`와 `access.envPresets`)
    - `toolAccess.conditions`(`codexProfile`, `env.<preset>`)
    - dotnet 프로젝트의 제안 `missingEnvPresets:['dotnet']`
  - 판정: Gradle·Maven·pnpm·Poetry·npm·Go·Cargo·Bundler·Deno·uv는 테스트 명령이 통과해야 합니다. dotnet은 loopback만으로 통과해야 합니다.
  - 전제
    - codex 게이트: `network.loopback` pass, `env.*` conditional, `codexProfile` conditional
    - 호스트 캐시가 미리 준비되어 있고, `~/.gradle`·`~/.m2`·`~/.cargo`가 있음
    - codex 설정에 `permissions.arc_bridge`가 없음
  - 이 브랜치 런타임을 호스트에 설치·활성화할지와 그 범위는 실행 시점에 사용자 승인을 받아 정합니다.

**잠정 trigger 판단**

- (1) 공유 모듈: 해당합니다. `role-routing.mjs`는 CLI와 bridge가, `tool-access.mjs`는 bridge 인자·scratch·store가 import합니다. 둘 다 사본, golden, manifest가 있고, `coordination-common.md`는 네 플랫폼 지침이 불러옵니다.
  - 대체 검사: 위 consumer 목록의 테스트와 계약 검사
- (2) 통합된 변경: 잠정 해당 없음. base는 `727b2353`이고 merge·rebase가 계획에 없습니다. Orchestrator가 통합 이력으로 확정합니다.
- (3) 의존성, 런타임, 빌드·테스트 설정: 해당 없음
- (4) 공개 인터페이스: 해당합니다. export 이름 2개가 바뀌고(`DEFAULT_TESTER_ACCESS`, `defaultTesterAccess`), 테스트 이름 몇 개도 바뀝니다. bridge Implementer의 출력에 `toolAccessDefault`가 새로 나타납니다. 키의 모양은 그대로입니다.
  - 대체 검사: 옛 이름 `rg` 0건, 이 필드를 소비하는 테스트(위 P1 consumer)

**전체 회귀:** 실행합니다(2026-12-13 사용자 결정). final-mode Tester가 `npm test`를 한 번 실행하고, 실행 전에 base `727b2353` 기준 결과(baseline)를 기록해 비교합니다.

**최종 Reviewer:** P1과 P2가 모두 수용되고, 필수 Tester와 final-mode Tester 작업이 끝난 뒤에 독립 Reviewer가 한 번 전체 변경(`727b2353..HEAD`)을 검토합니다.

- 중점
  - Review Focus 1–5
  - 설계 §6 보안 판단과 실제 코드가 맞는지: network는 loopback까지만, path·socket·service 없음, dotnet 제외
  - "변경 없음" 파일과 함수가 실제로 그대로인지
- 지적은 Implementer → Reviewer 재확인으로 처리합니다.

## 설계 대응표

| 설계 항목 | 위치 |
|---|---|
| §3-1 J1 | P1 구현 요점(lock 전 탐색, `:653` 제거), T15 |
| §3-2–§3-6 J3 | P1 구현 요점, T7, T9, T12, Review Focus 1 |
| §3-3 J2 J4 | T3, T4, T10, T11 |
| §3-7 | T5, T8 |
| §3-8 J6 | T13, 기존 `:1990` |
| §3-9 | T14, T16 |
| §4 J5 | T9–T11, 개정 `:2438`·`:2487` |
| §5, §7 | P2 Step 1–4 |
| §9 문서 행 | P2 Step 5 |
| AC1–AC4 | P1 |
| AC5 | P2 |
| AC6 | P1, P2, 최종 검증 |
| AC7 | 최종 검증의 Orchestrator 호스트 확인 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | 두 task를 직렬로 둡니다(P1 런타임, P2 정책·문서) | 설계 §13의 권장 분할입니다. P2 문장은 P1의 동작을 설명합니다. |
| PJ2 | lock 전 marker 탐색은 role이 Implementer·Tester이고 `target`이 있을 때만 하며, route로는 거르지 않습니다 | route는 lock 안에서야 정해집니다. native에서 readdir이 두 번 더 도는 정도의 비용입니다. |
| PJ3 | reasons, grants, preflight 시도를 `tryGrant` helper로 묶습니다 | 기준, preset별, 결합 세 번 같은 절차를 씁니다. 동작은 현행 `:516-527`과 같습니다. |
| PJ4 | `defaultEnvPresetCandidates`는 배열만 받고, 게이트가 `undefined`이면 뺍니다 | null 처리는 호출자가 맡고(`markers ?? []`), `suggestToolAccess`의 `?? 'unmeasured'`와 뜻이 같습니다. |
| PJ5 | `role-routing.mjs:535`의 `resolveWorktree`는 그대로 둡니다 | 설계는 `:653`의 중복만 지정했습니다. 범위를 넓히지 않습니다. |
| PJ6 | P1에서 `runtime-versions.test.mjs` 해시 pin을 갱신합니다 | 런타임 모듈을 바꾸면 이 pin이 실패합니다(선례 2026-12-11 v2). |
| PJ7 | golden과 MANIFEST는 두 task가 각각 재생성합니다 | 각 commit이 혼자서 검사를 통과해야 합니다. |
| PJ8 | RP-761 `origin`은 기존 항목을 유지하고 plan 참조만 더합니다 | 설계 §7이 "origin에 이번 plan 참조를 더함"이라고 정했습니다. |
| PJ9 | harness 문서의 en 문구와 요약 문단은 이 plan의 초안을 씁니다. ko 요약 문단은 en과 같은 뜻으로 씁니다 | 설계는 ko 요지만 정했습니다. 내용 범위(§3·§4 요약, R3)는 설계를 따릅니다. |
| PJ10 | 새 테스트 이름 앞에 `toolchain default`를 붙입니다 | name-pattern으로 RED를 실행하기 쉽습니다. |
| PJ11 | T7은 codex와 claude, T8–T13은 codex만 씁니다 | 플랫폼 차이(`codexProfile`)는 T7이 확인합니다. preset 로직은 플랫폼 공통 함수입니다. |
| PJ12 | T15와 T13에 Implementer 사례를 더합니다 | 기존 Tester 경로는 이미 통과하므로, RED가 실제 동작 차이를 보여 주게 하려는 것입니다. |
| PJ13 | `test-scope-contract.test.mjs`는 바꾸지 않고 검사만 합니다 | 퇴역 문구가 새 문장에 들어 있지 않습니다. |
| PJ14 | `dotnet` 행의 덧붙임은 마지막 열 끝에, C8 ko 문구는 설계 문자열 그대로 씁니다 | 설계 §9 표를 따릅니다. |
| PJ15 | final-mode Tester의 동작 검사는 없음으로 두고, AC7은 Orchestrator 호스트 확인으로 기록합니다 | 위 최종 검증의 사유를 따릅니다. |

## 가정

- `request('arc_implementer')` helper는 bridge와 native 모두에서 유효한 `planRef`를 채웁니다. 근거는 기존 `:2000-2007`의 bridge 사례와, 같은 파일의 native Implementer 사례 19건입니다.
- `createRoutingFixture`의 worktree에는 marker 파일이 없고, `f.userHome`에는 `~/.gradle`이 없습니다.
- `toolAccessRequest()`의 기본 network 값은 확인하지 않았습니다. 그래서 T13은 값을 명시해서 적었습니다.
- base `727b2353`에서 `runtime-versions`의 `baselineHash`가 실제 계산값과 맞는다고 가정합니다. 맞지 않으면 P1 Holds의 baseline 실패로 처리합니다.

## 진행 기록

| 시점 | 내용 |
|---|---|
| 2026-12-13 | plan 첫 초안(Planner) 저장 |
| 2026-12-13 | 사용자 plan 승인. 전체 회귀 실행 결정 |
