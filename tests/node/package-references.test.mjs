import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {openRoot} from '../../lib/safe-fs/index.mjs';import {loadNative} from '../../lib/safe-fs/native.mjs';import {referenceFixture} from './fixtures/fake-git.mjs';
import {staticPackageFixture,writeFixtureReferences,refreshManifest,referencePaths} from './fixtures/static-references.mjs';import {verifyPayload} from '../../lib/installer/manifest.mjs';import {createHash} from 'node:crypto';
const api=await import('../../lib/installer/package-references.mjs').catch(()=>({}));const native=loadNative({artifactDirectory:'build/native'}),safeFs={openRoot:p=>openRoot(p,{native})};
function fixture(t){const root=staticPackageFixture(t);writeFixtureReferences(root,referenceFixture());refreshManifest(root);return root;}
function protectedBytes(root){return new Map(['MANIFEST.sha256',...referencePaths.map(([,name])=>'shared/skill/references/'+name)].map(name=>[name,fs.readFileSync(root+'/'+name)]));}
function unchanged(root,before){for(const[name,bytes]of before)assert.deepEqual(fs.readFileSync(root+'/'+name),bytes,name);}
test('publishes both flat platforms and manifest consistently without replacing ARC-owned files',async t=>{const root=fixture(t),policy=fs.readFileSync(root+'/codex/skill/references/arc-visual-companion.md'),sentinel=root+'/shared/skill/references/arc-owned.js';fs.writeFileSync(sentinel,'keep');refreshManifest(root);let calls=0,disposed=0;await api.refreshPackageReferences({packageRoot:root,safeFs,acquisition:async()=>{calls++;return{references:referenceFixture('B'),async dispose(){disposed++;}};}});assert.equal(calls,1);assert.equal(disposed,1);const payload=verifyPayload({packageRoot:root,safeFs});assert.equal(payload.referenceTree.provenance.revision,'b'.repeat(40));for(const[from,to]of referencePaths)assert.deepEqual(fs.readFileSync(root+'/shared/skill/references/'+to),referenceFixture('B').entries.get(from).bytes);const manifest=fs.readFileSync(root+'/MANIFEST.sha256','utf8');for(const platform of ['codex','claude']){for(const[,to]of referencePaths){const name=platform+'/skill/references/'+to;assert.equal(fs.existsSync(root+'/'+name),false,name);assert.equal(manifest.split('\n').some(line=>line.endsWith('  '+name)),false,name);}assert.equal(fs.existsSync(root+'/'+platform+'/skill/references/superpowers'),false);}assert.deepEqual(fs.readFileSync(root+'/codex/skill/references/arc-visual-companion.md'),policy);assert.equal(fs.readFileSync(sentinel,'utf8'),'keep');});
for(const failure of ['shared reference','manifest'])test(`publication failure restores both platforms and manifest: ${failure}`,async t=>{const root=fixture(t),before=protectedBytes(root);await assert.rejects(()=>api.refreshPackageReferences({packageRoot:root,safeFs,acquisition:async()=>({references:referenceFixture('B')}),hooks:{fault(event){if(event.phase==='before-publish'&&(failure==='manifest'?event.path.endsWith('/MANIFEST.sha256'):event.path.endsWith('/shared/skill/references/superpowers/scripts/helper.js')))throw Error('publication failed');}}}));unchanged(root,before);assert.ok(verifyPayload({packageRoot:root,safeFs}).files instanceof Map);});
test('unsupported upstream files are rejected before publication and disposed once',async t=>{const root=fixture(t),before=protectedBytes(root),bundle=referenceFixture('B');bundle.entries.set('brainstorming/new-file.md',{type:'file',bytes:Buffer.from('new unsupported file'),mode:0o644n});bundle.provenance.files['brainstorming/new-file.md']=createHash('sha256').update('new unsupported file').digest('hex');bundle.entries.get('provenance.json').bytes=Buffer.from(JSON.stringify(bundle.provenance));let disposed=0;await assert.rejects(()=>api.refreshPackageReferences({packageRoot:root,safeFs,acquisition:async()=>({references:bundle,async dispose(){disposed++;}})}),/unsupported/i);unchanged(root,before);assert.equal(disposed,1);});
test('refresh reports publication plus disposal failures and disposes exactly once',async t=>{const root=fixture(t);let calls=0;await assert.rejects(()=>api.refreshPackageReferences({packageRoot:root,safeFs,acquisition:async()=>({references:referenceFixture(),async dispose(){calls++;throw Object.assign(Error('cleanup failed'),{residualPaths:['/owned/work']});}}),hooks:{fault(event){if(event.phase==='before-publish')throw Error('publish failed');}}}),error=>{assert.ok(error instanceof AggregateError);assert.ok(error.residualPaths.includes('/owned/work'));return true;});assert.equal(calls,1);});
test('unsafe package destination is rejected before acquisition without touching outside bytes',async t=>{const root=fixture(t),outside=root+'/outside',leaf=root+'/shared/skill/references/superpowers/scripts/helper.js';fs.mkdirSync(outside);fs.writeFileSync(outside+'/sentinel','keep');fs.unlinkSync(leaf);fs.symlinkSync(outside+'/sentinel',leaf);let calls=0;await assert.rejects(()=>api.refreshPackageReferences({packageRoot:root,safeFs,acquisition:async()=>{calls++;return{references:referenceFixture()};}}));assert.equal(calls,0);assert.equal(fs.readFileSync(outside+'/sentinel','utf8'),'keep');});

const {uiFiles,browserFiles,version,integrity,revision}=await import('./fixtures/fake-skill-tools.mjs');
const {selectUiUxFiles,selectAgentBrowserFiles}=await import('../../lib/installer/ui-skills.mjs');
const ref='/shared/skill/references/';
const gitSource={type:'git',repository:'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill',revision};
const npmSource={type:'npm',package:'agent-browser',version,integrity};
function treeBytes(root){
 const files=new Map();
 function walk(relative){
  for(const entry of fs.readdirSync(root+relative,{withFileTypes:true})){
   const name=relative+'/'+entry.name;
   if(entry.isDirectory())walk(name);else files.set(name,fs.readFileSync(root+name));
  }
 }
 walk('');
 return files;
}
function refresh(root,{fault,stale=false}={}){
 const file=name=>[name,{type:'file',bytes:Buffer.from(name)}];
 return api.refreshPackageReferences({packageRoot:root,safeFs,hooks:{fault},acquisition:async()=>{
  const pkg=JSON.parse(fs.readFileSync(root+'/package.json')),lock=JSON.parse(fs.readFileSync(root+'/package-lock.json'));
  pkg.optionalDependencies={'agent-browser':version};
  lock.packages[''].optionalDependencies=pkg.optionalDependencies;
  lock.packages['node_modules/agent-browser']={version,integrity};
  return {references:referenceFixture('B'),uiSkills:{
   'ui-ux-pro-max':{source:gitSource,files:selectUiUxFiles(new Map([...uiFiles,...(stale?['data/stacks/old.csv']:['data/stacks/current.csv'])].map(file)),Buffer.from('MIT'))},
   'agent-browser':{source:npmSource,files:selectAgentBrowserFiles(new Map(browserFiles.map(file)))},
  },packageFiles:{packageJson:Buffer.from(JSON.stringify(pkg)),packageLock:Buffer.from(JSON.stringify(lock))}};
 }});
}
for(const target of [ref+'superpowers/scripts/helper.js',ref+'ui-ux-pro-max',ref+'agent-browser','/package.json','/package-lock.json','/MANIFEST.sha256']){
 test(`a publication failure keeps all three skills: ${target}`,async t=>{
  const root=fixture(t);
  for(const alreadyPublished of [false,true]){
   if(alreadyPublished)assert.ok((await refresh(root,{stale:true})).uiSkills);
   const before=treeBytes(root);
   await assert.rejects(refresh(root,{fault(event){
    if(event.phase==='after-publish'&&event.path===root+target)throw Error('injected publication failure '+target);
   }}),error=>error.message==='injected publication failure '+target&&error.rollback==='restored');
   assert.deepEqual(treeBytes(root),before);
  }
 });
}
test('the first refresh publishes all skills, versions and the manifest together',async t=>{
 const root=fixture(t),result=await refresh(root);
 assert.deepEqual(result.uiSkills,{'ui-ux-pro-max':{revision},'agent-browser':{version}});
 assert.equal(JSON.parse(fs.readFileSync(root+'/package.json')).optionalDependencies['agent-browser'],version);
 assert.equal(JSON.parse(fs.readFileSync(root+'/package-lock.json')).packages['node_modules/agent-browser'].version,version);
 assert.equal(fs.statSync(root+ref+'ui-ux-pro-max/scripts/search.py').mode&0o777,0o644);
 assert.equal(fs.statSync(root+ref+'ui-ux-pro-max/data').mode&0o777,0o755);
 assert.equal(fs.statSync(root+ref+'ui-ux-pro-max').mode&0o777,0o755);
 assert.ok(verifyPayload({packageRoot:root,safeFs}).files instanceof Map);
});
test('a second refresh removes files that the new source no longer has',async t=>{
 const root=fixture(t),old=root+ref+'ui-ux-pro-max/data/stacks/old.csv';
 await refresh(root,{stale:true});assert.ok(fs.existsSync(old));
 await refresh(root);assert.equal(fs.existsSync(old),false);
 assert.ok(verifyPayload({packageRoot:root,safeFs}).files instanceof Map);
});
test('verified payload rejects a published UI file even when the outer manifest matches the drift',async t=>{
 const root=fixture(t);
 await refresh(root);
 fs.appendFileSync(root+ref+'ui-ux-pro-max/guide.md','changed');
 refreshManifest(root);
 assert.throws(()=>verifyPayload({packageRoot:root,safeFs}),/Invalid file record/);
});
