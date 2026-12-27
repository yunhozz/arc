import test from 'node:test';
import assert from 'node:assert/strict';
const plannerApi=await import('../../lib/runtime/evaluate.mjs');
const api=await import('../../lib/runtime/assignment.mjs').catch(()=>({}));
const hash='sha256:'+'a'.repeat(64),commit='b'.repeat(40);
function fixture(planningDocuments=[['spec','spec.md'],['plan','plan.md']]){
 const target={realpath:'/workspace',gitCommonDir:'/common',gitDir:'/common',head:commit,branch:'main'};
 const documents=planningDocuments.map(([kind,gitPath])=>({kind,path:'/workspace/'+gitPath,gitPath,contentHash:hash,approvalRef:'approved',commit}));
 const arguments_={role:'implementer',paths:['/workspace/code.mjs'],operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'native:1'};
 const state={mode:'plan',target,targetVersion:1,scopeVersion:0,revision:1,tasks:[{id:'T1',paths:['/workspace/code.mjs'],status:'pending',criteria:['works'],requiredChecks:[],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1}],intents:[],assignments:[],records:[{kind:'approval',messageRef:'approved',source:'operator-attested',targetVersion:1,scopeVersion:0,data:{approvalVersion:1,documentVersion:1,documents}}]};
 const request={requestId:'assign1',expectedRevision:1,actor:{id:'operator'},operation:'assign-agent',taskId:'T1',arguments:arguments_};
 const observations={target,git:{target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit,paths:documents.map(d=>d.gitPath),documents}}};
 return {state,request,observations};
}
const prepare=f=>{assert.equal(typeof api.prepareCooperativeAssignment,'function','assignment gate must exist');return api.prepareCooperativeAssignment(f);};
const C1='d'.repeat(40),newHash='sha256:'+'c'.repeat(64);
const progress={currentHash:newHash,headHash:newHash,touchingCommits:[C1],progressOnly:true};
const uncommitted='Uncommitted approved document changes require a task commit or a plan revision';
const outside='Approved document changed outside CLI-recorded task commits under the same approval; commit each task through cooperative prepare accept, prepare commit and reconcile in the same workflow, not a direct git commit or a new workflow';
const beyond='Approved document changes beyond progress records require a revised approval';
function laterFixture(){
 const f=fixture(),{state,request,observations:{git}}=f;
 const first=state.tasks[0];
 Object.assign(first,{status:'committed',paths:['/workspace/code.mjs','/workspace/plan.md']});
 state.tasks.push({...first,id:'T2',paths:['/workspace/other.mjs','/workspace/plan.md'],status:'pending',dependencies:['T1']});
 state.commits=[{commit:C1,taskId:'T1',requestId:'commit1',acceptanceId:'accept1',paths:['code.mjs','plan.md'],observationSource:'local-git'}];
 state.intents=[{operation:'commit',requestId:'commit1',taskId:'T1',status:'succeeded'}];
 state.acceptances=[{id:'accept1',taskId:'T1',approval:structuredClone(state.records[0])}];
 request.taskId='T2';
 Object.assign(request.arguments,{paths:['/workspace/other.mjs'],correlation:'native:2'});
 Object.assign(git,{stagedPaths:[],workingPaths:[],untrackedPaths:[]});
 Object.assign(git.documents[1],structuredClone(progress));
 return f;
}
function assertDocumentHold(f,reason){
 const result=prepare(f);
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
 assert.equal(result.reason,reason);
}
test('first assignment with approved current bytes needs no history observations',()=>{
 const result=prepare(fixture());
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.assignment-prepared']);
});
test('T-4: assignment requires both approved plans',async t=>{
 const planningDocuments=[['spec','spec.md'],['plan','plan.md'],['plan','plan-b.md']];
 await t.test('complete document set allows assignment',()=>{
  const result=prepare(fixture(planningDocuments));
  assert.equal(result.decision,'allow',result.reason);
 });
 await t.test('omitting a plan holds assignment',()=>{
  const f=fixture(planningDocuments);
  f.request.arguments.documents=f.request.arguments.documents.slice(0,2);
  assertDocumentHold(f,'Exact committed planning documents for the declared depth plus current bytes must match approval');
 });
});
test('changed document without touching commits is held',()=>{
 const f=laterFixture();
 f.observations.git.documents[1].touchingCommits=[];
 assertDocumentHold(f,outside);
});
test('later task assigns after recorded progress-only commit',()=>{
 const result=prepare(laterFixture());
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.assignment-prepared']);
 assert.equal(result.proposedTransition.intent.docsCommit,commit);
});
test('later task assigns when every approved document has progress-only commits',()=>{
 const f=laterFixture();
 Object.assign(f.observations.git.documents[0],structuredClone(progress));
 f.state.commits[0].paths.push('spec.md');
 const result=prepare(f);
 assert.equal(result.decision,'allow',result.reason);
});
test('uncommitted approved document change is held',()=>{
 for(const mutate of [
  git=>git.stagedPaths=['plan.md'],
  git=>git.workingPaths=['plan.md'],
  git=>git.untrackedPaths=['plan.md'],
  git=>git.documents[1].headHash='sha256:'+'e'.repeat(64),
 ]){
  const f=laterFixture();
  mutate(f.observations.git);
  assertDocumentHold(f,uncommitted);
 }
});
test('unrelated dirty paths do not block later assignment',()=>{
 const f=laterFixture();
 Object.assign(f.observations.git,{stagedPaths:['notes.md'],workingPaths:['other.mjs'],untrackedPaths:['tmp.txt']});
 const result=prepare(f);
 assert.equal(result.decision,'allow',result.reason);
});
test('unrecorded touching commit is held',()=>{
 for(const mutate of [
  f=>f.observations.git.documents[1].touchingCommits=[C1,'e'.repeat(40)],
  f=>f.state.commits[0].observationSource='operator',
 ]){
  const f=laterFixture();
  mutate(f);
  assertDocumentHold(f,outside);
 }
});
test('touching commit under another approval is held',()=>{
 for(const mutate of [
  state=>state.acceptances[0].approval.messageRef='other',
  state=>state.acceptances[0].approval.data.documents[1].contentHash='sha256:'+'f'.repeat(64),
  state=>state.acceptances=[],
 ]){
  const f=laterFixture();
  mutate(f.state);
  assertDocumentHold(f,outside);
 }
});
test('touching commit without completed task evidence is held',()=>{
 for(const mutate of [
  state=>state.intents[0].status='unknown',
  state=>state.tasks[0].status='accepted',
  state=>state.commits[0].paths=['code.mjs'],
 ]){
  const f=laterFixture();
  mutate(f.state);
  assertDocumentHold(f,outside);
 }
 const invalidated=laterFixture();
 invalidated.state.tasks[0].invalidated=true;
 const blocked=prepare(invalidated);
 assert.equal(blocked.decision,'hold');
 assert.deepEqual(blocked.ruleIds,['cooperative.task-stale']);
 invalidated.state.tasks[1].dependencies=[];
 assertDocumentHold(invalidated,outside);
});
test('recorded commit beyond progress records is held',()=>{
 const f=laterFixture();
 f.observations.git.documents[1].progressOnly=false;
 assertDocumentHold(f,beyond);
});
test('first failing document condition decides the reason',()=>{
 const dirty=laterFixture();
 dirty.observations.git.workingPaths=['plan.md'];
 dirty.observations.git.documents[1].progressOnly=false;
 assertDocumentHold(dirty,uncommitted);
 const first=laterFixture();
 Object.assign(first.observations.git.documents[0],structuredClone(progress),{progressOnly:false});
 first.state.commits[0].paths.push('spec.md');
 assertDocumentHold(first,beyond);
});
const V2='sha256:'+'2'.repeat(64),V2P='sha256:'+'3'.repeat(64),V3='sha256:'+'4'.repeat(64);
const C2='9'.repeat(40),COPY='/common/arc/handoff/s/plan-revisions/plan.md.v2.md';
const exact='Uncommitted approved document must match the approved revision exactly';
const unstaged='Approved document revision must stay unstaged until its task commit';
const copyMissing='Approved revision copy is missing or does not match its approved hash';
const pendingPaths='Affected task must include every pending approved document revision in its paths';
function revisionRecord(id,n,{hash,affected,copy=COPY}){
 const documents=fixture().request.arguments.documents.map(d=>({...d,approvalRef:id}));
 return {kind:'approval',messageRef:id,requestId:'approval:'+id,revision:n*4,source:'operator-attested',actor:{id:'operator',role:'orchestrator'},targetVersion:1,scopeVersion:0,
  data:{approvalVersion:n,documentVersion:n,documents,affectedTaskIds:affected,documentRevision:{documents:[{kind:'plan',gitPath:'plan.md',contentHash:hash,copyPath:copy}]}}};
}
function useApproval(f,approval){
 const {state,request,observations:{git}}=f;
 const {approvalVersion,documentVersion,documents}=approval.data;
 const versions={approvalRef:approval.messageRef,approvalVersion,documentVersion};
 Object.assign(state.tasks.find(t=>t.id===request.taskId),versions);
 Object.assign(request.arguments,versions,{documents});
 git.docsCommit.documents=documents;
}
function pendingFixture(){
 const f=laterFixture(),{state,observations:{git}}=f;
 Object.assign(state.records[0],{requestId:'approval:approved',revision:1});
 state.acceptances[0].approval=structuredClone(state.records[0]);
 const v2=revisionRecord('v2',2,{hash:V2,affected:['T2']});
 state.records.push(v2);
 useApproval(f,v2);
 Object.assign(git.documents[1],{currentHash:V2,headHash:newHash,touchingCommits:[C1],copyValid:true,progressOnly:false});
 git.workingPaths=['plan.md'];
 return f;
}
function endFixture(){
 const f=pendingFixture(),{state,request}=f;
 const task=state.tasks[1],approval=state.records.at(-1);
 const intent={requestId:'assign:T2',operation:'assign-agent',taskId:'T2',status:'succeeded',revision:3,
  correlation:'native:2',paths:['/workspace/other.mjs'],documents:state.records[0].data.documents};
 const assignment={intentId:intent.requestId,taskId:'T2',agentId:'impl-T2',status:'active',source:'operator-attested'};
 state.intents.push(intent);
 state.assignments.push(assignment);
 Object.assign(task,{status:'held',invalidated:true});
 approval.revision=6;
 state.revision=6;
 request.expectedRevision=6;
 const endRequest={operation:'record',requestId:'end:T2',expectedRevision:6,actor:{id:'operator',role:'orchestrator'},
  evidence:{kind:'assignment-end',messageRef:'operator:stopped',data:{intentId:'assign:T2',taskId:'T2',agentId:'impl-T2',approvalRef:'v2'}}};
 return {...f,task,approval,intent,assignment,endRequest};
}

test('assignment end requires E1 to E4',()=>{
 const evaluate=f=>api.evaluateAssignmentEnd?.({state:f.state,request:f.endRequest});
 const allowed=evaluate(endFixture());
 assert.equal(allowed?.decision,'allow');
 assert.deepEqual(allowed.ruleIds,['cooperative.assignment']);
 assert.deepEqual(allowed.proposedTransition,{assignmentEnd:{intentId:'assign:T2',agentId:'impl-T2',
  ended:{requestId:'end:T2',messageRef:'operator:stopped',approvalRef:'v2',approvalRequestId:'approval:v2',revision:7}}});
 for(const [reason,mutations] of [
  ['Orchestrator records assignment end',[f=>{f.endRequest.actor.role='implementer';f.intent.status='unknown';}]],
  ['Active succeeded assignment required',[
   ...['prepared','unknown','mismatch'].map(status=>f=>{f.intent.status=status;}),
   f=>{f.endRequest.evidence.data.agentId='other';},
   f=>{f.endRequest.evidence.data.taskId='T9';},
   f=>{f.assignment.status='ended';f.approval.revision=2;},
  ]],
  ['Later approved document revision affecting this task required',[
   f=>{f.approval.data.affectedTaskIds=['T9'];},
   f=>{f.approval.revision=2;},
   f=>{f.approval.targetVersion=2;},
   f=>{f.approval.data.documents[0].contentHash=V3;},
   f=>{delete f.approval.data.documentRevision;f.task.status='accepted';},
  ]],
  ['Held or pending task without an unresolved commit required',[
   f=>{f.task.status='accepted';},
   ...['prepared','unknown','mismatch'].map(status=>f=>{f.state.intents.push({operation:'commit',taskId:'T2',status});}),
  ]],
 ]){
  for(const mutate of mutations){
   const f=endFixture();
   mutate(f);
   const result=evaluate(f);
   assert.equal(result.decision,'hold');
   assert.deepEqual(result.ruleIds,['cooperative.assignment']);
   assert.equal(result.reason,reason);
  }
 }
});

function discardFixture(status='mismatch'){
 const f=endFixture();
 f.intent.status=status;
 f.state.assignments=[];
 f.state.results=[];
 f.discardRequest={requestId:'discard:T2',expectedRevision:6,actor:{id:'operator',role:'orchestrator'},
  evidence:{kind:'assignment-discard',messageRef:'operator:discard',data:{intentId:'assign:T2',taskId:'T2',agentId:'impl-T2',endedRef:'native:ended',approvalRef:'user:discard'}}};
 return f;
}
const discard=f=>api.evaluateAssignmentDiscard({state:f.state,request:f.discardRequest});
const discarded={requestId:'discard:T2',messageRef:'operator:discard',endedRef:'native:ended',approvalRef:'user:discard',revision:7};

test('discard evaluation',()=>{
 for(const status of ['prepared','unknown','mismatch']){
  const result=discard(discardFixture(status));
  assert.equal(result.decision,'allow',result.reason);
  assert.deepEqual(result.ruleIds,['cooperative.assignment-discard']);
  assert.deepEqual(result.proposedTransition,{assignmentDiscard:{intentId:'assign:T2',taskId:'T2',agentIds:['impl-T2'],discarded}});
 }
 const several=discardFixture();
 several.state.results=['impl-a','impl-T2'].map(agentId=>({requestId:'assign:T2',data:{agentId}}));
 assert.deepEqual(discard(several).proposedTransition.assignmentDiscard.agentIds,['impl-a','impl-T2']);
 const never=discardFixture('prepared');
 never.discardRequest.evidence.data.agentId=null;
 assert.deepEqual(discard(never).proposedTransition.assignmentDiscard.agentIds,[]);
 for(const [reason,mutate] of [
  ['Orchestrator records assignment discard',f=>{f.discardRequest.actor.role='implementer';}],
  ...['succeeded','failed','cancelled'].map(status=>['Unresolved assignment intent required',f=>{f.intent.status=status;}]),
  ['Unresolved assignment intent required',f=>{f.discardRequest.evidence.data.taskId='T9';}],
  ['Recorded agent ID required',f=>{f.state.results=[{requestId:'assign:T2',data:{agentId:'other'}}];}],
  ['Recorded agent ID required',f=>{f.state.results=[{requestId:'assign:T2',data:{agentId:'other'}}];f.discardRequest.evidence.data.agentId=null;}],
  ...['prepared','unknown','mismatch'].map(status=>['Record the unresolved commit result before discarding the assignment',f=>{f.state.intents.push({operation:'commit',taskId:'T2',status});}]),
 ]){
  const f=discardFixture();
  mutate(f);
  const result=discard(f);
  assert.equal(result.decision,'hold');
  assert.deepEqual(result.ruleIds,['cooperative.assignment-discard']);
  assert.equal(result.reason,reason);
 }
});

test('discarded intent releases the task and path and stays terminal',()=>{
 const f=discardFixture();
 Object.assign(f.task,{status:'pending'});
 delete f.task.invalidated;
 f.request.arguments.correlation='native:2b';
 assert.equal(prepare(f).decision,'hold');
 f.state=api.applyAssignmentDiscard({state:f.state,transition:discard(f).proposedTransition.assignmentDiscard});
 assert.equal(prepare(f).decision,'allow');
 const intent=f.state.intents.find(i=>i.requestId==='assign:T2');
 assert.deepEqual([intent.status,intent.discarded],['cancelled',discarded]);
 assert.deepEqual(f.state.assignments,[{intentId:'assign:T2',taskId:'T2',agentId:'impl-T2',status:'discarded',source:'operator-attested',identityVerified:false,discarded}]);
 const late=api.recordCooperativeAssignmentResult({state:f.state,intent,observations:f.observations,result:{status:'succeeded',messageRef:'late',data:{correlation:'native:2',taskId:'T2',agentId:'impl-T2'}}});
 assert.deepEqual(late.ruleIds,['cooperative.assignment-terminal']);
});

test('assignment conflicts name their cause and next actions',()=>{
 const own={requestId:'old',operation:'assign-agent',taskId:'T0',correlation:'old',paths:['/workspace/none.mjs']};
 const conflict=(intent,{completed=false,ended=false,taskId='T1',extraIntent}={})=>{
  const f=fixture();
  f.state.intents.push({...own,...intent});
  if(extraIntent)f.state.intents.push(extraIntent);
  if(completed){
   f.state.tasks.push({...f.state.tasks[0],id:'T0',status:'committed'});
   f.state.commits=[{taskId:'T0',requestId:'commit0',observationSource:'local-git'}];
   f.state.intents.push({operation:'commit',requestId:'commit0',taskId:'T0',status:'succeeded'});
  }
  if(ended)f.state.assignments.push({intentId:'old',taskId:'T0',agentId:'a0',status:'ended',source:'operator-attested'});
  f.request.taskId=taskId;
  const result=prepare(f);
  assert.deepEqual(result.ruleIds,['cooperative.assignment-active']);
  assert.equal(result.reason,'Resolve the conflicting assignments before preparing another');
  return result.conflicts;
 };
 const open=['record-result','assignment-discard'],close=['commit-task','assignment-end'];
 for(const status of ['prepared','unknown','mismatch']){
  assert.deepEqual(conflict({status,paths:['/workspace/code.mjs']}),[{intentId:'old',taskId:'T0',status,cause:'paths',nextActions:open}]);
 }
 assert.deepEqual(conflict({status:'succeeded',taskId:'T1'})[0].nextActions,close);
 assert.equal(conflict({status:'succeeded',taskId:'T1'})[0].cause,'task');
 assert.deepEqual(conflict({status:'succeeded'},{completed:true,taskId:'T0'})[0].nextActions,['add-new-task']);
 for(const option of [{completed:true},{ended:true}]){
  assert.deepEqual(conflict({status:'succeeded',correlation:'native:1'},option),[{intentId:'old',taskId:'T0',status:'succeeded',cause:'correlation',nextActions:['use-new-correlation']}]);
 }
 assert.deepEqual(conflict({status:'mismatch',paths:['/workspace/code.mjs']},{extraIntent:{
  ...own,requestId:'later',taskId:'T1',status:'unknown',correlation:'native:1',
 }}),[
  {intentId:'old',taskId:'T0',status:'mismatch',cause:'paths',nextActions:open},
  {intentId:'later',taskId:'T1',status:'unknown',cause:'correlation',nextActions:open},
 ]);
});

test('ended assignment releases task and path ownership but not correlation',()=>{
 const f=endFixture();
 f.assignment.status='ended';
 f.task.status='pending';
 delete f.task.invalidated;
 f.request.arguments.correlation='native:2b';
 let result=prepare(f);
 assert.equal(result.decision,'allow',result.reason);
 f.request.arguments.correlation='native:2';
 result=prepare(f);
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.assignment-active']);
 f.state.tasks.push({...f.task,id:'T3'});
 f.approval.data.affectedTaskIds.push('T3');
 f.request.taskId='T3';
 f.request.arguments.correlation='native:3';
 f.assignment.status='active';
 assert.deepEqual(prepare(f).ruleIds,['cooperative.assignment-active']);
 f.assignment.status='ended';
 result=prepare(f);
 assert.equal(result.decision,'allow',result.reason);
});

test('late success from an ended Implementer is recorded as mismatch',()=>{
 const {state,assignment,observations}=endFixture();
 assignment.status='ended';
 const intent={requestId:'assign:T2b',operation:'assign-agent',taskId:'T2',correlation:'native:2b',status:'prepared',target:state.target};
 const record=agentId=>api.recordCooperativeAssignmentResult({state,intent,observations,
  result:{status:'succeeded',messageRef:'native:reply',data:{correlation:'native:2b',taskId:'T2',agentId}}});
 const late=record('impl-T2');
 assert.equal(late.proposedTransition.result.status,'mismatch');
 assert.equal(late.decision,'hold');
 assert.deepEqual(late.ruleIds,['cooperative.assignment-mismatch']);
 intent.status='mismatch';
 const current=record('impl-T2b');
 assert.equal(current.proposedTransition.result.status,'succeeded');
 assert.equal(current.decision,'allow');
});
function committedFixture(){
 const f=pendingFixture(),{state,request,observations:{git}}=f,v2=state.records[1],task=state.tasks[1];
 v2.data.affectedTaskIds.push('T3');
 task.status='committed';
 state.tasks.push({...task,id:'T3',status:'pending',dependencies:['T2']});
 state.commits.push({commit:C2,taskId:'T2',requestId:'commit2',acceptanceId:'accept2',paths:['other.mjs','plan.md'],observationSource:'local-git',
  documents:[{gitPath:'plan.md',contentHash:V2P,approvedHash:V2,approvalRequestId:'approval:v2'}]});
 state.intents.push({operation:'commit',requestId:'commit2',taskId:'T2',status:'succeeded'});
 state.acceptances.push({id:'accept2',taskId:'T2',approval:structuredClone(v2)});
 request.taskId='T3';
 Object.assign(git.documents[1],{currentHash:V2P,headHash:V2P,touchingCommits:[C1,C2],copyValid:true,progressOnly:true});
 git.workingPaths=[];
 return f;
}
test('re-approval of the same documents keeps recorded commits recognized',()=>{
 const f=laterFixture(),r2=revisionRecord('r2',2,{hash:V2,affected:['T2']});
 delete r2.data.documentRevision;
 r2.data.documents.reverse();
 f.state.records.push(r2);
 useApproval(f,r2);
 const result=prepare(f);
 assert.equal(result.decision,'allow',result.reason);
 f.state.acceptances[0].approval={...f.state.acceptances[0].approval,requestId:'never-recorded'};
 assertDocumentHold(f,outside);
});
test('pending revision assigns the affected task',()=>{
 const result=prepare(pendingFixture());
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.assignment-prepared']);
});
test('pending revision requires exact approved bytes',()=>{
 const f=pendingFixture();
 f.observations.git.documents[1].currentHash='sha256:'+'5'.repeat(64);
 assertDocumentHold(f,exact);
});
test('pending revision must stay unstaged',()=>{
 for(const paths of ['stagedPaths','untrackedPaths']){
  const f=pendingFixture();
  f.observations.git[paths]=['plan.md'];
  assertDocumentHold(f,unstaged);
 }
});
test('pending revision rejects unrecognized touching commits',()=>{
 const f=pendingFixture();
 f.observations.git.documents[1].touchingCommits.push('e'.repeat(40));
 assertDocumentHold(f,outside);
});
test('affected task must own every pending revision path',()=>{
 const f=pendingFixture(),v2=f.state.records[1];
 v2.data.documentRevision.documents.push({kind:'spec',gitPath:'spec.md',contentHash:V2,copyPath:'/common/arc/handoff/s/spec-revisions/spec.md.v2.md'});
 Object.assign(f.observations.git.documents[0],{currentHash:V2,headHash:hash,touchingCommits:[],copyValid:true,progressOnly:false});
 assertDocumentHold(f,pendingPaths);
 f.state.tasks[1].paths.push('/workspace/spec.md');
 assert.equal(prepare(f).decision,'allow');
});
test('unaffected task assigns with prior approval while revision stays pending',()=>{
 const f=pendingFixture();
 f.state.records[1].data.affectedTaskIds=['T9'];
 useApproval(f,f.state.records[0]);
 f.state.tasks[1].paths=['/workspace/other.mjs'];
 const result=prepare(f);
 assert.equal(result.decision,'allow',result.reason);
});
test('committed revision allows progress records',()=>{
 const result=prepare(committedFixture());
 assert.equal(result.decision,'allow',result.reason);
});
test('committed revision requires a matching approved copy',()=>{
 const f=committedFixture();
 Object.assign(f.observations.git.documents[1],{copyValid:false,progressOnly:false});
 assertDocumentHold(f,copyMissing);
 Object.assign(f.observations.git.documents[1],{copyValid:true,progressOnly:true});
 assert.equal(prepare(f).decision,'allow');
});
test('committed revision allows only progress records',()=>{
 const f=committedFixture();
 f.observations.git.documents[1].progressOnly=false;
 assertDocumentHold(f,beyond);
});
test('committed revision must be clean',()=>{
 const f=committedFixture();
 f.observations.git.workingPaths=['plan.md'];
 assertDocumentHold(f,uncommitted);
});
test('revision equal to HEAD counts as committed without a carrying record',()=>{
 const f=committedFixture();
 delete f.state.commits[1].documents;
 Object.assign(f.observations.git.documents[1],{headHash:V2,currentHash:V2});
 assert.equal(prepare(f).decision,'allow');
 f.observations.git.documents[1].copyValid=false;
 assertDocumentHold(f,copyMissing);
});
test('withdrawn pending revision back to the original bytes is current',()=>{
 const f=laterFixture(),v3=revisionRecord('v3',3,{hash,affected:['T2']});
 f.state.records.push(v3);
 useApproval(f,v3);
 Object.assign(f.observations.git.documents[1],{touchingCommits:[],headHash:hash,currentHash:hash,copyValid:true,progressOnly:true});
 assert.equal(prepare(f).decision,'allow');
 f.observations.git.documents[1].copyValid=false;
 assertDocumentHold(f,copyMissing);
});
test('only the latest uncarried revision is pending',()=>{
 const {state}=pendingFixture(),copy='/common/arc/handoff/s/plan-revisions/plan.md.v3.md';
 const v3=revisionRecord('v3',3,{hash:V3,affected:['T4'],copy});
 state.records.push(v3);
 assert.equal(typeof api.documentLineage,'function');
 assert.equal(typeof api.pendingDocumentRevisions,'function');
 const lineage=api.documentLineage({state,documents:v3.data.documents});
 const expected={kind:'plan',gitPath:'plan.md',contentHash:V3,copyPath:copy,approvalRef:'v3',approvalRequestId:'approval:v3'};
 assert.deepEqual(api.pendingDocumentRevisions({state,lineage,headHashes:{'plan.md':newHash}}),[{...expected,affectedTaskIds:['T2','T4']}]);
 assert.deepEqual(api.pendingDocumentRevisions({state,lineage}),[{...expected,affectedTaskIds:['T2','T4']}]);
 assert.deepEqual(api.pendingDocumentRevisions({state,lineage,headHashes:{'plan.md':V3}}),[]);
 state.commits[0].documents=[{gitPath:'plan.md',approvalRequestId:'approval:v2'}];
 assert.deepEqual(api.pendingDocumentRevisions({state,lineage}),[{...expected,affectedTaskIds:['T4']}]);
 state.commits[0].documents=[{gitPath:'plan.md',approvalRequestId:'approval:v3'}];
 assert.deepEqual(api.pendingDocumentRevisions({state,lineage}),[]);
});
test('lineage ignores approvals of other documents',()=>{
 const {state}=pendingFixture(),other=revisionRecord('other',3,{hash:V3,affected:['T2']});
 other.data.documents[1].commit=C2;
 state.records.push(other);
 assert.equal(typeof api.documentLineage,'function');
 const lineage=api.documentLineage({state,documents:state.records[1].data.documents});
 assert.deepEqual(lineage.approvals,state.records.slice(0,2));
 assert.deepEqual(api.lineageRevisions(lineage),[{gitPath:'plan.md',contentHash:V2,copyPath:COPY,retiredCopies:[]}]);
});
test('lineage revisions list earlier copies as retired',()=>{
 const {state}=pendingFixture(),COPY3='/common/arc/handoff/s/plan-revisions/plan.md.v3.md';
 const v3=revisionRecord('v3',3,{hash:V3,affected:['T4'],copy:COPY3});
 state.records.push(v3);
 const lineage=api.documentLineage({state,documents:v3.data.documents});
 assert.deepEqual(api.lineageRevisions(lineage),[{
  gitPath:'plan.md',contentHash:V3,copyPath:COPY3,retiredCopies:[{copyPath:COPY,contentHash:V2}],
 }]);
});
test('revision approval R1 precedes a Git observation error',()=>{
 const {state}=laterFixture();
 const evidence=revisionRecord('r2',2,{hash:V2,affected:['T2']});
 const request={actor:{id:'worker',role:'implementer'},evidence};
 const result=api.evaluateDocumentRevisionApproval({state,request,git:undefined,gitError:'Git observation failed',copies:[]});
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.approval']);
 assert.equal(result.reason,'Document revision requires a new Orchestrator approval statement and higher versions');
});
test('Git observation error holds documents after R1 passes',()=>{
 const {state}=laterFixture();
 const evidence=revisionRecord('r2',2,{hash:V2,affected:['T2']});
 const request={actor:evidence.actor,evidence};
 const evaluate=()=>api.evaluateDocumentRevisionApproval({state,request,git:undefined,gitError:'Git observation failed',copies:[]});
 for(const approvalRef of [evidence.messageRef,'approved']){
  evidence.data.documents[0].approvalRef=approvalRef;
  const result=evaluate();
  assert.equal(result.decision,'hold');
  assert.deepEqual(result.ruleIds,['cooperative.documents']);
  assert.equal(result.reason,'Git observation failed');
 }
});
function declaredDocumentSet(depth,kinds){
 const f=fixture();
 if(depth!==undefined)f.state.planningDepth=depth;
 const git=f.observations.git;
 const pick=documents=>kinds.map(kind=>{
  const original=documents.find(d=>d.kind===(kind==='design'?'spec':kind));
  return kind==='design'?{...original,kind,path:'/workspace/design.md',gitPath:'design.md'}:original;
 });
 const documents=pick(f.request.arguments.documents);
 f.request.arguments.documents=documents;
 f.state.records[0].data.documents=documents;
 git.documents=pick(git.documents);
 git.docsCommit.documents=documents;
 git.docsCommit.paths=documents.map(d=>d.gitPath);
 return f;
}
function preparedDocumentSet(depth,kinds){
 const f=declaredDocumentSet(undefined,kinds);
 f.state.targetIntents=[{id:'intent',depth,documents:(depth==='Planned'?['design','plan']:['spec','plan']).map(kind=>({kind,path:kind+'.md'}))}];
 f.state.targetTransitions=[{intentId:'intent',targetVersion:f.state.targetVersion}];
 return f;
}
test('declared planned design and plan set is assignable without target intent',()=>{
 const result=prepare(declaredDocumentSet('Planned',['design','plan']));
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.assignment-prepared']);
});
test('declared planned plan-only set is held',()=>{
 const result=prepare(declaredDocumentSet('Planned',['plan']));
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
 assert.equal(result.reason,'Exact committed planning documents for the declared depth plus current bytes must match approval');
});
test('undeclared depth plan-only set is held',()=>{
 const result=prepare(declaredDocumentSet(undefined,['plan']));
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
 assert.equal(result.reason,'Exact committed planning documents for the declared depth plus current bytes must match approval');
});
test('declared architectural depth requires spec and plan',()=>{
 const incomplete=prepare(declaredDocumentSet('Architectural',['plan']));
 assert.equal(incomplete.decision,'hold');
 assert.deepEqual(incomplete.ruleIds,['cooperative.documents']);
 const complete=prepare(declaredDocumentSet('Architectural',['spec','plan']));
 assert.equal(complete.decision,'allow',complete.reason);
 assert.deepEqual(complete.ruleIds,['cooperative.assignment-prepared']);
});
test('declared planned depth with spec and plan set is held',()=>{
 const result=prepare(declaredDocumentSet('Planned',['spec','plan']));
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
});
test('planned design and plan committed set is assignable',()=>{
 const result=prepare(preparedDocumentSet('Planned',['design','plan']));
 assert.equal(result.decision,'allow',result.reason);
 assert.deepEqual(result.ruleIds,['cooperative.assignment-prepared']);
});
test('planned intent with plan-only set is held',()=>{
 const result=prepare(preparedDocumentSet('Planned',['plan']));
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
});
test('architectural intent with plan-only set is held',()=>{
 const result=prepare(preparedDocumentSet('Architectural',['plan']));
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
});
test('planned intent with spec and plan set is held',()=>{
 const result=prepare(preparedDocumentSet('Planned',['spec','plan']));
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,['cooperative.documents']);
});
test('uncommittedDocumentsHold',()=>{const f=fixture();delete f.observations.git.docsCommit;assert.equal(prepare(f).decision,'hold');});
test('approvedHashesMustMatchObjectsAndCurrentFiles',()=>{for(const key of ['observedHash','currentHash']){const f=fixture();f.observations.git.documents[0][key]='sha256:'+'c'.repeat(64);assert.equal(prepare(f).decision,'hold');}const f=fixture();assert.equal(prepare(f).decision,'allow');});
test('docsCommitContainsExactSet',()=>{const f=fixture();f.observations.git.docsCommit.paths.push('code.mjs');assert.equal(prepare(f).decision,'hold');});
test('lateDocsNeverValidateEarlierStart',()=>{const f=fixture();f.state.records.push({kind:'note',data:{priorExecution:true}});assert.equal(prepare(f).decision,'hold');});
test('existingAgentHistoryRemainsUnverified',()=>{const f=fixture();f.request.arguments.existingAgentId='old-agent';assert.equal(prepare(f).decision,'hold');assert.deepEqual(f.state.assignments,[]);});
test('unknownDispatchBlocksDuplicateAssignment',()=>{for(const status of ['prepared','unknown','mismatch','succeeded']){const f=fixture();f.state.intents.push({operation:'assign-agent',taskId:'T1',status});assert.equal(prepare(f).decision,'hold');}});
test('intent binds documents approval scope target task and request; native statements remain attestations',()=>{const f=fixture();const prepared=prepare(f);assert.equal(prepared.decision,'allow');const intent=prepared.proposedTransition.intent;assert.equal(intent.requestId,'assign1');assert.equal(intent.docsCommit,commit);assert.equal(intent.taskId,'T1');assert.deepEqual(intent.target,f.state.target);assert.equal(intent.approvalVersion,1);assert.equal(intent.documentVersion,1);assert.equal(intent.status,'prepared');for(const status of ['succeeded','failed','unknown','mismatch']){const result={status,messageRef:'native:reply',data:{correlation:'native:1',taskId:'T1',agentId:'claimed'}};const decision=api.recordCooperativeAssignmentResult({state:f.state,intent,result,observations:f.observations});assert.equal(decision.coverage.nativeVerified,false);assert.equal(decision.decision,status==='succeeded'||status==='failed'?'allow':'hold');assert.equal(decision.proposedTransition.result.source,'operator-attested');}});
test('mismatched native response and target drift never rebind intent',()=>{const f=fixture();const intent=prepare(f).proposedTransition.intent;for(const data of [{correlation:'wrong',taskId:'T1',agentId:'x'},{correlation:'native:1',taskId:'wrong',agentId:'x'}]){const r=api.recordCooperativeAssignmentResult({state:f.state,intent,result:{status:'succeeded',messageRef:'reply',data},observations:f.observations});assert.equal(r.decision,'hold');assert.equal(r.proposedTransition.result.status,'mismatch');}f.observations={...f.observations,target:{...f.state.target,head:'d'.repeat(40)}};assert.equal(prepare(f).decision,'hold');assert.equal(intent.target.head,commit);});
test('approval versions document hashes and operator fabricated Git facts are rejected',()=>{for(const mutate of [f=>f.request.arguments.approvalVersion++,f=>f.request.arguments.documents[0].contentHash='sha256:'+'c'.repeat(64),f=>f.request.arguments.gitEvidence=f.observations.git]){const f=fixture();mutate(f);assert.equal(prepare(f).decision,'hold');}});
test('durable command saves intent before native result and never accepts Git facts from JSON',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs');const {runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs');
 const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-assignment-')));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const cwd=path.join(dir,'workspace'),common=path.join(dir,'common');await fs.mkdir(cwd);await fs.mkdir(common);
 const f=fixture();f.state.target={...f.state.target,realpath:cwd,gitCommonDir:common,gitDir:common};
 f.request.arguments.paths=[path.join(cwd,'code.mjs')];for(const d of f.request.arguments.documents)d.path=path.join(cwd,d.gitPath);
 const observe=async()=>({...f.state.target}),args={cwd,workflowId:'assignment',observe,readChanges:async()=>({tasks:{T1:hash},final:hash})};
 await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:hash}}});
 await runCooperativeCommand({...args,command:'record',input:{requestId:'approval',expectedRevision:0,actor:{id:'operator'},evidence:{kind:'approval',messageRef:'approved',data:f.state.records[0].data}}});
 const {workflowStatePath}=await import('../../lib/runtime/scope.mjs');const stateFile=await workflowStatePath(f.state.target,'assignment');const saved=JSON.parse(await fs.readFile(stateFile));saved.tasks=f.state.tasks; saved.tasks[0].paths=f.request.arguments.paths;await fs.writeFile(stateFile,JSON.stringify(saved));
 const readGit=async()=>({...f.observations.git,target:f.state.target,documents:f.request.arguments.documents.map(d=>({...d,observedHash:hash,currentHash:hash}))});
 let prepared=await runCooperativeCommand({...args,command:'prepare',input:f.request,readGit});assert.equal(prepared.decision,'allow');assert.equal(prepared.persisted,true);
 const status=await runCooperativeCommand({...args,command:'status',input:undefined});assert.equal(status.state.intents[0].status,'prepared');assert.deepEqual(status.state.assignments,[]);
 const response=await runCooperativeCommand({...args,command:'result',input:{requestId:'response',expectedRevision:2,actor:{id:'operator'},intentId:'assign1',result:{status:'succeeded',messageRef:'native:reply',data:{taskId:'T1',correlation:'native:1',agentId:'claimed'}}}});
 assert.equal(response.decision,'allow');const final=await runCooperativeCommand({...args,command:'status',input:undefined});assert.equal(final.state.assignments[0].identityVerified,false);assert.equal(final.state.results[0].source,'operator-attested');
 const forged={...f.request,requestId:'forged',expectedRevision:3,taskId:'T2',arguments:{...f.request.arguments,gitEvidence:f.observations.git}};
 prepared=await runCooperativeCommand({...args,command:'prepare',input:forged,readGit});assert.equal(prepared.decision,'hold');
});
test('terminal native response cannot be overwritten by a later claim',()=>{const f=fixture();const intent=prepare(f).proposedTransition.intent;intent.status='succeeded';const decision=api.recordCooperativeAssignmentResult({state:f.state,intent,result:{status:'failed',messageRef:'later',data:{taskId:'T1',correlation:'native:1'}},observations:f.observations});assert.equal(decision.decision,'hold');assert.equal(decision.proposedTransition,null);assert.equal(intent.status,'succeeded');});
test('conflicting active path ownership and reused native correlation block a different task',()=>{for(const override of [{paths:['/workspace/code.mjs'],correlation:'other'},{paths:['/workspace/other.mjs'],correlation:'native:1'}]){const f=fixture();f.state.intents.push({operation:'assign-agent',taskId:'T0',status:'prepared',...override});assert.equal(prepare(f).decision,'hold');}});
test('runtime drift holds assignment results without renewing versions or creating authority',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs');
 const {runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs');
 const {workflowStatePath}=await import('../../lib/runtime/scope.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-assignment-drift-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);
 const target={realpath:cwd,gitCommonDir:common,gitDir:common,head:commit,branch:'main'};
 const args={cwd,workflowId:'drift',observe:async()=>({...target})};
 await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:hash}}});
 const filename=await workflowStatePath(target,'drift');
 const state=JSON.parse(await fs.readFile(filename,'utf8'));
 state.versions.runtimeHash='sha256:'+'0'.repeat(64);
 state.intents.push({...prepare(fixture()).proposedTransition.intent,requestId:'prepared',target:structuredClone(target)});
 await fs.writeFile(filename,JSON.stringify(state));
 const recorded=await runCooperativeCommand({...args,command:'result',input:{requestId:'reply',expectedRevision:0,actor:{id:'operator'},intentId:'prepared',result:{status:'succeeded',messageRef:'native:reply',data:{taskId:'T1',correlation:'native:1',agentId:'claimed'}}}});
 assert.equal(recorded.decision,'hold');assert.deepEqual(recorded.ruleIds,['cooperative.versions']);
 const status=await runCooperativeCommand({...args,command:'status'});
 assert.equal(status.decision,'hold');assert.deepEqual(status.state.versions,state.versions);
 assert.deepEqual(status.state.assignments,[]);assert.deepEqual(status.state.approvals,[]);
 assert.deepEqual(status.state.intents[0].target,target);
 assert.equal(status.state.results[0].source,'operator-attested');
 assert.ok(status.state.unresolved.some(entry=>entry.kind==='versions-changed'));
});
test('unsupported cancellation cannot release a durable prepared assignment',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs');
 const {runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs');
 const {workflowStatePath}=await import('../../lib/runtime/scope.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-assignment-cancel-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);
 const target={realpath:cwd,gitCommonDir:common,gitDir:common,head:commit,branch:'main'};
 const args={cwd,workflowId:'cancel',observe:async()=>({...target})};
 await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor:{id:'operator'},selection:{messageRef:'target',contentHash:hash}}});
 const filename=await workflowStatePath(target,'cancel');
 const state=JSON.parse(await fs.readFile(filename,'utf8'));
 const intent={...prepare(fixture()).proposedTransition.intent,target:structuredClone(target)};
 state.intents.push(intent);await fs.writeFile(filename,JSON.stringify(state));
 const result=await runCooperativeCommand({...args,command:'result',input:{requestId:'cancel',expectedRevision:0,actor:{id:'operator'},intentId:intent.requestId,result:{status:'cancelled',messageRef:'operator:cancel',data:{taskId:'T1',correlation:'native:1'},notExecutedEvidence:{messageRef:'operator:claim'}}}});
 assert.equal(result.decision,'hold');
 const status=await runCooperativeCommand({...args,command:'status'});
 assert.equal(status.state.intents[0].status,'prepared');assert.deepEqual(status.state.assignments,[]);
 assert.equal(status.decision,'hold');
});

test('assignment paths must fit the approved task and recorded scope with component boundaries',()=>{
 for(const outside of ['/workspace/other.mjs','/workspace/app-sibling/a']){const f=fixture();f.state.tasks=[{...f.state.tasks[0],paths:['/workspace/app']}];f.request.arguments.paths=[outside];assert.equal(prepare(f).decision,'hold');}
 const f=fixture();f.state.tasks=[{...f.state.tasks[0],paths:['/workspace/app']}];f.request.arguments.paths=['/workspace/app/a'];f.state.scopes=[{scopeVersion:0,data:{paths:['/workspace/other']}}];assert.equal(prepare(f).decision,'hold');f.state.scopes[0].data.paths=['/workspace/app'];assert.equal(prepare(f).decision,'allow');f.state.tasks=[];assert.equal(prepare(f).decision,'hold');
});
test('assignment holds identify the revision or first failing scope',async t=>{
 for(const [name,rule,reason,mutate] of [
  ['stale revision','revision','Stale assignment request; resend with expectedRevision 1',f=>f.request.expectedRevision=0],
  ['unregistered task','assignment-scope','Task T1 is not registered; record acceptance-evidence with data.kind "task" before assign-agent prepare',f=>f.state.tasks=[]],
  ['paths outside task','assignment-scope','Assignment must stay inside approved task and recorded scope; paths outside task T1: /workspace/b, /workspace/c',f=>f.request.arguments.paths.push('/workspace/b','/workspace/c')],
  ['paths outside recorded scope','assignment-scope','Assignment must stay inside approved task and recorded scope; paths outside recorded scope version 3: /workspace/code.mjs',f=>{
   f.state.scopeVersion=3;
   f.state.scopes=[{scopeVersion:3,data:{paths:['/workspace/other']}}];
  }],
 ])await t.test(name,()=>{
  const f=fixture();
  mutate(f);
  const d=prepare(f);
  assert.equal(d.decision,'hold');
  assert.deepEqual(d.ruleIds,[`cooperative.${rule}`]);
  assert.equal(d.reason,reason);
 });
});

test('verified committed predecessor releases paths but unresolved and merely succeeded assignments retain them',()=>{
 const f=fixture();f.state.tasks.push({id:'T0',status:'committed',paths:f.request.arguments.paths});f.state.commits=[{taskId:'T0',observationSource:'local-git',requestId:'commit0'}];f.state.intents.push({operation:'commit',requestId:'commit0',status:'succeeded',taskId:'T0'},{operation:'assign-agent',taskId:'T0',status:'succeeded',correlation:'old',paths:f.request.arguments.paths});assert.equal(prepare(f).decision,'allow');f.state.commits=[];assert.equal(prepare(f).decision,'hold');f.state.commits=[{taskId:'T0',observationSource:'local-git',requestId:'commit0'}];f.state.intents[1].status='unknown';assert.equal(prepare(f).decision,'hold');
});

test('task-specific approval cannot authorize another task and contract versions bind assignment',()=>{
 const f=fixture(),other=structuredClone(f.state.records[0]);other.messageRef='approved:T2';other.data.affectedTaskIds=['T2'];other.data.approvalVersion=2;other.data.documentVersion=2;other.data.documents.forEach(d=>d.approvalRef=other.messageRef);f.state.records.push(other);
 f.request.arguments={...f.request.arguments,approvalRef:other.messageRef,approvalVersion:2,documentVersion:2,documents:structuredClone(other.data.documents)};f.observations.git.docsCommit.documents=structuredClone(other.data.documents);f.observations.git.documents=other.data.documents.map(d=>({...d,observedHash:hash,currentHash:hash}));assert.equal(prepare(f).decision,'hold');
 const valid=fixture();valid.state.records.push(other);assert.equal(prepare(valid).decision,'allow','unrelated approval does not invalidate the task approval');
 for(const key of ['approvalRef','approvalVersion','documentVersion','scopeVersion','targetVersion']){const f=fixture();f.state.tasks[0][key]=key==='approvalRef'?'other':9;assert.equal(prepare(f).decision,'hold',key);}
});

test('unsupported dispatch role is held without changing request evidence',()=>{
 const f=fixture();f.request.arguments.role='unknown';const before=structuredClone(f.request);
 assert.equal(prepare(f).decision,'hold');assert.deepEqual(f.request,before);
});

const plannerHash=c=>'sha256:'+c.repeat(64);
function plannerFixture(){
 const stage={id:'spec-stage',workflowId:'workflow',document:{path:'/workspace/spec.md',kind:'spec',phase:'draft'},inputVersion:1,scopeVersion:0,criteriaVersion:1,approvalRef:'approved',criteria:[{id:'C1',status:'open',judgmentRef:'criterion:1'}],calls:[],pending:null,result:null,review:null};
 const request={requestId:'initial',stageId:stage.id,kind:'initial',intent:'substantive',criterionIds:[],evidenceRefs:[]};
 return {stage,request,evidence:{artifacts:[],semanticProvenance:'operator-attested'}};
}
function plannerDecision(f){assert.equal(typeof plannerApi.evaluatePlannerCall,'function','Planner state gate must exist');return plannerApi.evaluatePlannerCall(f);}
function completedPlanner(f,kind='initial',id=kind){
 const call={requestId:id,kind,intent:'substantive',criterionIds:['C1'],evidenceHashes:[],status:'succeeded',resultRef:'result:'+id};
 f.stage.calls.push(call);f.stage.pending=null;f.stage.result={ref:call.resultRef,requestId:id,status:'succeeded',artifactRef:'draft:'+id,selfReviewRef:'self:'+id};
 f.stage.review={ref:'review:'+id,resultRef:call.resultRef,complete:false,full:true,criteriaVersion:1,source:'operator-attested'};return f;
}
function furtherPlanner(){
 const f=completedPlanner(completedPlanner(plannerFixture()),'correction');
 f.request={...f.request,requestId:'further',kind:'further',criterionIds:['C1'],reviewRef:'review:correction',evidenceRefs:['new-input']};
 f.evidence.artifacts=[{ref:'new-input',purpose:'input',stageId:f.stage.id,criterionIds:['C1'],hash:plannerHash('c'),verification:{status:'verified',source:'local-bytes'},semantic:{meaningful:true,judgmentRef:'judgment:new',targetHash:plannerHash('c'),source:'operator-attested'}}];return f;
}
test('planner initial and one consolidated correction reserve separate durable opportunities',()=>{
 const f=plannerFixture();let d=plannerDecision(f);assert.equal(d.decision,'allow');assert.equal(d.proposedTransition.pending,'initial');assert.equal(f.stage.calls.length,0);
 f.stage=d.proposedTransition;assert.equal(plannerDecision({...f,request:{...f.request,requestId:'second'}}).decision,'hold');
 const ready=completedPlanner(plannerFixture());ready.request={...ready.request,requestId:'correction',kind:'correction',reviewRef:'review:initial'};
 assert.equal(plannerDecision(ready).decision,'allow');ready.stage.calls.push({requestId:'correction',kind:'correction',status:'succeeded',evidenceHashes:[]});ready.request.requestId='correction-again';ready.stage.result.requestId='correction';assert.equal(plannerDecision(ready).decision,'deny');
});
test('planner rejects format re-expression save and patch work at every call kind without consuming state',()=>{
 for(const kind of ['initial','correction','further'])for(const intent of ['format-only','re-expression-only','save-error-only','patch-error-only']){
  const f=plannerFixture();f.request={...f.request,kind,intent};const before=structuredClone(f.stage);const d=plannerDecision(f);assert.equal(d.decision,'deny',kind+'/'+intent);assert.equal(d.proposedTransition,null);assert.deepEqual(f.stage,before);
 }
});
test('planner further requires open criteria new bytes and bound semantic judgment',()=>{
 assert.equal(plannerDecision(furtherPlanner()).decision,'allow');
 for(const change of [f=>f.request.criterionIds=[],f=>f.stage.criteria[0].status='resolved',f=>f.evidence.artifacts[0].stageId='another']){const f=furtherPlanner();change(f);assert.equal(plannerDecision(f).decision,'deny');}
 for(const change of [f=>f.request.evidenceRefs=[],f=>f.evidence.artifacts[0].verification.status='unverified',f=>delete f.evidence.artifacts[0].semantic,f=>f.evidence.artifacts[0].semantic.targetHash=plannerHash('d')]){const f=furtherPlanner();change(f);assert.equal(plannerDecision(f).decision,'hold');}
 const reused=furtherPlanner();reused.stage.calls[0].evidenceHashes=[plannerHash('c')];assert.equal(plannerDecision(reused).decision,'deny');
});
test('planner independent substantive criterion survives prior save or patch failure without using it as progress',()=>{
 for(const intent of ['save-error-only','patch-error-only']){const f=furtherPlanner();f.stage.deliveryFailures=[{intent,ref:'save:failed'}];assert.equal(plannerDecision(f).decision,'allow');f.request.evidenceRefs=[];assert.equal(plannerDecision(f).decision,'hold');}
});
test('planner permits eligible further calls without a fixed call cap',()=>{
 const f=furtherPlanner();for(let i=0;i<25;i++){f.request.requestId='more:'+i;f.evidence.artifacts[0].hash='sha256:'+i.toString(16).padStart(64,'0');f.evidence.artifacts[0].semantic.targetHash=f.evidence.artifacts[0].hash;const d=plannerDecision(f);assert.equal(d.decision,'allow');f.stage=d.proposedTransition;f.stage.pending=null;f.stage.calls.at(-1).status='succeeded';f.stage.result={...f.stage.result,requestId:f.request.requestId,ref:'result:'+i};f.stage.review={...f.stage.review,resultRef:f.stage.result.ref,ref:'review:'+i};f.request.reviewRef=f.stage.review.ref;}
 assert.equal(f.stage.calls.length,27);
});

test('planner further cannot reuse a review from an earlier confirmed call',()=>{
 const f=furtherPlanner();f.stage.calls.push({requestId:'previous-more',kind:'further',status:'succeeded',evidenceHashes:[]});assert.equal(plannerDecision(f).decision,'hold');
});
test('planner draft or delivery artifacts alone cannot become further-call input',()=>{
 for(const purpose of ['draft','self-review','save-error','patch-error']){const f=furtherPlanner();f.evidence.artifacts[0].purpose=purpose;assert.equal(plannerDecision(f).decision,'hold');}
});
test('planner further rejects bytes already supplied to initial or consolidated correction',()=>{
 const f=plannerFixture(),brief={ref:'brief',purpose:'input',stageId:f.stage.id,criterionIds:['C1'],hash:plannerHash('c'),verification:{status:'verified',source:'local-bytes'}};
 f.request.evidenceRefs=['brief'];f.evidence.artifacts=[brief];let d=plannerDecision(f);assert.equal(d.decision,'allow');f.stage=d.proposedTransition;
 const confirm=id=>{f.stage.calls.at(-1).status='succeeded';f.stage.pending=null;f.stage.result={ref:'result:'+id,requestId:id,status:'succeeded'};f.stage.review={ref:'review:'+id,resultRef:'result:'+id,full:true,complete:false,criteriaVersion:1,source:'operator-attested'};};
 confirm('initial');f.request={...f.request,requestId:'correction',kind:'correction',reviewRef:'review:initial'};d=plannerDecision(f);assert.equal(d.decision,'allow');f.stage=d.proposedTransition;confirm('correction');
 f.request={...f.request,requestId:'further',kind:'further',criterionIds:['C1'],reviewRef:'review:correction',evidenceRefs:['alias']};f.evidence.artifacts=[{...brief,ref:'alias',semantic:{meaningful:true,source:'operator-attested',judgmentRef:'new-label',targetHash:plannerHash('c')}}];
 assert.equal(plannerDecision(f).decision,'deny');assert.deepEqual(f.stage.calls.map(call=>call.evidenceHashes),[[plannerHash('c')],[plannerHash('c')]]);
 f.evidence.artifacts[0].hash=plannerHash('d');f.evidence.artifacts[0].semantic.targetHash=plannerHash('d');assert.equal(plannerDecision(f).decision,'allow');
});
test('planner initial and correction require verified bytes for every named evidence ref',()=>{
 for(const kind of ['initial','correction'])for(const scenario of ['missing','unverified','invalid-hash','other-stage']){
  const f=kind==='initial'?plannerFixture():completedPlanner(plannerFixture());f.request={...f.request,kind,requestId:kind,evidenceRefs:['brief'],...(kind==='correction'?{reviewRef:'review:initial'}:{})};
  const artifact={ref:'brief',purpose:'input',stageId:f.stage.id,hash:plannerHash('c'),verification:{status:'verified',source:'local-bytes'}};f.evidence.artifacts=scenario==='missing'?[]:[artifact];
  if(scenario==='unverified')artifact.verification.status='unverified';if(scenario==='invalid-hash')artifact.hash='claimed';if(scenario==='other-stage')artifact.stageId='other';
  const before=structuredClone(f.stage),d=plannerDecision(f);assert.equal(d.decision,scenario==='other-stage'?'deny':'hold',kind+'/'+scenario);assert.equal(d.proposedTransition,null);assert.deepEqual(f.stage,before);
 }
});
