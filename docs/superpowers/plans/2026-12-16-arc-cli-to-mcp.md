# ARC 런타임 MCP 전환 1단계 Implementation Plan

> Implementer는 `~/.claude/skills/arc/references/test-driven-development.md`를 따르고 Git 상태를 바꾸지 않습니다. 커밋은 Orchestrator가 task를 수용한 뒤 task마다 focused commit 하나로 만듭니다. 단계는 체크박스(`- [ ]`)로 추적합니다.

**Goal:** 런타임 코어를 `~/.arc/runtime/` 한 곳으로 옮겨 MCP 서버와 CLI가 함께 쓰게 합니다. 입구 `command`·`cli`를 TypeScript로 옮기고, MCP 관리 도구 4개와 `observe` 대기 한도표를 추가합니다.

**Architecture:** 설치기는 코어를 `applyTransaction`으로 원자적으로 게시하고, 홈에는 코어를 import하는 입구 shim만 둡니다. MCP 서버는 코어를 직접 import하고 호출마다 config를 다시 읽습니다. 관리 도구는 `config.packageRoot/lib/management/mcp-api.mjs`를 import하고, 공용 파일 잠금으로 TUI와 직렬화합니다.

**Tech Stack:** Node >=22 ESM, TypeScript 7.0.2(`devDependencies` 고정), vendored fastmcp, `node:test`

**Spec:** `docs/superpowers/specs/2026-12-16-arc-cli-to-mcp-design.md` (v2 SHA-256 `7ba26773ca80001a444239d52d0da9bc21163d1a7fb0b48933601edc13341782`. v1 SHA-256 `f50d2316fe08dc1b402c8079bf76d361cc2d6951c7c1e616530d4cebcaf84ba8`. 2026-12-16 승인본 `2e12b280216b9774c94f3f2910e69028cd9e98ec95ede466f11c8180295281a6`에 OJ4–OJ8 수정분을 더한 판)

**기준:** `feat/runtime-mcp-core` @ `b2fd168f577dc7fd8aff8dad1c52305de6f69ac1` (v0.8.1)

## Global Constraints

- 코어 위치: `path.join(userHome,'.arc','runtime')`, 디렉터리 모드 0700(§5.1). 파일 쓰기는 `composeStaticArcSkillTree` 규칙을 따릅니다.
- `core.json` 스키마: `{schema:1, packageVersion, runtimeHash:"sha256:<hex>", policyHash:"sha256:<hex>", files:{<rel>:"sha256:<hex>"}}`(§5.1)
- 입구 shim 바이트는 §5.2 템플릿 그대로입니다. `<CORE_CLI_URL>` = `pathToFileURL(path.join(userHome,'.arc','runtime','cli.mjs')).href`
- 관리 잠금: `~/.arc/management.lock`. `open(…,'wx',0o600)`로 만들고, 내용은 `{"schema":1,"pid":<int>,"holder":"tui|mcp","operation":"<kind>","startedAt":"ISO"}`(§5.8)
- `OBSERVE_WAIT_LIMIT_MS`의 초깃값은 `{claude: 0, codex: 0, gemini: 0, grok: 0}`이고 Grok은 항상 0입니다. 공식은 `min(590000, floor(0.9 × 성공한 최대 단계 ms / 1000) × 1000)`입니다(§5.10).
- `arc_watch_events` 상한은 직렬화한 `result` 100,000자, `tail`은 0..200(기본 20)입니다.
- 서버 오류 코드(신규): `runtime_version_mismatch`, `management_unavailable`, `management_threw`. deny(신규): `management_busy`, `configure_fingerprint_mismatch`, `configure_input_invalid`. 설치 오류 코드: `ARC_RUNTIME_CORE_BUSY`, `ARC_MANAGEMENT_BUSY`(§5.7)
- 기존 16개 MCP 도구의 입출력은 바꾸지 않습니다. 예외는 `arc_observe` 한도 거부에 `limitMs`를 더하는 것뿐입니다. `ENV_WHITELIST`, 등록 timeout, `lib/tui/*`, `lib/cli/root.mjs`, `bin/*`, `package.json`도 바꾸지 않습니다(§11 no change 행).
- 생성 연쇄 순서는 `node scripts/build-mcp.mjs` → `node scripts/update-runtime-assets.mjs` → `node scripts/update-manifest.mjs`이고, 소스를 바꾼 task가 끝날 때 실행합니다(AJ27).
- 모든 테스트 명령은 `node --test <file>`로 직접 실행합니다. `npm test`는 쓰지 않습니다. 네이티브 safe-fs(`build/native`)가 없으면 Tester는 환경 차단으로 보고합니다.
- `tests/node/run-suites.mjs:5`가 직렬로 지정한 `role-bridge-run.test.mjs`·`role-routing-dispatch.test.mjs`는 별도 명령에서 `--test-concurrency=1`로 실행합니다.

## Review Focus

1. **런타임 바이트는 같고 `packageVersion`만 바뀐 릴리스**: 코어가 `unchanged`로 판정되면 `core.json.packageVersion`이 옛 값으로 남습니다. 그러면 서버가 재시작 뒤에도 계속 `runtime_version_mismatch`를 돌려줍니다. 사용자는 업그레이드 뒤 MCP가 정상 동작하기를 기대합니다. 테스트는 T3 `runtime-core` "packageVersion만 다르면 unchanged가 아님"입니다(OJ5).
2. **공백·따옴표·비ASCII가 든 홈 경로**: shim URL이 깨지면 CLI 예비 경로가 사라집니다(AG1). 테스트는 T3 `runtime-installed-entry`의 `"arc home '$ (installed)-"` 홈에서 shim으로 실행하는 것입니다.
3. **TUI 업그레이드의 자식 프로세스**: `executeOperation(kind 'update')`는 자식 `arc-upgrade`를 띄우고, 자식이 다시 `executeOperation`과 `guarded`를 부릅니다(`lib/management/update.mjs:124`, `:118`, `:39`, `:55`). 부모가 잠금을 쥐고 있으면 업그레이드가 자기 자신 때문에 `ARC_MANAGEMENT_BUSY`가 됩니다. 테스트는 T5 `management-lock` "update 자식 경로 교착 없음"입니다(OJ4).
4. **config를 쓰는 도중 서버가 읽음**: in-place apply가 `config.json`을 쓰는 동안 다른 세션의 런타임 도구 호출이 읽으면 파싱이 실패할 수 있습니다. 이때는 시작 시 config로 동작해야 하고 오류를 내면 안 됩니다. 테스트는 T4 `mcp-tools` "readConfig 실패 시 시작 config 사용"입니다.
5. **존재하지 않는 `cwd`나 읽을 수 없는 `cwd`로 `arc_watch_events` 호출**: `resolveScope`가 예외를 던지면 `management_threw` serverError로 돌려줘야 하고 서버가 멈추면 안 됩니다. 테스트는 T6 `mcp-watch` "잘못된 cwd"입니다.

---

## 의존 그래프와 직렬화

T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 (모두 직렬)

- 논리적 의존: T2→T3(코어 해시는 생성물 기준, §12), T3→T4(`core.json` 형식과 parity 테스트), T3→T5(`operations.mjs` 공유), T4·T5→T6(§12 "6은 4와 5에 의존"), T6→T7(`mcp-api.mjs`·`management.mts`·`server.mts` 공유), T1·T6·T7→T8(문서가 한도·도구를 서술)
- T4와 T5는 서로 논리적 의존이 없습니다. 그래도 둘 다 생성물 `MANIFEST.sha256`을 다시 만들므로 같은 파일을 쓰게 되어 직렬로 실행합니다. 두 task의 순서는 바꿀 수 있습니다.
- T1과 T4·T6·T7은 `src/mcp/tools.mts`와 `lib/mcp/tools.mjs`를 공유합니다. T2와 T3은 `lib/runtime/*.mjs`, `shared/skill/runtime/*`, `tests/node/runtime-versions.test.mjs`의 `baselineHash`, `tests/node/fixtures/installed-layout-golden.json`을 공유합니다.
- 결론: 모든 task가 `MANIFEST.sha256`(`MANIFEST.sha256:114,123,165,260,285`)을 바꾸므로 병렬로 실행할 수 있는 task가 없습니다. 첫 ready batch는 T1 하나입니다.

---

### Task 1: `observe` 대기 한도 실측과 한도표

**목표:** 플랫폼별 대기 한도를 실측해 상수로 고정합니다. `arc_observe`는 한도 이하이면 실행하고, 한도를 넘으면 `limitMs`를 넣어 거부합니다(§5.10, AC-15, §6.2).

**Files:**
- Modify: `src/mcp/tools.mts` (상수, 주석, 거부 규칙, `createToolHandler` 옵션)
- Modify(생성물): `lib/mcp/tools.mjs`, `MANIFEST.sha256`
- Test: `tests/node/mcp-tools.test.mjs`
- No change: 측정용 임시 MCP 서버와 스크립트는 저장소 밖 임시 디렉터리에만 두고 커밋하지 않습니다.

**Interfaces:**
- Produces: `export const OBSERVE_WAIT_LIMIT_MS: Readonly<Record<Platform, number>>` (`src/mcp/tools.mts`). `createToolHandler({..., observeWaitLimitMs = OBSERVE_WAIT_LIMIT_MS})`. 거부 결과는 `{workflowId, decision:'deny', reasonCode:'mcp_long_wait_unsupported', message, limitMs}`
- 메시지 문자열은 `` `Use the CLI path for observe with waitMs > ${limitMs}.` ``입니다. 한도가 0이면 기존 문구와 바이트가 같습니다(PJ3).

**실행 주체와 승인:** 측정은 Implementer가 합니다. 결과가 코드 상수가 되기 때문입니다. Orchestrator는 측정을 시작하기 전에 사용자에게 다음 승인을 받습니다.
- (a) 로그인된 `claude`·`codex`·`gemini` CLI의 비대화형 실행. 사용량이 소모됩니다.
- (b) 네트워크 사용
- (c) 127.0.0.1 임시 포트에서 측정 서버 실행
- (d) 임시 cwd 안에 `.gemini/settings.json` 같은 작업 공간 설정 생성

사용자 설정 파일(`~/.claude*`, `~/.codex/config.toml`, `~/.gemini/settings.json` 등)은 바꾸지 않습니다(AJ28). 승인이 없거나 일부만 있으면 해당 플랫폼은 0으로 두고 "미측정(승인 없음)"으로 기록합니다. 보류하지 않습니다(§12 첫 보류 조건).

- [x] **Step 1: 실패 테스트 작성** (`tests/node/mcp-tools.test.mjs`)
  - 기존 `observe waitMs>0 denied without runtime call`(`:343`)을 `observe waitMs above limit denied with limitMs`로 바꿉니다. 단언은 다음과 같습니다.
    - `observeWaitLimitMs:{claude:1000,...}`일 때 `waitMs:1001`이면 `exitCode 2`, `result.reasonCode==='mcp_long_wait_unsupported'`, `result.limitMs===1000`이고 `loadRuntime` 호출이 0회입니다.
    - `waitMs:1000`이면 런타임을 1회 호출합니다.
  - `unmeasured platform denies every positive waitMs`: 기본 한도(`OBSERVE_WAIT_LIMIT_MS`, 측정 전 0)에서 `waitMs:1`이 `limitMs:0`으로 거부됩니다. 측정 뒤에는 0인 플랫폼으로 단언합니다(grok).
  - `OBSERVE_WAIT_LIMIT_MS is frozen and grok is 0`: `Object.isFrozen`, 키 집합이 `PLATFORMS`와 같음, `grok===0`, 모든 값이 `0..590000` 범위의 정수이고 1000의 배수
  - `long observe does not block other calls`: 가짜 런타임의 `observe`가 200 ms 타이머를 await하는 동안 동시에 보낸 `arc_status`가 먼저 끝납니다(§6.2).
- [x] **Step 2: 실패 확인.** Run: `node --test tests/node/mcp-tools.test.mjs`. Expected: 위 4개 FAIL(`observeWaitLimitMs`, `OBSERVE_WAIT_LIMIT_MS` 미정의)
- [x] **Step 3: 구현.** `src/mcp/tools.mts`에 상수와 규칙을 넣습니다. 규칙은 `toolName==='arc_observe' && Number.isInteger(waitMs) && waitMs > limits[platform]`이면 deny입니다. `waitMs`가 0이거나 없으면 지금처럼 처리합니다.
- [x] **Step 4: 실측** (Implementer, 승인 범위 안에서)
  - 저장소 밖 임시 디렉터리에 `vendor/fastmcp`로 streamable HTTP MCP 서버를 둡니다. 도구는 `sleep(ms)` 하나입니다. ARC 등록과 같은 전송 방식을 써서 기본 timeout을 그대로 잽니다(NG4).
  - 연결 방법
    - Claude: `claude -p --mcp-config <tmp>.json --strict-mcp-config --allowedTools mcp__probe__sleep "<prompt>"`
    - Codex: `codex exec -c 'mcp_servers.probe.url="http://127.0.0.1:<port>/mcp"' "<prompt>"`. timeout 관련 `-c`는 넣지 않습니다.
    - Gemini: 임시 cwd에 `.gemini/settings.json`을 두고 `gemini -p "<prompt>" --allowed-mcp-server-names probe`
  - 단계: 15s, 30s, 55s, 90s, 180s, 300s, 590s. 단계마다 별도 foreground 명령으로 차례로 실행하고, 첫 실패에서 그 플랫폼의 측정을 멈춥니다.
  - 성공 판정: 도구 결과가 모델에 도착하고, 서버 로그에 요청 완료가 기록됩니다.
  - 실행 도구의 명령당 시간 한도가 단계 시간과 CLI 부가 시간보다 짧으면 그 단계는 "미확인(실행 환경 한도)"으로 기록하고 실패로 세지 않습니다. 공식에는 성공 단계만 씁니다(PJ4).
- [x] **Step 5: 상수와 주석 반영.**
  - 계산 예: 최대 성공 300s → 270000, 590s → 531000, 15s → 13000, 성공 없음 → 0
  - 주석 형식: `// Measured <YYYY-MM-DD>: claude <CLI version> ok<=<s>s first-fail=<s>s|none; codex …; gemini …; grok unsupported (0).` 미측정이나 미확인 사유도 같은 줄에 적습니다.
  - Step 1의 `unmeasured` 테스트를 실제 0인 플랫폼으로 맞춥니다.
- [x] **Step 6: 생성물.** `node scripts/build-mcp.mjs` → `node scripts/update-manifest.mjs`. `lib/runtime`이 바뀌지 않았으므로 `update-runtime-assets`는 `--check`만 실행합니다.
- [x] **Step 7: 통과 확인.** `node --test tests/node/mcp-tools.test.mjs tests/node/mcp-build.test.mjs`, `node scripts/build-mcp.mjs --check`, `node scripts/update-manifest.mjs --check`. Expected: 모두 통과, `mcp build: verified`

**수용 기준:** AC-15. §6.2 비차단 테스트가 통과하고, 측정 기록이 주석에 있습니다. 측정하지 않은 플랫폼은 0이고 Grok은 0입니다. AC-16과 AC-20 중 MANIFEST·lib/mcp 부분도 이 task에서 확인합니다.

**바뀐 것을 고정하는 소비자:**
- `tests/node/mcp-tools.test.mjs:343-353`(기존 거부 테스트), `:418-422`(deny 형태)
- `lib/mcp/tools.mjs`는 `scripts/build-mcp.mjs --check`가 비교하고(`scripts/build-mcp.mjs:40-51`), `MANIFEST.sha256:123`이 해시를 고정합니다.
- `tests/node/mcp-build.test.mjs:48`(커밋된 생성물 check)

**관련 테스트:** `mcp-tools`(바뀐 모듈을 직접 실행), `mcp-build`(생성물 check)

**필수 검사:** 위 2개 테스트 파일, `build-mcp --check`, `update-manifest --check`

**Tester:** 필요합니다(task mode, fresh). Tester는 측정을 다시 하지 않고 주석 기록과 공식 계산을 검산합니다.

**보류:** 승인을 기다리는 동안 Step 4만 대기하고 Step 1-3은 진행합니다. 측정 서버를 붙일 수 없는 플랫폼은 0으로 두고 미확인으로 기록합니다(§12).

**진행 기록 (2026-12-16):** 완료. 실측 최대 성공은 claude 55s(첫 실패 90s), codex 180s(첫 실패 300s)이고 한도는 49000과 162000입니다. gemini는 CLI가 계정 정책으로 실행을 거부해 미측정(0)입니다. `mcp-tools`·`mcp-build` 26개와 두 `--check`가 통과했고, Tester가 모든 기준을 proven으로 판정했습니다.

---

### Task 2: runtime 입구 TS 이전과 빌드

**목표:** `src/runtime/command.mts`·`cli.mts`를 원본으로 삼습니다. 생성물 `lib/runtime/command.mjs`·`cli.mjs`는 위치, 이름, export 집합, 동작을 그대로 유지합니다(§7, G3).

**Files:**
- Create: `src/runtime/command.mts`, `src/runtime/cli.mts`, `tsconfig.runtime.json`
- Modify: `scripts/build-mcp.mjs`
- Modify(생성물): `lib/runtime/command.mjs`, `lib/runtime/cli.mjs`, `shared/skill/runtime/command.mjs`, `shared/skill/runtime/cli.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Test: `tests/node/mcp-build.test.mjs`, `tests/node/runtime-cli.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash` 갱신), `tests/node/mcp-tools.test.mjs`(명령 집합 동등성)
- No change: `lib/installer/runtime-assets.mjs`, `scripts/update-runtime-assets.mjs`(§11)

**Interfaces:**
- Produces:
  - `tsconfig.runtime.json` = `{compilerOptions:{strict:true,module:"nodenext",moduleResolution:"nodenext",target:"es2023",allowJs:true,checkJs:false,rootDirs:["src/runtime","lib/runtime"],types:["node"],declaration:false,newLine:"lf"},include:["src/runtime/*.mts"]}`
  - `src/runtime/command.mts`에 export하지 않는 상수 `const COOPERATIVE_COMMANDS = ['init','record','status','reconcile','prepare','result'] as const`, `const ROUTING_COMMANDS = ['routing-status','prepare-dispatch','run-dispatch','observe','resume','cancel','cleanup-dispatches','start-host-service'] as const`, `const HANDOFF_RECORD_COMMANDS = ['write','save-revision'] as const`를 둡니다(`lib/runtime/command.mjs:89-90`, `:14`). export 집합은 `['runWorkflowCommand']` 그대로입니다.
- `scripts/build-mcp.mjs`:
  - 프로젝트 순서는 mcp(기존 그대로), 그다음 runtime입니다.
  - runtime은 임시 outDir로 컴파일합니다. rootDirs 때문에 outDir 안 공통 루트 기준 경로(예: `<tmp>/src/runtime/<name>.mjs`)에서 `src/runtime/*.mts`에 대응하는 `.mjs`만 `lib/runtime/`에 복사합니다. `--check`이면 비교만 하고, "has no source" 검사는 runtime에 적용하지 않습니다.
  - 출력 문구 `mcp build: verified|generated`는 그대로입니다.
  - `tsconfig.runtime.json`이 없으면 빌드가 실패합니다(PJ5).

- [x] **Step 1: 실패 테스트 작성**
  - `mcp-build.test.mjs`
    - fixture(`:21-40`)에 `tsconfig.runtime.json`, `src/runtime/entry.mts`(`import {neighbor} from './neighbor.mjs'`), `lib/runtime/neighbor.mjs`, `lib/runtime/entry.mjs`를 더합니다.
    - 새 테스트 `runtime check detects edited lib/runtime output`: 생성물이 다르면 `/entry\.mjs.*differs/`
    - 새 테스트 `runtime JS neighbor without source is allowed`: `--check`가 status 0
    - 새 테스트 `runtime output keeps relative import specifier`: 생성물에 `'./neighbor.mjs'`가 그대로 있음
  - `runtime-cli.test.mjs` 새 테스트
    - `generated entry export sets are unchanged`: `Object.keys(await import('../../lib/runtime/command.mjs')).sort()` → `['runWorkflowCommand']`, `cli.mjs`도 같음
    - `bridge child guard message bytes are unchanged`: `ARC_BRIDGE_CHILD=1` env로 `routing-status`를 실행하면 exit 2이고, 출력 `message === 'Routing commands are not available inside a bridge child.'`(§9)
  - `mcp-tools.test.mjs` 새 테스트 `TOOLS command set equals runtime command set`(AJ20)
    - `src/runtime/command.mts`에서 세 상수 배열을 정규식으로 추출해 `{...COOPERATIVE, ...ROUTING, 'handoff-record write', 'handoff-record save-revision'}`를 만들고, `new Set(TOOLS.map(t=>t.args.join(' ')))`와 같은지 단언합니다.
    - 각 명령을 `runWorkflowCommand`에 옵션 없이 넣었을 때 출력에 `Expected workflow command`·`Expected handoff-record write`가 없어야 합니다.
- [x] **Step 2: 실패 확인.** `node --test tests/node/mcp-build.test.mjs tests/node/runtime-cli.test.mjs tests/node/mcp-tools.test.mjs`. Expected: 새 테스트 FAIL
- [x] **Step 3: 구현.**
  - `.mts` 원본은 지금 JS와 의미를 1:1로 옮깁니다. 중간의 `import`(`command.mjs:80`)는 상단으로 옮겨도 됩니다. 메시지 문자열 바이트는 바꾸지 않습니다.
  - `build-mcp.mjs`를 확장합니다.
- [x] **Step 4: 보류 조건 확인.** 생성된 `lib/runtime/command.mjs`·`cli.mjs`의 import 지정자가 `./bootstrap.mjs`, `./command.mjs` 같은 상대 형식이 아니거나, 생성물을 다른 경로에 두어야 하면 즉시 멈추고 Orchestrator에 보고합니다(§12 보류 조건).
- [x] **Step 5: 생성물.**
  - `node scripts/build-mcp.mjs` → `node scripts/update-runtime-assets.mjs` → `node scripts/update-manifest.mjs`
  - `node tests/node/fixtures/installed-layout.mjs --diff`의 차이가 `skills/arc/runtime/cli.mjs`·`command.mjs` 해시뿐인지 확인한 뒤 `--write`를 실행합니다.
  - `tests/node/runtime-versions.test.mjs:11`의 `baselineHash`를 새 `cooperativeVersions().runtimeHash`로 갱신합니다.
- [x] **Step 6: 통과 확인.** 필수 검사를 모두 실행합니다.

**수용 기준:** AC-16, AC-2(기존 `runtime-cli`·`runtime-installed-entry` 통과), AC-17 중 명령 집합 부분, AC-18(§9 가드 바이트), AC-20(이 task의 생성물)

**바뀐 것을 고정하는 소비자:**
- `MANIFEST.sha256:165`(`lib/runtime/cli.mjs`), `:285`(`shared/skill/runtime/cli.mjs`)와 command 행
- `tests/node/runtime-versions.test.mjs:11,26-37`(`baselineHash`, 두 디렉터리 해시)
- `tests/node/fixtures/installed-layout-golden.json`(`tests/node/fixtures/installed-layout.mjs:51`이 `plan.generated.skill`을 해시)
- `tests/node/runtime-installed-entry.test.mjs:13`(`shared/skill/runtime` 복사본 실행)
- `tests/node/runtime-cli.test.mjs:39`(`lib/runtime/cli.mjs` 실행)
- `tests/node/runtime-assets.test.mjs:25,39`(인벤토리와 생성기)
- `tests/node/mcp-build.test.mjs:21-40`(fixture)

**관련 테스트:** `mcp-build`, `runtime-cli`, `runtime-installed-entry`, `runtime-versions`, `runtime-assets`, `installed-layout-golden`, `mcp-tools`. 바뀐 모듈을 실행하거나, 바뀐 파일을 해시·골든으로 읽거나, 계약 갱신이 필요한 테스트입니다.

**필수 검사:** 위 7개 파일, `build-mcp --check`, `update-runtime-assets --check`, `update-manifest --check`

**Tester:** 필요합니다(task mode). 이 task는 빌드 설정을 바꾸므로 위험이 높습니다.

**보류:** rootDirs 빌드가 생성물 위치나 import 지정자를 바꾸면 이 task를 멈춥니다(§12). TS 7.0.2에서 `rootDirs`·`allowJs`가 다르게 동작하면 Step 2-4에서 드러납니다.

**진행 기록 (2026-12-16):** 완료. 필수 검사 66개 테스트와 세 `--check`가 통과했습니다. Tester가 옛 구현과 입력 84건, handoff-record 성공 경로 2건의 출력 바이트와 종료 코드가 같고 컴파일 실패 시 두 출력이 보존됨을 확인해 모든 기준을 proven으로 판정했습니다. `baselineHash`는 `sha256:da49c40f…62d2`입니다. 관찰: `tsconfig.runtime.json`에 `rootDir`가 없어, `src/runtime`이 `lib/runtime`의 JS를 하나도 import하지 않게 되면 TS5011로 빌드가 멈춥니다. 이번 단계에는 해당하지 않으며 이후 TS 이전 단계에서 다룹니다.

---

### Task 3: 런타임 코어 게시·설치·업그레이드·제거와 AJ19 확장

**목표:** 설치는 `~/.arc/runtime`을 게시하고 홈에는 shim만 둡니다. 코어가 `unchanged`이면 다시 쓰지 않습니다. lease가 있으면 `ARC_RUNTIME_CORE_BUSY`로 막고, 버전이 섞이면 나머지 설치 홈을 자동으로 함께 갱신합니다. 마지막 홈을 제거하면 코어도 제거합니다. marker는 코어 기준으로 검증합니다(§5.1-5.3, §8).

**Files:**
- Create: `lib/installer/runtime-core.mjs`, `tests/node/runtime-core.test.mjs`
- Modify: `lib/installer/plan.mjs`(`renderSkillPayload` `:34-40`, `buildInstallPlan` `:67-94`), `lib/installer/install.mjs`(`installTargets` `:5-28`), `lib/installer/upgrade.mjs`(`upgradeInstalledTargets` `:29-33`), `lib/installer/role-routing.mjs`(`:155-161` 수집 로직 공유와 `listActiveDispatches` export, `:210-216` 코어에서 읽기), `lib/runtime/role-routing.mjs`(`:107-110`), `lib/management/operations.mjs`(`prepareOperation` `:34-62`, `prepareCompositeOperation` `:79-120`, `executeOperation` install 분기 `:175-176`, composite install `:142`, `uninstallPrepared` `:159-165`)
- Modify(생성물): `lib/runtime/role-routing.mjs`를 따라 `shared/skill/runtime/role-routing.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/runtime-versions.test.mjs:11`(`baselineHash`)
- Modify(테스트): `tests/node/fixtures/installed-layout.mjs`(shim 정규화, PJ6), `tests/node/installed-layout-golden.test.mjs:74-90`, `tests/node/runtime-installed-entry.test.mjs`, `tests/node/install.test.mjs`, `tests/node/uninstall.test.mjs`, `tests/node/upgrade-harness.test.mjs`, `tests/node/role-routing-install.test.mjs`, `tests/node/role-routing-publish.test.mjs`
- No change: `lib/installer/transaction.mjs`, `manifest.mjs`, `skill-sources.mjs`, `uninstall.mjs`, `lib/runtime/bootstrap.mjs`, `role-supervisor.mjs`, `lib/management/update.mjs`(§11)

**Interfaces:**
- Produces (`lib/installer/runtime-core.mjs`, §5.3 표 그대로)
  - `runtimeCoreRoot(userHome): string`
  - `renderRuntimeEntry(userHome): Buffer`
  - `buildRuntimeCorePlan({payload,userHome,safeFs}): {root, files:Map<string,Buffer>, manifest, snapshot:Map, managedPaths:[root], externalPaths:[], current:{state:'absent'|'ready'|'invalid', manifest:object|null}, unchanged:boolean}`
    - `files`는 `shared/skill/runtime/` 페이로드의 상대 경로와 바이트에 `core.json`을 더한 것입니다.
    - `core.json` 바이트는 `JSON.stringify(manifest,null,2)+'\n'`이고 `files` 키는 정렬합니다(PJ7).
    - `unchanged`는 OJ5를 따릅니다. 현재 코어가 ready이고 직렬화한 `core.json` 바이트가 같을 때만 true입니다.
  - `runtimeCoreExpansion({corePlan,plannedHomes,installedHomes}): {expandedHomes:string[]}`
  - `publishRuntimeCore(corePlan,{safeFs,signal,hooks,leaseHomes,runtimePlatforms}): Promise<{status:'unchanged'|'published'}>`
    - lease 오류는 `TargetConfigurationError`이고 `code:'ARC_RUNTIME_CORE_BUSY'`, `activeDispatches:string[]`를 답니다.
    - `~/.arc`가 없으면 0700으로 만듭니다(PJ8).
  - `removeRuntimeCoreIfUnused({userHome,safeFs,installedHomes}): {status:'removed'|'kept'|'absent'}`
  - `readRuntimeCore(userHome): {state:'ready'|'missing'|'invalid', manifest:object|null}` (동기)
- Produces (`lib/installer/role-routing.mjs`): `export async function listActiveDispatches(homes,runtimePlatforms): Promise<Array<{home,dispatchId,state}>>`. `assertNoActiveMovingDispatches`(`:155`)가 이 함수를 씁니다.
- Changes: `installTargets(plans,{safeFs,signal,hooks,platforms,leaseHomes,runtimePlatforms})`
  - `runtimeCore`가 있는 plan이 하나라도 있으면 모든 plan의 `runtimeCore.manifest`가 같은지 확인합니다. 다르면 전부 `failed`입니다. 그다음 `publishRuntimeCore(plans[0].runtimeCore,…)`를 한 번 실행하고, 실패하면 전부 `failed`로 두며 `error.code`를 보존합니다.
  - `runtimeCore`가 없는 plan만 있으면 게시를 건너뜁니다(PJ9).
- Produces (prepared): `prepared.runtimeCoreExpansion = {fromVersion:string, toVersion:string, platforms:string[]}`
  - `fromVersion`은 `current.manifest?.packageVersion`이고, 없으면 `'legacy'`(absent) 또는 `'invalid'`입니다(PJ10).
  - 요약 한 줄은 `Shared ARC runtime <from> → <to>: also updating <platforms> with their current settings`입니다. standalone이면 원래 대상 첫 plan의 `summary`에, composite이면 `prepared.summary`에 넣습니다(PJ11).
- `operations.mjs`의 내부 helper `installedArcHomes(context): string[]`(export하지 않음)는 `resolveTargets(context)` 대상 중 `<home>/skills/arc`가 디렉터리인 홈입니다(§5.3).

- [x] **Step 0: R6 샌드박스 읽기 사전 확인** (Implementer. 구현 전에 하는 위험 의존성 확인. `arc_tester`는 Codex bridge라 자기 샌드박스 안에서 돌아 각 호스트의 기본 샌드박스를 잴 수 없음)
  - Orchestrator가 먼저 받을 사용자 승인
    - (a) 로그인된 `claude`·`codex`·`gemini` CLI를 각자 기본 샌드박스로 비대화형 실행. 네트워크 사용 포함
    - (b) `~/.arc/runtime`이 없을 때만 그 경로를 임시로 만들고 확인 뒤 지움. 이미 있으면 건드리지 않고 Orchestrator에 반환
  - 절차
    - T2 커밋 기준 `shared/skill/runtime/` 사본으로 `~/.arc/runtime`을 만들고, 임시 홈 `<tmp>/skills/arc/runtime/cli.mjs`에 §5.2 템플릿 shim을 둡니다.
    - 각 호스트에 `node <tmp>/skills/arc/runtime/cli.mjs status --cwd <tmp git repo> --workflow r6-probe` 실행을 지시합니다.
    - 판정: JSON 한 줄이 출력되면 허용(hold 결과도 허용으로 봄). `ERR_MODULE_NOT_FOUND`, `EPERM`, `EACCES`, 샌드박스 거부 메시지이면 거부입니다.
    - 결과를 호스트별로 기록하고 만든 경로를 지웁니다.
  - 보류: 어느 지원 호스트라도 거부되면 T3을 멈추고 Orchestrator에 보고합니다. O2 재판단이 필요합니다(§12).
- [x] **Step 1: 실패 테스트 작성** (`tests/node/runtime-core.test.mjs`. 임시 `userHome`, 네이티브 safeFs, `ARC_MCP_SYSTEM=off`)
  - `install publishes full core with valid core.json and home keeps only the entry shim`(AC-1)
    - `~/.arc/runtime`의 파일 집합이 `shared/skill/runtime/` 파일 집합에 `core.json`을 더한 것과 같습니다.
    - `readRuntimeCore(userHome).state==='ready'`, `manifest.runtimeHash`가 `cooperativeVersions().runtimeHash`와 같고, 디렉터리 모드가 0o700입니다.
    - `<home>/skills/arc/runtime`에는 `cli.mjs`만 있고, 그 바이트가 `renderRuntimeEntry(userHome)`와 같습니다.
  - `unchanged core keeps directory identity`(AC-3): 같은 패키지로 두 번 설치해도 `fs.statSync(root).ino`가 같고 `publishRuntimeCore`가 `{status:'unchanged'}`를 돌려줍니다.
  - `packageVersion-only change is not unchanged`(Review Focus 1, OJ5): fixture 패키지의 `package.json` version만 바꾸면 `unchanged===false`이고, 게시 뒤 `core.json.packageVersion`이 새 값입니다.
  - `active lease blocks core change and leaves homes and core untouched`(AC-4): 비종결 lease fixture가 있을 때 결과가 모두 `failed`, `error.code==='ARC_RUNTIME_CORE_BUSY'`이고, 홈 트리와 코어의 바이트·ino가 실행 전과 같습니다. `messages`에 `Active bridge dispatches: <id>`가 있습니다.
  - `mixed version single-target install expands to other installed homes`(AC-5)
    - 코어 `packageVersion` `0.0.1`과 홈 2개(claude, codex) fixture에서 claude만 install하면, prepared plans에 codex upgrade plan이 있고 `runtimeCoreExpansion.platforms` deepEqual `['codex']`입니다.
    - 실행 뒤 codex의 `settings.toml`·`models.toml`·`limits.toml` 바이트가 실행 전과 같습니다.
    - 같은 버전이면 `expandedHomes`가 `[]`입니다.
    - 결합된 plan 집합이 `validatePlanSet`을 통과합니다(shell completion 정리가 중복되지 않음).
  - `legacy-only homes trigger expansion with fromVersion legacy`
  - `last home uninstall removes core; remaining home keeps it`(AC-6)
  - `manifest mismatch across plans fails every result`
- [x] **Step 2: 기존 테스트 수정**
  - `installed-layout.mjs:51`: `skills/arc/runtime/cli.mjs`이면 바이트가 `renderRuntimeEntry(home)`와 같은지 단언하고, 해시 대신 문자열 `"runtime-entry"`를 기록합니다(PJ6).
  - `installed-layout-golden.test.mjs:87-89`: 같은 키를 특별 처리합니다.
  - `runtime-installed-entry.test.mjs:13`
    - 홈에 shim을 두고 `"arc home '$ (installed)-"` 홈의 `.arc/runtime`에 코어를 둡니다(Review Focus 2).
    - `:40` drift 대상을 코어의 `command.mjs`로 바꿉니다.
    - import만 할 때 실행하지 않는 단언(`:44-47`)은 shim 경로로 유지합니다.
  - `upgrade-harness`: 레거시 홈(전체 사본)을 업그레이드하면 shim으로 바뀌고 코어가 게시됩니다(AC-7). 업그레이드는 확장하지 않습니다.
  - `role-routing-install`·`role-routing-publish`: 홈에 runtime 사본이 없어도 marker 게시와 검증이 코어 해시로 통과합니다(AC-7).
  - `install`·`uninstall`: 코어 게시와 제거 단언을 더합니다.
- [x] **Step 3: 실패 확인.** 관련 테스트를 실행합니다. Expected: 새 단언 FAIL
- [x] **Step 4: 구현.**
  - `runtime-core.mjs`를 만듭니다. 게시 순서는 §5.3의 ①-③입니다.
  - `plan.mjs`: `renderSkillPayload`에서 `runtime/` 키를 모두 지우고 `runtime/cli.mjs`=`renderRuntimeEntry(target.userHome)`를 넣습니다. `buildInstallPlan`에 `plan.runtimeCore`를 붙입니다.
  - `operations.mjs`
    - install과 composite install의 plans를 만든 뒤 `runtimeCoreExpansion`을 실행합니다. 확장이 필요하면 `collectInstalledState`와 `buildUpgradePlans`로 전체 plan을 만들고 `expandedHomes`에 해당하는 것만 고릅니다(§8 문자 그대로).
    - `executeOperation`과 `executeCompositeOperation`은 `installTargets`에 `leaseHomes:installedArcHomes(context)`와 `runtimePlatforms:context.runtimePlatforms`를 넘깁니다.
    - `uninstallPrepared`는 성공한 뒤 `removeRuntimeCoreIfUnused`를 실행합니다.
  - `upgrade.mjs`: `upgradeInstalledTargets`는 `leaseHomes = state.targets.map(e=>e.target.home)`와 `runtimePlatforms`를 넘깁니다.
  - `lib/installer/role-routing.mjs:210-216`: 플랫폼 반복 밖에서 `runtimeCoreRoot(context.userHome)`의 모듈과 `role-policy.json`을 한 번만 읽습니다.
  - `lib/runtime/role-routing.mjs:107-109`의 홈 runtime 읽기를 지우고, `:110`은 marker와 `versions`만 비교합니다.
- [x] **Step 5: 생성물.**
  - `node scripts/update-runtime-assets.mjs` → `node scripts/update-manifest.mjs`
  - `installed-layout.mjs --diff`를 확인한 뒤 `--write`를 실행합니다.
  - `baselineHash`를 갱신합니다. `role-routing.mjs`가 바뀌었기 때문입니다.
- [x] **Step 6: 통과 확인.** 필수 검사를 모두 실행합니다.

**수용 기준:** AC-1, AC-2, AC-3, AC-4, AC-5(`runtime-core`·`upgrade-harness` 부분), AC-6, AC-7, AC-20, AC-21(Step 0 기록)

**바뀐 것을 고정하는 소비자:**
- `tests/node/fixtures/installed-layout.mjs:51`(`plan.generated.skill` 해시)와 `installed-layout-golden.json`
- `tests/node/installed-layout-golden.test.mjs:74-90`(executeOperation install)
- `tests/node/runtime-installed-entry.test.mjs:13,40`
- `tests/node/runtime-versions.test.mjs:11`
- `MANIFEST.sha256:114`(`operations.mjs`)와 `lib/installer/*`·runtime 행
- `tests/node/management-operations.test.mjs:61,68`(MANIFEST 불변 단언)
- grep 근거: `skills/arc/runtime|runtimeHash|COOPERATIVE_RUNTIME_MODULES|runtime/cli\.mjs`가 `tests/node` 35개 파일에서 일치합니다. 이 중 T3 모듈을 실행하는지는 Tester가 읽어서 확인합니다.

**관련 테스트:** `runtime-core`(신규), `installed-layout-golden`, `runtime-installed-entry`, `runtime-cli`, `install`, `uninstall`, `upgrade-harness`, `role-routing-install`, `role-routing-publish`, `runtime-versions`, `runtime-assets`, `management-operations`

직렬 실행 후보: `role-routing-dispatch`, `role-bridge-run`. 위 grep에서 일치했고 홈 runtime·marker fixture를 읽을 가능성이 있습니다. 관련성이 확인되면 `--test-concurrency=1` 별도 명령으로 실행합니다.

추가 후보: `role-routing-anchor`, `upgrade-reapply`, `dispatch-lease-v2`, `gemini-install`, `grok-install`, `tui-app`. grep에서 일치했고, Tester가 읽어서 세 범주 중 하나에 해당하는지 확인합니다.

**필수 검사:** 위 관련 테스트, `update-runtime-assets --check`, `update-manifest --check`, `node scripts/check-installer-parity.mjs`

**Tester:** 구현 검증에 fresh task mode 하나가 필요합니다. Step 0(R6)은 Implementer가 측정하고, Tester는 남은 기록만 검토합니다. 설치·마이그레이션·데이터를 건드리므로 위험이 높습니다.

**보류:** R6 거부(Step 0)이면 T3 전체를 멈춥니다.

**v2 수정 (2026-12-16 승인)**
- 테스트 수정 범위 추가: `gemini-install`, `grok-install`, `tui-package-consumer`는 홈에 런타임 사본이 있다고 가정하므로 shim과 코어 구조에 맞춥니다. `tui-package-consumer`의 변조 검사는 코어의 `command.mjs`를 대상으로 바꿉니다.
- `tests/node/`의 그 밖의 테스트와 fixture는 승인된 설치 구조 때문에 실패할 때만 기대값을 고칩니다. 단언을 지우거나 약하게 만들지 않고, 고친 파일마다 이유를 보고합니다. 다른 이유로 실패하면 고치지 않고 보고합니다.
- T1 회귀 수정: `tests/node/platform-registry.test.mjs`의 하드코딩 검사에 `lib/mcp/tools.mjs`의 `export const OBSERVE_WAIT_LIMIT_MS = Object.freeze({` 한 줄만 예외로 등록합니다. 플랫폼별 실측값이라 registry에서 유도할 수 없기 때문입니다.
- 필수 검사 추가(바뀌는 모듈을 직접 쓰는 테스트, 병렬): `all-targets`, `anchor-flip`, `anchor-migration`, `capability-surfaces`, `composite-instructions`, `consumer`, `dispatch-lease-v2`, `gemini-bridge`, `gemini-composite`, `gemini-install`, `gemini-platform`, `grok-bridge`, `grok-composite`, `grok-install`, `grok-platform`, `hardcoding-residual`, `host-gemini-grok`, `install-mode-models-upgrade`, `install-mode-n-platform`, `install-mode-publication`, `install-mode-review-followup`, `install-mode-switch`, `install-mode-uninstall`, `install-mode`, `legacy-parity`, `legacy-profile-cleanup`, `management-status`, `manifest`, `mcp-lifecycle`, `npm-uninstall-consumer`, `npm-upgrade-consumer`, `package`, `plan`, `platform-registry`, `role-bridge-observe-wait`, `role-bridge-resume`, `role-routing-anchor`, `role-supervisor-descendants`, `shell-completion`, `targets`, `tui-package-consumer`, `upgrade-reapply`, `upgrade-snapshot-scope`
- 필수 검사 추가(직렬, `--test-concurrency=1`): `role-routing-dispatch`, `role-bridge-run`
- 테스트는 `ARC_MCP_SYSTEM=off` 환경에서 실행합니다(`tests/node/run-suites.mjs`와 같음).
- 알려진 실패: `plan.test.mjs`의 `preserves public rendering baseline` 8개는 `b2fd168f`부터 실패합니다. 고치지 않고 새 실패로 세지 않습니다.
- Step 0: Gemini CLI가 실행되지 않으면 "미확인"으로 기록하고 진행합니다. Claude나 Codex에서 거부되면 멈춥니다(spec v2).

**진행 기록 (2026-12-16, Orchestrator)**
- Step 0(R6): claude 2.1.348 허용, codex 0.178.0 허용(기본·workspace-write), gemini 0.74.0 미확인(계정 정책으로 CLI 실행 거부, v2에 따라 진행). 임시 `~/.arc/runtime` 제거, 사용자 설정 파일 해시 불변(`~/.claude.json`은 Claude Code가 평소 갱신하는 파일이라 원인 구분 못 함)
- 필수 검사: Implementer·Orchestrator·Tester(dispatch 7ecb745d) 모두 통과. 병렬 실패 0, 직렬 실패 0, 생성물 검사 3종 통과. 목록 밖 `tui-app`, `composite-live`, `mcp-tools`, `mcp-build`도 Orchestrator 실행으로 통과
- 구현 결정: `renderRuntimeEntry`는 경로의 `'`를 `%27`로 바꿈(작은따옴표가 없으면 §5.2 템플릿과 바이트 같음). 코어 plan에 `target:{platform:'runtime-core'}`를 붙여 기존 fault hook과 호환
- 남은 위험: composite install의 AJ19 확장 경로는 실행 테스트 없이 코드로만 확인(최종 Reviewer 점검 항목). 코어 게시 뒤 홈 트랜잭션이 실패하면 코어는 새 버전으로 남음(§5.3 순서대로)
- TDD: Implementer가 구현을 먼저 작성함. 구현 전 코드 사본에서 새 테스트 9개 모두 실패함을 따로 확인

---

### Task 4: MCP 서버 코어 로더와 config 재읽기

**목표:** 서버는 홈 경로를 import하지 않고 코어만 import합니다. 호출마다 config를 다시 읽고, 코어 상태를 4단계 순서로 검사합니다(§5.5, AC-8, AC-9).

**Files:**
- Modify: `src/mcp/config.mts`(`McpConfig.packageRoot?: string`, `runtimeCorePaths`), `src/mcp/tools.mts`(`createRuntimeLoader` `:115-131`, `createToolHandler` `:209`~, 코어 검사), `src/mcp/server.mts`(`:158-172` `readConfig` 연결)
- Modify(생성물): `lib/mcp/config.mjs`, `lib/mcp/tools.mjs`, `lib/mcp/server.mjs`, `MANIFEST.sha256`
- Test: `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-env.test.mjs`

**Interfaces:**
- Produces
  - `runtimeCorePaths(userHome): {root:string; cli:string; manifest:string}` (`config.mts`)
  - `readRuntimeCoreState(userHome): {state:'ready'|'missing'|'invalid'; manifest:CoreManifest|null}` (`tools.mts`). `lib/installer/runtime-core.mjs`의 `readRuntimeCore`와 같은 판정 규칙을 TS로 다시 구현합니다. 서버 사본에는 `lib/installer`가 없기 때문입니다(PJ12, `lib/management/mcp.mjs:62-76`).
  - `type RuntimeLoader = (() => Promise<RuntimeModule>) & {loadedRuntimeHash: () => string | null}`
  - `createRuntimeLoader({userHome, importModule?}): RuntimeLoader`. 프로세스당 한 번 import하고, 로드할 때 `core.json.runtimeHash`를 기억합니다.
  - `createToolHandler({readConfig: () => McpConfig, loadRuntime, readCore = readRuntimeCoreState, userHome, onCall?, cliOnly?, observeWaitLimitMs?})`
- 검사 순서(§5.5): `enabled===false` → `server_disabled`, `homes[platform]` 없음 → `platform_not_configured`, 코어 missing·invalid → `runtime_unavailable`, `packageVersion` 불일치 또는 로드 해시 불일치 → `runtime_version_mismatch`
  - 해시 비교는 `loadRuntime.loadedRuntimeHash?.()`가 null이 아닐 때만 합니다.
  - observe 한도와 cli-only deny는 지금처럼 `platform_not_configured` 뒤, 런타임 로드 전에 둡니다.
- `server.mts`: `readConfig = () => { const current = readMcpConfig(userHome).config; return current ? {...start, enabled: current.enabled, homes: current.homes, env: current.env, packageRoot: current.packageRoot} : start; }`. 포트와 토큰은 시작 시 값을 씁니다.

- [x] **Step 1: 실패 테스트 작성** (`mcp-tools.test.mjs`)
  - 기존 `runtime loader shares concurrent imports per home and keeps homes separate`(`:432`)를 `runtime loader imports the core cli once per process`로 바꿉니다. `importModule`이 받은 URL이 `pathToFileURL(<userHome>/.arc/runtime/cli.mjs)`이고 동시 호출에도 1회입니다.
  - `server never imports a home path`(AC-8): `importModule` 호출 인자에 `skills/arc/runtime`이 들어 있지 않습니다.
  - `core missing or invalid returns runtime_unavailable`, `core.json packageVersion or runtimeHash change returns runtime_version_mismatch`(AC-8): 로드 뒤 fixture `core.json`의 `runtimeHash`를 바꾸면 다음 호출이 mismatch입니다.
  - `config re-read: enabled false and added homes apply on next call`(AC-9)
  - `readConfig failure falls back to start config`(Review Focus 4)
  - `each tool matches direct CLI result with full status`(`:185`)와 `:49`·`:195`를 코어 fixture 기반으로 바꿉니다(AC-17 동등성). fixture는 T3의 `buildRuntimeCorePlan`과 `publishRuntimeCore`로 임시 `userHome`에 코어를 게시합니다.
  - `server core state agrees with installer readRuntimeCore`(PJ12 parity): 같은 fixture 5종(ready, missing, 해시 불일치, `files`에 없는 `.mjs`, 스키마 오류)에서 두 구현의 `state`가 같습니다.
  - `mcp-env.test.mjs`: `ENV_WHITELIST`가 변경 전 값 그대로이고, 다시 읽은 `env`가 화이트리스트 밖 키를 런타임 `io.env`에 넣지 않습니다.
- [x] **Step 2: 실패 확인.** `node --test tests/node/mcp-tools.test.mjs tests/node/mcp-env.test.mjs`
- [x] **Step 3: 구현.** 위 Interfaces대로 구현합니다.
- [x] **Step 4: 생성물.** `node scripts/build-mcp.mjs` → `node scripts/update-manifest.mjs`
- [x] **Step 5: 통과 확인.** 필수 검사를 실행합니다.

**수용 기준:** AC-8, AC-9(`mcp-tools` 부분), AC-17(동등성 유지)

**바뀐 것을 고정하는 소비자:**
- `tests/node/mcp-tools.test.mjs:12`(export 이름), `:49`, `:120`, `:150`, `:195`, `:345`, `:380`, `:391-392`, `:410`, `:420`, `:432-438`(`config`, `loadRuntime` 사용 지점)
- `lib/mcp/*.mjs`는 `build-mcp --check`, `MANIFEST.sha256:123` 등
- `src/mcp/server.mts:162`

**관련 테스트:** `mcp-tools`, `mcp-env`, `mcp-build`, `mcp-activity`·`mcp-auth`(`server.mjs`를 직접 실행하는지 Tester가 확인), `runtime-core`(parity 단언이 T3 모듈을 읽음)

**필수 검사:** 위 테스트, `build-mcp --check`, `update-manifest --check`

**Tester:** 필요합니다(task mode). 공용 인터페이스(`createRuntimeLoader`, `createToolHandler` 시그니처)를 바꾸기 때문입니다.

**보류:** 없습니다.

**v3 수정 (2026-12-16 승인)**
- 테스트 수정 범위 추가: `tests/node/mcp-activity.test.mjs`. 이 테스트는 코어 없이 가짜 로더로 서버를 띄우므로, 새 검사 순서(§5.5)에서는 로더에 닿기 전에 `runtime_unavailable`로 끝납니다. fixture가 `startArcMcpServer`에 `readCore` 가짜(ready 상태)를 넘기도록만 고치고 단언은 바꾸지 않습니다.

**진행 기록 (2026-12-16, Orchestrator)**
- 첫 Implementer 구현 뒤 `mcp-activity` 2개가 새 검사 순서 때문에 실패해 plan v3로 fixture 수정을 추가했고, 새 Implementer가 fixture만 고침
- 필수 검사: Implementer·Orchestrator·Tester(dispatch 0488fac6) 모두 150개 통과, 생성물 검사 2종 통과. Tester 기준 판정 모두 proven, 발견 없음
- 구현 결정: 서버 사본에 `lib/runtime`이 없어 `RUNTIME_CORE_MODULES`를 TS로 복제하고, parity 테스트가 `COOPERATIVE_RUNTIME_MODULES`와 같은지 단언. 다시 읽은 env에만 화이트리스트 필터 적용. 코어 상태는 호출마다 파일 해시까지 다시 확인(§5.5)

---

### Task 5: 관리 잠금과 in-place 적용

**목표:** TUI와 MCP의 관리 작업을 `~/.arc/management.lock`으로 직렬화합니다. MCP 경유 Configure에서 서버 재시작 없이 config를 저장하고 등록을 갱신합니다(§5.8, §6.1, AC-13, AC-14). `provision`이 `packageRoot`를 기록합니다(§5.4).

**Files:**
- Create: `lib/management/lock.mjs`, `tests/node/management-lock.test.mjs`
- Modify: `lib/management/operations.mjs`(`executeOperation` `:166` 진입부), `lib/management/mcp.mjs`(`provision` `:208-259`, `guarded` `:343-356`, `runMcpStep` `:367-383`)
- Modify(생성물): `MANIFEST.sha256`
- Test: `tests/node/mcp-lifecycle.test.mjs`
- Modify: `lib/management/update.mjs`(`executeUpdate`의 자식 env, `upgradeAndReapply`를 잠금으로 감싸기. OJ4)
- No change: `lib/npm/upgrade.mjs`(두 경로 모두 이미 env를 자식에게 넘김)

**Interfaces:**
- Produces (`lib/management/lock.mjs`)
  - `withManagementLock(context,{holder,operation},fn:(locked)=>Promise<T>):Promise<T>`
    - `context.managementLock`이 있으면 `fn(context)`를 바로 실행합니다(재진입).
    - 없으면 잠금을 얻고 `fn({...context, managementLock: token})`을 실행한 뒤 해제합니다.
    - `token = {path, dev, ino, content}`
  - 점유 중이면 `Object.assign(Error('Another ARC management operation is running'),{code:'ARC_MANAGEMENT_BUSY',lock})`를 던집니다.
  - stale 판정은 `process.kill(pid,0)`가 `ESRCH`일 때입니다. `EPERM`이면 살아 있는 것으로 봅니다. stale 파일은 identity를 확인하고 `management.lock.stale-<uuid>`로 rename한 뒤 unlink하고, 한 번만 다시 시도합니다.
  - `readManagementLock(userHome): (LockContent & {stale:boolean}) | null`. T6 `management.lock`의 출처입니다(PJ13).
- 잠금 이어받기(OJ4, spec §5.8): env `ARC_MANAGEMENT_LOCK`의 `dev`·`ino`·`pid`가 현재 잠금 파일과 맞고 그 pid가 살아 있을 때만 이어받고, 이어받은 쪽은 해제하지 않습니다. 이 env는 `executeUpdate`가 자식을 띄울 때만 넣습니다.
- 해제(OJ7): operation이 `uninstall`이면 unlink 뒤 빈 `~/.arc`를 `rmdir`하고 `ENOENT`·`ENOTEMPTY`·`EEXIST`는 무시합니다.
- `executeOperation(context,prepared)`: `withManagementLock(context,{holder: context.managementHolder ?? 'tui', operation: prepared.kind}, …)`
  - `ARC_MANAGEMENT_BUSY`이면 `{code:1,exitSession:false,interrupted:false,results:[],error,messages:['Another ARC management operation is running (holder <holder>, pid <pid>, since <startedAt>).']}`를 돌려줍니다(PJ14).
- `guarded(action)`: skip 검사(`ARC_MCP_SYSTEM==='off'`, `home_override`)를 먼저 하고, `context.managementLock`이 없을 때만 잠금을 얻습니다(holder `'tui'`, operation은 lifecycle 이름). busy이면 기존 `unexpectedFailure(error)` 경로로 rows를 돌려줍니다.
- `provision(context,state,{enable,restart=false,inPlace=false})`
  - `inPlace`이면 `copyServer`, `choosePort`, `service.write/start/restart`, `waitForHealth`를 하지 않습니다.
  - `port`, `env`, `nodePath`는 old 값을 씁니다.
  - config 저장(`homes`, `registrations`, `packageRoot`)과 홈별 `updateRegistration(url: arcUrl(old.port), token)`을 합니다.
  - old config가 없으면 `skipped('config_missing')`(PJ15)
- 모든 `provision`은 `packageRoot: packageRoot ?? context.packageRoot`(절대 경로)를 기록합니다.
- `runMcpStep`: `context.mcpInPlace===true`이고 kind가 uninstall이 아니면 `context.mcp.ensure(context,{restart:false,inPlace:true})`를 호출합니다.

- [x] **Step 1: 실패 테스트 작성** (`management-lock.test.mjs`)
  - `lock file is created 0600 under 0700 ~/.arc with the schema content`
  - `concurrent executeOperation returns ARC_MANAGEMENT_BUSY`(AC-14)
  - `stale lock (ESRCH pid) is reclaimed once`: 두 번째 stale이면 busy
  - `reentry: switch→executeOperation and reapply→executeOperation do not deadlock`(AC-14): `reapplyConfiguration({...lockedContext})`가 `createManagementContext` 펼침(`reapply.mjs:85`)으로 토큰을 이어받습니다.
  - `release unlinks only its own file identity`
  - `guarded skips locking when context.managementLock exists`
  - `update child path does not self-deadlock`(Review Focus 3, OJ4): 실제 자식 프로세스로 잠금을 이어받아 `upgradeAndReapply`가 끝까지 실행되고, 자식이 끝난 뒤에도 부모의 잠금 파일이 남아 있습니다.
  - `forged or stale ARC_MANAGEMENT_LOCK is not adopted`: `ino`가 다르거나 pid가 죽었으면 이어받지 않습니다.
  - `child without ARC_MANAGEMENT_LOCK acquires its own lock`: v0.8.1에서 업그레이드하는 경우입니다.
  - `full uninstall leaves no empty ~/.arc`(OJ7)
  - `mcp-lifecycle.test.mjs`
    - `provision records packageRoot`(§5.4, AC-9)
    - `in-place ensure calls no copyServer and no service write/start/restart and keeps env and port`(AC-13). 주입한 `run` 호출 기록이 0회이고 config의 `env`·`port`·`nodePath`가 old와 같습니다.
    - `runMcpStep honors mcpInPlace`
- [x] **Step 2: 실패 확인.** `node --test tests/node/management-lock.test.mjs tests/node/mcp-lifecycle.test.mjs`
- [x] **Step 3: 구현.** 위 Interfaces대로 구현합니다.
- [x] **Step 4: 생성물.** `node scripts/update-manifest.mjs`
- [x] **Step 5: 통과 확인.** 필수 검사를 실행합니다.

**수용 기준:** AC-13(`mcp-lifecycle` 부분), AC-14, AC-9(`packageRoot` 기록·`homes` 반영의 lifecycle 부분)

**바뀐 것을 고정하는 소비자:**
- `MANIFEST.sha256:114`와 `lib/management/mcp.mjs` 행
- `tests/node/mcp-lifecycle.test.mjs`(provision 흐름)
- `executeOperation`을 부르는 테스트(`installed-layout-golden.test.mjs:82`, `management-operations.test.mjs`)는 이제 임시 `userHome/.arc`에 잠금 파일을 만들었다가 지웁니다.

**관련 테스트:** `management-lock`(신규), `mcp-lifecycle`, `management-operations`, `management-workflow`, `management-update`·`upgrade-process`·`npm-upgrade-consumer`(update 경로, OJ4), `upgrade-reapply`(reapply→executeOperation 재진입), `tui-app`(busy 메시지 경로. Tester가 executeOperation을 실행하는지 확인)

**필수 검사:** 위 테스트, `update-manifest --check`

**Tester:** 필요합니다(task mode). 동시성과 lifecycle 순서를 다루므로 위험이 높습니다.

**보류:** 없습니다.

**v4 수정 (2026-12-16 승인)**
- 테스트 수정 범위 추가: `tests/node/install.test.mjs`, `tests/node/upgrade-cli.test.mjs`. 두 테스트는 `userHome` 없이(`install`) 또는 존재하지 않는 `userHome:'/home'`으로(`upgrade-cli` child 8개) `executeOperation`·`upgradeAndReapply`를 부르므로 새 잠금이 `~/.arc`를 만들지 못해 실패합니다. fixture가 임시 `userHome`을 넘기도록만 고치고 단언은 바꾸지 않습니다. 잠금을 만들 수 없을 때 잠금 없이 진행하는 방식은 쓰지 않습니다.
- 필수 검사에 `install`, `upgrade-cli`를 더합니다.
- AC-13 판정 기준 명확화: in-place ensure에서 0회여야 하는 것은 서비스 명령(`service.write/start/restart`, launchctl 등)과 `copyServer`, `choosePort`, `waitForHealth`입니다. 등록 갱신에 필요한 탐지 명령(`codex --version`, `claude mcp get` 등)의 `run` 호출은 허용합니다.
- in-place에서 token 파일이 없으면 `skipped('token_missing')`를 돌려줍니다.

**진행 기록 (2026-12-16, Orchestrator)**
- 첫 Implementer 구현 뒤 `install` 1개·`upgrade-cli` 8개가 userHome 없는 fixture 때문에 실패해 plan v4로 fixture 수정을 추가했고, 새 Implementer가 fixture만 고침
- 첫 Tester(0d415edc)는 실패 없이 AC-13·AC-14 일부를 unverified로 판정. 같은 Implementer가 테스트 3개(`token_missing`, in-place `choosePort` 0회, 실제 switch 재진입)를 보강하고 사본 변이로 분기 통과를 보임
- 재검증 Tester(f1552050): 340개 통과, manifest 통과, 기준 모두 proven(TUI busy 표시는 코드 근거), 발견 없음. 넓은 회귀 614개 실패 0
- TDD 순서 위반: 첫 Implementer가 구현 초안을 먼저 쓰고, 구현을 치운 상태에서 RED를 사후 확인
- 남은 위험(최종 Reviewer): 잠금 파일 생성 직후 내용 쓰기 전에 죽으면 빈 잠금이 남아 수동 삭제 전까지 busy. 내용을 파싱할 수 없는 잠금은 점유 중으로 봄

---

### Task 6: 읽기 전용 관리 도구 `arc_system_status`·`arc_watch_events`

**목표:** 관리 모듈 로더, 공통 오류 처리, 상태 조회, watch 스냅샷 도구를 추가합니다(§5.6 공통, `arc_system_status`, `arc_watch_events`, AC-10, AC-11).

**Files:**
- Create: `lib/management/mcp-api.mjs`(이 task에서는 `systemStatus`, `watchEvents`), `lib/watch/snapshot.mjs`, `src/mcp/management.mts`, `tests/node/mcp-management.test.mjs`, `tests/node/mcp-watch.test.mjs`
- Modify: `src/mcp/server.mts`(관리 도구 등록), `src/mcp/tools.mts`(공용 응답 helper export)
- Modify(생성물): `lib/mcp/management.mjs`, `lib/mcp/server.mjs`, `lib/mcp/tools.mjs`, `MANIFEST.sha256`
- Test: `tests/node/watch-import-graph.test.mjs`, `tests/node/role-bridge-args.test.mjs`(변경 없이 실행)
- No change: `lib/watch/watcher.mjs`, `index.mjs`, `render.mjs`, `scope.mjs`, `lib/management/status.mjs`(§11)

**Interfaces:**
- Produces (`src/mcp/management.mts`)
  - `MANAGEMENT_TOOLS`: `arc_system_status`, `arc_watch_events`, `arc_configure_preview`, `arc_configure_apply`의 이름, 입력 스키마, 읽기 전용 여부. T7이 configure 2개를 채웁니다.
  - `createManagementLoader({importModule?}): (packageRoot:string) => Promise<ManagementApi>`. `packageRoot`별로 캐시합니다.
  - `createManagementHandler({readConfig, userHome, loadManagement, serverState: () => ServerState, loadedRuntimeHash: () => string|null})`
  - 관리 모듈 로드 실패, `packageRoot` 없음, `packageRoot/package.json` version이 `config.packageVersion`과 다름 → `management_unavailable`. 관리 함수가 던진 예외 → `management_threw`. 입력에 `platform`·`cwd`(절대 경로)가 필수입니다. `enabled===false` → `server_disabled`, `homes[platform]` 없음 → `platform_not_configured`(PJ16).
- Produces (`lib/management/mcp-api.mjs`)
  - `systemStatus({cwd, env, server, loadedRuntimeHash}): Promise<object>`
    - 내부에서 `createManagementContext({cwd, env, mcpInPlace:true})`를 만듭니다.
    - `runtimeCore.state`는 `readRuntimeCore`의 결과입니다. 결과가 ready여도 `packageVersion`이 `server.packageVersion`과 다르거나 `loadedRuntimeHash`가 있고 해시가 다르면 `'mismatch'`입니다.
    - `platforms`는 `collectStatus(context,{codexCheck:'local'})`, `entry`는 홈 입구 파일이 `renderRuntimeEntry`와 같으면 `core`, 다르면 `legacy`, 없으면 `absent`입니다.
    - `management.lock`은 `readManagementLock`입니다.
    - `exitCode`는 항상 0이고 결과는 §5.6 스키마 그대로입니다.
  - `watchEvents({cwd, env, input}): Promise<object>`는 `watchSnapshot`을 감쌉니다.
- Produces (`lib/watch/snapshot.mjs`)
  - `watchSnapshot({cwd, userHome, env, platforms?, tail=20, since?, verbose=false, registry?, git?, now?}): Promise<{schema:1, scope:{kind,display}, platforms, disabled:[{platform,message}], events, truncated, cursor}>`
  - §5.6 1-5단계를 따릅니다. 홈 해석은 `resolveConfigHome` 반복이고 `index.mjs:49-56`과 같은 규칙입니다. `index.mjs`는 TTY 모듈을 끌어오므로 import하지 않습니다(PJ17).
  - 100,000자 초과 절단과 `cursor` 계산은 §5.6을 따릅니다.
  - 입력 검증: `tail`이 0..200 정수가 아니거나, `since`가 ISO 8601이 아니거나, 알 수 없는 키가 있으면 `exitCode 2`, `reasonCode:'invalid_request'`로 거부합니다(OJ6).

- [x] **Step 1: 실패 테스트 작성**
  - `mcp-management.test.mjs`
    - `arc_system_status result matches the §5.6 schema`(AC-10): 키 집합, 타입, `exitCode 0`, `observeWaitLimitMs`가 `OBSERVE_WAIT_LIMIT_MS`와 같음
    - `runtimeCore mismatch when loaded hash differs`
    - `entry core|legacy|absent`
    - `management_unavailable when packageRoot missing or version differs`
    - `management_threw on thrown error`
    - `mcp-api import has no TTY side effects`: 비-TTY 자식 프로세스에서 `import(mcp-api.mjs)`를 하면 stdout·stderr가 비어 있고 exit 0입니다. `lib/tui/setup.mjs` 의존 대비입니다.
  - `mcp-watch.test.mjs`
    - `events equal arc watch --json events for the same fixture`(AC-11): 같은 fixture로 `followWatch({json:true,…},{output, platforms, scope, homes, git, now, signal})`의 JSON 줄(header 제외)과 `events`를 비교합니다. `runWatch`는 TTY를 요구하므로(`lib/watch/index.mjs:81-84`) `followWatch`를 씁니다(PJ19).
    - `since filters ts > since`, `cursor rules`
    - `100,000-char truncation drops oldest and sets truncated`
    - `invalid cwd returns management_threw`(Review Focus 5)
    - `invalid tail, since, key or platform returns invalid_request`(OJ6)
  - `watch-import-graph.test.mjs` 새 테스트: `snapshot.mjs` import 그래프에 `watch/menu.mjs`, `watch/worktree-menu.mjs`, `tui/`가 없고, 기존 forbidden(`management|installer|safe-fs`)도 없습니다.
  - `role-bridge-args.test.mjs`는 변경 없이 통과합니다(AC-18). 새 도구도 같은 서버 `arc`에 있으므로 격리가 그대로입니다.
- [x] **Step 2: 실패 확인.** 관련 테스트를 실행합니다.
- [x] **Step 3: 구현.** 위 Interfaces대로 구현합니다.
- [x] **Step 4: 생성물.** `node scripts/build-mcp.mjs` → `node scripts/update-manifest.mjs`
- [x] **Step 5: 통과 확인.** 필수 검사를 실행합니다.

**수용 기준:** AC-10, AC-11, AC-18

**바뀐 것을 고정하는 소비자:**
- `lib/mcp/*.mjs`(`build-mcp --check`), `MANIFEST.sha256`
- `tests/node/watch-import-graph.test.mjs:9-24`
- `tests/node/mcp-tools.test.mjs:53-56`(`TOOLS.length===16` 유지. 새 도구는 `MANAGEMENT_TOOLS`에 있음)

**관련 테스트:** `mcp-management`, `mcp-watch`, `watch-import-graph`, `role-bridge-args`, `mcp-tools`, `mcp-build`, `mcp-activity`(새 도구 이름 집계, §11 no change 근거 확인), `watch-render`(`renderJson` 형식 재사용)

**필수 검사:** 위 테스트, `build-mcp --check`, `update-manifest --check`

**Tester:** 필요합니다(task mode).

**보류:** 없습니다.

**v5 수정 (2026-12-16 승인)**
- 테스트 수정 범위 추가: `tests/node/mcp-auth.test.mjs`. `T-3: the same-port gate authenticates every HTTP path before fastmcp`가 `tools/list` 길이를 16으로 단언하는데, 관리 도구가 서버에 등록되면 늘어납니다. 단언을 `TOOLS.length + MANAGEMENT_TOOLS.length`로 바꿔 T7에서 도구가 더해져도 다시 고치지 않게 합니다. 다른 단언은 바꾸지 않습니다.
- 필수 검사에 `mcp-auth`를 더합니다.
- 사용자 결정: `arc_watch_events`의 `events`는 `arc watch --json` 출력에서 header만 뺀 그대로입니다. 마지막 `{kind:'notice', startup:'live'}` 안내 이벤트도 포함하며, 그 결과 `cursor`는 그 안내의 `ts`(호출 시각)가 됩니다(AC-11 문구 유지).

**진행 기록 (2026-12-16, Orchestrator)**
- 첫 Implementer는 테스트를 먼저 쓰고 구현 전에 17개 실패를 확인함(TDD 순서 준수). 관리 도구 등록으로 `mcp-auth` T-3 도구 수 단언이 깨져 plan v5로 계산식 단언을 추가했고, 새 Implementer가 그 한 줄만 고침
- 구현 결정: `systemStatus`·`watchEvents`는 `{exitCode, result}`를 돌려주고 핸들러가 `cliResult`로 감쌈. 테스트용 `userHome` 인자 추가. `MANAGEMENT_TOOLS`에는 이번 task의 읽기 전용 2개만 두고 configure 2개는 T7이 추가. `arc_watch_events`의 `input` 스키마는 느슨하게 두고 검증은 `snapshot.mjs`에서 해 `invalid_request`를 돌려줌
- 첫 Tester(ae712c80)는 실패 없이 AC-11(도구 응답 비교)을 unverified로 판정. 같은 Implementer가 실제 핸들러 응답을 `followWatch --json`과 비교하는 테스트를 추가(`observedAt`과 live 안내 `ts`만 정규화)
- 재검증 Tester(308afeca): 214개 통과, 새 테스트 3회 반복 통과, 기준 모두 proven, 발견 없음. Orchestrator 재실행 214개 통과, MCP 넓은 회귀 122개 실패 0
- 남은 위험: 새 AC-11 테스트는 실제 시계 기준 fixture라 자정 직전 실행 시 드물게 불안정할 수 있음(5회+3회 반복 통과)

---

### Task 7: Configure 도구 `arc_configure_preview`·`arc_configure_apply`

**목표:** TUI와 같은 경로로 preview와 fingerprint를 만들고, 잠금 안에서 in-place로 적용합니다(§5.6, §5.9, AC-5 MCP 부분, AC-12, AC-13).

**Files:**
- Create: `lib/management/configure-api.mjs`
- Modify: `lib/management/mcp-api.mjs`(`previewConfigure`, `applyConfigure` 재수출), `src/mcp/management.mts`(configure 도구 2개)
- Modify(생성물): `lib/mcp/management.mjs`, `MANIFEST.sha256`
- No change: `src/mcp/server.mts`(T6에서 `MANAGEMENT_TOOLS`를 순회해 등록하므로 추가 작업이 없음)
- Test: `tests/node/mcp-management.test.mjs`
- No change: `lib/tui/*`, `lib/management/reapply.mjs`(§11)

**Interfaces:**
- Produces (`lib/management/configure-api.mjs`)
  - `canonicalJson(value): string`: 객체 키를 재귀적으로 정렬하고, 배열 순서는 유지하며, 공백이 없습니다.
  - `validateConfigureInput(input): {ok:true, value} | {ok:false, message}`: §5.6의 두 형태 외에는 거부합니다.
  - `configureFingerprint(context, request, prepared): string`: `"sha256:"+hex`, F는 §5.9 그대로입니다.
  - `previewConfigure(context, input): Promise<{exitCode, result}>`
  - `applyConfigure(context, input): Promise<{exitCode, result}>`
- preview(apply 모드)는 `initializeInstallDraft` → roles·settings 덮어쓰기와 `settings.touched` 기록 → `deriveInstallPlan` → `loadInstallCatalog` → `installPrepareOptions` → `prepareOperation`(`lib/tui/setup.mjs:58,73,87`, `lib/tui/derive-install-plan.mjs:3`)입니다. reapply 모드는 대상마다 `buildReapplyRequest`(`reapply.mjs:13`)입니다.
- `confirmations`: `switch_from_composite`, `anchor_move`, `composite_activation`, `runtime_core_expansion`. 마지막 항목은 `{expandedPlatforms, fromVersion, toVersion}`을 함께 담습니다.
- apply 순서(§5.6): 잠금(holder `mcp`) → busy이면 deny `management_busy`(`result.lock` 포함) → preview를 다시 계산하고 fingerprint가 다르면 deny `configure_fingerprint_mismatch` → 코어가 ready가 아니거나 버전이 다르면 serverError `runtime_version_mismatch` → `executeOperation` 또는 `reapplyConfiguration({...context})`(`mcpInPlace:true`, 잠금 토큰 포함) → 해제
- `exitCode`: applied이고 `code===0`이면 0, deny이면 2, 나머지는 1입니다. handler는 요청 abort 신호를 실행에 연결하지 않습니다(AJ21).

- [x] **Step 1: 실패 테스트 작성** (`mcp-management.test.mjs`)
  - `preview fingerprint is deterministic for the same state`(AC-12)
  - `changing any of models.toml/settings.toml/limits.toml/core.json makes apply deny configure_fingerprint_mismatch`(AC-12, 파일 4종 각각)
  - `successful apply writes the same files as executeOperation with the same options`(AC-12): 두 임시 홈의 트리 해시가 같습니다.
  - `in-place apply: no copyServer, no service commands, env/port kept`(AC-13)
  - `mixed-version preview lists runtime_core_expansion with expandedPlatforms/fromVersion/toVersion`(AC-5)
  - `management_busy when lock held, with lock in result`
  - `configure_input_invalid on extra keys or wrong mode`
  - `prepare failure returns exitCode 1 with result.error` (`TargetConfigurationError` 포함)
  - `apply continues after client abort`(AJ21)
- [x] **Step 2: 실패 확인.** `node --test tests/node/mcp-management.test.mjs`
- [x] **Step 3: 구현.** 위 Interfaces대로 구현합니다.
- [x] **Step 4: 생성물.** `node scripts/build-mcp.mjs` → `node scripts/update-manifest.mjs`
- [x] **Step 5: 통과 확인.** 필수 검사를 실행합니다.

**수용 기준:** AC-5(`mcp-management` 부분), AC-12, AC-13(`mcp-management` 부분)

**바뀐 것을 고정하는 소비자:** `lib/mcp/*.mjs`(`build-mcp --check`), `MANIFEST.sha256`, T6의 `mcp-management.test.mjs`(스키마와 공통 오류)

**관련 테스트:** `mcp-management`, `management-lock`(잠금 사용), `mcp-lifecycle`(in-place), `mcp-build`, `management-operations`(같은 옵션의 executeOperation 비교)

**필수 검사:** 위 테스트, `build-mcp --check`, `update-manifest --check`

**Tester:** 필요합니다(task mode). 사용자 홈 설정을 쓰는 변경 도구이기 때문입니다.

**보류:** 없습니다.

**진행 기록 (2026-12-16, Orchestrator)**
- Implementer는 구현 파일을 만들기 전에 테스트를 써서 15개 실패를 확인함(TDD 순서 준수). 검토 후 reapply 모드 apply 실행과 composite→standalone(D1-b) switch apply 테스트 2개를 같은 Implementer가 보강(구현 수정 없음)
- 구현 결정: `confirmations`는 `{code, ...}` 객체 배열. `mcp-api.mjs`의 `previewConfigure`·`applyConfigure`는 `{cwd, env, userHome, input}` 래퍼이고 `(context, input)` 버전은 `configure-api.mjs`에 둠. `configureFingerprint`는 내부 함수. `runtime_version_mismatch`는 API가 `serverError`로 돌려주고 핸들러가 `serverFailure`로 바꿈. 재적용 대상이 없으면 preview는 빈 platforms, apply는 `held`·`configure_nothing_to_reapply`
- §5.9 F의 `prepared.options`: composite는 역할·설정과 `revision`이 `prepared.config`에 있으므로 config에서 `revision`만 빼고 options에 합침. Tester는 이 동등성을 unverified로 남겼고, Orchestrator가 `operations.mjs:118,155` 근거로 spec 의도(호출마다 달라지는 값 제외)에 맞는다고 판정
- Tester(7ede952c): 136개 통과, 그 밖의 기준 proven, 발견 없음, 실제 `~/.arc`·`settings.toml` 해시 불변. Orchestrator 재실행 136개 통과, 넓은 회귀 342개 실패 0
- 남은 위험: 파일이 실제로 바뀌는 reapply와 composite 안의 `anchor_move`·`composite_activation` apply는 테스트하지 않음

---

### Task 8: 안내 문서와 생성물 마무리

**목표:** Runtime invocation path, 새 도구 절, `ARC_RUNTIME_ENTRY` 정의, 잔여 위험 문단을 반영합니다(§10, AC-19, AC-20).

**Files:**
- Modify: `shared/skill/references/coordination-common.md`(§10 1-6), `shared/skill/references/cooperative-cli.md`, `planning-common.md`, `handoff-common.md`(`ARC_RUNTIME_ENTRY` 정의 절 링크), `{claude,codex,gemini,grok}/skill/SKILL.md`(도구와 입구 안내), `README.md`, `README-ko.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/fixtures/rule-pins.json`
- Modify(생성물): `MANIFEST.sha256`(`:12`, `:260` 등), `tests/node/fixtures/installed-layout-golden.json`
- No change: `lib/policy/role-policy.json`(§11), `{claude,codex,gemini,grok}/skill/references/coordination.md`(OJ8)

**내용 고정값**
- 규칙 1: "`waitMs`가 그 플랫폼의 `observeWaitLimitMs` 이하이면 MCP, 초과하면 CLI. 한도는 `arc_system_status`나 거부 결과의 `limitMs`로 확인합니다."의 영문 표현
- rule 3 목록에 `runtime_version_mismatch`
- 도구표 4행의 CLI 열은 "없음: 사용자가 `arc` / `arc watch` 실행"의 영문 표현
- `arc_configure_apply`는 사용자의 명시적 요청이 있고 preview를 확인한 뒤에만 호출합니다. timeout이나 연결 끊김이 생기면 다시 보내지 않고, `arc_system_status`의 `management.lock`과 설치 상태를 확인한 뒤 Stop-and-inspect를 따릅니다.
- Grok에서는 이 도구들을 쓸 수 없습니다.
- 잔여 위험 문단: 코어 교체 창과 lease 경합 창(§5.3), `packageRoot` 소실(§5.4)
- T1에서 정한 실제 한도값은 문서에 숫자로 쓰지 않습니다. `arc_system_status`로 확인하도록 안내합니다(PJ20).

- [x] **Step 1: 실패 테스트 작성.** `rule-pins.json`에 새 규칙 문장 pin을 더하고, `:10196`의 `ARC_RUNTIME_ENTRY` 안내 문장, `:14916`의 표 참조 문장 등 바뀌는 pin을 고칩니다.
- [x] **Step 2: 실패 확인.** `node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs`
- [x] **Step 3: 문서 수정.** 위 고정값을 반영합니다.
- [x] **Step 4: 생성물.** `node scripts/update-role-policy.mjs --check`가 실패하면 `node scripts/update-role-policy.mjs`를 실행합니다. 그다음 `node scripts/update-manifest.mjs`를 실행합니다.
- [x] **Step 5: 통과 확인.** 필수 검사를 실행합니다.

**수용 기준:** AC-19, AC-20

**바뀐 것을 고정하는 소비자:**
- `tests/node/fixtures/rule-pins.json:10196,14856,14916`
- `tests/node/composite-instructions.test.mjs:38-45`(Runtime call gate 위치), `:60-76`(coordination 본문)
- `tests/node/fixtures/effective-doc.mjs:9-12`(플랫폼 문서와 공유 문서 결합)
- `MANIFEST.sha256:12,260`
- `tests/node/package-references.test.mjs:6`(공유 references와 MANIFEST 바이트)
- `tests/node/installed-layout-golden.json`(설치되는 references 해시. SKILL.md·references가 바뀌므로 `--write`로 갱신)

**관련 테스트:** `rule-pins`, `composite-instructions`, `installed-layout-golden`, `package-references`, `manifest`

**필수 검사:** 위 테스트, `update-role-policy --check`, `update-manifest --check`

**Tester:** 필요합니다(task mode). 테스트가 데이터로 읽는 문서와 골든 파일을 바꾸므로 낮은 위험으로 볼 수 없습니다.

**보류:** 없습니다.

**진행 기록 (2026-12-16, Orchestrator)**
- Implementer는 문서를 고치기 전에 pin을 바꿔 `rule-pins` 실패(RP-711)를 확인함(TDD 순서 준수). `update-role-policy --check`는 처음부터 통과해 `role-policy.json`은 바뀌지 않음
- 구현 결정: `composite-instructions`가 Composite 절의 planning 링크를 요구하므로 RP-711은 기존 링크를 두고 정의 절 링크를 덧붙임. 관리 도구 오류(`management_unavailable`, `management_threw`, `runtime_version_mismatch`)는 CLI 재시도 대신 사용자에게 `arc`/`arc watch` 실행을 안내
- Orchestrator가 `runtime_version_mismatch` 조건(`src/mcp/tools.mts:340-344`)과 `packageRoot` 재기록(`lib/management/mcp.mjs:219,257,327`)을 문서와 대조함
- Tester(854e5751): 134개 통과, 두 check 통과, 기준 모두 proven, 발견 없음, 문서 추가 줄에 실제 한도 숫자 없음. Orchestrator 재실행 134개 통과, 문서 소비자 넓은 회귀 437개 실패 0
- 남은 위험: `README-ko.md`의 앵커 `#관리-및-관찰-도구`는 GitHub 렌더링 규칙 추정값

---

### Task 9: 최종 검증 새 실패 수정 (`npx` 정책 위반 문구)

**배경:** final 전체 회귀에서 `tests.test_arc_policy.ResearchRoutingAndBriefTests.test_models_scouter_lookup_exception`(codex·claude)이 새로 실패했습니다. T8이 `shared/skill/references/coordination-common.md`에 넣은 "(for example an npx cache)"가 결합 coordination 본문의 `npx` 금지 규칙에 걸립니다. T8의 승인 범위 안에서 문구만 고칩니다.

**Files:**
- Modify: `shared/skill/references/coordination-common.md`(`packageRoot` 소실 문장의 괄호 표현만), `tests/node/fixtures/rule-pins.json`(그 문장의 pin text만)
- Modify(생성물): `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`

**수용 기준:** 정책 테스트 통과(`npx`·`npm i`·`apply-models.py`·`arc preset`이 결합 본문에 없음), T8의 AC-19·AC-20 내용 유지

**필수 검사:** `rule-pins`, `composite-instructions`, `installed-layout-golden`, `package-references`, `manifest`, Python 4개 모듈(`tests.test_arc_policy`, `tests.test_claude_payload`, `tests.test_codex_models`, `tests.test_harness_contract`), `update-role-policy --check`, `update-manifest --check`

**Tester:** final 재검증 Tester가 맡습니다.

**보류:** 없습니다.

**진행 기록 (2026-12-16, Orchestrator)**
- Implementer는 고치기 전에 정책 테스트 실패를 확인하고, pin을 먼저 바꿔 pin 테스트 실패를 확인한 뒤 문서를 고침(TDD 순서 준수)
- 변경: "(for example an npx cache)" → "(for example a cleared package cache)", 같은 pin text, MANIFEST·installed-layout-golden 재생성
- Tester(c27e75e6, task 모드): Node 134개·Python 218개 통과, role-policy·manifest check 통과, 금지 문구 0건, 기준 모두 proven. Orchestrator 재실행도 같은 결과
- final 재검증 Tester가 다시 확인할 예정

---

### Task 10: 작업 전부터 실패하던 테스트 정리

**배경:** final 전체 회귀와 baseline 모두에서 실패한 9건을 사용자 결정("지금 고침")에 따라 고칩니다. 둘 다 테스트 쪽이 낡은 문제입니다.
- `tests/node/plan.test.mjs`의 `... preserves public rendering baseline` 8건: 설치 출력(models, profiles, skill, globalChanges, summary, snapshot, managedPaths, externalPaths)을 해시 하나로 비교하는 스냅샷입니다. 기대 해시 8개가 작업 전부터 낡아 있었습니다.
- `tests/node/visual-companion.test.mjs`의 `flat original helper highlights B and the same original server session persists its click`: superpowers references 갱신(`2a8e9fe3`) 뒤 `shared/skill/references/scripts/helper.js:141`이 로드 시 `document.querySelectorAll`을 호출하는데, 테스트의 가짜 `document`에는 `querySelector`만 있습니다.

**Files:**
- Modify: `tests/node/plan.test.mjs`(`renderingBaseline`의 해시 8개만), `tests/node/visual-companion.test.mjs`(가짜 DOM 객체 `document`·카드·container에 `helper.js`가 호출하는 DOM 메서드만 최소로 추가. v7)
- No change: 제품 코드, `shared/skill/references/scripts/helper.js`(superpowers에서 가져온 파일)

**절차**
- [x] Step 1: 두 테스트가 현재 실패하는 것을 확인하고 실패 이유를 기록합니다.
- [x] Step 2: `plan.test.mjs`는 기대 해시를 바꾸기 전에 base(`85ceadfa`)와 HEAD의 렌더링 결과(해시가 아닌 `observed` 내용)를 비교해, 차이가 이번 plan의 의도한 변경(T2·T3의 런타임 배치와 연결 파일, T8 문서)과 그 이전에 이미 있던 변경뿐인지 보고합니다. 의도하지 않은 차이가 있으면 멈춥니다.
- [x] Step 3: 해시 8개를 HEAD 출력으로 갱신하고, 가짜 `document`에 `querySelectorAll`을 추가합니다.
- [x] Step 4: 필수 검사를 실행합니다.

**수용 기준:** 두 테스트 파일 통과, 해시 갱신이 의도한 렌더링 변경만 반영함(Step 2 근거)

**필수 검사:** `ARC_MCP_SYSTEM=off node --test tests/node/plan.test.mjs tests/node/visual-companion.test.mjs`

**Tester:** final 재검증 Tester가 맡습니다(Step 2 근거 재확인 포함).

**보류:** 없습니다.

**v6 수정 (2026-12-16, 사용자 승인 "승인")**
- Task 9·Task 10 추가. final 재검증 Tester 한 명이 T9·T10의 고친 부분과 최종 동작 확인 B1~B3(사용자 결정 "새 Tester 배정")을 함께 맡습니다.

**v7 수정 (2026-12-16, 사용자 승인 "승인")**
- `querySelectorAll`만 추가하자 `el.matches is not a function`으로 바뀜(`helper.js:131-146`이 `matches`·`tagName`·`hasAttribute`·`setAttribute`를 호출). `visual-companion.test.mjs`의 허용 범위를 가짜 DOM 객체(`document`, 카드, container)에 helper가 호출하는 DOM 메서드를 최소로 추가하는 것으로 넓힘. 단언·`helper.js`·제품 코드는 바꾸지 않음
- 첫 Implementer 결과: `plan.test.mjs` 해시 8개 갱신 완료(base·HEAD `observed` 8개 조합 비교에서 차이는 홈 `skills/arc/runtime/`의 런타임 본문 → 공용 코어 연결 파일뿐, T2·T3 의도 변경), 2회 실행 결정적

**진행 기록 (2026-12-16, Orchestrator)**
- 첫 Implementer: Step 1~2와 해시 갱신 완료. `querySelectorAll`만으로는 통과하지 않아 범위를 넘지 않고 멈춤 → v7
- 두 번째 Implementer: 카드에 `tagName`·`matches`·속성 Map 기반 `hasAttribute`/`setAttribute`/`getAttribute`, `document.querySelectorAll`은 `[data-choice]`에 카드 목록을 돌려줌. helper가 role·tabindex·aria-pressed를 붙이는 실제 경로도 실행됨. 단언·`helper.js` 변경 없음. 3회 72개 통과
- Tester(38ddbfb8, task 모드): 2회 72개 통과. `claude_en_false`·`codex_en_false` 덤프를 독립 비교해 차이가 런타임 연결 파일뿐임을 확인하고, HEAD 덤프 해시가 갱신된 테스트 해시와 일치함을 확인. 기준 모두 proven. 나머지 6개 조합은 테스트 통과로만 확인
- final 재검증 Tester가 다시 확인할 예정

---

### Final follow-up: 최종 Reviewer 발견 사항 수정 (v8)

**배경:** 독립 최종 Reviewer(ad909b64)가 blocking 없이 important 1건, minor 5건을 보고했습니다. 사용자가 F1~F6 모두 수정하기로 하고 F1 정책을 "깨진 홈 건너뛰고 경고"로 정했습니다. 수정은 Implementer → 같은 Reviewer 재확인(Tester 재배정 없음) 뒤 커밋 하나로 남깁니다.

**수정 항목**
- F1 (important) `lib/management/operations.mjs` `expandRuntimeCore`: 모든 홈을 읽는 `collectInstalledState` 대신 확장 대상 홈만 검사해 plan을 만듭니다. 확장 대상 홈이 불완전하거나 설정이 잘못됐으면 그 홈은 건너뛰고 summary에 경고 한 줄을 넣고 나머지를 진행합니다. 다른 홈이 깨져 있어도 대상 홈의 Install(수리 포함)은 막히지 않습니다. composite 경로도 같습니다(spec §8 v3)
- F2 (minor) `lib/management/lock.mjs`: 내용이 비었거나 파싱되지 않는 잠금 파일을 영구 busy로 두지 않습니다. 몇 초 이상 지난 내용 없는 잠금은 stale로 회수하고, 상태 조회(`readManagementLock`/`arc_system_status`)에는 손상 표시를 내며, busy 메시지에 잠금 파일 경로를 넣습니다
- F3 (minor) `lib/management/mcp.mjs` `guarded`: `ARC_MANAGEMENT_BUSY`를 일반 실패로 바꾸지 않고 `management_busy` 사유와 holder/pid를 돌려줍니다(spec §5.8)
- F4 (minor) `tests/node/mcp-watch.test.mjs`: fixture 날짜를 로컬 날짜로 만들어 시간대·시각에 따른 간헐 실패를 없앱니다
- F5 (minor) `lib/installer/install.mjs`: 코어 게시 성공 뒤 백업 정리만 실패(`cleanupError`)하면 게시 성공으로 보고 홈 설치를 계속하고 residual만 보고합니다. 코어 게시 뒤 홈 설치가 실패하면 결과 메시지에 코어 교체 사실과 버전을 넣습니다
- F6 (minor) `shared/skill/references/coordination-common.md`: 관리 도구의 모든 serverError(`server_disabled`, `platform_not_configured` 포함)가 CLI 재시도 대상이 아님을 일반화해 적습니다. rule pin과 생성물을 맞춥니다

**검사:** 각 항목의 회귀 테스트를 먼저 쓰고 실패를 확인한 뒤 고칩니다(F1 불완전한 확장 대상 홈, F2 빈 잠금 파일, F3 TUI MCP busy, F5 cleanupError·홈 실패 메시지). 관련 테스트(`runtime-core`, `management-operations`, `management-lock`, `mcp-lifecycle`, `mcp-management`, `mcp-watch`, `install`, `rule-pins`, `composite-instructions`, `installed-layout-golden`, `manifest`, Python 4개 모듈)와 `update-manifest --check`, `update-role-policy --check`, `build-mcp --check`

**진행 기록 (2026-12-16, Orchestrator)**
- Implementer는 F1·F2·F3·F5 회귀 테스트를 먼저 써서 실패를 확인한 뒤 고침(TDD 순서 준수). F4는 수정 전에도 TZ를 바꿔 재현되지 않았고(비시작 탐색은 로컬·UTC 날짜를 모두 봄) fixture를 로컬 날짜로 고침. F6 문장은 rule pin이 없음
- 같은 Reviewer 재확인 1차: F1~F6 resolved, F1 수정이 만든 N1(important: composite에서 확장 plan snapshot에 계획 대상 홈의 `agents` 경로가 남아 확장 홈 설치 실패)과 N2(minor: 건너뜀 경고가 실제 원인과 다름) 보고
- N1은 회귀 테스트로 재현됨(수정 전 `codex failed "Install target changed: <tmp>/.claude/agents"`). 합친 plan 집합에 `upgrade.mjs`와 같은 snapshot 정리 규칙을 적용해 고침. N2는 경고에 실제 오류 메시지를 넣음
- 재확인 2차: N1·N2 resolved, F1~F6 판정 변화 없음, 새 문제 없음 → 승인. 검사: 관련 Node 14개 파일 506 통과, Python 218, manifest·role-policy·build-mcp check 통과(Implementer·Orchestrator)
- 남은 위험: composite에 새 참여 홈이 들어오는 Install 경로, 손상 잠금 상태에 pid 없음, TUI MCP busy 화면 표시는 실행 테스트 없음

---

## Final verification (모든 task가 수용·커밋된 뒤)

**결합 관련 테스트** (출처 task)
- mcp-tools(T1,T2,T4,T6), mcp-build(T1,T2,T4,T6,T7), runtime-cli(T2,T3), runtime-installed-entry(T2,T3), runtime-versions(T2,T3), runtime-assets(T2,T3), installed-layout-golden(T2,T3,T8)
- runtime-core(T3,T4), install·uninstall·upgrade-harness·role-routing-install·role-routing-publish(T3), management-operations(T3,T5,T7)
- role-routing-dispatch·role-bridge-run(T3 후보, 직렬 명령)
- mcp-env(T4), mcp-activity·mcp-auth(T4,T6 후보)
- management-lock(T5,T7), mcp-lifecycle(T5,T7), management-workflow·management-update·upgrade-process·npm-upgrade-consumer·upgrade-reapply·tui-app(T5 후보)
- mcp-management(T6,T7), mcp-watch·watch-import-graph·role-bridge-args·watch-render(T6)
- rule-pins·composite-instructions·package-references·manifest(T8)

**계약 테스트:** mcp-tools(도구표·명령 집합), runtime-versions(모듈 순서·해시), installed-layout-golden, rule-pins, role-bridge-args(golden), watch-import-graph, mcp-build

**check 스크립트:** `node scripts/build-mcp.mjs --check`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`, `node scripts/check-installer-parity.mjs`

**task 사이에 겹치는 파일(재확인 대상):**
- `MANIFEST.sha256`(전 task)
- `src/mcp/tools.mts`·`lib/mcp/tools.mjs`(T1,T4,T6)
- `src/mcp/server.mts`(T4,T6)
- `lib/management/operations.mjs`(T3,T5)
- `lib/management/mcp-api.mjs`·`src/mcp/management.mts`(T6,T7)
- `tests/node/mcp-tools.test.mjs`(T1,T2,T4)
- `tests/node/runtime-versions.test.mjs`·`installed-layout-golden.json`(T2,T3,T8)
- `tests/node/mcp-management.test.mjs`(T6,T7)
- final 재변경 파일 계산이 이 목록을 다시 확인해야 합니다.

**잠정 trigger 판단**
- (1) 공유 모듈: 적용. `lib/installer/plan.mjs`, `operations.mjs`, `lib/runtime/*`, `shared/skill/runtime/*`, `MANIFEST.sha256`을 여러 경로가 씁니다. 대체 검사는 역의존 추적(정적 import와 경로 문자열 `skills/arc/runtime`·`shared/skill/runtime`·`MANIFEST.sha256`)으로 닿는 테스트입니다. 동적 import(`import(`)가 의심되면 미확인으로 둡니다.
- (2) 통합 변경: 기준 이후 merge·rebase가 없으면 해당 없음. 있으면 Orchestrator가 이력을 인용합니다.
- (3) 빌드 설정: 적용. `tsconfig.runtime.json`이 새로 생기고 `scripts/build-mcp.mjs`가 바뀝니다. 대체 검사는 테스트 디렉터리 `tests/node`의 대표 테스트 1개입니다. 프로젝트가 선언한 smoke 테스트가 없으면 사전순 첫 파일입니다. lockfile 변경은 없습니다.
- (4) 공용 인터페이스: 적용. `createRuntimeLoader`·`createToolHandler` 시그니처, `installTargets` 옵션, `McpConfig.packageRoot`, 홈 `skills/arc/runtime/` 레이아웃(파일 제거)이 바뀝니다. 대체 검사는 식별자 `createRuntimeLoader|createToolHandler|installTargets|packageRoot|skills/arc/runtime`로 찾은 저장소 내 호출자의 테스트입니다. 저장소 밖 소비자는 미확인입니다.

**최종 동작 확인** (Tester, 도구는 각 항목에 표기)
- B1 (AC-1, AC-2, CLI·라이브러리)
  - 임시 HOME과 `ARC_MCP_SYSTEM=off`로 `node -e`에서 `prepareOperation`/`executeOperation` install(claude)을 실행하고, `node <HOME>/.claude/skills/arc/runtime/cli.mjs status --cwd <tmp repo> --workflow b1`이 JSON 한 줄을 출력하는지 확인합니다.
  - 증거: 출력 로그와 `~/.arc/runtime` 목록
  - gate: 없음(로컬 임시 경로)
- B2 (AC-8, AC-10, AC-15, API)
  - 임시 HOME에 코어와 config를 두고 `node lib/mcp/server.mjs`를 127.0.0.1 후보 포트로 시작합니다. HTTP로 `arc_system_status`와 `arc_status`를 호출하고, 큰 `waitMs`로 `arc_observe` 거부를 확인합니다.
  - 증거: 응답 JSON 로그
  - gate: 로컬 포트 사용(가정: 허용)
- B3 (AC-14, TUI)
  - 잠금 파일을 미리 둔 상태에서 `expect`로 `arc` TUI의 Configure → Apply가 busy 메시지를 표시하는지 확인합니다.
  - gate: `expect`가 있을 때만. 없으면 미확인으로 사유 기록
- 실측(T1)과 R6(T3 Step 0)은 task 기록으로 대체하고 final에서 반복하지 않습니다.

**전체 회귀:** 이 plan은 전체 회귀 명령을 지정하지 않습니다. Orchestrator는 final-mode Tester를 배정하기 전에 전체 회귀를 실행할지 사용자에게 묻습니다(현재 기록된 결정 없음).

**최종 Reviewer:** 위험이 높은 plan이므로, 모든 task가 수용되고 final-mode Tester 작업이 끝난 뒤 독립 Reviewer 1회가 전체 변경을 검토합니다. 그 뒤 지적 사항은 Implementer → Reviewer 재확인으로 처리합니다.

---

## 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | 모든 task를 직렬로 둠 | 모든 task가 `MANIFEST.sha256`을 다시 만들고, 같은 파일을 동시에 쓰는 Implementer는 금지됨. T4와 T5만 논리적으로 독립 |
| PJ2 | §12의 7단계를 8개 task로 나눔(6 → T6 읽기 전용, T7 Configure) | 쓰기 도구는 위험과 검토 단위가 다름. Reviewer가 한쪽만 거부할 수 있음 |
| PJ3 | deny 메시지를 `` `…waitMs > ${limitMs}.` ``로 바꿈 | 한도 0이면 기존 바이트와 같음. 한도가 있으면 정확함 |
| PJ4 | 명령 시간 한도 때문에 실행하지 못한 단계는 "미확인"으로 기록하고 실패로 세지 않음. 공식에는 성공 단계만 씀 | 590s 단계는 명령당 600000 ms 한도에 걸릴 수 있음. 안전 한도 원칙에 맞음 |
| PJ5 | `tsconfig.runtime.json`이 없으면 build 실패. mcp-build fixture에 runtime 프로젝트를 더함 | 몰래 건너뛰는 fallback을 막음 |
| PJ6 | golden fixture에서 shim 해시 대신 `"runtime-entry"`를 기록하고 바이트를 `renderRuntimeEntry(home)`와 비교 | shim은 홈마다 다른 임시 경로 URL을 담아 해시가 결정적이지 않음. 테스트 전용 변경 |
| PJ7 | `core.json` 직렬화는 `JSON.stringify(m,null,2)+'\n'`, `files` 키 정렬 | 결정적 바이트. spec은 스키마만 정함 |
| PJ8 | `publishRuntimeCore`가 `~/.arc`를 0700으로 만듦 | 트랜잭션 부모 디렉터리가 필요하고 §5.8과 같은 모드 |
| PJ9 | `runtimeCore` 없는 plan만 있으면 게시를 건너뜀. 섞여 있으면 manifest 불일치로 실패 | 직접 만든 테스트 plan 호환 |
| PJ10 | `fromVersion`은 absent이면 `'legacy'`, invalid이면 `'invalid'` | 요약 문장에 값이 필요함 |
| PJ11 | 확장 요약 줄은 standalone이면 첫 plan `summary`, composite이면 `prepared.summary`에 넣음 | 기존 TUI 요약 경로 재사용 |
| PJ12 | 서버의 코어 검증은 `src/mcp`에서 TS로 다시 구현(`readRuntimeCoreState`)하고 parity 테스트로 고정 | 서버 사본에는 `lib/installer`가 없음(`mcp.mjs:62-76`). packageRoot를 쓰면 OJ1 위반 |
| PJ13 | `lock.mjs`에 `readManagementLock` export를 추가 | `arc_system_status.management.lock`의 출처 |
| PJ14 | BUSY 결과 메시지 문구 | spec은 형태만 정함 |
| PJ15 | in-place인데 old config가 없으면 `skipped('config_missing')` | 서버가 실행 중이면 config가 있다는 전제 |
| PJ16 | 관리 도구도 `server_disabled`·`platform_not_configured` 검사를 먼저 함 | 런타임 도구와 같은 입력 계약(`platform` 필수) |
| PJ17 | `snapshot.mjs`는 `index.mjs`를 import하지 않고 홈 해석을 다시 구현 | `index.mjs`는 TTY 메뉴를 끌어오고, spec상 no change |
| PJ18 | watch 입력 위반은 `invalid_request`로 거부(Orchestrator 수정, OJ6) | 기존 런타임 코드이고, `configure_input_invalid`는 watch에 맞지 않는 이름 |
| PJ19 | AC-11 비교는 `followWatch`의 json 출력과 함 | `runWatch`는 비-TTY를 거부함(`lib/watch/index.mjs:81-84`) |
| PJ20 | 문서에는 실측 한도 숫자를 쓰지 않음 | 한도는 코드 상수이고, 문서는 조회 방법만 안내(§10 규칙 1) |
| PJ21 | 전체 uninstall이면 잠금 해제 뒤 빈 `~/.arc`를 지움(Orchestrator 수정, OJ7) | 지금의 제거 결과를 유지 |
| PJ22 | 확장 plan은 `buildUpgradePlans`로 전체를 만든 뒤 고르고, 결합된 plan 집합이 `validatePlanSet`을 통과해야 함(shell completion 정리 중복 방지) | §8을 문자 그대로 따르면서 경로 충돌 위험을 테스트로 고정 |

Planner가 보고한 OD-1(업그레이드 교착)은 OJ4로, OD-2(`unchanged` 정의)는 OJ5로 spec §15에 기록했습니다.

## 변경 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-16 09:47 이전(문서 커밋 직전) | initial | 전체 | 최초 승인 |
| v2 | 2026-12-16 10:40 KST | contract | T3 | 테스트 수정 범위와 필수 검사 확대, T1 회귀 수정 포함, Gemini 미확인 허용 |
| v3 | 2026-12-16 12:24 KST | contract | T4 | T4 수정 범위에 `mcp-activity.test.mjs` fixture 추가(§5.5 검사 순서에 맞춤) |
| v4 | 2026-12-16 12:50 KST | contract | T5 | T5 수정 범위에 `install`·`upgrade-cli` fixture 추가, AC-13 run 0회 기준 명확화, `token_missing` 사유 |
| v5 | 2026-12-16 13:20 KST | contract | T6 | T6 수정 범위에 `mcp-auth` 도구 수 단언 추가(계산식), watch live 안내 포함 결정 기록 |
| v6 | 2026-12-16 14:53 KST | contract | T9, T10 | final 새 실패(`npx` 문구) 수정 task 기록, 기존 실패 9건 정리 task 추가, final 재검증 Tester에 B1~B3 포함 |
| v7 | 2026-12-16 14:57 KST | contract | T10 | `visual-companion` 테스트 수정 범위를 가짜 DOM 객체의 helper 호출 메서드 추가로 확대 |
| v8 | 2026-12-16 16:05 KST | contract | Final follow-up | 최종 Reviewer F1~F6 수정 추가, F1 정책 "깨진 홈 건너뛰고 경고" |

## 최종 결과 (2026-12-16, plan 수준 진행 기록)
- 전체 회귀(승인됨, HEAD 841e8bbd): 새 실패 Python 2건 → T9로 수정. 작업 전부터 있던 Node 9건 → T10으로 수정(사용자 결정 "지금 고침")
- final 재검증(HEAD b98cc436): Python 218, 관련 Node 206 통과. B1 proven. B2 미확인(사용자 결정, Tester 역할 계약 충돌). B3는 라이브러리 경로의 `ARC_MANAGEMENT_BUSY`만 확인하고 TUI 화면은 미확인(사용자 결정)
- 독립 최종 Reviewer: 첫 검토 blocking 없음, important 1·minor 5 → Final follow-up으로 모두 수정, 재확인 2회 뒤 승인
- 상태: 완료. push·배포·설치는 하지 않음
