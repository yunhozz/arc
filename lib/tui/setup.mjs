import {randomUUID} from 'node:crypto';
import {parsePositiveLimit} from '../limits.mjs';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {loadModelConfig,resolveModelSettings,ModelValidationError} from '../models/index.mjs';
import {ROLES} from '../models/config.mjs';
import {DEFAULT_INSTALLER_REGISTRY,installerRegistryOf,platformLabel,sortByDisplay} from '../platforms/index.mjs';
import {platformAvailability,reasonDetail,REASON_TEXT} from '../platforms/availability.mjs';
import {createPlatformRegistry} from '../runtime/platform-registry.mjs';
import {buildRoleRoutingConfig} from '../runtime/role-routing-config.mjs';
import {deriveInstallPlan} from './derive-install-plan.mjs';
import {cardGeometry,diagramRows} from './diagram.mjs';
import {editRole} from './custom-preset.mjs';
import {arrowValue,cellWidth,wrapDetailRows} from './render.mjs';
const runModeName = value => value === 'full-auto' ? 'Full Auto' : 'Supervised';
const languageName = value => value === 'ko' ? 'Korean' : 'English';
const fullAutoNotice='Full Auto: ARC auto-approves specs, plans, choices; push/merge/holds ask you.';
export function loadRoleDefaults({context,statuses,target,readText=filename=>readFileSync(filename,'utf8')}) {
 if(!installerRegistryOf(context).isPlatformId(target))throw new ModelValidationError('Unsupported role target');
 const installed=statuses.find(status=>status.platform===target)?.settings?.modelConfig;
 const config=installed??loadModelConfig(readText(path.join(context.packageRoot,target,'skill/models.toml')),target,context);
 const resolved=resolveModelSettings(config,context);if(resolved.platform!==target)throw new ModelValidationError('Model configuration platform does not match target');
 return resolved.roles;
}
const installSettingKeys=['runMode','language','maxConcurrentSubagents'];
const installRoleNames=['Scouter','Architect','Planner','Implementer','Tester','Reviewer'];
const roleTiers=[[1,2],[0],[3,4,5]];
const roleVertical={
 up:[1,null,null,0,0,0],
 down:[3,0,0,ROLES.length,ROLES.length,ROLES.length],
};
export function roleDisplayName(role){return installRoleNames[ROLES.indexOf(role)]??role;}

function diagramActions(rows){
 // The first upper card exposes the shared width and height of all six cards.
 const first=rows[0].search(/[╭┏]/),end=rows[0].search(/[╮┓]/);
 const width=[...rows[0].slice(first,end+1)].reduce((sum,char)=>sum+cellWidth(char),0);
 const bottom=rows.findIndex(row=>row[first]==='╰'||row[first]==='┗');
 const {bw,S,left,top}=cardGeometry(width-4,bottom-1);
 return rows.map((_,line)=>{
  const actions=left.flatMap((from,action)=>line>=top[action]&&line<top[action]+S?[{from,to:from+bw,action}]:[]);
  return actions.length?actions:null;
 });
}

export function installSettingsDraft(statuses,platforms){
 const participatingStatuses=platforms.map(platform=>statuses.find(status=>status.platform===platform))
  .filter(status=>status&&status.state!=='absent');
 const values=participatingStatuses.map(({settings})=>({
  runMode:settings?.runMode??'supervised',
  language:settings?.language??'en',
  maxConcurrentSubagents:settings?.limits?.max_concurrent_subagents??5,
 }));
 const first=values[0]??{runMode:'supervised',language:'en',maxConcurrentSubagents:5};
 return {...first,mixed:new Set(installSettingKeys.filter(key=>values.some(value=>value[key]!==first[key]))),touched:new Set()};
}

export function installPrepareOptions(plan,draft,catalog){
 const settings={skipGlobal:false};
 for(const key of installSettingKeys)if(!draft.settings.mixed.has(key)||draft.settings.touched.has(key))settings[key]=draft.settings[key];
 if(draft.settings.touched.has('maxConcurrentSubagents'))settings.concurrentSelected=true;
 const registry=draft.registry??DEFAULT_INSTALLER_REGISTRY;
 if(plan.rule==='D1-a'||plan.rule==='D1-b'){
  const target=plan.platforms[0],field=registry.getPlatform(target).runtime.models.effortField;
  const roles=Object.fromEntries(ROLES.map(role=>[role,{model:draft.roles[role].model,[field]:draft.roles[role].effort}]));
  return {kind:'install',target,roles,verifiedCatalog:catalog?.[target]??catalog,...settings,...(plan.rule==='D1-b'?{switchFromComposite:true}:{})};
 }
 const runtimePlatforms=createPlatformRegistry(registry.byAnchorOrder().map(descriptor=>descriptor.runtime));
 const config=buildRoleRoutingConfig({revision:randomUUID(),platforms:plan.platforms,roles:draft.roles},{runtimePlatforms});
 return {kind:'install',target:'composite',platforms:plan.platforms,config,settings};
}

export async function initializeInstallDraft({draft,installState,currentConfig,loadRoleDefaults,initialTarget,registry}){
 if(!draft.roles){
  if(installState.mode==='composite'&&currentConfig){
   draft.roles=structuredClone(currentConfig.roles);
   draft.hosts??=[...installState.platforms];
  }else{
   const initial=initialTarget(),source=await loadRoleDefaults(initial),field=registry.getPlatform(initial).runtime.models.effortField;
   draft.roles=Object.fromEntries(ROLES.map(role=>[role,{platform:initial,model:source[role].model,effort:source[role][field]}]));
   draft.hosts??=[initial];
  }
 }
 draft.hosts??=[...new Set(Object.values(draft.roles).map(role=>role.platform))];
}

export async function loadInstallCatalog(id,{loadCatalog,registry}){
 try{
  const result=await loadCatalog(id),catalog=result?.catalog,runtime=registry.getPlatform(id).runtime;
  if(result?.status==='ready'&&catalog?.platform===id&&Array.isArray(catalog.pairs)&&catalog.pairs.length&&catalog.pairs.every(pair=>runtime.routing.validatePair(pair.model,pair.effort)))return result;
 }catch{}
 return {status:'catalog_error',code:'catalog_error'};
}

export async function editHosts({ui,hosts,rolePlatforms,availabilityOf,registry=DEFAULT_INSTALLER_REGISTRY}){
 const ids=registry.byDisplayOrder().map(descriptor=>descriptor.runtime.id),locked=new Set(rolePlatforms),checked=new Set([...hosts,...rolePlatforms]);
 const labels=ids.map(id=>platformLabel(id,registry)),labelWidths=labels.map(label=>[...label].reduce((width,character)=>width+cellWidth(character),0)),suffixColumn=Math.max(0,...labelWidths)+2;
 let selected=0,feedback;
 while(true){
  const availability=ids.map(id=>availabilityOf(id));
  const noneChangeable=ids.every((id,index)=>locked.has(id)||!availability[index].selectable);
  const rows=ids.map((id,index)=>{
   const isLocked=locked.has(id),unavailable=!availability[index].selectable,glyph=isLocked?'■':unavailable?'-':checked.has(id)?'x':' ';
   const suffix=[...(isLocked?[`(used by ${installRoleNames.filter((_,index)=>rolePlatforms[index]===id).join(', ')})`]:[]),...(unavailable?[`- Unavailable  (${REASON_TEXT[availability[index].reason]})`]:[])].join(' ');
   return `[${glyph}] ${labels[index]}`+(suffix?' '.repeat(suffixColumn-labelWidths[index])+suffix:'')+(availability[index].warning==='auth_unverified'?' (auth unverified)':'');
  });
  const info=({selected})=>{
   const id=ids[selected],base=[noneChangeable?'No host can be changed now: all platforms are used by roles or unavailable.':"Roles' platforms are always included."];
   if(!id)return base;
   const detail=feedback?.id===id?feedback.message:noneChangeable?'':reasonDetail(id,availability[selected],availability[selected].status,registry);
   return detail?[...base,detail]:base;
  };
  const choice=await ui.menu('Hosts — CLIs where you start ARC sessions',[...rows,'Done'],{selected,backRow:true,actionKinds:[...rows.map(()=>undefined),'confirm'],notice:info,fitRows:true,hint:'checklist'});
  if(choice===null)return null;
  if(choice===ids.length)return ids.filter(id=>checked.has(id));
  selected=choice;feedback=undefined;const id=ids[choice];if(!id)continue;
  if(locked.has(id)){feedback={id,message:`Change those roles' platform to remove ${platformLabel(id,registry)}.`};continue;}
  if(!availability[choice].selectable)feedback={id,message:reasonDetail(id,availability[choice],availability[choice].status,registry)||`Unavailable (${REASON_TEXT[availability[choice].reason]})`};
  if(checked.has(id))checked.delete(id);else if(availability[choice].selectable)checked.add(id);
 }
}

export async function runInstallFlow({ui,statuses,draft,installState,currentConfig,prepare,loadRoleDefaults:defaults,loadCatalog,registry=DEFAULT_INSTALLER_REGISTRY}){
 const ids=registry.byDisplayOrder().map(descriptor=>descriptor.runtime.id),catalogs=new Map(),availability=new Map();
 const statusOf=id=>statuses.find(status=>status.platform===id);
 // editRole retains these objects while loading catalogs for synchronous arrow keys.
 const availabilityOf=(id,usage='role')=>{
  const key=usage+':'+id,value=platformAvailability(id,{status:statusOf(id),catalog:catalogs.get(id),usage,registry});
  if(!availability.has(key))availability.set(key,{});
  return Object.assign(availability.get(key),value,{status:statusOf(id)});
 };
 const catalogFor=async id=>{
  if(catalogs.has(id))return catalogs.get(id);
  const result=await loadInstallCatalog(id,{loadCatalog,registry});
  catalogs.set(id,result);
  for(const usage of ['role','host','standalone'])availabilityOf(id,usage);
  return result;
 };
 const defaultsCache=new Map();
 const defaultsFor=async id=>{
  if(!defaultsCache.has(id))defaultsCache.set(id,await defaults(id));
  return defaultsCache.get(id);
 };
 await initializeInstallDraft({
  draft,installState,currentConfig,loadRoleDefaults:defaultsFor,registry,
  initialTarget:()=>ids.find(id=>statusOf(id)?.state==='installed')??ids.find(id=>availabilityOf(id).selectable)??ids[0],
 });
 let selected=0;
 while(true){
  const plan=deriveInstallPlan({roles:draft.roles,hosts:draft.hosts,current:installState,registry});
  const settings=installSettingsDraft(statuses,plan.platforms);
  if(draft.settings)for(const key of installSettingKeys)if(draft.settings.touched.has(key)){settings[key]=draft.settings[key];settings.touched.add(key);}
  draft.settings=settings;
  for(const id of plan.platforms)await catalogFor(id);
  const rolePlatforms=new Set(Object.values(draft.roles).map(role=>role.platform));
  const gates=new Map(plan.platforms.map(id=>[id,availabilityOf(id,plan.platforms.length===1?'standalone':rolePlatforms.has(id)?'role':'host')]));
  const blocked=new Set(),roleRows=ROLES.map((role,index)=>{
   if(!gates.get(draft.roles[role].platform).selectable)blocked.add(index);
   return {role:installRoleNames[index],...draft.roles[role]};
  });
  const firstRole=[...blocked][0],firstId=firstRole===undefined?plan.platforms.find(id=>!gates.get(id).selectable):draft.roles[ROLES[firstRole]].platform;
  const reason=firstId?`! ${firstRole===undefined?'Hosts':installRoleNames[firstRole]}: ${platformLabel(firstId,registry)} - Unavailable (${REASON_TEXT[gates.get(firstId).reason]})`:null;
  const warningId=plan.platforms.find(id=>gates.get(id).warning==='auth_unverified');
  const info=[...(installState.legacyAnchor&&plan.anchorMove?['Mixed routing files will move to the Claude home.']:[]),...(reason?[reason]:warningId?[`${platformLabel(warningId,registry)}: auth unverified`]:[])];
  const hostsRow='Hosts                 '+sortByDisplay(draft.hosts,registry).map(id=>platformLabel(id,registry)).join(', ');
  const isMixed=key=>settings.mixed.has(key)&&!settings.touched.has(key);
  const display=(key,name=String,state,index)=>{
   if(isMixed(key))return '(mixed)';
   const label=name(settings[key]);
   return state?arrowValue(label,state.frame,state.selected===index):label;
  };
  const hostsIndex=ROLES.length,runModeIndex=hostsIndex+1,languageIndex=hostsIndex+2;
  const concurrentIndex=hostsIndex+3,applyIndex=hostsIndex+4;
  const controlsFor=state=>[
   hostsRow,
   'Run mode              '+display('runMode',runModeName,state,runModeIndex),
   'Language              '+display('language',languageName,state,languageIndex),
   'Concurrent subagents  '+display('maxConcurrentSubagents'),
   `Apply — ${plan.modeLabel}`,'Back',
  ];
  const cycleRunMode=()=>{settings.runMode=settings.runMode==='full-auto'?'supervised':'full-auto';settings.touched.add('runMode');};
  const cycleLanguage=()=>{settings.language=settings.language==='ko'?'en':'ko';settings.touched.add('language');};
  const menuRows=[...installRoleNames,...controlsFor().slice(0,-1)];
  const backIndex=menuRows.length;
  let flowStart=0,flowSelected,diagramMode;
  const choice=await ui.menu('Configure',menuRows,{
   selected,backRow:true,refreshMs:600,notice:info,
   onHorizontal:({selected,direction})=>{
    if(selected<ROLES.length){
     const tier=roleTiers.find(indices=>indices.includes(selected));
     return tier?.[tier.indexOf(selected)+(direction==='left'?-1:1)];
    }
    if(selected===runModeIndex)cycleRunMode();else if(selected===languageIndex)cycleLanguage();
   },
   onVertical:({selected,direction})=>{
    if(diagramMode!=='full')return undefined;
    if(selected<hostsIndex)return roleVertical[direction][selected]??backIndex;
    if(selected===hostsIndex&&direction==='up')return 3;
    if(selected===backIndex&&direction==='down')return 1;
    return undefined;
   },
   renderBody:state=>{
    if(state.selected!==flowSelected){
     flowSelected=state.selected;
     flowStart=state.frame;
    }
    const flowElapsed=state.motion?state.frame-flowStart:null;
    const controls=controlsFor(state);
    const notices=settings.runMode==='full-auto'&&!isMixed('runMode')?[...info,fullAutoNotice]:info;
    const noticeRows=wrapDetailRows(notices,state.columns).length;
    const isRole=state.selected<ROLES.length;
    const hint=isRole?'↑/↓ Select · ←/→ Move · Enter Continue · Esc Home':'↑/↓ Select · ←/→ Change · Enter Continue · Esc Home';
    const diagram=diagramRows(roleRows,{...state,selectedRole:isRole?state.selected:undefined,blocked,footerRows:noticeRows+controls.length+1,registry,flowElapsed});
    diagramMode=diagram.mode;
    if(diagram.mode==='guard')return {rows:diagram.rows,rowSpans:diagram.rowSpans,rowActions:diagram.rows.map(()=>null),notices:[],selected:undefined,position:null,hint};
    const diagramBody=diagram.mode==='compact'?diagram.rows.slice(0,ROLES.length):diagram.rows;
    const rows=[...diagramBody,'',...controls];
    const selected=isRole?(diagram.selectedRow??state.selected):diagramBody.length+1+state.selected-ROLES.length;
    const capacity=Math.max(1,state.rows-noticeRows-5),offset=Math.max(0,Math.min(selected-capacity+1,rows.length-capacity));
    const rowKinds=[...diagramBody.map(()=>undefined),undefined,...controls.map((_,i)=>i===controls.length-2?'confirm':i===controls.length-1?'cancel':undefined)];
    const rowSpans=[...diagram.rowSpans.slice(0,diagramBody.length),undefined,...controls.map(()=>undefined)];
    const rowActions=[...(diagram.mode==='compact'?diagramBody.map((_,index)=>index):diagramActions(diagramBody)),null,...controls.map((_,index)=>ROLES.length+index)];
    return {rows:rows.slice(offset,offset+capacity),rowSpans:rowSpans.slice(offset,offset+capacity),rowKinds:rowKinds.slice(offset,offset+capacity),rowActions:rowActions.slice(offset,offset+capacity),selected:selected-offset,notices,showSelection:diagram.mode==='compact'||!isRole,position:rows.length>capacity?`${offset+1}-${Math.min(rows.length,offset+capacity)}/${rows.length}`:null,hint};
   },
  });
  if(choice===null)return null;
  selected=choice;
  if(choice<ROLES.length){
   const role=ROLES[choice],edited=await editRole({ui,roleName:installRoleNames[choice],current:draft.roles[role],availabilityOf:id=>availabilityOf(id),loadCatalog:catalogFor,defaultsFor:async(id,name)=>{
    const values=await defaultsFor(id),value=values[ROLES[installRoleNames.indexOf(name)]],field=registry.getPlatform(id).runtime.models.effortField;
    return {model:value.model,effort:value[field]};
   },registry});
   if(edited)draft.roles[role]=edited;
  }else if(choice===hostsIndex){
   const hosts=await editHosts({ui,hosts:draft.hosts,rolePlatforms:ROLES.map(role=>draft.roles[role].platform),availabilityOf:id=>availabilityOf(id,'host'),registry});
   if(hosts!==null)draft.hosts=hosts;
  }else if(choice===runModeIndex)cycleRunMode();
  else if(choice===languageIndex)cycleLanguage();
  else if(choice===concurrentIndex){
   const key='maxConcurrentSubagents';
   let raw=isMixed(key)?'':String(settings[key]);
   while(true){
    raw=await ui.text('Concurrent subagents',raw);if(raw===null)break;
    let value;try{value=parsePositiveLimit(raw);}catch{await ui.page('Invalid limit',['Enter a positive whole number.']);continue;}
    settings[key]=value;settings.touched.add(key);break;
   }
  }else if(choice===applyIndex){
   if(reason)continue;
   if(plan.rule==='D1-f'){
    await ui.page('Operation unavailable',[installState.reason??'Mixed routing configuration cannot be verified.',...(installState.residualPaths??[]).map(value=>'Residual path: '+value),'No changes were applied.']);continue;
   }
   if(plan.rule==='D1-b'){
    const confirm=await ui.menu('Switch to '+platformLabel(plan.platforms[0],registry),['Continue'],{backRow:true,actionKinds:['confirm'],selected:1,info:['Mixed routing will be turned off.']});
    if(confirm!==0)continue;
   }
   const prepared=await prepare(installPrepareOptions(plan,{...draft,registry},Object.fromEntries([...catalogs].map(([id,result])=>[id,result.catalog]))));
   if(prepared)return prepared;
  }
 }
}
