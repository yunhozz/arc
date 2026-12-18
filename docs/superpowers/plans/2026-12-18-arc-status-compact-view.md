# arc_status 좁은 view(`compact`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. (ARC 실행 경로에서는 Orchestrator가 Implementer, Tester와 최종 Reviewer를 배정합니다. 이 header는 upstream 형식이라 그대로 둡니다.)

**Goal:** `arc_status`와 `arc_status_batch`에 `view: "compact"`를 더하고, 일상 조회와 fingerprint 절차에서 이 view를 쓰도록 규칙 문서를 고칩니다.

**Architecture:** 런타임은 그대로 두고 MCP 계층(`src/mcp/tools.mts`)에서만 결과를 가공합니다. `compactStatus`는 `summarizeStatus`와 같은 목록 필터를 공유하고, 단일 조회와 배치는 같은 선택 함수를 씁니다. T1(코드와 측정)을 수락하고 커밋한 뒤 T2(규칙 문서와 고정값)를 진행합니다.

**Tech Stack:** Node 22.18.0, TypeScript(`tsconfig.mcp.json`), `node:test`, fastmcp(vendored)

**Spec:** `docs/superpowers/specs/2026-12-18-arc-status-compact-view-design.md`. 승인본 SHA-256은 `sha256:5b35565bebf22c255f1da15ef4205dacd39415b886215aaaa93ee26cf21c02df`, 승인 ref는 `spec-approval-2026-12-19`(사용자 승인 2026-12-19)입니다.

**기준과 대상**
- 저장소 `/Users/yunho/Desktop/project/arc`(이하 `<E>`), 브랜치 `feat/arc-mcp-only-runtime`
- 기준 커밋 `92bebe03`. 그 위에 planning-document 커밋이 올라가지만 코드는 같습니다.
- `$T`: Orchestrator가 정하는 임시 디렉터리. 모든 worktree 밖이어야 합니다.
- `<B>`: 기준 worktree(`<git-common-dir>/arc/base/arc-status-compact-view`, `92bebe03` detached)

## Global Constraints

- 기본 `view`는 `summary` 그대로입니다. `summary`와 `full` 응답의 바이트를 바꾸지 않습니다.
- `compact`는 `arc_status`와 `arc_status_batch`만 받습니다. `arc_prepare`, `arc_result`, `arc_reconcile`, `arc_record`의 enum은 `['summary', 'full']` 그대로입니다.
- 바꾸지 않는 것: `src/runtime/**`, `lib/policy/role-policy.json`, `src/mcp/server.mts`, `vendor/fastmcp/**`, `tests/harness/**`, `tests/node/fixtures/rule-pins.json`, `shared/skill/references/{brainstorming,writing-plans}.md`, `package.json`
- `compact`에는 `omitted`, task 필터와 크기 상한을 넣지 않습니다(D-3, D-5, J13).
- 모든 명령은 `<E>`에서 다음을 먼저 설정하고 실행합니다.
  `export PATH=/Users/yunho/.nvm/versions/node/v22.18.0/bin:$PATH ARC_MCP_SYSTEM=off`
- `lib/mcp`, `lib/runtime`, `shared/skill/runtime`은 Git이 추적하지 않는 생성물입니다. 손으로 고치지 않고 `node scripts/build.mjs`로 만듭니다. 해시는 `MANIFEST.sha256`에 있습니다.
- `mcp-tools.test.mjs`의 fixture는 매니페스트로 payload를 검증합니다(`:63`). 그래서 테스트보다 `build.mjs`와 `update-manifest.mjs`를 먼저 실행합니다.
- `native-readdir.test.mjs`는 로컬 clang 환경 문제로 실패합니다. 이 작업과 무관하며 관련 테스트에 넣지 않습니다.
- Git 상태 변경(stage, commit, worktree)은 Orchestrator만 합니다.

## Review Focus

1. **결정 도구에 `compact`를 넘김**: 조용히 `summary`로 처리하지 않고 스키마 오류가 나야 합니다. T1의 HTTP 거부 테스트로 고정합니다.
2. **`state`가 없는 hold와 잘못된 요청**: 원인이 잘리지 않고 결과가 그대로 와야 합니다. T1의 "그대로 반환" 테스트로 고정합니다.
3. **값의 모양이 예상과 다름**(`unresolved`가 배열이 아님, `target`이나 `changeFingerprints`가 객체가 아님, 목록 키 없음): 예외를 내거나 빈 목록을 지어내지 않아야 합니다. T1의 모양 테스트로 고정합니다.
4. **해결된 항목이 남거나 열린 항목이 빠짐**: 런타임의 hold 판정과 같은 기준이어야 합니다. T1의 `unresolved`, `intents`, `findings` 테스트로 고정합니다.
5. **예전 MCP 서버에 `compact`를 보냄**: 새 규칙 문서가 설치됐는데 서버가 재시작되지 않았으면 스키마 오류가 납니다. 코드로 막지 않습니다. 설치 뒤 MCP 서버와 호스트 세션을 다시 엽니다(spec R4). 최종 Reviewer가 이 안내가 완료 보고에 있는지 확인합니다. 테스트는 없습니다(설치는 범위 밖).

---

## 파일·계약 변경 표기

| 대상 | 표기 | 태스크 |
|---|---|---|
| `src/mcp/tools.mts` | 변경 | T1 |
| `lib/mcp/tools.mjs` | 변경(생성물, 미추적) | T1 |
| 그 밖의 `lib/mcp/*`, `lib/runtime/**`, `shared/skill/runtime/**` | 변경 없음(빌드가 다시 쓰지만 바이트는 같음) | — |
| `tests/node/mcp-tools.test.mjs` | 변경 | T1 |
| `shared/skill/references/{coordination-common,cooperative-cli,verification-common}.md` | 변경 | T2 |
| `tests/node/fixtures/installed-layout-golden.json` | 변경(생성물) | T2 |
| `tests/node/plan.test.mjs` | 변경(`renderingBaseline` 8개) | T2 |
| `MANIFEST.sha256` | 변경(생성물) | T1(1줄), T2(3줄) |
| `src/mcp/{server,management,activity,config,status-client}.mts` | 변경 없음(spec 8절) | — |
| `tests/harness/mcp-response-capture.mjs`, `rule-pins.json` | 변경 없음(J10, 고정 문장 유지) | — |
| `README*`, `CHANGELOG*`, `docs/harness-operation*.md`, 플랫폼 `*/skill`, `*/agents` | 변경 없음(spec 8절) | — |
| 계약: 두 조회 도구의 `view` 값과 설명 | 변경(`compact` 추가) | T1 |
| 계약: 그 밖의 도구, CLI, 런타임 판정, 저장 형식 | 변경 없음 | — |

## 의존과 준비 요약

```
T1 Implementer ──► G1(Orchestrator: <B> 준비) ──► T1 Tester ──► 수락·커밋 ──► T2 ──► 최종 검증 ──► 최종 Reviewer
```

- T2는 T1이 정한 enum과 설명을 전제로 하고, 두 태스크가 `MANIFEST.sha256`을 함께 바꿉니다. 그래서 순서대로 진행합니다.
- **G1: 기준 worktree**(Orchestrator). 선행 plan과 같은 방식입니다.
  ```bash
  B="$(git -C <E> rev-parse --path-format=absolute --git-common-dir)/arc/base/arc-status-compact-view"
  git -C <E> worktree add --detach "$B" 92bebe03
  cd "$B" && npm ci --ignore-scripts && node scripts/build.mjs && npm run check:manifest
  ```
  - `npm ci`에는 네트워크가 필요하므로 Tester에게 맡기지 않습니다.
  - `check:manifest`가 통과하면 `<B>`의 생성물이 `92bebe03`의 커밋된 해시와 같습니다.
  - 이 출력은 기준 커밋에서 언제든 다시 만들 수 있습니다. 그래서 Baseline mode 캡처 단계를 따로 두지 않고 T1 Tester가 비교할 때 만듭니다(PJ1).

---

### Task T1: `compact` view 구현과 측정 (S1, S2, S3, S5)

**Files:**
- Modify: `src/mcp/tools.mts`(`:12-19`, `:71-83`, `:92-102`, `:117-130`, `:134-146`, `:500-535`, `:630-637`, `:664-665`)
- Modify(test): `tests/node/mcp-tools.test.mjs`
- Regenerate: `lib/mcp/tools.mjs`, `MANIFEST.sha256`

**allowedPaths**(Implementer): `src/mcp/tools.mts`, `tests/node/mcp-tools.test.mjs`, `MANIFEST.sha256`, `lib/mcp`, `lib/runtime`, `shared/skill/runtime`. 뒤의 세 경로는 `build.mjs`가 다시 쓰기 때문에 넣습니다.

**선행**: plan 승인, planning-document 커밋

**Interfaces:**
- Consumes: `pick`(`:496`), `isRecord`(`:364`)
- Produces
  ```ts
  type StatusView = 'summary' | 'full' | 'compact';
  const DECISION_VIEWS: readonly StatusView[];  // ['summary', 'full']
  const STATUS_VIEWS: readonly StatusView[];    // ['summary', 'full', 'compact']
  interface ToolDefinition { /* 나머지 동일 */ readonly view: false | readonly StatusView[]; }
  function pickLists(source: Record<string, unknown>, lists: Record<string, readonly string[]>): Record<string, unknown>;
  export function compactStatus(result: unknown): unknown;
  function viewStatus(result: unknown, view: StatusView = 'summary'): unknown;
  ```
- 동작
  - `view` 필드 이름은 유지합니다. `view`가 없는 도구는 `false`, 결정 도구 4개는 `DECISION_VIEWS`, `arc_status`는 `STATUS_VIEWS`입니다(PJ2).
  - `toolInputSchema`는 `tool.view`가 있으면 `{enum: [...tool.view]}`, `statusBatchInputSchema`는 `{enum: [...STATUS_VIEWS]}`를 씁니다.
  - `pickLists`는 `summarizeStatus`의 목록 반복문(`:513-522`)을 옮긴 것입니다. 배열인 키만 처리하고, `intents`와 `findings` 필터도 그대로입니다. `summarizeStatus`의 키 순서와 결과는 바뀌지 않아야 합니다.
  - `compactStatus`
    - `summarizeStatus`의 `:501`과 같은 조건이면 `result`를 그대로 돌려줍니다.
    - 최상위 키는 `workflowId`, `decision`, `revision`, `ruleIds`, `reason`, `nextActions`, `requiredEvidence`, `state`, `changeFingerprints`, `view` 순서입니다.
    - `state` 키는 `target`, `targetVersion`, `scopeVersion`, `unresolved`, `tasks`, `intents`, `findings` 순서입니다. 원본에 있는 키만 넣습니다.
    - `target`은 객체이면 `head`, `branch`만 고릅니다.
    - `unresolved`는 배열이면 객체이고 `!entry.resolvedBy`인 항목만 남깁니다(PJ3).
    - 목록 필드는 `tasks: ['id', 'status']`, `intents: ['requestId', 'taskId', 'operation', 'status']`, `findings: ['id', 'taskId', 'checkId', 'status']`입니다.
    - `changeFingerprints`는 객체일 때만 `tasks`, `final`을 골라 넣습니다.
  - `viewStatus`는 `full`이면 결과 그대로, `compact`이면 `compactStatus`, 그 밖에는 `summarizeStatus`입니다. 단일 조회와 배치가 함께 씁니다. 결정 도구는 지금처럼 `summarizeDecision`을 씁니다.
  - 설명은 다음 문자열 그대로입니다.
    - `arc_status`: `Get workflow status. Use view "summary" (default) for key workflow details, "compact" for the decision, revision, target head and branch, open unresolved entries, in-progress intents, open findings, task statuses and change fingerprints, or "full" for the complete runtime result.`
    - `arc_status_batch`: `Get status for 1–20 workflows. Use view "summary" (default), "compact" or "full".`

- [x] **Step 1: 실패하는 테스트 작성** (`tests/node/mcp-tools.test.mjs`). 기존 summary 기대값은 바꾸지 않습니다.
  1. `:23-26` import에 `compactStatus`, `summarizeStatus`를 더합니다.
  2. `:38-39` 뒤에 추가합니다.
     ```js
     const decisionViews = {enum: ['summary', 'full']};
     const statusViews = {enum: ['summary', 'full', 'compact']};
     ```
  3. `:107`은 `view: statusViews`로 바꿉니다. `:112`의 기대값은 다음으로 바꿉니다.
     `name === 'arc_status' ? statusViews : decisionTools.includes(name) ? decisionViews : undefined`
  4. `:117` 테스트: 인자를 `async t =>`로 바꾸고 `:174` 뒤에 추가합니다(AC-1, M1).
     ```js
     const compact = body(await handler('arc_status', {...params, view: 'compact'}));
     assert.deepEqual(compact, {exitCode: 3, result: {
       workflowId: 'w1', decision: 'hold', revision: 5, ruleIds: ['cooperative.unresolved'], reason: 'Unresolved',
       nextActions: ['reconcile'], requiredEvidence: ['check'],
       state: {
         target: {}, targetVersion: 2, scopeVersion: 3, unresolved,
         tasks: [{id: 'T1', status: 'held'}, {id: 'T2', status: 'ready'}],
         intents: [intents[0], intents[2], intents[4]], findings: [finding],
       },
       changeFingerprints: fingerprints, view: 'compact',
     }});
     const size = value => JSON.stringify(value).length;
     t.diagnostic(`M1 summary=${size(expected.result)} compact=${size(compact.result)}`);
     assert.ok(size(compact.result) <= size(expected.result));
     ```
  5. `:175` 뒤에 새 테스트를 추가합니다(AC-1, 키 순서, 모양).
     ```js
     test('compactStatus keeps open entries and the selected keys in order', () => {
       const open = {kind: 'scope-changed', scopeVersion: 2};
       const target = {realpath: '/w', gitCommonDir: '/w/.git', gitDir: '/w/.git', head: 'a'.repeat(40), branch: 'main'};
       const compact = compactStatus({
         persisted: true, coverage: 'cooperative', support: {}, requestId: null, taskId: null, pendingRevisions: [{}],
         workflowId: 'w1', decision: 'hold', revision: 1, ruleIds: [], reason: 'r', nextActions: [], requiredEvidence: [],
         changeFingerprints: {tasks: {T1: 'sha256:t'}, final: 'sha256:f', extra: 1},
         state: {
           mode: 'plan', target, targetVersion: 1, scopeVersion: 2,
           unresolved: [open, {kind: 'stale-result', resolvedBy: 'r1'}, 'text'],
           tasks: [], intents: [], checks: [], findings: [], acceptances: [], commits: [],
         },
       });
       assert.deepEqual(Object.keys(compact), ['workflowId', 'decision', 'revision', 'ruleIds', 'reason',
         'nextActions', 'requiredEvidence', 'state', 'changeFingerprints', 'view']);
       assert.deepEqual(Object.keys(compact.state),
         ['target', 'targetVersion', 'scopeVersion', 'unresolved', 'tasks', 'intents', 'findings']);
       assert.deepEqual(compact.state.target, {head: target.head, branch: 'main'});
       assert.deepEqual(compact.state.unresolved, [open]);
       assert.deepEqual(compact.changeFingerprints, {tasks: {T1: 'sha256:t'}, final: 'sha256:f'});
       assert.deepEqual(compactStatus({state: {}}), {state: {}, view: 'compact'});
       assert.deepEqual(compactStatus({changeFingerprints: null, state: {target: null, unresolved: 'x', tasks: 'x'}}),
         {state: {target: null, unresolved: 'x'}, view: 'compact'});
     });
     ```
  6. 이어서 새 테스트를 추가합니다(AC-2).
     ```js
     test('compactStatus returns results without an object state unchanged', () => {
       for (const result of [
         null, 'text', [], {workflowId: 'w1', decision: 'hold', ruleIds: ['cooperative.target']},
         {state: null}, {state: []},
       ]) assert.equal(compactStatus(result), result);
     });
     ```
  7. `:196`의 반복을 `['summary', 'full', 'compact']`로 바꿉니다(AC-4). 반복문 뒤, 테스트가 끝나기 전에 추가합니다(실제 런타임의 잘못된 요청, AC-2).
     ```js
     const invalid = {platform: 'claude', cwd, workflow: '../invalid'};
     assert.deepEqual(body(await handler('arc_status', {...invalid, view: 'compact'})),
       body(await handler('arc_status', {...invalid, view: 'full'})));
     ```
  8. `:301` 뒤에 추가합니다(AC-5).
     ```js
     for (const name of decisionTools) {
       const invalid = await call(name, {...params, input: {}, view: 'compact'});
       assert.equal(invalid.result.isError, true, name);
       assert.match(invalid.result.content[0].text, /parameter validation failed: view: must be equal to one of the allowed values/, name);
     }
     ```
  9. `:309` 뒤에 추가합니다. HTTP 스키마가 `compact`를 받는지 확인합니다.
     ```js
     const compact = await call('arc_status', {...params, view: 'compact'});
     assert.deepEqual(body(compact.result), {exitCode: 0, result: {state: {}, view: 'compact'}});
     const batch = await call('arc_status_batch', {platform: params.platform, cwd: params.cwd, view: 'compact', items: [{workflow: 'w1'}]});
     assert.deepEqual(body(batch.result), {exitCode: 0, result: {view: 'compact', items: [
       {workflow: 'w1', cwd: params.cwd, exitCode: 0, result: {state: {}, view: 'compact'}},
     ]}});
     ```
  10. `'real runtime summaries drop only the stored proposedTransition'` 테스트의 `:1071` 뒤에 추가합니다(AC-3). 여기에는 task와 fingerprint가 있는 실제 런타임 상태가 있습니다.
      ```js
      const fullStatus = await call('arc_status', undefined, 'full');
      const compact = await call('arc_status', undefined, 'compact');
      assert.deepEqual(compact, compactStatus(fullStatus));
      assert.equal(compact.view, 'compact');
      assert.equal(compact.changeFingerprints.tasks.T1, fullStatus.changeFingerprints.tasks.T1);
      assert.deepEqual(await call('arc_status'), summarizeStatus(fullStatus));
      ```
  11. `:1180-1185`의 `VIEW_DESCRIPTIONS`에 `arc_status`와 `arc_status_batch`를 더합니다. 값은 위 두 설명 문자열입니다(AC-6). `:1219`의 기대값은 `statusViews`, `:1220`은 `decisionViews`로 바꾸고, 다음 줄을 더합니다.
      `assert.deepEqual(tools.arc_status_batch.inputSchema.properties.view, statusViews);`
- [x] **Step 2: 실패 확인**: `node --test tests/node/mcp-tools.test.mjs`
  Expected: FAIL. `does not provide an export named 'compactStatus'`로 파일 로드가 실패합니다.
- [x] **Step 3: 구현**: `src/mcp/tools.mts`를 Interfaces대로 바꿉니다.
- [x] **Step 4: 생성물 갱신**: `node scripts/build.mjs && node scripts/update-manifest.mjs`
  Expected: 종료 코드 0. `git diff --stat -- MANIFEST.sha256`이 한 줄 교체(`lib/mcp/tools.mjs`)여야 합니다. 다른 해시가 바뀌면 멈추고 보고합니다.
- [x] **Step 5: 통과 확인**: `node --test tests/node/mcp-tools.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-build.test.mjs tests/node/manifest.test.mjs`
  Expected: PASS
- [x] **Step 6 (Orchestrator)**: G1, T1 Tester, 수락 뒤 커밋. 제안: `feat(mcp): arc_status에 compact view 추가`

**수락 기준**: AC-1~AC-8, AC-10의 T1 부분, AC-11

**필수 Tester 검사**: fresh Tester, task mode. brief에 `<E>`, `<B>`, `$T`를 적습니다.
1. Step 5의 명령이 PASS여야 합니다. 출력의 `M1 summary=… compact=…`를 보고합니다.
2. `node scripts/build.mjs --check`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`가 모두 종료 코드 0이어야 합니다.
3. AC-7: 다음 세 명령이 모두 종료 코드 0이어야 합니다. base와 변경본에 같은 하네스 파일을 씁니다.
   ```bash
   node <E>/tests/harness/mcp-response-capture.mjs --root <B> --work $T/o12-base-work --out $T/o12-base.json
   node <E>/tests/harness/mcp-response-capture.mjs --root <E> --work $T/o12-t1-work --out $T/o12-t1.json
   node <E>/tests/harness/mcp-response-capture.mjs --compare $T/o12-base.json $T/o12-t1.json
   ```
   `--work`는 두 저장소의 안이 아니어야 하고, 부모 디렉터리 `$T`가 이미 있어야 합니다.
4. AC-8
   - `git diff --name-only 92bebe03 -- src/runtime shared/skill/runtime lib/policy/role-policy.json shared/skill/references/brainstorming.md shared/skill/references/writing-plans.md`의 출력이 없어야 합니다.
   - `lib/runtime`과 `shared/skill/runtime`은 미추적이라 위 명령에 나오지 않습니다. `git diff -U0 92bebe03 -- MANIFEST.sha256`의 바뀐 경로가 `lib/mcp/tools.mjs` 하나인지 함께 확인합니다.
5. M2와 M3: 아래 스크립트를 `$T/measure.mjs`에 저장하고(커밋하지 않음) `node $T/measure.mjs <B> <E>`를 실행해 출력을 표로 보고합니다. 크기에는 합격 기준이 없습니다. `summarySame`은 모두 `true`여야 하고(AC-7 보강), `state`가 있는 행은 `compact <= summary`여야 합니다.
   ```js
   import {execFileSync} from 'node:child_process';
   import fs from 'node:fs';
   import os from 'node:os';
   import path from 'node:path';
   import {pathToFileURL} from 'node:url';
   const [base, head] = process.argv.slice(2);
   const load = (root, name) => import(pathToFileURL(path.join(root, 'lib', name)));
   const size = value => JSON.stringify(value).length;

   const before = await load(base, 'mcp/tools.mjs');
   const after = await load(head, 'mcp/tools.mjs');
   const {executeWorkflowRequest} = await load(head, 'runtime/command.mjs');
   const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {cwd: head, encoding: 'utf8'}).trim();
   const workflows = path.join(common, 'arc', 'workflows');
   for (const workflowId of fs.readdirSync(workflows).sort()) {
     if (!fs.existsSync(path.join(workflows, workflowId, 'state.json'))) continue;
     const response = await executeWorkflowRequest({command: 'status', cwd: head, workflowId}, {env: {}});
     const full = JSON.parse(JSON.stringify(response.result));
     const summary = after.summarizeStatus(full);
     console.log(JSON.stringify({
       workflowId, decision: full.decision, ruleIds: full.ruleIds, hasState: Boolean(full.state), tasks: full.state?.tasks?.length,
       full: size(full), summary: size(summary), compact: size(after.compactStatus(full)),
       summarySame: JSON.stringify(before.summarizeStatus(full)) === JSON.stringify(summary),
     }));
   }

   for (const root of [base, head]) {
     const {startArcMcpServer} = await load(root, 'mcp/server.mjs');
     const {createToken} = await load(root, 'mcp/config.mjs');
     const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-measure-'));
     const token = createToken();
     const server = await startArcMcpServer({
       userHome, token, config: {enabled: true, homes: {claude: '/home'}, env: {}, packageVersion: '0.8.0', port: 0},
       readCore: () => ({state: 'ready', manifest: {packageVersion: '0.8.0', runtimeHash: 'sha256:' + 'a'.repeat(64)}}),
       loadRuntime: () => ({executeWorkflowRequest() { return {exitCode: 0, result: {}}; }}),
     });
     try {
       const response = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
         method: 'POST',
         headers: {Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'},
         body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
       });
       const text = await response.text();
       const line = text.split('\n').find(entry => entry.startsWith('data: '));
       const {tools} = JSON.parse(line ? line.slice(6) : text).result;
       for (const name of ['arc_status', 'arc_status_batch']) {
         const {description, inputSchema} = tools.find(tool => tool.name === name);
         console.log(JSON.stringify({root, name, listSize: size({name, description, inputSchema})}));
       }
     } finally {
       await server.close();
       fs.rmSync(userHome, {recursive: true, force: true});
     }
   }
   ```
   - M2에서 `cooperative.target` hold이고 `hasState: false`인 워크플로는 따로 셉니다. 오류로 끝난 항목도 따로 적습니다.

**hold**
- 1~4나 `summarySame`이 실패하면 T2를 hold하고 Implementer → Tester로 되돌립니다.
- `<B>` 준비가 네트워크로 막히거나 샌드박스가 `127.0.0.1` 포트를 막으면 환경 차단으로 보고합니다. 이때 T1 수락을 hold하고 Orchestrator가 실행 환경을 정합니다.

**고정 소비자**

| 소비자 | 처리 | 근거 |
|---|---|---|
| `tests/node/mcp-tools.test.mjs` | 변경 | enum `:107, :112, :1219-1220`, view별 테스트 |
| `tests/harness/mcp-response-capture.mjs` | 변경 없음 | `:231-233`이 `TOOLS[].view`의 참·거짓만 봅니다. 배열도 참이라 커버리지 검사가 유지됩니다 |
| `mcp-management.test.mjs`, `mcp-auth.test.mjs` | 변경 없음 | 도구 수와 이름만 봅니다(`:247`, `:290-291`; `:74`) |
| `mcp-server-process.test.mjs`, `mcp-build.test.mjs`, `manifest.test.mjs` | 변경 없음, 실행 | 서버 기동, 빌드 일치, 매니페스트 |
| `MANIFEST.sha256` | 변경 | `:129` |

---

### Task T2: 일상 조회 규칙과 fingerprint 절차 문장 (S4)

**Files:**
- Modify: `shared/skill/references/coordination-common.md:124`
- Modify: `shared/skill/references/cooperative-cli.md:9`
- Modify: `shared/skill/references/verification-common.md:133`
- Modify: `tests/node/plan.test.mjs:227-236`
- Regenerate: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**allowedPaths**(Implementer): 위 여섯 파일

**선행**: T1 수락과 커밋

**Interfaces:** Consumes T1의 `view: "compact"` 계약. Produces 없음.

- [x] **Step 1: 문장 변경**. 기존 문장은 지우거나 바꾸지 않고 끼워 넣기만 합니다.
  1. `coordination-common.md:124`: `` To read several workflows at once, call `arc_status_batch`. `` 바로 뒤(`The CLI returns` 앞)에 넣습니다.
     > For routine status checks, such as reading `changeFingerprints`, `revision`, the target head, open findings or in-progress intents, pass `view: "compact"` to `arc_status` or `arc_status_batch`. Use `"summary"` when you need the task, check, acceptance or commit lists and `"full"` for complete records.
  2. `cooperative-cli.md:9`: 마지막 문장을 다음으로 만듭니다.
     > The change fingerprint includes the index state, so stage before reading `status.changeFingerprints.tasks[taskId]` with `arc_status` `view: "compact"` for check `prepare`.
  3. `verification-common.md:133`: 첫 문장(`…current regular-file bytes/modes/deletions.`) 바로 뒤, `Task covers owned paths` 앞에 넣습니다.
     > Read them with `arc_status` `view: "compact"`.
- [x] **Step 2: 고정값 실패 확인**: `node --test tests/node/plan.test.mjs tests/node/installed-layout-golden.test.mjs`
  Expected: FAIL. `preserves public rendering baseline` 테스트 8개와 golden 비교만 실패해야 합니다. 다른 테스트가 실패하면 멈추고 보고합니다.
- [x] **Step 3: golden 갱신**: 먼저 `node tests/node/fixtures/installed-layout.mjs --diff`를 실행합니다. 모든 줄이 `~`로 시작하고, 파일은 위 세 문서뿐이며, 합계가 48줄(조합 16개 × 3)이어야 합니다. 맞으면 `node tests/node/fixtures/installed-layout.mjs --write`를 실행합니다.
- [x] **Step 4: `renderingBaseline` 갱신**: Step 2에서 실패한 8개 테스트의 actual 값을 같은 키(`<platform>:<language>:<skipGlobal>`)에 옮깁니다. `plan.test.mjs`의 다른 줄은 바꾸지 않습니다.
- [x] **Step 5: 매니페스트 갱신**: `node scripts/update-manifest.mjs && npm run check:manifest`
  Expected: 종료 코드 0. T1 커밋 대비 세 문서의 해시만 바뀝니다.
- [x] **Step 6: 통과 확인**: `node --test tests/node/rule-pins.test.mjs tests/node/instruction-language.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/manifest.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/test-scope-contract.test.mjs`
  Expected: PASS
- [x] **Step 7 (Orchestrator)**: Tester와 수락 뒤 커밋. 제안: `docs(skill): 일상 상태 조회에 compact view 안내`

**수락 기준**: AC-8, AC-9, AC-10의 T2 부분

**필수 Tester 검사**: fresh Tester, task mode.
1. Step 6의 명령이 PASS여야 합니다.
2. `npm run check:manifest`와 `npm run check:role-policy`가 종료 코드 0이고, `node tests/node/fixtures/installed-layout.mjs --diff`의 출력이 없어야 합니다.
3. AC-9
   - `git diff --word-diff=porcelain -- shared/skill/references`에 파일 머리(`---`)를 뺀 삭제 줄(`-`)이 없어야 합니다.
   - 추가된 텍스트가 Step 1의 문안과 위치에 맞는지 diff를 읽어 확인합니다.
4. AC-8: `git diff --name-only HEAD`가 위 여섯 파일(과 Orchestrator의 plan 진행 기록)뿐이어야 합니다. `rule-pins.json`은 없어야 합니다.

**hold**: `rule-pins.test.mjs`가 실패하면 fixture를 고치지 말고 멈춥니다. spec은 고정 문장을 바꾸지 않는다고 정했습니다.

**고정 소비자**

| 소비자 | 처리 | 근거 |
|---|---|---|
| `installed-layout-golden.json` | 변경 | 세 문서의 해시 48개 |
| `plan.test.mjs` `renderingBaseline` | 변경 | 렌더링한 skill이 digest에 들어감(`:243-247`) |
| `MANIFEST.sha256` | 변경 | `:266`, `:267`, `:282` |
| `rule-pins.json` | 변경 없음 | 바뀌는 문장이 고정돼 있지 않음(검색 확인) |
| `cooperative-cli-examples.test.mjs` | 변경 없음, 실행 | `cooperative-cli.md`를 읽음(`:7`). 예제 JSON은 그대로 |
| `test-scope-contract.test.mjs`, `instruction-language.test.mjs` | 변경 없음, 실행 | 검증 문서 계약, 공유 문서 언어 |

---

### Task TF1: 최종 리뷰 후속 수정 (finding `final-review:compact-hold-cause`)

최종 Reviewer(승인)가 남긴 minor F1을 고칩니다. `compact`만으로 원인을 알 수 없는 hold(`cooperative.verification-stale`, `cooperative.versions`)에서 다시 조회하는 방법을 규칙에 적습니다. 코드와 spec 4.2 표는 바꾸지 않습니다. 후속 태스크라 Tester 검사 대신 최종 Reviewer 재확인으로 닫습니다.

**Files**(Implementer allowedPaths):
- Modify: `shared/skill/references/coordination-common.md:124`
- Regenerate: `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**선행**: T2 커밋

- [x] **Step 1**: T2가 넣은 문장(`` …and `"full"` for complete records. ``) 바로 뒤, `The CLI returns` 앞에 다음 문장을 넣습니다. 기존 문장은 바꾸지 않습니다.
  > If a `compact` hold does not identify its cause, read again with `"summary"`, then with `"full"` only when `omitted` lists the value you need, such as `versionChange` or `pendingRevisions`.
  - `full`은 수십만 자가 될 수 있어 `summary`를 먼저 씁니다. `verification-stale`의 오래된 검사는 `summary`의 `checks[].stale`에 있습니다.
- [x] **Step 2**: `node tests/node/fixtures/installed-layout.mjs --diff`가 `coordination-common.md` 16줄뿐인지 확인한 뒤 `--write`, `node scripts/update-manifest.mjs`를 실행합니다. `MANIFEST.sha256`은 `coordination-common.md` 한 줄만 바뀌어야 합니다.
- [x] **Step 3**: T2 Step 6의 테스트 명령과 `npm run check:manifest`가 PASS여야 합니다.
- [x] **Step 4 (Orchestrator)**: Implementer가 finding을 해결로 기록하고, 최종 Reviewer가 재확인한 뒤 수락·커밋합니다. 제안: `docs(skill): compact hold 원인을 다시 조회하는 안내 추가`

**수락 기준**: finding이 닫힘(최종 Reviewer 재확인), Step 3 통과.

**T2 실행 결과 정정(F2)**: T2 Step 2와 Step 4는 `renderingBaseline` 8개가 바뀐다고 예상했지만 실제로는 실패하지 않았습니다. 그래서 `tests/node/plan.test.mjs`는 바꾸지 않았습니다.

---

## 최종 검증

### 관련 테스트 합본 (출처 태스크)

| 테스트 | 출처와 이유 |
|---|---|
| `mcp-tools.test.mjs` | T1. `compact` 동작, 스키마, 설명 |
| `mcp-server-process.test.mjs`, `mcp-build.test.mjs` | T1. 서버 기동과 생성물 |
| `manifest.test.mjs` | T1, T2 |
| `rule-pins`, `instruction-language`, `cooperative-cli-examples`, `test-scope-contract` `.test.mjs` | T2. 문서 계약 |
| `installed-layout-golden.test.mjs`, `plan.test.mjs` | T2. 렌더링 고정값 |

모두 `tests/node/` 아래에 있습니다.

### 계약 테스트와 검사 스크립트

- 계약 테스트: `mcp-tools.test.mjs`, `rule-pins.test.mjs`, `test-scope-contract.test.mjs`, `manifest.test.mjs`
- 검사 스크립트: `node scripts/build.mjs --check`, `node scripts/build-mcp.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`
- AC-8: T1 검사 4의 첫 명령을 최종 HEAD에서 실행합니다. `MANIFEST.sha256`은 기준 대비 네 경로만 바뀌어야 합니다.
- AC-7: T1의 비교 결과를 인용합니다. T1 커밋 뒤 `src/mcp`가 바뀌었으면 다시 비교합니다.

### 겹침 재확인 대상

- `MANIFEST.sha256`: T1, T2. 최종 `check:manifest`로 확인합니다.
- 그 밖에 겹치는 파일은 없습니다.

### 최종 동작 확인

- 실제 HTTP 서버를 통한 `compact` 단일·배치 호출과 `tools/list`: `mcp-tools.test.mjs`(Tester shell). 가정 게이트는 로컬 포트 바인딩 허용입니다.
- 설치된 사용자 환경과 호스트 세션에서의 확인은 없습니다. 설치가 범위 밖이기 때문입니다.

### provisional trigger judgment (전체 회귀)

- **잠정 판단: 트리거 미충족.** 코드 변경은 MCP 응답 가공 파일 하나입니다. 런타임, 빌드 스크립트, 테스트 실행기, 설치기와 공유 테스트 도구는 바꾸지 않습니다. 문서 변경은 문장 추가 세 곳이고 소비자가 식별돼 있습니다.
- **substitute-check 목록**: 위 관련 테스트 합본, 계약 테스트와 검사 스크립트, AC-7 비교. 여기에 `lib/mcp/tools.mjs`를 import하는 `mcp-management.test.mjs`, `mcp-auth.test.mjs`, `mcp-activity.test.mjs`, `mcp-env.test.mjs`를 더합니다.
- 전체 회귀 실행 여부: final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 묻습니다.

### 최종 Reviewer

두 태스크의 수락과 final-mode Tester 작업이 끝난 뒤 독립 Reviewer가 전체 변경(`92bebe03..HEAD`)을 한 번 검토합니다. 공개 도구의 스키마 변경이기 때문입니다. 중점은 Review Focus 1~5, `pickLists` 추출이 `summary`를 바꾸지 않는지, 규칙 문장과 실제 `compact` 내용이 맞는지입니다. 지적은 Implementer → Reviewer 재확인으로 처리합니다.

---

## 작성자 판단 목록

| ID | 판단 | 이유 |
|---|---|---|
| PJ1 | base 비교는 T1 Tester가 `92bebe03` worktree에서 만들고, 별도 Baseline 태스크는 두지 않음 | 기준 커밋에서 다시 만들 수 있어 Baseline mode 조건에 해당하지 않습니다 |
| PJ2 | `ToolDefinition.view`를 `false \| readonly StatusView[]`로 바꿈 | spec 4.5가 맡긴 항목입니다. 필드 이름과 참·거짓 의미가 유지돼 O12 하네스를 바꾸지 않아도 됩니다. 별도 필드를 더하는 안은 값이 두 곳으로 나뉩니다 |
| PJ3 | "`resolvedBy`가 없는 항목"은 `!entry.resolvedBy`로 판정 | 런타임의 hold 기준과 같습니다(`cooperative.mts:56`, J4) |
| PJ4 | 목록 필터를 `pickLists`로, view 선택을 `viewStatus`로 묶음 | `summary`와 같은 필터(J5), 배치와 단일의 일치(D-4)를 코드로 보장합니다 |
| PJ5 | AC-3은 실제 런타임을 쓰는 `:993` 테스트에 넣고, `:306-308`에는 HTTP 확인을 더함 | spec이 가리킨 `:306-308`은 스텁 런타임입니다 |
| PJ6 | AC-8은 `git diff`와 매니페스트 diff로 함께 확인 | `lib/runtime`은 미추적이라 `git diff`에 나오지 않습니다 |
| PJ7 | M2에서 실제 워크플로의 `summary`를 base와 변경본 함수로 비교 | O12의 status 사례에는 등록된 task가 없어 목록 처리 확인이 약합니다 |
| PJ8 | T1에 `mcp-build.test.mjs`, T2에 `cooperative-cli-examples.test.mjs`와 `test-scope-contract.test.mjs`를 더함 | 바뀌는 생성물과 문서를 직접 읽는 테스트입니다 |

## 열린 결정

없음. 전체 회귀 여부는 최종 검증 전에 사용자가 정합니다.

## spec ↔ plan 매핑

| spec 항목 | 태스크 또는 검증 |
|---|---|
| S1, S2, S3, S5 (4, 5, 7절) | T1 |
| S4 (6절, 6.1) | T2 |
| AC-1 | T1 Step 1-4, 1-5 |
| AC-2 | T1 Step 1-6, 1-7 |
| AC-3 | T1 Step 1-10 |
| AC-4 | T1 Step 1-7, 1-9 |
| AC-5 | T1 Step 1-3, 1-8, 1-11, 기존 `:292-296` |
| AC-6 | T1 Step 1-11 |
| AC-7 | T1 Tester 3, 5 |
| AC-8 | T1 Tester 4, T2 Tester 4, 최종 |
| AC-9 | T2 Tester 1, 3 |
| AC-10 | T1 Tester 1, 2, T2 Tester 1, 2, 최종 |
| AC-11 | T1 Tester 1(M1), 5(M2, M3) |

## Orchestrator 단계 요약

1. plan 승인 뒤 spec과 이 plan을 planning-document 커밋 하나로 만듭니다.
2. `$T`를 정하고 T1 Implementer를 배정합니다.
3. G1로 `<B>`를 준비한 뒤 T1 Tester를 배정하고, 수락 뒤 커밋합니다.
4. T2를 Implementer → Tester → 수락 → 커밋 순서로 진행합니다.
5. 전체 회귀 여부를 사용자에게 묻고 final-mode Tester를 배정합니다.
6. 최종 Reviewer 뒤에 완료를 보고합니다. M1~M3와 "설치 뒤 MCP 서버와 호스트 세션 재시작" 안내를 포함합니다.
7. `<B>`는 깨끗할 때만 제거합니다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| v2 | 2026-12-19 | contract | TF1 | 최종 리뷰 minor F1(`compact`만으로 원인을 알 수 없는 hold의 재조회 안내)을 후속 태스크 TF1로 수정하고, T2 Step 4가 필요 없었음을 정정 (사용자 승인) |
