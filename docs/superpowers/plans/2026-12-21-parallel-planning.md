# 병렬 계획 개선 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. ARC에서는 이 문구보다 ARC 역할·커밋·Tester 규칙이 우선합니다.

**Goal:** 독립 task가 실제로 동시에 진행되도록 ARC의 계획·디스패치·커밋·검사 규칙을 고칩니다.

**Architecture:** 규칙은 `shared/skill/references/*-common.md`의 anchor 세 곳에만 정의하고, 조각과 SKILL은 인용만 합니다. 런타임 코드는 바꾸지 않습니다.

**Tech Stack:** Markdown 지침, `node --test`, Python `unittest`

**Spec:** `docs/superpowers/specs/2026-12-21-parallel-planning-design.md` (SHA-256 `270805659db7cef8e261075b115e35372600f283d3de8dc449f2166663b40c4a`). 2026-12-21 사용자가 승인한 버전(`bf92d0fb6c7bc84dfc1d9fb975983abad6318585d04d7aad3f2f671f3e37bd40`)에서 사용자 지시로 Scouter 내용을 뺀 것입니다.

**대상:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/parallel-planning-scouter-documents`, base `3cd4c10ff0a51e53b512f5235f3e87df35d856bb`

## Global Constraints

- `src/`, `lib/policy/`, `lib/installer/`, `*/agents/`, `writing-plans.md`, `package.json`, `package-lock.json`은 바꾸지 않습니다.
- 한 정의는 한 곳에만 둡니다. 규칙 문장에는 ARC 고유 경로를 쓰지 않고 예시에만 씁니다.
- 설치, 가상환경 생성, 도구 체인 변경을 하지 않습니다.
- Git 작업은 Orchestrator만 합니다. 이 계획에는 push, merge, publish가 없습니다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1 | none | 규칙 네 문서가 서로를 인용하고 같은 `rule-pins.json`과 계약 테스트를 쓰므로 나누면 차례로만 진행됩니다 |

## Deferred Artifacts

없음. task가 하나이므로 공유 생성물도 T1 안에서 갱신합니다.

---

### Task 1 (T1): 병렬 계획과 실행 규칙

**Files:**
- Create: `tests/node/parallel-plan-contract.test.mjs`
- Modify: `shared/skill/references/planning-common.md`, `commit-common.md`, `coordination-common.md`, `verification-common.md`, `lib/prompts/agent-fragments.json`(`planner.task-shape`, `tester.verification-steps`), `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`
- Fixture와 고정값: `tests/node/fixtures/rule-pins.json`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`(`renderingBaseline`만), `MANIFEST.sha256`

**Parallel:**
- Batch: B1
- After: none
- Paths: `shared/skill/references/planning-common.md`, `shared/skill/references/commit-common.md`, `shared/skill/references/coordination-common.md`, `shared/skill/references/verification-common.md`, `lib/prompts/agent-fragments.json`, `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`, `tests/node/parallel-plan-contract.test.mjs`, `tests/node/fixtures/rule-pins.json`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/plan.test.mjs`, `MANIFEST.sha256`
- Shared: none
- Serial reason: none

**Interfaces:**
- Produces: anchor `parallel-plan-fields`, `bridge-commit-window`, `concurrent-task-overlap`과 brief 필드 `deferredArtifacts`, `concurrentTasks`, `deferredChecks`

- [ ] **Step 1: 실패 테스트를 씁니다** (`tests/node/parallel-plan-contract.test.mjs`)

테스트에는 pin 전문을 넣지 않습니다. `rule pin texts appear in no other test file` 검사가 중복을 거부하기 때문입니다.

```js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = name => fs.readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const refs = 'shared/skill/references/';
const platforms = ['claude', 'codex', 'gemini', 'grok'];
const sources = [
  ...fs.readdirSync(new URL('../../' + refs, import.meta.url)).filter(name => name.endsWith('.md')).map(name => refs + name),
  'lib/prompts/agent-fragments.json', ...platforms.map(name => `${name}/skill/SKILL.md`),
];
const count = (text, part) => text.split(part).length - 1;
const section = (text, id) => {
  const start = text.indexOf(`<a id="${id}"></a>`);
  assert.notEqual(start, -1, id);
  const end = text.indexOf('<a id="', start + 8);
  return text.slice(start, end === -1 ? undefined : end);
};
const fragment = id => JSON.parse(read('lib/prompts/agent-fragments.json')).fragments.find(entry => entry.id === id).text;

test('each parallel rule is defined in exactly one instruction source', () => {
  for (const [file, part] of [
    ['planning-common.md', '<a id="parallel-plan-fields"></a>'],
    ['planning-common.md', '| `Serial reason` |'],
    ['planning-common.md', 'pass without the up-to-date artifact'],
    ['coordination-common.md', '<a id="bridge-commit-window"></a>'],
    ['coordination-common.md', '| Implementer | `deferredArtifacts` |'],
    ['verification-common.md', '<a id="concurrent-task-overlap"></a>'],
    ['verification-common.md', 'imports or runs a module inside'],
  ]) {
    assert.equal(count(read(refs + file), part), 1, part);
    assert.equal(sources.reduce((sum, name) => sum + count(read(name), part), 0), 1, part);
  }
});

test('plan fields define the block, two header tables and ARC names only as an example', () => {
  const text = section(read(refs + 'planning-common.md'), 'parallel-plan-fields');
  for (const field of ['Batch', 'After', 'Paths', 'Shared', 'Serial reason']) {
    assert.ok(text.includes(`- ${field}: `) && text.includes(`| \`${field}\` |`), field);
  }
  assert.ok(text.includes('**Parallel:**') && text.includes('## Parallel Map') && text.includes('## Deferred Artifacts'));
  const rules = text.split('\n').filter(line => !line.startsWith('Example (ARC repository):')).join('\n');
  assert.doesNotMatch(rules, /MANIFEST\.sha256|installer-parity|rule-pins|update-manifest/);
});

test('commit, coordination and verification carry the execution rules', () => {
  assert.match(read(refs + 'commit-common.md'), /only to artifacts listed in the plan's Deferred Artifacts table/);
  assert.match(read(refs + 'commit-common.md'), /until the integration task is accepted and committed/);
  const coordination = read(refs + 'coordination-common.md');
  assert.equal(coordination.includes('DO NOT prepare the next dispatch of the same workflow'), false);
  assert.match(coordination, /holds only dispatches that depend on that dispatch's result/);
  assert.match(coordination, /makes no commit, branch move or other ref change in that worktree\. This applies to every bridge role/);
  const steps = section(coordination, 'bridge-commit-window').split('\n').filter(line => /^\d\. /.test(line));
  assert.equal(steps.length, 4);
  const overlap = section(read(refs + 'verification-common.md'), 'concurrent-task-overlap');
  for (const part of ['(a)', '(b)', '(c)', '`deferred-overlap`', 'every Implementer in the cycle', 'same Tester']) {
    assert.ok(overlap.includes(part), part);
  }
});

test('fragments and skills cite the definitions', () => {
  assert.match(fragment('planner.task-shape'), /planning-common\.md#parallel-plan-fields/);
  assert.match(fragment('tester.verification-steps'), /verification-common\.md#concurrent-task-overlap/);
  assert.match(fragment('tester.verification-steps'), /"no overlap"/);
  for (const platform of platforms) {
    assert.match(read(`${platform}/skill/SKILL.md`), /first ready batch concurrently within capacity.*planning\.md#dependency-and-readiness-record/);
  }
});
```

- [ ] **Step 2: RED를 확인합니다**

Run: `node --test --test-reporter=tap tests/node/parallel-plan-contract.test.mjs`
Expected: 네 테스트가 모두 실패합니다.

- [ ] **Step 3: `planning-common.md`를 고칩니다**

`<a id="dependency-and-readiness-record"></a>` 바로 앞에 넣습니다.

`````markdown
<a id="parallel-plan-fields"></a>
### Parallel plan fields

Split work that can proceed independently by default. Put this block in every top-level task after `**Files:**` and before `**Interfaces:**`:

```markdown
**Parallel:**
- Batch: B1
- After: none
- Paths: `src/api/users.ts`, `tests/users.test.ts`
- Shared: `docs/catalog.json` (deferred), `package-lock.json` (in-task)
- Serial reason: none
```

| Field | Format | Rule |
|---|---|---|
| `Batch` | `B<integer>` | Tasks of one batch MAY start together once their `After` is met. Numbers follow the possible start order. |
| `After` | Task IDs or `none` | List only predecessors whose result, contract or artifact the task needs. |
| `Paths` | Path list | Paths the task's Implementer may change, with the meaning of runtime `allowedPaths`; a trailing `/` is a directory prefix. `Paths` of tasks in one batch MUST NOT overlap. |
| `Shared` | `<path> (deferred\|in-task)` list or `none` | Shared artifacts, contracts and resources, classified below. |
| `Serial reason` | Sentence or `none` | Required when `After` is not `none`, and when a task without a dependency is in another batch. A general reason such as list order or safety is invalid. |

After Global Constraints, the plan header carries these two tables:

```markdown
## Parallel Map
| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | T1, T2 | none | — |
| B2 | T3 | T1 | uses the schema T1 produces |
| B3 | TI | T1–T3 | integrates shared artifacts |

## Deferred Artifacts
| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `docs/catalog.json` | `<regenerate command>` | `<check command>` | TI |
```

**Shared artifact classification:** A shared artifact is `deferred` when the checks of every intermediate task that affects it pass without the up-to-date artifact; otherwise it is `in-task`. Judge snapshots and golden files by this test, not by their kind.

- `deferred`: intermediate tasks leave the artifact unchanged, and one final integration task regenerates and checks it once.
- `in-task`: the task regenerates the artifact itself. Only tasks that hold the same artifact as `in-task` run one after another.

Example (ARC repository): `MANIFEST.sha256`, `tests/installer-parity.json` and the installed baseline hashes are `deferred`; `package-lock.json` in a dependency change and `tests/node/fixtures/rule-pins.json` in a pinned wording change are `in-task`.

**Integration task:** Its `After` lists every task that affects a deferred artifact, its `Paths` are the deferred artifacts, and its steps are the table's Regenerate and Check commands. It follows the normal Implementer, task Tester, acceptance and commit path.

`````

"Dependency and readiness record"의 첫 문단 끝에 다음 문장을 붙입니다.

`Take the initial ready batch, predecessors, resources and serialization reasons from the approved plan's Parallel Map and task blocks under [Parallel plan fields](planning-common.md#parallel-plan-fields). When Orchestrator serializes differently from the plan, record the reason; an invalid \`Serial reason\` is corrected in the plan.`

- [ ] **Step 4: `commit-common.md`를 고칩니다**

:47 문단 다음에 두 문단을 넣습니다.

```markdown
In a plan with deferred artifacts, a verified intermediate commit means that the task's own checks passed. The consistency check of a deferred artifact moves to the integration task. This exception applies only to artifacts listed in the plan's Deferred Artifacts table under [Parallel plan fields](planning-common.md#parallel-plan-fields). In such a plan, DO NOT request or perform push, merge or publish until the integration task is accepted and committed; explicit user authorization is still required.

On the bridge route, commit accepted tasks under the [bridge commit window](coordination-common.md#bridge-commit-window). On the native route, commit each accepted task's paths right after acceptance.
```

- [ ] **Step 5: `coordination-common.md`를 고칩니다**

1. :214의 `; DO NOT prepare the next dispatch of the same workflow before both are recorded.`를 다음으로 바꿉니다.
   `. An unrecorded terminal event holds only dispatches that depend on that dispatch's result. Prepare and start independent task dispatches of the same ready batch together within capacity.`
2. :307의 `...or other ref change in that worktree.` 바로 뒤에 spec 5.5의 인용문 전체를 글자 그대로 붙입니다.
3. :307 항목 다음에 넣습니다.

```markdown
<a id="bridge-commit-window"></a>
#### Bridge commit window

Use this when a task is accepted while a bridge dispatch whose workspace is the same worktree is `starting`, `running` or `unknown`.

1. Prepare and start no new dispatch, of any role, whose workspace is that worktree.
2. Wait until every running dispatch there is terminal. Resolve `unknown` first; make no commit before it is resolved.
3. Commit accepted tasks in acceptance order, one focused commit per task with only that task's paths, and verify SHA, content and HEAD after each commit under [commit](commit-common.md#shared-checkout-coordination).
4. Reassess readiness and resume dispatching, including tasks these commits released.

A dispatch whose workspace is a different checkout is unaffected. The native route has no bridge snapshot comparison and commits right after acceptance.
```

4. Context discipline의 `For Criteria, quote ...` 문단 다음에 넣습니다.

```markdown
Item 3 also carries these value fields. Omit a field that does not apply, and cite definitions by anchor instead of repeating them.

| Role | Field | Format | Omit when |
|---|---|---|---|
| Implementer | `deferredArtifacts` | Path list | The task has no deferred artifact |
| Task Tester | `concurrentTasks` | `[{taskId, paths}]` | No other unaccepted running or ready task shares the worktree |
| Task Tester | `deferredChecks` | Check command list | No check moved to the integration task |

`concurrentTasks` lists at most 10 tasks. When one task has more than 20 paths, summarize them as directory prefixes ending in `/` that cover every original path. Above 10 tasks, cite the plan path and its Parallel Map and list only the running task IDs.
```

- [ ] **Step 6: `verification-common.md`를 고칩니다**

:10의 Task mode 문단 다음에 넣습니다.

```markdown
<a id="concurrent-task-overlap"></a>
**Concurrent task overlap:** For each other task in the brief's `concurrentTasks` that is not yet accepted, a related test item of this task overlaps when (a) the test file or a fixture it uses is inside that task's paths, (b) the test imports or runs a module inside those paths, or (c) the test reads as data a file inside those paths or an output generated, rendered or installed from one. Apply the required pinning search to those paths as well, and read the imports of the selected test files for (b); this is not a reverse dependency search. Run every item that does not overlap at once. Report each overlapping item as `deferred-overlap` with the item, the overlapping task ID and the criterion. After the overlapping tasks are accepted, Orchestrator reuses the same Tester to run only the remaining items. When tasks overlap each other, including a cycle of three or more, DO NOT wait for acceptance: once every Implementer in the cycle is terminal, run the overlapping items in task order, and rerun them if any of those tasks changes afterward. The task is accepted only after every item has run and passed. A plan puts tasks that clearly overlap each other in different batches with that `Serial reason`; Orchestrator MAY delay a Tester dispatch when the plan already shows the overlap.
```

- [ ] **Step 7: 조각과 SKILL을 고칩니다**

- `planner.task-shape` 끝에 붙입니다: ` Give every top-level task the \`**Parallel:**\` block and the plan header the Parallel Map and Deferred Artifacts tables, following installed ARC \`references/planning-common.md#parallel-plan-fields\`.`
- `tester.verification-steps`의 3번 항목 끝에 붙입니다: ` In task mode, when the brief lists \`concurrentTasks\`, follow installed ARC \`references/verification-common.md#concurrent-task-overlap\` and report the paths searched for overlap and each \`deferred-overlap\` item with its task ID and criterion, or "no overlap".`
- 네 `SKILL.md`의 `Each top-level task (one plan task, ...` 문단 다음에 같은 한 줄을 넣습니다: `At plan execution, start the approved plan's first ready batch concurrently within capacity under [planning](references/planning.md#dependency-and-readiness-record).`

- [ ] **Step 8: `rule-pins.json`을 손으로 갱신합니다**

이 파일의 재생성 스크립트는 찾지 못했습니다. `pinned-outputs.json`의 갱신 방법도 "Update the pinned instruction text to match the approved rule changes"입니다.
1. `node --test tests/node/rule-pins.test.mjs`를 실행합니다. `RP-…/platform`으로 실패한 pin은 이번에 바꾼 문장인지 확인하고 그 `text`만 새 문장으로 바꿉니다. 바꾸지 않은 문장이면 원본 편집을 되돌립니다. :307 관련 `RP-853`은 그대로 통과해야 합니다.
2. 새 항목은 `rules` 끝에 `id`(현재 최댓값 + 1부터), `doc`, `platforms`(네 플랫폼), `text`, `origin`(`["docs/superpowers/plans/2026-12-21-parallel-planning.md:T1"]`), `category` 순서로 추가합니다. `text`는 본문에서 끊기지 않는 문장 전체입니다.

| doc | text로 쓸 문장 | category |
|---|---|---|
| `planning` | `A shared artifact is \`deferred\` when ...`로 시작하는 문장 | `permission` |
| `planning` | `` `Paths` of tasks in one batch MUST NOT overlap. `` | `prohibition` |
| `commit` | `In such a plan, DO NOT request or perform push, ...`로 시작하는 문장 | `external` |
| `coordination` | `An unrecorded terminal event holds only ...`로 시작하는 문장 | `permission` |
| `coordination` | spec 5.5 인용문의 첫 문장 | `git` |
| `coordination` | bridge commit window 1단계 문장(번호 제외) | `git` |
| `verification` | `The task is accepted only after every item has run and passed.` | `approval` |
| `core` | Step 7의 SKILL 한 줄 | `permission` |

- [ ] **Step 9: 공유 생성물을 갱신합니다**

1. `node scripts/update-manifest.mjs`를 실행합니다. Expected: `Updated manifest (N files)`
2. `node tests/node/fixtures/installed-layout.mjs --diff`로 바뀐 항목이 이 task의 지침 파일에서 온 것인지 확인한 뒤 `--write`를 실행합니다. 무관한 파일이 있으면 쓰지 않고 보고합니다.
3. `node --test tests/node/plan.test.mjs`를 실행해 실패한 `renderingBaseline` 키만 actual 값으로 바꿉니다.
4. `node scripts/update-manifest.mjs`를 다시 실행합니다.

- [ ] **Step 10: GREEN을 확인합니다**

Run: `node --test --test-reporter=tap tests/node/parallel-plan-contract.test.mjs tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/agent-fragments.test.mjs tests/node/instruction-layout.test.mjs tests/node/test-scope-contract.test.mjs tests/node/role-policy.test.mjs tests/node/global-config.test.mjs`
Run: `node --test --test-reporter=tap tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs tests/node/package-references.test.mjs`
Run: `python3 -B -m unittest discover -s tests -p test_arc_policy.py`
Run: `python3 -B -m unittest discover -s tests -p test_harness_contract.py`
Run: `python3 -B -m unittest discover -s tests -p test_claude_payload.py`
Run: `node scripts/update-manifest.mjs --check`
Run: `node scripts/check-installer-parity.mjs`
Expected: 모두 통과합니다. 서로 독립이므로 동시에 실행해도 됩니다.

- [ ] **Step 11:** Orchestrator가 수락 후 커밋합니다: `feat(prompts): 병렬 계획 필드와 묶음 커밋 규칙 추가`

**AC:** AC1~AC13
**고정하는 소비자:** `scripts/related-tests.mjs`가 네 고정값(`manifest`, `installed-layout`, `rendering-baseline`, `rule-pins`)을 확인했습니다. `src/`를 바꾸지 않으므로 `runtime-hash`는 해당하지 않습니다.
**task Tester:** Step 10의 명령, `git diff --exit-code 3cd4c10ff0a51e53b512f5235f3e87df35d856bb -- shared/skill/references/writing-plans.md src lib/policy lib/installer claude/agents codex/agents gemini/agents grok/agents`, 바뀐 원천에 대한 `scripts/related-tests.mjs` 대조
**보류 조건:** 이 계획에 없는 파일의 고정값이 깨지면 편집하지 말고 보고합니다.

---

## 최종 검증

T1을 커밋한 뒤 새 `mode: final`, `finalScope: initial` Tester가 HEAD에서 한 번 검사합니다. 배정하기 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻습니다. 기록된 사용자 결정은 아직 없습니다.

- **계약 테스트와 관련 테스트(출처 T1):** Step 10의 모든 테스트
- **검사 스크립트:** `node scripts/update-manifest.mjs --check`, `node scripts/check-installer-parity.mjs`, `node scripts/update-role-policy.mjs --check`, `node scripts/build.mjs --check`
- **잠정 대체 검사 판단:** (1) 공유 모듈은 `agent-fragments.json`이 해당하며 렌더링 소비자를 역추적합니다. 후보는 `tests/node/gemini-install.test.mjs`, `tests/node/grok-install.test.mjs`, `tests/node/preset.test.mjs`입니다. (2) 외부 변경 통합, (3) 의존성·빌드 설정, (4) 공개 인터페이스 제거·변경은 해당 없습니다.
- **최종 동작 확인:** 없음. 바뀌는 것은 지침 문장이고, 설치 결과는 `installed-layout-golden`이 확인합니다. 실제로 동시에 착수되는지는 설치한 뒤 다음 계획에서 드러납니다.
- **최종 Reviewer:** 공유 정책 문서를 바꾸므로 final-mode Tester가 끝난 뒤 독립 Reviewer 1명이 base..HEAD 전체를 한 번 검토합니다. 중점은 규칙끼리의 모순, 교착, 정의 중복입니다.

## 수락 기준 연결

| AC | 증거 |
|---|---|
| AC1~AC10 | `parallel-plan-contract`, AC2는 `writing-plans.md` diff, AC7의 금지 문장은 `RP-853` |
| AC11 | brief 표 검토(Reviewer) |
| AC12 | task Tester의 `git diff --exit-code` |
| AC13 | Step 10의 고정값 검사와 스크립트 |

## 저자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | task 하나로 진행 | 같은 고정값과 테스트를 공유해 나눠도 동시에 진행할 수 없습니다 |
| PJ2 | 새 anchor는 `*-common.md#…`로 직접 인용 | 플랫폼별 참조 파일에 같은 anchor를 추가하지 않아도 됩니다 |

## Open Decisions

없음.
