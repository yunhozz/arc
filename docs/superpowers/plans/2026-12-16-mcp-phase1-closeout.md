# 1단계 마무리 구현 계획

- 문서: `docs/superpowers/plans/2026-12-16-mcp-phase1-closeout.md`
- 종류: Planned plan, v1 초안(plan 승인 대기)
- 설계: `docs/superpowers/specs/2026-12-16-mcp-phase1-closeout-design.md` v1. 2026-12-16 사용자 승인, 현재 SHA-256 `702df8074085300f5cb53f2b7537d65bcbcd7da7bd19975b0ee7e77780b3abba`(승인 뒤 상태 줄만 변경)
- 작업 위치: `/Users/yunho/Desktop/project/arc`, `feat/runtime-mcp-core`, 기준 HEAD `5486e45c`

**목표:** 1단계에서 실행 테스트 없이 남은 경로를 검사하고, 손상 잠금의 출력 계약을 확정합니다.

**방식:** 제품 코드는 `lib/management/mcp.mjs`의 `busyFailure` 한 곳만 바꿉니다. 나머지는 테스트, 문서, 생성물입니다. 고정 문구는 설계 3절, 파일 목록은 설계 4절이 기준이며 이 plan은 둘을 바꾸지 않습니다.

## 1. 공통 규칙

- Implementer는 `/Users/yunho/.claude/skills/arc/references/test-driven-development.md`를 따릅니다.
- Implementer와 Tester는 Git 상태를 바꾸지 않습니다. Orchestrator가 task를 수용한 뒤 task마다 focused commit 하나를 만듭니다.
- 모든 명령은 저장소 루트에서 실행합니다. 테스트가 `build/native`를 상대 경로로 읽기 때문입니다.
- **특성 테스트의 유효성 확인:** 제품 코드는 건드리지 않습니다. 각 task가 정한 기대값 하나를 잠시 틀리게 바꿔 의도한 단언에서 실패하는지 보고, 되돌린 뒤 통과를 확인합니다. 바꾼 값과 실패 메시지를 보고합니다.
- **결함 처리(설계 8절):**
  - 실패 원인이 테스트 준비 코드면 승인 범위에서 고칩니다.
  - 제품 결함이면 그 항목만 멈추고 재현 방법, 실제·예상 결과, 영향 범위를 보고합니다. 수정은 사용자가 따로 승인합니다.
  - 단언을 약하게 하거나 `skip`으로 통과시키지 않고, 실패하는 테스트를 커밋하지 않습니다. 영향이 없는 항목은 계속합니다.

## 2. 실행 순서

| 순서 | Task | 선행 | 쓰는 파일 |
|---|---|---|---|
| 1 | **T2** 설치와 Configure 검사 | 없음 | `runtime-core.test.mjs`, `mcp-management.test.mjs` |
| 1 | **T3** 서버 프로세스 검사 | 없음 | `mcp-server-process.test.mjs`(새 파일) |
| 2 | **T1** 잠금 계약과 표시 | T2 커밋, T3 수용 | 제품 코드, 문서, 생성물, 테스트 3개 |

첫 ready batch는 **T2와 T3**입니다.

- **T1과 T2는 직렬입니다.** 둘 다 `tests/node/mcp-management.test.mjs`를 고칩니다.
- **T1과 T3도 동시에 실행하지 않습니다.** 파일은 겹치지 않지만 T3의 준비 단계는 저장소 payload를 `MANIFEST.sha256`과 대조합니다. T1이 제품 코드나 공통 문서를 고치고 MANIFEST를 다시 만들기 전이면 T3가 거짓 실패합니다.
- **T2와 T3는 동시에 써도 됩니다.** 둘 다 payload를 바꾸지 않고 파일도 겹치지 않습니다. 남는 위험은 다음과 같이 막습니다.
  - T3의 병렬 안정성 검사는 `mcp-management.test.mjs`도 실행합니다. T2 Implementer가 편집을 끝낸 뒤에만 실행합니다.
  - 각 Implementer는 자기 파일만 고칩니다. 작업 트리에 보이는 상대 task의 변경은 정상이므로 되돌리지 않습니다.
  - Orchestrator는 커밋할 때 해당 task의 파일만 지정합니다.
  - Tester는 Codex bridge라 작업 트리 변화를 실행 전후로 비교합니다. 그래서 두 Implementer가 모두 끝난 뒤에 Tester를 시작하고, Tester가 실행 중일 때는 누구도 편집하거나 커밋하지 않습니다. 두 Tester는 쓰기 경로가 없으므로 함께 실행할 수 있습니다.

## 3. T2: 설치와 Configure 검사

**목표:** composite 참여 홈 추가와 Configure의 실변경 apply 세 경로를 실행 테스트로 확인합니다.

**기준**
- AC-1: 코어 교체와 새 참여 홈 추가가 겹친 composite Install이 성공한다(홈 없음, standalone 있음)
- AC-2: 실변경 reapply가 agent 파일을 바꾸고, 직접 실행한 `reapplyConfiguration`과 결과가 같다
- AC-3: `composite_activation` apply가 composite를 켠다
- AC-4: `anchor_move` apply가 활성 설정을 codex에서 claude로 옮긴다

**파일**

| 파일 | 변경 |
|---|---|
| `tests/node/runtime-core.test.mjs` | change: AC-1 |
| `tests/node/mcp-management.test.mjs` | change: AC-2, AC-3, AC-4 |
| `tests/node/fixtures/install-mode.mjs`, `tests/node/fixtures/legacy-composite.mjs` | no change: 그대로 재사용 |
| `lib/**` | no change: 현재 동작만 검사 |

**바뀌는 것을 고정하는 소비자:** 없음. 테스트 파일만 바뀌고, `MANIFEST.sha256`에는 `tests/` 파일이 없습니다(설계 10절에서 확인).

**단계**

- [x] **1. AC-1 테스트 작성.** 202행 테스트 뒤에 두 경우(`gemini 홈 없음`, `gemini standalone 있음`)를 추가합니다.
  - 준비
    - 202행의 검증용 registry와 가짜 gemini CLI 준비를 재사용합니다. 두 테스트가 함께 쓰도록 같은 파일의 helper로 옮겨도 되지만, 202행 테스트의 단언은 바꾸지 않습니다.
    - `target:'all'`은 gemini까지 설치하므로 쓰지 않습니다. claude와 codex를 따로 설치하고, standalone 경우에만 gemini도 설치합니다.
    - claude+codex composite를 설치한 뒤 `core.json`의 `packageVersion`을 `0.0.1`로 바꿉니다.
  - 실행: 세 플랫폼에 역할을 나눈 composite config로 `prepareOperation` → `executeOperation`
  - 단언
    - `code` 0, `activation` `published`, 세 결과 모두 `installed`
    - 상태가 composite 세 플랫폼, anchor `claude`
    - 세 홈의 `arc-role-platform-routing.prepared.json`에서 `activeConfigPath`가 claude 홈의 `arc-role-platform-routing.json`
    - gemini `skills/arc/runtime`의 목록이 `['cli.mjs']`
    - 코어가 `ready`이고 버전이 `ctx.packageRoot`의 `package.json`과 같음
- [x] **2. AC-2 테스트 작성.** 560행 테스트 뒤에 추가합니다.
  - 준비: `installedHome(t)` 두 개. 두 홈의 `.claude/skills/arc/models.toml`에서 `arc_tester`를 claude 정적 카탈로그(`loadStaticModelCatalog('claude')`)의 다른 유효한 조합으로 똑같이 바꿉니다. 모델 이름이 지금과 다른 조합을 고릅니다.
  - 실행: 한쪽은 `{mode:'reapply'}` preview → apply, 다른 쪽은 `reapplyConfiguration` 직접 실행. MCP 단계는 560행처럼 두 쪽에 같은 가짜를 넣습니다.
  - 단언: `status` `applied`, `.claude/agents/arc-tester.md`가 전과 다르고 새 모델 이름을 포함, 두 홈의 `treeHash`가 같음
- [x] **3. AC-3 테스트 작성.** 595행 테스트의 구조를 따릅니다.
  - 준비: `compositeContext(t)` + `standalone(ctx)`. `ctx.mcp.ensure`는 받은 옵션을 기록합니다.
  - 요청: `hosts:['claude','codex']`, `arc_planner`와 `arc_reviewer`는 claude, 나머지 네 역할은 codex
  - 단언
    - preview의 `rule`이 `D1-c`이고 confirmation에 `{code:'composite_activation'}`이 있음
    - apply의 `exitCode` 0, 상태 composite, anchor `claude`
    - 잠금 파일 생성 1회(595행의 `openSync` mock), 끝난 뒤 잠금 파일 없음
    - MCP 호출 옵션이 `{restart:false,inPlace:true}`
- [x] **4. AC-4 테스트 작성.**
  - 준비: `legacyComposite(t)`. MCP 단계는 가짜로 넣습니다.
  - 요청: `{mode:'apply',hosts:['claude','codex']}`
  - 단언
    - confirmation에 `{code:'anchor_move',from:'codex',to:'claude'}`가 있고 apply의 `exitCode` 0
    - `activePath(ctx,'claude')`가 있고 `activePath(ctx,'codex')`가 없음
    - `legacyState(ctx)`에 `legacyAnchor` 없음
    - `messages` 중 하나가 `Dispatch history stays in`을 포함
- [x] **5. 유효성 확인.** 아래 값을 하나씩 바꿔 실패를 확인하고 되돌립니다.

| AC | 잠시 바꿀 기대값 |
|---|---|
| AC-1 | anchor `claude` → `codex` |
| AC-2 | agent 파일에 있어야 할 새 모델 이름 → 바꾸기 전 이름 |
| AC-3 | 잠금 생성 횟수 1 → 2 |
| AC-4 | `to:'claude'` → `to:'codex'` |

- [x] **6. 필수 검사 실행**

| 명령 | 이유 |
|---|---|
| `node --test tests/node/runtime-core.test.mjs` | AC-1과 같은 파일의 기존 테스트 |
| `node --test tests/node/mcp-management.test.mjs` | AC-2~AC-4와 같은 파일의 기존 테스트 |

**Tester 확인 항목:** 두 명령의 통과, AC-1~AC-4의 단언이 위 목록과 일치함, `skip`·`todo`가 없음, `lib/`와 fixture에 변경이 없음

**보류 조건:** 제품 결함이 나온 AC는 설계 8절대로 그 항목만 멈춥니다. 그 AC 없이 task를 수용할지는 Orchestrator가 사용자에게 확인합니다.

**제안 커밋:** `test: composite 참여 홈 추가와 Configure apply 경로 검사 추가`

**진행 기록(2026-12-16):** 독립 Tester가 AC-1~AC-4를 모두 확인했습니다. `runtime-core` 15개, `mcp-management` 30개가 통과했습니다.

## 4. T3: 서버 프로세스 검사

**목표:** 실제 MCP 서버 프로세스를 띄워 HTTP로 확인합니다. 1단계에서 미확인으로 남은 B2를 테스트 파일로 대신합니다.

**기준**
- AC-9: 실제 서버 프로세스가 인증, `arc_system_status`, `arc_status`, `arc_observe` 한도 거부에 맞게 응답한다
- AC-10: AC-9 테스트는 병렬 실행에서도 안정적이고, 프로세스를 남기지 않으며, 실제 HOME과 서비스 명령을 쓰지 않는다

**파일**

| 파일 | 변경 |
|---|---|
| `tests/node/mcp-server-process.test.mjs` | change: 새 파일 |
| `src/mcp/**`, `lib/mcp/**` | no change: 현재 동작만 검사 |
| `tests/node/run-suites.mjs` | no change: `*.test.mjs`를 자동 수집 |

**바뀌는 것을 고정하는 소비자:** 없음. 새 테스트 파일이고 목록을 고정한 manifest가 없습니다(설계 4절).

**단계**

- [x] **1. 격리 환경 준비 코드 작성**
  - 임시 HOME에 코어를 게시합니다(`mcp-management.test.mjs:41`의 `publishCore` 방식). `renderRuntimeEntry(HOME)`을 `HOME/.claude/skills/arc/runtime/cli.mjs`에 씁니다.
  - 임시 `bin`에 호출을 기록하는 가짜 `launchctl`·`systemctl`과 가짜 `claude`·`codex`·`gemini`·`grok`을 둡니다.
  - 자식 환경은 `HOME`, `TMPDIR`, `PATH=<임시 bin>:/usr/bin:/bin`, `ARC_MCP_SYSTEM=off`뿐입니다. `process.env`를 펼치지 않습니다.
  - `writeMcpConfig`와 `writeToken(createToken())`을 씁니다. config는 `schema:1`, `enabled:true`, `packageVersion`=저장소 버전, `packageRoot`=저장소 루트, `homes.claude`=임시 claude 홈, `env`=같은 임시 경로입니다.
- [x] **2. 시작과 정리 코드 작성**
  - 127.0.0.1의 빈 포트를 받아 config에 씁니다. 51790–51799가 나오면 다시 받습니다.
  - `process.execPath <저장소>/lib/mcp/server.mjs`를 띄웁니다.
  - 토큰을 넣은 `/arc/status`의 `server.pid`가 자식 pid와 같을 때만 준비 완료입니다. 제한은 30초이고 상태를 반복 확인합니다.
  - 자식이 준비 전에 종료되면 새 포트로 다시 시도합니다. 최대 3회이고, 모두 실패하면 서버 로그를 담아 실패합니다.
  - `t.after` 하나에서 SIGTERM → 5초 → SIGKILL → 종료 확인 → 임시 폴더 삭제 순으로 처리합니다. 자식을 띄우기 전에 등록합니다.
- [x] **3. 호출과 단언 작성.** 순서를 지킵니다. 4번 호출이 코어를 불러와야 5번의 hash가 채워집니다.

| 순서 | 호출 | 단언 |
|---|---|---|
| 1 | 토큰 없는 요청 | 401 |
| 2 | `arc_system_status` | 자식 pid와 포트, 코어 `ready`, root가 임시 HOME 안 |
| 3 | `arc_observe`, `waitMs: OBSERVE_WAIT_LIMIT_MS.claude + 1` | exitCode 2, `mcp_long_wait_unsupported`, `limitMs`가 상수와 같음 |
| 4 | `arc_status`, `view:"full"` | 임시 git 저장소에서 claude 입구 파일로 실행한 `status` CLI와 exitCode, JSON이 같음 |
| 5 | `arc_system_status` 재호출 | `loadedRuntimeHash`가 게시한 코어의 `runtimeHash`와 같음 |

  - HTTP 요청 형식은 `mcp-management.test.mjs:518-523`, `arc_status`와 `arc_observe`의 인자는 `mcp-tools.test.mjs`(207행 부근)의 기존 호출을 따릅니다. CLI 인자는 `lib/mcp/tools.mjs`가 같은 입력을 변환한 결과와 맞춥니다.
- [x] **4. 종료 단언 작성.** SIGTERM 뒤 종료 코드 0, 로그에 `stopped`, 자식 pid가 더 이상 없음, 가짜 서비스 명령의 호출 기록 없음
- [x] **5. 유효성 확인.** 아래 값을 하나씩 바꿔 실패를 확인하고 되돌립니다. 실패한 실행 뒤에도 자식 프로세스와 임시 폴더가 남지 않는지 함께 봅니다.
  - AC-9: `limitMs` 기대값에 1을 더함
  - AC-10: 종료 코드 기대값 0 → 1
- [x] **6. 필수 검사 실행**

| 명령 | 이유 |
|---|---|
| `node --test tests/node/mcp-server-process.test.mjs` 연속 5회 | AC-9, AC-10의 반복 안정성 |
| `node --test tests/node/mcp-server-process.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-lifecycle.test.mjs` 1회 | AC-10의 병렬 안정성(T2 편집이 끝난 뒤) |

**Tester 브리프에 넣을 문장**

> 이 배정에서 실행할 명령은 아래 `node --test` 명령뿐이다. `mcp-server-process.test.mjs`는 테스트의 일부로 127.0.0.1의 임시 포트에 자식 서버를 띄우고 스스로 종료한다. 이 시작과 종료는 승인된 검사 범위에 포함되며, 서버 수명은 테스트 파일이 맡는다. Tester는 서버를 직접 시작하거나 종료하지 않는다. 테스트는 임시 HOME만 쓰고 실제 HOME, 등록된 MCP 서비스, `launchctl`·`systemctl`을 쓰지 않는다.
>
> 실행에는 저장소와 `node_modules`, `build/native` 읽기, 임시 디렉터리 쓰기, 자식 프로세스 실행, 127.0.0.1 listen과 연결이 필요하다. 샌드박스가 이 중 하나를 막으면(예: `listen EPERM`) 권한을 바꾸거나 우회하지 말고, 막힌 동작과 오류 원문을 "환경 차단"으로 보고한다. 이는 제품 실패도 통과도 아니다.

**Tester 확인 항목:** 위 명령의 통과, 자식 환경이 부모 환경을 상속하지 않음, 정리 코드가 한 곳에 있고 자식을 띄우기 전에 등록됨, 고정 시간 대기나 응답 속도 단언이 없음

**보류 조건**
- Tester 환경이 막히면 AC-9와 AC-10의 수용을 보류하고 Orchestrator가 실행 경로를 정합니다. Implementer의 통과 기록으로 대신하지 않습니다.
- 5회 중 한 번이라도 실패하면 원인을 찾을 때까지 수용하지 않습니다.
- `arc_status`와 CLI의 JSON이 다르면 비교 필드를 줄이지 말고 설계 8절대로 보고합니다.

**제안 커밋:** `test(mcp): 실제 서버 프로세스 HTTP 검사 추가`

**진행 기록(2026-12-16):** 독립 Tester가 AC-9와 AC-10을 확인했습니다. 단독 5회(각 7개)와 병렬 1회(63개)가 모두 통과했습니다.

**명령 보충:** `mcp-lifecycle.test.mjs`를 실행하는 명령에는 `ARC_MCP_SYSTEM=off`가 필요합니다. 이 파일의 테스트 하나가 이 값을 직접 확인하며, `run-suites.mjs`도 같은 값을 넣습니다. 위 병렬 명령과 5절의 `mcp-lifecycle` 명령에 적용합니다.

## 5. T1: 잠금 계약과 표시

**목표:** 손상 잠금이면 MCP 화면에 잠금 파일 경로를 보여 주고, 잠금 모양을 테스트와 문서로 확정합니다.

**기준**
- AC-5: 정상 잠금이면 MCP 화면에 holder와 pid가 보이고, 바꾼 값과 잠금 파일이 유지된다
- AC-6: 손상 잠금이면 MCP 화면에 고정 문구와 전체 경로가 보인다
- AC-7: status와 deny의 잠금 모양이 아래 표와 같다(설계 3절 "잠금 모양" 표)
- AC-8: 호스트용 공통 문서와 운영 문서(en, ko)가 AC-7의 모양과 처리 방법을 설명한다

**파일**

| 파일 | 변경 |
|---|---|
| `lib/management/mcp.mjs` | change: `busyFailure`의 `detail` 계산 |
| `tests/node/management-lock.test.mjs` | change: AC-6의 `rows` 단위 검사 |
| `tests/node/tui-mcp.test.mjs` | change: AC-5, AC-6 |
| `tests/node/mcp-management.test.mjs` | change: AC-7 |
| `shared/skill/references/coordination-common.md` | change: 163행 다음에 항목 추가 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | change: 159행 다음에 항목 추가 |
| `tests/node/fixtures/installed-layout-golden.json` | change: 공통 문서 해시만 갱신 |
| `MANIFEST.sha256` | change: 스크립트로 재생성 |
| `lib/management/lock.mjs`, `lib/management/configure-api.mjs` | no change: 현재 모양을 계약으로 확정 |
| `lib/management/operations.mjs` | no change: 메시지에 경로가 이미 있음 |
| `lib/tui/mcp.mjs` | no change: `result.rows`를 이미 표시(394행) |
| `tests/node/fixtures/rule-pins.json` | no change: 추가 문장에 걸린 pin이 없음. `rule-pins` 테스트로 확인 |

**바뀌는 것을 고정하는 소비자**

| 바뀌는 것 | 소비자 | 근거 |
|---|---|---|
| `busyFailure`의 `rows` | `management-lock.test.mjs:162`. 정상 잠금 문구라 그대로 통과해야 함 | `tests`에서 `management_busy` 검색 |
| `coordination-common.md` | golden의 16개 조합 | golden에서 파일명 검색 |
| `coordination-common.md` | `rule-pins`, `composite-instructions`, `manifest`, `instruction-language`(22행) 테스트 | 브리프의 조사 결과와 검색 |
| `coordination-common.md` | `tests/test_arc_policy.py`(23, 172, 219, 259–265, 930, 1013, 1097행), `tests/test_claude_payload.py`(42행), `tests/test_harness_contract.py`(429, 752, 790행) | `tests/*.py`에서 공통 문서 경로 검색 |
| `lib/management/mcp.mjs`, `coordination-common.md` | `MANIFEST.sha256` | payload 파일 |
| `docs/harness-operation*.md` | 없음 | `tests`와 `MANIFEST.sha256`에서 파일명이 나오지 않음 |

**단계**

- [x] **1. AC-6 단위 테스트 작성(`management-lock.test.mjs`).** 빈 잠금 파일을 만들고 mtime을 1분 뒤로 둡니다. `createMcpStep({run})`의 `disable` 결과를 봅니다.
  - `rows`가 `['MCP: failed (management_busy) — lock file ' + lockFile(userHome)]`과 같음
  - `lockPath`가 같은 경로이고 `holder`와 `pid` 키가 없음
- [x] **2. AC-5, AC-6 화면 테스트 작성(`tui-mcp.test.mjs`).**
  - 기존 `fixture`에 임시 HOME의 `context`와 실제 `createMcpStep({run})`의 `enable`·`disable`을 연결합니다. `run`은 호출되면 실패합니다.
  - 이벤트 순서는 354행 테스트(Off로 변경 → Apply → 확인 → 결과 화면 → Back)와 같습니다.
  - AC-5는 현재 프로세스의 pid와 holder `tui`를 담은 잠금을, AC-6은 1단계와 같은 빈 파일을 씁니다.

| 폭 | 단언 |
|---|---|
| 240열 | 결과 화면에 앞뒤 공백을 뺀 값이 고정 문구 전체와 같은 줄이 있음 |
| 80열(AC-6) | 결과 화면의 줄에서 공백을 없애고 이어 붙이면 전체 경로가 있음 |
| 공통 | 마지막 MCP 화면의 Server가 `< Off >`이고 잠금 파일의 바이트가 그대로임 |

- [x] **3. RED 확인.** 1과 2의 AC-6 테스트가 현재 출력 `MCP: failed (management_busy)` 때문에 실패해야 합니다. 실패 메시지를 기록합니다. AC-5는 이 시점에 통과해야 합니다.
- [x] **4. `busyFailure` 수정.** holder나 pid가 있으면 지금 문구를 유지합니다. 둘 다 없고 `error.lockPath`가 있을 때만 `detail`을 `'lock file ' + error.lockPath`로 합니다. 결과 객체의 다른 필드는 바꾸지 않습니다. 1과 2가 모두 통과하는지 확인합니다.
- [x] **5. AC-7 테스트 작성(`mcp-management.test.mjs`).** 정상 잠금은 97행과 458행 테스트가 이미 다루므로 손상과 비정상 경로만 추가합니다.

| 상황 | 단언 |
|---|---|
| 새 손상 파일(mtime 1분 뒤) | status가 `{corrupt:true,path,stale:false}`. preview 뒤 파일을 만들고 apply하면 exitCode 2, `management_busy`, `lock`이 같은 값 |
| 오래된 손상 파일(mtime 1분 전) | status가 `{corrupt:true,path,stale:true}` |
| 잠금 경로가 디렉터리 | status와 apply deny의 `lock`이 모두 `null` |

- [x] **6. 유효성 확인.** AC-5는 기대 pid에 1을 더하고, AC-7은 새 손상 파일의 `stale:false`를 `true`로 바꿔 실패를 확인한 뒤 되돌립니다.
- [x] **7. 문서 추가.** 설계 3절의 세 항목을 글자 그대로 넣습니다. 인용 표시 `> `는 빼고 `- `부터 넣습니다.
- [x] **8. 생성물 갱신.** 순서대로 실행합니다.
  1. `node scripts/update-manifest.mjs`. `MANIFEST.sha256`의 diff가 `lib/management/mcp.mjs`와 `shared/skill/references/coordination-common.md` 두 줄뿐인지 확인합니다.
  2. `node tests/node/fixtures/installed-layout.mjs --diff`. `~ <조합> skills/arc/references/coordination-common.md` 16줄만 나와야 합니다. 다른 줄이 있으면 쓰지 말고 멈춰 보고합니다.
  3. `node tests/node/fixtures/installed-layout.mjs --write`
  4. 다시 `--diff`를 실행해 출력이 없는지 확인합니다.
- [x] **9. 필수 검사 실행**

| 명령 | 이유 |
|---|---|
| `node --test tests/node/management-lock.test.mjs` | AC-6, 기존 busy 문구 유지 |
| `node --test tests/node/tui-mcp.test.mjs` | AC-5, AC-6 |
| `node --test tests/node/mcp-management.test.mjs` | AC-7, T2와 함께 고친 파일 |
| `node --test tests/node/mcp-lifecycle.test.mjs` | `lib/management/mcp.mjs`의 주 테스트 |
| `node --test tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs tests/node/instruction-language.test.mjs` | 공통 문서와 생성물을 고정하는 테스트 |
| `python3 -B -m unittest discover -s tests -p 'test_arc_policy.py'` | 공통 문서의 금지 문구 검사. `npx` 등의 금지는 257–265행 |
| `python3 -B -m unittest discover -s tests -p 'test_claude_payload.py'` | 공통 문서를 합친 Claude 지침 검사 |
| `python3 -B -m unittest discover -s tests -p 'test_harness_contract.py'` | 공통 문서의 계약과 링크 검사 |
| `node scripts/update-manifest.mjs --check` | MANIFEST 일치 |

**Tester 확인 항목:** 위 명령의 통과, RED 기록이 예상한 이유의 실패임, 문서 세 항목이 설계 3절과 글자까지 같고 위치가 맞음, golden과 MANIFEST의 diff가 8단계의 예상 범위 안임, 제품 코드 변경이 `busyFailure` 안에만 있음

**보류 조건**
- golden이나 MANIFEST에 예상 밖의 변경이 있으면 멈춥니다.
- Python이나 `rule-pins` 테스트가 추가 문장 때문에 실패하면 문구나 pin을 임의로 바꾸지 않습니다. 설계의 고정 문구이므로 Orchestrator에 돌려줍니다.

**작업 전 상태(Orchestrator 확인, HEAD `5486e45c`):** 위 Python 명령 3개가 모두 통과했습니다(116, 46, 34개). `mcp-management`, `runtime-core`, `tui-mcp`, `management-lock`은 합쳐서 118개가 통과했습니다.

**제안 커밋:** `fix(mcp): 손상된 관리 잠금의 경로 표시와 출력 계약 문서화`

**진행 기록(2026-12-16):** 독립 Tester가 AC-5~AC-8을 모두 확인했습니다. Node 314개와 Python 196개가 통과했고 MANIFEST가 일치합니다.

## 6. 최종 검증(모든 task를 수용하고 커밋한 뒤)

**전체 회귀:** final-mode Tester 배정 전에 Orchestrator가 전체 회귀 실행 여부를 사용자에게 묻는다.

**사용자 결정(2026-12-16):** 전체 회귀는 실행하지 않고 관련 테스트만 실행합니다.

**결합 관련 테스트**

| 테스트 | 출처 |
|---|---|
| `runtime-core` | T2 |
| `mcp-management` | T1, T2, T3(병렬 검사) |
| `mcp-server-process` | T3 |
| `mcp-lifecycle` | T1, T3(병렬 검사) |
| `management-lock`, `tui-mcp` | T1 |
| `rule-pins`, `composite-instructions`, `installed-layout-golden`, `manifest`, `instruction-language` | T1 |
| `test_arc_policy.py`, `test_claude_payload.py`, `test_harness_contract.py` | T1 |

- **계약 테스트:** `rule-pins`, `composite-instructions`, `installed-layout-golden`, `manifest`, `instruction-language`, 위 Python 모듈 3개
- **check 스크립트:** `node scripts/update-manifest.mjs --check`
- **다시 확인할 겹침**
  - `tests/node/mcp-management.test.mjs`(T2 → T1). T1의 필수 검사가 다시 실행합니다.
  - `mcp-server-process`. T3 수용 뒤 T1이 서버가 불러오는 `lib/management/mcp.mjs`와 payload를 바꾸므로 final에서 1회 다시 실행합니다.

**잠정 trigger 판단**

| trigger | 판단 | 대체 검사와 이유 |
|---|---|---|
| 공유 모듈 | 적용 | `lib/management/mcp.mjs`는 설치·Configure·TUI가 함께 씁니다. `mcp-lifecycle`, `management-lock`, `tui-mcp`, `mcp-management`로 확인합니다. 공통 문서는 위 계약 테스트로 확인합니다 |
| 통합 변경 | 해당 없음 | merge나 rebase 계획이 없음. 생기면 다시 판단 |
| 빌드 설정 | 해당 없음 | 빌드 설정과 lockfile을 바꾸지 않음 |
| 공용 인터페이스 | 일부 적용 | 시그니처와 필드는 그대로이고 손상 잠금의 `rows` 문자열만 바뀝니다. `management-lock`과 `tui-mcp`로 확인합니다 |

**최종 동작 확인:** 따로 없음. 1단계의 B2는 `mcp-server-process` 테스트가, B3는 렌더링된 화면 문자열 검사가 대신합니다. 실제 터미널 확인은 설계에서 제외했습니다.

**위험과 최종 Reviewer**
- 위험은 낮다고 판단합니다. 제품 코드 변경은 `busyFailure`의 표시 문자열 한 곳이고, 잠금 동작·결과 필드·설치 경로는 그대로입니다.
- 공통 문서는 호스트의 행동에 영향을 주지만 문구가 사용자 승인으로 고정됐고 계약 테스트가 있습니다. 세 task 모두 독립 Tester를 거칩니다.
- 따라서 최종 Reviewer는 **필수로 두지 않을 것**을 제안합니다.
- 다음 중 하나가 생기면 위험이 큰 작업으로 다시 판단하고, final-mode Tester 작업 뒤 독립 Reviewer 1회를 둡니다.
  - 제품 결함 수정이 범위에 추가됨
  - `busyFailure` 밖의 제품 코드가 바뀜
  - 고정 문구가 바뀜

## 7. 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P1 | task 번호는 설계 10절대로 두고 실행은 T2·T3 → T1 순서로 함 | T1이 편집 중이면 MANIFEST가 맞지 않아 payload를 검증하는 T2·T3 테스트가 거짓 실패함 |
| P2 | T1 필수 검사에 Python 모듈 3개를 추가 | 세 모듈이 공통 문서를 직접 읽음. 1단계에서 같은 종류의 실패가 전체 회귀에서야 드러남 |
| P3 | `busyFailure`의 "셋 다 없음"은 따로 테스트하지 않음 | `lock.mjs`의 모든 busy 오류가 `lockPath`를 담아 실제로 도달하는 경로가 없음. 테스트하려면 내부 함수를 공개해야 함 |
| P4 | golden은 `--diff`로 16줄을 확인한 뒤에만 `--write` | 관련 없는 변화가 golden에 섞이는 것을 막음 |
| P5 | AC-2의 역할은 `arc_tester`, AC-3의 claude 역할은 `arc_planner`·`arc_reviewer` | 설계는 역할을 정하지 않음. AC-3은 기존 `mixedConfig`의 배치를 따름 |
| P6 | AC-1은 `target:'all'` 대신 플랫폼을 따로 설치 | 검증용 registry에서는 `all`이 gemini까지 설치해 "홈 없음"을 만들 수 없음 |
| P7 | 최종 Reviewer를 필수로 두지 않음 | 6절의 위험 판단. Orchestrator도 같은 판단 |
| P8 | Tester는 두 Implementer가 모두 끝난 뒤 시작(Orchestrator 추가) | bridge의 실행 전후 비교가 다른 역할의 편집을 위반으로 기록함 |

## 8. 열린 결정

없음
