import {referenceFixture} from './fixtures/fake-git.mjs';
import {spawn} from 'node:child_process';
import {DirectoryHandle} from '../../lib/safe-fs/index.mjs';
import {inspectPath} from '../../lib/installer/targets.mjs';
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import os from'node:os';import path from'node:path';import{openRoot}from'../../lib/safe-fs/index.mjs';import{loadNative}from'../../lib/safe-fs/native.mjs';import{capturePlanSnapshot}from'../../lib/installer/transaction.mjs';
const api=await import('../../lib/installer/install.mjs').catch(()=>({}));const native=loadNative({artifactDirectory:'build/native'}),safeFs={openRoot:p=>openRoot(p,{native})};
function fixture(t,platform='codex'){const userHome=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-install-')));t.after(()=>fs.rmSync(userHome,{recursive:true,force:true}));const home=userHome+'/'+(platform==='codex'?'.codex':'.claude');const plan={target:{platform,home,userHome,profileNames:['arc-implementer.md'],globalPaths:[],externalPolicy:{skills:[],includeShared:false}},skipGlobal:true,generated:{skill:new Map([['SKILL.md',Buffer.from(platform)],['references/superpowers/brainstorming.md',Buffer.from('package pinned')]]),profiles:new Map([['arc-implementer.md',Buffer.from('profile')]])},globalChanges:[],managedPaths:[home+'/skills/arc',home+'/agents/arc-implementer.md'],externalPaths:[],snapshot:new Map(),summary:[]};capturePlanSnapshot(plan,{safeFs});return plan;}
const acquisition=async()=>assert.fail('automatic acquisition must not run');
test('installTargets returns stable results and installed state',async t=>{const plan=fixture(t);assert.equal(typeof api.installTargets,'function');const result=await api.installTargets([plan],{safeFs,acquisition});assert.equal(result.interrupted,false);assert.equal(result.results[0].status,'installed');assert.equal(result.results[0].rollback,'not-needed');assert.deepEqual(result.results[0].residualPaths,[]);assert.equal(fs.existsSync(plan.target.home+'/backups'),false);assert.equal(fs.readFileSync(plan.target.home+'/skills/arc/SKILL.md','utf8'),'codex');});
test('static install succeeds without an acquisition dependency',async t=>{const plan=fixture(t);const result=await api.installTargets([plan],{safeFs});assert.equal(result.results[0].status,'installed');assert.equal(fs.readFileSync(plan.target.home+'/skills/arc/references/superpowers/brainstorming.md','utf8'),'package pinned');});
test('transaction preparation drift fails without publishing verified bytes',async t=>{const plan=fixture(t);const result=await api.installTargets([plan],{safeFs,acquisition,hooks:{fault(event){if(event.phase==='before-prepare'){fs.mkdirSync(plan.target.home+'/skills/arc',{recursive:true});fs.writeFileSync(plan.target.home+'/skills/arc/user','edited');}}}});assert.equal(result.results[0].status,'failed');assert.equal(result.results[0].error.code,'ARC_INSTALL_DRIFT');assert.equal(fs.readFileSync(plan.target.home+'/skills/arc/user','utf8'),'edited');assert.equal(fs.existsSync(plan.target.home+'/backups'),false);});
test('already aborted install does not acquire or write',async t=>{const plan=fixture(t),controller=new AbortController();controller.abort();let calls=0;const result=await api.installTargets([plan],{safeFs,signal:controller.signal,acquisition:async()=>{calls++;return acquisition();}});assert.equal(result.interrupted,true);assert.equal(calls,0);assert.equal(fs.existsSync(plan.target.home),false);});
test('static installation leaves acquisition and its disposal unused',async t=>{const plan=fixture(t);let collected=0,disposed=0;const result=await api.installTargets([plan],{safeFs,acquisition:async()=>{collected++;return{async dispose(){disposed++;}};}});assert.equal(collected,0);assert.equal(disposed,0);assert.equal(result.results[0].status,'installed');assert.equal(result.results[0].error,null);assert.deepEqual(result.results[0].residualPaths,[]);});
test('transaction failure restores target without acquisition cleanup',async t=>{const plan=fixture(t);const result=await api.installTargets([plan],{safeFs,acquisition,hooks:{fault(event){if(event.phase==='after-publish')throw Error('transaction fail');}}});assert.equal(result.results[0].status,'failed');assert.equal(result.results[0].rollback,'restored');assert.deepEqual(result.results[0].residualPaths,[]);assert.equal(fs.existsSync(plan.target.home+'/skills/arc'),false);});

test('successful install preserves stale stages and old recovery bytes',async t=>{const plan=fixture(t),stage=plan.target.home+'/skills/.arc-stage-abandoned',old=plan.target.home+'/backups/arc-old/recovery';fs.mkdirSync(stage,{recursive:true});fs.mkdirSync(old,{recursive:true});fs.writeFileSync(stage+'/unknown','stale bytes');fs.writeFileSync(old+'/unknown','old recovery');capturePlanSnapshot(plan,{safeFs});const result=await api.installTargets([plan],{safeFs,acquisition});assert.equal(result.results[0].status,'installed');assert.equal(result.results[0].error,null);assert.deepEqual(result.results[0].residualPaths,[]);assert.equal(fs.readFileSync(stage+'/unknown','utf8'),'stale bytes');assert.equal(fs.readFileSync(old+'/unknown','utf8'),'old recovery');});
test('cleanup failure after commit keeps installed bytes and reports residuals',async t=>{const plan=fixture(t),original=DirectoryHandle.prototype.rmdir;DirectoryHandle.prototype.rmdir=function(name){if(name.startsWith('.arc-stage-'))throw Error('cleanup denied');return original.call(this,name);};t.after(()=>DirectoryHandle.prototype.rmdir=original);const result=await api.installTargets([plan],{safeFs,acquisition});const item=result.results[0];assert.equal(item.status,'installed');assert.equal(item.error.code,'ARC_INSTALL_CLEANUP');assert.equal(item.rollback,'not-needed');assert.equal(fs.readFileSync(plan.target.home+'/skills/arc/SKILL.md','utf8'),'codex');assert.ok(item.residualPaths.every(p=>fs.existsSync(p)&&path.basename(p).startsWith('.arc-stage-')));});

test('installs pinned static references without touching external sentinel',async t=>{const plan=fixture(t),outside=plan.target.home+'/skills/brainstorming';fs.mkdirSync(outside,{recursive:true});fs.writeFileSync(outside+'/sentinel','keep');capturePlanSnapshot(plan,{safeFs});const result=await api.installTargets([plan],{safeFs,acquisition});assert.equal(result.results[0].status,'installed');assert.equal(fs.readFileSync(plan.target.home+'/skills/arc/references/superpowers/brainstorming.md','utf8'),'package pinned');assert.deepEqual(fs.readdirSync(plan.target.home+'/skills/arc/references/superpowers',{recursive:true}),['brainstorming.md']);assert.equal(fs.readFileSync(outside+'/sentinel','utf8'),'keep');});

for(const platform of ['codex','claude'])test(`HSR: ${platform} uninstall never manages native hook settings`,async t=>{
 const p=fixture(t,platform),home=p.target.home;fs.mkdirSync(home,{recursive:true});const filename=path.join(home,platform==='codex'?'config.toml':'settings.json');
 const original=platform==='codex'?'# arc:planner-observer:begin\n':'{"hooks":{"PreToolUse":"user shape"}}\n';fs.writeFileSync(filename,original);
 p.target.runtimeConfigPath=filename;p.target.instructionPath=path.join(home,platform==='codex'?'AGENTS.md':'CLAUDE.md');p.target.globalPaths=[p.target.instructionPath,filename];p.target.profileNames=[];
 const {buildUninstallPlan}=await import('../../lib/installer/uninstall.mjs');const result=buildUninstallPlan({target:p.target,safeFs,removeCompletion:false});
 assert.equal(result.managedPaths.includes(filename),false);assert.equal(result.snapshot.has(filename),false);assert.equal(result.globalChanges.some(c=>c.path===filename),false);assert.equal(fs.readFileSync(filename,'utf8'),original);
});

test('management install appends the injected MCP row after publication', async t => {
 const {executeOperation}=await import('../../lib/management/operations.mjs');
 const first=fixture(t);
 const baseline=await executeOperation({safeFs,userHome:first.target.userHome},{kind:'install',plans:[first]});
 const plan=fixture(t),row='MCP: On';
 const result=await executeOperation({safeFs,userHome:plan.target.userHome,mcp:{ensure:async()=>{
  assert.equal(fs.readFileSync(plan.target.home+'/skills/arc/SKILL.md','utf8'),'codex');
  return {status:'ok',registrations:{},rows:[row]};
 }}},{kind:'install',plans:[plan]});
 const {mcp,messages,...rest}=result;
 assert.deepEqual(rest,baseline);
 assert.deepEqual(messages,[row]);
 assert.equal(mcp.status,'ok');
});
function runtimePayload(version='1.2.3'){
 const files=new Map([['package.json',Buffer.from(JSON.stringify({version}))]]),root='shared/skill/runtime';
 const walk=(dir,prefix='')=>{for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){const rel=dir?dir+'/'+entry.name:entry.name;if(entry.isDirectory())walk(rel);else files.set(root+'/'+rel,fs.readFileSync(path.join(root,rel)));}};
 walk('');return{files};
}
test('installTargets publishes the shared runtime core once before the home transaction',async t=>{
 const {buildRuntimeCorePlan,readRuntimeCore,runtimeCoreRoot}=await import('../../lib/installer/runtime-core.mjs');
 const plan=fixture(t);plan.runtimeCore=buildRuntimeCorePlan({payload:runtimePayload(),userHome:plan.target.userHome,safeFs});
 const result=await api.installTargets([plan],{safeFs,leaseHomes:[plan.target.home]});
 assert.equal(result.results[0].status,'installed');
 const core=readRuntimeCore(plan.target.userHome);assert.equal(core.state,'ready');assert.equal(core.manifest.packageVersion,'1.2.3');
 assert.equal(fs.statSync(runtimeCoreRoot(plan.target.userHome)).mode&0o777,0o700);
});
test('core publication failure fails every result and leaves the home untouched',async t=>{
 const {buildRuntimeCorePlan,runtimeCoreRoot}=await import('../../lib/installer/runtime-core.mjs');
 const plan=fixture(t);plan.runtimeCore=buildRuntimeCorePlan({payload:runtimePayload(),userHome:plan.target.userHome,safeFs});
 const result=await api.installTargets([plan],{safeFs,hooks:{fault(event){if(event.phase==='before-publish'&&event.path===runtimeCoreRoot(plan.target.userHome))throw Error('core publish failed');}}});
 assert.equal(result.results[0].status,'failed');assert.equal(result.results[0].error.message,'core publish failed');
 assert.equal(fs.existsSync(runtimeCoreRoot(plan.target.userHome)),false);assert.equal(fs.existsSync(plan.target.home+'/skills/arc'),false);
});
