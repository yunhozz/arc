# ARC MCP 응답 요약·입력 안내와 읽기량 절감 구현 계획

> **For agentic workers:** ARC 역할 절차(task마다 새 Implementer → 새 Tester → Orchestrator 수용과 커밋)로 실행합니다. 단계는 체크박스(`- [ ]`)로 추적합니다.

- 상태: 사용자 승인(2026-12-17)
- 종류: Architectural plan
- 저장 경로: `docs/superpowers/plans/2026-12-17-arc-mcp-view-and-input-schema.md`
- 작업 위치: `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `fix/mcp-token-usage`
- 기준 커밋(base): `28215ce270da13f7db2d580bf90f3435c27e46ef`

**Goal:** 네 MCP 도구의 기본 응답을 줄이고, 19개 도구의 입력 필드를 도구 목록에 보여 주며, 메인 세션과 전문 역할의 읽기량과 호출 수를 줄이는 규칙을 추가한다.

**Architecture:** 런타임은 그대로 두고 MCP 서버가 결과를 받은 뒤 `proposedTransition`만 뺀다. 호출 검사용 스키마는 유지하고, `tools/list`에만 자세한 안내용 스키마를 내보낸다. 토큰 절감 규칙은 `coordination-common.md`와 공통 프로필 조각 한 곳에만 둔다.

**Tech Stack:** Node.js 22 이상, TypeScript(`src/mcp`), `node:test`, Python `unittest`(문서 계약)

**Spec:** `docs/superpowers/specs/2026-12-17-arc-mcp-view-and-input-schema-design.md`, SHA-256 `a4160edfc7106755cc1972f056f3d843e8e4f88a158472d839e5049cf52b6556`

spec은 사용자 메시지 "승인"(2026-12-17)으로 승인됐다(승인 시점 SHA-256 `d999c4432256a3b77bcb25d4d00ab30d2f033b2945cc7ae5d901f987c2dc2e5a`). 그 뒤의 차이는 다음과 같다. 앞의 세 항목은 plan 승인 요청에 첨부했고, 브랜치 이름은 사용자가 plan을 승인하면서 바꾸도록 지시했다.

| 위치 | 차이 | 이유 |
|---|---|---|
| 3행 | 상태 표기를 승인으로 바꿈 | 승인 기록 |
| 372행 | 링크 대상을 `handoff.md#instruction-fingerprint`로 바꿈 | 이전 anchor는 플랫폼별 `handoff.md`에 없어 `tests/test_harness_contract.py:750-786`에서 실패한다 |
| 12.4절 | B6 행 추가 | 위 수정의 기록 |
| 머리말과 결정 기록 | 브랜치 이름을 `fix/mcp-token-usage`로 바꿈 | 사용자 지시 |

## Global Constraints

- CLI 출력과 런타임 동작을 바꾸지 않는다.
- `src/runtime/**`, `lib/runtime/**`, `shared/skill/runtime/**`, `lib/policy/role-policy.json`, `shared/skill/references/{brainstorming,writing-plans}.md`, `tests/node/fixtures/rule-pins.json`을 바꾸지 않는다.
- spec 8절 표에 없는 파일은 바꾸지 않는다. 필요해지면 멈추고 보고한다.
- 영어 규칙과 도구 설명은 spec의 글자를 그대로 옮긴다. 기존 문장을 고치거나 지우지 않는다.
- 안내에 `oneOf`, `anyOf`, `allOf`와 조건부 스키마를 쓰지 않는다.
- 생성물은 생성 명령으로만 갱신한다. `package.json`, 의존성, 버전, `CHANGELOG*`를 바꾸지 않는다.
- 설치, push, 배포를 하지 않는다.

## Review Focus

| 입력 또는 실패 방식 | 기대하는 동작 | 확인하는 테스트(T1) |
|---|---|---|
| summary로 호출한 뒤 같은 `requestId`를 `full`로 다시 보냄 | replay hold가 오고, 저장된 결정은 `arc_status` `view: "full"`에서 볼 수 있다 | `real runtime summaries drop only the stored proposedTransition` |
| `view`를 도구 인자가 아니라 `input` 안에 넣음 | 서버가 해석하지 않고 런타임에 그대로 전달한다 | `full view returns the runtime result and view never reaches the runtime` |
| allow인데 `proposedTransition`이 null이거나 없음 | 생략했다고 표시하지 않고 `omitted: []`를 준다 | `decision summaries keep everything except a non-null allow transition` |
| `input`이 비었거나 모르는 키를 담은 HTTP 호출 | `isError`가 아니라 런타임이나 관리 모듈의 판정이 온다 | `HTTP calls pass incomplete input to the runtime`, `HTTP calls pass incomplete management input to the management module` |
| 런타임이 받는 입력을 안내가 막음(예: handoff write의 추가 키, `input` 없는 cleanup) | 안내도 허용한다 | `handoff guides match runtime decisions`, `tools/list advertises the runtime input guides` |

---

## 1. 파일 구조와 순서

| 파일 | 판정 | Task | 역할 또는 이유 |
|---|---|---|---|
| `src/mcp/tools.mts` | 변경 | T1 | `view` 정의와 요약, 런타임 도구 15개의 안내 |
| `src/mcp/management.mts` | 변경 | T1 | 관리 도구 4개의 `inputGuide` |
| `src/mcp/server.mts` | 변경 | T1 | 안내용과 검사용 스키마의 조합 |
| `lib/mcp/{tools,management,server}.mjs` | 변경(생성물) | T1 | `scripts/build-mcp.mjs` 산출물 |
| `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-management.test.mjs` | 변경 | T1 | `view`, 안내, 런타임 대조 |
| `shared/skill/references/coordination-common.md` | 변경 | T2, T3 | S1, 이어서 S4와 S5 |
| `docs/harness-operation.md`, `docs/harness-operation-ko.md` | 변경 | T2 | CLI 사용 조건 |
| `lib/prompts/agent-fragments.json` | 변경 | T3 | 전문 역할의 읽기 기준 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(생성물) | T2, T3 | 설치 문서와 프로필의 해시. T1은 홈에 설치되는 파일을 바꾸지 않으므로 무변경 |
| `tests/node/plan.test.mjs` | 변경(측정값 8개) | T2, T3 | 렌더링 해시. T1은 렌더링을 바꾸지 않으므로 무변경 |
| `MANIFEST.sha256` | 변경(생성물) | T1, T2, T3 | 패키지 파일의 해시 |
| `src/mcp/fastmcp.d.mts` | 무변경 | — | `'~standard': object` 타입으로 조합할 수 있음 |
| `src/mcp/{activity,config,status-client}.mts`, 그 밖의 `lib/mcp/*` | 무변경 | — | 스키마와 요약에 관여하지 않음 |
| `vendor/fastmcp/**`, `lib/management/**`, `lib/watch/**` | 무변경 | — | 기존 어댑터와 판정에 맞춤 |
| `tests/node/agent-fragments.test.mjs` | 무변경 | — | 조각 29개와 대상별 개수가 그대로임(`:45-47`) |
| 4개 플랫폼의 템플릿, `SKILL.md`, `coordination.md` | 무변경 | — | 조각과 공유 절을 이미 참조함 |
| spec 8절의 나머지 무변경 파일 | 무변경 | — | spec 8절의 이유와 같음 |

계약은 spec 8절 467~471행을 따른다. 네 도구의 인자와 기본 응답, `tools/list`의 `input` 안내만 바뀐다. `arc_status`, 나머지 15개 도구의 응답, MCP `input` 검사, CLI 출력, 런타임 판정, 저장 형식은 바뀌지 않는다.

**순서:** T1 → T2 → T3. 세 task가 모두 `MANIFEST.sha256`을 바꾸고, T2와 T3은 같은 문서와 고정값을 바꾸므로 앞 task의 커밋 뒤에 다음 task를 시작한다.

## 2. 공통 절차

- 문서 커밋은 계획 승인 뒤 Orchestrator가 먼저 만든다.
- task마다 새 Implementer와 새 Tester(`mode: task`)를 배정한다. 둘 다 Git 상태를 바꾸지 않는다. Orchestrator가 수용한 뒤 task마다 커밋 하나를 만든다.
- Tester는 codex bridge로 실행되며 작업 트리에 쓰지 않는다. Tester가 실행되는 동안 아무도 그 작업 트리를 바꾸지 않는다.
- 명령은 저장소 루트에서 실행한다. `$TMP`는 brief가 정한 작업 트리 밖의 임시 폴더다. 테스트 로그도 여기에 둔다.
- 생성물을 갱신한 뒤에 테스트한다. 순서가 바뀌면 payload 검증이 해시 불일치로 실패한다.
- 샌드박스가 `127.0.0.1` 연결, 자식 프로세스, 임시 폴더 쓰기를 막으면 우회하지 않고 "환경 차단"으로 보고한다. `build/native`가 없는 경우도 같다.
- 실패가 나오면 base와 비교해 분류한다. Python 테스트에는 과거 기록상 기존 실패가 있다.

### 2.1 크기 측정 도구

`$TMP/measure.mjs`로 저장한다. 저장소에는 넣지 않는다. 절차는 spec 6.5를 따른다.

```js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root = path.resolve(process.argv[2]);
const load = file => import(pathToFileURL(path.join(root, file)).href);
const {startArcMcpServer} = await load('lib/mcp/server.mjs');
const {createToken} = await load('lib/mcp/config.mjs');
const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-measure-'));
const token = createToken();
const server = await startArcMcpServer({userHome, token, config: {
  schema: 1, enabled: true, port: 0, packageVersion: '0.8.2', homes: {claude: userHome}, env: {},
}});
try {
  const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
  });
  const text = await response.text();
  const message = JSON.parse(response.headers.get('content-type').startsWith('text/event-stream')
    ? text.split('\n').find(line => line.startsWith('data: ')).slice(6) : text);
  const tools = message.result.tools.map(({name, description, inputSchema}) => ({name, description, inputSchema}));
  const bare = tools.map(tool => tool.inputSchema.properties.input
    ? {...tool, inputSchema: {...tool.inputSchema, properties: {...tool.inputSchema.properties, input: {type: 'object'}}}} : tool);
  const size = value => JSON.stringify(value).length;
  console.log(JSON.stringify({count: tools.length, total: size(tools), withoutInputGuides: size(bare),
    perTool: Object.fromEntries(tools.map((tool, index) => [tool.name, {total: size(tool), withoutInputGuide: size(bare[index])}]))}, null, 2));
} finally {
  await server.close();
  fs.rmSync(userHome, {recursive: true, force: true});
}
```

base는 현재 작업 트리를 바꾸지 않고 다시 만든다.

```bash
mkdir -p "$TMP/base" && git archive 28215ce270da13f7db2d580bf90f3435c27e46ef lib/mcp vendor/fastmcp package.json | tar -x -C "$TMP/base"
node "$TMP/measure.mjs" "$TMP/base"   # L0 = total, 기대값 6724
node "$TMP/measure.mjs" .             # L2 = total, L1 = withoutInputGuides
```

### 2.2 문안 대조 도구

`$TMP/check-text.mjs`로 저장한다. spec의 인용문이 대상에 정확히 한 번 있으면 `1`을 출력하고 성공한다.

```js
import fs from 'node:fs';
const [spec, target, first, last, fragment] = process.argv.slice(2);
const quoted = fs.readFileSync(spec, 'utf8').split('\n').slice(first - 1, last).map(line => line.replace(/^> ?/, '')).join('\n');
const source = fs.readFileSync(target, 'utf8');
const text = fragment ? JSON.parse(source).fragments.find(item => item.id === fragment).text : source;
const count = text.split(quoted).length - 1;
console.log(count);
process.exitCode = count === 1 ? 0 : 1;
```

---

## 3. Task

### Task T1: 네 도구의 `view`와 19개 도구의 입력 안내

**목표:** spec 5절(S2)과 6절(S3)을 구현한다.

**선행:** 문서 커밋

**Files:**
- Modify: `src/mcp/tools.mts`, `src/mcp/management.mts`, `src/mcp/server.mts`
- Generated: `lib/mcp/tools.mjs`, `lib/mcp/management.mjs`, `lib/mcp/server.mjs`, `MANIFEST.sha256`
- Test: `tests/node/mcp-tools.test.mjs`, `tests/node/mcp-management.test.mjs`

**Interfaces:**
- Consumes: 기존 `defineTool`, `toolInputSchema`, `summarizeStatus`, `cliResult`, `isRecord`(`src/mcp/tools.mts`), `jsonSchemaAdapter`
- Produces(`src/mcp/tools.mts`):

```ts
export interface InputGuide {
  readonly type: 'object';
  readonly additionalProperties?: false;
  readonly required?: readonly string[];
  readonly properties: Readonly<Record<string, object>>;
}
export function inputGuide(required: Record<string, object>, optional?: Record<string, object>,
  options?: {open?: boolean}): InputGuide;
export const PLATFORM_FIELD: {readonly enum: readonly Platform[]};
export const INPUT_GUIDES: Readonly<Record<string, InputGuide>>;
export function guideSchema<T extends {properties: object}>(check: T, input: InputGuide | undefined): T;
export function toolGuideSchema(tool: ToolDefinition): ReturnType<typeof toolInputSchema>;
export function summarizeDecision(result: Record<string, unknown>): Record<string, unknown>;
```

- Produces(`src/mcp/management.mts`): `ManagementTool`에 `readonly inputGuide: InputGuide` 추가
- T2와 T3은 이 task의 코드를 쓰지 않는다.

**이 변경을 고정하는 곳**

| 소비자 | 근거 | 처리 |
|---|---|---|
| `mcp-tools.test.mjs:106-109` | `view`가 `arc_status`에만 있음을 고정 | 기대값 변경 |
| `mcp-tools.test.mjs:173-212` | 다른 도구의 `view` 거부, 검사 실패 문구 | `arc_init` 거부를 유지하고 나머지 도구로 넓힘 |
| `mcp-tools.test.mjs:214-372` | 도구별 CLI 대조 | 네 도구를 `view: "full"`로 호출 |
| `mcp-management.test.mjs:245-261`, `:597-600` | 검사용 `inputSchema`를 고정 | 기존 단언 유지 |
| `mcp-auth.test.mjs:74` | `tools/list`의 도구 수 | 무변경, 실행 |
| `platform-registry.test.mjs:24-45`, `hardcoding-residual.test.mjs:129-139` | 생성된 `lib/mcp`의 플랫폼 하드코딩 검사 | 무변경, 실행. 플랫폼 enum은 `PLATFORMS`에서 만든다 |
| `lib/mcp/*.mjs`, `MANIFEST.sha256` | 생성물과 해시 | 생성 명령으로 갱신 |

#### 단계

- [x] **Step 1: L0를 측정한다.** 2.1의 base 명령을 실행한다. Expected: `count` 20, `total` 6724. 다르면 원인을 밝히고 두 값을 모두 보고한다.

- [x] **Step 2: `view`의 실패하는 테스트를 쓴다.** 대상은 `tests/node/mcp-tools.test.mjs`다.

기존 스키마 테스트의 마지막 반복문을 다음으로 바꾼다.

```js
const viewTools = ['arc_status', 'arc_prepare', 'arc_result', 'arc_reconcile', 'arc_record'];
const decisionTools = viewTools.slice(1);

for (const name of toolNames) {
  assert.equal(schema(name).additionalProperties, false, name);
  assert.deepEqual(schema(name).properties.view, viewTools.includes(name) ? {enum: ['summary', 'full']} : undefined, name);
  if (name !== 'arc_status') assert.deepEqual(schema(name).properties.input, {type: 'object'}, name);
}
```

런타임을 stub으로 바꾼 테스트 두 개를 추가한다. 두 테스트 모두 `decisionTools`의 네 도구를 각각 확인한다.

`decision summaries keep everything except a non-null allow transition`:

```js
const base = {ruleIds: ['r'], workflowId: 'w1', requestId: 'q', revision: 5, persisted: true, requiredEvidence: [], nextActions: []};
const omittedTransitions = [
  {intent: {requestId: 'q'}},
  {observation: {head: 'a'.repeat(40)}, commit: {taskId: 'T1'}, result: {status: 'succeeded'}},
  {task: {id: 'T1'}},
  {plannerLedger: {stages: []}},
];
const kept = [
  [3, {...base, decision: 'hold', proposedTransition: {check: {status: 'failed'}, findings: [], result: {status: 'succeeded'}}}],
  [3, {...base, decision: 'hold', proposedTransition: {observation: {head: 'b'.repeat(40)}, result: {status: 'mismatch'}}}],
  [3, {...base, decision: 'hold', proposedTransition: {plannerLedger: {stages: []}, recordUncertainty: true}}],
  [3, {...base, decision: 'hold', ruleIds: ['cooperative.replay'], replayed: true, proposedTransition: null}],
  [2, {...base, decision: 'deny', proposedTransition: {reason: 'x'}}],
  [0, {...base, decision: 'allow', proposedTransition: null}],
  [0, {...base, decision: 'allow'}],
  [1, {decision: 'hold', ruleIds: ['cooperative.error'], error: 'x'}],
];
// 생략: {...base, decision: 'allow', view: 'summary', omitted: ['proposedTransition']}
// 유지: {...원래 결과, view: 'summary', omitted: []}, exitCode는 그대로
```

각 경우를 `view` 생략과 `view: 'summary'`로 호출해 같은 결과를 `assert.deepEqual`로 확인한다.

`full view returns the runtime result and view never reaches the runtime`: `view: 'full'`의 `result`가 원래 결과와 `deepEqual`이고, 런타임 인자에 `view`가 없으며, `io.input === JSON.stringify(input)`인지 본다. `input: {view: 'full'}`이고 도구 인자 `view`가 없으면 `io.input`은 `{"view":"full"}`이고 응답은 summary여야 한다.

- [x] **Step 3: 실제 런타임으로 확인하는 테스트를 쓴다.**

  1. 기존 CLI 대조 테스트(`:214`)의 `mcpCall`이 `decisionTools`에는 `view: 'full'`을 더해 보내게 한다. 비교 단언은 그대로 둔다.
  2. `real runtime summaries drop only the stored proposedTransition`을 추가한다. `fixture(t)`의 handler를 쓰고, 호출 순서와 입력 모양은 `:283-311`을 따른다. `requiredChecks`는 두 개다.

| 순서 | 호출 | 확인 |
|---|---|---|
| 1 | `arc_record` 승인 기록 | allow, `proposedTransition: null`, `omitted: []` |
| 2 | `arc_record` task 등록 | allow, `omitted: ['proposedTransition']` |
| 3 | `arc_prepare` 첫 번째 check, 이어서 `verdict: 'proven'`인 `arc_result` | 둘 다 allow이고 생략됨 |
| 4 | `arc_prepare` 두 번째 check, 이어서 `verdict: 'unmet'`인 `arc_reconcile` | 조정 결과가 hold이고 `proposedTransition.check.status`가 `failed`로 남음 |
| 5 | 3의 prepare와 같은 요청을 `view: 'full'`로 다시 보냄 | hold, `ruleIds: ['cooperative.replay']` |

2~4의 각 응답은 `arc_status` `view: 'full'`의 `state.requests[].decision`과 비교한다. allow는 저장된 결정에서 `proposedTransition`을 빼고 `view`와 `omitted`를 더한 값, hold는 저장된 결정에 `view`와 `omitted: []`만 더한 값이어야 한다.

- [x] **Step 4: 런타임 도구의 안내 테스트를 쓴다.** `mcp-tools.test.mjs`의 HTTP `request` 함수를 파일 수준 보조 함수로 옮겨 함께 쓴다.

| 테스트 이름 | 단언 |
|---|---|
| `tools/list advertises the runtime input guides` | HTTP `tools/list`에서 런타임 도구 15개의 `input`이 테스트 안의 상수 `EXPECTED_GUIDES`와 `deepEqual`이다. 상수는 spec 6.3과 6.4의 값을 직접 적으며 `INPUT_GUIDES`를 가져오지 않는다. 네 도구의 설명은 spec 5.5의 첫 문장과 공통 문장(179행)을 공백 하나로 이은 값과 같다. `arc_cleanup_dispatches`의 최상위 `required`에는 `input`이 없다 |
| `HTTP calls pass incomplete input to the runtime` | 런타임 도구 15개에 `input: {}`와 `input: {bogusKey: 1}`을 보내면 `isError`가 false이고 stub 런타임이 같은 JSON을 받는다. `input: 'x'`는 `isError: true`다 |
| `MCP advertises the status view and rejects view on other tools`(기존) | `view`가 없는 런타임 도구 11개와 관리 도구 4개가 `view`를 거부하고, 5개 도구가 `view: 'unknown'`을 거부한다 |
| `workflow guides match validateCooperativeCommand` | 5개 명령의 유효한 예는 통과한다. 필수 키를 하나씩 빼거나 `bogusKey`를 더하면 던진다. 선택 키와 안내의 각 enum 값은 통과한다. `requestId` 128자는 통과하고 129자는 던진다. `expectedRevision` 0은 통과하고 -1은 던진다 |
| `workflow guide values match runtime decisions` | 임시 저장소에서 확인한다. `arc_init`의 `mode: 'no-plan'`은 `cooperative.unsupported`다. `plan`으로 초기화한 뒤 안내의 각 `operation`은 `cooperative.unsupported`가 아니고 `bogus`는 `cooperative.unsupported`다. 오래된 리비전도 같은 규칙으로 hold되므로(`cooperative.mts:79`) 호출마다 현재 `revision`을 쓴다 |
| `routing guides match runtime key checks` | spec 6.6의 방법으로 7개 명령을 확인한다. 빈 객체에서 `expected: 'required key'`인 필드가 안내의 `required`와 같다. 안내의 키를 하나씩 보내면 `key not accepted by this command`가 없고 `bogusKey`에는 있다 |
| `routing guide values match runtime checks` | `executionEnvironment`의 enum이 `DEFAULT_PLATFORM_REGISTRY`의 실행 환경 전체와 같다. `arc_prepare_dispatch`는 `taskId`를 빼고 `role`, `mode`, `finalScope`의 허용 값과 `bogus`를 비교한다. `arc_observe`는 `dispatchId`를 빼고 `waitMs` 0·600000·-1·600001, `event`의 허용 값과 `bogus`, `nativeAgentId` 256·257자를 비교한다. 해당 필드의 문제만 본다 |
| `cleanup guide matches the runtime decision` | 임시 HOME에서 유효한 `dispatches` 1개와 20개는 `invalid_request`가 아니다. 0개, 21개, 필수 키 누락, 모르는 키는 `invalid_request`다 |
| `handoff guides match runtime decisions` | 임시 저장소에서 확인한다. write는 추가 키가 있어도 allow이고 `content` 누락이나 빈 값은 실패한다. save-revision은 필수 키 누락과 추가 키에서 `Expected sourcePath, contentHash and name strings`로 실패한다 |

- [x] **Step 5: 관리 도구의 안내 테스트를 쓴다.** 대상은 `tests/node/mcp-management.test.mjs`다.

| 테스트 이름 | 단언 |
|---|---|
| `tools/list advertises the management input guides` | 4개 도구의 `input`이 spec 6.4의 관리 도구 표를 직접 적은 상수와 같다. 설명은 base와 같은 문자열이다 |
| `HTTP calls pass incomplete management input to the management module` | `arc_watch_events`의 `{bogusKey: 1}`은 `exitCode: 2`와 `invalid_request`, `arc_configure_preview`와 `arc_configure_apply`의 `{}`는 `configure_input_invalid`다. `isError`는 false다 |
| `management guides match input validators` | `validateConfigureInput`, `validateWatchInput`, `systemStatus`로 필수 키, 선택 키, 모르는 키, enum을 비교한다. `tail`은 0과 200이 통과하고 -1과 201이 거부된다. `hosts`는 1개가 통과하고 0개가 거부된다. 모르는 플랫폼은 `watchSnapshot`이 `invalid_request`로 거부한다 |

- [x] **Step 6: RED를 확인한다.**

Run: `ARC_MCP_SYSTEM=off node --test --test-reporter=tap tests/node/mcp-tools.test.mjs tests/node/mcp-management.test.mjs > "$TMP/t1-red.tap" 2>&1`

Expected: 새 테스트와 기대값을 바꾼 테스트가 `view` 거부, 안내 불일치, 없는 export 때문에 실패한다. `TOOLS`와 무관한 기존 테스트는 통과한다.

- [x] **Step 7: `src/mcp/tools.mts`를 구현한다.**

  1. `ToolDefinition`에 `readonly view: boolean`을 더하고 `defineTool`이 `view = false`를 받게 한다. `arc_status`와 네 도구에 `view: true`를 준다. `toolInputSchema`는 도구 이름 대신 `tool.view`를 본다.
  2. 네 도구의 설명을 spec 5.5의 표와 179행 그대로 넣는다. 공통 문장은 상수 하나로 둔다.
  3. `inputGuide`는 `properties`를 필수, 선택 순서로 만들고 `open`이 아니면 `additionalProperties: false`를 넣는다. 필수가 없으면 `required` 키를 만들지 않는다.
  4. `INPUT_GUIDES`에 15개 도구를 spec 6.3과 6.4의 순서와 값으로 적는다. `description`도 spec 글자 그대로다. 문자열 배열의 항목은 `{type: 'string'}`이다.
  5. `guideSchema`는 `properties.input`만 바꾼 사본을 만든다. 안내가 없으면 원래 스키마를 돌려준다.
  6. `summarizeDecision`은 spec 5.2의 두 summary 행을 구현한다. 입력 객체를 바꾸지 않는다.
  7. `execute`의 마지막 부분은 다음과 같다. 서버가 직접 만든 deny와 `serverError`에는 적용하지 않는다.

```ts
if (!result) return serverFailure('runtime_output_invalid', 'Expected one JSON object line from the ARC runtime.');
if (!tool.view || params.view === 'full') return cliResult(exitCode, result);
return cliResult(exitCode, toolName === 'arc_status' ? summarizeStatus(result) : summarizeDecision(result));
```

- [x] **Step 8: `src/mcp/management.mts`를 구현한다.** 도구마다 `inputGuide`를 spec 6.4의 관리 도구 표대로 더한다. `description`과 `inputSchema`는 바꾸지 않는다.

- [x] **Step 9: `src/mcp/server.mts`를 구현한다.** spec 6.1의 `toolParameters(check, guide)`를 그대로 더한다. `registered`의 각 항목에 `guide`를 넣고(`toolGuideSchema(tool)` 또는 `guideSchema(tool.inputSchema, tool.inputGuide)`) `parameters: toolParameters(tool.schema, tool.guide)`로 등록한다.

- [x] **Step 10: 생성물을 갱신한다.**

```bash
node scripts/build-mcp.mjs
node scripts/update-manifest.mjs
```

Expected: 생성물 중 `lib/mcp/{tools,management,server}.mjs`와 `MANIFEST.sha256`만 바뀐다.

- [x] **Step 11: GREEN을 확인한다.** 아래 검사를 모두 실행한다. Expected: 모두 통과한다.

- [x] **Step 12: 크기를 측정해 보고한다.** 2.1의 두 번째 명령을 실행한다. L0, L1, L2, `view` 몫(L1 - L0), 입력 안내 몫(L2 - L1), 도구별 증가량을 보고한다.

**관련 검사(Implementer와 Tester):**

| 명령 | 이유 |
|---|---|
| `ARC_MCP_SYSTEM=off node --test --test-reporter=tap tests/node/mcp-tools.test.mjs tests/node/mcp-management.test.mjs tests/node/mcp-auth.test.mjs tests/node/mcp-server-process.test.mjs tests/node/manifest.test.mjs` | spec 9절의 T1 목록 |
| `ARC_MCP_SYSTEM=off node --test --test-reporter=tap tests/node/mcp-activity.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-watch.test.mjs tests/node/mcp-lifecycle.test.mjs` | 바뀐 `server.mjs`, `tools.mjs`, `management.mjs`를 직접 가져옴 |
| `node --test --test-reporter=tap tests/node/platform-registry.test.mjs tests/node/hardcoding-residual.test.mjs` | 생성된 `lib/mcp`를 데이터로 읽음 |
| `node scripts/build-mcp.mjs --check` | 원본과 생성물의 일치 |
| `node scripts/update-manifest.mjs --check` | `npm run check:manifest`가 감싸는 명령 |
| 2.1의 측정 | AC-9 |
| `git diff --name-only 28215ce270da13f7db2d580bf90f3435c27e46ef` | AC-10. 금지 경로가 없어야 함 |

**기준:** AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, 그리고 T1의 생성물에 대한 AC-13

**수용 전 Tester 증거:** 명령별 종료 코드와 로그 경로, 실패한 테스트 이름, 측정값, 바뀐 파일 목록

**보류 조건:**
- 안내와 런타임 판정이 다르면 멈춘다. 런타임을 고치거나 테스트를 느슨하게 하지 않는다.
- `fastmcp.d.mts`, `vendor/**`, `lib/management/**`, `lib/watch/**`를 바꿔야 하면 멈춘다.
- L0이 6724가 아니면 원인을 보고할 때까지 AC-9를 보류한다.
- HTTP 검사가 환경에 막히면 AC-6과 AC-8은 미검증이다.

**커밋 메시지:** `feat(mcp): 네 도구의 view와 19개 도구의 입력 안내 추가`

**진행 기록(2026-12-17):** 독립 Tester가 필수 테스트 319개와 생성물 검사의 통과를 확인했고, Orchestrator가 남은 런타임 값 범위와 기존 단언의 이동 위치를 코드로 확인했습니다. 크기는 L0 6,724, L1 7,870, L2 14,952자이며 `view` 몫은 1,146자, 입력 안내 몫은 7,082자입니다. `arc_handoff_record_write`의 안내만 `type: ['object']`로 적었습니다. fastmcp가 `properties` 있는 중첩 `type: 'object'`를 닫아 추가 키 허용이 사라지기 때문이며 뜻은 같습니다. 모르는 `operation`은 `ruleIds` 대신 `Unsupported verification operation` 이유로 구분했습니다. 인자 없는 `assign-agent`도 같은 `ruleIds`를 내기 때문입니다.

---

### Task T2: 큰 상태 동시 조회의 CLI 예외

**목표:** spec 4절(S1)을 문서에 넣는다.

**선행:** T1의 수용과 커밋. `MANIFEST.sha256`이 겹친다.

**Files:**
- Modify: `shared/skill/references/coordination-common.md:112`, `docs/harness-operation.md:151`, `docs/harness-operation-ko.md:151`
- Modify(측정값): `tests/node/plan.test.mjs:227-236`
- Generated: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Interfaces:**
- Consumes: 없음
- Produces: 규칙 1의 새 문장. T3은 같은 파일의 다른 위치를 바꾼다.

**이 변경을 고정하는 곳**

| 소비자 | 근거 | 처리 |
|---|---|---|
| `rule-pins.json:14932` | `:110`의 "rules 1 and 2 are its only exceptions" 문장을 고정 | 무변경, 통과해야 함 |
| `installed-layout-golden.json` | 16개 조합의 `coordination-common.md` 해시 | `--write`로 갱신 |
| `plan.test.mjs:227-249` | codex와 claude의 설치 문서를 포함한 해시 8개 | 실패한 테스트의 actual 값으로 갱신 |
| `instruction-language`, `instruction-layout`, `composite-instructions`, Python 문서 계약 테스트 | 합쳐진 `coordination` 문서를 읽음 | 무변경, 실행 |
| `MANIFEST.sha256:267` | 공유 문서의 해시 | 생성 명령으로 갱신. `docs/harness-operation*.md`는 목록에 없음 |

**TDD 예외:** 문서 문안만 바꾸므로 새 테스트를 만들지 않는다. spec 8절은 `rule-pins.json`을 무변경으로 정했다. 대신 2.2의 도구로 편집 전 실패와 편집 후 성공을 확인한다.

- [x] **Step 1: 편집 전 상태를 확인한다.**

```bash
SPEC=docs/superpowers/specs/2026-12-17-arc-mcp-view-and-input-schema-design.md
node "$TMP/check-text.mjs" "$SPEC" shared/skill/references/coordination-common.md 85 85
node "$TMP/check-text.mjs" "$SPEC" docs/harness-operation.md 94 94
node "$TMP/check-text.mjs" "$SPEC" docs/harness-operation-ko.md 98 98
```

Expected: 세 명령 모두 `0`을 출력하고 실패한다.

- [x] **Step 2: 문안을 붙인다.** 세 위치 모두 기존 문단 끝에 공백 하나를 두고 spec 85행, 94행, 98행의 인용문을 붙인다. 줄을 나누지 않는다.

- [x] **Step 3: 편집 후 상태를 확인한다.** Step 1의 명령이 모두 `1`을 출력해야 한다. 이어서 지운 단어가 없는지 본다.

```bash
git diff --word-diff=porcelain -- shared/skill/references/coordination-common.md docs/harness-operation.md docs/harness-operation-ko.md | grep -E '^-[^-]'
```

Expected: 출력이 없다.

- [x] **Step 4: 생성물과 고정값을 갱신한다.**

```bash
node tests/node/fixtures/installed-layout.mjs --diff
node tests/node/fixtures/installed-layout.mjs --write
node scripts/update-manifest.mjs
node --test --test-reporter=tap tests/node/plan.test.mjs
```

Expected: `--diff`는 16개 조합의 `skills/arc/references/coordination-common.md`만 `~`로 보여 준다. 다른 줄이 있으면 `--write`를 실행하지 않고 멈춘다. `plan.test.mjs`에서는 `preserves public rendering baseline` 8개만 실패해야 한다.

- [ ] **Step 5: `renderingBaseline` 8개를 각 실패의 actual 값으로 바꾼다.** 키와 다른 코드는 바꾸지 않는다.

- [x] **Step 6: 아래 검사를 모두 실행한다.** Expected: 모두 통과한다.

**관련 검사(Implementer와 Tester):**

| 명령 | 이유 |
|---|---|
| `node --test --test-reporter=tap tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs` | spec 9절의 T2 목록 |
| `node --test --test-reporter=tap tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs` | 합쳐진 `coordination` 문서를 읽음 |
| `python3 -B -m unittest discover -s tests -p 'test_arc_policy.py'` | `coordination` 절의 문구 검사 |
| `python3 -B -m unittest discover -s tests -p 'test_claude_payload.py'` | 합쳐진 `coordination` 문서 검사 |
| `python3 -B -m unittest discover -s tests -p 'test_harness_contract.py'` | 공유 문서의 링크 검사 |
| `node scripts/update-manifest.mjs --check` | 해시 일치 |
| Step 1과 Step 3의 문안 확인 | AC-1, AC-12 |
| `git diff --name-only 28215ce270da13f7db2d580bf90f3435c27e46ef` | AC-10 |

**기준:** AC-1, AC-10, AC-12, 그리고 T2의 생성물과 고정값에 대한 AC-13

**수용 전 Tester 증거:** 명령별 종료 코드와 로그 경로, 문안 확인 결과, golden에서 바뀐 이름, 바뀐 파일 목록

**보류 조건:**
- 기존 `rule-pins`가 실패하면 fixture를 바꾸지 않고 멈춘다.
- `--diff`나 `plan.test.mjs`에서 예상 밖의 변화가 나오면 멈춘다.

**커밋 메시지:** `docs(mcp): 큰 상태를 동시에 조회할 때의 CLI 예외 추가`

**진행 기록(2026-12-17):** 독립 Tester가 Node 테스트 267개, Python 테스트 196개, 문안 대조의 통과를 확인했습니다. Step 5는 하지 않았습니다. `plan.test.mjs:9`의 `payload()`는 `coordination-common.md`를 넣지 않아 `renderingBaseline` 8개가 바뀌지 않았고, Step 4의 "8개 실패" 예상이 틀렸습니다. 그래서 `plan.test.mjs`는 무변경입니다. 이 해시는 `agent-fragments.json`을 읽으므로 T3에서는 바뀔 수 있습니다.

---

### Task T3: 읽기 기준과 문맥 비용 규칙

**목표:** spec 7절(S4)과 7A절(S5)을 문서와 공통 프로필 조각에 넣는다.

**선행:** T2의 수용과 커밋

**Files:**
- Modify: `shared/skill/references/coordination-common.md`(brief 목록 `:75-81`의 끝과 그 다음, `:83`의 anchor 앞)
- Modify: `lib/prompts/agent-fragments.json:9-10`(`common.specialist-basics`)
- Modify(측정값): `tests/node/plan.test.mjs:227-236`
- Generated: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Interfaces:**
- Consumes: T2가 커밋한 `coordination-common.md`, golden, `renderingBaseline`
- Produces: 없음

**이 변경을 고정하는 곳**

| 소비자 | 근거 | 처리 |
|---|---|---|
| `agent-fragments.test.mjs:38-63` | 조각 29개, 대상 24개, 프로필마다 조각이 한 번씩 있음 | 무변경, 실행. AC-11의 근거 |
| `rule-pins.test.mjs`, `run-mode-contract.test.mjs:51`, `test-scope-contract.test.mjs:77` | 조각 파일을 읽음 | 무변경, 실행 |
| `test_arc_policy.py:411`, `test_claude_payload.py:73`, `test_harness_contract.py:407` | 조각 파일로 프로필을 렌더링 | 무변경, 실행 |
| `test_harness_contract.py:750-786` | 새 링크를 4개 플랫폼에서 확인 | spec 372행의 링크로 통과 |
| `installed-layout-golden.json`, `plan.test.mjs`의 8개 값, `MANIFEST.sha256:162,267` | 문서와 프로필의 해시 | 생성 명령과 actual 값으로 갱신 |

**TDD 예외:** T2와 같다. 새 문장은 spec J19에 따라 `rule-pins.json`에 등록하지 않는다. 프로필 24개의 포함 여부는 기존 `agent-fragments.test.mjs`가 확인한다.

- [x] **Step 1: 편집 전 상태를 확인한다.**

```bash
SPEC=docs/superpowers/specs/2026-12-17-arc-mcp-view-and-input-schema-design.md
COMMON=shared/skill/references/coordination-common.md
node "$TMP/check-text.mjs" "$SPEC" "$COMMON" 365 365
node "$TMP/check-text.mjs" "$SPEC" "$COMMON" 369 373
node "$TMP/check-text.mjs" "$SPEC" "$COMMON" 407 410
node "$TMP/check-text.mjs" "$SPEC" lib/prompts/agent-fragments.json 379 379 common.specialist-basics
```

Expected: 네 명령 모두 `0`을 출력하고 실패한다.

- [x] **Step 2: `coordination-common.md`에 문안을 넣는다.** 순서는 다음과 같고 heading과 anchor는 만들지 않는다.

  1. brief 목록의 마지막 항목(`A bridge Tester brief carries ...`) 바로 다음 줄에 spec 365행의 항목
  2. 빈 줄 뒤에 spec 369~373행
  3. 빈 줄 뒤에 spec 407~410행
  4. 빈 줄 뒤에 기존 `<a id="coordination-context-discipline-and-handoffs-2"></a>`

- [x] **Step 3: 공통 조각에 항목을 더한다.** `common.specialist-basics`의 `text` 끝에 `\n`과 spec 379행의 항목을 붙인다. 파일의 들여쓰기와 다른 조각은 그대로 둔다.

- [x] **Step 4: 편집 후 상태를 확인한다.** Step 1의 명령이 모두 `1`을 출력해야 한다. 이어서 추가만 했는지 본다.

```bash
git diff --word-diff=porcelain -- shared/skill/references/coordination-common.md | grep -E '^-[^-]'
git show HEAD:lib/prompts/agent-fragments.json > "$TMP/fragments-before.json"
node --input-type=module -e '
import fs from "node:fs"; import assert from "node:assert/strict";
const [before, after] = process.argv.slice(1).map(file => JSON.parse(fs.readFileSync(file, "utf8")));
const id = "common.specialist-basics", text = value => value.fragments.find(item => item.id === id).text;
assert.ok(text(after).startsWith(text(before) + "\n- "));
after.fragments.find(item => item.id === id).text = text(before);
assert.deepEqual(after, before);
' "$TMP/fragments-before.json" lib/prompts/agent-fragments.json
```

Expected: 첫 명령은 출력이 없고 마지막 명령은 성공한다.

- [x] **Step 5: 생성물과 고정값을 갱신한다.** T2의 Step 4와 Step 5를 같은 순서로 한다.

Expected: `--diff`에는 16개 조합의 `skills/arc/references/coordination-common.md`와 `write` 조합 8개의 `agents/arc-*`만 나온다. `plan.test.mjs`에서는 baseline 8개만 실패한 뒤 새 값으로 통과한다.

- [x] **Step 6: 실제 증가량을 잰다.** spec 7.5의 요구다. base와 현재의 `coordination-common.md`와 `common.specialist-basics` 글자 수 차이를 보고한다. 기준값으로 쓰지 않는다.

- [x] **Step 7: 아래 검사를 모두 실행한다.** Expected: 모두 통과한다.

**관련 검사(Implementer와 Tester):**

| 명령 | 이유 |
|---|---|
| `node --test --test-reporter=tap tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs tests/node/agent-fragments.test.mjs tests/node/run-mode-contract.test.mjs tests/node/test-scope-contract.test.mjs` | spec 9절의 T3 목록 |
| `node --test --test-reporter=tap tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs` | 합쳐진 `coordination` 문서를 읽음 |
| `python3 -B -m unittest discover -s tests -p 'test_arc_policy.py'` | 조각 파일과 `coordination` 문구 검사 |
| `python3 -B -m unittest discover -s tests -p 'test_claude_payload.py'` | 조각 렌더링 검사 |
| `python3 -B -m unittest discover -s tests -p 'test_harness_contract.py'` | 조각 렌더링과 새 링크 검사 |
| `node scripts/update-manifest.mjs --check` | 해시 일치 |
| Step 1과 Step 4의 문안 확인 | AC-11, AC-12 |
| `git diff --name-only 28215ce270da13f7db2d580bf90f3435c27e46ef` | AC-10 |

**기준:** AC-10, AC-11, AC-12, 그리고 T3의 생성물과 고정값에 대한 AC-13

**수용 전 Tester 증거:** 명령별 종료 코드와 로그 경로, 문안 확인 결과, golden에서 바뀐 이름, 증가량, 바뀐 파일 목록

**보류 조건:**
- 링크 검사가 실패하면 문안을 임의로 고치지 않고 보고한다.
- 조각 수, 대상별 개수, 템플릿을 바꿔야 하면 멈춘다.

**커밋 메시지:** `docs(arc): 읽기 범위와 문맥 비용 규칙 추가`

**진행 기록(2026-12-17):** 독립 Tester가 Node 테스트 412개, Python 테스트 196개, 문안 대조의 통과를 확인했습니다. `renderingBaseline` 8개는 예상대로 바뀌었고 golden은 `coordination-common.md` 16개와 역할 파일 48개만 바뀌었습니다. `coordination-common.md`는 58,949자에서 61,220자로 2,271자(T2 388자, T3 1,883자), `common.specialist-basics`는 308자에서 924자로 616자 늘었습니다.

---

## 4. 요구사항과 기준의 대응

| 요구사항 | Task |
|---|---|
| S1(spec 4절) | T2 |
| S2(spec 5절) | T1 |
| S3(spec 6절) | T1 |
| S4(spec 7절) | T3 |
| S5(spec 7A절) | T3 |

| 기준 | Task | 주된 증거 | 최종 검증 |
|---|---|---|---|
| AC-1 | T2 | 문안 대조, `rule-pins`, `instruction-language` | 합친 관련 테스트 |
| AC-2 | T1 | stub 요약 테스트, 실제 런타임 요약 테스트 | B2 |
| AC-3 | T1 | 같은 두 테스트의 hold, deny, null 경우 | B2 |
| AC-4 | T1 | CLI 대조 테스트, full 테스트 | B2 |
| AC-5 | T1 | 스키마 테스트, HTTP 거부 테스트 | 합친 관련 테스트 |
| AC-6 | T1 | HTTP `tools/list` 테스트 두 개 | B1 |
| AC-7 | T1 | 안내 대조 테스트 | 합친 관련 테스트 |
| AC-8 | T1 | HTTP `tools/call` 테스트 두 개 | B2 |
| AC-9 | T1 | 2.1의 측정 | B1 |
| AC-10 | T1, T2, T3 | `git diff --name-only <base>` | 전체 변경에서 다시 확인 |
| AC-11 | T3 | 문안 대조, `agent-fragments` | 합친 관련 테스트 |
| AC-12 | T2, T3 | `rule-pins`, 추가만 했는지 확인 | 합친 관련 테스트 |
| AC-13 | T1, T2, T3 | 생성물 검사, golden, `plan.test.mjs` | 검사 스크립트 |

## 5. 최종 검증

T1~T3을 모두 수용하고 커밋한 뒤 새 Tester가 `mode: final`, `finalScope: initial`로 실행한다. final-mode Tester 배정 전에 Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻는다.

### 5.1 합친 관련 테스트

| 테스트 | 출처 |
|---|---|
| `mcp-tools`, `mcp-management`, `mcp-auth`, `mcp-server-process`, `mcp-activity`, `mcp-env`, `mcp-watch`, `mcp-lifecycle`, `platform-registry`, `hardcoding-residual` | T1 |
| `manifest` | T1, T2, T3 |
| `rule-pins`, `instruction-language`, `installed-layout-golden`, `plan`, `instruction-layout`, `composite-instructions` | T2, T3 |
| `agent-fragments`, `run-mode-contract`, `test-scope-contract` | T3 |
| Python `test_arc_policy.py`, `test_claude_payload.py`, `test_harness_contract.py` | T2, T3 |

Node 파일은 `tests/node/<이름>.test.mjs`다. 한 번의 병렬 실행으로 묶고 `ARC_MCP_SYSTEM=off`를 넣는다.

### 5.2 계약 테스트와 검사 스크립트

- 계약 테스트: `rule-pins`, `instruction-language`, `instruction-layout`, `composite-instructions`, `agent-fragments`, `run-mode-contract`, `test-scope-contract`, `installed-layout-golden`, `plan`, `manifest`, `platform-registry`, `runtime-ts-contract`, `cooperative-cli-examples`, `package-references`, `superpowers`, 그리고 Python 세 파일. 5.1과 겹치는 항목은 한 번만 실행한다.
- 검사 스크립트: `node scripts/build-mcp.mjs --check`, `node scripts/update-manifest.mjs --check`, `node scripts/update-role-policy.mjs --check`, `node scripts/update-runtime-assets.mjs --check`, `node scripts/vendor-fastmcp.mjs --check`, `node scripts/vendor-toml.mjs --check`. vendor 검사가 네트워크나 없는 도구를 요구하면 설치하지 않고 "환경 차단"으로 보고한다.
- AC-10: `git diff --name-only 28215ce270da13f7db2d580bf90f3435c27e46ef HEAD`에 금지 경로가 없는지 본다. 바뀐 파일은 1절의 변경 파일과 spec, plan 문서뿐이어야 한다.

### 5.3 task 사이에 겹치는 파일

| 파일 | 바꾸는 task | 다시 확인할 것 |
|---|---|---|
| `MANIFEST.sha256` | T1, T2, T3 | `manifest`, `update-manifest --check` |
| `coordination-common.md` | T2, T3 | T2의 문안 대조 |
| `installed-layout-golden.json`, `plan.test.mjs` | T2, T3 | 두 테스트 |

모두 5.1과 5.2에 들어 있다.

### 5.4 최종 동작 확인

| ID | 기준 | 표면과 도구 | 절차 | 남길 증거 | 게이트(가정) |
|---|---|---|---|---|---|
| B1 | AC-6, AC-9 | HTTP API, Node | 2.1의 측정을 base와 HEAD에서 실행한다. 20개 도구와 설명, 안내를 확인한다 | 두 JSON 출력 | 임시 폴더 쓰기와 `127.0.0.1` 연결 허용 |
| B2 | AC-2, AC-3, AC-4, AC-8 | HTTP API와 CLI, Node | 임시 HOME에 런타임 코어를 게시하고 임시 Git 저장소로 서버를 연다. 게시는 `mcp-tools.test.mjs:57-62`와 같은 방법이다. `arc_init`, 승인 기록, task 등록, `arc_prepare`를 HTTP로 호출해 summary를 본다. 같은 `requestId`를 `full`로 다시 보내 replay hold를 확인하고, `arc_status` `full`의 저장된 결정과 비교한다. `input: {}`도 보낸다. 같은 워크플로를 `node lib/runtime/cli.mjs status`로 조회해 출력에 `view`와 `omitted`가 없는지 본다 | 요청과 응답 로그 | 위와 같음. `build/native` 필요 |

T2와 T3의 문서와 프롬프트는 저장소 안에서 직접 실행할 동작이 없으므로 동작 확인을 두지 않는다. 설치된 호스트의 확인은 spec 11절의 "설치 후 확인"이며 이번 범위 밖이다.

### 5.5 대체 검사의 잠정 판단

| 조건 | 판단 | 이유와 검사 |
|---|---|---|
| (1) 공유 모듈 | 적용 | `lib/mcp/tools.mjs`는 서버, 관리 도구, `lib/management/mcp-api.mjs`가 쓴다. `coordination-common.md`와 `agent-fragments.json`은 설치 렌더링의 입력이다. 역의존을 추적해 `tui-mcp`, `mcp-service`, `mcp-build`, `install`, `uninstall`, `upgrade-harness`, `management-operations`, `runtime-core`, `runtime-installed-entry`, `package`, `consumer`, `tui-package-consumer`, `skill-sources`를 후보로 실행한다 |
| (2) 다른 변경의 통합 | 미적용 | base 이후 merge, rebase, cherry-pick 계획이 없다. 생기면 다시 판단한다 |
| (3) 의존성, 런타임, 빌드 설정 | 미적용 | 해당 파일을 바꾸지 않는다 |
| (4) 공개 인터페이스 | 적용 | 네 도구의 인자와 기본 응답이 바뀐다. 저장소에서 네 도구 이름과 `proposedTransition`을 검색해 호출자의 테스트를 실행한다. 저장소 밖의 호출자는 미검증으로 보고한다 |

후보가 실제로 닿는지는 final-mode Tester가 diff와 소비자를 보고 확정한다.

### 5.6 최종 검토

final-mode 작업이 끝난 뒤 Reviewer 한 명이 전체 변경을 한 번 검토한다. 초점은 안내가 런타임보다 좁은 곳, hold 원인의 손실, 기존 규칙 문장의 변경, 새 읽기 규칙이 필수 읽기를 약하게 만드는지다. 지적은 Implementer → Reviewer 순서로 해결한다.

**진행 기록(2026-12-17, 최종 검증, HEAD `df68fb98`):**

- 전체 회귀(사용자 승인): Node 병렬 5,108개 중 통과 5,033, 실패 39, 건너뜀 36. 순차 428개 중 통과 425, 건너뜀 3. Python 218개 통과. 검사 스크립트 6개 통과. base 대비 테스트 추가 15, 삭제 0.
- 실패 39건은 모두 `runtime-ts-contract.test.mjs`의 standalone import 검사다. 샌드박스의 프록시 변수가 만드는 Node 경고가 원인이며 같은 환경의 base에서도 39건 실패하고, 변수를 빼면 양쪽 모두 41개가 통과한다. 사용자가 알려진 실패로 수용했다.
- B1, B2 통과. AC-1~AC-13 충족. 테스트 코드와 기준의 대조는 Tester가 대부분 끝내지 못해 Orchestrator가 했다.
- 크기: `tools/list` 6,724자에서 14,952자(`view` 1,146, 입력 안내 7,082).
- 최종 Reviewer 1차 판정: changes required. F1(초안 수정 규칙의 대상 한정), F2(CLI `status` 예시 필드), F3(항상 통과하는 단언)을 모두 수용했다. F1과 F2는 사용자가 승인한 spec 개정(user-spec-revision-approval-2026-12-17)에 따라 고쳤다.
- 수정 뒤 관련 테스트: Node 308개, Python 196개 통과.
- 개정된 spec은 85행과 410행의 문안만 다르며 SHA-256은 `3ff8769e78ed075c795a63e56f19da6c193bdc57283292c669f27114fdf6a7f5`다. 머리말의 해시는 개정 전 승인본의 값이다.
- 최종 Reviewer 2차 판정: approve with non-blocking findings. F1~F3 해결. R2-1(개정 spec의 해시와 바뀐 행 누락)은 바로 위 줄로 반영했다.

## 6. 위험

| ID | 위험 | 대응 |
|---|---|---|
| P-R1 | 안내가 런타임과 어긋남 | T1의 대조 테스트. 어긋나면 멈춤 |
| P-R2 | 테스트의 기대 안내를 구현에서 가져와 오류를 놓침 | spec 값을 직접 적은 상수만 기대값으로 씀 |
| P-R3 | golden과 baseline 갱신이 예상 밖의 변화를 덮음 | `--write` 전에 `--diff`를 확인하고 8개 값만 바꿈 |
| P-R4 | Codex 샌드박스가 HTTP 테스트를 막음 | 환경 차단으로 보고하고 해당 기준을 보류 |
| P-R5 | `operation` 대조가 오래된 리비전의 hold를 잘못 읽음 | 호출마다 현재 `revision`을 사용 |
| P-R6 | 새 규칙이 실제 행동을 바꾸지 않음 | spec 11절의 설치 후 재측정. 효과를 기준으로 약속하지 않음 |

## 7. Author judgment

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | `view` 여부를 `ToolDefinition`의 속성으로 둔다 | 스키마와 응답 처리가 같은 정의를 쓴다 |
| PJ2 | 관리 도구도 `tools.mts`의 `inputGuide`와 `guideSchema`를 쓴다 | 새 파일 없이 중복을 막는다. `management.mts`는 이미 `tools.mts`를 가져온다 |
| PJ3 | 필수 필드가 없는 안내에는 `required`를 적지 않는다 | 의미가 같고 글자가 줄어든다 |
| PJ4 | 문자열 배열의 항목은 `{type: 'string'}`까지만 적는다 | 런타임보다 좁아지지 않는다. 세부 판정은 런타임이 한다 |
| PJ5 | MCP 서버가 직접 만든 deny에는 `view`와 `omitted`를 더하지 않는다 | spec 5.2는 런타임 결과를 가공한다고 정했다 |
| PJ6 | spec 9절의 관련 테스트에 바뀐 파일을 직접 읽거나 가져오는 테스트를 더한다 | task 검사에 허용된 범주이며 파일별 이유를 적었다 |
| PJ7 | 측정과 문안 대조 도구는 임시 폴더에만 둔다 | 저장소 변경 목록을 늘리지 않는다 |
| PJ8 | `npm run check:manifest` 대신 감싸인 `node` 명령을 쓴다 | 모든 실행 환경에서 같은 검사를 한다 |

## 8. 자체 검토

- **요구사항:** S1~S5와 AC-1~AC-13이 모두 task와 검사에 대응한다.
- **단계:** 파일, 이름, 값, 기대 결과를 정했다. 긴 문안은 spec의 행으로 지정했다.
- **타입:** `inputGuide`, `guideSchema`, `toolGuideSchema`, `summarizeDecision`의 이름이 정의와 사용에서 같다.
- **Review Focus:** 다섯 항목 모두 T1의 테스트에 연결했다.
- **분량:** 구현 본문 대신 시그니처와 단언을 적었다.
- **남은 선행 조건:** 없다.
