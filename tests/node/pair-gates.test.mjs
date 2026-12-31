import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRoutingFixture} from './role-fixtures.mjs';
import {AT, PAIR_ID, SHA, member, pairRecord} from './pair-fixtures.mjs';
import {createPairRecord, writePairRecord} from '../../lib/runtime/pair-store.mjs';
import {DEFAULT_POLICY} from '../../lib/runtime/role-dispatch-policy.mjs';
import {allowedFinalScopesOf, finalTesterCheckOf, finalTesterRequestHolds, finalTesterResumeHolds, prepareRoleDispatch} from '../../lib/runtime/role-routing.mjs';
import {cancelRoleDispatch, recordRoleObservation, resumeRoleDispatch, runBridgeDispatch} from '../../lib/runtime/role-bridge.mjs';
import {autoCancelStaleReserved, createLease, dispatchDirectory, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
import {resolveWorktree} from '../../lib/runtime/role-supervisor.mjs';

const policy={...DEFAULT_POLICY,probeTimeoutMs:10000,lockRetryMs:30000};
const codes=result=>result.reasons.map(reason=>reason.code);
let count=0;
async function setup(t,options={}){
 const f=await createRoutingFixture(t,options);await f.cli('claude',{version:'2.1.322 (Claude Code)'});await f.cli('codex',{version:'codex-cli 0.167.0'});
 const target=await resolveWorktree(f.cwd);
 f.pair=over=>pairRecord({cwd:f.cwd,target:{realpath:target.realpath,gitCommonDir:target.gitCommonDir,head:'a'.repeat(40)},...over});
 f.prepare=(role,taskId,extra={})=>prepareRoleDispatch({context:f.context(),expectedRevision:f.revision,policy,...extra,
  assignment:{role,requestId:'r'+(++count),taskId,...(role==='arc_implementer'?{allowedPaths:['src/'],planRef:{depth:'Small',omissionReason:'pair gate test'},uiSurfaces:['none']}:{}),...(role==='arc_tester'?{mode:'task',uiSurfaces:['none']}:{})}});
 return f;
}

test('an empty pair list keeps the Reviewer gate result',()=>{
 const leases=[{dispatchId:'i',workflowId:'wf-1',role:'arc_implementer',state:'completed',gate:{kind:'plan'},supervisor:null,nativeAgentId:'a',createdAt:'2026-12-29T00:00:00.000Z',updatedAt:'2026-12-29T00:01:00.000Z'}];
 const before=finalTesterCheckOf({leases,workflowId:'wf-1'});
 assert.deepEqual(finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[]}),before);
 const held=finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[pairRecord()]});
 assert.ok(held.codes.includes('final_review_dispatch_active'));
 assert.deepEqual(held.check.active,[{pairId:'pair-0123456789ab',kind:'task-fix',state:'open'}]);
 assert.deepEqual(finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[pairRecord({state:'passed',endReason:'verified'})]}),before);
});

test('a bridge pair keeps one slot between turns',async t=>{
 const f=await setup(t,{limits:{total:100,concurrent:1}});await createPairRecord(f.userHome,f.pair({}));
 const held=await f.prepare('arc_scouter','other');
 assert.deepEqual(codes(held),['capacity_exhausted']);assert.deepEqual(held.blockingPairs,[{pairId:'pair-0123456789ab',state:'open',holds:1}]);
});

test('an on-demand native member uses the slot its own pair holds',async t=>{
 const f=await setup(t,{limits:{total:100,concurrent:2}});
 const fixer=await f.prepare('arc_implementer','T1');assert.equal(fixer.decision,'allow',JSON.stringify(fixer.reasons));
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId:fixer.dispatchId}),member('arc_tester',{route:'native',platform:'claude',start:'on-demand',dispatchId:null})]}));
 assert.deepEqual(codes(await f.prepare('arc_scouter','other')),['capacity_exhausted']);
 assert.equal((await f.prepare('arc_tester','T1')).decision,'allow');
});

test('a pair member between turns still counts as a duplicate',async t=>{
 const f=await setup(t);await createPairRecord(f.userHome,f.pair({}));
 const denied=await f.prepare('arc_implementer','T1');
 assert.equal(denied.decision,'deny');assert.ok(codes(denied).includes('duplicate_dispatch'));
});

test('direct completion of a pair member is held and cancel is allowed',async t=>{
 const f=await setup(t),{dispatchId}=await f.prepare('arc_implementer','T1'),context=f.context();
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId}),member('arc_tester',{dispatchId:null})]}));
 assert.equal((await recordRoleObservation({context,dispatchId,event:'started',nativeAgentId:'agent-1',policy})).routeStatus,'running');
 const held=await recordRoleObservation({context,dispatchId,event:'completed',policy});
 assert.deepEqual([held.decision,...codes(held)],['hold','pair_owns_dispatch']);
 assert.equal((await recordRoleObservation({context,dispatchId,event:'cancelled',policy})).routeStatus,'cancelled');
});

test('direct run and resume of a pair member are held before any start',async t=>{
 const f=await setup(t,{roles:{arc_scouter:'codex'}}),{dispatchId}=await f.prepare('arc_scouter','T1'),context=f.context();
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{dispatchId}),member('arc_tester',{dispatchId:null})]}));
 const startSupervisor=async()=>{throw Error('Unexpected start');};
 for(const call of [runBridgeDispatch,resumeRoleDispatch])assert.deepEqual(codes(await call({context,dispatchId,brief:'x',policy,startSupervisor})),['pair_owns_dispatch']);
 assert.equal((await cancelRoleDispatch({context,dispatchId,policy})).routeStatus,'cancelled');
});

test('a reservation of a live pair is not cancelled as stale',async t=>{
 const f=await setup(t),{dispatchId}=await f.prepare('arc_scouter','T1'),now=Date.now()+48*3600000;
 await autoCancelStaleReserved(f.claudeHome,{now,staleMs:policy.staleReservedMs,keep:new Set([dispatchId])});
 assert.equal((await readLease(f.claudeHome,dispatchId)).state,'reserved');
 await autoCancelStaleReserved(f.claudeHome,{now,staleMs:policy.staleReservedMs});
 assert.equal((await readLease(f.claudeHome,dispatchId)).state,'cancelled');
});

test('another pair blocks overlapping bridge writes in the same worktree',async t=>{
 const f=await setup(t,{roles:{arc_implementer:'codex'}});
 const {dispatchId}=await f.prepare('arc_implementer','other');
 await createPairRecord(f.userHome,f.pair({}));
 const held=await runBridgeDispatch({context:f.context(),dispatchId,brief:'x',policy,
  startSupervisor:async()=>{throw Error('Unexpected start');}});
 assert.deepEqual(codes(held),['allowed_paths_overlap']);
});

test('preparing a dispatch preserves a stale pair reservation',async t=>{
 const f=await setup(t),{dispatchId}=await f.prepare('arc_scouter','T1');
 await createPairRecord(f.userHome,f.pair({members:[member('arc_implementer',{dispatchId}),member('arc_tester',{dispatchId:null})]}));
 await f.prepare('arc_scouter','other',{now:Date.now()+policy.staleReservedMs+1000});
 assert.equal((await readLease(f.claudeHome,dispatchId)).state,'reserved');
});

const minute=count=>new Date(Date.parse(AT)+count*60000).toISOString();
const gateLease=(dispatchId,role,created,updated,over={})=>({dispatchId,workflowId:'wf-1',role,route:'bridge',state:'completed',supervisor:{pid:1,startTime:'s'},child:null,nativeAgentId:null,
 gate:role==='arc_implementer'?{kind:'plan'}:role==='arc_tester'?{kind:'tester',mode:'final',finalScope:'initial'}:null,createdAt:minute(created),updatedAt:minute(updated),...over});
const fixRound={seq:1,from:'arc_implementer',to:'arc_tester',messageRef:'pair:1',contentFingerprint:null,officialFingerprint:null,changedPaths:[],checks:[],findingIds:[],contentUnchangedDuringCheck:null};
const finalPair=(over={})=>pairRecord({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_tester',{start:'on-demand',dispatchId:null})],...over});
const withJudge=over=>finalPair({members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_tester',{start:'on-demand',dispatchId:'recheck'})],...over});
const reviewPair=(over={})=>pairRecord({kind:'review-fix',taskId:'FU1',members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_reviewer',{start:'resume',dispatchId:'review'}),
 member('arc_tester',{part:'confirmer',start:'resume',dispatchId:'final',gateSnapshot:{state:'completed',updatedAt:minute(3)}})],...over});
const first=[gateLease('impl','arc_implementer',0,1),gateLease('final','arc_tester',2,3)];

test('only a final-test pair past its first fix allows a recheck while the fixer runs',()=>{
 const leases=[...first,gateLease('fix','arc_implementer',4,5,{route:'native',state:'running',nativeAgentId:'a1',supervisor:null})];
 const allowed=pairs=>allowedFinalScopesOf({leases,workflowId:'wf-1',pairs});
 assert.deepEqual(allowed([]),['shard']);
 assert.deepEqual(allowed([finalPair()]),['recheck']);
 for(const pair of [finalPair({rounds:[]}),withJudge(),finalPair({workflowId:'wf-2'}),finalPair({state:'cancelled',endReason:'orchestrator'}),reviewPair()])assert.deepEqual(allowed([pair]),['shard']);
 assert.deepEqual(finalTesterRequestHolds({leases,workflowId:'wf-1',finalScope:'recheck',pairs:[finalPair()]}),[]);
});

test('a relay resumes its own final Tester and nobody else does',()=>{
 const recheck=gateLease('recheck','arc_tester',6,7),rechecked=[...first,gateLease('fix','arc_implementer',4,8),recheck];
 const holds=(leases,lease,extra={})=>finalTesterResumeHolds({leases,workflowId:'wf-1',lease,...extra}).map(entry=>entry.code);
 assert.deepEqual(holds(rechecked,recheck),['final_scope_mismatch']);
 assert.deepEqual(holds(rechecked,recheck,{pairs:[withJudge()]}),['final_scope_mismatch']);
 assert.deepEqual(holds(rechecked,recheck,{pairs:[withJudge()],pairId:PAIR_ID}),[]);
 assert.deepEqual(holds(rechecked,recheck,{pairs:[withJudge({state:'passed',endReason:'verified',turn:null})],pairId:PAIR_ID}),['final_scope_mismatch']);
 const reviewed=[...first,gateLease('review','arc_reviewer',4,5),gateLease('fix','arc_implementer',6,7)],confirmer=first[1];
 assert.deepEqual(holds(reviewed,confirmer),['final_review_loop_active']);
 assert.deepEqual(holds(reviewed,confirmer,{pairs:[reviewPair()],pairId:PAIR_ID}),[]);
 assert.deepEqual(holds(reviewed,confirmer,{pairs:[reviewPair()],pairId:'pair-ffffffffffff'}),['final_review_loop_active']);
});

test('a passed final-test pair satisfies the Reviewer gate until a later fix',()=>{
 const passed=withJudge({state:'passed',endReason:'verified',turn:null,updatedAt:minute(9)});
 const check=(fixUpdated,route='bridge',extra=[],pairs=[passed])=>finalTesterCheckOf({workflowId:'wf-1',pairs,leases:[...first,
  gateLease('fix','arc_implementer',4,fixUpdated,route==='native'?{route,nativeAgentId:'a1',supervisor:null}:{}),gateLease('recheck','arc_tester',6,9),...extra]});
 assert.deepEqual(check(8,'bridge',[],[]).codes,['final_tester_required']);
 assert.deepEqual([check(8).codes,check(8).check.satisfiedBy],[[],'recheck']);
 assert.deepEqual(check(12,'native').codes,[]);
 assert.deepEqual(check(12).codes,['final_tester_required']);
 assert.deepEqual(check(8,'bridge',[gateLease('later','arc_implementer',10,11)]).codes,['final_tester_required']);
});

test('the correction loop uses the time saved when the pair opened',()=>{
 const leases=[first[0],gateLease('final','arc_tester',2,9),gateLease('review','arc_reviewer',4,5),gateLease('fix','arc_implementer',6,7)];
 const check=pairs=>finalTesterCheckOf({leases,workflowId:'wf-1',pairs});
 assert.deepEqual(check([]).codes,['final_tester_required']);
 for(const over of [{},{state:'passed',endReason:'resolved',turn:null}]){
  const out=check([reviewPair(over)]);
  assert.deepEqual([out.codes,out.check.correctionLoop],[[],{reviewerDispatchId:'review',finalTesterDispatchId:'final'}]);
 }
 const running=leases.map(entry=>entry.dispatchId==='final'?{...entry,state:'running'}:entry);
 assert.deepEqual(finalTesterCheckOf({leases:running,workflowId:'wf-1',pairs:[reviewPair()]}).codes,['final_review_dispatch_active']);
 assert.deepEqual(check([reviewPair(),finalPair({pairId:'pair-bbbbbbbbbbbb'})]).check.active,[{pairId:'pair-bbbbbbbbbbbb',kind:'final-test-fix',state:'open'}]);
});

test('a final Tester already in a pair is a duplicate under the final task ID',async t=>{
 const f=await setup(t);
 const request=requestId=>prepareRoleDispatch({context:f.context(),expectedRevision:f.revision,policy,assignment:{role:'arc_tester',requestId,taskId:'final',mode:'final',finalScope:'recheck',uiSurfaces:['none']}});
 await createPairRecord(f.userHome,f.pair({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],members:[member('arc_implementer',{dispatchId:'fix'}),member('arc_tester',{dispatchId:'recheck'})]}));
 assert.ok(codes(await request('final-1')).includes('duplicate_dispatch'));
});

test('a final-test pair that is paused still waits for its recheck and one that ended unpassed satisfies nothing',()=>{
 const leases=[...first,gateLease('fix','arc_implementer',4,8),gateLease('recheck','arc_tester',6,9)];
 assert.deepEqual(allowedFinalScopesOf({leases:first,workflowId:'wf-1',pairs:[finalPair({state:'paused',pauseReason:'requested'})]}),['recheck']);
 const check=over=>finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[withJudge({updatedAt:minute(9),...over})]});
 for(const over of [{state:'escalated',endReason:'fix_limit_reached',turn:null},{state:'cancelled',endReason:'orchestrator',turn:null},{workflowId:'wf-2',state:'passed',endReason:'verified',turn:null}]){
  assert.deepEqual([check(over).codes,check(over).check.satisfiedBy],[['final_tester_required'],null]);
 }
 const paused=check({state:'paused',pauseReason:'requested'});
 assert.deepEqual([paused.codes,paused.check.active],[['final_tester_required','final_review_dispatch_active'],[{pairId:PAIR_ID,kind:'final-test-fix',state:'paused'}]]);
});

test('a final Tester used by two pairs keeps the state saved by the first',()=>{
 const leases=[first[0],gateLease('final','arc_tester',2,12,{state:'failed'}),gateLease('review','arc_reviewer',4,5),gateLease('fix','arc_implementer',6,7)];
 const saved=(pairId,time)=>{const pair=reviewPair({pairId,state:'passed',endReason:'resolved',turn:null});pair.members[2].gateSnapshot.updatedAt=minute(time);return pair;};
 const pairs=[saved('pair-aaaaaaaaaaaa',3),saved('pair-bbbbbbbbbbbb',9)];
 for(const order of [pairs,[...pairs].reverse()]){
  const {codes:held,check}=finalTesterCheckOf({leases,workflowId:'wf-1',pairs:order});
  assert.deepEqual([held,check.correctionLoop?.finalTesterDispatchId,check.finalTesters[0].state],[[],'final','completed']);
  assert.deepEqual(finalTesterRequestHolds({leases,workflowId:'wf-1',finalScope:'recheck',pairs:order}).map(entry=>entry.code),['final_review_loop_active']);
 }
});

const gateNow=Date.parse(minute(20));
const planGate={kind:'plan',depth:'Planned',approvalRef:'a1',head:'a'.repeat(40),documents:[{kind:'plan',path:'plan.md',approvedSha256:SHA('a'),pendingSha256:null,status:'ok'}]};
const writerSkip={skip:process.platform==='win32'&&'bridge writer roles need a sandbox check there, so on win32 the real check would run'};
const passed={state:'passed',endReason:'verified',turn:null};
async function gateSetup(t,options={}){
 const f=await setup(t,options);
 f.seed=(dispatchId,role,created,updated,over={})=>{
  const {supervisor,nativeAgentId,...base}=gateLease(dispatchId,role,created,updated,{route:'native',...over});
  return createLease(f.claudeHome,{version:4,taskId:dispatchId,requestId:'seed-'+dispatchId,hostPlatform:'claude',targetPlatform:base.route==='native'?'claude':'codex',executionEnvironment:'claude-cli',
   revision:f.revision,profileHash:null,argsDigest:null,sessionId:null,timeoutMinutes:30,claims:null,reasons:[],allowedPaths:[],resultPath:null,segment:0,toolAccess:null,
   ...base,gate:role==='arc_implementer'?planGate:base.gate,supervisor:base.route==='bridge'?{pid:1,startTime:'s'}:null,nativeAgentId:base.route==='native'?(over.nativeAgentId===undefined?'agent-x':over.nativeAgentId):null});
 };
 f.edit=async(dispatchId,changes)=>fs.writeFile(path.join(dispatchDirectory(f.claudeHome),dispatchId+'.json'),JSON.stringify({...await readLease(f.claudeHome,dispatchId),...changes},null,2)+'\n');
 f.request=(role,taskId,extra={})=>prepareRoleDispatch({context:f.context(),expectedRevision:f.revision,policy,now:gateNow,...extra,
  assignment:{role,requestId:'r'+(++count),taskId,...(role==='arc_tester'?{mode:'final',finalScope:'recheck',uiSurfaces:['none']}:{})}});
 f.starts=0;
 f.start={policy,brief:'x',startSupervisor:async()=>{f.starts++;return {pid:process.pid,startTime:'fixture'};}};
 return f;
}
const seedFirst=async f=>{await f.seed('impl','arc_implementer',0,1);await f.seed('final','arc_tester',2,3);};

test('a relay reserves and first runs its recheck Tester while the native fixer runs',writerSkip,async t=>{
 const f=await gateSetup(t,{roles:{arc_tester:'codex'},limits:{total:100,concurrent:2}}),context=f.context();
 await seedFirst(f);await f.seed('fix','arc_implementer',4,5,{state:'running'});
 assert.deepEqual(codes(await f.request('arc_tester','final')),['final_scope_mismatch']);
 const pair=f.pair({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId:'fix'}),member('arc_tester',{start:'on-demand',dispatchId:null})]});
 await createPairRecord(f.userHome,pair);
 assert.deepEqual(codes(await f.request('arc_scouter','other')),['capacity_exhausted']);
 const reserved=await f.request('arc_tester','final',{pairId:PAIR_ID});
 assert.equal(reserved.decision,'allow',JSON.stringify(reserved.reasons));
 pair.members[1].dispatchId=reserved.dispatchId;
 await writePairRecord(f.userHome,pair,{generation:0,now:gateNow});
 assert.deepEqual(codes(await runBridgeDispatch({context,dispatchId:reserved.dispatchId,...f.start})),['pair_owns_dispatch']);
 const run=await runBridgeDispatch({context,dispatchId:reserved.dispatchId,pairId:PAIR_ID,...f.start});
 assert.deepEqual([run.decision,run.routeStatus,f.starts],['allow','starting',1],JSON.stringify(run.reasons));
});

test('an on-demand native recheck Tester uses the slot of its pair under the final task ID',async t=>{
 const f=await gateSetup(t,{limits:{total:100,concurrent:2}});
 await seedFirst(f);await f.seed('fix','arc_implementer',4,5,{state:'running'});
 await createPairRecord(f.userHome,f.pair({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],
  members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId:'fix'}),member('arc_tester',{route:'native',platform:'claude',start:'on-demand',dispatchId:null})]}));
 assert.deepEqual(codes(await f.request('arc_tester','elsewhere')),['capacity_exhausted']);
 const reserved=await f.request('arc_tester','final');
 assert.equal(reserved.decision,'allow',JSON.stringify(reserved.reasons));
});

for(const [kind,part,hold] of [['final-test-fix','judge','final_scope_mismatch'],['review-fix','confirmer','final_review_loop_active'],['review-observation','answerer','final_review_loop_active']]){
 test(`only the relay of a live ${kind} pair in this repository resumes its ${part}`,writerSkip,async t=>{
  const f=await gateSetup(t,{roles:{arc_tester:'codex'}}),context=f.context();
  const {dispatchId}=await f.request('arc_tester','final');
  await f.edit(dispatchId,{state:'completed',supervisor:{pid:1,startTime:'s'},sessionId:'session-1',createdAt:minute(2),updatedAt:minute(3)});
  await f.seed('impl','arc_implementer',0,1);
  if(kind!=='final-test-fix')await f.seed('review','arc_reviewer',4,5);
  await f.seed('fix','arc_implementer',6,7);
  const resume=async extra=>codes(await resumeRoleDispatch({context,dispatchId,...f.start,...extra}));
  assert.deepEqual(await resume(),[hold]);
  const template=kind==='review-observation'?watchPair():kind==='review-fix'?reviewPair():withJudge();
  const members=template.members.map(entry=>entry.role==='arc_tester'?{...entry,dispatchId}:entry);
  const pair=f.pair({kind,taskId:'FU1',rounds:template.rounds,questionScope:template.questionScope,createdAt:template.createdAt,members});
  const elsewhere={...pair,target:{...pair.target,gitCommonDir:'/elsewhere/.git'}};
  await createPairRecord(f.userHome,elsewhere);
  assert.deepEqual(await resume({pairId:PAIR_ID}),[hold]);
  await writePairRecord(f.userHome,{...pair,...passed},{generation:0,now:gateNow});
  assert.deepEqual(await resume({pairId:PAIR_ID}),[hold]);
  await writePairRecord(f.userHome,pair,{generation:0,now:gateNow});
  assert.deepEqual(await resume(),['pair_owns_dispatch']);
  assert.deepEqual(await resume({pairId:'pair-ffffffffffff'}),['pair_owns_dispatch']);
  assert.equal(f.starts,0);
  const resumed=await resumeRoleDispatch({context,dispatchId,pairId:PAIR_ID,...f.start});
  assert.deepEqual([resumed.decision,resumed.routeStatus,f.starts],['allow','starting',1],JSON.stringify(resumed.reasons));
 });
}

test('a passed final-test pair of this repository reaches the Reviewer gate until a later fix',async t=>{
 const f=await gateSetup(t);
 await seedFirst(f);await f.seed('fix','arc_implementer',4,12);await f.seed('recheck','arc_tester',6,9);
 const pair=f.pair({kind:'final-test-fix',taskId:'FU1',rounds:[fixRound],...passed,
  members:[member('arc_implementer',{route:'native',platform:'claude',dispatchId:'fix'}),member('arc_tester',{route:'native',platform:'claude',start:'on-demand',dispatchId:'recheck'})]});
 await createPairRecord(f.userHome,{...pair,target:{...pair.target,gitCommonDir:'/elsewhere/.git'},updatedAt:minute(9)});
 assert.deepEqual(codes(await f.request('arc_reviewer','final')),['final_tester_required']);
 await writePairRecord(f.userHome,pair,{generation:0,now:Date.parse(minute(9))});
 await f.seed('later','arc_implementer',10,11);
 assert.deepEqual(codes(await f.request('arc_reviewer','final')),['final_tester_required']);
 await f.edit('later',{updatedAt:minute(9)});
 const review=await f.request('arc_reviewer','final');
 assert.deepEqual([review.decision,review.finalTesterCheck.satisfiedBy],['allow','recheck'],JSON.stringify(review.reasons));
});

test('an ended review pair reaches the correction loop and the unobserved Reviewer causes',async t=>{
 const f=await gateSetup(t),ended={state:'passed',endReason:'resolved',turn:null};
 await f.seed('impl','arc_implementer',0,1);await f.seed('final','arc_tester',2,9);
 await f.seed('review','arc_reviewer',4,4,{state:'reserved',nativeAgentId:null});await f.seed('fix','arc_implementer',6,7);
 assert.deepEqual(codes(await f.request('arc_reviewer','other')),['final_tester_required']);
 await createPairRecord(f.userHome,f.pair({...reviewPair(ended),cwd:f.cwd,target:f.pair().target}));
 assert.deepEqual(codes(await f.request('arc_reviewer','other')),['final_tester_required','prior_native_lease_unobserved']);
 assert.deepEqual(codes(await f.request('arc_tester','other')),[]);
 await f.edit('review',{state:'completed',nativeAgentId:'agent-r',updatedAt:minute(5)});
 assert.deepEqual(codes(await f.request('arc_tester','another')),['final_review_loop_active']);
 const review=await f.request('arc_reviewer','other');
 assert.deepEqual(review.finalTesterCheck.correctionLoop,{reviewerDispatchId:'review',finalTesterDispatchId:'final'});
});

test('live review pair members are duplicates under the task ID of their lease or final',async t=>{
 const f=await gateSetup(t),pair=f.pair({...reviewPair(),cwd:f.cwd,target:f.pair().target});
 const duplicate=async(role,taskId)=>codes(await f.request(role,taskId)).includes('duplicate_dispatch');
 await createPairRecord(f.userHome,pair);
 for(const role of ['arc_reviewer','arc_tester'])assert.deepEqual([await duplicate(role,'final'),await duplicate(role,'FU1')],[true,false],role);
 await f.seed('review','arc_reviewer',4,5,{taskId:'final-2'});
 assert.deepEqual([await duplicate('arc_reviewer','final-2'),await duplicate('arc_reviewer','final')],[true,false]);
 await writePairRecord(f.userHome,{...pair,state:'passed',endReason:'resolved',turn:null},{generation:0,now:gateNow});
 assert.equal(await duplicate('arc_reviewer','final-2'),false);
});

const watchPair=(over={})=>pairRecord({kind:'review-observation',taskId:'final',recordMode:'pair-only',createdAt:minute(10),questionScope:{directories:[],web:false,checkIds:['K1']},
 members:[member('arc_reviewer',{part:'asker',dispatchId:'review'}),member('arc_tester',{part:'answerer',start:'resume',dispatchId:'final',gateSnapshot:{state:'completed',updatedAt:minute(3)}})],...over});
const reviewing=[...first,gateLease('review','arc_reviewer',4,5)];

test('only the relay of an observation pair resumes the final Tester during review',()=>{
 const holds=(leases,extra={})=>finalTesterResumeHolds({leases,workflowId:'wf-1',lease:first[1],...extra}).map(entry=>entry.code);
 const own=(...pairs)=>({pairs:[watchPair(),...pairs],pairId:PAIR_ID});
 assert.deepEqual(holds(reviewing),['final_review_loop_active']);
 assert.deepEqual(holds(reviewing,{pairs:[watchPair()]}),['final_review_loop_active']);
 assert.deepEqual(holds(reviewing,{pairs:[watchPair()],pairId:'pair-ffffffffffff'}),['final_review_loop_active']);
 assert.deepEqual(holds(reviewing,{pairs:[watchPair({workflowId:'wf-2'})],pairId:PAIR_ID}),['final_review_loop_active']);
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
 const request=(leases,pairs)=>finalTesterRequestHolds({leases,workflowId:'wf-1',finalScope:'recheck',pairs});
 for(const state of ['completed','failed'])for(const over of [{},{state:'passed',endReason:'submitted',turn:null},{state:'escalated',endReason:'execution_failed',turn:null}]){
  const leases=reviewing.map(lease=>lease.dispatchId==='final'?{...lease,state,updatedAt:minute(20)}:lease);
  const after=finalTesterCheckOf({leases,workflowId:'wf-1',pairs:[watchPair(over)]});
  assert.deepEqual([after.codes,after.check.satisfiedBy,after.check.correctionLoop,after.check.finalTesters],[before.codes,before.check.satisfiedBy,before.check.correctionLoop,before.check.finalTesters]);
  assert.deepEqual(request(leases,[watchPair(over)]).map(entry=>entry.code),request(reviewing,[]).map(entry=>entry.code));
 }
});

test('an observation leaves the allowed final scopes as they were',()=>{
 const results=(leases,pairs)=>[allowedFinalScopesOf({leases,workflowId:'wf-1',pairs}),
  ...['initial','shard','recheck'].map(finalScope=>finalTesterRequestHolds({leases,workflowId:'wf-1',finalScope,pairs}))];
 const reserved=gateLease('review','arc_reviewer',4,4,{state:'reserved',supervisor:null}),started=gateLease('review','arc_reviewer',4,5,{state:'running'});
 for(const reviewer of [reserved,started])for(const later of [[],[gateLease('fix','arc_implementer',6,7)]]){
  const before=results([...first,reviewer,...later],[]);
  assert.deepEqual(before[0],later.length?['recheck']:['shard']);
  const observed=state=>[first[0],{...first[1],state,updatedAt:minute(20)},reviewer,...later];
  for(const state of ['running','completed','failed','cancelled'])for(const over of [{},{state:'passed',endReason:'submitted',turn:null},{state:'escalated',endReason:'execution_failed',turn:null}])
   assert.deepEqual(results(observed(state),[watchPair(over)]),before,[reviewer.state,later.length,state,over.state].join());
 }
 // Only a pair of the same workflow says what the Tester had reached.
 assert.deepEqual(results([first[0],{...first[1],state:'failed'}],[watchPair({workflowId:'wf-2'})])[0],['initial','shard']);
});

test('a woken Tester of an observation pair takes a slot in the reservation gate',async t=>{
 const f=await gateSetup(t,{limits:{total:100,concurrent:2}}),native={route:'native',platform:'claude'};
 await f.seed('review','arc_reviewer',4,5,{state:'running'});await f.seed('final','arc_tester',2,3);
 const pair=f.pair({...watchPair(),cwd:f.cwd,target:f.pair().target}),[asker,answerer]=pair.members.map(entry=>({...entry,...native}));
 await createPairRecord(f.userHome,{...pair,members:[asker,{...answerer,attached:minute(11)}]});
 const held=await f.request('arc_scouter','other');
 assert.deepEqual([codes(held),held.blockingPairs],[['capacity_exhausted'],[{pairId:PAIR_ID,state:'open',holds:1}]]);
 await writePairRecord(f.userHome,{...pair,members:[asker,answerer]},{generation:0,now:gateNow});
 assert.equal((await f.request('arc_scouter','other')).decision,'allow');
});
