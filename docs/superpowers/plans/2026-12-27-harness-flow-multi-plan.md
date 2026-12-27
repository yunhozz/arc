# 작업 흐름 정리와 여러 계획 지원 구현 계획

> 각 단계는 체크박스(`- [ ]`)로 진행을 표시한다. 체크박스는 커밋 단위가 아니다. 최상위 task 하나가 집중 커밋 하나이고, 커밋은 Orchestrator가 수락한 뒤 만든다.

**Goal:** 한 설계 문서에 plan이 여러 개인 작업을 한 workflow로 처리하고, 흐름 조사 34개 항목과 D-1부터 D-3까지를 spec의 결론대로 반영한다.

**Architecture:** 문서 집합 판정은 `hasExactPlanningKinds` 한 곳을 넓히고, `kind`로만 문서를 찾던 곳은 경로까지 비교한다. 기존 실패 처리 순서는 runtime을 바꾸지 않고 테스트로 먼저 확인한 뒤 안내 문장을 바꾼다. 의미 변경과 공통화는 다른 task로 나눈다.

**Tech Stack:** Node.js ESM, TypeScript(`src/runtime/*.mts` → `node scripts/build.mjs`), `node --test`, Python `unittest`, Markdown 지시 파일.

**Spec:** `docs/superpowers/specs/2026-12-27-harness-flow-multi-plan-design.md`, 현재 SHA-256 `2514610ab72907cd5b0169feabee40f188b256d39dba30a9c83a7a52fc3dc216`. 사용자가 2026-12-27에 승인한 v1은 `5254ccaf39df2cdfb4c0dee627e06413b17b1bb74c90e74b64b4947782f0626f`이고, 이후 변경(spec 12절 O-4부터 O-7)은 이 계획의 승인 요청에 첨부한다.

**수준과 위험:** Architectural(A2), significant, Supervised.

## Global Constraints

- 작업 위치는 `/Users/yunho/Desktop/project/arc`, branch `feat/harness-flow-multi-plan`이다. 기준 HEAD(BASE)는 `250dc6eed9d4b5b129638b6b5076e6323d9f081e`다.
- 이 계획의 `R/`은 `shared/skill/references/`, `P/`는 `claude`, `codex`, `gemini`, `grok` 각각의 `skill/references/`다. `파일:줄`은 BASE의 번호다. 앞 task가 줄을 옮겼으면 `git show 250dc6eed9d4b5b129638b6b5076e6323d9f081e:<path>`로 원문을 읽고 문장으로 위치를 찾는다.
- 영어 규칙 문안은 spec 5절과 6절의 인용문을 글자 그대로 복사한다. 이 계획은 문안을 다시 적지 않고 절 번호로 가리킨다.
- 새 문장에 "review only", "if needed"를 쓰지 않는다(`tests/test_arc_policy.py:1000-1025`).
- 저장 필드, `schemaVersion`, runtime 버전 문자열 `cooperative-9`, 새 export는 바꾸거나 더하지 않는다.
- `[ARC role policy: contract begin]`과 `[ARC role policy: contract end]` 사이는 직접 고치지 않는다. `npm run update:role-policy`로 만든다.
- `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`은 Git이 추적하지 않는 빌드 결과다. 직접 고치지 않고 `node scripts/build.mjs`로 만든다.
- Implementer와 Tester는 Git 상태를 바꾸지 않는다. `git show`, `git diff`, `git ls-tree`, `git archive` 같은 읽기 명령만 쓴다. 테스트가 임시 폴더에 만드는 저장소는 예외다.
- 범위 밖: 버전 올리기, push, 배포, ARC 재설치, 과거 spec과 plan 수정, 분야별 안내서.
- 승인 목록에 없는 검사가 깨지면 spec 8절의 예외(옮긴 문단을 플랫폼 파일에서 직접 읽었거나, spec이 바꾸기로 한 문장을 고정한 경우)일 때만 고치고 대조표에 적는다. 다른 이유면 멈추고 돌려준다.
- 분량이 AC-9 기준을 넘으면 내용을 줄이지 않는다. 멈추고 측정값을 돌려준다.

### task 등록 규칙

모든 task를 workflow에 등록할 때 `paths`는 아래 task의 `Paths`에 다음 두 절대 경로를 더한 것이다. 두 문서가 빠지면 runtime이 등록을 보류한다(`src/runtime/verification.mts:168-169`).

- `/Users/yunho/Desktop/project/arc/docs/superpowers/specs/2026-12-27-harness-flow-multi-plan-design.md`
- `/Users/yunho/Desktop/project/arc/docs/superpowers/plans/2026-12-27-harness-flow-multi-plan.md`

Implementer의 `assign-agent` 경로와 `allowedPaths`에는 두 문서를 넣지 않는다. 진행 기록은 Orchestrator가 쓴다. 두 문서는 모든 task가 공유하는 Orchestrator 소유 문서이므로 아래 `Paths` 겹침 비교에서 뺀다.

### 공통 명령

```bash
# 빌드
node scripts/build.mjs
# 바뀐 파일의 관련 테스트 찾기
node scripts/related-tests.mjs <바뀐 경로...>
# 단일 테스트 파일
ARC_MCP_SYSTEM=off node --test tests/node/<이름>.test.mjs
# 실제 Git을 쓰는 사례 포함
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/<이름>.test.mjs
# rule pin
node tests/node/fixtures/rule-pins.mjs check
node tests/node/fixtures/rule-pins.mjs next-id
node tests/node/fixtures/rule-pins.mjs set <id> <text>
# 플랫폼별 분량
for p in claude codex gemini grok; do printf '%s ' "$p"; cat $p/skill/references/*.md shared/skill/references/*.md | wc -c; done
```

### 문장 대조 명령

BASE에 있던 줄 가운데 지금 그 플랫폼의 적용 본문 어디에도 없는 줄을 출력한다. 문장이 엉뚱한 절에 들어갔거나 중복된 것은 찾지 못하므로 대조표를 대신하지 않는다.

```bash
cat > "${TMPDIR:-/tmp}/arc-line-check.mjs" <<'EOF'
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
const base='250dc6eed9d4b5b129638b6b5076e6323d9f081e';
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'});
const ws=s=>s.replace(/\s+/g,' ').trim();
for(const p of ['claude','codex','gemini','grok']){
 const dirs=[`${p}/skill/references`,'shared/skill/references'];
 const now=ws(dirs.flatMap(d=>fs.readdirSync(d).filter(n=>n.endsWith('.md')).map(n=>fs.readFileSync(`${d}/${n}`,'utf8'))).join('\n'));
 for(const d of dirs)for(const n of git('ls-tree','--name-only',`${base}:${d}`).trim().split('\n').filter(n=>n.endsWith('.md')))
  git('show',`${base}:${d}/${n}`).split('\n').forEach((line,i)=>{
   const text=ws(line);
   if(text&&!now.includes(text))console.log(`${p}|${d}/${n}:${i+1}|${text.slice(0,160)}`);
  });
}
EOF
node "${TMPDIR:-/tmp}/arc-line-check.mjs"
```

### 대조표

HF-03부터 HF-07까지의 Implementer는 보고에 `파일:줄 | 이전 | 이후 | 유형(이동, 통합, 의미 변경, 추가) | 근거` 표를 넣는다. 위 명령이 출력한 줄은 모두 표에 있어야 한다. 표는 저장소 파일이 아니며 Orchestrator가 canonical 기록에 보관한다.

### rule pin 규칙

- pin ID는 지우지 않는다. `set`은 `text`만 바꾼다. `doc`은 `tests/node/fixtures/rule-pins.json`에서 직접 고친다.
- 같은 `doc`과 `text`를 가진 pin은 서로의 `mergedFrom`에 상대 ID를 모두 적는다(`tests/node/rule-pins.test.mjs:43-48`).
- pin 문장을 다른 테스트 파일에 글자 그대로 쓰지 않는다. 테스트는 `pinText('<ID>')`로 읽는다(`tests/node/rule-pins.test.mjs:136`).

## Parallel Map

| Batch | Task | After | 같은 batch와 경로 겹침 |
|---|---|---|---|
| B1 | HF-01 | none | 단독 |
| B2 | HF-02, HF-03 | HF-01 | 없음 |
| B3 | HF-05 | HF-03 | 단독 |
| B4 | HF-04 | HF-01, HF-02, HF-03, HF-05 | 단독 |
| B5 | HF-06 | HF-04 | 단독 |
| B6 | HF-07 | HF-06 | 단독 |
| B7 | HF-09 | HF-07 | 단독 |
| B8 | HF-08 | HF-01, HF-02, HF-03, HF-04, HF-05, HF-06, HF-07, HF-09 | 단독 |
| B9 | HF-10 | HF-08, 최종 Reviewer 지적 | 단독 |

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `tests/node/fixtures/installed-layout-golden.json` | `npm run update:baselines` | `npm run check:baselines` | HF-08 |
| `tests/node/fixtures/rendering-baseline.json` | `npm run update:baselines` | `npm run check:baselines` | HF-08 |
| `MANIFEST.sha256` | `node scripts/update-manifest.mjs` | `npm run check:manifest` | HF-08 |

HF-08을 뺀 모든 task는 이 세 파일을 고치지 않는다. 이 파일들의 불일치만으로 실패하는 `installed-layout-golden.test.mjs`, `plan.test.mjs`, `test-baselines.test.mjs`, `npm run check:baselines`, `npm run check:manifest`는 Tester 지시의 `deferredChecks`에 넣는다. 다른 이유의 실패는 그 task의 실패다. HF-08이 커밋될 때까지 push, merge, publish를 요청하지 않는다.

`rule-pins.json`, `instruction-contracts.json`, `runtime-versions.test.mjs`는 미루지 않고 바꾼 task 안에서 맞춘다.

## Review Focus

| 실패 방식 | 확인하는 테스트 | Task |
|---|---|---|
| 첫 plan stage가 목록의 다른 plan에 연결됨 | T-3: 목록에서 둘째인 plan을 첫 stage로 기록하고 원래 checkout 경로를 다르게 함 | HF-01 |
| 같은 plan을 상대 경로와 절대 경로로 두 번 적어 빠진 plan을 가림 | T-2: 문서 수는 맞지만 plan 하나가 두 번 든 승인 보류 | HF-01 |
| 문서 순서만 다른 승인이 거부됨 | T-2: 순서를 바꾼 승인 허용 | HF-01 |
| plan A의 진행 기록이 커밋된 뒤 plan B를 바꾸면 A의 문서 변경으로 오인됨 | T-6: A의 체크박스 커밋 뒤 B 변경 허용 | HF-01 |
| 여러 기존 실패 중 일부만 닫힌 채 follow-up이 수락됨 | T-8: finding 둘 중 하나만 recheck한 수락 보류 | HF-02 |

---

### HF-01: 여러 plan을 받는 runtime

**Goal:** spec 3절을 구현하고 T-1부터 T-7까지로 고정한다. (AC-1, AC-2, AC-3, AC-4, 항목 4의 runtime 부분)

**Files:**
- Modify: `src/runtime/schema.mts:76-80`, `src/runtime/cooperative-schema.mts:40-49`, `src/runtime/target-preparation.mts:60`, `src/runtime/cooperative.mts:139,152-171`, `src/runtime/evaluate.mts:241`, `src/runtime/git-evidence.mts:62`
- Test: `tests/node/runtime-target-preparation.test.mjs`, `tests/node/runtime-cooperative.test.mjs`, `tests/node/runtime-assignment.test.mjs`, `tests/node/runtime-git-evidence.test.mjs`, `tests/node/runtime-workflow.integration.test.mjs`
- Modify: `tests/node/fixtures/cooperative-assignment.mjs`, `tests/node/fixtures/instruction-contracts.json:175,178,179,182,188,200`, `tests/node/runtime-versions.test.mjs:11`
- 변경 없음(이유): `src/runtime/{assignment,gate,acceptance,verification,role-routing,role-dispatch-store}.mts`, `src/mcp/tools.mts` — 문서 수를 제한하지 않거나 바뀐 함수를 그대로 호출한다. `src/runtime/{ui-evidence,ui-skills}.mts` — 범위 밖

**Parallel:**
- Batch: B1
- After: none
- Paths: 위 Modify와 Test의 14개 파일
- Shared: 빌드 결과 `lib/`와 `shared/skill/runtime/` (in-task), `tests/node/fixtures/instruction-contracts.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: none

**Interfaces:**
- Produces: `hasExactPlanningKinds(documents: unknown, kinds: string[]): boolean`(이름과 인자 유지). HF-02는 빌드된 runtime과 아래 `multiPlanRepo` helper를 쓴다.

**고정하는 곳:** `instruction-contracts.json:174-203`의 해시(검사: `instruction-layout.test.mjs:107-109`), `runtime-versions.test.mjs:11`의 전체 runtime 해시. `npm run update:baselines`는 둘 다 갱신하지 않는다.

- [x] **1. T-1 작성** — `runtime-target-preparation.test.mjs`의 기존 표 테스트(`:299`)는 기대값을 바꾸지 않고 새 테스트를 더한다.

```js
const secondPlan={kind:'plan',path:'plan-b.md'};
const manyPlans=n=>Array.from({length:n},(_,i)=>({kind:'plan',path:`plan-${i}.md`}));
test('target intent accepts several plans and rejects invalid document sets',async t=>{
 const [design,plan]=plannedDocuments,[spec]=architecturalDocuments;
 const incomplete='Approved depth requires its complete document set',invalid='Invalid target preparation record';
 for(const [id,documents,reason] of [
  ['design and two plans',[design,plan,secondPlan]],
  ['sixteen documents',[design,...manyPlans(15)]],
  ['seventeen documents',[design,...manyPlans(16)],incomplete],
  ['no plan',[design],incomplete],
  ['two designs',[design,{kind:'design',path:'design-b.md'},plan],invalid],
  ['same path twice',[design,plan,plan],invalid],
 ])await t.test(id,async t=>{
  const {send,intent}=await approvedDepthIntent(t,{documents});
  const result=await send('target-preparation','intent',intent);
  assert.equal(result.decision,reason?'hold':'allow',result.reason);
  if(reason)assert.equal(result.reason,reason);
 });
 await intentStart(t,[spec,plan,secondPlan]);
 const {f}=await intentStart(t),stored=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 const twoSpecs={...stored.targetIntents[0],documents:[spec,{kind:'spec',path:'spec-b.md'},plan]};
 assert.throws(()=>preparation.validateTargetPreparationRecord('intent',twoSpecs),/Invalid target preparation intent/);
});
```

- [x] **2. T-2, T-3 helper 작성** — `runtime-cooperative.test.mjs`에 이 파일 전용 helper `preparedPlans(t,{depth,documents,first,movedSource})`를 둔다. `runtime-target-preparation.test.mjs:336-619`의 호출 순서를 따른다.
  1. `start(t)` 뒤 `f.args.readChanges=async()=>({tasks:{},final:hash,transitionSnapshot:{index:[],files:[]}})`를 넣는다.
  2. 준비 승인, intent, 첫 stage 승인과 등록, `planner-call`, `chatDraft` 결과, checkpoint, branch transition을 기록한다. Planned의 첫 stage는 `first` 경로의 plan, Architectural은 spec이다.
  3. `movedSource`가 참이면 transition 뒤 저장 상태에서 세 값을 `path.join(f.dir,'source')` 기준으로 바꾼다. `targetIntents[0].sourceTarget.realpath`, 같은 준비 승인 기록의 `data.targetPreparation.sourceTarget.realpath`, 첫 stage의 `document.path`다. worktree로 옮긴 workflow가 남기는 모양이다.
  4. 문서마다 서로 다른 내용을 현재 대상에 쓰고, 첫 stage를 `planner-review`로 확인한다. 나머지 plan은 stage 승인과 등록, `planner-call`, `planner-evidence` 둘, `planner-result`, `planner-review`를 거친다. Architectural은 spec의 `destination` 기록과 `prerequisiteRefs`도 넣는다.
  5. `{f, send, documents}`를 돌려준다. `documents`는 `{kind, path(절대), contentHash}` 배열이다. 해시는 `node:crypto`의 `createHash('sha256')`로 계산한다.

- [x] **3. T-2 사례 작성** — spec+plan 둘을 준비하고 다음을 단언한다.

| 승인 입력 | 결과와 이유 |
|---|---|
| 문서 셋 | `allow` |
| 순서를 바꾼 문서 셋 | `allow` |
| `plan-b.md`를 뺀 둘 | `hold`, `Current reviewed bytes required for every approved document` |
| 집합에 없는 `plan-c.md`를 더한 넷 | 같음 |
| `plan.md`를 상대 경로와 절대 경로로 두 번, `plan-b.md` 없음 | 같음 |
| 단일 승인 `{kind:'plan', path:'plan-c.md'}` | `hold`, `Current reviewed destination bytes required for approval` |
| 단일 승인 `{kind:'plan', path:'plan-b.md'}`와 현재 해시 | `allow` |

- [x] **4. T-3 사례 작성**
  - Planned `[design, plan-b.md, plan.md]`에서 `first:'plan.md'`, `movedSource:true`: 첫 stage 확인, `plan-b.md` stage 등록, 세 문서 승인이 모두 `allow`.
  - 같은 상태에서 `plan-c.md` stage 등록은 `hold`, `Plan path must match the prepared target intent`.
  - Architectural에서 spec `destination` 기록이 없으면 두 plan stage 모두 `hold`, `Reviewed spec prerequisite is required for plan drafting`.

- [x] **5. T-4 작성** — `runtime-assignment.test.mjs`의 `fixture()`에 문서 목록 인자를 더하고 기본값은 지금의 `spec.md`, `plan.md`로 둔다. plan 둘을 모두 적은 배정은 `allow`다. `arguments.documents`에서 하나를 빼고 `git.docsCommit`은 셋으로 두면 `assertDocumentHold`로 확인한다. 이유 문자열은 `assignment.mts`의 `documentReason` 값이다.

- [x] **6. T-5 작성** — `runtime-git-evidence.test.mjs`에서 문서 셋을 읽도록 `runner`의 `ls-files`, `ls-tree`, `diff-tree`, `show` 응답을 넘긴다. 문서 셋만 든 커밋은 통과하고, `code.mjs`가 섞이면 reject된다.

- [x] **7. T-6 작성** — `runtime-workflow.integration.test.mjs`에 `multiPlanRepo(t,{scope})` helper를 둔다. `:153-165`의 실제 Git 방식으로 `spec.md`, `plan-a.md`(`- [ ] alpha-T1\n`), `plan-b.md`(`- [ ] beta-T1\n`)를 한 커밋에 넣고 한 workflow에서 승인한다. helper는 `{root, git, args, invoke, submit, status, documents, register, checkAndAccept, commitTask, revise}`를 돌려준다. `revise`는 바꾼 plan마다 `saveRevisionCopy`(`lib/runtime/handoff-record.mjs`)로 사본을 저장한 뒤 `documentRevision`이 든 승인을 기록한다. 모든 테스트는 기존과 같은 `ARC_RUN_GIT_INTEGRATION` 조건을 쓴다.

| 사례 | 단언 |
|---|---|
| spec 1+plan 2, `planningDepth:'Planned'`인 design 1+plan 2 | `alpha-T1`, `beta-T1` 모두 배정, 검사, 수락, 커밋까지 `allow` |
| `alpha-T1` 커밋에 `- [x] alpha-T1` 포함, 두 task 커밋, `final` 검사 `passed`, 그 뒤 `plan-b.md`에 `beta-T2`를 더하고 `affectedTaskIds:['beta-T2']` | 승인 `allow`. `alpha-T1`의 task 상태, 수락, 커밋이 전과 `deepEqual`. `final` 검사의 `stale===true` |
| `alpha-T1`이 수락만 된 상태에서 `plan-b.md` 변경, `affectedTaskIds:['beta-T1']` | `hold`, `/Accepted tasks that own a revised document/` |
| 커밋 전 두 plan을 함께 변경 | `documentRevision.documents` 둘인 승인 `allow` |
| `plan-b.md` 변경 뒤 `alpha-T1`을 먼저 수락 | B의 변경이 `alpha-T1` 커밋에 실리고 `reconcile`이 `allow` |

- [x] **8. T-7 작성** — `runtime-cooperative.test.mjs`에 BASE가 저장하는 2문서 상태를 `revisionWorkflow`와 같은 필드의 literal로 둔다. `versions`만 현재 값으로 채운다. `status`가 `allow`이고 읽은 `records`, `tasks`, `commits`가 입력과 같으며, 다음 단계인 plan 변경 승인이 `allow`인지 단언한다.

- [x] **9. 실패 확인**

```bash
node scripts/build.mjs
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/runtime-target-preparation.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-assignment.test.mjs tests/node/runtime-git-evidence.test.mjs tests/node/runtime-workflow.integration.test.mjs
```

Expected: plan이 둘 이상인 문서 집합을 `allow`로 기대한 사례가 실패한다. T-1은 `Invalid target preparation record`, T-4는 `documentReason` 보류, 두 plan 동시 변경은 `Cooperative schema` 오류다. T-5, T-7, 거부 사례와 기존 테스트는 구현 전에도 통과할 수 있다. 이들은 현재 동작을 고정하는 테스트라고 보고에 적는다.

- [x] **10. runtime 구현**

```ts
// src/runtime/schema.mts
const MAX_PLANNING_DOCUMENTS=16;
export function hasExactPlanningKinds(documents:unknown,kinds:string[]){
 if(!Array.isArray(documents)||documents.length>MAX_PLANNING_DOCUMENTS||!documents.every(d=>kinds.includes(d?.kind)))return false;
 const paths=documents.map(d=>d.gitPath??d.path).filter(p=>p!==undefined);
 if(new Set(paths).size!==paths.length)return false;
 return kinds.every(kind=>{
  const count=documents.filter(d=>d.kind===kind).length;
  return kind==='plan'?count>=1:count===1;
 });
}
```

`MAX_PLANNING_DOCUMENTS`는 export하지 않는다.

```ts
// src/runtime/cooperative-schema.mts validateDocumentRevision: const documents 다음 줄에 추가하고 :47의 조건을 교체
 const singleKinds=documents.map((doc:JsonInput)=>doc?.kind).filter((kind:JsonInput)=>kind!=='plan');
   new Set(singleKinds).size!==singleKinds.length||
```

`target-preparation.mts:60`의 마지막 조건도 같은 방식으로 `plan`을 뺀 `kind`만 중복을 검사한다. `:61`의 경로 중복 검사는 그대로 둔다.

```ts
// src/runtime/cooperative.mts:139 의 document
document=intent?.documents.find((d:Dict)=>d.kind===stage?.document.kind&&path.join(intent.sourceTarget.realpath,d.path)===stage.document.path)

// :155-156
const document=intent.documents.find((d:Dict)=>d.kind===data.kind&&[d.path,path.join(state.target.realpath,d.path)].includes(data.path)),firstStage=state.plannerLedger?.stages.find((s:Dict)=>s.id===intent.firstStageId);
const stage=document&&(firstStage?.document.kind===data.kind&&firstStage.document.path===path.join(intent.sourceTarget.realpath,document.path)?firstStage:state.plannerLedger?.stages.find((s:Dict)=>s.document.kind===data.kind&&s.document.path===path.join(state.target.realpath,document.path)&&s.targetVersion===state.targetVersion));
```

`:159`의 보류 조건 맨 앞에 `!document||`를 넣고, 이제 항상 참인 경로 비교를 뺀다. `document`가 없으면 `:158`의 읽기를 건너뛴다. `:165`의 `valid`에 `documents.length===intent.documents.length`를 더한다. `:171`은 `:156`과 같은 첫 stage 경로 비교를 쓴다.

```ts
// src/runtime/evaluate.mts:241
const plannedSet=(intent:Dict|undefined)=>canonicalPlanningDepth(intent?.depth)==='Planned'&&hasExactPlanningKinds(intent!.documents,planningDocumentKinds('Planned'));
const approvedOmission=plannedSet(targetIntent)&&targetIntent!.firstStageId===data.id||plannedSet(preparedIntent);
```

`src/runtime/git-evidence.mts:62`의 `kind` 중복 검사도 `plan`을 뺀 `kind`에만 적용한다. 같은 줄의 `gitPath` 중복 검사는 그대로 둔다.

- [x] **11. 통과 확인** — 9번 명령을 다시 실행한다. Expected: 실패 0, `runtime-workflow.integration.test.mjs`의 Git 사례가 skip되지 않는다.

- [x] **12. fixture와 해시 갱신** — `cooperative-assignment.mjs`가 문서 셋의 배정을 만들 수 있게 한다. 이미 `planRef.documents`를 그대로 옮기므로 막는 곳만 고치고, 없으면 "변경 없음(이미 지원)"으로 보고한다. `shasum -a 256 {shared/skill,lib}/runtime/{evaluate,schema,git-evidence}.mjs`의 값으로 `instruction-contracts.json:175,178,179,182,188,200`만 바꾼다. `runtime-versions.test.mjs:11`의 `baselineHash`는 실패 출력의 실제 값으로 바꾸고 `:9`, `:10`은 그대로 둔다.

- [x] **13. 관련 테스트** — 위 다섯 파일에 `runtime-versions`, `instruction-layout`, `runtime-ts-contract`, `role-routing-dispatch`, `mcp-tools`와 `related-tests.mjs`가 바뀐 경로에 대해 출력한 파일을 더해 실행한다. Expected: 실패 0.

**Criteria:** T-1부터 T-7 통과. 기존 2문서 테스트의 기대값에 diff 없음. "변경 없음" 파일에 diff 없음. `runtime-exports.json`에 diff 없음.

**Tester:** 새 `mode: task` Tester. 13번 전체를 실제 Git 사례를 켜고 실행한다.

**Hold:** T-4가 `assignment.mts` 변경 없이 통과하지 않으면 멈추고 돌려준다.

---

### HF-02: 기존 실패 처리 순서 확인

**Goal:** spec 4.2절이 runtime 변경 없이 통과함을 확인한다. (AC-5, T-8)

**Files:**
- Test: `tests/node/runtime-workflow.integration.test.mjs`
- 변경 없음: `src/runtime/` 전체. 이 task의 목적이 변경 없는 통과 확인이다

**Parallel:**
- Batch: B2
- After: HF-01
- Paths: `tests/node/runtime-workflow.integration.test.mjs`
- Shared: none
- Serial reason: HF-01과 같은 테스트 파일을 고치고 HF-01의 runtime과 helper를 쓴다

**Interfaces:**
- Consumes: HF-01의 `multiPlanRepo(t,{scope})`
- Produces: HF-04가 5.2절 문안을 넣어도 된다는 통과 증거

**고정하는 곳:** 없음. 이 파일을 해시로 고정한 fixture는 찾지 못했다.

- [x] **1. 순서 테스트 작성** — 세 경우 `inside`, `outside`, `outside-scoped`를 한 표로 돌린다. `outside-scoped`는 첫 승인 전에 기존 task 파일만 든 `scope`를 기록하고 task의 `scopeVersion`을 1로 등록한다. 모든 task를 커밋한 뒤 다음을 단언한다.
  1. `{kind:'final-test',finalScope:'initial'}` 검사를 `succeeded`, `proven`으로 기록한다.
  2. 그 검사 ID로 finding 둘 `known-1`, `known-2`를 연다. 둘 다 `allow`, `origin==='final-test'`.
  3. `outside-scoped`만 기존 경로에 `correction.mjs`를 더한 `scope`를 `affectedTaskIds:['follow-up-1']`로 기록한다. `allow`.
  4. `outside`와 `outside-scoped`는 `plan-a.md`에 follow-up task를 적고 `revise`로 승인한다. `affectedTaskIds:['follow-up-1']`. `allow`이고 커밋된 task는 그대로다.
  5. `follow-up-1`을 `followUp:{findingIds:['known-1','known-2']}`, `requiredChecks:[]`, 수정 파일과 문서 셋 전체로 등록한다. 승인 참조와 버전은 최신 승인, `scopeVersion`은 현재 값이다.
  6. Implementer 배정과 결과를 기록한다. 수정 파일과 바뀐 plan을 stage하고 두 finding의 해결을 기록한다.
  7. `finalScope:'recheck'`를 `findingIds` 둘로 준비하고 `proven`을 기록한다.
  8. 수락, 커밋, `reconcile`이 `allow`이고 두 finding이 `closed`다.
  9. 최종 `review` 준비와 결과가 `allow`다.

- [x] **2. 거부 사례 작성**
  - `outside` 상태에서 승인을 먼저 기록하면 1번 검사로 finding을 여는 요청이 `hold`, `ruleIds:['cooperative.finding']`이다.
  - finding 둘 중 하나만 recheck한 상태에서 수락은 `hold`다.

- [x] **3. 실행**

```bash
ARC_RUN_GIT_INTEGRATION=1 ARC_MCP_SYSTEM=off node --test tests/node/runtime-workflow.integration.test.mjs
```

Expected: 현재 동작을 확인하는 테스트이므로 첫 실행에서 통과한다. 새 사례가 skip되지 않는다. 실패하면 먼저 요청 데이터 오류인지 확인한다. 데이터를 `src/runtime/`이 요구하는 모양으로 고쳐도 보류되면 아래 Hold를 따른다.

**Criteria:** 세 경우와 거부 사례 둘이 통과한다. `git diff --name-only -- src/runtime`에 이 task의 변경이 없다.

**Tester:** 새 `mode: task` Tester. 3번 명령.

이 task는 빌드하지 않고 HF-01이 만든 결과를 쓴다. `concurrentTasks`에 HF-03을 적는다.

**Hold(spec 4.3절):** 다음 중 하나면 멈추고 보류된 단계, `ruleIds`, 이유, 상태를 돌려준다. 사용자 결정 전에는 HF-04 이후를 시작하지 않는다.
- `passed` 상태의 `final` 검사에서 finding을 열 수 없다.
- 아직 등록하지 않은 task ID를 적은 `scope` 또는 승인 기록이 거부된다.
- 승인 뒤 follow-up 등록, 해결, recheck, 수락, 커밋, 최종 Reviewer 준비 중 하나가 보류된다.

---

### HF-03: runtime과 무관한 규칙 문장

**Goal:** spec 5.4, 5.5, 5.6, 5.7절을 반영한다. (항목 5, 6, 8, 9, 10, 11, 12, 13, 14, 21, 25, 26, 29, 30, 31, 33. AC-6, AC-7)

**Files:**
- Modify: `R/verification-common.md`(77, 80, 83, 109, 127, 134), `R/planning-common.md`(53, 100, 118, 257, 261, 264, 330, 346), `R/coordination-common.md:246`, `R/handoff-common.md`(64, 160), `R/handoff-prep-common.md:40`
- Modify: `P/coordination.md`("Write final base..HEAD diff …" 항목) 4개, `P/planning.md`(Full Auto 도입문과 표) 4개, `codex/skill/references/handoff-prep.md:4`
- Modify: `lib/prompts/agent-fragments.json:46,74,102`, `tests/node/fixtures/rule-pins.json`
- Test: `tests/test_claude_payload.py:458,538`
- 변경 없음: 관련 생성물 세 개 — HF-08에서 만든다

**Parallel:**
- Batch: B2
- After: HF-01
- Paths: 위 Modify와 Test의 17개 파일
- Shared: `tests/node/fixtures/rule-pins.json` (in-task), `tests/node/fixtures/rendering-baseline.json` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: 확인 단계의 `instruction-layout.test.mjs`가 HF-01이 바꾸는 빌드 결과와 `instruction-contracts.json`의 해시를 비교한다

**고정하는 곳:** RP-134(항목 31), RP-1085(5.4), RP-239와 RP-598(항목 9), RP-313과 RP-314(항목 5, RP-314는 `doc`을 `verification`으로), RP-326(항목 21), RP-370(항목 33), RP-350과 RP-360(항목 25), RP-351(항목 8). 조각 문장 46, 74, 102행을 직접 고정한 테스트는 찾지 못했다. 렌더 결과는 `rendering-baseline.json`이 고정한다.

- [x] **1. pin을 먼저 바꾼다** — 위 pin의 `text`를 spec 문안으로 바꾼다. RP-327과 RP-328은 해당 문장이 HF-06까지 남으므로 그대로 둔다. 새 pin을 `next-id`로 더한다: 5.4절의 새 문장 각각, 5.5절 문단, 5.6절 `Design` 행. `category`는 같은 절의 기존 pin을 따르고 `origin`은 `docs/superpowers/specs/2026-12-27-harness-flow-multi-plan-design.md#<절>`이다.

Run: `node tests/node/fixtures/rule-pins.mjs check`. Expected: 바꾸거나 더한 pin이 본문에 없다고 실패한다.

`tests/test_claude_payload.py`는 spec 8절의 두 줄만 바꾼다.

- [x] **2. 5.4, 5.5절 문안을 넣는다.** `agent-fragments.json:102`에서 뒤의 "Continue reviewing …"은 그대로 둔다.
- [x] **3. 5.6절을 넣는다.** 항목 8의 행은 네 플랫폼 표에 모두 넣는다. 항목 30의 운영 문서 부분은 HF-04가 고친다.
- [x] **4. 5.7절을 넣는다.** 항목 7에 해당하는 링크는 HF-07에서 고친다. 항목 25의 대상은 Full Auto 도입문과 표뿐이다. `claude/skill/references/coordination.md`의 `AskUserQuestion` 형식 설명(RP-309)은 그대로 둔다. 항목 26의 `codex/skill/references/planning.md:4` 삭제도 여기서 한다.
- [x] **5. 확인**

```bash
node tests/node/fixtures/rule-pins.mjs check
ARC_MCP_SYSTEM=off node --test tests/node/rule-pins.test.mjs tests/node/run-mode-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/composite-instructions.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/agent-fragments.test.mjs
python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload
```

`related-tests.mjs`가 더 출력한 파일도 실행한다. Expected: `deferredChecks` 말고 실패 0.

- [x] **6. 문장 대조 명령과 분량 명령을 실행하고 대조표와 측정값을 돌려준다.** 이 시점에는 분량이 기준을 넘을 수 있다. AC-9는 HF-07에서 판정한다.

**Criteria:** spec 5.4부터 5.7절의 모든 문안이 지정한 자리에 있다. 대조 명령의 출력이 모두 대조표에 있다. 5절에 없는 의미 변경이 없다.

**Tester:** 새 `mode: task` Tester. 5번 전체와 문안별 대조. `concurrentTasks`에 HF-02를 적는다.

**Hold:** HF-01이 커밋되기 전에는 배정하지 않는다. 이 task와 HF-02는 빌드하지 않는다.

---

### HF-05: 역할 프롬프트 조각 공통화

**Goal:** 항목 17을 반영한다. (spec 6.3절, 6.4절 4번, AC-8)

**Files:**
- Modify: `lib/prompts/agent-fragments.json`, `lib/prompts/render.mjs:4-173`, `{claude,codex,gemini,grok}/agents/*.md` 24개
- Test: `tests/node/agent-fragments.test.mjs:45,47`
- 변경 없음: `rule-pins.json` — `incident-prefix`와 삭제할 문장을 고정한 pin이 없다

**Parallel:**
- Batch: B3
- After: HF-03
- Paths: 위 27개 파일
- Shared: `tests/node/fixtures/rendering-baseline.json` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: HF-03과 `lib/prompts/agent-fragments.json`을 함께 고친다

**고정하는 곳:** `agent-fragments.test.mjs:45,47`, `render.mjs`의 `EXPECTED`, `rendering-baseline.json`과 `installed-layout-golden.json`(HF-08).

- [x] **1. 테스트를 먼저 바꾼다** — `:45`의 29를 28로, `:47`의 대상별 개수를 네 플랫폼 모두 `8, 11, 14, 10, 12, 11`로 바꾼다. `:46`의 대상 24개는 그대로다.

Run: `ARC_MCP_SYSTEM=off node --test tests/node/agent-fragments.test.mjs`. Expected: 조각 수와 대상별 개수에서 실패.

- [x] **2. 조각을 바꾼다** — `claude.incident-prefix`를 `common.incident-prefix`로 이름만 바꾸고 `codex.incident-prefix`를 지운다. 대상별 목록과 `EXPECTED`를 같은 순서로 바꾼다.
- [x] **3. agent 파일을 바꾼다** — claude와 codex 12개는 표시 이름만 바꾼다. gemini와 grok 12개는 `{{ARC_AGENT_FRAGMENT:common.optional-read-exception}}` 앞의 복사문을 `{{ARC_AGENT_FRAGMENT:common.incident-prefix}}`로, 그 뒤의 안내 문단을 `{{ARC_AGENT_FRAGMENT:common.profile-guidance}}`로 바꾼다. 순서는 preservation, incident-prefix, optional-read, resume-gates, profile-guidance다. 역할별로 복사문이 조각과 다르면 바꾸지 말고 돌려준다.
- [x] **4. 렌더 비교** — BASE를 임시 폴더에 푼다.

```bash
base="$(mktemp -d)"; git archive 250dc6eed9d4b5b129638b6b5076e6323d9f081e lib claude/agents codex/agents gemini/agents grok/agents | tar -x -C "$base"
```

두 `lib/prompts/render.mjs`를 import해 24개 결과를 비교한다. 호출 방법은 `agent-fragments.test.mjs`와 같다. Expected: claude, gemini, grok은 항목 12와 29의 문장만 다르다. codex는 여기에 "DO NOT retry or fall back automatically." 삭제가 더해진다.

- [x] **5. 확인** — `agent-fragments`, `test-scope-contract`, `composite-instructions`, `role-policy`, `rule-pins` 테스트와 두 Python 모듈, `related-tests.mjs` 출력 파일을 실행한다. Expected: `deferredChecks` 말고 실패 0.

**Criteria:** 조각 28개. 4번의 차이가 기대와 같다. 자동 생성 구간에 diff가 없다.

**Tester:** 새 `mode: task` Tester. 4번과 5번. HF-02가 아직 진행 중이면 `concurrentTasks`에 적는다.

---

### HF-04: 진행 기록, 기존 실패, 여러 plan 규칙

**Goal:** spec 5.1, 5.2, 5.3절과 운영 문서를 반영한다. (항목 1, 2, 3, 4. AC-6, AC-7, AC-11, AC-13)

**Files:**
- Modify: `R/commit-common.md:8,21`, `R/planning-common.md:46,293,334`, `R/verification-common.md:17,63,158`, `R/handoff-common.md:158,162,164`, `R/coordination-common.md:222`, `R/cooperative-cli.md`
- Modify: `lib/policy/role-policy.json:143`
- Modify: `P/verification.md:54`(codex는 `:52`) — 자동 생성 구간 밖의 한 문장
- Generate: `P/{planning,handoff-prep,verification,commit}.md`의 자동 생성 구간 16개 파일
- Modify: `docs/harness-operation.md:381,393,397`, `docs/harness-operation-ko.md:381,393,397`
- Test: `tests/test_harness_contract.py:17-21,198,499`, `tests/node/test-scope-contract.test.mjs:577-585`, `tests/node/fixtures/instruction-contracts.json:190,195`, `tests/node/fixtures/rule-pins.json`
- 변경 없음: `{claude,codex,gemini,grok}/agents/*.md` — 바뀌는 policy 문장이 들어 있지 않다

**Parallel:**
- Batch: B4
- After: HF-01, HF-02, HF-03, HF-05
- Paths: 위 29개 파일
- Shared: 빌드 결과 `lib/`와 `shared/skill/runtime/` (in-task), `tests/node/fixtures/instruction-contracts.json` (in-task), `tests/node/fixtures/rule-pins.json` (in-task), `tests/node/fixtures/rendering-baseline.json` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: 5.2절은 HF-02의 통과가 필요하고 5.3절은 HF-01의 동작을 설명한다. HF-03과 같은 지시 파일과 `rule-pins.json`을 고친다. `update:role-policy`는 HF-05가 고치는 agent 파일을 읽는다

**고정하는 곳:** RP-269와 RP-271(5.1), RP-902와 RP-909(5.2), `test_harness_contract.py:17-21,198`, `instruction-contracts.json:190,195`. RP-676은 "one focused implementation commit"이 남으므로 그대로다. `docs/harness-operation*.md`를 고정한 테스트는 확인하지 못했으므로 `related-tests.mjs`로 먼저 찾는다.

- [x] **1. 검사를 먼저 바꾼다**
  - `COMMIT_RULE_PATTERN`의 마지막 부분을 `before acceptance orchestrator stages that task's own progress records`로 바꾼다. `:198`은 5.1절 둘째 문장을 확인하게 한다.
  - RP-269, RP-271, RP-902를 새 문장으로 바꾼다. RP-909는 5.2절에 남는 `fix now becomes a task with its Tester, and a change made after the final Reviewer started also gets a Reviewer recheck`로 연결한다.
  - 5.2절의 세 문안과 5.3절 `handoff-common.md:158`, `cooperative-cli.md` 문안의 새 pin을 더한다. `cooperative-cli`는 pin의 `doc` 목록(`rule-pins.test.mjs:16-21`)에 없으므로 이 문안은 pin 없이 diff로 확인한다.

Run: `node tests/node/fixtures/rule-pins.mjs check`와 `python3 -m unittest tests.test_harness_contract`. Expected: 새 문장이 없어 실패.

  - RP-586, RP-808, RP-925를 spec 5.3절과 5.7절의 새 문장으로 바꾼다. `test_harness_contract.py:499`와 `test-scope-contract.test.mjs:577-585`는 spec 8절대로 바꾼다.

- [x] **2. 5.1, 5.2, 5.3절 문안과 5.6절, 5.7절에서 HF-04로 적힌 문안을 넣는다.** `handoff-common.md:158`은 문단 전체를 바꾼다. 기존의 "only one workflow's approved document pair" 문장이 남지 않는다.
- [x] **3. policy를 바꾸고 생성한다**

```bash
npm run update:role-policy && node scripts/build.mjs && npm run check:role-policy
shasum -a 256 shared/skill/runtime/role-policy.json lib/policy/role-policy.json
```

첫 해시는 `instruction-contracts.json:190`, 둘째는 `:195`에 넣는다. 다른 항목은 바꾸지 않는다.

- [x] **4. 운영 문서 두 개를 같은 내용으로 바꾼다**
  - 381행: L4 제외 영역을 security/permissions, public interfaces, data loss/migration으로 적는다.
  - 393행: 문서 집합 하나에 workflow 하나, spec 또는 design 1개와 plan 1개 이상, 최대 16개, 문서 커밋 하나, `init` 뒤 plan 추가 불가.
  - 397행: cooperative plan task는 저위험도 Tester 검사가 필요하고, 기존 실패는 최종 Reviewer 전에 사용자가 정한다.

- [x] **5. 확인** — `rule-pins`, `role-policy`, `instruction-layout`, `test-scope-contract`, `cooperative-cli-examples`, `composite-instructions`, `run-mode-contract` 테스트, 두 Python 모듈, `node tests/node/fixtures/rule-pins.mjs check`, `related-tests.mjs` 출력 파일을 실행한다. Expected: `deferredChecks` 말고 실패 0.
- [x] **6. 문장 대조와 분량 명령을 실행하고 결과를 돌려준다.**

**Criteria:** 5.1부터 5.3절 문안이 적용 본문에 있다. 두 운영 문서의 세 줄이 같은 뜻이다. `npm run check:role-policy` 통과.

**Tester:** 새 `mode: task` Tester. 5번과 두 운영 문서 대조.

**Hold:** HF-02가 수락되고 커밋되기 전에는 배정하지 않는다.

---

### HF-06: verification, commit, handoff 계열 공통화

**Goal:** spec 6.2절의 `handoff.md`, `handoff-prep.md`, `verification.md`, `git-recovery.md` 행과 6.3절의 항목 19, 20, 27, D-1, D-2, D-3을 반영한다. (항목 15, 19, 20, 24, 27)

**Files:**
- Modify: `R/{verification,commit,handoff,handoff-prep,git-recovery}-common.md` 5개
- Modify: `P/{verification,handoff,handoff-prep,git-recovery,worktree-creation}.md` 20개
- Test: `tests/node/test-scope-contract.test.mjs:440,571-574,601-606,608-612`, `tests/test_arc_policy.py:438`, `tests/node/fixtures/rule-pins.json`
- 필요할 때 Modify: `tests/test_claude_payload.py`, `tests/test_harness_contract.py`, `tests/node/instruction-layout.test.mjs` — 문단이 옮겨져 실패한 검사의 문장 찾는 위치만 바꾼다. 확인하는 내용을 줄이거나 지워야 하면 멈추고 돌려준다
- 변경 없음: `P/commit.md` — 커밋 메시지 문단은 C2에 따라 둔다

**Parallel:**
- Batch: B5
- After: HF-04
- Paths: 위 31개 파일
- Shared: `tests/node/fixtures/rule-pins.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: HF-04와 같은 지시 파일, `rule-pins.json`을 고친다

**고정하는 곳**

| 고정 | 처리 |
|---|---|
| RP-327, RP-328 | `doc`을 `handoff`로, `text`를 RP-326과 같게. 세 pin의 `mergedFrom`에 서로의 ID를 적음 |
| RP-670 | `doc`을 `verification`으로 |
| RP-1121 | `doc`을 `verification`으로. 같은 문장의 바로 앞 pin(`rule-pins.json:16314`)과 겹치면 `mergedFrom` |
| RP-295 | `commit-common.md:36`의 남은 문장으로 연결 |
| RP-298 | `commit-common.md:27`에 남는 `retroactively authorize past work` 금지 문장으로 |
| `test-scope-contract.test.mjs:440` | `modeField`는 verification 본문에서, handoff-prep에서는 링크를 확인 |
| 같은 파일 `:559-562` | 같은 `modeField`를 확인하므로 `:440`과 같은 방식으로 |
| 같은 파일 `:571-574` | D-1이 지우는 문장을 고정함. commit 적용 본문의 `pinText('RP-293')`을 확인하게 바꿈 |
| 같은 파일 `:601-606`, `:608-612` | `effectiveText`, `effectiveSection` 사용 |
| `test_arc_policy.py:438` | `_effective("codex", "verification")` 사용 |

- [x] **1. 위 표의 테스트와 pin을 먼저 바꾼다.** 적용 본문을 읽는 검사는 이동 전에도 통과할 수 있다. `doc`을 바꾼 RP-670과 RP-1121은 이동 전에 실패할 수 있다. 실제 결과를 보고한다.
- [x] **2. 6.2절 문단을 옮긴다** — 네 플랫폼에서 글자가 같은지 `cmp`로 확인한 문단만 옮긴다. 다르면 옮기지 말고 돌려준다. 새 공통 절의 제목과 단계는 플랫폼 제목과 같게 쓴다(`effectiveSection`이 같은 제목을 합친다). 새 절은 `### New task branch naming`, `### Verification brief inputs`다. C3, C4, C5를 따른다. `verification.md:6,8,13,15`는 그대로 둔다. `<a id="risk-scaled-execution"></a>` 바로 앞의 연결 문장도 그대로 둔다(`test-scope-contract.test.mjs:552-557`).
- [x] **3. 항목 15** — `verification.md:4`를 옮긴다. Codex에 새로 적용되는 문장은 이 문단뿐이다.
- [x] **4. 항목 19, 20, 27, D-1, D-2, D-3을 spec 6.3절 표대로 반영한다.** 남길 문장이 지울 문장과 역할, 플랫폼, 시점, 예외까지 같은지 먼저 확인하고 대조표에 적는다.
- [x] **4-1. 항목 20의 빠진 링크(v6)** — 새 Implementer가 `R/git-recovery-common.md#handoff-record-write-denial`에 spec 6.3절 항목 20의 문장을 넣는다. 다른 파일은 바꾸지 않는다. Tester가 이 링크와 등록된 필수 검사 3개를 다시 확인한다.
- [x] **5. 확인** — `rule-pins`, `test-scope-contract`, `instruction-layout`, `composite-instructions`, `cooperative-cli-examples`, `parallel-plan-contract` 테스트, 세 Python 모듈(`tests.test_claude_payload` 포함), `rule-pins.mjs check`, `related-tests.mjs` 출력 파일을 실행한다. Expected: `deferredChecks` 말고 실패 0. 깨진 링크와 anchor는 `tests/test_harness_contract.py:750-786`이 찾는다.
- [x] **6. 문장 대조와 분량 명령을 실행한다.** 출력된 줄은 이 task 또는 앞 task의 대조표에 있어야 한다.

**Criteria:** 6.2절의 해당 행과 6.3절의 여섯 항목이 반영된다. 옮긴 문장은 공백을 빼고 같다. 새 의미 변경이 없다. UI 확인과 브라우저 도구 문장이 적용 본문에 그대로 있다(AC-10).

**Tester:** 새 `mode: task` Tester. 5번, 6번과 대조표 확인.

---

### HF-07: planning, coordination 공통화

**Goal:** 6.2절의 `planning.md`, `coordination.md` 행, 6.3절의 항목 7, 18, 28, 6.5절의 항목 16을 반영하고 분량을 판정한다. (항목 7, 16, 18, 22, 23, 28. AC-8, AC-9)

**Files:**
- Modify: `R/{planning,coordination,handoff}-common.md` 3개
- Modify: `P/{planning,coordination}.md` 8개
- Test: `tests/test_arc_policy.py:1009-1020`, `tests/test_claude_payload.py`(HF-03이 넣은 "Codex" 예외의 위치를 공통 파일로), `tests/node/test-scope-contract.test.mjs:610`(planning 링크를 옮겨 간 문단에서 확인), `tests/node/fixtures/rule-pins.json`
- 필요할 때 Modify: `tests/test_claude_payload.py`, `tests/test_harness_contract.py`, `tests/node/composite-instructions.test.mjs` — 문단이 옮겨져 실패한 검사의 문장 찾는 위치만 바꾼다. 확인하는 내용을 줄이거나 지워야 하면 멈추고 돌려준다

**Parallel:**
- Batch: B6
- After: HF-06
- Paths: 위 17개 파일
- Shared: `tests/node/fixtures/rule-pins.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: HF-06과 `R/handoff-common.md`, `tests/test_arc_policy.py`, `rule-pins.json`을 함께 고치고 서로 링크한다

**고정하는 곳:** RP-520(항목 7의 링크), RP-640, RP-641, RP-656, RP-658, RP-679, RP-894, RP-895(항목 28, `doc`을 `planning`으로), `test_arc_policy.py:1009-1020`(예외 위치를 `planning-common.md`로), `test_arc_policy.py:104-108,657`(적용 본문의 "Choice lifetime and restart record"를 읽음).

- [x] **1. 위 pin과 테스트를 먼저 바꾼다.** RP-658의 문장은 `planning-common.md:52`의 표현과 다르다. 두 문장의 뜻이 같으면 남는 문장으로 연결하고, 다르면 coordination의 문장을 planning으로 옮긴다. 판단을 대조표에 적는다.

Run: `node tests/node/fixtures/rule-pins.mjs check`. Expected: `doc`을 바꾼 pin과 RP-520이 실패.

- [x] **2. planning 문단을 옮긴다** — `### Decision inventory and question classification`의 본문은 새 절 `decision-inventory`로, R0부터 R6, `:79`, `:108`, Full Auto 도입문과 표는 6.2절의 도착 anchor로 옮긴다. Full Auto 제목, anchor와 설치 때 바뀌는 Run mode 문구는 플랫폼 파일에 남긴다.
- [x] **3. coordination 문단을 옮긴다** — 6.2절의 세 행을 옮긴다. `### Shared dispatch rules`는 새 절이다. `:122`는 6.5절에 따라 옮기지 않는다.
- [x] **4. 항목 16** — Codex에 ARC 한도(claude `coordination.md:21`에 해당하는 Gemini와 Grok의 문장)를 더한다. 역할별 반환(`:32`)은 세 플랫폼의 문장이 같으므로 `coordination-common.md#instruction-and-execution-adapter`로 옮겨 Codex에도 적용한다. 명령 실행 금지 문장은 Codex에 넣지 않고 세 플랫폼에 남긴다.
- [x] **5. 항목 7, 18, 28** — `coordination-common.md:50-53`의 규칙을 지우고 `planning.md#formal-drafting-boundary` 링크로 바꾼다. 플랫폼의 `token-discipline-and-handoffs` anchor는 `## Context discipline and handoffs` 바로 위에 둔다. `handoff-common.md:215`의 링크는 spec 6.3절의 값으로 바꾼다. 항목 28은 `coordination-common.md:116`을 문장마다 나눠 배정 규칙은 planning에, 조사 경계와 예산은 coordination에 둔다.
- [x] **6. 확인** — `rule-pins`, `run-mode-contract`, `test-scope-contract`, `instruction-layout`, `composite-instructions`, `parallel-plan-contract`, `instruction-language` 테스트, 세 Python 모듈(`tests.test_claude_payload` 포함), `rule-pins.mjs check`, `related-tests.mjs` 출력 파일을 실행한다. Expected: `deferredChecks` 말고 실패 0.
- [x] **7. 분량 판정**

| 플랫폼 | 최대 바이트 |
|---|---|
| claude | 451,438 |
| codex | 446,774 |
| gemini | 448,445 |
| grok | 449,871 |

- [x] **8. 문장 대조 명령을 실행하고 6.4절의 네 확인 결과를 돌려준다.**

**Criteria:** 네 플랫폼이 모두 7번 표 이하다. 6.5절에서 "유지"인 줄이 그대로다. 옮긴 문장이 같다.

**Tester:** 새 `mode: task` Tester. 6번부터 8번.

**Hold:** 한 플랫폼이라도 넘으면 문장을 줄이지 말고 플랫폼별 측정값과 초과량을 돌려준다. Codex의 예상 여유는 약 300바이트다.

---

### HF-09: `superpowers` 폴더 정리

**Goal:** spec 6.7절대로 13개 파일을 `R/superpowers/`로 옮기고 경로를 쓰는 코드, 지침, 테스트를 맞춘다. (AC-9)

**Files:**
- Move: `R/{brainstorming,writing-plans,test-driven-development,writing-good-tests,visual-companion,builder-check-prompt}.md`, `R/scripts/{start-server.sh,stop-server.sh,server.cjs,helper.js,frame-template.html}` → `R/superpowers/` 아래 같은 이름. `R/superpowers-LICENSE` → `R/superpowers/LICENSE`, `R/superpowers-provenance.json` → `R/superpowers/provenance.json`
- Modify: `lib/installer/superpowers.mjs`, `lib/prompts/agent-fragments.json`, `R/{planning,coordination,verification,arc-visual-companion}-common.md`
- Test: `tests/node/fixtures/{static-references.mjs,rule-pins.json}`, `tests/node/{superpowers,manifest,package-references,management-operations,upgrade-harness,consumer,visual-companion,all-targets,install,grok-install}.test.mjs`, `tests/test_arc_policy.py`, `tests/test_claude_payload.py`, `tests/test_harness_contract.py`

**Parallel:**
- Batch: B7
- After: HF-07
- Paths: 이동 전후 26개 경로와 위 21개 파일
- Shared: `tests/node/fixtures/rule-pins.json` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred), `MANIFEST.sha256` (deferred)
- Serial reason: HF-06, HF-07과 `R/{planning,coordination,verification}-common.md`, `rule-pins.json`을 함께 고친다

**고정하는 곳:** `referencePaths`(`static-references.mjs`), `REFERENCE_PATH_MAP`, 경로를 담은 pin(`RP-039`, `RP-149`), `test_arc_policy.py`와 `test_claude_payload.py`의 `InternalSuperpowersContractTests`.

- [x] **1. 테스트를 먼저 바꾼다** — fixture의 목적지, 경로를 직접 적은 테스트와 pin을 새 경로로 바꾼다. 하위 폴더가 없다고 확인하던 곳은 `shared`에 정해진 13개 파일만 있고 플랫폼 폴더에는 없다고 확인하게 한다. spec 8절의 추가 테스트 두 가지를 넣는다. Expected: 새 경로를 찾지 못해 실패.
- [x] **2. 파일을 옮긴다** — `git mv`를 쓰지 않고 파일만 옮긴다(stage는 Orchestrator가 한다). 옮기기 전후의 SHA-256과 실행 권한이 같은지 확인한다. 빈 `R/scripts/`는 남기지 않는다.
- [x] **3. `lib/installer/superpowers.mjs`** — `REFERENCE_PATH_MAP`의 목적지를 `superpowers/` 아래로 바꾼다. `validateFlatReferenceFiles`와 `composeStaticArcSkillTree`는 정해진 13개 목적지만 허용하고 나머지는 계속 거부한다.
- [x] **4. 지침의 경로** — 역할 조각 세 곳과 공통 지침 네 파일의 `references/<원문>.md`를 `references/superpowers/<원문>.md`로 바꾼다. 상대 경로의 기준 폴더를 적은 두 문장도 바꾼다(spec 6.7절). 경로 말고 다른 말은 바꾸지 않는다. `arc-visual-companion.md`와 `docs/superpowers/` 경로는 그대로 둔다.
- [x] **5. 확인**

```bash
git grep -nE "references/(brainstorming|writing-plans|test-driven-development|writing-good-tests|visual-companion|builder-check-prompt)\.md|references/scripts/|superpowers-(LICENSE|provenance)" -- lib scripts shared claude codex gemini grok tests ':!tests/node/fixtures/installed-layout-golden.json'
node tests/node/fixtures/rule-pins.mjs check
npm run check:role-policy
for p in claude codex gemini grok; do printf '%s ' "$p"; cat $p/skill/references/*.md shared/skill/references/*.md shared/skill/references/superpowers/*.md | wc -c; done
```

위 테스트 파일과 `package`, `install`, `uninstall`, `all-targets`, `skills-updater`, `release-artifact`, `superpowers-lifecycle`, `runtime-core`, `rule-pins`, `agent-fragments`, `instruction-layout`, `instruction-language` 테스트, 세 Python 모듈, `related-tests.mjs`가 출력한 파일을 실행한다. Expected: 첫 명령은 옛 설치본을 만드는 업그레이드 테스트와 옛 파일이 없는지 확인하는 `tests/test_arc_policy.py` 말고 출력이 없다. `deferredChecks` 말고 실패 0. 분량은 HF-07 7번 표 이하다.

**Criteria:** 13개 파일의 바이트가 같고 옛 위치에 없다. 정해지지 않은 파일은 거부된다. 지침의 모든 원문 경로가 있는 파일을 가리킨다. 업그레이드 뒤 옛 위치의 파일이 없다. 분량이 기준 이하다.

**Tester:** 새 `mode: task` Tester. 5번과 이동 전후 해시.

**Hold:** 목록에 없는 제품 파일을 고쳐야 하거나, 원문을 바꿔야 하거나, 분량이 넘으면 멈추고 돌려준다.

---

### HF-08: 생성물 통합

**Goal:** 미뤄 둔 생성물을 한 번 만들고 전체 일치와 파일 범위를 확인한다. (AC-9, AC-10, AC-11, AC-12)

**Files:** `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B8
- After: HF-01, HF-02, HF-03, HF-04, HF-05, HF-06, HF-07, HF-09
- Paths: 위 3개 파일
- Shared: 위 3개 파일 (deferred 생성물의 통합 task)
- Serial reason: 앞의 모든 변경을 반영해야 한다

- [x] **1. Regenerate**

```bash
node scripts/build.mjs && npm run update:baselines && node scripts/update-manifest.mjs
```

- [x] **2. Check**

```bash
npm run check:role-policy && npm run check:baselines && npm run check:manifest
ARC_MCP_SYSTEM=off node --test tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs
```

Expected: 모두 종료 코드 0.

- [x] **3. 범위 확인**

```bash
git diff --name-only 250dc6eed9d4b5b129638b6b5076e6323d9f081e
git diff --stat 250dc6eed9d4b5b129638b6b5076e6323d9f081e -- src/runtime/ui-evidence.mts src/runtime/ui-skills.mts
```

Expected: 첫 목록은 이 계획의 `Paths`와 두 계획 문서뿐이고 spec 9절의 "변경 없음" 파일이 없다. 둘째는 출력이 없다. 분량(HF-09 5번의 명령)과 문장 대조 명령도 다시 실행한다.

**고정하는 곳:** 세 파일 자체가 생성물이다.

**Criteria:** 1번이 세 파일만 바꾼다. 2번과 3번이 기대와 같다.

**Tester:** 새 `mode: task` Tester. 2번과 3번.

**Hold:** 렌더 기준값의 변경이 HF-03, HF-05의 승인된 문장이나 HF-09의 경로로 설명되지 않으면 멈추고 원인 task를 돌려준다.

---

### HF-10: 최종 검토 지적 FR-1 수정

**Goal:** bridge dispatch가 실행 중일 때 진행 기록과 stage를 하기 전에 기다리도록, 새 커밋 순서와 `Bridge commit window`를 맞춘다. (AC-7, AC-9, AC-11)

**Files:** `R/commit-common.md`, `R/coordination-common.md`, `tests/node/fixtures/rule-pins.json`, `tests/node/parallel-plan-contract.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B9
- After: HF-08과 최종 Reviewer의 첫 검토
- Paths: 위 6개 파일
- Shared: `installed-layout-golden.json`, `MANIFEST.sha256` (이 task가 직접 다시 만든다)
- Serial reason: 최종 검토 지적을 고치는 follow-up task다

- [x] **1. 테스트 먼저** — `parallel-plan-contract.test.mjs`의 AC15에 세 확인을 더한다. window 절의 첫 문장이 `before recording a verified task's progress while a bridge dispatch`를, 3단계가 `record, stage, accept and commit`을, `commit-common.md`가 `record, stage, accept and commit tasks under the [bridge commit window]`를 담는다. 지금은 실패해야 한다. 기존 확인은 지우지 않는다.
- [x] **2. 문장 수정** — spec 5.1절의 세 문안을 그대로 넣고, `rule-pins.json`의 `RP-1109` 문장을 같게 맞춘다. pin을 지우거나 더하지 않는다.
- [x] **3. 생성물** — `npm run update:baselines && node scripts/update-manifest.mjs`. 바뀌는 생성물은 위 두 파일뿐이다.
- [x] **4. 확인** — `check:role-policy`, `check:baselines`, `check:manifest`, 바뀐 파일의 관련 Node 테스트, Python 세 모듈이 모두 통과한다. 분량이 AC-9 기준 이하다(예상 +14바이트).
- [x] **5. 재검토와 커밋** — 최종 Reviewer가 이 수정만 다시 확인한 뒤 수락하고 커밋한다.

**Criteria:** 1번의 테스트가 수정 전에 실패하고 수정 뒤 통과한다. 2번의 문장이 spec과 같다. 3번과 4번이 기대와 같다.

**Reviewer:** 최종 Reviewer. 따로 `mode: task`나 최종 Tester를 배정하지 않는다.

**Hold:** 분량이 기준을 넘거나, 위 6개 밖의 파일이 바뀌거나, 기존 테스트의 확인 내용을 줄여야 하면 멈추고 돌려준다.

---

## 항목 추적표

| 항목 | Task | 항목 | Task | 항목 | Task |
|---|---|---|---|---|---|
| 1 | HF-04 | 14 | HF-03 | 27 | HF-06 |
| 2 | HF-04 | 15 | HF-06 | 28 | HF-07 |
| 3 | HF-02, HF-04 | 16 | HF-07 | 29 | HF-03 |
| 4 | HF-01, HF-04 | 17 | HF-05 | 30 | HF-03, HF-04(운영 문서) |
| 5 | HF-03 | 18 | HF-07 | 31 | HF-03 |
| 6 | HF-03 | 19 | HF-06 | 32 | 변경 없음: 이전 설계의 결정 |
| 7 | HF-07 | 20 | HF-06 | 33 | HF-03 |
| 8 | HF-03 | 21 | HF-03 | 34 | 변경 없음: 역할은 `SKILL.md`를 읽지 않음 |
| 9 | HF-03 | 22 | HF-07 | D-1 | HF-06 |
| 10 | HF-03 | 23 | HF-07 | D-2 | HF-06 |
| 11 | HF-03 | 24 | HF-06 | D-3 | HF-06 |
| 12 | HF-03, HF-05(렌더 확인) | 25 | HF-03 | | |
| 13 | HF-03 | 26 | HF-03 | | |

## 최종 검증

모든 task가 수락되고 커밋된 뒤 진행한다. 개별 task의 수락 조건이 아니다.

**순서**
1. Orchestrator가 등록된 task와 이 계획의 HF-01부터 HF-09를 대조한다.
2. Orchestrator가 사용자에게 전체 회귀 실행 여부를 묻고 답을 기록한다. 이 답이 있어야 최종 Tester를 배정한다. 이 계획은 전체 회귀를 검사나 기준으로 정하지 않는다.
3. 새 `mode: final`, `finalScope: initial` Tester가 아래를 실행한다.
4. 새 실패는 Implementer → 최종 Tester recheck로 해결한다. 기존 실패는 최종 Reviewer 전에 사용자에게 묻는다.
5. 독립 Reviewer 한 명이 BASE부터 최종 HEAD까지 전체 변경을 한 번 검토한다. 지적은 Implementer → Reviewer로 해결한다.

**합친 관련 테스트**

| 테스트 | 출처 |
|---|---|
| `runtime-target-preparation`, `runtime-cooperative`, `runtime-assignment`, `runtime-git-evidence`, `runtime-versions`, `runtime-ts-contract`, `role-routing-dispatch`, `mcp-tools` | HF-01 |
| `runtime-workflow.integration`(`ARC_RUN_GIT_INTEGRATION=1`) | HF-01, HF-02 |
| `runtime-target-preparation.integration`(`ARC_RUN_GIT_INTEGRATION=1`) | HF-01: 실제 worktree 이동 |
| `agent-fragments` | HF-03, HF-05 |
| `rule-pins`, `test-scope-contract`, `composite-instructions` | HF-03부터 HF-07 |
| `instruction-layout` | HF-01, HF-03, HF-04, HF-06, HF-07 |
| `instruction-language`, `run-mode-contract` | HF-03, HF-07 |
| `parallel-plan-contract` | HF-03, HF-06, HF-07 |
| `role-policy`, `cooperative-cli-examples` | HF-04, HF-06 |
| `superpowers`, `manifest`, `package-references`, `management-operations`, `upgrade-harness`, `consumer`, `visual-companion`, `package`, `install`, `uninstall`, `all-targets`, `skills-updater`, `release-artifact`, `superpowers-lifecycle`, `runtime-core` | HF-09 |
| `installed-layout-golden`, `plan`, `test-baselines` | HF-08 |
| `python3 -m unittest tests.test_arc_policy tests.test_harness_contract tests.test_claude_payload` | HF-03부터 HF-07, HF-09 |

각 task에서 `related-tests.mjs`가 더 출력한 파일도 합친다.

**계약 테스트:** `instruction-layout`, `instruction-language`, `test-scope-contract`, `parallel-plan-contract`, `run-mode-contract`, `agent-fragments`, `role-policy`, `rule-pins`, `composite-instructions`, `cooperative-cli-examples`, `runtime-ts-contract`, `runtime-versions`, `related-tests`, 위 Python 모듈 셋.

**검사 스크립트:** `npm run check:role-policy`, `npm run check:baselines`, `npm run check:manifest`.

**여러 task가 고치는 파일:** `rule-pins.json`(HF-03, 04, 06, 07, 09), `instruction-contracts.json`(HF-01, 04), `runtime-workflow.integration.test.mjs`(HF-01, 02), `agent-fragments.json`(HF-03, 05, 09), `tests/test_arc_policy.py`(HF-06, 07, 09), `tests/test_claude_payload.py`(HF-03, 06, 07, 09), `tests/test_harness_contract.py`(HF-04, 06, 07), `R/{verification,planning,coordination,handoff,handoff-prep,commit}-common.md`와 `P/{planning,coordination,handoff-prep,verification}.md`(HF-03부터 07 중 둘 이상). 뒤 task의 변경으로 앞 task의 검사가 달라질 수 있으므로 최종 Tester가 다시 실행한다.

**잠정 trigger 판단:** 해당한다. 공유 상태 규칙(`src/runtime/`), 역할 계약, 생성물이 함께 바뀐다. 전체 회귀를 하지 않을 때의 대체 검사는 위 관련 테스트, 계약 테스트, 검사 스크립트와 `related-tests.mjs`에 BASE부터 바뀐 전체 경로를 넣은 결과다. runtime은 파일별 관련 테스트로, 문장은 적용 본문 검사와 대조표로 확인할 수 있기 때문이다.

**최종 동작 확인:** 없음. 화면이나 앱 동작이 바뀌지 않는다. runtime 동작은 실제 Git을 쓰는 통합 테스트가 확인한다. `uiSurfaces`는 `["none"]`이다.

**기준별 증거**

| 기준 | 증거 |
|---|---|
| AC-1 | T-1, T-3, T-4, T-6 |
| AC-2 | T-1부터 T-5. `init` 뒤 새 plan 추가는 기존 plan 변경 승인 테스트 |
| AC-3 | T-6 |
| AC-4 | T-7, 기존 2문서 테스트의 기대값 diff 없음 |
| AC-5 | T-8 |
| AC-6 | 항목 추적표와 diff 대조 |
| AC-7 | `rule-pins.mjs check`, spec 5절 문안 대조 |
| AC-8 | 합친 대조표와 6.4절 네 확인 |
| AC-9 | 분량 명령 |
| AC-10 | 대조표, HF-08 3번 |
| AC-11 | 검사 스크립트 세 개 |
| AC-12 | HF-08 3번 |
| AC-13 | 두 운영 문서의 세 줄 대조 |

## 계획 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| PJ-1 | S3을 HF-03과 HF-04로 나눔 | 5.2절만 T-8에, 5.3절만 HF-01에 의존한다. 나머지는 먼저 병렬로 할 수 있다 |
| PJ-2 | HF-02와 HF-03만 동시에 실행함. 생성물 세 개는 HF-08로 미룸 | 두 task는 파일이 겹치지 않고 빌드하지 않는다. HF-01과 HF-03은 같은 빌드 결과를 쓰므로 순서대로 한다 |
| PJ-3 | `runtime-versions.test.mjs:11`의 `baselineHash`를 갱신함 | 승인된 runtime 변경의 기계적 결과다. spec 8절과 O-4에 넣었다 |
| PJ-4 | 대조표를 저장소 파일로 두지 않음 | spec 9절에 새 파일이 없다 |
| PJ-5 | T-3의 원래 checkout은 저장 상태의 경로를 바꿔 재현함 | 비교할 값은 저장된 경로다. 실제 worktree 이동은 기존 통합 테스트가 확인한다 |
| PJ-6 | 운영 문서의 세 줄을 HF-04에서 한 번에 고침 | 같은 두 파일을 두 task가 고치지 않게 한다 |
| PJ-7 | HF-09를 HF-07과 HF-08 사이에 둠. `tests/node/live-upstream.mjs`는 고치지 않음 | 같은 지침 파일을 순서대로 고치고 생성물은 한 번만 만든다. 이 스크립트는 네트워크가 필요한 수동 도구이고 이전 폴더 구조를 전제로 이미 맞지 않는다 |

## 변경 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| 1 | 2026-12-27 18:23 +0900 | initial | HF-01–HF-08 | 첫 승인 |
| 2 | 2026-12-27 18:31 +0900 | contract | HF-01 | `src/runtime/git-evidence.mts:62`가 두 번째 plan을 거부해 HF-01의 수정 파일에 추가 |
| 3 | 2026-12-27 19:05 +0900 | contract | HF-03, HF-06, HF-07 | 설계 저장 시점이 어긋난 두 문장을 고치고, 문장 위치를 확인하는 테스트 파일을 수정 범위에 추가 |
| 4 | 2026-12-27 19:46 +0900 | contract | HF-04 | 설계 5.2절의 새 문장이 붙는 문단 끝을 확인하는 테스트 파일을 수정 범위에 추가하고, 새 규칙과 어긋나는 문장 세 개를 고침 |
| 5 | 2026-12-27 19:55 +0900 | scope | HF-08, HF-09 | `superpowers` 파일을 한 폴더로 모으는 HF-09를 더하고, HF-08이 그 결과를 반영하도록 함 |
| 6 | 2026-12-27 20:52 +0900 | contract | HF-06 | 항목 20에서 `git-recovery-common.md`에 넣을 링크 문장을 정하고, 빠진 링크를 새 Implementer가 고치도록 함 |
| 7 | 2026-12-27 21:10 +0900 | contract | HF-07 | 공통 파일로 옮긴 문단을 읽는 `test-scope-contract.test.mjs`를 수정 파일에 더하고, `test_claude_payload.py`의 문구 예외를 지우지 않고 공통 파일로 옮김. 사용자가 맡긴 개정 승인에 따라 Orchestrator가 승인함 |
| 8 | 2026-12-27 21:22 +0900 | contract | HF-07, HF-09 | `composite-instructions.test.mjs`가 이름 매핑을 `### Execution mode` 절 안에서 확인하도록 정하고, 옛 경로를 쓰는 `all-targets`, `install` 테스트를 HF-09 수정 파일에 추가. 사용자가 맡긴 개정 승인에 따라 Orchestrator가 승인함 |
| 9 | 2026-12-27 22:06 +0900 | contract | HF-09 | 상대 경로의 기준 폴더를 적은 두 문장을 새 폴더로 바꾸고, `test_harness_contract.py`가 옮긴 원문을 계속 확인하게 하며, HF-07이 옮긴 문장을 찾는 `grok-install` 테스트의 위치를 맞춤. 사용자가 맡긴 개정 승인에 따라 Orchestrator가 승인함 |
| 10 | 2026-12-27 23:36 +0900 | contract | HF-10 | 최종 Reviewer 지적 FR-1에 따라, bridge 작업이 실행 중일 때 진행 기록과 stage 전에 기다리도록 문장 세 곳을 고치는 HF-10을 추가. 사용자가 승인함 |
