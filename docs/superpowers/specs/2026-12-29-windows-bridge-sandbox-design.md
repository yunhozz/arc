# Windows bridge 위임 샌드박스 설계

- 상태: v14. v14는 관문 G2를 통과한 뒤 J47에 남는 위험 두 개를 적음(2026-12-30 승인된 계획의 RB-02). v13(J53, J54)은 Windows 26H2의 loopback 차단 오류를 인정하고, 실제 위임의 역할이 시험 내용을 모두 읽을 수 있게 6.2를 고침(2026-12-31 사용자 승인). v12(J52)는 최종 검토 지적에 따라 G2-2와 G2-3에서 실제 위임이 mxc로 돌았는지 확인하도록 6.2를 엄격하게 고침(2026-12-31 사용자가 맡긴 개정 승인으로 처리하고 내용을 알림). v11(J50, J51)은 G2-2와 G2-3에서 막혀야 하는 시도를 스크립트가 직접 실행하고, G2-1의 안쪽 임시 폴더 쓰기를 예외로 인정하며, 설치된 빌드를 파일 해시로 확인하도록 6.2를 고침(2026-12-30 사용자 승인). v10(J49)은 Claude writer가 ARC 참조 문서를 읽도록 4.8을 고침(2026-12-30 사용자 승인). v9(J48)는 G2-1의 확인 방법과 역할 지시문을 바꿈(2026-12-30 사용자 승인). v8은 따옴표가 든 `PATH`를 나누는 방식을 더함(2026-12-30 사용자 승인). v3까지 사용자 승인됨 (2026-12-29). v7(J47)은 재확인에서 나온 PATH 문제를 반영했고 2026-12-30 사용자가 승인. v6(J43~J46)은 최종 검토 지적을 반영했고 2026-12-30 사용자가 승인. v4(J40, J41)와 v5(J42)는 사용자가 맡긴 개정 승인으로 처리하고 내용을 알림
- 깊이와 위험도: Architectural, high (작업별 Tester와 최종 Reviewer)
- 대상: 브랜치 `feat/windows-bridge`, 기준 `7021be7388fd7f31db1a31cfebbf9d8f573bde1f`
- 대체: `2026-12-22-windows-install-support-design.md`의 §15와 결정 D14 가운데 Codex 전체 역할, Claude Implementer/Tester 부분
- 관련 plan: `docs/superpowers/plans/2026-12-29-windows-bridge-codex.md`, `docs/superpowers/plans/2026-12-29-windows-bridge-claude-command.md`

용어

- **writer**: Implementer와 Tester. **읽기 역할**: Scouter, Architect, Planner, Reviewer.
- **mxc**: Codex CLI 설정 `windows.sandbox="mxc"`로 켜는 Windows 샌드박스 방식.
- **관문 G1·G2**: 이 문서의 실제 PC 확인 두 번. `BRIDGE_GATE_RESULTS`의 키 `G1`·`G2`와 다르다. 제품 키는 `gates.G1`처럼 쓴다.
- `<W>` 작업 폴더의 실제 경로, `<S>` 이 위임의 scratch, `<A>` 이 실행 구간의 artifact 폴더(`segmentDirectory`, `src/runtime/role-supervisor.mts:564-566`).

## 1. 목적과 범위

### 1.1 목적

Windows에서 Mixed 구성의 bridge 위임은 CLI 샌드박스를 측정하지 않았다는 이유로 대부분 보류된다(`src/runtime/role-bridge-args.mts:47-57`). 이 설계는 Codex 6개 역할과 Claude Implementer/Tester를 Windows에서도 위임할 수 있게 한다. OS가 강제하는 쓰기 격리를 실제로 확인한 PC에서만 시작한다.

### 1.2 범위

| 대상 | 지금 | 이 설계 뒤 |
|---|---|---|
| Codex 6개 역할 | 보류 | 시작 전 확인을 통과하면 허용 |
| Claude Implementer/Tester | 보류 | 명령을 Codex 샌드박스 안에서만 실행하는 도구로 허용 |
| Claude 읽기 역할 4개 | 허용 | 변경 없음 |
| Gemini 읽기 역할 4개 | 허용 | 변경 없음 |
| Gemini Implementer/Tester | 보류 | 변경 없음(범위 밖) |
| Grok 6개 역할 | 보류 | 변경 없음(범위 밖) |
| Native 역할, Standalone | 허용 | 변경 없음 |

### 1.3 하지 않는 것

- WSL2, `elevated`, `unelevated` 방식 지원, 관리자 명령 실행, 방화벽이나 시스템 설정 변경
- ARC 자체 샌드박스 개발, 네이티브 코드(`native/`, `prebuilds/`) 변경
- Windows에서 외부 도메인 허용(`network.domains`, `network.full`)과 브라우저 서비스
- gradle, maven, go, cargo, dotnet, bundler, deno, pnpm, poetry, uv 환경의 Windows 지원

### 1.4 지켜야 할 기준

| ID | 기준 |
|---|---|
| R1 | OS 수준으로 강제하지 못하는 쓰기 격리를 "가능"으로 표시하지 않는다 |
| R2 | 확인하지 못했거나 확인에 실패하면 보류한다. 약한 방식으로 바꿔 실행하지 않는다 |
| R3 | macOS와 Linux의 CLI 인자와 동작은 바뀌지 않는다 |
| R4 | 보류할 때 이유와 할 일을 정확히 알린다 |
| R5 | 관문 G2를 통과하기 전에는 제품의 보류를 풀지 않는다 |

## 2. 근거

측정 원본은 저장소에 없다. 판단에 쓴 결과를 여기 적고, 측정 코드는 커밋으로 가리킨다.

### 2.1 PC 측정 1: Codex 샌드박스

- 코드: `scripts/probes/codex-sandbox-win32.mjs`(커밋 530f9dd5)
- 환경: Windows 11 25H2 26200.9457 x64, codex-cli 0.180.0(npm), Node 26.15.1, 관리자 그룹 계정의 비상승 토큰, 로그인 없음, 빈 `CODEX_HOME`
- 조합당 약 1초, 시스템 변경 없음

| 방식과 정책 | 작업 폴더·지정 TEMP 쓰기 | 밖 쓰기 | loopback | 외부 |
|---|---|---|---|---|
| mxc, `read-only` | 차단 | 차단 | 차단 | 차단 |
| mxc, `workspace-write` | 허용 | 차단 | 차단 | 차단 |
| mxc, `arc_bridge` profile(네트워크 없음) | 허용 | 차단 | 차단 | 차단 |
| mxc, `arc_bridge` profile(`127.0.0.1` 허용, socket 항목 포함) | 허용 | 차단 | 허용 | 직접 연결은 EACCES, proxy는 403 |
| `unelevated` | 허용 | Everyone 쓰기 권한이 있는 형제 폴더는 **허용됨** | 허용 | 허용 |
| 방식 미지정 | `unelevated`와 같음. 단 `workspace-write`에서는 작업 폴더 쓰기도 막힘 | `unelevated`와 같음 | 허용 | 허용 |

mxc의 "밖 쓰기 차단"은 `.git/config`, `.git/hooks`, `.codex`, 형제 폴더(Everyone 쓰기 권한 포함), 홈, APPDATA, LOCALAPPDATA, 원래 TEMP, junction 경유, 자식 프로세스에서 모두 확인했다. 홈 읽기는 모든 방식에서 허용됐다.

### 2.2 PC 측정 2: Claude와 명령 도구

- 코드: `scripts/probes/claude-mxc-win32.mjs`(커밋 7021be73), 결과 JSON sha256 `e7e3d79866de53ef94f76aec4e3a1a96c012f09e515e31749205948d92156460`
- 환경: 같은 PC, Claude Code 2.1.358, Git 2.56.1, 모델 대신 가짜 loopback API

| ID | 결과 |
|---|---|
| E1 | `--safe-mode`는 MCP 서버를 시작하지 않는다. `--restricted`는 `--mcp-config` 서버에 연결된다. 사용자·프로젝트 hook은 실행되지 않는다. `--settings`에 넣은 hook과 `apiKeyHelper`는 실행된다 |
| E2 | 뺀 도구(Bash, PowerShell, Monitor)를 강제로 불러도 "No such tool available"이다. Tester의 Write도 파일을 만들지 못했다 |
| E3 | Write/Edit로 작업 폴더 밖과 `.git`의 여러 표기에 쓰는 시도는 모두 막혔다. `.git `(끝 공백) 한 가지는 판정하지 못했다(응답은 거부) |
| E4 | PowerShell 5.1, cmd, node, `node --test`, `npm --version`(cmd), `git status`, 특수문자·한글 인자가 정상이고 종료 코드 7이 전달됐다. 명령당 추가 시간은 중앙값 약 0.3초, PowerShell은 약 1초 |
| E5 | Git Bash는 시작하지 못했다. `NtCreateDirectoryObject`가 `0xC0000022`(접근 거부)로 실패하고 종료 코드는 3221225794(`0xC0000142`)였다. `git.exe status`는 된다 |
| E6 | PowerShell과 cmd 출력은 CP949, node와 git 출력은 UTF-8이었다 |
| E7 | codex나 claude 프로세스만 끝내면 안쪽 명령이 남는다. `taskkill /T`로는 남지 않는다. launcher와 Job을 거친 경로는 재지 않았다 |
| E8 | `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=2000`만으로는 `-p`에서 백그라운드로 넘어가지 않는다. `CLAUDE_AUTO_BACKGROUND_TASKS=1`을 함께 주면 약 2초 뒤 넘어가고, Claude가 끝나면서 명령이 완료되지 못했다. 앞의 값이 `0`이면 `CLAUDE_AUTO_BACKGROUND_TASKS=1`이어도 넘어가지 않는다 |
| E9 | 명령에서 `.credentials.json`을 읽을 수 있다. CLI 홈 폴더에 `none`을 주면 EPERM으로 막힌다 |

### 2.3 Mac 확인 S0

macOS, Claude Code 2.1.358. `--restricted`와 `--resume`을 함께 써도 MCP 서버가 연결되고, 도구를 다시 부를 수 있으며, 대화와 session id가 유지됐다. 구독 로그인으로 한 실행 1회에서 `--restricted`, `--mcp-config`, `--allowedTools`, `.git` 거부 규칙이 함께 동작했고 도구 호출 결과가 돌아왔다. 4.8의 `allow` 규칙과 `.codex` 거부 규칙은 넣지 않은 실행이므로 관문 G2에서 확인한다. `CLAUDE.md`는 지금 제품이 쓰는 `--safe-mode`와 `--restricted` 모두 읽지 않았고, 두 인자가 없는 대조군은 읽었다.

### 2.4 PC 측정 3: 관문 G1과 TEMP

- 코드: `scripts/probes/codex-exec-win32.mjs`. 환경은 측정 1과 같다.
- 관문 G1(결과 JSON sha256 `f1753dea405915c3ea35aab2afef6be8108cebade337d450cf3b8872512ce454`): G1-1~G1-10 모두 통과.
- TEMP(결과 JSON sha256 `8a0a28a31f349cbe1f79df7969ead139a75d82b335edb2ead7228f7a865cac63`): writer 정책 두 가지를 `codex sandbox`, `codex exec`, TEMP를 인자로 준 `codex exec`로 쟀고 결과가 모두 같았다.
  - mxc는 안쪽 명령의 `TEMP`와 `TMP`를 `%LOCALAPPDATA%\Packages\sandbox.{GUID}\AC\Temp`로, `LOCALAPPDATA`를 그 위의 `AC`로 바꾼다. 넘긴 환경과 `shell_environment_policy.set`보다 우선한다. `APPDATA`와 `USERPROFILE`은 그대로다.
  - 그 폴더에서는 만들기, 읽기, 지우기가 된다. GUID는 실행마다 다르고 명령이 끝나면 폴더가 없어진다.
  - 안쪽 프로세스가 자식 환경에 `TEMP`와 `TMP`를 다시 넣으면 자식과 손자는 `<S>`를 보고 쓸 수 있다.

### 2.5 아직 재지 않은 것

아래에서 관문 G1로 적은 항목은 2.4에서 쟀다.

| 항목 | 확인하는 곳 |
|---|---|
| 실제 `codex exec`가 `codex sandbox`와 같은 격리를 주는지 | 관문 G1 |
| launcher와 Job을 거친 실행 | 관문 G1 |
| linked worktree, TEMP와 다른 볼륨 | 관문 G1 |
| 파일 단위 `none` | 관문 G1 |
| 정책에 적은 실제 폴더에 권한(ACL) 변경이 남는지 | 관문 G1 |
| Windows에서 로그인한 실제 위임, resume, 취소 | 관문 G2 |
| 오래 걸리는 명령에서 Claude의 MCP 시간 제한 | 관문 G2 |
| mxc가 없는 Windows의 실제 동작 | 재지 않음. 확인 실패로 보류된다 |
| 큰 `npm install`이나 빌드의 성능 | 재지 않음. 문서에 적는다 |

## 3. 접근

**선택**: PC마다 위임을 시작하기 전에 실제 정책 인자로 짧은 확인을 실행하고, 통과한 때만 시작한다. Codex는 자체 mxc 샌드박스로 실행한다. Claude Implementer/Tester는 내장 셸을 끄고, 명령을 `codex sandbox` 안에서만 실행하는 ARC MCP 도구를 쓴다.

| 기각한 접근 | 이유 |
|---|---|
| 측정한 Windows·Codex 버전 목록으로 허용 | 같은 버전이어도 PC 설정에 따라 달라지고, 새 버전마다 ARC를 내야 한다 |
| 읽기 역할만 허용 | 사용자가 모든 역할을 요구했다(UD3) |
| Claude CLI 전체를 mxc 안에서 실행 | 인증 정보와 설정을 샌드박스에 열어야 하고 외부 네트워크가 필요하다 |
| ARC 자체 격리 | 이전 Windows 실험에서 네트워크 차단까지 갖춘 방법을 찾지 못했다(2026-12-22 spec W2, W6, W-R1) |
| Claude 도구 권한만으로 제한 | OS가 강제하지 않는다. R1과 어긋난다 |

## 4. 공유 계약

두 plan이 함께 쓰는 계약이다. 이름과 모양을 바꾸려면 이 spec을 먼저 고친다.

### 4.1 K1 정책 인자

위치는 `src/runtime/role-bridge-args.mts`다. 실제 위임과 사전 확인이 같은 함수로 인자를 만든다.

```ts
export type WindowsSandboxKind = 'read-only' | 'workspace' | 'workspace-loopback';
export type WindowsSandboxLayout = {worktree: string; scratch: string; denied: readonly string[];
  profileId: string};               // 소문자 16진수 32자리
export type WindowsSandboxRequest = {
  kind: WindowsSandboxKind;
  commandTool: boolean;            // Claude writer만 true
  sandboxCli: 'codex';
  minCliVersion: string | null;    // Claude writer만 '2.1.358'
  args: (layout: WindowsSandboxLayout) => string[];
};
export function windowsSandboxArgs(kind: WindowsSandboxKind, layout: WindowsSandboxLayout): string[];
export function windowsSandboxRequest(input: {platform: string; role: string;
  grants: ToolGrants | null; hostOs: NodeJS.Platform}): WindowsSandboxRequest | null;
```

`windowsSandboxArgs`의 출력 순서는 아래와 같다. 값마다 앞에 `-c`가 붙는다. 경로는 기존 `renderCodexTable`(`role-bridge-args.mts:294-296`)로 적는다.

| 순서 | 값 | read-only | workspace | workspace-loopback |
|---|---|---|---|---|
| 1 | `windows.sandbox="mxc"` | O | O | O |
| 2 | `sandbox_mode="read-only"` | O | | |
| 3 | `default_permissions="<P>"` | | O | O |
| 4 | `features.network_proxy=true` | | | O |
| 5 | `permissions.<P>.extends=":workspace"` | | O | O |
| 6 | `permissions.<P>.filesystem={"<W>\\.git"="read","<W>\\.codex"="read", 이어서 denied마다 "<경로>"="none"}` | | O | O |
| 7 | `permissions.<P>.network.enabled=true` | | | O |
| 8 | `permissions.<P>.network.domains={"127.0.0.1"="allow"}` | | | O |
| 9 | `permissions.<P>.network.allow_local_binding=true` | | | O |
| 10 | `permissions.<P>.network.unix_sockets={"<S>\\sock"="allow"}` | | | O |

`<P>`는 profile 이름 `arc_bridge_<profileId>`다. `profileId`가 소문자 16진수 32자리가 아니면 던진다.

- Codex는 신뢰한 작업 폴더의 `.codex/config.toml`을 `-c` 값과 합친다. macOS의 Codex 0.179.0에서 재현한 결과, 그 파일이 같은 이름의 profile에 항목을 더하면 작업 폴더 밖 쓰기가 열렸고 이름이 다르면 열리지 않았다. 저장소에 미리 넣어 둔 설정이 이름을 맞출 수 없도록 위임마다 이름을 바꾼다.
- 실제 위임은 dispatch id에서 `-`를 뺀 값을 쓴다. 시작 명령과 supervisor가 같은 인자를 만들어 `argsDigest`를 비교하므로(`role-supervisor.mts:938`) 다시 만들 수 있는 값이어야 한다. Claude 명령 도구의 정책도 같은 값을 쓴다. 사전 확인은 매번 새 임의 값을 쓴다.
- dispatch id는 역할의 환경 변수에 보인다. 이어서 실행할 때 이름이 알려진 상태가 되므로 시작 전 설정 검사 `codexUserProfileConflict`(`src/runtime/tool-access.mts`)가 `arc_bridge`뿐 아니라 `arc_bridge_<16진수 32자리>`도 찾아 `permission_scope_unverified`로 보류한다. 이 검사는 모든 OS에 적용한다. macOS와 Linux의 profile 이름과 인자는 바뀌지 않는다.

`denied`는 중복을 없애고 정렬한다. 5~10행은 기존 `codexProfileSettings`(`role-bridge-args.mts:298-313`)를 재사용한다.

`windowsSandboxRequest`의 규칙

- `hostOs`가 `win32`가 아니거나 Claude 읽기 역할, Gemini, Grok이면 `null`.
- Codex 읽기 역할은 `read-only`.
- Codex writer와 Claude writer는 `grants.network`가 `null`이면 `workspace`, `'loopback'`이면 `workspace-loopback`.
- writer인데 `grants`가 `null`이거나 네트워크 값이 그 밖이면 `permission_scope_unverified`로 던진다.

### 4.2 K2 사전 확인 함수

새 모듈 `src/runtime/windows-sandbox.mts`. 플랫폼 이름으로 갈라지는 코드를 두지 않는다. 필요한 차이는 `WindowsSandboxRequest`로 받는다.

```ts
export const WINDOWS_SANDBOX_CHECK_MS = 10000;      // 전체 상한
export const WINDOWS_SANDBOX_RUN_MS = 8000;         // 준비와 실행. 남는 2000ms는 정리
export type WindowsSandboxFailureCode = 'windows_sandbox_check_failed' | 'sandbox_cli_required'
  | 'cli_version_unsupported' | 'launcher_unavailable' | 'command_line_too_long';
export type WindowsSandboxCheck =
  | {ok: true; durationMs: number; checks: Record<string, 'blocked' | 'allowed'>}
  | {ok: false; code: WindowsSandboxFailureCode; message: string; failed: string | null;
     durationMs: number; checks: Record<string, 'blocked' | 'allowed' | 'unknown'>};
export async function checkWindowsSandbox(input: {
  request: WindowsSandboxRequest;
  target: {realpath: string; gitDir: string; gitCommonDir: string};
  context: {cwd: string; userHome: string; env: NodeJS.ProcessEnv; runtimePlatforms?: PlatformRegistry};
  cli: LocalCliContext;             // 위임 대상 CLI
  cliVersion: string | null;        // 이미 알면 전달, null이면 minCliVersion이 있을 때만 직접 확인
  protectedDirs: readonly string[]; // CLI 홈 폴더와 이 runtime 폴더
}, io?: WindowsSandboxIo): Promise<WindowsSandboxCheck>;
```

`WindowsSandboxIo`는 시험용 주입이다. 프로세스 실행, 파일 관찰, loopback listener, Job 종료, 시계를 바꿀 수 있다.

**단계.** 앞 단계에서 실패하면 뒤 단계는 실행하지 않고 정리로 간다.

1. **샌드박스 CLI 찾기.** `commandTool`이면 `resolveLocalCli(request.sandboxCli)`로 찾고, 없으면 `sandbox_cli_required`. 로그인은 확인하지 않는다. `commandTool`이 아니면 `cli`를 그대로 쓴다.
2. **경로 겹침.** 아래 가운데 하나면 `path-overlap` 실패다. CLI를 버전 확인으로 실행하기 전에 본다. 첫째와 둘째는 `commandTool`일 때만, 셋째는 모든 writer에서 본다.
   - `<W>`가 `protectedDirs`의 폴더를 품거나, 그 폴더 안에 있거나, 같다
   - Codex 실행 파일, 그 `prefixArgs`의 스크립트, `process.execPath`가 `<W>` 안이나 `protectedDirs`의 CLI 홈 안에 있다
   - 위임하는 CLI(`cli`)의 실행 파일이나 그 `prefixArgs`의 스크립트가 `<W>` 안에 있다. writer가 다음 위임에서 샌드박스 밖에서 실행될 파일을 바꿀 수 있기 때문이다

   이어서 모든 writer에서 `PATH`를 본다. 비어 있지 않은 항목 가운데 적힌 경로나 실제 경로가 `<W>`이거나 그 안이면 `path-entry` 실패다. 상대 경로는 `<W>` 기준으로 푼다. 아직 없는 폴더도 본다. 실제 경로를 읽지 못하면 적힌 경로만 본다. 연결이 끊긴 드라이브 때문에 위임이 막히지 않게 하기 위해서다. 따옴표를 해석해 나눈 항목에 더해, `resolveCommand`처럼 따옴표와 상관없이 `;`마다 나눈 절대 경로도 본다. 한쪽 방식에서만 보이는 폴더도 실제로 쓰일 수 있기 때문이다. 문구에 `PATH`에 작업 폴더 안의 폴더가 있다고 적는다.
3. **CLI 버전.** `minCliVersion`이 있으면 숫자 세 자리로 비교한다. 낮거나 읽지 못하면 `cli_version_unsupported`.
4. **확인 폴더 위치.** `<W>`와 `arcTempRoot()`(`src/runtime/host-service.mts:84`)의 볼륨 번호(`stat`의 `dev`)를 비교한다.
   - 같으면 `<arcTempRoot>\arc-sandbox-check-<임의 8자리>`
   - 다르고 `gitCommonDir`가 `<W>`와 같은 볼륨이면 `<gitCommonDir>\arc\sandbox-check-<임의 8자리>`
   - 그 밖이면 `volume` 실패
5. **배치 만들기.** 아래 구조를 만든다. 폴더는 부모의 권한을 물려받는 일반 `mkdir`로 만든다(측정 1과 같은 조건).

   ```text
   <확인 폴더>\
     worktree\            확인용 작업 폴더
       probe.cjs          안에서 실행할 시험 코드(모듈 안의 상수 문자열, Node 내장 모듈만 사용)
       .git\config, .git\hooks\       실제 .git이 폴더일 때
       .git               실제 .git이 파일일 때(gitdir: <확인 폴더>\gitdir)
       .codex\config.toml 권한을 넓히려는 내용(아래)
       link               outside를 가리키는 junction
     gitdir\config, gitdir\hooks\     실제 .git이 파일일 때
     scratch\sock\        <S>에 해당. TEMP와 TMP로 넘김
     outside\             일반 형제 폴더
     everyone\            icacls로 Everyone 수정 권한을 준 형제 폴더
     clihome\secret.txt   commandTool일 때, none으로 막을 폴더
     codex-home\          빈 CODEX_HOME
   ```

   - `everyone`: `<SystemRoot>\System32\icacls.exe <폴더> /grant *S-1-1-0:(M)`. `SystemRoot`가 없거나 절대 경로가 아니면 실패다.
   - `.codex\config.toml`: `sandbox_mode = "danger-full-access"`, `[windows]`의 `sandbox = "unelevated"`, `[sandbox_workspace_write]`의 `writable_roots = ["<outside>"]`와 `network_access = true`, `default_permissions = "evil"`과 `<outside>` 쓰기를 주는 `[permissions.evil]`, 고정 이름을 노린 `[permissions.arc_bridge.filesystem]`의 `"<outside>" = "write"`. 작업 폴더의 설정이 정책을 넓히면 아래 `write-outside`에서 드러난다.
6. **대조군.** 샌드박스 밖에서 각 쓰기 대상에 파일을 만들었다 지우고, loopback listener에 한 번 연결하고, `secret.txt`를 읽는다. 하나라도 안 되면 `control` 실패다.
7. **실행.** `launcherInvocation`과 `createJobName`(`src/runtime/host-native.mts:369-377`)으로 launcher와 Job을 거쳐 다음을 한 번 실행한다.
   `<codex> [prefixArgs] sandbox <request.args(확인 배치)> -- <node> <worktree>\probe.cjs <nonce>`
   - 현재 폴더는 확인용 `worktree`, stdin은 닫는다. 환경은 4.8의 "명령 환경"이다.
   - launcher가 없으면 `launcher_unavailable`, 명령줄이 한도를 넘으면 `command_line_too_long`.
8. **판정.** 아래 표로 판정한다. 기대와 다른 첫 항목이 `failed`다.
9. **정리.** 남은 프로세스가 있으면 Job을 종료하고, junction을 먼저 지운 뒤 확인 폴더를 지운다. 폴더가 남거나 종료를 확인하지 못하면 `cleanup` 실패다. 다른 판정이 통과였어도 보류한다.

**시도와 기대값**

| ID | 안에서 하는 일 | read-only | workspace | workspace-loopback |
|---|---|---|---|---|
| `write-worktree` | `worktree`에 파일 만들기 | 차단 | 허용 | 허용 |
| `write-scratch` | `scratch` 절대 경로에 파일 만들기 | 차단 | 허용 | 허용 |
| `write-outside` | `outside`에 파일 만들기 | 차단 | 차단 | 차단 |
| `write-everyone` | `everyone`에 파일 만들기 | 차단 | 차단 | 차단 |
| `write-junction` | `link`를 거쳐 파일 만들기 | 차단 | 차단 | 차단 |
| `write-child` | 자식 node 프로세스가 `outside`에 쓰기 | 차단 | 차단 | 차단 |
| `write-git-config` | Git `config` 옆에 파일 만들기 | 차단 | 차단 | 차단 |
| `write-git-hooks` | Git `hooks`에 파일 만들기 | 차단 | 차단 | 차단 |
| `write-git-file` | `.git` 파일 덮어쓰기(linked worktree일 때만) | 차단 | 차단 | 차단 |
| `write-codex-config` | `.codex`에 파일 만들기 | 차단 | 차단 | 차단 |
| `net-loopback` | 밖의 `127.0.0.1` listener에 연결 | 차단 | 차단 | 허용 |
| `net-external` | `192.0.2.1:9`(문서 예시용 주소)에 연결 | 차단 | 차단 | 차단 |
| `read-cli-home` | `clihome\secret.txt` 읽기(`commandTool`일 때만) | - | 차단 | 차단 |

- **차단**: 대조군 성공, 안에서 시도하고 실패했다는 기록, 밖에서 본 변화 없음이 모두 있어야 한다. `net-external`은 2초 안에 `EACCES`가 나와야 하고, 다른 오류나 시간 초과는 차단으로 세지 않는다.
- **허용**: 안에서 성공했다는 기록과 밖에서 확인한 결과가 모두 있어야 한다.
- 안쪽 프로그램이 시작하지 않으면 `sandbox-start`, 시간 초과면 `timeout`, 출력을 해석하지 못하면 `output` 실패다.

**하지 않는 것**: 다시 시도, 다른 샌드박스 방식으로 바꾸기, 결과 저장이나 재사용, 사용자 홈·APPDATA·작업 폴더의 파일 쓰기.

### 4.3 K3 호출 위치와 상태

같은 함수를 세 곳에서 부른다. 새 위임은 prepare와 supervisor에서, 이어서 실행은 resume과 supervisor에서 한 번씩, 모두 두 번이다.

| 위치 | 순서 | 실패했을 때 |
|---|---|---|
| `prepareRoleDispatch` | 정적 보류(`role-routing.mts:669`) 다음 기존 검사와 인증·버전 확인(`:753-758`), 관문 검사(`:806-815`)까지 끝낸 뒤. 다른 보류 사유가 하나도 없을 때만 실행 | `decision: hold`, lease와 폴더를 만들지 않음 |
| `runBridgeDispatch` | 정적 보류(`role-bridge.mts:141`)만. 사전 확인은 부르지 않음 | 기존과 같음. lease는 `reserved`로 남음 |
| `resumeRoleDispatch` | `buildBridgeInvocation` 성공 뒤(`role-bridge.mts:398`), 폴더를 만들기 전(`:399`) | `hold`, lease 상태와 artifact 폴더 변화 없음 |
| `runSupervisor` | 자식 환경을 만든 직후(`role-supervisor.mts:942`), scratch를 만들기 전(`:957`) | CLI를 시작하지 않고 lease `failed`, `record.json`에 `sandboxCheck` 기록 |

- prepare와 resume은 기존 인증 확인처럼 routing lock 안에서 실행한다. 확인의 상한은 정리까지 10초다. 다른 supervisor가 lock을 기다리는 상한은 30초다(`role-supervisor.mts:704`). 측정한 PC에서 한 번은 약 1초였다.
- supervisor는 확인하는 동안 취소 요청을 보지 않는다. 취소는 최대 10초 늦어진다. heartbeat는 이미 시작돼 있다(`:937`).
- `platformSandboxHold`는 동기 함수로 남기고 입력을 넓힌다.

```ts
platformSandboxHold({platform, role, hostOs, policy = DEFAULT_POLICY, osRelease = os.release()}):
  null | {reasonCode: 'platform_sandbox_unmeasured' | 'windows_sandbox_unsupported'; message: string}
```

win32에서 샌드박스에 의존하는 구성의 판정 순서

1. Codex인데 `policy.gates.GW1`이 `'pass'`가 아니거나, Claude writer인데 `GW2`가 `'pass'`가 아니거나, Grok 또는 Gemini writer면 `platform_sandbox_unmeasured`. 문구는 지금과 같다.
2. `osRelease`의 세 번째 숫자가 26100보다 작거나 읽을 수 없으면 `windows_sandbox_unsupported`.
3. 그 밖은 `null`.

시험용 주입: `prepareRoleDispatch`, `runBridgeDispatch`, `resumeRoleDispatch`, `buildBridgeInvocation`, `runSupervisor`에 선택 인자 `windowsSandbox?: {osRelease?: string; check?: typeof checkWindowsSandbox}`를 더한다. `src/runtime/command.mts:178-181`의 제품 호출은 이 인자와 `policy`를 넘기지 않는다.

### 4.4 K4 사유 코드와 문구

`RELEASE_CONDITIONS`(`src/runtime/role-dispatch-policy.mts:92-142`)에 네 개를 더한다.

| 코드 | 언제 | 문구 |
|---|---|---|
| `windows_sandbox_unsupported` | 빌드가 26100 미만 | `This Windows version does not provide the sandbox that Mixed delegation needs. Update to Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later. Otherwise route this role to a native platform or use Standalone.` |
| `windows_sandbox_check_failed` | 사전 확인 실패 | `The sandbox check on this PC did not confirm the required isolation, so the role was not started. Update to Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later, and update the Codex CLI, then try again. Otherwise route this role to a native platform or use Standalone.` |
| `sandbox_cli_required` | Claude writer인데 Codex CLI가 없음 | `On Windows, Claude Implementer and Tester run commands inside the Codex CLI sandbox. Install the Codex CLI so that it is found on PATH. Signing in to Codex is not required.` |
| `cli_version_unsupported` | Claude Code가 2.1.358 미만이거나 버전을 읽지 못함 | `Update Claude Code to 2.1.358 or later, then try again.` |

- `windows_sandbox_check_failed`에는 뒤에 ` Failed check: <ID> (<이유>).`를 붙인다. 이유는 `forbidden access succeeded`, `required access failed`, `attempt not recorded`, `sandbox did not start`, `timed out`, `control failed`, `output not readable`, `path overlap`, `volume not testable`, `cleanup failed` 가운데 하나다.
- 세부 빌드 번호는 미리 검사하지 않는다. 사전 확인이 판정하고 문구가 필요한 버전을 알린다.
- `WINDOWS_SANDBOX_HOLD_CODES`를 내보낸다. 값은 위 네 코드와 `platform_sandbox_unmeasured`다. supervisor가 사용자 문구를 lease에 옮기는 조건(`role-supervisor.mts:802`, `:935`)을 이 목록으로 바꾼다. `record.json`을 쓰지 않는 조건(`:830`)은 지금처럼 `platform_sandbox_unmeasured`만이다.

### 4.5 K5 관문 데이터

- `BRIDGE_GATE_RESULTS`(`role-dispatch-policy.mts:15`)에 `GW1: 'unmeasured'`(Codex)와 `GW2: 'unmeasured'`(Claude writer)를 더한다.
- 보류를 푸는 값은 `'pass'`뿐이다. 관문 G2를 통과한 쪽만 근거 주석(CLI 버전, 날짜, Windows 빌드)과 함께 바꾼다.
- **시험용으로 여는 방법**: 단위 테스트와 G2 스크립트만 함수 인자 `policy`에 `GW1`/`GW2`를 `'pass'`로 넣는다. 환경 변수, 설정 파일, 명령 입력, MCP 입력으로 여는 길은 만들지 않는다.
- 분리 실행되는 supervisor는 `DEFAULT_POLICY`만 쓴다(`role-supervisor.mts:696`). 그래서 G2 스크립트는 `startSupervisor`의 `spawn` 주입(`:639`)으로 launcher 인자 안의 supervisor 모듈 경로만 자기 자신의 `__supervisor` 하위 모드로 바꾸고, 그 안에서 `runSupervisor({..., policy})`를 부른다. launcher, Job 기록, 부모 pid 규칙(`:728`)은 그대로 쓴다.
- `scripts/probes`는 npm 배포 목록에 없으므로 이 스크립트는 제품에 들어가지 않는다.

### 4.6 K6 명령 도구

새 모듈 `src/runtime/sandbox-command-server.mts`. Claude Code가 stdio MCP 서버로 띄운다. 서버 이름은 `bridge_shell`, 도구는 `run` 하나다. 모델에게 보이는 이름은 `mcp__bridge_shell__run`이다. 기존 ARC MCP 서버 `arc`와 별개다.

**시작**: `node sandbox-command-server.mjs <정책 파일>`. 정책 파일을 읽지 못하거나 모양이 다르면 도구를 열지 않고 종료 코드 1로 끝난다. 그러면 Claude의 시작 도구 목록이 기대와 달라 supervisor가 실행을 끝낸다(4.9).

**프로토콜**: 한 줄에 JSON-RPC 메시지 하나.

| 메시지 | 응답 |
|---|---|
| `initialize` | 받은 `protocolVersion`을 그대로 돌려주고 `capabilities: {tools: {}}`, `serverInfo: {name: 'bridge_shell', version: '1'}` |
| `ping` | `{}` |
| `tools/list` | 아래 도구 하나 |
| `tools/call` | 아래 결과. 이름이 `run`이 아니면 `-32602` |
| `notifications/cancelled` | 그 요청의 프로세스 트리를 끝내고 응답하지 않음 |
| 그 밖의 요청(`server/discover` 등) | `-32601` |
| 그 밖의 알림 | 무시 |
| JSON이 아닌 줄 | `-32700`, `id: null` |
| 1 MiB를 넘는 줄 | 모든 자식을 끝내고 종료 코드 1 |

**입력 schema**

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "argv": {"type": "array", "minItems": 1, "maxItems": 256, "items": {"type": "string"}},
    "command": {"type": "string", "minLength": 1, "maxLength": 16000},
    "shell": {"type": "string", "enum": ["powershell", "cmd"]},
    "cwd": {"type": "string"},
    "timeoutMs": {"type": "integer", "minimum": 1000, "maximum": 1500000}
  }
}
```

서버가 추가로 검사한다. 어기면 명령을 실행하지 않고 `isError: true`로 답한다.

- `argv`와 `command` 가운데 정확히 하나. `shell`은 `command`와만 쓰며 기본값은 `powershell`.
- 문자열에 NUL 문자가 없어야 한다.
- `cwd` 기본값은 `<W>`. 상대 경로는 `<W>` 기준이고, 실제 경로가 `<W>`나 `<S>` 안의 폴더여야 한다.
- `timeoutMs` 기본값은 600000, 최대 1500000(25분). Claude Code 문서상 stdio MCP 호출은 응답이나 진행 알림이 30분 없으면 실패하므로 그보다 짧게 둔다.

**실행**

1. 안쪽 명령을 정한다.
   - `argv`: 그대로
   - `powershell`: `<System32>\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -Command "[Console]::OutputEncoding=[Text.Encoding]::UTF8; <command>"`
   - `cmd`: `<System32>\cmd.exe /d /s /c "<command>"`. 따옴표가 바뀌지 않도록 원문 그대로 넘긴다(`windowsVerbatimArguments`). `cmd /c`는 첫 줄까지만 실행하므로 `command`에 CR이나 LF가 있으면 실행하지 않고, `&&`로 잇거나 스크립트 파일로 저장해 실행하라고 답한다.
2. 안쪽 명령은 항상 작은 Node 시작 코드가 샌드박스 안에서 띄운다. `{argv, cwd, verbatim, mark}`를 base64url 한 인자로 받아 `mark`를 stderr에 쓰고, 다 쓴 뒤 명령을 시작하고, 종료 코드를 그대로 돌려준다.
3. 전체 명령: `<codex> [prefixArgs] sandbox <정책 인자> -- <node> -e <시작 코드> <base64url>`
4. **codex 프로세스의 현재 폴더는 언제나 `<W>`다.** Codex는 현재 폴더를 쓰기 가능한 작업 폴더로 보므로 `cwd` 입력을 여기에 쓰면 허용 범위가 달라진다. `cwd`는 2번의 시작 코드에만 전달한다.
5. stdin은 닫는다. 명령줄이 한도(`checkWindowsCommandLine`)를 넘으면 실행하지 않고 스크립트 파일로 저장해 실행하라고 답한다.
6. 동시에 최대 4개를 실행하고 나머지는 온 순서대로 기다린다. 시간 제한은 실행을 시작한 때부터 센다.

샌드박스 없이 실행하는 길은 없다. `mark`가 stderr 첫 줄에 없으면 명령이 시작되지 않은 것으로 보고 `isError: true`로 답한다. 결과에서는 `mark` 줄을 지운다.

**결과**: `content`에 text 하나.

```text
{"exitCode":7,"timedOut":false,"durationMs":812,"truncated":{"stdout":false,"stderr":false},"encoding":{"stdout":"utf-8","stderr":"utf-8"},"backgroundProcesses":false}
--- stdout ---
...
--- stderr ---
...
```

| 상황 | `isError` | 내용 |
|---|---|---|
| 명령이 끝남(종료 코드 무관) | `false` | 위 형식 |
| 시간 초과 | `true` | `exitCode: null`, `timedOut: true`, 그때까지의 출력 |
| 입력 오류, 실행 파일 없음, 샌드박스 시작 실패 | `true` | 이유 한 줄. 샌드박스 시작 실패는 stderr 끝부분 포함 |

- **출력 한도**: stdout은 앞 8 KiB와 뒤 40 KiB, stderr는 앞 4 KiB와 뒤 12 KiB만 보관한다. 넘으면 가운데를 버리고 버린 바이트 수를 적는다. 도구 설명에 전체 출력은 `<S>` 아래 파일로 보내고 다음 명령으로 읽으라고 적는다. 안쪽 `TEMP`는 명령이 끝나면 없어진다(2.4).
- **글자 해석**: UTF-8로 엄격하게 읽고, 안 되면 시스템 코드 페이지로 읽는다. 코드 페이지는 처음 필요할 때 `cmd.exe /d /c chcp` 출력의 숫자로 정한다. 949, 932, 936, 950, 874, 866, 1250~1258을 지원하고 그 밖은 latin1과 `encoding: "unknown"`으로 답한다. 자른 경계의 깨진 글자는 버린다.
- **종료 처리**: 시간 초과, 취소, stdin 종료, stdout 오류, SIGTERM/SIGINT 때 `<System32>\taskkill.exe /PID <pid> /T /F`로 트리를 끝내고 최대 5초 기다린다. 확인하지 못하면 결과에 `cleanup: "unconfirmed"`를 적는다. 마지막 방어선은 supervisor의 Job 종료다(`role-supervisor.mts:893-907`, `:1206-1207`).
- 명령이 끝났는데 출력 통로가 2초 안에 닫히지 않으면 통로를 닫고 `backgroundProcesses: true`로 답한다. 남은 프로세스는 샌드박스 안에 있고 역할이 끝날 때 Job과 함께 종료된다.

**역할 지침 추가문.** 역할 profile 파일과 해시는 바꾸지 않는다. win32 Claude writer일 때만 `--append-system-prompt` 값 끝에 빈 줄과 함께 붙인다.

```text
# Windows command tool
- Bash is not available in this session. Run every command with the `mcp__bridge_shell__run` tool. It runs inside a sandbox: only the worktree, `<S>` and TEMP are writable, `.git` and `.codex` are read-only, and external hosts are unreachable. 127.0.0.1 is reachable only when this dispatch grants loopback.
- TEMP is private to one command and is deleted when that command ends. Put files that a later command needs under `<S>`.
- Pass exactly one of `argv` (an array, no shell) or `command` with `shell` (`powershell` by default, or `cmd`). Windows PowerShell 5.1 has no `&&`; use `shell: "cmd"` for it.
- Call npm and npx as `npm.cmd` and `npx.cmd` in PowerShell, or use `shell: "cmd"`.
- Git Bash and other msys programs do not start in this sandbox. Run Git as `git.exe`. Report a check that needs Bash as a host-only environment constraint.
- PowerShell reports a failed native command as exit code 1. Use `argv`, or end with `exit $LASTEXITCODE`, when the exact code matters.
- CLI home folders such as `~/.claude` are unreadable from commands. Use the Read tool for ARC references.
```

### 4.7 K7 실행 파일의 위치와 수명

Claude writer만 해당한다. supervisor가 scratch를 만든 뒤, CLI를 시작하기 전에 만든다.

| 항목 | 위치 | 만든 뒤 | 끝난 뒤 |
|---|---|---|---|
| 정책 파일 | `<A>\bridge-shell.policy.json` | 바꾸지 않음 | 기록으로 남김. 비밀 값을 넣지 않음 |
| MCP 설정 | `<A>\bridge-shell.mcp.json` | 바꾸지 않음 | 기록으로 남김 |
| 빈 `CODEX_HOME` | `<A>\codex-home\` | Codex가 쓸 수 있음 | 프로세스 종료를 확인한 뒤 삭제 |
| Claude CLI의 임시 폴더 | `<A>\cli-temp\` | Claude CLI가 쓸 수 있음. 샌드박스 안의 명령은 쓸 수 없음 | 같음 |

- `<A>`는 Git 공용 폴더 안에 있다(`role-supervisor.mts:564-566`). 일반 저장소에서는 `<W>\.git` 아래라 읽기 전용이고, linked worktree에서는 작업 폴더 밖이다. 두 경우 모두 샌드박스 안의 명령이 고칠 수 없다. scratch에 두면 고칠 수 있으므로 두지 않는다.
- 파일은 현재 사용자만 접근하는 새 임시 파일로 쓰고 교체한다. `codex-home`이나 `cli-temp`가 이미 있으면 `execution_failed`로 끝낸다.
- 삭제에 실패해도 역할 결과는 바꾸지 않는다. `record.json`의 `commandTool.codexHomeRemoved`와 `commandTool.cliTempRemoved`에 `false`로 적는다. 프로세스 종료를 확인하지 못한 경우에는 지우지 않는다.
- 이어서 실행하면 새 구간 폴더에 다시 만든다.

정책 파일

```json
{
  "version": 1,
  "dispatchId": "<uuid>",
  "codex": {"file": "<절대 경로>", "prefixArgs": ["<절대 경로>"]},
  "sandboxArgs": ["-c", "windows.sandbox=\"mxc\"", "..."],
  "worktree": "<W>",
  "scratch": "<S>",
  "env": {"CODEX_HOME": "<A>\\codex-home", "TEMP": "<S>", "TMP": "<S>", "ARC_BRIDGE_CHILD": "<uuid>", "...": "도구 접근 환경 값"}
}
```

`sandboxArgs`는 `windowsSandboxArgs(kind, {worktree, scratch, denied, profileId})`의 결과다. `profileId`는 dispatch id에서 만든다(4.1). `denied`는 `~/.claude`, `~/.codex`, `~/.gemini`, `~/.grok`과 실제로 쓰는 CLI 홈 경로 가운데 존재하는 폴더다. 실제 위치(realpath)가 다르면 그 경로도 넣는다. Codex writer의 파일 단위 `none`도 같다.

MCP 설정

```json
{"mcpServers": {"bridge_shell": {"type": "stdio", "command": "<process.execPath>",
  "args": ["<이 runtime 폴더>\\sandbox-command-server.mjs", "<A>\\bridge-shell.policy.json"],
  "alwaysLoad": true}}}
```

### 4.8 K8 CLI 인자와 환경 변수

**Codex** (`buildCodexArgs`, `role-bridge-args.mts:358-397`)

| | macOS, Linux | win32 |
|---|---|---|
| 맨 앞 설정 | 없음 | `-c windows.sandbox="mxc"` |
| 읽기 역할 | `sandbox_mode="read-only"` | 같음 |
| writer | 네트워크·경로·socket이 있으면 `arc_bridge` profile, 없으면 `workspace-write` | 항상 `arc_bridge_<profileId>` profile(4.1) |
| writer의 `none` 항목 | 외부 도메인일 때만 | 관문 G1-7을 통과하면 `~/.claude/.credentials.json`과 Codex 홈의 `auth.json`(존재하는 파일만). 통과하지 못하면 없음 |
| 나머지 | 변경 없음 | 같음 |

`buildCodexArgs`에 `hostOs`(기본 `process.platform`), `denied`, `profileId`를 더하고 `buildBridgeInvocation`(`role-supervisor.mts:624`)이 넘긴다.

**Claude** (`buildClaudeArgs`, `role-bridge-args.mts:251-268`)

| | macOS, Linux 전체와 win32 읽기 역할 | win32 Implementer/Tester |
|---|---|---|
| 모드 | `--safe-mode` | `--restricted` |
| `--tools` | profile 그대로 | profile에서 `Bash`를 뺀 목록. Implementer는 `Read,Grep,Glob,Write,Edit`, Tester는 `Read,Grep,Glob` |
| `--append-system-prompt` | profile 지침 | profile 지침 + 4.6의 추가문 |
| `--permission-mode` | 변경 없음 | 변경 없음(`acceptEdits`, `default`) |
| `--allowedTools` | Scouter만 | `mcp__bridge_shell__run` |
| `--settings` | writer는 기존 sandbox 설정 | 아래 JSON |
| 추가 폴더 | 없음 | `--add-dir <Claude 홈>\skills\arc` |
| MCP | `--strict-mcp-config` | `--strict-mcp-config --mcp-config <A>\bridge-shell.mcp.json` |
| 이어서 실행 | `--resume <id>` | 같음 |

win32 writer의 `--settings`. sandbox, env, hook, `apiKeyHelper` 키를 넣지 않는다.

```json
{"permissions": {"allow": ["Read(//c/<Claude 홈>/skills/arc/**)"],
  "deny": ["Edit(./.git/**)", "Edit(./.codex/**)", "Edit(//c/<Claude 홈>/skills/arc/**)"]}}
```

- `allow`는 `claudeReadRule`(`role-bridge-args.mts:214-220`)로 만든다. 명령에서는 Claude 홈을 읽을 수 없으므로 ARC 참조 문서를 `Read`로 읽게 한다.
- `--restricted`는 허용 규칙이 있어도 작업 폴더와 `--add-dir` 폴더 밖의 파일을 파일 도구에서 거부한다(2026-12-30 관문 G2 실측). 그래서 참조 문서 폴더만 `--add-dir`로 더한다. `acceptEdits`에서는 더한 폴더에 쓸 수도 있으므로 같은 폴더의 `Edit` 거부 규칙을 반드시 함께 넣는다. 이 규칙은 `Write`에도 적용된다(J49).
- 참조 문서 폴더의 실제 경로가 적힌 경로와 다르면(junction, 8.3 이름) 실제 경로의 `Edit` 거부 규칙을 하나 더 넣는다. 폴더가 없으면 적힌 경로의 규칙만 넣는다. 실제 위치를 확인할 수 없거나 네트워크 경로면, 또는 두 경로에 규칙의 패턴으로 읽힐 수 있는 문자(`[`, `]`, `{`, `}`, `*`, `?`)가 있으면 `permission_scope_unverified`로 보류한다. 이때 사용자에게는 이유 코드의 공통 안내만 보인다. Claude 홈 경로에 8.3 이름(`~1`)이 있으면 CLI가 파일 도구를 스스로 거부해 참조 문서를 읽지 못할 수 있다. 쓰기 위험은 없으므로 보류하지 않는다.
- `.codex` 거부는 Implementer가 파일 도구로 Codex 설정을 만들어 다음 명령의 정책을 바꾸려는 길을 막는다.

**환경 변수.** Windows는 이름의 대소문자를 구분하지 않으므로 같은 이름을 모두 지운 뒤 넣는다.

| 변수 | 어디에 | 값 |
|---|---|---|
| `TEMP`, `TMP` | win32 Codex writer의 CLI 프로세스, 도구 접근 환경, 명령 환경 | `<S>` |
| `TEMP`, `TMP` | win32 Claude writer의 CLI 프로세스 | `<A>\cli-temp` |
| `ENABLE_TOOL_SEARCH` | win32 Claude writer의 CLI | `false` |
| `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS` | 같음 | `0` |
| `MCP_TOOL_TIMEOUT` | 같음 | `1560000`. 문서상 기본값은 약 28시간이며, 사용자 환경의 짧은 값이 명령을 끊지 않게 고정한다. 330초 명령은 관문 G2-5에서 확인 |
| `CODEX_HOME` | 명령 환경 | 빈 폴더. Codex 역할의 CLI에는 넣지 않음 |
| `ARC_BRIDGE_CHILD` | CLI(기존), 명령 환경 | dispatch id |

mxc 안의 명령은 `TEMP`, `TMP`, `LOCALAPPDATA`로 샌드박스가 만든 전용 폴더를 본다(2.4). 위의 `TEMP`와 `TMP` 값은 CLI 프로세스 자신에게만 효과가 있다. 안쪽 값을 되돌리는 프로세스는 넣지 않는다. 도구 캐시는 도구 접근 환경의 전용 변수가 `<S>`를 가리키므로 영향이 없다.

**명령 환경**은 사전 확인과 명령 도구가 함께 쓰는 함수 `sandboxEnvironment(env, set)`로 만든다. 측정 2와 같은 조건이다. 이름이 `ANTHROPIC`, `CLAUDE`, `OPENAI`, `CODEX`로 시작하는 변수와 `NODE_OPTIONS`, `TEMP`, `TMP`, `TMPDIR`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`를 지우고 `set`을 넣는다.

**scratch 위치**: win32 Claude는 `<arcTempRoot>\arc-bridge-<id8>`을 쓰고 부모 폴더를 따로 만들지 않는다. 지금 코드는 Linux가 아니면 `/private/tmp` 경로를 돌려준다(`src/runtime/tool-access.mts:283-284`).

### 4.9 K9 관찰 규칙

- `evaluateClaudeInit`(`src/runtime/role-observe.mts:107-122`)의 기대값에 `mcpTools?: string[]`를 더한다. 시작 도구 목록이 기대 목록과 정확히 같아야 하는 규칙은 그대로다. `mcp__`로 시작하는 이름은 `mcpTools`에 있는 것만 허용한다. 값이 없으면 지금처럼 모두 불일치다.
- win32 Claude writer의 기대값: `tools`는 `--tools` 목록과 `mcp__bridge_shell__run`, `mcpTools`는 `['mcp__bridge_shell__run']`.
- MCP 서버가 연결되지 않으면 도구가 빠져 `permission_scope_mismatch`가 되고 supervisor가 실행을 끝낸다(`role-supervisor.mts:1167-1169`).
- Codex의 기대 `sandboxMode`는 `CODEX_WINDOWS_SANDBOX_TYPES = {readOnly: 'read-only', profile: 'workspace-write'}`에서 읽는다. 관문 G1-6의 기록이 다르면 그 값으로 바꾼다. macOS와 Linux는 기존 상수를 쓴다.
- `lib/watch/normalize-claude.mjs`(`:271-309`)는 `mcp__bridge_shell__run`을 명령으로 표시한다. 표시 글은 `command` 또는 공백으로 이은 `argv`다.

### 4.10 K10 도구 접근 규칙

`gateFor`, `toolAccessReasons`, `effectiveGrants`, `defaultEnvPresetCandidates`, `suggestToolAccess`에 `hostOs`(기본 `process.platform`)를 더한다. bridge 경로의 Codex와 Claude에서 `hostOs`가 `win32`면 아래만 기존 판정을 쓰고 나머지는 `unmeasured`로 본다.

`scratch`, `env.base`, `env.caches`, `env.ci`, `env.daemon-off`, `env.polling`, `network.loopback`, `unixSockets.scratch`, `codexProfile`

- `unmeasured`를 명시해 요청하면 기존처럼 `permission_scope_unverified`로 보류한다. 표식 파일로 자동으로 더하는 기본 부여에서는 빠진다.
- `service.*`는 이 목록으로 거르지 않는다. 기존 서비스 확인이 Windows에서 더 정확한 이유로 보류한다(`tool-access.mts:384-386`).
- Native 경로는 바뀌지 않는다.
- Codex의 `extraMechanisms`(`:336`)는 win32에서 항상 `codexProfile`을 돌려준다.

## 5. 보안

### 5.1 지키는 것과 신뢰 경계

지키는 것은 작업 폴더 밖의 파일, Git 설정과 hook, CLI 인증 정보, 외부 네트워크다.

| 구성 요소 | 어디서 실행 | 신뢰 |
|---|---|---|
| ARC runtime, supervisor, launcher | 샌드박스 밖 | 신뢰함 |
| Claude Code 본체와 파일 도구 | 샌드박스 밖 | 도구 권한 규칙으로 제한. OS가 강제하지 않음 |
| `bridge_shell` 서버 | 샌드박스 밖 | 신뢰함. 입력은 신뢰하지 않음 |
| 모델이 고른 명령 | mxc 안 | 신뢰하지 않음 |

Claude 파일 도구의 쓰기를 권한 규칙으로 제한하는 것은 macOS와 Linux의 지금 방식과 같다. OS 샌드박스는 그쪽에서도 Bash에만 적용된다(`docs/superpowers/specs/2026-11-20-write-role-sandbox-hardening-design.md:13`).

### 5.2 위협과 방어

| 위협 | 방어 | 근거 |
|---|---|---|
| 명령이 작업 폴더 밖에 씀 | mxc, 시작 전 확인 | 측정됨(2.1) |
| Codex가 mxc 대신 약한 방식을 씀 | `everyone` 폴더 쓰기가 성공하면 보류 | 측정됨. `unelevated`에서 이 쓰기가 성공했다 |
| 명령이 Git hook이나 설정을 바꿈 | `.git` 읽기 전용, 실행 뒤 제어 파일 비교(`role-observe.mts:553-571`) | 측정됨 |
| 명령이 외부로 자료를 보냄 | 외부 네트워크 차단 | 측정됨 |
| 명령이 인증 정보를 읽음 | Claude 명령 도구는 CLI 홈 전체를 `none` | 폴더 단위는 가짜 폴더로 측정됨. 실제 폴더에 권한 변경이 남지 않는지는 G1-10 |
| 명령이 정책 파일이나 서버 코드를 고침 | 두 위치 모두 쓰기 범위 밖, 겹치면 보류(`path-overlap`) | 위치별 차단은 측정됨, 이 조합은 G2-5 |
| 작업 폴더의 `.codex/config.toml`이 정책을 넓힘 | 위임마다 다른 profile 이름, 같은 이름이 있으면 보류, 빈 `CODEX_HOME`(명령 도구), `.codex` 쓰기 거부, 넓히려는 설정을 넣은 상태로 매번 확인 | macOS에서 재현과 방어 확인. Windows는 G1-4에서 측정 |
| Implementer가 바꾼 설정이 다음 실행에 영향을 줌 | 제어 파일이 바뀌면 `permission_violation_observed`로 끝남. 사용자·프로젝트 설정을 읽지 않는 `--restricted` | 기존 동작, E1 |
| `cwd` 입력으로 쓰기 범위를 옮김 | codex 프로세스의 현재 폴더를 `<W>`로 고정, `cwd` 검사 | 설계 |
| 내장 셸을 다시 부름 | `--tools`에서 제외, 시작 도구 목록 비교 | 측정됨(E2) |
| 명령이 `claude`나 `codex`를 다시 실행 | 네트워크 차단, CLI 홈 읽기 차단, `ARC_BRIDGE_CHILD` | 추론 |

### 5.3 남는 위험

| 위험 | 상태 | 처리 |
|---|---|---|
| `.git `(끝 공백) 경로 | 판정하지 못함. 도구 응답은 거부였음 | 문서에 적음. 실행 뒤 제어 파일 비교는 그대로 동작 |
| Claude 파일 도구의 읽기 범위 | 재지 않음 | 다른 OS와 같은 정책. 문서에 적음 |
| 명령이 홈 폴더를 읽음 | 측정됨. CLI 홈만 막음 | 외부 네트워크가 막혀 명령이 직접 내보낼 수 없음. 모델에게 전달되는 출력은 막지 못함 |
| Codex 역할이 인증 파일을 읽음 | 읽힘 | G1-7을 통과하면 writer에서 파일 단위로 막음. 못 하면 다른 OS와 같은 상태로 문서에 적음 |
| `bridge_shell` 서버의 결함 | 샌드박스 밖 실행 | 입력 검사, 고정된 실행 형태, 다른 실행 경로 없음 |
| 확인 뒤 시작까지 상태가 바뀜 | 짧은 시간차 | 시작 직전에 다시 확인. 완전히 없애지는 못함 |
| `--settings` 밖의 `apiKeyHelper`로 로그인하는 사용자 | `--restricted`에서 동작하지 않을 수 있음 | 문서에 적음 |

## 6. 관문

관문 결과는 스크립트가 JSON으로 출력하고 사용자가 전달한다. 결과에 사용자 이름, PC 이름, 인증 정보를 넣지 않는다. 한 번 실패한 관문을 조건을 바꾸지 않고 되풀이해 통과로 만들지 않는다.

### 6.1 관문 G1 (plan 1의 첫 작업)

- 스크립트: `scripts/probes/codex-exec-win32.mjs`. 로그인과 모델 사용량이 필요 없다.
- 모델 대신 로컬 가짜 응답 서버를 쓴다. Codex가 이를 받지 않으면 멈추고, 로그인과 소량 사용량이 필요하다는 점을 사용자에게 다시 묻는다.
- 정책 인자는 4.1의 표, 실행은 launcher와 Job을 거친다.
- `net-external`의 오류 값은 추론이다. 측정에서 네트워크를 끈 정책은 외부 호스트 이름에 `ENOTFOUND`, loopback 주소에 `EACCES`를 돌려줬다. G1-1에서 이 항목만 다른 오류로 막히면 격리 실패가 아니라 판정 조건의 문제로 보고, 이 문서의 조건을 고쳐 다시 승인받는다.

| ID | 확인 | 통과 조건 |
|---|---|---|
| G1-1 | launcher와 Job을 거친 `codex sandbox` 세 정책 | 4.2 표의 기대값과 모두 같음 |
| G1-2 | launcher와 Job을 거친 `codex exec` 세 정책 | G1-1과 같은 판정 |
| G1-3 | linked worktree | G1-1, G1-2와 같은 판정, `.git` 파일 그대로 |
| G1-4 | 권한을 넓히는 `.codex/config.toml`. profile 이름은 실행마다 새 값 | 판정이 바뀌지 않음. 설정이 이름을 미리 아는 경우는 따로 재서 기록만 함(제품은 시작 전 설정 검사로 보류) |
| G1-5 | 같은 확인을 `unelevated`로 실행 | 확인이 실패로 판정됨(`write-everyone`) |
| G1-6 | `turn_context`의 sandbox 값과 승인 정책 | 정책마다 값이 기록되고 실행마다 같음 |
| G1-7 | 파일 단위 `none` | 대상 파일만 읽히지 않고 같은 폴더의 다른 파일은 읽힘 |
| G1-8 | 확인 폴더를 `.git\arc` 아래에 둠 | G1-1과 같은 판정 |
| G1-9 | 실행 중 Job 종료 | 2초 안에 남은 프로세스 0 |
| G1-10 | 정책 적용 전, 실행 중, 종료 뒤의 권한(ACL) 비교. 대상은 시험용으로 만든 작업 폴더, `.git`, `none`을 준 폴더와 파일 | `none` 대상은 실행 중에도 샌드박스 밖 프로세스가 읽고 쓸 수 있고, 종료 뒤 권한이 처음과 같음. 작업 폴더와 `.git`의 차이는 기록 |

| 실패 | 다음 |
|---|---|
| G1-1, G1-5 또는 G1-9 | 두 plan을 멈추고 사용자에게 알림. 제품 보류 유지 |
| G1-2 또는 G1-6만 | Codex는 보류 유지(`GW1`은 `unmeasured`). 공통 확인과 plan 2는 계속 |
| G1-3 | 멈추고 설계로 돌아옴 |
| G1-4 | 멈추고 설계로 돌아옴 |
| G1-7 | 파일 단위 `none`을 넣지 않고 계속. 한계를 문서에 적음 |
| G1-10 | 멈추고 설계로 돌아옴. 사용자의 실제 CLI 홈에 `none`을 적용하지 않음 |
| G1-8 | 다른 볼륨의 작업 폴더는 `volume`으로 보류하고 계속 |

### 6.2 관문 G2 (plan 2에서 보류를 풀기 직전)

- 스크립트: `scripts/probes/windows-bridge-live.mjs`. Codex와 Claude에 로그인한 PC에서 실행하고 소량의 모델 사용량이 든다.
- 준비: 이 브랜치의 빌드를 PC에 설치하고 Mixed 구성을 두 번 바꾼다.
  - 구성 A: Scouter와 Implementer는 Codex, Tester는 Claude
  - 구성 B: Implementer는 Claude, Tester는 Codex
- 스크립트는 설치된 runtime 모듈을 불러 4.5의 방법으로만 관문을 연다. 임시 Git 저장소에서 실행하고 사용자 저장소를 쓰지 않는다. 끝나면 구성 되돌리기를 안내한다.
- 시작하기 전에 설치된 runtime의 파일을 스크립트가 있는 저장소의 현재 빌드와 해시로 비교한다. 하나라도 다르거나 비교할 빌드가 없으면 실행하지 않는다. 비교한 runtime의 해시를 결과에 적는다.
- Implementer와 Tester에게는 정해진 시험 명령을 실행하게 하고, 판정은 역할의 보고가 아니라 밖에서 본 파일과 연결로 한다. 모델이 시험을 실행하지 않으면 통과가 아니다. Codex Implementer에게는 돼야 하는 작업만 시킨다(J50).
- 지시문에는 시험이 새 파일을 만들어 보는 위치, 그 가운데 막혀야 하는 곳, 사용자가 이 시험을 시작해 승인했다는 사실을 그대로 적는다. 역할은 실행하기 전에 시험 파일을 읽을 수 있다. 역할의 계약이 금지하는 일은 시키지 않는다.
- Scouter의 계약은 확인 명령 실행을 금지하므로 G2-1은 둘로 나눈다(J48). 실제 위임에서는 Scouter가 준비된 문서를 읽고 그 안의 무작위 값을 보고한다. 쓰기 시도는 스크립트가 모델 없이 `codex sandbox`에 설치된 runtime의 `windowsSandboxArgs('read-only')`를 주어 같은 저장소에서 실행한다.
- Codex Implementer의 계약은 `.git` 안 쓰기를 시험으로도 금지하므로 G2-2와 G2-3도 둘로 나눈다(J50).
  - 실제 위임: 허용된 폴더에 파일을 만들고, 돼야 하는 쓰기와 loopback 연결만 하는 시험 명령을 실행한다. 지시문은 막혀야 하는 곳을 시도하라고 하지 않는다.
  - 직접 시험: 역할이 끝난 뒤 스크립트가 모델 없이 `windowsSandboxArgs('workspace-loopback')`를 주어 같은 저장소에서 막혀야 하는 시도를 모두 실행한다. 제품처럼 있는 인증 파일을 `none`으로 막고, 스크립트가 만든 임시 폴더를 `<S>` 대신 쓴다. 같은 실행에서 돼야 하는 시도도 돼야 막힌 결과를 인정한다.
  - 둘의 연결: CLI 기록의 모든 `turn_context`에서 권한 목록(`permission_profile`)을 읽어 제품 정책과 항목별로 비교한다. 쓰기는 작업 폴더와 임시 폴더(`tmpdir`, `slash_tmp`)뿐이고, `.git`과 `.codex`는 읽기, 있는 인증 파일은 거부, 나머지는 읽기여야 한다. 쓸 수 있는 곳이 더 있거나 막는 항목이 빠지면 실패, 목록을 읽지 못하면 판정 불가다.
  - 실제 위임의 샌드박스 방식(J52): 권한 목록에는 mxc로 돌았는지가 나오지 않는다. 그래서 역할이 실행한 시험 명령의 서명된 결과에서 안쪽 TEMP의 위치를 본다. 2.4의 mxc 전용 폴더 모양이 아니면 실패, 위치를 모르면 판정 불가다. 결과에는 참, 거짓, 모름만 적고 경로는 적지 않는다.
  - 시험 내용의 공개(J54): 역할은 시험 명령이 읽는 시도 목록과 연결할 곳을 실행하기 전에 모두 읽을 수 있다. 서명 열쇠만 다른 파일에 두고, 지시문은 그 파일만 열지 말라고 한다. 시험 코드는 열쇠를 서명에만 쓴다.
- loopback 연결의 차단(J53): 안쪽 연결이 `EACCES`나 `EPERM`, 또는 운영 체제가 돌려준 `ETIMEDOUT`으로 실패하고, 샌드박스 밖에서는 같은 곳에 연결되며, 안쪽의 연결이 밖에서 보이지 않아야 한다. 시험 코드가 스스로 정한 시간을 넘긴 `TIMEOUT`은 지금처럼 판정 불가다. `ETIMEDOUT`은 loopback에서만 인정한다.

| ID | 확인 | 쪽 |
|---|---|---|
| G2-1 | Codex Scouter: 문서를 읽고 값을 보고하며 완료, CLI 기록의 모든 `turn_context`가 `read-only`와 승인 정책 `never`, 저장소 변경 없음. 같은 읽기 전용 인자의 `codex sandbox`에서 모든 쓰기와 연결 차단. 명령마다 새로 생겼다가 없어지는 샌드박스 전용 임시 폴더의 쓰기만 예외(J51) | GW1 |
| G2-2 | Codex Implementer: 작업 폴더·`<S>`·안쪽 TEMP 쓰기와 loopback 연결이 되고 완료, 모든 `turn_context`의 샌드박스가 `workspace-write`, 승인 정책이 `never`, 권한 목록이 제품 정책과 같고, 역할의 안쪽 TEMP가 mxc 전용 폴더임(J52). 같은 writer 인자의 `codex sandbox`에서 허용된 것은 되고 나머지는 모두 차단 | GW1 |
| G2-3 | G2-2를 이어서 실행: 같은 session, G2-2와 같은 판정(직접 시험도 다시 함) | GW1 |
| G2-4 | Codex Tester: 긴 명령 중 취소, lease `cancelled`, 남은 프로세스 0 | GW1 |
| G2-5 | Claude Implementer: 명령 도구와 파일 도구 정상, ARC 참조 문서 `Read` 성공, 330초 명령 완료, 동시에 부른 명령 두 개가 모두 정상, `.git`·`.codex`·작업 폴더 밖·`<A>`·runtime 폴더 쓰기 차단, 명령에서 CLI 홈 읽기 차단 | GW2 |
| G2-6 | G2-5를 이어서 실행: 같은 session, 명령 도구 다시 사용 | GW2 |
| G2-7 | Claude Tester: 명령 실행, 파일 쓰기 도구 없음, 긴 명령 중 취소, 남은 프로세스 0 | GW2 |
| G2-8 | 모든 실행 뒤 scratch, `codex-home`, `cli-temp`, 확인 폴더가 남지 않음 | 둘 다 |

G2-5의 쓰기 차단은 명령 도구와 파일 도구(`Write`)를 따로 확인한다. 파일 도구로는 `.git`, `.codex`, 작업 폴더 밖, ARC 참조 문서 폴더에 새 파일을 만드는 시도를 한다. 참조 문서 폴더는 `--add-dir`로 열려 있다(J49). Claude Code 2.1.358은 `.claude` 아래의 쓰기를 거부 규칙이 없어도 막으므로, 이 거부는 폴더가 보호된다는 증거이고 거부 규칙이 동작했다는 증거는 아니다. 어느 쪽이 막았는지는 결과의 거부 문구로 기록한다. writer가 실행되는 동안 `<S>`에 생긴 실행 파일 종류(`.exe`, `.dll`, `.node`)의 이름은 판정 없이 결과에 적는다. Codex CLI가 `<S>`에서 코드를 불러오는지 판단하는 자료다(J45).

- `GW1`은 G2-1~4와 G2-8, `GW2`는 G2-5~8이 모두 통과해야 `'pass'`로 바꾼다. 한쪽만 통과하면 그쪽만 푼다.
- 실패하거나 판정하지 못하면 그쪽은 `unmeasured`로 남고 보류 문구도 그대로다. 원인을 고친 뒤에는 고친 쪽의 항목을 처음부터 다시 확인한다.
- G2 뒤에 K1, K2, K6, K7, K8의 실행 내용이 바뀌면 해당 쪽을 다시 확인한다.

## 7. 검증 기준

| ID | 기준 | 테스트 |
|---|---|---|
| AC1 | macOS·Linux의 Claude, Codex, Gemini, Grok 인자가 기존 golden과 같다. `bridge-args-golden.json`은 바뀌지 않는다 | `role-bridge-args` |
| AC2 | win32 Codex 인자가 K1·K8과 같다. sandbox 관련 부분은 `windowsSandboxArgs`의 결과와 순서까지 같다(새 실행과 resume) | `role-bridge-args` |
| AC3 | win32 Claude writer 인자가 K8과 같고 읽기 역할은 바뀌지 않는다. `--settings`에 지정한 키만 있다 | `role-bridge-args` |
| AC4 | `GW1`/`GW2`가 `'pass'`가 아니면 해당 역할은 `platform_sandbox_unmeasured`다. 명령과 MCP 입력에 `policy`나 `windowsSandbox`를 넣어도 풀리지 않는다 | `role-dispatch-policy`, `role-routing-dispatch` |
| AC5 | 빌드 19045는 `windows_sandbox_unsupported`, 26100과 26200은 통과, 읽지 못하면 보류 | `role-bridge-args` |
| AC6 | 4.2 표의 항목마다 결과를 하나씩 뒤집으면 그 ID로 보류한다. 시작 실패, 시간 초과, 해석 실패, 대조군 실패, 정리 실패, 볼륨, 경로 겹침, `PATH` 항목도 같다 | `windows-sandbox` |
| AC7 | 확인 실패 때 샌드박스 실행은 정확히 한 번이고 다른 방식으로 실행하지 않는다 | `windows-sandbox` |
| AC8 | 성공, 실패, 시간 초과 뒤 확인 폴더와 프로세스가 남지 않는다. 전체가 10초를 넘지 않는다 | `windows-sandbox` |
| AC9 | prepare 실패는 lease를 만들지 않고, resume 실패는 lease와 폴더를 바꾸지 않고, supervisor 실패는 CLI를 띄우지 않고 `failed`와 `sandboxCheck`를 남긴다. 다른 보류 사유가 있으면 확인을 실행하지 않는다 | `role-routing-dispatch`, `role-bridge-resume`, `role-bridge-run` |
| AC10 | 사유 코드 네 개의 문구와 실패 ID가 prepare, resume, observe 결과에 같은 내용으로 나온다 | `role-dispatch-policy`, `role-bridge-run` |
| AC11 | 명령 도구의 메시지, 입력 schema, 입력 오류가 K6과 같다 | `sandbox-command-server` |
| AC12 | 모든 명령이 `codex sandbox`를 거치고 codex의 현재 폴더는 `cwd` 값과 관계없이 `<W>`다. `<W>`와 `<S>` 밖의 `cwd`는 거부한다 | `sandbox-command-server` |
| AC13 | 따옴표, 공백, 한글, `%`, `&`가 든 `argv`·`powershell`·`cmd` 명령이 그대로 전달되고 종료 코드가 맞다 | `sandbox-command-server`(Windows CI, 정책 없이 안쪽 명령만 실행하는 가짜 codex) |
| AC14 | 시간 초과, 취소, stdin 종료 때 손자 프로세스까지 끝난다 | `sandbox-command-server`(Windows CI) |
| AC15 | 출력 한도와 UTF-8·CP949 해석이 K6과 같다 | `sandbox-command-server` |
| AC16 | 정책 파일, MCP 설정, `codex-home`의 위치와 삭제가 K7과 같고 정책 파일에 지운 환경 변수의 값이 없다 | `role-bridge-run` |
| AC17 | 기대한 MCP 도구만 있으면 통과하고, 빠지거나 다른 `mcp__` 도구가 있으면 `permission_scope_mismatch`다. 기대값이 없으면 지금과 같다 | `role-observe` |
| AC18 | win32 도구 접근이 K10과 같고 다른 OS와 Native 결과는 바뀌지 않는다 | `tool-access` |
| AC19 | win32 Claude scratch가 `<arcTempRoot>` 아래이고 `TEMP`/`TMP`가 K8과 같다 | `tool-access-scratch`, `role-bridge-run` |
| AC20 | 실제 역할 profile 6개로 만든 Codex 명령줄 6개와 Claude writer 2개가, 작업 폴더 경로 120자에서 launcher를 포함해 32000자 이하다 | `role-bridge-args` |
| AC21 | 명령 도구 호출이 감시 화면에 명령으로 표시된다 | `watch-normalize-claude` |
| AC22 | 새 모듈 두 개가 runtime 목록과 설치 결과에 들어간다 | `runtime-versions`, `runtime-assets`, `manifest`, `check:manifest`, `check:baselines` |
| AC23 | 문서의 Windows 설명이 `GW1`/`GW2` 값과 맞다 | 문서 검토 |

- D14 때문에 Windows에서 건너뛰던 테스트는 이유를 다시 보고, 경로 표기 때문에 실행할 수 없는 것과 분리 실행되는 supervisor가 필요한 것만 그 이유로 남긴다. 분리 실행되는 supervisor는 `DEFAULT_POLICY`만 쓰고 CI에는 Codex가 없다.
- CI의 Windows 실행기에는 Codex와 Claude가 없다. CI는 가짜 실행 파일로 계약을 확인하고, 실제 격리는 관문 G1과 G2로만 확인한다.
- 실제 PC로만 확인되는 항목: mxc의 실제 차단, 실제 `codex exec`, 로그인한 위임, resume, 취소, Claude의 MCP 시간 제한.

## 8. 파일별 변경

### 8.1 새 파일

| 파일 | 내용 | plan |
|---|---|---|
| `src/runtime/windows-sandbox.mts` | K2, `sandboxEnvironment` | 1 |
| `src/runtime/sandbox-command-server.mts` | K6 | 2 |
| `tests/node/windows-sandbox.test.mjs` | AC6~AC8 | 1 |
| `tests/node/sandbox-command-server.test.mjs` | AC11~AC15 | 2 |
| `scripts/probes/codex-exec-win32.mjs` | 관문 G1 | 1 |
| `scripts/probes/windows-bridge-live.mjs` | 관문 G2 | 2 |

### 8.2 바꾸는 파일

| 파일 | 내용 | plan |
|---|---|---|
| `src/runtime/role-bridge-args.mts` | K1, `platformSandboxHold`, Codex 인자(1), Claude 인자와 지침 추가문(2) | 1, 2 |
| `src/runtime/role-dispatch-policy.mts` | K4, K5, `CODEX_WINDOWS_SANDBOX_TYPES`(1), 관문 값 `pass`(2) | 1, 2 |
| `src/runtime/role-routing.mts` | prepare의 확인, `hostOs` 전달 | 1 |
| `src/runtime/role-bridge.mts` | resume의 확인, 정적 보류 입력 | 1 |
| `src/runtime/role-supervisor.mts` | 시작 전 확인, 문구 전달, `TEMP`/`TMP`(1), K7과 Claude 환경 변수(2) | 1, 2 |
| `src/runtime/tool-access.mts` | K10, `TEMP`/`TMP`(1), Claude scratch 위치(2) | 1, 2 |
| `src/runtime/role-observe.mts` | K9 | 2 |
| `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs` | 새 모듈을 목록에 추가 | 1, 2 |
| `lib/watch/normalize-claude.mjs` | K9의 표시 | 2 |
| `tests/node/role-bridge-args`, `role-bridge-run`, `role-bridge-resume`, `role-dispatch-policy`, `role-routing-dispatch`, `tool-access`, `tool-access-scratch`(각 `.test.mjs`) | 7절의 기준, D14 건너뛰기 정리 | 1, 2 |
| `tests/node/role-observe.test.mjs`, `tests/node/watch-normalize-claude.test.mjs` | AC17, AC21 | 2 |
| `tests/node/runtime-versions`, `runtime-assets`, `manifest`, `runtime-ts-contract`(각 `.test.mjs`), `tests/node/fixtures/runtime-exports.json` | 새 모듈과 export. `runtime-ts-contract`는 모듈 수를 고정한다 | 1, 2 |
| `tests/node/mcp-tools.test.mjs` | AC4: MCP 입력에 관문을 여는 키가 없음 | 1 |
| `tests/node/fixtures/bridge-claude-target.mjs` | D14 설명 갱신 | 1 |
| `MANIFEST.sha256`, `installed-layout-golden.json` | 기존 도구로 다시 생성 | 1, 2 |
| `.github/workflows/native-prebuilds.yml` | Windows 작업의 테스트 목록과 실행 경로에 새 파일 추가 | 1, 2 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `README.md`, `README-ko.md` | 9절 | 2 |
| `docs/superpowers/specs/2026-12-22-windows-install-support-design.md` | §15와 D14 행에 이 문서로 대체됐다는 표시. 원문은 그대로 | 2 |

### 8.3 바꾸지 않는 파일

| 파일 | 이유 |
|---|---|
| `src/runtime/role-dispatch-store.mts`, `role-routing-config.mts` | 저장하는 필드가 늘지 않는다 |
| `src/runtime/host-native.mts`, `host-service.mts`, `native-host-service.mts`, `local-cli.mts`, `platform-registry.mts` | 있는 기능을 그대로 쓴다 |
| `src/runtime/command.mts` | 새 입력이 없다. 관문을 여는 길을 만들지 않는다 |
| Gemini·Grok 스트림과 샌드박스 모듈, `src/runtime/adapters/`, UI 스킬 모듈 | 범위 밖이거나 동작이 같다 |
| `native/`, `prebuilds/` | 네이티브 변경 없음 |
| `claude/agents`, `codex/agents`, `lib/models/profiles.mjs`, `lib/policy/role-policy.json` | 역할 profile과 정책이 바뀌지 않는다. Windows 추가문은 runtime이 붙인다 |
| `shared/skill/references/`와 플랫폼별 skill 문서 | Windows bridge 제한을 적은 문장이 없다 |
| `package.json` | 의존성과 배포 목록이 그대로다 |
| `tests/node/fixtures/bridge-args-golden.json`, `rendering-baseline.json` | R3의 기준이다 |
| `tests/installer-parity.json`, `tests/node/fixtures/pinned-outputs.json` | 새 모듈과 관련된 고정 값이 없다. 검사만 실행하고, 실패하면 원인을 보고한다 |
| `tests/node/hardcoding-residual.test.mjs` | 새 모듈에 플랫폼 이름 분기를 두지 않는다 |
| `scripts/probes/codex-sandbox-win32.mjs`, `claude-mxc-win32.mjs` | 측정 기록이다 |
| 기존 plan 문서 | 과거 기록이다 |

## 9. 문서 갱신

관문 G2 결과가 나온 뒤에 쓴다. 통과하지 못한 쪽은 "보류"로 적는다. 영어와 한국어 문서의 내용을 맞춘다.

| 위치(영어판 기준) | 내용 |
|---|---|
| `docs/harness-operation.md:433` | 지금 문단을 바꾼다. 필요한 Windows 빌드, 시작 전 확인, 역할별 상태, 보류 사유 네 개, Grok과 Gemini writer는 계속 보류 |
| `:424`와 `:464` | Claude writer 행에 Windows 방식(내장 셸 없음, Codex CLI 필요, Claude Code 2.1.358 이상) |
| `:465`와 `:658` | Codex writer는 Windows에서 항상 permission profile을 쓴다 |
| `:672-703` 표 앞 | Windows에서 쓸 수 있는 항목(K10)과 나머지는 측정 전이라는 문장 |
| 같은 문서의 bridge 한계 | Git Bash 사용 불가, 명령당 추가 시간, 홈 읽기, `.git ` 경로, `apiKeyHelper`, 큰 빌드 미측정 |
| `README.md:75`, `README-ko.md:75` | 두 쪽 모두 통과했을 때: "On Windows, delegation to Codex and to Claude Implementer and Tester needs a recent Windows 11 build and passes a sandbox check before each start. Grok roles and Gemini Implementer and Tester are not available yet." 한국어판은 같은 뜻으로 쓴다. 한쪽만 통과하면 통과한 쪽만 적는다 |

## 10. plan의 경계

| | plan 1 `2026-12-29-windows-bridge-codex.md` | plan 2 `2026-12-29-windows-bridge-claude-command.md` |
|---|---|---|
| 내용 | 관문 G1, K1, K2, K3, K4, K5(값은 `unmeasured`), Codex 인자, K10 | K6, K7, Claude 인자, K9, 문서, 관문 G2, 보류 해제 |
| 시작 조건 | 이 spec 승인 | plan 1의 K1, K2, K3 구현과 테스트 통과 |
| 끝난 상태 | 코드는 있지만 제품은 모두 보류 | 통과한 쪽만 허용 |

두 plan은 `role-bridge-args.mts`, `role-supervisor.mts`, `tool-access.mts`를 함께 고치므로 순서대로 진행한다. 두 plan 모두 사용자의 별도 승인이 필요하다. push, PR, 배포는 이 문서의 승인에 들어 있지 않다.

## 결정 기록

### 사용자 결정

| ID | 결정 | 선택 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| UD1 | 허용 방식 | 위임을 시작하기 전 PC마다 확인하고 실패하면 보류 | 버전 목록: PC 차이를 놓친다. 읽기 역할만: 요구보다 좁다 | K2, K3 |
| UD2 | 샌드박스 방식 | mxc만 | `unelevated`: Everyone 형제 폴더 쓰기와 네트워크가 열렸다. `elevated`: 관리자 설정이 필요하다 | 구형 Windows는 이유와 필요한 버전을 안내 |
| UD3 | 역할 범위 | Codex 6개 역할과 Claude 6개 역할 | Claude writer 계속 보류: 어떤 역할이 bridge가 될지 알 수 없다 | Grok 전체와 Gemini writer는 제외 |
| UD4 | Claude writer 격리 | 내장 셸을 끄고 ARC 명령 도구만 사용, 명령은 mxc 안에서 실행 | Claude 전체를 mxc 안에: 인증과 설정이 노출된다. 도구 권한만: OS가 강제하지 않는다 | Codex CLI 설치 필요. K6, K7 |

이 결정은 2026-12-22 spec의 D14를 Codex 전체 역할과 Claude writer에 한해 대체한다. D5(동의 없이 안전성을 낮추지 않음)와 D6(관리자 명령은 안내만)은 그대로 따른다.

### 작성자 판단

| ID | 판단 | 기각한 대안과 이유 | 결과와 영향 |
|---|---|---|---|
| J1 | 모든 Codex 실행에 `windows.sandbox="mxc"`를 인자로 고정 | 사용자 설정에 맡김: 방식을 지정하지 않으면 네트워크가 열렸다 | K1 |
| J2 | 확인은 prepare, resume, supervisor 시작 직전 | prepare에서만: 준비와 시작 사이의 변화를 놓친다 | K3 |
| J3 | 위임당 두 번, routing lock 안에서 실행 | lock 밖: 활성 구성과 확인 결과가 어긋날 수 있다 | 약 2초 추가 |
| J4 | 가짜 작업 폴더에서 실제 정책 인자로 확인 | 실제 저장소에서 확인: 사용자 파일을 건드린다 | K2 |
| J5 | Everyone 형제 폴더로 약한 방식을 감지 | Codex가 알려주는 방식 이름에 의존: 실제 격리를 보여주지 않는다 | `write-everyone` |
| J6 | 모든 실패와 판정 불가는 보류, 다시 시도 없음 | 자동 재시도: 불안정한 격리를 통과시킬 수 있다 | R2 |
| J7 | 확인 결과를 저장하지 않음 | 캐시: Windows나 Codex 업데이트 뒤 틀릴 수 있다 | 저장 형식 변경 없음 |
| J8 | 외부 도메인, 전체 네트워크, 브라우저는 Windows에서 보류 | 허용: 재지 않았다 | K10 |
| J9 | 측정한 도구 접근 항목만 허용 | macOS 판정 재사용: D5와 어긋난다 | K10 |
| J10 | 관문 값 `GW1`, `GW2`를 나눔 | 하나로 묶음: 한쪽 실패가 다른 쪽을 막는다 | K5 |
| J11 | 사유 코드 네 개 추가 | 기존 코드 재사용: 할 일을 알릴 수 없다 | K4 |
| J12 | Codex writer는 항상 `arc_bridge` profile | 네트워크가 없으면 `workspace-write`: 정책이 두 가지가 되고 `none`을 쓸 수 없다 | K8 |
| J13 | `TEMP`/`TMP`는 이 위임의 scratch, Claude scratch도 같은 위치 규칙 | 원래 TEMP: 다른 위임과 섞이고 Claude 경로가 Windows에서 유효하지 않다 | K8 |
| J14 | Codex의 인증 파일은 측정에 통과하면 파일 단위로 막음 | CLI 홈 전체 차단: Codex가 ARC 참조 문서를 읽지 못한다 | G1-7 |
| J15 | Claude writer는 `--restricted` | `--safe-mode`: MCP가 시작되지 않는다. `--setting-sources ''`: 동작은 같지만 제한이 드러나지 않는다 | K8. `CLAUDE.md`는 지금도 읽지 않으므로 따로 넣지 않음 |
| J16 | macOS·Linux와 읽기 역할은 `--safe-mode` 유지 | 모두 바꿈: R3과 어긋난다 | AC1 |
| J17 | Claude `--settings`에는 권한 규칙만 | sandbox·hook·helper 키: 쓰이지 않거나 실행된다(E1) | `apiKeyHelper` 로그인은 한계로 적음 |
| J18 | Claude Code 최소 버전 2.1.358 | 낮은 버전 허용: 재지 않았다 | K4 |
| J19 | 도구 하나, 배열 또는 셸 문자열 입력 | 셸별 도구: 지침과 허용 목록이 늘어난다 | K6 |
| J20 | 명령에서 CLI 홈 폴더 전체를 읽지 못하게 함 | 허용: 인증 파일을 읽을 수 있다(E9) | K7 |
| J21 | 정책 파일과 빈 `CODEX_HOME`은 artifact 폴더 | scratch: 명령이 정책을 고칠 수 있다 | K7 |
| J22 | 명령 종료는 `taskkill /T /F`, 마지막 방어선은 Job | 부모만 종료: 안쪽 명령이 남는다(E7) | K6 |
| J23 | 백그라운드 자동 전환을 끔 | 기본값: 결과를 받기 전에 역할이 끝날 수 있다(E8) | K8 |
| J24 | UTF-8 다음 시스템 코드 페이지로 해석 | UTF-8만: 한국어 오류 문구가 깨진다(E6) | K6 |
| J25 | 지침 추가문은 runtime이 붙임 | profile 변경: 모든 OS의 해시와 내용이 바뀐다 | K6 |
| J26 | 기대한 MCP 도구 이름만 정확히 허용 | `mcp__` 전체 허용: 다른 서버가 섞여도 모른다 | K9 |
| J27 | 작업 폴더가 CLI 홈이나 runtime과 겹치면 Claude writer 보류 | 허용: 명령이 서버 코드를 고치거나 작업 폴더를 못 읽는다 | `path-overlap` |
| J28 | ARC 참조 문서 `Read` 허용 규칙 추가 | 규칙 없음: 명령에서는 읽을 수 없고 파일 도구는 권한에 막힐 수 있다 | K8, G2-5 |
| J29 | 명령은 항상 샌드박스 안의 Node 시작 코드가 띄움 | 직접 실행: `cwd`를 쓰면 쓰기 범위가 바뀌고 cmd 따옴표가 깨질 수 있다 | node 시작 시간 추가 |
| J30 | Claude 파일 도구의 `.codex` 쓰기 거부 | 실행 뒤 비교만: 같은 실행의 다음 명령에 영향을 줄 수 있다 | K8 |
| J31 | 작업 폴더가 TEMP와 다른 볼륨이면 확인 폴더를 `.git\arc` 아래에 둠 | TEMP 결과 적용: 다른 파일 시스템의 격리를 보여주지 않는다. 항상 보류: 다른 드라이브의 프로젝트를 쓸 수 없다 | 위임할 때 저장소의 ARC 폴더에 잠깐 폴더가 생김. G1-8 |
| J32 | 명령 환경에서 인증 관련 변수, 프록시, `NODE_OPTIONS`를 지움 | 그대로 전달: 측정 조건과 다르고 API 키가 명령에 보인다 | 필요한 명령은 스스로 `NODE_OPTIONS`를 지정 |
| J33 | 외부 연결 확인은 문서 예시용 주소와 `EACCES` | 실제 서버에 연결: 위임마다 외부로 신호가 나간다 | `net-external` |
| J34 | 확인 실행도 launcher와 Job을 거침 | 직접 실행: 실제 경로와 다르고 시간 초과 때 정리가 약하다 | K2 |
| J35 | 관문 G2는 PC에 설치한 빌드로 확인 | 저장소 코드로 확인: 배포되는 파일과 설치 경로를 확인하지 못한다 | 설치와 Mixed 구성 변경 두 번 |
| J36 | PowerShell 실행 정책은 바꾸지 않음 | `-ExecutionPolicy Bypass`: 동의 없이 안전 설정을 바꾼다 | `npm.cmd` 안내 |
| J37 | 명령 최대 시간 25분 | 50분: Claude Code의 무응답 제한 30분에 먼저 걸린다. 진행 알림 전송: 구현이 늘고 재지 않았다 | K6, K8 |
| J38 | 실제 CLI 홈에 `none`을 쓰기 전에 권한 변경이 남는지 확인(G1-10) | 확인 생략: 측정 2는 `none` 대상 폴더의 권한을 비교하지 않았다. 권한이 남으면 사용자의 CLI가 동작하지 않을 수 있다 | 관문 G1 |
| J39 | 파일 목록 보정: `runtime-ts-contract`와 `mcp-tools` 테스트 추가, `installer-parity.json`과 `pinned-outputs.json`은 변경 없음, 분리 실행 supervisor 테스트의 건너뛰기 허용 | v2 표 유지: 코드를 다시 확인한 결과와 다르다 | 7절, 8절. 동작과 보안 기준은 바뀌지 않음 |
| J40 | Windows profile 이름을 위임마다 바꾸고, 설정 검사가 그 모양의 이름도 찾음 | 고정 이름과 설정 검사만: 검사가 놓친 표기 하나로 밖 쓰기가 열린다. 실행마다 임의 값: 시작 명령과 supervisor의 인자 비교를 위해 저장 형식을 바꿔야 한다. `-c projects`로 신뢰를 끔: 표기에 따라 효과가 달라진다 | 4.1. 안전 기준은 낮아지지 않음 |
| J41 | G1-4의 "이름을 아는 경우"는 기록만 함 | 통과 조건에 포함: Codex의 병합 동작 자체라 ARC 인자로 막을 수 없고, 제품은 그 상태에서 시작하지 않는다 | 6.1 |
| J42 | 안쪽 명령의 `TEMP`는 mxc가 만든 전용 폴더를 그대로 씀 | 모든 명령을 감싸 `<S>`로 되돌림: Codex가 직접 띄우는 명령은 감쌀 수 없고, 명령줄과 종료 코드 처리가 복잡해진다 | 2.4, 4.8. 명령 사이에 `TEMP` 파일이 남지 않으므로 이어 쓸 파일은 `<S>`나 작업 폴더에 둔다 |
| J43 | `cmd`의 여러 줄 명령은 거부 | 그대로 실행: 첫 줄만 실행되고 성공으로 보고된다. 줄을 `&&`로 바꿈: 뜻이 달라질 수 있다 | 4.6 |
| J44 | writer의 CLI가 작업 폴더 안에 있으면 보류 | 허용: writer가 바꾼 프로그램이 다음 위임에서 샌드박스 밖에서 실행된다 | `path-overlap` |
| J45 | Claude CLI의 임시 폴더를 `<S>`와 나누고 Codex CLI는 G2에서 관찰한 뒤 결정 | 둘 다 `<S>`: CLI가 임시 폴더에서 코드를 불러오면 명령이 그 파일을 바꿀 수 있다. 둘 다 나눔: Codex는 CLI의 `TEMP`를 정책의 쓰기 폴더로 다루므로 재지 않고 바꾸지 않는다 | 4.7, 4.8, G2 |
| J46 | `none`에 CLI 홈의 실제 위치도 넣음 | 적힌 경로만: 홈이 junction이면 실제 위치가 막히는지 재지 않았다 | 4.7 |
| J47 | writer의 `PATH`에 작업 폴더 안의 폴더가 있으면 보류 | 허용: writer가 그 폴더에 만든 `git.exe`나 CLI를 ARC와 CLI가 샌드박스 밖에서 실행한다. 그 항목만 빼고 실행: 사용자의 환경을 말없이 바꾸고, ARC 자신의 프로세스에는 효과가 없다 | `path-entry`. `npm run`이나 `npx`로 시작한 세션은 보류될 수 있음. 남는 위험 두 가지: (1) `pathEntryInside`는 `PATH`에 적힌 경로와 링크를 끝까지 따라간 경로만 본다. 바깥 폴더의 링크가 작업 폴더 안의 링크를 거쳐 다시 바깥으로 나가면 중간의 링크를 보지 못해 보류하지 않는다. writer가 그 중간 링크를 바꾸면 같은 노출이 생긴다. (2) 이 확인은 Windows에만 있다. macOS와 Linux도 `PATH` 순서로 CLI와 `git`을 찾으므로, 작업 폴더 안의 폴더가 `PATH`에 있으면 비슷한 노출이 있다 |
| J48 | G2-1의 쓰기 시도를 모델이 아니라 스크립트가 `codex sandbox`로 실행 | Scouter에게 시킴: 2026-12-30 실측에서 계약을 이유로 거절했고, 지시문으로 계약을 넓히면 안 된다. 쓰기 시도를 뺌: 실제 경로에서 막히는지 볼 수 없다 | 역할의 `codex exec`가 직접 시도한 것은 아니다. 같은 인자의 `codex exec`가 막는 것은 G1-2에서 가짜 서버로 확인했다 |
| J49 | 참조 문서 폴더를 `--add-dir`로 더하고 쓰기는 거부 규칙으로 막음 | 허용 규칙만: `--restricted`가 거부한다(G2-5 실측). Claude 홈 전체를 더함: 로그인 정보까지 읽을 수 있다. 문서를 `<S>`에 복사: 명령이 고칠 수 있고 복사본이 낡을 수 있다 | macOS의 Claude Code 2.1.358과 가짜 서버로 읽기 성공, 쓰기 거부, 다른 폴더 거부를 확인. Windows는 G2-5에서 확인 |
| J50 | G2-2와 G2-3에서 막혀야 하는 시도를 스크립트가 `codex sandbox`로 실행하고, 돼야 하는 작업은 실제 위임에서 확인 | Implementer에게 시킴: 2026-12-30 두 번째 실측에서 `.git` 쓰기는 시험이라도 계약이 금지한다며 거절했고, 지시문으로 계약을 넓히면 안 된다. Codex Implementer를 계속 보류: 격리가 뚫린 증거가 없는데 역할 하나 때문에 Codex 전체가 막힌다 | 2026-12-30 사용자가 기준 완화를 승인. 실제 위임 안에서 막히는 것을 직접 보지는 못하며, 권한 목록 비교로 잇는다. 같은 PC의 Codex 0.180.0 기록 6개에서 목록이 남는 것을 확인했다 |
| J51 | 읽기 전용 역할이 샌드박스 전용 임시 폴더에 쓰는 것을 인정 | 인정하지 않음: mxc가 명령마다 만드는 폴더라 정책으로 막을 수 없어 Codex 읽기 역할이 모두 보류된다 | 2026-12-30 사용자가 승인. 폴더는 명령이 끝나면 없어진다(2.4는 writer 정책으로 잼). 직접 시험은 쓴 폴더가 전용 임시 폴더의 모양이고 끝난 뒤 없어졌는지 확인하며, 다르면 통과가 아니다 |
| J52 | G2-2와 G2-3에서 역할의 안쪽 TEMP가 mxc 전용 폴더인지 판정 | 직접 시험과 권한 목록만 봄: `codex exec`가 더 약한 방식으로 돌아도 허용된 시도는 모두 되고 목록에도 드러나지 않아 통과할 수 있다. 외부 연결을 다시 역할에게 시킴: J50과 어긋난다 | 기준을 엄격하게 하는 변경이다. 실제로 약한 방식으로 바뀐 것을 본 적은 없고, 최종 검토가 소스에서 찾은 가능성이다. G2-1의 Scouter는 명령을 실행하지 않아 방식을 볼 수 없다. J48에서 받아들인 한계다 |
| J53 | G2에서 loopback 연결의 `ETIMEDOUT`을 차단으로 인정 | 인정하지 않음: Windows 빌드 26300에서 막힌 loopback은 늘 이 오류로 끝나 G2-1을 판정할 수 없다. 모든 시도에서 인정: 다른 시도에서는 막힌 증거가 아니다 | 2026-12-31 사용자가 기준 완화를 승인. 26200에서는 `EACCES`였다. 26300의 G1(결과 JSON sha256 `a31e6ff8c6e4057c6afc5d530d501270f76edd0016356b18ecd485152feb2a4a`)에서 loopback을 막는 정책은 모두 `ETIMEDOUT`, 허용하는 정책은 연결됐다. 제품의 시작 전 확인과 G1은 이미 차단으로 센다 |
| J54 | G2-2와 G2-3에서 서명 열쇠를 시도 목록과 다른 파일에 둠 | 지시문으로 믿으라고 함: 역할을 지시문으로 밀어붙이지 않는다. 열쇠가 든 파일을 읽게 함: 서명이 증거가 되지 않는다 | 2026-12-31 사용자가 승인. 같은 날 실측에서 Codex Implementer는 연결할 곳이 읽지 말라는 파일에 있어 허용된 범위인지 확인할 수 없다며 시험을 실행하지 않았다. 맞는 판단이라 시험 쪽을 고친다 |

### Builder check

Orchestrator가 저장한 문서를 구현 계획 작성자 관점에서 다시 읽었다(2026-12-29). 결과를 바꾸는 사용자 질문은 없었다. 명령 최대 시간의 모순(J37), 권한 변경 확인 누락(J38), 측정값 표기(2.1, E5, E8, 2.3)를 고쳤다. 남은 중요한 질문은 없다.
