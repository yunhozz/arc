import {validateGitPreflight,validateGitCommitResult} from './git-evidence.mjs';
export {validateGitPreflight,validateGitCommitResult} from './git-evidence.mjs';
import path from 'node:path';
import {hasExactPlanningKinds,planningDocumentKinds} from './schema.mjs';

// Workflow state, request and Git observation JSON; each field is validated before use.
type Dict=Record<string,any>;

const reconciliations=new WeakMap<object,{before:string;after:string;expected:string}>();
export function verifiedReconciliation(decision:object,state:unknown,next:unknown,expectedCommit?:unknown){const proof=reconciliations.get(decision);return !!proof&&proof.before===JSON.stringify(state)&&proof.after===JSON.stringify(next)&&(expectedCommit===undefined||proof.expected===JSON.stringify(expectedCommit));}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const oid=(value:unknown)=>typeof value==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const hash=(value:unknown)=>typeof value==='string'&&/^sha256:[a-f0-9]{64}$/.test(value);
const gitPath=(value:unknown)=>typeof value==='string'&&value.length>0&&!/[\\\x00\r\n:]/.test(value)&&!value.startsWith('/')&&!value.split('/').some(p=>!p||p==='.'||p==='..');
const validPaths=(values:unknown):values is string[]=>Array.isArray(values)&&values.every(gitPath)&&new Set(values).size===values.length;
const samePaths=(a:unknown,b:unknown)=>validPaths(a)&&validPaths(b)&&same([...a].sort(),[...b].sort());
const within=(base:string,file:string)=>{const relative=path.relative(base,file);return relative===''||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);};
const targetValid=(t:Dict)=>t&&path.isAbsolute(t.realpath)&&path.normalize(t.realpath)===t.realpath&&path.isAbsolute(t.gitCommonDir)&&oid(t.head)&&(t.branch===null||typeof t.branch==='string'&&t.branch);

/** Git-specific validation ONLY. Trusted adapters must separately satisfy T2
 * evaluate() role/identity/approval policy and transactWorkflow() persistence.
 * Inputs here are provider observations, never facts accepted from tool input.
 * Preflight permission does not mean execution or completed commit. */
export async function runGate({phase,state,request,gitEvidence,expectedCommit,result}={} as {phase:string;state:Dict;request:Dict;gitEvidence?:Dict;expectedCommit?:Dict;result?:Dict}){
 const hold=(reason:string,id='runtime.git-evidence')=>({decision:'hold',ruleIds:[id],reason,requiredEvidence:['observed-git-state'],expectedRevision:state?.revision??0,proposedTransition:null,coverage:{enforcement:'git-validation-only'}});
 const allow=(reason:string,extra:Dict={})=>({...hold(reason),decision:'allow',requiredEvidence:[],...extra});
 try{
  if(!state||!targetValid(state.target)||!Number.isSafeInteger(state.revision)||state.revision<0||!request||request.operation!=='commit'||typeof request.requestId!=='string'||!request.requestId||request.cwd!==state.target.realpath)return hold('Invalid Git gate input');
  const actors=state.identities?.filter((i:Dict)=>i.actorRef===request.actorRef);
  const leases=state.leases?.filter((l:Dict)=>l.actorRef===request.actorRef&&l.taskId===request.taskId&&l.status==='active');
  if(actors?.length!==1||actors[0].role!=='orchestrator'||actors[0].taskId!==request.taskId||leases?.length!==1)return hold('Only the observed active Orchestrator may request commit','git.specialists-deny');
  const task=state.tasks?.find((t:Dict)=>t.id===request.taskId);
  const d=request.descriptor;
  if(!task||!d||!['documents','task'].includes(d.kind)||!oid(d.parent)||!oid(d.indexTree)||!hash(d.fingerprint)||!validPaths(d.paths)||!d.paths.length||d.parent!==state.target.head||d.parent.length!==d.indexTree.length)return hold('Incomplete or stale commit descriptor');
  if(!Array.isArray(request.paths)||!samePaths(request.paths.map((file:unknown)=>{
   if(typeof file!=='string'||!path.isAbsolute(file)||!within(state.target.realpath,file)||path.normalize(file)!==file)throw Error('Requested path escapes target');
   return path.relative(state.target.realpath,file).split(path.sep).join('/');
  }),d.paths))return hold('Request paths differ from commit paths');
  if(d.kind==='documents'){
   if(state.mode!=='plan'||!hasExactPlanningKinds(state.documents,planningDocumentKinds(state.planningDepth))||!samePaths(d.paths,state.documents.map((x:Dict)=>x.gitPath)))return hold('Complete exact approved planning-document set required','runtime.docs-commit');
   for(const document of state.documents){
    const approvals=state.approvals?.filter((a:Dict)=>a.id===document.approvalRef);
    if(!hash(document.contentHash)||document.path!==path.join(state.target.realpath,...document.gitPath.split('/'))||approvals?.length!==1||!['user-message','human-confirmation'].includes(approvals[0].source)||!approvals[0].messageRef||approvals[0].contentHash!==document.contentHash)return hold('Approved document hash unavailable','runtime.docs-commit');
   }
  }else{
   const accepted=state.acceptances?.filter((a:Dict)=>a.taskId===task.id&&a.fingerprint===d.fingerprint&&state.identities.some((i:Dict)=>i.actorRef===a.actorRef&&i.role==='orchestrator'));
   if(task.status!=='accepted'||accepted?.length!==1||!task.criteria?.length||!same(accepted[0].criteria,task.criteria)||!Array.isArray(accepted[0].checkIds)||!task.requiredChecks?.every((id:string)=>accepted[0].checkIds.includes(id))||!Array.isArray(accepted[0].findingIds)||state.commits?.some((c:Dict)=>c.kind==='task'&&c.taskId===task.id))return hold('Exact accepted task diff required','git.orchestrator-accept-commit');
   const allowed=task.paths;
   if(!Array.isArray(allowed)||request.paths.some((file:string)=>!allowed.some((base:string)=>path.isAbsolute(base)&&within(base,file))))return hold('Commit contains another task or unrelated changes','git.orchestrator-accept-commit');
  }
  if(phase==='preflight'){
   const g=gitEvidence!;
   const dirty=[...g?.workingPaths??[],...g?.untrackedPaths??[]];
   const scope=d.kind==='documents'?state.documents.map((x:Dict)=>x.path):task.paths;
   const invalid=validateGitPreflight({target:state.target,descriptor:d,scope,gitEvidence:g});
   if(invalid)return hold(invalid);
   if(d.kind==='documents'){
    if(!Array.isArray(g.documents)||!samePaths(g.documents.map((x:Dict)=>x.gitPath),d.paths)||state.documents.some((document:Dict)=>!g.documents.some((observed:Dict)=>observed.gitPath===document.gitPath&&observed.path===document.path&&observed.contentHash===document.contentHash&&observed.observedHash===document.contentHash)))return hold('Observed document bytes differ from approved hashes','runtime.docs-commit');
   }
   return allow('Git preflight passed; observed commit result still required',{expectedCommit:{requestId:request.requestId,taskId:task.id,kind:d.kind,parent:d.parent,tree:d.indexTree,paths:[...d.paths],fingerprint:d.fingerprint,target:structuredClone(state.target),remainingPaths:[...new Set(dirty)].sort()}});
  }
  if(phase!=='reconcile')return hold('Unknown Git gate phase');
  const expected=expectedCommit!;
  if(!expected||expected.requestId!==request.requestId||expected.taskId!==task.id||expected.parent!==d.parent||expected.tree!==d.indexTree||expected.fingerprint!==d.fingerprint||!samePaths(expected.paths,d.paths)||expected.kind!==undefined&&expected.kind!==d.kind||expected.target!==undefined&&!same(expected.target,state.target))return hold('Preflight correlation unavailable');
  const invalid=validateGitCommitResult({target:state.target,expected,result,scope:d.kind==='documents'?state.documents.map((x:Dict)=>x.path):task.paths} as Parameters<typeof validateGitCommitResult>[0]);
  if(invalid)return hold(invalid);
  const next=structuredClone(state);next.target.head=result!.commit;
  next.commits=[...state.commits??[],{requestId:request.requestId,taskId:task.id,kind:d.kind,purpose:d.kind,expectedParent:expected.parent,expectedTree:expected.tree,commit:result!.commit,parent:result!.parent,tree:result!.tree,paths:[...result!.paths],fingerprint:d.fingerprint,actorRef:request.actorRef}];
  if(d.kind==='task')next.tasks.find((t:Dict)=>t.id===task.id).status='committed';
  else for(const document of next.documents)document.commit=result!.commit;
  const decision=allow('Observed commit matches preflight',{proposedTransition:next});
  reconciliations.set(decision,{before:JSON.stringify(state),after:JSON.stringify(next),expected:JSON.stringify(expected)});
  return decision;
 }catch(error){return hold('Git validation failed: '+(error as Error).message);}
}
