import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openRoot} from '../safe-fs/index.mjs';
import {loadNative} from '../safe-fs/native.mjs';
import {acquireExternalSkills} from './acquisition.mjs';
import {REFERENCE_PATH_MAP,flattenReferenceBundle} from './superpowers.mjs';
import {verifyPayload,renderManifest} from './manifest.mjs';
import {inspectPath} from './targets.mjs';
import {applyTransaction} from './transaction.mjs';
import {UI_SKILLS,UI_SKILL_PREFIX,createUiProvenance,validateUiSkillFiles} from './ui-skills.mjs';

function stageUiSkills({packageRoot,candidate,specs,acquired}){
 const revisions={},now=BigInt(Date.now())*1000000n;
 for(const skill of UI_SKILLS){
  const base=UI_SKILL_PREFIX+skill,prefix=base+'/',provenancePath=prefix+'provenance.json';
  const {source,files}=acquired.uiSkills[skill],tree=new Map();
  const old=candidate.get(provenancePath);
  const provenance=createUiProvenance({skill,source,files,previous:old?JSON.parse(old):null});
  for(const name of candidate.keys())if(name.startsWith(prefix))candidate.delete(name);
  const bytesByName=new Map([...files].map(([name,{bytes}])=>[name,bytes]));
  bytesByName.set('provenance.json',provenance);
  for(const [name,bytes] of bytesByName){
   for(let parent=path.posix.dirname(name);parent!=='.';parent=path.posix.dirname(parent))tree.set(parent,{type:'directory',mode:0o755n});
   tree.set(name,{type:'file',mode:0o644n,bytes});
   candidate.set(prefix+name,bytes);
  }
  specs.push({path:path.join(packageRoot,base),tree,rootMetadata:{mode:0o755n,atimeNs:now,mtimeNs:now}});
  revisions[skill]=source.type==='git'?{revision:source.revision}:{version:source.version};
 }
 return revisions;
}

export async function refreshPackageReferences({packageRoot,safeFs,acquisition,signal,hooks={}}){
 if(!safeFs){const native=loadNative({root:packageRoot});safeFs={openRoot:p=>openRoot(p,{native})};}
 const payload=verifyPayload({packageRoot,safeFs,payloadMode:'source'}),paths=REFERENCE_PATH_MAP.map(({destination})=>path.join(packageRoot,'shared/skill/references',destination));
 paths.push(path.join(packageRoot,'MANIFEST.sha256'));
 const snapshot=new Map([...payload.snapshot].map(([name,item])=>[path.join(packageRoot,name),item]));
 inspectPath(safeFs,path.join(packageRoot,'MANIFEST.sha256'),{kind:'file',snapshot});
 const packageJsonPath=path.join(packageRoot,'package.json'),packageLockPath=path.join(packageRoot,'package-lock.json');
 const packageLock=inspectPath(safeFs,packageLockPath,{kind:'file',snapshot,read:true}).bytes;
 const packageFiles={packageJson:payload.files.get('package.json'),packageLock};
 for(const skill of UI_SKILLS){
  const target=path.join(packageRoot,UI_SKILL_PREFIX,skill);
  if(!snapshot.has(target))inspectPath(safeFs,target,{kind:'directory',snapshot});
 }
 let acquired;
 try{
  if(acquisition)acquired=await acquisition({signal,packageFiles});
  else{
   const work=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'arc-package-acquire-'));
   try{acquired=await acquireExternalSkills({work,safeFs,signal,packageFiles});}catch(error){if(!error.residualPaths?.length)fs.rmdirSync(work);throw error;}
   const dispose=acquired.dispose;acquired.dispose=async()=>{await dispose();fs.rmdirSync(work);};
  }
  const flat=flattenReferenceBundle(acquired.references),candidate=new Map(payload.files),specs=[];
  for(const[destination,entry]of flat){const name='shared/skill/references/'+destination;candidate.set(name,entry.bytes);specs.push({path:path.join(packageRoot,name),bytes:entry.bytes});}
  let uiSkills;
  if(acquired.uiSkills||acquired.packageFiles){
   const {packageJson,packageLock}=acquired.packageFiles;
   uiSkills=stageUiSkills({packageRoot,candidate,specs,acquired});
   candidate.set('package.json',packageJson);
   validateUiSkillFiles(candidate,JSON.parse(packageJson));
   paths.push(...UI_SKILLS.map(skill=>path.join(packageRoot,UI_SKILL_PREFIX,skill)),packageJsonPath,packageLockPath);
   specs.push({path:packageJsonPath,bytes:packageJson},{path:packageLockPath,bytes:packageLock});
  }
  specs.push({path:path.join(packageRoot,'MANIFEST.sha256'),bytes:renderManifest(candidate)});
  const plan={target:{home:packageRoot},managedPaths:paths,externalPaths:[],snapshot};
  const result=applyTransaction(plan,{safeFs,signal,hooks,specs});
  if(result.cleanupError)throw result.cleanupError;
  return{...result,provenance:acquired.references.provenance,...(uiSkills?{uiSkills}:{})};
 }catch(error){
  if(acquired?.dispose){const owned=acquired;acquired=undefined;try{await owned.dispose();}catch(cleanup){throw Object.assign(new AggregateError([error,cleanup],'Reference refresh and cleanup failed'),{residualPaths:[...new Set([...(error.residualPaths??[]),...(cleanup.residualPaths??[])])]});}}
  throw error;
 }finally{if(acquired?.dispose)await acquired.dispose();}
}
