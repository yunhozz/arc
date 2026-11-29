import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {readAgentTemplate} from './fixtures/agent-source.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';import {loadNative} from '../../lib/safe-fs/native.mjs';import {resolveTarget,resolveTargets} from '../../lib/installer/targets.mjs';
import {compositeContext, standalone, publish} from './fixtures/install-mode.mjs';
const api=await import('../../lib/installer/upgrade-state.mjs').catch(()=>({}));const native=loadNative({artifactDirectory:'build/native'}),safeFs={openRoot:p=>openRoot(p,{native})};

test('installed state reports the runMode of each target',t=>{
 const home=fixture(t);
 const claude=seed(home,'claude');
 seed(home,'codex');
 fs.writeFileSync(path.join(claude.home,'skills/arc/settings.toml'),'version = 2\nlanguage = "en"\nrun_mode = "full-auto"\n');
 const state=api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});
 assert.deepEqual(state.targets.map(({target,runMode})=>[target.platform,runMode]),[
  ['claude','full-auto'],['codex','supervised'],
 ]);
});
function fixture(t){const userHome=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-upgrade-state-')));t.after(()=>fs.rmSync(userHome,{recursive:true,force:true}));return userHome;}
function seed(home,platform,env={}){const target=resolveTarget(platform,{userHome:home,env,cwd:home}),arc=target.home+'/skills/arc';fs.mkdirSync(arc,{recursive:true});fs.mkdirSync(target.home+'/agents',{recursive:true});fs.writeFileSync(arc+'/SKILL.md','installed ARC');fs.copyFileSync(platform+'/skill/models.toml',arc+'/models.toml');fs.writeFileSync(arc+'/settings.toml',`version = 1\nlanguage = "${platform==='codex'?'ko':'en'}"\n`);fs.writeFileSync(arc+'/limits.toml','version = 1\nmax_total_subagents = 37\nmax_concurrent_subagents = 3\n');for(const name of target.profileNames)fs.writeFileSync(target.home+'/agents/'+name,'existing profile');return target;}
test('composite state carries participating set',async t=>{const ctx=await compositeContext(t);await standalone(ctx);assert.equal((await publish(ctx)).code,0);const state=api.collectInstalledState(ctx);assert.equal(state.mode,'composite');assert.deepEqual(state.platforms,['claude','codex']);});
test('Codex-only collection skips an unresolved Gemini home outside the participating set',t=>{
 const home=fixture(t);seed(home,'codex');
 const state=api.collectInstalledState({safeFs,userHome:home,env:{GEMINI_CLI_HOME:'/x'},cwd:home});
 assert.equal(state.mode,'standalone');assert.deepEqual(state.targets.map(entry=>entry.target.platform),['codex']);
});
test('composite collection rejects an unresolved participating home',async t=>{
 const ctx=await compositeContext(t);await standalone(ctx);assert.equal((await publish(ctx)).code,0);
 const unresolvedContext={...ctx,env:{...ctx.env,CODEX_HOME:''}};
 assert.deepEqual(resolveTargets(unresolvedContext).unresolved.map(item=>item.platform),['codex']);
 assert.throws(()=>api.collectInstalledState(unresolvedContext),{code:'ARC_TARGET_CONFIGURATION',message:'Mixed routing configuration cannot be verified.'});
});
test('collects only installed platforms with independent settings and opaque snapshot token',t=>{const home=fixture(t);assert.equal(typeof api.collectInstalledState,'function');assert.deepEqual(api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}).targets,[]);seed(home,'codex');let state=api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});assert.deepEqual(state.targets.map(x=>x.target.platform),['codex']);seed(home,'claude');state=api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});assert.deepEqual(state.targets.map(x=>x.language),['en','ko']);assert.deepEqual(state.targets[1].limits,{version:2,max_concurrent_subagents:3});assert.match(state.stateToken,/^[a-f0-9]{64}$/);assert.equal(api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}).stateToken,state.stateToken);fs.appendFileSync(home+'/.codex/agents/arc-implementer.toml','changed');assert.notEqual(api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}).stateToken,state.stateToken);});
test('Claude-only and relative or absolute CODEX_HOME select exact target',t=>{const home=fixture(t);seed(home,'claude');assert.deepEqual(api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}).targets.map(x=>x.target.platform),['claude']);const env={CODEX_HOME:'custom home'};seed(home,'codex',env);for(const value of ['custom home',home+'/custom home'])assert.equal(api.collectInstalledState({safeFs,userHome:home,env:{CODEX_HOME:value},cwd:home}).targets.find(item=>item.target.platform==='codex').target.home,home+'/custom home');assert.throws(()=>api.collectInstalledState({safeFs,userHome:home,env,cwd:undefined}),/cwd|invocation/i);});
for(const damage of ['models','settings','limits','profile','orphan','symlink'])test(`${damage} fails collection before writes`,t=>{const home=fixture(t),target=seed(home,'codex'),arc=target.home+'/skills/arc';if(['models','settings','limits'].includes(damage))fs.writeFileSync(arc+'/'+damage+'.toml','invalid = true');if(damage==='profile')fs.unlinkSync(target.home+'/agents/'+target.profileNames[0]);if(damage==='orphan'){fs.writeFileSync(target.home+'/agents/'+target.profileNames[0],readAgentTemplate('codex',target.profileNames[0]));fs.rmSync(arc,{recursive:true});}if(damage==='symlink'){fs.unlinkSync(arc+'/models.toml');fs.symlinkSync('/outside',arc+'/models.toml');}const before=fs.readdirSync(home);assert.throws(()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}));assert.deepEqual(fs.readdirSync(home),before);assert.equal(fs.existsSync(target.home+'/backups'),false);});
test('ARC directory alone and symlink global destinations fail before writes',t=>{for(const damage of ['directory','native-link','instruction-link']){const home=fixture(t),target=seed(home,'codex');if(damage==='directory'){for(const name of ['SKILL.md','models.toml','settings.toml','limits.toml'])fs.unlinkSync(target.home+'/skills/arc/'+name);}else fs.symlinkSync('/outside',damage==='native-link'?target.runtimeConfigPath:target.instructionPath);assert.throws(()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}));assert.equal(fs.existsSync(target.home+'/backups'),false);}});
test('native and completion changes invalidate state token; malformed markers fail',t=>{const home=fixture(t),target=seed(home,'codex');const collect=()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});const before=collect().stateToken;fs.writeFileSync(target.runtimeConfigPath,'[agents]\nmax_concurrent_threads_per_session = 8\n');assert.notEqual(collect().stateToken,before);const native=collect().stateToken;fs.writeFileSync(home+'/.zshrc','# user setting\n');assert.notEqual(collect().stateToken,native);fs.writeFileSync(home+'/.zshrc','# >>> arc completion >>>\n');assert.throws(collect,/Malformed/);});
test('malformed native configuration produces a target configuration diagnostic',t=>{const home=fixture(t),target=seed(home,'codex');fs.writeFileSync(target.runtimeConfigPath,'[agents');assert.throws(()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}),{code:'ARC_TARGET_CONFIGURATION'});});

for(const platform of ['codex','claude'])test(`${platform} collection ignores unsupported profiles and requires canonical profiles`,t=>{
 const home=fixture(t),target=seed(home,platform),ext=platform==='codex'?'toml':'md',canonical=target.home+'/agents/arc-implementer.'+ext,unknown=target.home+'/agents/arc-unknown.'+ext;
 fs.writeFileSync(unknown,'unmanaged');const collect=()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});
 const entry=collect().targets[0];assert.equal(entry.snapshot.has(unknown),false);assert.ok(entry.snapshot.has(canonical));
 fs.unlinkSync(canonical);assert.throws(collect,/missing profile/);assert.equal(fs.readFileSync(unknown,'utf8'),'unmanaged');
});

for(const platform of ['codex','claude'])for(const kind of ['file','symlink'])test(`${platform} unowned ${kind} without ARC is residual and does not block the other upgrade target`,t=>{
 const home=fixture(t),other=platform==='codex'?'claude':'codex';seed(home,other);
 const target=resolveTarget(platform,{userHome:home,env:{},cwd:home}),filename=target.home+'/agents/'+target.profileNames[0];fs.mkdirSync(path.dirname(filename),{recursive:true});
 if(kind==='file')fs.writeFileSync(filename,'user profile');else fs.symlinkSync(home+'/missing-user-target',filename);
 const state=api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});assert.deepEqual(state.targets.map(entry=>entry.target.platform),[other]);assert.deepEqual(state.residualPaths,[filename]);
 if(kind==='file')assert.equal(fs.readFileSync(filename,'utf8'),'user profile');else assert.equal(fs.readlinkSync(filename),home+'/missing-user-target');
 assert.equal(fs.existsSync(target.home+'/skills/arc'),false);
});

for(const platform of ['codex','claude'])test(`${platform} owned profile without ARC remains incomplete`,t=>{
 const home=fixture(t),target=resolveTarget(platform,{userHome:home,env:{},cwd:home}),name=target.profileNames[0];fs.mkdirSync(target.home+'/agents',{recursive:true});fs.writeFileSync(target.home+'/agents/'+name,readAgentTemplate(platform,name));
 assert.throws(()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}),/Incomplete ARC installation/);
});

test('standalone upgrade accepts five installed profiles', t => {
 const home=fixture(t),target=seed(home,'codex'),architect=path.join(target.home,'agents','arc-architect.toml');
 fs.rmSync(architect,{force:true});
 const {targets}=api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home});
 assert.equal(targets.length,1);
 assert.ok(targets[0].target.profileNames.includes(path.basename(architect)));
});

test('standalone upgrade still rejects another missing profile', t => {
 const home=fixture(t),target=seed(home,'codex');
 fs.unlinkSync(path.join(target.home,'agents','arc-planner.toml'));
 assert.throws(()=>api.collectInstalledState({safeFs,userHome:home,env:{},cwd:home}),
  /Incomplete ARC installation: missing profile/);
});
