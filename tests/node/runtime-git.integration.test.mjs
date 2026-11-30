// Git mutations in this suite are executed ONLY by Orchestrator in an isolated
// temporary repository. Implementer authors this file but must not execute the suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const evidenceApi=await import('../../lib/runtime/git-evidence.mjs').catch(()=>({}));
const gateApi=await import('../../lib/runtime/gate.mjs').catch(()=>({}));
const hash=s=>'sha256:'+crypto.createHash('sha256').update(s).digest('hex');
test('actual isolated repository verifies docs/task SHA parent tree, holds invalid request before mutation',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const tempRoot=await fs.mkdtemp(path.join(os.tmpdir(),'arc-t3-git-'));t.after(()=>fs.rm(tempRoot,{recursive:true,force:true}));
 const root=await fs.realpath(tempRoot);
 // No caller-controlled Git variables, hooks, signing, global config or shell.
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'ARC fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'ARC fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'});
 const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 git('init','--initial-branch=fixture');git('config','core.hooksPath',path.join(root,'no-hooks'));git('config','commit.gpgsign','false');
 await fs.writeFile(path.join(root,'code.mjs'),'export const value=1;\n');git('add','--','code.mjs');git('commit','-m','base');
 const base=git('rev-parse','HEAD');
 assert.equal(typeof evidenceApi.readGitEvidence,'function','Git object evidence reader must exist');
 assert.equal(typeof gateApi.runGate,'function','commit gate must exist');
 const target={realpath:root,gitCommonDir:git('rev-parse','--path-format=absolute','--git-common-dir'),head:base,branch:'fixture'};
 const documents=['spec','plan'].map(kind=>({kind,path:path.join(root,kind+'.md'),gitPath:kind+'.md',contentHash:hash(kind),approvalRef:kind}));
 for(const d of documents)await fs.writeFile(d.path,d.kind);
 git('add','--','spec.md','plan.md');
 const gitRunner=async({args,cwd})=>{assert.equal(cwd,root);return spawnSync('git',args,{cwd,env,encoding:'utf8'});};
 let observed=await evidenceApi.readGitEvidence({target,documents,gitRunner});
 const state={workflowId:'workflow',revision:0,target,mode:'plan',documents,
  identities:[{actorRef:'root',role:'orchestrator',taskId:'T1'}],leases:[{actorRef:'root',taskId:'T1',status:'active'}],
  tasks:[{id:'T1',status:'pending',paths:[path.join(root,'code.mjs')],criteria:['criterion'],requiredChecks:['tester']}],
  approvals:documents.map(d=>({id:d.approvalRef,source:'user-message',messageRef:d.kind,contentHash:d.contentHash})),acceptances:[],commits:[],audit:[]};
 const request={requestId:'docs',actorRef:'root',taskId:'T1',operation:'commit',cwd:root,paths:documents.map(d=>d.path),descriptor:{kind:'documents',parent:base,indexTree:observed.indexTree,fingerprint:observed.stagedFingerprint,paths:documents.map(d=>d.gitPath)}};
 let allowed=await gateApi.runGate({phase:'preflight',state,request,gitEvidence:observed});assert.equal(allowed.decision,'allow');
 // Mixing a product path into the index must be rejected without touching HEAD.
 await fs.writeFile(path.join(root,'code.mjs'),'export const value=2;\n');git('add','--','code.mjs');
 const mixed=await evidenceApi.readGitEvidence({target,documents,gitRunner});
 const rejected=await gateApi.runGate({phase:'preflight',state,request,gitEvidence:mixed});assert.notEqual(rejected.decision,'allow');assert.equal(git('rev-parse','HEAD'),base);
 // Remove only this fixture's staged product change; this reset is Orchestrator
 // fixture preparation, never recovery against the user's working tree.
 git('restore','--staged','--','code.mjs');
 await fs.writeFile(path.join(root,'code.mjs'),'export const value=1;\n');
 observed=await evidenceApi.readGitEvidence({target,documents,gitRunner});
 allowed=await gateApi.runGate({phase:'preflight',state,request,gitEvidence:observed});assert.equal(allowed.decision,'allow');
 git('commit','-m','approved documents');const docsSha=git('rev-parse','HEAD');
 const docsResult={commit:docsSha,parent:git('rev-parse','HEAD^'),tree:git('rev-parse','HEAD^{tree}'),head:docsSha,paths:git('diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n'),target:{...target,head:docsSha},remainingPaths:[]};
 assert.equal(docsResult.tree,observed.indexTree);assert.equal(docsResult.parent,base);
 const confirmed=await gateApi.runGate({phase:'reconcile',state,request,expectedCommit:allowed.expectedCommit,result:docsResult});assert.equal(confirmed.decision,'allow');
 state.target.head=docsSha;for(const d of documents)d.commit=docsSha;
 const defaultObserved=await evidenceApi.readGitEvidence({target:state.target,documents});assert.equal(defaultObserved.docsCommit.commit,docsSha);
 const committedDocs=await evidenceApi.readGitEvidence({target:state.target,documents,gitRunner});assert.equal(committedDocs.docsCommit.commit,docsSha);assert.equal(committedDocs.docsCommit.tree,docsResult.tree);
 await fs.writeFile(path.join(root,'code.mjs'),'export const value=2;\n');
 git('add','--','code.mjs');observed=await evidenceApi.readGitEvidence({target:state.target,documents,gitRunner});
 state.tasks[0].status='accepted';state.acceptances=[{taskId:'T1',actorRef:'root',fingerprint:observed.stagedFingerprint,criteria:['criterion'],checkIds:['tester'],findingIds:[]}];
 const taskRequest={...request,requestId:'task',paths:[path.join(root,'code.mjs')],descriptor:{kind:'task',parent:docsSha,indexTree:observed.indexTree,fingerprint:observed.stagedFingerprint,paths:['code.mjs']}};
 const preflight=await gateApi.runGate({phase:'preflight',state,request:taskRequest,gitEvidence:observed});assert.equal(preflight.decision,'allow');
 git('commit','-m','T1');const taskSha=git('rev-parse','HEAD');
 const result={commit:taskSha,parent:git('rev-parse','HEAD^'),tree:git('rev-parse','HEAD^{tree}'),head:taskSha,paths:git('diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n'),target:{...state.target,head:taskSha},remainingPaths:[]};
 assert.equal(result.parent,docsSha);assert.equal(result.tree,observed.indexTree);
 const completed=await gateApi.runGate({phase:'reconcile',state,request:taskRequest,expectedCommit:preflight.expectedCommit,result});assert.equal(completed.decision,'allow');assert.equal(completed.proposedTransition.tasks[0].status,'committed');assert.equal(completed.proposedTransition.commits.at(-1).commit,taskSha);
 const held=await gateApi.runGate({phase:'reconcile',state,request:taskRequest,expectedCommit:preflight.expectedCommit,result:undefined});assert.equal(held.decision,'hold');assert.equal(git('rev-parse','HEAD'),taskSha);
 t.diagnostic(JSON.stringify({executor:'orchestrator',base,docsSha,docsParent:docsResult.parent,docsTree:docsResult.tree,taskSha,taskParent:result.parent,taskTree:result.tree}));
});

test('canonical document object evidence ignores repository-local replace refs',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const tempRoot=await fs.mkdtemp(path.join(os.tmpdir(),'arc-t3-replace-'));t.after(()=>fs.rm(tempRoot,{recursive:true,force:true}));
 const root=await fs.realpath(tempRoot);
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'ARC fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'ARC fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'});
 const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 git('init','--initial-branch=fixture');git('config','core.hooksPath',path.join(root,'no-hooks'));git('config','commit.gpgsign','false');
 await fs.writeFile(path.join(root,'code.mjs'),'base');git('add','--','code.mjs');git('commit','-m','base');
 const base=git('rev-parse','HEAD');const baseTree=git('rev-parse','HEAD^{tree}');
 const documents=['spec','plan'].map(kind=>({kind,path:path.join(root,kind+'.md'),gitPath:kind+'.md',contentHash:hash(kind),approvalRef:kind}));
 for(const d of documents)await fs.writeFile(d.path,d.kind);
 git('add','--','spec.md','plan.md');git('commit','-m','original approved documents');
 const original=git('rev-parse','HEAD');const originalTree=git('rev-parse','HEAD^{tree}');for(const d of documents)d.commit=original;
 // All object/ref mutations stay inside this Orchestrator-owned fixture.
 await fs.writeFile(path.join(root,'spec.md'),'forged spec');await fs.writeFile(path.join(root,'code.mjs'),'forged code');git('add','--','spec.md','code.mjs');
 const alternateTree=git('write-tree');const alternateParent=git('commit-tree',baseTree,'-m','alternate root');
 const alternate=git('commit-tree',alternateTree,'-p',alternateParent,'-m','replacement');
 await fs.writeFile(path.join(root,'spec.md'),'spec');await fs.writeFile(path.join(root,'code.mjs'),'base');git('add','--','spec.md','code.mjs');
 git('replace',original,alternate);
 assert.equal(git('show','--no-patch','--format=%P%n%T',original),alternateParent+'\n'+alternateTree,'fixture must actually redirect ordinary Git reads');
 assert.equal(git('show',original+':spec.md'),'forged spec');
 const target={realpath:root,gitCommonDir:git('rev-parse','--path-format=absolute','--git-common-dir'),head:original,branch:'fixture'};
 const observed=await evidenceApi.readGitEvidence({target,documents});
 assert.equal(observed.docsCommit.commit,original);assert.equal(observed.docsCommit.parent,base);assert.equal(observed.docsCommit.tree,originalTree);
 assert.deepEqual([...observed.docsCommit.paths].sort(),['plan.md','spec.md']);
 assert.deepEqual(observed.docsCommit.documents,documents);assert.equal(observed.documents.find(d=>d.kind==='spec').observedHash,hash('spec'));
 assert.equal(observed.indexTree,originalTree);assert.deepEqual(observed.stagedPaths,[]);assert.equal(git('rev-parse','HEAD'),original);
 t.diagnostic(JSON.stringify({executor:'orchestrator',original,originalParent:base,originalTree,alternate,alternateParent,alternateTree,replaceRef:'refs/replace/'+original}));
});

test('cooperative CLI verifies exact approved document commit before durable assignment intent',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const {runWorkflowCommand:runCli}=await import('../../lib/runtime/command.mjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-cooperative-docs-')));
 const keepFixture=process.env.ARC_KEEP_GIT_INTEGRATION_FIXTURE==='1';
 t.after(async()=>{
  if(keepFixture)t.diagnostic(JSON.stringify({retained:true,root,gitDir:path.join(root,'.git'),workflowId:'valid',workflowStatePath:path.join(root,'.git','arc','workflows','valid','state.json')}));
  else await fs.rm(root,{recursive:true,force:true});
 });
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'ARC fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'ARC fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'});
 const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const cli=async(workflow,command,input)=>{let output='';const code=await runCli([command,'--cwd',root,'--workflow',workflow,...(input===undefined?[]:['--input','-'])],{input:JSON.stringify(input),output:{write:s=>output+=s}});return {code,...JSON.parse(output)};};
 const actor={id:'operator',role:'orchestrator'},init={mode:'plan',actor,selection:{messageRef:'user:target',contentHash:hash('target')}};
 git('init','--initial-branch=fixture');git('config','core.hooksPath',path.join(root,'no-hooks'));git('config','commit.gpgsign','false');
 await fs.writeFile(path.join(root,'code.mjs'),'base');git('add','--','code.mjs');git('commit','-m','base');const base=git('rev-parse','HEAD');
 let documents=['spec','plan'].map(kind=>({kind,path:path.join(root,kind+'.md'),gitPath:kind+'.md',contentHash:hash(kind),approvalRef:'approved'}));
 for(const d of documents)await fs.writeFile(d.path,d.kind);
 const assignment=(requestId,revision,docs=documents)=>({requestId,expectedRevision:revision,actor,operation:'assign-agent',taskId:'T1',arguments:{role:'implementer',paths:[path.join(root,'code.mjs')],operations:['edit'],documents:docs,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'native:fixture'}});
 const approval=docs=>({requestId:'approval',expectedRevision:0,actor,evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents:docs}}});
 const taskContract=revision=>({requestId:'task:T1',expectedRevision:revision,actor,evidence:{kind:'acceptance-evidence',messageRef:'task:T1',data:{kind:'task',task:{id:'T1',paths:[path.join(root,'code.mjs')],criteria:['works'],requiredChecks:[{executable:process.execPath,args:['--version'],cwd:root,env:{},outputs:[]}],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1}}}});
 await cli('early','init',init);await cli('early','record',approval(documents));
 assert.equal((await cli('early','prepare',assignment('before-docs',1))).decision,'hold');assert.equal(git('rev-parse','HEAD'),base);
 git('add','--','spec.md','plan.md');git('commit','-m','approved spec and plan');const docsCommit=git('rev-parse','HEAD');documents=documents.map(d=>({...d,commit:docsCommit}));
 const late=await cli('early','prepare',assignment('late-docs',2));assert.equal(late.decision,'hold');assert.ok(late.ruleIds.includes('cooperative.target'));
 await cli('valid','init',init);await cli('valid','record',approval(documents));await cli('valid','record',taskContract(1));
 const prepared=await cli('valid','prepare',assignment('first-intent',2));assert.equal(prepared.code,0,JSON.stringify(prepared));assert.equal(prepared.persisted,true);assert.deepEqual(prepared.ruleIds,['cooperative.assignment-prepared']);
 let status=await cli('valid','status');const intent=status.state.intents[0];assert.equal(intent.docsCommit,docsCommit);assert.deepEqual(intent.documents,documents);assert.equal(intent.revision,3);assert.deepEqual(status.state.assignments,[]);
 const result=await cli('valid','result',{requestId:'native-result',expectedRevision:3,actor,intentId:'first-intent',result:{status:'unknown',messageRef:'native:timeout',data:{taskId:'T1',correlation:'native:fixture'}}});assert.equal(result.decision,'hold');
 assert.equal((await cli('valid','prepare',assignment('duplicate',4))).decision,'hold');
 status=await cli('valid','status');assert.equal(status.state.intents.length,1);assert.equal(status.state.intents[0].status,'unknown');assert.equal(status.state.results[0].source,'operator-attested');
 await fs.writeFile(documents[0].path,'changed current spec');await cli('tampered','init',init);await cli('tampered','record',approval(documents));await cli('tampered','record',taskContract(1));
 const changed=await cli('tampered','prepare',assignment('changed-file',2));assert.equal(changed.decision,'hold');assert.ok(changed.ruleIds.includes('cooperative.documents'));assert.equal(changed.reason,'Uncommitted approved document changes require a task commit or a plan revision');
 await fs.writeFile(documents[0].path,'spec');
 const fabricated=assignment('fake-git',3);fabricated.arguments.gitEvidence={docsCommit:{commit:docsCommit}};
 const rejected=await cli('tampered','prepare',fabricated);assert.equal(rejected.decision,'hold');assert.ok(rejected.ruleIds.includes('cooperative.assignment'),JSON.stringify(rejected));
 // A real commit that changes the document set plus product code is not docs-only.
 await fs.writeFile(documents[0].path,'spec v2');await fs.writeFile(documents[1].path,'plan v2');await fs.writeFile(path.join(root,'code.mjs'),'mixed');git('add','--','spec.md','plan.md','code.mjs');git('commit','-m','mixed document and code');
 const mixed=git('rev-parse','HEAD'),mixedDocuments=documents.map(d=>({...d,commit:mixed,contentHash:hash(d.kind+' v2')}));
 await cli('mixed','init',init);await cli('mixed','record',approval(mixedDocuments));await cli('mixed','record',taskContract(1));
 const mixedResult=await cli('mixed','prepare',assignment('mixed-intent',2,mixedDocuments));assert.equal(mixedResult.decision,'hold');assert.ok(mixedResult.ruleIds.includes('cooperative.documents'));
 t.diagnostic(JSON.stringify({executor:'orchestrator',root,base,docsCommit,documents,intentRequestId:intent.requestId,intentRevision:intent.revision,mixedCommit:mixed,head:git('rev-parse','HEAD')}));
});

test('cooperative acceptance reconciles actual focused Git commit and preserves mismatched history for independent inspection',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const {runWorkflowCommand:runCli}=await import('../../lib/runtime/command.mjs');
 const retainedRoot=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-cooperative-acceptance-'))),retained=[];
 t.after(async()=>{if(process.env.ARC_KEEP_GIT_INTEGRATION_FIXTURE==='1')t.diagnostic(JSON.stringify({retained:true,root:retainedRoot,fixtures:retained}));else await fs.rm(retainedRoot,{recursive:true,force:true});});
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'ARC fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'ARC fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'});
 for(const scenario of ['valid','mismatch']){
  const root=path.join(retainedRoot,scenario);await fs.mkdir(root);
  const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  const workflow='T4',actor={id:'operator',role:'orchestrator'};let revision=0;
  const cli=async(command,input,want=0)=>{let output='';const code=await runCli([command,'--cwd',root,'--workflow',workflow,...(input===undefined?[]:['--input','-'])],{input:JSON.stringify(input),output:{write:s=>output+=s}});assert.equal(code,want,output);return JSON.parse(output);};
  const mutate=async(command,input,want=0)=>{const out=await cli(command,{requestId:'r'+revision,expectedRevision:revision,actor,...input},want);revision=out.revision;return out;};
  git('init','--initial-branch=fixture');git('config','core.hooksPath',path.join(root,'no-hooks'));git('config','commit.gpgsign','false');
  await fs.writeFile(path.join(root,'code.mjs'),'one');await fs.writeFile(path.join(root,'other.mjs'),'other base');git('add','--','code.mjs','other.mjs');git('commit','-m','base');
  const parent=git('rev-parse','HEAD'),gitDir=git('rev-parse','--absolute-git-dir'),statePath=path.join(gitDir,'arc','workflows',workflow,'state.json');
  const diagnostic={scenario,root,gitDir,workflowStatePath:statePath,parent};retained.push(diagnostic);
  await cli('init',{mode:'plan',actor,selection:{messageRef:'target:explicit',contentHash:hash('target')}});
  await mutate('record',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1}}});
  const descriptor={executable:process.execPath,args:['--version'],cwd:root,env:{},outputs:[]};
  for(const [id,file] of [['T1','code.mjs'],['T2','other.mjs']])await mutate('record',{evidence:{kind:'acceptance-evidence',messageRef:'task:'+id,data:{kind:'task',task:{id,paths:[path.join(root,file)],criteria:['works'],requiredChecks:[descriptor],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1}}}});
  await fs.writeFile(path.join(root,'code.mjs'),'two');git('add','--','code.mjs');
  const changes=(await cli('status')).changeFingerprints,changeFingerprint=changes.tasks.T1;
  const tester={id:'fresh-tester',role:'tester'},checkId='r'+revision;
  await mutate('prepare',{operation:'check',taskId:'T1',arguments:{scope:'task',actor:tester,descriptor,changeFingerprint}});
  const check=spawnSync(process.execPath,['--version'],{cwd:root,env:descriptor.env,encoding:'utf8'});assert.equal(check.status,0,check.stderr);
  await mutate('result',{intentId:checkId,result:{status:'succeeded',messageRef:'tester:actual-node-version',data:{actor:tester,descriptor,scope:'task',taskId:'T1',changeFingerprint,verdict:'proven'}}});
  const args={messageRef:'operator:criterion-evidence',criteria:['works'],checkIds:[checkId],findingIds:[],changeFingerprint};
  // Unstaged task bytes and another task's staged change both hold before mutation.
  await fs.writeFile(path.join(root,'code.mjs'),'unstaged');await mutate('prepare',{operation:'accept',taskId:'T1',arguments:args},3);await fs.writeFile(path.join(root,'code.mjs'),'two');
  await fs.writeFile(path.join(root,'other.mjs'),'other task change');git('add','--','other.mjs');await mutate('prepare',{operation:'accept',taskId:'T1',arguments:args},3);
  git('restore','--staged','--','other.mjs'); // Isolated Orchestrator fixture preparation only.
  const acceptanceId='r'+revision;const acceptance=await mutate('prepare',{operation:'accept',taskId:'T1',arguments:args});assert.match(acceptance.semanticLimit,/same file/i);
  let stored=JSON.parse(await fs.readFile(statePath));assert.equal(stored.tasks[0].status,'accepted');assert.equal(stored.commits.length,0);
  await fs.writeFile(path.join(root,'code.mjs'),'different index');git('add','--','code.mjs');await mutate('prepare',{operation:'commit',taskId:'T1',arguments:{acceptanceId}},3);
  await fs.writeFile(path.join(root,'code.mjs'),'two');git('add','--','code.mjs');
  const intentId='r'+revision;const prepared=await mutate('prepare',{operation:'commit',taskId:'T1',arguments:{acceptanceId}}),expected=prepared.proposedTransition.intent.expected;
  Object.assign(diagnostic,{intentId,acceptanceId,expected});assert.deepEqual(expected.paths,['code.mjs']);assert.deepEqual(expected.remainingPaths,['other.mjs']);assert.equal(git('rev-parse','HEAD'),parent);
  if(scenario==='mismatch')git('add','--','other.mjs');
  git('commit','-m',scenario==='valid'?'focused T1':'unexpected mixed T1');
  const commit=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}'),actualParent=git('rev-parse','HEAD^'),paths=git('diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n');
  Object.assign(diagnostic,{commit,tree,actualParent,paths});assert.equal(actualParent,parent);
  const result={status:'succeeded',messageRef:'operator:actual-commit',data:{commit}};
  if(scenario==='mismatch'){
   await mutate('reconcile',{intentId,result},3);stored=JSON.parse(await fs.readFile(statePath));
   assert.equal(stored.target.head,parent);assert.equal(stored.tasks[0].status,'accepted');assert.equal(stored.commits.length,0);assert.equal(stored.results.at(-1).status,'mismatch');
   assert.equal(stored.commitObservations.at(-1).observation.commit.commit,commit);assert.equal(stored.commitObservations.at(-1).observation.commit.tree,tree);assert.notEqual(tree,expected.tree);assert.deepEqual(paths,['code.mjs','other.mjs']);
  }else{
   assert.equal(tree,expected.tree);assert.deepEqual(paths,['code.mjs']);
   await mutate('reconcile',{intentId,result:{...result,status:'unknown'}},3);assert.equal(JSON.parse(await fs.readFile(statePath)).target.head,parent);
   const requestId='r'+revision;await mutate('reconcile',{intentId,result});stored=JSON.parse(await fs.readFile(statePath));
   assert.equal(stored.target.head,commit);assert.equal(stored.tasks[0].status,'committed');assert.equal(stored.commits.length,1);assert.equal(stored.commits[0].commit,commit);assert.equal(stored.checks[0].changeFingerprint,changeFingerprint);
   assert.equal((await cli('status')).state.tasks[0].status,'committed');
   await cli('reconcile',{requestId,expectedRevision:revision-1,actor,intentId,result},3);await mutate('reconcile',{intentId,result},3);
   assert.equal(JSON.parse(await fs.readFile(statePath)).commits.length,1);
  }
  assert.equal(git('rev-parse','HEAD'),commit);assert.equal(git('diff','--cached','--name-only'),'');
  diagnostic.remainingPaths=git('diff','--name-only').split('\n').filter(Boolean);assert.deepEqual(diagnostic.remainingPaths,scenario==='valid'?['other.mjs']:[]);
  t.diagnostic(JSON.stringify({executor:'orchestrator',...diagnostic}));
 }
});

const approvedPlan='# plan\n- [ ] T1\n- [ ] T2\n\n## 진행 기록\n\n| Task | 상태 |\n|---|---|\n';
const checkedPlan=approvedPlan.replace('- [ ] T1','- [x] T1');
const progressPlan=checkedPlan+'| T1 | 수용 |\n';

async function laterAssignmentFixtures(t){
 const retainedRoot=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-cooperative-later-assignment-')));
 const {runWorkflowCommand:runCli}=await import('../../lib/runtime/command.mjs');
 t.after(async()=>{
  if(process.env.ARC_KEEP_GIT_INTEGRATION_FIXTURE==='1')t.diagnostic(JSON.stringify({retained:true,root:retainedRoot}));
  else await fs.rm(retainedRoot,{recursive:true,force:true});
 });
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'ARC fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'ARC fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'});
 return async function createFixture(name){
  const root=path.join(retainedRoot,name);
  await fs.mkdir(root);
  const git=(...args)=>{const r=spawnSync('git',args,{cwd:root,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  const codePath=path.join(root,'code.mjs'),otherPath=path.join(root,'other.mjs'),planPath=path.join(root,'plan.md');
  git('init','--initial-branch=fixture');git('config','core.hooksPath',path.join(root,'no-hooks'));git('config','commit.gpgsign','false');
  await fs.writeFile(codePath,'export const value=1;\n');
  await fs.writeFile(otherPath,'export const other=1;\n');
  git('add','--','code.mjs','other.mjs');git('commit','-m','base');
  const base=git('rev-parse','HEAD'),gitCommonDir=git('rev-parse','--path-format=absolute','--git-common-dir');
  const planningFiles=[['spec','spec\n'],['plan',approvedPlan]];
  for(const [kind,bytes] of planningFiles)await fs.writeFile(path.join(root,kind+'.md'),bytes);
  git('add','--','spec.md','plan.md');git('commit','-m','approved spec and plan');
  const docsCommit=git('rev-parse','HEAD');
  const documents=planningFiles.map(([kind,bytes])=>({kind,path:path.join(root,kind+'.md'),gitPath:kind+'.md',contentHash:hash(bytes),approvalRef:'approved',commit:docsCommit}));
  const workflow='later-assignment',actor={id:'operator',role:'orchestrator'};
  const descriptor={executable:process.execPath,args:['--version'],cwd:root,env:{},outputs:[]};
  let revision=0;
  const cli=async(command,input,want)=>{
   let output='';
   const code=await runCli([command,'--cwd',root,'--workflow',workflow,...(input===undefined?[]:['--input','-'])],{input:JSON.stringify(input),output:{write:s=>output+=s}});
   if(want!==undefined)assert.equal(code,want,output);
   return JSON.parse(output);
  };
  const mutate=async(command,requestId,input,want=0)=>{
   const out=await cli(command,{requestId,expectedRevision:revision,actor,...input},want);
   revision=out.revision;
   return out;
  };
  const init=async()=>{
   await cli('init',{mode:'plan',actor,selection:{messageRef:'target:explicit',contentHash:hash('target')}},0);
   await mutate('record','approval',{evidence:{kind:'approval',messageRef:'approved',data:{approvalVersion:1,documentVersion:1,documents}}});
  };
  const recordTask=(id,file,dependencies)=>mutate('record','task:'+id,{evidence:{kind:'acceptance-evidence',messageRef:'task:'+id,data:{kind:'task',task:{id,paths:[file,planPath],criteria:['works'],requiredChecks:[descriptor],dependencies,approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1}}}});
  const assign=(taskId,file,want=0)=>mutate('prepare','assign:'+taskId,{operation:'assign-agent',taskId,arguments:{role:'implementer',paths:[file],operations:['edit'],documents,approvalRef:'approved',approvalVersion:1,documentVersion:1,correlation:'native:'+taskId}},want);
  const status=()=>cli('status');
  return {root,git,base,gitCommonDir,docsCommit,documents,codePath,otherPath,planPath,descriptor,init,recordTask,assign,mutate,status};
 };
}

test('cooperative CLI assigns a later task after a recorded progress-only plan commit',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);
 async function laterScenario(name){
  const {root,git,base,docsCommit,codePath,otherPath,planPath,descriptor,init,recordTask,assign,mutate,status}=await createFixture(name);
  await init();
  await recordTask('T1',codePath,[]);
  await recordTask('T2',otherPath,['T1']);
  const first=await assign('T1',codePath);
  assert.equal(first.decision,'allow');
  await mutate('result','assign-result:T1',{intentId:'assign:T1',result:{status:'succeeded',messageRef:'native:T1',data:{taskId:'T1',correlation:'native:T1',agentId:'impl-T1'}}});
  const commitT1=async planBytes=>{
   await fs.writeFile(codePath,'export const value=2;\n');
   await fs.writeFile(planPath,planBytes);
   git('add','--','code.mjs','plan.md');
   const changeFingerprint=(await status()).changeFingerprints.tasks.T1;
   const tester={id:'fresh-tester',role:'tester'},checkId='check:T1';
   await mutate('prepare',checkId,{operation:'check',taskId:'T1',arguments:{scope:'task',actor:tester,descriptor,changeFingerprint}});
   const check=spawnSync(process.execPath,['--version'],{cwd:root,env:descriptor.env,encoding:'utf8'});
   assert.equal(check.status,0,check.stderr);
   await mutate('result','check-result:T1',{intentId:checkId,result:{status:'succeeded',messageRef:'tester:actual-node-version',data:{actor:tester,descriptor,scope:'task',taskId:'T1',changeFingerprint,verdict:'proven'}}});
   const acceptanceId='accept:T1',intentId='commit:T1';
   await mutate('prepare',acceptanceId,{operation:'accept',taskId:'T1',arguments:{messageRef:'operator:criterion-evidence',criteria:['works'],checkIds:[checkId],findingIds:[],changeFingerprint}});
   await mutate('prepare',intentId,{operation:'commit',taskId:'T1',arguments:{acceptanceId}});
   git('commit','-m','T1');
   const taskCommit=git('rev-parse','HEAD');
   t.diagnostic(JSON.stringify({executor:'orchestrator',scenario:name,root,base,docsCommit,taskCommit}));
   await mutate('reconcile','commit-result:T1',{intentId,result:{status:'succeeded',messageRef:'operator:actual-commit',data:{commit:taskCommit}}});
   const {state}=await status();
   assert.equal(state.commits.length,1);
   assert.equal(state.commits[0].commit,taskCommit);
   assert.equal(state.tasks.find(task=>task.id==='T1').status,'committed');
  };
  return {planPath,commitT1,assignT2:want=>assign('T2',otherPath,want),status};
 }
 const progress=await laterScenario('I1-progress');
 await progress.commitT1(progressPlan);
 const prepared=await progress.assignT2();
 assert.equal(prepared.decision,'allow');
 assert.deepEqual(prepared.ruleIds,['cooperative.assignment-prepared']);
 const {state}=await progress.status();
 assert.ok(state.intents.some(intent=>intent.taskId==='T2'&&intent.operation==='assign-agent'&&intent.status==='prepared'));

 const edited=await laterScenario('I2-edited');
 await edited.commitT1(checkedPlan.replace('- [ ] T2','- [ ] T2 revised'));
 const beyond=await edited.assignT2(3);
 assert.equal(beyond.decision,'hold');
 assert.ok(beyond.ruleIds.includes('cooperative.documents'));
 assert.equal(beyond.reason,'Approved document changes beyond progress records require a revised approval');

 const uncommitted=await laterScenario('I4-uncommitted');
 await uncommitted.commitT1(progressPlan);
 await fs.writeFile(uncommitted.planPath,progressPlan.replace('- [ ] T2','- [x] T2'));
 const dirty=await uncommitted.assignT2(3);
 assert.equal(dirty.decision,'hold');
 assert.ok(dirty.ruleIds.includes('cooperative.documents'));
 assert.equal(dirty.reason,'Uncommitted approved document changes require a task commit or a plan revision');
});

test('cooperative CLI holds approved documents changed outside recorded task commits',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);
 for(const scenario of ['I3-direct','I3-merge']){
  const {root,git,base,gitCommonDir,docsCommit,documents,codePath,otherPath,planPath,init,recordTask,assign}=await createFixture(scenario);
  const diagnostic={executor:'orchestrator',scenario,root,base,docsCommit};
  if(scenario==='I3-merge'){
   git('checkout','-b','side');
   await fs.writeFile(otherPath,'export const other=2;\n');
   git('add','--','other.mjs');git('commit','-m','side');
   diagnostic.sideCommit=git('rev-parse','HEAD');
   git('checkout','fixture');
   await fs.writeFile(codePath,'export const value=2;\n');
   git('add','--','code.mjs');git('commit','-m','fixture');
   diagnostic.fixtureCommit=git('rev-parse','HEAD');
   git('merge','--no-ff','--no-commit','side');
  }
  await fs.writeFile(planPath,checkedPlan);
  git('add','--','plan.md');git('commit','-m',scenario==='I3-merge'?'merge':'outside progress');
  const head=git('rev-parse','HEAD');
  t.diagnostic(JSON.stringify({...diagnostic,head}));
  if(scenario==='I3-merge'){
   const evidence=await evidenceApi.readAssignmentGitEvidence({target:{realpath:root,gitCommonDir,head,branch:'fixture'},documents});
   const plan=evidence.documents.find(doc=>doc.kind==='plan'),spec=evidence.documents.find(doc=>doc.kind==='spec');
   assert.deepEqual(plan.touchingCommits,[head]);
   assert.equal(spec.currentHash,spec.contentHash);
   assert.equal(Object.hasOwn(spec,'touchingCommits'),false);
  }
  await init();
  await recordTask('T1',codePath,[]);
  const outside=await assign('T1',codePath,3);
  assert.equal(outside.decision,'hold');
  assert.ok(outside.ruleIds.includes('cooperative.documents'));
  assert.equal(outside.reason,'Approved document changed outside CLI-recorded task commits under the same approval');
 }
});
