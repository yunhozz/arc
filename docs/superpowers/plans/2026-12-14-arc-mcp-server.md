# ARC MCP 서버 구현 계획

> **에이전트 작업자용:** 필수 하위 스킬은 superpowers:subagent-driven-development(ARC: 태스크마다 새 Implementer와 Tester, 최종 Reviewer 1회)입니다. 단계는 체크박스(`- [ ]`)로 추적합니다.

**목표:** 사용자 계정당 하나인 localhost MCP 서버(`arc`)로 ARC 런타임 명령 16개를 CLI와 같은 결과로 제공합니다. 설치·업그레이드·제거·TUI on/off·`arc watch` 표시까지 포함합니다.

**구조:** `lib/mcp/`에 서버를 둡니다. 서버는 fastmcp 단일 파일 번들, 도구 처리기, 집계, 설정, 상태 클라이언트로 구성되며 패키지 밖 모듈을 import하지 않습니다. 이 서버를 `~/.arc/mcp/server/`로 복사해 launchd/systemd user 서비스로 실행합니다. 호출마다 `config.homes[platform]`에 있는 설치 런타임의 `runWorkflowCommand`를 import해 실행합니다. 설치 계층(`lib/installer/mcp-service.mjs`, `mcp-registration.mjs`)과 관리 계층(`lib/management/mcp.mjs`)이 서비스와 플랫폼 등록을 맞추고, TUI와 watch는 기존 렌더 경로를 재사용합니다.

**기술 스택:** Node >=22 ESM, fastmcp(정확한 버전으로 devDependency에 고정하고 esbuild로 vendor 번들), node:test(`tests/node/*.test.mjs`), launchd/systemd user.

**Spec:** `docs/superpowers/specs/2026-12-14-arc-mcp-server-design.md`(SHA-256 `16a4f8cb4e6c0a68b560e2e9f576904276096d3e3baed332108b483364395b55`, 2026-12-14 사용자 승인)

**Plan 개정 2(2026-12-14):** 사용자 결정 D-TS(서버 모듈을 TypeScript로, tsc 컴파일, 범위는 서버 모듈만)와 Orchestrator 판단 OJ-2(인증 앞단 게이트)를 반영했습니다. Task 4b를 추가하고 Task 5를 TypeScript 소스 기준으로 바꿨습니다. 영향 태스크: T4b(신규), T5. 작업 기록에서는 승인 문서를 경로로 함께 갖는 미완료 태스크 T6–T11도 같은 개정 승인으로 다시 등록합니다(계약 내용 변경 없음). 이미 커밋된 T1–T4는 다시 열지 않으며, T4의 `lib/mcp/config.mjs`·`tools.mjs`는 T4b가 `src/mcp/*.mts` 소스로 옮기고 생성물로 대체합니다.

**Plan 개정 3(2026-12-14):** Orchestrator가 Task 8 파일 목록에 golden fixture 재생성을 추가했습니다(회귀 수정, 제품 결정 아님). 영향 태스크: T8–T11(재등록만, T9–T11 계약 변경 없음).

**Plan 개정 4(2026-12-14):** Orchestrator가 Task 9에 `ui.menu` 확장을 추가했습니다(승인 시안 구현 수단, 제품 결정 아님). 영향 태스크: T9–T11(재등록만, T10·T11 계약 변경 없음).

**Plan 개정 5(2026-12-14):** Orchestrator가 Task 11에 `lib/policy/placement.mjs` projection 추가를 넣고, 1단계 테스트 기대값을 기존 `git.specialists-deny` 배치와 맞췄습니다(정책 배치 규칙 준수, 제품 결정 아님). 영향 태스크: T11.

**Plan 개정 6(2026-12-14):** Orchestrator가 Task 11에 해시 고정 fixture 2개 갱신과 관련 테스트 2개를 추가했습니다(검사 대상 정합, 제품 결정 아님). 영향 태스크: T11.

**Plan 개정 7(2026-12-14):** 사용자 결정 D-StatusView(`arc_status` 요약 옵션 추가)에 따라 Task 12를 추가했습니다. 기본값을 요약으로 둔 것은 호스트 출력 한도 문제를 실제로 해결하기 위한 Orchestrator 판단이며 최종 보고에서 사용자에게 알립니다. 영향 태스크: T12(신규).

**Plan 개정 8(2026-12-14):** Orchestrator가 final-mode 전체 회귀 결과에 따라 Task 13(회귀 수정)을 추가했습니다(제품 결정 아님). 영향 태스크: T13(신규).

**Plan 개정 9(2026-12-14):** S3 실측 결함으로 Task 14를 추가했습니다(제품 결정 아님). 영향 태스크: T14(신규).

**Plan 개정 10(2026-12-14):** S3 실측 결함으로 Task 15를 추가했습니다(제품 결정 아님). 영향 태스크: T15(신규).

**Plan 개정 11(2026-12-15):** 최종 Reviewer 지적 6건(사용자 결정 D-Review, 전부 수정)으로 Task 16–20을 추가했습니다. 영향 태스크: T16–T20(신규).

**Plan 개정 12(2026-12-15):** 최종 Reviewer 재확인 지적(사용자 결정 D-Review2)으로 Task 21을 추가했습니다. 영향 태스크: T21(신규).

**Plan 승인:** 2026-12-14 사용자 위임 승인(사용자 원문 "승인. plan 나오면 나 대신 승인 후 진행해."). Orchestrator가 검토 후 OJ-1을 반영해 승인. 위임 범위 밖으로 남긴 것: spec 밖 새 제품 결정, full regression 실행 여부, O7 번들 불가 시 결정, push·PR 등 외부 행동.

## 전역 제약

- 서버 id는 `arc`, 도구명은 `arc_<command snake_case>` 16개입니다(spec §5.1 표). 바인딩은 `127.0.0.1` 전용입니다.
- 포트는 기본 `51790`이고, 대체 포트는 `51791`–`51799`입니다. ARC 소유 URL 정규식은 `^http://127\.0\.0\.1:5179[0-9]/mcp$`입니다(B2, J40).
- 엔드포인트는 `/mcp`, 상태 엔드포인트는 `/arc/status`입니다. 두 엔드포인트 모두 Bearer 토큰(`crypto.randomBytes(32)`를 base64url로 인코딩한 43자)과 Origin·Host 검사를 거칩니다(§5.4).
- 파일 권한은 `~/.arc`와 `~/.arc/mcp`가 0700, `config.json`과 `token`이 0600입니다. 설정은 임시 파일에 쓰고 fsync한 뒤 rename합니다.
- 결과 텍스트는 `{"exitCode":N,"result":{…}}`입니다. 서버 오류일 때만 `isError:true`이고 텍스트는 `{"serverError":{"code","message"}}`입니다. code는 `platform_not_configured`, `runtime_unavailable`, `runtime_output_invalid`, `runtime_threw`, `server_disabled` 5종입니다.
- `arc_observe`에서 `input.waitMs`가 0보다 큰 정수이면 다음 거부를 돌려줍니다: `exitCode:2`, `result:{"workflowId":W,"decision":"deny","reasonCode":"mcp_long_wait_unsupported","message":"Use the CLI path for observe with waitMs > 0."}`. `CLI_ONLY_COMMANDS`에 든 명령은 `reasonCode:"mcp_cli_only_command"`로 거부합니다.
- env 화이트리스트는 `PATH, HOME, USER, LANG, LC_ALL, TMPDIR, CODEX_HOME, CLAUDE_CONFIG_DIR, GEMINI_CLI_HOME, GROK_HOME, XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CACHE_HOME`입니다. `ARC_BRIDGE_CHILD`는 넣지 않습니다.
- `lib/mcp/*.mjs`는 `lib/mcp/`와 `vendor/fastmcp/` 밖의 패키지 모듈을 import하지 않습니다(§12.1).
- `dependencies`는 추가하지 않습니다. devDependency는 정확한 버전만 씁니다(D2, J2). 번들이 불가능하면 사용자 결정으로 올립니다(O7).
- MCP 단계가 실패해도 ARC 설치 결과 코드를 바꾸지 않고, 결과 행 `MCP: …`로 보고합니다(J9, J57).
- TUI 라벨은 영어입니다. `●○◌⚠`는 1칸으로 셉니다(J59).
- 생성 산출물은 `npm run update:role-policy` → `node scripts/update-runtime-assets.mjs` → `node scripts/update-manifest.mjs` 순서로 다시 만듭니다. `lib/runtime/`나 배포 파일을 바꾼 태스크는 자기 태스크 안에서 필요한 단계부터 이 순서로 재생성합니다.
- **D-TS:** 서버 모듈의 소스는 `src/mcp/*.mts`이고 `lib/mcp/*.mjs`는 `node scripts/build-mcp.mjs`의 생성물입니다. 생성물을 직접 고치지 않습니다. `lib/mcp`를 바꾸는 태스크는 소스를 고친 뒤 빌드하고 `node scripts/build-mcp.mjs --check`를 필수 검사에 넣습니다. 테스트는 계속 `tests/node/*.test.mjs`(JS)로 쓰고 생성물 `lib/mcp/*.mjs`를 import합니다.
- 테스트는 실제 launchctl/systemctl/`claude mcp`를 실행하지 않습니다. 모든 실행기는 주입식이고, 실측은 S1–S3에서만 합니다.
- **OJ-1(테스트 안전 장치, Orchestrator 판단, Planner OD-1 해결):** (1) MCP 단계는 opt-in입니다. `context.mcp`가 있을 때만 실행하고, 운영 진입점 `lib/tui/app.mjs:78`과 `lib/management/reapply.mjs:84`만 `createMcpStep()`을 주입합니다. (2) 실제 실행기(`createMcpStep`의 기본 `run`)는 다음 중 하나면 시스템 명령(launchctl, systemctl, `claude mcp`, 플랫폼 설정 파일 편집, `~/.arc` 쓰기)을 하나도 실행하지 않고 `{status:'skipped', reason}`과 행 `MCP: skipped (<reason>)`을 돌려줍니다. `process.env.ARC_MCP_SYSTEM === 'off'`이면 reason `disabled_by_environment`, `context.userHome`이 `os.userInfo().homedir`와 다르면 reason `home_override`. (3) `tests/node/run-suites.mjs`는 두 spawn의 `env`에 `ARC_MCP_SYSTEM: 'off'`를 넣습니다. 태스크별 대상 테스트 명령은 앞에 `ARC_MCP_SYSTEM=off`를 붙여 실행합니다. 이 장치는 설치 결과 코드를 바꾸지 않습니다(J9).
- 실측은 이 PC에 설치되고 로그인된 플랫폼만 대상으로 하며, 나머지는 "미확인"으로 기록합니다(D-Measure).
- 전체 테스트 묶음(`npm test`)은 어느 태스크의 필수 검사나 수용 기준에도 넣지 않습니다. 실행 여부는 Orchestrator가 final-mode Tester 배정 전에 사용자에게 묻습니다.

## Review Focus

1. **mutation 처리 중 클라이언트 연결 종료:** 서버는 런타임 호출을 끝까지 진행하되 재전송하지 않고 `recentErrors`에 `client_disconnected`로 1건 기록해야 합니다. 테스트는 Task 5 `client disconnect mid-call records once and does not rerun`입니다.
2. **런타임 출력이 JSON 1행이 아닌 경우**(여러 행, 빈 출력, JSON 아님): `runtime_output_invalid`로 처리하고 `isError:true`를 돌려줘야 합니다. `waitMs:"100"`(문자열)이나 `waitMs:1.5`는 거부하지 않고 런타임에 넘깁니다. 테스트는 Task 4 `runtime output shapes`, `waitMs non-integer passes through`입니다.
3. **재설치 때 기록된 포트를 자기 서버가 쓰고 있는 경우:** 포트를 새로 고르면 안 됩니다. "사용 중"은 listen이 실패하고 그 포트의 `/arc/status`가 우리 토큰으로 200을 돌려주지 않는 경우만 뜻합니다. 테스트는 Task 6 `recorded port held by own server is kept`입니다.
4. **사용자가 손으로 쓴 Codex `[mcp_servers.arc]`(다른 url, 인라인 표 형태)나 Gemini `settings.json` 파싱 실패:** 파일을 바꾸지 않고 `user_entry` 또는 `failed`(`verify_failed`)로 기록해야 합니다. 테스트는 Task 7 `foreign arc entry preserved`, `unparsable settings untouched`입니다.
5. **`config.json`이 손상됐거나 token 파일이 없는 경우:** TUI는 `◌ Not set up — run Configure`를 보여 줘야 하고, 다음 MCP 단계가 설정을 다시 만들어야 합니다. 서버는 시작에 실패하면 로그에 기록하고 종료합니다. 테스트는 Task 9 `corrupt config shows not set up`, Task 8 `ensure repairs corrupt config`입니다.

---

## 파일 구조

| 파일 | 책임 | 태스크 |
|---|---|---|
| `lib/runtime/command.mjs` | 모든 라우팅 명령에 `io.env` 전달 | 1 |
| `lib/runtime/role-bridge-args.mjs` | Claude `--strict-mcp-config` 상시, Codex `mcp_servers.arc.enabled=false` | 2 |
| `lib/runtime/grok-stream.mjs` | O4가 차단을 입증했을 때만 거부 규칙 추가 | 7(조건부) |
| `shared/skill/runtime/*.mjs`, `shared/skill/runtime/role-policy.json` | 재생성 | 1, 2, 7(조건부), 11 |
| `package.json`, `package-lock.json` | devDependencies(fastmcp, esbuild), `files`에 `scripts/vendor-fastmcp.mjs` | 3 |
| `scripts/vendor-fastmcp.mjs`, `vendor/fastmcp/{fastmcp.mjs,LICENSES.txt,provenance.json}` | 번들과 출처 | 3 |
| `lib/mcp/config.mjs` | 경로, 상수, 설정·토큰 읽기·쓰기, env 화이트리스트 | 4 |
| `lib/mcp/tools.mjs` | 도구 16개 정의, 스키마, 인자 변환, 처리기, 런타임 로더 | 4 |
| `lib/mcp/activity.mjs` | 메모리 집계 | 5 |
| `lib/mcp/server.mjs` | transport, 인증, `/arc/status`, 로그, 진입점 | 5 |
| `lib/mcp/status-client.mjs` | TUI용 상태 조회 | 5 |
| `lib/installer/mcp-service.mjs` | plist/unit 렌더, 서비스 명령, 포트 선택, health 대기 | 6 |
| `lib/installer/mcp-registration.mjs` | 플랫폼별 등록·해제·소유 판정 | 7 |
| `lib/installer/global-config.mjs` | Codex `[mcp_servers.arc]` 검증 편집 | 7 |
| `lib/platforms/{claude,codex,gemini,grok}.mjs` | 디스크립터 `mcp` 필드 | 7 |
| `lib/management/mcp.mjs` | MCP 단계(ensure, enable, disable, removePlatform, removeAll) | 8 |
| `lib/management/operations.mjs`, `lib/management/update.mjs` | MCP 단계 호출과 결과 행 | 8 |
| `lib/management/reapply.mjs`, `lib/tui/app.mjs`(context 연결) | 운영 경로에서 MCP 단계 opt-in(OJ-1) | 8 |
| `tests/node/run-suites.mjs` | 자식 테스트 프로세스에 `ARC_MCP_SYSTEM=off` 전달(OJ-1) | 8 |
| `lib/tui/render.mjs`, `lib/tui/mcp.mjs`, `lib/tui/app.mjs` | 기호 폭, 전용 화면, home 항목·상태 줄 | 9 |
| `lib/watch/normalize-claude.mjs`, `lib/watch/normalize-codex.mjs` | ARC MCP 호출 한 줄 표시 | 10 |
| `lib/policy/role-policy.json`과 관리 섹션 생성물, 안내 문서, README, harness-operation | 계약과 문서 | 11 |
| `MANIFEST.sha256` | 재생성 | 배포 파일을 바꾸는 모든 태스크 |

변경하지 않는 파일과 이유는 spec §13 표를 그대로 따릅니다. `lib/runtime/cli.mjs`, `gemini-stream.mjs`, `role-observe.mjs`, `role-routing.mjs`, `role-dispatch-policy.mjs`, `lib/installer/{runtime-assets,install,plan,transaction,upgrade,uninstall}.mjs`, `lib/tui/{interface,terminal,mode}.mjs`, `lib/color/palette.mjs`, `lib/cli/root.mjs`, `bin/arc.mjs`, `install.command`, `scripts/postinstall.mjs`, `lib/cli/postinstall.mjs`, `scripts/check-installer-parity.mjs`, `lib/watch/{render,labels,policy}.mjs`, `vendor/toml/`, `shared/skill/runtime/bootstrap.mjs`의 모듈 목록, `claude/agents/*.md`의 허용 목록이 여기에 해당합니다. 예외는 `lib/management/reapply.mjs`와 `tests/node/run-suites.mjs` 두 개입니다. spec §13 표에 없는 파일이며, OJ-1(테스트 안전 장치, Orchestrator 판단)에 따라 바뀝니다.

## 실행 순서와 의존

```
S1 ──┬─> Task 2 (O3)
   ├─> Task 3 (O7) ──┐
   └─> Task 4 (O2) <─ Task 1
                      └─> Task 5 (<- 3, 4) ──> S2 (O1, O4, O10) ──┬─> Task 7 (<- 4) ──┐
       Task 6 (<- 4) ─────────────────────────────────────────────┼──────────────────> Task 8 (<- 5, 6, 7) ──> Task 9
                                                                  └─> Task 10
       Task 11 (<- S1 O2, S2 O4, 1, 2: 문서 내용·재생성 순서) ── 가능한 한 마지막(MANIFEST 최종)
최종: 모든 태스크 수용 → final-mode Tester(+S3: O8, O9, O11, AC-1) → 최종 Reviewer 1회
```

- Task 1, 6, 10은 앞선 실측과 무관한 부분부터 시작할 수 있습니다. 단 Task 6은 Task 4의 `config.mjs` 상수가 필요하고, Task 10은 S2(O10)가 필요합니다.
- 독립 태스크는 무관한 실측 대기 때문에 멈추지 않습니다. 보류는 영향을 받는 태스크에만 겁니다.

---

### S1: 사전 실측 spike(O7, O2, O3, O5, O6)

커밋하지 않고 저장소 파일도 바꾸지 않습니다. 담당은 Orchestrator가 배정하는 실측 brief(권장 Tester)이고, 작업은 scratch 디렉터리와 사용자 PC에서 합니다. 결과는 Orchestrator가 작업 기록(handoff record)에 남깁니다(PJ-6).

**목표:** 구현 전에 정해야 할 값을 확정합니다. 확정할 값은 fastmcp와 esbuild의 정확한 버전, transport 옵션의 실제 이름, `/arc/status` 연결 방식, `CLI_ONLY_COMMANDS`, Codex override 조건, O5·O6 확인 결과입니다.

- [ ] **O7:** scratch에서 `npm view fastmcp version`으로 최신 버전을 확인합니다(spec 작성 시점 값은 4.30.26). esbuild 최신 정확한 버전도 확인합니다. scratch에 두 패키지를 설치하고 `esbuild --bundle --format=esm --platform=node --target=node22`로 단일 파일을 만든 뒤 다음을 기록합니다.
- 번들 성공 여부, 네이티브 모듈(`.node`)과 동적 `require` 존재 여부
- 번들에 포함된 패키지 목록과 각 라이선스
- `httpStream` 옵션의 실제 이름(`endpoint`, `stateless`, `host`, `port`, SSE 비활성화)
- `authenticate` 훅이 `Authorization`·`Origin`·`Host` 헤더를 받고 401/403을 낼 수 있는지
- 사용자 HTTP 라우트 API 존재 여부(있으면 방식 R, 없으면 같은 포트 앞단 분기인 방식 F)
- 번들된 서버를 `127.0.0.1`의 임의 포트로 띄워 `tools/list`가 응답하는지
- [ ] **O2:** 현재 설치된 런타임의 CLI로 `routing-status`, `prepare-dispatch`, `start-host-service`를 실제 작업공간에서 각 5회 실행해 최악 소요 시간을 잽니다. 45초를 넘는 명령이 `CLI_ONLY_COMMANDS` 후보입니다.
- [ ] **O3:** `codex exec -c mcp_servers.arc.enabled=false` 동작을 두 상태에서 확인합니다. (a) `arc`가 등록되지 않은 상태에서 오류가 나는지, (b) 등록된 상태(임시 표)에서 자식에게 도구가 보이지 않는지. 임시로 만든 등록은 바로 제거하고 원복을 기록합니다.
- [ ] **O5:** Claude native 하위 역할 프로필의 `tools:` 허용 목록이 사용자 범위 MCP 도구 상속을 막는지 확인합니다(임시 사용자 범위 MCP 1개로 확인한 뒤 제거).
- [ ] **O6:** 한 Node 프로세스에서 설치된 두 홈의 `skills/arc/runtime/cli.mjs`를 `pathToFileURL`로 import합니다. 모듈 인스턴스가 분리되는지, 같은 입력에 대한 `status` 결과의 bootstrap 식별값이 CLI 호출 결과와 같은지 확인합니다.

**분기**

| 결과 | 조치 |
|---|---|
| O7 번들 불가(네이티브 모듈 또는 해소할 수 없는 동적 require) | Task 3, 5와 그 하위(6을 제외한 8, 9, 11의 MCP 경로 서술)를 보류합니다. Orchestrator가 사용자 결정으로 올립니다. `dependencies` 전환은 금지입니다. Task 1, 2, 4, 6, 10은 계속 진행합니다. |
| O7 사용자 라우트 없음 | Task 5는 방식 F(앞단 분기)를 씁니다. |
| O2에서 45초 초과 명령 있음 | Task 4의 `CLI_ONLY_COMMANDS`에 그 명령을 넣고, Task 11 문서에 명시합니다. |
| O3 (a)에서 오류 발생 | Task 2는 조건부 형태 B를 씁니다(`[mcp_servers.arc]` 표가 있을 때만 붙임). 오류가 없으면 형태 A(항상 붙임)를 씁니다. |
| O5 상속이 막히지 않음 | spec §8 가정이 무너진 것입니다. Orchestrator가 spec 변경 필요로 보고하고, Claude native 격리 관련 진행(Task 8의 Claude 등록)을 보류합니다. |
| O6 분리되지 않거나 식별값 불일치 | Task 4의 런타임 로더 설계(J5/J6)를 재검토해야 합니다. Task 4를 보류하고 Orchestrator에 보고합니다. |

**수용 기준:** O2, O3, O5, O6, O7 각각에 결과 또는 "미확인"과 근거(명령, 출력 요약, 버전)가 기록되어 있습니다. 사용자 설정은 원복되었습니다.

---

### Task 1: 런타임 라우팅 명령에 `io.env` 전달

**파일**
- 수정: `lib/runtime/command.mjs`(:117 `context.env`)
- 재생성: `shared/skill/runtime/command.mjs`, `MANIFEST.sha256`
- 테스트: `tests/node/runtime-cli.test.mjs`, `tests/node/runtime-installed-entry.test.mjs`

**인터페이스**
- 사용: 없음
- 제공: `runWorkflowCommand(args: string[], io?: {input?: string, output?: {write(s:string):void}, env?: Record<string,string>}) → Promise<0|1|2|3>`. 모든 라우팅 명령의 `context.env`가 `io.env ?? process.env`가 됩니다. 시그니처는 그대로입니다.

- [ ] **1단계: 실패하는 테스트 작성**(`runtime-cli.test.mjs`)

```js
test('routing commands use io.env when provided', async () => {
// routing-status를 io.env={PATH:<fake-bin 포함>, HOME:tmp}로 호출한다.
// fake-bin에만 있는 플랫폼 CLI를 탐지한 결과가 process.env 기준 결과와 다르게 나와야 한다.
assert.notDeepEqual(withIoEnv.platforms, withProcessEnv.platforms);
});
test('routing commands default to process.env', async () => { /* io.env 생략 → 기존 결과와 같음 */ });
```

- [ ] **2단계:** `node --test tests/node/runtime-cli.test.mjs`를 실행합니다. 기대 결과: 첫 테스트 FAIL.
- [ ] **3단계: 구현.** `command.mjs:117`을 `env: io.env ?? process.env`로 바꿉니다. 이제 `nativeStart` 분기는 필요 없습니다. :92의 `ARC_BRIDGE_CHILD` 검사는 이미 `io.env??process.env`를 쓰므로 그대로 둡니다.
- [ ] **4단계: 재생성.** `node scripts/update-runtime-assets.mjs` 다음에 `node scripts/update-manifest.mjs`를 실행합니다.
- [ ] **5단계: 검증.** 대상 테스트 `node --test tests/node/runtime-cli.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/runtime-assets.test.mjs tests/node/native-host-service.test.mjs`와 검사 `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`가 모두 통과해야 합니다.
- [ ] **6단계: 수용 후 커밋**(Orchestrator): `feat(runtime): 라우팅 명령 전체에 io.env 주입 허용`

**관련 테스트와 이유**
- runtime-cli: 변경 경로
- runtime-installed-entry: 설치 사본 진입
- runtime-assets: 재생성 사본
- native-host-service: 기존 `start-host-service`의 env 경로 회귀

**이 변경을 고정하는 소비자:** `shared/skill/runtime/command.mjs`(runtime-assets 검사), `MANIFEST.sha256`(check:manifest)

**수용 기준:** CLI 기본 동작이 바뀌지 않았고(io.env 생략 시 `process.env`), 위 검사가 모두 통과합니다.

---

### Task 2: bridge 자식 MCP 격리(§8)

**선행:** S1(O3), Task 1(같은 생성 산출물을 재생성하므로 순서를 고정합니다)

**파일**
- 수정: `lib/runtime/role-bridge-args.mjs`(:233 Claude, :287-311 Codex)
- 수정: `tests/node/fixtures/bridge-args-golden.json`(`--strict-mcp-config` 기대값 8곳과 Codex 인자)
- 재생성: `shared/skill/runtime/role-bridge-args.mjs`, `MANIFEST.sha256`
- 테스트: `tests/node/role-bridge-args.test.mjs`, `tests/node/bridge-args-golden.test.mjs`

**인터페이스**
- 제공(형태 A): `buildClaudeArgs(...)`는 결과에 항상 `--strict-mcp-config`를 1회 포함합니다. `buildCodexArgs(...)`는 `-c`, `mcp_servers.arc.enabled=false`를 포함합니다. 위치는 `approval_policy` 바로 앞입니다(PJ-1).
- 제공(형태 B, O3 오류 시): `buildCodexArgs({..., arcMcpRegistered = false})`는 `arcMcpRegistered===true`일 때만 위 인자를 붙입니다. 호출부가 `<codexHome>/config.toml`에 `[mcp_servers.arc]`가 있는지 판정해 넘깁니다. 호출부 위치는 Implementer가 `buildCodexArgs(` 사용처로 확정합니다. 사용처가 `lib/runtime` 밖으로 번지면 멈추고 보고합니다.

- [ ] **1단계: 실패하는 테스트 작성**(`role-bridge-args.test.mjs`)

```js
test('claude bridge args always include --strict-mcp-config', () => {
for (const g6 of ['strict', 'standard', undefined])
  assert.equal(buildClaudeArgs({...base, policy: policyWithG6(g6)}).filter(a => a === '--strict-mcp-config').length, 1);
});
test('codex bridge args disable arc MCP server', () => {
const args = buildCodexArgs(baseCodex);                 // 형태 B면 {..., arcMcpRegistered:true}
assert.ok(args.join('\n').includes('-c\nmcp_servers.arc.enabled=false'));
});
// 형태 B만 해당
test('codex arc override omitted when arc table absent', () => {
assert.ok(!buildCodexArgs({...baseCodex, arcMcpRegistered:false}).includes('mcp_servers.arc.enabled=false'));
});
```

- [ ] **2단계:** `node --test tests/node/role-bridge-args.test.mjs`를 실행합니다. 기대 결과: FAIL.
- [ ] **3단계: 구현.** :233의 G6 조건을 없애고 항상 push합니다. `--tools` 제한(:223)은 유지합니다. Codex는 형태 A 또는 B로 구현합니다.
- [ ] **4단계:** golden fixture를 새 인자로 갱신합니다. 변경은 추가된 인자만이어야 하고, diff로 확인합니다.
- [ ] **5단계: 재생성.** `node scripts/update-runtime-assets.mjs` 다음에 `node scripts/update-manifest.mjs`를 실행합니다.
- [ ] **6단계: 검증.** 대상 테스트 `node --test tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs tests/node/role-observe.test.mjs tests/node/runtime-assets.test.mjs`와 검사 `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`가 통과해야 합니다.
- [ ] **7단계: 수용 후 커밋:** `feat(runtime): bridge 자식에서 ARC MCP 서버 차단`

**관련 테스트:** role-observe(`mcp__` 가드는 변경 없음, 회귀 확인), bridge-args-golden(고정값)

**고정 소비자:** `tests/node/fixtures/bridge-args-golden.json`, `tests/node/fixtures/role-bridge/claude-init.jsonl`(읽기만 하며 변경이 필요하면 보고), 재생성 사본

**수용 기준:** AC-4의 인자 부분이 충족되고, 기록된 O3·O5 결과를 인용합니다.

---

### Task 3: fastmcp vendor 번들

**선행:** S1(O7 성공, 버전 확정)

**파일**
- 수정: `package.json`
- `devDependencies`에 `"fastmcp": "<S1 확정 정확한 버전>"`, `"esbuild": "<S1 확정 정확한 버전>"`를 추가합니다.
- `files`에 `"scripts/vendor-fastmcp.mjs"`를 `scripts/vendor-toml.mjs` 다음에 넣습니다.
- 수정: `package-lock.json`(devDependency 추가 결과. 설치 명령은 Implementer가 실행하며, 네트워크 설치가 막히면 보고합니다)
- 생성: `scripts/vendor-fastmcp.mjs`(`scripts/vendor-toml.mjs` 구조와 `--root`, `--check` 옵션을 따릅니다)
- 생성: `vendor/fastmcp/fastmcp.mjs`, `vendor/fastmcp/LICENSES.txt`, `vendor/fastmcp/provenance.json`
- 수정: `tests/node/package.test.mjs:23`(`rootScripts`에 `'vendor-fastmcp.mjs'`를 알파벳 순으로 추가)
- 생성: `tests/node/mcp-vendor.test.mjs`(PJ-2)
- 재생성: `MANIFEST.sha256`

**인터페이스**
- 제공: `vendor/fastmcp/fastmcp.mjs`는 fastmcp 공개 export를 그대로 다시 내보냅니다(최소 `FastMCP`). `provenance.json`의 형태는 `{"bundle":{"path":"vendor/fastmcp/fastmcp.mjs","sha256":"<hex>"},"packages":[{"name","version","license"}...]}`입니다.
- CLI: `node scripts/vendor-fastmcp.mjs [--root <dir>] [--check]`. 성공하면 0, drift가 있거나 정확한 버전이 아니면 1이고 stderr에 `vendor`가 포함됩니다.

- [ ] **1단계: 실패하는 테스트 작성**(`mcp-vendor.test.mjs`, models.test.mjs:123-158 패턴)
- `rejects non-exact devDependency version`: `^4.30.26` 같은 범위 지정이면 status 1
- `check detects bundle drift`: 번들에 문자열을 덧붙이면 `--check`가 status 1
- `provenance matches bundle sha256 and lists licenses`: sha256이 일치하고, `packages`의 모든 `license`가 비어 있지 않으며, 그 이름이 모두 `LICENSES.txt`에 나옴
- `bundle imports without node_modules`: 임시 디렉터리에 번들만 복사해 import하면 `typeof FastMCP === 'function'`
- [ ] **2단계:** `node --test tests/node/mcp-vendor.test.mjs`를 실행합니다. 기대 결과: FAIL.
- [ ] **3단계: 구현.** 번들은 `platform:'node'`, `target:'node22'`, `format:'esm'`, 단일 파일로 만듭니다. 라이선스 수집은 esbuild metafile의 입력 경로에서 `node_modules/<pkg>`를 추출해 각 패키지 루트의 LICENSE* 원문을 이어 붙이는 방식입니다. 출력은 결정적이어야 하므로 패키지 이름 순으로 정렬합니다.
- [ ] **4단계:** `node scripts/vendor-fastmcp.mjs`로 산출물을 생성하고, `node scripts/update-manifest.mjs`를 실행합니다.
- [ ] **5단계: 검증.** 대상 테스트 `node --test tests/node/mcp-vendor.test.mjs tests/node/package.test.mjs tests/node/models.test.mjs tests/node/release-artifact.test.mjs tests/node/manifest.test.mjs`와 검사 `node scripts/vendor-fastmcp.mjs --check`, `npm run check:manifest`가 통과해야 합니다.
- [ ] **6단계: 수용 후 커밋:** `build(vendor): fastmcp 단일 파일 번들과 출처 기록 추가`

**관련 테스트:** package(files·스크립트 목록 고정), models(vendor-toml 선례와 devDependencies 고정), release-artifact(lock의 devDependencies를 다룸), manifest(배포 파일 목록)

**수용 기준:** `dependencies`가 그대로이고, 검사 2종이 통과하며, 번들이 node_modules 없이 import됩니다.

---

### Task 4: 도구 정의와 처리기(`lib/mcp/config.mjs`, `lib/mcp/tools.mjs`)

**선행:** Task 1(io.env), S1(O2·O6). Task 3과는 독립입니다(처리기는 transport를 쓰지 않습니다).

**파일**
- 생성: `lib/mcp/config.mjs`, `lib/mcp/tools.mjs`
- 생성: `tests/node/mcp-tools.test.mjs`(T-1), `tests/node/mcp-env.test.mjs`(T-2)
- 재생성: `MANIFEST.sha256`

**인터페이스(제공)**

```js
// config.mjs
export const PLATFORMS = ['claude','codex','gemini','grok'];
export const DEFAULT_PORT = 51790, PORT_CANDIDATES = [51790..51799];   // 10개 배열
export const ARC_URL_PATTERN = /^http:\/\/127\.0\.0\.1:5179[0-9]\/mcp$/;
export const ENV_WHITELIST = [/* 전역 제약의 14개 */];
export function mcpPaths(userHome): {root, configFile, tokenFile, serverDir, entry, logsDir, logFile}
// root = <userHome>/.arc/mcp, entry = <root>/server/lib/mcp/server.mjs, logFile = <root>/logs/server.log
export function pickEnv(env): Record<string,string>          // 화이트리스트 중 값이 있는 것만
export function createToken(): string                         // 43자 base64url
export function readMcpConfig(userHome): {config: object|null, problem: null|'missing'|'invalid'}
export function writeMcpConfig(userHome, config): void        // 0700 디렉터리, 0600 파일, tmp+fsync+rename
export function readToken(userHome): string|null
export function writeToken(userHome, token): void             // 0600
export function arcUrl(port): string                          // `http://127.0.0.1:${port}/mcp`

// tools.mjs
export const TOOLS: ReadonlyArray<{name, args: string[], workflow: 'required'|'optional'|null, slug: 'required'|null, input: 'required'|'optional'|null}>;
export const CLI_ONLY_COMMANDS: string[];                    // 초기 [] + O2 결과
export function toolInputSchema(tool): object                 // spec §5.1 골격, "-" 속성은 properties에서 제거
export function buildCommandArgs(tool, params): string[]      // 예: ['handoff-record','write','--cwd',C,'--slug',S,'--input','-']
export function createRuntimeLoader({importModule = u => import(u)} = {}): (home) => Promise<{runWorkflowCommand}>  // 홈별 캐시
export function createToolHandler({config, loadRuntime, onCall = null}):
(toolName, params) => Promise<{content:[{type:'text', text:string}], isError:boolean, meta:{exitCode:number|null, serverError:string|null}}>
```

- 처리 순서: `config.enabled===false`이면 `server_disabled`를 돌려줍니다. 그다음 `homes[platform]`이 없으면 `platform_not_configured`, 그다음 observe `waitMs` 또는 `CLI_ONLY_COMMANDS`에 해당하면 거부입니다. 그 뒤 로더를 부르고 실패하면 `runtime_unavailable`입니다. 이어서 `runWorkflowCommand(args, {input: JSON.stringify(input) 또는 '', output: collector, env: {...config.env}})`를 호출하고, 예외가 나면 `runtime_threw`, 출력이 정확히 1행 JSON 객체가 아니면 `runtime_output_invalid`입니다.
- `status`는 `input`을 넘기지 않습니다(`io.input` 생략, 런타임이 `--input` 없이 처리).
- `meta`는 서버 집계용이며 응답 본문에 넣지 않습니다.

- [ ] **1단계: T-1 테스트 작성**(`mcp-tools.test.mjs`). 임시 git 작업공간과 임시 홈(`<tmp>/home/skills/arc/runtime/cli.mjs` → 저장소 `lib/runtime/cli.mjs`를 import하는 얇은 재수출)을 사용합니다.
- `tool table matches runtime commands`: `TOOLS.length===16`, 이름 집합이 spec §5.1과 같음, `arc_handoff_record_save_revision`의 args가 `['handoff-record','save-revision']`로 시작
- `schemas drop dash properties`: `arc_status`에 `input`이 없음, `arc_handoff_record_write`에 `workflow`가 없음, `arc_routing_status.required`에 `workflow`가 없음
- `each tool matches direct CLI result`: 도구 16개마다 같은 입력으로 `handler`와 `runWorkflowCommand` 직접 호출을 비교해 `exitCode`와 `result`가 deepEqual(정상 1건씩, 거부 1건 이상 포함)
- `observe waitMs>0 denied without runtime call`: 로더 호출 0회이고, 결과는 `{exitCode:2,result:{workflowId:'w1',decision:'deny',reasonCode:'mcp_long_wait_unsupported',message:'Use the CLI path for observe with waitMs > 0.'}}`, `isError:false`
- `waitMs non-integer passes through`: `waitMs:'100'`과 `1.5`는 런타임 결과와 같음
- `server errors`: 5개 code 각각에서 `isError:true`이고 `JSON.parse(text).serverError.code`가 일치
- `runtime output shapes`: 2행, 빈 출력, `'x'` 모두 `runtime_output_invalid`
- `runtime exit 1 is not isError`: `cooperative.error`면 `isError:false`, `exitCode:1`
- `cleanup without input sends empty string`: 직접 CLI(`io.input:''`)와 결과가 같음
- `CLI_ONLY_COMMANDS deny shape`: 테스트 전용으로 목록에 명령 하나를 넣은 처리기에서 `reasonCode:'mcp_cli_only_command'`(PJ-3: 처리기는 `cliOnly` 옵션으로 덮어쓸 수 있고 기본값은 상수)
- [ ] **2단계: T-2 테스트 작성**(`mcp-env.test.mjs`)
- `config.env reaches runtime via io.env`: `process.env.PATH`를 `/usr/bin:/bin`으로 둔 자식 프로세스에서 처리기를 실행합니다. `config.env.PATH`에 fake 플랫폼 CLI 디렉터리를 넣었을 때 `arc_routing_status` 결과가 그 CLI를 탐지해야 합니다.
- `process.env unchanged`: 호출 전후 `process.env` 스냅샷이 deepEqual
- `pickEnv whitelist`: `ARC_BRIDGE_CHILD`와 `SECRET`은 제외, 빈 값도 제외
- [ ] **3단계:** `node --test tests/node/mcp-tools.test.mjs tests/node/mcp-env.test.mjs`를 실행합니다. 기대 결과: FAIL(모듈 없음).
- [ ] **4단계:** 위 인터페이스를 구현합니다. `lib/mcp` 밖 import는 금지입니다(node: 내장만 허용).
- [ ] **5단계:** `node scripts/update-manifest.mjs`를 실행합니다.
- [ ] **6단계: 검증.** 같은 테스트 2개와 `tests/node/runtime-cli.test.mjs`, 검사 `npm run check:manifest`가 통과해야 합니다.
- [ ] **7단계: 수용 후 커밋:** `feat(mcp): 런타임 명령 16개 도구 처리기와 설정 모듈 추가`

**수용 기준:** AC-2를 충족하고, 서버 오류 5종(AC-3 판정 근거)이 나옵니다. `rg "from '\.\./(?!mcp/)" lib/mcp`에 결과가 없습니다(패키지 밖 import 없음).

---

### Task 4b: TypeScript 빌드 체계와 기존 서버 모듈 전환(D-TS)

**선행:** Task 4

**파일**
- 수정: `package.json`(`devDependencies`에 `"typescript": "7.0.2"`, `"@types/node": "22.20.8"`; `files`에 `"scripts/build-mcp.mjs"`를 `scripts/build-native.mjs` 다음에 추가), `package-lock.json`(네트워크가 필요하므로 Orchestrator가 환경 준비로 갱신)
- 생성: `tsconfig.mcp.json`, `scripts/build-mcp.mjs`, `src/mcp/config.mts`, `src/mcp/tools.mts`, `src/mcp/fastmcp.d.mts`(Task 5가 쓸 최소 선언; 이 태스크에서는 비워 두지 않고 `FastMCP` 클래스의 사용 API 선언)
- 재생성(빌드 출력): `lib/mcp/config.mjs`, `lib/mcp/tools.mjs`
- 수정: `tests/node/package.test.mjs`(`rootScripts`에 `'build-mcp.mjs'`)
- 생성: `tests/node/mcp-build.test.mjs`
- 재생성: `MANIFEST.sha256`

**인터페이스:** `lib/mcp/config.mjs`·`tools.mjs`의 export와 동작은 Task 4와 같아야 합니다(같은 이름, 같은 시그니처, 같은 결과). 소스는 `strict` 타입을 갖춥니다. CLI는 `node scripts/build-mcp.mjs [--root <dir>] [--check]`이며, 실패 시 종료 코드 1과 stderr의 `mcp build`입니다(spec §12.0).

- [ ] **1단계: 실패하는 테스트**(`mcp-build.test.mjs`): `check passes on committed outputs`, `check detects edited output`(출력에 문자열 추가 시 1), `check detects orphan output`(`lib/mcp`에 소스 없는 `.mjs`가 있으면 1), `check rejects non-exact typescript version`, `type error fails build`(임시 root에 타입 오류 소스).
- [ ] **2단계:** FAIL 확인.
- [ ] **3단계: 구현.** `config.mjs`와 `tools.mjs`의 현재 코드를 `src/mcp/*.mts`로 옮기고 타입을 붙입니다. 빌드 출력이 기존 동작을 유지하는지 Task 4 테스트로 확인합니다. 출력은 결정적이어야 합니다(같은 입력이면 같은 바이트).
- [ ] **4단계:** `node scripts/build-mcp.mjs` 후 `node scripts/update-manifest.mjs`.
- [ ] **5단계: 검증.** `node --test tests/node/mcp-build.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-env.test.mjs tests/node/package.test.mjs`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`.
- [ ] **6단계: 수용 후 커밋:** `build(mcp): 서버 모듈을 TypeScript 소스와 tsc 빌드로 전환`

**수용 기준:** AC-11의 빌드 부분, Task 4 테스트 회귀 없음, `dependencies` 변경 없음.

---

### Task 5: 서버, 인증, 집계, 상태 클라이언트

**선행:** Task 3, Task 4b, S1(O7 옵션 이름과 방식 R/F)

**개정 2 변경:** 소스는 `src/mcp/activity.mts`, `src/mcp/server.mts`, `src/mcp/status-client.mts`이고 `lib/mcp/*.mjs`는 빌드 출력입니다. 아래 인터페이스의 `.mjs` 이름은 출력 파일 기준입니다. 인증은 OJ-2 앞단 게이트로 구현합니다. fastmcp가 인증보다 먼저 응답하는 `OPTIONS`, `GET /ping`, `DELETE /mcp`도 토큰이 없으면 401(Origin·Host 위반은 403)이어야 하며, T-3에 이 세 경우를 추가합니다. 같은 포트의 Node HTTP 서버 `request` 리스너를 감싸고, 감쌀 수 없으면 시작을 실패시킵니다(별도 포트·프록시 금지). 필수 검사에 `node scripts/build-mcp.mjs --check`를 추가합니다.

**파일**
- 생성: `src/mcp/activity.mts`, `src/mcp/server.mts`, `src/mcp/status-client.mts`(필요하면 `src/mcp/fastmcp.d.mts` 보강)
- 재생성(빌드 출력): `lib/mcp/activity.mjs`, `lib/mcp/server.mjs`, `lib/mcp/status-client.mjs`
- 생성: `tests/node/mcp-auth.test.mjs`(T-3), `tests/node/mcp-activity.test.mjs`(T-4)
- 재생성: `MANIFEST.sha256`

**인터페이스(제공)**

```js
// activity.mjs
export function createActivity({now = Date.now, windowMs = 300000, ringMax = 10000, errorsMax = 20} = {}):
{begin(tool, platform): token, end(token, {kind: null|'server_error'|'runtime_error'|'client_disconnected'}): void,
 snapshot(): {inFlight, windowMs, callsInWindow, errorsInWindow, callsByTool, byPlatform, recentErrors}}
// server.mjs
export function checkRequest(headers, {token, port}): {ok:true} | {ok:false, status:401|403}
export function statusPayload({config, startedAt, pid, now, activity}): object    // spec §5.5 형태, schema 1
export async function startArcMcpServer({userHome, config, token, loadRuntime, now, logFile}): Promise<{port, close(): Promise<void>}>
// 파일을 직접 실행하면 os.homedir()로 설정과 토큰을 읽어 시작하고, 실패하면 로그를 남기고 exit 1
// status-client.mjs
export async function readMcpState({userHome, timeoutMs = 800, fetchImpl = fetch, now = Date.now}):
Promise<{setup:'missing'} | {setup:'ok', config, enabled:false} |
        {setup:'ok', config, enabled:true, health:'ok', latencyMs, status} |
        {setup:'ok', config, enabled:true, health:'not_responding', reason:'connection_refused'|'timeout'|'unauthorized'}>
```

- 분류 규칙: 처리기 `meta.serverError`가 있으면 `server_error`, `exitCode===1`이면 `runtime_error`, 요청 소켓이 응답 전에 닫히면 `client_disconnected`입니다. exit 2·3은 오류로 세지 않습니다.
- `/arc/status`는 방식 R(fastmcp 라우트) 또는 F(같은 포트 앞단 분기, S1 결과)로 연결합니다. 응답 헤더는 `Content-Type: application/json`, `Cache-Control: no-store`입니다.
- 로그(§6.5): 시작·종료, 서버 오류 code, 인증 거부 횟수만 기록합니다. 1 MiB(1048576 B)를 넘으면 `server.log.1`로 회전합니다.

- [ ] **1단계: T-3 테스트**(`mcp-auth.test.mjs`, 임의 포트로 실제 서버 기동)
- 토큰 없음은 401, 토큰 불일치는 401
- `Origin: http://evil.example`은 403, `Origin: http://localhost:<port>`는 허용
- `Host: evil.example:<port>`는 403
- 정상 토큰으로 `/mcp` `tools/list`를 보내면 16개, `/arc/status`는 200과 `Cache-Control: no-store`
- 같은 길이의 잘못된 토큰도 거부(상수 시간 비교 경로)
- [ ] **2단계: T-4 테스트**(`mcp-activity.test.mjs`, 주입 시계)
- `window counts`: 0초, 100초, 301초에 3건을 호출하면 301초 시점 `callsInWindow===2`
- `cumulative totals`: `callsByTool`과 `byPlatform.calls`는 창과 무관한 누계, `lastCallAt`은 ISO 문자열
- `recentErrors newest first max 20`: 25건이면 20건이고, 첫 항목이 가장 최근
- `classification`: exit 2·3은 오류 0건, exit 1은 `runtime_error`, `isError`는 `server_error`
- `client disconnect mid-call records once and does not rerun`(Review Focus 1): 로더 호출이 1회이고 오류는 `client_disconnected` 1건
- `no sensitive fields stored`: 스냅샷 JSON에 `cwd` 값, `workflow` 값, `input` 키 문자열이 나오지 않음
- `statusPayload shape`: 키 집합이 spec §5.5 예시와 같음
- [ ] **3단계:** `node --test tests/node/mcp-auth.test.mjs tests/node/mcp-activity.test.mjs`를 실행합니다. 기대 결과: FAIL.
- [ ] **4단계:** 구현합니다. `server.mjs`는 `../../vendor/fastmcp/fastmcp.mjs`와 `./*.mjs`만 import합니다. stateless, `sseEndpoint` 비활성, host `127.0.0.1` 옵션은 O7에서 확인한 실제 이름을 씁니다.
- [ ] **5단계: 상태 클라이언트 단위 테스트**(`mcp-activity.test.mjs` 안에)
- `readMcpState` 4분기: 설정 없음, `enabled:false`, 401이면 `unauthorized`, 연결 거부, 800ms 초과면 `timeout`
- [ ] **6단계:** `node scripts/update-manifest.mjs`를 실행합니다.
- [ ] **7단계: 검증.** 대상 테스트 `mcp-auth`, `mcp-activity`, `mcp-tools`와 검사 `node scripts/vendor-fastmcp.mjs --check`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`가 통과해야 합니다.
- [ ] **8단계: 수용 후 커밋:** `feat(mcp): localhost MCP 서버와 상태 엔드포인트 추가`

**수용 기준:** T-3과 T-4가 통과하고 `lib/mcp` import 규칙을 지킵니다.

---

### Task 6: 서비스 유닛과 포트 선택(`lib/installer/mcp-service.mjs`)

**선행:** Task 4(`mcpPaths`, 포트 상수)

**파일**
- 생성: `lib/installer/mcp-service.mjs`, `tests/node/mcp-service.test.mjs`(T-5)
- 재생성: `MANIFEST.sha256`

**인터페이스(제공)**

```js
export function renderLaunchAgent({nodePath, entry, logFile}): string       // Label dev.arc.mcp, RunAtLoad/KeepAlive true
export function renderSystemdUnit({nodePath, entry}): string                // Restart=on-failure, RestartSec=2, WantedBy=default.target
export function serviceLayout({platform, userHome, env}): {kind:'launchd'|'systemd', unitPath}
// launchd: <userHome>/Library/LaunchAgents/dev.arc.mcp.plist
// systemd: ${XDG_CONFIG_HOME:-<userHome>/.config}/systemd/user/arc-mcp.service
export function createServiceManager({platform = process.platform, uid, userHome, env, run}):
{write({nodePath, entry, logFile}), start(), restart(), stop(), remove()}
// 각 메서드는 {ok:true} 또는 {ok:false, reason, command:string[], exitCode, path}를 반환
// run: (file, args, {env}) => Promise<{code, stdout, stderr}>
export async function choosePort({recorded, isListenable, isOwnServer}): Promise<number|null>
export async function waitForHealth({port, token, timeoutMs = 5000, intervalMs = 200, fetchImpl}): Promise<boolean>
```

- 명령열은 spec §5.7 표를 따릅니다.
- launchd 시작: `['launchctl',['bootstrap',`gui/${uid}`,unitPath]]`
- launchd 재시작: `kickstart -k gui/<uid>/dev.arc.mcp`
- launchd 해제: `bootout gui/<uid>/dev.arc.mcp`
- systemd 시작: `daemon-reload` 다음 `enable --now arc-mcp.service`
- systemd 재시작·해제도 §5.7 표의 명령을 씁니다.
- 사전 검사 `systemctl --user show-environment`가 실패하면 `service_manager_unavailable`입니다(PJ-4).

- [ ] **1단계: T-5 테스트**
- `launchagent render`: 문자열에 `<string>dev.arc.mcp</string>`, nodePath, `<userHome>/.arc/mcp/server/lib/mcp/server.mjs`, `server.log` 경로가 포함
- `systemd render`: `ExecStart=<nodePath> <entry>`, `Restart=on-failure`, `RestartSec=2`, `WantedBy=default.target`
- `xdg unit path`: `XDG_CONFIG_HOME=/x`이면 `/x/systemd/user/arc-mcp.service`
- `command sequences`: 기록용 run으로 start, restart, stop 명령열이 위와 같은지 확인
- `service_manager_unavailable`: `show-environment`가 exit 1이면 `{ok:false, reason:'service_manager_unavailable'}`이고 이후 명령 0회
- `command failure reports command, exit code, path`
- `health_timeout`: 항상 연결 거부를 돌려주는 fetch와 가짜 시계로 5000ms 후 false
- `port fallback`: 51790과 51791이 사용 중이면 51792, 10개 모두 사용 중이면 null(`port_unavailable`은 호출부에서 처리)
- `recorded port kept`: 기록된 51795가 listen 가능하면 51795
- `recorded port held by own server is kept`(Review Focus 3): listen 불가이고 `isOwnServer` true이면 51795
- [ ] **2단계:** 실행해 FAIL을 확인하고, **3단계:** 구현합니다.
- [ ] **4단계:** `node scripts/update-manifest.mjs`를 실행하고 `node --test tests/node/mcp-service.test.mjs`와 `npm run check:manifest`로 검증합니다.
- [ ] **5단계: 수용 후 커밋:** `feat(installer): MCP 서버 launchd/systemd 유닛과 포트 선택 추가`

**수용 기준:** T-5가 통과합니다. 테스트에서 실제 `launchctl`/`systemctl` 실행이 0회입니다(run 주입).

---

### S2: 중간 실측(O1, O4, O10)

**선행:** Task 5. 커밋하지 않으며, 담당은 S1과 같습니다.

- [ ] 실측용 `~/.arc/mcp/{config.json,token}`을 수동으로 쓰고 `node <worktree>/lib/mcp/server.mjs`로 서버를 기동합니다. 홈은 이 PC에 설치된 ARC 홈을 씁니다.
- [ ] **O1:** 로그인된 플랫폼마다 spec §5.6 형식으로 수동 등록하고 호스트 세션에서 `arc_status`를 실제로 호출합니다. 다음을 기록합니다.
- 클라이언트 버전
- Gemini·Grok에서 HTTP MCP가 동작하는 최소 버전(관측 버전과 동작 여부. 확정할 수 없으면 "미확인"이고 B4에 따라 등록을 시도함)
- Codex `experimental_use_rmcp_client` 필요 여부
- [ ] **O4:** Grok 쓰기 역할 자식에 `MCPTool(arc__*)` 형태의 거부 규칙을 주고, `arc` 도구 호출이 실제로 막히는지 확인합니다.
- [ ] **O10:** 위 호출이 남긴 Claude JSONL의 tool_use `name`과 `input` 구조, Codex rollout의 `McpToolCall`(`server`, `tool`, `arguments`가 문자열인지 객체인지)을 발췌해 기록합니다. 기록은 비밀값을 가린 형태로 합니다.
- [ ] 정리: 수동 등록, 서버 프로세스, `~/.arc/mcp`를 제거하고 원복을 확인합니다.

**분기**

| 결과 | 조치 |
|---|---|
| O1 Gemini·Grok 최소 버전 확정 | Task 7 디스크립터 `minVersion`에 기록합니다. 미확인이면 `null`(시도 후 결과 기록) |
| O1 Codex에 rmcp 플래그 필요 | Task 7 Codex 등록에 `experimental_use_rmcp_client = true` 편집을 포함합니다. 이는 spec §5.6이 O1에 맡긴 범위 안입니다. |
| O4 차단 입증 | Task 7에 Grok 등록과 `lib/runtime/grok-stream.mjs` 거부 규칙을 함께 넣습니다(분리 불가). |
| O4 미입증 또는 미확인 | Grok은 `unsupported`/`child_isolation_unverified`이고 grok-stream은 변경하지 않습니다(AC-5). |
| O1에서 어떤 플랫폼도 HTTP MCP 호출이 안 됨 | spec 가정이 무너진 것입니다. Task 7·8을 보류하고 Orchestrator가 사용자 결정으로 올립니다. |

---

### Task 7: 플랫폼 등록(`lib/installer/mcp-registration.mjs`)

**선행:** Task 4, S2

**파일**
- 생성: `lib/installer/mcp-registration.mjs`, `tests/node/mcp-registration.test.mjs`(T-6)
- 수정: `lib/installer/global-config.mjs`(Codex 표 편집 함수 추가. 기존 `renderWaitSettings`는 변경하지 않음)
- 수정: `lib/platforms/claude.mjs`, `codex.mjs`, `gemini.mjs`, `grok.mjs`(`mcp` 필드)
- 조건부 수정(O4 입증 시): `lib/runtime/grok-stream.mjs`, `shared/skill/runtime/grok-stream.mjs`(재생성), `tests/node/grok-bridge.test.mjs`
- 재생성: `MANIFEST.sha256`

**인터페이스(제공)**

```js
// 플랫폼 디스크립터
mcp: Object.freeze({supported: boolean, unsupportedReason: null|'child_isolation_unverified', method: 'cli'|'file',
configFile: ({home, userHome, env}) => string,   // Claude: (env.CLAUDE_CONFIG_DIR ?? userHome)/.claude.json, Codex: <home>/config.toml, Gemini: <home>/settings.json, Grok: <home>/config.toml
minVersion: string|null,                          // Claude '1.0.27', Codex '0.46.0', Gemini·Grok는 S2 결과 또는 null
versionCommand: string[]})                        // 예: ['claude','--version']
// global-config.mjs
export function renderCodexMcpServer(original, {url, token, header = 'http_headers'}): {content: Buffer|null, action, owned: boolean|null}
export function removeCodexMcpServer(original): {content: Buffer|null, action, owned: boolean|null}
// mcp-registration.mjs
export function isArcUrl(url): boolean                                  // ARC_URL_PATTERN
export async function registerPlatform({platform, descriptor, home, userHome, url, token, env, run, fs = node:fs}): RegistrationEntry
export async function unregisterPlatform({platform, descriptor, home, userHome, env, run, previous}): RegistrationEntry
// RegistrationEntry = {state:'registered'|'not_registered'|'not_installed'|'unsupported'|'user_entry'|'failed', method?, path?, reason?, updatedAt?}
```

- Claude 등록 절차
1. `claude mcp get arc`를 실행합니다.
2. 항목이 없으면 `claude mcp add --scope user --transport http arc <URL> --header "Authorization: Bearer <token>"`을 실행합니다.
3. 항목이 있으면 URL이 ARC 형식이고 `previous.state==='registered'`일 때만 `remove` 후 `add`합니다. 그렇지 않으면 `user_entry`입니다.
4. 실행 env는 `config.env`를 씁니다.
- Codex·Grok(TOML), Gemini(JSON) 편집: 결과를 다시 파싱했을 때 기대값과 다르면 쓰지 않고 `failed`/`verify_failed`로 기록합니다. 사용자 항목은 바꾸지 않습니다. Gemini 키는 `httpUrl`, `headers`입니다.
- 버전 비교: 버전이 최소 버전보다 낮으면 `unsupported`/`client_version_unsupported`입니다. 버전 명령이 실패하거나 파싱할 수 없으면 등록을 시도합니다(B4).
- Grok(O4 미입증): 항상 `{state:'unsupported', reason:'child_isolation_unverified'}`이고 파일을 건드리지 않습니다.

- [ ] **1단계: T-6 테스트**
- `claude add argv`: 기록 run의 인자가 위 명령과 정확히 같음
- `codex render new table`: 결과 TOML을 파싱하면 `mcp_servers.arc.url === 'http://127.0.0.1:51790/mcp'`이고 `http_headers.Authorization === 'Bearer <t>'`
- `gemini render`: `mcpServers.arc`가 `{httpUrl, headers}`이고 다른 키는 보존
- `ownership regex`: `51790`–`51799`는 true, `51800`, `localhost`, `https`, 경로 `/mcp/`는 false
- `foreign arc entry preserved`(Review Focus 4): url이 `http://example/mcp`면 `user_entry`이고 바이트가 같음. Codex 인라인 표 형태도 같음
- `unparsable settings untouched`: Gemini JSON이 깨져 있으면 `failed`/`verify_failed`이고 바이트가 같음
- `verify failure`: 파싱 결과가 기대와 다르게 나오는 입력이면 쓰지 않음
- `min version`: Claude `1.0.26`이면 `unsupported`/`client_version_unsupported`, 버전 명령이 ENOENT면 등록 시도
- `grok unsupported`: (O4 미입증) 파일과 명령 0회
- `unregister only owned`: ARC 소유 항목만 제거하고, 사용자 항목은 남기고 `user_entry`
- [ ] **2단계:** FAIL 확인, **3단계:** 구현합니다.
- [ ] **4단계(조건부, O4 입증):** `grok-stream.mjs`(:17, :24 근처)의 쓰기 역할 자식 거부 규칙에 S2에서 입증한 `MCPTool(arc__*)` 형태를 추가합니다. `grok-bridge.test.mjs`에 그 인자를 확인하는 사례를 넣고, Grok 디스크립터를 `supported:true`로 둡니다. 이어서 `node scripts/update-runtime-assets.mjs`를 실행합니다.
- [ ] **5단계:** `node scripts/update-manifest.mjs`
- [ ] **6단계: 검증.** 대상 테스트 `node --test tests/node/mcp-registration.test.mjs tests/node/global-config.test.mjs tests/node/platform-registry.test.mjs tests/node/gemini-platform.test.mjs tests/node/grok-platform.test.mjs`를 실행합니다. 조건부로 `grok-bridge.test.mjs`, `runtime-assets.test.mjs`, `node scripts/update-runtime-assets.mjs --check`도 실행합니다. `npm run check:manifest`가 통과해야 합니다.
- [ ] **7단계: 수용 후 커밋:** `feat(installer): 플랫폼별 ARC MCP 등록과 소유 판정 추가`

**관련 테스트 이유:** global-config(같은 파일의 Codex 편집), platform-registry·gemini/grok-platform(디스크립터 필드 고정 여부)

**고정 소비자 확인 필요:** 플랫폼 디스크립터의 키 집합을 고정하는 테스트가 있으면 갱신합니다(Scouter L2).

**수용 기준:** T-6이 통과하고 AC-5를 충족합니다.

---

### Task 8: MCP 단계와 관리 흐름 연결

**선행:** Task 5, 6, 7

**파일**
- 생성: `lib/management/mcp.mjs`, `tests/node/mcp-lifecycle.test.mjs`(T-7)
- 수정: `lib/management/operations.mjs`(`executeOperation` :165-190, `executeCompositeOperation` :124-151 반환 직전)
- 수정: `lib/management/update.mjs`(`upgradeAndReapply` :24 이후, 업그레이드와 재적용이 성공한 뒤)
- 수정(OJ-1): `lib/management/reapply.mjs:84`, `lib/tui/app.mjs:78`(운영 context에 `mcp: createMcpStep()` 주입), `tests/node/run-suites.mjs`(spawn env에 `ARC_MCP_SYSTEM: 'off'`)
- 테스트 수정: `install.test.mjs`, `upgrade-cli.test.mjs`, `uninstall.test.mjs`, `gemini-install.test.mjs`, `grok-install.test.mjs`, `installed-layout-golden.test.mjs`(주입 실행기 사례 추가)
- 재생성(개정 3): `tests/node/fixtures/installed-layout-golden.json`. Task 1·2가 바꾼 `command.mjs`, `role-bridge-args.mjs`, `role-supervisor.mjs`의 설치 사본 해시가 fixture에 반영되지 않아 기준 `92ef276d`에서는 통과하던 golden 테스트가 `197f711a`에서 실패합니다(T8 Implementer 보고, Orchestrator 재현). 해시 항목만 현재 설치 결과로 갱신하고 다른 항목은 바꾸지 않습니다.
- 재생성: `MANIFEST.sha256`

**인터페이스**
- 사용: Task 4 `readMcpConfig`/`writeMcpConfig`/`readToken`/`writeToken`/`createToken`/`pickEnv`/`mcpPaths`/`arcUrl`, Task 6 `createServiceManager`/`choosePort`/`waitForHealth`, Task 7 `registerPlatform`/`unregisterPlatform`, 디스크립터 `mcp`
- 제공:

```js
export function createMcpStep({run, platform = process.platform, uid = process.getuid(), fetchImpl = fetch, now = () => new Date(),
isListenable, packageRoot}):
{ensure(context, {restart}): Promise<McpStepResult>,       // 설치·Configure Apply·preset·composite·업그레이드
 enable(context): Promise<McpStepResult>, disable(context): Promise<McpStepResult>,
 removePlatform(context, platform): Promise<McpStepResult>, removeAll(context): Promise<McpStepResult>}
// McpStepResult = {status:'ok'|'failed'|'skipped', reason?, registrations, rows: string[]}   // rows는 'MCP: '로 시작
export async function runMcpStep(context, kind, result): Promise<result>   // context.mcp가 없으면 result 그대로(OJ-1)
```

- 순서는 spec §7 표를 따릅니다.
- ensure: 서버 파일을 `<serverDir>.tmp-<pid>`에 패키지 상대 배치로 복사(`lib/mcp/*.mjs`, `vendor/fastmcp/*`)한 뒤 rename 교체합니다(PJ-5). 그다음 config를 갱신합니다(`enabled` 보존, 최초 `true`, `nodePath=process.execPath`, `env`, `homes`, `packageVersion` 재기록, `registrations` 4키). 이어서 enabled이면 유닛 쓰기, start 또는 restart, health 확인, 등록 순서로 진행하고, disabled이면 파일과 설정만 갱신합니다.
- 업그레이드는 항상 restart합니다.
- 남은 설치 플랫폼이 0이면 removeAll을 실행합니다. removeAll은 등록 제거, 해제, 유닛 삭제, `~/.arc/mcp` 삭제를 하고, `~/.arc`가 비었으면 그것도 삭제합니다.
- disable은 등록 제거, 해제, `enabled:false` 기록 순서이고, 결과는 플랫폼별 실제 상태입니다(J28).
- 실패 처리: `port_unavailable`, `service_manager_unavailable`, `health_timeout`이면 등록하지 않습니다. 결과 code는 바꾸지 않고 `rows`와 `result.mcp`에 남깁니다. 서비스 상태를 알 수 없으면 행에 명령, 종료 코드, 경로를 넣습니다.
- 행 형식(PJ-7): `MCP: On · Claude registered · Codex registered · Gemini not installed · Grok not supported`, 실패는 `MCP: failed (health_timeout) — <command> exit <code> <path>`

- [ ] **1단계: T-7 테스트**(임시 userHome, 기록 run, 가짜 fetch, 패키지 루트는 저장소)
- `install then upgrade restarts and keeps enabled:false`: 설치 후 disable, 업그레이드 순서로 실행하면 restart 0회, 등록 0회, `enabled:false` 유지. enabled 상태 업그레이드는 `kickstart -k` 1회(AC-6)
- `remove one platform`: 해당 등록만 해제하고, `homes`에서 빠지며, restart 1회
- `remove last platform deletes everything`(AC-8): `~/.arc/mcp`, unit 파일, ARC 소유 등록이 없고, 사용자 Codex `[mcp_servers.arc]`(foreign url)는 남음. `~/.arc`가 비어 있으면 삭제
- `on/off transactions and partial failure`: Codex 등록이 실패하면 `registrations.codex.state==='failed'`이고 행에 표시됨. 다음 ensure에서 다시 맞춤
- `mcp step failure keeps install code`: `health_timeout`이 나도 `result.code===0`이고 `messages`에 `MCP: failed (health_timeout)` 포함
- `installed copy imports without package`: 복사본만 임시 위치로 옮긴 뒤 `import(<copy>/lib/mcp/server.mjs)`가 성공
- `ensure repairs corrupt config`(Review Focus 5)
- `permissions`: 디렉터리 0700, `config.json`과 `token` 0600, token 43자
- `no context.mcp means no side effects`: 기존 호출 형태에서는 run 0회이고 결과가 같음
- `real runner skips under ARC_MCP_SYSTEM=off`: 기본 실행기가 `ARC_MCP_SYSTEM=off`에서 시스템 명령 0회, `MCP: skipped (disabled_by_environment)`
- `real runner skips on home override`: `context.userHome`이 실제 홈과 다르면 시스템 명령 0회, `MCP: skipped (home_override)`
- [ ] **2단계: 기존 테스트 사례 추가.** install, upgrade-cli, uninstall, gemini-install, grok-install, installed-layout-golden에 "주입한 MCP 단계가 있으면 결과 행만 추가되고 나머지는 같다"는 사례를 1개씩 넣습니다.
- [ ] **3단계:** FAIL 확인, **4단계:** 구현, **5단계:** `node scripts/update-manifest.mjs`
- [ ] **6단계: 검증.** 대상 테스트 `node --test tests/node/mcp-lifecycle.test.mjs tests/node/install.test.mjs tests/node/upgrade-cli.test.mjs tests/node/uninstall.test.mjs tests/node/gemini-install.test.mjs tests/node/grok-install.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/management-operations.test.mjs tests/node/upgrade-reapply.test.mjs`와 `npm run check:manifest`가 통과해야 합니다.
- [ ] **7단계: 수용 후 커밋:** `feat(management): 설치·업그레이드·제거에 MCP 단계 연결`

**관련 테스트 이유:** management-operations(executeOperation 호출 19곳), upgrade-reapply(reapply 경로)

**수용 기준:** AC-6, AC-8을 충족하고 J9를 지킵니다. 테스트에서 실제 서비스나 클라이언트 명령 실행이 0회입니다.

---

### Task 9: TUI MCP 화면

**선행:** Task 5(`readMcpState`), Task 8(`enable`/`disable`)

**파일**
- 수정: `lib/tui/render.mjs`(`cellWidth` :12에 U+25CF, U+25CB, U+25CC, U+26A0를 1칸으로 추가)
- 수정(개정 4): `lib/tui/interface.mjs`, 필요하면 `lib/tui/render.mjs`의 제목 렌더링. T9 Implementer가 확인한 결과 `ui.menu`는 `info` 행을 항상 선택 행 앞에 두고 제목 스피너를 `busy` 화면에서만 그려, 승인 시안 [A](선택 행 `Server`가 상태 행 위, 제목에 스피너와 `live · 1s`)를 표현할 수 없습니다. `ui.menu`에 선택형 옵션(예: 선택 행 뒤에 `info`를 두는 배치, 갱신마다 계산하는 제목 접미사)을 추가합니다. 기본값은 기존 동작과 같아야 하며 기존 메뉴 화면 출력은 바뀌지 않아야 합니다. 관련 기존 테스트(`tui-interface`가 있으면 포함)를 대상 검사에 넣습니다.
- 생성: `lib/tui/mcp.mjs`
- 수정: `lib/tui/app.mjs`(:13 home에 `{id:'mcp',label:'MCP'}`를 Status와 Uninstall 사이에 추가, `info` 첫 행 [D], 선택 시 화면 진입)
- 생성: `tests/node/tui-mcp.test.mjs`(T-8)
- 수정: `tests/node/tui-app.test.mjs`(5곳), `tests/node/tui-app-pty.test.mjs`(1곳), 필요하면 `cli.test.mjs`·`cli-pty.test.mjs`·`tui-render.test.mjs`
- 재생성: `MANIFEST.sha256`

**인터페이스(제공)**

```js
export function mcpHomeLine(state, {callsInWindow}): {text, tone}       // spec §9.3 표
export function mcpScreenRows(state, {width, now, spinnerFrame}): string[] // [A]/[B]/Not set up/Not responding
export function mcpConfirmRows(kind:'on'|'off', {targets:[{platform, path}]}): {title, rows, action:{label, tone}}
export async function runMcpScreen({ui, context, api, readState = readMcpState, setInterval, clearInterval}): Promise<void>
```

- 1초 타이머가 `readState({timeoutMs:800})`로 캐시를 갱신하고, `ui.menu('MCP Server',['Server'],{backRow:true, info:()=>mcpScreenRows(cache,…), refreshMs:1000, onHorizontal})`가 그 캐시를 그립니다. 이 구조로 안 될 때만 interface.mjs와 terminal.mjs를 바꾸며, 그 경우 멈추고 보고합니다.
- 문구는 spec §9.2 그대로입니다. 고지문 "Calls that fell back to direct node calls are not counted.", [C-on] 경고 "MCP calls run outside the host CLI sandbox with your user permissions.", 설치된 플랫폼이 없을 때 "Install ARC with Configure first."
- 오류 kind 표시는 `client_disconnected`가 `timeout`, `runtime_error`가 `runtime error`, `server_error`가 `server error`입니다. Top tools는 상위 3개입니다.
- 파일 경로 표시는 디스크립터 `mcp.configFile`을 `~/` 기준으로 축약합니다(Claude는 `~/.claude.json`).

- [ ] **1단계: T-8 테스트**
- `[A] on rows`: 고정 상태(51790, Claude 128 calls, …)에서 행에 `Health              ● Responding (3 ms)`, `Claude     ● Yes`, `Grok       ◌ Not supported`, Top tools 3개, 고지문이 포함
- `[B] off rows`: `⚠ MCP is off. Orchestrator uses direct node calls on every platform.`이 있고, 등록 대상 문구에 `unsupported` 플랫폼이 빠짐
- `[C] confirm off`: `Turn off`가 danger 톤이고 경로는 registered 플랫폼만
- `[C-on] confirm on`: `Turn on`이 confirm 톤이고 샌드박스 고지 줄이 warn 톤
- `[D] home line`: 4개 상태가 §9.3 문자열·톤과 같음(`MCP ● On · 23 calls in 5 min`, `MCP ● Not responding`, `MCP ⚠ Off`, `MCP ◌ Not set up`)
- `platform state mapping`: 6개 state가 §9.3 두 번째 표와 같음
- `not responding reasons`: `● Not responding — unauthorized` 등 3종
- `no response shows dashes`
- `small terminal truncation`: 폭 40에서 모든 행이 `cellWidth(row) <= 40`
- `refresh uses cache`: 1초 tick 3회에 readState 3회, info 호출은 캐시만 사용(추가 fetch 0회)
- `cellWidth symbols`: 네 기호가 각각 1
- `corrupt config shows not set up`(Review Focus 5)
- `no installed platform`: 안내 문구만 보이고 토글이 비활성
- `off flow calls disable after confirm only`: Back이면 disable 0회
- [ ] **2단계:** 기존 home 메뉴 기대값(Configure, Status, MCP, Uninstall, Exit)을 갱신합니다.
- [ ] **3단계:** FAIL 확인, **4단계:** 구현, **5단계:** `node scripts/update-manifest.mjs`
- [ ] **6단계: 검증.** 대상 테스트 `node --test tests/node/tui-mcp.test.mjs tests/node/tui-app.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-render.test.mjs tests/node/cli.test.mjs tests/node/cli-pty.test.mjs tests/node/menu-label-residual.test.mjs`와 `npm run check:manifest`가 통과해야 합니다.
- [ ] **7단계: 수용 후 커밋:** `feat(tui): MCP on/off와 실시간 상태 화면 추가`

**관련 테스트 이유:** tui-render(cellWidth 변경), menu-label-residual(메뉴 라벨 고정 가능성), cli·cli-pty(home 메뉴)

**수용 기준:** AC-7을 충족합니다(T-8과 Task 8의 enable/disable).

---

### Task 10: `arc watch` ARC MCP 호출 표시

**선행:** S2(O10). 다른 태스크와 독립입니다.

**파일**
- 수정: `lib/watch/normalize-claude.mjs`(:275-283 분기 앞), `lib/watch/normalize-codex.mjs`(:190)
- 테스트: `tests/node/watch-normalize-claude.test.mjs`, `tests/node/watch-normalize-codex.test.mjs`(:179 사례를 비-arc 전용으로 분리), 필요하면 `watch-watcher.test.mjs`
- 재생성: `MANIFEST.sha256`

**인터페이스(제공):** `export function arcMcpCallText(toolName: string, args: unknown): string|null`을 `normalize-claude.mjs`에 둡니다. `normalize-codex.mjs`는 이를 import합니다(PJ-8). 반환값은 `arc <command>` 뒤에 ` · key value`가 이어진 문자열이고, `maskSecrets`·`sanitizeText`를 거쳐 `clipCodePoints`로 200자에서 자른 결과입니다. 이벤트는 `emit('tool', {tool:'arc', text})`입니다.

- [ ] **1단계: T-9 테스트**(두 파일)
- `claude arc call`: name `mcp__arc__arc_prepare_dispatch`, input `{platform:'codex',cwd:'/w',workflow:'mcp-server-20261214',input:{role:'arc_implementer',taskId:'T3',brief:'…'}}`가 `arc prepare-dispatch · platform codex · workflow mcp-server-20261214 · role arc_implementer · task T3`
- `handoff names`: `arc_handoff_record_save_revision`은 `arc handoff-record save-revision`, `revision`, `name` 키 순서 확인
- `excluded keys hidden`: brief, content, allowedPaths, cwd, waitMs 값이 text에 나오지 않음
- `non-identifier values omitted`: `taskId:'a b'`, 65자 문자열, 객체 값은 생략하고 정수는 표시
- `masking applied`: 토큰 형태 값이 마스킹됨
- `codex arguments string and object`: JSON 문자열과 객체 모두 같은 결과, 파싱 실패면 `arc status`만
- `codex server must be arc`: `server:'other'`이고 `tool:'arc_status'`이면 기존 비-arc 숨김 경로
- `non-arc mcp args hidden`(:179 유지)
- [ ] **2단계:** FAIL 확인, **3단계:** 구현(O10에서 확인한 실제 구조를 따름), **4단계:** `node scripts/update-manifest.mjs`
- [ ] **5단계: 검증.** 대상 테스트 `node --test tests/node/watch-normalize-claude.test.mjs tests/node/watch-normalize-codex.test.mjs tests/node/watch-watcher.test.mjs tests/node/watch-import-graph.test.mjs tests/node/watch-render.test.mjs`와 `npm run check:manifest`가 통과해야 합니다.
- [ ] **6단계: 수용 후 커밋:** `feat(watch): ARC MCP 호출을 식별 인자와 함께 표시`

**관련 테스트 이유:** watch-import-graph(normalize-codex → normalize-claude import 추가), watch-render(렌더 경로 불변 확인)

**수용 기준:** AC-9를 충족합니다.

---

### Task 11: 역할 정책 계약과 안내 문서

**선행:** S1(O2 → `CLI_ONLY_COMMANDS` 서술), S2(O4 → Grok 서술), Task 1·2(같은 재생성 산출물을 쓰므로 뒤에 둠). MANIFEST를 마지막으로 정리하도록 가능한 한 마지막에 둡니다.

**파일**
- 수정: `lib/policy/role-policy.json`(`git.specialists-deny` 바로 뒤에 새 규칙 추가, PJ-9)

```json
{"id":"mcp.specialists-deny","roles":["scouter","architect","planner","implementer","tester","reviewer"],"effect":"deny",
 "operations":["arc-mcp-call"],"evidence":["role-contract"],"authority":"orchestrator",
 "text":"Specialists MUST NOT call ARC MCP tools (`arc_*` on server `arc`); return runtime needs to Orchestrator.",
 "controls":{"codex":"prompt","claude":"prompt","gemini":"prompt","grok":"prompt"}}
```

- 수정(개정 5): `lib/policy/placement.mjs`. `validatePolicyProjections`는 모든 규칙이 Orchestrator 관리 projection 중 한 곳 이상에 있어야 통과합니다. 기존 `git.specialists-deny`처럼 `mcp.specialists-deny`를 `assignment`와 `handoff` projection에 추가해, Orchestrator가 역할 배정·인계 때 이 금지를 알게 합니다.
- 재생성(개정 6): `tests/node/fixtures/instruction-contracts.json`(원본·배포용 `role-policy.json` SHA-256 2개), `tests/node/fixtures/installed-layout-golden.json`(설치되는 references·프로필 해시). 바뀐 파일의 해시 항목만 갱신합니다. 대상 검사에 `installed-layout-golden.test.mjs`, `rule-pins.test.mjs`를 추가합니다.
- 재생성(순서 고정): `npm run update:role-policy`(관리 섹션 대상 전체) → `node scripts/update-runtime-assets.mjs`(`shared/skill/runtime/role-policy.json`) → `node scripts/update-manifest.mjs`
- 수정: `shared/skill/references/coordination-common.md`
- :99-103 다음에 `<a id="coordination-runtime-invocation-path"></a>`와 `## Runtime invocation path`를 영어로 추가합니다.
- 내용은 다음과 같습니다.
  - §5.2 규칙 1–4(`CLI_ONLY_COMMANDS`는 O2 결과로 명시하고, 비었으면 "currently none")
  - mutation과 읽기 전용 명령 목록
  - handoff 예비 순서 MCP→CLI→inline
  - 도구명과 CLI 명령 대응표 16행
  - 샌드박스 고지(MCP 경로는 호스트 샌드박스 승인 절차를 거치지 않음)
  - Grok 상태(O4 결과)
- 수정: `claude|codex|gemini|grok/skill/references/coordination.md`(같은 anchor의 "Shared text for this section" 스텁, claude:75-78 형식)
- 수정(참조 한 줄 "Prefer the MCP path under [Runtime invocation path](…)."):
- `shared/skill/references/cooperative-cli.md`(:214 근처)
- `git-recovery-common.md`(:13, :15)
- `handoff-common.md`(:60, :148)
- `planning-common.md`(:281)
- 4개 플랫폼의 `skill/references/worktree-creation.md`(:6)
- 수정: `README.md`, `README-ko.md`(설치 항목, "ARC 관리" 표에 `arc` → MCP, "세션 지켜보기" 한 줄, `npm uninstall -g`만 하지 말고 `arc` → Uninstall로 제거하라는 안내(J43))
- 수정: `docs/harness-operation.md`, `docs/harness-operation-ko.md`(설치 항목, :193 watch 숨김 표 예외, "실행 지원" 절의 D-Sandbox)

- [ ] **1단계: 실패하는 테스트**(`role-policy.test.mjs`): `mcp.specialists-deny` 규칙이 spec §11 값과 같고, 6개 전문 역할의 관리 섹션에 한 줄이 나타나며, Orchestrator 쪽에는 `git.specialists-deny`와 같은 `assignment`·`handoff` projection에만 나타남(개정 5)
- [ ] **2단계:** 규칙을 추가하고 재생성 3단계를 순서대로 실행합니다.
- [ ] **3단계:** 문서를 수정합니다. anchor 링크는 플랫폼 스텁이 가리키는 상대 경로가 실제 anchor와 일치해야 합니다.
- [ ] **4단계: 검증.** 대상 테스트 `node --test tests/node/role-policy.test.mjs tests/node/runtime-assets.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/agent-fragments.test.mjs tests/node/profile-render.test.mjs tests/node/instruction-layout.test.mjs tests/node/skill-sources.test.mjs`와 검사 `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check`, `npm run check:manifest`가 통과해야 합니다.
- [ ] **5단계: 수용 후 커밋:** `docs(policy): ARC MCP 경로 안내와 전문 역할 MCP 호출 금지 계약 추가`

**관련 테스트 이유:**
- agent-fragments, profile-render: 관리 섹션이 들어가는 프로필 렌더
- instruction-layout, skill-sources: references 구조와 anchor
- cooperative-cli-examples: 예시 문서

이들이 실제로 고정하는지는 Scouter L3로 확인합니다.

**수용 기준:** AC-3(문서 규칙)을 충족하고, 검사 3종이 통과합니다.

---

### Task 12: `arc_status` 요약 보기(D-StatusView, 개정 7)

**선행:** Task 11

**파일**
- 수정: `src/mcp/tools.mts`(`arc_status` 입력 스키마에 선택 `view`, 요약 변환 함수, 도구 설명)
- 재생성(빌드 출력): `lib/mcp/tools.mjs`(필요하면 `lib/mcp/server.mjs`)
- 필요하면 수정: `src/mcp/server.mts`
- 테스트: `tests/node/mcp-tools.test.mjs`
- 재생성: `MANIFEST.sha256`

**인터페이스:** `export function summarizeStatus(result: unknown): unknown`을 `tools.mts`에 둡니다. 규칙은 spec §5.1 "`arc_status` 보기"를 그대로 따릅니다.

- [ ] **1단계: 실패하는 테스트**: 기본(`view` 없음)이 요약, `view:"summary"` 같음, `view:"full"`은 직접 CLI 결과와 같음, 요약 키 집합이 spec과 같음, 비종결 intents·미종결 findings만 남음, `omitted` 정렬, 오류 결과는 그대로, 다른 도구에 `view`를 주면 입력 오류, 실제 크기 검사(테스트용 큰 상태를 만들어 요약 JSON이 100,000자 이하).
- [ ] **2단계:** FAIL 확인, **3단계:** 구현, `node scripts/build-mcp.mjs`, `node scripts/update-manifest.mjs`
- [ ] **4단계: 검증.** `node --test tests/node/mcp-tools.test.mjs tests/node/mcp-auth.test.mjs tests/node/mcp-build.test.mjs`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`
- [ ] **5단계: 수용 후 커밋:** `feat(mcp): arc_status 요약 보기 추가`

**수용 기준:** AC-12(크기 기준은 최종 검증에서 이 저장소 실제 상태로 다시 확인).

---

### Task 13: 전체 회귀에서 드러난 회귀 수정(개정 8)

**선행:** Task 12. final-mode Tester의 전체 회귀(`npm test`, HEAD `9d8433ec`)에서 16건이 실패했습니다. Orchestrator가 기준 `92ef276d`에서 같은 파일을 다시 실행해 분류했습니다.
- 기존 실패(범위 밖, 수정하지 않음): `plan.test.mjs` 8건, `visual-companion.test.mjs` 1건. 기준에서도 같은 결과입니다.
- 이번 변경의 회귀 7건(수정 대상):
  - `capability-surfaces.test.mjs` 1건, `grok-install.test.mjs` 1건: Uninstall 화면에 기대한 Zeta·Grok 행이 없음
  - `grok-platform.test.mjs` 1건: controls 항목 수 18 대 기대 17(Task 11의 `mcp.specialists-deny` 추가)
  - `hardcoding-residual.test.mjs` 1건: `lib/installer/mcp-registration.mjs:137`, `:171`의 플랫폼 문자열 분기가 허용 목록 밖
  - `runtime-versions.test.mjs` 3건: Task 1·2가 바꾼 런타임 모듈 해시가 고정값과 다름

**원칙:** 원인을 먼저 밝힙니다. 동작이 spec대로 의도된 변경이면 테스트 고정값을 그 저장소의 기존 갱신 관례대로 바꾸고, 아니면 코드를 고칩니다. 플랫폼 분기는 디스크립터 필드로 옮깁니다(허용 목록을 넓히지 않음). `lib/mcp`·`src/mcp`는 바꾸지 않습니다.

**파일(필요한 것만):** `lib/installer/mcp-registration.mjs`, `lib/platforms/{claude,codex,gemini,grok}.mjs`, `lib/tui/app.mjs`, `lib/tui/mcp.mjs`, `lib/management/*.mjs`, 위 5개 테스트 파일, `tests/node/mcp-registration.test.mjs`, `MANIFEST.sha256`

- [ ] **검증:** 위 5개 파일과 `mcp-registration`, `mcp-lifecycle`, `tui-mcp`, `tui-app`, `uninstall`, `platform-registry` 테스트, `npm run check:manifest`
- [ ] **수용 후 커밋:** `fix: 전체 회귀에서 드러난 MCP 변경 회귀 수정`

---

### Task 14: Claude 등록 조회 부재 판정 수정(S3 결함, 개정 9)

**선행:** Task 13. S3 설치에서 Claude 등록이 `lookup_failed`로 실패했습니다. Claude CLI 2.1.346의 `claude mcp get arc`는 항목이 없을 때 종료 코드 1과 stderr `No MCP server named "arc". Configured servers: …`를 냅니다(Orchestrator 실측). `lib/installer/mcp-registration.mjs:27`의 `claudeAbsent`는 `No MCP server found with name: arc`만 인식합니다.

**파일:** `lib/installer/mcp-registration.mjs`, `tests/node/mcp-registration.test.mjs`, `MANIFEST.sha256`

- [ ] 두 형식(구형 `No MCP server found with name: arc`, 신형 `No MCP server named "arc".` 뒤에 다른 문장이 이어지는 형태)을 모두 부재로 인식하고, 다른 이름(`arc2` 등)이나 다른 오류는 계속 `lookup_failed`입니다. 등록·해제 양쪽 경로에 실측 출력 그대로의 사례를 추가합니다(RED 먼저).
- [ ] 검증: `node --test tests/node/mcp-registration.test.mjs tests/node/mcp-lifecycle.test.mjs`, `npm run check:manifest`
- [ ] 커밋: `fix(installer): 신형 Claude CLI의 MCP 항목 부재 메시지 인식`

---

### Task 15: 상태 엔드포인트의 등록 상태를 요청 시점 config로 응답(S3 결함, 개정 10)

**선행:** Task 14. S3에서 TUI로 Off 후 On 하면 서버가 먼저 시작된 뒤 등록이 config에 기록됩니다. `src/mcp/server.mts`의 `/arc/status`는 시작 시점 config의 `registrations`와 `enabled`를 계속 응답하므로, 실제로는 `registered`인데 MCP 화면에 Claude·Codex가 `○ No`로 남습니다(서버 재시작 전까지). TUI는 `status.registrations`를 config보다 우선합니다(`lib/tui/mcp.mjs:27`).

**파일:** `src/mcp/server.mts`, `lib/mcp/server.mjs`(빌드 산출물), `tests/node/mcp-activity.test.mjs`, `MANIFEST.sha256`

- [ ] `/arc/status` 요청마다 `readMcpConfig(userHome)`로 config를 다시 읽어 `registrations`와 `enabled`를 응답합니다. 읽기에 실패하면 시작 시점 값을 씁니다. `port`(실제 바인딩 포트), `packageVersion`, 토큰 처리와 인증 순서는 바꾸지 않습니다. 도구 실행 경로는 바꾸지 않습니다.
- [ ] 테스트(RED 먼저): 서버 시작 후 config의 등록을 바꾸면 다음 `/arc/status`에 반영되고, config가 깨지면 시작 시점 값으로 응답합니다. 실제 서비스나 사용자 홈은 쓰지 않습니다.
- [ ] 검증: `node scripts/build-mcp.mjs --check`, `node --test tests/node/mcp-activity.test.mjs tests/node/mcp-auth.test.mjs tests/node/tui-mcp.test.mjs`, `npm run check:manifest`
- [ ] 커밋: `fix(mcp): 상태 엔드포인트가 현재 등록 상태를 응답`

---

### 최종 Reviewer 수정(개정 11, spec 개정 4 D-Review)

기존 cooperative 워크플로는 T15를 CLI 밖에서 커밋한 뒤 HEAD 불일치로 멈췄습니다. 사용자 결정에 따라 아래 태스크는 역할 분리만 유지합니다. Implementer는 prepare-dispatch로 실행하고, Reviewer가 재확인하며, 커밋은 Orchestrator가 직접 합니다(cooperative 장부 기록 없음). 각 태스크의 Implementer는 관련 테스트와 마지막에 `npm test`를 `ARC_MCP_SYSTEM=off`로 실행해 보고합니다.

### Task 16: launchd Off 지속과 재시작 때 유닛 재로드(Reviewer #1, #4)

**파일:** `lib/installer/mcp-service.mjs`, `lib/management/mcp.mjs`(필요 시), `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `MANIFEST.sha256`

- [ ] spec §5.7 개정 4의 명령표대로: 시작은 `launchctl enable` 후 bootstrap, 이미 로드돼 있으면 `kickstart -k`. 재시작은 로드돼 있으면 bootout 후 bootstrap. 중지·해제는 bootout 후 `launchctl disable`. systemd 재시작은 `daemon-reload` 후 `restart`.
- [ ] 테스트: Off 뒤 plist가 남아도 disable이 기록되는지, 재로그인을 흉내 낸 "이미 로드됨" 상태에서 On이 성공하는지, 재시작이 정의를 다시 읽는 명령 순서인지(주입 실행기).
- [ ] 커밋: `fix(installer): macOS MCP 끄기 지속과 재시작 시 유닛 재로드`

### Task 17: 런타임 호스트 서비스 경로의 io.env 사용(Reviewer #2)

**파일:** `shared/skill/runtime/{host-service,native-host-service,tool-access,role-supervisor}.mjs`와 대응하는 `lib/runtime/*` 사본(존재하는 경우), 관련 `tests/node/*` 테스트, `MANIFEST.sha256`, 런타임 해시 기준 파일(필요 시 `scripts/update-runtime-assets.mjs`)

- [ ] spec §6.2 개정 4: 런타임 명령 context의 env(MCP 경로는 `io.env`, CLI 경로는 `process.env`)를 Playwright `npm root -g` 탐색, 실행기 env, preflight까지 전달합니다. CLI 경로 동작은 바뀌지 않아야 합니다.
- [ ] 테스트: 최소 PATH 프로세스 env와 다른 `io.env.PATH`를 주었을 때 npm 탐색이 `io.env.PATH`를 쓰는지.
- [ ] 커밋: `fix(runtime): 호스트 서비스 경로에 호출별 env 전달`

### Task 18: env 허용 목록에 네트워크·인증 변수 추가(Reviewer #3)

**파일:** `src/mcp/config.mts`, `lib/mcp/config.mjs`(빌드), `tests/node/mcp-env.test.mjs`, `MANIFEST.sha256`

- [ ] spec §5.3 개정 4의 이름·접두사 목록. `ARC_BRIDGE_CHILD`, `ARC_MCP_SYSTEM` 제외. env 값이 상태 응답·로그·TUI·watch에 나오지 않는지 확인합니다.
- [ ] 커밋: `feat(mcp): 서버 env 허용 목록에 네트워크·인증 변수 추가`

### Task 19: ARC 소유 항목의 사용자 키 보존(Reviewer #5)

**파일:** `lib/installer/mcp-registration.mjs`, `lib/installer/global-config.mjs`, `tests/node/mcp-registration.test.mjs`, `MANIFEST.sha256`

- [ ] spec §5.6 개정 4: Codex·Grok `[mcp_servers.arc]`, Gemini `mcpServers.arc`에서 관리 키만 바꾸고 다른 키·헤더를 보존. 제거는 지금처럼 항목 전체 삭제.
- [ ] 커밋: `fix(installer): ARC MCP 항목 재등록 시 사용자 키 보존`

### Task 20: 토큰 argv 제외와 설정 파일 권한(Reviewer #6)

**파일:** `lib/installer/mcp-registration.mjs`, `lib/management/mcp.mjs`(실행기가 stdin을 넘겨야 하면), `tests/node/mcp-registration.test.mjs`, `MANIFEST.sha256`

- [ ] Claude 등록을 `claude mcp add-json --scope user arc -` + stdin JSON으로 바꿉니다. 조회·제거·소유 판정은 그대로.
- [ ] 토큰을 쓰는 Codex·Gemini·Grok 설정 파일이 그룹·기타 읽기 권한을 주면 0600으로 좁힙니다.
- [ ] 테스트: 실행기 argv 어디에도 토큰이 없음, stdin JSON 내용, 파일 모드 변경.
- [ ] 커밋: `fix(installer): MCP 토큰을 argv에서 빼고 설정 파일 권한 축소`

---

### Task 21: 최종 Reviewer 재확인 지적 수정(개정 12, spec 개정 5 D-Review2)

**파일:** `lib/management/mcp.mjs`, `lib/installer/mcp-service.mjs`, `lib/installer/mcp-registration.mjs`, `lib/installer/global-config.mjs`, `tests/node/mcp-service.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `tests/node/mcp-registration.test.mjs`, `MANIFEST.sha256`

- [ ] N1: `systemctl --user` 실행 env에 실행 시점의 `XDG_RUNTIME_DIR`·`DBUS_SESSION_BUS_ADDRESS`를 더합니다(있을 때만). `config.env`에는 기록하지 않습니다.
- [ ] N2: launchd 재시작에서 bootout·bootstrap 전에 `launchctl enable`을 실행합니다.
- [ ] Q1: Claude `add-json -`(stdin)이 0이 아닌 코드로 끝나면 `claude mcp add ... --header`로 한 번 다시 시도합니다.
- [ ] Q2: ARC 소유 항목 재등록 시 대소문자만 다른 Authorization 헤더를 지우고 `Authorization` 하나만 남깁니다(Codex·Grok·Gemini).
- [ ] 테스트(RED 먼저), 검증: `node --test tests/node/mcp-service.test.mjs tests/node/mcp-lifecycle.test.mjs tests/node/mcp-registration.test.mjs`, `npm run check:manifest`
- [ ] 커밋: `fix(mcp): Linux user bus env, 재시작 enable, Claude 등록 예비 경로`

---

## 최종 검증(모든 태스크 수용 후)

**합친 대상 테스트(출처 태스크)**
- 신규: mcp-tools·mcp-env(4), mcp-auth·mcp-activity(5), mcp-service(6), mcp-registration(7), mcp-lifecycle(8), tui-mcp(9), mcp-vendor(3)
- 기존
- Task 1: runtime-cli, runtime-installed-entry, native-host-service
- runtime-assets: Task 1, 2, 7, 11
- Task 2: role-bridge-args, bridge-args-golden, role-observe
- Task 3: package, models, release-artifact, manifest
- Task 7: global-config, platform-registry, gemini-platform, grok-platform, 조건부 grok-bridge
- Task 8: install, upgrade-cli, uninstall, gemini-install, grok-install, installed-layout-golden, management-operations, upgrade-reapply
- Task 9: tui-app, tui-app-pty, tui-render, cli, cli-pty, menu-label-residual
- Task 10: watch-normalize-claude, watch-normalize-codex, watch-watcher, watch-import-graph, watch-render
- Task 11: role-policy, cooperative-cli-examples, agent-fragments, profile-render, instruction-layout, skill-sources

**검사 스크립트(AC-10):** `npm run check:role-policy`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/vendor-fastmcp.mjs --check`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`

**다시 확인할 파일 겹침**
- `MANIFEST.sha256`: 전 태스크
- `shared/skill/runtime/*`: 1, 2, 7(조건부), 11
- `lib/tui/app.mjs`: 8(OJ-1), 9
- `lib/management/operations.mjs`: 8만
- `package.json`: 3만

최종에서 위 검사 4종을 다시 실행해 겹침 결과를 확인합니다.

**final-mode 트리거 판단(잠정):** 공유 런타임(`command.mjs`, `role-bridge-args.mjs`), 설치·관리 흐름, 배포 파일 목록을 건드리므로 광범위 영향으로 판단합니다. 대체 검사 목록은 위 합친 대상 테스트와 검사 4종이며, 근거는 변경 경로마다 직접 고정 테스트를 지정했다는 점입니다. full regression 여부는 Orchestrator가 final-mode Tester 배정 전에 사용자에게 묻습니다. 현재 기록된 사용자 요청이나 거절은 없습니다. "plan 나오면 나 대신 승인 후 진행해."는 plan 승인 위임일 뿐 full regression 결정이 아닙니다.

**최종 동작 확인(S3, 사용자 PC, D-Measure):** 도구는 Tester, 터미널, 로그인된 플랫폼 클라이언트입니다. 전제 조건은 모든 태스크 수용과 사용자 시스템 변경 허용 범위(D-Measure) 유지입니다.
- AC-1: worktree 패키지로 `arc` → Configure 설치를 실행하고, 서비스 실행, `/arc/status` 200, 지원 플랫폼 `registered`를 확인합니다.
- O8: launchd 최소 env에서 기록된 PATH로 플랫폼 CLI를 찾는지(`arc_routing_status`) 확인합니다.
- O9: 실제 터미널에서 ●○◌⚠ 폭과 1초 갱신 깜빡임을 확인합니다.
- O11: 업그레이드에 해당하는 재시작(`kickstart -k`) 후 각 클라이언트가 세션 복구 없이 호출을 이어 가는지 확인합니다.
- On/Off 왕복, 마지막 제거 후 잔여물이 없는지(AC-8 실측), `arc watch` 실제 표시(AC-9 실측)를 확인합니다.
- 실패하면 Implementer → Tester로 재확인합니다(최종 Reviewer 시작 전).

**최종 Reviewer:** 모든 태스크 수용과 final-mode Tester 종료 후 전체 변경을 1회 검토합니다. 위험에 맞춰 보는 지점은 인증·Origin/Host, 토큰과 파일 권한, 사용자 항목 보존, mutation 비재전송, `lib/mcp` import 규칙, 하위 세션 격리, MCP 단계 실패가 설치 코드에 미치는 영향입니다. 이후 지적은 Implementer → Reviewer 재확인으로 처리합니다.
