# final Tester 게이트 강화 구현 계획

> **에이전트 작업자용:** 필수 하위 스킬은 superpowers:subagent-driven-development입니다. ARC에서는 태스크마다 새 Implementer와 Tester를 쓰고, 최종 Reviewer는 1회입니다. 단계는 체크박스(`- [ ]`)로 추적합니다.

**목표:** 다음 세 가지를 막습니다.
- 최종 Reviewer correction loop 중의 `mode: final` Tester
- 수정 뒤 전체 회귀 재실행
- final Tester 요청 종류(`finalScope`)와 workflow 이력의 불일치

막는 수단은 런타임 `prepare-dispatch`/`resume` 보류와 규칙 문구·Tester 프로필입니다.

**구조:**
- `prepare-dispatch`는 `arc_tester` + `mode:'final'` 요청에 `finalScope`(`initial|shard|recheck`)를 필수로 받습니다. 받은 값은 lease `gate`에 3키로 기록합니다.
- plan workflow에서는 routing lock 안에서 두 가지를 판정합니다. correction loop면 `final_review_loop_active`, 허용 집합 밖이면 `final_scope_mismatch`입니다.
- bridge `resume`도 같은 workflow lease 집합으로 같은 두 코드를 판정합니다.
- 판정 helper는 `lib/runtime/role-routing.mjs` 한 곳에 둡니다. `role-bridge.mjs`는 이 helper를 import합니다.
- 문구는 `verification-common.md`, `coordination-common.md`, 4개 플랫폼 `handoff-prep.md`, `agent-fragments.json`에서 바꾸고, `rule-pins.json`으로 고정합니다.

**기술 스택:** Node >=22 ESM, node:test(`tests/node/*.test.mjs`), Python 3 unittest(`tests/test_*.py`).

**Spec:** `docs/superpowers/specs/2026-12-15-final-tester-gate-design.md`
- 개정 0, SHA-256 `fd69b0270f002521711a766d6ab7c82c741b1b898a4978b9314ba432e2aa82c5`
- 2026-12-15 사용자 승인(사용자 답변 "승인")
- 개정 1(plan 개정 1과 함께 2026-12-15 사용자 승인)
- 개정 2(plan 개정 4와 함께 2026-12-15 사용자 승인)

**대상:** 현재 checkout. 사용자가 직접 선택했습니다.
- `/Users/ma-24-007/Desktop/workspace/arc/.claude/worktrees/mcp-server`, `feat/mcp-server`
- 작성 기준 HEAD `a2c2a13a`

**Plan 개정 1(2026-12-15):** T4 구현 중 확인한 테스트 고정 위치를 반영해 Task 4 파일 목록에 `tests/node/test-scope-contract.test.mjs`를, pin 목록에 `RP-483`을 추가했습니다(spec 개정 1, 제품 결정 아님). 영향 태스크: T4.

**Plan 개정 2(2026-12-15):** 사용자 결정("이번 plan에 태스크 추가")에 따라 Task 5를 추가했습니다. PR #108의 MCP 작업 T11(`3b2e000e`)이 `claude/skill/references/coordination.md`에 `## Runtime invocation path`를 추가하면서 `tests/test_claude_payload.py`의 기대 섹션 목록을 갱신하지 않아 생긴 기존 실패를 고칩니다. Task 4 수용 때 이 실패는 기존 실패로 분류합니다. 영향 태스크: T5(신규).

**Plan 개정 3(2026-12-15):** final-mode 전체 회귀에서 나온 새 실패 3건을 고치는 Task 6을 추가했습니다(제품 결정 아님). 영향 태스크: T6(신규).

**Plan 개정 4(2026-12-15):** 최종 Reviewer 지적 M1에 대한 사용자 승인에 따라 Task 7을 추가했습니다(spec 개정 2). Task 4의 `RP-1014`와 부재 테스트 지시 중 agent:tester 금지 문장 부분은 Task 7이 대체합니다. 영향 태스크: T7(신규).

**Orchestrator 확인(plan 저장 전):** `build/native`가 있습니다. rule pin 최대 ID는 `RP-1015`입니다. `python3 -B -m unittest tests/test_arc_policy.py`가 이 저장소에서 `OK`로 끝납니다. 네 플랫폼 `handoff-prep.md`의 80행은 바이트 단위로 같습니다.

## 전역 제약

- 입력 키는 `finalScope`, 값은 `initial`, `shard`, `recheck`입니다.
- 사유 코드는 `final_review_loop_active`, `final_scope_mismatch`입니다. `RELEASE_CONDITIONS`에서 `final_review_dispatch_active` 바로 다음에 이 순서로 둡니다. 문구는 spec 5.7과 바이트 단위로 같아야 합니다.
- `invalidFields`의 `expected`는 `'initial, shard, recheck'`(missing, invalid_value)와 `'arc_tester mode final only'`(not_allowed)입니다.
- releaseCondition 덧붙임은 기존 문구 뒤에 공백 하나를 두고 붙입니다(spec 5.4–5.6).
  - D1: `Reviewer <reviewerDispatchId> started after final Tester <finalTesterDispatchId>.`
  - 불일치: `Allowed finalScope: <initial, shard, recheck 순서로 ', ' 연결 | none>.`
  - resume 불일치: `An Implementer finished after this final Tester was created.`
- lease `version`은 4로 유지합니다. 새 `mode:'final'` gate는 `{kind:'tester', mode:'final', finalScope}`(키 순서 그대로), `task`/`baseline` gate는 `{kind:'tester', mode}`입니다. `finalScope`가 없는 2키 final gate는 legacy로 유효하며 판정에서는 `initial`로 봅니다.
- 결과에 새 키를 추가하지 않습니다. `finalTesterCheck`와 Reviewer gate의 판정·출력·순서는 바꾸지 않습니다(R6).
- 바꾸지 않는 파일과 이유:
  - `lib/policy/role-policy.json`, 플랫폼 `SKILL.md`, `tests/node/fixtures/instruction-contracts.json`: spec A7·U5
  - `src/mcp/tools.mts`: 입력을 불투명 객체로 전달합니다(Orchestrator 확인).
  - `*/agents/arc-tester.*` 템플릿: marker만 있습니다.
  - `tests/node/fixtures/bridge-args-golden.*`: bridge 인자가 바뀌지 않습니다.
  - `COOPERATIVE_RUNTIME_MODULES`, `RUNTIME_MODULE_PATHS`: 새 모듈이 없습니다.
- 재생성 순서: `lib/runtime/` 또는 배포 문서·조각을 바꾼 태스크는 자기 태스크 안에서 다음 순서로 실행합니다.
  1. `node scripts/update-runtime-assets.mjs`(runtime을 바꾼 경우만)
  2. `node scripts/update-manifest.mjs`
  3. `node tests/node/fixtures/installed-layout.mjs --write`
- `installed-layout.mjs`에는 `build/native`가 필요합니다. 없으면 `node scripts/build-native.mjs`를 1회 실행합니다. 실패하면 멈추고 Orchestrator에 보고하며, 대체 경로를 쓰지 않습니다.
- 명령은 Codex bridge Implementer/Tester가 그대로 실행할 수 있게 `node --test`를 직접 씁니다. npm alias는 쓰지 않습니다.
  - 프로젝트 runner(`tests/node/run-suites.mjs:5`)가 직렬로 선언한 파일은 `role-routing-dispatch.test.mjs`, `role-bridge-run.test.mjs`입니다. 이 둘은 따로 `node --test --test-concurrency=1 …`로 실행합니다.
  - 모든 명령 앞에 runner와 같은 `ARC_MCP_SYSTEM=off`를 붙입니다.
- Tester brief는 detached 실행을 지시하지 않습니다.
- 전체 테스트 묶음(`npm test`)이나 그것을 실행하는 명령은 어느 태스크의 필수 검사나 수용 기준도 아닙니다. 실행 여부는 Orchestrator가 final-mode Tester 배정 전에 사용자에게 묻습니다. 현재 기록된 사용자 요청이나 거절은 없습니다.
- 새 테스트 파일에는 rule pin 문장을 쓰지 않습니다. `rule-pins.test.mjs`의 "rule pin texts appear in no other test file" 규칙 때문입니다. 문서 문장의 존재 고정은 `rule-pins.json`으로만 합니다.

## Review Focus

1. **`finalScope`가 문자열이 아닌 값(`null`, `1`, `''`, `'INITIAL'`):** `invalid_value`로 거부해야 하고 lease가 생기면 안 됩니다. T1 `finalScope AC1 input rules`에서 다룹니다.
2. **Implementer 종료 시각이 initial 생성 시각과 같은 경우(`L === createdAt`):** 수정으로 보지 않습니다. `initial`, `shard`가 허용되고 `recheck`는 보류됩니다(`>`와 `<=` 경계). T1 표의 `boundary` 행에서 다룹니다.
3. **다른 workflow의 completed final Tester와 Implementer:** 허용 집합과 resume 판정에 영향을 주면 안 됩니다. T1 `other workflow` 행, T3 `resume ignores other workflow implementer`에서 다룹니다.
4. **correction loop 중 `mode:'task'` Tester의 prepare와 resume:** 보류되면 안 됩니다. T2 `final tester AC4 correction loop holds every finalScope`의 task 단언, T3 `resume of task tester in a correction loop is allowed`에서 다룹니다.
5. **resume 보류가 상태를 바꾸는지:** 보류된 resume 뒤에도 lease `segment`/`state`/`sessionId`/`child`가 그대로이고, segment 디렉터리가 생기지 않고, supervisor 시작 횟수가 0이어야 합니다. T3 두 보류 테스트에서 다룹니다.

---

## 파일 구조

| 파일 | 책임 | 태스크 |
|---|---|---|
| `lib/runtime/command.mjs` | `prepare-dispatch` 선택 키 `finalScope`, assignment 전달 | 1 |
| `lib/runtime/role-routing.mjs` | 입력 검사, 허용 집합, gate 생성(T1), correction-loop helper와 D1 보류(T2), resume 판정 helper(T3) | 1, 2, 3 |
| `lib/runtime/role-dispatch-store.mjs` | `validLeaseGate` 3키 final | 1 |
| `lib/runtime/role-dispatch-policy.mjs` | `final_scope_mismatch`(T1), `final_review_loop_active`(T2) | 1, 2 |
| `lib/runtime/role-bridge.mjs` | `resumeRoleDispatch` 보류 | 3 |
| `shared/skill/runtime/*.mjs` | 미러 재생성 | 1, 2, 3 |
| `shared/skill/references/verification-common.md`, `coordination-common.md`, `{claude,codex,gemini,grok}/skill/references/handoff-prep.md`, `lib/prompts/agent-fragments.json` | 문구 | 4 |
| `tests/node/fixtures/rule-pins.json` | pin 갱신·추가 | 4 |
| `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json` | 재생성 | 1, 2, 3, 4 |

## 실행 순서와 의존

```
Task 1 (D2) ──> Task 2 (D1) ──> Task 3 (resume) ──> Task 4 (문구·조각·pin) ──> Task 5 (Python 기대값)
최종: 모든 태스크 수용 → final-mode Tester → 최종 Reviewer 1회
```

- T2는 T1이 만드는 `finalScope` 입력과 `finalTesterRequestHolds`를 확장합니다.
- T3은 T1·T2 helper를 재사용합니다.
- T4 문구는 T1–T3에서 확정된 이름을 인용합니다.
- 모든 태스크가 `MANIFEST.sha256`과 golden을 재생성하므로 순서대로 진행합니다.

---

### Task 1: `finalScope` 입력, 3키 gate, 허용 집합과 `final_scope_mismatch`

**선행:** 없음

**파일**
- 수정: `lib/runtime/command.mjs`(:118 선택 키, :122-128 assignment)
- 수정: `lib/runtime/role-routing.mjs`
  - `assignmentProblems` :244-248 다음
  - `finalTesterCheckOf` :379-384를 helper로 분리
  - prepare 판정은 :591-599 다음에 분기 추가
  - reasons 매핑 :625-630
  - gate 생성 :639-641
- 수정: `lib/runtime/role-dispatch-store.mjs`(:26-30 `validLeaseGate`)
- 수정: `lib/runtime/role-dispatch-policy.mjs`(:107 다음에 `final_scope_mismatch`)
- 수정(테스트):
  - `tests/node/role-routing-dispatch.test.mjs`: AC10 :322-331 수정, 새 테스트
  - `tests/node/role-dispatch-store.test.mjs`
  - `tests/node/role-dispatch-policy.test.mjs`
  - `tests/node/role-bridge-resume.test.mjs`: `AC10 resume keeps tester gate` :124-146 수정
- 재생성: `shared/skill/runtime/{command,role-routing,role-dispatch-store,role-dispatch-policy}.mjs`, `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`
- Implementer `allowedPaths`: 위 파일 전부

**인터페이스**
- 사용: 기존 `hasStarted`, `TERMINAL_STATES`, `reason`
- 제공(`role-routing.mjs`):
  - `const FINAL_SCOPES = ['initial', 'shard', 'recheck']`
  - `lastImplementerTimeOf(implementers: Lease[]) → number | null`(내부)
    - 기존 :379-384 로직을 그대로 옮깁니다. `finalTesterCheckOf`도 이 helper를 씁니다.
  - `isFinalTesterLease(lease) → boolean`(내부)
    - `role==='arc_tester' && gate?.kind==='tester' && gate.mode==='final'`
  - `export function allowedFinalScopesOf({leases, workflowId}) → null | Array<'initial'|'shard'|'recheck'>`
    - plan workflow가 아니면 `null`입니다.
    - 배열은 항상 `initial, shard, recheck` 순서입니다.
    - 규칙은 spec 5.5와 3장 용어를 따릅니다.
      - `fixAfterFinal`: started final F 중 `L!==null && L>Date.parse(F.createdAt)`인 것이 있습니다.
      - initial: completed initial(legacy 포함)이 없고 `!fixAfterFinal`입니다.
      - shard: `state!=='cancelled'`인 initial 중 `createdAt`이 가장 늦은 I가 있고 `L===null || L<=Date.parse(I.createdAt)`입니다.
      - recheck: `fixAfterFinal`입니다.
  - `export function finalTesterRequestHolds({leases, workflowId, finalScope}) → Array<{code: 'final_review_loop_active'|'final_scope_mismatch', detail: string}>`
    - T1에서는 mismatch 항목만 만듭니다. detail은 `Allowed finalScope: … .`입니다.
    - `null`(plan 아님)이면 `[]`입니다.
  - prepare 결과: 허용된 final Tester의 `result.gate`와 lease `gate`는 `{kind:'tester', mode:'final', finalScope}`입니다.
- 제공(`role-dispatch-store.mjs`): `validLeaseGate('arc_tester', gate)`는 spec 5.2 (a) 또는 (b)일 때만 참입니다.
- 제공(`command.mjs`): `prepare-dispatch` 선택 키는 `['allowedPaths','toolAccess','planRef','mode','finalScope']`입니다. assignment에는 `...(Object.hasOwn(input,'finalScope')?{finalScope:input.finalScope}:{})`를 넣습니다.

- [ ] **1단계: 실패하는 테스트 작성.** 대상은 `role-routing-dispatch.test.mjs`이고, `finalGateFixture` 아래에 둡니다.

```js
const finalTester = (finalScope, extra = {}) => request('arc_tester', {mode: 'final', finalScope, ...extra});
const scopedFinal = finalScope => ({...finalGate, finalScope});
const fields = result => result.invalidFields.map(({field, problem, expected}) => [field, problem, expected]);
const SCOPE = ['finalScope', 'missing', 'initial, shard, recheck'];

test('finalScope AC1 input rules', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const {mode: _omit, ...noMode} = request('arc_tester', {finalScope: 'initial'});
  for (const [name, assignment, expected] of [
    ['final without finalScope', request('arc_tester', {mode: 'final'}), [SCOPE]],
    ...['full', null, 1, '', 'INITIAL'].map(value => [`final with ${JSON.stringify(value)}`, finalTester(value),
      [['finalScope', 'invalid_value', 'initial, shard, recheck']]]),
    ['task with finalScope', request('arc_tester', {mode: 'task', finalScope: 'initial'}), [['finalScope', 'not_allowed', 'arc_tester mode final only']]],
    ['baseline with finalScope', request('arc_tester', {mode: 'baseline', finalScope: 'shard'}), [['finalScope', 'not_allowed', 'arc_tester mode final only']]],
    ['reviewer with finalScope', request('arc_reviewer', {finalScope: 'initial'}), [['finalScope', 'not_allowed', 'arc_tester mode final only']]],
    ['tester without mode', noMode, [['mode', 'missing', 'task, final, baseline']]],
    ['tester invalid mode', request('arc_tester', {mode: 'full', finalScope: 'initial'}), [['mode', 'invalid_value', 'task, final, baseline']]],
  ]) {
    const result = await prepare(f, assignment);
    assert.equal(result.decision, 'deny', name);
    assert.deepEqual(codes(result), ['invalid_request'], name);
    assert.deepEqual(fields(result), expected, name);
  }
});

test('finalScope AC1 CLI accepts the finalScope key', async t => {
  // Call runWorkflowCommand(['prepare-dispatch', ...]) in the form this file or role-bridge-resume.test.mjs already uses.
  // Input: arc_tester, mode 'task', finalScope 'initial'.
  // Expected: invalidFields contains only {field:'finalScope', problem:'not_allowed'} and no unknown-key entry for finalScope.
  // Input 2: mode 'final', finalScope 'initial', no plan workflow. Expected: decision 'allow'.
});

test('finalScope AC5-AC9 allowed set in a plan workflow', async t => {
  const rows = [
    // [name, seeds, {scope: expected}] — expected 'allow' or the Allowed finalScope text
    ['no final', [], {initial: 'allow', shard: 'initial', recheck: 'initial'}],
    ['initial cancelled before start', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'cancelled', started: false, createdAt: gateTime(-17), updatedAt: gateTime(-16)}],
      {initial: 'allow', shard: 'initial'}],
    ['initial failed after start', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'failed', createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'allow', shard: 'allow', recheck: 'initial, shard'}],
    ['initial running', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'running', createdAt: gateTime(-17), updatedAt: gateTime(-5)}],
      {initial: 'allow', shard: 'allow'}],
    ['initial completed', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'shard', shard: 'allow', recheck: 'shard'}],
    ['legacy final completed', [{dispatchId: 'i1', createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'shard', shard: 'allow'}],
    ['incident: fix after completed initial', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix', ...planImplementer, createdAt: gateTime(-9), updatedAt: gateTime(-5)}],
      {initial: 'recheck', shard: 'recheck', recheck: 'allow'}],
    ['second fix after recheck', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix1', ...planImplementer, createdAt: gateTime(-11), updatedAt: gateTime(-10)},
      {dispatchId: 'r1', gate: scopedFinal('recheck'), createdAt: gateTime(-9), updatedAt: gateTime(-8)},
      {dispatchId: 'fix2', ...planImplementer, createdAt: gateTime(-7), updatedAt: gateTime(-6)}],
      {initial: 'recheck', shard: 'recheck', recheck: 'allow'}],
    ['failed started initial then fix', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'failed', createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix', ...planImplementer, createdAt: gateTime(-9), updatedAt: gateTime(-5)}],
      {initial: 'recheck', recheck: 'allow'}],
    ['boundary L equals initial createdAt', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'running', createdAt: gateTime(-18), updatedAt: gateTime(-5)}],
      {initial: 'allow', shard: 'allow', recheck: 'initial, shard'}],
    ['other workflow', [{dispatchId: 'o1', workflowId: 'wf-other', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'allow'}],
  ];
  for (const [name, seeds, expectations] of rows) {
    await t.test(name, async t => {
      const {f, seedLease} = await finalGateFixture(t);
      await seedLease({dispatchId: 'impl', ...planImplementer, createdAt: gateTime(-30), updatedAt: gateTime(-18)});
      for (const seed of seeds) await seedLease(seed);
      for (const [scope, expected] of Object.entries(expectations)) {
        const result = await prepare(f, finalTester(scope), {now: finalGateNow});
        if (expected === 'allow') {
          assert.equal(result.decision, 'allow', `${scope} ${JSON.stringify(result.reasons)}`);
          assert.deepEqual(result.gate, {kind: 'tester', mode: 'final', finalScope: scope});
          assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).gate, result.gate);
          await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, result.dispatchId)), state: 'cancelled'});
        } else {
          assert.equal(result.decision, 'hold', scope);
          assert.deepEqual(codes(result), ['final_scope_mismatch'], scope);
          assert.equal(result.dispatchId, null);
          assert.ok(result.reasons[0].releaseCondition.endsWith(` Allowed finalScope: ${expected}.`), scope);
        }
      }
    });
  }
});
```

  - 허용된 lease는 다음 요청의 판정을 흐리지 않게 바로 `cancelled`로 바꿉니다.
    - started 기록이 없는 cancelled initial은 `shard` 기준에서만 빠집니다.
    - 위 표의 같은 행 안에서 이 처리가 다음 기대값을 바꾸지 않는지 Implementer가 확인합니다. 바꾸면 행을 scope별 하위 테스트로 나눕니다.
  - `boundary` 행은 base `impl`의 `updatedAt`(-18)과 I의 `createdAt`(-18)이 같습니다.
  - `writeLease`, `readLease` import가 없으면 추가합니다.

```js
test('finalScope AC13 no plan workflow allows every value and records the gate', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  await seedLease({dispatchId: 'impl', role: 'arc_implementer', gate: {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'fixture'}, updatedAt: gateTime(-5)});
  await seedLease({dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)});
  for (const scope of ['initial', 'shard', 'recheck']) {
    const result = await prepare(f, finalTester(scope), {now: finalGateNow});
    assert.equal(result.decision, 'allow', scope);
    assert.deepEqual(result.gate, {kind: 'tester', mode: 'final', finalScope: scope});
  }
});
```

  - 기존 `AC10 tester mode recorded in lease and result gate`(:322-331)는 다음처럼 바꿉니다.
    - `final`은 `request('arc_tester', {mode: 'final', finalScope: 'initial'})`로 요청합니다.
    - 기대 gate는 `final`이면 `{kind:'tester', mode:'final', finalScope:'initial'}`, 그 밖에는 `{kind:'tester', mode}`입니다.

  `role-dispatch-store.test.mjs`(:48 근처 `testerGate` 다음)에 다음을 추가합니다.

```js
test('tester gate accepts legacy and scoped final gates (AC3)', async t => {
  const finals = [{kind: 'tester', mode: 'final'}, ...['initial', 'shard', 'recheck'].map(finalScope => ({kind: 'tester', mode: 'final', finalScope}))];
  for (const gate of finals) assert.equal(validLeaseGate('arc_tester', gate), true, JSON.stringify(gate));
  for (const gate of [
    {kind: 'tester', mode: 'task', finalScope: 'initial'}, {kind: 'tester', mode: 'baseline', finalScope: 'shard'},
    {kind: 'tester', mode: 'final', finalScope: 'full'}, {kind: 'tester', mode: 'final', finalScope: 'initial', extra: 1},
  ]) assert.equal(validLeaseGate('arc_tester', gate), false, JSON.stringify(gate));
  const home = await tmp(t);
  // Create two arc_tester v4 leases with createLease, one with the legacy 2-key gate and one with the 3-key gate.
  // listLeases must return both gates unchanged.
  assert.deepEqual((await listLeases(home)).map(lease => lease.gate).sort((a, b) => Object.keys(a).length - Object.keys(b).length),
    [finals[0], finals[1]]);
});
```

  `role-dispatch-policy.test.mjs`의 `final gate release conditions`에 다음 하위 테스트를 추가합니다.

```js
await t.test('final_scope_mismatch', () => {
  assert.equal(reason('final_scope_mismatch').releaseCondition,
    'Declare the finalScope that matches the workflow: initial for the first mode: final Tester, or its replacement while none has completed; shard for a fresh shard Tester of the approved full regression before any fix; recheck for a fresh recheck after a fix. After a fix, never resume a mode: final Tester; prepare a fresh one with finalScope recheck.');
});
```

  `role-bridge-resume.test.mjs`의 `AC10 resume keeps tester gate`는 다음처럼 바꿉니다.
  - :127 assignment에 `finalScope: 'initial'`을 추가합니다.
  - :144 기대값은 `{kind: 'tester', mode: 'final', finalScope: 'initial'}`입니다.

- [ ] **2단계: 실패 확인.** 다음을 실행합니다. 기대 결과는 새 테스트와 수정한 AC10 테스트의 FAIL입니다.
  - `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 --test-name-pattern="finalScope|AC10 tester mode" tests/node/role-routing-dispatch.test.mjs`
  - `ARC_MCP_SYSTEM=off node --test tests/node/role-dispatch-store.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-resume.test.mjs`
- [ ] **3단계: 구현.** 인터페이스대로 만듭니다.
  - `assignmentProblems`: spec 5.1 표를 그대로 따릅니다. `mode`가 없거나 잘못되면 `finalScope` 항목을 만들지 않습니다(A11).
  - prepare 분기는 `else if(role==='arc_tester'&&assignment.mode==='final')`이고 `finalTesterRequestHolds({leases:workflowLeases,workflowId:context.workflowId,finalScope:assignment.finalScope})`를 부릅니다.
  - 각 항목의 code는 `codes`에, detail은 새 `const details=new Map()`에 넣습니다.
  - reasons 매핑(:625-630): `details.has(code)`이면 `` `${base.releaseCondition} ${details.get(code)}` ``로 만듭니다. `prior_native_lease_unobserved` 처리는 그대로 둡니다.
  - gate 생성(:639-641)은 인터페이스의 3키/2키 규칙을 따릅니다. `validLeaseGate`는 spec 5.2 (a)∨(b)입니다.
- [ ] **4단계: 재생성.** 전역 제약의 순서대로 실행합니다(runtime assets → manifest → golden `--write`).
- [ ] **5단계: 검증.** 다음이 모두 통과해야 합니다.
  - `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-routing-dispatch.test.mjs`
  - `ARC_MCP_SYSTEM=off node --test tests/node/role-dispatch-store.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/status-labels.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs`
  - `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`
- [ ] **6단계: 수용 후 커밋**(Orchestrator): `feat(runtime): final Tester finalScope 입력과 허용 집합 검사`

**관련 테스트와 이유**
- role-routing-dispatch(직렬): 변경 경로. 기존 final gate AC-A* 테스트도 같은 파일에서 회귀를 확인합니다.
- role-dispatch-store: `validLeaseGate`
- role-dispatch-policy: 새 releaseCondition
- role-bridge-resume: `mode:'final'` 호출이 바뀝니다(U4).
- dispatch-lease-v2: lease와 releaseCondition을 읽습니다.
- status-labels: `RELEASE_CONDITIONS`를 읽습니다.
- runtime-cli: `command.mjs` 키 목록
- runtime-assets: 미러
- manifest, installed-layout-golden: 재생성물

**이 변경을 고정하는 소비자:**
- `shared/skill/runtime/*`: runtime-assets와 `--check`
- `MANIFEST.sha256`: manifest와 `--check`
- golden: installed-layout-golden과 `--diff`
- 기존 `mode:'final'` 호출 2곳: spec U4. grep으로 테스트에 다른 호출이 없음을 확인했습니다.

**수용 기준:** AC1, AC2, AC3, AC5–AC9, AC13, AC11(`final_scope_mismatch`)과 AC10 기존 경로(3키 gate)가 위 테스트로 통과합니다. 기존 final gate 테스트의 기대값은 바뀌지 않습니다.

---

### Task 2: correction loop 중 final Tester 보류(D1)

**선행:** Task 1

**파일**
- 수정: `lib/runtime/role-routing.mjs`(:391-399를 helper로 분리, `finalTesterRequestHolds` 확장)
- 수정: `lib/runtime/role-dispatch-policy.mjs`(`final_review_dispatch_active` 다음, `final_scope_mismatch` 앞에 `final_review_loop_active`)
- 수정(테스트): `tests/node/role-routing-dispatch.test.mjs`, `tests/node/role-dispatch-policy.test.mjs`
- 재생성: `shared/skill/runtime/{role-routing,role-dispatch-policy}.mjs`, `MANIFEST.sha256`, golden

**인터페이스**
- 사용: T1의 `finalTesterRequestHolds`, `isFinalTesterLease`, `lastImplementerTimeOf`
- 제공:
  - `correctionLoopOf(workflowLeases: Lease[]) → {reviewerDispatchId, finalTesterDispatchId} | null`(내부)
    - 기존 :391-399와 같은 계산입니다.
    - `finalTesterCheckOf`는 이 helper를 쓰고, 출력과 codes 순서를 바꾸지 않습니다.
  - `finalTesterRequestHolds`: plan workflow이고 loop가 있으면 첫 항목으로 `{code:'final_review_loop_active', detail:`Reviewer ${r} started after final Tester ${f}.`}`를 넣습니다. 그 뒤에 T1의 mismatch 판정이 그대로 이어집니다.

- [ ] **1단계: 실패하는 테스트 작성.** 대상은 `role-routing-dispatch.test.mjs`입니다.

```js
async function loopFixture(t, {started = true, implementerGate = planGate} = {}) {
  const fx = await finalGateFixture(t);
  await fx.seedLease({dispatchId: 'impl', role: 'arc_implementer', gate: implementerGate, updatedAt: gateTime(-18)});
  await fx.seedLease({dispatchId: 'basis-final', gate: scopedFinal('initial'), createdAt: gateTime(-16), updatedAt: gateTime(-10)});
  await fx.seedLease({dispatchId: 'reviewer', role: 'arc_reviewer', route: 'bridge', gate: null, createdAt: gateTime(-9), updatedAt: gateTime(-8),
    started, state: started ? 'completed' : 'cancelled'});
  await fx.seedLease({dispatchId: 'fix', role: 'arc_implementer', gate: implementerGate, createdAt: gateTime(-7), updatedAt: gateTime(-2)});
  return fx;
}

test('final tester AC4 correction loop holds every finalScope', async t => {
  const {f} = await loopFixture(t);
  for (const [scope, expected] of [['initial', ['final_review_loop_active', 'final_scope_mismatch']],
    ['shard', ['final_review_loop_active', 'final_scope_mismatch']], ['recheck', ['final_review_loop_active']]]) {
    const result = await prepare(f, finalTester(scope), {now: finalGateNow});
    assert.equal(result.decision, 'hold', scope);
    assert.deepEqual(codes(result), expected, scope);
    assert.equal(result.dispatchId, null);
    assert.ok(result.reasons[0].releaseCondition.endsWith(' Reviewer reviewer started after final Tester basis-final.'), scope);
  }
  const task = await prepare(f, request('arc_tester', {mode: 'task'}), {now: finalGateNow});
  assert.equal(task.decision, 'allow');
  assert.deepEqual(codes(task), []);
});

test('final tester AC4 unstarted reviewer or no plan does not hold for the loop', async t => {
  await t.test('unstarted reviewer', async t => {
    const {f} = await loopFixture(t, {started: false});
    const result = await prepare(f, finalTester('recheck'), {now: finalGateNow});
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  });
  await t.test('no plan workflow', async t => {
    const {f} = await loopFixture(t, {implementerGate: {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'fixture'}});
    for (const scope of ['initial', 'shard', 'recheck']) {
      const result = await prepare(f, finalTester(scope), {now: finalGateNow});
      assert.equal(result.decision, 'allow', scope);
    }
  });
});
```

  `role-dispatch-policy.test.mjs`에 다음을 추가합니다.

```js
await t.test('final_review_loop_active', () => {
  assert.equal(reason('final_review_loop_active').releaseCondition,
    'The final Reviewer correction loop of this plan workflow has begun. Route final Reviewer findings through Implementer → Reviewer recheck without a mode: final Tester; do not prepare or resume a mode: final Tester in this workflow.');
  assert.deepEqual(Object.keys(RELEASE_CONDITIONS).filter(code => code.startsWith('final_')),
    ['final_tester_required', 'final_review_dispatch_active', 'final_review_loop_active', 'final_scope_mismatch']);
});
```

- [ ] **2단계: 실패 확인.** 다음을 실행합니다. 기대 결과는 새 테스트의 FAIL입니다.
  - `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 --test-name-pattern="final tester AC4" tests/node/role-routing-dispatch.test.mjs`
  - `ARC_MCP_SYSTEM=off node --test tests/node/role-dispatch-policy.test.mjs`
- [ ] **3단계: 구현.** 인터페이스대로 helper를 분리하고 확장합니다. codes 순서는 loop, mismatch입니다(spec 5.3).
- [ ] **4단계: 재생성.** 전역 제약 순서를 따릅니다.
- [ ] **5단계: 검증.** 다음이 모두 통과해야 합니다.
  - `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-routing-dispatch.test.mjs`(AC12 기존 `final gate AC-A*` 기대값 불변)
  - `ARC_MCP_SYSTEM=off node --test tests/node/role-dispatch-policy.test.mjs tests/node/status-labels.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs`
  - check script 3종(T1과 같음)
- [ ] **6단계: 수용 후 커밋:** `feat(runtime): 최종 Reviewer correction loop 중 final Tester 보류`

**관련 테스트와 이유:** role-routing-dispatch(변경 경로, AC-A10 correction loop 표 :1178-1205는 R6 불변 확인), role-dispatch-policy·status-labels·dispatch-lease-v2(`RELEASE_CONDITIONS`), runtime-assets·manifest·installed-layout-golden(재생성)

**이 변경을 고정하는 소비자:** 미러, `MANIFEST.sha256`, golden, `finalTesterCheck` 출력을 단언하는 기존 final gate 테스트

**수용 기준:** AC4, AC11(`final_review_loop_active`), AC12가 통과합니다.

---

### Task 3: bridge `resume`의 final Tester 보류

**선행:** Task 1, Task 2

**파일**
- 수정: `lib/runtime/role-routing.mjs`(helper 추가)
- 수정: `lib/runtime/role-bridge.mjs`(`resumeRoleDispatch` :271-289)
- 수정(테스트): `tests/node/role-bridge-resume.test.mjs`
- 재생성: `shared/skill/runtime/{role-routing,role-bridge}.mjs`, `MANIFEST.sha256`, golden

**인터페이스**
- 사용: T1·T2의 `correctionLoopOf`, `lastImplementerTimeOf`, `isFinalTesterLease`. 기존 `readRepositoryRecord`, `sameRepositoryLease`, `listLeases`도 씁니다. `role-bridge.mjs`의 store import에 `readRepositoryRecord`, `sameRepositoryLease`를 추가합니다.
- 제공(`role-routing.mjs`): `export function finalTesterResumeHolds({leases, workflowId, lease}) → Array<{code, detail}>`
  - `isFinalTesterLease(lease)`가 아니거나 plan workflow가 아니면 `[]`입니다.
  - loop가 있으면 `[{code:'final_review_loop_active', detail:`Reviewer ${r} started after final Tester ${f}.`}]`입니다.
  - loop가 없고 `L!==null && L>Date.parse(lease.createdAt)`이면 `[{code:'final_scope_mismatch', detail:'An Implementer finished after this final Tester was created.'}]`입니다.
  - 둘 다 아니면 `[]`입니다.
- `resumeRoleDispatch`(PJ-3):
  - `lease`가 final Tester이면 :283 다음, `if(codes.size)` 앞에서 workflow lease 집합을 모읍니다.
    - repository는 `resolveWorktree(context.cwd)`의 `gitCommonDir`입니다. 실패하면 `null`입니다.
    - 대상은 `listLeases` 중 `workflowId===context.workflowId`이고 `sameRepositoryLease({lease, record: await readRepositoryRecord(anchorHome, id), repository})`인 lease입니다.
  - 반환 항목을 `codes`와 `details`에 넣습니다.
  - :286 reasons 매핑에서 `details`의 detail을 덧붙입니다.
  - 기존 hold 경로로 반환하므로 lease, segment, session, worktree record는 바뀌지 않고 supervisor도 시작되지 않습니다.

- [ ] **1단계: 실패하는 테스트 작성.** 대상은 `role-bridge-resume.test.mjs`입니다.

```js
const soon = ms => new Date(Date.now() + ms).toISOString();
const planGateFixture = {kind: 'plan', depth: 'Architectural', approvalRef: 'spec-approval:x@v2', head: 'a'.repeat(40), documents: [
  {kind: 'spec', path: 'docs/s.md', approvedSha256: 'sha256:' + '1'.repeat(64), pendingSha256: null, status: 'ok'},
  {kind: 'plan', path: 'docs/p.md', approvedSha256: 'sha256:' + '1'.repeat(64), pendingSha256: null, status: 'ok'}]};
// Native started v4 lease. Fields follow capacityLease in role-routing-dispatch.test.mjs:679-688; workflowId defaults to 'wf-1'.
const seedWorkflowLease = (f, {dispatchId, role, gate = null, state = 'completed', createdAt, updatedAt, workflowId = 'wf-1'}) => createLease(f.claudeHome, {
  version: 4, targetPlatform: 'claude', dispatchId, workflowId, taskId: dispatchId, requestId: `seed-${dispatchId}`, role, route: 'native',
  hostPlatform: 'claude', executionEnvironment: 'claude-cli', revision: f.revision, profileHash: null, argsDigest: null, state,
  supervisor: null, child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [], resultPath: null,
  segment: 0, nativeAgentId: 'agent-x', createdAt, updatedAt, toolAccess: null, gate});

async function completedPlanFinal(t, extraAssignment = {mode: 'final', finalScope: 'initial'}) {
  const f = await setup(t, {roles: {arc_tester: 'codex'}});
  await seedWorkflowLease(f, {dispatchId: 'impl', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(-120000), updatedAt: soon(-60000)});
  const prepared = await prepareRoleDispatch({context: f.context(), assignment: {role: 'arc_tester', requestId: nextId(), taskId: nextId(), ...extraAssignment},
    expectedRevision: f.revision, policy: policyWith()});
  assert.equal(prepared.decision, 'allow', JSON.stringify(prepared.reasons));
  // Same flow as AC10 resume keeps tester gate: setScenario(codexOk(f, n)), run, then runSupervisor until the lease is completed.
  return {f, dispatchId: prepared.dispatchId};
}
async function assertHeldUnchanged(f, dispatchId, expectedCodes, suffix) {
  const before = await readLease(f.claudeHome, dispatchId);
  let starts = 0;
  const result = await resume(f, dispatchId, 'continue', {startSupervisor: async () => { starts += 1; throw Error('Unexpected supervisor launch'); }});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), expectedCodes);
  assert.ok(result.reasons[0].releaseCondition.endsWith(suffix));
  assert.equal(starts, 0);
  const after = await readLease(f.claudeHome, dispatchId);
  for (const key of ['segment', 'state', 'sessionId', 'child']) assert.deepEqual(after[key], before[key], key);
}

test('resume AC10 final tester after a fix holds final_scope_mismatch', async t => {
  const {f, dispatchId} = await completedPlanFinal(t);
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(30000), updatedAt: soon(60000)});
  await assertHeldUnchanged(f, dispatchId, ['final_scope_mismatch'], ' An Implementer finished after this final Tester was created.');
});

test('resume AC10 final tester in a correction loop holds final_review_loop_active', async t => {
  const {f, dispatchId} = await completedPlanFinal(t);
  await seedWorkflowLease(f, {dispatchId: 'reviewer', role: 'arc_reviewer', createdAt: soon(30000), updatedAt: soon(40000)});
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(50000), updatedAt: soon(60000)});
  await assertHeldUnchanged(f, dispatchId, ['final_review_loop_active'], ` Reviewer reviewer started after final Tester ${dispatchId}.`);
});

test('resume ignores other workflow implementer', async t => {
  const {f, dispatchId} = await completedPlanFinal(t);
  await seedWorkflowLease(f, {dispatchId: 'other-fix', role: 'arc_implementer', gate: planGateFixture, workflowId: 'wf-other', createdAt: soon(30000), updatedAt: soon(60000)});
  assert.equal((await resume(f, dispatchId, 'continue', {startSupervisor: startInProcess()})).decision, 'allow');
});

test('resume of task tester in a correction loop is allowed', async t => {
  const {f, dispatchId} = await completedPlanFinal(t, {mode: 'task'});
  await seedWorkflowLease(f, {dispatchId: 'final', role: 'arc_tester', gate: {kind: 'tester', mode: 'final', finalScope: 'initial'}, createdAt: soon(10000), updatedAt: soon(20000)});
  await seedWorkflowLease(f, {dispatchId: 'reviewer', role: 'arc_reviewer', createdAt: soon(30000), updatedAt: soon(40000)});
  await seedWorkflowLease(f, {dispatchId: 'fix', role: 'arc_implementer', gate: planGateFixture, createdAt: soon(50000), updatedAt: soon(60000)});
  assert.equal((await resume(f, dispatchId, 'continue', {startSupervisor: startInProcess()})).decision, 'allow');
});
```

  - 기존 `AC10 resume keeps tester gate`(T1에서 3키로 갱신)는 plan이 없는 경로의 `allow`를 고정합니다.
  - `allow` 테스트에서 resume 뒤 프로세스 정리가 필요하면 기존 AC10 테스트와 같은 방식(`startInProcess`)을 따릅니다.

- [ ] **2단계: 실패 확인.** `ARC_MCP_SYSTEM=off node --test --test-name-pattern="resume AC10 final|resume ignores|resume of task tester" tests/node/role-bridge-resume.test.mjs`를 실행합니다. 기대 결과는 보류 테스트 2개의 FAIL입니다.
- [ ] **3단계: 구현.** 인터페이스대로 구현합니다. 검사는 기존 상태·session·revision 검사(:259-270) 뒤에 있고, `buildBridgeInvocation`·mkdir·supervisor 시작(:290 이후)보다 앞에 있습니다.
- [ ] **4단계: 재생성.** 전역 제약 순서를 따릅니다.
- [ ] **5단계: 검증.** 다음이 모두 통과해야 합니다.
  - `ARC_MCP_SYSTEM=off node --test tests/node/role-bridge-resume.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs`
  - `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs`
  - check script 3종
- [ ] **6단계: 수용 후 커밋:** `feat(runtime): 수정 뒤와 correction loop 중 final Tester resume 보류`

**관련 테스트와 이유:** role-bridge-resume(변경 경로), role-bridge-run(직렬, 같은 모듈의 run-dispatch 경로), role-routing-dispatch(직렬, `role-routing.mjs` helper 추가로 회귀 확인), runtime-assets·manifest·installed-layout-golden(재생성)

**이 변경을 고정하는 소비자:** 미러, `MANIFEST.sha256`, golden

**수용 기준:** AC10 세 경우(불일치 보류, loop 보류, 그 밖의 allow)가 통과하고, Review Focus 3–5가 확인됩니다.

---

### Task 4: 규칙 문구, Tester 프로필 조각, rule pin

**선행:** Task 1–3(코드 이름과 문구 확정)

**파일**
- 수정: `shared/skill/references/verification-common.md`(spec 6.1 (1)–(3))
- 수정: `shared/skill/references/coordination-common.md`(spec 6.2 (1)–(3))
- 수정: `{claude,codex,gemini,grok}/skill/references/handoff-prep.md`(:80, spec 6.3, 4개 파일 같은 문장)
- 수정: `lib/prompts/agent-fragments.json`(`tester.verification-steps`, spec 7장 (1)(2))
- 수정: `tests/node/fixtures/rule-pins.json`(수동 편집, 생성 스크립트 없음)
- 수정: `tests/node/rule-pins.test.mjs`(폐기 문장 부재 테스트)
- 수정: `tests/node/test-scope-contract.test.mjs`(spec 개정 1: `planner and brief inputs`의 `RP-459`·`RP-993` 인접 기대값을 `RP-459`, 6.3 문장, `RP-993` 순서로, `<platform> final Reviewer starts only after final-mode Tester work concludes`의 단락 끝 기대값을 `RP-415`, `RP-416`, `RP-1003`, 6.1(2) 문장들, `RP-417`, `RP-418` 순서로 갱신. 다른 기대값은 그대로)
- 재생성: `MANIFEST.sha256`, golden

**인터페이스:** 없음(문서·데이터). 문장은 spec 6–7장 영문 원문을 바이트 단위로 그대로 씁니다.

- [ ] **1단계: pin 갱신과 부재 테스트 작성(RED).**
  - pin 항목 형식(`rule-pins.test.mjs:43-65`): `{id:'RP-NNNN', category, doc, platforms, text, origin[], mergedFrom?}`
    - `doc`은 `verification`, `coordination`, `handoff-prep`, `agent:tester`입니다. 플랫폼 문서와 shared 문서를 합친 텍스트로 검사합니다.
    - `platforms`는 네 플랫폼 전부입니다.
  - 기존 pin 변경. 각 항목의 `origin`에 `docs/superpowers/specs/2026-12-15-final-tester-gate-design.md (6.x)`를 덧붙입니다.
    - **RP-957**(verification): text를 6.1(1)의 새 문장으로 바꿉니다.
    - **RP-955**(coordination): 6.2(2)가 이 pin 문장의 중간("…not held for a new final Tester." 뒤, "`finalTesterCheck` reports…" 앞)에 들어갑니다. text의 해당 위치에 6.2(2) 문장을 넣습니다.
    - **RP-1014**(agent:tester): text를 7장 (2)의 새 문장으로 바꿉니다.
    - **RP-483**(agent:tester): 7장 (1)이 이 pin 문장 중간에 들어가므로 text의 해당 위치에 7장 (1) 문장을 넣습니다(spec 개정 1).
  - 새 pin 6개. ID는 현재 최댓값(RP-1015, Orchestrator 확인) 다음부터 RP-1016–RP-1021입니다. `origin`은 spec 절입니다.
    - verification 6.1(2) 세 문장: `role-boundary`
    - verification 6.1(3): `role-boundary`
    - coordination 6.2(1): `role-boundary`
    - coordination 6.2(3): `role-boundary`
    - handoff-prep 6.3: `role-boundary`
    - agent:tester 7(1) 세 문장: `role-boundary`
  - 변경하지 않는 인접 pin: RP-993, RP-996, RP-1000, `New Tester or Reviewer assignments never reuse a session.` pin, `That recheck never runs …` pin. 삽입 위치가 이 pin들의 문장 밖이라는 것을 grep으로 확인했습니다. 테스트로 다시 확인합니다.
  - `rule-pins.test.mjs`에 다음을 추가합니다.

```js
test('retired final Tester gate sentences are absent on each platform', () => {
  for (const [doc, text] of [
    ['verification', 'A fix during final verification adds one fresh final-mode recheck below.'],
    ['agent:tester', 'In task mode, or in baseline mode for a plan-approved capture, DO NOT run a command that is full regression'],
  ]) for (const platform of platforms) assert.equal(ws(targetText(platform, doc)).includes(ws(text)), false, `${doc}/${platform}`);
});
```

- [ ] **2단계: 실패 확인.** `ARC_MCP_SYSTEM=off node --test tests/node/rule-pins.test.mjs`를 실행합니다. 기대 결과는 다음과 같습니다.
  - 갱신·새 pin이 "every rule pin appears…"에서 FAIL
  - 부재 테스트가 FAIL
- [ ] **3단계: 문구 반영.** 위치는 spec 6.1–6.3과 7장을 따릅니다.
  - `handoff-prep.md` 4개는 같은 바이트로 반영합니다.
  - `agent-fragments.json`은 JSON 문자열 escaping을 지킵니다.
- [ ] **4단계: 재생성.** `node scripts/update-manifest.mjs`를 실행한 뒤 `node tests/node/fixtures/installed-layout.mjs --write`를 실행합니다.
- [ ] **5단계: 검증.** 다음이 모두 통과해야 합니다.
  - `ARC_MCP_SYSTEM=off node --test tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/test-scope-contract.test.mjs tests/node/run-mode-contract.test.mjs tests/node/plan-level-records-contract.test.mjs tests/node/plan.test.mjs tests/node/package.test.mjs tests/node/upgrade-harness.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/role-policy.test.mjs tests/node/skill-sources.test.mjs tests/node/superpowers.test.mjs tests/node/package-references.test.mjs tests/node/profile-render.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs`
    - `plan.test.mjs`의 public rendering baseline 8건은 이 작업 전부터 있던 실패입니다(이전 final 회귀에서 확인). 새 실패만 지적 대상입니다.
  - `python3 -B -m unittest tests/test_harness_contract.py tests/test_arc_policy.py`
  - `tests/test_claude_payload.py`는 기존 실패 1건(Task 5에서 수정)이 있어 필수 검사에서 빼고, Tester가 따로 실행해 실패가 그 1건뿐인지 확인합니다. Task 5가 Python 전체를 다시 검증합니다(plan 개정 2).
  - `node scripts/update-manifest.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`
- [ ] **6단계: 수용 후 커밋:** `docs(skill): final Tester finalScope와 Reviewer loop 규칙, Tester 프로필 검사`

**관련 테스트와 이유**
- rule-pins: 문구 고정, 부재 테스트
- agent-fragments, profile-render: 조각과 렌더링
- test-scope-contract: verification-common, handoff-prep, agent-fragments를 데이터로 읽습니다.
- run-mode-contract, plan, package, upgrade-harness: agent-fragments를 읽습니다.
- plan-level-records-contract: effective-doc fixture를 사용하는 계약 테스트입니다.
- instruction-layout, instruction-language: 대상 reference 파일 목록과 구조를 검사합니다.
- role-policy: reference 배치를 검사합니다.
- skill-sources, superpowers, package-references: references 디렉터리와 링크를 읽습니다. 6.1(1)에 새 링크가 추가됩니다.
- manifest, installed-layout-golden: 재생성물
- Python 3종: agent-fragments와 reference를 읽는 계약 테스트

**이 변경을 고정하는 소비자:** `rule-pins.json`, `MANIFEST.sha256`(agent-fragments, references), golden(렌더링된 Tester 프로필, references 해시), `tests/installer-parity.json`(handoff-prep 구조 regex, 문장 단위 변경이라 영향 없음으로 판단, 테스트로 확인)

**수용 기준:** AC14, AC15가 통과합니다. 새 문장은 pin으로, 폐기 문장은 부재 테스트로 확인합니다.

### Task 5: Python 섹션 목록 기대값을 현재 coordination.md에 맞춤(기존 실패 수정)

**선행:** Task 4

**배경:** `40507a4a`에서 `python3 -B -m unittest discover -s tests -p 'test_*.py'`는 218건 중 1건 실패합니다(`test_claude_payload.ClaudePayloadTests.test_claude_shared_policy_sections_and_contracts_are_complete`, `tests/test_claude_payload.py:387`). master `92ef276d`에서는 통과합니다. `claude/skill/references/coordination.md`의 실제 섹션 순서는 `Ownership`, `Instruction and execution adapter`, `Context discipline and handoffs`, `Drafting dispatch efficiency`, `Models`, `Instruction and input provenance`, `Runtime invocation path`, `Composite Platform Role Dispatch`입니다.

**파일**
- 수정: `tests/test_claude_payload.py`(:387 기대 목록에 `'Runtime invocation path'`를 `'Instruction and input provenance'`와 `'Composite Platform Role Dispatch'` 사이에 추가. 다른 기대값은 그대로)
- Implementer `allowedPaths`: 위 파일

- [ ] **1단계: 실패 확인.** `python3 -B -m unittest tests/test_claude_payload.py`가 위 테스트 1건 실패로 끝나는 것을 기록합니다.
- [ ] **2단계: 수정.** 기대 목록에 한 항목을 추가합니다.
- [ ] **3단계: 검증.** `python3 -B -m unittest discover -s tests -p 'test_*.py'`가 실패 0건으로 끝나야 합니다.
- [ ] **4단계: 수용 후 커밋:** `test(policy): coordination 섹션 기대 목록에 Runtime invocation path 추가`

**관련 테스트와 이유:** Python 테스트 전체(`tests/test_*.py`). 바뀐 파일이 이 테스트 묶음 하나이고, 같은 문서 구조를 읽는 다른 Python 테스트의 회귀도 함께 확인합니다.

**수용 기준:** Python 테스트 전체가 실패 0건입니다.

---

### Task 6: 런타임 해시 기준값 갱신(final 회귀 수정)

**선행:** Task 5

**배경:** T1–T3이 cooperative 런타임 모듈의 바이트를 바꿨는데 `tests/node/runtime-versions.test.mjs`의 `baselineHash`를 갱신하지 않았습니다. `a2c2a13a`에서는 이 파일이 6건 모두 통과하고, `09123b7d`에서는 3건 실패합니다. plan의 관련 테스트 목록에서 이 파일이 빠져 있었습니다.

**파일**
- 수정: `tests/node/runtime-versions.test.mjs`(기존 갱신 방식(`9185948b`)대로 `previousRuntimeHash`를 현재 `baselineHash` 값 `sha256:e99a3e2a859901c6024fdc23e026fd7b4ca6a1d937e8c82ad02977a4a7d48f86`로, `baselineHash`를 `sha256:59b0caeba0f4016c9f19e5da94b30664e5fb393ddc96a278db29367087334d9e`로 바꿉니다. 다른 값과 단언은 그대로 둡니다)

- [ ] **1단계: 실패 확인.** `ARC_MCP_SYSTEM=off node --test tests/node/runtime-versions.test.mjs`가 3건 실패하는 것을 기록합니다.
- [ ] **2단계: 수정.** 실제 모듈 바이트로 계산한 해시가 새 `baselineHash` 값과 같은지 확인한 뒤 바꿉니다.
- [ ] **3단계: 검증.** 같은 명령이 6건 모두 통과해야 합니다.
- [ ] **4단계: 수용 후 커밋:** `test(runtime): final Tester 게이트 변경에 맞춰 런타임 해시 기준값 갱신`

**수용 기준:** `runtime-versions.test.mjs`가 실패 0건입니다.

**final 재확인 범위(`finalScope: recheck`):** 해결한 실패 3건이 있는 `tests/node/runtime-versions.test.mjs`만 실행합니다. 수정 파일이 이 파일 하나라서 관련 테스트와 re-changed files도 같은 파일입니다. 전체 회귀는 다시 실행하지 않습니다.

---

### Task 7: recheck 금지 문장 분리(최종 Reviewer 지적 M1)

**선행:** Task 6. 최종 Reviewer 후속 태스크입니다. Implementer → Reviewer로 확인하고, Tester와 전체 회귀는 다시 실행하지 않습니다.

**파일**
- 수정: `lib/prompts/agent-fragments.json`(`tester.verification-steps`, spec 개정 2의 7장 (2))
- 수정: `tests/node/fixtures/rule-pins.json`
- 수정: `tests/node/rule-pins.test.mjs`(부재 테스트의 agent:tester 항목)
- 재생성: `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`

- [ ] **1단계: pin과 부재 테스트(RED).**
  - `RP-1014`: text를 spec 7장 (2)의 기존 문장(작업 전 `a2c2a13a` 원문)으로 되돌리고, `origin`에서 이 spec 항목을 뺍니다.
  - 새 pin `RP-1022`(agent:tester, `prohibition`, 네 플랫폼): text는 7장 (2)의 새 recheck 문장, `origin`은 이 spec `(7)`입니다.
  - 부재 테스트의 agent:tester 항목을 ``In task mode, in final mode with `finalScope: recheck`, or in baseline mode``로 바꿉니다.
- [ ] **2단계: 실패 확인.** `ARC_MCP_SYSTEM=off node --test tests/node/rule-pins.test.mjs`에서 pin 테스트와 부재 테스트가 실패하는 것을 기록합니다.
- [ ] **3단계: 문구 반영.** spec 영문을 바이트 단위로 그대로 씁니다. 새 문장은 기존 문장 바로 뒤, "When a baseline-mode brief instead cites" 앞에 둡니다.
- [ ] **4단계: 재생성.** `node scripts/update-manifest.mjs` 다음에 `node tests/node/fixtures/installed-layout.mjs --write`를 실행합니다.
- [ ] **5단계: 검증(Implementer).**
  - `ARC_MCP_SYSTEM=off node --test tests/node/rule-pins.test.mjs tests/node/agent-fragments.test.mjs tests/node/test-scope-contract.test.mjs tests/node/run-mode-contract.test.mjs tests/node/package.test.mjs tests/node/upgrade-harness.test.mjs tests/node/profile-render.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs`
  - `ARC_MCP_SYSTEM=off python3 -B -m unittest tests/test_harness_contract.py tests/test_claude_payload.py tests/test_arc_policy.py`
  - `node scripts/update-manifest.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`
- [ ] **6단계: Reviewer 재확인 후 커밋:** `fix(prompts): Tester recheck 금지 문장을 task·baseline 문장과 분리`

**수용 기준:** 개정된 AC15가 통과하고, 최종 Reviewer가 M1이 해결됐다고 확인합니다.

---

## 최종 검증(모든 태스크 수용 후)

**합친 대상 테스트(출처 태스크)**
- T1: role-routing-dispatch*, role-dispatch-store, role-dispatch-policy, role-bridge-resume, dispatch-lease-v2, status-labels, runtime-cli, runtime-assets, manifest, installed-layout-golden
- T2: role-routing-dispatch*, role-dispatch-policy, status-labels, dispatch-lease-v2, runtime-assets, manifest, installed-layout-golden
- T3: role-bridge-resume, role-bridge-run*, role-routing-dispatch*, runtime-assets, manifest, installed-layout-golden
- T5: `tests/test_*.py` 전체(`python3 -B -m unittest discover -s tests -p 'test_*.py'`)
- T4: rule-pins, agent-fragments, test-scope-contract, run-mode-contract, plan-level-records-contract, plan, package, upgrade-harness, instruction-layout, instruction-language, role-policy, skill-sources, superpowers, package-references, profile-render, manifest, installed-layout-golden, `tests/test_harness_contract.py`, `tests/test_claude_payload.py`, `tests/test_arc_policy.py`
- `*`는 직렬 파일입니다. `node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs`로 따로 실행합니다.
- 나머지는 `node --test <목록>` 한 번에 실행합니다. 모든 명령 앞에 `ARC_MCP_SYSTEM=off`를 붙입니다.

**계약 테스트:** `tests/node/*contract*.test.mjs` 전부(작성 시점에 test-scope-contract, run-mode-contract, plan-level-records-contract), `tests/test_harness_contract.py`. Tester가 glob으로 목록을 확정합니다.

**검사 스크립트(AC16):** `node scripts/update-runtime-assets.mjs --check`, `node scripts/update-manifest.mjs --check`, `node tests/node/fixtures/installed-layout.mjs --diff`

**다시 확인할 파일 겹침**
- `MANIFEST.sha256`, `tests/node/fixtures/installed-layout-golden.json`: T1–T4
- `lib/runtime/role-routing.mjs`와 미러: T1, T2, T3
- `lib/runtime/role-dispatch-policy.mjs`와 미러: T1, T2
- `tests/node/role-routing-dispatch.test.mjs`: T1, T2
- `tests/node/role-bridge-resume.test.mjs`: T1, T3

**final-mode 트리거 판단(잠정):** 공유 런타임의 routing 판정, lease 스키마, 설치되는 규칙 문서와 프로필을 바꾸므로 광범위 영향으로 판단합니다. 대체 검사 목록은 위 합친 대상 테스트, 계약 테스트, 검사 3종입니다. 근거는 바뀌는 경로(입력, gate, 보류 판정, resume, 문구, 프로필, 재생성물)마다 직접 고정하는 테스트를 지정했다는 점입니다.

**full regression:** 실행 여부는 Orchestrator가 final-mode Tester 배정 전에 사용자에게 묻습니다. 현재 기록된 사용자 요청이나 거절은 없고, 이 plan은 그것을 정하지 않습니다.

**최종 동작 확인:** 없음. UI가 없고, 런타임 판정은 실제 lease store와 routing lock을 쓰는 fixture 테스트로 확인합니다. 실제 설치 호스트에서의 native 재시작 동작(U-a)은 이 변경 범위 밖의 공통 성질이라 동작 확인 항목으로 두지 않고 최종 보고의 한계로 기록합니다.

**최종 Reviewer:** 모든 태스크 수용과 final-mode Tester 종료 뒤 전체 변경을 1회 검토합니다. 위험에 맞춰 보는 지점은 다음과 같습니다.
- `finalTesterCheck` 출력 불변(R6)
- 허용 집합의 `>`/`<=` 경계
- legacy 2키 처리
- resume 보류 시 무변경
- 같은 저장소 판정
- 문구와 pin의 바이트 일치

이후 지적은 Implementer → Reviewer 재확인으로 처리합니다.

## 작성자 판단(제품 결정 아님)

- **PJ-1:** 태스크 순서를 D2(T1) → D1(T2)로 바꿨습니다(spec CU 순서는 권장). AC4 테스트가 처음부터 `finalScope` 세 값을 쓰고 재작업이 없습니다.
- **PJ-2:** CU5 재생성을 각 태스크에 넣었습니다. 커밋마다 check script가 통과해야 하기 때문입니다. rule pin 수정은 문구와 같은 커밋(T4)이어야 합니다.
- **PJ-3:** resume 보류 코드는 기존 `codes` 집합(:285 hold 경로)에 넣어 다른 사유와 함께 보고합니다. repository 판정이 실패하면 `null`로 두고 `sameRepositoryLease` 기존 규칙을 따릅니다.
- **PJ-4:** helper 이름과 `details` Map 방식으로 덧붙임을 일반화했습니다. `prior_native_lease_unobserved` 처리는 그대로입니다.
- **PJ-5:** RP-955는 text 갱신, RP-957·RP-1014는 교체, 새 pin 6개 추가입니다.
- **PJ-6:** 폐기 문장 부재 테스트는 `targetText`가 있는 `rule-pins.test.mjs`에 둡니다.
- **PJ-7:** 관련 테스트에서 설치 경로 테스트(install-mode-*, gemini/grok-install 등)를 뺐습니다. `installed-layout-golden`과 manifest가 그 바이트를 고정합니다.

## 미검증

- U-a(native 세션 재시작): revision 재사용은 config 바이트가 다를 때만 거부됩니다(`lib/installer/role-routing.mjs:59`). 업그레이드나 reapply로 Tester 조각만 바뀌면 revision이 그대로일 가능성이 큽니다. 이 경우 이미 열린 native 세션은 옛 Tester 프로필을 쓸 수 있습니다. bridge Tester는 실행마다 설치된 프로필을 쓰므로 영향이 없습니다. 최종 보고의 한계로 기록합니다.
- 기존 테스트의 `invalidFields` 단언 형태와 CLI `runWorkflowCommand(['prepare-dispatch', …])` 호출 형식. Implementer가 같은 파일의 기존 예를 따릅니다.
- reference 문서와 Tester 조각에 크기나 형식 상한을 두는 테스트가 있는지. T4 관련 테스트로 확인합니다.
- T1 표의 같은 행 안에서, 허용된 lease를 cancel로 바꾼 것이 다음 scope 기대값을 흐리지 않는지. Implementer가 확인하고, 흐리면 행을 나눕니다.
- `tests/installer-parity.json`의 handoff-prep regex 영향: 문장 추가뿐이라 영향 없다고 판단했고, 실행으로는 확인하지 않았습니다.
