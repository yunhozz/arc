import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {composeStaticArcSkillTree} from './superpowers.mjs';
import {applyTransaction} from './transaction.mjs';
import {agentBrowserRecordPath} from './agent-browser.mjs';
import {inspectPath,TargetConfigurationError} from './targets.mjs';
import {isLivePair,listPairs,pairsRoot,validatePairRecord} from '../runtime/pair-store.mjs';
import {COOPERATIVE_RUNTIME_MODULES} from '../runtime/bootstrap.mjs';
import {hostRuntime,supportedTuple} from '../safe-fs/native.mjs';

const PAYLOAD_PREFIX='shared/skill/runtime/',MANIFEST_NAME='core.json';
const digest=bytes=>'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
const HASH=/^sha256:[0-9a-f]{64}$/;
const compare=(a,b)=>a<b?-1:a>b?1:0;

export const runtimeCoreRoot=userHome=>path.join(userHome,'.arc','runtime');
// Transaction fault hooks receive the plan; give core plans a platform-shaped target so per-platform hooks keep working.
const coreTarget=root=>({platform:'runtime-core',home:root});

/** Home entry shim (spec 5.2). Bytes must stay exactly equal to the template. */
export function renderRuntimeEntry(userHome){
 // A raw ' would end the single-quoted import specifier; %27 resolves to the same file.
 const core=pathToFileURL(path.join(runtimeCoreRoot(userHome),'cli.mjs')).href.replaceAll("'",'%27');
 return Buffer.from(`// ARC runtime entry (generated). Runtime core: ${core}
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {runWorkflowCommand} from '${core}';
export {runWorkflowCommand};
if(process.argv[1]&&fs.realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
 process.exitCode=await runWorkflowCommand(process.argv.slice(2));
}
`);
}

function validRelative(rel){
 return typeof rel==='string'&&rel!==''&&rel!==MANIFEST_NAME&&!rel.includes('\\')&&!rel.includes('\0')&&rel.split('/').every(part=>part&&part!=='.'&&part!=='..');
}
function validManifest(manifest){
 if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))return false;
 const keys=Object.keys(manifest);
 if(keys.length!==5||!['schema','packageVersion','runtimeHash','policyHash','files'].every(key=>keys.includes(key)))return false;
 if(manifest.schema!==1||typeof manifest.packageVersion!=='string'||!manifest.packageVersion)return false;
 if(!HASH.test(manifest.runtimeHash)||!HASH.test(manifest.policyHash))return false;
 const files=manifest.files;
 if(!files||typeof files!=='object'||Array.isArray(files))return false;
 return Object.entries(files).every(([rel,hash])=>validRelative(rel)&&HASH.test(hash));
}
function walk(root,prefix=''){
 const names=[];
 for(const entry of fs.readdirSync(path.join(root,prefix),{withFileTypes:true})){
  const rel=prefix?prefix+'/'+entry.name:entry.name;
  if(entry.isDirectory())names.push(...walk(root,rel));
  else if(entry.isFile())names.push(rel);
  else throw Error('Unsafe runtime core entry');
 }
 return names;
}
/** Synchronous read used by the installer and the server. Verifies every recorded hash. */
function inspectCore(userHome){
 const root=runtimeCoreRoot(userHome),missing={state:'missing',manifest:null,bytes:null},invalid={state:'invalid',manifest:null,bytes:null};
 let stat;
 try{stat=fs.lstatSync(root);}catch(error){return error.code==='ENOENT'||error.code==='ENOTDIR'?missing:invalid;}
 if(!stat.isDirectory())return invalid;
 try{
  const bytes=fs.readFileSync(path.join(root,MANIFEST_NAME)),manifest=JSON.parse(bytes.toString('utf8'));
  if(!validManifest(manifest))return invalid;
  const present=walk(root).filter(rel=>rel!==MANIFEST_NAME);
  if(present.some(rel=>(rel.endsWith('.mjs')||rel.startsWith('native/'))&&!Object.hasOwn(manifest.files,rel)))return invalid;
  const contents=new Map();
  for(const [rel,hash] of Object.entries(manifest.files)){
   const file=path.join(root,rel),info=fs.lstatSync(file);
   if(!info.isFile())return invalid;
   const data=fs.readFileSync(file);
   if(digest(data)!==hash)return invalid;
   contents.set(rel,data);
  }
  if(!contents.has('role-policy.json')||digest(contents.get('role-policy.json'))!==manifest.policyHash)return invalid;
  const modules=[];
  for(const name of COOPERATIVE_RUNTIME_MODULES){if(!contents.has(name))return invalid;modules.push(contents.get(name));}
  if(digest(Buffer.concat(modules))!==manifest.runtimeHash)return invalid;
  return{state:'ready',manifest,bytes};
 }catch{return invalid;}
}
export function readRuntimeCore(userHome){
 const {state,manifest}=inspectCore(userHome);
 return{state,manifest};
}

export function buildRuntimeCorePlan({payload,userHome,safeFs,runtime=hostRuntime()}){
 const root=runtimeCoreRoot(userHome),files=new Map(),executables=[];
 const names=[...payload.files.keys()].filter(name=>name.startsWith(PAYLOAD_PREFIX)).sort(compare);
 for(const name of names)files.set(name.slice(PAYLOAD_PREFIX.length),Buffer.from(payload.files.get(name)));
 if(!files.has('cli.mjs')||!files.has('role-policy.json'))throw new TargetConfigurationError('Runtime core payload is incomplete');
 if(runtime.platform!=='darwin'){
  const tuple=supportedTuple(runtime),prefix=`native/${tuple}/`;
  const index=payload.files.get('prebuilds/index.json');
  const record=index&&JSON.parse(index).artifacts?.[tuple];
  const addonNames=runtime.platform==='win32'?['arc_safe_fs.node']:[];
  if(!record)throw new TargetConfigurationError(`Runtime core payload is missing ${prefix}${addonNames[0]??'index.json'}`);
  const executableNames=Object.values(record.executables??{}).map(({file})=>file);
  for(const name of [...addonNames,...executableNames]){
   const rel=prefix+name,bytes=payload.files.get(`prebuilds/${tuple}/${name}`);
   if(!bytes)throw new TargetConfigurationError(`Runtime core payload is missing ${rel}`);
   files.set(rel,Buffer.from(bytes));
  }
  executables.push(...executableNames.map(name=>prefix+name));
  files.set('native/index.json',Buffer.from(JSON.stringify({artifacts:{[tuple]:record}})));
 }
 const hashes={};for(const rel of [...files.keys()].sort(compare))hashes[rel]=digest(files.get(rel));
 const modules=COOPERATIVE_RUNTIME_MODULES.map(name=>{if(!files.has(name))throw new TargetConfigurationError(`Runtime core payload is missing ${name}`);return files.get(name);});
 const manifest={schema:1,packageVersion:JSON.parse(payload.files.get('package.json').toString('utf8')).version,runtimeHash:digest(Buffer.concat(modules)),policyHash:digest(files.get('role-policy.json')),files:hashes};
 const coreBytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
 files.set(MANIFEST_NAME,coreBytes);
 const snapshot=new Map();inspectPath(safeFs,root,{kind:'directory',tree:true,allowLinks:true,snapshot});
 const found=inspectCore(userHome),current={state:found.state==='missing'?'absent':found.state,manifest:found.manifest};
 return{root,target:coreTarget(root),files,executables,manifest,snapshot,managedPaths:[root],externalPaths:[],current,unchanged:found.state==='ready'&&found.bytes.equals(coreBytes)};
}

export function runtimeCoreExpansion({corePlan,plannedHomes,installedHomes}){
 const {current,manifest}=corePlan;
 const needed=current.state==='ready'?current.manifest.packageVersion!==manifest.packageVersion:current.state==='invalid'||current.state==='absent';
 if(!needed||corePlan.unchanged)return{expandedHomes:[]};
 return{expandedHomes:installedHomes.filter(home=>!plannedHomes.includes(home))};
}

export async function publishRuntimeCore(corePlan,{safeFs,signal,hooks={},leaseHomes=[],runtimePlatforms}={}){
 if(corePlan.unchanged)return{status:'unchanged'};
 const {listActiveDispatches}=await import('./role-routing.mjs');
 let active;
 try{active=await listActiveDispatches(leaseHomes,runtimePlatforms);}
 catch(cause){throw Object.assign(new TargetConfigurationError('Dispatch leases cannot be read; the runtime core is not replaced',{cause}),{code:'ARC_RUNTIME_CORE_BUSY',activeDispatches:null});}
 if(active.length){
  const ids=[...new Set(active.map(entry=>entry.dispatchId))];
  throw Object.assign(new TargetConfigurationError('Active bridge dispatches block the shared runtime update; finish or cancel them first'),{code:'ARC_RUNTIME_CORE_BUSY',activeDispatches:ids,blockingDispatches:active});
 }
 let pairs;
 try{({pairs}=await listPairs(path.dirname(path.dirname(corePlan.root))));}
 catch(cause){throw Object.assign(new TargetConfigurationError('Pair records cannot be read; the runtime core is not replaced',{cause}),{code:'ARC_RUNTIME_CORE_BUSY',openPairs:null});}
 const openPairs=pairs.filter(isLivePair).map(pair=>pair.pairId);
 if(openPairs.length)throw Object.assign(new TargetConfigurationError('Open pairs block the shared runtime update; finish or cancel them first'),{code:'ARC_RUNTIME_CORE_BUSY',openPairs});
 const tree=composeStaticArcSkillTree(corePlan.files);
 for(const rel of corePlan.executables)tree.get(rel).mode=0o700n;
 const applied=applyTransaction(corePlan,{safeFs,signal,hooks,specs:[{path:corePlan.root,tree}]});
 return{status:'published',residualPaths:applied.residualPaths,cleanupError:applied.cleanupError??null};
}

export function removeRuntimeCoreIfUnused({userHome,safeFs,installedHomes,signal,hooks={}}){
 if(installedHomes.length)return{status:'kept'};
 const root=runtimeCoreRoot(userHome),record=agentBrowserRecordPath(userHome),snapshot=new Map();
 const managedPaths=[];
 if(inspectPath(safeFs,root,{kind:'directory',tree:true,allowLinks:true,snapshot}).exists)managedPaths.push(root);
 if(inspectPath(safeFs,record,{kind:'file',allowLeafLink:true,snapshot}).exists)managedPaths.push(record);
 let result={status:'absent'};
 if(managedPaths.length){
  const specs=managedPaths.map(path=>({path,remove:true}));
  const applied=applyTransaction({target:coreTarget(root),snapshot,managedPaths,externalPaths:[]},{safeFs,signal,hooks,specs});
  result={status:'removed',residualPaths:applied.residualPaths,cleanupError:applied.cleanupError??null};
 }
 return removeEndedPairs(userHome,result,{safeFs,signal,hooks});
}

function removeEndedPairs(userHome,result,{safeFs,signal,hooks}){
 const root=pairsRoot(userHome),snapshot=new Map();
 const residualPaths=[...(result.residualPaths??[]),root];
 try{
  if(!inspectPath(safeFs,root,{kind:'directory',tree:true,snapshot}).exists)return result;
  // The uninstall caller is synchronous. Inspect records through safeFs and use the pair store's validator.
  for(const pairId of snapshot.get(root).entries){
   if(!/^pair-[a-f0-9]{12}$/.test(pairId))continue;
   const {bytes}=inspectPath(safeFs,path.join(root,pairId,'pair.json'),{kind:'file',read:true});
   if(!bytes)return{...result,residualPaths};
   const pair=validatePairRecord(JSON.parse(bytes));
   if(pair.pairId!==pairId||isLivePair(pair))return{...result,residualPaths};
  }
  const applied=applyTransaction({target:coreTarget(root),snapshot,managedPaths:[root],externalPaths:[]},{safeFs,signal,hooks,specs:[{path:root,remove:true}]});
  return{status:'removed',residualPaths:[...(result.residualPaths??[]),...applied.residualPaths],cleanupError:result.cleanupError??applied.cleanupError??null};
 }catch(cleanupError){return{...result,residualPaths,cleanupError:result.cleanupError??cleanupError};}
}
