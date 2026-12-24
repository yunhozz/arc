# Windows 배포와 문서 (P5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. ARC에서는 이 문구보다 ARC 역할·커밋·Tester 규칙이 우선합니다.

**Goal:** 5개 tuple prebuild를 같은 커밋에서 다시 빌드해 넣습니다. 그리고 `install.cmd`, 필수 tuple 목록, 문서 4개를 갱신하고 최종 재생성을 해서 Windows 지원과 Linux Chrome 연결을 출시할 수 있는 상태로 만듭니다.

**Architecture:**
- 이 plan은 코드 계약을 새로 만들지 않습니다. P1~P4가 만든 계약을 배포 목록, prebuild, 문서에 반영합니다. 대상 계약은 C8 레코드, C12 core 배치, C7 동작, §9.5 문구, §15 문구입니다.
- 각 plan은 자기 생성물을 다시 만들어 끝납니다(§17.3). P5는 MANIFEST를 T1·T2 안에서 갱신하고, T4에서 최종 재생성과 검사를 합니다(J72).

**Tech Stack:** Node.js 22, `node --test`, Windows `cmd.exe` 배치, GitHub Actions(`native-prebuilds.yml`)

**Spec:** `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` v20. 범위는 §17.1 P5 행입니다.

**대상:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/windows-install-support`, 시작 HEAD `f179cbf0e8f151786387586b6c4fa34ccb44b2d1`(P3 완료, 작업 트리 clean).

**plan 간 의존 (spec §17.2 #6):** P5는 P1~P4가 모두 수락되고 커밋된 뒤 시작합니다. 소비하는 계약은 다음과 같습니다.
- P1
  - C8 `executables` 레코드
  - `scripts/build-native.mjs` win32 분기
  - `native-prebuilds.yml`의 Windows job과 Linux `arc-sandbox` 단계
  - C12 core 배치(`native/index.json`은 `prebuilds/index.json`에서 만들어짐)
  - `native/binding_win.c`, `native/launcher_win.c`를 `FIXED`·목록·`files`에 추가(J70)
- P2: §15 hold 문구
- P3: C7 동작, `tests/node/windows-e2e.test.mjs`
- P4: §9.5 `browser-cdp` 조건 문구, `arc-sandbox`, `native/sandbox_linux.c`를 세 곳에 추가(J70)

## Global Constraints

- Node 22 이상(`package.json:9-10`). 변경하지 않습니다.
- win32 tuple은 `win32-x64`이고 `deploymentTarget: "windows-10.0.17763"`입니다(C8).
- 레코드의 `executables`(C8)
  - darwin: 필드가 없습니다.
  - linux: `executables: {"arc-sandbox": {file: "arc-sandbox", sha256}}`
  - win32: `executables: {"arc-launcher": {file: "arc-launcher.exe", sha256}}`
- 5개 tuple은 같은 커밋에서 빌드합니다. 부분 빌드는 허용하지 않습니다(J40).
- macOS 동작과 §12.1 기존 테스트의 기대값을 바꾸지 않습니다(완료 기준 8).
- 이 plan은 `src/`를 바꾸지 않습니다. `install.command`도 그대로 둡니다(spec §13).
- 관리자 명령을 실행하지 않습니다(D6).
- Git 작업은 Orchestrator만 합니다.
  - 임시 `ci/` 브랜치 push와 그 브랜치의 `native-prebuilds.yml` 실행, 그 결과 내려받기, 임시 브랜치 삭제는 이미 위임되어 있습니다. feature 브랜치 push는 사용자 승인이 필요합니다.
  - publish와 merge는 이 plan의 범위가 아닙니다.
- 내려받은 artifact는 신뢰하지 않는 데이터로 다룹니다. tuple마다 새 빈 디렉터리에 받고, 그 디렉터리 안에서 스크립트를 실행하지 않습니다.

## Review Focus

1. 저장소 경로에 공백이나 `&`가 있을 때 `install.cmd`가 깨지면 안 됩니다. → T1 `windows-e2e` 케이스 `install.cmd runs from a path with spaces`
2. `install.cmd`는 인자를 그대로 전달하고 종료 코드를 보존해야 합니다. `--version`과 `--bad`의 결과가 직접 실행과 같아야 합니다. → T1 `install.cmd matches direct arc entry`
3. 다른 커밋에서 빌드된 artifact가 섞이면 안 됩니다(job을 다시 실행한 경우 등). → T2 provenance 검사와 `committed prebuild records share one source commit`
4. artifact zip을 거치면 Linux `arc-sandbox`의 실행 비트가 사라질 수 있습니다. → T2 `linux executables keep the executable bit`와 `git ls-files -s` 모드 확인
5. Windows checkout에서 줄바꿈이 변환되면 payload 해시가 맞지 않습니다. 저장소에는 `.gitattributes`가 없습니다. → Windows job의 `core.autocrlf false`, 최종 CI `windows-e2e` 설치 뒤 `verifyPayload` 통과

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B0 | F0 | P1~P4 수락 | 착수 확인. 커밋 없음(완료) |
| B1 | T0 | F0 | 이후 모든 Windows CI의 간헐 실패를 먼저 없앱니다 |
| B1 | T1, T3 | F0 | 경로가 겹치지 않습니다. `README.md`는 MANIFEST 대상이 아니라서 T1의 MANIFEST 재생성과 충돌하지 않습니다. T1은 T0과 `windows-e2e.test.mjs`가 겹치므로 T0 뒤에 시작합니다 |
| B2 | T2 | T1 | T1과 같은 `lib/installer/manifest.mjs`·`MANIFEST.sha256`(in-task)를 바꿉니다. 재빌드의 `sourceCommit`은 T1 커밋입니다 |
| B3 | T4 | T1, T2, T3 | 최종 재생성과 검사(J72) |
| B3 | T5 | T0, T2 | T4와 경로가 겹치지 않습니다(테스트 파일만) |
| B4 | T6 | T1, T2, T5 | 최종 Reviewer 지적 4건 수정 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| 렌더링 기준값, `tests/node/fixtures/installed-layout-golden.json` | `npm run update:baselines` | `npm run check:baselines` | T4 |
| `tests/installer-parity.json` | 없음(검사 실패 시 원인 확인 뒤 수정) | `node scripts/check-installer-parity.mjs` | T4 |
| `lib/runtime/*.mjs`, `shared/skill/runtime/*` (P1~P4가 갱신한 상태. 최종 확인만) | `node scripts/build.mjs`, `node scripts/update-runtime-assets.mjs` | `node scripts/build.mjs --check`, `node scripts/update-runtime-assets.mjs --check` | T4 |

`MANIFEST.sha256`은 T1과 T2가 in-task로 갱신합니다. T2의 CI에서 Windows job의 `windows-e2e`가 npm pack 설치 뒤 `verifyPayload`를 거치므로, 그 커밋의 MANIFEST가 최신이어야 합니다. T4는 마지막으로 한 번 더 다시 만들고 검사합니다.

---

### F0: 착수 확인 (2026-12-23 완료, Orchestrator가 직접 조회)

- [x] **P1~P4 산출물**: 새 네이티브 소스 3개가 `scripts/update-manifest.mjs:47`, `package.json` `files`, `lib/installer/manifest.mjs:22` `FIXED`에 모두 있습니다. 필수 tuple 목록(`:65`)은 4개이고 `win32-x64`와 실행 파일은 아직 없습니다(T2에서 추가).
- [x] **커밋된 `prebuilds/`**: 4개 tuple이 모두 옛 커밋 `f4386726`의 빌드이고 `executables`가 없습니다. P1~P4의 네이티브 변경이 들어 있지 않습니다.
- [x] **줄바꿈**: `.gitattributes`는 없지만 Windows job이 checkout 전에 `core.autocrlf false`를 설정합니다. 배포는 npm pack이라 checkout 변환의 영향을 받지 않습니다.
- [x] **CI의 새 위험**: Windows job은 `Copy-Item build/native/win32-x64 prebuilds/win32-x64 -Recurse`를 씁니다. T2가 `prebuilds/win32-x64`를 커밋하면 대상 폴더가 이미 있어 `win32-x64/win32-x64`로 겹쳐 복사됩니다. 또 항상 방금 빌드한 레코드로 바꾸므로 커밋된 바이너리를 검사하지 못합니다. T2에서 고칩니다.
- [x] **재생성 명령**: `npm run update:baselines`. `tests/installer-parity.json`에는 재생성 명령이 없고 `scripts/check-installer-parity.mjs`가 읽기만 합니다. 검사가 실패할 때만 원인을 확인하고 고칩니다.
- [x] **`install.command`를 담은 곳**: `tests/node/fixtures/installed-layout.mjs:26`, `static-references.mjs:12`, `pinned-outputs.json:136`. 초안의 `package-root.mjs`는 구현할 때 확인합니다.
- [x] **README의 브라우저 문장**: `f8dbb957`에서 운영 문서로 옮겨져 README 두 언어에 없습니다. README는 시스템 줄만 바꿉니다(spec v20 J71).
- [x] **문서의 현재 줄**: 시스템 `README.md:18`, `README-ko.md:18`. MCP 실행 `docs/harness-operation*.md:88`. 브라우저 요구 `:263`. Access check `:447`. `services` 행 영문 `:612`, 한국어 `:608`. `service.browser-cdp` 행 영문 `:688`, 한국어 `:684`.

---

### Task 0 (T0): Windows 테스트의 임시 폴더 정리

**배경:** `version-check.test.mjs`의 `an npm that ignores SIGTERM still times out`이 Windows CI에서 두 번 실패했습니다(51303171319, 51360365337). 끝난 프로세스의 작업 폴더를 지울 때 `EBUSY`가 났습니다. Node 22의 `fs.rmSync`는 `maxRetries`가 있어도 첫 `rmdir`의 `EBUSY`를 재시도하지 않아, P3에서 넣은 재시도 설정은 효과가 없었습니다.

**Files:**
- Create: `tests/node/fixtures/remove-tree.mjs`
- Modify: `tests/node/version-check.test.mjs`, 그리고 `maxRetries`에 의존하는 `mcp-service`, `role-observe`, `local-cli`, `safe-fs-process-job`, `windows-e2e`, `role-bridge-run`의 `.test.mjs`와 `tests/node/role-fixtures.mjs`, `tests/node/fixtures/npm-sandbox.mjs`

**Parallel:**
- Batch: B1
- After: F0
- Paths: 위 파일
- Shared: 없음
- Serial reason: 없음

- [x] **Step 1**: helper의 실패하는 테스트를 씁니다. 처음 몇 번은 `EBUSY`를 내고 그 뒤 성공하는 삭제 함수를 넣어 다시 시도하는지, 제한 시간이 지나면 원래 오류를 던지는지, `EBUSY`·`ENOTEMPTY`·`EPERM` 외 오류는 바로 던지는지 확인합니다.
- [x] **Step 2**: helper를 구현하고 위 파일의 정리 코드를 바꿉니다. 재시도는 win32에서만 합니다. 정리 실패를 숨기지 않습니다.
- [x] **Step 3**: 바꾼 테스트 파일이 macOS에서 통과해야 합니다. Windows 결과는 T2 Step 3의 CI에서 확인합니다.

**수락 전 필수 검사:** 바꾼 테스트 파일 전체(macOS, Tester).

---

### Task 1 (T1): `install.cmd`와 배포 목록 (J70)

**Files:**
- Create: `install.cmd`
- Modify
  - `scripts/update-manifest.mjs`(`:47`)
  - `package.json`(`files`)
  - `lib/installer/manifest.mjs`(`:22` `FIXED`, `:62` 필수 목록)
  - `MANIFEST.sha256`(in-task 재생성)
- Fixture
  - `tests/node/fixtures/platforms/package-root.mjs`(`:30`)
  - `tests/node/fixtures/pinned-outputs.json`(`:128` sources)
  - `tests/node/fixtures/installed-layout.mjs`(`:26` entries)
  - `tests/node/fixtures/static-references.mjs`(`:12`)
- Test: `tests/node/manifest.test.mjs`, `tests/node/package.test.mjs`, `tests/node/windows-e2e.test.mjs`(CI 전용)

**Parallel:**
- Batch: B1
- After: F0, T0
- Paths: `install.cmd`, `scripts/update-manifest.mjs`, `package.json`, `lib/installer/manifest.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/platforms/package-root.mjs`, `tests/node/fixtures/pinned-outputs.json`, `tests/node/fixtures/installed-layout.mjs`, `tests/node/fixtures/static-references.mjs`, `tests/node/manifest.test.mjs`, `tests/node/package.test.mjs`, `tests/node/windows-e2e.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/installer-parity.json` (deferred)
- Serial reason: T0과 `windows-e2e.test.mjs`가 겹칩니다.

**Interfaces:**
- Consumes: P3의 `tests/node/windows-e2e.test.mjs`(임시 `USERPROFILE`, `npm pack` 설치 helper)
- Produces: payload 고정 파일 `install.cmd`. T2의 CI는 이 커밋의 최신 MANIFEST를 씁니다.

**관련 테스트와 이유:**
- `tests/node/manifest.test.mjs`: manifest 생성과 `verifyPayload` 변경을 확인합니다.
- `tests/node/package.test.mjs`: `files` 목록을 확인합니다.
- `tests/node/cli.test.mjs`: `install.command`가 바뀌지 않았는지 확인합니다.
- `tests/node/native-loader.test.mjs`(`:61-66`): manifest 드리프트 검사입니다.
- `tests/node/release-artifact.test.mjs`, `tests/node/release-artifact-process.test.mjs`: `pkg.files`로 입력을 복사합니다(`lib/release/artifact.mjs:33`).
- `tests/node/windows-e2e.test.mjs`: win32 전용이고 CI에서 실행합니다.

**고정값을 잡는 소비자 (초안 기준. 구현할 때 `scripts/related-tests.mjs`로 다시 확인):**
- `install.command`라는 이름을 담은 곳: `pinned-outputs.json:128`, `package-root.mjs:30`, `installed-layout.mjs:26`, `manifest.test.mjs:10,109-125`, `native-loader.test.mjs:62-65`, `cli.test.mjs:18`, `static-references.mjs:12`
- 해시를 담은 곳: `MANIFEST.sha256`(이 task), installed layout golden(T4)

- [x] **Step 1: 실패하는 테스트를 씁니다**
  - `tests/node/manifest.test.mjs`에 `payload manifest lists install.cmd`를 추가합니다.
    - fixture root에 `install.cmd`를 만듭니다.
    - `refresh(root)`를 실행한 뒤 `MANIFEST.sha256`에 `  install.cmd`가 있는지 단언합니다.
    - `api.verifyPayload({packageRoot: root})`가 성공하는지 단언합니다.
    - manifest에서 그 줄을 지우면 `{code: 'ARC_PAYLOAD_VALIDATION'}`으로 실패하는지 단언합니다.
  - `tests/node/package.test.mjs`에 `package files include install.cmd`를 추가합니다.
  - `tests/node/windows-e2e.test.mjs`(`skip: process.platform !== 'win32'`)에 두 케이스를 추가합니다.
    - `install.cmd matches direct arc entry`
      - 인자 `['--version']`과 `['--bad']` 각각에 대해 두 실행의 `status`, `stdout`, `stderr`가 같은지 비교합니다.
      - 비교 대상: `spawnSync(process.env.ComSpec, ['/d', '/c', 'install.cmd', ...args])`와 `spawnSync(process.execPath, ['bin/arc.mjs', ...args])`
    - `install.cmd runs from a path with spaces`
      - 소스 사본을 `arc src &copy` 디렉터리에 둡니다.
      - `--version`의 status가 0인지, 출력이 직접 실행과 같은지 확인합니다.
- [x] **Step 2: 실패를 확인합니다** (로컬 macOS)
  - Run: `node --test tests/node/manifest.test.mjs tests/node/package.test.mjs`
  - Expected: 새 케이스 2개가 FAIL. manifest는 `Invalid protected manifest file`(`lib/installer/manifest.mjs:25`) 또는 목록 누락으로, package는 `files` 누락으로 실패합니다.
- [x] **Step 3: 구현합니다**
  - `install.cmd`를 세 곳에 넣습니다. 위치는 기존 `install.command` 바로 뒤입니다.
    - `scripts/update-manifest.mjs:47` 목록
    - `package.json` `files`
    - `lib/installer/manifest.mjs:22` `FIXED`
  - `:62` 필수 목록의 `install.command` 뒤에 `install.cmd`를 넣습니다(PJ1).
  - fixture 세 곳(`package-root.mjs:30`, `pinned-outputs.json:128`, `installed-layout.mjs:26`)에도 같은 위치에 넣습니다.
  - `install.cmd`는 다음 전문으로 만듭니다.
    - LF로 저장합니다.
    - 레이블, `goto`, 지연 확장은 쓰지 않습니다. 인자에 `!`가 있어도 보존되게 하기 위해서입니다.
    - 순서는 `install.command:1-15`와 같습니다.

```bat
@echo off
setlocal
set "ARC_ROOT=%~dp0"
if exist "%ARC_ROOT%scripts\build.mjs" (
  if not exist "%ARC_ROOT%node_modules\" (
    pushd "%ARC_ROOT%"
    call npm ci --ignore-scripts 1>&2
    if errorlevel 1 (popd & exit /b 1)
    popd
  )
  node "%ARC_ROOT%scripts\build.mjs" --check >nul 2>&1
  if errorlevel 1 (
    node "%ARC_ROOT%scripts\build.mjs" 1>&2
    if errorlevel 1 exit /b 1
  )
)
node "%ARC_ROOT%bin\arc.mjs" %*
exit /b %ERRORLEVEL%
```

- [x] **Step 4: MANIFEST를 다시 만듭니다** (in-task)
  - Run: `node scripts/update-manifest.mjs` 다음에 `npm run check:manifest`
  - Expected: `Protected payload manifest verified`
- [x] **Step 5: 통과를 확인합니다** (로컬 macOS)
  - Run: `node --test tests/node/manifest.test.mjs tests/node/package.test.mjs tests/node/cli.test.mjs tests/node/native-loader.test.mjs tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs`
  - Expected: PASS. installed layout golden과 비교해서만 실패하는 케이스는 deferred로 기록하고 T4에서 확인합니다.
- [x] **Step 6: CI 확인 대상을 기록합니다**
  - `windows-e2e.test.mjs`의 새 케이스 2개는 T2 Step 3의 CI 실행(`windows-2025` job)에서 처음 실행됩니다. 최종 검증 CI에서 다시 확인합니다.
  - Tester는 로컬에서 실행할 수 없다고 보고하고 deferredChecks로 남깁니다.
- [x] **Step 7: Commit** (Orchestrator, task 수락 후)

**완료 기준:**
- `install.cmd`가 세 곳, `:62`, fixture 세 곳에 모두 있습니다.
- MANIFEST가 최신입니다.
- `install.command`의 diff가 없습니다.
- Step 5가 통과합니다.

**수락 전 필수 검사:** Step 4와 Step 5 명령, `git diff --exit-code install.command`. Tester가 새로 실행합니다.

---

### Task 2 (T2): 5개 tuple 재빌드, `prebuilds/` 갱신, 필수 tuple 목록 (J40, J70)

**Files:**
- Modify
  - `.github/workflows/native-prebuilds.yml`(Windows 복사 단계)
  - `prebuilds/index.json`
  - `prebuilds/{darwin-arm64,darwin-x64,linux-arm64-gnu,linux-x64-gnu}/arc_safe_fs.node`
  - `lib/installer/manifest.mjs`(`:65` 필수 tuple과 실행 파일)
  - `MANIFEST.sha256`(in-task 재생성)
- Create: `prebuilds/win32-x64/arc_safe_fs.node`, `prebuilds/win32-x64/arc-launcher.exe`, `prebuilds/linux-x64-gnu/arc-sandbox`, `prebuilds/linux-arm64-gnu/arc-sandbox`
- Test: `tests/node/native-loader.test.mjs`, `tests/node/manifest.test.mjs`(fixture)

**Parallel:**
- Batch: B2
- After: T1
- Paths: `prebuilds/`, `.github/workflows/native-prebuilds.yml`, `lib/installer/manifest.mjs`, `MANIFEST.sha256`, `tests/node/native-loader.test.mjs`, `tests/node/manifest.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `tests/installer-parity.json` (deferred)
- Serial reason: T1과 같은 `lib/installer/manifest.mjs`와 `MANIFEST.sha256`(in-task)을 바꿉니다. 재빌드는 최신 MANIFEST를 가진 T1 커밋을 `sourceCommit`으로 삼아야 합니다.

**Interfaces:**
- Consumes
  - P1 `scripts/build-native.mjs`: artifact마다 `build/native/index.json`(그 tuple 레코드 1개)과 `build/native/<tuple>/`를 씁니다(`scripts/build-native.mjs:31-35`).
  - P1 `resolveNativeExecutable(id)`, C12 `buildRuntimeCorePlan`(host tuple 레코드를 core `native/index.json`으로 복사)
- Produces: 5개 키를 가진 `prebuilds/index.json`(`artifacts.<tuple>`). 레코드는 C8 형식입니다.

**관련 테스트와 이유:**
- `tests/node/native-loader.test.mjs`: 레코드와 로더 검증
- `tests/node/safe-fs.test.mjs`, `tests/node/native-readdir.test.mjs`: darwin 바이너리를 바꾸므로 macOS 회귀를 확인합니다.
- `tests/node/manifest.test.mjs`, `tests/node/runtime-installed-entry.test.mjs`: 필수 목록 변경을 확인합니다.
- P1의 runtime core 테스트(`tests/node/runtime-core.test.mjs` 또는 P1이 정한 파일, spec §12.1): C12가 `prebuilds/index.json`을 읽습니다. darwin에서는 `native/`가 없어야 합니다.

**고정값을 잡는 소비자:**
- `lib/installer/manifest.mjs:65`: tuple 4개가 하드코딩되어 있습니다.
- `tests/node/manifest.test.mjs:10`의 `fixture`: tuple 4개의 더미 `.node`만 만듭니다. 필수 목록이 늘면 23건이 실패하므로 `win32-x64`와 실행 파일 3개의 더미를 추가합니다. 테스트의 단언은 바꾸지 않습니다.
- `MANIFEST.sha256`: prebuild 해시를 담습니다(이 task에서 갱신).
- `sourceCommit`, `nativeInputDigest`를 grep했을 때 테스트나 스크립트 소비자는 없었습니다. `scripts/build-native.mjs:30`만 나왔습니다.

- [x] **Step 1: 실패하는 테스트를 씁니다** (`tests/node/native-loader.test.mjs`. 저장소의 실제 `prebuilds/index.json`을 읽습니다)
  - Windows CI는 네이티브 입력이 바뀐 PR에서 `win32-x64`를 방금 빌드한 것으로 바꾸므로, 이 4개는 win32에서 skip하고 macOS·Linux job에서 확인합니다.
  - `committed prebuilds cover five tuples`: `Object.keys(artifacts).sort()`가 `['darwin-arm64','darwin-x64','linux-arm64-gnu','linux-x64-gnu','win32-x64']`인지 확인합니다.
  - `committed prebuild records share one source commit`
    - 5개 레코드의 `sourceCommit`이 한 값이고, `nativeInputDigest`도 한 값인지 확인합니다.
    - 모두 `sourceDirty === false`인지 확인합니다.
    - 각 레코드의 `tuple`이 키와 같은지 확인합니다.
  - `committed prebuild records follow C8`
    - win32: `libc === null`, `deploymentTarget === 'windows-10.0.17763'`, `executables['arc-launcher'].file === 'arc-launcher.exe'`
    - linux 두 개: `executables['arc-sandbox'].file === 'arc-sandbox'`, `libc === 'glibc 2.28'`
    - darwin 두 개: `executables` 없음
    - 모든 `.node`와 실행 파일의 sha256이 레코드와 같은지
  - `linux executables keep the executable bit`: `fs.statSync('prebuilds/linux-*-gnu/arc-sandbox').mode & 0o111`이 0이 아닌지 확인합니다.
- [x] **Step 2: 실패를 확인합니다** (로컬 macOS)
  - Run: `node --test tests/node/native-loader.test.mjs`
  - Expected: 새 케이스 FAIL. 키가 4개이고 `win32-x64`가 없습니다.
- [x] **Step 3: 원격 빌드** (Orchestrator)
  - T1 커밋 자체를 임시 브랜치 `ci/windows-p5-prebuilds`로 push하고 그 ref로 workflow를 실행합니다. 합성 커밋을 쓰지 않으므로 `sourceCommit`은 feature 브랜치에 있는 커밋입니다. 끝나면 임시 브랜치를 지웁니다.
  - 빌드 직전에 확인합니다.
    - 작업 트리가 clean인지(`git status --porcelain --untracked-files=no`가 빈 값이어야 `sourceDirty: false`가 됩니다)
    - HEAD가 T1 커밋인지
    - Step 1~2의 테스트 초안이 작업 트리에 있으면 push 전에 처리 방법을 Orchestrator가 정합니다. 자동 stash는 금지입니다. 대안은 Step 1~2를 Step 4 뒤로 미루는 것입니다.
  - 실행: `gh workflow run native-prebuilds.yml --ref ci/windows-p5-prebuilds`
    - 5개 job(macos 2, linux 2, windows 1)이 모두 success여야 합니다. Windows job에는 T1의 `windows-e2e` 케이스가 들어 있습니다.
    - 실패가 있으면 원인을 먼저 확인합니다. 실행기 부족으로 취소된 job만 같은 run에서 다시 실행합니다. `sourceCommit`이 같으므로 J40을 지킵니다.
  - 내려받기: `gh run download <run-id> -n native-<tuple> -D <scratchpad>/p5-artifacts/<tuple>`. tuple마다 새 빈 디렉터리를 씁니다.
- [x] **Step 4: provenance를 검사합니다** (읽기 전용)
  - 5개 레코드의 `sourceCommit`이 push한 HEAD와 같아야 합니다.
  - `nativeInputDigest`가 5개 모두 같아야 합니다.
  - `sourceDirty === false`여야 합니다.
  - linux 레코드의 `buildImage`가 null이 아니어야 합니다.
  - 각 파일의 sha256이 레코드와 같아야 합니다.
  - 하나라도 다르면 hold하고 보고합니다.
- [x] **Step 5: 구현합니다** (Implementer)
  - 각 artifact의 `<tuple>/` 아래 바이너리와 실행 파일을 `prebuilds/<tuple>/`로 복사합니다. `provenance.json`은 복사하지 않습니다(PJ3).
  - `prebuilds/linux-{x64,arm64}-gnu/arc-sandbox`의 mode를 `0o755`로 설정합니다.
  - `prebuilds/index.json`은 artifact별 `index.json`의 레코드 5개를 모아 다시 씁니다.
    - 키 순서: 기존 4개 순서를 유지하고 `win32-x64`를 마지막에 둡니다.
    - 형식: `JSON.stringify(index, null, 2) + '\n'`
  - `lib/installer/manifest.mjs:65`의 tuple 목록에 `win32-x64`를 추가합니다(J70).
  - 같은 위치에 실행 파일 필수 항목 세 개를 추가합니다(J70): `prebuilds/win32-x64/arc-launcher.exe`, `prebuilds/linux-x64-gnu/arc-sandbox`, `prebuilds/linux-arm64-gnu/arc-sandbox`
  - MANIFEST를 다시 만듭니다: `node scripts/update-manifest.mjs`
  - `native-prebuilds.yml`의 Windows 단계 `Add the local build to the test artifact index`를 고칩니다. 커밋된 `win32-x64` 레코드의 `nativeInputDigest`가 방금 빌드한 것과 같으면 커밋된 파일을 그대로 검사하고, 다르면 기존 폴더를 지운 뒤 방금 빌드한 것으로 바꿉니다. 폴더가 겹쳐 복사되면 안 됩니다.
- [x] **Step 6: 통과를 확인합니다** (로컬 macOS)
  - Run: `npm run check:manifest`
  - Run: `node --test tests/node/native-loader.test.mjs tests/node/safe-fs.test.mjs tests/node/native-readdir.test.mjs tests/node/manifest.test.mjs tests/node/runtime-installed-entry.test.mjs` 그리고 P1 runtime core 테스트 파일
  - Expected: PASS. darwin-arm64(이 Mac)에서는 새 `.node`가 로드됩니다.
- [x] **Step 7: Commit** (Orchestrator, task 수락 후)
  - 커밋 전에 `git ls-files -s prebuilds/linux-x64-gnu/arc-sandbox prebuilds/linux-arm64-gnu/arc-sandbox`가 `100755`인지 확인합니다.

**완료 기준:**
- `prebuilds/`에 5개 tuple의 파일이 있습니다.
- `index.json`이 C8을 따르고, 하나의 `sourceCommit`을 가집니다.
- 실행 비트가 보존되어 있습니다.
- 필수 목록에 `win32-x64`와 실행 파일이 있습니다.
- MANIFEST가 최신입니다.
- Step 6이 통과합니다.

**수락 전 필수 검사:** Step 4 결과 기록, Step 6, Step 7 모드 확인. Tester가 새로 실행합니다. 커밋된 바이너리를 Windows·Linux에서 실제로 로드하는 확인은 최종 검증 CI(`windows-e2e`, npm pack 설치)에서 합니다.

---

### Task 3 (T3): 문서 4개 (J44, J71, 완료 기준 9)

**Files:**
- Modify
  - `README.md`(`:18`)
  - `README-ko.md`(`:18`)
  - `docs/harness-operation.md`(`:88`, `:263`, `:447`, `:612`, `:688`)
  - `docs/harness-operation-ko.md`(같은 줄)

**Parallel:**
- Batch: B1
- After: F0
- Paths: `README.md`, `README-ko.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- Shared: `tests/node/fixtures/installed-layout-golden.json` (deferred. `installed-layout.mjs:26` entries에 `README.md`가 있습니다)
- Serial reason: 없음

**Interfaces:**
- Consumes
  - §9.1 문구: "Chrome connection is not available on Windows yet: no isolation equivalent to macOS was verified (home-read blocking)."
  - §15 문구: "Delegating this role to <platform> on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone."
  - P4 §9.5 조건 문구(`src/runtime/tool-access.mts:228`)
- Produces: 없음

**관련 테스트와 이유:**
- 문서 내용을 잡는 테스트는 없습니다. `tests/node/fixtures`에서 `docs/harness-operation*`, `README*` 문자열 pin을 grep한 결과가 0건이었습니다.
- `README.md`는 installed layout에 들어가므로 T4의 `check:baselines`로 확인합니다.

- [x] **Step 1: 시스템 줄을 바꿉니다**
  - `README.md:18` → `| Systems | macOS 13+ or Linux with glibc 2.28+, on arm64 or x64; Windows 10 1809+ / 11 (x64) |`
  - `README-ko.md:18` → `| 시스템 | macOS 13+ 또는 glibc 2.28+ Linux, arm64 또는 x64; Windows 10 1809+ / 11 (x64) |`
- [x] **Step 2: 브라우저 요구 문장을 바꿉니다** (Linux `browser-cdp`는 bridge 경로만 해당, 완료 기준 6·J69)
  - `docs/harness-operation.md:263`의 첫 문장을 다음으로 바꿉니다: `Browser checks through a bridge dispatch require macOS or Linux, Google Chrome, and a granted \`browser-cdp\` service; on Windows they are held (\`isolation_unavailable\`).`
  - `docs/harness-operation-ko.md:263`의 첫 문장을 다음으로 바꿉니다: `bridge 디스패치로 브라우저를 확인하려면 macOS 또는 Linux, Google Chrome, 그리고 부여된 \`browser-cdp\` 서비스가 필요합니다. Windows에서는 보류됩니다(\`isolation_unavailable\`).`
- [x] **Step 3: Windows MCP 자동 실행, 개발자 모드, D14 안내를 넣습니다** (`docs/harness-operation*.md:88` 표와 그 아래)
  - MCP 자동 실행(영문): `On Windows, the ARC MCP server starts at sign-in from the current user's HKCU Run entry without a console window, restarts 2 seconds after an abnormal exit, and can be turned on or off from \`arc\` Status. No administrator rights are needed.` 한국어판은 같은 내용으로 씁니다.
  - 개발자 모드(§5.2): `A change that needs a file or directory symlink on Windows is held as \`symlink_privilege_required\` while Developer Mode is off; turn on Developer Mode or remove the link. Regular ARC installs contain no links.`
  - D14(§15): §15 안내 문구를 인용합니다. hold되는 구성은 §15 표와 같이 한 줄로 적습니다. Codex·Grok은 전 역할, Claude·Gemini는 Implementer와 Tester입니다.
- [x] **Step 4: `browser-cdp` 절에 Linux 조건을 넣습니다** (영문 `:447`, `:612`, `:688`, 한국어 `:447`, `:608`, `:684`)
  - Access check 문단: `browser-cdp`는 macOS와 Linux에서 요청할 수 있고 Windows에서는 hold된다는 한 구절을 추가합니다.
  - `services` 행: 표 값은 그대로 둡니다. 표 아래 주석에 플랫폼 조건을 적습니다.
    - macOS
    - Linux: Google Chrome `/opt/google/chrome`, Landlock ABI 3 이상과 seccomp, bridge 경로
    - Windows: hold
  - `service.browser-cdp` 행: 기존 macOS 문구를 유지하고 `src/runtime/tool-access.mts:228`의 Linux 조건을 문서의 말투로 덧붙입니다. 사유 코드 `landlock_unavailable`, `seccomp_unavailable`, `isolation_unavailable`을 함께 적습니다.
  - Ubuntu 안내: Ubuntu 24.04의 기본 설정(`kernel.apparmor_restrict_unprivileged_userns=1`)에서는 Claude sandbox 명령이 실행되지 않았다는 사실과, ARC가 이 설정을 바꾸지 않는다는 점을 한 줄로 적습니다(spec D6).
- [x] **Step 5: 확인합니다** (로컬)
  - `git diff --check -- README.md README-ko.md docs/harness-operation.md docs/harness-operation-ko.md` → 출력 없음
  - `grep -c 'Windows 10 1809+ / 11 (x64)' README.md README-ko.md` → 파일마다 1
  - `grep -n 'macOS or Linux' docs/harness-operation.md` → 1줄 이상
  - `grep -n 'macOS 또는 Linux' docs/harness-operation-ko.md` → 1줄 이상
- [x] **Step 6: Commit** (Orchestrator, task 수락 후)

**완료 기준:** spec §10의 문서 항목이 두 언어 모두에 반영되어 있습니다(J71 포함). Step 5가 통과합니다.

**수락 전 필수 검사:** Step 5. Tester가 새로 실행하고 spec §10 문서 항목과 대조합니다.

---

### Task 4 (T4): 최종 재생성과 검사 (J72, §17.3)

**Files:**
- Modify (재생성. diff가 없으면 변경 없음으로 기록)
  - `MANIFEST.sha256`
  - 기준값 파일(`tests/node/fixtures/installed-layout-golden.json`, 렌더링 기준값)
  - `tests/installer-parity.json`
  - `lib/runtime/*.mjs`, `shared/skill/runtime/*`
- Modify (직접 수정): `docs/images/mcp-lifecycle.svg`

**Parallel:**
- Batch: B3
- After: T1, T2, T3
- Paths: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, 렌더링 기준값, `tests/installer-parity.json`, `lib/runtime/`, `shared/skill/runtime/`, `docs/images/mcp-lifecycle.svg`
- Shared: none
- Serial reason: T1~T3이 deferred 생성물(golden, parity)에 영향을 줍니다. 모두 끝난 뒤 한 번만 다시 만듭니다.

**Interfaces:**
- Consumes: T1의 배포 목록, T2의 prebuild, T3의 `README.md`
- Produces: 최종 manifest와 기준값

**관련 테스트와 이유:** Deferred Artifacts 표의 Check 명령, 그리고 T1·T2에서 deferred로 남긴 케이스입니다.

- [x] **Step 0: MCP 설명 그림에 Windows를 넣습니다** (`docs/images/mcp-lifecycle.svg`)
  - `:3` desc의 `with launchd on macOS or systemd on Linux`를 `with launchd on macOS, systemd on Linux, or a sign-in startup entry on Windows`로 바꿉니다(T3 운영 문서와 같은 표현).
  - `:30`의 `launchd or systemd`를 세 OS에 모두 맞고 상자 폭(224)에 들어가는 `Starts at sign-in`으로 바꿉니다.
  - 다른 부분은 바꾸지 않고, 렌더링해서 글자가 상자를 넘지 않는지 확인합니다.
- [x] **Step 1: 재생성합니다** (순서 고정)
  1. `node scripts/build.mjs`
  2. `node scripts/update-runtime-assets.mjs`
  3. `node scripts/update-manifest.mjs`
  4. `npm run update:baselines`
  - `lib/runtime/`, `shared/skill/runtime/`, `MANIFEST.sha256`에 diff가 없으면 "변경 없음(P1~P4, T1·T2에서 갱신됨)"으로 기록합니다.
  - diff가 있으면 Orchestrator에게 원인을 보고합니다. 다른 plan이 재생성을 빠뜨렸을 수 있습니다.
- [x] **Step 2: 확인합니다** (로컬 macOS)
  - Run
    - `node scripts/build.mjs --check`
    - `node scripts/update-runtime-assets.mjs --check`
    - `npm run check:manifest`
    - `npm run check:baselines`
    - `npm run check:role-policy`
    - `node scripts/check-installer-parity.mjs`
  - Expected: 모두 exit 0
  - Run: T1 Step 5와 T2 Step 6의 테스트 명령
  - Expected: 전부 PASS
  - `git diff --stat`에서 Paths 밖의 변경이 없어야 합니다.
- [x] **Step 3: Commit** (Orchestrator, task 수락 후. diff가 없으면 커밋하지 않고 변경 없음으로 수락)

**완료 기준:** Step 2의 검사가 모두 exit 0이고 테스트가 모두 PASS입니다.

**수락 전 필수 검사:** Step 2 전체. Tester가 새로 실행합니다.

---

### Task 5 (T5): Windows에서 도는 테스트의 정리 코드 전체 교체

**이유:** T2의 CI(run 51382182052)에서 `tests/node/npm-context.test.mjs:189`가 끝난 뒤 `node.exe`를 지우다 `EBUSY`로 실패했습니다. T0은 `maxRetries`를 쓰던 곳만 바꿨습니다. 같은 형태의 정리 코드가 Windows에서 도는 테스트에 약 70곳 더 있어, 어디서든 같은 실패가 날 수 있습니다.

**Files:**
- Modify: `native-prebuilds.yml`의 Windows job이 실행하는 테스트 파일과, 그 테스트가 쓰는 fixture 3개(`tests/node/fixtures/`의 `temp-git-repo.mjs`, `install-mode.mjs`, `static-references.mjs`). 테스트가 끝날 때(`t.after`, `after`, `finally`) 임시 폴더를 재귀로 지우는 코드만 바꿉니다.

**Parallel:**
- Batch: B3
- After: T0, T2
- Paths: 위 파일
- Shared: none

- [x] **Step 1**: 정리 코드를 `removeTree`로 바꿉니다. 훅이 promise를 기다리게 합니다. 정리 순서, 권한 복구, 프로세스 종료, 오류를 무시하던 처리(`.catch`)는 그대로 둡니다. 테스트 본문에서 상태를 만들기 위해 지우는 코드와 단언은 바꾸지 않습니다.
- [x] **Step 2**: 바꾼 파일이 macOS에서 통과해야 합니다. 남은 재귀 삭제는 본문에서 쓰는 것뿐이어야 합니다.
- [x] **Step 3**: 최종 CI의 Windows job에서 확인합니다(run 51390522782, 실패 0).

**수락 전 필수 검사:** 바꾼 테스트 파일 전체(로컬 macOS). 남은 재귀 삭제 목록을 대조합니다.

---

### Task 6 (T6): 최종 Reviewer 지적 수정

**이유:** 최종 Reviewer가 결함 4건을 찾았습니다.

1. (Important) `core.autocrlf=true`인 Windows에서 clone하면 텍스트 파일이 CRLF로 바뀌어 `verifyPayload`의 해시가 맞지 않고, 문서대로 `.\install.cmd`를 실행해도 설치가 막힙니다. CI는 변환을 꺼 두어 이 문제를 가립니다. F0의 "영향을 받지 않습니다"는 npm 설치에만 맞습니다.
2. `if errorlevel 1`은 음수 종료 코드(비정상 종료)를 성공으로 봅니다.
3. `cmd.exe`는 현재 폴더의 `node`를 PATH보다 먼저 실행합니다. spec J83이 `git`에 대해 막은 위험과 같습니다.
4. Windows CI가 커밋된 바이너리를 로컬 빌드로 바꿔도 눈에 띄는 표시가 없습니다.

**Files:**
- Create: `.gitattributes`
- Modify: `install.cmd`, `.github/workflows/native-prebuilds.yml`, `MANIFEST.sha256`(생성물)
- Test: `tests/node/windows-e2e.test.mjs`, `tests/node/package.test.mjs`

**Parallel:**
- Batch: B4
- After: T1, T2, T5
- Paths: 위 파일
- Shared: `MANIFEST.sha256`(T1, T2)

- [x] **Step 1: 줄바꿈** `.gitattributes`에 `* -text`를 넣어 모든 파일을 커밋된 바이트 그대로 받게 합니다. 이미 CRLF로 커밋된 파일 3개도 그대로입니다. `package.test.mjs`에 이 규칙이 있는지 보는 테스트를 추가합니다. 배포 목록에는 넣지 않습니다.
- [x] **Step 2: CI가 실제로 검사하게 합니다.** Windows job은 checkout 전에 `core.autocrlf true`(Git for Windows의 흔한 설정)로 두고, checkout 뒤에 `false`로 되돌립니다(테스트가 만드는 임시 저장소는 지금처럼 변환하지 않음). `MANIFEST`를 다시 만들기 전에 `node scripts/update-manifest.mjs --check`를 실행합니다. 줄바꿈이 바뀌었으면 여기서 실패합니다.
- [x] **Step 3: `install.cmd`** 전문은 다음과 같습니다. T1의 전문을 대신합니다.

```bat
@echo off
setlocal DisableDelayedExpansion
set "ARC_ROOT=%~dp0"
rem cmd.exe runs a node in the current folder before the one on PATH, so take node.exe from PATH only.
set "ARC_NODE="
for %%I in (node.exe) do set "ARC_NODE=%%~$PATH:I"
if not defined ARC_NODE echo node.exe was not found on PATH. 1>&2
if not defined ARC_NODE exit /b 1
rem cmd.exe can lose the code of an exit inside a block, so a failure is noted there and the exit is outside.
set "ARC_FAILED="
if exist "%ARC_ROOT%scripts\build.mjs" if not exist "%ARC_ROOT%node_modules\" (
  pushd "%ARC_ROOT%"
  call npm ci --ignore-scripts 1>&2 || set "ARC_FAILED=1"
  popd
)
if not defined ARC_FAILED if exist "%ARC_ROOT%scripts\build.mjs" (
  "%ARC_NODE%" "%ARC_ROOT%scripts\build.mjs" --check >nul 2>&1 || (
    "%ARC_NODE%" "%ARC_ROOT%scripts\build.mjs" 1>&2 || set "ARC_FAILED=1"
  )
)
if defined ARC_FAILED exit /b 1
"%ARC_NODE%" "%ARC_ROOT%bin\arc.mjs" %*
exit /b %ERRORLEVEL%
```

`||`는 0이 아닌 모든 종료 코드에 반응합니다. `npm`은 `pushd` 뒤에 실행되므로 현재 폴더가 ARC 폴더입니다.

- [x] **Step 4: Windows 테스트** `windows-e2e.test.mjs`에 추가합니다.
  - 빌드 stub이 음수 코드로 끝나면 `install.cmd`가 1로 끝나고 ARC를 시작하지 않습니다. `--check`가 음수로 끝나면 다시 빌드합니다.
  - `node_modules`가 없고 PATH의 stub `npm.cmd`가 실패하면 1로 끝나고 빌드와 ARC를 시작하지 않습니다.
  - 다른 폴더에서 실행할 때 그 폴더의 `node.cmd`와 `node.exe`를 실행하지 않습니다.
  - PATH에 `node.exe`가 없으면 안내를 stderr에 쓰고 1로 끝납니다.
- [x] **Step 5: CI 표시** 로컬 빌드로 바꿀 때 `::warning::`을 남깁니다. `pull_request.paths`에 `.gitattributes`, `install.cmd`, `tests/node/windows-e2e.test.mjs`를 추가합니다.
- [x] **Step 6: 재생성과 검사** `node scripts/update-manifest.mjs`, `npm run check:manifest`, `npm run check:baselines`, 아래 테스트.

**수락 전 필수 검사:** `tests/node/package.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/windows-e2e.test.mjs`(로컬은 skip), Windows CI.

**남기는 것:** 커밋된 바이너리가 현재 입력과 다르면 배포를 막는 검사는 넣지 않습니다. `nativeInputDigest`에 버전이 든 `package-lock.json`이 들어가 버전을 올릴 때마다 다시 빌드해야 하므로, 배포 절차를 정하는 결정이 필요합니다. 완료 보고에 적습니다.

---

## 최종 검증

T4, T5, T6이 수락된 뒤 새 `mode: final` Tester가 HEAD에서 검사합니다.

**전체 회귀:** 배정하기 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻습니다. 기록된 사용자 결정은 아직 없고, spec §12.1도 정하지 않았습니다.

**관련 테스트 (출처):**
- T1: `tests/node/manifest.test.mjs`, `tests/node/package.test.mjs`, `tests/node/cli.test.mjs`, `tests/node/native-loader.test.mjs`, `tests/node/release-artifact.test.mjs`, `tests/node/release-artifact-process.test.mjs`, `tests/node/windows-e2e.test.mjs`(CI)
- T2: `tests/node/native-loader.test.mjs`, `tests/node/safe-fs.test.mjs`, `tests/node/native-readdir.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/runtime-installed-entry.test.mjs`, P1 runtime core 테스트
- 완료 기준 8(macOS 불변): spec §12.1 테스트 목록 전체를 darwin에서 실행합니다(로컬 macOS).

**검사 스크립트:**
- `node scripts/build.mjs --check`
- `node scripts/update-runtime-assets.mjs --check`
- `npm run check:manifest`
- `npm run check:baselines`
- `npm run check:role-policy`
- `node scripts/check-installer-parity.mjs`
- `scripts/verify-release.mjs`는 출시 산출물 폴더를 인자로 받으므로 여기서는 쓰지 않고 release-artifact 테스트 2개로 대신합니다.

**CI 확인 (임시 `ci/` 브랜치):**
- `windows-2025` job: §12.1 목록. 다음이 포함됩니다.
  - `windows-e2e`의 T1 케이스 2개
  - npm pack 설치 뒤 커밋된 `prebuilds/win32-x64` 로드와 `verifyPayload` 통과
- `ubuntu-24.04`, `ubuntu-24.04-arm` job: `arc-sandbox` 자체 검사와 관련 테스트
- macos job 2개

**잠정 trigger 판단과 대체 검사:**
- (1) 공유 모듈: 해당합니다. `lib/installer/manifest.mjs`(`verifyPayload`)는 installer, update, runtime core, MCP 서버 복사에서 씁니다. 대체 후보는 `tests/node/gemini-install.test.mjs`, `tests/node/grok-install.test.mjs`, `tests/node/preset.test.mjs`, `tests/node/runtime-installed-entry.test.mjs`, `tests/node/mcp-management.test.mjs`입니다.
- (2) 외부 변경 통합: 해당합니다(CI artifact). T2 Step 4의 provenance 검사와 T2 테스트로 대체합니다.
- (3) 빌드 설정과 배포 목록: 해당합니다(`package.json` `files`, `prebuilds/`). release-artifact 테스트 2개와 CI npm pack 설치로 대체합니다.
- (4) 공개 인터페이스 제거나 변경: 없습니다.

**task 사이에 겹치는 파일:** `lib/installer/manifest.mjs`와 `MANIFEST.sha256`(T1, T2). T4가 최종 확인합니다.

**최종 동작 확인:**
- CI `windows-e2e`에서 `install.cmd`를 실행하고 npm pack 결과로 설치합니다.
- 실제 PC 확인 목록에 두 가지를 더합니다: 로그아웃한 뒤 로그인하면 MCP 서버가 자동으로 시작하는지, 관리자 터미널에서 켠 서버를 일반 터미널에서 끌 수 있는지.
- spec §12.3의 실제 PC 항목은 출시 전 사용자 확인 대상이고, 이 plan의 수락 조건이 아닙니다.
- publish는 범위 밖입니다.

**최종 Reviewer:** 보안 경계를 담은 바이너리와 배포 목록을 바꾸므로 고위험입니다. final-mode Tester가 끝난 뒤 독립 Reviewer 1명이 변경 전체를 한 번 검토합니다. 범위는 Orchestrator가 정하고, 초안은 P4 완료 커밋..HEAD로 잡았습니다. 중점은 다음과 같습니다.
- provenance 일관성(J40)
- `install.cmd`의 인용과 종료 코드
- 배포 목록, `FIXED`, 필수 목록, fixture가 서로 맞는지(J70)
- 문서 문구가 §9.1·§15·P4 문구, 완료 기준 6(bridge 경로)과 맞는지

## 수락 기준 연결

| spec 기준 | 증거 |
|---|---|
| 완료 기준 1(win32 prebuild) | T2 테스트, CI windows job |
| 완료 기준 8(macOS 불변) | T2 Step 6, 최종 darwin §12.1 |
| 완료 기준 9(문서) | T3 Step 5, Reviewer 대조 |
| J40 | T2 Step 4, `committed prebuild records share one source commit` |
| J70 | T1 Step 3, T2 Step 5, F0 |
| J71 | T3 Step 2 |
| J72·§17.3 | T4 |
| §10 배포 | T1 테스트, `check:manifest` |

## 저자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | `install.cmd`를 `:62` 필수 목록에도 넣음 | `install.command`와 같은 방식입니다. J70의 목록 추가 규칙 안에서 산출물이 바뀌지 않습니다 |
| PJ2 | `install.cmd`는 빌드 출력을 임시 파일에 모으지 않고 stderr로 보내며, 빌드가 실패하면 종료 코드 1 | 지연 확장이나 레이블이 없어야 인자의 `!`가 보존되고 LF에서도 안전합니다. 순서는 `install.command`와 같습니다(§3) |
| PJ3 | `provenance.json`은 커밋하지 않고 `index.json`에 레코드를 모음 | 현재 `prebuilds/` 구성을 따릅니다 |
| PJ4 | 개발자 모드와 D14 안내는 `docs/harness-operation*.md:88` 표와 그 아래에 넣음 | spec이 위치를 정하지 않았습니다. Windows 설치·실행 안내가 모이는 곳입니다 |
| PJ5 | `install.cmd`는 `windows-e2e.test.mjs`에서 검증 | §12.1의 Windows 테스트 선택 규칙상 `cli.test.mjs`는 Windows에서 실행되지 않습니다 |
| PJ7 | `MANIFEST.sha256`을 T1·T2에서 in-task로 갱신 | T2 CI의 Windows job `windows-e2e`가 그 커밋의 `verifyPayload`를 거칩니다. 생성물 분류 규칙상 in-task입니다. §17.3의 green 유지와 같은 취지입니다 |

## Open Decisions

없음.

## 원본 초안에서 바꾼 점 (v2, 2026-12-23)

| 변경 | 이유 |
|---|---|
| F0을 완료한 확인 결과로 바꾸고 줄 번호를 갱신 | P1~P4가 끝나 전제가 확정됨 |
| T0 추가 | P3의 Windows CI에서 원인이 확인된 테스트 정리 실패를 고침 |
| 빌드에 임시 `ci/` 브랜치 사용 | 이미 위임된 범위이고 feature 브랜치를 push하지 않아도 됨 |
| T2에서 Windows CI의 복사 단계 수정 | 커밋된 바이너리가 생기면 폴더가 겹치고, 커밋된 파일이 검사되지 않음 |
| Ubuntu 안내와 실제 PC 확인 2개 추가 | P3·P4에서 넘어온 항목 |
| README에 브라우저 문장을 넣지 않음 | README가 정리되어 원문이 운영 문서에만 있음(spec v20 J71) |

## v3에서 바꾼 점 (2026-12-24)

| 변경 | 이유 |
|---|---|
| T2 범위에 `tests/node/manifest.test.mjs` 추가 | 필수 목록이 늘어 fixture에 새 필수 파일의 더미가 필요함 |
| T2 Step 1의 4개를 win32에서 skip | 네이티브 코드를 바꾸는 PR의 Windows CI에서 잘못 실패하지 않게 함 |
| T4에 MCP 설명 그림 추가 | T3에서 그림에 Windows가 빠진 것을 확인함 |

## v4에서 바꾼 점 (2026-12-24)

| 변경 | 이유 |
|---|---|
| T5 추가 | T2의 Windows CI에서 T0과 같은 정리 실패가 다른 파일에서도 확인됨 |

## v5에서 바꾼 점 (2026-12-24)

| 변경 | 이유 |
|---|---|
| T5 파일에 `install-mode.mjs`, `static-references.mjs` 추가 | `mcp-lifecycle`, `mcp-management`, `platform-registry`가 Windows에서 이 fixture의 정리 코드를 실행함 |

## v6에서 바꾼 점 (2026-12-24)

| 변경 | 이유 |
|---|---|
| T6 추가 | 최종 Reviewer 지적 4건(줄바꿈, 음수 종료 코드, 현재 폴더의 `node`, CI 표시) |

## v7에서 바꾼 점 (2026-12-24)

| 변경 | 이유 |
|---|---|
| T6 `install.cmd`가 실패를 변수에 적고 블록 밖에서 종료 | Windows CI(run 51402772128)에서 `npm`이 실패했을 때 멈추기는 했지만 종료 코드가 0이었음. 같은 형태의 `node` 확인도 함께 바꾸고 테스트를 추가 |
