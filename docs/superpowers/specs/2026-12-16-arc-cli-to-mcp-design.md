# ARC 런타임 MCP 전환 1단계 설계

- 문서: `docs/superpowers/specs/2026-12-16-arc-cli-to-mcp-design.md`
- 날짜: 2026-12-16
- 상태: 2026-12-16 승인본(SHA-256 `2e12b280…81a6`)에 OJ4–OJ8 수정분을 더한 판. 수정분은 plan 승인과 함께 승인받습니다
- 기준: `master` @ `b2fd168f577dc7fd8aff8dad1c52305de6f69ac1` (v0.8.1)
- 실행 대상: 브랜치 `feat/runtime-mcp-core` (현재 체크아웃, 기준 커밋에서 생성)
- 관련 문서
  - `docs/superpowers/specs/2026-12-14-arc-mcp-server-design.md`: 이전 MCP 서버 설계. 아래에서 "이전 설계"라고 부릅니다.
  - `docs/superpowers/plans/2026-12-16-arc-cli-to-mcp.md`: 이 spec의 plan. 아직 작성하지 않았습니다.

## 1. 배경과 목적

지금 ARC MCP 서버(`src/mcp/*.mts` → `lib/mcp/*.mjs`)는 얇은 어댑터입니다. 도구를 호출하면 각 플랫폼 설치 홈의 `skills/arc/runtime/cli.mjs`를 import하고, 홈별로 캐시합니다(`src/mcp/tools.mts:115-131`). 런타임 사본은 설치 홈마다 하나씩 있습니다(`shared/skill/runtime/*` → `<home>/skills/arc/runtime/*`).

사용자의 최종 목표(D-U4)는 런타임을 MCP 쪽으로 점차 옮기는 것입니다. MCP는 설치 홈의 런타임 사본에 의존하지 않고, CLI는 최소 기능만 남깁니다. 이 문서는 그 첫 단계를 정의합니다.

1. 런타임 코어를 계정당 한 곳 `~/.arc/runtime/`으로 옮기고, 서버와 CLI가 함께 씁니다(D-U5, O2).
2. 입구 계층 `command`·`cli`를 TypeScript로 옮깁니다(D-U6, D-U7).
3. 상태 조회, watch 데이터 조회, Configure/Reapply MCP 도구를 추가합니다(D-U1).
4. `observe`의 긴 대기를 실측 한도 안에서 MCP로 허용합니다(D-U2).

1단계를 마쳐도 서버는 `~/.arc/runtime` 코어와 npm 패키지의 `lib/management`·`lib/watch`·`lib/installer`를 import합니다. 사용자는 이 점을 알고 범위를 확인했습니다. 완전한 독립은 이후 단계에서 다룹니다.

## 2. 목표, 비목표, 반목표

**목표**
- G1: 런타임 코어를 `~/.arc/runtime/` 한 곳에 둡니다. 설치 홈에는 입구 파일 하나만 남깁니다.
- G2: MCP 서버가 설치 홈 대신 코어를 직접 import합니다.
- G3: `src/runtime/command.mts`·`cli.mts`를 원본으로 삼습니다. 생성물은 지금과 같은 위치·이름(`lib/runtime/command.mjs`·`cli.mjs`)에 두고, 동작과 export는 바꾸지 않습니다.
- G4: MCP 도구 `arc_system_status`, `arc_watch_events`, `arc_configure_preview`, `arc_configure_apply`를 추가합니다.
- G5: 플랫폼별 `observe` 대기 한도표를 둡니다. 실측한 플랫폼만 0보다 큰 값을 받습니다.
- G6: TUI와 MCP의 관리 작업을 공용 잠금으로 직렬화합니다.
- G7: 안내 문서의 Runtime invocation path와 4개 플랫폼 스킬 문서를 새 계약에 맞춥니다.

**비목표**
- NG1: 업그레이드, 제거, MCP On/Off를 MCP 도구로 만들지 않습니다. 이 기능은 TUI에 남습니다(D-U1).
- NG2: 입구 계층이 아닌 런타임 모듈은 TS로 옮기지 않습니다(D-U7).
- NG3: 새 비대화형 CLI 명령을 만들지 않습니다(O1).
- NG4: 플랫폼 MCP 등록의 timeout 설정을 바꾸지 않습니다(D-U2).
- NG5: Grok 등록을 지원하지 않습니다(이전 설계 D-Grok 유지).
- NG6: `arc watch` TTY 화면은 바꾸지 않습니다.

**반목표** (기술적으로 동작하더라도 실패로 봅니다)
- AG1: MCP 서버 장애 시 기존 16개 런타임 명령을 CLI로 실행할 수 없게 되는 것. D-U3 위반입니다.
- AG2: MCP 경로와 CLI 경로가 서로 다른 버전의 코어로 같은 작업 기록을 쓰는 것.
- AG3: MCP를 통한 Configure가 서버 자신을 재시작해 응답을 잃는 것.
- AG4: TUI와 MCP가 동시에 설정 파일을 써서 한쪽 결과가 조용히 사라지는 것.
- AG5: 브리지 자식이 새 관리 도구를 호출할 수 있게 되는 것.

## 3. 용어

- **코어**: `~/.arc/runtime/` 디렉터리입니다. `RUNTIME_MODULE_PATHS`(`lib/installer/runtime-assets.mjs`)의 모든 런타임 모듈과 `role-policy.json`, `core.json`이 들어 있습니다.
- **입구(entry)**: `<platform home>/skills/arc/runtime/cli.mjs`입니다. 설치기가 생성하는 shim으로, 코어의 `cli.mjs`를 절대 file URL로 import합니다.
- **레거시 홈**: 이 변경 이전 형식으로, 홈에 런타임 전체 사본이 있는 설치 홈입니다.
- **in-place 적용**: MCP 서버 안에서 실행하는 Configure입니다. 서버 파일 복사와 서비스 재시작을 하지 않습니다.
- **관리 작업**: `executeOperation`의 모든 kind(install, preset, uninstall, switch, composite, update)와 MCP lifecycle 동작(`ensure`, `enable`, `disable`, `removePlatform`, `removeAll`)입니다.

## 4. 전체 구성

```
[변경 전]
Host ──MCP──> ARC server (~/.arc/mcp/server) ──import──> <home A>/skills/arc/runtime/cli.mjs (전체 사본)
Host ──CLI──> node <home A>/skills/arc/runtime/cli.mjs (전체 사본)

[변경 후]
Host ──MCP──> ARC server ──import──> ~/.arc/runtime/cli.mjs (코어, 단일)
                       └─import──> <packageRoot>/lib/management/mcp-api.mjs (관리·watch·상태)
Host ──CLI──> node <home A>/skills/arc/runtime/cli.mjs (입구) ──import──> ~/.arc/runtime/cli.mjs
role-supervisor: ~/.arc/runtime/role-supervisor.mjs (detached 재실행 경로도 코어)
```

## 5. 공유 계약

### 5.1 코어 레이아웃 `~/.arc/runtime/`

- 디렉터리 모드는 0700입니다. 파일은 설치 트랜잭션의 tree 쓰기 규칙(`composeStaticArcSkillTree`)을 따릅니다.
- 내용은 `shared/skill/runtime/` 페이로드 전체입니다. `RUNTIME_MODULE_PATHS`의 `*.mjs`, `adapters/*.mjs`, `role-policy.json`이 들어갑니다.
- 여기에 `core.json`을 추가합니다.

```json
{
  "schema": 1,
  "packageVersion": "<package.json version>",
  "runtimeHash": "sha256:<hex>",
  "policyHash": "sha256:<hex>",
  "files": {"cli.mjs": "sha256:<hex>", "adapters/claude.mjs": "sha256:<hex>", "...": "..."}
}
```

- `runtimeHash`: `COOPERATIVE_RUNTIME_MODULES` 순서대로 바이트를 이어 붙인 SHA-256입니다. `cooperativeVersions()`의 `runtimeHash`와 같습니다.
- `policyHash`: `role-policy.json`의 SHA-256입니다.
- `files`: `core.json`을 뺀 모든 파일의 상대 경로(`/` 구분)와 SHA-256입니다.
- 코어 ready 조건: `core.json`이 위 스키마를 만족하고, `files`의 모든 해시가 실제 파일과 일치하며, `files`에 없는 `.mjs`가 없어야 합니다.
- `cooperativeVersions()`는 `../policy/role-policy.json`을 먼저 읽습니다(`lib/runtime/bootstrap.mjs:19`). 코어에서 이 경로는 존재하지 않는 `~/.arc/policy/role-policy.json`이므로 `./role-policy.json`으로 넘어갑니다. 코드는 바꾸지 않습니다.

### 5.2 입구 shim과 `ARC_RUNTIME_ENTRY`

`<home>/skills/arc/runtime/`에는 `cli.mjs` 하나만 둡니다. 내용은 정확히 아래 템플릿이고, `<CORE_CLI_URL>`은 `pathToFileURL(path.join(userHome,'.arc','runtime','cli.mjs')).href`입니다.

```js
// ARC runtime entry (generated). Runtime core: <CORE_CLI_URL>
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {runWorkflowCommand} from '<CORE_CLI_URL>';
export {runWorkflowCommand};
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 process.exitCode=await runWorkflowCommand(process.argv.slice(2));
}
```

- 코어 `cli.mjs`는 자기 파일이 `argv[1]`일 때만 main을 실행합니다(`lib/runtime/cli.mjs:6`). 그래서 shim을 통해 실행해도 한 번만 실행됩니다.
- `ARC_RUNTIME_ENTRY`의 정의는 `<platform home>/skills/arc/runtime/cli.mjs`입니다. 문서의 `node "$ARC_RUNTIME_ENTRY"`는 이 경로를 가리킵니다. 지금 코드에는 이 값을 설정하는 곳이 없고 문서 placeholder일 뿐이므로, 이번에는 문서에 정의만 둡니다(AJ15).
- `lib/tui/app.mjs:74`의 안내 `node <home>/skills/arc/runtime/cli.mjs cancel …`은 shim으로 그대로 동작합니다.

### 5.3 코어 게시, 교체, 제거

`lib/installer/runtime-core.mjs`(신규)의 export:

| export | 계약 |
|---|---|
| `runtimeCoreRoot(userHome)` | `path.join(userHome,'.arc','runtime')` |
| `renderRuntimeEntry(userHome)` | §5.2 템플릿 바이트 |
| `buildRuntimeCorePlan({payload,userHome,safeFs})` | `{root, files:Map<rel,bytes>, manifest, snapshot, managedPaths:[root], externalPaths:[], current:{state:'absent'\|'ready'\|'invalid', manifest\|null}, unchanged:boolean}`. `unchanged`는 현재 코어가 ready이고 직렬화한 `core.json` 전체(`packageVersion`, 해시, `files`)가 바이트 단위로 같을 때만 true(OJ5) |
| `runtimeCoreExpansion({corePlan,plannedHomes,installedHomes})` | AJ19(§15, 사용자 결정: 자동으로 모두 갱신). 현재 코어 상태가 `ready`이면서 `packageVersion`이 다르거나, `invalid`이거나, 레거시 홈만 있어 `absent`일 때, `installedHomes` 중 `plannedHomes`에 없는 홈의 목록 `expandedHomes`를 돌려줍니다. 그 밖의 경우(코어 `unchanged`, 같은 버전)는 빈 배열입니다 |
| `publishRuntimeCore(corePlan,{safeFs,signal,hooks,leaseHomes,runtimePlatforms})` | `unchanged`이면 아무것도 하지 않고 `{status:'unchanged'}`. 아니면 ① `leaseHomes`에 비종결 dispatch lease가 있으면 `TargetConfigurationError`(`code:'ARC_RUNTIME_CORE_BUSY'`, `activeDispatches`) ② `applyTransaction(corePlan,{safeFs,signal,hooks,specs:[{path:root,tree:composeStaticArcSkillTree(files)}]})`로 stage→preserve→publish, 실패 시 기존 트랜잭션 규칙대로 rollback ③ `{status:'published'}` |
| `removeRuntimeCoreIfUnused({userHome,safeFs,installedHomes})` | `installedHomes`가 비어 있을 때만 `applyTransaction(...,{specs:[{path:root,remove:true}]})`. 아니면 `{status:'kept'}` |
| `readRuntimeCore(userHome)` | 서버와 상태 조회용. `{state:'ready'\|'missing'\|'invalid', manifest\|null}`. 동기로 읽고 해시를 검증 |

- `installedHomes`: `resolveTargets(context)`의 대상 중 `<home>/skills/arc`가 디렉터리인 홈입니다. 레거시 홈도 포함합니다.
- `leaseHomes`는 `installedHomes` 전체입니다.
  - 비종결 판정에는 `lib/installer/role-routing.mjs`의 `NON_TERMINAL_STATES`와 `listLeases`를 씁니다.
  - 이를 위해 `listActiveDispatches(homes,runtimePlatforms)`를 export합니다. 이 함수는 `assertNoActiveMovingDispatches`와 수집 로직을 공유합니다.

**교체의 잔여 위험** (사용자가 O2에서 인지한 위험)
- 교체는 디렉터리 rename 두 번(preserve, publish)으로 이루어집니다.
- 두 rename 사이에 `~/.arc/runtime`이 없는 구간이 ms 단위로 생깁니다. 이 구간에 시작한 CLI는 `ERR_MODULE_NOT_FOUND`로 실패하고, 호스트는 기존 실패 규칙(Stop-and-inspect)을 따릅니다.
- 이미 실행 중인 프로세스는 메모리에 올라간 모듈을 계속 씁니다. 런타임에는 동적 import가 없습니다(`lib/runtime`에 `import(` 0건).
- lease 검사 직후 새 dispatch가 시작될 수 있는 경합 창이 남습니다. role-routing lock은 잡지 않습니다(AJ2).
- 이 위험은 문서(§10)와 TUI·도구 메시지에 밝힙니다. 메시지는 `operations.mjs:171`의 `Active bridge dispatches: …` 형식을 재사용합니다.

### 5.4 MCP 설정 `~/.arc/mcp/config.json`

- 필드 `packageRoot`(string, 절대 경로)를 추가합니다. `provision()`(`lib/management/mcp.mjs:208`)이 `packageRoot ?? context.packageRoot` 값을 기록합니다.
- 나머지 필드와 `schema:1`은 그대로입니다.
- `packageRoot`가 없는 기존 config도 유효합니다. 이때 관리 도구는 `management_unavailable`을 돌려주고, 다음 `ensure`가 필드를 채웁니다.
- `packageRoot`가 npx 캐시처럼 나중에 지워질 수 있는 위치이면, 지워진 뒤 관리 도구는 `management_unavailable`을 돌려줍니다. 런타임 도구 16개는 코어만 쓰므로 영향을 받지 않습니다(OJ1).

### 5.5 서버 런타임 로더와 config 재읽기

- **config 재읽기**
  - `createToolHandler`가 `config` 객체 대신 `readConfig()`를 받습니다.
  - 매 호출마다 `readMcpConfig(userHome)`를 부르고, 실패하면 시작 시 config를 씁니다.
  - 다시 읽는 필드는 `enabled`, `homes`, `env`, `packageRoot`입니다. 포트와 토큰은 시작 시 값을 유지합니다.
- **코어 로더**
  - `createRuntimeLoader`는 `runtimeCoreRoot(userHome)/cli.mjs`를 프로세스당 한 번 import합니다. 홈 인자는 없앱니다.
  - 로드할 때 `core.json`의 `runtimeHash`를 `loadedRuntimeHash`로 기억합니다.
- **호출마다 하는 검사** (순서대로)
  1. `config.enabled===false`이면 `server_disabled`
  2. `homes[platform]`이 없으면 `platform_not_configured`
  3. `readRuntimeCore`가 `missing` 또는 `invalid`이면 `runtime_unavailable`
  4. `core.json.packageVersion !== config.packageVersion`이거나, 로드 후 `core.json.runtimeHash !== loadedRuntimeHash`이면 `runtime_version_mismatch`
  5. 이후는 기존 흐름
- 서버 재시작(업그레이드, TUI On)이 4의 상태를 해소합니다. 그 전까지 호스트는 rule 3에 따라 CLI로 한 번 다시 실행합니다. 입구는 새 코어를 읽습니다.

### 5.6 새 MCP 도구

**공통 사항**
- 입력에는 `platform`(enum)과 `cwd`(절대 경로 문자열)가 필수입니다.
- 응답 봉투는 기존과 같습니다.
  - 성공이나 runtime decision: `{exitCode, result}`
  - 서버 오류: `isError:true`와 `{serverError:{code,message}}`
- 관리 모듈 로드
  - `config.packageRoot/lib/management/mcp-api.mjs`를 import합니다. 서버 프로세스당 한 번 하고, `packageRoot`별로 캐시합니다.
  - `packageRoot/package.json`의 `version !== config.packageVersion`이면 `management_unavailable`을 돌려줍니다.
  - 관리 함수가 예외를 던지면 `management_threw`를 돌려줍니다.
- 관리 context: `createManagementContext({cwd, env:{...config.env}, mcpInPlace:true})`. `userHome`은 서버의 `os.homedir()`입니다.

**`arc_system_status`** (읽기 전용)

입력: `{platform, cwd}`

`result`:

```json
{
  "schema": 1,
  "packageVersion": "0.8.1",
  "server": {"pid": 1, "startedAt": "ISO", "port": 51790, "enabled": true,
             "registrations": {"claude": {"state": "registered"}},
             "observeWaitLimitMs": {"claude": 0, "codex": 0, "gemini": 0, "grok": 0}},
  "runtimeCore": {"state": "ready|missing|invalid|mismatch", "root": "/abs/.arc/runtime",
                  "packageVersion": "x|null", "runtimeHash": "sha256:…|null", "loadedRuntimeHash": "sha256:…|null"},
  "install": {"mode": "absent|standalone|composite|unverified", "platforms": ["claude"], "anchor": "claude|null"},
  "platforms": [{"platform": "claude", "state": "absent|installed|incomplete", "home": "/abs|null",
                 "entry": "core|legacy|absent",
                 "settings": {"language": "ko", "runMode": "supervised", "maxConcurrentSubagents": 4},
                 "cliVersion": {"version": "x|null", "reason": "…"},
                 "authentication": {"authStatus": "…", "reason": "…"},
                 "diagnostics": ["message"]}],
  "management": {"lock": null}
}
```

- 필드별 출처
  - `server`: 서버 자기 상태입니다. `/arc/status`와 같은 출처입니다.
  - `install`: `currentInstallState`
  - `platforms`: `collectStatus(context,{codexCheck:'local'})`(AJ22)
  - `entry`: 홈 입구 파일이 §5.2 템플릿과 같으면 `core`, 다르면 `legacy`
  - `management.lock`: §5.8 파일 내용에 `stale`(boolean)을 더한 값. 잠금이 없으면 null
- 모델 설정은 크기 때문에 넣지 않습니다.
- `exitCode`는 항상 0입니다.

**`arc_watch_events`** (읽기 전용)

입력: `{platform, cwd, input?: {platforms?: string[], tail?: integer 0..200 (기본 20), since?: ISO 8601 문자열, verbose?: boolean}}`

동작(`lib/watch/snapshot.mjs`):
1. `resolveScope({dir:cwd,git})`(`lib/watch/scope.mjs:30`)로 `cwd`의 worktree나 디렉터리를 범위로 잡습니다. worktree 선택 메뉴는 없습니다.
2. 대상 플랫폼은 `capabilities.watch.state==='verified'`인 플랫폼과 입력 `platforms`의 교집합입니다. 입력이 없으면 전부입니다.
3. `createWatcher({options:{platforms,tail,verbose},homes,scope,git,now,registry,modelSettings}).start()`(`lib/watch/watcher.mjs:63`)로 스냅샷을 만듭니다. header를 뺀 뒤 `close()`합니다.
4. 각 이벤트는 `renderJson(event)`(`lib/watch/render.mjs:135`)로 직렬화합니다. `arc watch --json`과 같은 형식과 마스킹입니다.
5. `since`가 있으면 `ts > since`인 이벤트만 남깁니다.

`result`: `{schema:1, scope:{kind, display}, platforms:[…], disabled:[{platform,message}], events:[…], truncated:boolean, cursor:"ISO|null"}`
- `cursor`는 반환한 이벤트 중 가장 큰 `ts`입니다. 이벤트가 없으면 입력 `since`이고, 그것도 없으면 null입니다.
- 직렬화한 `result`가 100,000자를 넘으면 가장 오래된 이벤트부터 버리고 `truncated:true`로 둡니다.

**`arc_configure_preview`** (읽기 전용)

입력 `input`은 둘 중 하나입니다. 그 밖의 키는 `configure_input_invalid`로 거부합니다.
- `{mode:"reapply"}`
- `{mode:"apply", hosts:[platform…], roles?:{<role>:{platform?, model?, effort?}}, settings?:{language?, runMode?, maxConcurrentSubagents?}}`

동작(`lib/management/configure-api.mjs:previewConfigure`):
- `apply`: TUI와 같은 경로입니다.
  1. `initializeInstallDraft`로 현재 설정을 기본값으로 둡니다.
  2. `roles`와 `settings`를 덮어쓰고, 덮어쓴 키는 `settings.touched`에 기록합니다.
  3. `deriveInstallPlan({roles,hosts,current,registry})`로 rule과 platforms를 정합니다.
  4. `loadInstallCatalog`로 카탈로그를 읽습니다.
  5. `installPrepareOptions(plan,draft,catalogs)`로 옵션을 만듭니다.
  6. `prepareOperation`을 실행합니다. 커밋은 하지 않습니다.
- `reapply`: 대상마다 `buildReapplyRequest`를 실행합니다(`reapply.mjs:13`).

`result`: `{schema:1, mode, rule, target, platforms, changes:{settings:{<key>:{from,to}}, roles:{<role>:{from,to}}}, confirmations:[…], warnings:[…], summary:[…], fingerprint:"sha256:<hex>"}`
- `confirmations`의 값
  - `switch_from_composite`: rule D1-b
  - `anchor_move`: prepared `anchorMove`
  - `composite_activation`
  - `runtime_core_expansion`: prepared의 `runtimeCoreExpansion`. 결과에 `expandedPlatforms`와 `fromVersion`·`toVersion`을 함께 넣습니다
- `summary`: prepared plan의 `summary`를 이어 붙인 것입니다.
- `exitCode`: 성공하면 0입니다. 준비가 실패하면 1이고 `result:{schema:1, error:{code,message}}`를 돌려줍니다. `TargetConfigurationError`도 여기에 해당합니다.

**`arc_configure_apply`** (변경)

입력 `input`: preview 입력에 `fingerprint`(필수)를 더한 것입니다.

동작:
1. 관리 잠금을 얻습니다(holder `mcp`). 점유 중이면 deny `management_busy`입니다.
2. 같은 입력으로 preview를 다시 계산합니다. fingerprint가 다르면 deny `configure_fingerprint_mismatch`입니다.
3. 코어가 ready가 아니거나 `packageVersion`이 다르면 serverError `runtime_version_mismatch`입니다.
4. 실행합니다. `apply`이면 `executeOperation(context,prepared)`, `reapply`이면 `reapplyConfiguration({...context})`입니다. 두 경우 모두 `mcpInPlace:true`와 잠금 토큰을 context에 실어 보냅니다.
5. 잠금을 풉니다.

`result`: `{schema:1, status:"applied|held|unknown", mode, platforms, code, messages, residualPaths, legacyResiduals, mcp:{rows}|null, error:{code,message}|null}`
- `exitCode`: `applied`이고 `code===0`이면 0, deny이면 2, 그 밖에는 1입니다.
- 클라이언트 연결이 끊겨도 실행을 중단하지 않습니다(AJ21).

### 5.7 오류와 거부 코드

| 종류 | 코드 | 발생 | 호스트 처리 |
|---|---|---|---|
| serverError(기존) | `server_disabled`, `platform_not_configured`, `runtime_unavailable`, `runtime_threw`, `runtime_output_invalid` | 기존과 같음. `runtime_unavailable`에 코어 missing·invalid 추가 | rule 3 |
| serverError(신규) | `runtime_version_mismatch` | §5.5의 4, §5.6 apply의 3 | 런타임 도구는 CLI로 1회. 관리 도구는 사용자에게 TUI 안내 |
| serverError(신규) | `management_unavailable`, `management_threw` | `packageRoot`가 없거나 버전이 다르거나 import 실패, 관리 함수 예외 | 사용자에게 `arc`(TUI) 또는 `arc watch` 안내 |
| deny(exitCode 2, 기존) | `mcp_long_wait_unsupported` | `waitMs > observeWaitLimitMs[platform]`. 결과에 `limitMs` 추가 | CLI |
| deny(기존) | `mcp_cli_only_command` | 그대로 | CLI |
| deny(신규) | `management_busy` | 관리 잠금 점유. 결과에 `lock`(§5.8) 포함 | 사용자에게 알림. 자동 재시도 없음 |
| deny(신규) | `configure_fingerprint_mismatch` | apply의 2 | preview를 다시 받아 사용자에게 보여 줌 |
| deny(신규) | `configure_input_invalid` | Configure 도구의 입력 스키마 위반 | 입력 수정 |
| deny(기존 런타임 코드 재사용) | `invalid_request` | `arc_watch_events`의 입력 위반: 범위를 벗어난 `tail`, ISO 8601이 아닌 `since`, 알 수 없는 키나 플랫폼(OJ6) | 입력 수정 |
| 설치 오류(신규, TUI·도구 공통) | `ARC_RUNTIME_CORE_BUSY` | §5.3 | 메시지를 그대로 보여 줌 |

### 5.8 관리 잠금 `~/.arc/management.lock`

- 생성: `open(…,'wx',0o600)`. 부모 `~/.arc`는 0700입니다.
- 내용: `{"schema":1,"pid":<int>,"holder":"tui|mcp","operation":"<kind>","startedAt":"ISO"}`
- API(`lib/management/lock.mjs`): `withManagementLock(context,{holder,operation},fn)`
  - 재진입: `context.managementLock`이 이미 있으면 fn을 바로 실행합니다. 예: `switch`→`executeOperation` 재귀, `reapply`→`executeOperation`.
  - 점유 중이면 `Object.assign(Error('Another ARC management operation is running'),{code:'ARC_MANAGEMENT_BUSY',lock})`를 던집니다.
  - stale 판정: `process.kill(pid,0)`가 `ESRCH`이면 stale입니다. stale 파일은 identity를 확인하고 `management.lock.stale-<uuid>`로 rename한 뒤 삭제하고, 한 번만 다시 시도합니다.
  - 해제: 자기가 만든 파일의 identity가 맞을 때만 unlink합니다. operation이 `uninstall`이면 이어서 빈 `~/.arc`를 `rmdir`하고, `ENOENT`·`ENOTEMPTY`·`EEXIST`는 무시합니다(OJ7).
  - 업그레이드 자식 프로세스로 넘기기(OJ4)
    - 부모의 `executeUpdate`는 자식에게 넘기는 env에 `ARC_MANAGEMENT_LOCK`을 더합니다. 값은 `{"pid":<부모 pid>,"dev":<string>,"ino":<string>}` JSON입니다. `runUpgradeChild`와 `runNpxUpgrade`는 지금도 env를 자식에게 넘기므로 `lib/npm/upgrade.mjs`는 바뀌지 않습니다.
    - 자식의 `upgradeAndReapply`는 전체를 `withManagementLock(…,{holder:'tui',operation:'update'})`로 감쌉니다.
    - `withManagementLock`은 env 값의 `dev`·`ino`가 현재 잠금 파일과 같고, 파일의 `pid`가 env 값과 같고, 그 프로세스가 살아 있을 때만 잠금을 이어받습니다. 이어받은 쪽은 잠금을 해제하지 않습니다. 하나라도 다르면 일반 획득 절차를 따릅니다.
    - 잠금이 없는 옛 버전(v0.8.1)에서 업그레이드하면 env 값이 없으므로 자식이 직접 잠금을 얻습니다.
- 잠금을 얻는 곳
  - `lib/management/operations.mjs:executeOperation` 진입부(모든 kind)
  - `lib/management/mcp.mjs:guarded()` (context에 잠금이 없을 때만)
  - `configure-api.mjs:applyConfigure`
- TUI 처리: `ARC_MANAGEMENT_BUSY`를 기존 오류 메시지 경로로 보여 줍니다. `operations.mjs`가 `{code:1,error,messages:[…]}` 형태로 돌려주므로 `lib/tui`는 바꾸지 않습니다.

### 5.9 Configure fingerprint

- `fingerprint = "sha256:" + hex(sha256(canonicalJson(F)))`
- `canonicalJson`은 객체 키를 재귀적으로 정렬하고, 배열 순서는 유지하며, 공백 없이 직렬화합니다.

```
F = {
  v: 1,
  packageVersion,
  request: 정규화한 입력(mode, 정렬한 hosts, roles·settings는 키 정렬, fingerprint 제외),
  prepared: {kind, target, platforms, rule, options: prepared.options에서 revision·verifiedCatalog 제외},
  installState: currentInstallState(context),
  compositeConfig: readCompositeConfig(context) 또는 null,
  files: 참여 플랫폼 홈마다 [models.toml, settings.toml, limits.toml]의 sha256 또는 null,
  core: core.json의 sha256 또는 null
}
```

- `reapply` 모드에서는 `prepared`를 대상별 배열로 둡니다.
- 만료 시간은 없습니다. 상태가 바뀌면 값이 달라지므로 신선도가 보장됩니다.
- 실행 시점의 TOCTOU는 기존 `assertPlanSnapshot`과 `reapply.mjs:54-57` 검사가 맡습니다.

### 5.10 `observe` 대기 한도표

- 상수는 `src/mcp/tools.mts`에 둡니다: `export const OBSERVE_WAIT_LIMIT_MS = Object.freeze({claude: 0, codex: 0, gemini: 0, grok: 0})`. 바로 위 주석에 측정 기록(날짜, CLI 버전, 성공한 최대 단계, 처음 실패한 단계)을 남깁니다.
- 허용 규칙
  - `arc_observe`에서 `Number.isInteger(waitMs) && waitMs > OBSERVE_WAIT_LIMIT_MS[platform]`이면 deny `mcp_long_wait_unsupported`로 거부하고 `result.limitMs`에 한도를 넣습니다.
  - `waitMs`가 0이거나 없으면 지금처럼 MCP로 처리합니다.
- 실측 절차 (plan 첫 작업, §12)
  - 로그인된 플랫폼만 측정합니다(D-Measure). 사용자 설정은 바꾸지 않습니다.
  - 측정용 서버는 ARC 서버가 아닌 임시 MCP 서버로, 도구 `sleep(ms)` 하나만 둡니다. 대상마다 CLI 실행 인자나 임시 설정으로만 연결합니다(AJ28).
  - `claude -p`, `codex exec`, `gemini -p`에서 15s, 30s, 55s, 90s, 180s, 300s, 590s 단계를 차례로 호출합니다.
  - 한도는 `min(590000, floor(0.9 × 성공한 최대 단계 ms / 1000) × 1000)`입니다. 어느 단계도 통과하지 못하면 0입니다.
  - 측정하지 않은 플랫폼은 0을 유지합니다. Grok은 항상 0입니다.
- 이 값은 `arc_system_status.server.observeWaitLimitMs`로도 노출합니다.

## 6. 서버 동작

### 6.1 in-place 적용

- `runMcpStep(context, operation, result)`는 `context.mcpInPlace===true`이면 `context.mcp.ensure(context,{restart:false,inPlace:true})`를 호출합니다.
- `provision(context,state,{inPlace:true})`의 동작
  - 하지 않는 것: `copyServer`, `choosePort`, `service.write/start/restart`, `waitForHealth`
  - 포트는 `old.port`를 씁니다.
  - `env`는 `old.env`를 그대로 씁니다. 서버 env를 다시 pick하면 서비스 env가 바뀌기 때문입니다.
  - 하는 것: config 저장(`homes`, `registrations`, `packageRoot`. `nodePath`는 old 값)과 홈별 `updateRegistration`
- 새로 설치한 홈은 서버가 호출마다 config를 다시 읽으므로 다음 호출부터 쓸 수 있습니다.
- 같은 버전이면 서버 파일이 같고 코어도 `unchanged`이므로 재시작 없이도 AG2와 AG3이 생기지 않습니다.

### 6.2 동시성

- 서버는 stateless httpStream이므로 관리 도구와 런타임 도구가 동시에 들어올 수 있습니다.
- 관리 도구끼리, 그리고 관리 도구와 TUI 사이는 §5.8 잠금으로 직렬화합니다.
- 런타임 도구는 이 잠금을 잡지 않습니다. 기존 상태 파일 잠금(`cooperative.mjs:68`, `withRoutingLock`)이 맡습니다.
- 긴 `observe` 대기는 비동기로 기다리므로 다른 호출을 막지 않습니다. plan의 테스트로 확인합니다.

### 6.3 샌드박스

- 서버는 호스트 샌드박스 밖에서 사용자 권한으로 실행됩니다(이전 설계 D-Sandbox).
- `arc_configure_apply`는 사용자 홈의 설정을 씁니다. 대상은 지침 파일의 관리 블록, agents, skills, 플랫폼 설정이며, 이 범위는 D-U1 (c)에서 수용했습니다.
- 완화책
  - preview와 fingerprint의 2단계
  - 문서 규칙: "사용자의 명시적 요청과 preview 확인 후에만 apply"
  - 관리 잠금

## 7. 입구 계층 TS 이전과 빌드

- 원본: `src/runtime/command.mts`, `src/runtime/cli.mts`
- 생성물: `lib/runtime/command.mjs`, `lib/runtime/cli.mjs`
  - export 이름의 집합과 동작은 지금 파일과 같아야 합니다.
  - 생성물 바이트가 달라지므로 `runtimeHash`가 바뀝니다. 릴리스마다 일어나는 변화와 같은 종류입니다.
- `tsconfig.runtime.json`(신규) 설정
  - `strict:true`, `module/moduleResolution:"nodenext"`, `target:"es2023"`
  - `allowJs:true`, `checkJs:false`
  - `rootDirs:["src/runtime","lib/runtime"]`: 기존 JS 이웃 모듈(`./bootstrap.mjs` 등)을 같은 디렉터리처럼 해석하게 합니다.
  - `types:["node"]`, `declaration:false`, `newLine:"lf"`, `include:["src/runtime/*.mts"]`
- `scripts/build-mcp.mjs` 변경
  - 프로젝트 두 개를 순서대로 처리합니다: mcp(기존), 그다음 runtime.
  - runtime은 임시 outDir로 컴파일한 뒤 `src/runtime/*.mts`에 대응하는 `.mjs`만 골라 `lib/runtime/`에 복사합니다. `--check`이면 비교만 합니다.
  - `--check`의 "lib/runtime/<name> has no source" 검사는 runtime에 적용하지 않습니다. 원본 없는 JS 모듈이 정상으로 함께 있기 때문입니다.
  - 출력 문구 `mcp build: verified|generated`는 그대로 둡니다.
- 연쇄 생성: `node scripts/update-runtime-assets.mjs`(`shared/skill/runtime/` 갱신) → `node scripts/update-manifest.mjs`(`MANIFEST.sha256` 갱신)
- MCP 쪽 `TOOLS`와 런타임 명령 목록은 타입으로 공유하지 않고, 테스트로 일치를 고정합니다(AJ20).

## 8. 설치, 업그레이드, 제거, 마이그레이션

**install·composite install**
- `buildInstallPlan`(`lib/installer/plan.mjs:67`)
  - `renderSkillPayload`(`plan.mjs:34`)에서 `runtime/`로 시작하는 항목을 모두 지웁니다.
  - `runtime/cli.mjs`에 `renderRuntimeEntry(target.userHome)`을 넣습니다.
  - `plan.runtimeCore = buildRuntimeCorePlan(...)`을 붙입니다.
- `prepareOperation`과 `prepareCompositeOperation`은 plans를 만든 뒤 `runtimeCoreExpansion`을 실행합니다. `expandedHomes`가 비어 있지 않으면 다음을 합니다(AJ19).
  - 확장 대상(`expandedHomes`)만 검사해 plan을 만듭니다(v3, 최종 Reviewer F1). 다른 홈의 상태는 읽지 않으므로, 깨진 홈 자신을 Install해 고치는 경로가 유지됩니다. 확장 대상 홈의 설치가 불완전하거나 설정이 잘못됐으면 그 홈은 건너뛰고, `summary`에 "<platform> home skipped: incomplete ARC installation, install it separately" 같은 경고 한 줄을 넣은 뒤 나머지를 진행합니다(사용자 결정 "깨진 홈 건너뛰고 경고").
  - `buildUpgradePlans({payload,state,safeFs})`의 결과 중 `expandedHomes`에 해당하는 plan만 골라 prepared plans에 더합니다. 이 plan은 그 홈의 기존 언어·실행 모드·모델·limits 설정을 그대로 쓰고(`skipGlobal:true`), 혼합 라우팅 참여 홈이면 기존 규칙대로 profiles를 `omit`합니다.
  - prepared에 `runtimeCoreExpansion:{fromVersion, toVersion, platforms:[…]}`를 기록하고, `summary`에 "Shared ARC runtime <from> → <to>: also updating <platforms> with their current settings" 한 줄을 넣습니다. TUI는 기존 요약·확인 화면으로 이 줄을 보여 줍니다.
  - 확장된 홈도 lease 검사(`ARC_RUNTIME_CORE_BUSY`), 스냅샷 검사, 트랜잭션, rollback 규칙을 원래 대상과 똑같이 받습니다.
  - preset은 코어를 바꾸지 않으므로 확장하지 않습니다.
- `installTargets`(`lib/installer/install.mjs:5`)는 홈별 트랜잭션 전에 `publishRuntimeCore(plans[0].runtimeCore, …)`를 한 번 실행합니다.
  - 먼저 모든 plan의 `runtimeCore.manifest`가 같은지 확인합니다. 다르면 모든 결과를 `failed`로 둡니다.
  - 게시가 실패하면 어떤 홈도 건드리지 않고 모든 결과가 `failed`입니다. `error`에 코드가 들어갑니다.

**preset**: 스킬 트리를 쓰지 않으므로 코어를 건드리지 않습니다.

**upgrade**
- `buildUpgradePlans`(`lib/installer/upgrade.mjs:11`)는 `buildInstallPlan`을 거칩니다(`upgrade.mjs:16`). 그래서 plan마다 `runtimeCore`가 붙습니다.
- 업그레이드는 설치된 모든 홈이 대상이므로 AJ19 확장이 생기지 않습니다(`expandedHomes`가 빈 배열).
- 이후 `runMcpStep('upgrade')`가 서버를 재시작합니다(기존 동작).

**uninstall**
- `operations.mjs:uninstallPrepared`가 `uninstallTargets`에 성공한 뒤 `removeRuntimeCoreIfUnused`를 실행합니다.
- 그다음 `runMcpStep`이 실행되어, `~/.arc`가 비면 `rmdirSync`로 지웁니다(`mcp.mjs:314`).

**마이그레이션** (AJ4)
- 레거시 홈은 다음 install이나 upgrade 때 입구 shim으로 바뀝니다.
- 바뀌기 전에는 CLI가 홈의 전체 사본으로 동작합니다.
- MCP는 코어가 없으면 `runtime_unavailable`을 돌려주고 CLI로 넘어갑니다.
- v0.8.1에서 업그레이드할 때는 코어 게시가 서버 재시작보다 먼저 일어납니다.

**혼합 라우팅 marker**
- `lib/installer/role-routing.mjs:210-216`: 홈별 `skills/arc/runtime` 대신 `runtimeCoreRoot(context.userHome)`에서 `COOPERATIVE_RUNTIME_MODULES`와 `role-policy.json`을 한 번 읽어 해시합니다. marker 스키마는 바꾸지 않습니다.
- `lib/runtime/role-routing.mjs:107-109`: 홈 runtime 파일을 읽는 부분을 지웁니다.
- `:110`: `marker.runtime.hash===versions.runtimeHash`와 `policyHash` 비교는 유지합니다. 실행 중인 코어 자신의 해시(`cooperativeVersions()`)와 비교하는 것으로 충분합니다.

## 9. 브리지 자식 격리

- `ARC_BRIDGE_CHILD` 가드(`lib/runtime/command.mjs:92`)는 CLI 경로에서만 효력이 있습니다. MCP 경로의 `io.env`는 화이트리스트로 만든 `config.env`이고, HTTP 요청에는 호출자의 env가 실리지 않기 때문입니다.
- MCP 경로의 가드는 등록 격리입니다(`lib/runtime/role-bridge-args.mjs:233,350`).
  - Claude 자식: `--strict-mcp-config`
  - Codex 자식: `mcp_servers.arc.enabled=false`
- 새 도구도 같은 서버 `arc`에 있으므로 같은 격리를 받습니다.
- TS 이전 뒤에도 가드의 코드 의미와 메시지 바이트는 그대로 유지합니다.
- `ENV_WHITELIST`는 바꾸지 않습니다.

## 10. 안내 문서

`shared/skill/references/coordination-common.md`의 `## Runtime invocation path`를 다음과 같이 고칩니다.

1. 규칙 1을 "observe waitMs>0 → CLI"에서 다음으로 바꿉니다: "`waitMs`가 그 플랫폼의 `observeWaitLimitMs` 이하이면 MCP, 초과하면 CLI. 한도는 `arc_system_status`나 거부 결과의 `limitMs`로 확인합니다."
2. rule 3의 서버 오류 목록에 `runtime_version_mismatch`를 추가합니다.
3. `ARC_RUNTIME_ENTRY` 정의 문장(§5.2)을 추가합니다.
4. 하위 절 "Management and observation tools"를 신설합니다.
   - 도구 4개와 각각의 읽기 전용·변경 여부를 적습니다.
   - `arc_configure_apply`는 사용자의 명시적 요청이 있고 preview를 확인한 뒤에만 호출합니다.
   - timeout이나 연결 끊김이 생기면 다시 보내지 않습니다. `arc_system_status`의 `management.lock`과 설치 상태를 확인한 뒤 Stop-and-inspect를 따릅니다.
   - 실패해도 CLI 예비 경로는 없습니다. 사용자에게 `arc`(Status/Configure) 또는 `arc watch`를 직접 실행하도록 안내합니다(O1).
   - Grok에서는 이 도구들을 쓸 수 없습니다.
5. 도구표에 4행을 추가합니다. CLI 열에는 "없음: 사용자가 `arc` / `arc watch` 실행"이라고 씁니다.
6. 코어 교체의 잔여 위험(§5.3)과 `packageRoot` 소실 시 동작(§5.4) 문단을 둡니다.

`cooperative-cli.md`, `planning-common.md`, `handoff-common.md`의 `ARC_RUNTIME_ENTRY` 언급은 이 정의 절로 링크합니다.

## 11. 파일·계약 변경 표

| 대상 | 판정 | 내용 또는 이유 |
|---|---|---|
| `src/runtime/command.mts`, `src/runtime/cli.mts` | change(신규) | §7 |
| `lib/runtime/command.mjs`, `lib/runtime/cli.mjs` | change(생성물) | §7 |
| `tsconfig.runtime.json` | change(신규) | §7 |
| `scripts/build-mcp.mjs` | change | 프로젝트 2개, runtime 선택 복사와 check |
| `shared/skill/runtime/command.mjs`, `shared/skill/runtime/cli.mjs` | change(생성물) | `update-runtime-assets` |
| `MANIFEST.sha256` | change(생성물) | `update-manifest` |
| `lib/installer/runtime-core.mjs` | change(신규) | §5.3 |
| `lib/installer/plan.mjs` | change | `renderSkillPayload`에서 runtime 제거와 shim 삽입, `buildInstallPlan`에 `runtimeCore` 추가 |
| `lib/installer/install.mjs` | change | `installTargets`에서 코어를 먼저 게시 |
| `lib/installer/upgrade.mjs` | change | `buildUpgradePlans`가 plan의 `runtimeCore`를 모아 전달 |
| `lib/installer/role-routing.mjs` | change | `:210-216` 코어에서 읽기, `listActiveDispatches` export |
| `lib/runtime/role-routing.mjs` | change | `:107-109` 홈 runtime 읽기 제거 |
| `lib/management/operations.mjs` | change | 잠금, `runtimeCoreExpansion`과 확장 plan 추가·요약, uninstall 뒤 코어 제거, `ARC_MANAGEMENT_BUSY` 결과 형태 |
| `lib/management/mcp.mjs` | change | `packageRoot` 기록, `inPlace`, `guarded` 잠금, `runMcpStep`의 `mcpInPlace` |
| `lib/management/lock.mjs` | change(신규) | §5.8 |
| `lib/management/configure-api.mjs` | change(신규) | preview, apply, fingerprint |
| `lib/management/mcp-api.mjs` | change(신규) | 서버용 진입점: `systemStatus`, `previewConfigure`, `applyConfigure`, `watchEvents` |
| `lib/watch/snapshot.mjs` | change(신규) | §5.6 `arc_watch_events` |
| `src/mcp/tools.mts` | change | 코어 로더, 한도표, 새 도구 정의, `readConfig` |
| `src/mcp/server.mts` | change | config 재읽기 연결, 새 도구 등록 |
| `src/mcp/config.mts` | change | `McpConfig.packageRoot?`, `runtimeCorePaths(userHome)` |
| `src/mcp/management.mts` | change(신규) | 관리 모듈 로더와 핸들러 |
| `lib/mcp/*.mjs` | change(생성물) | tsc |
| `shared/skill/references/coordination-common.md` | change | §10 |
| `shared/skill/references/cooperative-cli.md`, `planning-common.md`, `handoff-common.md` | change | `ARC_RUNTIME_ENTRY` 링크 |
| `{claude,codex,gemini,grok}/skill/SKILL.md` | change | 도구와 입구 안내 |
| `{claude,codex,gemini,grok}/skill/references/coordination.md` | no change | Runtime invocation path 절은 공유 문서 링크뿐이고, 바뀌는 문장이 없음(OJ8) |
| `README.md`, `docs/harness-operation.md`와 각 `-ko` 사본 | change | 코어 위치, 새 도구, CLI에 남는 범위 |
| `tests/node/fixtures/rule-pins.json` | change | 문서 규칙 고정값 |
| 테스트 파일 | change | §13 |
| `lib/runtime/*.mjs` (`command`, `cli`, `role-routing` 제외) | no change | TS 이전 대상이 아님(D-U7) |
| `lib/runtime/role-supervisor.mjs` | no change | 상대 import와 `:505` 자기 재실행이 코어 디렉터리를 따라감 |
| `lib/runtime/role-bridge-args.mjs` | no change | 격리 유지(§9) |
| `lib/runtime/bootstrap.mjs` | no change | `./role-policy.json` fallback이 코어에서 동작(§5.1) |
| `lib/runtime/host-service.mjs`, `lib/runtime/local-cli.mjs` | no change | 별도 프로세스 모듈로 동작이 같음. host-service 샌드박스 launcher는 런타임 모듈을 import하지 않음 |
| `lib/installer/runtime-assets.mjs`, `scripts/update-runtime-assets.mjs` | no change | 파일 목록과 이름이 같고, 원본 `.mts`는 `src/`에 있음 |
| `lib/installer/manifest.mjs`, `lib/installer/skill-sources.mjs`, `lib/installer/transaction.mjs`, `lib/installer/uninstall.mjs` | no change | 페이로드 필수 목록이 같음. shim은 `runtime-core.mjs`가 만들고, 트랜잭션은 explicit specs로 재사용하며, 코어 제거는 `operations.mjs`가 함 |
| `lib/management/update.mjs` | change | `executeUpdate`가 env로 잠금 정보를 넘기고, `upgradeAndReapply`가 잠금을 이어받거나 얻음(OJ4) |
| `lib/management/status.mjs`, `lib/management/reapply.mjs` | no change | 그대로 재사용하며, context 펼침으로 플래그가 전달됨 |
| `lib/watch/watcher.mjs`, `lib/watch/index.mjs`, `lib/watch/render.mjs`, `lib/watch/scope.mjs` | no change | API 재사용, TTY 화면 그대로 |
| `lib/tui/*` | no change | 잠금과 오류는 `operations`·`mcp.mjs` 결과로 전달되고, 입구 경로가 같음 |
| `lib/cli/root.mjs`, `bin/*`, `lib/npm/*` | no change | CLI 표면 유지(NG3) |
| `lib/platforms/*`, `lib/installer/mcp-registration.mjs`, `lib/installer/mcp-service.mjs` | no change | 등록·유닛 형식과 timeout이 같음(NG4) |
| `src/mcp/activity.mts`, `src/mcp/status-client.mts` | no change | 집계와 상태 형식이 같고, 새 도구 이름도 그대로 집계됨 |
| `lib/policy/role-policy.json` | no change | `arc_*`에 `mcp.specialists-deny`가 적용됨 |
| `vendor/fastmcp` | no change | 버전이 같음 |
| `package.json` | no change | 빌드는 개발 시 `node scripts/build-mcp.mjs`로 실행하고, 배포 목록 `lib/`가 생성물을 포함 |
| 계약: 기존 16개 MCP 도구 입출력 | no change | `arc_observe` 한도 거부에 `limitMs`만 추가 |
| 계약: 혼합 라우팅 marker 스키마 | no change | §8 |
| 계약: 상태 파일과 dispatch lease 형식 | no change | 런타임 내부 로직은 그대로 |

## 12. 단계 의존, 위험, 보류 조건

**순서**
1. 대기 한도 실측(§5.10). 결과는 상수와 주석에만 반영하고, spec 계약은 바뀌지 않습니다.
2. TS 입구 이전과 빌드
3. 코어 레이아웃과 설치·업그레이드·제거
4. 서버 로더와 config 재읽기
5. 잠금과 in-place 적용
6. 새 도구
7. 문서와 생성물

2는 3보다 먼저 해야 합니다(코어 해시가 생성물 기준이기 때문). 6은 4와 5에 의존합니다.

**위험**
- R1: 단일 코어 교체 창(§5.3). active lease가 있으면 보류하고, 잔여 위험은 문서로 밝힙니다.
- R2: TS 생성물의 동작 차이. export 집합 테스트, 기존 `runtime-cli` 테스트, CLI·MCP 동등성 테스트로 막습니다.
- R3: in-place 적용 뒤 서버 캐시 상태. 같은 버전이고 코어가 `unchanged`이므로 무효화가 없습니다. 다르면 `runtime_version_mismatch`입니다.
- R4: Configure apply 시간이 호스트 tool timeout을 넘을 수 있습니다. 연결이 끊겨도 실행을 끝내고, 문서 규칙으로 상태를 확인하게 합니다.
- R5: AJ19 자동 갱신 때문에 사용자가 고르지 않은 플랫폼의 스킬 파일이 함께 바뀝니다. 설정은 그 홈의 기존 값을 쓰고, 확장 사실은 TUI 요약과 MCP preview의 `runtime_core_expansion` 확인으로 실행 전에 보여 줍니다.
- R6: 호스트 샌드박스(Codex·Gemini 호스트 CLI 경로)가 `~/.arc/runtime` 읽기를 거부할 수 있습니다. 지금은 홈 안의 사본을 읽으므로 드러나지 않은 조건입니다(OJ2).

**보류 조건**
- 실측할 수 있는 플랫폼이 없으면 모든 한도가 0입니다. 동작은 지금과 같고 보류하지 않습니다.
- `rootDirs` 빌드가 생성물 위치나 import 지정자를 바꾸면 2번 작업을 멈추고 Orchestrator에 보고합니다. 설계 가정이 깨졌기 때문입니다.
- 실측 단계에서 호스트가 측정 서버를 붙일 수 없으면 그 플랫폼은 0으로 두고 미확인으로 기록합니다.
- R6을 확인했을 때 어느 지원 호스트의 기본 샌드박스가 `~/.arc/runtime` 읽기를 거부하면, 3번 작업을 멈추고 Orchestrator에 보고합니다. 코어 위치 결정(O2)을 다시 판단해야 하기 때문입니다.
- 예외(v2, 사용자 결정): Gemini CLI가 계정 정책 등으로 실행되지 않아 읽기를 확인할 수 없으면 "미확인"으로 기록하고 진행합니다. Gemini에서 CLI 예비 경로가 샌드박스에 막힐 위험은 남습니다.

**검증하지 못한 가정** (plan과 구현에서 확인)
- TS 7.0.2(`package.json` devDependencies 고정 버전)에서 `rootDirs`와 `allowJs`의 동작
- `composeStaticArcSkillTree`의 모드 규칙이 코어에도 맞는지
- `collectStatus`의 `codexCheck:'local'`이 충분히 빠른지
- 긴 `observe`가 이벤트 루프를 막지 않는지
- R6: 지원 호스트의 기본 샌드박스에서 `~/.arc/runtime` 읽기가 허용되는지

## 13. 검사 (관련 검사만)

**기존 테스트 변경**
- `tests/node/mcp-tools.test.mjs`: 코어 로더, 한도표, `limitMs`, 명령 목록 동등성, config 재읽기
- `tests/node/mcp-lifecycle.test.mjs`: in-place `ensure`, `packageRoot` 기록
- `tests/node/mcp-build.test.mjs`: runtime 프로젝트 check
- `tests/node/mcp-env.test.mjs`: 화이트리스트 불변
- `tests/node/runtime-cli.test.mjs`, `tests/node/runtime-installed-entry.test.mjs`: shim 경유 실행
- `tests/node/installed-layout-golden.test.mjs`: 홈 레이아웃
- `tests/node/install.test.mjs`, `tests/node/uninstall.test.mjs`, `tests/node/upgrade-harness.test.mjs`: 코어 게시와 제거
- `tests/node/role-routing-install.test.mjs`, `tests/node/role-routing-publish.test.mjs`: marker를 코어에서 읽기
- `tests/node/role-bridge-args.test.mjs`: 격리가 도구 목록과 무관하게 유지
- `tests/node/rule-pins.test.mjs`, `tests/node/composite-instructions.test.mjs`: 문서
- `tests/node/watch-import-graph.test.mjs`: `snapshot.mjs`가 TTY 모듈을 import하지 않음

**새 테스트**
- `tests/node/runtime-core.test.mjs`
- `tests/node/management-lock.test.mjs`
- `tests/node/mcp-management.test.mjs`
- `tests/node/mcp-watch.test.mjs`

**스크립트**
- `node scripts/build-mcp.mjs --check`
- `node scripts/update-runtime-assets.mjs --check`
- `node scripts/update-manifest.mjs --check`
- `node scripts/update-role-policy.mjs --check`
- `node scripts/check-installer-parity.mjs`

**수동 확인**: R6 샌드박스 읽기를 plan의 코어 레이아웃 작업에서 지원 호스트별로 확인하고 결과를 기록합니다.

## 14. 수용 기준

| ID | 기준 | 검증 |
|---|---|---|
| AC-1 | install 뒤 `~/.arc/runtime`에 페이로드 전체와 유효한 `core.json`이 있다. 홈 `skills/arc/runtime/`에는 §5.2 템플릿과 같은 `cli.mjs`만 있다 | `runtime-core`, `installed-layout-golden` |
| AC-2 | `node <home>/skills/arc/runtime/cli.mjs <16개 명령>`의 출력이 변경 전 형식과 같다 | `runtime-cli`, `runtime-installed-entry` |
| AC-3 | 코어가 `unchanged`이면 다시 쓰지 않는다(디렉터리 identity 유지) | `runtime-core` |
| AC-4 | 비종결 lease가 있을 때 코어를 바꾸는 install은 `ARC_RUNTIME_CORE_BUSY`로 실패하고, 어떤 홈과 코어도 바뀌지 않는다 | `runtime-core` |
| AC-5 | 다른 설치 홈이 있고 코어 버전이 다를 때 단일 대상 install·Configure는 prepared plans에 나머지 설치 홈의 upgrade plan을 더한다. 더해진 홈의 언어·실행 모드·모델·limits는 실행 전후가 같고, 요약과 preview에 `runtime_core_expansion`이 나타난다. 같은 버전이면 확장하지 않는다 | `runtime-core`, `upgrade-harness`, `mcp-management` |
| AC-6 | 마지막 홈을 제거하면 코어가 제거되고, 다른 홈이 남아 있으면 코어가 유지된다 | `uninstall`, `runtime-core` |
| AC-7 | 레거시 홈을 업그레이드하면 shim으로 바뀌고, 혼합 라우팅 marker 검증이 코어 기준으로 통과한다 | `upgrade-harness`, `role-routing-install`, `role-routing-publish` |
| AC-8 | 서버는 홈 경로를 import하지 않고 코어만 import한다. `core.json`의 버전이나 해시가 바뀌면 `runtime_version_mismatch`, 코어가 없으면 `runtime_unavailable`을 돌려준다 | `mcp-tools` |
| AC-9 | 서버 시작 뒤 config에서 `enabled:false`로 바꾸거나 `homes`를 추가하면 다음 호출에 반영된다 | `mcp-tools`, `mcp-lifecycle` |
| AC-10 | `arc_system_status`의 결과가 §5.6 스키마를 만족한다 | `mcp-management` |
| AC-11 | 같은 fixture에서 `arc_watch_events`의 events가 `arc watch --json`의 이벤트와 같다. `since` 필터, `cursor`, 100,000자 절단이 동작한다 | `mcp-watch` |
| AC-12 | 같은 상태에서 preview fingerprint가 결정적이다. 설정 파일이 하나라도 바뀌면 apply가 `configure_fingerprint_mismatch`로 거부된다. 성공한 apply가 쓴 파일은 같은 옵션으로 `executeOperation`을 실행한 결과와 같다 | `mcp-management` |
| AC-13 | in-place apply에서 `copyServer`와 서비스 명령(write, start, restart)이 0회 호출되고, config의 `env`와 `port`가 유지된다 | `mcp-lifecycle`, `mcp-management` |
| AC-14 | 관리 잠금 동시 실행은 MCP에서 `management_busy`, TUI 경로에서 `ARC_MANAGEMENT_BUSY`가 된다. stale 잠금은 한 번 회수하고, 재진입에서 교착이 없다 | `management-lock` |
| AC-15 | `waitMs`가 한도 이하이면 실행하고, 초과하면 `limitMs`를 넣어 거부한다. 측정하지 않은 플랫폼은 `waitMs>0`을 모두 거부한다 | `mcp-tools` |
| AC-16 | `node scripts/build-mcp.mjs --check`가 통과한다. 생성된 `command.mjs`·`cli.mjs`의 export 이름 집합이 변경 전과 같다 | `mcp-build`, 스크립트 |
| AC-17 | 기존 16개 도구의 CLI·MCP 동등성이 유지되고, `TOOLS`의 명령 집합이 런타임 명령 집합과 같다 | `mcp-tools` |
| AC-18 | 브리지 자식 인자의 MCP 격리가 그대로다(golden) | `role-bridge-args` |
| AC-19 | 문서 규칙이 §10을 반영하고, rule-pins와 재생성 검사가 통과한다 | `rule-pins`, `composite-instructions`, `update-role-policy --check` |
| AC-20 | 생성물 drift가 없다 | `update-runtime-assets --check`, `update-manifest --check` |
| AC-21 | 지원 호스트(Claude, Codex, Gemini)의 기본 샌드박스에서 shim 경유 CLI가 `~/.arc/runtime`을 읽어 `status` 명령을 실행할 수 있다. Claude나 Codex에서 실행할 수 없으면 보류 조건(§12)을 적용한다. Gemini CLI 자체가 실행되지 않으면 미확인으로 기록하고 진행한다(v2) | 수동 확인 기록(§13) |

## 15. 결정 기록

### 사용자 결정

| ID | 결정 | 선택 | 기각 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D-U1 | 새 MCP 도구 | 상태·진단, watch 데이터, Configure/Reapply | 업그레이드·제거의 MCP화(사용자가 선택하지 않음) | §5.6, NG1 |
| D-U2 | 긴 대기 | 실측 뒤 안전 한도 안에서 MCP | CLI 유지(이전 설계 D-LongWait), 등록 timeout 상향(안전 한도 원칙과 어긋남) | 이전 설계 D-LongWait를 수정. §5.10 |
| D-U3 | CLI 예비 경로 | 유지 | MCP 전용(서버 장애가 곧 ARC 정지) | 이전 설계 D3와 같음. AG1 |
| D-U4 | 최종 방향 | 런타임을 MCP 쪽으로 점차 전환하고, MCP가 홈 사본에 의존하지 않음 | 얇은 어댑터 유지 | 이 문서는 1단계 |
| D-U5 | 코어 소유 | 계정당 한 곳의 코어를 서버와 CLI가 공유 | 원본 하나·결과물 둘(버전 엇갈림, AG2), 서버 전용·CLI 클라이언트(D-U3과 충돌) | §4, §5.1 |
| D-U6 | 1단계 범위 | 코어 이전, D-U1 도구, 일부 TS 이전 | TS 이전을 뒤 단계로 미룸 | 이전 설계 D-TS("서버 모듈만")를 runtime 입구로 확장 |
| D-U7 | TS 대상 | 입구 계층 `command`·`cli` | 바닥 모듈(진전이 적음), 새 도구 부분만(선택한 범위와 어긋남) | §7 |
| O1 | 새 도구의 예비 경로 | 사용자가 직접 `arc`(TUI)나 `arc watch` 실행 | 비대화형 CLI 명령 신설(최소 CLI 목표와 어긋남) | §10, NG3 |
| O2 | 코어 위치 | `~/.arc/runtime/` 단일 | 버전별 디렉터리(Architect 추천. 실행 중 작업 보호에 유리하지만 사용자가 단순함을 택함) | §5.1, §5.3, R1 |
| O3 | 실행 대상 | 새 브랜치 `feat/runtime-mcp-core` | 현재 체크아웃(master), 관리 worktree | 저장과 구현 위치 |
| AJ19 | 버전이 섞인 단일 대상 install·Configure | 자동으로 모두 갱신: 나머지 설치 홈을 기존 설정 그대로 함께 업그레이드 | 거부하고 업그레이드 안내(Architect 추천, 사용자가 택하지 않음), 경고 후 허용(스킬 문서와 공유 코어 버전이 어긋남) | §5.3, §8, R5, AC-5 |

### 주요 작성자 판단

| ID | 결정 | 선택 | 기각 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| AJ2 | 코어 교체 보호 | 비종결 lease가 있으면 보류, `applyTransaction`으로 원자적 교체와 rollback, routing lock은 잡지 않음 | 모든 홈의 routing lock 획득(composite 경로가 이미 잡고 있어 재진입 불가), 보호 없음(R1 확대) | 경합 창은 잔여 위험으로 문서에 밝힘 |
| AJ5 | `runtime_version_mismatch` | 코어 `core.json`과 서버의 `packageVersion`·로드 해시를 비교. 홈별 비교 없음 | 홈 입구 버전 비교(단일 코어라 의미 없음) | §5.5 |
| AJ7 | MCP Configure의 재시작 | in-place, 재시작 없음 | 응답 뒤 자기 재시작(다른 세션의 호출이 끊김), 분리 작업과 폴링(복잡함) | §6.1 |
| AJ20 | 명령 목록 공유 | 테스트로 일치 고정 | TS 타입 공유(`rootDir` 제약, MCP→runtime 소스 의존 방향을 만듦) | §7 |
| AJ21 | apply 중 연결 끊김 | 실행 계속 | 중단(부분 적용이 더 나쁨) | 문서 규칙 |

### Builder check

Orchestrator가 저장된 spec을 다시 읽고 수행했습니다. 공유 계약이 여러 개라 필요하다고 판정했습니다.

- 이미 답변됨: `buildUpgradePlans`가 `buildInstallPlan`을 거치는지 → 거칩니다(`lib/installer/upgrade.mjs:16`). §8에 반영했습니다.
- 경미(Orchestrator 판단)
  - OJ1: `packageRoot`가 npx 캐시처럼 지워질 수 있는 위치일 때의 동작을 §5.4와 §10에 명시했습니다. 런타임 도구 16개는 영향을 받지 않습니다.
  - OJ2: 호스트 샌드박스의 `~/.arc/runtime` 읽기를 R6, 검증하지 못한 가정, AC-21, 보류 조건으로 추가했습니다. 지금은 홈 안의 사본을 읽으므로 드러나지 않았던 조건입니다.
  - OJ3: host-service 샌드박스 launcher는 런타임 모듈을 import하지 않음을 확인했습니다(`lib/runtime/host-service.mjs:122-160`). no change 근거에 추가했습니다.
- plan 검토에서 나온 수정(Orchestrator 판단). 모두 확인된 범위 안의 기술적 정정입니다.
  - OJ4: 업그레이드는 자식 프로세스가 다시 `executeOperation`과 MCP lifecycle을 부릅니다(`lib/management/update.mjs:39,55,124`). 부모가 잠금을 쥔 채면 자식이 항상 `ARC_MANAGEMENT_BUSY`가 되므로, 자식이 잠금을 이어받게 했습니다. 기각: update에서만 잠금 생략(npm 교체 구간이 보호되지 않아 AG4 위반).
  - OJ5: 런타임 파일은 같고 패키지 버전만 오른 릴리스에서 옛 정의대로면 `core.json`의 버전이 갱신되지 않아 §5.5의 4가 계속 `runtime_version_mismatch`를 냅니다. 그래서 `unchanged`의 비교 대상을 `core.json` 전체로 바꿨습니다.
  - OJ6: watch 입력 위반의 거부 코드가 없어 기존 런타임 코드 `invalid_request`를 씁니다.
  - OJ7: 전체 제거 중에는 잠금 파일 때문에 기존 `~/.arc` 정리(`mcp.mjs:314`)가 실패합니다. 해제할 때 정리해 지금의 제거 결과를 유지합니다.
  - OJ8: 플랫폼별 `coordination.md`를 no change로 정정했습니다.
- 사용자 결정: AJ19(버전이 섞인 단일 대상 install의 처리) → "자동으로 모두 갱신". §5.3, §5.6, §8, R5, AC-5에 반영했습니다.

## 16. 작성자 판단 목록 (전체)

| ID | 판단 | 이유 |
|---|---|---|
| AJ1 | 코어는 `~/.arc/runtime/` 단일(O2). 페이로드 전체와 `core.json`을 두고, 홈에는 shim만 둠 | supervisor의 상대 import(`role-supervisor.mjs:10-21,505`). `~/.arc/mcp`(Off·제거 수명) 밖에 둠 |
| AJ2 | §15 참조 | — |
| AJ3 | marker 스키마는 그대로 두고, 해시 출처만 코어로 바꿈 | 기존 marker 호환 |
| AJ4 | 레거시 홈은 다음 install·upgrade 때 shim으로 바꾸고, 그 전에는 전체 사본으로 동작 | 0.8.x 보호 |
| AJ5 | §15 참조 | — |
| AJ6 | 서버가 호출마다 config를 다시 읽음(`enabled`, `homes`, `env`, `packageRoot`) | 재시작 없는 반영 |
| AJ7 | §15 참조 | — |
| AJ8 | config에 `packageRoot`를 두고, 관리·watch는 packageRoot의 모듈을 import | 서버 사본에는 페이로드가 없음(`mcp.mjs:62-76`) |
| AJ9 | 관리 잠금과 `management_busy` | standalone에 전역 잠금이 없음 |
| AJ10 | 도구 이름 4개(§5.6) | 읽기 전용과 변경을 분리 |
| AJ11 | Configure 입력은 TUI와 같고, preview·apply 2단계와 fingerprint를 둠 | TUI 확인 화면에 대응 |
| AJ12 | watch는 stateless 스냅샷, `since`·`cursor`, 100,000자 상한 | stateless 서버, 이전 설계 AC-12 선례 |
| AJ13 | 브리지 가드는 등록 격리로 유지 | HTTP에는 호출자 env가 없음 |
| AJ14 | 한도는 코드 상수, 초깃값 0, 측정 공식은 §5.10 | D-U2. spec이 측정값에 묶이지 않게 함 |
| AJ15 | `ARC_RUNTIME_ENTRY` = 홈 입구 경로 | 설정하는 주체가 없음 |
| AJ16 | `tsconfig.runtime.json`(`rootDirs`, `allowJs`), `build-mcp.mjs` 확장(이름 유지) | 생성물 위치 유지 |
| AJ17 | plan 1개 | 공유 계약이 많음 |
| AJ18 | Grok unsupported 유지 | D-Grok |
| AJ19 | §15 사용자 결정(자동으로 모두 갱신) | — |
| AJ20 | §15 참조 | — |
| AJ21 | §15 참조 | — |
| AJ22 | 상태 조회는 `codexCheck:'local'` | 네트워크 refresh로 인한 timeout 위험 |
| AJ23 | in-place에서 `env`·`port`·`nodePath`는 old 값 유지 | 서비스 env 오염 방지 |
| AJ24 | 잠금은 재진입(context 토큰)과 stale 1회 회수 | `switch`·`reapply` 재귀, 프로세스 비정상 종료 |
| AJ25 | 서버용 단일 진입점 `lib/management/mcp-api.mjs` | import 지점을 하나로 |
| AJ26 | 코어 제거는 `operations.uninstallPrepared`에서 하고, 그다음 `runMcpStep` | `~/.arc` rmdir 순서 |
| AJ27 | 생성 연쇄: `build-mcp` → `update-runtime-assets` → `update-manifest` | drift 검사 체계 |
| AJ28 | 측정은 임시 측정 서버를 CLI 인자로만 연결하고 사용자 설정을 바꾸지 않음 | 사용자 환경 보존 |
| OJ1–OJ8 | §15 Builder check 참조 | — |

## 변경 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-16 09:47 이전(문서 커밋 직전) | initial | 전체 | 최초 승인(OJ4–OJ8 포함) |
| v2 | 2026-12-16 10:40 KST | contract | T3 | Gemini CLI를 실행할 수 없을 때 R6을 미확인으로 두고 진행(AC-21, §12) |
| v3 | 2026-12-16 16:05 KST | contract | Final follow-up | 최종 Reviewer F1: AJ19 확장이 확장 대상 홈만 검사하고, 불완전한 확장 대상 홈은 건너뛰고 경고(§8) |
