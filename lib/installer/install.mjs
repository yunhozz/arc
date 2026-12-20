import {validatePlanSet} from './plan.mjs';
import {installerRegistryOf} from '../platforms/index.mjs';
import {assertPlanSnapshot,applyTransaction} from './transaction.mjs';
import {publishRuntimeCore} from './runtime-core.mjs';
import {syncAgentBrowserRecord} from './agent-browser.mjs';
import {TargetConfigurationError} from './targets.mjs';
function pending(plan){return{platform:plan.target.platform,status:'not-started',rollback:'not-needed',residualPaths:[...(plan.legacyResiduals??[])],legacyResiduals:plan.legacyResiduals??[],error:null};}
export async function installTargets(plans,{safeFs,signal,hooks={},platforms,leaseHomes=[],runtimePlatforms}){
 const registry=installerRegistryOf({platforms}),ordered=[...plans].sort((a,b)=>registry.getPlatform(a.target.platform).runtime.anchorOrder-registry.getPlatform(b.target.platform).runtime.anchorOrder);const results=ordered.map(pending);let interrupted=false,runtimeCore;
 let invalid=false;
 for(let index=0;index<ordered.length;index++){
  try{validatePlanSet([ordered[index]]);assertPlanSnapshot(ordered[index],{safeFs});}catch(error){results[index]={...results[index],status:'failed',error};invalid=true;}
 }
 for(let first=0;first<ordered.length;first++)for(let second=first+1;second<ordered.length;second++){
  if(results[first].status==='failed'||results[second].status==='failed')continue;
  try{validatePlanSet([ordered[first],ordered[second]]);}catch(error){results[first]={...results[first],status:'failed',error};results[second]={...results[second],status:'failed',error};invalid=true;}
 }
 const legacyResiduals=[...new Set(results.flatMap(item=>item.legacyResiduals))];
 if(invalid)return{results,interrupted,legacyResiduals,...(runtimeCore?{runtimeCore}:{})};
 // The shared runtime core is published once, before any home transaction.
 if(!signal?.aborted&&ordered.some(plan=>plan.runtimeCore)){
  const first=ordered.find(plan=>plan.runtimeCore).runtimeCore;let failure=null;
  if(ordered.some(plan=>!plan.runtimeCore||JSON.stringify(plan.runtimeCore.manifest)!==JSON.stringify(first.manifest)))failure=new TargetConfigurationError('Runtime core manifests differ between install plans');
  else try{
   const published=await publishRuntimeCore(first,{safeFs,signal,hooks,leaseHomes,runtimePlatforms});
   // Publication succeeded; a backup cleanup problem is only reported as residual paths.
   if(published.status==='published'){runtimeCore={replaced:true,version:first.manifest.packageVersion};if(results.length)results[0]={...results[0],residualPaths:[...results[0].residualPaths,...(published.residualPaths??[])]};}
  }catch(error){failure=error;}
  if(failure){
   interrupted=Boolean(signal?.aborted||failure.code==='ARC_INSTALL_CANCELLED');
   return{results:results.map(item=>({...item,status:'failed',rollback:failure.rollback??'not-needed',residualPaths:[...item.residualPaths,...(failure.residualPaths??[])],error:failure})),interrupted,legacyResiduals};
  }
  const {agentBrowser, target} = ordered[0];
  if(agentBrowser!==undefined){
   const record=syncAgentBrowserRecord({userHome:target.userHome,program:agentBrowser});
   if(record.status==='failed')results[0].residualPaths.push(`${record.path} (${record.reason})`);
  }
 }
 for(let index=0;index<ordered.length;index++){
  const plan=ordered[index];if(signal?.aborted){interrupted=true;break;}
  let failed=false;
  try{
   assertPlanSnapshot(plan,{safeFs});
   const installed=applyTransaction(plan,{safeFs,signal,hooks});
   results[index]={...results[index],status:'installed',error:installed.cleanupError??null,residualPaths:[...results[index].residualPaths,...(plan.residualPaths??[]),...(installed.residualPaths??[])]};if(installed.cleanupError)failed=true;
  }catch(error){const cancelled=signal?.aborted||error.code==='ARC_INSTALL_CANCELLED';interrupted=Boolean(cancelled);results[index]={...results[index],status:'failed',rollback:error.rollback??'not-needed',residualPaths:[...results[index].residualPaths,...(error.residualPaths??[])],error};failed=true;}
  if(failed)break;
 }
 return{results,interrupted,legacyResiduals,...(runtimeCore?{runtimeCore}:{})};
}
