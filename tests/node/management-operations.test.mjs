import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {readAgentTemplate} from './fixtures/agent-source.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';import {loadNative} from '../../lib/safe-fs/native.mjs';import {referenceFixture} from './fixtures/fake-git.mjs';
import {staticPackageFixture,refreshManifest,sourceRoot} from './fixtures/static-references.mjs';import {verifyPayload} from '../../lib/installer/manifest.mjs';
import {compositeContext,mixedConfig,standalone} from './fixtures/install-mode.mjs';
const api=await import('../../lib/management/operations.mjs').catch(()=>({}));const native=loadNative({artifactDirectory:'build/native'}),safeFs={openRoot:p=>openRoot(p,{native})};
function context(t){const userHome=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-management-')));t.after(()=>fs.rmSync(userHome,{recursive:true,force:true}));return{packageRoot:staticPackageFixture(t),userHome,cwd:userHome,env:{},safeFs,acquisition:async()=>assert.fail('automatic acquisition must not run')};}

const fullAutoSettings='version = 2\nlanguage = "ko"\nrun_mode = "full-auto"\n';
const supervisedSettings='version = 1\nlanguage = "en"\n';
for(const explicit of [false,true])test(explicit?'composite explicit runMode applies to all':'composite preserves per-platform runMode',async t=>{
 const ctx=await compositeContext(t);
 await standalone(ctx);
 fs.writeFileSync(path.join(ctx.userHome,'.claude/skills/arc/settings.toml'),fullAutoSettings);
 const prepared=await api.prepareCompositeOperation(ctx,{
  kind:'install',config:await mixedConfig('run-mode'),settings:explicit?{runMode:'full-auto'}:{},
 });
 assert.deepEqual(prepared.plans.map(({target,runMode})=>[target.platform,runMode]),[
  ['claude','full-auto'],['codex',explicit?'full-auto':'supervised'],
 ]);
 assert.deepEqual(prepared.plans.map(plan=>plan.generated.skill.get('settings.toml').toString('utf8')),[
  fullAutoSettings,explicit?'version = 2\nlanguage = "en"\nrun_mode = "full-auto"\n':supervisedSettings,
 ]);
});

for(const explicit of [true,false])test(explicit?'standalone passes runMode':'standalone preserves existing runMode when omitted',async t=>{
 const ctx=context(t),options={kind:'install',target:'codex',language:'ko'};
 if(explicit){
  options.runMode='full-auto';
 }else{
  const installed=await api.executeOperation(ctx,await api.prepareOperation(ctx,options));
  assert.equal(installed.code,0);
  fs.writeFileSync(path.join(ctx.userHome,'.codex/skills/arc/settings.toml'),fullAutoSettings);
 }
 const {plans:[plan]}=await api.prepareOperation(ctx,options);
 assert.equal(plan.runMode,'full-auto');
 assert.equal(plan.generated.skill.get('settings.toml').toString('utf8'),fullAutoSettings);
});
test('preparation performs no acquisition or writes and execution rejects the saved stale snapshot',async t=>{assert.equal(typeof api.prepareOperation,'function');const ctx=context(t);let acquisitions=0;ctx.acquisition=async()=>{acquisitions++;throw Error('must not acquire');};const prepared=await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'ko',maxConcurrentSubagents:2});assert.equal(acquisitions,0);assert.deepEqual(fs.readdirSync(ctx.userHome),[]);fs.mkdirSync(ctx.userHome+'/.codex');const result=await api.executeOperation(ctx,prepared);assert.equal(result.code,1);assert.equal(result.exitSession,false);assert.equal(acquisitions,0);});
test('preset no-op retains settings and partial transaction failure retains first success',async t=>{assert.equal(typeof api.prepareOperation,'function');const ctx=context(t),prepared=await api.prepareOperation(ctx,{kind:'install',target:'all',language:'ko',maxConcurrentSubagents:2});ctx.hooks={fault(event){if(event.phase==='before-prepare'&&event.plan.target.platform==='codex')throw Error('second target failed');}};const result=await api.executeOperation(ctx,prepared);assert.equal(result.code,1);assert.deepEqual(result.results.map(x=>x.status),['installed','failed','not-started','not-started']);delete ctx.hooks;const next=await api.prepareOperation(ctx,{kind:'preset',target:'claude',preset:'balanced'});const unchanged=await api.executeOperation(ctx,next);assert.equal(unchanged.code,0);assert.equal(unchanged.results[0].status,'unchanged');assert.match(fs.readFileSync(ctx.userHome+'/.claude/skills/arc/settings.toml','utf8'),/ko/);});
test('management static install never collects or disposes upstream references',async t=>{const ctx=context(t);let collected=0,disposed=0;ctx.acquisition=async()=>{collected++;return{references:referenceFixture(),dispose:async()=>{disposed++;}};};const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}));assert.equal(result.code,0);assert.equal(collected,0);assert.equal(disposed,0);assert.deepEqual(result.results[0].residualPaths,[]);});
test('source auto install excludes a regular worktree-local wrapper from verified files and installed trees',async t=>{const ctx=context(t),wrapper='scripts/update-skills.sh';fs.writeFileSync(ctx.packageRoot+'/.git','gitdir: /unfollowed/worktree/metadata\n');fs.writeFileSync(ctx.packageRoot+'/'+wrapper,'#!/bin/sh\nexit 99\n');refreshManifest(ctx.packageRoot);const before=fs.readFileSync(ctx.packageRoot+'/'+wrapper),payload=verifyPayload(ctx);assert.equal(payload.files.has(wrapper),false);const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}));assert.equal(result.code,0);const installed=ctx.userHome+'/.codex/skills/arc';assert.deepEqual(fs.readFileSync(installed+'/references/superpowers/brainstorming.md'),payload.files.get('shared/skill/references/superpowers/brainstorming.md'));assert.equal(fs.existsSync(installed+'/'+wrapper),false);assert.deepEqual(fs.readFileSync(ctx.packageRoot+'/'+wrapper),before);});
test('prepared update preserves distinct target settings and rejects changed state without acquisition',async t=>{const ctx=context(t);for(const [target,language,maxConcurrentSubagents]of [['codex','ko',2],['claude','en',4]]){assert.equal((await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target,language,maxConcurrentSubagents}))).code,0);}ctx.inspectNpmContext=async()=>({kind:'npx'});ctx.resolveLatest=async()=>({version:'1.0.0'});const prepared=await api.prepareOperation(ctx,{kind:'update'});assert.deepEqual(prepared.state.targets.map(p=>[p.target.platform,p.language,p.modelConfig.version,p.limits.max_concurrent_subagents]),[['claude','en',5,4],['codex','ko',5,2]]);ctx.runNpxUpgrade=async()=>assert.fail('stale state must not mutate');fs.appendFileSync(ctx.userHome+'/.codex/skills/arc/settings.toml','\n# changed after preview\n');const result=await api.executeOperation(ctx,prepared);assert.notEqual(result.code,0);assert.equal(result.exitSession,false);});
test('explicit concurrency selection resolves existing native drift',async t=>{const ctx=context(t);await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en',maxConcurrentSubagents:2}));fs.writeFileSync(ctx.userHome+'/.codex/config.toml','[agents]\nmax_concurrent_threads_per_session = 9\n');await assert.rejects(api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}),/explicitly select/);const prepared=await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en',maxConcurrentSubagents:3});assert.equal(prepared.plans[0].limits.max_concurrent_subagents,3);});
test('CLI selection previews are revalidated instead of silently refreshed',async t=>{const ctx=context(t);await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}));const{resolveTarget}=await import('../../lib/installer/targets.mjs'),{previewLimits,previewLanguage}=await import('../../lib/installer/plan.mjs'),target=resolveTarget('codex',ctx),selections=[{target,preview:previewLimits({target,safeFs}),languagePreview:previewLanguage({target,safeFs})}];fs.appendFileSync(target.home+'/skills/arc/limits.toml','\n# edit during prompt\n');await assert.rejects(api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'},{selections}),{code:'ARC_INSTALL_DRIFT'});});

test('uninstall removes all selected harnesses before the verified global CLI and preserves unselected files',async t=>{const ctx=context(t);await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'all',language:'en'}));fs.writeFileSync(ctx.userHome+'/.codex/user','keep');let removed=0;ctx.inspectGlobalArc=async()=>({kind:'global',packageRoot:'/verified',npmCli:'/npm',prefix:'/prefix',packageToken:'token'});ctx.uninstallGlobal=async({context})=>{assert.equal(context.packageRoot,'/verified');assert.equal(fs.existsSync(ctx.userHome+'/.codex/skills/arc'),false);assert.equal(fs.existsSync(ctx.userHome+'/.claude/skills/arc'),true);removed++;return{packageStatus:'removed',code:0,started:true};};const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'uninstall',target:'codex'}));assert.equal(result.code,0);assert.equal(removed,1);assert.equal(result.cli.status,'removed');assert.equal(result.exitSession,true);assert.equal(fs.readFileSync(ctx.userHome+'/.codex/user','utf8'),'keep');});
test('uninstall failure, cleanup error or interruption skips CLI removal and retains partial harness results',async t=>{for(const mode of ['drift','cleanup','abort','later']){const ctx=context(t);await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'all',language:'en'}));ctx.inspectGlobalArc=async()=>({kind:'absent'});ctx.uninstallGlobal=async()=>assert.fail('must skip CLI removal');const prepared=await api.prepareOperation(ctx,{kind:'uninstall',target:'all'});if(mode==='drift')fs.appendFileSync(ctx.userHome+'/.claude/skills/arc/settings.toml','\n# drift');if(mode==='abort'){const controller=new AbortController();controller.abort();ctx.signal=controller.signal;}if(mode==='later')ctx.hooks={fault(event){if(event.phase==='before-prepare'&&event.plan.target.platform==='codex')throw Error('later target failure');}};let injected=false;if(mode==='cleanup')ctx.hooks={fault(event){if(event.phase.includes('cleanup')){injected=true;throw Error('cleanup fixture');}}};const result=await api.executeOperation(ctx,prepared);assert.notEqual(result.code,0);assert.equal(result.cli.status,'skipped');assert.equal(result.exitSession,false);assert.equal(result.results.length,4);if(mode==='cleanup'){assert.equal(injected,true);assert.ok(result.results[0].residualPaths.length>0);}if(mode==='later')assert.deepEqual(result.results.map(item=>item.status),['uninstalled','failed','not-started','not-started']);}});
test('global identity validation failure blocks harness changes before uninstall',async t=>{const ctx=context(t);await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}));ctx.inspectGlobalArc=async()=>{throw Error('identity mismatch');};await assert.rejects(api.prepareOperation(ctx,{kind:'uninstall',target:'codex'}),/identity mismatch/);assert.equal(fs.existsSync(ctx.userHome+'/.codex/skills/arc'),true);});
test('global context drift after preparation blocks harness removal',async t=>{const ctx=context(t);await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}));ctx.inspectGlobalArc=async()=>({kind:'global',prefix:'/before'});const prepared=await api.prepareOperation(ctx,{kind:'uninstall',target:'codex'});ctx.inspectGlobalArc=async()=>({kind:'global',prefix:'/after'});ctx.uninstallGlobal=async()=>assert.fail('must not mutate');const result=await api.executeOperation(ctx,prepared);assert.notEqual(result.code,0);assert.equal(result.cli.status,'skipped');assert.equal(fs.existsSync(ctx.userHome+'/.codex/skills/arc'),true);});

test('all selected removals complete before CLI failure and keep their successful results',async t=>{const ctx=context(t);assert.equal((await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'all',language:'en'}))).code,0);ctx.inspectGlobalArc=async()=>({kind:'global',prefix:'/fixture'});ctx.uninstallGlobal=async()=>{for(const platform of ['codex','claude','gemini','grok'])assert.equal(fs.existsSync(ctx.userHome+'/.'+platform+'/skills/arc'),false);return{packageStatus:'failed',code:7,started:true,stdout:'npm output',stderr:'npm failed',error:Error('fixture npm failure')};};const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'uninstall',target:'all'}));assert.deepEqual(result.results.map(item=>item.status),['uninstalled','uninstalled','uninstalled','uninstalled']);assert.equal(result.cli.status,'failed');assert.equal(result.code,7);assert.equal(result.exitSession,true);assert.equal(result.stdout,'npm output');});

const currentWrapper=sourceRoot+'/scripts/update-skills.sh';
test('source auto install excludes the current worktree local wrapper',async t=>{
 assert.ok(fs.existsSync(currentWrapper),'required local updater is missing');
 assert.ok(fs.lstatSync(currentWrapper).isFile());
 const userHome=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc actual source install ')));
 t.after(()=>fs.rmSync(userHome,{recursive:true,force:true}));
 const ctx={packageRoot:sourceRoot,userHome,cwd:userHome,env:{},safeFs,acquisition:async()=>assert.fail('automatic acquisition must not run')};
 const wrapper=fs.readFileSync(currentWrapper),manifest=fs.readFileSync(sourceRoot+'/MANIFEST.sha256'),payload=verifyPayload(ctx);
 assert.equal(payload.files.has('scripts/update-skills.sh'),false);
 const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}));
 assert.equal(result.code,0);assert.equal(result.results[0].status,'installed');
 const installed=userHome+'/.codex/skills/arc';
 assert.deepEqual(fs.readFileSync(installed+'/references/superpowers/brainstorming.md'),payload.files.get('shared/skill/references/superpowers/brainstorming.md'));
 assert.equal(fs.existsSync(installed+'/scripts/update-skills.sh'),false);
 assert.deepEqual(fs.readFileSync(currentWrapper),wrapper);assert.deepEqual(fs.readFileSync(sourceRoot+'/MANIFEST.sha256'),manifest);
 assert.deepEqual(verifyPayload(ctx).files,payload.files);
});

for(const platform of ['codex','claude'])test(platform+' Settings removes only its ARC settings and never inspects CLI',async t=>{const ctx=context(t);assert.equal((await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'all',language:'en'}))).code,0);const opposite=platform==='codex'?'claude':'codex',shell='mine\n# >>> arc completion >>>\nkeep\n# <<< arc completion <<<\n';fs.writeFileSync(ctx.userHome+'/.zshrc',shell);const native=platform==='codex'?'/config.toml':'/settings.json',nativeBytes=fs.readFileSync(ctx.userHome+'/.'+platform+native);const otherBytes=fs.readFileSync(ctx.userHome+'/.'+opposite+'/skills/arc/settings.toml');ctx.inspectGlobalArc=async()=>assert.fail('Settings must not inspect CLI');ctx.uninstallGlobal=async()=>assert.fail('Settings must preserve CLI');const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'uninstall',target:platform,removeCli:false}));assert.equal(result.code,0);assert.equal(result.exitSession,false);assert.equal(result.cli,undefined);assert.equal(fs.existsSync(ctx.userHome+'/.'+platform+'/skills/arc'),false);assert.deepEqual(fs.readFileSync(ctx.userHome+'/.'+platform+native),nativeBytes);assert.deepEqual(fs.readFileSync(ctx.userHome+'/.'+opposite+'/skills/arc/settings.toml'),otherBytes);assert.equal(fs.readFileSync(ctx.userHome+'/.zshrc','utf8'),shell);const global=platform==='codex'?'/AGENTS.md':'/CLAUDE.md';assert.doesNotMatch(fs.readFileSync(ctx.userHome+'/.'+platform+global,'utf8'),/<!-- arc:begin -->/);});

test('uninstall prepared options normalize omitted CLI removal and preserve explicit false',async t=>{const ctx=context(t);ctx.inspectGlobalArc=async()=>({kind:'absent'});for(const target of ['codex','claude','all']){const legacy=await api.prepareOperation(ctx,{kind:'uninstall',target});assert.equal(legacy.options.removeCli,true,target);const settings=await api.prepareOperation(ctx,{kind:'uninstall',target,removeCli:false});assert.equal(settings.options.removeCli,false,target);}});

test('management prepares and applies Custom roles without exposing context secrets',async t=>{
 const userHome=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-custom-management-')));t.after(()=>fs.rmSync(userHome,{recursive:true,force:true}));
 const arc=userHome+'/.codex/skills/arc',agents=userHome+'/.codex/agents';fs.mkdirSync(arc,{recursive:true});fs.mkdirSync(agents,{recursive:true});fs.copyFileSync('codex/skill/models.toml',arc+'/models.toml');
 for(const role of ['scouter','architect','planner','implementer','tester','reviewer'])fs.writeFileSync(agents+'/arc-'+role+'.toml',readAgentTemplate('codex','arc-'+role+'.toml'));
 const secret='fixture-secret-token',ctx={userHome,cwd:userHome,env:{ANTHROPIC_API_KEY:secret},safeFs},customRoles=Object.fromEntries(['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'].map(role=>[role,{model:'fixture-model',model_reasoning_effort:'high'}])),verifiedCatalog={platform:'codex',pairs:[{model:'fixture-model',effort:'high'}]};
 const prepared=await api.prepareOperation(ctx,{kind:'preset',target:'codex',roles:customRoles,verifiedCatalog});assert.doesNotMatch(JSON.stringify(prepared.options),/fixture-secret-token/);
 const result=await api.executeOperation(ctx,prepared);assert.equal(result.code,0);assert.doesNotMatch(JSON.stringify(result),/fixture-secret-token/);assert.match(fs.readFileSync(arc+'/models.toml','utf8'),/fixture-model/);for(const role of ['scouter','architect','planner','implementer','tester','reviewer'])assert.match(fs.readFileSync(agents+'/arc-'+role+'.toml','utf8'),/fixture-model/);
 await assert.rejects(api.prepareOperation(ctx,{kind:'preset',target:'codex',roles:customRoles,verifiedCatalog:{platform:'codex',pairs:[]}}),/catalog/i);
});
test('active dispatch message is surfaced',async t=>{
 const {installFakeCli}=await import('./role-fixtures.mjs'),{createLease}=await import('../../lib/runtime/role-dispatch-store.mjs');
 const ctx=context(t),bin=ctx.userHome+'/bin';for(const platform of ['codex','claude'])await installFakeCli(t,bin,platform);
 ctx.env={PATH:bin+':/usr/bin:/bin'};
 const now='2026-11-10T00:00:00.000Z',lease={version:1,dispatchId:'active-1',workflowId:'wf-1',taskId:'task-1',requestId:'req-1',role:'arc_planner',route:'bridge',hostPlatform:'claude',executionEnvironment:'claude-cli',revision:'rev-0',profileHash:null,argsDigest:null,state:'running',supervisor:null,child:null,sessionId:null,timeoutMinutes:20,claims:null,reasons:[],allowedPaths:[],resultPath:null,segment:0,nativeAgentId:null,createdAt:now,updatedAt:now};
 await createLease(ctx.userHome+'/.claude',lease);
 const roles=Object.fromEntries(['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'].map(role=>[role,{platform:'codex',model:'gpt-6-astra',effort:'low'}])),config={version:1,revision:'rev-1',roles};
 const result=await api.executeOperation(ctx,await api.prepareCompositeOperation(ctx,{kind:'install',config}));
 assert.equal(result.activation,'held');assert.equal(result.code,1);
 assert.ok(result.messages.includes('Active bridge dispatches: active-1'),JSON.stringify(result.messages));
 assert.equal(fs.existsSync(ctx.userHome+'/.claude/arc-role-platform-routing.json'),false);
});

test('composite settings preparation requires all participating ARC installations',async t=>{
 const ctx=await compositeContext(t);
 await assert.rejects(api.prepareCompositeOperation(ctx,{kind:'preset',config:await mixedConfig('prepare-incomplete')}),{
  message:'All participating ARC installations are required to change composite settings',
 });
});

test('composite preset publication requires all participating ARC installations to remain complete',async t=>{
 const ctx=await compositeContext(t);
 await standalone(ctx);
 const prepared=await api.prepareCompositeOperation(ctx,{kind:'preset',config:await mixedConfig('publish-incomplete')});
 fs.truncateSync(path.join(ctx.userHome,'.codex/skills/arc/SKILL.md'),0);
 const result=await api.executeOperation(ctx,prepared);
 assert.equal(result.code,1);
 assert.equal(result.activation,'held');
 assert.equal(result.error.message,'All participating ARC installations must be complete before publication');
});

test('composite operation results no longer report held / unverified and point to routing-status',async t=>{
 const ctx=context(t),roles=Object.fromEntries(['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'].map(role=>[role,{platform:'codex',model:'gpt-6-astra',effort:'low'}])),config={version:1,revision:'rev-1',roles};
 const {installFakeCli}=await import('./role-fixtures.mjs'),bin=ctx.userHome+'/bin';for(const platform of ['codex','claude'])await installFakeCli(t,bin,platform);ctx.env={PATH:bin+':/usr/bin:/bin'};
 const prepared=await api.prepareCompositeOperation(ctx,{kind:'install',config});
 assert.doesNotMatch(JSON.stringify(prepared.summary),/held and unverified/);
 assert.ok(prepared.summary.includes('Per-role execution support is reported by routing-status.'),JSON.stringify(prepared.summary));
 const result=await api.executeOperation(ctx,prepared);
 assert.doesNotMatch(JSON.stringify(result),/held \/ unverified/);
 assert.match(result.support.reason,/routing-status/);
});

test('composite install publishes with only local auth rechecks despite app-server side files',async t=>{
 const {installFakeCli}=await import('./role-fixtures.mjs');
 const ctx=context(t),bin=path.join(ctx.userHome,'bin'),recordPath=path.join(ctx.userHome,'auth-requests.jsonl');
 ctx.env={PATH:bin+':/usr/bin:/bin'};
 for(const platform of ['codex','claude']) {
  const fake=await installFakeCli(t,bin,platform,platform==='codex'?{replaceAuthOnRefresh:true,sideFileOnStart:true,appServerRecordPath:recordPath}:{});
  ctx.env[fake.envName]=fake.scenarioPath;
 }
 const codexHome=path.join(ctx.userHome,'.codex'),authPath=path.join(codexHome,'auth.json');
 fs.mkdirSync(codexHome);fs.writeFileSync(authPath,'original');
 const original=fs.statSync(authPath).ino;
 const roles=Object.fromEntries(['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'].map(role=>[role,{platform:'codex',model:'gpt-6-astra',effort:'low'}]));
 const prepared=await api.prepareCompositeOperation(ctx,{kind:'install',config:{version:1,revision:'rev-refresh',roles}});
 const refreshed=fs.statSync(authPath).ino;
 assert.notEqual(refreshed,original,'preparation must refresh before snapshots');
 const result=await api.executeCompositeOperation(ctx,prepared);
 assert.equal(result.code,0,JSON.stringify(result));
 assert.equal(result.activation,'published');
 assert.equal(fs.statSync(authPath).ino,refreshed,'execution must preserve the refreshed auth file');
 assert.equal(JSON.parse(fs.readFileSync(path.join(ctx.userHome,'.claude','arc-role-platform-routing.json'),'utf8')).revision,'rev-refresh');
 const records=fs.readFileSync(recordPath,'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(records.filter(x=>x.method==='getAuthStatus').map(x=>x.params),[{includeToken:true,refreshToken:true}]);
 assert.deepEqual(records.filter(x=>x.event).map(x=>x.event),['start','login-status','login-status']);
 assert.equal(fs.readdirSync(codexHome).filter(x=>x.startsWith('logs_2.sqlite-wal.')).length,1);
});

test('full removal names the open pair records it keeps and still succeeds',async t=>{
 const {pairRecord}=await import('./pair-fixtures.mjs'),{createPairRecord}=await import('../../lib/runtime/pair-store.mjs');
 for(const [name,over,kept] of [['open',{},true],['ended',{state:'passed',endReason:'verified'},false],['none',null,false]]){
  const ctx=context(t),pairs=path.join(ctx.userHome,'.arc','pairs');
  assert.equal((await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'install',target:'codex',language:'en'}))).code,0);
  if(over)await createPairRecord(ctx.userHome,pairRecord(over));
  const result=await api.executeOperation(ctx,await api.prepareOperation(ctx,{kind:'uninstall',target:'codex',removeCli:false}));
  assert.equal(result.code,0,name);
  assert.equal(result.results[0].error??null,null,name);
  assert.equal(fs.existsSync(pairs),kept,name);
  assert.equal(result.results[0].residualPaths.includes(pairs),kept,name);
  assert.deepEqual((result.messages??[]).filter(message=>message.includes('Pair records')),kept?[`Pair records kept because a pair is open or its record is incomplete: ${pairs}`]:[],name);
 }
});
