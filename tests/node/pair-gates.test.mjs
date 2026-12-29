import test from 'node:test';
import assert from 'node:assert/strict';
import {createRoutingFixture} from './role-fixtures.mjs';
import {member, pairRecord} from './pair-fixtures.mjs';
import {createPairRecord} from '../../lib/runtime/pair-store.mjs';
import {DEFAULT_POLICY} from '../../lib/runtime/role-dispatch-policy.mjs';
import {finalTesterCheckOf, prepareRoleDispatch} from '../../lib/runtime/role-routing.mjs';
import {cancelRoleDispatch, recordRoleObservation, resumeRoleDispatch, runBridgeDispatch} from '../../lib/runtime/role-bridge.mjs';
import {autoCancelStaleReserved, readLease} from '../../lib/runtime/role-dispatch-store.mjs';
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
