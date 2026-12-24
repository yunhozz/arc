# Windows CLI 실행과 Mixed 런타임 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. ARC에서는 이 문구보다 ARC 역할·커밋·Tester 규칙이 우선합니다.

**Goal:** Windows에서 다음을 구현합니다.
- 4개 CLI를 셸 없이 해석하고 실행합니다.
- Mixed 위임을 C3 소유자 확인과 C4 Job으로 묶습니다.
- CLI 샌드박스에 의존하는 위임은 D14에 따라 hold합니다.
- win32 scratch 경로와 설정 홈 루트 검사를 보완합니다.

**Architecture:**
- C5 `resolveCommand`와 `LocalCliContext.prefixArgs`는 `local-cli.mts`에 둡니다. 모든 CLI spawn은 `[...prefixArgs, ...args]` 형태로 실행합니다.
- D14는 `role-bridge-args.mts`의 순수 함수 `platformSandboxHold`로 판정합니다. 세 호출 경로가 공유하는 `buildBridgeInvocation`(`role-supervisor.mts:474`)의 앞부분에서 이 함수를 호출합니다.
- C3·C4는 P1의 C12 로더(`src/runtime/host-native.mts`)를 통해 runtime 지점에 적용합니다.
- POSIX 분기는 기존 코드를 그대로 둡니다.

**Tech Stack:** TypeScript(`src/runtime/*.mts` → `scripts/build.mjs` → `lib/runtime/*.mjs`), Node 22 `node:test`, GitHub Actions(`windows-2025`, `ubuntu-24.04`, macOS)

**Spec:** `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` v9(F1은 v10). 이 plan과 같은 문서 커밋에 들어갑니다. 이 plan의 v5 기준 초안은 사용자가 승인했습니다("승인"). 아래 "착수 전 개정"은 사용자가 위임한 문서 개정 승인 범위에서 반영했습니다.

**착수 전 개정 (P1 완료 후, HEAD `934577dc` 기준)**
- P1이 만든 실제 export 이름으로 계약을 고쳤습니다. 런처 충돌 코드는 기존 `JOB_NAME_CONFLICT_EXIT`를 쓰고 새 상수를 만들지 않습니다.
- T1 조회 결과를 기록했습니다. §14 #3은 한도 안입니다.
- T1b를 추가했습니다. win32 `openNoFollow`는 디렉터리를 열지 못하므로 디렉터리 열기와 비공개 디렉터리 생성 함수가 필요합니다. P1 최종 리뷰의 네이티브 후속 항목도 여기서 고칩니다.
- T5c를 추가했습니다. P1 최종 리뷰의 m4(win32 디렉터리 식별값 정밀도, J82)입니다.
- T7에 P1이 미룬 runtime 모듈의 Windows 테스트를 넣었습니다.
- 사유 코드 등록처(`role-dispatch-policy.mts` `RELEASE_CONDITIONS`)를 T4 범위에 넣었습니다.
- shim 거부 조건의 오류를 고쳤습니다. 공식 shim에 있는 `node.exe` 분기를 거부하도록 적혀 있었습니다.
- **T4 개정 (구현 착수 후):** Implementer가 resume 경로에서 D14 판정 전에 로그인 확인용 CLI가 실행되는 것을 찾았습니다. spec §15는 보류할 때 외부 실행을 하지 않도록 요구하므로, resume에서 인증 확인 전에도 같은 판정을 하도록 T4를 고쳤습니다. 최초 실행 경로가 판정 전에 UI 자료를 쓸 수 있는 점도 같은 방법으로 고쳤습니다. spec은 바뀌지 않습니다.
- **T5c 개정 (구현 착수 전):** 식별값 타입을 넓히면 `native-host-service.mts`의 `Identity` 타입 선언도 함께 바꿔야 빌드됩니다. 또 win32에서 `ui-skills` 폴더를 일반 방식으로 만들면 관리자 권한에서 소유자가 현재 사용자가 아닐 수 있어, T5a의 소유자 확인 때문에 정리하지 못합니다. 두 가지를 T5c에 추가했습니다. spec은 바뀌지 않습니다.
- **T6·TI 개정 (구현 착수 전):** `stopNativeHostServices`는 정리할 기록이 없어도 먼저 scratch 경로를 구합니다. win32에서 `%TEMP%` 확인이 실패하면 네이티브 위임의 완료나 취소를 기록하지 못하므로, 기록이 있을 때만 경로를 구하도록 T6에 추가했습니다. TI의 새 export 목록에는 T5a와 T5b에서 추가된 함수를 넣었습니다. spec은 바뀌지 않습니다.
- **T7 개정 (구현 착수 전):** 테스트용 가짜 `ps`와 공용 fixture도 POSIX 전용이라 T7 범위에 넣었습니다. T2~T6은 이미 커밋됐으므로, Windows CI에서 드러난 제품 결함은 T7 안에서 고치고 TI의 고정값도 함께 갱신합니다. spec은 바뀌지 않습니다.
- **T7 개정 (Windows CI 결과 반영):** 실제 Windows에서 제품 결함이 드러나 수정 범위를 `src/runtime/` 전체로 넓혔습니다. 확인된 결함과 처리는 T7의 "Windows CI에서 확인한 내용"에 적었습니다. C2 모듈 테스트 5개 파일을 CI에 추가하고, 설치 트랜잭션이 필요한 테스트 26개를 P3에 넘깁니다. AJ-7은 위임 대상 CLI의 런처에만 적용되도록 분명히 했습니다. 지원 범위와 보안 수준, spec은 바뀌지 않습니다.
- **F1 추가 (최종 리뷰 반영):** 최종 리뷰가 major 1건과 minor 3건을 지적해 수정 task F1을 추가했습니다. 핵심은 Windows에서 대상 저장소의 `git.exe`가 실행될 수 있는 문제입니다. spec v10(C5 8번, J83, §15)에 규칙을 추가했습니다. 지원 범위는 바뀌지 않고 보안은 강화됩니다.
- 여러 task가 `lib/runtime/`을 다시 빌드하므로, 같은 batch라도 Implementer는 한 번에 하나씩 실행합니다.

**대상:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/windows-install-support`. 착수 기준은 P2 문서 커밋이고, 그 부모는 P1의 마지막 커밋 `934577dc`입니다. 아래 줄 번호는 `83fec0de` 기준이라 조금 다를 수 있습니다. 각 task가 같은 코드를 grep으로 다시 찾습니다.

**plan 간 의존 (spec §17.2)**
- **시작 조건:** P1(`docs/superpowers/plans/2026-12-22-windows-native-safe-fs.md`)의 모든 task가 수락·커밋된 뒤에 시작합니다. 여기에는 C12 로더, `host-path.mts`, runtime 모듈 43개가 포함됩니다(§17.2 #3).
- **P3:** 이 plan의 T2·T3(C5)가 끝난 뒤에 시작합니다(§17.2 #4).
- **P4:** P2와 병렬로 진행할 수 있습니다. 다만 `src/runtime/tool-access.mts`, `src/runtime/host-service.mts`, `src/runtime/native-host-service.mts`는 P2(T5a, T6)가 먼저 편집합니다. P4의 같은 파일 task는 P2 T6이 수락·커밋된 뒤에 시작합니다(§17.2 #5).
- **산출물 재생성:** 이 plan의 변경분은 TI가 다시 만듭니다(§17.3, J72). P5는 최종 재생성만 합니다.

**P1이 제공하는 계약** (`934577dc`에서 확인)
- 모두 `src/runtime/host-native.mts`가 export합니다. 함수마다 마지막 `options`에 `{native?, platform?}`를 주입할 수 있습니다.
- **C12:** `loadRuntimeNative()`, `resolveRuntimeExecutable('arc-launcher')`. 패키지 배치와 core 배치를 스스로 구분합니다(J76). 실패하면 `code:'ARC_NATIVE_UNAVAILABLE'`입니다.
- **C2:** `openNoFollowSync`, `openNoFollow`, `FdHandle`, `fstatIdentity(fd)`. **win32에서는 파일만 엽니다.** 디렉터리는 T1b가 추가하는 함수로 엽니다.
- **C3:** `currentOwner({real}={})`, `isOwnedByCurrentUser(fd)`, `setPrivate(fd, mode?)`
- **C4:** `processTable()`, `jobOpen(name)`(없으면 `ENOENT`), `jobTerminate(job)`, `jobProcessIds(job)`, `createJobName({dispatchId})`, `launcherInvocation({launcher, jobName, noWindow, file, args})`, `JOB_NAME_CONFLICT_EXIT`(`0xA4C0`), `LAUNCHER_EXIT`(`usage` `0xA4C1`, `spawn` `0xA4C2`, `job` `0xA4C3`)
- **C11:** `src/runtime/host-path.mts` `isHostRoot(absolute, platform)`
- 런처는 확장자가 `.exe`나 `.com`인 대상만 실행합니다(J80). C5 결과의 `file`은 항상 이 조건을 만족해야 합니다.
- 관리자 권한으로 실행하면 새 객체의 기본 owner가 `TokenUser`가 아닙니다. 나중에 C3로 소유자를 검사할 객체는 만들 때 비공개로 지정하거나 `setPrivate`를 거쳐야 합니다(J50, J77).

## Global Constraints

- macOS 동작은 바꾸지 않습니다. §12.1의 기존 테스트는 darwin 기대값이 그대로여야 합니다(완료 기준 8).
- POSIX에서 빈 PATH 항목을 cwd로 해석하는 동작은 이번에 바꾸지 않습니다(C5, J58).
- `cmd.exe` 래핑은 금지입니다(J30). 확장자 없는 파일, `.ps1`, `.bat`은 후보에서 뺍니다.
- win32 명령줄 한도는 32,000자입니다. 넘으면 spawn 전에 `command_line_too_long`으로 실패합니다(J32).
- 위임 Job 이름은 `Local\arc-job-<dispatchId 앞 8자>-<임의 16 hex>` 형식입니다(J53). 이름은 `<artifactDir>/job.json`에만 기록합니다(J64).
- D14 안내 문구는 다음 문장을 그대로 씁니다. "Delegating this role to <platform> on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone."
- 사유 코드는 다음 일곱 개입니다: `cli_not_found`, `cli_unsupported_launcher`, `command_line_too_long`, `platform_sandbox_unmeasured`, `launcher_unavailable`, `job_name_conflict`, `scratch_unverified`.
- `src/runtime/tool-access.mts:178-216`의 판정값과 `services.json`의 `{port,url}` 형식은 바꾸지 않습니다.
- Implementer·Tester는 task의 `Paths`만 씁니다. Git, push, CI 실행은 Orchestrator가 맡습니다. push에는 사용자 승인이 필요합니다.

## Review Focus

1. **case만 다른 PATH 키**(`Path`와 `PATH`가 함께 있는 env 객체): 결정적으로 하나를 골라야 합니다. 키 순서상 첫 키를 씁니다(AJ-2, T2).
2. **변형 shim** (T2)
   - 정상으로 처리합니다: CRLF 줄바꿈, `SET dp0=%~dp0`, `IF EXIST "%dp0%\node.exe"` 분기. npm이 만드는 `codex.cmd`와 `gemini.cmd`에 모두 들어 있습니다.
   - `cli_unsupported_launcher`로 거부합니다.
     - 대상 경로의 `..`로 shim 디렉터리를 벗어나는 경우
     - 대상이 2개 이상인 경우
3. **32,000자 경계 근처:** 원문 길이로는 통과하지만 따옴표·역슬래시 확장 뒤에는 넘는 인자가 있습니다. 판정은 런처 앞인자를 포함한 최종 argv의 길이로 합니다(T2, T5b).
4. **업그레이드 전 lease의 resume:** win32에서는 resume 경로(`role-bridge.mts:388`)로 D14를 우회할 수 없어야 합니다(T4).
5. **`%TEMP%`가 UNC이거나 다른 사용자 소유인 경우:** `scratch_unverified`로 실패하고 scratch를 만들지 않습니다(T6).

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1 | P1 완료 | T2–T7의 주입 이름, export 이름, #3 측정값을 확정합니다 |
| B2 | T1b, T2, T2b | T1 | T2는 C5 정의(§17.2 #3)입니다. 세 task의 Paths는 겹치지 않습니다 |
| B3 | T3, T4 | T2 | T3는 `resolveCommand`를 씁니다. T4는 T2가 바꾼 `LocalCliContext`를 `buildBridgeInvocation`(:505)에서 받습니다 |
| B4 | T5a | T1b, T4 | T1b의 디렉터리 함수를 쓰고, T4와 같은 `role-supervisor.mts`를 편집합니다 |
| B5 | T5b, T5c | T5a | T5b는 `role-supervisor.mts`, T5c는 `tool-access.mts`를 T5a 뒤에 편집합니다. 두 task의 Paths는 겹치지 않습니다 |
| B5b | T6 | T5c | T5c와 같은 `tool-access.mts`를 편집합니다 |
| B6 | TI | T1b–T6 | 이 plan 변경분의 산출물, MANIFEST, baseline, pin을 다시 만듭니다(§17.3) |
| B7 | T7 | TI | Windows CI 테스트 목록에 P2 테스트가 모두 있어야 합니다 |
| B8 | F1 | T7 | 최종 리뷰의 수정입니다 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `shared/skill/runtime/*` | `node scripts/update-runtime-assets.mjs` | `node scripts/update-runtime-assets.mjs --check` | TI |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | TI |
| 설치 baseline(`update:baselines`가 쓰는 파일) | `npm run update:baselines` | `npm run check:baselines` | TI |
| `tests/node/fixtures/runtime-exports.json` | 승인된 runtime export로 fixture 수정(`pinned-outputs.json:97-102`) | `node --test tests/node/runtime-ts-contract.test.mjs` | TI |
| `tests/node/runtime-versions.test.mjs`의 `baselineHash` | 다시 만든 runtime hash로 설정(`pinned-outputs.json`의 `runtime-hash`) | `node --test tests/node/runtime-versions.test.mjs` | TI |
| `tests/node/fixtures/bridge-args-golden.json` (변경될 때만) | `node tests/node/fixtures/bridge-args-golden.mjs --write` | `node tests/node/fixtures/bridge-args-golden.mjs --diff` 그리고 `node --test tests/node/bridge-args-golden.test.mjs` | TI |

- `lib/runtime/*.mjs`는 **in-task**입니다. 테스트가 빌드 결과를 import하므로(Q2) 각 task가 `node scripts/build.mjs`로 다시 만듭니다.
- `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`은 Git이 무시하는 빌드 산출물입니다. 커밋에는 들어가지 않지만 테스트와 MANIFEST 계산에 쓰입니다.
- 중간 task의 관련 테스트가 MANIFEST 불일치 때문에 실패하면, Tester가 그 사실을 보고합니다. 그 task는 MANIFEST를 in-task로 다시 만듭니다.

---

### Task 1 (T1): Scouter 확인 결과 반영 (§14 #2, #3, #6)

**Files:** 없음(읽기 전용). 결과는 Orchestrator가 이 plan에 기록합니다.

**Parallel:**
- Batch: B1
- After: none (plan 밖 선행: P1 완료)
- Paths: 없음 (Scouter 읽기 전용, plan 수정은 Orchestrator)
- Shared: none
- Serial reason: none

**Interfaces:**
- Produces: `host-native`·`host-path` export 이름, 세 호출 경로의 `hostOs` 주입 옵션 이름, 사유 코드 등록처, §14 #3 측정값, baseline 파일 목록

**확인된 결과** (기준 `83fec0de`와 spec v5)
- **#2:** 영속 기록은 `descendants.json`, `host-services.json`, lease `child`/`supervisor` 세 곳입니다. win32 처리는 다음과 같습니다.
  - Job 이름은 `job.json`에 기록합니다(J64, T5b).
  - descendants는 win32에서 쓰지 않습니다(AJ-5).
  - host-services는 win32에서 도달하지 않습니다(AJ-6).
  - lease의 FILETIME startTime 문자열은 `role-dispatch-store.mts:29` 검증을 통과합니다.
- **#3:** 인자 길이는 Claude `--append-system-prompt`와 Codex `developer_instructions`의 profile 본문이 좌우합니다. win32에서 이 길이가 문제 되는 경로는 다음 두 가지입니다.
  - Claude 비샌드박스 4역할(`claude.exe` 직접 실행)
  - Gemini 4역할(`node gemini.js`, instructions는 stdin으로 전달)
- **#6:** 홈 경로는 `platform-registry.mts:84-93`대로 코드 변경 없이 동작합니다. 드라이브 루트 거부만 J65로 추가합니다(T2b).
- **테스트 기반:** 다음 사항은 Q2·Q4·Q6 결과로 확정되어 추가 확인이 필요 없습니다.
  - 테스트는 `lib/runtime/*.mjs`를 import합니다.
  - 새 테스트는 `run-suites.mjs`에 자동으로 포함됩니다.
  - bridge-args golden 도구는 `fixtures/bridge-args-golden.mjs --write|--diff`입니다.
  - `.gitattributes`가 없습니다.

- [x] **Step 1: 조회** (Orchestrator가 `934577dc`에서 직접 확인)
  1. host-native·host-path export: 위 "P1이 제공하는 계약"과 같습니다. win32 디렉터리 열기가 없어 T1b를 추가했습니다.
  2. **§14 #3:** 한도 안입니다. 가장 긴 프로필은 Claude `arc-planner` 8,438바이트, Gemini `arc-planner` 8,921바이트입니다. Gemini instructions는 stdin으로 전달되어 명령줄에 들어가지 않습니다. 인용으로 두 배가 되어도 17,000자 정도이고 나머지 인자를 더해도 32,000자보다 작습니다.
  3. 주입 위치: `runBridgeDispatch`(`role-bridge.mts:118`)와 `resumeRoleDispatch`(`:325`)는 인자 객체, supervisor 실행부는 `options`를 받습니다. 셋 다 `hostOs`를 추가합니다.
  4. 사유 코드: `src/runtime/role-dispatch-policy.mts`의 `RELEASE_CONDITIONS`가 해제 조건 문구를 등록합니다.
  5. `runCommand`는 export되지 않은 내부 함수이고 직접 테스트가 없습니다. `createMcpStep({run, platform})`(`mcp.mjs:308`)의 기본값입니다. `lib/management/mcp.mjs`를 쓰는 테스트는 `mcp-management`, `mcp-lifecycle`, `management-lock`, `tui-mcp`입니다.
  6. Windows CI 목록은 `safe-fs*.test.mjs`, `native-loader`, `targets`입니다. T2–T6 테스트가 없으므로 T7이 필요합니다.
  7. `update:baselines`가 쓰는 파일은 `tests/node/fixtures/rendering-baseline.json`과 `tests/node/fixtures/installed-layout-golden.json`입니다.
- [x] **Step 2: 분기 기록.** #3은 추가 처리가 필요 없습니다. T7은 no-change가 아닙니다.
- **Tester:** 해당 없음.

---

### Task 1b (T1b): runtime 디렉터리 함수와 네이티브 후속 수정

**Files:**
- Modify: `src/runtime/host-native.mts`, `native/binding_win.c`
- Test: `tests/node/safe-fs-owner.test.mjs`, `tests/node/safe-fs-no-follow.test.mjs`, `tests/node/safe-fs-process-job.test.mjs`
- Regenerate(in-task): `lib/runtime/host-native.mjs`

**Parallel:**
- Batch: B2
- After: T1
- Paths: `src/runtime/host-native.mts`, `lib/runtime/`, `shared/skill/runtime/`, `native/binding_win.c`, `tests/node/safe-fs-owner.test.mjs`, `tests/node/safe-fs-no-follow.test.mjs`, `tests/node/safe-fs-process-job.test.mjs`
- Shared: `tests/node/fixtures/runtime-exports.json` (deferred), `MANIFEST.sha256` (deferred), `runtime-hash` (deferred)
- Serial reason: none

**Interfaces:**
- Produces (`src/runtime/host-native.mts`, 모두 `options?: {native?, platform?}` 주입 가능)
  - `openDirectoryNoFollowSync(directory:string, options?) => number`: win32는 `native.openRoot`, POSIX는 `O_RDONLY|O_DIRECTORY|O_NOFOLLOW`. 링크면 `ELOOP`나 `ENOTDIR`로 실패합니다.
  - `mkdirPrivate(directory:string, {recursive=false}={}, options?) => Promise<void>`: POSIX는 `fs.promises.mkdir(directory,{recursive,mode:0o700})`와 같습니다. win32는 부모를 열고 `native.mkdir(parentFd, name, 0o700)`로 만들어 owner와 DACL이 처음부터 비공개입니다(J77). `recursive`면 없는 단계마다 같은 방식으로 만들고, 이미 있는 디렉터리는 바꾸지 않습니다. `recursive`가 아니면 있는 경로에서 `EEXIST`입니다.
  - `directoryIdentity(directory:string, options?) => {dev:bigint, ino:bigint}`: 디렉터리를 연 핸들의 `fstatIdentity`입니다(J82).
- 네이티브(`binding_win.c`)
  - `processTable`은 열 수 없거나 생성 시각을 못 읽은 프로세스도 `{pid, ppid, startTime:null, ownerSid:null}`로 돌려줍니다. 지금은 빠뜨립니다(spec C4).
  - `write_security`는 owner가 없는 보안 설명자(`current_owner == NULL`)를 "owner가 다름"으로 처리합니다. 지금은 `EqualSid`에 NULL을 넘깁니다.
  - `close_failed_open`은 정리까지 실패해도 처음 오류를 돌려줍니다.

- [ ] **Step 1: 실패 테스트**
  - 주입 native로 `openDirectoryNoFollowSync`·`mkdirPrivate`의 win32 호출 순서와 fd 정리(실패 포함)를 확인합니다(모든 OS).
  - POSIX: mode `0o700`, `EEXIST`, `recursive`, 링크 거부가 기존 `mkdir`·`open`과 같습니다.
  - win32: `mkdirPrivate`로 만든 디렉터리는 관리자 실행에서도 `isOwnedByCurrentUser`가 true이고 ACE가 2개입니다. `directoryIdentity`는 이름을 바꾼 뒤에도 같고 다른 디렉터리와 다릅니다.
  - win32: `processTable`에 pid 4(System)가 있습니다. `startTime`은 숫자 문자열이거나 `null`이고, `null`이면 `ownerSid`도 `null`입니다.
- [ ] **Step 2: 구현.** `ProcessEntry.startTime` 타입은 `string|null`이 됩니다. NULL owner와 정리 실패는 테스트로 만들기 어려우므로 코드 경로를 보고에 적습니다.
- [ ] **Step 3: 통과 확인.** `node scripts/build.mjs && node --test "tests/node/safe-fs*.test.mjs" tests/node/native-loader.test.mjs`. Windows는 CI로 확인합니다.
- [ ] **Step 4: 커밋 (Orchestrator)**
- **Tester:** 필요합니다.

---

### Task 2 (T2): C5 `resolveCommand`와 `LocalCliContext.prefixArgs`

**Files:**
- Modify: `src/runtime/local-cli.mts`(:12 타입, :37-44 해석, :56·:149·:207·:232 spawn)
- Create: `tests/node/local-cli.test.mjs`
- Create: `tests/node/fixtures/win32-shims/claude.cmd`, `codex.cmd`, `gemini.cmd`. 원본은 `/private/tmp/claude-501/s/613476612770/scratchpad/w16-shims/{claude,codex,gemini}.cmd`(Spike 3차 artifact)이며, 바이트를 그대로 복사합니다.
- Regenerate(in-task): `lib/runtime/local-cli.mjs`
- 소비자(확인만): `tests/node/codex-auth-probe.test.mjs`, `platform-registry.test.mjs`, `role-routing-dispatch.test.mjs`, `capability-surfaces.test.mjs`, `gemini-platform.test.mjs`

**Parallel:**
- Batch: B2
- After: T1
- Paths: `src/runtime/local-cli.mts`, `lib/runtime/local-cli.mjs`, `tests/node/local-cli.test.mjs`, `tests/node/fixtures/win32-shims/`
- Shared: `tests/node/fixtures/runtime-exports.json` (deferred), `MANIFEST.sha256` (deferred), `shared/skill/runtime/` (deferred)
- Serial reason: none

**Interfaces:**
- Produces (`src/runtime/local-cli.mts`)
  - `export type ResolvedCommand = {file:string; prefixArgs:readonly string[]}`
  - `export type CommandResolution = ResolvedCommand | {reason:'cli_not_found'|'cli_unsupported_launcher'}`
  - `export function resolveCommand(name:string, {env, cwd, platform = process.platform, io = defaultIo}:{env:NodeJS.ProcessEnv; cwd?:string; platform?:NodeJS.Platform; io?:{statSync:typeof fs.statSync; readFileSync:typeof fs.readFileSync; realpathSync:(p:string)=>string}}):CommandResolution`
  - `export const WINDOWS_COMMAND_LINE_LIMIT = 32000`
  - `export function windowsCommandLineLength(file:string, args:readonly string[]):number`
  - `export function checkWindowsCommandLine(file:string, args:readonly string[], platform = process.platform):null|{reason:'command_line_too_long'}`
  - `LocalCliContext`에 `prefixArgs: readonly string[]`를 추가합니다. POSIX에서는 늘 `[]`입니다.

- [ ] **Step 1: 실패 테스트 작성** (`tests/node/local-cli.test.mjs`). win32 경우는 `platform:'win32'`와 `io`를 주입해 macOS에서도 실행합니다.
```js
test('win32 resolves npm shims from the W16 fixtures', () => {
  // io가 C:\npm\<name>.cmd에 fixture 본문을 돌려주고, 대상 파일은 isFile()로 응답한다
  assert.deepEqual(resolveCommand('claude', {env: {Path: 'C:\\npm'}, platform: 'win32', io}),
    {file: 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe', prefixArgs: []});
  assert.deepEqual(resolveCommand('codex', {env: {PATH: 'C:\\npm'}, platform: 'win32', io}),
    {file: process.execPath, prefixArgs: ['C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js']});
  assert.deepEqual(resolveCommand('gemini', {env: {pAtH: 'C:\\npm'}, platform: 'win32', io}).prefixArgs,
    ['C:\\npm\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js']);
});
test('win32 shim parsing accepts CRLF and LF fixtures', ...);  // fixture 본문을 \r\n과 \n으로 각각 바꿔도 결과가 같다(.gitattributes 없음)
test('win32 candidate order is .exe, .com, .cmd and skips extensionless, .ps1, .bat', ...);  // 셋 다 있으면 .exe. x, x.ps1, x.bat만 있으면 {reason:'cli_not_found'}
test('win32 PATH drops empty and relative entries and never uses cwd', ...);  // Path=';.;bin;C:\\a', cwd='C:\\repo'(x.exe 있음)이면 C:\\a만 탐색
test('win32 picks the first case-variant PATH key in key order', ...);  // {PATH:'C:\\a', Path:'C:\\b'}이면 C:\\a (Review Focus 1)
test('win32 rejects unsupported shims', ...);  // node.exe를 뺀 대상 0개·2개, ..\\로 shim 디렉터리를 벗어나는 대상, .bat 대상은 {reason:'cli_unsupported_launcher'} (Review Focus 2)
test('windowsCommandLineLength follows libuv quoting', () => {
  assert.equal(windowsCommandLineLength('C:\\a b\\x.exe', ['a', '', 'b"c']), 26);
  assert.equal(windowsCommandLineLength('x', ['a b\\']), 9);
});
test('checkWindowsCommandLine rejects above 32000 on win32 only', ...);  // 인용 후 32,001자는 {reason:'command_line_too_long'}, 32,000자는 null, 'darwin'에서는 늘 null (Review Focus 3)
test('POSIX resolution is unchanged and prefixArgs is empty', ...);  // 기존 :37-42 동작(빈 항목은 cwd)을 tmpdir 실파일로 확인
```
- [ ] **Step 2: 실패 확인.** 실행: `node scripts/build.mjs && node --test tests/node/local-cli.test.mjs`. 기대 결과: FAIL(`resolveCommand` 미정의).
- [ ] **Step 3: 구현** (`src/runtime/local-cli.mts`)
  - **POSIX:** 기존 :37-42 탐색을 그대로 감싸고 `prefixArgs: []`를 붙입니다.
  - **win32:** spec C5 규칙 2–5를 `path.win32`로 구현합니다.
    - shim 본문의 줄바꿈은 `\r?\n`으로 처리합니다.
    - `/"(%dp0%|%~dp0)\\([^"]+)"/g`로 따옴표 안의 경로를 모두 추출하고, basename이 `node.exe`(대소문자 무시)인 것은 뺍니다.
    - 남은 것이 1개이면 `realpathSync`로 해석합니다. 그 경로가 shim 디렉터리 realpath 아래의 일반 파일인지 확인합니다.
  - **명령줄 길이:** `windowsCommandLineLength`는 libuv `quote_cmd_arg` 규칙을 따릅니다(AJ-1).
  - **대상 확장자:** 결과 `file`은 `.exe`나 `.com`이어야 합니다(J80). shim이 가리키는 `.js`·`.mjs`·`.cjs`는 `process.execPath`로 실행하고, 그 밖의 확장자는 `cli_unsupported_launcher`입니다.
  - **`resolveLocalCli`:** `resolveCommand` 결과를 `executable`과 `prefixArgs`에 담습니다. 해석에 실패하면 기존처럼 `reason`을 담습니다.
  - **spawn 지점(:56·:149·:207·:232):** `[...cli.prefixArgs, ...args]`로 실행합니다. 바로 앞에서 `checkWindowsCommandLine`을 호출하고, 실패하면 기존 실패 경로로 `command_line_too_long`을 반환합니다.
- [ ] **Step 4: 통과 확인.** 실행: `node scripts/build.mjs && node --test tests/node/local-cli.test.mjs tests/node/codex-auth-probe.test.mjs tests/node/platform-registry.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/capability-surfaces.test.mjs tests/node/gemini-platform.test.mjs`. 기대 결과: PASS. darwin 기존 기대값은 그대로여야 합니다.
- [ ] **Step 5: 커밋 (Orchestrator, 수락 후)**
- **관련 테스트와 이유:**
  - `local-cli`: C5 본체
  - `codex-auth-probe`: :149 spawn을 사용
  - `platform-registry`, `role-routing-dispatch`, `capability-surfaces`: `resolveLocalCli`의 반환 형태가 바뀜
- **pin 검색:** `runtime-exports.json`, `runtime-hash`가 해당합니다(deferred, TI). `bridge-args`는 인자가 바뀌지 않으므로 해당 없습니다.
- **CI 전용 (T7):** windows-2025에서 실제 디렉터리의 `.cmd` fixture와 실제 `.exe`로 해석이 되는지 확인합니다.
- **Tester:** 필요합니다.

---

### Task 2b (T2b): win32 `resolveHome` 드라이브 루트 거부 (J65)

**Files:**
- Modify: `src/runtime/platform-registry.mts`(:94)
- Test: `tests/node/platform-registry.test.mjs`
- Regenerate(in-task): `lib/runtime/platform-registry.mjs`

**Parallel:**
- Batch: B2
- After: T1
- Paths: `src/runtime/platform-registry.mts`, `lib/runtime/platform-registry.mjs`, `tests/node/platform-registry.test.mjs`
- Shared: `MANIFEST.sha256` (deferred), `shared/skill/runtime/` (deferred), `runtime-hash` (deferred)
- Serial reason: none

**Interfaces:**
- Consumes: `host-path.mts` `isHostRoot`
- Produces: win32에서 `resolveHome`이 드라이브 루트(`C:\` 등)를 `'Target home must not be the filesystem or user-home root'`로 거부합니다. POSIX 조건 `home === '/'`는 그대로 둡니다.

- [ ] **Step 1: 실패 테스트.** win32를 주입하고 `env.CODEX_HOME='C:\\'`로 호출하면 위 메시지로 throw해야 합니다. 같은 입력을 darwin에서 `'/'`로 주면 기존 동작과 같아야 합니다.
- [ ] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test tests/node/platform-registry.test.mjs`, 기대 결과: FAIL
- [ ] **Step 3: 구현.** :94 조건에 `|| (platform === 'win32' && isHostRoot(home, 'win32'))`를 추가합니다. platform은 기존 함수에 주입할 수 있으면 그 값을 쓰고, 없으면 기본값이 `process.platform`인 주입 인자를 추가합니다.
- [ ] **Step 4: 통과 확인.** 위 명령에 `tests/node/capability-surfaces.test.mjs`를 더해 실행합니다. 기대 결과: PASS.
- [ ] **Step 5: 커밋**
- **관련 테스트와 이유:** `platform-registry`는 변경 지점입니다. `capability-surfaces`는 홈 해석을 사용합니다.
- **pin 검색:** `runtime-hash`가 해당합니다(deferred, 협력 모듈이라면).
- **Tester:** 필요합니다.

---

### Task 3 (T3): `runCommand`의 win32 C5 적용

**Files:**
- Modify: `lib/management/mcp.mjs`(:20 `runCommand`). `../runtime/local-cli.mjs`를 import하며, 선례는 `lib/installer/runtime-core.mjs:9`입니다.
- Test: `tests/node/mcp-management.test.mjs`(신규 `runCommand` 케이스), `tests/node/mcp-registration.test.mjs`

**Parallel:**
- Batch: B3
- After: T2
- Paths: `lib/management/mcp.mjs`, `tests/node/mcp-registration.test.mjs`, `tests/node/mcp-management.test.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: T2의 `resolveCommand`·`checkWindowsCommandLine`을 import합니다.
- **P3 순서:** P3의 `lib/management/mcp.mjs` task는 이 task가 커밋된 뒤에 시작합니다.

**Interfaces:**
- Consumes: T2 `resolveCommand`, `checkWindowsCommandLine`
- Produces: `export function runCommand(file, args, {env, timeout, input, platform = process.platform, resolve = resolveCommand, exec = execFile})`. win32에서 `file`이 절대 경로면 해석하지 않고 그대로 실행하며 길이만 검사합니다(P3가 `reg.exe`를 절대 경로로 부릅니다).
- Produces: win32에서 실패하면 `error.reasonCode`(`cli_not_found`|`cli_unsupported_launcher`|`command_line_too_long`)를 담습니다. `cli_not_found`이면 `error.code = 'ENOENT'`도 함께 넣습니다(AJ-3). `client_*` 사유로의 매핑은 P3가 맡습니다.

- [ ] **Step 1: 실패 테스트.** 아래 네 가지를 확인합니다.
  - win32에서 절대 경로 `file`은 `resolve`를 부르지 않습니다.
  - win32 주입 시 stub이 `(file, [...prefixArgs, '--version'])`로 호출됩니다.
  - 해석에 실패하면 `reasonCode`와 `code:'ENOENT'`로 reject합니다.
  - darwin에서는 `execFile(command, args)`를 그대로 호출합니다.
- [ ] **Step 2: 실패 확인.** `node --test tests/node/mcp-management.test.mjs`, 기대 결과: FAIL
- [ ] **Step 3: 구현.** win32일 때만 해석과 길이 검사를 거칩니다. POSIX 분기는 바꾸지 않습니다.
- [ ] **Step 4: 통과 확인.** `node --test tests/node/mcp-registration.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-lifecycle.test.mjs tests/node/management-lock.test.mjs tests/node/tui-mcp.test.mjs`, 기대 결과: PASS
- [ ] **Step 5: 커밋**
- **관련 테스트와 이유:** `mcp-registration`은 `clientIsTooOld`·`run`이 `runCommand`를 거치므로 darwin 불변을 확인합니다.
- **pin 검색:** `MANIFEST.sha256`이 해당합니다(deferred, TI). 그 밖의 pin은 찾지 못했습니다.
- **Tester:** 필요합니다.

---

### Task 4 (T4): D14 공통 판정 `platformSandboxHold`

**Files:**
- Modify: `src/runtime/role-bridge-args.mts`(판정 함수)
- Modify: `src/runtime/role-supervisor.mts`(`buildBridgeInvocation` :474-485의 `hostOs`, supervisor 진입부 :765의 전달)
- Modify: `src/runtime/role-bridge.mts`(:153, :388의 전달, 최초 실행의 UI 자료 작성 전과 resume의 인증 확인 전 판정)
- Modify: `src/runtime/role-dispatch-policy.mts`(`RELEASE_CONDITIONS`에 이 plan의 사유 코드 7개와 해제 조건)
- Test: `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`(최초 :153과 supervisor :765), `tests/node/role-bridge-resume.test.mjs`(:388), `tests/node/role-dispatch-policy.test.mjs`
- Regenerate(in-task): `lib/runtime/role-bridge-args.mjs`, `lib/runtime/role-supervisor.mjs`, `lib/runtime/role-bridge.mjs`
- 소비자(확인만): `tests/node/dispatch-lease-v2.test.mjs`, `gemini-platform.test.mjs`, `grok-bridge.test.mjs`, `host-gemini-grok.test.mjs`

**Parallel:**
- Batch: B3
- After: T2
- Paths: `src/runtime/role-bridge-args.mts`, `src/runtime/role-supervisor.mts`, `src/runtime/role-bridge.mts`, `lib/runtime/role-bridge-args.mjs`, `lib/runtime/role-supervisor.mjs`, `lib/runtime/role-bridge.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `src/runtime/role-dispatch-policy.mts`, `lib/runtime/role-dispatch-policy.mjs`, `tests/node/role-dispatch-policy.test.mjs`
- Shared: `tests/node/fixtures/runtime-exports.json` (deferred), `runtime-hash` (deferred)
- Serial reason: `buildBridgeInvocation`(:505)이 T2가 바꾼 `LocalCliContext`를 받습니다.

**Interfaces:**
- Produces: `export function platformSandboxHold({platform, role, hostOs}:{platform:string; role:string; hostOs:NodeJS.Platform}):null|{reasonCode:'platform_sandbox_unmeasured'; message:string}`
  - hold 조건: `hostOs === 'win32'`이고, `ROLE_BRIDGE_PERMISSIONS[platform][role]`에서 다음 중 하나가 참인 경우입니다.
    - `sandbox === true`
    - `typeof sandbox === 'string'`
    - `typeof sandboxMode === 'string'`
  - `<platform>` 자리에는 `getPlatform(platform).label`을 넣습니다(AJ-4).
- Produces: `buildBridgeInvocation({..., hostOs = process.platform})`

- [ ] **Step 1: 실패 테스트**
```js
const ROLES = ['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'];
test('platformSandboxHold matches spec §15 table on win32 and never holds elsewhere', () => {
  const held = {codex: ROLES, grok: ROLES, claude: ['arc_implementer','arc_tester'], gemini: ['arc_implementer','arc_tester']};
  for (const [platform, roles] of Object.entries(held)) for (const role of ROLES) {
    assert.equal(platformSandboxHold({platform, role, hostOs: 'win32'})?.reasonCode ?? null,
      roles.includes(role) ? 'platform_sandbox_unmeasured' : null);
    for (const hostOs of ['darwin', 'linux']) assert.equal(platformSandboxHold({platform, role, hostOs}), null);
  }
  assert.match(platformSandboxHold({platform: 'codex', role: 'arc_planner', hostOs: 'win32'}).message,
    /^Delegating this role to Codex on Windows is not available yet: the platform's sandbox has not been measured on Windows\. Route this role to a native platform or use Standalone\.$/);
});
```
  - **세 경로 테스트** (`role-bridge-run`의 최초·supervisor 경로, `role-bridge-resume`): `hostOs:'win32'`를 주입하고 Codex implementer lease로 실행합니다. 확인할 것은 다음과 같습니다.
    - 사유가 `platform_sandbox_unmeasured`입니다.
    - CLI spawn stub이 0회 호출됩니다. resume 경로에서는 로그인 확인용 CLI 실행도 0회여야 합니다.
    - worktree, Grok profile 슬롯, dispatch 폴더의 스냅숏이 실행 전후 같습니다. 최초 실행 경로는 UI surface가 있는 lease로도 확인합니다.
    - 같은 fixture를 `hostOs:'darwin'`으로 실행하면 기존 결과가 나옵니다.
  - resume 경우는 업그레이드 전 lease(`segment > 0`)로 실행합니다(Review Focus 4).
- [ ] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test tests/node/role-bridge-args.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-bridge-resume.test.mjs`, 기대 결과: FAIL
- [ ] **Step 3: 구현.**
  - 판정은 `permissions` 계산 바로 뒤(:485 다음)에 둡니다. `claudeProjectSettingsWidenScope`, Grok 슬롯 검사, profile 읽기보다 앞입니다.
  - resume 경로(`resumeRoleDispatch`)는 `authenticate`를 부르기 전에 `platformSandboxHold`를 한 번 더 호출합니다. 위치는 `config`에서 `platform`을 구한 직후입니다. 로그인 확인(`probeCodexAuthStatus`)이 CLI를 실행하므로, 공통 판정만으로는 보류되기 전에 CLI가 실행됩니다. 보류되면 `platform_sandbox_unmeasured` 하나만 반환하고, 인증 확인과 오래된 lease 자동 취소를 하지 않습니다. 공통 지점의 판정은 그대로 둡니다.
  - 최초 실행 경로(`runBridgeDispatch`)도 `bridgeUiBrief`보다 앞에서 같은 판정을 합니다. 위치는 `capabilityReasons` 확인 직후입니다. `bridgeUiBrief`는 UI 자료를 dispatch 폴더에 쓸 수 있으므로, 공통 판정만으로는 보류되기 전에 파일이 생깁니다.
  - 세 호출 지점은 `hostOs`를 전달합니다. `runBridgeDispatch`와 `resumeRoleDispatch`는 인자 객체에서, supervisor는 `options.hostOs`에서 받고 기본값은 `process.platform`입니다.
  - `RELEASE_CONDITIONS`에 사유 코드 7개를 추가합니다. `platform_sandbox_unmeasured`의 해제 조건은 native 플랫폼으로 라우팅하거나 Standalone을 쓰라는 안내입니다.
- [ ] **Step 4: 통과 확인.** 위 명령에 `tests/node/dispatch-lease-v2.test.mjs tests/node/gemini-platform.test.mjs tests/node/grok-bridge.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/gemini-bridge.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/composite-instructions.test.mjs`를 더해 실행합니다. 기대 결과: PASS.
- [ ] **Step 5: 커밋**
- **관련 테스트와 이유:** `buildBridgeInvocation`, `ROLE_BRIDGE_PERMISSIONS`, `RELEASE_CONDITIONS`를 사용하는 테스트입니다.
- **pin 검색:** `bridge-args` golden(`bridge-args-golden.test.mjs`)은 인자가 바뀌지 않으므로 불변이어야 합니다. Step 4에서 `node --test tests/node/bridge-args-golden.test.mjs`로 확인합니다. `runtime-exports.json`과 `runtime-hash`는 deferred(TI)입니다.
- **Tester:** 필요합니다.

---

### Task 5a (T5a): C3 소유자 확인의 runtime 적용

**Files:**
- Modify: `src/runtime/role-supervisor.mts`(:215, :235, :284, :355, :400, :404, :434, :455, :509, :787, :796)
- Modify: `src/runtime/role-dispatch-store.mts`(:105-110)
- Modify: `src/runtime/tool-access.mts`(:692, :699, :900, :958, :1000, :1061)
- Modify: `src/runtime/native-host-service.mts`(:64, :103, :119, :132-144, :197)
- Modify: `src/runtime/role-bridge.mts`(:154, :389 artifact 디렉터리 생성)
- Test: `tests/node/role-dispatch-store.test.mjs`, `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/native-host-service.test.mjs`
- Regenerate(in-task): 위 5개 모듈에 해당하는 `lib/runtime/*.mjs`

**Parallel:**
- Batch: B4
- After: T1b, T4
- Paths: `src/runtime/role-supervisor.mts`, `src/runtime/role-dispatch-store.mts`, `src/runtime/tool-access.mts`, `src/runtime/native-host-service.mts`, `lib/runtime/role-supervisor.mjs`, `lib/runtime/role-dispatch-store.mjs`, `lib/runtime/tool-access.mjs`, `lib/runtime/native-host-service.mjs`, `tests/node/role-dispatch-store.test.mjs`, `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/native-host-service.test.mjs`, `src/runtime/role-bridge.mts`, `lib/runtime/role-bridge.mjs`
- Shared: `tests/node/fixtures/runtime-exports.json` (deferred), `runtime-hash` (deferred)
- Serial reason: T1b의 디렉터리 함수를 쓰고, T4와 같은 `role-supervisor.mts`를 편집합니다.
- **P4 순서:** `tool-access.mts`와 `native-host-service.mts`는 P4의 같은 파일 task와 동시에 편집하지 않습니다. P2가 먼저입니다(§17.2 #5). P4의 hostDir와 scratch가 이 task의 C3 적용에 의존하기 때문입니다.

**Interfaces:**
- Consumes: `host-native` `currentOwner`, `isOwnedByCurrentUser`, `openNoFollowSync`/`openNoFollow`(파일), T1b `openDirectoryNoFollowSync`·`mkdirPrivate`(디렉터리). win32 `FdHandle`은 `handle.fd`를 넘깁니다.
- Produces: 위 위치에 `process.getuid`, `geteuid`, `stat.uid ===`를 직접 쓰는 코드가 남지 않습니다. `role-dispatch-store`의 win32 검사는 건너뛰지 않고 실제로 수행합니다.

- [ ] **Step 1: 실패 테스트**
  - `role-dispatch-store`: win32 주입 시 다른 SID가 소유한 디렉터리를 거부해야 합니다. 지금은 검사를 건너뛰므로 실패합니다.
  - `tool-access`·`native-host-service`: `isOwnedByCurrentUser` stub이 false이면 scratch와 services 파일을 거부해야 합니다.
  - darwin에서는 기존 uid 테스트가 그대로 통과해야 합니다.
  - POSIX 전용 케이스에는 `skip: process.platform==='win32' && '<사유>'`를 붙입니다. 같은 의도의 win32 케이스를 함께 둡니다(§12.1).
- [ ] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test` 위 5개, 기대 결과: FAIL
- [ ] **Step 3: 구현.**
  - `geteuid`/`getuid`는 `currentOwner()`/`currentOwner({real:true})`로 바꿉니다. `role-dispatch-store.mts:105`와 `role-supervisor.mts:509,787`은 `real:true`를 씁니다.
  - 경로 기반 `lstat().uid` 검사는 C2로 연 핸들에서 `isOwnedByCurrentUser`로 검사하도록 바꿉니다.
  - 디렉터리는 `openDirectoryNoFollowSync`로 연 fd로 검사합니다.
  - win32에서 나중에 소유자를 검사하는 디렉터리(dispatch, artifact, scratch와 그 하위, 격리 폴더, `cdp-host`)는 `mkdirPrivate`로 만듭니다. 그 안의 파일은 상속으로 비공개가 되지만 owner는 기본값이므로, 소유자를 검사하는 파일은 `openNoFollow(…, 0o600)`로 만듭니다.
  - win32에서 이미 있는 dispatch 디렉터리는 소유자를 확인한 뒤 `setPrivate`로 좁힙니다. POSIX의 `chmod` 규칙(소유자 비트를 넓히지 않음)은 그대로입니다.
  - `fs.promises.mkdtemp`로 만드는 격리 폴더는 win32에서 임의 이름의 `mkdirPrivate`로 바꿉니다.
  - POSIX에서는 uid 값과 거부 결과가 지금과 같아야 합니다.
- [ ] **Step 4: 통과 확인.** 위 5개에 `tests/node/role-bridge-run.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs`를 더해 실행합니다. 기대 결과: PASS.
- [ ] **Step 5: 커밋**
- **관련 테스트와 이유:**
  - 위 5개: 교체 위치를 직접 사용합니다.
  - `role-bridge-run`: supervisor 전체 경로의 회귀를 봅니다.
- **pin 검색:** `runtime-exports.json`과 `runtime-hash`가 해당합니다(deferred).
- **CI 전용 (T7):** windows-2025에서 실제 SID로 위 5개를 실행합니다. CI는 관리자 권한이므로 "ARC가 만든 디렉터리가 소유자 검사를 통과한다"를 여기서 확인합니다.
- **Tester:** 필요합니다.

---

### Task 5b (T5b): C4 Job 묶음, `job.json`, 프로세스 표의 runtime 적용

**Files:**
- Modify: `src/runtime/role-supervisor.mts`
  - :118-123 `processStartTime`, :149-156 `sampleProcessTable`
  - :226·:248·:323·:355-359 그룹 판정
  - :536·:540 `startSupervisor`
  - :745-746 `killGroup`·`groupAlive`
  - :874 spawn
- Modify: `src/runtime/role-bridge.mts`(:424-426, :468)
- Test: `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/ps-stub.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`
- Regenerate(in-task): `lib/runtime/role-supervisor.mjs`, `lib/runtime/role-bridge.mjs`
- 변경 없음
  - `role-bridge.mts:65,67`: 단일 pid 조작입니다(C4 표).
  - `host-service.mts:244-273`: win32 cdp가 hold라 도달하지 않습니다(C4 표).

**Parallel:**
- Batch: B5
- After: T5a
- Paths: `src/runtime/role-supervisor.mts`, `src/runtime/role-bridge.mts`, `lib/runtime/role-supervisor.mjs`, `lib/runtime/role-bridge.mjs`, `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/ps-stub.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`
- Shared: `tests/node/fixtures/runtime-exports.json` (deferred), `runtime-hash` (deferred)
- Serial reason: T5a와 같은 `role-supervisor.mts`를 편집하고, T5a의 `currentOwner`를 씁니다.

**Interfaces:**
- Consumes
  - `host-native`: `processTable`, `jobOpen`, `jobTerminate`, `jobProcessIds`, `openNoFollow*`
  - 런처 경로: `resolveRuntimeExecutable('arc-launcher')`
  - T2: `checkWindowsCommandLine`, `LocalCliContext.prefixArgs`
- Produces (`role-supervisor.mts`)
  - Job 이름과 런처 argv는 P1의 `createJobName({dispatchId})`와 `launcherInvocation({launcher, jobName, noWindow:true, file, args})`를 그대로 씁니다. P2는 별도 생성기를 만들지 않습니다.
  - 충돌 종료 코드는 P1의 `JOB_NAME_CONFLICT_EXIT`를 씁니다.
  - artifactDir의 `job.json`: `{version:1, dispatchId, segment, kind:'child'|'supervisor', jobName, launcherPid, launcherStartTime}`(J64)
    - spawn 전에 `launcherPid:null, launcherStartTime:null`로 씁니다.
    - spawn 뒤 두 값을 채워 다시 씁니다.
    - 매번 임시 파일과 rename을 쓰고 C2를 거칩니다.
    - POSIX에서는 쓰지 않습니다.

- [ ] **Step 1: 실패 테스트** (`platform:'win32'`와 P1 API stub 주입)
  - **프로세스 표:** `processStartTime(pid)`는 `processTable()`의 `startTime`(FILETIME 10진 문자열)을 반환합니다. pid가 없거나 `startTime`이 `null`이면 `null`입니다. 표에 있는데 `startTime`이 `null`인 프로세스는 "살아 있지 않음"으로 단정하지 않습니다. lease와 비교하는 곳에서 종료하지 않고 `terminal_state_unverified`로 남깁니다.
  - **job.json 기록:** spawn stub이 호출되기 전에 `job.json`에 `jobName`이 있고, `launcherPid`는 `null`이어야 합니다. spawn 뒤에는 `launcherPid`와 `launcherStartTime`이 채워져 있어야 합니다.
  - **런처 spawn(:874):**
    - stub이 `(launcher, ['--job', name, '--no-window', '--', cli.executable, ...cli.prefixArgs, ...args], {windowsHide:true})`로 호출됩니다.
    - `name`은 `/^Local\\arc-job-.{8}-[0-9a-f]{16}$/`와 맞아야 합니다.
  - **실패 사유:**
    - 런처 검증 실패: spawn 0회, `launcher_unavailable`
    - 런처가 `0xA4C0`으로 종료: `job_name_conflict`
    - 런처가 `0xA4C1`~`0xA4C3`으로 종료: `launcher_unavailable`. 대상 CLI가 우연히 같은 코드로 끝난 경우와 구분하기 위해, CLI 출력이 하나도 없을 때만 이렇게 판정합니다.
    - 최종 명령줄이 32,001자: spawn 전에 `command_line_too_long`(Review Focus 3)
  - **종료:** 취소나 시간 초과 때 `jobTerminate`를 1회 호출합니다. SIGTERM과 유예 단계는 없습니다. `jobProcessIds`가 빈 것을 확인한 뒤에 terminal 상태를 기록합니다.
  - **`startSupervisor`:** 런처를 거쳐 `windowsHide:true`로 시작하고 `kind:'supervisor'`로 `job.json`을 기록합니다. startTime을 얻지 못하면 묶음을 종료합니다(:540).
  - **복구(`role-bridge.mts` :424-426, :468)**
    - `job.json`의 `launcherPid`/`launcherStartTime`이 lease와 일치할 때만 `jobOpen`과 `jobTerminate`를 호출합니다.
    - 일치하지 않으면 종료하지 않습니다.
    - `job.json`이 없거나 손상됐으면 이름을 추측하지 않고 정리 경고로 보고합니다(spec C4).
  - **기록하지 않는 것:** win32에서는 `descendants.json`을 쓰지 않습니다(AJ-5). darwin의 `ps`·`kill(-pid)` 기대값은 그대로입니다.
- [ ] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test` 위 4개, 기대 결과: FAIL
- [ ] **Step 3: 구현.**
  - win32 분기만 추가합니다.
  - `killGroup`/`groupAlive`/`reapGroup`은 win32에서 Job을 즉시 종료하는 한 단계로 처리합니다(J37).
  - spawn 옵션은 `detached:false`, `windowsHide:true`이고 stdio pipe는 그대로 둡니다. 위임 대상 CLI의 런처에만 해당합니다(AJ-7).
  - 런처 앞인자는 `argsDigest`를 계산한 뒤에 붙입니다(AJ-8).
- [ ] **Step 4: 통과 확인.** 위 4개에 `tests/node/native-host-service.test.mjs tests/node/grok-bridge.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/gemini-bridge.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/role-bridge-observe-wait.test.mjs`를 더해 실행합니다. 기대 결과: PASS.
- [ ] **Step 5: 커밋**
- **관련 테스트와 이유:**
  - `role-supervisor-descendants`, `ps-stub`: 프로세스 표와 그룹 판정
  - `role-bridge-run`/`resume`: spawn과 복구
  - `native-host-service`: `processStartTime`을 사용
  - `grok-bridge`: :874 인자를 사용
  - `bridge-args-golden`: 인자가 바뀌지 않았는지 확인
- **pin 검색:** `runtime-exports.json`과 `runtime-hash`가 해당합니다(deferred). `bridge-args`는 AJ-8에 따라 불변입니다.
- **CI 전용 (T7):** windows-2025에서 실제 `arc-launcher.exe`로 위임 spawn 후 취소합니다. 그 뒤 `processTable`에서 대상과 손자가 0개인지(W7, §12.2), `0xA4C0` 충돌이 처리되는지, crash 뒤 `job.json` 복구가 동작하는지 확인합니다.
- **Tester:** 필요합니다(위험 의존: 프로세스 정리).

---

### Task 5c (T5c): win32 디렉터리 식별값의 정밀도 (J82, P1 리뷰 m4)

NTFS의 파일 번호는 2^53을 넘을 수 있습니다. 지금은 디렉터리를 `lstat`의 Number로 비교해서, 다른 디렉터리를 같다고 보거나 안전한 정수가 아니라는 이유로 정리를 거부할 수 있습니다.

**Files:**
- Modify: `src/runtime/role-observe.mts`(`controlStat`, `statNamedFile`)
- Modify: `src/runtime/tool-access.mts`(`createScratch`의 `identity`, `sameEntry`를 쓰는 디렉터리 비교, `evidenceFileStat`)
- Modify: `src/runtime/ui-skills.mts`(`copyUiSkills`, `removeUiSkills`, `removeLeftoverUiSkills`)
- Modify: `src/runtime/native-host-service.mts`(`Identity` 타입 선언만. 동작은 바꾸지 않습니다)
- Test: `tests/node/role-observe.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/ui-skills.test.mjs`
- Regenerate(in-task): 위 4개 모듈의 `lib/runtime/*.mjs`

**Parallel:**
- Batch: B5
- After: T5a
- Paths: `src/runtime/role-observe.mts`, `src/runtime/tool-access.mts`, `src/runtime/ui-skills.mts`, `src/runtime/native-host-service.mts`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/role-observe.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/ui-skills.test.mjs`
- Shared: `runtime-hash` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: T5a와 같은 `tool-access.mts`를 편집합니다.

**Interfaces:**
- Consumes: T1b `directoryIdentity`, `mkdirPrivate`
- Produces: win32의 디렉터리 식별값은 `{dev:bigint, ino:bigint}`입니다. `ui-skills.identity.json`에는 win32에서 10진 문자열로 적고, 읽을 때 `/^\d+$/`인지 확인해 BigInt로 바꿉니다. POSIX의 값, 파일 형식, 스냅숏 문자열은 바뀌지 않습니다.
- win32의 `copyUiSkills`는 `ui-skills` 폴더를 `mkdirPrivate`로 만듭니다(J77). 정리할 때 소유자 확인을 통과해야 하기 때문입니다. 폴더 안의 파일과 하위 폴더는 권한을 상속합니다(J78).
- 변경 없음: `role-supervisor.mts`의 `validDirIdentity`와 `native-host-service.mts`의 `directoryIdentity`는 win32에서 도달하지 않습니다(D13, AJ-6).

- [ ] **Step 1: 실패 테스트.** 주입한 식별값 `2^60`과 `2^60+1`이 다른 디렉터리로 판정됩니다. win32 형식의 `ui-skills.identity.json`(문자열)으로 `removeLeftoverUiSkills`가 정리에 성공하고, 숫자가 아닌 문자열은 거부합니다. POSIX 파일 형식은 그대로입니다. win32 전용: 실제 scratch와 `ui-skills` 폴더를 만들고 지웁니다.
- [ ] **Step 2: 구현**
- [ ] **Step 3: 통과 확인.** `node scripts/build.mjs && node --test tests/node/role-observe.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/tool-access.test.mjs tests/node/ui-skills.test.mjs tests/node/native-host-service.test.mjs tests/node/role-bridge-run.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs`
- [ ] **Step 4: 커밋**
- **Tester:** 필요합니다.

---

### Task 6 (T6): win32 scratch `arcTempRoot` (§9.7 win32 행)

**Files:**
- Modify: `src/runtime/host-service.mts`(`arcTempRoot` 추가, :66 Playwright probe cwd)
- Modify: `src/runtime/tool-access.mts`(:325 Codex `scratchRoot`, :614 `nativeScratchFor`, `buildToolContext`의 `platform` 전달)
- Modify: `src/runtime/native-host-service.mts`(`stopNativeHostServices`에서 scratch 경로를 구하는 시점)
- Test: `tests/node/host-service.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/native-host-service.test.mjs`
- Regenerate(in-task): `lib/runtime/host-service.mjs`, `lib/runtime/tool-access.mjs`, `lib/runtime/native-host-service.mjs`
- 변경 없음
  - `tool-access.mts:274`: win32는 D14 때문에 쓰지 않고, Linux는 P4가 맡습니다.
  - `host-service.mts:63`: P4가 맡습니다(J49).

**Parallel:**
- Batch: B5b
- After: T5c
- Paths: `src/runtime/host-service.mts`, `src/runtime/tool-access.mts`, `src/runtime/native-host-service.mts`, `lib/runtime/host-service.mjs`, `lib/runtime/tool-access.mjs`, `lib/runtime/native-host-service.mjs`, `tests/node/host-service.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/native-host-service.test.mjs`
- Shared: `tests/node/fixtures/runtime-exports.json` (deferred), `runtime-hash` (deferred)
- Serial reason: T5c와 같은 `tool-access.mts`를 편집하고, T5a의 핸들 소유자 검사를 씁니다.
- **P4 순서:** `host-service.mts`, `tool-access.mts`, `native-host-service` 테스트는 P4의 같은 파일 task와 동시에 편집하지 않습니다. P2가 먼저입니다. P4는 이 task가 정의한 `arcTempRoot`에 Linux 행을 추가하고 `:63`을 바꿉니다.

**Interfaces:**
- Produces: `export function arcTempRoot(platform:NodeJS.Platform = process.platform, {tmpdir = os.tmpdir, realpath = fs.realpathSync.native, owned}:{tmpdir?:()=>string; realpath?:(p:string)=>string; owned?:(dir:string)=>boolean} = {}):string`
  - darwin: `'/private/tmp'`
  - linux: P2에서는 `'/private/tmp'`(기존 유지)입니다. P4가 §9.7 Linux 행으로 바꿉니다.
  - win32: `realpath(tmpdir())`
    - C11 드라이브 경로이고 디렉터리여야 합니다.
    - `owned`를 통과해야 합니다. 기본 `owned`는 `openDirectoryNoFollowSync`로 연 핸들의 `isOwnedByCurrentUser`입니다. 관리자 권한 실행에서 `%TEMP%`의 owner가 Administrators나 SYSTEM이면 거부됩니다. CI 결과로 이 경우를 확인하고, 일반적인 설치에서 거부된다면 구현을 멈추고 사용자 결정으로 돌립니다.
    - 실패하면 `Object.assign(Error(...), {reasonCode:'scratch_unverified'})`를 던집니다.
- `scratchRoot: ({id8, platform}) => path[platform==='win32'?'win32':'posix'].join(arcTempRoot(platform), \`arc-bridge-${id8}\`)`. darwin 결과는 지금과 같은 문자열입니다.

- [ ] **Step 1: 실패 테스트**
  - `arcTempRoot('darwin') === '/private/tmp'`
  - win32에 `tmpdir:()=>'C:\\Users\\u\\AppData\\Local\\Temp'`, `realpath:x=>x`, `owned:()=>true`를 주입하면 그 경로를 반환합니다.
  - 다음 입력은 모두 `reasonCode === 'scratch_unverified'`로 throw합니다(Review Focus 5).
    - UNC 경로(`\\\\srv\\share\\Temp`)
    - 상대 경로
    - `owned:()=>false`
  - `tool-access`: win32 주입 시 native scratch와 Codex `scratchRoot`가 `C:\…\Temp\arc-bridge-<id8>` 아래에 생깁니다. darwin 값은 지금과 같습니다.
  - `host-service`: :66 probe cwd가 `arcTempRoot`입니다.
  - `native-host-service`: 기록 폴더가 없거나 이미 끝난 기록이면 `%TEMP%` 확인이 실패하는 win32에서도 `stopNativeHostServices`가 예외 없이 `null`을 반환합니다. 정리할 기록이 있는데 확인이 실패하면 정리 경고를 반환합니다.
  - 테스트 `:25-26`의 macOS 하드코딩은 OS 주입형으로 바꿉니다. darwin 기대값은 그대로입니다(§12.1).
- [ ] **Step 2: 실패 확인.** `node scripts/build.mjs && node --test tests/node/host-service.test.mjs tests/node/tool-access.test.mjs`, 기대 결과: FAIL
- [ ] **Step 3: 구현.** 위 시그니처대로 구현하고 이름 규칙은 유지합니다. `tool-access.mts`는 `host-service.mjs`에서 `arcTempRoot`를 import합니다(기존 :6 import에 추가).
- [ ] **Step 4: 통과 확인.** 위 명령에 `tests/node/native-host-service.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs`를 더해 실행합니다. 기대 결과: PASS.
- [ ] **Step 5: 커밋**
- **관련 테스트와 이유:** `host-service`와 `tool-access`는 변경 지점입니다. `native-host-service`는 native scratch를 사용합니다.
- **pin 검색:** `runtime-exports.json`과 `runtime-hash`가 해당합니다(deferred). `tool-access` 판정값은 바꾸지 않습니다.
- **CI 전용 (T7):** windows-2025의 실제 `%TEMP%`에서 native scratch를 만들고 소유자 검사가 통과하는지 확인합니다.
- **Tester:** 필요합니다.

---

### Task I (TI): P2 산출물, MANIFEST, baseline, pin 재생성 (§17.3, J72)

**Files:**
- Modify: `shared/skill/runtime/*`, `MANIFEST.sha256`, `tests/node/fixtures/runtime-exports.json`, `tests/node/runtime-versions.test.mjs`(`baselineHash`)
- Modify(변경될 때만): `tests/node/fixtures/rendering-baseline.json`, `tests/node/fixtures/installed-layout-golden.json`
- Modify(변경될 때만): `tests/node/fixtures/bridge-args-golden.json`

**Parallel:**
- Batch: B6
- After: T1b, T2, T2b, T3, T4, T5a, T5b, T5c, T6
- Paths: `shared/skill/runtime/`, `MANIFEST.sha256`, `tests/node/fixtures/runtime-exports.json`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/bridge-args-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: none
- Serial reason: deferred 산출물에 영향을 주는 모든 task가 끝나야 합니다.

- [ ] **Step 1:** `node scripts/build.mjs && node scripts/update-runtime-assets.mjs`
- [ ] **Step 2:** `runtime-exports.json`에 새 export를 반영합니다. 대상은 `resolveCommand`, `WINDOWS_COMMAND_LINE_LIMIT`, `windowsCommandLineLength`, `checkWindowsCommandLine`, `platformSandboxHold`, `openDirectoryNoFollowSync`, `mkdirPrivate`, `directoryIdentity`, `arcTempRoot`, `writeServicesFile`(role-supervisor), `writeJobRecord`, `readJobRecord`, `terminateRecordedJob`입니다. 모듈 수는 P1 이후의 43개를 유지하며, P2는 모듈을 추가하지 않습니다. 그래서 `src/mcp/tools.mts`의 `RUNTIME_CORE_MODULES`도 바뀌지 않습니다. 이 목록 밖의 차이가 나오면 멈추고 보고합니다.
- [ ] **Step 3:** `runtime-hash` `baselineHash`를 다시 만든 값으로 설정합니다.
- [ ] **Step 4:** `node scripts/update-manifest.mjs`, `npm run update:baselines`를 실행합니다. `bridge-args` 차이가 있으면(예상하지 않음) 멈추고 보고합니다.
- [ ] **Step 5: 확인.** `node scripts/update-runtime-assets.mjs --check && npm run check:manifest && npm run check:baselines && node --test tests/node/runtime-ts-contract.test.mjs tests/node/runtime-versions.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/instruction-layout.test.mjs tests/node/mcp-tools.test.mjs`. 기대 결과: 모두 PASS.
- [ ] **Step 6: 커밋**
- **Tester:** 필요합니다. 갱신 범위가 위 목록과 일치하는지 확인합니다.

---

### Task 7 (T7): Windows CI 테스트 목록과 runtime 모듈의 Windows 테스트

**Files:**
- Modify: `.github/workflows/native-prebuilds.yml`(windows job의 테스트 목록)
- Modify: `tests/node/role-fixtures.mjs`(`installFakeCli`가 win32에서는 npm 형식 `.cmd` shim을 만듭니다)
- Modify: `tests/node/safe-fs-no-follow.test.mjs`(`runtime readFile call sites open without following links`의 win32 건너뛰기 제거)
- Modify: 목록에 넣은 T2–T6 테스트 파일의 fixture 중 Windows에서 성립하지 않는 부분
- Modify: `tests/node/fixtures/ps-stub.mjs`와 목록의 테스트가 쓰는 `tests/node/fixtures/`의 공용 fixture(POSIX 전용 스크립트, `chmod`, symlink, `URL.pathname` 경로)
- Modify(Windows CI에서 제품 결함이 확인될 때만): `src/runtime/` 모듈과 `lib/management/mcp.mjs`. 이때는 `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/runtime-exports.json`도 TI와 같은 방법으로 갱신합니다.

**Parallel:**
- Batch: B7
- After: TI
- Paths: `.github/workflows/native-prebuilds.yml`, `tests/node/`, `src/runtime/`, `lib/management/mcp.mjs`, `lib/runtime/`, `shared/skill/runtime/`, `MANIFEST.sha256`
- Shared: none
- Serial reason: 목록에 넣을 P2 테스트 파일이 모두 있어야 합니다.

- [ ] **Step 1:** Windows job에 `local-cli`, `platform-registry`, `role-dispatch-store`, `role-supervisor-descendants`, `role-bridge-args`, `role-bridge-run`, `role-bridge-resume`, `tool-access`, `tool-access-scratch`, `ui-skills`, `role-observe`, `host-service`, `native-host-service`, `mcp-management`를 추가합니다.
  - 별도 step으로 `runtime-cooperative`, `runtime-git-evidence`, `runtime-handoff-record`, `runtime-target-preparation`, `runtime-verification`도 실행합니다(Step 2의 C2 모듈 확인).
  - checkout 전에 `core.autocrlf false`를 설정합니다. 줄바꿈이 바뀌면 파일 해시와 fixture가 달라집니다.
  - 로컬 빌드를 `prebuilds/index.json`에 넣은 뒤 MANIFEST를 다시 만듭니다(CI 작업 폴더 안에서만).
  - 러너 계정은 내장 Administrator라 `%TEMP%`가 Administrators 소유입니다. 일반 설치와 같게, 현재 사용자가 소유한 폴더를 만들어 `TEMP`와 `TMP`로 지정합니다.
- [ ] **Step 2:** P1이 미룬 확인입니다. C2를 쓰는 runtime 모듈 12개(`cooperative`, `git-evidence`, `grok-sandbox`, `handoff-record`, `native-host-service`, `role-observe`, `role-routing`, `role-supervisor`, `target-preparation`, `tool-access`, `ui-skills`, `verification`)의 파일 열기가 실제 Windows에서 각각 한 번 이상 실행되어야 합니다. D13·D14 때문에 win32에서 도달하지 않는 모듈은 이유를 적습니다. `role-supervisor`의 `validDirIdentity`(안전한 정수만 허용)와 `native-host-service` 스냅숏의 `JSON.stringify`는 BigInt 식별값을 처리하지 못합니다. AJ-6에 따라 win32에서 도달하지 않는다는 것을 테스트나 코드 근거로 확인해 적습니다.
- [ ] **Step 3:** Windows에서 성립하지 않는 POSIX 전용 케이스는 사유를 적어 건너뜁니다. 제품 결함으로 실패하는 케이스는 건너뛰지 않습니다. Implementer가 원인과 수정안을 보고하고 Orchestrator가 확인한 뒤 이 task에서 고칩니다. 다음은 고치지 않고 멈춥니다.
  - `native/`를 바꿔야 하는 결함
  - 사용자에게 보이는 동작이나 지원 범위, 보안 수준이 달라지는 수정(사용자 결정)
  - 일반적인 설치에서 `%TEMP%` 소유자 확인이 거부되는 경우(T6, 사용자 결정)
  - 건너뛰는 케이스는 테스트 이름과 이유를 모두 보고합니다. 파일 전체나 여러 케이스를 이유 없이 한꺼번에 건너뛰지 않습니다.
- [ ] **Step 4:** 실제 Windows에서만 확인할 수 있는 항목을 목 없이 실행합니다. 각 task의 "CI 전용" 항목이 모두 포함됩니다.
  - 실제 `arc-launcher.exe`로 위임 spawn과 취소를 확인합니다. supervisor의 `process.ppid`가 런처의 PID인지, 취소 뒤 Job에 남은 프로세스가 없는지, Job 이름 충돌 시 다른 Job이 종료되지 않는지 봅니다(T5b).
  - `%TEMP%` 소유자 확인과 scratch 생성·정리(T6), 디렉터리 식별값의 왕복(T5c), 관리자 권한 실행에서의 소유자 확인(T5a)
  - 실제 npm 형식 `.cmd` shim의 해석과 실행(T2)
- [ ] **Step 5: 커밋.** Windows CI 통과 뒤에 수락합니다.
- **Windows CI에서 확인한 내용**
  - 고친 제품 결함
    - `store`: 상태 저장 마지막의 폴더 sync가 EPERM으로 실패했습니다. win32는 네이티브 `sync`를 씁니다(`host-native`의 `syncDirectory`).
    - `scope`, `git-evidence`, `target-preparation`, `role-observe`: Git이 출력하는 `C:/…`를 네이티브 형식으로 바꿔 비교합니다(`hostPath`).
    - `role-supervisor`: supervisor 런처를 `detached:true`로 시작합니다. `false`이면 위임을 시작한 명령이 끝날 때 supervisor도 종료됩니다.
    - `target-preparation`: win32에서 관찰한 일반 파일의 모드를 Git과 같은 `100644`로 봅니다.
    - `role-bridge-args`: Claude Read 거부 규칙을 win32에서 `//c/…` 형식으로 만듭니다. D14 때문에 지금은 win32에서 도달하지 않는 예방 수정입니다.
    - `ui-skills`: win32에서 복사 파일과 하위 폴더도 개인 소유로 만듭니다.
    - `host-service`: D13 보류를 win32에서 명시적으로 판정합니다.
    - `tool-access`, `platform-registry`: 값이 없는 호스트 경로를 건너뛰고, 주입한 플랫폼 값을 그대로 씁니다.
  - `%TEMP%` 소유자 측정: 일반 사용자, 관리자 사용자의 필터된 토큰, 관리자 사용자의 전체 토큰에서는 모두 본인 소유입니다. 내장 Administrator 계정만 Administrators 소유이며 `scratch_unverified`로 거부합니다. 일반적인 설치에서는 거부되지 않으므로 제품 검사는 바꾸지 않습니다.
  - **P3 인계:** `mcp-management`에서 실제 설치 트랜잭션이 필요한 테스트 26개를 win32에서 건너뜁니다(`P3_INSTALL`). P3가 이 skip을 제거하고 Windows CI에서 통과시켜야 합니다. 첫 원인은 폴더 핸들의 `fchmod` EPERM(`lib/safe-fs/index.mjs`의 `chmod`, `lib/installer/transaction.mjs`의 `finishDirectory`)이고, 이어서 기록되지 않은 `prepared-*` 항목 때문에 stage 정리도 실패합니다.
- **Tester:** macOS에서는 관련 테스트의 회귀를 확인하고, Windows는 CI 결과로 확인합니다.

---

### Task F1 (F1): 최종 리뷰 수정

**Files:**
- Modify: `src/runtime/local-cli.mts`(`git` 해석 helper), `src/runtime/{scope,role-observe,git-evidence,target-preparation,verification}.mts`, `lib/management/workflow.mjs`, `lib/watch/git.mjs`
- Modify: `src/runtime/role-routing.mts`, `src/runtime/role-bridge.mts`, `src/runtime/platform-registry.mts`
- Modify: `lib/runtime/`, `shared/skill/runtime/`, `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/`(TI와 같은 방법의 갱신)
- Test: `tests/node/`의 관련 테스트, `.github/workflows/native-prebuilds.yml`(테스트 파일을 추가할 때만)

**Parallel:**
- Batch: B8
- After: T7
- Paths: 위 Files와 같음
- Shared: none
- Serial reason: 앞 task가 바꾼 파일을 다시 편집합니다.

**요구사항**
- **R1. `git` 실행 (major, J83)**
  - win32에서는 `resolveCommand`로 찾은 절대 경로로만 `git`을 실행합니다. 공통 helper 하나를 Files의 모든 호출부(8곳)에 적용합니다.
  - `prefixArgs`가 있는 결과는 쓰지 않습니다. 찾지 못하면 이름만으로 실행하지 않으며, 각 호출부는 지금 `git`이 없을 때와 같은 방식으로 실패합니다.
  - 해석에는 실제로 `git`에 넘기는 env를 씁니다.
  - POSIX의 실행 파일 이름, 인자, 오류는 바꾸지 않습니다.
  - `src/`, `lib/management/`, `lib/watch/`에서 이름만으로 `git`을 실행하는 코드가 다시 생기면 실패하는 정적 테스트를 추가합니다. `lib/installer/`는 P3 범위라 제외하고 이유를 적습니다.
- **R2. `observeWorkspace`의 경로 표기:** `lib/management/workflow.mjs`가 Git 출력을 `hostPath`로 바꾼 뒤 `observeCooperativeTarget`에 넘깁니다(T7과 같은 결함).
- **R3. 준비 단계의 D14 판정:** `prepare`에서 route가 bridge로 정해지면 `platformSandboxHold`를 적용합니다. 인증 확인, 버전 확인, lease 생성, 홈 쓰기 확인보다 앞섭니다. 사유는 `platform_sandbox_unmeasured`이고 안내 문구는 기존과 같습니다. 호스트 OS는 테스트에서만 주입할 수 있고 요청 입력으로는 바꿀 수 없습니다. run, resume, supervisor의 판정은 그대로 둡니다.
- **R4. 재사용된 pid의 취소:** win32에서 lease의 launcher pid가 프로세스 표에 있어도, 시작 시각이 null이 아니고 기록과 다르면 launcher가 없는 것으로 봅니다. null이거나 표를 읽지 못하면 지금처럼 보류합니다. 다른 프로세스를 종료하지 않습니다.
- **R5. 사용자 홈 비교:** win32의 `resolveHome`은 사용자 홈과 같은 폴더인지 대소문자를 구분하지 않고 비교합니다. POSIX 비교는 바꾸지 않습니다.

- [ ] **Step 1: 실패하는 테스트.** R1~R5마다 주입으로 확인하는 테스트를 추가합니다. R1은 PATH에 없고 `cwd`에만 `git.exe`가 있는 경우, PATH에 있는 경우, 빈 항목과 상대 항목을 다룹니다.
- [ ] **Step 2: 실제 Windows 테스트 (CI 전용).** 임시 저장소 루트에 다른 실행 파일(예: `process.execPath` 복사본)을 `git.exe`로 두고 다음을 확인합니다.
  - 대조: 이름만으로 `spawnSync('git', …, {cwd})`를 실행하면 어느 파일이 실행되는지 기록합니다. 결과가 예상과 달라도 실패로 처리하지 않고 진단으로 남깁니다.
  - 제품: `resolveWorktree`, `observeCooperativeTarget`, `observeWorkspace`, `readCooperativeChanges`, watch의 Git runner가 PATH의 Git으로 정상 동작합니다.
- [ ] **Step 3: 구현.** 산출물과 고정값은 TI와 같은 방법으로 갱신합니다. 새 export는 `git` helper만 예상합니다. 모듈 수는 바뀌지 않습니다.
- [ ] **Step 4: 확인.** 관련 테스트, `update-runtime-assets --check`, `check:manifest`, `check:baselines`, `check:role-policy`가 통과합니다.
- [ ] **Step 5: 커밋.** Windows CI 통과 뒤에 수락합니다.
- **P3 인계:** `lib/installer/acquisition.mjs`의 `git`, `npm`, `python3` 실행에 J83의 원칙을 적용합니다.
- **Tester:** 필요합니다. 보안 경계 변경입니다. 최종 재확인(recheck)은 이 task의 변경 범위를 대상으로 합니다.

---

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| AJ-1 | 명령줄 길이를 libuv `quote_cmd_arg` 규칙으로 계산 | Node가 실제로 만드는 명령줄이 이 규칙을 따르며, spec이 말한 "Windows 인용 규칙"과 같습니다 |
| AJ-2 | 대소문자만 다른 PATH 키가 여럿이면 `Object.keys` 순서의 첫 키 사용 | 결과가 결정적입니다. win32의 `process.env` 복사본에는 키가 하나뿐이라 실제로는 드뭅니다 |
| AJ-3 | `runCommand`의 `cli_not_found`에 `code:'ENOENT'`도 설정 | P3가 매핑을 바꾸기 전에도 `mcp-registration.mjs:46`의 기존 분기가 그대로 동작합니다 |
| AJ-4 | D14 문구의 `<platform>`에 registry `label` 사용 | 사용자에게 보이는 이름과 맞습니다 |
| AJ-5 | win32에서는 `descendants.json`과 이탈 자손 추적을 쓰지 않음 | breakaway를 허용하지 않는 Job(W7, C4)이 모든 자손을 묶습니다. `jobTerminate`가 전체를 종료합니다 |
| AJ-6 | `host-services.json`의 win32 형식은 바꾸지 않음 | win32 cdp(D13)와 Playwright(J47)가 hold라 이 파일이 기록되지 않습니다 |
| AJ-7 | 위임 대상 CLI의 런처는 `--no-window`, `windowsHide:true`, `detached:false`로 실행. supervisor 런처는 `detached:true` | CLI 런처는 콘솔 창 없이 std pipe를 상속하고 supervisor와 함께 끝나야 합니다(C4 2단계). supervisor는 자신을 시작한 명령보다 오래 살아야 합니다 |
| AJ-8 | 런처 앞인자는 `argsDigest` 계산 뒤에 붙임 | lease의 `argsDigest`와 `bridge-args` golden이 OS와 무관하게 유지됩니다 |

## 최종 검증

- **통합 관련 테스트 (출처 task)**
  - T2: `tests/node/local-cli.test.mjs`, `codex-auth-probe`, `platform-registry`, `role-routing-dispatch`, `capability-surfaces`
  - T1b: `safe-fs*`, `native-loader`
  - T2b: `platform-registry`, `capability-surfaces`
  - T3: `mcp-registration`, `mcp-management`, `mcp-lifecycle`, `management-lock`, `tui-mcp`
  - T4: `role-bridge-args`, `role-bridge-run`, `role-bridge-resume`, `dispatch-lease-v2`, `gemini-platform`, `grok-bridge`, `host-gemini-grok`, `bridge-args-golden`
  - T5a: `role-dispatch-store`, `role-supervisor-descendants`, `tool-access`, `native-host-service`
  - T5b: `ps-stub`, 그리고 T4·T5a와 겹치는 파일
  - T5c: `role-observe`, `tool-access-scratch`, `ui-skills`
  - T6: `host-service`
  - TI: `runtime-ts-contract`, `runtime-versions`
- **계약 테스트와 검사 스크립트**
  - `tests/node/runtime-ts-contract.test.mjs`
  - P1의 C2 금지 규칙 grep 테스트(`tests/node/safe-fs-no-follow.test.mjs`)
  - `node scripts/update-runtime-assets.mjs --check`
  - `npm run check:baselines`, `npm run check:manifest`, `npm run check:role-policy`
  - TI 이후에는 모두 통과해야 합니다.
- **task 사이에서 겹치는 파일과 재확인**
  - 겹치는 파일: `role-supervisor.mts`(T4, T5a, T5b), `tool-access.mts`(T5a, T5c, T6), `role-bridge.mts`(T4, T5a, T5b), `role-bridge-run`·`resume` 테스트(T4, T5b), `platform-registry` 테스트(T2 소비, T2b 편집)
  - 마지막 task 뒤에 위 테스트를 다시 실행합니다.
- **trigger 잠정 판단:** 고위험 보안 경계 변경이므로 독립된 최종 Reviewer가 필요합니다. 대체 검사는 위의 통합 관련 테스트, 계약 테스트, CI 실행입니다. Windows 실제 동작은 macOS에서 주입으로만 확인할 수 있으므로, CI는 대체 검사에서 빠질 수 없습니다.
- **최종 동작 확인**
  - GitHub Actions `windows-2025`, `ubuntu-24.04`, macOS job으로 확인합니다. 범위는 T7 목록과 각 task의 "CI 전용" 항목입니다.
  - 전제: 사용자의 push 승인. push는 Orchestrator가 합니다.
  - 실패하면 Implementer → final-mode Tester 재확인으로 처리합니다.
- **실제 PC 확인 후보(Orchestrator 추가):** host CLI 자체가 breakaway를 허용하지 않는 Job 안에서 실행될 때(일부 터미널·IDE) win32 supervisor의 수명이 host에 묶이는지는 측정되지 않았습니다. T5b CI에서 관찰한 결과를 기록하고, 확인되지 않으면 출시 전 실제 PC 확인 항목으로 사용자에게 보고합니다.
- **최종 Reviewer:** 모든 task가 수락되고 Tester가 끝난 뒤, 전체 변경을 1회 리뷰합니다. 볼 것은 C5 해석, D14 우회 가능성, Job 정리·`job.json`·pid 재사용, 소유자 검사, 드라이브 루트 거부, macOS 불변입니다.
- **전체 회귀:** final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻습니다.

## 자체 검토 체크리스트

- **spec 범위**
  - C5: T2, T3, T5b
  - C3 runtime: T1b, T5a
  - J82: T1b, T5c
  - C4 표: T5b(변경 없음 2행 포함)
  - `job.json`(J64): T5b
  - `resolveHome`(J65): T2b
  - §8: T5a, T5b, T6
  - §15: T4
  - §9.7 win32 행: T6
  - §14 #2, #3, #6: T1
  - §17.3: TI
- 열린 결정: 없음. #3이 32,000자 이상이면 사용자 결정으로 돌립니다(T1 Step 2).
- 이름 일관성: `resolveCommand`, `checkWindowsCommandLine`, `platformSandboxHold`, `hostOs`, `arcTempRoot`, `createJobName`(P1), `isHostRoot`
- 순서 표기: P4(T5a, T6), P3(T3)
