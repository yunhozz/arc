# 병렬 계획 개선 설계

- 문서 경로: `docs/superpowers/specs/2026-12-21-parallel-planning-design.md`
- 기준 소스: `/Users/ma-24-007/Desktop/workspace/arc`, master @ `3cd4c10ff0a51e53b512f5235f3e87df35d856bb` (clean)
- 실행 대상: 같은 checkout에 master 기준으로 새 브랜치 `feat/parallel-planning-scouter-documents` (사용자 선택 "새 task 브랜치")
- 단계: Architectural (A1: 새 계획 필드 공통 계약)
- 이 spec이 승인된 뒤 Planner가 plan `docs/superpowers/plans/2026-12-21-parallel-planning.md`를 작성합니다.

## 1. 의도와 배경

**병렬 계획**
- ARC 지침에는 병렬 착수 규칙이 있습니다(`shared/skill/references/planning-common.md:197-205`). 하지만 Planner가 계획에 병렬 가능성을 드러내지 않습니다.
- 공유 생성물, 커밋 직렬화, 같은 workflow 디스패치 대기 규칙 때문에 실제로는 거의 모든 task가 차례로 진행되었습니다.
- 표본: ARC 계획 10개(task 76개)와 다른 프로젝트 계획 4개에서 3개 이상 동시 착수는 0건이었습니다.
- 목표는 ARC를 쓰는 모든 프로젝트에서 독립 task가 실제로 동시에 진행되도록 계획과 실행 규칙을 고치는 것입니다.

**brief 복잡도**
- 위 변경 때문에 brief가 길어지지 않도록 정의는 한 곳에만 두고, brief에는 dispatch별 값만 넣습니다.

## 2. 목표, 비목표, 반목표

**목표**
- G1: Planner가 task마다 병렬 묶음, 선행, 변경 경로, 공유 자원, 직렬 사유를 공통 형식으로 적고, Orchestrator가 그것을 첫 ready batch로 쓴다.
- G2: 공유 생성물 규칙을 프로젝트 일반 규칙으로 둔다. 기준을 만족하는 생성물은 마지막 통합 task가 한 번 재생성하고 검사한다.
- G3: bridge 경로의 커밋 창 절차와 Tester 겹침 보호로 병렬 실행 중의 커밋과 검사 결과를 안전하게 만든다.
- G4: 새 정의는 지침 한 곳에만 두고, brief에는 값 필드만 추가한다.

**비목표**
- 런타임 사후 감시 판정 변경. J-P7′는 사용자가 철회했습니다.
- task별 worktree(J-P9).
- 런타임이 brief를 자동 생성하는 기능(후속 후보).
- Scouter의 xlsx·docx·pptx 읽기와 승인 없는 설치 금지 규칙. 사용자가 이번 작업에서 제외했습니다.

**반목표** (기술적으로 동작해도 실패로 봅니다)
- 커밋 금지 문구를 완화해 실행 중인 bridge 역할이 `permission_violation_observed`로 실패하는 것.
- 정의를 여러 문서와 brief에 반복해 brief가 길어지는 것.

## 3. 제약

- 지침 원천은 `shared/skill/references/*-common.md`, `lib/prompts/agent-fragments.json`, 플랫폼별 `*/skill/SKILL.md`입니다. `src/`는 바꾸지 않습니다.
- `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`는 `.gitignore`에 들어 있는 빌드 산출물이므로 직접 편집하지 않습니다.
- 런타임 감시(`src/runtime/role-observe.mts`, `role-dispatch-store.mts`, `role-supervisor.mts`의 감시 로직)는 바꾸지 않습니다.
- 새 런타임 의존성은 추가하지 않습니다.
- 전체 회귀 실행 여부는 이 spec이 정하지 않습니다(7절은 관련 검사만 다룹니다).

## 4. 접근안 선택

- **병렬 계획:** P1(마지막 통합 task)을 선택했습니다.
  - 기각: P2(커밋마다 재생성). Orchestrator 직접 편집 예외나 추가 Implementer가 필요하고, 재검사 비용이 듭니다.
  - 기각: P3(작업별 worktree). Git 조작과 규칙 신설 범위가 가장 큽니다.
- **커밋:** "병렬 묶음이 끝나면 task별로 커밋"하는 묶음 동기화(J-P7)를 택했습니다. 런타임 감시 변경(J-P7′)은 사용자가 철회했습니다.

## 5. 병렬 계획 설계

### 5.1 계획 병렬 필드 (A1 공통 계약, 정의 위치는 한 곳)

**정의 위치:** `shared/skill/references/planning-common.md`에 새 anchor `parallel-plan-fields`를 만듭니다. 플랫폼별 참조 파일에는 새 anchor가 없으므로 `planning-common.md#parallel-plan-fields`로 인용합니다.
- Planner 조각, readiness 규칙, Tester 겹침 규칙은 이 anchor를 인용만 하고 정의를 반복하지 않습니다.
- `shared/skill/references/writing-plans.md`는 `superpowers-provenance.json`으로 고정된 외부 원본이므로 바꾸지 않습니다. Planner는 그 Task Structure에 이 anchor의 블록을 더해 씁니다.

**task 블록:** 각 task의 `**Files:**` 다음, `**Interfaces:**` 앞에 아래 블록을 둡니다.

```markdown
**Parallel:**
- Batch: B1
- After: none
- Paths: `src/api/users.ts`, `tests/users.test.ts`
- Shared: `MANIFEST.sha256` (deferred), `package-lock.json` (in-task)
- Serial reason: none
```

| 필드 | 형식 | 규칙 |
|---|---|---|
| `Batch` | `B<정수>` | 같은 Batch의 task는 `After`가 충족되면 함께 시작할 수 있습니다. 번호는 시작 가능한 순서입니다 |
| `After` | task ID 목록 또는 `none` | 결과, 계약, 생성물에 실제로 의존하는 선행 task만 적습니다 |
| `Paths` | 경로 목록 | 그 task의 Implementer가 바꿀 수 있는 경로입니다. `/`로 끝나면 디렉터리 접두어입니다. 런타임 `allowedPaths`와 같은 의미입니다(`src/runtime/role-observe.mts:601`). 같은 Batch 안에서 서로 겹치면 안 됩니다 |
| `Shared` | `<경로> (deferred\|in-task)` 목록 또는 `none` | 공유 생성물, 공유 계약, 공유 자원입니다. 분류는 5.2를 따릅니다 |
| `Serial reason` | 문장 또는 `none` | 다음 경우에 필수입니다. 하나는 `After`가 비어 있지 않은 경우이고, 다른 하나는 의존이 없는데도 다른 Batch에 둔 경우입니다. "목록 순서", "안전을 위해" 같은 일반 사유는 무효입니다 |

**계획 머리말:** 계획 머리말(Global Constraints 다음)에 두 표를 둡니다.

```markdown
## Parallel Map
| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1, T2, T3 | none | — |
| B2 | T4 | T1 | T1이 만든 스키마를 사용 |
| B9 | TI | T1–T4 | 공유 생성물 통합 |

## Deferred Artifacts
| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | TI |
```

**기존 규칙과의 관계**
- "File separation/list order proves no independence"(`planning-common.md:199`)와 같은 파일 동시 편집 금지는 그대로 둡니다. 따라서 `Paths`가 겹치면 같은 Batch에 둘 수 없습니다.
- Planner는 독립으로 나눌 수 있는 일을 나누는 것을 기본으로 합니다.
- 서로 다른 승인 task를 합치지 않는다는 규칙(`agent-fragments.json` `planner.task-shape`)과 "task 하나에 커밋 하나" 규칙(:62)도 유지합니다.

### 5.2 공유 생성물 분류와 통합 task (모든 프로젝트 공통)

**분류 기준 (J-P1, 단일 기준):** 어떤 공유 생성물에 대해, 그것을 건드리는 중간 task의 검사가 최신 생성물 없이도 통과하는지 봅니다. 이때 그 생성물 자신의 Check 명령과, 그 생성물과의 불일치만으로 실패하는 고정 테스트(해시, golden, 기준값 비교)는 판정에서 뺍니다. 이 검사들은 통합 task가 맡습니다(RF-1).
- 통과하면 `deferred`입니다. 중간 task는 그 생성물을 바꾸지 않고, 마지막 통합 task가 한 번 재생성하고 검사합니다.
  - 흔한 예: 파일 해시 매니페스트, 생성 코드, 체인지로그 집계, 번역 카탈로그 추출, 설치 비교 기준 파일.
- 통과하지 못하면 `in-task`입니다. 생성물이 그 task의 입력과 한 쌍이거나, task 자신의 테스트가 그것을 비교 대상으로 읽는 경우입니다. 그 task 안에서 재생성하고, 같은 생성물을 `in-task`로 가진 task끼리만 차례로 진행합니다.
  - 흔한 예: 의존성 변경과 lockfile, 그 task의 snapshot이나 golden.
- snapshot과 golden은 종류로 판정하지 않고 위 기준으로 판정합니다.
- **ARC 저장소 예시:**
  - `deferred`: `MANIFEST.sha256`(`scripts/update-manifest.mjs`), `tests/installer-parity.json`(`scripts/check-installer-parity.mjs:23`), 설치 기준 해시.
  - `in-task`: 의존성을 바꾸는 task의 `package-lock.json`, 고정된 지침 문구를 바꾸는 task의 `tests/node/fixtures/rule-pins.json`.

**통합 task 규칙**
- 통합 task의 `After`는 그 생성물에 영향을 주는 모든 task입니다. `Paths`는 deferred 생성물이고, 단계는 Deferred Artifacts 표의 Regenerate와 Check입니다.
- 통합 task는 보통의 task처럼 Implementer → task Tester → 수락 → 커밋을 거칩니다.
- final Tester는 모든 task 커밋 뒤에 돌므로(`verification-common.md:12`) 통합 상태를 다시 검사합니다.

**중간 커밋 (J-P2)**
- 계획에 deferred로 적힌 생성물은 중간 커밋에서 최신이 아닐 수 있습니다.
- 그 생성물의 일치 검사는 통합 task로 넘어갑니다. 중간 task의 검사와 "verified commit"(`commit-common.md:47`)은 task 범위의 검사 통과를 뜻하며, 넘어간 일치 검사는 제외합니다.
- 이 예외는 계획의 Deferred Artifacts 표에 적힌 생성물에만 적용됩니다.

**외부 반영 (J-P3)**
- Deferred Artifacts가 있는 계획에서는 통합 task가 수락되고 커밋되기 전에 push, merge, publish를 요청하지도 수행하지도 않습니다.
- 사용자 승인 규칙(`external.explicit-user-authority`)은 그대로입니다.

### 5.3 Orchestrator readiness와 디스패치

- **readiness:** `planning-common.md` "Dependency and readiness record"(197-205)에 다음을 추가합니다.
  - 승인된 계획의 Parallel Map과 task 블록이 초기 ready batch, 선행, 자원, 직렬 사유 기록의 입력이 됩니다.
  - Orchestrator가 계획과 다르게 직렬화하면 이유를 readiness 기록에 남깁니다. 계획의 사유가 무효(5.1)이면 Planner나 Orchestrator 수정 대상입니다.
- **J-P5:** `coordination-common.md:214`의 "DO NOT prepare the next dispatch of the same workflow before both are recorded"를 다음 의미로 고칩니다.
  - 각 dispatch는 `started`와 terminal 이벤트를 모두 기록합니다.
  - 기록되지 않은 terminal 이벤트는 그 dispatch의 결과에 의존하는 dispatch만 막습니다.
  - 같은 ready batch의 독립 task dispatch는 capacity 안에서 함께 준비하고 시작할 수 있습니다.
- **J-P6:** `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`의 plan 실행 안내에 한 줄을 넣습니다. "승인된 계획의 첫 ready batch를 capacity 안에서 동시에 시작한다 (`planning.md#dependency-and-readiness-record`)."

### 5.4 bridge 커밋 창 (J-P7)

**정의 위치:** `coordination-common.md`의 :307 바로 다음에 새 anchor `bridge-commit-window`를 둡니다.

**적용 조건:** 같은 worktree를 workspace로 쓰는 bridge dispatch가 `starting`, `running`, `unknown` 상태일 때 그 worktree의 task가 수락된 경우입니다.

**절차**
1. 그 worktree를 workspace로 쓰는 dispatch(Implementer, Tester, 기타 역할)를 새로 준비하거나 시작하지 않고, 기존 dispatch도 재개(`resume`)하지 않습니다(RF-3).
2. 실행 중인 dispatch가 모두 terminal이 될 때까지 기다립니다. `unknown`은 기존 규칙대로 먼저 해소하고, 해소 전에는 커밋하지 않습니다.
3. 수락된 task를 수락 순서대로 task마다 하나의 focused commit으로 만듭니다. 각 커밋은 그 task의 경로만 담고(`commit-common.md:45`), 커밋마다 SHA, 내용, HEAD를 검증합니다(:47).
4. readiness를 다시 평가하고 dispatch를 재개합니다. 방금 커밋으로 풀린 의존 task도 포함합니다.

**적용 범위**
- 다른 checkout을 workspace로 쓰는 dispatch는 영향받지 않습니다(:307 마지막 문장).
- 커밋 방식은 수락된 task의 경로(native/bridge)가 아니라 worktree 상태로 정합니다. 같은 worktree에 `starting`, `running`, `unknown`인 bridge dispatch가 있으면 이 창을 따르고, 없으면 지금처럼 수락 즉시 그 task 경로만 커밋합니다(`commit-common.md:45`). Mixed routing에서 native로 진행한 task도 같습니다(RF-2).

### 5.5 커밋 금지 문구의 이유 명시 (J-P10, 완화하지 않음)

`coordination-common.md:307`의 "While a bridge dispatch whose workspace is a worktree is `starting`, `running` or `unknown`, Orchestrator makes no commit, branch move or other ref change in that worktree." 바로 뒤에 다음 문장을 추가합니다.

> This applies to every bridge role, including a Tester with empty `allowedPaths` and read-only roles: each dispatch compares `git status` snapshots of its worktree taken before and after its run, and a commit removes the committed paths from that listing, so the running dispatch can record them as its own change and fail as `permission_violation_observed`. Accepting a branch fast-forward does not prevent this. Use the [bridge commit window](#bridge-commit-window).

근거:
- `src/runtime/role-observe.mts:576-584`: 스냅샷은 porcelain 상태와 내용 해시로 만듭니다.
- 같은 파일 :697-705: 범위 밖 변경은 `changedPaths`가 됩니다.
- 같은 파일 :649-651: 빈 `allowedPaths` Tester와 읽기 전용 역할에는 HEAD fast-forward 자체를 허용하지만, Implementer와 범위가 있는 Tester에는 범위 밖 커밋을 `out_of_scope`로 거부합니다.

### 5.6 task Tester 겹침 보호 (J-P8)

**정의 위치:** `verification-common.md`의 Task mode(:10) 다음에 새 anchor `concurrent-task-overlap`를 둡니다.

**겹침 기준:** task A의 관련 테스트 항목이 다음 중 하나에 해당하면, 아직 수락되지 않은 진행 중 task B와 겹친다고 봅니다.
- (a) 그 테스트 파일이나 fixture가 B의 `Paths` 안에 있다.
- (b) 그 테스트가 B의 `Paths` 안의 모듈을 import하거나 실행한다.
- (c) 그 테스트가 B의 `Paths` 안의 파일, 또는 그 파일에서 생성, 렌더, 설치된 출력을 데이터로 읽는다. 해시, snapshot, golden, baseline 비교를 포함하며 `verification-common.md:10`의 정의를 그대로 따릅니다.

**판정 방법**
- Tester는 이미 필수인 pinning 검색(경로, 파일명, 상위 디렉터리, 생성 출력)을 brief의 `concurrentTasks` 경로에도 똑같이 적용합니다. (b)는 선택한 테스트 파일의 import를 읽어 확인합니다.
- 이 검색은 A 변경의 역의존성 검색이 아닙니다(:10의 역의존성 검색 금지와 충돌하지 않음).

**처리**
- 겹치지 않는 항목은 바로 실행합니다.
- 겹치는 항목은 실행하지 않고 `deferred-overlap`으로 보고합니다. 보고에는 항목, 겹친 task ID, 기준 (a)/(b)/(c)를 적습니다.
- **서로 겹치는 경우:** A와 B의 Tester가 서로를 기다리면 둘 다 수락되지 못합니다. 이때는 수락을 기다리지 않고, 두 task의 Implementer가 모두 terminal이 된 뒤 겹친 항목을 task 순서대로 실행합니다. 그 뒤 어느 한쪽이 수정되면 겹친 항목의 결과를 무효로 하고 다시 실행합니다. 셋 이상이 고리를 이루어도 같습니다.
- 계획 단계에서 서로 겹치는 것이 분명한 task는 같은 Batch에 두지 않고, 그 이유를 `Serial reason`에 적습니다.
- 그 밖의 경우 Orchestrator는 겹친 task가 모두 수락되고, bridge 커밋 창이 열려 있으면 그 커밋까지 끝난 뒤 같은 Tester를 재사용해 남은 항목만 실행하게 합니다(RF-3). 이 재사용은 기존 "reusing the current Tester for the same task" 경로와 같은 방식입니다.
- 모든 항목이 실행되고 통과해야 A를 수락합니다.
- 계획만 보고도 겹침이 분명하면 Orchestrator는 A의 Tester dispatch 자체를 늦출 수 있습니다.

**보고 항목 (Tester 조각에 추가):**
- 겹침 검색에 쓴 경로
- 겹침 항목과 그 기준
- 겹침이 없으면 "no overlap"

## 6. brief 최소화

**원칙**
1. 새 정의는 다음 한 곳씩에만 두고, brief는 anchor만 인용합니다(정의 반복 금지).
   - `planning-common.md#parallel-plan-fields`
   - 5.2 생성물 분류(같은 anchor의 하위 절)
   - `coordination-common.md#bridge-commit-window`
   - `verification-common.md#concurrent-task-overlap`
2. 새 값 필드는 `coordination-common.md:56-67`의 고정 brief 순서 중 "3. Exact scope/ownership"에 넣습니다. 해당 없으면 생략합니다. 기존 Context discipline 규칙(변경 필드만, 인용 우선)을 그대로 따릅니다.

**역할별 새 brief 값 필드**

| 역할 | 필드 | 형식 | 예 | 생략 조건 |
|---|---|---|---|---|
| Implementer | `deferredArtifacts` | 경로 목록 | `[MANIFEST.sha256]` | 그 task 계획에 deferred 생성물이 없을 때 |
| task Tester | `concurrentTasks` | `[{taskId, paths}]` | `[{T2, [src/api/]}]` | 같은 worktree에 수락 전 진행 중이거나 ready인 다른 task가 없을 때 |
| task Tester | `deferredChecks` | 검사 명령 목록 | `[npm run check:manifest]` | 통합 task로 넘긴 일치 검사가 없을 때 |
| Scouter, Planner, Architect, Reviewer, final Tester | 없음 | — | — | — |

**필드의 의미 (RF-1, 정의는 `verification-common.md`의 Task mode 한 곳)**
- Implementer는 `deferredArtifacts`의 생성물을 바꾸지 않습니다(`planning-common.md#parallel-plan-fields`의 "intermediate tasks leave the artifact unchanged" 인용).
- task Tester는 `deferredChecks`의 검사를 실행하지 않고 `deferred`로 보고합니다. 필수 고정 검색은 그대로 하고 찾은 고정 테스트도 실행합니다. 그 실패가 계획서 Deferred Artifacts 표(`planning-common.md#parallel-plan-fields`)에 있는 생성물과의 불일치뿐이면 finding이 아니라 `deferred`로 보고하고, 다른 실패는 평소대로 finding입니다.
- 통합 task와 final Tester가 이 검사들을 실행합니다.

**축약 규칙**
- `concurrentTasks`는 최대 10개 task까지 넣습니다. task 하나의 `paths`가 20개를 넘으면 공통 디렉터리 접두어(`/`로 끝남)로 요약합니다. 요약은 원래 경로를 모두 포함해야 합니다(과소 요약 금지).
- 10개를 넘으면 계획 경로와 Parallel Map을 인용하고, 진행 중 task ID만 나열합니다.

**후속 후보 (범위 밖):** 런타임이 brief 값 필드를 자동 생성하는 기능.

## 7. 관련 검사

- 새 `tests/node/parallel-plan-contract.test.mjs`: 정의의 단일 위치, 필드와 표, 커밋·디스패치·겹침 규칙, 인용을 확인합니다.
- 지침 계약 테스트: `rule-pins`, `composite-instructions`, `agent-fragments`, `instruction-layout`, `test-scope-contract`, `role-policy`, `global-config`(모두 `tests/node/*.test.mjs`), `tests/test_arc_policy.py`, `tests/test_harness_contract.py`, `tests/test_claude_payload.py`
- 설치 결과: `tests/node/installed-layout-golden.test.mjs`, `tests/node/plan.test.mjs`
- 검사 스크립트: `node scripts/update-manifest.mjs --check`, `node scripts/check-installer-parity.mjs`
- 전체 회귀는 이 spec의 필수 검사가 아닙니다.

## 8. 수락 기준

- AC1: `planning-common.md`에 anchor `parallel-plan-fields`가 있고, 5.1의 다섯 필드와 두 머리말 표 정의가 그 절에만 있습니다. Planner 조각, readiness 절, Tester 조각은 새 anchor를 인용하고 필드 정의 문장을 반복하지 않습니다.
- AC2: `parallel-plan-fields` 절에 `**Parallel:**` 블록 예시가 있고, `shared/skill/references/writing-plans.md`에는 diff가 없습니다.
- AC3: 5.2의 분류 기준 문장이 한 곳에 있고, ARC 저장소 이름은 예시로만 나옵니다.
- AC4: `commit-common.md`에 J-P2(deferred 일치 검사 제외는 계획 명시 생성물에 한정)와 J-P3(통합 task 커밋 전 외부 반영 금지)이 있습니다.
- AC5: `coordination-common.md:214`의 대기 규칙이 "의존 dispatch만 막는다"로 바뀌었습니다.
- AC6: 네 `*/skill/SKILL.md`에 J-P6 문장이 같은 의미로 있습니다.
- AC7: `coordination-common.md`에 anchor `bridge-commit-window`와 5.4의 4단계가 있습니다. :307의 금지 문장은 그대로이고, 5.5의 이유 문장이 추가되었습니다.
- AC8: `verification-common.md`에 anchor `concurrent-task-overlap`과 (a)·(b)·(c) 기준, `deferred-overlap` 보고, 서로 겹칠 때의 처리, 같은 Tester 재사용 규칙이 있습니다. Tester 조각에는 보고 항목이 있습니다.
- AC9: 6절의 표가 `coordination-common.md` Context discipline 절 아래 한 곳에 있습니다.
- AC10: 6절의 각 정의 anchor가 지침 원천 전체에서 한 번만 나옵니다.
- AC11: brief에 새로 늘어나는 값은 Implementer 1줄, task Tester `concurrentTasks` task당 1줄과 `deferredChecks` 1줄뿐입니다.
- AC12: `src/`, `lib/policy/`, `lib/installer/`, `*/agents/`에 diff가 없습니다.
- AC13: `MANIFEST.sha256`과 설치 기준값이 바뀐 지침과 일치하고 7절의 검사가 통과합니다.
- AC14 (RF-1): `planning-common.md`의 분류 기준이 생성물 자신의 Check와 그 생성물과의 불일치만으로 실패하는 고정 테스트를 판정에서 뺍니다. `verification-common.md` Task mode 한 곳에 `deferredChecks`와 `deferredArtifacts`의 처리(실행 제외, `deferred` 보고, 다른 실패는 finding)가 정의되고, Tester 조각은 그 anchor를 인용합니다.
- AC15 (RF-2): `commit-common.md`와 `bridge-commit-window`의 커밋 방식이 route가 아니라 "같은 worktree의 bridge dispatch 상태"로 정해집니다.
- AC16 (RF-3): `bridge-commit-window` 1단계가 재개(`resume`)도 막고, 겹침 재사용 시점이 "수락되고, 창이 열려 있으면 커밋까지 끝난 뒤"입니다.

## 9. 열린 확인 처리

없음. 두 항목은 코드로 확인했습니다.
- `src/runtime/*.mts`에서 계획 markdown의 task 필드를 파싱하는 코드를 찾지 못했으므로 저장 상태와 schema는 바꾸지 않습니다.
- `src/runtime/role-routing.mts:752-755`는 `requestId`가 같거나 같은 task와 역할의 dispatch가 terminal이 아닐 때만 `duplicate_dispatch`로 막습니다. 다른 task의 동시 dispatch는 이미 허용하므로 J-P5는 문구 정렬입니다.

## 10. 파일·계약별 변경 여부

**변경**
- `shared/skill/references/planning-common.md`: `parallel-plan-fields` 신설, 생성물 분류, readiness 입력(197–205)
- `shared/skill/references/commit-common.md`: J-P2, J-P3, J-P7 인용
- `shared/skill/references/coordination-common.md`: :214 J-P5, :307 이유 문장(J-P10), `bridge-commit-window`, 6절 표
- `shared/skill/references/verification-common.md`: `concurrent-task-overlap`
- `lib/prompts/agent-fragments.json`: `planner.task-shape`, `tester.verification-steps`
- `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`: J-P6 한 줄
- 테스트와 고정값: `tests/node/parallel-plan-contract.test.mjs`(신설), `tests/node/fixtures/rule-pins.json`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`의 `renderingBaseline`, `MANIFEST.sha256`

**변경 없음**
- `shared/skill/references/writing-plans.md`: 출처 해시로 고정된 외부 원본
- `src/`: 런타임 감시 변경 철회, 계획 필드는 문서 규칙
- `lib/policy/`, `lib/installer/`, `*/agents/`: Scouter 관련 변경 제외
- `tests/installer-parity.json`: 기존 테스트 이름을 바꾸거나 지우지 않음

## 11. 구현자에게 맡기는 것

- 문장 배치의 세부. 이 spec의 의미와 anchor 이름은 지켜야 합니다.

## 12. 결정 기록

| ID | 결정 | 선택 | 기각 대안과 이유 | 결과와 영향 |
|---|---|---|---|---|
| D1 (사용자) | 작업 범위 | 병렬 계획만. 하나의 작업으로 묶었던 Scouter 문서 읽기는 제외 | 함께 진행: 사용자가 이번 작업에서 제외 | spec과 plan 각 1개 |
| D2 (사용자) | 생성물 규칙 범위 | 프로젝트 일반 규칙 | ARC 전용: 사용자 지시 | 5.2 규칙에 ARC 경로는 예시로만 |
| D3 (사용자) | 생성물 충돌 해결 | P1 | P2: 재생성 주체와 재검사 문제. P3: 범위 최대 | 5.2 통합 task |
| D4 (사용자) | 보완 범위 | 커밋 틈 보완과 Tester 보호만 | task별 worktree: 사용자 제외 | 5.4, 5.6 |
| D5 (사용자) | 커밋 방식 | 묶음 동기화(J-P7) | 런타임 감시 변경(J-P7′): 사용자 철회 | 런타임 감시 무변경 |
| D6 (사용자) | :307 문구 | 이유만 명시 | 완화: 실행 중 bridge 역할이 위반으로 실패 | 5.5 |
| D7 (사용자) | 실행 대상 | 새 브랜치 `feat/parallel-planning-scouter-documents` | 현재 checkout의 master, 새 managed worktree: 선택하지 않음 | 이름은 범위 축소 전에 정한 것 |
| D8 (사용자) | brief 복잡도 | 최소화 규칙 포함 | 런타임 자동 생성: 범위 확대 | 6절 |
| J-P1 (저자) | 생성물 분류 | 단일 검사 통과 기준 | 종류별 목록: 프로젝트마다 다름 | 5.2 |
| J-P2 (저자) | 중간 커밋 검증 | task 범위 검사 | 전체 일치 검사 요구: 병렬 불가 | commit-common |
| J-P3 (저자) | 외부 반영 | 통합 task 이후 | 제한 없음: 최신이 아닌 생성물 노출 | commit-common |
| J-P4 (저자) | 직렬 사유 | 필수, 일반 사유는 무효 | 선택 항목: 직렬 관성 유지 | 5.1 |
| J-P5 (저자) | 디스패치 대기 범위 | 의존 dispatch만 | 현 문구: 전체 직렬화 | 문구만 정렬 |
| J-P6 (저자) | SKILL.md | 한 줄 인용 | 상세 복제: 중복 | 네 파일 |
| J-P8 (저자) | 겹침 처리 | 겹치지 않는 항목 먼저, 나머지는 같은 Tester 재사용 | 새 Tester: 슬롯 비용. 전체 대기: 병렬 감소 | 5.6 |
| D9 (사용자) | final Reviewer 지적 RF-1~RF-3 | 이번 작업에서 수정 | 후속 작업으로 넘기기: RF-1이 남으면 병렬 규칙이 처음 쓰일 때 수정 루프가 끝나지 않음 | 5.2, 5.4, 5.6, 6절, AC14~AC16 |
| D10 (사용자) | 재검토 지적 F-1: Tester brief에 `deferredArtifacts`가 없음 | Tester 규칙이 계획서 Deferred Artifacts 표를 인용(brief 필드 수 유지) | Tester brief에 `deferredArtifacts` 추가: 필드 증가, AC11 변경 | 6절 |
| — | builder check | 범위 축소 전에 수행. 남은 절에 새 계약을 더하지 않아 다시 하지 않음 | — | 외부 원본 무변경, 상호 겹침 교착, 커밋 금지 이유의 정확한 표현을 반영함 |
