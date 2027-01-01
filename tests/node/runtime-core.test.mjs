import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {buildInstallPlan,validatePlanSet} from '../../lib/installer/plan.mjs';
import {installTargets} from '../../lib/installer/install.mjs';
import {resolveTarget,TargetConfigurationError} from '../../lib/installer/targets.mjs';
import {cooperativeVersions,COOPERATIVE_RUNTIME_MODULES} from '../../lib/runtime/bootstrap.mjs';
import {dispatchDirectory} from '../../lib/runtime/role-dispatch-store.mjs';
import {buildRuntimeCorePlan,publishRuntimeCore,readRuntimeCore,removeRuntimeCoreIfUnused,renderRuntimeEntry,runtimeCoreExpansion,runtimeCoreRoot} from '../../lib/installer/runtime-core.mjs';
import {copyPackageSource} from './fixtures/installed-layout.mjs';
import {refreshManifest} from './fixtures/static-references.mjs';
import {prepareOperation,executeOperation} from '../../lib/management/operations.mjs';
import {createPairRecord} from '../../lib/runtime/pair-store.mjs';
import {pairRecord} from './pair-fixtures.mjs';

const native=loadNative({artifactDirectory:'build/native'}),safeFs={openRoot:p=>openRoot(p,{native})};
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const cleanups=[];after(()=>{for(const dir of cleanups)fs.rmSync(dir,{recursive:true,force:true});});
function tempDir(prefix){const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),prefix)));cleanups.push(dir);return dir;}
const packages=new Map();
function packageFor(version){
 if(!packages.has(version)){
  const root=tempDir('arc-runtime-core-package-');copyPackageSource(root);
  if(version){const file=path.join(root,'package.json'),json=JSON.parse(fs.readFileSync(file,'utf8'));json.version=version;fs.writeFileSync(file,JSON.stringify(json,null,2)+'\n');refreshManifest(root);}
  packages.set(version,root);
 }
 return packages.get(version);
}
const current=packageFor(undefined),older=packageFor('0.0.1'),newer=packageFor('0.0.2');
const newHome=()=>tempDir('arc-runtime-core-home-');
const context=(packageRoot,userHome)=>({packageRoot,userHome,cwd:userHome,env:{},safeFs,mcp:{ensure:async()=>({status:'ok',registrations:{},rows:[]})}});
async function install(packageRoot,userHome,target){
 const ctx=context(packageRoot,userHome),prepared=await prepareOperation(ctx,{kind:'install',target,language:'en',skipGlobal:true});
 return{ctx,prepared,result:await executeOperation(ctx,prepared)};
}
function walk(root,prefix=''){
 const entries=[];
 for(const entry of fs.readdirSync(path.join(root,prefix),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){
  const rel=prefix?prefix+'/'+entry.name:entry.name;
  if(entry.isDirectory())entries.push(...walk(root,rel));else entries.push([rel,sha(fs.readFileSync(path.join(root,rel)))]);
 }
 return entries;
}
const homeOf=(userHome,platform)=>resolveTarget(platform,{userHome,env:{},cwd:userHome}).home;
const darwinRuntime={platform:'darwin',arch:'arm64',node:'22.0.0',release:'22.0.0'};
const windowsRuntime={platform:'win32',arch:'x64',node:'22.0.0',release:'10.0.17763'};
const linuxRuntime={platform:'linux',arch:'x64',node:'22.0.0',glibc:'2.28'};
const addon=Buffer.from('addon'),launcher=Buffer.from('launcher'),sandbox=Buffer.from('sandbox');
const windowsRecord={napi:8,sha256:sha(addon),executables:{'arc-launcher':{file:'arc-launcher.exe',sha256:sha(launcher)}}};
const linuxRecord={napi:8,sha256:sha(addon)};
const linuxWithSandbox={...linuxRecord,executables:{'arc-sandbox':{file:'arc-sandbox',sha256:sha(sandbox)}}};
function nativePayload(linux=linuxRecord){
 const files=new Map(COOPERATIVE_RUNTIME_MODULES.map(name=>[`shared/skill/runtime/${name}`,Buffer.from(name)]));
 files.set('shared/skill/runtime/role-policy.json',Buffer.from('{}'));
 files.set('package.json',Buffer.from('{"version":"0.0.1"}'));
 files.set('prebuilds/index.json',Buffer.from(JSON.stringify({artifacts:{'darwin-arm64':{napi:8},'win32-x64':windowsRecord,'linux-x64-gnu':linux}})));
 files.set('prebuilds/win32-x64/arc_safe_fs.node',addon);
 files.set('prebuilds/win32-x64/arc-launcher.exe',launcher);
 files.set('prebuilds/linux-x64-gnu/arc_safe_fs.node',addon);
 files.set('prebuilds/linux-x64-gnu/arc-sandbox',sandbox);
 return{files};
}
const nativeKeys=plan=>[...plan.files.keys()].filter(name=>name.startsWith('native/')).sort();

test('darwin core has no native directory',()=>{
 const payload=nativePayload(),plan=buildRuntimeCorePlan({payload,userHome:newHome(),safeFs,runtime:darwinRuntime});
 assert.deepEqual(nativeKeys(plan),[]);
 const hash=bytes=>`sha256:${sha(bytes)}`;
 const runtimeFiles=[...payload.files].filter(([name])=>name.startsWith('shared/skill/runtime/'));
 const modules=COOPERATIVE_RUNTIME_MODULES.map(name=>payload.files.get(`shared/skill/runtime/${name}`));
 assert.deepEqual(JSON.parse(plan.files.get('core.json')),{
  schema:1,packageVersion:'0.0.1',runtimeHash:hash(Buffer.concat(modules)),policyHash:hash(Buffer.from('{}')),
  files:Object.fromEntries(runtimeFiles.map(([name,bytes])=>[name.slice('shared/skill/runtime/'.length),hash(bytes)]))
 });
});

test('win32 core carries the addon, launcher and filtered index',()=>{
 const plan=buildRuntimeCorePlan({payload:nativePayload(),userHome:newHome(),safeFs,runtime:windowsRuntime});
 assert.deepEqual(nativeKeys(plan),['native/index.json','native/win32-x64/arc-launcher.exe','native/win32-x64/arc_safe_fs.node']);
 assert.deepEqual(plan.files.get('native/win32-x64/arc_safe_fs.node'),addon);
 assert.deepEqual(plan.files.get('native/win32-x64/arc-launcher.exe'),launcher);
 assert.deepEqual(JSON.parse(plan.files.get('native/index.json')),{artifacts:{'win32-x64':windowsRecord}});
});

test('linux core carries only listed executables',()=>{
 const userHome=newHome(),build=record=>buildRuntimeCorePlan({payload:nativePayload(record),userHome,safeFs,runtime:linuxRuntime});
 assert.deepEqual(nativeKeys(build(linuxRecord)),['native/index.json']);
 const plan=build(linuxWithSandbox);
 assert.deepEqual(nativeKeys(plan),['native/index.json','native/linux-x64-gnu/arc-sandbox']);
 assert.deepEqual(plan.files.get('native/linux-x64-gnu/arc-sandbox'),sandbox);
});

test('missing native file fails before publishing',()=>{
 const payload=nativePayload(),userHome=newHome();
 payload.files.delete('prebuilds/win32-x64/arc-launcher.exe');
 assert.throws(()=>buildRuntimeCorePlan({payload,userHome,safeFs,runtime:windowsRuntime}),{
  name:new TargetConfigurationError('').name,message:'Runtime core payload is missing native/win32-x64/arc-launcher.exe'
 });
 assert.equal(fs.existsSync(runtimeCoreRoot(userHome)),false);
});

test('runtimeHash does not depend on tuple',()=>{
 const payload=nativePayload(),userHome=newHome();
 const build=runtime=>buildRuntimeCorePlan({payload,userHome,safeFs,runtime});
 assert.equal(build(darwinRuntime).manifest.runtimeHash,build(windowsRuntime).manifest.runtimeHash);
});

test('unlisted native file makes the core invalid',async()=>{
 const userHome=newHome(),plan=buildRuntimeCorePlan({payload:nativePayload(),userHome,safeFs,runtime:darwinRuntime});
 await publishRuntimeCore(plan,{safeFs});
 assert.equal(readRuntimeCore(userHome).state,'ready');
 fs.mkdirSync(path.join(plan.root,'native'));
 fs.writeFileSync(path.join(plan.root,'native/x.bin'),'unlisted');
 assert.equal(readRuntimeCore(userHome).state,'invalid');
});

test('executables are installed with mode 0o700',{skip:process.platform==='win32'&&'POSIX file modes'},async()=>{
 const plan=buildRuntimeCorePlan({payload:nativePayload(linuxWithSandbox),userHome:newHome(),safeFs,runtime:linuxRuntime});
 await publishRuntimeCore(plan,{safeFs});
 assert.equal(fs.statSync(path.join(plan.root,'native/linux-x64-gnu/arc-sandbox')).mode&0o777,0o700);
 assert.equal(fs.statSync(path.join(plan.root,'native/index.json')).mode&0o777,0o600);
});

function seedLease(home,dispatchId){
 const dir=dispatchDirectory(home),time=new Date().toISOString();fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,dispatchId+'.json'),JSON.stringify({
  version:2,dispatchId,workflowId:'wf-1',taskId:dispatchId,requestId:dispatchId,role:'arc_tester',route:'bridge',hostPlatform:'claude',targetPlatform:'codex',
  executionEnvironment:'claude-cli',revision:'rev-1',profileHash:'sha256:'+'a'.repeat(64),argsDigest:null,state:'reserved',supervisor:null,child:null,sessionId:null,
  timeoutMinutes:60,claims:null,reasons:[],allowedPaths:[],resultPath:null,segment:0,nativeAgentId:null,createdAt:time,updatedAt:time}));
}

test('install publishes full core with valid core.json and home keeps only the entry shim',async()=>{
 const userHome=newHome(),{result}=await install(current,userHome,'codex');
 assert.equal(result.code,0);
 const root=runtimeCoreRoot(userHome),payloadRoot=path.join(current,'shared/skill/runtime');
 const expected=new Set([...walk(payloadRoot).map(([rel])=>rel),'core.json']);
 assert.deepEqual(new Set(walk(root).map(([rel])=>rel)),expected);
 const core=readRuntimeCore(userHome),versions=await cooperativeVersions();
 assert.equal(core.state,'ready');assert.equal(core.manifest.runtimeHash,versions.runtimeHash);assert.equal(core.manifest.policyHash,versions.policyHash);
 assert.equal(core.manifest.packageVersion,JSON.parse(fs.readFileSync(path.join(current,'package.json'),'utf8')).version);
 assert.equal(fs.statSync(root).mode&0o777,0o700);
 const homeRuntime=path.join(homeOf(userHome,'codex'),'skills/arc/runtime');
 assert.deepEqual(fs.readdirSync(homeRuntime),['cli.mjs']);
 assert.deepEqual(fs.readFileSync(path.join(homeRuntime,'cli.mjs')),renderRuntimeEntry(userHome));
});

test('unchanged core keeps directory identity',async()=>{
 const userHome=newHome();await install(current,userHome,'codex');
 const root=runtimeCoreRoot(userHome),ino=fs.statSync(root).ino;
 const second=await install(current,userHome,'claude');assert.equal(second.result.code,0);
 assert.equal(fs.statSync(root).ino,ino);
 const corePlan=buildRuntimeCorePlan({payload:verifyPayload({packageRoot:current,safeFs}),userHome,safeFs});
 assert.equal(corePlan.unchanged,true);
 assert.deepEqual(await publishRuntimeCore(corePlan,{safeFs,leaseHomes:[]}),{status:'unchanged'});
 assert.equal(fs.statSync(root).ino,ino);
});

test('packageVersion-only change is not unchanged',async()=>{
 const userHome=newHome();await install(older,userHome,'codex');
 const payload=verifyPayload({packageRoot:newer,safeFs}),corePlan=buildRuntimeCorePlan({payload,userHome,safeFs});
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.1');
 assert.equal(corePlan.manifest.runtimeHash,readRuntimeCore(userHome).manifest.runtimeHash);
 assert.equal(corePlan.unchanged,false);
 assert.equal((await publishRuntimeCore(corePlan,{safeFs,leaseHomes:[]})).status,'published');
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.2');
 assert.equal(JSON.parse(fs.readFileSync(path.join(runtimeCoreRoot(userHome),'core.json'),'utf8')).packageVersion,'0.0.2');
});

test('active lease blocks core change and leaves homes and core untouched',async()=>{
 const userHome=newHome();await install(older,userHome,'claude');await install(older,userHome,'codex');
 seedLease(homeOf(userHome,'codex'),'busy-1');
 const homes=['claude','codex'].map(platform=>homeOf(userHome,platform)),root=runtimeCoreRoot(userHome);
 const before={homes:homes.map(home=>walk(home)),core:walk(root),ino:fs.statSync(root).ino};
 const ctx=context(newer,userHome),prepared=await prepareOperation(ctx,{kind:'install',target:'all',language:'en',skipGlobal:true});
 const result=await executeOperation(ctx,prepared);
 assert.notEqual(result.code,0);
 assert.ok(result.results.length>=2);
 assert.ok(result.results.every(item=>item.status==='failed'&&item.error.code==='ARC_RUNTIME_CORE_BUSY'));
 assert.ok(result.messages.includes('Active bridge dispatches: busy-1'));
 assert.deepEqual({homes:homes.map(home=>walk(home).filter(([rel])=>!rel.startsWith('arc-role-dispatch/'))),core:walk(root),ino:fs.statSync(root).ino},{homes:before.homes.map(entries=>entries.filter(([rel])=>!rel.startsWith('arc-role-dispatch/'))),core:before.core,ino:before.ino});
});

test('mixed version single-target install expands to other installed homes',async()=>{
 const userHome=newHome();await install(older,userHome,'claude');await install(older,userHome,'codex');
 const codexSkill=path.join(homeOf(userHome,'codex'),'skills/arc');
 const settings=['settings.toml','models.toml','limits.toml'].map(name=>[name,fs.readFileSync(path.join(codexSkill,name))]);
 const ctx=context(newer,userHome),prepared=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true});
 assert.deepEqual(prepared.runtimeCoreExpansion,{fromVersion:'0.0.1',toVersion:'0.0.2',platforms:['codex']});
 assert.deepEqual(prepared.plans.map(plan=>plan.target.platform),['claude','codex']);
 assert.ok(prepared.plans[0].summary.includes('Shared ARC runtime 0.0.1 → 0.0.2: also updating codex with their current settings'));
 validatePlanSet(prepared.plans);
 const result=await executeOperation(ctx,prepared);
 assert.equal(result.code,0);
 for(const [name,bytes] of settings)assert.deepEqual(fs.readFileSync(path.join(codexSkill,name)),bytes,name);
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.2');
 // Same version: nothing to expand.
 const again=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true});
 assert.equal(again.runtimeCoreExpansion,undefined);assert.deepEqual(again.plans.map(plan=>plan.target.platform),['claude']);
 const corePlan=buildRuntimeCorePlan({payload:verifyPayload({packageRoot:newer,safeFs}),userHome,safeFs});
 assert.deepEqual(runtimeCoreExpansion({corePlan,plannedHomes:[],installedHomes:['/x']}),{expandedHomes:[]});
});

test('mixed version install skips an incomplete expanded home with a warning and still repairs it separately',async()=>{
 const userHome=newHome();await install(older,userHome,'claude');await install(older,userHome,'codex');
 const codexSkill=path.join(homeOf(userHome,'codex'),'skills/arc');fs.rmSync(path.join(codexSkill,'models.toml'));
 const ctx=context(newer,userHome),prepared=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true});
 assert.deepEqual(prepared.plans.map(plan=>plan.target.platform),['claude']);
 assert.equal(prepared.runtimeCoreExpansion,undefined);
 assert.ok(prepared.plans[0].summary.includes(`codex home skipped: Invalid installed ARC settings at ${homeOf(userHome,'codex')}: Incomplete ARC installation: missing models.toml at ${homeOf(userHome,'codex')}; install it separately`),prepared.plans[0].summary.join('\n'));
 assert.equal((await executeOperation(ctx,prepared)).code,0);
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.2');
 // Installing the broken home itself repairs it; the healthy home is expanded as before.
 const other=newHome();await install(older,other,'claude');await install(older,other,'codex');
 fs.rmSync(path.join(homeOf(other,'codex'),'skills/arc/models.toml'));
 const ctx2=context(newer,other),fix=await prepareOperation(ctx2,{kind:'install',target:'codex',language:'en',skipGlobal:true});
 assert.deepEqual(fix.runtimeCoreExpansion,{fromVersion:'0.0.1',toVersion:'0.0.2',platforms:['claude']});
 assert.equal((await executeOperation(ctx2,fix)).code,0);
 assert.ok(fs.existsSync(path.join(homeOf(other,'codex'),'skills/arc/models.toml')));
});

test('core cleanup failure after publication still installs the homes and reports residuals',async()=>{
 const userHome=newHome();await install(older,userHome,'claude');
 const ctx={...context(newer,userHome),hooks:{fault(event){if(event.phase==='before-cleanup-item'&&event.plan?.root)throw Error('core cleanup blocked');}}};
 const prepared=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true}),result=await executeOperation(ctx,prepared);
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.2');
 assert.equal(result.results[0].status,'installed');assert.equal(result.results[0].error,null);
 assert.ok(result.results[0].residualPaths.length>0);assert.equal(result.code,0);
});

test('home failure after core replacement reports the replaced core and its version',async()=>{
 const userHome=newHome();await install(older,userHome,'claude');
 const ctx={...context(newer,userHome),hooks:{fault(event){if(event.phase==='after-publish'&&event.plan?.target?.platform==='claude')throw Error('home publish failed');}}};
 const prepared=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true}),result=await executeOperation(ctx,prepared);
 assert.notEqual(result.code,0);
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.2');
 assert.deepEqual(result.runtimeCore,{replaced:true,version:'0.0.2'});
 assert.ok(result.messages.some(line=>/Shared ARC runtime was replaced with 0\.0\.2/.test(line)),JSON.stringify(result.messages));
});

test('legacy-only homes trigger expansion with fromVersion legacy',async()=>{
 const userHome=newHome();await install(older,userHome,'codex');
 // Turn the codex home into a legacy full copy and drop the core.
 const legacyRuntime=path.join(homeOf(userHome,'codex'),'skills/arc/runtime');
 fs.rmSync(legacyRuntime,{recursive:true});fs.cpSync(path.join(older,'shared/skill/runtime'),legacyRuntime,{recursive:true});
 fs.rmSync(runtimeCoreRoot(userHome),{recursive:true});
 const ctx=context(current,userHome),prepared=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true});
 assert.equal(prepared.runtimeCoreExpansion.fromVersion,'legacy');assert.deepEqual(prepared.runtimeCoreExpansion.platforms,['codex']);
 const result=await executeOperation(ctx,prepared);assert.equal(result.code,0);
 assert.deepEqual(fs.readdirSync(legacyRuntime),['cli.mjs']);assert.equal(readRuntimeCore(userHome).state,'ready');
});

test('last home uninstall removes core; remaining home keeps it',async()=>{
 const userHome=newHome();await install(current,userHome,'claude');await install(current,userHome,'codex');
 const uninstall=async target=>{const ctx=context(current,userHome);return executeOperation(ctx,await prepareOperation(ctx,{kind:'uninstall',target,removeCli:false,skipGlobal:true}));};
 assert.equal((await uninstall('codex')).code,0);
 assert.equal(readRuntimeCore(userHome).state,'ready');
 assert.equal((await uninstall('claude')).code,0);
 assert.equal(readRuntimeCore(userHome).state,'missing');assert.equal(fs.existsSync(runtimeCoreRoot(userHome)),false);
 assert.deepEqual(removeRuntimeCoreIfUnused({userHome,safeFs,installedHomes:[]}),{status:'absent'});
});

test('manifest mismatch across plans fails every result',async()=>{
 const userHome=newHome(),plans=[['claude',older],['codex',newer]].map(([platform,packageRoot])=>buildInstallPlan({payload:verifyPayload({packageRoot,safeFs}),target:resolveTarget(platform,{userHome,env:{},cwd:userHome}),language:'en',skipGlobal:true,safeFs}));
 const result=await installTargets(plans,{safeFs});
 assert.deepEqual(result.results.map(item=>item.status),['failed','failed']);
 assert.equal(fs.existsSync(runtimeCoreRoot(userHome)),false);
 assert.equal(fs.existsSync(path.join(homeOf(userHome,'claude'),'skills/arc')),false);
});

test('invalid core is detected when a recorded file changes or an unlisted module appears',async()=>{
 const userHome=newHome();await install(current,userHome,'codex');
 const root=runtimeCoreRoot(userHome);assert.equal(readRuntimeCore(userHome).state,'ready');
 fs.writeFileSync(path.join(root,'extra.mjs'),'export {};\n');assert.equal(readRuntimeCore(userHome).state,'invalid');
 fs.rmSync(path.join(root,'extra.mjs'));fs.appendFileSync(path.join(root,'command.mjs'),'\n// drift\n');assert.equal(readRuntimeCore(userHome).state,'invalid');
});

test('composite mode: expanded participant homes install after a non-participating home with a new core',async t=>{
 const {compositeContext}=await import('./fixtures/install-mode.mjs'),{createPlatformRegistry,DEFAULT_PLATFORM_REGISTRY}=await import('../../lib/runtime/platform-registry.mjs'),{createInstallerRegistry,DEFAULT_INSTALLER_REGISTRY}=await import('../../lib/platforms/index.mjs');
 const {loadStaticModelCatalog}=await import('../../lib/models/static-catalog.mjs'),{ROUTING_ROLES}=await import('../../lib/runtime/role-routing-config.mjs');
 const runtimePlatforms=createPlatformRegistry(DEFAULT_PLATFORM_REGISTRY.platforms.map(descriptor=>({...descriptor,...(descriptor.id==='gemini'?{capabilities:{...descriptor.capabilities,...Object.fromEntries(['install','nativeProfile','catalog','standalone','bridge','compositeRole','compositeHost'].map(key=>[key,{state:'verified'}]))}}:{})})));
 const platforms=createInstallerRegistry({runtime:runtimePlatforms,descriptors:runtimePlatforms.platforms.map(runtime=>({...DEFAULT_INSTALLER_REGISTRY.getPlatform(runtime.id),runtime}))});
 const ctx={...await compositeContext(t),runtimePlatforms,platforms,mcp:{ensure:async()=>({status:'ok',registrations:{},rows:[]})}};
 ctx.env.HOME=ctx.userHome;ctx.env.TMPDIR=process.env.TMPDIR;
 fs.writeFileSync(path.join(ctx.userHome,'bin/gemini'),'#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.68.0; fi\n',{mode:0o755});
 const run=async options=>executeOperation(ctx,await prepareOperation(ctx,options));
 assert.equal((await run({kind:'install',target:'all',language:'en'})).code,0);
 const ids=['codex','gemini'],pairs={};for(const id of ids)pairs[id]=(await loadStaticModelCatalog(id,ctx)).catalog.pairs[0];
 const config={revision:'core-expansion',platforms:ids,roles:Object.fromEntries(ROUTING_ROLES.map((role,index)=>[role,{platform:ids[index%2],...pairs[ids[index%2]]}]))};
 assert.equal((await run({kind:'install',target:'composite',platforms:ids,config})).code,0);
 const coreFile=path.join(runtimeCoreRoot(ctx.userHome),'core.json'),core=JSON.parse(fs.readFileSync(coreFile,'utf8'));
 fs.writeFileSync(coreFile,JSON.stringify({...core,packageVersion:'0.0.1'},null,2)+'\n');
 const prepared=await prepareOperation(ctx,{kind:'install',target:'claude',language:'en',skipGlobal:true});
 assert.ok(['codex','gemini'].every(id=>prepared.runtimeCoreExpansion.platforms.includes(id)));
 const result=await executeOperation(ctx,prepared);
 assert.equal(result.code,0,JSON.stringify(result.results.map(item=>[item.platform,item.status,item.error?.message])));
});

async function geminiCompositeContext(t){
 const {compositeContext}=await import('./fixtures/install-mode.mjs'),{createPlatformRegistry,DEFAULT_PLATFORM_REGISTRY}=await import('../../lib/runtime/platform-registry.mjs'),{createInstallerRegistry,DEFAULT_INSTALLER_REGISTRY}=await import('../../lib/platforms/index.mjs');
 const runtimePlatforms=createPlatformRegistry(DEFAULT_PLATFORM_REGISTRY.platforms.map(descriptor=>({...descriptor,...(descriptor.id==='gemini'?{capabilities:{...descriptor.capabilities,...Object.fromEntries(['install','nativeProfile','catalog','standalone','bridge','compositeRole','compositeHost'].map(key=>[key,{state:'verified'}]))}}:{})})));
 const platforms=createInstallerRegistry({runtime:runtimePlatforms,descriptors:runtimePlatforms.platforms.map(runtime=>({...DEFAULT_INSTALLER_REGISTRY.getPlatform(runtime.id),runtime}))});
 const ctx={...await compositeContext(t),runtimePlatforms,platforms,mcp:{ensure:async()=>({status:'ok',registrations:{},rows:[]})}};
 ctx.env.HOME=ctx.userHome;ctx.env.TMPDIR=process.env.TMPDIR;
 fs.writeFileSync(path.join(ctx.userHome,'bin/gemini'),'#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.68.0; fi\n',{mode:0o755});
 return ctx;
}
for(const withGeminiStandalone of [false,true])test(`composite mode: a new participant home joins together with a core replacement (gemini ${withGeminiStandalone?'standalone present':'home absent'})`,async t=>{
 const {loadStaticModelCatalog}=await import('../../lib/models/static-catalog.mjs'),{ROUTING_ROLES}=await import('../../lib/runtime/role-routing-config.mjs'),{currentInstallState}=await import('../../lib/management/operations.mjs');
 const ctx=await geminiCompositeContext(t),run=async options=>executeOperation(ctx,await prepareOperation(ctx,options));
 for(const target of withGeminiStandalone?['claude','codex','gemini']:['claude','codex'])assert.equal((await run({kind:'install',target,language:'en',skipGlobal:true})).code,0,target);
 assert.equal(fs.existsSync(path.join(homeOf(ctx.userHome,'gemini'),'skills/arc')),withGeminiStandalone);
 const ids=['claude','codex'],pairs={};for(const id of ['claude','codex','gemini'])pairs[id]=(await loadStaticModelCatalog(id,ctx)).catalog.pairs[0];
 assert.equal((await run({kind:'install',target:'composite',platforms:ids,config:{revision:'core-join-pair',platforms:ids,roles:Object.fromEntries(ROUTING_ROLES.map((role,index)=>[role,{platform:ids[index%2],...pairs[ids[index%2]]}]))}})).code,0);
 const coreFile=path.join(runtimeCoreRoot(ctx.userHome),'core.json'),core=JSON.parse(fs.readFileSync(coreFile,'utf8'));
 fs.writeFileSync(coreFile,JSON.stringify({...core,packageVersion:'0.0.1'},null,2)+'\n');
 const all=['claude','codex','gemini'],config={revision:'core-join-three',platforms:all,roles:Object.fromEntries(ROUTING_ROLES.map((role,index)=>[role,{platform:all[index%3],...pairs[all[index%3]]}]))};
 const result=await run({kind:'install',target:'composite',platforms:all,config});
 assert.equal(result.code,0,JSON.stringify([result.error?.message,result.results?.map(item=>[item.platform,item.status,item.error?.message])]));
 assert.equal(result.activation,'published');
 assert.deepEqual(result.results.map(item=>item.status),['installed','installed','installed']);
 assert.deepEqual(currentInstallState(ctx),{mode:'composite',platforms:all,anchor:'claude'});
 const activeConfigPath=path.join(homeOf(ctx.userHome,'claude'),'arc-role-platform-routing.json');
 for(const id of all)assert.equal(JSON.parse(fs.readFileSync(path.join(homeOf(ctx.userHome,id),'arc-role-platform-routing.prepared.json'),'utf8')).activeConfigPath,activeConfigPath,id);
 assert.deepEqual(fs.readdirSync(path.join(homeOf(ctx.userHome,'gemini'),'skills/arc/runtime')),['cli.mjs']);
 const ready=readRuntimeCore(ctx.userHome);assert.equal(ready.state,'ready');
 assert.equal(ready.manifest.packageVersion,JSON.parse(fs.readFileSync(path.join(ctx.packageRoot,'package.json'),'utf8')).version);
});

test('an open pair blocks core replacement',async()=>{
 const userHome=newHome();await install(older,userHome,'codex');
 const payload=verifyPayload({packageRoot:newer,safeFs}),plan=buildRuntimeCorePlan({payload,userHome,safeFs});
 await createPairRecord(userHome,pairRecord());
 await assert.rejects(publishRuntimeCore(plan,{safeFs}),error=>{
  assert.equal(error.code,'ARC_RUNTIME_CORE_BUSY');
  assert.deepEqual(error.openPairs,['pair-0123456789ab']);
  return true;
 });
 assert.equal(readRuntimeCore(userHome).manifest.packageVersion,'0.0.1');
});

test('full removal deletes ended pairs and keeps open ones',async()=>{
 for(const hasCore of [true,false])for(const live of [true,false]){
  const userHome=newHome();
  if(hasCore)assert.equal((await install(current,userHome,'codex')).result.code,0);
  await createPairRecord(userHome,pairRecord(live?{}:{state:'passed',endReason:'verified'}));
  const pairs=path.join(userHome,'.arc','pairs');
  const result=removeRuntimeCoreIfUnused({userHome,safeFs,installedHomes:[]});
  assert.equal(fs.existsSync(runtimeCoreRoot(userHome)),false);
  assert.equal(fs.existsSync(pairs),live);
  assert.equal((result.residualPaths??[]).includes(pairs),live);
 }
});
