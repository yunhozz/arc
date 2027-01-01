import {openNoFollow, fstatIdentity} from './host-native.mjs';
import {runtimeRegistryOf, routingProfileFile} from './platform-registry.mjs';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {cooperativeVersions} from './bootstrap.mjs';
import {inspectPath, within, workflowStatePath} from './scope.mjs';
import {validateCooperativeState} from './cooperative-schema.mjs';
import {resolveConfigHome, resolveLocalCli, probePlatformAuth, probeCodexAuthStatus, probeCliVersion} from './local-cli.mjs';
import {LEGACY_ROUTING_ROLES, ROUTING_ROLES, displayRoutingRole, parseRoleRoutingConfig} from './role-routing-config.mjs';
import {DEFAULT_POLICY, HOST_SANDBOX_GATES, reason, profileName, revisionTag, hostGateReasons, bridgeGateReasons, environmentReasons, initialClaims, capabilityReasons} from './role-dispatch-policy.mjs';
import {NON_TERMINAL_STATES, TERMINAL_STATES, createLease, listLeases, pruneTerminalLeases, readHostLimits, autoCancelStaleReserved, autoCancelFields, blockingDispatchesOf, cleanupEligibleLease, readLease, writeLease, readRepositoryRecord, writeRepositoryRecord, removeRepositoryRecord, sameRepositoryLease} from './role-dispatch-store.mjs';
import {isLivePair, listPairs, pairSlotHolds} from './pair-store.mjs';
import type {PairMember, PairRecord} from './pair-store.mjs';
import {allowedPathsCoverControl, claudeProjectSettingsWidenScope, claudeUserSettingsWidenScope, resolveWorktree} from './role-observe.mjs';
import {grokUserConfigWidensScope} from './grok-sandbox.mjs';
import {defaultEnvPresetCandidates, defaultToolAccess, effectiveGrants, markerPreset, suggestToolAccess, toolAccessPreflight, toolAccessReasons, validateToolAccess} from './tool-access.mjs';
import {platformSandboxHold, windowsSandboxRequest} from './role-bridge-args.mjs';
import {checkWindowsSandbox} from './windows-sandbox.mjs';
import {readPlanDocumentEvidence} from './git-evidence.mjs';
import {planningDocumentKinds} from './schema.mjs';
import {stopNativeHostServices} from './native-host-service.mjs';
import {hostServicePreflight} from './host-service.mjs';
import {isUiRole, normalizeUiSurfaces, testerWithoutUi, uiEvidenceProblems, uiSurfaceProblems, uiSurfacesOf} from './ui-evidence.mjs';
import {loadUiSkills, uiSkillsResult} from './ui-skills.mjs';
import type {PlatformRegistry,RegistryContext} from './platform-registry.mjs';
import type {RoutingPolicy} from './role-dispatch-policy.mjs';
import type {LocalCliContext} from './local-cli.mjs';
import type {WorktreeTarget} from './role-observe.mjs';
import type {Lease} from './role-dispatch-store.mjs';
import type {BigIntStats} from 'node:fs';
import type {ToolGrants} from './tool-access.mjs';
import type {WindowsSandboxCheck} from './windows-sandbox.mjs';

// Routing assignment request, dispatch lease and routing decision JSON; assignmentProblems and the lease store validate the fields before use.
type Dict=Record<string,any>;
export type RuntimeHomes=Record<string,string>;
export type RoutingContext=RegistryContext&{cwd?:string;userHome?:string;env?:NodeJS.ProcessEnv;workflowId?:string|null;hostPlatform?:string;executionEnvironment?:string};
/** Test injection. Product callers do not pass it. */
export type WindowsSandboxOption={osRelease?:string;check?:typeof checkWindowsSandbox};
export type InvalidField={field:string;problem:string;expected:string};
export type RoutingError=Error&{code?:string;residualPaths?:string[];failure?:unknown;value?:unknown};
type ObservedTarget=WorktreeTarget&{realpath:string;gitCommonDir:string};
type FileIdentity = {dev: number | bigint; ino: number | bigint};

function sameFileIdentity(a:FileIdentity, b:FileIdentity) {
 return a.dev===b.dev&&a.ino===b.ino;
}

function withFileIdentity<T extends FileIdentity>(stat:T, handle?:{fd:number}) {
 const {dev,ino}=process.platform==='win32'&&handle?fstatIdentity(handle.fd):stat;
 return Object.assign(stat,{identity:{dev,ino}});
}

type RoutingFileStat=ReturnType<typeof withFileIdentity<BigIntStats>>;
type StatSnapshot=Array<{filename:string;stat:RoutingFileStat}>;

async function routingFileStat(filename:string){
 if(process.platform!=='win32')return withFileIdentity(await fs.lstat(filename,{bigint:true}));
 const handle=await openNoFollow(filename,constants.O_RDONLY);
 try{return withFileIdentity(await handle.stat({bigint:true}),handle);}
 finally{await handle.close();}
}

const exact=(value:unknown,keys:string[])=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const hash=(bytes:Buffer)=>'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
const equalStat=(a:RoutingFileStat,b:RoutingFileStat)=>sameFileIdentity(a.identity,b.identity)&&(['mode','size','mtimeNs','ctimeNs'] as const).every(key=>a[key]===b[key]);
const validHash=(value:unknown)=>typeof value==='string'&&/^sha256:[a-f0-9]{64}$/.test(value);
const FINAL_SCOPES = ['initial', 'shard', 'recheck'];

async function readStable(filename:string,snapshot:StatSnapshot){
 await inspectPath(filename);
 const before=await routingFileStat(filename);
 if(!before.isFile()||before.isSymbolicLink()||before.size>10485760n)throw Error('Unsafe file');
 const handle=await openNoFollow(filename,constants.O_RDONLY);
 try{
  const opened=withFileIdentity(await handle.stat({bigint:true}),handle);if(!equalStat(before,opened))throw Error('File changed');
  const bytes=await handle.readFile() as Buffer;const after=withFileIdentity(await handle.stat({bigint:true}),handle);const named=await routingFileStat(filename);
  if(!equalStat(opened,after)||!equalStat(after,named))throw Error('File changed');
  snapshot.push({filename,stat:named});return bytes;
 }finally{await handle.close();}
}
async function checkSnapshot(snapshot:StatSnapshot){
 for(const entry of snapshot){await inspectPath(entry.filename);if(!equalStat(entry.stat,await routingFileStat(entry.filename)))throw Error('File changed');}
}
export async function acquireRoleRoutingLock(home:string){
 await inspectPath(home,{directory:true});
 const filename=path.join(home,'arc-role-platform-routing.lock'),operationId=crypto.randomUUID();
 const handle=await fs.open(filename,'wx',0o600);let identity:RoutingFileStat|undefined,closed=false;
 try{
  identity=withFileIdentity(await handle.stat({bigint:true}),handle);
  if(!identity.isFile())throw Error('Created lock is not a regular file');
  await handle.writeFile(JSON.stringify({version:1,operationId,pid:process.pid,createdAt:new Date().toISOString()})+'\n');
  await handle.sync();
  await handle.close();closed=true;
 }catch(cause){
  let residual=true;
  try{
   if(!identity?.isFile())throw Error('Created lock identity is unavailable');
   const opened=withFileIdentity(await handle.stat({bigint:true}),handle),named=await routingFileStat(filename);
   if(!opened.isFile()||!named.isFile()||named.isSymbolicLink()||!sameFileIdentity(opened.identity,identity.identity)||!sameFileIdentity(named.identity,identity.identity))throw Error('Created lock identity changed');
   await fs.unlink(filename);residual=false;
  }catch{}
  if(!closed)try{await handle.close();}catch{}
  const error=new Error(residual?'Composite lock initialization failed; inspect the residual path':'Composite lock initialization failed',{cause}) as RoutingError;
  error.code='ARC_ROUTING_LOCK_INITIALIZATION';if(residual)error.residualPaths=[filename];throw error;
 }
 return async()=>{
  try{
   const stat=await routingFileStat(filename);
   if(!stat.isFile()||stat.isSymbolicLink()||!sameFileIdentity(stat.identity,identity!.identity))return false;
   const data=JSON.parse(await fs.readFile(filename,'utf8'));
   if(!exact(data,['version','operationId','pid','createdAt'])||data.version!==1||data.operationId!==operationId||data.pid!==process.pid)return false;
   const current=await routingFileStat(filename);if(!sameFileIdentity(current.identity,identity!.identity))return false;
   await fs.unlink(filename);return true;
  }catch{return false;}
 };
}
export function resolveRuntimeHomes(context:RoutingContext){
 const homes:RuntimeHomes={};
 for(const id of runtimeRegistryOf(context).platformIds()){
  try{homes[id]=resolveConfigHome(id,context);}catch{/* unresolved homes are omitted */}
 }
 return homes;
}
export function matchRegisteredHome({dir,homes}:{dir:string;homes:RuntimeHomes}){
 const resolved=path.resolve(dir);
 for(const [id,home] of Object.entries(homes))if(path.resolve(home)===resolved)return id;
 return null;
}
export async function locateAnchorHome({host,homes}:{host:string;homes:RuntimeHomes}){
 const home=homes[host];if(typeof home!=='string'||!path.isAbsolute(home))throw Error('Invalid host home');
 const marker=JSON.parse((await readStable(path.join(home,'arc-role-platform-routing.prepared.json'),[])).toString('utf8'));
 if(!exact(marker,['version','revision','platform','targetHome','activeConfigPath','configHash','runtime','profiles'])||marker.version!==1||typeof marker.revision!=='string'||!marker.revision||marker.platform!==host||marker.targetHome!==home||!validHash(marker.configHash)||!exact(marker.runtime,['version','hash','policyHash'])||typeof marker.runtime.version!=='string'||!marker.runtime.version||!validHash(marker.runtime.hash)||!validHash(marker.runtime.policyHash)||!marker.profiles||typeof marker.profiles!=='object'||Array.isArray(marker.profiles))throw Error('Invalid marker');
 const active=marker.activeConfigPath;
 if(typeof active!=='string'||!path.isAbsolute(active)||path.normalize(active)!==active||path.basename(active)!=='arc-role-platform-routing.json')throw Error('Invalid marker');
 const anchorHome=path.dirname(active);
 if(matchRegisteredHome({dir:anchorHome,homes})===null)throw Error('Unregistered anchor home');
 return anchorHome;
}
/** Only an absent marker means standalone. A broken or unreadable one stays an activation failure. */
export async function hasRoutingMarker(hostHome:string){
 try{await fs.lstat(path.join(hostHome,'arc-role-platform-routing.prepared.json'));return true;}
 catch(error){if((error as NodeJS.ErrnoException|null)?.code==='ENOENT')return false;throw error;}
}
export async function readActivation(homes:RuntimeHomes,expectedRevision:unknown,{anchorHome=homes.codex,host,runtimePlatforms}:{anchorHome?:string;host?:string;runtimePlatforms?:PlatformRegistry}={}){
 const snapshot:StatSnapshot=[],activePath=path.join(anchorHome,'arc-role-platform-routing.json');
 const configBytes=await readStable(activePath,snapshot),config=parseRoleRoutingConfig(configBytes.toString('utf8'),{runtimePlatforms});
 if(anchorHome!==homes[config.platforms[0]])throw Error('Anchor mismatch');
 if(host!==undefined&&!config.platforms.includes(host))throw Error('Host outside participating platforms');
 if(config.revision!==expectedRevision)throw Error('Revision mismatch');
 const versions=await cooperativeVersions();
 for(const platform of config.platforms){
  const home=homes[platform],marker=JSON.parse((await readStable(path.join(home,'arc-role-platform-routing.prepared.json'),snapshot)).toString('utf8'));
  if(!exact(marker,['version','revision','platform','targetHome','activeConfigPath','configHash','runtime','profiles'])||marker.version!==1||marker.revision!==config.revision||marker.platform!==platform||marker.targetHome!==home||marker.activeConfigPath!==activePath||marker.configHash!==hash(configBytes))throw Error('Invalid marker');
  if(!exact(marker.runtime,['version','hash','policyHash'])||marker.runtime.version!==versions.runtime||!validHash(marker.runtime.hash)||!validHash(marker.runtime.policyHash))throw Error('Invalid runtime marker');
  if(marker.runtime.hash!==versions.runtimeHash||marker.runtime.policyHash!==versions.policyHash)throw Error('Runtime mismatch');
  const roles=ROUTING_ROLES.filter(role=>config.roles[role].platform===platform);
  if(!exact(marker.profiles,roles))throw Error('Invalid profiles');
  for(const role of roles){
   const relative=`agents/${routingProfileFile(runtimeRegistryOf({runtimePlatforms}).getPlatform(platform)!,role)}`,entry=marker.profiles[role];
   if(!exact(entry,['path','hash'])||entry.path!==relative||!validHash(entry.hash)||hash(await readStable(path.join(home,relative),snapshot))!==entry.hash)throw Error('Profile mismatch');
  }
 }
 await checkSnapshot(snapshot);
 if(host!==undefined&&await locateAnchorHome({host,homes})!==anchorHome)throw Error('Host marker changed');
 return config;
}


const HOST_ERRORS=['EACCES','EPERM','EROFS'];
export async function probeHomeWritable(home:string, {unlink = fs.unlink}:{unlink?:typeof fs.unlink} = {}) {
 const file = path.join(home, '.arc-host-probe-' + crypto.randomUUID());
 let handle;
 try {
  handle = await openNoFollow(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
 } catch (error) {
  return {ok: false, code: HOST_ERRORS.includes((error as NodeJS.ErrnoException|null)?.code!) ? 'host_sandbox_blocked' : 'activation_unverified'};
 }
 let closed = false;
 try {
  await handle.close();
  closed = true;
 } catch { /* Attempt to remove the file even if close fails. */ }
 try {
  await unlink(file);
 } catch {
  return {ok: false, code: 'host_sandbox_blocked', residualPaths: [file]};
 }
 return closed ? {ok: true} : {ok: false, code: 'activation_unverified'};
}

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const lockFile=(codexHome:string)=>path.join(codexHome,'arc-role-platform-routing.lock');
// Windows refuses to create the lock while the previous one is still being deleted (J94).
const LOCK_REMOVAL_ERRORS=['EPERM','EACCES','EBUSY'];
/** Runs fn under the shared routing lock. EEXIST, and on win32 a denial that may come from a lock being removed, is retried; the lock file is never removed except by its owner. */
export async function withRoutingLock<T>(codexHome:string,fn:()=>Promise<T>|T,{retryMs=DEFAULT_POLICY.lockRetryMs,platform=process.platform,acquire=acquireRoleRoutingLock}:{retryMs?:number;platform?:string;acquire?:typeof acquireRoleRoutingLock}={}){
 const deadline=Date.now()+retryMs;let release!:()=>Promise<boolean>;
 for(;;){
  try{release=await acquire(codexHome);break;}
  catch(error){
   if((error as RoutingError|null)?.code==='EEXIST'){
    if(Date.now()>=deadline){const busy=new Error('Routing lock is busy; inspect the residual path',{cause:error}) as RoutingError;busy.code='ARC_ROUTING_LOCK_BUSY';busy.residualPaths=[lockFile(codexHome)];throw busy;}
    await sleep(50);continue;
   }
   const removing=platform==='win32'&&LOCK_REMOVAL_ERRORS.includes((error as RoutingError|null)?.code!);
   if(removing&&Date.now()<deadline){await sleep(50);continue;}
   if(removing||HOST_ERRORS.includes((error as RoutingError|null)?.code!)){const denied=new Error('The host denied access to the routing lock',{cause:error}) as RoutingError;denied.code='ARC_HOST_SANDBOX';throw denied;}
   throw error;
  }
 }
 let value!:T,failure:unknown,failed=false;
 try{value=await fn();}catch(error){failed=true;failure=error;}
 let released=false;try{released=await release();}catch{}
 if(!released){
  const error=new Error('Routing lock ownership could not be verified; inspect the residual path') as RoutingError;
  error.code='ARC_ROUTING_LOCK_RELEASE';error.residualPaths=[lockFile(codexHome)];if(failed)error.failure=failure;else error.value=value;throw error;
 }
 if(failed)throw failure;return value;
}

const textValue=(value:unknown)=>typeof value==='string'&&/^[^\p{Cc}]{1,256}$/u.test(value);
const validRelativePath=(value:unknown)=>typeof value==='string'&&value.length>0&&value.length<=1024&&!value.includes('\0')&&!value.startsWith('/')&&!/^[A-Za-z]:/.test(value)&&value.replace(/\/$/,'').split('/').every(part=>part&&part!=='..');
const hostOf=(context:RoutingContext)=>runtimeRegistryOf(context).isPlatformId(context?.hostPlatform)?context.hostPlatform:null;
const environmentOf=(context:RoutingContext,host:string|null)=>runtimeRegistryOf(context).getPlatform(host)?.executionEnvironments.includes(context?.executionEnvironment!)?context.executionEnvironment:null;
function normalizePlanRef(planRef:Dict|null|undefined){
 const depth=planRef?.depth==='Bounded'?'Planned':planRef?.depth;
 if(['Direct','Small','Scoped','Spike'].includes(depth)){
  if(!exact(planRef,['depth','omissionReason'])||!textValue(planRef!.omissionReason))return null;
  return {form:'omitted' as const,depth,omissionReason:planRef!.omissionReason};
 }
 if(!['Planned','Architectural'].includes(depth)||!exact(planRef,['depth','approvalRef','documents']))return null;
 const {approvalRef,documents}=planRef!;
 if(!textValue(approvalRef)||!Array.isArray(documents)||documents.length<1||documents.length>16)return null;
 const required=['kind','path','approvedSha256'],kinds=planningDocumentKinds(depth);
 const paths=new Set(),seenKinds=new Set(),normalized=[];
 for(const document of documents){
  const hasPending=exact(document,[...required,'pendingSha256']);
  if(!hasPending&&!exact(document,required))return null;
  const {kind,path,approvedSha256}=document;
  const pendingSha256=hasPending?document.pendingSha256:null;
  if(!kinds.includes(kind)||!validRelativePath(path)||paths.has(path)||!validHash(approvedSha256)||
    (hasPending&&!validHash(pendingSha256))||pendingSha256===approvedSha256)return null;
  paths.add(path);seenKinds.add(kind);
  normalized.push({kind,path,approvedSha256,pendingSha256});
 }
 if(seenKinds.size!==kinds.length)return null;
 return {form:'documents' as const,depth,approvalRef,documents:normalized};
}
export function compactInvalidFields(problems:InvalidField[]){
 const fields=new Set<string>(),invalidFields:InvalidField[]=[];
 for(const problem of problems){
  if(fields.has(problem.field))continue;
  fields.add(problem.field);
  invalidFields.push(problem);
  if(invalidFields.length===32)break;
 }
 return invalidFields.length?{invalidFields}:{};
}

function testerModeProblems(role:unknown,input:Dict):InvalidField[]{
 const problems:InvalidField[]=[];
 const add=(field:string,problem:string,expected:string)=>problems.push({field,problem,expected});
 const hasMode=Object.hasOwn(input,'mode'),modes=['task','final','baseline'];
 if(role==='arc_tester'){
  if(!hasMode)add('mode','missing',modes.join(', '));
  else if(!modes.includes(input.mode))add('mode','invalid_value',modes.join(', '));
 }else if(hasMode)add('mode','not_allowed','arc_tester only');

 const hasFinalScope=Object.hasOwn(input,'finalScope');
 if(role==='arc_tester'&&hasMode&&input.mode==='final'){
  if(!hasFinalScope)add('finalScope','missing',FINAL_SCOPES.join(', '));
  else if(!FINAL_SCOPES.includes(input.finalScope))add('finalScope','invalid_value',FINAL_SCOPES.join(', '));
 }else if(hasFinalScope&&(role!=='arc_tester'||(hasMode&&modes.includes(input.mode)))){
  add('finalScope','not_allowed','arc_tester mode final only');
 }
 return problems;
}

export function assignmentProblems({context,assignment,expectedRevision,planRef=assignment?.role==='arc_implementer'?normalizePlanRef(assignment.planRef):null}:{context:RoutingContext;assignment:Dict|null|undefined;expectedRevision:unknown;planRef?:ReturnType<typeof normalizePlanRef>}){
 const problems:InvalidField[]=[];
 const add=(field:string,problem:string,expected:string)=>problems.push({field,problem,expected});
 const host=hostOf(context);
 if(!host)add('hostPlatform','invalid_value','registered host platform ID');
 else if(!environmentOf(context,host))add('executionEnvironment','invalid_value','execution environment of hostPlatform');
 if(!textValue(context?.workflowId))add('workflow','invalid_value','workflow ID');
 const role=assignment?.role;
 const validRole=ROUTING_ROLES.includes(role);
 if(!validRole)add('role','invalid_value',ROUTING_ROLES.join(', '));
 const textRule='1 to 256 characters without control characters';
 if(!textValue(assignment?.requestId))add('requestId','invalid_value',textRule);
 if(!textValue(assignment?.taskId))add('taskId','invalid_value',textRule);
 if(!textValue(expectedRevision))add('expectedRevision','invalid_value',textRule);
 if(!validRole)return problems;
 problems.push(...uiSurfaceProblems(role,assignment!));
 if(assignment!.toolAccess!==undefined&&validateToolAccess(role,assignment!.toolAccess)===null)add('toolAccess','invalid_value','toolAccess request allowed for this role');

 if(role==='arc_implementer'){
  if(!Object.hasOwn(assignment!,'planRef'))add('planRef','missing','required for arc_implementer');
  else if(planRef===null){
   const {documents}=assignment!.planRef??{};
   const before=problems.length;
   if(Array.isArray(documents)){
    for(const [index,document] of documents.slice(0,16).entries()){
     if(document==null)continue;
     for(const key of ['approvedSha256','pendingSha256']){
      if(Object.hasOwn(document,key)&&!validHash(document[key]))add(`planRef.documents[${index}].${key}`,'invalid_value','sha256:<64 lowercase hex>');
     }
    }
   }
   if(problems.length===before)add('planRef','invalid_value','complete document set or omission for the depth');
  }
 }else if(Object.hasOwn(assignment!,'planRef'))add('planRef','not_allowed','arc_implementer only');

 problems.push(...testerModeProblems(role,assignment!));

 const paths=assignment!.allowedPaths,pathRule='list of worktree-relative paths';
 if(role==='arc_implementer'){
  if(paths===undefined)add('allowedPaths','missing',`non-empty ${pathRule}`);
  else if(!Array.isArray(paths)||paths.length===0||!paths.every(validRelativePath))add('allowedPaths','invalid_value',`non-empty ${pathRule}`);
 }else if(paths!==undefined){
  if(role!=='arc_tester')add('allowedPaths','not_allowed','arc_implementer or arc_tester only');
  else if(!Array.isArray(paths)||!paths.every(validRelativePath))add('allowedPaths','invalid_value',pathRule);
 }
 return problems;
}
const blankResult=(host:string|null,environment:string|null|undefined,role:string|null)=>({decision:'hold',routeStatus:'held',supportStatus:'unverified',dispatchId:null,route:null,profileName:null,executionEnvironment:environment,hostPlatform:host,role,requested:null,authentication:null,cliVersion:null,claims:null,reasons:[]});
const classify=(error:RoutingError|null|undefined)=>{
 const code=error?.code==='ARC_ROUTING_LOCK_RELEASE'&&error.failure?(error.failure as RoutingError).code:error?.code;
 return code==='ARC_HOST_SANDBOX'||HOST_ERRORS.includes(code!)?'host_sandbox_blocked':'activation_unverified';
};
export {classify as classifyRoutingError};
export async function authenticate(platform:string,context:RoutingContext,policy:RoutingPolicy):Promise<{cli:LocalCliContext|null;authentication:{status?:string;authStatus?:string;reason?:string}}>{
 const cli=resolveLocalCli(platform,context) as LocalCliContext&{reason?:string};
 if(cli.reason)return {cli:null,authentication:{status:cli.reason==='cli_not_found'?'Not Available':'Incomplete',reason:cli.reason}};
 const kind=runtimeRegistryOf(context).getPlatform(platform)!.auth.kind;
 const auth=await (kind==='codex-refresh'?probeCodexAuthStatus:probePlatformAuth)(cli,{timeoutMs:policy.probeTimeoutMs}) as {authStatus?:string;reason?:string};
 if(kind==='none')return {cli,authentication:auth};
 return {cli,authentication:{status:auth.authStatus==='authenticated'?'Available':auth.authStatus==='unauthorized'?'Unauthorized':'Incomplete',...(auth.reason?{reason:auth.reason}:{})}};
}
export const versionOf=(cli:LocalCliContext|null,policy:RoutingPolicy)=>cli?probeCliVersion(cli,{timeoutMs:policy.probeTimeoutMs}):{version:null,reason:'cli_not_found'};
export async function readRevision(homes:RuntimeHomes,{anchorHome=homes.codex,runtimePlatforms}:{anchorHome?:string;runtimePlatforms?:PlatformRegistry}={}){
 const bytes=await readStable(path.join(anchorHome,'arc-role-platform-routing.json'),[]);
 return parseRoleRoutingConfig(bytes.toString('utf8'),{runtimePlatforms}).revision;
}
export async function readProfileHash(home:string,role:string){
 const marker=JSON.parse(await fs.readFile(path.join(home,'arc-role-platform-routing.prepared.json'),'utf8'));
 const hashValue=marker?.profiles?.[role]?.hash;if(!validHash(hashValue))throw Error('Invalid profile hash');return hashValue;
}
export const residualOf=(error:RoutingError|null|undefined)=>Array.isArray(error?.residualPaths)?error.residualPaths:undefined;

function validCleanupInput(input:Dict,host:string|null,environment:string|null|undefined){
 if(!host||!environment||!exact(input,['hostPlatform','executionEnvironment','approvalRef','dispatches'])||
    input.hostPlatform!==host||input.executionEnvironment!==environment||!textValue(input.approvalRef)||
    !Array.isArray(input.dispatches)||input.dispatches.length<1||input.dispatches.length>20)return false;
 const ids=new Set();
 for(const item of input.dispatches){
  if(!exact(item,['dispatchId','state','updatedAt']))return false;
  const {dispatchId,state,updatedAt}=item;
  if(typeof dispatchId!=='string'||!/^[A-Za-z0-9._-]{1,128}$/.test(dispatchId)||dispatchId.startsWith('.')||
     ids.has(dispatchId)||!NON_TERMINAL_STATES.includes(state)||!textValue(updatedAt))return false;
  ids.add(dispatchId);
 }
 return true;
}

/** Rechecks operator-selected leases under the routing lock before cancelling them across workflows. */
export async function cleanupDispatches({context,input,now=Date.now(),policy=DEFAULT_POLICY}:{context:RoutingContext;input?:Dict;now?:number;policy?:RoutingPolicy}={} as {context:RoutingContext;input?:Dict;now?:number;policy?:RoutingPolicy}){
 const host=hostOf(context),environment=environmentOf(context,host);
 const result:Dict={decision:'hold',hostPlatform:host,executionEnvironment:environment,cleaned:[],skipped:[],reasons:[]};
 if(!validCleanupInput(input!,host,environment)){
  result.decision='deny';result.reasons=[reason('invalid_request')];return result;
 }
 const homes=resolveRuntimeHomes(context),runtimePlatforms=runtimeRegistryOf(context);
 try{
  const anchorHome=await locateAnchorHome({host,homes} as {host:string;homes:RuntimeHomes});
  await withRoutingLock(anchorHome,async()=>{
   for(const {dispatchId,state,updatedAt} of input!.dispatches){
    const lease=await readLease(anchorHome,dispatchId,{runtimePlatforms});
    if(!lease){
     result.skipped.push({dispatchId,reason:'missing'});
    }else if(!NON_TERMINAL_STATES.includes(lease.state)||lease.state!==state||lease.updatedAt!==updatedAt){
     result.skipped.push({dispatchId,reason:'changed'});
    }else if(!cleanupEligibleLease(lease)){
     result.skipped.push({dispatchId,reason:'not_eligible'});
    }else{
     const terminal={level:'operator-attested',source:'runtime-cleanup',observed:'cancelled',approvalRef:input!.approvalRef};
     if(lease.route==='native')await stopNativeHostServices(anchorHome,lease,{graceMs:policy.cancelGraceMs});
     await writeLease(anchorHome,{...lease,state:'cancelled',reasons:[],claims:{...lease.claims,terminal}},{now,runtimePlatforms});
     result.cleaned.push(dispatchId);
    }
   }
  },{retryMs:policy.lockRetryMs});
  result.decision='allow';
 }catch(error){
  result.reasons=[reason(classify(error as RoutingError))];
  const residual=residualOf(error as RoutingError);if(residual)result.residualPaths=residual;
 }
 return result;
}

/** Reports the active revision, per-role routes, profile names, authentication and CLI versions. Never reserves a lease. */
export async function routingStatus({context,now=Date.now(),policy=DEFAULT_POLICY}:{context:RoutingContext;now?:number;policy?:RoutingPolicy}={} as {context:RoutingContext;now?:number;policy?:RoutingPolicy}){
 const host=hostOf(context),environment=environmentOf(context,host);
 const result:Dict={decision:'hold',revision:null,hostPlatform:host,executionEnvironment:environment,roles:null,platforms:null,pruned:{removed:0,errors:0},reasons:[]};
 if(!host||!environment){result.decision='deny';result.reasons=[reason('invalid_request')];return result;}
 const homes=resolveRuntimeHomes(context),runtimePlatforms=runtimeRegistryOf(context);let anchorHome;
 try{anchorHome=await locateAnchorHome({host,homes});}
 catch{result.reasons=[reason('activation_unverified')];return result;}
 try{
  await withRoutingLock(anchorHome,async()=>{
   let config;try{config=await readActivation(homes,await readRevision(homes,{anchorHome,runtimePlatforms}),{anchorHome,host,runtimePlatforms});}catch{result.reasons=[reason('activation_unverified')];return;}
   result.pruned=await pruneTerminalLeases(anchorHome,{now,retentionMs:policy.leaseRetentionMs,runtimePlatforms});
   result.revision=config.revision;result.roles={};
   for(const role of ROUTING_ROLES){const requested=config.roles[role];result.roles[role]={route:requested.platform===host?'native':'bridge',platform:requested.platform,model:requested.model,effort:requested.effort,profileName:profileName(requested.platform,role,{runtimePlatforms}),revisionTag:revisionTag(config.revision)};}
   result.platforms={};
   for(const platform of config.platforms.filter(name=>name===host||ROUTING_ROLES.some(role=>config.roles[role].platform===name))){
    const {cli,authentication}=await authenticate(platform,context,policy);
    result.platforms[platform]={authentication,cliVersion:await versionOf(cli,policy)};
   }
   result.decision='allow';
  },{retryMs:policy.lockRetryMs});
 }catch(error){
  result.decision='hold';result.revision=null;result.roles=null;result.platforms=null;result.reasons=[reason(classify(error as RoutingError))];
  const residual=residualOf(error as RoutingError);if(residual)result.residualPaths=residual;
 }
 return result;
}

const hasStarted = (lease:Lease) => lease.route === 'bridge'
 ? lease.supervisor !== null || lease.child !== null
 : lease.nativeAgentId !== null;

export const isFinalTesterLease = (lease:Lease) => lease.role === 'arc_tester' && lease.gate?.kind === 'tester' && lease.gate.mode === 'final';

function lastImplementerTimeOf(implementers:Lease[]) {
 let lastImplementerTime:number|null = null;
 for (const lease of implementers) {
  if (hasStarted(lease) && TERMINAL_STATES.includes(lease.state)) {
   lastImplementerTime = Math.max(lastImplementerTime ?? -Infinity, Date.parse(lease.updatedAt));
  }
 }
 return lastImplementerTime;
}

const partOf = (pair:PairRecord, part:PairMember['part']) => pair.members.find(member => member.part === part);

/** A native fixer may still run, so the pair record, not its lease, shows that the first fix is done. */
const awaitsRecheck = (pair:PairRecord) => pair.kind === 'final-test-fix' && isLivePair(pair) && partOf(pair, 'judge')?.dispatchId === null &&
 pair.rounds.some(round => round.from === partOf(pair, 'fixer')?.role);

/** Resuming a member moves its lease time, so gates read the state saved when its first pair opened. */
function leasesAtPairOpen(leases:Lease[], pairs:PairRecord[]):Lease[] {
 const saved = new Map<string,{state:string;updatedAt:string}>();
 for (const {dispatchId, gateSnapshot} of pairs.flatMap(pair => pair.members)) {
  if (!dispatchId || !gateSnapshot) continue;
  const known = saved.get(dispatchId);
  if (!known || Date.parse(gateSnapshot.updatedAt) < Date.parse(known.updatedAt)) saved.set(dispatchId, gateSnapshot);
 }
 return leases.map(lease => ({...lease, ...saved.get(lease.dispatchId)}));
}

/** The final roles of a pair work under the task ID `final`, not under the follow-up task of the pair. */
function pairMemberTaskId(pair:PairRecord, member:PairMember, leases:Lease[]) {
 const final = pair.kind === 'final-test-fix' && member.part === 'judge' ||
  pair.kind === 'review-fix' && (member.part === 'judge' || member.part === 'confirmer');
 return leases.find(lease => lease.dispatchId === member.dispatchId)?.taskId ?? member.prepare?.taskId ?? (final ? 'final' : pair.taskId);
}

/** Expects leases and pairs scoped to the current repository. */
export function allowedFinalScopesOf({leases, workflowId, pairs=[]}:{leases:Lease[];workflowId:string|null|undefined;pairs?:PairRecord[]}) {
 const workflowLeases = leases.filter(lease => lease.workflowId === workflowId);
 const implementers = workflowLeases.filter(lease => lease.role === 'arc_implementer');
 if (!implementers.some(lease => lease.gate?.kind === 'plan')) return null;
 if (pairs.some(pair => pair.workflowId === workflowId && awaitsRecheck(pair))) return ['recheck'];

 const lastImplementerTime = lastImplementerTimeOf(implementers);
 const finals = leasesAtPairOpen(workflowLeases, pairs.filter(pair => pair.workflowId === workflowId)).filter(isFinalTesterLease);
 const fixAfterFinal = lastImplementerTime !== null && finals.some(lease =>
  hasStarted(lease) && lastImplementerTime > Date.parse(lease.createdAt));
 const initials = finals.filter(lease => !Object.hasOwn(lease.gate, 'finalScope') || lease.gate.finalScope === 'initial');
 const latestInitial = initials.filter(lease => lease.state !== 'cancelled')
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
 const allowed:string[] = [];
 if (!fixAfterFinal && !initials.some(lease => lease.state === 'completed')) allowed.push('initial');
 if (latestInitial && (lastImplementerTime === null || lastImplementerTime <= Date.parse(latestInitial.createdAt))) allowed.push('shard');
 if (fixAfterFinal) allowed.push('recheck');
 return allowed;
}

export function finalTesterRequestHolds({leases, workflowId, finalScope, pairs=[]}:{leases:Lease[];workflowId:string|null|undefined;finalScope:string;pairs?:PairRecord[]}) {
 const allowed = allowedFinalScopesOf({leases, workflowId, pairs});
 if (allowed === null) return [];

 const holds = [];
 const correctionLoop = correctionLoopOf(leasesAtPairOpen(leases.filter(lease => lease.workflowId === workflowId),
  pairs.filter(pair => pair.workflowId === workflowId)));
 if (correctionLoop) {
  const {reviewerDispatchId, finalTesterDispatchId} = correctionLoop;
  holds.push({code: 'final_review_loop_active', detail: `Reviewer ${reviewerDispatchId} started after final Tester ${finalTesterDispatchId}.`});
 }
 if (!allowed.includes(finalScope)) {
  holds.push({code: 'final_scope_mismatch', detail: `Allowed finalScope: ${allowed.join(', ') || 'none'}.`});
 }
 return holds;
}

/** Expects leases and pairs scoped to the current repository. Only the relay of a live pair passes `pairId`. */
export function finalTesterResumeHolds({leases, workflowId, lease, pairs=[], pairId}:{leases:Lease[];workflowId:string|null|undefined;lease:Lease;pairs?:PairRecord[];pairId?:string}) {
 if (!isFinalTesterLease(lease)) return [];
 const workflowLeases = leases.filter(item => item.workflowId === workflowId);
 const implementers = workflowLeases.filter(item => item.role === 'arc_implementer');
 if (!implementers.some(item => item.gate?.kind === 'plan')) return [];

 const workflowPairs = pairs.filter(pair => pair.workflowId === workflowId);
 const ownPair = workflowPairs.find(pair => pair.pairId === pairId && isLivePair(pair));
 const ownPart = ownPair?.members.find(member => member.dispatchId === lease.dispatchId)?.part;
 if (ownPair?.kind === 'review-fix' && ownPart === 'confirmer') return [];
 if (ownPair?.kind === 'review-observation' && ownPart === 'answerer') {
  // The gate accepted this Tester when the pair opened, so only an Implementer that finished afterwards makes it stale.
  const reused = new Set(workflowPairs.filter(pair => pair.kind === 'final-test-fix' && pair.state === 'passed').map(pair => partOf(pair, 'fixer')?.dispatchId));
  const late = implementers.some(item => hasStarted(item) && TERMINAL_STATES.includes(item.state) && !reused.has(item.dispatchId) &&
   Date.parse(item.updatedAt) > Date.parse(ownPair.createdAt));
  return late ? [{code: 'final_scope_mismatch', detail: 'An Implementer finished after this observation pair opened.'}] : [];
 }

 const correctionLoop = correctionLoopOf(leasesAtPairOpen(workflowLeases, workflowPairs));
 if (correctionLoop) {
  const {reviewerDispatchId, finalTesterDispatchId} = correctionLoop;
  return [{code: 'final_review_loop_active', detail: `Reviewer ${reviewerDispatchId} started after final Tester ${finalTesterDispatchId}.`}];
 }
 // A final-test pair reuses one Tester, which is always created before the last fix.
 const ownJudge = ownPair?.kind === 'final-test-fix' && ownPart === 'judge';
 const lastImplementerTime = lastImplementerTimeOf(implementers);
 if (!ownJudge && lastImplementerTime !== null && lastImplementerTime > Date.parse(lease.createdAt)) {
  return [{code: 'final_scope_mismatch', detail: 'An Implementer finished after this final Tester was created.'}];
 }
 // Resuming moves this Tester's completion past the reservation, so that Reviewer could never open a correction loop.
 const reservedReviewers = workflowLeases.filter(item => item.role === 'arc_reviewer' && item.state === 'reserved' && !hasStarted(item));
 if (reservedReviewers.length) {
  return [{code: 'final_review_reserved', detail: `Reserved Reviewer: ${reservedReviewers.map(item => item.dispatchId).join(', ')}.`}];
 }
 return [];
}

function correctionLoopOf(workflowLeases:Lease[]) {
 // The latest started Reviewer can qualify with any final that an earlier Reviewer could use.
 const latestReviewer = workflowLeases.filter(lease => lease.role === 'arc_reviewer' && hasStarted(lease) && Number.isFinite(Date.parse(lease.createdAt)))
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
 if (!latestReviewer) return null;

 const correctionFinal = workflowLeases.filter(isFinalTesterLease)
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  .filter(lease => lease.state === 'completed' && Date.parse(lease.updatedAt) <= Date.parse(latestReviewer.createdAt))
  .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
 return correctionFinal
  ? {reviewerDispatchId: latestReviewer.dispatchId, finalTesterDispatchId: correctionFinal.dispatchId}
  : null;
}

/** Evaluates the Reviewer gate against the workflow's leases after stale reservations are cancelled. Ended pairs count too. */
export function finalTesterCheckOf({leases, workflowId, pairs=[]}:{leases:Lease[];workflowId:string|null|undefined;pairs?:PairRecord[]}) {
 const workflowPairs = pairs.filter(pair => pair.workflowId === workflowId);
 const activePairs = workflowPairs.filter(pair => isLivePair(pair)
  && (pair.kind === 'task-fix' || pair.kind === 'final-test-fix'))
  .map(({pairId, kind, state}) => ({pairId, kind, state}));
 const workflowLeases = leases.filter(lease => lease.workflowId === workflowId);
 const implementers = workflowLeases.filter(lease => lease.role === 'arc_implementer');
 const planRequired = implementers.some(lease => lease.gate?.kind === 'plan');
 if (!planRequired) {
  const basis = implementers.some(lease => lease.gate?.kind === 'plan-omitted')
   ? 'plan-omitted'
   : implementers.length ? 'legacy' : 'no-implementer';
  return {check: {required: false, basis, ...(activePairs.length ? {active: activePairs} : {})},
   codes: activePairs.length ? ['final_review_dispatch_active'] : []};
 }

 const lastImplementerTime = lastImplementerTimeOf(implementers);
 const savedLeases = leasesAtPairOpen(workflowLeases, workflowPairs);
 const finals = savedLeases.filter(isFinalTesterLease)
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
 const completedFinals = finals.filter(lease => lease.state === 'completed');
 // The native fixer of a passed pair is recorded as completed only after the pair ends, so its time says nothing about a later fix.
 const judgedPassedPair = (lease:Lease) => workflowPairs.some(pair => {
  if (pair.kind !== 'final-test-fix' || pair.state !== 'passed' || partOf(pair, 'judge')?.dispatchId !== lease.dispatchId) return false;
  const lastOther = lastImplementerTimeOf(implementers.filter(item => item.route === 'bridge' || item.dispatchId !== partOf(pair, 'fixer')?.dispatchId));
  return lastOther === null || Date.parse(pair.updatedAt) >= lastOther;
 });
 const satisfying = completedFinals.find(lease =>
  lastImplementerTime === null || Date.parse(lease.createdAt) >= lastImplementerTime || judgedPassedPair(lease));

 const correctionLoop = correctionLoopOf(savedLeases);

 const testers = workflowLeases.filter(lease => displayRoutingRole(lease.role) === 'arc_tester');
 const active = [...implementers, ...testers].filter(lease => NON_TERMINAL_STATES.includes(lease.state))
  .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
  .slice(0, 20)
  .map(({dispatchId, role, state}) => ({dispatchId, role: displayRoutingRole(role) ?? role, state}));
 const codes:string[] = [];
 if (!satisfying && !correctionLoop) codes.push('final_tester_required');
 if (active.length || activePairs.length) codes.push('final_review_dispatch_active');
 return {
  check: {
   required: true,
   basis: 'plan',
   lastImplementerAt: lastImplementerTime === null ? null : new Date(lastImplementerTime).toISOString(),
   satisfiedBy: satisfying?.dispatchId ?? null,
   correctionLoop,
   active: [...active, ...activePairs],
   finalTesters: finals.slice(0, 20).map(({dispatchId, state, createdAt}) => ({dispatchId, state, createdAt})),
  },
  codes,
 };
}

async function readCooperativeState(target:ObservedTarget,workflowId:string){
 try{
  const filename=await workflowStatePath(target,workflowId);
  const handle=await openNoFollow(filename,constants.O_RDONLY);
  try{
   const state=validateCooperativeState(JSON.parse(await handle.readFile('utf8') as string));
   return state.workflowId===workflowId?state:null;
  }finally{await handle.close();}
 }catch{return null;}
}

async function isFollowUpTask(target:ObservedTarget|null,workflowId:string,taskId:string){
 const state=target?await readCooperativeState(target,workflowId):null;
 return state?.tasks.some((task:Dict)=>task.id===taskId&&task.followUp!==undefined)??false;
}

async function hasPreparedCooperativeAssignment(target:ObservedTarget,workflowId:string,{taskId,allowedPaths}:Dict){
 const state=await readCooperativeState(target,workflowId);
 if(!state)return false;
 try{
  const allowed=new Set(allowedPaths.map((relative:string)=>path.relative(target.realpath,path.resolve(target.realpath,relative))));
  return state.intents.some((intent:Dict)=>{
   if(intent.operation!=='assign-agent'||intent.taskId!==taskId||intent.status!=='prepared'||!Array.isArray(intent.paths)||!intent.paths.every((file:string)=>within(target.realpath,file)))return false;
   const assigned=new Set(intent.paths.map((file:string)=>path.relative(target.realpath,file)));
   return assigned.size===allowed.size&&[...assigned].every(relative=>allowed.has(relative));
  });
 }catch{return false;}
}

function unobservedReviewerCauses(leases:Lease[],workflowId:string|null|undefined,unobservedNative:Lease[]){
 const completedFinals=leases.filter(lease=>lease.workflowId===workflowId&&lease.role==='arc_tester'&&
  lease.gate?.kind==='tester'&&lease.gate.mode==='final'&&lease.state==='completed');
 return unobservedNative.filter(lease=>lease.role==='arc_reviewer'&&
  completedFinals.some(final=>Date.parse(final.updatedAt)<=Date.parse(lease.createdAt)));
}

async function findToolchainMarkers({root,cwd,io}:{root:string;cwd:string;io:typeof fs}){
 try{
  const markers=new Map<string,string>();
  for(const dir of new Set([root,await io.realpath(cwd)])){
   for(const name of await io.readdir(dir)){
    const envPreset=markerPreset(name);
    if(envPreset!==null)markers.set(path.relative(root,path.join(dir,name)),envPreset);
   }
  }
  return [...markers.keys()].sort().map(path=>({path,envPreset:markers.get(path)!}));
 }catch{return null;}
}

async function geminiUserSandboxWidensScope({env,userHome,io}:{env?:NodeJS.ProcessEnv;userHome?:string;io:typeof fs}){
 if(env?.SEATBELT_PROFILE!==undefined||env?.GEMINI_SANDBOX!==undefined)return true;
 try{
  const settings=JSON.parse(await io.readFile(path.join(userHome!,'.gemini','settings.json'),'utf8'));
  return settings!==null&&Object.hasOwn(settings,'sandbox');
 }catch(error){return (error as NodeJS.ErrnoException).code!=='ENOENT';}
}

const FINAL_TESTER_BRIEF_COMMON=['mode','finalScope','verifiedHead','logDirectory','perTestResults','selectionReasons','requiredTools'];
const FINAL_TESTER_BRIEF_FIELDS={
 initial:['combinedRelatedTests','contractTests','checkScripts','rechangedFiles','triggerJudgment','fullRegressionDecision','finalBehaviorChecks'],
 recheck:['stagedPaths','findingsBeingResolved','fixRelatedTests','rechangedFiles','finalBehaviorChecks'],
 shard:['shard','shardManifest'],
};

function finalTesterBrief(finalScope:keyof typeof FINAL_TESTER_BRIEF_FIELDS,hasUi:boolean){
 const citations=['references/verification.md#test-scope-and-result-comparison'];
 if(hasUi)citations.push('references/verification.md#ui-browser-acceptance-checks');
 return {
  finalScope,
  required:[...FINAL_TESTER_BRIEF_COMMON,...FINAL_TESTER_BRIEF_FIELDS[finalScope]],
  behaviorCheckFields:finalScope==='shard'?[]:['criterion','surface','tool','entryPoint','interactions','testData','evidence','gate'],
  citations,
 };
}

type WindowsSandboxFailure={code:string;message:string;result?:Extract<WindowsSandboxCheck,{ok:false}>};
/** Runs the Windows sandbox check that one bridge role needs. null means that none is needed or that it passed; anything unclear is a failure. */
export async function windowsSandboxFailure({platform,role,grants,hostOs,target,context,homes,cli,cliVersion,check=checkWindowsSandbox}:{platform:string;role:string;grants:ToolGrants|null;hostOs:NodeJS.Platform;target:WorktreeTarget|null;context:RoutingContext;homes:RuntimeHomes;cli:LocalCliContext|null;cliVersion:string|null;check?:typeof checkWindowsSandbox}):Promise<WindowsSandboxFailure|null>{
 const failure=(code:string)=>({code,message:reason(code).releaseCondition});
 let request;
 try{request=windowsSandboxRequest({platform,role,grants,hostOs});}
 catch(error){return failure((error as {reasonCode?:string}|null)?.reasonCode??'permission_scope_unverified');}
 if(request===null)return null;
 if(!target||!cli)return failure('permission_scope_unverified');
 const started=performance.now();
 let result:WindowsSandboxCheck;
 try{
  result=await check({request,target:target as Parameters<typeof checkWindowsSandbox>[0]['target'],cli,cliVersion,
   context:{cwd:context.cwd!,userHome:context.userHome!,env:context.env??process.env,runtimePlatforms:context.runtimePlatforms},
   protectedDirs:[...Object.values(homes),path.dirname(fileURLToPath(import.meta.url))]});
  if(result.ok===true)return null;
  reason(result.code); // An unknown code throws and holds below.
  return {code:result.code,message:result.message,result};
 }catch{
  const {code,message}=failure('windows_sandbox_check_failed');
  result={ok:false,code:'windows_sandbox_check_failed',message:`${message} Failed check: control (control failed).`,failed:'control',durationMs:Math.round(performance.now()-started),checks:{}};
  return {code,message:result.message,result};
 }
}

/** Applies the pre-start decision table and reserves a lease only when no reason remains. */
export async function prepareRoleDispatch({context,assignment,expectedRevision,pairId,now=Date.now(),policy=DEFAULT_POLICY,hostOs=process.platform,windowsSandbox}:{context:RoutingContext;assignment:Dict;expectedRevision:unknown;pairId?:string;now?:number;policy?:RoutingPolicy;hostOs?:NodeJS.Platform;windowsSandbox?:WindowsSandboxOption}={} as {context:RoutingContext;assignment:Dict;expectedRevision:unknown;pairId?:string;now?:number;policy?:RoutingPolicy;hostOs?:NodeJS.Platform;windowsSandbox?:WindowsSandboxOption}){
 const host=hostOf(context),environment=environmentOf(context,host),role=ROUTING_ROLES.includes(assignment?.role)?assignment.role:null;
 const result:Dict=blankResult(host,environment,role);
 if(typeof assignment?.role==='string'&&Object.hasOwn(LEGACY_ROUTING_ROLES,assignment.role)){result.decision='deny';result.reasons=[reason('legacy_role_arc_qa')];return result;}
 const planRef=role==='arc_implementer'?normalizePlanRef(assignment.planRef):null;
 const invalidFields=assignmentProblems({context,assignment,expectedRevision,planRef});
 if(invalidFields.length)return {...result,decision:'deny',reasons:[reason('invalid_request')],...compactInvalidFields(invalidFields)};
 const codes=new Set<string>();let duplicate=false,cooperativeAssignmentMissing=false,anchorHome,baseAccess;
 const homes=resolveRuntimeHomes(context),runtimePlatforms=runtimeRegistryOf(context);
 try{anchorHome=await locateAnchorHome({host,homes} as {host:string;homes:RuntimeHomes});}
 catch{result.reasons=[reason('activation_unverified')];return result;}
 const uiRole=isUiRole(role)?role:null;
 const surfaces=uiRole?normalizeUiSurfaces(assignment.uiSurfaces):null;
 let loaded:Awaited<ReturnType<typeof loadUiSkills>>=null;
 if(uiRole&&surfaces){
  try{loaded=await loadUiSkills({hostHome:homes[host!],userHome:context.userHome!,role:uiRole,surfaces});}
  catch{result.reasons=[reason('activation_unverified')];return result;}
 }
 let uiSkills:ReturnType<typeof uiSkillsResult>|undefined;
 const target=typeof context.cwd==='string'?await resolveWorktree(context.cwd).catch(()=>null):null;
 const repository=target?.gitCommonDir??null;
 const markers=target&&(role==='arc_implementer'||role==='arc_tester')?await findToolchainMarkers({root:target.realpath!,cwd:context.cwd!,io:fs}):null;
 if(planRef?.form==='documents'){
  const documents=planRef.documents.map(({pendingSha256,...document})=>pendingSha256===null?document:{...document,pendingSha256});
  result.planCheck=target
   ?await readPlanDocumentEvidence({worktree:target.realpath!,documents})
   :{head:null,documents:documents.map(({path,kind})=>({path,kind,status:'git_failed'}))};
  for(const {status} of result.planCheck.documents){
   if(status==='ok'||status==='pending')continue;
   codes.add(['not_committed','staged','working_tree_changed'].includes(status)?'plan_documents_uncommitted':'plan_documents_unverified');
  }
  cooperativeAssignmentMissing=!codes.size&&!await hasPreparedCooperativeAssignment(target as ObservedTarget,context.workflowId!,assignment);
 }
 const followUpTaskTester=role==='arc_tester'&&assignment.mode==='task'&&await isFollowUpTask(target as ObservedTarget|null,context.workflowId!,assignment.taskId);
 try{
  const reservedGate=await withRoutingLock(anchorHome,async()=>{
   let config;try{config=await readActivation(homes,expectedRevision,{anchorHome,host,runtimePlatforms} as {anchorHome:string;host:string;runtimePlatforms:PlatformRegistry});}catch{result.reasons=[reason('activation_unverified')];return;}
   const requested=config.roles[role],route=requested.platform===host?'native':'bridge';
   result.requested={...requested};result.route=route;result.profileName=profileName(requested.platform,role,{runtimePlatforms});
   if(route==='bridge'){const hold=platformSandboxHold({platform:requested.platform,role,hostOs,policy,osRelease:windowsSandbox?.osRelease});if(hold){
    result.reasons=[{...reason(hold.reasonCode),releaseCondition:hold.message}];
    // The sandbox hold comes first, so the Windows browser-cdp guidance is reported beside it.
    const services=(assignment.toolAccess as {services?:unknown}|null|undefined)?.services;
    if(hostOs==='win32'&&Array.isArray(services)&&services.includes('browser-cdp')){
     const preflight=await hostServicePreflight({services:['browser-cdp'],io:{platform:hostOs}});
     result.toolAccess={conditions:[],unavailable:preflight!.unavailable};
    }
    return;
   }}
   if(route==='bridge'&&allowedPathsCoverControl(assignment.allowedPaths??[])){result.reasons=[reason('permission_scope_unverified')];return;}
   const toolAccess=assignment.toolAccess===undefined?undefined:validateToolAccess(role,assignment.toolAccess);
   let granted;
   if(toolAccess!==undefined){
    if(role==='arc_implementer'||role==='arc_tester')result.toolAccessDefault={applied:false,reason:'explicit_request'};
    const platform=requested.platform;
    const {reasons,conditions}=toolAccessReasons({platform,role,route,toolAccess,policy,hostOs});
    if(reasons.length){result.reasons=reasons.map(reason);return;}
    const grants=route==='native'?toolAccess:effectiveGrants(platform,role,toolAccess,hostOs);
    const preflight=await toolAccessPreflight({platform,role,route,grants,worktree:context.cwd,userHome:context.userHome,homes,env:context.env,io:fs} as Parameters<typeof toolAccessPreflight>[0]) as {reason:string;unavailable:unknown[]}|null;
    if(preflight){
     result.reasons=[reason(preflight.reason)];
     if(preflight.unavailable.length)result.toolAccess={conditions:[],unavailable:preflight.unavailable};
     return;
    }
    result.toolAccess={conditions};
   }else if(role==='arc_implementer'||role==='arc_tester'){
    const {access,reason:excluded}=defaultToolAccess({role,route});
    let failure=excluded;
    if(access){
     const platform=requested.platform;
     const tryGrant=async (candidate:Dict)=>{
      const {reasons,conditions}=toolAccessReasons({platform,role,route,toolAccess:candidate,policy,hostOs});
      if(reasons.length)return {failure:reasons[0]};
      const grants=effectiveGrants(platform,role,candidate,hostOs);
      const preflight=await toolAccessPreflight({platform,role,route,grants,worktree:context.cwd,userHome:context.userHome,homes,env:context.env,io:fs} as Parameters<typeof toolAccessPreflight>[0]) as {reason:string;unavailable:unknown[]}|null;
      return preflight?{failure:preflight.reason}:{conditions};
     };
     const base=await tryGrant(access);
     failure=base.failure;
     if(!failure){
      granted=access;
      let {conditions}=base;
      const included=[];
      for(const preset of defaultEnvPresetCandidates({platform,markers:markers??[],policy,hostOs})){
       const individual=await tryGrant({...access,envPresets:[preset]});
       if(!individual.failure)included.push(preset);
      }
      if(included.length){
       const combined={...access,envPresets:included};
       const checked=await tryGrant(combined);
       if(!checked.failure){
        granted=combined;
        conditions=checked.conditions;
       }
      }
      result.toolAccess={conditions};
     }
    }
    result.toolAccessDefault=granted?{applied:true,access:granted}:{applied:false,reason:failure};
   }
   if(route==='bridge'&&(role==='arc_implementer'||role==='arc_tester')){
    const {userHome,env}=context;
    let widensScope:string|boolean=false;
    if(requested.platform==='claude'){
     const target=typeof context.cwd==='string'?await resolveWorktree(context.cwd).catch(()=>null):null;
     widensScope=!target||await claudeProjectSettingsWidenScope(target.realpath!)||
      await claudeUserSettingsWidenScope({userHome,claudeHome:homes.claude,io:fs} as {userHome:string;claudeHome:string;io:typeof fs});
    }else if(requested.platform==='grok'){
     try{
      const bytes=await fs.readFile(path.join(homes.grok,'config.toml'));
      widensScope=grokUserConfigWidensScope(bytes);
     }catch(error){widensScope=(error as NodeJS.ErrnoException).code!=='ENOENT';}
    }else if(requested.platform==='gemini'){
     widensScope=await geminiUserSandboxWidensScope({env,userHome,io:fs});
    }
    if(widensScope){result.reasons=[reason('permission_scope_unverified')];return;}
   }
   const capabilities=capabilityReasons({hostPlatform:host,targetPlatform:requested.platform,route,runtimePlatforms});
   if(capabilities.length){result.reasons=capabilities.map(reason);return;}
   const {pairs}=context.userHome?await listPairs(context.userHome):{pairs:[]};
   const livePairs=pairs.filter(isLivePair);
   const keep=new Set(livePairs.flatMap(pair=>pair.members.flatMap(member=>member.dispatchId===null?[]:[member.dispatchId])));
   const workflowPairs=pairs.filter(pair=>pair.workflowId===context.workflowId&&pair.target.gitCommonDir===repository);
   await pruneTerminalLeases(anchorHome,{now,retentionMs:policy.leaseRetentionMs,runtimePlatforms});
   const autoCancelled=await autoCancelStaleReserved(anchorHome,{now,staleMs:policy.staleReservedMs,runtimePlatforms,keep,
    beforeCancel:lease=>lease.route==='native'?stopNativeHostServices(anchorHome,lease,{graceMs:policy.cancelGraceMs}):null});
   Object.assign(result,autoCancelFields(autoCancelled));
   const {cli,authentication}=await authenticate(requested.platform,context,policy);
   result.authentication=authentication;
   if(authentication.status!=='Available'&&!(runtimePlatforms.getPlatform(requested.platform)!.auth.kind==='none'&&authentication.authStatus==='unknown'&&authentication.reason==='auth_unverified'))codes.add(authentication.status??'Incomplete');
   if(route==='bridge'){
    result.cliVersion=await versionOf(cli,policy);
   }
   for(const code of environmentReasons(environment,policy))codes.add(code);
   const leases=await listLeases(anchorHome,{runtimePlatforms});
   const records=new Map();
   for(const lease of leases){
    if(lease.workflowId===context.workflowId)records.set(lease.dispatchId,await readRepositoryRecord(anchorHome,lease.dispatchId));
   }
   const workflowLeases=leases.filter(lease=>lease.workflowId===context.workflowId&&
    sameRepositoryLease({lease,record:records.get(lease.dispatchId)??null,repository}));
   const unobservedNative=workflowLeases.filter(lease=>lease.route==='native'&&
    lease.state==='reserved'&&lease.nativeAgentId===null)
    .sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
   result.unobservedNative=unobservedNative.slice(0,20)
    .map(({dispatchId,role,taskId,createdAt})=>({dispatchId,role:displayRoutingRole(role)??role,taskId,createdAt}));
   const unobservedCauses=new Set();
   const details=new Map();
   const live=leases.filter(lease=>NON_TERMINAL_STATES.includes(lease.state));
   if(role==='arc_reviewer'){
    const {check,codes:finalCodes}=finalTesterCheckOf({leases:workflowLeases,workflowId:context.workflowId,pairs:workflowPairs});
    result.finalTesterCheck=check;
    for(const code of finalCodes)codes.add(code);
    if(finalCodes.includes('final_tester_required')){
     for(const {dispatchId} of unobservedReviewerCauses(leasesAtPairOpen(workflowLeases,workflowPairs),context.workflowId,unobservedNative))unobservedCauses.add(dispatchId);
     if(unobservedCauses.size)codes.add('prior_native_lease_unobserved');
    }
   }else if(role==='arc_tester'&&assignment.mode==='final'){
    for(const {code,detail} of finalTesterRequestHolds({leases:workflowLeases,workflowId:context.workflowId,finalScope:assignment.finalScope,pairs:workflowPairs})){
     codes.add(code);
     details.set(code,detail);
    }
   }else if(followUpTaskTester){
    codes.add('follow_up_task_tester');
   }
   const matchesTaskRole=(lease:Lease)=>lease.taskId===assignment.taskId&&lease.role===role;
   if(workflowLeases.some(lease=>lease.requestId===assignment.requestId||
    (NON_TERMINAL_STATES.includes(lease.state)&&matchesTaskRole(lease)))){
    duplicate=true;codes.add('duplicate_dispatch');
    for(const lease of unobservedNative.filter(matchesTaskRole)){
     unobservedCauses.add(lease.dispatchId);
     codes.add('prior_native_lease_unobserved');
    }
   }
   const matchingMembers=workflowPairs.filter(isLivePair).flatMap(pair=>pair.members
    .filter(member=>member.role===role&&pairMemberTaskId(pair,member,leases)===assignment.taskId).map(member=>({pairId:pair.pairId,member})));
   if(matchingMembers.some(({member})=>member.dispatchId!==null||member.agentId!==null)){
    duplicate=true;codes.add('duplicate_dispatch');
   }
   const excludePairId=pairId??matchingMembers.find(({member})=>member.dispatchId===null)?.pairId;
   for(const code of hostGateReasons({hostPlatform:host!,policy}))codes.add(code);
   let limits;try{limits=readHostLimits(resolveConfigHome(host,context));}catch{codes.add('activation_unverified');}
   const blockingPairs=pairSlotHolds({pairs:livePairs,leases:live.map(({dispatchId,state})=>({dispatchId,state})),host:host!,excludePairId});
   if(limits&&live.length+blockingPairs.reduce((sum,pair)=>sum+pair.holds,0)>=limits.maxConcurrent){
    codes.add('capacity_exhausted');
    result.blockingDispatches=blockingDispatchesOf(live);
    if(blockingPairs.length)result.blockingPairs=blockingPairs;
   }
   if(route==='bridge'){
    if(Object.hasOwn(HOST_SANDBOX_GATES,host!)){
     const probe=await probeHomeWritable(homes[requested.platform]);
     if(!probe.ok){
      codes.add(probe.code!);
      if(probe.residualPaths)result.residualPaths=probe.residualPaths;
     }
    }
    for(const code of bridgeGateReasons({platform:requested.platform,role,hostPlatform:host!,policy}))codes.add(code);
   }
   result.reasons=[...codes].map(code=>{
    const base=reason(code);
    if(details.has(code))return {...base,releaseCondition:`${base.releaseCondition} ${details.get(code)}`};
    return code==='prior_native_lease_unobserved'
     ? {...base,releaseCondition:`${base.releaseCondition} Unobserved native dispatches: ${[...unobservedCauses].join(', ')}.`}
     : base;
   });
   if(codes.size||cooperativeAssignmentMissing){result.decision=duplicate?'deny':'hold';return;}
   const claims=initialClaims(route,policy,requested),iso=new Date(now).toISOString(),dispatchId=crypto.randomUUID();
   let gate=null;
   if(planRef?.form==='documents'){
    gate={kind:'plan',depth:planRef.depth,approvalRef:planRef.approvalRef,head:result.planCheck.head,
     documents:planRef.documents.map((document,i)=>({...document,status:result.planCheck.documents[i].status}))};
   }else if(planRef?.form==='omitted'){
    gate={kind:'plan-omitted',depth:planRef.depth,omissionReason:planRef.omissionReason};
   }else if(role==='arc_tester'){
    gate=assignment.mode==='final'
     ? {kind:'tester',mode:'final',finalScope:assignment.finalScope}
     : {kind:'tester',mode:assignment.mode};
   }
   const appliedAccess=(toolAccess??granted)??null;
   if(uiRole&&surfaces){
    uiSkills=uiSkillsResult({loaded,role:uiRole,surfaces,delivery:route,allowedPaths:testerWithoutUi(role,assignment)?[]:assignment.allowedPaths??[],services:appliedAccess?.services??[]});
    if(role==='arc_tester'&&assignment.mode==='final'&&assignment.finalScope==='initial'&&surfaces[0]==='none'){
     const union=new Set<string>();
     for(const lease of workflowLeases){
      if(lease.role==='arc_implementer'){
       for(const surface of uiSurfacesOf(lease)??[])union.add(surface);
      }
     }
     if(union.size){
      const detail=['web','app','terminal'].filter(surface=>union.has(surface)).join(', ');
      uiSkills.warnings.push({code:'final_tester_surface_none_after_ui_work',detail});
     }
    }
   }
   if(route==='bridge'){
    const failure=await windowsSandboxFailure({platform:requested.platform,role,grants:effectiveGrants(requested.platform,role,appliedAccess,hostOs),hostOs,
     target,context,homes,cli,cliVersion:result.cliVersion?.version??null,check:windowsSandbox?.check});
    if(failure){result.reasons=[{code:failure.code,releaseCondition:failure.message}];return;}
   }
   if(repository!==null)await writeRepositoryRecord(anchorHome,dispatchId,{repository});
   let lease;
   try{
    lease=await createLease(anchorHome,{version:5,targetPlatform:route==='native'?host:requested.platform,dispatchId,workflowId:context.workflowId,taskId:assignment.taskId,requestId:assignment.requestId,role,route,hostPlatform:host,executionEnvironment:environment,revision:config.revision,profileHash:await readProfileHash(homes[requested.platform],role),argsDigest:null,state:'reserved',supervisor:null,child:null,sessionId:route==='bridge'&&(requested.platform==='gemini'||requested.platform==='grok')?crypto.randomUUID():null,timeoutMinutes:policy.roleTimeoutMinutes[role],claims,reasons:[],allowedPaths:assignment.allowedPaths??[],resultPath:null,segment:0,nativeAgentId:null,createdAt:iso,updatedAt:iso,toolAccess:appliedAccess,gate,ui:surfaces?{surfaces,evidence:null}:null},{runtimePlatforms,config});
   }catch(error){
    await removeRepositoryRecord(anchorHome,dispatchId).catch(()=>{});
    throw error;
   }
   Object.assign(result,{decision:'allow',routeStatus:'reserved',dispatchId:lease.dispatchId,claims});
   baseAccess=lease.toolAccess;
   return lease.gate;
  },{retryMs:policy.lockRetryMs});
  if(reservedGate)result.gate=reservedGate;
 }catch(error){
  if((error as RoutingError|null)?.code==='ARC_ROUTING_LOCK_RELEASE'&&!(error as RoutingError).failure&&result.decision==='allow'){
   // The lease was written but lock ownership could not be verified: report it as held and keep the id for inspection.
   {const base=reason('activation_unverified');Object.assign(result,{decision:'hold',routeStatus:'held',claims:null,reasons:[result.dispatchId?{...base,releaseCondition:`${base.releaseCondition} Reserved dispatch ${result.dispatchId} remains reserved and must be cleaned up with cancel (native or bridge route).`}:base]});}
  }else{
   Object.assign(result,{decision:'hold',routeStatus:'held',dispatchId:null,claims:null,reasons:[reason(classify(error as RoutingError))]});
   delete result.blockingDispatches;
   delete result.finalTesterCheck;
   delete result.unobservedNative;
  }
  const residual=residualOf(error as RoutingError);if(residual)result.residualPaths=[...(result.residualPaths??[]),...residual];
 }
 if(cooperativeAssignmentMissing)result.reasons.unshift(reason('cooperative_assignment_missing'));
 if(result.decision==='allow'&&uiSkills)result.uiSkills=uiSkills;
 if(result.decision==='allow'&&role==='arc_tester'&&assignment.mode==='final'){
  result.finalTesterBrief=finalTesterBrief(assignment.finalScope,surfaces?.[0]!=='none');
 }
 if(result.decision==='allow'&&!result.reasons.length&&result.route==='bridge'&&(role==='arc_implementer'||role==='arc_tester')){
  if(markers?.length){
   const suggestion=suggestToolAccess({platform:result.requested.platform,baseAccess,markers,policy,hostOs});
   if(suggestion)result.toolAccessSuggestion=suggestion;
  }
 }
 return result;
}

/** Denial for requests whose keys do not match the documented set. */
export function invalidRoutingRequest(context:RoutingContext,invalidFields:InvalidField[]=[]){
 const host=hostOf(context);
 return {...blankResult(host,environmentOf(context,host),null),decision:'deny',reasons:[reason('invalid_request')],...compactInvalidFields(invalidFields)};
}

export async function uiSkillsRequest({context,input}:{context:RoutingContext;input:Dict}):Promise<Dict>{
 const required=['hostPlatform','role','uiSurfaces'];
 const optional=['allowedPaths','uiEvidence','mode','finalScope'];
 const fields:InvalidField[]=[];
 const role=input.role,host=hostOf(context);
 const hasEvidence=Object.hasOwn(input,'uiEvidence');
 const surfaces=normalizeUiSurfaces(input.uiSurfaces);
 for(const field of required){
  if(!Object.hasOwn(input,field))fields.push({field,problem:'missing',expected:'required key'});
 }
 for(const key of Object.keys(input)){
  if(required.includes(key)||optional.includes(key))continue;
  const field=/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key)?key:'<unrecognized key>';
  fields.push({field,problem:'not_allowed',expected:'key not accepted by this command'});
 }
 if(Object.hasOwn(input,'hostPlatform')&&!host)fields.push({field:'hostPlatform',problem:'invalid_value',expected:'registered host platform ID'});
 if(Object.hasOwn(input,'role')&&!isUiRole(role))fields.push({field:'role',problem:'invalid_value',expected:'arc_implementer or arc_tester'});
 fields.push(...testerModeProblems(role,input));
 if(Object.hasOwn(input,'uiSurfaces'))fields.push(...uiSurfaceProblems(role,input));
 const paths=input.allowedPaths;
 if(Object.hasOwn(input,'allowedPaths')&&(!Array.isArray(paths)||!paths.every(validRelativePath)||(role==='arc_implementer'&&!paths.length))){
  fields.push({field:'allowedPaths',problem:'invalid_value',expected:role==='arc_implementer'?'non-empty list of worktree-relative paths':'list of worktree-relative paths'});
 }
 if(hasEvidence&&surfaces?.[0]==='none')fields.push({field:'uiEvidence',problem:'not_allowed',expected:'UI surfaces only'});
 if(fields.length||!host||!isUiRole(role)||!surfaces)return invalidRoutingRequest(context,fields);
 if(hasEvidence){
  const problems=input.uiEvidence===null?[{field:'uiEvidence',problem:'missing',expected:'complete UI evidence object'}]:
   uiEvidenceProblems({role,surfaces,evidence:input.uiEvidence});
  if(problems.length)return {decision:'deny',phase:'check',reasons:[{
   ...reason('ui_evidence_required'),
   releaseCondition:'Ask the same worker to return the complete UI evidence block, then call arc_ui_skills again with it. Do not use the result as acceptance evidence until the check allows it.',
  }],invalidFields:problems};
  return {decision:'allow',phase:'check'};
 }
 try{
  const hostHome=resolveConfigHome(host,context);
  const loaded=await loadUiSkills({hostHome,userHome:context.userHome!,role,surfaces});
  const uiSkills=uiSkillsResult({loaded,role,surfaces,delivery:'standalone',allowedPaths:testerWithoutUi(role,input)?[]:paths??[],services:[]});
  return {decision:'allow',phase:'prepare',uiSkills};
 }catch{
  return {decision:'hold',phase:'prepare',reasons:[reason('activation_unverified')]};
 }
}
