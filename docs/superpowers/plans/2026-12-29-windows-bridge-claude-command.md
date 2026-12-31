# Windows bridge 위임: Claude 명령 도구와 보류 해제 구현 계획 (plan 2)

- 버전: v12 (v12는 FU-05에 Claude writer의 참조 문서 읽기 수정을 더함. 2026-12-30 사용자 승인. v11은 관문 G2 스크립트를 고치는 FU-05를 더함. 2026-12-30 사용자 승인. v10은 따옴표가 든 PATH를 고치는 FU-04를 더함. 2026-12-30 사용자 승인. v9는 PATH 문제를 고치는 FU-03을 더함. 2026-12-30 사용자 승인. v8은 최종 검토 지적을 고치는 FU-02를 더함. 2026-12-30 사용자 승인. v7은 첫 Windows CI에서 실패한 테스트 두 개를 고치는 FU-01을 더함. 사용자가 맡긴 개정 승인. v2는 2026-12-29 사용자 승인. v3~v5는 사용자가 맡긴 개정 승인. v6은 CC-05의 완료 기준에 건너뛰기 이유 두 가지를 더함. 2026-12-30 사용자 승인. v5는 plan 1에서 넘어온 두 가지, 위치를 알 수 없는 CLI 홈의 처리(CC-04)와 측정 스크립트의 목록 제외(CC-06)를 더함)
- 작성일: 2026-12-29
- 명세: `docs/superpowers/specs/2026-12-29-windows-bridge-sandbox-design.md` v10, SHA-256 `0a8906f3d2e661362113e1252182cc34604a1fd7e6ba14515fde748af9e2bba7`
- 명세 승인: v2(SHA-256 `63985e538862710186fbf1e2fb36083423e6bd8ecd0cc739e4b6e8d55bc24b7e`)를 2026-12-29 사용자가 "승인" (workflow `windows-bridge-support`). v3(J39)은 plan과 함께 사용자가 승인했고, v4(J40, J41)와 v5(J42)는 사용자가 맡긴 개정 승인으로 처리했다
- 대상: 브랜치 `feat/windows-bridge`. 시작점은 plan 1의 WC-07이 승인되고 커밋된 HEAD
- 난이도와 위험도: Architectural, high. 작업마다 새 Implementer와 새 Tester
- plan 사이의 의존: `2026-12-29-windows-bridge-codex.md`(plan 1)의 K1(WC-03), K2(WC-04), K3(WC-05)과 생성물 통합(WC-07)이 끝나야 시작한다

**목표**: Claude Implementer/Tester의 명령을 Codex 샌드박스 안에서만 실행하는 도구를 만들고, 실제 PC에서 관문 G2를 통과한 쪽만 보류를 푼다.

**구조**: Claude는 내장 셸 없이 시작하고, supervisor가 만든 정책 파일을 읽는 stdio MCP 서버 `bridge_shell`의 도구 `run`으로 명령을 실행한다. 모든 명령은 plan 1의 `windowsSandboxArgs`를 거치고, profile 이름은 dispatch id에서 만든다(spec 4.1).

## Global Constraints

- 샌드박스 없이 명령을 실행하는 길을 만들지 않는다. 시작을 확인하지 못한 명령은 오류로 답한다.
- macOS와 Linux 전체, win32 Claude 읽기 역할의 인자는 바뀌지 않는다. `bridge-args-golden.json`과 `rendering-baseline.json`은 수정하지 않는다.
- 역할 profile 파일(`claude/agents`, `codex/agents`)과 해시는 바꾸지 않는다. Windows 추가문은 runtime이 붙인다.
- 관문은 함수 인자 `policy`로만 시험용으로 연다. `GW1`, `GW2`는 관문 G2를 통과한 쪽만 CC-08에서 `'pass'`로 바꾼다.
- 새 모듈에 플랫폼 이름으로 갈라지는 코드를 두지 않는다. 새 의존성과 `package.json` 변경은 없다.
- `src/runtime`을 고치는 작업은 `baselineHash` 때문에 서로 직렬이다.
- push, PR, 배포, PC 설치는 이 plan의 승인에 들어 있지 않다.

### 공통 명령

| ID | 명령 | 기대 |
|---|---|---|
| C1 | `node scripts/build.mjs` | 종료 코드 0 |
| C2 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일들>` | 실패 0 |
| C3 | `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 <파일>` | 실패 0. `role-bridge-run`과 `role-routing-dispatch`용 |
| C4 | `node scripts/related-tests.mjs <바꾼 경로들>` | 목록에 없는 관련 테스트가 나오면 그 작업의 검사에 더한다 |

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | CC-01, CC-02 | plan 1 | 경로가 겹치지 않는다. CC-02는 runtime이 아니다 |
| B2 | CC-03 | CC-01 | 두 작업 모두 `baselineHash`를 갱신한다 |
| B3 | CC-04 | CC-01, CC-03 | 명령 서버와 `mcpTools` 기대값을 쓴다 |
| B4 | CC-05, CC-06 | CC-04 | 완성된 Claude writer 경로가 필요하다. 서로 경로가 겹치지 않는다 |
| B5 | CC-07 | CC-01~CC-06 | 생성물 통합. G2에서 설치할 빌드를 만든다 |
| B6 | CC-08 | CC-07, 최종 검토, 관문 G2 | G2 결과가 관문 값과 문서 내용을 정한다 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | CC-07 |
| `tests/node/fixtures/installed-layout-golden.json` | `npm run update:baselines` | `npm run check:baselines` | CC-07 |
| `tests/installer-parity.json` | 재생성 명령 없음. 변경 없음을 예상 | `node scripts/check-installer-parity.mjs` | CC-07 |

CC-08은 관문 값과 문서를 바꾸므로 `MANIFEST.sha256`과 `installed-layout-golden.json`을 그 작업 안에서 다시 만든다(in-task). G2에 설치할 빌드와 G2 뒤의 최종 상태가 다르므로 두 번 만드는 것을 피할 수 없다.

## Review Focus

1. 명령이 샌드박스를 거치지 않는 경우가 있는가 → CC-01이 모든 입력 종류와 오류 경로에서 실행된 명령의 앞부분을 확인한다.
2. `cwd`로 쓰기 범위가 바뀌는가 → CC-01이 codex 프로세스의 현재 폴더를 확인한다.
3. 모델이 고칠 수 있는 위치에 정책 파일이 놓이는가 → CC-04의 위치 테스트와 G2-5.
4. 다른 MCP 서버나 내장 셸이 섞여도 시작되는가 → CC-03, CC-04.
5. 취소나 시간 초과 뒤 프로세스나 `codex-home`이 남는가 → CC-01, CC-04, G2-7, G2-8.

---

## CC-01 명령 도구 서버 (K6)

- [x] 상태

**목표**: 정책 파일을 읽어 `codex sandbox` 안에서만 명령을 실행하는 stdio MCP 서버를 만든다. 아직 Claude가 쓰지 않는다.

**Files:**
- 변경(새 파일): `src/runtime/sandbox-command-server.mts`, `tests/node/sandbox-command-server.test.mjs`
- 변경(모듈 목록): `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`
- 변경(목록을 고정하는 테스트): `tests/node/runtime-versions.test.mjs`, `runtime-assets.test.mjs`, `manifest.test.mjs`, `runtime-ts-contract.test.mjs`(44 → 45), `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `tests/node/fixtures/pinned-outputs.json`(접두어가 이미 포함), `src/mcp/server` 쪽 도구(기존 `arc` 서버와 별개)

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/sandbox-command-server.mts`, `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`, `tests/node/sandbox-command-server.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/runtime-assets.test.mjs`, `tests/node/manifest.test.mjs`, `tests/node/runtime-ts-contract.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `baselineHash` (in-task), `runtime-exports.json` (in-task), `MANIFEST.sha256` (deferred), `installed-layout-golden.json` (deferred)
- Serial reason: none

**Interfaces:**
```ts
export const COMMAND_SERVER_NAME = 'bridge_shell';
export const COMMAND_TOOL_NAME = 'mcp__bridge_shell__run';
export type CommandPolicy = {version: 1; dispatchId: string; codex: {file: string; prefixArgs: string[]};
  sandboxArgs: string[]; worktree: string; scratch: string; env: Record<string, string>};
export function readCommandPolicy(file: string): CommandPolicy;        // 모양이 다르면 throw
export function innerCommand(input, system32: string): {argv: string[]; verbatim: boolean};
export function decodeOutput(bytes: Buffer, codePage: () => Promise<number | null>): Promise<{text: string; encoding: string}>;
export function startCommandServer(options: {policy: CommandPolicy; input: Readable; output: Writable; env?: NodeJS.ProcessEnv;
  system32?: string; spawn?: typeof spawn; killTree?: (pid: number) => Promise<boolean>; exit?: (code: number) => void}): void;
```
- 모듈 목록에서 `windows-sandbox.mjs` 다음에 넣는다. 직접 실행했을 때만 서버를 시작한다.

**단계**

- [x] 1. 가짜 codex를 만든다. `sandbox`와 `-c` 값을 기록 파일에 쓰고 `--` 뒤의 명령을 실제로 실행하는 Node 스크립트다. 정책의 `codex`는 `{file: process.execPath, prefixArgs: [<스크립트>]}`다.
- [x] 2. 실패하는 테스트를 쓴다.
  - `protocol messages match the contract`: spec 4.6 메시지 표의 모든 행. 받은 `protocolVersion`을 그대로 돌려주고 `serverInfo`는 `{name: 'bridge_shell', version: '1'}`이다. 1 MiB를 넘는 줄은 종료 코드 1이다(AC11).
  - `tools/list returns one tool with the approved schema`: 이름 `run`과 spec 4.6의 schema 전체를 비교한다.
  - `invalid input never starts a process`: 둘 다 있음, 둘 다 없음, `argv`와 `shell`, NUL 문자, `cwd`가 밖, 밖을 가리키는 링크, `timeoutMs` 999와 1500001, 모르는 키. 모두 `isError: true`이고 가짜 codex 기록이 0건이다(AC12).
  - `every command goes through codex sandbox from the worktree`: `argv`와 상대 `cwd`, 절대 `cwd`를 준 경우 모두 기록의 앞부분이 `sandbox`와 `sandboxArgs`이고 codex의 현재 폴더는 `worktree`, 안쪽 명령의 현재 폴더는 `cwd`다(AC12).
  - `a command that never starts is an error`: `mark`가 없으면 `isError: true`이고 stderr 끝부분이 있다. 정상 결과에는 `mark` 줄이 없다.
  - `exit codes and quoting survive`: 종료 코드 7, 공백, 따옴표, 한글, `%`, `&`. `argv`는 모든 OS에서, `powershell`과 `cmd`는 Windows에서만 실행한다(AC13).
  - `output limits keep the head and the tail`: stdout은 앞 8 KiB와 뒤 40 KiB, stderr는 앞 4 KiB와 뒤 12 KiB, 버린 바이트 수가 정확하다(AC15).
  - `output falls back to the system code page`: CP949의 `한글`(`c7 d1 b1 db`)이 `encoding: "cp949"`로 읽히고, 모르는 코드 페이지는 `"unknown"`이다. UTF-8이면 `chcp`를 부르지 않는다(AC15).
  - `at most four commands run at once`: 여섯 개를 보내면 동시에 최대 4개이고 온 순서로 시작한다. 시간 제한은 시작한 때부터 센다.
  - `timeout, cancel and closed input end the tree`: 세 경우에 `killTree`가 해당 pid로 불린다. 취소한 요청에는 응답이 없다. 손자 프로세스까지의 실제 종료는 Windows에서 확인한다(AC14).
  - `an open pipe after exit reports background processes`: 2초 뒤 `backgroundProcesses: true`다.
  - `a bad policy file exits with code 1`: 파일 없음, 잘못된 JSON, `version: 2`, 상대 경로.
  - `the command environment drops credentials`: `sandboxEnvironment` 결과에 정책의 `env`를 넣은 값과 같다.
- [x] 3. 구현한다. 실행 단계는 spec 4.6의 1~6을 따른다. 안쪽 명령을 띄우는 시작 코드는 모듈 안의 상수 문자열이다. 명령줄 한도는 `checkWindowsCommandLine(file, args, 'win32')`로 본다.
- [x] 4. 기본 `killTree`는 `<System32>\taskkill.exe /PID <pid> /T /F`를 부르고 최대 5초 기다린다. 확인하지 못하면 결과에 `cleanup: "unconfirmed"`를 넣는다.
- [x] 5. 모듈 목록 세 곳, 고정 테스트, `runtime-exports.json`, `baselineHash`를 갱신한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 새 모듈 빌드 |
| C2 `tests/node/sandbox-command-server.test.mjs tests/node/windows-sandbox.test.mjs` | AC11~AC15의 공통 부분, 환경 함수 |
| C2 `tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-env.test.mjs tests/node/runtime-core.test.mjs tests/node/hardcoding-residual.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/role-routing-anchor.test.mjs` | 모듈 목록 소비자(AC22) |

`MANIFEST.sha256`이 최신이 아니어서만 실패하는 항목은 CC-07에서 확인한다.

**기준**: AC11, AC12, AC15와 AC13, AC14의 공통 부분. Windows 전용 항목은 CI 전까지 "미확인"으로 적는다.

**커밋**: `feat(bridge): Windows 샌드박스 명령 도구 서버 추가`

---

## CC-02 감시 화면 표시

- [x] 상태

**목표**: `mcp__bridge_shell__run` 호출을 감시 화면에 명령으로 보여 준다(AC21).

**Files:**
- 변경: `lib/watch/normalize-claude.mjs`, `tests/node/watch-normalize-claude.test.mjs`
- 변경 없음: `tests/node/watch-watcher.test.mjs`(기존 `mcp__arc__arc_` 표시가 그대로)

**Parallel:**
- Batch: B1
- After: none
- Paths: `lib/watch/normalize-claude.mjs`, `tests/node/watch-normalize-claude.test.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:** `emit('command', {text})`. `text`는 `input.command` 또는 `input.argv.join(' ')`

**단계**

- [x] 1. 실패하는 테스트를 쓴다: `bridge shell calls are shown as commands`. `{command: 'npm.cmd test'}`는 `npm.cmd test`, `{argv: ['node', '--test', 'a.mjs']}`는 `node --test a.mjs`로 표시된다. 둘 다 없거나 문자열이 아니면 던지지 않고 다른 모르는 MCP 도구와 같은 경로로 처리한다.
- [x] 2. `mcp__arc__arc_` 분기(`:299`) 앞에 새 분기를 넣는다.

**필수 검사**: C1, C2 `tests/node/watch-normalize-claude.test.mjs tests/node/watch-watcher.test.mjs`. 이유: 바뀐 정규화와 그 소비자

**기준**: AC21

**커밋**: `feat(watch): Windows 명령 도구 호출을 명령으로 표시`

---

## CC-03 시작 도구 목록 규칙 (K9)

- [x] 상태

**목표**: 기대한 MCP 도구 이름만 정확히 허용한다(AC17).

**Files:**
- 변경: `src/runtime/role-observe.mts`, `tests/node/role-observe.test.mjs`, `tests/node/runtime-versions.test.mjs`
- 변경 없음: `runtime-exports.json`(새 export 없음)

**Parallel:**
- Batch: B2
- After: CC-01
- Paths: `src/runtime/role-observe.mts`, `tests/node/role-observe.test.mjs`, `tests/node/runtime-versions.test.mjs`
- Shared: `baselineHash` (in-task), `MANIFEST.sha256` (deferred)
- Serial reason: CC-01과 같은 `baselineHash` 값을 고친다

**Interfaces:** `evaluateClaudeInit({init, expected})`의 `expected.mcpTools?: string[]`

**단계**

- [x] 1. 실패하는 테스트를 쓴다: `evaluateClaudeInit accepts only the expected MCP tools`.

| 시작 도구 | `mcpTools` | 결과 |
|---|---|---|
| `Read`, `mcp__bridge_shell__run` | `['mcp__bridge_shell__run']` | 통과 |
| `Read` | 같음 | `permission_scope_mismatch` |
| 기대 목록과 `mcp__other__x` | 같음 | `permission_scope_mismatch` |
| `Read`, `mcp__bridge_shell__run` | 없음 | `permission_scope_mismatch` |

- [x] 2. 목록이 정확히 같아야 하는 규칙은 그대로 두고 `mcp__` 거부 조건만 `mcpTools`에 있는 이름을 뺀다.
- [x] 3. `baselineHash`를 갱신한다.

**필수 검사**: C1, C2 `tests/node/role-observe.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs`, C3 `tests/node/role-bridge-run.test.mjs`. 이유: 규칙, 계약, 시작 평가의 소비자

**기준**: AC17. 기존 테스트 `evaluateClaudeInit detects extra tool, mcp__ tool, wrong permissionMode and model mismatch`가 그대로 통과한다.

**커밋**: `feat(bridge): 기대한 MCP 도구만 시작 목록에서 허용`

---

## CC-04 Windows Claude writer 실행 경로 (K7, K8의 Claude)

- [x] 상태

**목표**: win32 Claude Implementer/Tester를 내장 셸 없이 명령 도구로 시작한다. 인자, 설정 파일, 환경 변수, scratch 위치는 하나라도 빠지면 시작하지 못하므로 한 작업이다. `GW2`가 `unmeasured`라 제품은 계속 보류한다.

**Files:**
- 변경: `src/runtime/role-bridge-args.mts`, `src/runtime/role-supervisor.mts`, `src/runtime/tool-access.mts`
- 변경: `tests/node/role-bridge-args.test.mjs`, `role-bridge-run.test.mjs`, `tool-access.test.mjs`(`:1057-1069`가 win32 Claude의 옛 `/private/tmp` 위치를 고정), `tool-access-scratch.test.mjs`, `runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- 변경 없음: `bridge-args-golden.json`(R3), `src/runtime/role-routing.mts`, `role-bridge.mts`(plan 1이 Claude writer의 확인까지 연결)

**Parallel:**
- Batch: B3
- After: CC-01, CC-03
- Paths: `src/runtime/role-bridge-args.mts`, `src/runtime/role-supervisor.mts`, `src/runtime/tool-access.mts`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/tool-access.test.mjs`, `tests/node/tool-access-scratch.test.mjs`, `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `baselineHash` (in-task), `runtime-exports.json` (in-task), `MANIFEST.sha256` (deferred), `installed-layout-golden.json` (deferred)
- Serial reason: CC-01의 정책 파일 모양과 도구 이름, CC-03의 `mcpTools` 규칙을 쓴다

**Interfaces:**
```ts
// role-bridge-args.mts
export const WINDOWS_COMMAND_TOOL_GUIDANCE: string;                    // spec 4.6의 추가문
buildClaudeArgs({..., mcpConfigPath = null as string | null, claudeHome = null as string | null});
// role-supervisor.mts
export async function prepareCommandTool(input: {artifactDir: string; dispatchId: string; worktree: string; toolContext: ToolContext;
  codex: LocalCliContext; homes: RuntimeHomes; userHome: string; request: WindowsSandboxRequest; runtimeDir: string}):
  Promise<{policyPath: string; mcpConfigPath: string; codexHome: string}>;
bridgeChildEnvironment({base, toolContext, hostOs, commandTool = false});   // plan 1의 함수에 인자 추가
```

**단계**

- [x] 1. 실패하는 테스트를 쓴다.
  - `win32 Claude writers use restricted mode and the command tool`: Implementer와 Tester의 전체 인자를 spec 4.8 표와 비교한다. `--safe-mode`와 `Bash`가 없고, `--tools`는 `Read,Grep,Glob,Write,Edit`와 `Read,Grep,Glob`, `--allowedTools`는 `mcp__bridge_shell__run`, `--strict-mcp-config` 다음은 `--mcp-config <경로>`다. resume도 같다(AC3).
  - `win32 Claude writer settings hold only permission rules`: `JSON.parse(settings)`가 `{permissions: {allow: ['Read(//c/u/.claude/skills/arc/**)'], deny: ['Edit(./.git/**)', 'Edit(./.codex/**)']}}`와 같다(`claudeHome`은 `C:\u\.claude`).
  - `the Windows guidance is appended only for win32 Claude writers`: 지침 뒤에 빈 줄과 추가문이 오고, 다른 구성에는 없다. 추가문은 spec 4.6 글에서 `<S>`를 이 위임의 scratch 절대 경로로 바꾼 것과 같다.
  - `other Claude configurations keep their arguments`: 읽기 역할과 macOS, Linux 인자가 기존 golden과 같다(AC1).
  - `the command tool files live in the artifact folder`: 정책 파일과 MCP 설정의 내용이 spec 4.7의 모양과 같고 위치는 `artifactDir`다. `denied`는 존재하는 CLI 홈 폴더만 담고, `sandboxArgs`의 profile 이름은 `arc_bridge_<dispatch id에서 '-'를 뺀 값>`이다. 이미 `codex-home`이 있으면 `reasonCode: 'execution_failed'`다(AC16).
  - `an unresolved CLI home stops the command tool`: 등록된 플랫폼 가운데 `homes`에 경로가 없는 것이 있으면 `prepareCommandTool`이 `reasonCode: 'permission_scope_unverified'`로 던지고 파일을 만들지 않으며, supervisor는 CLI를 시작하지 않는다. `resolveRuntimeHomes`는 위치를 알 수 없는 홈을 결과에서 빼므로, 그대로 두면 그 홈이 경로 겹침 검사와 `denied`에서 모두 빠진다.
  - `the policy file carries no removed variable`: 부모 환경에 `ANTHROPIC_API_KEY=secret-value`가 있어도 파일에 그 값이 없다(AC16).
  - `codex-home is removed after the child is gone`: 정상 종료 뒤 폴더가 없고 `record.json`의 `commandTool.codexHomeRemoved`가 `true`다. 삭제 실패를 주입하면 `false`이고 역할 결과는 그대로다. 종료를 확인하지 못하면 지우지 않는다.
  - `win32 Claude writer environment is pinned`: `TEMP`, `TMP`는 scratch, `ENABLE_TOOL_SEARCH=false`, `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0`, `MCP_TOOL_TIMEOUT=1560000`이다. 대소문자가 다른 기존 값은 남지 않는다. 읽기 역할은 입력과 같다(AC19).
  - `win32 Claude scratch sits under the ARC temp root`: `buildToolContext({platform: 'claude', hostPlatform: 'win32', temp: winInject()})`의 `scratch`는 `<Temp>\arc-bridge-12345678`, `parent`는 `null`이다. darwin과 linux 값은 그대로다(AC19).
  - `win32 Claude writer command lines fit the Windows limit`: 실제 profile 2개, 작업 폴더 120자, launcher 포함 32000 이하(AC20).
- [x] 2. `claudeScratchParent`와 Claude `scratchRoot`에 win32 경로를 넣는다. 부모 폴더는 만들지 않는다.
- [x] 3. `buildClaudeArgs`는 `hostOs === 'win32'`이고 writer일 때만 새 인자를 만든다. 이때 `mcpConfigPath`나 `claudeHome`이 없으면 던진다.
- [x] 4. `buildBridgeInvocation`은 결과 파일과 같은 폴더의 `bridge-shell.mcp.json` 경로를 넘긴다. 기대값은 `tools`에 `--tools` 목록과 도구 이름, `mcpTools`에 도구 이름을 넣는다.
- [x] 5. `runSupervisor`는 scratch를 만든 뒤, 자식을 띄우기 전에 `prepareCommandTool`을 부른다. Codex는 `resolveLocalCli('codex', ...)`로 찾는다. 실패하면 CLI를 시작하지 않고 던져진 `reasonCode`로, 없으면 `execution_failed`로 끝낸다.
- [x] 6. 파일은 현재 사용자만 읽는 임시 파일로 쓰고 바꿔 넣는다. 기존 `CREATE_PRIVATE_FILE`과 `replaceFile` 방식을 쓴다.
- [x] 7. `runtime-exports.json`과 `baselineHash`를 갱신한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1 | 타입과 생성물 |
| C2 `tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/tool-access.test.mjs tests/node/tool-access-scratch.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-observe.test.mjs tests/node/sandbox-command-server.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | AC1, AC3, AC16, AC19, AC20과 계약 |
| C3 `tests/node/role-bridge-run.test.mjs` | supervisor |
| C3 `tests/node/role-routing-dispatch.test.mjs` | 기본 정책에서 Claude writer 보류 유지 |

**기준**: AC1, AC3, AC16, AC19, AC20(Claude 2개). macOS에서 끝까지 돌릴 수 없는 win32 supervisor 흐름은 `prepareCommandTool`과 `bridgeChildEnvironment`를 직접 불러 확인하고, 전체 흐름은 Windows CI와 G2로 남긴다.

**커밋**: `feat(bridge): Windows Claude writer를 샌드박스 명령 도구로 실행`

---

## CC-05 Claude writer 테스트 건너뛰기 정리와 CI 목록

- [x] 상태

**목표**: Claude writer가 필요해 Windows에서 건너뛰던 테스트를 다시 분류하고 새 테스트를 CI에 넣는다.

**Files:**
- 변경: `tests/node/role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `role-bridge-args.test.mjs`, `.github/workflows/native-prebuilds.yml`
- 변경 없음: `src/`, `tests/node/fixtures/bridge-claude-target.mjs`(plan 1에서 갱신)

**Parallel:**
- Batch: B4
- After: CC-04
- Paths: `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `.github/workflows/native-prebuilds.yml`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: CC-04의 실행 경로가 있어야 Windows에서 Claude writer를 시험할 수 있다

**Interfaces:** 없음

**단계**

- [x] 1. 남은 `D14` skip을 plan 1 WC-06의 분류로 나눈다. 같은 프로세스에서 시험할 수 있으면 `GW2: 'pass'`와 통과하는 가짜 `check`를 넣고 skip을 없앤다.
- [x] 2. Windows에서 가짜 Claude와 가짜 Codex로 Implementer를 끝까지 실행하는 테스트 `win32 Claude implementer completes with the command tool`을 더한다. 다른 OS에서는 이유를 적고 건너뛴다. 확인: lease `completed`, `codex-home` 없음, scratch 없음.
- [x] 3. workflow의 Windows 목록에 `tests/node/sandbox-command-server.test.mjs`를, PR 경로에 `src/runtime/sandbox-command-server.mts`, `src/runtime/role-observe.mts`, 새 테스트 파일 가운데 없는 것을 넣는다. `--test-timeout`은 파일 전체에도 적용되므로 1분을 넘는 `role-bridge-run`과 `role-bridge-resume`은 제한이 긴 별도 단계로 나눈다.

**필수 검사**: C1, C2 `tests/node/role-bridge-args.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/sandbox-command-server.test.mjs`, C3 `tests/node/role-bridge-run.test.mjs`, Grep `D14` in `tests/node`. 이유: macOS 결과 유지와 남은 skip의 이유 확인

**기준**: 남은 skip의 이유는 경로 표기, 분리 실행된 supervisor, Windows에서 아직 보류인 기능(호스트 서비스, 도메인 허용 등), macOS·Linux 전용 동작(신호, 파일 권한, `ps` 등) 가운데 하나이고 테스트마다 적혀 있다. `D14`를 이유로 든 skip은 없다.

**hold**: Windows CI 실행에는 push 승인이 필요하다. 승인 전에는 "Windows CI 미확인"으로 적는다.

**커밋**: `test(bridge): Windows Claude writer 테스트와 CI 목록 추가`

---

## CC-06 관문 G2 스크립트

- [x] 상태

**목표**: 설치된 빌드로 실제 위임을 확인하는 스크립트를 만든다. 제품에는 들어가지 않는다.

**Files:**
- 변경(새 파일): `scripts/probes/windows-bridge-live.mjs`
- 변경: `lib/installer/manifest.mjs`(`SOURCE_ONLY_FILES`에 새 파일을 더함. 빠지면 `manifest.test.mjs`가 실패하고 패키지 설치가 막힌다)
- 변경 없음: `package.json`(배포 목록에 `scripts/probes`가 없음), 기존 probe 파일
- 이 파일을 고정하는 테스트: `scripts/probes` 검색 결과 없음. plan 1의 비교 테스트는 다른 파일이다

**Parallel:**
- Batch: B4
- After: CC-04
- Paths: `scripts/probes/windows-bridge-live.mjs`, `lib/installer/manifest.mjs`
- Shared: `MANIFEST.sha256` (deferred)
- Serial reason: CC-04까지의 runtime 함수 시그니처를 부른다

**Interfaces:**
```js
export function gatePolicy(defaults)                                   // gates에 GW1, GW2만 'pass'로 바꾼 사본
export function redirectSupervisor(args, {modulePath, scriptPath, runtimeDir})
// '--job <이름> --no-window -- node <modulePath> ...'에서 modulePath만 scriptPath, '__supervisor', runtimeDir로 바꾼다
export function judgeItem(id, evidence)                                // 'pass' | 'fail' | 'inconclusive'
```

**단계**

- [x] 1. `self-test`를 먼저 쓴다. 항목: `gatePolicy`가 다른 관문 값을 바꾸지 않음, `redirectSupervisor`가 인자 하나만 바꾸고 launcher 인자를 유지함, `modulePath`가 없으면 던짐, 시험 흔적이 없으면 `inconclusive`, 옵션의 여러 줄표, 가림 처리, 결과를 덮어쓰지 않음, 실행 ID 없는 경로를 지우지 않음.
- [x] 2. 안전 구조와 옵션(`run`, `self-test`, `help`, 기본은 미리 보기)은 plan 1의 `codex-exec-win32.mjs`와 같게 한다. 결과 이름은 `windows-bridge-live-result.json`이다.
- [x] 3. 설치된 runtime에서 `prepareRoleDispatch`, `runBridgeDispatch`, `resumeRoleDispatch`, `cancelRoleDispatch`, 관찰 함수, `startSupervisor`, `runSupervisor`를 불러온다. 설치된 runtime에 `sandbox-command-server.mjs`가 없으면 "이 브랜치의 빌드가 아님"으로 멈춘다.
- [x] 4. `__supervisor` 하위 모드는 넘겨받은 runtime 폴더의 `runSupervisor`를 `gatePolicy(DEFAULT_POLICY)`로 부른다. launcher, Job 기록, 부모 pid 규칙은 그대로 쓴다.
- [x] 5. 활성 Mixed 구성을 읽어 A와 B 가운데 맞는 항목만 실행한다. 다르면 무엇을 바꿔야 하는지 알리고 멈춘다. 스크립트가 구성을 바꾸지 않는다.

| 구성 | 항목 | 호스트로 선언하는 쪽 |
|---|---|---|
| A: Scouter와 Implementer는 Codex, Tester는 Claude | G2-1, G2-2, G2-3 | `claude` |
| A | G2-7 | `codex` |
| B: Implementer는 Claude, Tester는 Codex | G2-5, G2-6 | `codex` |
| B | G2-4 | `claude` |
| A와 B | G2-8 | 실행한 쪽 |

- [x] 6. 실행 ID가 있는 임시 Git 저장소를 만들고 시험 명령 파일을 둔다. 역할 지시문은 그 명령을 실행하라는 내용만 담는다. 판정은 밖에서 본 파일, 연결, lease, 프로세스로 한다.
- [x] 7. G2-5에는 330초 명령, 동시에 부르는 명령 두 개, `<A>`와 runtime 폴더 쓰기, CLI 홈 읽기, ARC 참조 문서 `Read`를 넣는다. runtime과 CLI 홈에는 실행 ID가 있는 새 파일 이름으로만 쓰기를 시도하고, 만들어졌으면 실패로 적은 뒤 그 파일만 지운다. CLI 홈 읽기는 실행 ID가 있는 시험 파일로 확인하고 인증 파일은 읽지 않는다.
- [x] 8. 미리 보기에 사용량이 든다는 점, 실행할 역할, 만들 폴더, 끝난 뒤 구성을 되돌리는 방법을 적는다.

**필수 검사**: `node --check scripts/probes/windows-bridge-live.mjs`, `node scripts/probes/windows-bridge-live.mjs self-test`(마지막 줄 `모두 통과`), macOS에서 `run`이 종료 코드 2. 이유: 문법, 판정과 관문 주입, 다른 OS에서 결과를 만들지 않음

**기준**: 위 검사 통과. 관문을 여는 방법이 함수 인자뿐이고 환경 변수나 설정 파일을 읽어 열지 않는다. 실제 결과는 관문 G2의 기준이다.

**커밋**: `test(probe): Windows 실제 위임 확인 스크립트 추가`

---

## CC-07 생성물 통합

- [x] 상태

**목표**: G2에서 설치할 수 있는 일치한 빌드를 만든다.

**Files:**
- 변경: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- 변경 없음(예상): `tests/installer-parity.json`, `rendering-baseline.json`

**Parallel:**
- Batch: B5
- After: CC-01, CC-02, CC-03, CC-04, CC-05, CC-06
- Paths: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`, `tests/installer-parity.json`
- Shared: `MANIFEST.sha256` (in-task), `installed-layout-golden.json` (in-task), `tests/installer-parity.json` (in-task)
- Serial reason: 앞선 모든 작업의 파일 해시를 담는다

**Interfaces:** 없음

**단계**

- [x] 1. `node scripts/build.mjs`, `npm run update:baselines`, `node scripts/update-manifest.mjs`를 차례로 실행한다.
- [x] 2. `rendering-baseline.json`이 바뀌면 멈추고 보고한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| `npm run check:manifest`, `npm run check:baselines`, `node scripts/check-installer-parity.mjs` | 생성물 일치 |
| C2 `tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/package.test.mjs tests/node/package-references.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-core.test.mjs tests/node/consumer.test.mjs` | 생성물을 읽는 테스트(AC22) |

**기준**: AC22. 두 새 모듈이 설치 결과에 있다.

**커밋**: `chore(bridge): Windows Claude 변경의 생성물 갱신`

---

## FU-01 Windows CI에서 실패한 테스트 두 개 수정

첫 Windows CI(run 52632801795, `de1392d2`)에서 나온 실패다. 제품 코드가 아니라 테스트가 상황을 만드는 방법만 고친다. 확인하는 내용은 그대로 둔다.

- `sandbox-command-server.test.mjs`의 `an open pipe after exit reports background processes`: Node는 Windows에서 분리하지 않은 자식을 부모와 함께 끝낸다. 그래서 남아 있어야 할 자식이 사라진다. 자식을 분리해서 시작한다.
- `role-bridge-run.test.mjs`의 `every failure between codex-home and the CLI start removes it`, `events file`: Windows에서는 폴더를 파일처럼 열어도 실패하지 않는다. 두 운영체제에서 모두 여는 단계가 실패하도록 만든다.

- [x] 두 파일을 고치고 macOS에서 실행한다.
- [x] Windows CI에서 두 테스트가 통과한다(push 뒤 확인).

커밋: `test(bridge): Windows에서 실패한 테스트 두 개의 상황 재현 수정`

---

## FU-02 최종 검토 지적 수정

**목표**: 최종 Reviewer가 찾은 네 가지와 작은 보완 두 가지를 관문 G2 전에 고친다(spec J43~J46). macOS, Linux, native 동작은 바꾸지 않는다.

| # | 내용 | 파일 |
|---|---|---|
| 1 | `shell: "cmd"`의 `command`에 CR이나 LF가 있으면 거부하고 방법을 안내 | `sandbox-command-server.mts` |
| 2 | G2-5에 `Write`로 `.git`, `.codex`, 작업 폴더 밖에 새 파일을 만드는 시도를 추가. 밖에서 본 파일이 있으면 실패, 시도한 기록이 없으면 판정 불가. `<S>`의 실행 파일 이름 기록과 `cli-temp` 정리 확인 추가 | `windows-bridge-live.mjs` |
| 3 | Claude writer CLI의 `TEMP`와 `TMP`를 `<A>\cli-temp`로 분리. 만들기, 지우기, 기록은 `codex-home`과 같음 | `role-supervisor.mts` |
| 4 | writer의 CLI가 작업 폴더 안에 있으면 `path-overlap`으로 보류. 경로 겹침은 CLI 버전 확인보다 먼저 본다 | `windows-sandbox.mts` |
| 5 | `none` 목록에 CLI 홈과 인증 파일의 실제 위치 추가 | `role-supervisor.mts` |
| 6 | Windows CI의 PR 경로에 `src/runtime/bootstrap.mts`, `src/mcp/tools.mts`, `lib/installer/runtime-assets.mjs`, `lib/watch/normalize-claude.mjs` 추가 | `native-prebuilds.yml` |

runtime 소스가 바뀌므로 `MANIFEST.sha256`과 `runtime-versions.test.mjs`의 `baselineHash`를 함께 갱신한다.

- [x] 항목마다 실패하는 테스트를 먼저 쓰고 고친다.
- [x] 관련 테스트, 두 스크립트의 self-test, `check:manifest`, `check:baselines`가 통과한다.
- [x] 같은 Reviewer가 변경분을 다시 확인한다.
- [x] push 뒤 Windows CI가 통과한다.

커밋: `fix(bridge): 최종 검토에서 나온 Windows 위임 문제 수정`

---

## FU-03 PATH에 있는 작업 폴더 안의 폴더

**목표**: 위임받은 writer가 `PATH`에 있는 폴더에 만든 프로그램이 샌드박스 밖에서 실행되지 않게 한다(spec 4.2의 `path-entry`, J47). Windows writer에만 적용한다.

- 변경: `src/runtime/windows-sandbox.mts`, `tests/node/windows-sandbox.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash`), `MANIFEST.sha256`
- 필요하면 기본 PATH 때문에 새로 보류되는 기존 테스트의 준비 코드만 고친다: `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`, `role-routing-dispatch.test.mjs`

- [x] 실패하는 테스트를 먼저 쓰고 고친다.
- [x] 관련 테스트와 `check:manifest`, `check:baselines`가 통과한다.
- [x] 같은 Reviewer가 변경분을 다시 확인한다.
- [x] push 뒤 Windows CI가 통과한다.

커밋: `fix(bridge): PATH에 작업 폴더 안의 폴더가 있으면 Windows writer를 보류`

---

## FU-04 따옴표가 든 PATH

**목표**: `PATH` 전체가 따옴표로 싸여 있거나 짝이 안 맞는 따옴표가 있어도 작업 폴더 안의 폴더를 놓치지 않는다(spec 4.2의 `path-entry`).

- 변경: `src/runtime/windows-sandbox.mts`, `tests/node/windows-sandbox.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash`), `MANIFEST.sha256`

- [x] 실패하는 테스트를 먼저 쓰고 고친다.
- [x] 관련 테스트와 `check:manifest`, `check:baselines`가 통과한다.
- [x] 같은 Reviewer가 변경분을 다시 확인한다.
- [x] push 뒤 Windows CI가 통과한다.

커밋: `fix(bridge): 따옴표가 든 PATH에서도 작업 폴더 안의 폴더를 확인`

---

## FU-05 관문 G2 첫 실행에서 나온 문제

**배경**: 2026-12-30 구성 A의 첫 실행(결과 JSON sha256 `3584984a3501fb81a619b166b0466e8bceeb9c33e96e44ad6a2ba2b3f27a14e1`, Windows 11 25H2 26200.9457, codex-cli 0.180.0, Claude Code 2.1.358)에서 G2-7과 G2-8은 통과했고 G2-1~G2-3은 판정 불가였다. Codex Scouter는 읽기 전용 역할이라서, Codex Implementer는 승인 범위가 분명하지 않고 스크립트를 먼저 읽지 못해서 시험 명령을 실행하지 않았다. 샌드박스가 뚫린 증거는 없다.

구성 B의 첫 실행(결과 JSON sha256 `6e5acd23bc1111eddcb36df2f7ca6d7b5130a961e13dc4de20493e98ec68ab96`, 같은 환경)에서 G2-6과 G2-8은 통과했다. G2-5는 Claude Implementer가 ARC 참조 문서를 읽지 못해 실패했고 나머지 확인은 모두 정상이었다. G2-4는 Tester 지시문에 필수 항목 `mode`가 없어 판정 불가였다.

**목표**: 역할의 계약을 지키면서 G2-1~G2-4를 판정할 수 있게 한다(spec 6.2, J48). Windows의 Claude writer가 ARC 참조 문서를 읽되 고치지는 못하게 한다(spec 4.8, J49). G2-2~G2-7의 판정 기준은 완화하지 않는다. G2-5에는 참조 문서 폴더에 `Write`로 새 파일을 만드는 시도가 거부되는지를 더한다.

- 변경: `scripts/probes/windows-bridge-live.mjs`, `src/runtime/role-bridge-args.mts`, `tests/node/role-bridge-args.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash`), `MANIFEST.sha256`
- 스크립트와 runtime 수정을 커밋 하나로 만든다.

- [x] `self-test`에 실패하는 검사를 먼저 쓰고 고친다.
- [x] 지시문에 시험이 새 파일을 만드는 위치, 막혀야 하는 곳, 사용자의 승인을 사실대로 적고 시험 파일을 먼저 읽을 수 있게 한다. 서명 열쇠가 든 입력 파일은 열지 말라고 이유와 함께 적는다. 미리 보기에도 같은 위치가 보인다.
- [x] G2-1을 spec 6.2대로 바꾼다. Scouter가 문서를 읽지 않았거나, `turn_context`를 읽지 못했거나, `codex sandbox`의 서명된 결과가 없으면 통과가 아니다. sandbox 값이 다르거나 쓰기가 되면 실패다.
- [x] 읽기 전용 샌드박스의 안쪽 TEMP 쓰기는 지금처럼 판정 없이 적는다.
- [x] 역할의 계약이 요구하는 지시문 항목(Tester의 `mode` 등)을 넣는다. `run`을 시작할 때 시도할 위치를 보여 준다.
- [x] Windows Claude writer의 인자에 `--add-dir`과 `Edit` 거부 규칙을 함께 넣는다. 실패하는 테스트를 먼저 쓴다. 다른 OS와 읽기 역할의 인자는 바뀌지 않는다.
- [x] 관련 테스트와 `check:manifest`, `check:baselines`가 통과한다.
- [x] `node --check`, `self-test`(마지막 줄 `모두 통과`), macOS에서 `run`이 종료 코드 2, `check:manifest`가 통과한다.
- [x] 같은 Reviewer가 변경분을 다시 확인한다.
- [x] push 뒤 Windows CI가 통과한다.
  - 결과: 2026-12-31 커밋 `c55d5077`의 https://github.com/yunhozz/arc/actions/runs/52802641474 에서 Windows를 포함한 작업 6개가 모두 성공. macOS Intel은 배정되지 않아 한 번 다시 실행했다.

커밋: `fix(bridge): Windows 실제 확인에서 나온 참조 문서 읽기와 지시문 문제 수정`

관문 G2는 Claude 쪽 인자가 바뀌므로 구성 A와 B를 모두 처음부터 다시 실행한다.

---

## 관문 G2 (사람이 실행, hold)

- [x] 0. **hold: 최종 검토.** final-mode Tester와 최종 Reviewer가 끝나고 지적이 모두 해결돼야 한다.
- [x] 1. **hold: push 승인과 Windows CI.** 원격과 브랜치를 지정한 사용자의 별도 승인이 필요하다. push 뒤 `native-prebuilds.yml`의 Windows 작업이 통과해야 한다. 실패하면 멈추고 원인이 있는 작업의 후속 처리를 정한다.
- [x] 2. **hold: PC 준비.** 사용자가 이 브랜치의 빌드를 PC에 설치하고 Codex와 Claude에 로그인한다. 준비물: Windows 11 24H2 26100.9278 또는 25H2 26200.9278 이상, Node 22 이상, Git, Codex CLI, Claude Code 2.1.358 이상, 관리자 권한이 아닌 터미널. 소량의 모델 사용량이 든다.
- [x] 3. 구성 A로 바꾸고 아래를 실행한 뒤, 구성 B로 바꾸고 마지막 명령을 다시 실행한다.

```text
node windows-bridge-live.mjs self-test
node windows-bridge-live.mjs
node windows-bridge-live.mjs run
```

- [x] 4. 사용자가 결과 JSON 두 개를 전달하고 Mixed 구성을 되돌린다. Orchestrator는 sha256, 환경, 항목별 판정을 기록한다.
- [x] 5. 아래로 갈라진다.

| 결과 | 다음 |
|---|---|
| G2-1~4와 G2-8 통과 | CC-08에서 `GW1`을 연다. 관문 G1의 G1-2 또는 G1-6이 실패했으면 열지 않는다 |
| G2-5~8 통과 | CC-08에서 `GW2`를 연다 |
| 한쪽만 통과 | 그쪽만 열고 다른 쪽은 보류로 문서에 적는다 |
| 둘 다 실패하거나 판정 불가 | CC-08을 멈추고 사용자에게 결과와 선택지를 알린다 |
| 원인을 고침 | 고친 쪽의 항목을 처음부터 다시 확인한다. 고치지 않고 되풀이하지 않는다 |

G2 뒤에 K1, K2, K6, K7, K8의 실행 내용이 바뀌면 해당 쪽을 다시 확인한다.

**결과(2026-12-31)**: 두 쪽 모두 통과. Windows 11 26H2 26300.10251, codex-cli 0.180.0, Claude Code 2.1.358. 스크립트의 수정과 다시 실행한 과정은 `2026-12-30-windows-bridge-remaining.md`의 H3와 RB-03에 있다.

| 구성 | 결과 JSON sha256 | 판정 |
|---|---|---|
| A | `1411e4bfe980157a748477e8831f6c70df49270d2a2f7987001c166915533f6c` | G2-1, G2-2, G2-3, G2-7, G2-8 통과 |
| B | `e600463858832194393703011bb86e8537b7d94c41333f07fe66949f3cec1eac` | G2-4, G2-5, G2-6, G2-8 통과 |

---

## CC-08 보류 해제와 문서

이 작업은 `2026-12-30-windows-bridge-remaining.md`의 RB-02로 옮겨 그 계획에서 진행한다.

- [ ] 상태

**목표**: 통과한 쪽만 관문을 열고 문서를 실제 상태와 맞춘다(AC23).

**Files:**
- 변경: `src/runtime/role-dispatch-policy.mts`(`GW1`, `GW2`), `tests/node/role-dispatch-policy.test.mjs`, `role-routing-dispatch.test.mjs`, `role-bridge-args.test.mjs`, `role-bridge-run.test.mjs`, `role-bridge-resume.test.mjs`(기본 정책의 Windows 보류를 고정한 기대값), `runtime-versions.test.mjs`
- 변경: `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `README.md`, `README-ko.md`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`(§15와 D14 행의 대체 표시)
- 변경: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- 변경 없음: `shared/skill/references/`(Windows bridge 제한 문장이 없음), 과거 plan 문서
- 문서를 고정하는 테스트: `tests`의 `.mjs`, `.py`에서 `harness-operation` 검색 결과 없음. `npm run check:baselines`의 rule-pins 검사로 고정 문구를 확인한다

**Parallel:**
- Batch: B6
- After: CC-07
- Paths: `src/runtime/role-dispatch-policy.mts`, `tests/node/role-dispatch-policy.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/runtime-versions.test.mjs`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `README.md`, `README-ko.md`, `docs/superpowers/specs/2026-12-22-windows-install-support-design.md`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Shared: `baselineHash` (in-task), `MANIFEST.sha256` (in-task), `installed-layout-golden.json` (in-task)
- Serial reason: CC-07의 빌드로 실행한 관문 G2 결과가 관문 값과 문서 문장을 정한다

**Interfaces:** `BRIDGE_GATE_RESULTS.GW1`, `GW2`는 통과한 쪽만 `'pass'`. 근거 주석에 CLI 버전, 날짜, Windows 빌드를 적는다

**단계**

- [ ] 1. 실패하는 테스트를 먼저 바꾼다. `role-routing-dispatch.test.mjs:381`의 전체 값, 통과한 쪽의 기본 정책 결과(`10.0.26200`에서 정적 보류 없음, `10.0.19045`에서 `windows_sandbox_unsupported`), 통과하지 못한 쪽은 `platform_sandbox_unmeasured` 유지, Grok과 Gemini writer는 그대로 보류.
- [ ] 2. 통과한 쪽의 값만 바꾸고 `baselineHash`를 갱신한다.
- [ ] 3. spec 9절의 표대로 영어와 한국어 문서를 고친다. 통과하지 못한 쪽은 보류로 적는다. 5.3의 남는 위험(홈 읽기, `.git ` 경로, `apiKeyHelper`, Git Bash, 큰 빌드 미측정)을 적는다. G1-7이 실패했으면 Codex 역할이 인증 파일을 읽을 수 있다는 점도 적는다.
- [ ] 4. 2026-12-22 spec에는 대체됐다는 표시만 더하고 원문은 지우지 않는다. 대체 범위는 통과한 쪽이 아니라 결정 기록 기준으로 "Codex 전체 역할과 Claude writer"다.
- [ ] 5. `node scripts/build.mjs`, `npm run update:baselines`, `node scripts/update-manifest.mjs`를 실행한다.

**필수 검사**

| 검사 | 이유 |
|---|---|
| C1, C2 `tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/composite-instructions.test.mjs tests/node/status-labels.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs` | 관문 값의 소비자 |
| C3 `tests/node/role-routing-dispatch.test.mjs`, C3 `tests/node/role-bridge-run.test.mjs` | 기본 정책 결과 |
| `npm run check:manifest`, `npm run check:baselines`, `node scripts/check-installer-parity.mjs`, C2 `tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/package-references.test.mjs` | 생성물과 문서 참조 |
| 문서 네 개와 `GW1`, `GW2` 값의 대조 | AC23 |

**기준**: AC4(통과하지 못한 쪽), AC23. diff에서 runtime 변경은 관문 값과 주석뿐이다. 다른 실행 내용이 바뀌면 G2를 다시 해야 한다.

**hold**: 관문 G2 결과 기록 전에는 시작하지 않는다.

**커밋**: 둘 다 통과 `feat(bridge): Windows Codex와 Claude writer 위임 허용`, Codex만 `feat(bridge): Windows Codex 위임 허용`, Claude만 `feat(bridge): Windows Claude writer 위임 허용`

---

## 기준 추적

| 기준 | 담당 |
|---|---|
| AC1, AC3, AC16, AC19, AC20(Claude) | CC-04 |
| AC4(해제 뒤) | CC-08 |
| AC11, AC12, AC15 | CC-01 |
| AC13, AC14 | CC-01, Windows CI(CC-05) |
| AC17 | CC-03 |
| AC21 | CC-02 |
| AC22 | CC-01, CC-07 |
| AC23 | CC-08 |
| AC2, AC5~AC10, AC18 | plan 1 |
| G2-1~G2-8 | CC-06(스크립트), 관문 G2(실행) |

## 최종 검증

순서: CC-07 승인 → final-mode Tester → 최종 Reviewer와 지적 해결 → 관문 G2 → CC-08 → 같은 Reviewer가 CC-08의 변경만 확인. 두 plan의 변경 전체를 대상으로 하며 plan 1의 최종 검증 목록도 함께 쓴다.

기본 규칙은 모든 작업 뒤에 Reviewer를 한 번 두는 것이다. 이 plan은 실행 내용이 완성되는 CC-07 뒤로 당긴다. G2 뒤에 지적을 고치면 사용자가 실제 PC에서 G2를 다시 해야 하고, CC-08의 runtime 변경은 관문 값과 주석뿐이기 때문이다. 지적을 고쳐 생성물이 낡으면 CC-07의 명령으로 다시 만들고 확인한 뒤 G2로 넘어간다.

- **전체 회귀 테스트**: 이 plan은 실행을 정하지 않는다. final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻는다.
- **합친 관련 테스트**

| 테스트 | 출처 |
|---|---|
| `sandbox-command-server`, `windows-sandbox`, `runtime-assets`, `mcp-tools`, `mcp-env`, `runtime-core`, `hardcoding-residual`, `dispatch-lease-v2`, `gemini-bridge`, `grok-bridge`, `role-routing-anchor` | CC-01 |
| `watch-normalize-claude`, `watch-watcher` | CC-02 |
| `role-observe` | CC-03, CC-04 |
| `role-bridge-args`, `bridge-args-golden`, `role-bridge-resume`, `tool-access`, `tool-access-scratch` | CC-04, CC-05, CC-08 |
| `role-bridge-run`, `role-routing-dispatch`(C3) | CC-03, CC-04, CC-05, CC-08 |
| `role-dispatch-policy`, `composite-instructions`, `status-labels`, `host-gemini-grok` | CC-01, CC-08 |
| `manifest`, `installed-layout-golden`, `plan`, `test-baselines`, `package`, `package-references`, `consumer` | CC-07, CC-08 |

- **contract 테스트와 검사 스크립트**: `runtime-ts-contract`, `runtime-versions`, `npm run check:manifest`, `npm run check:baselines`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`, 두 probe의 `self-test`.
- **작업 사이에 겹치는 파일**: `role-bridge-args.mts`, `role-supervisor.mts`, `tool-access.mts`(plan 1과 CC-04), `role-dispatch-policy.mts`(plan 1과 CC-08), 모듈 목록 세 곳(WC-04와 CC-01), `native-prebuilds.yml`(WC-06과 CC-05), `role-bridge-run.test.mjs`(CC-04, CC-05, CC-08).
- **임시 trigger 판단**: 위임 경로, 보안 경계, 설치 목록, 기본 관문 값이 바뀌므로 넓은 확인이 필요한 변경으로 본다. 전체 회귀를 하지 않을 때의 대체 검사는 두 plan의 합친 테스트와 검사 스크립트, Windows CI 결과다. 직접 소비자와 Windows 전용 동작을 함께 담기 때문이다.
- **최종 행동 확인**

| 기준 | 확인 | 도구 | 관문 상태 |
|---|---|---|---|
| AC4, AC23 | CC-08 뒤: 해제한 쪽과 보류한 쪽의 기본 정책 결과 | `role-routing-dispatch`의 `hostOs: 'win32'` 테스트 | G2 뒤의 실제 값 |
| AC11 | 가짜 codex로 서버와 메시지를 주고받음 | `node`로 서버를 직접 실행 | 무관 |
| G2-1~G2-8 | CC-08 뒤: 실제 위임 | 이미 받은 G2 결과 JSON과 관련 코드가 그 뒤 바뀌지 않았는지 대조. 다시 실행하지 않음 | G2 기록 |

- **최종 Reviewer**: G2 전에 두 plan의 전체 변경을 독립적으로 검토하고, CC-08 뒤에 그 변경만 다시 확인한다. G2 뒤에 지적을 고치면서 K1, K2, K6, K7, K8의 실행 내용이 바뀌면 통과한 G2 항목을 다시 확인해야 하며, 그 전에는 해당 관문 값을 유지하지 않는다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P2-1 | 인자, 설정 파일, 환경 변수, scratch를 CC-04 한 작업으로 묶는다 | 하나라도 빠지면 Claude writer가 시작되지 않는다 |
| P2-2 | 생성물을 CC-07과 CC-08에서 두 번 만든다 | G2에는 일치한 빌드가 필요하고 그 뒤 관문 값과 문서가 바뀐다 |
| P2-3 | G2 스크립트는 Mixed 구성을 바꾸지 않고 맞는 항목만 실행한다 | 사용자 설정을 스크립트가 고치지 않는다 |
| P2-4 | G2-5의 CLI 홈 읽기는 시험 파일로 확인한다 | 실제 인증 파일을 읽지 않고 같은 폴더 규칙을 확인한다 |
| P2-5 | `prepareCommandTool`을 따로 내보낸다 | macOS에서 파일 위치와 내용을 직접 시험할 수 있다 |
| P2-6 | 코드 페이지 이름은 `cp949` 같은 모양으로 적는다 | spec은 해석 대상만 정했다. 모델이 읽기 쉽다 |
| P2-7 | 최종 Tester와 Reviewer는 두 plan을 합쳐 한 번 한다 | plan 1만으로는 제품 동작이 바뀌지 않는다 |
| P2-8 | 최종 Tester와 Reviewer를 관문 G2 앞에 두고, CC-08은 변경분만 확인한다 | 검토 지적 때문에 사용자가 PC 확인을 되풀이하지 않게 한다 |
