# ARC 런타임 MCP 일원화와 생성물 커밋 제거 설계

- 날짜: 2026-12-18
- 상태: 검토본 (Architectural spec, 승인 전). OD1 결정(U5), U6, OD2 결정(U7) 반영. 승인본(SHA-256 92d3fded…) 이후 plan 단계 조사(O4·O5·O9·O10) 반영 수정 있음 — plan 승인 요청에 spec diff로 첨부
- 기준: `master` 6680a3238b8e0060b4b2b1a3487ddc0509e385cb (v0.8.3). 작업 브랜치는 `feat/arc-mcp-only-runtime`입니다.
- 계획 문서: `docs/superpowers/plans/2026-12-18-arc-mcp-only-runtime.md` (spec 승인 뒤 Planner가 작성)

## 1. 목적과 배경

### 1.1 왜 하는가

사용자는 CLI와 MCP를 함께 유지보수하는 부담을 없애고, 에이전트가 쓰는 인터페이스를 MCP 하나로 통일하려 합니다. 다만 v0.8에서 토큰 사용량과 성능 때문에 생긴 CLI 예외는 최소한으로 남깁니다. 같은 이유로, 원본(`src/`)과 빌드 생성물(`lib/runtime`, `lib/mcp`, `shared/skill/runtime`)을 둘 다 커밋하는 관리 부담도 이번 작업에서 없앱니다.

### 1.2 범위

이 작업은 두 단계로 진행하고, 단계마다 따로 검증합니다.

- **(b) 생성물 커밋 제거** (먼저 진행): 생성물을 Git 추적에서 빼고, 배포·체크아웃 설치·테스트 전에 빌드합니다. `runtimeHash`는 바뀌지 않습니다.
- **(a) MCP 일원화와 CLI 의존 제거**
  - MCP 서버, TUI, 관리 기능은 런타임 코어의 구조화 API `executeWorkflowRequest`를 직접 호출합니다 (U6). MCP는 코어 `cli.mjs`를 import하지 않고 argv를 만들지 않습니다.
  - 코어의 argv 해석은 한도를 넘는 event 없는 `observe` 대기용으로만 남습니다.
  - TUI의 브리지 취소 안내는 TUI가 직접 취소하도록 바꿉니다 (U5).
  - 여러 워크플로 상태는 새 MCP 도구 `arc_status_batch`로 한 번에 조회합니다.
  - MCP 장애 때 CLI로 다시 실행하던 규칙은 없앱니다.
  - Grok은 호스트로 쓰는 것을 보류합니다.
  - 이 단계에서 `runtimeHash`가 한 번 바뀝니다. 진행 중이던 워크플로는 기존 버전 전환 절차로 이어 가고, 혼합 라우팅 사용자는 Configure를 다시 실행합니다 (4.5).

## 2. 목표, 비목표, 반목표

**목표**
- G1: 상태를 바꾸는 명령과 단건 읽기 명령의 에이전트 경로를 MCP 하나로 줄입니다.
- G2: 에이전트용 CLI는 한도 초과 event 없는 `observe` 대기만 받습니다.
- G3: 여러 워크플로를 동시에 조회하는 일을 MCP에서 처리하되, 지금 CLI보다 느리지 않게 합니다.
- G4: 생성물 85개 파일을 커밋하지 않습니다. 원본은 `src/` 하나만 관리합니다.
- G5: npm 패키지 파일 집합은 기준 커밋과 같게 유지합니다. `runtimeHash`는 (b)에서는 유지하고 (a)에서 한 번만 바뀝니다. 런타임 버전 이름(`runtime: "cooperative-9"`)과 `policyHash`는 유지합니다.
- G6: MCP 서버, TUI, 관리 기능이 워크플로 명령을 실행할 때 CLI 진입 모듈과 argv 형식에 의존하지 않습니다. 실행 계약은 코어 API 하나입니다.

**비목표**
- 바꾸지 않는 것: 사람용 `arc`(TUI 관리, `arc watch`), 관리 MCP 도구 4개, 관리 도구의 `lib/tui` 모듈 의존, 역할 감시 프로세스, MCP 서비스 설치 방식
- MCP 응답 형식(`exitCode`·`result` 봉투, `view`의 summary/full)은 바꾸지 않습니다.
- 미사용 코드 정리(J7), 런타임 모듈 목록 3중 중복 해소(J18), 패키지 버전 변경과 배포는 하지 않습니다.
- Grok 호스트 MCP 검증은 하지 않습니다 (U4).

**반목표** (기술적으로 돌아가도 실패로 봅니다)
- 긴 대기나 동시 조회의 토큰·속도가 v0.8.3보다 나빠지는 것
- 업그레이드 직후 진행 중인 워크플로가 예고 없이 version hold에 걸리거나, 새 워크플로로 다시 시작해야 하는 것
- 배포 tarball의 파일 집합이 의도치 않게 바뀌는 것
- 원본과 생성물이 어긋난 채 배포되는 것
- 유효한 입력에 대한 MCP 도구 응답이 바뀌는 것

## 3. 현재 동작과 근거

- MCP 런타임 도구 16개는 런타임 코어 `~/.arc/runtime/cli.mjs`를 import합니다 (`src/mcp/config.mts:53-56`, `src/mcp/tools.mts:316-330`). 도구마다 argv를 만들어(`tools.mts:215-221`) 같은 프로세스에서 `runWorkflowCommand`를 호출하고, 출력된 JSON 한 줄을 다시 파싱합니다 (`tools.mts:452-463, 356-365`).
- `runWorkflowCommand`(`src/runtime/command.mts:92-167`)는 세 종류 명령의 argv와 stdin을 해석하고, 출력을 JSON 한 줄로 씁니다.
  - handoff-record (`:22-57`)
  - 라우팅 명령 8개 (`:58-90, 98-160`)
  - cooperative 명령 6개 (`:108-113, 161`)
  - 종료 코드: allow 0, deny 2, hold 3, 예외 1 (`:162-165`)
- 코어 `cli.mts`는 `runWorkflowCommand`를 다시 export하고 main 분기에서 실행합니다 (`src/runtime/cli.mts:1-8`).
- 에이전트가 쓰는 CLI 진입점은 플랫폼 홈의 `skills/arc/runtime/cli.mjs` shim입니다 (`shared/skill/references/coordination-common.md:133`). 설치기가 템플릿으로 생성하고, 코어 `cli.mjs`의 `runWorkflowCommand`를 import해 실행합니다 (`lib/installer/runtime-core.mjs:20-31`, `lib/installer/plan.mjs:38`).
- 관리 기능은 패키지 `lib/runtime/command.mjs`의 `runWorkflowCommand`에 argv를 넘겨 cooperative 명령을 실행합니다 (`lib/management/workflow.mjs:6, 46-51`).
- `runtimeHash`는 `COOPERATIVE_RUNTIME_MODULES` 바이트로 계산합니다. 이 목록에는 `cli.mjs`와 `command.mjs`가 들어 있고 shim은 빠져 있습니다 (`src/runtime/bootstrap.mts:11-16, 21-26`). 비교 지점은 `src/runtime/role-routing.mts:121-122`와 `src/mcp/tools.mts:303, 443`입니다. 같은 목록이 `src/mcp/tools.mts:225-234`와 `lib/installer/runtime-assets.mjs`에 중복되어 있습니다.
- 혼합 라우팅 마커는 Configure 때 그 시점의 `runtimeHash`를 기록하고(`lib/installer/role-routing.mjs:225`), 라우팅 검사가 현재 값과 다르면 `Runtime mismatch`로 막습니다 (`src/runtime/role-routing.mts:121-122`). ARC 규칙은 "협력 런타임 버전이 바뀌는 업그레이드 뒤에는 Configure를 다시 실행하고, 그 전까지 라우팅은 `activation_unverified`로 보류된다"고 정합니다 (`coordination.md` Shared dispatch rules 마지막 항목).
- 버전이 바뀐 워크플로의 처리
  - 저장된 `versions`와 현재 값이 다르면 hold `cooperative.versions`가 되고 `versionChange`가 붙습니다 (`src/runtime/evaluate.mts:143`).
  - `policy`나 `runtime` 이름이 바뀌었거나 계획 단계가 끝나지 않았으면 `start-new-workflow`입니다. 해시만 바뀌었고 막는 항목이 없으면 `record-version-transition`입니다 (`src/runtime/verification.mts:26-49`).
  - 전환은 Orchestrator가 사용자 승인과 함께 기록하고, 승인은 전환마다 새로 받습니다 (`verification.mts:51-63`, `handoff-common.md:180`).
- 실행 중인 디스패치가 있으면 코어 교체가 거부됩니다 (`ARC_RUNTIME_CORE_BUSY`, `coordination-common.md:185`).
- 역할 감시 프로세스는 shim이 아니라 자기 모듈을 직접 분리 실행합니다 (`src/runtime/role-supervisor.mts:531-537`).
- 브리지 자식이 라우팅하지 못하게 막는 가드는 `runWorkflowCommand` 안에서 `io.env ?? process.env`를 봅니다 (`command.mts:101-102`). MCP는 `config.env`를 넘기므로 이 가드에 걸리지 않습니다 (`tools.mts:453`).
- 경로 선택 규칙은 `coordination-common.md:120-158`에 있습니다.
  - 규칙 1: 한도 초과 `observe`와 큰 상태의 동시 `status`는 CLI
  - 규칙 2: 도구가 노출되지 않은 호스트(Grok 포함)는 CLI
  - 규칙 3: MCP 장애 시 CLI로 한 번 다시 실행
- `OBSERVE_WAIT_LIMIT_MS`는 claude 49000, codex 162000, gemini 0, grok 0입니다 (`src/mcp/tools.mts:81-82`). Gemini MCP는 `supported: true`(`lib/platforms/gemini.mjs:14`)이고, Grok은 `supported: false`, `child_isolation_unverified`입니다 (`lib/platforms/grok.mjs:13-18`).
- 생성물과 빌드
  - `scripts/build-mcp.mjs`가 tsc로 `lib/mcp`와 `lib/runtime`을 만들고 `--check`로 바이트를 비교합니다 (`:8-32, 40-99`).
  - `scripts/update-runtime-assets.mjs`는 `lib/runtime/*.mjs`와 `lib/policy/role-policy.json`을 `shared/skill/runtime`에 복사합니다 (`:16-23`).
  - `.gitignore`에는 생성물 경로가 없습니다.
- 매니페스트
  - `scripts/update-manifest.mjs`는 없는 경로를 조용히 건너뜁니다 (`:12`, 루트 목록 `:24`).
  - `verifyPayload`는 루트 아래 모든 파일이 매니페스트에 있고 해시가 맞아야 통과합니다. 생성물도 필수 목록에 들어 있습니다 (`lib/installer/manifest.mjs:50, 57-62, 70`).
  - 설치기는 `lib/runtime`을 import합니다 (`lib/installer/manifest.mjs:4-5`).
- 배포
  - `buildReleaseArtifact`는 작업 트리에서 직접 파일을 읽습니다 (`lib/release/artifact.mjs:33, 39-60, 125-126`). staging에서는 `update-manifest`만 실행합니다 (`:61-64, 136`). `scripts/update-manifest.mjs`는 `package.json` `files`에 들어 있습니다.
  - `package.json`에 `build` 스크립트와 lifecycle hook을 두는 것은 금지되어 있습니다 (`lib/release/artifact.mjs:24-26`, `lib/installer/manifest.mjs:32`).
  - CI에는 `npm ci`가 없습니다. 순서는 `update-manifest --check` → `pack:release` → `verify-release`입니다 (`.github/workflows/npm-publish.yml:43-74, 139-179`).
  - release 잡은 `git status`가 정확히 세 파일 변경인지 검사합니다 (`:111-119`).
- 체크아웃 설치는 `install.command`가 빌드 없이 `bin/arc.mjs`를 실행하는 방식입니다 (`install.command:1-5`).
- 테스트 실행기는 빌드를 먼저 하지 않습니다 (`tests/node/run-suites.mjs:5-25`).
- TUI는 실행 중인 브리지를 강제 종료하기 전에 shim `cancel` 명령을 안내합니다 (`lib/tui/app.mjs:73-74`).

## 4. 설계

### 4.1 남는 Node 진입점과 호출 경로

| 진입점·호출자 | 용도 | 변경 |
|---|---|---|
| `bin/arc.mjs` → `lib/cli/root.mjs` | 사람용 TUI 관리와 `arc watch` | 없음 |
| 플랫폼 홈 `skills/arc/runtime/cli.mjs` shim | 에이전트의 한도 초과 `observe` 대기 | 파일은 그대로. 코어 argv가 `observe`만 받으므로 실제로 쓸 수 있는 명령이 줄어듦 (A1) |
| 코어 `~/.arc/runtime/cli.mjs` | shim이 import하는 argv 진입 모듈 | 없음 (`runWorkflowCommand` 다시 export) |
| 코어 `~/.arc/runtime/command.mjs` | `executeWorkflowRequest`(API)와 `runWorkflowCommand`(argv, `observe` 전용) | 변경 (A1, A7) |
| MCP 서버 서비스 (`lib/installer/mcp-service.mjs`) | MCP 도구 제공 | 코어 `command.mjs`의 API를 호출하고 새 도구를 등록함 (A2, A3) |
| TUI 강제 종료 흐름 (`lib/tui/app.mjs`) | 브리지 취소 | API를 직접 호출 (A6) |
| 관리 기능 워크플로 실행 (`lib/management/workflow.mjs`) | cooperative 명령 실행 | argv 대신 API 호출 (A8) |
| `role-supervisor` 분리 실행 (`src/runtime/role-supervisor.mts:531-537`) | 브리지 자식 감시 | 없음 |
| `install.command` | 체크아웃 설치 | 빌드 단계 추가 (B5) |

### 4.2 (b) 단계: 생성물 커밋 제거

- **B0 (선행 조건 O1)**: B1을 하기 전에 빌드 재현성을 실행으로 확인합니다 (7.1절). 실패하면 (b)를 멈추고 사용자에게 돌아갑니다. 생성물 바이트가 바뀌면 `runtimeHash`가 바뀌기 때문입니다.
- **B1 Git 추적 해제**
  - `.gitignore`에 `/lib/runtime/`, `/lib/mcp/`, `/shared/skill/runtime/`을 추가합니다.
  - 생성물 85개 파일을 커밋에서 제거하는 Git 작업(`git rm --cached`)은 Orchestrator가 합니다. 작업 트리 파일은 그대로 두고, 이후에는 빌드로 다시 만듭니다.
  - `shared/skill/runtime`에 `update-runtime-assets` 출력 말고 다른 파일이 없다는 전제는 plan 단계에서 확인합니다 (O5).
- **B2 빌드 스크립트**: 새 `scripts/build.mjs`가 `build-mcp.mjs`(쓰기)와 `update-runtime-assets.mjs`(쓰기)를 차례로 실행합니다. `--check`를 주면 두 스크립트의 check 모드를 실행합니다. `package.json`에는 `build` 스크립트를 넣지 않습니다 (금지 규칙 준수).
- **B3 `build-mcp.mjs --check`의 의미 변경**: "커밋된 출력과 비교"가 아니라 "작업 트리의 현재 출력과 새 빌드를 비교"로 읽힙니다. 비교 대상 경로는 그대로이므로 코드 변경은 오류 메시지와 출력이 없을 때의 처리로 한정합니다. 출력이 없으면 "build first"로 실패합니다.
- **B4 매니페스트** (J13)
  - 커밋하는 `MANIFEST.sha256`은 생성물의 해시도 계속 담습니다. 재현 빌드가 이 해시와 일치해야 합니다.
  - `update-manifest.mjs`는 기존 매니페스트에 있던 `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/` 항목의 파일이 없으면 "generated output missing; run scripts/build.mjs"로 실패합니다. 지금처럼 조용히 빼지 않습니다.
  - 생성 모듈을 의도적으로 지울 때만 `--prune-generated` 플래그를 줍니다.
  - staging에서 다시 만들 때(`artifact.mjs:62`)도 같은 규칙이 적용됩니다.
- **B5 체크아웃 설치**
  - `install.command`는 `node_modules`가 없으면 `npm ci --ignore-scripts`를 실행하고, `node scripts/build.mjs`를 실행한 뒤 `bin/arc.mjs`를 실행합니다. 인자는 그대로 넘깁니다.
  - 빌드가 실패하면 그 상태로 멈추고 종료 코드를 그대로 돌려줍니다.
  - 네트워크가 필요해지는 것은 이 결정의 결과입니다 (J15).
- **B6 배포**
  - 로컬 배포 스크립트 `scripts/deploy.sh`도 `npm version` 뒤, 매니페스트 갱신 앞에 `node scripts/build.mjs`를 실행합니다. 오래된 생성물이 배포되는 것을 막습니다.
  - `npm-publish.yml`의 rehearse, release, publish 잡은 체크아웃 뒤 `npm ci --ignore-scripts`와 `node scripts/build.mjs`를 먼저 실행하고, 그다음 기존 단계를 실행합니다.
  - release 잡은 `npm version` 뒤에 빌드를 다시 하고 나서 `update-manifest`를 실행합니다. 생성물에 버전이 들어가는지와 상관없이 항상 그렇게 합니다.
  - release 잡의 `git status` 검사는 그대로 둡니다. 생성물은 ignore되어 표시되지 않습니다.
  - `pack:release`(`artifact.mjs`)는 바꾸지 않습니다. 작업 트리의 생성물을 읽고 `verifyPayload`로 매니페스트와 일치하는지 확인하는 기존 동작이 신선도 검사 역할을 합니다.
- **B7 테스트 실행**: `tests/node/run-suites.mjs`는 테스트 전에 `scripts/build.mjs`를 실행하고, 실패하면 중단합니다. 단일 테스트 파일을 직접 실행할 때는 먼저 빌드해야 한다고 문서에 적습니다.
- **B8 문서**: `docs/harness-operation.md:562, 574`의 유지보수 명령과 README의 체크아웃 설치·개발 절차를 새 빌드 흐름으로 고칩니다. README에서 고칠 위치는 O4에서 확정합니다.

### 4.3 (a) 단계: MCP 일원화와 CLI 의존 제거

- **A7 코어 API `executeWorkflowRequest`** (U6, J24–J28)
  - **위치**: `src/runtime/command.mts`의 새 export입니다. 새 모듈을 만들지 않으므로 `COOPERATIVE_RUNTIME_MODULES`, `RUNTIME_CORE_MODULES`(`tools.mts:225-234`), `lib/installer/runtime-assets.mjs`, 매니페스트 필수 목록은 바뀌지 않습니다 (J24).
  - **시그니처**: `executeWorkflowRequest(request, options?) → Promise<{exitCode: 0|1|2|3, result: object}>`
    - `request = {command, cwd, workflowId?, slug?, input?}`
    - `command`는 지금의 명령 문자열을 그대로 씁니다: `init`, `record`, `status`, `reconcile`, `prepare`, `result`, 라우팅 8개, `handoff-record write`, `handoff-record save-revision`.
    - `input`은 파싱이 끝난 JSON 값입니다. 없으면 `undefined`입니다.
    - `options = {env?}`. 생략하면 `process.env`를 씁니다.
  - **출력**: 지금 JSON 한 줄로 쓰던 결과 객체 그대로입니다. `start-host-service`는 `shapeStartHostServiceResult`를 적용한 결과입니다. 종료 코드 규칙은 지금과 같습니다.
    - `workflowId` 키를 붙이는 방식, 라우팅 예외의 `activation_unverified` hold, cooperative 예외의 `cooperative.error` hold, handoff 실패의 `handoff_write_failed`(write만 `fallback: "inline"`)도 지금과 같습니다 (`command.mts:49-56, 160-165`).
  - **입력 검증 위치 (신뢰 경계)**: 코어가 유일한 판정자입니다 (J25).
    - 코어 검사 항목: `command` 종류, `cwd` 절대·정규화 경로, `workflowId` 형식과 필수 여부(`routing-status`·`cleanup-dispatches`만 선택), `slug`, `input`의 키 집합과 값(기존 `validateCooperativeCommand`, 라우팅 허용 키 표, handoff 키 검사)
    - 결과는 지금과 같은 형식입니다. 라우팅은 `invalid_request`와 `invalidFields`, cooperative는 `cooperative.error` hold, handoff는 `handoff_write_failed`입니다.
    - MCP 스키마(`toolInputSchema`, `INPUT_GUIDES`)는 지금처럼 최상위 형식 검사와 안내만 맡습니다. 코어 판정을 대신하지 않습니다.
  - **입력이 없을 때**: `input === undefined`는 지금의 빈 stdin과 같게 처리합니다.
    - `cleanup-dispatches`: 입력 없음 허용
    - 그 밖의 라우팅 명령: `invalidFields`에 `input` `invalid_value`
    - `status`: 입력을 받지 않음
    - 그 밖의 cooperative 명령과 handoff: 각각의 실패 결과
    - 메시지 문구는 달라질 수 있지만 `decision`, `ruleIds`, `reasonCode`, 종료 코드는 같습니다.
  - **`ARC_BRIDGE_CHILD` 가드**: `executeWorkflowRequest` 안으로 옮깁니다. 라우팅 명령이고 `options.env`에 `ARC_BRIDGE_CHILD`가 있으면 지금과 같은 거부 결과와 종료 코드 2입니다 (J26). argv 경로와 API 경로 모두 이 함수를 거치므로 가드는 한 곳에만 있습니다. MCP는 지금처럼 `config.env`를 넘깁니다.
  - **런타임 버전 이름**: `bootstrap.mts`의 `runtime: "cooperative-9"`와 `policy: "1"`은 바꾸지 않습니다 (J28, 4.5).
- **A1 argv 어댑터 축소** (J1, J9 대체)
  - `runWorkflowCommand(args, io)`는 첫 인자가 `observe`일 때만 처리합니다.
  - 기존 형식(`--cwd`, `--workflow`, `--input -`)과 stdin JSON을 읽은 뒤 `event` 키가 있으면 거부합니다. 없으면 `executeWorkflowRequest({command: 'observe', ...}, {env: io.env})`의 결과를 JSON 한 줄로 쓰고 종료 코드를 돌려줍니다.
  - argv 형식 오류는 지금처럼 `invalid_request`와 `invalidFields`(종료 코드 2)로 돌려줍니다.
  - 그 밖의 명령(handoff-record 포함)은 JSON 한 줄과 종료 코드 2로 끝납니다: `{"workflowId":null,"decision":"deny","reasonCode":"cli_command_not_supported","message":"Use the ARC MCP tools on server arc."}`
  - cooperative 명령과 handoff-record의 argv 해석 코드(`command.mts:22-37, 108-113`의 해당 부분)와 `observe`를 뺀 라우팅 argv 처리는 지웁니다.
  - shim 템플릿과 코어 `cli.mts`는 바꾸지 않습니다. 업그레이드 전에 설치된 shim도 새 코어를 import하므로 같은 제한이 걸립니다.
- **A2 MCP 호출 경로 교체** (U6, J19, J27)
  - `runtimeCorePaths`에 `command`(`<root>/command.mjs`)를 추가합니다 (`src/mcp/config.mts:53-56`). 런타임 로더는 이 파일을 import하고 `executeWorkflowRequest` export가 있는지 확인합니다 (`tools.mts:316-330`). 코어 `cli.mjs`는 더 이상 import하지 않습니다.
  - `buildCommandArgs`, `RuntimeIO`, 출력 문자열 수집, `readRuntimeResult`를 지웁니다. 도구 정의는 `args` 대신 `command` 문자열을 갖습니다.
  - 호출은 `executeWorkflowRequest({command, cwd, workflowId: params.workflow, slug: params.slug, input: params.input}, {env: {...config.env}})`입니다.
  - 결과가 객체가 아니거나 종료 코드가 0–3 정수가 아니면 `runtime_output_invalid`를 돌려줍니다. 예외는 `runtime_threw`입니다.
  - 응답을 바이트 단위로 같게 유지하기 위해, 받은 `result`를 `JSON.parse(JSON.stringify(result))`로 한 번 정규화한 뒤 view 요약을 적용합니다 (J27).
  - `CLI_ONLY_COMMANDS`, `cliOnly` 옵션, `mcp_cli_only_command`를 제거합니다 (`tools.mts:50, 63, 111, 417, 433-435`). `mcp_long_wait_unsupported`는 유지합니다.
  - view 설명의 "complete CLI result"는 "complete runtime result"로 바꿉니다 (`tools.mts:84-85, 94`, J30). 응답 형식은 바꾸지 않습니다.
- **A3 `arc_status_batch`** (J8)
  - 입력: `{platform, cwd, items: [{workflow, cwd?}] (1–20개, workflow+cwd 쌍 중복 금지), view?: "summary"|"full"}`. `items[].cwd`를 생략하면 최상위 `cwd`를 씁니다.
  - 서버 공통 검사는 기존 `execute`와 같은 순서로 한 번만 합니다: disabled, platform, core 상태, version mismatch.
  - 각 항목은 `executeWorkflowRequest({command: 'status', ...})`로 동시에 실행합니다(`Promise.all`). 항목별 요약은 기존 `summarizeStatus`를 씁니다.
  - 응답: `{exitCode: 0, result: {view, items: [{workflow, cwd, exitCode, result} | {workflow, cwd, serverError: {code, message}}]}}`. 항목 하나가 실패해도 나머지는 돌려줍니다.
  - 입력 형식이 맞지 않으면 `invalid_request`와 종료 코드 2입니다.
  - `server.mts`의 등록 목록(`:199-203`)과 `INPUT_GUIDES`에 추가합니다. 기존 `arc_status`는 바꾸지 않습니다.
- **A4 경로 규칙 다시 쓰기** (`coordination-common.md:120-158, 191`). 영문 규칙 문안의 요지:
  1. "MCP is the only path for every ARC runtime command, with one exception: use the CLI for `observe` without an event when `waitMs` is greater than the platform's `observeWaitLimitMs`." 한도를 읽는 방법과 `mcp_long_wait_unsupported` 설명은 유지합니다. 동시 `status` CLI 예외 문장은 지우고 "To read several workflows at once, call `arc_status_batch`"로 바꿉니다. CLI가 다른 명령에 `cli_command_not_supported`를 돌려준다는 문장을 추가합니다.
  2. 호스트에 ARC 도구가 노출되지 않는 경우(등록 없음, MCP Off, Grok처럼 지원하지 않는 호스트)에는 이 호스트에서 ARC 워크플로를 실행할 수 없다고 밝히고 멈춥니다. MCP Off면 사용자에게 `arc`에서 켜도록 안내합니다. deferred tool 판정 문장은 유지합니다.
  3. 연결 거부, 서버 중단, `isError: true`일 때 CLI로 다시 실행하지 않습니다.
     - `runtime_version_mismatch`와 `server_disabled`이면 `arc`에서 MCP를 끄고 켜거나 업그레이드하도록 안내합니다.
     - 실행 여부가 불확실한 timeout이나 끊김: 상태 변경 명령은 다시 보내지 않고 `arc_status`나 `arc_routing_status`로 확인합니다. 그 확인도 실패하면 Stop-and-inspect를 따릅니다. 읽기 전용 명령은 MCP로 한 번만 다시 시도합니다 (J20).
  4. 경로 전환 규칙(:129)은 지웁니다.
  - `handoff-record` 문단(:131)에서 CLI 문구를 지웁니다. inline fallback은 유지합니다.
  - 인자 표(:133-156)는 `observe` 행에만 CLI 인자를 남기고, 나머지 런타임 도구는 "None: MCP only"로 바꿉니다. `ARC_RUNTIME_ENTRY` 정의는 유지합니다.
  - :158의 샌드박스 문단에서 CLI 경로 비교 문장을 지웁니다. 서버가 호스트 샌드박스 밖에서 실행된다는 설명은 유지합니다.
  - :191 브리지 절의 "On the CLI path" 문장은 `observe` 대기에만 해당하도록 줄입니다.
  - :229-230의 "On a Codex host ask the user for escalation approval each time any runtime command ... runs"는 CLI(`observe` 대기)가 실행될 때로 좁힙니다. MCP 경로는 서버가 호스트 샌드박스 밖에서 실행되므로(:158) 해당하지 않습니다. 고정 문장 RP-509와 `docs/harness-operation.md:551`(한국어 대응 문장 포함)도 함께 고칩니다 (BC6).
- **A5 그 밖의 스킬 문서**
  - `git-recovery-common.md:15, 19`와 플랫폼별 `worktree-creation.md:8`은 CLI `handoff-record` 명령을 `arc_handoff_record_write` / `arc_handoff_record_save_revision`으로 바꿉니다.
  - `handoff-common.md`, `verification-common.md`, `planning-common.md`, `handoff-prep-common.md`, `cooperative-cli.md`에서 CLI 호출을 지시하는 문장을 MCP 도구 호출로 바꿉니다.
  - "cooperative CLI"처럼 런타임 구성요소의 이름으로 쓰인 표현은 바꾸지 않습니다 (J21). 문장 전수 목록은 O4입니다.
  - `tests/node/fixtures/rule-pins.json` 고정값을 갱신합니다.
- **A6 TUI가 브리지를 직접 취소** (U5)
  - 대상: TUI 강제 종료 흐름에서 실행 중인 브리지 항목입니다 (`lib/tui/app.mjs:55`의 `route==='bridge' && !forceFinishable`). 지금은 shim `cancel` 명령을 안내만 합니다 (`:70-75`).
  - 바뀐 동작: 사용자가 확인하면 TUI가 항목마다 `cancel`을 직접 실행하고 결과(취소됨, 실패와 사유)를 보여줍니다. 그 뒤 차단 디스패치 목록을 다시 모아 기존 강제 종료 흐름을 이어 갑니다.
  - 실행 방식: 패키지 `lib/runtime/command.mjs`의 `executeWorkflowRequest({command: 'cancel', cwd: <repository>, workflowId, input: {hostPlatform: entry.hostPlatform, executionEnvironment, dispatchId}})`를 같은 프로세스에서 호출합니다. 관리 기능이 패키지 런타임을 import하는 기존 방식과 같습니다 (`lib/management/workflow.mjs:6`). argv와 shim을 거치지 않습니다.
  - 프로젝트 경로: 지금 차단 항목(`lib/installer/role-routing.mjs:146`)에는 경로가 없어 안내 문구도 `<project>` 자리표시자를 씁니다. TUI는 디스패치의 저장소 기록(`readRepositoryRecord`, `src/runtime/role-dispatch-store.mts:261-275`)에서 경로를 읽습니다. 기록이 없거나 읽을 수 없으면 그 항목은 자동 취소하지 않고, "ARC 세션에서 `arc_cancel`로 취소한 뒤 다시 시도" 안내를 보여줍니다 (BC3).
  - 바뀌지 않는 것: 강제 종료 가능 항목(`forceFinishable`)의 기존 처리, 관리 작업 잠금
  - `executionEnvironment`: 차단 항목(`blockingDispatch`)에는 없지만 lease에는 필수 키로 있습니다 (`src/runtime/role-dispatch-store.mts:22, 86`). TUI는 `entry.home`에서 그 디스패치의 lease를 읽어 기록된 값을 그대로 넘깁니다. `cancel`은 값이 호스트 목록에 속하는지만 검사합니다 (`src/runtime/role-bridge.mts:31-32, 381-413`). `lib/installer/role-routing.mjs`는 바꾸지 않습니다 (BC5).
  - 저장소 기록: `readRepositoryRecord(entry.home, dispatchId)`로 읽습니다. lease와 sidecar가 같은 디렉터리에 있으므로 `entry.home`을 써도 됩니다 (`role-dispatch-store.mts:229, 274-281`, `lib/installer/role-routing.mjs:146, 153, 158`).
  - 메뉴: 지금은 실행 중인 브리지만 있으면 Active dispatches 메뉴에 실행 동작이 없습니다 (`lib/tui/app.mjs:92`). 실행 중인 브리지가 있으면 "Cancel live bridges and retry" 동작을 추가합니다.
  - 취소 실패: 항목별 결과 페이지를 보여주고 그 흐름을 멈춥니다(`return false`). 기존 강제 종료 실패 처리(`:95-96`)와 같은 방식입니다. 현재 anchor가 아닌 홈의 오래된 lease는 `cancel`이 `invalid_request`로 거부하며, 그 사유를 그대로 보여줍니다 (BC5).
- **A8 관리 기능의 워크플로 실행** (J29)
  - `executeWorkflow`(`lib/management/workflow.mjs:46-51`)는 argv와 출력 문자열 대신 `executeWorkflowRequest({command, cwd, workflowId, input})`를 호출하고, `workflowView(result, exitCode)`를 그대로 씁니다.
  - `prepareWorkflow`의 사전 검사와 `workflowView`의 비공개 처리는 바꾸지 않습니다.

### 4.4 Grok 호스트 보류 (U4, J11)

- `grok/skill/SKILL.md:14`의 Runtime call gate를 다음 뜻으로 바꿉니다: "ARC runtime tools are not available on a Grok host in this release; stop and tell the user to run the workflow from a supported host."
- 규칙 2에서 Grok 설명은 "unsupported host"로 정리합니다.
- `lib/platforms/grok.mjs`(`supported:false`)는 바꾸지 않습니다. `grok/AGENTS.md`, `grok/agents/*`, 브리지 자식 계약(`grok-stream.mts`)도 바꾸지 않습니다. Grok 설치 payload는 계속 설치합니다. 다른 호스트가 Grok을 역할 실행자로 부르는 브리지 경로는 그대로입니다.

### 4.5 런타임 버전 값 변경 대응

- **언제 바뀌나**: (b)는 `runtimeHash`를 바꾸지 않습니다 (O1). (a)는 `command.mts`를 바꾸므로 `runtimeHash`가 한 번 바뀝니다. `runtime: "cooperative-9"`, `policy: "1"`, `policyHash`는 그대로입니다 (J28).
- **진행 중인 워크플로에 미치는 영향** (기존 동작, 새 코드 없음)
  - 업그레이드 뒤 이전 버전으로 만든 워크플로는 첫 평가에서 hold `cooperative.versions`와 `versionChange`를 받습니다 (`evaluate.mts:143`).
  - 버전 이름이 같으므로 막는 항목이 없으면 다음 동작은 `record-version-transition`입니다. 새 워크플로를 시작하지 않습니다 (`verification.mts:32, 48`).
  - 막는 항목(끝나지 않은 계획 단계, 해결되지 않은 commit·외부·기타 intent)이 있으면 `handoff-common.md:180` 절차대로 정리합니다. 계획 단계가 끝나지 않았으면 새 워크플로가 필요합니다.
  - 전환 뒤 문서 승인, 커밋된 태스크, 배정은 유지됩니다. 커밋되지 않은 태스크는 Tester 검사와 수락을 다시 받고, 최종 리뷰를 다시 실행합니다.
- **실행 중인 디스패치**: 리스가 끝나지 않았으면 코어 교체 자체가 거부됩니다 (`ARC_RUNTIME_CORE_BUSY`).
- **혼합 라우팅 마커** (O10 해소)
  - 마커는 Configure 때의 `runtimeHash`를 기록합니다 (`lib/installer/role-routing.mjs:225`).
  - 업그레이드가 성공하면 재적용 단계가 마커를 현재 `runtimeHash`로 다시 씁니다: `lib/management/update.mjs:33-47` → `reapply.mjs:73-123` → `operations.mjs:182-205` → `role-routing.mjs:203-262`(`:215-221` 해시 계산, `:225` 기록).
  - 재적용이 확인을 요구해 보류(`held`, `reapply.mjs:21, 52`)되면 마커가 그대로 남아 라우팅이 `Runtime mismatch`로 막힙니다. 이때만 기존 규칙대로 Configure를 다시 실행합니다. 새 동작은 넣지 않습니다 (BC4).
- **사전 알림** (반목표 대응)
  - `README.md`에 "이 버전으로 올리면 진행 중인 워크플로는 버전 전환 승인이 필요하다. 가능하면 끝낸 뒤 올리라. 혼합 라우팅을 쓰는데 업그레이드 뒤 재적용이 보류되었다고 나오면 Configure를 다시 실행하라"는 업그레이드 안내를 추가합니다.
  - TUI 경고 화면은 추가하지 않습니다 (U7: 현재 사용자가 개발자 한 명뿐이라 README 안내와 보류 응답의 `versionChange`·`nextActions`로 충분함).
- **에이전트 규칙**: `cooperative.versions` 처리 절차는 이미 있으므로(`handoff-common.md:180`) 바꾸지 않습니다.
- **MCP와 shim**: 업그레이드는 서버 재시작을 포함하므로 새 서버가 새 코어 API를 씁니다. 서버와 코어의 버전이 어긋나면 기존 `runtime_version_mismatch`로 막힙니다 (`tools.mts:439-443`). 이전 shim도 새 코어를 import하므로 A1 제한이 바로 적용됩니다.
- **결과**: MCP가 꺼져 있거나 서버가 내려가 있으면 ARC 워크플로를 실행할 수 없습니다. 복구는 `arc` TUI에서 합니다 (Status, MCP 끄고 켜기, Upgrade).

## 5. 계약 변경 요약

| 계약 | 이전 | 이후 |
|---|---|---|
| 에이전트용 CLI (shim → 코어 argv) | 16개 명령 | event 없는 `observe`만. 그 밖은 `cli_command_not_supported`, 종료 코드 2 (호환성 깨짐) |
| 코어 API | `runWorkflowCommand(argv, io)` 하나 | `executeWorkflowRequest(request, {env})` 추가. `runWorkflowCommand`는 `observe` 전용 |
| MCP → 런타임 의존 | 코어 `cli.mjs` import, argv 조립, 출력 파싱 | 코어 `command.mjs`의 `executeWorkflowRequest` 직접 호출 |
| TUI·관리 기능 → 런타임 | argv (관리), shim 명령 안내 (TUI) | `executeWorkflowRequest` 직접 호출 |
| MCP 런타임 도구 | 16개 | 16개 그대로(유효 입력의 응답 동일) + `arc_status_batch` |
| MCP 거부 코드 | `mcp_long_wait_unsupported`, `mcp_cli_only_command` | `mcp_long_wait_unsupported`만 |
| MCP 장애 처리 | CLI로 한 번 다시 실행 | 다시 실행하지 않음. 읽기는 MCP로 한 번 재시도, 쓰기는 상태 확인 |
| 관리 도구 4개 | 변경 없음 | 변경 없음 |
| `runtimeHash` | 기준값 | (b) 끝에서 같음. (a) 끝에서 한 번 바뀜 |
| 런타임 버전 이름, `policyHash` | `cooperative-9`, 기준값 | 같음 |
| 진행 중 워크플로 | — | 업그레이드 뒤 `cooperative.versions` hold → 사용자 승인 후 버전 전환으로 계속 |
| 혼합 라우팅 | — | 업그레이드 뒤 Configure 재실행 전까지 `activation_unverified` (기존 규칙) |
| npm 패키지 파일 집합 | 기준 | 같음 (내용은 의도한 변경만) |
| 체크아웃 설치 | 빌드 없음 | `npm ci`(없을 때)와 빌드 필요 |
| `MANIFEST.sha256` | 원본 + 생성물 해시 | 같음. 생성물 누락 시 갱신 실패 |

## 6. 파일과 계약 변경 표기

| 대상 | 표기 |
|---|---|
| `.gitignore` | 변경 (B1) |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` 커밋본 | 변경 (Git 추적 해제, B1) |
| `scripts/build.mjs` (새 파일) | 변경 (B2) |
| `scripts/build-mcp.mjs` | 변경 (B3) |
| `scripts/update-runtime-assets.mjs` | 변경 없음 (B2가 호출만 함) |
| `scripts/update-manifest.mjs` | 변경 (B4) |
| `MANIFEST.sha256` | 변경 (원본·생성물 해시 갱신) |
| `install.command` | 변경 (B5) |
| `.github/workflows/npm-publish.yml`, `scripts/deploy.sh` | 변경 (B6) |
| `.github/workflows/native-prebuilds.yml` | 변경 없음 (생성물과 무관) |
| `lib/release/artifact.mjs`, `scripts/pack-release.mjs`, `scripts/verify-release.mjs` | 변경 없음 (작업 트리 생성물과 매니페스트 검사로 충분, B6) |
| `package.json` | 변경 없음 (`build` 스크립트 금지, `files` 유지) |
| `tests/node/run-suites.mjs` | 변경 (B7) |
| `src/runtime/command.mts` | 변경 (A1, A7. `runtimeHash` 변경 원인) |
| `src/runtime/cli.mts` | 변경 없음 (`runWorkflowCommand` 다시 export 유지) |
| `src/runtime/bootstrap.mts` | 변경 없음 (모듈 목록과 버전 이름 유지, J24, J28) |
| 그 밖의 `src/runtime/**` (`role-supervisor.mts`, `role-routing.mts`, `cooperative.mts`, `evaluate.mts`, `verification.mts`, `handoff-record.mts` 포함) | 변경 없음 (A7은 기존 함수를 호출만 하고 버전 전환은 기존 동작) |
| `src/mcp/config.mts` | 변경 (A2 `runtimeCorePaths.command`) |
| `src/mcp/tools.mts` | 변경 (A2, A3) |
| `src/mcp/server.mts` | 변경 (A3 등록) |
| `src/mcp/management.mts`, `lib/management/**` 중 `workflow.mjs`를 뺀 나머지 | 변경 없음 (관리 도구와 그 `lib/tui` 의존은 범위 밖) |
| `lib/management/workflow.mjs` | 변경 (A8) |
| `lib/installer/runtime-core.mjs` | 변경 없음 (shim 템플릿 유지, 제한은 코어 A1) |
| `lib/installer/manifest.mjs`, `lib/installer/plan.mjs`, `lib/installer/runtime-assets.mjs` | 변경 없음 (새 모듈 없음, 필수 목록 유지, J18, J24) |
| `lib/installer/role-routing.mjs` | 변경 없음 (마커 기록은 기존 Configure 동작, BC4) |
| `shared/skill/references/coordination-common.md` | 변경 (A4) |
| `shared/skill/references/git-recovery-common.md`, `handoff-common.md`, `verification-common.md`, `planning-common.md`, `handoff-prep-common.md`, `cooperative-cli.md` | 변경 (A5, 문장 목록은 O4). `handoff-common.md:180` 버전 전환 절차는 변경 없음 |
| `{claude,codex,gemini,grok}/skill/references/worktree-creation.md` | 변경 (A5) |
| `grok/skill/SKILL.md` | 변경 (4.4) |
| `{claude,codex,gemini}/skill/SKILL.md` | 변경 없음 (":14 Use the CLI only for the exceptions" 문장이 그대로 맞음) |
| `grok/AGENTS.md`, `grok/agents/*`, `lib/platforms/grok.mjs`, `lib/platforms/gemini.mjs`, `src/runtime/grok-stream.mts` | 변경 없음 (4.4) |
| `lib/policy/role-policy.json`과 역할 프로필의 관리 구역 | 변경 없음 (CLI 경로 문장이 없고 `policyHash` 유지) |
| `lib/tui/app.mjs` | 변경 (A6) |
| TUI Upgrade 확인 화면 | 변경 없음 (U7, README 안내만) |
| 사람용 TUI 브리지 취소 | 변경 (명령 안내 → TUI가 직접 실행) |
| `lib/cli/**`, `lib/watch/**`, `bin/**`, `lib/installer/mcp-service.mjs` | 변경 없음 (4.1) |
| `lib/cli/progress.mjs`, `src/runtime/adapters/*` | 변경 없음 (J7) |
| `README.md`, `README-ko.md` | 변경 (B8, A4 결과, 4.5 업그레이드 안내. 한국어판은 같은 문장의 대응본) |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 (B8, A4 결과, BC6. 한국어판은 대응본) |
| `docs/superpowers/specs/*` 과거 문서 | 변경 없음 (이력 보존) |
| 테스트: `mcp-build`, `manifest`, `npm-publish-workflow`, `runtime-installed-entry`, `mcp-tools`, `runtime-cli`, `tui-app` `.test.mjs`, O5 (2)·(3) 목록의 argv 의존 테스트, fixtures `rule-pins.json`, `runtime-exports.json` | 변경 |
| 테스트: `package`, `runtime-assets`, `installed-layout-golden` `.test.mjs`, fixture `installed-layout-golden.json` | 변경 없음 예상 (빌드 선행만으로 통과. 실패하면 hold 후 보고) |
| 테스트: `tui-package-consumer.test.mjs` | 변경 (생성물을 일부러 지운 뒤 매니페스트를 다시 만드는 호출에 `--prune-generated`) |
| 새 테스트: 코어 API 계약, 버전 전환 회귀 (AC-A9, AC-A10, AC-X3) | 변경 (추가) |
| 그 밖에 argv·생성물·CLI 경로에 기대는 테스트 (argv로 명령을 실행하는 `role-*` 테스트 포함) | plan 단계 O5 분류 결과에 따라 plan에서 파일별로 변경 또는 변경 없음(이유)을 확정합니다 |

## 7. 선행 조건, 수락 기준, 검증

### 7.1 선행 조건 (실행 필요, plan의 첫 검증 태스크)

- **O1 빌드 재현성**: 기준 커밋 6680a323의 깨끗한 체크아웃에서 `npm ci --ignore-scripts`를 하고 `scripts/build-mcp.mjs`(쓰기)와 `update-runtime-assets.mjs`를 실행합니다.
  - (i) 생성된 `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**`의 모든 파일이 6680a323의 커밋본과 바이트 단위로 같아야 합니다.
  - (ii) 출력을 지우고 다시 빌드해도 결과가 같아야 합니다.
  - (iii) 두 결과로 계산한 `runtimeHash`가 기준 커밋의 값과 같아야 합니다.
  - 하나라도 실패하면 (b)를 멈추고 사용자에게 돌아갑니다.
  - 실행 환경(Node 22 또는 24)을 기록합니다. CI는 Node 24입니다.
- **O7 성능** ((a)의 수락 조건): 같은 머신에서 큰 상태를 가진 같은 워크플로 4개를 두고 두 가지를 각각 3회 측정해 중앙값을 비교합니다.
  - (i) 기준선: (a) 단계 시작 전, 즉 A1 적용 전 CLI(기준 커밋의 shim 또는 코어 `cli.mjs` 직접 실행)로 `status` 4개 동시 실행 (참고값 2.6초). A1 이후 shim은 `status`를 거부하므로 기준선은 A1 적용 전에 측정합니다.
  - (ii) `arc_status_batch` 1회 호출의 왕복 시간
  - 기준: (ii)가 (i)보다 크지 않아야 합니다. 추가로 (ii)의 요약 응답 바이트가 (i) 출력 합계보다 크지 않아야 합니다.
  - 실패하면 동시 조회용 CLI 예외를 되살릴지 사용자에게 묻습니다.
  - 측정 스크립트와 MCP 클라이언트 방식은 plan에서 정합니다.

### 7.2 수락 기준

- **AC-B1**: 브랜치에서 `git ls-files lib/runtime lib/mcp shared/skill/runtime`의 결과가 비어 있고, 세 경로가 `.gitignore`에 들어 있습니다.
- **AC-B2**: 깨끗한 체크아웃에서 `node scripts/build.mjs`를 실행한 뒤 `node scripts/update-manifest.mjs --check`가 통과합니다. 빌드 전에는 "run scripts/build.mjs" 메시지와 함께 실패합니다.
- **AC-B3**: `node scripts/build.mjs --check`가 빌드 직후 통과하고, `src/` 수정 뒤에는 실패합니다.
- **AC-B4**: 로컬에서 `pack:release`와 `verify-release` 예행이 통과합니다. tarball 파일 경로 집합이 기준 커밋에서 만든 tarball과 같습니다.
- **AC-B5**: `node_modules`와 생성물이 없는 깨끗한 체크아웃에서 `./install.command --version`이 `npm ci`와 빌드를 거쳐 패키지 버전을 출력합니다. 실행 뒤 `node scripts/build.mjs --check`와 `node scripts/update-manifest.mjs --check`가 통과합니다. (`--version` 자체는 생성물을 import하지 않으므로 빌드 결과는 뒤 두 검사로 확인합니다.)
- **AC-B6**: `npm-publish.yml`의 세 잡에서 `npm ci` → 빌드 → 기존 단계 순서가 지켜지고, release 잡은 버전 변경 뒤 다시 빌드합니다. `npm-publish-workflow.test.mjs`가 이 순서를 고정합니다.
- **AC-A1**: shim과 코어 `cli.mjs`에서 event 없는 `observe`는 기준 커밋과 같은 결과와 종료 코드를 냅니다. event가 있는 `observe`, 다른 라우팅 명령, cooperative 명령, handoff-record는 `cli_command_not_supported`와 종료 코드 2를 돌려줍니다.
- **AC-A2**: 기존 MCP 도구 16개는 유효한 입력에 대해 응답 텍스트(`exitCode`, `result`, summary/full)가 기준 커밋과 바이트 단위로 같습니다(4.5에 따라 바뀌는 `runtimeHash` 값은 제외하고 AC-X1이 검사). 비교용 기준 응답은 (a) 시작 전에 기록합니다 (O12). 잘못된 입력은 `decision`, `ruleIds`, `reasonCode`, 종료 코드, `isError`가 같습니다.
- **AC-A3**: `arc_status_batch` 각 항목의 `result`가 같은 워크플로의 `arc_status`(같은 view) 결과와 같습니다. 항목 0개, 21개, 중복은 `invalid_request`입니다. 한 항목의 실패가 다른 항목에 영향을 주지 않습니다.
- **AC-A4**: O7 기준을 충족합니다.
- **AC-A5**: `shared/skill/`과 플랫폼 `*/skill/`에서 `cli.mjs`나 `ARC_RUNTIME_ENTRY` 호출을 지시하는 문장은 `observe` 대기와 진입점 정의뿐입니다. `lib/tui/`에도 shim 명령 안내가 남지 않습니다. 이를 검색으로 확인합니다.
- **AC-A6**: `grok/skill/SKILL.md`의 Runtime call gate가 4.4절 문안대로 되어 있습니다.
- **AC-A7**: TUI 강제 종료 흐름에서 실행 중인 브리지가 있으면, 사용자가 확인했을 때 TUI가 `cancel`을 실행하고 결과를 보여준 뒤 흐름을 이어 갑니다. 저장소 기록이 없는 항목은 자동 취소하지 않고 `arc_cancel` 안내를 보여줍니다 (`tui-app` 테스트).
- **AC-A8**: `src/mcp/**`에 코어 `cli.mjs` 경로, `runWorkflowCommand`, argv 조립(`--cwd`, `--input` 문자열)이 남지 않습니다. 이를 검색으로 확인합니다. `lib/management/workflow.mjs`와 `lib/tui/**`도 `runWorkflowCommand`를 호출하지 않습니다.
- **AC-A9**: `executeWorkflowRequest`를 직접 부를 때 잘못된 `cwd`(상대·비정규화), 잘못된 `workflowId`, 빠지거나 허용되지 않은 입력 키가 기존 argv 경로와 같은 `decision`, `ruleIds`/`reasonCode`, `invalidFields` 필드, 종료 코드를 냅니다.
- **AC-A10**: `options.env`에 `ARC_BRIDGE_CHILD`가 있으면 API와 argv `observe` 모두에서 라우팅 명령이 기존 거부 결과와 종료 코드 2를 냅니다. cooperative 명령은 영향을 받지 않습니다.
- **AC-A11**: 관리 기능의 워크플로 실행(`executeWorkflow`)이 기준 커밋과 같은 `workflowView` 결과를 냅니다.
- **AC-X1**: (b) 단계 끝 커밋의 `runtimeHash`는 기준 커밋과 같습니다. (a) 단계 끝 커밋에서는 `COOPERATIVE_RUNTIME_MODULES` 가운데 `command.mjs`만 바이트가 다릅니다. `runtime`·`policy` 이름과 `policyHash`는 기준과 같습니다.
- **AC-X2**: `check:manifest`와 `check:role-policy`가 통과합니다.
- **AC-X3**: 기준 버전의 `runtimeHash`로 만든 워크플로 상태(막는 항목 없음)는 새 코어에서 hold `cooperative.versions`, `versionChange`, `nextActions: ["record-version-transition"]`을 받습니다. `incompatible-version` 막음은 없습니다. 승인과 함께 `version-transition`을 기록하면 allow `cooperative.version-transition`이 됩니다 (회귀 테스트).
- **AC-X4**: `README.md`에 4.5의 업그레이드 안내(버전 전환 승인, 혼합 라우팅의 Configure 재실행)가 있습니다.

### 7.3 검증 방법

전체 회귀 테스트 실행 여부는 사용자가 정하므로 여기서는 정하지 않습니다. 아래는 관련 검사만입니다.

- 실행 측정: O1, O7, O12(기준 MCP 응답 기록, (a) 시작 전)
- 관련 테스트 파일
  - `tests/node/mcp-build.test.mjs`, `package.test.mjs`, `manifest.test.mjs`, `runtime-assets.test.mjs`
  - `npm-publish-workflow.test.mjs`, `runtime-installed-entry.test.mjs`, `installed-layout-golden.test.mjs`
  - `mcp-tools.test.mjs` (AC-A2, A3, A8), `runtime-cli.test.mjs` (AC-A1, A10)
  - 코어 API 계약 테스트 (AC-A9, A10, 새 파일), 버전 전환 회귀 테스트 (AC-X3, 새 파일 또는 기존 cooperative 테스트에 추가)
  - `tui-app.test.mjs` (AC-A7), 관리 기능 워크플로 테스트 (AC-A11, 파일은 O5에서 확정)
  - O5에서 분류된 테스트
- 검사 스크립트: `node scripts/build.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`
- 로컬 `pack:release`와 `verify-release` 예행 (배포는 하지 않음)
- 검색 확인: AC-A5, AC-A8
- `runtimeHash` 비교: AC-X1 (기준, (b) 끝, (a) 끝 세 시점)

## 8. 위험과 대응

| 위험 | 대응 |
|---|---|
| tsc 출력이 환경에 따라 달라져 (b)에서 `runtimeHash`가 바뀜 | O1을 선행 조건으로 두고, 매니페스트 해시를 고정값으로 씀 (B4) |
| (a)의 `runtimeHash` 변경으로 진행 중 워크플로가 멈춤 | 버전 이름을 유지해 기존 버전 전환으로 이어 가게 함 (J28). README 안내. AC-X3 회귀 테스트 |
| (a)의 `runtimeHash` 변경으로 혼합 라우팅이 보류됨 | 기존 규칙대로 Configure 재실행. README 안내에 포함. 자동 갱신 여부는 O10 |
| argv를 API로 바꾸며 MCP 응답이 미묘하게 달라짐 (`undefined` 키, 오류 문구) | 결과를 JSON으로 한 번 정규화함 (J27). 기준 응답 기록(O12)과 바이트 비교 (AC-A2) |
| 입력 검증이 MCP 스키마로 새어 나가 코어 판정과 어긋남 | 코어를 유일한 판정자로 둠 (J25). API 직접 호출 테스트 (AC-A9) |
| 브리지 자식 가드가 빠짐 | 가드를 API 한 곳으로 옮기고 두 경로 모두 테스트 (AC-A10) |
| argv에 기대던 내부 호출자를 놓침 | `runWorkflowCommand` 호출자 검색 결과 반영(`lib/management/workflow.mjs`, TUI). 테스트 호출자는 O5. AC-A8 검색 |
| 작업 트리 생성물이 오래된 채 배포됨 | CI가 항상 새로 빌드함 (B6). 매니페스트 해시가 맞지 않으면 `verifyPayload`가 실패함 |
| 체크아웃 설치에 네트워크가 필요해짐 | B5에서 안내. `node_modules`가 있으면 `npm ci`를 건너뜀 |
| MCP 서버 장애가 곧 ARC 정지 | 규칙 3과 TUI 복구 경로 안내 (4.5) |
| 동시 조회 성능 미달 | O7 실패 시 사용자 결정으로 되돌아감 |
| 스킬 문서 일부 누락 | O4 전수 조회와 AC-A5 검색 |

## 9. 결정 기록

| ID | 결정 | 선택 | 거부한 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| U1 | 무엇을 CLI로 남길지 | 1안: 한도 초과 `observe`만 CLI, 동시 조회는 MCP 일괄 도구 | 2안(CLI 없음): 긴 대기마다 호출이 늘어 토큰이 증가함. 3안(v0.8 예외 유지): 동시 조회의 이중 경로가 남음 | 에이전트 경로가 MCP 하나로 줄고 O7이 수락 조건이 됨 |
| U2 | `lib/` 질문의 뜻 | 생성물 커밋 제거. 손으로 쓴 `lib/`는 유지 | 손작성 `lib/` 제거: 그 코드에 대응하는 `src/`가 없어 성립하지 않음 | (b) 단계 |
| U3 | 생성물 커밋 제거를 어디서 할지 | 이번 작업에 포함 (가) | 별도 작업(나, Architect 추천): 사용자가 한 번에 처리하길 원함. 현행 유지(다): 부담이 남음 | 단계를 나눠 따로 검증 (J6) |
| U4 | Grok 호스트 | 보류, 브리지 대상으로는 유지 | 이번에 검증(B): 실제 CLI 검증이 막히면 작업 전체가 멈춤. Grok만 CLI 유지(C): 이중 경로가 남음 | 4.4 |
| U5 (OD1) | TUI 브리지 취소 안내 | B: TUI가 직접 취소, CLI는 `observe`만 | A(shim이 `cancel`도 허용): CLI 허용 명령이 둘로 늘어남. C(`arc_cancel` 안내로 교체): MCP 세션이 없으면 취소할 방법이 없음 | A6, AC-A7. 사용자 원문 "B" |
| U6 | MCP의 CLI 의존 | 제거: MCP(와 TUI·관리 기능)가 코어 API를 구조화 입력으로 직접 호출하고, argv는 `observe` 전용으로 축소 | 유지(이전 J3): argv 조립과 해석이 두 번 남아 이중 관리가 계속됨. 관리 도구의 `lib/tui` 의존까지 정리: 사용자가 "의존성 제거만"으로 범위를 한정함 | A1, A2, A7, A8. (a)에서 `runtimeHash` 한 번 변경 → 4.5. 사용자 원문 "의존성 제거만 넣고 spec 재설계 맡겨줘" |
| J1 | CLI `observe` 범위 | event 없는 대기만 | event 허용: event가 붙은 observe는 상태를 바꾸는 명령이라 MCP 원칙과 충돌 | A1 |
| J3 (U6로 대체) | 의존 방향 뒤집기 | 함 (사용자 결정 U6) | 하지 않음(이전 판단): 사용자가 의존 제거를 선택함 | — |
| J6 | 단계 순서 | (b) 다음 (a), 따로 검증 | (a) 먼저: (a)의 변경을 생성물 재커밋과 함께 해야 하고, `runtimeHash`가 두 번 흔들릴 수 있음 | plan 태스크 묶음. hash 변경은 (a)에서 한 번 |
| J7 | 미사용 코드 | 이번에 하지 않음 | 포함: 범위 밖이고 export 고정값을 바꿈 | 후속 후보 |
| J8 | 동시 조회 방식 | 새 도구 `arc_status_batch` | `arc_status` 확장: 기존 도구 계약과 테스트가 바뀜 | A3 |
| J9 (대체) | CLI 제한 위치 | 코어 argv 어댑터 (`observe` 전용) | shim 템플릿(이전 판단): U6로 코어가 어차피 바뀌고, argv 해석 자체를 줄여야 이중 관리가 사라짐. 이전 shim에도 제한이 걸림 | `lib/installer/runtime-core.mjs` 변경 없음 |
| J13 | 커밋 매니페스트 | 생성물 해시 유지, 누락 시 실패 | 원본만 담기(시작 요약안): source 모드 `verifyPayload`가 실패하거나 설치 때마다 작업 트리가 더러워짐 | B4 |
| J15 | 체크아웃 설치 | `install.command`에서 `npm ci`와 빌드 | 생성물 별도 배포: 저장소만으로 설치할 수 없음 | 네트워크 필요 |
| J20 | MCP 장애 뒤 읽기 명령 | MCP로 한 번 재시도 | 재시도 없음: 일시적 끊김에도 멈춤 | A4 규칙 3 |
| J24 | API 위치 | `command.mts`의 새 export | 새 모듈 `api.mts`: 모듈 목록 3곳, 매니페스트 필수 목록, 설치 자산을 모두 고쳐야 함. `cli.mts`에서 다시 export: MCP가 계속 CLI 모듈에 의존함 | 목록 변경 없음 |
| J25 | 입력 검증 위치 | 코어가 유일한 판정자, MCP 스키마는 안내와 최상위 형식 검사 | MCP 스키마를 엄격히: 판정이 둘로 나뉘고 오류가 `isError`로 바뀜(이전 spec의 안 B 거부와 같은 이유) | AC-A9 |
| J26 | 브리지 자식 가드 위치 | `executeWorkflowRequest` 안 | argv 어댑터에만: API 호출자가 우회함 | AC-A10 |
| J27 | 응답 동일성 | MCP에서 결과를 JSON으로 한 번 정규화 | 정규화 없음: `undefined` 키가 summary의 `omitted`에 새로 나타날 수 있음 | AC-A2 |
| J28 | 버전 이름 | `cooperative-9`와 policy `1` 유지 | 버전 이름 올리기: 모든 진행 중 워크플로가 `incompatible-version`으로 새로 시작해야 함. 자동 전환: 전환마다 사용자 승인 규칙을 어김 | 4.5, AC-X3 |
| U7 (OD2) | 업그레이드 전 알림 방식 | A: README 업그레이드 안내만. 보류 응답의 `versionChange`·`nextActions`가 안내 역할 | B(TUI Upgrade 화면 경고): 현재 사용자가 개발자 한 명뿐이라 화면 변경과 테스트를 늘릴 이득이 없음. C(자동 전환): 전환마다 사용자 승인 규칙을 깸 | 4.5, AC-X4. 사용자 원문 "어차피 쓰는사람 아직 나밖에 없어" (Orchestrator가 A로 해석, spec 승인으로 확인) |
| BC | builder check | 수행함 (Orchestrator, 2026-12-18, U6 반영 뒤 재확인 포함) | — | 12.3절 |

## 10. 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| J1 | CLI `observe`는 event 없는 대기만 받음 | event 붙은 observe는 상태 변경 명령임 (`coordination-common.md:127`) |
| J2 | 브리지 자식 가드 유지 (위치는 J26) | 기존 보호를 그대로 둠 |
| J6 | (b) 다음 (a) | 9절 |
| J7 | 미사용 코드 제외 | 9절 |
| J8 | `arc_status_batch` 새 도구, 최대 20개 항목, 항목별 cwd 선택 | 기존 `cleanup-dispatches` 상한 20(`tools.mts:199`)과 맞춤. 워크트리가 달라도 조회 가능 |
| J9 | 제한은 코어 argv 어댑터에, shim 템플릿은 그대로 | 9절 |
| J10 | MCP 장애 시 TUI 복구 안내 | CLI 대체 경로가 없어짐 |
| J11 | Grok payload는 계속 설치, 호스트 안내문만 바꿈 | 브리지 자식이 쓰기 때문 |
| J12 | 생성물 세 경로를 ignore하고 추적 해제 | B1 |
| J13 | 매니페스트에 생성물 해시 유지, 누락 시 실패, `--prune-generated` | 9절 |
| J14 | `scripts/build.mjs`로 묶고 `package.json` 스크립트는 추가하지 않음 | `artifact.mjs:26` |
| J15 | `install.command`에서 `npm ci --ignore-scripts`와 빌드 | 9절 |
| J16 | CI 세 잡에 `npm ci`와 빌드 추가, release는 버전 변경 뒤 다시 빌드 | 생성물에 버전이 들어가는지와 상관없이 안전함 |
| J18 | 모듈 목록 중복은 그대로 | 범위 밖 |
| J19 | `CLI_ONLY_COMMANDS`와 `mcp_cli_only_command` 제거 | 빈 목록이라 동작 변화가 없고, 유지할 개념이 사라짐 |
| J20 | 장애 뒤 읽기 명령은 MCP로 한 번 재시도 | 9절 |
| J21 | "cooperative CLI" 같은 구성요소 이름은 유지 | 호출 경로 지시가 아니고, 바꾸면 고정값만 흔들림 |
| J22 | CLI 거부 응답 형식은 기존 거부 JSON 한 줄과 종료 코드 2 | 기존 CLI 출력 계약과 맞춤 |
| J23 | `pack:release`는 빌드하지 않고 작업 트리 생성물을 검사만 함 | 배포 스크립트의 원자성과 검사를 그대로 둠. CI가 빌드함 |
| J24 | API는 `command.mts`의 export | 9절 |
| J25 | 코어가 입력 검증의 유일한 판정자 | 9절 |
| J26 | 브리지 자식 가드는 API 안 | 9절 |
| J27 | MCP에서 결과를 JSON으로 한 번 정규화 | 9절 |
| J28 | 버전 이름 유지 | 9절 |
| J29 | `lib/management/workflow.mjs`도 API로 전환 | argv 축소의 직접 영향을 받음. U6 범위 안 |
| J30 | view 설명의 "complete CLI result"를 "complete runtime result"로 | CLI 결과가 더 이상 존재하지 않음. 응답 형식은 같음 |
| BC1 (Orchestrator) | O7 기준선은 (a) 시작 전에 측정 | (a) 이후 CLI는 `status`를 거부하므로 기준선을 잴 수 없음 |
| BC2 (Orchestrator) | AC-B5에 `build.mjs --check`와 `update-manifest --check`를 추가 | `arc --version`은 생성물을 import하지 않아 빌드 성공을 증명하지 못함 (`lib/cli/root.mjs:1-17`) |
| BC3 (Orchestrator) | TUI 직접 취소에서 저장소 기록이 없으면 자동 취소하지 않고 `arc_cancel` 안내 | 경로를 추측해 다른 저장소의 워크플로를 취소하는 일을 막음. 기록은 디스패치마다 이미 저장됨 |
| BC4 (Orchestrator) | 혼합 라우팅 마커는 업그레이드 재적용이 자동으로 다시 쓰고, 재적용이 보류된 경우만 기존 Configure 재실행 규칙으로 처리. README 안내는 보류된 경우로 한정 | O10 조사: 재적용 경로가 마커를 현재 해시로 기록함 (4.5 근거). 새 동작 없음 |
| BC5 (Orchestrator) | TUI 직접 취소는 lease에 기록된 `executionEnvironment`를 쓰고, 실행 중인 브리지용 메뉴 동작을 추가하며, 취소 실패 시 결과를 보여주고 멈춤 | 차단 항목에는 값이 없지만 lease에 필수로 있음. 실패 처리는 기존 강제 종료 실패 처리와 같게 맞춤. `lib/installer/role-routing.mjs` 변경을 피함 |
| BC6 (Orchestrator) | Codex 호스트의 "런타임 명령마다 escalation 승인" 규칙을 CLI(`observe` 대기) 실행으로 한정 | U1로 CLI는 `observe` 대기만 남고, MCP 서버는 호스트 샌드박스 밖에서 실행됨(`coordination-common.md:158`). A4의 경로 규칙 재작성 범위 안 |

## 11. 이미 정해진 것

- 사람용 `arc`와 `arc watch`는 유지합니다 (`lib/cli/root.mjs:1-22`, 설계 NG1).
- 관리 도구 4개는 원래 CLI 경로가 없습니다 (`coordination-common.md:174`).
- 역할 감시 프로세스와 MCP 서비스는 유지합니다 (`role-supervisor.mts:531-537`, `lib/installer/mcp-service.mjs`).
- Gemini 호스트의 긴 대기는 CLI `observe`로 처리하므로 Gemini 호스트를 보류할 필요가 없습니다 (`gemini.mjs:14`, `tools.mts:81`). 1안의 결과로 정해집니다.

## 12. 열린 결정, plan 단계 조회, builder check

### 12.1 결정된 OD1: TUI의 브리지 취소 안내 (U5, 사용자 선택 B)

- **현재**: TUI가 강제 종료 전에 사용자에게 `node <home>/skills/arc/runtime/cli.mjs cancel --cwd <project> --workflow <W> --input -`을 실행하라고 안내합니다 (`lib/tui/app.mjs:73-74`). 1안의 "CLI는 `observe`만"을 그대로 적용하면 이 안내가 동작하지 않습니다.
- **결정**: B. TUI가 직접 취소합니다 (A6). 아래는 결정 당시의 선택지입니다.
- **선택지**
  - **A (Architect 추천)**: shim이 `cancel`을 사람용 복구 명령으로 함께 허용합니다. 에이전트 규칙에서는 `cancel`을 MCP로만 씁니다. 바뀌는 범위가 가장 작고 TUI도 그대로입니다. 대신 CLI 허용 명령이 둘이 됩니다.
  - **B**: TUI가 직접 취소 동작을 실행합니다. CLI는 `observe`만 남습니다. 대신 TUI 동작과 테스트가 새로 생깁니다.
  - **C**: 안내 문구를 "ARC 세션에서 `arc_cancel`로 취소"로 바꿉니다. 대신 MCP 세션이 없으면 사용자가 취소할 방법이 없습니다.
- **놓친 이유**: 시작 요약에서 `lib/tui`를 "사람용 `arc` 유지"로 묶어 변경 없음으로 표기했고, TUI의 CLI 안내 문구는 탐색 범위에 없었습니다.

### 12.2 plan 단계 Scouter 조회

- **O4**: CLI 호출을 지시하는 문장 전체 목록. 대상은 `shared/skill/references/*`, 플랫폼 `*/skill/**`, `README.md`, `docs/harness-operation.md`, `lib/tui/**`의 다른 안내 문구입니다. 4개 플랫폼의 `worktree-creation.md`가 공통 원본에서 생성되는지도 확인합니다.
- **O5**: 테스트 분류
  - 생성물이나 CLI 명령에 기대는 테스트 약 83개를 해당 테스트, 빌드 후 그대로 통과하는 테스트, 바꿀 테스트로 나눕니다.
  - `runWorkflowCommand`에 `observe`가 아닌 argv를 넘기는 테스트는 `executeWorkflowRequest`로 옮길 대상으로 따로 표시합니다.
  - 관리 기능 워크플로 테스트 파일을 확정합니다.
  - `shared/skill/runtime`에 생성물 말고 다른 파일이 없는지 확인합니다.
- **O8** (해소): hold 규칙 `cooperative.versions`, 전환 규칙 `cooperative.version-transition` (3절 근거)
- **O9** (해소): lease의 `executionEnvironment` 사용, `readRepositoryRecord(entry.home, …)`, 실행 중 브리지용 메뉴 동작, 실패 시 멈춤 (A6, BC5). 남은 확인: `-desktop` 값이 `cancel`에서 `environment_unverified`로 막히는지(`role-dispatch-policy.mts:167`)는 plan의 테스트로 확인합니다.
- **O10** (해소): 업그레이드 재적용이 마커를 다시 씀. 보류된 경우만 Configure 재실행 (4.5, BC4).
- **O4·O5** (해소, Scouter 조사 2026-12-18): CLI 지시 문장 목록과 테스트 분류는 plan이 파일별 변경 표기에 그대로 씁니다. 주요 결과: 플랫폼 `worktree-creation.md` 4개와 `SKILL.md`는 손작성 원본, `tests/node/fixtures/runtime-exports.json`의 `command.mjs` export 고정(`runtime-cli.test.mjs:112`), argv로 observe 외 명령을 실행하는 테스트(`mcp-tools`, `runtime-cli`, `runtime-git.integration`, `runtime-handoff-record`, `role-bridge-run`, `role-routing-dispatch`, `role-bridge-resume`, `role-dispatch-cleanup`, `native-host-service`).
- **O11**: 해당 없음 (U7로 TUI 경고 화면을 만들지 않음)
- **O12** (실행, (a) 시작 전): 기존 MCP 도구 16개의 기준 응답 기록. 유효 입력과 대표적인 잘못된 입력을 대상으로 하며 AC-A2 비교에 씁니다.

### 12.3 builder check (Orchestrator)

공유 계약(shim, `arc_status_batch`, 빌드 흐름)이 여러 구성요소에 걸치므로 수행했습니다. 구현자가 추측해야 하는 곳은 세 가지였습니다.

- 이미 답이 있는 것: 역할 감시 프로세스가 shim을 거치는지 → 거치지 않음 (`role-supervisor.mts:531-537`). 3절에 반영.
- 작은 판단: BC1(O7 기준선 측정 시점), BC2(AC-B5 검증 보강), BC3(저장소 기록 없을 때 자동 취소 안 함), BC4(혼합 라우팅 마커는 기존 Configure 재실행 규칙으로 처리). 10절에 기록.
- 사용자 결정: OD1 → U5(B)로 결정됨. U6 반영 뒤 다시 읽었을 때 남은 사용자 결정은 OD2(12.4) 하나였고 U7(A)로 결정됨.
- U6 반영 뒤 재확인: 코어 API 계약(A7)은 이름, 위치, 입출력, 검증 위치, 가드 위치, 목록 영향이 모두 정해져 있어 구현자가 추측할 곳이 없습니다. 남은 확인은 plan 단계 조회(O4, O5, O9–O12)로 넘겼습니다.

### 12.4 결정된 OD2: 업그레이드 전 알림 방식 (U7, A)

- **배경**: U6로 (a)에서 `runtimeHash`가 바뀝니다. 진행 중이던 워크플로는 업그레이드 뒤 hold `cooperative.versions`를 받고, 사용자 승인으로 버전 전환을 기록해야 계속됩니다. 혼합 라우팅은 Configure 재실행 전까지 보류됩니다. 반목표는 "예고 없이 hold"입니다.
- **선택지**
  - **A**: README 업그레이드 안내만 둡니다. 보류 응답 자체의 `versionChange`와 `nextActions`가 안내 역할을 합니다. 바뀌는 범위가 가장 작은 대신, 업그레이드 시점에는 알 수 없습니다.
  - **B (Architect 추천)**: A에 더해 TUI의 Status → Upgrade 확인 화면에서, `arc`를 실행한 저장소에 진행 중 워크플로가 있으면 "업그레이드 뒤 버전 전환 승인이 필요합니다"와 그 개수를 보여줍니다. 업그레이드는 막지 않습니다. 대신 TUI 화면 변경과 테스트가 늘고, 다른 저장소의 워크플로는 보이지 않습니다.
  - **C**: 런타임이 해시만 바뀐 전환을 자동으로 기록합니다. 거부: "전환마다 새 사용자 승인" 규칙(`verification.mts:58`, `handoff-common.md:180`)을 깨고, 커밋되지 않은 태스크의 재검사를 건너뜁니다.
- **시작 확인에서 다루지 못한 이유**: `runtimeHash` 변경은 U6로 처음 생겼습니다. 시작 요약에서는 변경이 없는 것을 목표로 했습니다.
- **결정**: A. 사용자 원문 "어차피 쓰는사람 아직 나밖에 없어". 현재 사용자가 개발자 한 명뿐이므로 README 안내로 충분하다고 Orchestrator가 해석했고, spec 승인으로 확인받습니다.

## 13. 작업자 재량

- `scripts/build.mjs`의 내부 구조와 오류 메시지 문구
- `arc_status_batch`의 설명(description) 문구와 입력 안내의 세부 형식
- 스킬 규칙 문장의 최종 영문 표현 (4.3절 요지 범위 안)
- O7 측정 스크립트의 구현 방식

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-18 | 최초 승인 | 전체 | 최초 승인본 |
| v2 | 2026-12-18 | contract | T1, T2, T3 | `scripts/deploy.sh` 빌드 단계, `tui-package-consumer` 테스트 변경, 응답 비교에서 `runtimeHash` 값 제외 명시 |
