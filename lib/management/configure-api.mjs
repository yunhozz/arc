import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {resolveTarget,TargetConfigurationError} from '../installer/targets.mjs';
import {readRuntimeCore,runtimeCoreRoot} from '../installer/runtime-core.mjs';
import {ROLES} from '../models/config.mjs';
import {loadStaticModelCatalog} from '../models/static-catalog.mjs';
import {installerRegistryOf} from '../platforms/index.mjs';
import {deriveInstallPlan} from '../tui/derive-install-plan.mjs';
import {initializeInstallDraft,installPrepareOptions,installSettingsDraft,loadInstallCatalog,loadRoleDefaults} from '../tui/setup.mjs';
import {withManagementLock,readManagementLock} from './lock.mjs';
import {createMcpStep} from './mcp.mjs';
import {createManagementContext,currentInstallState,executeOperation,prepareOperation,readCompositeConfig} from './operations.mjs';
import {buildReapplyRequest,reapplyConfiguration} from './reapply.mjs';
import {collectStatus} from './status.mjs';

// Configure preview/apply for the MCP server (spec 5.6, 5.9). Both return {exitCode, result}; apply may return {serverError}.

const SETTING_KEYS=['language','runMode','maxConcurrentSubagents'];
const ROLE_KEYS=['platform','model','effort'];
const LANGUAGES=['en','ko'];
const RUN_MODES=['supervised','full-auto'];
const FINGERPRINT=/^sha256:[0-9a-f]{64}$/;

export function canonicalJson(value){
 if(Array.isArray(value))return '['+value.map(item=>item===undefined?'null':canonicalJson(item)).join(',')+']';
 if(value!==null&&typeof value==='object'){
  return '{'+Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonicalJson(value[key])).join(',')+'}';
 }
 return JSON.stringify(value);
}

const isPlain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const nonEmpty=value=>typeof value==='string'&&value.length>0;
const invalid=message=>({ok:false,message});

export function validateConfigureInput(input,{requireFingerprint=false,registry=installerRegistryOf()}={}){
 if(!isPlain(input))return invalid('input must be an object');
 const {mode}=input;
 if(mode!=='apply'&&mode!=='reapply')return invalid('mode must be "apply" or "reapply"');
 const allowed=new Set(['mode',...(mode==='apply'?['hosts','roles','settings']:[]),...(requireFingerprint?['fingerprint']:[])]);
 const extra=Object.keys(input).find(key=>!allowed.has(key));
 if(extra!==undefined)return invalid(`Unknown input key: ${extra}`);
 let fingerprint;
 if(requireFingerprint){
  if(typeof input.fingerprint!=='string'||!FINGERPRINT.test(input.fingerprint))return invalid('fingerprint must be a sha256:<hex> string from arc_configure_preview');
  fingerprint=input.fingerprint;
 }
 if(mode==='reapply')return {ok:true,value:{mode},fingerprint};
 const {hosts,roles,settings}=input;
 if(!Array.isArray(hosts)||!hosts.length||!hosts.every(id=>typeof id==='string'&&registry.isPlatformId(id))||new Set(hosts).size!==hosts.length){
  return invalid('hosts must be a non-empty array of distinct platform ids');
 }
 const value={mode,hosts:[...hosts].sort()};
 if(roles!==undefined){
  if(!isPlain(roles))return invalid('roles must be an object');
  value.roles={};
  for(const role of Object.keys(roles).sort()){
   const overlay=roles[role];
   if(!ROLES.includes(role))return invalid(`Unknown role: ${role}`);
   if(!isPlain(overlay))return invalid(`roles.${role} must be an object`);
   const bad=Object.keys(overlay).find(key=>!ROLE_KEYS.includes(key)||!nonEmpty(overlay[key]));
   if(bad!==undefined)return invalid(`roles.${role}.${bad} is not allowed or not a non-empty string`);
   if(overlay.platform!==undefined&&!registry.isPlatformId(overlay.platform))return invalid(`roles.${role}.platform is not a supported platform`);
   value.roles[role]=Object.fromEntries(Object.keys(overlay).sort().map(key=>[key,overlay[key]]));
  }
 }
 if(settings!==undefined){
  if(!isPlain(settings))return invalid('settings must be an object');
  const bad=Object.keys(settings).find(key=>!SETTING_KEYS.includes(key));
  if(bad!==undefined)return invalid(`Unknown settings key: ${bad}`);
  if(settings.language!==undefined&&!LANGUAGES.includes(settings.language))return invalid('settings.language must be "en" or "ko"');
  if(settings.runMode!==undefined&&!RUN_MODES.includes(settings.runMode))return invalid('settings.runMode must be "supervised" or "full-auto"');
  if(settings.maxConcurrentSubagents!==undefined&&!(Number.isSafeInteger(settings.maxConcurrentSubagents)&&settings.maxConcurrentSubagents>0)){
   return invalid('settings.maxConcurrentSubagents must be a positive integer');
  }
  value.settings=Object.fromEntries(Object.keys(settings).sort().map(key=>[key,settings[key]]));
 }
 return {ok:true,value,fingerprint};
}

const deny=(reasonCode,message,extra={})=>({exitCode:2,result:{workflowId:null,decision:'deny',reasonCode,message,...extra}});
const errorOf=(error,fallback='configure_failed')=>({code:String(error?.code??(error?.name&&error.name!=='Error'?error.name:fallback)),message:String(error?.message??error)});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fileHash=filename=>{try{return sha(fs.readFileSync(filename));}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return null;throw error;}};

function packageVersionOf(context){
 return JSON.parse(fs.readFileSync(path.join(context.packageRoot,'package.json'),'utf8')).version;
}

async function prepareApply(context,request,{registry,installState,statuses,currentConfig}){
 const loader=context.loadCatalog??(id=>loadStaticModelCatalog(id,{signal:context.signal,platforms:registry}));
 const draft={registry},ids=registry.byDisplayOrder().map(descriptor=>descriptor.runtime.id);
 await initializeInstallDraft({
  draft,installState,currentConfig,registry,
  initialTarget:()=>ids.find(id=>statuses.some(status=>status.platform===id&&status.state==='installed'))??request.hosts[0],
  loadRoleDefaults:id=>loadRoleDefaults({context,statuses,target:id}),
 });
 draft.hosts=[...request.hosts];
 const rolesBefore=structuredClone(draft.roles);
 for(const [role,overlay] of Object.entries(request.roles??{})){
  const current=draft.roles[role],next={...current,...overlay};
  if(overlay.platform!==undefined&&overlay.platform!==current.platform&&(overlay.model===undefined||overlay.effort===undefined)){
   const defaults=await loadRoleDefaults({context,statuses,target:overlay.platform});
   const field=registry.getPlatform(overlay.platform).runtime.models.effortField;
   next.model=overlay.model??defaults[role].model;
   next.effort=overlay.effort??defaults[role][field];
  }
  draft.roles[role]=next;
 }
 const plan=deriveInstallPlan({roles:draft.roles,hosts:draft.hosts,current:installState,registry});
 if(plan.rule==='D1-f')throw new TargetConfigurationError(installState.reason??'Mixed routing configuration cannot be verified');
 const initial=installSettingsDraft(statuses,plan.platforms),settings=installSettingsDraft(statuses,plan.platforms);
 for(const key of SETTING_KEYS){
  if(request.settings?.[key]===undefined)continue;
  settings[key]=request.settings[key];settings.touched.add(key);
 }
 draft.settings=settings;
 const catalogs={};
 for(const id of plan.platforms){
  const result=await loadInstallCatalog(id,{loadCatalog:loader,registry});
  if(result.status!=='ready')throw new TargetConfigurationError(`Model catalog unavailable for ${id}`);
  catalogs[id]=result.catalog;
 }
 const prepared=await prepareOperation(context,installPrepareOptions(plan,draft,catalogs));
 const changes={settings:{},roles:{}};
 for(const key of settings.touched){
  const from=initial.mixed.has(key)?'mixed':initial[key];
  if(from!==settings[key])changes.settings[key]={from,to:settings[key]};
 }
 for(const role of ROLES){
  const from=rolesBefore[role],to=draft.roles[role];
  if(!from||from.platform!==to.platform||from.model!==to.model||from.effort!==to.effort){
   changes.roles[role]={from:from??null,to:{platform:to.platform,model:to.model,effort:to.effort}};
  }
 }
 return {items:[{prepared,rule:plan.rule,platforms:plan.platforms}],changes,confirmations:plan.rule==='D1-b'?[{code:'switch_from_composite'}]:[],
  activation:plan.rule==='D1-c'};
}

async function prepareReapply(context,{registry,installState,statuses,currentConfig}){
 const mode=installState.mode,loadCatalog=context.loadCatalog;
 if(mode!=='composite'&&mode!=='standalone')return {items:[],changes:{settings:{},roles:{}},confirmations:[]};
 const targets=mode==='composite'?[undefined]:registry.byDisplayOrder().map(({runtime})=>runtime.id)
  .filter(id=>statuses.some(status=>status.platform===id&&status.state==='installed'));
 const items=[];
 for(const target of targets){
  const request=await buildReapplyRequest({context,installState,statuses,target,currentConfig,loadCatalog});
  const prepared=await prepareOperation(context,request);
  items.push({prepared,rule:target===undefined?'D1-d':'D1-a',platforms:target===undefined?[...installState.platforms]:[target]});
 }
 return {items,changes:{settings:{},roles:{}},confirmations:[]};
}

const stripOptions=prepared=>{
 const {revision:_revision,...config}=prepared.config??{};
 const {verifiedCatalog:_catalog,config:_ignored,...options}=prepared.options??{};
 return {...options,...(prepared.config?{config}:{})};
};

function fingerprintOf(context,value,state,items){
 const platforms=[...new Set(items.flatMap(item=>[...item.platforms,...(item.prepared.plans??[]).map(plan=>plan.target.platform)]))].sort();
 const files={};
 for(const platform of platforms){
  const home=resolveTarget(platform,context).home;
  files[platform]=Object.fromEntries(['models.toml','settings.toml','limits.toml'].map(name=>[name,fileHash(path.join(home,'skills/arc',name))]));
 }
 const prepared=items.map(({prepared:item,rule,platforms:ids})=>({
  kind:item.kind,target:item.options?.target??null,platforms:ids,rule,options:stripOptions(item),
 }));
 const F={
  v:1,packageVersion:packageVersionOf(context),request:value,
  prepared:value.mode==='reapply'?prepared:prepared[0]??null,
  installState:state.installState,compositeConfig:state.currentConfig??null,files,
  core:fileHash(path.join(runtimeCoreRoot(context.userHome),'core.json')),
 };
 return 'sha256:'+sha(canonicalJson(F));
}

async function compute(context,value){
 const registry=installerRegistryOf(context),installState=currentInstallState(context);
 const statuses=await collectStatus(context,{codexCheck:'local'});
 const currentConfig=installState.mode==='composite'?readCompositeConfig(context):undefined;
 const state={registry,installState,statuses,currentConfig};
 const built=value.mode==='apply'?await prepareApply(context,value,state):await prepareReapply(context,state);
 const {items}=built;
 const confirmations=[...built.confirmations];
 if(built.activation)confirmations.push({code:'composite_activation'});
 for(const {prepared} of items){
  if(prepared.anchorMove)confirmations.push({code:'anchor_move',from:prepared.anchorMove.from,to:prepared.anchorMove.to});
  const expansion=prepared.runtimeCoreExpansion;
  if(expansion&&!confirmations.some(item=>item.code==='runtime_core_expansion')){
   confirmations.push({code:'runtime_core_expansion',expandedPlatforms:[...expansion.platforms],fromVersion:expansion.fromVersion,toVersion:expansion.toVersion});
  }
 }
 const summary=[...new Set(items.flatMap(({prepared})=>[
  ...(prepared.summary??[]),...(prepared.plans??[]).flatMap(plan=>plan.summary??[]),
  ...(prepared.kind==='switch'?['Mixed routing will be turned off.']:[]),
 ]))];
 if(value.mode==='reapply'&&!items.length)summary.push('Nothing to reapply: no verified standalone or mixed installation.');
 const warnings=[...new Set(items.flatMap(({prepared})=>prepared.warnings??[]))];
 const platforms=[...new Set(items.flatMap(item=>item.platforms))];
 const first=items[0];
 return {
  items,
  result:{
   schema:1,mode:value.mode,rule:first?.rule??null,target:first?.prepared.options?.target??null,platforms,
   changes:built.changes,confirmations,warnings,summary,
   fingerprint:fingerprintOf(context,value,{installState,currentConfig},items),
  },
 };
}

const prepareFailure=error=>({exitCode:1,result:{schema:1,error:errorOf(error,'configure_prepare_failed')}});
const withoutSignal=({signal:_signal,...context})=>context;

export async function previewConfigure(context,input){
 const verdict=validateConfigureInput(input,{registry:installerRegistryOf(context)});
 if(!verdict.ok)return deny('configure_input_invalid',verdict.message);
 try{
  const {result}=await compute(withoutSignal(context),verdict.value);
  return {exitCode:0,result};
 }catch(error){return prepareFailure(error);}
}

const outcome=(value,{status,platforms,code,messages=[],residualPaths=[],legacyResiduals=[],mcp=null,error=null})=>({
 exitCode:status==='applied'&&code===0?0:1,
 result:{
  schema:1,status,mode:value.mode,platforms,code,messages:messages.filter(message=>typeof message==='string'),
  residualPaths:[...new Set(residualPaths)],legacyResiduals:[...new Set(legacyResiduals)],
  mcp:mcp?{rows:[...(mcp.rows??[])]}:null,
  error:error?errorOf(error):code===0?null:{code:'configure_failed',message:`Configure finished with code ${code}`},
 },
});

function operationOutcome(value,platforms,raw){
 const error=raw.error??raw.results?.find(item=>item.error)?.error,results=raw.results??[];
 const unknown=raw.activation==='unknown'||results.some(item=>item.rollback==='failed');
 const published=raw.activation==='published'||results.some(item=>item.status==='installed'||item.status==='updated');
 return outcome(value,{
  status:unknown?'unknown':raw.code===0||published?'applied':'held',platforms,code:raw.code,messages:raw.messages,
  residualPaths:[...(raw.publication?.residualPaths??[]),...(error?.residualPaths??[]),...results.flatMap(item=>item.residualPaths??[])],
  legacyResiduals:raw.legacyResiduals,mcp:raw.mcp,error,
 });
}

function reapplyOutcome(value,platforms,raw){
 if(raw.status==='skipped'){
  return outcome(value,{status:'held',platforms:[],code:1,error:Object.assign(new Error('Nothing to reapply'),{code:'configure_nothing_to_reapply'})});
 }
 return outcome(value,{
  status:raw.status,platforms:raw.platforms??raw.applied??platforms,code:raw.code,messages:raw.messages,
  residualPaths:raw.residualPaths,legacyResiduals:raw.legacyResiduals,mcp:raw.mcp,error:raw.error,
 });
}

export async function applyConfigure(context,input){
 const verdict=validateConfigureInput(input,{requireFingerprint:true,registry:installerRegistryOf(context)});
 if(!verdict.ok)return deny('configure_input_invalid',verdict.message);
 const {value,fingerprint}=verdict;
 // A client abort never reaches the execution (spec AJ21), so no signal is carried into the context.
 const base={...withoutSignal(context),managementHolder:'mcp'};
 try{
  return await withManagementLock(base,{holder:'mcp',operation:'configure'},async locked=>{
   let current;
   try{current=await compute(locked,value);}catch(error){
    return outcome(value,{status:'held',platforms:[],code:1,error});
   }
   if(current.result.fingerprint!==fingerprint){
    return deny('configure_fingerprint_mismatch','Configure state changed since the preview; request a new preview.');
   }
   const core=readRuntimeCore(locked.userHome);
   if(core.state!=='ready'||core.manifest.packageVersion!==packageVersionOf(locked)){
    return {serverError:{code:'runtime_version_mismatch',message:'The shared ARC runtime core is missing or has another version than this package. Use the ARC TUI.'}};
   }
   const execution={...locked,mcp:locked.mcp??createMcpStep(),mcpInPlace:true};
   try{
    if(value.mode==='reapply')return reapplyOutcome(value,current.result.platforms,await reapplyConfiguration(execution));
    return operationOutcome(value,current.result.platforms,await executeOperation(execution,current.items[0].prepared));
   }catch(error){
    return outcome(value,{status:'unknown',platforms:current.result.platforms,code:1,residualPaths:error?.residualPaths??[],error});
   }
  });
 }catch(error){
  if(error?.code!=='ARC_MANAGEMENT_BUSY')throw error;
  return deny('management_busy','Another ARC management operation is running.',{lock:error.lock??readManagementLock(context.userHome)});
 }
}
