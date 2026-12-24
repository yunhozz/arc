import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import crypto from 'node:crypto';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {referencePaths} from './fixtures/static-references.mjs';
function pack(cwd=process.cwd()){const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-package-'));try{return spawnSync('npm',['pack','--dry-run','--json','--ignore-scripts','--offline'],{cwd,encoding:'utf8',env:{PATH:process.env.PATH,HOME:root,npm_config_userconfig:path.join(root,'user.npmrc'),npm_config_globalconfig:path.join(root,'global.npmrc'),npm_config_cache:path.join(root,'cache')}});}finally{fs.rmSync(root,{recursive:true,force:true});}}
function packRecord(stdout){const result=JSON.parse(stdout);return Array.isArray(result)?result[0]:result['@yunhozz/arc'];}
test('npm pack excludes Python caches and preserves runtime files',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-package-cache-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pkg=JSON.parse(fs.readFileSync('package.json'));
 for(const name of new Set(['package.json',...pkg.files.filter(name=>!name.startsWith('!'))])){fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.cpSync(name,path.join(root,name),{recursive:true});}
 const caches=['codex/skill/scripts/nested/__pycache__/sentinel.pyc','claude/skill/scripts/nested/__pycache__/sentinel.cache','lib/nested/__pycache__/sentinel.pyc','codex/skill/scripts/outside.pyc','claude/skill/scripts/outside.pyc','lib/outside.pyc'];
 const ordinary=['codex/skill/scripts/nested/ordinary.mjs','claude/skill/scripts/nested/ordinary.mjs','lib/nested/ordinary.mjs'];
 for(const name of [...caches,...ordinary]){const filename=path.join(root,name);fs.mkdirSync(path.dirname(filename),{recursive:true});fs.writeFileSync(filename,'sentinel\n');}
 const result=pack(root);assert.equal(result.status,0,result.stderr);const files=packRecord(result.stdout).files.map(item=>item.path);
 assert.ok(!files.some(name=>name.split('/').includes('__pycache__')||name.endsWith('.pyc')),'Python caches must not be published');
 for(const name of [...ordinary,'bin/arc.mjs','MANIFEST.sha256','codex/skill/SKILL.md','claude/skill/SKILL.md'])assert.ok(files.includes(name),name);
});
test('package metadata and lockfile versions agree',()=>{
 const pkg=JSON.parse(fs.readFileSync('package.json')),lock=JSON.parse(fs.readFileSync('package-lock.json'));
 assert.match(pkg.version,/^\d+\.\d+\.\d+$/);assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].version,pkg.version);
});
// Wrong package identity or private metadata prevents consumers from installing the public scoped candidate.
test('scoped public candidate metadata and lockfile agree',()=>{const pkg=JSON.parse(fs.readFileSync('package.json')),lock=JSON.parse(fs.readFileSync('package-lock.json'));assert.equal(pkg.name,'@yunhozz/arc');assert.match(pkg.version,/^\d+\.\d+\.\d+$/);assert.equal(Object.hasOwn(pkg,'private'),false);assert.deepEqual(pkg.publishConfig,{access:'public',registry:'https://registry.npmjs.org/'});assert.equal(lock.name,pkg.name);assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].name,pkg.name);assert.equal(lock.packages[''].version,pkg.version);assert.deepEqual(lock.packages[''].bin,{arc:'bin/arc.mjs'});assert.equal(lock.packages[''].hasInstallScript,undefined);});
test('packed package contains complete flat references and license for both platforms',()=>{const result=pack();assert.equal(result.status,0,result.stderr);const files=packRecord(result.stdout).files.map(f=>f.path);for(const platform of ['codex','claude']){for(const name of ['SKILL.md','references/planning.md','references/handoff.md','references/verification.md','references/commit.md','references/arc-visual-companion.md'])assert.ok(files.includes(platform+'/skill/'+name),platform+'/'+name);for(const[,name]of referencePaths)assert.equal(files.includes(platform+'/skill/references/'+name),false,platform+'/'+name);assert.ok(!files.some(name=>name.startsWith(platform+'/skill/references/superpowers/')));}for(const[,name]of referencePaths)assert.ok(files.includes('shared/skill/references/'+name),'shared/'+name);});
export const rootScripts=['build-mcp.mjs','build-native.mjs','check-installer-parity.mjs','check-prebuilds.mjs','native-input-digest.mjs','pack-release.mjs','postinstall.mjs','update-manifest.mjs','update-role-policy.mjs','update-runtime-assets.mjs','vendor-fastmcp.mjs','vendor-toml.mjs','verify-release.mjs'];
test('npm pack preserves all root scripts and excludes a present local wrapper',t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-package-local-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const pkg=JSON.parse(fs.readFileSync('package.json'));for(const name of new Set(['package.json',...pkg.files.filter(name=>!name.startsWith('!'))])){fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.cpSync(name,path.join(root,name),{recursive:true});}fs.writeFileSync(root+'/scripts/update-skills.sh','#!/bin/sh\nexit 99\n');const result=pack(root);assert.equal(result.status,0,result.stderr);const files=packRecord(result.stdout).files.map(item=>item.path);assert.equal(files.includes('scripts/update-skills.sh'),false);assert.deepEqual(files.filter(name=>/^scripts\/[^/]+$/.test(name)).sort(),rootScripts.map(name=>'scripts/'+name));});
test('npm package exposes CLI and ships all verified native tuples without source installer',()=>{const pkg=JSON.parse(fs.readFileSync('package.json'));assert.deepEqual(pkg.bin,{arc:'bin/arc.mjs'});assert.equal(pkg.engines.node,'>=22');for(const hook of ['preinstall','install','postinstall','prepublish','prepare','prepublishOnly','prepack','postpack','publish','postpublish','uninstall','preuninstall','postuninstall'])assert.equal(pkg.scripts[hook],undefined);assert.equal(pkg.scripts['pack:release'],'node scripts/pack-release.mjs');const result=pack();assert.equal(result.status,0,result.stderr);const files=packRecord(result.stdout).files.map(f=>f.path);for(const name of ['scripts/postinstall.mjs','lib/cli/postinstall.mjs','lib/tui/terminal.mjs','bin/arc.mjs','lib/cli/root.mjs','bin/arc-upgrade.mjs','MANIFEST.sha256','vendor/toml/LICENSE'])assert.ok(files.includes(name),name);const records=JSON.parse(fs.readFileSync('prebuilds/index.json')).artifacts;for(const tuple of ['darwin-arm64','darwin-x64','linux-x64-gnu','linux-arm64-gnu']){const name=`prebuilds/${tuple}/arc_safe_fs.node`;assert.ok(files.includes(name),name);assert.equal(crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex'),records[tuple].sha256);}assert.ok(!files.some(f=>f==='install.py'||f.startsWith('tests/')||f.startsWith('build/')||f.startsWith('.git/')));});
test('packed package ships TUI management and private updater dependencies',()=>{const pkg=JSON.parse(fs.readFileSync('package.json'));assert.deepEqual(pkg.bin,{arc:'bin/arc.mjs'});const result=pack();assert.equal(result.status,0,result.stderr);const files=packRecord(result.stdout).files.map(f=>f.path);assert.ok(!files.includes('lib/tui/workflow.mjs'));for(const name of ['bin/arc.mjs','bin/arc-upgrade.mjs','lib/cli/root.mjs','lib/tui/app.mjs','lib/tui/setup.mjs','lib/management/operations.mjs','lib/management/status.mjs','lib/management/update.mjs','lib/management/workflow.mjs','lib/installer/uninstall.mjs'])assert.ok(files.includes(name),name);});
test('package files include install.cmd',()=>{const pkg=JSON.parse(fs.readFileSync('package.json'));assert.ok(pkg.files.includes('install.cmd'));const result=pack();assert.equal(result.status,0,result.stderr);assert.ok(packRecord(result.stdout).files.some(file=>file.path==='install.cmd'));});
test('package lock matches the public executable',()=>{const pkg=JSON.parse(fs.readFileSync('package.json')),lock=JSON.parse(fs.readFileSync('package-lock.json'));assert.deepEqual(lock.packages[''].bin,pkg.bin);});
test('package ships shared policy source and generator with check/update entry points',()=>{
 const pkg=JSON.parse(fs.readFileSync('package.json'));
 assert.equal(pkg.scripts['update:role-policy'],'node scripts/update-role-policy.mjs');
 assert.equal(pkg.scripts['check:role-policy'],'node scripts/update-role-policy.mjs --check');
 const result=pack(); assert.equal(result.status,0,result.stderr); const files=packRecord(result.stdout).files.map(x=>x.path);
 for(const name of ['lib/policy/role-policy.json','lib/policy/render.mjs','scripts/update-role-policy.mjs','lib/prompts/agent-fragments.json','lib/prompts/render.mjs'])assert.ok(files.includes(name),name);
});

test('HSR: packed payload omits native hook integrations and retains shared runtime APIs',()=>{
 const result=pack();assert.equal(result.status,0,result.stderr);const files=packRecord(result.stdout).files.map(f=>f.path);
 for(const name of ['lib/policy/claude-hook.mjs','codex/skill/hooks/runtime-gate.mjs','claude/skill/hooks/runtime-gate.mjs','claude/skill/hooks/role-git-guard.mjs','claude/skill/hooks/git-policy.json','scripts/probe-runtime-hooks.mjs'])assert.equal(files.includes(name),false,name);
 for(const name of ['lib/runtime/git-query.mjs','lib/runtime/adapters/codex.mjs','lib/runtime/adapters/claude.mjs','shared/skill/runtime/cli.mjs'])assert.ok(files.includes(name),name);
});

test('the npm package contains both UI skills and excludes the updater and Python caches', () => {
 const result = pack();
 assert.equal(result.status, 0, result.stderr);
 const packed = new Set(packRecord(result.stdout).files.map(file => file.path));
 for (const name of ['ui-ux-pro-max/scripts/search.py', 'ui-ux-pro-max/provenance.json', 'agent-browser/core/guide.md', 'agent-browser/provenance.json']) {
  assert.ok(packed.has('shared/skill/references/' + name), name);
 }
 assert.equal(packed.has('scripts/update-skills.sh'), false);
 assert.ok(![...packed].some(name => name.split('/').includes('__pycache__')));
});
// A converted line ending changes a payload hash, so a checkout with core.autocrlf=true could not install.
test('git checks out every file as committed and the package leaves that rule out',()=>{
 const rules=fs.readFileSync('.gitattributes','utf8').split('\n').filter(line=>line&&!line.startsWith('#'));
 assert.deepEqual(rules,['* -text']);
 const result=pack();assert.equal(result.status,0,result.stderr);assert.ok(!packRecord(result.stdout).files.some(file=>file.path==='.gitattributes'));
});
