# ARC 런타임 MCP 전환 1단계 마무리 설계

- 문서: `docs/superpowers/specs/2026-12-16-mcp-phase1-closeout-design.md`
- 종류: Planned 짧은 설계(plan과 함께 커밋)
- 상태: v1, 2026-12-16 사용자 승인(승인 시점 SHA-256 `bb211551…479a`, 이후 이 줄만 변경)
- 작성: Architect 초안, Orchestrator 검토(미확인 3건을 코드로 확인해 9·10번 절에 반영)
- 관련 문서: 1단계 spec v3 `docs/superpowers/specs/2026-12-16-arc-cli-to-mcp-design.md`, 1단계 plan v8 `docs/superpowers/plans/2026-12-16-arc-cli-to-mcp.md`

## 1. 목표와 제외 범위
- **목표:** 1단계에서 실행 테스트 없이 남은 경로를 검사하고, 손상 잠금의 출력 계약을 확정한다.
- **제외:** 2단계 전환, Gemini 실측과 R6, 일반 파일이 아닌 잠금 경로의 자동 회수, Configure → Apply 화면의 터미널(PTY) 확인.
- **작업 위치:** `/Users/yunho/Desktop/project/arc`, `feat/runtime-mcp-core`, HEAD `5486e45c`.

## 2. 기준

| ID | 기준 | 종류 |
|---|---|---|
| AC-1 | 코어 교체와 새 참여 홈 추가가 겹친 composite Install이 성공한다(홈 없음, standalone 있음) | 특성 |
| AC-2 | 실변경 reapply가 agent 파일을 바꾸고, 직접 실행한 `reapplyConfiguration`과 결과가 같다 | 특성 |
| AC-3 | `composite_activation` apply가 composite를 켠다 | 특성 |
| AC-4 | `anchor_move` apply가 활성 설정을 codex에서 claude로 옮긴다 | 특성 |
| AC-5 | 정상 잠금이면 MCP 화면에 holder와 pid가 보이고, 바꾼 값과 잠금 파일이 유지된다 | 특성 |
| AC-6 | 손상 잠금이면 MCP 화면에 고정 문구와 전체 경로가 보인다 | **새 동작** |
| AC-7 | status와 deny의 잠금 모양이 아래 표와 같다 | 특성 |
| AC-8 | 호스트용 공통 문서와 운영 문서(en, ko)가 AC-7의 모양과 처리 방법을 설명한다 | 문서 |
| AC-9 | 실제 서버 프로세스가 인증, `arc_system_status`, `arc_status`, `arc_observe` 한도 거부에 맞게 응답한다 | 특성 |
| AC-10 | AC-9 테스트는 병렬 실행에서도 안정적이고, 프로세스를 남기지 않으며, 실제 HOME과 서비스 명령을 쓰지 않는다 | 테스트 품질 |

**테스트가 유효함을 보이는 방법**
- 새 동작(AC-6): 테스트를 먼저 쓰고, 현재 출력이 `MCP: failed (management_busy)`로 끝나 실패하는 것을 확인한 뒤 고칩니다.
- 특성 테스트: 제품 코드는 건드리지 않습니다. 핵심 기대값 하나를 잠시 틀리게 바꿔 **의도한 단언에서** 실패하는지 보고, 원래 값으로 되돌려 통과를 확인합니다. 바꾼 값과 실패 메시지를 기록합니다.

## 3. 고정 문구와 잠금 계약

**`busyFailure`의 `rows`** (`lib/management/mcp.mjs:134-143`)

| 조건 | 문자열 |
|---|---|
| holder나 pid를 앎 | 지금과 같음: `MCP: failed (management_busy) — holder tui, pid 123` |
| 둘 다 모르고 `lockPath` 있음 | `MCP: failed (management_busy) — lock file <절대 경로>` |
| 셋 다 없음 | 지금과 같음: `MCP: failed (management_busy)` |

항상 한 줄입니다. 결과 객체의 다른 필드는 바꾸지 않습니다.

**잠금 모양 (AC-7)**

| 상황 | `arc_system_status` | `management_busy`의 `lock` |
|---|---|---|
| 정상 | `{schema,pid,holder,operation,startedAt,stale}` | 같은 내용, `stale` 없음 |
| 비었거나 읽을 수 없음 | `{corrupt:true,path,stale}` | 같음 |
| 잠금 없음 | `null` | 거부 직후 풀렸으면 `null` |
| 경로가 일반 파일이 아님 | `null` | `null` |

거부 시점에 손상 상태였다가 곧바로 정상 내용이 채워지면 deny에도 `stale`이 들어올 수 있습니다(`configure-api.mjs:286`). 그래서 문서에는 "항상 없다"가 아니라 "없을 수 있다"로 적습니다.

**`shared/skill/references/coordination-common.md`: 163행 다음에 추가할 항목**

> - Read a management lock by its shape. A readable lock is `{schema, pid, holder, operation, startedAt, stale}`; an empty or unparsable lock file is `{corrupt: true, path, stale}`, where `pid` and `holder` are unknown. `stale` is true when the holder process no longer exists or, for a corrupt file, when the file is at least 5 seconds old; the next management operation reclaims a stale lock. In a `management_busy` denial, `lock` may omit `stale` (treat it as unknown) and may be `null` when the lock was released right after the denial or `~/.arc/management.lock` is not a regular file. Report the holder, or the path when the holder is unknown, to the user; do not delete the lock file yourself.

**`docs/harness-operation-ko.md`: 159행 다음에 추가할 항목**

> - `management.lock`은 정상이면 `{schema, pid, holder, operation, startedAt, stale}`이고, 파일이 비었거나 읽을 수 없으면 `{corrupt: true, path, stale}`입니다. 손상된 잠금에서는 `pid`와 `holder`를 알 수 없습니다. `stale`이 true이면 다음 관리 작업이 잠금을 회수합니다. `management_busy` 거부의 `lock`에는 `stale`이 없을 수 있습니다. 거부 직후 잠금이 풀렸거나 잠금 경로가 일반 파일이 아니면 `lock`이 `null`일 수 있습니다.

**`docs/harness-operation.md`: 159행 다음에 추가할 항목**

> - `management.lock` is `{schema, pid, holder, operation, startedAt, stale}` when readable and `{corrupt: true, path, stale}` when the file is empty or unparsable; `pid` and `holder` are unknown for a corrupt lock. When `stale` is true, the next management operation reclaims the lock. In a `management_busy` denial, `lock` may omit `stale`, and it may be `null` when the lock was released right after the denial or the lock path is not a regular file.

## 4. 파일별 변경

| 파일 | 변경 |
|---|---|
| `lib/management/mcp.mjs` | change: `busyFailure`의 `detail` 계산 |
| `tests/node/management-lock.test.mjs` | change: AC-6의 `rows` 단위 검사 |
| `tests/node/tui-mcp.test.mjs` | change: AC-5, AC-6 |
| `tests/node/mcp-management.test.mjs` | change: AC-2, AC-3, AC-4, AC-7 |
| `tests/node/runtime-core.test.mjs` | change: AC-1 |
| `tests/node/mcp-server-process.test.mjs` | change: 새 파일, AC-9, AC-10 |
| `shared/skill/references/coordination-common.md` | change: 위 항목 추가 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | change: 위 항목 추가 |
| `tests/node/fixtures/installed-layout-golden.json` | change: 공통 문서의 해시만 갱신 |
| `MANIFEST.sha256` | change: 스크립트로 재생성 |
| `lib/management/lock.mjs`, `lib/management/configure-api.mjs` | no change (현재 모양을 계약으로 확정) |
| `lib/management/operations.mjs` | no change (메시지에 경로가 이미 있음) |
| `lib/tui/mcp.mjs` | no change (`result.rows`를 이미 표시) |
| `src/mcp/**`, `lib/mcp/**` | no change (현재 동작만 검사) |
| `tests/node/run-suites.mjs` | no change (`*.test.mjs`를 자동 수집) |
| `tests/node/fixtures/install-mode.mjs`, `tests/node/fixtures/legacy-composite.mjs` | no change (그대로 재사용) |
| `tests/node/fixtures/rule-pins.json` | no change (추가 문장에 걸린 pin을 찾지 못함. `rule-pins` 테스트로 확인) |
| 1단계 spec v3, plan v8 | no change (종료된 승인 기록) |

## 5. 항목별 설계

**AC-1 (`runtime-core.test.mjs`)**
- 준비: 202행 테스트의 검증용 registry와 가짜 gemini CLI로 claude+codex composite를 설치하고, `core.json`의 `packageVersion`을 `0.0.1`로 바꿉니다.
- 실행: 세 플랫폼 composite로 `prepareOperation` → `executeOperation`. gemini 홈이 없는 경우와 standalone으로 있는 경우를 각각 실행합니다.
- 단언
  - `code` 0, `activation` `published`, 세 결과 모두 `installed`
  - 상태가 composite 세 플랫폼, anchor `claude`
  - 세 marker의 `activeConfigPath`가 claude의 활성 설정
  - gemini `skills/arc/runtime`에는 `cli.mjs`만 있음
  - 코어가 `ready`이고 버전이 패키지와 같음

**AC-2 (`mcp-management.test.mjs`)**
- 준비: 홈 두 개에 claude를 설치하고, 두 홈의 `models.toml`에서 같은 역할을 카탈로그의 다른 유효한 조합으로 바꿉니다.
- 실행: 한쪽은 preview → apply, 다른 쪽은 `reapplyConfiguration` 직접 실행.
- 단언: `applied`, 해당 agent 파일이 전과 다르고 새 값을 포함, 두 홈의 `treeHash`가 같음.

**AC-3**
- 준비: `compositeContext` + `standalone`. 두 hosts와 섞인 roles로 요청합니다.
- 단언: rule `D1-c`, confirmation `composite_activation`, exitCode 0, 상태 composite, anchor `claude`, 잠금 파일 생성 1회 뒤 없음, MCP 호출 옵션 `{restart:false,inPlace:true}`.

**AC-4**
- 준비: `legacyComposite(t)`. claude와 codex를 hosts로 요청합니다.
- 단언: confirmation `{code:'anchor_move',from:'codex',to:'claude'}`, exitCode 0, claude에 활성 설정이 있고 codex에는 없음, 상태에 `legacyAnchor` 없음, 메시지에 `Dispatch history stays in` 포함.

**AC-5, AC-6 (`tui-mcp.test.mjs`)**
- 준비: 기존 `fixture`에 실제 `createMcpStep({run})`을 연결하고, 임시 HOME에 잠금 파일을 둡니다. `run`은 호출되면 실패합니다.
- AC-5: 현재 프로세스의 pid를 담은 잠금을 씁니다.
- AC-6: 빈 파일을 쓰고 mtime을 1분 뒤로 둬 5초 경계의 영향을 없앱니다.
- 폭: 240열에서 한 줄 전체를 비교합니다. 80열에서는 결과 줄의 공백을 없애고 이어 붙였을 때 전체 경로가 있는지 봅니다.

**AC-7 (`mcp-management.test.mjs`)**
- 손상 파일을 새것과 오래된 것으로 나눠 status의 `stale` false/true를 확인합니다.
- 새 손상 파일에서 apply의 deny `lock`이 `{corrupt:true,path,stale:false}`인지 확인합니다.
- 잠금 경로를 디렉터리로 만들어 status와 deny의 `lock`이 모두 `null`인지 확인합니다.
- 정상 잠금의 deny에 `stale`이 없다는 검사는 458행 테스트가 이미 합니다.

**AC-9, AC-10 (`mcp-server-process.test.mjs`)**
1. 임시 HOME에 코어를 게시하고 `renderRuntimeEntry`로 claude 입구 파일을 만듭니다. config의 `packageVersion`은 저장소 패키지 버전과 같게 둡니다. 다르면 런타임 도구가 `runtime_version_mismatch`로 거부됩니다.
2. 임시 `bin`에 가짜 `launchctl`·`systemctl`(호출 기록)과 가짜 플랫폼 CLI를 둡니다. 자식 환경은 `HOME`, `TMPDIR`, `PATH=<임시 bin>:/usr/bin:/bin`, `ARC_MCP_SYSTEM=off`만 넣고 부모 환경은 상속하지 않습니다. config의 `env`도 같은 임시 경로만 씁니다.
3. 127.0.0.1의 빈 포트를 받아 config에 쓰고 `process.execPath <저장소>/lib/mcp/server.mjs`를 띄웁니다. 51790–51799는 제외합니다.
4. `/arc/status`의 `server.pid`가 자식 pid와 같을 때만 준비 완료로 봅니다.
5. 다음 순서로 호출합니다.
   - 토큰 없는 요청 → 401
   - `arc_system_status` → 자식 pid와 포트, 코어 `ready`, root가 임시 HOME 안
   - `arc_observe`, `waitMs: OBSERVE_WAIT_LIMIT_MS.claude + 1` → exitCode 2, `mcp_long_wait_unsupported`, `limitMs`가 상수와 같음
   - `arc_status`, `view:"full"` → 임시 git 저장소에서 claude 입구 파일로 실행한 `status` CLI와 exitCode, JSON이 같음
   - `arc_system_status` 재호출 → `loadedRuntimeHash`가 게시한 코어의 `runtimeHash`와 같음
6. SIGTERM을 보내 종료 코드 0과 로그의 `stopped`를 확인하고, 가짜 서비스 명령의 호출 기록이 없음을 확인합니다.

**병렬 실행 안정성**
- HOME, 포트, 토큰, 로그를 테스트마다 따로 만들고 테스트 간에 공유하지 않습니다.
- 포트를 다른 프로세스가 먼저 차지해 자식이 준비 전에 종료되면 새 포트로 다시 시도합니다. 최대 3회입니다.
- 준비 제한은 30초이고, 고정 대기 대신 상태를 반복 확인합니다. 응답 속도는 단언하지 않습니다.
- `t.after` 하나에서 SIGTERM → 5초 → SIGKILL → 종료 확인 → 임시 폴더 삭제 순서로 처리해, 단언이 실패해도 정리됩니다.

## 6. 접근 비교

| 접근 | 장단점 | 결과 |
|---|---|---|
| 문서만 확정 | 가장 작지만 MCP 화면에서 원인을 찾을 수 없음 | 기각 |
| 문서 확정 + 경로 표시 | 한 곳만 바꾸고 기존 출력을 유지 | **사용자 선택** |
| 필드를 `null`로 통일 | 이미 나가는 출력이 바뀌고 `corrupt`도 계속 필요 | 기각 |

## 7. 결정 목록

- **사용자 결정:** 위 표시 방식, 현재 브랜치에서 계속.
- **이미 답함:** 다섯 항목의 범위, B2를 테스트 파일로 만드는 방향, 2단계 제외.
- **작성자 판단**
  - J1: 호스트가 읽는 공통 문서를 계약의 기준으로 두고 운영 문서에는 요약을 둡니다.
  - J2: 경로는 pid와 holder를 둘 다 모를 때만 붙입니다. 정상 화면과 기존 단언이 그대로 유지됩니다.
  - J3: 테스트를 위해 서버가 포트를 출력하도록 바꾸지 않습니다. 제품 변경이 되기 때문입니다.
  - J4: `arc_status`는 값을 직접 적지 않고 CLI 결과와 비교합니다. 두 경로가 같은 코어를 쓴다는 점을 확인할 수 있습니다.
  - J5: AC-1은 코어 교체가 겹친 경우만 추가합니다. 단순 추가는 `gemini-composite.test.mjs:145`가 다룹니다.
  - J6: 서버 프로세스 테스트만 새 파일로 둡니다. 환경 격리와 수명 관리가 다르기 때문입니다.

## 8. 결함 처리 규칙
1. 실패 원인이 테스트 준비 코드인지 제품인지 가립니다. 준비 코드는 승인 범위에서 고칩니다.
2. 제품 결함이면 그 항목만 멈추고 재현 방법, 실제·예상 결과, 영향 범위를 보고합니다.
3. 단언을 약하게 하거나 `skip`으로 통과시키지 않습니다. 실패하는 테스트도 커밋하지 않습니다.
4. 수정은 사용자가 따로 승인합니다. 영향이 없는 항목은 계속합니다.

## 9. 위험과 미확인
- **80열 화면의 긴 경로:** 확인함. 결과 화면(`ui.page`)은 `wrapDetailRows`로 긴 줄을 접어 보여 주며 자르지 않습니다(`lib/tui/interface.mjs:173`).
- **포트 경합과 프로세스 잔류:** 재시도, pid 확인, 강제 종료로 줄입니다.
- **golden 갱신:** `tests/node/fixtures/installed-layout.mjs`를 직접 실행하는 기존 갱신 경로를 씁니다(`:83-88`). 공통 문서 외의 해시가 바뀌지 않았는지 diff로 확인합니다.
- **AC-4의 범위:** `legacyComposite`에는 현재 버전의 코어가 있습니다. 코어가 없는 실제 옛 설치는 spec §5.6대로 TUI로 안내되며 이 테스트가 다루지 않습니다.
- **B3의 범위:** 렌더링된 화면 문자열까지 확인하며 실제 터미널은 아닙니다.

## 10. 난이도: Planned (plan 필요)

| 조건 | 성립 | 근거 |
|---|---|---|
| U1 한 의도 | **아니요** | 잠금 계약과 표시, 설치·Configure 검사, 실제 서버 프로세스 검사로 나뉨 |
| U4 편집 순서 무관 | 예 | 문구가 고정돼 편집끼리 의존하지 않음. golden과 MANIFEST는 생성물 |
| U5 위치 확정 | 예 | 4번 표가 전체 목록 |
| 검증 경로 하나 | **아니요** | 라이브러리, TUI 렌더링, 실제 프로세스 HTTP, 문서·생성물 검사 |
| 수명주기 등 문제 없음 | **아니요** | 서버 프로세스의 시작·종료와 포트 경합을 다룸 |

plan 작업 단위 제안:
- **T1:** 잠금 계약과 표시(AC-5~AC-8, 생성물)
- **T2:** 설치와 Configure 검사(AC-1~AC-4)
- **T3:** 서버 프로세스 검사(AC-9, AC-10)

T1과 T2는 `mcp-management.test.mjs`를 함께 고치므로 차례로 진행합니다. T3는 독립입니다. `MANIFEST.sha256`에는 `tests/` 파일이 없으므로(확인함) 재생성은 T1에서만 합니다.

## 11. 검증 명령

```
node --test tests/node/management-lock.test.mjs
node --test tests/node/tui-mcp.test.mjs
node --test tests/node/mcp-management.test.mjs
node --test tests/node/runtime-core.test.mjs
node --test tests/node/mcp-server-process.test.mjs
node --test tests/node/mcp-lifecycle.test.mjs
node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs tests/node/instruction-language.test.mjs
node scripts/update-manifest.mjs --check
```

AC-10의 안정성은 `mcp-server-process.test.mjs`를 연속 5회 실행하고, `mcp-management`·`mcp-lifecycle`과 한 명령으로 함께 1회 실행해 확인합니다.
