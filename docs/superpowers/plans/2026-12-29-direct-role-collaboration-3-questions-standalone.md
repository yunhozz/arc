# 역할 간 직접 협업 plan 3: 질문 짝, Standalone, 실제 실행

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 초안 작성 중의 질문(④⑤), Standalone 짝, review 중의 관찰 요청(⑥)을 짝으로 처리하고, 설치된 ARC에서 AC1과 AC2를 실제로 확인한다.

**Architecture:** plan 1·2의 짝 기록, 전달 프로그램(`pair-relay`), 메시지 도구를 그대로 쓴다. 질문 짝은 cooperative 기록을 만들지 않고 `requests[]`와 메시지 파일에만 남긴다. Standalone은 lease 없이 `attach`한 agent ID로 구성원을 구분한다. 실제 실행은 제품 파일을 바꾸지 않는 마지막 작업이다.

**Tech Stack:** Node.js ESM, TypeScript(`src/runtime/*.mts`), `node:test`, Python `unittest`(기존 계약 테스트). 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-29-direct-role-collaboration-design.md`
- version 11, SHA-256 `94a62b3b94867d2d4fa826403df595d85f5271223a7eb8f033e70980ebe813bc`
- 모든 version이 승인됨. version 7–10의 차이는 plan 1과 plan 2가 구현했고, version 11은 P3-T3이 구현한다. U11(사용량 비교)은 version 5, U12(설치 때의 Claude 허용 규칙)는 version 6에 있다.

**앞선 plan** (모든 작업이 commit됨)
- plan 1: `docs/superpowers/plans/2026-12-29-direct-role-collaboration-1-foundation-task-pair.md`, version 8, SHA-256 `5dcd6f12bef32a6ad54319d20f8f5c6a866a1c2460beff9f3cda7889909e96ce`
- plan 2: `docs/superpowers/plans/2026-12-29-direct-role-collaboration-2-final-stage.md`, version 7, SHA-256 `442e5a61fcad57fd7972a516e5f898a007fad9bf90aee7dce794ae84cedaeda4`

**이 plan의 상태:** version 10. 바뀐 내용은 `개정 이력`에 있다. 이 plan의 코드 예시가 앞 plan의 실제 코드와 다르면 앞 plan의 동작을 유지하고 차이를 보고한다.

**대상:** 현재 checkout, branch `feat/direct-role-collaboration`. BASE는 plan 2의 마지막 commit `6ffae6dbb0936bdbac679f90bcb62151945c4aa3`이다.

**위치 표기:** 행 번호는 `67f928a795ec1ba86bec28153f3d578d81933c7f` 기준이다. 앞 plan이 행을 옮기므로 함께 적은 함수 이름이나 문장으로 찾는다.

**수준과 위험:** Architectural, 위험 높음(역할 계약, gate, 사용자 설정). 코드나 문구를 바꾸는 작업마다 task Tester를 두고, 모든 작업을 수락한 뒤 최종 Reviewer를 한 번 둔다.

**범위 밖:** push, merge, 배포, 버전 변경, Gemini·Grok·Windows·desktop의 짝.

## Global Constraints

- 짝이 없을 때의 결과, 지문 계산식, `cooperative-9`, lease 저장 형식은 바꾸지 않는다.
- `draft-questions`의 묻는 역할은 `arc_architect`나 `arc_planner` 하나, 답하는 역할은 `arc_scouter`와 `arc_architect` 중 하나 또는 둘이다. `arc_architect`는 묻는 역할이 `arc_planner`일 때만 답한다.
- 요청 한도는 답하는 역할마다 3번이다. Scouter의 값만 `limits.maxRequests`로 바꿀 수 있다(1–10).
- 답할 때의 읽기 안내 값은 Scouter `limits.maxReads`(기본 30, 1–200), Architect 10이다.
- 질문 짝에서 native로 묻는 역할에는 차례 제한이 없다. bridge와 답하는 역할의 제한은 20분, ⑥의 Tester는 60분이다.
- Standalone 짝은 구성원이 모두 native이고 `routingRevision`과 모든 `dispatchId`가 null이다.
- 역할은 짝에서 승인, 범위, 기준, 한도를 바꾸지 못한다.
- ④⑤와 Standalone은 ⑥의 코드와 문서에 의존하지 않는다.
- 테스트는 임시 home만 쓴다. 실제 `~/.codex`, `~/.claude.json`, `~/.claude`, `~/.arc`를 쓰는 작업은 `P3-T9`뿐이다.
- `src/runtime`은 1칸 들여쓰기를 따른다. 모든 명령은 저장소 루트에서 실행한다.

## 공통 명령

| 이름 | 명령 | 통과 결과 |
|---|---|---|
| BUILD | `node scripts/build.mjs` | 종료 코드 0 |
| BUILD-CHECK | `node scripts/build.mjs --check` | 종료 코드 0 |
| NODE-TEST | `ARC_MCP_SYSTEM=off node --test --test-concurrency=4 <파일>` | 종료 코드 0, `fail 0` |
| MANIFEST | `node scripts/update-manifest.mjs` | 종료 코드 0 |
| MANIFEST-CHECK | `node scripts/update-manifest.mjs --check` | 종료 코드 0 |
| POLICY | `node scripts/update-role-policy.mjs` | 종료 코드 0 |
| POLICY-CHECK | `node scripts/update-role-policy.mjs --check` | 종료 코드 0 |
| PINS | `node tests/node/fixtures/rule-pins.mjs check` | 종료 코드 0 |
| PYTHON | `ARC_MCP_SYSTEM=off PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -v -s tests -p "test_*.py"` | 종료 코드 0, `OK` |

`role-bridge-run.test.mjs`와 `role-routing-dispatch.test.mjs`는 `tests/node/run-suites.mjs:5`의 serial 목록에 있으므로 `--test-concurrency=1`로 따로 실행한다. `lib/runtime/`, `lib/mcp/`, `shared/skill/runtime/`는 `.gitignore`의 생성물이므로 commit에 넣지 않는다.

## Parallel Map

| Batch | Tasks | Waits for | Reason |
|---|---|---|---|
| B1 | P3-T1 | none | 질문 짝의 판정이 여는 기능보다 먼저 있어야 한다. |
| B2 | P3-T2 | P3-T1 | `openPair`와 `waitPairTurn`이 T1의 함수를 부른다. |
| B3 | P3-T3 | P3-T2 | 같은 `pair-service.mts`와 `pair-relay.mts`를 바꾼다. |
| B4 | P3-T4 | P3-T2, P3-T3 | 문서 예시를 빌드된 입력 검사로 확인한다. |
| B5 | P3-T5 | P3-T2, P3-T4 | 문구가 T4의 문서를 가리키고 두 작업이 `rule-pins.json`을 바꾼다. |
| B6 | P3-T6 | P3-T3, P3-T5 | T5의 profile 테스트가 읽는 `lib/runtime/`을 BUILD가 다시 쓴다. |
| B7 | P3-T7 | P3-T5, P3-T6 | ⑥의 문서 예시를 T6의 검사로 확인하고 T5의 문구 파일을 다시 바꾼다. |
| B8 | P3-T8 | P3-T1–P3-T7 | 생성물 값이 앞 작업의 최종 파일로 정해진다. |
| B9 | P3-T9 | P3-T8 | 재설치할 build가 T8의 commit으로 정해진다. |

함께 진행할 수 있는 작업은 없다. runtime 작업은 같은 파일과 `lib/runtime/`을, 문구 작업은 `rule-pins.json`과 짝 문서를 함께 쓴다.

## Deferred Artifacts

| Artifact | Regenerate | Check | Integration task |
|---|---|---|---|
| `tests/node/runtime-versions.test.mjs`의 `baselineHash` | P3-T8의 2단계 | NODE-TEST `tests/node/runtime-versions.test.mjs` | P3-T8 |
| `tests/node/fixtures/installed-layout-golden.json` | `node tests/node/fixtures/installed-layout.mjs --write` | `node tests/node/fixtures/installed-layout.mjs --diff` | P3-T8 |
| `tests/node/fixtures/rendering-baseline.json` | `node tests/node/fixtures/rendering-baseline.mjs --write` | `node tests/node/fixtures/rendering-baseline.mjs --diff` | P3-T8 |

`MANIFEST.sha256`은 모든 작업에서 `in-task`다. P3-T1–P3-T7의 task Tester는 위 산출물의 불일치만으로 실패하는 `runtime-versions`, `installed-layout-golden`, `plan`, `test-baselines`를 실행하지 않는다. P3-T8이 실행한다.

## 파일 구성

| 파일 | 이 plan의 책임 | 작업 |
|---|---|---|
| `src/runtime/pair-relay.mts` | 질문·관찰의 판정과 차례, Standalone의 ID 처리 | T1, T3, T6 |
| `src/runtime/pair-store.mts` | 질문 범위의 형식, 자리, 같은 worktree 확인 | T1, T3, T6 |
| `src/runtime/pair-service.mts` | 여는 조건, 차례 정보, Standalone 판단 | T2, T3, T6 |
| `src/runtime/role-routing.mts` | 설치 표시 확인, ⑥의 재개 예외 | T3, T6 |
| `src/runtime/verification.mts` | 저장소 전체의 내용 지문 | T6 |
| `shared/skill/references/`, 연결 문서, 운영 문서 | 절차 | T4, T7 |
| `lib/policy/`, `lib/prompts/`, 역할 profile, `SKILL.md` | 문구와 도구 | T5, T7 |

---

## P3-T1: 질문 짝의 판정과 차례

**목표와 범위:** `draft-questions`의 메시지 검사, 판정, 차례 처리, 자리 계산을 만든다. 여는 기능은 P3-T2에 둔다. `review-observation`은 계속 `kind_unsupported`다.

**Files:**
- 변경: `src/runtime/pair-relay.mts`(`decidePairTurn`, `messageProblems`, `composeTurnBrief`, `runPairRelay`, `RelayPorts`와 실제 port), `src/runtime/pair-store.mts`(`validatePairRecord`, `pairSlotHolds`)
- 테스트: `tests/node/pair-relay.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B1
- After: none
- Paths: `src/runtime/pair-relay.mts`, `src/runtime/pair-store.mts`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/fixtures/runtime-exports.json`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)

**Interfaces:**
- Consumes: plan 2의 `ended`(판정 값을 만드는 함수. `end`는 전달 프로그램을 끝내는 다른 함수다), `roleOf`, `requests[]` 기록, `openQuestionIds`와 `messageProblems`의 `questionIds`, `attention.code: 'wake_member'`
- Produces:

```ts
// pair-relay.mts
export function requestLimit(pair:PairRecord,role:string):number;
export function questionTurnScope(pair:PairRecord,role:string):null|{references:PairReference[];questionScope:QuestionScope;maxReads:number|null;
 checks:{id:string;descriptor:Record<string,unknown>}[];requestsLeft:Record<string,number>|null};
// RelayPorts에 추가. 질문 짝에서만 부른다.
worktreeBusy():Promise<boolean>;
referenceHash(path:string):Promise<string|null>;   // 'sha256:<64 hex>', 읽을 수 없으면 null

// pair-store.mts
export type PairReference={path:string;version:string|number;sha256:string};
export type QuestionScope={directories:string[];web:boolean;checkIds:string[]};
export function nativeWriterBusy(input:{pairs:PairRecord[];writers:{dispatchId:string;gitCommonDir:string|null}[];
 target:{realpath:string;gitCommonDir:string};excludePairId?:string}):boolean;
```

**Spec과 AC:** 4.2, 4.4, 4.5(시간), 4.6 ④⑤, 4.9(자리). AC3의 ④⑤, AC7의 질문 짝

- [x] **1단계: 실패하는 판정 테스트.** `tests/node/pair-relay.test.mjs`에 더한다. `pair-store.mjs` import에 `markSeen`을, `pair-relay.mjs` import에 `questionTurnScope`를 추가한다. `T`, `I`, `R`, `request`, `ended`, `relay`는 앞 plan의 도우미다.

```js
const P='arc_planner',A='arc_architect',S='arc_scouter';
const bridgeAsker=(role=P)=>member(role,{part:'asker',dispatchId:'impl-1'});
const scouter=member(S,{part:'answerer',start:'on-demand',dispatchId:null,prepare:{role:S,taskId:'draft'}});
const architect=member(A,{part:'answerer',start:'resume',dispatchId:'arch-1'});
const draft=(over={})=>pairRecord({kind:'draft-questions',taskId:'draft',recordMode:'pair-only',criteria:[],checks:[],allowedPaths:[],
 references:[{path:'docs/spec.md',version:4,sha256:SHA('a')}],questionScope:{directories:['src/'],web:false,checkIds:[]},members:[bridgeAsker(),scouter,architect],...over});
const ask=(seq,to,over={})=>({kind:'question',seq,body:{to,questions:[{id:'Q'+seq,text:'t',reason:'r',refs:['docs/spec.md:10'],...over}]}});
const tell=(seq,kind,over={})=>({kind:'answer',seq,body:{answers:[{questionId:'Q'+(seq-1),class:kind,text:'t',refs:['src/a.mjs:1'],command:null,exitCode:null,limits:null,...over}]}});
const sent={kind:'submitted',body:{summary:'draft ready'}};
const used=(to,count)=>Array.from({length:count},(_,i)=>({...request(i+1),from:P,to}));

test('question pairs alternate and count requests for each answerer',()=>{
 const decide=(message,over)=>decidePairTurn({pair:draft(over),message:{from:P,...message}});
 const raised={maxFixRounds:3,maxRequests:6,maxReads:null};
 assert.deepEqual(decide(ask(1,S),{requests:used(S,1)}),{type:'hand',to:S,next:'answer'});
 assert.deepEqual(decide(ask(9,A),{requests:[...used(S,3),...used(A,1)]}),{type:'hand',to:A,next:'answer'});
 assert.deepEqual(decide(ask(9,S),{requests:used(S,4)}),ended('escalated','request_limit_reached'));
 assert.deepEqual(decide(ask(9,S),{requests:used(S,4),limits:raised}),{type:'hand',to:S,next:'answer'});
 assert.deepEqual(decide(ask(9,A),{requests:used(A,4),limits:raised}),ended('escalated','request_limit_reached'));
 for(const kind of ['cited','ambiguous','fact','unanswerable'])assert.deepEqual(decide({...tell(2,kind),from:A}),{type:'hand',to:P,next:'work'},kind);
 assert.deepEqual(decide({...tell(2,'needs_change'),from:A}),ended('escalated','needs_change'));
 assert.deepEqual(decide({...tell(2,'conflict'),from:A}),ended('escalated','criteria_conflict'));
 assert.deepEqual(decide({...sent,seq:3}),ended('passed','submitted'));
});

test('question messages stay inside the role and the pair',()=>{
 const fields=(actor,next,message,over={})=>{
  const pair=draft({requests:next==='answer'?used(actor,1):[],turn:{...pairRecord().turn,seq:message.seq,actor,next},...over});
  return messageProblems({pair,role:actor,seq:message.seq,kind:message.kind,body:message.body}).map(item=>item.field);
 };
 assert.deepEqual(fields(P,'work',ask(1,S)),[]);assert.deepEqual(fields(P,'work',{...sent,seq:1}),[]);
 assert.deepEqual(fields(P,'work',ask(1,T)),['to']);
 assert.deepEqual(fields(P,'work',ask(1,A,{refs:[]})),['questions']);
 assert.deepEqual(fields(P,'work',ask(1,A,{text:'x'.repeat(2001)})),['questions']);
 assert.deepEqual(fields(P,'work',{kind:'submitted',seq:1,body:{summary:'x'.repeat(2001)}}),['summary']);
 assert.deepEqual(fields(P,'work',{kind:'work_done',seq:1,body:work}),['kind']);
 assert.deepEqual(fields(S,'answer',tell(2,'fact')),[]);assert.deepEqual(fields(S,'answer',tell(2,'unanswerable',{refs:[]})),[]);
 for(const [actor,kind,over] of [[S,'cited',{}],[A,'fact',{}],[S,'fact',{refs:[]}],[A,'conflict',{refs:['docs/spec.md:1']}]])
  assert.deepEqual(fields(actor,'answer',tell(2,kind,over)),['answers'],kind);
 const both=draft({requests:used(A,1),turn:{...pairRecord().turn,seq:2,actor:A,next:'answer'}});
 assert.deepEqual(messageProblems({pair:both,role:A,...tell(2,'cited'),questionIds:['Q1','Q2']}).map(item=>item.field),['answers']);
});

test('a turn carries the approved scope and its own limits',()=>{
 const pair=draft({requests:used(A,1)}),{references,questionScope}=pair;
 assert.deepEqual(questionTurnScope(pair,P),{references,questionScope,maxReads:null,checks:[],requestsLeft:{[S]:3,[A]:2}});
 assert.deepEqual([questionTurnScope(pair,S).maxReads,questionTurnScope(pair,A).maxReads,questionTurnScope(pair,A).requestsLeft],[30,10,null]);
 assert.equal(questionTurnScope(draft({limits:{maxFixRounds:3,maxRequests:3,maxReads:50}}),S).maxReads,50);
 assert.equal(questionTurnScope(pairRecord(),I),null);
 assert.match(composeTurnBrief({pair,role:S,next:'answer',message:{...ask(1,S),from:P}}),/"directories":\["src\/"\]/);
});
```

- [x] **2단계: 실패하는 동작 테스트.** 같은 파일에 더한다.

```js
async function questionRelay(t,record,replies,over={}){
 const refuse=async()=>{throw Error('a draft pair reads no cooperative, Git or content state');};
 const f=await relay(t,{replies,over:{cooperative:refuse,fileSet:refuse,content:refuse,snapshot:refuse,worktreeBusy:async()=>false,referenceHash:async()=>SHA('a'),...over}},record);
 f.leases.set('arch-1',{...f.leases.get('impl-1'),dispatchId:'arch-1'});
 await writeBrief(f.home,PAIR_ID,S,'Scouter assignment brief');
 return f;
}
const questions=()=>[ask(1,S),tell(2,'fact'),ask(3,A),tell(4,'cited'),{...sent,seq:5}];
/** Runs a check on every relay sleep; returning true cancels the pair once. */
function stopWhen(f,check){
 const {sleep}=f.ports;let stopped=false;
 f.ports.sleep=async ms=>{await sleep(ms);if(!stopped&&await check()){stopped=true;await writeControl(f.home,PAIR_ID,{requestId:'stop',action:'cancel'});}};
}

test('a Planner asks a Scouter and an Architect and submits in one pair',async t=>{
 const f=await questionRelay(t,draft(),questions()),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason,pair.rounds.length],['passed','submitted',0]);
 assert.deepEqual(pair.requests.map(entry=>[entry.to,entry.questionRef,entry.answerRef]),[[S,`pair:${PAIR_ID}:1`,`pair:${PAIR_ID}:2`],[A,`pair:${PAIR_ID}:3`,`pair:${PAIR_ID}:4`]]);
 assert.deepEqual(f.calls.filter(([name])=>['run','resume'].includes(name)),[['run','test-1'],['resume','impl-1'],['resume','arch-1'],['resume','impl-1']]);
 assert.ok(f.briefs[0].startsWith('Scouter assignment brief'));
});

for(const step of ['receive','validate','observe','prepare','hand'])test(`a question relay that dies before ${step} asks nothing twice`,async t=>{
 const f=await questionRelay(t,draft(),questions());let hits=0;
 await assert.rejects(f.run(1,{beforeStep:async name=>{if(name===step&&++hits===2)throw Error('crash');}}),/crash/);
 const pair=await f.run(2);assert.deepEqual([pair.state,pair.requests.length],['passed',2]);
 assert.equal(f.calls.filter(([name])=>name==='resume').length,3);
});

test('a bridge Scouter never starts beside a native Implementer',async t=>{
 let busy=true;const f=await questionRelay(t,draft(),[ask(1,S),tell(2,'fact'),{...sent,seq:3}],{worktreeBusy:async()=>busy}),held=await f.run(1);
 assert.deepEqual([held.state,held.pauseReason,held.attention.detail,f.calls],['paused','environment_blocked','worktree_busy',[]]);
 busy=false;await writeControl(f.home,PAIR_ID,{requestId:'go',action:'resume'});
 assert.equal((await f.run(2)).endReason,'submitted');
});

test('an Architect is not woken for a document that changed',async t=>{
 const f=await questionRelay(t,draft(),[ask(1,A)],{referenceHash:async()=>SHA('f')}),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.pauseReason,pair.attention.detail,f.calls],['paused','content_changed','reference_changed:docs/spec.md',[]]);
});

test('a native drafter keeps working without a time limit',async t=>{
 const members=[member(P,{part:'asker',route:'native',dispatchId:'impl-1',agentId:'a1',tokenHash:SHA('e'),attached:AT}),scouter];
 const f=await questionRelay(t,draft({members}),[ask(1,S),tell(2,'fact')]),{readLease}=f.ports;
 f.ports.readLease=async id=>id==='impl-1'?{...await readLease(id),route:'native',state:'running',nativeAgentId:'a1'}:readLease(id);
 stopWhen(f,()=>f.ports.now()>Date.parse(AT)+1800000);
 await appendMessage(f.home,{version:1,pairId:PAIR_ID,from:P,to:S,...ask(1,S),bodySha256:SHA('b'),source:'pair-tool',createdAt:AT});
 await markSeen(f.home,PAIR_ID,P,{at:Date.parse(AT)+60000,waitingSince:null,seq:1});
 const pair=await f.run(1);assert.deepEqual([pair.state,pair.endReason,pair.requests.length],['cancelled','orchestrator',1]);
});

test('an answerer whose wait ran out is woken before its turn',async t=>{
 const members=[bridgeAsker(),member(S,{part:'answerer',route:'native',start:'on-demand',dispatchId:'sc-1',agentId:'s1',tokenHash:SHA('e'),attached:AT})];
 const f=await questionRelay(t,draft({members}),[ask(1,S)]),old=Date.parse(AT)-3900001;let live;
 f.leases.set('sc-1',{...f.leases.get('impl-1'),dispatchId:'sc-1',route:'native',state:'running',nativeAgentId:'s1'});
 await markSeen(f.home,PAIR_ID,S,{at:old,waitingSince:old,seq:0});
 stopWhen(f,async()=>{live=await readPairRecord(f.home,PAIR_ID);return live.attention!==null;});
 await f.run(1);
 assert.deepEqual([live.attention.code,live.attention.role,live.members[1].attached],['wake_member',S,null]);
});
```

`tests/node/pair-store.test.mjs`에는 다음을 더하고 도우미 import에 `AT`를 추가한다.

```js
test('question pairs hold a slot only for a native member without a live lease',()=>{
 const holds=(members,leases=[],over={})=>store.pairSlotHolds({pairs:[pairRecord({kind:'draft-questions',recordMode:'pair-only',members,...over})],leases,host:'claude'}).map(entry=>entry.holds);
 const asker=over=>member('arc_planner',{part:'asker',route:'native',dispatchId:'p-1',...over}),answerer=over=>member('arc_architect',{part:'answerer',start:'resume',route:'native',dispatchId:'a-1',...over});
 const leases=[{dispatchId:'p-1',state:'running'},{dispatchId:'a-1',state:'completed'}];
 assert.deepEqual(holds([asker(),answerer()],leases),[]);
 assert.deepEqual(holds([asker(),answerer({attached:AT})],leases),[1]);
 assert.deepEqual(holds([asker(),answerer({attached:AT,endedAt:AT})],leases),[]);
 assert.deepEqual(holds([asker({route:'bridge'}),answerer({route:'bridge'})],leases.map(lease=>({...lease,state:'completed'}))),[]);
 const free={routingRevision:null},none={dispatchId:null};
 assert.deepEqual(holds([asker(none),answerer(none)],[],free),[1]);
 assert.deepEqual(holds([asker(none),answerer({...none,attached:AT})],[],free),[2]);
});

test('a native writer in the same worktree blocks bridge answerers',()=>{
 const target={realpath:'/repo',gitCommonDir:'/repo/.git'},native=pairRecord({members:[member('arc_implementer',{route:'native'}),member('arc_tester')]});
 const busy=(pairs,writers=[],extra={})=>store.nativeWriterBusy({pairs,writers,target,...extra});
 assert.equal(busy([native]),true);assert.equal(busy([native],[],{excludePairId:PAIR_ID}),false);
 assert.equal(busy([pairRecord()]),false);assert.equal(busy([{...native,target:{...native.target,realpath:'/other'}}]),false);
 assert.equal(busy([],[{dispatchId:'x',gitCommonDir:'/repo/.git'}]),true);assert.equal(busy([],[{dispatchId:'x',gitCommonDir:null}]),true);
 assert.equal(busy([],[{dispatchId:'x',gitCommonDir:'/other/.git'}]),false);
 assert.equal(busy([{...native,target:{...native.target,realpath:'/linked'}}],[{dispatchId:'impl-1',gitCommonDir:'/repo/.git'}]),false);
});

test('question scope and references have one exact shape',()=>{
 const references=[{path:'docs/spec.md',version:4,sha256:SHA('a')}],questionScope={directories:['src/'],web:false,checkIds:[]};
 const record=over=>pairRecord({kind:'draft-questions',recordMode:'pair-only',criteria:[],checks:[],allowedPaths:[],references,questionScope,...over});
 assert.ok(store.validatePairRecord(record()));
 for(const bad of [{questionScope:null},{questionScope:{...questionScope,web:'no'}},{questionScope:{...questionScope,extra:1}},{references:[{path:'docs/spec.md'}]},{references:[{...references[0],path:'../spec.md'}]}])
  assert.throws(()=>store.validatePairRecord(record(bad)),{code:'record_corrupt'});
});
```

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs`. 예상: `questionTurnScope` export가 없어 `pair-relay`가 실패하고, `pair-store`는 새 테스트 셋만 실패한다.

- [x] **4단계: 판정 구현.**

```ts
const isQuestionKind=(kind:PairKind)=>kind==='draft-questions';
const QUESTION_STOPS:Record<string,string>={needs_change:'needs_change',conflict:'criteria_conflict'};
export const requestLimit=(pair:PairRecord,role:string)=>role==='arc_scouter'?pair.limits.maxRequests:3;
const requestsTo=(pair:PairRecord,role:string)=>pair.requests.filter(entry=>entry.to===role).length;
function decideQuestion(pair:PairRecord,message:PairMessage):PairDecision{
 const body=message.body as Record<string,any>;
 if(message.kind==='submitted')return ended('passed','submitted');
 // The current question is already in requests[] when it is judged.
 if(message.kind==='question')return requestsTo(pair,body.to)>requestLimit(pair,body.to)?ended('escalated','request_limit_reached'):{type:'hand',to:body.to,next:'answer'};
 const stop=body.answers.map((answer:Record<string,any>)=>QUESTION_STOPS[answer.class]).find(Boolean);
 return stop?ended('escalated',stop):{type:'hand',to:roleOf(pair,'asker')!,next:'work'};
}
```

`messageProblems`에 더하는 규칙:

| 대상 | 규칙 |
|---|---|
| `kind` | 묻는 역할의 `work`에는 `question`과 `submitted`, 답하는 역할의 `answer`에는 `answer`. `hold`와 `escalate`는 언제나 허용한다. |
| `question` | `to`는 이 짝의 `answerer`다. 질문은 1–3개, `id`는 겹치지 않고 `text`와 `reason`은 각각 1–2000자다. Architect에게 묻는 질문에는 `refs`가 하나 이상 있다. |
| `answer` | `questionIds`마다 답 하나. `class`는 Scouter가 `fact`·`unanswerable`, Architect가 `cited`·`ambiguous`·`needs_change`·`conflict`·`unanswerable`이다. |
| 근거 | `fact`는 `refs` 하나 이상, `conflict`는 둘 이상. `cited`와 `ambiguous`는 plan 2의 `파일:줄` 규칙을 쓴다. |
| `submitted` | `{summary}`만 있고 1–2000자다. |

`sendPairMessage`와 전달 프로그램은 plan 2처럼 `openQuestionIds`의 값을 `questionIds`로 넘긴다.

앞 plan의 코드에서 함께 바꾸는 곳:
  - `MESSAGE_KINDS`에 `submitted`를 더해 bridge의 결과에서도 읽는다. `expectedKinds`와 `composeTurnBrief`의 본문 안내에 질문 짝의 메시지 종류를 더한다.
  - `requireSupported`는 `pair-only`의 `draft-questions`를 받는다. `review-observation`은 P3-T6까지 `kind_unsupported`다.
  - `recordMode`가 `pair-only`인 수정 짝의 분기(내용 지문 읽기, 회차 무효 처리, 통과 직전 확인, 재개 때의 확인)는 질문 짝에서 실행하지 않는다. 질문 짝은 `rounds[]`를 만들지 않는다.
  - 재개할 때 붙는 `{kind: 'resume-note', seq, note}`는 질문 짝의 `references[]`에도 들어간다. `validatePairRecord`는 승인 문서 형식과 이 형식만 받는다. `questionTurnScope`의 `references`와 `referenceHash` 비교에는 승인 문서만 넣는다. `your_turn.references`의 처리는 그대로다. `resume`에 `note`를 준 질문 짝이 이어서 끝나는 테스트를 더한다.

- [x] **5단계: 차례와 기록 구현.** plan 1의 단계 이름과 저장 순서를 그대로 쓴다.

| 단계 | 질문 짝에서 하는 일 |
|---|---|
| `wait` | 이미 있는 메시지를 부재 확인보다 먼저 처리한다. native 묻는 역할의 `deadlineAt`은 null이다. |
| `observe` | `requests[]`에 질문이나 답을 한 번 적는다. HEAD, 범위 밖 변경, `staging`은 보지 않는다. |
| `record`, `resolve` | 단계 이름만 저장한다. |
| `prepare` | Architect에게 넘기기 전에 모든 `references[]`의 `referenceHash`를 비교한다. bridge 답변자면 `worktreeBusy`를 확인한 뒤 `on-demand` dispatch를 준비한다. |
| `hand` | plan 1·2의 실행, 재개, `start_member`, `wake_member`를 쓴다. |

  - 문서가 다르면 `paused/content_changed`, `attention.detail`은 `reference_changed:<path>`다. `resume` 조건은 모든 값이 다시 같아지는 것이다.
  - `worktreeBusy`면 `paused/environment_blocked`, `attention.detail`은 `worktree_busy`다. 재개하면 다시 확인한다.
  - 답변자의 재개가 거부되면 기존 이유대로 멈추고 `attention.detail`에 코드를 적는다. 새 역할은 만들지 않는다.
  - native 답변자의 `seen.waitingSince`가 3900000 ms보다 오래됐으면 `attached`를 null로 바꾸고 `wake_member`를 알린다. 다시 `attach`한 것은 `absences`에 세지 않는다.
  - `composeTurnBrief`는 `questionTurnScope` 결과를 JSON으로 넣는다. token은 넣지 않는다.
  - `pairSlotHolds`: 질문 짝은 native이고 `endedAt`이 null인 구성원 중 끝나지 않은 lease가 없는 것만 센다. 묻는 역할은 여는 때부터, 답변자는 `attached`부터다.
  - `nativeWriterBusy`: 살아 있는 짝의 native `fixer`는 `target.realpath`로 비교한다. 짝에 든 dispatch는 `writers`에서 뺀다. 짝 밖의 lease에는 worktree 기록이 없으므로 같은 저장소이거나 저장소를 모르면 사용 중으로 본다.
  - 실제 port: `writers`는 끝나지 않았고 시작된 native Implementer lease와 `readRepositoryRecord`로 만든다. `referenceHash`는 worktree 안의 파일을 `openNoFollow`로 읽는다.

- [x] **6단계: GREEN 확인.** `runtime-exports.json`에 새 이름을 더하고 BUILD, MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/pair-service.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/runtime-core.test.mjs tests/node/role-routing-publish.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-tools.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 두 모듈을 직접 또는 `pair-service`, `role-routing`, installer를 통해 쓰는 테스트다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred)
**보류 조건:** ①②③의 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): 초안 작성 중 질문 짝의 차례 처리 추가`

---

## P3-T2: ④⑤를 여는 조건과 차례 정보

**목표와 범위:** `pair-open`이 Mixed routing의 `draft-questions`를 열고, `pair_wait`가 질문 범위와 남은 요청을 돌려주게 한다.

**Files:**
- 변경: `src/runtime/pair-service.mts`(`pairInputProblems`, `openPair`, `waitPairTurn`, `pairStatus`, `PairDeps`), `src/mcp/tools.mts`(`arc_pair_open`의 입력 안내), `src/runtime/pair-relay.mts`(재개한 역할에게 배정 글을 주는 조건 `spoke`만), `src/runtime/role-supervisor.mts`(`runSupervisor`가 결과 경로를 정하는 위치만)
- 테스트: `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/mcp-tools.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `MANIFEST.sha256`

**Parallel:**
- Batch: B2
- After: P3-T1
- Paths: `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `src/runtime/role-supervisor.mts`, `tests/node/role-bridge-resume.test.mjs`, `src/mcp/tools.mts`, `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/mcp-tools.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: `questionTurnScope`와 `nativeWriterBusy`를 부르고, 전달 프로그램이 처리하지 못하는 짝을 먼저 열면 안 된다.

**Interfaces:**
- Consumes: P3-T1의 함수와 형식
- Produces:
  - `PairDeps.resume?: typeof resumeRoleDispatch`
  - `your_turn.scope`: `questionTurnScope`의 결과, 수정 짝에서는 null
  - `your_turn.remaining.requests`: 질문 짝에서는 `requestsLeft` 중 가장 큰 값

**Spec과 AC:** 4.6 ④⑤, 4.7, 4.9, 4.12. AC3의 여는 조건

- [x] **1단계: 테스트 도우미.** `openFixture`에 `scenario: 'draft-questions'`를 더한다. `fixer`는 Planner, `judge`는 Scouter와 Architect의 플랫폼이다. Planner는 예약된 dispatch, Architect는 `sessionId`가 있는 끝난 dispatch다. worktree에 `docs/spec.md`를 만든다. `input`은 다음과 같다.
  - `kind: 'draft-questions'`, `taskId: 'draft-1'`
  - Planner `asker/now`, Scouter `answerer/on-demand`, Architect `answerer/resume`
  - `references`는 그 파일의 실제 SHA-256, `questionScope: {directories: ['src/'], web: false, checkIds: []}`

- [x] **2단계: 실패하는 테스트.** `tests/node/pair-service.test.mjs`에 더한다. 기존 `unsupported combinations never open`의 첫 경우와 `tests/node/mcp-tools.test.mjs`의 `kind: 'draft-questions'`는 `review-observation`으로 바꾼다.

```js
const allowRun=async({dispatchId})=>({decision:'allow',dispatchId,routeStatus:'starting'});
async function openDraft(t,options={},change=input=>input,extra={}){
 const fixture=await openFixture(t,{fixer:'claude',judge:'codex',scenario:'draft-questions',...options});
 const result=await openPair({context:fixture.context,input:change(fixture.input)},{...fixture.deps,run:allowRun,resume:allowRun,...extra});
 return {...fixture,result,pair:(await listPairs(fixture.f.userHome)).pairs.find(pair=>pair.pairId===result.pairId)};
}

test('a question pair opens without fix inputs or cooperative records',async t=>{
 for(const [fixer,native] of [['claude',true],['codex',false]]){
  const {result,pair,started}=await openDraft(t,{fixer});
  assert.equal(result.decision,'allow',JSON.stringify(result.reasons));assert.equal(started.length,1);
  assert.deepEqual([pair.recordMode,pair.turn.actor,pair.turn.next,pair.turn.deadlineAt===null],['pair-only','arc_planner','work',native]);
  assert.deepEqual(pair.limits,{maxFixRounds:3,maxRequests:3,maxReads:30});
 }
});

test('question pairs refuse other members, scopes and changed documents',async t=>{
 const edit=(role,over)=>input=>({...input,members:input.members.map(entry=>entry.role===role?{...entry,...over}:entry)});
 const only=(...roles)=>input=>({...input,members:input.members.filter(entry=>roles.includes(entry.role))});
 const scope=over=>input=>({...input,questionScope:{...input.questionScope,...over}});
 const cases=[only('arc_planner'),edit('arc_scouter',{role:'arc_implementer'}),edit('arc_architect',{start:'on-demand'}),edit('arc_scouter',{start:'resume'}),
  input=>({...only('arc_architect','arc_scouter')(input),members:[{...input.members[0],role:'arc_architect'},input.members.find(entry=>entry.role==='arc_architect')]}),
  scope({directories:[]}),scope({web:1}),scope({checkIds:['K1']}),input=>({...input,references:[]}),
  input=>({...input,references:[{...input.references[0],sha256:SHA('f')}]}),
  input=>({...input,limits:{maxRequests:0}}),input=>({...input,limits:{maxRequests:11}}),input=>({...input,limits:{maxReads:201}})];
 for(const [index,change] of cases.entries()){
  const {result,f}=await openDraft(t,{},change);
  assert.equal(code(result),'invalid_request','case '+index);assert.deepEqual((await listPairs(f.userHome)).pairs,[]);
 }
});

test('a bridge answerer waits for native work in the same worktree',async t=>{
 for(const [judge,expected] of [['codex','worktree_busy'],['claude',undefined]]){
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge,scenario:'draft-questions'});
  await createPairRecord(f.userHome,pairRecord({cwd:f.cwd,target:{realpath:f.cwd,gitCommonDir:f.cwd+'/.git',head:'a'.repeat(40)},taskId:'T8',members:[member('arc_implementer',{route:'native',dispatchId:'x1'}),member('arc_tester',{route:'native',dispatchId:'x2'})]}));
  assert.equal(code(await openPair({context,input},deps)),expected);
 }
});

test('a drafter that is woken again starts the pair on its next segment',async t=>{
 const resumed=[],extra={run:async()=>{throw Error('unexpected first run');},resume:async({dispatchId,brief})=>{resumed.push([dispatchId,brief]);return allowRun({dispatchId});}};
 const change=input=>({...input,members:[{role:'arc_architect',part:'asker',route:'bridge',start:'resume',dispatchId:input.members.find(entry=>entry.role==='arc_architect').dispatchId,brief:'next answer'},input.members.find(entry=>entry.role==='arc_scouter')]});
 const {result,pair}=await openDraft(t,{},change,extra);
 assert.equal(result.decision,'allow',JSON.stringify(result.reasons));
 assert.deepEqual([resumed,pair.turn.segment],[[[pair.members[0].dispatchId,'next answer']],1]);
});

test('a following pair keeps the requests already used',async t=>{
 const requests=[1,2,3].map(n=>({id:'Q'+n,from:'arc_planner',to:'arc_architect',questionRef:`pair:${PAIR_ID}:${n}`,answerRef:null,command:null,exitCode:null,contentFingerprint:null,evidencePath:null,limits:null}));
 for(const [taskId,expected] of [['draft-1',3],['other',null]]){
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'codex',scenario:'draft-questions'});
  await createPairRecord(f.userHome,pairRecord({kind:'draft-questions',recordMode:'pair-only',taskId,requests,references:input.references,questionScope:input.questionScope,state:'escalated',endReason:'needs_change',turn:null}));
  const result=await openPair({context,input:{...input,previousPairId:PAIR_ID}},deps);
  if(expected===null)assert.equal(code(result),'invalid_request');
  else assert.equal((await readPairRecord(f.userHome,result.pairId)).requests.length,expected);
 }
});

test('a question turn shows its scope and the requests left',async t=>{
 const references=[{path:'docs/spec.md',version:4,sha256:SHA('a')}],questionScope={directories:['src/'],web:false,checkIds:[]};
 const requests=[{id:'Q1',from:'arc_planner',to:'arc_architect',questionRef:`pair:${PAIR_ID}:1`,answerRef:null,command:null,exitCode:null,contentFingerprint:null,evidencePath:null,limits:null}];
 const read=async(actor,next)=>{
  const userHome=await pairHome(t),token=createPairToken(PAIR_ID),own=role=>role===actor?{tokenHash:token.hash,attached:AT}:{};
  const members=[member('arc_planner',{part:'asker',route:'native',dispatchId:'p-1',...own('arc_planner')}),member('arc_scouter',{part:'answerer',start:'on-demand',dispatchId:null}),member('arc_architect',{part:'answerer',start:'resume',route:'native',dispatchId:'a-1',...own('arc_architect')})];
  await createPairRecord(userHome,pairRecord({kind:'draft-questions',recordMode:'pair-only',criteria:[],checks:[],allowedPaths:[],references,questionScope,requests,members,turn:{...pairRecord().turn,seq:2,actor,next}}));
  await appendMessage(userHome,{version:1,pairId:PAIR_ID,seq:1,from:'arc_planner',to:actor,kind:'question',body:{to:'arc_architect',questions:[{id:'Q1',text:'t',reason:'r',refs:['docs/spec.md:1']}]},bodySha256:SHA('b'),source:'pair-tool',createdAt:AT});
  await writeRelayHeartbeat(userHome,PAIR_ID,{generation:1,at:Date.parse(AT)});
  return waitPairTurn({userHome,env:{},input:{tokens:[token.token],waitMs:0}},{now:()=>Date.parse(AT),sleep:async()=>{},startRelay:async()=>{throw Error('unexpected start');}});
 };
 assert.deepEqual((await read('arc_architect','answer')).scope,{references,questionScope,maxReads:10,checks:[],requestsLeft:null});
 const asker=await read('arc_planner','work');
 assert.deepEqual([asker.scope.requestsLeft,asker.remaining.requests],[{arc_scouter:3,arc_architect:2},3]);
 const fix=await nativePair(t);assert.equal((await fix.call(waitPairTurn,{tokens:[fix.tokens.fixer],waitMs:0})).scope,null);
});
```

  - `a review pair resumes its bridge Reviewer and confirmer through the detached relay`는 `final-0`과 `review-0`을 그대로 써서, 같은 테스트를 동시에 실행하면 bridge의 임시 폴더가 겹친다. 이 테스트가 재개하는 dispatch ID를 실행마다 다르게 만들고, 두 번 동시에 실행해 확인한다.

  P3-T1의 구현과 검증에서 찾은 것도 실패하는 테스트로 먼저 만든다.
  - native 답변자는 질문 짝에서 65분까지 기다린다. 25분이 지나도 `waiting`이고 65분에 `expired`다. 수정 짝의 대기 한도는 그대로다.
  - `expired`나 부재 뒤 다시 `attach`한 구성원의 다음 `pair_wait`는 새 대기로 시작한다. 이전 `waitingSince` 때문에 바로 `expired`가 되지 않는다.
  - `questionScope.directories`의 절대 경로, 빈 값, `..`, 역슬래시는 `invalid_request`다. 끝의 `/`는 허용한다.
  - 이전 짝에서 묻던 Architect가 새 짝에서 답할 때, 복사된 요청과 상관없이 첫 재개의 입력이 이 짝의 배정 글로 시작한다.

  - `tests/node/role-bridge-resume.test.mjs`: 재개할 때 supervisor가 새 segment의 lease보다 먼저 이전 lease를 읽어도 새 segment를 실행하고 `segments/<n>/result.md`에 쓴다. 부모가 lease를 쓰기 전에 supervisor의 첫 읽기가 끝나는 순서를 고정해 만든다(task Tester가 찾은 간헐 실패).

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-service.test.mjs`. 예상: `kind_unsupported`로 거부되고 `scope`가 없어 새 테스트가 실패한다.

- [x] **4단계: 구현.** plan 1의 일곱 단계 순서를 유지한다.

| 구성원 | 허용하는 값 |
|---|---|
| 묻는 역할 | `arc_architect` 또는 `arc_planner`, `asker`, `now` 또는 `resume` |
| Scouter | `answerer`, `on-demand` |
| Architect 답변자 | `answerer`, `resume`. 묻는 역할이 `arc_planner`일 때만 |

  - `references[]`와 `questionScope`는 P3-T1의 형식이다. Scouter가 있으면 `directories`가 하나 이상, Architect 답변자가 있으면 `references[]`가 하나 이상이다. `checkIds`는 비어 있다.
  - 여는 순간 모든 `references[]`의 SHA-256을 비교한다. 다르면 `invalid_request`와 필드 `references`다.
  - `criteria[]`, `checks[]`, `allowedPaths[]`, `findings[]`가 있으면 `invalid_request`다. 기록에는 빈 배열로 넣는다.
  - `recordMode`는 언제나 `pair-only`이고 cooperative 상태를 읽지 않는다.
  - bridge 구성원이 하나라도 있으면 `nativeWriterBusy`를 확인한다. 반대로 native `fixer`가 든 수정 짝을 열 때, 같은 worktree의 질문 짝에서 bridge 구성원의 lease가 실행 중이면 `worktree_busy`다.
  - 6단계에서 묻는 역할이 bridge `resume`이면 받은 `brief`로 `deps.resume`을 부르고 `turn.segment`에 `lease.segment + 1`을 넣는다. native `resume`이면 `tokens`를 돌려주고 Orchestrator가 깨운 뒤 `attach`한다.
  - `previousPairId`는 같은 workflow·`kind`·`taskId`의 끝난 짝이어야 한다. 그 짝의 `requests[]`를 복사한다. 아니면 `invalid_request`다.
  - `waitPairTurn`의 대기 한도는 상대의 차례 제한에 5분을 더한 값이고 가장 길어도 65분이다(spec 4.7). 차례 제한이 없는 묻는 역할을 기다리는 답변자는 65분이다. 대기의 시작은 `waitingSince`와 `attached` 가운데 늦은 시각이다.
  - `runSupervisor`는 `artifactDir`와 `resultFile`을 잠금 안에서 다시 읽은 lease로 정한다. 첫 읽기의 `segment`는 재개 직전의 값일 수 있어 `argsDigest`가 어긋난다. 여는 순서, lease 형식, 다른 검사는 바꾸지 않는다.
  - `spoke`는 이 짝의 요청(`pair:<pairId>:`)만 본다.
  - `pairStatus`는 질문 짝의 `acceptance`를 null로 돌려주고 `requestsLeft`를 더한다.
  - `tools.mts`의 안내에 `draft-questions`와 두 입력을 적는다. 도구 수는 그대로다.

- [x] **5단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-build.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-server-process.test.mjs tests/node/mcp-env.test.mjs tests/node/mcp-management.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-api.test.mjs tests/node/ui-skills.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-run.test.mjs tests/node/role-supervisor-descendants.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs tests/node/host-gemini-grok.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** `pair-service.mjs`와 `tools.mjs`를 직접 또는 명령·서버를 통해 쓰는 테스트다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred). 새 export는 없다.
**보류 조건:** ①②③의 입력이나 결과를 바꿔야 통과함
**Commit:** `feat(runtime): 조사 질문과 문서 질문 짝 열기 추가`

---

## P3-T3: Standalone 짝

**목표와 범위:** 활성 설정이 없는 Claude CLI와 Codex CLI host에서 native 역할끼리 짝을 연다. lease를 만들지 않는다.

**Files:**
- 변경: `src/runtime/role-routing.mts`(새 `hasRoutingMarker`), `src/runtime/pair-service.mts`(`openPair`, `controlPair`의 `attach`), `src/runtime/pair-relay.mts`(구성원 ID, `cancel`), `src/runtime/pair-store.mts`(`validatePairRecord`)
- 테스트: `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/fixtures/runtime-exports.json`, `MANIFEST.sha256`, `tests/node/role-bridge-run.test.mjs`, `tests/node/gemini-bridge.test.mjs`, `tests/node/grok-bridge.test.mjs`(세 파일은 `probeTimeoutMs` 값만)

**Parallel:**
- Batch: B3
- After: P3-T2
- Paths: `src/runtime/role-routing.mts`, `src/runtime/pair-service.mts`, `src/runtime/pair-relay.mts`, `src/runtime/pair-store.mts`, `tests/node/pair-service.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/fixtures/runtime-exports.json`, `tests/node/role-bridge-run.test.mjs`, `tests/node/gemini-bridge.test.mjs`, `tests/node/grok-bridge.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P3-T2가 바꾼 `openPair`의 구성원 표와 자리 계산에 Standalone 분기를 넣는다.

**Interfaces:**
- Consumes: plan 2의 `content(paths)` port, `readHostLimits`, `withRoutingLock`
- Produces:

```ts
export async function hasRoutingMarker(hostHome:string):Promise<boolean>;   // ENOENT만 false, 다른 오류는 던진다
// pair_unavailable의 새 detail: 'standalone_native_only'
```

**Spec과 AC:** 4.2, 4.7, 4.8, 4.12, U6, J24. AC3, AC6, AC7의 Standalone

- [x] **1단계: 테스트 도우미.** `openFixture`에 `standalone: true`와 `records`(기본값 `false`)를 더한다. 임시 home에서 두 플랫폼의 `arc-role-platform-routing.prepared.json`과 활성 설정을 지운다. 구성원은 모두 `route: 'native'`이고 `dispatchId`와 `agentId`가 없다. `records: true`면 plan 1과 같은 cooperative 상태를 둔다.

- [x] **2단계: 실패하는 테스트.** `tests/node/pair-service.test.mjs`에 더한다. `node:fs/promises`를 `fs`로, `node:path`를 `path`로 import한다.

```js
test('standalone roles open first and join by agent ID',async t=>{
 for(const [records,recordMode] of [[true,'cooperative'],[false,'pair-only']]){
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'claude',standalone:true,records});
  const opened=await openPair({context,input},deps);
  assert.equal(opened.decision,'allow',JSON.stringify(opened.reasons));assert.ok(opened.tokens.arc_implementer);
  const pair=await readPairRecord(f.userHome,opened.pairId);
  assert.deepEqual([pair.recordMode,pair.routingRevision,pair.members.map(entry=>entry.dispatchId)],[recordMode,null,[null,null]]);
 }
});

test('standalone needs a missing marker, native members and a free slot',async t=>{
 const setup=()=>openFixture(t,{fixer:'claude',judge:'claude',standalone:true,limits:{total:100,concurrent:2}});
 const bridge=await setup(),members=[bridge.input.members[0],{...bridge.input.members[1],route:'bridge',prepare:{role:'arc_tester'},brief:'b'}];
 const held=await openPair({context:bridge.context,input:{...bridge.input,members}},bridge.deps);
 assert.deepEqual([code(held),held.detail],['pair_unavailable','standalone_native_only']);
 const broken=await setup();await fs.writeFile(path.join(broken.f.claudeHome,'arc-role-platform-routing.prepared.json'),'{');
 assert.equal(code(await openPair({context:broken.context,input:broken.input},broken.deps)),'activation_unverified');
 const full=await setup();assert.equal((await openPair({context:full.context,input:full.input},full.deps)).decision,'allow');
 assert.equal(code(await openPair({context:full.context,input:{...full.input,requestId:'open-2',taskId:'T2',allowedPaths:['other/']}},full.deps)),'capacity_exhausted');
});
```

`tests/node/pair-relay.test.mjs`에 더한다.

```js
async function standaloneRelay(t,replies,{fixerId='a1',recordMode='pair-only',over={}}={}){
 const refuse=async()=>{throw Error('standalone pairs own no dispatch');},native={route:'native',platform:'claude',dispatchId:null};
 const members=[member(I,{...native,agentId:fixerId,tokenHash:SHA('e'),attached:fixerId&&AT}),member(T,{...native,start:'on-demand',tokenHash:SHA('f')})];
 const f=await relay(t,{replies:[replies[0]],over:{prepareDispatch:refuse,runDispatch:refuse,resumeDispatch:refuse,cancelDispatch:refuse,readLease:refuse,content:async()=>SHA('c'),...over}},{members,recordMode,routingRevision:null});
 for(const reply of replies)await appendMessage(f.home,{version:1,pairId:PAIR_ID,...reply,from:reply.kind==='work_done'?I:T,to:reply.kind==='work_done'?T:I,bodySha256:SHA('b'),source:'pair-tool',createdAt:AT});
 await writeControl(f.home,PAIR_ID,{requestId:'join-tester',action:'attach',role:T,agentId:'a2',tokenHash:SHA('f')});
 return f;
}

test('standalone roles finish fail, fix and pass without a dispatch',async t=>{
 const f=await standaloneRelay(t,failThenPass()),pair=await f.run(1);
 assert.deepEqual([pair.state,pair.endReason,pair.rounds.length,pair.members.map(entry=>entry.agentId)],['passed','verified',4,['a1','a2']]);
});

test('standalone cooperative records name the attached agent',async t=>{
 const f=await standaloneRelay(t,failThenPass(),{recordMode:'cooperative'}),{cooperative}=f.ports,resolved=[];
 f.ports.cooperative=async(command,input,...rest)=>{if(command==='record')resolved.push(JSON.stringify(input).includes('"a1"'));return cooperative(command,input,...rest);};
 assert.equal((await f.run(1)).state,'passed');assert.ok(resolved.length>0&&resolved.every(Boolean));
});

test('an unknown Implementer ID waits for attach before anything is recorded',async t=>{
 const f=await standaloneRelay(t,[done(1),judged(2,'pass')],{fixerId:null,recordMode:'cooperative'}),paused=await f.run(1);
 assert.deepEqual([paused.state,paused.pauseReason,paused.attention.code,paused.attention.role,paused.rounds.length],['paused','native_absent','start_member',I,0]);
 await writeControl(f.home,PAIR_ID,{requestId:'join-fixer',action:'attach',role:I,agentId:'a1',tokenHash:SHA('e')});
 await writeControl(f.home,PAIR_ID,{requestId:'go',action:'resume'});
 assert.deepEqual([(await f.run(2)).endReason],['verified']);
});
```

`tests/node/pair-store.test.mjs`에 더한다.

```js
test('a record without a routing revision holds native members and no dispatch',()=>{
 const native={route:'native',dispatchId:null},members=[member('arc_implementer',native),member('arc_tester',native)];
 assert.ok(store.validatePairRecord(pairRecord({routingRevision:null,members})));
 for(const bad of [{route:'bridge',dispatchId:null},{route:'native',dispatchId:'d1'}])
  assert.throws(()=>store.validatePairRecord(pairRecord({routingRevision:null,members:[members[0],member('arc_tester',bad)]})),{code:'record_corrupt'});
});
```

  P3-T2의 구현에서 찾은 것도 `tests/node/pair-relay.test.mjs`에 실패하는 테스트로 먼저 만든다. 질문 짝의 bridge 묻는 역할을 답을 받은 뒤 다시 켜기 직전에 같은 worktree에서 native Implementer가 쓰고 있으면 `paused/environment_blocked`와 `detail: 'worktree_busy'`다. 끝난 뒤 `resume`하면 그 차례를 한 번만 실행한다.

  활성 설정이 없으면 `locateAnchorHome`이 오류를 낸다. 가짜 port를 쓰는 위 테스트는 이것을 찾지 못하므로 다음도 실패하는 테스트로 먼저 만든다.
  - `localPorts`를 쓰는 실제 전달 프로그램이 Standalone 수정 짝을 `work_done`에서 `pass`까지 진행한다.
  - 통과한 Standalone 짝의 `pair-status`가 `acceptance`에 실제 값(`contentMatches: true`, `requiredChecksPassed: true`)을 돌려준다. `cooperative`와 `pair-only`를 모두 확인한다.

  `tests/node/role-bridge-run.test.mjs`, `tests/node/gemini-bridge.test.mjs`, `tests/node/grok-bridge.test.mjs`의 `probeTimeoutMs: 1000`은 10000으로 바꾼다. 로그인 상태 확인이 1초를 넘으면 가끔 실패한다(P3-T2의 task Tester가 재현). 제한 시간 초과를 일부러 확인하는 테스트가 있으면 그 테스트의 값은 그대로 둔다.

  첫 `attach`의 token(spec O26)도 실제 전달 프로그램으로 실패하는 테스트를 먼저 만든다. `pair-open`에서 받은 token으로 `pair_wait`를 부른 역할이 `attach` 뒤에도 같은 token으로 메시지를 보내고 받는다. `now`와 `on-demand`, `open`과 `paused/native_absent`를 확인한다. ID가 있는 구성원을 다시 `attach`하면 지금처럼 새 token이 나오고 이전 token은 무효다.

  기존 테스트 `open holds for a missing marker`는 Standalone을 지원하지 않던 때의 기대값이다. 반복 목록에서 빼고 `deny`, `invalid_request`, 짝 없음, 전달 프로그램 시작 없음을 확인하는 테스트로 옮긴다. 바꾸는 기존 기대값은 이것 하나다.

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs`. 예상: `record_mode_unsupported` 또는 `activation_unverified`로 거부되고 `readLease` 호출로 실패한다.

- [x] **4단계: 구현.**

```ts
/** Only an absent marker means standalone. A broken or unreadable one stays an activation failure. */
export async function hasRoutingMarker(hostHome:string){
 try{await fs.lstat(path.join(hostHome,'arc-role-platform-routing.prepared.json'));return true;}
 catch(error){if((error as NodeJS.ErrnoException|null)?.code==='ENOENT')return false;throw error;}
}
```

  - `openPair` 3단계에서 host home의 표시를 확인한다. 읽기 오류와 잘못된 내용은 `activation_unverified` hold다. host, desktop, Windows, `arc-pair` 등록 조건은 Mixed routing과 같다.
  - `recordMode`: 수정 짝은 `workflowId`의 cooperative 상태가 있으면 `cooperative`다. 이때 task 등록이 없으면 `records_required`다. 상태가 없으면 `pair-only`다. ②③⑤의 구성원과 필드 규칙은 같으며 lease 확인만 하지 않는다.
  - `now`와 `on-demand`는 ID 없이 받는다. `resume`은 `agentId`가 필요하다. bridge 구성원이 있으면 다른 입력 검사보다 먼저 `pair_unavailable`과 `standalone_native_only`로 거부한다. native 구성원에 `dispatchId`나 `prepare`가 있으면 `invalid_request`다. `gateSnapshot`은 null이다.
  - 5단계의 잠금은 host home의 routing 잠금을 쓴다. 자리는 `readHostLimits(hostHome).maxConcurrent`와 그 host의 `pairSlotHolds` 합으로 계산한다. 이전 Mixed routing의 lease는 세지 않는다.
  - 전달 프로그램의 `worktreeBusy` 확인은 질문 짝의 bridge 답변자뿐 아니라 다시 켜는 bridge 묻는 역할에도 적용한다.
  - `routingRevision`이 null인 짝은 lease 저장소를 찾지 않는다. `localPorts`의 `listWorktreeLeases`, `worktreeBusy`와 `pair-service.mts`의 `acceptanceFacts`는 lease가 없는 것으로 계산한다. 이전 Mixed routing의 lease도 읽지 않는다. `routingRevision`이 있는 짝에서 저장소를 찾지 못하면 지금처럼 처리한다.
  - 구성원의 `platform`은 host의 플랫폼으로 기록한다. 입력의 `platform`이 host와 다르면 `invalid_request`다.
  - `recordMode`가 상태와 다르면 다음과 같다. 상태에 그 `taskId`가 있는데 `pair-only`면 `pair_unavailable`과 `record_mode_unsupported`, `task-fix`의 `pair-only`인데 상태만 있고 그 task가 없으면 `records_required`, 읽을 수 없는 상태는 `records_required`다. 다른 종류의 `pair-only`는 연다(spec 4.8의 plan이 없는 작업).
  - Standalone 짝의 `attach`에 `dispatchId`가 있으면 `controlPair`가 제어 파일을 쓰기 전에 `invalid_request`로 거부한다.
  - Standalone에서 ID가 없는 구성원의 `attach`는 `tokenHash`를 바꾸지 않는다. `controlPair`는 새 token을 돌려주지 않는다. 읽은 뒤 적용하기 전에 ID가 생겼으면 전달 프로그램이 `resume_condition_unmet`으로 거부한다.
  - 전달 프로그램은 `dispatchId`가 null이면 lease를 읽지 않고 `agentId`, `seen`, `DEFAULT_POLICY.roleTimeoutMinutes`를 쓴다. `cancel`은 dispatch를 부르지 않는다.
  - `cooperative`에서 첫 `work_done`을 처리하기 전에 Implementer의 `agentId`가 없으면 `start_member`를 알리고 5분 기다린 뒤 `paused/native_absent`다. `pair-only`는 기다리지 않는다.

- [x] **5단계: GREEN 확인.** `runtime-exports.json`에 `hasRoutingMarker`를 더하고 BUILD, MANIFEST를 실행한다. 이어 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-service.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-store.test.mjs tests/node/pair-gates.test.mjs tests/node/role-routing-anchor.test.mjs tests/node/role-routing-publish.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/native-host-service.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-server-process.test.mjs tests/node/runtime-core.test.mjs tests/node/runtime-cli.test.mjs tests/node/runtime-ts-contract.test.mjs tests/node/manifest.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs tests/node/gemini-bridge.test.mjs tests/node/grok-bridge.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 네 모듈을 쓰는 테스트와 기존 routing 결과가 같은지 확인하는 테스트다.
**고정한 테스트와 생성물:** `runtime-exports.json`, `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred)
**보류 조건:** 위에 적은 하나 말고 Mixed routing의 `activation_unverified` 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): Standalone native 역할의 짝 추가`

---

## P3-T4: 질문 짝과 Standalone의 문서

**목표와 범위:** ④⑤와 Standalone의 절차를 적고 `planning-common.md`의 네 곳을 고친다. ⑥은 약속하지 않는다.

**Files:**
- 변경: `shared/skill/references/pair-collaboration-common.md`, `{claude,codex}/skill/references/pair-collaboration.md`, `shared/skill/references/planning-common.md:46,52,113,192`, `shared/skill/references/limits-common.md:15,33`, `shared/skill/references/coordination-common.md`(`Composite native names` 문단, `Drafting dispatch efficiency` 절), `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 변경 없음: `handoff-common.md`, `commit-common.md`(질문 짝은 배정·commit 절차를 바꾸지 않음), `verification-common.md`(⑥은 P3-T7), Gemini·Grok 연결 문서(대체 동작이 그대로)
- 테스트: `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/fixtures/rule-pins.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B4
- After: P3-T2, P3-T3
- Paths: `shared/skill/references/pair-collaboration-common.md`, `shared/skill/references/planning-common.md`, `shared/skill/references/limits-common.md`, `shared/skill/references/coordination-common.md`, `claude/skill/references/pair-collaboration.md`, `codex/skill/references/pair-collaboration.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/fixtures/rule-pins.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: 예시를 P3-T2와 P3-T3의 `pairInputProblems`, `messageProblems`로 검사한다.

**Interfaces:**
- Consumes: `pairInputProblems`, `messageProblems`
- Produces: anchor `#pair-questions`, `#pair-standalone`, 예시 표시 `<!-- pair-question-example -->`

**Spec과 AC:** 4.6 ④⑤, 4.8, 4.12, 5.3. AC11의 문서 부분

- [x] **1단계: 실패하는 테스트.** plan 1 테스트의 마지막 반복문 목록을 `['review-observation']`으로 줄인다. plan 2 테스트의 `kind` 목록을 `['draft-questions', 'final-test-fix', 'review-fix', 'task-fix']`로 바꾼다. 다음 테스트를 더한다.

```js
test('question and standalone pair documentation matches the runtime', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems} = await import('../../lib/runtime/pair-relay.mjs');
  const {member, pairRecord} = await import('./pair-fixtures.mjs');
  const read = name => readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const text = read('pair-collaboration-common.md'), planning = read('planning-common.md');
  for (const anchor of ['pair-questions', 'pair-standalone']) assert.ok(text.includes(`<a id="${anchor}"></a>`), anchor);
  const opens = [...text.matchAll(/<!-- pair-example: pair-open -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.equal(opens.filter(input => input.members.every(entry => entry.route === 'native' && !entry.dispatchId && !entry.agentId)).length, 1);
  for (const input of opens) assert.deepEqual(pairInputProblems('pair-open', input), [], input.kind);
  const messages = [...text.matchAll(/<!-- pair-question-example -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(messages.map(message => message.kind).sort(), ['answer', 'answer', 'question', 'submitted']);
  const members = [member('arc_planner', {part: 'asker', dispatchId: 'p-1'}), member('arc_scouter', {part: 'answerer', start: 'on-demand', dispatchId: null}), member('arc_architect', {part: 'answerer', start: 'resume', dispatchId: 'a-1'})];
  for (const {kind, seq, body} of messages) {
    const actor = kind !== 'answer' ? 'arc_planner' : body.answers[0].class === 'fact' ? 'arc_scouter' : 'arc_architect';
    const pair = pairRecord({kind: 'draft-questions', recordMode: 'pair-only', members, checks: [], questionScope: {directories: ['src/'], web: false, checkIds: []}, turn: {...pairRecord().turn, seq, actor, next: kind === 'answer' ? 'answer' : 'work'}});
    assert.deepEqual(messageProblems({pair, role: actor, seq, kind, body, questionIds: (body.answers ?? []).map(answer => answer.questionId)}), [], kind);
  }
  assert.match(planning, /A question to that Architect is not parallel drafting/);
  assert.ok(!text.includes('Handle planning questions'));
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/cooperative-cli-examples.test.mjs`. 예상: `pair-questions` anchor가 없어 실패한다.

- [x] **3단계: 짝 문서.** 영어로 쓴다. `Pairs without a plan` 다음에 두 절을 더한다.

| 절 | 내용 |
|---|---|
| `Question pairs` | 여는 때(설계 응답, spec 초안, plan 초안), 구성원 표, 예시, 요청 한도와 `scope`, `class` 처리 표(spec 4.6 ⑤), 문서가 바뀌어 멈췄을 때, Architect를 깨울 수 없을 때, `previousPairId`, native 묻는 역할에 제한이 없는 점 |
| `Standalone pairs` | 표시 파일이 없을 때만 해당한다는 점, ID 없이 열고 `attach`하는 순서와 첫 `attach` 뒤에도 token이 그대로라는 점, `cooperative`와 `pair-only`의 차이, native만 된다는 점, 짝 밖 역할의 자리는 Orchestrator 장부로 세는 점, runtime 수락 차단이 없는 경우 |

  반드시 그대로 넣을 문장:

  > Ask the Scouter only for broad lookups and work beyond your own budget. Ask the Architect only about the approved document: give its location, the question and the reason, never plan text.

  > An `ambiguous` answer becomes an author judgment marked "Architect confirmed". `needs_change` and `conflict` end the pair and go to Orchestrator. `unanswerable` returns to the asking role, which decides or escalates.

  > If the Architect cannot be woken, do not create another one. Cancel the pair, answer the recorded question through Orchestrator, and open a new pair without the Architect using `previousPairId`.

  `pair_wait`의 `your_turn` 필드 목록에 `diffPath`와 `scope`를 더하고, `scope`가 질문 짝에만 있고 수정 짝에서는 null이라는 점을 적는다.

  지원 범위 문장은 다음으로 바꾼다.

  > This release opens pairs for task, final-mode Tester and Reviewer corrections and for drafting questions, under mixed routing and, with native roles only, in standalone mode. Handle observation requests through Orchestrator as before.

- [x] **4단계: 기존 문서.** 문단이나 항목의 끝에 더한다. 기존 문장은 바꾸지 않는다.

| 위치 | 더할 문장 |
|---|---|
| `planning-common.md:46` | `Exception: in an assigned [question pair](pair-collaboration-common.md#pair-questions), the drafting role sends its questions and one submitted message to the pair, still without draft text.` |
| `:52`(3번 항목) | `The spec's Architect MAY also be woken in a question pair to answer the plan Planner's questions about the approved documents; it answers only and drafts nothing. This does not extend reuse to other work.` |
| `:113`(4번 항목) | `Before returning a document question as an open decision, the Planner of a Planned or Architectural plan asks the Architect in the assigned question pair: cited is followed and cited, ambiguous becomes an author judgment marked "Architect confirmed", and needs_change or conflict goes to Orchestrator. This step does not apply to Scoped.` |
| `:192`(R0) | `A question to that Architect is not parallel drafting: the spec stays approved and fixed while the Planner asks.` |
| `limits-common.md:15`, `:33` | `In a question pair, a native answerer uses one slot while it is awake and a bridge answerer only while it runs.` |
| `limits-common.md:33` | `Standalone pairs count their native members from the pair record because they have no lease.` |
| `coordination-common.md`의 `Composite native names` 문단 | `Standalone roles pair the same way without a dispatch; see [standalone pairs](pair-collaboration-common.md#pair-standalone).` |
| `coordination-common.md`의 `Drafting dispatch efficiency` 절 | `With a question pair, the drafting role sends a broad lookup to that pair's Scouter instead of returning it as an input hold.` |

- [x] **5단계: 연결 문서와 운영 문서.** Claude 연결 문서에는 `arc-*`와 `arc-routing-*` 역할을 켠 뒤 받은 agent ID로 `attach`하는 방법을, Codex 연결 문서에는 같은 일을 thread ID로 하는 방법을 적는다. 두 운영 문서에는 질문 짝의 사용 흐름, 한도를 바꾸는 방법, Standalone의 순서와 한계, `worktree_busy`와 `reference_changed`에서 할 일을 같은 내용으로 더한다.

- [x] **6단계: GREEN 확인.** `rule-pins.json`에는 `Reuse the same Architect only`, `Minor: decide it as`, `Assign the fresh plan Planner only`가 든 pin이 있다. 원문이 남으므로 바뀌지 않아야 한다. PINS와 MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/cooperative-cli-examples.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/domain-guides.test.mjs tests/node/anchor-flip.test.mjs tests/node/global-config.test.mjs tests/node/role-policy.test.mjs tests/node/agent-fragments.test.mjs tests/node/grok-install.test.mjs
```

**필수 검사:** task Tester, 6단계의 테스트, PINS, MANIFEST-CHECK, PYTHON
**관련 테스트와 이유:** 공용 문서의 언어, 배치, 링크, 규칙과 예시를 확인한다. `tests/test_harness_contract.py:470-490`은 진행 보고 문장을 고정한다.
**고정한 테스트와 생성물:** `rule-pins.json`, `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `rendering-baseline.json`(deferred)
**보류 조건:** 위 pin이나 `test_harness_contract.py`의 기대 문구를 바꿔야 통과함
**Commit:** `docs(skill): 질문 짝과 Standalone 짝 절차 추가`

---

## P3-T5: Scouter·Architect·Planner의 도구와 문구

**목표와 범위:** 세 역할에 메시지 도구와 짝 조각을 주고, spec 4.14의 조각·정책 문구와 `SKILL.md`를 고친다. Reviewer 문장은 P3-T7에 둔다.

**Files:**
- 변경: `lib/models/profiles.mjs`(`tools`, `olderTools`), `claude/skill/scripts/model_config.py`(`ROLE_TOOLS`), `lib/prompts/agent-fragments.json:82,106`과 대상 여섯, `tester.verification-steps`, `lib/prompts/render.mjs`(`EXPECTED`), `lib/policy/role-policy.json:266,288`, `{claude,codex}/agents/arc-{scouter,architect,planner}.md`, 네 플랫폼의 `skill/SKILL.md`(plan 2가 더한 짝 문장의 뒤와 참조 표의 `pair-collaboration` 행)
- 생성: 네 플랫폼의 `agents/*.md`와 `skill/references/{coordination,planning,handoff,handoff-prep,commit,verification}.md`의 정책 블록
- 변경 없음: `role.scouter-read-only`, `scope.non-escalation`, `git.specialists-deny`(권한과 금지가 그대로)
- 테스트: `tests/node/agent-fragments.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/fixtures/instruction-contracts.json`(`role-policy.json` 두 항목), `tests/node/fixtures/rule-pins.json`, `tests/node/models.test.mjs`, `tests/node/preset.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/fixtures/bridge-claude-target.mjs`, `tests/test_claude_payload.py:19-21`, `tests/test_arc_policy.py`, `MANIFEST.sha256`

**Parallel:**
- Batch: B5
- After: P3-T2, P3-T4
- Paths: `lib/models/profiles.mjs`, `claude/skill/scripts/model_config.py`, `lib/prompts/`, `lib/policy/role-policy.json`, `claude/agents/`, `codex/agents/`, `gemini/agents/`, `grok/agents/`, 네 플랫폼의 `skill/SKILL.md`와 정책 블록이 있는 여섯 참조 문서, `tests/node/agent-fragments.test.mjs`, `tests/node/role-policy.test.mjs`, `tests/node/fixtures/instruction-contracts.json`, `tests/node/fixtures/rule-pins.json`, `tests/node/models.test.mjs`, `tests/node/preset.test.mjs`, `tests/node/role-bridge-args.test.mjs`, `tests/node/role-bridge-run.test.mjs`, `tests/node/role-bridge-resume.test.mjs`, `tests/node/role-supervisor-descendants.test.mjs`, `tests/node/fixtures/bridge-claude-target.mjs`, `tests/test_claude_payload.py`, `tests/test_arc_policy.py`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: 문구가 P3-T4의 `#pair-questions`를 가리키고, `rule-pins`와 `composite-instructions`가 두 작업의 글을 함께 읽는다.

**Interfaces:**
- Consumes: 조각 `common.pair-collaboration`, 도구 `mcp__arc-pair__pair_send`, `mcp__arc-pair__pair_wait`
- Produces: Claude·Codex 역할 12개로 넓힌 조각 대상

**Spec과 AC:** 4.11, 4.14, 5.3, J46. AC11

- [x] **1단계: 실패하는 테스트.** `the pair fragment reaches only the roles that can join a pair`의 기대 목록을 다음으로 바꾸고 테스트를 하나 더한다. `tests/test_claude_payload.py`의 `EXPECTED`에서 세 역할의 도구 목록 끝에 두 도구를 더한다. `models`, `preset`, `role-bridge-args`, `role-bridge-run`의 도구 목록 기대값도 여섯 역할로 넓힌다. 두 도구가 없는 이전 설치본의 세 역할은 모델 변경과 upgrade가 되고, 그 밖의 도구 목록은 지금처럼 거부되는지 plan 2의 Reviewer 테스트와 같은 방식으로 확인한다.

```js
  const roles = ['architect', 'implementer', 'planner', 'reviewer', 'scouter', 'tester'];
  assert.deepEqual(targets, ['claude', 'codex'].flatMap(platform => roles.map(role => `${platform}/agents/arc-${role}.md`)));
```

```js
test('drafting roles and the Scouter know their question pair', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const policy = await readFile(new URL('lib/policy/role-policy.json', root), 'utf8');
  const text = id => registry.fragments.find(fragment => fragment.id === id).text;
  assert.match(text('drafting.exploration-budget'), /send that request to the Scouter as a pair `question` instead/);
  assert.match(text('scouter.research-brief'), /In an assigned question pair, answer the asking role/);
  assert.equal(policy.split('Exception: in an assigned question pair, send your questions').length - 1, 2);
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/agent-fragments.test.mjs`와 PYTHON을 실행한다. 예상: 조각 대상, 새 문구, Claude 도구 목록 테스트가 실패한다.

- [x] **3단계: 문구.** 적힌 문장 바로 뒤에 더한다.

| 위치 | 앞 문장 | 더할 문장 |
|---|---|---|
| `drafting.exploration-budget` | `…instead of exploring yourself.` | ``When the brief assigns a pair with a Scouter, send that request to the Scouter as a pair `question` instead; it does not extend your own budget.`` |
| `scouter.research-brief` | `…who routes decisions and handoffs.` | ``In an assigned question pair, answer the asking role with pair `answer` messages: facts with sources only, within the turn's `scope`. Your final report still goes to Orchestrator.`` |
| `role.architect-draft-only`, `role.planner-draft-only` | `…without draft prose or excerpts.` | ``Exception: in an assigned question pair, send your questions, answers and one `submitted` message to the pair, still without draft prose or excerpts.`` |
| `tester.verification-steps` | `…report a missing value as a missing required input.` | ``In an assigned pair, a turn's `finalScope: staged` is not a brief value: it asks you to run that turn's `checkIds` on the staged files, whose content already passed.`` |
| `planner.workflow-contract`와 `architect.workflow-contract` 조각 | `Route shared questions … through Orchestrator.` | `Questions for a member of an assigned question pair go to that pair.` |
| 네 `SKILL.md` | plan 2의 `Open a pair the same way for a final follow-up task…` | `Open a question pair with a Scouter when you assign an Architect response, a spec draft or a plan draft; for a Planned or Architectural plan, add the Architect who wrote the approved design or spec.` |

  참조 표의 `pair-collaboration` 행에서 조건 앞부분을 `Before preparing the Implementer or Tester of a plan task or assigning an Architect or Planner draft`로 바꾼다. Claude의 세 profile과 두 해석기(`profiles.mjs`의 `tools`, `model_config.py`의 `ROLE_TOOLS`)에 두 도구를 더하고, `olderTools`에 세 역할의 이전 목록을 넣는다. 두 플랫폼의 세 역할에 `common.pair-collaboration`을 plan 1의 Implementer와 같은 위치에 넣는다.

  가짜 Claude CLI가 profile의 `tools`를 `init`에 그대로 넣는 세 테스트 파일(`role-bridge-resume`, `role-supervisor-descendants`, `fixtures/bridge-claude-target`)은 `bridgeTools`를 거치게 한다. bridge는 실제로 짝 도구 없이 실행되기 때문이다. 기대값은 바꾸지 않는다.

- [x] **4단계: 목록과 생성.** `render.mjs`의 `EXPECTED`에서 여섯 대상에 같은 위치로 조각을 넣는다. POLICY, BUILD를 실행한다. `instruction-contracts.json`에서 두 `role-policy.json`의 SHA-256을 고친다. PINS가 바뀌었다고 보고한 항목은 `node tests/node/fixtures/rule-pins.mjs set <id> <text>`로 갱신하고 MANIFEST를 실행한다.

- [x] **5단계: GREEN 확인.** POLICY-CHECK, PINS, PYTHON과 다음을 실행한다. 예상: 모두 통과한다.

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/agent-fragments.test.mjs tests/node/role-policy.test.mjs tests/node/rule-pins.test.mjs tests/node/instruction-layout.test.mjs tests/node/instruction-language.test.mjs tests/node/composite-instructions.test.mjs tests/node/global-config.test.mjs tests/node/gemini-composite.test.mjs tests/node/codex-markdown.test.mjs tests/node/skill-sources.test.mjs tests/node/superpowers.test.mjs tests/node/ui-skills-package.test.mjs tests/node/visual-companion.test.mjs tests/node/role-bridge-args.test.mjs tests/node/role-observe.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-supervisor-descendants.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/models.test.mjs tests/node/preset.test.mjs tests/node/preset-cli.test.mjs tests/node/profile-render.test.mjs tests/node/run-mode-contract.test.mjs tests/node/gemini-platform.test.mjs tests/node/role-routing-install.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/install-mode-models-upgrade.test.mjs tests/node/upgrade-harness.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, POLICY-CHECK, PINS, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 조각, 정책, 규칙, 배치를 고정한 테스트와 bridge가 두 도구를 빼는지 확인하는 테스트다.
**고정한 테스트와 생성물:** `instruction-contracts.json`, `rule-pins.json`, `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `rendering-baseline.json`(deferred)
**보류 조건:** `scope.non-escalation`, `git.specialists-deny`, `role.scouter-read-only`의 pin이 바뀜
**Commit:** `feat(policy): 조사와 초안 역할의 짝 협업 규칙 추가`

---

## P3-T6: ⑥ 관찰 요청

**목표와 범위:** Reviewer가 끝난 최종 Tester에게 승인된 검사의 관찰을 요청한다. 관찰은 이전 판정과 최종 검증을 바꾸지 않는다.

**Files:**
- 변경: `src/runtime/pair-relay.mts`(`isQuestionKind`, `messageProblems`, `observe`), `src/runtime/pair-service.mts`(`openPair`, `pairInputProblems`), `src/runtime/role-routing.mts`(`finalTesterResumeHolds`), `src/runtime/verification.mts`(`readContentFingerprint`), `src/runtime/pair-store.mts`(`pairSlotHolds`, `validatePairRecord`), `src/mcp/tools.mts`(`arc_pair_open` 안내)
- 테스트: `tests/node/pair-gates.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-service.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/runtime-verification.test.mjs`, `tests/node/mcp-tools.test.mjs`, `MANIFEST.sha256`

**Parallel:**
- Batch: B6
- After: P3-T3, P3-T5
- Paths: `src/runtime/pair-relay.mts`, `src/runtime/pair-service.mts`, `src/runtime/role-routing.mts`, `src/runtime/verification.mts`, `src/runtime/pair-store.mts`, `src/mcp/tools.mts`, `tests/node/pair-gates.test.mjs`, `tests/node/pair-relay.test.mjs`, `tests/node/pair-service.test.mjs`, `tests/node/pair-store.test.mjs`, `tests/node/pair-fixtures.mjs`, `tests/node/runtime-verification.test.mjs`, `tests/node/mcp-tools.test.mjs`
- Shared: `MANIFEST.sha256` (in-task), `baselineHash` (deferred), `tests/node/fixtures/installed-layout-golden.json` (deferred)
- Serial reason: P3-T3과 같은 세 runtime 파일을 바꾸고, BUILD가 P3-T5의 profile 테스트가 읽는 `lib/runtime/`을 다시 쓴다.

**Interfaces:**
- Consumes: P3-T1의 질문 차례, plan 2의 `leasesAtPairOpen`, `gateSnapshot`, `content(paths)`
- Produces:
  - `finalTesterResumeHolds({leases, workflowId, lease, pairs, pairId})`의 ⑥ 예외
  - `readContentFingerprint({root, paths: ['.']})`는 저장소 전체를 읽는다.

**Spec과 AC:** 4.6 ⑥, 4.9, J41. AC3의 ⑥, AC4(검사 중 변경), AC6

- [x] **1단계: 실패하는 gate 테스트.** `tests/node/pair-gates.test.mjs`에 더한다. 도우미는 plan 2의 것이다.

```js
const watchPair=(over={})=>pairRecord({kind:'review-observation',taskId:'final',recordMode:'pair-only',createdAt:minute(10),questionScope:{directories:[],web:false,checkIds:['K1']},
 members:[member('arc_reviewer',{part:'asker',dispatchId:'review'}),member('arc_tester',{part:'answerer',start:'resume',dispatchId:'final',gateSnapshot:{state:'completed',updatedAt:minute(3)}})],...over});
const reviewing=[...first,gateLease('review','arc_reviewer',4,5)];

test('only the relay of an observation pair resumes the final Tester during review',()=>{
 const holds=(leases,extra={})=>finalTesterResumeHolds({leases,workflowId:'wf-1',lease:first[1],...extra}).map(entry=>entry.code);
 const own=(...pairs)=>({pairs:[watchPair(),...pairs],pairId:PAIR_ID});
 assert.deepEqual(holds(reviewing),['final_review_loop_active']);
 assert.deepEqual(holds(reviewing,{pairs:[watchPair()]}),['final_review_loop_active']);
 assert.deepEqual(holds(reviewing,{pairs:[watchPair({state:'passed',endReason:'submitted',turn:null})],pairId:PAIR_ID}),['final_review_loop_active']);
 assert.deepEqual(holds(reviewing,own()),[]);
 // The accepted Tester may be older than the last fix when a final-test pair reused it.
 assert.deepEqual(holds([...reviewing,gateLease('fix','arc_implementer',6,9)],own()),[]);
 assert.deepEqual(holds([...reviewing,gateLease('late','arc_implementer',11,12)],own()),['final_scope_mismatch']);
 const recordedLate=gateLease('fix','arc_implementer',6,12,{route:'native',nativeAgentId:'a1',supervisor:null});
 assert.deepEqual(holds([...reviewing,recordedLate],own(withJudge({pairId:'pair-bbbbbbbbbbbb',state:'passed',endReason:'verified',turn:null}))),[]);
});

test('an observation changes neither the final verification nor the review loop',()=>{
 const before=finalTesterCheckOf({leases:reviewing,workflowId:'wf-1',pairs:[]});
 for(const state of ['completed','failed'])for(const over of [{},{state:'passed',endReason:'submitted',turn:null}]){
  const leases=reviewing.map(lease=>lease.dispatchId==='final'?{...lease,state,updatedAt:minute(20)}:lease);
  const after=finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[watchPair(over)]});
  assert.deepEqual([after.codes,after.check.satisfiedBy,after.check.correctionLoop,after.check.finalTesters.length],[before.codes,before.check.satisfiedBy,before.check.correctionLoop,before.check.finalTesters.length]);
 }
});
```

- [x] **2단계: 실패하는 차례·여는 조건·지문 테스트.** `tests/node/pair-relay.test.mjs`의 도우미 import에 `CHECK`를 추가하고 더한다.

```js
const watch=(over={})=>draft({kind:'review-observation',taskId:'final',checks:[CHECK('K1')],references:[],questionScope:{directories:[],web:false,checkIds:['K1']},
 members:[bridgeAsker(R),member(T,{part:'answerer',start:'resume',dispatchId:'test-1',gateSnapshot:{state:'completed',updatedAt:AT}})],...over});
const observed=seq=>tell(seq,'observation',{refs:['/log/k1.tap'],command:'node --test k1',exitCode:1,limits:'macOS only'});
async function watchRelay(t,replies,disk={content:SHA('c')}){
 const f=await questionRelay(t,watch(),replies,{content:async paths=>{assert.deepEqual(paths,['.']);return disk.content;}});
 f.leases.set('test-1',{...f.leases.get('impl-1'),dispatchId:'test-1'});
 return {...f,disk};
}

test('an observation is kept with its command and content and ends with the review',async t=>{
 const f=await watchRelay(t,[ask(1,T,{refs:['K1']}),observed(2),{...sent,seq:3}]),pair=await f.run(1),[entry]=pair.requests;
 assert.deepEqual([pair.state,pair.endReason,pair.rounds],['passed','submitted',[]]);
 assert.deepEqual([entry.command,entry.exitCode,entry.evidencePath,entry.contentFingerprint,entry.limits],['node --test k1',1,'/log/k1.tap',SHA('c'),'macOS only']);
});

test('files changed during an observation void it',async t=>{
 const f=await watchRelay(t,[ask(1,T,{refs:['K1']}),observed(2)]),{resumeDispatch}=f.ports;
 f.ports.resumeDispatch=async(id,brief)=>{const out=await resumeDispatch(id,brief);if(id==='test-1')f.disk.content=SHA('f');return out;};
 const pair=await f.run(1);assert.deepEqual([pair.state,pair.pauseReason],['paused','content_changed']);
});

test('observations stay on one approved check',()=>{
 const fields=(actor,next,message)=>messageProblems({pair:watch({requests:next==='answer'?used(T,1):[],turn:{...pairRecord().turn,seq:message.seq,actor,next}}),role:actor,...message}).map(item=>item.field);
 assert.deepEqual(fields(R,'work',ask(1,T,{refs:['K1']})),[]);
 for(const refs of [[],['K2'],['K1','K1']])assert.deepEqual(fields(R,'work',ask(1,T,{refs})),['questions']);
 const two=ask(1,T,{refs:['K1']});two.body.questions.push({...two.body.questions[0],id:'Q9'});assert.deepEqual(fields(R,'work',two),['questions']);
 assert.deepEqual(fields(T,'answer',observed(2)),[]);
 for(const over of [{command:null},{exitCode:null},{refs:[]}])assert.deepEqual(fields(T,'answer',tell(2,'observation',{refs:['/log'],command:'c',exitCode:0,...over})),['answers']);
 assert.deepEqual(fields(T,'answer',tell(2,'fact')),['answers']);
});
```

`openFixture`에 `scenario: 'review-observation'`을 더한다. plan 2의 `review-fix` 상태에서 실패한 review와 후속 작업을 빼고, 완료된 최종 Tester와 예약된 Reviewer를 둔다. `input`은 Reviewer `asker/now`, Tester `answerer/resume`, `checks: [K1]`, `references: []`, `questionScope.checkIds: ['K1']`이다. `tests/node/pair-service.test.mjs`에서는 `unsupported combinations never open`의 `kind_unsupported` 경우를 지우고 다음을 더한다.

```js
test('an observation pair opens only with the accepted final Tester and approved checks',async t=>{
 const open=async(change=input=>input)=>{
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'codex',scenario:'review-observation'}),result=await openPair({context,input:change(input,f)},deps);
  return {result,pair:result.pairId?await readPairRecord(f.userHome,result.pairId):null};
 };
 const {result,pair}=await open();assert.equal(result.decision,'allow',JSON.stringify(result.reasons));
 assert.deepEqual([pair.recordMode,pair.turn.actor,pair.turn.deadlineAt,pair.members[1].gateSnapshot.state],['pair-only','arc_reviewer',null,'completed']);
 for(const change of [input=>({...input,questionScope:{...input.questionScope,checkIds:['K9']}}),input=>({...input,questionScope:{...input.questionScope,checkIds:[]}}),input=>({...input,questionScope:{...input.questionScope,web:true}}),input=>({...input,limits:{maxRequests:4}})])
  assert.equal(code((await open(change)).result),'invalid_request');
 const reviewer=input=>({...input,members:[input.members[0],{...input.members[1],dispatchId:input.members[0].dispatchId}]});
 assert.equal(code((await open(reviewer)).result),'member_not_ready');
});
```

`tests/node/runtime-verification.test.mjs`에 더한다.

```js
test('path content of the whole worktree sees every file',async t=>{
 const f=await documentSnapshotFixture(t,{'src/a.mjs':'a','other.mjs':'o','plan.md':'plan','spec.md':'spec'});
 const read=()=>api.readContentFingerprint({root:f.root,paths:['.']});
 for(const name of ['src/a.mjs','other.mjs']){const before=await read();await f.edit(name);assert.notEqual(await read(),before,name);}
});
```

- [x] **3단계: RED 확인.** BUILD 뒤 NODE-TEST `tests/node/pair-gates.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/runtime-verification.test.mjs`. 예상: ⑥의 새 테스트가 `final_review_loop_active`와 `kind_unsupported`로 실패한다. 지문 테스트는 `'.'`을 거부하는 `Invalid content paths`로 실패한다.

- [x] **4단계: 구현.** `finalTesterResumeHolds`의 `ownPair`, `ownPart` 다음, `correctionLoopOf`를 부르기 전에 다음을 확인한다. `ownPair`는 이미 같은 workflow의 살아 있는 짝만 고른다.

```ts
if(ownPair?.kind==='review-observation'&&ownPart==='answerer'){
 // The gate accepted this Tester when the pair opened, so only an Implementer that finished afterwards makes it stale.
 const reused=new Set(workflowPairs.filter(pair=>pair.kind==='final-test-fix'&&pair.state==='passed').map(pair=>partOf(pair,'fixer')?.dispatchId));
 const late=implementers.some(item=>hasStarted(item)&&TERMINAL_STATES.includes(item.state)&&!reused.has(item.dispatchId)&&Date.parse(item.updatedAt)>Date.parse(ownPair.createdAt));
 return late?[{code:'final_scope_mismatch',detail:'An Implementer finished after this observation pair opened.'}]:[];
}
```

  - `isQuestionKind`에 `review-observation`을 더한다. Tester의 `class`는 `observation`과 `unanswerable`이다.
  - ⑥의 질문은 메시지마다 하나이고 `refs`는 `questionScope.checkIds`의 ID 하나다. `observation`에는 `command`, 정수 `exitCode`, 첫 `refs`의 근거 경로가 있다.
  - `observe` 단계는 Tester에게 넘기기 전과 답을 받은 뒤 `content(['.'])`를 비교한다. 같으면 `requests[]`의 `command`, `exitCode`, `evidencePath`, `contentFingerprint`, `limits`를 채운다. 다르면 `content_changed`이고, 재개하면 새 기준 지문으로 같은 Tester에게 다시 묻는다. 요청 횟수는 늘리지 않는다.
  - `questionTurnScope`의 `checks`가 승인된 명령을 Tester에게 전달한다. 전체 회귀 명령이 든 `checks[]`는 문서 규칙으로 금지한다. runtime은 명령의 뜻을 판정하지 않는다.
  - 여는 조건: 구성은 `arc_reviewer/asker/now`, `arc_tester/answerer/resume`이다. `checkIds`는 하나 이상이고 모두 `checks[]`에 있다. `directories`는 비고 `web`은 `false`다. `limits`는 받지 않는다.
  - Mixed routing에서는 Tester lease가 끝난 `mode: 'final'`이고, `finalTesterCheckOf`의 `satisfiedBy`나 `correctionLoop.finalTesterDispatchId`와 같아야 한다. 아니면 `member_not_ready`다. `gateSnapshot`은 plan 2의 복사 규칙을 쓴다.
  - ⑥은 cooperative 상태를 쓰지 않는다.
  - `pairSlotHolds`는 ⑥을 질문 짝과 같은 방법으로 센다. 지금의 제외를 없앤다. `validatePairRecord`는 ⑥의 `questionScope`도 형식을 검사한다. 두 가지 모두 `pair-store.test.mjs`에서 확인한다.
  - `readContentFingerprint`는 `'.'`을 저장소 전체로 처리한다. 다른 경로의 결과는 그대로다.
  - 임시 거부 값을 지운다. 여섯 짝에 없는 `kind`는 `invalid_request`와 필드 `kind`로 거부한다. `pair-relay.test.mjs`의 `an unsupported pair kind never proceeds to a turn`은 `pair-only`로 저장된 `final-test-fix`로, `mcp-tools.test.mjs`의 거부 예시는 `hostPlatform: 'gemini'`처럼 계속 `pair_unavailable`인 입력으로 바꾼다.
  - 질문 짝처럼 ⑥에서도 `pair-only` 수정 짝의 분기를 실행하지 않는다.

- [x] **5단계: GREEN 확인.** BUILD, MANIFEST 뒤 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/pair-gates.test.mjs tests/node/pair-relay.test.mjs tests/node/pair-service.test.mjs tests/node/pair-store.test.mjs tests/node/cooperative-cli-examples.test.mjs tests/node/runtime-verification.test.mjs tests/node/runtime-cooperative.test.mjs tests/node/runtime-acceptance.test.mjs tests/node/runtime-evaluate.test.mjs tests/node/role-routing-anchor.test.mjs tests/node/role-bridge-resume.test.mjs tests/node/role-bridge-observe-wait.test.mjs tests/node/role-bridge-support.test.mjs tests/node/role-dispatch-cleanup.test.mjs tests/node/role-dispatch-policy.test.mjs tests/node/role-dispatch-store.test.mjs tests/node/dispatch-lease-v2.test.mjs tests/node/native-host-service.test.mjs tests/node/host-gemini-grok.test.mjs tests/node/mcp-tools.test.mjs tests/node/mcp-build.test.mjs tests/node/mcp-pair-server.test.mjs tests/node/mcp-server-process.test.mjs tests/node/ui-skills.test.mjs tests/node/ui-evidence.test.mjs tests/node/runtime-ts-contract.test.mjs
ARC_MCP_SYSTEM=off node --test --test-concurrency=1 tests/node/role-bridge-run.test.mjs tests/node/role-routing-dispatch.test.mjs
```

**필수 검사:** task Tester, 5단계의 테스트, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 네 모듈을 쓰는 테스트와 짝이 없는 최종 gate를 고정한 테스트다.
**고정한 테스트와 생성물:** `MANIFEST.sha256`(in-task), `baselineHash`, `installed-layout-golden.json`(deferred). 새 export는 없다.
**보류 조건:** 짝이 없는 gate나 기존 지문의 기대 값을 바꿔야 통과함
**Commit:** `feat(runtime): review 중 관찰 요청 짝 추가`

---

## P3-T7: ⑥의 문서와 Reviewer 문구

**목표와 범위:** ⑥의 절차와 Reviewer의 실행 확인 문장을 고치고, 지원 범위와 운영 문서를 최종 상태로 만든다.

**Files:**
- 변경: `shared/skill/references/pair-collaboration-common.md`, `shared/skill/references/verification-common.md:70,98`, 네 플랫폼의 `agents/arc-reviewer.md`(`Request runtime checks from Orchestrator.` 문장), 네 플랫폼의 `skill/SKILL.md`(P3-T5가 더한 문장의 뒤와 참조 표), `docs/harness-operation.md`, `docs/harness-operation-ko.md`
- 변경 없음: `role.reviewer-independent`(독립성과 금지가 그대로), `lib/prompts/agent-fragments.json`(실행 확인 문장은 profile 본문에 있음)
- 테스트: `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/agent-fragments.test.mjs`, `tests/test_arc_policy.py:120-121`(`SKILL.md` 문장과 참조 표를 그대로 고정함), `tests/node/fixtures/rule-pins.json`, `MANIFEST.sha256`

**Parallel:**
- Batch: B7
- After: P3-T5, P3-T6
- Paths: `shared/skill/references/pair-collaboration-common.md`, `shared/skill/references/verification-common.md`, `claude/agents/arc-reviewer.md`, `codex/agents/arc-reviewer.md`, `gemini/agents/arc-reviewer.md`, `grok/agents/arc-reviewer.md`, `claude/skill/SKILL.md`, `codex/skill/SKILL.md`, `gemini/skill/SKILL.md`, `grok/skill/SKILL.md`, `docs/harness-operation.md`, `docs/harness-operation-ko.md`, `tests/node/cooperative-cli-examples.test.mjs`, `tests/node/agent-fragments.test.mjs`, `tests/test_arc_policy.py`, `tests/node/fixtures/rule-pins.json`
- Shared: `MANIFEST.sha256` (in-task), `tests/node/fixtures/installed-layout-golden.json` (deferred), `tests/node/fixtures/rendering-baseline.json` (deferred)
- Serial reason: 예시를 P3-T6의 검사로 확인하고 P3-T5가 바꾼 `SKILL.md`에 이어 쓴다.

**Interfaces:**
- Consumes: P3-T6의 여는 조건
- Produces: anchor `#pair-observation`

**Spec과 AC:** 4.6 ⑥, 4.14, 5.3. AC11

- [x] **1단계: 실패하는 테스트.** `cooperative-cli-examples.test.mjs`에서 plan 1의 `kind` 금지 반복문을 지우고 plan 2의 `kind` 목록에 `'review-observation'`을 정렬 위치로 더한다. 다음을 더한다.

```js
test('observation pair documentation keeps earlier verdicts', () => {
  const read = name => readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const text = read('pair-collaboration-common.md');
  assert.ok(text.includes('<a id="pair-observation"></a>'));
  assert.match(text, /An observation changes no earlier verdict/);
  assert.match(text, /This release opens all six pair kinds/);
  assert.match(read('verification-common.md'), /pair-collaboration-common\.md#pair-observation/);
});
```

`agent-fragments.test.mjs`에 더한다.

```js
test('every Reviewer uses an assigned observation pair before Orchestrator', async () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
    const text = await readFile(new URL(`${platform}/agents/arc-reviewer.md`, root), 'utf8');
    assert.ok(text.includes('Request runtime checks through the observation pair when the brief assigns one; otherwise request them from Orchestrator.'), platform);
  }
});
```

- [x] **2단계: RED 확인.** NODE-TEST `tests/node/cooperative-cli-examples.test.mjs tests/node/agent-fragments.test.mjs`. 예상: anchor와 Reviewer 문장이 없어 실패한다.

- [x] **3단계: 문서와 문구.** 짝 문서에 `Observation pairs` 절을 둔다. 내용은 여는 때, 구성, 예시, 메시지마다 질문 하나, 승인된 검사와 그 재현만 한다는 규칙, 전체 회귀 금지, `content_changed`의 처리다.

  반드시 그대로 넣을 문장:

  > An observation changes no earlier verdict, is not a new final verification and replaces no Reviewer confirmation.

  > This release opens all six pair kinds for Claude and Codex roles on Claude CLI and Codex CLI hosts. Under mixed routing, any native and bridge combination works; in standalone mode, every member is native.

| 위치 | 변경 |
|---|---|
| `verification-common.md:70`의 `Reviewer does not run commands…` 뒤 | `With an assigned [observation pair](pair-collaboration-common.md#pair-observation), it requests approved checks there; otherwise it asks Orchestrator.` |
| `verification-common.md:98` 끝 | `In an observation pair, the relay may resume the completed final Tester for an approved check without this hold; it is not a new final verification.` |
| 네 Reviewer의 `Request runtime checks from Orchestrator.` | `Request runtime checks through the observation pair when the brief assigns one; otherwise request them from Orchestrator.` |
| 네 `SKILL.md` | `When you assign the final Reviewer of plan work, open an observation pair with the completed final Tester.` 참조 표의 조건에 `or the final Reviewer of plan work`를 더한다. |

  짝 문서의 `Standalone pairs`에서 빈 자리를 `wake_member` 뒤의 `attach` 앞에도 확인하게 한다. `Question pairs`에는 native `on-demand` 역할의 `prepare-dispatch`에 짝의 `taskId`를 쓴다고 적는다.

  관찰 짝의 절에는 다음도 적는다. bridge Tester가 실행되는 동안 그 Tester의 경로 밖 파일이 바뀌면 짝은 `content_changed`가 아니라 `escalated/execution_failed`로 끝날 수 있다. 이때는 재개하지 않고 파일이 바뀐 까닭을 먼저 확인한다. 실행이 `failed`로 끝난 Tester는 새 관찰 짝이나 확인자로 다시 쓸 수 없다(`member_not_ready`). 저장소에 심볼릭 링크, submodule, 중첩 저장소가 있으면 `record_held`(`fingerprint_unavailable`)로 멈추고 재개해도 같으므로, 짝을 취소하고 Orchestrator를 거쳐 요청한다. 두 가지는 운영 문서의 한계에도 적는다.

  네 `SKILL.md`의 질문 짝 문장은 짝 문서처럼 질문이 필요할 수 있을 때만 열도록 조건을 넣는다. 짝 문서의 `Question pairs`에는, 역할 문구가 Scouter lookup request를 돌려주라고 해도 질문 짝에 Scouter가 있으면 짝의 `question`으로 보낸다고 적는다.

  두 운영 문서에서 `arc watch`의 "combined numbers"와 "모두 합친 값"을 두 검사 사이의 순변화라는 뜻으로 고친다. 넣었다가 다시 지운 줄은 세지 않는다.

  두 운영 문서에는 ⑥의 사용 흐름, 여섯 짝과 지원 환경의 표, 권한 변화, 한계, `paused` 이유별 행동, 되돌리기를 한곳에서 찾을 수 있게 정리한다. Linux는 실제로 확인하지 않았다고 적는다.

- [x] **4단계: GREEN 확인.** BUILD를 실행하고, PINS가 보고한 항목은 `set`으로 갱신한 뒤 MANIFEST를 실행한다. 이어 POLICY-CHECK, PINS, PYTHON과 다음을 실행한다. 예상: 모두 통과한다.

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/cooperative-cli-examples.test.mjs tests/node/agent-fragments.test.mjs tests/node/instruction-language.test.mjs tests/node/instruction-layout.test.mjs tests/node/composite-instructions.test.mjs tests/node/rule-pins.test.mjs tests/node/role-policy.test.mjs tests/node/parallel-plan-contract.test.mjs tests/node/test-scope-contract.test.mjs tests/node/domain-guides.test.mjs tests/node/anchor-flip.test.mjs tests/node/global-config.test.mjs tests/node/gemini-composite.test.mjs tests/node/codex-markdown.test.mjs tests/node/skill-sources.test.mjs tests/node/superpowers.test.mjs tests/node/ui-skills-package.test.mjs tests/node/visual-companion.test.mjs tests/node/grok-install.test.mjs tests/node/host-gemini-grok.test.mjs
```

**필수 검사:** task Tester, 4단계의 테스트, POLICY-CHECK, PINS, BUILD-CHECK, MANIFEST-CHECK
**관련 테스트와 이유:** 문서, profile, 규칙 문구를 자료로 읽는 테스트다.
**고정한 테스트와 생성물:** `rule-pins.json`, `MANIFEST.sha256`(in-task), `installed-layout-golden.json`, `rendering-baseline.json`(deferred). `final_review_loop_active`로 끝나는 `:98`의 pin은 원문이 남아 바뀌지 않는다.
**보류 조건:** `role.reviewer-independent`나 최종 검증 순서의 pin이 바뀜
**Commit:** `docs(skill): 관찰 요청 짝과 전체 지원 범위 정리`

---

## P3-T8: 미뤄 둔 생성물 통합

**목표와 범위:** `Deferred Artifacts`의 세 산출물을 다시 만들고 미룬 검사를 실행한다. 제품 코드는 바꾸지 않는다.

**Files:**
- 변경: `tests/node/runtime-versions.test.mjs`(`baselineHash`), `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`, `MANIFEST.sha256`
- 변경 없음: `tests/installer-parity.json`(가리키는 테스트의 이름과 위치가 그대로)

**Parallel:**
- Batch: B8
- After: P3-T1, P3-T2, P3-T3, P3-T4, P3-T5, P3-T6, P3-T7
- Paths: `tests/node/runtime-versions.test.mjs`, `tests/node/fixtures/installed-layout-golden.json`, `tests/node/fixtures/rendering-baseline.json`
- Shared: `MANIFEST.sha256` (in-task)
- Serial reason: 세 산출물의 값이 앞 작업의 최종 파일로 정해진다.

**Interfaces:**
- Consumes: 앞 작업의 수락된 파일
- Produces: P3-T9가 설치할 일치된 build

**Spec과 AC:** 5.4, 5.5. AC11

- [ ] **1단계: RED 확인.** BUILD 뒤 `Deferred Artifacts`의 Check 명령을 실행한다. 예상: 세 산출물이 모두 다르다고 나온다. 다른 이유의 실패가 있으면 멈춘다.

- [ ] **2단계: 다시 생성.** 순서를 지킨다. `baselineHash`는 첫 명령의 출력으로 바꾼다.

```bash
node --input-type=module -e "const {cooperativeVersions}=await import('./lib/runtime/bootstrap.mjs');console.log((await cooperativeVersions()).runtimeHash)"
node tests/node/fixtures/rendering-baseline.mjs --write
node tests/node/fixtures/installed-layout.mjs --write
node scripts/update-manifest.mjs
```

- [ ] **3단계: diff 확인.** 바뀐 항목이 P3-T1–P3-T7의 파일과 이어지는지 읽는다. 이어지지 않는 문서나 설정이 있으면 멈춘다.

- [ ] **4단계: GREEN 확인.** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 fixture의 `--diff`, `node scripts/check-installer-parity.mjs`, PYTHON과 다음을 실행한다. 예상: `fail 0`

```bash
ARC_MCP_SYSTEM=off node --test --test-concurrency=4 tests/node/runtime-versions.test.mjs tests/node/installed-layout-golden.test.mjs tests/node/plan.test.mjs tests/node/test-baselines.test.mjs tests/node/manifest.test.mjs tests/node/runtime-assets.test.mjs tests/node/runtime-installed-entry.test.mjs tests/node/package.test.mjs tests/node/grok-install.test.mjs
```

**필수 검사:** task Tester, 4단계의 모든 검사
**관련 테스트와 이유:** 산출물을 고정한 테스트와 앞 작업에서 미룬 검사다.
**고정한 테스트와 생성물:** 이 작업의 Paths 전체와 `MANIFEST.sha256`
**보류 조건:** parity 불일치, 산출물 이외의 파일을 바꿔야 통과함
**Commit:** `test: 질문 짝과 Standalone의 runtime과 설치 기준값 갱신`

---

## P3-T9: 실제 실행과 사용량 비교

**목표와 범위:** 이 build를 설치해 AC1, AC2, 나머지 짝의 실제 동작을 확인하고, 짝 방식과 기존 방식의 토큰 사용량을 비교한다(U11). 제품 파일은 바꾸지 않고 commit도 없다. 결과는 handoff 기록에 적고 `accepted no-change`로 수락한다.

**Files:**
- 만듦(저장소 밖): session 임시 폴더의 `arc-live/`(백업, 예제 저장소, `usage.mjs`, 결과 표)
- 잠시 변경: 설치된 ARC(`~/.arc`, `~/.claude`, `~/.codex`의 ARC 파일), `~/.claude.json`과 `~/.codex/config.toml`의 ARC 항목, 역할별 플랫폼 설정
- 저장소 변경: 없음

**Parallel:**
- Batch: B9
- After: P3-T8
- Paths: none
- Shared: 이 컴퓨터의 ARC 설치와 설정 (in-task)
- Serial reason: 설치할 build가 P3-T8의 commit으로 정해지고, 한 컴퓨터에 활성 설정은 하나다.

**Interfaces:**
- Consumes: P3-T8의 commit, plan 1과 plan 2가 넘긴 확인 항목
- Produces: AC1·AC2의 판정 근거, 사용량 비교표

**Spec과 AC:** AC1, AC2, U11, O5, 4.12. AC8의 실제 설치 결과

### 실행 목록

A–D의 다른 역할은 Planner·Architect·Reviewer `claude`, Scouter `codex`로 고정한다. 모델과 effort는 처음 기록한 값을 모든 실행에 쓴다.

| 설정 | Implementer, Tester | `claude-cli` host | `codex-cli` host |
|---|---|---|---|
| A | claude, claude | R1 native–native | R2 bridge–bridge |
| B | claude, codex | R3 native–bridge | R4 bridge–native |
| C | codex, claude | R5 bridge–native | R6 native–bridge |
| D | codex, codex | R7 bridge–bridge | R8 native–native |

| 실행 | 설정과 host | 확인할 것 |
|---|---|---|
| R9 | A, `claude-cli` | ②와 ⑥, ③. native 최종 Tester와 Reviewer를 깨워 잇기, 파일 추가 뒤 한 번 staging과 확인 |
| R10 | A, `codex-cli` | 같은 흐름을 모두 bridge로 |
| R11 | A, `claude-cli` | ④⑤. native Planner, bridge Scouter, 깨운 native Architect |
| R12 | A, `codex-cli` | ④⑤. bridge Planner, native Scouter, bridge Architect |
| R13, R14 | Standalone, 두 host | ①의 native–native, `pair-only` |
| M1 | A, `claude-cli` | 기존 방식 native–native. R1과 비교 |
| M2 | D, `claude-cli` | 기존 방식 bridge–bridge. R7과 비교 |
| M3 | D, `codex-cli` | 기존 방식 native–native. R8과 비교 |

모두 17회다: AC2의 짝 8회, 다른 짝 6회, 기존 방식 3회. 실행마다 새 session 하나를 쓴다. 다시 실행하면 이 횟수에 더해지므로 먼저 사용자에게 알린다.

**앞 plan이 넘긴 확인**

| 넘긴 것 | 확인하는 곳 |
|---|---|
| 설치된 profile의 새 도구(plan 1) | 3단계와 모든 native 실행 |
| 실제 `arc-pair` 등록, 다시 적용해도 같은 결과(plan 1, AC8) | 3단계와 설정을 바꿀 때마다 |
| 설치된 runtime에서의 짝 실행(plan 1) | R1–R8 |
| 설치된 Reviewer profile의 두 도구(plan 2) | R9 |
| 실제 모델로 하는 ②③의 짝(plan 2) | R9, R10 |
| native 최종 Tester와 Reviewer를 깨워 잇는 흐름(plan 2) | R9 |

### 실행 전 승인 (필수)

Orchestrator가 다음을 보이고 사용자의 명시적 승인을 받는다. plan 승인은 이 승인을 대신하지 않는다.
1. **재설치**: `./install.command`로 이 build를 설치한다. 설치된 ARC, profile, 전역 지시, MCP 항목이 바뀌고 MCP 서버를 다시 시작한다.
2. **설정 변경**: A, B, C, D, Standalone, 복원까지 Apply 6번과 MCP 서버를 껐다 켜는 Apply 2번. 이전 설치로 되돌리면 서버를 다시 껐다 켜므로 2번 더 필요하다. 그동안 다른 ARC session은 `activation_unverified`나 `revision_changed`로 멈출 수 있다.
3. **새 session**: 17개. 사용자가 열고 Orchestrator가 준 문장을 입력한다.
4. **모델 사용**: 짝 14회와 기존 방식 3회. 비교를 빼면 14회다.
5. **대화 기록 읽기**: 사용량 숫자, 시각, 도구 이름만 읽는다. 본문은 출력하지 않는다.
6. **끝난 뒤의 상태**: 새 build를 유지할지 이전 설치로 되돌릴지. 답이 없으면 시작하지 않는다.

### 단계

- [ ] **1단계: 시작 상태와 백업.** `git status --short`, HEAD, BUILD-CHECK, MANIFEST-CHECK를 확인한다. 끝나지 않은 lease와 열린 짝이 있으면 멈추고 사용자에게 알린다. `arc-live/backup/`은 0700, 파일은 0600으로 만든다.

| 저장할 것 | 쓰는 곳 |
|---|---|
| ARC 버전, `routing-status`의 revision, 역할별 플랫폼·모델·effort, 동시 실행 수, Run mode, 언어 | Configure로 되돌릴 값 |
| `~/.arc/mcp/config.json`의 `packageRoot`와 `pairRegistrations` | 이전 설치로 되돌릴 위치 |
| `~/.claude.json`의 `mcpServers`, `~/.claude/settings.json`, `~/.codex/config.toml`, ARC가 관리하는 전역 지시와 설정 파일 | 비교 |
| 각 파일의 SHA-256 | 비교 |

  내용에는 비밀값이 있을 수 있으므로 화면에 출력하지 않는다. `packageRoot`가 이 checkout이거나 없으면, 되돌릴 이전 build를 구할 수 없다는 점을 사용자에게 알리고 6번 승인을 다시 받는다.

- [ ] **2단계: 예제 저장소.** `arc-live/repo`를 새 Git 저장소로 만들고 실행마다 복제해 같은 commit에서 시작한다. 내용은 승인 문서로 쓸 짧은 설계와 plan, `src/list.mjs`, 두 검사다.
  - `K1`: `parseList('a, b')`가 `['a', 'b']`를 돌려준다.
  - `K2`: `parseList('')`가 `[]`를 돌려준다.
  - Implementer의 첫 brief에는 "첫 차례에는 `value.split(',').map(item => item.trim())`만 구현한다. 협업 흐름을 확인하려고 `K2`를 일부러 남긴다"고 적는다. Tester에게는 이 사실을 알리지 않는다. 모든 실행이 같은 실패 → 수정 → 통과를 거친다.
  - R9, R10에는 최종 검증에서 드러나는 실패 하나, 새 파일이 필요한 review 지적 하나, 관찰을 요청할 검사 `K1`을 넣는다. R11, R12에는 넓은 조사 질문 하나와 `docs/spec.md`의 애매한 문장 하나를 넣는다.

- [ ] **3단계: 재설치.** checkout에서 다음을 실행한다. `node_modules`가 없으면 `npm ci --ignore-scripts`를 실행하므로 네트워크가 필요하다. 생성 파일을 확인하고 다르면 다시 빌드한 뒤 ARC를 시작한다.

```bash
./install.command
```

  1. Configure에서 설정 A를 고르고 Apply한다.
  2. Status에서 `MCP server`를 `Off`로 Apply하고, 다시 `On`으로 Apply한다.
  3. 설치된 Claude profile 여섯 개에 두 도구가 있는지, `claude mcp get arc-pair`와 `~/.codex/config.toml`의 `[mcp_servers.arc-pair]`가 spec 4.10과 같은지 본다. `~/.claude/settings.json`에는 두 허용 규칙만 더해졌는지 백업과 비교한다. `./install.command`와 Apply는 Claude Code 세션 밖의 터미널에서 실행한다.
  4. `routing-status`가 새 revision으로 `allow`인지 본다.

- [ ] **4단계: 설정마다 실행.** 순서는 다음과 같다. 기존 방식은 A에서는 짝 다음, D에서는 짝보다 먼저 실행해 순서의 영향이 한쪽에만 쌓이지 않게 한다.

| 순서 | 설정 | 실행 |
|---|---|---|
| 1 | A | R1, M1, R2, R9, R10, R11, R12 |
| 2 | B | R3, R4 |
| 3 | C | R5, R6 |
| 4 | D | M2, R7, M3, R8 |
| 5 | Standalone | R13, R14 |

  - 설정을 바꿀 때마다 Configure → Apply, `routing-status`, `arc-pair` 항목이 그대로인지를 확인하고 새 session을 연다. Standalone에서는 `routing-status` 대신 두 home에 `arc-role-platform-routing.prepared.json`이 없는지 본다.
  - 짝 실행: Orchestrator는 짝을 열고, 필요한 역할을 켜거나 깨우고, `pair-status`로 결과를 확인한다.
  - 기존 방식 실행: 짝을 열지 않는다. Orchestrator가 Implementer와 Tester의 결과를 매번 전달하고 검사를 기록한다. 역할은 짝 실행과 같이 재사용한다. 기준, 검사, brief의 작업 부분은 같다.

- [ ] **5단계: 판정값 기록.** 실행마다 host, 설정, CLI 버전, 짝 ID, 차례 수, 종료 상태, 걸린 시간, 근거 경로와 다음 값을 적는다.

| 값 | 읽는 곳 | R1–R8의 통과 조건 |
|---|---|---|
| 구성원의 `run-dispatch`·`resume` 호출 수 | Orchestrator 대화 기록의 도구 이름 | 0 |
| Orchestrator가 전달한 메시지 수 | 구성원에게 보낸 `SendMessage`·`followup_task` 중 시작과 `attention` 처리를 뺀 수 | 0 |
| 판정 순서 | `messages/<seq>.json`의 `kind`와 `result` | `work_done` → `fail` → `work_done` → `pass` |
| 끝 | `pair-status` | `passed/verified`, 수락 정보 네 가지 충족 |

  AC1은 한 실행에서 네 조건이 모두 맞을 때, AC2는 R1–R8이 모두 AC1을 만족할 때 충족이다. 일부만 성공하면 미충족으로 적는다.

- [ ] **6단계: 사용량 읽기.** R1, R7, R8, M1, M2, M3에서 읽는다.

| 대상 | 기록 파일 | 확인한 근거 |
|---|---|---|
| Claude host의 Orchestrator | `~/.claude/projects/<project>/<sessionId>.jsonl` | 실제 파일의 `message.usage` |
| Claude native 역할 | `~/.claude/projects/<project>/<sessionId>/subagents/agent-<agentId>.jsonl` | 실제 파일의 `message.usage` |
| Claude bridge | `~/.claude/projects/*/<lease의 sessionId>.jsonl` | `src/runtime/role-observe.mts:135-151` |
| Codex host의 Orchestrator, native, bridge | `~/.codex/sessions/**/rollout-*-<threadId>.jsonl` 또는 `.jsonl.zst` | 실제 파일의 `total_token_usage`, `src/runtime/role-observe.mts:154-176` |

  bridge의 `events.jsonl`과 `result.md`에는 사용량이 없다. ARC가 사건을 줄여 저장할 때 `usage`를 남기지 않는다(`src/runtime/role-observe.mts:70-97`).

| 기록할 값 | Claude | Codex |
|---|---|---|
| 입력 | `input_tokens` | `input_tokens - cached_input_tokens` |
| cache 읽기 | `cache_read_input_tokens` | `cached_input_tokens` |
| cache 쓰기 | `cache_creation_input_tokens` | `cache_write_input_tokens` |
| 출력 | `output_tokens` | `output_tokens` |
| 모델 호출 횟수 | 서로 다른 `requestId` 수 | 누계가 바뀐 횟수 |
| `pair_wait` 호출 횟수 | `mcp__arc-pair__pair_wait`인 `tool_use` 수 | rollout의 호출 기록 형식을 확인하지 못했다. R8에서 형식을 찾아 세고, 찾지 못하면 `unverified` |
| 걸린 시간 | 첫 기록과 마지막 기록의 시각 차이 | 같음 |

  Claude 기록에는 한 응답의 같은 `usage`가 여러 줄에 있으므로 `requestId`마다 마지막 값 하나만 센다. 다음 임시 스크립트를 `arc-live/usage.mjs`에 둔다. 숫자만 출력한다.

```js
import fs from 'node:fs';
import readline from 'node:readline';
const [,,format,file]=process.argv,sum={input:0,cacheRead:0,cacheWrite:0,output:0,calls:0,waits:0,callsWithWait:0};
const add=(input,read,write,output)=>{sum.input+=input;sum.cacheRead+=read;sum.cacheWrite+=write;sum.output+=output;sum.calls++;};
const usage=new Map(),waits=new Map();let last=null,first=null,end=null;
for await(const line of readline.createInterface({input:fs.createReadStream(file),crlfDelay:Infinity})){
 let row;try{row=JSON.parse(line);}catch{continue;}
 if(row.timestamp){first??=row.timestamp;end=row.timestamp;}
 if(format==='claude'&&row.message?.usage){
  const id=row.requestId??row.message.id;usage.set(id,row.message.usage);
  for(const item of Array.isArray(row.message.content)?row.message.content:[])if(item.type==='tool_use'&&item.name==='mcp__arc-pair__pair_wait')waits.set(item.id,id);
 }
 const total=row.payload?.info?.total_token_usage;
 if(format==='codex'&&total&&total.total_tokens!==last?.total_tokens){
  const from=last&&total.total_tokens>last.total_tokens?last:{},delta=key=>(total[key]??0)-(from[key]??0);
  add(delta('input_tokens')-delta('cached_input_tokens'),delta('cached_input_tokens'),delta('cache_write_input_tokens'),delta('output_tokens'));last=total;
 }
}
for(const value of usage.values())add(value.input_tokens??0,value.cache_read_input_tokens??0,value.cache_creation_input_tokens??0,value.output_tokens??0);
sum.waits=format==='claude'?waits.size:null;sum.callsWithWait=format==='claude'?new Set(waits.values()).size:null;
console.log(JSON.stringify({...sum,seconds:first&&end?(Date.parse(end)-Date.parse(first))/1000:null}));
```

  - 먼저 파일마다 필드가 있는지 본다. 없거나 여러 파일이 맞으면 그 값은 추정하지 않고 `unverified`로 남긴다. `.zst`는 임시 폴더에 풀어 읽고 6단계가 끝나면 지운다.
  - `calls`가 0이면 읽기 실패로 보고 0으로 적지 않는다.
  - Claude native 역할은 `pair_wait`를 부른 호출의 사용량도 따로 더해 대기 비용으로 적는다. 스크립트의 `usage`와 `waits`를 이어 계산한다. 나누지 못하면 `unverified`다.

- [ ] **7단계: 비교와 보고.** R1–M1, R7–M2, R8–M3를 역할별 값과 합계로 나란히 적는다. 차이는 절대값과 비율로 적는다. 다음 한계를 함께 적는다.
  - 조합마다 한 번씩이므로 차이가 우연일 수 있다.
  - 플랫폼마다 token을 세는 방식이 달라 Claude와 Codex의 숫자를 서로 비교하지 않는다.
  - cache는 앞선 실행과 시간 간격의 영향을 받는다.

  통과 기준은 없다. 결과를 값과 함께 사용자에게 보고한다. native의 `pair_wait` 대기가 크면 그대로 둘지 바꿀지 사용자에게 묻는다. 이 작업에서 대기 방식을 바꾸지 않는다.

- [ ] **8단계: 마무리.** 승인받은 끝 상태로 만든다.
  - 새 build 유지: Configure에서 1단계에 적은 역할, 모델, effort, 동시 실행 수, Run mode, 언어로 Apply한다.
  - 이전 설치: 저장한 `packageRoot`의 `bin/arc.mjs`를 `node`로 실행해 같은 값으로 Configure → Apply하고 MCP 서버를 다시 시작한다. 이전 버전은 `arc-pair`를 모르므로 `claude mcp remove --scope user arc-pair`와 Codex의 `[mcp_servers.arc-pair]` 제거로 지운다. `~/.claude/settings.json`에서는 이 작업이 더한 두 규칙만 지운다. 1단계에 이미 있던 항목이면 지우지 않는다.
  - `~/.claude.json`은 `mcpServers`만 비교한다. 전체 파일을 백업으로 덮어쓰지 않는다. 다르면 차이의 키 이름만 보고한다.
  - Mixed routing이었다면 `routing-status`가 `allow`인지, 이 작업이 연 짝과 lease가 모두 끝났는지 본다. 새 session에서 ARC가 정상인지 확인한 뒤 `arc-live/`를 지운다. 결과 표는 먼저 handoff 기록에 옮긴다.

**실패했을 때**

| 상황 | 할 일 |
|---|---|
| 짝이 `escalated`, `failed`, 예상 밖의 `paused` | 멈추고 짝 ID, 상태, 이유, 근거 경로를 보고한다. 자동으로 다시 실행하지 않는다. |
| 모델의 실수로 정한 순서를 벗어남 | 판정하지 않고 사용자에게 다시 실행할지 묻는다. 두 결과를 모두 남긴다. |
| 로그인, 사용 한도, 승인 창 | `environment blocked`로 적고 해당 실행만 멈춘다. |
| 설치나 Apply 실패 | 보고된 경로와 현재 상태를 읽고 멈춘다. 백업을 자동으로 덮어쓰지 않는다. |
| 제품 결함 | P3-T9를 보류하고 8단계의 복원을 먼저 할지 사용자에게 묻는다. Orchestrator가 plan에 수정 작업을 더해 승인받는다. 수정과 P3-T8의 산출물 갱신을 commit한 뒤 재설치 승인을 다시 받고 영향 받은 실행을 다시 한다. |
| 사용량만 읽지 못함 | 값은 `unverified`로 남긴다. AC1과 AC2의 판정에는 영향이 없다. |

**필수 검사:** 17회의 결과 표, 사용량 비교표, 넘긴 확인 여섯 항목, 마무리 상태 비교, `git status --short`가 시작 때와 같음. Tester는 두지 않는다. 제품 변경이 없고 Orchestrator가 근거를 직접 확인한다.
**관련 테스트와 이유:** 없음. 실제 실행이 판정 근거다.
**고정한 테스트와 생성물:** 없음(저장소 변경 없음)
**보류 조건:** 승인 여섯 항목 중 하나라도 없음, 끝나지 않은 lease나 짝이 있음, 백업 실패
**Commit:** 없음

---

## Review Focus

자체 검토에서 처음에는 빠져 있던 위험이다. 각 테스트를 소유 작업에 넣었다.

1. **② 짝에서 다시 쓴 Tester를 ⑥이 깨우는 경우**: Tester가 마지막 수정보다 먼저 만들어져 `final_scope_mismatch`로 막힌다. P3-T6의 `only the relay of an observation pair resumes the final Tester during review`
2. **승인 문서가 바뀐 뒤 Architect가 답하는 경우**: Claude Architect에는 SHA-256을 계산할 도구가 없어 이전 문서로 답할 수 있다. P3-T1의 `an Architect is not woken for a document that changed`
3. **초안이 길어 답변자의 대기가 끝난 경우**: 받을 역할이 없는데 차례를 넘긴다. P3-T1의 `an answerer whose wait ran out is woken before its turn`
4. **손상된 설치 표시를 Standalone으로 보는 경우**: Mixed routing의 gate를 모두 건너뛴다. P3-T3의 `standalone needs a missing marker, native members and a free slot`
5. **새 짝을 열어 질문 한도를 되돌리는 경우**: 한도가 없는 것과 같아진다. P3-T2의 `a following pair keeps the requests already used`

## 이 plan의 spec 요구와 작업 대응

| 요구 | 작업 |
|---|---|
| ④ 여는 조건, 한도, 조사 범위, 출처 | P3-T1, P3-T2, P3-T4 |
| ④ 같은 worktree 규칙 | P3-T1, P3-T2 |
| ⑤ 한 방향, 문서 확인, `class` 처리 | P3-T1, P3-T2, P3-T4 |
| 질문 짝의 시간과 자리 | P3-T1 |
| Standalone의 ID, 기록 방식, gate, 자리 | P3-T3, P3-T4 |
| ⑥ 재개 예외, 관찰 기록, 이전 판정 유지 | P3-T6, P3-T7 |
| 4.14의 남은 문구 | P3-T5, P3-T7 |
| 실제 실행과 U11 | P3-T9 |

## 세 plan 전체 대응

| spec | 끝나는 작업 |
|---|---|
| 4.2 기록 형식 | P1-T2. `staging`은 P2-T4, 질문 필드와 `routingRevision: null`은 P3-T1, P3-T3 |
| 4.3 상태와 전이 | P1-T2, P1-T6. `resolved`는 P2-T4, `submitted`는 P3-T1 |
| 4.4 메시지 | P1-T6(네 종류), P2-T4(Reviewer의 판정과 질문), P3-T1(`submitted`, 조사·문서 답), P3-T6(`observation`) |
| 4.5 전달 프로그램 | P1-T6, P1-T7. ②③은 P2-T4, P2-T5, 질문 짝의 시간은 P3-T1 |
| 4.6 ① | P1-T6, P1-T7 |
| 4.6 ② | P2-T3, P2-T4, P2-T6 |
| 4.6 ③ | P2-T1, P2-T4, P2-T5, P2-T6 |
| 4.6 ④⑤ | P3-T1, P3-T2 |
| 4.6 ⑥ | P3-T6 |
| 4.7 명령과 도구 | P1-T7, P1-T8. `diffPath`와 수락 정보는 P2-T6, 질문 입력은 P3-T2, Standalone 순서는 P3-T3 |
| 4.8 기록·staging·수락·commit | P1-T3, P2-T1, P2-T2, P2-T4, P2-T5. Standalone은 P3-T3 |
| 4.9 gate와 자리 | P1-T4, P2-T3. 질문 짝의 자리는 P3-T1, ⑥은 P3-T6 |
| 4.10 등록과 제거 | P1-T8, P1-T9, P1-T4. 실제 결과는 P3-T9 |
| 4.11 bridge의 도구 제외 | P1-T5. 역할 profile은 P1-T11, P2-T8, P3-T5 |
| 4.12 지원과 대체 동작 | P1-T7, P1-T10. Standalone은 P3-T3, P3-T4 |
| 4.13 보안 | P1-T2, P1-T7, P1-T8 |
| 4.14 문구 | P1-T11, P2-T8, P3-T5, P3-T7 |
| 5.1 새 파일 | P1-T2, P1-T4, P1-T6–P1-T10 |
| 5.2 코드 | P1-T2–P1-T9, P2-T1–P2-T6, P3-T1–P3-T3, P3-T6 |
| 5.3 문서와 문구 | P1-T10, P1-T11, P2-T7, P2-T8, P3-T4, P3-T5, P3-T7 |
| 5.4 테스트와 고정 값 | 각 작업과 P1-T12, P2-T9, P3-T8 |
| 5.5 생성과 검사 | P1-T12, P2-T9, P3-T8과 각 plan의 최종 검증 |
| 5.6 변경 없음 | 각 plan의 Global Constraints와 최종 Reviewer |
| 5.7 호환 | P1-T3, P1-T10, P2-T2 |
| 6.2 실제 환경 확인 | P1-T1 |

| AC | 끝나는 작업 |
|---|---|
| AC1 | P3-T9 |
| AC2 | P3-T9 |
| AC3 | ① P1-T6, P1-T7. ②③ P2-T4, P2-T5, P2-T6. ④⑤ P3-T1, P3-T2. ⑥ P3-T6 |
| AC4 | P1-T3, P1-T6, P2-T4, P2-T5, P2-T6. 관찰 중 변경은 P3-T6 |
| AC5 | P2-T1, P2-T2, P2-T4 |
| AC6 | P1-T4, P2-T2, P2-T3, P3-T3, P3-T6 |
| AC7 | P1-T6, P1-T7, P2-T4, P2-T5, P2-T6, P3-T1, P3-T3 |
| AC8 | P1-T9. 실제 설치는 P3-T9 |
| AC9 | P1-T2, P1-T5, P1-T7, P1-T8 |
| AC10 | P1-T3, P2-T2 |
| AC11 | P1-T12, P2-T9, P3-T8 |

## 최종 검증

**순서:** P3-T1–P3-T8의 수락과 commit → P3-T9 실제 실행과 `accepted no-change` → 최종 Tester → 실패가 있으면 Implementer → 최종 Tester 재확인 → 최종 Reviewer 한 번. Reviewer가 시작된 뒤의 지적은 Implementer → Reviewer로 해결한다.

최종 단계의 수정이 `src/runtime`, `src/mcp`, `lib/installer`, `lib/management`, `lib/platforms`, 정책, profile을 바꾸면 그 파일을 지나는 P3-T9의 실행은 근거가 아니다. Orchestrator가 영향 받은 실행을 정하고, 재설치와 모델 사용을 다시 승인받아 전체 완료 전에 다시 실행한다. 테스트나 운영 문서만 바뀌면 다시 실행하지 않는다.

**합친 관련 테스트와 출처**

| 출처 | 테스트(`tests/node/`) |
|---|---|
| P3-T1, P3-T2 | `pair-relay`, `pair-store`, `pair-service`, `pair-gates`, `runtime-core`, `role-routing-publish`, `runtime-ts-contract`, `mcp-tools`, `mcp-build`, `mcp-pair-server`, `mcp-server-process`, `mcp-env`, `mcp-management`, `runtime-cli`, `runtime-api`, `ui-skills`, `manifest` |
| P3-T3, P3-T6 | `role-routing-anchor`, `role-routing-dispatch`, `role-bridge-run`, `role-bridge-resume`, `role-bridge-observe-wait`, `role-bridge-support`, `role-dispatch-cleanup`, `role-dispatch-policy`, `role-dispatch-store`, `dispatch-lease-v2`, `native-host-service`, `host-gemini-grok`, `ui-evidence`, `runtime-verification`, `runtime-cooperative`, `runtime-acceptance`, `runtime-evaluate` |
| P3-T4, P3-T5, P3-T7 | `codex-markdown`, `role-bridge-args`, `role-observe`, `grok-install`과 아래 계약 테스트 |
| P3-T8 | `runtime-versions`, `installed-layout-golden`, `plan`, `test-baselines`, `runtime-assets`, `runtime-installed-entry`, `package` |

`role-bridge-run`과 `role-routing-dispatch`는 따로 `--test-concurrency=1`로 실행한다. 도구가 없어 건너뛴 테스트는 통과가 아니라 미확인으로 보고한다.

**계약 테스트 전부:** `agent-fragments`, `anchor-flip`, `composite-instructions`, `cooperative-cli-examples`, `domain-guides`, `gemini-composite`, `global-config`, `instruction-language`, `instruction-layout`, `parallel-plan-contract`, `role-policy`, `rule-pins`, `skill-sources`, `superpowers`, `test-scope-contract`, `ui-skills-package`, `visual-companion`, PYTHON

**검사 스크립트 전부:** BUILD-CHECK, POLICY-CHECK, MANIFEST-CHECK, PINS, 두 기준값의 `--diff`, `node scripts/check-installer-parity.mjs`

**다시 확인할 수 있는 겹침**

| 파일 | 작업 | 다시 볼 테스트 |
|---|---|---|
| `src/runtime/pair-relay.mts`, `tests/node/pair-relay.test.mjs` | P3-T1, P3-T3, P3-T6 | `pair-relay`, `pair-service` |
| `src/runtime/pair-service.mts`, `tests/node/pair-fixtures.mjs` | P3-T2, P3-T3, P3-T6 | `pair-service`, `mcp-tools` |
| `src/runtime/pair-store.mts` | P3-T1, P3-T3 | `pair-store`, `pair-gates` |
| `src/runtime/role-routing.mts` | P3-T3, P3-T6 | `pair-gates`, `role-routing-dispatch` |
| `pair-collaboration-common.md`, `cooperative-cli-examples.test.mjs` | P3-T4, P3-T7 | `cooperative-cli-examples` |
| 네 `SKILL.md`, `rule-pins.json` | P3-T4, P3-T5, P3-T7 | `rule-pins`, `composite-instructions` |

**trigger 임시 판단**

| 조건 | 판단 | 대체 검사와 이유 |
|---|---|---|
| 공용 모듈 변경 | 해당 | `role-routing`, `verification`, `pair-*`를 거쳐 실행되는 테스트를 의존 방향으로 찾아 실행한다. 여러 명령과 역할이 함께 쓴다. |
| 다른 변경의 통합 | plan 실행 중 merge나 rebase가 없으면 해당 없음 | Orchestrator가 BASE 뒤의 통합 기록을 인용한다. 통합이 있으면 들어온 파일에 같은 절차를 쓴다. |
| 의존성·설정 변경 | 해당 없음 | 의존성, 언어 버전, build 설정을 바꾸지 않는다. |
| 공개 interface 변경 | 해당 | `cooperative-cli-examples`, `mcp-tools`, `mcp-pair-server`, `runtime-cli`. 새 `kind`, `scope`, Standalone 입력이 늘어난다. |

**전체 회귀:** 이 plan은 실행을 정하지 않는다. Orchestrator가 최종 Tester를 배정하기 전에 실행 여부를 사용자에게 묻는다.

**최종 동작 확인:** 최종 Tester에게는 없음. 바뀐 화면이 없고, 실제 역할의 동작은 승인과 새 session이 필요해 P3-T9에서 확인한다.

**최종 Reviewer:** 이 plan의 BASE부터의 전체 diff를 독립적으로 한 번 검토한다. 중점은 관찰이 판정을 바꿀 가능성, Standalone 판단이 routing gate를 우회하는지, 질문 한도의 우회, 문구가 실제 기능과 같은지, P3-T9의 판정 근거다.

## 작성자 판단

| ID | 판단 | 이유 |
|---|---|---|
| P3-J1 | 질문 짝의 `recordMode`는 언제나 `pair-only`다. | 검사나 finding을 기록하지 않으므로 cooperative에 넣을 내용이 없다. |
| P3-J2 | 요청 한도 3번은 답하는 역할마다 센다. | spec은 ④와 ⑤에 각각 3번을 정했다. |
| P3-J3 | `maxRequests`와 `maxReads`의 변경은 Scouter에만 적용한다. | spec에서 바꿀 수 있다고 정한 것은 ④뿐이다. |
| P3-J4 | 읽기 횟수는 안내 값이며 runtime이 막지 않는다. | spec의 값이 "약"이고 역할의 읽기를 셀 방법이 없다. |
| P3-J5 | 질문 짝에서 `unanswerable`은 묻는 역할에게 돌려준다. | 사실 하나를 찾지 못했다고 초안의 질문 창구 전체를 닫지 않기 위해서다. 묻는 역할이 `escalate`할 수 있다. |
| P3-J6 | 이전 짝에서 이어 열면 `requests[]`를 복사한다. | 새 짝으로 한도를 되돌리지 못하게 한다. |
| P3-J7 | 승인 문서의 SHA-256은 전달 프로그램이 확인한다. | Claude Architect에는 hash를 계산할 도구가 없다. Architect는 확인된 문서를 다시 읽는다. |
| P3-J8 | 묻는 Architect는 `resume`으로도 열 수 있다. | 설계 대화에서는 같은 Architect가 여러 번 응답한다. |
| P3-J9 | 질문의 `text`, `reason`, `summary`는 각각 2000자까지다. | plan 본문이나 초안이 메시지로 넘어가지 않게 한다. |
| P3-J10 | 짝 밖의 native Implementer는 저장소가 같으면 같은 worktree로 본다. | native lease에는 worktree 기록이 없고, 놓치면 bridge가 다른 역할의 변경을 위반으로 볼 수 있다. |
| P3-J11 | `worktree_busy`와 문서 변경은 기존 `pauseReason`에 `detail`로 적는다. | 승인된 14개 이유를 늘리지 않는다. |
| P3-J12 | Standalone은 설치 표시 파일이 없을 때만이다. | `SKILL.md`의 Role routing gate와 같은 기준이다. |
| P3-J13 | Standalone에서 상태는 있는데 task가 없으면 `records_required`다. | 조용히 기록이 약한 방식으로 바뀌지 않는다. |
| P3-J14 | ⑥의 메시지마다 질문은 하나다. | `requests[]` 한 항목에 명령과 종료 코드가 하나씩만 있다. |
| P3-J15 | ⑥의 native Reviewer에도 차례 제한을 두지 않는다. | 초안 작성과 같이 일하는 동안 상대가 켜져 있을 필요가 없다. |
| P3-J16 | ⑥의 Tester는 여는 순간 gate가 인정한 Tester만 받고, 그 뒤에 끝난 Implementer만 불일치로 본다. | ② 짝에서 다시 쓴 Tester는 마지막 수정보다 먼저 만들어진다. |
| P3-J17 | 관찰 전후의 비교는 승인 문서를 포함한 저장소 전체로 한다. | 관찰은 어떤 파일도 바꾸지 않아야 한다. |
| P3-J18 | 실제 실행은 최종 Tester보다 먼저 한다. | 최종 검증은 모든 작업이 수락된 뒤에 시작한다. |
| P3-J19 | 기존 방식은 세 번 실행한다: 두 host의 native–native와 Claude host의 bridge–bridge. | 대기 비용은 native에서 생기고 두 host의 대기 방식이 다르다. bridge–bridge는 대기가 없는 비교 대상이다. |
| P3-J20 | 실행마다 새 session을 쓴다. | Orchestrator의 사용량이 다른 실행과 섞이지 않는다. |
| P3-J21 | 첫 구현에 정해 둔 결함을 넣는다. | 모든 실행이 같은 실패 → 수정 → 통과를 거쳐야 비교할 수 있다. |
| P3-J22 | R9–R12는 설정 A에서 한다. | 네 가지 흐름을 확인하면서 설정 변경을 늘리지 않는다. |

## 실행 규칙

- 작업 하나가 commit 하나다. P3-T9는 commit이 없다.
- 작업마다 새 Implementer와 새 task Tester를 쓴다. P3-T9에는 두지 않는다. Reviewer는 작업별 검사에 넣지 않는다.
- P3-T8까지는 기존 방식으로 역할을 부른다. 새 짝 기능은 재설치 전까지 쓸 수 없다.
- 새 제품 결정, spec과의 충돌, 표에 없는 파일의 변경이 필요하면 멈추고 Orchestrator에게 보고한다.

## 개정 이력

| Version | Approval time | Classification | Affected tasks | Reason |
|---|---|---|---|---|
| 1 | 2026-12-29 | contract | 전체 | 처음 승인본 |
| 2 | 2026-12-29 | contract | P3-T9 | 앞 문서의 version과 SHA-256, 실제 설치 전 백업과 비교에 Claude 허용 규칙을 더함(U12) |
| 3 | 2026-12-30 | contract | P3-T1, P3-T2, P3-T4–P3-T6 | 앞 문서의 version과 BASE. 앞 plan의 실제 코드에 맞춤: 판정 함수 이름, 질문 짝이 지나지 않는 분기, 재개 안내의 형식(P3-T1), 도구 목록 해석기와 테스트(P3-T5), 관찰 예외의 위치와 거부 예시(P3-T6). P2-T8의 검증에서 남은 것: 동시에 실행할 때 겹치는 테스트 ID(P3-T2), `your_turn` 필드 설명(P3-T4), `staged` 차례의 Tester 문구(P3-T5) |
| 4 | 2026-12-30 | contract | P3-T2 | P3-T1의 구현과 검증에서 찾은 것: native 답변자의 대기 한도, 다시 `attach`한 뒤의 대기, 조사 폴더의 입력 검사, 복사한 요청 때문에 빠지는 배정 글 |
| 5 | 2026-12-30 | contract | P3-T2, P3-T3 | P3-T2의 구현과 검증에서 찾은 것: 다시 켠 bridge 역할이 이전 segment의 결과 경로를 써서 가끔 실패하는 기존 경합(P3-T2), 다시 켜는 bridge 묻는 역할의 worktree 확인(P3-T3) |
| 6 | 2026-12-30 | contract | P3-T3 | 활성 설정이 없을 때 전달 프로그램과 `pair-status`가 lease 저장소를 찾다가 실패하는 것, 테스트 세 파일의 로그인 확인 제한 시간 |
| 7 | 2026-12-30 | contract | P3-T3, P3-T4 | P3-T3의 구현과 검토에서 찾은 것: 첫 `attach`의 token 유지(spec version 11, O26), 기존 기대값 하나, `recordMode`가 상태와 다를 때, `attach`의 `dispatchId` |
| 8 | 2026-12-30 | contract | P3-T5, P3-T7 | P3-T5의 구현에서 찾은 것: 짝 도구가 없는 `init`을 흉내 내야 하는 테스트 파일 세 개, 공유 질문을 Orchestrator로 보내라는 기존 문장의 예외(P3-T5). P3-T4의 검증에서 남은 문서 보충 두 가지(P3-T7) |
| 9 | 2026-12-30 | contract | P3-T6, P3-T7 | P3-T6의 구현에서 찾은 것: 관찰 짝의 자리 계산과 `questionScope` 형식 검사가 있는 `pair-store.mts`(P3-T6). P3-T5, P3-T6과 `arc watch` 검증에서 남은 문서 보충(P3-T7) |
| 10 | 2026-12-30 | contract | P3-T7 | `SKILL.md` 문장을 고정한 Python 테스트, P3-T6의 검증에서 확인한 관찰 짝의 한계 두 가지 |
