import test from 'node:test';import assert from 'node:assert/strict';
import path from 'node:path';
const windows=process.platform==='win32';
const absoluteFixture=(...parts)=>path.join(windows?'C:\\':'/',...parts);
const tempRoot=prefix=>fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),prefix));
const api=await import('../../lib/installer/targets.mjs').catch(()=>({}));
import * as targetErrors from '../../lib/installer/target-errors.mjs';
test('Codex resolves default, tilde and relative CODEX_HOME',()=>{assert.equal(typeof api.resolveTarget,'function');assert.equal(api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{}}).home,absoluteFixture('users','test','.codex'));assert.equal(api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{CODEX_HOME:'~/custom'}}).home,absoluteFixture('users','test','custom'));assert.equal(api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{CODEX_HOME:'relative'},cwd:absoluteFixture('work')}).home,absoluteFixture('work','relative'));assert.throws(()=>api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{CODEX_HOME:' '}}),{code:'ARC_TARGET_CONFIGURATION'});});
test('Claude accepts only its default equivalent absolute config root',()=>{for(const value of [undefined,absoluteFixture('users','test','.claude'),'~/.claude'])assert.equal(api.resolveTarget('claude',{userHome:absoluteFixture('users','test'),env:value===undefined?{}:{CLAUDE_CONFIG_DIR:value}}).home,absoluteFixture('users','test','.claude'));for(const value of ['', 'relative',absoluteFixture('elsewhere')])assert.throws(()=>api.resolveTarget('claude',{userHome:absoluteFixture('users','test'),env:{CLAUDE_CONFIG_DIR:value}}),{code:'ARC_TARGET_CONFIGURATION'});});
for(const platform of ['codex','claude'])test(`${platform} does not read the other environment setting`,()=>{const forbidden=platform==='codex'?'CLAUDE_CONFIG_DIR':'CODEX_HOME';const env=new Proxy({userHome:absoluteFixture('users','test'),env:{}},{get(target,key){if(key===forbidden||key==='HOME')throw Error('Other platform inspected');return target[key];},has(target,key){if(key===forbidden||key==='HOME')throw Error('Other platform inspected');return key in target;}});assert.equal(api.resolveTarget(platform,{userHome:absoluteFixture('users','test'),env,cwd:absoluteFixture('work')}).platform,platform);});
test('target carries profile/global/external policy and rejects root or unknown platforms',()=>{const c=api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{}}),a=api.resolveTarget('claude',{userHome:absoluteFixture('users','test'),env:{}});assert.equal(c.profileNames.length,6);assert.equal(a.payloadPrefix,'claude');assert.ok(Object.isFrozen(a));assert.deepEqual(a.profileNames,['arc-scouter.md','arc-architect.md','arc-planner.md','arc-implementer.md','arc-tester.md','arc-reviewer.md']);assert.throws(()=>{a.platform='codex';},TypeError);assert.ok(c.globalPaths.includes(absoluteFixture('users','test','.codex','config.toml')));assert.deepEqual(a.globalPaths,[absoluteFixture('users','test','.claude','CLAUDE.md'),absoluteFixture('users','test','.claude','settings.json')]);assert.equal(c.externalPolicy,undefined);assert.equal(a.externalPolicy,undefined);assert.throws(()=>api.resolveTarget('all',{userHome:absoluteFixture('users','test'),env:{}}),{code:'ARC_TARGET_CONFIGURATION'});assert.throws(()=>api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{CODEX_HOME:'~'}}),{code:'ARC_TARGET_CONFIGURATION'});});
test('target rejects the POSIX filesystem root',{skip:windows&&'This fixture uses a POSIX root; the Windows drive-root rule belongs to J65'},()=>{
 assert.throws(()=>api.resolveTarget('codex',{userHome:absoluteFixture('users','test'),env:{CODEX_HOME:'/'}}),{code:'ARC_TARGET_CONFIGURATION'});
});
test('userHome is validated independently of env.HOME and relative Codex uses explicit cwd',()=>{for(const userHome of [undefined,'','relative',42])assert.throws(()=>api.resolveTarget('codex',{userHome,env:{HOME:absoluteFixture('ignored')}}),{code:'ARC_TARGET_CONFIGURATION'});assert.equal(api.resolveTarget('codex',{userHome:absoluteFixture('users','separate'),env:{HOME:absoluteFixture('ignored'),CODEX_HOME:'custom'},cwd:absoluteFixture('selected-cwd')}).home,absoluteFixture('selected-cwd','custom'));assert.throws(()=>api.resolveTarget('codex',{userHome:absoluteFixture('users','separate'),env:{CODEX_HOME:'custom'},cwd:'relative'}),{code:'ARC_TARGET_CONFIGURATION'});});
import fs from 'node:fs';
import os from 'node:os';
import {TargetConfigurationError} from '../../lib/installer/target-errors.mjs';
import {expandHostPath,openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
const native=loadNative({artifactDirectory:'build/native'});
const nativeSafeFs={openRoot:p=>openRoot(p,{native}),expandHostPath:p=>expandHostPath(p,{native})};
import {createTestRegistries} from './fixtures/platforms/zeta.mjs';
import {installTargets} from '../../lib/installer/install.mjs';
import {capturePlanSnapshot} from '../../lib/installer/transaction.mjs';

const statFixture={dev:1n,ino:2n,mode:0o40700n,size:0n,atimeNs:0n,mtimeNs:0n,ctimeNs:0n,aclDigest:'acl'};
const caseAliases=()=>new Map([['C:\\a\\File',statFixture],['C:\\a\\file',statFixture]]);

test('win32 metadata carries aclDigest and identity compares it',()=>{
 const a=api.metadataOf(statFixture,'win32'),b={...a,aclDigest:'different'};
 assert.equal(a.aclDigest,'acl');
 assert.equal(api.sameIdentity(a,b,'win32'),false);
 assert.equal(api.sameIdentity(a,b,'darwin'),true);
});

test('darwin metadata is unchanged',()=>{
 assert.deepEqual(Object.keys(api.metadataOf(statFixture,'darwin')),['dev','ino','mode','size','atimeNs','mtimeNs','ctimeNs']);
});

test('win32 case alias fails',()=>{
 assert.throws(()=>api.assertNoCaseAliases(caseAliases(),'win32'),{name:TargetConfigurationError.name,message:/Path case alias detected: /});
});

test('win32 inspection rejects an alias of a previously inspected path',()=>{
 const snapshot=new Map([['C:\\a\\File',{...statFixture,type:'directory'}]]);
 const directory={lstat:()=>statFixture,openDir:()=>directory,stat:()=>statFixture,close(){}};
 const safeFs={expandHostPath:()=> 'C:\\a\\File',openRoot:()=>directory};
 assert.throws(()=>api.inspectPath(safeFs,'C:\\a\\file',{kind:'directory',snapshot,platform:'win32'}),{
  name:TargetConfigurationError.name,message:/Path case alias detected: /
 });
});

test('win32 hard links are allowed',()=>{
 assert.doesNotThrow(()=>api.assertNoCaseAliases(new Map([['C:\\a\\x',statFixture],['C:\\a\\y',statFixture]]),'win32'));
});

test('no case alias check on darwin and linux',()=>{
 for(const platform of ['darwin','linux'])assert.doesNotThrow(()=>api.assertNoCaseAliases(caseAliases(),platform));
});

function checkWindowsWalk({absolute,expanded,expectedParts}){
 const openedRoots=[], visited=[], snapshot=new Map();
 const metadata=statFixture;
 const file={...metadata,ino:3n,mode:0o100600n};
 const directory={
  lstat(name){visited.push(name);return name==='CLAUDE.md'?file:metadata;},
  openDir(){return directory;},
  stat(){return metadata;},
  close(){},
  openFile(){return {stat:()=>file,readAll:()=>Buffer.alloc(0),close(){}};}
 };
 const safeFs={
  expandHostPath(input){assert.equal(input,absolute);return expanded;},
  openRoot(root){openedRoots.push(root);return directory;}
 };
 assert.deepEqual(api.inspectPath(safeFs,absolute,{kind:'file',platform:'win32',snapshot}),{exists:true,type:'file'});
 assert.deepEqual(openedRoots,['C:\\']);
 assert.deepEqual(visited,expectedParts);
 assert.equal(snapshot.get(absolute).aclDigest,'acl');
}

test('win32 inspection walks from the drive root by component',()=>{
 const absolute='C:\\Users\\x\\.claude\\CLAUDE.md';
 checkWindowsWalk({absolute,expanded:absolute,expectedParts:['Users','x','.claude','CLAUDE.md']});
});

test('win32 inspection expands an 8.3 start path',()=>{
 checkWindowsWalk({
  absolute:'C:\\Users\\LONGUS~1\\.claude\\CLAUDE.md',
  expanded:'C:\\Users\\Long User\\.claude\\CLAUDE.md',
  expectedParts:['Users','Long User','.claude','CLAUDE.md']
 });
});

test('win32 inspection rejects UNC before opening',()=>{
 const openedRoots=[];
 const safeFs={openRoot(root){openedRoots.push(root);throw Error('Unexpected root open');}};
 assert.throws(
  ()=>api.inspectPath(safeFs,'\\\\server\\share\\CLAUDE.md',{kind:'file',platform:'win32'}),
  {name:TargetConfigurationError.name,message:'Unsafe destination component'}
 );
 assert.deepEqual(openedRoots,[]);
});
test('cycle-rule modules do not depend on installer targets or installer platforms',()=>{
 const modules=['lib/models/profiles.mjs','lib/models/codex-catalog.mjs','lib/models/catalog-anthropic.mjs','lib/installer/runtime-config.mjs','lib/installer/global-config.mjs',...fs.readdirSync(new URL('../../lib/platforms/formats/',import.meta.url)).filter(name=>name.endsWith('.mjs')).map(name=>`lib/platforms/formats/${name}`)];
 for(const name of modules){
  const source=fs.readFileSync(new URL(`../../${name}`,import.meta.url),'utf8');
  for(const [,specifier]of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)){
   if(!specifier.startsWith('.'))continue;
   const dependency=new URL(specifier,new URL(`../../${name}`,import.meta.url));
   assert.notEqual(dependency.pathname,new URL('../../lib/installer/targets.mjs',import.meta.url).pathname,`${name} imports installer targets`);
   assert.ok(!dependency.pathname.startsWith(new URL('../../lib/platforms/',import.meta.url).pathname),`${name} imports installer platforms`);
  }
 }
});
test('format errors preserve the shared TargetConfigurationError identity and cause',async()=>{
 const location=new URL('../../lib/installer/target-errors.mjs',import.meta.url);
 assert.ok(fs.existsSync(location),'TargetConfigurationError needs an independent leaf module');
 const {TargetConfigurationError}=await import(location);
 assert.equal(api.TargetConfigurationError,TargetConfigurationError);
 const cause=new Error('original'),error=new TargetConfigurationError('invalid target',{cause});
 assert.ok(error instanceof Error);assert.equal(error.name,'TargetConfigurationError');assert.equal(error.code,'ARC_TARGET_CONFIGURATION');assert.equal(error.message,'invalid target');assert.equal(error.cause,cause);
 for(const format of ['toml','markdown']){
  const {renameForRouting}=await import(`../../lib/platforms/formats/${format}.mjs`);
  assert.throws(()=>renameForRouting(Buffer.alloc(0),'arc_scouter','invalid revision'),error=>error instanceof api.TargetConfigurationError&&error.message==='Composite revision cannot be tagged'&&error.code==='ARC_TARGET_CONFIGURATION');
 }
});
test('resolveTargets separates unresolved homes',()=>{
 assert.equal(typeof api.resolveTargets,'function');
 const {targets,unresolved}=api.resolveTargets({userHome:absoluteFixture('users','test'),env:{CLAUDE_CONFIG_DIR:absoluteFixture('x')}});
 assert.deepEqual(Object.keys(targets),['codex','gemini','grok']);
 assert.equal(targets.codex.home,absoluteFixture('users','test','.codex'));
 assert.equal(unresolved.length,1);assert.equal(unresolved[0].platform,'claude');
 assert.equal(unresolved[0].error.code,'ARC_TARGET_CONFIGURATION');
});
test('resolveTarget uses injected registry',()=>{
 const {platforms}=createTestRegistries();
 const target=api.resolveTarget('zeta',{platforms,userHome:absoluteFixture('users','test'),env:{ZETA_HOME:absoluteFixture('custom','zeta')}});
 assert.equal(target.home,absoluteFixture('custom','zeta'));assert.equal(target.payloadPrefix,'zeta');
 assert.equal(target.instructionPath,absoluteFixture('custom','zeta','ZETA.md'));
 assert.equal(target.runtimeConfigPath,absoluteFixture('custom','zeta','settings.json'));
 assert.deepEqual(target.profileNames,['arc-scouter.md','arc-architect.md','arc-planner.md','arc-implementer.md','arc-tester.md','arc-reviewer.md']);
 assert.deepEqual(target.globalPaths,[absoluteFixture('custom','zeta','ZETA.md'),absoluteFixture('custom','zeta','settings.json')]);
 assert.ok(Object.isFrozen(target));assert.ok(Object.isFrozen(target.profileNames));assert.ok(Object.isFrozen(target.globalPaths));
 assert.equal(typeof api.resolveTargets,'function');
 const resolved=api.resolveTargets({platforms,userHome:absoluteFixture('users','test'),env:{ZETA_HOME:absoluteFixture('custom','zeta')}});
 assert.deepEqual(Object.keys(resolved.targets),['claude','codex','zeta']);assert.deepEqual(resolved.unresolved,[]);
});
test('install order follows anchorOrder',async t=>{
 const userHome=tempRoot('arc-anchor-order-');
 t.after(()=>fs.rmSync(userHome,{recursive:true,force:true}));
 const {platforms}=createTestRegistries(),safeFs=nativeSafeFs;
 const plans=['zeta','claude','codex'].map(platform=>{
  const home=path.join(userHome,'.'+platform),plan={target:{platform,home,userHome},skipGlobal:true,generated:{skill:new Map([['SKILL.md',Buffer.from(platform)]]),profiles:new Map()},globalChanges:[],managedPaths:[path.join(home,'skills','arc')],externalPaths:[],snapshot:new Map(),summary:[]};
  capturePlanSnapshot(plan,{safeFs});return plan;
 });
 const executed=[],result=await installTargets(plans,{safeFs,platforms,hooks:{fault({phase,plan}){if(phase==='before-prepare')executed.push(plan.target.platform);}}});
 assert.deepEqual(result.results.map(({platform,status})=>({platform,status})),[{platform:'claude',status:'installed'},{platform:'codex',status:'installed'},{platform:'zeta',status:'installed'}]);
 assert.deepEqual(executed,['claude','codex','zeta']);
 for(const platform of ['codex','claude','zeta'])assert.equal(fs.readFileSync(path.join(userHome,'.'+platform,'skills/arc/SKILL.md'),'utf8'),platform);
});
test('ancestor sibling changes do not invalidate the opened directory identity',t=>{
 const base=tempRoot('arc-ancestor-');t.after(()=>fs.rmSync(base,{recursive:true,force:true}));fs.mkdirSync(base+'/ancestor');fs.mkdirSync(base+'/ancestor/target');let changed=false;
 function wrap(handle){return new Proxy(handle,{get(target,key){if(key==='openDir')return name=>{if(name==='ancestor'&&!changed){changed=true;fs.mkdirSync(base+'/ancestor/sibling');}return wrap(target.openDir(name));};const member=target[key];return typeof member==='function'?member.bind(target):member;}});}
 const result=api.inspectPath({...nativeSafeFs,openRoot:p=>wrap(nativeSafeFs.openRoot(p))},base+'/ancestor/target',{kind:'directory'});assert.equal(result.exists,true);assert.equal(changed,true);
});
test('ancestor replacement and symlink swaps remain rejected',t=>{
 const base=tempRoot('arc-ancestor-swap-');t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 for(const symlink of [false,true]){fs.mkdirSync(base+'/ancestor');fs.mkdirSync(base+'/ancestor/target');fs.mkdirSync(base+'/outside');let swapped=false;
 function wrap(handle){return new Proxy(handle,{get(target,key){if(key==='openDir')return name=>{if(name==='ancestor'&&!swapped){swapped=true;fs.renameSync(base+'/ancestor',base+'/saved');if(symlink)fs.symlinkSync(windows?path.join(base,'outside'):'outside',base+'/ancestor',windows?'junction':'dir');else{fs.mkdirSync(base+'/ancestor');fs.mkdirSync(base+'/ancestor/target');}}return wrap(target.openDir(name));};const member=target[key];return typeof member==='function'?member.bind(target):member;}});}
 assert.throws(()=>api.inspectPath({...nativeSafeFs,openRoot:p=>wrap(nativeSafeFs.openRoot(p))},base+'/ancestor/target',{kind:'directory'}),{code:'ARC_TARGET_CONFIGURATION'});fs.rmSync(base+'/ancestor',{recursive:true,force:true});fs.rmSync(base+'/saved',{recursive:true});fs.rmSync(base+'/outside',{recursive:true});}
});

// A fake folder chain whose one file cannot be opened, as a file held without sharing.
function lockedSafeFs(lockedName,code){
 const fileStat={...statFixture,mode:0o100600n,ino:3n};
 const tree={'C:\\':['a'],a:['free','sub'],sub:['locked']};
 const directory=name=>({
  lstat:child=>['free','locked'].includes(child)?fileStat:statFixture,
  openDir:child=>directory(child),stat:()=>statFixture,readDir:()=>tree[name],close(){},
  openFile(child){
   if(child===lockedName)throw Object.assign(Error(`injected ${code}`),{code});
   return{stat:()=>fileStat,readAll:()=>Buffer.from('x'),close(){}};
  },
 });
 return{expandHostPath:p=>p,openRoot:()=>directory('C:\\')};
}
for(const[label,filename,options]of[['a file target','C:\\a\\sub\\locked',{kind:'file',read:true}],['a file inside an inspected tree','C:\\a',{kind:'directory',tree:true}]])test(`win32 EBUSY on ${label} reports file_in_use with the locked file`,()=>{
 let error;try{api.inspectPath(lockedSafeFs('locked','EBUSY'),filename,{...options,platform:'win32'});}catch(caught){error=caught;}
 assert.ok(error instanceof api.TargetConfigurationError,String(error));
 assert.equal(error.code,'ARC_INSTALL_FILE_IN_USE',error.message);
 assert.equal(error.reason,'file_in_use');
 assert.equal(error.path,'C:\\a\\sub\\locked');
 assert.equal(error.message,'File in use: C:\\a\\sub\\locked. Close the program using it and run again.');
 assert.equal(error.cause.code,'EBUSY');
});
test('other inspection failures and POSIX EBUSY stay configuration errors',()=>{
 for(const[platform,code,filename]of[['win32','EACCES','C:\\a'],['linux','EBUSY','/a']]){
  assert.throws(()=>api.inspectPath(lockedSafeFs('locked',code),filename,{kind:'directory',tree:true,platform}),error=>{
   assert.equal(error.code,'ARC_TARGET_CONFIGURATION');assert.equal(error.reason,undefined);
   assert.equal(error.message,`Cannot inspect destination ${filename}: injected ${code}`);return true;
  });
 }
});
test('the file_in_use error carries the shared notice',()=>{
 const cause=Object.assign(Error('busy'),{code:'EBUSY'}),error=new targetErrors.TargetFileInUseError('C:\\a\\x',cause);
 assert.ok(error instanceof api.TargetConfigurationError);
 assert.equal(error.message,targetErrors.fileInUseMessage('C:\\a\\x'));
 assert.equal(error.cause,cause);
});
