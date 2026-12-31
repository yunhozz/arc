# Windows 설치 지원과 Linux Chrome 연결 설계

- 날짜: 2026-12-22
- 난이도: Architectural (A1, A2)
- 위험도: 높음. 파일 경쟁 방지, 소유자 확인, 브라우저 격리라는 보안 경계를 OS별로 다시 구현한다. 공유 계약을 추출하고 prebuild 4개를 다시 빌드하므로 macOS·Linux 회귀 위험도 있다.
- 기준: `master` `83fec0de` (v0.8.6)
- 작업 브랜치: `feat/windows-install-support`
- 이후 계획: §17의 5개 plan
- 상태: v21. v3 사용자 승인("승인, 4차 측정도 진행해"), v4 사용자 승인("승인") 후 plan 초안 교차 검토로 드러난 공백을 메움(C12, J60~J72, J74, 완료 기준 6 정정). v5 변경안 사용자 승인("승인"). v6: 시작 경로의 8.3 짧은 이름을 긴 이름으로 펼침(J75, 사용자 선택 "시작 경로만 펼치기"). v7: P1 최종 리뷰의 수정 사항 반영(J76~J80, 사용자 승인). v8: `aclDigest`에서 자동 상속 표시 제외(J81, 위임 승인). v9: P2 실행 시작. runtime의 디렉터리 열기·비공개 생성과 식별값 정밀도 추가(J82, 위임 승인). v10: P2 최종 리뷰 반영. win32의 `git` 실행 규칙(J83)과 D14의 준비 단계 판정 추가(위임 승인). v11: P4 실행 시작. D15 행을 §11에서 §16으로 옮기고, §9.5의 pin 위치와 §9.1의 안내 문구 전달 방식을 실제 코드에 맞춤(위임 승인, 동작 결정 변경 없음). v12: P4 T1 측정 반영(§9.3 확인 결과와 시작 대기 시간, §9.7 Claude 임시 경로 규칙, §14 #4·#8·#10·#13, 위임 승인)과 D16(사용자 결정). 열린 결정 없음. v13: P4 최종 리뷰 반영. seccomp `socketpair()`의 type 제한(J84, 위임 승인), Linux 기동 실패 사유(J85, 사용자 선택 "spec을 구현에 맞춤"), relay 연결별 세션(J86, 사용자 선택 "지금 고치기"). v14: J86에 다른 연결의 세션 이벤트를 버리는 규칙을 추가(위임 승인). v15: P3 실행 시작. Windows 측정(CI 51260160857, 51261891547, 51262303941)을 반영해 `copySecurity`의 기록 방식(J87), `isPrivate`와 `jobClose`(J88, J89), 서비스 생존 판정(J90), 공유 위반 판정(J91), npm 위치 해석(J92)을 정하고, C5와 §1의 `acquisition.mjs` 범위 불일치를 §1 기준으로 정리(위임 승인, 지원 범위 변경 없음). v16: Run 값의 260자 제한 때문에 런처 인자를 파일로 옮김(J93, 위임 승인, 사용자에게 보이는 동작 변경 없음). v17: Windows 간헐 실패의 원인으로 확인된 상태 파일 교체와 잠금 생성의 경쟁을 고침(J94, 위임 승인, 지원 범위 변경 없음). v18: J94의 대상에 workflow 상태 파일을 추가(위임 승인). v19: P3 최종 리뷰 반영. win32 로그 회전의 교체 방식(C7), `service.json`이 손상됐을 때의 `stop`(J95), 상태 파일 교체 실패의 원래 오류 유지(C2)(사용자 선택 "3건 모두 지금 고치기"). v20: P5 실행 시작. README가 `f8dbb957`에서 정리되어 브라우저 문장이 운영 문서에만 남았으므로 §10 문서 항목과 J71을 현재 위치에 맞춤(위임 승인, 동작 결정 변경 없음). v21: Windows 서비스 복구와 배포 전 prebuild 검사 반영. `service.json`이 없거나 손상됐을 때의 `jobName`, `write`, `stop`과 호출 순서(C7, J95), `npm-publish.yml` 설명(사용자 승인 "둘다 승인").

## 1. 목적

Windows를 쓰는 사용자도 ARC를 직접 설치해 macOS와 같은 기능을 쓰게 한다. 같은 작업에서 Chrome 화면 점검 연결(`browser-cdp`)을 Linux에서도 쓸 수 있게 한다.

### 목표

- Windows 10 1809(build 17763) 이상과 Windows 11의 x64 PC에서 `npm i -g @yunhozz/arc`로 설치한 뒤 `arc`를 실행할 수 있다.
- Windows에서 다음 기능이 macOS와 같게 동작한다.
  - Standalone, Mixed 라우팅
  - 설정, 업데이트, 제거
  - ARC MCP 서버 로그인 시 자동 실행
  - `agent-browser`
  - `arc watch`

  예외는 §1 "하지 않는 것"과 §15(D14)에 적는다.
- 보안 보호를 macOS·Linux와 같은 수준으로 Windows 방식으로 구현한다. 대상은 다음 네 가지다.
  - 파일 바꿔치기 방지
  - 다른 사용자가 만든 파일 거부
  - 본인 전용 권한
  - 프로세스 묶음 정리
- Linux에서 `browser-cdp`를 관리자 권한 없이 macOS와 같거나 더 강한 격리로 제공한다.
- macOS 동작은 바꾸지 않는다.

### 하지 않는 것

- Windows arm64 지원(D2).
- Windows `browser-cdp`. 동등 격리 수단이 확인되지 않아 hold하고 이유를 안내한다(D13).
- Windows에서 CLI 자체 샌드박스에 의존하는 Mixed 위임. 측정 전까지 hold한다(D14, §15).
- `browser-playwright-*` host service의 Linux·Windows 지원(J47).
- Gemini CLI가 Antigravity CLI로 대체되는 문제. Windows와 무관한 제품 전체의 문제다.
- 메인테이너의 Windows 개발 환경 지원(`scripts/update-skills.sh`, `lib/installer/acquisition.mjs` 경로).
- Linux tool-access 판정값(`src/runtime/tool-access.mts:178-216`)의 재측정. Linux에서 바꾸는 것은 §9.7의 임시 경로 위치뿐이고 판정값은 그대로다.
- 관리자 명령을 ARC가 직접 실행하는 일(D6).

### 완료 기준

1. `windows-2025` CI에서 `win32-x64` prebuild(`arc_safe_fs.node`, `arc-launcher.exe`)가 빌드되고, 로더 검증과 관련 테스트를 통과한다.
2. Windows에서 install, reapply, preset 전환, uninstall이 C11·C1·C2·C3을 거쳐 원자적으로 끝난다. 실패하면 롤백한다. Windows E2E 테스트(§12.1)로 확인한다.
3. Windows에서 ARC MCP 서버가 HKCU Run으로 로그인 시 콘솔 창 없이 시작된다. 비정상 종료하면 2초 뒤 다시 시작하고, `arc` Status에서 켜고 끌 수 있다.
4. Windows에서 4개 CLI(`.exe` 또는 npm cmd-shim)를 찾아 실행하고, Claude MCP 등록이 동작한다.
5. Windows Mixed 위임이 C4 Job으로 묶이고, 취소하거나 시간이 지나면 남는 프로세스 없이 정리된다. 위임 범위는 D14(§15)를 따른다.
6. Linux(`ubuntu-24.04` CI)에서 `browser-cdp`가 Landlock + seccomp 격리 아래에서 bridge 경로로 동작한다. 홈 읽기와 외부 네트워크가 차단되는 것을 테스트로 확인한다. native 경로의 서비스는 `browser-playwright-chromium` 하나뿐이라(`src/runtime/native-host-service.mts:24`) `browser-cdp`가 없다. macOS도 같다(J69).
7. Windows `browser-cdp`는 `isolation_unavailable`로 hold되고 안내 문구가 표시된다.
8. macOS 관련 테스트(§12.1의 기존 테스트)의 기존 기대값이 바뀌지 않는다.
9. README와 운영 문서(영문, 한국어)에 Windows 지원과 Linux Chrome 연결이 반영된다.

## 2. 배경과 근거

### 2.1 현재 Windows 차단 지점

- **로더**: `supportedTuple`은 `darwin`/`linux`가 아니면 `ARC_UNSUPPORTED_RUNTIME`을 던진다(`lib/safe-fs/native.mjs:17`). 헤더 검증은 Mach-O와 ELF만 처리한다(`lib/safe-fs/native.mjs:25-30`).
- **네이티브 바인딩**: POSIX fd 기준 API로만 구현되어 있다(`native/binding.c:3-13`, `:47-121`). export는 12개다(`native/binding.c:154`). 루트는 `/`로 시작해야 한다(`native/binding.c:42`). 컴포넌트 검사는 `/`만 거부한다(`native/binding.c:36`).
- **경로 순회**: installer가 절대 경로를 `'/'`로 자르고 잇는다. 해당 위치는 `lib/installer/targets.mjs:31-35,53`, `lib/installer/transaction.mjs:31-33,104`, `lib/installer/role-routing.mjs:194-196`, `lib/installer/uninstall.mjs:16-17,21`, `lib/installer/stage-cleanup.mjs:26,37`, `lib/installer/plan.mjs:106`, `lib/installer/global-config.mjs:155`다.
- **safe-fs 사용 범위**: installer와 관리 기능 전체가 safe-fs를 거친다(`lib/installer/install.mjs:8-44`, `lib/installer/package-references.mjs:35`, `lib/management/operations.mjs:36`, `lib/management/update.mjs:14`).
- **트랜잭션**: mode를 설정한 뒤 검증하고(`lib/installer/transaction.mjs:74-75`), symlink를 재생성한다(`lib/installer/transaction.mjs:69,81`). 현재 ARC payload에는 링크가 없다(`shared/skill/references/superpowers-provenance.json:25` `"links": {}`).
- **MCP 서비스**: darwin이 아니면 모두 systemd로 처리한다(`lib/installer/mcp-service.mjs:59-67`).
- **CLI 실행**: 셸 없이 `execFile`로 실행한다(`lib/management/mcp.mjs:20`, `lib/installer/mcp-registration.mjs:33`). PATH 탐색은 확장자 없는 이름과 `X_OK`로 하며, 빈 PATH 항목은 cwd로 해석한다(`src/runtime/local-cli.mts:37-42`).
- **MCP env**: `pickEnv`는 대소문자를 구분하는 화이트리스트만 통과시킨다(`lib/mcp/config.mjs:8-19,39-47`).
- **프로세스 그룹**: `kill(-pid)`를 쓴다(`src/runtime/role-supervisor.mts:323,359,745-746`, `src/runtime/role-bridge.mts:424-426`, `src/runtime/host-service.mts:249,253`). `ps`도 쓴다(`src/runtime/role-supervisor.mts:118-123,149-156`).
- **uid**: §4 C3의 교체 위치 목록과 같다.
- **`O_NOFOLLOW`**: §4 C2의 위치 25곳에서 쓴다. `lib/management/lock.mjs:34`는 `?? 0`으로 명시적으로 약화한다.
- **임시 경로**: `/private/tmp` 고정(`src/runtime/host-service.mts:63,66`, `src/runtime/tool-access.mts:274,325,614`).
- **browser-cdp**: macOS 고정 경로(`src/runtime/host-service.mts:31-32`)와 sandbox-exec(`src/runtime/host-service.mts:96-100,298-304`)에 묶여 있다.

### 2.2 이미 Windows를 고려한 부분

- Git 설정을 비울 때 `NUL` 분기가 있다(`lib/watch/git.mjs:16`, `lib/management/workflow.mjs:11`, `src/runtime/git-evidence.mts:32`, `src/runtime/scope.mts:25`, `src/runtime/target-preparation.mts:118`, `src/runtime/verification.mts:283`, `src/runtime/role-observe.mts:261`).
- `pathToFileURL`을 쓴다(`lib/installer/runtime-core.mjs:23`).
- `resolveHostPaths`가 platform 인자를 받는다(`src/runtime/tool-access.mts:556`).

### 2.3 Spike 증거

Spike run은 50952866280, 50955309334, 50969373079이다. 실행 환경은 다음과 같다.
- Windows: `windows-2025`(Windows Server 2025 build 26100, 관리자 계정, 개발자 모드 ON)
- Linux: `ubuntu-24.04`(kernel 7.0, Landlock ABI 8)

표준 계정, Win10 1809, 개발자 모드 OFF, Landlock ABI 4 커널에서의 결과는 미확인이다(§12.3, §14).

| ID | 결과 | 설계 반영 |
|---|---|---|
| W1 | HKLM App Paths로 Chrome 경로를 찾았다 | Windows cdp는 hold이므로 사용하지 않는다(§9) |
| W2/W2b | AppContainer 7개 구성이 모두 0x80000003으로 종료했다 | AppContainer 기각 |
| W3–W5 | Low IL + 제한 토큰 + Job에서 Chrome이 기동했고 pipe·TCP가 동작했다 | 참고 |
| W6/W6b | Low IL: 홈 읽기 가능, 홈 쓰기 차단, OS 수준 네트워크 차단 없음 | Windows cdp hold(D13) |
| W7 | Job `KILL_ON_JOB_CLOSE`, 상속, CREATE_SUSPENDED→Assign→Resume 동작, breakaway 미허용 확인 | C4 |
| W8 | `O_NOFOLLOW`/`O_NONBLOCK`/`O_DIRECTORY`가 undefined다 | C2 |
| W9 | 네이티브 디렉터리 `FlushFileBuffers` 성공, Node `fsyncSync(dir)` EPERM | C1 sync |
| W10 | `NtCreateFile` RootDirectory 상대 열기, `FILE_OPEN_REPARSE_POINT`, `FileDispositionInfoEx` POSIX, `NtSetInformationFile` `FILE_RENAME_INFORMATION(Ex)` RootDirectory 상대 rename(flags 0/REPLACE/POSIX) 성공 | C1 |
| W11 | 부모 핸들 재검증 뒤 `CreateSymbolicLinkW` 성공(개발자 모드 ON), `FSCTL_GET_REPARSE_POINT` 성공 | C1 symlink |
| W12 | HKCU Run add/query/delete 성공(관리자 계정) | C7 |
| W13 | `/SUBSYSTEM:WINDOWS` 런처 + `CREATE_NO_WINDOW` 자식의 `GetConsoleWindow()=NULL` | C7 |
| W14 | 127.0.0.1 listen 성공, 방화벽 프롬프트 여부 미확인 | 실제 PC 확인 |
| W15 | `@agent-browser/cli-win32-x64-msvc`의 실행 파일은 `bin\agent-browser.exe`, 0.45.1 | §7.4 |
| W16 | npm shim: `claude.cmd`→`claude.exe`, `codex.cmd`·`gemini.cmd`→node+JS, `.cmd` 직접 spawn 시 EINVAL | C5 |
| W17 | MSVC 14.52, vswhere+vcvarsall로 빌드 성공 | §10 |
| W18 | node 명령줄 32,700자 성공, 32,720자부터 ENAMETOOLONG | C5 길이 한도 |
| W-R1 | 제한 토큰 4조합 모두 Chrome 기동 실패 | Windows cdp hold |
| W-R3 | 관리자 방화벽 규칙(Chrome 사본 551MB)으로 외부 HTTP 차단은 관찰됐으나 홈 읽기는 차단되지 않았다 | Windows cdp hold |
| L1 | `/opt/google/chrome/chrome` Chrome 158 | §9.2 |
| L2–L5, L7 | userns 제한으로 bwrap 불가 | bwrap 기각 |
| L8 | Landlock 아래에서 Chrome과 CDP pipe 동작, 홈 file:// 차단 | §9.3 |
| L-R1 | Landlock + seccomp(AF_INET/AF_INET6 → EACCES), `--use-gl=swiftshader`에서 Chrome과 pipe 동작. 홈 차단, 외부 HTTP/WebSocket `ERR_INTERNET_DISCONNECTED`, UDP/TCP6 socket EACCES, 정리 후 잔존 0 | §9.3(§9.3의 강화 규칙은 미측정, §14 #10) |

## 3. 지원 범위 (S1)

- **OS**
  - macOS 13 이상(기존, 변경 없음)
  - Linux glibc 2.28 이상 arm64/x64(기존)
  - Windows 10 1809 이상 / Windows 11 x64(신규)
- **Node.js**: 22 이상(`package.json:9-10`, 변경 없음).
- **설치**
  - `npm i -g @yunhozz/arc` 다음 `arc`.
  - 소스 실행용으로 `install.cmd`를 추가한다. `install.command:1-15`와 같은 순서다.
  - 관리자 권한이 필요 없게 하는 것을 목표로 한다.
- **플랫폼 CLI**: Claude Code, Codex, Gemini, Grok. 각 CLI의 OS 요구 사항은 그 CLI를 따른다(예: Gemini CLI는 Windows 11 24H2 이상). 없으면 기존 availability 표시를 쓴다.
- **기능**
  - Windows: `browser-cdp`(hold, D13), `browser-playwright-*`(hold, J47), CLI 샌드박스 의존 위임(hold, D14)을 제외하면 macOS와 같다.
  - Linux: `browser-cdp`를 추가한다.

## 4. 공유 계약

각 계약은 그 계약을 쓰는 첫 작업보다 먼저 정의하고 테스트한다. 정의 순서는 §17.2에 있다.

### C11. 호스트 경로 모델

새 모듈 `lib/safe-fs/path-model.mjs`를 둔다. 호스트 절대 경로를 다루는 모든 지점은 이 모듈을 쓴다.

**API**
- `splitHostPath(absolute) -> {root, parts}`
- `joinHostPath(root, parts)`
- `isWithinHostPath(base, candidate)`
- `hostSep`

**POSIX**: `root='/'`, `parts=absolute.split('/').filter(Boolean)`, `hostSep='/'`. 기존 동작과 같다(`lib/installer/targets.mjs:30-31`).

**win32**
- 허용하는 절대 경로는 드라이브 문자 형식 `X:\…`뿐이다. `/`는 `\`로 정규화한다.
- 거부하는 경로: UNC(`\\server\share`), `\\?\`, `\\.\`, `\??\`, 드라이브 상대(`C:foo`).
- `root='X:\'`(대문자 정규화)다. 네이티브 `openRoot`는 이를 `\??\X:\`로 연다.
- 컴포넌트 거부 규칙(`TargetConfigurationError('Unsafe destination component')`):
  - 빈 문자열, `.`, `..`
  - 문자 `< > : " / \ | ? *`와 코드 0–31을 포함한 것. `:`을 막으므로 ADS도 차단된다.
  - 끝이 `.`이나 공백인 것
  - 확장자와 무관하게 대소문자를 무시한 `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`
- 8.3 짧은 이름은 두 경우로 나눈다(J75).
  - 호스트가 넘긴 시작 경로(`openRoot` 인자, C11로 컴포넌트를 걷는 호스트 절대 경로): 열기 전에 `GetLongPathNameW`로 긴 이름으로 펼친다. reparse point는 따라가지 않으므로 펼친 뒤의 컴포넌트 검사와 reparse 거부는 그대로 적용된다. 사용자 이름이 긴 계정의 `TEMP`(`C:\Users\LONGUS~1\...`)가 이 경우다.
  - 그 안에서 여는 이름: C1 `openAt`이 열 때마다 실제 이름을 검증해 막는다(아래 C1).

**적용 위치**
- 확인된 위치: §2.1 "경로 순회"의 위치 전부와 `lib/installer/transaction.mjs:28`(`path.dirname` 재열기).
- 분류 규칙: 호스트 절대 경로를 자르거나, 잇거나, 접두 비교하는 코드는 C11로 바꾼다. 패키지·payload·tree 안의 상대 키(manifest 키, `superpowers.mjs`, `skill-sources.mjs`, `ui-skills.mjs`, `package-references.mjs:16`, `transaction.mjs:66`의 tree 키)는 논리 구분자 `'/'`를 유지한다. 이 키들은 핸들로 한 컴포넌트씩 걷는다.
- 전체 목록은 plan 1 첫 작업에서 확정한다. `lib/installer`, `lib/management`, `lib/mcp`, `lib/safe-fs`에서 `split('/')`, `+'/'`, `'/'+`, `openRoot('/')`, `` `${…}/ ``를 grep하고, 각 결과를 위 규칙으로 분류해 plan에 표로 남긴다.
- snapshot 키는 `joinHostPath`가 만든 경로를 쓴다. 그래서 `path.join`으로 만든 `managedPaths`와 키가 일치한다.

### C1. Windows safe-fs 바인딩

`native/binding.c:154`의 export 12개를 이름과 인자 순서를 유지한 채 win32에서 구현한다. `symlink`에는 인자 하나를 추가한다(아래). `lib/safe-fs/index.mjs:45-67`의 `DirectoryHandle` API는 `symlink`의 `kind` 인자 말고는 바꾸지 않는다.

**공통 규칙 (win32)**
- 모든 열기의 ShareAccess는 `FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE`다.
- 모든 상대 열기는 `FILE_OPEN_REPARSE_POINT`를 지정한다.
- 열린 뒤 `GetFileInformationByHandleEx(FileNormalizedNameInfo)`의 마지막 컴포넌트를 요청한 이름과 대소문자 무시로 비교한다. 다르면(8.3 별칭 등) 핸들을 닫고 `EINVAL` 의미의 `Unsafe destination component`로 거부한다. 이 검증은 plan 1 첫 작업에서 실측하고, 실패하면 `FileNameInfo`로 대체한다.

| export | win32 구현 | 근거 |
|---|---|---|
| `openRoot(path)` | 먼저 `GetLongPathNameW`로 8.3 짧은 이름을 펼친다(J75, reparse point는 따라가지 않음). C11 `splitHostPath`로 나눈 뒤 드라이브 루트를 열고, 컴포넌트마다 `NtCreateFile`(RootDirectory=이전 핸들, `FILE_DIRECTORY_FILE`)로 연다. 각 컴포넌트가 reparse point면 거부한다 | W10 |
| `openAt(fd, name, dir, create, exclusive, mode, write)` | `name`은 단일 컴포넌트여야 한다(C11 규칙). `NtCreateFile` RootDirectory 상대로 열고 타입을 검사한다. `create`/`exclusive`는 `FILE_OPEN_IF`/`FILE_CREATE`에 대응시키고, mode는 §5.3으로 적용한다 | W10 |
| `mkdir(fd, name, mode)` | `FILE_CREATE`와 `FILE_DIRECTORY_FILE`, 그다음 §5.3 | W10 |
| `unlink`/`rmdir` | 대상을 `DELETE` 권한으로 상대 열기 한 뒤 `FileDispositionInfoEx`(`FILE_DISPOSITION_DELETE\|FILE_DISPOSITION_POSIX_SEMANTICS\|FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE`) | W10 |
| `rename(src, name, dst, newName)` | 원본을 `DELETE` 권한으로 상대 열기 한 뒤 `NtSetInformationFile` `FileRenameInformationEx`(RootDirectory=dst, flags `FILE_RENAME_REPLACE_IF_EXISTS\|FILE_RENAME_POSIX_SEMANTICS\|FILE_RENAME_IGNORE_READONLY_ATTRIBUTE`) | W10(3차) |
| `renameExclusive` | 같은 호출을 flags `FILE_RENAME_POSIX_SEMANTICS`로 한다(ReplaceIfExists 없음) | W10(3차) |
| `setTimes(fd, atimeNs, mtimeNs)` | `SetFileTime`. ns를 100ns 단위로 바꾼다 | B2 |
| `symlink(fd, name, target, kind)` | `kind`는 `'file'\|'dir'\|'junction'`이다. 동작은 아래 "링크 생성"에 적는다 | W11 |
| `readlink(fd, name)` | `FSCTL_GET_REPARSE_POINT`. `{target, kind}`를 반환하고, symlink(0xA000000C)와 junction(0xA0000003)을 구분한다 | W11 |
| `readDir(fd)` | `FileIdBothDirectoryInfo` 열거, `.`과 `..` 제외 | B2 |
| `lstat(fd, name)` | `FILE_ID_INFO` + `FILE_BASIC_INFO` + `FILE_STANDARD_INFO` | B1 |

**링크 생성**
- `junction`: 부모 핸들에서 디렉터리를 상대로 만들고, 그 핸들에 `FSCTL_SET_REPARSE_POINT`(mount point)를 설정한다. 경로를 다시 거치지 않는다.
- `file`/`dir`
  1. 부모 핸들의 `FILE_ID_INFO`를 확인한다.
  2. `CreateSymbolicLinkW`(디렉터리면 플래그 1, 개발자 모드면 플래그 2 추가)를 호출한다.
  3. 같은 부모 핸들로 `name`을 `FILE_OPEN_REPARSE_POINT` 상대 열기 한다. 부모 FileId가 그대로인지, reparse 대상이 `target`과 같은지 확인한다.
  4. 다르면 그 객체를 C1 `unlink`로 지우고 실패시킨다.
- POSIX `symlink`는 `kind`를 무시한다.

**추가 export** (POSIX 구현도 둔다)
- `fstat(fd)`: `lstat`과 같은 형태로 반환한다.
- `sync(fd)`: win32는 `FlushFileBuffers`(W9), POSIX는 `fsync`.
- `setPrivate(fd)`, `aclDigest(fd)`, `ownerIsCurrentUser(fd)`: C3 계약.
- `openNoFollowFd(path, flags, mode)`: C2 계약.
- `processTable()`, `jobOpen(name)`, `jobTerminate(handle)`, `jobProcessIds(handle)`: C4 계약.

**stat 반환 형식** (win32)
- 필드는 `{dev, ino, mode, nlink, uid, gid, size, atimeNs, mtimeNs, ctimeNs, birthtimeNs, atimeMs, aclDigest, linkKind}`이고 BigInt다.
- `dev`는 64비트 볼륨 시리얼, `ino`는 128비트 FileId, `uid`와 `gid`는 `0n`, `birthtimeNs`는 CreationTime이다. POSIX 반환 필드(`native/binding.c:137-150`)와 이름을 맞춘다.
- `mode`의 타입 비트: 디렉터리 `0o040000`, 파일 `0o100000`, symlink·junction `0o120000`.
- 권한 비트는 READONLY 속성에서 만든다. 파일은 READONLY가 없으면 `0o666`, 있으면 `0o444`이고, 디렉터리는 `0o777`이다.
- symlink·junction이 아닌 reparse point(cloud placeholder, AppExecLink 등)는 타입 `0`이다. 기존 규칙에 따라 "Special file"로 실패한다(`lib/installer/transaction.mjs:70`, J51).

`ntdll`의 `NtCreateFile`/`NtSetInformationFile`은 `GetProcAddress`로 동적 로드한다(W10).

**실측 (plan 1 첫 작업, §14 #11)**: 다음을 W10 재현 테스트와 함께 확인한다. 실패하면 해당 항목은 hold하고 plan 1을 멈춘다.
- IGNORE_READONLY 플래그
- 공유 모드에서 보유 중인 디렉터리 핸들이 자체 rename을 막지 않는지
- junction 핸들 생성
- `FileNormalizedNameInfo` 검증

### C2. `openNoFollow`

- **시그니처**: `openNoFollow(filename, flags, mode)`. 반환값은 Node fd다. 동기형 `openNoFollowSync`(fd 반환)와 비동기형 `openNoFollow`를 함께 둔다. 비동기형은 POSIX에서 `fs.promises.open`의 `FileHandle`을 반환하고 기존과 같다. win32에서는 C2 fd를 감싼 `FdHandle`을 반환한다. Node에는 fd에서 `FileHandle`을 만드는 공개 API가 없기 때문이다.
  - `FdHandle`은 plan 1 첫 작업의 사용처 목록에 나온 메서드의 합집합만 구현한다. 기본값은 `fd`, `read`, `readFile`, `write`, `writeFile`, `stat`, `sync`, `close`다.
  - 목록 밖의 메서드를 호출하면 `TypeError`를 던진다.
  - `stat()`은 `fs.fstat`과 같은 결과를 낸다. dev/ino로 동일성을 비교하는 곳은 C1 `fstat`을 쓴다(J15).
  - 호출 지점은 지금처럼 `finally`에서 `close()`한다(J63).
- **POSIX**: 기존과 같이 `fs.constants.O_NOFOLLOW`를 붙여 연다.
- **win32**
  - 네이티브 `openNoFollowFd`가 C11로 검증한 경로를 C1 `openRoot` 방식으로 순회한다. J75에 따라 부모 경로의 8.3 짧은 이름은 펼치고, 마지막 이름은 펼치지 않고 실제 이름을 검증한다(J79). 마지막 컴포넌트를 `FILE_OPEN_REPARSE_POINT`로 연다. reparse point면 `ELOOP` 코드로 거부한다.
  - HANDLE은 node.exe가 export하는 `uv_open_osfhandle`로 Node·libuv의 CRT fd로 바꿔 반환한다. addon의 `_open_osfhandle`은 쓰지 않는다. CRT가 달라 fd 표가 다를 수 있다.
  - `O_NONBLOCK`과 `O_DIRECTORY`는 win32에서 무시한다. 둘 다 undefined다(W8).
  - C1·C3·C4 export의 `fd` 인자는 libuv CRT fd다. win32 네이티브는 node.exe가 export하는 `uv_get_osfhandle(fd)`로 HANDLE을 얻는다. `openRoot`·`openAt`이 반환하는 디렉터리 fd도 `uv_open_osfhandle`로 만든 CRT fd다. 대안 X를 쓰게 되면 이 규칙은 핸들 래퍼로 바뀐다(J74).
- **실측 (plan 1 첫 작업)**: `uv_open_osfhandle`로 얻은 fd로 `fs.readSync`/`writeSync`/`fstatSync`/`closeSync`가 동작하는지 확인한다. 실패하면 대안 X를 쓴다. 대안 X는 C2가 fd 대신 네이티브 핸들 래퍼(`read`/`write`/`close` export)를 반환하는 방식이며, `lib/safe-fs/index.mjs:29-43`의 `FileHandle.read/write`도 win32에서 이 export를 쓴다.
- **적용 위치** (grep `O_NOFOLLOW` 기준 25줄, 16파일. `src/runtime/role-observe.mts:331`은 상수 구조 분해이고 실제 열기는 `:332`이므로 호출 지점은 24곳)
  - `lib/installer/mcp-registration.mjs:124,125`
  - `lib/management/lock.mjs:34`
  - `lib/management/mcp.mjs:88`
  - `lib/safe-fs/native.mjs:41`
  - `src/runtime/cooperative.mts:329`
  - `src/runtime/git-evidence.mts:178`
  - `src/runtime/grok-sandbox.mts:195,240,334`
  - `src/runtime/handoff-record.mts:66`
  - `src/runtime/native-host-service.mts:101`
  - `src/runtime/role-observe.mts:331,332`
  - `src/runtime/role-routing.mts:47,143,531`
  - `src/runtime/role-supervisor.mts:282,402,546`
  - `src/runtime/target-preparation.mts:28`
  - `src/runtime/tool-access.mts:833,961`
  - `src/runtime/ui-skills.mts:69`
  - `src/runtime/verification.mts:302`
- **분류** (plan 1 첫 작업이 확정한다)
  - 동기 열기: `lib/` 4파일, `grok-sandbox.mts:195,240,334`
  - 비동기 열기 13곳: `cooperative:329`, `git-evidence:178`, `handoff-record:66`, `native-host-service:101`, `role-observe:332`, `role-routing:47,143`, `role-supervisor:282,402,546`, `target-preparation:28`, `tool-access:961`, `ui-skills:69`
  - `readFile` flag 2곳: `role-routing:531`, `tool-access:833`. `openNoFollow`+`handle.readFile`로 바꾼다.
  - 미분류: `verification:302`(§14 #16)
- **금지 규칙**: `fs.constants.O_NOFOLLOW`를 OR 하거나 `?? 0`으로 대체하는 코드를 C2 모듈 밖에 남기지 않는다. 테스트가 `lib/`(빌드 산출물 `lib/runtime` 제외)와 `src/`를 grep해 이 규칙을 강제한다(§12.1).
- **여러 프로세스가 함께 쓰는 상태 파일의 교체**(J94): 위임 lease, heartbeat, worktree·repository 기록, 하위 프로세스·호스트 서비스 기록, 인계 기록, workflow 상태는 다른 프로세스가 읽는 도중에도 교체된다.
  - win32에서 Node의 `rename`은 대상이 열려 있으면 `EPERM`으로 실패하고, 교체하는 순간 대상이 `ENOENT`로 보일 수 있다(CI 51315420675). 그래서 C1의 네이티브 `rename`(`FILE_RENAME_POSIX_SEMANTICS`)으로 교체한다. 재시도로 대신하지 않는다.
  - 위임 잠금 파일을 만들 때 win32의 `EPERM`·`EACCES`·`EBUSY`는 이전 잠금이 지워지는 중일 수 있으므로 `EEXIST`처럼 제한 시간까지 다시 시도한다. 제한 시간이 지나도 같으면 지금처럼 `ARC_HOST_SANDBOX`다.
  - 교체에 실패하면 임시 파일 삭제 결과와 관계없이 교체의 원래 오류를 보고한다.
  - POSIX는 기존 `rename`과 잠금 규칙을 그대로 쓴다.
- **C2 모듈**: `lib/safe-fs/native.mjs`와 `src/runtime/host-native.mts`(C12 로더)를 뜻한다.
- **addon 자신을 여는 곳**(`lib/safe-fs/native.mjs:41`, C12 로더)은 순환 때문에 네이티브 `openNoFollowFd`를 쓸 수 없다. 다음 순서를 따른다.
  1. win32는 마지막 컴포넌트를 `fs.lstatSync`로 확인해 symlink·junction이면 거부한다.
  2. `fs.openSync(path,'r')`로 연다.
  3. `fstat` isFile, lstat과의 ino 일치, sha256(`:47`), PE 헤더(C8)를 검증한다.
  - 이 순서는 POSIX `O_NOFOLLOW`의 보호 범위(마지막 컴포넌트)와 같다. 검증 뒤 `require`하기까지의 경쟁은 `:49-51`의 신뢰 경계를 따른다(J62).

### C3. 소유자 확인과 본인 전용 권한

- **`currentOwner({real=false})`**
  - POSIX: `real`이면 `getuid()`, 아니면 `geteuid()`. 기존 호출 지점이 쓰던 함수를 그대로 유지한다. `role-dispatch-store.mts:105`와 `role-supervisor.mts:509,787`은 `getuid`, 나머지는 `geteuid`다.
  - win32: 토큰의 `TokenUser` SID.
- **`isOwnedByCurrentUser(handle)`**: 열린 핸들을 받는다.
  - POSIX: `fstat(handle).uid === currentOwner()`.
  - win32: `GetSecurityInfo(OWNER) == TokenUser`. `TokenOwner`(관리자 권한 실행 때의 Administrators)는 허용하지 않는다(J50).
  - path 기반 `lstat` 검사를 하던 곳은 C2로 연 뒤 핸들로 검사한다. win32의 C2 `openNoFollow`는 파일만 열므로, 디렉터리는 `openDirectoryNoFollowSync`로 연다.
  - win32에서 나중에 소유자를 검사할 디렉터리는 `mkdirPrivate`로 만든다. 관리자 권한 실행에서는 새 객체의 기본 owner가 `TokenUser`가 아니기 때문이다(J50).
  - win32에서 디렉터리가 같은지는 핸들에서 읽은 `{dev, ino}` BigInt로 비교한다. JSON에는 10진 문자열로 적는다(J82).
- **`setPrivate(handle)`**
  - win32: owner를 `TokenUser`로 하고, 보호된 DACL(상속 차단)을 설정한다. ACE는 TokenUser 모든 권한, SYSTEM 모든 권한 두 개다.
    - 디렉터리의 두 ACE에는 `SUB_CONTAINERS_AND_OBJECTS_INHERIT`를 지정한다. 그래야 안에 만든 파일과 이미 있던 자식이 접근 권한을 잃지 않는다(J78).
    - 새로 만드는 객체는 만들 때 `NtCreateFile`의 `SecurityDescriptor`로 owner와 DACL을 함께 지정한다. 상속 권한으로 잠깐이라도 존재하지 않는다. 만든 뒤의 단계가 실패하면 만든 객체를 지운다(J77).
    - 이미 있는 객체는 owner가 `TokenUser`면 `WRITE_DAC`만 요구하고 DACL만 바꾼다. owner가 다를 때만 `WRITE_OWNER`를 요구한다(J77).
  - POSIX: 기존 `chmod` 값을 그대로 쓴다.
- **`aclDigest(handle)`**: win32에서 owner와 DACL을 SDDL로 만든 뒤 SHA-256을 계산한다. 이때 `SE_DACL_AUTO_INHERITED` 제어 비트는 뺀다. DACL 보호 플래그와 ACE 플래그는 그대로 반영한다(J81). POSIX에서는 `null`이다.
- **교체 위치**
  - `src/runtime/role-supervisor.mts:215,235,284,355,400,404,434,455,509,787,796`
  - `src/runtime/role-dispatch-store.mts:105-110`. win32에서 건너뛰던 검사를 실제 검사로 바꾼다.
  - `src/runtime/tool-access.mts:692,699,900,958,1000,1061`
  - `src/runtime/native-host-service.mts:64,103,119,132-144,197`
  - `lib/management/mcp.mjs:53-62,306`
- **`copySecurity(srcFd, dstFd)`**
  - win32: 원본의 owner, DACL, DACL 보호 플래그를 대상에 설정한다. owner가 이미 같으면 DACL만 바꾸고 `WRITE_OWNER`를 요구하지 않는다(J77). owner 설정이 거부되면 실패하고 롤백한다.
  - POSIX: 호출하지 않는다. 기존 `transaction.mjs:97` 경로를 유지한다. 호출하면 `ARC_UNSUPPORTED_RUNTIME`이다(J66).
  - DACL은 `SetKernelObjectSecurity`로 원본 그대로 기록한다. `SetSecurityInfo`는 상속 항목을 부모에서 다시 계산하므로, 원본에 없던 쓰기 권한이 파일에 붙을 수 있다(J87). `setPrivate`는 `SetSecurityInfo`를 유지한다. 폴더 권한을 좁힐 때 이미 있는 자식에 다시 상속시켜야 하기 때문이다(J78).
- **`isPrivate(handle)`**: win32에서 owner와 DACL이 `setPrivate`가 만드는 값과 같은지 네이티브에서 비교한다. 파일과 디렉터리는 기대값이 다르다(J88).

### C4. 프로세스 묶음과 프로세스 표

**POSIX**: 기존 그대로다. detached spawn, `kill(-pgid)`, `ps`를 쓴다.

**win32 묶음**
- 묶을 대상은 `arc-launcher.exe --job <name> [--no-window] -- <file> <args...>`로 실행한다. 런처는 다음 순서로 동작한다.
  1. `CreateJobObjectW(name)`으로 Job을 만들고 `KILL_ON_JOB_CLOSE`를 설정한다. `GetLastError()==ERROR_ALREADY_EXISTS`면 즉시 종료 코드 `0xA4C0`으로 끝나고, 호출자는 `job_name_conflict`로 실패 처리한다.
  2. 대상 파일은 확장자가 `.exe`나 `.com`인 것만 받는다. 그 밖은 사용법 오류로 끝낸다. `.cmd`·`.bat`은 `CreateProcessW`가 `cmd.exe`로 실행해 인자가 명령으로 해석될 수 있기 때문이다(J80, J30).
  3. 대상을 `CREATE_SUSPENDED`로 만든다. std 핸들을 상속하고, `--no-window`면 `CREATE_NO_WINDOW`를 붙인다.
  4. `AssignProcessToJobObject`, 그다음 `ResumeThread`(W7).
  5. 대상이 끝날 때까지 기다린 뒤 대상의 종료 코드로 끝난다.
- 런처를 인자 없이 실행하면 자기 실행 파일과 같은 폴더의 `launcher.args`에서 인자를 읽는다(J93). 내용은 UTF-16LE(BOM 없음) 문자열 `--job <name> [--no-window] -- <file> <args...>`이고, 명령줄과 같은 규칙으로 해석해 위 순서를 그대로 따른다. 파일이 없거나, reparse point거나, 비었거나, 크기가 홀수이거나, 32,766자를 넘거나, 중간에 NUL이 있으면 사용법 오류 `0xA4C1`로 끝낸다. 인자가 하나라도 있으면 이 파일을 읽지 않는다.
- 런처가 끝나면 Job 핸들이 닫혀 묶음 전체가 종료된다.
- breakaway는 허용하지 않는다(W7).
- **Job 이름**: 위임은 `Local\arc-job-<dispatchId 앞 8자>-<임의 16 hex>`, MCP는 `Local\arc-job-mcp-<임의 16 hex>`다(J53).
- **Job 이름 기록 (win32)**
  - `<artifactDir>/job.json` `{version:1, dispatchId, segment, kind, jobName, launcherPid, launcherStartTime}`.
  - spawn 전에 `jobName`까지 쓰고, spawn 뒤 `launcherPid`·`launcherStartTime`을 채워 다시 쓴다. 매번 임시 파일과 rename을 쓰고 C2를 거친다.
  - 정리 경로는 이 파일로만 Job을 연다. 파일이 없거나 손상됐으면 이름을 추측하지 않고 정리 경고로 보고한다.
  - 쓰는 쪽과 읽는 쪽의 버전은 같다(`lib/installer/runtime-core.mjs:117-119`).
  - POSIX에서는 쓰지 않는다(J64).
- **런처 경로**: C8 `resolveNativeExecutable('arc-launcher')`로 검증한다. 검증에 실패하면 `launcher_unavailable`.

**win32 종료**
- `jobOpen(name)`과 `jobTerminate`로 묶음 전체를 즉시 종료한다. SIGTERM, 유예, SIGKILL 단계는 win32에서 즉시 종료 한 단계로 처리한다(J37).
- 런처의 pid와 생성 시각을 함께 기록해 pid 재사용을 구별한다. MCP 서비스는 무작위 Job 이름으로 구별하므로 pid를 기록하지 않는다(J90).
- `jobClose(job)`는 Job 핸들을 즉시 닫는다. 핸들이 남아 있으면 Job 이름도 남아, 같은 이름의 새 런처가 `0xA4C0`으로 끝난다(J89).

**win32 프로세스 표**
- `processTable()`이 `{pid, ppid, startTime, ownerSid}[]`를 반환한다(Toolhelp32 + `GetProcessTimes` + 토큰 사용자). 다른 사용자의 프로세스는 `ownerSid: null`이다. 열 수 없는 프로세스도 빼지 않고 `startTime`과 `ownerSid`를 `null`로 돌려준다.
- `startTime`은 생성 시각 FILETIME의 10진 문자열이다.
- `pgid` 필드는 없다. 묶음 소속은 `jobProcessIds`로 판정한다.

**적용 위치**

| 위치 | win32 처리 |
|---|---|
| `src/runtime/role-supervisor.mts:118-123,149-156` | 프로세스 표 |
| `src/runtime/role-supervisor.mts:226,248,323,355-359` | 그룹 판정과 종료를 Job으로 |
| `src/runtime/role-supervisor.mts:536,540` | 런처 경유 spawn, 실패 시 런처 종료 |
| `src/runtime/role-supervisor.mts:745-746` | `killGroup`/`groupAlive`를 `jobTerminate`/`jobProcessIds`로 |
| `src/runtime/role-supervisor.mts:874` | 런처 경유 spawn |
| `src/runtime/role-bridge.mts:424-426,468` | 그룹 판정과 종료를 Job으로 |
| `src/runtime/host-service.mts:244-273`(`:249,253`) | Linux·darwin만 쓴다. win32 cdp는 hold라 도달하지 않는다 |
| `src/runtime/role-bridge.mts:65,67` | 변경 없음. 단일 pid `kill(pid,0)`과 `kill(pid,'SIGKILL')`은 win32에서도 동작한다 |

### C5. Windows 명령 해석

`resolveCommand(name, {env, cwd})`는 `{file, prefixArgs}` 또는 사유를 반환한다. 규칙은 다음과 같다.

1. **POSIX**: 기존 PATH 탐색을 그대로 쓴다(`src/runtime/local-cli.mts:37-42`, `prefixArgs: []`).
2. **win32 PATH 읽기**: env에서 키를 대소문자 구분 없이 찾는다(`Path`, `PATH`). 빈 항목과 절대 경로가 아닌 항목은 제외한다. cwd(대상 저장소)를 PATH로 해석하지 않는다.
3. **win32 후보**: 디렉터리마다 `<name>.exe`, `<name>.com`, `<name>.cmd` 순으로 찾는다. 확장자 없는 파일과 `.ps1`, `.bat`은 후보에서 뺀다(W16).
4. **`.exe`/`.com`**: `{file: 그 경로, prefixArgs: []}`.
5. **`.cmd`**: npm cmd-shim 형식만 받는다.
   - 본문에서 따옴표로 감싼 `%dp0%\…` 또는 `%~dp0\…` 경로를 모두 추출한다.
   - basename이 `node.exe`(대소문자 무시)인 것을 뺐을 때 정확히 1개여야 한다. 아니면 `cli_unsupported_launcher`.
   - 그 경로를 해석해 shim 디렉터리 아래의 일반 파일인지 검증한다.
   - 대상이 `.exe`면 `{file: 대상, prefixArgs: []}`, `.js`/`.cjs`/`.mjs`면 `{file: process.execPath, prefixArgs: [대상]}`(W16). 그 밖은 `cli_unsupported_launcher`.
   - 테스트는 W16에서 수집한 3개 shim 원본을 fixture로 쓴다.
6. **`cmd.exe` 래핑 금지**: 인자에 임의 텍스트가 들어가 인젝션 위험이 있다(J30).
7. **길이 한도**: win32에서 Windows 인용 규칙으로 계산한 전체 명령줄(`file`, `prefixArgs`, args)이 32,000자를 넘으면 spawn 전에 `command_line_too_long`(W18, J32).
8. **`git`**: win32에서는 ARC가 실행하는 `git`도 2번과 3번 규칙으로 찾은 절대 경로로만 실행한다(J83).
   - 이름만으로 실행하면 Windows가 PATH보다 현재 폴더를 먼저 찾을 수 있다. 현재 폴더는 대상 저장소이므로, 저장소에 들어 있는 `git.exe`가 실행될 수 있다.
   - 찾은 결과에 `prefixArgs`가 있으면(shim) 쓰지 않는다. 찾지 못하면 이름만으로 실행하지 않고, `git`이 없을 때와 같은 실패로 처리한다.
   - POSIX는 지금처럼 `git`으로 실행한다.

**`LocalCliContext` 확장**: `src/runtime/local-cli.mts:12`에 `prefixArgs: readonly string[]`를 추가한다. spawn 지점(`src/runtime/local-cli.mts:56,149,207,232`, `src/runtime/role-supervisor.mts:874`)은 `[...prefixArgs, ...args]`로 실행한다.

**적용 위치**
- `src/runtime/local-cli.mts:37-44`
- `lib/management/mcp.mjs:20`(`runCommand`). `lib/installer/mcp-registration.mjs:8-25,33`이 이것을 거친다.
- `src/runtime/role-supervisor.mts:874`
- `git` 실행: `src/runtime/{scope,role-observe,git-evidence,target-preparation,verification}.mts`, `lib/management/workflow.mjs`, `lib/watch/git.mjs`

**POSIX 동작**: 빈 PATH 항목을 cwd로 해석하는 기존 동작은 macOS 불변 원칙에 따라 이번에 바꾸지 않는다. 후속 과제로 기록한다.

### C6. `browser-cdp` OS별 실행

| OS | preflight | 실행 | 통신 |
|---|---|---|---|
| darwin | 기존(`src/runtime/host-service.mts:96-100`) | 기존 sandbox-exec(`:136-173,298-304`) | 기존 TCP(`:320-321`) |
| linux | §9.2 탐색, §9.3 검사 | `arc-sandbox` 런처(Landlock + seccomp) → Chrome | pipe + 호스트 relay(§9.4) |
| win32 | `isolation_unavailable` 즉시 반환 | 없음 | 없음 |

- 위임 에이전트가 받는 `services.json` 항목 `{port, url}`(`src/runtime/host-service.mts:321,328-333`)의 형식은 모든 OS에서 바꾸지 않는다.
- `tool-access`의 `service.browser-cdp` 판정은 `conditional`을 유지한다(`src/runtime/tool-access.mts:210`).
- 조건 문구(`src/runtime/tool-access.mts:222`)에 Linux 조건을 추가한다(§9.5).
- 새 preflight 코드는 `PREFLIGHT_PROBLEMS`(`src/runtime/host-service.mts:27-30`)에 추가한다.

### C7. MCP 서비스 종류 `windows-run`

`serviceLayout`(`lib/installer/mcp-service.mjs:59-67`)에 win32 분기를 추가한다.
- **반환값**: `{kind: 'windows-run', unitPath: <%USERPROFILE%\.arc\mcp\service\service.json>, runKey: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', runValue: 'ARC MCP'}`
- **`service.json`**: `{launcher, nodePath, supervisor, entry, logFile, jobName}`을 담는다. 경로는 절대 경로다.
- **Run 값**: `"<launcher>"`. Windows는 Run 값의 명령줄을 260자까지만 지원하고, 넘으면 로그인할 때 오류 없이 실행하지 않을 수 있다. 인자를 모두 넣으면 Node가 `C:\Program Files\nodejs`에 있고 사용자 이름이 8자일 때 이미 266자다(J93). Run 값이 259자를 넘으면 쓰지 않고 `registry_write_failed`.
- **`launcher.args`**: `%USERPROFILE%\.arc\mcp\service\launcher.args`. 내용은 `--job <jobName> --no-window -- "<nodePath>" "<supervisor>" "<service.json>"`이고 형식은 C4를 따른다. C4 `launcherInvocation`의 인자 순서와 같다.
- **`jobName`**: 첫 `write` 때 C4 규칙으로 만들고, 그 뒤에는 유효한 `service.json`의 값을 다시 쓴다. `service.json`이 없거나 잘못됐으면 형식 전체를 검증한 `launcher.args`의 값을 쓴다. 둘 다 쓸 수 없으면 남은 런처를 모두 지운 뒤에만 새로 만든다(J95).
- **생존 판정**: `jobName`의 Job이 열리고 안에 프로세스가 있으면 실행 중이다. 로그인할 때 Windows가 직접 시작한 런처도 같은 방법으로 찾는다. pid 파일은 두지 않는다(J90).
- **레지스트리 조작**: `"%SystemRoot%\System32\reg.exe"` 절대 경로와 고정 argv로 실행한다. `SystemRoot`는 아래 화이트리스트로 전달된 값을 쓰고, 없으면 `registry_write_failed`.

`createServiceManager`(`lib/installer/mcp-service.mjs:69-178`)의 win32 동작은 다음과 같다.

| 메서드 | win32 동작 |
|---|---|
| `write` | Job 이름을 알 수 없으면 먼저 `arc-launcher-*.exe`를 정해진 시간 안에서 지워 본다. 남은 파일이 있으면 아무것도 기록하지 않고 `command_failed`로 실패한다(J95). C8로 검증한 런처를 `%USERPROFILE%\.arc\mcp\service\arc-launcher-<sha256 앞 12자>.exe`로 복사한다. 같은 이름이 있고 해시가 같으면 복사하지 않는다(J52). 실행 중인 파일을 덮어쓰지 않는다. 이어서 `service.json`과 `launcher.args`(둘 다 C1 원자 교체), Run 값을 기록한다. `launcher.args` 기록 실패는 `unit_write_failed`다. 실패하면 `launcher_unavailable`/`unit_write_failed`/`registry_write_failed` |
| `start` | 실행 중이 아니면 Run 값과 같은 명령을 분리 실행한다(`windowsHide: true`). 작업 폴더는 사용자 홈이다. MCP 서버 폴더를 작업 폴더로 쓰면 서버 복사본을 교체할 수 없다 |
| `restart` | 묶음을 종료(C4 `jobOpen`+`jobTerminate`+`jobClose`)하고 Job 이름이 사라질 때까지 기다린 뒤 `start`. 기다리는 시간을 넘기면 `unload_timeout`, 종료할 권한이 없으면 `access_denied`. 새 런처가 시작되면 `service.json`이 가리키지 않는 `arc-launcher-*.exe`를 지운다. 지우지 못한 파일은 경고로 보고하고 실패로 처리하지 않는다 |
| `stop` | 런처 묶음을 종료하고 Job 이름이 사라질 때까지 정해진 시간 안에서 기다린 뒤 Run 값을 삭제한다. 시간을 넘기거나 종료할 권한이 없어도 Run 값은 삭제하고 `unload_timeout` 또는 `access_denied`로 실패를 보고한다. Run 값 삭제에 실패하면 `registry_remove_failed`가 우선한다. `service.json`이 없거나 잘못됐으면 `launcher.args`의 Job 이름을 쓰고, 그것도 쓸 수 없으면 종료 단계를 건너뛴다. 두 경우 모두 앞 단계가 실패하지 않았으면 마지막에 `arc-launcher-*.exe`를 정해진 시간 안에서 지워 보고, 남은 파일이 있으면 `command_failed`, 모두 지워지면 성공이다(J95). |
| `remove` | `service.json`, `launcher.args`와 모든 `arc-launcher-*.exe`를 지운다. 방금 끝난 런처 파일은 잠시 잠겨 있을 수 있어 정해진 시간 안에서 다시 시도한다 |

`lib/management/mcp.mjs`는 win32에서 `write` 뒤 항상 `restart`를 한 번 실행한다. 다른 플랫폼의 `write`→`restart`/`start` 순서는 바꾸지 않는다. win32의 끄기와 전체 제거는 `service.json`이 없어도 `stop`을 호출한다. `write`와 `remove`는 비동기가 되므로 호출하는 쪽이 기다린다. 해시가 붙은 파일명이라 `write`가 실행 중인 런처와 충돌하지 않는다.

**감시 프로그램** `lib/mcp/supervisor.mjs`(신규)
- 서버(`entry`)를 자식으로 실행한다.
- 서버가 0이 아닌 코드로 끝나면 2초 뒤 다시 실행한다. systemd `Restart=on-failure`·`RestartSec=2`(`lib/installer/mcp-service.mjs:51-52`)와 같다. 0으로 끝나면 감시 프로그램도 끝난다.
- 런처가 묶은 Job 안에서 실행되므로 감시 프로그램이 끝나면 서버도 종료된다.
- 로그는 `logFile`(`lib/mcp/config.mjs:32`)에 쓴다.
- 서버의 stdout·stderr는 끝날 때까지 처음 연 로그 파일을 잡고 있다. 그래서 같은 서버의 두 번째 회전부터 교체 대상 `server.log.1`이 열려 있다. win32의 회전은 C2의 공유 상태 파일처럼 네이티브 `rename`으로 교체한다. POSIX는 기존 `rename`을 그대로 쓴다.

**env**
- `pickEnv`(`lib/mcp/config.mjs:39-47`)는 win32에서 키를 대소문자 무시로 비교한다.
- win32 화이트리스트에 다음을 추가한다: `SystemRoot`, `SystemDrive`, `windir`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `PATHEXT`, `ComSpec`, `TEMP`, `TMP`, `ProgramFiles`, `ProgramFiles(x86)`, `ProgramData`.
- `PATH`는 원래 키 이름 그대로 전달한다.

작업 스케줄러는 쓰지 않는다(J26).

### C8. `prebuilds/index.json` 레코드

기존 필드(`prebuilds/index.json:3-16`)를 유지하고 다음을 추가한다.

- **tuple `win32-x64`**
  - `libc: null`
  - `compiler`: `cl` 버전 문자열
  - `sysroot`: Windows SDK 버전
  - `deploymentTarget: "windows-10.0.17763"`
  - `executables: {"arc-launcher": {file: "arc-launcher.exe", sha256}}`
- **tuple `linux-x64-gnu`, `linux-arm64-gnu`**: `executables: {"arc-sandbox": {file: "arc-sandbox", sha256}}`
- **darwin tuple**: `executables` 필드가 없다.

**로더**
- `.node`는 기존 검증(`lib/safe-fs/native.mjs:31-54`)에 PE 검증을 추가한다. PE 검증은 `MZ`, `e_lfanew` 위치의 `PE\0\0`, Machine `0x8664`를 본다.
- 실행 파일은 `resolveNativeExecutable(id)`(신규)로 검증한다. C2 열기, sha256 비교, 헤더 검증(win32는 PE, linux는 ELF)을 하고 경로를 반환한다.
- 검증에 실패하면 `ARC_NATIVE_UNAVAILABLE`.

### C9. 지원 tuple 판정

`supportedTuple`(`lib/safe-fs/native.mjs:14-24`)에 다음을 추가한다.

| 조건 | 결과 |
|---|---|
| `platform==='win32' && arch==='x64'` | `win32-x64` |
| `os.release()`의 세 번째 필드 < 17763 | `ARC_UNSUPPORTED_RUNTIME` "Windows 10 version 1809 (build 17763) or later is required" |
| win32 arm64 | `ARC_UNSUPPORTED_RUNTIME` "Unsupported operating system or CPU"(기존 문구) |

`scripts/build-native.mjs:9-10`은 이 판정을 그대로 쓴다.

### C10. win32 snapshot 메타데이터

- `metadataOf`(`lib/installer/targets.mjs:23`)는 win32에서 `aclDigest`를 추가로 담는다.
- `sameIdentity`(`:22`)는 win32에서 `aclDigest`도 비교한다. `sameObjectIdentity`(`:21`)는 `dev`, `ino`, `mode`를 그대로 비교하며, 값은 C1의 64비트·128비트 값이다.
- **win32 한정 대소문자 별칭 검사**: 같은 `dev`+`ino`를 가진 서로 다른 snapshot 키가 있고, 두 키가 대소문자 무시로 같으면 `TargetConfigurationError('Path case alias detected: …')`로 실패한다(J21). 대소문자 무시로도 다르면 하드링크로 보고 허용한다.
- darwin과 linux에는 이 검사를 넣지 않는다.

### C12. runtime core 네이티브 산출물

설치된 runtime은 `~/.arc/runtime`(`lib/installer/runtime-core.mjs:16`)에서 실행되고, payload의 `shared/skill/runtime/`만 받으며(`:11`, `:91-92`), `lib/`·`prebuilds/`를 참조하지 않는다. 그래서 C2·C3·C4·C8을 runtime에서 쓰려면 core 안에 네이티브 산출물이 있어야 한다.

- **배치**: `buildRuntimeCorePlan`(`:89-102`)이 이미 `verifyPayload`(`lib/installer/manifest.mjs:40-61`)로 검증된 payload에서 host tuple(C9) 산출물만 core `files`에 넣는다.

  | tuple | core 파일 | mode |
  |---|---|---|
  | `win32-x64` | `native/win32-x64/arc_safe_fs.node`, `native/win32-x64/arc-launcher.exe` | 0o600, 0o700 |
  | `linux-x64-gnu`, `linux-arm64-gnu` | `native/<tuple>/arc-sandbox` | 0o700 |
  | `darwin-*` | 없음 | — |

  - win32·linux에는 `native/index.json`을 둔다. 내용은 payload의 `prebuilds/index.json`에서 host tuple 레코드만 남긴 `{"artifacts":{"<tuple>":<record>}}`다. darwin에서는 만들지 않는다.
  - win32 mode는 §5.3 대응표를 따른다.
- **형식**
  - `core.json`은 schema 1과 5개 키(`:41`)를 유지한다. 네이티브 항목은 `files`에 들어간다(`validRelative` `:35-36`이 허용).
  - runtimeHash 입력은 지금처럼 `COOPERATIVE_RUNTIME_MODULES`만이다(`:80`, `:95-96`). 그래서 runtimeHash는 tuple과 무관하다.
  - `inspectCore`는 `native/` 아래에서 `files`에 없는 파일을 발견하면 `invalid`로 판정한다(현재 `:68`은 `.mjs`만 검사).
- **로더**
  - 신규 `src/runtime/host-native.mts`가 `loadNativeFrom({root, artifactDirectory, runtime})`와 `resolveNativeExecutableFrom(id, {root, artifactDirectory, runtime})`를 둔다. 동작은 현 `lib/safe-fs/native.mjs:31-54`와 C8 검증과 같다.
  - runtime은 자기 디렉터리의 배치에 따라 호출한다(J76).
    - 설치된 core: `root`는 자기 디렉터리, `artifactDirectory`는 `'native'`다. 기본값이다.
    - 패키지: 자기 디렉터리가 `<root>/lib/runtime`이고 `<root>/package.json`이 있을 때만 `<root>`와 `'prebuilds'`를 쓴다. 설치기와 관리 기능은 core가 아니라 패키지의 `lib/runtime`을 직접 import한다.
    - core에 산출물이 없다고 해서 다른 위치로 넘어가지 않는다. 오류는 기존과 같은 `ARC_NATIVE_UNAVAILABLE`이다.
  - `lib/safe-fs/native.mjs`의 `loadNative`·`resolveNativeExecutable`은 같은 함수를 `root=packageRoot`, `'prebuilds'`로 호출하는 래퍼다. 선례는 `runtime-core.mjs:9`의 `../runtime/bootstrap.mjs` import다.
  - import할 때는 파일을 열지 않는다. win32에서 처음 호출될 때 로드한다. darwin·linux에서는 addon을 로드하지 않고 `arc-sandbox`의 경로 해석만 한다.
- **C11 단일 소스**: 신규 `src/runtime/host-path.mts`가 C11 구현이다. `lib/safe-fs/path-model.mjs`는 `../runtime/host-path.mjs`를 re-export한다(J61).
- **모듈 수**
  - 41 → 43으로 바꾼다. 고칠 곳은 `lib/installer/runtime-assets.mjs:3-44`, `tests/node/runtime-ts-contract.test.mjs:10-12`, `tests/node/fixtures/runtime-exports.json`이다.
  - 두 모듈을 `COOPERATIVE_RUNTIME_MODULES`(`src/runtime/bootstrap.mts:11-`)에 추가한다. 협력 모듈이 import하기 때문이다.
  - runtimeHash pin(`tests/node/fixtures/pinned-outputs.json:5-11`)을 갱신한다. runtime 버전 문자열 `cooperative-9`(`bootstrap.mts:25`)를 올려야 하는지는 기존 규칙을 plan 1 첫 작업에서 확인한다(기본: 유지).
- **업데이트와 제거**
  - core 교체는 `publishRuntimeCore`(`:111-123`)를 그대로 쓴다. active dispatch가 있으면 `ARC_RUNTIME_CORE_BUSY`(`:117-119`)다.
  - win32에서 다른 프로세스가 addon을 로드해 교체가 거부되면 §5.4·J20대로 롤백한다(§14 #15).
  - 제거는 `removeRuntimeCoreIfUnused`(`:125`)로 디렉터리째 지운다.
- **범위 밖**: MCP 서버 디렉터리는 MANIFEST 전체를 복사하므로(`lib/management/mcp.mjs:100-120`) `lib/safe-fs`·`prebuilds`를 이미 받는다(J60).

## 5. 설치 안전 파일 계층 (S2)

### 5.1 handle 경로

- `lib/safe-fs/index.mjs:14`의 `stat()`은 win32에서 네이티브 `fstat`을 쓴다. Node `fstatSync`는 `dev`를 32비트로 자른다(B1).
- `:23`의 `sync()`는 모든 OS에서 네이티브 `sync`를 쓴다. win32는 `FlushFileBuffers`(W9)이고, POSIX는 동작이 같다.
- `:15`의 `chmod(mode)`는 win32에서 §5.3을 따른다.

### 5.2 링크

- 백업 tree(`lib/installer/transaction.mjs:65-71`)는 `lstat`이 반환한 `linkKind`를 함께 기록한다.
- 복원(`:81`)할 때 같은 `kind`로 C1 `symlink`를 호출한다.
- junction은 특권 없이 만들 수 있다.
- `file`/`dir` symlink가 필요한 변경은 대상을 바꾸기 전, 스테이징에서 판정한다. 개발자 모드가 꺼져 있으면(스테이징의 링크 생성이 `ERROR_PRIVILEGE_NOT_HELD`) `symlink_privilege_required`로 hold하고 개발자 모드 안내를 출력한다.
- 현재 ARC payload에는 링크가 없으므로(`shared/skill/references/superpowers-provenance.json:25`) 일반 설치는 이 경로를 타지 않는다.

### 5.3 권한

POSIX mode를 win32 DACL에 다음처럼 대응시킨다.

| 요청 mode | win32 적용 |
|---|---|
| group/other 비트가 0(`0o700`, `0o600` 등) | `setPrivate` |
| group 또는 other 비트가 있음 | DACL을 바꾸지 않고 상속을 유지 |
| owner write 비트가 없음 | READONLY 속성을 설정 |

- 검증(`lib/installer/transaction.mjs:75`)은 win32에서 요청 mode가 본인 전용이면 `isPrivate`를, 기존 권한을 보존했으면 `aclDigest`를 확인하고, 파일은 READONLY 비트도 비교한다. READONLY는 파일에만 적용한다.
- 변경 감지(`metadataEqual`, `equalMoved`)는 win32에서 `aclDigest`도 비교한다.
- 기존 파일의 권한을 보존할 때(`:97`)는 C3 `copySecurity`로 원본의 owner와 DACL을 복사한다.
- READONLY 설정과 해제는 C2 fd가 CRT fd이면 `fs.fchmodSync(fd, 0o444|0o666)`로 한다. §14 #11 결과 대안 X이면 C1 추가 export `setReadOnly(fd, readonly)`로 한다(J67).
- READONLY 파일의 삭제와 교체는 C1의 IGNORE_READONLY 플래그로 처리한다. `tests/node/transaction-readonly.test.mjs`를 win32에서도 실행한다.

### 5.4 공유 위반

- 공유 위반이 나면 재시도하지 않는다. 판정은 `EBUSY`, 그리고 대상을 옮기는 rename의 `EACCES`/`EPERM`이다. 폴더 안의 파일이 열려 있으면 폴더 rename이 접근 거부로 실패하기 때문이다(J91).
- 기존 롤백 경로로 되돌린 뒤 `file_in_use`와 해당 경로, 그리고 "해당 프로그램을 닫고 다시 실행하세요" 안내를 출력한다.
- 설치 계획을 만드는 읽기에서 `EBUSY`가 나도 같은 사유, 파일 경로, 안내로 보고한다. 다시 적용(reapply)은 이 이유로 읽지 못한 플랫폼을 조용히 건너뛰지 않고 같은 오류로 끝낸다.

### 5.5 MCP 디렉터리

- `checkPrivateDirectories`(`lib/management/mcp.mjs:53-62`)의 `mkdirSync`/`chmodSync(0o700)`는 win32에서 C1 `mkdir` + `setPrivate`로 바꾼다.
- 실행 중인 서버가 addon을 로드한 상태에서도 서버 폴더의 rename 교체는 성공한다(CI 51260160857). 이전 복사본의 addon은 이전 서버가 끝나야 지울 수 있으므로, 새 서버가 시작된 뒤 이전 복사본을 다시 정리한다.
- `lib/mcp/config.mjs:65`의 `mkdirSync(..., {mode: 0o700})`와 `lib/management/mcp.mjs:207-216`의 복사도 같다.

## 6. ARC MCP 자동 실행 (S3)

- §4 C7을 따른다.
- 서버 주소는 `http://127.0.0.1:5179x`(`lib/mcp/config.mjs:5-7`)이고 바꾸지 않는다.
- 상태 확인 `waitForHealth`(`lib/installer/mcp-service.mjs:190-224`)는 바꾸지 않는다. 감시 프로그램이 재시작 중이면 5초 안에 응답하지 않을 수 있으며, 이 경우 기존 실패 처리를 따른다.
- `lib/mcp/supervisor.mjs`는 MCP 서버 복사 대상(`lib/management/mcp.mjs:207-216`)에 포함한다.
- 사용자에게 보이는 동작
  - 관리자 권한이 필요 없다.
  - 콘솔 창이 뜨지 않는다(W13).
  - 작업 관리자에 `arc-launcher-….exe` 1개와 `node.exe` 2개가 보인다.
  - 로그아웃하면 종료되고, 로그인하면 시작된다.

## 7. CLI 실행과 MCP 등록 (S4)

### 7.1 해석과 실행

- §4 C5를 따른다.
- `lib/installer/mcp-registration.mjs:46`은 ENOENT만 `client_not_found`로 분기한다. 여기에 C5 결과 `cli_not_found`→`client_not_found`, `cli_unsupported_launcher`→`client_unsupported_launcher`, `command_line_too_long`을 추가한다.
- `clientIsTooOld`(`lib/installer/mcp-registration.mjs:8-25`)가 실행에 실패하면 false를 반환하는 동작은 유지한다.
- `run`의 env는 C7의 win32 화이트리스트를 거친다. 그래서 `Path`와 `SystemRoot`가 전달된다.
- ARC 업데이트와 CLI 제거가 쓰는 npm 위치(`lib/npm/context.mjs`)는 win32에서 `PATH` 키를 대소문자 무시로 찾고, 각 폴더의 `node_modules\npm\bin\npm-cli.js`를 후보로 본다. 기존 패키지 신원 검사는 그대로 한다. `npx` 업데이트는 `.bin` 폴더 옆의 패키지 진입점을 찾는다(J92).

### 7.2 등록 방식

- Claude만 CLI로 등록한다(`lib/installer/mcp-registration.mjs:30-60,209`).
- Codex, Gemini, Grok은 설정 파일을 직접 편집한다(`lib/installer/mcp-registration.mjs:70,169`, `lib/installer/global-config.mjs:90-151`). 이 방식은 바꾸지 않는다.

### 7.3 설정 홈과 권한

- `resolveTarget`(`lib/installer/targets.mjs:8-13`)과 `resolveConfigHome`(`src/runtime/local-cli.mts:35`)은 `path.join`과 사용자 홈을 쓰므로 win32에서 `%USERPROFILE%` 기준이 된다. 코드 변경은 없다.
- 설정 파일 권한 축소(`lib/installer/mcp-registration.mjs:123-145,176-177`)는 win32에서 mode 비트 판정(`existingMode & 0o044`, win32에서는 늘 참)을 쓰지 않는다. 대신 DACL이 `setPrivate` 결과와 다를 때만 `setPrivate`를 적용하고 `narrowedMode`를 보고한다.

### 7.4 agent-browser

- `resolveAgentBrowser`(`lib/installer/agent-browser.mjs:27-41`)에 `win32-x64-msvc` tuple을 추가한다.
- 실행 파일은 `bin\agent-browser.exe`다(W15).
- win32에서 `accessSync(X_OK)`는 존재 확인으로만 쓰고, 실행 가능 여부는 `--version` 실행으로 판정한다.

## 8. Mixed 런타임 프로세스와 소유자 (S5)

- 프로세스 묶음, 프로세스 표, 종료는 §4 C4를 따른다.
- 소유자 확인은 §4 C3을 따른다.
- 디스패치 spawn(`src/runtime/role-supervisor.mts:874`)은 win32에서 C5로 해석한 뒤 C4 런처를 거친다.
- 자기 재실행 spawn(`:536`, `process.execPath`)은 win32에서 C4 런처를 거쳐 `windowsHide: true`로 실행한다.
- 위임 허용 범위는 D14(§15)를 따른다.
- win32 위임 scratch 경로는 §9.7 `arcTempRoot`를 쓴다.
- `src/runtime/platform-registry.mts:94`의 루트 거부는 win32에서 C11 `isHostRoot(home)`(드라이브 루트)도 거부한다. POSIX 조건은 그대로다(J65).

## 9. Chrome 화면 점검 연결 (S7)

### 9.1 Windows

- `hostServiceProblem`(`src/runtime/host-service.mts:87-100`)은 win32이고 `kind==='cdp'`이면 `isolation_unavailable`을 반환한다.
- 안내 문구: "Chrome connection is not available on Windows yet: no isolation equivalent to macOS was verified (home-read blocking)." 이 문구는 `toolAccess.unavailable` 항목의 `message`로 전달한다. 다른 항목의 형식은 바꾸지 않는다.
- Chrome 탐색 코드는 추가하지 않는다(D13).

### 9.2 Linux 탐색

- `/opt/google/chrome/chrome`, `/usr/bin/google-chrome-stable`, `/usr/bin/google-chrome`를 차례로 확인한다.
- realpath가 `/opt/google/chrome/` 아래의 실행 파일인 첫 번째를 쓴다(L1).
- Chromium과 snap은 제외한다(J10).
- 찾지 못하면 `browser_missing`.
- Linux `browser-cdp`는 bridge 경로에서만 동작한다. `native-host-service.mts`는 cdp 때문에 바꾸지 않는다. C2·C3 교체와 §9.7 경로는 다른 모듈(`tool-access.mts:614`, `host-service.mts:63`)에서 반영된다(J69).

### 9.3 Linux 격리 `arc-sandbox`

네이티브 실행 파일이며 비특권으로 동작한다. Landlock과 seccomp 상수와 syscall 번호는 소스에 직접 정의한다. manylinux_2_28 이미지에는 `linux/landlock.h`가 없을 수 있다. 순서는 다음과 같다.

1. `prctl(PR_SET_NO_NEW_PRIVS)`.
2. Landlock ruleset
   - handled fs access: 커널이 지원하는 전체.
   - handled net(ABI 4 이상): TCP bind/connect, 허용 포트 없음.
   - scope(ABI 6 이상): abstract unix socket과 signal.
3. Landlock 허용 경로
   - Chrome 설치 디렉터리: rx
   - data-dir: rw + `LANDLOCK_ACCESS_FS_MAKE_SOCK`(Chrome ProcessSingleton 소켓용, Spike 4차 L-S1). 그 밖의 경로에는 MAKE_SOCK를 주지 않는다.
   - `/dev`, `/lib`, `/lib64`, `/usr/lib`, `/usr/lib64`, `/usr/local/lib`, `/proc`, `/sys/devices/system/cpu`
   - `/etc/ld.so.cache`, `/etc/fonts`, `/usr/share/fonts`, `/usr/share/fontconfig`, `/usr/share/glib-2.0/schemas`
   - `/etc/resolv.conf`, `/etc/hosts`, `/etc/nsswitch.conf`, `/etc/localtime`, `/dev/null`

   목록의 근거는 L8과 L-R1이다.
4. seccomp 필터 (기본 동작 ALLOW, 아래 규칙만 적용)
   - `seccomp_data.arch`가 빌드 arch(`AUDIT_ARCH_X86_64` 또는 `AUDIT_ARCH_AARCH64`)와 다르면 `SECCOMP_RET_KILL_PROCESS`. i386 `int 0x80`, `socketcall`, AArch32 compat가 여기서 막힌다.
   - x86_64에서 syscall 번호에 `__X32_SYSCALL_BIT`가 있으면 `KILL_PROCESS`.
   - `socket()`: 다음만 허용하고 그 밖은 모두 `EACCES`.
     - `AF_NETLINK` + protocol `NETLINK_ROUTE`
     - `AF_UNIX`이고 `type & ~(SOCK_CLOEXEC|SOCK_NONBLOCK)`가 `SOCK_STREAM` 또는 `SOCK_SEQPACKET`(연결형). `SOCK_DGRAM`은 거부한다. 주소를 지정한 `sendto`/`sendmsg`로 외부 소켓에 닿는 경로를 막기 위해서다.
     - `AF_INET`, `AF_INET6`, `AF_VSOCK`, `AF_BLUETOOTH`, `AF_TIPC` 등은 모두 거부된다.
   - `connect()`: 모든 fd에 대해 `EACCES`. IP는 `socket()` 단계에서 이미 막히고, 이 규칙으로 pathname·abstract unix 소켓 접속(D-Bus, systemd user manager, ssh-agent 등)이 막힌다. 연결형 unix 소켓은 `connect()` 없이 외부에 닿을 수 없다.
   - `socketpair()`: domain `AF_UNIX`이고 type이 `socket()`과 같은 연결형(`SOCK_STREAM`, `SOCK_SEQPACKET`)일 때만 허용하고 그 밖은 `EACCES`. Chrome 내부 IPC용이다. 짝지어진 `SOCK_DGRAM`·`SOCK_RAW` 소켓도 주소를 지정한 `sendto`로 외부 pathname 소켓에 닿는 것을 확인했다(run 51252523058, J84).
   - `io_uring_setup`, `io_uring_enter`, `io_uring_register`: `ENOSYS`.
5. Chrome을 `execve`한다.
   - 인자: `--headless=new --remote-debugging-pipe --user-data-dir=<dataDir> --no-first-run --no-default-browser-check --disable-extensions --no-sandbox --use-gl=swiftshader about:blank`
   - fd 3/4는 CDP pipe다.
   - `--disable-gpu --disable-software-rasterizer` 조합은 attach timeout이 났으므로 쓰지 않는다(L-R1).

**결과**
- 격리 안의 Chrome은 IP 소켓과 그 밖의 네트워크 계열 소켓을 만들 수 없고, 어떤 unix 소켓에도 접속(`connect`)할 수 없다. unix 소켓은 data-dir 안에서 만들고 listen하는 것만 가능하다. 그래서 D-Bus나 systemd user manager로 빠져나가는 경로가 막힌다(Spike 5차 selftest: 격리 밖 pathname·abstract·D-Bus 세션 버스 connect 모두 EACCES, 호스트 리스너 수신 0건, data-dir 밖 bind EACCES).
- Landlock scope가 없는 ABI 4~5에서 남는 것은 같은 사용자 프로세스에 signal을 보내는 일뿐이다. macOS 프로파일(`(allow default)`, `src/runtime/host-service.mts:136-173`)도 signal을 막지 않는다.

**검사와 hold**
- Landlock ABI가 3 미만이거나 LSM이 비활성이면 `landlock_unavailable`(J46).
- seccomp 필터를 설치하지 못하면 `seccomp_unavailable`.
- ABI 4 미만이면 Landlock TCP 규칙을 생략한다. 네트워크 차단은 seccomp가 맡는다.
- 실측(Spike 5차, run 50978478581): ABI 4 제한에서 이 규칙(SEQPACKET 거부판)으로 Chrome 기동, CDP pipe, 홈 file:// 차단, 외부 HTTP·WebSocket 차단, 정리 후 잔존 0을 확인했다(L-S4). ABI 8에서는 SEQPACKET 거부 시 Chrome이 멈췄고 SEQPACKET 허용 진단에서 기동·CDP가 동작했다(L-S3). 그래서 SEQPACKET을 허용한다. ABI 8 + SEQPACKET 허용 조합은 plan 4 T1(run 51207861407, Chrome 158, kernel 7.0)에서 확인했다. ABI 8과 ABI 4 제한에서 각각 3회 모두 기동·CDP 성공, 홈 `net::ERR_ACCESS_DENIED`, 외부 HTTP·WebSocket `net::ERR_INTERNET_DISCONNECTED`, 정리 후 잔존 0이었고, 격리 없는 대조군은 세 대상에 모두 도달했다.
- **시작 대기 시간**: 새 runner에서 첫 격리 기동이 `Browser.getVersion` 응답까지 18.3초 걸렸다(이후 기동은 0.2초 미만). 그래서 Linux cdp의 시작 대기는 최소 30초로 둔다. macOS 값은 바꾸지 않는다.
- 격리 수단을 준비하거나 확인하지 못하면 preflight에서 위 사유나 `isolation_unavailable`로 hold한다. preflight를 통과한 뒤 Chrome이 기동하지 못하면 `execution_failed`로 끝난다. 기동 실패의 원인이 격리인지 단정할 수 없기 때문이다(J85). 어느 경우에도 격리 없이 실행하지 않는다(D6). 이 규칙보다 거부를 완화하는 대안은 사용자 결정 없이 채택하지 않는다.

**프로세스 정리**: 기존 Linux 경로(detached + `kill(-pid)`, `src/runtime/host-service.mts:244-273`)를 쓴다. 정리 후 잔존 0을 확인했다(L-R1).

### 9.4 CDP relay

Linux에서 호스트 프로세스(격리 밖)가 다음을 한다.

- `127.0.0.1:0`에서 listen하고, 실제 포트를 `services.json` `{port, url}`에 기록한다. 형식은 바꾸지 않는다.
- 시작할 때 128비트 임의 토큰 `<id>`(hex 32자)를 만든다.
- **모든 요청 검사**
  - `Host` 헤더가 정확히 `127.0.0.1:<port>` 또는 `localhost:<port>`가 아니면 403.
  - `Origin` 헤더가 있으면 403. 브라우저 페이지가 보낸 요청과 DNS rebinding을 막는다.
- HTTP `GET /json/version`에 Chrome의 `Browser.getVersion` 결과와 `webSocketDebuggerUrl: ws://127.0.0.1:<port>/devtools/browser/<id>`를 응답한다.
- `/devtools/browser/<id>` WebSocket(RFC 6455 텍스트 프레임)과 pipe(`\0` 구분 JSON)를 양방향으로 중계한다. `<id>`가 다르면 404다.
- 그 밖의 경로는 404다. `/json/list`나 page 단위 WebSocket이 필요한 클라이언트는 지원하지 않는다(§14 #4).
- 인증은 macOS와 같이 두지 않는다(R-1 조건 유지).
- relay는 Chrome 종료 또는 stop 때 닫는다.
- relay의 활성 WebSocket은 1개다. 연결이 열려 있는 동안의 추가 upgrade는 HTTP 409로 거부하고, 닫힌 뒤에는 다시 받는다. §14 #4에서 동시 연결이 2개 이상 필요하다고 나오면 Linux cdp를 hold하고 이 규칙을 다시 결정한다(J68).
- 연결마다 Chrome의 `Target.attachToBrowserTarget`으로 별도 세션을 만들고, 연결이 끊기면 `Target.detachFromTarget`으로 그 세션을 해제한다. 클라이언트에는 이 세션을 드러내지 않는다. `setAutoAttach`, 탭 세션, `disposeOnDetach` 컨텍스트 같은 이전 연결의 상태가 다음 연결에 남지 않으며, macOS에서 WebSocket이 닫힐 때와 같다(J86). `sessionId`가 있는 이벤트는 연결 세션과 그 연결에서 `Target.attachedToTarget`으로 알려진 하위 세션의 것만 전달하고 나머지는 버린다. 그래서 브라우저가 이전 세션의 이벤트를 늦게 보내도 다음 연결에 전달되지 않는다.

### 9.5 tool-access 조건 문구

`src/runtime/tool-access.mts:222`의 `service.browser-cdp` 문구 뒤에 다음 문장을 추가한다.
"Linux: Landlock allowlist denies home and other unlisted paths; seccomp denies all sockets except NETLINK_ROUTE, AF_UNIX stream/seqpacket creation and socketpair, and denies every connect() inside the browser; the host relay exposes an unauthenticated loopback CDP port that rejects requests with an Origin header or a foreign Host (R-1). Windows: held (isolation_unavailable)."

이 문구를 고정한 곳은 `tests/node/tool-access.test.mjs`이며 함께 갱신한다. `tests/node/fixtures/rule-pins.json`에는 해당 pin이 없다.

### 9.6 업데이터

- macOS의 GoogleUpdater exec 차단(`src/runtime/host-service.mts:158-159`)은 Linux에 해당하지 않는 것으로 추정한다. 공식 Chrome은 패키지 관리자로 업데이트된다(미확인).
- Landlock 허용 목록에 업데이터 경로가 없으므로 실행 권한이 주어지지 않는다.

### 9.7 임시 경로 `arcTempRoot`

`arcTempRoot(platform)`(신규, `src/runtime/host-service.mts` 또는 공용 runtime 모듈)를 둔다.

| platform | 값 |
|---|---|
| darwin | `/private/tmp` (기존 값, 변경 없음) |
| linux | `realpath(os.tmpdir())`. 절대 경로이고 디렉터리여야 하며, 아니면 `scratch_unverified` |
| win32 | `realpath(os.tmpdir())`. 사용자 Temp이며 C3 owner 검사를 통과해야 한다 |

다음 위치를 `arcTempRoot`로 바꾼다. 이름 규칙은 그대로이고 루트만 바뀐다.
- `src/runtime/host-service.mts:63`(`hostDirFor`). Linux에서는 `arc-host-<uid>-<8>`, 0o700 배타 생성, C3 검증(J49).
- `src/runtime/host-service.mts:66`(Playwright probe cwd). Playwright는 Linux·Windows에서 hold이지만 probe가 실패하지 않게 바꾼다.
- `src/runtime/tool-access.mts:325`(Codex bridge `scratchRoot`)
- `src/runtime/tool-access.mts:614`(`nativeScratchFor`)

`src/runtime/tool-access.mts:274`(`claudeScratchParent`, `/private/tmp/claude-<uid>`)는 Claude Code 샌드박스의 임시 경로 규칙을 따른다.
- Linux: `<arcTempRoot>/claude-<uid>`를 쓰고, Claude를 실행하는 자식 프로세스 환경에 `CLAUDE_CODE_TMPDIR=<arcTempRoot>`를 지정한다(D16). plan 4 T1에서 Claude Code 2.1.356의 sandbox 안에서 직접 확인했다. 이 변수가 없으면 ARC가 설정 `env`로 넘기는 `TMPDIR=<S>/tmp` 때문에 쓰기 허용 위치가 `<S>/tmp/claude-<uid>`로 옮겨져 `<S>`에 쓸 수 없다. 변수를 지정하면 그 아래 `claude-<uid>`에 쓸 수 있고, 사용자가 `TMPDIR`을 따로 지정해도 같다. sandbox 밖 쓰기 거부는 두 경우 모두 그대로였다.
  - Ubuntu 24.04 기본 설정(`kernel.apparmor_restrict_unprivileged_userns=1`)의 runner에서는 Claude sandbox 명령이 실행되지 않았다. ARC는 이 설정을 바꾸지 않는다(D6).
- win32: D14로 sandbox 의존 Claude 위임이 hold이므로 이 값을 쓰지 않는다.

**경계**: Linux에서 바뀌는 것은 위 경로의 루트뿐이다. 각 mechanism의 판정값(`src/runtime/tool-access.mts:178-216`)은 바꾸지 않는다. 이 변경으로 Linux bridge 위임의 scratch 생성 전반이 동작하게 된다. 지금은 `/private/tmp`가 없어 실패하는 경로다.

## 10. 빌드, CI, 배포, 문서 (S6)

- **`native/binding.gyp`**
  - `conditions`에 `OS=="win"`을 추가한다. Windows 소스는 `native/binding_win.c`(C1, C2, C3, C4 export)이고 `advapi32`를 링크한다. 별도 타깃 `arc-launcher`(`native/launcher_win.c`, `/SUBSYSTEM:WINDOWS`)를 둔다. `node.lib` 링크로 `uv_open_osfhandle`을 가져온다.
  - `OS=="linux"`에 타깃 `arc-sandbox`(`native/sandbox_linux.c`)를 둔다.
- **`native/binding.c`**: 기존 POSIX 구현을 유지하고 C1 추가 export(`fstat`, `sync`, `setPrivate`, `aclDigest`, `ownerIsCurrentUser`, `openNoFollowFd`)의 POSIX 구현을 공통 export 표(`:154`)에 넣는다. `symlink`에는 무시되는 `kind` 인자를 받는다.
- **`scripts/build-native.mjs`**
  - win32 분기: `cl` 버전, SDK 버전, `deploymentTarget: windows-10.0.17763`
  - 실행 파일 산출과 `executables` 기록(C8)
  - digest 입력(`:17`)에 새 소스 파일 3개를 추가
  - `:30`의 `cc --version`·`xcrun`·`cc -print-sysroot` 호출은 win32에서 쓰지 않는다
- **재빌드**: 5개 tuple을 같은 커밋에서 다시 빌드하고 `prebuilds/`를 갱신한다(J40).
- **`.github/workflows/native-prebuilds.yml`**
  - `windows-2025` job을 추가한다: Node 22, `npm ci --ignore-scripts`, vswhere+vcvarsall x64(W17), `scripts/build.mjs`, `build-native.mjs --tuple win32-x64`, §12.1 관련 테스트, upload-artifact.
  - 기존 Linux job에 `arc-sandbox` 산출과 자체 검사(§12.1)를 추가한다. 대상은 `ubuntu-24.04`와 `ubuntu-24.04-arm`이다.
- **배포**
  - `install.cmd`를 추가한다.
  - ROOTS 밖의 새 파일은 그 파일을 만드는 task가 같은 task 안에서 다음 세 곳에 함께 추가한다. 그렇지 않으면 `renderManifest`가 throw한다(`lib/installer/manifest.mjs:25`).
    - 대상 파일: `native/binding_win.c`, `native/launcher_win.c`(P1), `native/sandbox_linux.c`(P4), `install.cmd`(P5)
    - 추가할 곳: `scripts/update-manifest.mjs:47`, `package.json` `files`(`:33-59`), `lib/installer/manifest.mjs` `FIXED`(`:22`)
    - 필수 목록: `lib/safe-fs/path-model.mjs`를 `:62`에 추가한다(P1). `win32-x64` tuple(`:65`)과 tuple별 `executables` 파일(`arc-launcher.exe`, `arc-sandbox`)은 그 산출물을 커밋하는 P5 재빌드 task에서 필수로 만든다. 새 runtime 모듈은 `:66` 목록으로 포함된다(J70).
  - `prebuilds/`는 이미 포함되어 있다.
  - `MANIFEST.sha256`, 빌드 산출물, 설치 baseline, 영향받는 pin은 §17.3 규칙으로 다시 만든다.
- **빌드 산출물**: `lib/runtime/*.mjs`(src 빌드 산출, `scripts/update-runtime-assets.mjs:16`이 읽음)와 `shared/skill/runtime/*`는 기존 `scripts/build.mjs`와 `scripts/update-runtime-assets.mjs`로 다시 만든다.
- **문서**
  - `README.md:18`, `README-ko.md:18`: "Windows 10 1809+ / 11 (x64)"를 추가한다.
  - `docs/harness-operation.md:263`, `docs/harness-operation-ko.md:263`: "macOS 또는 Linux, Windows는 hold"로 바꾼다. README에는 두 언어 모두 대응 문장이 없으므로 추가하지 않는다(J71).
  - `docs/harness-operation.md:88`, `docs/harness-operation-ko.md:88`에 Windows MCP 자동 실행을 추가한다.
  - `docs/harness-operation*.md`의 `browser-cdp` 절(영문 `:447,612,688`, 한국어 `:447,608,684`)에 Linux 조건을 추가한다.
  - 개발자 모드 안내(§5.2)와 D14 hold 안내(§15)를 넣는다.

## 11. 오류와 hold 사유 코드

| 코드 | 위치 | 조건 | 사용자 안내 |
|---|---|---|---|
| `ARC_UNSUPPORTED_RUNTIME`(문구 추가) | C9 | Windows build < 17763 | Windows 10 1809 이상 필요 |
| `ARC_NATIVE_UNAVAILABLE`(기존) | C8 | PE/ELF 검증 실패, 실행 파일 해시 불일치 | 패키지 재설치 |
| `Unsafe destination component`(기존 문구 재사용) | C11, C1 | 금지 컴포넌트, UNC, `openAt` 이름의 8.3 별칭(시작 경로는 J75로 펼침) | 경로 확인 |
| `symlink_privilege_required` | §5.2 | 개발자 모드 꺼짐 + symlink 필요 | 개발자 모드 켜기 또는 링크 정리 |
| `file_in_use` | §5.4 | 공유 위반 | 프로그램을 닫고 다시 실행 |
| `Path case alias detected` | C10 | win32 대소문자 별칭 | 경로 정리 |
| `registry_write_failed` / `registry_remove_failed` | C7 | `reg.exe` 실패 또는 `SystemRoot` 없음 | 원인 출력 |
| `access_denied` | C7 | 관리자 권한으로 실행 중인 서버를 일반 권한으로 종료하려 함(Job 열기 `EACCES`) | 관리자 터미널에서 다시 실행하거나 다시 로그인 |
| `launcher_unavailable` | C4, C7 | `resolveNativeExecutable('arc-launcher')` 실패 또는 서비스 디렉터리로의 복사 실패 | 패키지 재설치 |
| `job_name_conflict` | C4 | 런처 종료 코드 `0xA4C0` | 다시 시도 안내 |
| `client_unsupported_launcher` / `cli_unsupported_launcher` | C5, §7.1 | npm 형식이 아닌 `.cmd`, 대상 0개 또는 2개 이상 | 다른 설치 방법 안내 |
| `command_line_too_long` | C5 | 32,000자 초과 | 원인 출력 |
| `isolation_unavailable` | §9.1, §9.3 | win32 cdp, Linux에서 `arc-sandbox`를 해석하거나 확인하지 못함 | §9.1 문구 |
| `landlock_unavailable` | §9.3 | ABI < 3 또는 LSM 비활성 | 커널 요구 사항 안내 |
| `seccomp_unavailable` | §9.3 | seccomp 설치 실패 | 원인 출력 |
| `scratch_unverified` | §9.7 | 임시 루트 검증 실패, Linux Claude scratch 규칙 불일치 | 원인 출력 |
| `browser_missing`(기존) | §9.2 | Chrome 없음 | Google Chrome 설치 |
| `platform_sandbox_unmeasured` | §15 | D14 대상 구성 | §15 문구 |

- `isolation_unavailable`, `landlock_unavailable`, `seccomp_unavailable`, `scratch_unverified`는 `PREFLIGHT_PROBLEMS`(`src/runtime/host-service.mts:27-30`)에 추가한다.
- 기존 코드는 유지한다: `unit_write_failed`, `unit_remove_failed`, `command_failed`, `service_manager_unavailable`, `unload_timeout`(`lib/installer/mcp-service.mjs:79-178`), `client_not_found`, `lookup_failed`, `remove_failed`(`lib/installer/mcp-registration.mjs:42-51`), `cli_not_found`(`src/runtime/local-cli.mts:43`).
- 사유 코드 집합이 runtime-checked schema에 속하는지는 §14 #1에서 확인한다.

## 12. 검증

### 12.1 관련 테스트 (CI `windows-2025`, `ubuntu-24.04`, `ubuntu-24.04-arm`, 기존 macOS)

- `tests/node/safe-fs.test.mjs`, `tests/node/native-loader.test.mjs`
  - C1, C2, C8, C9, C11 검사: win32 export 12개와 추가 export, PE 검증, build 판정, 경로 모델 거부 규칙(UNC, ADS, 장치 이름, 끝 점·공백, 8.3 별칭)
  - IGNORE_READONLY, 공유 모드, junction 핸들 생성, `uv_open_osfhandle` fd 동작
  - 금지 규칙: `O_NOFOLLOW` 직접 사용과 `?? 0` 대체를 grep으로 잡는다
- `tests/node/transaction.test.mjs`, `tests/node/transaction-readonly.test.mjs`, `tests/node/transaction-drift.test.mjs`, `tests/node/targets.test.mjs`: §5, C10, C11.
- `tests/node/mcp-service.test.mjs`
  - C7: `reg.exe` 절대 경로와 argv를 run 주입으로 검증
  - 해시가 붙은 런처 파일명, 실행 중 교체가 없는지
  - 감시 프로그램 2초 재시작
- `tests/node/mcp-registration.test.mjs`: §7.1, §7.3, win32 env 화이트리스트.
- 신규 `tests/node/local-cli.test.mjs`
  - C5: W16 shim 원본 3개, 후보 순서, 대소문자 무시 PATH, 빈 항목·상대 항목 제외, `prefixArgs`, 32,000자 한도
- `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/role-dispatch-store.test.mjs`: C3(TokenUser), C4(`:745-746` 포함), §15.
- §15 테스트: `buildBridgeInvocation`의 세 호출 경로(최초, resume, supervisor)에서 win32 주입 시 hold, darwin·linux에서는 기존 동작.
- `tests/node/host-service.test.mjs`, `tests/node/native-host-service.test.mjs`
  - `:25-26`의 macOS 경로 하드코딩을 OS 주입형으로 바꾼다. darwin 기대값은 그대로다.
  - linux: Landlock, seccomp, relay(Host·Origin 거부, 토큰), §9.7 경로를 검사한다. 홈 file:// 차단, 외부 HTTP·WebSocket 차단, AF_UNIX·AF_VSOCK·io_uring 거부는 `ubuntu-24.04`에서 실제 Chrome으로 확인한다.
  - win32: `isolation_unavailable`.
- `arc-sandbox` 자체 검사: `ubuntu-24.04`와 `ubuntu-24.04-arm`에서 `arc-sandbox -- /bin/sh -c '<socket 시도>'` 형태로 거부 규칙을 확인한다. Chrome 없이도 실행한다.
- `tests/node/agent-browser-record.test.mjs`: §7.4.
- **Windows E2E**: 신규 `tests/node/windows-e2e.test.mjs`(win32에서만 실행)
  - 임시 `USERPROFILE`에서 `npm pack` 결과를 설치하고, installer API로 install, reapply, uninstall을 실행한다.
  - 실제 `@anthropic-ai/claude-code`를 설치해 임시 설정 홈에서 `claude mcp add-json --scope user`, `get`, `remove`가 성공하는지 확인한다. 인증이 필요해 실패하면 그 단계만 §12.3 #7로 옮긴다.
- C12와 v5 추가 검사
  - runtime core 테스트(기존 core 테스트 파일): tuple별 `native/` 파일 집합과 mode, darwin에서 `native/` 없음, 목록에 없는 `native/` 파일이 있으면 `invalid`, runtimeHash가 tuple과 무관함
  - `tests/node/runtime-ts-contract.test.mjs`: 43개 모듈. `host-native`는 import할 때 파일을 열지 않는다.
  - `tests/node/native-loader.test.mjs`: win32에서 reparse된 addon 경로를 거부한다(J62).
  - `FdHandle`(win32): 구현 메서드 동작, 목록 밖 메서드는 `TypeError`.
  - `platform-registry` 테스트: win32 `C:\` 거부(J65).
  - relay 테스트: 두 번째 upgrade는 409(J68).
  - `copySecurity`(win32): owner·DACL·보호 플래그 보존(J66).
- `npm run check:baselines`, `npm run check:manifest`, `npm run check:role-policy`: 문서, manifest, rule pin 갱신을 확인한다.
- **Windows 테스트 선택 규칙**: Windows job은 위 목록만 실행한다. POSIX 전제가 있는 개별 케이스(mode 비트, uid, `kill(-pid)`)는 `test(…, {skip: process.platform==='win32' && '<사유>'})`로 표시하고, 같은 의도의 win32 케이스를 함께 둔다.

완료 기준 8은 위 테스트의 darwin 결과로 확인한다. 전체 회귀 테스트 실행 여부는 이 spec에서 정하지 않는다.

### 12.2 CI에서 실측 재현

L-R1과 §9.3의 격리 판정, W7·W9·W10·W13 항목은 위 테스트에서 재현한다.

### 12.3 실제 PC 확인 항목 (출시 전, 사용자 확인)

1. 표준(비관리자) 계정에서 설치, HKCU Run 등록, 로그인 시 실행.
2. 127.0.0.1 listen 시 Windows 방화벽 프롬프트가 뜨지 않는지(W14).
3. 개발자 모드 OFF에서 §5.2 hold가 동작하는지.
4. Windows 10 1809 클라이언트 SKU에서 설치와 MCP 실행.
5. 로그인 직후 콘솔 창이 육안으로 보이지 않는지(W13).
6. 일반 Ubuntu 24.04 데스크톱(kernel 6.8, Landlock ABI 4)에서 Linux cdp 동작과 Claude bridge 위임의 scratch 쓰기.
7. §12.1 E2E에서 옮겨진 경우, 인증된 Claude Code로 MCP 등록.

## 13. 변경 범위

### 계약

| 계약 | 상태 |
|---|---|
| C11 호스트 경로 모델 | 신규 |
| C1 Windows safe-fs 바인딩 | 신규 |
| C2 `openNoFollow` | 신규 |
| C3 소유자와 본인 전용 권한 | 신규 |
| C4 프로세스 묶음과 표 | 신규 |
| C5 Windows 명령 해석, `LocalCliContext.prefixArgs` | 신규 |
| C6 `browser-cdp` OS별 실행 | 변경 |
| C7 MCP `windows-run`, win32 env 화이트리스트 | 변경 |
| C8 `prebuilds/index.json` `executables` | 변경 (A2) |
| C9 지원 tuple | 변경 (A2) |
| C10 snapshot 메타데이터 | 변경 |
| C12 runtime core 네이티브 산출물 | 신규 (`core.json` 형식 불변) |
| `arcTempRoot`와 Linux·win32 scratch 경로 | 변경 |
| `services.json` 항목 `{port, url}` | 변경 없음. 위임 에이전트 계약을 유지한다 |
| MCP URL과 포트 | 변경 없음. 플랫폼과 무관하다 |
| `arc` CLI 명령 표면 | 변경 없음. 새 명령이 없다 |
| 플랫폼 설정 파일 형식 | 변경 없음. 위치만 OS 경로다 |
| `models.toml`, role routing 설정 형식 | 변경 없음. 관련이 없다 |

### 파일

**변경**
- safe-fs와 네이티브
  - 신규 `lib/safe-fs/path-model.mjs`, `lib/safe-fs/native.mjs`, `lib/safe-fs/index.mjs`
  - `native/binding.c`, `native/binding.gyp`
  - 신규 `native/binding_win.c`, `native/launcher_win.c`, `native/sandbox_linux.c`
- 빌드와 prebuild
  - `scripts/build-native.mjs`, `prebuilds/index.json`
  - 신규 `prebuilds/win32-x64/arc_safe_fs.node`, `prebuilds/win32-x64/arc-launcher.exe`, `prebuilds/linux-x64-gnu/arc-sandbox`, `prebuilds/linux-arm64-gnu/arc-sandbox`
  - 재빌드 `prebuilds/{darwin-arm64,darwin-x64,linux-arm64-gnu,linux-x64-gnu}/arc_safe_fs.node`
  - `.github/workflows/native-prebuilds.yml`
- installer: 호스트 경로 C11 적용과 §5
  - `lib/installer/targets.mjs`, `lib/installer/transaction.mjs`, `lib/installer/role-routing.mjs`, `lib/installer/uninstall.mjs`, `lib/installer/stage-cleanup.mjs`, `lib/installer/plan.mjs`(`:106`), `lib/installer/global-config.mjs`(`:155` 표시 경로)
  - `lib/installer/mcp-service.mjs`, `lib/installer/mcp-registration.mjs`, `lib/installer/agent-browser.mjs`
  - plan 1 첫 작업의 grep 분류에서 추가로 확인되는 호스트 경로 지점(C11)
- 관리와 MCP
  - `lib/management/mcp.mjs`, `lib/management/lock.mjs`(C2)
  - `lib/mcp/config.mjs`(env 화이트리스트, `:65`), 신규 `lib/mcp/supervisor.mjs`
- runtime
  - `src/runtime/local-cli.mts`, `role-supervisor.mts`, `role-bridge.mts`, `role-dispatch-store.mts`, `tool-access.mts`, `host-service.mts`, `native-host-service.mts`
  - C2 적용: `role-routing.mts`, `handoff-record.mts`, `cooperative.mts`, `grok-sandbox.mts`, `git-evidence.mts`, `role-observe.mts`, `target-preparation.mts`, `ui-skills.mts`, `verification.mts`
  - `buildBridgeInvocation`(`role-bridge-args.mts` 또는 정의 모듈): D14 공통 판정(§15)
- runtime core와 C12
  - 신규 `src/runtime/host-native.mts`, `src/runtime/host-path.mts`(`lib/safe-fs/path-model.mjs`는 re-export)
  - `src/runtime/bootstrap.mts`(모듈 목록), `src/runtime/platform-registry.mts`(J65)
  - `lib/installer/runtime-core.mjs`(C12), `lib/installer/runtime-assets.mjs`(모듈 수), `lib/installer/manifest.mjs`(J70)
  - 테스트 fixture `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/pinned-outputs.json`(runtime-hash)
- 빌드 산출물(기존 명령으로 재생성): `lib/runtime/*.mjs`, `shared/skill/runtime/*`
- plan 3 추가(J87~J93): `native/binding_win.c`, `native/launcher_win.c`, `lib/npm/context.mjs`, `lib/npm/upgrade.mjs`, `lib/management/version-check.mjs`, `lib/management/lock.mjs`(win32에서 잠금 경로가 폴더일 때의 처리), 신규 `src/mcp/safe-fs.d.mts`
- 테스트: §12.1 테스트 파일, `tests/node/fixtures/rule-pins.json`, 신규 `tests/node/local-cli.test.mjs`, 신규 `tests/node/windows-e2e.test.mjs`, W16 shim fixture
- 배포: 신규 `install.cmd`, `scripts/update-manifest.mjs`, `package.json`(`files`), `MANIFEST.sha256`(재생성)
- 문서: `README.md`, `README-ko.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`

**변경 없음 (이유)**
- 호스트 절대 경로를 직접 자르거나 잇지 않고 위 변경 모듈(`targets.mjs`, `transaction.mjs`, safe-fs)을 거치므로 C11 적용 후 그대로 동작한다(§2.1 grep 결과에 이 파일들의 호스트 경로 처리가 없다). plan 1의 grep 분류에서 호스트 경로 처리가 발견되면 "변경"으로 옮긴다.
  - `lib/installer/install.mjs`, `preset.mjs`, `install-mode.mjs`, `legacy-profiles.mjs`, `package-references.mjs`
  - `lib/management/update.mjs`, `operations.mjs`
- 패키지 안의 상대 키만 `'/'`로 다룬다(C11 분류 규칙): `superpowers.mjs`, `skill-sources.mjs`, `ui-skills.mjs`.
- `lib/installer/shell-completion.mjs`: 코드 변경이 없다. `:17`의 `inspectPath`가 C11로 `%USERPROFILE%\.zshrc` 부재를 처리하므로 win32에서는 정리할 것이 없다.
- `lib/installer/acquisition.mjs`: `scripts/update-skills.sh`에서만 호출되는 메인테이너 전용 경로라 범위 밖이다(§1). J83도 적용하지 않는다.
- `lib/platforms/{claude,codex,gemini,grok}.mjs`: `versionCommand` 이름을 C5가 해석한다.
- `lib/watch/*`: `process.execPath`를 spawn하고(`lib/watch/supervisor.mjs:23,37`) POSIX 의존이 없다.
- `lib/watch/git.mjs`, `lib/management/workflow.mjs`, `src/runtime/{git-query,scope}.mts`: `NUL` 분기가 이미 있고 C2 사용처가 없다.
- `src/runtime/tool-access.mts:556-` `resolveHostPaths`의 win32 결과: 기존 정의(`docs/superpowers/plans/2026-12-08-bridge-tester-test-coverage.md:171`)를 유지한다.
- `src/runtime/tool-access.mts:178-216` 판정값: §1과 §9.7 경계에 따라 유지한다.
- `src/runtime/role-bridge.mts:65,67`: 단일 pid 조작이라 win32에서도 동작한다(C4 표).
- `install.command`: macOS/Linux 진입점을 유지한다.
- `lib/cli/postinstall.mjs`: 출력만 한다.
- `bin/arc.mjs`: 플랫폼 분기가 없다.
- `.github/workflows/npm-publish.yml`: prebuild를 빌드하지 않는다. 버전을 올리기 전과 pack 전에 커밋된 prebuild가 현재 네이티브 입력과 맞는지 검사한다.
- darwin `browser-cdp`와 Playwright 실행 경로(`src/runtime/host-service.mts:96-173,276-305`): J13, J47. `:66` probe cwd만 §9.7로 바꾼다.

## 14. 열린 확인

| # | 항목 | 처리 시점 |
|---|---|---|
| 1 | host-service, MCP, local-cli, D14 사유 코드 집합이 runtime-checked schema(MCP 응답 스키마 등)에 속하는지 | plan 1 착수 전 Scouter |
| 2 | snapshot 메타데이터와 `ProcessEntry`가 영속 파일(upgrade-state, dispatch 기록)에 저장되는지 | plan 1, plan 2 착수 전 Scouter |
| 3 | 디스패치 인자 최대 길이(`src/runtime/role-supervisor.mts:765` `buildBridgeInvocation`) | plan 2 착수 전 Scouter |
| 4 | agent-browser가 `/json/version`과 browser WebSocket만으로 동작하는지 | 해결: 0.45.1이 두 경로와 동시 연결 1개로 동작(plan 4 T1) |
| 5 | Landlock ABI 3~5 커널에서 §9.3 동작 | plan 4 CI(가능하면 구 커널 이미지), 아니면 §12.3 #6 |
| 6 | `CLAUDE_CONFIG_DIR` 재정의와 Grok 설정 경로(`%USERPROFILE%\.grok`) | plan 2 착수 전 Scouter |
| 7 | README-ko.md의 README.md:71 대응 문단 위치 | 해결: README의 원문이 운영 문서로 옮겨짐, J71 |
| 8 | Linux 업데이터 차단 해당 여부(§9.6) | 해결: `/opt/google/chrome/cron/google-chrome` 스크립트가 있으나 격리 안에는 셸 실행 권한이 없고, 별도 업데이터 실행 파일은 없다(plan 4 T1) |
| 9 | 표준 계정, 방화벽, 개발자 모드 OFF, Win10 1809, 콘솔 창 | §12.3 실제 PC |
| 10 | §9.3 seccomp 규칙(ABI 8 + SEQPACKET 허용)의 홈·네트워크 판정 | 해결: ABI 8과 ABI 4 제한에서 확인(plan 4 T1) |
| 11 | C1의 IGNORE_READONLY·공유 모드·junction 핸들 생성·`FileNormalizedNameInfo` 검증, C2의 `uv_open_osfhandle` fd | plan 1 첫 작업. 실패하면 C2는 대안 X, C1은 해당 항목 hold |
| 12 | 실행 중 exe 교체 회피(C7 해시 파일명) | 해결: 4차 측정 W-S3, 회귀 테스트는 plan 3 |
| 13 | Linux Claude 샌드박스 scratch 경로(§9.7) | 해결: `CLAUDE_CODE_TMPDIR` 지정으로 고정(D16, plan 4 T1) |
| 14 | C11 grep 분류 전체 목록 | plan 1 첫 작업 |
| 15 | win32에서 다른 프로세스가 core addon을 로드했을 때 core 교체가 되는지, 거부되면 J20 롤백과 안내가 나오는지 | plan 1 첫 작업 |
| 16 | `verification.mts:302` 분류와 비동기 사용처의 `FileHandle` 메서드 목록(`FdHandle` 범위) | plan 1 첫 작업 |
| 17 | `src/mcp/*.mts`가 `../safe-fs/*.mjs`를 import할 때 tsc `rootDir`(`tsconfig.mcp.json:7`)가 허용하는지. MCP 서버 디렉터리에서 addon이 로드된 상태로 교체되는지 | 해결: import는 선언 파일을 추가하면 허용되고, 교체는 성공한다(§5.5) |

## 15. Windows Mixed 위임의 CLI 샌드박스 (D14)

> **대체됨(superseded, 2026-12-31)**: 이 절과 D14 가운데 Codex 전체 역할과 Claude writer(Implementer, Tester)에 관한 부분은 `2026-12-29-windows-bridge-sandbox-design.md`로 대체됐다. Grok 전체 역할과 Gemini Implementer, Tester의 보류는 그대로 유효하다. 아래 원문은 기록으로 남긴다.

- **배경**
  - Mixed 위임의 역할 격리는 각 CLI의 샌드박스에 의존한다(`src/runtime/role-bridge-args.mts:21-44`).
  - tool-access 판정값은 macOS에서 측정했다(`src/runtime/tool-access.mts:178-216` 주석).
  - 판정은 AI 플랫폼별로만 나뉘고 호스트 OS는 반영하지 않는다(`:391-393`).
  - Windows에서 각 CLI 샌드박스가 같은 보장을 주는지는 측정한 적이 없다.
  - 설계 대화의 S5는 프로세스와 소유자만 다뤘다. 이 의존성은 spec 작성 중에 확인되어 사용자 결정 D14로 정했다.
- **결정 (D14 = A)**
  - win32에서 CLI 샌드박스에 의존하는 역할 구성은 `platform_sandbox_unmeasured`로 hold한다. 대상은 `role-bridge-args.mts:21-44`에서 `sandbox: true`, `sandboxMode`(read-only와 workspace-write 모두), `sandbox: 'read-only'`, `sandbox: 'custom'`을 쓰는 구성이다.
  - 허용하는 구성: `sandbox: false`인 구성, native 역할, Standalone.
- **실제 영향** (`role-bridge-args.mts:21-44` 기준)

  | 플랫폼 | hold되는 역할 | 허용되는 역할 |
  |---|---|---|
  | Codex | 6개 역할 전부(read-only 또는 workspace-write) | 없음 |
  | Grok | 6개 역할 전부(read-only 또는 custom) | 없음 |
  | Claude | Implementer, Tester | Scouter, Architect, Planner, Reviewer |
  | Gemini | Implementer, Tester | Scouter, Architect, Planner, Reviewer |

- **판정 위치**
  - 판정은 `buildBridgeInvocation` 안의 공통 지점에 둔다. 그래서 세 호출 경로가 모두 같은 판정을 거친다: `src/runtime/role-bridge.mts:153`, `:388`(resume), `src/runtime/role-supervisor.mts:765`.
  - hold는 bridge 프로세스를 띄우기 전에 판정하고, 파일 변경이나 외부 실행을 하지 않는다.
  - 위임 준비(`prepare-dispatch`)도 route가 bridge로 정해지면 같은 판정을 한다. 인증 확인과 lease 생성보다 앞선다. 시작할 수 없는 위임의 예약이 남아 다시 준비하는 것을 막지 않게 하기 위해서다.
  - 판정 함수는 호스트 OS를 인자로 받는다. 테스트는 이 인자를 주입한다.
- **안내 문구**: "Delegating this role to <platform> on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone."
- 측정이 끝나면 win32 판정을 별도 작업으로 추가한다.
- **기각한 대안**
  - B(실제 PC 실측 후 결정): CLI 인증이 필요해 CI로 측정할 수 없고 결정이 늦어진다.
  - C(macOS 측정값 적용): 측정되지 않은 보장을 가정하므로 D5와 충돌한다.
- **영향**: 위 표와 같다. D1(전체 동등)에서 이 부분만 예외다.
- **테스트**: §12.1 §15 테스트.

## 16. 결정 기록

### 사용자 결정

| ID | 결정 | 선택 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D1 | 지원 방식 | C: Windows 직접 설치, 전체 기능 동등 | A(WSL2 안내): Windows에 직접 설치한 도구와 연결되지 않는다. B(핵심 기능만): 사용자가 전체를 원했다 | Architectural 범위 |
| D2 | CPU | x64만("아니다 그냥 x64만", 1차 답 "둘 다"는 철회) | arm64: agent-browser 미제공, 별도 CI | `win32-x64`만 |
| D3 | Chrome 연결 | Windows와 Linux 포함("Chrome 연결도 포함해서 진행해", "Linux도 마찬가지야") | 미포함 | Linux cdp 신규. Windows는 D13으로 hold |
| D4 | 기능 기준 | macOS와 같음 | Linux 기준 | 섹션 1 승인 |
| D5 | 섹션 1 | 승인: Win10 1809+/11 x64, 보안 동등, Node 22+, 4개 CLI, `install.cmd` | 보안 완화: 동의 없이 안전성을 낮추지 않는다 | C1~C4 동등 구현 |
| D6 | 격리 불가 PC 처리 | B: hold + 관리자 1회 설정 안내, ARC는 관리자 명령 미실행 | A(hold만): 쓸 수 있는 PC가 적다. C(약화 격리): D5와 충돌 | §9 |
| D7 | S7 Chrome 연결 | 승인 | — | §9 |
| D8 | S2 파일 계층 | 승인 | — | §5 |
| D9 | S3 MCP 자동 실행 | 승인 | — | §6 |
| D10 | S4 CLI 실행 | 승인 | — | §7 |
| D11 | S5 프로세스와 소유자 | 승인 | — | §8 |
| D12 | S6 빌드와 문서 | 승인(README-ko.md 포함) | — | §10 |
| D13 | Windows cdp | A: 이번에는 hold하고 안내 | B(전용 계정 조사): 관리자 설정, 계정 관리, 551MB 사본이 필요하고 성공이 불확실하다. C(약화 격리): D5와 충돌 | §9.1 |
| D14 | Windows Mixed CLI 샌드박스 의존 위임 | A: 측정 전까지 hold, 샌드박스 미의존 위임은 허용 | B(실제 PC 실측 후 결정): 결정이 늦어진다. C(macOS 값 적용): D5와 충돌 | §15. v3에서 영향 범위를 실제 구성 기준으로 정정했고 사용자가 v3와 함께 승인했다. **대체됨(superseded, 2026-12-31)**: Codex 전체 역할과 Claude writer는 `2026-12-29-windows-bridge-sandbox-design.md`로 대체 |
| D15 | Linux cdp 격리 규칙 보완 | A: AF_UNIX 연결형 소켓 생성은 data-dir에서만 허용하고 `connect()`를 전면 거부("보완 규칙으로 5차 측정 진행해") | B(Linux cdp도 hold): 기능이 빠진다. C(AF_UNIX 무제한 허용): 같은 사용자 서비스 접속이 열려 D5와 충돌 | §9.3 |
| D16 | Linux Claude 위임의 scratch | Claude 자식 환경에 `CLAUDE_CODE_TMPDIR`을 지정해 지원("변수를 지정해 지원") | Claude로 위임하는 Linux cdp를 hold: 다른 Linux Claude 위임도 scratch에 쓰지 못하는 문제가 남는다 | §9.7 |

Spike 1~3차 실행(브랜치 `ci/windows-probe`, `ci/windows-probe-2`의 push, Actions, 원격 삭제)은 사용자가 각각 승인했다.

### 작성자 판단

| ID | 판단 | 기각한 대안 | 영향 |
|---|---|---|---|
| J1 | 최소 build 17763 | Win11만: 줄어드는 작업이 없다 | C9 |
| J2 | tuple `win32-x64` | — | C8, C9 |
| J3 | 4개 CLI 유지, 각 CLI의 OS 요구를 따름 | Gemini 제외: Windows와 무관한 문제다 | §3 |
| J4 | 보안 동등: SID, DACL, Job, FILE_ID_INFO | 검사 생략: D5와 충돌 | C1, C3, C4 |
| J5 | 등록 방식 유지 + 명령 해석 계약 | — | C5 |
| J6 | `install.cmd` | `.ps1`: 실행 정책 문제 | §10 |
| J7 | 무효 (D3으로 대체) | — | — |
| J8 | CI(windows-2025, ubuntu-24.04, ubuntu-24.04-arm) + 실제 PC 확인 | — | §12 |
| J9 | 비 macOS에서는 CDP pipe | TCP 직접 노출: Linux에서 seccomp 소켓 차단과 함께 쓸 수 없다 | §9.3, §9.4 |
| J10 | Google Chrome만, Linux 3개 경로. Windows 탐색은 D13으로 제외 | Chromium/snap: 격리 검증 대상이 늘어난다 | §9.2 |
| J11 | Linux Landlock + seccomp | bwrap: userns 제한(L2~L7). AppContainer와 제한 토큰: Chrome 기동 실패(W2, W-R1) | §9.3 |
| J12 | 정리: Linux는 기존 pgid. Windows cdp는 hold이므로 해당 없음 | — | §9 |
| J13 | macOS cdp와 Playwright 변경 없음 | macOS도 pipe로 전환: 검증된 경로를 보존한다 | §13 |
| J14 | 바인딩 export 이름과 인자 유지(`symlink`에 `kind`만 추가), `ntdll` 동적 로드 | 새 API: `DirectoryHandle` 변경 범위가 커진다 | C1 |
| J15 | win32 stat은 네이티브 | Node fstat: dev가 32비트로 잘린다 | C1, §5.1 |
| J16 | mode→DACL 대응표 | chmod만: READONLY 비트만 바뀐다 | §5.3 |
| J17 | junction/symlink 구분, 권한이 없으면 preflight hold | 복사본으로 대체: 사용자 구조가 바뀐다 | §5.2 |
| J18 | C2 `openNoFollow`, grep 기준 25곳 | 상수 OR: win32에서 0이 된다(W8) | C2 |
| J19 | 디렉터리 sync는 네이티브 | no-op: W9에서 동작이 확인됐다 | §5.1 |
| J20 | 공유 위반은 재시도 없이 롤백 | 자동 재시도: 원인을 숨긴다 | §5.4 |
| J21 | win32 한정 대소문자 별칭 감지 | 모든 OS: macOS APFS와 하드링크 오탐 | C10 |
| J22 | PE 검증과 build 판정 | — | C8, C9 |
| J23 | `windows-run`(HKCU Run + `service.json`) | — | C7 |
| J24 | 창 없는 런처 exe | VBScript: 지원 중단 예정. `conhost --headless`: 문서화되지 않음. PowerShell: 창이 잠깐 보인다 | C7 |
| J25 | node 감시 프로그램, on-failure 2초 | — | C7 |
| J26 | 작업 스케줄러 미사용 | 재시작 최소 1분, 표준 계정 생성 여부 문서 모순 | C7 |
| J27 | loopback 바인딩 유지 | — | §6 |
| J28 | MCP private 디렉터리는 DACL로 | — | §5.5 |
| J29 | shim: node.exe를 뺀 대상 1개, `.exe`는 직접, `.js`는 node로, 그 밖은 unsupported (W16, 리뷰 M9 반영) | 대상 하나만 엄격 추출: codex·gemini shim의 node.exe 참조 때문에 거부된다 | C5 |
| J30 | `cmd.exe` 래핑 금지 | 래핑: 인젝션 위험 | C5 |
| J31 | 해석 실패 사유 분기, `clientIsTooOld` 유지 | — | §7.1 |
| J32 | 명령줄 32,000자 한도 (W18) | 32,767자: 실측 한도 약 32,700자 | C5 |
| J33 | 설정 홈 `%USERPROFILE%`, 코드 변경 없음 | — | §7.3 |
| J34 | 런처 기반 suspended-assign Job | spawn 후 할당: 경쟁 조건 | C4 |
| J35 | 프로세스 표 `{pid, ppid, startTime, ownerSid}` | — | C4 |
| J36 | 소유자 확인을 핸들 기반 공유 계약으로, 건너뛰는 검사 수정 | path·Stats 기반: win32 `uid`가 0이다 | C3 |
| J37 | win32 종료는 Job 즉시 종료 | 정상 종료 요청: 표준 수단이 없다 | C4 |
| J38 | `binding.gyp` OS 분기 + 런처·sandbox 타깃 | — | §10 |
| J39 | win32 provenance, `executables` 필드 | — | C8 |
| J40 | 5개 tuple을 같은 커밋에서 재빌드 | 부분 빌드: 출처 불일치 | §10 |
| J41 | Windows CI job, vswhere+vcvarsall, 관련 테스트만 (W17) | 제3자 action: 필요 없다 | §10 |
| J42 | 배포 목록 추가. AppArmor 프로파일은 제외 (J11) | — | §10 |
| J43 | 무효. bwrap 의존과 안내를 철회 (J11) | — | — |
| J44 | 문서 4개 갱신 | — | §10 |
| J45 | Linux `arc-sandbox` 네이티브 런처 | Node 내부 적용: fork와 exec 사이에 적용할 API가 없다 | §9.3, C8 |
| J46 | Landlock 최소 ABI 3. 4 미만이면 TCP 규칙 생략, 6 미만이면 scope 생략. `connect()` 전면 거부로 abstract·pathname socket 접속 위험을 없앰 (리뷰 M4 반영, Spike 5차 확인) | ABI 6 필수: Ubuntu 24.04 기본 커널(6.8, ABI 4)이 hold된다 | §9.3 |
| J47 | `browser-playwright-*`는 Linux·Windows에서 기존 hold 유지 | 함께 지원: D3의 대상이 `browser-cdp`다 | §13 |
| J48 | 호스트 CDP relay(browser endpoint만, Host·Origin 검사, 임의 토큰) (리뷰 M5 반영) | TCP 직접 노출: 미측정. 검사 없는 relay: 웹 페이지가 조종할 수 있다 | §9.4 |
| J49 | Linux hostDir를 `arcTempRoot` 아래 0o700 배타 생성 | `/private/tmp`: Linux에 없다 | §9.3, §9.7 |
| J50 | 소유자는 `TokenUser`만 허용, `setPrivate`가 owner를 명시 설정 (리뷰 M6 반영) | `TokenOwner` 허용: 관리자 권한으로 만든 파일이 비관리자 실행에서 깨지고, 다른 관리자 파일을 받아들인다 | C3 |
| J51 | 그 밖의 reparse point는 특수 파일로 실패 | 따라가기: 파일 경쟁 위험 | C1 |
| J52 | 런처를 해시가 붙은 파일명으로 서비스 디렉터리에 복사 (리뷰 M8 반영) | 고정 파일명: 실행 중 덮어쓰기가 실패한다. 패키지 경로 직접 사용: npm 업그레이드 때 경로가 바뀐다 | C7 |
| J53 | Job 이름 규칙과 충돌 시 실패 | 이름 없는 Job: 다른 프로세스가 조회하고 종료할 수 없다 | C4 |
| J54 | 호스트 경로 모델 C11: 드라이브 루트만, 컴포넌트 금지 규칙, 실제 이름 검증 (리뷰 B1) | UNC 허용: 원격 파일시스템에서 식별과 잠금 보장을 확인하지 않았다 | C11 |
| J55 | C2 fd 변환은 `uv_open_osfhandle`, 실패하면 네이티브 핸들 래퍼 (리뷰 M2) | addon `_open_osfhandle`: CRT fd 표가 다를 수 있다 | C2 |
| J56 | `arcTempRoot`와 Linux·win32 scratch 경로, 판정값은 유지 (리뷰 B3) | hostDir만 수정: native·bridge 경로의 `services.json` 전달이 실패한다 | §9.7 |
| J57 | win32 MCP env 화이트리스트(대소문자 무시)와 `reg.exe` 절대 경로 (리뷰 M8b) | 기존 목록 그대로: `Path`·`SystemRoot`가 빠진다 | C7 |
| J58 | win32 PATH의 빈 항목·상대 항목 제외. POSIX는 유지 (리뷰 M9a) | POSIX도 변경: macOS 불변 원칙. 후속 과제로 기록 | C5 |
| J59 | D14 판정을 `buildBridgeInvocation` 공통 지점에 둠 (리뷰 M7) | 최초 preflight만: resume 경로로 우회할 수 있다 | §15 |
| J60 | 설치기가 host tuple 산출물만 core `native/`에 복사(C12) | 패키지 루트 참조: `core.json` 5키 검증, npm 업그레이드·제거 때 깨짐, 검증 밖 코드 로드. 모든 tuple을 runtime 자산으로 복사: 바이너리 중복, `.mjs` 전용 규칙 변경 | C12 |
| J61 | C11과 로더의 소스를 `src/runtime`에 하나로 두고 `lib/safe-fs`가 re-export | 이중 구현: 보안 로직이 갈라질 위험 | C12, C11 |
| J62 | addon 자신을 열 때 win32는 마지막 컴포넌트 lstat, 열기 뒤 ino·sha256·PE 검증 | 검사 없이 해시만: POSIX보다 약함. 모든 컴포넌트 lstat: 보호 범위가 늘지 않음 | C2 |
| J63 | 비동기형 win32는 `FdHandle` 어댑터, POSIX 불변 | 동기 전환: 이벤트 루프 차단과 POSIX 변경. 경로로 다시 열기: TOCTOU(D5) | C2 |
| J64 | Job 이름을 artifactDir `job.json`에 기록 | lease 필드: runtime이 검사하는 형식이 바뀜. 결정적 이름: 선점 공격 | C4 |
| J65 | win32 `resolveHome`이 드라이브 루트를 거부 | 유지: `C:\`가 통과함 | §8 |
| J66 | C3 `copySecurity`로 owner·DACL 보존 | private만 재설정하고 나머지는 digest 비교 후 실패: 명시 ACL 파일에서 설치 실패, §5.3 "복사"와 불일치 | C3, §5.3 |
| J67 | READONLY는 CRT fd면 `fchmod`, 대안 X면 `setReadOnly` | — | §5.3 |
| J68 | relay 활성 WebSocket 1개, 추가 연결은 409 | 무제한: 공격 표면 확대 | §9.4 |
| J69 | Linux cdp는 bridge 경로만, 완료 기준 6 정정(사용자 승인) | native 경로 신설: macOS에도 없는 새 기능 | §1, §9.2 |
| J70 | ROOTS 밖 파일은 만드는 task에서 FIXED·목록·`files`를 함께 갱신, 필수 tuple은 산출물을 커밋할 때 추가 | P5 일괄 처리: 중간 브랜치에서 `renderManifest`·`verifyPayload` 실패 | §10 |
| J71 | README에는 브라우저 문장을 넣지 않고 운영 문서 두 언어만 수정 | README-ko에 문장 추가(v5~v19): `f8dbb957`에서 README의 원문이 운영 문서로 옮겨져 전제가 없어짐 | §10 |
| J72 | plan마다 산출물·MANIFEST·baseline·pin 재생성, P5는 최종만 | P5 일괄: MANIFEST를 읽는 테스트 40여 개가 중간에 실패 | §17.3 |
| J74 | 네이티브 `fd` 인자는 CRT fd, win32는 `uv_get_osfhandle`로 HANDLE | addon CRT 변환: fd 표가 다를 수 있음(J55) | C2 |
| J75 | 호스트 시작 경로의 8.3 짧은 이름은 `GetLongPathNameW`로 펼치고, `openAt` 이름의 별칭만 거부(사용자 선택, CI run 51001801551에서 runner `TEMP`가 `RUNNER~1`) | 모두 거부: 사용자 이름이 긴 계정에서 `TEMP`를 쓰는 설치 단계가 실패. `realpath.native`: junction·symlink까지 풀어 reparse 거부를 우회 | C11, C1 |
| J76 | runtime 로더가 패키지 배치(`<root>/lib/runtime` → `prebuilds`)와 core 배치(`native`)를 구분 | core 배치만: 설치기·관리 기능이 쓰는 `lib/runtime`에서 addon을 못 찾아 잠금 획득이 실패하고 잠금 파일이 남음. 산출물 존재 여부로 대체 경로 탐색: core 밖의 임의 위치에서 코드를 로드할 수 있음 | C12 |
| J77 | 비공개 객체는 생성할 때 owner·DACL을 지정하고, 기존 객체는 owner가 같으면 `WRITE_OWNER`를 요구하지 않음 | 생성 뒤 설정: "수정" 권한만 상속한 위치에서 비관리자가 실패하고, 상속 권한으로 잠깐 노출됨 | C1, C3, §5.3 |
| J78 | 비공개 디렉터리의 ACE는 자식에게 상속됨 | 상속 없음: 관리자 실행이 만든 자식이나 기존 자식을 같은 사용자의 일반 실행이 읽지 못함 | C3 |
| J79 | `openNoFollow`도 J75를 따름(부모만 펼침) | 펼치지 않음: 짧은 이름이 있는 홈에서 설정 파일 처리만 실패 | C2 |
| J80 | 런처는 `.exe`·`.com`만 실행 | 제한 없음: `.cmd`·`.bat` 인자가 `cmd.exe` 명령으로 해석될 수 있음 | C4 |
| J81 | `aclDigest`는 `SE_DACL_AUTO_INHERITED`를 무시 | 포함: `SetSecurityInfo`만 이 비트를 켜므로, 권한이 같은 객체와 `copySecurity`로 복사한 객체의 digest가 달라져 설치 검증이 실패함(CI 51054318340에서 확인) | C3 |
| J82 | win32 디렉터리 식별값은 BigInt, JSON에는 10진 문자열 | Number: NTFS 파일 번호가 2^53을 넘으면 다른 디렉터리를 같다고 보거나, 안전한 정수 검사에서 걸려 정리하지 못함 | C2, C3 |
| J83 | win32에서 `git`은 PATH의 절대 경로로만 실행 | 이름만으로 실행: 대상 저장소에 심은 `git.exe`가 실행될 수 있음. `NoDefaultCurrentDirectoryInExePath` 설정에 의존: Node와 libuv 버전에 따라 동작이 달라질 수 있음 | C5 |
| J84 | `socketpair()`도 연결형 type만 허용(위임 승인) | domain만 검사: 짝지어진 DGRAM으로 외부 소켓에 전송됨 | §9.3 |
| J85 | Linux 기동 실패는 `execution_failed`(사용자 결정) | `isolation_unavailable`: 원인이 격리라고 단정할 수 없음 | §9.3, §11 |
| J86 | relay 연결별 브라우저 세션(사용자 결정: 지금 고침) | 끊길 때 설정을 하나씩 해제: 빠진 상태가 남음. 문서에 제한으로 기록 | §9.4 |
| J87 | `copySecurity`는 `SetKernelObjectSecurity`로 원본 DACL을 그대로 기록(위임 승인) | `SetSecurityInfo` 유지: 상속 권한이 있는 파일에 일반 사용자 그룹의 쓰기 권한이 추가되는 것을 확인함(CI 51261891547). 바꾼 뒤 모든 경우에서 digest가 같음(CI 51262303941) | C3 |
| J88 | `isPrivate`를 네이티브에서 비교 | JS로 SDDL 재구성: Windows가 일부 SID를 `LA` 같은 별칭으로 적어 값이 달라짐 | C3 |
| J89 | `jobClose` 추가 | GC에 맡김: 같은 프로세스의 재시작이 `0xA4C0`으로 실패함(CI 51261891547). 매번 새 이름: Run 값과 `service.json`을 다시 쓰고 이전 이름도 추적해야 함 | C4 |
| J90 | 서비스 생존은 Job으로 판정하고 pid 파일을 두지 않음 | pid 파일: 로그인할 때 Windows가 시작한 런처는 기록되지 않음 | C7 |
| J91 | 대상 rename의 `EACCES`/`EPERM`도 `file_in_use`로 보고 | `EBUSY`만: 폴더 안 파일이 열린 가장 흔한 경우를 안내하지 못함. 같은 부모의 스테이징이 이미 성공한 뒤라 폴더 권한 문제일 가능성은 낮고, 원래 오류도 함께 남김 | §5.4 |
| J92 | win32 npm은 `node_modules\npm\bin\npm-cli.js`로 찾음 | `npm.cmd` 실행: `cmd.exe`가 필요함(J30). 지금 방식: 심볼릭 링크를 전제해 항상 실패함(CI 51261891547) | §7.1 |
| J93 | Run 값에는 런처 경로만 넣고 인자는 런처 옆 `launcher.args`에서 읽음 | 인자를 Run 값에 모두 넣기: Microsoft 문서의 260자 제한을 흔한 환경에서 넘고, 등록은 성공한 채 자동 시작만 실패함. `service.json` 인자만 빼기: nvm·fnm의 Node 경로에서 여전히 넘음. `.cmd`·스크립트 경유: `cmd.exe` 래핑 금지(J30)와 콘솔 창 | C4, C7 |
| J94 | win32의 공유 상태 파일은 네이티브 POSIX 방식 rename으로 교체하고, 잠금 생성의 `EPERM`은 사용 중으로 봄 | Node `rename` 재시도: 읽는 프로세스가 많으면 2.7초까지 걸렸고(CI 51315420675), 교체 순간의 `ENOENT`는 막지 못함. 그대로 두기: supervisor가 `running`을 기록하지 못하면 정상 작업을 중단함(CI 51312105927) | C2 |
| J95 | `service.json`이 없거나 손상되면 검증한 `launcher.args`의 Job 이름으로 종료하고, 런처 파일이 지워지는지로 실행 여부를 확인함. Job 이름을 모르면 `stop`과 `write` 모두 런처 파일로만 판단함 | 항상 성공: 서버가 계속 실행되는데 꺼졌다고 보고함. 항상 실패: 로그아웃한 뒤에도 끄기와 제거를 끝낼 수 없음. 프로세스 이름으로 찾아 종료: 다른 프로그램을 종료할 수 있음. 새 Job 이름으로 바로 시작: 이전 서버를 놓침 | C7 |

### 리뷰 기록

- spec 리뷰 1차(fc944d17, request-changes)에서 B1~B3, M1~M12, Minor를 모두 수용 또는 부분 수용해 v3에 반영했다. 항목별 처리는 Orchestrator 기록에 있다.
- plan 초안 P1~P5 교차 검토와 Scouter cross-plan 조회로 v5에 C12와 J60~J72, J74를 추가했고, C2 파일 수와 완료 기준 6을 정정했다(J73은 쓰지 않음).
- builder check: Orchestrator가 저장과 검토 중에 기록한다.

## 17. plan 분할과 순서

### 17.1 plan

| # | 경로 | 범위 | 첫 작업 |
|---|---|---|---|
| P1 | `docs/superpowers/plans/2026-12-22-windows-native-safe-fs.md` | C11, C1, C2, C3(네이티브와 JS API), C4(네이티브: 런처, Job, 프로세스 표), C8, C9, C10. installer 호스트 경로 지점에 C11 적용(§2.1, grep 분류). C2 적용 24곳. `binding.gyp`, `build-native.mjs`, CI Windows job. C12(runtime core 네이티브 산출물, `host-native.mts`, `host-path.mts`), C3 `copySecurity`·`setReadOnly`(J66, J67), 모듈 수 41→43 | §14 #11, #14, #15, #16 실측과 분류 |
| P2 | `docs/superpowers/plans/2026-12-22-windows-cli-and-runtime.md` | C5와 `prefixArgs`, C3·C4의 runtime 적용(§8, C4 표), D14 공통 판정(§15), win32 scratch(§9.7 win32 행), `job.json`(J64), `resolveHome`(J65). C3·C4 runtime 적용은 C12 로더를 쓴다 | §14 #2, #3, #6 Scouter 결과 반영 |
| P3 | `docs/superpowers/plans/2026-12-22-windows-installer-mcp-service.md` | §5 동작(링크, 권한, 공유 위반, MCP 디렉터리), C7(서비스, 감시 프로그램, env), §7(등록, 권한 축소, agent-browser), Windows E2E | §14 #12, #17 실측 |
| P4 | `docs/superpowers/plans/2026-12-22-browser-cdp-linux.md` | C6, `arc-sandbox`(§9.3), relay(§9.4), §9.7 Linux 행, tool-access 문구(§9.5), rule pin, win32 `isolation_unavailable`(§9.1), CI Linux 자체 검사 | §14 #10, #13 실측 |
| P5 | `docs/superpowers/plans/2026-12-22-windows-release-docs.md` | 5개 tuple 재빌드, `install.cmd`(J70), 필수 tuple·실행 파일 목록(J70), 문서 4개, 최종 재생성(§17.3) | §14 #7 |

### 17.2 계약 정의 순서와 의존

1. P1에서 C11 → C1 → C2 → C3·C10 순으로 정의하고 테스트한다. C3와 C10은 C1의 `fstat`·`aclDigest`에 의존한다. C12는 C11·C8 다음에 정의한다.
2. P1에서 C4 네이티브(런처, Job)와 C8·C9를 정의한다. 런처는 C8 `executables`에 의존한다.
3. P2는 P1이 끝난 뒤 시작한다. C5를 먼저 정의하고, 그다음 C3·C4 runtime 적용과 D14 판정을 진행한다.
4. P3는 P1과 P2(C5)가 끝난 뒤 시작한다. C7은 C4 런처, C5(`claude` 실행), C3(`setPrivate`)에 의존한다.
5. P4는 P1이 끝난 뒤 P2·P3와 병렬로 진행할 수 있다. `arc-sandbox`는 C8에 의존하고, hostDir와 scratch는 C3에 의존한다. 공유 파일은 `src/runtime/host-service.mts`, `src/runtime/tool-access.mts`, `src/runtime/native-host-service.mts`다. P2도 `tool-access.mts`(C3)를 바꾸므로, P2와 P4가 같은 파일을 동시에 편집하지 않도록 plan에서 작업 순서를 고정한다.
6. P5는 P1~P4가 모두 끝난 뒤 진행한다.

### 17.3 plan별 산출물 규칙

- 각 plan의 통합 task는 자기 변경분에 대해 다음을 다시 만들어 브랜치를 green으로 유지한다.
  - `lib/runtime/*`, `shared/skill/runtime/*`(`scripts/build.mjs`, `scripts/update-runtime-assets.mjs`)
  - `MANIFEST.sha256`(`scripts/update-manifest.mjs`)
  - 설치 baseline(`package.json:16` `update:baselines`)
  - 영향받는 pin(`tests/node/fixtures/pinned-outputs.json`)
- P5는 재빌드 뒤 최종 재생성만 한다(J72).
