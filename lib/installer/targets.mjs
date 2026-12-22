import {installerRegistryOf} from '../platforms/index.mjs';
import {standaloneProfileFile} from '../runtime/platform-registry.mjs';
import {unknownPlatformMessage} from '../runtime/local-cli.mjs';
import path from 'node:path';import crypto from 'node:crypto';
import {splitHostPath,joinHostPath} from '../safe-fs/path-model.mjs';
import {TargetConfigurationError} from './target-errors.mjs';
export {TargetConfigurationError} from './target-errors.mjs';
const fail=message=>{throw new TargetConfigurationError(message);};
export function resolveTarget(platform,{userHome,env={},cwd,platforms}={}){
 const registry=installerRegistryOf({platforms}),descriptor=registry.getPlatform(platform);
 if(!descriptor)fail(unknownPlatformMessage(platform,registry.byDisplayOrder().map(({runtime})=>runtime.id)));
 let home;try{home=descriptor.runtime.home.resolve({userHome,env,cwd});}catch(error){fail(error.message);}
 const profileNames=['scouter','architect','planner','implementer','tester','reviewer'].map(role=>standaloneProfileFile(descriptor.runtime,`arc_${role}`));
 return Object.freeze({platform,home,userHome:path.resolve(userHome),payloadPrefix:descriptor.payloadPrefix,profileNames:Object.freeze(profileNames),instructionPath:path.join(home,descriptor.instructionFile),runtimeConfigPath:path.join(home,descriptor.runtimeConfigFile),globalPaths:Object.freeze(descriptor.globalPaths.map(name=>path.join(home,name)))});
}
export function resolveTargets(context={}){
 const targets={},unresolved=[];
 for(const {runtime:{id}}of installerRegistryOf(context).byAnchorOrder())try{targets[id]=resolveTarget(id,context);}catch(error){unresolved.push({platform:id,error});}
 return{targets,unresolved};
}
export function typeOf(metadata){return Number(metadata.mode&0o170000n);}
export function sameObjectIdentity(a,b){return ['dev','ino','mode'].every(key=>a[key]===b[key]);}
export function sameIdentity(a,b){return ['dev','ino','mode','size','mtimeNs','ctimeNs'].every(key=>a[key]===b[key]);}
export function metadataOf(stat){return Object.fromEntries(['dev','ino','mode','size','atimeNs','mtimeNs','ctimeNs'].map(key=>[key,stat[key]]));}
export function readCheckedFile(directory,name,before=directory.lstat(name)){
 const file=directory.openFile(name,{read:true});try{const opened=file.stat();if(!sameIdentity(before,opened))fail('File identity changed before reading');const bytes=file.readAll();const after=file.stat();if(!sameIdentity(opened,after))fail('File changed during read');return{bytes,metadata:{...metadataOf(after),type:'file',sha256:crypto.createHash('sha256').update(bytes).digest('hex')}};}finally{file.close();}
}
// Traverse every existing component through held directory descriptors. Missing
// targets are recorded without creating their parents or opening a fallback path.
export function inspectPath(safeFs,absolute,{kind,tree=false,allowLinks=false,snapshot=new Map(),read=false,allowLeafLink=false,platform=process.platform}={}){
 if(platform!=='win32'&&!path.posix.isAbsolute(absolute))fail('Inspection requires an absolute path');
 const {root,parts}=splitHostPath(absolute,platform);
 let directory=safeFs.openRoot(root);
 try{
  for(let index=0;index<parts.length;index++){
   const name=parts[index],current=joinHostPath(root,parts.slice(0,index+1),platform);let stat;
   try{stat=directory.lstat(name);}catch(error){if(error.code==='ENOENT'){snapshot.set(joinHostPath(root,parts,platform),null);return{exists:false};}throw error;}
   const type=typeOf(stat),leaf=index===parts.length-1;
   if(type===0o120000){if(leaf&&allowLeafLink){const link=directory.readlink(name);snapshot.set(current,{...metadataOf(stat),type:'symlink',link});return{exists:true,type:'symlink',link};}fail(`Symlink destination is unsafe: ${current}`);}
   if(!leaf||kind==='directory'){
    if(type!==0o040000)fail(`Expected destination directory: ${current}`);
    const next=directory.openDir(name);if(!sameObjectIdentity(stat,next.stat())){next.close();fail('Directory identity changed during traversal');}directory.close();directory=next;
    if(leaf){snapshot.set(current,{...metadataOf(stat),type:'directory'});if(tree)inspectTree(directory,root,parts,{allowLinks,snapshot,platform});return{exists:true,type:'directory'};}
   }else{
    if(type!==0o100000)fail(`Expected regular destination file: ${current}`);
    const result=readCheckedFile(directory,name,stat);snapshot.set(current,result.metadata);return{exists:true,type:'file',...(read?{bytes:result.bytes}:{})};
   }
  }
  fail('Filesystem root cannot be a managed destination');
 }catch(error){if(error instanceof TargetConfigurationError)throw error;throw new TargetConfigurationError(`Cannot inspect destination ${absolute}: ${error.message}`,{cause:error});}finally{directory.close();}
}
function inspectTree(directory,root,parts,options){
 const {allowLinks,snapshot,platform}=options,absolute=joinHostPath(root,parts,platform);
 const before=directory.stat(),names=directory.readDir();snapshot.set(absolute,{...metadataOf(before),type:'directory',entries:names});
 for(const name of names){const childParts=[...parts,name],child=joinHostPath(root,childParts,platform),stat=directory.lstat(name),type=typeOf(stat);
  if(type===0o040000){const next=directory.openDir(name);try{if(!sameIdentity(stat,next.stat()))fail('Directory changed before tree traversal');inspectTree(next,root,childParts,options);}finally{next.close();}}
  else if(type===0o100000)snapshot.set(child,readCheckedFile(directory,name,stat).metadata);
  else if(type===0o120000&&allowLinks)snapshot.set(child,{...metadataOf(stat),type:'symlink',link:directory.readlink(name)});
  else fail(`Unsafe entry in existing destination tree: ${child}`);
 }
 if(!sameIdentity(before,directory.stat()))fail('Directory changed during tree inspection');
}
