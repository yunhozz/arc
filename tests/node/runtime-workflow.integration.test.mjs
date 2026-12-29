import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {initializeCooperativeWorkflow} from '../../lib/runtime/bootstrap.mjs';
import {runCooperativeCommand} from '../../lib/runtime/cooperative.mjs';
import {workflowStatePath} from '../../lib/runtime/scope.mjs';
import {saveRevisionCopy} from '../../lib/runtime/handoff-record.mjs';
const hash='sha256:'+'a'.repeat(64);
const descriptors={push:{repository:'repo',destination:'origin',refspec:'main:main',sourceOid:'a'.repeat(40),expectedRemoteOid:'b'.repeat(40)},merge:{repository:'repo',changeRef:'change/1',targetRef:'main',expectedTargetOid:'b'.repeat(40)},deploy:{service:'host',project:'app',environment:'production',artifactId:'build-1',destination:'region-1'},publish:{service:'registry',namespace:'team',name:'app',version:'1.0',artifactHash:hash,destination:'registry'}};
async function setup(t,extraInput={}){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-external-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);const target={realpath:cwd,gitCommonDir:common,gitDir:common,head:'a'.repeat(40),branch:'main'};const args={cwd,workflowId:'external',observe:async()=>target};const actor={id:'operator',role:'orchestrator'};await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor,selection:{messageRef:'target',contentHash:hash},...extraInput}});let revision=0;return {args,actor,target,file:await workflowStatePath(target,'external'),invoke:async(command,input)=>{const out=await runCooperativeCommand({...args,command,input:{requestId:'r'+revision,expectedRevision:revision,actor,...input}});revision=out.revision;return out;}};}
test('synthetic external interruption resume audit and resolution do not execute effects',async t=>{
 const f=await setup(t),scope=[f.args.cwd],operation='push',descriptor=descriptors.push;
 assert.equal((await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'user:push',data:{operation,scope,descriptor}}})).decision,'allow');
 const prepared=await f.invoke('prepare',{operation,arguments:{approvalRef:'user:push',scope,descriptor}});assert.equal(prepared.decision,'allow');
 // A fresh command invocation reads the same durable intent after interruption.
 let status=await runCooperativeCommand({...f.args,command:'status'});assert.equal(status.decision,'hold');assert.equal(status.state.intents.length,1);assert.equal(status.support.phases.length,3);assert.equal(status.support.modes.omission,'unsupported');
 const intentId=prepared.requestId,result={status:'unknown',messageRef:'interrupted',data:{operation,scope,descriptor}};
 assert.equal((await f.invoke('result',{intentId,result})).decision,'hold');assert.equal((await f.invoke('prepare',{operation,arguments:{approvalRef:'user:push',scope,descriptor}})).decision,'hold');
 assert.equal((await f.invoke('reconcile',{intentId,result:{...result,status:'succeeded',messageRef:'operator:investigated'}})).decision,'allow');
 status=await runCooperativeCommand({...f.args,command:'status'});assert.equal(status.decision,'allow');assert.equal(status.state.intents[0].status,'succeeded');assert.equal(status.state.results.length,2);assert.equal(status.state.results[1].data.remoteVerified,false);assert.deepEqual(status.state.audit.map(a=>a.command),['init','record','prepare','result','prepare','reconcile']);assert.equal(status.state.audit.at(-1).intentId,intentId);assert.equal(status.state.audit.at(-1).resolution,'succeeded');assert.equal(status.state.identities.length,0);
 const stored=JSON.parse(await fs.readFile(f.file));assert.equal(stored.results[0].status,'unknown');assert.equal(stored.requests.length,5);
});
test('all external actions persist target mismatch and require exact same-intent resolution',async t=>{
 for(const [operation,descriptor] of Object.entries(descriptors)){await t.test(operation,async t=>{const f=await setup(t),scope=[f.args.cwd];await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'user:external',data:{operation,scope,descriptor}}});const p=await f.invoke('prepare',{operation,arguments:{approvalRef:'user:external',scope,descriptor}});assert.equal(p.decision,'allow');const result={status:'succeeded',messageRef:'result',data:{operation,scope,descriptor:{...descriptor,extra:'different'}}};assert.equal((await f.invoke('result',{intentId:p.requestId,result})).decision,'hold');let state=JSON.parse(await fs.readFile(f.file));assert.equal(state.intents[0].status,'mismatch');assert.equal(state.results[0].status,'mismatch');assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result:{...result,data:{operation,scope,descriptor}}})).decision,'allow');});}
});
test('secret inputs never enter durable audit or error output and runtime drift stays held',async t=>{
 const f=await setup(t),before=await fs.readFile(f.file,'utf8');await assert.rejects(f.invoke('record',{evidence:{kind:'external-approval',messageRef:'approval',data:{operation:'push',scope:[f.args.cwd],descriptor:{...descriptors.push,destination:'https://user:password@example.com'}}}}),/Secret-free/);assert.equal(await fs.readFile(f.file,'utf8'),before);
 const state=JSON.parse(before);state.versions.runtimeHash='sha256:'+'b'.repeat(64);await fs.writeFile(f.file,JSON.stringify(state));assert.equal((await runCooperativeCommand({...f.args,command:'status'})).decision,'hold');assert.equal(JSON.parse(await fs.readFile(f.file)).versions.runtimeHash,state.versions.runtimeHash);
});
test('external approval needs Orchestrator and stale or foreign actor results cannot resolve an intent',async t=>{
 const f=await setup(t),scope=[f.args.cwd],descriptor=descriptors.push,evidence={kind:'external-approval',messageRef:'user:external',data:{operation:'push',scope,descriptor}};
 assert.equal((await f.invoke('record',{actor:{id:'implementer',role:'implementer'},evidence})).decision,'hold');
 await f.invoke('record',{evidence});const p=await f.invoke('prepare',{operation:'push',arguments:{approvalRef:evidence.messageRef,scope,descriptor}});
 const result={status:'succeeded',messageRef:'observed',data:{operation:'push',scope,descriptor}};
 assert.equal((await f.invoke('result',{intentId:p.requestId,actor:{id:'implementer',role:'implementer'},result})).decision,'hold');
 let state=JSON.parse(await fs.readFile(f.file));assert.equal(state.intents[0].status,'mismatch');assert.equal(state.results[0].data.remoteVerified,false);assert.ok(state.requests[0].request,'audit must preserve original safe request');
 assert.equal((await f.invoke('reconcile',{expectedRevision:0,intentId:p.requestId,result})).decision,'hold');state=JSON.parse(await fs.readFile(f.file));assert.equal(state.intents[0].status,'mismatch');
});
async function prepareDocumentAssignment(f,kinds){
 const {cwd}=f.args;
 const documents=kinds.map(kind=>({kind,path:path.join(cwd,kind+'.md'),gitPath:kind+'.md',contentHash:hash,approvalRef:'approved',commit:f.target.head}));
 f.args.readGit=async()=>({target:f.target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit:f.target.head,paths:documents.map(d=>d.gitPath),documents}});
 f.args.readChanges=async()=>({tasks:{T1:hash},final:hash});
 const approval=await f.invoke('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}}});
 assert.equal(approval.decision,'allow',approval.reason);
 const descriptor={executable:'/usr/bin/true',args:[],cwd,env:{},outputs:[]};
 const task={id:'T1',paths:[path.join(cwd,'code.mjs'),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};
 const registered=await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'task',data:{kind:'task',task}}});
 assert.equal(registered.decision,'allow',registered.reason);
 return f.invoke('prepare',{operation:'assign-agent',taskId:'T1',arguments:{role:'implementer',paths:task.paths.slice(0,1),operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'synthetic:assignment'}});
}
test('declared planned design and plan workflow reaches assignment through command path',async t=>{
 const f=await setup(t,{planningDepth:'Planned'});
 const assigned=await prepareDocumentAssignment(f,['design','plan']);
 assert.equal(assigned.decision,'allow',assigned.reason);
 assert.deepEqual(assigned.ruleIds,['cooperative.assignment-prepared']);
 const status=await runCooperativeCommand({...f.args,command:'status'});
 assert.equal(status.state.planningDepth,'Planned');
});
test('declared planned plan-only workflow is held at documents',async t=>{
 const f=await setup(t,{planningDepth:'Planned'});
 const assigned=await prepareDocumentAssignment(f,['plan']);
 assert.equal(assigned.decision,'hold');
 assert.deepEqual(assigned.ruleIds,['cooperative.documents']);
});
test('undeclared plan-only workflow is held at documents',async t=>{
 const f=await setup(t);
 const assigned=await prepareDocumentAssignment(f,['plan']);
 assert.equal(assigned.decision,'hold');
 assert.ok(assigned.ruleIds.includes('cooperative.documents'));
});
test('synthetic approved documents assignment Tester acceptance commit and external recovery share one audit',async t=>{
 const f=await setup(t),cwd=f.args.cwd,documents=['spec','plan'].map(kind=>({kind,path:path.join(cwd,kind+'.md'),gitPath:kind+'.md',contentHash:hash,approvalRef:'approved',commit:f.target.head}));
 let target=f.target;f.args.observe=async()=>target;
 f.args.readGit=async()=>({target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit:f.target.head,paths:documents.map(d=>d.gitPath),documents}});
 f.args.readChanges=async()=>({tasks:{T1:hash},final:hash});
 let git={target,indexTree:'b'.repeat(40),stagedFingerprint:hash,stagedPaths:['code.mjs'],workingPaths:[],untrackedPaths:[]};f.args.readCommitGit=async()=>git;
 const descriptor={executable:'/usr/bin/true',args:[],cwd,env:{},outputs:[]};
 await f.invoke('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}}});
 const task={id:'T1',paths:[path.join(cwd,'code.mjs'),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};
 assert.equal((await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'task',data:{kind:'task',task}}})).decision,'allow');
 const assigned=await f.invoke('prepare',{operation:'assign-agent',taskId:'T1',arguments:{role:'implementer',paths:task.paths.slice(0,1),operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'synthetic:assignment'}});assert.equal(assigned.decision,'allow');
 const nativeResult={status:'succeeded',messageRef:'synthetic:implementer',data:{correlation:'synthetic:assignment',taskId:'T1',agentId:'implementer'}};assert.equal((await f.invoke('result',{expectedRevision:0,intentId:assigned.requestId,result:nativeResult})).decision,'hold');assert.equal((await f.invoke('reconcile',{intentId:assigned.requestId,result:nativeResult})).decision,'allow');
 const qaActor={id:'tester',role:'tester'},check=await f.invoke('prepare',{operation:'check',taskId:'T1',arguments:{scope:'task',actor:qaActor,descriptor,changeFingerprint:hash}});assert.equal(check.decision,'allow');
 assert.equal((await f.invoke('result',{intentId:check.requestId,result:{status:'succeeded',messageRef:'synthetic:tester',data:{actor:qaActor,scope:'task',taskId:'T1',descriptor,changeFingerprint:hash,verdict:'proven'}}})).decision,'allow');
 const accepted=await f.invoke('prepare',{operation:'accept',taskId:'T1',arguments:{messageRef:'accepted',criteria:task.criteria,checkIds:[check.requestId],findingIds:[],changeFingerprint:hash}});assert.equal(accepted.decision,'allow');
 const commit=await f.invoke('prepare',{operation:'commit',taskId:'T1',arguments:{acceptanceId:accepted.requestId}});assert.equal(commit.decision,'allow');
 target={...target,head:'c'.repeat(40)};git={...git,target,stagedPaths:[],commit:{commit:target.head,parent:f.target.head,tree:git.indexTree,paths:['code.mjs'],head:target.head}};
 assert.equal((await f.invoke('reconcile',{intentId:commit.requestId,result:{status:'succeeded',messageRef:'synthetic:commit',data:{commit:target.head}}})).decision,'allow');
 const external={...descriptors.push,sourceOid:target.head},scope=task.paths;
 await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'user:push',data:{operation:'push',scope,descriptor:external}}});
 const p=await f.invoke('prepare',{operation:'push',arguments:{approvalRef:'user:push',scope,descriptor:external}});assert.equal(p.decision,'allow');
 assert.equal((await runCooperativeCommand({...f.args,command:'status'})).decision,'hold');
 const result={status:'unknown',messageRef:'synthetic:interrupted',data:{operation:'push',scope,descriptor:external}};assert.equal((await f.invoke('result',{intentId:p.requestId,result})).decision,'hold');assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result:{...result,status:'succeeded',messageRef:'synthetic:investigated'}})).decision,'allow');
 const status=await runCooperativeCommand({...f.args,command:'status'});assert.equal(status.decision,'allow');assert.equal(status.state.tasks[0].status,'committed');assert.equal(status.state.commits.length,1);assert.equal(status.state.intents.filter(i=>i.operation==='push').length,1);assert.equal(status.state.results.at(-1).data.remoteVerified,false);assert.equal(status.state.audit.at(-1).resolution,'succeeded');
});
test('foreign cancellation cannot release an unresolved external effect',async t=>{
 const f=await setup(t),scope=[f.args.cwd],descriptor=descriptors.push;await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'user:external',data:{operation:'push',scope,descriptor}}});const p=await f.invoke('prepare',{operation:'push',arguments:{approvalRef:'user:external',scope,descriptor}});
 const result={status:'cancelled',messageRef:'cancel',data:{operation:'push',scope,descriptor},notExecutedEvidence:{messageRef:'operator:no-effect'}};
 assert.equal((await f.invoke('reconcile',{intentId:p.requestId,actor:{id:'implementer',role:'implementer'},result})).decision,'hold');assert.equal(JSON.parse(await fs.readFile(f.file)).intents[0].status,'mismatch');
 assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result})).decision,'allow');assert.equal(JSON.parse(await fs.readFile(f.file)).intents[0].status,'cancelled');
});

for(const unrelated of [false,true])test(`same-intent current reconciliation resolves only its stale-result marker (${unrelated})`,async t=>{
 const f=await setup(t),scope=[f.args.cwd],descriptor=descriptors.push;await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'approve',data:{operation:'push',scope,descriptor}}});const p=await f.invoke('prepare',{operation:'push',arguments:{approvalRef:'approve',scope,descriptor}});const result={status:'succeeded',messageRef:'reply',data:{operation:'push',scope,descriptor}};
 assert.equal((await f.invoke('result',{expectedRevision:0,intentId:p.requestId,result})).decision,'hold');assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result:{...result,status:'unknown'}})).decision,'hold');if(unrelated){const state=JSON.parse(await fs.readFile(f.file));state.unresolved.push({kind:'unmatched-result',requestId:'other',revision:state.revision});await fs.writeFile(f.file,JSON.stringify(state));}assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result})).decision,'allow');const status=await runCooperativeCommand({...f.args,command:'status'});assert.equal(status.decision,unrelated?'hold':'allow');if(unrelated)assert.ok(status.state.unresolved.some(u=>u.requestId==='other'&&!u.resolvedBy));const marker=status.state.unresolved.find(u=>u.kind==='stale-result');assert.equal(marker.intentId,p.requestId);assert.ok(marker.resolvedBy);assert.equal(status.state.results[0].status,'mismatch');
});
for(const count of [1,2])test(`scope change resolves only with renewed approval documents and all affected task contracts (${count})`,async t=>{
 const f=await setup(t),cwd=f.args.cwd,descriptor={executable:'/usr/bin/true',args:[],cwd,env:{},outputs:[]};f.args.readChanges=async()=>({tasks:{T1:hash},final:hash});
 const documents=['spec','plan'].map(kind=>({kind,path:path.join(cwd,kind+'.md'),gitPath:kind+'.md',contentHash:hash,approvalRef:'approved',commit:f.target.head}));f.args.readGit=async()=>({target:f.target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit:f.target.head,paths:documents.map(d=>d.gitPath),documents}});
 const approve=()=>f.invoke('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}}});const task={id:'T1',paths:[path.join(cwd,'app'),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};const contract=()=>f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'task',data:{kind:'task',task}}});await approve();await contract();await f.invoke('record',{evidence:{kind:'scope',messageRef:'expanded',data:{paths:[cwd],affectedTaskIds:['T1']}}});assert.equal((await runCooperativeCommand({...f.args,command:'status'})).decision,'hold');if(count===2)await f.invoke('record',{evidence:{kind:'scope',messageRef:'expanded-again',data:{paths:[cwd],affectedTaskIds:['T1']}}});task.scopeVersion=count;assert.equal((await contract()).decision,'hold');await approve();assert.equal((await runCooperativeCommand({...f.args,command:'status'})).decision,'hold');assert.equal((await contract()).decision,'allow');const status=await runCooperativeCommand({...f.args,command:'status'});assert.equal(status.decision,'allow');const marker=status.state.unresolved.find(u=>u.kind==='scope-changed');assert.ok(marker.resolvedBy);assert.deepEqual(marker.resolutionEvidence.taskIds,['T1']);
});

test('scope change marker skips completed tasks for empty and new-ID lists',async t=>{
 for(const affectedTaskIds of [['T2'],[],['T1']]){
  const f=await setup(t),cwd=f.args.cwd,descriptor={executable:'/usr/bin/true',args:[],cwd,env:{},outputs:[]};
  f.args.readChanges=async()=>({tasks:{T1:hash,T2:hash},final:hash});
  const documents=['spec','plan'].map(kind=>({kind,path:path.join(cwd,kind+'.md'),gitPath:kind+'.md',contentHash:hash,approvalRef:'approved',commit:f.target.head}));
  f.args.readGit=async({documents})=>({target:f.target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit:f.target.head,paths:documents.map(d=>d.gitPath),documents}});
  const approve=(messageRef,n,affectedTaskIds)=>f.invoke('record',{evidence:{kind:'approval',messageRef,data:{approvalVersion:n,documentVersion:n,affectedTaskIds,documents:documents.map(d=>({...d,approvalRef:messageRef}))}}});
  const task={id:'T1',paths:[path.join(cwd,'app'),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};
  const contract=task=>f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'task:'+task.id,data:{kind:'task',task}}});
  assert.equal((await approve('approved',1,['T1'])).decision,'allow');
  assert.equal((await contract(task)).decision,'allow');
  let state=JSON.parse(await fs.readFile(f.file));
  state.tasks[0].status='committed';
  state.commits.push({commit:'d'.repeat(40),paths:['app'],observationSource:'local-git',requestId:'commit1',acceptanceId:'accept1',taskId:'T1',postCommitFingerprint:hash,source:'operator-attested'});
  state.intents.push({operation:'commit',requestId:'commit1',taskId:'T1',status:'succeeded',fingerprint:hash,source:'operator-attested'});
  state.acceptances.push({id:'accept1',taskId:'T1',approval:structuredClone(state.records.find(r=>r.kind==='approval')),source:'operator-attested'});
  await fs.writeFile(f.file,JSON.stringify(state));
  const scope=await f.invoke('record',{evidence:{kind:'scope',messageRef:'expanded',data:{paths:[cwd],affectedTaskIds:['T2']}}});
  assert.equal(scope.decision,'allow',scope.reason);
  if(affectedTaskIds[0]!=='T2'){
   state=JSON.parse(await fs.readFile(f.file));
   state.unresolved.find(u=>u.kind==='scope-changed').affectedTaskIds=affectedTaskIds;
   await fs.writeFile(f.file,JSON.stringify(state));
  }
  assert.equal((await approve('renewed',2,['T2'])).decision,'allow');
  const result=await contract({...task,id:'T2',approvalRef:'renewed',approvalVersion:2,documentVersion:2,scopeVersion:1});
  assert.equal(result.decision,'allow',result.reason);
  state=JSON.parse(await fs.readFile(f.file));
  const marker=state.unresolved.find(u=>u.kind==='scope-changed');
  assert.equal(marker.resolvedBy,affectedTaskIds[0]==='T1'?undefined:result.requestId,JSON.stringify(affectedTaskIds));
  if(marker.resolvedBy)assert.deepEqual(marker.resolutionEvidence.taskIds,['T2']);
 }
});

test('external result observes checkout HEAD and branch drift before recording success',async t=>{
 for(const key of ['head','branch'])await t.test(key,async t=>{const f=await setup(t),scope=[f.args.cwd],descriptor=descriptors.push;let target={...f.target};f.args.observe=async()=>target;await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'approve',data:{operation:'push',scope,descriptor}}});const p=await f.invoke('prepare',{operation:'push',arguments:{approvalRef:'approve',scope,descriptor}});target={...target,[key]:key==='head'?'c'.repeat(40):'other'};const result={status:'succeeded',messageRef:'reply',data:{operation:'push',scope,descriptor}};assert.equal((await f.invoke('result',{intentId:p.requestId,result})).decision,'hold');const state=JSON.parse(await fs.readFile(f.file));assert.equal(state.intents[0].status,'mismatch');assert.equal(state.results[0].status,'mismatch');assert.equal(state.results[0].data.remoteVerified,false);assert.ok(state.unresolved.some(u=>u.kind==='target-changed'));assert.deepEqual(state.target,f.target);});
});

for(const [shared,tampered,finalOperation] of [[false,false],[true,false],[true,true],[false,false,'check'],[false,false,'review']])test(finalOperation?`actual focused follow-up commit after final ${finalOperation} failure without task Tester`:`two actual focused commits retain earlier Tester and allow final review and status (shared=${shared},tampered=${tampered})`,{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const {execFileSync}=await import('node:child_process');const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-two-task-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',['-c','user.name=ARC Fixture','-c','user.email=fixture@example.invalid',...args],{cwd:root,encoding:'utf8',env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_'))),GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();git('init','-q','-b','main');if(finalOperation)git('commit','--allow-empty','-qm','initial');
 for(const name of ['spec.md','plan.md'])await fs.writeFile(path.join(root,name),'approved\n');git('add','spec.md','plan.md');git('commit','-qm','docs');const docsCommit=git('rev-parse','HEAD');const {createHash}=await import('node:crypto');const contentHash='sha256:'+createHash('sha256').update('approved\n').digest('hex');
 const args={cwd:root,workflowId:'two-task'},actor={id:'operator',role:'orchestrator'};await initializeCooperativeWorkflow({...args,input:{mode:'plan',actor,selection:{messageRef:'selected',contentHash:hash}}});let revision=0;const submit=async(command,input)=>{const out=await runCooperativeCommand({...args,command,input:{requestId:'r'+revision,expectedRevision:revision,actor,...input}});revision=out.revision;return out;};const invoke=async(command,input,decision='allow')=>{const out=await submit(command,input);assert.equal(out.decision,decision,JSON.stringify(out));return out;};
 const documents=['spec','plan'].map(kind=>({kind,path:path.join(root,kind+'.md'),gitPath:kind+'.md',contentHash,approvalRef:'approved',commit:docsCommit}));await invoke('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}}});const descriptor={executable:'/usr/bin/true',args:[],cwd:root,env:{},outputs:[]};
 for(const id of ['T1','T2'])await invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task:{id,paths:[path.join(root,(shared?'shared':id)+'.mjs'),...documents.map(d=>d.path),...(shared&&id==='T1'?[path.join(root,'extra.mjs')]:[])],criteria:['works'],requiredChecks:[descriptor],dependencies:id==='T2'?['T1']:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1}}}});
 for(const id of ['T1','T2']){
  await fs.writeFile(path.join(root,(shared?'shared':id)+'.mjs'),'export default '+JSON.stringify(id)+';\n');git('add',(shared?'shared':id)+'.mjs');if(shared&&id==='T1'){await fs.writeFile(path.join(root,'extra.mjs'),'original\n');git('add','extra.mjs');}if(tampered&&id==='T2')await fs.writeFile(path.join(root,'extra.mjs'),'unverified\n');const status=await runCooperativeCommand({...args,command:'status'}),changeFingerprint=status.changeFingerprints.tasks[id],tester={id:'tester:'+id,role:'tester'};
  const check=await invoke('prepare',{operation:'check',taskId:id,arguments:{scope:'task',actor:tester,descriptor,changeFingerprint}});await invoke('result',{intentId:check.requestId,result:{status:'succeeded',messageRef:'tester:'+id,data:{actor:tester,descriptor,scope:'task',taskId:id,changeFingerprint,verdict:'proven'}}});
  const accepted=await invoke('prepare',{operation:'accept',taskId:id,arguments:{messageRef:'accepted:'+id,criteria:['works'],checkIds:[check.requestId],findingIds:[],changeFingerprint}});const intent=await invoke('prepare',{operation:'commit',taskId:id,arguments:{acceptanceId:accepted.requestId}});git('commit','-qm',id);await invoke('reconcile',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'commit:'+id,data:{commit:git('rev-parse','HEAD')}}});assert.equal((await runCooperativeCommand({...args,command:'status'})).decision,tampered&&id==='T2'?'hold':'allow');
 }
 if(tampered)return;
 if(finalOperation){
  const status=()=>runCooperativeCommand({...args,command:'status'});
  const beforeFix=await status(),taskId='FU1',file='correction.mjs',fixPath=path.join(root,file);
  const isCheck=finalOperation==='check',role=isCheck?'tester':'reviewer';
  const verify=async(stage,verdict,findingIds)=>{
   const changeFingerprint=(await status()).changeFingerprints.final,actor={id:`final-${role}:${stage}`,role};
   const descriptor=isCheck?{kind:'final-test',finalScope:stage}:{kind:'source-review',paths:[root]};
   const data={scope:'final',actor,descriptor,changeFingerprint};
   const intent=await invoke('prepare',{operation:finalOperation,arguments:{...data,...(findingIds?{findingIds}:{})}});
   await invoke('result',{intentId:intent.requestId,result:{status:verdict==='proven'?'succeeded':'failed',messageRef:`final:${stage}`,data:{...data,verdict}}},verdict==='proven'?'allow':'hold');
   return intent.requestId;
  };
  const findingIds=[(await verify('initial','unmet'))+':failure'];
  const open=(await status()).state.findings.at(-1);
  assert.equal(open.origin,isCheck?'final-test':'final-review');
  assert.equal(open.status,'open');
  const task={id:taskId,paths:[fixPath,...documents.map(d=>d.path)],criteria:['corrected'],requiredChecks:[],dependencies:['T2'],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,followUp:{findingIds}};
  await invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:follow-up',data:{kind:'task',task}}});
  const correlation='assignment:follow-up',agentId='implementer:follow-up';
  const assignment=await invoke('prepare',{operation:'assign-agent',taskId,arguments:{role:'implementer',paths:[fixPath],operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation}});
  await invoke('result',{intentId:assignment.requestId,result:{status:'succeeded',messageRef:'assigned',data:{correlation,taskId,agentId}}});
  await fs.writeFile(fixPath,'export default true;\n');
  git('add',file);
  const staged=(await status()).changeFingerprints;
  await invoke('record',{evidence:{kind:'finding',messageRef:'fixed',data:{action:'resolve',id:findingIds[0],actor:{id:agentId,role:'implementer'},changeFingerprint:staged.final}}});
  await verify('recheck','proven',findingIds);
  const accepted=await invoke('prepare',{operation:'accept',taskId,arguments:{messageRef:'accepted:follow-up',criteria:task.criteria,checkIds:[],findingIds,changeFingerprint:staged.tasks[taskId]}});
  const intent=await invoke('prepare',{operation:'commit',taskId,arguments:{acceptanceId:accepted.requestId}});
  git('commit','-qm','follow-up');
  await invoke('reconcile',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'commit:follow-up',data:{commit:git('rev-parse','HEAD')}}});
  const afterFix=await status();
  assert.equal(afterFix.decision,'allow',afterFix.reason);
  assert.equal(afterFix.state.findings.at(-1).status,'closed');
  assert.equal(afterFix.state.commits.length,beforeFix.state.commits.length+1);
  assert.deepEqual(afterFix.state.checks.filter(c=>c.scope==='task'),beforeFix.state.checks.filter(c=>c.scope==='task'));
 }
 const before=await runCooperativeCommand({...args,command:'status'}),reviewer={id:'reviewer',role:'reviewer'},reviewDescriptor={kind:'source-review',paths:[root]},changeFingerprint=before.changeFingerprints.final;const review=await invoke('prepare',{operation:'review',arguments:{scope:'final',actor:reviewer,descriptor:reviewDescriptor,changeFingerprint}});await invoke('result',{intentId:review.requestId,result:{status:'succeeded',messageRef:'review:passed',data:{actor:reviewer,descriptor:reviewDescriptor,scope:'final',changeFingerprint,verdict:'proven'}}});assert.equal((await runCooperativeCommand({...args,command:'status'})).decision,'allow');
});

async function multiPlanRepo(t,{planningDepth='Architectural',initialScopeFiles=[]}={}){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-multi-plan-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const env={...Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_'))),GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'};
 const git=(...args)=>execFileSync('git',['-c','user.name=ARC Fixture','-c','user.email=fixture@example.invalid',...args],{cwd:root,encoding:'utf8',env}).trim();
 const write=(filename,bytes)=>fs.writeFile(path.join(root,filename),bytes);
 const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
 const basis=planningDepth==='Planned'?'design':'spec';
 const originals=[[basis,basis+'.md','approved\n'],['plan','plan-a.md','- [ ] alpha-T1\n'],['plan','plan-b.md','- [ ] beta-T1\n']];
 git('init','-q','-b','main');
 git('commit','--allow-empty','-qm','initial');
 for(const [,filename,bytes] of originals)await write(filename,bytes);
 git('add',...originals.map(([,filename])=>filename));
 git('commit','-qm','docs');
 const commit=git('rev-parse','HEAD');
 const documents=originals.map(([kind,gitPath,bytes])=>({kind,path:path.join(root,gitPath),gitPath,contentHash:digest(bytes),approvalRef:'approved',commit}));
 const args={cwd:root,workflowId:'multi-plan'},actor={id:'operator',role:'orchestrator'};
 const initialized=await initializeCooperativeWorkflow({...args,input:{mode:'plan',planningDepth,actor,selection:{messageRef:'selected',contentHash:hash}}});
 assert.equal(initialized.decision,'allow',initialized.reason);
 let revision=initialized.revision,nextRequest=1;
 const submit=async(command,input)=>{
  const out=await runCooperativeCommand({...args,command,input:{requestId:'r'+nextRequest++,expectedRevision:revision,actor,...input}});
  revision=out.revision;
  return out;
 };
 const invoke=async(command,input)=>{
  const out=await submit(command,input);
  if(out.decision!=='allow'){
   const {state}=await status();
   assert.fail(JSON.stringify({step:input.operation??input.evidence?.messageRef??`${command}:${input.intentId}`,
    ruleIds:out.ruleIds,reason:out.reason,revision:state.revision,scopeVersion:state.scopeVersion,
    tasks:state.tasks.map(({id,status})=>[id,status]),findings:state.findings.map(({id,status})=>[id,status]),
    checks:state.checks.map(({id,status,stale})=>[id,status,stale]),unresolved:state.unresolved}));
  }
  return out;
 };
 const status=()=>runCooperativeCommand({...args,command:'status'});
 const recordScope=(paths,messageRef,affectedTaskIds)=>invoke('record',{evidence:{kind:'scope',messageRef,
  data:{paths,...(affectedTaskIds?{affectedTaskIds}:{})}}});
 const initialScopePaths=initialScopeFiles.map(file=>path.join(root,file));
 if(initialScopePaths.length)await recordScope(initialScopePaths,'initial-scope');
 const scopeVersion=initialScopePaths.length?1:0;
 const initialApproval={approvalRef:'approved',approvalVersion:1,documentVersion:1};
 await invoke('record',{evidence:{kind:'approval',messageRef:initialApproval.approvalRef,data:{approvalVersion:1,documentVersion:1,documents}}});
 const descriptor={executable:process.execPath,args:['--version'],cwd:root,env:{},outputs:[]};
 const register=async(id,approval=initialApproval)=>{
  const code=path.join(root,id+'.mjs');
  const task={id,paths:[code,...documents.map(doc=>doc.path)],criteria:['works'],requiredChecks:[descriptor],dependencies:[],...approval,scopeVersion,targetVersion:1};
  await invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task}}});
  return task;
 };
 const assign=async(task,approvedDocuments=documents)=>{
  const taskId=task.id,correlation='assignment:'+taskId;
  const {approvalRef,approvalVersion,documentVersion}=task,agentId='implementer:'+taskId;
  const intent=await invoke('prepare',{operation:'assign-agent',taskId,arguments:{role:'implementer',paths:task.paths.slice(0,1),operations:['edit'],documents:approvedDocuments,approvalRef,approvalVersion,documentVersion,correlation}});
  await invoke('result',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'assigned:'+taskId,data:{correlation,taskId,agentId}}});
  return agentId;
 };
 const verify=async({taskId,findingIds,...data})=>{
  const task=taskId?{taskId}:{};
  const intent=await invoke('prepare',{operation:'check',...task,arguments:{...data,...(findingIds?{findingIds}:{})}});
  await invoke('result',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'checked:'+intent.requestId,data:{...data,...task,verdict:'proven'}}});
  return intent.requestId;
 };
 const checkAndAccept=async(task,staged=[])=>{
  const taskId=task.id,filename=taskId+'.mjs';
  await write(filename,`export default ${JSON.stringify(taskId)};\n`);
  git('add',filename,...staged);
  const changeFingerprint=(await status()).changeFingerprints.tasks[taskId];
  const checkId=await verify({scope:'task',taskId,actor:{id:'tester:'+taskId,role:'tester'},descriptor,changeFingerprint});
  const accepted=await invoke('prepare',{operation:'accept',taskId,arguments:{messageRef:'accepted:'+taskId,criteria:task.criteria,checkIds:[checkId],findingIds:[],changeFingerprint}});
  return accepted.requestId;
 };
 const commitTask=async(taskId,acceptanceId)=>{
  const intent=await invoke('prepare',{operation:'commit',taskId,arguments:{acceptanceId}});
  git('commit','-qm',taskId);
  return invoke('reconcile',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'commit:'+taskId,data:{commit:git('rev-parse','HEAD')}}});
 };
 const finalCheck=async()=>verify({scope:'final',actor:{id:'final-tester',role:'tester'},descriptor:{kind:'final-test',finalScope:'initial'},changeFingerprint:(await status()).changeFingerprints.final});
 const revise=async(changed,affectedTaskIds)=>{
  const revised=[];
  for(const [gitPath,bytes] of Object.entries(changed)){
   const {kind,path:sourcePath}=documents.find(doc=>doc.gitPath===gitPath),contentHash=digest(bytes);
   await write(gitPath,bytes);
   const copy=await saveRevisionCopy({cwd:root,slug:args.workflowId,sourcePath,contentHash,name:gitPath+'.v2.md'});
   assert.equal(copy.decision,'allow',copy.message);
   revised.push({kind,gitPath,contentHash,copyPath:copy.path});
  }
  return submit('record',{evidence:{kind:'approval',messageRef:'revised',data:{approvalVersion:2,documentVersion:2,documents:documents.map(doc=>({...doc,approvalRef:'revised'})),affectedTaskIds,documentRevision:{documents:revised}}}});
 };
 return {root,git,args,invoke,submit,status,documents,register,assign,checkAndAccept,commitTask,finalCheck,revise,write,recordScope,verify};
}

const multiPlanGit={skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'};
async function checkUnstaged(f,task){
 const taskId=task.id;
 await f.write(taskId+'.mjs',`export default ${JSON.stringify(taskId)};\n`);
 const changeFingerprint=(await f.status()).changeFingerprints.tasks[taskId];
 const checkId=await f.verify({scope:'task',taskId,actor:{id:'tester:'+taskId,role:'tester'},descriptor:task.requiredChecks[0],changeFingerprint});
 return {operation:'accept',taskId,arguments:{messageRef:'accepted:'+taskId,criteria:task.criteria,checkIds:[checkId],findingIds:[],changeFingerprint}};
}
test('W1: two unstaged tasks are checked first, then staged, accepted and committed in turn',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),tasks=[await f.register('alpha-T1'),await f.register('beta-T1')],requests=[];
 for(const task of tasks){
  await f.assign(task);
  requests.push(await checkUnstaged(f,task));
 }
 assert.equal(f.git('diff','--cached','--name-only'),'');
 for(const [index,task] of tasks.entries()){
  f.git('add',task.id+'.mjs');
  const accepted=await f.invoke('prepare',requests[index]);
  await f.commitTask(task.id,accepted.requestId);
 }
 const status=await f.status();
 assert.equal(status.decision,'allow',status.reason);
 assert.deepEqual(status.state.tasks.map(({status})=>status),['committed','committed']);
 assert.equal(status.state.checks.length,2);
});

test('a task fixed twice with two required checks is accepted, committed and reconciled',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),taskId='alpha-T1',filename=taskId+'.mjs',tester={id:'tester:'+taskId,role:'tester'};
 const [k1,k2]=['--version','--help'].map(arg=>({executable:process.execPath,args:[arg],cwd:f.root,env:{},outputs:[]}));
 const task={id:taskId,paths:[path.join(f.root,filename),...f.documents.map(doc=>doc.path)],criteria:['works'],requiredChecks:[k1,k2],dependencies:[],
  approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+taskId,data:{kind:'task',task}}});
 const agentId=await f.assign(task);
 let changeFingerprint;
 const edit=async version=>{
  await f.write(filename,`export default ${version};\n`);
  f.git('add',filename);
  changeFingerprint=(await f.status()).changeFingerprints.tasks[taskId];
 };
 const judge=async(verdicts,findingIds=[])=>{
  const runs=[];
  for(const [index,descriptor] of [k1,k2].entries()){
   const data={scope:'task',actor:tester,descriptor,changeFingerprint};
   const intent=await f.invoke('prepare',{operation:'check',taskId,arguments:{...data,findingIds}});
   runs.push([intent.requestId,{...data,taskId,verdict:verdicts[index]}]);
  }
  for(const [intentId,data] of runs){
   const passed=data.verdict==='proven';
   const out=await f.submit('result',{intentId,result:{status:passed?'succeeded':'failed',messageRef:'checked:'+intentId,data}});
   assert.equal(out.decision,passed?'allow':'hold',out.reason);
  }
  return runs.map(([id])=>id);
 };
 const resolve=id=>f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+id,data:{action:'resolve',id,actor:{id:agentId,role:'implementer'},changeFingerprint}}});
 await edit(1);
 const first=(await judge(['unmet','proven']))[0]+':failure';
 await edit(2);
 await resolve(first);
 const second=(await judge(['unmet','proven'],[first]))[0]+':failure';
 await edit(3);
 await resolve(second);
 const checkIds=await judge(['proven','proven'],[second]);
 const {state}=await f.status();
 assert.deepEqual(state.findings.map(item=>[item.id,item.status,item.changeFingerprint===changeFingerprint]),[[first,'closed',false],[second,'closed',true]]);
 const accepted=await f.invoke('prepare',{operation:'accept',taskId,arguments:{messageRef:'accepted:'+taskId,criteria:task.criteria,checkIds,findingIds:[first,second],changeFingerprint}});
 const reconciled=await f.commitTask(taskId,accepted.requestId);
 assert.equal(reconciled.decision,'allow',reconciled.reason);
 assert.equal((await f.status()).state.tasks[0].status,'committed');
});

async function registerWith(f,template,extra){
 const task={...template,id:'alpha-T1',paths:[path.join(f.root,'alpha-T1.mjs'),path.join(f.root,extra),...f.documents.map(doc=>doc.path)]};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:alpha-T1',data:{kind:'task',task}}});
 return task;
}
const remaining=/Unstaged or untracked task changes invalidate acceptance/;
const outdated=/current required Tester checks/;
async function stageExecutable(f){
 f.git('config','core.fileMode','false');
 await f.write('alpha-T1.mjs','export default "alpha-T1";\n');
 f.git('add','alpha-T1.mjs');
 f.git('update-index','--chmod=+x','alpha-T1.mjs');
}
const heldCases={
 'staged bytes differ from the checked file':{reason:remaining,
  prepare:async f=>{
   const task=await f.register('alpha-T1'),request=await checkUnstaged(f,task),checked=await fs.readFile(path.join(f.root,'alpha-T1.mjs'));
   await f.write('alpha-T1.mjs','stale\n');
   f.git('add','alpha-T1.mjs');
   await f.write('alpha-T1.mjs',checked);
   return request;
  },fix:f=>f.git('add','alpha-T1.mjs')},
 'unstaged file in scope':{reason:remaining,
  prepare:async f=>{
   const beta=await f.register('beta-T1');
   await f.assign(beta);
   await f.commitTask(beta.id,await f.checkAndAccept(beta));
   const task=await registerWith(f,beta,'beta-T1.mjs');
   await f.write('beta-T1.mjs','changed by alpha\n');
   const request=await checkUnstaged(f,task);
   f.git('add','alpha-T1.mjs');
   return request;
  },fix:f=>f.git('add','beta-T1.mjs')},
 'untracked file in scope':{reason:remaining,
  prepare:async f=>{
   const task=await registerWith(f,await f.register('beta-T1'),'extra.mjs');
   await f.write('extra.mjs','extra\n');
   const request=await checkUnstaged(f,task);
   f.git('add','alpha-T1.mjs');
   return request;
  },fix:f=>f.git('add','extra.mjs')},
 'staged file of another task':{reason:/another task/,
  prepare:async f=>{
   const task=await f.register('alpha-T1');
   await f.register('beta-T1');
   const request=await checkUnstaged(f,task);
   await f.write('beta-T1.mjs','beta\n');
   f.git('add','alpha-T1.mjs','beta-T1.mjs');
   return request;
  },fix:f=>f.git('rm','-q','--cached','beta-T1.mjs')},
 'executable mode added after the check with core.fileMode=false':{reason:outdated,
  prepare:async f=>{
   f.git('config','core.fileMode','false');
   const request=await checkUnstaged(f,await f.register('alpha-T1'));
   f.git('add','alpha-T1.mjs');
   f.git('update-index','--chmod=+x','alpha-T1.mjs');
   return request;
  },fix:f=>f.git('update-index','--chmod=-x','alpha-T1.mjs')},
 'executable mode removed after the check with core.fileMode=false':{reason:outdated,
  prepare:async f=>{
   const task=await f.register('alpha-T1');
   await stageExecutable(f);
   const request=await checkUnstaged(f,task);
   f.git('update-index','--chmod=-x','alpha-T1.mjs');
   return request;
  },fix:f=>f.git('update-index','--chmod=+x','alpha-T1.mjs')},
};
for(const [name,{prepare,reason,fix}] of Object.entries(heldCases))test(`W1: acceptance is held (${name})`,multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),request=await prepare(f);
 const held=await f.submit('prepare',request);
 assert.equal(held.decision,'hold');
 assert.deepEqual(held.ruleIds,['cooperative.acceptance']);
 assert.match(held.reason,reason);
 fix(f);
 await f.invoke('prepare',request);
});
test('W1: an executable mode staged before the check is accepted and committed with core.fileMode=false',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),task=await f.register('alpha-T1');
 await f.assign(task);
 await stageExecutable(f);
 const request=await checkUnstaged(f,task);
 const accepted=await f.invoke('prepare',request);
 await f.commitTask(task.id,accepted.requestId);
 const status=await f.status();
 assert.equal(status.decision,'allow',status.reason);
 assert.match(f.git('ls-tree','HEAD','alpha-T1.mjs'),/^100755 /);
 assert.equal(status.changeFingerprints.tasks[task.id],request.arguments.changeFingerprint);
 assert.equal(status.state.commits[0].postCommitFingerprint,request.arguments.changeFingerprint);
});
for(const planningDepth of ['Architectural','Planned'])test(`T-6: ${planningDepth} assigns and commits tasks from both plans`,multiPlanGit,async t=>{
 const f=await multiPlanRepo(t,{planningDepth});
 const tasks=[await f.register('alpha-T1'),await f.register('beta-T1')];
 for(const task of tasks){
  await f.assign(task);
  await f.commitTask(task.id,await f.checkAndAccept(task));
 }
 const {state}=await f.status();
 assert.deepEqual(state.tasks.map(({id,status})=>[id,status]),[['alpha-T1','committed'],['beta-T1','committed']]);
});

test('T-6: revising plan B preserves the committed plan A task and stales final evidence',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),alpha=await f.register('alpha-T1'),beta=await f.register('beta-T1');
 await f.assign(alpha);
 await f.write('plan-a.md','- [x] alpha-T1\n');
 await f.commitTask(alpha.id,await f.checkAndAccept(alpha,['plan-a.md']));
 assert.equal(f.git('show','HEAD:plan-a.md'),'- [x] alpha-T1');
 await f.assign(beta);
 await f.commitTask(beta.id,await f.checkAndAccept(beta));
 const checkId=await f.finalCheck(),before=(await f.status()).state;
 assert.equal(before.checks.find(check=>check.id===checkId).status,'passed');
 const revision=await f.revise({'plan-b.md':'- [ ] beta-T1\n- [ ] beta-T2\n'},['beta-T2']);
 assert.equal(revision.decision,'allow',revision.reason);
 const {state:after}=await f.status();
 assert.deepEqual(after.tasks.find(task=>task.id===alpha.id),before.tasks.find(task=>task.id===alpha.id));
 for(const key of ['acceptances','commits'])assert.deepEqual(after[key].filter(entry=>entry.taskId===alpha.id),before[key].filter(entry=>entry.taskId===alpha.id));
 assert.equal(after.checks.find(check=>check.id===checkId).stale,true);
});

test('T-6: revising plan B is held while its path belongs to an uncommitted accepted task',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),alpha=await f.register('alpha-T1'),beta=await f.register('beta-T1');
 await f.checkAndAccept(alpha);
 const revision=await f.revise({'plan-b.md':'- [ ] beta-T1\nNew work\n'},[beta.id]);
 assert.equal(revision.decision,'hold');
 assert.match(revision.reason,/Accepted tasks that own a revised document/);
});

test('T-6: one approval stores revisions to both plans',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),alpha=await f.register('alpha-T1'),beta=await f.register('beta-T1');
 const revision=await f.revise({'plan-a.md':'- [ ] alpha-T1\nNew A\n','plan-b.md':'- [ ] beta-T1\nNew B\n'},[alpha.id,beta.id]);
 assert.equal(revision.decision,'allow',revision.reason);
 const {state}=await f.status();
 assert.deepEqual(state.records.find(record=>record.messageRef==='revised').data.documentRevision.documents.map(doc=>doc.gitPath),['plan-a.md','plan-b.md']);
});

test('T-6: the first accepted task carries an approved revision to the other plan',multiPlanGit,async t=>{
 const f=await multiPlanRepo(t),alpha=await f.register('alpha-T1'),beta=await f.register('beta-T1');
 const revision=await f.revise({'plan-b.md':'- [ ] beta-T1\nNew work\n'},[beta.id]);
 assert.equal(revision.decision,'allow',revision.reason);
 await f.assign(alpha);
 await f.commitTask(alpha.id,await f.checkAndAccept(alpha,['plan-b.md']));
 assert.equal(f.git('show','HEAD:plan-b.md'),'- [ ] beta-T1\nNew work');
 const {state}=await f.status();
 assert.deepEqual(state.commits.find(commit=>commit.taskId===alpha.id).documents.map(doc=>doc.gitPath),['plan-b.md']);
});

const followUpId='follow-up-1';
const knownFindingIds=['known-1','known-2'];
const reviseForKnownFailures=f=>f.revise({'plan-a.md':'- [ ] alpha-T1\n- [ ] follow-up-1: correct known failures in correction.mjs\n'},[followUpId]);
const openKnownFailure=(checkId,id)=>({evidence:{kind:'finding',messageRef:'open:'+id,
 data:{action:'open',id,checkId,message:'Existing failure '+id}}});

async function committedMultiPlanRepo(t,scoped=false){
 const taskIds=['alpha-T1','beta-T1'];
 const f=await multiPlanRepo(t,{initialScopeFiles:scoped?taskIds.map(id=>id+'.mjs'):[]});
 for(const id of taskIds){
  const task=await f.register(id);
  assert.equal(task.scopeVersion,scoped?1:0);
  await f.assign(task);
  await f.commitTask(task.id,await f.checkAndAccept(task));
 }
 const checkId=await f.finalCheck();
 const {state}=await f.status();
 assert.deepEqual(state.tasks.map(({id,status})=>[id,status]),taskIds.map(id=>[id,'committed']));
 const check=state.checks.find(check=>check.id===checkId);
 assert.deepEqual(check.descriptor,{kind:'final-test',finalScope:'initial'});
 assert.equal(check.status,'passed');
 assert.equal(check.verdict,'proven');
 assert.equal(check.stale,false);
 return {f,checkId,state};
}

async function reviewFinal(f,stage,verdict,findingIds){
 const changeFingerprint=(await f.status()).changeFingerprints.final;
 const data={scope:'final',actor:{id:'final-reviewer:'+stage,role:'reviewer'},descriptor:{kind:'source-review',paths:[f.root]},changeFingerprint};
 const intent=await f.invoke('prepare',{operation:'review',arguments:{...data,...(findingIds?{findingIds}:{})}});
 const passed=verdict==='proven';
 const out=await f.submit('result',{intentId:intent.requestId,result:{status:passed?'succeeded':'failed',messageRef:'final-review:'+stage,data:{...data,verdict}}});
 assert.equal(out.decision,passed?'allow':'hold',out.reason);
 return intent.requestId;
}
async function commitReviewedCorrection(f,id,progress={}){
 const findingIds=[(await reviewFinal(f,id+':found','unmet'))+':failure'],filename=id+'.mjs';
 const {state}=await f.status();
 const task={id,paths:[path.join(f.root,filename),...f.documents.map(doc=>doc.path)],criteria:['corrected'],requiredChecks:[],dependencies:state.tasks.map(task=>task.id),
  approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,followUp:{findingIds}};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task}}});
 const agentId=await f.assign(task);
 await f.write(filename,'export default "corrected";\n');
 for(const [name,bytes] of Object.entries(progress))await f.write(name,bytes);
 f.git('add',filename,...Object.keys(progress));
 const {changeFingerprints}=await f.status();
 await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+id,data:{action:'resolve',id:findingIds[0],actor:{id:agentId,role:'implementer'},changeFingerprint:changeFingerprints.final}}});
 await reviewFinal(f,id+':recheck','proven',findingIds);
 const accepted=await f.invoke('prepare',{operation:'accept',taskId:id,arguments:{messageRef:'accepted:'+id,criteria:task.criteria,checkIds:[],findingIds,changeFingerprint:changeFingerprints.tasks[id]}});
 await f.commitTask(id,accepted.requestId);
 return changeFingerprints.final;
}
for(const count of [1,2])test(`W4: status allows ${count} reviewed correction commit(s)`,multiPlanGit,async t=>{
 const {f}=await committedMultiPlanRepo(t);
 for(let index=1;index<=count;index++){
  const reviewed=await commitReviewedCorrection(f,'FU'+index,index===1?{'plan-a.md':'- [x] alpha-T1\n'}:{});
  const status=await f.status();
  assert.notEqual(status.changeFingerprints.final,reviewed);
  assert.equal(status.decision,'allow',status.reason);
 }
});
test('W4: changes after the reviewed correction commit are held',multiPlanGit,async t=>{
 const {f}=await committedMultiPlanRepo(t);
 await commitReviewedCorrection(f,'FU1');
 const rules=async()=>{const {decision,ruleIds}=await f.status();return decision==='allow'?[]:ruleIds;};
 assert.deepEqual(await rules(),[]);
 await f.write('stray.mjs','stray\n');
 assert.deepEqual(await rules(),['cooperative.verification-stale']);
 await fs.rm(path.join(f.root,'stray.mjs'));
 assert.deepEqual(await rules(),[]);
 f.git('update-index','--chmod=+x','alpha-T1.mjs');
 assert.deepEqual(await rules(),['cooperative.verification-stale']);
 f.git('update-index','--chmod=-x','alpha-T1.mjs');
 assert.deepEqual(await rules(),[]);
 f.git('commit','--allow-empty','-qm','outside');
 assert.deepEqual(await rules(),['cooperative.target']);
});

async function openKnownFailures(f,checkId){
 for(const id of knownFindingIds)await f.invoke('record',openKnownFailure(checkId,id));
 const {state}=await f.status();
 assert.deepEqual(state.findings.map(({id,origin,status})=>[id,origin,status]),
  knownFindingIds.map(id=>[id,'final-test','open']));
}

async function stageKnownFailureCorrection(f,filename,stagedPlans=[]){
 const {state}=await f.status();
 const approval=state.records.findLast(record=>record.kind==='approval');
 const {approvalVersion,documentVersion,documents}=approval.data;
 const task={id:followUpId,paths:[path.join(f.root,filename),...documents.map(doc=>doc.path)],
  criteria:['Known failures corrected'],requiredChecks:[],dependencies:state.tasks.map(({id})=>id),
  approvalRef:approval.messageRef,approvalVersion,documentVersion,scopeVersion:state.scopeVersion,
  targetVersion:state.targetVersion,followUp:{findingIds:knownFindingIds}};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+task.id,data:{kind:'task',task}}});
 const agentId=await f.assign(task,documents);
 await f.write(filename,'export default "corrected";\n');
 f.git('add',filename,...stagedPlans);
 const {changeFingerprints}=await f.status();
 for(const id of knownFindingIds)await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+id,
  data:{action:'resolve',id,actor:{id:agentId,role:'implementer'},changeFingerprint:changeFingerprints.final}}});
 const accept={operation:'accept',taskId:task.id,arguments:{messageRef:'accepted:'+task.id,criteria:task.criteria,
  checkIds:[],findingIds:knownFindingIds,changeFingerprint:changeFingerprints.tasks[task.id]}};
 const recheck={scope:'final',actor:{id:'final-tester:recheck',role:'tester'},
  descriptor:{kind:'final-test',finalScope:'recheck'},changeFingerprint:changeFingerprints.final};
 return {accept,recheck};
}

async function findingStatuses(f){
 return (await f.status()).state.findings.map(({status})=>status);
}

for(const scenario of ['inside','outside','outside-scoped'])test(`T-8: existing failures are corrected before final review (${scenario})`,multiPlanGit,async t=>{
 const outside=scenario!=='inside',scoped=scenario==='outside-scoped';
 const {f,checkId,state:before}=await committedMultiPlanRepo(t,scoped);
 const filename=outside?'correction.mjs':'alpha-T1.mjs';
 await openKnownFailures(f,checkId);
 if(scoped){
  const paths=[...before.scopes[0].data.paths,path.join(f.root,filename)];
  await f.recordScope(paths,'expanded-scope',[followUpId]);
  const {state}=await f.status();
  assert.equal(state.scopeVersion,2);
  assert.deepEqual(state.scopes.at(-1).data,{paths,affectedTaskIds:[followUpId]});
 }else assert.equal(before.scopes.length,0);
 if(outside){
  const revision=await reviseForKnownFailures(f);
  const {state}=await f.status();
  assert.equal(revision.decision,'allow',JSON.stringify({step:'revise',ruleIds:revision.ruleIds,reason:revision.reason,
   revision:state.revision,scopeVersion:state.scopeVersion,tasks:state.tasks,findings:state.findings}));
  assert.deepEqual(state.tasks,before.tasks);
  assert.deepEqual(state.commits,before.commits);
  assert.equal(state.checks.find(check=>check.id===checkId).stale,true);
  assert.equal(state.scopes.length,scoped?2:0);
 }
 const {accept,recheck}=await stageKnownFailureCorrection(f,filename,outside?['plan-a.md']:[]);
 const resolved=await findingStatuses(f);
 assert.deepEqual(resolved,['resolved','resolved']);
 await f.verify({...recheck,findingIds:knownFindingIds});
 const closed=await findingStatuses(f);
 assert.deepEqual(closed,['closed','closed']);
 t.diagnostic(`Finding statuses at recheck: ${resolved.join(', ')} -> ${closed.join(', ')}`);
 const accepted=await f.invoke('prepare',accept);
 await f.commitTask(followUpId,accepted.requestId);
 const {state:committed,changeFingerprints}=await f.status();
 assert.equal(committed.tasks.find(task=>task.id===followUpId).status,'committed');
 assert.equal(committed.commits.length,before.commits.length+1);
 assert.deepEqual(committed.commits.at(-1).paths,(outside?[filename,'plan-a.md']:[filename]).sort());
 assert.deepEqual(committed.findings.map(({status})=>status),['closed','closed']);
 const review={scope:'final',actor:{id:'final-reviewer',role:'reviewer'},
  descriptor:{kind:'source-review',paths:[f.root]},changeFingerprint:changeFingerprints.final};
 const intent=await f.invoke('prepare',{operation:'review',arguments:review});
 await f.invoke('result',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'final-review:passed',data:{...review,verdict:'proven'}}});
 assert.equal((await f.status()).state.checks.find(check=>check.id===intent.requestId).status,'passed');
});

test('T-8: approving the revised plan before opening findings makes the initial check stale',multiPlanGit,async t=>{
 const {f,checkId}=await committedMultiPlanRepo(t);
 const revision=await reviseForKnownFailures(f);
 assert.equal(revision.decision,'allow',revision.reason);
 const {state}=await f.status();
 assert.equal(state.checks.find(check=>check.id===checkId).stale,true);
 const rejected=await f.submit('record',openKnownFailure(checkId,knownFindingIds[0]));
 assert.equal(rejected.decision,'hold',rejected.reason);
 assert.deepEqual(rejected.ruleIds,['cooperative.finding']);
 assert.deepEqual((await f.status()).state.findings,[]);
 t.diagnostic(`${rejected.ruleIds.join(', ')}: ${rejected.reason}`);
});

test('T-8: attempting to recheck only one of two known failures blocks acceptance',multiPlanGit,async t=>{
 const {f,checkId}=await committedMultiPlanRepo(t);
 await openKnownFailures(f,checkId);
 const {accept,recheck}=await stageKnownFailureCorrection(f,'alpha-T1.mjs');
 const partial=await f.submit('prepare',{operation:'check',arguments:{...recheck,findingIds:[knownFindingIds[0]]}});
 assert.equal(partial.decision,'hold',partial.reason);
 assert.deepEqual(partial.ruleIds,['cooperative.finding-recheck']);
 assert.deepEqual(await findingStatuses(f),['resolved','resolved']);
 const rejected=await f.submit('prepare',accept);
 assert.equal(rejected.decision,'hold',rejected.reason);
 assert.deepEqual(rejected.ruleIds,['cooperative.acceptance']);
 assert.match(rejected.reason,/closed findings required/);
 t.diagnostic(`${partial.ruleIds.join(', ')}: ${partial.reason}`);
 t.diagnostic(`${rejected.ruleIds.join(', ')}: ${rejected.reason}`);
});

for(const unrelated of [false,true])test(`confirmed failed external reconciliation resolves only the same stale result and consumes approval (${unrelated})`,async t=>{
 const f=await setup(t),scope=[f.args.cwd],descriptor=descriptors.push;await f.invoke('record',{evidence:{kind:'external-approval',messageRef:'approve',data:{operation:'push',scope,descriptor}}});const p=await f.invoke('prepare',{operation:'push',arguments:{approvalRef:'approve',scope,descriptor}}),data={operation:'push',scope,descriptor},failed={status:'failed',messageRef:'operator:confirmed-failure',data};
 assert.equal((await f.invoke('result',{expectedRevision:0,intentId:p.requestId,result:failed})).decision,'hold');
 for(const status of ['unknown','mismatch']){assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result:{...failed,status}})).decision,'hold');const state=JSON.parse(await fs.readFile(f.file));assert.ok(state.unresolved.some(u=>u.kind==='stale-result'&&!u.resolvedBy));}
 if(unrelated){
  const before=await fs.readFile(f.file);
  const wrong=await f.invoke('reconcile',{intentId:'wrong-intent',result:failed});
  assert.equal(wrong.decision,'hold');
  assert.deepEqual(wrong.ruleIds,['cooperative.result-intent']);
  assert.deepEqual(await fs.readFile(f.file),before);
  const stored=JSON.parse(before);
  stored.unresolved.push({kind:'unmatched-result',requestId:'wrong-intent',revision:stored.revision});
  await fs.writeFile(f.file,JSON.stringify(stored));
 }
 assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result:failed})).decision,'allow');const state=JSON.parse(await fs.readFile(f.file));assert.equal(state.intents[0].status,'failed');assert.equal(state.results.at(-1).status,'failed');assert.equal(state.results.at(-1).data.remoteVerified,false);const marker=state.unresolved.find(u=>u.kind==='stale-result');assert.ok(marker.resolvedBy);assert.equal(marker.resolutionEvidence.intentId,p.requestId);assert.equal(state.unresolved.some(u=>u.kind==='unmatched-result'&&!u.resolvedBy),unrelated);assert.equal(state.audit.at(-1).resolution,'failed');assert.equal((await runCooperativeCommand({...f.args,command:'status'})).decision,unrelated?'hold':'allow');
 assert.equal((await f.invoke('prepare',{operation:'push',arguments:{approvalRef:'approve',scope,descriptor}})).decision,'hold');assert.equal((await f.invoke('reconcile',{intentId:p.requestId,result:{...failed,status:'succeeded'}})).decision,'hold');assert.equal(JSON.parse(await fs.readFile(f.file)).intents[0].status,'failed');
});

test('canonical assignment preserves durable request approval hashes and replay boundaries',async t=>{
 const {fingerprintRequest}=await import('../../lib/runtime/store.mjs');
 const f=await setup(t),documents=['spec','plan'].map(kind=>({kind,path:path.join(f.args.cwd,kind+'.md'),gitPath:kind+'.md',contentHash:hash,approvalRef:'approved',commit:f.target.head}));
 f.args.readGit=async()=>({target:f.target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit:f.target.head,paths:documents.map(d=>d.gitPath),documents}});
 f.args.readChanges=async()=>({tasks:{T1:hash},final:hash});
 const approval={kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}};
 assert.equal((await f.invoke('record',{evidence:approval})).decision,'allow');
 const task={id:'T1',paths:[path.join(f.args.cwd,'code.mjs'),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[{executable:'/usr/bin/true',args:[],cwd:f.args.cwd,env:{},outputs:[]}],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1};
 assert.equal((await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'task',data:{kind:'task',task}}})).decision,'allow');
 const before=JSON.parse(await fs.readFile(f.file,'utf8'));
 const input={requestId:'canonical-assignment',expectedRevision:before.revision,actor:f.actor,operation:'assign-agent',taskId:'T1',arguments:{role:'implementer',paths:task.paths.slice(0,1),operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'canonical:assignment'}};
 const original=structuredClone({command:'prepare',input}),fingerprint=fingerprintRequest(original);
 const invoke=overrides=>runCooperativeCommand({...f.args,...structuredClone(original),...overrides});
 assert.equal((await invoke()).decision,'allow');
 const bytes=await fs.readFile(f.file,'utf8'),stored=JSON.parse(bytes),saved=stored.requests.find(r=>r.requestId===input.requestId),intent=stored.intents.find(i=>i.requestId===input.requestId);
 assert.deepEqual(saved.request,original);assert.equal(saved.requestFingerprint,fingerprint);assert.equal(intent.fingerprint,fingerprintRequest(original.input));assert.equal(intent.role,'implementer');
 assert.equal(intent.approvalRef,approval.messageRef);assert.equal(intent.approvalVersion,approval.data.approvalVersion);assert.equal(intent.documentVersion,approval.data.documentVersion);assert.deepEqual(intent.documents,documents);
 assert.deepEqual(stored.versions,before.versions);assert.deepEqual(stored.records,before.records);assert.deepEqual(stored.approvals,before.approvals);assert.deepEqual(stored.documents,before.documents);
 const replay=await invoke();assert.equal(replay.decision,'hold');assert.equal(replay.replayed,true);assert.deepEqual(replay.ruleIds,['cooperative.replay']);assert.equal(await fs.readFile(f.file,'utf8'),bytes);
 const renamed=structuredClone(input);renamed.arguments.role='unknown';assert.notEqual(fingerprintRequest({command:'prepare',input:renamed}),fingerprint);
 await assert.rejects(invoke({input:renamed}),/fingerprint conflict/i);assert.equal(await fs.readFile(f.file,'utf8'),bytes);
 for(const key of ['policyHash','runtimeHash']){
  const drift=structuredClone(stored);drift.versions[key]='sha256:'+'f'.repeat(64);const changed=JSON.stringify(drift);await fs.writeFile(f.file,changed);
  const status=await runCooperativeCommand({...f.args,command:'status'});assert.equal(status.decision,'hold');assert.deepEqual(status.ruleIds,['cooperative.versions']);assert.equal(await fs.readFile(f.file,'utf8'),changed);
  assert.deepEqual(status.state.requests.find(r=>r.requestId===input.requestId),saved);assert.deepEqual(status.state.records,before.records);
 }
 assert.deepEqual({command:'prepare',input},original);
});

for(const drift of ['runtime','policy'])test(`actual isolated ${drift} bytes hold the workflow without durable writes`,async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-real-drift-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 for(const name of ['lib/runtime','lib/policy'])await fs.cp(new URL('../../'+name,import.meta.url),path.join(root,name),{recursive:true});
 const {pathToFileURL}=await import('node:url');const bootstrap=await import(pathToFileURL(path.join(root,'lib/runtime/bootstrap.mjs')));const cooperative=await import(pathToFileURL(path.join(root,'lib/runtime/cooperative.mjs')));
 const cwd=path.join(root,'workspace'),common=path.join(root,'common');await fs.mkdir(cwd);await fs.mkdir(common);const target={realpath:cwd,gitCommonDir:common,gitDir:common,head:'a'.repeat(40),branch:'main'};const args={cwd,workflowId:'drift',observe:async()=>target};
 await bootstrap.initializeCooperativeWorkflow({...args,input:{mode:'plan',actor:{id:'operator',role:'orchestrator'},selection:{messageRef:'target',contentHash:hash}}});
 const file=await workflowStatePath(target,'drift'),before=await fs.readFile(file),versions=await bootstrap.cooperativeVersions();
 await fs.appendFile(path.join(root,drift==='runtime'?'lib/runtime/acceptance.mjs':'lib/policy/role-policy.json'),drift==='runtime'?'\n// real byte drift\n':'\n ');
 const afterVersions=await bootstrap.cooperativeVersions();assert.notEqual(afterVersions[drift==='runtime'?'runtimeHash':'policyHash'],versions[drift==='runtime'?'runtimeHash':'policyHash']);
 const out=await cooperative.runCooperativeCommand({...args,command:'status'});assert.equal(out.decision,'hold');assert.deepEqual(out.ruleIds,['cooperative.versions']);assert.deepEqual(await fs.readFile(file),before);
});

test('version transition keeps a committed task and renews an accepted task through final review',async t=>{
 const f=await setup(t),cwd=f.args.cwd;
 const documents=['spec','plan'].map(kind=>({kind,path:path.join(cwd,kind+'.md'),gitPath:kind+'.md',contentHash:hash,approvalRef:'approved',commit:f.target.head}));
 let target=f.target;
 f.args.observe=async()=>target;
 f.args.readGit=async()=>({target,documents:documents.map(d=>({...d,observedHash:hash,currentHash:hash})),docsCommit:{commit:f.target.head,paths:documents.map(d=>d.gitPath),documents}});
 f.args.readChanges=async()=>({tasks:{T1:hash,T2:hash},final:hash});
 let git={target,indexTree:'b'.repeat(40),stagedFingerprint:hash,stagedPaths:['code.mjs'],workingPaths:[],untrackedPaths:[]};
 f.args.readCommitGit=async()=>git;
 const allow=async(command,input)=>{
  const result=await f.invoke(command,input);
  assert.equal(result.decision,'allow',result.reason);
  return result;
 };
 const descriptor={executable:'/usr/bin/true',args:[],cwd,env:{},outputs:[]};
 const tasks=[['T1','code.mjs',[]],['T2','other.mjs',['T1']]].map(([id,file,dependencies])=>({
  id,paths:[path.join(cwd,file),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[descriptor],dependencies,
  approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,
 }));
 await allow('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}}});
 for(const task of tasks)await allow('record',{evidence:{kind:'acceptance-evidence',messageRef:'task:'+task.id,data:{kind:'task',task}}});
 const assign=async task=>{
  const taskId=task.id,correlation='synthetic:'+taskId;
  const assigned=await allow('prepare',{operation:'assign-agent',taskId,arguments:{
   role:'implementer',paths:task.paths.slice(0,1),operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation,
  }});
  await allow('reconcile',{intentId:assigned.requestId,result:{status:'succeeded',messageRef:'implementer:'+taskId,data:{correlation,taskId,agentId:'impl:'+taskId}}});
 };
 const checkAndAccept=async task=>{
  const taskId=task.id,actor={id:'tester:'+taskId,role:'tester'},scope='task',changeFingerprint=hash;
  const check=await allow('prepare',{operation:'check',taskId,arguments:{scope,actor,descriptor,changeFingerprint}});
  await allow('result',{intentId:check.requestId,result:{status:'succeeded',messageRef:'tester:'+taskId,data:{actor,scope,taskId,descriptor,changeFingerprint,verdict:'proven'}}});
  return (await allow('prepare',{operation:'accept',taskId,arguments:{messageRef:'accepted:'+taskId,criteria:task.criteria,checkIds:[check.requestId],findingIds:[],changeFingerprint}})).requestId;
 };
 const commit=async(taskId,acceptanceId,nextHead)=>{
  const intent=await allow('prepare',{operation:'commit',taskId,arguments:{acceptanceId}});
  const parent=target.head,paths=git.stagedPaths;
  target={...target,head:nextHead};
  git={...git,target,stagedPaths:[],commit:{commit:target.head,parent,tree:git.indexTree,paths,head:target.head}};
  await allow('reconcile',{intentId:intent.requestId,result:{status:'succeeded',messageRef:'commit:'+taskId,data:{commit:target.head}}});
 };
 await assign(tasks[0]);
 await commit('T1',await checkAndAccept(tasks[0]),'c'.repeat(40));
 git={...git,indexTree:'e'.repeat(40),stagedPaths:['other.mjs']};
 await assign(tasks[1]);
 const oldAcceptance=await checkAndAccept(tasks[1]);
 const before=JSON.parse(await fs.readFile(f.file));
 const {cooperativeVersions}=await import('../../lib/runtime/bootstrap.mjs');
 const to=await cooperativeVersions(),from={...to,runtimeHash:'sha256:'+'1'.repeat(64)};
 await fs.writeFile(f.file,JSON.stringify(before).replaceAll(to.runtimeHash,from.runtimeHash));
 const held=await runCooperativeCommand({...f.args,command:'status'});
 assert.deepEqual(held.ruleIds,['cooperative.versions']);
 assert.deepEqual(held.versionChange,{from,to,blockers:[]});
 assert.deepEqual(held.nextActions,['record-version-transition']);
 const drifted=held.state;
 const moved=await f.invoke('record',{evidence:{kind:'version-transition',messageRef:'operator:transition',data:{from,to,approvalRef:'user:versions'}}});
 assert.equal(moved.decision,'allow',moved.reason);
 const after=JSON.parse(await fs.readFile(f.file));
 assert.deepEqual(after.tasks.map(task=>task.status),['committed','pending']);
 assert.deepEqual(after.commits,drifted.commits);
 for(const key of ['checks','acceptances'])assert.deepEqual(after[key].filter(e=>e.taskId==='T1'),drifted[key].filter(e=>e.taskId==='T1'),key);
 assert.equal((await f.invoke('prepare',{operation:'commit',taskId:'T2',arguments:{acceptanceId:oldAcceptance}})).decision,'hold');
 await commit('T2',await checkAndAccept(tasks[1]),'d'.repeat(40));
 const currentT1='sha256:'+'2'.repeat(64);
 f.args.readChanges=async()=>({tasks:{T1:currentT1,T2:hash},final:hash});
 const statusWithoutRecheck=await runCooperativeCommand({...f.args,command:'status'});
 assert.equal(statusWithoutRecheck.decision,'hold');
 assert.deepEqual(statusWithoutRecheck.ruleIds,['cooperative.verification-stale']);
 const reviewer={id:'reviewer',role:'reviewer'},reviewDescriptor={kind:'source-review',paths:[cwd]},scope='final',changeFingerprint=hash;
 const reviewInput={operation:'review',arguments:{scope,actor:reviewer,descriptor:reviewDescriptor,changeFingerprint}};
 const staleReview=await f.invoke('prepare',reviewInput);
 assert.equal(staleReview.decision,'hold');
 assert.deepEqual(staleReview.ruleIds,['cooperative.verification-final-checks']);

 const taskId='T1',tester={id:'tester:T1:after-transition',role:'tester'};
 const checkData={scope:'task',taskId,actor:tester,descriptor,changeFingerprint:currentT1};
 const check=await allow('prepare',{operation:'check',taskId,arguments:{scope:'task',actor:tester,descriptor,changeFingerprint:currentT1}});
 await allow('result',{intentId:check.requestId,result:{status:'succeeded',messageRef:'tester:T1:renewed',data:{...checkData,verdict:'proven'}}});
 const review=await allow('prepare',reviewInput);
 await allow('result',{intentId:review.requestId,result:{status:'succeeded',messageRef:'review:passed',data:{actor:reviewer,descriptor:reviewDescriptor,scope,changeFingerprint,verdict:'proven'}}});
 const finalStatus=await runCooperativeCommand({...f.args,command:'status'});
 assert.equal(finalStatus.decision,'allow',finalStatus.reason);
});

const stagingCases={
 'same content':{paths:['beta-T1.mjs'],edit:f=>f.write('beta-T1.mjs','export default "fixed";\n'),changed:false},
 'added file':{paths:['added.mjs'],edit:f=>f.write('added.mjs','export default "added";\n'),changed:true},
 'deleted file':{paths:['beta-T1.mjs'],edit:f=>fs.rm(path.join(f.root,'beta-T1.mjs')),changed:true},
 'mode change':{paths:['beta-T1.mjs'],edit:f=>fs.chmod(path.join(f.root,'beta-T1.mjs'),0o755),changed:true},
 'case-only rename':{paths:['Beta-T1.mjs','beta-T1.mjs'],stage:['Beta-T1.mjs'],changed:true,edit:async f=>{
  f.git('mv','beta-T1.mjs','Beta-T1.mjs');
  await f.write('Beta-T1.mjs','export default "renamed";\n');
 }},
};
async function passThenStage(t,{paths,edit,stage=paths}){
 const {f}=await committedMultiPlanRepo(t),id='FU1';
 const findingIds=[(await reviewFinal(f,'found','unmet'))+':failure'],{state}=await f.status();
 const task={id,paths:[...paths.map(name=>path.join(f.root,name)),...f.documents.map(doc=>doc.path)],criteria:['corrected'],requiredChecks:[],dependencies:state.tasks.map(entry=>entry.id),
  approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,followUp:{findingIds}};
 await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task}}});
 const agentId=await f.assign(task);
 await edit(f);
 const passed=(await f.status()).changeFingerprints;
 await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve',data:{action:'resolve',id:findingIds[0],actor:{id:agentId,role:'implementer'},changeFingerprint:passed.final}}});
 await reviewFinal(f,'recheck','proven',findingIds);
 f.git('add','-A','--',...stage);
 const staged=(await f.status()).changeFingerprints;
 const accept=async()=>({operation:'accept',taskId:id,arguments:{messageRef:'accepted',criteria:task.criteria,checkIds:[],findingIds,changeFingerprint:(await f.status()).changeFingerprints.tasks[id]}});
 const confirm=()=>f.verify({scope:'final',actor:{id:'final-tester',role:'tester'},descriptor:{kind:'final-test',finalScope:'staged'},changeFingerprint:staged.final});
 return {f,id,passed,staged,accept,confirm};
}
for(const [name,options] of Object.entries(stagingCases))test(`staging once after the last pass reaches commit and status (${name})`,multiPlanGit,async t=>{
 const {f,id,passed,staged,accept,confirm}=await passThenStage(t,options);
 assert.notEqual(staged.final,passed.final);
 assert.equal(staged.content.final,passed.content.final);
 let confirmCheckId=null;
 if(options.changed){
  const held=await f.submit('prepare',await accept());
  assert.equal(held.decision,'hold');assert.match(held.reason,/needs a passing staged check/);
  confirmCheckId=await confirm();
 }
 const accepted=await f.invoke('prepare',await accept());
 const {state}=await f.status();
 assert.deepEqual(state.acceptances.at(-1).stagingConnection,{fromFingerprint:passed.final,toFingerprint:staged.final,contentFingerprint:passed.content.final,fileSetChanged:options.changed,confirmCheckId});
 await f.commitTask(id,accepted.requestId);
 if(name==='case-only rename')assert.deepEqual(f.git('ls-files','--','Beta-T1.mjs','beta-T1.mjs').split('\n'),['Beta-T1.mjs']);
 const after=await f.status();
 assert.equal(after.decision,'allow',after.reason);
 assert.equal(after.state.findings[0].changeFingerprint,passed.final);
 await f.write('alpha-T1.mjs','late\n');
 assert.deepEqual((await f.status()).ruleIds,['cooperative.verification-stale']);
});

test('content changed after the pass or left unstaged is not accepted',multiPlanGit,async t=>{
 const changed=await passThenStage(t,stagingCases['same content']);
 await changed.f.write('beta-T1.mjs','export default "other";\n');changed.f.git('add','beta-T1.mjs');
 const other=await changed.f.submit('prepare',await changed.accept());
 assert.equal(other.decision,'hold');assert.match(other.reason,/content differs from the last pass/);
 const partial=await passThenStage(t,{paths:['alpha-T1.mjs','beta-T1.mjs'],stage:['beta-T1.mjs'],edit:async f=>{for(const id of ['alpha-T1','beta-T1'])await f.write(id+'.mjs','export default "fixed";\n');}});
 const held=await partial.f.submit('prepare',await partial.accept());
 assert.equal(held.decision,'hold');assert.match(held.reason,remaining);
});

test('a failed staged check needs a new correction, pass and staged check before acceptance',multiPlanGit,async t=>{
 const {f,id,accept}=await passThenStage(t,stagingCases['added file']);
 const refused=async reason=>{
  const out=await f.submit('prepare',await accept());
  assert.equal(out.decision,'hold');assert.match(out.reason,reason);
 };
 const data={scope:'final',actor:{id:'final-tester',role:'tester'},descriptor:{kind:'final-test',finalScope:'staged'},changeFingerprint:(await f.status()).changeFingerprints.final};
 const intent=await f.invoke('prepare',{operation:'check',arguments:data});
 await refused(/unrecorded staged checks: r\d+$/);
 const record=status=>f.submit('result',{intentId:intent.requestId,result:{status,messageRef:'staged:'+status,data:{...data,verdict:'unmet'}}});
 await record('unknown');
 await refused(/unrecorded staged checks: r\d+$/);
 await record('failed');
 await refused(/closed findings required; latest staged check did not pass: r\d+$/);

 await f.write('added.mjs','export default "again";\n');
 const again=(await f.status()).changeFingerprints,{state}=await f.status();
 const findingIds=state.findings.map(finding=>finding.id);
 assert.deepEqual(state.findings.map(finding=>finding.status),['open','open']);
 for(const findingId of findingIds)await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+findingId,data:{action:'resolve',id:findingId,actor:{id:'implementer:'+id,role:'implementer'},changeFingerprint:again.final}}});
 await reviewFinal(f,'recheck','proven',findingIds);
 f.git('add','added.mjs');
 await refused(/needs a passing staged check$/);
 const confirmCheckId=await f.verify({...data,changeFingerprint:(await f.status()).changeFingerprints.final});
 const accepted=await f.invoke('prepare',await accept());
 const {stagingConnection}=(await f.status()).state.acceptances.at(-1);
 assert.equal(stagingConnection.fromFingerprint,again.final);
 assert.equal(stagingConnection.confirmCheckId,confirmCheckId);
 await f.commitTask(id,accepted.requestId);
 const after=await f.status();
 assert.equal(after.decision,'allow',after.reason);
});

test('a final Tester correction is staged with a progress record, before and after another follow-up',multiPlanGit,async t=>{
 const {f,checkId}=await committedMultiPlanRepo(t);
 const correct=async(id,findingIds,recheck,progress)=>{
  const {state}=await f.status();
  const task={id,paths:[path.join(f.root,'alpha-T1.mjs'),...f.documents.map(doc=>doc.path)],criteria:['corrected'],requiredChecks:[],dependencies:state.tasks.map(entry=>entry.id),
   approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,followUp:{findingIds}};
  await f.invoke('record',{evidence:{kind:'acceptance-evidence',messageRef:'contract:'+id,data:{kind:'task',task}}});
  const agentId=await f.assign(task);
  await f.write('alpha-T1.mjs',`export default ${JSON.stringify(id)};\n`);
  const {final}=(await f.status()).changeFingerprints;
  for(const findingId of findingIds)await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+findingId,data:{action:'resolve',id:findingId,actor:{id:agentId,role:'implementer'},changeFingerprint:final}}});
  await recheck(final);
  for(const [name,bytes] of Object.entries(progress))await f.write(name,bytes);
  f.git('add','alpha-T1.mjs',...Object.keys(progress));
  const accepted=await f.invoke('prepare',{operation:'accept',taskId:id,arguments:{messageRef:'accepted:'+id,criteria:task.criteria,checkIds:[],findingIds,changeFingerprint:(await f.status()).changeFingerprints.tasks[id]}});
  const {acceptances}=(await f.status()).state;
  assert.equal(acceptances.at(-1).stagingConnection.fromFingerprint,final);
  assert.equal(acceptances.at(-1).stagingConnection.fileSetChanged,false);
  await f.commitTask(id,accepted.requestId);
 };
 await openKnownFailures(f,checkId);
 await correct('FU1',knownFindingIds,final=>f.verify({scope:'final',actor:{id:'final-tester:recheck',role:'tester'},descriptor:{kind:'final-test',finalScope:'recheck'},changeFingerprint:final,findingIds:knownFindingIds}),
  {'plan-a.md':'- [x] alpha-T1\n'});
 assert.equal((await f.status()).decision,'allow');
 const found=[(await reviewFinal(f,'found','unmet'))+':failure'];
 await correct('FU2',found,()=>reviewFinal(f,'recheck','proven',found),{});
 const after=await f.status();
 assert.equal(after.decision,'allow',after.reason);
});

for(const late of [false,true])test(`a failed staged check is not cleared by another pass of the same content (${late?'recorded after the files moved':'recorded in time'})`,multiPlanGit,async t=>{
 const {f,id,staged,accept,confirm}=await passThenStage(t,stagingCases['added file']);
 const data={scope:'final',actor:{id:'final-tester',role:'tester'},descriptor:{kind:'final-test',finalScope:'staged'},changeFingerprint:staged.final};
 const intent=await f.invoke('prepare',{operation:'check',arguments:data});
 if(late)await f.write('added.mjs','export default "moved";\n');
 await f.submit('result',{intentId:intent.requestId,result:{status:'failed',messageRef:'staged:failed',data:{...data,verdict:'unmet'}}});
 if(late)await f.write('added.mjs','export default "added";\n');
 const {state,changeFingerprints}=await f.status(),findingIds=state.findings.map(finding=>finding.id);
 assert.equal(changeFingerprints.final,staged.final);
 assert.equal(state.checks.at(-1).stale,late);
 assert.deepEqual(state.findings.map(finding=>finding.status),['open','open']);
 for(const findingId of findingIds)await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+findingId,data:{action:'resolve',id:findingId,actor:{id:'implementer:'+id,role:'implementer'},changeFingerprint:staged.final}}});
 await reviewFinal(f,'recheck','proven',findingIds);
 const held=await f.submit('prepare',await accept());
 assert.equal(held.decision,'hold');
 assert.ok(held.reason.endsWith('; latest staged check did not pass: '+intent.requestId),held.reason);
 await confirm();
 const accepted=await f.invoke('prepare',await accept());
 assert.equal((await f.status()).state.acceptances.at(-1).stagingConnection,undefined);
 await f.commitTask(id,accepted.requestId);
 const after=await f.status();
 assert.equal(after.decision,'allow',after.reason);
});

/** FU1 passed at the staged fingerprint, then the prepared staged check became stale and holds the acceptance. */
async function staleStagedCheck(t,invalidate){
 const {edit,...added}=stagingCases['added file'];
 const flow=await passThenStage(t,{...added,edit:async f=>{await edit(f);f.git('add','added.mjs');}});
 const {f,passed,staged,accept}=flow;
 assert.equal(staged.final,passed.final);
 const data={scope:'final',actor:{id:'final-tester',role:'tester'},descriptor:{kind:'final-test',finalScope:'staged'},changeFingerprint:staged.final};
 const intent=await f.invoke('prepare',{operation:'check',arguments:data});
 const refused=async reason=>{
  const out=await f.submit('prepare',await accept());
  assert.equal(out.decision,'hold');assert.ok(out.reason.endsWith('closed findings required; '+reason+intent.requestId),out.reason);
 };
 await refused('unrecorded staged checks: ');
 await invalidate(f);
 const {state}=await f.status(),stored=state.intents.find(entry=>entry.requestId===intent.requestId);
 assert.deepEqual([stored.status,stored.stale],['prepared',true]);
 assert.equal(state.tasks.at(-1).status,'pending');
 await refused('unrecorded staged checks: ');
 const record=(status,verdict,extra={})=>f.submit('result',{intentId:intent.requestId,result:{status,messageRef:'staged:'+status,data:{...data,verdict},...extra}});
 return {...flow,refused,record};
}
const unaffectedScope=f=>f.recordScope([f.root],'scope:unaffected',[]);

test('a stale unrecorded staged check that fails is corrected before the follow-up is committed',multiPlanGit,async t=>{
 const {f,id,staged,accept,confirm,refused,record}=await staleStagedCheck(t,unaffectedScope);
 await record('failed','unmet');
 await refused('latest staged check did not pass: ');
 const {state}=await f.status(),findingIds=state.findings.map(finding=>finding.id);
 assert.deepEqual(state.findings.map(finding=>finding.status),['open','open']);
 for(const findingId of findingIds)await f.invoke('record',{evidence:{kind:'finding',messageRef:'resolve:'+findingId,data:{action:'resolve',id:findingId,actor:{id:'implementer:'+id,role:'implementer'},changeFingerprint:staged.final}}});
 await reviewFinal(f,'recheck','proven',findingIds);
 await refused('latest staged check did not pass: ');
 await confirm();
 const accepted=await f.invoke('prepare',await accept());
 await f.commitTask(id,accepted.requestId);
 assert.equal((await f.status()).state.tasks.at(-1).status,'committed');
});

const invalidations={
 'scope record':unaffectedScope,
 'document revision':async f=>{
  const revision=await f.revise({'plan-a.md':'- [x] alpha-T1\n- [ ] FU1\n'},[]);
  assert.equal(revision.decision,'allow',revision.reason);
  f.git('add','plan-a.md');
 },
 'version transition':async f=>{
  const {state}=await f.status(),file=await workflowStatePath(state.target,state.workflowId);
  const {policy,runtime,policyHash,runtimeHash}=state.versions,to={policy,runtime,policyHash,runtimeHash};
  const from={...to,runtimeHash:'sha256:'+'1'.repeat(64)};
  await fs.writeFile(file,(await fs.readFile(file,'utf8')).replaceAll(to.runtimeHash,from.runtimeHash));
  assert.deepEqual((await f.status()).versionChange.blockers,[]);
  await f.invoke('record',{evidence:{kind:'version-transition',messageRef:'operator:transition',data:{from,to,approvalRef:'user:versions'}}});
 },
};
for(const [name,invalidate] of Object.entries(invalidations))test(`a stale unrecorded staged check can be cancelled before the follow-up commit (${name})`,multiPlanGit,async t=>{
 const {f,id,accept,record}=await staleStagedCheck(t,invalidate);
 const cancelled=await record('cancelled','unverified',{notExecutedEvidence:{messageRef:'staged:not-run'}});
 assert.equal(cancelled.decision,'allow',cancelled.reason);
 const accepted=await f.invoke('prepare',await accept());
 await f.commitTask(id,accepted.requestId);
 assert.equal((await f.status()).state.tasks.at(-1).status,'committed');
});
