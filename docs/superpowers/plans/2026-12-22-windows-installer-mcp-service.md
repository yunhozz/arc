# Windows 설치기와 MCP 서비스 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. ARC에서는 이 문구보다 ARC 역할·커밋·Tester 규칙이 우선합니다.

**Goal:** Windows에서 설치 트랜잭션, ARC MCP 폴더 보호와 자동 실행, CLI 등록, agent-browser, ARC 업데이트용 npm 해석이 macOS와 같은 수준으로 동작하게 하고 Windows E2E로 확인합니다.

**Architecture:** win32 분기만 추가하고 POSIX 경로는 그대로 둡니다. 본인 전용 권한은 `lib/safe-fs/private-dir.mjs` 한 곳에 모읍니다. MCP 서비스는 HKCU Run, 해시 파일명 런처 사본, node 감시 프로그램으로 구성하고, 생존 여부는 Job 이름으로 판정합니다.

**Tech Stack:** Node.js 22 ESM, `node --test`, TypeScript(`src/mcp/*.mts`→`lib/mcp/*.mjs`), C(N-API, Win32), GitHub Actions `windows-2025`

**Spec:** `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` v19. 범위는 §17.1 P3 행, 산출물 규칙은 §17.3입니다.

**대상:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/windows-install-support`, 시작 HEAD `f41734c474290afb0d2b3de7c3d44164da7c1896`(P4 완료, 작업 트리 clean).

## 착수 확인 결과 (2026-12-23)

원본 plan의 G1–G6은 코드 대조와 CI 측정(51260160857, 51261891547, 51262303941)으로 모두 확정했습니다. 다시 측정하지 않습니다.

| 항목 | 결과 | 반영 |
|---|---|---|
| `copySecurity` | 상속 권한이 있는 파일에서 digest가 달라지고 쓰기 ACE가 추가됨. `SetKernelObjectSecurity`로 바꾸면 모든 경우 일치 | T1, J87 |
| `isPrivate` | SDDL에 `LA` 같은 별칭이 나와 JS 재구성으로는 일치하지 않음 | T1, J88 |
| `Handle.chmod` | 파일 READONLY는 `fchmod`로 됨. 폴더는 `EPERM` | T1 |
| 같은 이름의 재시작 | Job 핸들이 열려 있으면 `0xA4C0`(42176) | T1 `jobClose`, J89 |
| Job 구성원 | 런처는 Job 밖이고, 감시 프로그램과 서버가 안에 있음 | T4 |
| 서버 폴더 교체 | addon을 로드한 서버가 실행 중이어도 성공. 서버의 작업 폴더가 그 안이면 `EBUSY` | T3, T4 |
| Run 값 왕복 | 공백, 한글, `%`, `'`가 그대로 보존됨. 없는 값의 `reg query`는 exit 1 | T4 |
| npm | `Path` 키만 있고 `npm.cmd`는 링크가 아니어서 `npmExecutable`이 실패. `node_modules\npm\bin\npm-cli.js`는 존재 | T5, J92 |
| `src/mcp`에서 `lib/safe-fs` import | `.d.mts` 선언을 추가하면 빌드됨 | T3 |
| 링크 종류 | `lstat`이 `linkKind`와 `aclDigest`를 이미 반환 | T2 |
| 네이티브 오류 | `error.code`만 있음: 공유 위반 `EBUSY`, 특권·owner 거부 `EPERM`, 접근 거부 `EACCES` | T2 |
| `runCommand` 해석 실패 | `error.reasonCode`(`cli_not_found`만 `code: 'ENOENT'`도 있음) | T5 |
| 설치 테스트 26개(`P3_INSTALL`) | `chmod`와 `finishDirectory`만 임시로 고쳐도 대부분 통과. 남은 실패는 T2·T3에서 처리 | T2, T3 |
| Windows CI 간헐 실패 | 같은 job을 6회 반복해 929개 모두 통과, 재현 안 됨. 종료 기록에 다른 프로세스를 끝낸 흔적 없음. 원인 미확정 | T6 진단 정보 |

## Global Constraints

- macOS·Linux 동작과 기존 테스트 기대값을 바꾸지 않습니다(완료 기준 8). win32 동작은 `platform === 'win32'` 분기 안에만 둡니다.
- ARC는 관리자 명령을 실행하지 않습니다(D6). `cmd.exe` 래핑(J30)과 작업 스케줄러(J26)를 쓰지 않습니다.
- 레지스트리 실행 파일은 `<SystemRoot>\System32\reg.exe` 절대 경로와 고정 argv입니다. 키는 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, 값 이름은 `ARC MCP`입니다. 테스트는 실제 Run 키 대신 테스트 키를 쓰고, E2E만 실제 키를 쓰며 끝나면 지웁니다.
- Run 값은 `"<launcher>"`뿐이고 259자를 넘지 않습니다. 인자 `--job <jobName> --no-window -- "<nodePath>" "<supervisor>" "<service.json>"`은 같은 폴더의 `launcher.args`(UTF-16LE, BOM 없음)에 씁니다(J93).
- `unitPath`는 `%USERPROFILE%\.arc\mcp\service\service.json`, 런처 사본은 `arc-launcher-<sha256 앞 12자>.exe`, Job 이름은 `createJobName()`이 만드는 `Local\arc-job-mcp-<16 hex>`입니다.
- 감시 프로그램은 서버가 0이 아닌 코드나 신호로 끝나면 2초 뒤 다시 실행하고, 0이면 함께 끝납니다.
- 서버 주소, `waitForHealth`, `write`→`restart`/`start` 순서는 바꾸지 않습니다.
- win32 env 추가 키는 `SystemRoot`, `SystemDrive`, `windir`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `PATHEXT`, `ComSpec`, `TEMP`, `TMP`, `ProgramFiles`, `ProgramFiles(x86)`, `ProgramData`입니다.
- 오류 코드는 spec §11 그대로 씁니다. 공유 위반은 재시도하지 않고 롤백합니다(J20).
- `src/runtime`은 T6의 Step 2b(J94)에서만 바꿉니다. runtime 모듈 수는 그대로이고, runtimeHash pin은 T6에서 한 번 갱신합니다.
- 패키지 파일을 바꾸는 task는 `lib/mcp/*` 생성물, `MANIFEST.sha256`, 필요하면 `tests/node/fixtures/installed-layout-golden.json`을 task 안에서 다시 만듭니다(J72). 새 파일을 추가하면 `tests/node/fixtures/platforms/package-root.mjs`, `pinned-outputs.json`, `runtime-versions.test.mjs`의 영향도 확인합니다.
- `prebuilds/`는 바꾸지 않습니다. 재빌드는 P5입니다.
- 기존 테스트가 POSIX 형식 경로(`home + '/skills'`, `new URL().pathname`)를 써서 Windows에서 실패하면 테스트를 `path.join`·`fileURLToPath`로 고칩니다. 단정을 약하게 만들지 않습니다. POSIX에서만 의미가 있는 경우만 사유를 적어 skip하고, 같은 의도의 win32 케이스를 둡니다.
- Git 작업은 Orchestrator만 합니다. Windows 확인은 임시 `ci/` 브랜치에서 합니다.

## Review Focus

1. **권한 확대**: `copySecurity` 뒤 원본에 없던 ACE가 생기지 않아야 합니다. 상속, 명시 ACE, 본인 전용 세 경우를 T1·T2에서 확인합니다.
2. **사용자 이름에 공백, 한글, `%`, `'`가 있는 경로**: Run 값의 왕복 결과가 같아야 합니다(T4).
3. **설치 프로세스가 Job 안에서 실행될 때**(CI, 터미널): 띄운 런처가 `arc` 종료 뒤에도 살아 있어야 합니다(T6).
4. **서버가 곧바로 반복 실패할 때**: 2초 간격으로만 다시 시작해야 합니다(T4).
5. **설치된 스킬 폴더 안의 파일을 다른 프로그램이 열어 둔 경우**: 롤백되고 원본이 그대로이며 `file_in_use`와 경로가 나와야 합니다(T2, T6).
6. **환경에 `PATH`와 `Path`가 함께 있는 경우**: 처음 나온 키 하나만 원래 이름으로 남아야 합니다(T3).

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1 | none | — |
| B2 | T2 | T1 | `Handle.chmod`·`isPrivate`를 쓰고 `MANIFEST.sha256`(in-task)을 함께 갖습니다 |
| B3 | T3 | T2 | 설치 트랜잭션이 동작해야 `mcp-management` 테스트를 돌릴 수 있고 `MANIFEST.sha256`을 함께 갖습니다 |
| B4 | T4 | T3 | `lib/management/mcp.mjs`와 `MANIFEST.sha256`을 함께 갖습니다 |
| B5 | T5 | T4 | `MANIFEST.sha256`을 함께 갖습니다 |
| B6 | T6 | T5 | E2E가 T1–T5 동작 전체를 필요로 합니다 |

## Deferred Artifacts

없음. 여러 테스트가 `MANIFEST.sha256`을 읽으므로 생성물은 모두 in-task입니다.

---

### Task 1 (T1): 네이티브 권한·Job 보완과 본인 전용 helper (§4 C3·C4, §5.3)

**Files:**
- Modify: `native/binding_win.c`(`copy_security`, `job_open` 핸들 보관 방식, 신규 `isPrivate`·`jobClose`)
- Modify: `lib/safe-fs/index.mjs`(`Handle.chmod`)
- Create: `lib/safe-fs/private-dir.mjs`
- Modify: `.github/workflows/native-prebuilds.yml`(windows job에 "Windows installer tests (P3)" 단계 추가)
- Test: `tests/node/safe-fs.test.mjs`, `tests/node/safe-fs-win32.test.mjs`, `tests/node/safe-fs-owner.test.mjs`
- 생성물(in-task): `MANIFEST.sha256`, 조건부 `tests/node/fixtures/installed-layout-golden.json`

**Parallel:**
- Batch: B1
- After: none
- Paths: `native/binding_win.c`, `lib/safe-fs/index.mjs`, `lib/safe-fs/private-dir.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/safe-fs.test.mjs`, `tests/node/safe-fs-win32.test.mjs`, `tests/node/safe-fs-owner.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task)
- Serial reason: none

**Interfaces:**
- Produces:
  - 네이티브 `isPrivate(fd) -> boolean`: owner와 DACL digest가 `build_private_security(directory)`로 만든 값과 같은지 봅니다.
  - 네이티브 `jobClose(job) -> 0`: 핸들을 닫습니다. 두 번 불러도 안전하고, 닫은 뒤 다른 Job 함수에 넘기면 `TypeError`입니다. finalizer가 다시 닫지 않습니다.
  - `private-dir.mjs`(win32 전용, POSIX에서 부르지 않음):
    - `isPrivate(handle) -> boolean`
    - `ensurePrivateDirectory(absolute) -> void`: 상위 폴더를 만들지 않습니다. 폴더가 아니면 `code: 'ENOTDIR'`, 링크는 따라가지 않고 거부합니다.
    - `writePrivateFileAtomic(directory, name, bytes) -> void`: 임시 파일을 `createExclusive`·`0o600`으로 만들어 쓰고, sync한 뒤 `renameTo`합니다. 실패하면 임시 파일을 지웁니다.
  - win32 `Handle.chmod(mode)`: `(mode & 0o077) === 0`이면 `native.setPrivate(fd)`. 파일은 owner write 비트에 맞춰 READONLY를 켜거나 끄고, 폴더는 READONLY를 건드리지 않습니다.

- [x] **Step 1: 실패 테스트 작성**
  - `win32 copySecurity never adds access`: 상속, 명시 ACE, 본인 전용 원본을 본인 전용 폴더 안의 새 파일에 복사하면 `aclDigest`가 같아야 합니다. 부모 폴더에 `(CI)` 쓰기 ACE를 둔 경우도 같습니다.
  - `win32 setPrivate on a directory narrows existing children`: J78 회귀 확인입니다.
  - `win32 isPrivate` 케이스: 본인 전용 파일·폴더는 true, 상속 파일, ACE가 하나 더 있는 파일, 보호가 풀린 DACL, 다른 owner는 false.
  - `win32 jobClose releases the Job name`: 종료하고 닫은 뒤 같은 이름의 런처가 시작되어야 합니다. 닫지 않으면 `0xA4C0`입니다.
  - `win32 chmod` 케이스: 0o600, 0o644(DACL 유지), 0o400과 복원, 폴더 0o700.
  - `private-dir` 케이스: 생성, 기존 폴더 축소, `ENOTDIR`, 링크 거부, 원자 교체, 실패 시 임시 파일 정리.
  - `posix chmod still calls fchmod with the requested mode`
- [x] **Step 2: 실패 확인**: macOS에서 `node --test tests/node/safe-fs.test.mjs tests/node/safe-fs-win32.test.mjs tests/node/safe-fs-owner.test.mjs`. win32 케이스는 skip이고 새 import는 실패해야 합니다.
- [x] **Step 3: 구현**: `copy_security`만 `SetKernelObjectSecurity`로 기록합니다. `setPrivate`의 `SetSecurityInfo`는 바꾸지 않습니다(J78). owner 거부의 `EPERM` 변환과 "같은 owner면 `WRITE_OWNER`를 요구하지 않음"(J77)을 유지합니다.
- [x] **Step 4: 생성물 갱신**: `node scripts/build.mjs && node scripts/update-manifest.mjs`, `npm run check:manifest`, `npm run check:baselines`(diff가 이 task 때문이면 `npm run update:baselines`).
- [x] **Step 5: 통과 확인**: macOS에서 Step 2 명령과 `node --test tests/node/manifest.test.mjs`. Windows CI에서 win32 케이스 PASS.
- [x] **Step 6: Orchestrator 수락 후 커밋**

**필수 확인**: Tester. 관련 테스트는 `safe-fs`, `safe-fs-win32`, `safe-fs-owner`, `manifest`, `native-loader`이고 check script는 `check:manifest`, `check:baselines`입니다. Windows CI 로그를 증거로 냅니다.

---

### Task 2 (T2): 설치 트랜잭션 (§5.2, §5.3, §5.4)

**Files:**
- Modify: `lib/installer/transaction.mjs`, `lib/installer/stage-cleanup.mjs`(링크와 `aclDigest` 비교가 필요한 곳만)
- Modify: `.github/workflows/native-prebuilds.yml`(테스트 목록)
- Test: `tests/node/transaction.test.mjs`, `transaction-readonly.test.mjs`, `transaction-drift.test.mjs`
- 생성물(in-task): `MANIFEST.sha256`, 조건부 `tests/node/fixtures/installed-layout-golden.json`

**Parallel:**
- Batch: B2
- After: T1
- Paths: `lib/installer/transaction.mjs`, `lib/installer/stage-cleanup.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/transaction.test.mjs`, `tests/node/transaction-readonly.test.mjs`, `tests/node/transaction-drift.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task), `.github/workflows/native-prebuilds.yml` (task 순서대로)
- Serial reason: T1의 `Handle.chmod`·`isPrivate`·`copySecurity`를 씁니다.

**Interfaces:**
- Consumes: T1. safe-fs `lstat().linkKind`, `lstat().aclDigest`, `symlink(target, name, kind)`.
- Produces: `InstallError`
  - `code: 'ARC_INSTALL_FILE_IN_USE'`, `reason: 'file_in_use'`, `path`, `rollback`. 메시지 `File in use: <path>. Close the program using it and run again.` 원래 오류는 `cause`에 남깁니다.
  - `code: 'ARC_INSTALL_FAILED'`, `reason: 'symlink_privilege_required'`. 메시지 `Symbolic link creation requires Developer Mode: enable Developer Mode in Windows Settings or remove the link.`
  - 롤백 자체가 실패하면 기존 `ARC_INSTALL_RECOVERY`·`ARC_INSTALL_CLEANUP`이 우선합니다.

- [x] **Step 1: 실패 테스트 작성**
  - 공통(대역 주입): 링크 kind 기록과 복원, `EBUSY` → `file_in_use`와 롤백과 재시도 없음, 대상 rename의 `EACCES` → `file_in_use`, 스테이징 단계의 `EACCES`는 `ARC_INSTALL_FAILED` 유지, 스테이징 링크 생성의 `EPERM` → `symlink_privilege_required`와 대상 무변경, `copySecurity` 거부 → 롤백, POSIX에서는 `copySecurity`를 부르지 않음.
  - win32: 본인 전용 폴더 검증, 재설치 뒤 기존 파일의 명시 ACE 유지, READONLY 파일의 교체와 제거, ACL만 바뀐 변경 감지, PowerShell이 스킬 폴더 안 파일을 공유 없이 연 상태의 `file_in_use`와 원본 보존과 `.arc-stage-*` 없음.
- [x] **Step 2: 실패 확인**: macOS에서 세 파일을 실행해 새 공통 케이스만 실패하는지 봅니다.
- [x] **Step 3: 구현**
  - `writeTree`: `entry.linkKind`를 `symlink`에 넘깁니다. win32의 `EPERM`은 `symlink_privilege_required`로 바꿉니다.
  - `finishDirectory`와 파일 검증: win32는 mode 비트 대신 `isPrivate`(요청이 본인 전용일 때)와 파일 READONLY를 봅니다.
  - 기존 파일 보존: win32는 `copySecurity(prior, prepared)` 뒤 `aclDigest`가 같은지 확인하고 READONLY를 맞춥니다.
  - `metadataEqual`·`equalMoved`에 `aclDigest`를 추가합니다. POSIX에서는 양쪽 모두 `undefined`라 결과가 같습니다.
  - 공유 위반은 대상을 옮기는 rename(보존, 게시)에서 난 오류인지 구분해 판정합니다.
- [x] **Step 4: 생성물 갱신**: T1 Step 4와 같습니다.
- [x] **Step 5: 통과 확인**: macOS에서 세 파일과 `node --test tests/node/targets.test.mjs tests/node/install.test.mjs tests/node/uninstall.test.mjs tests/node/manifest.test.mjs`. Windows CI에서 세 파일 PASS. 임시 수정본에서 실패한 케이스(부모 폴더 교체 3개, 알 수 없는 스테이지 항목 1개)는 제품 문제인지 테스트 형식 문제인지 근거를 적습니다.
- [x] **Step 6: Orchestrator 수락 후 커밋**

**필수 확인**: Tester. 관련 테스트는 `transaction`, `transaction-readonly`, `transaction-drift`, `targets`, `install`, `uninstall`, `manifest`이고 check script는 `check:manifest`, `check:baselines`입니다.

---

### Task 3 (T3): MCP 폴더 보호, env, 설치 테스트 skip 제거 (§5.5, C7 env)

**Files:**
- Modify: `src/mcp/config.mts`, `src/mcp/server.mts`(로그 폴더 생성)
- Create: `src/mcp/safe-fs.d.mts`(`*/lib/safe-fs/private-dir.mjs` 선언)
- 생성물: `lib/mcp/config.mjs`, `lib/mcp/server.mjs`
- Modify: `lib/management/mcp.mjs`(`checkPrivateDirectories`, `stageAndSwap`, `pickEnv` 호출), `lib/management/lock.mjs`(잠금 폴더 보호, 잠금 경로가 폴더일 때 win32 `EINVAL`을 다른 비정상 파일처럼 `null`로 처리)
- Modify: `lib/safe-fs/native.mjs`(기본 네이티브 모듈을 프로세스마다 한 번만 로드)
- Modify: `.github/workflows/native-prebuilds.yml`
- Test: `tests/node/mcp-env.test.mjs`, `mcp-management.test.mjs`, `mcp-lifecycle.test.mjs`, `native-loader.test.mjs`, 테스트 준비 파일 `tests/node/fixtures/platforms/package-root.mjs`(win32 `PATH` 구분자와 기본 환경 변수)
- 생성물(in-task): `MANIFEST.sha256`, 조건부 `tests/node/fixtures/installed-layout-golden.json`

**Parallel:**
- Batch: B3
- After: T2
- Paths: `src/mcp/config.mts`, `src/mcp/server.mts`, `src/mcp/safe-fs.d.mts`, `lib/mcp/config.mjs`, `lib/mcp/server.mjs`, `lib/management/mcp.mjs`, `lib/management/lock.mjs`, `lib/safe-fs/native.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/mcp-env.test.mjs`, `tests/node/mcp-management.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `tests/node/native-loader.test.mjs`, `tests/node/fixtures/platforms/package-root.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `MANIFEST.sha256` (in-task), `lib/mcp/*` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task), `.github/workflows/native-prebuilds.yml` (task 순서대로)
- Serial reason: `mcp-management` 테스트가 T2의 설치 트랜잭션을 실제로 실행합니다.

**Interfaces:**
- Consumes: T1 `ensurePrivateDirectory`, `writePrivateFileAtomic`, `isPrivate`.
- Produces: `pickEnv(env, platform = process.platform)`, `WIN32_ENV_WHITELIST`(13개). win32는 대소문자를 무시해 비교하고, 원래 키 이름을 유지하며, 대소문자만 다른 중복은 처음 나온 키를 남깁니다.

- [x] **Step 1: 실패 테스트 작성**
  - `pickEnv`: win32의 `Path`·`SystemRoot` 유지, 중복 키, 13개 키, POSIX 결과 불변.
  - `createMcpStep`이 주입된 platform을 `pickEnv`에 넘기는지.
  - win32: `.arc`, `.arc\mcp`, `server`, `token`, `config.json`이 모두 `isPrivate`이고, addon을 로드한 서버가 실행 중일 때 서버 복사본 교체가 성공하는지.
- [x] **Step 2: 실패 확인**: macOS에서 세 테스트 파일을 실행해 새 케이스만 실패하는지 봅니다.
- [x] **Step 3: 구현**: win32 분기는 helper만 부릅니다. 서버 복사본의 파일은 본인 전용 폴더의 상속 권한(`OICI`)으로 충분하므로 `server` 폴더만 본인 전용으로 만들고 파일마다 권한을 쓰지 않습니다.
- [x] **Step 4: `P3_INSTALL` 제거**: skip 상수와 사용처 26개를 없애고 Windows에서 통과시킵니다. 파일 단위 240초 제한을 넘으면 큰 문자열 비교 diff 때문인지 먼저 보고, 필요한 경우에만 CI 제한 시간을 늘립니다.
- [x] **Step 4-1: 서버 복사 시간**: win32에서 `lib/safe-fs/native.mjs`의 `libraryNativeOptions`가 파일을 열 때마다 addon을 다시 읽고 해시를 확인해, 서버 복사 한 번에 약 24초가 걸립니다(CI 51276674096, 파일당 약 60ms). 기본 네이티브 모듈을 한 번만 로드해 재사용합니다. `src/runtime`의 `loadRuntimeNative`와 `lib/safe-fs/index.mjs`의 `defaultNative`가 이미 쓰는 방식입니다. `loadNative()`를 직접 부르면 지금처럼 매번 확인합니다. 원인을 고친 뒤 CI 제한 시간은 파일당 240초로 되돌리고, 넘으면 실제 시간을 근거로 정합니다.
- [x] **Step 5: 생성물 갱신**: T1 Step 4와 같고, `node scripts/build.mjs`를 다시 실행했을 때 diff가 없어야 합니다.
- [x] **Step 6: 통과 확인**: macOS에서 세 파일과 `node --test tests/node/mcp-build.test.mjs tests/node/manifest.test.mjs`. Windows CI에서 세 파일 PASS.
- [x] **Step 7: Orchestrator 수락 후 커밋**

**필수 확인**: Tester. 관련 테스트는 `mcp-env`, `mcp-management`, `mcp-lifecycle`, `mcp-build`, `manifest`, `native-loader`, `safe-fs`이고 check script는 `check:manifest`, `check:baselines`입니다. `P3_INSTALL`이 저장소에 남지 않았는지 확인합니다.

---

### Task 4 (T4): 감시 프로그램과 `windows-run` 서비스 (C7, §6)

**Files:**
- Create: `src/mcp/supervisor.mts` → 생성물 `lib/mcp/supervisor.mjs`
- Modify: `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`(`write`·`remove`를 기다림, 경고 행, 재시작 뒤 이전 서버 복사본 정리)
- Modify: `native/launcher_win.c`(인자 없이 실행하면 `launcher.args`를 읽음, C4·J93)
- Modify: `.github/workflows/native-prebuilds.yml`
- Test: `tests/node/mcp-service.test.mjs`, `mcp-management.test.mjs`, `mcp-lifecycle.test.mjs`, `safe-fs-process-job.test.mjs`(런처)
- 생성물(in-task): `MANIFEST.sha256`, 조건부 `tests/node/fixtures/installed-layout-golden.json`

**Parallel:**
- Batch: B4
- After: T3
- Paths: `src/mcp/supervisor.mts`, `lib/mcp/supervisor.mjs`, `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`, `native/launcher_win.c`, `tests/node/safe-fs-process-job.test.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/mcp-service.test.mjs`, `tests/node/mcp-management.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `MANIFEST.sha256` (in-task), `lib/mcp/supervisor.mjs` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task), `.github/workflows/native-prebuilds.yml` (task 순서대로)
- Serial reason: T3과 같은 `lib/management/mcp.mjs`를 편집합니다.

**Interfaces:**
- Consumes: T1 helper와 `jobClose`, T3 `pickEnv`, 기존 `createJobName`, `launcherInvocation`, `resolveNativeExecutable`, `jobOpen`, `jobProcessIds`, `jobTerminate`.
- Produces:
  - `RESTART_DELAY_MS = 2000`, `superviseServer({nodePath, entry}, {spawn, sleep, stdio}) -> Promise<number>`. 스크립트로 실행하면 `node supervisor.mjs <service.json>`이고, 경로 세 개가 절대 경로가 아니면 exit 2입니다. 네이티브를 import하지 않습니다.
  - `serviceLayout({platform: 'win32', userHome})` → `{kind: 'windows-run', unitPath, runKey, runValue: 'ARC MCP'}`.
  - `renderRunCommand({launcher}) -> string`, `renderLauncherArgs({jobName, nodePath, supervisor, serviceFile}) -> string`.
  - `createServiceManager({..., native, spawnDetached, runKey})`: 뒤의 세 값은 테스트 주입용입니다. win32 결과에 `warnings: string[]`가 있을 수 있습니다.

win32 메서드:
- `write`: 서비스 폴더와 로그 폴더를 본인 전용으로 만들고, 검증한 런처를 해시 이름으로 복사하고(같은 이름에 다른 바이트면 `launcher_unavailable`), `service.json`과 `launcher.args`(`unit_write_failed`), Run 값(`registry_write_failed`, 259자 초과 포함)을 씁니다. 유효한 `jobName`은 다시 씁니다.
- `start`: Job 안에 프로세스가 있으면 끝입니다. 없으면 Run 값과 같은 명령(인자 없는 런처)을 작업 폴더를 사용자 홈으로 해서 분리 실행하고, Job에 프로세스가 나타날 때까지 기다립니다. 런처가 먼저 끝나면 종료 코드와 함께 `command_failed`를 보고하고, `0xA4C0`이면 `job_name_conflict`입니다.
- `restart`: 종료, `jobClose`, 이름이 사라질 때까지 대기(기존 `unloadTimeoutMs`·폴링 간격, 넘으면 `unload_timeout`), `start`, 쓰지 않는 런처 사본 삭제 순서입니다. 지우지 못한 파일은 `warnings`에 넣습니다.
- `stop`: 묶음을 종료하고 Job 이름이 사라질 때까지 제한 시간 안에서 기다린 뒤, `reg query`가 exit 0일 때만 `reg delete`를 실행합니다. 실패하면 `registry_remove_failed`입니다.
- `remove`: `service.json`, `launcher.args`와 `/^arc-launcher-[0-9a-f]{12}\.exe$/`에 맞는 파일만 지웁니다. 잠겨 있으면 제한 시간 안에서 다시 시도합니다.

- [x] **Step 1: 실패 테스트 작성**
  - 감시 프로그램: 종료 코드 `[1, null, 0]`에서 spawn 3회와 대기 `[2000, 2000]`, `[0]`에서 spawn 1회, 상대 경로는 exit 2, 서버 출력이 `logFile`에 기록됨.
  - 서비스(대역 주입, 모든 OS): 위 메서드별 성공과 실패, `reg.exe` 절대 경로와 argv, `SystemRoot` 없음, `jobName` 재사용, 핸들을 모든 경로에서 닫는지, 다른 이름의 파일을 지우지 않는지.
  - 런처(win32): 인자 없이 실행하면 `launcher.args`대로 실행하는지(공백·한글·`%`·`'` 경로), 파일이 없음·빈 파일·홀수 크기·중간 NUL이면 `0xA4C1`, 인자가 있으면 파일을 읽지 않는지.
  - 길이: 사용자 이름 20자와 nvm 경로의 Node에서도 Run 값이 259자 이하이고, 넘는 경로는 `registry_write_failed`이며 `reg add`를 실행하지 않는지.
  - win32: 테스트 키로 공백·한글·`%`·`'`가 있는 경로 왕복, 같은 프로세스에서 `restart` 두 번 성공, 실행 중인 런처가 있을 때 새 해시로 `write` 성공 뒤 이전 사본 삭제.
  - 관리: `warnings`가 `MCP: old launcher not removed — <path>` 행이 되고, 재시작 뒤 지워진 이전 서버 복사본은 경고로 남지 않는지.
- [x] **Step 2: 실패 확인**: macOS에서 세 테스트 파일. 기존 launchd·systemd 케이스는 통과해야 합니다.
- [x] **Step 3: 구현**
- [x] **Step 4: 생성물 갱신**: T1 Step 4와 같습니다. `MANIFEST.sha256`에 `lib/mcp/supervisor.mjs`가 있어야 서버 복사본에 포함됩니다.
- [x] **Step 5: 통과 확인**: macOS에서 세 파일과 `node --test tests/node/mcp-build.test.mjs tests/node/manifest.test.mjs`. Windows CI에서 세 파일 PASS. launchd·systemd 전용 케이스는 Windows에서 사유를 적어 skip합니다.
- [x] **Step 6: Orchestrator 수락 후 커밋**

**필수 확인**: Tester. 관련 테스트는 `mcp-service`, `mcp-management`, `mcp-lifecycle`, `mcp-build`, `manifest`, `safe-fs-process-job`이고 check script는 `check:manifest`, `check:baselines`입니다.

---

### Task 5 (T5): MCP 등록, agent-browser, npm 해석 (§7)

**Files:**
- Modify: `lib/installer/mcp-registration.mjs`, `lib/installer/agent-browser.mjs`, `lib/npm/context.mjs`, `lib/npm/upgrade.mjs`(npx bootstrap), `lib/management/version-check.mjs`
- Modify: `.github/workflows/native-prebuilds.yml`
- Test: `tests/node/mcp-registration.test.mjs`, `agent-browser-record.test.mjs`, `npm-context.test.mjs`, `version-check.test.mjs`, `mcp-lifecycle.test.mjs`(권한 축소 케이스의 win32 skip 제거), `fixtures/fake-npm.mjs`(win32 npm 배치)
- 생성물(in-task): `MANIFEST.sha256`, 조건부 `tests/node/fixtures/installed-layout-golden.json`

**Parallel:**
- Batch: B5
- After: T4
- Paths: `lib/installer/mcp-registration.mjs`, `lib/installer/agent-browser.mjs`, `lib/npm/context.mjs`, `lib/npm/upgrade.mjs`, `lib/management/version-check.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/mcp-registration.test.mjs`, `tests/node/agent-browser-record.test.mjs`, `tests/node/npm-context.test.mjs`, `tests/node/version-check.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `tests/node/fixtures/fake-npm.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (in-task), `.github/workflows/native-prebuilds.yml` (task 순서대로)
- Serial reason: `MANIFEST.sha256`과 workflow를 앞 task와 함께 갖습니다. 코드 의존은 T1뿐입니다.

**Interfaces:**
- Consumes: T1 helper, `runCommand`의 `error.reasonCode`.
- Produces:
  - 등록 실패 사유: `cli_not_found`·`ENOENT` → `client_not_found`, `cli_unsupported_launcher` → `client_unsupported_launcher`, `command_line_too_long` 그대로.
  - win32 설정 권한 축소는 mode 비트가 아니라 `isPrivate`로 판정하고 `narrowedMode: 0o600`을 보고합니다. 이미 본인 전용인 파일을 다시 쓰면 본인 전용을 유지합니다.
  - `resolveAgentBrowser({packageRoot, runtime, runVersion})`: win32 x64는 `cli-win32-x64-msvc`의 `bin/agent-browser.exe`이고 `--version` 실행으로 판정합니다. win32 arm64는 `null`입니다.
  - `npmExecutable(env, platform = process.platform)`: win32는 `npm_execpath`, 그다음 `PATH`(대소문자 무시) 각 절대 경로의 `node_modules\npm\bin\npm-cli.js` 순서입니다. 패키지 이름과 경로 검사는 그대로 합니다.
  - npx bootstrap: win32는 PATH의 `.bin` 폴더 중 `arc.cmd`가 있는 곳에서 `..\@yunhozz\arc\bin\arc.mjs`를 찾습니다. 이름, 버전, 진입점 검사는 그대로 합니다. win32의 `npm exec`는 명령을 `cmd.exe`로 실행하므로 스크립트를 한 줄로 넘깁니다. 실행 파일은 `process.execPath` 절대 경로를 씁니다. 이름만 넘기면 현재 폴더나 프로젝트 `.bin`의 다른 `node`가 실행될 수 있기 때문입니다. npm 10은 위치 인자의 실행 파일 경로를 감싸지 않으므로, 전체 명령을 cmd.exe 규칙으로 이스케이프해 `--call` 한 인자로 넘기고 `--script-shell`은 `<SystemRoot>\System32\cmd.exe`로 고정합니다. 자식 `PATH`는 바꾸지 않습니다. Node가 공백이 있는 폴더에 있을 때 실제 `npm exec`(오프라인, 로컬 패키지)로 확인합니다.

- [x] **Step 1: 실패 테스트 작성**: 위 동작마다 platform 주입 케이스를 두고, win32에서는 축소가 한 번만 일어나는지, 기록 파일이 본인 전용이고 현재 기록으로 인식되는지, 실제 `Path`에서 `npmExecutable`이 성공하는지 확인합니다. 현재 폴더와 상대 PATH 항목은 후보가 아니어야 합니다.
- [x] **Step 2: 실패 확인**: macOS에서 세 테스트 파일. 새 케이스만 실패해야 합니다.
- [x] **Step 3: 구현**
- [x] **Step 4: 생성물 갱신**: T1 Step 4와 같습니다.
- [x] **Step 5: 통과 확인**: macOS에서 세 파일과 `node --test "tests/node/npm-lifecycle*.test.mjs" tests/node/mcp-management.test.mjs tests/node/manifest.test.mjs`. Windows CI에서 세 파일 PASS.
- [x] **Step 6: Orchestrator 수락 후 커밋**

**필수 확인**: Tester. 관련 테스트는 `mcp-registration`, `agent-browser-record`, `npm-context`, `version-check`, `mcp-lifecycle`, `npm-lifecycle*`, `mcp-management`(업데이트 확인), `manifest`이고 check script는 `check:manifest`, `check:baselines`입니다.

---

### Task 6 (T6): Windows E2E와 간헐 실패 수정 (C2, §5.4, §12.1, 완료 기준 2·3·4)

**Files:**
- Create: `tests/node/windows-e2e.test.mjs`(win32에서만 실행)
- Modify: `.github/workflows/native-prebuilds.yml`
- Modify: `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-observe.test.mjs`, `tests/node/role-fixtures.mjs`(진단 정보만)
- Modify(간헐 실패, v8): `src/runtime/host-native.mts`, `src/runtime/role-dispatch-store.mts`, `src/runtime/role-routing.mts`, `src/runtime/role-supervisor.mts`, `src/runtime/handoff-record.mts`, `src/runtime/store.mts`(v9)
- Modify(사용 중 파일, v8): `lib/installer/target-errors.mjs`, `lib/installer/targets.mjs`, `lib/installer/transaction.mjs`, `lib/management/reapply.mjs`
- Test(v8): `tests/node/role-dispatch-store.test.mjs`, `tests/node/runtime-handoff-record.test.mjs`, `tests/node/targets.test.mjs`, `tests/node/transaction.test.mjs`, `tests/node/upgrade-reapply.test.mjs`
- 생성물(in-task): `MANIFEST.sha256`, `tests/node/runtime-versions.test.mjs`의 `baselineHash`(v9), 조건부 `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/pinned-outputs.json`

**Parallel:**
- Batch: B6
- After: T5
- Paths: `tests/node/windows-e2e.test.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-observe.test.mjs`, `tests/node/role-fixtures.mjs`, 위 v8의 수정·테스트·생성물 파일
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: 설치 패키지가 T1–T5 동작 전체를 필요로 합니다.

- [x] **Step 1: E2E 작성**: `npm pack` 결과를 임시 prefix에 설치하고, 설치된 패키지의 모듈을 별도 node 프로세스에서 실행합니다. 임시 `USERPROFILE`을 씁니다.
  - install → reapply → preset 전환 → uninstall. 단계마다 파일을 확인하고, `.arc-stage-*`가 없고 마지막에 ARC 관리 파일이 0개여야 합니다.
  - 스킬 폴더 안 파일이 열려 있을 때 `file_in_use`와 원본 보존.
  - MCP: 설치 프로세스가 끝난 뒤에도 health가 true, Run 값이 `renderRunCommand` 결과와 같음, Job 안에 node 2개, 서버를 종료하면 다시 살아남, 끄고 켜기, 제거 뒤 런처 사본과 Run 값이 없음. 실제 Run 값은 시작 전에 없었는지 확인하고 `finally`에서 지웁니다.
  - 설치된 전역 패키지에서 `inspectNpmContext`가 `global`을 반환.
  - 실제 `@anthropic-ai/claude-code`를 임시 prefix에 설치해 MCP 등록, 조회, 제거. 인증이 필요해 실패하면 이 케이스만 skip하고 §12.3 #7로 옮깁니다.
- [x] **Step 2: 간헐 실패 진단**: 과거에 실패한 여섯 지점(`role-bridge-resume` "resume is denied…", `role-bridge-run` "killed supervisor leads…"·"Claude init with extra tool…", `role-observe` "T3 accepts an in-scope commit…", `role-bridge-run` "T7-end-to-end: cancelling a running Claude scouter…"·"second run-dispatch for the same dispatch…")의 단정 메시지에 lease 상태와 사유, 자식 종료 코드, 바뀐 경로를 넣습니다. CI 51264640442의 실패는 `processAlive(lease.supervisor)`가 false일 때만 나오는 결과이므로, supervisor의 기록된 pid·시작 시각, 실패 시점의 프로세스 표 행, 표 조회 오류도 넣어 실제 종료와 조회 실패를 구분합니다. CI 51284904333의 `unknown`은 heartbeat가 끊긴 뒤에만 나오므로 supervisor가 시작 직후 종료했을 수 있습니다. supervisor의 종료 코드, stderr, 마지막 heartbeat 시각도 남깁니다. 테스트 준비용 `git` 명령이 출력 없이 실패한 두 지점(`role-observe` "extra entry records a parent replacement after reading", CI 51290952733의 `role-fixtures.mjs` `createRoutingFixture`)에는 명령, 종료 코드(16진수 포함), signal, spawn 오류, stderr를 넣습니다. 자식 프로세스가 출력 없이 바로 끝난다는 공통점이 있어 Windows 러너의 자원 부족으로 프로세스 초기화가 실패했을 가능성을 의심하며, 실패 시점의 여유 메모리와 프로세스 수도 남겨 확인합니다. 단정 조건과 재시도는 바꾸지 않습니다.
- [x] **Step 2b: 상태 파일 교체 경쟁 수정(v8, C2, J94)**: CI 51312105927에서 supervisor가 lease를 `running`으로 바꾸지 못해 정상 작업을 중단했고(`terminatedBy: internal`), CI 51315420675에서 읽는 도중의 교체가 `EPERM`으로 실패하는 것을 재현했습니다.
  - `host-native.mts`에 `replaceFile`(비동기)과 `replaceFileSync`를 둡니다. win32는 대상 폴더를 열어 네이티브 `rename`을 쓰고, POSIX는 기존 `fsp.rename`과 `fs.renameSync`를 그대로 부릅니다. 네이티브 소스는 바꾸지 않습니다.
  - `role-dispatch-store`의 교체 4곳, `role-supervisor`의 2곳, `handoff-record`의 1곳, `store`의 `saveDurableState` 1곳(v9)에 씁니다.
  - `withRoutingLock`은 win32의 `EPERM`·`EACCES`·`EBUSY`를 `EEXIST`처럼 제한 시간까지 다시 시도합니다. 제한 시간 뒤 결과는 `ARC_HOST_SANDBOX` 그대로입니다.
  - 테스트: 다른 프로세스가 계속 읽는 동안 lease와 heartbeat를 반복해 쓰고 읽어, 쓰기 실패와 `null` 읽기가 0건인지 확인합니다(win32 실제 실행, POSIX에서도 실행). 잠금은 platform과 오류 주입으로 두 결과를 확인합니다.
- [x] **Step 2c: 계획 단계의 사용 중 파일(v8, §5.4)**: `inspectPath`가 win32에서 `EBUSY`를 만나면 `ARC_INSTALL_FILE_IN_USE`, `reason: file_in_use`, 실제 파일 경로와 안내를 담은 `TargetConfigurationError` 계열 오류를 냅니다. 기존의 `instanceof` 분기와 롤백 상태는 그대로여야 합니다. `reapplyConfiguration`은 이 이유로 `incomplete`인 플랫폼이 있으면 `skipped`가 아니라 그 오류로 끝납니다.
- [x] **Step 3: 실행 확인**: Windows CI에서 E2E와 windows job 전체 PASS. macOS에서는 E2E가 skip이고 나머지 관련 테스트가 PASS여야 합니다.
- [x] **Step 4: Orchestrator 수락 후 커밋**

**필수 확인**: Tester. 관련 테스트는 `windows-e2e`, `role-bridge-run`, `role-bridge-resume`, `role-observe`, `role-dispatch-store`, `runtime-handoff-record`, `targets`, `transaction`, `upgrade-reapply`, `manifest`, `runtime-versions`입니다.

---

### Task F1 (F1): 최종 테스트의 고정값 수정

전체 회귀(HEAD `38cb7571`)에서 새 실패 2건이 나왔습니다. 변경 전 `eb0341c2`의 같은 실행은 실패가 없습니다. 둘 다 제품 동작이 아니라 갱신하지 않은 고정값입니다.

**Files:**
- Modify: `tests/node/fixtures/instruction-contracts.json`, `tests/node/fixtures/pinned-outputs.json`

**Parallel:**
- Batch: B7
- After: T6
- Paths: 위 두 파일
- Shared: 없음
- Serial reason: 최종 테스트 결과의 수정입니다.

- [x] **Step 1**: `instruction-contracts.json`의 `protected`에서 T6이 바꾼 `store.mjs` 두 사본의 SHA-256을 현재 파일 값으로 갱신합니다. 다른 항목은 값이 다를 때 그 원인이 P3의 승인된 변경인지 확인한 뒤에만 갱신합니다.
- [x] **Step 2**: `pinned-outputs.json`에 T5가 `npm-context.test.mjs`에 추가한 POSIX npx 인자 해시를 등록합니다. `sources`는 그 인자를 만드는 파일입니다.
- [x] **Step 3**: `instruction-layout`, `related-tests`, `npm-context`가 통과하고, `scripts/related-tests.mjs`가 두 고정값을 바뀐 원본에서 찾아야 합니다.

**필수 확인**: final-mode Tester(`finalScope: recheck`). 전체 회귀는 다시 실행하지 않습니다.

---

### Task F2 (F2): 최종 리뷰 지적 수정 (C2, C7, J95)

최종 리뷰는 승인됐습니다. minor 1건, 질문 1건, 기존 결함 1건을 사용자 결정("3건 모두 지금 고치기")에 따라 고칩니다.

**Files:**
- Modify: `lib/safe-fs/private-dir.mjs`, `src/mcp/safe-fs.d.mts`, `src/mcp/server.mts`, `lib/installer/mcp-service.mjs`, `src/runtime/role-supervisor.mts`, `.github/workflows/native-prebuilds.yml`
- 생성물: `lib/mcp`, `lib/runtime`, `shared/skill/runtime`, `MANIFEST.sha256`
- Test: `tests/node/mcp-auth.test.mjs`, `tests/node/mcp-env.test.mjs`, `tests/node/mcp-service.test.mjs`, `tests/node/safe-fs-owner.test.mjs`, `tests/node/native-host-service.test.mjs`
- 고정값: `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures`(이 변경으로 값이 달라지는 항목만)

**Parallel:**
- Batch: B8
- After: F1
- Paths: 위 파일
- Shared: 없음
- Serial reason: 최종 리뷰 결과의 수정입니다.

- [x] **Step 1**: 로그 회전. win32는 `lib/safe-fs/private-dir.mjs`의 새 helper로 같은 폴더 안에서 네이티브 `rename`을 합니다. POSIX 경로는 바꾸지 않습니다. 로그 파일을 연 handle이 남아 있는 상태에서 두 번 회전한 뒤에도 새 줄이 기록되는지 확인하는 테스트를 추가합니다.
- [x] **Step 2**: `stop`. `readService()`가 `null`이면 Run 값을 삭제한 뒤 `deleteFiles(launcherFiles())`를 실행하고, 남은 파일이 있으면 `command_failed`를 돌려줍니다. Run 값 삭제 실패가 우선합니다. 손상된 파일에서 런처가 남는 경우, 지워지는 경우, 레지스트리 실패를 테스트합니다.
- [x] **Step 3**: `role-supervisor.mts`의 `writePrivateFileAtomic`은 쓰기나 교체가 실패하면 원래 오류를 던지고 임시 파일 삭제 오류는 무시합니다. 둘 다 실패하는 테스트를 추가합니다.
- [x] **Step 4**: `mcp-auth.test.mjs`를 "Windows installer tests (P3)" 목록에 넣습니다. 바뀐 원본과 생성물이 가리키는 고정값을 `scripts/related-tests.mjs`로 모두 찾아 갱신합니다.

**필수 확인**: macOS 관련 테스트와 check script, Windows CI, 최종 Reviewer 재확인. Tester는 다시 배정하지 않습니다.

---

## 최종 검증

- **관련 테스트**: T1–T6의 "필수 확인" 목록 전체를 macOS와 Windows CI에서 실행합니다. POSIX 회귀는 같은 workflow의 macOS·Linux job 결과로도 확인합니다.
- **check script**: `check:manifest`, `check:baselines`, `check:role-policy`, `node scripts/build.mjs`(diff 없음), `node scripts/update-runtime-assets.mjs --check`.
- **간헐 실패**: 마지막 Windows CI에서 다시 나오면 T6의 진단 정보로 원인을 조사합니다. 나오지 않으면 원인 미확정 상태를 완료 보고에 그대로 적습니다. 재실행으로 통과한 것을 해결로 보고하지 않습니다.
- **전체 회귀**: final-mode Tester를 배정하기 전에 사용자에게 실행 여부를 한 번 묻습니다.
- **Reviewer**: 모든 task를 수락한 뒤 최종 변경을 한 번 리뷰합니다. DACL, Job, 레지스트리 argv, 프로세스 종료, macOS 불변을 중점으로 봅니다.
- **실제 PC 확인(출시 전)**: 표준 계정, 방화벽, 개발자 모드 OFF, Windows 10 1809, 콘솔 창은 spec §12.3으로 넘깁니다.

### 실행 기록 (2026-12-23)

- 전체 회귀: 사용자가 실행을 승인했습니다. HEAD `38cb7571`, Node 6,217 통과·2 실패·185 건너뜀, Python 218 통과, git 통합 62 통과. 변경 전 `eb0341c2`는 Node 6,097 통과·0 실패·145 건너뜀, Python 218 통과입니다.
- 새 실패 2건은 F1에서 고쳤고 final-mode Tester 재확인을 통과했습니다. 전체 회귀는 다시 실행하지 않았습니다.
- Windows CI 51321258486: 실패 0, `windows-e2e` 6/6 통과. `darwin-arm64` job은 실행기 부족으로 취소됐습니다.

- 샌드박스가 막은 테스트 16개: Orchestrator가 같은 Mac에서 직접 실행해 모두 통과했습니다(6개 파일 383 통과·0 실패·10 건너뜀).
- 최종 Reviewer: 승인. 사용자 결정으로 F2에서 3건을 고쳤고 같은 Reviewer가 재확인에서 승인했습니다(새 지적 없음).
- F2 Windows CI: 51356802917은 F2 테스트의 기대값 1건이 실패해 고쳤고, 51360365337에서 F2 검사가 모두 통과했습니다. `windows-e2e` 6/6, `darwin-arm64` 포함 나머지 job도 성공입니다.
- 51360365337의 실패 1건은 F2와 무관한 `version-check.test.mjs:96`의 뒷정리입니다(51303171319에서도 실패). 끝난 프로세스의 작업 폴더를 지울 때 `EBUSY`가 났고, Node 22의 `fs.rmSync`는 `maxRetries`가 있어도 첫 `rmdir`의 `EBUSY`를 재시도하지 않습니다. 제품 결함이 아니며 P5에서 고칩니다.

## 원본 초안에서 바꾼 점

| 바꾼 점 | 이유 |
|---|---|
| T1에 네이티브 수정 추가 | 측정에서 `copySecurity`의 권한 확대와 Job 이름 잔류를 확인 |
| task 8개 → 6개 | 감시 프로그램과 서비스, 등록과 agent-browser는 함께 검사하는 편이 Windows CI 횟수가 적음 |
| pid 기록 파일 삭제 | 로그인 때 Windows가 시작한 런처를 찾지 못함 |
| 링크 시험 생성 삭제 | 스테이징에서 만드는 링크가 같은 역할을 하고 대상은 아직 바뀌지 않음 |
| 설치 테스트 26개 복구, npm 해석, 간헐 실패 진단 추가 | P2와 P4에서 넘어온 항목 |
| `acquisition.mjs` 제외 | 메인테이너 전용이고 승인된 §1의 범위 밖 |
| (v3) T3에 `lib/safe-fs/native.mjs`와 테스트 준비 파일 추가, T6 진단 항목 보강 | Windows CI에서 서버 복사 한 번에 약 24초가 걸리는 원인과 테스트 준비 파일의 `PATH` 문제를 확인함. 범위와 동작 계약은 그대로 |
| (v4) T4에 `native/launcher_win.c`와 `launcher.args` 추가, T6 진단 지점 추가 | Run 값의 260자 제한(Microsoft 문서)을 사용자 이름 8자에서도 넘어 자동 시작이 조용히 실패할 수 있음(J93). 런처 재빌드는 T1의 네이티브 변경과 함께 P5에서 함 |
| (v5) T5에 `mcp-lifecycle.test.mjs`·`version-check.test.mjs`, T6에 `role-fixtures.mjs`와 진단 지점 두 곳 추가 | 권한 축소 케이스의 win32 skip이 `mcp-lifecycle`에 있고 새 버전 확인은 `version-check`가 검사함. 새 간헐 실패가 테스트 준비 단계에서 나옴. 범위와 동작 계약은 그대로 |
| (v6) T5에 `fixtures/fake-npm.mjs`와 npx 명령 전달 방식 추가 | 가짜 npm 준비 파일이 POSIX 배치만 만들어 Windows 업데이트 확인 테스트가 실제 npm을 찾음. npm 버전에 따라 `npm exec`가 공백이 있는 Node 경로(`C:\Program Files\nodejs`)를 감싸지 않을 수 있음. 범위는 그대로 |
| (v7) npx 명령을 `--call`과 절대 경로로 전달 | v6의 이름만 넘기는 방식은 현재 폴더나 프로젝트 `.bin`의 다른 `node`를 실행할 수 있음. npm 10.9.4와 11.21.3 소스에서 `--call`은 그대로 실행되고 npm 10은 위치 인자의 경로를 감싸지 않음을 확인함 |
| (v8) T6에 상태 파일 교체 경쟁과 계획 단계의 사용 중 파일 수정 추가 | 간헐 실패의 원인이 테스트가 아니라 제품의 Windows 결함으로 확인됨. 실제 PC에서도 정상 위임이 실패할 수 있음. E2E에서 완전히 잠긴 파일이 §5.4와 다르게 보고됨. 범위는 그대로 |
| (v9) T6에 `store.mts`와 `runtime-versions.test.mjs` 추가 | workflow 상태 저장도 같은 방식의 교체라 같은 결함이 있음. `src/runtime`이 바뀌어 runtimeHash 고정값을 갱신해야 함 |
| (v10) 후속 수정 F1 추가 | 전체 회귀에서 갱신하지 않은 고정값 2건을 발견함. T6의 관련 테스트 목록에 `instruction-layout`과 `related-tests`가 빠져 있었음. 제품 코드와 범위는 그대로 |
| (v11) 후속 수정 F2 추가 | 최종 리뷰에서 나온 작은 문제 3건을 지금 고치기로 사용자가 결정함(spec v19). 지원 범위는 그대로 |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P3-J1 | 감시 프로그램은 `src/mcp/supervisor.mts`에서 생성 | `build-mcp.mjs`가 `lib/mcp` 파일마다 원본을 요구 |
| P3-J2 | 유효한 `service.json`의 `jobName`을 계속 사용 | Run 값이 바뀌지 않고, `restart`가 실행 중인 Job을 찾을 수 있음 |
| P3-J3 | `stop`은 `reg query`가 성공할 때만 `reg delete` | 값이 없는 경우를 언어 설정과 무관하게 판정 |
| P3-J4 | 같은 해시 이름에 다른 바이트가 있으면 `launcher_unavailable` | 덮어쓰지 않는 규칙(J52) 유지 |
| P3-J5 | 서버 복사본은 폴더만 본인 전용으로 만들고 파일은 상속 | 폴더 ACE가 파일까지 상속되어 결과 권한이 같음 |
| P3-J6 | `file_in_use`는 새 code와 `reason`을 함께 둠 | 기존 `ARC_INSTALL_*` 체계와 spec 사유 코드를 모두 유지 |
