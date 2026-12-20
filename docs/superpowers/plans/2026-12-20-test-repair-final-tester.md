# 테스트 실패 수리, MCP 확인 화면, 최종 Tester 전용 UI 스킬 구현 계획

> **실행 방식:** ARC Orchestrator가 작업마다 fresh Implementer → 필요한 fresh Tester → 인수 → 커밋 순서로 진행합니다. 체크박스는 진행 표시일 뿐 커밋 단위가 아닙니다. 작업 하나가 구현 커밋 하나입니다. Reviewer는 작업마다 두지 않고, 모든 작업이 인수되고 최종 Tester가 끝난 뒤 한 번만 둡니다.

**Goal:** Node 테스트 실패 19건(F1–F6)을 고칩니다. MCP 켜기·끄기 확인 화면이 12줄 터미널에서도 메뉴를 보이게 합니다(F7). UI 스킬과 화면 검사는 `mode: final` Tester 중 `finalScope`가 `initial`이나 `recheck`인 Tester만 받게 합니다.

**Architecture:** 1부(T1–T5)는 먼저 테스트만 고치고(T1–T4), 그다음 제품 변경을 합니다. 제품 변경은 `menu`의 opt-in `infoFallback` 하나와 `mcpConfirmRows`의 `compactRows`입니다(T5). 2부는 runtime 판정 `testerWithoutUi`를 `ui-evidence.mts` 한 곳에 둡니다. `arc_prepare_dispatch`와 `arc_ui_skills`는 같은 `mode`·`finalScope` 검증 함수를 함께 씁니다(T6). 그다음 지침과 문서 문장을 바꿉니다(T7). 생성 파일(`lib/runtime`, `lib/mcp`, `shared/skill/runtime`, `MANIFEST.sha256`)은 각 작업 끝에 다시 만듭니다.

**Tech Stack:** Node.js 22+(`/Users/yunho/.nvm/versions/node/v22.18.0/bin/node`), ESM(`.mjs`), TypeScript(`src/**/*.mts` → `scripts/build-mcp.mjs`), `node:test`, `expect`(PTY)

**Spec:** `docs/superpowers/specs/2026-12-20-test-repair-final-tester-design.md` v1, SHA-256 `6fc2cea60c78abc9b5e292a54de5709952fa403e8f6a07e612bb1eca2441cfa0`. 2026-12-20에 사용자 위임으로 Orchestrator가 승인했습니다. 아래 "설계 §N"은 이 문서를 가리킵니다.

- 난이도: Architectural
- 대상: worktree `/Users/yunho/Desktop/project/arc/.claude/worktrees/ui-skills`, branch `feat/ui-skills`, 기준 HEAD `7db00722`
- 저장 경로: `docs/superpowers/plans/2026-12-20-test-repair-final-tester.md`

## 전역 제약

- 범위 밖: `tests/node/native-readdir.test.mjs`의 2건(Xcode 링커), 설치된 ARC(`~/.claude`, `~/.codex`, `~/.arc`), lease version 6, 확인 화면의 새 문구(설계 §1.3).
- F1–F6은 테스트만 고칩니다. 제품 코드는 F7(T5)과 2부(T6, T7)만 바꿉니다(설계 J-P1).
- `lib/tui/*.mjs`, `lib/runtime/**`, `lib/mcp/**`, `shared/skill/**`, `lib/prompts/agent-fragments.json`은 `MANIFEST.sha256`가 보호합니다. 이 파일을 고친 작업은 끝에 MANIFEST를 갱신하고 CHECK-M을 통과해야 합니다. `tests/**`, `README.md`, `docs/**`는 manifest 대상이 아닙니다.
- `lib/runtime/**`와 `lib/mcp/**`는 `src/**`의 생성 결과입니다. 직접 고치지 않고 BUILD로 만듭니다.
- 동작을 바꿀 때는 실패하는 테스트를 먼저 씁니다. 테스트만 고치는 작업(T1–T4)에서는 현재 실패가 RED입니다.
- Implementer와 Tester는 Git 상태를 바꾸지 않고 네트워크를 쓰지 않습니다. 커밋은 Orchestrator가 합니다.
- 작업은 병렬로 진행하지 않습니다. 순서는 1부(T1→T5), 그다음 T6→T7입니다(설계 §9, J-O1).
- 이미 저장된 version 5 lease의 저장 검증에는 새 규칙을 넣지 않습니다. 새 규칙은 준비할 때만 적용합니다(설계 §3.7).

### 공통 명령 (worktree 루트에서 실행)

| 이름 | 명령 | 통과 조건 |
|---|---|---|
| NODE(files) | `ARC_MCP_SYSTEM=off node --test <files>` | `fail 0` |
| BUILD | `node scripts/build.mjs` | `mcp build: generated`와 `Runtime payload generated (N files)` |
| CHECK-B | `node scripts/build.mjs --check` | `mcp build: verified`와 `Runtime payload verified (N files)` |
| CHECK-MCP | `node scripts/build-mcp.mjs --check` | `mcp build: verified` |
| MANIFEST | `node scripts/update-manifest.mjs` | `Updated manifest (N files)` |
| CHECK-M | `npm run check:manifest` | `Protected payload manifest verified` |
| CHECK-RP | `npm run check:role-policy` | `Role policy verified (N targets)` |
| PARITY | `node scripts/check-installer-parity.mjs` | 종료 코드 0 |

- O10 해결: `scripts/build.mjs`는 `build-mcp.mjs`를 먼저 실행합니다. 이 스크립트가 `src/mcp` → `lib/mcp`, `src/runtime` → `lib/runtime`(`:91`, `:107`, `:113`)를 만듭니다. 이어서 `update-runtime-assets.mjs`가 `lib/runtime/*.mjs`와 `lib/policy/role-policy.json`을 `shared/skill/runtime/`로 복사합니다(`:16-22`). 같은 인자를 넘기므로 `--check`도 두 단계 모두에 적용됩니다. `MANIFEST.sha256`는 이 순서 뒤에 MANIFEST로 만듭니다.
- `tests/node/tui-app-pty.test.mjs`는 `expect`가 없으면 건너뜁니다(`:8`). Tester는 skip 수를 보고합니다. skip은 통과로 치지 않고 Orchestrator가 판단합니다.

## 검토에서 먼저 볼 입력 (Review Focus)

괄호 안은 테스트를 둘 작업입니다.

1. 경계 높이: 확인 화면에서 `I + A = available`이면 전체 안내가 나와야 하고, `available − 1`이면 대체 안내가 나와야 합니다. 1줄 차이로 판정이 뒤집히면 안 됩니다. (T5)
2. 대체 안내로도 넘치는 아주 낮거나 좁은 화면(예: 40×9)에서는 기존 스크롤(capacity 1과 위치 표시)을 따라야 하고, 예외나 빈 메뉴가 나오면 안 됩니다. (T5)
3. `mode: final`인데 `finalScope`가 없거나 틀린 Tester가 `["web"]`을 넘기는 경우입니다. `finalScope` 행만 나와야 하고 화면 추가 행은 나오면 안 됩니다. `mode` 자체가 없을 때도 같습니다. (T6)
4. D3의 합집합입니다. 같은 workflow의 Implementer lease들이 `["terminal"]`, `["web","terminal"]`, `["none"]`이면 `detail`은 `web, terminal`이어야 합니다(중복 없음, 순서 고정). 다른 저장소 lease는 빠져야 합니다. (T6)
5. F3의 `recordedAt`이 `Date.parse`로 읽히지 않는 문자열이거나 키가 없으면 `treeHash`가 실패해야 합니다. 이 값이 무엇이든 해시가 같아지면 안 됩니다. (T2)

## 파일 구조

| 파일 | 책임 | 작업 |
|---|---|---|
| `tests/node/mcp-build.test.mjs`, `tests/node/mcp-vendor.test.mjs` | 고정 버전을 `package.json`에서 읽음 | T1 |
| `tests/node/mcp-management.test.mjs` | 도구 수 17, `treeHash`의 `recordedAt` | T2 |
| `tests/node/fixtures/instruction-contracts.json` | `:188`, `:200` 해시 | T3 |
| `tests/node/npm-upgrade-consumer.test.mjs` | `:31` 허용 경로, 선택 의존성 미설치 확인 | T3 |
| `tests/node/tui-app-pty.test.mjs` | `drive`의 기본 `NO_COLOR`, 원본 출력 선택 반환 | T4 |
| `lib/tui/interface.mjs` | `menu`의 `infoFallback` | T5 |
| `lib/tui/mcp.mjs` | `mcpConfirmRows`의 `compactRows` | T5 |
| `lib/tui/status.mjs` | `:430-433`에서 `infoFallback` 전달 | T5 |
| `tests/node/tui-mcp.test.mjs` | `compactRows`, `infoFallback` 단위 테스트, R6 화면 | T5 |
| `src/runtime/ui-evidence.mts` | `testerWithoutUi`, `uiSurfaceProblems` 추가 행 | T6 |
| `src/runtime/role-routing.mts` | 공용 `mode`·`finalScope` 검증, `uiSkillsRequest` 키, J27, D3 | T6 |
| `src/mcp/tools.mts` | `:113`, `:212` 설명, `:227-234` schema | T6 |
| `lib/runtime/**`, `lib/mcp/**`, `shared/skill/runtime/**` | 생성 결과 | T6 |
| `tests/node/fixtures/runtime-exports.json` | `ui-evidence.mjs` export 목록 | T6 |
| T6 테스트 6개(아래) | 2부 계약 | T6 |
| `shared/skill/references/coordination-common.md`, `verification-common.md` | 설계 §3.8 지침 문장 | T7 |
| `lib/prompts/agent-fragments.json` | `tester.verification-steps` (e) | T7 |
| `README.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 사용자 문서 한 문장 | T7 |
| `tests/node/fixtures/rule-pins.json`, `tests/node/agent-fragments.test.mjs` | 지침 문장 고정 | T7 |
| `MANIFEST.sha256` | 보호 파일 해시 | T5, T6, T7 |

### 바뀌는 동작을 고정한 소비자 (설계 §5와 검색으로 확인)

| 파일 | 고정한 내용 | 처리 작업 |
|---|---|---|
| `tests/node/mcp-build.test.mjs:28`, `tests/node/mcp-vendor.test.mjs:22`, `:40` | 옛 `@types/node`, `fastmcp`, `esbuild` 버전 | T1 |
| `tests/node/mcp-management.test.mjs:247`, `:326-340`, `:423`, `:637`, `:695` | 도구 수 16, 시각을 포함한 트리 해시 | T2 |
| `tests/node/fixtures/instruction-contracts.json:188`, `:200` | `git-evidence.mjs` 옛 해시 | T3 |
| `tests/node/npm-upgrade-consumer.test.mjs:31` | 허용 경로 | T3 |
| `tests/node/tui-app-pty.test.mjs:14`, `:22`, `:43-46` | 호스트 환경 상속, 색 경로 | T4 |
| `tests/node/tui-mcp.test.mjs:60-68`(`deepEqual` 전체 객체), `:71-81` | `mcpConfirmRows` 반환 형태 | T5 |
| `mcpConfirmRows`의 다른 사용처 | `lib/tui/status.mjs:429` 하나뿐입니다(검색). 구조 분해를 쓰므로 키가 늘어도 안전합니다 | T5 |
| `tests/node/tui-status.test.mjs:846` | 평소 크기 확인 화면 | 변경 없음(설계 §5.1) |
| `tests/node/ui-evidence.test.mjs:58-74` | `uiSurfaceProblems` 행 | T6 |
| `tests/node/role-routing-dispatch.test.mjs:2928`, `:2940`, `:2985`, `:2994` | `mode` 없는 UI Tester 요청 | T6 |
| `tests/node/role-bridge-run.test.mjs:2261` | UI Tester 요청 | T6 |
| `tests/node/ui-skills.test.mjs:168` | `standaloneInput` 키 | T6 |
| `tests/node/mcp-server-process.test.mjs:181` | standalone 입력 | T6 |
| `tests/node/mcp-tools.test.mjs:522`, `:1213`, `:1249-1258`, `:1269` | 설명과 schema | T6 |
| `tests/node/fixtures/runtime-exports.json:586` 부근 | `ui-evidence.mjs` export | T6 |
| `tests/node/fixtures/rule-pins.json:15541`(RP-1069), `:15571`(RP-1071) | 바뀌는 coordination 문장 | T7 |
| `tests/node/agent-fragments.test.mjs:215-232` | Tester 조각 | T7 |
| 변경 없음: `tests/node/native-host-service.test.mjs:63`, `:508`, `tests/installer-parity.json`, RP-1076, RP-1077, RP-1081 | 옛 문장이 남거나, 이미 §3.7을 확인하거나, 이 문서를 참조하지 않습니다 | — |

---

### Task T1: MCP 빌드 테스트의 고정 버전 (F1)

**목표:** `mcp-build`와 `mcp-vendor` fixture가 저장소 `package.json`의 `devDependencies`에서 버전을 읽게 합니다. (R1-C1, R1-C2)

**선행:** 없음.

**Files:**
- Test (modify): `tests/node/mcp-build.test.mjs`(`fixture`, `:28`), `tests/node/mcp-vendor.test.mjs`(`vendorRoot`, `:22`, `:40`)
- 변경 없음: `scripts/build-mcp.mjs`, `scripts/vendor-fastmcp.mjs`, `package.json`, `package-lock.json`. 가짜 `fastmcp` 테스트 `:84`, `:97`, `:100`, `:104`의 `'4.30.26'`, 정확한 버전이 아닌 경우의 테스트 `:49-53`

- [ ] **1단계: RED 기록.** `NODE(tests/node/mcp-build.test.mjs tests/node/mcp-vendor.test.mjs)`를 실행해 버전 불일치로 실패하는 테스트 이름을 기록합니다.
- [ ] **2단계: 구현.** 각 파일 위쪽에서 `const devDependencies = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).devDependencies;`를 한 번 읽습니다.
  - `mcp-build` `fixture`의 기본 `typescript`와 `'@types/node'`는 `devDependencies.typescript`, `devDependencies['@types/node']`입니다.
  - `mcp-vendor` `vendorRoot`의 기본 `fastmcp`, `esbuild`는 `devDependencies.fastmcp`, `devDependencies.esbuild`입니다.
  - 호출하는 쪽이 넘긴 값은 지금처럼 우선합니다.
- [ ] **3단계: 통과 확인.** 필수 검사를 실행합니다.
- [ ] **4단계: 커밋 (Orchestrator).** 예: `test(mcp): 빌드 테스트가 설치된 devDependency 버전을 쓰도록 수정`

**완료 기준:** R1-C1, R1-C2. 리터럴 `22.20.8`과 기본값 `4.30.26`이 fixture 기본값에 남지 않습니다. 가짜 패키지 테스트의 `4.30.26`은 남습니다.

**필수 검사:** `ARC_MCP_SYSTEM=off node --test tests/node/mcp-build.test.mjs tests/node/mcp-vendor.test.mjs`

**관련 테스트와 이유:** 두 파일이 바뀐 fixture를 직접 씁니다.

**Tester:** 필수입니다(fresh, `mode: task`, `uiSurfaces: ["none"]`).

**보류 조건:** 1단계에서 버전 외의 원인으로 실패하면 멈추고 Orchestrator에 보고합니다.

---

### Task T2: MCP 도구 수와 설치 비교의 `recordedAt` (F2, F3)

**목표:** 도구 수 기대값을 17로 바꿉니다. `treeHash`가 `.arc/agent-browser.json`의 `recordedAt`만 형식을 확인한 뒤 고정값으로 바꿔 비교하게 합니다. (R2-C1, R2-C2)

**선행:** 없음(1부 순서상 T1 뒤).

**Files:** Test (modify) `tests/node/mcp-management.test.mjs`(`:247`, `treeHash` `:326-340`). 변경 없음: `lib/installer/agent-browser.mjs`, `lib/installer/install.mjs`

**Interfaces:** `treeHash(root)`의 시그니처는 그대로입니다. 상대 경로가 `.arc/agent-browser.json`일 때만 내용을 `JSON.stringify({...parsed, recordedAt: '<RECORDED_AT>'})`로 바꿔 해시합니다. `typeof parsed.recordedAt !== 'string' || !Number.isFinite(Date.parse(parsed.recordedAt))`이면 `assert.fail`로 실패합니다.

- [ ] **1단계: RED 기록.** `NODE(tests/node/mcp-management.test.mjs)`를 실행해 `:247`(16≠17)과 `:423`, `:637`, `:695`의 실패를 기록합니다.
- [ ] **2단계: 새 테스트 작성.** `treeHash rejects an agent-browser record without a valid recordedAt`: 임시 디렉터리에 `.arc/agent-browser.json`을 둡니다. `recordedAt`을 `'not-a-date'`로 둔 경우와 키가 없는 경우에 `treeHash`가 throw해야 합니다. 올바른 두 시각(`2026-12-20T00:00:00.000Z`, `2026-12-21T00:00:00.000Z`)이면 해시가 같고, 다른 키 값이 다르면 해시가 달라야 합니다.
- [ ] **3단계: 구현.** `:247`은 `assert.equal(TOOLS.length, 17)`과 `assert.ok(TOOLS.some(tool => tool.name === 'arc_ui_skills'))`로 바꿉니다. `treeHash`는 위 Interfaces대로 바꿉니다.
- [ ] **4단계: 통과 확인 → 커밋 (Orchestrator).** 예: `test(mcp): 도구 수와 설치 비교의 기록 시각 처리 수정`

**완료 기준:** R2-C1, R2-C2

**필수 검사:** `ARC_MCP_SYSTEM=off node --test tests/node/mcp-management.test.mjs`

**관련 테스트와 이유:** 바뀐 단언과 `treeHash`가 모두 이 파일에 있습니다.

**Tester:** 필수입니다(`mode: task`, `["none"]`).

---

### Task T3: 보호 해시와 가짜 npm 저장소의 허용 경로 (F4, F5)

**목표:** `git-evidence.mjs` 두 항목의 해시를 다시 고정합니다. 선택 의존성 요청을 정확한 이름으로만 허용합니다. (R3-C1, R4-C1)

**선행:** 없음(1부 순서상 T2 뒤). O1은 해결되었습니다(설계 §10).

**Files:**
- Test (modify): `tests/node/fixtures/instruction-contracts.json`(`:188`, `:200`만), `tests/node/npm-upgrade-consumer.test.mjs`(`:31`과 설치 확인)
- 변경 없음: `tests/node/fixtures/npm-sandbox.mjs`, `lib/runtime/git-evidence.mjs`, `shared/skill/runtime/git-evidence.mjs`, `src/runtime/git-evidence.mts`

- [ ] **1단계: RED 기록.** `NODE(tests/node/instruction-layout.test.mjs tests/node/npm-upgrade-consumer.test.mjs)`를 실행해 `:107-109`의 해시 불일치와 `GET /agent-browser` 거부를 기록합니다.
- [ ] **2단계: 해시 교체.** `:188`과 `:200`의 값만 `2ec254407e7f8e4d58c7a28fa3a43a3db96e320ba543f3878c8920847eba6281`로 바꿉니다. 다른 줄은 건드리지 않습니다.
- [ ] **3단계: 허용 경로 구현.** 테스트 파일에서 저장소 `package.json`의 `Object.keys(optionalDependencies ?? {})`를 읽습니다. `:31` 판정은 `const pathname = decodeURIComponent(url.split('?')[0])`를 기준으로 합니다. 허용 조건은 기존 두 접두어이거나 `optional.some(name => pathname === '/' + name)`입니다.
- [ ] **4단계: 미설치 확인 추가.** 같은 테스트의 설치 확인 뒤에 각 `name`에 대해 다음 두 경로가 모두 없어야 합니다(`assert.equal(existsSync(...), false)`).
  - `join(s.prefix, 'lib/node_modules/@yunhozz/arc/node_modules', name)`
  - `join(s.prefix, 'lib/node_modules', name)`
- [ ] **5단계: 통과 확인 → 커밋 (Orchestrator).** 예: `test: 보호 해시와 가짜 npm 저장소의 선택 의존성 요청 수정`

**완료 기준:** R3-C1(`git diff -U0 tests/node/fixtures/instruction-contracts.json`에 바뀐 줄 2개만), R4-C1

**필수 검사:** `ARC_MCP_SYSTEM=off node --test tests/node/instruction-layout.test.mjs tests/node/npm-upgrade-consumer.test.mjs`와 위 `git diff -U0` 읽기 확인

**관련 테스트와 이유:** `instruction-layout`이 보호 해시를 읽습니다. `npm-upgrade-consumer`가 허용 경로를 판정합니다. `npm-lifecycle.test.mjs`는 `npm-sandbox.mjs`를 함께 쓰지만 그 파일은 바뀌지 않으므로 넣지 않습니다.

**Tester:** 필수입니다(`mode: task`, `["none"]`).

---

### Task T4: PTY 테스트의 색 환경 (F6)

**목표:** `drive`의 기본 환경을 `NO_COLOR=1`로 둡니다. `:43-46`은 색 경로를 유지하고 원본 출력에서 SGR을 확인합니다. (R5-C1, R5-C2)

**선행:** 없음(1부 순서상 T3 뒤).

**Files:** Test (modify) `tests/node/tui-app-pty.test.mjs`(`drive` `:14`, `:22`, `:23`, 테스트 `:43-46`). 변경 없음: `lib/tui/terminal.mjs`, `:148`의 `TERM: 'dumb'`

**Interfaces:**
- `drive(t, steps, {..., withRaw = false})`: `withRaw`가 거짓이면 지금처럼 SGR을 지운 문자열을 돌려줍니다. 참이면 `{output, raw}`를 돌려줍니다. `raw`는 `withoutSgr`(`:9`)를 적용하기 전의 출력입니다.
- `spawn`의 `env`는 `{NO_COLOR: '1', ...env, HOME: home, CODEX_HOME: ..., CLAUDE_CONFIG_DIR: ..., ARC_MCP_SYSTEM: 'off'}` 순서입니다. 호출하는 쪽이 `NO_COLOR: undefined`를 넘기면 그 키는 전달되지 않습니다.

- [ ] **1단계: RED 기록 (O2).** `TERM=xterm-256color COLORTERM=truecolor ARC_MCP_SYSTEM=off node --test tests/node/tui-app-pty.test.mjs`를 실행합니다. 실패한 두 테스트의 정확한 이름을 이 계획의 "확정된 결정"에 기록합니다.
- [ ] **2단계: 테스트 수정.** `:43-46`은 `withRaw: true`로 호출합니다. 기존 단언은 `output`에 그대로 둡니다. `assert.match(raw, /\x1b\[(?!0?m)[0-9;]+m/)`를 추가해 초기화가 아닌 SGR이 하나 이상 있는지 확인합니다. 이 단언은 지금 `drive`가 원본을 돌려주지 않으므로 실패해야 합니다.
- [ ] **3단계: 구현.** 위 Interfaces대로 `drive`를 바꿉니다.
- [ ] **4단계: 통과 확인.** 필수 검사를 두 환경에서 실행합니다.
- [ ] **5단계: 커밋 (Orchestrator).** 예: `test(tui): PTY 테스트가 호스트 색 설정에 흔들리지 않도록 수정`

**완료 기준:** R5-C1, R5-C2

**필수 검사:**
- `TERM=xterm-256color COLORTERM=truecolor ARC_MCP_SYSTEM=off node --test tests/node/tui-app-pty.test.mjs`
- `ARC_MCP_SYSTEM=off node --test tests/node/tui-app-pty.test.mjs`(호스트 환경 그대로)
- 두 실행 모두 `fail 0`이어야 하고 skip 수를 보고합니다.

**관련 테스트와 이유:** `drive`를 쓰는 모든 테스트가 이 파일 안에 있습니다.

**Tester:** 필수입니다(`mode: task`, `["none"]`). `expect`가 없어 skip되면 R5 기준은 `unverified`로 남기고 Orchestrator가 판단합니다.

---

### Task T5: 낮은 터미널의 MCP 확인 화면 (F7)

**목표:** 전체 안내와 메뉴가 들어가지 않으면, 그 frame에서만 확인 화면이 마지막 문장 하나로 바뀌게 합니다. (R6-C1–R6-C4)

**선행:** T1–T4 인수(1부 순서). 파일은 겹치지 않습니다.

**UI 작업:** Implementer는 `uiSurfaces: ["terminal"]`로 배정합니다. Implementer는 `shared/skill/references/ui-ux-pro-max/references/quick-reference.md`의 터미널 규칙을 읽습니다. 규칙이 승인된 설계 §2.7과 다르면 설계를 따릅니다. 작업 Tester는 `["none"]`이고, 아래 자동 테스트만 확인합니다. 실제 화면 확인은 최종 Tester가 맡습니다(설계 §3.1).

**Files:**
- Modify: `lib/tui/interface.mjs`(`menu` `:37`, `:45-70`), `lib/tui/mcp.mjs`(`mcpConfirmRows` `:58-71`), `lib/tui/status.mjs`(`:429-433`), `MANIFEST.sha256`
- Test (modify): `tests/node/tui-mcp.test.mjs`(`:60-68`, `:71-81`, 새 테스트)
- 변경 없음: `tests/node/tui-status.test.mjs`, `lib/tui/terminal.mjs`, `lib/tui/render.mjs`

**Interfaces:**
- Produces: `menu(title, rows, {..., infoFallback?: {info: string[], infoTones?: (string|undefined)[]}})`
  - 적용 조건: `infoAfterRows`가 거짓이고 `renderBody`가 없을 때만 씁니다.
  - 판정: frame마다 기존 방식으로 전체 `info`의 `information`(줄바꿈 결과, `:57`의 끝 빈 줄 포함)을 만들어 `I = information.length`, `A = actions.length`(Back 포함), `available`(`:60`)을 얻습니다. `I + A > available`이면 `infoFallback.info`/`infoTones`로 `information`, `tones`, `spans`를 다시 만듭니다.
  - 그 뒤의 처리(gap, capacity, offset)는 그대로입니다.
- Produces: `mcpConfirmRows(kind, {targets, registry})` → `{title, rows, compactRows, action}`
  - `compactRows`는 `[rows.at(-1)]`입니다.
  - off는 `'ARC workflows stop while MCP is off. Turn it on again in Status to resume.'`, on은 `sandboxWarning`(`mcp.mjs:6`)입니다.
- `status.mjs`는 `mcpConfirmRows`에서 `compactRows`도 꺼내 `infoFallback: {info: compactRows, infoTones: compactRows.map(row => row === sandboxWarning ? 'warn' : undefined)}`를 넘깁니다.

- [ ] **1단계: 실패하는 테스트 작성 (`tests/node/tui-mcp.test.mjs`).**
  - `:60` `deepEqual`에 `compactRows: ['ARC workflows stop while MCP is off. Turn it on again in Status to resume.']`를 넣습니다. `:71-81`에 `assert.deepEqual(confirmation.compactRows, ['MCP calls run outside the host CLI sandbox with your user permissions.'])`를 추가합니다.
  - `infoFallback` 단위 테스트(이 파일의 `createTuiInterface` import를 씁니다. 렌더는 `fixture`의 session 방식을 따릅니다):
    - `infoFallback is used only when the full information and every row do not fit`: 안내 4행(+빈 줄 = I 5), 행 1개 + `backRow`(A 2)입니다. `available`이 7인 높이(`rows = 7 + 2 + 4 = 13`, 제목 규칙선 사용)에서는 전체 안내가 나옵니다. `rows = 12`(available 6)에서는 대체 안내가 나오고 두 행이 모두 보입니다.
    - `infoFallback is re-evaluated when the viewport changes`: 첫 frame은 높이 24, 이벤트 사이 함수로 viewport를 12로 바꾼 뒤의 frame은 대체 안내, 다시 24로 바꾸면 전체 안내입니다.
    - `infoFallback is ignored with infoAfterRows or renderBody`: 같은 입력에서 `infoFallback`이 있을 때와 없을 때 `screen`이 `deepEqual`입니다.
    - `infoFallback that still overflows scrolls with capacity 1 and the position marker`: 40×9에서 대체 안내가 넘치면 선택 행 하나와 위치 표시가 보이고 예외가 없습니다.
  - 확인 화면 테스트(`fixture`와 `runStatusScreen`을 씁니다. 확인 화면을 여는 이벤트 순서는 `:227`(on)과 `:363`(off)를 따릅니다. 확인 화면 직전에 `() => f.setViewport({columns, rows})` 함수 이벤트를 넣습니다. 취소와 종료는 `:275`의 순서를 따릅니다):
    - `the Turn off confirmation keeps the action and Back visible at 60x12 and 80x12`: 두 크기에서 `Turn off MCP` 화면의 줄에 `Turn off` 행과 `> Back`이 있습니다. 안내는 마지막 문장 하나뿐입니다(`Stop the local MCP server`와 `~/.claude.json`이 없음). 60×12에서는 문장이 2줄, 80×12에서는 1줄입니다.
    - `the Turn on confirmation keeps the action and Back visible at 60x12 and 80x12 with the warning tone`: 같은 확인에 더해, 경고 문장 줄의 `styles`에 role `warn` run이 있습니다(`:236` 방식).
    - `the confirmation at 80x24 draws the same information and styles as before`: off와 on 모두 확인합니다. 80×24에서 `ui.menu`를 `infoFallback`과 함께 그린 `screen`과 없이 그린 `screen`이 `deepEqual`입니다. 전체 안내 4행이 모두 보이고 on의 경고는 `warn`입니다.
- [ ] **2단계: 실패 확인.** `NODE(tests/node/tui-mcp.test.mjs)`를 실행하면 새 테스트와 `:60`이 FAIL해야 합니다.
- [ ] **3단계: 구현.** Interfaces대로 바꿉니다. 안내 줄 만들기(`:48-57`)는 `info`와 `infoTones`를 인자로 받는 내부 함수로 빼서 두 번 쓸 수 있게 합니다. `infoSpans`는 전체 안내에만 적용하고, 대체 안내에는 tone 기반 span만 씁니다.
- [ ] **4단계: 통과 확인.** 필수 검사의 NODE를 실행합니다.
- [ ] **5단계: MANIFEST → CHECK-M**
- [ ] **6단계: 커밋 (Orchestrator).** 예: `fix(tui): 낮은 터미널의 MCP 확인 화면에서 메뉴가 사라지던 문제 수정`

**완료 기준:** R6-C1, R6-C2, R6-C3, R6-C4

**필수 검사:** `ARC_MCP_SYSTEM=off node --test tests/node/tui-mcp.test.mjs tests/node/tui-status.test.mjs tests/node/tui-app.test.mjs tests/node/tui-terminal.test.mjs tests/node/tui-render.test.mjs`, `npm run check:manifest`

**관련 테스트와 이유:**
- `tui-mcp`: 새 동작
- `tui-status`: 같은 확인 화면의 평소 크기(`:846`)
- `tui-app`, `tui-terminal`: `menu`를 쓰는 다른 화면(R6-C3)
- `tui-render`: 렌더러 출력

**Tester:** 필수입니다(`mode: task`, `["none"]`). 화면 기준은 자동 테스트 결과로만 판정합니다. 실제 터미널 화면은 최종 Tester로 넘깁니다.

**보류 조건:** 4단계에서 `infoFallback`이 없는 기존 테스트가 하나라도 바뀌면 멈추고 보고합니다(R6-C3).

---

### Task T6: 2부 runtime 계약, J27, D3

**목표:** 화면을 맡지 않는 Tester는 `["none"]`만 쓰게 합니다. `arc_ui_skills`가 `mode`·`finalScope`를 받게 합니다. J27과 D3 경고를 넣습니다. (C-F1–C-F8, R7-C1–R7-C3, C-S1의 빌드 부분)

**선행:** T1–T5 인수(설계 J-O1: 1부의 실패와 새 실패를 구분하기 위해서입니다).

**Files:**
- Modify: `src/runtime/ui-evidence.mts`(`:53-65`, 새 export), `src/runtime/role-routing.mts`(`:260-272`, `:688-760`, `:803-844`), `src/mcp/tools.mts`(`:113`, `:212`, `:227-234`)
- Generate (BUILD): `lib/runtime/ui-evidence.mjs`, `lib/runtime/role-routing.mjs`, `lib/mcp/**`, `shared/skill/runtime/ui-evidence.mjs`, `shared/skill/runtime/role-routing.mjs`. BUILD가 바꾸는 다른 파일이 있으면 그대로 두고 보고합니다.
- Modify: `tests/node/fixtures/runtime-exports.json`(`ui-evidence.mjs` 목록), `MANIFEST.sha256`
- Test (modify): `tests/node/ui-evidence.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/ui-skills.test.mjs`, `tests/node/mcp-server-process.test.mjs`, `tests/node/mcp-tools.test.mjs`
- 변경 없음: `src/runtime/ui-skills.mts`, `src/runtime/command.mts`, `role-bridge.mts`, `role-supervisor.mts`, `role-dispatch-store.mts`, `role-dispatch-policy.mts`, lease 저장 검증

**Interfaces:**
- Produces (`ui-evidence.mts`): `export function testerWithoutUi(role: unknown, input: object): boolean`
  - `role === 'arc_tester'`이면서 `mode`가 `task`/`baseline`이거나, `mode === 'final' && finalScope === 'shard'`일 때만 참입니다.
  - 읽기에서 예외가 나면 거짓입니다.
- Changes: `uiSurfaceProblems(role, input)`
  - 정규화에 성공했고 `testerWithoutUi(role, input)`이 참이며 첫 값이 `'none'`이 아니면 `[{field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] unless mode is final with finalScope initial or recheck'}]`를 돌려줍니다.
  - 형식 오류 행(`:64`), `missing`, `not_allowed` 행은 그대로이며 먼저 적용됩니다.
- Internal (`role-routing.mts`, export하지 않음): `function testerModeProblems(role: unknown, input: Dict): InvalidField[]`
  - `:260-272`의 판정과 문구를 그대로 옮깁니다. `arc_prepare_dispatch`(`:260` 자리)와 `uiSkillsRequest`가 함께 씁니다.
- `uiSkillsRequest`:
  - `optional`에 `'mode'`, `'finalScope'`를 더합니다. `role` 검사 뒤에 `fields.push(...testerModeProblems(role, input))`를 실행합니다.
  - `uiSkillsResult`의 `allowedPaths`는 `testerWithoutUi(role, input) ? [] : paths ?? []`입니다.
- `arc_prepare_dispatch` `:759`:
  - `allowedPaths: testerWithoutUi(role, assignment) ? [] : assignment.allowedPaths ?? []`입니다(J27). lease의 `allowedPaths`는 그대로입니다.
  - 그 바로 뒤, 같은 `withRoutingLock` 콜백 안에서 D3를 적용합니다. 조건은 `role === 'arc_tester' && assignment.mode === 'final' && assignment.finalScope === 'initial' && surfaces[0] === 'none'`입니다.
  - 이때 `workflowLeases`(`:688`) 중 `role === 'arc_implementer'`인 lease의 `uiSurfacesOf(lease)` 합집합을 구합니다. 비어 있지 않으면 `uiSkills.warnings.push({code: 'final_tester_surface_none_after_ui_work', detail})`를 실행합니다.
  - `detail`은 `['web','app','terminal'].filter(s => union.has(s)).join(', ')`입니다.
- `tools.mts`:
  - `:113` 설명: `Prepare UI skill materials for an Implementer or final-mode Tester, or check the returned UI evidence. Read-only.`
  - `:212`: `Required for arc_implementer and arc_tester only. Use ["none"] for work without UI. arc_tester accepts other values only with mode final and finalScope initial or recheck.`
  - `:227-234`의 `arc_ui_skills` schema에 선택 키 `mode: {enum: ['task','final','baseline']}`, `finalScope: {enum: ['initial','shard','recheck']}`를 더합니다(required에는 넣지 않음).

- [ ] **1단계: 실패하는 테스트 작성.**
  - `ui-evidence.test.mjs`(`:58-74` 주변):
    - `testerWithoutUi is true only for task, baseline and final shard testers`: 참은 `task`, `baseline`, `final/shard`입니다. 거짓은 `final/initial`, `final/recheck`, `mode` 없음, `mode: 'x'`, `final`에 `finalScope` 없음, `arc_implementer`, 읽을 수 없는 입력입니다.
    - `uiSurfaceProblems denies UI surfaces for testers that do not inspect screens`: 위 세 경우 × `["web"]`, `["app"]`, `["terminal"]`이면 위 `expected` 행 하나가 나옵니다. `["none"]`이면 `[]`입니다.
    - `uiSurfaceProblems keeps the format row first`: task Tester가 `["web","web"]`을 넘기면 형식 행만 나옵니다.
    - `uiSurfaceProblems adds no extra row when mode or finalScope is missing or invalid`: `mode` 없음, `final`에 `finalScope` 없음 + `["web"]`이면 `[]`입니다. 그 키의 행은 라우팅이 냅니다.
  - `role-routing-dispatch.test.mjs`:
    - 수정: `:2928`, `:2940`, `:2985`, `:2994`의 Tester 요청에 `mode: 'final', finalScope: 'initial'`을 넣습니다.
    - `task, baseline and final shard testers with UI surfaces are denied without a lease` (C-F1): `decision: 'deny'`, reason `invalid_request`, 위 `invalidFields` 행이 나오고 lease 수는 변하지 않습니다.
    - `a task tester with none gets no UI text and a none lease` (C-F2): `uiSkills.delivery === 'none'`, `briefText === null`, `materials` `[]`, lease `ui`는 `{surfaces: ['none'], evidence: null}`입니다.
    - `a native task tester with none completes without uiEvidence` (C-F3)
    - `final initial and recheck testers with UI surfaces receive materials and need evidence` (C-F4): 기록이 없거나 틀리면 완료가 거부됩니다. `["none"]`이면 둘 다 없습니다.
    - `testers without screens get no surface_none_with_ui_paths warning while implementers keep it` (C-F8, J27): `allowedPaths: ['src/app.tsx']`
    - `a final initial tester with none after UI implementers gets one surface warning` (R7-C1): Implementer lease 3개(`["terminal"]`, `["web","terminal"]`, `["none"]`)가 있으면 경고는 하나이고 `detail === 'web, terminal'`입니다.
    - `the surface warning is absent for recheck, none implementers, another workflow, another repository and UI initial testers` (R7-C2)
    - `the surface warning changes no decision, lease or brief text` (R7-C3): 경고가 있는 실행과 없는 실행에서 `decision`, lease(`dispatchId`, 시각 제외), `uiSkills.briefText`가 같습니다.
  - `role-bridge-run.test.mjs`: `:2261`에서 Tester이면 `mode: 'final', finalScope: 'initial'`을 넣습니다. `a bridge task tester with none receives only the original brief and completes without an evidence block`을 추가합니다(C-F3). Implementer 기존 테스트는 그대로 통과해야 합니다(C-F5).
  - `ui-skills.test.mjs`:
    - `:168` `standaloneInput`에 Tester면 `mode: 'final', finalScope: 'initial'`을 넣습니다.
    - `standalone arc_ui_skills validates tester mode and finalScope`: 설계 §3.5 표의 다섯 행을 각각 `field`/`problem`/`expected`로 확인합니다.
    - `standalone task tester with none prepares nothing`: `allow`, `phase: 'prepare'`, `delivery: 'none'`, `briefText: null`, `materials: []`, `warnings: []`입니다.
    - `standalone final initial tester passes prepare and check` (C-F6)
    - `standalone shard tester with UI paths gets no warning and standalone has no surface warning` (C-F8, R7-C2)
  - `mcp-server-process.test.mjs:181`: 두 키를 넣습니다.
  - `mcp-tools.test.mjs`: `:522`에 `mode: 'task'`, `:1213`에 새 `uiSurfaces` 설명, `:1249-1258`·`:1269`에 schema의 `mode`·`finalScope` enum과 `required`에 없음을 반영합니다.
  - `runtime-exports.json`: `ui-evidence.mjs` 목록에 `testerWithoutUi`를 넣습니다(정렬 규칙은 기존 목록을 따릅니다).
- [ ] **2단계: 실패 확인.** 필수 검사의 NODE를 실행하면 새 테스트와 수정한 기대값이 FAIL해야 합니다.
- [ ] **3단계: 구현.** Interfaces대로 `src/**`를 바꿉니다.
- [ ] **4단계: BUILD → CHECK-B.** 생성된 파일 목록을 보고합니다.
- [ ] **5단계: 통과 확인.** 필수 검사의 NODE를 실행합니다.
- [ ] **6단계: MANIFEST → CHECK-M**
- [ ] **7단계: 커밋 (Orchestrator).** 예: `feat(runtime): UI 스킬과 화면 검사를 최종 Tester로 제한`

**완료 기준:** C-F1–C-F8, R7-C1–R7-C3. C-S1 중 CHECK-MCP와 CHECK-M입니다. CHECK-RP와 PARITY는 T7에서 확인합니다.

**필수 검사:**
- `ARC_MCP_SYSTEM=off node --test tests/node/ui-evidence.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/role-bridge-run.test.mjs tests/node/ui-skills.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-tools.test.mjs tests/node/native-host-service.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/runtime-ts-contract.test.mjs`
- `node scripts/build-mcp.mjs --check`
- `node scripts/build.mjs --check`
- `npm run check:manifest`

**관련 테스트와 이유:**
- 앞의 6개 테스트 파일: 바뀐 계약을 고정합니다.
- `native-host-service`, `role-dispatch-store`: version 5 task + `web` lease를 읽고 완료하는 경로(C-F7, §3.7)입니다.
- `runtime-ts-contract`: `src`와 생성 결과의 계약을 확인합니다.

**Tester:** 필수입니다(`mode: task`, `["none"]`). 계약 변경이라 위험이 높으므로 실패하면 Implementer → Tester recheck로 처리합니다.

**보류 조건:** BUILD가 설계 §5.2 밖의 `src` 생성 결과를 바꾸거나 CHECK-B가 실패하면 멈추고 보고합니다.

---

### Task T7: 2부 지침과 문서

**목표:** 설계 §3.8의 문장을 지침, Tester 조각, 사용자 문서에 넣고 `rule-pins`로 고정합니다. (C-F9, C-S1)

**선행:** T6 인수. 문장이 T6의 계약을 설명합니다.

**Files:**
- Modify: `shared/skill/references/coordination-common.md`(`:163` 교체, `:169` 교체, `:211` 첫 문장 뒤 추가), `shared/skill/references/verification-common.md`(`:111` 뒤 추가), `lib/prompts/agent-fragments.json`(`tester.verification-steps` `:93`의 (e), 기존 UI 문장 뒤), `README.md`(`:71` 끝), `docs/harness-operation.md`(`:159` 끝), `docs/harness-operation-ko.md`(`:159` 끝), `MANIFEST.sha256`
- Test (modify): `tests/node/fixtures/rule-pins.json`, `tests/node/agent-fragments.test.mjs`(`:215-232`)
- 변경 없음: `shared/skill/references/handoff-common.md`, `README-ko.md`, `tests/installer-parity.json`, 플랫폼 프로필(설치할 때 조각으로 생성됨)

**O5 해결 (rule-pins 대응, HEAD `7db00722`에서 읽음):**

| RP | 줄 | 문서 | 처리 |
|---|---|---|---|
| RP-1069 | `:15532`, 문장 `:15541` | coordination | `text`를 설계 §3.8의 `:163` 교체 문장으로 바꿉니다 |
| RP-1071 | `:15562`, 문장 `:15571` | coordination | `text`를 `:169` 교체 문장으로 바꿉니다 |
| RP-1082 (새) | 끝에 추가 | coordination | `:211` 추가 문장 `For \`arc_tester\`, pass \`["none"]\` unless …` |
| RP-1083 (새) | 끝에 추가 | verification | `:111` 뒤 추가 문장 전체 |
| RP-1084 (새) | 끝에 추가 | agent:tester | `In task or baseline mode, unless the brief assigns a UI criterion, …` |
| RP-1070, RP-1072–RP-1081 | — | — | 변경 없음. 원래 문장이 남습니다(RP-1076, RP-1077, RP-1081 포함) |

- 바꾸는 항목과 새 항목의 `origin`에는 `docs/superpowers/specs/2026-12-20-test-repair-final-tester-design.md (3.8)`을 넣습니다. 바꾸는 항목은 기존 `origin` 뒤에 덧붙입니다.
- 새 항목의 `category`는 `role-boundary`이고 `platforms`는 네 플랫폼입니다.
- 사용자 문서 세 줄은 pin이 없습니다(설계 O8).

- [ ] **1단계: 실패하는 테스트 작성.** `rule-pins.json`을 위 표대로 바꿉니다. `agent-fragments.test.mjs:215-232`에 네 플랫폼 Tester 프로필이 RP-1084 문장을 포함하는지 확인을 추가합니다.
- [ ] **2단계: 실패 확인.** `NODE(tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs)`를 실행하면 새 문장 때문에 FAIL해야 합니다.
- [ ] **3단계: 구현.** 설계 §3.8 표의 문장을 글자 그대로 넣습니다. 한국어 문서는 표의 한국어 문장을 넣습니다. 관리 구역(`[ARC role policy: contract begin]`)은 건드리지 않습니다.
- [ ] **4단계: 통과 확인.** 필수 검사의 NODE를 실행합니다.
- [ ] **5단계: MANIFEST → CHECK-M, CHECK-RP, PARITY**
- [ ] **6단계: 커밋 (Orchestrator).** 예: `docs: UI 스킬은 최종 Tester만 받는다는 지침 추가`

**완료 기준:** C-F9. C-S1의 `npm run check:manifest`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`입니다. `build-mcp --check`는 T6에서 확인했고 최종 검증에서 다시 실행합니다.

**필수 검사:** `ARC_MCP_SYSTEM=off node --test tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/role-policy.test.mjs`, `npm run check:manifest`, `npm run check:role-policy`, `node scripts/check-installer-parity.mjs`

**관련 테스트와 이유:**
- `rule-pins`, `agent-fragments`: 문장 고정
- `composite-instructions`: 조합된 지침
- `role-policy`: 관리 구역이 그대로인지 확인

**Tester:** 필수입니다(`mode: task`, `["none"]`).

---

## 의존성과 준비 기록

| 작업 | 선행 | 겹치는 파일 | 준비 조건 |
|---|---|---|---|
| T1 | 없음 | 없음 | 기준 HEAD `7db00722`, 작업 트리 깨끗함(설계 spec 파일 제외) |
| T2 | T1 인수 | 없음 | 같음 |
| T3 | T2 인수 | 없음 | O1 해결됨 |
| T4 | T3 인수 | 없음 | macOS와 `expect` 있음(없으면 R5 `unverified`) |
| T5 | T4 인수 | `MANIFEST.sha256` | 없음 |
| T6 | T1–T5 인수 | `MANIFEST.sha256` | T5의 CHECK-M 통과 |
| T7 | T6 인수 | `MANIFEST.sha256` | T6의 계약 문구 확정 |

1부의 순서는 파일 의존성이 아니라 실패 구분을 위한 것입니다. 1부 작업 하나가 보류되어도, Orchestrator는 영향 없는 다른 1부 작업을 진행할 수 있습니다. T6은 1부 전체가 인수된 뒤에만 시작합니다(J-O1).

## 최종 검증

- **최종 Tester (`mode: final`, `finalScope: initial`, 최초):**
  - `uiSurfaces: ["terminal"]`(base..HEAD에서 바뀐 화면은 MCP 확인 화면 하나입니다). 이 Tester는 UI 스킬 brief를 받고 기록 블록을 돌려줍니다.
  - 화면 확인: Turn off와 Turn on 확인 화면을 60×12, 80×12, 80×24에서 봅니다.
  - 확인 방법: 실제 HOME을 쓰지 않습니다. 임시 HOME과 가짜 services로 `lib/tui/app.mjs`의 `runTui`를 PTY에서 띄웁니다(`tests/node/tui-app-pty.test.mjs`의 `drive` 방식과 `stty rows/cols`). `mcpState`는 설정 완료이고 켜짐 상태입니다.
  - 확인할 것: 60×12와 80×12에서 실행 행과 `Back`이 보이고, 안내가 마지막 문장 하나이며, Turn on은 warn 색입니다. 80×24에서는 전체 안내가 나옵니다.
  - 전제: macOS와 `expect`. 없으면 화면 기준은 `unverified`이고 Orchestrator가 판단합니다.
  - 관련 테스트 합집합(실행: `ARC_MCP_SYSTEM=off node --test <아래 전체>`, PTY 파일은 `TERM=xterm-256color COLORTERM=truecolor`로도 한 번 더):

    | 테스트 | 작업 |
    |---|---|
    | `tests/node/mcp-build.test.mjs`, `tests/node/mcp-vendor.test.mjs` | T1 |
    | `tests/node/mcp-management.test.mjs` | T2 |
    | `tests/node/instruction-layout.test.mjs`, `tests/node/npm-upgrade-consumer.test.mjs` | T3 |
    | `tests/node/tui-app-pty.test.mjs` | T4 |
    | `tests/node/tui-mcp.test.mjs`, `tests/node/tui-status.test.mjs`, `tests/node/tui-app.test.mjs`, `tests/node/tui-terminal.test.mjs`, `tests/node/tui-render.test.mjs` | T5 |
    | `tests/node/ui-evidence.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/ui-skills.test.mjs`, `tests/node/mcp-server-process.test.mjs`, `tests/node/mcp-tools.test.mjs`, `tests/node/native-host-service.test.mjs`, `tests/node/role-dispatch-store.test.mjs`, `tests/node/runtime-ts-contract.test.mjs` | T6 |
    | `tests/node/agent-fragments.test.mjs`, `tests/node/rule-pins.test.mjs`, `tests/node/composite-instructions.test.mjs`, `tests/node/role-policy.test.mjs` | T7 |

- **계약과 검사 스크립트:**
  - `node scripts/build-mcp.mjs --check`
  - `node scripts/build.mjs --check`
  - `npm run check:manifest`
  - `npm run check:role-policy`
  - `node scripts/check-installer-parity.mjs`
  - `git diff -U0 7db00722 -- tests/node/fixtures/instruction-contracts.json`에 바뀐 줄 2개만 있어야 합니다(R3-C1).
- **작업 사이에 겹치는 파일 (다시 확인):** `MANIFEST.sha256`(T5, T6, T7). 마지막 CHECK-M 한 번으로 확인합니다.
- **잠정 판단:** 공용 `menu`(T5)와 공용 라우팅 검증(T6)이 바뀌므로 위 합집합을 대체 검사로 씁니다. `menu`를 쓰는 다른 화면은 `tui-app`, `tui-terminal`, `tui-status`, `tui-app-pty`가 덮습니다. 라우팅의 다른 역할은 `role-routing-dispatch`와 `role-bridge-run`이 덮습니다. `native-readdir.test.mjs`의 2건은 baseline 실패(범위 밖)로 분류합니다.
- **전체 회귀:** 필수 검사가 아닙니다. 사용자가 승인할 때만 실행합니다. 이 경우 Node 전체 suite와 Python 전체 suite를 호스트에서 T5 뒤와 T7 뒤에 실행합니다. 최종 Tester를 배정하기 전에 Orchestrator가 사용자에게 실행 여부를 묻습니다.
- **최종 Reviewer:** 모든 작업이 인수되고 최종 Tester(재확인 포함)가 끝난 뒤, 전체 변경 `7db00722..HEAD`를 한 번 검토합니다. 중점은 다음과 같습니다.
  - 설계 §2–§3, §5.3 일치
  - `testerWithoutUi`와 `testerModeProblems`의 거부 순서
  - D3가 막지 않고 lease와 brief에 영향이 없는지
  - lease 저장 검증에 새 규칙이 새지 않았는지(§3.7)
  - `infoFallback`이 opt-in 밖에 영향이 없는지
  - 생성 파일과 `src`의 일치
  - §3.8 문장이 글자 그대로인지

## 작성자 판단 (PJ)

| ID | 판단 | 근거 |
|---|---|---|
| PJ1 | T1–T7은 설계 §9 그대로입니다. 나누거나 합치지 않습니다 | 각 작업이 따로 거절될 수 있는 단위입니다. T6의 runtime·schema·테스트는 한 계약이라 나눌 수 없습니다 |
| PJ2 | `infoFallback` 단위 테스트는 `tests/node/tui-mcp.test.mjs`에 둡니다(O3) | 설계 §5.1의 T5 파일 목록 안입니다. 이 파일이 이미 `createTuiInterface`를 import합니다 |
| PJ3 | `drive`의 원본 출력은 `withRaw: true`일 때 `{output, raw}`로 돌려줍니다 | 다른 호출은 문자열 반환을 그대로 씁니다 |
| PJ4 | SGR 단언은 `/\x1b\[(?!0?m)[0-9;]+m/`입니다 | 초기화 코드만 있는 출력을 색 경로로 오인하지 않습니다. `TERM`이 `dumb`가 아니면 색이 켜집니다(`terminal.mjs:57`) |
| PJ5 | 재생성은 `node scripts/build.mjs`, 검사는 `--check`입니다(O10) | `shared/skill/runtime` 복사까지 한 명령으로 합니다. 설계 C-S1의 `build-mcp --check`도 함께 실행합니다 |
| PJ6 | 새 RP 번호는 RP-1082–RP-1084입니다. 바꾸는 항목은 기존 `origin` 뒤에 새 spec을 덧붙입니다 | 현재 마지막 번호가 RP-1081입니다. 문장의 출처 기록을 남깁니다 |
| PJ7 | D3의 합집합은 `uiSurfacesOf`를 씁니다 | `["none"]` lease는 `null`이 되어 R7-C2를 그대로 만족합니다(`ui-evidence.mts:264`) |
| PJ8 | 확인 화면 테스트에서 viewport는 확인 화면 직전에 함수 이벤트로 바꿉니다 | 낮은 높이에서 Status 지도가 줄어드는 SM1 경로와 섞이지 않습니다 |
| PJ9 | 최종 Tester의 화면 확인은 임시 HOME PTY 실행입니다 | 작업 중 실제 HOME 설치를 피합니다(설계 §1.3) |

## 확정된 결정

- **계획 질문 답변 (Orchestrator, 2026-12-20).**
  - Q1: 설계 §8의 "같은 커밋 범위"는 "같은 브랜치와 같은 계획 범위"로 해석한다. T6과 T7은 따로 커밋한다. 이 기능은 배포 전이고, 두 커밋 사이 상태는 push 전에 해소된다.
  - Q2: `node scripts/build.mjs --check`를 `build-mcp.mjs --check`와 함께 둔다. 산출물은 같고 `shared/skill/runtime` 사본까지 확인한다.
  - Q3: R6-C2는 `infoFallback` 있음과 없음의 `screen` `deepEqual`로 판정한다. 평소 크기 경로는 기존 `tests/node/tui-status.test.mjs:846`도 확인한다.
  - Q4: 1부는 순서대로 진행하되, 한 작업이 보류되면 영향 없는 다른 1부 작업은 진행할 수 있다. T6은 1부가 모두 인수된 뒤에 시작한다.
- **승인 (사용자 위임).** 이 계획 v1은 사용자가 위임한 Orchestrator 승인으로 승인했다(2026-12-20). 위임 문장: "이번만 spec, plan 나 대신 승인하고 진행해."

(이후 실행 중 진행 기록. T4 1단계의 O2 결과도 여기에 적는다.)

- **T1 인수 (2026-12-20).** 커밋 `6db05533`. Tester 21개 통과.
- **T2 인수 (2026-12-20).** 커밋 `1c38b4a4`. 첫 Tester가 JSON 재직렬화로 서식 차이가 가려진다는 지적(`check-t2:failure`)을 냈다. Implementer가 원문에서 `recordedAt` 값만 바꾸도록 고쳤고, 재확인 Tester가 R2-C2를 승인 문구 기준으로 통과 판정했다.
- **T3 인수 (2026-12-20).** 커밋 `e6ef654c`. Tester 24개 통과.
- **O2 (T4 1단계).** 변경 전 호스트(`TERM=xterm-256color`, `COLORTERM=truecolor`)에서 실패한 두 테스트는 `Configure up/down moves between design tiers in PTY`(`:132`)와 `diagram resize blocks editing and role picker retains pending effort`(`:159`)이다. 근거는 Orchestrator가 `7d2930c8`에서 실행한 전체 테스트 기록이다. Bridge Implementer의 실행 환경은 `TERM=dumb`라 1단계에서 재현되지 않았다.
- **T4 보정 (Orchestrator).** `:43-46` 테스트는 호스트의 `TERM`을 물려받으므로, `TERM=dumb` 환경에서는 색 경로를 거치지 않아 R5-C2를 만족할 수 없다. 이 테스트의 env에만 `TERM: 'xterm-256color'`를 명시한다. 설계 J-P3("`:43-46`은 색 유지")의 범위 안이다.
