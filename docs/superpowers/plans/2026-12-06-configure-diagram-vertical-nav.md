# Configure 도식 화면 기준 상하 이동 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Large와 Medium 도식에서 ↑/↓는 층 사이를, ←/→는 같은 층 안을 움직이게 합니다. 층을 옮길 때는 design §3 표를 따릅니다. compact와 guard는 지금의 선형 순환을 그대로 씁니다.

**Architecture:**
- `lib/tui/interface.mjs`의 `menu`에 선택 옵션 `onVertical`을 더합니다. 반환값이 범위 안의 정수이면 그 행을 선택하고, 그 밖의 값이면 지금의 선형 순환으로 이동합니다.
- `lib/tui/setup.mjs`의 `renderBody`는 마지막으로 그린 도식 형태(`diagram.mode`)를 클로저 변수에 기록합니다.
- `onVertical`은 기록된 형태가 `'full'`(Large 또는 Medium)일 때만 design §3 표의 값을 돌려줍니다.

**Tech Stack:** Node.js ESM, `node:test`, `node:assert/strict`, expect 기반 PTY 테스트(darwin에서 `expect`가 있을 때만 실행)

**Design:** `docs/superpowers/specs/2026-12-06-configure-diagram-vertical-nav-design.md` (사용자 승인 2026-12-06, Q1 = A)

**작성:** Planner 초안(dispatch `a82b9250`), Orchestrator 저장

## 실행 대상과 기준

- 워크트리: `/Users/yunho/Desktop/project/arc/.claude/worktrees/configure-diagram-tiers`
- 브랜치: `feat/configure-diagram-tiers`, 기준 HEAD `d26a5752`
- 수준과 위험도: Planned, 낮음–중간(공용 `menu` 계약을 바꿉니다)
- 같은 워크트리의 다른 작업: ARC harness 검증 규칙 작업(workflow `arc-final-tester-20261206`)이 `shared/skill/**`, `lib/prompts/**`, 플랫폼 reference, 테스트 핀과 `MANIFEST.sha256`을 고칩니다. 이 계획은 `MANIFEST.sha256`만 T3에서 `node scripts/update-manifest.mjs`로 바꿉니다.

## Global Constraints

- 저장 형식, 안내 문구(design §5), ←/→ 동작, `navigationHint`, `pulse` 계산, `onHorizontal` 계약은 바꾸지 않습니다.
- `lib/tui/diagram.mjs`, `lib/tui/render.mjs`, `lib/tui/custom-preset.mjs`, `lib/tui/terminal.mjs`는 바꾸지 않습니다.
- 모든 화면 문자열은 영어입니다.
- 인덱스: 역할 Scouter 0, Architect 1, Planner 2, Implementer 3, Tester 4, Reviewer 5 / 설정 행 Hosts 6, Run mode 7, Language 8, Concurrent subagents 9, Apply 10, Back 11
- PTY 키 표기: ↓는 `down` proc, ↑는 `send -- "\\033\\[A"\nafter 80\n`, →는 `send -- "\\033\\[C"\nafter 80\n`. `drive`의 drain 치환(`tui-app-pty.test.mjs:15`)은 `after 80` 뒤에 `send|down|enter`가 올 때 `expect -re {Esc Home}`를 끼워 넣습니다.
- 명령: `node --test tests/node/<file>.test.mjs`, 이름 거르기 `node --test --test-name-pattern="<regex>" tests/node/<file>.test.mjs`

## design §7 리사이즈 확인 결과 (코드 근거)

- `lib/tui/terminal.mjs:84` `onResize`는 `discardInput()`로 대기 중인 키를 버리고, 캐시된 화면을 다시 그린 뒤 `resize` 이벤트를 보냅니다.
- `menu` 루프(`lib/tui/interface.mjs:23-33`)에서 `resize`는 처리 분기가 없어 루프 맨 앞으로 돌아가 새 viewport로 `renderBody`를 다시 부르고 다음 키를 기다립니다(근거 테스트 `tests/node/tui-app.test.mjs:299`). Configure 메뉴는 `refreshMs:600` 주기로도 다시 그립니다.
- 결론: 키를 처리하는 시점의 기록된 형태는 항상 직전 렌더와 같습니다.

## 기존 ↑/↓ 경로 영향 조사 (Large와 Medium에서 바뀌는 곳)

PTY 크기는 120x40(Large)입니다(`tui-app-pty.test.mjs:13`). 새 규칙에서 Scouter에서 설정 행 n(n≥6)까지 ↓ 횟수는 `n-4`입니다(0→3→6→7→…).

| 위치 | 지금 | 새 키 순서 | 이유 |
|---|---|---|---|
| `tui-app-pty.test.mjs:32` `input` | `moves(9)` → Concurrent | `moves(5)` | 0→3→6→7→8→9 |
| `:34` `inputToApply` | `moves(1)` | 유지 | 9→10, 선형 |
| `:56` | `moves(10)` → Apply | `moves(6)` | |
| `:65` (choosePair 뒤 Scouter로 돌아옴) | `moves(10)` | `moves(6)` | 편집 후 선택은 Scouter(0) 유지 |
| `:103` (리사이즈 Apply) | `moves(10)` | `moves(6)` | |
| `:118-119` target Back, Configure 경우 | entry 뒤 ↑ 한 번 → `> Back` | Configure의 steps를 `entry+'send -- "\\033\\[A"\nafter 80\nexpect -exact {┏━ > Architect}\n'`로 바꾸고 공통 꼬리 ↑가 Back으로 갑니다. Uninstall 경우는 유지 | Scouter↑ = Architect, Architect↑ = Back |
| `:122` 기존 ←/→ PTY 테스트 | entry 뒤 `down` → Architect | `down`을 ↑ send로 바꿉니다 | Scouter↓는 이제 Implementer |
| `:126` (TERM=dumb, Large) | `moves(8)` 두 번, `moves(3)` | `moves(8)`→`moves(4)` 두 곳, `moves(3)` 유지 | TERM=dumb는 alt screen과 색만 끔 |
| `:131` 역할 6개 편집 루프 | 매 역할 뒤 `down` | Scouter→Architect ↑, Architect→Planner →, Planner→Implementer `down` 두 번, Implementer→Tester →, Tester→Reviewer →, Reviewer→Hosts `down`. 각 이동 뒤 `expect -exact {Esc Home}`. `:132`의 마지막 `down`→`> Run mode` 유지 | §3 표 |
| `:137` 리사이즈와 role picker | entry 뒤 `down` → (guard) → `┏━ > Architect` | `down`을 `send -- "\\033\\[A"\nafter 80\nexpect -exact {┏━ > Architect}\n`으로 바꾸고 그 뒤에 `expect -exact {Menu requires}` | P5 |
| `:147` Hosts | `moves(6)` | `moves(2)` | 0→3→6 |
| `tui-setup.test.mjs:497-509` | 80x24와 40x16 모두 `down`×6, `up`×7, `enter` | T2 Step 1 참조. 40x16은 유지, 80x24는 새 순서 | design §9 |
| `tui-app.test.mjs:36` `blockedTui` | `[enter,...down(10),enter]` | `down(columns>=79?6:10)` | P6 |

변경이 필요 없는 곳: `tui-setup.test.mjs:513`, `:640`(40x16 compact), `:628`(editHosts), `:91`, `:235`; `tui-app-pty.test.mjs:29,35,38,62,68-98,106,115`; `tui-app.test.mjs`의 그 밖의 `up`/`down`(`:299`, `:413` 등); `tui-action-rows.test.mjs`, `tui-custom-preset.test.mjs`, `grok-install.test.mjs:152`

## 작성자 판단 (Planner)

| ID | 판단 | 이유 |
|---|---|---|
| P1 | 형태는 `diagram.mode`로 기록하고 `'full'`일 때만 표를 씁니다 | design §7. Large와 Medium 모두 `'full'` |
| P2 | Hosts index는 `ROLES.length`, Back index는 menu rows 길이로 계산(6, 11). 역할끼리 이동은 상수 `roleVertical` | 리터럴 회피 |
| P3 | `onVertical`은 Hosts↓, Back↑, Run mode–Apply 행에서 `undefined` | design §3, §6 |
| P4 | 기준 7의 PTY 회귀 테스트는 120x40에만. 80x24는 tui-setup 테스트와 최종 PTY 확인으로 덮음 | `drive`의 stty가 120x40 고정 |
| P5 | `:137`은 ↑ 뒤 `expect {┏━ > Architect}`를 먼저 두어 resize 경합을 막음 | ↑는 guard에서 Back으로 감 |
| P6 | `blockedTui` Apply 경로는 columns로 갈라 씀(`>=79`이면 6, 아니면 10). Implementer가 호출부마다 형태 확인 | 60열은 compact |
| P7 | T1 RED에서 fallback 테스트는 이미 통과할 수 있음. RED 근거는 정수 반환과 Back 테스트 | TDD 증거 |
| P8 | manifest는 별도 T3에서 커밋 바로 전에 재생성 | 이전 T4 교훈 |

## Review Focus

1. `onVertical`이 없는 호출자의 ↑/↓와 hint가 그대로인지 → T1
2. compact와 guard에서 기록된 형태가 바로 바뀌는지 → T2
3. Back 반환이 `actions.length` 범위 안인지 → T1, T2

---

### Task 1: `menu`의 `onVertical` 계약 (`interface.mjs`)

**Files:**
- Modify: `lib/tui/interface.mjs:7`(옵션 목록), `:26-27`(up/down 분기)
- Test: `tests/node/tui-app.test.mjs` (`:600-621` onHorizontal 묶음 바로 뒤)
- allowedPaths: `lib/tui/interface.mjs`, `tests/node/tui-app.test.mjs`

**Predecessors:** 없음

**Interfaces:**
- Produces: `menu(..., {onVertical})`. up/down 키에서 `onVertical({direction:'up'|'down',selected,...viewport})`를 부르고, 반환값 n이 `Number.isInteger(n)&&n>=0&&n<actions.length`이면 `selected=n`, 아니면 기존 선형 순환. `actions.length===0`이면 아무 일도 하지 않음. `pulse`, `navigationHint`, `onHorizontal` 불변.
- 주석이 있으면 "onHorizontal은 `undefined`일 때 선택 유지, onVertical은 `undefined`일 때 기본 이동" 차이를 적습니다.
- 소비자: `lib/tui/setup.mjs`(T2). 기존 호출자(`custom-preset.mjs:111,126,218` 등)는 `onVertical`을 넘기지 않음.

**Related tests:** `tui-app.test.mjs`(계약, runTui), `tui-custom-preset.test.mjs`(pager 불변), `tui-setup.test.mjs`(회귀)

- [ ] **Step 1: 실패하는 테스트 작성** (`terminal()`, `enter` 헬퍼, viewport 120x40)
  - `menu moves selection to an in-range integer returned by onVertical`: `terminal([{name:'down'},enter])`, rows `['a','b','c']`, 핸들러가 `({selected,direction,columns,rows})`를 기록하고 `2` 반환 → 결과 `2`, 기록 `[[0,'down',120,40]]`. `up`에서 `1` 반환 → 결과 `1`.
  - `menu falls back to linear wrap for undefined, out-of-range and non-integer onVertical results`: 값 `[undefined,-1,3,1.5,'1',NaN,null]`마다 `selected:0`; `down`이면 `1`, `up`이면 `2`.
  - `menu onVertical may select the Back row`: `backRow:true`, 핸들러 `3`, `{name:'up'}` → 결과 `null`.
  - `menu without onVertical keeps linear navigation and the same hint`: `onVertical` 있음(`()=>undefined`)과 없음 비교, `session.screens[0].hint` 동일, `[{name:'up'},enter]` 결과 둘 다 `2`.
- [ ] **Step 2:** `node --test --test-name-pattern="onVertical" tests/node/tui-app.test.mjs` 실행. 기대: FAIL(정수 반환과 Back 테스트; P7)
- [ ] **Step 3: 구현.** `:26-27`을 하나의 up/down 분기로 합치고 `onVertical?.(…)` 반환을 범위 검사해 대입, 아니면 기존 식.
- [ ] **Step 4:** `node --test tests/node/tui-app.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/tui-setup.test.mjs` 실행. 기대: PASS
- [ ] **Step 5: Commit** (Orchestrator 수락 후): `feat(tui): menu onVertical 정수 반환 계약 추가`

**Acceptance:** design 기준 6

**Tester (fresh, `mode: task`):** Step 4 명령 실행, custom-preset pager 테스트 통과 확인, diff가 allowedPaths 안인지, `pulse`와 `navigationHint` 식 불변 확인

---

### Task 2: Configure ↑/↓ 층 이동 (`setup.mjs`)과 기존 경로 수정

**Files:**
- Modify: `lib/tui/setup.mjs:27`(`roleVertical`), `:167-176`(형태 기록 변수, `onVertical` 옵션), `:188` 직후(`renderBody`에서 `diagram.mode` 기록, guard 분기 포함)
- Test: `tests/node/tui-setup.test.mjs`(`:497-509` 교체, 새 테스트), `tests/node/tui-app-pty.test.mjs`(영향 표 전부, 기준 7 테스트), `tests/node/tui-app.test.mjs:36`(`blockedTui`)
- allowedPaths: `lib/tui/setup.mjs`, `tests/node/tui-setup.test.mjs`, `tests/node/tui-app-pty.test.mjs`, `tests/node/tui-app.test.mjs`

**Predecessors:** T1 수락

**Interfaces:**
- Consumes: T1의 `onVertical`
- Produces: setup `onVertical({selected,direction})` — 기록된 형태가 `'full'`이 아니면 `undefined`; 역할 행이면 up `[1,BACK,BACK,0,0,0]`, down `[3,0,0,HOSTS,HOSTS,HOSTS]`(BACK=11, HOSTS=6; P2); Hosts up이면 `3`, Back down이면 `1`; 그 밖에는 `undefined`. 형태 기록은 `renderBody`의 `diagramRows` 직후 모든 분기(guard, compact, full)에서 갱신하고, 변수는 `flowStart`와 같은 menu 호출 범위에 둡니다.
- 소비자: 위 세 테스트 파일, `capability-surfaces.test.mjs`(회귀)

**Related tests:** `tui-setup.test.mjs`, `tui-app-pty.test.mjs`, `tui-app.test.mjs`, `tui-custom-preset.test.mjs`, `capability-surfaces.test.mjs`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `tui-setup.test.mjs`: `Configure ↑/↓ follows screen tiers in Large and Medium` (기준 1–3). `[120,40]`과 `[80,24]` 각각 `installBody(options,0,cols,rows)`로 먼저 그린 뒤 `options.onVertical({selected,direction,columns,rows})`로 단언: `[1,'up',11]`, `[2,'up',11]`, `[0,'up',1]`, `[1,'down',0]`, `[2,'down',0]`, `[0,'down',3]`, `[3,'up',0]`, `[4,'up',0]`, `[5,'up',0]`, `[3,'down',6]`, `[4,'down',6]`, `[5,'down',6]`, `[6,'up',3]`, `[11,'down',1]`, `[6,'down',undefined]`, `[7..10,'up'|'down',undefined]`, `[11,'up',undefined]`.
  - `tui-setup.test.mjs`: `Configure ↑/↓ stays linear in compact and guard` (기준 4). `[40,16]`과 `[39,16]`에서 그린 뒤 모든 행 0..11과 두 방향에서 `undefined`. `[120,40]`으로 그린 뒤 `[40,16]`으로 다시 그리면 `[0,'down']`이 `undefined`.
  - `tui-setup.test.mjs:497` 교체(이름 유지 `Configure arrow navigation skips the blank row in full and compact modes`): 40x16은 지금 그대로. 80x24 events `['down','right','right','down','up','up','up','up','enter']`, screens[0..8] 선택 행은 Scouter, Implementer, Tester, Reviewer, Hosts, Implementer, Scouter, Architect, Back. 단언: Reviewer·Hosts 화면 선택 행 `/Reviewer/`, `/^Hosts +Claude$/`; `hosts.rows[hosts.selected-1]===''`; Hosts 다음 화면 `/┏━ > Implementer/`; 결과 `null`.
  - `tui-app-pty.test.mjs`: `Configure up/down moves between design tiers in PTY` (기준 7). `entry` → ↑ `expect {┏━ > Architect}` → `down` `{┏━ > Scouter}` → `down` `{┏━ > Implementer}` → → `{┏━ > Tester}` → ↑ `{┏━ > Scouter}` → `down` `{┏━ > Implementer}` → `down` `{> Hosts}` → ↑ `{┏━ > Implementer}` → `back` `{Esc Exit}` → `back`. 단언 `/CODE=0 CALLS=0 PREPARES=0/`.
  - 기존 경로 수정: 영향 표의 `tui-app-pty.test.mjs` 위치(`:32`, `:56`, `:65`, `:103`, `:118-119`, `:122`, `:126`, `:131`, `:137`, `:147`)와 `tui-app.test.mjs:36`
- [ ] **Step 2:** `node --test tests/node/tui-setup.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-app.test.mjs` 실행. 기대: FAIL. PTY skip이면 보고.
- [ ] **Step 3: 구현.** `roleVertical`, 형태 기록, `onVertical` 옵션(P1–P3). `onHorizontal`과 hint는 건드리지 않습니다.
- [ ] **Step 4:** `node --test tests/node/tui-setup.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-app.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/capability-surfaces.test.mjs` 실행. 기대: PASS. PTY 실행 여부 보고.
- [ ] **Step 5: Commit** (Orchestrator 수락 후): `feat(tui): Configure ↑/↓를 도식 층 기준으로 이동`

**Acceptance:** design 기준 1–5, 7, 8

**Tester (fresh, `mode: task`):** Step 4 명령 실행과 PTY 실행 여부 보고. ←/→ 테스트(`tui-setup.test.mjs:120-160`, PTY `:121`)와 hint 테스트가 수정 없이 통과하는지(`:122`는 진입 키만 바뀜). diff가 allowedPaths 안인지. 이 시점의 `check:manifest`와 manifest 관련 테스트 실패는 예상 상태(T3에서 해소)라 판정에 넣지 않습니다.

---

### Task 3: payload manifest 재생성 (`MANIFEST.sha256`)

**Files:**
- Modify: `MANIFEST.sha256` (기존 명령으로 재생성)
- allowedPaths: `MANIFEST.sha256`

**Predecessors:** T1, T2 수락과 커밋

**공유 파일 주의:** harness 작업도 `MANIFEST.sha256`과 manifest가 덮는 경로를 고칩니다. `update-manifest.mjs`는 작업 트리 내용을 해싱하므로, Step 2 직전에 Orchestrator가 `git status`로 다른 작업의 미커밋 변경을 확인하고 섞일 위험이 있으면 보류하고 조율합니다.

- [ ] **Step 1:** `npm run check:manifest` 실행. 기대: FAIL(`lib/tui/interface.mjs`, `lib/tui/setup.mjs`)
- [ ] **Step 2:** 확인 뒤 `node scripts/update-manifest.mjs` 실행. `git diff MANIFEST.sha256`의 바뀐 항목이 `lib/tui/interface.mjs`와 `lib/tui/setup.mjs` 두 개뿐인지 확인. 다른 항목이 있으면 멈추고 보고.
- [ ] **Step 3:** `npm run check:manifest` 실행. 기대: PASS. 이어서 manifest 관련 4건(`plan revalidation preserves shallow containers and deep managed snapshots for existing homes`, `damaged target diagnostics do not hide another installed target or its settings`, `management status and TUI Status use refreshed Codex authentication without exposing credentials`, `release consumer opens TUI only on explicit launch and installs independent platform endpoints`)을 단독 실행. `listen EPERM`만으로 실패하면 환경 문제로 보고.
- [ ] **Step 4: Commit** (Orchestrator 수락 후): `chore(manifest): Configure 상하 이동 변경에 맞춰 payload manifest 갱신`

**Acceptance:** `check:manifest` 통과, manifest 관련 4건 통과, `MANIFEST.sha256` 밖 변경 없음, diff가 두 TUI 항목에 한정

**Tester (fresh, `mode: task`):** Step 3 명령 재실행과 diff 범위 확인

---

## 최종 검증

모든 task가 수락되고 커밋된 뒤 fresh Tester(`mode: final`)가 실행합니다. **전체 회귀(`npm test`)는 기본으로 넣지 않습니다. 전체 회귀 여부는 최종 검증 진입 시 사용자에게 묻습니다.**

1. **task 관련 테스트 합집합을 한 번에 실행:** `node --test tests/node/tui-app.test.mjs tests/node/tui-setup.test.mjs tests/node/tui-app-pty.test.mjs tests/node/tui-custom-preset.test.mjs tests/node/capability-surfaces.test.mjs tests/node/tui-render.test.mjs tests/node/tui-action-rows.test.mjs <T3 manifest 4건이 들어 있는 파일들>`. PTY 실행 여부 보고.
2. **계약 테스트와 check 스크립트:** `tui-app.test.mjs`의 onVertical·onHorizontal 계약, `tui-custom-preset.test.mjs`, `npm run check:manifest`, `npm run check:role-policy`. 동시 진행 중인 harness 작업 때문에 실패하면 타 작업으로 분류해 보고합니다.
3. **실제 동작의 도구 기반 확인(실제 PTY 세션):** Tester가 brief가 정한 임시 위치에 expect 드라이버를 만듭니다(`tests/node/tui-app-pty.test.mjs`의 `drive`와 같은 program, 절대 경로 import, 저장소 파일 수정 금지). `stty rows 40 cols 120`(Large)과 `stty rows 24 cols 80`(Medium) 두 번 실행하고 design §8.7 키 순서를 따릅니다. 증거: 단계별 기대 문자열 일치 목록, `log_file` 원시 출력에서 SGR을 지운 화면 발췌(각 크기에서 Hosts 선택 화면과 마지막 Implementer 화면), `CODE=0 CALLS=0 PREPARES=0`. 80x24가 Medium인지(범례 `→ next stage` 없음, 카드 아래 테두리에 platform 글자) 확인합니다. compact가 나오면 관찰 사항으로 보고하고 그 크기 판정은 보류합니다. `expect`가 없거나 darwin이 아니면 증거 없음으로 보고합니다.
4. **여러 task가 같이 고치는 파일(재확인 대상):** `tests/node/tui-app.test.mjs`(T1, T2)
5. **잠정 trigger 판단:** 공유 `menu` 계약 변경이 있으므로 최종 Reviewer 1회. 1의 합집합 실행이 기존 호출자 회귀를, 3의 실제 PTY가 viewport 가정과 실제 터미널 차이를 대신 확인합니다.
6. **최종 Reviewer (1회, Tester 작업 뒤):** `onVertical` 계약의 기존 호출자 영향(`pulse`, `hint`, 빈 actions), setup 표와 design §3 일치, compact·guard에서 `undefined`, 형태 기록 시점과 리사이즈, 기존 PTY·단위 경로 수정이 테스트 의도를 보존하는지(특히 `:131`, `:137`, `:118-119`, `tui-app.test.mjs:36`), manifest diff 범위

## 의존 관계, 위험, 보류

- 순서: T1 → T2 → T3. T2와 T3 사이에는 manifest 불일치가 예상 상태입니다.
- 위험: PTY 경로 수정 누락(영향 표로 정리), `:137` resize 타이밍(P5), `blockedTui` columns 60 형태 예상(P6), 동시 작업과 `MANIFEST.sha256` 공유(T3 주의), Reviewer ↑ → Scouter 큰 이동(design D2 의도)
- 보류 항목은 없습니다.

## 가정

- 역할 편집에서 돌아오면 Configure 선택은 편집한 역할로 유지됩니다.
- PTY의 Configure 진입 화면(120x40)은 Large입니다.
- 80x24 PTY에서 Configure notice가 Medium을 compact로 낮추지 않습니다(최종 3에서 확인).

## 진행 기록

(Orchestrator가 task 수락과 커밋마다 기록합니다.)

| Task | 커밋 | Implementer | Tester | 결과 |
|---|---|---|---|---|
