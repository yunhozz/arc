# PR #98 후속 조치와 실행 시간 오기재 방지 구현 계획

> **에이전트 작업자용:** 필수 하위 스킬: superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans. 단계는 체크박스(`- [ ]`)로 추적한다. 실제 배정, 수용, 커밋은 ARC 규칙을 따른다.

**목표:** bridge 대기값을 10분으로 통일하고, 거부 상세, 배정 폐기, 버전 전환과 빠진 안내를 추가하며, 느린 설치 테스트 2개의 디스크 동기화를 줄인다.

**구조:** 라우팅 입력 검사는 순수 함수가 항목 목록을 만들고 기존 거부 응답에 붙인다. 폐기와 전환은 새 `record` 종류 2개로 추가한다. 판정 함수, 적용 함수, 상태 검사를 나누고 기존 수용·커밋 조건은 바꾸지 않는다. 문서와 고정 규칙은 런타임 동작이 들어간 뒤에 맞춘다.

**기술 스택:** Node ESM, `node:test`, Markdown 참조 문서, JSON 고정 fixture

**Spec:** `docs/superpowers/specs/2026-12-03-pr98-followups-design.md` v2, SHA-256 `afa0eaf3db52f1866a0144be2afeb4a880bb5a19c6c219db3c475d2b3797d610`, 승인 `user:2026-12-03:revision-approval-v2`. 실행자는 spec과 plan을 함께 읽는다. 표, 이유 문구, 문서 문구는 spec 원문을 그대로 쓴다.

**경로·깊이:** Architectural(A2), 위험 높음

**실행 대상:** `/Users/yunho/Desktop/project/arc`, 브랜치 `feat/playwright-chromium-service`, 시작 HEAD `520b6a631438f3514803b57209f59ea79a4f32f3`. 새 브랜치와 worktree는 만들지 않는다. 줄 번호는 이 HEAD 기준이다.

## 전역 제약

- 변경 파일은 spec 9절이 전부다. 벗어나야 하면 멈추고 spec 개정을 먼저 승인받는다.
- 런타임은 `lib/runtime/`만 편집한다. `shared/skill/runtime/`은 생성한다. `COOPERATIVE_RUNTIME_MODULES`와 라벨 `cooperative-9`는 바꾸지 않는다.
- 런타임 바이트를 바꾸는 task(T1–T3)는 같은 task에서 `tests/node/runtime-versions.test.mjs`의 `baselineHash` 값만 갱신한다.
- `schemaVersion`, `contractVersion`, lease 형식, 역할 제한 60분·20분은 바꾸지 않는다.
- 런타임과 참조 문서의 새 문구는 영어이고 host 중립이다. 플랫폼 ID별 분기를 추가하지 않는다.
- `invalidFields`에 입력값을 넣지 않는다. 예외는 spec R3의 형식에 맞는 허용되지 않은 키 이름뿐이다.
- 실제 10분을 기다리는 테스트를 만들지 않는다. 짧은 정책값이나 종료 상태 lease를 쓴다.
- `cooperativeVersions` 주입 인자를 추가하지 않는다.
- top-level task 1개가 focused commit 1개다. 순서는 T1 → T2 → T3 → T4 → T5 → T6이다. 앞 task를 수용하고 커밋한 뒤 다음 task를 시작한다.
- 역할은 Git 상태를 바꾸지 않는다. stage와 commit은 Orchestrator가 한다. bridge 실행 중에는 커밋과 ref 이동을 하지 않는다.
- 설치본 갱신, push, PR 변경, 전체 회귀(`npm test` 전체), 이 브랜치 런타임의 실제 디스패치는 하지 않는다.
- 커밋 메시지 형식은 `type(scope): 한국어 설명`이다.

### 명령당 제한

| 실행자 | 명령당 제한 | 근거 |
|---|---|---|
| Claude Code Bash | 600000ms | spec 4절의 확인된 기본 최대값. 환경 변수로 바뀌었으면 실제 값 |
| Codex bridge | 숫자를 적지 않음 | 명령당 상한이 확인되지 않음 |

아래 모든 Tester 명령에 이 표를 적용한다. 실행 중인 명령은 종료까지 이어서 확인한다. 명령이 제한으로 끊기면 통과로 보지 않고 `unverified`로 보고한다. `--test-timeout=300000`은 `node --test`의 테스트 제한이며 명령당 제한이 아니다. brief에는 `waitMs`를 적지 않는다.

### 공통 절차 GEN (T1–T4의 생성물)

1. T1–T3: `node --test tests/node/runtime-versions.test.mjs`를 실행하고, 실패 출력의 실제 해시로 `baselineHash` 값만 바꾼다. 다른 단언이 실패하면 멈춘다.
2. T1–T3: `node scripts/update-runtime-assets.mjs`
3. `node tests/node/fixtures/installed-layout.mjs --diff`. 차이가 그 task의 변경 파일에서 나온 해시뿐일 때만 `node tests/node/fixtures/installed-layout.mjs --write`를 실행한다. 다른 차이가 있으면 멈추고 보고한다.
4. `node scripts/update-manifest.mjs`
5. `node scripts/update-runtime-assets.mjs --check`와 `node scripts/update-manifest.mjs --check`가 exit 0이다.

### requiredChecks

- 각 task의 "Tester 검사" 명령을 하나씩 descriptor로 등록한다. 등록한 descriptor와 brief의 명령은 같아야 한다.
- 형식은 `{executable:<node 또는 python3의 절대 경로>, args:[...], cwd:'/Users/yunho/Desktop/project/arc', env:{}, outputs:[]}`다. 실행 파일의 절대 경로는 H0에서 기록한다.
- 명령의 줄바꿈 표시는 문서 표기용이다. `args`에는 파일 경로를 펼쳐 넣는다.
- task의 `paths`에는 변경 파일, 생성물, 진행 기록용 plan 문서를 넣는다. `assign-agent`의 `paths`에는 spec과 이 plan을 넣지 않는다.

## Review Focus

| 순위 | 입력·상태 | 기대 동작 | 고정 테스트 |
|---|---|---|---|
| 1 | 전환 전에 준비한 검사의 통과 결과를 전환 뒤 기록 | `stale`로 남고 수용 근거가 되지 않음 | T3 `late result of a pre-transition check stays stale` |
| 2 | 한 intent의 결과에 agent ID가 여러 개 기록됨 | 기록된 ID와 입력 ID가 모두 Tester·Reviewer에서 제외됨 | T2 `discard evaluation` |
| 3 | 전환 뒤 ARC가 다시 갱신됨 | 새 승인으로 이력이 이어지고 이전 승인은 거부됨 | T3 `second transition needs a new approval` |
| 4 | `planRef.documents`가 배열이 아니거나 `null` 항목을 가짐 | 예외 없이 `planRef` 항목과 `invalid_request`를 반환 | T1 `prepare-dispatch reports each invalid value` |
| 5 | `from`·`to`의 JSON 키 순서가 상태 파일과 다름 | 값이 같으면 전환 허용 | T3 `version transition evaluation` |

## 파일 구조와 겹침

| 단위 | 책임 | task |
|---|---|---|
| `role-dispatch-policy.mjs` | 입력 상한과 실제 대기 상한 | T1 |
| `role-routing.mjs` | `assignmentProblems`, `compactInvalidFields` | T1 |
| `role-bridge.mjs` | `observationProblems`, 대기 종료 | T1 |
| `command.mjs` | 키 검사와 문제 목록 연결 | T1 |
| `host-service.mjs` | realpath 실행 인자 | T1 |
| `assignment.mjs` | 폐기 판정·적용, 충돌 설명 | T2 |
| `verification.mjs` | 버전 차이 설명, 전환 판정·적용 | T3 |
| `evaluate.mjs`, `cooperative.mjs`, `cooperative-schema.mjs` | 호출 순서, 적용, 상태 검사 | T2, T3 |

겹치는 파일은 `evaluate.mjs`, `cooperative.mjs`, `cooperative-schema.mjs`와 네 런타임 테스트 `runtime-cooperative`, `runtime-verification`, `runtime-schema`, `runtime-workflow.integration`(T2·T3 중 해당 task), `runtime-versions.test.mjs`(T1–T3), golden과 `MANIFEST.sha256`(T1–T4)이다. 순차 구현하고 최종 검증에서 관련 테스트를 다시 실행한다.

---

### H0 (Orchestrator): 승인 문서 커밋과 실행 준비

**선행:** 이 plan의 사용자 승인.

- [x] **1:** workspace, 브랜치, HEAD가 실행 대상과 같고 다른 소유자의 변경이 없는지 확인한다. 다르면 멈춘다.
- [x] **2:** spec과 plan만 한 커밋으로 만든다: `docs(plan): PR #98 후속 조치 설계와 계획`
- [x] **3:** `node`와 `python3`의 절대 경로를 기록하고 requiredChecks에 쓴다.
- [x] **4:** 설치본 런타임의 cooperative 워크플로에 승인과 T1–T6 계약을 등록한다. 설치본은 갱신하지 않는다.

**보류 조건:** 문서 해시나 승인 근거가 다르면 Implementer를 시작하지 않는다.

---

### T1: 대기값 통일, 거부 상세, symlink Node

**목표·범위:** R1, R3–R6, R23. AC1–AC5, AC17, AC18 일부.

**선행·의존:** H0. 다른 task 의존 없음.

**변경 파일:**
- `lib/runtime/role-dispatch-policy.mjs:47,58-70`
- `lib/runtime/role-routing.mjs:168-212,374-379,482-486`
- `lib/runtime/role-bridge.mjs:6,10,156-202`
- `lib/runtime/command.mjs:66-76`
- `lib/runtime/host-service.mjs:251`
- `shared/skill/runtime/`의 위 5개 파일(생성)
- `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-observe-wait.test.mjs`, `tests/node/role-routing-dispatch.test.mjs`, `tests/node/host-service.test.mjs`
- `tests/node/runtime-versions.test.mjs`(`baselineHash`만), `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`(생성)

**변경 없음:** `role-dispatch-store.mjs`, `role-supervisor.mjs`(lease와 역할 제한 유지), `composite-live.test.mjs`(540000은 계속 유효), `bootstrap.mjs`, `role-policy.json`, 참조 문서(T4).

**인터페이스 (Produces):**

```js
// role-dispatch-policy.mjs
export const OBSERVE_MAX_WAIT_MS = 600000;
export const OBSERVE_WAIT_CAP_MS = 570000;
// DEFAULT_POLICY.observeWaitCapMs = OBSERVE_WAIT_CAP_MS

// Problem = {field: string, problem: string, expected: string}
// role-routing.mjs
export function compactInvalidFields(problems)
// field별 첫 항목만, 최대 32개. 반환: {} 또는 {invalidFields: Problem[]}
export function assignmentProblems({context, assignment, expectedRevision,
  planRef = assignment?.role === 'arc_implementer' ? normalizePlanRef(assignment.planRef) : null})
// 반환: Problem[]. planRef는 정규화 결과이고, 원본은 assignment.planRef에서 읽는다.
export function invalidRoutingRequest(context, invalidFields = [])

// role-bridge.mjs
export function observationProblems({context, dispatchId, waitMs, event, nativeAgentId,
  lease, denied = false, policy = DEFAULT_POLICY})
// lease === undefined: 1단계. lease === null 또는 객체: 2단계. 반환: Problem[]
```

- [x] **1 (RED, 대기):** `role-bridge-observe-wait.test.mjs`에 추가한다. `DEFAULT_POLICY`를 import한다.

```js
test('default observe limits are 600000 input and 570000 wait cap', () => {
  assert.equal(DEFAULT_POLICY.observeMaxWaitMs, 600000);
  assert.equal(DEFAULT_POLICY.observeWaitCapMs, 570000);
});

test('observe returns running at the earlier of waitMs and the wait cap without touching the lease', async t => {
  const f = await setup(t, 'running');
  const before = await readLease(f.claudeHome, f.dispatchId);
  for (const [waitMs, observeWaitCapMs] of [[5000, 400], [400, 5000]]) {
    const begin = Date.now();
    const result = await observe(f, {waitMs, policy: {...DEFAULT_POLICY, observeWaitCapMs}});
    const elapsed = Date.now() - begin;
    assert.equal(result.routeStatus, 'running');
    assert.ok(elapsed >= 350 && elapsed < 3000, `elapsed: ${elapsed}ms`);
  }
  assert.deepEqual(await readLease(f.claudeHome, f.dispatchId), before);
  assert.doesNotThrow(() => process.kill(before.supervisor.pid, 0));
});

test('observe accepts 590000 and 600000 and returns a terminal lease at once', async t => {
  const f = await setup(t, 'completed');
  for (const waitMs of [590000, 600000]) {
    const begin = Date.now();
    assert.equal((await observe(f, {waitMs})).routeStatus, 'completed');
    assert.ok(Date.now() - begin < 1000);
  }
});
```

- [x] **2 (RED, observe 값):** `role-bridge-run.test.mjs:668`의 `540001`을 `600001`로 바꾸고 다음 테스트를 추가한다.

```js
const problems = result => (result.invalidFields ?? []).map(({field, problem, expected}) => [field, problem, expected]);

test('observe reports each rejected value without echoing inputs', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  const native = await prepare(f, 'arc_scouter'), bridge = await prepare(f, 'arc_planner');
  const observe = (dispatchId, extra = {}, context = f.context()) => recordRoleObservation({context, dispatchId, policy: policyWith(), ...extra});
  const wait = 'integer from 0 to 600000', agent = '1 to 256 characters without control characters';
  for (const [id, extra, expected] of [
    [bridge.dispatchId, {waitMs: 600001}, [['waitMs', 'out_of_range', wait]]],
    [bridge.dispatchId, {waitMs: -1}, [['waitMs', 'out_of_range', wait]]],
    [bridge.dispatchId, {waitMs: 1.5}, [['waitMs', 'invalid_value', wait]]],
    ['.hidden', {}, [['dispatchId', 'invalid_value', 'dispatch ID']]],
    [native.dispatchId, {event: 'bogus'}, [['event', 'invalid_value', 'started, completed, failed, cancelled']]],
    [native.dispatchId, {event: 'started', nativeAgentId: ''}, [['nativeAgentId', 'invalid_value', agent]]],
    [bridge.dispatchId, {waitMs: 600001, event: 'completed', nativeAgentId: 'a'}, [['waitMs', 'out_of_range', wait], ['nativeAgentId', 'not_allowed', 'only with event started']]],
    [native.dispatchId, {waitMs: 1}, [['waitMs', 'not_allowed', 'bridge dispatches only'], ['event', 'missing', 'required for native dispatches']]],
    [bridge.dispatchId, {event: 'started', nativeAgentId: 'a'}, [['event', 'not_allowed', 'native dispatches only'], ['nativeAgentId', 'not_allowed', 'native dispatches only']]],
    [native.dispatchId, {event: 'completed'}, [['event', 'invalid_state', 'lease state: running']]],
    [native.dispatchId, {event: 'cancelled', nativeAgentId: 'a'}, [['nativeAgentId', 'not_allowed', 'only with event started']]],
    [native.dispatchId, {event: 'started'}, [['nativeAgentId', 'missing', 'required with event started']]],
  ]) {
    const result = await observe(id, extra);
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(problems(result), expected, JSON.stringify(extra));
  }
  const missing = await observe('no-such-dispatch');
  const foreign = await observe(bridge.dispatchId, {}, f.context({workflowId: 'other-wf'}));
  assert.deepEqual(problems(missing), [['dispatchId', 'not_matched', 'dispatch of this workflow and host']]);
  assert.deepEqual({...missing, dispatchId: null}, {...foreign, dispatchId: null});
  const marker = 'INPUT-MARKER';
  const echoed = await observe(bridge.dispatchId, {waitMs: marker, event: marker, nativeAgentId: marker + '\n'});
  assert.equal(JSON.stringify(echoed).includes(marker), false);
});
```

  같은 테스트에 `hostPlatform`, `executionEnvironment`, `workflow`, `cwd`의 1단계 행을 추가한다. 잘못된 host만 주면 `hostPlatform`만 나오고 `executionEnvironment`는 나오지 않는다. `event:'cancelled'`의 상태 거부 문구는 `lease state: running, reserved`다.

- [x] **3 (RED, 키):** `role-bridge-run.test.mjs`의 `installed cli maps run-dispatch…`(`:690`) 뒤에 추가한다.

```js
test('routing commands report missing keys, unknown keys and values in one response', async t => {
  const f = await setup(t, {roles: {arc_planner: 'codex'}});
  const base = {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
  const combined = await runCli(f, 'observe', {...base, nope: 1, 'bad key\n': 2, 'other bad': 3, waitMs: 600001});
  assert.equal(combined.code, 2);
  assert.deepEqual(problems(combined.json), [
    ['dispatchId', 'missing', 'required key'],
    ['nope', 'not_allowed', 'key not accepted by this command'],
    ['<unrecognized key>', 'not_allowed', 'key not accepted by this command'],
    ['waitMs', 'out_of_range', 'integer from 0 to 600000'],
  ]);
  const many = await runCli(f, 'observe', {...base, ...Object.fromEntries(Array.from({length: 40}, (_, i) => [`k${i}`, i]))});
  assert.equal(many.json.invalidFields.length, 32);
  for (const command of ['routing-status', 'run-dispatch', 'resume', 'cancel']) {
    const result = await runCli(f, command, {...base, nope: 1});
    assert.deepEqual(codes(result.json), ['invalid_request']);
    assert.ok(problems(result.json).some(([field, problem]) => field === 'nope' && problem === 'not_allowed'), command);
  }
  const cleanup = await runCli(f, 'cleanup-dispatches', {...base, nope: 1});
  assert.equal(Object.hasOwn(cleanup.json, 'invalidFields'), false);
});
```

- [x] **4 (RED, prepare):** `role-routing-dispatch.test.mjs`에 `prepare-dispatch reports each invalid value`를 추가한다. spec R5 표의 행마다 사례를 하나 이상 둔다. 다음 값은 그대로 포함한다.

```js
const invalidOf = result => (result.invalidFields ?? []).map(({field, problem, expected}) => [field, problem, expected]);
const docsRule = 'complete document set or omission for the depth', hashRule = 'sha256:<64 lowercase hex>';
const pathRule = 'non-empty list of worktree-relative paths', modeRule = 'task, final, baseline';

test('prepare-dispatch reports each invalid value', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_planner: 'codex'}});
  await okClis(f);
  const without = (role, key) => { const value = request(role); delete value[key]; return value; };
  const badHash = extra => ({planRef: planRef([{...approvedDesign, ...extra}, approvedPlan])});
  for (const [assignment, expected] of [
    [{...request('arc_planner'), role: 'bogus', toolAccess: 1}, [['role', 'invalid_value', 'arc_scouter, arc_architect, arc_planner, arc_implementer, arc_tester, arc_reviewer']]],
    [request('arc_planner', {requestId: ''}), [['requestId', 'invalid_value', '1 to 256 characters without control characters']]],
    [request('arc_planner', {toolAccess: 1}), [['toolAccess', 'invalid_value', 'toolAccess request allowed for this role']]],
    [without('arc_implementer', 'planRef'), [['planRef', 'missing', 'required for arc_implementer']]],
    [request('arc_implementer', badHash({approvedSha256: 'a'.repeat(64)})), [['planRef.documents[0].approvedSha256', 'invalid_value', hashRule]]],
    [request('arc_implementer', badHash({pendingSha256: 'x'})), [['planRef.documents[0].pendingSha256', 'invalid_value', hashRule]]],
    ...[null, 1, {depth: 'Planned', approvalRef: 'a', documents: 1}, {depth: 'Planned', approvalRef: 'a', documents: [null]}]
      .map(value => [request('arc_implementer', {planRef: value}), [['planRef', 'invalid_value', docsRule]]]),
    [request('arc_planner', {planRef: omittedPlan}), [['planRef', 'not_allowed', 'arc_implementer only']]],
    [without('arc_tester', 'mode'), [['mode', 'missing', modeRule]]],
    [request('arc_tester', {mode: 'x'}), [['mode', 'invalid_value', modeRule]]],
    [request('arc_reviewer', {mode: 'final'}), [['mode', 'not_allowed', 'arc_tester only']]],
    [without('arc_implementer', 'allowedPaths'), [['allowedPaths', 'missing', pathRule]]],
    [request('arc_implementer', {allowedPaths: []}), [['allowedPaths', 'invalid_value', pathRule]]],
    [request('arc_tester', {allowedPaths: ['/abs']}), [['allowedPaths', 'invalid_value', 'list of worktree-relative paths']]],
    [request('arc_planner', {allowedPaths: []}), [['allowedPaths', 'not_allowed', 'arc_implementer or arc_tester only']]],
  ]) {
    const result = await prepare(f, assignment);
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(invalidOf(result), expected, JSON.stringify(assignment));
  }
  assert.equal(await leaseCount(f), 0);
});
```

  `taskId`, `expectedRevision`, 잘못된 `hostPlatform`·`executionEnvironment`·`workflow` 행도 같은 테스트에 둔다. CLI 사례 하나를 더한다. 입력은 `{hostPlatform:'claude', executionEnvironment:'claude-cli', role:'arc_implementer', nope:1}`이다. 항목은 순서대로 `expectedRevision`·`requestId`·`taskId`(`missing`, `required key`), `nope`(`not_allowed`), `planRef`·`allowedPaths`(`missing`)다. 기존 `prepare-dispatch rejects arc_qa without writes`(`:1122`)에는 응답에 `invalidFields`가 없다는 단언을 더한다.

- [x] **5 (RED, Node):** `host-service.test.mjs:348`의 `process.execPath`를 `await fs.realpath(process.execPath)`로 바꾼다. `:358` 테스트는 fixture에서 `spawn`도 받고 시작 뒤 `assert.equal(spawn.mock.calls[0].arguments[1][2], nodeFile)`를 단언한다. 기존 프로필 단언은 유지한다.

- [x] **6:** 실패를 확인한다. 기본값, 590000 거부, `invalidFields` 없음, symlink 경로가 원인이어야 한다.

```text
node --test tests/node/role-bridge-observe-wait.test.mjs tests/node/host-service.test.mjs
node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

- [x] **7 (GREEN, 정책·observe):** R1의 상수와 종료 시각 식을 적용한다. `recordRoleObservation`과 `recordNativeEvent`의 기존 거부 조건과 순서는 유지하고, 거부 응답에만 `...compactInvalidFields(observationProblems(...))`를 더한다.
  - `:175-178` 거부는 `{lease: undefined, denied: true}`, `:183` 이후 거부는 읽은 lease(없으면 `null`)로 만든다.
  - 1단계 표에 조합 행을 더하는 때는 `denied`가 true이거나 1단계 항목이 하나 이상일 때다. `event`가 알 수 없는 값이어도 조합 행의 조건을 그대로 적용한다.
  - 2단계에서 lease가 없거나 workflow·host가 다르면 `dispatchId` 항목 하나만 반환한다.
  - `observe`의 `workflow` 조건은 기존 `validContext`와 같은 비어 있지 않은 문자열이다.
  - lock 안의 재검사도 lock 안에서 읽은 lease로 목록을 만든다.
- [x] **8 (GREEN, prepare·키):** `assignmentProblems`를 R5 표 순서로 구현하고 `validateAssignment`를 이 함수로 대체해 삭제한다. 조건은 `host`·`environment` 검사와 `validateAssignment`의 합과 같아야 한다.
  - 해시 항목은 `planRef === null`이고 `documents`가 배열일 때 앞 16개에서 찾는다. 자기 속성이 있고 해시 형식이 아니면 항목을 만든다. 해시 항목이 없으면 `planRef` 항목을 만든다.
  - `command.mjs`는 누락 키, 허용되지 않은 키 순서로 목록을 만든다. `prepare-dispatch`와 `observe`는 값 문제를 뒤에 잇고 `invalidRoutingRequest`로 넘긴다. `observe`에는 `denied: true`를 넘기며 lease는 읽지 않는다.
  - `invalidRoutingRequest`는 `...compactInvalidFields(invalidFields)`를 더한다.
- [x] **9 (GREEN, Node):** `host-service.mjs:251`의 실행 인자를 `execPath`로 바꾼다. `readFiles` 계산은 바꾸지 않는다.
- [x] **10:** GEN을 수행한다. golden 차이는 위 런타임 5개 파일의 해시뿐이어야 한다.
- [x] **11:** 아래 Tester 검사 명령을 Implementer가 먼저 실행해 모두 PASS인지 확인한다.
- [x] **12:** fresh Tester(`mode: task`)가 검사를 실행하고 AC1–AC5, AC17을 판정한다.
- [x] **13:** Orchestrator가 수용하고 커밋한다: `feat(runtime): bridge 대기값 통일과 라우팅 거부 상세 추가`

**수용 기준:** AC1–AC5와 AC17을 만족한다. `reasons`, `decision`, 종료 코드, lease 형식이 같다. GEN 검사가 통과한다.

**Tester 검사:**

```text
node --test --test-timeout=300000
  tests/node/role-bridge-observe-wait.test.mjs tests/node/host-service.test.mjs tests/node/tool-access.test.mjs
  tests/node/role-dispatch-policy.test.mjs tests/node/role-bridge-support.test.mjs tests/node/role-bridge-resume.test.mjs
  tests/node/role-bridge-args.test.mjs tests/node/role-observe.test.mjs tests/node/role-dispatch-cleanup.test.mjs
  tests/node/dispatch-lease-v2.test.mjs tests/node/role-supervisor-descendants.test.mjs
  tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/gemini-composite.test.mjs
  tests/node/grok-composite.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/role-routing-anchor.test.mjs
  tests/node/anchor-flip.test.mjs tests/node/anchor-migration.test.mjs tests/node/capability-surfaces.test.mjs
  tests/node/status-labels.test.mjs tests/node/platform-registry.test.mjs tests/node/runtime-cli.test.mjs
  tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs
  tests/node/installed-layout-golden.test.mjs
node --test --test-timeout=300000 --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
node scripts/update-runtime-assets.mjs --check
node scripts/update-manifest.mjs --check
```

**관련 테스트와 이유:**
- `observe-wait`, `bridge-run`, `routing-dispatch`: 대기와 거부의 직접 증거다.
- `host-service`, `tool-access`: Node 실행 인자와 호출 경로를 확인한다.
- bridge, anchor, lease, gemini, grok 테스트: 바뀐 모듈의 import 소비자이며 네 플랫폼의 기존 판정을 확인한다.
- `runtime-cli`, `role-dispatch-cleanup`: 공용 진입부와 제외한 명령을 확인한다.
- 생성물 테스트 4개: 복제본과 고정값을 확인한다.

**고정 소비자:** plan-evidence의 `role-dispatch-policy`, `role-bridge`, `role-routing`, `command`, `host-service` 목록. 값 고정은 `role-bridge-run.test.mjs:668`, `host-service.test.mjs:348`, `baselineHash`, golden, MANIFEST다. 설치 소비자 `role-routing-install`, `upgrade-reapply`, `install-mode-n-platform`, `tui-package-consumer`는 동작 변경이 없어 최종 검증에서 실행한다. `composite-live`는 실제 CLI가 필요해 실행하지 않는다.

**보류 조건:** 기존 허용 요청이 거부되거나 사유 코드가 바뀌면 수용하지 않는다. 실행자의 sandbox 때문에 SERIAL 테스트를 실행할 수 없으면 `unverified`로 반환하고, Orchestrator가 실행 방법을 정할 때까지 수용을 보류한다.

---

### T2: 배정 폐기와 충돌 표시

**목표·범위:** R7–R10. AC6, AC7, AC9, AC8의 `discarded`, AC18 일부.

**선행·의존:** T1 수용·커밋. 동작 의존은 없고 생성물이 겹친다.

**변경 파일:**
- `lib/runtime/assignment.mjs:130-168`
- `lib/runtime/cooperative.mjs:5,235-260`
- `lib/runtime/cooperative-schema.mjs:29-38,62-69,86,97-102`
- `lib/runtime/evaluate.mjs:5,142`
- `shared/skill/runtime/`의 위 4개 파일(생성)
- `tests/node/runtime-assignment.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-schema.test.mjs`, `runtime-verification.test.mjs`
- `tests/node/runtime-versions.test.mjs`(`baselineHash`만), golden, MANIFEST(생성)

**변경 없음:** `verification.mjs`와 `acceptance.mjs`(기존 독립성 검사가 폐기 배정을 이미 제외), `store.mjs`, `evaluateAssignmentEnd`와 `recordCooperativeAssignmentResult`의 조건.

**인터페이스 (Produces):**

```js
// assignment.mjs
export function evaluateAssignmentDiscard({state, request})
// 허용: proposedTransition = {assignmentDiscard: {intentId, taskId, agentIds, discarded}}
// discarded = {requestId, messageRef, endedRef, approvalRef, revision}
export function applyAssignmentDiscard({state, transition}) // 입력을 바꾸지 않고 새 state 반환
// transition은 위 assignmentDiscard 객체다.
```

- [x] **1 (RED, 판정):** `runtime-assignment.test.mjs`의 `endFixture` 테스트 뒤에 추가한다.

```js
function discardFixture(status='mismatch'){
 const f=endFixture();
 f.intent.status=status;
 f.state.assignments=[];
 f.state.results=[];
 f.discardRequest={requestId:'discard:T2',expectedRevision:6,actor:{id:'operator',role:'orchestrator'},
  evidence:{kind:'assignment-discard',messageRef:'operator:discard',data:{intentId:'assign:T2',taskId:'T2',agentId:'impl-T2',endedRef:'native:ended',approvalRef:'user:discard'}}};
 return f;
}
const discard=f=>api.evaluateAssignmentDiscard({state:f.state,request:f.discardRequest});
const discarded={requestId:'discard:T2',messageRef:'operator:discard',endedRef:'native:ended',approvalRef:'user:discard',revision:7};

test('discard evaluation',()=>{
 for(const status of ['prepared','unknown','mismatch']){
  const result=discard(discardFixture(status));
  assert.equal(result.decision,'allow',result.reason);
  assert.deepEqual(result.ruleIds,['cooperative.assignment-discard']);
  assert.deepEqual(result.proposedTransition,{assignmentDiscard:{intentId:'assign:T2',taskId:'T2',agentIds:['impl-T2'],discarded}});
 }
 const several=discardFixture();
 several.state.results=['impl-a','impl-T2'].map(agentId=>({requestId:'assign:T2',data:{agentId}}));
 assert.deepEqual(discard(several).proposedTransition.assignmentDiscard.agentIds,['impl-a','impl-T2']);
 const never=discardFixture('prepared');
 never.discardRequest.evidence.data.agentId=null;
 assert.deepEqual(discard(never).proposedTransition.assignmentDiscard.agentIds,[]);
 for(const [reason,mutate] of [
  ['Orchestrator records assignment discard',f=>{f.discardRequest.actor.role='implementer';}],
  ...['succeeded','failed','cancelled'].map(status=>['Unresolved assignment intent required',f=>{f.intent.status=status;}]),
  ['Unresolved assignment intent required',f=>{f.discardRequest.evidence.data.taskId='T9';}],
  ['Recorded agent ID required',f=>{f.state.results=[{requestId:'assign:T2',data:{agentId:'other'}}];}],
  ['Recorded agent ID required',f=>{f.state.results=[{requestId:'assign:T2',data:{agentId:'other'}}];f.discardRequest.evidence.data.agentId=null;}],
  ...['prepared','unknown','mismatch'].map(status=>['Record the unresolved commit result before discarding the assignment',f=>{f.state.intents.push({operation:'commit',taskId:'T2',status});}]),
 ]){
  const f=discardFixture();
  mutate(f);
  const result=discard(f);
  assert.equal(result.decision,'hold');
  assert.deepEqual(result.ruleIds,['cooperative.assignment-discard']);
  assert.equal(result.reason,reason);
 }
});

test('discarded intent releases the task and path and stays terminal',()=>{
 const f=discardFixture();
 Object.assign(f.task,{status:'pending'});
 delete f.task.invalidated;
 f.request.arguments.correlation='native:2b';
 assert.equal(prepare(f).decision,'hold');
 f.state=api.applyAssignmentDiscard({state:f.state,transition:discard(f).proposedTransition.assignmentDiscard});
 assert.equal(prepare(f).decision,'allow');
 const intent=f.state.intents.find(i=>i.requestId==='assign:T2');
 assert.deepEqual([intent.status,intent.discarded],['cancelled',discarded]);
 assert.deepEqual(f.state.assignments,[{intentId:'assign:T2',taskId:'T2',agentId:'impl-T2',status:'discarded',source:'operator-attested',identityVerified:false,discarded}]);
 const late=api.recordCooperativeAssignmentResult({state:f.state,intent,observations:f.observations,result:{status:'succeeded',messageRef:'late',data:{correlation:'native:2',taskId:'T2',agentId:'impl-T2'}}});
 assert.deepEqual(late.ruleIds,['cooperative.assignment-terminal']);
});
```

- [x] **2 (RED, 충돌):** 같은 파일에 `assignment conflicts name their cause and next actions`를 추가한다. 다음 값을 단언한다.

```js
test('assignment conflicts name their cause and next actions',()=>{
 const own={requestId:'old',operation:'assign-agent',taskId:'T0',correlation:'old',paths:['/workspace/none.mjs']};
 const conflict=(intent,{completed=false,ended=false,taskId='T1'}={})=>{
  const f=fixture();
  f.state.intents.push({...own,...intent});
  if(completed){
   f.state.tasks.push({...f.state.tasks[0],id:'T0',status:'committed'});
   f.state.commits=[{taskId:'T0',requestId:'commit0',observationSource:'local-git'}];
   f.state.intents.push({operation:'commit',requestId:'commit0',taskId:'T0',status:'succeeded'});
  }
  if(ended)f.state.assignments.push({intentId:'old',taskId:'T0',agentId:'a0',status:'ended',source:'operator-attested'});
  f.request.taskId=taskId;
  const result=prepare(f);
  assert.deepEqual(result.ruleIds,['cooperative.assignment-active']);
  assert.equal(result.reason,'Resolve the conflicting assignments before preparing another');
  return result.conflicts;
 };
 const open=['record-result','assignment-discard'],close=['commit-task','assignment-end'];
 for(const status of ['prepared','unknown','mismatch']){
  assert.deepEqual(conflict({status,paths:['/workspace/code.mjs']}),[{intentId:'old',taskId:'T0',status,cause:'paths',nextActions:open}]);
 }
 assert.deepEqual(conflict({status:'succeeded',taskId:'T1'})[0].nextActions,close);
 assert.equal(conflict({status:'succeeded',taskId:'T1'})[0].cause,'task');
 assert.deepEqual(conflict({status:'succeeded'},{completed:true,taskId:'T0'})[0].nextActions,['add-new-task']);
 for(const option of [{completed:true},{ended:true}]){
  assert.deepEqual(conflict({status:'succeeded',correlation:'native:1'},option),[{intentId:'old',taskId:'T0',status:'succeeded',cause:'correlation',nextActions:['use-new-correlation']}]);
 }
});
```

  두 intent가 함께 충돌할 때 `conflicts`가 `state.intents` 순서인지도 단언한다.

- [x] **3 (RED, 명령 경로):** `runtime-cooperative.test.mjs`에 `assignment-discard changes only the intent, its assignments and its unresolved entries`를 추가한다. `committedWorkflow(t)`의 상태에 다음 값을 넣는다.

```js
const hash='sha256:'+'a'.repeat(64);
state.revision=6;
state.intents.push({requestId:'assign1',operation:'assign-agent',taskId:'T2',status:'mismatch',fingerprint:hash,correlation:'c1',paths:[code],target:state.target});
state.results.push({requestId:'assign1',status:'mismatch',messageRef:'reply',data:{agentId:'impl-1'},source:'operator-attested'});
state.audit.push({revision:4,intentId:'assign1'},{revision:5,intentId:'other'});
state.unresolved.push({kind:'stale-result',requestId:'r1',intentId:'assign1',revision:3},{kind:'target-changed',revision:4},{kind:'unmatched-result',requestId:'assign1',revision:4},
 {kind:'versions-changed',revision:4},{kind:'target-changed',revision:5},{kind:'stale-result',requestId:'r2',intentId:'other',revision:5});
```

  `runRecord('assignment-discard','user-approved',{intentId:'assign1',taskId:'T2',agentId:'impl-1',endedRef:'ended',approvalRef:'user:discard'})`가 `allow`여야 한다. 저장 상태에서 앞 세 `unresolved`만 `resolvedBy`가 그 `requestId`이고 나머지 셋에는 없다. `tasks`, `checks`, `acceptances`, `commits`, `results`는 전후가 `deepEqual`이다. 이어서 `readChanges`가 모든 task와 final에 `hash`를 반환하게 하고, T2의 `check`를 Tester ID `impl-1`로 준비하면 `cooperative.verification-independence`로 보류된다. 별도 사례로 T1(커밋됨)의 `unknown` 배정도 폐기되고 T1의 task와 commit이 그대로인지 확인한다.

- [x] **4 (RED·회귀 고정):**
  - `runtime-schema.test.mjs`에 `discarded state validation`을 추가한다. `legacyCheckState`의 원래 상태는 통과한다. 올바른 `discarded`도 통과한다. 다음은 각각 throw한다: intent의 키 누락, 키 추가, `revision:-1`, `status:'prepared'`, `operation:'check'`; 배정의 `status:'discarded'`만 있음, `discarded`만 있음; 저장된 `assignment-discard` record의 `agentId:''`, `agentId` 누락, 추가 키.
  - `runtime-verification.test.mjs`에 `discarded agents cannot verify`를 추가한다. `fixture()`와 `fixture('final','review')`의 `assignments`에 `{taskId:'T1',agentId:<actor ID>,status:'discarded',source:'operator-attested'}`를 넣으면 `cooperative.verification-independence`로 보류된다. final 사례의 앞 조건은 기존 `finalReviewWaitsForAcceptedTasks`(`:170`)와 같은 상태로 만족시킨다. 이 테스트는 기존 동작의 고정이므로 처음부터 통과해도 된다.

- [x] **5:** 실패를 확인한다. 원인은 새 함수, `conflicts`, 새 kind의 부재여야 한다.

```text
node --test tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-verification.test.mjs
```

- [x] **6 (GREEN, 판정):** R7 표 순서로 `evaluateAssignmentDiscard`를 구현한다. `agentIds`는 기록된 ID(결과 순서), 입력 ID 순서이며 중복을 뺀다. 순수 fixture를 위해 `state.results ?? []`로 읽는다. `evaluate.mjs:142` 바로 뒤에서 호출한다.
- [x] **7 (GREEN, 적용):** R8 표현 그대로 `applyAssignmentDiscard`를 구현한다. `cooperative.mjs`의 허용된 record 분기에서 `state.records.push(entry)` 앞에 호출하고 반환값으로 `state`를 바꾼다. `unresolved`와 `audit`이 없는 순수 fixture는 빈 배열로 다룬다.
- [x] **8 (GREEN, 충돌):** `conflictingAssignment`의 `some`을 원인 목록으로 바꾼다. 보류 여부의 조건은 바꾸지 않는다. 충돌이 있으면 R10의 문구와 `conflicts`를 반환한다.
- [x] **9 (GREEN, schema):** evidence kind를 추가하고 R7·R9의 입력, record, intent, 배정을 검사한다. 오류 문구는 입력에 `assignment discard`, 저장 상태에 `discarded assignment`를 쓴다.
- [x] **10:** GEN을 수행한다. golden 차이는 위 런타임 4개 파일의 해시뿐이어야 한다.
- [x] **11:** Tester 검사 명령을 Implementer가 먼저 실행해 모두 PASS인지 확인한다.
- [x] **12:** fresh Tester(`mode: task`)가 AC6, AC7, AC9와 AC8의 `discarded`를 판정한다.
- [x] **13:** Orchestrator가 수용하고 커밋한다: `feat(runtime): 미종결 배정 폐기와 충돌 배정 표시 추가`

**수용 기준:** 위 AC를 만족한다. 폐기가 task, 검사, 수용, 커밋, 결과, 작업 파일을 바꾸지 않는다.

**Tester 검사 (명령 RT):**

```text
node --test --test-timeout=300000
  tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-schema.test.mjs
  tests/node/runtime-verification.test.mjs tests/node/runtime-workflow.integration.test.mjs
  tests/node/runtime-acceptance.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/runtime-external.test.mjs
  tests/node/runtime-legacy-plan-amend.test.mjs tests/node/runtime-store.test.mjs tests/node/runtime-target-preparation.test.mjs
  tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs
  tests/node/installed-layout-golden.test.mjs
node scripts/update-runtime-assets.mjs --check
node scripts/update-manifest.mjs --check
```

**관련 테스트와 이유:**
- 앞 다섯 파일: 새 동작, 저장 형식, 독립성, 전체 흐름을 확인한다.
- `acceptance`, `evaluate`, `external`, `legacy-plan-amend`, `store`, `target-preparation`: 바뀐 네 모듈의 소비자이며 기존 조건이 유지되는지 확인한다.
- 생성물 테스트 4개: 복제본과 고정값을 확인한다.

**고정 소비자:** plan-evidence의 `assignment`, `cooperative`, `cooperative-schema`, `evaluate` 목록. 코드 고정은 `runtime-assignment.test.mjs:232,238,493,517`이다. `instruction-contracts.json`이 `evaluate.mjs`를 참조하므로 `instruction-layout`을 최종 검증에서 실행한다.

**보류 조건:** 폐기가 다른 intent의 `unresolved`나 `versions-changed`를 해소하거나, 새 필드가 없는 상태를 거부하면 수용하지 않는다.

---

### T3: 같은 워크플로의 버전 전환

**목표·범위:** R11–R16. AC10–AC14, AC8의 `versionHistory`, AC18 일부.

**선행·의존:** T2 수용·커밋. 전환은 `discarded` 상태를 그대로 보존해야 한다.

**변경 파일:**
- `lib/runtime/verification.mjs`
- `lib/runtime/evaluate.mjs:4,139-142`
- `lib/runtime/cooperative.mjs:3,235-260`
- `lib/runtime/cooperative-schema.mjs:29-69,83,97-100`
- `shared/skill/runtime/`의 위 4개 파일(생성)
- `tests/node/runtime-verification.test.mjs`, `runtime-cooperative.test.mjs`, `runtime-schema.test.mjs`, `runtime-workflow.integration.test.mjs`
- `tests/node/runtime-versions.test.mjs`(`baselineHash`만), golden, MANIFEST(생성)

**변경 없음:** `bootstrap.mjs`, `store.mjs`, `acceptance.mjs`, `external.mjs`, `target-preparation.mjs`, `invalidateAffectedEvidence`. `cooperative.mjs`의 planner·target-preparation 덮어쓰기 응답도 그대로 둔다.

**인터페이스 (Consumes/Produces):**

```js
// Consumes: external.mjs EXTERNAL_ACTIONS, T2의 intent.discarded와 배정 status 'discarded'
// verification.mjs
export function describeVersionChange({state, versions})
// 반환: {versionChange: {from, to, blockers: [{code, ids}]}, nextActions: string[]}
export function evaluateVersionTransition({state, request, versions})
// 허용: ruleIds ['cooperative.version-transition'], proposedTransition = {versionTransition}
// versionTransition = {from, to, requestId, messageRef, approvalRef, revision, source: 'operator-attested'}
export function applyVersionTransition({state, transition}) // 입력을 바꾸지 않고 새 state 반환
```

- [x] **1 (RED, blocker와 판정):** `runtime-verification.test.mjs`에 추가한다.

```js
const oldVersions={policy:'1',runtime:'cooperative-9',policyHash:hash,runtimeHash:hash};
const newVersions={...oldVersions,runtimeHash:other};
function transitionFixture(){
 const {state}=fixture();
 Object.assign(state,{versions:structuredClone(oldVersions),commits:[],unresolved:[],targetIntents:[],targetTransitions:[],plannerLedger:{version:1,stages:[]}});
 const request={requestId:'transition1',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},
  evidence:{kind:'version-transition',messageRef:'operator:transition',data:{from:structuredClone(oldVersions),to:structuredClone(newVersions),approvalRef:'user:versions'}}};
 return {state,request,versions:structuredClone(newVersions)};
}

test('version change describes blockers in order',()=>{
 const describe=mutate=>{const f=transitionFixture();mutate?.(f);return api.describeVersionChange(f);};
 assert.deepEqual(describe(),{versionChange:{from:oldVersions,to:newVersions,blockers:[]},nextActions:['record-version-transition']});
 const intent=(requestId,operation,status='prepared')=>({requestId,operation,status});
 const all=describe(f=>{
  f.versions.runtime='cooperative-10';
  f.state.plannerLedger.stages=[{id:'s1',pending:'call1',calls:[]},{id:'s2',pending:null,calls:[{status:'unknown'}]},{id:'s3',pending:null,calls:[{status:'succeeded'}]}];
  f.state.targetIntents=[{id:'t1'},{id:'t2'}];
  f.state.targetTransitions=[{intentId:'t2'}];
  f.state.intents=[intent('push1','push'),intent('odd1','future-op','mismatch'),intent('commit1','commit','unknown'),intent('call1','planner-call'),
   intent('assign1','assign-agent'),intent('check1','check'),intent('review1','review'),intent('commit0','commit','failed')];
 });
 assert.deepEqual(all.versionChange.blockers,[
  {code:'incompatible-version',ids:[]},
  {code:'planning-incomplete',ids:['s1','s2','call1','t1']},
  {code:'unresolved-commit',ids:['commit1']},
  {code:'unresolved-external',ids:['push1']},
  {code:'unresolved-intent',ids:['odd1']},
 ]);
 assert.deepEqual(all.nextActions,['start-new-workflow','record-unexecuted-commit-failed','resolve-with-previous-version']);
});

test('version transition evaluation',()=>{
 const allowed=transitionFixture();
 allowed.request.evidence.data.from=Object.fromEntries(Object.entries(oldVersions).reverse());
 const result=api.evaluateVersionTransition(allowed);
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.version-transition']);
 assert.deepEqual(result.proposedTransition,{versionTransition:{from:oldVersions,to:newVersions,requestId:'transition1',messageRef:'operator:transition',approvalRef:'user:versions',revision:2,source:'operator-attested'}});
 for(const [id,reason,mutate] of [
  ['revision','Stale revision',f=>{f.request.expectedRevision=0;f.request.actor.role='tester';}],
  ['version-transition','Orchestrator records the version transition',f=>{f.request.actor.role='tester';}],
  ['version-transition','No version change to record',f=>{f.versions=structuredClone(oldVersions);}],
  ['version-transition','Exact recorded and observed versions required',f=>{f.request.evidence.data.from.policyHash=other;}],
  ['version-transition','Exact recorded and observed versions required',f=>{f.request.evidence.data.to.runtimeHash=hash;}],
  ['version-transition','A new user approval is required for each version transition',f=>{f.state.versionHistory=[{approvalRef:'user:versions'}];}],
  ['version-transition','Resolve the version transition blockers first',f=>{f.state.intents.push({requestId:'c1',operation:'commit',status:'prepared'});}],
 ]){
  const f=transitionFixture();
  mutate(f);
  const held=api.evaluateVersionTransition(f);
  assert.equal(held.decision,'hold');
  assert.deepEqual(held.ruleIds,['cooperative.'+id]);
  assert.equal(held.reason,reason);
  if(reason.startsWith('Resolve'))assert.deepEqual({versionChange:held.versionChange,nextActions:held.nextActions},api.describeVersionChange(f));
 }
});
```

- [x] **2 (RED, 효과):** 같은 파일에 `version transition effects`를 추가한다. 상태에는 커밋된 T1, `accepted` T2, `held`+`invalidated` T3를 둔다. T1·T2·final의 검사, T1·T2의 수용, T1·T2 check intent, final review intent, `mismatch` 배정 intent, 배정 1개, finding 1개, `versions-changed`와 `target-changed` 항목을 둔다. `applyVersionTransition({state,transition})` 뒤 다음을 단언한다.

```js
assert.deepEqual(next.versions,newVersions);
assert.deepEqual(next.versionHistory,[transition]);
assert.deepEqual(next.tasks.map(t=>t.status),['committed','pending','held']);
assert.deepEqual(next.tasks[2],state.tasks[2]);
for(const key of ['checks','acceptances'])for(const [index,entry] of next[key].entries()){
 const before=state[key][index];
 if(entry.scope!=='final'&&entry.taskId==='T1')assert.deepEqual(entry,before);
 else assert.deepEqual(entry,{...before,stale:true,invalidatedBy:{versionTransition:'transition1'}});
}
for(const id of ['check:T2','review:final'])assert.equal(next.intents.find(i=>i.requestId===id).stale,true);
for(const id of ['check:T1','assign:T2'])assert.deepEqual(next.intents.find(i=>i.requestId===id),state.intents.find(i=>i.requestId===id));
for(const key of ['records','assignments','findings','commits','scopeVersion','targetVersion'])assert.deepEqual(next[key],state[key],key);
assert.equal(next.unresolved.find(u=>u.kind==='versions-changed').resolvedBy,'transition1');
assert.equal(next.unresolved.find(u=>u.kind==='target-changed').resolvedBy,undefined);
assert.deepEqual(state.versions,oldVersions);
```

- [x] **3 (RED, 명령 경로):** `runtime-cooperative.test.mjs`에 다음 helper와 테스트를 추가한다.

```js
async function driftVersions(f,keys){
 const current=await bootstrap.cooperativeVersions();
 let bytes=await fs.readFile(f.statePath,'utf8');
 const from={...current};
 for(const [index,key] of keys.entries()){
  from[key]='sha256:'+String(index+1).repeat(64);
  bytes=bytes.replaceAll(current[key],from[key]);
 }
 await fs.writeFile(f.statePath,bytes);
 return {from,to:current};
}
```

  - `version transition accepts changed policy and runtime hashes`: `['policyHash']`, `['runtimeHash']`, 둘 다에 대해 `status`가 `cooperative.versions`와 정확한 `versionChange`·`nextActions`를 반환한다. `runRecord('version-transition','operator:transition',{from,to,approvalRef:'user:versions'})`는 `allow`이고 저장된 `versions`가 `to`와 같다. T1과 그 checks·acceptances·commits는 전후가 같다. 같은 drift에서 일반 `note` 기록은 `cooperative.versions`로 보류된다.
  - `target drift holds before the version transition`: `observe`가 다른 HEAD를 반환하면 `cooperative.target`이고 저장된 `versions`는 그대로다. 잘못된 `from`과 runtime 라벨 차이도 `versions`를 바꾸지 않는다.
  - `second transition needs a new approval`: 첫 전환 뒤 저장 상태의 `versions.runtimeHash`와 `versionHistory.at(-1).to.runtimeHash`를 같은 다른 해시로 바꿔 두 번째 갱신을 재현한다. 이전 `approvalRef`는 `A new user approval is required for each version transition`으로 보류된다. 새 승인은 허용되고 이력 2개가 이어진다.
  - `an unexecuted commit recorded as failed unblocks the transition`: T2를 `accepted`로 두고 commit intent(`prepared`)를 넣는다. drift 뒤 전환은 보류된다. `readCommitGit`을 주입하고 `result` `{status:'failed',messageRef:'operator:not-executed',data:{}}`를 기록하면 응답은 `hold`, intent는 `failed`다. 이어서 전환은 `allow`, T2는 `pending`, 생긴 `versions-changed`는 해소된다.
  - `a mismatched assignment can succeed after the transition`: T2의 `assign-agent` intent(`mismatch`, 현재 target과 correlation 포함)를 둔다. 전환 뒤 `reconcile` 성공은 `allow`이고 intent는 `succeeded`다.
  - `late result of a pre-transition check stays stale`: T2의 검사를 현재 버전에서 준비하고 drift와 전환을 수행한다. 기존 검사의 성공 결과를 기록하면 검사는 `stale:true`이고 `status`는 `passed`가 아니다. 그 뒤 새 검사를 준비하고 통과시키면 마지막 검사는 `passed`다.

- [x] **4 (RED, schema):** `runtime-schema.test.mjs`에 `version history validation`을 추가한다. 필드 없음, 연속된 2개 항목은 통과한다. 배열이 아닌 값, 일곱 키 중 누락, 추가 키, 잘못된 해시, `source` 차이, 끊긴 `to`→`from`, 마지막 `to`와 `state.versions` 차이는 throw한다. 저장된 `version-transition` record의 추가 키, `from` 키 누락, 빈 `approvalRef`도 throw한다.

- [x] **5 (RED, 전체 흐름):** `runtime-workflow.integration.test.mjs`에 환경 변수 없이 실행되는 테스트를 추가한다. 기존 `:73-97`의 `setup`, 문서, `readGit`, `readCommitGit`, 커밋 관찰 방식을 쓴다.

```js
test('version transition keeps a committed task and renews an accepted task through final review',async t=>{
 // T1: code.mjs, T2: other.mjs(dependencies ['T1']); readChanges = {tasks:{T1:hash,T2:hash},final:hash}
 // T1: 배정 -> 검사 -> 수용 -> 커밋. T2: 배정 -> 검사 -> 수용.
 const before=JSON.parse(await fs.readFile(f.file));
 const {cooperativeVersions}=await import('../../lib/runtime/bootstrap.mjs');
 const to=await cooperativeVersions(),from={...to,runtimeHash:'sha256:'+'1'.repeat(64)};
 await fs.writeFile(f.file,JSON.stringify(before).replaceAll(to.runtimeHash,from.runtimeHash));
 const held=await runCooperativeCommand({...f.args,command:'status'});
 assert.deepEqual(held.ruleIds,['cooperative.versions']);
 assert.deepEqual(held.versionChange,{from,to,blockers:[]});
 assert.deepEqual(held.nextActions,['record-version-transition']);
 const drifted=held.state;
 const moved=await f.invoke('record',{evidence:{kind:'version-transition',messageRef:'operator:transition',data:{from,to,approvalRef:'user:versions'}}});
 assert.equal(moved.decision,'allow',moved.reason);
 const after=JSON.parse(await fs.readFile(f.file));
 assert.deepEqual(after.tasks.map(task=>task.status),['committed','pending']);
 assert.deepEqual(after.commits,drifted.commits);
 for(const key of ['checks','acceptances'])assert.deepEqual(after[key].filter(e=>e.taskId==='T1'),drifted[key].filter(e=>e.taskId==='T1'),key);
 assert.equal((await f.invoke('prepare',{operation:'commit',taskId:'T2',arguments:{acceptanceId:oldAcceptance}})).decision,'hold');
 // 같은 Tester로 T2 재검사 -> 재수용 -> 커밋 -> final Reviewer 통과
 assert.equal((await runCooperativeCommand({...f.args,command:'status'})).decision,'allow');
});
```

  주석의 단계는 기존 `:83-90`과 `:166`의 명령 형식으로 작성하고, 각 `decision`이 `allow`인지 단언한다. `oldAcceptance`는 전환 전 T2 수용의 `requestId`다.

- [x] **6:** 실패를 확인한다. 원인은 새 함수, `versionChange`, 새 kind의 부재여야 한다.

```text
node --test tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-schema.test.mjs tests/node/runtime-workflow.integration.test.mjs
```

- [x] **7 (GREEN, 판정):** R11과 R12의 표 순서로 구현한다. 비교와 복사는 `policy`, `runtime`, `policyHash`, `runtimeHash` 네 필드만 쓴다. `planner-call`은 `planning-incomplete`에만 넣고 `unresolved-intent`에는 넣지 않는다. `evaluate.mjs`에서 target 검사 뒤에 호출하고, `cooperative.versions` 보류에 `describeVersionChange` 결과를 더한다.
- [x] **8 (GREEN, 적용):** R13 표만 적용한다. `invalidateAffectedEvidence`를 호출하지 않는다. `cooperative.mjs`의 허용된 record 분기에서 `state.records.push(entry)` 앞에 호출한다.
- [x] **9 (GREEN, schema):** R12 입력과 R14 상태를 검사한다. 오류 문구는 입력에 `version transition`, 상태에 `version history`를 쓴다.
- [x] **10:** GEN을 수행한다. golden 차이는 위 런타임 4개 파일의 해시뿐이어야 한다. 라벨이 `cooperative-9`인지 확인한다.
- [x] **11:** Tester 검사 명령을 Implementer가 먼저 실행해 모두 PASS인지 확인한다.
- [x] **12:** fresh Tester(`mode: task`)가 AC10–AC14와 AC8의 `versionHistory`를 판정한다.
- [x] **13:** Orchestrator가 수용하고 커밋한다: `feat(runtime): 승인 기록으로 같은 워크플로의 버전 전환 지원`

**수용 기준:** 위 AC와 R16의 여섯 근거를 만족한다. 전환이 task를 수용하거나 커밋하지 않는다.

**Tester 검사:** T2의 명령 RT 세 개와 같은 descriptor를 T3에도 등록한다.

**관련 테스트와 이유:** T2와 같다. 추가로 `runtime-workflow.integration`이 전환에서 최종 리뷰까지의 새 흐름을, `runtime-acceptance`와 `runtime-external`이 완화되지 않은 조건을 확인한다.

**고정 소비자:** plan-evidence의 `verification`, `evaluate`, `cooperative`, `cooperative-schema` 목록. `cooperative.versions` 고정은 `runtime-workflow.integration.test.mjs:201,216`과 `runtime-schema.test.mjs:76`이며 바꾸지 않는다.

**보류 조건:** 전환 전 검사나 수용이 커밋·최종 리뷰의 근거로 남거나, 커밋된 task 항목이 바뀌면 수용하지 않는다.

---

### T4: 참조 문서와 규칙 고정

**목표·범위:** R2, R17–R20, R24. AC15, AC18 일부.

**선행·의존:** T1(대기·거부 상세), T2(폐기), T3(전환) 수용·커밋. 문서가 실제 동작을 설명해야 한다.

**변경 파일:**
- `shared/skill/references/coordination-common.md:105,106,201`
- `shared/skill/references/verification-common.md`(`**Command execution:**` 문단, `:128`, `:129`)
- `shared/skill/references/handoff-common.md:146,151,152,153,157`
- `shared/skill/references/commit-common.md:19`
- `tests/node/fixtures/rule-pins.json`
- `tests/node/fixtures/instruction-contracts.json`(`protected`의 `lib/runtime/evaluate.mjs`와 `shared/skill/runtime/evaluate.mjs` 해시 2개만)
- `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`(생성)

**변경 없음:** `planning-common.md`, `limits-common.md`, `handoff-worktree.md`, 플랫폼별 `skill/`, 역할 프로필, `test-scope-contract.test.mjs`, `test_harness_contract.py`, `test_arc_policy.py`, `lib/runtime/`.

- [x] **1 (RED):** `rule-pins.json`의 RP-725 `text`를 spec R17의 새 문장으로 바꾼다. RP-957 뒤에 RP-958, RP-959, RP-960을 추가한다. `doc`, `category`, `text`는 spec R24 표와 인용문 그대로다. `platforms`는 `["claude","codex","gemini","grok"]`다. `origin`은 RP-958이 `["docs/superpowers/specs/2026-12-03-pr98-followups-design.md (R17, R24)"]`, RP-959와 RP-960이 `["docs/superpowers/specs/2026-12-03-pr98-followups-design.md (R19, R24)"]`다. RP-725의 `origin`은 유지한다.
- [x] **2:** `node --test tests/node/rule-pins.test.mjs`를 실행해 새 문장 4개가 문서에 없어서 FAIL인지 확인한다.
- [x] **3 (GREEN, coordination):** R17의 다섯 변경을 적용한다. `:105`의 추가 문장은 문단 끝에 둔다.
- [x] **4 (GREEN, verification):** R18의 세 변경을 적용한다. 시간 문장은 Command execution 문단 안에 두고 새 문단을 만들지 않는다.
- [x] **5 (GREEN, handoff):** R19의 네 문장과 세 문단을 적용한다. 세 문단의 순서는 폐기, 전환, 새 워크플로다.
- [x] **6 (GREEN, commit):** `:19` 문단 뒤에 R20의 두 문단을 더한다. `:8`, `:10`, `:30`, `:32`는 바꾸지 않는다.
- [x] **6a:** `instruction-layout.test.mjs`가 `evaluate.mjs` 해시 차이로 실패하는지 확인하고, 두 값을 현재 파일의 SHA-256으로 바꾼 뒤 통과를 확인한다. T2와 T3의 누락을 바로잡는 변경이다.
- [x] **7:** GEN 3–5를 수행한다. golden 차이는 네 참조 문서에서 나온 플랫폼별 해시뿐이어야 한다.
- [x] **8:** Tester 검사 명령을 Implementer가 먼저 실행해 모두 PASS인지 확인한다.
- [x] **9:** fresh Tester(`mode: task`)가 검사를 실행하고, spec R17–R20 문구와 diff를 문장별로 대조한다.
- [x] **10:** Orchestrator가 수용하고 커밋한다: `docs(references): 실행 시간 구분과 폐기·전환 절차 안내 추가`

**수용 기준:** AC15. 새 문장이 spec과 같고 고정 문장을 다른 테스트 파일에 복사하지 않았다.

**Tester 검사:**

```text
node --test --test-timeout=300000
  tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/test-scope-contract.test.mjs
  tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/skill-sources.test.mjs
  tests/node/hardcoding-residual.test.mjs tests/node/package-references.test.mjs
  tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/runtime-assets.test.mjs
python3 -B -m unittest tests.test_harness_contract
node scripts/update-manifest.mjs --check
```

**관련 테스트와 이유:**
- `rule-pins`: 네 플랫폼의 고정 문장을 확인한다.
- `composite-instructions`, `test-scope-contract`, `instruction-language`, `instruction-layout`: 라우팅 문구, 문단 순서, 언어, 링크를 확인한다.
- `skill-sources`, `hardcoding-residual`, `package-references`: 공유 문서의 조합, host 중립, 패키지 참조를 확인한다.
- `test_harness_contract`: 고정된 기존 규칙을 확인한다.
- 나머지: 생성물을 확인한다.

**고정 소비자:** plan-evidence의 참조 문서별 목록과 공유 디렉터리를 순회하는 테스트. 직접 고정은 `rule-pins.json`, `test-scope-contract.test.mjs:239-249`, golden, MANIFEST다.

**보류 조건:** 읽지 않은 고정 문장과 충돌해 spec 9절 밖의 파일이나 다른 고정값을 바꿔야 하면 멈춘다.

---

### T5: 운영 문서와 이전 계획 기록

**목표·범위:** R21, R22. AC16, AC19 일부.

**선행·의존:** T4 수용·커밋. 운영 문서가 참조 문서와 같은 절차를 설명한다.

**변경 파일:** `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `docs/superpowers/plans/2026-12-03-playwright-chromium-service.md:236`과 바로 아래 새 줄.

**변경 없음:** 이전 계획의 F3와 나머지 줄, README와 번역본, MANIFEST.

- [x] **1 (RED):** 아래 구조 검사를 실행해 FAIL인지 확인한다. 이 명령은 Tester 검사 `DOC`이다.

```text
node --input-type=module -e "import fs from 'node:fs';import assert from 'node:assert/strict';const read=f=>fs.readFileSync(f,'utf8');for(const [f,words] of [['docs/harness-operation.md',['version-transition','versionChange','Runtime checks during development','Playwright Chromium AC9 live check']],['docs/harness-operation-ko.md',['version-transition','versionChange','개발 중 런타임 확인','Playwright Chromium AC9 실측 확인']]])for(const word of words)assert.ok(read(f).includes(word),f+': '+word);const lines=read('docs/superpowers/plans/2026-12-03-playwright-chromium-service.md').split('\n');const ten=lines.findIndex(l=>l.startsWith('- [x] **10'));assert.ok(ten>=0);assert.ok(lines[ten+1].startsWith('  - 진행 기록(2026-12-03): PR #98 본문 기준, 520b6a63'));assert.ok(lines.some(l=>l.startsWith('- [ ] **F3')));"
```

- [x] **2 (GREEN):** R21의 네 변경을 두 언어에 적용한다. `:90` 교체, 유지보수 표의 행, `:467` 뒤의 항목은 spec 문구를 그대로 쓴다. `:467` 항목은 바꾸지 않는다.
- [x] **3 (GREEN):** R22의 체크 1개와 진행 기록 1줄을 적용한다. F3는 체크하지 않는다.
- [x] **4:** Tester 검사 명령을 Implementer가 먼저 실행해 모두 PASS인지 확인한다.
- [x] **5:** fresh Tester(`mode: task`)가 검사를 실행하고 `git diff`로 두 언어의 대응과 이전 계획의 두 줄 차이를 확인한다.
- [x] **6:** Orchestrator가 수용하고 커밋한다: `docs(harness): 버전 전환과 개발 중 런타임 확인 절차 반영`

**수용 기준:** AC16. 이전 계획의 diff는 교체 1줄과 추가 1줄이다.

**Tester 검사:** 위 `DOC` 명령과 다음 명령.

```text
node --test --test-timeout=300000 tests/node/manifest.test.mjs
node scripts/update-manifest.mjs --check
```

**관련 테스트와 이유:** 운영 문서를 이름으로 참조하는 테스트는 plan-evidence에 없다. `DOC`은 필요한 항목과 F3 보존을, manifest 검사는 배포 목록이 바뀌지 않았는지를 확인한다.

**고정 소비자:** 운영 문서는 없음. 이전 계획 문서는 테스트 소비자가 조회되지 않았다.

**보류 조건:** 이전 계획의 다른 줄이나 승인 기록을 바꿔야 하면 멈춘다.

---

### T6: 느린 설치 테스트의 디스크 동기화 제거

**목표·범위:** R25. AC20, AC19 일부.

**선행·의존:** T5 수용·커밋. 기능 의존은 없다. 최종 설치 바이트로 두 설치 테스트를 실행하려고 마지막에 둔다.

**변경 파일:**
- `tests/node/fixtures/no-fsync.mjs`(신규)
- `tests/node/install-mode-n-platform.test.mjs`(`:25` 뒤 import 한 줄)
- `tests/node/legacy-profile-cleanup.test.mjs`(`:15` 뒤 import 한 줄)

**변경 없음:** `lib/safe-fs/index.mjs`, `fixtures/install-mode.mjs`, `run-suites.mjs`, `package.json`, 두 파일의 사례와 단언.

**인터페이스 (Produces):** `no-fsync.mjs`는 export가 없는 부수 효과 모듈이다. `FileHandle.prototype.sync`와 `DirectoryHandle.prototype.sync`를 `this.stat()`만 호출하는 일반 함수로 바꾼다.

- [x] **1 (RED):** 아래 명령이 `ERR_MODULE_NOT_FOUND`로 실패하는지 확인한다. 이 명령은 Tester 검사 `SYNC`다.

```text
node --input-type=module -e "import fs from 'node:fs';import assert from 'node:assert/strict';import './tests/node/fixtures/no-fsync.mjs';import {openRoot} from './lib/safe-fs/index.mjs';let calls=0;fs.fsyncSync=()=>{calls++;};const dir=openRoot(process.cwd()),file=dir.openFile('package.json');for(const handle of [file,dir]){handle.sync();handle.close();assert.throws(()=>handle.sync(),/Filesystem handle is closed/);}assert.equal(calls,0);"
```

- [x] **2 (GREEN):** fixture를 만들고 두 테스트 파일에 `import './fixtures/no-fsync.mjs';` 한 줄씩 더한다.
- [x] **3:** `SYNC`와 두 설치 테스트를 실행해 PASS를 확인한다.
- [x] **4:** fresh Tester(`mode: task`)가 검사를 실행하고 통과 수, 사례 수, 소요 시간을 보고한다.
- [x] **5:** Orchestrator가 수용하고 커밋한다: `test(installer): 느린 설치 테스트 2개의 디스크 동기화 제거`

**수용 기준:** AC20. `install-mode-n-platform`은 71개, `legacy-profile-cleanup`은 60개이고 모두 통과한다. 두 파일의 diff는 각각 import 한 줄이다. 소요 시간은 보고만 한다.

**Tester 검사:** `SYNC`와 다음 명령. 두 파일은 명령을 나눠 실행한다.

```text
node --test --test-timeout=300000 tests/node/install-mode-n-platform.test.mjs
node --test --test-timeout=300000 tests/node/legacy-profile-cleanup.test.mjs
```

**관련 테스트와 이유:** 두 파일이 fixture의 유일한 소비자다. `SYNC`는 동기화 호출 제거와 닫힌 handle 오류를 확인한다.

**고정 소비자:** 두 테스트 파일을 참조하는 곳은 plan-evidence에 없다. 다른 테스트는 fixture를 import하지 않는다.

**보류 조건:** native 모듈이 없어 실행할 수 없으면 빌드하거나 설치하지 않고 보고한다. 테스트가 300초 제한으로 취소되거나 사례 수가 다르면 수용하지 않는다. 전체 회귀의 병렬 부하에서 300초를 만족하는지는 `unverified`로 남긴다.

---

## 최종 검증 (T1–T6 수용·커밋 뒤)

- [x] **F1 (Orchestrator):** 호스트에서 저장소 관례상 Orchestrator용인 Git 통합 테스트를 실행하고 출력과 종료 코드를 F2 Tester에 전달한다. 임시 저장소만 쓰는지 출력과 `git status --short`로 확인한다.

```text
ARC_RUN_GIT_INTEGRATION=1 node --test --test-timeout=300000 tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-git.integration.test.mjs tests/node/runtime-target-preparation.integration.test.mjs
```

- [x] **F2 (fresh Tester, `mode: final`):** 아래 F2-A–F2-F를 실행하고 AC1–AC20을 판정한다. Tester의 명령당 제한은 위 표를 따른다.

**F2-A 모든 계약 테스트**

```text
node --test --test-timeout=300000
  tests/node/rule-pins.test.mjs tests/node/composite-instructions.test.mjs tests/node/test-scope-contract.test.mjs
  tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/skill-sources.test.mjs
  tests/node/hardcoding-residual.test.mjs tests/node/package-references.test.mjs tests/node/package.test.mjs
  tests/node/profile-render.test.mjs tests/node/platform-registry.test.mjs tests/node/capability-surfaces.test.mjs
  tests/node/status-labels.test.mjs tests/node/superpowers.test.mjs tests/node/visual-companion.test.mjs
  tests/node/npm-publish-workflow.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs
  tests/node/installed-layout-golden.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-versions.test.mjs
python3 -B -m unittest tests.test_harness_contract tests.test_arc_policy tests.test_claude_payload tests.test_codex_models
```

Python은 2026-12-03에 시작 HEAD(`520b6a63`)에서 모듈별로 실행해 확인했다. 알려진 기준 실패는 다음 2건뿐이며 새 실패와 구분한다.

- `test_arc_policy`의 `test_design_stage_correction_wording_removed`: git이 무시하는 로컬 파일 `codex/skill/.DS_Store`를 UTF-8로 읽다가 `UnicodeDecodeError`가 난다. 이 파일은 지우지 않는다.
- `test_claude_payload`의 `test_claude_skill_brief_requires_review_artifact_external_skills_and_waits`: `coordination.md`에 `yield`가 남아 있다.

`test_harness_contract`(34개)와 `test_codex_models`(22개)는 통과했다. 같은 이름과 같은 원인의 실패만 기준 실패로 본다.

**F2-B 검사 스크립트 전체:** 각각 exit 0. `--diff`는 차이 0이다.

```text
node scripts/update-runtime-assets.mjs --check
node scripts/update-manifest.mjs --check
npm run check:role-policy
node tests/node/fixtures/installed-layout.mjs --diff
node scripts/check-installer-parity.mjs
```

**F2-C trigger (1) 대체 검사: 공유 런타임 소비자**

```text
node --test --test-timeout=300000
  tests/node/runtime-assignment.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-schema.test.mjs
  tests/node/runtime-verification.test.mjs tests/node/runtime-workflow.integration.test.mjs tests/node/runtime-acceptance.test.mjs
  tests/node/runtime-evaluate.test.mjs tests/node/runtime-external.test.mjs tests/node/runtime-legacy-plan-amend.test.mjs
  tests/node/runtime-store.test.mjs tests/node/runtime-target-preparation.test.mjs tests/node/runtime-installed-entry.test.mjs
  tests/node/host-service.test.mjs tests/node/tool-access.test.mjs tests/node/role-dispatch-policy.test.mjs
  tests/node/role-bridge-observe-wait.test.mjs tests/node/role-bridge-support.test.mjs tests/node/role-bridge-resume.test.mjs
  tests/node/role-bridge-args.test.mjs tests/node/role-observe.test.mjs tests/node/dispatch-lease-v2.test.mjs
  tests/node/role-supervisor-descendants.test.mjs tests/node/role-routing-anchor.test.mjs
  tests/node/anchor-flip.test.mjs tests/node/anchor-migration.test.mjs
  tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/gemini-composite.test.mjs
  tests/node/grok-composite.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/grok-capability-evidence.test.mjs
```

**F2-D trigger (1) 대체 검사: 설치와 패키지 소비자**

```text
node --test --test-timeout=300000
  tests/node/role-routing-install.test.mjs tests/node/upgrade-reapply.test.mjs tests/node/upgrade-harness.test.mjs
  tests/node/management-operations.test.mjs tests/node/consumer.test.mjs tests/node/tui-package-consumer.test.mjs
  tests/node/release-artifact.test.mjs tests/node/release-artifact-process.test.mjs
node --test --test-timeout=300000 tests/node/install-mode-n-platform.test.mjs
node --test --test-timeout=300000 tests/node/legacy-profile-cleanup.test.mjs
```

**F2-E trigger (4) 대체 검사: 공개 입력과 응답**

```text
node --test --test-timeout=300000 tests/node/runtime-cli.test.mjs tests/node/role-dispatch-cleanup.test.mjs
node --test --test-timeout=300000 --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

**F2-F 범위와 문서:** `git diff --stat <H0 문서 커밋>..HEAD`와 전체 diff로 spec 9절 범위, F3와 기존 승인 줄, 이전 계획의 두 줄, 설치 테스트의 import 한 줄을 확인한다. plan 진행 체크는 범위 안이다. T5 `DOC`과 T6 `SYNC`를 다시 실행한다.

### 잠정 trigger 판단

| trigger | 판단 | 대체 검사와 이유 |
|---|---|---|
| (1) 공유 코드 | 해당 | 런타임 10개 파일이 여러 명령과 설치본에 쓰인다. F2-A, F2-C, F2-D와 F1로 import, 저장 상태, 네 플랫폼, 설치 소비자를 확인한다. |
| (4) 공개 입력·출력 | 해당 | `waitMs`, `invalidFields`, 새 record, 보류 응답이 바뀐다. F2-E와 F2-C의 cooperative 테스트로 입력, 응답, 종료 코드, 이전 상태를 확인한다. |
| 전체 회귀 | 실행하지 않음 | 사용자가 승인하지 않았다. 위 대체 검사로 남는 범위와 R25의 병렬 부하 결과는 `unverified`로 보고한다. |

### 겹치는 파일의 재검증

| 파일 | task | 재검증 |
|---|---|---|
| `evaluate.mjs`, `cooperative.mjs`, `cooperative-schema.mjs` | T2, T3 | F2-C, F1 |
| 네 런타임 테스트 파일 | T2, T3 | F2-C |
| `baselineHash`, 복제본 | T1–T3 | F2-A, F2-B |
| golden, MANIFEST | T1–T4 | F2-A, F2-B |

- [x] **F3 (Implementer → Tester, 필요할 때):** F1·F2의 새 실패는 최종 Reviewer 시작 전에 Implementer가 고치고 Tester가 재확인한다. 기준 실패와 새 실패를 구분하고, 간헐 실패 후보와 판정 불가 범위를 모두 처리한다.
- [x] **F4 (native Reviewer, 1회):** final Tester 작업이 끝난 뒤 H0 문서 커밋 이후의 전체 변경을 독립 검토한다.
  - 전환 뒤 낡은 검사나 수용이 살아남는 경로
  - 폐기로 독립성 검사를 피하는 경로
  - `invalidFields`와 새 응답의 정보 노출
  - 커밋된 증거와 F3의 보존
- [x] **F5 (필요할 때):** Reviewer 발견은 Implementer → Reviewer 재확인으로 해결하고 Tester를 다시 배정하지 않는다. 수정은 재확인까지 커밋하지 않고, 해결 뒤 후속 커밋 1개로 만든다.
  - 진행 기록(2026-12-03): F1 host 55/0/0. F2 final Tester db2fd83c: AC1–AC20 proven, 새 실패 0, sandbox 차단 12개는 사용자 선택으로 host 실행해 통과, 간헐 후보 1건(role-bridge-run 인증 상태 확인 미완료, 격리 3회 통과). F3 불필요. F4 Reviewer APPROVE(finding 0, nit 1). F5 nit는 사용자 승인으로 spec v3(mechanical)에서 고침.
- [ ] **F6 (Orchestrator):** 전체 수용을 판단한다. 설치본 갱신과 push를 하지 않았다는 점, 이 브랜치 런타임의 실제 디스패치와 AC9 Claude가 미검증이라는 점, R25 병렬 부하의 `unverified`를 보고한다.

**최종 보류 조건:** 필수 검사, Tester 새 실패, Reviewer 발견 중 하나라도 해결되지 않으면 완료로 보고하지 않는다.

## 요구와 수용 기준 대응

| 요구 | 위치 |
|---|---|
| R1, R3–R6, R23 | T1 |
| R2, R17–R20, R24 | T4 |
| R7–R10 | T2 |
| R11–R16 | T3 |
| R21, R22 | T5 |
| R25 | T6 |

| AC | task | 최종 확인 |
|---|---|---|
| AC1–AC5 | T1 | F2-C, F2-E |
| AC6, AC7, AC9 | T2 | F2-C |
| AC8 | T2(`discarded`), T3(`versionHistory`) | F2-C |
| AC10–AC14 | T3 | F1, F2-C |
| AC15 | T4 | F2-A |
| AC16 | T5 | F2-F |
| AC17 | T1 | F2-C |
| AC18 | T1–T4 | F2-A, F2-B |
| AC19 | 모든 task | F2-F |
| AC20 | T6 | F2-D, F2-F |

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P-J1 | R23을 T1에 넣는다. | 한 줄 변경이며 별도 task는 생성물과 Tester 순환만 늘린다. |
| P-J2 | T2와 T3를 나눈다. | 폐기와 전환은 따로 거부할 수 있는 기능이다. |
| P-J3 | `assignmentProblems`가 `validateAssignment`를 대체한다. | 두 판정이 달라질 수 없고 R5의 동등 조건을 만족한다. |
| P-J4 | `observe`는 기존 거부 조건을 유지하고 목록만 붙인다. | 판정 순서와 lock 실패 응답을 유지한다. |
| P-J5 | `compactInvalidFields`를 `role-routing.mjs`에 둔다. | `role-bridge.mjs`와 `command.mjs`가 이미 이 모듈을 import한다. |
| P-J6 | 상태 목록은 쉼표와 공백으로 잇고, 조합 항목은 알 수 없는 `event`에도 적용한다. | 다른 `expected` 형식과 R6 조건에 맞춘다. |
| P-J7 | 폐기와 전환의 적용 함수는 새 state를 반환한다. | 순수 테스트로 전후를 비교할 수 있다. |
| P-J8 | 빈 `versionHistory` 배열을 허용한다. | spec은 선택 배열만 요구하며 빈 배열은 끊긴 이력이 아니다. |
| P-J9 | drift 테스트는 상태 파일의 실제 해시를 모두 바꾼다. | `state.versions`만 바꾸면 이전 수용의 버전이 새 버전과 같아져 잘못 통과할 수 있다. |
| P-J10 | 플랫폼별 분기나 새 런타임 모듈을 만들지 않는다. | 공통 런타임이며 모듈 목록을 유지해야 한다. |
| P-J11 | 설치 소비자는 T1–T3마다 반복하지 않고 최종 검증에서 실행한다. | 설치 동작은 바뀌지 않고 최종 바이트를 한 번 확인하면 된다. |
| P-J12 | T5와 T6의 RED 검사는 `node -e` 명령으로 둔다. | spec 9절에 새 테스트 파일이 없다. 같은 명령을 requiredCheck로 쓸 수 있다. |
| P-J13 | T6을 마지막에 둔다. | 두 느린 테스트를 최종 설치 바이트에서 실행한다. |
| P-J14 | `ARC_RUN_GIT_INTEGRATION=1` 테스트는 F1에서 Orchestrator가 실행한다. | 저장소 파일이 Orchestrator용으로 표시하며 AC13은 환경 변수 없는 테스트로도 확인한다. |
| P-J15 | `--test-timeout=300000`을 모든 `node --test` Tester 명령에 쓴다. | 두 설치 테스트와 같은 기준이며 명령당 제한과 구분한다. |
| P-J16 | 기준 실패 2건은 고치지 않고 구분해 보고한다. | 이번 범위 밖이고, 하나는 로컬 파일이 원인이다. |

## 미결 결정

- 없음.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v1 | 2026-12-03T19:22:59+09:00 | 최초 승인 | T1–T6 | 최초 승인본 |
| v2 | 2026-12-03T20:27:13+09:00 | contract | T4, T5, T6 | T2와 T3가 바꾼 `evaluate.mjs`의 고정 해시 갱신이 파일 범위에서 빠져 있었다. |
