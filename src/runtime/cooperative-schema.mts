// Cooperative workflow state, request, evidence and record JSON; schema validation checks each field before use.
type JsonInput=any;
import {ROLES,PLANNING_DEPTHS,LEGACY_PLANNING_DEPTHS,canonicalCooperativeRole,canonicalPlanningDepth,hasNewStoredOperationAliases,isLegacyOperation,normalizeStoredOperations} from './operations.mjs';
import {assertSecretFree} from './external.mjs';
import {object,text,validatePlannerLedger} from './schema.mjs';
import {absolute,validateWorkflowId} from './scope.mjs';
import {validateTargetPreparationRecord} from './target-preparation.mjs';
const fail=(message:JsonInput)=>{throw Error('Cooperative schema: '+message);};
const hash=(value:JsonInput)=>typeof value==='string'&&/^sha256:[a-f0-9]{64}$/.test(value);
const revision=(value:JsonInput)=>Number.isSafeInteger(value)&&value>=0;
const versionFields=['policy','runtime','policyHash','runtimeHash'];
export const sameCooperativeVersions=(a:JsonInput,b:JsonInput)=>!!a&&!!b&&versionFields.every(key=>a[key]===b[key]);
const isVersions=(value:JsonInput)=>object(value)&&text(value.policy)&&text(value.runtime)&&hash(value.policyHash)&&hash(value.runtimeHash);
const exactFields=(value:JsonInput,keys:JsonInput)=>object(value)&&Object.keys(value).length===keys.length&&keys.every((key:JsonInput)=>Object.hasOwn(value,key));
const positive=(value:JsonInput)=>revision(value)&&value>0;
const validDelegation=(value:JsonInput)=>exactFields(value,['pairId','seq','generation','recorder','delegatedBy'])&&
 typeof value.pairId==='string'&&/^pair-[a-f0-9]{12}$/.test(value.pairId)&&positive(value.seq)&&positive(value.generation)&&value.recorder==='pair-relay'&&
 exactFields(value.delegatedBy,['actorId','messageRef'])&&text(value.delegatedBy.actorId)&&text(value.delegatedBy.messageRef);
const exactVersions=(value:JsonInput)=>exactFields(value,versionFields)&&isVersions(value);
const versionTransitionData=(value:JsonInput)=>exactVersions(value.from)&&exactVersions(value.to)&&text(value.approvalRef);
function validateUnresolvedDisposition(data:JsonInput){
 if(!exactFields(data,['approvalRef','entries'])||!text(data.approvalRef)||!Array.isArray(data.entries)||!data.entries.length||
    !data.entries.every((e:JsonInput)=>exactFields(e,['intentId','revision'])&&text(e.intentId)&&revision(e.revision))||
    new Set(data.entries.map((e:JsonInput)=>JSON.stringify([e.intentId,e.revision]))).size!==data.entries.length)fail('unresolved disposition');
}
function validateVersionTransition(data:JsonInput){
 if(!exactFields(data,['from','to','approvalRef'])||!versionTransitionData(data))fail('version transition');
}
function validateVersionHistory(history:JsonInput,versions:JsonInput){
 if(!Array.isArray(history))fail('version history');
 let previous;
 for(const entry of history){
  if(!exactFields(entry,['from','to','requestId','messageRef','approvalRef','revision','source'])||!versionTransitionData(entry)||
   !text(entry.requestId)||!text(entry.messageRef)||!revision(entry.revision)||entry.source!=='operator-attested'||
   (previous&&!sameCooperativeVersions(previous,entry.from)))fail('version history');
  previous=entry.to;
 }
 if(previous&&!sameCooperativeVersions(previous,versions))fail('version history');
}
const validPlanningDepth=(value:JsonInput)=>value===undefined||PLANNING_DEPTHS.includes(value);
const storedPlanningDepth=(value:JsonInput)=>validPlanningDepth(value)||(typeof value==='string'&&Object.hasOwn(LEGACY_PLANNING_DEPTHS,value));
const actor=(value:JsonInput)=>object(value)&&text(value.id)&&Object.keys(value).every(k=>['id','role'].includes(k))&&(value.role===undefined||ROLES.includes(canonicalCooperativeRole(value.role) as string));
const statement=(value:JsonInput)=>object(value)&&text(value.messageRef)&&object(value.data);
function validateDocumentRevision(data:JsonInput){
 const revision=data.documentRevision;
 if(!object(revision)||Object.keys(revision).length!==1||!Array.isArray(revision.documents)||!revision.documents.length||
   !Array.isArray(data.documents)||!Array.isArray(data.affectedTaskIds))fail('document revision');
 const documents=revision.documents;
 const singleKinds=documents.map((doc:JsonInput)=>doc?.kind).filter((kind:JsonInput)=>kind!=='plan');
 if(documents.some((doc:JsonInput)=>!object(doc)||Object.keys(doc).length!==4||
   !['spec','plan','design'].includes(doc.kind)||!text(doc.gitPath)||!hash(doc.contentHash)||!absolute(doc.copyPath))||
   new Set(singleKinds).size!==singleKinds.length||
   new Set(documents.map((doc:JsonInput)=>doc.gitPath)).size!==documents.length)fail('document revision');
}
function validDocumentEvidence(documents:JsonInput,contentField:JsonInput){
 return Array.isArray(documents)&&documents.every(doc=>object(doc)&&Object.keys(doc).length===4&&
  text(doc.gitPath)&&hash(doc[contentField])&&hash(doc.approvedHash)&&(doc.approvalRequestId===null||text(doc.approvalRequestId)))&&
  new Set(documents.map(doc=>doc.gitPath)).size===documents.length;
}
function fields(value:JsonInput,allowed:JsonInput){if(!object(value)||Object.keys(value).some(k=>!allowed.includes(k)))fail('unexpected input field');}
function validateAssignmentEnd(data:JsonInput){
 const keys=['intentId','taskId','agentId','approvalRef'];
 fields(data,keys);
 if(!keys.every(k=>text(data[k])))fail('assignment end');
}
function validateEndedAssignment(ended:JsonInput){
 const refs=['requestId','messageRef','approvalRef','approvalRequestId'];
 fields(ended,[...refs,'revision']);
 if(!refs.every(k=>text(ended[k]))||!revision(ended.revision))fail('ended assignment');
}
function validateAssignmentDiscard(data:JsonInput,message:JsonInput){
 const keys=object(data)?Object.keys(data):[];
 if(keys.length!==5||!['intentId','taskId','endedRef','approvalRef'].every(k=>keys.includes(k)&&text(data[k]))||
  !keys.includes('agentId')||!(data.agentId===null||text(data.agentId)))fail(message);
}
function validateDiscardedAssignment(discarded:JsonInput){
 const keys=object(discarded)?Object.keys(discarded):[];
 if(keys.length!==5||!['requestId','messageRef','endedRef','approvalRef'].every(k=>keys.includes(k)&&text(discarded[k]))||
  !keys.includes('revision')||!revision(discarded.revision))fail('discarded assignment');
}
function json(value:JsonInput){try{const encoded=JSON.stringify(value);if(encoded===undefined)fail('JSON input');}catch{fail('JSON input');}}
export function legacyCooperativeRoleDenial(input:JsonInput){
 let ruleId;
 if(input?.actor?.role==='qa')ruleId='cooperative.verification-actor';
 else if(input?.arguments?.actor?.role==='qa'||input?.result?.data?.actor?.role==='qa')ruleId='cooperative.verification-independence';
 else if(input?.evidence?.kind==='finding'&&input.evidence.data?.actor?.role==='qa')ruleId='cooperative.finding-resolution';
 if(ruleId)return {decision:'deny',ruleIds:[ruleId],reason:'legacy_role_qa'};
}
export function validateCooperativeCommand(command:JsonInput){
 assertSecretFree(command);fields(command,['command','input']);const {input,command:name}=command;
 if(!['init','record','status','reconcile','prepare','result'].includes(name))fail('command');
 if(name==='status'){if(input!==undefined)fail('status takes no input');return command;}
 const resultStatement=name==='reconcile'||name==='result'&&input?.operation===undefined;
 const allowed=name==='init'?['mode','actor','selection','planningDepth']:name==='record'?['requestId','expectedRevision','actor','evidence']:resultStatement?['requestId','expectedRevision','actor','intentId','result']:['requestId','expectedRevision','actor','operation','taskId','arguments'];
 fields(input,allowed);json(input);
 // Recognize this input shape so command entry points can return the role denial.
 if(!actor(input.actor))fail('actor attestation');
 if(name==='init'){
  if(!['plan','no-plan','small-task'].includes(input.mode)||!object(input.selection)||!text(input.selection.messageRef)||!hash(input.selection.contentHash)||Object.keys(input.selection).some(k=>!['messageRef','contentHash'].includes(k)))fail('target selection');
  if(!validPlanningDepth(input.planningDepth))fail('planning depth');
  return command;
 }
 if(!text(input.requestId)||input.requestId.length>128||!revision(input.expectedRevision))fail('request identity or revision');
 if(name==='record'){
  fields(input.evidence,['kind','messageRef','data']);
  if(input.evidence.kind==='approval'&&input.evidence.data?.documentRevision!==undefined)validateDocumentRevision(input.evidence.data);
  if(input.evidence.kind==='assignment-end')validateAssignmentEnd(input.evidence.data);
  if(input.evidence.kind==='assignment-discard')validateAssignmentDiscard(input.evidence.data,'assignment discard');
  if(input.evidence.kind==='unresolved-disposition')validateUnresolvedDisposition(input.evidence.data);
  if(input.evidence.kind==='version-transition')validateVersionTransition(input.evidence.data);
  if(input.evidence?.data?.affectedTaskIds!==undefined&&(!Array.isArray(input.evidence.data.affectedTaskIds)||!input.evidence.data.affectedTaskIds.every(text)||new Set(input.evidence.data.affectedTaskIds).size!==input.evidence.data.affectedTaskIds.length))fail('affected task IDs');
  if(!statement(input.evidence)||!['note','approval','external-approval','document','scope','check','finding','review','acceptance-evidence','planner-stage','planner-evidence','planner-result','planner-review','target-preparation','assignment-end','assignment-discard','version-transition','unresolved-disposition'].includes(input.evidence.kind))fail('evidence');
  const depth=input.evidence.data?.targetPreparation?.depth;
  if(input.evidence.kind==='approval'&&typeof depth==='string'&&Object.hasOwn(LEGACY_PLANNING_DEPTHS,depth))fail('planning depth');
 }
 if(resultStatement){
  fields(input.result,['status','messageRef','data','notExecutedEvidence']);
  if(!text(input.intentId)||!statement(input.result)||!['succeeded','failed','unknown','mismatch','cancelled'].includes(input.result.status))fail('result evidence');
  if(input.result.status==='cancelled'&&(!object(input.result.notExecutedEvidence)||!text(input.result.notExecutedEvidence.messageRef)))fail('cancel requires not-executed evidence');
 }
 if((name==='prepare'||name==='result'&&!resultStatement)&&(!text(input.operation)||isLegacyOperation(input.operation)))fail('operation');
 return command;
}
const validStagingConnection=({finalFingerprint,stagingConnection:c}:JsonInput)=>exactFields(c,['fromFingerprint','toFingerprint','contentFingerprint','fileSetChanged','confirmCheckId'])&&
 hash(c.fromFingerprint)&&hash(c.toFingerprint)&&hash(c.contentFingerprint)&&c.fromFingerprint!==c.toFingerprint&&c.toFingerprint===finalFingerprint&&
 (c.fileSetChanged===true?text(c.confirmCheckId):c.fileSetChanged===false&&c.confirmCheckId===null);
export function validateCooperativeState(state:JsonInput,{allowLegacyOperations=true,preserveStoredOperations=false,legacyOperationsFrom}:{allowLegacyOperations?:boolean;preserveStoredOperations?:boolean;legacyOperationsFrom?:JsonInput}={}){
 if(!object(state)||state.workflowKind!=='cooperative'||state.contractVersion!==1||state.schemaVersion!==1||!revision(state.revision)||state.mode!=='plan')fail('explicit cooperative contract');
 validateWorkflowId(state.workflowId);
 if(!object(state.target)||!absolute(state.target.realpath)||!absolute(state.target.gitCommonDir)||!absolute(state.target.gitDir)||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(state.target.head)||!(state.target.branch===null||text(state.target.branch)))fail('target');
 if(!isVersions(state.versions))fail('versions');
 if(state.versionHistory!==undefined)validateVersionHistory(state.versionHistory,state.versions);
 if(!object(state.coverage)||state.coverage.provenance!=='operator-attested'||state.coverage.nativeVerified!==false||state.coverage.enforcement!=='cooperative')fail('coverage');
 for(const key of ['actors','selections','assignments','identities','leases','scopes','approvals','documents','tasks','requests','intents','results','checks','findings','acceptances','commits','audit','unresolved','records','targetHistory'])if(!Array.isArray(state[key]))fail(key);
 for(const assignment of state.assignments)if(assignment?.status==='ended'||assignment?.ended!==undefined)validateEndedAssignment(assignment.ended);
 for(const assignment of state.assignments)if(assignment?.status==='discarded'||assignment?.discarded!==undefined){
  if(assignment.status!=='discarded')fail('discarded assignment');
  validateDiscardedAssignment(assignment.discarded);
 }
 if(state.tasks.some((t:JsonInput)=>!object(t)||!text(t.id)||!Array.isArray(t.paths)||!Array.isArray(t.criteria)||!Array.isArray(t.requiredChecks)||!Array.isArray(t.dependencies))||new Set(state.tasks.map((t:JsonInput)=>t.id)).size!==state.tasks.length)fail('task contracts');
 if(state.tasks.some((t:JsonInput)=>(t.renewableBy!==undefined&&!text(t.renewableBy))||(t.renewalFloor!==undefined&&!revision(t.renewalFloor))))fail('task contracts');
 if(state.tasks.some(({followUp:f}:JsonInput)=>f!==undefined&&(!object(f)||Object.keys(f).length!==1||!Array.isArray(f.findingIds)||!f.findingIds.length||!f.findingIds.every(text)||new Set(f.findingIds).size!==f.findingIds.length)))fail('task contracts');
 if(state.commitObservations!==undefined&&(!Array.isArray(state.commitObservations)||state.commitObservations.some((o:JsonInput)=>!object(o)||o.source!=='local-git'||!text(o.intentId)||!revision(o.revision))))fail('commit observations');
 if(!revision(state.scopeVersion)||!revision(state.targetVersion))fail('scope/target version');
 if(!storedPlanningDepth(state.planningDepth))fail('planning depth');
 if(state.actors.some((a:JsonInput)=>!actor(a.actor)||a.source!=='operator-attested')||state.selections.some((s:JsonInput)=>s.source!=='operator-attested'||!text(s.messageRef)))fail('attestations');
 for(const key of ['scopes','approvals','documents','checks','findings','acceptances','commits'])if(state[key].some((entry:JsonInput)=>!object(entry)||entry.source!=='operator-attested'))fail('attestation source');
 if(state.audit.some((a:JsonInput)=>a?.delegation!==undefined&&!validDelegation(a.delegation)))fail('audit delegation');
 for(const key of ['checks','findings'])if(state[key].some((entry:JsonInput)=>entry.contentFingerprint!==undefined&&!hash(entry.contentFingerprint)))fail('content fingerprint');
 if(state.acceptances.some((a:JsonInput)=>a.documentEvidence!==undefined&&!validDocumentEvidence(a.documentEvidence,'stagedHash')))fail('acceptance document evidence');
 if(state.acceptances.some((a:JsonInput)=>a.finalFingerprint!==undefined&&!hash(a.finalFingerprint)))fail('acceptance final fingerprint');
 if(state.acceptances.some((a:JsonInput)=>a.stagingConnection!==undefined&&!validStagingConnection(a)))fail('acceptance staging connection');
 if(state.commits.some((c:JsonInput)=>c.documents!==undefined&&!validDocumentEvidence(c.documents,'contentHash')))fail('commit documents');
 if(state.records.some((r:JsonInput)=>!actor(r.actor)||r.source!=='operator-attested'||!text(r.kind)||!statement(r)))fail('records');
 for(const {kind,data} of state.records){
  if(data.documentRevision!==undefined)validateDocumentRevision(data);
  if(kind==='assignment-end')validateAssignmentEnd(data);
  if(kind==='assignment-discard')validateAssignmentDiscard(data,'discarded assignment');
  if(kind==='version-transition')validateVersionTransition(data);
  if(kind==='unresolved-disposition')validateUnresolvedDisposition(data);
 }
 for(const intent of state.intents)if(intent?.discarded!==undefined){
  if(intent.status!=='cancelled'||intent.operation!=='assign-agent')fail('discarded assignment');
  validateDiscardedAssignment(intent.discarded);
 }
 if(state.requests.some((r:JsonInput)=>!text(r.requestId)||!hash(r.requestFingerprint)||!object(r.decision))||new Set(state.requests.map((r:JsonInput)=>r.requestId)).size!==state.requests.length)fail('request replay');
 if(state.intents.some((i:JsonInput)=>!text(i.requestId)||!['prepared','succeeded','failed','unknown','mismatch','cancelled'].includes(i.status)||!hash(i.fingerprint))||new Set(state.intents.map((i:JsonInput)=>i.requestId)).size!==state.intents.length)fail('intents');
 if(state.results.some((r:JsonInput)=>!text(r.requestId)||!['succeeded','failed','unknown','mismatch','cancelled'].includes(r.status)||r.source!=='operator-attested'||!object(r.data)))fail('results');
 if(state.plannerLedger!==undefined){validatePlannerLedger(state.plannerLedger);if(state.plannerLedger.stages.some((stage:JsonInput)=>stage.workflowId!==state.workflowId||!Array.isArray(stage.artifacts)))fail('Planner workflow binding or artifacts');}
 for(const key of ['targetIntents','targetCheckpoints','targetTransitions','targetDocuments'])if(state[key]!==undefined&&!Array.isArray(state[key]))fail(key);
 const preparationIntents=state.targetIntents??[],checkpoints=state.targetCheckpoints??[],transitions=state.targetTransitions??[],documents=state.targetDocuments??[];
 if(new Set(preparationIntents.map((i:JsonInput)=>i.id)).size!==preparationIntents.length)fail('target intent identity');
 for(const intent of preparationIntents){try{validateTargetPreparationRecord('intent',intent);}catch{fail('target intent');}const approved=state.records.find((r:JsonInput)=>r.kind==='approval'&&r.messageRef===intent.approvalRef&&r.source==='operator-attested'&&r.actor?.role==='orchestrator'&&r.scopeVersion===intent.scopeVersion&&r.targetVersion===intent.sourceTargetVersion)?.data?.targetPreparation;if(intent.source!=='operator-attested'||intent.workflowId!==state.workflowId||!revision(intent.scopeVersion)||!hash(intent.sourceFingerprint)||!object(intent.sourceSnapshot)||!approved||['depth','selectionRef','kind','candidate','base','workflowId','firstStageId','sourceTargetVersion'].some(k=>k==='depth'?canonicalPlanningDepth(approved.depth)!==canonicalPlanningDepth(intent.depth):approved[k]!==intent[k])||JSON.stringify(approved.sourceTarget)!==JSON.stringify(intent.sourceTarget)||JSON.stringify(approved.documents)!==JSON.stringify(intent.documents))fail('target intent provenance');}
 for(const checkpoint of checkpoints){try{validateTargetPreparationRecord('checkpoint',{type:'checkpoint',...checkpoint});}catch{fail('target checkpoint');}if(checkpoint.source!=='operator-attested'||!text(checkpoint.messageRef)||!preparationIntents.some((i:JsonInput)=>i.id===checkpoint.intentId&&i.firstStageId===checkpoint.stageId)||!state.records.some((r:JsonInput)=>r.kind==='target-preparation'&&r.messageRef===checkpoint.messageRef&&r.source==='operator-attested'))fail('target checkpoint provenance');}
 for(const transition of transitions){const request=transition.validation?.request;try{validateTargetPreparationRecord('transition',request);}catch{fail('target transition');}if(!object(transition.target)||!text(transition.messageRef)||!Number.isSafeInteger(transition.targetVersion)||transition.targetVersion!==transition.sourceTargetVersion+1||request.intentId!==transition.intentId||request.checkpointRef!==transition.checkpointRef||!preparationIntents.some((i:JsonInput)=>i.id===transition.intentId)||!checkpoints.some((c:JsonInput)=>c.intentId===transition.intentId&&c.messageRef===transition.checkpointRef)||!state.records.some((r:JsonInput)=>r.kind==='target-preparation'&&r.messageRef===transition.messageRef&&r.source==='operator-attested'))fail('target transition provenance');}
 for(const document of documents){try{validateTargetPreparationRecord('destination',document);}catch{fail('target document');}if(document.sourceLink!=='operator-attested'||document.verification?.status!=='verified'||document.verification?.source!=='local-bytes'||!text(document.messageRef)||!transitions.some((t:JsonInput)=>t.intentId===document.intentId&&t.messageRef===document.transitionRef&&t.targetVersion===document.targetVersion)||!state.records.some((r:JsonInput)=>r.kind==='target-preparation'&&r.messageRef===document.messageRef&&r.source==='operator-attested'))fail('target document provenance');}
 assertSecretFree(state);json(state);
 const normalized=normalizeStoredOperations(state);
 if(!allowLegacyOperations&&normalized!==state&&(!legacyOperationsFrom||hasNewStoredOperationAliases(state,legacyOperationsFrom)))fail('legacy operation in new state');
 return preserveStoredOperations?state:normalized;
}
