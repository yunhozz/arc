import {openNoFollow, fstatIdentity} from './host-native.mjs';
// Cooperative workflow state, request, evidence and record JSON; schema validation checks each field before use.
type JsonInput=any;
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnGitSync} from './local-cli.mjs';
import {fingerprintRequest} from './store.mjs';
import {absolute,within,inspectPath} from './scope.mjs';
import {legacyCooperativeRoleDenial,sameCooperativeVersions} from './cooperative-schema.mjs';
import {canonicalCooperativeRole} from './operations.mjs';
import {approvedDocumentPaths,completedTask,taskDocumentPaths} from './assignment.mjs';
import {EXTERNAL_ACTIONS} from './external.mjs';
import type {GitRunner} from './git-evidence.mjs';
const same=(a:JsonInput,b:JsonInput)=>JSON.stringify(a)===JSON.stringify(b);
const text=(v:JsonInput)=>typeof v==='string'&&v.length>0;
const hash=(v:JsonInput)=>typeof v==='string'&&/^sha256:[a-f0-9]{64}$/.test(v);
const list=(v:JsonInput)=>Array.isArray(v)&&v.every(text)&&new Set(v).size===v.length;
const fields=(v:JsonInput,keys:JsonInput)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const base=(state:JsonInput)=>({expectedRevision:state?.revision??0,coverage:{enforcement:'cooperative',provenance:'operator-attested',nativeVerified:false},requiredEvidence:[],nextActions:[],proposedTransition:null});
const hold=(state:JsonInput,id:JsonInput,reason:JsonInput)=>({...base(state),decision:'hold',ruleIds:['cooperative.'+id],reason});
const allow=(state:JsonInput,transition:JsonInput)=>({...base(state),decision:'allow',ruleIds:['cooperative.verification'],proposedTransition:transition});
const current=(state:JsonInput,scope:JsonInput,taskId:JsonInput,changes:JsonInput)=>scope==='final'?changes?.final:changes?.tasks?.[taskId];

const versionSnapshot=({policy,runtime,policyHash,runtimeHash}:{policy:JsonInput;runtime:JsonInput;policyHash:JsonInput;runtimeHash:JsonInput})=>({policy,runtime,policyHash,runtimeHash});
export function describeVersionChange({state,versions}:{state:JsonInput;versions:JsonInput}){
 const from=versionSnapshot(state.versions),to=versionSnapshot(versions??{}),blockers:JsonInput[]=[],nextActions=new Set();
 const add=(code:JsonInput,ids:JsonInput,...actions:JsonInput[])=>{
  blockers.push({code,ids:[...new Set(ids)]});
  for(const action of actions)nextActions.add(action);
 };
 if(from.policy!==to.policy||from.runtime!==to.runtime)add('incompatible-version',[],'start-new-workflow');
 const unresolved=state.intents.filter((intent:JsonInput)=>['prepared','unknown','mismatch'].includes(intent.status));
 const intentIds=(matches:JsonInput)=>unresolved.filter((intent:JsonInput)=>matches(intent.operation)).map((intent:JsonInput)=>intent.requestId);
 const transitioned=new Set(state.targetTransitions?.map((transition:JsonInput)=>transition.intentId));
 const planning=[
  ...(state.plannerLedger?.stages??[]).filter((stage:JsonInput)=>stage.pending||stage.calls.some((call:JsonInput)=>['reserved','unknown'].includes(call.status))).map((stage:JsonInput)=>stage.id),
  ...intentIds((operation:JsonInput)=>operation==='planner-call'),
  ...(state.targetIntents??[]).filter((intent:JsonInput)=>!transitioned.has(intent.id)).map((intent:JsonInput)=>intent.id),
 ];
 if(planning.length)add('planning-incomplete',planning,'start-new-workflow');
 const commits=intentIds((operation:JsonInput)=>operation==='commit');
 if(commits.length)add('unresolved-commit',commits,'record-unexecuted-commit-failed','resolve-with-previous-version');
 const external=intentIds((operation:JsonInput)=>EXTERNAL_ACTIONS.includes(operation));
 if(external.length)add('unresolved-external',external,'resolve-with-previous-version');
 const rest=intentIds((operation:JsonInput)=>!['planner-call','commit','assign-agent','check','review',...EXTERNAL_ACTIONS].includes(operation));
 if(rest.length)add('unresolved-intent',rest,'resolve-with-previous-version');
 return {versionChange:{from,to,blockers},nextActions:blockers.length?[...nextActions]:['record-version-transition']};
}

export function evaluateVersionTransition({state,request,versions}:{state:JsonInput;request:JsonInput;versions:JsonInput}){
 const blocked=(reason:JsonInput)=>hold(state,'version-transition',reason);
 if(request.expectedRevision!==state.revision)return hold(state,'revision','Stale revision');
 if(request.actor.role!=='orchestrator')return blocked('Orchestrator records the version transition');
 if(sameCooperativeVersions(state.versions,versions))return blocked('No version change to record');
 const {data,messageRef}=request.evidence;
 if(!sameCooperativeVersions(data.from,state.versions)||!sameCooperativeVersions(data.to,versions))return blocked('Exact recorded and observed versions required');
 if(state.versionHistory?.some((entry:JsonInput)=>entry.approvalRef===data.approvalRef))return blocked('A new user approval is required for each version transition');
 const description=describeVersionChange({state,versions}),{from,to,blockers}=description.versionChange;
 if(blockers.length)return {...blocked('Resolve the version transition blockers first'),...description};
 const versionTransition={from,to,requestId:request.requestId,messageRef,approvalRef:data.approvalRef,revision:state.revision+1,source:'operator-attested'};
 return {...base(state),decision:'allow',ruleIds:['cooperative.version-transition'],proposedTransition:{versionTransition}};
}

/** The index and deletion rows change when the same bytes are staged, so the task fingerprint omits both. */
export function taskFingerprint(snapshot:JsonInput){
 const {index,rows,...rest}=snapshot;
 return fingerprintRequest({...rest,rows:rows.filter((row:JsonInput)=>!row.deleted)});
}

export function applyVersionTransition({state,transition}:{state:JsonInput;transition:JsonInput}){
 const next=structuredClone(state),{requestId}=transition;
 next.versions=versionSnapshot(transition.to);
 next.versionHistory??=[];
 next.versionHistory.push(structuredClone(transition));
 for(const entry of next.unresolved)if(entry.kind==='versions-changed'&&!entry.resolvedBy)entry.resolvedBy=requestId;
 const uncommitted=new Set(next.tasks.filter((task:JsonInput)=>task.status!=='committed').map((task:JsonInput)=>task.id));
 for(const task of next.tasks)if(task.status==='accepted')task.status='pending';
 const stale=(entry:JsonInput)=>{
  entry.stale=true;
  entry.invalidatedBy={versionTransition:requestId};
 };
 for(const check of next.checks)if(check.scope==='final'||uncommitted.has(check.taskId))stale(check);
 for(const acceptance of next.acceptances)if(uncommitted.has(acceptance.taskId))stale(acceptance);
 for(const intent of next.intents)if(intent.operation==='check'&&(intent.scope==='final'||uncommitted.has(intent.taskId))||intent.operation==='review'&&intent.scope==='final')intent.stale=true;
 for(const commit of next.commits??[]){
  const latest=commit.snapshotConnections?.at(-1)?.snapshot??commit.snapshot;
  if(!latest||fingerprintRequest(latest)!==commit.postCommitFingerprint)continue;
  const fingerprint=taskFingerprint(latest);
  commit.snapshotConnections??=[];
  commit.snapshotConnections.push({commit:commit.commit,requestId,snapshot:structuredClone(latest),fingerprint});
  commit.postCommitFingerprint=fingerprint;
 }
 return next;
}

export const approval=(state:JsonInput,taskId:JsonInput)=>state.records.filter((r:JsonInput)=>r.kind==='approval'&&(!r.data.affectedTaskIds||r.data.affectedTaskIds.includes(taskId))).at(-1);
function authorized(state:JsonInput,task:JsonInput){
 const a=approval(state,task?.id);
 return task&&!task.invalidated&&a&&a.source==='operator-attested'&&a.targetVersion===state.targetVersion&&task.scopeVersion===a.scopeVersion&&task.targetVersion===state.targetVersion&&task.approvalRef===a.messageRef&&task.approvalVersion===a.data.approvalVersion&&task.documentVersion===a.data.documentVersion;
}
const FINAL_SCOPES=['initial','recheck','staged'];
const findingOrigin=(scope:JsonInput,operation:JsonInput)=>scope!=='final'?'check':operation==='review'?'final-review':'final-test';
const finalReviewBegun=(state:JsonInput)=>state.intents.some((i:JsonInput)=>i.operation==='review'&&i.scope==='final'&&!i.stale);
const finalReviewBegunReason='The final review has begun; correct final Reviewer findings through Implementer and a final Reviewer recheck';
const pendingFollowUps=(state:JsonInput)=>state.tasks.filter((task:JsonInput)=>task.followUp&&task.status==='pending'&&!task.invalidated);
function stagedCheckReason(state:JsonInput,a:JsonInput){
 const pending=pendingFollowUps(state);
 if(a.findingIds!==undefined)return 'A staged check takes no findingIds; it confirms closed findings after staging';
 if(pending.length!==1)return `A staged check needs exactly one pending follow-up task; pending: ${pending.map((task:JsonInput)=>task.id).join(', ')||'none'}`;
 const open=state.findings.filter((finding:JsonInput)=>finding.scope==='final'&&finding.status!=='closed').map((finding:JsonInput)=>finding.id);
 return open.length?`A staged check needs every final finding closed; not closed: ${open.join(', ')}`:null;
}
function descriptorValid(state:JsonInput,d:JsonInput,operation:JsonInput,scope:JsonInput){
 if(operation==='check'&&scope==='final')return fields(d,['kind','finalScope'])&&d.kind==='final-test'&&FINAL_SCOPES.includes(d.finalScope);
 if(operation==='review')return fields(d,['kind','paths'])&&d.kind==='source-review'&&list(d.paths)&&d.paths.length>0&&d.paths.every((p:JsonInput)=>absolute(p)&&within(state.target.realpath,p));
 return fields(d,['executable','args','cwd','env','outputs'])&&absolute(d.executable)&&Array.isArray(d.args)&&d.args.every((v:JsonInput)=>typeof v==='string')&&absolute(d.cwd)&&within(state.target.realpath,d.cwd)&&fields(d.env,Object.keys(d.env??{}))&&Object.values(d.env).every(v=>typeof v==='string')&&Array.isArray(d.outputs)&&d.outputs.every((p:JsonInput)=>absolute(p)&&within(state.target.realpath,p));
}
const assignedImplementer=(state:JsonInput,id:JsonInput,taskId:JsonInput)=>state.assignments.some((a:JsonInput)=>a.agentId===id&&a.taskId===taskId&&a.status==='active');
function independenceReason(state:JsonInput,actor:JsonInput,taskId:JsonInput){
 if(!fields(actor,['id','role'])||!text(actor.id))return 'Verification actor must be {id, role} with a non-empty id';
 if(state.assignments.some((a:JsonInput)=>a.agentId===actor.id))return `Verification actor ${actor.id} is an assigned agent; use an independent ${actor.role}`;
 const conflicts=(entry:JsonInput)=>entry.verificationActor?.id===actor.id&&(canonicalCooperativeRole(entry.verificationActor.role)!==actor.role||actor.role==='tester'&&entry.taskId!==taskId);
 if((state.intents??[]).some(conflicts)||(state.checks??[]).some(conflicts))return `Verification actor ${actor.id} was already used with another role or, as a Tester, for another task; use a fresh ${actor.role}`;
 return null;
}
function independent(state:JsonInput,actor:JsonInput,taskId:JsonInput){
 return independenceReason(state,actor,taskId)===null;
}
export function affectedClosure(state:JsonInput,affectedTaskIds:JsonInput){
 const ids=new Set(affectedTaskIds??state.tasks.map((t:JsonInput)=>t.id));
 let changed=true;while(changed){changed=false;for(const t of state.tasks)if(!ids.has(t.id)&&t.dependencies?.some((id:JsonInput)=>ids.has(id))){ids.add(t.id);changed=true;}}
 return ids;
}
export function evaluateCommittedImpact({state,affectedTaskIds}:{state:JsonInput;affectedTaskIds:JsonInput}){
 const ids=affectedClosure(state,affectedTaskIds),committed=new Set(state.commits.map((c:JsonInput)=>c.taskId));
 const impacted=state.tasks.filter((t:JsonInput)=>ids.has(t.id)&&(t.status==='committed'||committed.has(t.id))).map((t:JsonInput)=>t.id);
 return impacted.length?hold(state,'task-stale','Committed tasks cannot be affected; list affectedTaskIds explicitly and add a new task: '+impacted.join(', ')):null;
}
export function evaluateRevisionImpact({state,data}:{state:JsonInput;data:JsonInput}){
 if(!state.tasks.length)return null;
 const affected=new Set(data.affectedTaskIds),closure=affectedClosure(state,data.affectedTaskIds);
 const missing=state.tasks.filter((task:JsonInput)=>closure.has(task.id)&&!affected.has(task.id)&&!completedTask(state,task.id));
 if(missing.length)return hold(state,'task-stale','affectedTaskIds must include dependent tasks: '+missing.map((task:JsonInput)=>task.id).join(', '));
 if(state.intents.some((intent:JsonInput)=>intent.operation==='commit'&&['prepared','unknown','mismatch'].includes(intent.status))){
  return hold(state,'unresolved','Record the unresolved commit result before a document revision');
 }
 const revisedPaths=data.documentRevision.documents.map((revision:JsonInput)=>data.documents.find((doc:JsonInput)=>doc?.gitPath===revision.gitPath)?.path).filter(absolute);
 const owners=state.tasks.filter((task:JsonInput)=>task.status==='accepted'&&!affected.has(task.id)&&
  revisedPaths.some((path:JsonInput)=>task.paths.some((base:JsonInput)=>within(base,path))));
 if(owners.length)return hold(state,'task-stale','Accepted tasks that own a revised document must be affected or committed first: '+owners.map((task:JsonInput)=>task.id).join(', '));
 return null;
}
/** Invalidate only the affected dependency closure; preserve all historical evidence. */
export function invalidateAffectedEvidence({state,changedVersions={},affectedTaskIds,renewableBy}:{state:JsonInput;changedVersions?:JsonInput;affectedTaskIds:JsonInput;renewableBy?:JsonInput}={} as {state:JsonInput;changedVersions?:JsonInput;affectedTaskIds:JsonInput;renewableBy?:JsonInput}){
 const next=structuredClone(state),ids=affectedClosure(state,affectedTaskIds);
 const directIds=affectedTaskIds===undefined?ids:new Set(affectedTaskIds);
 for(const t of next.tasks)if(ids.has(t.id)){
  if(renewableBy!==undefined&&!directIds.has(t.id)){
   t.renewableBy=renewableBy;
   t.renewalFloor=t.renewalFloor??(t.invalidated?t.invalidatedAt:0);
  }else{
   delete t.renewableBy;
   delete t.renewalFloor;
  }
  t.invalidated=true;t.status='held';t.invalidatedBy=structuredClone(changedVersions);t.invalidatedAt=state.revision+1;
 }
 for(const key of ['checks','acceptances'])for(const entry of next[key]??[])if(entry.scope==='final'||ids.has(entry.taskId)){entry.stale=true;entry.invalidatedBy=structuredClone(changedVersions);}
 for(const intent of next.intents??[])if(['check','review'].includes(intent.operation)&&(intent.scope==='final'||ids.has(intent.taskId)))intent.stale=true;
 // Old approval statements remain immutable; no change creates renewed authority.
 if(Number.isSafeInteger(changedVersions.scopeVersion))next.scopeVersion=changedVersions.scopeVersion;
 return next;
}
function record({state,request,evidence}:{state:JsonInput;request:JsonInput;evidence:JsonInput}){
 const entry=request.evidence,d=entry?.data;
 if(!entry||!text(entry.messageRef)||!d)return hold(state,'verification-record','Structured evidence required');
 if(entry.kind==='acceptance-evidence'&&d.kind==='task'){
  const t=d.task,previous=state.tasks.find((task:JsonInput)=>task.id===t?.id),a=approval(state,t?.id);
  const minimumRevision=previous?.renewableBy!==undefined&&previous.renewableBy===a?.requestId?previous.renewalFloor:previous?.invalidatedAt;
  if(previous?.invalidated&&(!a||!Number.isSafeInteger(a.revision)||a.revision<minimumRevision||a.scopeVersion!==state.scopeVersion))return hold(state,'task-approval-stale','Invalidated task requires a renewed approval statement');
  if(![t?.approvalVersion,t?.documentVersion].every(v=>Number.isSafeInteger(v)&&v>0))return hold(state,'task-contract','approvalVersion and documentVersion must be positive integers');
  const missingChecks=t?.followUp===undefined&&Array.isArray(t?.requiredChecks)&&t.requiredChecks.length===0;
  if(!fields(t,['id','paths','criteria','requiredChecks','dependencies','approvalRef','approvalVersion','documentVersion','scopeVersion','targetVersion','status','followUp'])||!text(t.id)||!list(t.paths)||!t.paths.length||!t.paths.every((p:JsonInput)=>absolute(p)&&within(state.target.realpath,p))||!list(t.criteria)||!t.criteria.length||!list(t.dependencies)||t.dependencies.includes(t.id)||t.dependencies.some((id:JsonInput)=>!state.tasks.some((task:JsonInput)=>task.id===id))||!Array.isArray(t.requiredChecks)||missingChecks||!t.requiredChecks.every((c:JsonInput)=>descriptorValid(state,c,'check','task'))||!['pending',undefined].includes(t.status)||state.tasks.some((task:JsonInput)=>task.id===t.id&&['accepted','committed'].includes(task.status))||!authorized(state,t)){
   const reason=missingChecks
    ?'A task without followUp requires requiredChecks; register a correction of final findings as a follow-up task with followUp: {findingIds}'
    :'Current approval and explicit pending task contract required';
   return hold(state,'task-contract',reason);
  }
  const missing=(a?.data.documents??[]).filter((d:JsonInput)=>!t.paths.some((base:JsonInput)=>within(base,d.path)));
  if(missing.length)return hold(state,'task-contract','Task paths must include every approved planning document: '+missing.map((d:JsonInput)=>d.gitPath).sort().join(', '));
  if(t.followUp!==undefined){
   if(!fields(t.followUp,['findingIds'])||!list(t.followUp.findingIds)||!t.followUp.findingIds.length)return hold(state,'task-contract','followUp must be {findingIds} with at least one unique finding ID');
   const reasons=[];
   if(t.requiredChecks.length)reasons.push('A follow-up task requires requiredChecks: []; the final recheck of its findings replaces task Tester checks');
   const uncommitted=state.tasks.filter((task:JsonInput)=>task.id!==t.id&&!task.followUp&&task.status!=='committed');
   if(uncommitted.length)reasons.push('Commit every plan task before registering a follow-up task; not committed: '+uncommitted.map((task:JsonInput)=>task.id).join(', '));
   t.followUp.findingIds.forEach((id:JsonInput)=>{
    const finding=state.findings.find((f:JsonInput)=>f.id===id);
    if(!finding)reasons.push(`Unknown finding ${id}`);
    else if(finding.scope!=='final'||!['final-test','final-review'].includes(finding.origin))reasons.push(`Finding ${id} is not a final-test or final-review finding; record the final check or review and open the finding from it`);
    else if(finding.status==='closed')reasons.push(`Finding ${id} is already closed`);
    else{
     const owner=state.tasks.find((task:JsonInput)=>task.id!==t.id&&task.followUp?.findingIds.includes(id));
     if(owner)reasons.push(`Finding ${id} already belongs to follow-up task ${owner.id}`);
    }
   });
   const origins=new Set(state.findings.filter((f:JsonInput)=>t.followUp.findingIds.includes(f.id)&&['final-test','final-review'].includes(f.origin)).map((f:JsonInput)=>f.origin));
   if(origins.size>1)reasons.push('A follow-up task takes findings of one origin; separate final-test and final-review findings');
   if(reasons.length)return hold(state,'task-contract',reasons.join('; '));
  }
  return allow(state,{task:{...structuredClone(t),status:'pending',source:'operator-attested',messageRef:entry.messageRef}});
 }
 if(entry.kind!=='finding')return hold(state,'unsupported','Check and review outcomes require durable intent/result');
 if(d.action==='open'){
  const check=state.checks.find((c:JsonInput)=>c.id===d.checkId&&!c.stale);
  if(!fields(d,['action','id','checkId','message'])||!text(d.id)||!text(d.message)||state.findings.some((f:JsonInput)=>f.id===d.id)||!check)return hold(state,'finding','Finding must link an existing check or review');
  const origin=findingOrigin(check.scope,check.operation);
  if(origin==='final-test'&&finalReviewBegun(state))return hold(state,'verification-final-test',finalReviewBegunReason);
  return allow(state,{finding:{id:d.id,checkId:check.id,scope:check.scope,taskId:check.taskId,origin,status:'open',message:d.message,messageRef:entry.messageRef,source:'operator-attested'}});
 }
 const finding=state.findings.find((f:JsonInput)=>f.id===d.id);
 const owner=state.tasks.find((t:JsonInput)=>t.followUp?.findingIds.includes(finding?.id));
 const affected=owner?[owner.id]:finding?.scope==='final'?state.tasks.map((t:JsonInput)=>t.id):[finding?.taskId];
 if(!fields(d,['action','id','actor','changeFingerprint'])||d.action!=='resolve'||!finding||finding.status==='closed'||!fields(d.actor,['id','role'])||d.actor.role!=='implementer'||!affected.some((id:JsonInput)=>assignedImplementer(state,d.actor.id,id))||!hash(d.changeFingerprint)||d.changeFingerprint!==current(state,finding.scope,finding.taskId,evidence?.changes))return hold(state,'finding-resolution','Assigned Implementer correction at the current fingerprint required');
 return allow(state,{finding:{...finding,status:'resolved',resolutionRef:entry.messageRef,resolutionActor:structuredClone(d.actor),changeFingerprint:d.changeFingerprint}});
}
/** Pure cooperative gate: verifies recorded consistency, never identity or semantic sufficiency. */
export function evaluateCooperativeVerification({state,request,evidence}:{state:JsonInput;request:JsonInput;evidence:JsonInput}={} as {state:JsonInput;request:JsonInput;evidence:JsonInput}){
 const denial=legacyCooperativeRoleDenial(request);
 if(denial)return {...base(state),...denial};
 if(state?.mode!=='plan')return hold(state,'unsupported','Only the plan path is supported');
 if(!request||request.expectedRevision!==state.revision){
  const revision=request?.operation==='verification-result'?state.revision+1:state.revision;
  return hold(state,'revision',`Stale verification request; resend with expectedRevision ${revision}`);
 }
 if(request.actor?.role!=='orchestrator'){
  const reason=request.actor?.role===undefined
   ?'actor.role is missing, set actor.role to "orchestrator"'
   :'actor.role must be "orchestrator"';
  return hold(state,'verification-actor',`Orchestrator statement required; ${reason}`);
 }
 if(request.operation==='verification-record')return record({state,request,evidence});
 if(request.operation==='verification-result')return outcome({state,request,evidence});
 if(!['check','review'].includes(request.operation))return hold(state,'unsupported','Unsupported verification operation');
 const a=request.arguments,t=state.tasks.find((t:JsonInput)=>t.id===request.taskId);
 if(!fields(a,['scope','actor','descriptor','changeFingerprint','findingIds'])||!['task','final'].includes(a.scope)||!hash(a.changeFingerprint)||a.changeFingerprint!==current(state,a.scope,request.taskId,evidence?.changes)||!(request.operation==='check'&&a.scope==='final')&&!descriptorValid(state,a.descriptor,request.operation,a.scope))return hold(state,'verification-fingerprint','Exact scope descriptor and current fingerprint required');
 if(a.scope==='task'&&t?.followUp)return hold(state,'verification-follow-up','A follow-up task has no task Tester check; recheck its findings with the role that found them');
 if(a.scope==='task'&&(!authorized(state,t)||t.status==='held'||request.operation==='review'||!t.requiredChecks.some((d:JsonInput)=>same(d,a.descriptor))))return hold(state,'verification-task','Current task approval and exact assigned check required; Reviewer is final only');
 const origin=findingOrigin('final',request.operation);
 const finalCorrection=a.scope==='final'&&Array.isArray(a.findingIds)&&state.findings.some((f:JsonInput)=>f.origin===origin&&f.status==='resolved'&&a.findingIds?.includes(f.id));
 const staged=request.operation==='check'&&a.scope==='final'&&a.descriptor?.finalScope==='staged';
 if(a.scope==='final'){
  if(request.operation==='check'){
   if(request.taskId!==undefined)return hold(state,'verification-final','Final-mode Tester check takes no taskId');
   if(!descriptorValid(state,a.descriptor,request.operation,a.scope))return hold(state,'verification-final','Final-mode Tester check requires descriptor {kind: "final-test", finalScope: "initial" or "recheck"}');
   const reason=staged?stagedCheckReason(state,a):null;
   if(reason)return hold(state,'verification-final-staged',reason);
   const ids=a.findingIds;
   const valid=staged||(a.descriptor.finalScope==='initial'
    ?ids===undefined||Array.isArray(ids)&&ids.length===0
    :list(ids)&&ids.length>0&&ids.every((id:JsonInput)=>state.findings.some((f:JsonInput)=>f.id===id&&f.origin==='final-test'&&f.status==='resolved')));
   if(!valid)return hold(state,'verification-final','finalScope recheck requires findingIds of resolved final-test findings; initial takes no findingIds');
   if(!staged&&finalReviewBegun(state))return hold(state,'verification-final-test',finalReviewBegunReason);
  }else if(request.taskId!==undefined)return hold(state,'verification-final','Final review takes no taskId');
  if(request.operation==='review'&&!finalCorrection){
   const findings=state.findings.filter((f:JsonInput)=>f.origin==='final-test'&&f.status!=='closed').map((f:JsonInput)=>f.id);
   const checks=state.intents.filter((i:JsonInput)=>i.operation==='check'&&i.scope==='final'&&!i.stale&&['prepared','unknown','mismatch'].includes(i.status)).map((i:JsonInput)=>i.requestId);
   if(findings.length||checks.length)return hold(state,'verification-final-test',`Initial final review requires concluded final-mode Tester work; open findings: ${findings.join(', ')||'none'}; unrecorded checks: ${checks.join(', ')||'none'}`);
  }
  const unaccepted=state.tasks.filter((t:JsonInput)=>!authorized(state,t)||!(['accepted','committed'].includes(t.status)||(finalCorrection||staged)&&t.followUp&&t.status==='pending'));
  if(!state.tasks.length||unaccepted.length){
   const reason='Final review follows accepted tasks and required task checks';
   return hold(state,'verification-final',unaccepted.length?`${reason}; not accepted: ${unaccepted.map((task:JsonInput)=>task.id).join(', ')}`:reason);
  }
 }
 if(a.scope==='final'&&!finalCorrection&&!staged&&state.tasks.some((task:JsonInput)=>task.requiredChecks.some((descriptor:JsonInput)=>!state.checks.some((c:JsonInput)=>c.scope==='task'&&c.taskId===task.id&&c.operation==='check'&&!c.stale&&c.status==='passed'&&c.verdict==='proven'&&text(c.resultRef)&&canonicalCooperativeRole(c.verificationActor?.role)==='tester'&&same(c.descriptor,descriptor)&&(c.changeFingerprint===evidence.changes?.tasks?.[task.id]||task.status==='committed'&&state.commits?.some((commit:JsonInput)=>commit.taskId===task.id&&commit.observationSource==='local-git'&&commit.fingerprint===c.changeFingerprint&&commit.postCommitFingerprint===evidence.changes?.tasks?.[task.id]))))))return hold(state,'verification-final-checks','Initial final review requires current task Tester evidence');
 const expected=request.operation==='review'?'reviewer':'tester';
 if(a.actor?.role!==expected)return hold(state,'verification-independence',`Verification actor role must be ${expected} for ${request.operation}; final findings use a followUp task and a recheck by the role that found them`);
 if(a.actor.id===request.actor.id)return hold(state,'verification-independence','The verification actor must differ from the Orchestrator actor');
 const reason=independenceReason(state,a.actor,request.taskId);
 if(reason)return hold(state,'verification-independence',reason);
 const findings=state.findings.filter((f:JsonInput)=>f.status!=='closed'&&(a.scope==='final'||f.scope==='task'&&f.taskId===request.taskId));
 if(a.findingIds!==undefined&&(!list(a.findingIds)||a.findingIds.some((id:JsonInput)=>!findings.some((f:JsonInput)=>f.id===id))))return hold(state,'finding-recheck','Unknown finding recheck');
 if(findings.some((f:JsonInput)=>f.status!=='resolved'||!text(f.resolutionRef)||f.resolutionActor?.role!=='implementer'||f.changeFingerprint!==a.changeFingerprint||!a.findingIds?.includes(f.id)||f.origin!==findingOrigin(a.scope,request.operation)))return hold(state,'finding-recheck','Implementer resolution and a recheck by the role that found the finding required');
 const active=state.intents.find((i:JsonInput)=>['check','review'].includes(i.operation)&&['prepared','unknown','mismatch'].includes(i.status)&&i.scope===a.scope&&i.taskId===request.taskId&&same(i.descriptor,a.descriptor)&&!i.stale);
 if(active)return hold(state,'verification-active',`Reconcile the existing verification intent ${active.requestId} (status ${active.status}) with result or reconcile before preparing another`);
 const intent={requestId:request.requestId,operation:request.operation,status:'prepared',scope:a.scope,taskId:request.taskId,verificationActor:structuredClone(a.actor),descriptor:structuredClone(a.descriptor),changeFingerprint:a.changeFingerprint,findingIds:[...(a.findingIds??[])],scopeVersion:state.scopeVersion,targetVersion:state.targetVersion,versions:structuredClone(state.versions),target:structuredClone(state.target),approval:structuredClone(approval(state,request.taskId)),taskFingerprint:fingerprintRequest(a.scope==='final'?state.tasks:t),fingerprint:fingerprintRequest(request),source:'operator-attested'};
 return allow(state,{intent});
}
function outcome({state,request,evidence}:{state:JsonInput;request:JsonInput;evidence:JsonInput}){
 const intent=state.intents.find((i:JsonInput)=>i.requestId===request.intentId),r=request.result,d=r?.data;
 if(!intent||!['check','review'].includes(intent.operation)||!['prepared','unknown','mismatch'].includes(intent.status))return hold(state,'verification-intent','Matching unresolved verification intent required');
 const storedActor=intent.verificationActor;
 const role=canonicalCooperativeRole(storedActor?.role);
 const verificationActor=role===storedActor?.role?storedActor:{...storedActor,role};
 const matches=r&&text(r.messageRef)&&fields(d,['actor','descriptor','scope','taskId','changeFingerprint','verdict'])&&['proven','unmet','unverified'].includes(d.verdict)&&same(d.actor,verificationActor)&&same(d.descriptor,intent.descriptor)&&d.scope===intent.scope&&d.taskId===intent.taskId&&d.changeFingerprint===intent.changeFingerprint;
 if(matches&&r.status==='cancelled'&&d.verdict==='unverified'&&text(r.notExecutedEvidence?.messageRef))return allow(state,{result:{...structuredClone(r),source:'operator-attested'}});
 const valid=matches&&['succeeded','failed','unknown','mismatch'].includes(r.status);
 const fresh=!intent.stale&&intent.changeFingerprint===current(state,intent.scope,intent.taskId,evidence?.changes)&&(intent.scope==='task'||intent.scopeVersion===state.scopeVersion)&&intent.targetVersion===state.targetVersion&&same(intent.target,state.target)&&same(intent.versions,state.versions)&&independent(state,verificationActor,intent.taskId)&&same(intent.approval,approval(state,intent.taskId))&&intent.taskFingerprint===fingerprintRequest(intent.scope==='final'?state.tasks:state.tasks.find((t:JsonInput)=>t.id===intent.taskId));
 const status=!valid?'mismatch':r.status;
 const contentHash=current(state,intent.scope,intent.taskId,evidence?.changes?.content);
 const content=contentHash===undefined?{}:{contentFingerprint:contentHash};
 const check={id:intent.requestId,operation:intent.operation,scope:intent.scope,taskId:intent.taskId,descriptor:structuredClone(intent.descriptor),verificationActor:structuredClone(verificationActor),changeFingerprint:intent.changeFingerprint,resultRef:r?.messageRef,verdict:valid?d.verdict:'unverified',status:fresh&&status==='succeeded'&&d.verdict==='proven'?'passed':status==='failed'||d?.verdict==='unmet'?'failed':'unverified',stale:!fresh,source:'operator-attested',...content};
 const findings=[];
 if(check.status==='failed'){
  // The same result can be recorded again after unknown or mismatch, so the origin does not depend on the present finding status.
  const id=intent.requestId+':failure',staged=intent.descriptor?.finalScope==='staged';
  const [followUp]=staged?pendingFollowUps(state):[];
  const own=state.findings.filter((f:JsonInput)=>followUp?.followUp.findingIds.includes(f.id));
  const origin=own[0]?.origin??(staged&&finalReviewBegun(state)?'final-review':findingOrigin(intent.scope,intent.operation));
  const resolved=staged&&state.findings.some((f:JsonInput)=>f.id===id&&f.status==='resolved');
  if(!resolved)findings.push({id,checkId:check.id,scope:intent.scope,taskId:intent.taskId,origin,status:'open',source:'operator-attested',messageRef:r.messageRef});
  for(const f of own)if(f.status==='closed'&&f.id!==id)findings.push({...f,status:'open'});
 }
 if(check.status==='passed')for(const id of intent.findingIds){
  const f=state.findings.find((f:JsonInput)=>f.id===id);
  if(!f||f.changeFingerprint!==intent.changeFingerprint)return hold(state,'finding-recheck','Finding changed after prepare');
  if(f.status==='closed')continue;
  if(f.status!=='resolved')return hold(state,'finding-recheck','Finding changed after prepare');
  findings.push({...f,status:'closed',recheckRef:r.messageRef,recheckActor:structuredClone(d.actor),...content});
 }
 const transition={result:{...structuredClone(r),status,source:'operator-attested'},check,findings};
 return check.status==='passed'?allow(state,transition):{...hold(state,'verification-'+status,'Recorded outcome does not establish passing current evidence'),proposedTransition:transition};
}
function defaultRunner({cwd,args}:{cwd:string;args:string[]}){
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_OPTIONAL_LOCKS:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'});
 return spawnGitSync(['--no-pager','--literal-pathspecs','-c','core.fsmonitor=false',...args],{cwd,env,encoding:'buffer',timeout:10000,maxBuffer:16*1024*1024});
}
/** Read tracked/untracked regular bytes, deletions and modes without staging or execution.
 * The snapshot is cooperative evidence at observation time, not an atomic execution sandbox. */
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

/** The latest commit, when it is a reviewed final correction: its parent HEAD, the accepted final fingerprint
 * and, when it was staged after the last pass, the fingerprint of that pass. */
export function committedFinalCorrection(state:JsonInput):{parent:string;finalFingerprint:string;stagedFrom?:string}|null{
 const commit=state.commits?.at(-1);
 if(commit?.observationSource!=='local-git'||commit.commit!==state.target.head)return null;
 if(!state.tasks.find((task:JsonInput)=>task.id===commit.taskId)?.followUp)return null;
 const acceptance=state.acceptances?.find((entry:JsonInput)=>entry.id===commit.acceptanceId);
 const parent=acceptance?.descriptor?.parent,finalFingerprint=acceptance?.finalFingerprint;
 const stagedFrom=acceptance?.stagingConnection?.fromFingerprint;
 return text(parent)&&hash(finalFingerprint)?{parent,finalFingerprint,...(stagedFrom===undefined?{}:{stagedFrom})}:null;
}

export function contentFingerprint(rows:{path:string;hash?:string;executable?:boolean;deleted?:true}[],root:string):string{
 const files=rows.filter(row=>!row.deleted).map(row=>({
  path:path.relative(root,row.path).split(path.sep).join('/'),executable:row.executable??false,hash:row.hash??null,
 })).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 return fingerprintRequest({version:1,files});
}

/** Read the worktree files and index of the whole repository, or only of the given paths. */
async function readWorktreeRows({root,paths,gitRunner}:{root:string;paths?:string[];gitRunner:GitRunner}){
 const pathspec=paths?['--',...paths]:[];
 const inventory=await gitRunner({cwd:root,args:['ls-files','--cached','--others','--exclude-standard','-z',...pathspec]});
 if(inventory?.status!==0||inventory.error||!Buffer.isBuffer(inventory.stdout))throw Error('Verification inventory query failed');
 const raw=new TextDecoder('utf-8',{fatal:true}).decode(inventory.stdout);
 if(raw&&!raw.endsWith('\0'))throw Error('Incomplete verification inventory');
 const index=await gitRunner({cwd:root,args:['ls-files','--stage','-z',...pathspec]});
 if(index?.status!==0||index.error||!Buffer.isBuffer(index.stdout))throw Error('Verification index query failed');
 const indexText=new TextDecoder('utf-8',{fatal:true}).decode(index.stdout),indexRows=[],transitionIndex=[];
 if(indexText&&!indexText.endsWith('\0'))throw Error('Incomplete verification index');
 for(const entry of indexText?indexText.slice(0,-1).split('\0'):[]){const match=/^(100644|100755) ([a-f0-9]{40}|[a-f0-9]{64}) 0\t([\s\S]+)$/.exec(entry);if(!match||!match[3]||/[\\\x00\r\n:]/.test(match[3])||match[3].startsWith('/')||match[3].split('/').some(p=>!p||p==='.'||p==='..'))throw Error('Verification requires regular stage-0 index entries');indexRows.push({path:path.join(root,match[3]),entry});transitionIndex.push({path:match[3],mode:match[1],blob:match[2],stage:0});}
 const fileMode=await gitRunner({cwd:root,args:['config','--type=bool','--get','core.fileMode']});
 if(!fileMode||fileMode.error||fileMode.status!==1&&(fileMode.status!==0||!Buffer.isBuffer(fileMode.stdout)))throw Error('Verification file mode query failed');
 const ignoresFileMode=fileMode.status===0&&fileMode.stdout!.toString().trim()==='false';
 const executable=new Set(ignoresFileMode?transitionIndex.filter(row=>row.mode==='100755').map(row=>path.join(root,row.path)):[]);
 const names=[...new Set(raw?raw.slice(0,-1).split('\0'):[])].sort(),rows:{path:string;mode?:number;hash?:string;deleted?:true}[]=[];
 for(const name of names){
  if(!name||name.includes('\\')||name.includes('\n')||name.includes('\r')||path.isAbsolute(name)||name.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('Invalid verification path');
  const file=path.join(root,...name.split('/'));
  try{await inspectPath(file);const handle=await openNoFollow(file,constants.O_RDONLY|constants.O_NONBLOCK);let stat,bytes;try{stat=await handle.stat();if(!stat.isFile())throw Error('Verification requires regular files');bytes=await handle.readFile() as Buffer;const after=await handle.stat(),named=await namedFileIdentity(file);if(!sameFileIdentity(fileIdentity(handle,stat),fileIdentity(handle,after))||stat.size!==after.size||stat.mtimeMs!==after.mtimeMs||stat.mode!==after.mode||!sameFileIdentity(fileIdentity(handle,after),named))throw Error('Verification file changed while reading');}finally{await handle.close();}await inspectPath(file);rows.push({path:file,mode:stat.mode&0o777,hash:'sha256:'+createHash('sha256').update(bytes).digest('hex')});}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;rows.push({path:file,deleted:true as const});}
 }
 const content=(selected:typeof rows)=>contentFingerprint(selected.map(row=>({
  ...row,executable:ignoresFileMode?executable.has(row.path):Boolean((row.mode??0)&0o100),
 })),root);
 return {rows,indexRows,transitionIndex,executable,content};
}

/** The content fingerprint of the files under the given worktree-relative paths, or of the whole worktree for `.`, without any workflow state. */
export async function readContentFingerprint({root,paths,gitRunner=defaultRunner}:{root:string;paths:string[];gitRunner?:GitRunner}):Promise<string>{
 const whole=list(paths)&&paths.length===1&&paths[0]==='.';
 const scope=list(paths)?paths.map(entry=>entry.replace(/\/$/,'')):[];
 if(!absolute(root)||!scope.length||!whole&&scope.some(entry=>path.isAbsolute(entry)||/[\\\x00\r\n]/.test(entry)||entry.split('/').some(part=>!part||part==='.'||part==='..')))throw Error('Invalid content paths');
 const {rows,content}=await readWorktreeRows({root,...(whole?{}:{paths:scope}),gitRunner});
 return content(rows);
}

export async function readCooperativeChanges({state,gitRunner=defaultRunner}:{state:JsonInput;gitRunner?:GitRunner}){
 const {rows,indexRows,transitionIndex,executable,content}=await readWorktreeRows({root:state.target.realpath,gitRunner});
 // With core.fileMode=false Git never reports a mode difference, so task rows carry the executable index mode.
 const tasks:Record<string,JsonInput>={},taskSnapshots:Record<string,JsonInput>={};
 const contentTasks:Record<string,string>={};
 for(const task of state.tasks){
  if(!list(task.paths)||!task.paths.every((p:JsonInput)=>absolute(p)&&within(state.target.realpath,p)))throw Error('Invalid task paths');
  const excluded=new Set(taskDocumentPaths(state,task.id));
  const includes=(row:JsonInput)=>!excluded.has(row.path)&&task.paths.some((p:JsonInput)=>within(p,row.path));
  const taskRows=rows.filter(includes);
  taskSnapshots[task.id]={scope:'task',taskId:task.id,target:Object.fromEntries(Object.entries(state.target).filter(([key])=>key!=='head')),
   paths:task.paths,index:indexRows.filter(includes),rows:taskRows.map(row=>executable.has(row.path)?{...row,indexMode:'100755'}:row)};
  tasks[task.id]=taskFingerprint(taskSnapshots[task.id]);
  contentTasks[task.id]=content(taskRows);
 }
 const transitionSnapshot={index:transitionIndex.sort((a,b)=>a.path.localeCompare(b.path)),files:rows.map(row=>({...row,path:path.relative(state.target.realpath,row.path).split(path.sep).join('/')}))};
 const excluded=new Set(approvedDocumentPaths(state));
 const includes=(row:JsonInput)=>!excluded.has(row.path);
 const finalRows={index:indexRows.filter(includes),rows:rows.filter(includes)};
 const finalFingerprint=(target:JsonInput)=>fingerprintRequest({scope:'final',target,...finalRows});
 const correction=committedFinalCorrection(state);
 return {tasks,taskSnapshots,final:finalFingerprint(state.target),transitionSnapshot,content:{tasks:contentTasks,final:content(finalRows.rows)},
  ...(correction?{finalBeforeCommit:finalFingerprint({...state.target,head:correction.parent})}:{})};
}

const matchesUnresolved=(entry:JsonInput,item:JsonInput)=>entry.kind==='unmatched-result'&&!entry.resolvedBy&&entry.requestId===item.intentId&&entry.revision===item.revision;

export function evaluateUnresolvedDisposition({state,request}:{state:JsonInput;request:JsonInput}){
 const rule='unresolved-disposition';
 if(request.actor.role!=='orchestrator')return hold(state,rule,'Orchestrator records the disposition');
 const {messageRef,data:{approvalRef,entries}}=request.evidence;
 for(const entry of entries)if(!state.unresolved.some((u:JsonInput)=>matchesUnresolved(u,entry)))return hold(state,rule,`No unresolved unmatched-result for intent ${entry.intentId} at revision ${entry.revision}`);
 for(const {intentId} of entries)if(!state.intents.some((i:JsonInput)=>i.requestId===intentId&&['succeeded','failed','cancelled'].includes(i.status)))return hold(state,rule,`Intent ${intentId} is missing or not finished; record its actual result first`);
 if(state.records.some((r:JsonInput)=>r.kind==='unresolved-disposition'&&r.data.approvalRef===approvalRef))return hold(state,rule,'A new user approval is required for each disposition');
 return {...allow(state,{unresolvedDisposition:{requestId:request.requestId,messageRef,approvalRef,entries:structuredClone(entries)}}),ruleIds:['cooperative.'+rule]};
}

export function applyUnresolvedDisposition({state,disposition}:{state:JsonInput;disposition:JsonInput}){
 const next=structuredClone(state);
 const {requestId,messageRef,approvalRef,entries}=disposition;
 for(const entry of next.unresolved)if(entries.some((item:JsonInput)=>matchesUnresolved(entry,item))){
  entry.resolvedBy=requestId;
  entry.disposition={approvalRef,messageRef};
 }
 return next;
}
