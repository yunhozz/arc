import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {hostPath} from './fixtures/host-path.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
const api=await import('../../lib/runtime/verification.mjs').catch(()=>({}));
const {contentFingerprint}=api;
const hash='sha256:'+'a'.repeat(64), other='sha256:'+'b'.repeat(64);
function fixture(scope='task',operation='check'){
 const state={mode:'plan',revision:1,targetVersion:1,scopeVersion:0,target:{realpath:hostPath('/workspace')},versions:{runtimeHash:hash},records:[],tasks:[{id:'T1',paths:[hostPath('/workspace/a')],criteria:['works'],requiredChecks:[{executable:hostPath('/bin/check'),args:[],cwd:hostPath('/workspace'),env:{},outputs:[]}],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,status:'pending'}],assignments:[{taskId:'T1',agentId:'implementer1',status:'active',source:'operator-attested'}],checks:[],findings:[],intents:[],acceptances:[]};
 state.records.push({kind:'approval',messageRef:'approved',source:'operator-attested',scopeVersion:0,targetVersion:1,data:{approvalVersion:1,documentVersion:1}});
 const request={requestId:'verify',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},taskId:scope==='task'?'T1':undefined,operation,arguments:{scope,actor:{id:operation==='review'?'reviewer1':'qa1',role:operation==='review'?'reviewer':'tester'},descriptor:operation==='review'?{kind:'source-review',paths:[hostPath('/workspace/a')]}:structuredClone(state.tasks[0].requiredChecks[0]),changeFingerprint:hash}};
 if(scope==='final')delete request.taskId;
 const evidence={changes:{tasks:{T1:hash},final:hash}};
 return {state,request,evidence};
}
function gate(f){assert.equal(typeof api.evaluateCooperativeVerification,'function','verification gate must exist');return api.evaluateCooperativeVerification(f);}
function taskRecord(f,{approvalVersion,documentVersion}){
 Object.assign(f.state.records[0].data,{approvalVersion,documentVersion});
 const task={id:'T2',paths:[hostPath('/workspace/a')],criteria:['works'],requiredChecks:[structuredClone(f.state.tasks[0].requiredChecks[0])],dependencies:[],approvalRef:'approved',approvalVersion,documentVersion,scopeVersion:0,targetVersion:1,status:'pending'};
 f.request={requestId:'task',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},operation:'verification-record',evidence:{kind:'acceptance-evidence',messageRef:'task:T2',data:{kind:'task',task}}};
 return f;
}
test('task re-record marks dependents renewable by the authorizing approval',()=>{
 for(const [prior,renewalFloor] of [[{},0],[{invalidated:true,invalidatedAt:4},4],[{invalidated:true,invalidatedAt:4,renewalFloor:2},2]]){
  const {state}=fixture();
  state.tasks.push({id:'T2',dependencies:['T1']},{id:'T3',dependencies:['T2'],...prior});
  const next=api.invalidateAffectedEvidence({state,changedVersions:{taskVersion:7},affectedTaskIds:['T2'],renewableBy:'approval:a2'});
  const [t1,t2,t3]=next.tasks;
  assert.deepEqual(t1,state.tasks[0]);
  assert.equal(t3.renewableBy,'approval:a2');
  assert.equal(t3.renewalFloor,renewalFloor);
  assert.equal(Object.hasOwn(t2,'renewableBy'),false);
  assert.equal(Object.hasOwn(t2,'renewalFloor'),false);
 }
});
test('approval scope or document invalidation clears renewal fields',()=>{
 for(const changedVersions of [{approvalVersion:8},{scopeVersion:1},{documentVersion:8}]){
  const {state}=fixture();
  state.tasks.push({id:'T2',dependencies:['T1']},{id:'T3',dependencies:['T2']});
  const next=api.invalidateAffectedEvidence({state,changedVersions:{taskVersion:7},affectedTaskIds:['T2'],renewableBy:'approval:a2'});
  const dependent=next.tasks[2];
  assert.equal(dependent.renewableBy,'approval:a2');
  assert.equal(dependent.renewalFloor,0);
  const invalidated=api.invalidateAffectedEvidence({state:next,changedVersions,affectedTaskIds:['T2']}).tasks[2];
  assert.equal(Object.hasOwn(invalidated,'renewableBy'),false);
  assert.equal(Object.hasOwn(invalidated,'renewalFloor'),false);
 }
});
test('dependent re-record accepts only the renewing approval',()=>{
 for(const requestId of ['approval:a2','approval:a3',undefined]){
  const f=taskRecord(fixture(),{approvalVersion:1,documentVersion:1});
  const task=f.request.evidence.data.task;
  task.id='T3';
  f.state.tasks.push({...task,status:'held',invalidated:true,invalidatedAt:9,renewableBy:'approval:a2',renewalFloor:5});
  Object.assign(f.state.records[0],{revision:5,...(requestId===undefined?{}:{requestId})});
  const result=gate(f);
  if(requestId==='approval:a2'){
   assert.equal(result.decision,'allow',result.reason);
   assert.equal(Object.hasOwn(result.proposedTransition.task,'renewableBy'),false);
   assert.equal(Object.hasOwn(result.proposedTransition.task,'renewalFloor'),false);
  }else{
   assert.equal(result.decision,'hold');
   assert.deepEqual(result.ruleIds,['cooperative.task-approval-stale']);
  }
 }
});
test('task contract rejects non-positive or non-integer versions',async t=>{
 for(const [approvalVersion,documentVersion] of [[0,1],[1,0],[-1,1],[1.5,1],['1',1],[1,'1']]){
  await t.test(JSON.stringify([approvalVersion,documentVersion]),()=>{
   const result=gate(taskRecord(fixture(),{approvalVersion,documentVersion}));
   assert.equal(result.decision,'hold');
   assert.deepEqual(result.ruleIds,['cooperative.task-contract']);
   assert.equal(result.reason,'approvalVersion and documentVersion must be positive integers');
  });
 }
});
test('task contract with positive versions keeps existing path',()=>{
 const result=gate(taskRecord(fixture(),{approvalVersion:1,documentVersion:1}));
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.verification']);
});
test('task contract without task data holds without throwing',()=>{
 for(const omitted of ['task','approvalVersion','documentVersion']){
  const f=taskRecord(fixture(),{approvalVersion:1,documentVersion:1});
  const data=f.request.evidence.data;
  if(omitted==='task')delete data.task;
  else delete data.task[omitted];
  const result=gate(f);
  assert.equal(result.decision,'hold');
  assert.deepEqual(result.ruleIds,['cooperative.task-contract']);
 }
});
function prepared(f){const d=gate(f);assert.equal(d.decision,'allow',d.reason);f.state.intents.push(d.proposedTransition.intent);return d.proposedTransition.intent;}
function result(f,intent,status='succeeded',verdict='proven'){
 return gate({...f,request:{...f.request,operation:'verification-result',intentId:intent.requestId,result:{status,messageRef:'result:1',data:{actor:intent.verificationActor,descriptor:intent.descriptor,scope:intent.scope,taskId:intent.taskId,changeFingerprint:hash,verdict}}}});
}
test('changedDiffInvalidatesCheck',()=>{const f=fixture(),intent=prepared(f);f.evidence.changes.tasks.T1=other;assert.equal(result(f,intent).decision,'hold');assert.equal(f.state.checks.length,0);});
test('scopeExpansionRequiresNewApproval',()=>{const f=fixture();f.state=api.invalidateAffectedEvidence({state:f.state,changedVersions:{scopeVersion:1}});assert.equal(gate(f).decision,'hold');});
test('staleApprovalCannotAuthorizeDependentTask',()=>{const f=fixture();f.state.tasks.push({...structuredClone(f.state.tasks[0]),id:'T2',dependencies:['T1']});assert.equal(typeof api.invalidateAffectedEvidence,'function');const next=api.invalidateAffectedEvidence({state:f.state,changedVersions:{scopeVersion:1},affectedTaskIds:['T1']});assert.equal(next.tasks.find(t=>t.id==='T2').status,'held');assert.equal(f.state.scopeVersion,0);assert.equal(gate({...f,state:next}).decision,'hold');});
test('freshTaskActorsCannotCrossTasks',()=>{for(const actor of ['qa1','implementer1']){const f=fixture();f.state.checks.push({scope:'task',taskId:'T0',verificationActor:{id:actor,role:'tester'}});f.request.arguments.actor.id=actor;assert.equal(gate(f).decision,'hold');}});
test('legacy qa and tester share identity',()=>{
 const f=fixture();
 const legacyActor={id:'qa1',role:'qa'};
 f.state.checks.push({scope:'task',taskId:'T1',verificationActor:legacyActor});
 f.state.intents.push({scope:'task',taskId:'T1',status:'succeeded',verificationActor:legacyActor});
 const intent=prepared(f);
 assert.deepEqual(intent.verificationActor,{id:'qa1',role:'tester'});
 assert.equal(result(f,intent).decision,'allow');
 assert.equal(f.state.checks[0].verificationActor.role,'qa');
 assert.equal(f.state.intents[0].verificationActor.role,'qa');
});
test('legacy qa reuse across tasks stays rejected',()=>{
 for(const key of ['checks','intents']){
  const f=fixture();
  f.state[key].push({scope:'task',taskId:'T0',status:'succeeded',verificationActor:{id:'qa1',role:'qa'}});
  const d=gate(f);
  assert.equal(d.decision,'hold');
  assert.deepEqual(d.ruleIds,['cooperative.verification-independence']);
 }
});
test('a tester result can reconcile a legacy qa intent and records a tester check',()=>{
 const f=fixture(),intent=prepared(f);
 const actor={...intent.verificationActor};
 intent.verificationActor.role='qa';
 const d=result(f,{...intent,verificationActor:actor});
 assert.equal(d.decision,'allow',d.reason);
 assert.deepEqual(d.proposedTransition.check.verificationActor,actor);
 assert.equal(f.state.intents[0].verificationActor.role,'qa');
});
test('prepare check accepts tester and rejects qa',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs'),{runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs'),{workflowStatePath}=await import('../../lib/runtime/scope.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-verification-actor-')));
 t.after(()=>removeTree(root));
 const cwd=path.join(root,'workspace'),common=path.join(root,'common');
 await fs.mkdir(cwd);
 await fs.mkdir(common);
 const target={realpath:cwd,gitCommonDir:common,gitDir:common,head:'a'.repeat(40),branch:'main'};
 const actor={id:'operator',role:'orchestrator'},args={cwd,workflowId:'actor',observe:async()=>target,readChanges:async()=>({tasks:{T1:hash}})};
 await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor,selection:{messageRef:'target',contentHash:hash}}});
 const file=await workflowStatePath(target,args.workflowId),state=JSON.parse(await fs.readFile(file));
 const f=fixture();
 state.tasks=f.state.tasks;
 state.tasks[0].paths=[path.join(cwd,'a')];
 const descriptor=state.tasks[0].requiredChecks[0];
 descriptor.cwd=cwd;
 state.records=f.state.records.map(r=>({...r,actor}));
 const before=Buffer.from(JSON.stringify(state));
 await fs.writeFile(file,before);
 const input={...f.request,expectedRevision:0,arguments:{...f.request.arguments,descriptor}};
 for(const [oldInput,ruleId] of [
  [{...input,arguments:{...input.arguments,actor:{id:'qa1',role:'qa'}}},'cooperative.verification-independence'],
  [{...input,actor:{id:'operator',role:'qa'}},'cooperative.verification-actor'],
 ]){
  const denied=await runCooperativeCommand({...args,command:'prepare',input:oldInput});
  assert.equal(denied.decision,'deny');
  assert.equal(denied.reason,'legacy_role_qa');
  assert.deepEqual(denied.ruleIds,[ruleId]);
  assert.equal(denied.persisted,false);
  assert.deepEqual(await fs.readFile(file),before);
 }
 const allowed=await runCooperativeCommand({...args,command:'prepare',input});
 assert.equal(allowed.decision,'allow');
 assert.equal(allowed.persisted,true);
 assert.deepEqual(JSON.parse(await fs.readFile(file)).intents[0].verificationActor,{id:'qa1',role:'tester'});
 const preparedBytes=await fs.readFile(file);
 const denied=await runCooperativeCommand({...args,command:'result',input:{requestId:'reply',expectedRevision:1,actor,intentId:input.requestId,result:{status:'succeeded',messageRef:'passed',data:{actor:{id:'qa1',role:'qa'},descriptor,scope:'task',taskId:'T1',changeFingerprint:hash,verdict:'proven'}}}});
 assert.equal(denied.decision,'deny');
 assert.equal(denied.reason,'legacy_role_qa');
 assert.deepEqual(await fs.readFile(file),preparedBytes);
});
test('reviewerIsNotPerTaskGate',()=>{const f=fixture();assert.equal(gate(f).decision,'allow');f.request.operation='review';f.request.arguments.actor={id:'reviewer1',role:'reviewer'};assert.equal(gate(f).decision,'hold');});
test('finalReviewWaitsForAcceptedTasks',()=>{const f=fixture('final','review');assert.equal(gate(f).decision,'hold');f.state.tasks[0].status='accepted';f.state.checks.push({id:'tester',scope:'task',taskId:'T1',operation:'check',status:'passed',descriptor:f.state.tasks[0].requiredChecks[0],changeFingerprint:hash,verificationActor:{id:'qa1',role:'tester'},resultRef:'tester:passed',verdict:'proven',source:'operator-attested'});assert.equal(gate(f).decision,'allow');});
test('discarded agents cannot verify',()=>{
 const task=fixture(),final=fixture('final','review');
 final.state.tasks[0].status='accepted';
 final.state.checks.push({id:'tester',scope:'task',taskId:'T1',operation:'check',status:'passed',
  descriptor:final.state.tasks[0].requiredChecks[0],changeFingerprint:hash,verificationActor:{id:'qa1',role:'tester'},
  resultRef:'tester:passed',verdict:'proven',source:'operator-attested'});
 for(const f of [task,final]){
  assert.equal(gate(f).decision,'allow');
  f.state.assignments.push({taskId:'T1',agentId:f.request.arguments.actor.id,status:'discarded',source:'operator-attested'});
  const denied=gate(f);
  assert.equal(denied.decision,'hold');
  assert.deepEqual(denied.ruleIds,['cooperative.verification-independence']);
 }
});
test('final check requires the final-test descriptor',()=>{
 const f=fixture('final','review');
 f.state.tasks[0].status='accepted';
 const descriptor=f.state.tasks[0].requiredChecks[0];
 f.state.checks.push({id:'legacy-check',scope:'task',taskId:'T1',operation:'check',status:'passed',descriptor,changeFingerprint:hash,verificationActor:{id:'qa1',role:'qa'},resultRef:'legacy:passed',verdict:'proven',source:'operator-attested'});
 const check={...f.request,operation:'check',arguments:{...f.request.arguments,descriptor,actor:{id:'tester2',role:'tester'}}};
 const d=gate({...f,request:check});
 assert.equal(d.decision,'hold');
 assert.deepEqual(d.ruleIds,['cooperative.verification-final']);
 assert.equal(d.reason,'Final-mode Tester check requires descriptor {kind: "final-test", finalScope: "initial" or "recheck"}');
 assert.equal(gate(f).decision,'allow');
});
test('verification holds explain stale revisions, actor roles and final review prerequisites',async t=>{
 for(const [name,rule,reason,mutate] of [
  ['stale prepare','revision','Stale verification request; resend with expectedRevision 1',f=>f.request.expectedRevision=0],
  ['stale result','revision','Stale verification request; resend with expectedRevision 2',f=>Object.assign(f.request,{operation:'verification-result',expectedRevision:0})],
  ['missing role','verification-actor','Orchestrator statement required; actor.role is missing, set actor.role to "orchestrator"',f=>delete f.request.actor.role],
  ['different role','verification-actor','Orchestrator statement required; actor.role must be "orchestrator"',f=>f.request.actor.role='tester'],
  ['final review with a taskId','verification-final','Final review takes no taskId',f=>f.request.taskId='T1'],
  ['final review with pending tasks','verification-final','Final review follows accepted tasks and required task checks; not accepted: T1, T2',f=>f.state.tasks.push({...f.state.tasks[0],id:'T2'})],
  ['final review without registered tasks','verification-final','Final review follows accepted tasks and required task checks',f=>f.state.tasks=[]],
 ])await t.test(name,()=>{
  const f=fixture('final','review');
  mutate(f);
  const d=gate(f);
  assert.equal(d.decision,'hold');
  assert.deepEqual(d.ruleIds,[`cooperative.${rule}`]);
  assert.equal(d.reason,reason);
 });
});
test('verification identifies the matching intent to reconcile',()=>{
 const f=fixture();
 const intent=prepared(f);
 intent.status='unknown';
 f.request.requestId='next';
 const d=gate(f);
 assert.equal(d.decision,'hold');
 assert.deepEqual(d.ruleIds,['cooperative.verification-active']);
 assert.equal(d.reason,'Reconcile the existing verification intent verify (status unknown) with result or reconcile before preparing another');
});
test('finalReviewerFindingUsesImplementerReviewerRecheck',()=>{const f=fixture('final','review');f.state.tasks[0].status='accepted';f.state.findings.push({id:'F1',scope:'final',origin:'final-review',status:'resolved',taskId:'T1',resolutionRef:'implementer:fix',resolutionActor:{id:'implementer1',role:'implementer'},changeFingerprint:hash});f.request.arguments.findingIds=['F1'];const intent=prepared(f);const d=result(f,intent);assert.equal(d.decision,'allow');assert.equal(d.proposedTransition.findings[0].status,'closed');assert.equal(d.proposedTransition.check.verificationActor.role,'reviewer');});
test('unresolvedFindingBlocksAffectedTransition',()=>{const f=fixture();f.state.findings.push({id:'F1',scope:'task',taskId:'T1',status:'open'});assert.equal(gate(f).decision,'hold');});
test('noPlanAndOmissionRemainUnsupportedWithoutPolicyViolation',()=>{for(const mode of ['no-plan','small-task']){const f=fixture();f.state.mode=mode;const d=gate(f);assert.deepEqual(d.ruleIds,['cooperative.unsupported']);assert.deepEqual(d.requiredEvidence,[]);}});
test('exact descriptor actor result reference verdict and fingerprint bind result',()=>{for(const mutate of [r=>r.data.actor.id='implementer1',r=>r.data.descriptor.args.push('extra'),r=>r.data.scope='final',r=>r.data.changeFingerprint=other,r=>r.data.verdict='unverified']){const f=fixture(),intent=prepared(f);const request={...f.request,operation:'verification-result',intentId:intent.requestId,result:{status:'succeeded',messageRef:'result',data:{actor:structuredClone(intent.verificationActor),descriptor:structuredClone(intent.descriptor),scope:'task',taskId:'T1',changeFingerprint:hash,verdict:'proven'}}};mutate(request.result);assert.equal(gate({...f,request}).decision,'hold');}const f=fixture(),intent=prepared(f),d=result(f,intent);assert.equal(d.decision,'allow');assert.equal(d.coverage.nativeVerified,false);assert.equal(d.proposedTransition.check.resultRef,'result:1');});
test('failed check requires Implementer resolution and Tester recheck',()=>{const f=fixture(),intent=prepared(f),d=result(f,intent,'failed','unmet');assert.equal(d.decision,'hold');assert.equal(d.proposedTransition.findings[0].origin,'check');intent.status=d.proposedTransition.result.status;f.state.findings=d.proposedTransition.findings;assert.equal(gate(f).decision,'hold');f.state.findings[0]={...f.state.findings[0],status:'resolved',resolutionRef:'implementer:fix',resolutionActor:{id:'implementer1',role:'implementer'},changeFingerprint:hash};f.request.requestId='recheck';f.request.arguments.findingIds=[f.state.findings[0].id];const retry=prepared(f);assert.equal(result(f,retry).proposedTransition.findings[0].status,'closed');});
test('affected invalidation preserves history and excludes independent task',()=>{const f=fixture();f.state.tasks.push({...structuredClone(f.state.tasks[0]),id:'T2',dependencies:[]});f.state.checks.push({taskId:'T1',scope:'task',status:'passed',changeFingerprint:hash},{taskId:'T2',scope:'task',status:'passed',changeFingerprint:hash},{scope:'final',status:'passed',changeFingerprint:hash});const next=api.invalidateAffectedEvidence({state:f.state,changedVersions:{documentVersion:2},affectedTaskIds:['T1']});assert.deepEqual(next.checks.map(c=>c.stale===true),[true,false,true]);assert.equal(next.tasks[1].status,'pending');assert.equal(f.state.checks[0].stale,undefined);});
test('task registration requires current approval and cannot manufacture acceptance',()=>{const f=fixture();f.request={requestId:'task',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},operation:'verification-record',evidence:{kind:'acceptance-evidence',messageRef:'task:contract',data:{kind:'task',task:structuredClone(f.state.tasks[0])}}};f.request.evidence.data.task.id='T2';const d=gate(f);assert.equal(d.decision,'allow');assert.equal(d.proposedTransition.task.id,'T2');f.request.evidence.data.task.status='accepted';assert.equal(gate(f).decision,'hold');});
test('finding resolution requires assigned Implementer and current correction fingerprint',()=>{const f=fixture();f.state.findings.push({id:'F',scope:'task',taskId:'T1',status:'open',origin:'check'});f.request={requestId:'resolve',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},operation:'verification-record',evidence:{kind:'finding',messageRef:'implementer:fix',data:{action:'resolve',id:'F',actor:{id:'implementer1',role:'implementer'},changeFingerprint:hash}}};assert.equal(gate(f).decision,'allow');f.request.evidence.data.actor.id='unassigned';assert.equal(gate(f).decision,'hold');});
test('read-only snapshot separates task and final changes and includes untracked/deleted bytes',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-verification-')));t.after(()=>removeTree(root));
 await fs.writeFile(path.join(root,'a'),'one');await fs.writeFile(path.join(root,'b'),'two');
 const f=fixture();f.state.target.realpath=root;f.state.tasks[0].paths=[path.join(root,'a')];
 assert.equal(typeof api.readCooperativeChanges,'function');
 // Reader transport supplies read-only Git file inventory; real bytes are read from disk.
 const gitRunner=({args})=>({status:0,stdout:Buffer.from(args.includes('--stage')?'':'a\0b\0')});
 const first=await api.readCooperativeChanges({state:f.state,gitRunner});await fs.writeFile(path.join(root,'b'),'changed');
 const second=await api.readCooperativeChanges({state:f.state,gitRunner});assert.equal(first.tasks.T1,second.tasks.T1);assert.notEqual(first.final,second.final);
 await fs.unlink(path.join(root,'a'));const third=await api.readCooperativeChanges({state:f.state,gitRunner});assert.notEqual(second.tasks.T1,third.tasks.T1);
});
test('initial final review requires current successful task checks even after task status says accepted',()=>{const f=fixture('final','review');f.state.tasks[0].status='accepted';assert.equal(gate(f).decision,'hold');});
test('stale task contracts cannot dispatch and Implementer result statements cannot cross tasks',async()=>{
 const {prepareCooperativeAssignment,recordCooperativeAssignmentResult}=await import('../../lib/runtime/assignment.mjs');
 const f=fixture();f.state.tasks[0].invalidated=true;
 const args={role:'implementer',paths:[hostPath('/workspace/a')],operations:['edit'],documents:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'dispatch'};
 const decision=prepareCooperativeAssignment({state:f.state,request:{requestId:'assign',expectedRevision:1,operation:'assign-agent',taskId:'T1',arguments:args},observations:{target:f.state.target,git:{target:f.state.target}}});assert.deepEqual(decision.ruleIds,['cooperative.task-stale']);
 f.state.assignments.push({taskId:'T0',agentId:'reused',status:'active'});
 const intent={operation:'assign-agent',taskId:'T1',requestId:'assign',status:'prepared',correlation:'dispatch',target:f.state.target};
 const result={status:'succeeded',messageRef:'reply',data:{correlation:'dispatch',taskId:'T1',agentId:'reused'}};
 assert.equal(recordCooperativeAssignmentResult({state:f.state,intent,result,observations:{target:f.state.target}}).decision,'hold');
});
test('durable Implementer correction and Tester recheck supersede failed historical checks without rewriting them',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs'),{runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs'),{workflowStatePath}=await import('../../lib/runtime/scope.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-verification-loop-')));t.after(()=>removeTree(root));const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);
 const target={realpath:cwd,gitCommonDir:common,gitDir:common,head:'a'.repeat(40),branch:'main'},actor={id:'operator',role:'orchestrator'},args={cwd,workflowId:'loop',observe:async()=>target,readChanges:async()=>({tasks:{T1:hash},final:hash})};
 await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor,selection:{messageRef:'target',contentHash:hash}}});
 const file=await workflowStatePath(target,'loop'),state=JSON.parse(await fs.readFile(file));const f=fixture();state.tasks=f.state.tasks;state.tasks[0].paths=[path.join(cwd,'a')];state.tasks[0].requiredChecks[0].cwd=cwd;state.assignments=f.state.assignments;state.records=f.state.records.map(r=>({...r,actor}));await fs.writeFile(file,JSON.stringify(state));
 let revision=0;const invoke=async(command,input)=>{const d=await runCooperativeCommand({...args,command,input:{requestId:'r'+revision,expectedRevision:revision,actor,...input}});revision=d.revision;return d;};
 const arguments_={scope:'task',actor:{id:'qa1',role:'tester'},descriptor:state.tasks[0].requiredChecks[0],changeFingerprint:hash};
 const prepare1=await invoke('prepare',{operation:'check',taskId:'T1',arguments:arguments_});assert.equal(prepare1.decision,'allow');
 const data={actor:arguments_.actor,descriptor:arguments_.descriptor,scope:'task',taskId:'T1',changeFingerprint:hash,verdict:'unmet'};
 assert.equal((await invoke('result',{intentId:'r0',result:{status:'failed',messageRef:'failed',data}})).decision,'hold');
 assert.equal((await invoke('record',{evidence:{kind:'finding',messageRef:'fixed',data:{action:'resolve',id:'r0:failure',actor:{id:'implementer1',role:'implementer'},changeFingerprint:hash}}})).decision,'allow');
 assert.equal((await invoke('prepare',{operation:'check',taskId:'T1',arguments:{...arguments_,findingIds:['r0:failure']}})).decision,'allow');
 assert.equal((await invoke('result',{intentId:'r3',result:{status:'succeeded',messageRef:'rechecked',data:{...data,verdict:'proven'}}})).decision,'allow');
 const final=await runCooperativeCommand({...args,command:'status'});assert.equal(final.decision,'allow');assert.deepEqual(final.state.checks.map(c=>c.status),['failed','passed']);assert.equal(final.state.findings[0].status,'closed');
});
test('invalidated task cannot revive using its old approval and unrelated task remains usable',()=>{
 const f=fixture();f.state.tasks.push({...structuredClone(f.state.tasks[0]),id:'T2'});
 f.state=api.invalidateAffectedEvidence({state:f.state,changedVersions:{scopeVersion:1},affectedTaskIds:['T1']});
 const old={...structuredClone(f.state.tasks[0]),status:'pending'};delete old.invalidated;delete old.invalidatedBy;delete old.invalidatedAt;
 const r={requestId:'old',expectedRevision:1,actor:f.request.actor,operation:'verification-record',evidence:{kind:'acceptance-evidence',messageRef:'old:contract',data:{kind:'task',task:old}}};
 assert.equal(gate({...f,request:r}).decision,'hold');
 f.request.taskId='T2';f.evidence.changes.tasks.T2=hash;assert.equal(gate(f).decision,'allow');
});
test('final snapshot tracks index changes while the task fingerprint ignores them',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-verification-index-')));t.after(()=>removeTree(root));await fs.writeFile(path.join(root,'a'),'working');const f=fixture();f.state.target.realpath=root;f.state.tasks[0].paths=[path.join(root,'a')];
 let oid='a'.repeat(40);const gitRunner=({args})=>({status:0,stdout:Buffer.from(args.includes('--stage')?`100644 ${oid} 0\ta\0`:'a\0')});
 const first=await api.readCooperativeChanges({state:f.state,gitRunner});oid='b'.repeat(40);const second=await api.readCooperativeChanges({state:f.state,gitRunner});assert.equal(first.tasks.T1,second.tasks.T1);assert.notEqual(first.final,second.final);
});
test('result target drift and revision mismatch never record a passing current check',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs'),{runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs'),{workflowStatePath}=await import('../../lib/runtime/scope.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-verification-drift-')));t.after(()=>removeTree(root));const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);
 for(const drift of ['target','revision']){
 let target={realpath:cwd,gitCommonDir:common,gitDir:common,head:'a'.repeat(40),branch:'main'};const actor={id:'operator',role:'orchestrator'},args={cwd,workflowId:drift,observe:async()=>target,readChanges:async()=>({tasks:{T1:hash},final:hash})};await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor,selection:{messageRef:'target',contentHash:hash}}});
 const file=await workflowStatePath(target,drift),state=JSON.parse(await fs.readFile(file)),f=fixture();state.tasks=f.state.tasks;state.tasks[0].paths=[path.join(cwd,'a')];state.tasks[0].requiredChecks[0].cwd=cwd;state.assignments=f.state.assignments;state.records=f.state.records.map(r=>({...r,actor}));await fs.writeFile(file,JSON.stringify(state));
 const descriptor=state.tasks[0].requiredChecks[0],tester={id:'qa1',role:'tester'};assert.equal((await runCooperativeCommand({...args,command:'prepare',input:{requestId:'check',expectedRevision:0,actor,operation:'check',taskId:'T1',arguments:{scope:'task',actor:tester,descriptor,changeFingerprint:hash}}})).decision,'allow');
 if(drift==='target')target={...target,head:'b'.repeat(40)};
 const r=await runCooperativeCommand({...args,command:'result',input:{requestId:'reply',expectedRevision:drift==='revision'?0:1,actor,intentId:'check',result:{status:'succeeded',messageRef:'passed',data:{actor:tester,descriptor,scope:'task',taskId:'T1',changeFingerprint:hash,verdict:'proven'}}}});assert.equal(r.decision,'hold');const stored=JSON.parse(await fs.readFile(file));assert.equal(stored.checks.some(c=>c.status==='passed'),false);assert.equal(stored.results.length,1);assert.equal(stored.target.head,'a'.repeat(40));
 if(drift==='revision'){
  assert.deepEqual(r.ruleIds,['cooperative.revision']);
  assert.equal(r.revision,2);
  assert.equal(r.reason,`Stale verification request; resend with expectedRevision ${r.revision}`);
 }
 }
});
test('Implementer native actor cannot reuse a recorded Tester or Reviewer identity',async()=>{
 const {recordCooperativeAssignmentResult}=await import('../../lib/runtime/assignment.mjs');const f=fixture();f.state.intents.push({operation:'check',taskId:'T0',verificationActor:{id:'tester-old',role:'tester'}});
 const intent={operation:'assign-agent',taskId:'T1',requestId:'assign',status:'prepared',correlation:'dispatch',target:f.state.target};
 const result={status:'succeeded',messageRef:'reply',data:{correlation:'dispatch',taskId:'T1',agentId:'tester-old'}};
 assert.equal(recordCooperativeAssignmentResult({state:f.state,intent,result,observations:{target:f.state.target}}).decision,'hold');
});
test('a truthful result for a changed diff preserves execution status without granting fresh evidence',()=>{const f=fixture(),intent=prepared(f);f.evidence.changes.tasks.T1=other;const d=result(f,intent);assert.equal(d.decision,'hold');assert.equal(d.proposedTransition.result.status,'succeeded');assert.equal(d.proposedTransition.check.stale,true);assert.notEqual(d.proposedTransition.check.status,'passed');});

test('task snapshot survives verified HEAD advancement but tracks branch and bytes',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-head-snapshot-')));t.after(()=>removeTree(root));await fs.writeFile(path.join(root,'a'),'one');const f=fixture();f.state.target.realpath=root;f.state.tasks[0].paths=[path.join(root,'a')];const gitRunner=({args})=>({status:0,stdout:Buffer.from(args.includes('--stage')?'':'a\0')});
 const first=await api.readCooperativeChanges({state:f.state,gitRunner});f.state.target.head='b'.repeat(40);const advanced=await api.readCooperativeChanges({state:f.state,gitRunner});assert.equal(first.tasks.T1,advanced.tasks.T1);assert.notEqual(first.final,advanced.final);f.state.target.branch='other';assert.notEqual((await api.readCooperativeChanges({state:f.state,gitRunner})).tasks.T1,first.tasks.T1);
});

test('unsupported finding correction role is held without changing its statement',()=>{
 const f=fixture();f.state.findings.push({id:'F',scope:'task',taskId:'T1',status:'open',origin:'check'});
 f.request={requestId:'resolve',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},operation:'verification-record',evidence:{kind:'finding',messageRef:'implementer:fix',data:{action:'resolve',id:'F',actor:{id:'implementer1',role:'unknown'},changeFingerprint:hash}}};
 const before=structuredClone(f.request),d=gate(f);assert.equal(d.decision,'hold');assert.deepEqual(f.request,before);
});

test('revision impact requires dependents, resolved commits and accepted document owners',()=>{
 const {state}=fixture();
 const plan={kind:'plan',gitPath:'docs/plan.md',path:hostPath('/workspace/docs/plan.md')};
 state.commits=[];
 state.tasks.push(
  {id:'T2',status:'pending',paths:[hostPath('/workspace/b')],dependencies:[]},
  {id:'T3',status:'pending',paths:[hostPath('/workspace/c')],dependencies:['T2']},
  {id:'T5',status:'accepted',paths:[hostPath('/workspace/docs')],dependencies:[]},
 );
 const data={affectedTaskIds:['T2'],documents:[plan],documentRevision:{documents:[{kind:'plan',gitPath:plan.gitPath}]}};
 const evaluate=()=>api.evaluateRevisionImpact({state,data});
 assert.equal(typeof api.evaluateRevisionImpact,'function','revision impact gate must exist');
 state.intents.push({operation:'commit',status:'unknown'});
 assert.equal(evaluate().reason,'affectedTaskIds must include dependent tasks: T3');
 data.affectedTaskIds.push('T3');
 assert.deepEqual(evaluate().ruleIds,['cooperative.unresolved']);
 assert.equal(evaluate().reason,'Record the unresolved commit result before a document revision');
 state.intents[0].status='succeeded';
 assert.equal(evaluate().reason,'Accepted tasks that own a revised document must be affected or committed first: T5');
 data.affectedTaskIds.push('T5','future-task');
 assert.equal(evaluate(),null);
 state.tasks=[];
 state.intents[0].status='unknown';
 assert.equal(evaluate(),null);
});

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

test('version transition effects',()=>{
 const {state}=transitionFixture();
 state.tasks[0].status='committed';
 state.tasks.push({id:'T2',status:'accepted'},{id:'T3',status:'held',invalidated:true});
 state.checks=[{scope:'task',taskId:'T1'},{scope:'task',taskId:'T2'},{scope:'final'}];
 state.acceptances=[{taskId:'T1'},{taskId:'T2'}];
 state.intents=[
  {requestId:'check:T1',operation:'check',scope:'task',taskId:'T1'},
  {requestId:'check:T2',operation:'check',scope:'task',taskId:'T2'},
  {requestId:'check:final',operation:'check',scope:'final'},
  {requestId:'review:final',operation:'review',scope:'final'},
  {requestId:'assign:T2',operation:'assign-agent',taskId:'T2',status:'mismatch'},
 ];
 state.findings=[{id:'finding1'}];
 state.commits=[{taskId:'T1',requestId:'commit1'}];
 state.unresolved=[{kind:'versions-changed'},{kind:'target-changed'},{kind:'versions-changed',resolvedBy:'earlier'}];
 const transition={from:oldVersions,to:newVersions,requestId:'transition1',messageRef:'operator:transition',approvalRef:'user:versions',revision:2,source:'operator-attested'};
 const original=structuredClone(state);
 const next=api.applyVersionTransition({state,transition});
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
 assert.equal(next.intents.find(i=>i.requestId==='check:final').stale,true);
 assert.equal(next.unresolved.at(-1).resolvedBy,'earlier');
 assert.deepEqual(state,original);
});

test('committed task regains final review after version transition with a current Tester check',()=>{
 const {state}=transitionFixture(),task=state.tasks[0];
 const documents=planningDocuments();
 state.records[0].data.documents=documents;
 task.paths.push(...documents.map(d=>d.path));
 task.status='committed';
 const descriptor=task.requiredChecks[0];
 state.commits.push({taskId:task.id,observationSource:'local-git',fingerprint:hash,postCommitFingerprint:hash});
 state.checks.push({id:'check:before-transition',scope:'task',taskId:task.id,operation:'check',status:'passed',descriptor,
  changeFingerprint:hash,verificationActor:{id:'tester-before',role:'tester'},resultRef:'tester:before-transition',verdict:'proven',source:'operator-attested',
 });
 const transition={from:oldVersions,to:newVersions,requestId:'transition1',messageRef:'operator:transition',approvalRef:'user:versions',revision:2,source:'operator-attested'};
 const next=api.applyVersionTransition({state,transition});
 const evidence={changes:{tasks:{T1:other},final:other}};
 const {request:reviewRequest}=fixture('final','review');
 const review={state:next,evidence,request:{...reviewRequest,expectedRevision:next.revision,
  arguments:{...reviewRequest.arguments,changeFingerprint:other},
 }};
 const before=gate(review);
 assert.equal(before.decision,'hold');
 assert.deepEqual(before.ruleIds,['cooperative.verification-final-checks']);

 const {request:checkRequest}=fixture();
 const tester={id:'tester-after',role:'tester'};
 const check={state:next,evidence,request:{...checkRequest,requestId:'check:after-transition',expectedRevision:next.revision,
  arguments:{scope:'task',actor:tester,descriptor,changeFingerprint:other},
 }};
 const intent=prepared(check);
 const outcome=gate({...check,request:{...check.request,operation:'verification-result',intentId:intent.requestId,
  result:{status:'succeeded',messageRef:'tester:after-transition',data:{scope:'task',taskId:task.id,actor:tester,descriptor,changeFingerprint:other,verdict:'proven'}},
 }});
 assert.equal(outcome.decision,'allow',outcome.reason);
 assert.equal(outcome.proposedTransition.check.status,'passed');
 next.checks.push(outcome.proposedTransition.check);
 const after=gate(review);
 assert.equal(after.decision,'allow',after.reason);
});

function followUpFixture(scope='task',operation='check'){
 const f=fixture(scope,operation);
 f.state.tasks[0].status='committed';
 f.state.commits=[{taskId:'T1',requestId:'commit:T1',observationSource:'local-git',commit:'c'.repeat(40)}];
 f.state.intents.push({taskId:'T1',requestId:'commit:T1',operation:'commit',status:'succeeded'});
 f.state.findings.push({id:'F1',origin:'final-review',scope:'final',status:'open'});
 const task={...structuredClone(f.state.tasks[0]),id:'FU1',paths:[hostPath('/workspace/b')],status:'pending',requiredChecks:[],followUp:{findingIds:['F1']}};
 const registration={requestId:'task:FU1',expectedRevision:1,actor:f.request.actor,operation:'verification-record',evidence:{kind:'acceptance-evidence',messageRef:'task:FU1',data:{kind:'task',task}}};
 f.evidence.changes.tasks.FU1=hash;
 return {...f,task,registration};
}

test('follow-up task registers with open final-review findings and no checks',()=>{
 const f=followUpFixture();
 const d=gate({...f,request:f.registration});
 assert.equal(d.decision,'allow',d.reason);
 assert.deepEqual(d.proposedTransition.task.followUp,{findingIds:['F1']});
});

test('task without followUp still requires a check',()=>{
 const f=followUpFixture();
 delete f.task.followUp;
 assert.deepEqual(gate({...f,request:f.registration}).ruleIds,['cooperative.task-contract']);
});

test('follow-up holds for check-origin, closed, unknown, empty or already-named findings',async t=>{
 for(const [name,mutate] of [
  ['check-origin',f=>f.state.findings[0].origin='check'],
  ['closed',f=>f.state.findings[0].status='closed'],
  ['unknown',f=>f.task.followUp.findingIds=['unknown']],
  ['empty',f=>f.task.followUp.findingIds=[]],
  ['already-named',f=>f.state.tasks.push({...structuredClone(f.task),id:'FU0'})],
 ])await t.test(name,()=>{
  const f=followUpFixture();
  mutate(f);
  assert.deepEqual(gate({...f,request:f.registration}).ruleIds,['cooperative.task-contract']);
 });
});

test('follow-up requires empty requiredChecks',()=>{
 const f=followUpFixture();
 f.task.requiredChecks.push(f.state.tasks[0].requiredChecks[0]);
 assert.deepEqual(gate({...f,request:f.registration}).ruleIds,['cooperative.task-contract']);
});

test('follow-up holds while a non-follow-up task is not committed',()=>{
 const f=followUpFixture();
 f.state.tasks[0].status='accepted';
 assert.deepEqual(gate({...f,request:f.registration}).ruleIds,['cooperative.task-contract']);
});

test('final correction recheck allows a pending follow-up task',()=>{
 const f=followUpFixture('final','review');
 f.state.tasks.push(f.task);
 Object.assign(f.state.findings[0],{status:'resolved',resolutionRef:'fix',resolutionActor:{id:'implementer2',role:'implementer'},changeFingerprint:hash});
 f.request.arguments.findingIds=['F1'];
 const intent=prepared(f);
 const d=result(f,intent);
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(d.proposedTransition.findings[0].status,'closed');
});

test('initial final review holds with a pending follow-up task',()=>{
 const f=followUpFixture('final','review');
 f.state.tasks.push(f.task);
 assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final']);
});

test('check on a follow-up task holds with the follow-up reason',()=>{
 const f=followUpFixture();
 f.state.tasks.push(f.task);
 f.request.taskId='FU1';
 const d=gate(f);
 assert.equal(d.decision,'hold');
 assert.deepEqual(d.ruleIds,['cooperative.verification-follow-up']);
 assert.equal(d.reason,'A follow-up task has no task Tester check; recheck its findings with the role that found them');
});

test('only the follow-up Implementer resolves its findings',()=>{
 const f=followUpFixture();
 f.state.tasks.push(f.task);
 f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
 const actor={id:'implementer1',role:'implementer'};
 f.request={requestId:'resolve:FU1',expectedRevision:1,actor:f.request.actor,operation:'verification-record',evidence:{kind:'finding',messageRef:'fix',data:{action:'resolve',id:'F1',actor,changeFingerprint:hash}}};
 assert.deepEqual(gate(f).ruleIds,['cooperative.finding-resolution']);
 actor.id='implementer2';
 const d=gate(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(d.proposedTransition.finding.status,'resolved');
});

test('task registration explains a missing required check without followUp',()=>{
 const f=followUpFixture();
 delete f.task.followUp;
 const d=gate({...f,request:f.registration});
 assert.equal(d.decision,'hold');
 assert.deepEqual(d.ruleIds,['cooperative.task-contract']);
 assert.equal(d.reason,'A task without followUp requires requiredChecks; register a correction of final findings as a follow-up task with followUp: {findingIds}');
});

test('follow-up registration reports contract failures in order',async t=>{
 const hasChecks=f=>f.task.requiredChecks.push(f.state.tasks[0].requiredChecks[0]);
 const uncommitted=f=>{
  f.state.tasks[0].status='accepted';
  f.state.tasks.push({...f.state.tasks[0],id:'T2',status:'pending'});
 };
 const checkOrigin=f=>f.state.findings[0].origin='check';
 const closed=f=>f.state.findings[0].status='closed';
 const owned=f=>f.state.tasks.push({...structuredClone(f.task),id:'FU0'});
 const checksReason='A follow-up task requires requiredChecks: []; the final recheck of its findings replaces task Tester checks';
 const uncommittedReason='Commit every plan task before registering a follow-up task; not committed: T1, T2';
 const originReason='Finding F1 is not a final-test or final-review finding; record the final check or review and open the finding from it';
 const formatReason='followUp must be {findingIds} with at least one unique finding ID';
 for(const [name,mutate,reason] of [
  ['required checks',hasChecks,checksReason],
  ['uncommitted plan tasks',uncommitted,uncommittedReason],
  ['check origin',checkOrigin,originReason],
  ['closed finding',closed,'Finding F1 is already closed'],
  ['unknown finding',f=>f.task.followUp.findingIds=['unknown'],'Unknown finding unknown'],
  ['another follow-up owns finding',owned,'Finding F1 already belongs to follow-up task FU0'],
  ['unexpected key',f=>f.task.followUp.extra=true,formatReason],
  ['non-list findings',f=>f.task.followUp.findingIds='F1',formatReason],
  ['duplicate findings',f=>f.task.followUp.findingIds=['F1','F1'],formatReason],
  ['empty findings short-circuit other failures',f=>{
   hasChecks(f);
   uncommitted(f);
   f.task.followUp.findingIds=[];
  },formatReason],
  ['multiple contract failures',f=>{
   hasChecks(f);
   uncommitted(f);
   checkOrigin(f);
   f.task.followUp.findingIds.push('unknown');
  },[checksReason,uncommittedReason,originReason,'Unknown finding unknown'].join('; ')],
 ])await t.test(name,()=>{
  const f=followUpFixture();
  mutate(f);
  const d=gate({...f,request:f.registration});
  assert.equal(d.decision,'hold');
  assert.deepEqual(d.ruleIds,['cooperative.task-contract']);
  assert.equal(d.reason,reason);
 });
});

test('verification preparation explains actor independence failures',async t=>{
 const reusedReason='Verification actor qa1 was already used with another role or, as a Tester, for another task; use a fresh tester';
 for(const [name,mutate,reason] of [
  ['role mismatch',f=>f.request.arguments.actor.role='reviewer','Verification actor role must be tester for check; final findings use a followUp task and a recheck by the role that found them'],
  ['same actor',f=>f.request.arguments.actor.id=f.request.actor.id,'The verification actor must differ from the Orchestrator actor'],
  ['invalid actor',f=>f.request.arguments.actor.id='','Verification actor must be {id, role} with a non-empty id'],
  ['assigned agent',f=>f.request.arguments.actor.id=f.state.assignments[0].agentId,'Verification actor implementer1 is an assigned agent; use an independent tester'],
  ['actor reused with another role',f=>f.state.intents.push({verificationActor:{id:'qa1',role:'reviewer'},taskId:'T1'}),reusedReason],
  ['Tester reused for another task',f=>f.state.checks.push({verificationActor:{id:'qa1',role:'tester'},taskId:'T2'}),reusedReason],
 ])await t.test(name,()=>{
  const f=fixture();
  mutate(f);
  const d=gate(f);
  assert.equal(d.decision,'hold');
  assert.deepEqual(d.ruleIds,['cooperative.verification-independence']);
  assert.equal(d.reason,reason);
 });
});

const planningDocuments=(dir=hostPath('/workspace'))=>['plan','spec'].map(kind=>({
 kind,path:path.join(dir,kind+'.md'),gitPath:kind+'.md',commit:'a'.repeat(40),contentHash:hash,approvalRef:'approved',
}));

test('taskDocumentPaths and approvedDocumentPaths read approval documents',async()=>{
 const {taskDocumentPaths,approvedDocumentPaths}=await import('../../lib/runtime/assignment.mjs');
 const state={records:[
  {kind:'approval',data:{documents:[{path:hostPath('/w/spec.md')},{path:hostPath('/w/plan.md')}]}},
  {kind:'approval',data:{affectedTaskIds:['T9'],documents:[{path:hostPath('/w/plan2.md')},{path:hostPath('/w/plan.md')}]}},
 ]};
 assert.deepEqual(taskDocumentPaths(state,'T1'),[hostPath('/w/spec.md'),hostPath('/w/plan.md')]);
 assert.deepEqual(approvedDocumentPaths(state),[hostPath('/w/plan.md'),hostPath('/w/plan2.md'),hostPath('/w/spec.md')]);
 assert.deepEqual(taskDocumentPaths({records:[]},'T1'),[]);
 assert.deepEqual(approvedDocumentPaths({records:[]}),[]);
});

function assertMissingDocuments(result,missing){
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.task-contract']);
 assert.equal(result.reason,'Task paths must include every approved planning document: '+missing);
}

test('task registration holds when task paths omit an approved planning document',()=>{
 const f=taskRecord(fixture(),{approvalVersion:1,documentVersion:1});
 f.state.records[0].data.documents=planningDocuments().reverse();
 const task=f.request.evidence.data.task;
 task.paths.push(hostPath('/workspace/plan.md'));
 assertMissingDocuments(gate(f),'spec.md');
 task.paths.pop();
 assertMissingDocuments(gate(f),'plan.md, spec.md');
});

test('task registration accepts all approved documents including directory bases',()=>{
 const f=taskRecord(fixture(),{approvalVersion:1,documentVersion:1});
 for(const [dir,paths] of [
  [hostPath('/workspace'),[hostPath('/workspace/plan.md'),hostPath('/workspace/spec.md')]],
  [hostPath('/workspace/docs'),[hostPath('/workspace/docs')]],
 ]){
  f.state.records[0].data.documents=planningDocuments(dir);
  f.request.evidence.data.task.paths=[hostPath('/workspace/a'),...paths];
  const d=gate(f);
  assert.equal(d.decision,'allow',d.reason);
 }
});

test('follow-up task registration enforces approved planning documents',()=>{
 const f=followUpFixture();
 f.state.records[0].data.documents=planningDocuments();
 f.task.paths.push(hostPath('/workspace/plan.md'));
 assertMissingDocuments(gate({...f,request:f.registration}),'spec.md');
});

test('re-registration of an invalidated task enforces approved planning documents',()=>{
 const f=taskRecord(fixture(),{approvalVersion:2,documentVersion:2});
 const task=f.request.evidence.data.task;
 Object.assign(f.state.records[0],{revision:2,data:{...f.state.records[0].data,documents:planningDocuments()}});
 f.state.tasks.push({...task,approvalVersion:1,documentVersion:1,status:'held',invalidated:true,invalidatedAt:2});
 task.paths=[hostPath('/workspace/a'),hostPath('/workspace/plan.md')];
 assertMissingDocuments(gate(f),'spec.md');
});

async function documentSnapshotFixture(t,files,dir=''){
 const {createTempGitRepo,isolatedGitEnv}=await import('./fixtures/temp-git-repo.mjs');
 const {execFileSync}=await import('node:child_process');
 const {writeFile}=await import('node:fs/promises');
 const root=await createTempGitRepo(t,{files});
 const {state}=fixture();
 state.target.realpath=root;
 const documents=planningDocuments(path.join(root,dir)).map(d=>({...d,gitPath:path.relative(root,d.path).split(path.sep).join('/')}));
 state.records[0].data.documents=documents;
 return {state,root,documents,read:()=>api.readCooperativeChanges({state}),
  async edit(name,staged=false){
   await writeFile(path.join(root,name),'edited');
   if(staged)execFileSync('git',['add','--',name],{cwd:root,env:isolatedGitEnv()});
  },
 };
}

test('task snapshot excludes approved documents and keeps paths',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'});
 const paths=f.state.tasks[0].paths=[path.join(f.root,'code.mjs'),...f.documents.map(d=>d.path)];
 const before=await f.read(),snapshot=before.taskSnapshots.T1;
 assert.deepEqual(snapshot.paths,paths);
 for(const key of ['index','rows'])assert.deepEqual(snapshot[key].map(row=>row.path),[path.join(f.root,'code.mjs')]);
 await f.edit('plan.md',true);
 assert.equal((await f.read()).tasks.T1,before.tasks.T1);
 await f.edit('code.mjs');
 assert.notEqual((await f.read()).tasks.T1,before.tasks.T1);
});

test('task snapshot excludes approved documents under a directory base',async t=>{
 const f=await documentSnapshotFixture(t,{'docs/plan.md':'plan','docs/note.md':'note'},'/docs');
 f.state.records[0].data.documents=f.documents.slice(0,1);
 f.state.tasks[0].paths=[path.join(f.root,'docs')];
 const {taskSnapshots:{T1}}=await f.read();
 for(const key of ['index','rows'])assert.deepEqual(T1[key].map(row=>row.path),[path.join(f.root,'docs','note.md')]);
});

test('final fingerprint excludes every approved document',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'});
 f.state.tasks[0].paths=[path.join(f.root,'code.mjs')];
 f.state.records.push({kind:'approval',data:{affectedTaskIds:['T9'],documents:[f.documents[1]]}});
 f.state.records[0].data.documents=[f.documents[0]];
 const before=await f.read();
 await f.edit('plan.md',true);
 await f.edit('spec.md');
 const after=await f.read();
 assert.equal(after.final,before.final);
 assert.notDeepEqual(after.transitionSnapshot,before.transitionSnapshot);
 await f.edit('code.mjs');
 assert.notEqual((await f.read()).final,before.final);
});

test('tasks without approved document paths keep the previous fingerprint',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'});
 f.state.tasks[0].paths=[path.join(f.root,'code.mjs')];
 const withDocuments=await f.read();
 delete f.state.records[0].data.documents;
 const withoutDocuments=await f.read();
 assert.equal(withDocuments.tasks.T1,withoutDocuments.tasks.T1);
 assert.deepEqual(withDocuments.taskSnapshots.T1,withoutDocuments.taskSnapshots.T1);
});

const stageCases={
 'new file':{change:(fs,at)=>fs.writeFile(at('new.mjs'),'new\n'),again:(fs,at)=>fs.writeFile(at('new.mjs'),'newer\n')},
 'content':{change:(fs,at)=>fs.writeFile(at('code.mjs'),'changed\n'),again:(fs,at)=>fs.writeFile(at('code.mjs'),'changed again\n')},
 'deletion':{change:(fs,at)=>fs.rm(at('code.mjs')),again:(fs,at)=>fs.writeFile(at('code.mjs'),'back\n')},
 'rename':{change:(fs,at)=>fs.rename(at('code.mjs'),at('moved.mjs')),again:(fs,at)=>fs.rm(at('moved.mjs'))},
 'mode':{change:(fs,at)=>fs.chmod(at('code.mjs'),0o755),again:(fs,at)=>fs.chmod(at('code.mjs'),0o644)},
};
async function stageFixture(t,files){
 const fs=await import('node:fs/promises');
 const {execFileSync}=await import('node:child_process');
 const {isolatedGitEnv}=await import('./fixtures/temp-git-repo.mjs');
 const f=await documentSnapshotFixture(t,files);
 f.state.tasks[0].paths=[path.join(f.root,'src')];
 const git=(...args)=>execFileSync('git',['-c','user.name=ARC Fixture','-c','user.email=fixture@example.invalid',...args],{cwd:f.root,env:isolatedGitEnv()});
 return {fs,git,at:name=>path.join(f.root,'src',name),read:f.read,state:f.state,task:async()=>(await f.read()).tasks.T1};
}
for(const [name,{change,again}] of Object.entries(stageCases))test(`task fingerprint is equal before staging, after staging and after commit (${name})`,{skip:name==='mode'&&process.platform==='win32'},async t=>{
 const {fs,git,at,task}=await stageFixture(t,{'src/code.mjs':'code\n','src/keep.mjs':'keep\n'});
 const original=await task();
 await change(fs,at);
 const unstaged=await task();
 assert.notEqual(unstaged,original);
 git('add','-A','--','src');
 assert.equal(await task(),unstaged);
 git('commit','-qm','change');
 assert.equal(await task(),unstaged);
 await again(fs,at);
 assert.notEqual(await task(),unstaged);
});
const ignoredModeCases={
 'content of a 100644 file':{change:(fs,at)=>fs.writeFile(at('code.mjs'),'changed\n')},
 'new file':{change:(fs,at)=>fs.writeFile(at('new.mjs'),'new\n')},
 'content of a 100755 file':{executable:true,change:(fs,at)=>fs.writeFile(at('code.mjs'),'changed\n')},
};
for(const [name,{executable,change}] of Object.entries(ignoredModeCases))test(`core.fileMode=false keeps the task fingerprint equal through staging and commit (${name})`,async t=>{
 const {fs,git,at,task}=await stageFixture(t,{'src/code.mjs':'code\n'});
 git('config','core.fileMode','false');
 if(executable){
  git('update-index','--chmod=+x','src/code.mjs');
  git('commit','-qm','executable');
 }
 const original=await task();
 await change(fs,at);
 const unstaged=await task();
 assert.notEqual(unstaged,original);
 git('add','-A','--','src');
 assert.equal(await task(),unstaged);
 git('commit','-qm','change');
 assert.equal(await task(),unstaged);
});
test('core.fileMode=false puts the executable index mode in task rows only',async t=>{
 const {git,at,read}=await stageFixture(t,{'src/code.mjs':'code\n','src/keep.mjs':'keep\n'});
 git('config','core.fileMode','false');
 const plain=await read();
 git('update-index','--chmod=+x','src/code.mjs');
 const executable=await read();
 assert.notEqual(executable.tasks.T1,plain.tasks.T1);
 assert.notEqual(executable.content.tasks.T1,plain.content.tasks.T1);
 assert.deepEqual(executable.taskSnapshots.T1.rows.map(row=>[row.path,row.indexMode]),[[at('code.mjs'),'100755'],[at('keep.mjs'),undefined]]);
 assert.equal(JSON.stringify(executable.transitionSnapshot).includes('indexMode'),false);
 git('config','core.fileMode','true');
 const observed=await read();
 assert.equal(executable.final,observed.final);
 assert.equal(plain.content.tasks.T1,observed.content.tasks.T1);
 assert.deepEqual(executable.transitionSnapshot,observed.transitionSnapshot);
 git('config','core.fileMode','false');
 git('update-index','--chmod=-x','src/code.mjs');
 assert.equal((await read()).tasks.T1,plain.tasks.T1);
});
for(const [name,args] of Object.entries({'true':['core.fileMode','true'],'unset':['--unset-all','core.fileMode']}))test(`core.fileMode ${name} keeps the index mode out of the task fingerprint`,async t=>{
 const {git,read}=await stageFixture(t,{'src/code.mjs':'code\n'});
 git('config','core.fileMode','true');
 git('config',...args);
 const before=await read();
 git('update-index','--chmod=+x','src/code.mjs');
 const after=await read();
 assert.equal(after.tasks.T1,before.tasks.T1);
 assert.notEqual(after.final,before.final);
 assert.equal(after.taskSnapshots.T1.rows.some(row=>Object.hasOwn(row,'indexMode')),false);
});
test('a failed core.fileMode query stops the verification read',async t=>{
 const {state}=await stageFixture(t,{'src/code.mjs':'code\n'});
 const read=config=>api.readCooperativeChanges({state,gitRunner:({args})=>args.includes('core.fileMode')?config:{status:0,stdout:Buffer.from(args.includes('--stage')?`100644 ${'a'.repeat(40)} 0\tsrc/code.mjs\0`:'src/code.mjs\0')}});
 for(const failed of [{status:128},{status:null},{status:1,error:Error('spawn')},{status:0,error:Error('timeout'),stdout:Buffer.from('true\n')},{status:0,stdout:undefined}])await assert.rejects(read({stdout:Buffer.alloc(0),...failed}),/file mode query failed/);
 assert.ok((await read({status:1,stdout:Buffer.alloc(0)})).tasks.T1);
});
test('an ignored new file enters the task fingerprint only when it is staged',async t=>{
 const {fs,git,at,task}=await stageFixture(t,{'.gitignore':'src/ignored.mjs\n','src/code.mjs':'code\n'});
 const original=await task();
 await fs.writeFile(at('ignored.mjs'),'ignored\n');
 assert.equal(await task(),original);
 git('add','-f','--','src/ignored.mjs');
 const staged=await task();
 assert.notEqual(staged,original);
 git('commit','-qm','ignored');
 assert.equal(await task(),staged);
});

test('changes report the final fingerprint from before a recorded correction commit',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'}),{state}=f;
 state.tasks[0].paths=[path.join(f.root,'code.mjs')];
 state.target.head='a'.repeat(40);
 const reviewed=await f.read();
 assert.equal(Object.hasOwn(reviewed,'finalBeforeCommit'),false);
 state.tasks[0].followUp={findingIds:['F1']};
 state.target.head='b'.repeat(40);
 state.commits=[{taskId:'T1',commit:state.target.head,observationSource:'local-git',acceptanceId:'accept1'}];
 state.acceptances=[{id:'accept1',taskId:'T1',finalFingerprint:reviewed.final,descriptor:{parent:'a'.repeat(40)}}];
 const committed=await f.read();
 assert.notEqual(committed.final,reviewed.final);
 assert.equal(committed.finalBeforeCommit,reviewed.final);
 assert.deepEqual(api.committedFinalCorrection(state),{parent:'a'.repeat(40),finalFingerprint:reviewed.final});
 for(const mutate of [
  s=>{s.commits[0].observationSource='operator';},
  s=>{s.commits[0].commit='c'.repeat(40);},
  s=>{delete s.tasks[0].followUp;},
  s=>{s.commits[0].acceptanceId='missing';},
  s=>{delete s.acceptances[0].finalFingerprint;},
  s=>{delete s.acceptances[0].descriptor.parent;},
  s=>{s.commits=[];},
 ]){
  const changed=structuredClone(state);
  mutate(changed);
  assert.equal(api.committedFinalCorrection(changed),null);
 }
 await f.edit('code.mjs');
 assert.notEqual((await f.read()).finalBeforeCommit,reviewed.final);
});

test('only status may use the fingerprint from before the correction commit',async t=>{
 const resolved={status:'resolved',resolutionRef:'fix',resolutionActor:{id:'implementer2',role:'implementer'},changeFingerprint:hash};
 await t.test('correction recheck',()=>{
  const f=followUpFixture('final','review');
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks.push(f.task);
  Object.assign(f.state.findings[0],resolved);
  f.request.arguments.findingIds=['F1'];
  assert.equal(gate(f).decision,'allow');
  f.request.arguments.changeFingerprint=other;
  assert.deepEqual(gate(f).ruleIds,['cooperative.verification-fingerprint']);
 });
 await t.test('initial final review',()=>{
  const f=fixture('final','review');
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks[0].status='accepted';
  f.state.checks=[{id:'c1',scope:'task',taskId:'T1',operation:'check',status:'passed',verdict:'proven',resultRef:'tester',verificationActor:{id:'qa1',role:'tester'},descriptor:f.state.tasks[0].requiredChecks[0],changeFingerprint:hash}];
  const allowed=gate(f);
  assert.equal(allowed.decision,'allow',allowed.reason);
  f.request.arguments.changeFingerprint=other;
  assert.deepEqual(gate(f).ruleIds,['cooperative.verification-fingerprint']);
 });
 await t.test('finding resolution',()=>{
  const f=followUpFixture();
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks.push(f.task);
  f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
  const data={action:'resolve',id:'F1',actor:{id:'implementer2',role:'implementer'},changeFingerprint:hash};
  f.request={requestId:'resolve:FU1',expectedRevision:1,actor:f.request.actor,operation:'verification-record',evidence:{kind:'finding',messageRef:'fix',data}};
  assert.equal(gate(f).decision,'allow');
  data.changeFingerprint=other;
  assert.deepEqual(gate(f).ruleIds,['cooperative.finding-resolution']);
 });
 await t.test('follow-up acceptance',async()=>{
  const {evaluateCooperativeAcceptance}=await import('../../lib/runtime/acceptance.mjs');
  const f=followUpFixture();
  f.evidence.changes.finalBeforeCommit=other;
  f.state.tasks.push(f.task);
  f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
  Object.assign(f.state.findings[0],resolved,{status:'closed',recheckRef:'review',recheckActor:{id:'reviewer1',role:'reviewer'}});
  const request={requestId:'accept',expectedRevision:1,actor:f.request.actor,taskId:'FU1',operation:'accept',arguments:{messageRef:'accepted',criteria:f.task.criteria,checkIds:[],findingIds:['F1'],changeFingerprint:hash}};
  const accept=()=>evaluateCooperativeAcceptance({state:f.state,request,evidence:f.evidence});
  assert.equal(accept().reason,'Actual Git target index diff and exact paths required','current evidence reaches the Git check');
  f.state.findings[0].changeFingerprint=other;
  const held=accept();
  assert.deepEqual(held.ruleIds,['cooperative.acceptance']);
  assert.equal(held.reason,'Exact criteria, current required Tester checks and closed findings required');
 });
});

function finalTesterFixture(){
 const f=fixture('final','check');
 f.state.tasks[0].status='accepted';
 f.state.tasks[0].requiredChecks=[];
 f.request.arguments.descriptor={kind:'final-test',finalScope:'initial'};
 return f;
}

test('initial final Tester prepares and records failure or unverified evidence',()=>{
 for(const [status,verdict] of [['failed','unmet'],['succeeded','unverified']]){
  const f=finalTesterFixture();
  const outcome=result(f,prepared(f),status,verdict);
  assert.equal(outcome.decision,'hold');
  assert.deepEqual(outcome.proposedTransition.findings.map(x=>x.origin),status==='failed'?['final-test']:[]);
 }
 const f=finalTesterFixture();
 f.state.tasks[0].status='pending';
 assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final']);
 f.state.tasks[0].status='accepted';
 f.state.tasks[0].requiredChecks=fixture().state.tasks[0].requiredChecks;
 assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final-checks']);
});

test('final Tester and initial review holds explain the exact prerequisite',()=>{
 const cases=[
  ['verification-final','Final-mode Tester check takes no taskId',f=>f.request.taskId='T1'],
  ['verification-final','finalScope recheck requires findingIds of resolved final-test findings; initial takes no findingIds',f=>f.request.arguments.findingIds=['F1']],
  ['verification-final-test','The final review has begun; correct final Reviewer findings through Implementer and a final Reviewer recheck',f=>f.state.intents.push({operation:'review',scope:'final'})],
  ['verification-final-test','Initial final review requires concluded final-mode Tester work; open findings: F1; unrecorded checks: pending',f=>{
   Object.assign(f.request,fixture('final','review').request);
   f.state.findings.push({id:'F1',origin:'final-test',status:'open',scope:'final'});
   f.state.intents.push({requestId:'pending',operation:'check',scope:'final',status:'unknown'});
  }],
 ];
 for(const [rule,reason,mutate] of cases){
  const f=finalTesterFixture();
  mutate(f);
  const out=gate(f);
  assert.deepEqual(out.ruleIds,['cooperative.'+rule]);
  assert.equal(out.reason,reason);
 }
 const opening=finalTesterFixture();
 opening.state.intents.push({operation:'review',scope:'final',stale:true});
 assert.equal(gate(opening).decision,'allow');
 opening.state.checks.push({id:'check',operation:'check',scope:'final'});
 opening.state.intents[0].stale=false;
 const open=gate({...opening,request:{...opening.request,operation:'verification-record',evidence:{kind:'finding',messageRef:'finding',data:{action:'open',id:'F1',checkId:'check',message:'failure'}}}});
 assert.deepEqual(open.ruleIds,['cooperative.verification-final-test']);
 assert.equal(open.reason,'The final review has begun; correct final Reviewer findings through Implementer and a final Reviewer recheck');
 const f=followUpFixture();
 f.state.findings.push({id:'F2',origin:'final-test',scope:'final',status:'open'});
 f.task.followUp.findingIds.push('F2');
 const out=gate({...f,request:f.registration});
 assert.deepEqual(out.ruleIds,['cooperative.task-contract']);
 assert.equal(out.reason,'A follow-up task takes findings of one origin; separate final-test and final-review findings');
});

test('failed final Tester recheck can be corrected with both findings in the same follow-up',()=>{
 const f=followUpFixture('final','check');
 const resolver={id:'follow-up-implementer',role:'implementer'};
 f.state.assignments.push({taskId:f.task.id,agentId:resolver.id,status:'active'});
 f.state.findings[0].origin='final-test';
 f.state.tasks.push(f.task);
 const resolve=id=>{
  const out=gate({...f,request:{...f.registration,evidence:{kind:'finding',messageRef:'fix',data:{action:'resolve',id,actor:resolver,changeFingerprint:hash}}}});
  assert.equal(out.decision,'allow',out.reason);
  f.state.findings[f.state.findings.findIndex(x=>x.id===id)]=out.proposedTransition.finding;
 };
 f.request.arguments.descriptor={kind:'final-test',finalScope:'recheck'};
 f.request.arguments.findingIds=['F1'];
 resolve('F1');
 f.state.findings[0].changeFingerprint=other;
 assert.deepEqual(gate(f).ruleIds,['cooperative.finding-recheck']);
 resolve('F1');
 f.request.arguments.actor.role='reviewer';
 assert.deepEqual(gate(f).ruleIds,['cooperative.verification-independence']);
 f.request.arguments.actor.role='tester';
 const first=prepared(f),failed=result(f,first,'failed','unmet');
 first.status='failed';
 f.state.findings.push(...failed.proposedTransition.findings);
 f.request.requestId='second';
 for(const finding of f.state.findings)resolve(finding.id);
 assert.deepEqual(gate(f).ruleIds,['cooperative.finding-recheck']);
 f.request.arguments.findingIds=f.state.findings.map(x=>x.id);
 const second=prepared(f);
 const {scope,descriptor,changeFingerprint}=f.request.arguments;
 const wrongActor=gate({...f,request:{...f.request,operation:'verification-result',intentId:second.requestId,result:{status:'succeeded',messageRef:'wrong-actor',data:{scope,descriptor,changeFingerprint,actor:{id:'reviewer',role:'reviewer'},verdict:'proven'}}}});
 assert.equal(wrongActor.decision,'hold');
 assert.deepEqual(wrongActor.proposedTransition.findings,[]);
 const passed=result(f,second);
 assert.equal(passed.decision,'allow',passed.reason);
 assert.deepEqual(passed.proposedTransition.findings.map(x=>[x.status,x.recheckActor.role]),[['closed','tester'],['closed','tester']]);
});

test('content fingerprint follows path, bytes and execute permission only',()=>{
 const root=path.resolve('/repo'),row=(name,over={})=>({path:path.join(root,name),hash:'sha256:'+'1'.repeat(64),executable:false,...over});
 const base=contentFingerprint([row('a'),row('b')],root);
 assert.equal(contentFingerprint([row('b'),row('a'),{path:path.join(root,'gone'),deleted:true}],root),base);
 assert.equal(contentFingerprint([{...row('a'),mode:0o600,indexMode:'100644'},row('b')],root),base);
 for(const changed of [[row('a')],[row('a'),row('c')],[row('a'),row('b',{executable:true})],[row('a'),row('b',{hash:'sha256:'+'2'.repeat(64)})]])
  assert.notEqual(contentFingerprint(changed,root),base);
});

test('final content excludes approved documents and stays equal through staging',async t=>{
 const f=await documentSnapshotFixture(t,{'code.mjs':'code','plan.md':'plan','spec.md':'spec'});
 f.state.tasks[0].paths=[path.join(f.root,'code.mjs')];
 const before=await f.read();
 assert.match(before.content.final,/^sha256:[a-f0-9]{64}$/);
 await f.edit('plan.md',true);
 assert.equal((await f.read()).content.final,before.content.final);
 await f.edit('code.mjs');
 const unstaged=await f.read();
 assert.notEqual(unstaged.content.final,before.content.final);
 await f.edit('code.mjs',true);
 const staged=await f.read();
 assert.equal(staged.content.final,unstaged.content.final);
 assert.notEqual(staged.final,unstaged.final);
});

test('path content covers only the given paths',async t=>{
 const f=await documentSnapshotFixture(t,{'src/a.mjs':'a','other.mjs':'o','plan.md':'plan','spec.md':'spec'});
 const read=()=>api.readContentFingerprint({root:f.root,paths:['src/']});
 const before=await read();
 await f.edit('other.mjs');
 assert.equal(await read(),before);
 await f.edit('src/a.mjs');
 assert.notEqual(await read(),before);
});

test('path content of the whole worktree sees every file',async t=>{
 const f=await documentSnapshotFixture(t,{'src/a.mjs':'a','other.mjs':'o','plan.md':'plan','spec.md':'spec'});
 const read=()=>api.readContentFingerprint({root:f.root,paths:['.']});
 for(const name of ['src/a.mjs','other.mjs','untracked.mjs']){const before=await read();await f.edit(name);assert.notEqual(await read(),before,name);}
});

function stagedFixture(origin='final-review'){
 const f=followUpFixture('final','check');
 f.state.tasks.push(f.task);
 f.state.assignments.push({taskId:'FU1',agentId:'implementer2',status:'active',source:'operator-attested'});
 Object.assign(f.state.findings[0],{origin,status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer2',role:'implementer'},recheckRef:'pass',changeFingerprint:other});
 if(origin==='final-review')f.state.intents.push({requestId:'review1',operation:'review',scope:'final',status:'succeeded'});
 f.request.arguments.descriptor={kind:'final-test',finalScope:'staged'};
 f.evidence.changes.content={tasks:{},final:other};
 return f;
}

test('a staged check prepares for a pending follow-up even after the final review began',()=>{
 for(const origin of ['final-test','final-review']){
  const f=stagedFixture(origin),out=result(f,prepared(f));
  assert.equal(out.decision,'allow',out.reason);
  assert.equal(out.proposedTransition.check.contentFingerprint,other);
  assert.deepEqual(out.proposedTransition.findings,[]);
 }
});

test('a staged check needs one pending follow-up with every finding closed',()=>{
 for(const [name,mutate] of [
  ['open finding',f=>f.state.findings[0].status='resolved'],
  ['finding IDs',f=>f.request.arguments.findingIds=['F1']],
  ['no pending follow-up',f=>f.state.tasks.at(-1).status='committed'],
  ['two pending follow-ups',f=>f.state.tasks.push({...structuredClone(f.task),id:'FU2',followUp:{findingIds:['F2']}})],
 ]){
  const f=stagedFixture();mutate(f);
  assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final-staged'],name);
 }
 const f=stagedFixture();f.state.tasks[0].status='pending';
 assert.deepEqual(gate(f).ruleIds,['cooperative.verification-final']);
});

test('a failed staged check reopens the findings for the role that found them',()=>{
 for(const origin of ['final-test','final-review']){
  const f=stagedFixture(origin),out=result(f,prepared(f),'failed','unmet');
  assert.deepEqual(out.proposedTransition.findings.map(finding=>[finding.id,finding.origin,finding.status]),
   [['verify:failure',origin,'open'],['F1',origin,'open']]);
 }
});

for(const [name,change] of Object.entries({
 'new file':(fs,at)=>fs.writeFile(at('new.mjs'),'new\n'),
 'deletion':(fs,at)=>fs.rm(at('code.mjs')),
 'mode':(fs,at)=>fs.chmod(at('code.mjs'),0o755),
 'spaces and non-ASCII names':(fs,at)=>fs.writeFile(at('새 파일 1.mjs'),'new\n'),
}))test(`final and path content are equal before and after staging (${name})`,{skip:name==='mode'&&process.platform==='win32'},async t=>{
 const {fs,git,at,read,state}=await stageFixture(t,{'src/code.mjs':'code\n','src/keep.mjs':'keep\n'});
 const both=async()=>[(await read()).content.final,await api.readContentFingerprint({root:state.target.realpath,paths:['src']})];
 const original=await both();
 await change(fs,at);
 const unstaged=await both();
 assert.notEqual(unstaged[0],original[0]);
 assert.notEqual(unstaged[1],original[1]);
 git('add','-A','--','src');
 assert.deepEqual(await both(),unstaged);
});

test('path content ignores name prefixes and other files, and rejects links and unsafe paths',{skip:process.platform==='win32'},async t=>{
 const {fs,at,state}=await stageFixture(t,{'src/a':'a','src/ab':'ab'});
 const read=(paths=['src/a'])=>api.readContentFingerprint({root:state.target.realpath,paths});
 const before=await read();
 await fs.writeFile(at('ab'),'changed');
 await fs.symlink('a',at('link'));
 assert.equal(await read(),before);
 await assert.rejects(read(['src']),/symlink/);
 for(const paths of [[],undefined,[''],['/src'],['../src'],['src/../ab'],['./'],['.','src'],['src/.']])await assert.rejects(api.readContentFingerprint({root:state.target.realpath,paths}),/Invalid content paths/);
});

test('final checks and the findings they close carry the final content',()=>{
 const f=followUpFixture('final','check');
 f.state.tasks.push(f.task);
 Object.assign(f.state.findings[0],{origin:'final-test',status:'resolved',resolutionRef:'fix',resolutionActor:{id:'implementer2',role:'implementer'},changeFingerprint:hash});
 f.request.arguments.descriptor={kind:'final-test',finalScope:'recheck'};
 f.request.arguments.findingIds=['F1'];
 f.evidence.changes.content={tasks:{},final:other};
 const {check,findings}=result(f,prepared(f)).proposedTransition;
 assert.equal(check.contentFingerprint,other);
 assert.deepEqual(findings.map(finding=>[finding.id,finding.status,finding.contentFingerprint]),[['F1','closed',other]]);
});

// Apply a recorded outcome as the workflow command does: the intent status, then findings by ID.
function applyOutcome(f,intent,{result,findings}){
 intent.status=result.status;
 for(const finding of findings){
  const index=f.state.findings.findIndex(x=>x.id===finding.id);
  if(index<0)f.state.findings.push(finding);else f.state.findings[index]=finding;
 }
}
function recordFailure(f,intent,{status='failed',changeFingerprint=hash}={}){
 const {actor}=f.request.arguments,{descriptor,scope}=intent;
 const out=gate({...f,request:{...f.request,operation:'verification-result',intentId:intent.requestId,result:{status,messageRef:'result:'+status,data:{actor,descriptor,scope,changeFingerprint,verdict:'unmet'}}}});
 applyOutcome(f,intent,out.proposedTransition);
 return out.proposedTransition.findings;
}
function resolveFindings(f,ids,id){
 for(const findingId of ids){
  const out=gate({...f,request:{...f.registration,evidence:{kind:'finding',messageRef:'fix:'+findingId,data:{action:'resolve',id:findingId,actor:{id,role:'implementer'},changeFingerprint:hash}}}});
  assert.equal(out.decision,'allow',out.reason);
  f.state.findings[f.state.findings.findIndex(x=>x.id===findingId)]=out.proposedTransition.finding;
 }
}
function recheckFindings(f,origin,findingIds){
 const review=origin==='final-review';
 const again={...f,request:{...f.request,requestId:'recheck',operation:review?'review':'check',arguments:{scope:'final',changeFingerprint:hash,findingIds,
  actor:review?{id:'reviewer1',role:'reviewer'}:{id:'qa1',role:'tester'},
  descriptor:review?{kind:'source-review',paths:[hostPath('/workspace/b')]}:{kind:'final-test',finalScope:'recheck'}}}};
 const intent=prepared(again),out=result(again,intent);
 assert.equal(out.decision,'allow',out.reason);
 applyOutcome(f,intent,out.proposedTransition);
 assert.deepEqual(f.state.findings.map(finding=>finding.status),f.state.findings.map(()=>'closed'));
}
const findingRows=findings=>findings.map(({id,origin,status})=>[id,origin,status]);

for(const origin of ['final-test','final-review'])for(const [name,first,recorded] of [
 ['a wrong fingerprint',{changeFingerprint:other},'mismatch'],
 ['an unknown status',{status:'unknown'},'unknown'],
])for(const resolvedBetween of [false,true])test(`a staged failure recorded again after ${name} can still be closed (${origin}${resolvedBetween?', resolved in between':''})`,()=>{
 const f=stagedFixture(origin),intent=prepared(f),ids=['F1','verify:failure'];
 recordFailure(f,intent,first);
 assert.equal(intent.status,recorded);
 if(resolvedBetween)resolveFindings(f,ids,'implementer2');
 const before=structuredClone(f.state.findings);
 recordFailure(f,intent);
 assert.equal(intent.status,'failed');
 assert.deepEqual(findingRows(f.state.findings),ids.map(id=>[id,origin,resolvedBetween?'resolved':'open']));
 if(resolvedBetween)assert.deepEqual(f.state.findings,before);
 else resolveFindings(f,ids,'implementer2');
 recheckFindings(f,origin,ids);
 assert.equal(gate({...f,request:{...f.request,requestId:'staged-again'}}).decision,'allow');
});

for(const [origin,reviewBegun] of [['final-test',false],['final-review',true]])test(`a failed staged check without a pending follow-up opens only its own finding for ${origin}`,()=>{
 const f=stagedFixture(origin),intent=prepared(f),id='verify:failure';
 assert.equal(f.state.intents.some(x=>x.operation==='review'),reviewBegun);
 f.state.tasks.at(-1).status='committed';
 assert.deepEqual(findingRows(recordFailure(f,intent)),[[id,origin,'open']]);
 assert.equal(f.state.findings[0].status,'closed');
 const task={...structuredClone(f.task),id:'FU2',status:'pending',followUp:{findingIds:[id]}};
 const registered=gate({...f,request:{...f.registration,evidence:{kind:'acceptance-evidence',messageRef:'task:FU2',data:{kind:'task',task}}}});
 assert.equal(registered.decision,'allow',registered.reason);
 f.state.tasks.push(registered.proposedTransition.task);
 f.state.assignments.push({taskId:'FU2',agentId:'implementer3',status:'active',source:'operator-attested'});
 resolveFindings(f,[id],'implementer3');
 recheckFindings(f,origin,[id]);
});
