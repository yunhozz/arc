# ARC MCP 서버 설계

- 작성일: 2026-12-14
- 상태: 개정 6(2026-12-15). 개정 6은 사용자 승인된 2026-12-15 MCP·bridge Tester 개선 설계 5-1절(개발 도구 경로 변수 전달)을 반영. 개정 5(2026-12-15). 개정 5는 최종 Reviewer 재확인 지적(N1, N2, Q1, Q2)에 대한 사용자 결정 D-Review2를 반영. 개정 4(2026-12-15). 개정 4는 최종 Reviewer 지적 6건에 대한 사용자 결정 D-Review(전부 수정)를 반영. 개정 3(2026-12-14). 개정 3은 사용자 결정 D-StatusView(`arc_status` 요약 보기)를 반영. 개정 2(2026-12-14). 개정 1은 사용자 승인. 개정 2는 사용자 결정 D-TS(TypeScript 전환)와 Orchestrator 판단 OJ-2(인증 앞단 게이트)를 반영
- 기준 소스: `/Users/ma-24-007/Desktop/workspace/arc`, `master`, HEAD `92ef276d`(v0.7.9)
- 작업 대상: 관리형 worktree `.claude/worktrees/mcp-server`, 브랜치 `feat/mcp-server`
- 후속 문서: `docs/superpowers/plans/2026-12-14-arc-mcp-server.md`(spec 승인 후 작성)

## 1. 배경과 목적

ARC Orchestrator는 지금 플랫폼마다 셸에서 `node <home>/skills/arc/runtime/cli.mjs <command> …`를 실행해 런타임을 부른다. 이 설계는 같은 런타임을 사용자 계정당 하나인 localhost MCP 서버로도 제공한다. 목표는 Claude·Codex·Gemini·Grok 어느 호스트에서든 Orchestrator가 같은 MCP 도구로 런타임을 부르는 것이다(D1). 기존 직접 호출은 예비 경로로 남긴다(D3). 관리 화면(`arc` TUI)에서는 서버를 켜고 끌 수 있고, 켜져 있을 때 상태와 사용 현황을 실시간으로 본다(D-TUI). `arc watch`는 MCP 호출의 식별 인자를 보여 준다(D-Watch).

## 2. 목표, 비목표, 반목표

목표
- G1. `arc` 설치 시 사용자 계정당 MCP 서버 1개를 설치하고 로그인 시 자동 시작한다. 바인딩은 127.0.0.1 전용이다.
- G2. 런타임 명령 16개를 MCP 도구로 1:1 제공하고, 결과 JSON을 CLI와 같게 유지한다.
- G3. 서버에 닿지 못하면 Orchestrator는 기존 CLI 경로로 계속 작업한다.
- G4. 하위 세션(bridge 자식, native 하위 역할)이 ARC MCP 도구를 쓰지 못하게 한다.
- G5. TUI에서 on/off를 제공하고, 켜져 있을 때 1초 간격 실시간 상태 화면을 보여 준다.
- G6. `arc watch`가 ARC MCP 호출을 식별 인자와 함께 한 줄로 표시한다.

비목표
- Windows 지원(현재도 미지원, README-ko.md:14).
- 호출 결과 본문이나 입력 본문을 watch·TUI에 표시하는 것.
- Gemini·Grok 호스트의 watch 지원(기존 범위 밖).
- 플랫폼 클라이언트의 MCP 도구 권한 허용 규칙 자동 추가(J56).
- MCP 경로 전용 신규 런타임 기능.

반목표(동작하더라도 실패로 보는 상태)
- MCP 경로와 CLI 경로가 같은 입력에 대해 다른 runtime 결과를 내는 것. 단, 장시간 observe 거부(J60)와 §6.6의 호스트 샌드박스 차이(D-Sandbox)는 예외다.
- 하위 세션에서 ARC MCP 도구가 보이거나 호출되는 것.
- 응답 대기 중 끊긴 mutation이 자동으로 재전송되어 중복 기록되는 것.
- 사용자가 직접 만든 MCP 등록 항목을 덮어쓰거나 삭제하는 것.
- 꺼 둔 서버를 업그레이드나 재설치가 다시 켜는 것.

## 3. 용어

- **서버**: `~/.arc/mcp/server/lib/mcp/server.mjs`를 실행하는 상주 Node 프로세스(배치는 §12.1).
- **MCP 경로 / CLI 경로**: Orchestrator가 MCP 도구로 부르는 경로 / `node <home>/skills/arc/runtime/cli.mjs`로 부르는 경로.
- **홈**: 플랫폼 설치 홈(`target.home`, lib/installer/targets.mjs:8-13).
- **등록**: 각 플랫폼 클라이언트 설정에 서버 id `arc`를 넣는 것.
- **MCP 단계**: 설치·업그레이드·제거·on/off 때 서버 파일, 서비스, 등록을 다루는 단계(`lib/management/mcp.mjs`).

## 4. 전체 구성

```
호스트 세션 Orchestrator (claude / codex / gemini / grok)
   │ MCP Streamable HTTP  Authorization: Bearer <token>
   ▼
127.0.0.1:<port>/mcp ── 서버 (~/.arc/mcp/server/lib/mcp/server.mjs, launchd/systemd)
   │  arc_<command> → runWorkflowCommand(args, {input, output, env})
   ▼
<homes[platform]>/skills/arc/runtime/cli.mjs  (호출 플랫폼 홈의 설치된 런타임)
   │
   ▼
<git-common-dir>/arc/...  (작업 기록, 파일 잠금 - CLI와 동일)

TUI (arc → MCP) ── GET 127.0.0.1:<port>/arc/status (Bearer) ── 서버 메모리 집계
arc watch ── 세션 기록(Claude JSONL / Codex rollout)의 mcp 호출 → 식별 인자 한 줄
```

## 5. 공유 계약

### 5.1 MCP 도구

서버 id는 `arc`로 고정한다(J20). 도구 이름은 `arc_` 뒤에 명령 이름을 snake_case로 붙인다(J11).

| 도구 | CLI 인자열(`runWorkflowCommand` args) | `workflow` | `slug` | `input` |
|---|---|---|---|---|
| `arc_init` | `init --cwd C --workflow W --input -` | 필수 | - | 필수 객체 |
| `arc_record` | `record …` 동일 | 필수 | - | 필수 객체 |
| `arc_status` | `status --cwd C --workflow W` | 필수 | - | 없음 |
| `arc_reconcile` | `reconcile … --input -` | 필수 | - | 필수 객체 |
| `arc_prepare` | `prepare … --input -` | 필수 | - | 필수 객체 |
| `arc_result` | `result … --input -` | 필수 | - | 필수 객체 |
| `arc_routing_status` | `routing-status --cwd C [--workflow W] --input -` | 선택 | - | 필수 객체 |
| `arc_prepare_dispatch` | `prepare-dispatch --cwd C --workflow W --input -` | 필수 | - | 필수 객체 |
| `arc_run_dispatch` | `run-dispatch …` | 필수 | - | 필수 객체 |
| `arc_observe` | `observe …` | 필수 | - | 필수 객체 |
| `arc_resume` | `resume …` | 필수 | - | 필수 객체 |
| `arc_cancel` | `cancel …` | 필수 | - | 필수 객체 |
| `arc_cleanup_dispatches` | `cleanup-dispatches --cwd C [--workflow W] --input -` | 선택 | - | 선택 객체 |
| `arc_start_host_service` | `start-host-service --cwd C --workflow W --input -` | 필수 | - | 필수 객체 |
| `arc_handoff_record_write` | `handoff-record write --cwd C --slug S --input -` | - | 필수 | 필수 객체 |
| `arc_handoff_record_save_revision` | `handoff-record save-revision --cwd C --slug S --input -` | - | 필수 | 필수 객체 |

근거: lib/runtime/command.mjs:13-22, 86-90, 99-102.

**`arc_status` 보기(D-StatusView, 개정 3)**

- 배경: S2 실측에서 `arc_status` 결과가 1,551,656자였다. Claude가 도구 출력 한도를 넘는 결과를 파일로 돌려 모델이 grep으로 읽어야 했다. 실제 워크플로 기준 크기의 대부분은 감사·이력 필드다(`state.requests` 약 120만 자, `state.commits`, `state.records`, `state.intents`, `changeFingerprints.transitionSnapshot`·`taskSnapshots`).
- `arc_status`에만 선택 인자 `view`를 둔다. 값은 `"summary"`(기본) 또는 `"full"`이다. 다른 도구에는 `view`가 없다(`additionalProperties:false` 유지).
- `view:"full"`이면 지금처럼 CLI `status` 결과를 그대로 돌려준다.
- `view:"summary"`이면 같은 CLI `status`를 실행한 뒤 MCP 서버가 결과를 줄인다. 런타임은 바꾸지 않는다. `exitCode`는 CLI와 같다. 결과 객체는 다음 키만 갖는다.
  - 최상위 그대로: `workflowId`, `decision`, `revision`, `ruleIds`, `reason`, `coverage`, `support`, `nextActions`, `requiredEvidence`(있을 때)
  - `changeFingerprints`: `tasks`와 `final`만
  - `state`: `mode`, `target`, `targetVersion`, `scopeVersion`, `unresolved`와 다음 축약 목록
    - `tasks`: 항목마다 `id`, `status`, `dependencies`, `approvalRef`, `approvalVersion`, `documentVersion`, `invalidated`(있을 때)
    - `intents`: 상태가 `prepared`·`unknown`·`mismatch`인 것만, 항목마다 `requestId`, `taskId`, `operation`, `status`
    - `checks`: 항목마다 `id`, `taskId`, `status`, `verdict`, `stale`
    - `findings`: 상태가 `closed`가 아닌 것만, 항목마다 `id`, `taskId`, `checkId`, `status`
    - `acceptances`: 항목마다 `id`, `taskId`, `stale`
    - `commits`: 항목마다 `taskId`, `commit`(커밋 SHA 필드가 있으면)
  - `view: "summary"`와, 생략한 최상위·`state` 키 이름 목록 `omitted`(정렬). 전체가 필요하면 `view:"full"`을 쓰라는 뜻이다.
- 위 목록의 키가 원본에 없으면 그 키를 쓰지 않는다. 원본 결과가 객체가 아니거나 `state`가 없으면(오류 결과) 줄이지 않고 그대로 돌려준다.
- 도구 설명(description)에 `view`의 의미와 기본값을 적는다.

**입력 스키마(JSON Schema, 모든 도구 공통 골격)**

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["platform", "cwd"],
  "properties": {
    "platform": {"enum": ["claude", "codex", "gemini", "grok"]},
    "cwd": {"type": "string", "minLength": 1},
    "workflow": {"type": "string"},
    "slug": {"type": "string"},
    "input": {"type": "object"}
  }
}
```

- 도구별 `required`는 위 표를 따른다. 표에서 "-"인 속성은 그 도구의 `properties`에서 뺀다.
- 의미 검증(절대 경로, workflow ID 형식 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`(lib/runtime/scope.mjs:19), 입력 키 허용 목록)은 서버가 하지 않고 런타임에 맡긴다. 그래야 거부 결과가 CLI와 같다.
- 서버는 `input`을 `JSON.stringify`해서 `io.input`으로 넘긴다. 선택 입력이 없는 `arc_cleanup_dispatches`는 빈 문자열을 넘기며, 이는 CLI에서 stdin이 비어 있을 때와 같다(command.mjs:108-110).

**출력**

- `content`는 텍스트 블록 1개다. 텍스트는 `{"exitCode":<0|1|2|3>,"result":<런타임이 출력한 JSON 객체>}`를 JSON 문자열로 직렬화한 것이다.
- `exitCode`와 `result`는 `runWorkflowCommand`의 반환값과 출력 1행을 그대로 담는다(command.mjs:151, 154).
- `isError`는 서버 오류일 때만 `true`다(J12, J50). 서버 오류의 종류는 다음과 같다.

| code | 조건 |
|---|---|
| `platform_not_configured` | `config.homes[platform]`이 없음 |
| `runtime_unavailable` | `<home>/skills/arc/runtime/cli.mjs` import 실패 |
| `runtime_output_invalid` | 출력이 JSON 1행이 아님 |
| `runtime_threw` | `runWorkflowCommand`가 예외를 던짐 |
| `server_disabled` | 서버 설정 `enabled:false` 상태에서 호출됨 |

- `isError:true`일 때 텍스트는 `{"serverError":{"code":"…","message":"…"}}`다.
- 런타임 종료 코드 1(`cooperative.error`, `activation_unverified` hold, handoff `fallback:"inline"`)은 런타임 결과이므로 `isError:false`다.

**장시간 대기 제한(D-LongWait, J17, J60)**

- `arc_observe`의 `input.waitMs`가 0보다 큰 정수이면 서버는 런타임을 부르지 않는다. 대신 `isError:false`, `exitCode:2`, `result:{"workflowId":W,"decision":"deny","reasonCode":"mcp_long_wait_unsupported","message":"Use the CLI path for observe with waitMs > 0."}`를 돌려준다.
- `waitMs`가 없거나 0이면 정상 처리한다.
- `CLI_ONLY_COMMANDS`(lib/mcp/tools.mjs 상수)의 초기값은 빈 배열이다. 실측 O2에서 최악 소요 시간이 45초를 넘는 명령은 plan에서 이 배열에 추가한다(J18). 배열에 든 명령은 같은 형태의 `reasonCode:"mcp_cli_only_command"` 거부를 돌려준다.

### 5.2 경로 선택 규칙(Orchestrator, D-Sec4)

Orchestrator는 런타임 호출마다 아래 순서를 따른다.

1. `observe`에 `waitMs>0`이 있거나 명령이 `CLI_ONLY_COMMANDS`에 들어 있으면 CLI 경로를 쓴다.
2. 현재 호스트에 ARC MCP 도구(`arc_status` 등)가 없으면 CLI 경로를 쓴다(미등록, 꺼짐, Grok 미지원).
3. 그 밖에는 MCP 경로를 쓴다. 실패하면 다음처럼 처리한다.
   - 연결 거부, 서버 미기동, `isError:true`(요청이 런타임에 닿지 않았거나 서버 오류): 같은 명령을 CLI 경로로 한 번 실행한다.
   - 응답 대기 중 타임아웃이나 연결 끊김(런타임 실행 여부를 알 수 없음):
     - mutation 명령(`init`·`record`·`reconcile`·`prepare`·`result`·`prepare-dispatch`·`run-dispatch`·`observe`의 event 기록·`resume`·`cancel`·`cleanup-dispatches`·`start-host-service`·`handoff-record`)은 재전송하지 않는다. `arc_status` 또는 `arc_routing_status`(실패하면 CLI)로 상태를 확인한 뒤 Stop-and-inspect를 따른다(J19).
     - 읽기 전용(`status`, `routing-status`, 이벤트 없는 `observe`)은 CLI로 재시도한다.
4. 같은 작업 안에서 경로가 바뀌어도 기록은 이어진다. 같은 런타임 파일과 같은 저장 위치를 쓰기 때문이다.

`handoff-record`의 예비 순서(J47)는 다음과 같다.
- MCP 경로가 서버 오류나 연결 거부로 실패하면 CLI를 실행한다.
- 결과가 `fallback:"inline"`이면 경로와 관계없이 기존 inline 예비 절차를 따른다(git-recovery-common.md:13).
- `save-revision` 실패는 지금처럼 Stop-and-inspect를 따른다(같은 문서 :15).

### 5.3 서버 설정 `~/.arc/mcp/config.json`

- 권한: 0600. 디렉터리 `~/.arc`와 `~/.arc/mcp`는 0700.
- 쓰기 방식: 임시 파일에 쓰고 fsync한 뒤 rename한다.
- 기록 주체: MCP 단계만 쓴다. 서버는 시작할 때 1회 읽고, 설정이 바뀌면 MCP 단계가 서비스를 재시작한다.

```json
{
  "schema": 1,
  "enabled": true,
  "packageVersion": "0.8.0",
  "port": 51790,
  "endpoint": "/mcp",
  "statusEndpoint": "/arc/status",
  "nodePath": "/opt/homebrew/bin/node",
  "homes": {"claude": "/Users/u/.claude", "codex": "/Users/u/.codex"},
  "env": {"PATH": "/opt/homebrew/bin:/usr/bin:/bin", "CODEX_HOME": "/Users/u/.codex"},
  "registrations": {
    "claude": {"state": "registered", "method": "cli", "updatedAt": "2026-12-14T09:00:00.000Z"},
    "codex": {"state": "registered", "method": "file", "path": "/Users/u/.codex/config.toml", "updatedAt": "2026-12-14T09:00:00.000Z"},
    "gemini": {"state": "not_installed"},
    "grok": {"state": "unsupported", "reason": "child_isolation_unverified"}
  },
  "updatedAt": "2026-12-14T09:00:00.000Z"
}
```

위 값은 예시다. `0.8.0`은 가상의 버전이고, 경로와 시각도 예시다.

필드 규칙
- `enabled`: on/off 상태(D-Off, J29). 최초 생성 시 `true`다. 이후에는 TUI On/Off만 바꾼다.
- `port`: 기본 51790이고, 사용 중이면 51791–51799를 차례로 시도한다(J40). 모두 사용 중이면 MCP 단계가 `failed`(reason `port_unavailable`)로 끝난다. 이미 기록된 포트는 재설치·업그레이드에서 그대로 쓰고, 그 포트를 다른 프로세스가 쓰고 있을 때만 다시 고른다.
- `nodePath`: 설치를 실행한 `process.execPath`.
- `homes`: 설치된 플랫폼만 넣는다. 값은 `resolveTarget(...).home`이다.
- `env`: 화이트리스트(J41)에 있고 설치 시점에 값이 있는 변수만 넣는다. 화이트리스트는 `PATH`, `HOME`, `USER`, `LANG`, `LC_ALL`, `TMPDIR`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`, `GROK_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`다. 개정 4(D-Review #3)에서 네트워크·인증 변수를 더한다: 이름이 정확히 `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY`(각각 소문자 포함), `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `SSL_CERT_DIR`인 변수와, 인증 변수 `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `AWS_REGION`, `AWS_PROFILE`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_APPLICATION_CREDENTIALS`, `XAI_API_KEY`. 접두사로 넓게 담지 않는다: 호스트 세션이 설정하는 표시 변수(예: `CODEX_SANDBOX`, `CODEX_SANDBOX_NETWORK_DISABLED`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT`, `CLAUDECODE`, `GEMINI_CLI`)가 기록되어 자식 CLI의 동작을 바꾸면 안 되기 때문이다. 값은 설치·업그레이드·On 시점의 스냅샷이며, 바꾸려면 Configure나 On을 다시 실행한다. 이 값에는 API 키가 들어갈 수 있으므로 `config.json`은 0600을 유지하고 상태 응답·로그·TUI에 env 값을 내보내지 않는다. `ARC_BRIDGE_CHILD`와 `ARC_MCP_SYSTEM`은 계속 제외한다. 개정 6에서 개발 도구 경로 변수 11개를 더한다: `JAVA_HOME`, `GRADLE_USER_HOME`, `CARGO_HOME`, `NUGET_PACKAGES`, `COREPACK_HOME`, `DENO_DIR`, `POETRY_VIRTUALENVS_PATH`, `RUSTUP_HOME`, `DOTNET_ROOT`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`. 이유: MCP로 시작한 bridge에서 `JAVA_HOME`이 빠져 `./gradlew`가 Java Runtime을 찾지 못했고, Tester가 쓰는 도구의 설치·캐시 경로를 bridge가 알아야 하기 때문이다. 접두사로 넓히지 않으며, `JAVA_TOOL_OPTIONS`, `GRADLE_OPTS`, `MAVEN_OPTS`처럼 옵션을 담는 이름과 `CARGO_REGISTRY_TOKEN`처럼 인증 값을 담는 이름은 계속 제외한다. 근거: lib/runtime/platform-registry.mjs:56-68, lib/runtime/local-cli.mjs:29.
- `registrations.<platform>.state`의 값은 아래 6가지다.

| state | 뜻 |
|---|---|
| `registered` | 등록됨 |
| `not_registered` | 꺼짐 등으로 등록 없음 |
| `not_installed` | 해당 플랫폼에 ARC가 설치되지 않음 |
| `unsupported` | `reason`이 `child_isolation_unverified`(D-Grok) 또는 `client_version_unsupported` |
| `user_entry` | 같은 이름의 사용자 항목이 있어 건너뜀(J9) |
| `failed` | 실패. `reason` 필수 |

- `method`: `cli`(Claude) 또는 `file`(그 외).
- 상태와 관계없이 `registrations`에는 4개 플랫폼 키를 모두 둔다.

### 5.4 토큰 `~/.arc/mcp/token`

- 최초 MCP 단계에서 `crypto.randomBytes(32)`를 base64url로 인코딩해 만든다(43자). 권한은 0600이다.
- 업그레이드에서는 유지하고, 마지막 대상을 제거할 때 삭제한다.
- 서버는 모든 요청(`/mcp`, `/arc/status`)에서 `Authorization: Bearer <token>`을 상수 시간 비교로 확인한다.
- 다음 경우는 401 또는 403으로 거부한다.
  - `Origin` 헤더가 있고 `http://127.0.0.1:<port>`·`http://localhost:<port>`가 아닌 요청
  - `Host`가 `127.0.0.1:<port>`·`localhost:<port>`가 아닌 요청(DNS rebinding 방어)
- ARC가 토큰을 플랫폼 설정 파일에 쓸 때 그 파일이 그룹·기타 사용자에게 읽기 권한을 주면 소유자 권한만 남긴 0600으로 좁힌다(D-Review #6). 토큰은 어떤 명령의 argv에도 넣지 않는다(§5.6 Claude).
- 한계: 토큰은 플랫폼 설정 파일에 평문으로 남는다. 같은 사용자 계정의 프로세스는 읽을 수 있으므로 하위 세션 차단 수단이 아니다(J23).

### 5.5 상태 엔드포인트 `GET /arc/status`(J34, J42)

- 인증: §5.4와 같다.
- 응답: `200 application/json`, `Cache-Control: no-store`.
- MCP 도구로는 노출하지 않는다.

```json
{
  "schema": 1,
  "server": {"packageVersion": "0.8.0", "pid": 4242, "startedAt": "2026-12-14T09:00:00.000Z", "uptimeMs": 8040000, "port": 51790, "endpoint": "/mcp"},
  "enabled": true,
  "registrations": {"claude": {"state": "registered"}, "codex": {"state": "registered"}, "gemini": {"state": "not_installed"}, "grok": {"state": "unsupported", "reason": "child_isolation_unverified"}},
  "activity": {
    "inFlight": 1,
    "windowMs": 300000,
    "callsInWindow": 23,
    "errorsInWindow": 1,
    "callsByTool": {"arc_status": 64, "arc_record": 31, "arc_prepare_dispatch": 18},
    "byPlatform": {"claude": {"calls": 128, "lastCallAt": "2026-12-14T11:13:48.000Z"}, "codex": {"calls": 41, "lastCallAt": "2026-12-14T11:11:00.000Z"}},
    "recentErrors": [{"at": "2026-12-14T11:02:11.000Z", "tool": "arc_run_dispatch", "platform": "codex", "kind": "client_disconnected"}]
  }
}
```

값은 예시다.

- 집계는 서버 메모리에만 둔다. 서버가 재시작하면 초기화되고, 파일로 기록하지 않는다(D-Status).
- 저장하지 않는 것: `cwd`, `workflow`, `slug`, `input`, 결과 본문.
- `callsByTool`과 `byPlatform.calls`는 서버 시작 이후 누계다.
- `callsInWindow`와 `errorsInWindow`는 최근 `windowMs` 동안의 값이다(호출 시각 링 버퍼, 최대 10000개).
- `recentErrors`는 최신순 최대 20건이다. `kind`는 다음 셋 중 하나다.
  - `server_error`: `isError:true`
  - `runtime_error`: `exitCode` 1
  - `client_disconnected`: 처리 중 연결 종료
- `exitCode` 2와 3(deny, hold)은 오류로 세지 않는다.
- `registrations`는 시작 시 읽은 `config.json` 값이다.
- CLI 경로 호출은 집계되지 않는다. TUI는 이 한계를 화면에 고지한다.

### 5.6 플랫폼 등록 형식(J52)

URL은 `http://127.0.0.1:<port>/mcp`이고, 헤더는 `Authorization: Bearer <token>`이다.

| 플랫폼 | 방법 | 등록 내용 | ARC 소유 판정 |
|---|---|---|---|
| Claude | 개정 4(D-Review #6): 토큰을 argv에 넣지 않는다. `claude mcp add-json --scope user arc -`로 등록하고 JSON `{"type":"http","url":"<URL>","headers":{"Authorization":"Bearer <token>"}}`은 stdin으로 넘긴다(Claude CLI 2.1.346 `add-json` 도움말: "<json>, or - to read it from stdin"). 개정 5(D-Review2 Q1): stdin을 지원하지 않는 구버전을 위해 `add-json`이 0이 아닌 코드로 끝나면 `claude mcp add --scope user --transport http arc <URL> --header "Authorization: Bearer <token>"`로 한 번 다시 시도한다. 이 예비 경로에서만 토큰이 등록 명령의 argv에 잠시 보인다(한계). 개정 3까지의 방식은 `claude mcp add --scope user --transport http arc <URL> --header "Authorization: Bearer <token>"`. 제거는 `claude mcp remove --scope user arc`. 사전 조회는 `claude mcp get arc`. 실행 env는 `config.env`(`CLAUDE_CONFIG_DIR` 반영) | Claude가 관리하는 사용자 범위 설정(S3: `"type":"http"`) | 조회 결과 URL이 `http://127.0.0.1:<5179x>/mcp` 형식이고 `registrations.claude.state`가 `registered`일 때만 ARC 소유 |
| Codex | `<codexHome>/config.toml` 검증 편집(`renderWaitSettings` 방식, lib/installer/global-config.mjs:26-40) | `[mcp_servers.arc]` `url = "<URL>"`, `http_headers = { Authorization = "Bearer <token>" }` | 표가 없으면 생성. 있으면 `url`이 ARC URL 형식일 때만 소유 |
| Gemini | `<geminiHome>/settings.json` JSON 검증 편집 | `mcpServers.arc = {"httpUrl": "<URL>", "headers": {"Authorization": "Bearer <token>"}}` | 같은 방식(`httpUrl` 기준) |
| Grok | D-Grok에 따라 기본은 미등록(`unsupported`). O4에서 자식 차단이 확인된 경우에만 `<grokHome>/config.toml` 검증 편집 | `[mcp_servers.arc]` `url`, `headers = { Authorization = "Bearer <token>" }` | 같은 방식 |

- "ARC URL 형식"은 정규식 `^http://127\.0\.0\.1:5179[0-9]/mcp$`이다.
- 소유가 아닌 같은 이름 항목이 있으면 건드리지 않고 `user_entry`로 기록한다.
- 헤더 이름은 대소문자를 구분하지 않으므로, ARC 소유 항목을 다시 쓸 때 `Authorization`과 이름만 대소문자가 다른 헤더(예: `authorization`)는 제거하고 `Authorization` 하나만 남긴다(D-Review2 Q2).
- ARC 소유 항목을 다시 쓸 때는 ARC가 관리하는 키(Codex·Grok `url`과 헤더 키, Gemini `httpUrl`과 `headers.Authorization`)만 바꾸고 사용자가 추가한 다른 키와 다른 헤더는 보존한다(D-Review #5). 검증은 관리 키의 값과 나머지 키의 보존을 함께 확인한다.
- 파일을 편집할 때는 편집 결과를 다시 파싱해 의도한 값과 같은지 검증한다. 같지 않으면 쓰지 않고 `failed`(`verify_failed`)로 기록한다.
- 클라이언트 CLI 버전이 최소 버전보다 낮으면 `unsupported`(`client_version_unsupported`)로 둔다. Claude 1.0.27, Codex 0.46.0이고, Gemini와 Grok은 O1에서 정한다. 버전을 알 수 없으면(CLI 미설치·조회 실패) 등록을 시도하고 결과를 기록한다. Codex에 `experimental_use_rmcp_client`가 필요한지는 O1에서 확인한다.
- Grok 호스트가 `~/.claude.json` 호환 스캔으로 Claude에 등록된 `arc`를 보는 경우는 허용한다(J25). D-Grok의 "Grok CLI 경로"는 등록을 보장하지 않는다는 뜻이며, CLI 경로는 항상 쓸 수 있다.

### 5.7 서비스 유닛(J8, J54)

서버 진입 파일 `<entry>`는 `~/.arc/mcp/server/lib/mcp/server.mjs`다(§12.1).

macOS
- 파일: `~/Library/LaunchAgents/dev.arc.mcp.plist`
- 내용: `Label=dev.arc.mcp`, `ProgramArguments=[nodePath, <entry>]`, `RunAtLoad=true`, `KeepAlive=true`, `StandardOutPath`와 `StandardErrorPath`는 `~/.arc/mcp/logs/server.log`
- 명령:

| 동작 | 명령 |
|---|---|
| 시작 | `launchctl enable gui/<uid>/dev.arc.mcp` 후 `launchctl bootstrap gui/<uid> <plist>`. 이미 로드돼 있으면(`launchctl print` 성공) bootstrap 대신 `launchctl kickstart -k` |
| 재시작 | `launchctl enable gui/<uid>/dev.arc.mcp` 후(D-Review2 N2: 이전 Off·제거가 남긴 비활성 기록 해제) `launchctl bootout gui/<uid>/dev.arc.mcp`(로드돼 있을 때), 이어서 `launchctl bootstrap gui/<uid> <plist>`. 다시 쓴 plist(예: 바뀐 nodePath)가 반영되도록 정의를 다시 읽는다(D-Review #4) |
| 중지·해제 | `launchctl bootout gui/<uid>/dev.arc.mcp` 후 `launchctl disable gui/<uid>/dev.arc.mcp`. plist가 남아도 재로그인·재부팅 때 다시 실행되지 않는다(D-Review #1) |

Linux
- 파일: `${XDG_CONFIG_HOME:-~/.config}/systemd/user/arc-mcp.service`
- 내용: `ExecStart=<nodePath> <entry>`, `Restart=on-failure`, `RestartSec=2`, `[Install] WantedBy=default.target`
- 명령:

| 동작 | 명령 |
|---|---|
| 시작 | `systemctl --user daemon-reload` 후 `systemctl --user enable --now arc-mcp.service` |
| 재시작 | `systemctl --user daemon-reload` 후 `systemctl --user restart arc-mcp.service`(D-Review #4) |
| 중지·해제 | `systemctl --user disable --now arc-mcp.service` |

- `systemctl --user` 실행 env에는 `config.env`에 더해 실행 시점 env의 `XDG_RUNTIME_DIR`와 `DBUS_SESSION_BUS_ADDRESS`를 넣는다(값이 있을 때만). 두 값은 user bus 연결에만 쓰며 `config.env`에 기록하지 않는다(D-Review2 N1).
- macOS에서 Off나 제거 뒤에는 launchd 내부의 비활성 기록(`launchctl print-disabled`의 `"dev.arc.mcp" => disabled`)이 남는다. root 권한 없이 지울 수 없고, 다시 설치·On 할 때 `enable`을 먼저 실행하므로 동작에는 영향이 없다(한계).
- `systemctl --user`를 쓸 수 없으면(user 세션 없음) MCP 단계는 `failed`(`service_manager_unavailable`)로 끝나고 등록하지 않는다(J44). linger 설정은 ARC가 바꾸지 않는다.
- 서비스 명령 실행은 주입 가능한 실행기로 감싼다(테스트용).
- 시작 후에는 `/arc/status`가 200을 돌려줄 때까지 최대 5초 기다린다. 5초가 지나면 `failed`(`health_timeout`)로 기록하고 등록하지 않는다.

### 5.8 on/off 기록

- on/off 상태는 `config.json`의 `enabled`가 유일한 원본이다.
- TUI On: `enabled:true`를 기록하고, 서비스 시작, 상태 확인, 등록을 실행한다.
- TUI Off: 등록 제거, 서비스 중지·해제를 실행하고 `enabled:false`를 기록한다(D-Off).
- 서버 파일, 토큰, 설정은 남긴다. 마지막 대상 제거 때 삭제한다.

## 6. 서버 동작

### 6.1 런타임 로드(J5, J58)

- 호출의 `platform`으로 `config.homes`에서 홈을 찾는다.
- `import(pathToFileURL(<home>/skills/arc/runtime/cli.mjs))`로 `runWorkflowCommand`를 얻고, 홈마다 프로세스 수명 동안 캐시한다.
- 런타임 파일을 바꾸는 모든 ARC 작업(설치, 업그레이드, Configure 재적용, preset 전환)은 MCP 단계에서 서비스를 재시작한다. 그래서 캐시가 이전 런타임을 들고 있지 않는다.
- 서로 다른 홈의 사본은 URL이 다르므로 별도 모듈 인스턴스가 된다(O6에서 확인).

### 6.2 호출별 환경(J15)

- 모든 명령에 `io.env = {...config.env}`를 넘긴다. 서비스 프로세스의 `process.env`는 바꾸지 않는다.
- 이를 위해 `runWorkflowCommand`가 `start-host-service` 외의 라우팅 명령에서도 `io.env`를 쓰도록 바꾼다. 기본값은 `process.env`이므로 CLI 동작은 바뀌지 않는다(command.mjs:117).
- `ARC_BRIDGE_CHILD`는 `config.env`에 넣지 않는다(화이트리스트 밖).
- MCP 서버 프로세스 안에서 런타임이 실행하는 모든 외부 명령 탐색과 자식 env는 `io.env`를 쓴다. 플랫폼 CLI뿐 아니라 호스트 서비스(Playwright)의 `npm root -g`, 실행기 env, preflight도 포함한다(D-Review #2, O8). CLI 경로에서는 `io.env`가 없으므로 기존처럼 `process.env`를 쓴다.

### 6.3 동시성(J14)

- 서버는 호출을 직렬화하지 않는다. 작업 기록 보호는 런타임 파일 잠금(lib/runtime/store.mjs:26-28)이 맡는다.
- 런타임은 `process.chdir`와 `process.exit`를 쓰지 않는다. 확인 범위는 lib/runtime 전체이며, 예외는 별도 프로세스 템플릿인 host-service.mjs:28-44와 role-supervisor.mjs:1049다.

### 6.4 transport(J3, J49)

- fastmcp `httpStream`을 쓴다. 설정은 `endpoint:"/mcp"`, `sseEndpoint:null`, `stateless:true`, `host:"127.0.0.1"`, `port:config.port`다. 옵션의 실제 이름은 고정한 fastmcp 버전의 API로 plan에서 확인한다.
- stateless를 쓰는 이유: 업그레이드로 재시작한 뒤에도 클라이언트가 세션 복구 없이 계속 호출할 수 있다.
- `/arc/status`는 fastmcp가 쓰는 같은 HTTP 서버에 라우트로 추가한다. fastmcp가 사용자 라우트를 지원하지 않으면 같은 포트에서 요청을 앞단 분기한다. 방법은 plan에서 정하며, 두 방법 모두 §5.4 인증과 §5.5 응답 계약을 그대로 지킨다.

- **인증 앞단 게이트(OJ-2):** fastmcp 4.30.26의 HTTP 처리기는 `authenticate`와 사용자 라우트보다 먼저 `OPTIONS`(204), `GET /ping`(200 `pong`), 일부 `DELETE /mcp`(405)에 응답한다(T5 실측). §5.4의 "모든 요청 인증"을 지키기 위해 서버는 시작 후 같은 포트의 Node HTTP 서버 `request` 리스너를 감싸, 모든 요청이 먼저 §5.4 검사(Host, Origin, Bearer)를 통과한 뒤에만 fastmcp 처리기로 넘어가게 한다. 별도 포트나 프록시는 쓰지 않는다. 리스너를 감쌀 수 없으면 서버는 시작에 실패한다(fail closed).

### 6.5 로그(J55)

- 위치는 `~/.arc/mcp/logs/server.log`이고, 1 MiB를 넘으면 `server.log.1` 하나로 회전한다.
- 기록 대상: 시작과 종료, 서버 오류 code, 인증 거부 횟수.
- 기록하지 않는 것: 입력, 결과, `cwd`, 토큰.

### 6.6 호스트 샌드박스와의 관계(D-Sandbox)

- 서버는 사용자 계정 권한으로, 호스트 클라이언트의 샌드박스 밖에서 실행된다. 그래서 샌드박스가 걸린 호스트(예: Codex workspace-write, Gemini seatbelt)에서는 CLI 경로가 `host_sandbox_blocked`로 막히는 작업이 MCP 경로로는 진행될 수 있다(lib/runtime/role-dispatch-policy.mjs:91, lib/runtime/role-routing.mjs:458).
- 사용자 결정(D-Sandbox, "A. 승인."): 이 차이를 허용한다. MCP를 켜는 행위를 사용자의 승인으로 본다.
- 고지 위치 3곳:
  - TUI 켜기 확인 [C-on](§9.2): "MCP calls run outside the host CLI sandbox with your user permissions."
  - Orchestrator 안내 `## Runtime invocation path`(§11): MCP 경로는 호스트 샌드박스 승인 절차를 거치지 않는다는 사실.
  - docs/harness-operation(-ko).md "실행 지원" 절(§11).
- 런타임의 `host_sandbox_blocked` 판정 로직과 CLI 경로 동작은 바꾸지 않는다.

## 7. 설치, 업그레이드, 제거, on/off 흐름

MCP 단계는 lib/management 계층(lib/management/operations.mjs:124-185, update.mjs)에서 플랫폼 트랜잭션이 성공한 다음에 실행한다. MCP 단계가 실패해도 ARC 설치 결과 코드를 실패로 바꾸지 않고, 결과 행 `MCP: …`로 보고한다(J9, J57).

| 작업 | MCP 단계 |
|---|---|
| 설치·Configure Apply·preset 전환 | 1) 서버 파일을 `~/.arc/mcp/server/`에 §12.1 배치로 복사한다. 2) `config.json`을 생성하거나 갱신한다(`enabled`는 보존, 최초에는 `true`. `nodePath`, `env`, `homes`, `packageVersion`은 다시 기록, J45). 3) `enabled`이면 유닛을 쓰고 시작 또는 재시작한 뒤 상태를 확인하고, 설치된 플랫폼마다 등록한다. 4) `enabled:false`이면 파일과 설정만 갱신하고 서비스와 등록은 건드리지 않는다(J29) |
| 업그레이드(`upgradeInstalledTargets` 성공 후) | 설치와 같다. 서비스는 반드시 재시작한다(J10) |
| 플랫폼 하나 제거 | 그 플랫폼의 등록을 제거하고(ARC 소유일 때만), `homes`와 `registrations`를 갱신한 뒤 재시작한다 |
| 마지막 플랫폼 제거 또는 Everything | 모든 등록 제거, 서비스 중지·해제, 유닛 파일 삭제, `~/.arc/mcp` 삭제, `~/.arc`가 비어 있으면 삭제 |
| TUI On | §5.8 |
| TUI Off | §5.8. 결과는 플랫폼별 실제 상태로 표시한다(J28) |
| `npm uninstall -g`만 실행 | 아무 동작 없음. 서버는 `~/.arc/mcp/server` 사본과 홈 런타임으로 계속 동작하며, 홈도 남아 있으므로 일관된다. 문서에 "`arc` → Uninstall로 제거"를 안내한다(J43) |

- MCP 단계의 부분 실패는 플랫폼별 `registrations` 상태로 남기고, 다음 MCP 단계가 다시 맞춘다.
- 서비스 상태를 알 수 없으면(명령 실패 등) 결과 행에 실제 명령, 종료 코드, 경로를 보고한다. 이후 진행은 사용자 판단에 맡긴다.

## 8. 하위 세션 격리

| 대상 | 조치 | 근거 |
|---|---|---|
| Claude bridge 자식 | `buildClaudeArgs`가 `--strict-mcp-config`를 항상 붙인다. 현재는 G6가 strict일 때만 붙는다(J20) | lib/runtime/role-bridge-args.mjs:233. `--tools` 목록 제한(:223)은 유지 |
| Codex bridge 자식 | `buildCodexArgs`에 `-c mcp_servers.arc.enabled=false`를 붙인다. 등록되지 않은 상태에서 이 override가 오류를 내는지는 O3에서 확인한다. 오류를 내면 `<codexHome>/config.toml`에 `[mcp_servers.arc]` 표가 있을 때만 붙인다(J53) | role-bridge-args.mjs:287-311 |
| Gemini bridge 자식 | 변경 없음 | lib/runtime/gemini-stream.mjs:6 `--allowed-mcp-server-names __arc_none__` |
| Grok bridge 자식 | D-Grok. 기본은 미등록. O4에서 쓰기 역할 자식의 도구 거부 규칙(`MCPTool(arc__*)` 형태)이 차단을 입증한 경우에만 등록하고 grok-stream에 규칙을 추가한다 | lib/runtime/grok-stream.mjs:17, 24 |
| Claude native 하위 역할 | 변경 없음. 프로필의 `tools:` 허용 목록에 ARC MCP 도구가 없다(O5) | claude/agents/arc-*.md:6 |
| Codex·Gemini·Grok native 하위 역할 | role-policy 계약 `mcp.specialists-deny`로 금지한다(프롬프트 수준, J22) | §11 |
| 관찰 검증 | 변경 없음. Claude 자식에 `mcp__` 도구가 보이면 실패로 판정 | lib/runtime/role-observe.mjs:104 |

## 9. TUI

### 9.1 진입과 시각 언어(D-Layout, J30–J33)

- home 메뉴는 Configure, Status, MCP, Uninstall, Exit 순서다(lib/tui/app.mjs:13에 `{id:'mcp',label:'MCP'}` 추가).
- home 상태 줄 [D]는 wordmark 아래 `info` 첫 행이다.
- 전용 화면은 `ui.menu('MCP Server', ['Server'], {backRow:true, info, refreshMs:1000, onHorizontal, …})`로 그린다(lib/tui/interface.mjs:37).
- 폴링은 화면 모듈의 1초 타이머가 `/arc/status`(timeout 800ms)를 조회해 캐시를 갱신하고, `info` 함수가 캐시를 그린다. 이 구조로 갱신할 수 없을 때만 interface.mjs·terminal.mjs를 바꾼다.
- 시각 요소는 기존 것을 재사용한다.
  - 상태 톤: ok·warn·error·muted(lib/tui/render.mjs:61, 71)
  - 플랫폼 이름: `platformAccent`(lib/color/palette.mjs:9)
  - `< On >` 표시: `arrowValue`(render.mjs:22)
  - 확인 화면: danger 확인 패턴(app.mjs:112)
  - live 표시: braille 스피너(render.mjs:111)
- 기호 폭: `cellWidth`(render.mjs:12)는 지금 `●`(U+25CF), `○`(U+25CB), `◌`(U+25CC), `⚠`(U+26A0)를 2칸으로 센다. 이 네 문자를 1칸 문자 클래스에 추가한다(J59). 실제 터미널 표시는 O9에서 확인한다.
- 라벨은 영어다.

### 9.2 기준안(사용자 선택 배치 3, [A]–[D] 수정 요청 없음)

[A] 켜짐 — 숫자, 포트, 버전은 예시
```
⠹ MCP Server                                    live · 1s
──────────────────────────────────────
> Server              < On >
  Address             127.0.0.1:51790
  Health              ● Responding (3 ms)
  Version · Uptime    0.8.0 · 2h 14m

  Platform   Registered     Calls   Last call
  Claude     ● Yes            128   12s ago
  Codex      ● Yes             41   3m ago
  Gemini     ○ No               —   —
  Grok       ◌ Not supported    —   —

  Activity   In flight 1 · Last 5 min 23 · Errors 1
  Top tools  arc_status 64 · arc_record 31 · arc_prepare_dispatch 18

  Recent errors
  14:02:11  arc_run_dispatch   timeout
──────────────────────────────────────────────────────────
↑/↓ Select · ←/→ Change · Enter Continue · Esc Home
```
- 하단에 회색 고지문 "Calls that fell back to direct node calls are not counted."를 둔다.
- 오류 줄의 표시 문구는 `kind`에 따라 정한다. `client_disconnected`는 `timeout`, `runtime_error`는 `runtime error`, `server_error`는 `server error`로 표시한다.
- 사용자가 본 시안과의 차이: 포트 예시만 47321에서 51790으로 바뀌었다(J40, 사용자 승인).

[B] 꺼짐
```
MCP Server
──────────────────────────────────────
> Server              < Off >

  ⚠ MCP is off. Orchestrator uses direct node calls on every platform.
    Turn on to start the local server and register Claude, Codex, Gemini.
```
- 등록 대상 문구는 현재 설치된 플랫폼 가운데 `unsupported`가 아닌 것으로 채운다.

[C] 끄기 확인
```
Turn off MCP
──────────────────────────────────────
  Stop the local MCP server and remove its registration from:
    Claude   ~/.claude.json
    Codex    ~/.codex/config.toml
  Orchestrator will use direct node calls. Running work is not affected.

> Turn off
  Back
```
- `Turn off`는 danger 톤이다.
- 파일 목록은 `registered` 상태인 플랫폼의 실제 경로를 홈 기준으로 축약해 보여 준다. Claude는 CLI가 관리하는 사용자 범위 설정 파일 경로를 쓴다.

[C-on] 켜기 확인
```
Turn on MCP
──────────────────────────────────────
  Start the local MCP server and register it in:
    Claude   ~/.claude.json
    Codex    ~/.codex/config.toml
  MCP calls run outside the host CLI sandbox with your user permissions.

> Turn on
  Back
```
- `Turn on`은 confirm 톤이다. 파일 목록은 등록 대상 플랫폼(설치됨이고 `unsupported`가 아닌 것)의 실제 경로다.
- 샌드박스 고지 줄은 warn 톤이다(D-Sandbox).

[D] home 상태 줄
```
  MCP ● On · 23 calls in 5 min
> Configure
  Status
  MCP
  Uninstall
  Exit
```

### 9.3 상태별 표시 규칙(J27, J48)

| 상태 | home [D] | 전용 화면 Health | 톤 |
|---|---|---|---|
| `enabled:true`, 응답 정상 | `MCP ● On · N calls in 5 min` | `● Responding (<ms> ms)` | ok |
| `enabled:true`, 무응답·인증 실패 | `MCP ● Not responding` | `● Not responding — <reason>`(`connection_refused`, `timeout`, `unauthorized`) | error |
| `enabled:false` | `MCP ⚠ Off` | [B] | warn |
| 설정 없음(MCP 단계 미실행·실패) | `MCP ◌ Not set up` | `◌ Not set up — run Configure` | warn |

- 플랫폼 행의 매핑은 다음과 같다.

| state | 표시 | 톤 |
|---|---|---|
| `registered` | `● Yes` | ok |
| `not_registered`, `not_installed` | `○ No` | muted |
| `unsupported` | `◌ Not supported` | warn |
| `user_entry` | `◌ User entry` | warn |
| `failed` | `● Failed` | error |

- 응답이 없을 때 `Calls`와 `Last call`은 `—`로 표시한다.
- 경고 3종(J27): 끄기 전 확인 [C](danger), 꺼진 상태의 경고색 상시 표시, 켜기 전 수정 파일과 샌드박스 고지 [C-on].
- ARC가 설치된 플랫폼이 없으면 MCP 화면은 "Install ARC with Configure first."만 보여 주고 토글을 비활성화한다.
- TUI는 `~/.arc/mcp/config.json`과 `~/.arc/mcp/token`을 읽어 주소와 토큰을 얻는다(`lib/mcp/status-client.mjs`).

## 10. `arc watch`(D-Watch, J35–J39)

- 인식 기준
  - Claude: tool_use `name`이 `mcp__arc__arc_` 접두어로 시작하는 경우(normalize-claude.mjs:275-283 분기 앞에 추가).
  - Codex: `McpToolCall`에서 `server==='arc'`이고 `tool`이 `arc_` 접두어로 시작하는 경우(normalize-codex.mjs:190).
- 이벤트 형태: `emit('tool', {tool:'arc', text})`. 렌더는 기존 `tool`+`text` 경로(lib/watch/render.mjs:64)를 쓰므로 render.mjs·labels.mjs는 바꾸지 않는다.
- `text` 만들기
  - `<command>`(도구명에서 `arc_`를 떼고 `_`를 `-`로 바꾼 것. `handoff_record_write`는 `handoff-record write`, `handoff_record_save_revision`은 `handoff-record save-revision`)
  - 다음 키를 순서대로 ` · key value`로 붙인다.

| 키 | 출처 |
|---|---|
| `platform` | 인자 |
| `workflow` | 인자 |
| `slug` | 인자 |
| `role` | `input.role` |
| `task` | `input.taskId` |
| `request` | `input.requestId` |
| `dispatch` | `input.dispatchId` |
| `event` | `input.event` |
| `name` | `input.name` |
| `revision` | `input.expectedRevision` |

  - 값은 문자열 또는 정수만 받는다. 문자열은 `^[A-Za-z0-9._:-]{1,64}$`에 맞을 때만 쓴다.
  - 그 밖의 키(`brief`, `content`, `allowedPaths`, `toolAccess`, `planRef`, `approvalRef`, `dispatches`, `sourcePath`, `contentHash`, `cwd`, `waitMs` 등)는 표시하지 않는다.
  - 완성된 `text`에 `maskSecrets`·`sanitizeText`(lib/watch/policy.mjs:3-27)를 적용하고, `clipCodePoints`(:43)로 200자에서 자른다.
- Codex `arguments`가 문자열이면 `JSON.parse`하고, 실패하면 명령만 표시한다. 객체이면 그대로 쓴다(O10).
- 결과는 표시하지 않는다. 실패는 기존 `tool_failed`로 드러난다(normalize-claude.mjs:204-206).
- 비-arc MCP 호출의 인자·결과 숨김은 유지한다(tests/node/watch-normalize-codex.test.mjs:179).
- CLI 경로의 `command` 표시는 변경하지 않는다(normalize-claude.mjs:247-249).
- 표시 예시(값은 예시):
  `arc prepare-dispatch · platform codex · workflow mcp-server-20261214 · role arc_implementer · task T3`

## 11. 안내 문서와 역할 정책

- `shared/skill/references/coordination-common.md`: `## Instruction and input provenance`(:99-103) 다음에 `<a id="coordination-runtime-invocation-path"></a>` `## Runtime invocation path` 섹션을 새로 둔다(J46). 내용은 §5.2 규칙 1–4, handoff 예비 순서, 도구명과 CLI 명령 대응표(§5.1), §6.6 샌드박스 고지이며 영어로 쓴다.
- `claude|codex|gemini|grok/skill/references/coordination.md`: 같은 anchor의 "Shared text for this section" 스텁을 추가한다(기존 형식 claude/skill/references/coordination.md:75-78).
- 다음 파일은 CLI 명령을 안내하는 위치에 "Prefer the MCP path under [Runtime invocation path](…)." 한 줄을 추가하고, CLI 예시는 유지한다.
  - `shared/skill/references/cooperative-cli.md`(:214 근처 첫 CLI 안내)
  - `shared/skill/references/git-recovery-common.md`(:13, :15)
  - `shared/skill/references/handoff-common.md`(:60, :148)
  - `shared/skill/references/planning-common.md`(:281)
  - 플랫폼별 `skill/references/worktree-creation.md`(:6)
- `lib/policy/role-policy.json`: 새 계약을 추가한다(J22). 기존 계약 형식(:63-97)을 따른다.
  - `id: "mcp.specialists-deny"`
  - `roles`: 전문 역할 6개
  - `effect: "deny"`, `operations: ["arc-mcp-call"]`, `evidence: ["role-contract"]`, `authority: "orchestrator"`
  - `controls`: 4개 플랫폼 모두 `"prompt"`
  - `text`: "Specialists MUST NOT call ARC MCP tools (`arc_*` on server `arc`); return runtime needs to Orchestrator."
- 계약을 추가한 뒤 `npm run update:role-policy`로 관리 섹션을 다시 만들고, `node scripts/update-runtime-assets.mjs`로 `shared/skill/runtime/role-policy.json`을 다시 만든다(scripts/update-runtime-assets.mjs:20-22).
- README.md·README-ko.md: 설치 항목에 MCP 서버, "ARC 관리" 표에 `arc` → MCP, "세션 지켜보기"에 MCP 호출 표시 한 줄을 추가한다.
- docs/harness-operation.md·harness-operation-ko.md:
  - 설치 항목: `~/.arc/mcp`, 서비스, 등록, 제거
  - watch 숨김 표(:193): "단, ARC 서버 도구는 식별자 화이트리스트를 표시"를 추가
  - "실행 지원" 절: MCP 경로는 호스트 샌드박스 밖에서 사용자 권한으로 실행된다(D-Sandbox)

## 12. 패키징과 vendoring(J2)

- `package.json` `devDependencies`에 `fastmcp`와 번들러(esbuild)를 정확한 버전으로 고정한다. 작성 시점의 최신 fastmcp는 4.30.26(S1)이며, plan에서 다시 확인한다. `dependencies`는 추가하지 않는다.
- `scripts/vendor-fastmcp.mjs`(신규, `scripts/vendor-toml.mjs` 선례) 동작:
  - 설치된 devDependency를 ESM 단일 파일 `vendor/fastmcp/fastmcp.mjs`로 번들한다(platform node, target node22).
  - `vendor/fastmcp/LICENSES.txt`(번들에 포함된 패키지 전체의 라이선스 원문)와 `vendor/fastmcp/provenance.json`(패키지별 이름, 버전, 라이선스, 번들 sha256)을 만든다.
  - `--check` 모드는 drift를 실패로 처리한다.
  - devDependency 버전이 정확한 버전 형식이 아니면 실패한다.
- `package.json` `files`에 `scripts/vendor-fastmcp.mjs`를 추가한다. `vendor/`와 `lib/`는 이미 포함되어 있다.
- 서버 모듈은 `lib/mcp/`에 둔다(J51). `lib/runtime/` 밖에 두는 이유는 런타임 자산 목록 검사(scripts/update-runtime-assets.mjs:16-18)와 해시 입력(J24) 대상이 되지 않게 하기 위해서다.
- 번들이 불가능하면(네이티브 모듈, 동적 require 등. O7) 일반 `dependencies`로 바꾸지 말고 사용자 결정으로 올린다.

### 12.0 TypeScript 소스와 빌드(D-TS)

- 사용자 결정 D-TS: ARC MCP 서버 모듈은 TypeScript로 작성하고 tsc로 컴파일한다. 범위는 서버 모듈(`config`, `tools`, `server`, `activity`, `status-client`)뿐이다. 설치기·관리 단계·TUI·watch와 테스트는 기존처럼 JavaScript(`.mjs`)로 둔다.
- 소스: `src/mcp/*.mts`. 출력: `lib/mcp/*.mjs`(ESM, 커밋 대상, 직접 수정 금지). 출력 배치와 import 규칙(§12.1)은 그대로이며, 설치 사본과 TUI 등 JS 사용처는 바뀌지 않는다.
- 도구: `package.json` `devDependencies`에 `typescript` 7.0.2, `@types/node` 22.20.8을 정확한 버전으로 둔다(작성 시점 최신, 2026-12-14 확인). `dependencies`는 추가하지 않는다.
- 설정: `tsconfig.mcp.json`(`strict: true`, `module`/`moduleResolution`: `nodenext`, `target`: `es2023`, `rootDir`: `src/mcp`, `outDir`: `lib/mcp`, `types`: `["node"]`, 선언 파일 미생성).
- 번들 타입: `vendor/fastmcp/fastmcp.mjs`는 JS 번들이므로 `src/mcp/fastmcp.d.mts` 같은 최소 선언(사용하는 API만)을 둔다. 번들 생성 방식(§12)은 바꾸지 않는다.
- `scripts/build-mcp.mjs [--root <dir>] [--check]`: 설치된 devDependency의 tsc로 `src/mcp`를 컴파일한다. 출력은 결정적이어야 한다. `--check`는 임시 디렉터리에 컴파일해 `lib/mcp/*.mjs`와 바이트 단위로 비교하고, 다르거나 `lib/mcp`에 소스 없는 `.mjs`가 있거나 버전이 정확한 버전이 아니면 실패(stderr에 `mcp build` 포함)한다. 타입 오류도 실패다.
- `package.json` `files`에 `scripts/build-mcp.mjs`를 추가한다. `src/`와 `tsconfig.mcp.json`은 배포하지 않는다(배포물은 `lib/mcp` 출력).

### 12.1 설치 사본 배치(B1)

- `lib/mcp/server.mjs`는 번들을 패키지 상대 경로 `../../vendor/fastmcp/fastmcp.mjs`로 import한다.
- MCP 단계는 패키지 상대 배치를 그대로 유지해 복사한다.
  - `<pkg>/lib/mcp/*.mjs` → `~/.arc/mcp/server/lib/mcp/`
  - `<pkg>/vendor/fastmcp/*` → `~/.arc/mcp/server/vendor/fastmcp/`
- 서버 진입 파일은 `~/.arc/mcp/server/lib/mcp/server.mjs`다. 같은 import 경로가 패키지 안과 설치 사본에서 모두 맞는다.
- `lib/mcp/*.mjs`는 `lib/mcp/`와 `vendor/fastmcp/` 밖의 패키지 모듈을 import하지 않는다(설치 사본이 패키지 없이 동작해야 하므로). TUI가 쓰는 `status-client.mjs`도 같은 규칙을 따른다.
- 복사는 임시 디렉터리에 쓴 뒤 rename으로 교체한다. 교체 후 서비스를 재시작한다.

## 13. 파일·계약 변경 표

| 대상 | 표시 | 이유 |
|---|---|---|
| lib/runtime/command.mjs | 변경 | 모든 라우팅 명령에 `io.env`(§6.2). CLI 기본값 유지 |
| lib/runtime/cli.mjs | 변경 없음 | 진입점과 export 유지 |
| lib/runtime/role-bridge-args.mjs | 변경 | §8 Claude 상시 strict, Codex override |
| lib/runtime/grok-stream.mjs | O4가 차단을 입증하면 변경, 아니면 변경 없음 | D-Grok |
| lib/runtime/gemini-stream.mjs | 변경 없음 | 이미 차단 |
| lib/runtime/role-observe.mjs | 변경 없음 | 기존 검증을 가드로 사용 |
| lib/runtime/role-routing.mjs, role-dispatch-policy.mjs | 변경 없음 | 샌드박스 판정 유지(D-Sandbox) |
| lib/runtime/store.mjs 외 나머지 runtime 모듈 | 변경 없음 | 의미 재사용 |
| lib/installer/runtime-assets.mjs | 변경 없음 | `lib/mcp`는 runtime 밖(J24) |
| shared/skill/runtime/*.mjs | 변경(재생성) | command.mjs, role-bridge-args.mjs 사본. O4로 grok-stream.mjs가 바뀌면 그 사본도 포함 |
| shared/skill/runtime/role-policy.json | 변경(재생성) | 정책 사본 |
| shared/skill/runtime/bootstrap.mjs의 모듈 목록 | 변경 없음 | 모듈 추가 없음 |
| src/mcp/server.mts, tools.mts, activity.mts, config.mts, status-client.mts, fastmcp.d.mts | 신규 | 서버 모듈 TypeScript 소스(D-TS) |
| lib/mcp/server.mjs, tools.mjs, activity.mjs, config.mjs, status-client.mjs | 신규(생성물) | `scripts/build-mcp.mjs`가 만드는 컴파일 출력. 서버, 도구 16개, 집계, 설정 읽기, TUI용 상태 조회 클라이언트 |
| tsconfig.mcp.json, scripts/build-mcp.mjs | 신규 | §12.0 |
| lib/management/mcp.mjs | 신규 | MCP 단계(ensure, enable, disable, removePlatform, removeAll) |
| lib/installer/mcp-service.mjs | 신규 | launchd/systemd 유닛 렌더링, 실행기 주입 |
| lib/installer/mcp-registration.mjs | 신규 | §5.6 플랫폼별 등록·해제·소유 판정 |
| lib/installer/global-config.mjs | 변경 | Codex `[mcp_servers.arc]` 검증 편집 함수 추가 |
| lib/management/operations.mjs | 변경 | install/preset/uninstall/composite 후 MCP 단계 호출, 결과 행 |
| lib/management/update.mjs | 변경 | 업그레이드 후 MCP 단계 |
| lib/installer/install.mjs, plan.mjs, transaction.mjs, upgrade.mjs, uninstall.mjs | 변경 없음 | 플랫폼 트랜잭션은 그대로. MCP 단계는 management 계층(사용자 승인한 위치 정정) |
| lib/platforms/claude.mjs, codex.mjs, gemini.mjs, grok.mjs | 변경 | 디스크립터에 `mcp` 필드(등록 방법, 설정 파일, 최소 버전, 지원 여부) |
| lib/tui/app.mjs | 변경 | home `MCP` 항목, 상태 줄 [D] |
| lib/tui/mcp.mjs | 신규 | 전용 화면 [A]–[C-on], 폴링 |
| lib/tui/render.mjs | 변경 | `cellWidth`에 ●○◌⚠(J59) |
| lib/tui/interface.mjs, terminal.mjs | 변경 없음 | `refreshMs`·`renderBody` 사용. 불가능하다고 판명될 때만 변경 |
| lib/tui/mode.mjs | 변경 없음 | Status 확장 미채택 |
| lib/color/palette.mjs | 변경 없음 | 재사용 |
| lib/cli/root.mjs, bin/arc.mjs, install.command | 변경 없음 | 진입점 유지 |
| scripts/postinstall.mjs, lib/cli/postinstall.mjs | 변경 없음 | 설치는 `arc` 설치기에서 |
| scripts/check-installer-parity.mjs | 변경 없음 | 레거시 이관 원장 |
| lib/watch/normalize-claude.mjs, normalize-codex.mjs | 변경 | §10 |
| lib/watch/render.mjs, labels.mjs, policy.mjs, 그 외 watch 모듈 | 변경 없음 | 기존 `tool`+`text` 렌더와 마스킹 재사용 |
| shared/skill/references/coordination-common.md | 변경 | 규칙 섹션 신설 |
| claude/codex/gemini/grok `skill/references/coordination.md` | 변경 | 스텁 추가 |
| shared/skill/references/cooperative-cli.md, git-recovery-common.md, handoff-common.md, planning-common.md | 변경 | 참조 한 줄 |
| claude/codex/gemini/grok `skill/references/worktree-creation.md` | 변경 | :6 참조 한 줄 |
| lib/policy/role-policy.json | 변경 | `mcp.specialists-deny` |
| 정책 관리 섹션 생성 산출물(`update:role-policy` 대상 파일 전체) | 변경(재생성) | 위 계약 반영 |
| claude/agents/*.md 허용 목록 | 변경 없음 | 관리 섹션 재생성 외에는 수정 없음(O5) |
| vendor/fastmcp/ | 신규 | 번들, LICENSES.txt, provenance.json |
| vendor/toml/ | 변경 없음 | 무관 |
| scripts/vendor-fastmcp.mjs | 신규 | §12 |
| package.json | 변경 | devDependencies(fastmcp, esbuild, typescript, @types/node), files |
| MANIFEST.sha256 | 변경(재생성) | 배포 파일 변경 |
| README.md, README-ko.md, docs/harness-operation.md, docs/harness-operation-ko.md | 변경 | §11 |
| tests/node/* | 변경과 신규 | §14 |
| 사용자 시스템: `~/.arc/mcp/`, LaunchAgent/systemd 유닛, 플랫폼 설정 4종 | 런타임 시 변경 | §5, §7 |

## 14. 검사

전체 테스트 묶음 실행 여부는 이 문서에서 정하지 않는다.

신규 대상 테스트(tests/node)
- T-1 `mcp-tools.test.mjs`: 16개 도구마다 같은 입력을 서버 처리기와 `runWorkflowCommand` 직접 호출에 넣고 `exitCode`와 `result`가 같은지 확인. `arc_observe` `waitMs>0` 거부 형태, `isError` 조건(서버 오류 code 5종) 포함.
- T-2 `mcp-env.test.mjs`: 최소 PATH env의 서비스 프로세스를 모의하고 `config.env`가 `io.env`로 주입되어 CLI를 찾는지. `process.env`가 바뀌지 않는지.
- T-3 `mcp-auth.test.mjs`: 토큰 없음·불일치·비-loopback Origin·잘못된 Host 거부, 정상 토큰 허용.
- T-4 `mcp-activity.test.mjs`: 집계 항목, 5분 창, `recentErrors` 분류와 개수, 입력·경로 비저장.
- T-5 `mcp-service.test.mjs`: plist와 unit 렌더링(진입 파일 경로 §12.1 포함), 시작·재시작·해제 명령열(실행기 주입), `service_manager_unavailable`, `health_timeout`, 포트 대체와 기존 포트 유지.
- T-6 `mcp-registration.test.mjs`: 4개 플랫폼 등록·해제 렌더링, ARC URL 정규식 소유 판정, 사용자 항목 보존(`user_entry`), 편집 검증 실패, 최소 버전 미달, Grok `unsupported`.
- T-7 `mcp-lifecycle.test.mjs`: 설치→업그레이드(재시작, `enabled:false` 유지)→플랫폼 제거→마지막 제거(전체 삭제). on/off 트랜잭션과 부분 실패 표시. MCP 단계 실패가 설치 코드를 바꾸지 않는지. 설치 사본이 패키지 없이 import되는지(§12.1).
- T-8 `tui-mcp.test.mjs`: [A]–[D]와 [C-on] 렌더링, §9.3 상태별 표시와 톤, 작은 터미널 축약, 1초 갱신 시 캐시 사용, ●○◌⚠ 폭.
- T-9 watch: tests/node/watch-normalize-claude.test.mjs, watch-normalize-codex.test.mjs에 arc 인식, 화이트리스트, 제외 키 비표시, 비식별자 생략, 마스킹, Codex `arguments` 문자열·객체 처리, 비-arc 숨김 유지(:179 분리) 사례 추가.

기존 대상 테스트(영향받는 것만)
- tests/node/role-bridge-args.test.mjs(§8 인자)
- runtime-cli.test.mjs, runtime-installed-entry.test.mjs(`io.env`)
- runtime-assets.test.mjs(재생성 산출물)
- install.test.mjs, upgrade-cli.test.mjs, uninstall.test.mjs, gemini-install.test.mjs, grok-install.test.mjs, installed-layout-golden.test.mjs(MCP 단계가 주입 실행기로 동작할 때 결과 행만 추가되는지)
- cli-pty.test.mjs, cli.test.mjs(home 메뉴 항목)
- cooperative-cli-examples.test.mjs(문서 예시)
- watch-watcher.test.mjs(McpToolCall 사례가 있는 경우)

검사 스크립트
- `npm run check:role-policy`
- `node scripts/update-runtime-assets.mjs --check`
- `node scripts/vendor-fastmcp.mjs --check`
- `node scripts/build-mcp.mjs --check`
- `npm run check:manifest`

실측(D-Measure: 이 PC에 설치되고 로그인된 플랫폼만. 나머지는 "미확인"으로 기록)
- O1: 플랫폼별 HTTP MCP 등록과 `arc_status` 실제 호출, 최소 버전, Codex rmcp 플래그 필요 여부.
- O2: `routing-status`, `prepare-dispatch`, `start-host-service`의 최악 소요 시간(45초 기준) → `CLI_ONLY_COMMANDS` 결정.
- O3: `codex exec -c mcp_servers.arc.enabled=false`의 적용 여부, 그리고 미등록 상태에서 오류가 나는지.
- O4: Grok 쓰기 역할 자식에서 도구 거부 규칙의 차단 효과 → D-Grok 판정.
- O5: Claude native 프로필 `tools:`가 MCP 도구 상속을 막는지.
- O6: 같은 프로세스에서 홈별 런타임 사본이 분리되는지, bootstrap 식별값이 CLI와 같은지.
- O7: fastmcp 번들 가능 여부, 전이 의존성 라이선스, 네이티브 모듈, 옵션 실제 이름과 사용자 라우트 지원.
- O8: launchd 최소 env에서 기록된 PATH로 CLI를 찾는지.
- O9: 실제 터미널에서 ●○◌⚠ 폭과 1초 갱신 깜빡임.
- O10: 실제 세션 기록의 Claude tool_use 이름과 `input` 구조, Codex `McpToolCall.arguments` 형태.
- O11: 등록 후 각 클라이언트가 stateless 서버 재시작(업그레이드)을 넘어 호출을 이어 가는지.

## 15. 수용 기준

- AC-1: 설치 후 `enabled:true`이면 서비스가 실행 중이고, `/arc/status`가 200을 돌려주며, 설치된 지원 플랫폼이 `registered`다. 실측 플랫폼 한정이고 나머지는 T-5·T-6으로 판정한다.
- AC-2: T-1에서 16개 도구 모두 CLI와 `exitCode`·`result`가 같다(장시간 observe 거부 제외).
- AC-3: 서버를 멈추면 Orchestrator 안내 규칙에 따라 CLI 경로로 같은 명령이 성공한다. 문서 규칙과 T-1의 서버 오류 형태로 판정한다.
- AC-4: Claude·Codex bridge 자식 인자에 §8 조치가 들어 있다(role-bridge-args 테스트). O3·O5 실측 결과가 기록되어 있다.
- AC-5: Grok은 O4가 입증되지 않으면 `unsupported`로 남는다.
- AC-6: 업그레이드 후 서비스가 재시작되고, `enabled:false`는 유지된다(T-7).
- AC-7: TUI Off는 등록 제거와 서비스 중지를 실행하고 [C] 확인을 거친다. On은 [C-on]으로 수정 파일과 샌드박스 고지를 보여 준다. 표시는 §9.3을 따른다(T-8).
- AC-8: 마지막 제거 후 `~/.arc/mcp`, 유닛 파일, ARC 소유 등록이 남지 않는다. 사용자 항목은 남는다(T-7).
- AC-9: watch가 ARC MCP 호출을 §10 형식으로 표시하고, 제외 키는 표시하지 않는다(T-9).
- AC-10: §14의 검사 스크립트 5종이 통과한다.
- AC-12: `arc_status`는 기본 요약 보기에서 위 키만 돌려주고 `view:"full"`이면 CLI 결과와 같다. 이 저장소의 실제 워크플로 상태로 요약 결과 JSON이 100,000자 이하다(D-StatusView).
- AC-11: 서버 모듈은 `src/mcp/*.mts`에서 tsc로 생성되며 `node scripts/build-mcp.mjs --check`가 통과한다. 토큰 없는 `OPTIONS`, `GET /ping`, `DELETE /mcp` 요청도 401 또는 403으로 거부된다(OJ-2).

## 16. 결정 기록

### 사용자 결정

| ID | 결정 | 선택 | 기각 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D1 | 호출 주체 | 각 플랫폼 호스트 Orchestrator가 localhost MCP 호출 | 하위 역할 호출(격리 원칙과 충돌) | §8 격리, §5.2 규칙 |
| D2 | 스택 | Node + TS fastmcp vendor 번들 | Python fastmcp(Python 3.11+ 요구, 두 언어), 자체 구현(지정 스택과 다름, 규격 추적 부담) | §12, 의존성 0 원칙의 예외 |
| D3 | 연결 불가 시 | MCP 우선, CLI 예비 유지 | MCP 전용(서버 장애가 ARC 전체 정지로 이어짐) | §5.2, 문서의 CLI 예시 유지 |
| D4 | 서버 수 | 계정당 1개가 모든 플랫폼 담당 | 홈별 서버(포트·프로세스 증가) | §6.1 `platform` 인자, `homes` 맵 |
| D-LongWait | 긴 대기 | CLI 유지 | MCP 반복 호출(Orchestrator 턴·토큰 증가) | §5.1 거부 형태, `CLI_ONLY_COMMANDS` |
| D-Grok | Grok | 자식 차단 미입증 시 미등록 | 프롬프트 수준 금지만 두고 등록(위험 수용), 자식 `GROK_HOME` 분리(복잡, 인증 이관) | §5.6, §8 |
| D-Measure | 실측 범위 | 로그인된 플랫폼만, 나머지 미확인 | 4개 전부(로그인 필요) | §14 |
| D-Sec4 | 경로 규칙과 확인 방법 | 섹션 4 원안 | - | §5.2, §11, §14 |
| D-Target | 작업 위치 | 관리형 worktree(`feat/mcp-server`, `.claude/worktrees/mcp-server`) | 새 브랜치, 현재 checkout | 저장·구현 위치 |
| D-TUI | TUI | on/off + 실시간 상태 | - | §9 |
| D-Off | 끄기 의미 | 서비스 중지 + 등록 제거 | 서비스만 중지(매 호출 헛걸음, 시작 경고) | §5.8, §7 |
| D-Warn | 경고 | 표시 | - | J27 |
| D-Status | 화면 내용 | 서버 상태 + 사용 현황 | 서버 상태만("실시간" 의미 약함) | §5.5 집계 계약 |
| D-Layout | 배치 | home `MCP` + 전용 화면 + home 상태 줄, [A]–[D] 수정 없음(브라우저 시안 확인) | 전용 화면만(home에서 안 보임), Status 확장(공간 부족, 의미 변경) | §9 |
| D-Watch | watch | ARC MCP 호출 인자 표시 | 도구 이름만(인자 안 보임) | §10 |
| D-Sandbox | 호스트 샌드박스 | 차이를 허용하고 켜기 확인·문서에 고지(사용자 "A. 승인.") | 샌드박스 세션은 CLI만(공통 진입점 목적 약화, 호스트가 샌드박스 여부를 항상 알 수 없음) | §6.6, §9.2 [C-on], §11 |
| D-StatusView | `arc_status` 결과 크기 | 선택 인자 `view`(`summary` 기본, `full`), 요약은 MCP 서버에서 계산(사용자, 2026-12-14) | 그대로 유지(호스트 출력 한도 초과), 런타임 `status`에 요약 추가(CLI 계약 변경) | §5.1, AC-12 |
| D-TS | 서버 코드 언어 | `src/mcp/*.mts`를 tsc로 컴파일해 `lib/mcp/*.mjs` 생성·커밋, 범위는 서버 모듈만(사용자, 2026-12-14) | `.ts` 직접 실행(Node 22.18 미만과 node_modules 아래에서 실행 불가), MCP 관련 새 코드 전부(JS 모듈 사이에 출력물 혼재, 범위 증가) | §12.0, §13, AC-11 |
| D-Review2 | 최종 Reviewer 재확인 지적 | 사용자, 2026-12-15: N1 systemctl 실행 env에 `XDG_RUNTIME_DIR`·`DBUS_SESSION_BUS_ADDRESS` 추가, N2 재시작 전 `launchctl enable`, Q1 Claude 버전과 무관하게 등록(stdin 실패 시 `--header` 예비 경로), Q2 대소문자만 다른 Authorization 헤더 정리 | 최소 버전 상향(Q1), 미수정 | §5.6, §5.7 |
| D-Review | 최종 Reviewer 지적 6건 | 전부 수정(사용자, 2026-12-15): #1 Off 지속(launchd disable), #2 런타임 호스트 서비스 경로의 `io.env`, #3 env 허용 목록에 네트워크·인증 변수 추가, #4 재시작 때 유닛 정의 재로드, #5 ARC 소유 항목의 사용자 키 보존, #6 토큰 argv 제외와 설정 파일 0600. #3과 #6의 구체 방식은 Orchestrator가 정함 | 문서 고지만(#3–#6) | §5.3, §5.4, §5.6, §5.7, §6.2 |
| D-Fix | spec 단계 정정 | MCP 단계를 lib/management에 둠, 포트 예시 51790, 플랫폼 coordination.md 스텁·role-policy 사본 재생성 추가(사용자 승인) | start summary의 lib/installer 트랜잭션 변경 | §7, §13 |

### Architect 판단(주요)

| ID | 결정 | 선택 | 기각 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| J1/J11 | 도구 형태 | 16개 1:1, `arc_<command>`, 공통 입력 골격 | 범용 단일 도구(스키마 의미 약함), 일부만 노출(공통 진입점 목적 약화) | §5.1 |
| J2 | 의존성 포함 | 단일 파일 번들 | `dependencies` 전환(정책 변경), node_modules 복사(배포 크기·무결성) | §12. 번들 불가 시 사용자 결정 |
| J5/J6 | 런타임 선택 | 호출 플랫폼 홈의 런타임 import, 설치 시 홈 맵 기록 | 서버 자체 사본(식별값 불일치, bootstrap.mjs:19-20) | §6.1 |
| J7/J51 | 위치 | 패키지 `lib/mcp/`, 설치 사본 `~/.arc/mcp/server/` | `lib/runtime/`(자산 검사·해시 대상이 됨), npm 전역 폴더 직접 실행(npm 제거·업그레이드에 취약) | §12, §7 |
| J8/J54 | 서비스 | `dev.arc.mcp` LaunchAgent, `arc-mcp.service` user unit | 수동 실행(자동 시작 요구 위반) | §5.7 |
| J9/J57 | 실패 처리 | MCP 단계 실패는 설치 실패가 아님, 결과 행 | 설치 전체 실패(CLI 예비가 있어 과함) | §7 |
| J10/J58 | 재시작 | 런타임을 바꾸는 모든 작업 후 재시작 | 파일 감시 재로딩(복잡) | §6.1 |
| J12/J50 | `isError` | 서버 오류만. runtime exit 1은 결과 | runtime exit 1도 `isError`(CLI와 의미 불일치, 불필요한 예비 전환) | §5.1 |
| J14 | 동시성 | 직렬화 없음 | 서버 큐(처리량 저하, CLI와 의미 차이) | §6.3 |
| J15/J41 | env | 화이트리스트 기록 후 호출별 주입 | 서비스 env 사용(최소 PATH로 CLI 탐색 실패) | §5.3, §6.2 |
| J17/J18/J60 | 장시간 명령 | `waitMs>0` 거부, 실측으로 목록 확장 | 서버가 `waitMs` 축소(의미 변경을 숨김) | §5.1 |
| J19 | 끊김 처리 | mutation 재전송 금지, 상태 확인 | 자동 재시도(중복 기록) | §5.2 |
| J20/J53 | bridge 격리 | Claude strict 상시, Codex `enabled=false` override(조건은 O3) | `--ignore-user-config`(`--trust` 충돌, 사용자 설정 전체 무시) | §8 |
| J22 | native 하위 역할 | role-policy 프롬프트 계약 | 플랫폼별 설정 차단(Codex·Gemini·Grok 수단 미확인) | §11 |
| J23 | 인증 | Bearer 토큰 + Origin·Host 검사 | 무인증(브라우저·DNS rebinding 노출) | §5.4 |
| J24 | 해시 입력 | MCP 파일 제외 | 포함(런타임 식별값 변동) | §12 |
| J25 | Grok 호스트 | 호환 스캔으로 보이는 `arc` 허용 | 차단(의도된 호출자까지 막음) | §5.6 |
| J26 | plan 분할 | 기본 1개, 최대 4개(`docs/superpowers/plans/2026-12-14-arc-mcp-server-<part>.md`) | - | plan 단계 |
| J27/J48 | 경고·표시 | 3종 경고, §9.3 상태 표 | 끄기 확인만 | §9 |
| J28/J29 | on/off | 트랜잭션, `enabled` 보존 | 업그레이드 시 재활성화(사용자 선택 무시) | §5.8, §7 |
| J30–J33/J59 | 시각 | 영어 라벨, 1초 폴링, 기호 4종, `cellWidth` 확장, 상위 3개 | 한국어 TUI(기존과 불일치), 기존 1칸 문자로 대체(시안과 다름) | §9 |
| J34/J42 | 상태 계약 | 토큰 보호 `/arc/status` | MCP 도구(Orchestrator 컨텍스트 증가, 하위 노출 확대) | §5.5 |
| J35–J39 | watch | 식별자 화이트리스트, 결과 비표시, 기존 렌더 | 전체 인자 표시(비밀·긴 지시문 노출) | §10 |
| J40 | 포트 | 51790(+51791–51799), 기록된 포트 유지 | 등록 포트 범위 번호(충돌 가능) | §5.3 |
| J43 | npm만 제거 | 동작 없음 + 안내 | npm preuninstall 정리(신뢰할 수 없음) | §7 |
| J44 | systemd user 없음 | `failed`, 미등록 | linger 자동 설정(시스템 설정 변경) | §5.7 |
| J45 | 재기록 시점 | 설치·재적용·업그레이드·TUI On | 고정 기록(nvm 전환 등에 취약) | §7 |
| J46 | 규칙 위치 | coordination-common.md 신규 섹션 | cooperative-cli.md(예시 문서, 예시 테스트 대상) | §11 |
| J47 | handoff 예비 | MCP→CLI→inline | MCP→inline(CLI 생략) | §5.2 |
| J49 | stateless | true | 세션 유지(재시작 시 세션 상실) | §6.4 |
| J52 | 등록 방법 | Claude는 `claude mcp` CLI, 나머지는 검증 파일 편집 | Claude 설정 파일 직접 편집(클라이언트의 잦은 재기록과 경합). 위험: CLI 실행 순간 토큰이 프로세스 인자에 노출됨(같은 머신 다른 계정에서 볼 수 있음) | §5.6 |
| J55 | 로그 | 1 MiB 회전, 입력·결과 비기록 | 무로그(장애 진단 불가) | §6.5 |
| J56 | 클라이언트 권한 | 허용 규칙 자동 추가 안 함 | 자동 허용(ARC는 현재도 권한 규칙을 쓰지 않음) | 사용자가 클라이언트에서 승인 |

### Orchestrator 판단(저장·검토 중)

| ID | 결정 | 선택 | 이유 | 영향 |
|---|---|---|---|---|
| B1 | 설치 사본 배치 | 패키지 상대 배치 유지(`~/.arc/mcp/server/lib/mcp/`, `…/vendor/fastmcp/`) | 초안은 `~/.arc/mcp/server/server.mjs`와 패키지 내 import 경로가 어긋나 구현자가 추측해야 했음 | §3, §4, §5.7, §12.1, T-5, T-7 |
| B2 | ARC 소유 URL 판정 | 정규식 `^http://127\.0\.0\.1:5179[0-9]/mcp$` | "5179x 형식"이 모호 | §5.6, T-6 |
| B3 | 포트 재사용 | 기록된 포트를 유지하고 사용 중일 때만 재선택 | 재설치마다 포트가 바뀌면 등록을 매번 다시 써야 함 | §5.3, T-5 |
| B4 | 버전 확인 불가 시 | 등록 시도 후 결과 기록 | 초안에 규칙이 없었음 | §5.6 |
| OJ-2 | 인증 앞단 게이트 | 같은 포트의 request 리스너를 감싸 모든 요청을 먼저 인증 | fastmcp 앞단 응답 허용(spec §5.4 위반), 별도 포트 프록시(인증 없는 루프백 포트 노출) | §6.4, AC-11 |
| B5 | 켜기 확인 화면 | [C-on] 텍스트를 기준안에 추가 | D-Sandbox 고지 위치를 확정하기 위해 | §9.2, AC-7 |

builder check: 수행함(공유 계약이 여러 컴포넌트에 걸침). 추측 지점은 B1–B5로 Orchestrator 판단으로 결정했고, 사용자 결정이 필요한 항목은 남지 않았다.
