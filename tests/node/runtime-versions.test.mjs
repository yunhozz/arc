import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, mkdir, cp, writeFile, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const historicalRuntimeHash='sha256:6e12541f86f8941fe407749be80ba1e3a2a950f18c17eff546da982f0471b3da';
const previousRuntimeHash='sha256:59b0caeba0f4016c9f19e5da94b30664e5fb393ddc96a278db29367087334d9e';
const baselineHash='sha256:8ca0a90aa32d0b03281e9597aae6a5c4b07d3387760bb94d2868e4f325a3cb40';

test('target preparation is included in the current cooperative runtime contract',async()=>{
 const api=await import('../../lib/runtime/bootstrap.mjs');
 assert.equal((await api.cooperativeVersions()).runtime,'cooperative-9');
 assert.ok(api.COOPERATIVE_RUNTIME_MODULES.includes('target-preparation.mjs'));
});

// Independent cooperative contract: omission, reordering or unhashed module bytes must fail.
const expectedModules = [
 'cli.mjs', 'command.mjs', 'bootstrap.mjs', 'cooperative-schema.mjs', 'cooperative.mjs', 'evaluate.mjs',
 'scope.mjs', 'store.mjs', 'git-evidence.mjs', 'assignment.mjs', 'verification.mjs', 'acceptance.mjs', 'external.mjs',
 'schema.mjs', 'operations.mjs', 'gate.mjs', 'adapters/codex.mjs', 'adapters/claude.mjs', 'capabilities.mjs', 'identity.mjs', 'git-query.mjs', 'target-preparation.mjs',
 'local-cli.mjs', 'role-routing-config.mjs', 'role-routing.mjs', 'role-bridge.mjs', 'role-dispatch-policy.mjs', 'role-dispatch-store.mjs', 'role-bridge-args.mjs', 'role-observe.mjs', 'role-supervisor.mjs', 'platform-registry.mjs', 'gemini-stream.mjs', 'grok-stream.mjs', 'grok-sandbox.mjs', 'tool-access.mjs',
 'host-native.mjs', 'host-path.mjs', 'host-service.mjs', 'native-host-service.mjs', 'ui-evidence.mjs', 'ui-skills.mjs', 'pair-store.mjs', 'pair-reference.mjs', 'pair-relay.mjs', 'pair-service.mjs', 'windows-sandbox.mjs', 'sandbox-command-server.mjs'
];
for (const runtime of ['lib/runtime/', 'shared/skill/runtime/']) {
 test(`${runtime} freezes the ordered cooperative inventory and hashes every raw module Buffer`, async () => {
  const directory = new URL('../../' + runtime, import.meta.url);
  const api = await import(new URL('bootstrap.mjs', directory));
  assert.deepEqual(api.COOPERATIVE_RUNTIME_MODULES, expectedModules);
  assert.equal(Object.isFrozen(api.COOPERATIVE_RUNTIME_MODULES), true);
  const bytes = Buffer.concat(await Promise.all(expectedModules.map(file => readFile(new URL(file, directory)))));
  const expectedHash = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const versions=await api.cooperativeVersions();assert.equal(versions.runtime,'cooperative-9');
  assert.equal(versions.runtimeHash, expectedHash);
  assert.equal(expectedHash, baselineHash);
 });
}

test('install-only inventory additions and byte changes preserve the cooperative baseline',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'arc-install-only-'));t.after(()=>rm(root,{recursive:true,force:true}));
 for(const name of ['lib/runtime','lib/policy'])await cp(new URL('../../'+name,import.meta.url),path.join(root,name),{recursive:true});
 await mkdir(path.join(root,'scripts'));await cp(new URL('../../scripts/update-runtime-assets.mjs',import.meta.url),path.join(root,'scripts/update-runtime-assets.mjs'));
 await mkdir(path.join(root,'lib/installer'));const {RUNTIME_MODULE_PATHS}=await import('../../lib/installer/runtime-assets.mjs');
 await writeFile(path.join(root,'lib/installer/runtime-assets.mjs'),'export const RUNTIME_MODULE_PATHS=Object.freeze('+JSON.stringify([...RUNTIME_MODULE_PATHS,'lib/runtime/install-only.mjs'].sort())+');');
 for(const bytes of ['export const install=1;','export const install=2;']){
  await writeFile(path.join(root,'lib/runtime/install-only.mjs'),bytes);const result=spawnSync(process.execPath,[path.join(root,'scripts/update-runtime-assets.mjs'),'--root',root],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  for(const runtime of ['lib/runtime','shared/skill/runtime']){assert.equal(await readFile(path.join(root,runtime,'install-only.mjs'),'utf8'),bytes);const api=await import(pathToFileURL(path.join(root,runtime,'bootstrap.mjs')));assert.equal((await api.cooperativeVersions()).runtimeHash,baselineHash);}
 }
});
test('cooperative hash changes when the Claude adapter Git query dependency changes',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'arc-transitive-hash-'));t.after(()=>rm(root,{recursive:true,force:true}));
 for(const name of ['lib/runtime','lib/policy'])await cp(new URL('../../'+name,import.meta.url),path.join(root,name),{recursive:true});
 const api=await import(pathToFileURL(path.join(root,'lib/runtime/bootstrap.mjs'))),before=(await api.cooperativeVersions()).runtimeHash,filename=path.join(root,'lib/runtime/git-query.mjs');
 await writeFile(filename,Buffer.concat([await readFile(filename),Buffer.from('\n// transitive gate behavior changed\n')]));assert.notEqual((await api.cooperativeVersions()).runtimeHash,before);
});

test('HSR: canonical and deployed policy/runtime versions agree',async()=>{
 assert.notEqual(baselineHash,historicalRuntimeHash);assert.notEqual(baselineHash,previousRuntimeHash);const versions=[];for(const runtime of ['lib/runtime/','shared/skill/runtime/'])versions.push(await(await import(new URL('../../'+runtime+'bootstrap.mjs',import.meta.url))).cooperativeVersions());assert.deepEqual(versions[1],versions[0]);
});
