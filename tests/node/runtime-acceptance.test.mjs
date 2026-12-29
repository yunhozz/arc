import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createTempGitRepo,isolatedGitEnv} from './fixtures/temp-git-repo.mjs';
const api=await import('../../lib/runtime/acceptance.mjs').catch(()=>({}));
const oid=c=>c.repeat(40),hash=c=>'sha256:'+c.repeat(64);
function fixture(){
 const target={realpath:'/workspace',gitCommonDir:'/repo/.git',gitDir:'/repo/.git',branch:'main',head:oid('a')};
 const descriptor={executable:'/bin/check',args:[],cwd:'/workspace',env:{},outputs:[]};
 const task={id:'T1',paths:['/workspace/code.mjs'],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,status:'pending'};
 const state={mode:'plan',revision:1,target,targetVersion:1,scopeVersion:0,versions:{runtimeHash:hash('a')},tasks:[task],records:[{kind:'approval',messageRef:'approved',source:'operator-attested',scopeVersion:0,targetVersion:1,data:{approvalVersion:1,documentVersion:1}}],assignments:[{taskId:'T1',agentId:'implementer',status:'active'}],checks:[{id:'tester',scope:'task',taskId:'T1',operation:'check',descriptor,verificationActor:{id:'qa1',role:'tester'},status:'passed',verdict:'proven',changeFingerprint:hash('a'),resultRef:'tester:passed',source:'operator-attested'}],findings:[],acceptances:[],commits:[],intents:[],unresolved:[]};
 const request={requestId:'accept',expectedRevision:1,actor:{id:'operator',role:'orchestrator'},taskId:'T1',operation:'accept',arguments:{messageRef:'operator:accepted',criteria:['works'],checkIds:['tester'],findingIds:[],changeFingerprint:hash('a')}};
 const git={target,indexTree:oid('b'),stagedFingerprint:hash('b'),stagedPaths:['code.mjs'],workingPaths:[],untrackedPaths:[]};
 return {state,request,evidence:{changes:{tasks:{T1:hash('a')},final:hash('a')},git},gitEvidence:git};
}
function accept(f){assert.equal(typeof api.evaluateCooperativeAcceptance,'function','acceptance gate must exist');return api.evaluateCooperativeAcceptance(f);}
function accepted(f=fixture()){const d=accept(f);assert.equal(d.decision,'allow',d.reason);f.state.acceptances.push(d.proposedTransition.acceptance);f.state.tasks[0].status='accepted';f.request={requestId:'commit',expectedRevision:f.state.revision,actor:f.request.actor,taskId:'T1',operation:'commit',arguments:{acceptanceId:'accept'}};return f;}
function prepare(f){assert.equal(typeof api.prepareCooperativeCommit,'function','commit preflight must exist');return api.prepareCooperativeCommit(f);}
function prepared(f=accepted()){const d=prepare(f);assert.equal(d.decision,'allow',d.reason);f.intent=d.proposedTransition.intent;f.state.intents.push(f.intent);f.gitEvidence={...f.gitEvidence,target:{...f.state.target,head:oid('c')},indexTree:oid('b'),stagedPaths:[],workingPaths:[],untrackedPaths:[],commit:{commit:oid('c'),parent:oid('a'),tree:oid('b'),paths:[...f.gitEvidence.stagedPaths],head:oid('c')}};f.result={status:'succeeded',messageRef:'commit:observed',data:{commit:oid('c')}};return f;}
function reconcile(f){assert.equal(typeof api.reconcileCooperativeCommit,'function','commit reconciliation must exist');return api.reconcileCooperativeCommit(f);}
const V1=hash('1'),V2=hash('2'),V2P=hash('3'),V3=hash('4');
function revisedAcceptanceFixture(){
 const f=fixture(),{state,request,gitEvidence}=f;
 const original=state.records[0];
 Object.assign(original,{requestId:'approval:v1',revision:1,messageRef:'v1'});
 original.data.documents=[{kind:'plan',path:'/workspace/plan.md',gitPath:'plan.md',commit:oid('e'),contentHash:V1,approvalRef:'v1'}];
 state.records.push({...structuredClone(original),requestId:'approval:v2',revision:4,messageRef:'v2',data:{
  approvalVersion:2,documentVersion:2,documents:[{...original.data.documents[0],approvalRef:'v2'}],affectedTaskIds:['T1'],
  documentRevision:{documents:[{kind:'plan',gitPath:'plan.md',contentHash:V2,copyPath:'/repo/.git/arc/v2.md'}]},
 }});
 state.revision=request.expectedRevision=4;
 Object.assign(state.tasks[0],{approvalRef:'v2',approvalVersion:2,documentVersion:2,paths:['/workspace/code.mjs','/workspace/plan.md']});
 gitEvidence.stagedPaths.push('plan.md');
 gitEvidence.indexDocuments=[{gitPath:'plan.md',regular:true,stagedHash:V2P,headHash:V1,copyValid:true,progressOnly:true}];
 return f;
}
function assertAcceptanceHold(d,reason){
 assert.equal(d.decision,'hold');
 assert.deepEqual(d.ruleIds,['cooperative.acceptance']);
 assert.equal(d.reason,reason);
}
test('acceptance explains the current task and actor failures in order',async t=>{
 const prefix='Current pending approved task and Orchestrator acceptance required; ';
 for(const [cause,mutate] of [
  ['expectedRevision must be 1',f=>f.request.expectedRevision=0],
  ['actor.role must be "orchestrator"',f=>f.request.actor.role='implementer'],
  ['task T1 is not registered',f=>f.state.tasks=[]],
  ['task T1 has no current approval',f=>f.state.records=[]],
  ['task T1 status is accepted',f=>f.state.tasks[0].status='accepted'],
  ['existing acceptance prior',f=>f.state.acceptances.push({id:'prior',taskId:'T1'})],
  ['task T1 is already committed',f=>f.state.commits.push({taskId:'T1'})],
  ['expectedRevision must be 1; actor.role must be "orchestrator"; task T1 has no current approval; task T1 status is committed; existing acceptance prior; task T1 is already committed',f=>{
   f.request.expectedRevision=0;
   delete f.request.actor.role;
   f.state.records=[];
   f.state.tasks[0].status='committed';
   f.state.acceptances.push({id:'prior',taskId:'T1'});
   f.state.commits.push({taskId:'T1'});
  }],
 ])await t.test(cause,()=>{
  const f=fixture();
  mutate(f);
  assertAcceptanceHold(accept(f),prefix+cause);
 });
});
test('acceptance identifies only current prepared check intents for the task',async t=>{
 for(const current of [true,false])await t.test(current?'with pending checks':'without pending checks',()=>{
  const f=fixture();
  f.request.arguments.checkIds=[];
  const intent={operation:'check',scope:'task',status:'prepared',taskId:'T1'};
  f.state.intents.push(
   {...intent,requestId:'old',stale:true},
   {...intent,requestId:'other',taskId:'T2'},
   {...intent,requestId:'review',operation:'review'},
   {...intent,requestId:'done',status:'succeeded'},
  );
  if(current)f.state.intents.push({...intent,requestId:'check-1'},{...intent,requestId:'check-2'});
  const reason='Exact criteria, current required Tester checks and closed findings required';
  assertAcceptanceHold(accept(f),current?reason+'; unrecorded check intents: check-1, check-2':reason);
 });
});
test('acceptance with all pending revisions records document evidence',()=>{
 const d=accept(revisedAcceptanceFixture());
 assert.equal(d.decision,'allow',d.reason);
 assert.deepEqual(d.proposedTransition.acceptance.documentEvidence,[{gitPath:'plan.md',stagedHash:V2P,approvedHash:V2,approvalRequestId:'approval:v2'}]);
});
test('acceptance holds when affected task omits or splits pending revisions',async t=>{
 await t.test('affected task with no pending document paths',()=>{
  const f=revisedAcceptanceFixture();
  f.state.tasks[0].paths.pop();
  f.gitEvidence.stagedPaths.pop();
  assertAcceptanceHold(accept(f),'Affected task must include every pending approved document revision in its paths');
 });
 for(const includeSpec of [false,true])await t.test(includeSpec?'all pending paths but only plan staged':'only plan in task paths',()=>{
  const f=revisedAcceptanceFixture(),[v1,v2]=f.state.records;
  for(const record of [v1,v2])record.data.documents.push({kind:'spec',path:'/workspace/spec.md',gitPath:'spec.md',commit:oid('e'),contentHash:V1,approvalRef:record.messageRef});
  v2.data.documentRevision.documents.push({kind:'spec',gitPath:'spec.md',contentHash:V2,copyPath:'/repo/.git/arc/spec-v2.md'});
  f.gitEvidence.indexDocuments.push({gitPath:'spec.md',regular:true,stagedHash:V1,headHash:V1,copyValid:true,progressOnly:false});
  if(includeSpec)f.state.tasks[0].paths.push('/workspace/spec.md');
  assertAcceptanceHold(accept(f),'Pending approved document revisions must be committed together');
 });
});
test('staged approved documents must be regular, backed and progress-only',async t=>{
 for(const [key,reason] of [
  ['regular','Staged approved documents must be regular files'],
  ['copyValid','Approved revision copy is missing or does not match its approved hash'],
  ['progressOnly','Staged approved documents differ from the approved content beyond progress records'],
 ])await t.test(key,()=>{
  const f=revisedAcceptanceFixture();
  f.gitEvidence.indexDocuments[0][key]=false;
  assertAcceptanceHold(accept(f),reason);
 });
});
test('unaffected task may be accepted without pending revisions',()=>{
 const f=revisedAcceptanceFixture();
 f.state.records[1].data.affectedTaskIds=['T9'];
 Object.assign(f.state.tasks[0],{approvalRef:'v1',approvalVersion:1,documentVersion:1,paths:['/workspace/code.mjs']});
 f.gitEvidence.stagedPaths.pop();
 const d=accept(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(d.proposedTransition.acceptance.documentEvidence,undefined);
});
test('acceptance without revisions keeps the previous shape',()=>{
 const d=accept(fixture());
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(Object.hasOwn(d.proposedTransition.acceptance,'documentEvidence'),false);
});
test('commit preparation and reconciliation bind accepted document hashes',async t=>{
 await t.test('prepare holds when the approved document changes',()=>{
  const f=accepted(revisedAcceptanceFixture());
  assert.equal(prepare(f).decision,'allow');
  const next=structuredClone(f.state.records[1]);
  Object.assign(next,{requestId:'approval:v3',revision:5,messageRef:'v3'});
  Object.assign(next.data,{approvalVersion:3,documentVersion:3,affectedTaskIds:['T9']});
  next.data.documents[0].approvalRef='v3';
  Object.assign(next.data.documentRevision.documents[0],{contentHash:V3,copyPath:'/repo/.git/arc/v3.md'});
  f.state.records.push(next);
  assertAcceptanceHold(prepare(f),'Acceptance no longer matches the current approved documents');
 });
 await t.test('reconcile records the accepted hash and preserves a mismatch',()=>{
  const f=prepared(accepted(revisedAcceptanceFixture()));
  delete f.gitEvidence.indexDocuments;
  f.gitEvidence.committedDocuments=[{gitPath:'plan.md',contentHash:V2P}];
  const d=reconcile(f);
  assert.equal(d.decision,'allow',d.reason);
  assert.deepEqual(d.proposedTransition.commit.documents,[{gitPath:'plan.md',contentHash:V2P,approvedHash:V2,approvalRequestId:'approval:v2'}]);
  f.gitEvidence.committedDocuments[0].contentHash=V2;
  const mismatch=reconcile(f);
  assertAcceptanceHold(mismatch,'Committed approved documents differ from the accepted content');
  assert.equal(mismatch.proposedTransition.result.status,'mismatch');
 });
});
test('acceptRequiresExactCriteriaChecksAndFindings',()=>{
 const f=fixture();assert.equal(accept(f).decision,'allow');assert.equal(f.state.tasks[0].status,'pending');
 for(const mutate of [f=>f.request.arguments.criteria=[],f=>f.request.arguments.checkIds=[],f=>f.state.checks[0].changeFingerprint=hash('d'),f=>f.state.checks[0].verificationActor.id='implementer',f=>f.state.findings.push({id:'F',scope:'task',taskId:'T1',status:'open'}),f=>f.state.records[0].messageRef='changed',f=>f.request.actor.role='implementer']){const f=fixture();mutate(f);assert.equal(accept(f).decision,'hold');}
});
test('legacy qa check satisfies acceptance',()=>{
 const f=fixture();
 f.state.checks[0].verificationActor.role='qa';
 assert.equal(accept(f).decision,'allow');
 assert.equal(f.state.checks[0].verificationActor.role,'qa');
});
test('legacy qa finding recheck satisfies acceptance',()=>{
 const f=fixture();
 f.request.arguments.findingIds=['F1'];
 f.state.findings.push({id:'F1',scope:'task',taskId:'T1',status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer',role:'implementer'},recheckRef:'recheck',recheckActor:{id:'qa1',role:'qa'},changeFingerprint:hash('a')});
 assert.equal(accept(f).decision,'allow');
 assert.equal(f.state.findings[0].recheckActor.role,'qa');
});
// The required check passed at fingerprint a; its earlier failure and the finding belong to fingerprint b.
function recheckedFindingFixture(){
 const f=fixture(),{state,request}=f;
 state.checks.unshift({...structuredClone(state.checks[0]),id:'failed',status:'failed',verdict:'unmet',changeFingerprint:hash('b'),resultRef:'tester:failed'});
 state.findings.push({id:'F1',checkId:'failed',scope:'task',taskId:'T1',status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer',role:'implementer'},recheckRef:'recheck',recheckActor:{id:'qa1',role:'tester'},changeFingerprint:hash('b')});
 request.arguments.findingIds=['F1'];
 return f;
}
for(const [name,mutate] of [
 ['at an older fingerprint',()=>{}],
 ['at the current fingerprint',f=>{f.state.findings[0].changeFingerprint=hash('a');}]
])test(`a finding closed ${name} allows acceptance, commit and reconcile once its check passes`,()=>{
 const f=recheckedFindingFixture();
 mutate(f);
 const d=reconcile(prepared(accepted(f)));
 assert.equal(d.decision,'allow',d.reason);
});
test('a finding closed at an older fingerprint holds without a current pass of its own required check',async t=>{
 const cases={
  'check is not required':f=>{f.state.checks[0].descriptor={...f.state.checks[0].descriptor,args:['other']};},
  'check record is missing':f=>{f.state.findings[0].checkId='missing';},
  'finding has no check':f=>{delete f.state.findings[0].checkId;},
  'latest result is from the older fingerprint':f=>{f.state.checks[1].changeFingerprint=hash('b');},
  'latest result failed':f=>{Object.assign(f.state.checks[1],{status:'failed',verdict:'unmet'});},
  'finding is only resolved':f=>{f.state.findings[0].status='resolved';},
  'finding has no recheck':f=>{delete f.state.findings[0].recheckRef;}
 };
 for(const [name,mutate] of Object.entries(cases))await t.test(name,()=>{
  const f=recheckedFindingFixture();
  mutate(f);
  assertAcceptanceHold(accept(f),'Exact criteria, current required Tester checks and closed findings required');
 });
});
test('acceptedFingerprintCannotCommitDifferentIndex',()=>{for(const mutate of [f=>f.gitEvidence.indexTree=oid('d'),f=>f.gitEvidence.stagedFingerprint=hash('d'),f=>f.evidence.changes.tasks.T1=hash('d'),f=>f.state.tasks[0].criteria=['changed']]){const f=accepted();mutate(f);assert.equal(prepare(f).decision,'hold');}});
test('unrelatedStagedPathsHold',()=>{const f=fixture();f.gitEvidence.stagedPaths.push('other.mjs');assert.equal(accept(f).decision,'hold');const g=fixture();g.state.tasks.push({...g.state.tasks[0],id:'T2'});assert.equal(accept(g).decision,'hold','overlapping another task must hold');});
test('unstagedScopedChangesHold',()=>{for(const key of ['workingPaths','untrackedPaths']){const f=fixture();f.gitEvidence[key]=['code.mjs'];assert.equal(accept(f).decision,'hold');}});
test('sameFileSemanticLimitIsVisible',()=>{const d=accept(fixture());assert.equal(d.decision,'allow');assert.match(d.semanticLimit,/same file/i);assert.equal(d.coverage.nativeVerified,false);assert.equal(d.proposedTransition.acceptance.source,'operator-attested');});
test('commitResultMustMatchParentTreePathsHead',()=>{const f=prepared(),d=reconcile(f);assert.equal(d.decision,'allow',d.reason);assert.equal(d.proposedTransition.commit.commit,oid('c'));assert.equal(f.state.tasks[0].status,'accepted');for(const mutate of [f=>f.gitEvidence.commit.parent=oid('d'),f=>f.gitEvidence.commit.tree=oid('d'),f=>f.gitEvidence.commit.paths=['other.mjs'],f=>f.gitEvidence.commit.head=oid('d'),f=>f.gitEvidence.target.branch='other',f=>f.gitEvidence.workingPaths=['code.mjs'],f=>f.gitEvidence.stagedPaths=['other.mjs'],f=>f.result.data.commit=oid('d'),f=>f.state.checks[0].status='failed',f=>f.state.findings.push({id:'F',scope:'task',taskId:'T1',status:'open'})]){const f=prepared();mutate(f);assert.equal(reconcile(f).decision,'hold');}});
test('failedReconcileKeepsActualHistory',()=>{const f=prepared();f.gitEvidence.commit.tree=oid('d');const before=structuredClone(f.state),d=reconcile(f);assert.equal(d.decision,'hold');assert.equal(d.proposedTransition.observation.commit.tree,oid('d'));assert.equal(d.proposedTransition.result.status,'mismatch');assert.deepEqual(f.state,before);});
test('commitReplayNeverCreatesSecondEffect',()=>{const f=prepared();f.intent.status='succeeded';f.state.commits.push({taskId:'T1',commit:oid('c')});assert.equal(reconcile(f).decision,'hold');assert.equal(prepare(f).decision,'hold');});
test('acceptance cannot be repeated and failed check history requires its successful current recheck',()=>{const f=accepted();f.request=fixture().request;assert.equal(accept(f).decision,'hold');const g=fixture();g.state.checks.unshift({...g.state.checks[0],id:'failed',status:'failed'});assert.equal(accept(g).decision,'allow');g.state.checks.push({...g.state.checks[0],id:'failed-again'});assert.equal(accept(g).decision,'hold');});
for(const revised of [false,true])test(revised?'durable commit observes the task approval lineage and stores its document hashes':'durable acceptance and reconciliation update target only from verified observed Git result',async t=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs'),{runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs'),{workflowStatePath}=await import('../../lib/runtime/scope.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-acceptance-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);
 let target={realpath:cwd,gitCommonDir:common,gitDir:common,head:oid('a'),branch:'main'};const f=revised?revisedAcceptanceFixture():fixture(),actor=f.request.actor;
 let git={...f.gitEvidence,target},changes=f.evidence.changes;
 const observedDocuments=[];
 const args={cwd,workflowId:'acceptance',observe:async()=>target,readCommitGit:async options=>{observedDocuments.push(options.documents);return git;},readChanges:async()=>changes};
 await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor,selection:{messageRef:'target',contentHash:hash('a')}}});
 const file=await workflowStatePath(target,'acceptance'),state=JSON.parse(await fs.readFile(file));
 for(const key of ['tasks','records','assignments','checks'])state[key]=f.state[key];state.tasks[0].paths=git.stagedPaths.map(file=>path.join(cwd,file));state.tasks[0].requiredChecks[0].cwd=cwd;state.checks[0].descriptor=state.tasks[0].requiredChecks[0];
 for(const record of state.records){record.actor=actor;for(const doc of record.data.documents??[])doc.path=path.join(cwd,doc.gitPath);}
 await fs.writeFile(file,JSON.stringify(state));let revision=0;
 const invoke=async(command,input)=>{const out=await runCooperativeCommand({...args,command,input:{requestId:'r'+revision,expectedRevision:revision,actor,...input}});revision=out.revision;return out;};
 assert.equal((await invoke('prepare',{operation:'accept',taskId:'T1',arguments:f.request.arguments})).decision,'allow');
 let stored=JSON.parse(await fs.readFile(file));assert.equal(stored.tasks[0].status,'accepted');assert.equal(stored.intents.length,0);assert.equal(stored.commits.length,0);
 assert.equal((await invoke('prepare',{operation:'commit',taskId:'T1',arguments:{acceptanceId:'r0'}})).decision,'allow');
 target={...target,head:oid('c')};git={...git,target,indexTree:oid('b'),stagedPaths:[],commit:{commit:oid('c'),parent:oid('a'),tree:oid('b'),paths:git.stagedPaths,head:oid('c')}};
 if(revised){delete git.indexDocuments;git.committedDocuments=[{gitPath:'plan.md',contentHash:V2P}];}
 const result={status:'succeeded',messageRef:'actual commit',data:{commit:oid('c')}};
 assert.equal((await invoke('reconcile',{intentId:'r1',actor:{id:'implementer',role:'implementer'},result})).decision,'hold');
 assert.equal(JSON.parse(await fs.readFile(file)).target.head,oid('a'));
 assert.equal((await invoke('reconcile',{intentId:'r1',result:{...result,status:'unknown'}})).decision,'hold');
 assert.equal(JSON.parse(await fs.readFile(file)).intents.find(i=>i.requestId==='r1').status,'unknown');
 assert.equal((await invoke('reconcile',{intentId:'r1',result})).decision,'allow');
 stored=JSON.parse(await fs.readFile(file));assert.equal(stored.target.head,oid('c'));assert.equal(stored.tasks[0].status,'committed');assert.equal(stored.commits.length,1);assert.equal(stored.commitObservations.length,3);assert.equal(stored.targetHistory.at(-1).target.head,oid('a'));
 assert.equal(stored.intents.find(i=>i.requestId==='r1').status,'succeeded');
 const status=await runCooperativeCommand({...args,command:'status',readGit:async()=>({documents:[{gitPath:'plan.md',headHash:V2P}]})});
 assert.equal(status.decision,'allow');
 const repeated=await invoke('reconcile',{intentId:'r1',result});
 assert.equal(repeated.decision,'allow');
 assert.deepEqual(repeated.ruleIds,['cooperative.result-recorded']);
 stored=JSON.parse(await fs.readFile(file));assert.equal(stored.commits.length,1);
 assert.deepEqual(observedDocuments,Array(5).fill(revised?[{gitPath:'plan.md',commit:oid('e'),approvedHash:V2,copyPath:'/repo/.git/arc/v2.md',originalHash:V1,retiredCopies:[]}]:undefined));
 if(revised){
  assert.deepEqual(stored.commits[0].documents,[{gitPath:'plan.md',contentHash:V2P,approvedHash:V2,approvalRequestId:'approval:v2'}]);
  assert.deepEqual(status.pendingRevisions,[]);
 }else{
  const {validateCooperativeState}=await import('../../lib/runtime/cooperative-schema.mjs');
  await t.test('stored document evidence fields validate their entries when present',()=>{
   const valid={gitPath:'plan.md',approvedHash:V1,approvalRequestId:null};
   const state=structuredClone(stored);
   state.acceptances[0].documentEvidence=[{...valid,stagedHash:V2P}];
   state.commits[0].documents=[{...valid,contentHash:V2P}];
   assert.doesNotThrow(()=>validateCooperativeState(state));
   const malformedAcceptance=structuredClone(state);
   malformedAcceptance.acceptances[0].documentEvidence[0].stagedHash='invalid';
   assert.throws(()=>validateCooperativeState(malformedAcceptance),/document evidence/);
   const malformedCommit=structuredClone(state);
   malformedCommit.commits[0].documents[0].approvalRequestId=42;
   assert.throws(()=>validateCooperativeState(malformedCommit),/commit documents/);
  });
 }
});
test('historical Tester for an observed committed task does not become an active pending-task failure',async()=>{
 const {evaluateCooperative}=await import('../../lib/runtime/evaluate.mjs'),{cooperativeVersions}=await import('../../lib/runtime/bootstrap.mjs');
 const f=fixture();Object.assign(f.state,{workflowKind:'cooperative',contractVersion:1,schemaVersion:1,workflowId:'history',coverage:{enforcement:'cooperative',provenance:'operator-attested',nativeVerified:false},versions:await cooperativeVersions()});
 for(const key of ['actors','selections','identities','leases','scopes','approvals','documents','requests','results','audit','targetHistory'])f.state[key]=[];f.state.records[0].actor=f.request.actor;
 f.state.tasks[0].status='committed';f.state.commits=[{taskId:'T1',commit:f.state.target.head,source:'operator-attested',postCommitFingerprint:hash('d')}];
 const d=evaluateCooperative({state:f.state,request:{command:'status'},evidence:{target:f.state.target,versions:f.state.versions,changes:{tasks:{T1:hash('d')}}}});
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(evaluateCooperative({state:f.state,request:{command:'status'},evidence:{target:f.state.target,versions:f.state.versions,changes:{tasks:{T1:hash('e')}}}}).decision,'hold');
});
test('store rejects a verified cooperative decision whose proposed commit was changed',async()=>{
 const {applyCooperativeCommitTransition}=await import('../../lib/runtime/store.mjs');const f=prepared(),d=reconcile(f);
 assert.equal(d.decision,'allow');d.proposedTransition.target.head=oid('f');
 assert.throws(()=>applyCooperativeCommitTransition({state:f.state,decision:d}),/verified/i);
});
test('commit observer reads exact real local commit objects and rejects caller object expressions',async t=>{
 const {readCooperativeCommitGitEvidence}=await import('../../lib/runtime/git-evidence.mjs'),{observeCooperativeTarget}=await import('../../lib/runtime/scope.mjs');
 const cwd=await createTempGitRepo(t,{files:{'fixture.txt':'first\n'}});
 const git=(...args)=>execFileSync('git',args,{cwd,env:isolatedGitEnv(),encoding:'utf8'});
 await writeFile(path.join(cwd,'fixture.txt'),'second\n');
 git('-c','user.name=arc-test','-c','user.email=arc-test@example.invalid','-c','commit.gpgsign=false','commit','-qam','update fixture');
 const target=await observeCooperativeTarget(cwd);
 const observed=await readCooperativeCommitGitEvidence({target,commit:target.head});
 const expected=git('--no-replace-objects','show','--no-patch','--format=%H%n%P%n%T',target.head).trim().split('\n');
 assert.equal(observed.commit.commit,expected[0]);assert.equal(observed.commit.parent,expected[1]);assert.equal(observed.commit.tree,expected[2]);assert.equal(observed.commit.head,target.head);
 await assert.rejects(readCooperativeCommitGitEvidence({target,commit:'HEAD^{tree}'}),/object ID/);
});

test('verified completed task does not own a subsequent task staged path forever',()=>{
 const f=fixture();f.state.tasks.push({...structuredClone(f.state.tasks[0]),id:'T0',status:'committed'});f.state.commits.push({taskId:'T0',requestId:'commit0',observationSource:'local-git'});f.state.intents.push({requestId:'commit0',taskId:'T0',operation:'commit',status:'succeeded'});assert.equal(accept(f).decision,'allow');f.state.commits=[];assert.equal(accept(f).decision,'hold');
});

test('pending dependent task does not own paths before its predecessor finishes',()=>{const f=fixture();f.state.tasks.push({...structuredClone(f.state.tasks[0]),id:'T2',dependencies:['T1']});assert.equal(accept(f).decision,'allow');f.state.intents.push({operation:'assign-agent',taskId:'T2',status:'unknown'});assert.equal(accept(f).decision,'hold');});

function followUpAcceptanceFixture(f=fixture()){
 const {state,request,evidence}=f;
 Object.assign(state.tasks[0],{id:'FU1',requiredChecks:[],followUp:{findingIds:['F1']}});
 if(state.records[1])state.records[1].data.affectedTaskIds=['FU1'];
 state.assignments[0].taskId='FU1';
 state.checks=[];
 evidence.changes={tasks:{FU1:hash('a')},final:hash('f')};
 state.findings.push({id:'F1',scope:'final',origin:'final-review',status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer',role:'implementer'},recheckRef:'review',recheckActor:{id:'reviewer1',role:'reviewer'},changeFingerprint:evidence.changes.final});
 request.taskId='FU1';
 Object.assign(request.arguments,{checkIds:[],findingIds:['F1']});
 return f;
}

test('follow-up acceptance needs findings closed by a Reviewer recheck at the current final fingerprint',()=>{
 const f=followUpAcceptanceFixture();
 const d=accept(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(d.proposedTransition.acceptance.finalFingerprint,f.evidence.changes.final);
});

test('follow-up acceptance requires the resolver to have an active or ended assignment to the follow-up task',async t=>{
 for(const [name,decision,mutate] of [
  ['resolver assigned to T1 and another Implementer assigned to FU1','hold',assignments=>{
   assignments[0].taskId='T1';
   assignments.push({taskId:'FU1',agentId:'other-implementer',status:'active'});
  }],
  ['resolver has no assignment','hold',assignments=>assignments.pop()],
  ['resolver assignment to FU1 is discarded','hold',assignments=>assignments[0].status='discarded'],
  ['resolver assignment to FU1 is active','allow',assignments=>assignments[0].status='active'],
  ['resolver assignment to FU1 is ended','allow',assignments=>assignments[0].status='ended'],
 ])await t.test(name,()=>{
  const f=followUpAcceptanceFixture();
  mutate(f.state.assignments);
  const d=accept(f);
  assert.equal(d.decision,decision,d.reason);
 });
});

test('follow-up acceptance holds for resolved findings, changed final fingerprint, non-empty checkIds, mismatched findingIds or a Tester recheck',async t=>{
 for(const [name,mutate] of [
  ['resolved findings',f=>f.state.findings[0].status='resolved'],
  ['changed final fingerprint',f=>f.evidence.changes.final=hash('d')],
  ['non-empty checkIds',f=>f.request.arguments.checkIds=['tester']],
  ['mismatched findingIds',f=>f.request.arguments.findingIds=['F2']],
  ['Tester recheck',f=>f.state.findings[0].recheckActor.role='tester'],
 ])await t.test(name,()=>{
  const f=followUpAcceptanceFixture();
  mutate(f);
  assert.equal(accept(f).decision,'hold');
 });
});

test('follow-up acceptance holds when pending approved revisions are not staged together',()=>{
 const f=followUpAcceptanceFixture(revisedAcceptanceFixture());
 assert.equal(accept(f).decision,'allow');
 f.gitEvidence.stagedPaths.pop();
 assertAcceptanceHold(accept(f),'Pending approved document revisions must be committed together');
});

test('follow-up commit prepare compares finalFingerprint and reconcile uses the stored value',()=>{
 const f=accepted(followUpAcceptanceFixture());
 f.request.taskId='FU1';
 const original=f.evidence.changes.final;
 f.evidence.changes.final=hash('d');
 assert.equal(prepare(f).decision,'hold');
 f.evidence.changes.final=original;
 prepared(f);
 delete f.evidence.changes.final;
 const d=reconcile(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(d.proposedTransition.commit.fingerprint,f.evidence.changes.tasks.FU1);
});

function sharedPlanFixture(){
 const f=fixture(),{state,request,evidence,gitEvidence}=f;
 const plan={kind:'plan',path:'/workspace/plan.md',gitPath:'plan.md',commit:oid('e'),contentHash:V1,approvalRef:'approved'};
 state.records[0].data.documents=[plan];
 state.tasks[0].paths.push(plan.path);
 state.tasks.push({...state.tasks[0],id:'T3',paths:['/workspace/code3.mjs',plan.path]});
 state.intents.push({requestId:'assign:T1',taskId:'T1',operation:'assign-agent',status:'succeeded'});
 state.checks[0].taskId=request.taskId='T3';
 evidence.changes.tasks.T3=hash('a');
 gitEvidence.stagedPaths=['code3.mjs','plan.md'];
 gitEvidence.indexDocuments=[{gitPath:'plan.md',regular:true,stagedHash:V2P,headHash:V1,copyValid:true,progressOnly:true}];
 return f;
}

function acceptedSharedPlan(f){
 const d=accept(f);
 assert.equal(d.decision,'allow',d.reason);
 f.state.acceptances.push(d.proposedTransition.acceptance);
 f.state.tasks.find(t=>t.id===f.request.taskId).status='accepted';
 Object.assign(f.request,{requestId:'commit',operation:'commit',arguments:{acceptanceId:'accept'}});
 return f;
}

test('shared approved document paths do not count as another task change',()=>{
 const f=acceptedSharedPlan(sharedPlanFixture());
 const d=prepare(f);
 assert.equal(d.decision,'allow',d.reason);
});

test('another task code path still holds with a shared plan',()=>{
 const f=sharedPlanFixture();
 f.state.tasks[1].paths.push('/workspace/code.mjs');
 f.gitEvidence.stagedPaths.push('code.mjs');
 assertAcceptanceHold(accept(f),'Index includes another task changes');
});

test('acceptance exempts only documents approved for the current task',async t=>{
 const f=sharedPlanFixture(),{state,request,gitEvidence}=f;
 const [original]=state.records,[taskA,taskB]=state.tasks;
 const [plan1]=original.data.documents;
 const spec={...plan1,kind:'spec',path:'/workspace/spec.md',gitPath:'spec.md'};
 const plan2={...plan1,path:'/workspace/plan2.md',gitPath:'plan2.md',approvalRef:'approval-b'};
 original.data.documents.push(spec);
 taskA.paths.push(spec.path);
 state.records.push({...original,messageRef:'approval-b',data:{
  approvalVersion:2,documentVersion:2,affectedTaskIds:[taskB.id],
  documents:[{...spec,approvalRef:'approval-b'},plan2],
 }});
 state.revision=request.expectedRevision=2;
 Object.assign(taskB,{approvalRef:'approval-b',approvalVersion:2,documentVersion:2});
 taskB.paths.push(spec.path,plan2.path);

 await t.test('another approval’s non-progress plan change holds',()=>{
  const scenario=structuredClone(f);
  scenario.gitEvidence.indexDocuments[0].progressOnly=false;
  assertAcceptanceHold(accept(scenario),'Index includes another task changes');
 });
 await t.test('progress in the current approved spec and plan is allowed',()=>{
  const scenario=structuredClone(f);
  scenario.gitEvidence.stagedPaths=[spec.gitPath,plan2.gitPath];
  scenario.gitEvidence.indexDocuments=[spec,plan2].map(({gitPath})=>({
   gitPath,regular:true,stagedHash:V2P,headHash:V1,copyValid:true,progressOnly:true,
  }));
  const d=accept(scenario);
  assert.equal(d.decision,'allow',d.reason);
  assert.deepEqual(d.proposedTransition.acceptance.documentEvidence.map(d=>d.gitPath),['spec.md','plan2.md']);
 });
});

test('acceptance checks staged approved documents without revisions',async t=>{
 for(const [key,reason] of [
  ['regular','Staged approved documents must be regular files'],
  ['copyValid','Approved revision copy is missing or does not match its approved hash'],
  ['progressOnly','Staged approved documents differ from the approved content beyond progress records'],
 ])await t.test(key,()=>{
  const f=sharedPlanFixture();
  f.state.tasks[0].paths.pop();
  f.gitEvidence.indexDocuments[0][key]=false;
  assertAcceptanceHold(accept(f),reason);
 });
 await t.test('missing index evidence',()=>{
  const f=sharedPlanFixture();
  f.state.tasks[0].paths.pop();
  delete f.gitEvidence.indexDocuments;
  assertAcceptanceHold(accept(f),'Staged approved documents must be regular files');
 });
 const f=sharedPlanFixture();
 f.state.tasks[0].paths.pop();
 const d=accept(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.deepEqual(d.proposedTransition.acceptance.documentEvidence,[{gitPath:'plan.md',stagedHash:V2P,approvedHash:V1,approvalRequestId:null}]);
});

test('acceptance without staged documents records no document evidence',()=>{
 const f=sharedPlanFixture();
 f.gitEvidence.stagedPaths.pop();
 const d=accept(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.equal(Object.hasOwn(d.proposedTransition.acceptance,'documentEvidence'),false);
});

test('reconcile compares committed documents without revisions',()=>{
 const f=sharedPlanFixture();
 f.state.tasks[0].paths.pop();
 prepared(acceptedSharedPlan(f));
 f.gitEvidence.committedDocuments=[{gitPath:'plan.md',contentHash:V1}];
 assertAcceptanceHold(reconcile(f),'Committed approved documents differ from the accepted content');
});

test('an unrevised plan accepts new progress after an earlier progress commit',async t=>{
 const {createHash}=await import('node:crypto');
 const {observeCooperativeTarget}=await import('../../lib/runtime/scope.mjs');
 const {readCooperativeCommitGitEvidence}=await import('../../lib/runtime/git-evidence.mjs');
 const original='# plan\n- [ ] T1\n- [ ] T3\n';
 const earlier=original.replace('- [ ] T1','- [x] T1');
 const current=earlier.replace('- [ ] T3','- [x] T3');
 const cwd=await createTempGitRepo(t,{files:{'plan.md':original,'code3.mjs':'original'}});
 const git=(...args)=>execFileSync('git',args,{cwd,env:isolatedGitEnv(),encoding:'utf8'}).trim();
 const commit=git('rev-parse','HEAD');
 await writeFile(path.join(cwd,'plan.md'),earlier);
 git('add','--','plan.md');
 git('-c','user.name=arc-test','-c','user.email=arc-test@example.invalid','-c','commit.gpgsign=false',
  'commit','-qm','earlier progress');
 await writeFile(path.join(cwd,'plan.md'),current);
 await writeFile(path.join(cwd,'code3.mjs'),'edited');
 git('add','--','plan.md','code3.mjs');
 const f=sharedPlanFixture();
 const target=f.state.target=await observeCooperativeTarget(cwd);
 for(const task of f.state.tasks)task.paths=task.paths.map(p=>path.join(cwd,path.basename(p)));
 const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
 const approvedHash=digest(original);
 Object.assign(f.state.records[0].data.documents[0],{path:path.join(cwd,'plan.md'),commit,contentHash:approvedHash});
 f.evidence.git=await readCooperativeCommitGitEvidence({target,documents:[
  {gitPath:'plan.md',commit,approvedHash,originalHash:approvedHash,copyPath:null,retiredCopies:[]},
 ]});
 const d=accept(f);
 assert.equal(d.decision,'allow',d.reason);
 assert.deepEqual(d.proposedTransition.acceptance.documentEvidence,[
  {gitPath:'plan.md',stagedHash:digest(current),approvedHash,approvalRequestId:null},
 ]);
});

test('follow-up acceptance pairs final-test with Tester and final-review with Reviewer',()=>{
 for(const [origin,expected] of [['final-test','tester'],['final-review','reviewer']]){
  for(const role of ['tester','reviewer']){
   const f=followUpAcceptanceFixture();
   Object.assign(f.state.findings[0],{origin,recheckActor:{id:'rechecker',role}});
   assert.equal(accept(f).decision,role===expected?'allow':'hold');
  }
 }
});

function connectedFixture(){
 const f=fixture(),{state,request,evidence,gitEvidence}=f,from=hash('c'),to=hash('d'),content=hash('e');
 Object.assign(state.tasks[0],{requiredChecks:[],followUp:{findingIds:['F1']}});
 state.findings=[{id:'F1',scope:'final',origin:'final-review',status:'closed',resolutionRef:'fix',resolutionActor:{id:'implementer',role:'implementer'},recheckRef:'review',recheckActor:{id:'reviewer',role:'reviewer'},changeFingerprint:from}];
 state.checks=[{id:'review',scope:'final',operation:'review',descriptor:{kind:'source-review',paths:['/workspace']},status:'passed',verdict:'proven',stale:false,changeFingerprint:from,contentFingerprint:content}];
 state.intents=[{requestId:'review',operation:'review',scope:'final',status:'succeeded',target:structuredClone(state.target)}];
 Object.assign(request.arguments,{checkIds:[],findingIds:['F1']});
 Object.assign(evidence.changes,{final:to,content:{tasks:{},final:content}});
 gitEvidence.stagedChanges=[{path:'code.mjs',status:'M',oldMode:'100644',newMode:'100644'}];
 return f;
}
const addedFile={path:'code.mjs',status:'A',oldMode:'000000',newMode:'100644'};
const confirmation=(over={})=>({id:'staged',scope:'final',operation:'check',descriptor:{kind:'final-test',finalScope:'staged'},status:'passed',verdict:'proven',stale:false,changeFingerprint:hash('d'),...over});

test('one staging connection serves acceptance, commit preparation and reconciliation',()=>{
 const f=accepted(connectedFixture());
 assert.deepEqual(f.state.acceptances[0].stagingConnection,{fromFingerprint:hash('c'),toFingerprint:hash('d'),contentFingerprint:hash('e'),fileSetChanged:false,confirmCheckId:null});
 assert.equal(f.state.findings[0].changeFingerprint,hash('c'));
 const d=reconcile(prepared(f));
 assert.equal(d.decision,'allow',d.reason);
});

test('a changed file set needs a passing staged check at the staged fingerprint',()=>{
 for(const [check,allowed] of [[null,false],[confirmation(),true],[confirmation({status:'failed',verdict:'unmet'}),false],[confirmation({stale:true}),false],[confirmation({changeFingerprint:hash('f')}),false]]){
  const f=connectedFixture();
  f.gitEvidence.stagedChanges=[addedFile];
  if(check)f.state.checks.push(check);
  const d=accept(f);
  assert.equal(d.decision,allowed?'allow':'hold');
  if(allowed)assert.equal(d.proposedTransition.acceptance.stagingConnection.confirmCheckId,'staged');
  else assert.match(d.reason,/needs a passing staged check/);
 }
});

test('changed content, HEAD or missing evidence breaks the connection',()=>{
 for(const [mutate,reason] of [
  [f=>f.evidence.changes.content.final=hash('f'),/content differs from the last pass/],
  [f=>f.state.intents[0].target.head=oid('f'),/HEAD differs from the last pass/],
  [f=>delete f.gitEvidence.stagedChanges,/staged change kinds are unavailable/],
  [f=>f.gitEvidence.workingPaths=['code.mjs'],/Unstaged or untracked task changes/],
  [f=>f.state.checks[0].stale=true,/closed findings required$/],
 ]){
  const f=connectedFixture();mutate(f);
  const d=accept(f);
  assert.equal(d.decision,'hold');assert.match(d.reason,reason);
 }
});

test('an unrecorded staged check holds the follow-up acceptance',()=>{
 const staged=over=>({requestId:'staged',operation:'check',scope:'final',descriptor:{kind:'final-test',finalScope:'staged'},status:'prepared',target:{},...over});
 for(const [over,decision] of [[{},'hold'],[{status:'unknown'},'hold'],[{status:'mismatch'},'hold'],[{status:'succeeded'},'allow'],[{status:'cancelled'},'allow'],[{stale:true},'hold'],[{stale:true,status:'cancelled'},'allow']]){
  const f=connectedFixture();f.state.intents.push(staged(over));
  const d=accept(f);
  assert.equal(d.decision,decision,JSON.stringify(over));
  if(decision==='hold')assert.match(d.reason,/unrecorded staged checks: staged$/);
 }
});

test('the latest staged check at the staged fingerprint counts',()=>{
 const failed={status:'failed',verdict:'unmet'};
 for(const [rows,allowed] of [
  [[failed,{}],true],
  [[{},failed],false],
  [[{id:'first',...failed},{}],true],
  [[{id:'first'},failed],false],
  [[{},{status:'unverified',verdict:'unverified',stale:true}],false],
 ]){
  const f=connectedFixture();
  f.gitEvidence.stagedChanges=[addedFile];
  f.state.checks.push(...rows.map(confirmation));
  assert.equal(accept(f).decision,allowed?'allow':'hold',JSON.stringify(rows));
 }
});

test('a staging connection covers every finding of the follow-up from one final pass',()=>{
 const f=connectedFixture(),{state,request}=f;
 state.findings.push({...structuredClone(state.findings[0]),id:'F2'});
 state.tasks[0].followUp.findingIds=request.arguments.findingIds=['F1','F2'];
 for(const finding of state.findings)Object.assign(finding,{origin:'final-test',recheckActor:{id:'final-tester',role:'tester'}});
 Object.assign(state.checks[0],{operation:'check',descriptor:{kind:'final-test',finalScope:'recheck'}});
 assert.equal(accept(f).decision,'allow');
 for(const mutate of [finding=>finding.changeFingerprint=hash('f'),finding=>finding.status='open']){
  const g=structuredClone(f);mutate(g.state.findings[1]);
  assert.equal(accept(g).decision,'hold');
 }
});

test('approved documents outside the final fingerprint need no staged check',()=>{
 const staged=(changes)=>{
  const f=connectedFixture(),{state,evidence,gitEvidence}=f;
  state.tasks[0].paths.push('/workspace/plan.md');
  state.records[0].data.documents=[{kind:'plan',path:'/workspace/plan.md',gitPath:'plan.md',commit:oid('e'),contentHash:V1,approvalRef:'approved'}];
  gitEvidence.stagedPaths.push('plan.md');
  gitEvidence.indexDocuments=[{gitPath:'plan.md',regular:true,stagedHash:V2P,headHash:V1,copyValid:true,progressOnly:true}];
  gitEvidence.stagedChanges=[...evidence.git.stagedChanges,...changes];
  return accept(f);
 };
 for(const change of [{status:'M',oldMode:'100644'},{status:'M',oldMode:'100755'},{status:'A',oldMode:'000000'}]){
  const d=staged([{path:'plan.md',newMode:'100644',...change}]);
  assert.equal(d.decision,'allow',d.reason);
  assert.equal(d.proposedTransition.acceptance.stagingConnection.fileSetChanged,false);
 }
 assert.match(staged([{...addedFile,path:'note.md'}]).reason,/needs a passing staged check$/);
});

test('request arguments cannot claim a staging connection',()=>{
 const f=connectedFixture();
 f.evidence.changes.content.final=hash('f');
 f.request.arguments.stagingConnection={fromFingerprint:hash('c'),toFingerprint:hash('d'),contentFingerprint:hash('f'),fileSetChanged:false,confirmCheckId:null};
 const d=accept(f);
 assert.equal(d.decision,'hold');assert.match(d.reason,/content differs from the last pass/);
 const valid=connectedFixture();
 valid.request.arguments.stagingConnection=f.request.arguments.stagingConnection;
 assert.equal(accept(valid).decision,'hold');
});

test('a stored staging connection must be complete and match its acceptance',async()=>{
 const {validateCooperativeState}=await import('../../lib/runtime/cooperative-schema.mjs'),{cooperativeVersions}=await import('../../lib/runtime/bootstrap.mjs');
 const {state}=accepted(connectedFixture()),actor={id:'operator',role:'orchestrator'};
 Object.assign(state,{workflowKind:'cooperative',contractVersion:1,schemaVersion:1,workflowId:'staging',coverage:{enforcement:'cooperative',provenance:'operator-attested',nativeVerified:false},versions:await cooperativeVersions(),intents:[]});
 for(const key of ['actors','selections','identities','leases','scopes','approvals','documents','requests','results','audit','targetHistory'])state[key]=[];
 state.records[0].actor=actor;
 for(const entry of [...state.checks,...state.findings])entry.source='operator-attested';
 assert.doesNotThrow(()=>validateCooperativeState(state));
 const stored=change=>{const next=structuredClone(state);change(next.acceptances[0],next.acceptances[0].stagingConnection);return next;};
 for(const change of [
  acceptance=>delete acceptance.stagingConnection,
  (_,connection)=>Object.assign(connection,{fileSetChanged:true,confirmCheckId:'staged'}),
 ])assert.doesNotThrow(()=>validateCooperativeState(stored(change)));
 for(const change of [
  acceptance=>acceptance.stagingConnection=null,
  acceptance=>acceptance.finalFingerprint=hash('f'),
  acceptance=>delete acceptance.finalFingerprint,
  (_,connection)=>delete connection.confirmCheckId,
  (_,connection)=>connection.extra=true,
  (_,connection)=>connection.fromFingerprint='invalid',
  (_,connection)=>connection.fromFingerprint=connection.toFingerprint,
  (_,connection)=>connection.toFingerprint=hash('f'),
  (_,connection)=>connection.contentFingerprint=null,
  (_,connection)=>connection.fileSetChanged='false',
  (_,connection)=>connection.fileSetChanged=true,
  (_,connection)=>connection.confirmCheckId='staged',
 ])assert.throws(()=>validateCooperativeState(stored(change)),/acceptance staging connection/,change.toString());
});

test('commit preparation and reconciliation refuse a stored connection from another pass',()=>{
 const f=accepted(connectedFixture());
 f.state.acceptances[0].stagingConnection.fromFingerprint=hash('f');
 assert.equal(prepare(f).decision,'hold');
 const g=prepared(accepted(connectedFixture()));
 g.state.acceptances[0].stagingConnection.fromFingerprint=hash('f');
 assert.equal(reconcile(g).decision,'hold');
});

test('a follow-up is held while the latest staged check at the current fingerprint has not passed',()=>{
 const failed={status:'failed',verdict:'unmet'},unverified={status:'unverified',verdict:'unverified'},stale={stale:true};
 const connected=connectedFixture,direct=()=>{
  const f=connectedFixture();
  f.state.findings[0].changeFingerprint=f.evidence.changes.final;
  return f;
 };
 for(const [rows,allowed] of [
  [[],true],
  [[{}],true],
  [[failed],false],
  [[unverified],false],
  [[failed,{}],true],
  [[{},failed],false],
  [[{...failed,changeFingerprint:hash('f')}],true],
  // A stale row never clears a failure, and only a stale failure blocks by itself.
  [[{...unverified,...stale}],true],
  [[{},{...unverified,...stale}],true],
  [[failed,{...unverified,...stale}],false],
  [[failed,stale],false],
  [[{...failed,...stale}],false],
  [[{...failed,...stale},{}],true],
 ])for(const make of [direct,connected]){
  const f=make();f.state.checks.push(...rows.map(confirmation));
  const d=accept(f),label=make.name+JSON.stringify(rows);
  assert.equal(d.decision,allowed?'allow':'hold',label);
  if(!allowed)assert.match(d.reason,/closed findings required; latest staged check did not pass: staged$/,label);
 }
});

test('one staged check is named once in the hold reason',()=>{
 const changed=connectedFixture();
 changed.gitEvidence.stagedChanges=[addedFile];
 changed.state.checks.push(confirmation({status:'failed',verdict:'unmet'}));
 assert.match(accept(changed).reason,/closed findings required; staging connection: the changed file set needs a passing staged check$/);
 const unrecorded=connectedFixture();
 unrecorded.state.checks.push(confirmation({status:'unverified',verdict:'unverified'}));
 unrecorded.state.intents.push({requestId:'staged',operation:'check',scope:'final',descriptor:{kind:'final-test',finalScope:'staged'},status:'unknown',target:{}});
 assert.match(accept(unrecorded).reason,/closed findings required; unrecorded staged checks: staged$/);
});
