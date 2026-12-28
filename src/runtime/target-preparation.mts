import {openNoFollow, fstatIdentity} from './host-native.mjs';
// Cooperative workflow state, request, evidence and record JSON; schema validation checks each field before use.
type JsonInput=any;
const same=(a:JsonInput,b:JsonInput)=>JSON.stringify(a)===JSON.stringify(b);
const text=(value:JsonInput)=>typeof value==='string'&&value.length>0;
const relative=(value:JsonInput)=>text(value)&&!/[\\\x00\r\n:]/.test(value)&&!value.startsWith('/')&&!value.split('/').some((part:JsonInput)=>!part||part==='.'||part==='..');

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

export async function readTargetPreparationEvidence({state,targetIntent,destination,observe=observeCooperativeTarget,readChanges=readCooperativeChanges,gitRunner}:{state:JsonInput;targetIntent:JsonInput;destination:JsonInput;observe?:typeof observeCooperativeTarget;readChanges?:typeof readCooperativeChanges;gitRunner?:GitRunner}={} as {state:JsonInput;targetIntent:JsonInput;destination:JsonInput;observe?:typeof observeCooperativeTarget;readChanges?:typeof readCooperativeChanges;gitRunner?:GitRunner}){
 const sourceTarget=await observe(state.target.realpath);
 const snapshot=await readChanges({state:{...state,target:sourceTarget},...(gitRunner?{gitRunner}:{})});
 const stage=state.plannerLedger?.stages?.find((s:JsonInput)=>s.id===targetIntent?.firstStageId);
 const source={target:sourceTarget,fingerprint:snapshot.final,snapshot:snapshot.transitionSnapshot,preserved:!!targetIntent?.sourceSnapshot&&same(snapshot.transitionSnapshot,targetIntent.sourceSnapshot),inputVersion:stage?.inputVersion,candidate:targetIntent?.candidate,base:targetIntent?.base};
 if(!destination)return {source};
 const target=await observe(destination.realpath),tasks=state.tasks.map((task:JsonInput)=>({...task,paths:task.paths.map((p:JsonInput)=>{if(!within(state.target.realpath,p))throw Error('Task path escapes source');return path.join(target.realpath!,path.relative(state.target.realpath,p));})})),destinationSnapshot=await readChanges({state:{...state,target,tasks},...(gitRunner?{gitRunner}:{})}),result:JsonInput={target,snapshot:destinationSnapshot.transitionSnapshot};
 source.preserved=source.preserved&&same(destinationSnapshot.transitionSnapshot,targetIntent.sourceSnapshot);
 if(target.realpath!==state.target.realpath){
  const query=await (gitRunner??defaultRunner)({cwd:sourceTarget.realpath!,args:['worktree','list','--porcelain','-z']});
  if(query?.status!==0||query.error||!Buffer.isBuffer(query.stdout))throw Error('Worktree registration query failed');
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(query.stdout);if(raw&&!raw.endsWith('\0\0'))throw Error('Incomplete worktree registration');
  const entries=raw?raw.slice(0,-2).split('\0\0').map(entry=>entry.split('\0')):[];
  result.registered=entries.some(entry=>entry.some((line:string)=>line.startsWith('worktree ')&&hostPath(line.slice(9))===target.realpath)&&entry.includes('HEAD '+target.head)&&entry.includes('branch refs/heads/'+target.branch));
  const attachment=state.records?.find((r:JsonInput)=>r.kind==='note'&&r.messageRef===destination.attachmentRef&&r.targetVersion===state.targetVersion&&r.source==='operator-attested'&&r.data?.type==='worktree-attachment'&&r.data.realpath===target.realpath&&r.data.gitDir===target.gitDir&&r.data.gitCommonDir===target.gitCommonDir);
  if(attachment)result.attachmentRef=attachment.messageRef;
 }
 if(destination.path!==undefined){
  if(!relative(destination.path))throw Error('Invalid destination path');
  const filename=path.join(target.realpath!,...destination.path.split('/'));
  if(!within(target.realpath!,filename))throw Error('Destination path escapes workspace');
  await inspectPath(filename);const handle=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
  let bytes,after;
  try{const before=await handle.stat();if(!before.isFile())throw Error('Destination must be a regular file');bytes=await handle.readFile() as Buffer;after=await handle.stat();const named=await namedFileIdentity(filename);if(!sameFileIdentity(fileIdentity(handle,before),fileIdentity(handle,after))||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.mode!==after.mode||!sameFileIdentity(fileIdentity(handle,after),named))throw Error('Destination changed while reading');}finally{await handle.close();}
  await inspectPath(filename);if(!within(target.realpath!,await fs.realpath(filename)))throw Error('Destination path escapes workspace');
  result.document={path:destination.path,hash:'sha256:'+createHash('sha256').update(bytes).digest('hex'),mode:observedFileMode(after.mode),verification:{status:'verified',source:'local-bytes'}};
 }
 return {source,destination:result};
}

/** Git mode of an observed regular file; Windows has no execute bit and Git records new files there as 100644. */
export function observedFileMode(mode:number,platform:string=process.platform){return platform==='win32'?0o100644:0o100000|(mode&0o777);}

export function validateTargetPreparationRecord(kind:JsonInput,data:JsonInput){
 if(!data||data.type!==kind||!['intent','checkpoint','transition','destination'].includes(kind))throw Error('Invalid target preparation type');
 if(kind==='intent'){
  if(!text(data.id)||!text(data.workflowId)||!data.sourceTarget||!Number.isSafeInteger(data.sourceTargetVersion)||!text(data.selectionRef)||!['current','branch','worktree'].includes(data.kind)||!text(data.candidate)||!text(data.base)||!text(data.firstStageId)||!Array.isArray(data.documents)||!data.documents.length||data.documents.some((d:JsonInput)=>!['spec','plan','design'].includes(d.kind)||!relative(d.path)))throw Error('Invalid target preparation intent');
  const singleKinds=data.documents.map((d:JsonInput)=>d.kind).filter((kind:JsonInput)=>kind!=='plan');
  if(new Set(singleKinds).size!==singleKinds.length)throw Error('Invalid target preparation intent');
 }
 if(kind==='intent'&&(!Number.isSafeInteger(data.sourceTargetVersion)||data.sourceTargetVersion<1||!['realpath','gitCommonDir','gitDir'].every(k=>typeof data.sourceTarget[k]==='string'&&path.isAbsolute(data.sourceTarget[k])&&path.normalize(data.sourceTarget[k])===data.sourceTarget[k])||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.sourceTarget.head)||!(data.sourceTarget.branch===null||text(data.sourceTarget.branch))||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.base)||new Set(data.documents.map((d:JsonInput)=>d.path)).size!==data.documents.length))throw Error('Invalid target preparation intent identity');
 if(kind==='checkpoint'&&(!text(data.intentId)||!text(data.stageId)||!text(data.resultRef)||!text(data.selfReviewRef)))throw Error('Invalid target preparation checkpoint');
 if(kind==='transition'&&(!text(data.intentId)||!text(data.checkpointRef)||!Number.isSafeInteger(data.expectedRevision)||data.expectedRevision<0))throw Error('Invalid target preparation transition');
 if(kind==='destination'&&(!text(data.intentId)||!text(data.transitionRef)||!text(data.stageId)||!text(data.resultRef)||!text(data.selfReviewRef)||!relative(data.path)||!/^sha256:[a-f0-9]{64}$/.test(data.hash)||![0o100644,0o100755].includes(data.mode)||!text(data.reviewRef)||(data.approvalRef!==undefined&&!text(data.approvalRef))||!Number.isSafeInteger(data.targetVersion)||data.targetVersion<1))throw Error('Invalid target preparation destination');
 return data;
}

export function evaluateTargetPreparation({state,request,evidence}:{state:JsonInput;request:JsonInput;evidence:JsonInput}={} as {state:JsonInput;request:JsonInput;evidence:JsonInput}){
 const hold=(reason:JsonInput):{decision:string;ruleIds:string[];reason:JsonInput;proposedTransition?:JsonInput}=>({decision:'hold',ruleIds:['cooperative.target-preparation'],reason});
 try{validateTargetPreparationRecord(request?.type,request);}catch{return hold('Invalid target preparation record');}
 if(request.type==='intent'){
  if(state.targetIntents?.some((intent:JsonInput)=>!state.targetTransitions?.some((transition:JsonInput)=>transition.intentId===intent.id)))return hold('Existing target preparation intent is still active');
  const approval=state.records?.find((r:JsonInput)=>r.kind==='approval'&&r.messageRef===request.approvalRef&&r.source==='operator-attested'&&r.actor?.role==='orchestrator'&&r.targetVersion===state.targetVersion&&r.scopeVersion===state.scopeVersion);
  const approved=approval?.data?.targetPreparation;
  if(request.depth==='Planned'&&request.documents.some((d:JsonInput)=>d.kind==='spec'))return hold('Planned depth has no spec stage');
  if(!PLANNING_DEPTHS.includes(request.depth)||!hasExactPlanningKinds(request.documents,planningDocumentKinds(request.depth)))return hold('Approved depth requires its complete document set');
  if(state.planningDepth!==undefined&&request.depth!==canonicalPlanningDepth(state.planningDepth))return hold('Declared planning depth differs from target preparation depth');
  if(!text(request.approvalRef)||!text(request.depth)||['depth','selectionRef','kind','candidate','base','workflowId','firstStageId','sourceTargetVersion'].some(k=>k==='depth'?canonicalPlanningDepth(approved?.depth)!==request.depth:approved?.[k]!==request[k])||!same(approved?.sourceTarget,request.sourceTarget)||!same(approved?.documents,request.documents)||request.workflowId!==state.workflowId||request.sourceTargetVersion!==state.targetVersion||!same(request.sourceTarget,state.target)||!same(evidence?.source?.target,state.target)||!text(evidence?.source?.fingerprint)||!state.selections?.some((s:JsonInput)=>s.messageRef===request.selectionRef&&s.targetVersion===state.targetVersion)||state.targetIntents?.some((i:JsonInput)=>i.id===request.id)||request.base!==state.target.head)return hold('Current approval, document set, source, explicit choice and preservation snapshot required');
  return {decision:'allow',ruleIds:['cooperative.target-preparation'],proposedTransition:{intent:{...structuredClone(request),scopeVersion:state.scopeVersion,sourceFingerprint:evidence.source.fingerprint,...(evidence.source.snapshot?{sourceSnapshot:structuredClone(evidence.source.snapshot)}:{}),source:'operator-attested'}}};
 }
 if(request.type==='transition'){
  const intent=state?.targetIntents?.find((i:JsonInput)=>i.id===request.intentId),checkpoint=state?.targetCheckpoints?.find((c:JsonInput)=>c.intentId===request.intentId&&c.messageRef===request.checkpointRef);
  const source=evidence?.source,destination=evidence?.destination?.target;
  if(state.plannerLedger?.stages?.some((s:JsonInput)=>s.pending||s.calls?.some((c:JsonInput)=>['reserved','unknown'].includes(c.status))))return hold('Pending or unknown Planner execution');
  const stage=state.plannerLedger?.stages?.find((s:JsonInput)=>s.id===intent?.firstStageId),result=stage?.result,chat=result?.chatDraft;
  if(!intent||intent.scopeVersion!==state.scopeVersion||stage?.scopeVersion!==state.scopeVersion||stage.targetVersion!==state.targetVersion||!state.records?.some((r:JsonInput)=>r.kind==='approval'&&r.messageRef===intent.approvalRef&&r.scopeVersion===state.scopeVersion&&r.targetVersion===state.targetVersion&&r.actor?.role==='orchestrator'&&r.source==='operator-attested'))return hold('Current scope approval and source stage required');
  if(!stage||stage.targetIntentId!==intent.id||checkpoint?.stageId!==stage.id||checkpoint.resultRef!==result?.ref||checkpoint.selfReviewRef!==chat?.selfReviewRef||checkpoint.candidate!==intent.candidate||checkpoint.base!==intent.base||checkpoint.inputVersion!==stage.inputVersion||result.status!=='succeeded'||chat?.intentId!==intent.id||chat.complete!==true||!text(chat.draftRef)||!stage.calls?.some((c:JsonInput)=>c.requestId===result.requestId&&c.status==='succeeded'))return hold('Checkpoint source result changed');
  if(!intent||!checkpoint||state.targetTransitions?.some((t:JsonInput)=>t.intentId===intent.id)||request.expectedRevision!==state.revision||intent.sourceTargetVersion!==state.targetVersion||!same(intent.sourceTarget,state.target)||!same(evidence?.versions,state.versions)||!source?.preserved||!destination||source.target?.realpath!==state.target.realpath||source.target?.gitCommonDir!==state.target.gitCommonDir||source.target?.gitDir!==state.target.gitDir||destination.gitCommonDir!==state.target.gitCommonDir||state.unresolved?.some((u:JsonInput)=>!u.resolvedBy)||state.assignments?.some((a:JsonInput)=>a.status==='active')||state.intents?.some((i:JsonInput)=>['prepared','unknown','mismatch'].includes(i.status)))return hold('Current checkpoint, preservation and independent target evidence required');
  if(intent.kind==='branch'&&!(destination.realpath===state.target.realpath&&destination.gitDir===state.target.gitDir&&destination.branch===intent.candidate&&destination.head===intent.base&&source.target.branch===intent.candidate&&source.target.head===intent.base))return hold('Branch target differs from intent');
  if(intent.kind==='current'&&(!same(destination,state.target)||destination.branch!==intent.candidate||destination.head!==intent.base))return hold('Current target changed');
  if(intent.kind==='worktree'&&state.tasks?.some((task:JsonInput)=>task.paths?.length))return hold('Worktree transition with source-bound task paths is unsupported');
  if(intent.kind==='worktree'&&!(same(source.target,state.target)&&destination.realpath!==state.target.realpath&&destination.gitDir!==state.target.gitDir&&destination.branch===intent.candidate&&destination.head===intent.base&&evidence.destination.registered===true&&text(evidence.destination.attachmentRef)&&state.records?.some((r:JsonInput)=>r.kind==='note'&&r.messageRef===evidence.destination.attachmentRef&&r.targetVersion===state.targetVersion&&r.source==='operator-attested'&&r.data?.type==='worktree-attachment'&&r.data.realpath===destination.realpath&&r.data.gitDir===destination.gitDir&&r.data.gitCommonDir===destination.gitCommonDir)))return hold('Worktree registration and attachment required');
  return {decision:'allow',ruleIds:['cooperative.target-preparation'],proposedTransition:{target:structuredClone(destination),intentId:intent.id,checkpointRef:request.checkpointRef,sourceTargetVersion:state.targetVersion,expectedRevision:state.revision,validation:{request:structuredClone(request),evidence:structuredClone(evidence)}}};
 }
 if(request.type==='destination'){
  const intent=state.targetIntents?.find((i:JsonInput)=>i.id===request.intentId),document=intent?.documents?.find((d:JsonInput)=>d.path===request.path),transition=state.targetTransitions?.find((t:JsonInput)=>t.intentId===request.intentId&&t.messageRef===request.transitionRef&&t.targetVersion===state.targetVersion),checkpoint=state.targetCheckpoints?.find((c:JsonInput)=>c.intentId===request.intentId&&c.messageRef===transition?.checkpointRef),stage=state.plannerLedger?.stages?.find((s:JsonInput)=>s.id===request.stageId),chat=stage?.result?.chatDraft,observed=evidence?.destination?.document;
  const review=state.records?.find((r:JsonInput)=>r.kind==='planner-review'&&r.messageRef===request.reviewRef&&r.scopeVersion===state.scopeVersion&&r.targetVersion===state.targetVersion&&r.source==='operator-attested'),approval=state.records?.find((r:JsonInput)=>r.kind==='approval'&&r.messageRef===request.approvalRef&&r.scopeVersion===state.scopeVersion&&r.targetVersion===state.targetVersion&&r.source==='operator-attested');
  if(intent&&document&&request.approvalRef===undefined&&!(intent.depth==='Architectural'&&document.kind==='spec'))return hold('Document approval required for this destination');
  if(!intent||!document||intent.firstStageId!==request.stageId||!transition||!same(transition.target,state.target)||request.targetVersion!==state.targetVersion||!checkpoint||checkpoint.stageId!==request.stageId||checkpoint.resultRef!==request.resultRef||checkpoint.selfReviewRef!==request.selfReviewRef||stage?.targetIntentId!==intent.id||stage.result?.ref!==request.resultRef||stage.result.status!=='succeeded'||chat?.intentId!==intent.id||chat.complete!==true||chat.selfReviewRef!==request.selfReviewRef||!same(evidence?.destination?.target,state.target)||observed?.verification?.status!=='verified'||observed.verification.source!=='local-bytes'||observed.path!==request.path||observed.hash!==request.hash||observed.mode!==request.mode)return hold('Current transition, source attestation and observed destination bytes required');
  const approvedPath=[request.path,path.join(state.target.realpath,request.path)];
  const matchesApproval=(entry:JsonInput)=>entry?.kind===document.kind&&entry.contentHash===request.hash&&approvedPath.includes(entry.path);
  const approved=request.approvalRef===undefined||(Array.isArray(approval?.data?.documents)?stage?.document?.kind===document.kind&&approval.data.documents.filter(matchesApproval).length===1:matchesApproval(approval?.data));
  if(stage.scopeVersion!==state.scopeVersion||review?.data?.resultRef!==request.resultRef||review.data.full!==true||review.data.complete!==true||review.data.hash!==request.hash||!Array.isArray(stage.criteria)||!Array.isArray(review.data.criteria)||review.data.criteria.length!==stage.criteria.length||new Set(review.data.criteria.map((c:JsonInput)=>c.id)).size!==stage.criteria.length||review.data.criteria.some((c:JsonInput)=>!stage.criteria.some((s:JsonInput)=>s.id===c.id)||c.status!=='resolved'||!text(c.judgmentRef))||!approved)return hold('Current full review and document approval required');
  return {decision:'allow',ruleIds:['cooperative.target-preparation'],proposedTransition:{destination:{...structuredClone(request),scopeVersion:state.scopeVersion,sourceLink:'operator-attested',verification:{status:'verified',source:'local-bytes'}}}};
 }
 if(request?.type!=='checkpoint')return hold('Unsupported target preparation request');
 const intent=state?.targetIntents?.find((i:JsonInput)=>i.id===request.intentId);
 const stage=state?.plannerLedger?.stages?.find((s:JsonInput)=>s.id===request.stageId);
 const source=evidence?.source,result=stage?.result,chat=result?.chatDraft;
 if(!intent||intent.scopeVersion!==state.scopeVersion||stage?.scopeVersion!==state.scopeVersion||stage.targetVersion!==state.targetVersion||!state.records?.some((r:JsonInput)=>r.kind==='approval'&&r.messageRef===intent.approvalRef&&r.scopeVersion===state.scopeVersion&&r.targetVersion===state.targetVersion&&r.actor?.role==='orchestrator'&&r.source==='operator-attested'))return hold('Current scope approval and source stage required');
 if(!intent||!stage||intent.firstStageId!==stage.id||stage.targetIntentId!==intent.id||intent.sourceTargetVersion!==state.targetVersion||!same(intent.sourceTarget,state.target)||!same(source?.target,state.target)||source.preserved!==true||source.inputVersion!==stage.inputVersion||source.candidate!==intent.candidate||source.base!==intent.base)return hold('Current source and intent evidence required');
 if(stage.pending||result?.ref!==request.resultRef||result?.status!=='succeeded'||!stage.calls?.some((c:JsonInput)=>c.requestId===result.requestId&&c.status==='succeeded')||stage.calls.some((c:JsonInput)=>['reserved','unknown'].includes(c.status))||chat?.intentId!==intent.id||!chat.draftRef||!chat.selfReviewRef||chat.selfReviewRef!==request.selfReviewRef||chat.complete!==true)return hold('Complete confirmed chat draft and self-review required');
 return {decision:'allow',ruleIds:['cooperative.target-preparation'],reason:'Chat checkpoint attested',proposedTransition:{checkpoint:{intentId:intent.id,stageId:stage.id,resultRef:result.ref,selfReviewRef:chat.selfReviewRef,candidate:intent.candidate,base:intent.base,inputVersion:stage.inputVersion}}};
}

export function applyTargetPreparationTransition({state,decision}:{state:JsonInput;decision:JsonInput}={} as {state:JsonInput;decision:JsonInput}){
 const next=structuredClone(state),transition=decision?.proposedTransition;
 if(decision?.decision!=='allow'||!transition?.target||transition.sourceTargetVersion!==state.targetVersion||transition.expectedRevision!==state.revision||state.targetTransitions?.some((t:JsonInput)=>t.intentId===transition.intentId))return next;
 if(!transition.validation)return next;
 const checked=evaluateTargetPreparation({state,...transition.validation});
 if(checked.decision!=='allow'||!same(checked.proposedTransition,transition))return next;
 const intent=state.targetIntents?.find((i:JsonInput)=>i.id===transition.intentId),checkpoint=state.targetCheckpoints?.find((c:JsonInput)=>c.intentId===transition.intentId&&c.messageRef===transition.checkpointRef);
 if(!intent||!checkpoint||intent.sourceTargetVersion!==state.targetVersion||!same(intent.sourceTarget,state.target))return next;
 next.target=structuredClone(transition.target);next.targetVersion++;
 (next.targetTransitions??=[]).push({...structuredClone(transition),targetVersion:next.targetVersion});
 return next;
}
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {inspectPath,within,observeCooperativeTarget,hostPath} from './scope.mjs';
import {readCooperativeChanges} from './verification.mjs';
import {spawnGitSync} from './local-cli.mjs';
import {PLANNING_DEPTHS,canonicalPlanningDepth} from './operations.mjs';import {hasExactPlanningKinds,planningDocumentKinds} from './schema.mjs';
import type {GitRunner} from './git-evidence.mjs';
function defaultRunner({cwd,args}:{cwd:string;args:string[]}){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('GIT_')));
 Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'});
 return spawnGitSync(['--no-pager','-c','core.fsmonitor=false',...args],{cwd,env,encoding:'buffer',timeout:10000,maxBuffer:1024*1024});
}
