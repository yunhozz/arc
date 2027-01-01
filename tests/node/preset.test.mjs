import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {readAgentTemplate} from './fixtures/agent-source.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';import {loadNative} from '../../lib/safe-fs/native.mjs';import {resolveTarget} from '../../lib/installer/targets.mjs';import {loadModelConfig,serializeModelConfig,renderProfiles,resolveModelSettings} from '../../lib/models/index.mjs';
const api=await import('../../lib/installer/preset.mjs').catch(()=>({}));const native=loadNative(),safeFs={openRoot:p=>openRoot(p,{native})};
function fixture(t){const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-preset-')));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));return home;}
function install(home,platform){const target=resolveTarget(platform,{userHome:home,env:{}});fs.mkdirSync(target.home+'/skills/arc',{recursive:true});fs.mkdirSync(target.home+'/agents');const config=loadModelConfig(fs.readFileSync(`${platform}/skill/models.toml`),platform);fs.writeFileSync(target.home+'/skills/arc/models.toml',serializeModelConfig(config));const profiles=new Map(target.profileNames.map(name=>[name,Buffer.from(platform==='codex'?readAgentTemplate(platform,name).toString().replace('developer_instructions = """','developer_instructions = """\nUser body Korean policy'):readAgentTemplate(platform,name).toString()+'\nUser body Korean policy\n')]));for(const[name,bytes]of (platform==='claude'?renderProfiles(profiles,resolveModelSettings(config)):profiles))fs.writeFileSync(target.home+'/agents/'+name,bytes);for(const name of ['settings.toml','limits.toml','SKILL.md'])fs.writeFileSync(target.home+'/skills/arc/'+name,'preserve '+name);return target;}
function selection(target, scenario='smart'){
 const platform=target.platform,field=platform==='codex'?'model_reasoning_effort':'effort';
 const text=fs.readFileSync(new URL(`../fixtures/models-${platform}-v1.toml`,import.meta.url),'utf8').replace('preset = "balanced"',`preset = "${scenario}"`);
 const roles=loadModelConfig(text,platform).roles;if(scenario==='smart')roles.arc_implementer.model='custom-model';
 return {roles,verifiedCatalog:{platform,pairs:Object.values(roles).map(v=>({model:v.model,effort:v[field]}))}};
}
for(const platform of ['codex','claude'])test(`${platform} switches installed custom variant and preserves unrelated bytes`,async t=>{assert.equal(typeof api.buildPresetPlan,'function');const target=install(fixture(t),platform),before=fs.readFileSync(target.home+'/skills/arc/settings.toml');const plan=api.buildPresetPlan({target,...selection(target,'smart'),safeFs});const result=await api.switchPresetTargets([plan],{safeFs});assert.equal(result.results[0].status,'updated');assert.deepEqual(loadModelConfig(fs.readFileSync(target.home+'/skills/arc/models.toml'),platform).roles,selection(target).roles);const implementer=platform==='codex'?'arc-implementer.toml':'arc-implementer.md';const body=fs.readFileSync(target.home+'/agents/'+implementer,'utf8');assert.match(body,/custom-model/);assert.match(body,/User body Korean policy/);assert.deepEqual(fs.readFileSync(target.home+'/skills/arc/settings.toml'),before);assert.equal(api.buildPresetPlan({target,...selection(target,'smart'),safeFs}).specs.length,0);});
test('all preflight blocks writes and second target failure preserves first success',async t=>{
 assert.equal(typeof api.buildPresetPlan,'function');
 const home=fixture(t),targets=['codex','claude'].map(p=>install(home,p));
 const modelPaths=targets.map(target=>target.home+'/skills/arc/models.toml');
 const installedModels=modelPaths.map(file=>fs.readFileSync(file));
 let plans=targets.map(target=>api.buildPresetPlan({target,...selection(target,'smart'),safeFs}));
 fs.appendFileSync(targets[1].home+'/agents/'+targets[1].profileNames[0],'drift');
 let result=await api.switchPresetTargets(plans,{safeFs});
 assert.equal(result.results[0].status,'not-started');
 assert.deepEqual(fs.readFileSync(modelPaths[0]),installedModels[0]);
 plans=targets.map(target=>api.buildPresetPlan({target,...selection(target,'smart'),safeFs}));
 result=await api.switchPresetTargets(plans,{safeFs,hooks:{fault(e){if(e.plan.target.platform==='claude'&&e.phase==='after-publish')throw Error('injected publish');}}});
 assert.equal(result.results[0].status,'updated');
 assert.equal(result.results[1].rollback,'restored');
 assert.deepEqual(fs.readFileSync(modelPaths[1]),installedModels[1]);
});

for(const changed of [0,1])test(`preflight drift attributes target ${changed} and writes neither`,async t=>{
 const home=fixture(t),targets=['codex','claude'].map(p=>install(home,p));
 const modelPaths=targets.map(target=>target.home+'/skills/arc/models.toml');
 const installedModels=modelPaths.map(file=>fs.readFileSync(file));
 const plans=targets.map(target=>api.buildPresetPlan({target,...selection(target,'smart'),safeFs}));
 fs.appendFileSync(targets[changed].home+'/agents/'+targets[changed].profileNames[0],'\n# drift\n');
 const result=await api.switchPresetTargets(plans,{safeFs});
 assert.equal(result.results[changed].status,'failed');
 assert.equal(result.results[1-changed].status,'not-started');
 assert.deepEqual(modelPaths.map(file=>fs.readFileSync(file)),installedModels);
});
for(const platform of ['codex','claude'])for(const preset of ['economy','balanced','smart'])test(`${platform} ${preset} keeps all variants and nonmodel profile bytes`,async t=>{
 const target=install(fixture(t),platform),modelPath=target.home+'/skills/arc/models.toml';
 const before=new Map(target.profileNames.map(name=>[name,fs.readFileSync(target.home+'/agents/'+name,'utf8')]));
 fs.unlinkSync(target.home+'/skills/arc/settings.toml');
 const chosen=selection(target,preset);
 const result=await api.switchPresetTargets([api.buildPresetPlan({target,...chosen,safeFs})],{safeFs});
 assert.equal(result.results[0].status,'updated');
 if(platform==='claude'&&preset==='balanced'){
  const repeated=await api.switchPresetTargets([api.buildPresetPlan({target,...chosen,safeFs})],{safeFs});
  assert.equal(repeated.results[0].status,'unchanged');
 }
 const config=loadModelConfig(fs.readFileSync(modelPath),platform);
 assert.deepEqual(config.roles,chosen.roles);
 for(const[name,text]of before){
  const after=fs.readFileSync(target.home+'/agents/'+name,'utf8');
  const strip=s=>s.replace(/^model(?:_reasoning_effort)?\s*=.*\n/gm,'').replace(/^(model|effort):.*\n/gm,'');
  assert.equal(strip(after),strip(text));
 }
});
for(const phase of ['before-stage','after-stage','before-publish','after-publish'])test(`transaction ${phase} restores exact model/profile bytes`,async t=>{const target=install(fixture(t),'codex'),plan=api.buildPresetPlan({target,...selection(target,'smart'),safeFs}),before=new Map(plan.managedPaths.map(p=>[p,fs.readFileSync(p)]));const result=await api.switchPresetTargets([plan],{safeFs,hooks:{fault(e){if(e.phase===phase)throw Error('injected '+phase);}}});assert.equal(result.results[0].status,'failed');assert.equal(result.results[0].rollback,'restored');assert.deepEqual(result.results[0].residualPaths,[]);for(const[p,bytes]of before)assert.deepEqual(fs.readFileSync(p),bytes);});
test('rollback failure reports residual paths',async t=>{const target=install(fixture(t),'codex'),plan=api.buildPresetPlan({target,...selection(target,'smart'),safeFs});const result=await api.switchPresetTargets([plan],{safeFs,hooks:{fault(e){if(e.phase==='after-publish'||e.phase==='before-rollback')throw Error('injected rollback conflict');}}});assert.equal(result.results[0].rollback,'failed');assert.ok(result.results[0].residualPaths.some(p=>p.includes('.arc-stage-')));});
test('missing profiles and invalid model inputs reject before writing',t=>{const target=install(fixture(t),'codex'),file=target.home+'/skills/arc/models.toml',before=fs.readFileSync(file);fs.unlinkSync(target.home+'/agents/'+target.profileNames[0]);assert.throws(()=>api.buildPresetPlan({target,...selection(target,'smart'),safeFs}),/missing/);fs.writeFileSync(target.home+'/agents/'+target.profileNames[0],readAgentTemplate('codex',target.profileNames[0]));fs.writeFileSync(file,before.toString().replace('model =','bad ='));assert.throws(()=>api.buildPresetPlan({target,...selection(target,'smart'),safeFs}));});

test('same preset repairs active drift and exact noop performs no staging or writes',async t=>{
 const target=install(fixture(t),'claude'),file=target.home+'/agents/arc-implementer.md';
 const original=fs.readFileSync(file,'utf8');
 const roles=loadModelConfig(fs.readFileSync(target.home+'/skills/arc/models.toml'),'claude').roles;
 const verifiedCatalog={platform:'claude',pairs:Object.values(roles).map(({model,effort})=>({model,effort}))};
 fs.writeFileSync(file,original.replace(/^model: .+$/m,'model: drifted'));
 let plan=api.buildPresetPlan({target,roles,verifiedCatalog,safeFs});
 assert.deepEqual(plan.specs.map(spec=>spec.path),[file]);
 let result=await api.switchPresetTargets([plan],{safeFs});
 assert.equal(result.results[0].status,'updated');
 assert.equal(fs.readFileSync(file,'utf8'),original);
 plan=api.buildPresetPlan({target,roles,verifiedCatalog,safeFs});
 const before=plan.managedPaths.map(p=>fs.statSync(p,{bigint:true}));
 assert.equal(plan.specs.length,0);
 result=await api.switchPresetTargets([plan],{safeFs,hooks:{fault(){assert.fail('noop staged work');}}});
 assert.equal(result.results[0].status,'unchanged');
 for(const[i,p]of plan.managedPaths.entries()){
  const now=fs.statSync(p,{bigint:true});
  assert.equal(now.ino,before[i].ino);
  assert.equal(now.mtimeNs,before[i].mtimeNs);
 }
});
test('older Claude install without pair tools changes models and keeps its tool lists',async t=>{
 const target=install(fixture(t),'claude'),pairLines='  - mcp__arc-pair__pair_send\n  - mcp__arc-pair__pair_wait\n';
 const files=['scouter','architect','planner','implementer','tester','reviewer'].map(role=>target.home+`/agents/arc-${role}.md`),older=new Map();
 for(const file of files){const text=fs.readFileSync(file,'utf8');assert.equal(text.split(pairLines).length,2);older.set(file,text.replace(pairLines,''));fs.writeFileSync(file,older.get(file));}
 const chosen=selection(target,'smart'),result=await api.switchPresetTargets([api.buildPresetPlan({target,...chosen,safeFs})],{safeFs});
 assert.equal(result.results[0].status,'updated');
 for(const file of files){
  const {model,effort}=chosen.roles[path.basename(file,'.md').replace('-','_')];
  assert.equal(fs.readFileSync(file,'utf8'),older.get(file).replace(/^model: .+$/m,`model: ${model}`).replace(/^effort: .+$/m,`effort: ${effort}`));
 }
});
test('preset preserves language policy, limits, reference and global bytes',async t=>{const target=install(fixture(t),'claude'),paths=['skills/arc/settings.toml','skills/arc/limits.toml','skills/arc/SKILL.md','skills/arc/references/custom.md','CLAUDE.md','settings.json'];const before=new Map();for(const relative of paths){const p=target.home+'/'+relative;fs.mkdirSync(path.dirname(p),{recursive:true});const bytes=Buffer.from('preserved '+relative+'\r\nKorean policy\n');fs.writeFileSync(p,bytes);before.set(p,bytes);}const result=await api.switchPresetTargets([api.buildPresetPlan({target,...selection(target,'smart'),safeFs})],{safeFs});assert.equal(result.results[0].status,'updated');for(const[p,bytes]of before)assert.deepEqual(fs.readFileSync(p),bytes);});
test('cleanup failure retains published files and reports residual staging path',async t=>{const target=install(fixture(t),'claude'),result=await api.switchPresetTargets([api.buildPresetPlan({target,...selection(target,'smart'),safeFs})],{safeFs,hooks:{fault(e){if(e.phase==='before-cleanup-item')throw Error('cleanup blocked');}}});assert.equal(result.results[0].status,'updated');assert.equal(result.results[0].error.code,'ARC_INSTALL_CLEANUP');assert.ok(result.results[0].residualPaths.length>0);assert.deepEqual(loadModelConfig(fs.readFileSync(target.home+'/skills/arc/models.toml'),'claude').roles,selection(target).roles);});

for(const platform of ['codex','claude'])test(platform+' persists changed Custom roles and treats identical roles as noop',async t=>{
 const target=install(fixture(t),platform),effort=platform==='codex'?'model_reasoning_effort':'effort';
 const customRoles=Object.fromEntries(['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'].map(role=>[role,{model:'fixture-model',[effort]:'high'}]));
 const verifiedCatalog={platform,pairs:[{model:'fixture-model',effort:'high'},{model:'other-model',effort:'medium'}],unavailable:[]};
 let plan=api.buildPresetPlan({target,safeFs,roles:customRoles,verifiedCatalog});
 assert.equal((await api.switchPresetTargets([plan],{safeFs})).results[0].status,'updated');
 const modelPath=target.home+'/skills/arc/models.toml';assert.deepEqual(loadModelConfig(fs.readFileSync(modelPath),platform).roles,customRoles);
 plan=api.buildPresetPlan({target,safeFs,roles:customRoles,verifiedCatalog});assert.equal(plan.specs.length,0);
 const reordered=Object.fromEntries(Object.entries(customRoles).reverse());plan=api.buildPresetPlan({target,safeFs,roles:reordered,verifiedCatalog});assert.equal(plan.specs.length,0);
 const changed=structuredClone(customRoles);changed.arc_implementer={model:'other-model',[effort]:'medium'};
 plan=api.buildPresetPlan({target,safeFs,roles:changed,verifiedCatalog});assert.ok(plan.specs.length>0);
 assert.equal((await api.switchPresetTargets([plan],{safeFs})).results[0].status,'updated');assert.deepEqual(loadModelConfig(fs.readFileSync(modelPath),platform).roles,changed);
 assert.throws(()=>api.buildPresetPlan({target,safeFs,roles:changed,verifiedCatalog:{platform,pairs:[{model:'fixture-model',effort:'high'}]}}),/catalog/i);
});

test('Custom transaction failure restores original model and profile bytes',async t=>{
 const target=install(fixture(t),'codex'),customRoles=Object.fromEntries(['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'].map(role=>[role,{model:'fixture-model',model_reasoning_effort:'high'}]));
 const plan=api.buildPresetPlan({target,safeFs,roles:customRoles,verifiedCatalog:{platform:'codex',pairs:[{model:'fixture-model',effort:'high'}]}}),before=new Map(plan.managedPaths.map(name=>[name,fs.readFileSync(name)]));
 const result=await api.switchPresetTargets([plan],{safeFs,hooks:{fault(event){if(event.phase==='after-publish')throw Error('fixture failure');}}});
 assert.equal(result.results[0].status,'failed');assert.equal(result.results[0].rollback,'restored');for(const[name,bytes]of before)assert.deepEqual(fs.readFileSync(name),bytes);
});

for(const platform of ['codex','claude'])test(platform+' Apply persists active roles and validates their pairs',async t=>{
 const target=install(fixture(t),platform),chosen=selection(target),file=target.home+'/skills/arc/models.toml';
 assert.throws(()=>api.buildPresetPlan({target,roles:chosen.roles,safeFs,verifiedCatalog:{platform,pairs:[]}}),/catalog/i);
 const plan=api.buildPresetPlan({target,...chosen,safeFs});assert.equal((await api.switchPresetTargets([plan],{safeFs})).results[0].status,'updated');
 assert.deepEqual(loadModelConfig(fs.readFileSync(file),platform).roles,chosen.roles);
});

test('Change Models rewrites a v2 file as v4 even when roles are unchanged',async t=>{
 const home=fixture(t),target=resolveTarget('codex',{userHome:home,env:{}}),text=fs.readFileSync(new URL('../fixtures/models-codex-v1.toml',import.meta.url),'utf8').replace('version = 1','version = 2');
 fs.mkdirSync(target.home+'/skills/arc',{recursive:true});fs.mkdirSync(target.home+'/agents');fs.writeFileSync(target.home+'/skills/arc/models.toml',text);
 const config=loadModelConfig(text,'codex');for(const[name,bytes]of renderProfiles(new Map(target.profileNames.map(name=>[name,readAgentTemplate('codex',name)])),resolveModelSettings(config)))fs.writeFileSync(target.home+'/agents/'+name,bytes);
 const plan=api.buildPresetPlan({target,safeFs});assert.equal(plan.specs.length,1);
 assert.equal((await api.switchPresetTargets([plan],{safeFs})).results[0].status,'updated');assert.match(fs.readFileSync(target.home+'/skills/arc/models.toml','utf8'),/^version = 5$/m);
});
