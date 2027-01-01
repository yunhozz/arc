import {openNoFollow, fstatIdentity} from './host-native.mjs';
import {EXTERNAL_ACTIONS,reconcileCooperativeExternal,cooperativeSupport} from './external.mjs';
import {reconcileCooperativeCommit} from './acceptance.mjs';
import {applyUnresolvedDisposition,applyVersionTransition,approval,evaluateCommittedImpact,evaluateCooperativeVerification,evaluateRevisionImpact,invalidateAffectedEvidence,readCooperativeChanges,taskFingerprint} from './verification.mjs';
import {readApprovedCopy,readAssignmentGitEvidence,readCooperativeCommitGitEvidence} from './git-evidence.mjs';
import {applyAssignmentDiscard,approvedDocumentsCurrent,completedTask,documentLineage,evaluateDocumentRevisionApproval,lineageRevisions,pendingDocumentRevisions,recordCooperativeAssignmentResult,taskDocumentPaths} from './assignment.mjs';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {legacyCooperativeRoleDenial,validateCooperativeCommand,validateCooperativeState} from './cooperative-schema.mjs';
import {observeCooperativeTarget,validateObservedTarget,validateWorkflowId,workflowStatePath,inspectPath,absolute,within} from './scope.mjs';
import {fingerprintRequest,saveDurableState,applyCooperativeCommitTransition,applyCooperativeTargetTransition} from './store.mjs';
import {commandResult,cooperativeVersions} from './bootstrap.mjs';
import {evaluateCooperative,reconcileCooperativeResult} from './evaluate.mjs';
import {evaluateTargetPreparation,readTargetPreparationEvidence} from './target-preparation.mjs';
import {expectedCooperativePlanningKinds,hasExactPlanningKinds,preparedTargetIntent} from './schema.mjs';
// Cooperative workflow state, command input, evidence, git observation and decision JSON; schema validation checks each field before use.
type Dict=Record<string,any>;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const sameCheckout=(a:Dict,b:Dict)=>['realpath','gitCommonDir','gitDir'].every(k=>a[k]===b[k]);
function unrecordedResult(state:Dict,input:Dict){
 const intent=state.intents.find((i:Dict)=>i.requestId===input.intentId);
 if(!intent)return {decision:'hold',ruleIds:['cooperative.result-intent'],reason:`No intent ${input.intentId} in this workflow; use the requestId of its prepare request as intentId. Nothing was recorded`};
 const commit=intent.operation==='commit';
 if(!commit&&!['check','review'].includes(intent.operation))return;
 if(input.actor.role!=='orchestrator'){
  if(commit)return;
  return {decision:'hold',ruleIds:['cooperative.result-actor'],reason:`A ${intent.operation} result must be submitted with actor.role "orchestrator"; put the Tester or Reviewer only in result.data.actor. Nothing was recorded`};
 }
 const {status,data}=input.result;
 if(!['succeeded','failed'].includes(intent.status)||intent.status!==status)return;
 if(state.unresolved.some((entry:Dict)=>entry.kind==='unmatched-result'&&entry.requestId===intent.requestId))return;
 const fingerprint=fingerprintRequest({status,data});
 const recorded=state.results.find((r:Dict)=>r.requestId===intent.requestId&&fingerprintRequest({status:r.status,data:r.data})===fingerprint);
 if(recorded)return {decision:'allow',ruleIds:['cooperative.result-recorded'],reason:`Intent ${input.intentId} already has this result; nothing was recorded`,recordedResult:{recordRequestId:recorded.recordRequestId,messageRef:recorded.messageRef}};
}
export type Delegation={pairId:string;seq:number;generation:number;recorder:'pair-relay';delegatedBy:{actorId:string;messageRef:string}};

async function openStateLock(statePath:string,waitMs:number){
 const deadline=performance.now()+Math.min(waitMs,2000);
 for(;;){
  try{return await fs.open(statePath+'.lock','wx',0o600);}
  catch(error){
   const remaining=deadline-performance.now();
   if((error as NodeJS.ErrnoException).code!=='EEXIST'||!(remaining>0))throw error;
   await delay(Math.min(50,remaining));
   if(performance.now()>=deadline)throw error;
  }
 }
}

/** Only trusted code may inject observation, storage or delegation. */
export async function runCooperativeCommand({cwd,workflowId,command,input,observe=observeCooperativeTarget,storage={},readGit=readAssignmentGitEvidence,readChanges=readCooperativeChanges,readCommitGit=readCooperativeCommitGitEvidence,readCopy=readApprovedCopy,delegation,lockWaitMs=2000}:{cwd:string;workflowId:string|null|undefined;command:string;input:Dict;observe?:typeof observeCooperativeTarget;storage?:{link?:typeof fs.link;rename?:typeof fs.rename};readGit?:typeof readAssignmentGitEvidence;readChanges?:typeof readCooperativeChanges;readCommitGit?:typeof readCooperativeCommitGitEvidence;readCopy?:typeof readApprovedCopy;delegation?:Delegation;lockWaitMs?:number}){
 validateWorkflowId(workflowId);validateCooperativeCommand({command,input});
 if(delegation){
  const covered=command==='prepare'&&['check','review'].includes(input.operation)||command==='result'&&input.result||
   command==='record'&&input.evidence.kind==='finding'&&input.evidence.data.action==='resolve';
  if(!covered||input.actor.id!==delegation.delegatedBy.actorId)throw Error('Delegation does not cover this request');
 }
 const denial=legacyCooperativeRoleDenial(input);
 if(denial)return commandResult({workflowId,input,...denial});
 if(command==='init')throw Error('Use initializeCooperativeWorkflow for init');
 const target=await validateObservedTarget(cwd,await observe(cwd)),statePath=await workflowStatePath(target as {gitCommonDir:string},workflowId as string);
 const read=async()=>{await inspectPath(statePath);const state=validateCooperativeState(JSON.parse(await fs.readFile(statePath,'utf8')),{preserveStoredOperations:command!=='status'});if(state.workflowId!==workflowId)throw Error('Workflow identity mismatch');return state;};
 const result=(state:Dict|undefined,decision:Dict,extra:Dict={})=>commandResult({workflowId,state,input,...decision,...extra});
 const removedDecision=(state:Dict)=>{const decision=evaluateCooperative({state,request:{command,input}});return decision.ruleIds[0]==='cooperative.plan-amend-removed'?decision:null;};
 if(command==='status'){
  const state=await read();
  const removed=removedDecision(state),currentCheckout=sameCheckout(state.target,target);
  if(!currentCheckout)return removed?result(state,removed,{persisted:true,state}):result(undefined,{decision:'hold',ruleIds:['cooperative.target']});
  let pendingRevisions:Dict[]|undefined;
  const isRevision=(record:Dict)=>record.kind==='approval'&&record.data.documentRevision!==undefined;
  if(state.records.some(isRevision)){
   pendingRevisions=[];
   const latest=state.records.findLast((record:Dict)=>record.targetVersion===state.targetVersion&&isRevision(record));
   if(latest){
    const documents=latest.data.documents,lineage=documentLineage({state,documents});
    let headHashes:Dict|undefined;
    try{
     const git=await readGit({target,documents,revisions:lineageRevisions(lineage)});
     headHashes=Object.fromEntries(git.documents.map((doc:Dict)=>[doc.gitPath,doc.headHash]));
    }catch{} // Without observed HEAD hashes, only recorded carriers establish completion.
    pendingRevisions=pendingDocumentRevisions({state,lineage,headHashes});
   }
  }
  const revisionStatus=pendingRevisions===undefined?{}:{pendingRevisions};
  if(removed)return {...result(state,removed,{persisted:true,state}),...revisionStatus};
  const changes=state.tasks.length?await readChanges({state}):undefined;
  const evaluation=evaluateCooperative({state,request:{command,input},evidence:{target,versions:await cooperativeVersions(),changes}});
  const intents=state.intents.filter((i:Dict)=>['prepared','unknown','mismatch'].includes(i.status)&&!(['check','review'].includes(i.operation)&&i.stale));
  const stages=state.plannerLedger?.stages.filter((s:Dict)=>s.pending);
  const entries=state.unresolved.filter((entry:Dict)=>!entry.resolvedBy).length;
  let decision:Dict=evaluation;
  if(evaluation.decision==='allow'&&(intents.length||stages?.length||entries||pendingRevisions?.length)){
   const reasons:string[]=[];
   if(intents.length)reasons.push(intents.map((i:Dict)=>`${i.requestId} (${i.operation}, ${i.status})`).join(', '));
   if(stages?.length)reasons.push(`pending planner stages: ${stages.map((s:Dict)=>s.id).join(', ')}`);
   if(entries)reasons.push(`unresolved entries: ${entries}`);
   if(pendingRevisions?.length)reasons.push(`pending revisions: ${pendingRevisions.length}`);
   decision={decision:'hold',ruleIds:['cooperative.unresolved'],reason:`Unresolved: ${reasons.join('; ')}`};
  }
  return {...result(state,decision,{persisted:true}),state,support:cooperativeSupport(),...(changes?{changeFingerprints:changes}:{}),...revisionStatus};
 }
 let lock:fs.FileHandle|undefined,plannerLock:fs.FileHandle|undefined;
 try{
  lock=await openStateLock(statePath,lockWaitMs);let state=await read();
  if(delegation&&command==='result'&&!state.intents.some((i:Dict)=>i.requestId===input.intentId&&['check','review'].includes(i.operation)))throw Error('Delegation does not cover this request');
  const previousOperations={approvals:[...state.approvals],assignments:[...state.assignments],audit:[...state.audit]};
  const removed=removedDecision(state);if(removed)return result(state,removed);
  const plannerWork=command==='prepare'&&input.operation==='planner-call'||command==='record'&&input.evidence.kind.startsWith('planner-');
  if(plannerWork)plannerLock=await fs.open(path.join(target.gitCommonDir!,'arc','planner.lock'),'wx',0o600);
  if(!sameCheckout(state.target,target))return result(state,{decision:'hold',ruleIds:['cooperative.target']});
  const requestFingerprint=fingerprintRequest({command,input});const prior=state.requests.find((r:Dict)=>r.requestId===input.requestId);
  if(prior){if(prior.requestFingerprint!==requestFingerprint)throw Error('Request fingerprint conflict');return result(state,{decision:'hold',ruleIds:['cooperative.replay']},{replayed:true});}
  if(delegation&&command==='result'&&input.expectedRevision!==state.revision)return result(state,{decision:'hold',ruleIds:['cooperative.revision'],reason:`Stale request; resend with expectedRevision ${state.revision}`});
  const isVersionTransition=command==='record'&&input.evidence.kind==='version-transition';
  if(!isVersionTransition&&!['reconcile','result'].includes(command)&&input.expectedRevision!==state.revision)return result(state,{decision:'hold',ruleIds:[['prepare','result'].includes(command)?'cooperative.unsupported':'cooperative.revision'],reason:`Stale request; resend with expectedRevision ${state.revision}`});
  const currentTarget:Dict=await validateObservedTarget(cwd,await observe(cwd));
  if(!sameCheckout(state.target,currentTarget))return result(state,{decision:'hold',ruleIds:['cooperative.target']});
  const versions=await cooperativeVersions();
  if(['reconcile','result'].includes(command)&&input.result&&same(currentTarget,state.target)&&same(versions,state.versions)){
   const unrecorded=unrecordedResult(state,input);
   if(unrecorded)return result(state,unrecorded);
  }
  const readPlanningGit=(documents:Dict[])=>{
   const revisions=Array.isArray(documents)?lineageRevisions(documentLineage({state,documents})):[];
   return readGit({target:currentTarget,documents,...(revisions.length?{revisions}:{})});
  };
  let git:Dict|undefined,gitError:string|undefined;
  if(command==='prepare'&&input.operation==='assign-agent'&&input.arguments&&same(currentTarget,state.target)){
   try{git=await readPlanningGit(input.arguments?.documents??[]);}catch(error){gitError=(error as Error).message;}
  }
  const commitIntent=['result','reconcile'].includes(command)?state.intents.find((i:Dict)=>i.requestId===input.intentId&&i.operation==='commit'):undefined;
  if(command==='prepare'&&['accept','commit'].includes(input.operation)||commitIntent){
   const documents=approval(state,commitIntent?.taskId??input.taskId)?.data.documents;
   const lineage=Array.isArray(documents)?documentLineage({state,documents}):null;
   const observedDocuments=lineage
    ?lineage.documents.map(({gitPath,commit,approvedHash,copyPath,originalHash,revisions}:Dict)=>({
     gitPath,commit,approvedHash,copyPath,originalHash,
     retiredCopies:revisions.slice(0,-1).map(({copyPath,contentHash}:Dict)=>({copyPath,contentHash})),
    })):null;
   const stagedChanges=command==='prepare'&&input.operation==='accept'&&state.tasks.some((t:Dict)=>t.id===input.taskId&&t.followUp);
   try{git=await readCommitGit({target:currentTarget,...(observedDocuments?{documents:observedDocuments}:{}),...(stagedChanges?{stagedChanges:true}:{}),...(commitIntent&&input.result?.data?.commit?{commit:input.result.data.commit}:{})});}catch(error){gitError=(error as Error).message;}
  }
  const changes=state.tasks.length?await readChanges({state}):undefined;
  const plannerArtifacts=plannerWork?await readPlannerArtifacts(state,command==='record'&&input.evidence.kind==='planner-evidence'?input.evidence:undefined):undefined;
  const plannerHistory=command==='record'&&input.evidence.kind==='planner-stage'?await readPlannerHistory(state,statePath,input.evidence.data.document?.path):{};
  let reviewedSpec:Dict|undefined;
  if(command==='record'&&input.evidence.kind==='planner-stage'&&input.evidence.data.document?.kind==='plan'){
   const intent=preparedTargetIntent(state),spec=intent?.documents.find((d:Dict)=>d.kind==='spec');
   if(spec){
    let observed;
    try{observed=await readTargetPreparationEvidence({state,targetIntent:intent,destination:{realpath:state.target.realpath,path:spec.path},observe,readChanges});}catch{}
    reviewedSpec={path:spec.path,hash:observed?.destination?.document?.hash};
   }
  }
  let destinationReview=false;
  let decision:Dict=evaluateCooperative({state,request:{command,input},evidence:{target:currentTarget,versions,git,changes,requestFingerprint,plannerArtifacts,...plannerHistory,reviewedSpec}});
  if(isVersionTransition&&input.expectedRevision!==state.revision)return result(state,decision);
  if(command==='record'&&input.evidence.kind==='planner-review'){
   const data=input.evidence.data,stage=state.plannerLedger?.stages.find((s:Dict)=>s.id===data.stageId),intent=state.targetIntents?.find((i:Dict)=>i.id===stage?.targetIntentId),transition=state.targetTransitions?.find((t:Dict)=>t.intentId===intent?.id&&t.targetVersion===state.targetVersion);
   const document=intent?.documents.find((d:Dict)=>d.kind===stage?.document.kind&&path.join(intent.sourceTarget.realpath,d.path)===stage.document.path);
   if(transition&&document){
    let observed;try{observed=await readTargetPreparationEvidence({state,targetIntent:intent,destination:{realpath:state.target.realpath,path:document.path},observe,readChanges});}catch{}
    const valid=input.actor.role==='orchestrator'&&stage.scopeVersion===state.scopeVersion&&same(versions,state.versions)&&same(currentTarget,state.target)&&!stage.pending&&stage.result?.status==='succeeded'&&stage.result.ref===data.resultRef&&stage.result.chatDraft?.complete===true&&data.full===true&&data.complete===true&&observed?.destination?.document?.hash===data.hash&&Array.isArray(data.criteria)&&data.criteria.length===stage.criteria.length&&new Set(data.criteria.map((c:Dict)=>c.id)).size===stage.criteria.length&&data.criteria.every((c:Dict)=>stage.criteria.some((s:Dict)=>s.id===c.id)&&c.status==='resolved'&&typeof c.judgmentRef==='string'&&c.judgmentRef);
    destinationReview=!!valid;
    decision=valid?{decision:'allow',ruleIds:['cooperative.target-preparation']}:{decision:'hold',ruleIds:['cooperative.target-preparation'],reason:'Current destination bytes and complete source-bound review required'};
   }
  }
  if(command==='record'&&['document','approval'].includes(input.evidence.kind)){
   const {kind,data}=input.evidence;
   const documents=kind==='approval'&&Array.isArray(data.documents)?data.documents:[data];
   if(state.targetIntents?.some((intent:Dict)=>!state.targetTransitions?.some((t:Dict)=>t.intentId===intent.id)&&intent.documents.some((doc:Dict)=>documents.some((d:Dict)=>d?.kind===doc.kind&&[doc.path,path.join(intent.sourceTarget.realpath,doc.path)].includes(d.path)))))decision={decision:'hold',ruleIds:['cooperative.target-preparation'],reason:'Prepared target transition required before document records'};
  }
  if(command==='record'&&input.evidence.kind==='approval'){
   const data=input.evidence.data,intent=state.targetIntents?.find((i:Dict)=>state.targetTransitions?.some((t:Dict)=>t.intentId===i.id&&t.targetVersion===state.targetVersion)&&i.documents.some((d:Dict)=>d.kind===data.kind));
   if(intent){
    const document=intent.documents.find((d:Dict)=>d.kind===data.kind&&[d.path,path.join(state.target.realpath,d.path)].includes(data.path));
    const firstStage=state.plannerLedger?.stages.find((s:Dict)=>s.id===intent.firstStageId);
    const stage=document&&(firstStage?.document.kind===data.kind&&firstStage.document.path===path.join(intent.sourceTarget.realpath,document.path)?firstStage:state.plannerLedger?.stages.find((s:Dict)=>s.document.kind===data.kind&&s.document.path===path.join(state.target.realpath,document.path)&&s.targetVersion===state.targetVersion));
    const review=state.records.findLast((r:Dict)=>r.kind==='planner-review'&&r.scopeVersion===state.scopeVersion&&r.targetVersion===state.targetVersion&&r.data?.stageId===stage?.id&&r.data?.resultRef===stage?.result?.ref&&r.data?.full===true&&r.data?.complete===true&&r.data?.hash===data.contentHash);
    let observed;
    if(document){try{observed=await readTargetPreparationEvidence({state,targetIntent:intent,destination:{realpath:state.target.realpath,path:document.path},observe,readChanges});}catch{}}
    if(!document||(data.kind!=='design'&&(stage?.scopeVersion!==state.scopeVersion||!review))||observed?.destination?.document?.hash!==data.contentHash||!same(currentTarget,state.target)||!same(versions,state.versions)||input.actor.role!=='orchestrator')decision={decision:'hold',ruleIds:['cooperative.target-preparation'],reason:'Current reviewed destination bytes required for approval'};
   }
  }
  if(command==='record'&&input.evidence.kind==='approval'&&Array.isArray(input.evidence.data.documents)&&decision.decision==='allow'){
   const intent=preparedTargetIntent(state),documents=input.evidence.data.documents;
   if(intent){
    let valid=input.evidence.data.documentRevision===undefined&&input.actor.role==='orchestrator'&&same(currentTarget,state.target)&&same(versions,state.versions)&&documents.length===intent.documents.length&&hasExactPlanningKinds(documents,expectedCooperativePlanningKinds(state));
    const firstStage=state.plannerLedger?.stages.find((s:Dict)=>s.id===intent.firstStageId);
    for(const doc of intent.documents){
     if(!valid)break;
     const absolutePath=path.join(state.target.realpath,doc.path);
     const entry=documents.find((d:Dict)=>d.kind===doc.kind&&[doc.path,absolutePath].includes(d.path));
     const stage=firstStage?.document.kind===doc.kind&&firstStage.document.path===path.join(intent.sourceTarget.realpath,doc.path)?firstStage:state.plannerLedger?.stages.find((s:Dict)=>s.document.kind===doc.kind&&s.document.path===absolutePath&&s.targetVersion===state.targetVersion);
     const review=entry&&state.records.findLast((r:Dict)=>r.kind==='planner-review'&&r.source==='operator-attested'&&r.scopeVersion===state.scopeVersion&&r.targetVersion===state.targetVersion&&r.data?.stageId===stage?.id&&r.data?.resultRef===stage?.result?.ref&&r.data?.full===true&&r.data?.complete===true&&r.data?.hash===entry.contentHash);
     if(!entry||(doc.kind!=='design'&&(!review||stage?.scopeVersion!==state.scopeVersion))){valid=false;break;}
     let observed;
     try{observed=await readTargetPreparationEvidence({state,targetIntent:intent,destination:{realpath:state.target.realpath,path:doc.path},observe,readChanges});}catch{}
     valid=same(observed?.destination?.target,state.target)&&observed!.destination.document?.hash===entry.contentHash;
    }
    if(!valid)decision={decision:'hold',ruleIds:['cooperative.target-preparation'],reason:'Current reviewed bytes required for every approved document'};
   }
  }
  if(command==='record'&&['scope','document','approval'].includes(input.evidence.kind)&&decision.decision==='allow'&&state.tasks.length){
   decision=evaluateCommittedImpact({state,affectedTaskIds:input.evidence.data.affectedTaskIds})??decision;
  }
  if(command==='record'&&input.evidence.kind==='approval'&&input.evidence.data.documentRevision!==undefined&&decision.decision==='allow'){
   const {data}=input.evidence,{documents,documentRevision}=data;
   decision=evaluateRevisionImpact({state,data})??decision;
   if(decision.decision==='allow'){
    let revisionGit:Dict|undefined,revisionGitError:string|undefined;
    try{
     const next={...state,records:[...state.records,{...input.evidence,requestId:input.requestId,revision:state.revision+1,targetVersion:state.targetVersion}]};
     const revisions=hasExactPlanningKinds(documents,expectedCooperativePlanningKinds(state))?lineageRevisions(documentLineage({state:next,documents})):[];
     revisionGit=await readGit({target:currentTarget,documents,revisions});
    }catch(error){revisionGitError=(error as Error).message;}
    const copies=revisionGitError===undefined?await Promise.all(documentRevision.documents.map(async({gitPath,copyPath,contentHash}:Dict)=>{
     const {ok}=await readCopy({gitCommonDir:currentTarget.gitCommonDir,copyPath,contentHash});
     return {gitPath,ok};
    })):[];
    decision=evaluateDocumentRevisionApproval({state,request:input,git:revisionGit,gitError:revisionGitError,copies})??decision;
   }
  }
  if(command==='record'&&input.evidence.kind==='target-preparation'){
   let observed;
   try{const intent=state.targetIntents?.find((i:Dict)=>i.id===input.evidence.data.intentId);observed=await readTargetPreparationEvidence({state,targetIntent:intent,destination:input.evidence.data.destination,observe,readChanges});}catch{}
   decision=input.actor.role==='orchestrator'&&same(versions,state.versions)?evaluateTargetPreparation({state,request:input.evidence.data,evidence:{...observed,versions}}):{decision:'hold',ruleIds:['cooperative.target-preparation']};
  }
  if(gitError)decision={decision:'hold',ruleIds:[input.operation==='assign-agent'?'cooperative.documents':'cooperative.git-evidence'],reason:gitError};
  if(command==='prepare'&&decision.decision==='allow'){
   if(decision.proposedTransition?.plannerLedger)state.plannerLedger=decision.proposedTransition.plannerLedger;
   if(decision.proposedTransition?.intent)state.intents.push(decision.proposedTransition.intent);
   if(decision.proposedTransition?.acceptance){state.acceptances.push(decision.proposedTransition.acceptance);state.tasks.find((t:Dict)=>t.id===input.taskId).status='accepted';}
  }
  if(['reconcile','result'].includes(command)&&input.result){
   if(input.expectedRevision!==state.revision)state.unresolved.push({kind:'stale-result',requestId:input.requestId,intentId:input.intentId,expectedRevision:input.expectedRevision,revision:state.revision+1});
   let intent=state.intents.find((i:Dict)=>i.requestId===input.intentId);
   decision=EXTERNAL_ACTIONS.includes(intent?.operation)?reconcileCooperativeExternal({state,intent,result:input.result,observations:{target:currentTarget}}):intent?.operation==='commit'?reconcileCooperativeCommit({state,intent,result:input.result,gitEvidence:git}):['check','review'].includes(intent?.operation)?evaluateCooperativeVerification({state,request:{...input,operation:'verification-result'},evidence:{changes}}):intent?.operation==='assign-agent'?recordCooperativeAssignmentResult({state,intent,result:input.result,observations:{target:currentTarget}}):reconcileCooperativeResult({state,intent,result:input.result,observations:{target:currentTarget}});
   if(['assign-agent','check','review','commit',...EXTERNAL_ACTIONS].includes(intent?.operation)&&!same(versions,state.versions))decision={...decision,decision:'hold',ruleIds:['cooperative.versions']};
   if(input.expectedRevision!==state.revision)decision={...decision,decision:'hold',ruleIds:['cooperative.revision']};
   if((intent?.operation==='commit'||EXTERNAL_ACTIONS.includes(intent?.operation))&&input.actor.role!=='orchestrator')decision={...decision,decision:'hold',ruleIds:['cooperative.acceptance-actor']};
   if(['check','review'].includes(intent?.operation)&&!same(currentTarget,state.target))decision={...decision,decision:'hold',ruleIds:['cooperative.target']};
   if(intent?.operation==='commit'){
    const verified=decision.proposedTransition;
    // Failed reconciliation records what actually happened without changing target.
    const observation={intentId:input.intentId,revision:state.revision+1,observation:verified?.observation??git??null,source:'local-git',...(gitError?{error:gitError}:{})};
    if(decision.decision==='allow'){
     state=applyCooperativeCommitTransition({state,decision});
     intent=state.intents.find((i:Dict)=>i.requestId===input.intentId);
     const committedChanges=await readChanges({state}),commit=state.commits.at(-1);commit.postCommitFingerprint=committedChanges.tasks[intent.taskId];
     if(committedChanges.taskSnapshots){
      commit.snapshot=structuredClone(committedChanges.taskSnapshots[intent.taskId]);
      const changedPaths=commit.paths.map((p:string)=>state.target.realpath+'/'+p);
      for(const prior of state.commits.slice(0,-1)){
       const snapshot=prior.snapshotConnections?.at(-1)?.snapshot??prior.snapshot,current=committedChanges.taskSnapshots[prior.taskId];
       if(!snapshot||!current||!changedPaths.some((p:string)=>snapshot.paths.some((base:string)=>within(base,p))))continue;
       const projected=structuredClone(snapshot);for(const key of ['index','rows'])projected[key]=[...snapshot[key].filter((row:Dict)=>!changedPaths.includes(row.path)),...current[key].filter((row:Dict)=>changedPaths.includes(row.path))].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
       const fingerprint=taskFingerprint(projected);
       prior.snapshotConnections??=[];prior.snapshotConnections.push({commit:commit.commit,requestId:input.requestId,snapshot:projected,fingerprint});prior.postCommitFingerprint=fingerprint;
      }
     }
     for(const entry of state.unresolved)if(entry.kind==='target-changed'&&entry.intentId===input.intentId)entry.resolvedBy=input.requestId;
    }
    state.commitObservations??=[];state.commitObservations.push(observation);
    if(decision.decision!=='allow'&&verified?.result?.status==='succeeded')verified.result.status='mismatch';
   }
   const verification=decision.proposedTransition;
   if(verification?.check){
    if(decision.decision!=='allow'&&verification.check.status==='passed'){verification.check.status='unverified';verification.check.stale=true;verification.findings=[];verification.result.status='mismatch';}
    state.checks.push(verification.check);for(const finding of verification.findings){const index=state.findings.findIndex((f:Dict)=>f.id===finding.id);if(index<0)state.findings.push(finding);else state.findings[index]=finding;}
   }
   if(intent?.operation==='assign-agent'&&decision.decision!=='allow'&&decision.proposedTransition?.result&&['succeeded','failed'].includes(decision.proposedTransition.result.status))decision.proposedTransition.result.status='mismatch';
   if(EXTERNAL_ACTIONS.includes(intent?.operation)&&decision.decision!=='allow'&&decision.proposedTransition?.result&&(decision.proposedTransition.result.status==='succeeded'||decision.ruleIds[0]!=='cooperative.external'))decision.proposedTransition.result.status='mismatch';
   if(decision.decision==='allow'&&input.expectedRevision===state.revision&&['succeeded','failed','cancelled'].includes(decision.proposedTransition?.result?.status))for(const entry of state.unresolved)if(entry.kind==='stale-result'&&entry.intentId===input.intentId&&!entry.resolvedBy){entry.resolvedBy=input.requestId;entry.resolutionEvidence={intentId:input.intentId,resultRef:input.result.messageRef,revision:state.revision};}
   const actualResult=decision.proposedTransition?.result??input.result;
   // Preserve actual statements even when runtime/HEAD changed, without rebinding target.
   if(!same(currentTarget,state.target)){state.targetHistory.push({target:currentTarget,revision:state.revision+1,source:'local-observation'});state.unresolved.push({kind:'target-changed',...(intent?.operation==='commit'?{intentId:input.intentId}:{}),revision:state.revision+1});}
   if(!same(versions,state.versions))state.unresolved.push({kind:'versions-changed',revision:state.revision+1});
   state.results.push({...actualResult,requestId:input.intentId,recordRequestId:input.requestId,actor:input.actor,source:'operator-attested'});
   if(intent&&(['assign-agent','check','review','commit',...EXTERNAL_ACTIONS].includes(intent.operation)?decision.proposedTransition?.result&&['prepared','unknown','mismatch'].includes(intent.status):true)){
    intent.status=actualResult.status;
    if(decision.decision==='allow'&&actualResult.status==='succeeded'&&intent.operation==='assign-agent')state.assignments.push({intentId:intent.requestId,taskId:intent.taskId,agentId:actualResult.data.agentId,status:'active',source:'operator-attested',identityVerified:false});
   }
   else state.unresolved.push({kind:'unmatched-result',requestId:input.intentId,revision:state.revision+1});
  }else if(command==='record'&&input.evidence.kind.startsWith('planner-')){
   if(destinationReview||decision.proposedTransition?.plannerLedger&&(decision.decision==='allow'||decision.proposedTransition.recordUncertainty)){
    if(!destinationReview)state.plannerLedger=decision.proposedTransition.plannerLedger;
    state.records.push({...input.evidence,actor:input.actor,source:'operator-attested',requestId:input.requestId,revision:state.revision+1,scopeVersion:state.scopeVersion,targetVersion:state.targetVersion});
    if(input.evidence.kind==='planner-result'){
     const intent=state.intents.find((i:Dict)=>i.operation==='planner-call'&&i.requestId===input.evidence.data.callRequestId);
     if(intent)intent.status=input.evidence.data.status;
    }
   }
  }else if(command==='record'&&decision.decision==='allow'){
   if(input.evidence.kind==='target-preparation'&&input.evidence.data.type==='transition')state=applyCooperativeTargetTransition({state,decision,messageRef:input.evidence.messageRef});
   if(input.evidence.kind==='target-preparation'&&decision.proposedTransition?.intent){state.targetIntents??=[];state.targetIntents.push(decision.proposedTransition.intent);}
   if(input.evidence.kind==='target-preparation'&&decision.proposedTransition?.checkpoint){state.targetCheckpoints??=[];state.targetCheckpoints.push({...decision.proposedTransition.checkpoint,messageRef:input.evidence.messageRef,source:'operator-attested'});}
   if(input.evidence.kind==='target-preparation'&&decision.proposedTransition?.destination){state.targetDocuments??=[];state.targetDocuments.push({...decision.proposedTransition.destination,messageRef:input.evidence.messageRef});}
   const entry={...input.evidence,actor:input.actor,source:'operator-attested',requestId:input.requestId,revision:state.revision+1,scopeVersion:state.scopeVersion,targetVersion:state.targetVersion};
   if(entry.kind==='scope'){
    if(!Array.isArray(entry.data.paths)||entry.data.paths.some((p:string)=>!absolute(p)||!within(state.target.realpath,p)))throw Error('Scope paths must stay inside workspace');
    state=invalidateAffectedEvidence({state,changedVersions:{scopeVersion:state.scopeVersion+1},affectedTaskIds:entry.data.affectedTaskIds});entry.scopeVersion=state.scopeVersion;state.scopes.push(entry);
    state.unresolved.push({kind:'scope-changed',revision:state.revision+1,scopeVersion:state.scopeVersion,affectedTaskIds:state.tasks.filter((t:Dict)=>t.invalidatedBy?.scopeVersion===state.scopeVersion).map((t:Dict)=>t.id)});
   }
   if(['document','approval'].includes(entry.kind)&&state.tasks.length)state=invalidateAffectedEvidence({state,changedVersions:{[entry.kind+'Version']:entry.revision},affectedTaskIds:entry.data.affectedTaskIds});
   if(decision.proposedTransition?.task){
    const task=decision.proposedTransition.task,index=state.tasks.findIndex((t:Dict)=>t.id===task.id);
    if(index>=0){
     state=invalidateAffectedEvidence({state,changedVersions:{taskVersion:entry.revision},affectedTaskIds:[task.id],renewableBy:approval(state,task.id)?.requestId});
     state.tasks[index]=task;
    }else state.tasks.push(task);
   }
   if(decision.proposedTransition?.finding){const finding=decision.proposedTransition.finding,index=state.findings.findIndex((f:Dict)=>f.id===finding.id);if(index<0)state.findings.push(finding);else state.findings[index]=finding;}
   if(decision.proposedTransition?.assignmentEnd){
    const {intentId,agentId,ended}=decision.proposedTransition.assignmentEnd;
    const assignment=state.assignments.find((a:Dict)=>a.intentId===intentId&&a.agentId===agentId&&a.status==='active');
    Object.assign(assignment,{status:'ended',ended});
   }
   if(decision.proposedTransition?.assignmentDiscard)state=applyAssignmentDiscard({state,transition:decision.proposedTransition.assignmentDiscard});
   if(decision.proposedTransition?.versionTransition)state=applyVersionTransition({state,transition:decision.proposedTransition.versionTransition});
   if(decision.proposedTransition?.unresolvedDisposition)state=applyUnresolvedDisposition({state,disposition:decision.proposedTransition.unresolvedDisposition});
   state.records.push(entry);
   if(decision.proposedTransition?.task)for(const marker of state.unresolved.filter((u:Dict)=>u.kind==='scope-changed'&&!u.resolvedBy&&u.scopeVersion<=state.scopeVersion)){
    const ids=(marker.affectedTaskIds?.length?marker.affectedTaskIds:state.tasks.map((t:Dict)=>t.id)).filter((id:string)=>!completedTask(state,id)),proof:Dict[]=[];let ready=ids.length>0;
    for(const id of ids){
     const task=state.tasks.find((t:Dict)=>t.id===id),approval=state.records.findLast((r:Dict)=>r.kind==='approval'&&(!r.data.affectedTaskIds||r.data.affectedTaskIds.includes(id)));
     if(!task||task.invalidated||task.scopeVersion!==state.scopeVersion||!approval||approval.revision<=marker.revision||approval.scopeVersion!==state.scopeVersion||approval.targetVersion!==state.targetVersion||task.approvalRef!==approval.messageRef||task.approvalVersion!==approval.data.approvalVersion||task.documentVersion!==approval.data.documentVersion){ready=false;break;}
     const documents=approval.data.documents;
     if(!hasExactPlanningKinds(documents,expectedCooperativePlanningKinds(state))){ready=false;break;}
     try{const observed=await readPlanningGit(documents);if(!same(observed.target,currentTarget)||!observed.docsCommit||!same(observed.docsCommit.documents,documents)||documents.some((d:Dict)=>d.commit!==observed.docsCommit!.commit||d.approvalRef!==approval.messageRef||!observed.documents?.some((o:Dict)=>o.path===d.path&&o.gitPath===d.gitPath&&o.observedHash===d.contentHash))||!approvedDocumentsCurrent({state,documents,git:observed}).ok){ready=false;break;}}
     catch{ready=false;break;}
     const scope=state.scopes.find((s:Dict)=>s.scopeVersion===state.scopeVersion), documentPaths=new Set(taskDocumentPaths(state,id));
     if(!scope||task.paths.some((p:string)=>!documentPaths.has(p)&&!scope.data.paths.some((base:string)=>within(base,p)))){ready=false;break;}
     proof.push({taskId:id,taskRef:task.messageRef,approvalRef:approval.messageRef,documents:structuredClone(documents)});
    }
    if(ready){marker.resolvedBy=input.requestId;marker.resolutionEvidence={taskIds:ids,contracts:proof,scopeVersion:state.scopeVersion};}
   }
  }
  // A held request is durable audit, never an executable intent.
  state.revision++;
  const output=result(state,decision,{persisted:true});
  state.requests.push({requestId:input.requestId,requestFingerprint,request:structuredClone({command,input}),decision:output});
  state.audit.push({command,requestId:input.requestId,revision:state.revision,decision:output.decision,ruleIds:output.ruleIds,source:'operator-attested',actor:input.actor,...(input.intentId?{intentId:input.intentId,resolution:state.results.at(-1)?.status}:{}),...(input.operation?{operation:input.operation}:{}),...(delegation?{delegation:structuredClone(delegation)}:{})});
  validateCooperativeState(state,{allowLegacyOperations:false,legacyOperationsFrom:previousOperations});await inspectPath(statePath);await saveDurableState({statePath,state,storage});return output;
 }finally{if(plannerLock){await plannerLock.close();await fs.unlink(path.join(target.gitCommonDir!,'arc','planner.lock'));}if(lock){await lock.close();await fs.unlink(statePath+'.lock');}}
}

type FileIdentity = {dev: number | bigint; ino: number | bigint};

function sameFileIdentity(a:FileIdentity, b:FileIdentity) {
 return a.dev===b.dev&&a.ino===b.ino;
}

function fileIdentity(handle:{fd:number}, stat:FileIdentity) {
 return process.platform==='win32'?fstatIdentity(handle.fd):stat;
}

async function namedFileIdentity(filename:string) {
 if(process.platform!=='win32')return fs.lstat(filename);
 const handle=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
 try{return fstatIdentity(handle.fd);}
 finally{await handle.close();}
}

async function readPlannerArtifacts(state:Dict,newRecord:Dict|undefined){
 const entries=(state.plannerLedger?.stages??[]).flatMap((s:Dict)=>(s.artifacts??[]).map((a:Dict)=>({...a,stageId:s.id})));
 if(newRecord)entries.push({...newRecord.data,ref:newRecord.messageRef});
 return Promise.all(entries.map(async (artifact:Dict)=>{
  try{
   if(!absolute(artifact.path)||!within(state.target.realpath,artifact.path))throw Error('Artifact path escapes workspace');
   await inspectPath(artifact.path);const handle=await openNoFollow(artifact.path,constants.O_RDONLY|constants.O_NONBLOCK);let bytes;
   try{const before=await handle.stat();if(!before.isFile())throw Error('Artifact must be a regular file');bytes=await handle.readFile() as Buffer;const after=await handle.stat(),named=await namedFileIdentity(artifact.path);if(!sameFileIdentity(fileIdentity(handle,before),fileIdentity(handle,after))||before.size!==after.size||before.mtimeMs!==after.mtimeMs||!sameFileIdentity(fileIdentity(handle,after),named))throw Error('Artifact changed while reading');}finally{await handle.close();}
   await inspectPath(artifact.path);if(!within(state.target.realpath,await fs.realpath(artifact.path)))throw Error('Artifact realpath escapes workspace');
   const hash='sha256:'+createHash('sha256').update(bytes).digest('hex');
   if(artifact.hash&&artifact.hash!==hash||artifact.contentHash&&artifact.contentHash!==hash)throw Error('Artifact hash mismatch');
   return {...artifact,hash,verification:{status:'verified',source:'local-bytes'}};
  }catch(error){return {...artifact,verification:{status:'unverified',source:'local-bytes'},error:(error as Error).message};}
 }));
}
async function readPlannerHistory(state:Dict,statePath:string,documentPath:string){
 const plannerHistory:Dict[]=[];
 try{
  const root=path.dirname(path.dirname(statePath));await inspectPath(root,{directory:true});
  for(const entry of await fs.readdir(root,{withFileTypes:true})){
   if(entry.name===state.workflowId)continue;
   if(!entry.isDirectory()||entry.isSymbolicLink())throw Error('Unsafe workflow history path');
   const filename=path.join(root,entry.name,'state.json');await inspectPath(filename);const other=validateCooperativeState(JSON.parse(await fs.readFile(filename,'utf8')));
   if(!sameCheckout(state.target,other.target))continue;
   if(!other.plannerLedger&&other.documents.some((d:Dict)=>d.path===documentPath||d.data?.path===documentPath))throw Error('Existing document history has no Planner ledger');
   for(const stage of other.plannerLedger?.stages??[])plannerHistory.push({workflowId:other.workflowId,stage});
  }
  return {plannerHistory};
 }catch(error){return {plannerHistory,plannerHistoryError:(error as Error).message};}
}
