import test from 'node:test';import assert from 'node:assert/strict';
const api=await import('../../lib/installer/superpowers.mjs').catch(()=>({}));
test('rejects incomplete reference data before composition',()=>{assert.equal(typeof api.validateReferenceBundle,'function');assert.throws(()=>api.validateReferenceBundle({entries:new Map(),provenance:{}}));});
test('dynamic boundary excludes adjacent ARC policy',()=>{assert.equal(typeof api.isDynamicReferencePath,'function');assert.equal(api.isDynamicReferencePath('codex/skill/references/superpowers/brainstorming/SKILL.md'),true);assert.equal(api.isDynamicReferencePath('codex/skill/references/planning.md'),false);assert.equal(api.isDynamicReferencePath('codex/skill/references/superpowers-extra/a'),false);});
import {referenceFixture} from './fixtures/fake-git.mjs';import {composeSkillSources} from '../../lib/installer/skill-sources.mjs';import {createHash} from 'node:crypto';
function seal(bundle){const p=bundle.provenance;p.files={};p.links={};for(const[name,e]of bundle.entries){if(e.type==='file'&&name!=='provenance.json')p.files[name]=createHash('sha256').update(e.bytes).digest('hex');if(e.type==='symlink')p.links[name]=e.link;}bundle.entries.get('provenance.json').bytes=Buffer.from(JSON.stringify(p));return bundle;}
test('bundle validation rejects recursive directory links even with matching provenance',()=>{const b=referenceFixture();b.entries.set('brainstorming/sub',{type:'directory',mode:0o755n});b.entries.set('brainstorming/sub/scripts',{type:'symlink',link:'../scripts',mode:0o777n});b.entries.set('brainstorming/scripts/sub',{type:'symlink',link:'../sub',mode:0o777n});seal(b);assert.throws(()=>api.validateReferenceBundle(b),/cycle/i);});
test('composition replaces stale internal files and leaves input buffers untouched',()=>{const b=referenceFixture('B'),source=new Map([['SKILL.md',Buffer.from('arc')],['references/superpowers/retired',Buffer.from('old')]]),result=api.composeArcSkillTree(source,b);assert.equal(result.has('references/superpowers/retired'),false);assert.equal(result.get('SKILL.md').bytes.toString(),'arc');assert.match(result.get('references/superpowers/brainstorming/SKILL.md').bytes.toString(),/^B /);assert.equal(source.get('references/superpowers/retired').toString(),'old');});
const flatPaths=[
 ['brainstorming/SKILL.md','superpowers/brainstorming.md'],['writing-plans/SKILL.md','superpowers/writing-plans.md'],['test-driven-development/SKILL.md','superpowers/test-driven-development.md'],
 ['brainstorming/visual-companion.md','superpowers/visual-companion.md'],['brainstorming/builder-check-prompt.md','superpowers/builder-check-prompt.md'],['test-driven-development/writing-good-tests.md','superpowers/writing-good-tests.md'],
 ['brainstorming/scripts/start-server.sh','superpowers/scripts/start-server.sh'],['brainstorming/scripts/stop-server.sh','superpowers/scripts/stop-server.sh'],['brainstorming/scripts/server.cjs','superpowers/scripts/server.cjs'],['brainstorming/scripts/helper.js','superpowers/scripts/helper.js'],['brainstorming/scripts/frame-template.html','superpowers/scripts/frame-template.html'],['LICENSE','superpowers/LICENSE'],['provenance.json','superpowers/provenance.json'],
];
function packageFiles(bundle){return new Map(flatPaths.map(([source,destination])=>[`shared/skill/references/${destination}`,Buffer.from(bundle.entries.get(source).bytes)]));}
test('maps all thirteen original files without changing bytes',()=>{assert.equal(typeof api.flattenReferenceBundle,'function');const bundle=referenceFixture(),flat=api.flattenReferenceBundle(bundle);assert.deepEqual([...flat.keys()].sort(),flatPaths.map(([,destination])=>destination).sort());for(const[source,destination]of flatPaths){assert.equal(flat.get(destination).type,'file');assert.deepEqual(flat.get(destination).bytes,bundle.entries.get(source).bytes);}});
test('rejects unsupported files and links before flattening',()=>{assert.equal(typeof api.flattenReferenceBundle,'function');for(const entry of [{type:'file',bytes:Buffer.from('unknown'),mode:0o644n},{type:'symlink',link:'visual-companion.md',mode:0o777n}]){const bundle=referenceFixture();bundle.entries.set('brainstorming/extra.md',entry);seal(bundle);assert.throws(()=>api.flattenReferenceBundle(bundle),/unsupported|unexpected|link/i);}});
test('requires builder-check-prompt.md',()=>{const bundle=referenceFixture();bundle.entries.delete('brainstorming/builder-check-prompt.md');seal(bundle);assert.throws(()=>api.validateReferenceBundle(bundle),/required|missing/i);});
test('validates platform-local flat provenance and required assets',()=>{assert.equal(typeof api.validateFlatReferenceFiles,'function');const bundle=referenceFixture(),files=packageFiles(bundle),result=api.validateFlatReferenceFiles(files);assert.deepEqual(result.provenance,bundle.provenance);assert.deepEqual(result.entries.get('superpowers/brainstorming.md').bytes,bundle.entries.get('brainstorming/SKILL.md').bytes);assert.throws(()=>api.validateFlatReferenceFiles({}),/Invalid flat reference input/);files.set('shared/skill/references/superpowers/brainstorming.md',Buffer.from('tampered'));assert.throws(()=>api.validateFlatReferenceFiles(files),/hash|inventory|mismatch/i);files.delete('shared/skill/references/superpowers/builder-check-prompt.md');assert.throws(()=>api.validateFlatReferenceFiles(files),/missing|required/i);});
test('composes only the supplied verified static skill files',()=>{assert.equal(typeof api.composeStaticArcSkillTree,'function');const source=new Map([['SKILL.md',Buffer.from('arc')],['references/superpowers/brainstorming.md',Buffer.from('original')],['references/superpowers/scripts/helper.js',Buffer.from('helper')]]),tree=api.composeStaticArcSkillTree(source);assert.equal(tree.get('references/superpowers/brainstorming.md').bytes.toString(),'original');assert.equal(tree.get('references/superpowers/scripts').type,'directory');assert.deepEqual([...tree.keys()].sort(),['SKILL.md','references','references/superpowers','references/superpowers/brainstorming.md','references/superpowers/scripts','references/superpowers/scripts/helper.js']);assert.equal(source.get('references/superpowers/brainstorming.md').toString(),'original');});

for(const prefix of ['shared','codex','claude','gemini','grok'])for(const name of ['x.md','scripts/x.js','brainstorming/SKILL.md',...(prefix==='shared'?[]:flatPaths.map(([,destination])=>destination.slice('superpowers/'.length)))])test(`rejects nested ${prefix} reference payload: ${name}`,()=>{const files=packageFiles(referenceFixture());api.validateFlatReferenceFiles(files);files.set(prefix+'/skill/references/superpowers/'+name,Buffer.from('nested'));assert.throws(()=>api.validateFlatReferenceFiles(files),/Unexpected nested reference payload/);});
test('static composition accepts exactly the thirteen imported files',()=>{const source=new Map(flatPaths.map(([,destination])=>['references/'+destination,Buffer.from(destination)])),tree=api.composeStaticArcSkillTree(source);assert.equal(source.size,13);assert.deepEqual([...tree].filter(([,entry])=>entry.type==='file').map(([name])=>name).sort(),[...source.keys()].sort());});
for(const name of ['references/superpowers','references/superpowers/x.md','references/superpowers/scripts/x.js','references/superpowers/brainstorming/SKILL.md'])test(`static composition rejects ${name}`,()=>{assert.throws(()=>api.composeStaticArcSkillTree(new Map([[name,Buffer.from('unlisted')]])),/Unsafe static ARC path/);});
for(const platform of ['codex','claude','gemini','grok'])test(`static composition rejects ${platform} superpowers files`,()=>{
 const compose=name=>api.composeStaticArcSkillTree(composeSkillSources(new Map([...packageFiles(referenceFixture()),[platform+'/skill/'+name,Buffer.from('platform')]]),platform));
 assert.equal(compose('references/planning.md').get('references/planning.md').type,'file');
 assert.throws(()=>compose('references/superpowers/x.md'),/Unsafe static ARC path/);
 for(const[,destination]of flatPaths)assert.throws(()=>compose('references/'+destination),/C1/);
});
test('shared dynamic root rejects nested imported references at the dynamic boundary',()=>{assert.ok(api.DYNAMIC_ROOTS.includes('shared/skill/references/superpowers'));assert.equal(api.isDynamicReferencePath('shared/skill/references/superpowers/x.md'),true);});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openRoot} from '../../lib/safe-fs/index.mjs';

test('POSIX absolute acquired links resolve dot segments within their root', {skip: process.platform === 'win32'}, t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-acquired-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.mkdirSync(path.join(root, 'a'));
  fs.writeFileSync(path.join(root, 'b.md'), 'reference');
  fs.symlinkSync(root + '/a/../b.md', path.join(root, 'link.md'));
  const directory = openRoot(root);
  try {
    assert.equal(api.snapshotSkill(directory, root, ['link.md']).entries.get('link.md').target, 'b.md');
    fs.unlinkSync(path.join(root, 'link.md'));
    fs.symlinkSync(root + '/a/../../b.md', path.join(root, 'link.md'));
    assert.throws(() => api.snapshotSkill(directory, root, ['link.md']), /escapes its root/);
  } finally {
    directory.close();
  }
});
