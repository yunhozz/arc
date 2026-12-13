# bridge Implementer·Tester 기본 toolAccess: loopback과 툴체인 preset 자동 포함 (short design)

- 저장소: `/Users/yunho/Desktop/project/arc`, master `727b2353` (v0.7.7)
- 난이도: **Planned**. 이 short design 다음에 plan을 쓰고 plan 승인을 받습니다. 설계는 plan과 함께 커밋합니다.
- 확정된 사용자 결정: A + C(dotnet 제외). 그 밖의 범위는 그대로 둡니다.
- 설계 승인: 2026-12-13 사용자 승인.

## 1. 배경

bridge Implementer는 TDD 중에 테스트를 돌리면 샌드박스 권한 때문에 실패합니다. 기존 bridge Implementer lease 278건 중 277건이 `toolAccess: null`이었습니다. Orchestrator가 `toolAccessSuggestion`을 사실상 쓰지 않았다는 뜻입니다.

2026-12-13 실측 결과(이 저장소 밖 scratch 프로젝트, 실제 bridge Implementer(codex) dispatch):

| 툴체인 | 접근 없음 / loopback만 | loopback + preset |
|---|---|---|
| Gradle | 실패 | 통과 |
| Maven | 실패 | 통과 |
| pnpm | 실패 | 통과 |
| Poetry | 실패 | 통과 |
| npm, Go, Cargo, Bundler, Deno, uv | 통과 | 통과 |
| dotnet | 접근 없음은 실패, loopback만은 통과 | 실패 (Codex가 `api.nuget.org` 접속 차단으로 명령을 종료) |

추가 측정: Gradle은 `gradle` preset + `network: null`에서 `FileLockContentionHandler` 생성 중 `SocketException`으로 실패합니다. Node 테스트의 `127.0.0.1` listen은 Implementer(`toolAccess: null`)에서 EPERM으로 실패했고, 같은 날 Tester 기본 loopback에서는 통과했습니다.

현재 코드:

- 기본값은 bridge Tester에게만 적용됩니다(`lib/runtime/tool-access.mjs:15-23`, `lib/runtime/role-routing.mjs:511-530`).
- toolchain marker 탐색은 lease를 만든 뒤 제안을 계산할 때만 합니다(`role-routing.mjs:652-658`).

## 2. 목표와 비범위

목표:

- G1 (A): bridge `arc_implementer`도 assignment에 `toolAccess`가 없으면 Tester와 같은 기본 loopback을 받습니다.
  - 결과는 `toolAccessDefault`에 보고합니다.
  - 적용할 수 없으면 hold 없이 진행하고 `applied:false`와 reason을 보고합니다.
  - 명시 `toolAccess`는 기본값을 대체합니다.
- G2 (C): bridge `arc_implementer`와 `arc_tester`의 기본값 = loopback + marker로 찾은 preset 중 게이트가 `pass`/`conditional`이고 preflight를 통과한 것.
  - `dotnet`은 자동 포함하지 않습니다.
  - `dotnet` 명시 요청은 기존대로 가능합니다.

비범위(변경 없음):

- `domains`, `full`, `services`는 계속 Tester 전용입니다.
- `roleAccess`(`tool-access.mjs:419-422`)는 바뀌지 않습니다.
- native route에는 기본값이 없습니다.
- 다른 역할에는 기본값이 없습니다.
- 게이트 값과 조건 문구는 바뀌지 않습니다.
- dotnet preset 결함 조사·수정은 하지 않습니다(§11 후속 과제).
- `toolAccessSuggestion`의 자동 적용은 하지 않습니다.

## 3. 기본값 계산 규칙

대상: route가 `bridge`이고 role이 `arc_implementer` 또는 `arc_tester`이며 assignment에 `toolAccess`가 없을 때.

1. **marker 탐색 시점** (J1)
   - `prepareRoleDispatch`의 routing lock 전에, 이미 구한 `target`(`role-routing.mjs:477`)으로 `findToolchainMarkers({root: target.realpath, cwd: context.cwd, io: fs})`(`:444-455`)를 **한 번만** 호출합니다.
   - 결과는 기본값 계산과 제안 계산(`:652-658`)이 같이 씁니다. 제안 블록은 다시 읽지 않습니다. `:653`의 중복 `resolveWorktree` 호출도 없앱니다.
   - `target`이 없거나 읽기에 실패해 결과가 `null`이면 preset 후보는 비고 기본값은 loopback만 남습니다. 제안 필드도 붙지 않습니다(현재와 같음).
   - 탐색 범위는 기존 그대로입니다. worktree 루트와 cwd에서 한 단계만 보고, 이름만 일치시킵니다.
2. **기준 부여**: `DEFAULT_TOOL_ACCESS` = `{network:"loopback", domains:[], unixSockets:[], paths:[], services:[], envPresets:[]}`.
   - 지금의 `DEFAULT_TESTER_ACCESS`와 값이 같고 이름만 바꿉니다(J7).
   - `toolAccessReasons` 또는 `toolAccessPreflight`가 실패하면 `toolAccessDefault = {applied:false, reason}`, lease `toolAccess`는 `null`이고 dispatch는 그대로 진행합니다(현재 Tester와 같음).
   - 이 경우 preset도 붙이지 않습니다.
3. **preset 후보**
   - marker에서 나온 preset을 중복 없이 정렬합니다.
   - `DEFAULT_EXCLUDED_ENV_PRESETS`(= `['dotnet']`, 새 상수, J4)에 있는 것은 뺍니다.
   - 대상 플랫폼 게이트(`gateFor`, 정책의 `toolAccessGates` override 포함)가 `pass`/`conditional`인 것만 남깁니다.
   - `held`/`unmeasured`인 preset은 빠지고 기존 제안의 `unavailable`에 보고됩니다(J2).
4. **preset별 preflight** (J3)
   - 후보마다 `{...DEFAULT_TOOL_ACCESS, envPresets:[p]}`로 `toolAccessReasons`와 `toolAccessPreflight`를 돌립니다. 여기에는 `hostPathPreflight`의 shim host path 검사(`tool-access.mjs:533-566`)가 들어 있습니다.
   - 실패한 preset만 빼고 loopback과 나머지 preset은 유지합니다.
   - 예: `~/.gradle`이 없으면 필수 shim ID 검사(`:82`, `:536-538`)에서 걸려 `gradle`만 빠집니다.
5. **결합 확인**
   - 남은 preset이 있으면 `{...DEFAULT_TOOL_ACCESS, envPresets: included}`로 `toolAccessReasons`와 preflight를 한 번 더 돌립니다.
   - 이 결합 확인이 실패하면 방어적으로 2의 loopback만 씁니다. 현재 preflight 항목이 preset마다 독립적이어서 실제로는 생기지 않을 경우입니다.
6. **결과**
   - `granted`를 lease에 저장합니다. 저장식 `toolAccess:(toolAccess??granted)??null`(`:629`)은 그대로 둡니다.
   - `result.toolAccess = {conditions}`로 결합 부여의 조건을 냅니다.
   - `toolAccessDefault = {applied:true, access: granted}`입니다.
7. **여러 marker**: 모든 후보를 합칩니다.
   - network는 항상 `loopback`이므로 `TOOL_ENV_PRESET_NETWORK`(`:84`)는 따로 올릴 필요가 없습니다.
   - dotnet을 뺀 preset들 사이에 env 키 중복은 없습니다(`:34-71`). 중복이 생기면 `renderEnv`가 throw하므로 테스트로 고정합니다(T5).
8. **명시 요청**: assignment에 `toolAccess`가 있으면 role이 `arc_implementer`든 `arc_tester`든 `toolAccessDefault = {applied:false, reason:'explicit_request'}`입니다(`:499`를 Implementer로 확장).
   - `network: null` 요청도 기본값과 marker preset을 모두 대체합니다.
9. **native와 다른 역할**: native Implementer와 native Tester는 `{applied:false, reason:'route_native'}`입니다(J6). 다른 역할에는 필드가 없습니다.

## 4. 출력 보고 (`toolAccessDefault`, `toolAccessSuggestion`)

- `toolAccessDefault`의 모양은 기존과 같습니다: `{applied:true, access}` 또는 `{applied:false, reason}`.
  - `access.envPresets`를 보면 어떤 preset이 들어갔는지 알 수 있습니다. 새 필드는 없습니다(J5).
- 빠진 preset의 사유는 기존 `toolAccessSuggestion`이 보여 줍니다. 제안 계산의 `baseAccess`는 lease `toolAccess`, 즉 기본값을 적용한 결과입니다(`:635`, 현재 구조 유지).
  - `dotnet`(자동 포함 제외) 또는 preflight에서 빠진 preset → `missingEnvPresets`에 들어가고, `toolAccess`는 기본값에 그 preset을 더한 값입니다.
  - 게이트가 `held`/`unmeasured`인 preset → `unavailable: [{envPreset, gate}]`.
  - marker preset이 모두 기본값에 들어가면 제안 필드가 없습니다(`suggestToolAccess`의 `:404`).
- 한계: preflight에서 빠진 preset의 구체적 reason은 출력에 없습니다.
  - 제안의 `toolAccess`를 명시 요청하면 `permission_scope_unverified`로 hold되고 그때 reason이 보입니다.
  - 이유를 출력에 바로 넣으려면 필드를 추가해야 하고, 그러면 A2(Architectural)가 됩니다. 이 설계는 넣지 않는 쪽입니다.

## 5. 실행 조건 전달과 brief 규칙

- 결합 부여의 `effectiveGrants` mechanism에 `env.<preset>`이 들어가므로, `toolAccessReasons`가 기존 `toolchainConditions`(`tool-access.mjs:254-264`) 문구를 그대로 `toolAccess.conditions`에 넣습니다.
  - 예: `--offline`, `-o`, `--cached-only`, 호스트 캐시 사전 준비.
  - Codex에서는 `codexProfile` 조건도 같이 붙습니다.
  - 새 코드는 필요 없습니다.
- 정책에 추가할 규칙(§7 전문):
  - Implementer와 Tester brief는 부여된 `toolAccess.conditions`의 모든 항목을 그대로 담습니다. 기본값으로 받은 부여도 마찬가지입니다.
  - `toolAccessDefault.applied:false`이면 Implementer brief에도 loopback을 쓸 수 없다는 것과 그 reason을 적습니다. Implementer는 loopback bind·connect 실패를 environment constraint로 보고합니다.
  - Implementer도 loopback으로는 자기가 맡은 명령이 띄운 서버에만 연결합니다.
  - 호스트 캐시가 준비되지 않아 생긴 실패는 "environment constraint (host only)"로 보고합니다. 의존성 설치는 원래 호스트 전용입니다(`coordination-common.md:220`).

## 6. 보안 판단

- 넓어지는 것:
  - (a) Implementer가 기본으로 host loopback 전체에 bind·connect할 수 있습니다. 인증 없는 로컬 DB, 다른 dispatch의 CDP 포트(R-1) 등에 닿을 수 있습니다. Tester는 이미 그렇습니다.
  - (b) 저장소의 marker 파일이 고정된 preset 목록 안에서 기본 env와 scratch shim(호스트 캐시를 가리키는 symlink, 읽기 재사용)을 고릅니다.
- 넓어지지 않는 것:
  - 외부 네트워크(`domains`/`full`), 등록 path·socket, service.
  - scratch 밖 쓰기 허용.
  - `FORBIDDEN` 목록.
  - 게이트. 게이트가 `pass`/`conditional`이 아니면 들어가지 않습니다.
  - shim host path 보호 검사(`hostPathPreflight`의 CLI home·보호 경로 겹침 거부).
- 홈 읽기는 지금도 `domains` 모드가 아니면 막혀 있지 않습니다(`FORBIDDEN.readWhenExternal`, `:109`). 그래서 (b)가 늘리는 읽기 노출은 작습니다. 주된 차이는 "저장소 내용이 env를 고른다"는 점이고, 이것이 D-U3 판단을 기본값 경로에서 뒤집는 부분입니다.

## 7. 정책 개정안 (`shared/skill/references/coordination-common.md`)

**:214의 RP-761 문장을 다음 전문으로 교체합니다**(같은 문단의 나머지 문장은 그대로):

> `prepare-dispatch` grants a bridge `arc_implementer` or `arc_tester` dispatch whose assignment has no `toolAccess` a default access: the loopback access `{"network": "loopback", "domains": [], "unixSockets": [], "paths": [], "services": [], "envPresets": []}` plus each toolchain preset whose marker it finds in the worktree root or the current directory, whose platform gate is `pass` or `conditional` and whose preflight succeeds, except `dotnet`. It reports the granted access in `toolAccessDefault`, and a marker preset left out of the default remains in `toolAccessSuggestion`; when the loopback access itself cannot apply, the dispatch proceeds without a default. NEVER enable any other additional access by default for Implementer or Tester, and NEVER enable additional access by default for a native route or another role. An explicit `toolAccess`, including one whose `network` is `null`, replaces the default. When `toolAccessDefault.applied` is `false`, the Implementer or Tester brief states that loopback is unavailable with its reason, and the role reports a failure to bind or connect to loopback as an environment constraint. Implementer and Tester connect over loopback only to servers that their assigned commands start.

**:216의 문장 두 개를 교체합니다**:

- "An explicit request replaces the Tester default." → "An explicit request replaces the default."
- "Follow the execution conditions in the granted `toolAccess.conditions`, including flags such as `--offline`, `-o`, `--no-restore` or `--cached-only` when applicable." → "The Implementer or Tester brief carries every entry of the granted `toolAccess.conditions`, including entries from a default grant; follow these execution conditions, including flags such as `--offline`, `-o`, `--no-restore` or `--cached-only` when applicable."

`tests/node/fixtures/rule-pins.json` RP-761(`:10986`)의 `text`도 위 전문으로 바꾸고, `origin`에 이번 plan 참조를 더합니다.

## 8. 선례와의 관계

- `2026-12-07-bridge-toolchain-access-design.md` D-U3(`:486`)와 §4.7(`:226-227`, "제안은 lease에 영향 없음", "`toolAccessDefault` 의미 불변")
  - 기본값 경로에서는 marker가 lease 부여에 영향을 줍니다. `toolAccessDefault`는 Implementer에도 적용되고 `access`에 preset이 들어갈 수 있습니다.
  - 제안 자체는 계속 자동 적용하지 않습니다.
- `2026-12-06-final-followup-loopback-design.md`의 "Tester 외 기본값 금지": Implementer로 넓히고 preset을 허용하는 쪽으로 바뀝니다.
- 두 선례 문서는 기록이므로 수정하지 않습니다. 대체 관계는 이 설계 문서에만 적습니다.

## 9. 파일별 변경

| 파일 | 변경 여부 | 내용 / 이유 |
|---|---|---|
| `lib/runtime/tool-access.mjs` | 변경 | `DEFAULT_TESTER_ACCESS`를 `DEFAULT_TOOL_ACCESS`로, `defaultTesterAccess`를 `defaultToolAccess({role, route})`로 바꿈(Implementer·Tester 모두; native는 `route_native`, 그 밖은 `role_excluded`). `DEFAULT_EXCLUDED_ENV_PRESETS = ['dotnet']` 추가(2026-12-13 측정 근거 주석). `defaultEnvPresetCandidates({platform, markers, policy})` 추가(§3-3) |
| 같은 파일의 `suggestToolAccess`, `roleAccess`, `validateToolAccess`, `effectiveGrants`, `toolAccessReasons`, 게이트·조건, preflight, `TOOL_ENV_PRESET_MARKERS` | 변경 없음 | 기존 함수만 다시 써서 규칙을 만듦 |
| `lib/runtime/role-routing.mjs` | 변경 | marker를 lock 전에 한 번 탐색(§3-1). `:496-530` 분기를 Implementer·Tester 공통 기본값으로 바꾸고 preset별·결합 preflight 추가(§3-4·5). `:499` `explicit_request`를 두 역할로 확장. `:652-658`은 미리 구한 marker를 다시 씀. lease 저장식 `:629`는 그대로 |
| `lib/runtime/role-dispatch-store.mjs` | 변경 없음 | lease v4 키와 `validateToolAccess` 검증(`:73`)이 그대로이고, 기본값은 Implementer `roleAccess` 범위 안 |
| bridge 실행 인자·환경 구성 모듈 | 변경 없음 | lease `toolAccess`를 기존대로 소비함 |
| `shared/skill/runtime/tool-access.mjs`, `shared/skill/runtime/role-routing.mjs` | 변경(재생성) | `scripts/update-runtime-assets.mjs` |
| `shared/skill/references/coordination-common.md` | 변경 | §7 (:214, :216) |
| 플랫폼별 coordination 생성 사본(있다면) | plan에서 확인 | 기존 생성 명령으로 재생성 |
| `tests/node/fixtures/rule-pins.json` | 변경 | RP-761 text |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | 아래 4항목 |
| ↳ C8 행(ko `:371`) | 변경 | "Implementer·Tester bridge 기본 `loopback`, 그 밖은 요청" |
| ↳ M2 행(ko `:391`) | 변경 | marker preset 기본 포함과 dotnet 제외를 한 문장으로 |
| ↳ 툴체인 절(ko `:430-434`) | 변경 | 제목을 "툴체인 preset 기본값과 제안"으로 바꾸고 §3·§4 요약 문단 추가. "Tester 기본 부여" → "기본 부여" |
| ↳ 게이트 표 `env.dotnet` 행(ko `:482`) | 변경 | "기본값 자동 포함 제외(2026-12-13), 명시 요청 가능"을 덧붙임 |
| 2026-12-06, 2026-12-07 선례 spec | 변경 없음 | 기록 문서. 대체 관계는 §8에 적음 |
| 게이트 값, `toolchainConditions` 문구 | 변경 없음 | 비범위 |
| `tests/node/tool-access.test.mjs` | 변경 | T1–T6 |
| `tests/node/role-routing-dispatch.test.mjs` | 변경 | T7–T16과 기존 테스트 수정 |
| `tests/node/role-bridge-args.test.mjs` | 변경 | `:193-199` import 이름 변경과 T17 |
| `tests/node/composite-instructions.test.mjs` | 변경 | `:118-123` 테스트 이름과 T18 |

## 10. 테스트 기준 (TDD: 실패 테스트를 먼저 작성)

`tool-access.test.mjs`:

- T1 `DEFAULT_TOOL_ACCESS`는 동결된 loopback 전용 부여이고, Implementer·Tester `validateToolAccess`를 둘 다 통과한다(`:20-28` 개정).
- T2 `defaultToolAccess`: bridge `arc_implementer`·`arc_tester`는 `{access}`, native는 `route_native`, `arc_reviewer`는 `role_excluded`이다(`:30-35` 개정).
- T3 `defaultEnvPresetCandidates`: dotnet을 포함한 모든 종류의 marker를 주면 codex·claude에서는 dotnet을 뺀 preset이 정렬·중복 제거되어 나온다. 정책 override로 `env.go`를 held로 하면 go가 빠진다. grok·gemini는 빈 배열이다.
- T4 `DEFAULT_EXCLUDED_ENV_PRESETS`는 `['dotnet']`이고 동결되어 있으며 `REQUESTABLE_ENV_PRESETS`의 부분집합이다.
- T5 dotnet을 뺀 모든 marker preset과 `ALWAYS_ENV_PRESETS`로 `renderEnv`를 돌려도 키 중복 throw가 없다.
- T6 `suggestToolAccess`에 preset이 들어 있는 기준을 주면 dotnet만 `missingEnvPresets`에 남는다.

`role-routing-dispatch.test.mjs`:

- T7 marker가 없는 bridge Implementer(codex, claude): `toolAccessDefault {applied:true, access: DEFAULT_TOOL_ACCESS}`, lease도 같다. codex에서는 `codexProfile` 조건이 있다. 기존 `:2000-2007` "implementer gets no default"를 대체한다.
- T8 `go.mod`와 `uv.lock`가 있으면 Implementer·Tester 모두 기본 `envPresets: ['go','uv']`, network loopback이고 lease도 같다. `toolAccess.conditions`에 `env.go`·`env.uv` 문구가 있고 제안 필드는 없다.
- T9 `gradlew`가 있고 호스트 gradle 디렉터리가 없으면 gradle만 빠지고 loopback은 유지되며 제안 `missingEnvPresets: ['gradle']`이다. `GRADLE_USER_HOME`이 실제 디렉터리를 가리키면 gradle이 들어가고 `env.gradle` 조건이 있다.
- T10 `.csproj`가 있으면 dotnet은 기본값에 없고, 제안이 `missingEnvPresets: ['dotnet']`, `toolAccess`(기본값 + dotnet)이다.
- T11 정책 override로 `env.go`를 held로 하면 기본값에서 빠지고 `unavailable: [{envPreset:'go', gate:'held'}]`이다.
- T12 loopback을 쓸 수 없을 때(codex `[permissions.arc_bridge]`): marker가 있어도 Implementer는 `applied:false, reason:'permission_scope_unverified'`, lease `null`, decision `allow`이다(`:1946` 패턴).
- T13 Implementer 명시 `toolAccess`(`network: null` 포함): `{applied:false, reason:'explicit_request'}`이고 lease는 명시값이다. marker가 있어도 preset을 더하지 않는다.
- T14 native Implementer: `{applied:false, reason:'route_native'}`, lease `null`.
- T15 readdir 실패(`:2544` 개정): 기본값은 loopback만이고 `applied:true`, 제안 없음.
- T16 Reviewer에는 `toolAccessDefault`가 없다.
- 기존 테스트 수정:
  - `:2438`: go는 이제 기본값에 들어가고, gradle은 fixture에 호스트 gradle 디렉터리가 없어 제안에 남는다.
  - `:2487`: 제안이 lease에 영향을 주지 않는다는 검증은 명시 `toolAccess`로 분리하고, marker가 기본값을 바꾼다는 검증을 따로 둔다.

`role-bridge-args.test.mjs`:

- T17 기본값(loopback + go·uv)이 담긴 Implementer lease로 codex·claude 실행 인자를 만들면 preset env가 들어간다.

`composite-instructions.test.mjs`:

- T18 새 RP-761 문장이 플랫폼마다 정확히 한 번 나온다. 테스트 이름을 바꾼다.

공통:

- T19 런타임 자산 동기화 검사와 전체 `tests/node`가 통과한다.

## 11. 수용 기준, 위험, 후속 과제

수용 기준:

- AC1 bridge Implementer가 `toolAccess` 없이 오면 기본 loopback을 받거나 `applied:false`와 reason을 보고하고 hold 없이 진행한다(T7, T12).
- AC2 기본값 = loopback + 게이트 `pass`/`conditional`이고 preflight를 통과한 marker preset이다. dotnet과 held/unmeasured preset은 빠지고, preflight 실패는 그 preset만 뺀다(T3, T8–T11).
- AC3 출력 필드의 모양이 그대로이고, 빠진 preset은 제안에 나타난다(T9–T11).
- AC4 명시 요청이 기본값을 대체한다. native와 다른 역할에는 기본값이 없다. `roleAccess`가 그대로다(T13, T14, T16).
- AC5 4개 플랫폼 coordination과 rule pin, ko·en harness 문서가 §7·§9와 일치한다(T18).
- AC6 T1–T19가 통과한다.
- AC7(권장, 구현 후 Orchestrator 호스트 확인) 실측 scratch 프로젝트를 `toolAccess` 없는 bridge Implementer로 다시 돌린다. Gradle·Maven·pnpm·Poetry·npm·Go·Cargo·Bundler·Deno·uv는 통과해야 하고, dotnet은 loopback만으로 통과해야 한다.

위험:

| ID | 위험 | 대응 |
|---|---|---|
| R1 | 저장소 marker가 기본 env를 고른다(D-U3 반전) | preset 목록 고정, 게이트·preflight 확인, network는 loopback까지만, path·socket·service 없음, dotnet 제외 |
| R2 | Implementer가 host loopback의 인증 없는 서비스에 닿을 수 있다 | Tester와 같은 수준. 정책은 "자기가 띄운 서버에만 연결". 프롬프트 수준 통제라 잔여 위험으로 남음 |
| R3 | preset이 필요하지 않은 작업을 막을 수 있다(go `-mod=readonly`·`GOPROXY=off`, uv `UV_FROZEN`, cargo offline 때문에 의존성 변경 불가) | 의존성 설치·fetch는 원래 호스트 전용(`:220`). 필요하면 명시 `toolAccess`(예: loopback, `envPresets: []`)로 대체. 문서에 적음 |
| R4 | routing lock 안에서 preflight가 최대 약 10회 더 돈다 | 파일 stat·작은 설정 읽기뿐이라 영향 낮음 |
| R5 | "기본값은 marker와 무관하다"고 가정한 기존 테스트를 고치다가 회귀를 가릴 수 있다 | 제안과 기본값 검증을 분리(`:2487`) |
| R6 | codex 사용자 설정에 `permissions.arc_bridge`가 있으면 Implementer 기본값이 적용되지 않는다 | 이전(`null`)과 같아 회귀는 아님. reason으로 보고 |

후속 과제(이번 비범위):

- F1 dotnet preset 결함. preset을 쓰면 Codex가 `api.nuget.org` 접속 차단으로 명령을 종료합니다(2회 중 2회 재현). 추정 원인은 `DOTNET_CLI_HOME`이 새 scratch라서 첫 실행 시 네트워크를 시도하는 것입니다. 원인을 고치고 측정한 뒤 `DEFAULT_EXCLUDED_ENV_PRESETS`에서 dotnet을 빼는 것까지가 후속 범위입니다.

## 12. 결정 목록

| ID | 분류 | 결정 | 기각한 대안과 이유 |
|---|---|---|---|
| UD1 | 사용자 결정(답변됨) | A + C, dotnet 제외 | — |
| UD2 | 사용자 결정(답변됨) | `domains`/`full`/`services`는 Tester 전용, `roleAccess` 불변, native 기본값 없음 | — |
| UD3 | 사용자 결정(답변됨) | dotnet 결함은 별도 작업 | — |
| J1 | 작성자 판단 | lock 전에 marker를 한 번 탐색해 기본값과 제안이 같이 씀 | lock 안에서 따로 탐색: 두 결과가 어긋날 수 있음 |
| J2 | 작성자 판단 | held/unmeasured preset은 기본값에서 빼고 제안 `unavailable`로 보고 | hold로 처리: 기본값이 dispatch를 막아서는 안 됨(A의 원칙) |
| J3 | 작성자 판단 | preset별 preflight로 실패한 preset만 뺌. 결합 확인 실패 시 loopback만 | 하나라도 실패하면 전부 미적용: 다른 툴체인까지 잃음 |
| J4 | 작성자 판단 | 상수 `DEFAULT_EXCLUDED_ENV_PRESETS` | dotnet 게이트를 낮춤: 명시 요청까지 막혀 사용자 결정과 어긋남 |
| J5 | 작성자 판단 | 출력 필드 형식 유지, 새 필드 없음, 사유는 제안으로 보고 | `excludedEnvPresets` 추가: A2로 Architectural이 됨 |
| J6 | 작성자 판단 | Implementer에도 `explicit_request`·`route_native` 보고 | Implementer는 필드 생략: Tester와 해석 규칙이 달라짐 |
| J7 | 작성자 판단 | 내부 export 이름을 `DEFAULT_TOOL_ACCESS`·`defaultToolAccess`로 바꿈 | 이름 유지: Implementer에 쓰면 오해를 부름 |
| J8 | 작성자 판단 | 실행 조건은 기존 `toolAccess.conditions`로 전달하고 brief에 그대로 담음 | 새 출력 필드: 불필요하고 A2 |
| J9 | 작성자 판단 | Implementer brief·보고 규칙을 Tester와 같게(§5) | — |
| J10 | 작성자 판단 | 선례 spec은 수정하지 않고 대체 관계를 이 문서에 적음 | — |
| AA1 | 이미 답변됨 | 제안 자체는 계속 자동 적용하지 않음(사용자 결정은 기본값 범위) | — |

## 13. 난이도와 plan

- **Planned**로 판단한 이유:
  - 구성요소가 여럿에 걸칩니다: 런타임 모듈 2개, 정책 reference, rule pin, ko·en 문서.
  - 검증 경로가 여럿입니다: 단위 테스트, routing 통합 테스트, 계약·핀 테스트, 생성 자산 동기화, 호스트 확인.
  - 기존 계약(RP-761)의 의미를 새로 정의하므로 U3를 만족하지 않습니다. 그래서 Small·Scoped가 아닙니다.
  - 저장 형식·입력 스키마·출력 키 구성이 그대로이고 A1도 없어서 Architectural은 아닙니다(J5 전제).
- plan 필요. 권장 분할:
  - P1 런타임: `tool-access.mjs`, `role-routing.mjs`, T1–T17, 재생성.
  - P2 정책·문서: coordination-common, rule-pins, T18, harness 문서.
  - P2는 P1의 의미에 기대므로 직렬로 진행하고, 마지막에 final Tester와 Reviewer를 둡니다.
