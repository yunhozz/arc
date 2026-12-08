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
 const taskContract=revision=>({requestId:'task:T1',expectedRevision:revision,actor,evidence:{kind:'acceptance-evidence',messageRef:'task:T1',data:{kind:'task',task:{id:'T1',paths:[path.join(root,'code.mjs'),...documents.map(d=>d.path)],criteria:['works'],requiredChecks:[{executable:process.execPath,args:['--version'],cwd:root,env:{},outputs:[]}],dependencies:[],approvalRef:'approved',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1}}}});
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
  const gitBytes=(...args)=>{const r=spawnSync('git',args,{cwd:root,env});assert.equal(r.status,0,r.stderr.toString());return r.stdout;};
  const git=(...args)=>gitBytes(...args).toString('utf8').trim();
  const codePath=path.join(root,'code.mjs'),otherPath=path.join(root,'other.mjs'),planPath=path.join(root,'plan.md'),specPath=path.join(root,'spec.md');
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
  const approvedDocuments=approvalRef=>documents.map(doc=>({...doc,approvalRef}));
  const saveRevision=async(name,bytes,kind='plan')=>{
   const sourcePath=kind==='plan'?planPath:specPath;
   await fs.writeFile(sourcePath,bytes);
   let output='';
   const code=await runCli(['handoff-record','save-revision','--cwd',root,'--slug','fixture','--input','-'],{
    input:JSON.stringify({sourcePath,contentHash:hash(bytes),name}),output:{write:s=>output+=s},
   });
   assert.equal(code,0,output);
   const result=JSON.parse(output);
   assert.equal(result.decision,'allow',output);
   return result.path;
  };
  const approveRevision=(id,n,{affected,revised=[]})=>mutate('record','approval:'+id,{evidence:{kind:'approval',messageRef:id,data:{
   approvalVersion:n,documentVersion:n,documents:approvedDocuments(id),affectedTaskIds:affected,
   ...(revised.length?{documentRevision:{documents:revised.map(({kind,bytes,copyPath})=>({kind,gitPath:kind+'.md',contentHash:hash(bytes),copyPath}))}}:{}),
  }}});
  const recordTask=(id,file,dependencies,{approvalRef='approved',version=1,scopeVersion=0,paths=[file,planPath,specPath],want=0,followUp}={})=>{
   const requestId='task:'+id+(version===1?'':':v'+version);
   return mutate('record',requestId,{evidence:{kind:'acceptance-evidence',messageRef:requestId,data:{kind:'task',task:{id,paths,criteria:['works'],requiredChecks:followUp?[]:[descriptor],dependencies,approvalRef,approvalVersion:version,documentVersion:version,scopeVersion,targetVersion:1,...(followUp?{followUp}:{})}}}},want);
  };
  const assign=(taskId,file,want=0,{approvalRef='approved',version=1,attempt=''}={})=>mutate('prepare','assign:'+taskId+attempt,{operation:'assign-agent',taskId,arguments:{role:'implementer',paths:[file],operations:['edit'],documents:approvedDocuments(approvalRef),approvalRef,approvalVersion:version,documentVersion:version,correlation:'native:'+taskId+attempt}},want);
  const status=()=>cli('status');
  return {root,git,gitBytes,base,gitCommonDir,docsCommit,documents,codePath,otherPath,planPath,specPath,descriptor,init,saveRevision,approveRevision,recordTask,assign,mutate,status};
 };
}

test('cooperative CLI assigns a later task after a recorded progress-only plan commit',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);
 async function laterScenario(name){
  const {root,git,base,docsCommit,gitCommonDir,codePath,otherPath,planPath,descriptor,init,recordTask,assign,mutate,status}=await createFixture(name);
  await init();
  await recordTask('T1',codePath,[]);
  await recordTask('T2',otherPath,['T1']);
  const first=await assign('T1',codePath);
  assert.equal(first.decision,'allow');
  await mutate('result','assign-result:T1',{intentId:'assign:T1',result:{status:'succeeded',messageRef:'native:T1',data:{taskId:'T1',correlation:'native:T1',agentId:'impl-T1'}}});
  const statePath=path.join(gitCommonDir,'arc','workflows','later-assignment','state.json');
  const updateStoredState=async edit=>{
   const state=JSON.parse(await fs.readFile(statePath,'utf8'));
   edit(state,state.records.find(r=>r.kind==='approval'));
   await fs.writeFile(statePath,JSON.stringify(state));
  };
  const commitT1=async (planBytes,{legacy=false}={})=>{
   let approvedDocuments;
   if(legacy)await updateStoredState((_state,approval)=>{
    // Set up a commit without document evidence, as produced before the acceptance check.
    approvedDocuments=approval.data.documents;
    delete approval.data.documents;
   });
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
   if(legacy)await updateStoredState((state,approval)=>{
    approval.data.documents=approvedDocuments;
    state.acceptances.find(a=>a.id===acceptanceId).approval=structuredClone(approval);
   });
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
 await edited.commitT1(checkedPlan.replace('- [ ] T2','- [ ] T2 revised'),{legacy:true});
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
  assert.equal(outside.reason,'Approved document changed outside CLI-recorded task commits under the same approval; commit each task through cooperative prepare accept, prepare commit and reconcile in the same workflow, not a direct git commit or a new workflow');
 }
});

const planV2=progressPlan.replace('- [ ] T2','- [ ] T2 revised');
const planV3=planV2.replace('T2 revised','T2 revised again');
const specV2='spec v2\n';

async function approveFixturePlan(fixture,id,version,bytes,affected){
 const copyPath=await fixture.saveRevision('plan.'+id+'.md',bytes);
 await fixture.approveRevision(id,version,{affected,revised:[{kind:'plan',bytes,copyPath}]});
 return copyPath;
}

async function assignFixtureTask(fixture,taskId,file,approval={}){
 const prepared=await fixture.assign(taskId,file,0,approval);
 assert.equal(prepared.decision,'allow');
 await fixture.mutate('result','assign-result:'+taskId,{intentId:'assign:'+taskId,result:{
  status:'succeeded',messageRef:'native:'+taskId,data:{taskId,correlation:'native:'+taskId,agentId:'impl-'+taskId},
 }});
}

async function checkFixtureTask(fixture,taskId){
 const {root,descriptor,mutate,status}=fixture;
 const changeFingerprint=(await status()).changeFingerprints.tasks[taskId];
 const tester={id:'tester-'+taskId,role:'tester'},checkId='check:'+taskId;
 await mutate('prepare',checkId,{operation:'check',taskId,arguments:{scope:'task',actor:tester,descriptor,changeFingerprint}});
 const check=spawnSync(descriptor.executable,descriptor.args,{cwd:root,env:descriptor.env,encoding:'utf8'});
 assert.equal(check.status,0,check.stderr);
 await mutate('result','check-result:'+taskId,{intentId:checkId,result:{
  status:'succeeded',messageRef:'tester:actual-node-version',data:{actor:tester,descriptor,scope:'task',taskId,changeFingerprint,verdict:'proven'},
 }});
 return {checkIds:[checkId],findingIds:[],changeFingerprint};
}

function prepareFixtureAcceptance(fixture,taskId,evidence,want=0){
 return fixture.mutate('prepare','accept:'+taskId,{operation:'accept',taskId,arguments:{
  messageRef:'operator:criterion-evidence',criteria:['works'],...evidence,
 }},want);
}

async function acceptFixtureTask(fixture,taskId,want=0){
 return prepareFixtureAcceptance(fixture,taskId,await checkFixtureTask(fixture,taskId),want);
}

async function commitFixtureTask(t,fixture,taskId,beforeCommit){
 await acceptFixtureTask(fixture,taskId);
 return commitAcceptedFixtureTask(t,fixture,taskId,beforeCommit);
}

async function commitAcceptedFixtureTask(t,fixture,taskId,beforeCommit){
 const {git,mutate,status,docsCommit}=fixture;
 const intentId='commit:'+taskId;
 const prepared=await mutate('prepare',intentId,{operation:'commit',taskId,arguments:{acceptanceId:'accept:'+taskId}});
 assert.equal(prepared.decision,'allow',prepared.reason);
 await beforeCommit?.();
 git('commit','-m',taskId);
 const commit=git('rev-parse','HEAD');
 t.diagnostic(JSON.stringify({taskId,docsCommit,commit,parent:git('rev-parse','HEAD^')}));
 const reconciled=await mutate('reconcile','commit-result:'+taskId,{intentId,result:{
  status:'succeeded',messageRef:'operator:actual-commit',data:{commit},
 }});
 assert.equal(reconciled.decision,'allow');
 assert.equal((await status()).state.commits.at(-1).commit,commit);
 return commit;
}

async function pendingRevisionScenario(t,createFixture,name,{commitT1=true}={}){
 const fixture=await createFixture(name);
 const {git,codePath,otherPath,planPath,docsCommit,init,recordTask}=fixture;
 await init();
 await recordTask('T1',codePath,[]);
 await recordTask('T2',otherPath,['T1']);
 if(commitT1){
  await assignFixtureTask(fixture,'T1',codePath);
  await fs.writeFile(codePath,'export const value=2;\n');
  await fs.writeFile(planPath,progressPlan);
  git('add','--','code.mjs','plan.md');
  await commitFixtureTask(t,fixture,'T1');
 }else{
  t.diagnostic(JSON.stringify({docsCommit}));
 }
 return fixture;
}

function assertFixtureHold(result,ruleId,reason){
 assert.equal(result.decision,'hold');
 assert.deepEqual(result.ruleIds,[ruleId]);
 assert.equal(result.reason,reason);
}

test('independent tasks sharing approved documents commit separately',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t),fixture=await createFixture('independent');
 const {git,gitBytes,codePath,otherPath,planPath,init,recordTask}=fixture;
 await init();
 await recordTask('T1',codePath,[]);
 await recordTask('T3',otherPath,[]);
 await assignFixtureTask(fixture,'T1',codePath);
 await assignFixtureTask(fixture,'T3',otherPath);
 await fs.writeFile(otherPath,'export const other=2;\n');
 git('add','--','other.mjs');
 const t3Check=await checkFixtureTask(fixture,'T3');
 git('restore','--staged','--','other.mjs');

 await fs.writeFile(codePath,'export const value=2;\n');
 await fs.writeFile(planPath,progressPlan);
 git('add','--','code.mjs','plan.md');
 const t1Commit=await commitFixtureTask(t,fixture,'T1');

 const t3Plan=progressPlan+'| T3 | 수용 |\n';
 await fs.writeFile(planPath,t3Plan);
 git('add','--','other.mjs','plan.md');
 const accepted=await prepareFixtureAcceptance(fixture,'T3',t3Check);
 assert.equal(accepted.decision,'allow',accepted.reason);
 const t3Commit=await commitAcceptedFixtureTask(t,fixture,'T3');
 assert.equal(git('rev-parse',t3Commit+'^'),t1Commit);
 assert.equal(gitBytes('show',t1Commit+':plan.md').toString(),progressPlan);
 assert.equal(gitBytes('show',t3Commit+':plan.md').toString(),t3Plan);
});

test('shared approved documents do not bypass another task code ownership',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t),fixture=await createFixture('mixed');
 const {root,git,codePath,otherPath,planPath,init,recordTask}=fixture;
 await init();
 await recordTask('T1',codePath,[]);
 // The broad T3 scope isolates the other-task ownership check from Git preflight.
 await recordTask('T3',otherPath,[],{paths:[root]});
 await assignFixtureTask(fixture,'T1',codePath);
 await assignFixtureTask(fixture,'T3',otherPath);
 await fs.writeFile(codePath,'export const value=2;\n');
 await fs.writeFile(otherPath,'export const other=2;\n');
 await fs.writeFile(planPath,approvedPlan+'| T3 | 수용 |\n');
 git('add','--','code.mjs','other.mjs','plan.md');
 const evidence=await checkFixtureTask(fixture,'T3');
 assertFixtureHold(await prepareFixtureAcceptance(fixture,'T3',evidence,3),
  'cooperative.acceptance','Index includes another task changes');
});

test('progress records staged after Tester ride the task commit',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t),fixture=await createFixture('post-tester');
 const {git,gitBytes,codePath,planPath,init,recordTask,status}=fixture;
 await init();
 await recordTask('T1',codePath,[]);
 await assignFixtureTask(fixture,'T1',codePath);
 await fs.writeFile(codePath,'export const value=2;\n');
 git('add','--','code.mjs');
 const evidence=await checkFixtureTask(fixture,'T1');
 await fs.writeFile(planPath,progressPlan);
 git('add','--','plan.md');
 const accepted=await prepareFixtureAcceptance(fixture,'T1',evidence);
 assert.equal(accepted.decision,'allow',accepted.reason);
 const commit=await commitAcceptedFixtureTask(t,fixture,'T1');
 const {documents}= (await status()).state.commits.at(-1);
 assert.equal(documents[0].gitPath,'plan.md');
 assert.equal(documents[0].contentHash,hash(gitBytes('show',commit+':plan.md')));
});

test('progress-only violation without revisions holds acceptance',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t),fixture=await createFixture('non-progress');
 const {git,codePath,planPath,init,recordTask}=fixture;
 await init();
 await recordTask('T1',codePath,[]);
 await assignFixtureTask(fixture,'T1',codePath);
 await fs.writeFile(codePath,'export const value=2;\n');
 git('add','--','code.mjs');
 const evidence=await checkFixtureTask(fixture,'T1');
 await fs.writeFile(planPath,approvedPlan.replace('# plan','# changed plan'));
 git('add','--','plan.md');
 assertFixtureHold(await prepareFixtureAcceptance(fixture,'T1',evidence,3),
  'cooperative.acceptance','Staged approved documents differ from the approved content beyond progress records');
});

test('follow-up acceptance allows plan-level records staged after the recheck',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t),fixture=await createFixture('follow-up');
 const {root,git,gitBytes,codePath,planPath,init,recordTask,mutate,status}=fixture;
 await init();
 await recordTask('T1',codePath,[]);
 await assignFixtureTask(fixture,'T1',codePath);
 await fs.writeFile(codePath,'export const value=2;\n');
 git('add','--','code.mjs');
 await commitFixtureTask(t,fixture,'T1');

 const findingId='F1',reviewer={id:'reviewer',role:'reviewer'},descriptor={kind:'source-review',paths:[root]};
 const review=async (requestId,findingIds)=>{
  const changeFingerprint=(await status()).changeFingerprints.final,scope='final';
  await mutate('prepare',requestId,{operation:'review',arguments:{scope,actor:reviewer,descriptor,changeFingerprint,...(findingIds?{findingIds}:{})}});
  await mutate('result',requestId+':result',{intentId:requestId,result:{status:'succeeded',messageRef:requestId+':passed',
   data:{scope,actor:reviewer,descriptor,changeFingerprint,verdict:'proven'},
  }});
 };
 await review('review:initial');
 await mutate('record','finding:open',{evidence:{kind:'finding',messageRef:'reviewer:correction',
  data:{action:'open',id:findingId,checkId:'review:initial',message:'Correct the exported value'},
 }});
 const findingIds=[findingId];
 await recordTask('T2',codePath,[],{followUp:{findingIds}});
 await assignFixtureTask(fixture,'T2',codePath);
 await fs.writeFile(codePath,'export const value=3;\n');
 git('add','--','code.mjs');
 await mutate('record','finding:resolve',{evidence:{kind:'finding',messageRef:'implementer:corrected',
  data:{action:'resolve',id:findingId,actor:{id:'impl-T2',role:'implementer'},changeFingerprint:(await status()).changeFingerprints.final},
 }});
 await review('review:recheck',findingIds);
 const changeFingerprint=(await status()).changeFingerprints.tasks.T2;
 const recordedPlan=approvedPlan+'| 회차 1 | Reviewer recheck 통과 |\n';
 await fs.writeFile(planPath,recordedPlan);
 git('add','--','plan.md');
 const accepted=await prepareFixtureAcceptance(fixture,'T2',{checkIds:[],findingIds,changeFingerprint});
 assert.equal(accepted.decision,'allow',accepted.reason);
 const commit=await commitAcceptedFixtureTask(t,fixture,'T2');
 assert.equal(gitBytes('show',commit+':plan.md').toString(),recordedPlan);
});

const uncommittedRevisionReason='Uncommitted approved document changes require a task commit or a plan revision';
const missingCopyReason='Approved revision copy is missing or does not match its approved hash';
const v2Approval={approvalRef:'v2',version:2};

test('cooperative CLI carries an approved pending plan revision in the next task commit',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);
 for(const scenario of ['S-B','S-C']){
  await t.test(scenario,async t=>{
   const {planPath,otherPath,approveRevision,recordTask,assign}=await pendingRevisionScenario(t,createFixture,scenario);
   await fs.writeFile(planPath,planV2);
   const approval={};
   if(scenario==='S-C'){
    await approveRevision('a2',2,{affected:['T2']});
    Object.assign(approval,{approvalRef:'a2',version:2});
    await recordTask('T2',otherPath,['T1'],approval);
   }
   assertFixtureHold(await assign('T2',otherPath,3,approval),'cooperative.documents',uncommittedRevisionReason);
  });
 }

 for(const scenario of ['S-A and S-copy','S-reapprove']){
  await t.test(scenario,async t=>{
   const fixture=await pendingRevisionScenario(t,createFixture,scenario.replaceAll(' ','-'));
   const {git,gitBytes,codePath,otherPath,planPath,recordTask,assign,status}=fixture;
   const t1Evidence=({tasks,checks,acceptances,commits})=>({
    task:tasks.find(task=>task.id==='T1'),checks:checks.filter(check=>check.taskId==='T1'),
    acceptances:acceptances.filter(acceptance=>acceptance.taskId==='T1'),commit:commits[0],
   });
   const beforeStatus=await status();
   assert.equal(Object.hasOwn(beforeStatus,'pendingRevisions'),false);
   const before=t1Evidence(beforeStatus.state);
   const copyPath=await approveFixturePlan(fixture,'v2',2,planV2,['T2']);
   assert.deepEqual(t1Evidence((await status()).state),before);
   await recordTask('T2',otherPath,['T1'],v2Approval);
   await assignFixtureTask(fixture,'T2',otherPath,v2Approval);

   const progressV2=planV2.replace('- [ ] T2','- [x] T2')+'| T2 | 수용 |\n';
   await fs.writeFile(planPath,progressV2);
   await fs.writeFile(otherPath,'export const other=2;\n');
   git('add','--','plan.md','other.mjs');
   assert.equal((await status()).pendingRevisions.length,1);
   const commit=await commitFixtureTask(t,fixture,'T2',()=>fs.unlink(copyPath));
   const after=await status();
   assert.deepEqual(after.state.commits[1].documents,[{
    gitPath:'plan.md',contentHash:hash(gitBytes('cat-file','blob',commit+':plan.md')),
    approvedHash:hash(planV2),approvalRequestId:'approval:v2',
   }]);
   assert.deepEqual(after.pendingRevisions,[]);
   // Reconciling T2 connects its shared plan snapshot to the prior T1 commit.
   const withoutSnapshotUpdates=({commit:{snapshotConnections,postCommitFingerprint,...commit},...evidence})=>({
    ...evidence,commit,
   });
   assert.deepEqual(withoutSnapshotUpdates(t1Evidence(after.state)),withoutSnapshotUpdates(before));

   await recordTask('T3',codePath,['T2']);
   assertFixtureHold(await assign('T3',codePath,3),'cooperative.documents',missingCopyReason);
   await assert.rejects(fs.access(copyPath),{code:'ENOENT'});
   if(scenario==='S-reapprove'){
    const headBytes=gitBytes('cat-file','blob',commit+':plan.md');
    await approveFixturePlan(fixture,'v3',3,headBytes,['T3']);
    const approval={approvalRef:'v3',version:3};
    await recordTask('T3',codePath,['T2'],approval);
    assert.deepEqual((await status()).pendingRevisions,[]);
    assert.equal((await assign('T3',codePath,0,{...approval,attempt:':reapproved'})).decision,'allow');
    assert.equal(git('rev-parse','HEAD'),commit);
   }else{
    await fs.writeFile(copyPath,planV2);
    assert.equal((await assign('T3',codePath,0,{attempt:':restored'})).decision,'allow');
    await recordTask('T4',otherPath,['T2']);
    const tampered='different approved copy\n';
    await fs.writeFile(copyPath,tampered);
    assertFixtureHold(await assign('T4',otherPath,3),'cooperative.documents',missingCopyReason);
    assert.equal(await fs.readFile(copyPath,'utf8'),tampered);
   }
  });
 }
});

test('cooperative CLI holds a staged plan that restores a line removed by an approved revision',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);
 const fixture=await pendingRevisionScenario(t,createFixture,'S-retired');
 const {git,planPath,otherPath,recordTask}=fixture;
 const removed='- [ ] T2\n';
 await approveFixturePlan(fixture,'v2',2,planV2,['T2']);
 await recordTask('T2',otherPath,['T1'],v2Approval);
 await assignFixtureTask(fixture,'T2',otherPath,v2Approval);

 await fs.writeFile(planPath,planV2+removed.replace('[ ]','[x]'));
 await fs.writeFile(otherPath,'export const other=2;\n');
 git('add','--','plan.md','other.mjs');
 assertFixtureHold(await acceptFixtureTask(fixture,'T2',3),'cooperative.acceptance','Staged approved documents differ from the approved content beyond progress records');
});

test('cooperative CLI judges revision variants',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);

 await t.test('S-v3',async t=>{
  const fixture=await pendingRevisionScenario(t,createFixture,'S-v3');
  const {git,otherPath,recordTask,status}=fixture;
  const v2Copy=await approveFixturePlan(fixture,'v2',2,planV2,['T2']);
  const copyPath=await approveFixturePlan(fixture,'v3',3,planV3,['T3']);
  await fs.unlink(v2Copy);
  assert.deepEqual((await status()).pendingRevisions,[{
   kind:'plan',gitPath:'plan.md',contentHash:hash(planV3),copyPath,
   approvalRef:'v3',approvalRequestId:'approval:v3',affectedTaskIds:['T2','T3'],
  }]);
  await recordTask('T2',otherPath,['T1'],v2Approval);
  await assignFixtureTask(fixture,'T2',otherPath,v2Approval);
  git('add','--','plan.md');
  await commitFixtureTask(t,fixture,'T2');
  const {state,pendingRevisions}=await status();
  assert.equal(state.commits[1].documents[0].approvalRequestId,'approval:v3');
  assert.deepEqual(pendingRevisions,[]);
 });

 for(const commitT1 of [false,true]){
  const scenario=commitT1?'S-withdraw-after-T1':'S-withdraw-before-T1';
  await t.test(scenario,async t=>{
   const fixture=await pendingRevisionScenario(t,createFixture,scenario,{commitT1});
   const {git,gitBytes,codePath,otherPath,recordTask,assign,status}=fixture;
   const taskId=commitT1?'T2':'T1',file=commitT1?otherPath:codePath;
   await approveFixturePlan(fixture,'v2',2,commitT1?planV2:approvedPlan.replace('- [ ] T1','- [ ] T1 revised'),commitT1?['T2']:['T1','T2']);
   assert.equal((await status()).pendingRevisions.length,1);
   const head=git('rev-parse','HEAD'),headBytes=gitBytes('cat-file','blob',head+':plan.md');
   await approveFixturePlan(fixture,'v3',3,headBytes,commitT1?['T2']:['T1','T2']);
   const approval={approvalRef:'v3',version:3};
   await recordTask(taskId,file,commitT1?['T1']:[],approval);
   assert.deepEqual((await status()).pendingRevisions,[]);
   assert.equal((await assign(taskId,file,0,approval)).decision,'allow');
   assert.equal(git('rev-parse','HEAD'),head);
  });
 }

 await t.test('S-spec',async t=>{
  const fixture=await pendingRevisionScenario(t,createFixture,'S-spec');
  const {specPath,otherPath,recordTask,saveRevision,approveRevision}=fixture;
  const copyPath=await saveRevision('spec.v2.md',specV2,'spec');
  await approveRevision('v2',2,{affected:['T2'],revised:[{kind:'spec',bytes:specV2,copyPath}]});
  const result=await recordTask('T2',otherPath,['T1'],{...v2Approval,paths:[otherPath,specPath],want:3});
  assertFixtureHold(result,'cooperative.task-contract','Task paths must include every approved planning document: plan.md');
 });

 await t.test('S-plan and S-later',async t=>{
  const fixture=await pendingRevisionScenario(t,createFixture,'S-plan-later');
  const {git,planPath,codePath,otherPath,recordTask,assign,status}=fixture;
  await approveFixturePlan(fixture,'v2',2,planV2,['T2']);
  await recordTask('T2',otherPath,['T1'],v2Approval);
  await assignFixtureTask(fixture,'T2',otherPath,v2Approval);
  git('add','--','plan.md');
  await commitFixtureTask(t,fixture,'T2');
  const {state,pendingRevisions}=await status();
  assert.deepEqual(state.commits[1].documents,[{
   gitPath:'plan.md',contentHash:hash(planV2),approvedHash:hash(planV2),approvalRequestId:'approval:v2',
  }]);
  assert.deepEqual(pendingRevisions,[]);

  await recordTask('T3',codePath,['T2']);
  await assignFixtureTask(fixture,'T3',codePath);
  await fs.writeFile(planPath,planV2+'| T3 | 수용 |\n');
  git('add','--','plan.md');
  await commitFixtureTask(t,fixture,'T3');
  await recordTask('T4',otherPath,['T3']);
  assert.equal((await assign('T4',otherPath)).decision,'allow');
 });

 await t.test('S-spec and S-plan: only the plan is staged',async t=>{
  const fixture=await pendingRevisionScenario(t,createFixture,'S-partial');
  const {git,gitBytes,specPath,otherPath,saveRevision,approveRevision,status}=fixture;
  const specCopy=await saveRevision('spec.v2.md',specV2,'spec');
  const planCopy=await saveRevision('plan.v2.md',planV2);
  await approveRevision('v2',2,{affected:['T3'],revised:[
   {kind:'spec',bytes:specV2,copyPath:specCopy},{kind:'plan',bytes:planV2,copyPath:planCopy},
  ]});
  await assignFixtureTask(fixture,'T2',otherPath);
  assert.equal((await status()).pendingRevisions.length,2);
  // Keep the spec revision pending without leaving unstaged task changes.
  await fs.writeFile(specPath,gitBytes('show','HEAD:spec.md'));
  git('add','--','plan.md');
  assertFixtureHold(await acceptFixtureTask(fixture,'T2',3),'cooperative.acceptance','Pending approved document revisions must be committed together');
 });

 await t.test('S-unaffected',async t=>{
  const fixture=await pendingRevisionScenario(t,createFixture,'S-unaffected');
  const {git,codePath,otherPath,recordTask,assign,status}=fixture;
  const planWithT4=progressPlan+'\n### Task T4\n- [ ] T4\n';
  await approveFixturePlan(fixture,'v2',2,planWithT4,['T4']);
  await recordTask('T4',codePath,['T2'],v2Approval);
  await assignFixtureTask(fixture,'T2',otherPath);
  git('add','--','plan.md');
  await commitFixtureTask(t,fixture,'T2');
  const {state,pendingRevisions}=await status();
  assert.equal(state.tasks.find(task=>task.id==='T2').approvalRef,'approved');
  assert.equal(state.commits[1].documents[0].approvalRequestId,'approval:v2');
  assert.deepEqual(pendingRevisions,[]);
  assert.equal((await assign('T4',codePath,0,v2Approval)).decision,'allow');
 });

 await t.test('S-exact',async t=>{
  const fixture=await pendingRevisionScenario(t,createFixture,'S-exact');
  const {planPath,otherPath,recordTask,assign,status}=fixture;
  await approveFixturePlan(fixture,'v2',2,planV2,['T2']);
  await recordTask('T2',otherPath,['T1'],v2Approval);
  await fs.writeFile(planPath,planV2.replace('revised','revisEd'));
  const {state:before}=await status();
  assertFixtureHold(await assign('T2',otherPath,3,v2Approval),'cooperative.documents','Uncommitted approved document must match the approved revision exactly');
  const {state:after}=await status();
  for(const key of ['tasks','checks','acceptances','commits'])assert.deepEqual(after[key],before[key]);
 });
});

test('cooperative CLI recognizes prior commits after re-approval and resolves the scope marker',{skip:process.env.ARC_RUN_GIT_INTEGRATION!=='1'},async t=>{
 const createFixture=await laterAssignmentFixtures(t);
 const {root,otherPath,mutate,approveRevision,recordTask,assign,status}=await pendingRevisionScenario(t,createFixture,'D');
 const scopeMarker=async()=>(await status()).state.unresolved.find(marker=>marker.kind==='scope-changed');
 await mutate('record','scope',{evidence:{kind:'scope',messageRef:'scope:T2',data:{paths:[root],affectedTaskIds:['T2']}}});
 assert.deepEqual((await scopeMarker()).affectedTaskIds,['T2']);
 assert.equal((await scopeMarker()).resolvedBy,undefined);
 await approveRevision('a2',2,{affected:['T2']});
 const approval={approvalRef:'a2',version:2};
 await recordTask('T2',otherPath,['T1'],{...approval,scopeVersion:1});
 assert.equal((await scopeMarker()).resolvedBy,'task:T2:v2');
 assert.equal((await assign('T2',otherPath,0,approval)).decision,'allow');
});
