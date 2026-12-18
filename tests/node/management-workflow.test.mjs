import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
async function repo(t){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-tui-workflow-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));for(const args of [['init','-q'],['-c','user.name=T','-c','user.email=t@t','commit','--allow-empty','-qm','initial']])assert.equal(spawnSync('git',args,{cwd:root}).status,0);return root;}
test('JSON import rejects relative, symlink and invalid files without reflecting payload secrets',async t=>{const{readWorkflowJson}=await import('../../lib/management/workflow.mjs');const root=await repo(t);await assert.rejects(readWorkflowJson('payload.json'),/absolute/i);await fs.writeFile(path.join(root,'bad.json'),'{SECRET');await assert.rejects(readWorkflowJson(path.join(root,'bad.json')),e=>!e.message.includes('SECRET'));await fs.symlink(path.join(root,'bad.json'),path.join(root,'link'));await assert.rejects(readWorkflowJson(path.join(root,'link')),/symlink/i);});
test('runtime decisions, revision and secret-safe status survive workflow management',async t=>{const{prepareWorkflow,executeWorkflow,listWorkflows}=await import('../../lib/management/workflow.mjs');const cwd=await repo(t),input={mode:'plan',actor:{id:'human'},selection:{messageRef:'user:selected',contentHash:'sha256:'+'a'.repeat(64)}};let p=await prepareWorkflow({cwd,workflowId:'demo',command:'init',input});assert.deepEqual(await listWorkflows(cwd),[]);assert.equal((await executeWorkflow(p)).code,0);p=await prepareWorkflow({cwd,workflowId:'demo',command:'record',input:{requestId:'note',expectedRevision:0,actor:{id:'human'},evidence:{kind:'note',messageRef:'secret',data:{value:'PRIVATE_SECRET'}}}});assert.equal(p.input.expectedRevision,0);assert.equal((await executeWorkflow(p)).code,0);const result=await executeWorkflow(await prepareWorkflow({cwd,workflowId:'demo',command:'status'}));assert.equal(result.code,0);assert.equal(result.revision,1);assert.ok(!JSON.stringify(result).includes('PRIVATE_SECRET'));const stale=await executeWorkflow(p);assert.equal(stale.code,3);assert.equal(stale.decision,'hold');assert.deepEqual((await listWorkflows(cwd)).map(x=>x.id),['demo']);});
test('subdirectory input resolves canonical repository root and target change blocks execute',async t=>{const{observeWorkspace,prepareWorkflow,executeWorkflow}=await import('../../lib/management/workflow.mjs');const cwd=await repo(t);await fs.mkdir(path.join(cwd,'nested'));assert.equal((await observeWorkspace(path.join(cwd,'nested'))).realpath,cwd);const prepared=await prepareWorkflow({cwd,workflowId:'demo',command:'init',input:{mode:'plan',actor:{id:'human'},selection:{messageRef:'user:selected',contentHash:'sha256:'+'a'.repeat(64)}}});spawnSync('git',['-c','user.name=T','-c','user.email=t@t','commit','--allow-empty','-qm','changed'],{cwd});const result=await executeWorkflow(prepared);assert.equal(result.code,3);await assert.rejects(fs.stat(path.join(cwd,'.git','arc')),{code:'ENOENT'});});
test('runtime version changes remain hold and foreign checkout cannot start mutation',async t=>{const{prepareWorkflow,executeWorkflow}=await import('../../lib/management/workflow.mjs');const cwd=await repo(t),init={cwd,workflowId:'demo',command:'init',input:{mode:'plan',actor:{id:'human'},selection:{messageRef:'user:selected',contentHash:'sha256:'+'a'.repeat(64)}}};assert.equal((await executeWorkflow(await prepareWorkflow(init))).code,0);const statePath=path.join(cwd,'.git','arc','workflows','demo','state.json');const state=JSON.parse(await fs.readFile(statePath,'utf8'));state.versions.runtimeHash='sha256:'+'b'.repeat(64);await fs.writeFile(statePath,JSON.stringify(state));const result=await executeWorkflow(await prepareWorkflow({cwd,workflowId:'demo',command:'status'}));assert.equal(result.code,3);assert.equal(result.decision,'hold');const alternate=path.join(cwd,'other');assert.equal(spawnSync('git',['worktree','add','--detach',alternate],{cwd}).status,0);const input={requestId:'note',expectedRevision:0,actor:{id:'human'},evidence:{kind:'note',messageRef:'test',data:{value:1}}};await assert.rejects(prepareWorkflow({cwd:alternate,workflowId:'demo',command:'record',input}),/target differs/);assert.equal(JSON.parse(await fs.readFile(statePath,'utf8')).revision,0);});
test('JSON import rejects an absolute directory without reflecting its path or contents',async t=>{
 const{readWorkflowJson}=await import('../../lib/management/workflow.mjs');
 const root=await repo(t),directory=path.join(root,'PRIVATE_DIRECTORY');
 await fs.mkdir(directory);await fs.writeFile(path.join(directory,'private.json'),'PRIVATE_CONTENT');
 await assert.rejects(readWorkflowJson(directory),error=>{
  assert.match(error.message,/regular file/);
  assert.equal(error.message.includes(directory),false);
  assert.equal(error.message.includes('PRIVATE_DIRECTORY'),false);
  assert.equal(error.message.includes('PRIVATE_CONTENT'),false);
  return true;
 });
});

test('executeWorkflow returns the pinned workflowView for init, status and record',async t=>{
 const {prepareWorkflow,executeWorkflow}=await import('../../lib/management/workflow.mjs');
 const cwd=await repo(t),workflowId='demo';
 const prepare=(command,input)=>prepareWorkflow({cwd,workflowId,command,input});
 const common={workflowId,requiredEvidence:[],nextActions:[]};
 const rejected=await prepare('status');
 assert.deepEqual(await executeWorkflow(rejected),{
  ...common,code:1,decision:'hold',revision:0,persisted:false,
  ruleIds:['cooperative.error'],error:'Workflow command rejected. Check runtime inputs and target.'
 });

 const init=await prepare('init',{
  mode:'plan',actor:{id:'human'},selection:{messageRef:'user:selected',contentHash:'sha256:'+'a'.repeat(64)}
 });
 assert.deepEqual(await executeWorkflow(init),{
  ...common,code:0,decision:'allow',revision:0,persisted:true,ruleIds:['cooperative.initialized']
 });

 const status=await prepare('status');
 assert.deepEqual(await executeWorkflow(status),{
  ...common,code:0,decision:'allow',revision:0,persisted:true,ruleIds:['cooperative.recorded'],
  target:status.target,tasks:[],unresolved:[]
 });

 const record=await prepare('record',{
  requestId:'note',expectedRevision:0,actor:{id:'human'},
  evidence:{kind:'note',messageRef:'secret',data:{value:'PRIVATE_SECRET'}}
 });
 assert.deepEqual(await executeWorkflow(record),{
  ...common,code:0,decision:'allow',revision:1,persisted:true,ruleIds:['cooperative.recorded']
 });
});

test('executeWorkflow does not use runWorkflowCommand',async ()=>{
 const source=await fs.readFile(new URL('../../lib/management/workflow.mjs',import.meta.url),'utf8');
 assert.equal(source.includes('runWorkflowCommand'),false);
});
