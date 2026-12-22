import {inspectStandaloneProfile} from './install-mode.mjs';
import {isWithinHostPath} from '../safe-fs/path-model.mjs';
import {inspectLegacyProfiles} from './legacy-profiles.mjs';
import {installerRegistryOf} from '../platforms/index.mjs';
import {renderAgentProfile} from '../prompts/render.mjs';
import {PayloadValidationError} from './manifest.mjs';
import {composeSkillSources} from './skill-sources.mjs';
import{parseSettings,serializeSettings,renderLanguagePolicy,renderCommitLanguagePolicy,renderRunModePolicy,validateLanguage,validateRunMode}from'./language.mjs';
import{resolveLimits}from'../limits.mjs';import{parseLimits,serializeLimits}from'./limits.mjs';import{assertPlanSnapshot}from'./transaction.mjs';
import{validateModelConfig}from'../models/config.mjs';
import{assertCatalogRoles}from'../models/catalog.mjs';
import{renderRuntimeEntry,buildRuntimeCorePlan}from'./runtime-core.mjs';
import {resolveAgentBrowser} from './agent-browser.mjs';
import path from'node:path';import{loadModelConfig,withRoles,serializeModelConfig,renderProfiles,resolveModelSettings}from'../models/index.mjs';import{inspectPath,TargetConfigurationError}from'./targets.mjs';import{renderManagedBlock,agentsBlockBody}from'./global-config.mjs';
function fail(message){throw new TargetConfigurationError(message);}
export function previewLimits({target,safeFs}){
 const snapshot=new Map(),filename=path.join(target.home,'skills/arc/limits.toml');
 const current=inspectPath(safeFs,filename,{kind:'file',read:true,snapshot});
 let existing=null;try{if(current.exists)existing=parseLimits(current.bytes);}catch(cause){fail(`Invalid ARC limits: ${cause.message}`);}
 return{existing,snapshot};
}
export function previewLanguage({target,safeFs}){
 const snapshot=new Map(),filename=path.join(target.home,'skills/arc/settings.toml');
 const current=inspectPath(safeFs,filename,{kind:'file',read:true,snapshot});
 let settings;try{if(current.exists)settings=parseSettings(current.bytes);}catch(cause){fail(`Invalid ARC language settings: ${cause.message}`);}
 return{existing:settings?.language??null,existingRunMode:settings?.runMode??null,snapshot};
}
function renderModelAssets({payload,target,roles,modelConfig,language,verifiedCatalog,platforms,runtimePlatforms}){
 const input=payload.modelInputs[target.platform];if(!input)fail('Selected payload platform is unavailable');
 const base=modelConfig!==undefined?validateModelConfig(modelConfig,{runtimePlatforms}):loadModelConfig(input.models,target.platform,{runtimePlatforms});
 if(roles!==undefined)assertCatalogRoles({platform:target.platform,roles,catalog:verifiedCatalog,runtimePlatforms});
 const config=roles!==undefined?withRoles(base,roles,{runtimePlatforms}):base;
 if(config.platform!==target.platform)fail('Model config platform does not match target');const settings=resolveModelSettings(config,{runtimePlatforms}),profileOptions={runtimePlatforms,renderProfile:installerRegistryOf({platforms}).getPlatform(target.platform).profiles.render},profiles=renderProfiles(input.profiles,settings,profileOptions);try{for(const[name,bytes]of profiles){const expanded=renderAgentProfile(`${target.payloadPrefix??target.platform}/agents/${name}`,bytes,payload.agentRegistry,{platforms});const final=renderLanguagePolicy(expanded,language);if(final.toString('utf8').includes('ARC_AGENT_FRAGMENT'))throw Error('Unresolved fragment marker');profiles.set(name,final);}const checked=renderProfiles(profiles,settings,profileOptions);if(checked.size!==profiles.size||[...profiles].some(([name,bytes],i)=>{const entry=[...checked][i];return !entry||entry[0]!==name||!entry[1].equals(bytes);}))throw Error('Final profile model settings changed');}catch(cause){throw new PayloadValidationError(`Payload profile rendering failed: ${cause.message}`,{cause});}const modelBytes=Buffer.from(serializeModelConfig(config,{runtimePlatforms}));
 return{profiles,modelBytes};
}
export function renderStandaloneProfiles({payload,target,modelConfig,language,platforms,runtimePlatforms}){return renderModelAssets({payload,target,modelConfig,language,platforms,runtimePlatforms}).profiles;}
function renderSkillPayload({payload,target,language,runMode,modelBytes,limits,platforms}){
 let skill;try{skill=composeSkillSources(payload.files,target.platform,{platforms});}catch(cause){throw new PayloadValidationError(`Payload skill composition failed: ${cause.message}`,{cause});}
 for(const name of [...skill.keys()])if(name==='runtime'||name.startsWith('runtime/'))skill.delete(name);
 skill.set('runtime/cli.mjs',renderRuntimeEntry(target.userHome));
 skill.set('SKILL.md',renderRunModePolicy(renderLanguagePolicy(skill.get('SKILL.md'),language),runMode));
 skill.set('references/commit.md', renderCommitLanguagePolicy(skill.get('references/commit.md'), language));
 skill.set('settings.toml',serializeSettings({language,runMode}));skill.set('models.toml',modelBytes);skill.set('limits.toml',serializeLimits(limits));
 return skill;
}
function renderNativeChanges({target,safeFs,snapshot,skipGlobal,preview,concurrentExplicit,limits,summary,language,runMode,platforms}){
 const home=target.home;
 const globalChanges=[];
 const runtimeConfig=installerRegistryOf({platforms}).getPlatform(target.platform).runtimeConfig;
 if(skipGlobal){summary.push('Native concurrency update skipped (--skip-global).');if(typeof runtimeConfig.globalRender==='function')summary.push(`${target.runtimeConfigPath}: compatibility settings update skipped (--skip-global).`);}
 else for(const filename of target.globalPaths){
  if(filename!==target.instructionPath&&!runtimeConfig.renderConcurrency&&typeof runtimeConfig.globalRender!=='function')continue;
  const current=inspectPath(safeFs,filename,{kind:'file',read:true,snapshot}),original=current.bytes??null;
  let rendered;
  if(filename===target.instructionPath)rendered=renderManagedBlock(original,agentsBlockBody(home,target.userHome,language,target.platform,runMode));
  else{
   if(typeof runtimeConfig.globalRender==='function'){
    try{rendered=runtimeConfig.globalRender(original);}catch(cause){fail(`Cannot update ${filename}: ${cause.message}; fix it or use --skip-global`);}
   }else{
   let previous;try{previous=runtimeConfig.readConcurrency(original);}catch(cause){fail(`Invalid native configuration: ${cause.message}`);}
   if(preview.existing&&previous!==null&&previous!==preview.existing.max_concurrent_subagents&&!concurrentExplicit)fail(`Native concurrency drift at ${filename}; explicitly select --max-concurrent-subagents to update it`);
   let base=original;if(runtimeConfig.extraRender){const extra=runtimeConfig.extraRender(original);base=extra.content??original;if(extra.content===null)summary.push(`${filename}: ${extra.action}`);}
   try{rendered=runtimeConfig.renderConcurrency(base,limits.max_concurrent_subagents);}catch(cause){fail(`Cannot merge native concurrency: ${cause.message}`);}
   summary.push(`${filename}: native concurrency ${previous??'missing'} -> ${limits.max_concurrent_subagents}`);
   }
  }
  if(rendered.content!==null&&(original===null||!rendered.content.equals(original)))globalChanges.push({path:filename,original,content:rendered.content,action:rendered.action});
  for(const note of rendered.notes??[])summary.push(`${filename}: ${note}`);
 }
 return globalChanges;
}
export function buildInstallPlan({payload,target,roles,profiles:profileMode='write',deferLegacyProfiles=profileMode==='omit',skipGlobal=false,safeFs,limits,concurrentExplicit=false,limitsPreview,language='en',languagePreview,runMode,modelConfig,verifiedCatalog,platforms,runtimePlatforms}){
 validateLanguage(language);
 if(languagePreview)assertPlanSnapshot({snapshot:languagePreview.snapshot},{safeFs});
 const languageState=languagePreview??previewLanguage({target,safeFs});
 runMode=runMode!==undefined?validateRunMode(runMode):languageState.existingRunMode??'supervised';
 if(limitsPreview)assertPlanSnapshot({snapshot:limitsPreview.snapshot},{safeFs});
 const preview=limitsPreview??previewLimits({target,safeFs});
 limits=resolveLimits({existing:preview.existing,overrides:limits??{}});
 const modelSnapshot=new Map();
 if(modelConfig===undefined&&roles===undefined){const installed=inspectPath(safeFs,path.join(target.home,'skills/arc/models.toml'),{kind:'file',read:true,snapshot:modelSnapshot});if(installed.exists)modelConfig=loadModelConfig(installed.bytes,target.platform,{runtimePlatforms});}
 const {profiles,modelBytes}=renderModelAssets({payload,target,roles,modelConfig,language,verifiedCatalog,platforms,runtimePlatforms});
 const skill=renderSkillPayload({payload,target,language,runMode,modelBytes,limits,platforms});
 const snapshot=new Map(),home=target.home;const skills=path.join(home,'skills'),agents=path.join(home,'agents'),arc=path.join(skills,'arc');
 for(const name of [home,skills,agents])inspectPath(safeFs,name,{kind:'directory',snapshot});
 inspectPath(safeFs,arc,{kind:'directory',tree:true,allowLinks:true,snapshot});
 const profilePaths=[],profileWrites=new Map(),residualPaths=[];
 if(profileMode!=='omit')for(const [name,bytes]of profiles){const found=inspectStandaloneProfile({safeFs,target,role:name.split('.')[0].replace('-','_'),snapshot,platforms});if(found.exists&&!found.owned){residualPaths.push(found.path);continue;}profilePaths.push(found.path);profileWrites.set(name,bytes);}
 const externalPaths=[],summary=['Verified packaged Superpowers references will be installed inside ARC'];
 summary.push(`ARC limits: concurrent ${limits.max_concurrent_subagents} (policy: ${arc}/limits.toml)`);
 const globalChanges=renderNativeChanges({target,safeFs,snapshot,skipGlobal,preview,concurrentExplicit,limits,summary,language,runMode,platforms});
 const legacy=deferLegacyProfiles?{remove:[],residual:[]}:inspectLegacyProfiles({platform:target.platform,agentsDir:agents,safeFs,snapshot,platforms});
 const managedPaths=[arc,...profilePaths,...legacy.remove,...globalChanges.map(change=>change.path)];
 for(const [filename,metadata]of preview.snapshot)snapshot.set(filename,metadata);
 for(const [filename,metadata]of languageState.snapshot)snapshot.set(filename,metadata);
 summary.push(`ARC output language: ${language}`);
 for(const item of modelSnapshot)snapshot.set(...item);
 const plan={target,language,runMode,roles,skipGlobal,limits,concurrentExplicit,profileWrites,residualPaths,legacyRemovals:legacy.remove,legacyResiduals:legacy.residual,generated:{models:modelBytes,profiles,skill},globalChanges,managedPaths,externalPaths,snapshot,summary};
 // Hand-built test payloads carry no runtime assets; those plans skip core publication.
 if(payload.files.has('shared/skill/runtime/cli.mjs')){
  plan.runtimeCore=buildRuntimeCorePlan({payload,userHome:target.userHome,safeFs});
  plan.agentBrowser=resolveAgentBrowser({packageRoot:payload.packageRoot});
  summary.push(`agent-browser: ${plan.agentBrowser?.version??'not installed'}`);
 }
 validatePlanSet([plan]);return plan;
}
function overlaps(a,b){return isWithinHostPath(a,b)||isWithinHostPath(b,a);}
export function validatePlanSet(plans){
 const paths=[];for(let i=0;i<plans.length;i++){const plan=plans[i];if(!plan.target?.home||!path.isAbsolute(plan.target.home)||plan.target.home==='/')fail('Unsafe install home');for(let j=0;j<i;j++)if(overlaps(plan.target.home,plans[j].target.home))fail('Selected platform homes overlap');
 for(const value of [...plan.managedPaths,...plan.externalPaths]){if(typeof value!=='string'||!path.isAbsolute(value)||value==='/'||path.normalize(value)!==value)fail('Unsafe planned write path');for(const previous of paths)if(overlaps(value,previous.path))fail(`Install write paths collide: ${value}`);paths.push({path:value,plan:i});}}
}
