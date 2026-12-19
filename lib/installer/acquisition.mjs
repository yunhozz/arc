import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {UI_UX_REPOSITORY,UI_UX_SOURCE,selectUiUxFiles,selectAgentBrowserFiles} from './ui-skills.mjs';
import {installerRegistryOf} from '../platforms/index.mjs';
import {spawn as nodeSpawn} from 'node:child_process';
import {readCheckedFile,sameIdentity,typeOf} from './targets.mjs';

import {REQUIRED,SKILLS,snapshotSkill,createReferenceBundle} from './superpowers.mjs';
const ARGV=['clone','--depth','1','--single-branch','--no-tags','--','https://github.com/obra/superpowers'];
const defaultClock={setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id)};
export class AcquisitionError extends Error{
 constructor(message,{code='ARC_ACQUISITION',cause,residualPaths}={}){super(message,{cause});this.name='AcquisitionError';this.code=code;this.exitCode=code==='ARC_ACQUISITION_CANCELLED'?130:1;if(residualPaths)this.residualPaths=residualPaths;}
}
const failure=message=>{throw new AcquisitionError(message);};
function decode(bytes,stream,command){try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{failure(`Upstream ${command} returned non-UTF-8 ${stream}`);}}
function isolationEnvironment(work,platforms){return Object.assign({},...installerRegistryOf({platforms}).byAnchorOrder().map(descriptor=>descriptor.isolationEnv(work)));}
function environment(work,platforms){
 const result={};for(const key of ['PATH','LANG','LC_ALL'])if(process.env[key]!==undefined)result[key]=process.env[key];
 Object.assign(result,{CI:'1',DO_NOT_TRACK:'1',HOME:path.join(work,'home'),XDG_CONFIG_HOME:path.join(work,'config'),...isolationEnvironment(work,platforms),TMPDIR:path.join(work,'tmp'),XDG_STATE_HOME:path.join(work,'state'),npm_config_cache:path.join(work,'npm-cache'),npm_config_userconfig:path.join(work,'npm-userconfig'),npm_config_globalconfig:path.join(work,'npm-globalconfig'),npm_config_audit:'false',npm_config_fund:'false',npm_config_update_notifier:'false',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(work,'gitconfig'),GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'3',GIT_CONFIG_KEY_0:'core.hooksPath',GIT_CONFIG_VALUE_0:'/dev/null',GIT_CONFIG_KEY_1:'protocol.file.allow',GIT_CONFIG_VALUE_1:'never',GIT_CONFIG_KEY_2:'submodule.recurse',GIT_CONFIG_VALUE_2:'false'});
 return result;
}
function clearHeldDirectory(directory){
 for(const name of directory.readDir()){
  const before=directory.lstat(name);
  if(typeOf(before)===0o040000){const child=directory.openDir(name);try{if(!sameIdentity(before,child.stat()))failure('Work entry changed before cleanup');clearHeldDirectory(child);}finally{child.close();}directory.rmdir(name);}
  else directory.unlink(name);
 }
}
function groupExists(pid){if(!pid)return false;try{process.kill(-pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;if(error.code==='EPERM')return true;throw error;}}
function signalGroup(pid,signal){if(!pid)return;try{process.kill(-pid,signal);}catch(error){if(error.code!=='ESRCH')throw error;}}
function groupGone(pid,clock){
 if(!groupExists(pid))return Promise.resolve();
 return new Promise((resolve,reject)=>{let poll,done=false;const finish=error=>{if(done)return;done=true;clock.clearTimeout(poll);clock.clearTimeout(deadline);if(error)reject(error);else resolve();};const check=()=>{try{if(!groupExists(pid))finish();else poll=clock.setTimeout(check,20);}catch(error){finish(error);}};const deadline=clock.setTimeout(()=>{try{finish(groupExists(pid)?new AcquisitionError('External skill descendants did not terminate'):undefined);}catch(error){finish(error);}},5000);check();});
}
async function terminateGroup(child,completed,clock){
 const pid=child?.pid;if(!groupExists(pid))return;
 signalGroup(pid,'SIGTERM');let timer;const grace=new Promise(resolve=>{timer=clock.setTimeout(resolve,5000);});
 try{await Promise.race([completed,grace]);if(groupExists(pid))await grace;if(groupExists(pid))signalGroup(pid,'SIGKILL');await groupGone(pid,clock);await completed;}
 finally{clock.clearTimeout(timer);}
}
function within(directory,names,read){
 const handles=[];try{
  for(const name of names){
   const before=directory.lstat(name);
   const next=directory.openDir(name);handles.push(next);
   if(!sameIdentity(before,next.stat()))failure('Upstream directory changed: '+name);
   directory=next;
  }
  return read(directory);
 }finally{for(const handle of handles.reverse())handle.close();}
}
function upstreamEntries(directory,filter=()=>true,entries=new Map(),prefix=''){
 for(const name of directory.readDir()){
  if(!filter(name))continue;
  const relative=prefix+name,stat=directory.lstat(name);
  switch(typeOf(stat)){
   case 0o040000:
    entries.set(relative,{type:'directory'});
    within(directory,[name],child=>upstreamEntries(child,undefined,entries,relative+'/'));
    break;
   case 0o100000:entries.set(relative,{type:'file',bytes:readCheckedFile(directory,name,stat).bytes});break;
   case 0o120000:entries.set(relative,{type:'symlink'});break;
   default:failure('Unsupported upstream entry: '+relative);
  }
 }
 return entries;
}
function privateWrite(directory,name,bytes){
 const file=directory.openFile(name,{createExclusive:true,mode:0o600});
 try{file.writeAll(bytes);}finally{file.close();}
}
function writePreview(directory,files){
 for(const [name,{bytes}] of files){
  const parts=name.split('/'),leaf=parts.pop();
  let parent=directory;const opened=[];
  try{
   for(const part of parts){
    try{parent.mkdir(part,0o700);}catch(error){if(error.code!=='EEXIST')throw error;}
    parent=parent.openDir(part);opened.push(parent);
   }
   privateWrite(parent,leaf,bytes);
  }finally{for(const handle of opened.reverse())handle.close();}
 }
}
function verifyDependencyLock(before,after,version,installLock){
 const {packages:oldPackages,...oldMetadata}=before,{packages,...metadata}=after;
 if(!oldPackages?.['']||!packages?.[''])failure('Invalid npm package lock root');
 for(const key of new Set([...Object.keys(oldMetadata),...Object.keys(metadata)])){
  if(!isDeepStrictEqual(oldMetadata[key],metadata[key]))failure('Unexpected npm lock change: '+key);
 }
 const {optionalDependencies:oldOptional,...oldRoot}=oldPackages[''];
 const {optionalDependencies,...root}=packages[''];
 if(!isDeepStrictEqual(oldRoot,root))failure('Unexpected npm lock change: packages[""]');
 if(!isDeepStrictEqual({...oldOptional,'agent-browser':version},optionalDependencies))failure('Unexpected npm lock change: optionalDependencies');
 for(const name of new Set([...Object.keys(oldPackages),...Object.keys(packages)])){
  if(!name||name==='node_modules/agent-browser'||name.startsWith('node_modules/@agent-browser/'))continue;
  if(!isDeepStrictEqual(oldPackages[name],packages[name]))failure('Unexpected npm lock change: '+name);
 }
 const installed=installLock.packages?.['node_modules/agent-browser'],locked=packages['node_modules/agent-browser'];
 if(installed?.version!==version||locked?.version!==version||typeof installed.integrity!=='string'
  ||!installed.integrity.trim()||installed.integrity!==locked.integrity)failure('agent-browser version or integrity does not match the installed package lock');
 return locked.integrity;
}
async function acquireUiSkills({root,work,run,packageFiles,revisionOf}){
 const uiPath=path.join(work,'ui-ux-pro-max'),browserPath=path.join(work,'agent-browser'),lockPath=path.join(work,'lock');
 await run('git',[...ARGV.slice(0,-1),UI_UX_REPOSITORY,uiPath]);
 const revision=await revisionOf(uiPath);
 const version=(await run('npm',['view','agent-browser','version'])).trim();
 if(!/^\d+\.\d+\.\d+$/.test(version))failure('npm returned an invalid version for agent-browser');
 for(const name of ['agent-browser','lock','preview'])root.mkdir(name,0o700);
 await run('npm',['install','--prefix',browserPath,'--ignore-scripts','--no-save','agent-browser@'+version]);
 const pkg=JSON.parse(packageFiles.packageJson);
 pkg.optionalDependencies={...pkg.optionalDependencies,'agent-browser':version};
 const packageJson=Buffer.from(JSON.stringify(pkg,null,2)+'\n');
 within(root,['lock'],directory=>{
  privateWrite(directory,'package.json',packageJson);
  privateWrite(directory,'package-lock.json',packageFiles.packageLock);
 });
 await run('npm',['install','--prefix',lockPath,'--package-lock-only','--ignore-scripts']);
 const packageLock=within(root,['lock'],directory=>readCheckedFile(directory,'package-lock.json').bytes);
 const installLock=within(root,['agent-browser','node_modules'],directory=>JSON.parse(readCheckedFile(directory,'.package-lock.json').bytes));
 const integrity=verifyDependencyLock(JSON.parse(packageFiles.packageLock),JSON.parse(packageLock),version,installLock);
 const uiFiles=within(root,['ui-ux-pro-max'],directory=>{
  const license=readCheckedFile(directory,'LICENSE').bytes;
  return within(directory,UI_UX_SOURCE.split('/'),skill=>selectUiUxFiles(upstreamEntries(skill),license));
 });
 const browserFiles=within(root,['agent-browser','node_modules','agent-browser'],directory=>
  selectAgentBrowserFiles(upstreamEntries(directory,name=>name==='LICENSE'||name==='skill-data')));
 within(root,['preview'],directory=>writePreview(directory,uiFiles));
 await run('python3',['-B','scripts/search.py','analytics dashboard','--design-system'],{cwd:path.join(work,'preview')});
 return {uiSkills:{
  'ui-ux-pro-max':{source:{type:'git',repository:UI_UX_REPOSITORY,revision},files:uiFiles},
  'agent-browser':{source:{type:'npm',package:'agent-browser',version,integrity},files:browserFiles},
 },packageFiles:{packageJson,packageLock}};
}
export async function acquireExternalSkills({work,safeFs,spawn=nodeSpawn,signal,clock=defaultClock,platforms,packageFiles}){
 let root,owned=false,transferred=false,child,completed,timer,onAbort,termination;try{
  if(typeof work!=='string'||!path.isAbsolute(work)||path.normalize(work)!==work)failure('Acquisition work must be an absolute normalized directory');
  root=safeFs.openRoot(work);const identity=root.stat();if(root.readDir().length)failure('Acquisition work directory must be empty');owned=true;
  if(signal?.aborted)throw new AcquisitionError('External skill acquisition cancelled',{code:'ARC_ACQUISITION_CANCELLED'});
  for(const name of ['home','config',...Object.values(isolationEnvironment(work,platforms)).map(directory=>path.relative(work,directory)),'npm-cache','state','tmp'])root.mkdir(name,0o700);
  for(const name of ['npm-userconfig','npm-globalconfig','gitconfig']){const file=root.openFile(name,{createExclusive:true,mode:0o600});file.close();}
  async function run(command,args,{cwd=work}={}){
  termination=undefined;
  const stdout=[],stderr=[];let startError;
  child=spawn(command,args,{cwd,env:environment(work,platforms),stdio:['ignore','pipe','pipe'],detached:true,shell:false});
  completed=new Promise(resolve=>{child.stdout.on('data',bytes=>stdout.push(Buffer.from(bytes)));child.stderr.on('data',bytes=>stderr.push(Buffer.from(bytes)));child.once('error',error=>{startError=error;});child.once('close',(code,killedBy)=>resolve({code,killedBy}));});
  const interrupted=new Promise((resolve,reject)=>{timer=clock.setTimeout(()=>reject(new AcquisitionError(`External skill acquisition timed out after 300 seconds: ${command}`,{code:'ARC_ACQUISITION_TIMEOUT'})),300000);onAbort=()=>reject(new AcquisitionError('External skill acquisition cancelled',{code:'ARC_ACQUISITION_CANCELLED'}));signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();});
  const result=await Promise.race([completed,interrupted]);clock.clearTimeout(timer);termination=terminateGroup(child,completed,clock);await termination;
  if(signal?.aborted)throw new AcquisitionError('External skill acquisition cancelled',{code:'ARC_ACQUISITION_CANCELLED'});
  if(startError)throw new AcquisitionError(`Cannot start upstream ${command}: ${startError.message}`,{cause:startError});
  const errorText=decode(Buffer.concat(stderr),'stderr',command);if(result.code!==0)failure(`Upstream ${command} failed with exit code ${result.code}${errorText.trim()?': '+errorText.trim():''}`);
  signal?.removeEventListener('abort',onAbort);onAbort=undefined;
  return decode(Buffer.concat(stdout),'stdout',command);
  }
  if(packageFiles)for(const command of ['git','npm','python3'])await run(command,['--version']);
  async function revisionOf(directory){
   const revision=(await run('git',['-C',directory,'rev-parse','HEAD'])).trim();
   if(!/^[a-f0-9]{40,64}$/.test(revision))failure('Git returned an invalid revision');
   return revision;
  }
  await run('git',[...ARGV,path.join(work,'upstream')]);
  const revision=await revisionOf(path.join(work,'upstream'));
  const current=safeFs.openRoot(work);try{const now=current.stat();if(now.dev!==identity.dev||now.ino!==identity.ino)failure('Acquisition work path was replaced');}finally{current.close();}
  const agents=root.openDir('upstream');let directory;try{directory=agents.openDir('skills');}finally{agents.close();}
  const skills=new Map();try{for(const name of SKILLS){const skill=directory.openDir(name);try{skills.set(name,snapshotSkill(skill,path.join(work,'upstream/skills',name),REQUIRED[name]));}finally{skill.close();}}}finally{directory.close();}
  const upstream=root.openDir('upstream');let license;try{license=readCheckedFile(upstream,'LICENSE').bytes;}finally{upstream.close();}
  const references=createReferenceBundle({skills,license,revision});
  const extra=packageFiles?await acquireUiSkills({root,work,run,packageFiles,revisionOf}):{};
  let disposed=false;
  const dispose=async()=>{
   if(disposed)return;disposed=true;
   try{clearHeldDirectory(root);}
   catch(cause){throw new AcquisitionError('Cannot dispose private acquisition work; preserve residual work',{code:'ARC_ACQUISITION_CLEANUP',cause,residualPaths:[work]});}
   finally{root.close();}
  };
  transferred=true;return{work,skills,references,dispose,...extra};
 }catch(cause){let error=cause instanceof AcquisitionError?cause:new AcquisitionError(`External skill acquisition failed: ${cause.message}`,{cause});
  try{if(child&&completed){termination??=terminateGroup(child,completed,clock);await termination;}if(owned)clearHeldDirectory(root);}catch(cleanup){error=new AcquisitionError(`Acquisition cleanup failed; preserve residual work: ${work}`,{code:'ARC_ACQUISITION_CLEANUP',cause:cleanup,residualPaths:[work]});error.work=work;}
  throw error;
 }finally{if(timer!==undefined)clock.clearTimeout(timer);if(onAbort)signal?.removeEventListener('abort',onAbort);if(!transferred)root?.close();}
}
