# bridge Tester 테스트 범위 보완 구현 계획 (Maven·Kotlin·Go·.NET·Deno·pnpm·Poetry·uv)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 적응: top-level task마다 새 Implementer(TDD) 1회와 새 Tester(task 모드) 1회를 배정한다. 측정 M은 Orchestrator가 host에서 실행하고 커밋하지 않는다. 모든 task를 수용·커밋한 뒤 Tester final 모드를 돌리고, 그다음 Reviewer가 전체 변경을 1회 검토한다.)

- 작성: Planner(초안). 검토·확정: Orchestrator.
- 상태: r3 승인(사용자, 2026-12-08, 최종 리뷰 follow-up F1 추가). r2 승인(사용자, 2026-12-08, spec v0.2와 합본: T2에 bin 배포판 zip shim과 M2 재측정 추가). r1 승인(사용자, 2026-12-08). 깊이: Architectural. 위험: high.
- approvalRef: (plan 승인 후 Orchestrator가 기록)

**Goal:** Codex·Claude bridge Tester가 Maven(mvnw only-script 포함)·Kotlin·Go·.NET·Deno·pnpm·Poetry·uv 테스트를 실행하게 한다. 방식은 호스트에 예열된 캐시를 읽기 전용으로 재사용하는 것이다. 측정으로 확인한 것만 pass·conditional로 연다.

**Architecture:**
- 모든 코드 변경은 `lib/runtime/tool-access.mjs` 한 파일에 있다.
  - preset 3개 추가와 `deno` 변경
  - 플랫폼별 호스트 경로 기본값과 선택 shim id
  - scratch shim(maven only-script, corepack, poetry, deno)
  - FORBIDDEN 보강(옮긴 호스트 경로 포함)
  - marker
- T1은 측정에 필요한 코드를 모두 넣는다.
- M은 T1 코드로 host에서 측정한다.
- T2는 측정값(gate·조건 문구·network 요구)과 문서, 생성물을 반영한다.

**Tech Stack:** Node ≥22 ESM, `node:test`, `scripts/update-runtime-assets.mjs`, `scripts/update-manifest.mjs`, `tests/node/fixtures/{bridge-args-golden,installed-layout}.mjs`

**Spec:** `docs/superpowers/specs/2026-12-08-bridge-tester-test-coverage-design.md`
- v0.1, SHA-256 `b990a2d3…4084`(전체 값은 Orchestrator가 기록)
- 사용자 승인 2026-12-08
- 이 plan은 spec을 고치지 않는다. 측정 결과 반영(spec 7.4·7.5, 필요하면 4.4·4.6 문구)은 Orchestrator가 spec 개정으로 한다.

## 실행 환경과 기준
- 저장소 `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/bridge-toolchain-access`.
- 기준 HEAD: `2026-12-08-cooperative-task-document-paths` plan의 작업이 모두 커밋된 HEAD. Orchestrator가 실제 SHA를 기록한다.
- 실행 런타임: 설치본 `~/.claude/skills/arc`(변경 전 런타임). 설치본은 바꾸지 않는다.
- 순서는 한 줄 체인이다: **T1 → M → T2**. 모든 task의 cooperative `task.paths`에 이 spec과 이 plan이 들어가므로 병렬 실행은 없다.
- Implementer `allowedPaths`: 각 task의 **Files** 목록. 여기에는 생성물(`shared/skill/runtime/tool-access.mjs`, `MANIFEST.sha256`, 골든·pin 파일)이 포함된다.
- 커밋: Orchestrator가 수용한 뒤 task당 1개, 형식 `type(scope): 한국어 설명`. M은 커밋하지 않는다.

### 진행 기록 규칙 (P-J9)
- 각 task의 진행 기록은 Implementer 보고 뒤, **Tester 배정 전에** Orchestrator가 이 plan 끝 "진행 기록" 표에 행을 추가하고 stage한다.
  - 행 내용: 상태, Implementer id, Implementer 검사 결과.
- 그 task의 Tester id·수용·커밋 SHA는 다음 task의 커밋에 plan-level 진행 기록으로 실린다.
  - T1분과 M분은 T2 커밋에 실린다.
  - T2분과 final Tester·Reviewer분은 Reviewer 후속 커밋이 있으면 거기에 실린다. 없으면 canonical record에만 남는다.
- 진행 기록만 담은 `docs(plan)` 커밋은 만들지 않는다.
- M 결과로 만든 spec 개정(v0.2)은 사용자 승인 뒤 pending revision으로 두었다가 **T2 커밋에 함께** 싣는다. 단독으로 커밋하지 않는다.

### 공통 마무리 단계 "생성물·pin 갱신" (lib/runtime 또는 shared/skill을 바꾼 task, 커밋 전)
1. `node scripts/update-runtime-assets.mjs`
2. 런타임 해시 pin
   - Run: `node --input-type=module -e "const api=await import('./lib/runtime/bootstrap.mjs');console.log((await api.cooperativeVersions()).runtimeHash)"`
   - 출력값으로 `tests/node/runtime-versions.test.mjs:11`의 `baselineHash` 리터럴만 바꾼다. `historicalRuntimeHash`·`previousRuntimeHash`는 그대로 둔다.
3. bridge args 골든
   - `node tests/node/fixtures/bridge-args-golden.mjs --diff`를 실행하고 출력 전체를 보고에 붙인다(O9).
   - 그다음 `node tests/node/fixtures/bridge-args-golden.mjs --write`.
4. 설치 골든
   - `node tests/node/fixtures/installed-layout.mjs --diff` 출력을 보고에 붙인다.
   - 그다음 `node tests/node/fixtures/installed-layout.mjs --write`.
5. `node scripts/update-manifest.mjs`
6. 검사(모두 통과해야 한다)
   - `node scripts/update-runtime-assets.mjs --check` → 차이 없음
   - `npm run check:manifest`
   - `node --test tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/runtime-versions.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/installed-layout-golden.test.mjs` → PASS
- **hold:** 4단계가 native 모듈 로드나 sandbox 때문에 실패하면 우회하지 않는다. 실패 출력을 그대로 보고하고 멈춘다. 이전 작업(3966f58d)에서는 사용자가 host에서 실행했다. 처리는 Orchestrator가 정한다.

## Global Constraints
- 새 reason code를 만들지 않는다. `invalid_request`·`permission_scope_unverified`만 쓴다(spec 2.3). shim 실패는 기존 `execution_failed`다.
- lease 형식, `prepare-dispatch` 입출력 스키마, `roleAccess`, `ALWAYS_ENV_PRESETS`(`['base','caches']`), Codex 무력화 인자, G8 보류 검사, Gradle + `network:null` 처리(J4), Grok·Gemini adapter는 바꾸지 않는다(4.8).
- `caches`의 `POETRY_CACHE_DIR`·`UV_CACHE_DIR`을 바꾸지 않는다(J2).
- `TOOL_PATHS`·`TOOL_UNIX_SOCKETS`는 `{}` 그대로 둔다.
- 호스트에는 아무것도 쓰지 않는다. 새 디렉터리는 0700, 새 파일은 0600이다. symlink 대상은 해당 호스트 경로 아래의 realpath다. preset마다 shim은 64개 이하다(`TOOLCHAIN_SHIM_LIMIT`).
- 자격 증명 파일 접근을 열지 않는다. 사용자 설정 파일을 읽지 않는다.
- 측정하지 않았거나 held인 항목을 문서에 "동작한다"·"works"로 쓰지 않는다.
- `shared/skill/runtime/*.mjs`, 골든, `MANIFEST.sha256`은 생성 명령으로만 갱신한다.
- 이전 spec `2026-12-07-bridge-toolchain-access-design.md`는 고치지 않는다.
- 테스트 임시 디렉터리는 `fs.realpath(await fs.mkdtemp(...))` 값을 쓴다.
- task 검사에서는 전체 회귀를 돌리지 않는다.

## Review Focus
1. 선택 호스트 경로가 있는데 상대 경로·symlink·파일·보호 경로 아래이면 hold여야 한다. 건너뛰면 안 된다. 없을 때(ENOENT)만 건너뛴다. (T1)
2. 공백이 있는 FORBIDDEN 경로(`~/Library/Application Support/pypoetry/auth.toml`)가 Codex filesystem 표에서 JSON 따옴표 키로, Claude에서 `denyRead`·`Read(...)` deny로 깨지지 않고 렌더링되어야 한다. (T1)
3. `GRADLE_USER_HOME`·`CARGO_HOME`이 기본값과 같거나, 상대 경로이거나, 끝에 `/`가 붙은 경우에도 FORBIDDEN에 중복이나 엉뚱한 항목이 생기지 않아야 한다. (T1)
4. corepack `lastKnownGood.json`이 symlink이거나 64 KiB를 넘거나 읽는 도중 커지면 복사하지 않아야 한다. 호스트 트리는 그대로여야 한다. (T1)
5. maven `apache-maven-3.9.9-bin`을 only-script로 오인하지 않아야 한다. only-script `<hash>`가 symlink이면 건너뛰어야 한다. bin과 only-script가 섞여도 preset 상한 64를 함께 지켜야 한다. (T1)

## 파일 및 계약 변경 표기

| 파일·계약 | 변경 | task |
|---|---|---|
| `lib/runtime/tool-access.mjs` | 변경. T1: preset(:30, :34-65), `TOOL_HOST_PATHS`(:67-72), `OPTIONAL_SHIM_HOST_PATH_IDS`(:73 옆), FORBIDDEN(:78-100), `resolveForbidden`(:102-117), `writingGates` 새 키(:129-135 옆), marker(:322-330), `resolveHostPaths`(:469-474), `hostPathPreflight`(:476-499), shim(:613-701). T2: Codex·Claude gate·조건 문구(:213-221, :226-287), `TOOL_ENV_PRESET_NETWORK`(:74) | T1, T2 |
| `lib/runtime/role-routing.mjs`, `role-supervisor.mjs`, `role-bridge-args.mjs`, `native-host-service.mjs`, `role-dispatch-store.mjs`, `command.mjs`, `role-observe.mjs`, `grok-sandbox.mjs` | 변경 없음(spec 6절 이유) | – |
| `shared/skill/runtime/tool-access.mjs` | 생성물 | T1, T2 |
| `MANIFEST.sha256` | 생성물 | T1, T2 |
| `tests/node/tool-access.test.mjs` | 변경 | T1, T2 |
| `tests/node/tool-access-scratch.test.mjs` | 변경 | T1 |
| `tests/node/role-bridge-args.test.mjs` | 변경 | T1 |
| `tests/node/role-routing-dispatch.test.mjs` | 변경 | T1, T2 |
| `tests/node/role-bridge-run.test.mjs` | 변경(선택 id supervisor 경로) | T1 |
| `tests/node/runtime-versions.test.mjs` | 변경(`baselineHash`만) | T1, T2 |
| `tests/node/fixtures/bridge-args-golden.json` | 생성물(O9) | T1(T2는 diff가 있을 때만) |
| `tests/node/fixtures/installed-layout-golden.json` | 생성물 | T1, T2 |
| `shared/skill/references/coordination-common.md` | 변경(spec 11절) | T2 |
| `docs/harness-operation-ko.md`, `docs/harness-operation.md` | 변경(spec 11절) | T2 |
| 이 spec | M 결과 개정(Orchestrator, 사용자 승인). T2 커밋에 pending revision으로 실림 | M → T2 |
| 이전 spec, lease 형식, reason code, `prepare-dispatch` 스키마, `package.json`, `run-suites.mjs`, 설치본 | 변경 없음 | – |

---

### Task T1: preset·호스트 경로·shim·FORBIDDEN·marker (측정값 제외 코드 전부)

**목표:** spec 4.1, 4.2, 4.3, 4.5, 4.6의 `writingGates` 초기값(`unmeasured`), 4.7 marker. AC1, AC2, AC3, AC4, AC5, AC9 일부(T1 시점의 사본·골든).

**Files:**
- Modify: `lib/runtime/tool-access.mjs`(위 표의 T1 위치)
- Test: `tests/node/tool-access.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`
- Generated/pin: `shared/skill/runtime/tool-access.mjs`, `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`(:11), `tests/node/fixtures/bridge-args-golden.json`, `tests/node/fixtures/installed-layout-golden.json`

**Interfaces (Produces, M과 T2가 사용):**
- `REQUESTABLE_ENV_PRESETS` = `['bundler','cargo','ci','daemon-off','deno','dotnet','go','gradle','maven','pnpm','poetry','polling','uv']`
- `TOOL_ENV_PRESETS` 추가·변경(spec 4.1 값을 그대로)
  - `pnpm: {COREPACK_HOME:'<S>/cache/corepack', COREPACK_ENABLE_NETWORK:'0', COREPACK_ENABLE_AUTO_PIN:'0', COREPACK_ENABLE_DOWNLOAD_PROMPT:'0', XDG_STATE_HOME:'<S>/state'}`
  - `poetry: {POETRY_NO_INTERACTION:'1', PYTHON_KEYRING_BACKEND:'keyring.backends.null.Keyring'}`
  - `uv: {UV_OFFLINE:'1', UV_FROZEN:'1', UV_PYTHON_DOWNLOADS:'never'}`
  - `deno: {DENO_DIR:'<S>/cache/deno', DENO_NO_UPDATE_CHECK:'1', DENO_NO_PROMPT:'1'}`
- `TOOL_HOST_PATHS`에 추가
  - `corepack:{env:'COREPACK_HOME', default:'~/.cache/node/corepack'}`
  - `'poetry-venvs':{env:'POETRY_VIRTUALENVS_PATH', default:{darwin:'~/Library/Caches/pypoetry/virtualenvs', linux:'~/.cache/pypoetry/virtualenvs'}}`
  - `deno:{env:'DENO_DIR', default:{darwin:'~/Library/Caches/deno', linux:'~/.cache/deno'}}`
- `resolveHostPaths({env, userHome, platform = process.platform}) -> Record<id, string|undefined>`
  - 우선 env를 쓰고, 없으면 기본값(문자열 또는 `default[platform]`)의 `~`를 치환한다.
  - 객체 기본값에 플랫폼 키가 없으면 `undefined`다.
- `export const OPTIONAL_SHIM_HOST_PATH_IDS = deepFreeze({pnpm:['corepack'], poetry:['poetry-venvs'], deno:['deno']})`
- `hostPathPreflight`(시그니처 그대로)
  - 필수 id: 기존 규칙 1–6.
  - 선택 id 처리 순서(P-J3)
    1. 값이 `undefined`이면 건너뛴다.
    2. 값이 문자열이 아니거나, 절대 경로가 아니거나, 정규화되어 있지 않거나, 허용 문자가 아니면(규칙 1–2) hold.
    3. `io.lstat`이 ENOENT면 건너뛴다.
    4. 그 밖이면 규칙 3–6을 적용한다.
    5. ENOENT가 아닌 lstat 오류는 hold.
- `resolveForbidden({worktree, userHome, homes, env})`(시그니처 그대로)
  - 내부에서 `resolveHostPaths({env, userHome})`로 `gradle`·`cargo`를 해석하고 spec 4.5 지적 3 항목을 더한다.
  - 해석값이 절대·정규화 경로일 때만 더한다(P-J4).
  - 결과 `write`·`readWhenExternal`은 `path`+`kind` 기준으로 중복을 없앤다. 처음 나온 순서를 유지한다.
- `externalReads`·`FORBIDDEN.write` 추가: spec 4.5 "새 스택 자격 증명·설정" 목록 그대로. `~/.local/share/uv/credentials`는 `dir`이다.
- `writingGates`에 `'env.pnpm'`, `'env.poetry'`, `'env.uv'` = `'unmeasured'`. Codex·Claude adapter는 T1에서 덮어쓰지 않는다.
- `TOOL_ENV_PRESET_MARKERS` 추가: `pnpm: new Set(['pnpm-lock.yaml','pnpm-workspace.yaml'])`, `poetry: new Set(['poetry.lock'])`, `uv: new Set(['uv.lock'])`
- `prepareToolchainScratch({scratch, grants, hostPaths, io = fsp}) -> {created}`(시그니처 그대로, spec 4.3)
  - **maven only-script**
    - 같은 `dists` 순회 안에서 처리한다.
    - 조건: `<name>`이 `/^apache-maven-[A-Za-z0-9.+-]+$/`이고 `-bin`으로 끝나지 않는다. `<hash>`가 `/^[a-z0-9]+$/`이고 `shimDirectory`를 통과한다. `io.lstat(<hash>/bin/mvn).isFile()`.
    - 동작: `<S>/cache/maven/wrapper/dists/<name>/`를 실제 디렉터리로 만들고 그 안에 `<hash>` → realpath symlink를 둔다.
    - `created` 항목: `cache/maven/wrapper/dists/<name>/<hash>`.
    - bin 배치와 상한 카운터를 함께 쓴다(P-J5).
  - **corepack**(`pnpm` 부여, `hostPaths.corepack`이 `shimDirectory` 통과)
    - `v1/<pm>/<version>` symlink. 정규식은 spec 4.3, 상한 64.
    - `lastKnownGood.json` 복사(P-J6): `lstat().isFile()`이고 `size ≤ 65536`일 때 `io.readFile`로 읽는다. 읽은 바이트도 65536 이하이면 `writeFile(<S>/cache/corepack/lastKnownGood.json, bytes, {mode:0o600, flag:'wx'})`.
    - 복사한 파일은 `created`에 넣지만 상한 카운트에는 넣지 않는다.
  - **poetry**(`poetry` 부여): `<S>/cache/poetry/virtualenvs` → `hostPaths['poetry-venvs']` realpath symlink 1개.
  - **deno**(`deno` 부여): `remote`·`npm` 각각 실제 디렉터리이면 `<S>/cache/deno/<name>` symlink.
  - 호스트 경로가 `undefined`·없음·검증 실패이면 해당 preset shim을 건너뛴다. throw하지 않는다.

- [x] **Step 1: 실패하는 테스트 작성**

  `tool-access.test.mjs`
  - `requestable env presets include toolchain presets in order`(기존 :317 수정): 위 13개 배열과 `deepStrictEqual`.
  - `toolchain preset values match spec 4.1`(기존 :323 확장): `pnpm`·`poetry`·`uv`·`deno` 값을 위 Interfaces 문자열과 `deepStrictEqual`. `caches.POETRY_CACHE_DIR === '<S>/cache/poetry'`, `caches.UV_CACHE_DIR === '<S>/cache/uv'`는 그대로다.
  - `all requestable presets render together without key conflict`: `renderEnv([...ALWAYS_ENV_PRESETS, ...REQUESTABLE_ENV_PRESETS], '/s', resolveHostPaths({env:{}, userHome:'/u', platform:'darwin'}))`가 throw하지 않는다(AC1).
  - `every host path token is registered`(기존 :346 수정): `TOOL_HOST_PATHS` `deepStrictEqual`에 새 항목 3개를 넣는다.
  - `resolveHostPaths prefers env then platform default`(기존 :368 수정, P-J2)
    - `{env:{}, userHome:'/u', platform:'darwin'}` → 기존 4키는 변경 전 값. `corepack:'/u/.cache/node/corepack'`, `'poetry-venvs':'/u/Library/Caches/pypoetry/virtualenvs'`, `deno:'/u/Library/Caches/deno'`.
    - `platform:'linux'` → `'/u/.cache/pypoetry/virtualenvs'`, `'/u/.cache/deno'`.
    - `platform:'win32'` → `'poetry-venvs'`와 `deno`는 `undefined`, `corepack`은 문자열.
    - `env:{COREPACK_HOME:'/c', POETRY_VIRTUALENVS_PATH:'/p', DENO_DIR:'/d'}`가 각각 우선한다.
    - 두 인자 호출의 기존 4키 값은 변경 전 테스트 기대값과 같다.
  - `hostPathPreflight skips absent optional host paths`: realpath 임시 홈(해당 디렉터리 없음), `grants.envPresets:['pnpm','poetry','deno']` → `null`.
  - `hostPathPreflight applies rules to present optional host paths`(표 기반)
    - `COREPACK_HOME`에 다음을 넣으면 각각 `'permission_scope_unverified'`.
      - `'rel/corepack'`
      - `'<tmp>/a/../b'`
      - 공백 포함 디렉터리
      - symlink 디렉터리
      - 일반 파일
      - `userHome` 자체
      - `<home>/.ssh/corepack`(실제 디렉터리)
    - 정상 realpath 디렉터리 → `null`.
    - `DENO_DIR`·`POETRY_VIRTUALENVS_PATH`도 symlink 1건씩 hold.
  - `optional shim ids are exported and separate from required`: `OPTIONAL_SHIM_HOST_PATH_IDS` `deepStrictEqual` `{pnpm:['corepack'], poetry:['poetry-venvs'], deno:['deno']}`, frozen.
  - `resolveForbidden adds moved gradle and cargo protections`: `env:{GRADLE_USER_HOME:'/g', CARGO_HOME:'/c'}`, `userHome:'/u'`
    - `readWhenExternal`(그리고 `write`)에 다음이 있다: `{path:'/g/gradle.properties',kind:'file'}`, `{path:'/c/credentials.toml',kind:'file'}`, `{path:'/c/credentials',kind:'file'}`.
    - `write`에만 다음이 있다: `{'/g/init.d','dir'}`, `{'/g/init.gradle','file'}`, `{'/g/init.gradle.kts','file'}`, `{'/c/config.toml','file'}`, `{'/c/bin','dir'}`.
    - 기존 `/u/.gradle/gradle.properties`도 남아 있다.
  - `resolveForbidden output unchanged for default host paths`
    - `env:{}`와 `env:{GRADLE_USER_HOME:'/u/.gradle', CARGO_HOME:'/u/.cargo'}`의 결과가 `deepStrictEqual`이다.
    - 어느 쪽에도 `path`+`kind` 중복이 없다.
    - 길이는 새 스택 항목을 뺀 변경 전 항목 수와 같다(테스트 안에서 `FORBIDDEN.write`를 펼쳐 계산).
  - `resolveForbidden ignores non-absolute moved host paths`: `GRADLE_USER_HOME:'rel/g'`이면 `rel/g`에서 파생된 항목이 없다. 결과가 `env:{}`와 같다.
  - `forbidden includes new stack credentials`
    - spec 4.5 `externalReads` 5개가 `readWhenExternal`과 `write`에 모두 있다.
    - `write`만 5개는 `write`에만 있다.
    - kind는 spec대로(uv credentials는 `dir`, 설정 디렉터리 5개는 `dir`).
  - `markerPreset maps spec markers`(기존 :711 확장): `pnpm-lock.yaml`·`pnpm-workspace.yaml`→`pnpm`, `poetry.lock`→`poetry`, `uv.lock`→`uv`, `pyproject.toml`→`null`.
  - `suggestToolAccess maps new markers with injected gates`: `policy:{toolAccessGates}`로 `env.pnpm|poetry|uv`의 codex 값을 `conditional`로 주입한다. markers 3개 → `missingEnvPresets:['pnpm','poetry','uv']`, `network:null`(T1 시점 `TOOL_ENV_PRESET_NETWORK`).
  - `new preset gates start unmeasured`: `TOOL_ACCESS_GATES['env.pnpm'|'env.poetry'|'env.uv']`가 codex·claude·grok `unmeasured`, gemini `held`. (T2가 이 테스트를 측정값 테스트로 바꾼다.)

  `tool-access-scratch.test.mjs`(가짜 호스트는 realpath 임시 디렉터리)
  - `maven only-script shim links hash directory`: `<m2>/wrapper/dists/apache-maven-3.9.9/abc123/bin/mvn`(파일) → `<S>/cache/maven/wrapper/dists/apache-maven-3.9.9/`는 lstat 기준 실제 디렉터리(0700)이고 `abc123`은 symlink이며 `readlink`가 호스트 realpath다. `created`에 `cache/maven/wrapper/dists/apache-maven-3.9.9/abc123`이 있다.
  - `maven only-script skips invalid entries`: 다음은 모두 결과가 없다.
    - `bin/mvn` 없음
    - `bin/mvn`이 디렉터리
    - `<hash>`가 symlink 디렉터리
    - 대문자 hash
    - 이름 `foo-3.9.9`
  - `maven bin and only-script coexist`: 기존 `-bin` 배치(`apache-maven-3.9.9-bin/h1/apache-maven-3.9.9`)의 결과가 기존 테스트 기대와 같다. only-script 항목도 함께 생긴다. `apache-maven-3.9.9-bin`이 only-script로 처리되지 않는다(`<S>/…/apache-maven-3.9.9-bin/h1`이 symlink가 아님).
  - `maven shims share cap 64`: bin 40개 + only-script 40개 → maven 관련 `created`가 64개.
  - `corepack shim links versions and copies lastKnownGood`
    - `v1/pnpm/9.15.0/`, `v1/yarn/4.5.0/` → `<S>/cache/corepack/v1/<pm>/`는 실제 디렉터리이고 `<version>`은 symlink.
    - `lastKnownGood.json`(작은 JSON) → 내용이 같고 mode 0600인 일반 파일.
  - `corepack shim skips invalid entries`: 다음은 결과가 없다.
    - `<pm>`이 `bun`
    - version `9 15`
    - version이 symlink
    - `lastKnownGood.json`이 65537바이트
    - `lastKnownGood.json`이 symlink
  - `poetry shim links virtualenvs`: `<S>/cache/poetry/virtualenvs`가 symlink이고 대상이 호스트 realpath다. 호스트 경로가 `undefined`이거나 없으면 생기지 않는다.
  - `deno shim links remote and npm only`: 호스트 `remote/`, `npm/`, `gen/`, `latest.txt` → `remote`·`npm` symlink만 생긴다. `npm`이 symlink이면 건너뛴다.
  - `corepack shim caps at 64`: version 65개 → symlink 64개.
  - `shims only for granted presets`(기존 :292 확장): `['go']`·`['uv']`만 부여하면 `<S>/cache/{corepack,poetry/virtualenvs,deno/remote}`가 없다.
  - `new shims leave host tree unchanged and survive removeScratch`: 4개 preset 준비 전후 호스트 트리 해시(경로·mtime·크기)가 같다. `removeScratch` 뒤 symlink 대상이 남아 있다.

  `role-bridge-args.test.mjs`
  - `codex and claude render identical env for new presets`
    - `envPresets:['deno','pnpm','poetry','uv']`로 Codex `shell_environment_policy.set` 집합과 Claude settings `env`가 `deepStrictEqual`이다.
    - `env.COREPACK_HOME === '/private/tmp/arc-bridge-01234567/cache/corepack'`, `env.XDG_STATE_HOME === '/private/tmp/arc-bridge-01234567/state'`, `env.PYTHON_KEYRING_BACKEND === 'keyring.backends.null.Keyring'`, `env.DENO_NO_PROMPT === '1'`, `env.UV_OFFLINE === '1'`.
  - `domains mode denies new stack credential reads`
    - 파일 4개(`Library/Application Support/pypoetry/auth.toml`, `.config/pypoetry/auth.toml`, `Library/Preferences/pnpm/rc`, `.config/pnpm/rc`): Codex filesystem에 `${JSON.stringify(path)}="none"`, Claude `denyRead`에 포함, `Read(/${path})` deny.
    - `.local/share/uv/credentials`: dir 형식 `Read(//home/test/.local/share/uv/credentials/**)`.
  - `domains mode denies moved gradle and cargo credential reads`: context env `{GRADLE_USER_HOME:'/host/gradle', CARGO_HOME:'/host/cargo'}` → `/host/gradle/gradle.properties`, `/host/cargo/credentials.toml`, `/host/cargo/credentials`가 위와 같은 3곳에 있다.
  - 기존 `Claude network settings for loopback, domains and sockets`(:243)가 `denyRead`를 정확한 목록으로 비교하면 새 항목을 반영한다. 부분 비교이면 변경하지 않는다.

  `role-routing-dispatch.test.mjs`(기존 :1490·:1676 방식의 `policyWith({toolAccessGates})` 주입)
  - `prepare holds pnpm when present corepack host path violates rule`: codex `arc_tester`, `envPresets:['pnpm']`, `env.pnpm` 주입 `conditional`.
    - `context.env.COREPACK_HOME` = symlink 디렉터리 → reasons `['permission_scope_unverified']`.
    - 없는 경로 → reasons 없음(allow).
  - `prepare omits suggestion for pyproject only`: worktree에 `pyproject.toml`만 있으면 `'toolAccessSuggestion' in result === false`.

  `role-bridge-run.test.mjs`(기존 :1273-1278 gate 주입, :1637 방식)
  - `supervisor rejects pnpm when present corepack host path violates rule`: supervisor 입력 env `COREPACK_HOME` = symlink 디렉터리 → `permission_scope_unverified`. 없는 경로 → preflight 통과.

- [x] **Step 2: 실패 확인**
  - Run: `node --test tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs`
  - Expected: 새 테스트·수정한 테스트가 FAIL(예: `REQUESTABLE_ENV_PRESETS` 불일치, `OPTIONAL_SHIM_HOST_PATH_IDS` 미정의).
- [x] **Step 3: 구현**(Interfaces 그대로)
  - `hostPathPreflight`의 필수 id 경로는 기존 코드를 그대로 쓴다.
  - 선택 id는 같은 규칙 함수를 재사용한다. 규칙 검사를 내부 helper로 뽑아도 된다.
- [x] **Step 4: 통과 확인**: Step 2 명령 → 전부 PASS(기존 테스트 포함).
- [x] **Step 5: 생성물·pin 갱신**(공통 단계)
  - O9 diff는 4.5 새 항목(새 스택 자격 증명·설정, 해당 case의 지적 3)으로만 바뀌어야 한다. 그 밖의 변경이 보이면 `--write` 전에 멈추고 보고한다.
- [x] **Step 6(Orchestrator): 진행 기록 행 추가·stage → Tester(task 모드) → 수용 → 커밋** `feat(tool-access): pnpm·poetry·uv preset과 선택 호스트 경로 shim, 옮긴 경로 보호 추가`

**선행:** 기준 HEAD 확정(cooperative plan 커밋), 이 plan 승인.

**수용 기준:**
- AC1: 순서, 값, 전체 렌더링 충돌 없음.
- AC2: 해석, `undefined`, 두 인자 호출의 기존 키, 선택 id의 prepare·supervisor hold.
- AC3: only-script, corepack, poetry, deno, 상한, 호스트 불변, `removeScratch`.
- AC4: 옮김, 기본 동일, `domains` 렌더링.
- AC5: marker 4개를 unit에서 확인. `pyproject.toml`만 있으면 제안 없음.
- AC9: T1 시점의 사본·골든·pin 일치.
- 공통 단계 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물(grep 근거):**
- `tool-access.test.mjs`: :317-319(`REQUESTABLE_ENV_PRESETS`), :346-354(`TOOL_HOST_PATHS` deepEqual), :368-374(`resolveHostPaths` deepEqual), :639-660(FORBIDDEN), :711(marker)
- `tool-access-scratch.test.mjs`: :171-300
- `role-bridge-args.test.mjs`: :204-259
- `role-bridge-run.test.mjs`: :1205-1221(`resolveHostPaths` 결과를 prepare 인자로 단정. 자동으로 새 키를 포함), :1273-1278, :1596-1660
- `role-routing-dispatch.test.mjs`: :1490, :1637-1700, :2213-2300
- `fixtures/bridge-args-golden.json`(`bridge-args-golden.test.mjs`, `role-bridge-args.test.mjs:16`)
- `fixtures/installed-layout-golden.json`(`installed-layout-golden.test.mjs`. `rule-pins.test.mjs:133`은 제외 목록이라 영향 없음)
- `runtime-versions.test.mjs:11`
- 사본(`runtime-assets.test.mjs`)
- `MANIFEST.sha256`(`manifest.test.mjs`, `check:manifest`)

**관련 테스트와 이유:**
- `tool-access.test.mjs`·`tool-access-scratch.test.mjs`: 바뀐 모듈.
- `role-bridge-args.test.mjs`·`bridge-args-golden.test.mjs`: env·FORBIDDEN을 args로 렌더링한다.
- `role-routing-dispatch.test.mjs`: prepare preflight와 제안 경로.
- `role-bridge-run.test.mjs`: supervisor preflight·prepare 경로.
- `runtime-assets`·`manifest`·`runtime-versions`·`installed-layout-golden`: 생성물과 pin.

**Tester:** 필요하다(task 모드). 권한 경계(FORBIDDEN), 파일시스템 symlink, 공유 모듈을 바꾸므로 significant다. 위 관련 테스트와 공통 단계 검사를 실행한다. Review Focus 1–5에 해당하는 테스트가 있는지 확인하고 근거를 남긴다.

---

### M: host 측정 (Orchestrator, 커밋 없음)

**선행:** T1 수용·커밋. 측정은 T1 HEAD의 `buildToolContext`·`buildCodexArgs`·`buildClaudeArgs`·`prepareToolchainScratch`가 만든 인자·env·shim을 쓴다(spec 7.1, OJ1).
- 하네스는 저장소 밖 scratch 스크립트로 이 함수들을 직접 호출하고 prepare-dispatch gate는 거치지 않는다(이전 작업과 같음).
- 대상 스택은 `writingGates` 값과 관계없이 측정한다.

**승인 근거:** 설치·예열은 spec D-U2(사용자 결정)로 허용된다. 명령은 spec 7.2·7.3으로 고정되어 있다. 그 밖의 설치·설정 변경은 하지 않는다.

**방법:** spec 7절 그대로.
- 7.2 설치·버전 기록 1회(O4·O5 확인 포함).
- 7.3의 G2r, G1b-K, G3, G5, G7a, G7b, G9, G10, G11을 각각 (Codex, Claude) × (loopback, null)로 실행한다.
- 측정 루트는 `M=/private/tmp/arc-measure-20261208`. 호스트 무변경은 `snap` diff로 판정하며 차이가 0건이어야 한다.

**산출:** spec 개정안 v0.2(Orchestrator 작성)
- 7.5 측정 결과 표: ID, 결과, codex/claude gate, 조건 문구, 4.4 network 결과, CLI·툴체인 버전, 날짜, 무변경 차이 또는 제외 사유
- 필요하면 4.4(network 요구)·4.6(조건 문구 확정)
- 사용자 승인을 받는다. 개정은 커밋하지 않고 pending revision으로 두었다가 T2 커밋에 싣는다.
- plan 영향이 없으면 spec-only 승인으로 처리한다. 이유: T2 단계가 값을 "spec 7.5에서 그대로" 가져오도록 쓰여 있다.

**hold:**
- sandbox 실행이 호스트 캐시·설정에 쓰기에 성공한 경우(무변경 diff에 원인 미상 차이가 있는 경우)는 해당 스택을 held로 둔다. 쓰기 성공 자체가 확인되면 T2를 멈추고 사용자에게 보고한다(2.3 금지 위반 가능성).
- 측정 결과가 gate 값·조건 문구·`TOOL_ENV_PRESET_NETWORK` 밖의 코드 변경을 요구하면 T2 착수 전에 spec·plan 합본 개정 승인을 받는다. 예: only-script·Poetry host venv 실패 시 shim 제거, env 변경. 이 plan은 그런 변경을 미리 정하지 않는다.
- 설치 실패(O5)는 해당 스택만 held("toolchain not installed")로 두고 진행한다.

**진행 기록:** M 행은 T2 Tester 배정 전에 진행 기록 표에 추가하고, T2 커밋에 함께 싣는다.

---

### Task T2: 측정값·network 요구·문서 반영

**목표:** spec 4.4, 4.6(측정값·근거 주석·`env.gradle` 문구), 4.7 network 상향, 11절 문서. AC6, AC7, AC8(spec 기록 확인), AC9, AC10. (r2) spec v0.2 4.3 D-U7 bin 배포판 zip shim.

**입력:** 사용자 승인된 spec v0.2의 7.5 표(brief에 경로·버전·SHA-256 인용). Implementer는 값을 추정하지 않는다. 7.5에 없는 값이 필요하면 멈추고 보고한다.

**Files:**
- Modify: `lib/runtime/tool-access.mjs`
  - Codex adapter gates(:226-249), Claude adapter gates(:262-287)
  - `toolchainConditions`(:213-221). 플랫폼마다 문구가 다르면 해당 adapter `conditions`에서 덮어쓴다(P-J10).
  - `TOOL_ENV_PRESET_NETWORK`(:74)
- Modify (r2): `lib/runtime/tool-access.mjs` `mirrorWrapperDists`(bin 배치에서 `<name>.zip` symlink), Test: `tests/node/tool-access-scratch.test.mjs`
- Modify: `shared/skill/references/coordination-common.md`("Bridge tool access", :203 preset 목록, 실행 조건 예시. :207 host 전용 목록은 그대로)
- Modify: `docs/harness-operation-ko.md`, `docs/harness-operation.md`(`envPresets` 표, 스택별 gate·조건 요지, 선택 호스트 경로, 지적 3, host 전용 테스트)
- Test: `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`
- Generated/pin: 사본, `MANIFEST.sha256`, `runtime-versions.test.mjs:11`, `installed-layout-golden.json`, `bridge-args-golden.json`(diff가 있을 때만)

**Interfaces:**
- Consumes: T1의 preset·marker·`writingGates` 키, spec 7.5
- Produces: 최종 `TOOL_ACCESS_GATES`·`TOOL_ACCESS_CONDITIONS`·`TOOL_ENV_PRESET_NETWORK`

- [x] **Step 0 (r2): bin 배포판 zip shim (spec 4.3 D-U7, TDD)**
  - RED(`tool-access-scratch.test.mjs`): bin 배치 fixture(`apache-maven-<v>-bin/<hash>/apache-maven-<v>/bin/mvn`과 `apache-maven-<v>-bin.zip` 일반 파일)에서 scratch에 `<hash>/<name>.zip` symlink가 호스트 realpath를 가리키고 `created`에 들어간다. zip이 symlink·디렉터리이거나 이름이 다르면 만들지 않는다. 상한 64를 함께 센다. 호스트 digest가 전후 같다.
  - GREEN: `mirrorWrapperDists`의 bin 분기에서 배포판 symlink를 만든 뒤 `<name>.zip`을 검사해 symlink를 더한다. 내용을 읽지 않는다.
  - Run: `node --test tests/node/tool-access-scratch.test.mjs` → PASS
- [x] **Step 1: 실패하는 테스트 작성**(`tool-access.test.mjs`)
  - `measuredToolchains` 표를 플랫폼별 행으로 바꾼다(P-J8). 형식은 `{id, codex:{gate, cli, date, measurement, condition}, claude:{…}}`이다.
    - 기존 행: gradle·cargo·bundler는 현재 값 그대로(`Codex 0.174.0`/`Claude 2.1.337`, `2026-12-08`).
    - 새 측정 행: maven(G2r), go(G3), dotnet(G5), deno(G7a/G7b), pnpm(G9), poetry(G10), uv(G11). 값은 7.5 그대로.
  - `measured toolchain gates have no unmeasured for codex and claude`(기존 :444, 새 표 사용): 10개 키 × codex·claude가 `pass|conditional|held` 중 하나. grok `unmeasured`, gemini `held`(AC6).
  - `measured toolchain gates match measurement record`(기존 :456): 플랫폼별 gate·조건 문구가 같다.
  - `toolchain gate comments cite version date and measurement`(기존 :467): 플랫폼별 `// ${cli}, ${date}, ${measurement}` 주석이 해당 키 바로 위에 있다. 조건이 `toolchain not installed`이면 그 위 줄이 `// toolchain not installed`다.
  - `gradle condition reflects G1b-K`: `TOOL_ACCESS_CONDITIONS['env.gradle'].codex`와 `.claude`에 7.5 결과 문구가 있다(성공 시 `Kotlin JVM plugin builds measured, G1b-K`, 실패 시 `Kotlin Gradle plugin builds fail, G1b-K`). `Kotlin builds unmeasured`는 없다. gate는 `conditional`.
  - `new preset gates start unmeasured`(T1 테스트)는 위 표가 대신하므로 삭제한다.
  - `TOOL_ENV_PRESET_NETWORK`(기존 :341) `deepStrictEqual`을 7.5의 4.4 결과로 바꾼다(AC7). gradle은 `loopback`을 유지한다.

  `role-routing-dispatch.test.mjs`(실제 gate, 주입 없음)
  - `prepare-dispatch suggests new presets from lock markers`: worktree에 `pnpm-lock.yaml`, `poetry.lock`, `uv.lock`, codex `arc_tester`, 명시 `toolAccess{network:null, envPresets:[]}`.
    - pass·conditional인 preset은 `missingEnvPresets`에, held인 preset은 `unavailable:[{envPreset, gate:'held'}]`에 들어간다(7.5 값으로 기대 계산).
    - 4.4에서 network가 필요한 preset이 `missingEnvPresets`에 있으면 `toolAccess.network === 'loopback'`, 없으면 `null`.
    - 셋 다 held이면 기대값은 `toolAccess:null`이다(구현이 아니라 기대식만 분기).

- [x] **Step 2: 실패 확인**
  - Run: `node --test tests/node/tool-access.test.mjs tests/node/role-routing-dispatch.test.mjs`
  - Expected: 새 측정 행·network·제안 테스트 FAIL.
- [x] **Step 3: 구현**
  - 7.5 값으로 Codex·Claude gate와 근거 주석을 기존 형식으로 쓴다. 예: `// Codex <버전>, <날짜>, G2r`. held + 설치 실패이면 위에 `// toolchain not installed` 줄을 둔다.
  - 조건 문구: 성공은 spec 4.6(또는 v0.2에서 확정한 문구), held는 "toolchain not installed" 또는 "not verified: <원인 요지>".
  - `TOOL_ENV_PRESET_NETWORK`에 4.4 결과를 반영한다.
- [x] **Step 4: 통과 확인**: Step 2 명령 → PASS.
- [x] **Step 5: 문서 수정**(spec 11절)
  - gate 값·조건 요지는 코드의 `TOOL_ACCESS_GATES`·`TOOL_ACCESS_CONDITIONS`와 일치시킨다.
  - held·미측정 항목은 "held(측정 결과)" 또는 "host 전용"으로 쓴다. "동작한다"·"works"는 쓰지 않는다.
  - `tests/node/fixtures/rule-pins.json`에 고정된 coordination-common 문장과 앵커 `coordination-bridge-tool-access`는 바꾸지 않는다.
  - Linux 기본 경로는 "measured on macOS only"로 쓴다.
- [x] **Step 6: 생성물·pin 갱신**(공통 단계. bridge 골든 `--diff`가 비어 있으면 `--write`를 건너뛰고 그 사실을 보고한다)
- [x] **Step 7: 문서 검사**
  - `npm run check:role-policy`
  - `node --test tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs` → PASS
- [x] **Step M2 (r2, Orchestrator, host, 커밋 없음):** Step 0–6 뒤, Tester 배정 전에 작업 트리 코드로 G2r-bin을 (Codex, Claude) × loopback으로 다시 측정한다(`/private/tmp/arc-measure-20261208`, 7.1 무변경 판정). 둘 다 통과하면 `env.maven` 문구는 기준 문구 그대로다. 실패하면 Implementer에게 "; bin-type mvnw unsupported (use mvn or only-script mvnw)"를 붙이게 하고(spec 4.6 v0.2) 결과를 진행 기록에 남긴다.
- [ ] **Step 8(Orchestrator): 진행 기록(M·T2 행, T1 Tester·커밋 기록) 추가·stage, spec v0.2 pending revision stage → Tester(task 모드) → 수용 → 커밋** `feat(tool-access): 새 스택 gate 측정값 반영과 문서화`

**선행:** M 완료, spec v0.2 사용자 승인. M hold에 해당하면 합본 개정 승인까지 필요하다.

**수용 기준:**
- AC6: gate 값·주석, `env.gradle` 문구, Grok·Gemini 값.
- AC7: network.
- AC8: 커밋에 실리는 spec v0.2에 7.5가 있다.
- AC9: 사본·골든·pin.
- (r2) spec 4.3 D-U7: bin 배포판 zip shim 테스트, M2 재측정 결과.
- AC10: 문서 반영, held·미측정을 "동작한다"로 쓰지 않음.
- AC5: 실제 gate 기준 routing 제안.
- 공통 단계와 문서 검사가 통과한다.

**이 변경에 걸리는 기존 테스트·생성물(grep 근거):**
- `tool-access.test.mjs`: :341(network), :420-478(gate 표·주석)
- `role-routing-dispatch.test.mjs`: :2213-2300(제안), :1490(gate 주입 방식)
- `coordination-common.md`를 읽는 `instruction-language`·`rule-pins`·`composite-instructions` 테스트
- `installed-layout-golden.json`(설치 skill에 references와 runtime이 포함됨)
- `runtime-versions.test.mjs:11`, 사본, `MANIFEST.sha256`

**관련 테스트와 이유:**
- `tool-access.test.mjs`: 바뀐 값.
- `role-routing-dispatch.test.mjs`: gate·network가 prepare 판정과 제안을 바꾼다.
- `role-bridge-args.test.mjs`·`bridge-args-golden.test.mjs`: conditions·env를 소비한다(값만 바뀌므로 회귀 확인용).
- 문서 테스트 3개와 `check:role-policy`: 바뀐 문서를 데이터로 읽는다.
- `runtime-assets`·`manifest`·`runtime-versions`·`installed-layout-golden`.

**Tester:** 필요하다(task 모드). 권한 gate 값과 테스트가 데이터로 읽는 문서를 바꾼다.
- 위 관련 테스트와 공통 단계·문서 검사를 실행한다.
- 코드와 문서의 gate 값이 일치하는지, held·미측정 항목에 "동작한다"·"works"가 없는지 확인한다.

---

### Task F1: 최종 리뷰 follow-up (BF1, BF2; spec v0.3)

final Reviewer follow-up task다(`followUp: {findingIds: [BF1, BF2]}`, `requiredChecks: []`). T1·T2 커밋 뒤 등록한다. 수용 조건은 같은 fingerprint의 final Reviewer 재검사로 finding이 닫히는 것이다.

**Files:**
- Modify: `lib/runtime/tool-access.mjs` `resolveForbidden`(옮긴 홈 경로: 절대 경로 `path.resolve` 정규화), Generated `shared/skill/runtime/tool-access.mjs`
- Modify: `tests/node/tool-access.test.mjs`(:825 단언을 "정규화한 경로로 추가"로, AC12)
- Modify: `docs/harness-operation.md`, `docs/harness-operation-ko.md` C2 행(AC13)
- Pin: `tests/node/runtime-versions.test.mjs` baselineHash, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`, `tests/node/fixtures/instruction-contracts.json`(protected에 해당 파일이 있으면), `tests/node/fixtures/bridge-args-golden.json`(F1 때문에 diff가 생길 때만)

- [x] **Step F1-1: RED** AC12: `/opt/gradle/`, `/g/../c`, `/opt/cargo/` 값에서 정규화 경로 아래 항목이 있고, 상대 경로는 없고, `~/.gradle/` 같은 기본값+`/`는 중복을 만들지 않는다.
- [x] **Step F1-2: GREEN** 정규화 구현. 기본 호스트 출력 불변(bridge-args 골든 `--diff`에 기존 scouter 2건 외 차이 없음).
- [x] **Step F1-3: 문서** C2 행 수정(AC13).
- [x] **Step F1-4: 공통 마무리** 생성물·pin, 관련 테스트(`tool-access`, `role-bridge-args`, `bridge-args-golden`, `role-routing-dispatch`), 문서 검사.
- [ ] **Step F1-5: (Orchestrator)** resolution 기록 → final Reviewer 재검사 → 수용 → follow-up 커밋.

## 최종 검증 (모든 task 수용·커밋 뒤)

**1. final-mode Tester(새로 1회 배정, 실행 대상 worktree의 고정 HEAD)**
- 계약 테스트: `runtime-assets.test.mjs`, `manifest.test.mjs`, `runtime-versions.test.mjs`, `installed-layout-golden.test.mjs`, `bridge-args-golden.test.mjs`, `rule-pins.test.mjs`, `instruction-language.test.mjs`, `test-scope-contract.test.mjs`. 저장소 전체 contract test 목록은 Orchestrator가 brief에서 확정한다.
- 검사 스크립트: `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`
- 합친 관련 테스트(출처 task)
  - `tool-access.test.mjs`(T1, T2)
  - `tool-access-scratch.test.mjs`(T1)
  - `role-bridge-args.test.mjs`(T1, T2)
  - `role-routing-dispatch.test.mjs`(T1, T2)
  - `role-bridge-run.test.mjs`(T1)
  - `composite-instructions.test.mjs`(T2)
  - 위 계약 테스트(T1, T2)
- 다시 바뀐 파일(T1·T2가 겹침. Orchestrator가 `git diff --name-only <T1 commit> HEAD`로 확인): `lib/runtime/tool-access.mjs`, `shared/skill/runtime/tool-access.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/bridge-args-golden.json`(T2 diff가 있을 때), `MANIFEST.sha256`
- trigger 잠정 판단과 대체 검사
  - (1) 공유 모듈: 해당한다. `tool-access.mjs`는 role-routing·role-supervisor·role-bridge-args·native-host-service가 import하고 사본으로 배포된다. 대체 검사: 정적 import를 따라 역의존 테스트(`role-bridge-run`, `role-routing-*`, `native-host-service` 관련 테스트)를 실행한다.
  - (2) 통합 변경: 해당하지 않는다(잠정). 기준 HEAD 위에서 merge·rebase를 계획하지 않았다. Orchestrator가 이력으로 확인한다.
  - (3) 의존성·빌드·테스트 설정: 해당하지 않는다. `package.json`·lockfile·`run-suites.mjs`는 바뀌지 않는다.
  - (4) 공개 인터페이스: 해당한다.
    - `resolveHostPaths`에 선택 인자가 생기고 반환 키가 늘어난다.
    - `OPTIONAL_SHIM_HOST_PATH_IDS` export가 추가된다.
    - `envPresets` 허용값이 늘어난다.
    - 대체 검사: 저장소 안의 `resolveHostPaths`·`resolveForbidden`·`REQUESTABLE_ENV_PRESETS` 호출자를 검색하고 그 테스트를 실행한다. 저장소 밖 소비자는 검증하지 않음을 보고한다.
- 최종 동작 검사
  - M 결과를 재사용한다. 근거: T2는 shim·env·FORBIDDEN을 바꾸지 않고 gate 값·network 상수·문서만 바꾼다.
  - M hold로 plan이 개정되어 T2가 shim·env를 바꿨다면, Orchestrator가 host에서 해당 G 측정을 최종 HEAD 함수로 다시 실행한다(`codex sandbox`·`claude -p`, 가정: 측정 도구와 설치 상태가 M과 같음).
- AC11 전체 node 테스트 `npm test`
  - 승인된 spec AC11과 Orchestrator brief에 따른 항목이다.
  - Orchestrator가 이것을 사용자의 명시 요청으로 보지 않으면, final-mode Tester 배정 전에 사용자에게 전체 회귀 여부를 묻는다.
  - sandbox 전용 실패는 이전 작업처럼 host 재실행과 base 비교로 분류한다.
- 새 실패는 Implementer → final-mode Tester 재검사로 처리한다.

**2. 최종 Reviewer(1회)**
- final-mode Tester 작업이 끝난 뒤 `base..HEAD` 전체를 검토한다. 끝났다는 것은 보고 전달, 새 실패 해결, 후보 처리, 승인된 전체 회귀 완료를 뜻한다.
- 중점
  - Review Focus 5개
  - spec 2.3 금지(호스트 쓰기 가능화, 새 reason code, 미측정 "동작한다", 자격 증명 접근, 사용자 설정 읽기)
  - 코드·문서·spec 7.5 gate 값 일치
  - FORBIDDEN 중복 제거로 기본 호스트 출력이 바뀌지 않았는지(O9 diff 근거)
- Reviewer 지적은 Implementer → Reviewer 재검사로 처리한다. 수정은 재검사가 끝날 때까지 커밋하지 않고, 이후 집중 후속 커밋 1개로 만든다. 그 커밋에 남은 plan-level 진행 기록을 싣는다.

## 의존성·준비 기록 (승인 후 Orchestrator가 확정)

| task | 선행 | 공유 계약·자원 | 준비 조건 |
|---|---|---|---|
| T1 | 기준 HEAD 확정, plan 승인 | `tool-access.mjs`, 사본, MANIFEST, 골든, pin, spec·plan(`task.paths`) | 시작 시 ready |
| M | T1 수용·커밋 | T1 HEAD 함수, 호스트 캐시 | T1 커밋 검증 후 |
| T2 | M, spec v0.2 승인(필요하면 합본 개정 승인) | T1과 같은 파일, docs 3개 | spec v0.2가 pending 상태로 준비된 뒤 |

동시 실행은 없다. 모든 task가 같은 파일·생성물·`task.paths`를 공유한다.

## spec ↔ plan 추적

| spec 항목 | task·검증 |
|---|---|
| 4.1 preset / AC1 | T1 |
| 4.2 호스트 경로·선택 id / AC2 | T1 |
| 4.3 shim / AC3 | T1 |
| 4.4 network / AC7 | M → T2 |
| 4.5 FORBIDDEN / AC4 | T1 |
| 4.6 gate 초기 키 | T1 |
| 4.6 측정값·문구 / AC6 | M → T2 |
| 4.7 marker / AC5 | T1(unit, pyproject), T2(routing 실제 gate·network 상향) |
| 4.8 바꾸지 않는 계약 | Global Constraints, 최종 Reviewer |
| 5절 스택 표 | T1, M, T2 |
| 6절 파일별 변경 | "파일 및 계약 변경 표기" 표 |
| 7절 측정 / AC8 | M → spec v0.2 → T2 커밋 |
| 9절 R1–R7 | R1 T1(realpath·정규식·상한 테스트), R2·R4·R6 M, R3 T1 env, R5 M(D-U2), R7 T2 문구 |
| 10절 테스트 전략 | T1·T2 Step 1 |
| 11절 문서 / AC10 | T2 |
| AC9 사본·골든 | T1·T2 공통 단계 |
| AC11 전체 테스트 | 최종 검증 |
| O4–O8 | M. O9는 T1(·T2) 공통 단계 3 |

## 진행 기록

| task | 상태 | Implementer | Tester | 커밋 | 비고 |
|---|---|---|---|---|---|
| T1 | 구현 완료, Tester 대기 | codex bridge dispatch 955c4ff2 (workflow bridge-tester-cov; 1회차 Codex usage limit로 중단, resume 3회): RED 28 실패 → GREEN 528/531(ps 3 skip), host 531/531. assets 40, manifest 317, 공통 6단계 107/107, protected 28/28 | | | O9: bridge-args-golden --diff의 claude/arc_scouter/{new,resume} 차이는 기준 HEAD 62525990에도 있는 기존 차이(테스트 3/3 통과)라 --write 안 함. Tester 286bb9b6 지적(낮음): corepack 거부 fixture 3개의 호스트 불변 단언 추가(scratch 32/32) |
| T1 | 커밋 | (위 행) | dispatch 286bb9b6: 528/531(ps 3 skip), 130/130, 지적 1건(낮음) → 979473e0 재검증: 528/531, 130/130, 지적 해소 | a65a2b0a (CLI) | |
| M | 완료 | Orchestrator host 측정(/private/tmp/arc-measure-20261208): 56회, 호스트 변경 0건. loopback: G2r(mvn, only-script), G1b-K, G3, G5, G7a/b, G9, G10(기본·in-project), G11(기본·--no-sync) Codex·Claude 통과. G2r-bin 실패(zip 미연결) | | | spec v0.2 7.5, D-U7(bin zip shim)로 plan r2 |
| T2 | 구현 완료, Tester 대기 | codex bridge dispatch db4b28d4: scratch 31→34/34, tool-access·routing 306→315/315, 문서 검사 74/74, role-policy 52, 생성물 155/155, protected 28/28. host 관련 400/400 | | | M2: G2r-bin Codex·Claude loopback 통과(호스트 변경 0) → env.maven 기준 문구 유지 |
| T2 | 커밋 | (위 행) | dispatch 46c2d5c6: 관련·생성물 검사 통과 | ae15b326 (CLI) | |
| 최종 검증 | final Reviewer unmet | final Tester 457cbc3c: contract 338, 관련 531(3 skip), UNDICI-EHPA 15건 sandbox 전용. host npm 4549(PTY 기존 3건 실패), integration 60/60 | | | final-review-1 unmet: BF1(C2 행), BF2(비정규 절대 경로 보호 누락) → spec v0.3·plan r3, follow-up F1 |
| F1 | 구현 완료, Reviewer 재검사 대기 | codex bridge dispatch 562c71f1: RED 1 실패 → GREEN resolveForbidden 4/4, 관련 401/401, 생성물·pin 201/201, protected 28/28 | (requiredChecks 없음) | | BF1·BF2 수정. bridge-args 골든 diff는 기존 scouter 2건뿐 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P-J1 | top-level은 T1(측정값 제외 코드 전부) → M(커밋 없음) → T2(측정값·문서·생성물) | 사용자의 속도 선호와 brief. 측정이 T1 함수에 의존하고, T2는 측정 결과에 의존한다. 코드가 한 파일이라 T1을 나누면 같은 파일 순차 task만 늘어난다 |
| P-J2 | "기존 두 인자 호출 결과 불변"은 기존 4키 값 불변으로 해석한다. 기존 deepEqual 테스트에는 새 키를 추가한다 | `resolveHostPaths`는 `TOOL_HOST_PATHS` 전체를 map하므로 새 키가 생기는 것은 spec 4.2 표의 결과다 |
| P-J3 | 선택 id는 문자열·절대·정규화·허용 문자(규칙 1–2)를 lstat보다 먼저 검사해서 위반이면 hold한다 | 상대 경로에 대한 lstat 결과는 프로세스 cwd에 따라 달라진다. 더 엄격한 쪽을 택했다. 필수 id 규칙과도 같다 |
| P-J4 | `resolveForbidden`은 옮긴 `gradle`·`cargo` 값이 절대·정규화 경로일 때만 지적 3 항목을 더한다 | spec 4.5의 "해석된" 경로. 무효 값은 preset 사용 시 preflight가 hold한다 |
| P-J5 | 64개 상한은 preset당 symlink 수다. maven은 bin과 only-script가 카운터 하나를 공유한다 | spec 4.3 "preset마다 64개" |
| P-J6 | `lastKnownGood.json`은 lstat 파일 확인 → size 확인 → 읽은 바이트 길이 재확인 → `wx`·0600으로 쓴다. 상한 카운트에는 넣지 않는다 | stat과 read 사이의 변경을 막는다. 고정 파일 1개다 |
| P-J7 | T1의 unmeasured preset 관련 prepare·supervisor·제안 테스트는 `policy.toolAccessGates` 주입으로 gate와 분리한다 | T1 시점 gate가 `unmeasured`라 preflight 경로에 닿지 않는다. 기존 테스트(:1490, :1273)가 이미 주입을 쓴다 |
| P-J8 | gate 측정 표 테스트를 플랫폼별 CLI·날짜·측정 ID를 담는 행으로 바꾼다 | 기존 테스트가 `Codex 0.174.0`/`Claude 2.1.337`을 하드코딩한다. 새 측정은 버전이 다를 수 있다 |
| P-J9 | 진행 기록 행은 Tester 전에 stage한다. Tester·커밋 정보는 다음 커밋에 싣고, 진행 기록만 담은 `docs(plan)` 커밋은 없다 | brief 제약, planning-common "plan updates during execution" |
| P-J10 | Codex·Claude 결과가 다르면 공통 `toolchainConditions` 대신 adapter별 `conditions`에서 덮어쓴다 | 현재 두 adapter가 같은 객체를 펼쳐 쓴다 |
| P-J11 | `OPTIONAL_SHIM_HOST_PATH_IDS`는 export한다 | spec 4.2가 이름을 정했고, 테스트가 값을 고정한다 |
