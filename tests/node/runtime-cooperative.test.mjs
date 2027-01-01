import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './fixtures/remove-tree.mjs';
const api=await import('../../lib/runtime/cooperative.mjs').catch(()=>({}));
const bootstrap=await import('../../lib/runtime/bootstrap.mjs').catch(()=>({}));
const schema=await import('../../lib/runtime/cooperative-schema.mjs').catch(()=>({}));
const provider=await import('../../lib/runtime/schema.mjs');
async function fixture(t){
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-cooperative-')));t.after(()=>removeTree(dir));
 const cwd=path.join(dir,'workspace'),gitCommonDir=path.join(dir,'common');await fs.mkdir(cwd);await fs.mkdir(gitCommonDir);
 const target={realpath:cwd,gitCommonDir,gitDir:gitCommonDir,head:'a'.repeat(40),branch:'main'};
 const observe=async()=>({...target});
 const input={mode:'plan',actor:{id:'operator'},selection:{messageRef:'user:target',contentHash:'sha256:'+'b'.repeat(64)}};
 const args={cwd,workflowId:'workflow',input,observe};
 const statePath=path.join(gitCommonDir,'arc/workflows/workflow/state.json');
 return {dir,cwd,target,observe,input,args,statePath};
}
const record=(id,revision,evidence={kind:'note',messageRef:'message:1',data:{text:'observed'}})=>({requestId:id,expectedRevision:revision,actor:{id:'operator'},evidence});
async function start(t){const f=await fixture(t);assert.equal(typeof bootstrap.initializeCooperativeWorkflow,'function','bootstrap service must be implemented');await bootstrap.initializeCooperativeWorkflow(f.args);return f;}

// Any absolute executable path will do; the check is only recorded here, never run.
const CHECK_EXECUTABLE=process.platform==='win32'?process.execPath:'/usr/bin/true';
async function committedWorkflow(t){
 const f=await start(t),actor={id:'operator',role:'orchestrator'};
 const readState=async()=>JSON.parse(await fs.readFile(f.statePath,'utf8'));
 const writeState=state=>fs.writeFile(f.statePath,JSON.stringify(state));
 const state=await readState(),code=path.join(f.cwd,'code.mjs');
 const task=(id,dependencies,status)=>({id,paths:[code],criteria:['works'],requiredChecks:[{executable:CHECK_EXECUTABLE,args:[],cwd:f.cwd,env:{},outputs:[]}],dependencies,approvalRef:'a1',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:state.targetVersion,status});
 state.revision=1;
 state.records.push({kind:'approval',messageRef:'a1',requestId:'approval:a1',revision:1,actor,source:'operator-attested',scopeVersion:0,targetVersion:state.targetVersion,data:{approvalVersion:1,documentVersion:1}});
 state.tasks.push(task('T1',[],'committed'),task('T2',['T1'],'pending'),task('T3',['T2'],'pending'));
 state.commits.push({taskId:'T1',commit:'c'.repeat(40),requestId:'commit1',observationSource:'local-git',source:'operator-attested',paths:['code.mjs']});
 state.checks.push({taskId:'T1',scope:'task',source:'operator-attested'});
 state.acceptances.push({taskId:'T1',scope:'task',source:'operator-attested'});
 await writeState(state);
 const runRecord=async(kind,messageRef,data)=>{
  const {revision}=await readState();
  return api.runCooperativeCommand({...f.args,readChanges:async()=>({}),command:'record',input:{requestId:kind+':'+messageRef+':'+revision,expectedRevision:revision,actor,evidence:{kind,messageRef,data}}});
 };
 return {...f,readState,writeState,runRecord};
}

test('assignment-discard changes only the intent, its assignments and its unresolved entries',async t=>{
 const f=await committedWorkflow(t),state=await f.readState(),code=path.join(f.cwd,'code.mjs');
 await fs.writeFile(code,'original bytes');
 const hash='sha256:'+'a'.repeat(64);
 state.revision=6;
 state.intents.push({requestId:'assign1',operation:'assign-agent',taskId:'T2',status:'mismatch',fingerprint:hash,correlation:'c1',paths:[code],target:state.target});
 state.results.push({requestId:'assign1',status:'mismatch',messageRef:'reply',data:{agentId:'impl-1'},source:'operator-attested'});
 state.audit.push({revision:4,intentId:'assign1'},{revision:5,intentId:'other'});
 state.unresolved.push({kind:'stale-result',requestId:'r1',intentId:'assign1',revision:3},{kind:'target-changed',revision:4},{kind:'unmatched-result',requestId:'assign1',revision:4},
  {kind:'versions-changed',revision:4},{kind:'target-changed',revision:5},{kind:'stale-result',requestId:'r2',intentId:'other',revision:5});
 await f.writeState(state);
 const data={intentId:'assign1',taskId:'T2',agentId:'impl-1',endedRef:'ended',approvalRef:'user:discard'};
 const result=await f.runRecord('assignment-discard','user-approved',data);
 assert.equal(result.decision,'allow',result.reason);
 const stored=await f.readState(),entry=stored.records.at(-1);
 assert.deepEqual(stored.unresolved,state.unresolved.map((item,index)=>index<3?{...item,resolvedBy:entry.requestId}:item));
 for(const key of ['tasks','checks','acceptances','commits','results'])assert.deepEqual(stored[key],state[key],key);
 assert.equal(await fs.readFile(code,'utf8'),'original bytes');
 const readChanges=async()=>({tasks:{T1:hash,T2:hash,T3:hash},final:hash});
 const check=await api.runCooperativeCommand({...f.args,readChanges,command:'prepare',input:{
  requestId:'test:T2',expectedRevision:stored.revision,actor:{id:'operator',role:'orchestrator'},operation:'check',taskId:'T2',
  arguments:{scope:'task',actor:{id:'impl-1',role:'tester'},descriptor:stored.tasks[1].requiredChecks[0],changeFingerprint:hash},
 }});
 assert.deepEqual(check.ruleIds,['cooperative.verification-independence']);
});

test('assignment-discard preserves a committed task and its commit',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 const intent={requestId:'assign:T1',operation:'assign-agent',taskId:'T1',status:'unknown',
  fingerprint:'sha256:'+'a'.repeat(64),correlation:'c1',paths:state.tasks[0].paths,target:state.target};
 state.intents.push(intent);
 await f.writeState(state);
 const result=await f.runRecord('assignment-discard','user-approved',{
  intentId:intent.requestId,taskId:'T1',agentId:null,endedRef:'never-started',approvalRef:'user:discard',
 });
 assert.equal(result.decision,'allow',result.reason);
 const stored=await f.readState();
 assert.equal(stored.intents.at(-1).status,'cancelled');
 assert.deepEqual(stored.tasks[0],state.tasks[0]);
 assert.deepEqual(stored.commits,state.commits);
});

test('committed task in an affected closure holds scope document and approval records',async t=>{
 const f=await committedWorkflow(t);
 const before=await f.readState(),paths=[f.cwd],versions={approvalVersion:2,documentVersion:2};
 const cases=[
  ['scope','explicit',{paths,affectedTaskIds:['T1']}],
  ['scope','implicit',{paths}],
  ['approval','explicit',{...versions,affectedTaskIds:['T1']}],
  ['approval','implicit',versions],
  ['document','explicit',{kind:'plan',path:path.join(f.cwd,'plan.md'),affectedTaskIds:['T1']}],
  ['approval','transitive',{...versions,affectedTaskIds:['T0']}],
  ['approval','commit ledger',{...versions,affectedTaskIds:['T1']}],
 ];
 for(const [kind,scenario,data] of cases){
  await t.test(kind+' '+scenario,async()=>{
   const state=structuredClone(before);
   if(scenario==='transitive'){
    state.tasks.push({...state.tasks[1],id:'T0',dependencies:[]});
    state.tasks[0].dependencies=['T0'];
   }
   if(scenario==='commit ledger')state.tasks[0].status='pending';
   await f.writeState(state);
   const result=await f.runRecord(kind,scenario,data);
   assert.equal(result.decision,'hold');
   assert.deepEqual(result.ruleIds,['cooperative.task-stale']);
   assert.equal(result.reason,'Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: T1');
   const stored=await f.readState();
   for(const key of ['tasks','checks','acceptances','commits','scopeVersion'])assert.deepEqual(stored[key],state[key],key);
   assert.equal(stored.revision,state.revision+1);
  });
 }
});

test('affected closure without committed tasks still records',async t=>{
 const f=await committedWorkflow(t),before=await f.readState();
 const result=await f.runRecord('approval','a2',{approvalVersion:2,documentVersion:2,affectedTaskIds:['T2']});
 assert.equal(result.decision,'allow',result.reason);
 const [t1,t2,t3]=(await f.readState()).tasks;
 assert.deepEqual(t1,before.tasks[0]);
 for(const task of [t2,t3]){
  assert.equal(task.status,'held');
  assert.equal(task.invalidated,true);
 }
});

test('dependent can be re-recorded under the approval that renewed its predecessor',async t=>{
 for(const scenario of ['same approval then newer approval','scope invalidation']){
  await t.test(scenario,async()=>{
   const f=await committedWorkflow(t),{tasks:[,t2,t3]}=await f.readState();
   const approval=await f.runRecord('approval','a2',{approvalVersion:2,documentVersion:2,affectedTaskIds:['T2','T3']});
   assert.equal(approval.decision,'allow',approval.reason);
   const rerecord=(task,scopeVersion=0)=>f.runRecord('acceptance-evidence','contract:'+task.id,{
    kind:'task',task:{...task,approvalRef:'a2',approvalVersion:2,documentVersion:2,scopeVersion},
   });
   const predecessor=await rerecord(t2);
   assert.equal(predecessor.decision,'allow',predecessor.reason);
   if(scenario==='same approval then newer approval'){
    const dependent=await rerecord(t3);
    assert.equal(dependent.decision,'allow',dependent.reason);
    const newer=await f.runRecord('approval','a3',{approvalVersion:3,documentVersion:3,affectedTaskIds:['T3']});
    assert.equal(newer.decision,'allow',newer.reason);
   }else{
    const renewed=(await f.readState()).tasks[2];
    assert.equal(renewed.renewableBy,'approval:a2:1');
    assert.equal(renewed.renewalFloor,2);
    const scope=await f.runRecord('scope','scope:1',{paths:[f.cwd],affectedTaskIds:['T3']});
    assert.equal(scope.decision,'allow',scope.reason);
   }
   const invalidated=(await f.readState()).tasks[2];
   assert.equal(Object.hasOwn(invalidated,'renewableBy'),false);
   assert.equal(Object.hasOwn(invalidated,'renewalFloor'),false);
   const stale=await rerecord(t3,scenario==='scope invalidation'?1:0);
   assert.equal(stale.decision,'hold');
   assert.deepEqual(stale.ruleIds,[scenario==='scope invalidation'?'cooperative.task-approval-stale':'cooperative.task-contract']);
  });
 }
});

test('stored task renewal fields are optional and validate their values when present',async t=>{
 const f=await committedWorkflow(t),state=await f.readState(),task=state.tasks[2];
 assert.equal(schema.validateCooperativeState(state),state);
 Object.assign(task,{renewableBy:'approval:a2',renewalFloor:0});
 assert.equal(schema.validateCooperativeState(state),state);
 for(const [key,value] of [['renewableBy',''],['renewableBy',null],['renewalFloor',-1],['renewalFloor',1.5]]){
  const invalid=structuredClone(state);
  invalid.tasks[2][key]=value;
  assert.throws(()=>schema.validateCooperativeState(invalid),/task contracts/);
 }
});

const invalidPlanningDepths=['bounded','Small',1,null,'',['Bounded']];
test('init rejects invalid planningDepth before writing state',async t=>{
 const f=await fixture(t);
 for(const planningDepth of invalidPlanningDepths){
  await assert.rejects(bootstrap.initializeCooperativeWorkflow({...f.args,input:{...f.input,planningDepth}}),/Cooperative schema: planning depth/);
  await assert.rejects(fs.access(f.statePath),{code:'ENOENT'});
 }
});
test('init without planningDepth stores no depth key',async t=>{
 const f=await start(t);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 assert.equal(Object.hasOwn(state,'planningDepth'),false);
});
test('init stores declared planningDepth',async t=>{
 for(const planningDepth of ['Planned','Architectural']){
  const f=await fixture(t);
  await bootstrap.initializeCooperativeWorkflow({...f.args,input:{...f.input,planningDepth}});
  const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
  assert.equal(state.planningDepth,planningDepth);
 }
});
test('non-plan init with planningDepth stays unsupported',async t=>{
 const f=await fixture(t),input={...f.input,mode:'no-plan',planningDepth:'Planned'};
 const result=await bootstrap.initializeCooperativeWorkflow({...f.args,input});
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.unsupported']);
 await assert.rejects(fs.access(f.statePath),{code:'ENOENT'});
 await assert.rejects(bootstrap.initializeCooperativeWorkflow({...f.args,input:{...input,planningDepth:'bounded'}}),/Cooperative schema: planning depth/);
 await assert.rejects(fs.access(f.statePath),{code:'ENOENT'});
});
test('stored planningDepth must be a declared depth',async t=>{
 const f=await start(t);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 assert.doesNotThrow(()=>schema.validateCooperativeState(state));
 assert.deepEqual(provider.expectedCooperativePlanningKinds(state),['plan','spec']);
 for(const planningDepth of ['Planned','Architectural','Bounded']){
  assert.doesNotThrow(()=>schema.validateCooperativeState({...structuredClone(state),planningDepth}));
 }
 for(const planningDepth of invalidPlanningDepths){
  assert.throws(()=>schema.validateCooperativeState({...structuredClone(state),planningDepth}),/Cooperative schema: planning depth/);
 }
});

test('init rejects legacy Bounded planningDepth before writing state',async t=>{
 const f=await fixture(t);
 await assert.rejects(bootstrap.initializeCooperativeWorkflow({...f.args,input:{...f.input,planningDepth:'Bounded'}}),/Cooperative schema: planning depth/);
 await assert.rejects(fs.access(f.statePath),{code:'ENOENT'});
});
test('approval record rejects only the legacy Bounded depth',async t=>{
 const f=await start(t);
 const before=await fs.readFile(f.statePath);
 const send=(revision,data)=>api.runCooperativeCommand({...f.args,command:'record',input:record('approval:'+revision,revision,{kind:'approval',messageRef:'user:approved:'+revision,data})});
 await assert.rejects(send(0,{targetPreparation:{depth:'Bounded'}}),/Cooperative schema: planning depth/);
 assert.deepEqual(await fs.readFile(f.statePath),before);
 const allowedData=['Planned','bounded','Small'].map(depth=>({targetPreparation:{depth}}));
 allowedData.push({},{targetPreparation:null});
 for(const [revision,data] of allowedData.entries()){
  assert.equal((await send(revision,data)).decision,'allow');
 }
});
test('stored legacy Bounded depth validates and reads as design and plan',async t=>{
 const f=await start(t);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 state.planningDepth='Bounded';
 assert.doesNotThrow(()=>schema.validateCooperativeState(state));
 assert.deepEqual(provider.expectedCooperativePlanningKinds(state),['design','plan']);
});
test('prepared planned design approval needs current bytes but no planner review',async t=>{
 const f=await fixture(t),actor={id:'operator',role:'orchestrator'};
 const readChanges=async()=>({final:'sha256:'+'c'.repeat(64),tasks:{},transitionSnapshot:{index:[],files:[]}});
 const args={...f.args,readChanges};
 await bootstrap.initializeCooperativeWorkflow({...args,input:{...f.input,planningDepth:'Planned'}});
 const read=async()=>JSON.parse(await fs.readFile(f.statePath,'utf8'));
 const call=async(command,input)=>api.runCooperativeCommand({...args,command,input:{actor,expectedRevision:(await read()).revision,...input}});
 const send=(kind,messageRef,data)=>call('record',{requestId:messageRef,evidence:{kind,messageRef,data}});
 const allow=async operation=>{const result=await operation;assert.equal(result.decision,'allow',result.reason);};
 const hold=async(operation,reason)=>{const result=await operation;assert.equal(result.decision,'hold');assert.equal(result.reason,reason);};
 const state=await read();
 const scope={depth:'Planned',documents:[{kind:'design',path:'design.md'},{kind:'plan',path:'plan.md'}],
  selectionRef:'user:target',kind:'branch',candidate:'feature',base:f.target.head,workflowId:'workflow',
  firstStageId:'stage',sourceTarget:state.target,sourceTargetVersion:1};
 await allow(send('approval','approved:scope',{targetPreparation:scope}));
 await allow(send('target-preparation','intent:recorded',{...scope,type:'intent',id:'intent',approvalRef:'approved:scope'}));
 const stage={document:{path:path.join(f.cwd,'plan.md'),kind:'plan',phase:'draft'},inputVersion:1,criteriaVersion:1,scopeVersion:0,targetIntentId:'intent'};
 await allow(send('approval','approved:stage',{plannerStage:stage}));
 await allow(send('planner-stage','stage:recorded',{...stage,id:'stage',approvalRef:'approved:stage',criteria:[{id:'C1',status:'open',judgmentRef:'criterion'}]}));
 await allow(call('prepare',{requestId:'first',operation:'planner-call',arguments:{stageId:'stage',kind:'initial',intent:'substantive',criterionIds:[],evidenceRefs:[]}}));
 await allow(send('planner-result','chat:result',{stageId:'stage',callRequestId:'first',status:'succeeded',
  chatDraft:{intentId:'intent',draftRef:'chat:draft',selfReviewRef:'chat:review',complete:true}}));
 await allow(send('target-preparation','checkpoint:1',{type:'checkpoint',intentId:'intent',stageId:'stage',resultRef:'chat:result',selfReviewRef:'chat:review'}));
 args.observe=async()=>({...f.target,branch:'feature'});
 await allow(send('target-preparation','transition:1',{type:'transition',intentId:'intent',checkpointRef:'checkpoint:1',
  expectedRevision:(await read()).revision,destination:{realpath:f.cwd}}));
 const contentHash='sha256:7743ce348d9284d677a185f33295b92266cc435a5b5f775029b300066d26693a';
 const [design,plan]=scope.documents.map(document=>({...document,contentHash}));
 const designFile=path.join(f.cwd,design.path);
 await fs.writeFile(designFile,'draft');
 await fs.writeFile(path.join(f.cwd,plan.path),'draft');
 const singleReason='Current reviewed destination bytes required for approval';
 const setReason='Current reviewed bytes required for every approved document';
 await allow(send('approval','design:approved',design));
 await hold(send('approval','plan:no-review',plan),singleReason);
 await hold(send('approval','set:no-review',{documents:[design,plan]}),setReason);
 await allow(send('planner-review','review:plan',{stageId:'stage',resultRef:'chat:result',full:true,complete:true,
  hash:contentHash,criteria:[{id:'C1',status:'resolved',judgmentRef:'judgment'}]}));
 await allow(send('approval','set:approved',{documents:[design,plan]}));
 await hold(send('approval','set:wrong-path',{documents:[{...design,path:'other-design.md'},plan]}),setReason);
 await fs.writeFile(designFile,'changed');
 await hold(send('approval','design:changed',design),singleReason);
 await hold(send('approval','set:changed',{documents:[design,plan]}),setReason);
});
test('status leaves stored legacy state byte-identical',async t=>{
 const f=await start(t);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 state.planningDepth='Bounded';
 const before=Buffer.from(JSON.stringify(state));
 await fs.writeFile(f.statePath,before);
 const result=await api.runCooperativeCommand({...f.args,command:'status',input:undefined});
 assert.equal(result.state.planningDepth,'Bounded');
 assert.ok(before.equals(await fs.readFile(f.statePath)));
});

test('actor role architect validates',()=>{
 const input=record('architect-note',0);
 input.actor.role='architect';
 assert.doesNotThrow(()=>schema.validateCooperativeCommand({command:'record',input}));
});
test('stored five-role state still validates',async t=>{
 const f=await start(t);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 assert.equal(schema.validateCooperativeState(state),state);
});

test('bootstrapDoesNotOverwrite: preserves existing bytes and observes target without Git mutation',async t=>{
 const f=await fixture(t);assert.equal(typeof bootstrap.initializeCooperativeWorkflow,'function','bootstrap service must be implemented');
 const result=await bootstrap.initializeCooperativeWorkflow(f.args);assert.equal(result.persisted,true);assert.equal(result.revision,0);
 const before=await fs.readFile(f.statePath,'utf8');const state=JSON.parse(before);assert.equal(state.workflowKind,'cooperative');assert.equal(state.target.realpath,f.cwd);assert.deepEqual(state.assignments,[]);assert.deepEqual(state.approvals,[]);
 await assert.rejects(bootstrap.initializeCooperativeWorkflow(f.args),/exist/i);assert.equal(await fs.readFile(f.statePath,'utf8'),before);
});
test('rejectsSymlinkAndEscapedWorkflowId: rejects every traversed symlink and non-regular state',async t=>{
 const f=await fixture(t);assert.equal(typeof bootstrap.initializeCooperativeWorkflow,'function');
 for(const workflowId of ['../escape','x/y','', 'x'.repeat(65)])await assert.rejects(bootstrap.initializeCooperativeWorkflow({...f.args,workflowId}));
 const outside=path.join(f.dir,'outside');await fs.mkdir(outside);await fs.symlink(outside,path.join(f.target.gitCommonDir,'arc'));
 await assert.rejects(bootstrap.initializeCooperativeWorkflow(f.args),/symlink|unsafe/i);assert.deepEqual(await fs.readdir(outside),[]);
});
test('sameCommonDirDifferentWorktree: a second checkout cannot read or mutate the first workflow',async t=>{
 const f=await start(t);const second=path.join(f.dir,'second');await fs.mkdir(second);const before=await fs.readFile(f.statePath,'utf8');
 const result=await api.runCooperativeCommand({...f.args,cwd:second,observe:async()=>({...f.target,realpath:second,gitDir:path.join(f.dir,'linked')}),command:'status',input:undefined});
 assert.equal(result.decision,'hold');assert.ok(result.ruleIds.includes('cooperative.target'));
 assert.equal(Object.hasOwn(result,'state'),false);assert.equal(result.persisted,false);assert.equal(await fs.readFile(f.statePath,'utf8'),before);
});
test('attestationIsNotPlatformEvent: records statements without provider identity or lifecycle completion',async t=>{
 const f=await start(t);const result=await api.runCooperativeCommand({...f.args,command:'record',input:record('r1',0,{kind:'approval',messageRef:'user:approved',data:{agentId:'claimed'}})});
 assert.equal(result.decision,'allow');assert.equal(result.coverage.provenance,'operator-attested');assert.equal(result.coverage.nativeVerified,false);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(state.records[0].source,'operator-attested');assert.deepEqual(state.acceptances,[]);assert.deepEqual(state.identities,[]);
 assert.throws(()=>provider.validateWorkflowState(state),/cooperative|provider|schema/i);
 assert.equal(schema.validateCooperativeState(state),state);
 await assert.rejects(api.runCooperativeCommand({...f.args,command:'record',input:{...record('r2',1),source:'platform-event'}}),/input|schema|field/i);
});
test('cooperative status reads a stored qa actor and record but rejects a new qa actor',async t=>{
 const f=await start(t);
 await api.runCooperativeCommand({...f.args,command:'record',input:record('historical',0)});
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 state.actors[0].actor.role='qa';
 state.records[0].actor.role='qa';
 const before=JSON.stringify(state);
 await fs.writeFile(f.statePath,before);
 const status=await api.runCooperativeCommand({...f.args,command:'status',input:undefined});
 assert.equal(status.decision,'allow');
 assert.equal(status.state.actors[0].actor.role,'qa');
 assert.equal(status.state.records[0].actor.role,'qa');
 const result=await api.runCooperativeCommand({...f.args,command:'record',input:{...record('new-legacy',1),actor:{id:'tester',role:'qa'}}});
 assert.equal(result.decision,'deny');
 assert.equal(result.reason,'legacy_role_qa');
 assert.equal(await fs.readFile(f.statePath,'utf8'),before);
});
test('cooperative write preserves stored qa values alongside a current tester audit entry',async t=>{
 const f=await start(t),state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 state.approvals.push({source:'operator-attested',scope:{operations:['qa']}});
 state.assignments.push({source:'operator-attested',operations:['qa']});
 state.audit.push({operation:'qa',actor:{id:'historical',role:'qa'}});
 await fs.writeFile(f.statePath,JSON.stringify(state));
 const result=await api.runCooperativeCommand({...f.args,command:'prepare',
  input:{requestId:'current-test',expectedRevision:0,actor:{id:'current',role:'tester'},operation:'test'}});
 assert.equal(result.persisted,true);
 const saved=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 assert.deepEqual(saved.approvals,state.approvals);
 assert.deepEqual(saved.assignments,state.assignments);
 assert.deepEqual(saved.audit.slice(0,-1),state.audit);
 assert.equal(saved.audit.at(-1).operation,'test');
 assert.equal(saved.audit.at(-1).actor.role,'tester');
});
test('requestFingerprintConflict and replay never reuse a prior successful mutation',async t=>{
 const f=await start(t);const input=record('same',0);await api.runCooperativeCommand({...f.args,command:'record',input});const before=await fs.readFile(f.statePath,'utf8');
 const replay=await api.runCooperativeCommand({...f.args,command:'record',input});assert.equal(replay.decision,'hold');assert.equal(replay.replayed,true);
 await assert.rejects(api.runCooperativeCommand({...f.args,command:'record',input:record('same',0,{kind:'note',messageRef:'changed',data:{}})}),/fingerprint.*conflict/i);
 assert.equal(await fs.readFile(f.statePath,'utf8'),before);
});
test('staleRevisionHolds: stale input never changes stored evidence',async t=>{
 const f=await start(t);await api.runCooperativeCommand({...f.args,command:'record',input:record('r',0)});const before=await fs.readFile(f.statePath,'utf8');
 const result=await api.runCooperativeCommand({...f.args,command:'record',input:record('stale',0)});assert.equal(result.decision,'hold');assert.ok(result.ruleIds.includes('cooperative.revision'));assert.equal(result.persisted,false);assert.equal(await fs.readFile(f.statePath,'utf8'),before);
 assert.deepEqual(result.ruleIds,['cooperative.revision']);
 assert.equal(result.reason,'Stale request; resend with expectedRevision 1');
});
test('storeFailureNeverEmitsAllow: lock conflicts and injected durable write failure preserve original state',async t=>{
 const f=await start(t);const before=await fs.readFile(f.statePath,'utf8');await fs.writeFile(f.statePath+'.lock','unrecovered');
 await assert.rejects(api.runCooperativeCommand({...f.args,command:'record',input:record('locked',0),lockWaitMs:0}),/exist|lock/i);assert.equal(await fs.readFile(f.statePath,'utf8'),before);await fs.unlink(f.statePath+'.lock');
 await assert.rejects(api.runCooperativeCommand({...f.args,command:'record',input:record('failed',0),storage:{rename:async()=>{throw Error('durability failure');}}}),/durability failure/);
 assert.equal(await fs.readFile(f.statePath,'utf8'),before);
});
test('unknownResultNeverAutoRetries: reconciliation preserves prior outcome and unknown execution',async t=>{
 const f=await start(t);const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));state.intents=[{requestId:'pending',status:'prepared',fingerprint:'sha256:'+'c'.repeat(64)}];state.results=[{requestId:'older',status:'failed',source:'operator-attested',data:{actual:'failure'}}];await fs.writeFile(f.statePath,JSON.stringify(state));
 const input={requestId:'recover',expectedRevision:0,actor:{id:'operator'},intentId:'pending',result:{status:'unknown',messageRef:'native:timeout',data:{actual:'unknown'}}};
 const result=await api.runCooperativeCommand({...f.args,command:'reconcile',input});assert.equal(result.decision,'hold');assert.equal(result.persisted,true);
 const after=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(after.intents[0].status,'unknown');assert.equal(after.results.length,2);assert.equal(after.results[0].data.actual,'failure');
 const replay=await api.runCooperativeCommand({...f.args,command:'reconcile',input});assert.equal(replay.decision,'hold');assert.equal(JSON.parse(await fs.readFile(f.statePath,'utf8')).results.length,2);
 await assert.rejects(api.runCooperativeCommand({...f.args,command:'reconcile',input:{...input,requestId:'cancel',expectedRevision:1,result:{status:'cancelled',messageRef:'guess',data:{}}}}),/not.executed|evidence|cancel/i);
});
test('scope changes retain versions and invalidate historical permits without completing tasks',async t=>{
 const f=await start(t);await api.runCooperativeCommand({...f.args,command:'record',input:record('scope1',0,{kind:'scope',messageRef:'scope:1',data:{paths:[path.join(f.cwd,'one')]}})});
 await api.runCooperativeCommand({...f.args,command:'record',input:record('scope2',1,{kind:'scope',messageRef:'scope:2',data:{paths:[path.join(f.cwd,'two')]}})});
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(state.scopes.length,2);assert.equal(state.scopeVersion,2);assert.ok(state.unresolved.some(c=>c.kind==='scope-changed'));assert.deepEqual(state.acceptances,[]);
});
test('unsupported modes and operations hold without inventing document obligations',async t=>{
 const f=await fixture(t);assert.equal(typeof bootstrap.initializeCooperativeWorkflow,'function');
 const unsupported=await bootstrap.initializeCooperativeWorkflow({...f.args,input:{...f.input,mode:'no-plan'}});assert.equal(unsupported.decision,'hold');assert.deepEqual(unsupported.requiredEvidence,[]);await assert.rejects(fs.access(f.statePath));
 await bootstrap.initializeCooperativeWorkflow(f.args);
 for(const command of ['prepare','result']){const result=await api.runCooperativeCommand({...f.args,command,input:{requestId:command,expectedRevision:0,actor:{id:'operator'},operation:'assign-agent'}});assert.equal(result.decision,'hold');assert.ok(result.ruleIds.includes('cooperative.unsupported'));assert.deepEqual(result.requiredEvidence,[]);}
});
test('cooperative schema rejects provider-shaped attestations instead of converting their provenance',async t=>{
 const f=await start(t);const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));state.approvals.push({id:'forged',source:'platform-event'});assert.throws(()=>schema.validateCooperativeState(state),/attestation|source|provenance/i);
});
test('reconcile retains unmatched actual results and changed HEAD without rebinding target',async t=>{
 const f=await start(t);const input={requestId:'unmatched',expectedRevision:0,actor:{id:'operator'},intentId:'missing',result:{status:'succeeded',messageRef:'native:actual',data:{actualHead:'b'.repeat(40)}}};
 const result=await api.runCooperativeCommand({...f.args,observe:async()=>({...f.target,head:'b'.repeat(40)}),command:'reconcile',input});assert.equal(result.decision,'hold');assert.equal(result.persisted,true);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(state.target.head,'a'.repeat(40));assert.equal(state.targetHistory[0].target.head,'b'.repeat(40));assert.equal(state.results.length,1,'unmatched actual result must be preserved');assert.equal(state.results[0].data.actualHead,'b'.repeat(40));assert.ok(state.unresolved.some(x=>x.kind==='unmatched-result'));
});
test('stale actual reconciliation is retained as hold without retroactive authorization',async t=>{
 const f=await start(t);await api.runCooperativeCommand({...f.args,command:'record',input:record('newer',0)});
 const stateBefore=JSON.parse(await fs.readFile(f.statePath));
 stateBefore.intents.push({requestId:'pending',status:'prepared',fingerprint:'sha256:'+'c'.repeat(64)});
 await fs.writeFile(f.statePath,JSON.stringify(stateBefore));
 const result=await api.runCooperativeCommand({...f.args,command:'reconcile',input:{requestId:'late-actual',expectedRevision:0,actor:{id:'operator'},intentId:'pending',result:{status:'mismatch',messageRef:'native:late',data:{actual:'executed after stale decision'}}}});
 assert.equal(result.decision,'hold');assert.equal(result.persisted,true);const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(state.results.length,1);assert.equal(state.results[0].data.actual,'executed after stale decision');assert.ok(state.unresolved.some(x=>x.kind==='stale-result'));
});
test('bootstrap write failure and state symlink never replace an existing file',async t=>{
 const f=await fixture(t);
 await assert.rejects(bootstrap.initializeCooperativeWorkflow({...f.args,storage:{link:async()=>{throw Error('bootstrap save failed');}}}),/bootstrap save failed/);await assert.rejects(fs.access(f.statePath));
 const actual=path.join(f.dir,'actual');await fs.writeFile(actual,'preserved');await fs.symlink(actual,f.statePath);
 await assert.rejects(bootstrap.initializeCooperativeWorkflow(f.args),/symlink|unsafe/);assert.equal(await fs.readFile(actual,'utf8'),'preserved');
});
test('cooperative evaluator exposes explicit coverage and revision without provider authority',async t=>{
 const f=await start(t);const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));const evaluator=await import('../../lib/runtime/evaluate.mjs');
 const result=evaluator.evaluateCooperative({state,request:{command:'prepare',input:{requestId:'unsupported',expectedRevision:0,actor:{id:'operator'},operation:'assign-agent'}},evidence:{target:state.target,versions:state.versions}});
 assert.equal(result.decision,'hold');assert.ok(result.coverage,'gate must expose cooperative coverage');assert.equal(result.coverage.provenance,'operator-attested');assert.equal(result.coverage.nativeVerified,false);assert.equal(result.expectedRevision,0);assert.equal(result.proposedTransition,null);
});

test('status accepts current Tester evidence for every required check of a committed task',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 const {evaluateCooperative}=await import('../../lib/runtime/evaluate.mjs');
 const [task]=state.tasks,[descriptor]=task.requiredChecks;
 const secondDescriptor={...descriptor,args:['second']};
 task.requiredChecks.push(secondDescriptor);
 const current='sha256:'+'2'.repeat(64),previous='sha256:'+'1'.repeat(64);
 state.commits[0].postCommitFingerprint=previous;
 const check={taskId:task.id,scope:'task',operation:'check',status:'passed',verdict:'proven',descriptor,
  changeFingerprint:previous,verificationActor:{id:'tester',role:'tester'},resultRef:'tester:previous',source:'operator-attested'};
 state.checks=[check];
 const status=()=>evaluateCooperative({state,request:{command:'status'},evidence:{target:state.target,versions:state.versions,changes:{tasks:{T1:current}}}});
 const withoutRecheck=status();
 assert.equal(withoutRecheck.decision,'hold');
 assert.deepEqual(withoutRecheck.ruleIds,['cooperative.verification-stale']);

 const currentCheck={...check,changeFingerprint:current,resultRef:'tester:current'};
 state.checks.push(currentCheck,{...currentCheck,descriptor:secondDescriptor,stale:true});
 assert.equal(status().decision,'hold');
 state.checks.push({...currentCheck,descriptor:secondDescriptor,verdict:'unverified'});
 assert.equal(status().decision,'hold');
 state.checks.push({...currentCheck,descriptor:secondDescriptor,resultRef:'tester:second'});
 const rechecked=status();
 assert.equal(rechecked.decision,'allow',rechecked.reason);
});

test('status accepts a committed correction only as reviewed and accepted',async t=>{
 const {evaluateCooperative}=await import('../../lib/runtime/evaluate.mjs');
 const f=await committedWorkflow(t),state=await f.readState(),digest=n=>'sha256:'+String(n).repeat(64),reviewed=digest(4);
 state.tasks=[state.tasks[0],{...state.tasks[0],id:'FU1',requiredChecks:[],dependencies:['T1'],followUp:{findingIds:['F1']}}];
 state.commits[0].postCommitFingerprint=digest(6);
 state.commits.push({...state.commits[0],taskId:'FU1',requestId:'commit2',acceptanceId:'accept2',commit:state.target.head,paths:['fix.mjs'],postCommitFingerprint:digest(7)});
 state.acceptances.push({id:'accept2',taskId:'FU1',source:'operator-attested',finalFingerprint:reviewed,descriptor:{parent:'b'.repeat(40)}});
 state.checks.push({id:'review2',scope:'final',operation:'review',status:'passed',verdict:'proven',stale:false,descriptor:{kind:'source-review',paths:[f.cwd]},
  changeFingerprint:reviewed,verificationActor:{id:'reviewer',role:'reviewer'},resultRef:'review',source:'operator-attested'});
 const changes={tasks:{T1:digest(6),FU1:digest(7)},final:digest(5),finalBeforeCommit:reviewed};
 const status=(mutate=()=>{})=>{
  const input=structuredClone({state,changes});
  mutate(input);
  return evaluateCooperative({state:input.state,request:{command:'status'},evidence:{target:input.state.target,versions:input.state.versions,changes:input.changes}});
 };
 const accepted=status();
 assert.equal(accepted.decision,'allow',accepted.reason);
 for(const [name,mutate] of Object.entries({
  'files or index changed':({changes})=>{changes.finalBeforeCommit=digest(8);},
  'no recomputed fingerprint':({changes})=>{delete changes.finalBeforeCommit;},
  'another task committed last':({state})=>{state.commits.push({...state.commits[0],requestId:'commit3',commit:state.target.head});},
  'stale review':({state})=>{state.checks.at(-1).stale=true;},
  'review did not pass':({state})=>{state.checks.at(-1).status='failed';},
  'accepted fingerprint differs from the review':({state})=>{state.acceptances.at(-1).finalFingerprint=digest(8);},
  'reviewed fingerprint differs from the acceptance':({state})=>{state.checks.at(-1).changeFingerprint=digest(8);},
  'open finding':({state})=>{state.findings.push({id:'F2',scope:'final',origin:'final-review',status:'open',source:'operator-attested'});},
 }))await t.test(name,()=>{
  const held=status(mutate);
  assert.equal(held.decision,'hold');
  assert.deepEqual(held.ruleIds,['cooperative.verification-stale']);
 });
});

async function plannerStart(t){
 const f=await start(t);f.call=async(command,input)=>api.runCooperativeCommand({...f.args,command,input});
 f.send=async(kind,data,messageRef)=>{const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));return f.call('record',{requestId:'record:'+messageRef,expectedRevision:state.revision,actor:{id:'operator',role:'orchestrator'},evidence:{kind,messageRef,data}});};
 const contract={document:{path:path.join(f.cwd,'spec.md'),kind:'spec',phase:'draft'},inputVersion:1,criteriaVersion:1,scopeVersion:0};
 await f.send('approval',{plannerStage:contract},'approved:stage');
 f.stage={id:'stage',...contract,approvalRef:'approved:stage',criteria:[{id:'C1',status:'open',judgmentRef:'criterion:1'}]};
 const registered=await f.send('planner-stage',f.stage,'stage:registered').catch(error=>({decision:'hold',error:error.message}));
 assert.equal(registered.decision,'allow',registered.error);return f;
}
async function plannerPrepare(f,id,kind='initial',extra={}){
 const s=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 return f.call('prepare',{requestId:id,expectedRevision:s.revision,actor:{id:'operator',role:'orchestrator'},operation:'planner-call',arguments:{stageId:'stage',kind,intent:'substantive',criterionIds:[],evidenceRefs:[],...extra}});
}
async function plannerArtifact(f,ref,purpose,bytes='draft',semantic){
 const filename=path.join(f.cwd,ref.replaceAll(':','-')+'.md');await fs.writeFile(filename,bytes);
 return f.send('planner-evidence',{stageId:'stage',path:filename,purpose,criterionIds:['C1'],...(semantic?{semantic}: {})},ref);
}
async function plannerResult(f,requestId,{complete=false,status='succeeded'}={}){
 await plannerArtifact(f,'draft:'+requestId,'draft','draft '+requestId);await plannerArtifact(f,'self:'+requestId,'self-review','self '+requestId);
 assert.equal((await f.send('planner-result',{stageId:'stage',callRequestId:requestId,status,artifactRef:'draft:'+requestId,selfReviewRef:'self:'+requestId},'result:'+requestId)).decision,'allow');
 return f.send('planner-review',{stageId:'stage',resultRef:'result:'+requestId,full:true,complete,criteria:[{id:'C1',status:complete?'resolved':'open',judgmentRef:'judgment:'+requestId}]},'review:'+requestId);
}
async function preparedPlans(t,{depth,documents,first,movedSource=false}){
 const f=await start(t),actor={id:'operator',role:'orchestrator'},intentId='intent',firstStageId='stage:first';
 const read=async()=>JSON.parse(await fs.readFile(f.statePath,'utf8'));
 const call=(command,input)=>api.runCooperativeCommand({...f.args,command,input});
 const send=async(kind,messageRef,data)=>call('record',{requestId:'record:'+messageRef,expectedRevision:(await read()).revision,actor,evidence:{kind,messageRef,data}});
 const allow=async result=>{
  const out=await result;
  assert.equal(out.decision,'allow',out.reason);
  return out;
 };
 const fingerprint='sha256:'+'a'.repeat(64);
 f.args.readChanges=async()=>({tasks:{},final:fingerprint,transitionSnapshot:{index:[],files:[]}});
 const intent={depth,documents,selectionRef:'user:target',kind:'branch',candidate:'feature',base:f.target.head,workflowId:'workflow',firstStageId,sourceTarget:f.target,sourceTargetVersion:1};
 await allow(send('approval','preparation:approval',{targetPreparation:intent}));
 await allow(send('target-preparation','preparation:intent',{type:'intent',id:intentId,...intent,approvalRef:'preparation:approval'}));
 const register=async(doc,id,extra={},prerequisiteRefs=[])=>{
  const contract={document:{kind:doc.kind,path:path.join(f.cwd,doc.path),phase:'draft'},inputVersion:1,criteriaVersion:1,scopeVersion:0,...extra};
  const approvalRef='approval:'+id;
  await allow(send('approval',approvalRef,{plannerStage:contract,prerequisiteRefs}));
  return send('planner-stage',id,{id,...contract,approvalRef,criteria:[{id:'C1',status:'open',judgmentRef:'criterion'}]});
 };
 const reserve=async stageId=>{
  const requestId='call:'+stageId;
  await allow(call('prepare',{requestId,expectedRevision:(await read()).revision,actor,operation:'planner-call',arguments:{stageId,kind:'initial',intent:'substantive',criterionIds:[],evidenceRefs:[]}}));
  return requestId;
 };
 const firstDocument=documents.find(doc=>doc.path===first);
 await allow(register(firstDocument,firstStageId,{targetIntentId:intentId}));
 const firstCall=await reserve(firstStageId),firstResult='result:first',selfReviewRef='self:first';
 await allow(send('planner-result',firstResult,{stageId:firstStageId,callRequestId:firstCall,status:'succeeded',chatDraft:{intentId,draftRef:'draft:first',selfReviewRef,complete:true}}));
 await allow(send('target-preparation','checkpoint',{type:'checkpoint',intentId,stageId:firstStageId,resultRef:firstResult,selfReviewRef}));
 f.args.observe=async()=>({...f.target,branch:'feature'});
 await allow(send('target-preparation','transition',{type:'transition',intentId,checkpointRef:'checkpoint',expectedRevision:(await read()).revision,destination:{realpath:f.cwd}}));
 if(movedSource){
  // The first stage remains recorded under the original checkout after a worktree move.
  const stored=await read(),source=path.join(f.dir,'source');
  stored.targetIntents[0].sourceTarget.realpath=source;
  stored.records.find(r=>r.messageRef==='preparation:approval').data.targetPreparation.sourceTarget.realpath=source;
  stored.plannerLedger.stages[0].document.path=path.join(source,first);
  await fs.writeFile(f.statePath,JSON.stringify(stored));
 }
 const approved=await Promise.all(documents.map(async doc=>{
  const filename=path.join(f.cwd,doc.path),bytes=`Reviewed ${doc.path}\n`;
  await fs.writeFile(filename,bytes);
  return {kind:doc.kind,path:filename,contentHash:'sha256:'+createHash('sha256').update(bytes).digest('hex')};
 }));
 const review=(stageId,resultRef,hash,ref)=>allow(send('planner-review',ref,{stageId,resultRef,full:true,complete:true,hash,criteria:[{id:'C1',status:'resolved',judgmentRef:'reviewed'}]}));
 const firstHash=approved[documents.indexOf(firstDocument)].contentHash,firstReview='review:first';
 await review(firstStageId,firstResult,firstHash,firstReview);
 const specDestination=()=>allow(send('target-preparation','destination:spec',{
  type:'destination',intentId,transitionRef:'transition',stageId:firstStageId,resultRef:firstResult,selfReviewRef,path:first,hash:firstHash,mode:0o100644,reviewRef:firstReview,targetVersion:2,destination:{realpath:f.cwd,path:first},
 }));
 const registerPlan=(filename,prerequisiteRefs=[])=>register({kind:'plan',path:filename},'stage:'+filename,{},prerequisiteRefs);
 const reviewPlans=async()=>{
  if(depth==='Architectural')await specDestination();
  for(const [i,doc] of documents.entries()){
   if(doc.kind!=='plan'||doc===firstDocument)continue;
   const stageId='stage:'+doc.path;
   await allow(registerPlan(doc.path,depth==='Architectural'?[firstReview]:[]));
   const callRequestId=await reserve(stageId),draftRef='draft:'+doc.path,selfReviewRef='self:'+doc.path;
   const selfPath=path.join(f.cwd,selfReviewRef.replace(':','-'));
   await fs.writeFile(selfPath,`Self-review for ${doc.path}\n`);
   await allow(send('planner-evidence',draftRef,{stageId,path:approved[i].path,purpose:'draft',criterionIds:['C1']}));
   await allow(send('planner-evidence',selfReviewRef,{stageId,path:selfPath,purpose:'self-review',criterionIds:['C1']}));
   const resultRef='result:'+doc.path;
   await allow(send('planner-result',resultRef,{stageId,callRequestId,status:'succeeded',artifactRef:draftRef,selfReviewRef}));
   await review(stageId,resultRef,approved[i].contentHash,'review:'+doc.path);
  }
 };
 return {send,documents:approved,registerPlan,reviewPlans};
}

const twoPlans=[{kind:'plan',path:'plan.md'},{kind:'plan',path:'plan-b.md'}];
test('T-2: approval binds both reviewed plans by path in either order',async t=>{
 const {send,documents,reviewPlans}=await preparedPlans(t,{depth:'Architectural',documents:[{kind:'spec',path:'spec.md'},...twoPlans],first:'spec.md'});
 await reviewPlans();
 const [spec,plan,second]=documents,extra={...second,path:path.join(path.dirname(second.path),'plan-c.md')};
 const combinedHold='Current reviewed bytes required for every approved document';
 for(const [name,data,reason] of [
  ['complete',{documents}],
  ['reordered',{documents:[second,spec,plan]}],
  ['omitted',{documents:[spec,plan]},combinedHold],
  ['extra',{documents:[...documents,extra]},combinedHold],
  ['relative duplicate',{documents:[spec,plan,{...plan,path:'plan.md'}]},combinedHold],
  ['unknown single plan',{...extra,path:'plan-c.md'},'Current reviewed destination bytes required for approval'],
  ['single second plan',{...second,path:'plan-b.md'}],
 ])await t.test(name,async()=>{
  const result=await send('approval',name,data);
  assert.equal(result.decision,reason?'hold':'allow',result.reason);
  if(reason)assert.equal(result.reason,reason);
 });
});

test('T-3: Planned approves the original first plan and a second plan at the prepared target',async t=>{
 const {send,documents,registerPlan,reviewPlans}=await preparedPlans(t,{depth:'Planned',documents:[{kind:'design',path:'design.md'},...twoPlans.toReversed()],first:'plan.md',movedSource:true});
 await reviewPlans();
 const approved=await send('approval','approval:both-plans',{documents});
 assert.equal(approved.decision,'allow',approved.reason);
 const outside=await registerPlan('plan-c.md');
 assert.equal(outside.decision,'hold');
 assert.equal(outside.reason,'Plan path must match the prepared target intent');
});

test('T-3: Architectural requires the reviewed spec destination for both plan stages',async t=>{
 const {registerPlan}=await preparedPlans(t,{depth:'Architectural',documents:[{kind:'spec',path:'spec.md'},...twoPlans],first:'spec.md'});
 for(const {path:filename} of twoPlans){
  const result=await registerPlan(filename,['review:first']);
  assert.equal(result.decision,'hold');
  assert.equal(result.reason,'Reviewed spec prerequisite is required for plan drafting');
 }
});

test('planner cooperative reserves before response and retains unknown results across restart',async t=>{
 const f=await plannerStart(t);const d=await plannerPrepare(f,'first');assert.equal(d.decision,'allow');assert.equal(d.persisted,true);assert.equal(d.coverage.nativeVerified,false);
 let s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].pending,'first');assert.equal(s.plannerLedger.stages[0].calls.length,1);
 assert.equal((await plannerPrepare(f,'duplicate')).decision,'hold');
 const unknown=await f.send('planner-result',{stageId:'stage',callRequestId:'first',status:'unknown'},'unknown:first');assert.equal(unknown.decision,'hold');
 s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].pending,'first');assert.equal(s.plannerLedger.stages[0].calls[0].status,'unknown');assert.equal((await plannerPrepare(f,'after-restart')).decision,'hold');
});
test('planner cooperative verifies bytes preserves semantic provenance and refuses incomplete acceptance',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');await plannerResult(f,'first');
 let s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].ready,false);
 assert.equal((await plannerPrepare(f,'fix','correction',{reviewRef:'review:first'})).decision,'allow');await plannerResult(f,'fix');
 const bytes='new substantive input',crypto=await import('node:crypto'),hash='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
 assert.equal((await plannerArtifact(f,'new:input','input',bytes,{meaningful:true,judgmentRef:'review:new',targetHash:hash})).decision,'allow');
 const args={reviewRef:'review:fix',criterionIds:['C1'],evidenceRefs:['new:input']};assert.equal((await plannerPrepare(f,'more','further',args)).decision,'allow');
 s=JSON.parse(await fs.readFile(f.statePath,'utf8'));const artifact=s.plannerLedger.stages[0].artifacts.find(a=>a.ref==='new:input');assert.equal(artifact.hash,hash);assert.equal(artifact.semantic.source,'operator-attested');assert.equal(artifact.verification.source,'local-bytes');assert.equal(s.plannerLedger.stages[0].ready,false);
});
test('planner non-progress denial spends neither reservation nor consolidated correction',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');await plannerResult(f,'first');
 for(const intent of ['format-only','re-expression-only','save-error-only','patch-error-only'])assert.equal((await plannerPrepare(f,'deny:'+intent,'correction',{intent,reviewRef:'review:first'})).decision,'deny');
 const s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].calls.length,1);assert.equal(s.plannerLedger.stages[0].pending,null);assert.equal(s.plannerLedger.stages[0].criteria[0].status,'open');assert.equal((await plannerPrepare(f,'real-correction','correction',{reviewRef:'review:first'})).decision,'allow');
});
test('planner existing workflows without ledger hold instead of resetting history',async t=>{
 const f=await plannerStart(t),s=JSON.parse(await fs.readFile(f.statePath,'utf8'));delete s.plannerLedger;await fs.writeFile(f.statePath,JSON.stringify(s));const d=await plannerPrepare(f,'legacy');assert.equal(d.decision,'hold');assert.match(d.reason,/ledger|history/i);assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(f.statePath,'utf8')),'plannerLedger'),false);
});

test('planner result and review cannot declare an incomplete draft ready',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');
 assert.equal((await f.send('planner-result',{stageId:'stage',callRequestId:'first',status:'succeeded'},'missing-artifacts')).decision,'hold');
 let s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].pending,'first');
 await plannerResult(f,'first');
 assert.equal((await f.send('planner-review',{stageId:'stage',resultRef:'result:first',full:true,complete:true,criteria:[{id:'C1',status:'open',judgmentRef:'still-open'}]},'incomplete:ready')).decision,'hold');
 s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].ready,false);assert.equal(s.plannerLedger.stages[0].criteria[0].status,'open');
});
test('planner artifact drift and a new ref for used bytes do not authorize further work',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');await plannerResult(f,'first');await plannerPrepare(f,'fix','correction',{reviewRef:'review:first'});await plannerResult(f,'fix');
 const crypto=await import('node:crypto'),bytes='new evidence',hash='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex'),semantic={meaningful:true,judgmentRef:'new:judgment',targetHash:hash};
 await plannerArtifact(f,'input:one','input',bytes,semantic);await fs.writeFile(path.join(f.cwd,'input-one.md'),'changed');
 const extra={reviewRef:'review:fix',criterionIds:['C1'],evidenceRefs:['input:one']};assert.equal((await plannerPrepare(f,'drift','further',extra)).decision,'hold');
 await plannerArtifact(f,'input:two','input',bytes,semantic);extra.evidenceRefs=['input:two'];assert.equal((await plannerPrepare(f,'more','further',extra)).decision,'allow');await plannerResult(f,'more');
 await plannerArtifact(f,'input:alias','input',bytes,semantic);assert.equal((await plannerPrepare(f,'repeat','further',{...extra,reviewRef:'review:more',evidenceRefs:['input:alias']})).decision,'deny');
});
test('planner plan drafting checks its spec prerequisite without requiring the future plan approval',async t=>{
 const f=await plannerStart(t),contract={document:{path:path.join(f.cwd,'plan.md'),kind:'plan',phase:'draft'},inputVersion:1,criteriaVersion:1,scopeVersion:0};
 const send=async(id,kind,data)=>{const s=JSON.parse(await fs.readFile(f.statePath,'utf8'));return api.runCooperativeCommand({...f.args,command:'record',input:record(id,s.revision,{kind,messageRef:id,data})}).catch(error=>({decision:'hold',error:error.message}));};
 // The role is an explicit cooperative attestation, never provider identity.
 const actor={id:'operator',role:'orchestrator'};
 const put=async(id,kind,data)=>{const s=JSON.parse(await fs.readFile(f.statePath,'utf8'));return api.runCooperativeCommand({...f.args,command:'record',input:{...record(id,s.revision,{kind,messageRef:id,data}),actor}});};
 await put('approve-plan-stage','approval',{plannerStage:contract});const stage={id:'plan-stage',...contract,approvalRef:'approve-plan-stage',criteria:[{id:'C1',status:'open',judgmentRef:'C1'}]};assert.equal((await put('no-prereq','planner-stage',stage)).decision,'hold');
 assert.equal((await plannerPrepare(f,'spec-call')).decision,'allow');
 assert.equal((await plannerResult(f,'spec-call',{complete:true})).decision,'allow');
 await put('approve-plan-stage-review','approval',{plannerStage:contract,prerequisiteRefs:['review:spec-call']});
 assert.equal((await put('review-only','planner-stage',{...stage,approvalRef:'approve-plan-stage-review'})).decision,'hold');
 await put('spec-approved','approval',{kind:'spec'});await put('approve-plan-stage-2','approval',{plannerStage:contract,prerequisiteRefs:['spec-approved']});stage.approvalRef='approve-plan-stage-2';assert.equal((await put('register-plan','planner-stage',stage)).decision,'allow');
 const s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal((await api.runCooperativeCommand({...f.args,command:'prepare',input:{requestId:'draft-plan',expectedRevision:s.revision,actor,operation:'planner-call',arguments:{stageId:'plan-stage',kind:'initial',intent:'substantive',criterionIds:[],evidenceRefs:[]}}})).decision,'allow');
});
test('planner new workflow and agent labels cannot reset the same recorded document stage',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');
 const second={...f.args,workflowId:'another'};await bootstrap.initializeCooperativeWorkflow(second);
 let s=JSON.parse(await fs.readFile(path.join(f.target.gitCommonDir,'arc/workflows/another/state.json'),'utf8'));
 const contract={document:f.stage.document,inputVersion:1,criteriaVersion:1,scopeVersion:0},actor={id:'operator',role:'orchestrator'};
 await api.runCooperativeCommand({...second,command:'record',input:{requestId:'approval',expectedRevision:s.revision,actor,evidence:{kind:'approval',messageRef:'other:approval',data:{plannerStage:contract}}}});
 const d=await api.runCooperativeCommand({...second,command:'record',input:{requestId:'register',expectedRevision:1,actor,evidence:{kind:'planner-stage',messageRef:'other:stage',data:{...f.stage,id:'new-id',approvalRef:'other:approval',agentId:'fresh-agent'}}}});assert.equal(d.decision,'hold');assert.match(d.reason,/history|predecessor|scope/i);
});

test('planner generic result cannot clear an unresolved reservation or make status ready',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');let s=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 await f.call('result',{requestId:'untrusted-result',expectedRevision:s.revision,actor:{id:'operator',role:'orchestrator'},intentId:'first',result:{status:'succeeded',messageRef:'generic:claim',data:{}}});
 const status=await f.call('status',undefined);assert.equal(status.decision,'hold');assert.equal(status.state.plannerLedger.stages[0].pending,'first');
 assert.deepEqual(status.ruleIds,['cooperative.unresolved']);
 assert.equal(status.reason,'Unresolved: pending planner stages: stage');
});
test('planner schema rejects orphan reservations fabricated readiness and workflow rebinding',async t=>{
 const f=await plannerStart(t),original=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 for(const mutate of [s=>s.plannerLedger.stages[0].ready=true,s=>delete s.plannerLedger.stages[0].artifacts,s=>s.plannerLedger.stages[0].ready='claimed',s=>s.plannerLedger.stages[0].workflowId='another',s=>s.plannerLedger.stages[0].calls.push({requestId:'orphan',kind:'initial',status:'reserved',evidenceHashes:[]})]){const s=structuredClone(original);mutate(s);assert.throws(()=>schema.validateCooperativeState(s),/Planner/);}
});

test('planner runtime version drift and stale revisions preserve call history without renewing authority',async t=>{
 const f=await plannerStart(t),before=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 const stale=await f.call('prepare',{requestId:'stale',expectedRevision:0,actor:{id:'operator',role:'orchestrator'},operation:'planner-call',arguments:{stageId:'stage',kind:'initial',intent:'substantive',criterionIds:[],evidenceRefs:[]}});assert.equal(stale.decision,'hold');assert.equal(await fs.readFile(f.statePath,'utf8'),JSON.stringify(before,null,2)+'\n');
 assert.deepEqual(stale.ruleIds,['cooperative.unsupported']);
 assert.equal(stale.reason,`Stale request; resend with expectedRevision ${before.revision}`);
 before.versions.runtimeHash='sha256:'+'0'.repeat(64);await fs.writeFile(f.statePath,JSON.stringify(before));const drift=await plannerPrepare(f,'drift');assert.equal(drift.decision,'hold');const after=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.deepEqual(after.versions,before.versions);assert.deepEqual(after.plannerLedger,before.plannerLedger);
});
test('planner confirmed failure can receive its consolidated correction without claiming a complete draft',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');assert.equal((await f.send('planner-result',{stageId:'stage',callRequestId:'first',status:'failed'},'failed:first')).decision,'allow');
 assert.equal((await f.send('planner-review',{stageId:'stage',resultRef:'failed:first',full:true,complete:false,criteria:[{id:'C1',status:'open',judgmentRef:'missing-draft'}]},'review:failed')).decision,'allow');assert.equal((await plannerPrepare(f,'correction','correction',{reviewRef:'review:failed'})).decision,'allow');
 assert.equal(JSON.parse(await fs.readFile(f.statePath,'utf8')).plannerLedger.stages[0].ready,false);
});
test('planner resolved criteria cannot reopen without new evidence and an explicit prior-judgment link',async t=>{
 const f=await plannerStart(t);await plannerPrepare(f,'first');await plannerResult(f,'first',{complete:true});
 const review={stageId:'stage',resultRef:'result:first',full:true,complete:false,criteria:[{id:'C1',status:'open',judgmentRef:'new-defect'}]};assert.equal((await f.send('planner-review',review,'reopen:unsupported')).decision,'hold');
 const bytes='newly observed defect',crypto=await import('node:crypto'),hash='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');await plannerArtifact(f,'defect','finding',bytes,{meaningful:true,judgmentRef:'defect:review',targetHash:hash});
 assert.equal((await f.send('planner-review',{...review,reassessments:[{criterionId:'C1',previousJudgmentRef:'judgment:first',newEvidenceRef:'defect',reasonRef:'defect:reason'}]},'reopen:linked')).decision,'allow');const s=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.equal(s.plannerLedger.stages[0].criteria[0].status,'open');assert.equal(s.plannerLedger.stages[0].ready,false);
});

for(const [field,historical]of [['policyHash','sha256:f68a446ab11ded981019d25dc29e3e737a94ef299bb4ba282f4a0089a263ce36'],['runtimeHash','sha256:6e12541f86f8941fe407749be80ba1e3a2a950f18c17eff546da982f0471b3da']])test(`HSR: prior ${field} holds without rewriting versions or Planner ledger`,async t=>{
 const f=await plannerStart(t);assert.notEqual((await bootstrap.cooperativeVersions())[field],historical);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));state.versions[field]=historical;const bytes=JSON.stringify(state,null,2)+'\n';await fs.writeFile(f.statePath,bytes);
 const result=await plannerPrepare(f,'historical');assert.equal(result.decision,'hold');assert.deepEqual(result.ruleIds,['cooperative.versions']);const after=JSON.parse(await fs.readFile(f.statePath,'utf8'));assert.deepEqual(after.versions,state.versions);assert.deepEqual(after.plannerLedger,state.plannerLedger);
});

async function revisionWorkflow(t){
 const f=await committedWorkflow(t);
 const originalPlanHash='sha256:'+'1'.repeat(64), revisedHash='sha256:'+'2'.repeat(64);
 const copyPath=path.join(f.target.gitCommonDir,'arc/handoff/workflow/plan-revisions/v2.md');
 const state=await f.readState(), approval=state.records[0], commit=state.commits[0];
 const originals=['spec','plan'].map(kind=>({
  kind,path:path.join(f.cwd,kind+'.md'),gitPath:kind+'.md',commit:f.target.head,approvalRef:'a1',
  contentHash:kind==='plan'?originalPlanHash:'sha256:'+'3'.repeat(64),
 }));
 const plan=originals[1];
 const documents=originals.map(d=>({...d,approvalRef:'a2'}));
 approval.data.documents=originals;
 commit.paths.push(plan.gitPath);
 Object.assign(commit,{acceptanceId:'acceptance:T1',postCommitFingerprint:'T1-current'});
 Object.assign(state.acceptances[0],{id:commit.acceptanceId,approval:structuredClone(approval)});
 state.intents.push({operation:'commit',requestId:commit.requestId,taskId:'T1',status:'succeeded',fingerprint:'sha256:'+'4'.repeat(64)});
 state.tasks[0].paths.push(plan.path);
 state.tasks[1].paths=[path.join(f.cwd,'other.mjs'),plan.path];
 state.tasks.pop();
 await f.writeState(state);
 const data={approvalVersion:2,documentVersion:2,documents,affectedTaskIds:['T2'],
  documentRevision:{documents:[{kind:'plan',gitPath:'plan.md',contentHash:revisedHash,copyPath}]}};
 const git={
  target:f.target,stagedPaths:[],workingPaths:[],untrackedPaths:[],
  docsCommit:{commit:f.target.head,paths:['spec.md','plan.md'],documents},
  documents:originals.map(d=>({...d,observedHash:d.contentHash,headHash:d.contentHash,
   currentHash:d.kind==='plan'?revisedHash:d.contentHash,touchingCommits:d.kind==='plan'?[commit.commit]:[],copyValid:true})),
 };
 const args={...f.args,readChanges:async()=>({tasks:{T1:'T1-current'}}),readGit:async()=>git,readCopy:async()=>({ok:true})};
 const revise=(options={})=>api.runCooperativeCommand({...args,...options.observers,command:'record',input:{
  requestId:options.requestId??'approval:a2',expectedRevision:state.revision,actor:options.actor??approval.actor,
  evidence:{kind:'approval',messageRef:options.messageRef??'a2',data:options.data??data},
 }});
 const status=(observers={})=>api.runCooperativeCommand({...args,...observers,command:'status',input:undefined});
 return {...f,state,data,git,revise,status,copyPath,revisedHash,originalPlanHash};
}

test('T-7: stored two-document workflow loads and accepts a revision',async t=>{
 const f=await fixture(t),actor={id:'operator',role:'orchestrator'},source='operator-attested';
 const originalHash='sha256:'+'1'.repeat(64),revisedHash='sha256:'+'2'.repeat(64);
 const documents=['spec','plan'].map(kind=>({kind,path:path.join(f.cwd,kind+'.md'),gitPath:kind+'.md',commit:f.target.head,approvalRef:'a1',contentHash:kind==='plan'?originalHash:'sha256:'+'3'.repeat(64)}));
 const approval={kind:'approval',messageRef:'a1',requestId:'approval:a1',revision:1,actor,source,scopeVersion:0,targetVersion:1,data:{approvalVersion:1,documentVersion:1,documents}};
 const commit={taskId:'T1',commit:'c'.repeat(40),requestId:'commit1',observationSource:'local-git',source,paths:['code.mjs','plan.md'],acceptanceId:'acceptance:T1',postCommitFingerprint:'T1-current'};
 const task=(id,filename,status,dependencies)=>({id,paths:[path.join(f.cwd,filename),documents[1].path],criteria:['works'],requiredChecks:[],dependencies,approvalRef:'a1',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,status});
 const state={
  schemaVersion:1,workflowKind:'cooperative',contractVersion:1,workflowId:'workflow',revision:1,mode:'plan',
  coverage:{provenance:source,nativeVerified:false,enforcement:'cooperative'},versions:await bootstrap.cooperativeVersions(),target:f.target,targetVersion:1,scopeVersion:0,
  actors:[{actor,source}],selections:[{...f.input.selection,actor,source,targetVersion:1}],assignments:[],identities:[],leases:[],scopes:[],approvals:[],documents:[],
  tasks:[task('T1','code.mjs','committed',[]),task('T2','other.mjs','pending',['T1'])],requests:[],
  intents:[{operation:'commit',requestId:commit.requestId,taskId:'T1',status:'succeeded',fingerprint:'sha256:'+'4'.repeat(64)}],results:[],
  checks:[{taskId:'T1',scope:'task',source}],findings:[],acceptances:[{taskId:'T1',scope:'task',source,id:commit.acceptanceId,approval}],commits:[commit],
  audit:[{command:'init',revision:0,actor,source}],unresolved:[],records:[approval],targetHistory:[],plannerLedger:{version:1,stages:[]},
 };
 await fs.mkdir(path.dirname(f.statePath),{recursive:true});
 await fs.writeFile(f.statePath,JSON.stringify(state));
 const args={...f.args,readChanges:async()=>({tasks:{T1:'T1-current'}})};
 const status=await api.runCooperativeCommand({...args,command:'status',input:undefined});
 assert.equal(status.decision,'allow',status.reason);
 for(const key of ['records','tasks','commits'])assert.deepEqual(status.state[key],state[key]);

 const revisedDocuments=documents.map(doc=>({...doc,approvalRef:'a2'}));
 const data={approvalVersion:2,documentVersion:2,documents:revisedDocuments,affectedTaskIds:['T2'],documentRevision:{documents:[{
  kind:'plan',gitPath:'plan.md',contentHash:revisedHash,copyPath:path.join(f.target.gitCommonDir,'arc/handoff/workflow/plan-revisions/v2.md'),
 }]}};
 const git={target:f.target,stagedPaths:[],workingPaths:[],untrackedPaths:[],docsCommit:{commit:f.target.head,paths:documents.map(doc=>doc.gitPath),documents:revisedDocuments},documents:documents.map(doc=>({
  ...doc,observedHash:doc.contentHash,headHash:doc.contentHash,currentHash:doc.kind==='plan'?revisedHash:doc.contentHash,touchingCommits:doc.kind==='plan'?[commit.commit]:[],copyValid:true,
 }))};
 const revised=await api.runCooperativeCommand({...args,readGit:async()=>git,readCopy:async()=>({ok:true}),command:'record',input:{
  requestId:'approval:a2',expectedRevision:state.revision,actor,evidence:{kind:'approval',messageRef:'a2',data},
 }});
 assert.equal(revised.decision,'allow',revised.reason);
});

test('assignment-end record keeps history and intent status',async t=>{
 const f=await revisionWorkflow(t),{state}=f;
 const intent={requestId:'assign:T2',operation:'assign-agent',taskId:'T2',status:'succeeded',revision:state.revision,
  correlation:'native:2',paths:[path.join(f.cwd,'other.mjs')],documents:state.records[0].data.documents,
  fingerprint:'sha256:'+'5'.repeat(64)};
 const assignment={intentId:intent.requestId,taskId:'T2',agentId:'impl-T2',status:'active',source:'operator-attested',identityVerified:false};
 state.intents.push(intent);
 state.assignments.push(assignment);
 await f.writeState(state);
 const approval=await f.revise();
 assert.equal(approval.decision,'allow',approval.reason);
 const data={intentId:'assign:T2',taskId:'T2',agentId:'impl-T2',approvalRef:'a2'};
 for(const invalid of [{...data,extra:'unexpected'},...Object.keys(data).map(key=>({...data,[key]:''}))]){
  await assert.rejects(f.runRecord('assignment-end','operator:stopped',invalid),/Cooperative schema/);
 }
 const revision=(await f.readState()).revision;
 const out=await f.runRecord('assignment-end','operator:stopped',data);
 assert.equal(out.decision,'allow',out.reason);
 assert.deepEqual(out.ruleIds,['cooperative.assignment']);
 const stored=await f.readState(), end=stored.records.at(-1);
 assert.deepEqual(stored.assignments,[{...assignment,status:'ended',ended:{
  requestId:'assignment-end:operator:stopped:'+revision,messageRef:'operator:stopped',
  approvalRef:'a2',approvalRequestId:'approval:a2',revision:revision+1,
 }}]);
 assert.deepEqual(stored.intents.at(-1),intent);
 assert.equal(end.kind,'assignment-end');
 assert.deepEqual(end.data,data);
 assert.equal(end.source,'operator-attested');
 assert.throws(()=>schema.validateCooperativeState({...stored,assignments:[{
  ...stored.assignments[0],ended:{...stored.assignments[0].ended,revision:-1},
 }]}),/Cooperative schema/);
});

test('document revision approval records and invalidates only affected tasks',async t=>{
 const f=await revisionWorkflow(t);
 let gitCalls=0;
 const out=await f.revise({observers:{readGit:async({target,documents,revisions})=>{
  gitCalls++;
  assert.deepEqual(target,f.target);
  assert.deepEqual(documents,f.data.documents);
  assert.deepEqual(revisions,[{gitPath:'plan.md',contentHash:f.revisedHash,copyPath:f.copyPath,retiredCopies:[]}]);
  return f.git;
 }}});
 assert.equal(out.decision,'allow',out.reason);
 assert.equal(gitCalls,1);
 const stored=await f.readState();
 assert.deepEqual(stored.records.at(-1).data.documentRevision,f.data.documentRevision);
 assert.equal(stored.tasks[1].status,'held');
 assert.deepEqual(stored.tasks[0],f.state.tasks[0]);
 for(const key of ['checks','acceptances','commits','intents'])assert.deepEqual(stored[key],f.state[key],key);
});

test('revision copy schema accepts design kind',async t=>{
 const f=await revisionWorkflow(t);
 const result=await f.revise();
 assert.equal(result.decision,'allow',result.reason);
 const stored=structuredClone(await f.readState());
 const [document]=stored.records.at(-1).data.documentRevision.documents;
 document.kind='design';
 assert.doesNotThrow(()=>schema.validateCooperativeState(stored));
 document.kind='code';
 assert.throws(()=>schema.validateCooperativeState(stored),/Cooperative schema: document revision/);
});

test('document revision schema errors are not stored',async t=>{
 const f=await revisionWorkflow(t);
 const cases={
  'empty documents':d=>{d.documentRevision.documents=[];},
  'extra revision field':d=>{d.documentRevision.extra=true;},
  'extra document field':d=>{d.documentRevision.documents[0].extra=true;},
  'unsupported kind':d=>{d.documentRevision.documents[0].kind='code';},
  'duplicate gitPath':d=>{d.documentRevision.documents.push({...d.documentRevision.documents[0],kind:'spec'});},
  'duplicate spec kind':d=>{
   const first=d.documentRevision.documents[0];
   first.kind='spec';
   d.documentRevision.documents.push({...first,gitPath:'other.md'});
  },
  'invalid hash':d=>{d.documentRevision.documents[0].contentHash='sha256:short';},
  'relative copy path':d=>{d.documentRevision.documents[0].copyPath='copy.md';},
  'non-normalized copy path':d=>{d.documentRevision.documents[0].copyPath=f.cwd+'/../copy.md';},
  'missing affected IDs':d=>{delete d.affectedTaskIds;},
  'missing originals':d=>{delete d.documents;},
 };
 for(const [name,mutate] of Object.entries(cases)){
  await t.test(name,async t=>{
   const f=await revisionWorkflow(t);
   const bytes=await fs.readFile(f.statePath);
   const data=structuredClone(f.data);
   mutate(data);
   await assert.rejects(f.revise({data}),/Cooperative schema: document revision/);
   assert.deepEqual(await fs.readFile(f.statePath),bytes);
  });
 }
 const saved=structuredClone(f.state);
 saved.records[0].data.documentRevision={documents:[]};
 assert.throws(()=>schema.validateCooperativeState(saved),/Cooperative schema: document revision/);
});

test('document revision holds preserve evidence',async t=>{
 const r1='Document revision requires a new Orchestrator approval statement and higher versions';
 const r2='Document revision requires the original documents of a prior approval';
 const r3='Document revision must change documents of the approved set';
 const gitException=(_,options)=>{
  options.copyCalls=0;
  options.observers={
   readGit:async()=>{throw Error('Git observation failed');},
   readCopy:async()=>{options.copyCalls++;return {ok:true};},
  };
 };
 const cases=[
  ['same message', 'cooperative.approval',r1,(f,o)=>{o.messageRef='a1';}],
  ['same versions','cooperative.approval',r1,f=>{f.data.approvalVersion=f.data.documentVersion=1;}],
  ['wrong actor','cooperative.approval',r1,(f,o)=>{o.actor={id:'worker',role:'implementer'};}],
  ['different original commit','cooperative.documents',r2,f=>{f.data.documents[1].commit='d'.repeat(40);}],
  ['approval ref mismatch','cooperative.documents',r2,f=>{f.data.documents[1].approvalRef='a1';}],
  ['docs commit observation mismatch','cooperative.documents',r2,f=>{f.git.docsCommit.commit='d'.repeat(40);}],
  ['Git exception before R1','cooperative.approval',r1,(f,o)=>{o.messageRef='a1';gitException(f,o);}],
  ['Git exception','cooperative.documents','Git observation failed',gitException],
  ['unchanged approved hash','cooperative.documents',r3,f=>{f.data.documentRevision.documents[0].contentHash=f.originalPlanHash;}],
  ['unknown revision path','cooperative.documents',r3,f=>{f.data.documentRevision.documents[0].gitPath='x.md';}],
  ['invalid copy','cooperative.documents','Approved revision copy is missing or does not match its approved hash',(f,o)=>{o.observers={readCopy:async()=>({ok:false})};}],
  ['reused copy','cooperative.documents','Approved revision copies cannot be reused for different content',async f=>{
   const previous=structuredClone(f.state.records[0]);
   previous.messageRef='previous';
   previous.requestId='approval:previous';
   previous.data.affectedTaskIds=[];
   previous.data.documents=previous.data.documents.map(d=>({...d,approvalRef:'previous'}));
   previous.data.documentRevision={documents:[{...f.data.documentRevision.documents[0],contentHash:'sha256:'+'5'.repeat(64)}]};
   f.state.records.unshift(previous);
   await f.writeState(f.state);
  }],
  ['working bytes differ','cooperative.documents','Uncommitted approved document must match the approved revision exactly',f=>{f.git.documents[1].currentHash=f.originalPlanHash;}],
  ['staged revision','cooperative.documents','Approved document revision must stay unstaged until its task commit',f=>{f.git.stagedPaths.push('plan.md');}],
 ];
 for(const [name,rule,reason,setup] of cases){
  await t.test(name,async t=>{
   const f=await revisionWorkflow(t),options={};
   await setup(f,options);
   const out=await f.revise(options);
   assert.equal(out.decision,'hold');
   assert.deepEqual(out.ruleIds,[rule]);
   assert.equal(out.reason,reason);
   const after=await f.readState();
   for(const key of ['tasks','checks','acceptances','commits','records'])assert.deepEqual(after[key],f.state[key],key);
   assert.equal(after.revision,f.state.revision+1);
   assert.equal(after.audit.length,f.state.audit.length+1);
   if(options.copyCalls!==undefined)assert.equal(options.copyCalls,0);
  });
 }
});

test('document revision checks run after committed-task and impact holds',async t=>{
 const f=await revisionWorkflow(t);
 f.state.tasks.push({...f.state.tasks[1],id:'T3',dependencies:['T2']});
 await f.writeState(f.state);
 for(const [ids,reason] of [
  [['T1'],'Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: T1'],
  [['T2'],'affectedTaskIds must include dependent tasks: T3'],
 ]){
  const state=await f.readState();
  f.state.revision=state.revision;
  const out=await f.revise({requestId:'approval:'+ids[0],data:{...f.data,affectedTaskIds:ids},observers:{readGit:async()=>assert.fail('impact must precede Git observation')}});
  assert.equal(out.decision,'hold');
  assert.deepEqual(out.ruleIds,['cooperative.task-stale']);
  assert.equal(out.reason,reason);
 }
});

test('status reports pending revisions and holds until carried',async t=>{
 const f=await revisionWorkflow(t);
 assert.equal((await f.revise()).decision,'allow');
 const stored=await f.readState();
 stored.tasks[1]=f.state.tasks[1]; // Simulate renewed readiness so pending revisions supply the hold.
 await f.writeState(stored);
 const out=await f.status();
 assert.deepEqual(out.pendingRevisions,[{kind:'plan',gitPath:'plan.md',contentHash:f.revisedHash,copyPath:f.copyPath,approvalRef:'a2',approvalRequestId:'approval:a2',affectedTaskIds:['T2']}]);
 assert.equal(out.decision,'hold');
 assert.deepEqual(out.ruleIds,['cooperative.unresolved']);
 assert.equal(out.reason,'Unresolved: pending revisions: 1');
 stored.commits[0].documents=[{gitPath:'plan.md',contentHash:f.revisedHash,approvedHash:f.revisedHash,approvalRequestId:'approval:a2'}];
 await f.writeState(stored);
 const carried=await f.status();
 assert.deepEqual(carried.pendingRevisions,[]);
 assert.equal(carried.decision,'allow');
});
test('status lists unresolved intents and entries but omits stale verification and resolved entries',async t=>{
 const f=await start(t);
 const state=JSON.parse(await fs.readFile(f.statePath,'utf8'));
 const fingerprint='sha256:'+'a'.repeat(64);
 state.intents.push(
  {requestId:'dispatch',operation:'assign-agent',status:'unknown',fingerprint},
  {requestId:'fresh',operation:'check',status:'prepared',fingerprint},
  {requestId:'old',operation:'check',status:'prepared',stale:true,fingerprint},
 );
 state.unresolved.push({kind:'unmatched-result'},{kind:'stale-result',resolvedBy:'resolution'});
 await fs.writeFile(f.statePath,JSON.stringify(state));
 const d=await api.runCooperativeCommand({...f.args,command:'status',input:undefined});
 assert.equal(d.decision,'hold');
 assert.deepEqual(d.ruleIds,['cooperative.unresolved']);
 assert.equal(d.reason,'Unresolved: dispatch (assign-agent, unknown), fresh (check, prepared); unresolved entries: 1');
});

test('status reports pending revisions when Git observation fails',async t=>{
 const f=await revisionWorkflow(t);
 assert.equal((await f.revise()).decision,'allow');
 const out=await f.status({readGit:async()=>{throw Error('Git unavailable');}});
 assert.equal(out.pendingRevisions.length,1);
 assert.equal(out.pendingRevisions[0].approvalRequestId,'approval:a2');
 assert.equal(out.decision,'hold');
 assert.deepEqual(out.ruleIds,['cooperative.verification-stale']);
});

test('status without revisions adds no field or Git query',async t=>{
 const f=await revisionWorkflow(t);
 let calls=0;
 const out=await f.status({readGit:async()=>{calls++;return f.git;}});
 assert.equal(calls,0);
 assert.equal(Object.hasOwn(out,'pendingRevisions'),false);
});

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

const versionStatus=(f,observe=f.observe)=>api.runCooperativeCommand({cwd:f.cwd,workflowId:f.args.workflowId,observe,readChanges:async()=>({}),command:'status'});
const recordVersion=(f,data,approvalRef='user:versions')=>f.runRecord('version-transition','operator:transition',{...data,approvalRef});
async function versionCommand(f,command,input,options={}){
 const {revision}=await f.readState();
 return api.runCooperativeCommand({...f.args,readChanges:async()=>({}),...options,command,input:{
  requestId:'versions:'+revision,expectedRevision:revision,actor:{id:'operator',role:'orchestrator'},...input,
 }});
}

async function legacyFingerprintWorkflow(t,mutate=()=>{}){
 const {fingerprintRequest}=await import('../../lib/runtime/store.mjs');
 const {taskFingerprint}=await import('../../lib/runtime/verification.mjs');
 const f=await committedWorkflow(t),versions=await driftVersions(f,['runtimeHash']),state=await f.readState();
 const code=path.join(f.cwd,'code.mjs'),gone=path.join(f.cwd,'gone.mjs');
 const snapshot={scope:'task',taskId:'T1',target:Object.fromEntries(Object.entries(state.target).filter(([key])=>key!=='head')),paths:[code,gone],
  index:[{path:code,entry:`100644 ${'d'.repeat(40)} 0\tcode.mjs`}],
  rows:[{path:code,mode:0o644,hash:'sha256:'+'e'.repeat(64)},{path:gone,deleted:true}]};
 const legacy=fingerprintRequest(snapshot),current=taskFingerprint(snapshot);
 assert.notEqual(legacy,current);
 Object.assign(state.commits[0],{fingerprint:legacy,postCommitFingerprint:legacy,snapshot});
 mutate(state.commits[0],{current,taskFingerprint,fingerprintRequest});
 await f.writeState(state);
 const before=await f.readState(),recorded=await recordVersion(f,versions);
 assert.equal(recorded.decision,'allow',recorded.reason);
 const readChanges=T1=>async()=>({tasks:{T1},final:'sha256:'+'f'.repeat(64)});
 const status=T1=>api.runCooperativeCommand({cwd:f.cwd,workflowId:f.args.workflowId,observe:f.observe,readChanges:readChanges(T1),command:'status'});
 return {...f,before,after:await f.readState(),snapshot,legacy,current,status,readChanges};
}
const otherFingerprint='sha256:'+'9'.repeat(64);

test('version transition converts a committed task fingerprint from its own snapshot',async t=>{
 const f=await legacyFingerprintWorkflow(t),[commit]=f.after.commits;
 assert.equal(f.after.versions.runtime,'cooperative-9');
 assert.equal(commit.postCommitFingerprint,f.current);
 assert.equal(commit.fingerprint,f.legacy);
 assert.deepEqual(commit.snapshot,f.snapshot);
 assert.deepEqual(commit.snapshotConnections,[{commit:commit.commit,requestId:f.after.versionHistory.at(-1).requestId,snapshot:f.snapshot,fingerprint:f.current}]);
 assert.deepEqual(f.after.checks,f.before.checks);
 const unchanged=await f.status(f.current);
 assert.equal(unchanged.decision,'allow',unchanged.reason);
 assert.deepEqual((await f.status(otherFingerprint)).ruleIds,['cooperative.verification-stale']);
});
test('version transition converts from the latest connected snapshot',async t=>{
 let latest;
 const f=await legacyFingerprintWorkflow(t,(commit,{fingerprintRequest})=>{
  latest={...structuredClone(commit.snapshot),rows:commit.snapshot.rows.slice(0,1)};
  const fingerprint=fingerprintRequest(latest);
  commit.snapshotConnections=[{commit:'d'.repeat(40),requestId:'commit2',snapshot:latest,fingerprint}];
  commit.postCommitFingerprint=fingerprint;
 });
 const [commit]=f.after.commits;
 assert.equal(commit.snapshotConnections.length,2);
 assert.deepEqual(commit.snapshotConnections[1].snapshot,latest);
 assert.equal(commit.postCommitFingerprint,commit.snapshotConnections[1].fingerprint);
});
for(const [name,mutate] of Object.entries({
 'no snapshot':commit=>{delete commit.snapshot;},
 'snapshot does not match the fingerprint':commit=>{commit.postCommitFingerprint=otherFingerprint;},
 'already current':(commit,{current})=>{commit.postCommitFingerprint=current;},
}))test(`version transition keeps the commit record (${name})`,async t=>{
 const f=await legacyFingerprintWorkflow(t,mutate);
 assert.deepEqual(f.after.commits,f.before.commits);
});
test('a Tester recheck releases a committed task that could not be converted',async t=>{
 const f=await legacyFingerprintWorkflow(t,commit=>{delete commit.snapshot;}),now=otherFingerprint;
 assert.deepEqual((await f.status(now)).ruleIds,['cooperative.verification-stale']);
 const data={scope:'task',actor:{id:'tester:again',role:'tester'},descriptor:f.after.tasks[0].requiredChecks[0],changeFingerprint:now};
 const options={readChanges:f.readChanges(now)};
 const {revision}=await f.readState();
 const prepared=await versionCommand(f,'prepare',{operation:'check',taskId:'T1',arguments:data},options);
 assert.equal(prepared.decision,'allow',prepared.reason);
 const recorded=await versionCommand(f,'result',{intentId:'versions:'+revision,result:{status:'succeeded',messageRef:'tester:again',data:{...data,taskId:'T1',verdict:'proven'}}},options);
 assert.equal(recorded.decision,'allow',recorded.reason);
 const released=await f.status(now);
 assert.equal(released.decision,'allow',released.reason);
});

test('version transition accepts changed policy and runtime hashes',async t=>{
 for(const keys of [['policyHash'],['runtimeHash'],['policyHash','runtimeHash']]){
  const f=await committedWorkflow(t),versions=await driftVersions(f,keys),before=await f.readState();
  const status=await versionStatus(f);
  assert.equal(status.decision,'hold');
  assert.deepEqual(status.ruleIds,['cooperative.versions']);
  assert.deepEqual(status.versionChange,{...versions,blockers:[]});
  assert.deepEqual(status.nextActions,['record-version-transition']);
  const note=await f.runRecord('note','operator:note',{text:'observed'});
  assert.equal(note.decision,'hold');
  assert.deepEqual(note.ruleIds,['cooperative.versions']);
  const result=await recordVersion(f,versions);
  assert.equal(result.decision,'allow',result.reason);
  const stored=await f.readState();
  assert.deepEqual(stored.versions,versions.to);
  assert.deepEqual(stored.tasks[0],before.tasks[0]);
  for(const key of ['checks','acceptances','commits'])assert.deepEqual(stored[key],before[key],key);
 }
});

test('target drift holds before the version transition',async t=>{
 const f=await committedWorkflow(t),versions=await driftVersions(f,['runtimeHash']);
 const transition={evidence:{kind:'version-transition',messageRef:'operator:transition',data:{...versions,approvalRef:'user:versions'}}};
 const drifted=await versionStatus(f,async()=>({...f.target,head:'c'.repeat(40)}));
 assert.deepEqual(drifted.ruleIds,['cooperative.target']);
 const result=await versionCommand(f,'record',transition,{observe:async()=>({...f.target,head:'c'.repeat(40)})});
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.target']);
 assert.deepEqual((await f.readState()).versions,versions.from);
 const wrong=await recordVersion(f,{...versions,from:versions.to});
 assert.equal(wrong.decision,'hold');
 assert.equal(wrong.reason,'Exact recorded and observed versions required');
 assert.deepEqual((await f.readState()).versions,versions.from);
 const state=await f.readState();
 state.versions.runtime='cooperative-8';
 await f.writeState(state);
 const incompatible=await recordVersion(f,{...versions,from:state.versions});
 assert.equal(incompatible.decision,'hold');
 assert.deepEqual(incompatible.versionChange.blockers,[{code:'incompatible-version',ids:[]}]);
 assert.deepEqual((await f.readState()).versions,state.versions);
});

test('second transition needs a new approval',async t=>{
 const f=await committedWorkflow(t),versions=await driftVersions(f,['policyHash']);
 const first=await recordVersion(f,versions);
 assert.equal(first.decision,'allow',first.reason);
 const state=await f.readState(),hash='sha256:'+'2'.repeat(64);
 state.versions.runtimeHash=hash;
 state.versionHistory.at(-1).to.runtimeHash=hash;
 await f.writeState(state);
 const second={from:state.versions,to:versions.to};
 const reused=await recordVersion(f,second);
 assert.equal(reused.decision,'hold');
 assert.equal(reused.reason,'A new user approval is required for each version transition');
 const approved=await recordVersion(f,second,'user:versions:second');
 assert.equal(approved.decision,'allow',approved.reason);
 const stored=await f.readState();
 assert.equal(stored.versionHistory.length,2);
 assert.deepEqual(stored.versionHistory[0].to,stored.versionHistory[1].from);
 assert.deepEqual(stored.versionHistory[1].to,stored.versions);
});

test('an unexecuted commit recorded as failed unblocks the transition',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 state.tasks[1].status='accepted';
 state.intents.push({requestId:'commit:T2',operation:'commit',taskId:'T2',status:'prepared',fingerprint:'sha256:'+'a'.repeat(64)});
 await f.writeState(state);
 const versions=await driftVersions(f,['runtimeHash']);
 const held=await recordVersion(f,versions);
 assert.equal(held.decision,'hold');
 assert.deepEqual(held.versionChange.blockers,[{code:'unresolved-commit',ids:['commit:T2']}]);
 const failed=await versionCommand(f,'result',{intentId:'commit:T2',result:{status:'failed',messageRef:'operator:not-executed',data:{}}},
  {readCommitGit:async()=>({target:f.target})});
 assert.equal(failed.decision,'hold');
 assert.equal((await f.readState()).intents.at(-1).status,'failed');
 const moved=await recordVersion(f,versions);
 assert.equal(moved.decision,'allow',moved.reason);
 const stored=await f.readState();
 assert.equal(stored.tasks[1].status,'pending');
 assert.equal(stored.unresolved.find(u=>u.kind==='versions-changed').resolvedBy,moved.requestId);
});

test('a mismatched assignment can succeed after the transition',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 state.intents.push({requestId:'assign:T2',operation:'assign-agent',taskId:'T2',status:'mismatch',
  fingerprint:'sha256:'+'a'.repeat(64),correlation:'c1',paths:state.tasks[1].paths,target:state.target});
 await f.writeState(state);
 const moved=await recordVersion(f,await driftVersions(f,['runtimeHash']));
 assert.equal(moved.decision,'allow',moved.reason);
 const result=await versionCommand(f,'reconcile',{intentId:'assign:T2',result:{
  status:'succeeded',messageRef:'operator:assigned',data:{correlation:'c1',taskId:'T2',agentId:'impl-2'},
 }});
 assert.equal(result.decision,'allow',result.reason);
 assert.equal((await f.readState()).intents.at(-1).status,'succeeded');
});

test('late result of a pre-transition check stays stale',async t=>{
 const f=await committedWorkflow(t),state=await f.readState(),taskId='T2';
 const descriptor=state.tasks[1].requiredChecks[0],changeFingerprint='sha256:'+'a'.repeat(64);
 const actor={id:'tester2',role:'tester'},scope='task';
 const options={readChanges:async()=>({tasks:{T1:changeFingerprint,T2:changeFingerprint},final:changeFingerprint})};
 const prepare=()=>versionCommand(f,'prepare',{operation:'check',taskId,arguments:{scope,actor,descriptor,changeFingerprint}},options);
 const complete=intentId=>versionCommand(f,'result',{intentId,result:{status:'succeeded',messageRef:'tester:passed',
  data:{scope,taskId,actor,descriptor,changeFingerprint,verdict:'proven'},
 }},options);
 const check=await prepare();
 assert.equal(check.decision,'allow',check.reason);
 const moved=await recordVersion(f,await driftVersions(f,['runtimeHash']));
 assert.equal(moved.decision,'allow',moved.reason);
 await complete(check.requestId);
 const stale=(await f.readState()).checks.at(-1);
 assert.equal(stale.stale,true);
 assert.notEqual(stale.status,'passed');
 const fresh=await prepare();
 assert.equal(fresh.decision,'allow',fresh.reason);
 const passed=await complete(fresh.requestId);
 assert.equal(passed.decision,'allow',passed.reason);
 assert.equal((await f.readState()).checks.at(-1).status,'passed');
});

test('state with follow-up task and finalFingerprint acceptance validates',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 state.tasks.push({...state.tasks[1],id:'FU1',requiredChecks:[],followUp:{findingIds:['F1']}});
 state.acceptances.push({taskId:'FU1',source:'operator-attested',finalFingerprint:'sha256:'+'a'.repeat(64)});
 assert.doesNotThrow(()=>schema.validateCooperativeState(state));
});

test('malformed followUp or finalFingerprint fails',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 for(const followUp of [{findingIds:[]},{findingIds:['F1'],other:true},{findingIds:['F1','F1']},{findingIds:[1]}]){
  const tasks=[...state.tasks,{...state.tasks[1],id:'FU1',requiredChecks:[],followUp}];
  assert.throws(()=>schema.validateCooperativeState({...state,tasks}),/task contracts/);
 }
 const acceptances=[...state.acceptances,{taskId:'FU1',source:'operator-attested',finalFingerprint:'x'}];
 assert.throws(()=>schema.validateCooperativeState({...state,acceptances}),/acceptance final fingerprint/);
});

test('state without follow-up fields still validates',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 assert.doesNotThrow(()=>schema.validateCooperativeState(state));
});

async function unrevisedDocumentsWorkflow(t){
 const f=await committedWorkflow(t),state=await f.readState(),approval=state.records[0];
 const hash='sha256:'+'a'.repeat(64);
 const documents=['spec','plan'].map(kind=>({
  kind,path:path.join(f.cwd,kind+'.md'),gitPath:kind+'.md',commit:f.target.head,contentHash:hash,approvalRef:approval.messageRef,
 }));
 approval.data.documents=documents;
 const task=state.tasks[1];
 state.tasks=[task];
 state.checks=[{id:'tester',scope:'task',taskId:task.id,operation:'check',status:'passed',
  descriptor:task.requiredChecks[0],changeFingerprint:hash,verificationActor:{id:'tester',role:'tester'},
  resultRef:'tester:passed',verdict:'proven',source:'operator-attested'}];
 state.acceptances=[];
 state.commits=[];
 task.dependencies=[];
 await f.writeState(state);
 const run=(command,input,observers={})=>api.runCooperativeCommand({...f.args,command,input,
  readChanges:async()=>({tasks:{[task.id]:hash}}),...observers,
 });
 const prepare=async(operation,args,readCommitGit)=>{
  const {revision}=await f.readState();
  return run('prepare',{requestId:operation+':'+revision,expectedRevision:revision,actor:approval.actor,
   taskId:task.id,operation,arguments:args,
  },{readCommitGit});
 };
 const accept=(readCommitGit)=>prepare('accept',{
  messageRef:'operator:accepted',criteria:task.criteria,checkIds:['tester'],findingIds:[],changeFingerprint:hash,
 },readCommitGit);
 const git={target:f.target,indexTree:'b'.repeat(40),stagedFingerprint:hash,
  stagedPaths:['code.mjs'],workingPaths:[],untrackedPaths:[],
 };
 return {...f,task,documents,approval,run,prepare,accept,git};
}

test('accept and commit prepare pass approved documents to commit git evidence without revisions',async t=>{
 const f=await unrevisedDocumentsWorkflow(t),calls=[];
 const readCommitGit=async args=>{calls.push(args);return f.git;};
 const accepted=await f.accept(readCommitGit);
 assert.equal(accepted.decision,'allow',accepted.reason);
 const prepared=await f.prepare('commit',{acceptanceId:accepted.requestId},readCommitGit);
 assert.equal(prepared.decision,'allow',prepared.reason);
 assert.equal(calls.length,2);
 for(const {documents} of calls)assert.deepEqual(documents,[
  {gitPath:'spec.md',commit:f.target.head,approvedHash:f.documents[0].contentHash,
   originalHash:f.documents[0].contentHash,copyPath:null,retiredCopies:[]},
  {gitPath:'plan.md',commit:f.target.head,approvedHash:f.documents[1].contentHash,
   originalHash:f.documents[1].contentHash,copyPath:null,retiredCopies:[]},
 ]);
});

test('accept prepare holds when commit git evidence with documents fails',async t=>{
 const f=await unrevisedDocumentsWorkflow(t);
 const result=await f.accept(async ({documents})=>{
  if(documents?.length)throw Error('Approved document commit could not be read');
  return f.git;
 });
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.git-evidence']);
 assert.equal(result.reason,'Approved document commit could not be read');
});

test('stored task without document paths loads and progresses',async t=>{
 const f=await unrevisedDocumentsWorkflow(t);
 const status=await f.run('status');
 assert.equal(status.decision,'allow',status.reason);
 assert.deepEqual(status.state.tasks[0].paths,[path.join(f.cwd,'code.mjs')]);
 const accepted=await f.accept(async()=>f.git);
 assert.equal(accepted.decision,'allow',accepted.reason);
});

for(const outsideCode of [false,true])test(outsideCode
 ?'scope-changed marker stays unresolved when a non-document path falls outside scope'
 :'scope-changed marker resolves when only approved document paths fall outside scope',async t=>{
 const f=await unrevisedDocumentsWorkflow(t);
 const scope=await f.runRecord('scope','scope:code',{paths:f.task.paths,affectedTaskIds:[f.task.id]});
 assert.equal(scope.decision,'allow',scope.reason);
 const state=await f.readState();
 state.records.push({...f.approval,revision:++state.revision,scopeVersion:state.scopeVersion,
  messageRef:'renewed',requestId:'approval:renewed',data:{approvalVersion:2,documentVersion:2,
   documents:f.documents.map(d=>({...d,approvalRef:'renewed'}))},
 });
 await f.writeState(state);
 const documents=state.records.at(-1).data.documents;
 const task={...f.task,scopeVersion:state.scopeVersion,approvalRef:'renewed',approvalVersion:2,documentVersion:2,
  paths:[...f.task.paths,...documents.map(d=>d.path),...(outsideCode?[path.join(f.cwd,'other.mjs')]:[])],
 };
 const requestId='task:renewed';
 const result=await f.run('record',{requestId,expectedRevision:state.revision,actor:f.approval.actor,
  evidence:{kind:'acceptance-evidence',messageRef:requestId,data:{kind:'task',task}},
 },{readGit:async()=>({...f.git,stagedPaths:[],docsCommit:{commit:f.target.head,documents,paths:documents.map(d=>d.gitPath)},
  documents:documents.map(d=>({...d,observedHash:d.contentHash,currentHash:d.contentHash,headHash:d.contentHash})),
 })});
 assert.equal(result.decision,'allow',result.reason);
 const marker=(await f.readState()).unresolved.find(u=>u.kind==='scope-changed');
 assert.equal(marker.resolvedBy,outsideCode?undefined:requestId);
});

for(const command of ['result','reconcile'])test(`${command} leaves state byte-identical for R1, R2 and R3`,async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 const statement={status:'succeeded',messageRef:'original',data:{first:1,second:2}};
 state.intents.push({requestId:'checked',operation:'check',status:'succeeded',fingerprint:'sha256:'+'c'.repeat(64)});
 state.results.push({...statement,requestId:'checked',recordRequestId:'original-record',source:'operator-attested'});
 await f.writeState(state);
 const before=await fs.readFile(f.statePath);
 const verify=async(input,decision,rule,reason)=>{
  const out=await versionCommand(f,command,{result:{...statement,messageRef:'duplicate',data:{second:2,first:1}},...input});
  assert.equal(out.decision,decision);
  assert.deepEqual(out.ruleIds,['cooperative.'+rule]);
  assert.equal(out.reason,reason);
  assert.deepEqual(await fs.readFile(f.statePath),before);
  return out;
 };
 await verify({intentId:'missing'},'hold','result-intent','No intent missing in this workflow; use the requestId of its prepare request as intentId. Nothing was recorded');
 await verify({intentId:'checked',actor:{id:'tester',role:'tester'}},'hold','result-actor','A check result must be submitted with actor.role "orchestrator"; put the Tester or Reviewer only in result.data.actor. Nothing was recorded');
 const duplicate=await verify({intentId:'checked',expectedRevision:0},'allow','result-recorded','Intent checked already has this result; nothing was recorded');
 assert.deepEqual(duplicate.recordedResult,{recordRequestId:'original-record',messageRef:'original'});
 const changed=await versionCommand(f,command,{intentId:'checked',result:{...statement,data:{first:3,second:2}}});
 assert.equal(changed.persisted,true);
 assert.equal((await f.readState()).unresolved.at(-1).kind,'unmatched-result');
 for(const operation of ['commit','assign-agent']){
  const next=await f.readState(),intentId=operation+':finished';
  next.intents.push({requestId:intentId,operation,status:'succeeded',fingerprint:'sha256:'+'c'.repeat(64)});
  next.results.push({...statement,requestId:intentId,recordRequestId:'original:'+operation,source:'operator-attested'});
  await f.writeState(next);
  const tester={id:'tester',role:'tester'},orchestrator={id:'operator',role:'orchestrator'};
  if(operation==='commit'){
   const before=await fs.readFile(f.statePath);
   const out=await versionCommand(f,command,{intentId,actor:orchestrator,result:statement});
   assert.equal(out.decision,'allow');
   assert.deepEqual(out.ruleIds,['cooperative.result-recorded']);
   assert.equal((await f.readState()).results.length,next.results.length);
   assert.deepEqual(await fs.readFile(f.statePath),before);
  }
  for(const actor of operation==='commit'?[tester]:[tester,orchestrator]){
   const before=await f.readState();
   const out=await versionCommand(f,command,{intentId,actor,result:statement});
   assert.equal(out.persisted,true);
   assert.ok(!out.ruleIds.some(id=>['cooperative.result-actor','cooperative.result-recorded'].includes(id)));
   assert.equal((await f.readState()).results.length,before.results.length+1);
  }
 }
});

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

test('identical failed commit result records nothing',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 state.tasks[1].status='accepted';
 const intentId='commit:T2';
 state.intents.push({requestId:intentId,operation:'commit',taskId:'T2',status:'prepared',fingerprint:'sha256:'+'a'.repeat(64)});
 await f.writeState(state);
 const result={status:'failed',messageRef:'operator:not-executed',data:{}};
 const options={readCommitGit:async()=>({target:f.target})};
 const failed=await versionCommand(f,'result',{intentId,result},options);
 assert.equal(failed.decision,'hold');
 assert.equal((await f.readState()).intents.at(-1).status,'failed');
 const settled=await fs.readFile(f.statePath);
 const repeated=await versionCommand(f,'result',{intentId,result},options);
 assert.equal(repeated.decision,'allow');
 assert.deepEqual(repeated.ruleIds,['cooperative.result-recorded']);
 assert.deepEqual(await fs.readFile(f.statePath),settled);
});

test('repeated conflicting check results are recorded as unmatched results',async t=>{
 const f=await committedWorkflow(t),state=await f.readState(),taskId='T2';
 const descriptor=state.tasks[1].requiredChecks[0],changeFingerprint='sha256:'+'a'.repeat(64);
 const actor={id:'tester2',role:'tester'},scope='task';
 const options={readChanges:async()=>({tasks:{T2:changeFingerprint},final:changeFingerprint})};
 const check=await versionCommand(f,'prepare',{operation:'check',taskId,arguments:{scope,actor,descriptor,changeFingerprint}},options);
 assert.equal(check.decision,'allow',check.reason);
 const intentId=check.requestId;
 const original={status:'succeeded',messageRef:'tester:passed',data:{scope,taskId,actor,descriptor,changeFingerprint,verdict:'proven'}};
 const submit=result=>versionCommand(f,'result',{intentId,result},options);
 const completed=await submit(original);
 assert.equal(completed.decision,'allow',completed.reason);
 const concluded=await f.readState();
 assert.equal(concluded.intents.find(intent=>intent.requestId===intentId).status,'succeeded');
 assert.equal(concluded.checks.at(-1).verdict,'proven');
 const unmatched=state=>state.unresolved.filter(entry=>entry.kind==='unmatched-result'&&entry.requestId===intentId);
 assert.equal(unmatched(concluded).length,0);
 const bytes=await fs.readFile(f.statePath);
 const duplicate=await submit(original);
 assert.equal(duplicate.decision,'allow',duplicate.reason);
 assert.deepEqual(duplicate.ruleIds,['cooperative.result-recorded']);
 assert.deepEqual(await fs.readFile(f.statePath),bytes);

 const conflict={...original,messageRef:'tester:unmet',data:{...original.data,verdict:'unmet'}};
 const first=await submit(conflict);
 assert.equal(first.persisted,true);
 const before=await f.readState();
 assert.equal(unmatched(before).length,1);
 const repeated=await submit(conflict);
 assert.ok(!repeated.ruleIds.includes('cooperative.result-recorded'),repeated.reason);
 assert.equal(repeated.persisted,true);
 const after=await f.readState();
 assert.equal(after.results.length,before.results.length+1);
 assert.equal(unmatched(after).length,unmatched(before).length+1);
});

test('unresolved disposition validates every entry and keeps actual result history',async t=>{
 const f=await committedWorkflow(t),state=await f.readState();
 const first={intentId:'checked',revision:1},second={intentId:'other',revision:1};
 for(const {intentId,revision} of [first,second]){
  state.intents.push({requestId:intentId,operation:'check',status:'succeeded',fingerprint:'sha256:'+'c'.repeat(64)});
  state.unresolved.push({kind:'unmatched-result',requestId:intentId,revision});
 }
 state.results.push({requestId:'checked',recordRequestId:'old-result',status:'succeeded',messageRef:'observed',data:{},source:'operator-attested'});
 await f.writeState(state);
 const data={approvalRef:'user:dispose',entries:[first]};
 const dispose=(data,extra={})=>versionCommand(f,'record',{evidence:{kind:'unresolved-disposition',messageRef:'disposition',data},...extra});
 const hold=async(reason,data,extra)=>{
  const out=await dispose(data,extra);
  assert.deepEqual(out.ruleIds,['cooperative.unresolved-disposition']);
  assert.equal(out.reason,reason);
  assert.deepEqual((await f.readState()).unresolved,state.unresolved);
 };
 await hold('Orchestrator records the disposition',data,{actor:{id:'tester',role:'tester'}});
 await hold('No unresolved unmatched-result for intent other at revision 2',{...data,entries:[first,{...second,revision:2}]});
 state.intents[0].status='prepared';
 await f.writeState(state);
 await hold('Intent checked is missing or not finished; record its actual result first',data);
 state.intents[0].status='succeeded';
 await f.writeState(state);
 for(const invalid of [{...data,extra:true},{...data,entries:[]},{...data,entries:[first,first]}]){
  const before=await fs.readFile(f.statePath);
  await assert.rejects(dispose(invalid),/disposition/i);
  assert.deepEqual(await fs.readFile(f.statePath),before);
 }
 const moved=await recordVersion(f,await driftVersions(f,['runtimeHash']));
 assert.equal(moved.decision,'allow',moved.reason);
 const out=await dispose(data);
 assert.equal(out.decision,'allow',out.reason);
 const stored=(await versionStatus(f)).state;
 assert.deepEqual(stored.results,state.results);
 assert.deepEqual(stored.unresolved,[{...state.unresolved[0],resolvedBy:out.requestId,disposition:{approvalRef:data.approvalRef,messageRef:'disposition'}},state.unresolved[1]]);
 const reuse=await dispose({...data,entries:[second]});
 assert.deepEqual(reuse.ruleIds,['cooperative.unresolved-disposition']);
 assert.equal(reuse.reason,'A new user approval is required for each disposition');
 assert.deepEqual((await f.readState()).unresolved,stored.unresolved);
});

test('status tolerates changed final fingerprint after final Tester follow-up commit but holds for open findings',async t=>{
 const f=await committedWorkflow(t),state=await f.readState(),current='sha256:'+'a'.repeat(64);
 state.tasks=state.tasks.slice(0,1);
 state.commits[0].postCommitFingerprint=current;
 state.checks=[{id:'recheck',scope:'final',descriptor:{kind:'final-test',finalScope:'recheck'},changeFingerprint:'sha256:'+'b'.repeat(64),status:'passed',source:'operator-attested'}];
 await f.writeState(state);
 const status=()=>api.runCooperativeCommand({...f.args,input:undefined,command:'status',readChanges:async()=>({tasks:{T1:current},final:current})});
 assert.equal((await status()).decision,'allow');
 state.findings.push({id:'final',origin:'final-test',status:'open',source:'operator-attested'});
 await f.writeState(state);
 assert.deepEqual((await status()).ruleIds,['cooperative.verification-stale']);
});

const taskHash='sha256:'+'a'.repeat(64),contentHash='sha256:'+'c'.repeat(64);
const delegation={pairId:'pair-0123456789ab',seq:2,generation:1,recorder:'pair-relay',delegatedBy:{actorId:'operator',messageRef:'user:approve'}};
async function delegatedWorkflow(t){
 const f=await committedWorkflow(t),state=await f.readState(),code=path.join(f.cwd,'code.mjs');
 state.revision=2;
 state.tasks[1].requiredChecks.push({...state.tasks[1].requiredChecks[0],args:['second']});
 state.intents.push({requestId:'assign2',operation:'assign-agent',taskId:'T2',status:'succeeded',fingerprint:taskHash,correlation:'c2',paths:[code],target:state.target});
 state.assignments.push({intentId:'assign2',taskId:'T2',agentId:'impl-2',status:'active',source:'operator-attested',identityVerified:false});
 await f.writeState(state);
 const actor={id:'operator',role:'orchestrator'},tester={id:'test-2',role:'tester'},descriptors=state.tasks[1].requiredChecks;
 const readChanges=async()=>({tasks:{T1:taskHash,T2:taskHash,T3:taskHash},final:taskHash,content:{tasks:{T2:contentHash}}});
 const run=async(command,input,extra={})=>api.runCooperativeCommand({...f.args,readChanges,delegation,command,input:{actor,expectedRevision:(await f.readState()).revision,...input},...extra});
 const prepare=(requestId,index,findingIds)=>run('prepare',{requestId,operation:'check',taskId:'T2',arguments:{scope:'task',actor:tester,descriptor:descriptors[index],changeFingerprint:taskHash,...(findingIds?{findingIds}:{})}});
 const result=(intentId,index,status,verdict,extra={},over={})=>run('result',{requestId:'result:'+intentId,intentId,result:{status,messageRef:'pair:2',data:{actor:tester,descriptor:descriptors[index],scope:'task',taskId:'T2',changeFingerprint:taskHash,verdict},...extra},...over});
 return {...f,run,prepare,result};
}

test('a cancelled check closes its intent without a check or finding',async t=>{
 const f=await delegatedWorkflow(t);assert.equal((await f.prepare('k1',0)).decision,'allow');
 const closed=await f.result('k1',0,'cancelled','unverified',{notExecutedEvidence:{messageRef:'pair:2'}});
 assert.equal(closed.decision,'allow',closed.reason);
 const state=await f.readState();
 assert.equal(state.intents.at(-1).status,'cancelled');assert.equal(state.checks.length,1);assert.deepEqual(state.findings,[]);assert.deepEqual(state.unresolved,[]);
 assert.equal((await f.prepare('k1-again',0)).decision,'allow');
});

test('two passing checks prepared together both close the same finding',async t=>{
 const f=await delegatedWorkflow(t);await f.prepare('k1',0);await f.result('k1',0,'failed','unmet');
 await f.run('record',{requestId:'fix-1',evidence:{kind:'finding',messageRef:'pair:3',data:{action:'resolve',id:'k1:failure',actor:{id:'impl-2',role:'implementer'},changeFingerprint:taskHash}}});
 assert.equal((await f.prepare('k1b',0,['k1:failure'])).decision,'allow');assert.equal((await f.prepare('k2b',1,['k1:failure'])).decision,'allow');
 assert.equal((await f.result('k1b',0,'succeeded','proven')).decision,'allow');assert.equal((await f.result('k2b',1,'succeeded','proven')).decision,'allow');
 const state=await f.readState();
 assert.equal(state.findings[0].status,'closed');assert.equal(state.findings[0].contentFingerprint,contentHash);
 assert.equal(state.checks.at(-1).contentFingerprint,contentHash);assert.deepEqual(state.unresolved,[]);
});

test('delegation is audited and a stale delegated result changes nothing',async t=>{
 const f=await delegatedWorkflow(t);await f.prepare('k1',0);
 assert.deepEqual((await f.readState()).audit.at(-1).delegation,delegation);
 const before=await fs.readFile(f.statePath);
 const stale=await f.result('k1',0,'succeeded','proven',{},{expectedRevision:1});
 assert.deepEqual([stale.decision,stale.ruleIds],['hold',['cooperative.revision']]);assert.deepEqual(await fs.readFile(f.statePath),before);
});

test('delegation covers only checks and finding resolution of its own actor',async t=>{
 const f=await delegatedWorkflow(t),before=await fs.readFile(f.statePath);
 await assert.rejects(f.run('prepare',{requestId:'a1',operation:'accept',taskId:'T2',arguments:{}}),/Delegation/);
 await assert.rejects(f.run('record',{requestId:'n1',evidence:{kind:'note',messageRef:'m',data:{text:'x'}}}),/Delegation/);
 await assert.rejects(f.run('prepare',{requestId:'k9',actor:{id:'other',role:'orchestrator'},operation:'check',taskId:'T2',arguments:{}}),/Delegation/);
 await assert.rejects(f.run('prepare',{requestId:'k9',delegation,operation:'check',taskId:'T2',arguments:{}},{delegation:undefined}));
 await assert.rejects(f.result('assign2',0,'succeeded','proven'),/Delegation/);
 assert.deepEqual(await fs.readFile(f.statePath),before);
});

test('state validation rejects malformed delegated audit and content fingerprints',async t=>{
 const f=await delegatedWorkflow(t),state=await f.readState();
 const invalidEntries=[
  ['audit',{delegation:{...delegation,seq:0}},/delegation/],
  ['checks',{source:'operator-attested',contentFingerprint:'invalid'},/content fingerprint/],
  ['findings',{source:'operator-attested',contentFingerprint:null},/content fingerprint/],
 ];
 for(const [key,entry,error] of invalidEntries){
  assert.throws(()=>schema.validateCooperativeState({...state,[key]:[...state[key],entry]}),error);
 }
});

test('a state lock is awaited for a bounded time',async t=>{
 const f=await delegatedWorkflow(t),lock=f.statePath+'.lock';
 await fs.writeFile(lock,'');
 const release=new Promise(resolve=>setTimeout(resolve,200)).then(()=>fs.unlink(lock));
 try{assert.equal((await f.prepare('k1',0)).decision,'allow');}
 finally{await release;}
 await fs.writeFile(lock,'');
 await assert.rejects(f.run('prepare',{requestId:'k2',operation:'check',taskId:'T2',arguments:{}},{lockWaitMs:100}),{code:'EEXIST'});
 await fs.unlink(lock);
});
