import {inspectStandaloneProfile} from './install-mode.mjs';
import {installerRegistryOf} from '../platforms/index.mjs';
import path from 'node:path';
import {splitHostPath,joinHostPath,isWithinHostPath} from '../safe-fs/path-model.mjs';
import {inspectPath,sameIdentity,TargetConfigurationError} from './targets.mjs';
import {SKILLS,snapshotSkill} from './superpowers.mjs';
import {validatePlanSet} from './plan.mjs';
import {removeManagedBlock} from './global-config.mjs';
import {attachShellCompletionCleanup} from './shell-completion.mjs';
import {inspectCompositeRemoval} from './role-routing.mjs';
import {inspectLegacyProfiles} from './legacy-profiles.mjs';
export function buildUninstallPlan({target,safeFs,skipGlobal=false,removeCompletion=true,compositeActivePath,platforms,runtimePlatforms,migrateLegacy=false}){
 const snapshot=new Map(),removals=[],managedPaths=[path.join(target.home,'skills/arc'),...target.profileNames.map(name=>path.join(target.home,'agents',name))],globalChanges=[];
 const standaloneResidual=[];
 for(const filename of managedPaths){if(filename===managedPaths[0]){const found=inspectPath(safeFs,filename,{kind:'directory',tree:true,allowLinks:true,snapshot});if(found.exists)removals.push(filename);}else{const found=inspectStandaloneProfile({safeFs,target,role:path.basename(filename).split('.')[0].replace('-','_'),snapshot,platforms});if(found.owned)removals.push(filename);else if(found.exists)standaloneResidual.push(filename);}}
 const linkedSkills=new Set(),arc=managedPaths[0];
 const {root:arcRoot,parts:arcParts}=splitHostPath(arc);
 for(const[filename,entry]of snapshot){if(entry?.type!=='symlink'||filename===arc||!isWithinHostPath(arc,filename))continue;
  const parts=splitHostPath(filename).parts.slice(arcParts.length),skill=parts[2];
  if(parts[0]!=='references'||parts[1]!=='superpowers'||!SKILLS.includes(skill)||parts.length<4||!entry.link||path.isAbsolute(entry.link)||entry.link.includes('\\')||entry.link.includes('\0'))throw new TargetConfigurationError('Unsafe ARC removal link');
  linkedSkills.add(skill);
 }
 for(const skill of linkedSkills){const root=joinHostPath(arcRoot,[...arcParts,'references','superpowers',skill]),directory=safeFs.openRoot(root);try{if(!sameIdentity(snapshot.get(root),directory.stat()))throw new TargetConfigurationError('Removal reference root changed');snapshotSkill(directory,root,[]);}finally{directory.close();}}
 if(!skipGlobal){const filename=target.instructionPath??target.globalPaths[0],found=inspectPath(safeFs,filename,{kind:'file',read:true,snapshot});managedPaths.push(filename);if(found.exists){const removed=removeManagedBlock(found.bytes);if(removed.changed)globalChanges.push({path:filename,content:removed.content});}}
 const {runtimeConfig,uninstallSummary}=installerRegistryOf({platforms}).getPlatform(target.platform),summary=[uninstallSummary];
 if(typeof runtimeConfig.globalRemove==='function'){
  const filename=target.runtimeConfigPath;
  if(skipGlobal)summary.push(`${filename}: compatibility settings not restored (--skip-global).`);
  else{
   const found=inspectPath(safeFs,filename,{kind:'file',read:true,snapshot});
   if(found.exists){
    let removed;
    try{removed=runtimeConfig.globalRemove(found.bytes);}catch(cause){summary.push(`${filename}: ARC-managed [compat.claude] lines were not restored (${cause.message}); remove lines marked # arc:managed manually`);}
    if(removed?.content!==null&&removed!==undefined){managedPaths.push(filename);globalChanges.push({path:filename,content:removed.content});for(const note of removed.notes??[])summary.push(`${filename}: ${note}`);}
   }
  }
 }
 const composite=inspectCompositeRemoval({target,safeFs,activeConfigPath:compositeActivePath,snapshot,runtimePlatforms,platforms,migrateLegacy});
 const legacy=inspectLegacyProfiles({platform:target.platform,agentsDir:path.join(target.home,'agents'),mode:{profile:composite.legacyProfile},safeFs,snapshot,platforms});
 removals.push(...composite.removals,...legacy.remove);managedPaths.push(...composite.removals,...legacy.remove);
 const plan={target,skipGlobal,snapshot,removals,managedPaths,externalPaths:[],globalChanges,compositeOwned:composite.removals.length>0,compositeResidual:[...standaloneResidual,...composite.residualPaths],legacyResiduals:legacy.residual,summary};
 if(removeCompletion)attachShellCompletionCleanup([plan],{safeFs});return plan;
}
import {assertPlanSnapshot,applyUninstallTransaction} from './transaction.mjs';
export async function uninstallTargets(plans,{safeFs,signal,hooks={}}){
 const results=plans.map(plan=>({platform:plan.target.platform,status:'not-started',rollback:'not-needed',residualPaths:[...(plan.compositeResidual??[]),...(plan.legacyResiduals??[])],legacyResiduals:plan.legacyResiduals??[],error:null}));let invalid=false;
 const legacyResiduals=[...new Set(results.flatMap(item=>item.legacyResiduals))];
 // Each standalone preview retains its snapshot; only the first plan owns the shared shell write.
 for(const plan of plans.slice(1)){const filename=path.join(plans[0].target.userHome,'.zshrc');plan.managedPaths=plan.managedPaths.filter(name=>name!==filename);plan.globalChanges=plan.globalChanges.filter(change=>change.path!==filename);plan.snapshot.delete(filename);}
 try{validatePlanSet(plans);}catch(error){return{results:results.map(item=>({...item,status:'failed',error})),interrupted:false,legacyResiduals};}
 for(let i=0;i<plans.length;i++)try{assertPlanSnapshot(plans[i],{safeFs});}catch(error){results[i]={...results[i],status:'failed',error};invalid=true;}
 if(invalid)return{results,interrupted:false,legacyResiduals};

 for(let i=0;i<plans.length;i++){
  if(signal?.aborted)return{results,interrupted:true,legacyResiduals};const plan=plans[i];
  try{assertPlanSnapshot(plan,{safeFs});const applied=applyUninstallTransaction(plan,{safeFs,signal,hooks});results[i]={...results[i],status:'uninstalled',residualPaths:[...results[i].residualPaths,...applied.residualPaths],error:applied.cleanupError??null};if(applied.cleanupError)break;}
  catch(error){results[i]={...results[i],status:'failed',rollback:error.rollback??'not-needed',residualPaths:[...results[i].residualPaths,...(error.residualPaths??[])],error};return{results,interrupted:Boolean(signal?.aborted),legacyResiduals};}
 }
 return{results,interrupted:false,legacyResiduals};
}
