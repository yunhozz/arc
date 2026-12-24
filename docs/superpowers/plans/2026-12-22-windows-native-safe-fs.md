# Windows 네이티브 safe-fs 계층 Implementation Plan (P1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. ARC에서는 이 문구보다 ARC 역할·커밋·Tester·Reviewer 규칙이 우선합니다.

**Goal:** Windows x64에서 installer, 관리 기능, 설치된 runtime이 함께 쓰는 계층을 만들고 `windows-2025` CI에서 빌드·검증합니다. 대상은 다음과 같습니다.
- 파일 안전 계층(C11, C1, C2)
- 소유자·권한 API(C3)
- 프로세스 묶음 네이티브(C4)
- prebuild 레코드·tuple 판정(C8, C9)
- snapshot 메타데이터(C10)
- runtime core 네이티브 산출물(C12)

**Architecture:**
- C11과 네이티브 로더는 `src/runtime`에 하나만 둡니다(`host-path.mts`, `host-native.mts`, J61). `lib/safe-fs`는 이를 감싸 쓰고, 설치된 runtime은 core의 `native/<tuple>/`에서 산출물을 읽습니다(C12).
- win32 네이티브는 새 `native/binding_win.c`입니다. 기존 export 12개와 추가 export를 `NtCreateFile` 상대 열기로 구현합니다.
- 핸들은 `uv_open_osfhandle`로 만든 CRT fd입니다(J74). T1 실측이 실패하면 spec의 대안 X를 씁니다.
- darwin/linux JS 경로는 새 export를 호출하지 않습니다. 그래서 커밋된 구 prebuild로도 동작이 그대로입니다.

**Tech Stack:** C(N-API 8, Win32/NT API, `advapi32`, `bcrypt`), node-gyp, TypeScript(`src/runtime/*.mts` → `lib/runtime/*.mjs`), Node.js 22 ESM, `node --test`, GitHub Actions(`windows-2025`, `ubuntu-24.04`, `ubuntu-24.04-arm`, `macos-15`, `macos-15-intel`)

**Spec:** `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` v5(작업 트리, 승인 후 단일 커밋 예정), SHA-256 `3acae01ef64f6aa8732144f94b1a7c5120100f91bf822ac052daf1dff203e3bd`. 실측 근거는 Spike 결과(W*, W-S* ID)입니다.

**대상:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/windows-install-support`, base `bc0076ec` + spec v5 커밋

**plan 간 의존 (spec §17.2):**
- P1은 다른 plan에 의존하지 않습니다.
- P2는 P1이 끝난 뒤 시작합니다. C5를 정의하고, C3·C4 runtime 적용, `job.json`, `resolveHome`을 맡습니다. C12 로더(`host-native.mts`)를 씁니다.
- P4는 P1이 끝난 뒤 시작합니다. `arc-sandbox`, `executables` 확장, `resolveRuntimeExecutable`을 맡습니다.
- P3은 P1과 P2가 끝난 뒤 시작합니다. §5, C7을 맡고 `copySecurity`를 씁니다.
- 세 plan은 아래 "공개 계약" 절의 이름을 그대로 씁니다.
- P5는 커밋되는 prebuild 5개 재빌드, `install.cmd`, 필수 tuple·실행 파일 목록(J70), 최종 재생성을 맡습니다. P1은 prebuild 바이너리를 커밋하지 않습니다.

## Global Constraints

- 지원 tuple: `win32-x64`만(D2). Windows build 17763 이상. 미만이면 `ARC_UNSUPPORTED_RUNTIME` "Windows 10 version 1809 (build 17763) or later is required".
- Node.js 22 이상, `NAPI_VERSION=8`.
- macOS 동작 불변(완료 기준 8). darwin/linux JS는 P1에서 새 네이티브 export를 호출하지 않습니다(AJ3). darwin runtime core에는 `native/`가 생기지 않습니다(C12).
- `prebuilds/` 아래 바이너리와 `prebuilds/index.json`은 커밋하지 않습니다(P5). CI 안에서 시험용으로 복사하는 것은 허용합니다(AJ13).
- ROOTS 밖에 새 파일을 만드는 task는 같은 task 안에서 세 곳을 함께 고칩니다(J70): `scripts/update-manifest.mjs:47`, `package.json` `files`, `lib/installer/manifest.mjs` `FIXED`(`:22`).
- 각 plan의 산출물(J72, §17.3)
- in-task: `lib/runtime/*`, `shared/skill/runtime/*`. `src/runtime`을 바꾸는 task가 다시 만듭니다.
- P1 TI: `MANIFEST.sha256`, 설치 baseline, pin을 다시 만듭니다.
- runtime 모듈은 정확히 43개입니다. P1이 추가하는 것은 `host-path`와 `host-native` 2개뿐이고, runtime 쪽 새 코드는 이 두 파일에만 둡니다(AJ20).
- 오류 문구는 spec §11 그대로 씁니다: `Unsafe destination component`, `Path case alias detected: …`, `ARC_NATIVE_UNAVAILABLE`, `ARC_UNSUPPORTED_RUNTIME`.
- C2 금지 규칙: `O_NOFOLLOW`는 `lib/safe-fs/native.mjs`와 `src/runtime/host-native.mts` 밖에 둘 수 없습니다(Δ5).
- `cmd.exe` 래핑 금지. 셸 없이 실행합니다.
- Git 작업(브랜치, 커밋, push, worktree)은 Orchestrator만 합니다. push와 Actions 실행은 사용자 승인 대상입니다.
- Implementer는 각 task `Paths`(Codex bridge `allowedPaths`) 밖을 쓰지 않습니다.
- Windows 테스트 선택 규칙(§12.1): POSIX 전제 케이스는 `test(…, {skip: process.platform==='win32' && '<사유>'})`로 두고, 같은 의도의 win32 케이스를 함께 둡니다.

## Review Focus

1. 대소문자만 다른 이름과 8.3 별칭: `openAt(fd,'FILE.TXT')`(실제 이름 `file.txt`)은 허용하고, `LONGDI~1`처럼 실제 이름과 다른 별칭은 `Unsafe destination component`로 거부해야 합니다. 테스트: T4 `win32 accepts case-only variants and rejects 8.3 aliases`.
2. 구분자가 섞인 경로와 끝 구분자: `c:/Users/x/`는 `{root:'C:\\', parts:['Users','x']}`로 정규화되어야 합니다. 테스트: T2 `win32 normalizes forward slashes, trailing separators and drive case`.
3. 260자를 넘는 경로: 상대 열기 체인은 `MAX_PATH`와 무관하게 동작해야 합니다. 테스트: T4 `win32 relative chain works beyond MAX_PATH`.
4. 비ASCII(한글) 사용자 이름과 파일 이름: UTF-8과 UTF-16 왕복이 손실 없이 되어야 합니다. 테스트: T2 `accepts non-ASCII components`, T4 `win32 round-trips non-ASCII names`.
5. 다른 프로그램이 공유 없이 연 파일: `ERROR_SHARING_VIOLATION`과 `ERROR_LOCK_VIOLATION`은 code `EBUSY`로 나와야 합니다(§5.4가 이 code에 의존). 실패한 순회는 중간 핸들을 닫아야 합니다. 테스트: T4 `win32 maps sharing violation to EBUSY` 및 `failed root traversal releases handles`.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1, T2 | none | — (T1은 별도 probe 브랜치에서 진행해 feature branch 파일과 겹치지 않습니다) |
| B2 | T3, T4, T9 | T3: T1, T2 / T4: T1, T2 / T9: T2 | T3은 T1 분류표와 C11을, T4는 T1 실측 분기·C11·C9 판정을, T9는 T2의 `supportedTuple`과 로더 계약을 씁니다 |
| B3 | T5, T7 | T5: T4 / T7: T3, T4 | T5는 T4의 `openNoFollowFd`를, T7은 T3이 고친 `targets.mjs`와 T4의 win32 Stat `aclDigest`를 씁니다 |
| B4 | T6 | T5 | `host-native.mts`와 in-task `lib/runtime/`을 T5에 이어 고칩니다 |
| B5 | T8 | T4, T6 | 네이티브·gyp·빌드·manifest 파일을 T4에 이어, `host-native.mts`와 `lib/runtime/`을 T6에 이어 고칩니다 |
| B6 | T10 | T8 | in-task `lib/runtime/`·`shared/skill/runtime/`을 T8에 이어 다시 만들고, 완성된 C2 모듈 범위로 금지 규칙을 확정합니다 |
| B7 | TI | T2–T10 | 지연 산출물을 한 번에 다시 만듭니다 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | TI |
| 설치 baseline(rendering, installed-layout) | `npm run update:baselines` | `npm run check:baselines` | TI |
| `tests/node/fixtures/pinned-outputs.json`(`runtime-hash` `:5-11`, pack 목록 `:128` 등 영향 항목) | 항목별 update 문구대로 갱신(runtime-hash는 `node --test tests/node/runtime-versions.test.mjs` 결과 해시) | `node --test tests/node/runtime-versions.test.mjs tests/node/package.test.mjs tests/node/release-artifact.test.mjs` | TI |

in-task 산출물은 다음과 같고, 이 표에 넣지 않습니다.
- `lib/runtime/*`와 `shared/skill/runtime/*`: 테스트가 `lib/runtime`을 import하므로 T2, T5, T6, T8, T10이 각자 다시 만듭니다.
- `tests/node/fixtures/runtime-exports.json`과 `runtime-ts-contract.test.mjs`의 모듈 수: T2가 고칩니다.

**AJ25 (중간 task의 MANIFEST 의존 테스트):** T2–T10은 `MANIFEST.sha256`을 갱신하지 않습니다. 그래서 `verifyPayload`나 MANIFEST를 읽는 테스트가 `Missing entry or hash mismatch`로만 실패하는 것은 deferred 불일치입니다. Tester는 이 테스트를 다음 순서로 판정합니다.
1. 작업 트리를 scratch 디렉터리로 복사합니다.
2. 복사본에서 `node scripts/update-manifest.mjs`를 실행합니다.
3. 같은 테스트를 다시 실행합니다.
4. 원래 작업 트리는 바꾸지 않습니다.

## 공개 계약 (P2·P3·P4가 참조)

모든 runtime 쪽 이름은 `src/runtime/host-native.mts` 또는 `src/runtime/host-path.mts`에 있습니다. lib에서는 `lib/safe-fs/native.mjs`, `lib/safe-fs/path-model.mjs`, `lib/safe-fs/owner.mjs`를 거쳐 씁니다. 두 runtime 모듈은 import할 때 파일을 열지 않습니다. 네이티브 addon은 win32에서 처음 필요할 때만 로드합니다(Δ6).

**C11 — `src/runtime/host-path.mts`** (lib: `lib/safe-fs/path-model.mjs`가 같은 이름을 export)
- `export const hostSep: '/' | '\\'` — `process.platform` 기준.
- `export function hostSepFor(platform: string): '/' | '\\'`
- `export function splitHostPath(absolute: string, platform = process.platform): {root: string, parts: string[]}`
- POSIX: `root:'/'`, `parts = absolute.split('/').filter(Boolean)`. `.`이나 `..`가 있으면 거부합니다.
- win32: `X:\…`만 받습니다. `/`는 `\`로 바꾸고, `root`는 대문자 `X:\`입니다. UNC, `\\?\`, `\\.\`, `\??\`, 드라이브 상대, 비절대 경로는 거부합니다. 각 컴포넌트는 `assertHostComponent`를 거칩니다.
- `export function joinHostPath(root: string, parts: readonly string[], platform = process.platform): string`
- POSIX: `'/' + parts.join('/')`, win32: `root + parts.join('\\')`. `path.join` 결과와 같습니다.
- `export function isWithinHostPath(base: string, candidate: string, platform = process.platform): boolean`
- 두 경로의 root가 같고 candidate parts가 base parts로 시작하면 true입니다(같은 경로도 true). 컴포넌트는 그대로 비교합니다(AJ4).
- `export function isHostRoot(absolute: string, platform = process.platform): boolean`
- `splitHostPath(...).parts.length === 0`이면 true입니다. P2의 J65가 씁니다.
- `export function assertHostComponent(name: string, platform = process.platform): string`
- win32 거부: 빈 문자열, `.`, `..`, `< > : " / \ | ? *`와 코드 0–31, 끝이 `.`이나 공백인 것, 대소문자 무시 `CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]`(확장자와 무관).
- POSIX 거부: 빈 문자열, `.`, `..`, `/`.
- 오류(AJ19)
- runtime 모듈: `Error('Unsafe destination component')`에 `code: 'ARC_UNSAFE_HOST_PATH'`.
- lib 래퍼: 같은 문구의 `TargetConfigurationError`(`lib/installer/target-errors.mjs`, `{cause}`).

**C1 네이티브 export (`arc_safe_fs.node`)**
- 인자의 `fd`는 libuv CRT fd(number)입니다. win32는 내부에서 `uv_get_osfhandle(fd)`로 HANDLE을 얻고, 반환 fd는 `uv_open_osfhandle`로 만듭니다(J74). 대안 X일 때는 T1 결과에 따라 Orchestrator가 이 절을 고칩니다.
- `openRoot(path: string) -> fd`. win32는 걷기 전에 `GetLongPathNameW`로 8.3 짧은 이름을 펼칩니다(J75).
- `openAt(fd, name, dir: 0|1, create: 0|1, exclusive: 0|1, mode: number, write: 0|1) -> fd`
- `mkdir(fd, name, mode) -> 0`, `unlink(fd, name) -> 0`, `rmdir(fd, name) -> 0`
- `rename(srcFd, name, dstFd, newName) -> 0`, `renameExclusive(srcFd, name, dstFd, newName) -> 0`
- `setTimes(fd, atimeNs: bigint, mtimeNs: bigint) -> 0`
- `symlink(fd, name, target: string, kind?: 'file'|'dir'|'junction') -> 0`. POSIX는 `kind`를 무시합니다.
- `readlink(fd, name)`: POSIX는 `string`, win32는 `{target: string, kind: 'file'|'dir'|'junction'}`.
- `readDir(fd) -> string[]`
- `lstat(fd, name) -> Stat`, `fstat(fd) -> Stat`, `sync(fd) -> 0`
- `setPrivate(fd) -> 0`. POSIX는 디렉터리 `0o700`, 파일 `0o600`으로 `fchmod`합니다. win32의 생성 시 지정, 상속, `WRITE_OWNER` 조건은 J77·J78을 따릅니다.
- `aclDigest(fd) -> string`(64자 소문자 hex). POSIX는 `null`.
- `ownerIsCurrentUser(fd) -> boolean`
- `openNoFollowFd(path, flags, mode) -> fd`
- win32 전용
- `currentUserSid() -> string`(AJ1)
- `longPath(path: string) -> string`(J75): 존재하는 가장 긴 앞부분을 `GetLongPathNameW`로 펼치고 나머지 컴포넌트는 그대로 붙입니다. reparse point는 따라가지 않습니다. 앞부분이 하나도 없으면 입력을 그대로 반환합니다.
- `copySecurity(srcFd, dstFd) -> 0`(J66): owner, DACL, DACL 보호 플래그를 복사합니다. owner 설정이 거부되면 `EPERM`입니다.
- 대안 X일 때만: `setReadOnly(fd, readonly: boolean) -> 0`(J67)
- C4: `processTable() -> ProcessEntry[]`, `jobOpen(name) -> Job`(napi external, finalizer가 `CloseHandle`, AJ2), `jobTerminate(job, exitCode = 1) -> 0`, `jobProcessIds(job) -> number[]`
- `Stat`(win32): `{dev, ino, mode, nlink, uid, gid, size, atimeNs, mtimeNs, ctimeNs, birthtimeNs, atimeMs}`은 BigInt입니다. 여기에 `aclDigest: string`, `linkKind: 'file'|'dir'|'junction'|null`이 붙습니다.
- `dev`: 64비트 볼륨 시리얼. `ino`: 128비트 FileId(`napi_create_bigint_words`). `uid`와 `gid`: `0n`. `birthtimeNs`: CreationTime. `ctimeNs`: ChangeTime.
- `mode` 타입 비트: 디렉터리 `0o040000`, 파일 `0o100000`, symlink·junction `0o120000`, 그 밖의 reparse는 `0`.
- `mode` 권한 비트: 파일은 READONLY가 없으면 `0o666`, 있으면 `0o444`이고, 디렉터리는 `0o777`입니다.
- 오류: `Error`에 `code`가 붙습니다. 값은 `ENOENT EEXIST EACCES EPERM ELOOP ENOTDIR EISDIR EINVAL EBADF ENOSPC EXDEV ENOTEMPTY EIO EBUSY`, 그 밖은 `ERR_SAFE_FS`입니다.
- 대응: `ERROR_SHARING_VIOLATION`과 `ERROR_LOCK_VIOLATION` → `EBUSY`, `ERROR_PRIVILEGE_NOT_HELD` → `EPERM`, `STATUS_OBJECT_NAME_COLLISION` → `EEXIST`, `STATUS_DIRECTORY_NOT_EMPTY` → `ENOTEMPTY`.
- 별칭 거부와 금지 컴포넌트는 `EINVAL` code에 메시지 `Unsafe destination component`입니다. 별칭 거부는 `openAt` 계열 이름에만 적용하고, 시작 경로는 J75로 펼칩니다.

**C1 JS (`lib/safe-fs/index.mjs`)**
- `DirectoryHandle.symlink(target, name, kind = 'file')`. 이것만 바뀝니다.
- `DirectoryHandle.readlink(name) -> string`. 모든 OS에서 target 문자열을 반환하고, win32 kind는 `lstat(name).linkKind`로 얻습니다(AJ5).
- `export function descriptorOf(handle): {fd: number, native: object}`(AJ6)
- `openRoot(path, {native})`: win32에서 `splitHostPath`로 검증하고 정규화한 문자열을 넘깁니다.
- `export function expandHostPath(path, {native} = {}) -> string`(J75): win32는 정규화 뒤 `native.longPath`, POSIX는 입력을 그대로 반환하고 네이티브를 불러오지 않습니다.

**C9·C8·C12 로더 — `src/runtime/host-native.mts`** (lib: `lib/safe-fs/native.mjs`)
- `export function hostRuntime(): {platform, arch, node, release, glibc}`
- `export function supportedTuple(runtime = hostRuntime()): string`
- `win32`+`x64` → `'win32-x64'`
- `os.release()`의 세 번째 필드 < 17763 → 위 문구로 `ARC_UNSUPPORTED_RUNTIME`
- `win32`+`arm64` → "Unsupported operating system or CPU"
- 기존 분기는 그대로입니다.
- `export function loadNativeFrom({root, artifactDirectory, runtime = hostRuntime()}): object`
- 동작은 현 `lib/safe-fs/native.mjs:31-54`와 같고, PE 검증(`MZ`, `e_lfanew`의 `PE\0\0`, Machine `0x8664`)이 추가됩니다.
- win32 addon 열기(J62): `fs.lstatSync`로 symlink·junction이면 거부합니다. 이어서 `fs.openSync(path,'r')`로 열고 `fstat` isFile, lstat과의 `ino` 일치, sha256, PE를 검증합니다.
- 실패하면 `code: 'ARC_NATIVE_UNAVAILABLE'`입니다.
- `export function resolveNativeExecutableFrom(id: 'arc-launcher'|'arc-sandbox', {root, artifactDirectory, runtime = hostRuntime()}): string`
- `index.json` `artifacts[tuple].executables[id]`의 `{file, sha256}`을 봅니다. `openNoFollowSync`로 열고 sha256과 헤더(win32는 PE, linux는 ELF, arch 일치)를 검증한 뒤 절대 경로를 반환합니다.
- 레코드가 없으면(darwin 포함) `ARC_NATIVE_UNAVAILABLE`입니다.
- runtime 기본값(AJ23)
- `export function runtimeNativeRoot(): string` — 이 모듈의 디렉터리.
- `export function loadRuntimeNative(): object` — core 배치면 `loadNativeFrom({root: runtimeNativeRoot(), artifactDirectory: 'native'})`, 패키지 배치면 `{root: <패키지 루트>, artifactDirectory: 'prebuilds'}`(J76). 1회 캐시. `resolveRuntimeExecutable`도 같은 규칙입니다.
- `export function resolveRuntimeExecutable(id): string` — 같은 root, `'native'`.
- lib 래퍼(`lib/safe-fs/native.mjs`)
- `loadNative({root = packageRoot, runtime, artifactDirectory = 'prebuilds'} = {})`: 기존 시그니처를 유지합니다.
- `resolveNativeExecutable(id, {root = packageRoot, runtime, artifactDirectory = 'prebuilds'} = {})`
- `hostRuntime`, `supportedTuple`은 re-export합니다.
- `index.json` 레코드(win32-x64): 기존 필드에 다음이 붙습니다.
- `libc: null`
- `compiler`: `cl` 배너 첫 줄
- `sysroot`: `WindowsSDKVersion`
- `deploymentTarget: "windows-10.0.17763"`
- `executables: {"arc-launcher": {file: "arc-launcher.exe", sha256}}`

**C2 — `src/runtime/host-native.mts`** (lib: `lib/safe-fs/native.mjs`가 같은 이름을 export하고 `native`를 `loadNative()`로 지정)
- `export function openNoFollowSync(filename: string, flags: number, mode?: number, options?: {native?, platform?}): number`
- POSIX: `fs.openSync(filename, flags | fs.constants.O_NOFOLLOW, mode)`.
- win32: `splitHostPath`로 검증한 뒤 `native.openNoFollowFd`를 씁니다. 중간 컴포넌트나 마지막 컴포넌트가 reparse point면 `ELOOP`입니다. `O_NONBLOCK`과 `O_DIRECTORY`는 무시합니다.
- `export async function openNoFollow(filename, flags, mode?, options?): Promise<fs.promises.FileHandle | FdHandle>`
- POSIX: `fs.promises.open(filename, flags | O_NOFOLLOW, mode)`. 기존과 같습니다.
- win32: `new FdHandle(openNoFollowSync(...))`(J63).
- `export class FdHandle`
- 멤버: `fd: number`, `read(buffer, offset?, length?, position?) -> Promise<{bytesRead, buffer}>`, `readFile(options?) -> Promise<Buffer|string>`, `write(data, offsetOrPosition?, length?, position?) -> Promise<{bytesWritten, buffer}>`, `writeFile(data, options?) -> Promise<void>`, `stat(options?) -> Promise<fs.Stats|BigIntStats>`(`fs.fstat`과 같음), `sync() -> Promise<void>`, `close() -> Promise<void>`
- 이 목록은 T1 사용처 목록의 합집합으로 확정합니다. 목록 밖 메서드는 정의하지 않으므로 호출하면 `TypeError`입니다.
- `export function fstatIdentity(fd: number, options?): {dev: bigint, ino: bigint, mode: bigint, …}`(AJ24)
- POSIX: `fs.fstatSync(fd, {bigint: true})`. win32: `native.fstat(fd)`.
- dev/ino로 동일성을 비교하는 곳이 씁니다(J15).
- win32 flags 대응:
- 접근: `O_RDONLY` `GENERIC_READ`, `O_WRONLY(1)` `GENERIC_WRITE`, `O_RDWR(2)` 둘 다. `O_APPEND(8)`이면 `FILE_WRITE_DATA` 대신 `FILE_APPEND_DATA`입니다.
- disposition: `O_CREAT|O_EXCL` `FILE_CREATE`, `O_CREAT|O_TRUNC` `FILE_OVERWRITE_IF`, `O_CREAT` `FILE_OPEN_IF`, `O_TRUNC` `FILE_OVERWRITE`, 그 밖은 `FILE_OPEN`.
- 새로 만들었을 때만 `mode`에 C1 mode 대응을 적용합니다.

**C3 — `src/runtime/host-native.mts`(fd 기반)와 `lib/safe-fs/owner.mjs`(fd 또는 safe-fs `Handle`)**
- `currentOwner({real = false, platform, native} = {}): number | string`
- POSIX: `real`이면 `process.getuid()`, 아니면 `process.geteuid()`. win32: `native.currentUserSid()`.
- `isOwnedByCurrentUser(fd, options?): boolean`
- POSIX: `fs.fstatSync(fd).uid === currentOwner()`. win32: `native.ownerIsCurrentUser(fd)`. `TokenUser`일 때만 true입니다(J50).
- `setPrivate(fd, mode?: number, options?): void`
- POSIX: `fs.fchmodSync(fd, mode ?? (디렉터리 ? 0o700 : 0o600))`. win32: `native.setPrivate(fd)`. owner는 `TokenUser`, DACL은 보호하고 ACE는 TokenUser와 SYSTEM의 모든 권한 두 개입니다.
- `aclDigest(fd, options?): string | null`
- `copySecurity(srcFd, dstFd, options?): void`
- win32: `native.copySecurity`. POSIX: `code: 'ARC_UNSUPPORTED_RUNTIME'`을 던집니다(J66).
- READONLY 설정(J67): 대안 X가 아니면 P3이 `fs.fchmodSync(fd, 0o444|0o666)`을 씁니다. 대안 X이면 `setReadOnly(fd, readonly, options?)`가 이 모듈에 추가됩니다.

**C4 — `src/runtime/host-native.mts`** (lib: `lib/safe-fs/native.mjs` re-export)
- `export const JOB_NAME_CONFLICT_EXIT = 0xA4C0`
- `export const LAUNCHER_EXIT = {usage: 0xA4C1, spawn: 0xA4C2, job: 0xA4C3}`(AJ8)
- `export function createJobName({dispatchId} = {}): string`
- `dispatchId`가 있으면 `` `Local\\arc-job-${dispatchId.slice(0,8)}-${hex16}` ``, 없으면 `` `Local\\arc-job-mcp-${hex16}` ``. `hex16`은 `crypto.randomBytes(8)`입니다.
- `export function launcherInvocation({launcher, jobName, noWindow = false, file, args = []}): {file: string, args: string[]}`
- 반환 args: `['--job', jobName, ...(noWindow ? ['--no-window'] : []), '--', file, ...args]`
- `export function processTable(options?): {pid: number, ppid: number, startTime: string, ownerSid: string|null}[]`
- `export function jobOpen(name, options?): Job`, `export function jobTerminate(job, options?): void`, `export function jobProcessIds(job, options?): number[]`
- 위 셋은 win32 전용입니다. 다른 OS에서는 `code: 'ARC_UNSUPPORTED_RUNTIME'`을 던집니다.
- 런처 CLI: `arc-launcher.exe --job <name> [--no-window] -- <file> <args...>`
- 대상의 종료 코드로 끝납니다. 이름이 충돌하면 `0xA4C0`입니다.

**C10 (`lib/installer/targets.mjs`)**
- `metadataOf(stat, platform = process.platform)`: win32는 `aclDigest`를 추가로 담습니다.
- `sameIdentity(a, b, platform = process.platform)`: win32는 `aclDigest`도 비교합니다.
- `export function assertNoCaseAliases(snapshot: Map<string, object|null>, platform = process.platform): void`

**C12 (`lib/installer/runtime-core.mjs`)**
- `buildRuntimeCorePlan({payload, userHome, safeFs, runtime = hostRuntime()})`
- host tuple 산출물을 core `files`에 `native/<tuple>/…`로 넣습니다. 넣는 파일은 payload `prebuilds/index.json`의 `artifacts[tuple]` 레코드에 있는 것뿐입니다(AJ21).
  - win32: `arc_safe_fs.node`와 `executables`의 모든 파일
  - linux: `executables`의 파일만
  - darwin: 없음
- darwin이 아니면 `native/index.json`(`{"artifacts":{"<tuple>":<record>}}`)도 넣습니다.
- tuple 레코드가 없거나 레코드의 파일이 payload에 없으면 `TargetConfigurationError('Runtime core payload is missing native/<tuple>/<file>')`입니다. 단 linux에서 `executables`가 없으면 정상이고 `index.json`만 넣습니다.
- 실행 파일 mode는 `0o700`, 나머지는 `0o600`입니다(AJ22). win32에서는 §5.3을 따릅니다.
- `core.json`은 schema 1과 5개 키를 유지하고, runtimeHash 입력은 그대로 `COOPERATIVE_RUNTIME_MODULES`입니다.
- `inspectCore`는 `native/` 아래에서 `files`에 없는 파일을 발견하면 `invalid`로 판정합니다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| AJ1 | 네이티브 `currentUserSid()` export | C3 `currentOwner` win32(TokenUser SID)를 구현하려면 필요합니다 |
| AJ2 | Job 핸들은 napi external과 finalizer로 닫음 | 닫기 export를 새로 두지 않습니다 |
| AJ3 | P1에서 darwin/linux JS는 새 export를 호출하지 않음. `Handle.sync()`와 `stat()`의 POSIX 경로는 그대로 | 커밋된 구 prebuild(P5 전)와 호환되고 macOS 동작이 그대로입니다. POSIX의 네이티브 `sync` 전환은 P5로 넘깁니다 |
| AJ4 | `isWithinHostPath`는 컴포넌트를 대소문자 그대로 비교 | snapshot 키와 `managedPaths`가 같은 생성 경로에서 나옵니다. win32 별칭은 C10이 막습니다 |
| AJ5 | `DirectoryHandle.readlink`는 문자열을 유지하고, kind는 `lstat().linkKind`로 얻음 | spec C1의 "DirectoryHandle API 불변"을 지킵니다 |
| AJ6 | `index.mjs`에 `descriptorOf(handle)` export | `owner.mjs`가 `Handle`의 fd를 얻는 데 필요합니다 |
| AJ8 | 런처 실패 종료 코드: `0xA4C1` 인자, `0xA4C2` 생성 실패, `0xA4C3` Job 설정·할당 실패(멈춘 자식 종료) | spec은 `0xA4C0`만 정했습니다 |
| AJ9 | win32 symlink는 플래그 `2`를 항상 붙임 | 개발자 모드가 꺼져 있으면 무시되어 spec과 결과가 같습니다 |
| AJ10 | win32 `openAt`에서 타입이 맞지 않으면 `EINVAL` "Unexpected file type" | 기존 POSIX 결과(`binding.c:62`)와 맞춥니다 |
| AJ11 | win32 `unlink`가 실제 디렉터리를 만나면 `EISDIR`. `rmdir`가 reparse나 파일을 만나면 `ENOTDIR` | POSIX 의미와 맞춥니다 |
| AJ12 | `setPrivate`, `aclDigest`, `copySecurity`는 같은 객체를 `NtCreateFile`(RootDirectory=핸들, 빈 이름)로 `WRITE_DAC\|WRITE_OWNER\|READ_CONTROL` 재열기 | 순회 핸들에 쓰기 권한을 주지 않습니다. T1 P-5로 실측합니다 |
| AJ13 | Windows CI job은 빌드한 `build/native/win32-x64`를 작업 공간의 `prebuilds/`에 복사하고 index 레코드를 병합한 뒤 테스트(커밋 없음) | 기본 `loadNative()`를 쓰는 테스트가 win32에서 돌게 합니다 |
| AJ14 | P1 신규 테스트 파일 이름은 `tests/node/safe-fs*.test.mjs`. CI job은 glob으로 실행 | 뒤 task가 workflow를 고치지 않아도 됩니다(`run-suites.mjs`는 자동 포함, Q4) |
| AJ15 | `inspectPath` 옵션에 `platform = process.platform` 추가 | 가짜 `safeFs`로 win32 순회를 macOS에서 테스트합니다 |
| AJ16 | `global-config.mjs:155` 표시 경로는 `'~' + hostSep + 나머지` | darwin 결과는 그대로입니다 |
| AJ17 | `build-native.mjs` digest 입력에 P1은 `binding_win.c`(T4), `launcher_win.c`(T8)만 추가 | `sandbox_linux.c`는 P4가 추가합니다 |
| AJ18 | gyp 정의 `_WIN32_WINNT=0x0A00`, `NTDDI_VERSION=0x0A000006`, 링크 `advapi32.lib bcrypt.lib`, `ntdll`은 `GetProcAddress` | C9 최소 build와 W10을 따릅니다 |
| AJ19 | runtime `host-path`는 `code:'ARC_UNSAFE_HOST_PATH'` Error, lib 래퍼가 `TargetConfigurationError`로 변환 | runtime은 `lib/installer`를 import할 수 없고, `instanceof` 대상 클래스는 하나여야 합니다 |
| AJ20 | runtime 쪽 C2, C3(fd), C4 JS, 로더를 모두 `host-native.mts`에 둠 | 모듈 수가 43으로 고정되어 있고(Δ6), C2 모듈 정의(Δ5)와 맞습니다 |
| AJ21 | C12는 payload index 레코드에 있는 산출물만 복사 | 레코드가 생기기 전(P4·P5)에 linux 설치가 실패하지 않게 합니다 |
| AJ22 | C12 실행 파일 mode는 `composeStaticArcSkillTree` 결과 엔트리의 `mode`를 `0o700n`으로 덮어씀 | `superpowers.mjs`를 바꾸지 않습니다 |
| AJ23 | `runtimeNativeRoot`, `loadRuntimeNative`, `resolveRuntimeExecutable` 편의 export | P2와 P4가 root를 반복해 계산하지 않게 합니다 |
| AJ24 | `fstatIdentity(fd)` export | J15 동일성 비교를 OS마다 한 함수로 처리합니다 |
| AJ25 | 중간 task의 MANIFEST 불일치 판정 절차(Deferred Artifacts 절) | J72의 TI 일괄 재생성과 중간 검증을 함께 지킵니다 |

---

### Task 1 (T1): 실측(§14 #11, #15)과 C11·C2 분류(§14 #14, #16)

**Files:**
- Create(probe 브랜치 `ci/windows-probe-p1`에만 둠. Orchestrator가 별도 worktree로 만들고, feature branch에는 커밋하지 않음): `probe/win32/binding.gyp`, `probe/win32/probe.c`, `probe/win32/launcher_probe.c`, `probe/win32/run.mjs`, `.github/workflows/win32-probe.yml`
- 결과 기록: Orchestrator가 이 plan의 "T1 결과" 절을 고칩니다.

**Parallel:**
- Batch: B1
- After: none
- Paths: probe worktree의 `probe/win32/`, `.github/workflows/win32-probe.yml`
- Shared: none
- Serial reason: none

**Interfaces:**
- Produces:
- 실측 판정 P-1–P-7.
- C11 분류표 확정본. T3이 씁니다.
- C2 사용처 분류 확정본(`verification.mts:302` 포함). T10이 씁니다.
- `FdHandle` 메서드 합집합. T5가 씁니다.
- dev/ino 비교 사용처. T10이 씁니다.
- runtime 버전 문자열 규칙 판정. T2가 씁니다.

- [ ] **Step 1: probe addon과 런처를 작성합니다**
- `probe/win32/binding.gyp`는 T4의 `binding.gyp`와 같은 `OS=="win"` 구조로 씁니다(addon 타깃과 `/SUBSYSTEM:WINDOWS` 실행 파일 타깃).
- `_countof`를 쓰지 않습니다(5차 LNK2019). 배열 길이는 `sizeof(a)/sizeof(a[0])`로 셉니다.
- `node-gyp rebuild`만 씁니다(1차 MSB4126 회피).
- [ ] **Step 2: `run.mjs`가 아래 항목을 측정해 `probe-result.json`으로 출력하게 합니다**
- P-1(C2, J74): `NtCreateFile`로 연 파일 HANDLE → `uv_open_osfhandle` → fd.
  - 단언: `fs.writeSync`, `fs.readSync`, `fs.fstatSync`(`isFile()`), `fs.closeSync`가 성공합니다.
  - 단언(J67): `fs.fchmodSync(fd,0o444)`가 READONLY를 설정하고 `0o666`이 해제합니다.
  - 디렉터리 HANDLE fd도 `fs.closeSync`가 성공하고, `uv_get_osfhandle(fd)`가 원래 HANDLE을 돌려줍니다.
- P-2(C1·C11 8.3):
  - 준비: `LongDirectoryName`을 만들고 `GetShortPathNameW`로 별칭을 얻습니다. 별칭이 없으면 `fsutil file setshortname <path> LONGDI~1`로 만듭니다. `fsutil 8dot3name query C:` 결과도 기록합니다.
  - 단언: 부모 핸들 상대로 별칭을 열면 `FileNormalizedNameInfo`의 마지막 컴포넌트가 `LongDirectoryName`입니다.
  - 단언: `LONGDIRECTORYNAME`로 열면 대소문자 무시 비교에서 같습니다.
  - `FileNameInfo`로도 같은 측정을 합니다.
- P-3(junction): 부모 핸들 상대로 디렉터리를 만들고 `FSCTL_SET_REPARSE_POINT`(mount point)를 설정합니다. 단언: `FSCTL_GET_REPARSE_POINT` tag가 `0xA0000003`이고, `FILE_OPEN_REPARSE_POINT`로 열면 `FILE_ATTRIBUTE_REPARSE_POINT`가 보입니다.
- P-4(W-S2 재확인): READONLY 파일에 disposition `0x13`, REPLACE rename `0x41`이 성공합니다. 부모 디렉터리 핸들(share `0x7`)을 보유한 채 내부 rename과 delete가 성공합니다.
- P-5(AJ12, J66):
  - 빈 이름 상대 재열기에 `WRITE_DAC|WRITE_OWNER|READ_CONTROL`이 성공합니다.
  - 보호된 DACL을 `SetSecurityInfo`로 설정할 수 있고, `GetSecurityInfo(OWNER)`가 `TokenUser`와 같습니다.
  - 원본의 owner, DACL, 보호 플래그를 다른 파일로 복사할 수 있습니다.
- P-6(빌드): addon과 launcher 타깃이 node-gyp로 빌드됩니다.
- P-7(§14 #15): 디렉터리 A에 addon 사본과 다른 파일을 둡니다. 자식 프로세스 1이 `require`로 addon을 로드한 채 대기합니다. 그동안 프로세스 2가 다음을 시도하고 결과(성공, 또는 `EBUSY`/`EPERM`)를 기록합니다.
  - (a) A 전체를 이웃 디렉터리로 POSIX-semantics rename
  - (b) A 안의 addon 파일 unlink(`0x13`)
  - (c) 새 A로 교체한 뒤 이전 트리 삭제
- [ ] **Step 3: workflow `win32-probe.yml`을 씁니다**
- 트리거: `push`, 브랜치 `ci/windows-probe-p1`. runner: `windows-2025`.
- 단계: Node 22, `npm ci --ignore-scripts`, vswhere+vcvarsall x64, `node probe/win32/run.mjs`, `upload-artifact`.
- [ ] **Step 4: Orchestrator가 probe 브랜치를 push하고 run을 기록합니다(사용자 승인). 결과를 받은 뒤 원격 브랜치를 지웁니다(사용자 승인)**
- [ ] **Step 5: 로컬 분류**
- C11 grep
  - 대상 디렉터리: `lib/installer`, `lib/management`, `lib/mcp`, `lib/safe-fs`.
  - spec 패턴: `split\('/'\)`, `\+ ?'/'`, `'/' ?\+`, `openRoot\('/'\)`, `` `\$\{[^`]*\}/ ``.
  - 보강 패턴: `\+ ?'/[^']`, `startsWith\([^)]*'/'`, `path\.relative\([^)]*\)[^;]*split\('/'\)`, `openRoot\(`.
  - 긴 줄이 생략된 결과(`manifest.mjs:25,56`, `plan.mjs:32`, `transaction.mjs:94`, `superpowers.mjs:102,137`)는 해당 줄을 직접 읽어 분류합니다.
  - 결과로 아래 잠정표를 확정합니다.
- C2 분류(§14 #16)
  - `src/runtime/verification.mts:302`를 동기, 비동기, `readFile` flag 중 하나로 분류합니다.
  - 비동기 13곳과 `readFile` 2곳이 반환 handle에서 호출하는 메서드를 모두 모아 `FdHandle` 합집합을 냅니다. `role-routing:47,143`과 `tool-access:833`의 `fs`/`io` 객체 종류도 확인합니다.
  - 열린 handle이나 fd의 `dev`/`ino`를 비교하는 사용처를 목록으로 남깁니다.
- runtime 버전: `bootstrap.mts:25` `cooperative-9`를 모듈 추가 때 올리는 규칙이 있는지 확인합니다. 근거는 `git log -S 'cooperative-' -- src/runtime/bootstrap.mts`와 `runtime-versions.test.mjs`입니다.

**잠정 C11 분류표 (작성 시점 grep 결과. T1이 확정)**

| 위치 | 코드 | 분류 | 처리(T3) |
|---|---|---|---|
| `lib/installer/targets.mjs:30-35` | `absolute.split('/')`, `openRoot('/')`, `current+='/'+name` | 호스트 | `splitHostPath`, `openRoot(root)`, `joinHostPath` |
| `lib/installer/targets.mjs:53` | `absolute+'/'+name` | 호스트 | `joinHostPath(root, [...parts, name])` |
| `lib/installer/transaction.mjs:28` | `path.dirname` 재열기 | 호스트(spec) | C11 |
| `lib/installer/transaction.mjs:31-33` | `split('/')`, `openRoot('/')`, `prefix+='/'+name` | 호스트 | C11 |
| `lib/installer/transaction.mjs:66,78` | tree 키 | 논리 | 유지 |
| `lib/installer/transaction.mjs:94` | (긴 줄) | T1 확인 | — |
| `lib/installer/transaction.mjs:104` | `filename.startsWith(root+'/')` | 호스트 | `isWithinHostPath(root, filename)` |
| `lib/installer/role-routing.mjs:194-196` | `openRoot('/')`, `home.split('/')`, `filename+='/'+name` | 호스트 | C11 |
| `lib/installer/uninstall.mjs:16` | `filename.startsWith(arc+'/')` | 호스트 | `isWithinHostPath` |
| `lib/installer/uninstall.mjs:17` | `path.relative(arc,filename).split('/')` | 호스트(win32에서 `\`) | `splitHostPath(filename).parts.slice(splitHostPath(arc).parts.length)` |
| `lib/installer/uninstall.mjs:21` | `arc+'/references/superpowers/'+skill` | 호스트 | `joinHostPath` |
| `lib/installer/stage-cleanup.mjs:26,37` | `absolute+'/'+child`, `area.path+'/'+name` | 호스트 | `joinHostPath` |
| `lib/installer/plan.mjs:32` | (긴 줄) | T1 확인 | — |
| `lib/installer/plan.mjs:106` | `overlaps` 접두 비교 | 호스트 | `isWithinHostPath(a,b) \|\| isWithinHostPath(b,a)` |
| `lib/installer/global-config.mjs:155` | `home+'/skills/arc/SKILL.md'`, `startsWith(userHome+'/')` | 호스트(표시) | `joinHostPath`, `isWithinHostPath`, AJ16 |
| `lib/installer/runtime-core.mjs:36,51` | core 상대 키 | 논리 | 유지(C12는 `native/<tuple>/…` 논리 키) |
| `lib/installer/manifest.mjs`, `superpowers.mjs`, `skill-sources.mjs`, `ui-skills.mjs`, `package-references.mjs:16` | 패키지·payload 키 | 논리(spec) | 유지. `superpowers.mjs:45`의 `absolute`가 호스트 경로인지는 T1이 확인 |
| `lib/installer/mcp-service.mjs:76` | launchd 서비스 라벨 | 경로 아님 | 유지 |
| `lib/management/mcp.mjs:80,109,116` | 패키지 상대 키 | 논리 | 유지 |
| `lib/installer/acquisition.mjs` | 메인테이너 전용 | 범위 밖 | 유지 |
| `lib/safe-fs`, `lib/mcp` | 검색 결과 없음 | — | T1 확인 |

**분기 (spec C1·C2, §14 #11·#15)**
- P-1 fd 동작이 실패하면 대안 X로 갑니다.
- Orchestrator가 공개 계약 C1·C2·C3과 T4·T5·T6·T10을 고칩니다.
- 네이티브에 `read(fd, buffer, offset, length, position)`, `write(fd, buffer, offset, length, position)`, `close(fd)`, `setReadOnly(fd, readonly)`를 추가합니다.
- win32 `FileHandle.read`, `write`, `close`, finalizer, `FdHandle`이 이것을 씁니다.
- 고친 plan은 다시 승인을 받은 뒤 T4에 들어갑니다.
- P-1의 `fchmodSync`만 실패하면 J67에 따라 `setReadOnly`만 추가합니다.
- P-2에서 `FileNormalizedNameInfo`가 실패하고 `FileNameInfo`가 통과하면 `FileNameInfo`를 씁니다. 둘 다 실패하면 8.3 항목을 hold하고 P1을 멈춥니다(spec).
- P-3 또는 P-4가 실패하면 해당 항목을 hold하고 P1을 멈춥니다(spec).
- P-5가 실패하면 Orchestrator에 반환해 결정을 받습니다. T4의 C3 export와 T6은 hold합니다.
- P-6이 실패하면 probe 도구를 고쳐서 다시 실행합니다.
- P-7(a)–(c)에서 교체가 거부되면 J20·§5.4 롤백 경로가 적용된다고 기록합니다. 롤백 안내는 P3 §5.4가 맡습니다. P1은 T9 설계를 바꾸지 않습니다.

**완료 기준:**
- P-1–P-7 각각의 판정과 run ID가 plan에 기록되어 있습니다.
- 두 분류표에 "T1 확인" 행이 남지 않습니다.
- `FdHandle` 합집합, dev/ino 사용처, runtime 버전 판정이 있습니다.

**관련 테스트:** 없음(측정 task). **Tester:** 필요 없음. 증거는 probe artifact입니다.

---

### Task 2 (T2): runtime 모듈 `host-path`(C11)와 `host-native`(C9, PE, C8 검증, C12 로더), lib 래퍼, 모듈 수 43

**Files:**
- Create: `src/runtime/host-path.mts`, `src/runtime/host-native.mts`, `lib/safe-fs/path-model.mjs`, `tests/node/safe-fs-path-model.test.mjs`
- Modify:
- `lib/safe-fs/native.mjs`: `loadNative`와 `supportedTuple`을 래퍼·re-export로 바꿉니다.
- `src/runtime/bootstrap.mts`: `COOPERATIVE_RUNTIME_MODULES`에 `host-native.mjs`, `host-path.mjs`를 추가합니다.
- `lib/installer/runtime-assets.mjs`(`:3-44`): `lib/runtime/host-native.mjs`, `lib/runtime/host-path.mjs`를 정렬 위치에 추가합니다.
- `lib/installer/manifest.mjs`(`:62`): 필수 목록에 `lib/safe-fs/path-model.mjs`를 추가합니다(Δ13).
- `tests/node/native-loader.test.mjs`
- `tests/node/runtime-ts-contract.test.mjs`(`:10-12`의 41 → 43)
- `tests/node/runtime-assets.test.mjs`(`:7-16` `expectedPaths`에 두 모듈 경로 추가, 실행 중 개정)
- `tests/node/fixtures/runtime-exports.json`
- 생성물(in-task, `node scripts/build.mjs`): `lib/runtime/`, `shared/skill/runtime/`

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/host-path.mts`, `src/runtime/host-native.mts`, `src/runtime/bootstrap.mts`, `lib/safe-fs/path-model.mjs`, `lib/safe-fs/native.mjs`, `lib/installer/runtime-assets.mjs`, `lib/installer/manifest.mjs`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/safe-fs-path-model.test.mjs`, `tests/node/native-loader.test.mjs`, `tests/node/runtime-ts-contract.test.mjs`, `tests/node/runtime-assets.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `lib/runtime/`·`shared/skill/runtime/` (in-task), `MANIFEST.sha256` (deferred), `tests/node/fixtures/pinned-outputs.json` (deferred)
- Serial reason: none

**Interfaces:**
- Consumes: `TargetConfigurationError`(`lib/installer/target-errors.mjs`, lib 래퍼만)
- Produces: 공개 계약 C11 전부와 "C9·C8·C12 로더" 전부. C2·C3·C4는 이후 task가 같은 모듈에 추가합니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**
- `safe-fs-path-model.test.mjs`. 모두 `platform` 인자로 주입하므로 macOS에서 실행됩니다.
  - `posix split and join match existing behavior`
    - `splitHostPath('/a//b/','darwin')`가 `{root:'/',parts:['a','b']}`
    - `joinHostPath('/',['a','b'],'darwin')==='/a/b'`, `joinHostPath('/',[],'darwin')==='/'`
    - `/a/../b` → throws `/Unsafe destination component/`
  - `win32 normalizes forward slashes, trailing separators and drive case`
    - `splitHostPath('c:/Users/x/','win32')`가 `{root:'C:\\',parts:['Users','x']}`
    - `joinHostPath('C:\\',['Users','x'],'win32')`가 `path.win32.join('C:\\Users','x')`와 같음
  - `win32 rejects UNC, device and drive-relative forms`
    - `\\\\server\\share\\a`, `\\\\?\\C:\\a`, `\\\\.\\C:\\a`, `\\??\\C:\\a`, `C:foo`, `foo\\bar` 각각 lib 래퍼에서 throws `{name:'TargetConfigurationError', message:'Unsafe destination component'}`
    - runtime 모듈(`lib/runtime/host-path.mjs`)에서는 `{code:'ARC_UNSAFE_HOST_PATH'}`
  - `win32 rejects forbidden components`
    - `a:b`, `a<b`, `a"b`, `a|b`, `a?b`, `a*b`, `a\u0001b`, `name.`, `name `, `CON`, `con.txt`, `Lpt9`, `COM1.log`, `.`, `..` 각각 거부
    - `CONSOLE`, `COM0`, `LPT10`은 허용
  - `accepts non-ASCII components`: `splitHostPath('C:\\Users\\홍길동\\.claude','win32').parts[1]==='홍길동'`
  - `isWithinHostPath is component-exact`
    - 참: `('/a','/a')`, `('/a','/a/b')`
    - 거짓: `('/a','/ab')`
    - 참: `('C:\\Users\\x','C:\\Users\\x\\y','win32')`
    - 거짓: `('C:\\Users\\x','D:\\Users\\x\\y','win32')`
  - `isHostRoot detects drive and posix roots`: `isHostRoot('C:\\','win32')`, `isHostRoot('/','darwin')`는 true. `isHostRoot('C:\\Users','win32')`는 false.
- `native-loader.test.mjs`
  - `win32 x64 maps to win32-x64`: `supportedTuple({platform:'win32',arch:'x64',node:'22.0.0',release:'10.0.17763'})==='win32-x64'`
  - `Windows before build 17763 is rejected`: `release:'10.0.17134'` → `{code:'ARC_UNSUPPORTED_RUNTIME', message:'Windows 10 version 1809 (build 17763) or later is required'}`
  - `win32 arm64 keeps the generic message`
  - `:82` 기존 단언을 바꿉니다. `{platform:'win32',arch:'x64',node:'22.0.0'}`(release 없음)은 build 판정에서 `ARC_UNSUPPORTED_RUNTIME`이 그대로 나옵니다.
  - `PE header is verified for win32 artifacts`
    - fixture index의 `win32-x64` 레코드(`release:'10.0.26100'` 주입)에서 `MZ`만 있는 바이트, Machine `0x014c`인 바이트 → `/Invalid native PE binary/`, code `ARC_NATIVE_UNAVAILABLE`
    - 해시가 다르면 → `/hash mismatch/`
  - `loadNativeFrom reads a runtime native directory`: 임시 root에 `native/index.json`과 host tuple 바이너리를 둡니다. `loadNativeFrom({root, artifactDirectory:'native'})`가 `loadNative({root, artifactDirectory:'native'})`와 같은 오류와 성공 결과를 냅니다.
  - `resolveNativeExecutableFrom rejects missing, tampered and wrong-format executables`
    - darwin tuple: `ARC_NATIVE_UNAVAILABLE`
    - linux 레코드에 PE 바이트, 해시 불일치: 각각 `ARC_NATIVE_UNAVAILABLE`
    - 올바른 ELF fixture: 절대 경로 반환
    - 이 단계에서 `openNoFollowSync`는 T5 전이라 POSIX `fs.openSync(…|O_NOFOLLOW)`를 모듈 내부 헬퍼로 씁니다. T5가 C2로 대체합니다.
- `runtime-ts-contract.test.mjs`
  - 41을 43으로 바꿉니다.
  - `host-native has no import-time file access`: 자식 프로세스에서 `fs.openSync`, `readFileSync`, `openSync`를 감싸 호출을 세는 상태로 `lib/runtime/host-native.mjs`를 import합니다. 단언: 호출 수 0.
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/safe-fs-path-model.test.mjs tests/node/native-loader.test.mjs tests/node/runtime-ts-contract.test.mjs` → FAIL
- [ ] **Step 3: 구현합니다**
- `host-path.mts`: 공개 계약 C11. 장치 이름은 `/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i`로 판정합니다.
- `host-native.mts`: 공개 계약 "C9·C8·C12 로더". 기존 `lib/safe-fs/native.mjs:9-54` 로직을 옮기고, PE와 J62를 추가합니다.
- lib 래퍼
  - `path-model.mjs`: `../runtime/host-path.mjs`를 감싸 AJ19 변환을 합니다.
  - `native.mjs`: `loadNative`가 `loadNativeFrom({root: packageRoot, …})`를 부르게 하고, `resolveNativeExecutable`, `hostRuntime`, `supportedTuple`을 re-export합니다.
- 모듈 목록 세 곳과 `runtime-exports.json`(두 모듈의 export 이름)을 고칩니다. `runtime-exports.json`은 생성 스크립트가 없어 수동으로 고칩니다(Q2).
- `bootstrap.mts:25` 버전은 T1 판정을 따릅니다. 판정 전 기본값은 유지입니다.
- `node scripts/build.mjs`를 실행합니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- `node scripts/build-mcp.mjs --check && node scripts/update-runtime-assets.mjs --check`
- `node --test tests/node/safe-fs-path-model.test.mjs tests/node/native-loader.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-core.test.mjs tests/node/safe-fs.test.mjs tests/node/manifest.test.mjs` → PASS. `manifest`는 AJ25로 판정합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트(이유):**
- `safe-fs-path-model`, `native-loader`: 새 계약입니다.
- `runtime-ts-contract`, `runtime-assets`: 모듈 수와 목록입니다.
- `runtime-core`: `COOPERATIVE_RUNTIME_MODULES` 변경입니다.
- `safe-fs`: `loadNative` 래퍼입니다.
- `manifest`: 필수 목록입니다.

**고정 소비자:**
- `native-loader.test.mjs:82`(기대값 변경)
- `runtime-exports.json`, `runtime-ts-contract.test.mjs:10-12`, `runtime-assets.test.mjs:7-16`(in-task)
- `pinned-outputs.json:5-11` runtime-hash(deferred, TI)
- `MANIFEST.sha256`(deferred)

**Tester:** 로컬 macOS.

---

### Task 3 (T3): installer 호스트 경로 지점에 C11 적용

**Files:**
- Modify:
- `lib/installer/targets.mjs`(`:29-53`, `inspectPath` 옵션 `platform` AJ15)
- `lib/installer/transaction.mjs`(`:28,31-33,104`)
- `lib/installer/role-routing.mjs`(`:194-196`)
- `lib/installer/uninstall.mjs`(`:16-17,21`)
- `lib/installer/stage-cleanup.mjs`(`:26,37`)
- `lib/installer/plan.mjs`(`:106` + T1 결과)
- `lib/installer/global-config.mjs`(`:155`)
- T1이 "호스트"로 확정한 추가 지점
- Test: `tests/node/targets.test.mjs`

**Parallel:**
- Batch: B2
- After: T1, T2
- Paths: 위 Modify 파일, T1 추가 지점 파일, `tests/node/targets.test.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: T1 분류표가 수정 지점을 확정하고, T2 C11 API(`lib/safe-fs/path-model.mjs`)를 씁니다.

**Interfaces:**
- Consumes: T2 `splitHostPath`, `joinHostPath`, `isWithinHostPath`, `hostSep`
- Produces: `inspectPath(safeFs, absolute, {…, platform = process.platform})`. snapshot 키는 `joinHostPath`로 만든 것입니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**(가짜 `safeFs`)
- `win32 inspection walks from the drive root by component`
  - `inspectPath(fake,'C:\\Users\\x\\.claude\\CLAUDE.md',{kind:'file',platform:'win32'})`
  - `fake.openRoot` 호출 인자는 `['C:\\']`
  - lstat 이름 순서는 `['Users','x','.claude','CLAUDE.md']`
  - snapshot 키가 `path.win32.join('C:\\Users\\x','.claude','CLAUDE.md')`와 같습니다.
- `win32 inspection rejects UNC before opening`: `TargetConfigurationError`, `openRoot` 호출 0회
- `posix inspection is unchanged`: 기존 케이스를 그대로 둡니다.
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/targets.test.mjs` → FAIL
- [ ] **Step 3: 분류표의 "호스트" 행을 C11 API로 바꿉니다.** "논리" 행은 바꾸지 않습니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- `node --test tests/node/targets.test.mjs tests/node/transaction.test.mjs tests/node/transaction-drift.test.mjs tests/node/transaction-readonly.test.mjs tests/node/uninstall.test.mjs tests/node/global-config.test.mjs tests/node/recovery.test.mjs tests/node/role-routing-install.test.mjs tests/node/install.test.mjs tests/node/shell-completion.test.mjs` → PASS. darwin 기대값은 바뀌지 않고, MANIFEST 의존 실패는 AJ25로 판정합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트(이유):**
- `targets`, `transaction*`, `uninstall`, `recovery`: 직접 수정한 모듈입니다.
- `global-config`: `:155`입니다.
- `role-routing-install`: `:194`입니다.
- `install`, `shell-completion`: `inspectPath` 소비자입니다.
- `plan.mjs`와 `stage-cleanup.mjs`의 importer는 Tester가 Task mode로 고릅니다.

**고정 소비자:** 설치 baseline(TI). **Tester:** 로컬 macOS. win32는 T7 이후 CI의 `targets.test.mjs`에서 확인합니다.

---

### Task 4 (T4): C1 Windows 바인딩, POSIX 추가 export, C3 네이티브, 빌드 스크립트, CI Windows job

**Files:**
- Create: `native/binding_win.c`, `tests/node/safe-fs-win32.test.mjs`
- Modify:
- `native/binding.c`, `native/binding.gyp`, `scripts/build-native.mjs`, `lib/safe-fs/index.mjs`, `.github/workflows/native-prebuilds.yml`
- `tests/node/safe-fs.test.mjs`, `tests/node/native-loader.test.mjs`(J62 win32 케이스)
- J70: `scripts/update-manifest.mjs:47`, `package.json` `files`, `lib/installer/manifest.mjs` `FIXED`(`:22`)에 `native/binding_win.c`를 추가합니다.
- Fixture와 고정값: `tests/node/native-readdir.test.mjs`(`binding.c` 실행), `tests/node/fixtures/no-fsync.mjs`(`sync` prototype 대체)

**Parallel:**
- Batch: B2
- After: T1, T2
- Paths: `native/binding_win.c`, `native/binding.c`, `native/binding.gyp`, `scripts/build-native.mjs`, `lib/safe-fs/index.mjs`, `.github/workflows/native-prebuilds.yml`, `scripts/update-manifest.mjs`, `package.json`, `lib/installer/manifest.mjs`, `tests/node/safe-fs.test.mjs`, `tests/node/safe-fs-win32.test.mjs`, `tests/node/native-loader.test.mjs`, `tests/node/native-readdir.test.mjs`, `tests/node/fixtures/no-fsync.mjs`
- Shared: `MANIFEST.sha256` (deferred), `tests/node/fixtures/pinned-outputs.json` (deferred, pack 목록)
- Serial reason: T1 실측 분기(fd 방식, 실제 이름 API, P-5)가 구현 방식을 정합니다. T2의 C11·C9·PE 로더와 `manifest.mjs`·`native-loader.test.mjs`를 이어서 씁니다.

**Interfaces:**
- Consumes: T2 `splitHostPath`, `assertHostComponent`, `supportedTuple`, `loadNative`
- Produces:
- 공개 계약 "C1 네이티브 export". C4 export는 제외하고, `currentUserSid`와 `copySecurity`, 그리고 대안 X일 때 `setReadOnly`를 포함합니다.
- 공개 계약 "C1 JS".
- CI `windows` job. 이후 task의 `tests/node/safe-fs*.test.mjs`를 glob으로 실행합니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**
- `tests/node/safe-fs-win32.test.mjs`. 파일 전체에 `{skip: process.platform!=='win32'}`를 겁니다. 네이티브는 `loadNative({artifactDirectory:'build/native'})`입니다.
  - `win32 exports the twelve base and added functions`: 12개와 `fstat sync setPrivate aclDigest ownerIsCurrentUser currentUserSid copySecurity openNoFollowFd longPath`가 모두 함수
  - `win32 relative open rejects symlink and junction leaves with ELOOP`
  - `win32 openRoot rejects reparse components`
  - `win32 accepts case-only variants and rejects 8.3 aliases`: 별칭 열기 → `{code:'EINVAL', message:/Unsafe destination component/}`
  - `win32 openRoot expands 8.3 start paths`(J75): 짧은 이름이 있는 디렉터리를 `GetShortPathName`과 같은 별칭 경로(`fsutil` 없이 `cmd /c for %I in ("<path>") do @echo %~sI`)로 `openRoot` → 성공하고 `fstat` ino가 긴 경로로 연 것과 같음. 짧은 이름이 없는 볼륨이면 `t.skip('8.3 names disabled')`
  - `win32 longPath expands the existing prefix only`: `<short>\\missing\\leaf` → `<long>\\missing\\leaf`, junction 컴포넌트는 그대로 유지
  - 테스트 fixture 루트는 `fs.realpathSync.native(os.tmpdir())`에서 만듭니다(runner `TEMP`가 `RUNNER~1`, CI run 51001801551).
  - `win32 deletes and replaces READONLY entries`
  - `win32 held directory handle does not block its own rename`
  - `win32 creates and reads a junction through the parent handle`: `{kind:'junction'}`, `linkKind==='junction'`, 타입 `0o120000n`
  - `win32 file symlink verifies parent identity and target`: `kind:'file'`
  - `win32 stat has 64-bit dev, 128-bit ino and acl digest`: `aclDigest`는 `/^[a-f0-9]{64}$/`, `uid===0n`
  - `win32 sync flushes a directory handle`
  - `win32 renameExclusive reports EEXIST`
  - `win32 relative chain works beyond MAX_PATH`
  - `win32 round-trips non-ASCII names`
  - `win32 maps sharing violation to EBUSY`
  - `failed root traversal releases handles`: 없는 컴포넌트에 `openRoot` 10000회 → 매번 `ENOENT`
  - `uv_open_osfhandle fd works with node fs`
  - `win32 copySecurity copies owner, DACL and protection`: `setPrivate`한 원본 → 새 대상에 `copySecurity` → `aclDigest`가 같음
- `safe-fs.test.mjs`
  - POSIX 전제 케이스(FIFO, Unix socket, mode 비트)에 `{skip: process.platform==='win32' && '<사유>'}`를 붙입니다.
  - `posix added exports match lstat shape`(POSIX만, `build/native`): `fstat` 키 집합이 `lstat`과 같고, `aclDigest(fd)===null`, `ownerIsCurrentUser(fd)===true`. `setPrivate` 뒤 파일 mode는 `0o600`. `openNoFollowFd(link)`는 `ELOOP`.
- `native-loader.test.mjs`
  - `win32 rejects a reparse addon path`(win32만): `prebuilds/win32-x64/arc_safe_fs.node`를 다른 위치를 가리키는 symlink로 바꾼 fixture → `ARC_NATIVE_UNAVAILABLE`(J62)
- [ ] **Step 2: 실행해 실패를 확인합니다**
- 로컬: `node scripts/build-native.mjs --tuple darwin-$(node -p process.arch) --output build/native/darwin-$(node -p process.arch) && node --test tests/node/safe-fs.test.mjs` → 새 POSIX 케이스 FAIL. `build/`는 `.gitignore` 대상입니다(Q6).
- [ ] **Step 3: 구현합니다**
- `native/binding.c`
  - stat 객체 생성을 `static napi_value stat_object(napi_env, const struct stat*)`로 묶습니다.
  - `fstat`, `sync`, `setPrivate`, `aclDigest`(null), `ownerIsCurrentUser`, `openNoFollowFd`(`O_NOFOLLOW|O_CLOEXEC`)를 export 표에 추가합니다.
  - `symlink`는 인자 4개를 받고 4번째를 무시합니다.
  - 전체를 `#ifndef _WIN32`로 감쌉니다.
- `native/binding_win.c`: 공개 계약과 spec C1 표대로 구현합니다.
  - 상대 열기: `NtCreateFile`(RootDirectory, `FILE_OPEN_REPARSE_POINT`, ShareAccess 7, `FILE_SYNCHRONOUS_IO_NONALERT`). 연 뒤 실제 이름 검증(T1에서 정한 API, `CompareStringOrdinal` 대소문자 무시)을 합니다.
  - fd 변환: `uv_open_osfhandle`과 `uv_get_osfhandle`(J74).
  - 만든 객체에만 mode 대응을 적용합니다.
  - `unlink`/`rmdir`: disposition 플래그 `0x13`.
  - `rename`: `FileRenameInformationEx` 플래그 `0x1|0x2|0x40`. `renameExclusive`는 `0x2`.
  - `setTimes`: `ns/100 + 116444736000000000`.
  - 그 밖: `readDir`(`FileIdBothDirectoryInfo`), `lstat`/`fstat`(공개 계약 Stat).
  - `symlink`: junction은 `FSCTL_SET_REPARSE_POINT`. file/dir은 `GetFinalPathNameByHandleW(parent)` + 이름으로 `CreateSymbolicLinkW`를 호출한 뒤 재확인합니다.
  - `readlink`: `FSCTL_GET_REPARSE_POINT`.
  - `sync`: `FlushFileBuffers`.
  - C3: `setPrivate`, `aclDigest`(SDDL → BCrypt SHA-256), `copySecurity`(모두 AJ12 재열기), `ownerIsCurrentUser`, `currentUserSid`.
  - `openNoFollowFd`: 공개 계약 flags 대응.
  - `openRoot`·`longPath`: J75. `GetLongPathNameW`는 버퍼 크기를 먼저 묻고, 실패하면 Win32 오류를 그대로 대응합니다. `openRoot`는 펼친 경로를 걷습니다.
  - 대안 X일 때만 `setReadOnly`를 둡니다.
- `native/binding.gyp`: `conditions`에 `['OS=="win"', {sources:['binding_win.c'], libraries:['advapi32.lib','bcrypt.lib'], defines:[AJ18]}]`를 추가합니다.
- `scripts/build-native.mjs` win32 분기
  - `compiler`: `cl` stderr 첫 줄
  - `sysroot`: `WindowsSDKVersion`에서 끝의 `\`를 뺀 값. 없으면 오류
  - `libc: null`, `deploymentTarget: 'windows-10.0.17763'`
  - digest 입력에 `native/binding_win.c`를 추가합니다. `:30`의 `cc`, `xcrun` 호출은 win32에서 하지 않습니다.
- `lib/safe-fs/index.mjs`
  - win32에서 `stat()`은 `native.fstat`, `sync()`는 `native.sync`를 씁니다. POSIX는 그대로입니다(AJ3).
  - `symlink(target, name, kind='file')`: junction이면 target을 `splitHostPath(target,'win32')`로 검증합니다.
  - `readlink`: win32는 `.target`을 반환합니다.
  - `openRoot`: win32 정규화.
  - `expandHostPath` export(J75).
  - `descriptorOf` export를 추가합니다.
- `.github/workflows/native-prebuilds.yml`
  - `windows` job(`windows-2025`) 단계: checkout, setup-node 22, `npm ci --ignore-scripts`, `shell: cmd` vswhere(`-latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) + `vcvarsall.bat x64`, `node scripts/build.mjs`, `node scripts/build-native.mjs --tuple win32-x64 --output build/native/win32-x64`.
  - 이어서 AJ13 복사·병합 단계를 둡니다.
  - 테스트: `node --test "tests/node/safe-fs*.test.mjs" tests/node/native-loader.test.mjs`. upload-artifact는 `native-win32-x64`, `build/native/`. `targets.test.mjs`는 T7이 이 단계에 추가합니다(기존 POSIX 전제 케이스와 8.3 경로를 T7이 정리하기 전에는 win32에서 실패).
  - 기존 macOS와 Linux job의 테스트 명령은 `"tests/node/safe-fs*.test.mjs"` glob으로 바꿉니다.
  - `pull_request.paths`에 `src/runtime/host-*.mts`, `lib/installer/targets.mjs`, `lib/installer/runtime-core.mjs`, `tests/node/safe-fs*.test.mjs`를 추가합니다.
- J70 세 곳에 `native/binding_win.c`를 추가합니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- 로컬 macOS: 위 빌드를 다시 실행한 뒤 `node --test tests/node/safe-fs.test.mjs tests/node/safe-fs-win32.test.mjs tests/node/native-loader.test.mjs tests/node/native-readdir.test.mjs tests/node/manifest.test.mjs tests/node/package.test.mjs` → PASS. win32 파일은 skip이고, MANIFEST와 pack pin은 AJ25로 판정합니다.
- CI 전용(push 승인 후 `gh workflow run native-prebuilds.yml --ref feat/windows-install-support`): `windows` job이 성공하고 `safe-fs-win32.test.mjs`의 skip이 0이어야 합니다. `macos`(2), `linux`(2) job도 성공해야 합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트(이유):**
- `safe-fs`, `safe-fs-win32`: C1 계약입니다.
- `native-loader`: 새 바이너리와 J62입니다.
- `native-readdir`: `binding.c`입니다.
- `manifest`, `package`: FIXED와 `files` 변경입니다.
- `no-fsync` fixture importer: `sync` 대체입니다.

**Tester:** 로컬 macOS와 CI 5개 job run 증거. **Hold:** T1 P-1이 실패하면 대안 X로 plan을 고칠 때까지 hold합니다. P-5가 실패하면 C3 export 부분을 hold합니다.

---

### Task 5 (T5): C2 `openNoFollow`·`FdHandle`·`fstatIdentity`와 lib 적용 4곳

**Files:**
- Create: `tests/node/safe-fs-no-follow.test.mjs`
- Modify: `src/runtime/host-native.mts`(C2 추가, T2의 임시 헬퍼 대체), `lib/safe-fs/native.mjs`(C2 re-export), `lib/installer/mcp-registration.mjs:124,125`, `lib/management/lock.mjs:34`, `lib/management/mcp.mjs:88`
- 생성물(in-task): `lib/runtime/`, `shared/skill/runtime/`
- 관련 기존 테스트: `tests/node/mcp-registration.test.mjs`, `tests/node/mcp-management.test.mjs`, `tests/node/native-loader.test.mjs`. lock 테스트는 Tester가 importer로 고릅니다.

**Parallel:**
- Batch: B3
- After: T4
- Paths: `src/runtime/host-native.mts`, `lib/safe-fs/native.mjs`, `lib/installer/mcp-registration.mjs`, `lib/management/lock.mjs`, `lib/management/mcp.mjs`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/safe-fs-no-follow.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `lib/runtime/`·`shared/skill/runtime/` (in-task), `MANIFEST.sha256` (deferred), `pinned-outputs.json` (deferred)
- Serial reason: win32 경로가 T4의 `openNoFollowFd`·`fstat`을 쓰고, T2가 만든 `host-native.mts`·`native.mjs`를 이어서 고칩니다.

**Interfaces:**
- Consumes: T4 `openNoFollowFd`, `fstat`. T2 `splitHostPath`, `loadNative`, `loadRuntimeNative`
- Produces: 공개 계약 C2(`openNoFollowSync`, `openNoFollow`, `FdHandle`, `fstatIdentity`)

- [ ] **Step 1: 실패하는 테스트를 씁니다**(`safe-fs-no-follow.test.mjs`, `lib/safe-fs/native.mjs`와 `lib/runtime/host-native.mjs`를 모두 검사)
- `refuses a symlink leaf with ELOOP`(모든 OS. win32는 junction으로도)
- `opens regular files for read and write`: fd로 `fs.writeSync`와 `fs.readSync`가 왕복합니다.
- `O_CREAT|O_EXCL fails with EEXIST and does not truncate`
- `async openNoFollow returns a FileHandle on POSIX`: `instanceof` 검사 대신 `typeof h.readFile==='function'`이고 `h.constructor.name==='FileHandle'`
- `win32 async openNoFollow returns an FdHandle`(win32만): T1 합집합 메서드가 동작합니다. `readFile()` 내용이 일치하고, `stat()`이 `fs.fstatSync(h.fd)`와 같고, `close()` 뒤 `h.fd` 재사용 시 `EBADF`입니다. 합집합 밖 메서드(예: `h.truncate`)를 호출하면 `TypeError`입니다.
- `fstatIdentity returns bigint dev and ino`: POSIX는 `fs.fstatSync(fd,{bigint:true})`와 같습니다. win32는 `native.fstat`과 같습니다.
- `win32 ignores O_NONBLOCK and O_DIRECTORY`, `win32 rejects UNC paths before native open`
- `lock no longer weakens O_NOFOLLOW`: `lib/management/lock.mjs` 원문에 `O_NOFOLLOW`가 없습니다.
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/safe-fs-no-follow.test.mjs` → FAIL
- [ ] **Step 3: 구현합니다**
- 공개 계약 C2를 `host-native.mts`에 구현합니다. `FdHandle` 메서드는 T1 합집합입니다.
- T2의 `resolveNativeExecutableFrom` 임시 헬퍼를 `openNoFollowSync`로 바꿉니다.
- `lib/safe-fs/native.mjs`에서 lib 기본값(`native: loadNative()`, win32일 때만 늦게 로드)으로 re-export합니다.
- lib 4곳은 `openNoFollowSync`로 바꿉니다.
- `runtime-exports.json`에 새 export 이름을 추가하고 `node scripts/build.mjs`를 실행합니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- 로컬: `node scripts/build-mcp.mjs --check && node --test tests/node/safe-fs-no-follow.test.mjs tests/node/native-loader.test.mjs tests/node/mcp-registration.test.mjs tests/node/mcp-management.test.mjs tests/node/runtime-ts-contract.test.mjs` → PASS(AJ25 적용)
- CI 전용: `windows` job에서 `safe-fs-no-follow.test.mjs`가 pass하고 skip 0이어야 합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트:** 위 목록. 직접 수정한 모듈과 export fixture입니다. **Tester:** 로컬과 CI.

---

### Task 6 (T6): C3 JS API (`host-native.mts` fd 기반, `lib/safe-fs/owner.mjs`)

**Files:**
- Create: `lib/safe-fs/owner.mjs`, `tests/node/safe-fs-owner.test.mjs`
- Modify: `src/runtime/host-native.mts`, `tests/node/fixtures/runtime-exports.json`
- 생성물(in-task): `lib/runtime/`, `shared/skill/runtime/`

**Parallel:**
- Batch: B4
- After: T5
- Paths: `src/runtime/host-native.mts`, `lib/safe-fs/owner.mjs`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/safe-fs-owner.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `lib/runtime/`·`shared/skill/runtime/` (in-task), `MANIFEST.sha256` (deferred), `pinned-outputs.json` (deferred)
- Serial reason: T5와 같은 `host-native.mts`와 in-task 산출물을 이어서 고칩니다. T4의 C3 네이티브 export를 씁니다.

**Interfaces:**
- Consumes: T4 `ownerIsCurrentUser`, `setPrivate`, `aclDigest`, `currentUserSid`, `copySecurity`, `descriptorOf`
- Produces: 공개 계약 C3. P2(runtime 교체 위치)와 P3(§5.3, §5.5, §7.3, `copySecurity`)가 씁니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**(lib와 runtime 모두 검사)
- `posix currentOwner keeps euid and real uid`
- `posix ownership compares fstat uid`
- `posix setPrivate applies 0o700 and 0o600 defaults`
- `posix aclDigest is null`
- `posix copySecurity is unsupported`: `{code:'ARC_UNSUPPORTED_RUNTIME'}`
- `owner.mjs accepts a safe-fs Handle`: `openRoot(tmp).openFile(...)` handle → `isOwnedByCurrentUser(handle)===true`
- `win32 currentOwner is the TokenUser SID`: `/^S-1-5-21-/`
- `win32 setPrivate yields a protected two-ACE DACL`: `aclDigest`가 바뀌고 다시 적용해도 같습니다. `icacls` 출력에 상속 표시가 없고 ACE는 2개입니다.
- `win32 ownership rejects a file owned by Administrators`: `icacls <f> /setowner *S-1-5-32-544` 뒤 `false`(J50)
- `win32 copySecurity preserves an explicit ACL`: `icacls <src> /grant *S-1-5-32-545:(R)` 원본 → 대상 `aclDigest`가 같음
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/safe-fs-owner.test.mjs` → FAIL
- [ ] **Step 3: 공개 계약 C3을 구현합니다**
- fd 기반 구현은 `host-native.mts`에 둡니다.
- `owner.mjs`는 fd 또는 `Handle`(`descriptorOf`)을 받아 lib 네이티브(`loadNative()`)로 위임합니다.
- export fixture를 갱신하고 `node scripts/build.mjs`를 실행합니다.
- [ ] **Step 4: 실행해 통과를 확인합니다.** 로컬 → PASS(AJ25), `runtime-ts-contract` 포함. CI 전용: `windows` job pass.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트:** `safe-fs-owner.test.mjs`(신규 계약), `runtime-ts-contract.test.mjs`(export 목록). **Tester:** 로컬과 CI. **Hold:** T1 P-5가 실패하면 hold합니다.

---

### Task 7 (T7): C10 win32 snapshot 메타데이터와 대소문자 별칭 검사

**Files:**
- Modify:
- `lib/installer/targets.mjs`(`:21-23`, `inspectPath` 끝에서 `assertNoCaseAliases` 호출, J75 시작 경로 펼침)
- J75: 드라이브 루트부터 컴포넌트를 걷는 호스트 경로 순회 `lib/installer/transaction.mjs:31-33`, `lib/installer/role-routing.mjs:194-196`도 걷기 전에 `expandHostPath`를 부릅니다.
- `.github/workflows/native-prebuilds.yml`: `windows` job 테스트 단계에 `tests/node/targets.test.mjs`를 추가합니다.
- Test: `tests/node/targets.test.mjs`

**Parallel:**
- Batch: B3
- After: T3, T4
- Paths: `lib/installer/targets.mjs`, `lib/installer/transaction.mjs`, `lib/installer/role-routing.mjs`, `.github/workflows/native-prebuilds.yml`, `tests/node/targets.test.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: T3이 같은 파일을 먼저 바꾸고, win32 `aclDigest` 값과 `expandHostPath`는 T4에서 옵니다.

**Interfaces:**
- Consumes: T4 Stat `aclDigest`
- Produces: 공개 계약 C10. P3의 transaction 검증이 씁니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**(가짜 stat, platform 주입)
- `win32 metadata carries aclDigest and identity compares it`: digest만 다른 두 값이면 `sameIdentity(a,b,'win32')===false`, `sameIdentity(a,b,'darwin')===true`
- `darwin metadata is unchanged`: 키 집합이 기존 7개와 같습니다.
- `win32 case alias fails`: 같은 `dev`와 `ino`의 `C:\\a\\File`과 `C:\\a\\file` → `/Path case alias detected: /`
- `win32 hard links are allowed`: 같은 `dev`와 `ino`의 `C:\\a\\x`와 `C:\\a\\y` → no throw
- `no case alias check on darwin and linux`
- `win32 inspection expands an 8.3 start path`(J75, 가짜 native): `expandHostPath`가 돌려준 긴 경로의 컴포넌트로 걷습니다.
- 기존 POSIX 전제 케이스(CI run 51001801551에서 win32 실패: `Codex resolves default, tilde and relative CODEX_HOME` 등 6건)는 `platform` 주입으로 바꾸거나 `{skip: process.platform==='win32' && '<사유>'}`를 붙이고, 실제 파일 시스템을 쓰는 케이스의 임시 루트는 `fs.realpathSync.native(os.tmpdir())`에서 만듭니다.
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/targets.test.mjs` → FAIL
- [ ] **Step 3: 공개 계약 C10을 구현합니다.** `inspectPath`는 win32에서 성공해 반환하기 전에 `assertNoCaseAliases(snapshot,'win32')`를 부릅니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- 로컬: `node --test tests/node/targets.test.mjs tests/node/transaction.test.mjs tests/node/transaction-drift.test.mjs tests/node/upgrade-state.test.mjs tests/node/upgrade-snapshot-scope.test.mjs` → PASS(AJ25)
- CI 전용: `windows` job의 `targets.test.mjs`가 pass해야 합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트(이유):** `targets`(직접), `transaction*`(`sameIdentity` 소비), `upgrade-*`(snapshot 영속 여부는 §14 #2). **Tester:** 로컬과 CI.

---

### Task 8 (T8): C4 네이티브(런처, Job, 프로세스 표), C4 JS, C8 `executables`

**Files:**
- Create: `native/launcher_win.c`, `tests/node/safe-fs-process-job.test.mjs`
- Modify:
- `native/binding_win.c`(C4 export), `native/binding.gyp`(타깃 `arc-launcher`), `scripts/build-native.mjs`(실행 파일 복사, `executables`, digest 입력 `native/launcher_win.c`)
- `src/runtime/host-native.mts`(C4 JS), `lib/safe-fs/native.mjs`(C4 re-export)
- `tests/node/fixtures/runtime-exports.json`
- J70: `scripts/update-manifest.mjs:47`, `package.json` `files`, `lib/installer/manifest.mjs` `FIXED`에 `native/launcher_win.c`를 추가합니다.
- 생성물(in-task): `lib/runtime/`, `shared/skill/runtime/`

**Parallel:**
- Batch: B5
- After: T4, T6
- Paths: `native/launcher_win.c`, `native/binding_win.c`, `native/binding.gyp`, `scripts/build-native.mjs`, `src/runtime/host-native.mts`, `lib/safe-fs/native.mjs`, `scripts/update-manifest.mjs`, `package.json`, `lib/installer/manifest.mjs`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/safe-fs-process-job.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `lib/runtime/`·`shared/skill/runtime/` (in-task), `MANIFEST.sha256` (deferred), `pinned-outputs.json` (deferred)
- Serial reason: T4의 네이티브·gyp·빌드·manifest 파일과, T6의 `host-native.mts`·in-task 산출물을 이어서 고칩니다.

**Interfaces:**
- Consumes: T5 `openNoFollowSync`(실행 파일 검증), T2 `resolveNativeExecutableFrom`
- Produces: 공개 계약 C4 전부, `index.json` `executables`(win32 `arc-launcher`). P2(위임 spawn, `job.json`), P3(C7 서비스), P4(`arc-sandbox` 레코드 확장)가 씁니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**(`safe-fs-process-job.test.mjs`. 순수 함수는 모든 OS, 나머지는 win32만)
- `job names follow the spec pattern`: `createJobName({dispatchId:'abcdef1234'})`가 `/^Local\\arc-job-abcdef12-[0-9a-f]{16}$/`, `createJobName()`이 `/^Local\\arc-job-mcp-[0-9a-f]{16}$/`
- `launcherInvocation orders flags before the separator`
- `win32 launcher accepts --job and --no-window in either order before --`: spec C4(`--job <name> [--no-window] --`)와 C7 Run 값(`--no-window --job <name> --`)이 순서가 달라 두 순서를 모두 받아야 합니다(Orchestrator 정렬). 두 순서 모두 대상 exit code가 같고 `--` 뒤 인자는 그대로 전달됩니다.
- `posix job functions are unsupported`: `{code:'ARC_UNSUPPORTED_RUNTIME'}`
- `win32 launcher returns the target exit code`: `node -e "process.exit(7)"` → 7
- `win32 closing the launcher kills the whole job`: 손자 `ping -t`. 런처를 kill한 뒤 `jobOpen`은 `ENOENT`이고, 손자 pid는 `processTable()`에 없습니다.
- `win32 duplicate job name exits 0xA4C0`
- `win32 jobProcessIds lists members and jobTerminate empties them`
- `win32 processTable reports own processes with ownerSid`: `process.pid` 항목의 `ownerSid === native.currentUserSid()`, `startTime`은 `/^\d+$/`
- `win32 no-window child has no console window`: 런처 `--no-window` 자식 node가 `process.stdout.isTTY===undefined`를 기록합니다(W13 재현).
- `win32 resolveNativeExecutable returns the built launcher`: CI 복사본 `prebuilds/win32-x64/arc-launcher.exe` 경로이고 sha256이 레코드와 같습니다.
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/safe-fs-process-job.test.mjs` → FAIL
- [ ] **Step 3: 구현합니다**
- `launcher_win.c`(`wWinMain`, `/SUBSYSTEM:WINDOWS`):
  1. `CommandLineToArgvW`로 인자를 받습니다.
  2. `CreateJobObjectW`를 부르고, `ERROR_ALREADY_EXISTS`면 `0xA4C0`으로 끝냅니다.
  3. `KILL_ON_JOB_CLOSE`를 설정하고 breakaway는 끕니다.
  4. 대상을 `CREATE_SUSPENDED`(+`CREATE_NO_WINDOW`)와 `STARTF_USESTDHANDLES`로 상속 생성합니다. 명령줄은 Windows 인용 규칙으로 다시 조립합니다.
  5. `AssignProcessToJobObject`, 그다음 `ResumeThread`를 부릅니다.
  6. 대상을 기다린 뒤 그 종료 코드로 끝냅니다. 실패하면 AJ8 코드입니다.
- `binding_win.c`
  - `processTable`: Toolhelp32, `GetProcessTimes`, `TokenUser`.
  - `jobOpen`: `OpenJobObjectW(JOB_OBJECT_QUERY|JOB_OBJECT_TERMINATE)`. 없으면 `ENOENT`입니다.
  - `jobTerminate`: `TerminateJobObject`.
  - `jobProcessIds`: `JobObjectBasicProcessIdList`.
- `binding.gyp`: `OS=="win"`에 `{target_name:'arc-launcher', type:'executable', sources:['launcher_win.c'], msvs_settings:{VCLinkerTool:{SubSystem:2}}}`.
- `build-native.mjs`: win32에서 `arc-launcher.exe`를 output으로 복사하고 `executables`를 기록합니다.
- `host-native.mts`와 `native.mjs`: 공개 계약 C4.
- export fixture를 갱신하고 `node scripts/build.mjs`를 실행합니다.
- CI workflow는 바꾸지 않습니다. `build/native/` 업로드와 AJ13 복사가 실행 파일을 포함합니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- 로컬: `node scripts/build-mcp.mjs --check && node --test tests/node/safe-fs-process-job.test.mjs tests/node/native-loader.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs` → PASS(AJ25)
- CI 전용: `windows` job pass, artifact에 `arc-launcher.exe`와 `index.json` `executables`가 있어야 합니다. macOS와 Linux job도 pass해야 합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트:** 위 목록. 같은 task가 바꾼 소비자, export 목록, FIXED입니다. **Tester:** 로컬과 CI(W7, W13 재현, §12.2).

---

### Task 9 (T9): C12 runtime core 네이티브 산출물(설치기)

**Files:**
- Modify: `lib/installer/runtime-core.mjs`
- `buildRuntimeCorePlan` `:89-102`: `runtime` 인자와 `native/` 파일
- `inspectCore` `:68`: `native/` 미등록 파일 거부
- `publishRuntimeCore` `:121`: 실행 파일 mode, AJ22
- Test: `tests/node/runtime-core.test.mjs`

**Parallel:**
- Batch: B2
- After: T2
- Paths: `lib/installer/runtime-core.mjs`, `tests/node/runtime-core.test.mjs`
- Shared: `MANIFEST.sha256` (deferred), 설치 baseline (deferred)
- Serial reason: T2의 `supportedTuple`, `hostRuntime`, 로더 레코드 계약(`executables`)을 씁니다.

**Interfaces:**
- Consumes: T2 `hostRuntime`, `supportedTuple`(`lib/safe-fs/native.mjs`)
- Produces: 공개 계약 C12. P2와 P4의 runtime이 `runtimeNativeRoot()` 아래 `native/`를 읽습니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**(fixture payload와 `runtime` 주입. macOS에서 실행)
- `darwin core has no native directory`: darwin-arm64 주입 → `files`에 `native/`로 시작하는 키 0개. `core.json`이 기존 기대값과 같습니다.
- `win32 core carries the addon, launcher and filtered index`
  - payload `prebuilds/index.json`에 `win32-x64`와 `darwin-arm64` 레코드가 있는 fixture
  - `files` 키 집합이 `native/win32-x64/arc_safe_fs.node`, `native/win32-x64/arc-launcher.exe`, `native/index.json`을 포함합니다.
  - `native/index.json` 내용은 `{"artifacts":{"win32-x64":<record>}}`입니다.
- `linux core carries only listed executables`
  - `executables` 없는 linux 레코드 → `native/index.json`만 있습니다.
  - `arc-sandbox`가 있는 레코드 → `native/linux-x64-gnu/arc-sandbox`가 추가됩니다.
- `missing native file fails before publishing`: 레코드에는 있지만 payload에 없는 파일 → `TargetConfigurationError(/Runtime core payload is missing native\/win32-x64\//)`
- `runtimeHash does not depend on tuple`: darwin과 win32 주입의 `manifest.runtimeHash`가 같습니다.
- `unlisted native file makes the core invalid`: 설치된 core에 `native/x.bin`을 추가하면 `readRuntimeCore(home).state==='invalid'`
- `executables are installed with mode 0o700`(POSIX): linux 주입 + `publishRuntimeCore`(실제 safe-fs, darwin 호스트) → 설치된 `arc-sandbox` mode가 `0o700`, `index.json`이 `0o600`
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/runtime-core.test.mjs` → FAIL
- [ ] **Step 3: 공개 계약 C12를 구현합니다**
- 산출물 바이트는 `payload.files`에서 가져옵니다. 이미 `verifyPayload`로 검증된 payload입니다.
- mode 덮어쓰기는 `composeStaticArcSkillTree(corePlan.files)` 결과의 해당 엔트리에 `mode=0o700n`을 넣는 방식입니다.
- `core.json` 5개 키 검사(`:41`)는 바꾸지 않습니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- `node --test tests/node/runtime-core.test.mjs tests/node/install.test.mjs tests/node/upgrade-harness.test.mjs tests/node/installed-layout-golden.test.mjs` → PASS. darwin 설치 결과는 그대로이고, MANIFEST와 baseline은 AJ25로 판정합니다.
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트(이유):**
- `runtime-core`: 직접 수정한 모듈입니다.
- `install`, `upgrade-harness`: core 게시 소비자입니다.
- `installed-layout-golden`: darwin 설치 배치가 그대로인지 봅니다.

**Tester:** 로컬 macOS. win32 core 교체의 종단 확인은 P3 Windows E2E에서 하고, 근거는 T1 P-7입니다.

---

### Task 10 (T10): C2 runtime 적용(20줄, 호출 24곳)과 금지 규칙

**Files:**
- Modify(spec C2 목록과 T1 분류):
- `src/runtime/cooperative.mts:329`
- `src/runtime/git-evidence.mts:178`
- `src/runtime/grok-sandbox.mts:195,240,334`
- `src/runtime/handoff-record.mts:66`
- `src/runtime/native-host-service.mts:101`
- `src/runtime/role-observe.mts:331,332`(`:331`의 상수 구조 분해 제거)
- `src/runtime/role-routing.mts:47,143,531`
- `src/runtime/role-supervisor.mts:282,402,546`
- `src/runtime/target-preparation.mts:28`
- `src/runtime/tool-access.mts:833,961`
- `src/runtime/ui-skills.mts:69`
- `src/runtime/verification.mts:302`
- T1 dev/ino 사용처는 `fstatIdentity`로 바꿉니다.
- 생성물(in-task, `node scripts/build.mjs`): `lib/runtime/`, `shared/skill/runtime/`
- Test: `tests/node/safe-fs-no-follow.test.mjs`(금지 규칙), `tests/node/tool-access-scratch.test.mjs`(`tool-access.mts:833` 전환에 맞춰 `grew during read`의 주입 지점을 열린 핸들의 `readFile`로 옮김. 단언은 유지)

**Parallel:**
- Batch: B6
- After: T8
- Paths: 위 12개 `src/runtime/*.mts`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/safe-fs-no-follow.test.mjs`, `tests/node/tool-access-scratch.test.mjs`
- Shared: `lib/runtime/`·`shared/skill/runtime/` (in-task), `MANIFEST.sha256` (deferred), `pinned-outputs.json` (deferred)
- Serial reason: in-task `lib/runtime/`을 T8에 이어 다시 만듭니다. 금지 규칙은 C2 모듈 범위가 끝난 상태(T5–T8)에서 확정합니다.

**Interfaces:**
- Consumes: 공개 계약 C2(`openNoFollowSync`, `openNoFollow`, `FdHandle`, `fstatIdentity`). 같은 runtime 디렉터리의 `./host-native.mjs`로 import합니다.

- [ ] **Step 1: 실패하는 테스트를 씁니다**(`safe-fs-no-follow.test.mjs`)
- `O_NOFOLLOW is used only inside the C2 modules`
  - 대상: `lib/`(`lib/runtime/` 제외)와 `src/`의 `.mjs`/`.mts`.
  - `/O_NOFOLLOW/`이 나타나는 파일 집합이 `['lib/safe-fs/native.mjs','src/runtime/host-native.mts']`의 부분집합이어야 합니다.
  - `/O_NOFOLLOW\s*\?\?\s*0/`은 0건이어야 합니다.
- `runtime readFile call sites open without following links`: `lib/runtime/role-routing.mjs`를 거치는 기존 공개 함수 중 `:531` 경로를 쓰는 것에 symlink 상태 파일을 주면 그 내용을 쓰지 않고, 같은 내용의 일반 파일은 받아들입니다. `readCooperativeState`는 모든 읽기 오류를 `null`로 처리하는 기존 동작을 유지하므로 `ELOOP`는 공개 호출로 나오지 않습니다. `ELOOP` 자체는 T5 테스트가 확인합니다.
- [ ] **Step 2: 실행해 실패를 확인합니다.** `node --test tests/node/safe-fs-no-follow.test.mjs` → FAIL
- [ ] **Step 3: 구현합니다**
- 동기 호출 → `openNoFollowSync`, 비동기 호출 → `openNoFollow`. 호출부의 `finally` `close()`는 그대로 둡니다.
- `readFile`+flag 2곳은 `openNoFollow`+`handle.readFile`로 바꿉니다.
- `node scripts/build.mjs`를 실행합니다.
- [ ] **Step 4: 실행해 통과를 확인합니다**
- `node scripts/build-mcp.mjs --check && node scripts/update-runtime-assets.mjs --check`
- `node --test tests/node/safe-fs-no-follow.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-observe.test.mjs tests/node/role-supervisor-descendants.test.mjs tests/node/grok-sandbox.test.mjs tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/native-host-service.test.mjs tests/node/host-service.test.mjs tests/node/capability-surfaces.test.mjs` → PASS. darwin 기대값은 바뀌지 않습니다(AJ25).
- [ ] **Step 5: 커밋(Orchestrator)**

**관련 테스트(이유):** 수정한 runtime 모듈 12개의 importer입니다(Q2: 테스트는 `lib/runtime`을 import). 나머지(`cooperative`, `git-evidence`, `handoff-record`, `target-preparation`, `ui-skills`, `verification` 소비자)는 Tester가 Task mode importer로 고릅니다. **Tester:** 로컬 macOS.

---

### Task I (TI): 지연 산출물 통합 (J72)

**Files:** `MANIFEST.sha256`, 설치 baseline fixture, `tests/node/fixtures/pinned-outputs.json`(영향 항목), `tests/node/runtime-versions.test.mjs`(`expectedModules`, `baselineHash`), `tests/node/fixtures/platforms/package-root.mjs`(가짜 패키지 파일 목록에 `native/binding_win.c`, `native/launcher_win.c`)

**Parallel:**
- Batch: B7
- After: T2, T3, T4, T5, T6, T7, T8, T9, T10
- Paths: `MANIFEST.sha256`, `tests/node/fixtures/` 아래 baseline 파일, `tests/node/fixtures/pinned-outputs.json`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/platforms/package-root.mjs`
- Shared: none
- Serial reason: 지연 산출물에 영향을 주는 모든 task가 끝난 뒤 한 번만 다시 만듭니다.

- [ ] **Step 1: 다시 만듭니다**
- `node scripts/update-manifest.mjs`와 `npm run update:baselines`를 실행합니다.
- `pinned-outputs.json`의 `runtime-hash`(`:5-11`)와 pack 목록(`:128`) 등 영향 항목을 각 update 문구대로 갱신합니다.
- [ ] **Step 2: 확인합니다.** 다음이 모두 성공해야 합니다.
- `npm run check:manifest && npm run check:baselines && npm run check:role-policy`
- `node --test tests/node/runtime-versions.test.mjs tests/node/package.test.mjs tests/node/release-artifact.test.mjs tests/node/manifest.test.mjs`
- `node --test tests/node/mcp-management.test.mjs tests/node/capability-surfaces.test.mjs`(`package-root.mjs` 소비자이며 T5·T10에서 MANIFEST 불일치로 미룬 실패가 0이어야 함)
- `node scripts/check-installer-parity.mjs`
- [ ] **Step 3: 커밋(Orchestrator)**

**Tester:** 로컬 check와 위 테스트.

---

### Task F1 (F1): 최종 테스트 결함 수정 — MCP 서버의 runtime 모듈 목록

최종 전체 회귀(HEAD `76a9bae6`)에서 새 실패 22건이 나왔습니다. 변경 전(`83fec0de`) 실패는 0건입니다.
- 21건: `src/mcp/tools.mts`의 `RUNTIME_CORE_MODULES`가 T2에서 추가한 모듈 2개를 담지 않아, MCP 서버가 설치된 runtime core를 `invalid`로 판단하고 `runtime_unavailable`을 냅니다.
- 1건: `instruction-contracts.json`에 고정된 `git-evidence.mjs` 해시가 T10 변경 전 값입니다.

**Files:**
- Modify: `src/mcp/tools.mts`(생성물 `lib/mcp/`), `tests/node/mcp-tools.test.mjs`, `tests/node/fixtures/instruction-contracts.json`, `MANIFEST.sha256`

**Parallel:**
- After: TI
- Paths: 위 Files, `lib/mcp/`
- Shared: none

- [ ] **Step 1: 실패하는 테스트를 씁니다**(`mcp-tools.test.mjs`의 `server core state agrees with installer readRuntimeCore`)
- 등록되지 않은 `native/x.bin`이 있는 core → 설치기와 MCP 서버가 모두 `invalid`
- `core.json`에 등록된 `native/` 파일이 있는 core → 둘 다 `ready`
- [ ] **Step 2: 구현합니다**
- `RUNTIME_CORE_MODULES`를 `COOPERATIVE_RUNTIME_MODULES`와 같은 순서로 맞춥니다(`host-native.mjs`, `host-path.mjs` 추가).
- `readRuntimeCoreState`의 미등록 파일 거부를 `lib/installer/runtime-core.mjs`의 `inspectCore`와 같게 합니다(`.mjs`와 `native/`).
- `node scripts/build.mjs`로 `lib/mcp/`를 다시 만듭니다. T2–T10에서 둔 "`lib/mcp`에 diff가 없어야 한다"는 조건은 이 작업에 적용하지 않습니다.
- `instruction-contracts.json`의 `protected` 중 `lib/runtime/git-evidence.mjs`와 `shared/skill/runtime/git-evidence.mjs` 해시만 갱신하고, `node scripts/update-manifest.mjs`를 실행합니다.
- [ ] **Step 3: 확인합니다.** 최종 Tester recheck가 실패했던 22건의 테스트 파일과 바뀐 파일의 관련 테스트, 체크 스크립트를 확인합니다. 전체 회귀는 다시 돌리지 않습니다.
- [ ] **Step 4: 커밋(Orchestrator)**

---

### Task F2 (F2): 최종 리뷰 수정 — win32 권한, 로더 배치, 짧은 경로

최종 리뷰(HEAD `0b7401ac`, request-changes)의 M1~M5, m1, m2, m3, m5를 고칩니다. m4(win32 디렉터리 식별값의 정밀도)와 runtime 모듈 12개 전체의 Windows 테스트는 P2가 맡습니다.

**Files:**
- Modify: `native/binding_win.c`, `native/launcher_win.c`, `src/runtime/host-native.mts`(생성물 `lib/runtime/`, `shared/skill/runtime/`), `lib/installer/superpowers.mjs`, `lib/installer/global-config.mjs`
- Test: Create `tests/node/safe-fs-runtime.test.mjs`. Modify `tests/node/safe-fs-win32.test.mjs`, `tests/node/safe-fs-owner.test.mjs`, `tests/node/safe-fs-no-follow.test.mjs`, `tests/node/safe-fs-process-job.test.mjs`, `tests/node/native-loader.test.mjs`, `tests/node/superpowers.test.mjs`, `tests/node/global-config.test.mjs`
- 고정값: `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/runtime-exports.json`(export가 바뀔 때만), `MANIFEST.sha256`

**Parallel:**
- After: F1
- Paths: 위 Files
- Shared: none

- [ ] **Step 1: 실패하는 테스트를 씁니다**
- M1(J76): 임시 디렉터리에 core 배치와 패키지 배치를 만들어 runtime 로더가 각각 `native`와 `prebuilds`를 고르는지 봅니다(모든 OS, 주입). core 배치에 산출물이 없으면 상위 경로에 `prebuilds`가 있어도 `ARC_NATIVE_UNAVAILABLE`입니다.
- M1 win32(`safe-fs-runtime.test.mjs`): `lib/runtime`의 `acquireRoleRoutingLock`을 획득하고 해제하면 잠금 파일이 사라지고 다시 획득됩니다. core 배치 복사본에서 `loadRuntimeNative`와 `openNoFollow`가 동작합니다.
- M2(J77) win32: `icacls`로 상속을 끊고 현재 사용자에게 "수정"만 준 부모 안에서 `0o700` mkdir, `0o600` 생성, `setPrivate`, 같은 owner의 `copySecurity`가 성공합니다. 이 부모에서 `WRITE_OWNER`가 실제로 거부되는지도 단언해 테스트 전제를 확인합니다.
- M3(J78) win32: 자식이 있는 디렉터리에 `setPrivate`한 뒤 기존 자식과 새 자식을 읽을 수 있고, 새 자식의 ACE는 상속된 2개입니다. ACE 2개 단언은 유지합니다.
- M4(J77) win32: 생성 직후의 owner·DACL이 이미 비공개입니다. 생성 뒤 단계가 실패하면 객체가 남지 않습니다(실패 주입이 불가능하면 코드 경로를 보고에 적습니다).
- J81 win32: 생성할 때 지정한 권한과 `setPrivate`·`copySecurity`로 설정한 권한의 `aclDigest`가 같습니다. ACE가 같고 DACL 보호 플래그만 다르면 `aclDigest`가 다릅니다.
- M5(J79) win32: 부모에 8.3 짧은 이름이 있는 경로로 `openNoFollow` 읽기와 `O_CREAT` 생성이 성공하고, 마지막 이름이 별칭이면 `EINVAL`입니다.
- m1·m2(POSIX): 루트 안을 가리키는 `<absolute>/a/../b.md` 절대 링크는 전처럼 허용하고, `userHome`이 `/`일 때 안내 경로는 v0.8.6과 같습니다.
- m3(J80): `.cmd`·`.bat` 대상은 실행하지 않고 `0xA4C1`로 끝납니다(win32).
- m5: `failed root traversal releases handles`가 반복 전후의 프로세스 핸들 수를 비교합니다.
- [ ] **Step 2: 구현합니다**
- `binding_win.c`: J77·J78·J79·J81. `launcher_win.c`: J80. `host-native.mts`: J76.
- `superpowers.mjs`·`global-config.mjs`: POSIX는 v0.8.6의 비교와 출력을 유지하고 win32만 C11을 씁니다.
- `node scripts/build.mjs`, `baselineHash`, MANIFEST를 갱신합니다.
- [ ] **Step 3: 확인합니다.** 로컬 관련 테스트와 체크 스크립트, Windows CI(`safe-fs*.test.mjs` glob이 새 파일을 포함), 최종 Reviewer 재확인. 전체 회귀는 다시 돌리지 않습니다.
- [ ] **Step 4: 커밋(Orchestrator)**

---

## 최종 검증 (모든 task 수락 뒤)

**합친 관련 테스트(출처 task)**

| 테스트 | 출처 |
|---|---|
| `tests/node/safe-fs-path-model.test.mjs`, `runtime-ts-contract.test.mjs`, `runtime-assets.test.mjs` | T2 (T5, T6, T8, T10) |
| `tests/node/native-loader.test.mjs` | T2, T4, T5, T8 |
| `tests/node/targets.test.mjs` | T3, T7 |
| `tests/node/transaction.test.mjs`, `transaction-drift.test.mjs`, `transaction-readonly.test.mjs`, `uninstall.test.mjs`, `recovery.test.mjs`, `global-config.test.mjs`, `role-routing-install.test.mjs`, `install.test.mjs`, `shell-completion.test.mjs` | T3 |
| `tests/node/safe-fs.test.mjs`, `safe-fs-win32.test.mjs`, `native-readdir.test.mjs`, `manifest.test.mjs`, `package.test.mjs` | T4 (T2, T8) |
| `tests/node/safe-fs-no-follow.test.mjs`, `mcp-registration.test.mjs`, `mcp-management.test.mjs` | T5, T10 |
| `tests/node/safe-fs-owner.test.mjs` | T6 |
| `tests/node/upgrade-state.test.mjs`, `upgrade-snapshot-scope.test.mjs` | T7 |
| `tests/node/safe-fs-process-job.test.mjs` | T8 |
| `tests/node/runtime-core.test.mjs`, `upgrade-harness.test.mjs`, `installed-layout-golden.test.mjs` | T9 (T2) |
| `tests/node/role-routing-dispatch.test.mjs`, `role-observe.test.mjs`, `role-supervisor-descendants.test.mjs`, `grok-sandbox.test.mjs`, `tool-access.test.mjs`, `tool-access-scratch.test.mjs`, `native-host-service.test.mjs`, `host-service.test.mjs`, `capability-surfaces.test.mjs` | T10 |
| `tests/node/runtime-versions.test.mjs`, `release-artifact.test.mjs` | TI |

**계약 테스트와 check 스크립트:**
- 계약 테스트
- `safe-fs*.test.mjs`: C11, C1, C2, C3, C4
- `native-loader.test.mjs`: C8, C9, J62
- `targets.test.mjs`: C10, C11
- `runtime-core.test.mjs`: C12
- `runtime-ts-contract.test.mjs`: 모듈 43개, import 시 파일 접근 없음
- check 스크립트: `npm run check:manifest`, `npm run check:baselines`, `npm run check:role-policy`, `node scripts/build-mcp.mjs --check`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/check-installer-parity.mjs`

**CI(사용자 승인 뒤 push와 dispatch):** `native-prebuilds.yml`의 `windows`, `macos`(2), `linux`(2) job이 모두 성공해야 합니다. win32 케이스 skip은 0이어야 합니다(spec 완료 기준 1).

**다시 확인할 task 간 파일 겹침:**
- `src/runtime/host-native.mts`, `lib/runtime/`, `shared/skill/runtime/`, `tests/node/fixtures/runtime-exports.json`(T2, T5, T6, T8, T10)
- `lib/safe-fs/native.mjs`(T2, T5, T8)
- `native/binding_win.c`, `native/binding.gyp`, `scripts/build-native.mjs`, `scripts/update-manifest.mjs`, `package.json`, `lib/installer/manifest.mjs`(T2, T4, T8)
- `lib/installer/targets.mjs`, `tests/node/targets.test.mjs`(T3, T7)
- `tests/node/native-loader.test.mjs`(T2, T4)
- `tests/node/safe-fs-no-follow.test.mjs`(T5, T10)

**잠정 트리거 판단:** 트리거됨.
- 이유: 공유 계층(safe-fs, installer 경로 순회, runtime core 배치, runtime 20줄, runtime 모듈 목록)을 바꾸므로 영향 범위가 넓습니다.
- 대체 확인 목록: 위 합친 관련 테스트, CI 5개 job, check 스크립트 6개.
- 대체가 충분한지는 final-mode Tester가 판정합니다.

**전체 회귀:** Orchestrator가 final-mode Tester를 배정하기 전에 사용자에게 실행 여부를 묻습니다(spec §12.1은 정하지 않음).

**최종 동작 확인:** 없음. P1에는 사용자 화면이 없습니다. 동작은 CI의 win32 실측 재현 테스트(W7, W9, W10, W13, P-1–P-5)와 C12 fixture 테스트로 확인합니다. Windows E2E는 P3, 실제 PC 확인은 §12.3입니다.

**Reviewer:** 위험도가 높으므로 모든 task를 수락하고 필요한 Tester가 끝난 뒤, 독립 Reviewer 1회가 전체 변경을 봅니다. 중점은 다음과 같습니다.
- C1의 reparse 거부와 실제 이름 검증
- 오류 code 대응
- C2 금지 규칙과 J62 addon 열기
- `FdHandle` 범위
- C3 `TokenUser` 전용과 `copySecurity`
- C4 suspended→assign 순서와 breakaway 금지
- C12의 host tuple 한정 복사, `native/` 미등록 파일 거부, runtimeHash 불변
- macOS 불변

## T1 결과 (T1 완료 후 Orchestrator가 기록)

| 항목 | 판정 | run ID | 반영 |
|---|---|---|---|
| P-1 `uv_open_osfhandle`·`fchmodSync` | 통과: 파일·디렉터리 HANDLE→fd 변환(동일 HANDLE 회수), `writeSync`/`readSync`/`fstatSync`/`closeSync`, `fchmodSync(0o444)`→attr 33, `0o666`→attr 32 | 50987629181 | 대안 X 불필요. C1·C2 그대로(J74), J67은 `fs.fchmodSync` 경로 |
| P-2 실제 이름 API | 통과: 8.3 `LONGDI~1`·대문자 열기 모두 `FileNormalizedNameInfo` 마지막 컴포넌트 `LongDirectoryName`. `FileNameInfo`는 별칭을 그대로 반환(사용 불가) | 50987629181 | `FileNormalizedNameInfo` 사용 |
| P-3 junction | 통과: tag `0xA0000003`, attributes `0x410` | 50987629181 | 그대로 |
| P-4 IGNORE_READONLY·공유 모드 | 통과: disposition `0x13`, rename `0x41`(READONLY 대상), share `0x7` 부모 보유 중 rename·delete | 50987629181 | 그대로 |
| P-5 빈 이름 재열기·DACL·`copySecurity` | 통과(owner 명시 설정 후): 재열기 access `0xE0000`, owner=TokenUser 설정, 보호 DACL, owner·DACL·보호 플래그 복사. **관리자(elevated) 실행의 새 파일 기본 owner는 TokenUser가 아님**(`defaultOwnerIsTokenUser:false`, 1차 실행 50987305047에서 owner 미설정 시 실패) | 50987629181 | J50대로 `setPrivate`가 owner를 명시 설정해야 함. ARC가 만들고 나중에 C3로 소유자를 검사하는 객체는 반드시 `setPrivate`(또는 생성 시 owner 지정)를 거쳐야 함 → T4·T6, P2 T5a 확인 항목 |
| P-6 빌드 | 통과(도구 수정 2회 후): runner는 Visual Studio 18(2026)이라 `node-gyp@11`은 인식 실패 → 저장소 고정 `node-gyp` 13.2.0 사용. `wWinMain` 런처는 `VCLinkerTool.AdditionalOptions`에 `/SUBSYSTEM:WINDOWS`, `/ENTRY:wWinMainCRTStartup` 필요 | 50987629181 | T4·T8 `binding.gyp`·`build-native.mjs`에 반영(저장소 node-gyp, 런처 링커 옵션) |
| P-7 addon 로드 중 core 교체(§14 #15) | (a) addon 로드 중 디렉터리 전체 rename 성공, (b) addon 파일 delete `EPERM`(NTSTATUS `0xC0000121`), (c) 새 트리 설치는 성공하나 이전 트리의 addon 파일 삭제 `EPERM` | 50987629181 | T9 설계 유지: 교체는 rename으로 가능. 이전 트리 정리는 실행 중이면 실패하므로 J20·§5.4 경로(경고/다음 실행 정리)로 처리, 안내는 P3 |
| C11 분류표 확정(§14 #14) | 확정. 잠정표 행은 모두 일치하고 호스트 행 6개를 추가함(아래 "T1 Step 5 확정 사항" 1) | — | T3 Files에 추가 행 포함 |
| C2 분류·`FdHandle` 합집합·dev/ino 사용처(§14 #16) | `verification.mts:302`는 비동기 열기. 합집합에 `stat({bigint})`, 위치 기반 `read`, `createReadStream({autoClose:false})` 추가(아래 2·3) | — | T5 `FdHandle`, T10 |
| runtime 버전 문자열 규칙 | 코드·테스트가 강제하는 증가 규칙은 없음. 리터럴 `cooperative-9`와 `baselineHash`·`expectedModules`는 `runtime-versions.test.mjs:11-36`에 고정됨. 이전 증가는 프로토콜 변경 plan에서 함께 함 | — | T2 계획대로 새 모듈 2개를 `RUNTIME_MODULE_PATHS`(41→43)와 `COOPERATIVE_RUNTIME_MODULES`(40→42)에 넣는다. 리터럴 `cooperative-9`는 유지하고, `runtime-versions.test.mjs`의 `expectedModules`와 `baselineHash`는 TI에서 갱신(T2 중 이 테스트 실패는 AJ25대로 deferred 판정). 아래 5 |


### T1 Step 5 확정 사항 (Scouter 분류 + Orchestrator 확인)

1. **C11 추가 호스트 행(T3 처리 대상)**
   - `lib/installer/transaction.mjs:17`, `:51`: `openRoot(path.dirname(...))` 부모 재열기 → C11 부모 재열기
   - `lib/installer/transaction.mjs:93`: `home+'/skills/arc'`, `home+'/agents/'+name` → `joinHostPath`
   - `lib/installer/transaction.mjs:94`: `path.dirname(spec.path)+'/'+stageName` → `joinHostPath`
   - `lib/installer/stage-cleanup.mjs:20`: `openRoot(path.dirname(area.path))` → C11 부모 재열기
   - `lib/installer/superpowers.mjs:45`: `snapshotSkill(root, absolute)`의 `absolute`는 호스트 절대 경로(`uninstall.mjs:5,21`이 호출). 절대 링크 대상 비교 `raw.startsWith(absolute+'/')`와 `split('/')` → `isWithinHostPath(absolute, raw)`와 `splitHostPath`
   - 확정 논리 행: `plan.mjs:32`, `superpowers.mjs:102,137`, `ui-skills.mjs:38,76,93`, `manifest.mjs`(핸들 기반 순회). `lib/safe-fs`, `lib/mcp`에는 조합 없음. `lib/release`, `lib/watch`는 범위 밖.
2. **C2 분류**: `src/runtime/verification.mts:302`는 비동기 열기(`fs.open` → `stat`, `readFile`, `close`). `native-host-service.mts:101`도 비동기 열기(`stat`, 위치 기반 `read`). `role-routing.mts:143`은 `close`만 씀.
3. **`FdHandle` 합집합(T5가 구현)**: `fd`, `stat(options)`(`{bigint:true}`, `role-routing.mts:49-51`), `readFile(options)`(`'utf8'` 포함), 위치 기반 `read(buffer, offset, length, position)`(`role-supervisor.mts:406`, `tool-access.mts:970`, `native-host-service.mts:104` 이후), `createReadStream({autoClose:false})`(`role-observe.mts:338`), `close()`. spec C2 기본 목록의 `write`, `writeFile`, `sync`는 runtime 사용처가 확인되지 않았지만 유지. `readFile` flag 2곳(`role-routing.mts:531`, `tool-access.mts:833`)은 `node:fs/promises`.
4. **dev/ino**: 열린 handle과 비교하는 곳은 `cooperative.mts:330`, `git-evidence.mts:165,181,183`, `role-routing.mts:39,50-51,73,83,86`, `target-preparation.mts:30`, `verification.mts:302`, `tool-access.mts:956,964`, `role-observe.mts:311,333,348,381`, `lib/installer/acquisition.mjs:164`. win32에서 T5 `fstatIdentity`로 같은 비교를 해야 함(T10).
5. **runtime 버전**: 위 표대로. P2·P4가 `COOPERATIVE_RUNTIME_MODULES` 안의 모듈(`host-service`, `tool-access` 등)을 바꿀 때는 각 plan TI가 `baselineHash`만 갱신하고 리터럴은 유지함(이전 증가는 협업 프로토콜 변경 때였고, 이번 변경은 프로토콜을 바꾸지 않음).
6. **P-5에서 나온 구현 확인 항목**: 관리자(elevated) 실행 시 새 객체의 기본 owner는 `TokenUser`가 아님. C3로 나중에 소유자를 검사하는 객체는 만들 때 `setPrivate`(owner 명시)를 거쳐야 함 → T4·T6 테스트에 "elevated 기본 owner에서도 ARC가 만든 객체가 검사를 통과" 케이스 추가, P2 T5a에 같은 확인 전달.
7. **P-6에서 나온 빌드 사항**: T4·T8 `binding.gyp` 런처 타깃에 `VCLinkerTool.AdditionalOptions: ["/SUBSYSTEM:WINDOWS", "/ENTRY:wWinMainCRTStartup"]`. Windows 빌드는 저장소 고정 `node-gyp` 13.2.0(VS 2026 지원)을 씀.

## 자체 검토

1. **spec 범위**
 - 계약별 담당 task:
   - C11: T2, T3이고 grep 분류는 T1입니다.
   - C1: T4입니다.
   - C2: T5, T10입니다. J62는 T2·T4, J63은 T5, J74는 T4입니다.
   - C3: T4(네이티브), T6(JS)이고 `copySecurity`가 포함됩니다. J67은 T1 P-1과 대안 X 분기에서 다룹니다.
   - C4: T8입니다.
   - C8: T2, T8입니다. C9: T2입니다. C10: T7입니다.
   - C12: T2(로더, 모듈 수), T9(설치기)입니다. J60, J61이 근거입니다.
 - 그 밖의 항목: `binding.gyp`, `build-native.mjs`, CI는 T4·T8, J70은 T2·T4·T8, J72는 TI입니다. §14 #11·#14·#15·#16은 T1입니다.
 - 범위 밖: `arc-sandbox`는 P4, §5.3 검증·보존·`chmod`는 P3, runtime C3·C4 적용과 `job.json`·`resolveHome`은 P2, prebuild 커밋과 필수 tuple은 P5입니다.
2. **step 점검:** 각 코드 step에 시그니처와 spec 값(플래그 `0x13`/`0x41`/`0x2`, 종료 코드, 이름 규칙, C12 파일 표와 mode)이 있습니다. 대안 X와 P-5 hold 지점을 해당 task에 표시했습니다.
3. **타입 일관성**
 - `openNoFollowSync`, `openNoFollow`, `FdHandle`, `fstatIdentity`는 T5, T10, 공개 계약에서 같습니다.
 - `loadNativeFrom`·`resolveNativeExecutableFrom`(T2)과 lib 래퍼 `loadNative`·`resolveNativeExecutable`의 인자 이름(`root`, `artifactDirectory`, `runtime`)이 같습니다.
 - `descriptorOf`는 T4에서 만들고 T6에서 씁니다.
 - `jobOpen`, `jobTerminate`, `jobProcessIds`는 네이티브와 JS에서 이름이 같습니다.
4. **Review Focus:** 5개 줄 모두 T2와 T4에 테스트가 있습니다.
5. **분량:** 코드 본문 없이 시그니처, 단언, 플래그 값만 적었습니다.
