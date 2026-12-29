// Cooperative workflow state, request, evidence and record JSON; schema validation checks each field before use.
type JsonInput=any;
import path from 'node:path';
import {fingerprintRequest} from './store.mjs';
import {fileSetChanged,validateGitPreflight,validateGitCommitResult} from './git-evidence.mjs';
import {within} from './scope.mjs';
import {canonicalCooperativeRole} from './operations.mjs';
import {approvedDocumentPaths,taskDocumentPaths,documentLineage,pendingDocumentRevisions} from './assignment.mjs';
const reconciliations=new WeakMap();
export function verifiedCooperativeReconciliation(decision:JsonInput,state:JsonInput){const proof=reconciliations.get(decision);return !!proof&&proof.before===fingerprintRequest(state)&&proof.after===fingerprintRequest(decision.proposedTransition);}
const completed=(state:JsonInput,id:JsonInput)=>state.tasks?.some((t:JsonInput)=>t.id===id&&t.status==='committed'&&!t.invalidated)&&state.commits?.some((c:JsonInput)=>c.taskId===id&&c.observationSource==='local-git'&&state.intents.some((i:JsonInput)=>i.operation==='commit'&&i.requestId===c.requestId&&i.taskId===id&&i.status==='succeeded'));
const same=(a:JsonInput,b:JsonInput)=>JSON.stringify(a)===JSON.stringify(b);
const text=(v:JsonInput)=>typeof v==='string'&&v.length>0;
const list=(v:JsonInput)=>Array.isArray(v)&&v.every(text)&&new Set(v).size===v.length;
const exact=(a:JsonInput,b:JsonInput)=>list(a)&&list(b)&&same([...a].sort(),[...b].sort());
const fields=(v:JsonInput,keys:JsonInput)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const semanticLimit='Semantically unrelated hunks inside the same file require Orchestrator inspection; path and byte evidence cannot distinguish them automatically.';
const base=(state:JsonInput)=>({expectedRevision:state?.revision??0,coverage:{enforcement:'cooperative',provenance:'operator-attested',nativeVerified:false},semanticLimit,requiredEvidence:[],nextActions:[],proposedTransition:null});
const hold=(state:JsonInput,reason:JsonInput)=>({...base(state),decision:'hold',ruleIds:['cooperative.acceptance'],reason});
const allow=(state:JsonInput,transition:JsonInput)=>({...base(state),decision:'allow',ruleIds:['cooperative.acceptance'],proposedTransition:transition});
const approval=(state:JsonInput,id:JsonInput)=>state.records.filter((r:JsonInput)=>r.kind==='approval'&&(!r.data.affectedTaskIds||r.data.affectedTaskIds.includes(id))).at(-1);
function taskDocumentLineage(state:JsonInput,task:JsonInput){
 const documents=approval(state,task.id)?.data.documents;
 return Array.isArray(documents)?documentLineage({state,documents}):null;
}
function authorized(state:JsonInput,task:JsonInput){const a=approval(state,task?.id);return state.mode==='plan'&&task&&!task.invalidated&&a?.source==='operator-attested'&&a.targetVersion===state.targetVersion&&task.targetVersion===state.targetVersion&&task.scopeVersion===a.scopeVersion&&task.approvalRef===a.messageRef&&task.approvalVersion===a.data.approvalVersion&&task.documentVersion===a.data.documentVersion;}
const passedFinal=(check:JsonInput)=>check.scope==='final'&&!check.stale&&check.status==='passed'&&check.verdict==='proven';
const isStagedCheck=(entry:JsonInput)=>entry.descriptor?.finalScope==='staged';
const stagedCheckNeeded='the changed file set needs a passing staged check';
/** The staged check that blocks acceptance at this fingerprint. A stale row is no pass, so it never clears a failure;
 * a stale failure still blocks, because a result recorded after the files moved is stale as well. */
function failedStagedCheck(state:JsonInput,fingerprint:JsonInput){
 const latest=state.checks.findLast((check:JsonInput)=>isStagedCheck(check)&&check.changeFingerprint===fingerprint&&(!check.stale||check.status==='failed'));
 return latest&&!passedFinal(latest)?latest:null;
}
/** Links the last final pass to the staged fingerprint when HEAD and content did not change. */
function connectStaging(state:JsonInput,task:JsonInput,changes:JsonInput,git:JsonInput):{connection?:JsonInput;reason?:string}{
 const ids=task.followUp.findingIds,findings=state.findings.filter((finding:JsonInput)=>ids.includes(finding.id));
 const from=findings[0]?.changeFingerprint,to=changes?.final;
 if(findings.length!==ids.length||!text(to)||from===to||findings.some((finding:JsonInput)=>finding.status!=='closed'||finding.changeFingerprint!==from))return {};
 const basis=state.checks.findLast((check:JsonInput)=>passedFinal(check)&&!isStagedCheck(check)&&check.changeFingerprint===from);
 if(!basis)return {};
 const intent=state.intents.find((entry:JsonInput)=>entry.requestId===basis.id);
 if(!same(intent?.target,state.target))return {reason:'HEAD differs from the last pass'};
 if(!text(basis.contentFingerprint)||basis.contentFingerprint!==changes.content?.final)return {reason:'content differs from the last pass'};
 if(!Array.isArray(git?.stagedChanges))return {reason:'staged change kinds are unavailable'};
 // The final fingerprint leaves out approved documents, so a staged check could not confirm them.
 const documents=new Set(approvedDocumentPaths(state));
 const changed=fileSetChanged(git.stagedChanges.filter((change:JsonInput)=>!documents.has(path.join(state.target.realpath,...change.path.split('/')))));
 const confirm=state.checks.findLast((check:JsonInput)=>isStagedCheck(check)&&check.changeFingerprint===to);
 if(changed&&!(confirm&&passedFinal(confirm)))return {reason:stagedCheckNeeded};
 return {connection:{fromFingerprint:from,toFingerprint:to,contentFingerprint:basis.contentFingerprint,fileSetChanged:changed,confirmCheckId:changed?confirm.id:null}};
}
function checkEvidence(state:JsonInput,task:JsonInput,a:JsonInput,changes:JsonInput){
 if(task.followUp){
  if(!same(a.criteria,task.criteria)||!Array.isArray(a.checkIds)||a.checkIds.length||
     !exact(a.findingIds,task.followUp.findingIds)||a.changeFingerprint!==changes?.tasks?.[task.id]||
     typeof changes?.final!=='string')return false;
  return task.followUp.findingIds.every((id:JsonInput)=>{
   const finding=state.findings.find((f:JsonInput)=>f.id===id);
   const recheckRole=({'final-review':'reviewer','final-test':'tester'} as Record<string,string>)[finding?.origin];
   return finding?.scope==='final'&&recheckRole&&finding.status==='closed'&&
    text(finding.resolutionRef)&&text(finding.recheckRef)&&finding.resolutionActor?.role==='implementer'&&
    state.assignments.some((x:JsonInput)=>x.taskId===task.id&&x.agentId===finding.resolutionActor?.id&&['active','ended'].includes(x.status))&&
    canonicalCooperativeRole(finding.recheckActor?.role)===recheckRole&&finding.changeFingerprint===(a.stagingConnection?.fromFingerprint??changes.final);
  });
 }
 if(!same(a.criteria,task.criteria)||!task.criteria.length||!list(a.checkIds)||!list(a.findingIds)||a.changeFingerprint!==changes?.tasks?.[task.id])return false;
 const checks=state.checks.filter((c:JsonInput)=>c.scope==='task'&&c.taskId===task.id);
 const latest=task.requiredChecks.map((d:JsonInput)=>checks.filter((c:JsonInput)=>same(c.descriptor,d)).at(-1));
 if(!task.requiredChecks.length||latest.some((c:JsonInput)=>!c||c.stale||c.status!=='passed'||c.verdict!=='proven'||!text(c.resultRef)||c.source!=='operator-attested'||canonicalCooperativeRole(c.verificationActor?.role)!=='tester'||!text(c.verificationActor.id)||state.assignments.some((a:JsonInput)=>a.agentId===c.verificationActor.id)||c.changeFingerprint!==a.changeFingerprint)||!exact(a.checkIds,latest.map((c:JsonInput)=>c?.id)))return false;
 const findings=state.findings.filter((f:JsonInput)=>f.scope==='task'&&f.taskId===task.id);
 // A closed finding cannot be rechecked again; the current pass of its own required check covers later changes.
 const passedNow=(checkId:JsonInput)=>{const source=checks.find((c:JsonInput)=>c.id===checkId);return !!source&&latest.some((c:JsonInput)=>same(c.descriptor,source.descriptor));};
 return exact(a.findingIds,findings.map((f:JsonInput)=>f.id))&&findings.every((f:JsonInput)=>f.status==='closed'&&text(f.resolutionRef)&&text(f.recheckRef)&&f.resolutionActor?.role==='implementer'&&canonicalCooperativeRole(f.recheckActor?.role)==='tester'&&(f.changeFingerprint===a.changeFingerprint||passedNow(f.checkId)));
}
function waitingFor(state:JsonInput,task:JsonInput,predecessor:JsonInput){
 if(task.status!=='pending'||state.intents.some((i:JsonInput)=>i.taskId===task.id&&i.operation==='assign-agent'&&['prepared','unknown','mismatch','succeeded'].includes(i.status)))return false;
 const seen=new Set(),queue=[...(task.dependencies??[])];while(queue.length){const id=queue.pop();if(id===predecessor)return true;if(seen.has(id))continue;seen.add(id);queue.push(...(state.tasks.find((t:JsonInput)=>t.id===id)?.dependencies??[]));}return false;
}
function dirtyOtherTask(state:JsonInput,task:JsonInput,git:JsonInput){
 const documents=new Set(taskDocumentPaths(state,task.id));
 return git.stagedPaths?.some((name:JsonInput)=>{
  const stagedPath=path.join(state.target.realpath,...name.split('/'));
  return !documents.has(stagedPath)&&state.tasks.some((t:JsonInput)=>t.id!==task.id&&!completed(state,t.id)&&!waitingFor(state,t,task.id)&&t.paths.some((p:JsonInput)=>within(p,stagedPath)));
 });
}
function freshAcceptance(state:JsonInput,task:JsonInput,acceptance:JsonInput,changes:JsonInput){return acceptance&&!acceptance.stale&&authorized(state,task)&&acceptance.taskFingerprint===fingerprintRequest({...task,status:'pending'})&&same(acceptance.approval,approval(state,task.id))&&same(acceptance.target,state.target)&&same(acceptance.versions,state.versions)&&(!task.followUp||acceptance.finalFingerprint===changes?.final)&&checkEvidence(state,task,acceptance,changes);}
/** Operator attests semantic sufficiency; code binds exact current evidence only. */
export function evaluateCooperativeAcceptance({state,request,evidence}:{state:JsonInput;request:JsonInput;evidence:JsonInput}={} as {state:JsonInput;request:JsonInput;evidence:JsonInput}){
 const task=state?.tasks?.find((t:JsonInput)=>t.id===request?.taskId),a=request?.arguments,g=evidence?.git;
 if(request?.expectedRevision!==state?.revision||request.actor?.role!=='orchestrator'||!authorized(state,task)||task.status!=='pending'||state.acceptances.some((v:JsonInput)=>v.taskId===task.id&&!v.stale)||state.commits.some((v:JsonInput)=>v.taskId===task.id)){
  const causes=[];
  if(request?.expectedRevision!==state?.revision)causes.push(`expectedRevision must be ${state?.revision}`);
  if(request?.actor?.role!=='orchestrator')causes.push('actor.role must be "orchestrator"');
  if(!task)causes.push(`task ${request?.taskId} is not registered`);
  else{
   if(!authorized(state,task))causes.push(`task ${task.id} has no current approval`);
   if(task.status!=='pending')causes.push(`task ${task.id} status is ${task.status}`);
   const prior=state.acceptances.find((v:JsonInput)=>v.taskId===task.id&&!v.stale);
   if(prior)causes.push(`existing acceptance ${prior.id}`);
   if(state.commits.some((v:JsonInput)=>v.taskId===task.id))causes.push(`task ${task.id} is already committed`);
  }
  return hold(state,`Current pending approved task and Orchestrator acceptance required; ${causes.join('; ')}`);
 }
 const staging=task.followUp?connectStaging(state,task,evidence?.changes,g):{};
 const accepted=staging.connection?{...a,stagingConnection:staging.connection}:a;
 // A staged check that fails after the acceptance opens findings that the commit does not read, even when it is stale.
 const unrecordedStaged=task.followUp?state.intents.filter((i:JsonInput)=>i.operation==='check'&&isStagedCheck(i)&&['prepared','unknown','mismatch'].includes(i.status)):[];
 const failedStaged=task.followUp?failedStagedCheck(state,evidence?.changes?.final):null;
 if(!fields(a,['messageRef','criteria','checkIds','findingIds','changeFingerprint'])||!text(a.messageRef)||!checkEvidence(state,task,accepted,evidence?.changes)||unrecordedStaged.length||failedStaged||state.checks.some((c:JsonInput)=>a.checkIds?.includes(c.id)&&c.verificationActor?.id===request.actor.id)){
  const reasons=['Exact criteria, current required Tester checks and closed findings required'];
  const pending=state.intents?.filter((i:JsonInput)=>i.taskId===task.id&&i.operation==='check'&&i.scope==='task'&&i.status==='prepared'&&!i.stale);
  if(pending?.length)reasons.push(`unrecorded check intents: ${pending.map((i:JsonInput)=>i.requestId).join(', ')}`);
  if(staging.reason)reasons.push(`staging connection: ${staging.reason}`);
  if(unrecordedStaged.length)reasons.push(`unrecorded staged checks: ${unrecordedStaged.map((i:JsonInput)=>i.requestId).join(', ')}`);
  if(failedStaged&&staging.reason!==stagedCheckNeeded&&!unrecordedStaged.some((i:JsonInput)=>i.requestId===failedStaged.id))reasons.push(`latest staged check did not pass: ${failedStaged.id}`);
  return hold(state,reasons.join('; '));
 }
 const descriptor={kind:'task',parent:state.target.head,indexTree:g?.indexTree,fingerprint:g?.stagedFingerprint,paths:g?.stagedPaths};
 const invalid=validateGitPreflight({target:state.target,descriptor,scope:task.paths,gitEvidence:g});
 if(invalid||dirtyOtherTask(state,task,g))return hold(state,invalid??'Index includes another task changes');
 const acceptance={...structuredClone(a),id:request.requestId,taskId:task.id,actor:structuredClone(request.actor),source:'operator-attested',descriptor:structuredClone(descriptor),taskFingerprint:fingerprintRequest({...task,status:'pending'}),approval:structuredClone(approval(state,task.id)),target:structuredClone(state.target),versions:structuredClone(state.versions)};
 if(task.followUp)acceptance.finalFingerprint=evidence.changes.final;
 if(staging.connection)acceptance.stagingConnection=staging.connection;
 const lineage=taskDocumentLineage(state,task);
 if(lineage){
  const index=new Map<string,JsonInput>((g.indexDocuments??[]).map((d:JsonInput)=>[d.gitPath,d]));
  if(lineage.documents.some((d:JsonInput)=>d.revisions.length)){
   const headHashes=Object.fromEntries((g.indexDocuments??[]).map((d:JsonInput)=>[d.gitPath,d.headHash]));
   const pending=pendingDocumentRevisions({state,lineage,headHashes});
   const pendingPaths=new Set(pending.map(d=>d.gitPath));
   const owned=lineage.documents.filter((d:JsonInput)=>pendingPaths.has(d.gitPath)&&task.paths.some((base:JsonInput)=>within(base,d.path)));
   if(!owned.length&&pending.some(d=>d.affectedTaskIds.includes(task.id)))return hold(state,'Affected task must include every pending approved document revision in its paths');
   if(owned.length&&(owned.length!==pending.length||owned.some((d:JsonInput)=>!g.stagedPaths.includes(d.gitPath))))return hold(state,'Pending approved document revisions must be committed together');
  }
  const staged=lineage.documents.filter((d:JsonInput)=>g.stagedPaths.includes(d.gitPath));
  if(staged.some((d:JsonInput)=>index.get(d.gitPath)?.regular!==true))return hold(state,'Staged approved documents must be regular files');
  if(staged.some((d:JsonInput)=>index.get(d.gitPath).copyValid!==true))return hold(state,'Approved revision copy is missing or does not match its approved hash');
  if(staged.some((d:JsonInput)=>index.get(d.gitPath).progressOnly!==true))return hold(state,'Staged approved documents differ from the approved content beyond progress records');
  if(staged.length)acceptance.documentEvidence=staged.map(({gitPath,approvedHash,approvalRequestId}:JsonInput)=>({gitPath,stagedHash:index.get(gitPath).stagedHash,approvedHash,approvalRequestId}));
 }
 return allow(state,{acceptance});
}
/** Prepares a durable intent; never stages or executes a commit. */
export function prepareCooperativeCommit({state,request,gitEvidence,evidence}:{state:JsonInput;request:JsonInput;gitEvidence:JsonInput;evidence:JsonInput}={} as {state:JsonInput;request:JsonInput;gitEvidence:JsonInput;evidence:JsonInput}){
 const task=state?.tasks?.find((t:JsonInput)=>t.id===request?.taskId),a=state?.acceptances?.find((a:JsonInput)=>a.id===request?.arguments?.acceptanceId&&a.taskId===request.taskId);
 if(request?.expectedRevision!==state?.revision||request.actor?.role!=='orchestrator'||!fields(request.arguments,['acceptanceId'])||task?.status!=='accepted'||!freshAcceptance(state,task,a,evidence?.changes)||state.commits.some((c:JsonInput)=>c.taskId===task.id)||state.intents.some((i:JsonInput)=>i.operation==='commit'&&i.taskId===task.id&&['prepared','unknown','mismatch'].includes(i.status)))return hold(state,'Exact current acceptance and no prior task commit or unresolved commit required');
 const invalid=validateGitPreflight({target:state.target,descriptor:a.descriptor,scope:task.paths,gitEvidence});
 if(invalid||dirtyOtherTask(state,task,gitEvidence))return hold(state,invalid??'Index includes another task changes');
 if(a.documentEvidence){
  const lineage=taskDocumentLineage(state,task);
  if(a.documentEvidence.some((e:JsonInput)=>!lineage?.documents.some((d:JsonInput)=>d.gitPath===e.gitPath&&d.approvedHash===e.approvedHash&&d.approvalRequestId===e.approvalRequestId)))return hold(state,'Acceptance no longer matches the current approved documents');
 }
 const expected={parent:a.descriptor.parent,tree:a.descriptor.indexTree,paths:[...a.descriptor.paths],fingerprint:a.descriptor.fingerprint,remainingPaths:[...new Set([...gitEvidence.workingPaths,...gitEvidence.untrackedPaths])].sort()};
 return allow(state,{intent:{requestId:request.requestId,operation:'commit',taskId:task.id,status:'prepared',acceptanceId:a.id,acceptanceFingerprint:fingerprintRequest(a),expected,target:structuredClone(state.target),versions:structuredClone(state.versions),fingerprint:fingerprintRequest(request),source:'operator-attested'}});
}
/** Results are local Git observations, correlated with an operator statement.
 * Mismatch observations remain historical evidence and never rebind the target. */
export function reconcileCooperativeCommit({state,intent,result,gitEvidence}:{state:JsonInput;intent:JsonInput;result:JsonInput;gitEvidence:JsonInput}={} as {state:JsonInput;intent:JsonInput;result:JsonInput;gitEvidence:JsonInput}){
 if(!intent||intent.operation!=='commit'||!['prepared','unknown','mismatch'].includes(intent.status)||state.commits.some((c:JsonInput)=>c.taskId===intent.taskId))return hold(state,'Matching unresolved commit intent required; replay cannot authorize another effect');
 const task=state.tasks.find((t:JsonInput)=>t.id===intent.taskId),a=state.acceptances.find((a:JsonInput)=>a.id===intent.acceptanceId),g=gitEvidence;
 const observation=g?structuredClone(g):null;
 const transition:JsonInput={observation,result:{...structuredClone(result),status:'mismatch',source:'operator-attested'}};
 const reject=(reason:JsonInput)=>({...hold(state,reason),proposedTransition:transition});
 if(!result||!text(result.messageRef)||!fields(result.data,['commit'])||!['succeeded','failed','unknown','mismatch'].includes(result.status))return reject('Exact commit result statement required');
 if(result.status!=='succeeded'){transition.result.status=result.status;return reject('Execution did not establish a successful commit');}
 if(task?.status!=='accepted'||!authorized(state,task)||a?.stale||!a||intent.acceptanceFingerprint!==fingerprintRequest(a)||a.taskFingerprint!==fingerprintRequest({...task,status:'pending'})||!same(a.approval,approval(state,task.id))||!checkEvidence(state,task,a,{tasks:{[task.id]:a.changeFingerprint},final:a.finalFingerprint})||!same(intent.target,state.target)||!same(intent.versions,state.versions)||!g?.commit||result.data.commit!==g.commit.commit||g.stagedPaths?.length||g.indexTree!==g.commit.tree)return reject('Acceptance, observed commit or clean resulting index mismatch');
 const actual={...g.commit,target:g.target,remainingPaths:[...new Set([...g.workingPaths??[],...g.untrackedPaths??[]])].sort()};
 const invalid=validateGitCommitResult({target:state.target,expected:intent.expected,result:actual,scope:task.paths});
 if(invalid)return reject(invalid);
 if(a.documentEvidence?.some((e:JsonInput)=>!g.committedDocuments?.some((d:JsonInput)=>d.gitPath===e.gitPath&&d.contentHash===e.stagedHash)))return reject('Committed approved documents differ from the accepted content');
 transition.result.status='succeeded';transition.commit={...actual,taskId:task.id,requestId:intent.requestId,acceptanceId:a.id,source:'operator-attested',observationSource:'local-git',fingerprint:a.changeFingerprint};transition.target=structuredClone(g.target);
 if(a.documentEvidence)transition.commit.documents=a.documentEvidence.map(({gitPath,stagedHash,approvedHash,approvalRequestId}:JsonInput)=>({gitPath,contentHash:stagedHash,approvedHash,approvalRequestId}));
 const decision=allow(state,transition);reconciliations.set(decision,{before:fingerprintRequest(state),after:fingerprintRequest(transition)});return decision;
}
