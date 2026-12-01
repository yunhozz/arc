# Bridge full regression 대비 규칙 구현 계획

> **For agentic workers:** 이 계획은 ARC 역할 흐름으로 실행합니다. 작업마다 Implementer → fresh Tester(`mode: task`) → Orchestrator 수락·커밋 순서입니다. 진행 상황은 체크박스(`- [ ]`)로 기록합니다.

**목표**

이 계획은 `shared/skill/references/verification-common.md` §test-scope-and-result-comparison과 Tester fragment `tester.verification-steps`에 Tester 규칙 7가지를 추가합니다.

1. 무진행 정체 판정
2. 미완료 실행 보고
3. 테스트별 시간 제한(per-test timeout)
4. 실행 시간 기록
5. 시간 제한 묶음(chunk)
6. 관련 테스트 정의
7. 플랫폼 중립 foreground

이 규칙의 목적은 bridge 플랫폼이나 언어 환경과 관계없이 전체 suite 실행이 조용히 멈추지 않게 하는 것입니다. 추가한 뒤에는 실제 실행으로 동작을 관찰합니다(AC10).

**구조**

- 규칙은 기존 문단 L10, L14, L16, L46, L56 안에 문장을 더해서 넣습니다. 문단 순서 테스트(`test-scope-contract.test.mjs:189-211`)를 깨지 않기 위해서입니다.
- 이미 pin된 문장은 바꿔야 할 때만 바꿉니다. 바꿀 때는 pin ID를 그대로 두고 `text`만 고칩니다.
- 새 문장에는 새 pin을 추가합니다.
- 런타임, `run-suites.mjs`, `role-policy.json`은 바꾸지 않습니다(UD1, AJ7, AJ8).

**기술 스택:** Node ≥22 `node:test`, Python `unittest`, JSON fixture, `scripts/*.mjs` 생성기

**설계 근거:** `.git/arc/handoff/bridge-full-regression.md`의 "Approved design" 절. UD1–UD2, OD1–OD2, AC1–AC10, AJ1–AJ13이 여기에 기록되어 있습니다.

## 실행 대상

| 항목 | 값 |
|---|---|
| 작업 위치 | `/Users/ma-24-007/Desktop/workspace/arc` (현재 checkout) |
| 브랜치 | `chore/task-boundary-gate` (2026-12-01 14:55 +0900 사용자 선택) |
| 기준 HEAD | `89a34347`. 이 계획의 docs 커밋을 만든 뒤에는 그 커밋이 작업 base입니다. |
| 정본 기록 | `.git/arc/handoff/bridge-full-regression.md` |
| 수준 | L5 Planned |
| 위험도 | significant |
| Run mode | Supervised |

## Global Constraints

**Git**
- Implementer와 Tester는 Git 상태를 바꾸지 않습니다.
- 둘 다 읽기 전용 `git diff`, `git status`, `git grep`, `git show`만 씁니다.
- 커밋은 Orchestrator가 수락한 뒤 작업당 1개를 만듭니다. 형식은 `type(scope): 한국어 설명`입니다.
- 실행 중에 계획을 개정하면, 다음 작업 커밋에 `Plan-Revision` trailer로 함께 넣습니다.

**편집 범위**
- 작업별 "편집 허용 파일"만 고칩니다.
- 범위 밖 파일을 고쳐야 하면 멈추고 보고합니다.
- bridge Implementer의 allowedPaths는 나중에 넓힐 수 없습니다. 그래서 hash pin 파일은 처음부터 모두 허용 목록에 넣었습니다.

**문구**
- 저장소 문구는 영어로 쓰고, 플랫폼 이름을 넣지 않습니다(규칙 7).
- Python 정책 테스트가 금지하는 구절을 새 문장에 넣지 않습니다. 대상은 `test_arc_policy.py:1000-1003`의 "review only", "if needed", "and focused questions"와 `REMOVED_WORDING`입니다.
- 새 pin 문장을 다른 테스트 파일에 리터럴로 쓰지 않습니다(`rule-pins.test.mjs:129-169`). 테스트에서는 `pinText('RP-xxx')`로만 참조합니다.
- Tester 프로필에는 RP-540 문장이 정확히 한 번만 나와야 합니다(`test-scope-contract.test.mjs:158-177`). 새 문장이 그 문장을 반복하면 안 됩니다.

**실행**
- 모든 명령은 foreground로 실행합니다. `&`는 쓰지 않습니다.
- 로그는 작업 위치 밖의 `<TMPDIR>`에 남깁니다.
- Node는 `--test-reporter=tap`, Python은 `-B`를 붙여 실행합니다.
- package-manager alias 대신 직접 명령을 씁니다.

**재생성 순서**
1. `node scripts/update-manifest.mjs`를 실행합니다.
2. golden을 수동 갱신합니다. `installed-layout-golden.test.mjs` 실패 diff에 나온 실제 해시를 옮깁니다.
3. `renderingBaseline`을 수동 갱신합니다. `plan.test.mjs` 실패에 나온 실제 digest를 옮깁니다.

- `node scripts/build-native.mjs`는 `build/native/<tuple>/`이 없을 때만 실행합니다. golden이 native addon을 전제로 하기 때문입니다. 현재는 `darwin-arm64`가 있습니다.
- `update-runtime-assets`와 `update-role-policy`는 대상 파일이 바뀌지 않으므로 `--check`만 실행합니다.

**TDD:** pin과 테스트 단언을 먼저 고치고 RED를 확인한 뒤, 원천 문구를 고칩니다.

---

## T1 Tester 실행 규칙 추가 (verification-common + tester fragment + pin)

**선행 조건:** 계획 승인, 계획 docs 커밋

**목표:** 설계 규칙 1–8을 공유 규칙과 Tester fragment에 반영합니다. 렌더링 결과로 4개 플랫폼에 그대로 전달되는지도 확인합니다(AC1–AC9).

**편집 허용 파일 (정확한 목록)**
- `shared/skill/references/verification-common.md`
- `lib/prompts/agent-fragments.json`: `tester.verification-steps`의 `text`만
- `tests/node/fixtures/rule-pins.json`
- `tests/node/test-scope-contract.test.mjs`
- `tests/node/agent-fragments.test.mjs`
- `tests/node/fixtures/installed-layout-golden.json`: 해시 값만
- `tests/node/plan.test.mjs`: `renderingBaseline` 8개 값만
- `MANIFEST.sha256`: 재생성 결과
- 이 계획의 진행 기록: Orchestrator만 고칩니다.

**변경하지 않는 파일과 이유**

| 파일 | 이유 |
|---|---|
| `{claude,codex,gemini,grok}/agents/arc-tester.*` | 내용이 자리표시자 `{{ARC_AGENT_FRAGMENT:tester.verification-steps}}`이고, 설치할 때 `lib/installer/manifest.mjs:82`가 렌더링합니다(AJ-P2). |
| 플랫폼별 `verification.md` | 공유 파일을 가리키는 포인터뿐입니다. |
| `lib/policy/role-policy.json`, `shared/skill/runtime/role-policy.json` | 정책 계약을 바꾸지 않습니다. |
| `lib/runtime/**`, `shared/skill/runtime/**`, `tests/node/run-suites.mjs`, `package.json` | UD1, AJ7, AJ8 |
| `tests/node/fixtures/instruction-contracts.json` | byte budget은 core와 bootstrap에만 걸립니다. `protected`에는 이번에 바뀌는 파일이 없습니다(`instruction-layout.test.mjs:75,82,107-109`, fixture 174-202). |
| `tests/node/runtime-versions.test.mjs` | `baselineHash`는 런타임 모듈만 해시합니다(`:48`). |
| `tests/test_*.py` | 바뀌는 문장을 pin한 곳이 없습니다(grep 결과 0건). |
| `tests/installer-parity.json` | 테스트 매핑에 변화가 없습니다. |
| `claude/skill/references/coordination.md` | 범위 밖입니다. |

### Step 0: 위치 확인 (읽기 전용)

- [ ] 바꿔야 할 기존 pin을 텍스트로 찾습니다.
  ```
  git grep -n -F -e 'for any other reason' -e 'Report the slowest files' -e 'test-reporter=tap' -e 'cannot be run to completion' -e 'from recorded prior run times' -- tests/node/fixtures/rule-pins.json lib/prompts/agent-fragments.json shared/skill/references/verification-common.md
  ```
  이 grep은 여러 줄과 일치하는 것이 정상입니다(v1.1). 기존 pin의 처리는 아래 표로 확정되어 있으며, 이 표와 다른 일치가 나올 때만 보류합니다.

  | pin | 처리 |
  |---|---|
  | RP-464 (L16 "Briefs MUST NOT split …") | `text`를 새 문장으로 고침 |
  | RP-857 (verification L14 reporter 문장) | `text`를 새 reporter 괄호로 고침 |
  | RP-859 (tester fragment reporter 문장) | `text`를 새 reporter 괄호로 고침 |
  | RP-448 (L56 "Report the slowest files …") | 변경 없음. N8은 그 뒤에 붙음 |
  | RP-466, RP-875 ("from recorded prior run times") | 변경 없음. N7은 RP-466 문장 뒤에 붙음 |
  | RP-540, RP-541, RP-542, RP-543 (foreground 대기 블록) | 변경 없음. 이 블록은 Implementer와 Tester 프로필에서 바이트 그대로 유지되어야 함(`test-scope-contract.test.mjs:158-177`) |
- [ ] 현재 가장 큰 `RP-` 번호는 RP-935입니다. 새 pin은 RP-936부터 씁니다.

### Step 1: pin과 테스트 먼저 수정 (RED)

- [ ] `rule-pins.json`
  - 아래 N1–N8은 `doc: "verification"`으로, F1–F6은 `doc: "agent:tester"`로 추가합니다(F6은 v1.2에서 명시).
  - `platforms`는 4개 모두로 둡니다.
  - `category`는 `role-boundary`로 둡니다. 금지 문장은 `prohibition`으로 둡니다.
  - `origin`은 새 단언이 있는 테스트 줄로 둡니다.
  - Step 2에서 바뀌는 기존 pin(L16과 Step 0에서 찾은 항목)은 ID를 유지하고 `text`만 새 문장으로 고칩니다.
- [ ] `test-scope-contract.test.mjs`
  - 새 테스트 `bridge-safe run rules sit in their paragraphs on every platform`을 추가합니다. 문장은 `pinText`로만 참조합니다.
  - 플랫폼마다 `testScope(platform)`에서 아래 문단이 해당 문장을 담고 있는지 확인합니다.
    - `**Task mode**`: N1
    - `**Command execution:**`: N2–N5와 바뀐 reporter 예시 문장
    - `**Suite parallelism:**`: 바뀐 L16 문장과 N6
    - `**Full regression shards:**`: N7
    - `**Result comparison:**`: N8
  - `**Suite parallelism:**` 문단에 `'for any other reason'`이 없는지 확인합니다(AC4).
  - 플랫폼마다 `renderPlatformProfile(platform,'tester')`의 `1. ` 줄에 F1과 F2가, `2. ` 줄에 F3–F6이 각각 한 번씩 나오는지 확인합니다(AC8).
  - Tester가 아닌 5개 역할 프로필에는 F2–F6이 없는지 확인합니다.
- [ ] `agent-fragments.test.mjs`: 145-159행과 같은 형태로 `order(step(1), [F1, F2])`와 `order(step(2), [F3, F6, F4, F5])` 또는 실제 문장 순서에 맞춘 순서를 추가합니다.
- [ ] RED를 확인합니다. 새 단언과 새 pin만 실패해야 합니다.
  ```
  node --test --test-reporter=tap tests/node/test-scope-contract.test.mjs tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs > <TMPDIR>/t1-red.tap 2>&1
  ```

### Step 2: 원천 문구 수정

아래 문장은 의도한 최종 문안입니다. 금지 구절이나 pin 중복 때문에 표현을 바꿔야 하면, 의미는 유지하고 바꾼 내용을 보고합니다.

- [ ] `verification-common.md`
  - **L10 Task mode:** "…and the matching check scripts." 바로 뒤에 N1을 넣습니다.
    - N1: `A test that compares a file set containing a changed file, or outputs generated, rendered or installed from it, against a hash, snapshot, golden copy or baseline value reads that changed file as data.`
    - final mode의 "related tests of re-changed files"는 "three categories above"를 거쳐 이 정의를 따릅니다(AC6, AJ-P3).
  - **L14 Command execution**
    - 첫 문장 뒤에 N2를 넣습니다.
      - N2: `Waiting on a session that a platform tool manages until it reports an exit code, through the tool's completion notification or by reading that session's output with the longest supported wait, counts as foreground; shell-level detachment such as `&`, `nohup`, `setsid` or an equivalent stays forbidden.`
    - reporter 괄호를 바꿉니다.
      - 기존: `(for Node, `--test-reporter=tap`)`
      - 변경: `(for example Node `--test-reporter=tap`, pytest `--junitxml=<path>` or Go `go test -json`)`
    - "If that location cannot be written, Tester reports an environment block." 뒤에 N3, N4, N5를 차례로 넣습니다.
      - N3: `A suite command whose log file has not grown for the brief's no-progress limit (default 10 minutes) is stalled: Tester stops it, confirms that it has exited and reports an environment block; a command that a tool's per-command time limit ends is handled the same way.`
      - N4: `For each command that did not finish, Tester reports the command, elapsed time, the last completed test name, the completed files, the incomplete and not-run files against the brief's inventory or the runner's file list, and the log path.`
      - N5: `When the runner has a built-in or already installed per-test or per-file timeout option, the brief sets that option and its value (for example Node `--test-timeout=<ms>`, Go `go test -timeout <duration>` or Jest `--testTimeout=<ms>`); an option that needs a package or plugin not already installed counts as none. Unless the brief sets another value, the timeout is ten times the slowest recorded duration of that test or file and at least 120 seconds, or 300 seconds without a record. A test that the timeout ends is a failure under its own name and is classified like any other failure.`
    - 그 뒤의 기존 문장 "A required check that the sandbox … keeps from finishing is unverified: …"는 그대로 둡니다. N4의 보고가 이 문장의 사용자 선택으로 이어집니다(규칙 2).
  - **L16 Suite parallelism**
    - `for any other reason`을 `for any reason other than a time-limit chunk below`로 바꿉니다.
    - 같은 문단 끝, serial 문장 뒤에 N6을 붙입니다.
      - N6: `A time-limit chunk is allowed only when recorded prior run times predict that one suite command will exceed the tool's per-command time limit or the Tester's remaining lease: Orchestrator then sets the chunk list and the reason in the brief, and Tester never splits a suite on its own. Each chunk is a set of whole test files and runs as one foreground command with the runner's parallel mode; files the runner declares serial keep their separate command as above. Before running, Tester verifies that the chunks do not overlap and that their union equals the suite's file inventory under **Full regression shards** below. The same Tester runs every chunk, and chunking adds no run.`
  - **L46 Full regression shards:** 첫 문장 뒤에 N7을 넣습니다.
    - N7: `Recorded prior run times are the per-file durations recorded under **Result comparison** below.`
  - **L56 Result comparison:** "Report the slowest files and tests (default ten) for information only." 뒤에 N8을 넣습니다.
    - N8: `For each suite run, Tester also reports per-file durations, and Orchestrator records them with the slowest files and tests in the canonical handoff record as recorded prior run times.`
- [ ] `agent-fragments.json`의 `tester.verification-steps`
  - **step 1**
    - step 1 줄의 맨 끝, 즉 마지막 문장 "In baseline mode, … classify no failure and edit nothing."(RP-839) 뒤에 F1과 F2를 차례로 넣습니다(v1.2). F1은 N1과 같은 문장입니다. 이 위치는 기존 pin(RP-483, RP-493, RP-494 등) 범위를 끊지 않습니다.
      - F2: `Split a suite command only into the time-limit chunks the brief lists: verify that they do not overlap and that their union equals the inventory, then run each as its own foreground command; never split a suite on your own.`
  - **step 2**
    - RP-540 foreground 대기 블록("Run each command in the foreground. … as an instruction conflict.")은 한 글자도 바꾸지 않습니다(v1.1).
    - 그 블록 바로 뒤에 F3과 F6을 차례로 넣습니다.
      - F3: `Waiting on a tool-managed session through its completion notification or by reading its output with the longest supported wait until an exit code counts as foreground.`
      - F6: `A suite command whose log file has not grown for the brief's no-progress limit (default 10 minutes), or that a tool's per-command time limit ends, cannot be run to completion; its environment block also names the last completed test name, the completed files, the incomplete and not-run files against the brief's inventory, and the log path.`
    - reporter 괄호를 `(Node `--test-reporter=tap`, pytest `--junitxml=<path>`, Go `go test -json`)`로 바꿉니다.
    - reporter 문장 뒤에 F4와 F5를 넣습니다.
      - F4: `Set the per-test or per-file timeout option and value the brief names; a test it ends is a failure under its own name.`
      - F5: `Report per-file durations and the slowest files and tests for each suite run.`
  - fragment 수와 target 매핑은 바꾸지 않습니다(`agent-fragments.test.mjs:45-47`).

### Step 3: 재생성

- [ ] `build/native/<tuple>/`이 없을 때만 `node scripts/build-native.mjs`를 실행합니다. 있으면 실행하지 않고 그 사실을 보고합니다.
- [ ] `node scripts/update-manifest.mjs`를 실행합니다. 바뀌는 줄은 `verification-common.md`와 `agent-fragments.json` 두 줄뿐이어야 합니다.
- [ ] golden을 갱신합니다.
  ```
  node --test --test-reporter=tap tests/node/installed-layout-golden.test.mjs > <TMPDIR>/t1-golden.tap 2>&1
  ```
  diff에 나온 실제 해시를 golden에 옮깁니다. 바뀌는 항목은 verification 참고 문서와 렌더링된 Tester 프로필, 즉 이번 변경의 설치 산출물뿐이어야 합니다.
- [ ] `renderingBaseline`을 갱신합니다.
  ```
  node --test --test-reporter=tap tests/node/plan.test.mjs > <TMPDIR>/t1-plan.tap 2>&1
  ```
  실패에 나온 실제 digest를 `renderingBaseline`에 옮깁니다. 바뀌는 키는 8개 이내여야 합니다.

### Step 4: GREEN

- [ ] 아래 Tester 명령이 모두 통과하는지 확인합니다.

**완료 기준 (설계 AC1–AC9 대응)**

| AC | 확인할 내용 |
|---|---|
| AC1 | N3과 F6이 있습니다. |
| AC2 | N4와 F6이 있습니다. |
| AC3 | N5와 F4가 있고, 예시가 2개 이상의 언어입니다. |
| AC4 | 바뀐 L16 문장과 N6이 있고, `for any other reason`이 없으며, N7과 모순되지 않습니다. |
| AC5 | N8, F5, N7이 있습니다. |
| AC6 | N1과 F1이 있습니다. |
| AC7 | N2와 F3이 있고, 플랫폼 이름이 없습니다. |
| AC8 | 렌더링된 Tester 프로필 4개에 F1–F6이 있고, RP-540 블록이 그대로 한 번 나옵니다(새 테스트와 기존 테스트로 확인). |
| AC9 | pin, golden, `renderingBaseline`, MANIFEST가 갱신되었고, 아래 검사가 모두 통과합니다. |
| 범위 | 변경된 파일이 모두 허용 목록 안에 있습니다(`git status --porcelain`). |

**관련 테스트와 선정 이유 (Tester task mode 최소 목록)**

| 테스트 / 검사 | 이유 |
|---|---|
| `tests/node/test-scope-contract.test.mjs` | 변경 파일이며, verification 문단 순서와 렌더링 프로필을 검사합니다. |
| `tests/node/agent-fragments.test.mjs` | 변경 파일이며, fragment를 데이터로 읽습니다. |
| `tests/node/rule-pins.test.mjs` | `rule-pins.json`이 바뀝니다. 렌더링 프로필과 effective verification을 비교합니다. |
| `tests/node/run-mode-contract.test.mjs` | `agent-fragments.json`을 읽습니다(`:51,67`). |
| `tests/node/instruction-layout.test.mjs` | effective verification 문서와 `protected` 해시를 검사합니다(AJ12 확인). |
| `tests/node/plan.test.mjs` | `renderingBaseline`이 렌더링된 skill과 프로필을 해시로 비교합니다(N1 정의에 해당). |
| `tests/node/installed-layout-golden.test.mjs` | 설치 산출물을 golden 해시와 비교합니다. |
| `tests/node/manifest.test.mjs` | MANIFEST와 fragment 자산을 검사합니다. |
| `tests/node/upgrade-harness.test.mjs` | `agent-fragments.json`을 참조합니다(`:34`). |
| `tests.test_arc_policy`, `tests.test_harness_contract`, `tests.test_claude_payload` | fragment와 `*-common.md`의 금지 구절을 검사하고, fragment를 읽습니다(AJ13). |
| `update-manifest --check`, `update-role-policy --check`, `update-runtime-assets --check`, `check-installer-parity --complete` | AC9 계약 검사입니다. |

**Tester 명령 (fresh Tester, `mode: task`)**

```
node --test --test-reporter=tap tests/node/test-scope-contract.test.mjs tests/node/agent-fragments.test.mjs tests/node/rule-pins.test.mjs tests/node/run-mode-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/plan.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/manifest.test.mjs tests/node/upgrade-harness.test.mjs > <TMPDIR>/t1-related.tap 2>&1
python3 -B -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload -v > <TMPDIR>/t1-py.log 2>&1
node scripts/update-manifest.mjs --check > <TMPDIR>/t1-manifest.log 2>&1
node scripts/update-role-policy.mjs --check > <TMPDIR>/t1-role-policy.log 2>&1
node scripts/update-runtime-assets.mjs --check > <TMPDIR>/t1-assets.log 2>&1
node scripts/check-installer-parity.mjs --complete > <TMPDIR>/t1-parity.log 2>&1
git status --porcelain
```

- Tester 환경에 `node`(≥22)와 `python3`가 있어야 합니다. 없으면 environment block으로 보고합니다.
- 실패는 base `89a34347` 기준 정적 검사로 분류합니다.

**이 작업이 바꾸는 내용을 고정하는 소비자:** 위 테스트들, `rule-pins.json`, `installed-layout-golden.json`, `plan.test.mjs`의 `renderingBaseline`, `MANIFEST.sha256`, 설치 시 렌더링(`lib/installer/manifest.mjs:82`).

**보류 조건:** 다음 중 하나라도 생기면 작업을 멈추고 보고합니다.
- Step 0의 텍스트가 없거나 여러 곳에서 일치합니다.
- golden이나 MANIFEST의 diff에 범위 밖 항목이 나옵니다.
- 금지 구절을 피하려면 문장의 의미가 바뀝니다.
- 허용 목록 밖의 파일(예: `instruction-contracts.json`)을 고쳐야 합니다.

**커밋 메시지:** `docs(skill): Tester 장시간 실행의 정체·미완료 보고·시간 제한 분할 규칙 추가`

**진행 기록**

| Step | 상태 | Implementer | Tester | 커밋 |
|---|---|---|---|---|
| T1 | 수락 (2026-12-01) | 1247b8fd (앞선 eb9d7291·e6cf843c는 Step 0 보류 후 v1.1·v1.2 개정으로 교체) | 8c58aac9: AC1–AC9 proven, Node 382/383 (1 skip), Python 196 | 이 커밋 |
| T2 | 수락 (2026-12-01) | e9e44002 | (Tester 없음: 최종 Reviewer 정정 루프) 최종 Reviewer 재검토 9c1a2282 승인 가능, Node 382/383 (1 skip), Python 196 | 이 커밋 |

---

## T2 최종 Reviewer 지적 반영 (v1.3)

**선행 조건:** T1 커밋 `f49647ae`, 최종 Reviewer 보고(F-1 blocking, F-2~F-6 non-blocking), 사용자 결정 "전부 반영"(2026-12-01), 이 개정의 승인

**흐름:** fresh Implementer → 같은 최종 Reviewer 재검토를 지적이 해소될 때까지 반복합니다(Tester 재배정 없음, 규칙의 final plan Reviewer correction loop). 수정은 수락할 때까지 커밋하지 않고, 수락 후 follow-up 커밋 1개로 남깁니다. Implementer는 수정 후 아래 집중 검사를 직접 돌립니다.

**편집 허용 파일:** T1과 같은 8개 파일

**문구 변경** (RP 번호는 T1이 추가한 pin. 해당 pin의 `text`도 같이 고칩니다)

| 지적 | 위치 | 변경 |
|---|---|---|
| F-1 | N8 (RP-943) | `For each suite run, Tester also reports the durations the runner or its log provides, per file where available, otherwise per test and each command's elapsed time, and states which were unavailable; Orchestrator records them with the slowest files and tests in the canonical handoff record as recorded prior run times.` |
| F-1 | N7 (RP-942) | `Recorded prior run times are the durations recorded under **Result comparison** below, per file where available, otherwise per suite command.` |
| F-1 | F5 (RP-948) | `Report per-file durations where the runner or its log provides them, otherwise per-test durations and each command's elapsed time, stating which were unavailable, and the slowest files and tests for each suite run.` |
| F-2 | N6 (RP-941) | 첫 문장의 `will exceed the tool's per-command time limit or the Tester's remaining lease:`를 `will exceed the tool's per-command time limit:`로 바꾸고, N6 끝에 `A predicted overrun of the Tester's remaining lease is not a chunk reason; it follows **Full regression shards** below for an approved full regression and otherwise the unverified-check choice above.`를 붙입니다. |
| F-3 | N5 (RP-940) 바로 뒤, 새 N9 | `When the brief sets a per-test or per-file timeout, it sets the no-progress limit longer than that timeout, and when the runner buffers output to a file, the brief names a streaming reporter or unbuffered output (for example Python `-u`) so that the log grows as tests finish.` |
| F-4 | tester step 1 범주 목록 (RP-483 범위 안) | `test files directly exercising changed modules,`를 `test files directly exercising changed modules or reading a changed file as data,`로 바꾸고 RP-483 `text`를 고칩니다. |
| F-5, F-6(b) | N5 (RP-940) | 괄호 예시를 `(for example Node `--test-timeout=<ms>`, Jest `--testTimeout=<ms>` or Go `go test -timeout <duration>`, which limits a whole package test binary, so that package's unfinished tests are reported as not run)`로 바꾸고, 기본값 문장을 `The brief sets the value to ten times the slowest recorded duration of that test or file and at least 120 seconds, or 300 seconds without a record, unless it records another reason.`로 바꿉니다. |
| F-6(a) | F6 (RP-949) | `against the brief's inventory`를 `against the brief's inventory or the runner's file list`로 바꿉니다. |
| Reviewer Q2 | N2 (RP-937), F3 (RP-946) | 각 문장 끝에 `, and the turn stays open until that exit code arrives`를 붙여, 완료 알림을 기다리는 동안에도 turn을 끝내지 않음을 분명히 합니다(기존 RP-540 "NEVER end the turn"과 같은 의미). |

**테스트:** 새 N9를 RP-950으로 추가하고 `test-scope-contract.test.mjs`의 새 테스트에서 `**Command execution:**` 문단에 있는지 확인합니다. 바뀐 pin은 기존 단언을 그대로 통과해야 합니다. 금지 구절 검사와 RP-540 동일성 규칙은 T1과 같습니다.

**재생성:** T1 Step 3과 같습니다(MANIFEST, golden, `renderingBaseline`).

**집중 검사:** T1의 Tester 명령 목록 전체(Implementer가 실행). 로그 폴더는 먼저 `mkdir -p`로 만듭니다.

**완료 기준:** 위 표의 문구가 반영되고, 최종 Reviewer 재검토에서 F-1~F-6이 해소되며, 집중 검사가 모두 통과합니다.

**커밋 메시지:** `fix(skill): 최종 리뷰 지적 반영 — 실행 시간 보고 범위·chunk 사유·정체 한도 정리`

**알려진 실패 처리 (사용자 결정 2026-12-01):** `install-mode-n-platform.test.mjs` sandbox 300초 시간 초과는 후속 과제, `native-readdir` 2건(호스트 SDK 링커)은 알려진 실패로 허용합니다.

---

## 의존과 준비 기록

**작업 순서:** 작업은 T1 하나입니다(AJ-P1). T1 다음의 최종 단계는 아래 순서로 진행합니다.
1. final-mode Tester (F)
2. 승인된 full regression, Codex bridge 실행 (R-Codex)
3. Claude 실행 (R-Claude)
4. 최종 Reviewer

**B0 full regression baseline**
- OD1 승인이 실행 전에 이미 있었으므로, B0는 T1 Implementer와 함께 dispatch합니다(규칙 L54).
- bridge 실행 중에 ref가 이동하거나 다른 bridge가 쓰기를 해서 실패한 선례가 있습니다(`refsChanged`/`changedPaths`). 그래서 Orchestrator는 B0가 끝날 때까지 T1 커밋을 미룹니다.
- 동시에 도는 Implementer 때문에 B0가 실패하면, environment block으로 사용자에게 보고합니다.

**공유 자원:** git common dir, 고정 경로를 쓰는 테스트, 같은 작업 위치를 함께 씁니다. 그래서 아래 실행은 같은 HEAD에서 직렬로 돌리고, 그 사이에는 아무도 쓰지 않습니다(AJ-P5).
- R-Codex와 R-Claude
- F와 R-*

**먼저 시작할 수 있는 것:** T1 Implementer, 그리고 base 작업 위치를 준비한 뒤의 B0

## 최종 검증

### 1. Final-mode Tester (fresh, T1 커밋 후 1회)

**기록:** 시작과 끝에 HEAD와 `git status --porcelain`을 기록합니다.

**계약 테스트**
- `tests/node/*contract*.test.mjs`. 목록은 Tester가 읽기 전용으로 확인합니다.
- `rule-pins`, `agent-fragments`, `instruction-layout`, `installed-layout-golden`, `manifest`, `plan`, `upgrade-harness`
- Python: `python3 -B -m unittest discover -s tests -p 'test_*.py' -v`

**검사 스크립트**
- `node scripts/update-manifest.mjs --check`
- `node scripts/update-role-policy.mjs --check`
- `node scripts/update-runtime-assets.mjs --check`
- `node scripts/check-installer-parity.mjs --complete`

**다시 바뀐 파일**
- Orchestrator가 두 가지를 계산합니다. 하나는 `git diff --name-only <T1 commit> HEAD`입니다. 다른 하나는 base..HEAD 사이에서 어느 task Tester도 검증하지 않은 커밋이 바꾼 비문서 파일입니다.
- 예상 결과는 없음입니다. 작업이 하나뿐이고, 계획 커밋은 문서이기 때문입니다.
- 결과가 비어 있으면 Tester가 그 이유를 보고합니다.

**trigger 잠정 판단**
1. **공유 모듈 — 해당합니다.**
   - 이유: `verification-common.md`는 4개 플랫폼의 verification에 결합되어 설치됩니다. `agent-fragments.json`은 모든 역할 프로필로 렌더링되는 생성기 입력입니다.
   - 대체 검사: 아래 이름으로 역의존을 읽기 전용 grep합니다. 그 결과로 닿는 테스트를 실행합니다.
     - `agent-fragments`
     - `renderAgentProfile`
     - `effective-doc`
     - `verification-common`
     - `installer/manifest.mjs`
   - 예상 집합: 위 계약 테스트 목록에 `package.test.mjs`와 이를 참조하는 설치 테스트를 더한 것입니다.
2. **통합 — 해당하지 않습니다.** base 이후 merge, rebase, cherry-pick이 없습니다. 근거가 되는 이력은 Orchestrator가 인용합니다.
3. **의존성·설정 — 해당하지 않습니다.**
   - `package.json`, lockfile, 런타임 버전, 러너 설정이 바뀌지 않습니다.
   - `MANIFEST.sha256`과 fixture는 무결성 데이터이며, 계약 테스트로 확인합니다.
4. **공개 인터페이스 — 해당하지 않습니다.** export, CLI 옵션, 설정 키, 파일 이름이 바뀌지 않고, pin ID도 유지됩니다.

**새 실패:** Implementer → Tester 재검으로 처리합니다.

### 2. 승인된 full regression (AC10, OD1·UD2)

**명령 집합 (읽기 전용으로 확인)**

Node:
```
node tests/node/run-suites.mjs --test-reporter=tap --test-timeout=300000 > <LOG>/node.tap 2>&1
```
- `run-suites.mjs`는 최상위 `tests/node/*.test.mjs`를 병렬로 실행합니다.
- `SERIAL`로 지정된 `role-bridge-run`과 `role-routing-dispatch`는 `--test-concurrency=1`로 따로 실행합니다.
- 추가 인자는 두 호출 모두에 전달됩니다.
- timeout 300초는 AJ5의 "기록 없음" 기본값입니다. 지금 있는 기록은 그룹 단위뿐이라 테스트별 기록이 없습니다.

Python:
```
python3 -B -m unittest discover -s tests -p 'test_*.py' -v > <LOG>/py.log 2>&1
```
- unittest에는 내장 per-test timeout이 없습니다. 그래서 timeout은 두지 않고 정체 규칙만 적용합니다.
- `python3 --version`이 3.12 이상이면 `--durations=10`을 붙입니다. 그보다 낮으면 경과 시간 합계만 보고합니다(AJ-P6).

**Inventory:** Orchestrator가 dispatch 전에 기록합니다.
- `tests/node/*.test.mjs`
- `tests/test_*.py`
- 어떤 명령도 수집하지 않는 테스트 파일(예: 하위 디렉터리의 `*.test.mjs`). 이 파일은 not run으로 기록합니다.
- CI 정의 `.github/workflows/native-prebuilds.yml`, `npm-publish.yml`. 읽기 전용으로 확인합니다.

**shard와 chunk:** 잠정 판단은 둘 다 쓰지 않는 것입니다.
- 기록된 실행 시간은 호스트 Node 약 640초, Python 약 61초입니다. bridge `arc_tester`의 lease 60분보다 훨씬 짧습니다.
- sandbox에서 10분 넘게 멈춘 사례는 chunk가 아니라 정체 규칙으로 처리합니다.
- bridge 플랫폼의 명령당 도구 시간 제한은 아직 확인하지 못했습니다. Orchestrator가 dispatch 전에 확인합니다. 그 제한이 예측 실행 시간보다 짧으면 N6에 따라 chunk 목록과 이유를 브리프에 적습니다.
- 같은 Tester 안에서 Python을 먼저 실행하고, 이어서 Node를 직렬로 실행합니다.

**R-Codex:** final-mode Tester(tester route는 codex)가 같은 dispatch를 이어서 후속으로 실행합니다. 세그먼트마다 lease가 새로 시작합니다.

**R-Claude:** OD-P1 결정에 따라 실행하지 않습니다(미검증, 후속 과제). 아래 항목은 후속 과제에서 쓸 브리프 조건입니다.
- 브리프: `mode: final`. 명령과 inventory는 R-Codex와 같습니다.
- 실패 분류는 정적 검사로만 합니다. base 재실행은 Orchestrator가 지시할 때만 합니다.
- 확보 방법은 OD-P1에 따릅니다.
- 두 실행은 같은 full regression 기록에 남깁니다(AJ-P4).

**브리프에 넣을 규칙 블록**

OD2에 따라 설치된 프로필은 바꾸지 않으므로, 새 규칙은 브리프로 전달합니다. R-Codex, R-Claude, B0 브리프에 아래 블록을 그대로 넣습니다.

```
Run rules (verification-common.md @<HEAD>, RP-<N2..N8>):
- Foreground only; wait on the tool-managed session via completion notification or the longest supported output wait; no `&`/`nohup`/`setsid`.
- Logs: one log per command under <LOG> (outside every worktree); read results from logs.
- No-progress limit: 10 minutes of no log growth = stall → stop, confirm exit, environment block. Same if a tool per-command limit ends the command.
- Per-test timeout: Node `--test-timeout=300000`; Python none (no built-in option).
- On any unfinished command report: command, elapsed time, last completed test name, completed files, incomplete and not-run files against this inventory: <inventory>, log path.
- Report per-file durations and the ten slowest files and tests per suite run.
- Chunks: <none | list + reason>; never split on your own.
- Record `git status --porcelain` at start and end; do not edit anything.
```

**B0 (full regression baseline)**
- 담당: fresh Tester, `mode: baseline`. 명령과 규칙 블록은 위와 같습니다.
- 실행 위치: `<git-common-dir>/arc/base/bridge-full-regression`. `89a34347`을 detached로 체크아웃합니다.
- Orchestrator가 준비할 것: `build/native/<tuple>`(`node scripts/build-native.mjs`)과 필요한 의존성
- 그 위치에서 실행이 막히면 규칙 L50의 대체 경로를 따릅니다.

**AC10 판정**

아래가 관찰되면 통과입니다.
- 브리프의 제한이 적용되었습니다.
- 로그가 worktree 밖에 남았습니다.
- 끝나지 않은 실행은 AC2 형식으로 보고되었습니다.
- 파일별 시간이 보고되었습니다.
- 멈춘 테스트는 이름 있는 실패나 미완료 목록으로 드러났습니다.

그 밖의 처리는 다음과 같습니다.
- sandbox에 민감한 테스트에서 일어난 정체는 unverified로 기록하고 사용자에게 처리를 넘깁니다. AC10 실패로 보지 않습니다.
- Gemini와 Grok의 실환경 실행은 unverified입니다(GG1, 크레딧).
- Orchestrator는 보고된 시간을 정본 기록의 "Prior run times"에 추가합니다(규칙 4).

### 3. 최종 Reviewer

**시점:** 위 최종 Tester 작업이 모두 끝난 뒤, 전체 변경을 대상으로 1회 실행합니다.

**검토할 것**
- 새 문장이 기존 규칙과 모순되지 않는지 확인합니다.
  - L16과 L46 사이의 shard와 chunk 경계
  - 미완료 보고에서 사용자 선택으로 이어지는 흐름
  - RP-540이 한 번만 나오는지
- fragment와 공유 규칙의 의미가 같은지 확인합니다.
- 문구가 플랫폼 중립인지 확인합니다.
- 다른 언어 예시가 정확한지 확인합니다.
  - Node `--test-timeout`
  - Go `-timeout`, `-json`
  - Jest `--testTimeout`
  - pytest `--junitxml`
- pin, golden, `renderingBaseline`의 변경이 범위 안인지 확인합니다.

**지적 처리:** Implementer → Reviewer 순서로 처리합니다. 수정은 커밋하지 않은 상태로 두고, 수락한 뒤 follow-up 커밋 1개로 만듭니다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| AJ-P1 | T1 하나로 구성합니다. | 공유 규칙, fragment, pin, golden, `renderingBaseline`, MANIFEST가 같은 문장과 해시를 함께 고정합니다. 나누면 재생성을 두 번 해야 하고, 나눠서 얻는 독립 가치가 없습니다. |
| AJ-P2 | `*/agents/arc-tester.*`는 바꾸지 않습니다. | 내용이 자리표시자이고 설치할 때 렌더링됩니다. AC8은 렌더링 테스트로 확인합니다. |
| AJ-P3 | final mode의 관련 테스트는 L12를 고치지 않고 L10의 정의로 적용합니다. | L12가 "three categories above"를 인용하므로, L10만 고쳐도 적용됩니다. |
| AJ-P4 | R-Codex와 R-Claude를 같은 승인 기록에 둡니다. | 규칙 L44는 shard가 아닌 새 Tester를 허용하지 않습니다. R-Claude는 그 예외이며, 근거는 UD2와 OD1의 명시 결정입니다. |
| AJ-P5 | R 실행은 직렬로 하고, B0가 도는 동안 T1 커밋을 미룹니다. | 상태를 공유하는 테스트가 있고, `refsChanged`/`changedPaths`로 실패한 선례가 있습니다. |
| AJ-P6 | Python 파일별 시간은 3.12 이상의 `--durations`로만 보고합니다. | 내장 옵션만 쓴다는 AJ4 원칙을 따릅니다. |
| AJ-P7 | 규칙 블록을 B0 브리프에도 넣습니다. | 같은 명령, 같은 sandbox이므로 넣어도 결과물이 달라지지 않습니다. |
| AJ-P8 | 기존 pin 문장은 바꿔야 할 때만 바꾸고 ID를 유지하며, 새 문장에는 새 pin을 붙입니다. | pin 변경을 최소화하고, 다른 테스트 파일과의 중복 금지 규칙을 지키기 위해서입니다. |
| AJ-P9 | F3에는 "longest supported wait"를 씁니다. | 기존 step 2의 금지 문구("sleep loops or short status checks")와 맞춥니다. |

## 열린 결정

### OD-P1: R-Claude 확보 방법 (사용자 결정 대기)

**확인한 사실 (Orchestrator)**
- route는 role 플랫폼이 host와 같으면 `native`, 다르면 `bridge`로 정해집니다(`lib/runtime/role-routing.mjs:216,244`).
- dispatch마다 플랫폼을 지정하는 옵션은 없습니다.
- 따라서 Claude host에서는 Claude Tester가 bridge로 돌 수 없고, native로만 돕니다.

**결정 (사용자, 2026-12-01):** R-Claude는 미검증으로 기록하고 후속 과제로 남깁니다. 이번에는 Codex bridge만 실제로 실행합니다. Claude bridge 확인은 Claude가 아닌 호스트(예: Codex 세션)에서 하는 후속 과제입니다. 최종 보고에서는 Gemini·Grok과 함께 미검증으로 적습니다.

## 확인 필요 사항 (Orchestrator)

- bridge 플랫폼별 명령당 도구 시간 제한. chunk 판단에 씁니다.
- B0 base 작업 위치의 전제 조건: native build, 의존성
- inventory 확정

## 자체 검토

- **범위:** 설계의 변경 파일과 무변경 파일을 모두 분류했습니다. agents는 무변경으로 다시 분류했습니다.
- **AC 연결:** AC1–AC10을 모두 T1의 완료 기준이나 최종 단계에 연결했습니다.
- **규칙 준수:**
  - Reviewer는 작업별 검사에 넣지 않았습니다.
  - task Tester는 full regression을 실행하지 않습니다.
  - B0는 계획 step이 아닙니다.
- **hash pin:** 4종을 처음부터 허용 목록에 넣었습니다. `instruction-contracts`와 `runtime-versions`는 근거와 함께 제외했습니다.
- **명령:** 모두 직접 명령입니다.
- **남은 위험**
  - 정확한 문안이 금지 구절이나 pin 중복 검사에 걸릴 수 있습니다. 보류 조건에 넣었습니다.
  - B0와 Implementer가 동시에 돌 때 bridge가 실패할 수 있습니다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-01 15:09 +0900 | 첫 승인 | T1, 최종 검증 | Planner 초안, Orchestrator 저장 |
| v1.1 | 2026-12-01 15:13 +0900 | 실행 중 개정 | T1 | Step 0 보류(검색어 다중 일치)를 받아 기존 pin 처리를 표로 확정. Tester fragment의 기존 문장 교체가 RP-540 블록 동일성 테스트를 깨므로, 교체 대신 블록 뒤에 F6을 추가하는 방식으로 바꿈. 의미는 v1과 같음 |
| v1.2 | 2026-12-01 15:15 +0900 | 실행 중 개정 | T1 | 두 번째 Implementer의 Step 0 보류: F1·F2 삽입 위치가 기존 pin RP-483, RP-493, RP-494를 끊음. F1·F2를 step 1 줄 끝(RP-839 뒤)으로 옮기고, F6을 Step 1 pin 목록에 명시. 문장과 의미는 그대로 |
| v1.3 | 2026-12-01 15:58 +0900 | 실행 중 개정 | T2 (신규) | 최종 Reviewer 지적 F-1~F-6과 질문 Q2를 사용자 결정 "전부 반영"에 따라 T2로 반영. 알려진 실패 처리 결정 기록 |
