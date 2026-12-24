import {composeStaticArcSkillTree} from './superpowers.mjs';
import path from 'node:path';
import {splitHostPath,joinHostPath,isWithinHostPath} from '../safe-fs/path-model.mjs';
import {expandHostPath,descriptorOf} from '../safe-fs/index.mjs';
import {isPrivate} from '../safe-fs/private-dir.mjs';
import {cleanupStage,captureCleanupEntry} from './stage-cleanup.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {inspectPath,typeOf,metadataOf,sameObjectIdentity,readCheckedFile} from './targets.mjs';
import {FILE_IN_USE_CODE,fileInUseMessage} from './target-errors.mjs';

export class InstallError extends Error {
 constructor(message,code='ARC_INSTALL_FAILED',details={}) {super(message,{cause:details.cause});this.name='InstallError';this.code=code;Object.assign(this,details);}
}
function fail(message,code='ARC_INSTALL_FAILED',details){throw new InstallError(message,code,details);}
function fileInUse(path,cause){return new InstallError(fileInUseMessage(path),FILE_IN_USE_CODE,{reason:'file_in_use',path,cause});}
// Windows reports a sharing violation as EBUSY at any step; a drift error already names its target.
function sharingFailure(error,currentPath){
 if(error.reason==='file_in_use')return error;
 // A planning read already names the held file, which is closer than the managed path around it.
 let busy=error,held;while(busy&&busy.code!=='EBUSY'){if(busy.reason==='file_in_use')held=busy.path;busy=busy.cause;}
 const target=held??(error instanceof InstallError?error.path:undefined)??currentPath;
 return busy&&target?fileInUse(target,busy):error;
}
// A folder holding an open file cannot be renamed on Windows and reports access denied instead.
function moveTarget(source,name,destination,newName,targetPath,platform){
 try{source.renameNoReplaceTo(name,destination,newName);}
 catch(error){if(platform==='win32'&&['EBUSY','EACCES','EPERM'].includes(error.code))throw fileInUse(targetPath,error);throw error;}
}
function createLink(parent,name,entry,platform){
 try{parent.symlink(entry.link,name,entry.linkKind);}
 catch(error){
  if(platform==='win32'&&error.code==='EPERM')fail('Symbolic link creation requires Developer Mode: enable Developer Mode in Windows Settings or remove the link.','ARC_INSTALL_FAILED',{reason:'symlink_privilege_required',cause:error});
  throw error;
 }
}
// Windows mode bits say nothing about access: check the private DACL and, for files, READONLY.
function windowsPermissionsMatch(handle,actual,requested,{file,safeFs}){
 if((requested&0o077)===0&&!(safeFs.isPrivate??isPrivate)(handle))return false;
 return !file||((actual.mode&0o200n)!==0n)===((requested&0o200)!==0);
}
function verifyFile(file,mode,{platform,safeFs}){
 if(platform==='win32'&&!windowsPermissionsMatch(file,file.stat(),mode,{file:true,safeFs}))fail('Copied file permission verification failed');
}
function copyDescriptor(source,destination){const from=descriptorOf(source);from.native.copySecurity(from.fd,descriptorOf(destination).fd);}
function preserveSecurity(parent,name,prior,file,safeFs){
 const source=parent.openFile(name,{read:true});
 try{
  if(!sameObjectIdentity(prior,source.stat()))fail('Target changed during staging','ARC_INSTALL_DRIFT');
  (safeFs.copySecurity??copyDescriptor)(source,file);
  if(source.stat().aclDigest!==file.stat().aclDigest)fail('Preserved file permission verification failed');
 }finally{source.close();}
}
function exists(parent,name){try{return parent.lstat(name);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function hostParent(absolute){
 const {root,parts}=splitHostPath(absolute);
 return joinHostPath(root,parts.slice(0,-1));
}
function metadataEqual(a,b){if(a===null||b===null)return a===b;return ['dev','ino','mode','size','mtimeNs','ctimeNs','type','sha256','link','aclDigest'].every(key=>a[key]===b[key])&&JSON.stringify(a.entries)===JSON.stringify(b.entries);}
function inspectOne(safeFs,filename,expected,snapshot,tree=expected?.type==='directory'){
 inspectPath(safeFs,filename,{kind:expected?.type==='file'?'file':'directory',tree,allowLinks:true,allowLeafLink:expected?.type==='symlink',snapshot});
}
export function capturePlanSnapshot(plan,{safeFs}){
 const snapshot=new Map();for(const filename of [...plan.managedPaths,...plan.externalPaths]){let parent;let stat=null;try{parent=safeFs.openRoot(hostParent(filename));stat=exists(parent,path.basename(filename));}catch(error){if(error.code!=='ENOENT')throw error;}finally{parent?.close();}
 inspectOne(safeFs,filename,stat?{type:typeOf(stat)===0o100000?'file':typeOf(stat)===0o120000?'symlink':'directory'}:null,snapshot);}
 plan.snapshot=snapshot;return snapshot;
}
export function assertPlanSnapshot(plan,{safeFs,platform=process.platform}){
 const fresh=new Map();try{
 for(const[filename,expected]of plan.snapshot){
  try{inspectOne(safeFs,filename,expected,fresh,expected?.type==='directory'&&Object.hasOwn(expected,'entries'));}
  catch(cause){throw new InstallError('Install target snapshot changed','ARC_INSTALL_DRIFT',{cause,path:filename});}
 }
 for(const[filename,expected]of plan.snapshot){const actual=fresh.get(filename)??null;if(!metadataEqual(expected,actual))fail(`Install target changed: ${filename}`,'ARC_INSTALL_DRIFT');}
 }catch(error){
  const drift=error instanceof InstallError?error:new InstallError('Install target snapshot changed','ARC_INSTALL_DRIFT',{cause:error});
  const failure=platform==='win32'?sharingFailure(drift):drift;
  if(failure!==drift)Object.assign(failure,{rollback:'not-needed',residualPaths:[]});
  throw failure;
 }
}
function assertParentNamespace(safeFs,action){
 let named;try{named=safeFs.openRoot(hostParent(action.path));if(!sameObjectIdentity(named.stat(),action.parent.stat()))fail('Destination parent namespace changed','ARC_INSTALL_DRIFT');}catch(cause){if(cause instanceof InstallError)throw cause;throw new InstallError('Destination parent cannot be revalidated','ARC_INSTALL_DRIFT',{cause});}finally{named?.close();}
}
function openParent(safeFs,root,components,created){
 let current=safeFs.openRoot(root);const prefix=[];
 try{for(const name of components){
  prefix.push(name);
  let stat=exists(current,name);
  if(!stat){
   const parentIdentity=current.stat();
   current.mkdir(name,0o700);
   stat=current.lstat(name);
   created.push({path:joinHostPath(root,prefix),identity:stat,parentIdentity});
  }
  if(typeOf(stat)!==0o040000)fail('Unsafe install parent');
  const next=current.openDir(name);if(!sameObjectIdentity(stat,next.stat())){next.close();fail('Install parent changed');}
  current.close();current=next;
 }return current;}catch(error){current.close();throw error;}
}
function cleanupCreatedParents(created,safeFs,paths,errors){
 // Each parent was recorded before any children created beneath it.
 for(const entry of created.toReversed()){
  let parent;
  try{
   parent=safeFs.openRoot(hostParent(entry.path));
   if(!sameObjectIdentity(entry.parentIdentity,parent.stat()))continue;
   const name=path.basename(entry.path),current=exists(parent,name);
   if(!current||!sameObjectIdentity(entry.identity,current))continue;
   parent.rmdir(name);
   parent.sync();
  }catch(cause){
   // rmdir is atomic with respect to entries added to the directory.
   if(['ENOENT','ENOTEMPTY','EEXIST'].includes(cause.code))continue;
   paths.push(entry.path);
   errors.push(new Error(`Rollback parent cleanup failed for ${entry.path}: ${cause.message}`,{cause}));
  }finally{parent?.close();}
 }
}
function treeFromDirectory(directory){
 const entries=new Map();function walk(handle,prefix=''){for(const name of handle.readDir()){const key=prefix?prefix+'/'+name:name,stat=handle.lstat(name),type=typeOf(stat);
 if(type===0o040000){const child=handle.openDir(name);try{if(!sameObjectIdentity(stat,child.stat()))fail('Backup directory changed');entries.set(key,{type:'directory',mode:stat.mode,times:metadataOf(stat)});walk(child,key);}finally{child.close();}}
 else if(type===0o100000){const item=readCheckedFile(handle,name,stat);entries.set(key,{type:'file',mode:stat.mode,bytes:item.bytes,times:item.metadata});}
 else if(type===0o120000)entries.set(key,{type:'symlink',mode:stat.mode,link:handle.readlink(name),linkKind:stat.linkKind,times:metadataOf(stat)});
 else fail('Special file in backup source');}}
 walk(directory);return entries;
}
function finishDirectory(directory,mode,times,{platform,safeFs}){
 const permissions=Number(mode&0o7777n);directory.chmod(permissions);if(times)directory.setTimes(times);directory.sync();
 const actual=directory.stat();
 const matched=platform==='win32'?windowsPermissionsMatch(directory,actual,permissions,{file:false,safeFs}):Number(actual.mode&0o7777n)===permissions;
 if(!matched||times&&(actual.atimeNs!==times.atimeNs||actual.mtimeNs!==times.mtimeNs))fail('Copied directory metadata verification failed');
}
function writeTree(directory,entries,context){
 const handles=new Map([['',directory]]);try{for(const[key,entry]of [...entries].sort((a,b)=>a[0].split('/').length-b[0].split('/').length||a[0].localeCompare(b[0]))){const parentKey=path.posix.dirname(key)==='.'?'':path.posix.dirname(key),parent=handles.get(parentKey);if(!parent)fail('Staged entry parent is missing');const name=path.posix.basename(key);
 if(entry.type==='directory'){parent.mkdir(name,0o700);handles.set(key,parent.openDir(name));}
 else if(entry.type==='file'){const file=parent.openFile(name,{createExclusive:true,mode:Number(entry.mode&0o7777n)});try{file.writeAll(entry.bytes);file.chmod(Number(entry.mode&0o7777n));if(entry.times)file.setTimes(entry.times);file.sync();verifyFile(file,Number(entry.mode&0o7777n),context);}finally{file.close();}}
 else if(entry.type==='symlink')createLink(parent,name,entry,context.platform);else fail('Unknown staged entry type');}
 for(const[key,handle]of [...handles].reverse()){if(key){const entry=entries.get(key);finishDirectory(handle,entry.mode,entry.times,context);}}
 }finally{for(const[key,handle]of handles)if(key)handle.close();}
}
function snapshotEntry(parent,name){const stat=exists(parent,name);if(!stat)return null;const type=typeOf(stat);if(type===0o100000)return readCheckedFile(parent,name,stat).metadata;if(type===0o120000)return{...metadataOf(stat),type:'symlink',link:parent.readlink(name)};if(type===0o040000){const dir=parent.openDir(name);try{if(!sameObjectIdentity(stat,dir.stat()))fail('Entry directory changed');const entries=treeFromDirectory(dir);const hash=createHash('sha256');for(const[k,v]of entries){hash.update(JSON.stringify([k,v.type,...['dev','ino','mode','size','mtimeNs','ctimeNs','aclDigest'].map(field=>String(v.times[field])),v.bytes?.toString('hex')??v.link??null]));}return{...metadataOf(stat),type:'directory',sha256:hash.digest('hex'),children:captureCleanupEntry(parent,name).children};}finally{dir.close();}}fail('Special target entry');}
function equalMoved(a,b){return a&&b&&['dev','ino','mode','size','mtimeNs','type','sha256','link','aclDigest'].every(k=>a[k]===b[k]);}
function writeBytes(parent,name,stage,preparedName,bytes,context){
 const prior=exists(parent,name),mode=prior?Number(prior.mode&0o7777n):0o600,file=stage.openFile(preparedName,{createExclusive:true,mode});
 try{
  file.writeAll(bytes);
  if(prior){file.chmod(mode);file.setTimes(metadataOf(prior));}
  if(context.platform==='win32'&&prior&&typeOf(prior)===0o100000)preserveSecurity(parent,name,prior,file,context.safeFs);
  file.sync();verifyFile(file,mode,context);
 }finally{file.close();}
}
function writePrepared(spec,parent,name,stage,preparedName,context){
 if(!spec.tree){writeBytes(parent,name,stage,preparedName,spec.bytes,context);return;}
 stage.mkdir(preparedName,0o700);const directory=stage.openDir(preparedName);
 try{writeTree(directory,spec.tree,context);if(spec.rootMetadata)finishDirectory(directory,spec.rootMetadata.mode,spec.rootMetadata,context);else directory.sync();}finally{directory.close();}
}
// Records a half-written prepared entry so stage cleanup can remove it. If it cannot
// be recorded, cleanup reports the unknown entry and keeps the stage.
function recordPartial(area,preparedName){
 try{const entry=snapshotEntry(area.stage,preparedName);if(entry)area.expected.set(preparedName,entry);}catch{}
}
export function applyTransaction(plan,{safeFs,signal,hooks={},specs:explicitSpecs,platform=process.platform}){
 assertPlanSnapshot(plan,{safeFs,platform});
 const context={platform,safeFs};let currentPath;const actions=[],areas=[],parents=[],created=[],actionLog=[],byParent=new Map();
 const cleanAreas=({rollback=false}={})=>{const paths=[],errors=[];for(const area of areas){const result=cleanupStage(area,{safeFs,hooks:{fault:event=>hooks.fault?.({...event,plan})}});paths.push(...result.residualPaths);if(result.cleanupError)errors.push(result.cleanupError);}if(rollback)cleanupCreatedParents(created,safeFs,paths,errors);return{paths,error:errors.length?Object.assign(new AggregateError(errors,errors.map(error=>error.message).join('; ')),{code:'ARC_INSTALL_CLEANUP',residualPaths:paths}):null};};
 const event=(phase,details={})=>{actionLog.push({phase,...details});if(signal?.aborted)throw new InstallError('Install interrupted','ARC_INSTALL_CANCELLED');hooks.fault?.({phase,...details,plan});};
 try{
  event('before-prepare');
  let specs=explicitSpecs??plan.uninstallSpecs;
  if(!specs){
   const {root,parts}=splitHostPath(plan.target.home);
   specs=[{path:joinHostPath(root,[...parts,'skills','arc']),tree:composeStaticArcSkillTree(plan.generated.skill)},...[...(plan.profileWrites??plan.generated.profiles)].map(([name,bytes])=>({path:joinHostPath(root,[...parts,'agents',name]),bytes})),...(plan.legacyRemovals??[]).map(path=>({path,remove:true})),...plan.globalChanges.map(change=>({path:change.path,bytes:change.content}))];
  }
  for(const spec of specs){
   if(!spec.remove&&!spec.tree&&!Buffer.isBuffer(spec.bytes))fail('Missing verified staged data');
   currentPath=spec.path;
   const destination=splitHostPath(spec.path),name=destination.parts.at(-1);
   let {root}=destination;
   let parentParts=destination.parts.slice(0,-1);
   if(process.platform==='win32'){
    const parentPath=joinHostPath(root,parentParts);
    ({root,parts:parentParts}=splitHostPath(safeFs.expandHostPath?.(parentPath)??expandHostPath(parentPath)));
   }
   const parent=openParent(safeFs,root,parentParts,created);parents.push(parent);
   event('before-stage',{path:spec.path});
   const parentPath=joinHostPath(root,parentParts);
   let area=byParent.get(parentPath);
   if(area&&!sameObjectIdentity(parent.stat(),area.parent.stat()))fail('Reused staging parent identity changed','ARC_INSTALL_DRIFT');
   if(!area){
    const stageName='.arc-stage-'+randomUUID();parent.mkdir(stageName,0o700);
    const stage=parent.openDir(stageName);
    area={parent,stage,name:stageName,path:joinHostPath(root,[...parentParts,stageName]),identity:stage.stat(),expected:new Map()};
    areas.push(area);byParent.set(parentPath,area);
   }
   const stage=area.stage,preparedName='prepared-'+actions.length,previousName='previous-'+actions.length,rollbackName='rollback-installed-'+actions.length;
   if(!spec.remove)try{writePrepared(spec,parent,name,stage,preparedName,context);}
   catch(error){if(platform==='win32')recordPartial(area,preparedName);throw error;}
   if(!spec.remove)area.expected.set(preparedName,snapshotEntry(stage,preparedName));
   const previous=snapshotEntry(parent,name);
   actions.push({remove:spec.remove,path:spec.path,parent,name,stage,area,preparedName,previousName,rollbackName,previous,prepared:snapshotEntry(stage,preparedName),moved:false,published:false});event('after-stage',{path:spec.path});
  }
  // Directory metadata changed due to our private staging, so recheck actual
  // managed leaves rather than treating installer-created siblings as drift.
  const leafSnapshot=new Map([...plan.snapshot].filter(([filename])=>[...plan.managedPaths,...plan.externalPaths].some(root=>isWithinHostPath(root,filename))));
  assertPlanSnapshot({...plan,snapshot:leafSnapshot},{safeFs,platform});
  for(const action of actions){currentPath=action.path;if(!equalNullable(action.previous,snapshotEntry(action.parent,action.name)))fail('Target changed during staging','ARC_INSTALL_DRIFT');}
  for(const action of actions){currentPath=action.path;event('before-preserve',{path:action.path});assertParentNamespace(safeFs,action);if(!equalNullable(action.previous,snapshotEntry(action.parent,action.name)))fail('Target changed immediately before replacement','ARC_INSTALL_DRIFT');if(action.previous){moveTarget(action.parent,action.name,action.stage,action.previousName,action.path,platform);action.moved=true;action.area.expected.set(action.previousName,action.previous);if(!equalMoved(action.previous,snapshotEntry(action.stage,action.previousName)))fail('Moved target identity is uncertain','ARC_INSTALL_RECOVERY');}event('after-preserve',{path:action.path});event('before-publish',{path:action.path});assertParentNamespace(safeFs,action);if(!action.remove){moveTarget(action.stage,action.preparedName,action.parent,action.name,action.path,platform);action.published=true;action.area.expected.delete(action.preparedName);if(!equalMoved(action.prepared,snapshotEntry(action.parent,action.name)))fail('Published target identity is uncertain','ARC_INSTALL_RECOVERY');action.installed=snapshotEntry(action.parent,action.name);}event('after-publish',{path:action.path});assertParentNamespace(safeFs,action);action.parent.sync();}
  for(const action of actions){currentPath=action.path;assertParentNamespace(safeFs,action);}
  const cleaned=cleanAreas();return{actionLog,installedSnapshot:new Map(actions.map(a=>[a.path,a.installed])),residualPaths:cleaned.paths,cleanupError:cleaned.error};
 }catch(error){const cause=platform==='win32'?sharingFailure(error,currentPath):error,recovery=[],detachedParents=new Set();for(const action of [...actions].reverse()){try{hooks.fault?.({phase:'before-rollback',path:action.path,plan});if(action.published){if(!equalMoved(action.installed??action.prepared,snapshotEntry(action.parent,action.name)))fail('Installed target changed before rollback');action.parent.renameNoReplaceTo(action.name,action.stage,action.rollbackName);action.area.expected.set(action.rollbackName,action.installed??action.prepared);if(!equalMoved(action.installed??action.prepared,snapshotEntry(action.stage,action.rollbackName)))fail('Rollback source changed');}if(action.moved||action.published)try{assertParentNamespace(safeFs,action);}catch(error){detachedParents.add(path.dirname(action.path));throw error;}if(action.moved){if(!equalMoved(action.previous,snapshotEntry(action.stage,action.previousName)))fail('Previous entry changed');action.stage.renameNoReplaceTo(action.previousName,action.parent,action.name);action.area.expected.delete(action.previousName);try{assertParentNamespace(safeFs,action);}catch(error){detachedParents.add(path.dirname(action.path));if(!equalMoved(action.previous,snapshotEntry(action.parent,action.name)))throw error;action.parent.renameNoReplaceTo(action.name,action.stage,action.previousName);action.area.expected.set(action.previousName,action.previous);throw error;}}hooks.fault?.({phase:'after-rollback',path:action.path,plan});}catch{recovery.push(action.path,action.area.path);}}
  const cleaned=recovery.length?{paths:areas.map(area=>area.path),error:null}:cleanAreas({rollback:true});
  const details={cause,actionLog,detachedParents:[...detachedParents],residualPaths:[...new Set([...recovery,...cleaned.paths])],cleanupError:cleaned.error,rollback:recovery.length?'failed':'restored'};
  if(recovery.length)throw new InstallError(detachedParents.size?'Rollback namespace unavailable; reported stage paths are last-known locations':'Rollback conflict; preserve reported residual paths','ARC_INSTALL_RECOVERY',details);
  if(cleaned.error)throw new InstallError('Rollback restored targets; '+cleaned.error.message,'ARC_INSTALL_CLEANUP',details);
  if(cause instanceof InstallError&&cause.reason)throw new InstallError(cause.message,cause.code,{...details,reason:cause.reason,...(cause.path?{path:cause.path}:{}),cause:cause.cause});
  throw new InstallError(cause.message,cause.code==='ARC_INSTALL_CANCELLED'?'ARC_INSTALL_CANCELLED':cause.code==='ARC_INSTALL_DRIFT'?'ARC_INSTALL_DRIFT':'ARC_INSTALL_FAILED',details);
 }finally{for(const area of areas)area.stage.close();for(const parent of parents)parent.close();}
}
function equalNullable(a,b){return a===null||b===null?a===b:equalMoved(a,b)&&a.ctimeNs===b.ctimeNs;}
export function applyUninstallTransaction(plan,options){
 if(!plan.removals.length&&!plan.globalChanges.length)return{residualPaths:[],cleanupError:null,installedSnapshot:new Map(),actionLog:[]};
 return applyTransaction({...plan,uninstallSpecs:[...plan.removals.map(path=>({path,remove:true})),...plan.globalChanges.map(change=>({path:change.path,bytes:change.content}))]},options);
}
