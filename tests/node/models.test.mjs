import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as api from '../../lib/models/index.mjs';
import * as configApi from '../../lib/models/config.mjs';
import {loadStaticModelCatalog} from '../../lib/models/static-catalog.mjs';
import {getPlatform} from '../../lib/runtime/platform-registry.mjs';
import {buildPresetPlan, switchPresetTargets} from '../../lib/installer/preset.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
const roles = ['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'];
const legacyRole = role => role === 'arc_tester' ? 'arc_qa' : role === 'arc_architect' ? 'arc_planner' : role;
const defaults = {
 codex: roles.map(()=>['gpt-6.2-sol','medium']),
 claude: roles.map(()=>['claude-opus-5-6','medium']),
};
const legacyV3 = () => fs.readFileSync(new URL('../../claude/skill/models.toml', import.meta.url), 'utf8')
 .replace(/^version = \d+$/m, 'version = 3')
 .replace(/\[roles\.arc_(?:qa|tester)\][^[]*/, '[roles.arc_qa]\nmodel = "m-x"\neffort = "high"\n\n');

test('v3 arc_qa values upgrade to v5 arc_tester', () => {
 const config = api.loadModelConfig(legacyV3(), 'claude');
 assert.deepEqual(config.roles.arc_tester, {model: 'm-x', effort: 'high'});
 const rewritten = api.serializeModelConfig(config);
 assert.match(rewritten, /^version = 5$/m);
 assert.match(rewritten, /^\[roles\.arc_tester\]$/m);
 assert.doesNotMatch(rewritten, /arc_qa/);
 assert.throws(() => api.loadModelConfig(`${legacyV3()}\n[roles.arc_tester]\nmodel = "other"\neffort = "low"\n`, 'claude'), /both arc_qa and arc_tester/);
});

test('v4 with arc_qa is rejected without writing', async t => {
 const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-model-schema-')));
 t.after(() => fs.rmSync(home, {recursive: true, force: true}));
 const modelPath = path.join(home, 'skills/arc/models.toml');
 fs.mkdirSync(path.dirname(modelPath), {recursive: true});
 const before = Buffer.from(legacyV3().replace('version = 3', 'version = 4'));
 fs.writeFileSync(modelPath, before);
 const safeFs = {openRoot};
 await assert.rejects(async () => {
  const plan = buildPresetPlan({target: {platform: 'claude', home, profileNames: []}, safeFs});
  await switchPresetTargets([plan], {safeFs});
 }, /arc_qa/);
 assert.deepEqual(fs.readFileSync(modelPath), before);
});
test('codex static catalog matches the GPT-6.3 and ultra contract', async()=>{
 const result=await loadStaticModelCatalog('codex');
 assert.equal(result.status,'ready');
 const {catalog}=result;
 const E=['low','medium','high','xhigh','max'],N=['none',...E],U=[...E,'ultra'],NU=[...N,'ultra'];
 const expected=[['gpt-6.3-astra',U],['gpt-6.2-astra',U],['gpt-6.2-sol',U],['gpt-6-astra',U],['gpt-6.1-sol',U],['gpt-6.1-terra',NU],['gpt-6-sol',NU],['gpt-6-luna',N],['gpt-5.6-luna',N]]
  .flatMap(([model,efforts])=>efforts.map(effort=>({model,effort})));
 assert.equal(catalog.platform,'codex');
 assert.deepEqual(catalog.pairs,expected);
 assert.equal(catalog.pairs.length,56);
 assert.equal(new Set(catalog.pairs.map(({model,effort})=>JSON.stringify([model,effort]))).size,56);
});
test('codex ultra pairs pass validatePair',()=>{
 for(const model of ['gpt-6.3-astra','gpt-6.2-astra','gpt-6.2-sol','gpt-6-astra','gpt-6.1-sol','gpt-6.1-terra','gpt-6-sol']){
  assert.equal(getPlatform('codex').routing.validatePair(model,'ultra'),true,model);
 }
});
test('existing codex none pairs are kept',async()=>{
 const result=await loadStaticModelCatalog('codex');
 assert.equal(result.status,'ready');
 assert.deepEqual(result.catalog.pairs.filter(({effort})=>effort==='none').map(({model})=>model),[
  'gpt-6.1-terra','gpt-6-sol','gpt-6-luna','gpt-5.6-luna',
 ]);
});
for (const platform of ['codex','claude']) {
 const field=platform==='codex'?'model_reasoning_effort':'effort';
 const legacy=fs.readFileSync(new URL(`../fixtures/models-${platform}-v1.toml`,import.meta.url),'utf8');
 const source=()=>fs.readFileSync(new URL(`../../${platform}/skill/models.toml`,import.meta.url),'utf8');
 test(`${platform} loadModelConfig converts v1 and v2 active presets and custom to v5 roles`,()=>{
  for(const version of [1,2]) for(const preset of ['economy','balanced','smart','custom']) {
   const custom=Object.fromEntries(roles.map(role=>[role,{model:platform==='codex'?'legacy-custom':'sonnet',[field]:'low'}]));
   const text=legacy.replace('version = 1',`version = ${version}`).replace('preset = "balanced"',`preset = "${preset}"`)+(preset==='custom'?roles.filter(role=>role!=='arc_architect').map(role=>`\n[custom.${legacyRole(role)}]\nmodel = "${custom[role].model}"\n${field} = "low"\n`).join(''):'');
   if(version===1&&preset==='custom'){assert.throws(()=>api.loadModelConfig(text,platform));continue;}
   const parsed=configApi.parseToml(text), loaded=api.loadModelConfig(text,platform);
   assert.equal(loaded.version,5);
   assert.deepEqual(loaded.roles,preset==='custom'?custom:Object.fromEntries(roles.map(role=>[role,{...parsed.roles[legacyRole(role)][preset]}])));
   assert.deepEqual(api.loadModelConfig(api.serializeModelConfig(loaded),platform),loaded);
  }
 });
 test(`${platform} serializeModelConfig writes version 5 without preset`,()=>{
  const config=api.loadModelConfig(source(),platform),text=api.serializeModelConfig(config);
  assert.match(text,/^version = 5$/m);assert.doesNotMatch(text,/preset/);
  assert.equal((text.match(/\[roles\.arc_/g)||[]).length,6);
  assert.deepEqual(api.loadModelConfig(text,platform),config);
 });
 test(`${platform} recommended package defaults exist in the static catalog`,async()=>{
  const config=api.loadModelConfig(source(),platform),catalog=await loadStaticModelCatalog(platform);
  assert.equal(config.version,5);assert.equal(configApi.readModelFileVersion(source()),5);
  assert.deepEqual(roles.map(role=>[config.roles[role].model,config.roles[role][field]]),defaults[platform]);
  for(const role of roles)assert.ok(catalog.catalog.pairs.some(p=>p.model===config.roles[role].model&&p.effort===config.roles[role][field]));
 });
 test(`${platform} v5 rejects exact schema violations and invalid inactive legacy values`,()=>{
  const config=api.loadModelConfig(source(),platform);
  for(const mutate of [c=>c.version=6,c=>c.preset='balanced',c=>delete c.roles.arc_tester,c=>c.roles.extra={},c=>c.roles.arc_tester.extra=true,c=>c.roles.arc_tester.model=' bad ',c=>c.roles.arc_tester[field]='']){
   const invalid=structuredClone(config);mutate(invalid);assert.throws(()=>api.serializeModelConfig(invalid),{code:'ARC_MODEL_VALIDATION'});
  }
  assert.throws(()=>api.loadModelConfig(legacy.replace('model = "'+(platform==='codex'?'gpt-6-luna':'haiku')+'"','model = ""'),platform));
  for(const text of ['version = [',source()+'\nversion = 5',source().replace(/version = 5/,'version = 5.0')])assert.throws(()=>api.loadModelConfig(text,platform));
 });
 test(`${platform} withRoles clones and renders selected role values`,()=>{
  const config=api.loadModelConfig(source(),platform),before=structuredClone(config),selected=structuredClone(config.roles);
  selected.arc_planner[field]='high';const updated=api.withRoles(config,selected);
  assert.deepEqual(api.resolveModelSettings(updated),{platform,roles:selected});assert.deepEqual(config,before);
  selected.arc_planner.model='changed';assert.notEqual(updated.roles.arc_planner.model,'changed');
 });
}
test('PRESETS and preset helpers are gone',()=>{
 for(const key of ['PRESETS','applyPreset','applyCustomRoles'])assert.equal(configApi[key],undefined);
});
test('unknown platform is rejected',()=>assert.throws(()=>api.loadModelConfig('', 'other'),{code:'ARC_MODEL_VALIDATION'}));
test('vendor check rejects parser drift against the exact pinned source', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-vendor-')); t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(`${root}/node_modules/smol-toml/dist`,{recursive:true});
  fs.writeFileSync(`${root}/package.json`,JSON.stringify({devDependencies:{'smol-toml':'1.9.1'}}));
  fs.writeFileSync(`${root}/node_modules/smol-toml/package.json`,JSON.stringify({name:'smol-toml',version:'1.9.1',type:'module'}));
  fs.writeFileSync(`${root}/node_modules/smol-toml/LICENSE`,'BSD license'); fs.writeFileSync(`${root}/node_modules/smol-toml/dist/index.js`,'export const parse = true;');
  const script = new URL('../../scripts/vendor-toml.mjs',import.meta.url).pathname;
  let run=spawnSync(process.execPath,[script,'--root',root],{encoding:'utf8'}); assert.equal(run.status,0,run.stderr);
  run=spawnSync(process.execPath,[script,'--root',root,'--check'],{encoding:'utf8'}); assert.equal(run.status,0,run.stderr);
  fs.writeFileSync(`${root}/vendor/toml/dist/index.js`,'tampered'); run=spawnSync(process.execPath,[script,'--root',root,'--check'],{encoding:'utf8'}); assert.equal(run.status,1); assert.match(run.stderr,/vendor/i);
});
test('public ModelConfig includes platform while TOML remains platform field-free', () => {
  for (const platform of ['codex','claude']) {
    const source=fs.readFileSync(new URL(`../../${platform}/skill/models.toml`,import.meta.url),'utf8');
    const config=api.loadModelConfig(source,platform); assert.equal(config.platform,platform);
    assert.doesNotMatch(api.serializeModelConfig(config),/^platform\s*=/m);
    assert.throws(()=>api.serializeModelConfig({...config,platform:platform==='codex'?'claude':'codex'}),{code:'ARC_MODEL_VALIDATION'});
  }
});
test('vendor generator normalizes only trailing horizontal JS whitespace and records the rule', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-vendor-normalize-')); t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(`${root}/node_modules/smol-toml/dist`,{recursive:true});
  fs.writeFileSync(`${root}/package.json`,JSON.stringify({devDependencies:{'smol-toml':'1.9.1'}}));
  fs.writeFileSync(`${root}/node_modules/smol-toml/package.json`,JSON.stringify({name:'smol-toml',version:'1.9.1'}));
  fs.writeFileSync(`${root}/node_modules/smol-toml/LICENSE`,'license  \n');
  const original='export const text = "inner  "; \t\r\nexport const answer = 42;\t\n// end \t';
  fs.writeFileSync(`${root}/node_modules/smol-toml/dist/index.js`,original);
  const script=new URL('../../scripts/vendor-toml.mjs',import.meta.url).pathname;
  let run=spawnSync(process.execPath,[script,'--root',root],{encoding:'utf8'}); assert.equal(run.status,0,run.stderr);
  const generated=fs.readFileSync(`${root}/vendor/toml/dist/index.js`,'utf8');
  assert.equal(generated,'export const text = "inner  ";\r\nexport const answer = 42;\n// end');
  assert.equal(fs.readFileSync(`${root}/vendor/toml/LICENSE`,'utf8'),'license  \n');
  assert.equal(fs.readFileSync(`${root}/node_modules/smol-toml/dist/index.js`,'utf8'),original);
  const provenance=JSON.parse(fs.readFileSync(`${root}/vendor/toml/provenance.json`));
  assert.equal(provenance.normalization.javascript,'strip-trailing-horizontal-whitespace-v1'); assert.equal(provenance.normalization.preserveLineEndings,true);
  assert.equal(original.replace(new RegExp(provenance.normalization.pattern, provenance.normalization.flags), ''), generated);
  assert.match(provenance.sourceFiles['dist/index.js'],/^[a-f0-9]{64}$/);
  run=spawnSync(process.execPath,[script,'--root',root,'--check'],{encoding:'utf8'}); assert.equal(run.status,0,run.stderr);
  fs.appendFileSync(`${root}/vendor/toml/dist/index.js`,'drift'); run=spawnSync(process.execPath,[script,'--root',root,'--check'],{encoding:'utf8'}); assert.equal(run.status,1);
});
test('normalized vendored TOML preserves pinned upstream parser and serializer behavior', async () => {
  const upstream=await import('smol-toml'); const vendored=await import('../../vendor/toml/dist/index.js');
  for (const text of ['name = "\\u0041\\U0001F600"\n','value = 1_234\narray = [true, false, 3.5]\n','[nested]\ntext = """one\ntwo"""\n']) assert.deepEqual(vendored.parse(text),upstream.parse(text));
  for (const text of ['value = "\\u00xz"','value = "\\U00110000"','x = 1\nx = 2']) {
    const errorOf=parser=>{try{parser(text);}catch(error){return [error.name,error.message];} assert.fail('Invalid fixture must fail');};
    assert.deepEqual(errorOf(vendored.parse),errorOf(upstream.parse));
  }
  const settings={version:5,roles:{arc_implementer:{model:'gpt-6.1-sol',model_reasoning_effort:'medium'}}}; assert.equal(vendored.stringify(settings),upstream.stringify(settings));
});

for (const platform of ['codex','claude']) test(`${platform} rejects unsupported implementation model keys without mutating input`,()=>{
 const text=fs.readFileSync(new URL(`../../${platform}/skill/models.toml`,import.meta.url),'utf8');
 const config=api.loadModelConfig(text,platform),before=structuredClone(config);
 assert.deepEqual(api.loadModelConfig(api.serializeModelConfig(config),platform),config);
 const invalid=structuredClone(config);invalid.roles.arc_unknown=invalid.roles.arc_implementer;delete invalid.roles.arc_implementer;
 assert.throws(()=>api.loadModelConfig(text.replaceAll('arc_implementer','arc_unknown'),platform),{code:'ARC_MODEL_VALIDATION'});
 assert.throws(()=>api.serializeModelConfig(invalid),{code:'ARC_MODEL_VALIDATION'});
 assert.deepEqual(config,before);
});

const freshModels = platform => fs.readFileSync(new URL(`../../${platform}/skill/models.toml`, import.meta.url), 'utf8');
const preArchitectModels = () => freshModels('claude').replace(/\[roles\.arc_architect\][^[]*/, '');

test('pre-v5 model configs gain arc_architect copied from arc_planner', () => {
 for (const platform of ['claude', 'codex']) {
  const fixture = fs.readFileSync(new URL(`../fixtures/models-${platform}-v1.toml`, import.meta.url), 'utf8');
  const field = platform === 'codex' ? 'model_reasoning_effort' : 'effort';
  const custom = roles.filter(role => role !== 'arc_architect').map(role =>
   `[custom.${legacyRole(role)}]\nmodel = "legacy-model"\n${field} = "low"`).join('\n');
  for (const source of [fixture, fixture.replace('version = 1', 'version = 2')
    .replace('preset = "balanced"', 'preset = "custom"') + '\n' + custom]) {
   const result = api.loadModelConfig(source, platform);
   assert.equal(result.version, 5);
   assert.deepEqual(result.roles.arc_architect, result.roles.arc_planner);
  }
 }
 for (const version of [3, 4]) {
  const result = api.loadModelConfig(preArchitectModels().replace(/^version = \d+$/m, `version = ${version}`), 'claude');
  assert.equal(result.version, 5);
  assert.deepEqual(result.roles.arc_architect, result.roles.arc_planner);
 }
});

test('pre-v5 input keeps an existing arc_architect', () => {
 const source = preArchitectModels().replace(/^version = \d+$/m, 'version = 4') +
  '\n[roles.arc_architect]\nmodel = "custom-architect"\neffort = "low"\n';
 const result = api.loadModelConfig(source, 'claude');
 assert.equal(result.version, 5);
 assert.deepEqual(result.roles.arc_architect, {model: 'custom-architect', effort: 'low'});
});

test('v5 model config requires arc_architect', () => {
 assert.throws(() => api.loadModelConfig(preArchitectModels().replace(/^version = \d+$/m, 'version = 5'), 'claude'),
  /roles must contain exactly/);
});

test('arc_qa stays rejected from version 4', () => {
 for (const version of [4, 5]) {
  const source = legacyV3().replace('version = 3', `version = ${version}`);
  assert.throws(() => api.loadModelConfig(source, 'claude'), new RegExp(`version ${version} must not contain arc_qa`));
 }
});

test('default models.toml files copy arc_planner into arc_architect', () => {
 for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
  const source = freshModels(platform);
  assert.match(source, /^version = 5$/m);
  const {roles} = api.loadModelConfig(source, platform);
  assert.ok(roles.arc_architect, platform);
  assert.deepEqual(roles.arc_architect, roles.arc_planner, platform);
 }
});

test('Claude catalog lists the 5-6 models first in their families', async () => {
 const result = await loadStaticModelCatalog('claude');
 assert.equal(result.status, 'ready');
 const {pairs} = result.catalog;
 assert.equal(pairs.length, 68);
 assert.equal(new Set(pairs.map(({model, effort}) => JSON.stringify([model, effort]))).size, 68);
 const models = [...new Set(pairs.map(({model}) => model))];
 assert.deepEqual(models.filter(model => /^[a-z]+$/.test(model)), []);
 const defaultRoles = api.loadModelConfig(fs.readFileSync(new URL('../../claude/skill/models.toml', import.meta.url), 'utf8'), 'claude').roles;
 for (const role of roles) assert.ok(pairs.some(pair => pair.model === defaultRoles[role].model && pair.effort === defaultRoles[role].effort), role);
 for (const family of ['opus', 'sonnet']) {
  const model = `claude-${family}-5-6`;
  assert.deepEqual(pairs.filter(pair => pair.model === model).map(({effort}) => effort),
   ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(models[models.indexOf(model) + 1], `claude-${family}-5-5`);
 }
});

test('Claude profiles accept the current and the older tool lists of the pair roles only', () => {
 const send = 'mcp__arc-pair__pair_send', wait = 'mcp__arc-pair__pair_wait';
 const base = {
  arc_scouter: ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'], arc_architect: ['Read', 'Grep', 'Glob'], arc_planner: ['Read', 'Grep', 'Glob'],
  arc_implementer: ['Read', 'Grep', 'Glob', 'Bash', 'Write', 'Edit'], arc_tester: ['Read', 'Grep', 'Glob', 'Bash'], arc_reviewer: ['Read', 'Grep', 'Glob'],
 };
 const settings = api.resolveModelSettings(api.loadModelConfig(fs.readFileSync(new URL('../../claude/skill/models.toml', import.meta.url), 'utf8'), 'claude'));
 const fileOf = role => `${role.replace('_', '-')}.md`;
 const sources = new Map(roles.map(role => [fileOf(role), fs.readFileSync(new URL(`../../claude/agents/${fileOf(role)}`, import.meta.url), 'utf8')]));
 const render = (role, tools) => {
  const input = new Map([...sources].map(([name, text]) => [name, Buffer.from(name === fileOf(role)
   ? text.replace(/^tools:\n(?:  - .+\n)+/m, `tools:\n${tools.map(tool => `  - ${tool}\n`).join('')}`) : text)]));
  return api.renderProfiles(input, settings).get(fileOf(role)).toString();
 };
 const toolsOf = text => [...text.split('---')[1].matchAll(/^  - (.+)$/gm)].map(match => match[1]);
 const paired = ['arc_implementer', 'arc_tester', 'arc_reviewer'];
 for (const role of roles) {
  const list = base[role], accepted = paired.includes(role) ? [[...list, send, wait], list] : [list];
  for (const tools of accepted) assert.deepEqual(toolsOf(render(role, tools)), tools, role);
  const refused = [[...list, send], [...list, wait], [...list, wait, send], [send, wait, ...list], [...list, send, wait, wait],
   [...list, send, wait, 'mcp__other__x'], [...list, 'mcp__other__x'], list.slice(1), [...list.slice(1), send, wait], [...list].reverse()];
  if (!paired.includes(role)) refused.push([...list, send, wait]);
  for (const tools of refused) assert.throws(() => render(role, tools), {code: 'ARC_MODEL_VALIDATION', message: 'Invalid Claude profile identity or role tools'}, `${role}: ${tools}`);
 }
});
