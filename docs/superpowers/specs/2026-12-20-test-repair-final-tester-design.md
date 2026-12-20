# 테스트 실패 수리, MCP 확인 화면, 최종 Tester 전용 UI 스킬 설계

- 대상: worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/ui-skills`, branch `feat/ui-skills`, 기준 HEAD `7db0072227ba5324aba6f3b9f6562827deb2ba8a`
- 깊이: Architectural (공개 MCP 입력과 runtime이 검증하는 `uiSurfaces` 규칙이 바뀐다)
- 근거: 사용자 요청 "테스트 실패랑 확인 화면 먼저 고쳐줘", "이번 작업에 final tester 관련 작업도 같이 진행해", 시작 요약 확인 "승인. A로 진행."(2026-12-20)
- 관계: `docs/superpowers/specs/2026-12-19-ui-skills-design.md`(이하 "UI 설계")는 바꾸지 않는다. 이 문서가 대체하는 UI 설계의 절은 4절에 적는다.
- 계획: `docs/superpowers/plans/2026-12-20-test-repair-final-tester.md`(Planner가 따로 작성)

## 1. 목적과 범위

### 1.1 1부: 테스트 실패 19건과 MCP 확인 화면

`feat/ui-skills`에서 Node 테스트 21건이 실패한다. 이 중 `tests/node/native-readdir.test.mjs`의 2건은 이 PC Xcode의 링커 문제라 범위에서 뺀다. 나머지 19건(F1–F6)을 고치고, MCP 켜기·끄기 확인 화면이 12줄 터미널에서도 메뉴를 보이게 한다(F7).

### 1.2 2부: UI 스킬은 최종 Tester만 받는다

화면 검사와 UI 스킬은 `mode: final` Tester 중 `finalScope`가 `initial` 또는 `recheck`인 Tester만 맡는다. 다른 Tester(`task`, `baseline`, `final`/`shard`)는 `uiSurfaces` `["none"]`만 쓸 수 있다. Implementer는 지금처럼 `ui-ux-pro-max`를 받는다.

### 1.3 하지 않는 것

- `native-readdir`의 링커 문제
- 설치된 ARC(`~/.claude`, `~/.codex`, `~/.arc`) 수정
- lease version 6, 이미 저장된 lease를 바꾸는 작업
- 확인 화면의 새 문구
- 계획 없는 작업(Direct, Small, Scoped)의 예외(D2)
- 터미널 화면에 `agent-browser` 전달(D1)

## 2. 1부 설계

### 2.1 F1: MCP 빌드 테스트의 고정 버전

- 원인: `tests/node/mcp-build.test.mjs:28`은 `@types/node` `22.20.8`을, `tests/node/mcp-vendor.test.mjs:22`는 `vendorRoot`의 기본 `fastmcp` `4.30.26`을 fixture `package.json`에 적는다. 이 fixture들은 저장소의 실제 `node_modules`를 연결하는데(`mcp-build:26`, `mcp-vendor:37`), dependabot 갱신 뒤 설치된 버전은 `@types/node` `26.6.12`, `fastmcp` `4.30.35`다(`package.json:21,23`). 스크립트의 정확한 버전 검사(`scripts/build-mcp.mjs:8-19`, `scripts/vendor-fastmcp.mjs:30-34`)는 맞게 동작한다.
- 결정: 테스트만 고친다. 두 테스트 파일은 저장소 `package.json`의 `devDependencies`를 한 번 읽는다.
  - `mcp-build`의 `fixture`: 기본 `typescript`와 `'@types/node'`를 이 값에서 가져온다.
  - `mcp-vendor`의 `vendorRoot`: 기본 `fastmcp`와 `esbuild`(`:40`)를 이 값에서 가져온다.
- 바꾸지 않음: 가짜 `fastmcp` 패키지를 직접 만드는 테스트(`:84`, `:97`, `:104`)는 fixture와 패키지 버전이 서로 맞으므로 `'4.30.26'`과 `:100`의 메시지 확인을 그대로 둔다. 정확한 버전이 아닌 경우를 확인하는 테스트(`:49-53`)도 그대로다.

### 2.2 F2: MCP 도구 개수

- 원인: 이 브랜치가 `arc_ui_skills`를 추가해(`src/mcp/tools.mts:113`, `:227`) `TOOLS`가 17개가 되었다.
- 결정: `tests/node/mcp-management.test.mjs:247`의 기대값을 17로 바꾸고, `TOOLS`에 `arc_ui_skills`가 있는지 확인한다.

### 2.3 F3: 설치 비교의 `recordedAt`

- 원인: 설치할 때 `syncAgentBrowserRecord`가 `.arc/agent-browser.json`에 실제 시각을 기록한다(`lib/installer/agent-browser.mjs:80,102`; `lib/installer/install.mjs:35`는 `now`를 넘기지 않는다). `treeHash`(`tests/node/mcp-management.test.mjs:326-340`)로 두 설치 결과를 비교하는 테스트(`:402`, `:605`, `:669`, 비교 줄 `:423`, `:637`, `:695`)는 이 값만 다르다.
- 결정: `treeHash`에서 상대 경로가 `.arc/agent-browser.json`이면 JSON으로 읽어 `recordedAt`이 `Date.parse`로 읽히는 문자열인지 확인한 뒤, 값을 `<RECORDED_AT>`으로 바꿔 직렬화한다. 다른 키와 다른 파일은 그대로 비교한다.
- 바꾸지 않음: 제품 코드. 시각 기록은 UI 설계 6.3절대로이고, 단위 테스트(`tests/node/agent-browser-record.test.mjs:106-112`)는 이미 `now`를 주입한다.

### 2.4 F4: 보호 파일 해시

- 원인: `tests/node/instruction-layout.test.mjs:107-109`가 `tests/node/fixtures/instruction-contracts.json`의 `protected` 해시를 비교한다. `:188` `shared/skill/runtime/git-evidence.mjs`와 `:200` `lib/runtime/git-evidence.mjs`의 기대값은 `119dfb70…`인데 실제는 `2ec25440…`이다. `MANIFEST.sha256:181,359`는 두 파일을 모두 `2ec254407e7f8e4d58c7a28fa3a43a3db96e320ba543f3878c8920847eba6281`로 기록하므로 두 파일의 바이트는 같다.
- 결정: 커밋 `e51b671b`가 의도한 변경임을 확인(O1)한 뒤, 이 두 항목만 위 값으로 다시 고정한다.
- 관리 방식: 보호 목록은 의도한 변경이 있을 때 해당 경로의 해시만 바꾼다. 다른 항목은 바꾸지 않는다(선례: `docs/superpowers/plans/2026-12-01-cooperative-later-assignment.md:129`, `docs/superpowers/plans/2026-10-23-controlled-execution-path.md:390`).

### 2.5 F5: 가짜 npm 저장소의 허용 경로

- 원인: `package.json:65-67`의 `optionalDependencies` `agent-browser` 때문에 npm이 가짜 저장소에 `GET /agent-browser`를 보낸다. `tests/node/fixtures/npm-sandbox.mjs:19-26`은 404로 답하고 npm은 이 의존성을 건너뛴다. `tests/node/npm-upgrade-consumer.test.mjs:31`은 `/@yunhozz`와 `/tarballs/`로 시작하는 경로만 허용한다.
- 결정: `:31`의 허용 경로에, 저장소 `package.json`의 `optionalDependencies` 이름과 정확히 같은 `'/' + name`을 더한다. 비교할 때는 `?` 뒤를 버리고 `decodeURIComponent`를 적용한다. 그리고 이 이름들이 `s.prefix + '/lib/node_modules/@yunhozz/arc/node_modules/<name>'`와 `s.prefix + '/lib/node_modules/<name>'` 어디에도 설치되지 않았는지 확인한다.
- 바꾸지 않음: `npm-sandbox.mjs`. 404가 맞는 응답이고 `npm-lifecycle.test.mjs`도 같은 fixture를 쓴다.
- 버린 대안: `omit=optional`은 사용자와 다른 설치 동작을 테스트하게 되고, 이후 추가되는 선택 의존성도 가린다. 가짜 packument는 가짜 tarball까지 필요해 fixture만 커진다.

### 2.6 F6: PTY 테스트의 색 환경

- 원인: `drive`가 호스트 환경을 그대로 물려받는다(`tests/node/tui-app-pty.test.mjs:14`, `:22`). 색이 켜진 터미널(`TERM=xterm-256color`, `COLORTERM=truecolor`)에서는 색과 애니메이션으로 다시 그리는 동안 `expect -exact`가 경쟁에서 진다. `NO_COLOR=1`이나 `TERM=dumb`으로 실행하면 통과한다. 제품은 `NO_COLOR`가 있으면 색을 끄고 대체 화면과 애니메이션은 유지한다(`lib/tui/terminal.mjs:56-59`).
- 결정: `drive`가 `expect`에 넘기는 환경을 `{NO_COLOR: '1', ...env, HOME: …}` 순서로 만든다. 호출하는 쪽이 `NO_COLOR: undefined`를 넘기면 색 경로를 쓸 수 있다(Node `spawn`은 값이 `undefined`인 키를 넘기지 않는다).
- 색 경로: `:43-46`(`actual app Status returns home…`)이 이미 `NO_COLOR: undefined`를 넘기므로 PTY에서 색이 있는 채로 계속 실행된다. `:148`의 `TERM: 'dumb'`도 그대로 둔다.
- 버린 대안: 실패한 두 테스트에만 적용하면 같은 파일의 다른 테스트가 호스트에 따라 계속 흔들릴 수 있다. `TERM=dumb`은 대체 화면과 frame 간격까지 바꿔(`terminal.mjs:56`) 실제와 다른 경로가 된다.

### 2.7 F7: 낮은 터미널의 MCP 확인 화면

- 원인: 확인 화면(`lib/tui/status.mjs:428-433`)은 `ui.menu`의 기본 배치(안내 아래 메뉴)를 쓴다. 이 배치는 안내 줄을 자르지 않는다(`lib/tui/interface.mjs:56-70`). 메뉴 영역은 `available = rows − 2(규칙선 제목) − 알림 줄 수 − 4`라서 60×12에서 6줄이다. 안내(`lib/tui/mcp.mjs:58-71`: 머리말, 대상 3줄, 마지막 문장, 빈 줄)는 7–8줄이라 메뉴가 보이지 않는다. 기준 커밋에서도 같았다.
- 결정 (사용자 Q1 = A):
  1. `lib/tui/interface.mjs` `menu`에 opt-in 옵션 `infoFallback: {info: string[], infoTones?: (string|undefined)[]}`을 더한다. 기본 배치(`infoAfterRows` 없음, `renderBody` 없음)에만 적용한다.
  2. 화면을 그릴 때마다 전체 `info`를 줄바꿈한 줄 수(빈 줄 포함) `I`와 행 수 `A`(Back 포함)를 계산한다. `I + A > available`이면 그 frame은 `infoFallback.info`와 `infoFallback.infoTones`로 그린다. 크기가 바뀌면 다시 판정한다. 대체 안내로도 넘치면 기존 스크롤(capacity 1과 위치 표시)을 그대로 따른다.
  3. `mcpConfirmRows`는 새 키 `compactRows`를 함께 돌려준다. 값은 기존 `rows`의 마지막 문장 하나로, Turn off는 `ARC workflows stop while MCP is off. Turn it on again in Status to resume.`, Turn on은 `sandboxWarning`(`lib/tui/mcp.mjs:6`)이다. 머리말 `…registration from:`/`…register it in:`과 대상 목록은 뺀다. 새 문구는 없다.
  4. `status.mjs`는 `infoFallback: {info: compactRows, infoTones: compactRows.map(row => row === sandboxWarning ? 'warn' : undefined)}`를 넘긴다.
- 크기 계산: 60×12에서 `available`은 6이다. 경고 문장 2줄(71자, 74자 문장이 60열에서 줄바꿈), 빈 줄 1줄, 메뉴 2줄을 더하면 5줄이므로 Back과 실행 행이 모두 보인다. 80×12에서는 문장이 1줄이다.
- 평소 크기: 전체 안내와 두 행이 모두 들어가는 높이(`I + A ≤ available`)에서는 지금과 같은 screen이 나온다.
- 바꾸지 않음: `infoFallback`을 넘기지 않는 다른 모든 메뉴, Status 지도(SM1).

화면 초안(60×12, Turn off. 제목과 하단 안내 줄은 대략적인 모양):

    Turn off MCP
    ────────────────────────────
    ARC workflows stop while MCP is off. Turn it on again in
    Status to resume.

      Turn off
    > Back

## 3. 2부 설계

### 3.1 역할과 범위별 동작

| 역할 | `mode` / `finalScope` | `uiSurfaces` | 자료와 brief 문구 | 사용 기록 |
|---|---|---|---|---|
| Implementer | 해당 없음 | 지금과 같음 | `ui-ux-pro-max` | 지금과 같음 |
| Tester | `task` | `["none"]`만 | 없음 | 요구하지 않음 |
| Tester | `baseline` | `["none"]`만 | 없음 | 요구하지 않음 |
| Tester | `final` / `initial` | 계획 전체에서 바뀐 화면의 합집합, 없으면 `["none"]` | UI 설계 4절. `agent-browser`는 `web`일 때만(`src/runtime/ui-evidence.mts:70`, D1) | UI 화면이면 필수 |
| Tester | `final` / `shard` | `["none"]`만 | 없음 | 요구하지 않음 |
| Tester | `final` / `recheck` | 수정이나 해결할 실패가 화면에 닿으면 그 화면, 아니면 `["none"]` | `initial`과 같음 | UI 화면이면 필수. 다시 확인한 화면만 적는다 |

- 전체 회귀의 shard 하나를 함께 맡은 현재 최종 Tester는 `initial`이므로 화면도 맡는다.
- runtime은 `initial`과 `recheck`의 화면 선택이 맞는지 판정하지 않는다. Orchestrator가 정한다.
- 계획 없는 작업의 Tester는 `mode: task`이므로 스킬을 받지 않는다(D2). brief가 UI 기준을 지정하면 기존 도구로 확인하고, 지정하지 않은 화면 기준은 `unverified`로 남는다.

### 3.2 화면을 맡지 않는 Tester 판정

`src/runtime/ui-evidence.mts`에 `testerWithoutUi(role, input)`을 추가해 export한다. 다음일 때만 참이다.

- `role === 'arc_tester'` 이고
- `input.mode`가 `task` 또는 `baseline`이거나, `input.mode === 'final'`이면서 `input.finalScope === 'shard'`

`mode`나 `finalScope`가 없거나 틀리면 거짓이다. 그 경우에는 그 키의 행만 내고, 아래 추가 행은 내지 않는다.

### 3.3 거부 행 (`arc_prepare_dispatch`와 `arc_ui_skills` 공통)

결과는 `decision: "deny"`, reason `invalid_request`이다.

| 상황 | `field` | `problem` | `expected` | 구분 |
|---|---|---|---|---|
| 값 형식이 틀림 | `uiSurfaces` | `invalid_value` | `["none"] or unique values of web, app, terminal` | 그대로(`ui-evidence.mts:64`). 추가 행보다 먼저 적용 |
| `testerWithoutUi`가 참이고 값이 올바르지만 `["none"]`이 아님 | `uiSurfaces` | `invalid_value` | `["none"] unless mode is final with finalScope initial or recheck` | 추가. `uiSurfaceProblems`(`ui-evidence.mts:53-65`) 안에서 낸다 |
| `uiSurfaces` 없음 | `uiSurfaces` | `missing` | `required for arc_implementer and arc_tester` | 그대로 |
| 다른 역할 | `uiSurfaces` | `not_allowed` | `arc_implementer or arc_tester only` | 그대로(`:57`) |

거부되면 lease를 만들지 않는다.

### 3.4 `mode`·`finalScope` 검증 공유

`src/runtime/role-routing.mts:260-272`의 `mode`·`finalScope` 검증을 내부 함수(export하지 않음)로 빼서 `arc_prepare_dispatch`와 `uiSkillsRequest`(`:803-844`)가 함께 쓴다. 문구는 그대로다.

### 3.5 Standalone `arc_ui_skills`

입력 키(`uiSkillsRequest`의 `optional`, `:805`에 `mode`, `finalScope` 추가):

| 키 | 필수 | 값 |
|---|---|---|
| `mode` | `arc_tester`면 예 | `task`, `final`, `baseline` |
| `finalScope` | `mode: final`이면 예 | `initial`, `shard`, `recheck` |

| 상황 | `field` | `problem` | `expected` |
|---|---|---|---|
| Tester인데 `mode` 없음 / 틀림 | `mode` | `missing` / `invalid_value` | `task, final, baseline` |
| Implementer가 `mode`를 넘김 | `mode` | `not_allowed` | `arc_tester only` |
| `final`인데 `finalScope` 없음 / 틀림 | `finalScope` | `missing` / `invalid_value` | `initial, shard, recheck` |
| `final`이 아닌데 `finalScope`를 넘김 | `finalScope` | `not_allowed` | `arc_tester mode final only` |
| `["none"]`과 `uiEvidence`를 함께 넘김 | `uiEvidence` | `not_allowed` | `UI surfaces only` (기존 `:825`) |

- 화면을 맡지 않는 Tester가 `["none"]`으로 준비 호출을 하면 `allow`, `phase: "prepare"`, `delivery: "none"`, `briefText: null`, 빈 `materials`, 빈 `warnings`다.
- 준비 호출과 검사 호출에는 같은 `mode`와 `finalScope`를 넘긴다.
- MCP 입력 schema(`src/mcp/tools.mts:227-234`)에는 선택 키 `mode: {enum: ['task','final','baseline']}`, `finalScope: {enum: ['initial','shard','recheck']}`를 추가한다. 필수 여부는 runtime이 판정한다.
- 이 기능은 아직 배포되지 않았으므로 Tester의 `mode`를 처음부터 필수로 둔다.

### 3.6 경고

- J27: `testerWithoutUi`가 참인 Tester는 `uiSkillsResult`에 빈 `allowedPaths`를 넘긴다(`role-routing.mts:759`, `:839`). 따라서 `surface_none_with_ui_paths`(`src/runtime/ui-skills.mts:186`)가 나지 않는다. Implementer와 `initial`/`recheck` Tester의 경고는 그대로다.
- **D3**: `arc_prepare_dispatch`에서 다음이 모두 맞으면 `uiSkills.warnings`에 `{code: 'final_tester_surface_none_after_ui_work', detail}`를 하나 더한다.
  - 역할이 `arc_tester`이고 `mode: final`, `finalScope: initial`이다.
  - `uiSurfaces`가 `["none"]`이다.
  - `workflowLeases`(`role-routing.mts:688-689`, 같은 workflow와 같은 저장소)에 `role === 'arc_implementer'`이고 `uiSurfacesOf(lease) !== null`(`ui-evidence.mts:261`)인 lease가 있다. lease의 상태는 따지지 않는다.

  `detail`은 그 Implementer lease들이 선언한 화면의 합집합을 `web, app, terminal` 순서로 `', '`로 이은 문자열이다. 호출은 막지 않는다. 경고는 `:759`의 `uiSkillsResult` 뒤에 더한다. 둘은 같은 `withRoutingLock` 콜백(`:598-772`) 안에 있다.
- D3 적용 제외: `recheck`, standalone(lease가 없음), 다른 저장소의 lease, 30일 보존 기간(`LEASE_RETENTION_MS`, `src/runtime/role-dispatch-policy.mts:64`)이 지나 정리된 lease.
- 기존 지침 `coordination-common.md:211`이 "Review every `uiSkills.warnings` entry before starting the role."을 요구하므로 새 지침 문장은 넣지 않는다.

### 3.7 이미 만들어진 version 5 lease

T1~T8 상태의 runtime은 `gate.mode: "task"`이면서 `ui.surfaces: ["web"]`인 lease를 만들 수 있었다(`role-routing.mts:752-764`).

- 저장 검증에는 새 규칙을 넣지 않는다. 넣으면 남은 lease 하나 때문에 목록 전체를 읽지 못할 수 있다.
- 새 규칙은 준비할 때만 적용한다. 이전에 준비된 task Tester는 이미 UI 문구를 받았으므로, 완료와 재개에서 전처럼 기록을 요구한다.
- 이전 lease를 바꾸는 작업이나 version 6은 만들지 않는다.

### 3.8 지침 문장

| 위치 | 문장 |
|---|---|
| `shared/skill/references/coordination-common.md:163` 교체 | `In standalone mode, call `arc_ui_skills` before every Implementer assignment and before every `mode: final` Tester assignment with `finalScope` `initial` or `recheck`, pass the Tester's `mode` and `finalScope` in both the prepare and the check call, and append `uiSkills.briefText` to the end of the brief unchanged. DO NOT call it for any other Tester.` |
| `coordination-common.md:169` 교체 | `When the worker of a completed native Implementer or `mode: final` Tester UI dispatch continues with a fix or recheck of the same task, check that follow-up result with `arc_ui_skills`.` |
| `coordination-common.md:211` 첫 문장 뒤에 추가 | `For `arc_tester`, pass `["none"]` unless `mode` is `final` with `finalScope` `initial` or `recheck`; any other value is denied.` |
| `shared/skill/references/verification-common.md:111` 뒤에 추가 | `In plan work, only a `mode: final` Tester with `finalScope` `initial` or `recheck` inspects screens, receives the UI skills and returns UI evidence. DO NOT assign a screen criterion to a task Tester: leave it `unverified` at task acceptance and carry it, with any screen observation a task Tester reported, into the final behavior checks. For `initial`, declare every UI surface changed in base..HEAD; for `recheck`, declare only the surfaces that the fix or the failures being resolved touch, otherwise `["none"]`.` |
| `lib/prompts/agent-fragments.json` `tester.verification-steps`(`:93`) (e), 기존 UI 문장 뒤에 추가 | `In task or baseline mode, unless the brief assigns a UI criterion, DO NOT inspect screens; report a screen problem you happen to see as one separate observation for the final Tester, with where you saw it, and continue the assigned checks.` |
| `README.md:71`, `docs/harness-operation.md:159` 끝에 추가 | `In plan work, only the final Tester checks screens with these skills; task Testers do not receive them.` |
| `docs/harness-operation-ko.md:159` 끝에 추가 | `계획이 있는 작업에서는 최종 Tester만 이 스킬로 화면을 확인하며, 작업별 Tester에게는 전달하지 않습니다.` |
| `src/mcp/tools.mts:113` 설명 | `Prepare UI skill materials for an Implementer or final-mode Tester, or check the returned UI evidence. Read-only.` |
| `src/mcp/tools.mts:212` `uiSurfaces` 설명 | `Required for arc_implementer and arc_tester only. Use ["none"] for work without UI. arc_tester accepts other values only with mode final and finalScope initial or recheck.` |

`tester.verification-steps` 추가 문장의 "unless the brief assigns a UI criterion" 예외는 기존 규칙(UI 기준과 근거 절을 받은 경우에만 앱·브라우저 실행)을 지키기 위한 것이다. D2의 계획 없는 작업이 이 예외를 쓴다.

## 4. UI 설계에서 대체하는 절

UI 설계 파일은 바꾸지 않는다. 아래 절의 해당 내용은 이 문서가 대체한다. 표에 없는 절은 그대로 유효하다.

| UI 설계 절 | 대체 내용 |
|---|---|
| 1 목적(`:10-42`) | "Implementer와 Tester"를 "Implementer와 최종 Tester(`initial`, `recheck`)"로. 완료 기준 C2, C3, C8의 Tester 범위를 이 문서 3.1절로 |
| 3 화면 종류(`:76-99`) | `none`의 뜻에 "또는 이 호출이 화면 검사를 맡지 않음"을 더한다. 거부 행은 3.3절 |
| 4 역할별 자료(`:100-122`) | 두 표의 "Tester"를 "최종 Tester(`initial`, `recheck`)"로. 3.1절 표가 우선 |
| 7 준비 결과(`:253-294`) | `surface_none_with_ui_paths` 조건에 J27(3.6절). 새 경고 D3(3.6절) |
| 10.4 Standalone(`:522-558`) | 입력 키 표와 절차 1·4를 3.5절과 3.8절로 |
| 11 lease version 5(`:559-577`) | 3.7절을 더한다 |
| 13 변경 범위(`:602-671`) | 계약과 파일 표에 5절을 더한다 |
| 16 검증(`:690-722`) | 6.2절의 기준을 더한다 |
| 17 결정 기록(`:723-`) | U4의 "브라우저 확인은 Tester가 맡는다"를 "최종 Tester가 맡는다"로. 새 결정은 이 문서 9절 |

UI 설계의 8.1–8.3, 9, 10.1–10.3절은 "Tester"가 UI 자료를 받은 Tester를 뜻하므로 대체하지 않는다. `docs/superpowers/plans/2026-12-19-ui-skills.md`가 고정한 UI 설계 v1 SHA-256은 계속 유효하다.

## 5. 파일과 계약

### 5.1 1부

| 파일 | 여부 |
|---|---|
| `tests/node/mcp-build.test.mjs` | 변경: 2.1절 |
| `tests/node/mcp-vendor.test.mjs` | 변경: 2.1절 |
| `scripts/build-mcp.mjs`, `scripts/vendor-fastmcp.mjs`, `package.json`, `package-lock.json` | 변경 없음: 검사가 맞다 |
| `tests/node/mcp-management.test.mjs` | 변경: `:247`, `treeHash` |
| `lib/installer/agent-browser.mjs`, `lib/installer/install.mjs` | 변경 없음: 기록 시각은 설계대로 |
| `tests/node/fixtures/instruction-contracts.json` | 변경: `:188`, `:200`만 |
| `lib/runtime/git-evidence.mjs`, `shared/skill/runtime/git-evidence.mjs`, `src/runtime/git-evidence.mts` | 변경 없음 |
| `tests/node/npm-upgrade-consumer.test.mjs` | 변경: `:31`과 설치되지 않음 확인 |
| `tests/node/fixtures/npm-sandbox.mjs` | 변경 없음: 2.5절 |
| `tests/node/tui-app-pty.test.mjs` | 변경: `drive`의 환경(`:22`) |
| `lib/tui/terminal.mjs` | 변경 없음 |
| `lib/tui/interface.mjs` | 변경: `menu`의 `infoFallback` |
| `lib/tui/mcp.mjs` | 변경: `mcpConfirmRows`의 `compactRows` |
| `lib/tui/status.mjs` | 변경: `:430-433` |
| `tests/node/tui-mcp.test.mjs` | 변경: `:60`의 `deepEqual`(`compactRows` 추가), `:72-` Turn on 확인. 추가: 6.1절 R6 |
| `tests/node/tui-status.test.mjs` | 변경 없음: `:846`은 평소 크기 경로를 확인한다 |
| `MANIFEST.sha256` | 변경: 다시 생성. `lib/tui/interface.mjs`, `mcp.mjs`, `status.mjs`가 목록에 있다(`:216,217,221`) |
| `tests/node/native-readdir.test.mjs` | 변경 없음: 범위 밖 |

### 5.2 2부

| 파일 | 여부 |
|---|---|
| `src/runtime/ui-evidence.mts` | 변경: `testerWithoutUi` 추가와 export, `uiSurfaceProblems`의 추가 행 |
| `src/runtime/role-routing.mts` | 변경: `:260-272`를 내부 함수로, `uiSkillsRequest`의 키와 검증, `:759`·`:839`의 빈 `allowedPaths`, D3 경고 |
| `src/mcp/tools.mts` | 변경: `:113`, `:212`, `:227-234` |
| `src/runtime/ui-skills.mts` | 변경 없음: D3는 `role-routing.mts`에서 더한다 |
| `src/runtime/command.mts` | 변경 없음: `ui-skills`는 입력 전체를 넘긴다 |
| `src/runtime/role-bridge.mts`, `role-supervisor.mts`, `role-dispatch-store.mts`, `role-dispatch-policy.mts` | 변경 없음: `["none"]` 경로를 그대로 쓴다 |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` | 변경: 다시 생성 |
| `shared/skill/references/coordination-common.md`, `verification-common.md` | 변경: 3.8절 |
| `shared/skill/references/handoff-common.md` | 변경 없음: Implementer 규칙 |
| `lib/prompts/agent-fragments.json` | 변경: `tester.verification-steps`만 |
| 네 플랫폼의 Tester·Implementer 프로필 | 변경 없음: 위 조각으로 생성 |
| `README.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경: 한 문장씩 |
| `README-ko.md` | 변경 없음: UI 스킬 절이 없다 |
| `MANIFEST.sha256` | 변경: 다시 생성 |
| `tests/node/ui-evidence.test.mjs` | 변경: `:58-74` 주변에 `mode`·`finalScope`별 추가 행, `mode`가 없거나 틀린 경우 |
| `tests/node/role-routing-dispatch.test.mjs` | 변경: `:2928`, `:2940`, `:2985`, `:2994`에 `mode: 'final', finalScope: 'initial'`. 추가: 거부, lease 값, 기록 없는 완료, J27, `recheck`, D3 |
| `tests/node/role-bridge-run.test.mjs` | 변경: `:2261`에서 Tester면 `final`·`initial`. 추가: task Tester의 brief와 완료 |
| `tests/node/ui-skills.test.mjs` | 변경: `:168` `standaloneInput`에 두 키. 추가: 3.5절의 모든 행 |
| `tests/node/mcp-server-process.test.mjs` | 변경: `:181`에 두 키 |
| `tests/node/mcp-tools.test.mjs` | 변경: `:522`(`mode: 'task'`), `:1213`, `:1249-1258`, `:1269` |
| `tests/node/agent-fragments.test.mjs` | 변경: `:215-232`에 새 문장 확인 |
| `tests/node/fixtures/rule-pins.json` | 변경: `:15541`, RP-1071(`:15562`, 문장 `:15571`). 추가: 3.8절 새 문장 세 개. RP-1076, RP-1081은 원래 문장이 남으므로 변경 없음 |
| `tests/node/fixtures/runtime-exports.json` | 변경: `ui-evidence.mjs` 목록(`:586` 부근)에 `testerWithoutUi` |
| `tests/installer-parity.json` | 변경 없음: 이 문서들을 참조하지 않는다 |
| `tests/node/native-host-service.test.mjs` | 변경 없음: `:63` `gate.mode: 'task'`와 `:508` `web` lease로 3.7절을 이미 확인한다 |
| 이미 `["none"]`과 `mode: 'task'`를 쓰는 다른 테스트 | 변경 없음 |

### 5.3 계약

- 변경: `arc_prepare_dispatch`·`arc_ui_skills`의 `uiSurfaces` 추가 거부 행, `arc_ui_skills`의 입력 키 `mode`·`finalScope`, 새 경고 코드 `final_tester_surface_none_after_ui_work`, `ui-evidence.mjs` export `testerWithoutUi`, TUI `menu` 옵션 `infoFallback`, `mcpConfirmRows`의 반환 키 `compactRows`
- 변경 없음: lease version 5 형식과 저장 검증, 기존 거부 행과 문구, Implementer의 자료·문구·기록, MCP 도구 수(17), 기존 경고 코드

## 6. 수용 기준

### 6.1 1부

| ID | 기준 | 관련 테스트 |
|---|---|---|
| R1-C1 | `mcp-build`와 `mcp-vendor`의 모든 테스트가 현재 설치된 devDependency 버전에서 통과한다 | `mcp-build`, `mcp-vendor` |
| R1-C2 | 버전이 다르거나 정확한 버전이 아닐 때 거부하는 기존 테스트가 계속 통과한다 | 같음 |
| R2-C1 | `TOOLS.length`가 17이고 `TOOLS`에 `arc_ui_skills`가 있다 | `mcp-management` |
| R2-C2 | 두 설치의 `treeHash`가 같다. `.arc/agent-browser.json`의 `recordedAt`이 올바른 시각이 아니면 실패한다 | `mcp-management` |
| R3-C1 | `instruction-layout`이 통과한다. `instruction-contracts.json`의 변경은 `:188`, `:200` 두 줄뿐이다 | `instruction-layout` |
| R4-C1 | `npm-upgrade-consumer`가 통과한다. 허용 경로는 `/@yunhozz…`, `/tarballs/…`, `'/' + optionalDependencies 이름`뿐이고, 선택 의존성은 설치되지 않는다 | `npm-upgrade-consumer` |
| R5-C1 | `TERM=xterm-256color`, `COLORTERM=truecolor` 환경에서 `tui-app-pty`가 통과한다(macOS와 `expect`가 있을 때) | `tui-app-pty` |
| R5-C2 | `:43-46` 테스트는 계속 `NO_COLOR: undefined`를 넘겨 색 경로로 실행되고 통과한다. `drive`는 SGR을 지우기 전(`:24` `withoutSgr`)의 원본 출력을 선택적으로 돌려주며, 이 테스트는 원본 출력에 SGR 코드가 있음을 확인한다 | `tui-app-pty` |
| R6-C1 | Turn off와 Turn on 확인 화면에서 60×12와 80×12일 때 `Back`(선택 행)과 실행 행이 모두 보인다. 안내는 마지막 문장 하나다(Turn on은 warn 색) | `tui-mcp` |
| R6-C2 | 80×24에서 확인 화면은 변경 전과 같은 안내 줄과 색 정보를 그린다 | `tui-mcp`, `tui-status` |
| R6-C3 | `infoFallback`이 없는 메뉴의 화면은 바뀌지 않는다(기존 TUI 테스트 통과) | `tui-app`, `tui-terminal`, `tui-render`, `tui-status` |
| R6-C4 | `npm run check:manifest`가 통과한다 | 정적 검사 |

### 6.2 2부

| ID | 기준 | 관련 테스트 |
|---|---|---|
| C-F1 | `task`, `baseline`, `final`/`shard` Tester가 `web`, `app`, `terminal`을 넘기면 3.3절의 추가 행으로 거부하고 lease를 만들지 않는다 | `ui-evidence`, `role-routing-dispatch` |
| C-F2 | 같은 Tester가 `["none"]`을 넘기면 허용한다. `delivery: "none"`, `briefText: null`, 빈 `materials`이고, lease `ui`는 `{surfaces: ["none"], evidence: null}`이다 | `role-routing-dispatch` |
| C-F3 | C-F2의 Tester는 native에서 `uiEvidence` 없이 `completed`가 되고, bridge에서는 원래 brief만 받고 기록 블록 없이 `completed`가 된다 | `role-routing-dispatch`, `role-bridge-run` |
| C-F4 | `final`/`initial`과 `final`/`recheck`는 UI 화면을 넘기면 자료와 문구를 받고, 기록이 없거나 틀리면 완료되지 않는다. `["none"]`이면 둘 다 없다 | `role-routing-dispatch`, `role-bridge-run` |
| C-F5 | Implementer의 자료, 문구, 기록 요구가 바뀌지 않는다 | `role-bridge-run`, `ui-skills` 기존 테스트 |
| C-F6 | `arc_ui_skills`가 3.5절의 모든 행을 지키고, `final`/`initial`은 준비와 검사를 통과할 수 있다 | `ui-skills`, `mcp-tools`, `mcp-server-process` |
| C-F7 | UI 화면을 가진 기존 version 5 task Tester lease를 읽을 수 있고, 기록이 있을 때만 완료된다 | `native-host-service`, `role-dispatch-store` |
| C-F8 | 화면을 맡지 않는 Tester는 `allowedPaths`가 UI 경로여도 경고가 없다. Implementer의 경고는 그대로다 | `role-routing-dispatch`, `ui-skills` |
| C-F9 | 네 플랫폼의 Tester 프로필과 공통 문서에 3.8절 문장이 있다 | `agent-fragments`, `rule-pins` |
| R7-C1 | 같은 workflow·저장소에 UI 화면을 선언한 Implementer lease가 있고 `final`/`initial` Tester가 `["none"]`이면, `allow`이면서 `uiSkills.warnings`에 `final_tester_surface_none_after_ui_work` 하나가 있고 `detail`이 3.6절 형식이다 | `role-routing-dispatch` |
| R7-C2 | `recheck`, Implementer가 모두 `["none"]`, 다른 workflow, `initial`이 UI 화면을 넘긴 경우, standalone `arc_ui_skills`에서는 이 경고가 없다 | `role-routing-dispatch`, `ui-skills` |
| R7-C3 | 경고가 있어도 `decision`, lease, `briefText`는 경고가 없을 때와 같다 | `role-routing-dispatch` |
| C-S1 | `npm run check:manifest`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`, `node scripts/build-mcp.mjs --check`가 통과한다 | 정적 검사 |

## 7. 바뀌지 않는 것

- 빌드 스크립트의 정확한 버전 검사, 설치 시 `recordedAt` 기록, 가짜 npm 저장소의 응답
- 보호 해시 목록의 다른 항목
- 제품의 색 판정(`terminal.mjs`)
- 평소 크기의 확인 화면 문구와 색
- `infoFallback`을 쓰지 않는 모든 메뉴와 Status 지도(SM1)
- lease version 5 형식과 저장 검증, Implementer의 UI 동작, UI 설계 8.1–8.3, 9, 10.1–10.3절
- UI 설계 파일과 그 계획 파일

## 8. 위험

| 위험 | 대응 |
|---|---|
| `menu`는 공용 함수라 다른 화면에 영향이 갈 수 있다 | opt-in이다. R6-C3으로 기존 TUI 테스트를 확인한다 |
| 경계 높이(전체 안내와 메뉴 한 줄은 들어가지만 두 줄은 안 들어감)에서 화면이 "한 줄 + 위치 표시"에서 "경고 + 두 줄"로 바뀐다 | 평소 크기의 정의(2.7절) 밖이다. 결정 기록 J-P6 |
| `arc_ui_skills`의 Tester `mode`가 필수가 되어, 옛 지침으로 부르면 거부된다 | 배포 전 기능이다. 지침과 runtime을 같은 커밋 범위로 함께 바꾼다 |
| D3 경고를 놓치는 경우가 있다(30일이 지나 정리된 lease, 다른 저장소, standalone) | 막지 않는 경고다. Orchestrator의 `uiSurfaces` 선택 책임은 그대로다 |
| 이미 남아 있는 `task` + UI lease | 3.7절. C-F7 |
| F6 이후 다른 PTY 테스트는 색 경로를 거치지 않는다 | `:43-46`이 색 경로를 유지한다(R5-C2) |
| `MANIFEST.sha256`을 1부와 2부에서 모두 다시 만든다 | 작업 순서대로 진행하고, 각 작업이 끝날 때 `check:manifest`를 실행한다 |

## 9. 작업 제안과 검증 명령 (계획에서 확정)

1부를 먼저 끝낸 뒤 2부를 시작한다. 1부의 작업은 서로 독립이다. 전체 회귀를 실행할지는 이 문서의 검사가 아니며, 사용자가 정한다.

| 작업 | 범위 | 파일 | 검증 |
|---|---|---|---|
| T1 | F1 | `tests/node/mcp-build.test.mjs`, `tests/node/mcp-vendor.test.mjs` | `ARC_MCP_SYSTEM=off node --test tests/node/mcp-build.test.mjs tests/node/mcp-vendor.test.mjs` |
| T2 | F2, F3 | `tests/node/mcp-management.test.mjs` | `ARC_MCP_SYSTEM=off node --test tests/node/mcp-management.test.mjs` |
| T3 | F4, F5 | `tests/node/fixtures/instruction-contracts.json`, `tests/node/npm-upgrade-consumer.test.mjs` | `ARC_MCP_SYSTEM=off node --test tests/node/instruction-layout.test.mjs tests/node/npm-upgrade-consumer.test.mjs` |
| T4 | F6 | `tests/node/tui-app-pty.test.mjs` | `TERM=xterm-256color COLORTERM=truecolor ARC_MCP_SYSTEM=off node --test tests/node/tui-app-pty.test.mjs` |
| T5 | F7 | `lib/tui/interface.mjs`, `lib/tui/mcp.mjs`, `lib/tui/status.mjs`, `tests/node/tui-mcp.test.mjs`, `MANIFEST.sha256` | `ARC_MCP_SYSTEM=off node --test tests/node/tui-mcp.test.mjs tests/node/tui-status.test.mjs tests/node/tui-app.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-render.test.mjs`, `npm run check:manifest` |
| T6 | 2부 runtime 계약, J27, D3 | 5.2절의 `src/**`, 다시 생성하는 파일, `ui-evidence`·`role-routing-dispatch`·`role-bridge-run`·`ui-skills`·`mcp-server-process`·`mcp-tools` 테스트, `runtime-exports.json`, `MANIFEST.sha256` | `ARC_MCP_SYSTEM=off node --test tests/node/ui-evidence.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/ui-skills.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-tools.test.mjs tests/node/native-host-service.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/runtime-ts-contract.test.mjs`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest` |
| T7 | 2부 지침과 문서 | `coordination-common.md`, `verification-common.md`, `agent-fragments.json`, `README.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `rule-pins.json`, `agent-fragments.test.mjs`, `MANIFEST.sha256` | `ARC_MCP_SYSTEM=off node --test tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/role-policy.test.mjs`, `npm run check:manifest`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs` |

T7은 T6의 계약 문구를 설명하므로 T6 뒤에 한다.

## 10. 열린 확인

| ID | 내용 | 확인 방법과 영향 |
|---|---|---|
| O2 | F6에서 실패한 두 테스트의 정확한 이름 | 보고된 `:155`는 `test(` 호출 줄이 아니다. 수정이 파일 전체에 적용되므로 결정은 같다. T4가 실행 출력으로 기록한다 |
| O3 | `menu`를 직접 검사하는 기존 테스트 파일 | `lib/tui/interface.mjs`를 import하는 파일은 `tui-status`, `tui-terminal`, `tui-mcp`, `tui-app`이다. 새 테스트는 `tui-mcp`에 두고, 계획에서 `infoFallback` 단위 검사를 둘 파일을 정한다 |
| O5 | 3.8절 일부 줄 번호 | 대부분 HEAD `7db00722`로 다시 확인했다. `rule-pins.json`에서 RP 번호와 문장의 대응은 계획에서 다시 확인한다 |
| O10 | `shared/skill/runtime/**`를 다시 만드는 정확한 명령 | 계획에서 기존 절차(`scripts/build-mcp.mjs`와 공유 runtime 복사)를 확인해 적는다 |

해결한 확인:

- O1: 커밋 `e51b671b`(`fix(runtime): 이름 변경이 든 작업 커밋 기록이 불일치로 남는 문제 수정`)가 `src/runtime/git-evidence.mts`를 의도해서 바꿨고, 두 `git-evidence.mjs`는 그 생성 결과다. 두 파일은 바이트가 같고 SHA-256은 `2ec254407e7f8e4d58c7a28fa3a43a3db96e320ba543f3878c8920847eba6281`이다(Orchestrator 확인, 2026-12-20).
- O4: `MANIFEST.sha256`은 `lib/tui`를 포함한다.
- O6: 작업 트리에 변경이 없다(brief 검증).
- O7: 경고 코드를 고정하는 schema가 없다. 코드는 `ui-skills.mts`와 두 테스트에만 있다.
- O8: `native-host-service`는 task + web lease를 이미 다룬다. `installer-parity.json`에는 해당 항목이 없다. 사용자 문서 문장을 고정한 테스트도 없다(`rule-pins`는 지침 문장만 고정).
- O9: 완료된 lease는 30일 동안 남는다(`role-dispatch-policy.mts:64`, `role-dispatch-store.mts:200-209`).

## 11. 결정 기록

### 사용자 결정

| ID | 결정 | 고른 것 | 버린 대안과 이유 | 결과 |
|---|---|---|---|---|
| UA1 | 작업 위치 | 현재 브랜치 `feat/ui-skills` | 새 worktree: 사용자가 현재 브랜치를 골랐다 | 모든 변경이 이 브랜치에 쌓인다 |
| UA2 | 범위 | 작업 C를 이번 작업에 포함 | 별도 작업: 사용자 요청 | 깊이가 Architectural이 되었다 |
| UA3 | 문서 | 새 spec 하나와 계획 하나. UI 설계는 그대로 두고 대체하는 절을 적는다 | UI 설계 v2로 개정: 설계 문서가 둘이 되고 기존 계획의 SHA 고정이 깨진다 | 4절 |
| U8 | 화면 검사 담당 | 최종 Tester만. 작업별 Tester brief에는 스킬이 없다 | 모든 Tester: 사용자 결정 | 3.1절 |
| U9 | 역할별 스킬 | Implementer `ui-ux-pro-max`, 최종 Tester 둘 다(`agent-browser`는 web만) | Implementer도 제외: 결정은 화면 검사자에 관한 것이다 | C-F5 |
| U10 | 허용 값 | `task`·`baseline`·`shard`는 `["none"]`만. 자료는 `initial`·`recheck`만 | "받되 무시": `["web"]`을 보낸 쪽이 화면이 확인됐다고 오해한다. 선택 키: 누락과 의도를 구분할 수 없다 | 3.3절, C-F1 |
| U11 | lease | version 5 형식 유지 | version 6: 이전 lease 이전과 읽기 호환 비용이 든다 | 3.7절 |
| D1 | terminal 화면의 `agent-browser` | 주지 않는다 | 터미널 출력을 HTML로 바꿔 브라우저로 보기: 실제 터미널이 아니고 조작을 확인할 수 없으며, 도구와 문서 비용이 든다 | 현재 동작(`ui-evidence.mts:70`) 유지 |
| D2 | 계획 없는 작업 | 예외 없음 | 그때만 task Tester에게 스킬 주기: 결정의 예외가 되고 runtime이 계획 유무를 판정해야 한다 | 3.1절 마지막 항목 |
| D3 | 최종 Tester가 화면을 잘못 `["none"]`으로 넘길 때 | 경고만 하고 막지 않는다 | 거부: 정당한 `["none"]`까지 막는다. 아무것도 안 함: 아무도 화면을 보지 않을 수 있다 | 3.6절, R7 |
| Q1 | 낮은 터미널의 확인 화면 | A: 마지막 경고 문장만 남긴다 | B(머리말과 대상만, 경고 뺌): 위험 문장이 사라진다. C(경고와 대상 일부): 목록이 잘려 범위를 오해한다 | 2.7절, R6 |

### 작성자 판단

| ID | 판단 | 고른 것 | 버린 대안과 이유 | 결과 |
|---|---|---|---|---|
| J-P1 | F1–F6을 어디서 고칠지 | 테스트만 고친다 | 제품 변경: 확인해 보니 제품이 맞다 | 제품 코드는 F7만 바뀐다 |
| J-P2 | F3 비교 방법 | 테스트에서 `recordedAt`을 고정된 값으로 바꾸되 형식은 확인한다 | 설치 경로에 시계 주입: 테스트 때문에 API를 넓힌다. 파일 전체 제외: 나머지 내용 비교가 사라진다 | 2.3절 |
| J-P3 | F6 적용 범위 | 파일 전체 기본값 `NO_COLOR=1`, `:43-46`은 색 유지 | 두 테스트만: 다른 테스트가 계속 흔들릴 수 있다. `TERM=dumb`: 그리는 경로가 바뀐다 | 2.6절 |
| J-P4 | F7을 구현할 위치 | `menu`의 opt-in `infoFallback` | SM1처럼 화면 쪽에서 높이 계산(`status.mjs:311-331`): 같은 공식이 한 곳 더 복제된다 | 높이 계산은 `menu` 한 곳 |
| J-P5 | F5 허용 범위 | `'/' + optionalDependencies 이름`과 정확히 같은 경로 | 접두어 허용, `omit=optional`, stub: 2.5절 | 예상하지 못한 요청은 계속 실패한다 |
| J-P6 | F7의 전환 조건 | `I + A > available`이면 대체 안내 | "한 줄 + 위치 표시"까지 허용: 실행 행이 가려진 확인 화면이 된다 | 경계 높이에서 화면이 바뀐다(8절) |
| J-C1 | D3 경고 형식 | `final_tester_surface_none_after_ui_work`, detail은 화면 목록 | 기존 코드 재사용: 의미가 다르다 | 기존 `{code, detail}` 형식 |
| J-C2 | D3 적용 범위 | `initial`만, lease 상태는 무관 | `recheck` 포함: 정당하게 좁을 수 있다. 진행 중 lease만: 최종 Tester는 Implementer가 끝난 뒤에 온다 | R7-C2 |
| J-C3 | D3를 넣을 위치 | `role-routing.mts`, `uiSkillsResult` 뒤 | `ui-skills.mts`에 매개변수 추가: 변경 파일과 계약이 늘어난다 | `ui-skills.mts` 변경 없음 |
| J-C4 | D3 지침 | 새 문장 없음 | 전용 문장: `coordination-common.md:211`이 이미 모든 경고 검토를 요구한다 | `rule-pins` 추가 없음 |
| J-C5 | 문서 경로 | Orchestrator가 정한 두 경로 | 다른 이름: 바꿀 이유가 없다 | 문서 절 |
| J-C6 | `uiSurfaces` 도구 설명 | 3.8절 문장 | 그대로 둠: 거부 조건을 도구 설명으로 알 수 없다 | `mcp-tools.test.mjs:1213` 변경 |
| J-C7 | D3 detail의 화면 순서 | `web, app, terminal` | 사전 순: 도구 enum 순서와 달라진다 | R7-C1 |
| J-O1 | 작업 순서 | 1부 다음 2부 | 동시 진행: 원래 있던 실패와 새 실패를 구분할 수 없다. 두 부분은 테스트 파일을 공유하지 않고, 2부의 runtime 파일은 보호 해시 목록(`instruction-contracts.json:175-202`)에 없다 | 9절 |

### 검토 기록

- Orchestrator 검토(2026-12-20): 근거를 코드와 실행으로 확인했다. O1을 확인했고, `drive`가 SGR을 지우므로 R5-C2를 원본 출력 확인으로 고쳤다. Node `spawn`은 값이 `undefined`인 환경 키를 넘기지 않는다(실행 확인). J-P6의 경계 높이 동작은 Q1=A(메뉴가 보이도록 경고 문장만 남김)의 범위 안으로 판단했다.
- builder check: 생략. 새 제품 결정이 없고, 2부의 방식은 승인된 초안과 사용자 결정으로 정해졌다.
- 승인: 사용자가 위임한 Orchestrator 승인(2026-12-20). 위임 문장: "이번만 spec, plan 나 대신 승인하고 진행해." 이 문서 v1의 SHA-256은 저장 뒤 handoff 기록에 남긴다.
