# 짝의 토큰 절약 3: 호출 합치기와 오류 수정 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 이미 정한 ARC 호출을 `arc_batch` 하나로 묶고, 짝의 준비와 기다림을 ARC가 맡게 하고, 짝에서 찾은 오류 네 가지를 고친다.

**Architecture:** `arc_batch`는 MCP 서버 안에서 기존 도구의 실행 함수를 차례로 부르고, 첫 실패에서 멈춘다. 짝 runtime은 저장 형식을 그대로 두고 `pair-service`와 `pair-relay`의 판단만 바꾼다. 설치된 참조를 읽는 일은 새 module `pair-reference`가 맡는다. 기능 commit(T1~T8)이 먼저이고 규칙 문장 commit(T9~T12)이 뒤따른다.

**Tech Stack:** Node ESM, TypeScript(`src/runtime`, `src/mcp`), `node:test`. 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-31-pair-token-savings-design.md`, version 4, SHA-256 `b8cc36318821cebe1faf72e98910eb061e58140105498ec2a2d748a4d2ad962b`. version 1~4 모두 2026-12-31에 사용자가 승인했다. 범위는 5.2~5.6절, 6.3절, S4~S10이다.

**앞선 것:** plan 1(문서 나누기), plan 2(`arc watch`), 중간 측정, 작은 확인 C-1~C-3이 모두 끝나야 시작한다. 2026-12-31에 모두 끝났고 세 확인이 다 통과해 빼는 작업은 없다.

**대상:** checkout `/Users/yunho/Desktop/project/arc`, branch `feat/direct-role-collaboration`. BASE는 세 plan의 승인 뒤 만드는 계획 문서 commit이다.

**위치 표기:** 줄 번호는 HEAD `aa393c0d` 기준의 참고값이다. 앞선 plan이 문서를 나누므로 편집 위치는 인용한 문장이나 함수 이름으로 찾는다.

**수준과 위험:** Architectural. 짝의 진행, 실행 인자, MCP 도구를 함께 바꾸므로 위험이 높다. 최종 Reviewer 한 명이 필요하다.

**범위 밖:** push, PR merge, 재설치, 실제 실행과 측정(S14~S16), 짝 저장 형식, 역할 권한, `arc watch`.

## Global Constraints

- `pair-store.mts`와 짝 저장 형식, cooperative 기록, lease 형식은 바꾸지 않는다.
- `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`은 build 생성물이다. 직접 고치지 않으며 Git에도 없다.
- 영어 문서와 규칙 문장은 영어로 쓴다. `docs/harness-operation-ko.md`는 한국어로 쓴다.
- 여러 platform 이름을 한 줄에 `{claude: ..., codex: ...}`로 적지 않는다. `tests/node/platform-registry.test.mjs:26`이 막는다.
- Implementer는 Codex bridge다. **Git을 바꾸거나 commit하지 않는다.** 수락, staging, commit은 Orchestrator가 한다.
- 작업마다 관련 테스트와 정적 검사만 실행한다. 비밀값과 이메일을 넣지 않는다.
- 이 plan의 작업 도중에는 재설치하지 않는다. T5는 T9가 만드는 anchor를 읽으므로, 그 사이의 설치본에서는 bridge 짝이 열리지 않는다.

## Review Focus

| 볼 것 | 확인하는 테스트 |
|---|---|
| 묶음이 앞 단계를 되풀이하거나 실패 뒤에 계속 가지 않는가 | T1 `arc_batch stops at the first step that is not allowed`, `repeating a finished batch changes no state` |
| native 준비가 relay 재시작에도 하나인가 | T4 `a native on-demand member is prepared once and starts on observe alone` |
| 기다리는 역할을 깨우지 않는가 | T6 `a Codex role that ended its turn is woken and a waiting one is not` |
| 붙이는 글에 token 절차가 없는가 | T5와 T9의 `pair-reference` 테스트 |
| Reviewer가 연 폴더에 쓰지 못하고, 실행 인자의 digest가 맞는가 | T8 `a Claude Reviewer in a linked worktree can only read the review folder` |

## 공통 명령

저장소 최상위 폴더에서 실행한다.

| 이름 | 명령 | 통과 |
|---|---|---|
| BUILD | `node scripts/build.mjs` | 종료 코드 0 |
| BUILD-CHECK | `node scripts/build.mjs --check` | 0 |
| NODE-TEST | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 0, `fail 0` |
| NODE-SERIAL | `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 <파일>` | 0, `fail 0` |
| MANIFEST / MANIFEST-CHECK | `node scripts/update-manifest.mjs` / `node scripts/update-manifest.mjs --check` | 0 |
| POLICY-CHECK | `node scripts/update-role-policy.mjs --check` | 0 |
| PINS | `node tests/node/fixtures/rule-pins.mjs check` | 0 |
| GOLDEN-DIFF / GOLDEN | `node tests/node/fixtures/installed-layout.mjs --diff` / `--write` | 0 |
| BASELINE-DIFF / BASELINE | `node tests/node/fixtures/rendering-baseline.mjs --diff` / `--write` | 0 |

- `role-bridge-run.test.mjs`는 serial 목록에 있으므로(`tests/node/run-suites.mjs:5`) NODE-SERIAL로 실행한다.
- `ARC_MCP_SYSTEM=off`는 MCP 관련 테스트를 단독으로 돌릴 때 필요하다. 모든 명령에 함께 쓴다.

**RT-PINS(runtime을 바꾸는 작업의 공통 검사):** NODE-TEST에 아래 파일을 넣는다.

```text
tests/node/runtime-versions.test.mjs tests/node/runtime-assets.test.mjs tests/node/manifest.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/platform-registry.test.mjs
```

**GEN(작업마다 마지막 구현 단계):**

1. BUILD
2. runtime을 바꾼 작업은 `runtime-versions.test.mjs`를 실행하고, 실패가 `baselineHash` 하나뿐임을 확인한 뒤 `tests/node/runtime-versions.test.mjs:11`의 값을 실제 값으로 바꾼다. module 목록의 차이가 함께 나오면 그것부터 고친다.
3. GOLDEN-DIFF와 BASELINE-DIFF를 실행한다. 차이가 이 작업의 파일에서 나온 것일 때만 GOLDEN 또는 BASELINE을 실행한다.
4. MANIFEST. `mcp-tools.test.mjs`가 `verifyPayload`를 부르므로 MANIFEST가 낡으면 관련 테스트가 실패한다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P3-T1 | none | — |
| B2 | P3-T2 | P3-T1 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B3 | P3-T3 | P3-T2 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B4 | P3-T4 | P3-T3 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B5 | P3-T5 | P3-T4 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B6 | P3-T6 | P3-T5 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B7 | P3-T7 | P3-T6 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B8 | P3-T8 | P3-T7 | build 결과, `MANIFEST.sha256`, `baselineHash`를 함께 바꾼다 |
| B9 | P3-T9 | P3-T8 | 기능이 먼저 있어야 문서가 맞다 |
| B10 | P3-T10 | P3-T9 | 같은 짝 문서와 생성물을 바꾼다 |
| B11 | P3-T11 | P3-T10 | 같은 짝 문서와 생성물을 바꾼다 |
| B12 | P3-T12 | P3-T11 | 같은 짝 문서와 생성물을 바꾼다 |
| B13 | P3-T13 | P3-T12와 최종 리뷰 | 최종 지적의 수정 |

확인이 실패해 작업을 빼면 다음 작업은 남은 바로 앞 작업을 기다린다.

## Deferred Artifacts

| Artifact | Handling | Reason |
|---|---|---|
| `MANIFEST.sha256` | in-task | 관련 테스트가 그 작업 안에서 읽는다 |
| `baselineHash` | in-task | 같은 이유 |
| `installed-layout-golden.json`, `rendering-baseline.json`, `runtime-exports.json` | in-task | 바꾼 작업에서 바로 확인한다 |

미루는 생성물은 없다.

## 확인이 실패했을 때 빼는 것

이 plan은 세 확인이 모두 통과한 경우로 적었다.

| 확인 | 빼는 작업 | 빼는 문장과 바꿀 것 |
|---|---|---|
| C-1 | T6과 T10 전체 | `end_turn`, `pair turn sent`, `agent-fragments.json`의 새 문장이 모두 빠진다. T3의 `lastMessageAt`은 남는다. 빼기 전에 사용자에게 바로 묻는다 |
| C-2 | T7과 T11 전체 | `3900000`이 들어간 문장이 모두 빠지고 570,000을 그대로 쓴다 |
| C-3 | T8 전체 | RF-2를 다시 설계해 승인받는다. T12는 "C-3이 실패한 경우"의 글로 바꿔 진행한다 |

다른 작업은 빠진 작업에 기대지 않는다. T6만 T3의 함수를 쓴다.

## 파일 구성

| 파일 | 작업 | 변경 |
|---|---|---|
| `src/mcp/tools.mts` | T1, T5 | `arc_batch`; `RUNTIME_CORE_MODULES` |
| `src/mcp/server.mts` | T1 | 도구 등록 |
| `src/runtime/pair-service.mts` | T2, T4, T5, T6, T7 | Q1, native `prepare`, 참조와 크기, `end_turn`, `waitMs` |
| `src/runtime/pair-relay.mts` | T3, T4, T5, T6 | O-A, native 준비, 붙이는 글, 깨우기 |
| `src/runtime/pair-reference.mts` | T5 | 새 파일 |
| `src/runtime/bootstrap.mts`, `lib/installer/runtime-assets.mjs` | T5 | module 목록 |
| `src/runtime/role-bridge.mts` | T2, T8 | export 하나, 폴더 만들기 |
| `src/runtime/role-bridge-args.mts`, `role-supervisor.mts` | T8 | 실행 인자 |
| `shared/skill/references/`의 짝과 coordination 문서, platform 문서 | T9~T12 | 규칙 문장 |
| `lib/prompts/agent-fragments.json` | T10 | 짝 문장 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | T9, T11 | 도구, 권한, 기다림 |
| `src/runtime/pair-store.mts`, `src/mcp/pair-server.mts`, `src/runtime/command.mts` | - | 변경 없음(spec 6.4: 기존 필드와 명령으로 충분하다) |
| `claude/agents/*`, `codex/agents/*` | - | 변경 없음. 저장소 파일에는 `{{ARC_AGENT_FRAGMENT:common.pair-collaboration}}` 표시만 있고 설치할 때 펼쳐진다 |
| `tests/node/fixtures/rule-pins.json` | - | 변경 없음. 바뀌는 문장의 핵심 문구로 검색했을 때 걸리는 pin이 0개였다. T9~T12마다 PINS로 다시 확인한다 |
| `tests/node/fixtures/bridge-args-golden.json` | - | 변경 없음. 기존 조합의 인자가 같아야 한다 |
| `lib/policy/role-policy.json`, `README` | - | 변경 없음(spec 6.4) |

---

## P3-T1: `arc_batch`

**목표와 범위:** 이미 정한 ARC 호출 1~10개를 순서대로 실행하고 첫 실패에서 멈추는 도구를 더한다(spec 5.2, S4).

**Files**
- Modify: `src/mcp/tools.mts`(`ToolParams`, `ToolHandlerOptions`, `STATUS_BATCH_TOOL` 뒤, `INPUT_GUIDES` 뒤, `parseStatusBatch` 뒤, `createToolHandler`)
- Modify: `src/mcp/server.mts:230-239`
- Test: `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-management.test.mjs:397`, `tests/node/mcp-auth.test.mjs:75`
- Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B1
- After: 없음(이 plan의 첫 작업)
- Paths: `src/mcp/tools.mts`, `src/mcp/server.mts`, 위 테스트, `MANIFEST.sha256`
- Shared: `MANIFEST.sha256`, build 결과
- Serial reason: 공유 생성물

**Interfaces**
- `BATCH_TOOL: {name:'arc_batch', description}`, `BATCH_TOOLS: readonly string[]`
- `batchTimeLimitMs(platform: Platform): number`
- `batchInputSchema()`, `batchGuideSchema()`
- `ToolHandlerOptions.now?: () => number`

- [x] **Step 1: 실패하는 테스트.** `mcp-tools.test.mjs`의 import에 `BATCH_TOOLS, batchTimeLimitMs`를, 하네스 import에 `noteInput`을 더하고 아래를 더한다.

```js
const step = (tool, input = {}, extra = {}) => ({tool, input, ...extra});
const allowed = (result = {}) => ({exitCode: 0, result: {decision: 'allow', ...result}});
function batchOf(answer = () => allowed(), overrides = {}) {
  const calls = [];
  const handler = stubHandler({loadRuntime: () => ({
    executeWorkflowRequest(request) { calls.push(request); return answer(request, calls.length - 1); },
  }), ...overrides});
  return {calls, handler, run: (steps, over = {}) => handler('arc_batch', {...params, ...over, steps})};
}
const prepareStep = (operation, over = {}) => step('arc_prepare', {operation, ...over});

test('arc_batch refuses every invalid form before any step runs', async () => {
  const cases = [
    [[], 'steps'],
    [Array.from({length: 11}, () => step('arc_record')), 'steps'],
    [['x'], 'steps[0]'],
    [[{...step('arc_record'), extra: 1}], 'steps[0]'],
    [[step('arc_cancel')], 'steps[0].tool'],
    [[step('arc_batch')], 'steps[0].tool'],
    [[{tool: 'arc_record'}], 'steps[0].input'],
    [[step('arc_handoff_record_write', {content: 'x'})], 'steps[0].slug'],
    [[step('arc_record', {}, {slug: 's'})], 'steps[0].slug'],
    [[step('arc_record', {}, {view: 'compact'})], 'steps[0].view'],
    [[step('arc_run_dispatch', {}, {view: 'full'})], 'steps[0].view'],
    [[step('arc_record', {expectedRevision: '$revision'})], 'steps[0].input.expectedRevision'],
    [[step('arc_record'), step('arc_prepare_dispatch', {expectedRevision: '$revision'})], 'steps[1].input.expectedRevision'],
    [[step('arc_record'), step('arc_record', {actor: {id: '$revision'}})], 'steps[1].input.actor.id'],
    [[step('arc_run_dispatch', {dispatchId: '$dispatchId:0'})], 'steps[0].input.dispatchId'],
    [[step('arc_record'), step('arc_run_dispatch', {dispatchId: '$dispatchId:0'})], 'steps[1].input.dispatchId'],
    [[step('arc_prepare_dispatch'), step('arc_run_dispatch', {brief: '$dispatchId:0'})], 'steps[1].input.brief'],
    [[step('arc_record', {requestId: 'a'}), step('arc_record', {requestId: 'a'})], 'steps[1].input.requestId'],
    [[step('arc_observe', {})], 'steps[0].input.event'],
    [[step('arc_observe', {event: 'failed'})], 'steps[0].input.event'],
    [[step('arc_observe', {event: 'started', waitMs: 0})], 'steps[0].input.waitMs'],
    ...['push', 'merge', 'deploy', 'publish'].map(name => [[prepareStep(name)], 'steps[0].input.operation']),
    [[step('arc_record'), prepareStep('accept')], 'steps[1].input.operation'],
    [[prepareStep('accept'), step('arc_record')], 'steps[1]'],
    [[step('arc_record'), prepareStep('commit')], 'steps[1].input.operation'],
    [[prepareStep('commit'), step('arc_record')], 'steps[0].input.operation'],
    [[step('arc_pair_open'), step('arc_pair_open')], 'steps[1].tool'],
  ];
  for (const [steps, field] of cases) {
    const {calls, run} = batchOf();
    const response = await run(steps), {exitCode, result} = body(response);
    assert.equal(response.isError, false, field);
    assert.deepEqual([exitCode, result.decision, result.reasonCode, result.invalidFields[0].field, calls.length],
      [2, 'deny', 'invalid_request', field, 0], JSON.stringify(steps).slice(0, 200));
  }
  for (const steps of [[prepareStep('accept')], [prepareStep('commit')], [prepareStep('accept'), prepareStep('commit')]]) {
    assert.equal(body(await batchOf().run(steps)).exitCode, 0);
  }
});

test('arc_batch passes on only the record revision and a dispatch ID', async () => {
  const {calls, run} = batchOf(({command}, index) =>
    allowed({...(command === 'prepare-dispatch' ? {dispatchId: 'd-9'} : {}), revision: 10 + index}));
  const {exitCode, result} = body(await run([
    step('arc_init'), step('arc_record', {expectedRevision: '$revision'}), step('arc_prepare_dispatch', {expectedRevision: 'rev-1'}),
    step('arc_run_dispatch', {dispatchId: '$dispatchId:2', brief: 'costs $revision'}),
    step('arc_result', {expectedRevision: '$revision', result: {data: {agentId: '$dispatchId:2'}}}),
    step('arc_pair_open', {members: [{dispatchId: '$dispatchId:2'}, {start: 'on-demand'}]}),
    step('arc_handoff_record_write', {content: 'x'}, {slug: 's'}),
  ]));
  assert.deepEqual([exitCode, result.decision, result.stopped, result.notRun], [0, 'allow', null, []]);
  assert.deepEqual(result.steps.map(({index, tool}) => [index, tool]).at(-1), [6, 'arc_handoff_record_write']);
  assert.equal(calls[1].input.expectedRevision, 10);
  assert.deepEqual(calls[3].input, {dispatchId: 'd-9', brief: 'costs $revision'});
  // The dispatch in between does not move the record revision.
  assert.deepEqual([calls[4].input.expectedRevision, calls[4].input.result.data.agentId], [11, 'd-9']);
  assert.deepEqual(calls[5].input.members, [{dispatchId: 'd-9'}, {start: 'on-demand'}]);
  assert.deepEqual([calls[6].workflowId, calls[6].slug], [undefined, 's']);
});

test('arc_batch stops at the first step that is not allowed', async () => {
  const cases = [
    [{exitCode: 2, result: {decision: 'deny'}}, [2, 'deny', 'step_not_allowed', false]],
    [{exitCode: 3, result: {decision: 'hold'}}, [3, 'hold', 'step_not_allowed', false]],
    [{exitCode: 0, result: {decision: 'hold'}}, [3, 'hold', 'step_not_allowed', false]],
    [{exitCode: 1, result: {decision: 'hold'}}, [1, 'hold', 'step_not_allowed', true]],
    [null, [1, 'hold', 'server_error', true]],
  ];
  for (const [answer, expected] of cases) {
    const {calls, run} = batchOf((_request, index) => {
      if (index === 0) return allowed({tokens: {watch: 'one-time'}});
      if (answer === null) throw Error('runtime failed');
      return answer;
    });
    const {exitCode, result} = body(await run([step('arc_pair_open'), step('arc_result'), step('arc_record')]));
    assert.deepEqual([exitCode, result.decision, result.stopped.reason, result.stopped.uncertain], expected);
    assert.deepEqual([result.stopped.index, result.notRun, calls.length], [1, [2], 2]);
    assert.equal(result.steps[0].result.tokens.watch, 'one-time');
    assert.equal(Object.hasOwn(result.steps[1], 'serverError'), answer === null);
  }
});

test('arc_batch starts no step after its time limit', async () => {
  assert.deepEqual(PLATFORMS.map(batchTimeLimitMs), PLATFORMS.map(platform => platform === 'codex' ? 147000 : 34000));
  for (const [elapsed, ran] of [[34000, 2], [34001, 1]]) {
    let clock = 0;
    const {calls, run} = batchOf(() => { clock += elapsed; return allowed(); }, {now: () => clock});
    const {exitCode, result} = body(await run([step('arc_record'), step('arc_record')]));
    assert.equal(calls.length, ran);
    if (ran === 1) {
      assert.deepEqual([exitCode, result.decision, result.stopped, result.notRun],
        [3, 'hold', {index: 1, reason: 'time_limit', uncertain: false}, [1]]);
    }
  }
});

test('arc_batch does not start a role whose brief still needs the preparation result', async () => {
  const start = [step('arc_prepare_dispatch'), step('arc_run_dispatch', {dispatchId: '$dispatchId:0'})];
  const none = {surfaces: ['none'], delivery: 'none', materials: [], briefText: null, warnings: []};
  for (const [extra, stopped] of [
    [{}, false], [{toolAccess: {conditions: []}}, false], [{uiSkills: none}, false],
    [{toolAccessDefault: {applied: false, reason: 'explicit_request'}}, false], [{toolAccessDefault: {applied: true}}, false],
    [{toolAccess: {conditions: ['c']}}, true], [{toolAccessSuggestion: {envPresets: ['npm']}}, true],
    [{uiSkills: {...none, delivery: 'runtime', materials: [{id: 'm'}]}}, true], [{uiSkills: {...none, warnings: [{code: 'w'}]}}, true],
    [{toolAccessDefault: {applied: false, reason: 'unavailable'}}, true],
  ]) {
    const {calls, run} = batchOf(() => allowed({dispatchId: 'd-1', ...extra}));
    const {exitCode, result} = body(await run(start));
    assert.deepEqual([calls.length, exitCode, result.stopped?.reason ?? null],
      stopped ? [1, 3, 'brief_input_required'] : [2, 0, null], JSON.stringify(extra));
  }
  const {calls, run} = batchOf(() => allowed({dispatchId: 'd-1', toolAccess: {conditions: ['c']}}));
  assert.equal(body(await run([start[0], step('arc_handoff_record_write', {content: 'x'}, {slug: 's'})])).exitCode, 0);
  assert.equal(calls.length, 2);
});

test('arc_batch returns each step as the single tool does and logs one call', async () => {
  const events = [], answer = () => allowed({revision: 1, proposedTransition: {big: true}});
  const {handler, run} = batchOf(answer, {onCall: event => events.push(event.tool)});
  for (const view of [undefined, 'summary', 'full']) {
    const extra = view ? {view} : {};
    const single = body(await handler('arc_record', {...params, input: {}, ...extra}));
    assert.deepEqual(body(await run([step('arc_record', {}, extra)])).result.steps[0], {index: 0, tool: 'arc_record', ...single});
  }
  assert.deepEqual(events, Array(3).fill(['arc_record', 'arc_batch']).flat());
  const off = stubHandler({readConfig: () => ({...config, enabled: false})});
  assert.equal(body(await off('arc_batch', {...params, steps: [step('arc_record')]})).serverError.code, 'server_disabled');
});

test('repeating a finished batch changes no state', async t => {
  const {cwd, handler} = await fixture(t);
  const send = steps => handler('arc_batch', {platform: 'claude', cwd, workflow: 'w1', steps}).then(body);
  const file = path.join(cwd, '.git/arc/workflows/w1/state.json');
  const note = (id, revision) => step('arc_record', {...noteInput(id, 0, 'Fixture note'), expectedRevision: revision});
  const opening = [step('arc_init', initInput), note('first', '$revision'), note('second', '$revision')];
  assert.deepEqual([(await send(opening)).exitCode, JSON.parse(await fs.readFile(file, 'utf8')).revision], [0, 2]);
  const saved = await fs.readFile(file, 'utf8');
  const again = await send(opening);
  assert.deepEqual([again.exitCode, again.result.stopped, again.result.notRun],
    [1, {index: 0, reason: 'step_not_allowed', uncertain: true}, [1, 2]]);
  const replay = await send([note('first', 0), note('third', '$revision')]);
  assert.deepEqual([replay.exitCode, replay.result.stopped.index, replay.result.notRun], [3, 0, [1]]);
  assert.equal(await fs.readFile(file, 'utf8'), saved);
});
```

`tools/list advertises the runtime input guides`(1366행) 끝에는 아래를 더한다. `VIEW_DESCRIPTIONS`는 그대로 둔다.

```js
  const {steps} = tools.arc_batch.inputSchema.properties;
  assert.deepEqual(tools.arc_batch.inputSchema.required, ['platform', 'cwd', 'workflow', 'steps']);
  assert.deepEqual([steps.minItems, steps.maxItems, steps.items.properties.tool.enum], [1, 10, [...BATCH_TOOLS]]);
```

`mcp-management.test.mjs:397`과 `mcp-auth.test.mjs:75`의 `+ 1`은 `+ 2`로 바꾼다. `TOOLS.length===20`은 유지한다.

- [x] **Step 2: 실패 확인.** NODE-TEST로 세 파일을 실행한다. 기대: `BATCH_TOOLS` import 오류로 `mcp-tools`가 실패하고, 다른 두 파일은 도구 수로 실패한다.

- [x] **Step 3: 구현.** `tools.mts`에 더한다.

```ts
// ToolParams
  steps?: unknown;
// ToolHandlerOptions
  now?: () => number;
```

```ts
const BATCH_MAX_STEPS = 10;
export const BATCH_TOOLS: readonly string[] = Object.freeze([
  'arc_handoff_record_write', 'arc_init', 'arc_record', 'arc_prepare', 'arc_result', 'arc_reconcile',
  'arc_prepare_dispatch', 'arc_run_dispatch', 'arc_resume', 'arc_observe', 'arc_pair_open',
]);

export const BATCH_TOOL = Object.freeze({
  name: 'arc_batch',
  description: 'Run 1–10 ARC calls that are already decided, in order, and stop at the first one that is not allowed. ' +
    'Use "$revision" as expectedRevision for the revision of the previous record step and "$dispatchId:<n>" for the dispatch that step n prepared. ' +
    'If the response is lost or stopped.uncertain is true, check the state before you send only the remaining steps.',
} as const);

/** The time that the last started step may still need inside the longest host call. */
const BATCH_LAST_STEP_MS = 15000;
const MEASURED_WAIT_LIMITS = Object.values(OBSERVE_WAIT_LIMIT_MS).filter(limit => limit > 0);

/** An unmeasured platform gets the shortest measured limit. */
export function batchTimeLimitMs(platform: Platform) {
  return (OBSERVE_WAIT_LIMIT_MS[platform] || Math.min(...MEASURED_WAIT_LIMITS)) - BATCH_LAST_STEP_MS;
}

export function batchInputSchema() {
  return {
    type: 'object' as const, additionalProperties: false as const, required: ['platform', 'cwd', 'workflow', 'steps'],
    properties: {
      platform: {enum: [...PLATFORMS]}, cwd: {type: 'string', minLength: 1}, workflow: {type: 'string'},
      steps: {type: 'array', items: {type: 'object'}},
    },
  };
}
```

`INPUT_GUIDES` 뒤에 더한다.

```ts
export function batchGuideSchema() {
  const schema = batchInputSchema();
  return {...schema, properties: {...schema.properties, steps: {
    ...schema.properties.steps, minItems: 1, maxItems: BATCH_MAX_STEPS,
    items: inputGuide({tool: {enum: [...BATCH_TOOLS]}, input: OBJECT}, {slug: TEXT, view: {enum: [...DECISION_VIEWS]}}),
    description: 'Each input is the input of that tool. slug is only for arc_handoff_record_write.',
  }}};
}
```

`parseStatusBatch` 뒤에 더한다.

```ts
interface BatchStep {
  tool: string;
  input: Record<string, unknown>;
  slug?: string;
  view?: StatusView;
}

const REVISION_REFERENCE = '$revision';
const REVISION_STEPS = ['arc_record', 'arc_prepare', 'arc_result', 'arc_reconcile'];
const RECORD_STEPS = ['arc_init', ...REVISION_STEPS];
const DISPATCH_STEPS = ['arc_run_dispatch', 'arc_resume', 'arc_observe'];
const EXTERNAL_OPERATIONS = ['push', 'merge', 'deploy', 'publish'];
/** Only a whole value is a reference. The same characters inside a longer text stay text. */
const isReference = (value: string) => value === REVISION_REFERENCE || /^\$dispatchId(?::\S*)?$/.test(value);
const preparedStep = (value: string) => {
  const match = /^\$dispatchId:(0|[1-9]\d*)$/.exec(value);
  return match ? Number(match[1]) : null;
};

/** Copies a JSON value and lets `change` replace each string. `place` is written as in `members[0].dispatchId`. */
function mapStrings(value: unknown, change: (place: string, text: string) => unknown, place = ''): unknown {
  if (typeof value === 'string') return change(place, value);
  if (Array.isArray(value)) return value.map((item, index) => mapStrings(item, change, `${place}[${index}]`));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, mapStrings(item, change, place ? `${place}.${key}` : key)]));
}

/** What a reference at this place must be, or null when none may stand there. */
function referenceAt(tool: string, place: string): 'revision' | 'dispatch' | null {
  if (place === 'expectedRevision') return REVISION_STEPS.includes(tool) ? 'revision' : null;
  if (place === 'dispatchId') return DISPATCH_STEPS.includes(tool) ? 'dispatch' : null;
  if (tool === 'arc_pair_open') return /^members\[\d+\]\.dispatchId$/.test(place) ? 'dispatch' : null;
  return tool === 'arc_result' && place === 'result.data.agentId' ? 'dispatch' : null;
}

function misplacedReference({tool, input}: BatchStep, earlier: readonly BatchStep[]) {
  let problem: {place: string; expected: string} | null = null;
  mapStrings(input, (place, value) => {
    if (problem || !isReference(value)) return value;
    const kind = referenceAt(tool, place), prepared = preparedStep(value);
    if (kind === 'revision') {
      if (value !== REVISION_REFERENCE || !earlier.some(step => RECORD_STEPS.includes(step.tool))) {
        problem = {place, expected: '$revision after an earlier record step'};
      }
    } else if (kind === 'dispatch') {
      if (prepared === null || earlier[prepared]?.tool !== 'arc_prepare_dispatch') {
        problem = {place, expected: '$dispatchId:<n> of an earlier arc_prepare_dispatch step'};
      }
    } else problem = {place, expected: 'a value without $revision or $dispatchId'};
    return value;
  });
  return problem as {place: string; expected: string} | null;
}

const operationOf = (step: BatchStep | undefined) => step?.tool === 'arc_prepare' ? step.input.operation : undefined;

function parseBatch(steps: unknown) {
  const invalid = (field: string, expected: string) => ({invalidFields: [{field, problem: 'invalid_value', expected}]});
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > BATCH_MAX_STEPS) return invalid('steps', '1-10 steps');
  const batch: BatchStep[] = [];
  const requestIds = new Set<string>();
  for (const [index, item] of steps.entries()) {
    const field = `steps[${index}]`;
    if (!isRecord(item)) return invalid(field, 'object');
    if (Object.keys(item).some(key => !['tool', 'input', 'slug', 'view'].includes(key))) {
      return invalid(field, 'tool, input and optional slug and view');
    }
    const {tool: name, input, slug, view} = item;
    const tool = typeof name === 'string' && BATCH_TOOLS.includes(name) ? toolsByName.get(name) : undefined;
    if (!tool) return invalid(field + '.tool', 'one of ' + BATCH_TOOLS.join(', '));
    if (!isRecord(input)) return invalid(field + '.input', 'object');
    if (tool.slug ? typeof slug !== 'string' : Object.hasOwn(item, 'slug')) {
      return invalid(field + '.slug', tool.slug ? 'string' : 'only for arc_handoff_record_write');
    }
    if (Object.hasOwn(item, 'view') && !(tool.view && tool.view.includes(view as StatusView))) {
      return invalid(field + '.view', 'summary or full, only for ' + REVISION_STEPS.join(', '));
    }
    const step: BatchStep = {
      tool: tool.name, input,
      ...(typeof slug === 'string' ? {slug} : {}), ...(view === undefined ? {} : {view: view as StatusView}),
    };
    const misplaced = misplacedReference(step, batch);
    if (misplaced) return invalid(`${field}.input.${misplaced.place}`, misplaced.expected);
    if (typeof input.requestId === 'string') {
      if (requestIds.has(input.requestId)) return invalid(field + '.input.requestId', 'unique request ID');
      requestIds.add(input.requestId);
    }
    if (step.tool === 'arc_observe') {
      if (input.event !== 'started' && input.event !== 'completed') return invalid(field + '.input.event', 'started or completed');
      if (Object.hasOwn(input, 'waitMs')) return invalid(field + '.input.waitMs', 'no waitMs');
    }
    if (step.tool === 'arc_pair_open' && batch.some(({tool}) => tool === 'arc_pair_open')) {
      return invalid(field + '.tool', 'one arc_pair_open');
    }
    const operation = operationOf(step), operationField = field + '.input.operation';
    const afterAccept = operationOf(batch[0]) === 'accept';
    if (typeof operation === 'string' && EXTERNAL_OPERATIONS.includes(operation)) {
      return invalid(operationField, 'no push, merge, deploy or publish');
    }
    if (operation === 'accept' && index > 0) return invalid(operationField, 'accept only as the first step');
    if (afterAccept && operation !== 'commit') return invalid(field, 'only a commit prepare after accept');
    if (operation === 'commit' && (index !== steps.length - 1 || index > 0 && !(index === 1 && afterAccept))) {
      return invalid(operationField, 'commit as the last step, alone or right after accept');
    }
    batch.push(step);
  }
  return {steps: batch};
}

const filled = (value: unknown) => Array.isArray(value) ? value.length > 0 : isRecord(value) && Object.keys(value).length > 0;

/** Whether the preparation returned something that belongs into the brief of this role. */
function needsBriefInput(result: Record<string, unknown>) {
  const {toolAccess, toolAccessDefault: preset, toolAccessSuggestion, uiSkills} = result;
  return isRecord(toolAccess) && filled(toolAccess.conditions) || filled(toolAccessSuggestion) ||
    isRecord(uiSkills) && (uiSkills.delivery !== 'none' && filled(uiSkills) || filled(uiSkills.warnings)) ||
    isRecord(preset) && preset.applied === false && preset.reason !== 'explicit_request';
}

const startsPrepared = ({tool, input}: BatchStep, index: number) => {
  const reference = `$dispatchId:${index}`;
  if (tool === 'arc_run_dispatch') return input.dispatchId === reference;
  return tool === 'arc_pair_open' && Array.isArray(input.members) &&
    input.members.some(member => isRecord(member) && member.dispatchId === reference);
};
```

`createToolHandler`의 인자에 `now = Date.now`를 더하고, `execute` 앞에 아래를 둔다.

```ts
  async function executeBatch(params: ToolParams) {
    const startedAt = now(), limitMs = batchTimeLimitMs(params.platform);
    const parsed = parseBatch(params.steps);
    if ('invalidFields' in parsed) {
      return cliResult(2, {
        workflowId: params.workflow ?? null, decision: 'deny', reasonCode: 'invalid_request',
        message: 'Invalid batch steps.', invalidFields: parsed.invalidFields,
      });
    }
    const {steps} = parsed;
    const done: Record<string, unknown>[] = [];
    const finish = (exitCode: number, stopped: {index: number; reason: string; uncertain: boolean} | null) => cliResult(exitCode, {
      decision: exitCode === 0 ? 'allow' : exitCode === 2 ? 'deny' : 'hold',
      steps: done, stopped, notRun: steps.map((_step, index) => index).slice(done.length),
    });
    let revision: unknown;
    const dispatchIds = new Map<number, unknown>();
    for (const [index, {tool, input, ...options}] of steps.entries()) {
      if (index > 0 && now() - startedAt > limitMs) return finish(3, {index, reason: 'time_limit', uncertain: false});
      const resolved = mapStrings(input, (_place, value) => {
        if (!isReference(value)) return value;
        return value === REVISION_REFERENCE ? revision : dispatchIds.get(preparedStep(value)!);
      }) as Record<string, unknown>;
      const response = await execute(tool, {
        platform: params.platform, cwd: params.cwd, workflow: params.workflow, input: resolved, ...options,
      });
      const payload = JSON.parse(response.content[0].text) as Record<string, unknown>;
      done.push({index, tool, ...payload});
      if (response.isError) return finish(1, {index, reason: 'server_error', uncertain: true});
      const exitCode = payload.exitCode as number, result = payload.result as Record<string, unknown>;
      if (exitCode !== 0 || result.decision !== 'allow') {
        return finish(exitCode || 3, {index, reason: 'step_not_allowed', uncertain: exitCode === 1});
      }
      if (RECORD_STEPS.includes(tool)) revision = result.revision;
      if (tool === 'arc_prepare_dispatch') {
        dispatchIds.set(index, result.dispatchId);
        if (needsBriefInput(result) && steps.slice(index + 1).some(step => startsPrepared(step, index))) {
          return finish(3, {index: index + 1, reason: 'brief_input_required', uncertain: false});
        }
      }
    }
    return finish(0, null);
  }
```

`execute`에서 `STATUS_BATCH_TOOL` 분기 다음 줄에 `if (toolName === BATCH_TOOL.name) return executeBatch(params);`를 둔다. 반환형 추론이 순환하면 `execute`와 `executeBatch`에 `Promise<ReturnType<typeof toolResponse>>`를 적는다. `server.mts`는 `BATCH_TOOL, batchGuideSchema, batchInputSchema`를 import하고 `STATUS_BATCH_TOOL` 다음에 등록한다.

```ts
    {...BATCH_TOOL, schema: batchInputSchema(), guide: batchGuideSchema(), handle: handleTool},
```

- [x] **Step 4: GEN과 통과 확인.** GEN의 1, 3, 4를 실행하고 필수 검사를 돌린다. 기대: 모두 통과.
- [x] **Step 5: 수락과 commit(Orchestrator).** `feat(mcp): 정해진 ARC 호출을 묶는 arc_batch 추가`

**완료 기준**
- P3-T1-C1(S4): 여덟 가지 거부마다 테스트가 있고, 거부하면 실행한 단계가 0이다.
- P3-T1-C2(S4): 순서, 이어받기, 다섯 멈춤, 출력, 다시 보내기가 spec 5.2의 표와 같다.
- P3-T1-C3: 기존 도구의 schema와 응답이 같다.

**필수 검사**

| ID | 명령 |
|---|---|
| T1-K1 | NODE-TEST `tests/node/mcp-tools.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-auth.test.mjs` |
| T1-K2 | NODE-TEST `tests/node/platform-registry.test.mjs tests/node/manifest.test.mjs tests/node/installed-layout-golden.test.mjs` |
| T1-K3 | BUILD-CHECK |
| T1-K4 | MANIFEST-CHECK |

**고정된 것:** 도구 수(위 두 줄), 도구 설명과 guide(`mcp-tools.test.mjs:1338-1384`, 기존 값 유지), `platform-registry.test.mjs:26`, MANIFEST. `arc_status_batch`로 전체 검색해 도구 이름을 나열하는 다른 테스트가 없음을 확인했다. 문서의 도구 표는 T9가 고친다.

**멈출 조건:** `arc_init`의 결과에 정수 `revision`이나 `decision: "allow"`가 없으면 멈추고 실제 결과를 알린다(spec 5.2의 전제가 다르다).

**실행 결과:** 2026-12-31, 짝 `pair-ba4060b16224`이 수정 없이 첫 검증에서 통과했다. K1 121개 통과(Windows 전용 1개 건너뜀), K2 127개 통과, K3과 K4 종료 코드 0.

---

## P3-T2: `attach`와 `pair-open`의 ID 확인(Q1)

**목표와 범위:** 잘못된 agent ID와 빠진 dispatch ID를 저장 전에 거부한다(spec 5.6 Q1, S9).

**Files**
- Modify: `src/runtime/role-bridge.mts:197`(`placeholderAgentId`를 export)
- Modify: `src/runtime/pair-service.mts`(`pairInputProblems`, `controlPair`)
- Test: `tests/node/pair-service.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`
- Fixture: `tests/node/fixtures/runtime-exports.json`(`role-bridge.mjs`에 `placeholderAgentId`), `tests/node/runtime-versions.test.mjs:11`
- Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B2
- After: P3-T1
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, build 결과
- Serial reason: 공유 생성물, `pair-service.mts`

**Interfaces:** `placeholderAgentId(value: string): boolean`. `pairInputProblems`의 형태는 그대로다.

- [x] **Step 1: 실패하는 테스트.** `pair-service.test.mjs`에 더한다.

```js
test('attach and pair-open take only a real agent ID and a dispatch ID',async t=>{
 const attach=fields=>pairInputProblems('pair-control',{pairId:PAIR_ID,requestId:'c1',action:'attach',role:'arc_tester',...fields}).map(({field,problem})=>[field,problem]);
 const badAgents=['a 1','a\n1','\u0007a','x'.repeat(129),'pending','Unknown','n/a','<agent-id>','---'],badDispatches=['d 1','d/1','.d1','x'.repeat(129)];
 for(const agentId of ['a1','agent/01:a','가'.repeat(128)])assert.deepEqual(attach({agentId}),[],agentId);
 for(const agentId of badAgents)assert.deepEqual(attach({agentId}),[['agentId','invalid_value']],JSON.stringify(agentId));
 assert.deepEqual(attach({dispatchId:'3f0c1a2b-0000-4000-8000-000000000000'}),[]);
 for(const dispatchId of badDispatches)assert.deepEqual(attach({dispatchId}),[['dispatchId','invalid_value']],dispatchId);
 const {input}=await openFixture(t,{judge:'claude'});
 const opened=change=>pairInputProblems('pair-open',{...input,members:[{...input.members[0],...change},input.members[1]]}).map(({field})=>field);
 assert.deepEqual(opened({agentId:'a1'}),[]);
 for(const agentId of badAgents)assert.deepEqual(opened({agentId}),['members[0].agentId'],JSON.stringify(agentId));
 for(const dispatchId of badDispatches)assert.deepEqual(opened({dispatchId}),['members[0].dispatchId'],dispatchId);
});

test('an attach of a native member without a dispatch names the missing dispatch ID',async t=>{
 const {listControls}=await import('../../lib/runtime/pair-store.mjs');
 const members=dispatchId=>[member('arc_implementer'),member('arc_tester',{route:'native',start:'on-demand',dispatchId})];
 const attach=(f,over={})=>controlPair({context:statusContext(f.userHome),input:{pairId:PAIR_ID,requestId:'c1',action:'attach',role:'arc_tester',agentId:'a2',...over}},f.deps);
 const f=await nativePair(t,{members:members(null)}),refused=await attach(f);
 assert.deepEqual([refused.decision,code(refused),refused.invalidFields],['deny','invalid_request',
  [{field:'dispatchId',problem:'missing',expected:'dispatch ID from prepare-dispatch'}]]);
 assert.deepEqual(await listControls(f.userHome,PAIR_ID),[]);
 // The relay of this fixture answers nothing, so an accepted request ends as relay_busy.
 assert.equal(code(await attach(f,{dispatchId:'d-1'})),'relay_busy');
 assert.equal(code(await attach(await nativePair(t,{members:members('d-1')}))),'relay_busy');
 assert.equal(code(await attach(await nativePair(t,{members:members(null),routingRevision:null}))),'relay_busy');
});
```

- [x] **Step 2: 실패 확인.** NODE-TEST `tests/node/pair-service.test.mjs`. 기대: 두 테스트가 실패한다.
- [x] **Step 3: 구현.** `role-bridge.mts`의 `const placeholderAgentId`를 `export const`로 바꾸고 `pair-service.mts`가 import한다.

```ts
const agentIdText=(value:unknown)=>typeof value==='string'&&/^[^\s\p{Cc}]{1,128}$/u.test(value)&&!placeholderAgentId(value);
const dispatchIdText=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(value);
const AGENT_ID_FORM='the agent ID that the spawn returned: 1 to 128 characters without spaces or control characters, not a placeholder';
const DISPATCH_ID_FORM='dispatch ID from prepare-dispatch';
```

`pair-control`의 attach 두 줄:

```ts
   check('agentId',optional(input,'agentId',agentIdText),AGENT_ID_FORM);
   check('dispatchId',optional(input,'dispatchId',dispatchIdText),DISPATCH_ID_FORM);
```

`pair-open`의 `check('members', ...)` 바로 뒤(빈 값과 문자열이 아닌 값은 지금처럼 `members`로 알린다):

```ts
  if(Array.isArray(members))for(const [index,value] of members.entries()){
   if(!object(value))continue;
   if(text(value.agentId))check(`members[${index}].agentId`,agentIdText(value.agentId),AGENT_ID_FORM);
   if(text(value.dispatchId))check(`members[${index}].dispatchId`,dispatchIdText(value.dispatchId),DISPATCH_ID_FORM);
  }
```

`controlPair`에서 Standalone 거부 줄 바로 뒤:

```ts
 if(action==='attach'&&fields.dispatchId===undefined&&pair.routingRevision!==null&&
  pair.members.some(member=>member.role===fields.role&&member.route==='native'&&member.dispatchId===null))
  return invalid([{field:'dispatchId',problem:'missing',expected:DISPATCH_ID_FORM}]);
```

- [x] **Step 4: 새 규칙에 걸리는 기존 테스트를 고친다.**
  - `pair-service.test.mjs:1278`(`attach answers the wake of a resumed member ...`): Reviewer 구성원의 `dispatchId:null`을 `'review-1'`로 바꾼다. 실제 Mixed 짝의 `resume` 구성원은 항상 dispatch가 있다.
  - `cooperative-cli-examples.test.mjs`: 문서 예시의 `<dispatch ID of ...>` 같은 자리 표시는 이제 거부된다. 문서는 그대로 두고, `pairInputProblems`에 넣기 전에만 값을 채운다. 세 테스트에서 짝 예시를 읽는 `JSON.parse(json)`을 아래 함수로 바꾼다.

```js
// The documents show where an ID goes. The runtime takes only real IDs.
const exampleInput = json => JSON.parse(json.replaceAll(/"(dispatchId|agentId)": "<[^"]*>"/g, '"$1": "example-id"'));
```

- [x] **Step 5: GEN, 통과 확인.**
- [x] **Step 6: 수락과 commit.** `fix(pair): attach와 pair-open에서 잘못된 ID 거부`

**완료 기준**
- P3-T2-C1(S9): 공백, 줄바꿈, 129자, 자리 표시 값, 빠진 `dispatchId`를 정한 필드 이름으로 거부한다.
- P3-T2-C2(S9): Standalone과 이미 저장된 짝은 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T2-K1 | NODE-TEST `tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-gates.test.mjs` |
| T2-K2 | NODE-TEST `tests/node/cooperative-cli-examples.test.mjs` |
| T2-K3 | RT-PINS |
| T2-K4 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** `runtime-exports.json`, `baselineHash`, 문서 예시 테스트. `action:'attach'`를 쓰는 테스트를 모두 찾았다. `pair-relay.test.mjs`의 것은 대부분 `writeControl`을 바로 부르므로 새 확인을 거치지 않는다.

**멈출 조건:** Step 4 밖의 기존 테스트가 새 규칙으로 실패하면, 그 입력이 실제로 쓰이는 형식인지 알린다. 규칙을 느슨하게 고치지 않는다.

**실행 결과:** 2027-01-01, 짝 `pair-2af9db20a73f`이 수정 없이 첫 검증에서 통과했다. K1 429개, K2 6개, K3 191개 통과, K4 종료 코드 0. 두 번째 새 테스트의 Standalone 사례는 계획의 준비 자료로 짝 기록을 만들 수 없어(`record_corrupt`) 구성원을 모두 native로 바꿨다.

---

## P3-T3: 기다리던 역할을 끝난 것으로 보지 않기(O-A)

**목표와 범위:** 차례 직전에 `pair_wait`를 부른 native 역할의 접촉을 인정한다(spec 5.6 O-A, S8).

**Files**
- Modify: `src/runtime/pair-relay.mts`(`waitTurn`, 새 함수 `lastMessageAt`)
- Test: `tests/node/pair-relay.test.mjs`
- Fixture: `tests/node/runtime-versions.test.mjs:11`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B3
- After: P3-T2
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, build 결과
- Serial reason: 공유 생성물

**Interfaces:** `lastMessageAt(userHome: string, pair: PairRecord, role: string): Promise<number|null>`(module 안에서만 쓴다. T6도 쓴다)

- [x] **Step 1: 실패하는 테스트.**

```js
test('a contact shortly before the turn counts unless the role spoke or was attached again after it',async t=>{
 const cases=[
  ['one minute before the turn',{seen:-60000},'turn_overdue'],
  ['six minutes before the turn',{seen:-360000},'native_absent'],
  ['after its last message',{seen:-30000,sent:-60000},'turn_overdue'],
  ['before its last message',{seen:-90000,sent:-60000},'native_absent'],
  ['before a counted attach',{seen:-30000,absences:1},'execution_failed'],
 ];
 const start=Date.parse(AT),iso=ms=>new Date(start+ms).toISOString();
 for(const [label,{seen,sent,absences=0},expected] of cases){
  const members=[member(I,{route:'native',agentId:'a1',attached:iso(absences?0:-600000),absences}),member(T,{start:'on-demand',dispatchId:null})];
  const f=await relay(t,{replies:[done(1)],over:{readLease:async()=>({route:'native',state:'running',nativeAgentId:'a1',updatedAt:AT,reasons:[]})}},
   {members,turn:{...pairRecord().turn,seq:3,next:'fix',deadlineAt:iso(301000)}});
  if(sent!==undefined)await appendMessage(f.home,{version:1,pairId:PAIR_ID,from:I,to:T,...done(1),bodySha256:SHA('b'),source:'pair-tool',createdAt:iso(sent)});
  await markSeen(f.home,PAIR_ID,I,{seq:3,at:start+seen,waitingSince:null});
  const pair=await f.run(1);
  assert.equal(pair.pauseReason??pair.endReason,expected,label);
 }
});
```

- [x] **Step 2: 실패 확인.** 기대: `one minute before the turn`에서 `native_absent`가 나와 실패한다.
- [x] **Step 3: 구현.** `runPairRelay` 앞에 둔다.

```ts
/** When this role last sent a message of this pair, or null. */
async function lastMessageAt(userHome:string,pair:PairRecord,role:string):Promise<number|null> {
 for(let seq=pair.turn?.seq??0;seq>0;seq--){
  const message=await readMessage(userHome,pair.pairId,seq);
  if(message?.from===role)return Date.parse(message.createdAt);
 }
 return null;
}
```

`waitTurn`에서 부재 조건을 바꾼다. `contactStart`와 5분 기다림은 그대로다.

```ts
  // A role that already waited when its turn opened has no later contact.
  const accepted=Math.max(start-PAIR_NATIVE_ABSENT_MS,await lastMessageAt(userHome,pair,selected.role)??-Infinity,
   selected.absences>=1?contactStart:-Infinity);
  if(completed || selected.endedAt || (ports.now()-contactStart>=PAIR_NATIVE_ABSENT_MS && (!seen || seen.at<accepted))){
```

- [x] **Step 4: GEN, 통과 확인.** 기존 `a silent native member pauses and a second wake ends the pair`도 통과해야 한다.
- [x] **Step 5: 수락과 commit.** `fix(pair): 차례 직전에 기다리던 역할을 없는 역할로 보던 문제 수정`

**완료 기준**
- P3-T3-C1(S8): 차례 1분 전의 접촉은 인정하고, 6분 전과 마지막 메시지 전의 접촉은 인정하지 않는다.
- P3-T3-C2: 부재를 판단하기까지의 5분과 두 번째 부재의 끝남이 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T3-K1 | NODE-TEST `tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-gates.test.mjs` |
| T3-K2 | RT-PINS |
| T3-K3 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** `baselineHash`, MANIFEST. export는 바뀌지 않는다.

**멈출 조건:** 기존 부재 테스트가 실패하면, 새 하한 때문인지 확인하고 알린다. 기존 기대값을 임의로 바꾸지 않는다.

**실행 결과:** 2027-01-01, 짝 `pair-fb03d078047f`이 수정 없이 첫 검증에서 통과했다. K1 430개, K2 191개 통과, K3 종료 코드 0.

---

## P3-T4: native `on-demand` 구성원의 준비

**목표와 범위:** `prepare`가 있는 native 구성원의 dispatch를 relay가 준비하고 `start_member`에 `dispatchId`를 싣는다. 시작 전에 짝을 취소하면 그 dispatch도 취소한다(spec 5.4, S5).

**Files**
- Modify: `src/runtime/pair-service.mts`(새 `nativePrepareProblems`, `openPair`), `src/runtime/pair-relay.mts`(`requestAttach`, `prepTarget`, `cancel` 처리)
- Test: `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`
- Fixture: `tests/node/runtime-versions.test.mjs:11`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B4
- After: P3-T3
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, build 결과
- Serial reason: 공유 생성물, `pair-relay.mts`

**Interfaces:** `nativePrepareProblems(input: Dict): Problem[]`. `attention: {code:'start_member', role, dispatchId}`는 `prepare`가 있을 때만 나온다.

- [x] **Step 1: 실패하는 테스트.** `pair-relay.test.mjs`:

```js
test('a native on-demand member is prepared once and starts on observe alone',async t=>{
 const native=member(T,{start:'on-demand',route:'native',platform:'claude',dispatchId:null,tokenHash:SHA('e'),prepare:{mode:'task',allowedPaths:[],uiSurfaces:['none']}});
 const f=await relay(t,{replies:[done(1)]},{members:[member(I),native]}),prepared=[],{sleep}=f.ports;let sleeps=0;
 f.ports.prepareDispatch=async assignment=>{
  prepared.push([assignment.role,assignment.taskId,assignment.requestId]);
  f.leases.set('test-1',{dispatchId:'test-1',route:'native',state:'reserved',nativeAgentId:null,segment:0,timeoutMinutes:60,reasons:[],updatedAt:AT});
  return {decision:'allow',dispatchId:'test-1',route:'native'};
 };
 f.ports.sleep=async ms=>{
  await sleep(ms);sleeps++;
  if(sleeps===1)throw Error('crash');
  // The Orchestrator spawned the role and recorded observe started. It sent no attach.
  if(sleeps===3)Object.assign(f.leases.get('test-1'),{state:'running',nativeAgentId:'agent-t'});
 };
 await assert.rejects(f.run(1),/crash/);
 const waiting=await readPairRecord(f.home,PAIR_ID);
 assert.deepEqual([waiting.attention,waiting.members[1].dispatchId],[{code:'start_member',role:T,dispatchId:'test-1'},'test-1']);
 await assert.rejects(f.run(2,{beforeStep:async name=>{
  if(name==='wait'&&(await readPairRecord(f.home,PAIR_ID)).turn.actor===T)throw Error('tester turn');
 }}),/tester turn/);
 const {members,attention,turn}=await readPairRecord(f.home,PAIR_ID);
 assert.deepEqual([members[1].agentId,members[1].absences,attention,turn.seq],['agent-t',0,null,2]);
 assert.deepEqual(prepared,[[T,'T1',`${PAIR_ID}-${T}`]]);
});

test('a cancel releases a prepared native member that never started',async t=>{
 for(const [state,expected] of [['reserved',1],['running',0]]){
  const native=member(T,{start:'on-demand',route:'native',platform:'claude',dispatchId:'test-1',tokenHash:SHA('e'),prepare:{mode:'task',allowedPaths:[],uiSurfaces:['none']}});
  const f=await relay(t,{replies:[done(1)]},{members:[member(I),native]});
  f.leases.set('test-1',{dispatchId:'test-1',route:'native',state,nativeAgentId:state==='running'?'agent-t':null,segment:0,timeoutMinutes:60,reasons:[],updatedAt:AT});
  await writeControl(f.home,PAIR_ID,{requestId:'stop',action:'cancel'});
  const pair=await f.run(1);
  assert.deepEqual([pair.state,pair.endReason],['cancelled','orchestrator']);
  assert.equal(f.calls.filter(([name,id])=>name==='cancel'&&id==='test-1').length,expected,state);
 }
});

test('a held native preparation pauses the pair as it does for a bridge',async t=>{
 for(const [reason,pauseReason] of [['capacity_exhausted','capacity_exhausted'],['revision_changed','environment_blocked']]){
  const members=[member(I),member(T,{start:'on-demand',route:'native',dispatchId:null,prepare:{mode:'task',uiSurfaces:['none']}})];
  const f=await relay(t,{replies:[done(1)],over:{prepareDispatch:async()=>({decision:'hold',reasons:[{code:reason}]})}},{members});
  const pair=await f.run(1);
  assert.deepEqual([pair.state,pair.pauseReason,pair.attention.code],['paused',pauseReason,reason]);
 }
});
```

`pair-service.test.mjs`:

```js
test('pair-open accepts the preparation of a native member only without UI work and tool access',async t=>{
 const prepare={mode:'task',allowedPaths:[],uiSurfaces:['none']};
 const open=async(change,options={})=>{
  const fixture=await openFixture(t,{judge:'claude',...options}),{input,deps,f}=fixture;
  Object.assign(input.members[1],change);
  const result=await openPair(fixture,deps);
  return {result,pairs:(await listPairs(f.userHome)).pairs};
 };
 for(const toolAccess of [undefined,null]){
  const value={...prepare,...(toolAccess===undefined?{}:{toolAccess})},{result,pairs}=await open({prepare:value});
  assert.equal(result.decision,'allow',JSON.stringify(result));
  assert.deepEqual([pairs[0].members[1].prepare,typeof result.tokens.arc_tester],[value,'string']);
 }
 for(const [change,field] of [
  [{prepare:{...prepare,uiSurfaces:['web']}},'members[1].prepare.uiSurfaces'],
  [{prepare:{mode:'task',allowedPaths:[]}},'members[1].prepare.uiSurfaces'],
  [{prepare:{...prepare,toolAccess:{network:'loopback'}}},'members[1].prepare.toolAccess'],
  [{prepare,start:'now',dispatchId:'d-1'},'members'],
  [{prepare,dispatchId:'d-1'},'members'],
 ]){
  const {result,pairs}=await open(change);
  assert.deepEqual([code(result),result.invalidFields?.[0].field,pairs],['invalid_request',field,[]],field);
 }
 const final=await open({prepare:{...prepare,taskId:'other'}},{scenario:'final-test-fix'});
 assert.deepEqual([code(final.result),final.result.invalidFields[0].field],['invalid_request','members']);
 const standalone=await open({prepare},{standalone:true});
 assert.deepEqual([code(standalone.result),standalone.result.invalidFields[0].field],['invalid_request','members']);
});

test('a native Scouter is prepared without uiSurfaces',async t=>{
 for(const [prepare,expected] of [[{},'allow'],[{uiSurfaces:['none']},'deny']]){
  const fixture=await openFixture(t,{scenario:'draft-questions',judge:'claude'});
  fixture.input.members[1].prepare=prepare;
  assert.equal((await openPair(fixture,fixture.deps)).decision,expected);
 }
});
```

- [x] **Step 2: 실패 확인.** 기대: relay 테스트는 `attention`에 `dispatchId`가 없어 실패하고, service 테스트는 거부가 없어 실패한다.
- [x] **Step 3: 구현.** `pair-service.mts`의 `preparedAs` 뒤에 더한다.

```ts
/** The relay prepares a native member too, but only the Orchestrator can add UI materials to its brief or start a service for it. */
function nativePrepareProblems(input:Dict):Problem[]{
 const problems:Problem[]=[];
 for(const [index,value] of (input.members as Dict[]).entries()){
  if(value.route!=='native'||value.prepare===undefined)continue;
  const {uiSurfaces,toolAccess}=value.prepare,asksSurfaces=['arc_implementer','arc_tester'].includes(value.role);
  if(value.start!=='on-demand'||value.dispatchId!==undefined||!preparedAs(input,value))problems.push(problem('members','on-demand native preparation'));
  if(asksSurfaces?!isDeepStrictEqual(uiSurfaces,['none']):uiSurfaces!==undefined)
   problems.push(problem(`members[${index}].prepare.uiSurfaces`,asksSurfaces?'["none"]':'no uiSurfaces for this role'));
  if(toolAccess!==undefined&&toolAccess!==null)problems.push(problem(`members[${index}].prepare.toolAccess`,'absent or null'));
 }
 return problems;
}
```

`openPair`에서 Standalone의 `dispatchId or prepare` 거부 바로 뒤에 둔다.

```ts
 const unprepared=nativePrepareProblems(input);
 if(unprepared.length)return invalid(unprepared);
```

`pair-relay.mts`:

```ts
 const requestAttach=async(code:'start_member'|'wake_member',role:string,dispatchId?:string)=>{
  const {attention}=pair;
  if(attention?.code!==code || attention.role!==role || attention.dispatchId!==dispatchId)
   await save({attention:{code,role,...(dispatchId?{dispatchId}:{})}});
 };
 const prepareMember=async(selected:PairMember)=>{
  await assertOwner();
  const result=await ports.prepareDispatch({...selected.prepare,role:selected.role,taskId:memberTaskId(pair,selected),
   requestId:selected.prepare!.requestId??`${pairId}-${selected.role}`});
  if(result.decision!=='allow' || !text(result.dispatchId))dispatchHeld(result,selected.role);
  if(result.route!==undefined && result.route!==selected.route)pause('environment_blocked',{code:'revision_changed',role:selected.role});
  await changeMember(selected.role,{dispatchId:result.dispatchId});
  return member(selected.role);
 };
```

`prepTarget`의 native 분기부터 끝까지를 바꾼다.

```ts
  if(selected.route==='native'){
   const lease=await leaseOf(selected);
   if(text(lease?.nativeAgentId)){
    await changeMember(selected.role,{agentId:lease.nativeAgentId});
    return true;
   }
   if(selected.prepare && !selected.dispatchId)selected=await prepareMember(selected);
   await requestAttach('start_member',selected.role,selected.prepare?selected.dispatchId??undefined:undefined);
   return false;
  }
  if(!selected.prepare)end('failed','record_corrupt');
  await prepareMember(selected);
  return true;
```

`cancel`을 처리하는 반복문의 앞부분을 바꾼다. 그 아래의 취소와 `relay_busy` 처리는 그대로다.

```ts
    // Orchestrator closes a started native role with observe events.
    if(!selected.dispatchId || selected.route==='native' && !selected.prepare)continue;
    const lease=await leaseOf(selected);
    if(lease && (selected.route==='native'?lease.state==='reserved':NON_TERMINAL_STATES.includes(lease.state))){
```

`prepareMember`는 `dispatchHeld` 선언 뒤에 두거나, 지금의 `prepTarget`처럼 호출될 때만 그 함수를 참조하게 둔다. `localPorts.prepareDispatch`는 같은 `requestId`의 예약을 다시 찾으므로 바꾸지 않는다.

- [x] **Step 4: GEN, 통과 확인.** 기존 `an on-demand native Tester is prepared with its agent ID after attach`의 `attention`은 `prepare`가 없으므로 그대로다.
- [x] **Step 5: 수락과 commit.** `feat(pair): native on-demand 구성원의 dispatch를 relay가 준비`

**완료 기준**
- P3-T4-C1(S5): relay가 다시 시작해도 준비는 한 번이고, `observe` `started`만으로 차례가 시작된다.
- P3-T4-C2(S5): UI 작업이나 도구 접근이 있는 `prepare`는 정한 필드 이름으로 거부한다.
- P3-T4-C4(S5): 짝을 취소하면 시작 전의 native dispatch만 취소하고, 시작한 역할의 dispatch는 건드리지 않는다.
- P3-T4-C3: `prepare`가 없는 구성원과 bridge의 준비가 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T4-K1 | NODE-TEST `tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-gates.test.mjs` |
| T4-K2 | RT-PINS |
| T4-K3 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** `attention` 형태(`pair-relay.test.mjs:584`), `baselineHash`, MANIFEST.

**멈출 조건:** native Scouter의 준비가 `uiSurfaces` 없이도 거부되면 멈춘다. spec 5.4-1의 해석(Implementer와 Tester만 `uiSurfaces`를 받는다)이 틀렸다는 뜻이다.

**실행 결과:** 2027-01-01, 짝 `pair-361e8f79b762`이 수정 없이 첫 검증에서 통과했다. K1 435개, K2 191개 통과, K3 종료 코드 0. 준비가 보류되는 새 테스트에는 relay가 기다리기 시작하면 바로 실패하는 안전장치를 더했다. 이 기능이 없는 코드에서는 끝나지 않기 때문이다.

---

## P3-T5: bridge brief에 붙이는 글

**목표와 범위:** ARC가 bridge 구성원의 첫 brief에 짝 문서와 TDD 글을 붙인다(spec 5.4, S6).

**Files**
- Create: `src/runtime/pair-reference.mts`, `tests/node/pair-reference.test.mjs`
- Modify: `src/runtime/pair-relay.mts`(`RelayPorts`, `composeTurnBrief`, `localPorts`, `hand`), `src/runtime/pair-service.mts`(`openPair`)
- Modify(module 목록): `src/runtime/bootstrap.mts:15`, `src/mcp/tools.mts:283`, `lib/installer/runtime-assets.mjs:30`
- Test: `tests/node/pair-fixtures.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-service.test.mjs`
- Fixture: `tests/node/runtime-versions.test.mjs:11,25`, `tests/node/runtime-assets.test.mjs:12`, `tests/node/manifest.test.mjs:222`, `tests/node/runtime-ts-contract.test.mjs:10,12`, `tests/node/fixtures/runtime-exports.json`, `tests/node/fixtures/installed-layout-golden.json`
- Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B5
- After: P3-T4
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, golden, build 결과
- Serial reason: 공유 생성물, 짝 runtime

**Interfaces**
- `referenceSection(text: string, anchor: string, without?: string): string|null`
- `loadPairReferences({hostHome, role}: {hostHome: string; role: string}): Promise<string|null>`(읽을 수 없으면 `null`)
- `RelayPorts.references(role: string): Promise<string|null>`
- `composeTurnBrief({..., references?: string})`

- [x] **Step 1: 실패하는 테스트.** `pair-fixtures.mjs`에 fixture 문서를 두고, `openFixture`가 `f`를 만든 뒤 `await writePairReferences(f.claudeHome);`를 부른다.

```js
export const PAIR_REFERENCE_TEXT=['# Pair collaboration','','INTRO','','<a id="pair-roles"></a>','## Pair roles','','ROLE RULES','',
 '<a id="pair-support"></a>','## Support','','NOT ATTACHED','','<a id="pair-messages"></a>','## Pair messages','','MESSAGE RULES','',
 '```text','## not a heading','```','','### Review messages','','REVIEW RULES','','<a id="pair-messages-token"></a>','### With a token','','TOKEN STEPS','',
 '### Without a token','','BLOCK RULES','','<a id="pair-next"></a>','## Next','','NOT ATTACHED',''].join('\n');
/** The installed references that a pair with a bridge member reads. */
export async function writePairReferences(hostHome){
 const root=path.join(hostHome,'skills/arc/references');
 await fs.mkdir(path.join(root,'superpowers'),{recursive:true});
 await fs.writeFile(path.join(root,'pair-collaboration-common.md'),PAIR_REFERENCE_TEXT);
 await fs.writeFile(path.join(root,'superpowers/test-driven-development.md'),'# TDD\n\nTDD RULES\n');
 return root;
}
```

`tests/node/pair-reference.test.mjs`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadPairReferences, referenceSection} from '../../lib/runtime/pair-reference.mjs';
import {PAIR_REFERENCE_TEXT, pairHome, writePairReferences} from './pair-fixtures.mjs';

test('a section ends at the next heading of its level and ignores fenced text', () => {
  assert.equal(referenceSection(PAIR_REFERENCE_TEXT, 'pair-roles'), '## Pair roles\n\nROLE RULES');
  const messages = referenceSection(PAIR_REFERENCE_TEXT, 'pair-messages');
  for (const text of ['## not a heading', 'REVIEW RULES', 'TOKEN STEPS', 'BLOCK RULES']) assert.ok(messages.includes(text), text);
  assert.ok(!messages.includes('NOT ATTACHED') && !messages.includes('pair-next'));
  const short = referenceSection(PAIR_REFERENCE_TEXT, 'pair-messages', 'pair-messages-token');
  assert.ok(!short.includes('TOKEN STEPS') && !short.includes('With a token') && short.includes('REVIEW RULES') && short.includes('BLOCK RULES'));
  assert.equal(referenceSection(PAIR_REFERENCE_TEXT, 'missing'), null);
  assert.equal(referenceSection(PAIR_REFERENCE_TEXT, 'pair-messages', 'missing'), null);
});

test('only the Implementer gets the TDD text and every text names its file', async t => {
  const hostHome = await pairHome(t), root = await writePairReferences(hostHome);
  const [implementer, tester] = await Promise.all(['arc_implementer', 'arc_tester'].map(role => loadPairReferences({hostHome, role})));
  for (const text of [implementer, tester]) {
    assert.ok(text.startsWith(`# ${path.join(root, 'pair-collaboration-common.md')}\n`));
    assert.match(text, /Reading it here is the same as reading that file/);
    assert.ok(text.includes('ROLE RULES') && text.includes('MESSAGE RULES') && !text.includes('TOKEN STEPS'));
  }
  assert.ok(implementer.includes(`# ${path.join(root, 'superpowers/test-driven-development.md')}\n`) && implementer.includes('TDD RULES'));
  assert.ok(!tester.includes('TDD RULES'));
});

test('a missing, linked or incomplete reference gives no text', async t => {
  const role = 'arc_implementer', break_ = async change => {
    const hostHome = await pairHome(t), root = await writePairReferences(hostHome);
    await change(root);
    return loadPairReferences({hostHome, role});
  };
  const common = 'pair-collaboration-common.md', tdd = 'superpowers/test-driven-development.md';
  assert.equal(await break_(root => fs.rm(path.join(root, tdd))), null);
  assert.equal(await break_(root => fs.writeFile(path.join(root, common), PAIR_REFERENCE_TEXT.replace('<a id="pair-messages-token"></a>', ''))), null);
  if (process.platform !== 'win32') assert.equal(await break_(async root => {
    await fs.rename(path.join(root, common), path.join(root, 'other.md'));
    await fs.symlink(path.join(root, 'other.md'), path.join(root, common));
  }), null);
});
```

`pair-relay.test.mjs`: `fakePorts`의 `ports`에 `references:async role=>'REFERENCES '+role`을 더하고 아래를 더한다.

```js
test('the first brief of a bridge member carries the references and later turns do not',async t=>{
 const f=await relay(t,{replies:failThenPass()});
 assert.equal((await f.run(1)).state,'passed');
 assert.match(f.briefs[0],/^Tester assignment brief\n\nARC pair turn\.[^\n]*\nREFERENCES arc_tester\n/);
 assert.ok(f.resumed.length===2&&f.resumed.every(brief=>!brief.includes('REFERENCES')));
});

test('unreadable references stop the first delivery and a resume continues it',async t=>{
 let text=null;const f=await relay(t,{replies:[done(1),judged(2,'pass')],over:{references:async()=>text}}),paused=await f.run(1);
 assert.deepEqual([paused.pauseReason,paused.attention,paused.turn.segment],
  ['environment_blocked',{code:'environment_blocked',role:T,detail:'pair_reference_unavailable'},null]);
 assert.ok(!f.calls.some(([name])=>name==='run'));
 text='REFERENCES';await writeControl(f.home,PAIR_ID,{requestId:'restored',action:'resume'});
 assert.equal((await f.run(2)).state,'passed');
 assert.equal(f.calls.filter(([name])=>name==='run').length,1);
});
```

`pair-service.test.mjs`:

```js
test('pair-open attaches the references to the first bridge brief',async t=>{
 const fixture=await openFixture(t,{fixer:'codex'}),briefs=[];
 const result=await openPair(fixture,{...fixture.deps,run:async({brief})=>{briefs.push(brief);return {decision:'allow'};}});
 assert.equal(result.decision,'allow',JSON.stringify(result));
 assert.match(briefs[0],/^Implement T1\.\n\nARC pair turn\.[^\n]*\n# /);
 for(const text of ['ROLE RULES','MESSAGE RULES','BLOCK RULES','TDD RULES'])assert.ok(briefs[0].includes(text),text);
 for(const text of ['TOKEN STEPS','NOT ATTACHED'])assert.ok(!briefs[0].includes(text),text);
});

test('pair-open creates no pair when the references cannot be read or do not fit',async t=>{
 const attempt=async change=>{
  const fixture=await openFixture(t,{fixer:'codex'}),{f,input,deps}=fixture;
  await change({input,references:path.join(f.claudeHome,'skills/arc/references')});
  const result=await openPair(fixture,{...deps,run:async()=>assert.fail('no turn may start')});
  assert.deepEqual((await listPairs(f.userHome)).pairs,[]);
  return result;
 };
 const missing=await attempt(({references})=>fs.rm(path.join(references,'pair-collaboration-common.md')));
 assert.deepEqual([missing.decision,code(missing),missing.detail],['hold','pair_unavailable','pair_reference_unavailable']);
 for(const index of [0,1]){
  const large=await attempt(({input})=>{input.members[index].brief='x'.repeat(196608);});
  assert.deepEqual([code(large),large.invalidFields[0].field],['invalid_request',`members[${index}].brief`]);
 }
});
```

- [x] **Step 2: 실패 확인.** 기대: `pair-reference.mjs`가 없어 새 테스트가 실패하고, 나머지는 `REFERENCES`가 없어 실패한다.
- [x] **Step 3: 구현.** `src/runtime/pair-reference.mts`:

```ts
import {constants} from 'node:fs';
import path from 'node:path';
import {openNoFollow} from './host-native.mjs';

const PAIR_FILE='pair-collaboration-common.md';
const TDD_FILE='superpowers/test-driven-development.md';
const anchorLine=(id:string)=>`<a id="${id}"></a>`;

/** The heading level of each line, or 0. A line inside a code fence is no heading. */
function headingLevels(lines:string[]):number[] {
 let fence:string|null=null;
 return lines.map(line=>{
  const mark=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  if(mark && fence===null)fence=mark;
  else if(mark && fence!==null && mark[0]===fence[0] && mark.length>=fence.length)fence=null;
  return mark || fence!==null?0:/^(#{1,6}) /.exec(line)?.[1].length??0;
 });
}

/** From the heading after the anchor to the line before the next heading of the same or a higher level. */
function sectionRange(lines:string[],levels:number[],anchor:string):[number,number]|null {
 const mark=lines.indexOf(anchorLine(anchor));
 const start=mark<0?-1:lines.findIndex((line,index)=>index>mark && line.trim()!=='');
 if(start<0 || !levels[start])return null;
 const next=levels.findIndex((level,index)=>index>start && level>0 && level<=levels[start]);
 let end=next<0?lines.length:next;
 // The anchor of the next section stands above its heading.
 while(end>start+1 && (lines[end-1].trim()==='' || /^<a id="[^"]+"><\/a>$/.test(lines[end-1])))end--;
 return [start,end];
}

/** The text of one section, without the subsection `without`. Null when either is missing. */
export function referenceSection(text:string,anchor:string,without?:string):string|null {
 const lines=text.split(/\r?\n/),levels=headingLevels(lines),section=sectionRange(lines,levels,anchor);
 if(!section)return null;
 const [start,end]=section;
 if(without===undefined)return lines.slice(start,end).join('\n');
 const removed=sectionRange(lines,levels,without);
 if(!removed || removed[0]<=start || removed[1]>end)return null;
 return [...lines.slice(start,lines.indexOf(anchorLine(without))),...lines.slice(removed[1]+1,end)].join('\n');
}

async function readReference(filename:string):Promise<string> {
 const file=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
 try {
  if(!(await file.stat()).isFile())throw Error('Not a regular file');
  return await file.readFile('utf8') as string;
 } finally {await file.close();}
}

const attached=(filename:string,part:string,text:string)=>
 [`# ${filename}`,'',`ARC attached ${part} from the installed copy. Reading it here is the same as reading that file.`,'',text.trim()].join('\n');

/** What a bridge member must have read, from the references installed for the host of the pair. Null when a part cannot be read. */
export async function loadPairReferences({hostHome,role}:{hostHome:string;role:string}):Promise<string|null> {
 const at=(name:string)=>path.join(hostHome,'skills','arc','references',name);
 try {
  const common=await readReference(at(PAIR_FILE));
  const roles=referenceSection(common,'pair-roles'),messages=referenceSection(common,'pair-messages','pair-messages-token');
  if(roles===null || messages===null)return null;
  const parts=[attached(at(PAIR_FILE),'Pair roles and Pair messages, without the steps of a role with a token,',roles+'\n\n'+messages)];
  if(role==='arc_implementer')parts.push(attached(at(TDD_FILE),'the whole text',await readReference(at(TDD_FILE))));
  return parts.join('\n\n');
 } catch {return null;}
}
```

`pair-relay.mts`:

- `RelayPorts`에 `/** The texts that a bridge member gets with its assignment. Null when they cannot be read. */ references(role:string):Promise<string|null>;`
- `localPorts`에 `references:role=>loadPairReferences({hostHome:homes[pair.host.platform],role}),`
- `composeTurnBrief`에 인자 `references`를 더하고, 첫 줄 바로 뒤에 `...(references?[references]:[]),`
- `hand`에서 `previous`부터 `pairCredentialsFree`까지를 아래 순서로 바꾼다. `joining`의 계산은 그대로 앞에 둔다.

```ts
  const assignment=first || joining?await readBrief(userHome,pairId,selected.role):null;
  if(first && !assignment)end('failed','record_corrupt');
  try {pairCredentialsFree(pair,assignment);}catch{pause('secret_detected');}
  const references=assignment===null?null:await ports.references(selected.role);
  if(assignment!==null && references===null)
   pause('environment_blocked',{code:'environment_blocked',role:selected.role,detail:'pair_reference_unavailable'});
  const previous=await turnMessage(userHome,pair);
  const brief=composeTurnBrief({pair,role:selected.role,next:current.next,message:previous,diffPath,...(references?{references}:{}),
   ...(current.retries?{reask:await correction(selected,lease)}:{})});
```

`pair-service.mts`: `const PAIR_BRIEF_MAX_BYTES=196608;`를 두고, `openPair`의 `let publishedId` 바로 앞에 아래를 둔다. 첫 bridge brief의 `composeTurnBrief`에는 `references:attachments.get(first.role)`을 넘긴다.

```ts
 // Read before the pair exists, so that a pair never opens without the rules of its bridge members.
 const attachments=new Map<string,string>();
 for(const [index,value] of (input.members as Dict[]).entries()){
  if(value.route!=='bridge')continue;
  const references=await loadPairReferences({hostHome:homes[host],role:value.role});
  if(references===null)return unsupported('pair_reference_unavailable');
  if(Buffer.byteLength(value.brief)+Buffer.byteLength(references)>PAIR_BRIEF_MAX_BYTES)
   return invalid([problem(`members[${index}].brief`,'at most 196608 bytes together with the texts that ARC attaches')]);
  attachments.set(value.role,references);
 }
```

- [x] **Step 4: module 목록.** `bootstrap.mts`, `tools.mts`, `runtime-versions.test.mjs:25`에서는 `'pair-store.mjs', ` 바로 뒤에 `'pair-reference.mjs', `를 넣는다. 세 목록의 순서가 같아야 한다. `runtime-assets.mjs:30`, `runtime-assets.test.mjs:12`, `manifest.test.mjs:222`에서는 `'lib/runtime/pair-relay.mjs',` 앞에 `'lib/runtime/pair-reference.mjs',`를 넣는다. `runtime-ts-contract.test.mjs:10,12`의 모듈 수 `48`은 `49`로 바꾼다. `runtime-exports.json`에는 `pair-relay.mjs` 앞에 아래를 넣는다.

```json
    "pair-reference.mjs": {
      "exports": [
        "loadPairReferences",
        "referenceSection"
      ],
      "standalone": "ok"
    },
```

- [x] **Step 5: GEN, 통과 확인.** 새 파일이 아직 Git에 없어서 생성이나 검사가 실패하면, 짝의 `stagingRequired`에 새 파일 두 개를 적는다.
- [x] **Step 6: 수락과 commit.** `feat(pair): bridge 구성원의 첫 brief에 짝 문서를 자동으로 붙임`

**완료 기준**
- P3-T5-C1(S6): 구성원 brief를 넣는 차례에만 붙고, token 절차가 없으며, TDD는 Implementer에만 있다.
- P3-T5-C2(S6): 읽지 못하거나 크기를 넘으면 짝이 만들어지지 않는다. relay에서 읽지 못하면 멈추고, 재개하면 한 번만 실행한다.
- P3-T5-C3: 새 module이 runtime hash와 설치 목록에 들어 있다.

**필수 검사**

| ID | 명령 |
|---|---|
| T5-K1 | NODE-TEST `tests/node/pair-reference.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-gates.test.mjs` |
| T5-K2 | RT-PINS |
| T5-K3 | NODE-TEST `tests/node/mcp-tools.test.mjs tests/node/runtime-core.test.mjs tests/node/test-baselines.test.mjs` |
| T5-K4 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** Step 4의 여섯 목록과 모듈 수, `runtime-exports.json`, golden, `baselineHash`, MANIFEST. `scripts/build-mcp.mjs:62`는 `src/runtime`의 `.mts`를 폴더에서 찾으므로 build 목록은 고치지 않는다.

**멈출 조건:** 자체 `ports`를 만드는 다른 테스트가 `references`가 없어 실패하면, 그 테스트의 `ports`에만 더하고 목록을 보고한다. 제품 코드에서 선택 항목으로 바꾸지 않는다.

**실행 결과:** 2027-01-01, 첫 짝 `pair-98512259a67d`은 모듈 수를 세는 테스트가 파일 목록에 없어 `scope_expansion`으로 끝났다. 계획을 고쳐 승인받은 뒤 짝 `pair-45eafc305057`이 이어받아 첫 검증에서 통과했다. K1 442개, K2 192개, K3 91개 통과, K4 종료 코드 0. `installed-layout-golden.json`은 바뀌지 않았다.

---

## P3-T6 [C-1]: Codex native 역할의 차례 마치기와 깨우기

**조건:** C-1이 통과했을 때만 한다. 실패하면 이 작업과 T10을 함께 뺀다.

**목표와 범위:** Codex host의 fix 짝에서 native 역할이 메시지를 보낸 뒤 차례를 마치게 하고, 다음 차례 전에 relay가 깨우기를 요청한다(spec 5.5, S7).

**Files**
- Modify: `src/runtime/pair-relay.mts`(새 export `endsNativeTurn`, `needsWake`, `prepTarget`, `hand`), `src/runtime/pair-service.mts`(`sendPairMessage`)
- Test: `tests/node/pair-relay.test.mjs`, `tests/node/pair-service.test.mjs`
- Fixture: `tests/node/fixtures/runtime-exports.json`(`pair-relay.mjs`의 `decidePairTurn` 뒤에 `endsNativeTurn`), `tests/node/runtime-versions.test.mjs:11`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B6
- After: P3-T5(P3-T3의 `lastMessageAt`을 쓴다)
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, build 결과
- Serial reason: 공유 생성물, `pair-relay.mts`

**Interfaces:** `endsNativeTurn(pair: PairRecord, role: string): boolean`. `pair_send`의 `next`는 `'wait'|'end_turn'|'end'`.

- [x] **Step 1: 실패하는 테스트.** `pair-service.test.mjs`:

```js
test('only a native role of a Codex fix pair is told to end its turn',async t=>{
 const codex={host:{platform:'codex',executionEnvironment:'codex-cli'}};
 for(const [over,expected] of [[codex,'end_turn'],[{},'wait']]){
  const f=await nativePair(t,over);
  assert.deepEqual(await sendWork(f),{accepted:true,seq:1,duplicate:false,next:expected});
  assert.deepEqual(await sendWork(f),{accepted:true,seq:1,duplicate:true,next:expected});
 }
 const stop=await nativePair(t,codex);
 assert.equal((await stop.call(sendPairMessage,{token:stop.tokens.fixer,seq:1,kind:'escalate',body:{reason:'scope_expansion',detail:'d',refs:[]}})).next,'end');
 const {endsNativeTurn}=await import('../../lib/runtime/pair-relay.mjs');
 const pair=pairRecord({...codex,members:[member('arc_implementer',{route:'native'}),member('arc_tester')]});
 assert.deepEqual([endsNativeTurn(pair,'arc_implementer'),endsNativeTurn(pair,'arc_tester'),endsNativeTurn({...pair,kind:'draft-questions'},'arc_implementer')],[true,false,false]);
});
```

`pair-relay.test.mjs`:

```js
/** The native Implementer sent seq 1 and the bridge Tester fails it, so seq 3 is the next turn of the Implementer. */
async function endedFixer(t,{host='codex',listening=null}={}){
 const start=Date.parse(AT),iso=ms=>new Date(start+ms).toISOString();
 const members=[member(I,{route:'native',agentId:'a1',tokenHash:SHA('e'),attached:iso(-60000)}),member(T,{start:'on-demand',dispatchId:null,prepare:{role:T,mode:'task'}})];
 const f=await relay(t,{replies:[done(1),judged(2,'fail')]},{members,host:{platform:host,executionEnvironment:host+'-cli'}}),wakes=[],{sleep}=f.ports;
 Object.assign(f.leases.get('impl-1'),{route:'native',state:'running',nativeAgentId:'a1'});
 await appendMessage(f.home,{version:1,pairId:PAIR_ID,from:I,to:T,...done(1),bodySha256:SHA('b'),source:'pair-tool',createdAt:AT});
 if(listening)await markSeen(f.home,PAIR_ID,I,{seq:1,at:start+listening.at,waitingSince:start+listening.since});
 f.ports.sleep=async ms=>{
  await sleep(ms);const {attention}=await readPairRecord(f.home,PAIR_ID);
  if(attention?.code!=='wake_member')return;
  wakes.push(attention.role);assert.equal(wakes.length,1,'one wake for one turn');
  await writeControl(f.home,PAIR_ID,{requestId:'woken',action:'attach',role:I,agentId:'a1',tokenHash:SHA('f')});
 };
 return {f,wakes,iso};
}
const untilTurn=(f,generation,seq)=>assert.rejects(f.run(generation,{beforeStep:async name=>{
 const {turn}=await readPairRecord(f.home,PAIR_ID);if(name==='wait'&&turn.seq===seq)throw Error('turn '+seq);
}}),new RegExp('turn '+seq));

test('a Codex role that ended its turn is woken and a waiting one is not',async t=>{
 for(const [label,options,expected] of [
  ['ended',{},[I]],
  ['waiting',{listening:{at:1,since:1}},[]],
  ['stopped waiting',{listening:{at:-15001,since:1}},[I]],
  ['waited only before its message',{listening:{at:0,since:-1}},[I]],
  ['Claude host',{host:'claude'},[]],
 ]){
  const {f,wakes}=await endedFixer(t,options);
  await untilTurn(f,1,3);
  const {members,attention}=await readPairRecord(f.home,PAIR_ID);
  assert.deepEqual([wakes,members[0].absences,attention],[expected,0,null],label);
 }
});

test('a Codex role is also woken when a resume hands it the turn directly',async t=>{
 const {f,wakes}=await endedFixer(t),pair=await readPairRecord(f.home,PAIR_ID);
 await writePairRecord(f.home,{...pair,state:'paused',pauseReason:'baseline_worktree',attention:{code:'member_hold'}},{generation:0,now:Date.parse(AT)});
 await writeControl(f.home,PAIR_ID,{requestId:'go',action:'resume',note:'Cleaned'});
 await untilTurn(f,1,2);
 assert.deepEqual([wakes,(await readPairRecord(f.home,PAIR_ID)).members[0].absences],[[I],0]);
});
```

- [x] **Step 2: 실패 확인.** 기대: `next`가 `wait`이고 깨우기가 없어 실패한다.
- [x] **Step 3: 구현.** `pair-relay.mts`:

```ts
/** On a Codex host a native role of a fix pair ends its turn after a message, because every wait there is a call of its own. */
export const endsNativeTurn=(pair:PairRecord,role:string)=>pair.host.platform==='codex' && !isQuestionKind(pair.kind) &&
 pair.members.some(member=>member.role===role && member.route==='native');
/** A role inside pair_wait writes `seen` again every 5 seconds. */
const NATIVE_LISTENING_MS=15000;
```

```ts
 /** Whether a native member ended after its last message and has not been attached since. */
 const endedTurn=async(selected:PairMember)=>{
  if(!endsNativeTurn(pair,selected.role))return false;
  const sent=await lastMessageAt(userHome,pair,selected.role);
  if(sent===null || (selected.attached!==null && Date.parse(selected.attached)>=sent))return false;
  const seen=await readSeen(userHome,pairId,selected.role);
  return !(seen?.waitingSince!=null && seen.waitingSince>=sent && ports.now()-seen.at<=NATIVE_LISTENING_MS);
 };
 const needsWake=async(selected:PairMember)=>selected.route==='native' && ((selected.start==='resume'
  ?!selected.attached || Date.parse(selected.attached)<=Date.parse(pair.createdAt)
  :questions && selected.part==='answerer' && selected.attached===null && memberId(selected)!==null) || await endedTurn(selected));
```

`prepTarget`의 `if(needsWake(selected))`를 `if(await needsWake(selected))`로 바꾼다. 재개는 `prepare`를 거치지 않고 `hand`로 갈 수 있으므로, `hand`에서 `const selected=member();` 바로 뒤에 둔다.

```ts
  // A resume can hand the turn over without the prepare step.
  if(await endedTurn(selected)){
   await markPause();
   await requestAttach('wake_member',selected.role);
   await ports.sleep(1000);
   return;
  }
```

`pair-service.mts`의 `sendResult`:

```ts
 const next=kind==='escalate'||kind==='submitted'?'end':endsNativeTurn(pair,role)?'end_turn':'wait';
 const sendResult=(duplicate:boolean)=>({accepted:true,seq,duplicate,next});
```

- [x] **Step 4: GEN, 통과 확인.**
- [x] **Step 5: 수락과 commit.** `feat(pair): Codex native 역할이 메시지 뒤에 차례를 마치고 깨워지게 함`

**완료 기준**
- P3-T6-C1(S7): `end_turn`은 Codex host의 fix 짝 native 역할에만 나온다.
- P3-T6-C2(S7): 끝난 역할은 한 번 깨우고, 기다리는 역할은 깨우지 않는다. 재개 뒤에도 같다. `attach`는 부재로 세지 않는다.
- P3-T6-C3: 질문 짝, Claude host, 첫 차례가 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T6-K1 | NODE-TEST `tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-gates.test.mjs` |
| T6-K2 | RT-PINS |
| T6-K3 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** `next:'wait'`를 기대하는 기존 테스트(host가 Claude라 그대로), `runtime-exports.json`, `baselineHash`, MANIFEST.

**멈출 조건:** 깨우기가 같은 차례에 두 번 나오면 멈추고 상태를 알린다.

**실행 결과:** 2027-01-01, 짝 `pair-faa3c8f00a76`이 수정 한 번 뒤 통과했다. F1은 메시지를 보낸 뒤 다시 기다리는 역할이 깨우기 대상이 되던 문제라 `waitPairTurn`이 대기 시각을 새로 잡게 했고, F2는 역할이 스스로 돌아왔을 때 깨우기 요청이 남던 문제라 그 요청을 지우게 했다. `lastMessageAt`을 export로 바꾸고 테스트 3개를 더했다. K1 445개, K2 192개 통과, K3 종료 코드 0.

---

## P3-T7 [C-2]: `pair-status`의 65분 기다림

**조건:** C-2가 통과했을 때만 한다. 실패하면 이 작업과 T11을 함께 뺀다.

**목표와 범위:** CLI `pair-status`의 `waitMs` 최댓값을 3,900,000으로 올린다(spec 5.5).

**Files**
- Modify: `src/runtime/pair-service.mts:133`
- Test: `tests/node/pair-service.test.mjs`
- Fixture: `tests/node/runtime-versions.test.mjs:11`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B7
- After: P3-T6(뺐으면 P3-T5)
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, build 결과
- Serial reason: 공유 생성물

**Interfaces:** 바뀌지 않는다. `arc_pair_status`의 guide(최대 570,000)와 `pair_wait`의 최댓값도 그대로다.

- [x] **Step 1: 실패하는 테스트.**

```js
test('a status wait covers the longest turn and a role wait keeps its limit',async t=>{
 const problems=waitMs=>pairInputProblems('pair-status',{waitMs}).map(({field,expected})=>[field,expected]);
 assert.deepEqual(problems(3900000),[]);
 assert.deepEqual(problems(3900001),[['waitMs','integer from 0 through 3900000']]);
 const f=await nativePair(t),start=f.deps.now();
 // The heartbeat of the fixture keeps the relay alive, so the call returns only when the time is over.
 assert.equal((await readStatus(f,{waitMs:3900000})).pairs[0].state,'open');
 assert.equal(f.deps.now()-start,3900000);
 assert.equal(code(await f.call(waitPairTurn,{tokens:[f.tokens.fixer],waitMs:570001})),'message_invalid');
});
```

- [x] **Step 2: 실패 확인.** 기대: 첫 단언이 실패한다.
- [x] **Step 3: 구현.**

```ts
/** The longest role turn, 60 minutes, and 5 more. */
const PAIR_STATUS_WAIT_MAX_MS=3900000;
```

```ts
  check('waitMs',optional(input,'waitMs',value=>integer(value,0,PAIR_STATUS_WAIT_MAX_MS)),`integer from 0 through ${PAIR_STATUS_WAIT_MAX_MS}`);
```

- [x] **Step 4: GEN, 통과 확인.**
- [x] **Step 5: 수락과 commit.** `feat(pair): pair-status를 65분까지 기다릴 수 있게 함`

**완료 기준**
- P3-T7-C1(S7): 3,900,000까지 받고 그보다 크면 거부한다. `pair_wait`와 MCP의 한도는 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T7-K1 | NODE-TEST `tests/node/pair-service.test.mjs tests/node/mcp-tools.test.mjs tests/node/cooperative-cli-examples.test.mjs` |
| T7-K2 | RT-PINS |
| T7-K3 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** guide의 `maximum: 570000`(`mcp-tools.test.mjs:1292`, 유지), `baselineHash`, MANIFEST.

**멈출 조건:** 다른 곳의 한도(예: CLI)가 긴 기다림을 먼저 막으면 멈추고 알린다. spec 6.4는 `command.mts`가 바뀌지 않는다고 본다.

**실행 결과:** 2027-01-01, 짝 `pair-b1f34f788b3e`이 수정 없이 첫 검증에서 통과했다. K1 195개, K2 192개 통과, K3 종료 코드 0. 65분 기다림은 가상 시계로 확인했다.

---

## P3-T8 [C-3]: linked worktree의 Claude Reviewer(RF-2)

**조건:** C-3의 방식 확인이 통과했을 때만 한다. 실패하면 이 작업을 빼고 RF-2를 다시 설계해 승인받는다.

**목표와 범위:** Claude bridge Reviewer에게 저장소의 리뷰 diff 폴더만 읽기 전용으로 연다(spec 5.6 RF-2, S10).

**Files**
- Modify: `src/runtime/role-bridge-args.mts`(새 export `claudeReviewFolder`, `buildClaudeArgs`), `src/runtime/role-supervisor.mts:756`, `src/runtime/role-bridge.mts:167,416`
- Test: `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`
- Fixture: `tests/node/fixtures/runtime-exports.json`(`role-bridge-args.mjs`에 `claudeReviewFolder`), `tests/node/runtime-versions.test.mjs:11`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B8
- After: P3-T7(뺐으면 바로 앞 작업)
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, `baselineHash`, build 결과
- Serial reason: 공유 생성물

**Interfaces**
- `claudeReviewFolder({platform, role, worktree, gitCommonDir}: {platform: string; role: string; worktree: string; gitCommonDir?: string}): string|null`
- `buildClaudeArgs({..., reviewDir?: string|null})`

- [x] **Step 1: 실패하는 테스트.** `role-bridge-args.test.mjs`(파일이 `codexArgs`로 전체 module을 import하고 있다):

```js
const reviewCase = {platform: 'claude', role: 'arc_reviewer', worktree: '/linked', gitCommonDir: '/main/.git'};
test('only a Claude Reviewer outside the main checkout gets the review folder', {skip: process.platform === 'win32' && 'POSIX paths'}, () => {
  const {claudeReviewFolder} = codexArgs;
  assert.equal(claudeReviewFolder(reviewCase), '/main/.git/arc/review');
  for (const change of [{worktree: '/main'}, {role: 'arc_scouter'}, {role: 'arc_implementer'}, {platform: 'codex'}, {gitCommonDir: undefined}]) {
    assert.equal(claudeReviewFolder({...reviewCase, ...change}), null, JSON.stringify(change));
  }
  for (const character of '[]{}*?') assert.equal(claudeReviewFolder({...reviewCase, gitCommonDir: `/ma${character}in/.git`}), null, character);
});

test('the review folder is readable and never writable', () => {
  const role = 'arc_reviewer', profile = claudeProfile(role), folder = '/main/.git/arc/review';
  const plain = buildClaudeArgs({role, profile, hostOs: 'darwin'});
  const build = real => buildClaudeArgs({role, profile, hostOs: 'darwin', reviewDir: folder, realpath: () => real});
  const permissions = args => JSON.parse(flagValue(args, '--settings')).permissions;
  const args = build(folder);
  assert.deepEqual(permissions(args), {allow: ['Read(//main/.git/arc/review/**)'], deny: ['Edit(//main/.git/arc/review/**)']});
  assert.deepEqual(permissions(build('/real/review')).deny, ['Edit(//main/.git/arc/review/**)', 'Edit(//real/review/**)']);
  // --add-dir takes several values, so an option follows it.
  assert.deepEqual([args[args.indexOf('--add-dir') + 1], args[args.indexOf('--add-dir') + 2]], [folder, '--settings']);
  assert.deepEqual(args.filter((_, index) => index < args.indexOf('--add-dir') || index >= args.indexOf('--strict-mcp-config')), plain);
  assert.deepEqual(build('/re[a]l'), plain);
});
```

`role-bridge-run.test.mjs`(`claudeSetup`은 이 파일에 이미 있다). import에 `execFileSync`를 더한다.

```js
test('a Claude Reviewer in a linked worktree can only read the review folder', {skip: process.platform === 'win32' && 'POSIX modes and paths'}, async t => {
  const f = await claudeSetup(t, {roles: {arc_reviewer: 'claude'}}), linked = path.join(f.base, 'linked');
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'linked', linked], {cwd: f.cwd});
  const context = f.context({cwd: linked}), folder = path.join(await fs.realpath(f.cwd), '.git/arc/review');
  await f.claude.setScenario({events: [claudeInit(bridgeTools(claudeTools(f, 'reviewer'))), claudeResult()], writes: [transcript(f)]});
  const {dispatchId} = await prepare(f, 'arc_reviewer', {context});
  assert.equal((await run(f, dispatchId, 'review', {context})).decision, 'allow');
  // completed proves that the supervisor built the same arguments: another digest would fail the dispatch.
  assert.equal((await settle(f, dispatchId, {context})).routeStatus, 'completed');
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  const resumed = await resumeRoleDispatch({context, dispatchId, brief: 'review again', policy: policyWith()});
  assert.equal(resumed.decision, 'allow', JSON.stringify(resumed.reasons));
  assert.equal((await settle(f, dispatchId, {context})).routeStatus, 'completed');
  const calls = (await records(f.claude)).filter(({argv}) => argv.includes('--append-system-prompt'));
  assert.equal(calls.length, 2);
  for (const {argv} of calls) {
    assert.equal(argv[argv.indexOf('--add-dir') + 1], folder);
    const {permissions} = JSON.parse(argv[argv.indexOf('--settings') + 1]);
    assert.deepEqual(permissions, {allow: [`Read(/${folder}/**)`], deny: [`Edit(/${folder}/**)`]});
  }
});

test('a Claude Reviewer in an ordinary checkout keeps its arguments', async t => {
  const f = await claudeSetup(t, {roles: {arc_reviewer: 'claude'}});
  await f.claude.setScenario({events: [claudeInit(bridgeTools(claudeTools(f, 'reviewer'))), claudeResult()], writes: [transcript(f)]});
  const {dispatchId} = await prepare(f, 'arc_reviewer');
  await run(f, dispatchId);
  assert.equal((await settle(f, dispatchId)).routeStatus, 'completed');
  assert.ok((await records(f.claude)).every(({argv}) => !argv.includes('--add-dir') && !argv.includes('--settings')));
  await assert.rejects(fs.stat(path.join(f.cwd, '.git/arc/review')), {code: 'ENOENT'});
});
```

- [x] **Step 2: 실패 확인.** 기대: `claudeReviewFolder`가 없어 실패하고, 실행 테스트는 `--add-dir`가 없어 실패한다.
- [x] **Step 3: 구현.** `role-bridge-args.mts`에서 `RULE_PATTERN` 뒤에 둔다.

```ts
/** The pair diffs of this repository, when a Claude Reviewer cannot reach them from its worktree. Null when nothing has to be opened. */
export function claudeReviewFolder({platform, role, worktree, gitCommonDir}:{platform:string;role:string;worktree:string;gitCommonDir?:string}):string|null {
  if (platform !== 'claude' || role !== 'arc_reviewer' || !gitCommonDir) return null;
  const folder = path.join(gitCommonDir, 'arc', 'review'), relative = path.relative(worktree, folder);
  const outside = relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
  return outside && !RULE_PATTERN.test(folder) ? folder : null;
}

/** Null when a rule could not name the folder exactly. A link in the path gets a second rule for the real folder. */
function claudeReviewAccess(folder:string, realpath:(name:string) => string, hostOs:NodeJS.Platform) {
  let real = folder;
  try { real = realpath(folder); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  const names = [...new Set([folder, real])];
  if (names.some(name => RULE_PATTERN.test(name) || hostOs === 'win32' && !/^[A-Za-z]:[\\/]/.test(name))) return null;
  const rules = names.map(name => claudeReadRule(name, 'dir', hostOs));
  return {permissions: {allow: [rules[0]], deny: rules.map(rule => rule.replace(/^Read/, 'Edit'))}};
}
```

`buildClaudeArgs`의 인자에 `reviewDir = null`(`reviewDir?:string|null`)을 더하고 `args.push('--strict-mcp-config');` 바로 앞에 둔다. Reviewer는 sandbox 역할이 아니므로 `--settings`가 두 번 나오지 않는다.

```ts
  const review = reviewDir === null ? null : claudeReviewAccess(reviewDir, realpath, hostOs);
  // `--add-dir` takes several values: another option must follow it.
  if (review !== null) args.push('--add-dir', reviewDir!, '--settings', JSON.stringify(review));
```

`role-supervisor.mts`의 `buildBridgeArgs` 호출에 `reviewDir: claudeReviewFolder({platform, role: lease.role, worktree, gitCommonDir: target.gitCommonDir})`를 더한다.

`role-bridge.mts`는 `scope.mjs`의 `inspectPath`를 import하고 아래 함수를 둔다.

```ts
/** The arguments may not depend on whether an earlier pair made the folder, so it exists before they are built. */
async function prepareReviewFolder(options:Parameters<typeof claudeReviewFolder>[0]){
 const folder=claudeReviewFolder(options);
 if(folder===null)return;
 if(process.platform==='win32')await mkdirPrivate(folder,{recursive:true});
 else await fsp.mkdir(folder,{recursive:true,mode:0o700});
 await inspectPath(folder,{directory:true});
 if(process.platform!=='win32')await fsp.chmod(folder,0o700);
}
```

`runBridgeDispatch`와 `resumeRoleDispatch`에서 `buildBridgeInvocation`의 `try` 안, 그 호출 바로 앞에 둔다. 실패하면 지금의 `catch`가 `activation_unverified`로 멈춘다.

```ts
await prepareReviewFolder({platform,role:lease.role,worktree:target.realpath,gitCommonDir:target.gitCommonDir});
```

- [x] **Step 4: GEN, 통과 확인.** `bridge-args-golden.json`은 바뀌지 않아야 한다.
- [x] **Step 5: 수락과 commit.** `fix(bridge): linked worktree의 Claude Reviewer가 리뷰 diff를 읽게 함`

**완료 기준**
- P3-T8-C1(S10): 대상에만 인자가 붙고, 읽기만 허용하며, 실제 경로의 쓰기도 막는다.
- P3-T8-C2(S10): 일반 checkout, 다른 역할과 platform, 무늬 글자가 있는 경로는 이전과 같은 인자다.
- P3-T8-C3(S10): 첫 실행과 재개가 digest 확인을 통과한다.

**필수 검사**

| ID | 명령 |
|---|---|
| T8-K1 | NODE-TEST `tests/node/role-bridge-args.test.mjs tests/node/bridge-args-golden.test.mjs` |
| T8-K2 | NODE-SERIAL `tests/node/role-bridge-run.test.mjs` |
| T8-K3 | NODE-TEST `tests/node/role-bridge-resume.test.mjs tests/node/pair-gates.test.mjs` |
| T8-K4 | RT-PINS |
| T8-K5 | BUILD-CHECK, MANIFEST-CHECK |

**고정된 것:** `Claude read roles get neither --settings nor --setting-sources`(`role-bridge-args.test.mjs:230`, `reviewDir`가 없으므로 그대로), bridge-args golden, `runtime-exports.json`, `baselineHash`, MANIFEST.

**멈출 조건:** 리뷰 폴더를 만든 것이 실행의 변경 기록(`controlFiles`, `permission_violation_observed`)에 나타나면 멈춘다.

**실행 결과:** 2027-01-01, 짝 `pair-585ba378154c`이 수정 없이 첫 검증에서 통과했다. K1 144개, K2 248개(Windows 전용 10개 건너뜀), K3 118개, K4 192개 통과, K5 종료 코드 0. 이전 코드와 인자 조합 1,440개를 비교해 대상에서만 달라짐을 확인했다. `bridge-args-golden.json`은 바뀌지 않았다.

---

## P3-T9: 규칙 문장(기본)

**목표와 범위:** T1, T2, T4, T5, T3의 동작을 공용 문서와 운영 문서에 적는다. C-1~C-3에 기대는 문장은 넣지 않는다(spec 5.3). platform `coordination.md` 4개에서는 plan 1이 조건 안에 남긴 글을 항상 읽는 자리로 옮긴다(spec 5.1).

**Files**
- Modify: `shared/skill/references/coordination-common.md`, `coordination-dispatch-common.md`, `pair-collaboration-common.md`, `pair-procedure-common.md`, `pair-trouble-common.md`, `pair-final-stage-common.md`
- Modify: `claude/skill/references/coordination.md`, `codex/skill/references/coordination.md`, `gemini/skill/references/coordination.md`, `grok/skill/references/coordination.md`
- Modify: `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- Test: `tests/node/pair-reference.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/reference-parts.test.mjs`
- Fixture: `tests/node/fixtures/installed-layout-golden.json`, `rendering-baseline.json`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B9
- After: P3-T8(뺐으면 바로 앞 작업)
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, golden, rendering baseline
- Serial reason: 기능이 먼저 있어야 하고 T10~T12가 같은 문서를 바꾼다

**Interfaces:** 새 anchor `pair-messages-token`, `coordination-arc-batch`.

- [x] **Step 1: 실패하는 테스트.** `pair-reference.test.mjs`:

```js
test('the shipped references give a bridge member its rules without the token steps', async t => {
  const hostHome = await pairHome(t);
  await fs.cp(new URL('../../shared/skill/references/', import.meta.url), path.join(hostHome, 'skills/arc/references'), {recursive: true});
  for (const role of ['arc_implementer', 'arc_tester', 'arc_reviewer']) {
    const text = await loadPairReferences({hostHome, role});
    assert.ok(text, role);
    for (const part of ['## Pair roles', '## Pair messages', '### Without a token']) assert.ok(text.includes(part), part);
    for (const part of ['### With a token', '`pair_wait` status', '## Orchestrator procedure']) assert.ok(!text.includes(part), part);
    assert.equal(text.includes('test-driven-development.md'), role === 'arc_implementer');
    assert.ok(Buffer.byteLength(text) < 98304, 'at least half of the brief stays free');
  }
});
```

`cooperative-cli-examples.test.mjs`:

```js
test('the batch documentation names every allowed tool and stop', async () => {
  const {BATCH_TOOL, BATCH_TOOLS} = await import('../../lib/mcp/tools.mjs');
  const text = fs.readFileSync(new URL('../../shared/skill/references/coordination-common.md', import.meta.url), 'utf8');
  assert.ok(text.includes(`| \`${BATCH_TOOL.name}\` | None: MCP only |`));
  const section = text.split('<a id="coordination-arc-batch"></a>')[1]?.split(/^<a id=/m)[0] ?? '';
  for (const name of [...BATCH_TOOLS, '$revision', '$dispatchId:<n>', 'step_not_allowed', 'server_error', 'time_limit', 'brief_input_required', 'uncertain']) {
    assert.ok(section.includes(name), name);
  }
});
```

`reference-parts.test.mjs`:

```js
test('a conditional section holds only its condition and links', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const name of list(`${platform}/skill/references/`)) {
    let conditional = false;
    for (const line of read(`${platform}/skill/references/${name}`).split('\n')) {
      if (/^#{1,6} /.test(line)) conditional = false;
      else if (line.endsWith('Otherwise skip to the next heading.')) conditional = true;
      else if (conditional) assert.match(line, /^$|^<a id=|^Shared text for this section: /, `${platform}/${name}`);
    }
  }
});
```

- [x] **Step 2: 실패 확인.** 기대: anchor가 없어 첫 테스트가 `null`로, 두 번째는 표의 행이 없어, 세 번째는 `coordination.md`의 `### Shared dispatch rules`에 남은 글 때문에 실패한다.
- [x] **Step 3: `coordination-common.md`.**
  - `**Batch calls:**` 항목을 spec 5.3의 후 문장으로 바꾼다.

```text
**Batch calls:** Send independent or already determined read-only calls together in one response or one command. Read the evidence for one acceptance (`git status`, `git diff`, compact `arc_status`, `arc_pair_status`) in one response. Keep separate any call that depends on an earlier result, and NEVER batch across a gate, an approval or a mutation whose result decides the next step. The only exception is `arc_batch`: it runs ARC calls that you have already decided, in order, and stops at the first one that is not allowed. It carries only the record revision and a dispatch ID. NEVER put a step in it whose other content depends on a result that you have not read. After a role completes, send its `observe` `completed` and the handoff record in one `arc_batch`, and the Git check in the same response.
```

  - Required references의 "Typical cases are ..." 문장 뒤에 더한다.

```text
For a bridge member of a pair, ARC appends the TDD text of the Implementer, Pair roles and Pair messages to the member's first turn, so do not copy them into its brief.
```

  - 변경 도구 목록의 "Mutations are ..."에서 `both `handoff-record` subcommands` 앞에 `` `batch`, ``를 넣고, 그 항목 끝에 더한다.

```text
After an uncertain `batch`, also check `arc_routing_status` and `arc_pair_status` as its steps require, then send only the remaining steps.
```

  - 도구 표의 `arc_status_batch` 행 뒤에 `| `arc_batch` | None: MCP only |`를 더한다.
  - 도구 표와 그 아래 문단 뒤에 절을 더한다.

```text
<a id="coordination-arc-batch"></a>
### Running decided calls with `arc_batch`

Pass `platform`, `cwd`, `workflow` and 1 to 10 `steps`. A step is `{tool, input}` with the full tool name and the input of that tool, plus `slug` for `arc_handoff_record_write` and an optional `view` for the record tools. Allowed tools: `arc_handoff_record_write`, `arc_init`, `arc_record`, `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_prepare_dispatch`, `arc_run_dispatch`, `arc_resume`, `arc_observe` with `started` or `completed`, and one `arc_pair_open`.

- `"$revision"` as `expectedRevision` of a record tool is the revision that the previous record step returned. It is NEVER the routing revision of `arc_prepare_dispatch`.
- `"$dispatchId:<n>"` is the dispatch that step `n` prepared, counted from 0. Use it as `dispatchId` of `arc_run_dispatch`, `arc_resume`, `arc_observe` or a member of `arc_pair_open`, or as `result.data.agentId` of `arc_result`.
- The batch stops at the first step that is not allowed and undoes nothing. `stopped.reason` is `step_not_allowed`, `server_error`, `time_limit` or `brief_input_required`. The last one means that a preparation returned tool access or UI details that belong into the brief: write the brief, then send the remaining steps.
- When `stopped.uncertain` is `true` or no response arrived, DO NOT send the batch again. Check `arc_status`, `arc_routing_status` or `arc_pair_status`, then send only the remaining steps. NEVER repeat `arc_resume` without that check.
- `accept` is allowed only as the first step, followed at most by the `commit` prepare. Send it only after the checks, your review of the diff, the progress record and staging are done.

| When | Steps |
| --- | --- |
| Preparing an assignment | `arc_record` (task) → `arc_prepare` (`assign-agent`) → `arc_prepare_dispatch` |
| Starting a bridge role | `arc_run_dispatch` → `arc_result` (assignment) → `arc_handoff_record_write` |
| Opening a pair | `arc_pair_open` → `arc_result` (assignment of a bridge Implementer) → `arc_handoff_record_write` |
| A read-only bridge role | `arc_prepare_dispatch` → `arc_run_dispatch` |
| Acceptance | `arc_prepare` (`accept`) → `arc_prepare` (`commit`) |
| After the commit | `arc_reconcile` → `arc_record` or `arc_prepare` of the next task → `arc_handoff_record_write` |

Prepare and start a bridge Implementer or Tester in two batches, because its brief states the tool access that the preparation returned.
```

- [x] **Step 4: `coordination-dispatch-common.md`.** `Record `started` right after the spawn returns ...` 문장을 spec 5.3의 후 문장으로 바꾼다.

```text
Record `started` right after the spawn returns the agent ID and the terminal event right after the child returns. Exception: for a single native Scouter, Architect or Planner assignment outside a pair, you MAY record `started` after the child returns, in one `arc_batch` with `completed`. While `started` is deferred, prepare, start or resume no other dispatch. When the child ends without a usable result, record `started` and then `failed` as separate calls.
```

- [x] **Step 5: 짝 문서.**
  - `pair-collaboration-common.md`: `### With a token` 바로 앞 줄에 `<a id="pair-messages-token"></a>`를 둔다.
  - `pair-procedure-common.md`, Tester의 시작:

```text
The Implementer always has `start: "now"`. On a Claude host, give a native Tester of a `task-fix` pair `start: "now"` too; it waits with `pair_wait`. In every other case prefer `"on-demand"` for the Tester, so that it starts at its first turn.
```

  - 같은 파일, `Native, on-demand` 행. 앞에 아래를 두고, 지금 순서 앞에는 `Without `prepare`: `를 붙인다.

```text
With `prepare`: `pair-open` → wait for `start_member`, whose attention carries `dispatchId` → spawn the role with its token from `pair-open` and a complete pair brief → `observe` `started`. Send no `prepare-dispatch` and no `attach`. Prefer this order. A member that needs UI skills or tool access has no `prepare` and keeps the order below. If the pair ends before you spawn the role, DO NOT spawn it: a `cancel` of the pair also cancels this dispatch, and after any other end you cancel it with `arc_cancel`.
```

  - 같은 파일, "The brief of a bridge member carries the text of ..." 항목의 첫 문장만 바꾼다. native 구성원에 대한 나머지 문장은 그대로 둔다. link 주소는 plan 1 뒤의 것을 쓴다.

```text
- ARC attaches [Pair roles](pair-collaboration-common.md#pair-roles) and [Pair messages](pair-collaboration-common.md#pair-messages) to the first turn of a bridge member, and the TDD text for an Implementer. Leave them out of its brief. `pair-open` refuses a brief that exceeds 196608 bytes together with these texts and returns `pair_unavailable` with `pair_reference_unavailable` when it cannot read them. In a question pair, the brief of a bridge member still carries the text of [Question pairs](pair-questions-common.md#pair-questions) instead of a link, under [coordination](coordination-common.md#coordination-context-discipline-and-handoffs).
```

  - `pair-trouble-common.md`, "The relay itself notices only ..."로 시작하는 마지막 문장:

```text
The relay itself notices only a role that has made no pair call for its turn 5 minutes after the turn or its `attach` began. A call up to 5 minutes before the turn counts too, unless the role sent its last message or a counted `attach` came after it. The relay then pauses the pair with `native_absent`, or ends it with `execution_failed` after a counted `attach`; a role that ended after such a call shows up only at the turn limit (`turn_overdue`).
```

  - `pair-trouble-common.md`, `native_absent` 행의 앞에 더한다: `The role made no pair call from 5 minutes before its turn until 5 minutes after it.`
  - `pair-final-stage-common.md`, `Final Tester, native, on-demand` 행:

```text
As in [Opening a pair](pair-procedure-common.md#opening-a-pair). Give it `prepare` with `taskId: "final"`, `mode: "final"`, `finalScope: "recheck"`, `allowedPaths: []` and `uiSurfaces: ["none"]`. If it needs UI skills or tool access, leave `prepare` out and send `prepare-dispatch` with its own values only after `start_member`.
```

  - `rg -n "start_member|prepare-dispatch" shared/skill/references/pair-*.md`로 native `on-demand` 순서를 다르게 적은 다른 문장을 찾는다. 있으면 위 순서를 가리키도록 고치고 목록을 보고한다.

  - platform `coordination.md` 4개: `### Shared dispatch rules` 절의 link 줄 뒤에 있는 글 한 문단 바로 앞에 빈 줄로 나눈 제목 `### Dispatch history and host limits`를 둔다. 이 제목에는 조건 줄을 붙이지 않는다. 문단의 글, 다른 제목, 조건, link, 순서는 바꾸지 않는다.

- [x] **Step 6: 운영 문서.** `docs/harness-operation.md`의 "Several workflows" 행 뒤에 더한다.

```text
| Several decided calls | `arc_batch` runs up to 10 of them in order and stops at the first one that is not allowed. It adds no permission. If you blocked single ARC tools in your client, block `arc_batch` too, because it can run them. |
```

  한국어 문서의 같은 자리:

```text
| 이미 정한 호출 여러 개 | `arc_batch`가 최대 10개를 순서대로 실행하고, 허용되지 않은 첫 단계에서 멈춥니다. 새 권한을 주지는 않습니다. client에서 개별 ARC 도구를 막아 두었다면 `arc_batch`도 함께 막으세요. 막아 둔 도구를 이 도구로 실행할 수 있기 때문입니다. |
```

- [x] **Step 7: GEN의 3과 4, 통과 확인.**
- [x] **Step 8: 수락과 commit.** `docs(arc): 묶음 호출과 짝 준비의 새 규칙 반영`

**완료 기준**
- P3-T9-C1: spec 5.3의 문장이 정한 파일에 그대로 있다.
- P3-T9-C2(S6): 실제 문서에서 붙일 글을 읽을 수 있고 token 절차가 없다.
- P3-T9-C3: 문서의 짝 예시가 모두 입력 확인을 통과한다. 규칙 pin은 바뀌지 않는다.
- P3-T9-C4(S3): platform 문서의 조건 붙은 절에는 조건 줄과 link만 있고, 옮긴 문단의 글은 이전과 같다.

**필수 검사**

| ID | 명령 |
|---|---|
| T9-K1 | NODE-TEST `tests/node/pair-reference.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs tests/node/reference-parts.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs` |
| T9-K2 | NODE-TEST `tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T9-K3 | PINS |
| T9-K4 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v tests/test_harness_contract.py` |
| T9-K5 | MANIFEST-CHECK |

**고정된 것:** 규칙 pin은 `Batch calls`, `right after the spawn`, `Typical cases`, `Mutations are`, `Required references`, `on-demand`, `start_member`, `pair_wait`로 검색해 0개였다. golden과 rendering baseline은 문서 내용으로 바뀐다.

**멈출 조건:** PINS가 실패하면 pin을 고치지 않고 pin ID와 문장을 알린다. plan 1 뒤의 문서에서 인용한 문장을 찾지 못해도 멈춘다.

**실행 결과:** 2027-01-01, 짝 `pair-de6b6aac25a2`이 수정 없이 첫 검증에서 통과했다. K1 142개, K2 180개, K4 34개 통과, K3과 K5 종료 코드 0. 붙이는 글은 Implementer 18,819바이트, Tester와 Reviewer 9,000바이트다. rendering baseline은 차이가 없어 바꾸지 않았다.

---

## P3-T10 [C-1]: 차례 마치기의 규칙과 역할 profile

**조건:** T6과 함께 넣거나 함께 뺀다.

**Files**
- Modify: `shared/skill/references/pair-collaboration-common.md`, `pair-procedure-common.md`, `pair-trouble-common.md`, `codex/skill/references/pair-collaboration.md`, `lib/prompts/agent-fragments.json:14`
- Test: `tests/node/agent-fragments.test.mjs:65`
- Fixture: `installed-layout-golden.json`, `rendering-baseline.json`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B10
- After: P3-T9
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, golden, rendering baseline
- Serial reason: 같은 문서와 생성물

**Interfaces:** 없음.

- [x] **Step 1: 실패하는 테스트.** `the pair fragment reaches only the roles that can join a pair`에 더한다.

```js
  const {text} = registry.fragments.find(fragment => fragment.id === id);
  assert.match(text, /follow the `next` value that `pair_send` returns: on `end_turn`, end your turn with the short text that the pair rules name; the assignment continues and Orchestrator wakes you if you have another turn\./);
  const messages = await readFile(new URL('shared/skill/references/pair-collaboration-common.md', root), 'utf8');
  for (const next of ['wait', 'end_turn', 'end']) assert.ok(messages.includes(`\`${next}\`:`), next);
  assert.match(messages, /a role whose turn ended on `end_turn` is not woken for a report/);
```

- [x] **Step 2: 실패 확인.**
- [x] **Step 3: 문장.**
  - `agent-fragments.json:14`에서 "With a pair token, ..." 문장을 바꾼다.

```text
With a pair token, first call `pair_wait` with `waitMs: 0`, then exchange messages only through `pair_send` and `pair_wait`, and follow the `next` value that `pair_send` returns: on `end_turn`, end your turn with the short text that the pair rules name; the assignment continues and Orchestrator wakes you if you have another turn. Without a token, end each turn with one `arc-pair-message` block in the final answer.
```

  - `pair-collaboration-common.md`, With a token의 4번:

```text
4. Follow `next` in the reply of `pair_send`. `wait`: call `pair_wait` without `waitMs` until the next turn or the end; one call waits up to 570 seconds. `end_turn`: end your turn with the line `pair turn sent`. Below it, add only what your final report must contain and the message cannot carry: the extra tests of a Tester with their results, and the UI evidence block when it is required. This does not end the assignment. When Orchestrator wakes you with a new token, call `pair_wait` with it. `end`: the pair needs nothing more from you.
```

  - 같은 파일, Pair roles의 "A pair message is not the final report. ..." 항목:

```text
- A pair message is not the final report. Send the final report to Orchestrator once, after the pair ends. Exception: a role whose turn ended on `end_turn` is not woken for a report; its messages and the text of its last turn are its final report.
```

  - `pair-procedure-common.md`, "Under mixed routing, record the native `completed` event ..." 문장 뒤:

```text
For a role whose last turn ended on `end_turn`, read its messages and the text of that turn as its final report, then record `completed`. DO NOT wake it for a report.
```

  - `pair-collaboration-common.md`, "`pair_send` returns `next: "wait"`, ..." 문장의 첫 문장:

```text
`pair_send` returns `next: "wait"`, `next: "end_turn"` for a native role of a fix pair on a host where roles do not wait between turns, or `next: "end"` after `escalate` and `submitted`.
```

  - `pair-trouble-common.md`, `native_absent` 행의 끝: `A role that sent its message and ended its turn on `end_turn` is not this case; the pair shows `wake_member` at its next turn.`
  - 같은 파일, "A native role that ended without a message" 문단의 끝: `When the last text of a role has the line `pair turn sent`, it has sent its message: keep that text and do nothing until `wake_member` or the end of the pair.`
  - `codex/skill/references/pair-collaboration.md`의 첫 항목 "- A native role waits with `pair_wait`."와 `wake_member` 항목:

```text
- A native role of a fix pair ends its turn when `pair_send` returns `end_turn`. A native role of a question pair waits with `pair_wait`.
```

```text
- On the attention code `wake_member`, call `attach` for that role first, then wake its ended agent with `followup_task` and give it the new token and its pair brief. Every later turn of a native role in a fix pair opens this way.
```

  - 같은 파일, standalone 역할의 시작을 적은 항목: `` `pair-open`, or `attach` for an `on-demand` role, takes its `dispatchId` before the start``를 `` `pair-open`, or `attach` for an `on-demand` role without `prepare`, takes its `dispatchId` before the start``로 바꾼다.

  공용 짝 문서의 문장에는 platform 이름을 쓰지 않는다. `tests/test_claude_payload.py`가 막는다.

- [x] **Step 4: GEN의 3과 4, 통과 확인.** 저장소의 `codex/agents/*`와 `claude/agents/*`는 바뀌지 않아야 한다.
- [x] **Step 5: 수락과 commit.** `docs(pair): Codex 역할이 차례를 마치는 규칙 반영`

**완료 기준**
- P3-T10-C2(S7): `end_turn`으로 마친 역할을 보고 때문에 깨우지 않는다는 규칙이 역할과 Orchestrator의 문장에 모두 있다.
- P3-T10-C1(S7): profile, 공용 문서, Codex 문서가 같은 행동을 말한다. 질문 짝과 Claude의 문장은 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T10-K1 | NODE-TEST `tests/node/agent-fragments.test.mjs tests/node/pair-reference.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs` |
| T10-K2 | NODE-TEST `tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T10-K3 | PINS, POLICY-CHECK, MANIFEST-CHECK |
| T10-K4 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v tests/test_harness_contract.py` |
| T10-K5 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v tests/test_claude_payload.py` |

**고정된 것:** `agent-fragments.test.mjs:68`의 `first call `pair_wait` with `waitMs: 0``(유지), golden, rendering baseline.

**멈출 조건:** 저장소의 agent 파일이 바뀌면 멈춘다.

**실행 결과:** 2027-01-01, 첫 짝 `pair-d0dca8dd6ca6`은 필수 검사에 없던 `tests/test_claude_payload.py`의 실패로 `needs_change`로 끝났다. 사용자가 계획의 변경을 승인한 뒤 짝 `pair-5f3bf7b18d25`이 첫 검증에서 통과했다. K1 101개, K2 180개, K4 34개, K5 46개 통과, K3 종료 코드 0.

---

## P3-T11 [C-2]: 65분 기다림의 문장

**조건:** T7과 함께 넣거나 함께 뺀다.

**Files**
- Modify: `shared/skill/references/pair-procedure-common.md`(`pair-status` 예시), `claude/skill/references/pair-collaboration.md`(배경 명령)
- Modify: `docs/harness-operation.md`, `docs/harness-operation-ko.md`(CLI 행)
- Fixture: `installed-layout-golden.json`, `rendering-baseline.json`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B11
- After: P3-T10(뺐으면 P3-T9)
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, golden, rendering baseline
- Serial reason: 같은 생성물

**Interfaces:** 없음.

- [x] **Step 1: 문장을 바꾼다.** 값과 설명만 바꾸는 문서 작업이라 새 실패 테스트를 두지 않는다. 예시는 `pair collaboration examples match the runtime checks`가 확인한다.
  - 예시: `{"pairIds": ["pair-0123456789ab"], "waitMs": 3900000}`. 바로 아래에 `A `pair-status` wait of the CLI lasts at most 65 minutes, which covers the longest turn. A wait through MCP keeps the platform limit.`를 더한다.
  - Claude 문서: `with `pairIds` and `waitMs: 570000` on stdin`을 `with `pairIds` and `waitMs: 3900000` on stdin`으로 바꾼다.
  - Claude 문서의 standalone 역할의 시작을 적은 항목: `` `pair-open`, or `attach` for an `on-demand` role, takes its `dispatchId` before the start``를 `` `pair-open`, or `attach` for an `on-demand` role without `prepare`, takes its `dispatchId` before the start``로 바꾼다.
  - 영어 운영 문서의 CLI 행 끝: `A `pair-status` wait can last up to 65 minutes.`
  - 한국어 운영 문서의 CLI 행 끝: `` `pair-status`는 최대 65분까지 기다릴 수 있습니다. ``
- [x] **Step 2: GEN의 3과 4, 통과 확인.**
- [x] **Step 3: 수락과 commit.** `docs(pair): 배경 기다림을 65분으로 안내`

**완료 기준**
- P3-T11-C1(S7): 배경 명령과 예시의 값이 3,900,000이다. `pair_wait`와 MCP의 한도 설명은 그대로다.

**필수 검사**

| ID | 명령 |
|---|---|
| T11-K1 | NODE-TEST `tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs` |
| T11-K2 | NODE-TEST `tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T11-K3 | PINS, MANIFEST-CHECK |
| T11-K4 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v tests/test_claude_payload.py` |

**고정된 것:** 규칙 pin RP-570은 `observe`의 `waitMs` 문장이다. 그 문장은 바꾸지 않는다.

**멈출 조건:** `observe`나 `pair_wait`의 문장까지 바꿔야 한다면 멈춘다.

**실행 결과:** 2027-01-01, 짝 `pair-06376f961a1f`이 수정 없이 첫 검증에서 통과했다. K1 76개, K2 180개, K4 46개 통과, K3 종료 코드 0. CLI는 3,900,000을 받고 3,900,001을 거절하며, MCP의 한도는 그대로다. rendering baseline은 차이가 없어 바꾸지 않았다.

---

## P3-T12 [C-3]: linked worktree 안내(RF-3)

**목표와 범위:** 제약과 대신 쓰는 절차를 실제 동작에 맞춘다(spec 5.6 RF-3, S10). C-3이 실패해도 이 작업은 아래의 다른 글로 진행한다.

**Files**
- Modify: `shared/skill/references/pair-final-stage-common.md`(linked worktree 항목), `pair-without-plan-common.md`(첫 항목)
- Test: `tests/node/cooperative-cli-examples.test.mjs`
- Fixture: `installed-layout-golden.json`, `rendering-baseline.json`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B12
- After: P3-T11(뺐으면 바로 앞 작업), P3-T8의 결과
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, golden, rendering baseline
- Serial reason: 마지막 문서 작업

**Interfaces:** 없음.

- [x] **Step 1: 실패하는 테스트.**

```js
test('the linked worktree rule also covers work without a plan', () => {
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const item = read('pair-final-stage-common.md').split('\n').find(line => line.startsWith('- In a linked worktree, ')) ?? '';
  assert.match(item, /For work without a plan, relay Implementer → task Tester → the same Reviewer yourself and put the diff in the Reviewer's brief\.$/);
  assert.match(read('pair-without-plan-common.md'), /The linked worktree condition of \[Final-stage pairs\]\(pair-final-stage-common\.md#pair-final-stage\) also applies/);
});
```

- [x] **Step 2: 실패 확인.**
- [x] **Step 3: 문장.** `pair-final-stage-common.md`의 linked worktree 항목:

```text
- In a linked worktree, `diffPath` is outside the worktree, in the repository's common Git directory. ARC opens only that review folder, read-only, to a Claude bridge Reviewer. When the path of that folder contains `[`, `]`, `{`, `}`, `*` or `?`, ARC cannot open it: DO NOT open a `review-fix` pair with a Claude bridge Reviewer there. `pair-open` does not check this. For plan work, correct the findings through the [final plan Reviewer correction loop](verification.md#final-plan-reviewer-correction-loop). For work without a plan, relay Implementer → task Tester → the same Reviewer yourself and put the diff in the Reviewer's brief.
```

`pair-without-plan-common.md`의 첫 항목 끝:

```text
The linked worktree condition of [Final-stage pairs](pair-final-stage-common.md#pair-final-stage) also applies, with its procedure for work without a plan.
```

**C-3이 실패한 경우:** 첫 항목의 지금 글은 그대로 두고 끝에 `For work without a plan, relay Implementer → task Tester → the same Reviewer yourself and put the diff in the Reviewer's brief.`만 더한다. 두 번째 문장은 같다. 테스트도 같다.

- [x] **Step 4: GEN의 3과 4, 통과 확인.**
- [x] **Step 5: 수락과 commit.** `docs(pair): linked worktree의 리뷰 안내 수정`

**완료 기준**
- P3-T12-C1(S10): 문서가 실제 동작과 같고, plan이 없는 작업의 절차가 있다.

**필수 검사**

| ID | 명령 |
|---|---|
| T12-K1 | NODE-TEST `tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/rule-pins.test.mjs` |
| T12-K2 | NODE-TEST `tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs` |
| T12-K3 | PINS, MANIFEST-CHECK |
| T12-K4 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v tests/test_claude_payload.py` |

**고정된 것:** 규칙 pin은 짝 문서를 확인하지 않는다(spec 5.1). golden과 rendering baseline은 바뀐다.

**멈출 조건:** `verification.md#final-plan-reviewer-correction-loop` link가 plan 1 뒤에 다른 주소면 멈추고 맞는 주소를 확인한다.

**실행 결과:** 2027-01-01, 짝 `pair-2e24fe76907e`이 수정 없이 첫 검증에서 통과했다. K1 77개, K2 180개, K4 46개 통과, K3 종료 코드 0. 임시 linked worktree에서 문장과 코드의 동작이 같음을 확인했다. rendering baseline은 차이가 없어 바꾸지 않았다.

---

## P3-T13: 최종 리뷰의 지적 수정

**목표와 범위:** 최종 Reviewer의 지적 FR-1(medium), FR-2(low), FR-3(low)을 고친다(spec 5.1, 5.4, 5.6 RF-2, S5). spec은 바뀌지 않는다. 최종 지적의 후속 작업이므로 task Tester 없이 Implementer → 같은 Reviewer로 확인하고, 통과할 때까지 commit하지 않는다.

**Files**
- Modify: `src/runtime/pair-relay.mts`(`attentionAfterWake`), `shared/skill/references/cooperative-cli.md`(hold 표의 `Unresolved` 줄), `shared/skill/references/coordination-common.md`(`Required references` 항목)
- Test: `tests/node/pair-relay.test.mjs`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/runtime-versions.test.mjs`(`baselineHash`)
- Fixture: `installed-layout-golden.json`. Generated: `MANIFEST.sha256`

**Parallel:**
- Batch: B13
- After: P3-T12, 최종 Tester와 최종 Reviewer의 첫 리뷰
- Paths: 위 Files
- Shared: `MANIFEST.sha256`, golden, `baselineHash`
- Serial reason: 최종 지적의 수정

**Interfaces:** 없음.

- [x] **Step 1: 실패하는 테스트.** `pair-relay.test.mjs`의 끝:

```js
test('a native Tester that first starts after a resume leaves no start request behind',async t=>{
 const record=chainFix({findings:[{id:'X2',severity:'low',verifyVia:'direct'}]});
 Object.assign(record.members[1],{route:'native',platform:'claude',tokenHash:SHA('e')});
 const f=await recordlessRelay(t,record,[done(1,['X2']),reviewed(2,'pass',{resolved:['X2']})]),{sleep}=f.ports;
 afterDelivery(f,'rev-1',()=>{f.disk.content=SHA('f');});
 assert.equal((await f.run(1)).pauseReason,'content_changed');
 await resumePair(f,'again');
 f.ports.prepareDispatch=async()=>{
  f.leases.set('test-1',{...f.leases.get('impl-1'),dispatchId:'test-1',route:'native',state:'reserved',nativeAgentId:null});
  return {decision:'allow',dispatchId:'test-1',route:'native'};
 };
 const asked=[];
 f.ports.sleep=async ms=>{
  await sleep(ms);
  asked.push((await readPairRecord(f.home,PAIR_ID)).attention);
  // The Orchestrator spawned the role and recorded observe started. It sent no attach.
  Object.assign(f.leases.get('test-1'),{state:'running',nativeAgentId:'agent-t'});
 };
 await assert.rejects(f.run(2,{beforeStep:async name=>{if(name==='wait')throw Error('tester turn');}}),/tester turn/);
 const {turn,attention}=await readPairRecord(f.home,PAIR_ID);
 assert.deepEqual(asked,[{code:'start_member',role:T,dispatchId:'test-1'}]);
 assert.deepEqual([turn.actor,turn.status,attention],[T,'active',null]);
});
```

`cooperative-cli-examples.test.mjs`의 끝:

```js
test('the unresolved hold and the bridge read limit name their procedures', () => {
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const row = read('cooperative-cli.md').split('\n').find(line => line.startsWith('| `Unresolved: <items>` |')) ?? '';
  assert.match(row, /unresolved entries \(\[Dispose of an unmatched result\]\(cooperative-cli-revision\.md#dispose-of-an-unmatched-result\)\)/);
  assert.match(read('cooperative-cli-revision.md'), /^#+ Dispose of an unmatched result$/m);
  assert.match(read('coordination-common.md'), /no read access outside the worktree, except the review folder of a Reviewer in a linked worktree under \[Final-stage pairs\]\(pair-final-stage-common\.md#pair-final-stage\)\./);
});
```

- [x] **Step 2: 실패 확인.** 첫 테스트는 마지막 비교에서 `start_member`가 남아 실패한다. 둘째 테스트는 link가 없어 실패한다.
- [x] **Step 3: 코드.** `pair-relay.mts`의 `attentionAfterWake`를 아래로 바꾼다.

```ts
 const attentionAfterWake=(role:string)=>{
  const {attention}=pair;
  const woken=attention?.code==='wake_member' && endsNativeTurn(pair,role);
  return attention?.role===role && (woken || attention.code==='start_member')?null:attention;
 };
```

- [x] **Step 4: 문장.** `cooperative-cli.md`의 `Unresolved: <items>` 줄에서 `unresolved entries`를 아래로 바꾼다.

```text
unresolved entries ([Dispose of an unmatched result](cooperative-cli-revision.md#dispose-of-an-unmatched-result))
```

`coordination-common.md`의 `a Claude bridge gets no read access outside the worktree.`를 아래로 바꾼다.

```text
a Claude bridge gets no read access outside the worktree, except the review folder of a Reviewer in a linked worktree under [Final-stage pairs](pair-final-stage-common.md#pair-final-stage).
```

- [x] **Step 5: GEN, 통과 확인.**
- [x] **Step 6: Reviewer 재확인, 수락과 commit.** `fix(pair): 최종 리뷰의 지적 세 가지 수정`

**완료 기준**
- P3-T13-C1(S5, FR-1): native 역할이 시작하면 그 역할의 `start_member`가 모든 경로에서 사라진다.
- P3-T13-C2(FR-2): `Unresolved` hold에서 처리 절차로 가는 link가 있다.
- P3-T13-C3(FR-3): 공용 문서의 읽기 제한이 linked worktree의 실제 동작과 같다.

**검사**

| ID | 명령 |
|---|---|
| T13-K1 | NODE-TEST `tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-gates.test.mjs` |
| T13-K2 | NODE-TEST `tests/node/cooperative-cli-examples.test.mjs tests/node/reference-parts.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/rule-pins.test.mjs tests/node/package-references.test.mjs tests/node/composite-instructions.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs`와 RT-PINS |
| T13-K3 | BUILD-CHECK, PINS, MANIFEST-CHECK, POLICY-CHECK |
| T13-K4 | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests` |

**고정된 것:** 규칙 pin은 바뀌지 않는다. `rendering-baseline.json`은 차이가 없을 것으로 본다. 차이가 이 작업의 문서에서 나오면 BASELINE으로 다시 만든다.

**멈출 조건:** 위 파일 밖의 변경이 필요하면 멈춘다.

**실행 결과:** 2027-01-01, review-fix 짝 `pair-516b4901c70e`에서 같은 Reviewer가 첫 확인에 통과시켰다. 지적 세 건이 해결됐고 새 지적은 없다. K1 447개, K2 423개, K4 219개 통과, K3 종료 코드 0. 새 relay 테스트는 수정 전 코드에서 `start_member`가 남아 실패했다.

---

## 최종 검증

세 plan이 모두 끝난 뒤 한 번 한다. 순서는 아래와 같다.

1. P3-T12의 수락, 기록, commit을 끝낸다.
2. 최종 Tester → 새 실패가 있으면 수정과 재검증 → 최종 Reviewer 한 명이 세 plan의 전체 변경을 본다.
3. 최종 수락과 cooperative 기록을 **재설치 전에** 끝낸다. 이 plan은 runtime hash를 바꾸므로, 재설치한 뒤에는 진행 중인 workflow가 `cooperative.versions`로 멈춘다.
4. 이 plan의 범위 밖: 열린 짝과 실행 중인 dispatch를 끝내고, 사용자 승인을 받아 재설치한다. 이어 갈 workflow가 있으면 사용자가 승인한 version-transition을 한다. 그다음 F1~F18, C-3의 마지막 확인, C-4, S14~S16의 판정이 이어진다.

**이 plan이 더하는 관련 테스트**

| 테스트 | 출처 작업 |
|---|---|
| `mcp-tools`, `mcp-management`, `mcp-auth` | T1, T5, T7 |
| `pair-service`, `pair-relay`, `pair-gates` | T2~T7 |
| `pair-reference` | T5, T9, T10 |
| `role-bridge-args`, `bridge-args-golden`, `role-bridge-run`(serial), `role-bridge-resume` | T8 |
| `cooperative-cli-examples` | T2, T7, T9~T12 |
| `agent-fragments` | T10 |
| `runtime-versions`, `runtime-assets`, `runtime-ts-contract`, `runtime-core`, `manifest`, `installed-layout-golden`, `platform-registry`, `plan`, `test-baselines` | 생성물과 목록을 바꾼 모든 작업 |
| `instruction-language`, `rule-pins`, `tests/test_harness_contract.py` | T9~T12 |
| `tests/test_claude_payload.py` | T10~T12 |

**계약과 정적 검사:** BUILD-CHECK, MANIFEST-CHECK, POLICY-CHECK, PINS, GOLDEN-DIFF, BASELINE-DIFF

**여러 작업이 함께 바꿔 다시 볼 파일:** `pair-relay.mts`(T3~T6), `pair-service.mts`(T2, T4~T7), `role-bridge.mts`(T2, T8), `tools.mts`(T1, T5), 짝 문서(T9~T12), `MANIFEST.sha256`(전부).

**전체 회귀:** 할지는 Orchestrator가 최종 Tester를 배정하기 전에 사용자에게 묻는다. 잠정 판단은 "영향이 넓음"이다. runtime 공용 module과 설치 목록이 바뀌기 때문이다. 사용자가 원하지 않으면 위 표와 검사로 대신한다.

**최종 동작 확인:** 이 단계에서는 없음. 화면 변경이 없고, 실제 짝의 동작은 재설치 뒤의 F1~F18이 확인한다.

**실행 결과:** 2027-01-01, HEAD `186a4f10`에서 사용자가 승인한 전체 회귀를 실행했다. Node 7,643개 중 실패 0(217개 건너뜀), 따로 켠 Git 통합 테스트 99개 통과(건너뛴 것 중 60개 포함), Python 219개 통과, 정적 검사 여섯 개 종료 코드 0, P2-F1~F3 통과. 최종 Reviewer의 지적 세 건은 P3-T13에서 고쳤고, 그 뒤 전체 회귀는 다시 실행하지 않았다. 확인하지 않은 것: Windows와 Linux 전용 테스트, 실제 모델과 실제 짝의 실행.

## 개정 이력

| 날짜 | 변경 | 이유 |
|---|---|---|
| 2026-12-31 | P3-T9에 platform `coordination.md` 4개, 테스트 `a conditional section holds only its condition and links`, 기준 P3-T9-C4를 더함. spec 표기를 version 4로 고치고 C-1~C-3의 통과를 적음 | `Mixed routing`을 쓰지 않는 독자가 Gemini와 Grok의 host 제한과 옛 배정 기록의 위치를 건너뛰었다. 사용자가 같은 날 승인했다 |
| 2027-01-01 | P3-T5에 `tests/node/runtime-ts-contract.test.mjs`를 더함(모듈 수 48 → 49) | 새 모듈을 세는 테스트가 파일 목록에서 빠져 있었다. 사용자가 같은 날 승인했다 |
| 2027-01-01 | P3-T10의 공용 문장 세 개에서 platform 이름을 빼고, P3-T10~T12에 `tests/test_claude_payload.py`를 더함. P3-T10과 P3-T11에서 Codex와 Claude 문서의 native 시작 문장을 `prepare` 순서에 맞추고, `pair turn sent`를 첫 줄이 아닌 줄로도 알아보게 함 | Claude용 문서에 다른 platform 이름을 막는 테스트가 실패했다. 시작 문장은 P3-T9의 새 순서와 어긋났고, routed 역할은 보고의 첫 줄에 `arc-routing rev`를 쓴다 |
| 2027-01-01 | P3-T13을 더함 | 최종 Reviewer가 지적 세 건(FR-1 medium, FR-2 low, FR-3 low)을 찾았다. 사용자가 같은 날 모두 고치도록 승인했다 |
