# Claude 모델 추가, Status 화면 잘림 해결, 결과 문구 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. ARC에서는 이 문구보다 ARC 역할·커밋·Tester 규칙이 우선합니다.

**Goal:** Claude 신모델 두 개를 카탈로그에 넣고, Status 화면의 잘림을 없애고, 관리 결과 문구를 조치가 필요한 내용만 남깁니다.

**Architecture:** 문구는 만드는 곳에서 고칩니다. MCP 단계는 조치가 필요한 줄만 만들고, Status는 짧은 표시 라벨과 설정 행을 씁니다. 상태 판정 문자열, 반환 필드와 저장 형식은 바꾸지 않습니다.

**Tech Stack:** Node.js ESM, `node --test`

**Spec:** `docs/superpowers/specs/2026-12-22-tui-text-model-refresh-design.md` (Planned 설계, 승인 `user-2026-12-22-design-A`)

**대상:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/tui-text-model-refresh`, base `83fec0deaef424b10b8a10f7cb27d2c1e3a9bdc3`

## Global Constraints

- 바꾸지 않는 것: 기본 모델, 별칭, 저장 데이터 형식, `package.json`, `package-lock.json`, `lib/management/configure-api.mjs`, `operations.mjs`, `reapply.mjs`, `lib/installer/plan.mjs`, `lib/tui/custom-preset.mjs`, `lib/cli/root.mjs`, `README*.md`.
- `stateLabel`, `dotRoles`, glyph 판정이 쓰는 원래 문자열은 그대로 둡니다.
- 설계 5절의 "그대로 두는 문구"는 바꾸지 않습니다. UI 문구는 영어를 유지합니다.
- 설치와 의존성 변경은 없습니다. Git 작업은 Orchestrator만 합니다. push, merge, publish는 없습니다.
- 테스트와 화면 확인에서 사용자의 실제 `~/.arc`, `~/.claude`, `~/.codex`를 읽거나 바꾸지 않습니다. 임시 HOME이나 기존 하네스를 씁니다.
- 아래의 `T1`–`T13`은 설계 5절의 문구 ID입니다. 작업은 `Task 1`로 부릅니다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | Task 1 | none | 아래 매니페스트 판단에 따라 나눌 수 있는 병렬 작업이 없습니다 |

## Deferred Artifacts

없음. `MANIFEST.sha256`은 `in-task`입니다.

- `lib/management/mcp.mjs:211`은 매니페스트와 해시가 다른 패키지 파일을 거부합니다. `mcp-lifecycle`은 저장소 매니페스트의 파일 목록을 쓰고(`:65`, `:641`), `mcp-management:47`은 저장소 루트로 보이는 `packageRoot`에 `verifyPayload`를 부릅니다.
- 이 테스트들은 기능 테스트이고 이번 변경의 필수 검사입니다. 매니페스트가 오래되면 통과할 수 없으므로 `deferred` 조건에 맞지 않습니다.
- `lib/` 변경은 모두 같은 매니페스트를 바꿉니다. 나누면 차례로만 진행되고, `tui-status`, `tui-app`, `tui-mcp`도 화면과 문구 변경이 함께 쓰므로 한 task로 묶습니다.

---

### Task 1: 모델 추가, Status 화면, 결과 문구

**목표와 범위:** 설계 3–6절 전체. 완료 기준 C1–C5.

**Files:**
- Modify: `lib/models/claude-models.json`, `lib/tui/status.mjs`, `lib/tui/app.mjs`, `lib/tui/mcp.mjs`, `lib/tui/mode.mjs`, `lib/tui/setup.mjs`, `lib/management/mcp.mjs`, `lib/management/update.mjs`, `lib/platforms/availability.mjs`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- Test: `tests/node/`의 `models`, `tui-status`, `tui-app`, `tui-app-pty`, `tui-mcp`, `tui-setup`, `mcp-lifecycle`, `upgrade-cli`, `upgrade-reapply`, `capability-surfaces`, `grok-platform` (`.test.mjs`)
- 생성물: `MANIFEST.sha256`

**Parallel:**
- Batch: B1
- After: none
- Paths: `lib/models/claude-models.json`, `lib/tui/status.mjs`, `lib/tui/app.mjs`, `lib/tui/mcp.mjs`, `lib/tui/mode.mjs`, `lib/tui/setup.mjs`, `lib/management/mcp.mjs`, `lib/management/update.mjs`, `lib/platforms/availability.mjs`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/models.test.mjs`, `tests/node/tui-status.test.mjs`, `tests/node/tui-app.test.mjs`, `tests/node/tui-app-pty.test.mjs`, `tests/node/tui-mcp.test.mjs`, `tests/node/tui-setup.test.mjs`, `tests/node/mcp-lifecycle.test.mjs`, `tests/node/upgrade-cli.test.mjs`, `tests/node/upgrade-reapply.test.mjs`, `tests/node/capability-surfaces.test.mjs`, `tests/node/grok-platform.test.mjs`, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: none

**Interfaces (`lib/tui/status.mjs`):**
- `statusHeader({version, columns}): Row` — 버전과 배지만 만듭니다. 기존 인자 `summary`, `installedCount`, `horizontal`은 없앱니다.
- `settingRows({summary, installedCount, columns}): {lines: Row[], folded: Row}` — 새 export
- `Row`는 기존 `{text, spans}`입니다. `statusLayout`과 `mapRows`의 인자와 반환 형식은 그대로입니다.

각 묶음은 실패 테스트를 먼저 쓰고, 예상한 이유로 실패하는지 확인한 뒤 구현합니다.

#### 묶음 A: Claude 모델 (C1)

- [x] **A1. 실패 테스트** (`models.test.mjs`, 새 테스트 `Claude catalog lists the 5-6 models first in their families`)
  - `lib/models/claude-models.json`의 `pairs`가 88개이고 `model/effort` 조합에 중복이 없다.
  - `claude-opus-5-6`과 `claude-sonnet-5-6`의 effort가 각각 `['low','medium','high','xhigh','max']` 순서다.
  - 중복을 뺀 모델 순서에서 `claude-opus-5-6` 바로 다음이 `claude-opus-5-5`이고, `claude-sonnet-5-6` 바로 다음이 `claude-sonnet-5-5`다.
- [x] **A2. 구현:** `claude-opus-5-5` 첫 항목(`:145` 부근) 앞과 `claude-sonnet-5-5` 첫 항목(`:225` 부근) 앞에 다섯 쌍씩 넣습니다. 기존 항목의 형식과 들여쓰기를 따릅니다.

#### 묶음 B: Status 화면 (C2)

- [x] **B1. 새 실패 테스트** (`tui-status.test.mjs`). `mixed`는 `'Mixed (Claude + Codex)'`, 설정은 기존 `settings`를 씁니다.
  - `[settings] rows and folded line`
    - `lines`의 text: `'Run mode    Supervised'`, `'Language    Korean'`, `'Subagents   4'`, `'Routing     Mixed (Claude + Codex)'`
    - `folded.text`: `'Supervised · Korean · 4 subagents · Mixed'`
    - `mixed: null, unverified: false`이면 Routing이 두 곳 모두에 없다.
    - `unverified: true`이면 마지막 줄이 `'Routing     unverified'`이고 접힌 줄은 `' · unverified'`로 끝나며, 두 곳의 `unverified`는 role이 `warn`이다.
    - `settings: null, unverified: true`이면 `lines`는 Routing 한 줄이고 `folded.text`는 `'unverified'`다.
    - `installedCount: 0`이면 `lines`는 `[]`이고 `folded.text`는 `''`다.
  - `[layout] order of dropped rows at 80 columns` (Mixed, `choiceCount: 5`, Notes 없음)
    - 25행: 설정 네 줄 다음 `info[5].text === ''`이고 `info[6]`이 지도 첫 줄이다.
    - 24행: 설정 네 줄이 있고 `info[5]`가 지도 첫 줄이다.
    - 23행: `info[1].text`가 접힌 줄이고 `info[2]`가 지도 첫 줄이다.
    - 17행은 지도가 있고 16행은 최소 화면이다(지금과 같은 경계).
  - `[layout] order of dropped rows at 60 columns` (Mixed)
    - `choiceCount: 4`: 27행은 설정 네 줄, 26행은 접힌 줄, 24행은 접힌 줄과 상자 넷째 줄(`call in progress`)이 있다.
    - `choiceCount: 5`: 28행은 설정 네 줄, 27행은 접힌 줄, 24행은 접힌 줄이 있고 상자 넷째 줄은 없다.
    - `choiceCount: 5`: 20행은 지도가 있고 19행은 최소 화면이다.
  - `[layout] Notes reserve up to two rows before settings fold` (Mixed, 80열, `choiceCount: 5`)
    - Notes 1개: 24행은 접힌 줄과 `• A`, 25행은 설정 네 줄(빈 줄 없음)과 `• A`가 보인다.
    - Notes 3개, 26행: 설정 네 줄(빈 줄 없음)과 `• A`, `… +2 more`가 보인다.
  - `[layout] minimal screen shows run Configure below the version`: 플랫폼이 모두 미설치, `state: {setup: 'missing'}`, 80×14, `choiceCount: 1`이면 text가 버전 줄, `'◌ run Configure'`(role `warn`), MCP 줄 순서다.
  - `[layout] minimal screen keeps folded settings when a row is free`: 설치된 플랫폼과 Mixed, 80×16, `choiceCount: 5`이면 버전 줄, 접힌 줄, MCP 줄 순서다. 메뉴 전체가 들어가지 않는 높이에서는 접힌 줄이 빠지고 지금과 같은 화면이 나온다.
  - `[labels] short labels are never cut`: 80열과 60열에서 `Available (auth unverified)`(상태 `unset`)는 `auth unverified`, `Unsupported version`(등록됨, 최근 오류 표시 `⚠` 포함)은 `Unsupported CLI`로 나오고 두 줄 모두 `…`가 없다.
- [x] **B2. 기존 기대값 갱신** (`tui-status.test.mjs`)

  | 위치 | 바꿀 내용 |
  |---|---|
  | `:76-87` `[map-80]` | 설정 세 줄이 늘어 `slice(2, 11)` → `slice(2, 14)`, `actual[3]` → `actual[6]`, `info.slice(2, 8)` → `info.slice(5, 11)`. 기대 첫 부분은 버전 줄, 설정 세 줄, 빈 줄 |
  | `:138` | 표시 라벨 `Unsupported versi…` → `Unsupported CLI` (입력 상태는 그대로) |
  | `:244-259` `[header]` | 새 시그니처. 세 배지의 문구와 role을 유지해 확인하고, 설정·Mixed·unverified·`run Configure`가 버전 줄에 없음을 확인 |
  | `:261-268` `[layout]` | 기대값은 바뀌지 않아야 함. 회귀 확인용으로 그대로 둠 |
  | `:351` | `/Available \(auth unverif…/` → `/auth unverified/`, `/Unsupported versi…/` → `/Unsupported CLI/` |
  | `:475` | `/NOT SET UP[\s\S]*run Configure/`로 바꾸고, `info[0]`이 버전과 배지뿐이며 설정 줄이 없음을 추가 |
  | `:534-583` | 설정 세 줄만큼 색인 +3: `infoSpans(3)` → `(6)`, `[3]` → `[6]`, `[6]` → `[9]` |
  | `:800-809` `[layout-*]` | 80×24: 버전 줄, 설정 세 줄, 빈 줄, 지도. 60×24와 60×20: 버전 줄, 접힌 줄, 지도(빈 줄 없음). 80×24 메뉴는 60×24와 같이 `Upgrade` 앞에만 빈 줄이 있음(`render.mjs:124-129`가 남은 한 행을 첫 확인 동작 앞에 넣음) |

- [x] **B3. 다른 파일의 Status 기대값 갱신**

  | 파일 | 위치와 내용 |
  |---|---|
  | `tui-app` | `:36` → `/Grok +◌ +auth unverified/` |
  | `tui-app` | `:287`, `:603-605`, `:652`, `:713`: `rows[0]` 대신 `Routing     Mixed (…)` 행 전체를 확인하고, `rows[0]`에 `Mixed`가 없음을 확인. `:603`의 `want`에서 앞의 `· `를 뺌. `standalone`이면 Routing 행이 없음 |
  | `tui-app` | `:585`, `:658`: `Routing     unverified` 행 확인 |
  | `tui-app` | `:476`, `:882`: `rows[0]`은 버전과 배지로 끝나고, 상자에 `run Configure`가 있음 |
  | `tui-app` | `:883` (T13): `No installed ARC harness`가 어느 행에도 없음 |
  | `tui-app-pty` | `:37` → `/Grok +◌ +auth unverified/`. `:47` → `Run mode +Supervised`, `Language +English`, `Subagents +5`. fixture에 Notes가 있어 규칙대로 접히면 `/Supervised · English · 5 subagents/`를 유지 |
  | `tui-app-pty` | `:169`: `/· Mixed \(Claude \+ Codex\)/` → `/Routing +Mixed \(Claude \+ Codex\)/` (Notes 때문에 접히면 `/· Mixed/`). Codex `Unauthorized` 등 나머지 단언은 유지 |
  | `tui-mcp` | `:239`: `rows[0]`에 `run Configure`가 없고 상자 행에 `run Configure`가 있음 |
  | `grok-platform` | `:73`, `:244`, `:253` → `/Grok +○ +auth unverified/` |

- [x] **B4. 구현** (`lib/tui/status.mjs`)
  1. `connection()`에서만 표시 라벨을 바꿉니다: `Available (auth unverified)` → `auth unverified`, `Unsupported version` → `Unsupported CLI`. 설치되지 않은 플랫폼 등이 쓰는 `none.label`과 마지막 `{...link, label}` 두 곳에 적용합니다. `dotRoles` 조회와 `label !== 'Available'` 비교는 원래 문자열을 씁니다.
  2. `settingRows`: 라벨은 12칸으로 맞춥니다. 색은 `muted`, `unverified` 값만 `warn`입니다. Routing 값은 `mixed`가 있으면 `summary.mixed` 그대로, 없고 `unverified`면 `unverified`입니다. 외부 값은 `external()`을 거치고 각 행을 `fitRow(…, Math.max(2, columns - 3))`로 맞춥니다.
  3. `statusLayout`은 다음 후보 중 처음으로 맞는 것을 씁니다. 남는 행은 `available - (버전 1 + 설정 영역 + 지도 + 오류 1 + 구분 1) - choiceCount`입니다. 메뉴 사이 빈 줄은 `interface.mjs`가 이미 먼저 없애므로 바꾸지 않습니다.

     | 순서 | 설정 영역 | 조건 |
     |---|---|---|
     | 1 | `lines` + 빈 줄 | 남는 행 ≥ `min(2, Notes 줄 수)` |
     | 2 | `lines` (비어 있으면 건너뜀) | 같음 |
     | 3 | 한 줄: `folded`, 비어 있으면 빈 줄 | 남는 행 ≥ 0 |
     | 4 | 3과 같고, 70열 미만이면 상자 넷째 줄을 뺌 | 마지막 후보 |

     Notes 표시와 최소 화면 판정은 고른 후보의 행 수로 지금과 같은 식을 씁니다. 3과 4의 설정 영역은 지금의 빈 줄과 같은 한 행이므로 최소 화면 경계가 유지됩니다.
  4. 최소 화면: 버전 줄, `mcpHomeLine`, 자리가 있으면 오류 줄로 지금 구성을 유지합니다. 그 뒤에도 메뉴 전체가 들어갈 때만, 곧 `available - (기존 줄 수 + 추가 줄 1 + 구분 1) >= choiceCount`일 때만 버전 바로 아래에 한 줄을 넣습니다. `installedCount === 0`이면 `◌ run Configure`(`warn`), 아니면 비어 있지 않은 `folded`입니다. 오류 줄이 이 줄보다 우선합니다.
- [x] **B5. T13 구현** (`lib/tui/mode.mjs:83-85`): `newerWithoutHarness` 메모를 없애고 `latestVersion === null`일 때의 `version.message`만 남깁니다.

#### 묶음 C: MCP 결과 줄 (C3, T1–T3)

- [x] **C1. 실패 테스트** (`mcp-lifecycle.test.mjs`)
  - `:141`, `:232`: `rows`가 `[]`
  - `:388`: `enabled.rows[0] === 'MCP: Codex failed (verify_failed)'`이고 어느 줄에도 ` · `로 이은 플랫폼 목록이 없다.
  - `:393`: `disabled.rows`가 `[]`
  - `:342`: 기존 `MCP: failed (unregister_failed)`를 유지하고 `MCP: Claude failed (unregister_failed)`도 확인한다.
  - 새 테스트 `user entry is reported only while MCP is on`: Codex에 사용자가 만든 `arc` 항목을 둔 뒤 `ensure`하면 status가 `ok`이고 `MCP: Codex not registered (user entry preserved)`가 한 번 나온다. 이어서 `disable`하면 이 줄이 없다.
  - 권한 변경(`:227`), 남은 사본, 건너뜀 기대값은 바꾸지 않는다.
- [x] **C2. 구현** (`lib/management/mcp.mjs:248-277`): `lifecycleResult`가 `PLATFORMS` 순서로 `failed`는 `MCP: <라벨> failed (<reason>)`, `enabled`일 때의 `user_entry`는 `MCP: <라벨> not registered (user entry preserved)`를 만듭니다. `failure`가 있으면 기존 실패 줄 뒤에 붙입니다. `status`, `reason`, `registrations`는 그대로 둡니다. `:335`가 `registrationLabels`의 키로 저장된 상태를 검증하므로 여섯 상태의 검증을 유지합니다(라벨 값이 필요 없으면 상태 집합으로 바꿈).

#### 묶음 D: 나머지 문구 (C4, T4–T12)

- [x] **D1. 기대값을 먼저 바꾸고 실패 확인**

  | ID | 테스트 | 새 기대값 |
  |---|---|---|
  | T4 | `tui-app` 새 테스트 `busy management result shows its detail once` | `resultRows`에 코드가 `ARC_MANAGEMENT_BUSY`인 오류와 상세 `messages` 한 줄을 주면 상세 줄과 `Exit code: 1`만 나온다. 다른 코드이면 `Error:` 줄이 나온다 |
  | T5 | `upgrade-cli:78`, `upgrade-reapply:214` | 마지막 줄 `Run arc → Configure → Apply.` |
  | T5·T6 | `upgrade-cli:92` | `Configuration was re-applied only for: Codex.\nError: Model catalog unavailable for Claude\nRun arc → Configure → Apply.\n`이고 `Configuration was not re-applied.`가 없다 |
  | T7 | `upgrade-cli:13` | `Harness update did not complete. Run arc → Configure to retry.\n` |
  | T8 | `capability-surfaces:242`, `tui-setup:698`, `:701` | `Zeta: auth unverified; check its CLI login.`, `Grok: auth unverified; check its CLI login.` |
  | T9 | `tui-setup:588`, `:645`, `:649` | `No host can be changed now.` (`:649`의 둘째 줄은 유지) |
  | T10 | `tui-app:42` | `* Live bridge: use "Cancel live bridges and retry" first.` |
  | T11 | `tui-app:39`, `:142` | `Force finish only marks entries cancelled; native agents in other sessions keep running.` `:142`의 80열 줄바꿈은 `…in other sessions` / `keep running.` |
  | T12 | `tui-mcp:58`, `:67`, `tui-status:617` | `ARC workflows stop while MCP is off.` |

- [x] **D2. 구현**
  - T4 `lib/tui/app.mjs:51`: `result.error.code === 'ARC_MANAGEMENT_BUSY'`이고 `messages`가 비어 있지 않을 때만 최상위 `Error:` 줄을 뺍니다. `:29`의 `MCP: ` 필터는 유지합니다.
  - T10, T11 `lib/tui/app.mjs:103-104`
  - T5 `lib/management/update.mjs:39`, `:73`, `:82` 세 곳
  - T6 `lib/management/update.mjs:75-76`: `result.applied`가 있으면 첫 줄만, 없으면 `Configuration was not re-applied.`만 씁니다.
  - T7 `lib/management/update.mjs:23`
  - T8 `lib/platforms/availability.mjs:95`, T9 `lib/tui/setup.mjs:108`, T12 `lib/tui/mcp.mjs:65`

#### 묶음 E: 문서와 매니페스트 (C5)

- [x] **E1.** `docs/harness-operation.md:117` 첫 칸을 `` `Unsupported version` (Status: `Unsupported CLI`) ``로, `docs/harness-operation-ko.md:117` 첫 칸을 `` `Unsupported version` (Status 표시: `Unsupported CLI`) ``로 바꿉니다. 설명 칸은 그대로 둡니다.
- [x] **E2.** 모든 편집이 끝난 뒤 `node scripts/update-manifest.mjs`, `npm run check:manifest`를 실행합니다. 매니페스트 diff에 이번에 바꾼 파일의 항목만 있는지 확인합니다. 이후 매니페스트 대상 파일을 고치면 다시 실행합니다. 구현 중 `mcp-lifecycle`이 해시 불일치로 실패하면 매니페스트를 재생성하고 다시 실행합니다.

**선행:** 설계와 계획 승인, 브랜치 준비, 계획 문서 커밋.

**완료 기준:** 설계 7절 C1–C5.

**필수 검사 (Implementer 자체 확인 뒤 새 Tester):**

1. `npm run check:manifest`
2. 관련 테스트. 파일마다 `node --test tests/node/<이름>.test.mjs`

   | 테스트 | 이유 |
   |---|---|
   | `models`, `role-observe` | 카탈로그 내용. `role-observe:413`은 `claude-models.json`을 직접 읽음 |
   | `tui-status`, `tui-app`, `tui-mcp`, `tui-setup`, `tui-app-pty` | 바뀐 화면과 문구 |
   | `mcp-lifecycle`, `mcp-management`, `management-lock` | T1–T4의 생성과 전달, busy 경로 |
   | `upgrade-cli`, `upgrade-reapply`, `management-update` | T5–T7 |
   | `capability-surfaces`, `grok-platform`, `gemini-platform`, `platform-availability`, `tui-custom-preset` | T8, 유지해야 하는 `stateLabel` 문자열 |
   | `install`, `uninstall`, `model-display-name` | 설치·제거 결과 메시지, 모델 표시 이름 |
   | `plan`, `installed-layout-golden` | `related-tests.mjs`가 카탈로그와 `availability.mjs`의 고정 테스트로 찾음. 기준값은 바뀌지 않아야 함 |

3. 증거: 명령별 종료 코드와 통과·실패·건너뜀 수, C1–C5별 판정, 묶음별 실패 확인(RED) 기록

**외부 도구와 샌드박스 제한 (Codex bridge, workspace-write):**
- `tui-app-pty`는 macOS와 `expect`가 필요하고, `expect`가 없으면 건너뜁니다. PTY 생성이 막힐 수도 있습니다. 건너뜀이나 차단은 통과로 세지 않고 Orchestrator에 돌려줍니다.
- `mcp-lifecycle`, `mcp-management`, `management-lock`은 자식 프로세스, 임시 HOME 또는 로컬 포트를 써서 막힐 수 있습니다. `EPERM` 같은 환경 오류는 제품 실패와 나눠 보고합니다.
- 네이티브 safe-fs 빌드(`build/native`)가 없으면 새로 빌드하지 않고 환경 차단으로 보고합니다.

**보류 조건:** 위 목록에 없는 기대값이 이번 변경으로 깨지면 파일과 줄을 보고하고 멈춥니다. 설계에 없는 문구 선택이 필요해도 멈춥니다.

---

## 최종 검증

Task 1 수락 뒤 최종 전체 변경에 대해 확인합니다.

- **관련 테스트 (출처 Task 1):** 위 필수 검사 2의 목록 전체
- **계약 테스트와 검사 스크립트:** `manifest`, `installed-layout-golden`, `hardcoding-residual`, `package`, `parallel-plan-contract`, `test-scope-contract` 테스트, `npm run check:manifest`, `npm run check:baselines`, `npm run check:role-policy`. baseline과 role policy 원본은 바꾸지 않으므로 차이가 없어야 합니다.
- **task 사이의 파일 겹침:** 없음(task 1개)
- **전체 회귀:** final-mode Tester 배정 전에 Orchestrator가 전체 회귀 실행 여부를 사용자에게 묻는다.

### trigger 대체 검사 잠정 판단

| 변경 | 판단 | 대체 검사와 이유 |
|---|---|---|
| `lib/management/mcp.mjs`, `update.mjs` | 여러 관리 작업이 함께 쓰므로 해당 가능 | `mcp-lifecycle`, `mcp-management`, `management-lock`, `upgrade-*`, `install`, `uninstall`: 호출하는 작업별 결과 확인 |
| `lib/platforms/availability.mjs` | 공유 모듈이지만 문구 한 줄만 변경 | `platform-availability`, `capability-surfaces`, `tui-setup`, `tui-custom-preset`: 문구 소비자 확인 |
| `lib/models/claude-models.json` | 공유 데이터에 추가만 함 | `models`, `role-observe`, `model-display-name` |
| `MANIFEST.sha256` | 재생성 산출물 | `check:manifest`, `manifest`, `installed-layout-golden` |

최종 판정은 final-mode Tester 배정 때 Orchestrator가 합니다.

### 최종 동작 확인 (표면: terminal)

도구는 `createTuiInterface`, `renderScreen`, `runStatusScreen`을 쓰는 기존 `tui-status` 하네스 방식입니다. Tester가 scratch 스크립트로 전체 화면 텍스트를 남깁니다. 상태는 주입하고 HOME은 임시 디렉터리를 씁니다. 공통 상태는 설치된 플랫폼 4개, `Mixed (Claude + Codex)`, Gemini와 Grok은 인증 미확인입니다.

| ID | 화면 | 확인할 것 |
|---|---|---|
| V1 | 80×24, Upgrade 없음 | 설정 네 줄, `auth unverified`가 잘리지 않음, 메뉴 네 줄이 모두 보임 |
| V2 | 80×24, Upgrade 있음 | 설정 네 줄, 메뉴 다섯 줄이 모두 보임 |
| V3 | 60×24, Upgrade 없음과 있음 | 접힌 한 줄, 메뉴 전체, 잘린 라벨 없음 |
| V4 | 80×24와 60×24, 한 플랫폼이 `Unsupported version` | `Unsupported CLI`가 `…` 없이 보임 |
| V5 | 80×24, 설치 없음 | 버전 줄은 버전과 배지뿐, 상자에 `run Configure`, 설치 없음 메모 없음 |

V1–V5에서 인증 미확인 플랫폼은 등록되지 않았거나 설치되지 않은 상태로 둡니다. 등록되고 정상인 플랫폼은 기존 규칙대로 `not used yet`이나 최근 호출 시각을 표시하기 때문입니다.

예상 gate: 추가 승인 없음. 실제 MCP 서버, 로그인, 네트워크는 쓰지 않습니다.

위험 판정은 ordinary behavior입니다(표시 문구와 정적 데이터 변경). Task 1과 최종 검증에 새 Tester를 두고, 최종 Reviewer는 두지 않습니다. 위험 판정이 significant 이상으로 바뀌면 Reviewer를 추가합니다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P1 | task를 하나로 합친다 | 필수 테스트가 최신 매니페스트를 요구하고, 세 TUI 테스트 파일을 여러 변경이 함께 씀 |
| P2 | 설치가 없으면 설정 행과 Routing을 표시하지 않는다 | 지금도 이 상태에서는 설정과 unverified를 표시하지 않음 |
| P3 | 표시할 설정이 없으면 접힌 줄 자리에 빈 줄을 둔다 | 최소 화면으로 바뀌는 높이를 지금과 같게 유지 |
| P4 | 상세 메시지가 없으면 T4에서도 `Error:` 줄을 남긴다 | 원인이 완전히 사라지지 않게 함 |
| P5 | 등록 해제 실패는 공통 실패 줄과 플랫폼별 줄을 모두 표시한다 | T2를 그대로 적용하고 기존 실패 줄을 보존 |
| P6 | 최소 화면의 `◌ run Configure`는 메뉴 자리를 뺏지 않을 때만 넣는다 | 아주 낮은 터미널에서도 메뉴를 조작할 수 있어야 함 |
| P7 | 설정 행의 색은 지금 버전 줄의 설정과 같게 둔다 | 새 시각 결정을 만들지 않음 |
| P8 | 최소 화면에서도 자리가 있으면 접힌 설정 한 줄을 버전 아래에 둔다 | 지금 최소 화면에 보이는 설정을 잃지 않음 (Orchestrator 판단, 설계 J8) |
