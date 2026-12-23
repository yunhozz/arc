import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {openRoot,DirectoryHandle,FileHandle} from '../../lib/safe-fs/index.mjs';
import {isPrivate} from '../../lib/safe-fs/private-dir.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
const native=loadNative({artifactDirectory:'build/native'});

test('T5 prerequisite: a destination appearing after inspection must retain its bytes', t => {
  const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-transaction-race-')));
  t.after(()=>removeTree(directory));
  fs.mkdirSync(path.join(directory,'stage'));
  fs.writeFileSync(path.join(directory,'stage','prepared'),'installer bytes');
  const target=openRoot(directory,{native}),stage=target.openDir('stage');
  t.after(()=>{stage.close();target.close();});
  assert.throws(()=>target.lstat('profile'),{code:'ENOENT'});
  // A user-owned regular file appears in the slot after the last validation.
  fs.writeFileSync(path.join(directory,'profile'),'new user bytes');
  assert.throws(()=>stage.renameNoReplaceTo('prepared',target,'profile'),{code:'EEXIST'});
  assert.equal(fs.readFileSync(path.join(directory,'profile'),'utf8'),'new user bytes');
});
import {TargetFileInUseError} from '../../lib/installer/target-errors.mjs';
const windows=process.platform==='win32';
const {installTargets}=await import('../../lib/installer/install.mjs');
const transaction=await import('../../lib/installer/transaction.mjs').catch(()=>({}));
const safeFs={openRoot:p=>openRoot(p,{native})};
export function transactionFixture(t,platform='codex'){
 const userHome=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc-t5-')));t.after(()=>removeTree(userHome));
 const home=userHome+'/'+(platform==='codex'?'.codex':'.claude');fs.mkdirSync(home+'/agents',{recursive:true});fs.mkdirSync(home+'/skills/arc',{recursive:true});
 fs.writeFileSync(home+'/skills/arc/SKILL.md','old skill');fs.writeFileSync(home+'/agents/arc-implementer.'+(platform==='codex'?'toml':'md'),'old profile',{mode:0o640});fs.writeFileSync(home+'/agents/user-profile','user-owned');
 const target={platform,home,userHome,profileNames:['arc-implementer.'+(platform==='codex'?'toml':'md')],globalPaths:[],externalPolicy:{skills:[],includeShared:false}};
 const snapshot=new Map();return{userHome,home,target,snapshot};
}
function simplePlan(fixture){return{target:fixture.target,skipGlobal:true,generated:{skill:new Map([['SKILL.md',Buffer.from('new skill')]]),profiles:new Map([[fixture.target.profileNames[0],Buffer.from('new profile')]])},globalChanges:[],managedPaths:[fixture.home+'/skills/arc',fixture.home+'/agents/'+fixture.target.profileNames[0]],externalPaths:[],snapshot:fixture.snapshot,summary:[]};}
test('transaction publishes verified buffers without persistent backups and preserves user profiles',t=>{
 const f=transactionFixture(t);assert.equal(typeof transaction.applyTransaction,'function');const plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});
 const result=transaction.applyTransaction(plan,{safeFs});
 assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'new skill');assert.equal(fs.readFileSync(f.home+'/agents/'+f.target.profileNames[0],'utf8'),'new profile');assert.equal(fs.readFileSync(f.home+'/agents/user-profile','utf8'),'user-owned');
 assert.deepEqual(result.residualPaths,[]);assert.equal(result.cleanupError,null);assert.equal(fs.existsSync(f.home+'/backups'),false);for(const group of ['skills','agents'])assert.equal(fs.readdirSync(f.home+'/'+group).some(n=>n.startsWith('.arc-')),false);
});
test('drift before transaction creates no backup or stage',t=>{const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});fs.writeFileSync(f.home+'/skills/arc/SKILL.md','user edit');assert.throws(()=>transaction.applyTransaction(plan,{safeFs}),{code:'ARC_INSTALL_DRIFT'});assert.equal(fs.existsSync(f.home+'/backups'),false);assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'user edit');});
test('fault after publish rolls back prior bytes and metadata',t=>{const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});assert.throws(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-publish')throw Error('injected');}}}),{code:'ARC_INSTALL_FAILED'});assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'old skill');assert.equal(fs.readFileSync(f.home+'/agents/'+f.target.profileNames[0],'utf8'),'old profile');});
test('rollback conflict retains new user content and reports absolute recovery paths',t=>{const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let replaced=false;let failure;try{transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-publish'&&!replaced){replaced=true;fs.renameSync(event.path,event.path+'-installed');fs.mkdirSync(event.path);fs.writeFileSync(event.path+'/user','do not delete');throw Error('injected conflict');}}}});}catch(error){failure=error;}assert.equal(failure.code,'ARC_INSTALL_RECOVERY');assert.ok(failure.residualPaths.every(p=>path.isAbsolute(p)));assert.equal(fs.readFileSync(f.home+'/skills/arc/user','utf8'),'do not delete');assert.ok(failure.residualPaths.some(p=>fs.existsSync(p)));});
test('drift injected before staging is rejected before replacing user bytes',t=>{const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let changed=false;assert.throws(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='before-stage'&&!changed){changed=true;fs.writeFileSync(f.home+'/skills/arc/SKILL.md','new user edit');}}}}),{code:'ARC_INSTALL_DRIFT'});assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'new user edit');});
for(const phase of ['before-prepare','before-stage','after-stage','before-preserve','after-preserve','before-publish','after-publish'])test(`fault boundary ${phase} preserves original target and user profiles`,t=>{const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let triggered=false;assert.throws(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase===phase&&!triggered){triggered=true;throw Error('boundary failure');}}}}));assert.equal(triggered,true);for(const group of ['skills','agents'])assert.equal(fs.readdirSync(f.home+'/'+group).some(n=>n.startsWith('.arc-stage-')),false);assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'old skill');assert.equal(fs.readFileSync(f.home+'/agents/user-profile','utf8'),'user-owned');});
test('new targets are removed from their public names after rollback',t=>{const f=transactionFixture(t),plan=simplePlan(f);fs.rmSync(f.home+'/skills/arc',{recursive:true});transaction.capturePlanSnapshot(plan,{safeFs});assert.throws(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-publish')throw Error('rollback');}}}));assert.equal(fs.existsSync(f.home+'/skills/arc'),false);});
test('rollback prunes only empty parents created by the transaction', t => {
 const fixture=transactionFixture(t),plan=simplePlan(fixture);
 const temporary=fixture.home+'/temporary',existing=fixture.home+'/existing',occupied=fixture.home+'/occupied/nested';
 fs.mkdirSync(existing);
 const files=[temporary+'/nested/profile',existing+'/profile',occupied+'/profile'];
 plan.managedPaths=files;
 transaction.capturePlanSnapshot(plan,{safeFs});
 assert.throws(()=>transaction.applyTransaction(plan,{
  safeFs,
  specs:files.map(path=>({path,bytes:Buffer.from('installer bytes')})),
  hooks:{fault(event){
   if(event.phase==='after-publish'&&event.path===files[2]){
    fs.writeFileSync(occupied+'/user','user bytes');
    throw Error('injected rollback');
   }
  }},
 }),{code:'ARC_INSTALL_FAILED',rollback:'restored'});
 assert.equal(fs.existsSync(temporary),false);
 assert.deepEqual(fs.readdirSync(existing),[]);
 assert.deepEqual(fs.readdirSync(occupied),['user']);
 assert.equal(fs.readFileSync(occupied+'/user','utf8'),'user bytes');
});
test('successful publish cleanup failure keeps new files and reports the owned stage',t=>{
 const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let rollback=false,deleted=false;
 const result=transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='before-rollback')rollback=true;if(event.phase==='after-cleanup-item'&&!deleted){deleted=true;throw Error('cleanup interrupted after deletion');}}}});
 assert.equal(deleted,true);assert.equal(rollback,false);assert.ok(result.cleanupError);assert.ok(result.residualPaths.length);assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'new skill');assert.equal(fs.readFileSync(f.home+'/agents/'+f.target.profileNames[0],'utf8'),'new profile');assert.equal(fs.existsSync(f.home+'/backups'),false);
});
test('unknown injected stage entries survive and produce cleanup error',t=>{
 const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let injected;
 const result=transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-publish'&&!injected){const stage=fs.readdirSync(f.home+'/skills').find(n=>n.startsWith('.arc-stage-'));injected=path.join(f.home,'skills',stage,'user');fs.writeFileSync(injected,'external bytes');}}}});
 assert.ok(result.cleanupError);assert.ok(result.residualPaths.includes(path.dirname(injected)));assert.equal(fs.readFileSync(injected,'utf8'),'external bytes');assert.equal(fs.readFileSync(f.home+'/skills/arc/SKILL.md','utf8'),'new skill');
});
test('parent namespace replacement retains stage in detached parent and reports recovery cause',{skip:windows&&'Windows refuses to rename a folder that holds open handles; see the win32 parent rename case'},t=>{const f=transactionFixture(t),plan=simplePlan(f);plan.generated.profiles.set('arc-reviewer.toml',Buffer.from('reviewer'));plan.managedPaths.push(f.home+'/agents/arc-reviewer.toml');transaction.capturePlanSnapshot(plan,{safeFs});let swapped=false,failure;try{transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-stage'&&path.basename(event.path)==='arc-implementer.toml'&&!swapped){swapped=true;fs.renameSync(f.home+'/agents',f.home+'/detached-agents');fs.mkdirSync(f.home+'/agents');fs.writeFileSync(f.home+'/agents/user','replacement occupant');}}}});}catch(error){failure=error;}assert.equal(failure.code,'ARC_INSTALL_CLEANUP');assert.equal(failure.cause.code,'ARC_INSTALL_DRIFT');assert.match(failure.message,/namespace/i);const stage=fs.readdirSync(f.home+'/detached-agents').find(name=>name.startsWith('.arc-stage-'));assert.equal(fs.readFileSync(f.home+'/detached-agents/'+stage+'/prepared-1','utf8'),'new profile');assert.ok(failure.residualPaths.includes(f.home+'/agents/'+stage));assert.equal(fs.readFileSync(f.home+'/agents/user','utf8'),'replacement occupant');assert.equal(fs.existsSync(f.home+'/agents/arc-reviewer.toml'),false);});
test('parent namespace swap at publication is detected using held parent identity',{skip:windows&&'Windows refuses to rename a folder that holds open handles; see the win32 parent rename case'},t=>{const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let swapped=false;assert.throws(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='before-publish'&&!swapped){swapped=true;fs.renameSync(f.home+'/skills',f.home+'/detached-skills');fs.mkdirSync(f.home+'/skills');fs.writeFileSync(f.home+'/skills/user','replacement occupant');}}}}),{code:'ARC_INSTALL_RECOVERY'});assert.equal(swapped,true);assert.equal(fs.readFileSync(f.home+'/skills/user','utf8'),'replacement occupant');assert.equal(fs.existsSync(f.home+'/skills/arc'),false);const stage=fs.readdirSync(f.home+'/detached-skills').find(name=>name.startsWith('.arc-stage-'));assert.equal(fs.readFileSync(f.home+'/detached-skills/'+stage+'/previous-0/SKILL.md','utf8'),'old skill');});
test('after-publish parent swap retains previous entry in detached stage and reports failed rollback',{skip:windows&&'Windows refuses to rename a folder that holds open handles; see the win32 parent rename case'},t=>{
 const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});let failure,swapped=false;try{transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-publish'&&!swapped){swapped=true;fs.renameSync(f.home+'/skills',f.home+'/detached-skills');fs.mkdirSync(f.home+'/skills');fs.writeFileSync(f.home+'/skills/user','replacement occupant');}}}});}catch(error){failure=error;}
 assert.equal(failure.code,'ARC_INSTALL_RECOVERY');assert.equal(failure.rollback,'failed');assert.deepEqual(failure.detachedParents,[f.home+'/skills']);assert.equal(fs.readFileSync(f.home+'/skills/user','utf8'),'replacement occupant');assert.equal(fs.existsSync(f.home+'/detached-skills/arc'),false);const stage=fs.readdirSync(f.home+'/detached-skills').find(name=>name.startsWith('.arc-stage-'));assert.equal(fs.readFileSync(f.home+'/detached-skills/'+stage+'/previous-0/SKILL.md','utf8'),'old skill');assert.ok(failure.residualPaths.includes(f.home+'/skills/'+stage));
});

test('normal completion cleans target-home global stages',t=>{const f=transactionFixture(t),plan=simplePlan(f),global=f.home+'/AGENTS.md';fs.writeFileSync(global,'old notes');plan.globalChanges=[{path:global,content:Buffer.from('new notes')}];plan.managedPaths.push(global);transaction.capturePlanSnapshot(plan,{safeFs});const result=transaction.applyTransaction(plan,{safeFs});assert.deepEqual(result.residualPaths,[]);assert.equal(fs.readdirSync(f.home).some(n=>n.startsWith('.arc-stage-')),false);assert.equal(fs.readFileSync(global,'utf8'),'new notes');});

// Runs the win32 branches on every host; a real Windows run keeps the native permission calls.
const win32SafeFs=overrides=>({openRoot:safeFs.openRoot,...(windows?{}:{isPrivate:()=>true,copySecurity:()=>{}}),...overrides});
const nativeError=code=>Object.assign(new Error(`injected ${code}`),{code});
const skillPath=f=>path.join(f.home,'skills','arc');
const profilePath=f=>path.join(f.home,'agents',f.target.profileNames[0]);
function captured(t){const f=transactionFixture(t),plan=simplePlan(f);transaction.capturePlanSnapshot(plan,{safeFs});return{f,plan};}
function failureOf(action){try{action();}catch(error){return error;}assert.fail('Missing expected failure');}
function assertUntouched(f){
 assert.equal(fs.readFileSync(path.join(skillPath(f),'SKILL.md'),'utf8'),'old skill');assert.equal(fs.readFileSync(profilePath(f),'utf8'),'old profile');
 for(const group of ['skills','agents'])assert.equal(fs.readdirSync(path.join(f.home,group)).some(n=>n.startsWith('.arc-stage-')),false,group);
}
function failRename(t,matches,code){
 const original=DirectoryHandle.prototype.renameNoReplaceTo,calls=[];
 t.mock.method(DirectoryHandle.prototype,'renameNoReplaceTo',function(name,destination,newName){
  if(matches(name,newName)){calls.push(name);throw nativeError(code);}
  return original.call(this,name,destination,newName);
 });
 return calls;
}
function assertInUse(error,target,code){
 assert.equal(error.code,'ARC_INSTALL_FILE_IN_USE',error.message);assert.equal(error.reason,'file_in_use');assert.equal(path.normalize(error.path),target);
 assert.equal(error.message,`File in use: ${error.path}. Close the program using it and run again.`);assert.equal(error.cause.code,code);
}
// A real Windows run names the file the planning read could not open; other hosts only know the managed path.
const unreadPath=f=>windows?path.join(skillPath(f),'SKILL.md'):skillPath(f);
const isPreserve=name=>(_,newName)=>newName===name,isPublish=name=>from=>from===name;

test('symlink entries are restored with their recorded link kind',t=>{
 const f=transactionFixture(t),links=[],target=path.join(f.home,'linked');
 t.mock.method(DirectoryHandle.prototype,'symlink',function(link,name,kind){links.push([link,name,kind]);});
 const tree=new Map([['directory-link',{type:'symlink',link:'elsewhere',linkKind:'junction'}]]);
 // The link itself is not created, so only the requested kind is observed here.
 failureOf(()=>transaction.applyTransaction({target:f.target,snapshot:new Map(),managedPaths:[target],externalPaths:[]},{safeFs,specs:[{path:target,tree}],hooks:{fault(event){if(event.phase==='after-stage')throw Error('stop');}}}));
 assert.deepEqual(links,[['elsewhere','directory-link','junction']]);
});
for(const[label,matches,target]of[['preserving',isPreserve('previous-0'),skillPath],['publishing',isPublish('prepared-1'),profilePath]])for(const code of ['EBUSY','EACCES','EPERM'])test(`win32 ${code} while ${label} a target reports file_in_use, rolls back and does not retry`,t=>{
 const{f,plan}=captured(t),calls=failRename(t,matches,code);
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32'}));
 assertInUse(error,target(f),code);assert.equal(error.rollback,'restored');assert.equal(calls.length,1);assertUntouched(f);
});
for(const[code,expected]of[['EBUSY','ARC_INSTALL_FILE_IN_USE'],['EACCES','ARC_INSTALL_FAILED'],['EPERM','ARC_INSTALL_FAILED']])test(`win32 ${code} during staging reports ${expected}`,t=>{
 const{f,plan}=captured(t),original=DirectoryHandle.prototype.openFile;
 t.mock.method(DirectoryHandle.prototype,'openFile',function(name,options){const file=original.call(this,name,options);if(name==='prepared-1'&&options?.createExclusive){file.close();throw nativeError(code);}return file;});
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32'}));
 assert.equal(error.code,expected,error.message);assert.equal(error.rollback,'restored');assertUntouched(f);
});
test('win32 EBUSY while verifying targets reports file_in_use before staging',t=>{
 const{f,plan}=captured(t);
 const mocked=t.mock.method(FileHandle.prototype,'readAll',()=>{throw nativeError('EBUSY');});
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32'}));
 mocked.mock.restore();
 assertInUse(error,unreadPath(f),'EBUSY');assert.equal(error.rollback,'not-needed');assertUntouched(f);
});
test('snapshot check reports file_in_use for a win32 sharing violation and drift on POSIX',t=>{
 const{f,plan}=captured(t);
 t.mock.method(FileHandle.prototype,'readAll',()=>{throw nativeError('EBUSY');});
 const error=failureOf(()=>transaction.assertPlanSnapshot(plan,{safeFs,platform:'win32'}));
 assertInUse(error,unreadPath(f),'EBUSY');assert.equal(error.rollback,'not-needed');assert.deepEqual(error.residualPaths,[]);
 const posix=failureOf(()=>transaction.assertPlanSnapshot(plan,{safeFs,platform:'linux'}));
 assert.equal(posix.code,'ARC_INSTALL_DRIFT');assert.equal(posix.reason,undefined);
});
test('win32 EBUSY while rechecking targets after staging keeps the target path and restores',t=>{
 const{f,plan}=captured(t),original=FileHandle.prototype.readAll;let armed=false;
 t.mock.method(FileHandle.prototype,'readAll',function(){if(armed){armed=false;throw nativeError('EBUSY');}return original.call(this);});
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32',hooks:{fault(event){if(event.phase==='after-stage'&&path.normalize(event.path)===profilePath(f))armed=true;}}}));
 assertInUse(error,unreadPath(f),'EBUSY');assert.equal(error.rollback,'restored');assertUntouched(f);
});
test('a planning read that reports file_in_use keeps its file through the snapshot check',t=>{
 const{f,plan}=captured(t),locked=path.join(skillPath(f),'SKILL.md');
 t.mock.method(FileHandle.prototype,'readAll',()=>{throw new TargetFileInUseError(locked,nativeError('EBUSY'));});
 for(const action of[()=>transaction.assertPlanSnapshot(plan,{safeFs,platform:'win32'}),()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32'})]){
  const error=failureOf(action);
  assertInUse(error,locked,'EBUSY');assert.equal(error.rollback,'not-needed');assert.deepEqual(error.residualPaths,[]);
 }
});
test('win32 rollback failure takes precedence over file_in_use',t=>{
 const{plan}=captured(t);failRename(t,(from,to)=>from==='prepared-1'||to==='rollback-installed-0','EBUSY');
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32'}));
 assert.equal(error.code,'ARC_INSTALL_RECOVERY');assert.equal(error.rollback,'failed');assert.equal(error.cause.reason,'file_in_use');
});
test('win32 stage cleanup failure takes precedence over file_in_use',t=>{
 const{plan}=captured(t);failRename(t,isPreserve('previous-0'),'EBUSY');
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs(),platform:'win32',hooks:{fault(event){if(event.phase==='before-cleanup-item')throw Error('cleanup blocked');}}}));
 assert.equal(error.code,'ARC_INSTALL_CLEANUP');assert.equal(error.cause.reason,'file_in_use');
});
test('win32 denied symbolic link creation reports symlink_privilege_required and changes no target',t=>{
 const f=transactionFixture(t),target=skillPath(f);
 t.mock.method(DirectoryHandle.prototype,'symlink',()=>{throw nativeError('EPERM');});
 const tree=new Map([['SKILL.md',{type:'file',mode:0o600n,bytes:Buffer.from('new skill')}],['link',{type:'symlink',link:'SKILL.md',linkKind:'file'}]]);
 const error=failureOf(()=>transaction.applyTransaction({target:f.target,snapshot:new Map(),managedPaths:[target],externalPaths:[]},{safeFs:win32SafeFs(),platform:'win32',specs:[{path:target,tree}]}));
 assert.equal(error.code,'ARC_INSTALL_FAILED',error.message);assert.equal(error.reason,'symlink_privilege_required');
 assert.equal(error.message,'Symbolic link creation requires Developer Mode: enable Developer Mode in Windows Settings or remove the link.');
 assert.equal(error.cause.code,'EPERM');assertUntouched(f);
});
test('win32 refused permission copy rolls back without changing targets',t=>{
 const{f,plan}=captured(t);
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs:win32SafeFs({copySecurity(){throw nativeError('EPERM');}}),platform:'win32'}));
 assert.equal(error.code,'ARC_INSTALL_FAILED',error.message);assert.equal(error.cause.code,'EPERM');assert.equal(error.rollback,'restored');assertUntouched(f);
});
test('POSIX installs do not copy security descriptors and keep denied renames unchanged',{skip:windows&&'POSIX behavior'},t=>{
 const first=captured(t);let copies=0;
 transaction.applyTransaction(first.plan,{safeFs:{...safeFs,copySecurity(){copies++;}}});
 assert.equal(copies,0);
 for(const code of ['EBUSY','EACCES']){
  const{f,plan}=captured(t);failRename(t,isPreserve('previous-0'),code);
  const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs}));
  assert.equal(error.code,'ARC_INSTALL_FAILED');assert.equal(error.cause.code,code);assertUntouched(f);t.mock.restoreAll();
 }
});

const win32Only={skip:!windows&&'Windows permissions and sharing modes'};
const icacls=(...args)=>execFileSync('C:\\Windows\\System32\\icacls.exe',args,{encoding:'utf8'});
const digestOf=(directory,name)=>{const handle=openRoot(directory,{native});try{return handle.lstat(name).aclDigest;}finally{handle.close();}};
test('win32 parent rename is refused while a transaction holds the folder',win32Only,t=>{
 const{f,plan}=captured(t),refused=[];
 transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){
  if(!['after-stage','before-publish','after-publish'].includes(event.phase)||path.normalize(event.path)!==skillPath(f))return;
  assert.throws(()=>fs.renameSync(path.join(f.home,'skills'),path.join(f.home,'detached-skills')),error=>['EACCES','EPERM','EBUSY'].includes(error.code));refused.push(event.phase);
 }}});
 assert.deepEqual(refused,['after-stage','before-publish','after-publish']);assert.equal(fs.readFileSync(path.join(skillPath(f),'SKILL.md'),'utf8'),'new skill');
});
test('win32 install creates current-user-only folders and keeps explicit file entries on reinstall',win32Only,t=>{
 const{f,plan}=captured(t),agents=path.join(f.home,'agents');
 icacls(profilePath(f),'/grant','*S-1-5-32-545:(R)');transaction.capturePlanSnapshot(plan,{safeFs});
 const before=digestOf(agents,f.target.profileNames[0]);
 transaction.applyTransaction(plan,{safeFs});
 assert.equal(digestOf(agents,f.target.profileNames[0]),before);assert.equal(fs.readFileSync(profilePath(f),'utf8'),'new profile');
 const directory=openRoot(skillPath(f),{native});try{assert.equal(isPrivate(directory),true);}finally{directory.close();}
});
test('win32 rejects a permission-only change before replacement',win32Only,t=>{
 const{f,plan}=captured(t);
 assert.throws(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='before-preserve'&&path.normalize(event.path)===skillPath(f))icacls(skillPath(f),'/grant','*S-1-5-32-545:(R)');}}}),{code:'ARC_INSTALL_DRIFT'});
 assertUntouched(f);
});
test('win32 rollback keeps a published folder whose permissions changed',win32Only,t=>{
 const{f,plan}=captured(t);
 const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){if(event.phase==='after-publish'&&path.normalize(event.path)===skillPath(f)){icacls(skillPath(f),'/grant','*S-1-5-32-545:(R)');throw Error('failure after permission change');}}}}));
 assert.equal(error.code,'ARC_INSTALL_RECOVERY',error.message);assert.equal(fs.readFileSync(path.join(skillPath(f),'SKILL.md'),'utf8'),'new skill');
});
test('win32 cleanup keeps a staged item whose permissions changed',win32Only,t=>{
 const{f,plan}=captured(t);let changed;
 const result=transaction.applyTransaction(plan,{safeFs,hooks:{fault(event){
  if(event.phase!=='after-publish'||changed)return;
  const skills=path.join(f.home,'skills'),stage=fs.readdirSync(skills).find(n=>n.startsWith('.arc-stage-'));
  changed=path.join(skills,stage,'previous-0','SKILL.md');icacls(changed,'/grant','*S-1-5-32-545:(R)');
 }}});
 assert.equal(result.cleanupError?.code,'ARC_INSTALL_CLEANUP');assert.equal(fs.readFileSync(changed,'utf8'),'old skill');
});
// FileShare None blocks reading, so the check fails first; Read lets checks pass and only the folder rename fails.
for(const[share,rollback,inUsePath]of[['None','not-needed',f=>path.join(skillPath(f),'SKILL.md')],['Read','restored',skillPath]])test(`win32 a file held open with FileShare ${share} reports file_in_use and keeps the originals`,win32Only,async t=>{
 const f=transactionFixture(t),plan=simplePlan(f);
 // installTargets accepts only normalized paths.
 plan.managedPaths=plan.managedPaths.map(filename=>path.normalize(filename));transaction.capturePlanSnapshot(plan,{safeFs});
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
  $ErrorActionPreference = 'Stop'
  $file = [IO.File]::Open($env:ARC_LOCKED_FILE, 'Open', 'Read', '${share}')
  try {
   [Console]::WriteLine('locked')
   [void][Console]::ReadLine()
  } finally { $file.Dispose() }
 `],{env:{...process.env,ARC_LOCKED_FILE:path.join(skillPath(f),'SKILL.md')},stdio:['pipe','pipe','pipe'],timeout:60000});
 let stderr='';child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
 const stopped=once(child,'close');
 try{
  const line=await Promise.race([once(child.stdout,'data').then(([chunk])=>chunk.toString().trim()),stopped.then(()=>stderr)]);
  assert.equal(line,'locked');
  const error=failureOf(()=>transaction.applyTransaction(plan,{safeFs}));
  assert.equal(error.code,'ARC_INSTALL_FILE_IN_USE',error.message);assert.equal(error.reason,'file_in_use');assert.equal(path.normalize(error.path),inUsePath(f));assert.equal(error.rollback,rollback);
  const installed=await installTargets([plan],{safeFs});
  assert.equal(installed.results[0].status,'failed');assert.equal(installed.results[0].error.code,'ARC_INSTALL_FILE_IN_USE',installed.results[0].error.message);
 }finally{child.stdin.end();await stopped;}
 assertUntouched(f);
});
