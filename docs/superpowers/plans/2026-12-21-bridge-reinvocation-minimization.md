# bridge 재호출 최소화 Implementation Plan

> **For agentic workers:** ARC 흐름으로 작업별 실행한다(Implementer → 새 Tester → Orchestrator 수락과 커밋). 단계는 체크박스(`- [ ]`)로 추적한다. Implementer는 커밋하지 않는다.

**Goal:** bridge Implementer·Tester의 재개 원인 다섯 가지와 결함 E·F·K·L·M을 고치고, 기준값 재생성을 명령으로 만든다.

**Architecture:** 기준값 CLI를 먼저 만든다. 그다음 재개 머리말과 commit 동일 재제출 처리를 런타임에 넣고, 마지막에 역할 조각과 공유 지침을 바꾼다. 문장·표·수락 기준은 spec이 원본이며, 이 plan은 ID로만 인용한다.

**Tech Stack:** Node ≥22 (`node:test`), TypeScript(`.mts` → 생성 `.mjs`), Python `unittest`

**Spec:** `docs/superpowers/specs/2026-12-21-bridge-reinvocation-minimization-design.md` v3, SHA-256 `ddc2f871571b42769d95ab18198d9841de1f60d7c9fb5be75d07bfa88e45743c` (v1 `951280773eac0dc7404f0953ae40d95966548629248d03872279d182c3492622`은 `user-spec-approval-2026-12-21`로 승인. v2는 `user-plan-approval-2026-12-21`, v3는 `user-revision-approval-2026-12-21`로 승인. v3는 Task 3에만 영향)

**대상:** `/Users/ma-24-007/Desktop/workspace/arc`, 브랜치 `feat/parallel-planning-scouter-documents`, 시작 HEAD `7698a7b6ac4828c7d82ee7cb767c3162fb2a47ba`

## Global Constraints

- spec 1절 비목표와 4절 "변경 없음" 표를 지킨다. runtime version은 `cooperative-9` 그대로다.
- 영어 문장은 spec 3.1·3.2의 원문을 그대로 넣는다. 새 fragment id는 만들지 않는다.
- `RESUME_PREAMBLE`은 export하지 않는다(200B 이하).
- 렌더 프로필은 각각 `7698a7b6` 대비 +2% 이하, 참조 문서 5개 순증 합계는 2,500B 이하(AC14).
- pin 원문은 `rule-pins.json` 외의 테스트 파일에 넣지 않는다(`tests/node/rule-pins.test.mjs:151-191`).

## 공통 실행 정보

모든 명령은 저장소 루트에서 실행한다. 따로 적지 않으면 기대 exit code는 0이다.

**생성 순서**

| 순서 | 명령 | 근거 |
|---|---|---|
| 1 | `node scripts/build.mjs` | `build-mcp.mjs` → `update-runtime-assets.mjs`를 차례로 실행한다(`scripts/build.mjs:5-7`). 앞은 `src/`를 컴파일해 `lib/mcp`, `lib/runtime`에 쓰고(`scripts/build-mcp.mjs:100-113`), 뒤는 `lib/runtime`과 `role-policy.json`을 `shared/skill/runtime`에 복사한다(`scripts/update-runtime-assets.mjs:16-22`) |
| 2 | `node scripts/update-manifest.mjs` | `package.json`, `lib`, `scripts`, `shared/skill` 등을 해시한다(`scripts/update-manifest.mjs:47`). 생성물이 없으면 exit 1(`:20-23`) |
| 3 | `npm run update:baselines` (Task 1 이후) | 복사본에서 manifest를 따로 만들므로(`tests/node/fixtures/installed-layout.mjs:40`) 2와의 순서는 무관하다 |

- 세 스크립트 모두 필수 인자가 없다. 검사는 `node scripts/build.mjs --check`(인자 전달, `scripts/build.mjs:4-7`)와 `npm run check:manifest`로 한다.
- `/lib/runtime/`, `/lib/mcp/`, `/shared/skill/runtime/`는 git이 무시한다(`.gitignore:6-8`). `git status`에 안 보이는 것이 정상이며, 커밋에는 `MANIFEST.sha256`만 들어간다.
- 테스트는 `lib/runtime`을 import한다. `src/runtime`을 고치면 반드시 순서 1을 먼저 실행한다.

**환경**

| 대상 | 조건 | 실행 방법 |
|---|---|---|
| 모든 Node 테스트 | MCP 시스템 접근 차단(`tests/node/run-suites.mjs:25`) | `ARC_MCP_SYSTEM=off node --test …` |
| `tests/node/runtime-git.integration.test.mjs` | `ARC_RUN_GIT_INTEGRATION=1`이 없으면 전부 건너뛴다(`:13`). 27개, 약 80초 | `ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/runtime-git.integration.test.mjs` → `skipped 0` |
| `tests/node/related-tests.test.mjs` | 프록시 변수가 있으면 stderr 경고(UNDICI-EHPA)로 실패(`:52`) | `env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy -u NODE_USE_ENV_PROXY node --test tests/node/related-tests.test.mjs` |
| `role-bridge-run`, `role-routing-dispatch` | 직렬 실행 대상(`tests/node/run-suites.mjs:5,27`) | `ARC_MCP_SYSTEM=off node --test --test-concurrency=1 …` |
| `plan`, `installed-layout`, 새 CLI | `build/native` 필요(현재 있음) | 저장소 루트에서 실행 |

- `$TMPDIR` 내용은 segment가 끝나면 사라진다. 임시 파일은 같은 segment에서 만들고 쓴다.
- `scripts/related-tests.mjs`에는 `--help`가 없다.
- 자기 명령의 오류는 고쳐서 다시 실행한다. 환경 때문에 실패한 테스트는 실패 문구를 적고 나머지 검사를 끝까지 진행한 뒤 한 번에 보고한다.

## Review Focus

| # | 입력 또는 조건 | 기대 | 테스트 위치 |
|---|---|---|---|
| 1 | 오래된 `expectedRevision`으로 같은 commit 결과를 재제출 | 무기록 | Task 2 T2-b |
| 2 | commit 뒤 HEAD가 더 움직인 상태에서 재제출 | 지금처럼 기록 | Task 2 T2-b |
| 3 | `failed`로 확정된 commit의 동일 재제출 | 무기록 | Task 2 T2-c |
| 4 | 한도 근처의 멀티바이트 재개 brief | 글자 수가 아닌 바이트로 판정 | Task 2 T2-e |
| 5 | `rule-pins.mjs set`에 없는 ID | exit 1, 파일 그대로 | Task 1 T1-b |

## Parallel Map

| Task | Batch | After | Paths | Shared | Serial reason |
|---|---|---|---|---|---|
| T1 기준값 도구 | 1 | — | Task 1 파일 | `MANIFEST.sha256` | T2와 manifest 공유. T2·T3이 이 도구로 검사한다 |
| T2 런타임 | 2 | T1 | Task 2 파일 | `MANIFEST.sha256` | T1, T3과 manifest 공유 |
| T3 조각과 지침 | 3 | T1, T2 | Task 3 파일 | `MANIFEST.sha256` | D-M1은 commit 재제출이 무기록이라고 적는데, 이는 RT-2 이후에만 참이다. pin과 기준값 갱신에 T1 도구를 쓴다 |

병렬 묶음은 없다. 세 작업이 모두 `MANIFEST.sha256`을 다시 만들고, T3은 T1의 도구와 T2의 동작에 의존한다. Deferred Artifacts: 없음.

---

### Task 1: 기준값 재생성 도구 (G-1~G-8)

**범위:** spec 3.4. **선행:** 없음. **AC:** AC11, AC12, AC13 일부

**Files:**
- Create: `tests/node/fixtures/rendering-baseline.mjs`, `tests/node/fixtures/rendering-baseline.json`, `tests/node/fixtures/rule-pins.mjs`, `tests/node/test-baselines.test.mjs`
- Modify: `tests/node/plan.test.mjs`(`:9`, `:227-250`), `tests/node/rule-pins.test.mjs`(`:17`, `:32-41`), `tests/node/fixtures/installed-layout.mjs`(`:76-104`), `tests/node/fixtures/pinned-outputs.json`(`:24-34`), `package.json`(`scripts`)
- 재생성: `MANIFEST.sha256` (`package.json`이 해시 대상)

**데이터 형태:**
- `rendering-baseline.json`: `{version:1, digests:{"codex:en:false":"<sha256 hex>", …8개}}`
- `rule-pins.json`: `{version:1, rules:[{id,doc,platforms,text,origin,category,mergedFrom?}]}`. 현재 마지막 ID는 `RP-1112`
- `pinned-outputs.json`: `{version, pins:[{id,kind,run,files,sources,update}], ignored}`
- `installed-layout-golden.json`: `{version:1, combinations:{"claude/omit/en":{"skills/arc/…":"<hash>"}}}`

**Interfaces (Produces):**

```js
// rendering-baseline.mjs
export function payload()                                                   // plan.test.mjs:9에서 이동
export function renderingDigest({home, platform, language, skipGlobal})     // plan.test.mjs:238-247에서 이동, hex 반환
// CLI: --write | --diff [--fixture <path>] | --profile-bytes <fragments.json>
// rule-pins.mjs
export const ws
export function targetText(platform, doc)
// CLI: check | set <id> <text> | next-id, 모두 [--fixture <path>]
// installed-layout.mjs CLI: --write | --diff [--golden <path>]
```

공통 규칙: import 시에는 `main`을 실행하지 않는다(`installed-layout.mjs:104` 방식). 잘못된 사용법은 exit 1이고 아무것도 쓰지 않는다.

- [x] **Step 1: 이동 (순수 리팩터)**
  - `payload`, digest 계산, `ws`, `targetText`를 옮기고 테스트에서 import한다. 파일 URL은 `../../`에서 `../../../`로 바뀐다.
  - `Buffer.isBuffer` 단언은 `renderingDigest` 안에 남긴다. `assert.deepEqual(fs.readdirSync(home),[])`는 테스트에 남긴다.
  - 8개 hash는 `plan.test.mjs:227-236`에서 그대로 옮긴다. 이동으로 쓰이지 않게 된 import만 지운다.
  - 실행: `ARC_MCP_SYSTEM=off node --test tests/node/plan.test.mjs tests/node/rule-pins.test.mjs` → 통과, 테스트 이름과 개수 그대로
- [x] **Step 2: 실패하는 CLI 테스트** `tests/node/test-baselines.test.mjs`. CLI는 `spawnSync(process.execPath, …)`로 저장소 루트에서 실행하고, 쓰기는 임시 복사본에만 한다.

| ID | 테스트 이름 | 단언 |
|---|---|---|
| T1-a | `rule pin CLI reports missing pins` | 실제 fixture로 `check` → 0. 복사본에서 첫 rule의 `text`를 `'absent synthetic text'`로 바꾸면 → 1, stdout에 `<id>/<platform>`이 플랫폼마다 한 줄 |
| T1-b | `rule pin CLI sets one text and prints the next id` | `set <첫 id> 'synthetic replacement'` → 0, 파싱 결과에서 그 `text`만 다름. 현재 `text`로 다시 `set` → 바이트가 원본과 같음. `set RP-9999 x` → 1, 바이트 그대로. `next-id` → stdout이 `RP-<최대 번호+1>\n` |
| T1-c | `rendering baseline CLI detects drift` | `--diff` → 0. 복사본에서 `codex:en:false`를 `'0'`으로 바꾸면 → 1, stdout에 그 key. 같은 복사본에 `--write --fixture` → 0, 바이트가 원본 fixture와 같음 |
| T1-d | `profile byte report enforces the two percent limit` | 현재 `agent-fragments.json` → 0, 출력 24줄. 복사본에서 `tester.verification-steps`의 `text`를 `'x'`로 줄이면 → 1 |
| T1-e | `installed layout diff exits 1 on drift` | golden 복사본에서 `claude/omit/en`의 hash 하나를 바꿔 `--diff --golden <copy>` → 1, stdout에 `~ claude/omit/en ` |

  - 실행: `ARC_MCP_SYSTEM=off node --test tests/node/test-baselines.test.mjs` → exit 1 (CLI 없음)
- [x] **Step 3: CLI 구현.** spec 3.4의 G-1, G-4, G-6 그대로 구현한다.
  - `--profile-bytes`: `renderAgentProfile(\`${platform}/agents/${name}\`, readAgentTemplate(platform, name), registry)`를 기준 registry와 현재 registry로 각각 렌더한다. `current*100 > base*102`이면 초과다.
  - `--write`와 `--diff`는 `fs.realpathSync(fs.mkdtempSync(…))`로 만든 임시 home을 쓰고 끝나면 지운다.
  - Step 2 명령 → exit 0
- [x] **Step 4: 등록.** G-7의 `package.json` scripts 두 개와 G-8을 적용한 뒤 `node scripts/update-manifest.mjs`를 실행한다.
- [x] **Step 5: 확인**

```bash
npm run check:baselines
npm run check:manifest
ARC_MCP_SYSTEM=off node --test tests/node/test-baselines.test.mjs tests/node/plan.test.mjs tests/node/rule-pins.test.mjs tests/node/installed-layout-golden.test.mjs
git diff --stat -- tests/node/fixtures/installed-layout-golden.json tests/node/fixtures/rule-pins.json
```

  마지막 명령은 출력이 없어야 한다.

**수락 기준:** 새 CLI 테스트 5개가 통과한다. 이동 대상 테스트의 이름·개수·단언이 그대로다. golden과 `rule-pins.json`이 바뀌지 않는다.

**Tester 관련 테스트:**

| 묶음 | 테스트 | 이유 |
|---|---|---|
| pinned | `npm run check:manifest`, `plan`, `installed-layout-golden`, `rule-pins` | 바꾼 파일을 고정하거나 실행 |
| exact path | `test-baselines`, `related-tests`(위 격리 명령) | 새 CLI, `pinned-outputs.json` 등록 검사(`related-tests.test.mjs:125-128`) |
| name reference | `package`, `manifest`, `test-scope-contract` | `package.json` 또는 fixture 이름 참조 |

(모두 `tests/node/<이름>.test.mjs`)

---

### Task 2: 런타임 (RT-1~RT-3)

**범위:** spec 3.3. **선행:** Task 1 커밋. **AC:** AC5, AC6, AC13 일부

**Files:**
- Modify: `src/runtime/role-bridge.mts`(`:326-327`, `:385`), `src/runtime/cooperative.mts`(`:21-32`)
- Test: `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-acceptance.test.mjs`(`:209-210`), `tests/node/runtime-git.integration.test.mjs`(`:192`), `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-bridge-run.test.mjs`(`:2387`, `:2580`), `tests/node/runtime-versions.test.mjs`(`:11`)
- 재생성: `lib/runtime/`·`shared/skill/runtime/`의 `role-bridge.mjs`와 `cooperative.mjs`(git 무시), `MANIFEST.sha256`

**Interfaces:** export와 스키마는 그대로다. 테스트는 머리말을 리터럴 상수로 둔다.

- [x] **Step 1: 실패하는 테스트**

| ID | 위치 | 변경 |
|---|---|---|
| T2-a | `runtime-cooperative.test.mjs:1115-1127` | `commit`은 orchestrator를 먼저 제출해 `result-recorded`, `results.length` 그대로, 상태 바이트 그대로를 단언한다. 그다음 tester는 기존 단언(기록됨). `assign-agent`는 기존 단언과 순서 그대로. 순서를 바꾸는 이유: tester 제출이 `unmatched-result`를 남기면 RT-2 조건이 깨진다 |
| T2-b | 같은 파일, 신규 `identical commit result after settlement records nothing` | 아래 코드 |
| T2-c | 같은 파일, 신규 `identical failed commit result records nothing` | `:916-928` 방식으로 `commit:T2` intent를 `failed`로 확정(버전 변경 없이)한 뒤 같은 `result`를 재제출 → `result-recorded`, 바이트 그대로 |
| T2-d | `role-bridge-resume.test.mjs:289,297,325`, `role-bridge-run.test.mjs:2387,2580` | 기대값 앞에 `RESUME_PREAMBLE`을 붙인다. `:289`와 `:325`는 stdin, `:297`과 `:2580`은 `brief.md`, `:2387`은 `startsWith` |
| T2-e | `role-bridge-resume.test.mjs`, 신규 2개 | ① `resume preamble stays within 200 bytes`. ② `resume brief limit includes the preamble`: `completedClaude(t)` 뒤 `max=262144-Buffer.byteLength(RESUME_PREAMBLE)`. `''`, `'a'.repeat(max+1)`, `'가'.repeat(Math.floor(max/3)+1)` → `deny`와 `invalid_request`. `'a'.repeat(max)` → `allow`, `settle` 후 stdin 바이트 262144 |
| T2-f | `runtime-acceptance.test.mjs:209-210` | 마지막 동일 `reconcile`의 기대를 `'allow'`와 `['cooperative.result-recorded']`로 바꾼다. git 증거를 읽기 전에 반환하므로 `Array(6)`은 `Array(5)`가 된다. `commits.length===1`은 유지 |
| T2-g | `runtime-git.integration.test.mjs:192` | 두 번째 호출 `mutate('reconcile',{intentId,result},3)`만 기대 exit 0으로 바꾸고 `ruleIds`를 단언한다. 첫 번째 `cli(...)`는 같은 requestId라 `cooperative.replay`(`cooperative.mts:88-89`)이므로 3 그대로 |

```js
test('identical commit result after settlement records nothing',async t=>{
 const f=await unrevisedDocumentsWorkflow(t),readGit=async()=>f.git;
 const accepted=await f.accept(readGit),intent=await f.prepare('commit',{acceptanceId:accepted.requestId},readGit);
 const head='c'.repeat(40),target={...f.target,head};
 const git={...f.git,target,stagedPaths:[],commit:{commit:head,parent:f.target.head,tree:f.git.indexTree,paths:['code.mjs'],head}};
 let requests=0;
 const submit=async(command,data,{observed=target,...input}={})=>f.run(command,{
  requestId:'settle:'+requests++,expectedRevision:(await f.readState()).revision,actor:f.approval.actor,intentId:intent.requestId,
  result:{status:'succeeded',messageRef:'operator:commit',data},...input,
 },{observe:async()=>observed,readCommitGit:async()=>git});
 const unmatched=async()=>(await f.readState()).unresolved.filter(u=>u.kind==='unmatched-result').length;
 assert.equal((await submit('result',{commit:head})).decision,'allow');
 const settled=await fs.readFile(f.statePath);
 for(const input of [{},{expectedRevision:0}]){
  const repeated=await submit('reconcile',{commit:head},input);
  assert.equal(repeated.decision,'allow',repeated.reason);
  assert.deepEqual(repeated.ruleIds,['cooperative.result-recorded']);
  assert.deepEqual(await fs.readFile(f.statePath),settled);
 }
 assert.equal(await unmatched(),0);
 for(const [data,input] of [
  [{commit:'d'.repeat(40)},{}],
  [{commit:head},{actor:{id:'tester',role:'tester'}}],
  [{commit:head},{observed:{...target,head:'e'.repeat(40)}}],
 ]){
  await fs.writeFile(f.statePath,settled);
  const recorded=await submit('reconcile',data,input);
  assert.ok(!recorded.ruleIds.includes('cooperative.result-recorded'));
  assert.equal(await unmatched(),1);
 }
});
```

  - 실행: `ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-git.integration.test.mjs tests/node/role-bridge-resume.test.mjs` → exit 1. 실패는 T2-a~T2-g에서만 나온다(T2-e ①은 통과해도 된다).
- [x] **Step 2: RT-1 구현.** 상한 검사만 `Buffer.byteLength(RESUME_PREAMBLE+brief,'utf8')`로 바꾸고 `bytes<1`은 원래 `brief`로 검사한다. `:385`에는 `brief:RESUME_PREAMBLE+brief`를 넘긴다.
- [x] **Step 3: RT-2 구현.** `cooperative.mts:24-25`만 바꾼다. 나머지 조건은 `:27-31`과 `:95`가 이미 검사한다.

```ts
 const commit=intent.operation==='commit';
 if(!commit&&!['check','review'].includes(intent.operation))return;
 if(input.actor.role!=='orchestrator'){if(commit)return;return {/* 기존 result-actor 응답 그대로 */};}
```

- [x] **Step 4: 생성과 hash 교체**

```bash
node scripts/build.mjs
node -e "import('./lib/runtime/bootstrap.mjs').then(async m=>console.log((await m.cooperativeVersions()).runtimeHash))"
node scripts/update-manifest.mjs
```

  두 번째 명령의 출력으로 `runtime-versions.test.mjs:11`의 `baselineHash`를 바꾼다. `:9-10`은 그대로 둔다.
- [x] **Step 5: 확인**

```bash
node scripts/build.mjs --check
npm run check:manifest
npm run check:baselines
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-git.integration.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/runtime-versions.test.mjs tests/node/runtime-ts-contract.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs
```

  `check:baselines`는 갱신 없이 통과해야 한다. golden은 런타임을 고정값 `runtime-entry`로만 기록하고(`installed-layout.mjs:60-62`), 렌더 기준값의 런타임 입력은 `git-query`뿐이다(`plan.test.mjs:9`). 차이가 나오면 갱신하지 말고 보고한다.

**수락 기준:** AC5와 AC6을 만족한다. 첫 실행 brief 테스트(`role-bridge-run.test.mjs:305,312,340`)는 고치지 않고 통과한다. 생성물이 최신이다.

**Tester 관련 테스트:**

| 묶음 | 테스트 | 이유 |
|---|---|---|
| pinned | `runtime-versions`, `runtime-ts-contract`, `installed-layout-golden`, `npm run check:manifest` | hash, export, 설치 결과 고정 |
| exact path | `runtime-{cooperative,acceptance,assets,assignment,evaluate,legacy-plan-amend,schema,store,target-preparation,target-preparation.integration,verification,workflow.integration}`, `role-bridge-{resume,observe-wait,support}`, `role-dispatch-cleanup`, `role-routing-anchor`, `role-supervisor-descendants`, `anchor-flip`, `dispatch-lease-v2`, `gemini-bridge`, `gemini-composite`, `grok-bridge`, `host-gemini-grok`, `platform-registry`, `manifest` | `cooperative.mjs` 또는 `role-bridge.mjs` 경로 참조 |
| exact path (직렬) | `role-bridge-run`, `role-routing-dispatch` | 같은 이유, `--test-concurrency=1` |
| name reference | `runtime-git.integration`(위 환경 변수 필요), `mcp-tools`, `mcp-build`, `cooperative-cli-examples` | `reconcile` 흐름, 생성 검사, 입력 스키마 |

---

### Task 3: 역할 조각과 공유 지침 (3.1, 3.2, 3.5)

**범위:** spec 3.1, 3.2, 3.5. **선행:** Task 1, Task 2 커밋. **AC:** AC1~AC4, AC7~AC10, AC13~AC15

**Files:**
- Modify: `lib/prompts/agent-fragments.json`, `shared/skill/references/{coordination-common,handoff-common,verification-common,handoff-prep-common,cooperative-cli}.md`
- Test: `tests/node/fixtures/rule-pins.json`, `tests/node/cooperative-cli-examples.test.mjs`(`:39-40`)
- 재생성: `tests/node/fixtures/rendering-baseline.json`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**데이터 형태:** `agent-fragments.json`은 `{fragments:[{id,text}], targets:[{path,fragments:[id]}]}`이고 `text`는 줄바꿈이 `\n`인 한 줄 문자열이다. 바꿀 `text`는 spec 3.1의 네 id뿐이다. pin 형식은 Task 1과 같다.

- [x] **Step 1: 기대값 먼저 (RED)**
  - `node tests/node/fixtures/rule-pins.mjs next-id` → `RP-1113`. 여기서부터 spec 3.5 표 순서대로 신규 pin 10개를 `rules` 끝에 더한다.
  - D-B2 pin의 `text`는 추가하는 표의 연속한 세 행 전체를 `\n`으로 이은 것이다. 그래야 AC3의 세 필드가 모두 검사된다.
  - `node tests/node/fixtures/rule-pins.mjs set RP-859 '<R-A2 문장>'` (작은따옴표로 감싼다. 문장에 작은따옴표가 없다)
  - `cooperative-cli-examples.test.mjs`의 필수 목록에 `'prepare review'`를 더한다.
  - `node tests/node/fixtures/rule-pins.mjs check` → exit 1, 11개 ID × 4개 플랫폼 = 44줄
  - `node --test tests/node/cooperative-cli-examples.test.mjs` → exit 1, `missing example: prepare review`
- [x] **Step 2: 조각 수정.** R-A1(두 곳), R-A2, R-F1, R-F2. `tester.verification-steps` step 2에서 R-A2는 기존 RP-859 자리에 두고 R-A1은 step 2 맨 끝에 둔다(순서 검사 `agent-fragments.test.mjs:159`).
- [x] **Step 3: 문서 수정.** D-B2, D-L1, D-D3, D-M1(두 문서), D-K1, D-E1. D-E1은 "Prepare the check" 절과 "Record the check result" 절 사이(`cooperative-cli.md:97`)에 둔다. 최상위 `requestId`, `expectedRevision`, `actor`(orchestrator)는 `:67-74` 예시를 따르고, 작은 객체는 한 줄로 써서 D-E1 전체를 900B 이하로 한다.
- [x] **Step 4: 재생성**

```bash
node tests/node/fixtures/rule-pins.mjs check
node scripts/update-manifest.mjs
npm run update:baselines
```

  다른 기존 pin이 `check`에 걸리면 spec 3.5의 마지막 항목을 따른다.
- [x] **Step 5: 크기 측정 (AC14).** 아래를 `$TMPDIR/ac14.sh`로 저장하고 `bash "$TMPDIR/ac14.sh"`를 실행한다 → exit 0

```bash
set -euo pipefail
base=7698a7b6
git show "$base:lib/prompts/agent-fragments.json" > "$TMPDIR/base-fragments.json"
node tests/node/fixtures/rendering-baseline.mjs --profile-bytes "$TMPDIR/base-fragments.json"
total=0
for f in coordination-common handoff-common handoff-prep-common verification-common cooperative-cli; do
  p="shared/skill/references/$f.md"
  delta=$(( $(wc -c < "$p") - $(git show "$base:$p" | wc -c) ))
  echo "$f $delta"; total=$((total + delta))
done
echo "total $total"; [ "$total" -le 2500 ]
```

  프로필이 +2%를 넘으면 승인된 문장을 줄이지 말고, 측정표 전체를 붙여 보고한다. 문서 합계가 넘으면 D-E1의 JSON 공백부터 줄인다.
- [x] **Step 6: 확인**

```bash
npm run check:baselines
npm run check:manifest
npm run check:role-policy
ARC_MCP_SYSTEM=off node --test tests/node/rule-pins.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/agent-fragments.test.mjs tests/node/composite-instructions.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/plan.test.mjs tests/node/installed-layout-golden.test.mjs
python3 -m unittest tests/test_arc_policy.py tests/test_harness_contract.py tests/test_claude_payload.py
```

**수락 기준:** AC1~AC4, AC7~AC10, AC14, AC15를 만족하고 생성물이 최신이다.

**Tester 관련 테스트:**

| 묶음 | 테스트 | 이유 |
|---|---|---|
| pinned | `rule-pins`, `plan`, `installed-layout-golden`, `npm run check:manifest` | 문장, 렌더 결과, 설치 결과 고정 |
| exact path | `agent-fragments`, `cooperative-cli-examples`, `parallel-plan-contract`, `test-scope-contract`, `instruction-language`, `run-mode-contract`, `test-baselines`, `manifest`, `package`, `upgrade-harness`, Python 3개 | 바꾼 파일을 직접 읽음 |
| name reference | `composite-instructions`, `global-config`, `role-policy`, `instruction-layout`, `package-references`, `gemini-composite`, `related-tests`(격리 명령) | `rule-pins.json` 또는 참조 문서 사용 |

---

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P1 | 런타임(T2)을 지침(T3)보다 먼저 한다. | D-M1 문장은 RT-2 이후에만 참이다. |
| P2 | `--golden <path>`와 `--fixture <path>` 옵션을 더한다. | 임시 복사본으로 시험하려면 필요하다. |
| P3 | D-B2 pin에 표의 세 행 전체를 넣는다. | 한 행만 고정하면 AC3의 나머지 필드를 검사하지 못한다. |
| P4 | T2-a에서 commit은 orchestrator를 먼저 제출한다. | tester 제출이 남긴 `unmatched-result`가 무기록 조건을 깨뜨린다. |
| P5 | T2-b는 `unrevisedDocumentsWorkflow`를 쓴다. | 실제 accept와 commit prepare 경로를 갖췄다. |
| P6 | AC14를 T3과 최종에서 두 번 잰다. | 초과를 마지막에 발견하면 재호출이 늘어난다. |
| P7 | `baselineHash`는 명령으로 읽는다. | 옮겨 적는 실수를 막는다. |

**사전 확인 (Orchestrator, 저장소 밖 복사본):** RT-1·RT-2, T2-b 코드, spec 3.1·3.2의 문장(D-E1 제외)을 적용해 실행했다. T2-b는 통과했고, 깨지는 기존 테스트는 T2-d·T2-f·T2-g와 기준값·pin·`baselineHash`뿐이었다. Python 196개가 통과했고 참조 문서 4개의 증가는 1,294B다. CLI(Task 1)와 D-E1은 시험하지 않았다.

## AC 대응

| AC | 작업 | AC | 작업 |
|---|---|---|---|
| AC1, AC2, AC3, AC4 | Task 3 | AC11, AC12 | Task 1 |
| AC5, AC6 | Task 2 | AC13 | Task 1·2·3, 최종 |
| AC7, AC8, AC9, AC10 | Task 3 | AC14 | Task 3, 최종 |
| | | AC15 | Task 3 |

## 최종 검증

**전체 회귀:** 실행 여부는 final-mode Tester를 배정하기 전에 Orchestrator가 사용자에게 묻는다.

**관련 테스트 합본 (출처 작업)**

| 출처 | 테스트 |
|---|---|
| T1 | `test-baselines`, `plan`, `rule-pins`, `installed-layout-golden`, `related-tests`, `package`, `manifest`, `test-scope-contract` |
| T2 | Task 2 Tester 표 전체 |
| T3 | Task 3 Tester 표 전체 |

**계약 테스트와 검사 스크립트:** `rule-pins`, `agent-fragments`, `composite-instructions`, `parallel-plan-contract`, `test-scope-contract`, `run-mode-contract`, `runtime-ts-contract`, `runtime-versions`, `cooperative-cli-examples`, Python 3개, `node scripts/build.mjs --check`, `npm run check:manifest`, `npm run check:role-policy`, `npm run check:baselines`

**작업 간 겹침 (재확인 대상)**

| 파일 | 작업 | 재확인 |
|---|---|---|
| `MANIFEST.sha256` | T1, T2, T3 | `npm run check:manifest` |
| `rendering-baseline.json` | T1, T3 | `plan` |
| `rule-pins.json` (T1은 읽기만) | T1, T3 | `test-baselines`, `rule-pins` |
| `cooperative-cli.md`의 결과 설명과 RT-2 동작 | T2, T3 | `runtime-cooperative`, `cooperative-cli-examples` |

**잠정 trigger 판정:** 해당한다고 본다. 여러 역할이 쓰는 `result`/`reconcile` 응답 의미와 재개 경로가 바뀌고, 공용 fixture와 설치 산출물도 바뀐다. 전체 회귀를 하지 않을 때의 대체 검사는 위 합본, 계약 테스트와 검사 스크립트, 아래 동작 확인이다.

**최종 동작 확인:** 도구는 `node`, `git`(읽기), `wc`, `bash`. 별도 게이트는 없다.
- AC14: Task 3 Step 5의 스크립트를 최종 HEAD에서 다시 실행 → exit 0
- AC13: `npm run check:baselines`, `npm run check:manifest`, `npm run check:role-policy`, `tests/node/runtime-versions.test.mjs`

**최종 Reviewer:** 위험이 중간이므로, 모든 작업이 수락되고 final-mode Tester가 끝난 뒤 전체 변경을 한 번 검토한다.
