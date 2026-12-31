import {createHash,randomBytes} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,stat} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {openNoFollow} from './host-native.mjs';
import {validateCooperativeState} from './cooperative-schema.mjs';
import {resolveConfigHome} from './local-cli.mjs';
import {runtimeRegistryOf} from './platform-registry.mjs';
import {
 SEVERITIES,assignedFindings,composeTurnBrief,endsNativeTurn,fixRoundsUsed,isFinalStage,isReviewer,lastMessageAt,messageProblems,openQuestionIds,questionTurnScope,recipientOf,requestedChecks,
 reviewDiffPath,reviewTargets,secretFree,startPairRelay,turnFinalScope,turnFindingIds,turnMessage
} from './pair-relay.mjs';
import {
 PAIR_KINDS,PairError,appendMessage,createPairRecord,createPairToken,currentGeneration,isLivePair,listControls,listPairs,markSeen,matchPairToken,nativeWriterBusy,
 pairDirectory,pairIdOfToken,pairOfDispatch,pairSlotHolds,prunePairs,readControlResult,readMessage,readPairRecord,readRelayHeartbeat,
 readSeen,validatePairRecord,writeBrief,writeControl,writePairRecord,type PairKind,type PairMember,type PairMessage,type PairRecord,type PairRound
} from './pair-store.mjs';
import {loadPairReferences} from './pair-reference.mjs';
import {cancelRoleDispatch,leaseTargetPlatform,placeholderAgentId,resumeRoleDispatch,runBridgeDispatch} from './role-bridge.mjs';
import {DEFAULT_POLICY,PAIR_CONTROL_ACK_MS,PAIR_EXTEND_MAX_MINUTES,PAIR_WAIT_GRACE_MS,SUPERVISOR_LOST_MS,type RoutingPolicy} from './role-dispatch-policy.mjs';
import {listLeases,type Lease,NON_TERMINAL_STATES,readHostLimits,readRepositoryRecord,readWorktreeRecord,sameRepositoryLease} from './role-dispatch-store.mjs';
import {pathsOverlap,resolveWorktree,snapshotWorktree} from './role-observe.mjs';
import {finalTesterCheckOf,hasRoutingMarker,isFinalTesterLease,locateAnchorHome,readActivation,readRevision,resolveRuntimeHomes,withRoutingLock,type RoutingContext} from './role-routing.mjs';
import {processAlive} from './role-supervisor.mjs';
import {inspectPath,within,workflowStatePath} from './scope.mjs';
import {fingerprintRequest} from './store.mjs';
import {readContentFingerprint,readCooperativeChanges} from './verification.mjs';

const PAIR_BRIEF_MAX_BYTES=196608;

type Dict=Record<string,any>;
type Request={context:RoutingContext;input:Dict};
type ToolRequest={userHome:string;env:NodeJS.ProcessEnv;input:unknown};
type Changes={contentMatches:boolean;requiredChecksPassed:boolean;openFindingIds:string[];outOfScopePaths:string[]};
type PairDeps={now?:()=>number;sleep?:(ms:number)=>Promise<void>;startRelay?:typeof startPairRelay;run?:typeof runBridgeDispatch;resume?:typeof resumeRoleDispatch;hostOs?:NodeJS.Platform;policy?:RoutingPolicy;readChanges?:()=>Promise<Changes>};
type Problem={field:string;problem:string;expected:string};
export const PAIR_COMMANDS=['pair-open','pair-status','pair-control'] as const;
/** The longest role turn, 60 minutes, and 5 more. */
const PAIR_STATUS_WAIT_MAX_MS=3900000;
const PAIR_PLATFORMS=['claude','codex'];
const FIXER=['arc_implementer','fixer','now'];
const TASK_PAIR=[FIXER,['arc_tester','judge','now','on-demand']];
const ASKING_PLANNER=['arc_planner','asker','now','resume'],SCOUTER=['arc_scouter','answerer','on-demand'],ARCHITECT=['arc_architect','answerer','resume'];
/** A question pair has one or two answerers. Only a Planner asks an Architect. */
const QUESTION_PAIRS=[[ASKING_PLANNER,SCOUTER],[ASKING_PLANNER,ARCHITECT],[ASKING_PLANNER,SCOUTER,ARCHITECT],[['arc_architect','asker','now','resume'],SCOUTER]];
const isQuestionKind=(kind:unknown)=>kind==='draft-questions'||kind==='review-observation';
/** A Reviewer asks the ended final Tester. */
const OBSERVATION_PAIR=[['arc_reviewer','asker','now'],['arc_tester','answerer','resume']];
/** Role, part and allowed starts of every member of a fix pair, by kind and record mode. */
const COMPOSITIONS:Dict={
 'task-fix':{cooperative:TASK_PAIR,'pair-only':TASK_PAIR},
 'final-test-fix':{cooperative:[FIXER,['arc_tester','judge','on-demand']]},
 'review-fix':{
  cooperative:[FIXER,['arc_reviewer','judge','resume'],['arc_tester','confirmer','resume']],
  'pair-only':[FIXER,['arc_tester','chain','on-demand','resume'],['arc_reviewer','judge','resume']]
 }
};

const object=(value:unknown):value is Dict=>!!value&&typeof value==='object'&&!Array.isArray(value);
const text=(value:unknown):value is string=>typeof value==='string'&&!!value.trim();
const agentIdText=(value:unknown)=>typeof value==='string'&&/^[^\s\p{Cc}]{1,128}$/u.test(value)&&!placeholderAgentId(value);
const dispatchIdText=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(value);
const AGENT_ID_FORM='the agent ID that the spawn returned: 1 to 128 characters without spaces or control characters, not a placeholder';
const DISPATCH_ID_FORM='dispatch ID from prepare-dispatch';
const pairId=(value:unknown):value is string=>typeof value==='string'&&/^pair-[a-f0-9]{12}$/.test(value);
const requestId=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9._-]{1,128}$/.test(value)&&!value.endsWith('.result');
const memberEndPrefix='member-ended-';
const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(text);
const integer=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max;
const safePath=(value:string)=>!path.isAbsolute(value)&&!/[\\\r\n\0]/.test(value)&&value.replace(/\/$/,'').split('/').every(part=>part&&part!=='.'&&part!=='..');
const sha256=(value:unknown)=>typeof value==='string'&&/^sha256:[0-9a-f]{64}$/.test(value);
const safeDirectory=(value:unknown)=>text(value)&&!path.win32.isAbsolute(value)&&safePath(value);
const at=(now:number)=>new Date(now).toISOString();
const clock=(deps:PairDeps)=>deps.now??Date.now;
const pause=(deps:PairDeps,ms:number)=>(deps.sleep??sleep)(ms);
const problem=(field:string,expected:string):Problem=>({field,problem:'invalid_value',expected});
const reply=(decision:string,code?:string,extra:Dict={}):Dict=>({decision,...(code?{reasons:[{code}]}:{}),...extra});
const invalid=(invalidFields:Problem[])=>reply('deny','invalid_request',{invalidFields});
const toolError=(code:string,invalidFields?:Problem[])=>({error:{code,message:code.replaceAll('_',' '),...(invalidFields?{invalidFields}:{})}});
const optional=(value:Dict,key:string,valid:(input:unknown)=>boolean)=>!Object.hasOwn(value,key)||valid(value[key]);
const allowedKeys=(value:Dict,keys:string[])=>Object.keys(value).every(key=>keys.includes(key));

const composed=(rows:string[][],members:Dict[])=>rows.length===members.length&&
 rows.every(([role,part,...starts])=>members.some(member=>member.role===role&&member.part===part&&starts.includes(member.start)));

const validReference=(value:unknown)=>object(value)&&allowedKeys(value,['path','version','sha256'])&&
 safeDirectory(value.path)&&!value.path.endsWith('/')&&(text(value.version)||Number.isSafeInteger(value.version))&&sha256(value.sha256);

const uniqueItems=(value:unknown,valid:(item:Dict)=>boolean)=>Array.isArray(value)&&value.length>0&&value.every(item=>object(item)&&text(item.id)&&valid(item))&&new Set(value.map(item=>item.id)).size===value.length;
const validChecks=(value:unknown)=>uniqueItems(value,item=>allowedKeys(item,['id','descriptor'])&&object(item.descriptor));

/** What an observation may run: approved checks only. It searches no folders and no web. */
function checkObservation({checks,questionScope:scope}:Dict,check:(field:string,ok:boolean,expected:string)=>void){
 const valid=validChecks(checks);
 check('checks',valid,'checks with unique IDs and descriptors');
 check('questionScope',object(scope)&&allowedKeys(scope,['directories','web','checkIds'])&&Array.isArray(scope.directories)&&!scope.directories.length&&
  scope.web===false&&strings(scope.checkIds)&&scope.checkIds.length>0&&(!valid||scope.checkIds.every(id=>checks.some((item:Dict)=>item.id===id))),
  'empty directories, web false and at least one ID of checks in checkIds');
}

/** What only a question pair has: its members, approved documents and search scope. */
function checkQuestions(input:Dict,check:(field:string,ok:boolean,expected:string)=>void){
 const {recordMode,members,references,questionScope:scope}=input;
 const answers=(role:string)=>Array.isArray(members)&&members.some(value=>object(value)&&value.role===role&&value.part==='answerer');
 check('recordMode',recordMode==='pair-only','pair-only for this kind');
 check('references',Array.isArray(references)&&references.every(validReference)&&(references.length>0||!answers('arc_architect')),
  'path, version and sha256 of the approved documents, at least one for arc_architect');
 if(input.kind==='review-observation'){checkObservation(input,check);return;}
 check('questionScope',object(scope)&&allowedKeys(scope,['directories','web','checkIds'])&&
  Array.isArray(scope.directories)&&scope.directories.every(safeDirectory)&&(scope.directories.length>0||!answers('arc_scouter'))&&
  typeof scope.web==='boolean'&&Array.isArray(scope.checkIds)&&!scope.checkIds.length,
  'directories as relative paths, at least one for arc_scouter, web as a boolean and empty checkIds');
}

/** What only a fix pair has. A question pair neither changes nor judges files. */
function checkFix(input:Dict,modes:Dict|null,check:(field:string,ok:boolean,expected:string)=>void){
 const {kind,recordMode}=input;
 check('criteria',uniqueItems(input.criteria,item=>allowedKeys(item,['id','text','deferToFinal'])&&text(item.text)&&optional(item,'deferToFinal',value=>typeof value==='boolean')),'criteria with unique IDs');
 check('checks',validChecks(input.checks),'checks with unique IDs and descriptors');
 if(modes&&kind!=='task-fix')check('findings',uniqueItems(input.findings,item=>allowedKeys(item,['id','severity','verifyVia'])&&SEVERITIES.includes(item.severity)&&
  optional(item,'verifyVia',value=>kind==='review-fix'&&recordMode==='pair-only'&&['tester','direct'].includes(value as string))),'findings with unique IDs and severities');
 else check('findings',optional(input,'findings',value=>Array.isArray(value)&&!value.length),'no findings for this kind');
 check('allowedPaths',strings(input.allowedPaths)&&input.allowedPaths.length>0&&input.allowedPaths.every(safePath)&&new Set(input.allowedPaths).size===input.allowedPaths.length,'unique relative paths');
}

/** What the relay prepares for an on-demand bridge Tester. A task pair keeps the task of the pair by itself. */
const preparedAs=({kind,taskId}:Dict,{part,prepare}:Dict)=>kind==='final-test-fix'
 ?prepare.taskId==='final'&&prepare.mode==='final'&&prepare.finalScope==='recheck'
 :part!=='chain'||prepare.mode==='task'&&(prepare.taskId===undefined||prepare.taskId===taskId);

/** The relay prepares a native member too, but only the Orchestrator can add UI materials to its brief or start a service for it. */
function nativePrepareProblems(input:Dict):Problem[]{
 const problems:Problem[]=[];
 for(const [index,value] of (input.members as Dict[]).entries()){
  if(value.route!=='native'||value.prepare===undefined)continue;
  const {uiSurfaces,toolAccess}=value.prepare,asksSurfaces=['arc_implementer','arc_tester'].includes(value.role);
  if(value.start!=='on-demand'||value.dispatchId!==undefined||!preparedAs(input,value))problems.push(problem('members','on-demand native preparation'));
  if(asksSurfaces?!isDeepStrictEqual(uiSurfaces,['none']):uiSurfaces!==undefined)
   problems.push(problem(`members[${index}].prepare.uiSurfaces`,asksSurfaces?'["none"]':'no uiSurfaces for this role'));
  if(toolAccess!==undefined&&toolAccess!==null)problems.push(problem(`members[${index}].prepare.toolAccess`,'absent or null'));
 }
 return problems;
}

export function pairInputProblems(command:string,input:unknown):Problem[]{
 if(!object(input))return [problem('input','JSON object')];
 const problems:Problem[]=[];
 const check=(field:string,ok:boolean,expected:string)=>{if(!ok)problems.push(problem(field,expected));};
 let keys:string[];
 if(command==='pair-status'){
  keys=['pairIds','view','waitMs'];
  check('pairIds',optional(input,'pairIds',value=>Array.isArray(value)&&value.every(pairId)),'pair ID array');
  check('view',optional(input,'view',text),'view string');
  check('waitMs',optional(input,'waitMs',value=>integer(value,0,PAIR_STATUS_WAIT_MAX_MS)),`integer from 0 through ${PAIR_STATUS_WAIT_MAX_MS}`);
 }else if(command==='pair-control'){
  const action=input.action;
  keys=['pairId','requestId','action',...(action==='resume'?['note','extendMinutes']:action==='attach'?['role','agentId','dispatchId']:action==='reissue_token'?['role']:[])];
  check('pairId',pairId(input.pairId),'pair ID');
  check('requestId',requestId(input.requestId)&&!input.requestId.startsWith(memberEndPrefix),'request ID');
  check('action',['pause','resume','attach','reissue_token','cancel'].includes(action),'supported action');
  if(action==='resume'){
   check('note',optional(input,'note',value=>text(value)&&Buffer.byteLength(value)<=32768),'nonempty note up to 32768 bytes');
   check('extendMinutes',optional(input,'extendMinutes',value=>integer(value,1,PAIR_EXTEND_MAX_MINUTES)),'integer from 1 through 60');
  }
  if(action==='attach'||action==='reissue_token')check('role',text(input.role),'role');
  if(action==='attach'){
   check('agentId',optional(input,'agentId',agentIdText),AGENT_ID_FORM);
   check('dispatchId',optional(input,'dispatchId',dispatchIdText),DISPATCH_ID_FORM);
  }
 }else{
  const {kind,recordMode}=input,modes=Object.hasOwn(COMPOSITIONS,String(kind))?COMPOSITIONS[kind]:null;
  const watching=kind==='review-observation',questions=isQuestionKind(kind),plainTask=kind==='task-fix'&&recordMode==='cooperative';
  keys=['requestId','kind','recordMode','taskId','hostPlatform','executionEnvironment','delegatedBy','members',
   ...(questions?[...(watching?['checks']:[]),'references','questionScope']:['criteria','checks',...(plainTask?[]:['findings']),'allowedPaths']),...(watching?[]:['limits']),'previousPairId'];
  check('requestId',requestId(input.requestId),'request ID');
  check('kind',(PAIR_KINDS as readonly unknown[]).includes(kind),PAIR_KINDS.join(', '));
  for(const field of ['recordMode','taskId','hostPlatform','executionEnvironment'])check(field,text(input[field]),'nonempty string');
  check('delegatedBy',object(input.delegatedBy)&&allowedKeys(input.delegatedBy,['actorId','messageRef'])&&text(input.delegatedBy.actorId)&&text(input.delegatedBy.messageRef),'actorId and messageRef');
  const members=input.members;
  check('members',Array.isArray(members)&&[2,3].includes(members.length)&&members.every(value=>object(value)&&
   allowedKeys(value,['role','part','route','start','dispatchId','agentId','prepare','brief','platform'])&&
   ['native','bridge'].includes(value.route)&&optional(value,'dispatchId',text)&&optional(value,'agentId',text)&&optional(value,'platform',text)&&
   (value.route!=='bridge'||text(value.brief)&&Buffer.byteLength(value.brief)<=262144)&&
   optional(value,'prepare',object)&&optional(value,'brief',text))&&
   (!questions||(watching?[OBSERVATION_PAIR]:QUESTION_PAIRS).some(rows=>composed(rows,members)))&&
   (!modes||composed((['cooperative','pair-only'].includes(recordMode)?modes[recordMode]:modes.cooperative)??[],members)),'members of this kind and record mode');
  if(Array.isArray(members))for(const [index,value] of members.entries()){
   if(!object(value))continue;
   if(text(value.agentId))check(`members[${index}].agentId`,agentIdText(value.agentId),AGENT_ID_FORM);
   if(text(value.dispatchId))check(`members[${index}].dispatchId`,dispatchIdText(value.dispatchId),DISPATCH_ID_FORM);
  }
  if(questions)checkQuestions(input,check);
  else checkFix(input,modes,check);
  check('limits',optional(input,'limits',value=>object(value)&&allowedKeys(value,['maxFixRounds','maxRequests','maxReads'])&&
   optional(value,'maxFixRounds',item=>item===3)&&optional(value,'maxRequests',item=>integer(item,1,10))&&
   optional(value,'maxReads',item=>item===null&&!questions||integer(item,1,200))),'pair limits');
  check('previousPairId',optional(input,'previousPairId',pairId),'pair ID');
 }
 for(const key of Object.keys(input))if(!keys.includes(key))problems.push({field:/^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key)&&!pairIdOfToken(key)?key:'<unrecognized key>',problem:'not_allowed',expected:'accepted input key'});
 return problems;
}

async function readState(target:{gitCommonDir:string},workflowId:string){
 const file=await openNoFollow(await workflowStatePath(target,workflowId),constants.O_RDONLY);
 try{return validateCooperativeState(JSON.parse(await file.readFile('utf8') as string));}
 finally{await file.close();}
}

async function registration(userHome:string){
 try{
  const file=await openNoFollow(path.join(userHome,'.arc/mcp/config.json'),constants.O_RDONLY);
  try{return JSON.parse(await file.readFile('utf8') as string).pairRegistrations??{};}
  finally{await file.close();}
 }catch{return {};}
}

function openResult(pair:PairRecord,extra:Dict={}){
 return reply('allow',undefined,{pairId:pair.pairId,state:pair.state,recordMode:pair.recordMode,relay:pair.relay,...extra});
}

async function endPair(userHome:string,pairId:string,end:'relay_failed'|'member_cancelled',now:()=>number){
 // A relay claim can land between reading the owner and publishing the record.
 const retries=end==='relay_failed'?2:1;
 for(let attempt=0;;attempt++){
  try{
   const owner=await currentGeneration(userHome,pairId);
   if(end==='member_cancelled'&&owner&&processAlive(owner))return;
   const generation=owner?.generation??0;
   const pair=await readPairRecord(userHome,pairId);
   if(!pair||end==='member_cancelled'&&!isLivePair(pair))return;
   await writePairRecord(userHome,{...pair,state:end==='relay_failed'?'failed':'cancelled',endReason:end,
    pauseReason:null,turn:null,attention:null,pausePending:null,relay:{...pair.relay,generation}},{generation,now:now()});
   return;
  }catch(error){
   if(!(error instanceof PairError)||error.code!=='generation_superseded'||attempt===retries)throw error;
  }
 }
}

/** A link is a file for Git, so no part of the path is followed. */
async function pathType(root:string,file:string):Promise<'directory'|'file'|null>{
 let current=root,type:'directory'|'file'|null=null;
 for(const part of file.replace(/\/$/,'').split('/')){
  if(type==='file')return null;
  current=path.join(current,part);
  const entry=await lstat(current).catch(()=>null);
  if(!entry)return null;
  type=entry.isDirectory()?'directory':'file';
 }
 return type;
}

/** The first approved document that is not the approved version. A link is not followed. */
async function changedReference(root:string,references:Dict[]):Promise<string|null>{
 for(const reference of references){
  const filename=path.join(root,reference.path);
  try{
   await inspectPath(filename);
   const file=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
   try{if('sha256:'+createHash('sha256').update(await file.readFile()).digest('hex')!==reference.sha256)return reference.path;}
   finally{await file.close();}
  }catch{return reference.path;}
 }
 return null;
}

/** Without an assignment lease, the workflow state decides whether a standalone fix pair keeps cooperative records. */
async function standaloneRecordHold(target:{gitCommonDir:string},workflowId:string,{kind,recordMode,taskId}:Dict):Promise<Dict|null>{
 if(recordMode!=='pair-only')return null;
 let state:Dict|null;
 try{state=await readState(target,workflowId);}
 catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')return reply('hold','records_required');
  state=null;
 }
 if(state?.tasks.some((item:Dict)=>item.id===taskId))return reply('hold','pair_unavailable',{detail:'record_mode_unsupported'});
 return state&&kind==='task-fix'?reply('hold','records_required'):null;
}

/** Why the cooperative records do not describe this final-stage pair, or null. */
function followUpProblem(state:Dict,task:Dict,{kind,findings}:Dict):string|null{
 const ids:string[]=findings.map((item:Dict)=>item.id),followUp:string[]=task.followUp?.findingIds??[];
 if(!followUp.length||task.status!=='pending')return 'follow_up_required';
 if(ids.length!==followUp.length||ids.some(id=>!followUp.includes(id)))return 'findings_mismatch';
 const own=state.findings.filter((item:Dict)=>ids.includes(item.id));
 if(own.length!==ids.length||own.some((item:Dict)=>item.origin!==(kind==='review-fix'?'final-review':'final-test')))return 'finding_origin_mismatch';
 const open=state.findings.filter((item:Dict)=>item.scope==='final'&&item.status!=='closed');
 if(open.some((item:Dict)=>!ids.includes(item.id)))return 'other_final_findings_open';
 return open.length?null:'findings_closed';
}

/** A reservation for the work that this member does in the pair. */
function reservedFor(lease:Lease,{part}:Dict,{kind,taskId}:Dict){
 if(lease.state!=='reserved')return false;
 if(kind==='final-test-fix'&&part==='judge')return lease.taskId==='final'&&lease.gate?.finalScope==='recheck';
 return lease.taskId===taskId&&(part!=='chain'||lease.gate?.mode==='task');
}

/** Resuming the Tester moves its lease time, so a later pair keeps the state that its first pair saved. */
const snapshotOf=(pairs:PairRecord[],{dispatchId,state,updatedAt}:Lease)=>
 pairs.flatMap(pair=>pair.members).find(member=>member.dispatchId===dispatchId&&member.gateSnapshot)?.gateSnapshot??{state,updatedAt};

/** The final Tester that an observation pair asks. */
const observes=(member:Dict)=>member.role==='arc_tester'&&member.part==='answerer';

/** An ended conversation that the pair can continue. */
function resumable(lease:Lease,member:Dict,{taskId,revision}:{taskId:string;revision:string}){
 if(lease.state!=='completed'||(lease.route==='bridge'?!lease.sessionId||lease.revision!==revision:
  !lease.nativeAgentId||member.agentId!==undefined&&member.agentId!==lease.nativeAgentId))return false;
 if(member.part==='confirmer'||observes(member))return isFinalTesterLease(lease);
 return member.part!=='chain'||lease.taskId===taskId;
}

/** Whether this is the final Tester that the Reviewer gate accepts now. */
async function acceptedFinalTester({anchor,leases,pairs,workflowId,repository,dispatchId}:{anchor:string;leases:Lease[];pairs:PairRecord[];workflowId:string;repository:string;dispatchId:string}){
 const own:Lease[]=[];
 for(const lease of leases)if(lease.workflowId===workflowId&&sameRepositoryLease({lease,record:await readRepositoryRecord(anchor,lease.dispatchId),repository}))own.push(lease);
 const {check}=finalTesterCheckOf({leases:own,workflowId,pairs:pairs.filter(pair=>pair.target.gitCommonDir===repository)});
 return check.satisfiedBy===dispatchId||check.correctionLoop?.finalTesterDispatchId===dispatchId;
}

export async function openPair({context,input}:Request,deps:PairDeps={}):Promise<Dict>{
 const problems=pairInputProblems('pair-open',input);
 if(problems.length)return invalid(problems);
 const {userHome,cwd,workflowId}=context;
 if(!userHome||!cwd||!workflowId)return reply('hold','records_required');
 const {hostPlatform:host,executionEnvironment:environment}=input;
 context={...context,hostPlatform:host,executionEnvironment:environment};
 const fingerprint=fingerprintRequest({cwd,workflowId,input});
 const existing=(pairs:PairRecord[])=>pairs.find(pair=>pair.workflowId===workflowId&&pair.cwd===cwd&&pair.requestId===input.requestId);
 const replay=(pair:PairRecord)=>pair.requestFingerprint===fingerprint?openResult(pair):reply('deny','pair_exists');
 const prior=existing((await listPairs(userHome)).pairs);
 if(prior)return replay(prior);
 const unsupported=(detail:string)=>reply('hold','pair_unavailable',{detail});
 const questions=isQuestionKind(input.kind);
 if(!['cooperative','pair-only'].includes(input.recordMode))return unsupported('record_mode_unsupported');
 const taskPair=input.kind==='task-fix',recordless=input.recordMode==='pair-only';
 if((deps.hostOs??process.platform)==='win32')return unsupported('os_unsupported');
 if(!PAIR_PLATFORMS.includes(host)||environment!==host+'-cli')return unsupported('host_unsupported');
 const homes=resolveRuntimeHomes(context);
 // A standalone pair locks and counts in the home of its host, and reads no lease that an earlier setup left there.
 let anchor:string,standalone:boolean;
 try{
  standalone=!await hasRoutingMarker(homes[host]);
  anchor=standalone?homes[host]:await locateAnchorHome({host,homes});
  if(!(await stat(anchor)).isDirectory())return reply('hold','activation_unverified');
 }catch{return reply('hold','activation_unverified');}
 const runtimePlatforms=runtimeRegistryOf(context);
 const leaseOptions={runtimePlatforms};
 let config:Awaited<ReturnType<typeof readActivation>>|null=null;
 if(!standalone)try{
  const revision=await readRevision(homes,{anchorHome:anchor,runtimePlatforms});
  config=await readActivation(homes,revision,{anchorHome:anchor,host,runtimePlatforms});
 }catch{return reply('hold','activation_unverified');}
 if(standalone&&input.members.some((value:Dict)=>value.route==='bridge'))return unsupported('standalone_native_only');
 const platformOf=(value:Dict):string=>config?config.roles[value.role].platform:host;
 if(input.members.some((value:Dict)=>!PAIR_PLATFORMS.includes(platformOf(value))))return unsupported('member_resume_unsupported');
 if(input.members.some((value:Dict)=>value.route!==(platformOf(value)===host?'native':'bridge')||
  value.platform!==undefined&&value.platform!==platformOf(value)))return invalid([problem('members',standalone?'the platform of the host':'route and platform from active routing')]);
 if(standalone&&input.members.some((value:Dict)=>value.dispatchId!==undefined||value.prepare!==undefined||value.start==='resume'&&value.agentId===undefined))
  return invalid([problem('members','no dispatchId or prepare without active routing, and the agentId of a resumed role')]);
 const unprepared=nativePrepareProblems(input);
 if(unprepared.length)return invalid(unprepared);
 if(input.members.some((value:Dict)=>value.route==='native')){
  const entries=await registration(userHome);
  if(entries[host]?.state==='user_entry')return unsupported('pair_server_user_entry');
  if(entries[host]?.state!=='registered')return unsupported('pair_server_not_registered');
 }
 const target=await resolveWorktree(cwd).catch(()=>null);
 if(!target?.gitCommonDir||!target.realpath||!target.head)return reply('hold','records_required');
 const {criteria=[],checks=[],findings=[],allowedPaths=[],references=[],questionScope=null}=input;
 for(const file of allowedPaths as string[]){
  const type=await pathType(target.realpath,file);
  if(type&&(type==='directory')!==file.endsWith('/'))return invalid([problem('allowedPaths','existing directories with a final / and existing files without one')]);
 }
 if(await changedReference(target.realpath,references)!==null)return invalid([problem('references','approved documents with their present sha256')]);
 if(standalone&&!questions){
  const held=await standaloneRecordHold({gitCommonDir:target.gitCommonDir},workflowId,input);
  if(held)return held;
 }
 if(!recordless){
  const state=await readState({gitCommonDir:target.gitCommonDir},workflowId).catch(()=>null);
  const task=state?.tasks.find((item:Dict)=>item.id===input.taskId);
  const paths=input.allowedPaths.map((file:string)=>path.resolve(target.realpath,file)).sort();
  if(!task||!state||state.target.realpath!==target.realpath||state.target.head!==target.head||
   !state.intents.some((intent:Dict)=>intent.operation==='assign-agent'&&intent.status==='prepared'&&intent.taskId===input.taskId&&
    isDeepStrictEqual([...new Set(intent.paths??[])].sort(),paths)))return reply('hold','records_required');
  if(taskPair&&!isDeepStrictEqual(task.requiredChecks,input.checks.map((item:Dict)=>item.descriptor)))return invalid([problem('checks','registered required checks')]);
  const detail=taskPair?null:followUpProblem(state,task,input);
  if(detail)return reply('hold','records_required',{detail});
 }
 // Read before the pair exists, so that a pair never opens without the rules of its bridge members.
 const attachments=new Map<string,string>();
 for(const [index,value] of (input.members as Dict[]).entries()){
  if(value.route!=='bridge')continue;
  const references=await loadPairReferences({hostHome:homes[host],role:value.role});
  if(references===null)return unsupported('pair_reference_unavailable');
  if(Buffer.byteLength(value.brief)+Buffer.byteLength(references)>PAIR_BRIEF_MAX_BYTES)
   return invalid([problem(`members[${index}].brief`,'at most 196608 bytes together with the texts that ARC attaches')]);
  attachments.set(value.role,references);
 }
 let publishedId:string|undefined;
 const create=async()=>{
  const {pairs}=await listPairs(userHome);
  const prior=existing(pairs);if(prior)return {result:replay(prior)};
  const previous=questions&&input.previousPairId?pairs.find(pair=>pair.pairId===input.previousPairId):null;
  if(previous!==null&&(!previous||isLivePair(previous)||previous.workflowId!==workflowId||previous.kind!==input.kind||previous.taskId!==input.taskId))
   return {result:invalid([problem('previousPairId','ended pair of the same workflow, kind and task')])};
  const live=pairs.filter(isLivePair),now=clock(deps)(),id='pair-'+randomBytes(6).toString('hex');
  const freshLeases=standalone?[]:await listLeases(anchor,leaseOptions);
  const tokens:Record<string,string>={},watch=createPairToken(id);
  const members:PairMember[]=[];
  let routingRevision:string|null=null;
  for(const value of input.members as Dict[]){
   const lease=freshLeases.find(item=>item.dispatchId===value.dispatchId),resumed=value.start==='resume';
   const agentId=value.agentId??(resumed?lease?.nativeAgentId:null)??null;
   if(live.some(pair=>pair.members.some(member=>value.dispatchId&&value.dispatchId===member.dispatchId||agentId&&agentId===member.agentId)))return {result:reply('deny','member_in_other_pair')};
   if(config&&(value.start!=='on-demand'||value.dispatchId)&&
    (!lease||(resumed?!resumable(lease,value,{taskId:input.taskId,revision:config.revision}):!reservedFor(lease,value,input))||
     lease.role!==value.role||lease.workflowId!==workflowId||
     lease.route!==value.route||lease.hostPlatform!==host||lease.executionEnvironment!==environment||
     leaseTargetPlatform(lease,runtimePlatforms)!==platformOf(value)||
     !sameRepositoryLease({lease,record:await readRepositoryRecord(anchor,lease.dispatchId),repository:target.gitCommonDir})))return {result:reply('hold','member_not_ready')};
   if(config&&observes(value)&&!await acceptedFinalTester({anchor,leases:freshLeases,pairs,workflowId,repository:target.gitCommonDir!,dispatchId:value.dispatchId}))
    return {result:reply('hold','member_not_ready')};
   if(config&&value.part==='fixer'){
    // A task pair whose records exist may keep them, as before. Every other pair follows the assignment.
    const planOmitted=lease!.gate?.kind==='plan-omitted';
    if(recordless?!planOmitted:planOmitted&&!taskPair)return {result:unsupported('record_mode_unsupported')};
   }
   if(!resumed)routingRevision=lease?.revision??routingRevision;
   const issued=value.route==='native'?createPairToken(id):null;
   if(issued)tokens[value.role]=issued.token;
   members.push({role:value.role,part:value.part,route:value.route,platform:platformOf(value),start:value.start,dispatchId:value.dispatchId??null,
    agentId,prepare:value.prepare??null,tokenHash:issued?.hash??null,attached:!resumed&&value.agentId?at(now):null,absences:0,endedAt:null,
    gateSnapshot:(value.part==='confirmer'||observes(value))&&lease?snapshotOf(pairs,lease):null});
  }
  const sameWorktree=live.filter(pair=>pair.target.realpath===target.realpath);
  if(sameWorktree.some(pair=>pathsOverlap(pair.allowedPaths,allowedPaths)))return {result:reply('hold','allowed_paths_overlap')};
  const nativeWriter=(items:PairMember[])=>items.some(item=>item.role==='arc_implementer'&&item.route==='native');
  const hasBridge=(items:PairMember[])=>items.some(item=>item.route==='bridge');
  const active=freshLeases.filter(lease=>NON_TERMINAL_STATES.includes(lease.state));
  const working=active.filter(lease=>lease.state!=='reserved');
  // A bridge member of a question pair reads the worktree only while it runs.
  const bridgeWorks=(pair:PairRecord)=>isQuestionKind(pair.kind)
   ?pair.members.some(item=>item.route==='bridge'&&working.some(lease=>lease.dispatchId===item.dispatchId)):hasBridge(pair.members);
  const writers=questions&&hasBridge(members)?await Promise.all(working.filter(lease=>lease.route==='native'&&lease.role==='arc_implementer')
   .map(async({dispatchId})=>({dispatchId,gitCommonDir:(await readRepositoryRecord(anchor,dispatchId))?.repository??null}))):null;
  if(writers?nativeWriterBusy({pairs,writers,target:{realpath:target.realpath!,gitCommonDir:target.gitCommonDir!}})
   :sameWorktree.some(pair=>nativeWriter(pair.members)&&hasBridge(members)||nativeWriter(members)&&bridgeWorks(pair)))return {result:reply('hold','worktree_busy')};
  const holding=(member:PairMember)=>active.some(lease=>lease.dispatchId===member.dispatchId);
  // An answerer takes a slot only while it is up.
  const needed=questions?members.filter(member=>(member.part==='asker'||member.attached!==null)&&!holding(member)).length
   :Math.max(0,(members.every(member=>member.route==='bridge')?1:2)-members.filter(holding).length);
  const held=pairSlotHolds({pairs:live,leases:active as {dispatchId:string;state:string}[],host}).reduce((sum,item)=>sum+item.holds,0);
  if(active.length+held+needed>readHostLimits(resolveConfigHome(host,context)).maxConcurrent)
   return {result:reply('hold','capacity_exhausted')};
  const lead=members.find(item=>item.part==='fixer'||item.part==='asker')!;
  const outside=questions?{}:Object.fromEntries([...(await snapshotWorktree(target.realpath!)).entries].map(([file,entry])=>[file,entry.slice(3)]));
  const pair:PairRecord={version:1,pairId:id,requestId:input.requestId,requestFingerprint:fingerprint,kind:input.kind as PairKind,recordMode:input.recordMode,
   workflowId,taskId:input.taskId,host:{platform:host,executionEnvironment:environment},cwd,target:{realpath:target.realpath!,gitCommonDir:target.gitCommonDir!,head:target.head!},
   // Resumed members reserve nothing, but the relay prepares the Scouter under a revision.
   routingRevision:routingRevision??config?.revision??null,delegatedBy:input.delegatedBy,criteria,checks,findings,allowedPaths,references,questionScope,
   limits:{maxFixRounds:3,maxRequests:3,maxReads:input.kind==='draft-questions'?30:null,...input.limits},members,state:'open',pauseReason:null,endReason:null,pausePending:null,
   // The relay asks for the wake of an ended native member in its prepare step.
   turn:{seq:1,actor:lead.role,next:taskPair||questions?'work':'fix',attempt:0,retries:0,segment:null,status:'starting',
    step:lead.route==='native'&&lead.start==='resume'?'prepare':'hand',contentBefore:{fingerprint:null,outside},startedAt:at(now),deadlineAt:null},
   rounds:[],requests:previous?.requests??[],staging:null,deferredFindings:[],relay:{generation:0,restarts:0},attention:null,previousPairId:input.previousPairId??null,
   watchTokenHash:watch.hash,createdAt:at(now),updatedAt:at(now)};
  try{secretFree(pair,input);validatePairRecord(pair);}
  catch{return {result:invalid([problem('input','valid assignment data without secrets')])};}
  const bridges=(input.members as Dict[]).filter(member=>member.route==='bridge');
  if(bridges.some(member=>member.start==='on-demand'&&(!object(member.prepare)||!preparedAs(input,member))))return {result:invalid([problem('members','on-demand bridge preparation')])};
  await prunePairs(userHome,{now,retentionMs:30*86400000});
  await createPairRecord(userHome,pair);
  publishedId=id;
  for(const member of bridges)await writeBrief(userHome,id,member.role,member.brief);
  return {pair,tokens:{...tokens,watch:watch.token},bridges,lead,leadLease:freshLeases.find(lease=>lease.dispatchId===lead.dispatchId)};
 };
 let attemptedDispatch:string|undefined;
 try{
  const created=await withRoutingLock(anchor,create,{retryMs:2000});
  if('result' in created)return created.result!;
  const {pair,tokens,bridges,lead,leadLease}=created;
  const first=bridges.find(member=>member.role===lead.role);
  const started:Dict[]=[];
  if(first){
   const lease=leadLease!,now=clock(deps)(),resumed=first.start==='resume';
   pair.turn={...pair.turn!,segment:lease.segment+Number(resumed),startedAt:at(now),deadlineAt:at(now+lease.timeoutMinutes*60000)};
   await writePairRecord(userHome,pair,{generation:0,now});
   const brief=first.brief+'\n\n'+composeTurnBrief({pair,role:first.role,next:pair.turn.next,message:null,references:attachments.get(first.role)});
   attemptedDispatch=first.dispatchId;
   const start=resumed?deps.resume??resumeRoleDispatch:deps.run??runBridgeDispatch;
   const result=await start({context,dispatchId:first.dispatchId,brief,pairId:pair.pairId,policy:deps.policy,hostOs:deps.hostOs});
   if(result.decision!=='allow'){
    attemptedDispatch=undefined;
    await endPair(userHome,pair.pairId,'relay_failed',clock(deps));
    return result;
   }
   started.push(result);
  }
  const relay=await (deps.startRelay??startPairRelay)({userHome,pairId:pair.pairId,cwd});
  return openResult(pair,{tokens,started,relay});
 }catch(error){
  if(!publishedId)throw error;
  if(attemptedDispatch)await cancelRoleDispatch({context,dispatchId:attemptedDispatch,policy:deps.policy,hostOs:deps.hostOs}).catch(()=>{});
  await endPair(userHome,publishedId,'relay_failed',clock(deps)).catch(()=>{});
  return reply('hold','relay_start_failed',{pairId:publishedId});
 }
}

async function authenticateToken(userHome:string,token:unknown){
 const id=pairIdOfToken(token);
 if(!id||typeof token!=='string')return null;
 const pair=await readPairRecord(userHome,id).catch(()=>null);
 const match=pair&&matchPairToken(pair,token);
 return pair&&match?{pair,match}:null;
}

export async function sendPairMessage({userHome,env,input}:ToolRequest,deps:PairDeps={}):Promise<Dict>{
 if(env.ARC_BRIDGE_CHILD)return toolError('pair_token_invalid');
 // The form is checked before the token, so this answer tells nothing about a pair.
 if(!object(input)||typeof input.token!=='string')return toolError('message_invalid',[problem('token','one pair token string')]);
 const auth=await authenticateToken(userHome,input.token);
 if(!auth||auth.match.kind!=='member')return toolError('pair_token_invalid');
 const {pair,match:{role}}=auth;
 if(!isLivePair(pair))return toolError('pair_closed');
 if(pair.state==='paused')return toolError('pair_paused');
 const {seq,kind,body}=input;
 if(Buffer.byteLength(JSON.stringify(body)??'')>32768)return toolError('message_too_large',[problem('body','at most 32768 bytes')]);
 try{secretFree(pair,body);}catch{return toolError('secret_detected');}
 const previous=integer(seq,1,Number.MAX_SAFE_INTEGER)?await readMessage(userHome,pair.pairId,seq):null;
 const next=kind==='escalate'||kind==='submitted'?'end':endsNativeTurn(pair,role)?'end_turn':'wait';
 const sendResult=(duplicate:boolean)=>({accepted:true,seq,duplicate,next});
 if(previous&&previous.from===role){
  if(previous.kind!==kind||!isDeepStrictEqual(previous.body,body))return toolError('turn_already_sent');
  await revive(userHome,pair,deps).catch(()=>{});
  return sendResult(true);
 }
 if(pair.turn?.actor!==role||pair.turn.seq!==seq)return toolError('not_your_turn');
 const problems=messageProblems({pair,role,seq,kind,body,...(pair.turn.next==='answer'?{questionIds:await openQuestionIds(userHome,pair)}:{})});
 if(!allowedKeys(input,['token','seq','kind','body']))problems.push(problem('input','token, seq, kind and body'));
 if(problems.length)return toolError('message_invalid',problems);
 const to=['hold','escalate'].includes(kind)?null:recipientOf(pair,pair.members.find(member=>member.role===role)!,kind,body);
 const message:PairMessage={version:1,pairId:pair.pairId,seq,from:role,to,kind,body,bodySha256:fingerprintRequest(body),source:'pair-tool',createdAt:at(clock(deps)())};
 let duplicate:boolean;
 try{({duplicate}=await appendMessage(userHome,message));}
 catch(error){if((error as {code?:string}).code==='turn_already_sent')return toolError('turn_already_sent');throw error;}
 await revive(userHome,pair,deps).catch(()=>{});
 return sendResult(duplicate);
}

async function relayAlive(userHome:string,pair:PairRecord,now:number){
 const [owner,heartbeat]=await Promise.all([currentGeneration(userHome,pair.pairId),readRelayHeartbeat(userHome,pair.pairId)]);
 const last=heartbeat&&(!owner||heartbeat.generation===owner.generation)?heartbeat.at:Date.parse(pair.updatedAt);
 return now-last<=SUPERVISOR_LOST_MS||Boolean(owner&&processAlive(owner));
}

async function restart(userHome:string,pair:PairRecord,deps:PairDeps,control=false){
 if(await relayAlive(userHome,pair,clock(deps)())&&(!control||pair.state==='open'))return;
 await (deps.startRelay??startPairRelay)({userHome,pairId:pair.pairId,cwd:pair.cwd,mode:pair.state==='open'&&pair.relay.restarts>=1?'lost':'work'});
}

/** Starts the dead relay of an open pair, once per call. A failed start is not an error of the caller. */
async function revive(userHome:string,pair:PairRecord,deps:PairDeps,restarted=new Set<string>()){
 if(pair.state!=='open'||restarted.has(pair.pairId)||await relayAlive(userHome,pair,clock(deps)()))return;
 restarted.add(pair.pairId);
 await restart(userHome,pair,deps).catch(()=>{});
}

/** What the turn must answer for, each finding as it was described last. */
async function turnFindings(userHome:string,pair:PairRecord):Promise<Dict[]>{
 const {actor,next,seq}=pair.turn!,ids=isFinalStage(pair)?turnFindingIds(pair,actor,next,seq):null;
 if(!ids)return pair.findings;
 const known=new Map(pair.findings.map(finding=>[finding.id,finding]));
 for(const {seq:judged} of pair.rounds.filter(round=>round.seq<seq&&round.findingIds.length)){
  const message=await readMessage(userHome,pair.pairId,judged);
  if(message?.kind==='verdict')for(const finding of message.body.findings as Dict[])known.set(finding.id,finding);
 }
 return ids.map(id=>known.get(id)??{id});
}

/** Names the expected form only: a field name or value of the role may hold its token. */
function waitFormProblems(input:unknown):Problem[]{
 const fields:Dict=object(input)?input:{},{tokens}=fields;
 return [
  ...(Array.isArray(tokens)&&tokens.length>0&&tokens.length<=10&&tokens.every(token=>typeof token==='string')?[]:[problem('tokens','array of 1 to 10 pair token strings')]),
  ...(allowedKeys(fields,['tokens','waitMs'])?[]:[problem('input','only tokens and waitMs')])
 ];
}

export async function waitPairTurn({userHome,env,input}:ToolRequest,deps:PairDeps={}):Promise<Dict>{
 if(env.ARC_BRIDGE_CHILD)return toolError('pair_token_invalid');
 const problems=waitFormProblems(input);
 if(problems.length||!object(input))return toolError('message_invalid',problems);
 const tokens:string[]=input.tokens;
 const authenticate=async()=>Promise.all(tokens.map(token=>authenticateToken(userHome,token)));
 let auth=await authenticate();
 if(auth.some(item=>!item)||tokens.length>1&&auth.some(item=>item?.match.kind==='member'))return toolError('pair_token_invalid');
 if(!optional(input,'waitMs',value=>integer(value,0,570000)))return toolError('message_invalid',[problem('waitMs','integer from 0 through 570000')]);
 const now=clock(deps),end=now()+(input.waitMs??570000);
 const restarted=new Set<string>();
 for(;;){
  let until=end,timedOut:Dict={status:'waiting'};
  for(const item of auth){
   if(!item)return toolError('pair_token_invalid');
   const {pair,match}=item,{pairId,state,endReason,attention,turn}=pair;
   if(!isLivePair(pair))return {status:'ended',...(match.kind==='watch'?{pairId}:{}),state,endReason};
   await revive(userHome,pair,deps,restarted);
   if(match.kind==='watch'){
    if(attention)return {status:'attention',pairId,...attention};
    if(state==='paused')return {status:'paused',pairId,pauseReason:pair.pauseReason};
    continue;
   }
   const {role}=match,seq=turn?.seq??0;
   const seen=await readSeen(userHome,pairId,role);
   if(state==='open'&&turn?.actor===role&&turn.status==='active'&&!await readMessage(userHome,pairId,seq)){
    await markSeen(userHome,pairId,role,{seq,at:now(),waitingSince:null});
    const message=await turnMessage(userHome,pair);
    return {status:'your_turn',seq,next:turn.next,from:message?.from??null,kind:message?.kind??null,body:message?.body??null,
     contentFingerprint:turn.contentBefore.fingerprint,findings:await turnFindings(userHome,pair),
     checkIds:turn.next==='verify'?requestedChecks(pair,turn).map(check=>check.id):[],
     finalScope:turnFinalScope(pair,role,turn.next),
     diffPath:turn.next==='verify'&&isReviewer(pair,role)?reviewDiffPath(pair,seq):null,scope:questionTurnScope(pair,role),deadlineAt:turn.deadlineAt,
     remaining:remaining(pair),
     references:pair.references.filter(ref=>ref.kind!=='resume-note'||ref.seq===seq).map(ref=>ref.kind==='resume-note'?{...ref,source:'orchestrator'}:ref)};
   }
   const policy:RoutingPolicy=deps.policy??DEFAULT_POLICY;
   const own=pair.members.find(member=>member.role===role)!;
   // In a question pair an attach after an expired wait or an absence starts a new wait.
   let since=Math.max(seen?.waitingSince??now(),isQuestionKind(pair.kind)&&own.attached?Date.parse(own.attached):0);
   // A native role can send without receiving your_turn, leaving the previous wait in seen.
   if(seen?.waitingSince!=null && endsNativeTurn(pair,role) && since<(await lastMessageAt(userHome,pair,role)??0))since=now();
   // A drafter may work without a time limit, and the relay counts on the longest wait of its answerers.
   const partnerMs=own.part==='answerer'?Infinity:Math.max(...pair.members.filter(member=>member!==own).map(member=>policy.roleTimeoutMinutes[member.role]??60))*60000;
   const expires=since+Math.min(partnerMs+PAIR_WAIT_GRACE_MS,3900000);
   await markSeen(userHome,pairId,role,{seq,at:now(),waitingSince:since});
   if(now()>=expires)return {status:'expired'};
   if(state==='paused')timedOut={status:'paused',pauseReason:pair.pauseReason};
   until=Math.min(until,expires);
  }
  if(now()>=end)return timedOut;
  await pause(deps,Math.max(0,Math.min(5000,until-now())));
  auth=await authenticate();
 }
}

function pairInContext(pair:PairRecord,context:RoutingContext){
 return pair.workflowId===context.workflowId&&[pair.cwd,pair.target.realpath].includes(context.cwd??'');
}

export async function controlPair({context,input}:Request,deps:PairDeps={}):Promise<Dict>{
 const problems=pairInputProblems('pair-control',input);
 if(problems.length)return invalid(problems);
 const {userHome}=context,{pairId,requestId,action,...fields}=input;
 if(!userHome)return reply('deny','pair_not_found');
 const pair=await readPairRecord(userHome,pairId).catch(()=>null);
 if(!pair||!pairInContext(pair,context))return reply('deny','pair_not_found');
 try{secretFree(pair,{requestId,...fields});}catch{return invalid([problem('input','control data without secrets')]);}
 if(action==='attach'&&fields.dispatchId!==undefined&&pair.routingRevision===null)return invalid([problem('dispatchId','agentId only, because a standalone role has no dispatch')]);
 if(action==='attach'&&fields.dispatchId===undefined&&pair.routingRevision!==null&&
  pair.members.some(member=>member.role===fields.role&&member.route==='native'&&member.dispatchId===null))
  return invalid([{field:'dispatchId',problem:'missing',expected:DISPATCH_ID_FORM}]);
 const changed=()=>invalid([problem('requestId','unique control request')]);
 const requestFingerprint=fingerprintRequest({action,...fields});
 const matches=async(ack:Dict)=>{
  if(ack.requestFingerprint!==undefined)return ack.requestFingerprint===requestFingerprint;
  // Older receipts can be matched against the original request that the store retains.
  try{
   const file=await openNoFollow(path.join(pairDirectory(userHome,pairId),'control',requestId+'.json'),constants.O_RDONLY);
   try{
    const {requestId:_id,tokenHash:_hash,...saved}=JSON.parse(await file.readFile('utf8') as string);
    return fingerprintRequest(saved)===requestFingerprint;
   }finally{await file.close();}
  }catch{return false;}
 };
 const acknowledged=async(ack:Dict,token?:string)=>await matches(ack)?
  reply(ack.decision as string,ack.code as string|undefined,{pairId,...(ack.decision==='allow'&&token?{token}:{})}):changed();
 const prior=await readControlResult(userHome,pairId,requestId);
 if(prior)return acknowledged(prior);
 if(!isLivePair(pair))return reply('deny','pair_closed');
 // An open pair has no stop to resume from. A stored request stays with the relay, which may have applied it already.
 if(action==='resume'&&pair.state==='open'&&!await lstat(path.join(pairDirectory(userHome,pairId),'control',requestId+'.json')).catch(()=>null)){
  await revive(userHome,pair,deps).catch(()=>{});
  return reply('hold','resume_condition_unmet',{pairId});
 }
 // A standalone role gets its ID only after it started with the token of the opening, so its first attach issues none.
 // Without a token hash the relay refuses the request if the member got an ID in the meantime.
 const joining=action==='attach'&&pair.routingRevision===null&&pair.members.some(member=>member.role===fields.role&&member.route==='native'&&member.agentId===null);
 const issued=['attach','reissue_token'].includes(action)&&!joining?createPairToken(pairId):null;
 let written=false;
 try{
  await writeControl(userHome,pairId,{requestId,action,...fields,...(issued?{tokenHash:issued.hash}:{})});
  written=true;
 }catch(error){
  if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
  const saved=(await listControls(userHome,pairId)).find(control=>control.requestId===requestId);
  if(saved&&!isDeepStrictEqual({action,...fields},Object.fromEntries(Object.entries(saved).filter(([key])=>!['requestId','tokenHash'].includes(key)))))
   return changed();
  const answered=await readControlResult(userHome,pairId,requestId);
  if(answered)return acknowledged(answered);
 }
 try{await restart(userHome,pair,deps,true);}catch{return reply('hold','relay_busy');}
 const now=clock(deps),deadline=now()+PAIR_CONTROL_ACK_MS;
 for(;;){
  const ack=await readControlResult(userHome,pairId,requestId);
  if(ack)return acknowledged(ack,written?issued?.token:undefined);
  if(now()>=deadline)return reply('hold','relay_busy');
  await pause(deps,Math.min(100,deadline-now()));
 }
}

/** What the drafter of a question pair may still ask each answerer. Null in every other pair. */
function requestsLeft(pair:PairRecord){
 const asker=pair.members.find(member=>member.part==='asker');
 return asker?questionTurnScope(pair,asker.role)?.requestsLeft??null:null;
}

function remaining(pair:PairRecord){
 const left=requestsLeft(pair);
 return {
  fixRounds:Math.max(0,pair.limits.maxFixRounds-fixRoundsUsed(pair)),
  requests:left?Math.max(...Object.values(left)):Math.max(0,pair.limits.maxRequests-pair.requests.length)
 };
}

type Verdicts=Omit<Changes,'outOfScopePaths'>;

/** Rounds after the last fix. Nothing before it says anything about the present files. */
const judgedRounds=(pair:PairRecord)=>pair.rounds.slice(pair.rounds.findLastIndex(round=>round.from==='arc_implementer')+1);

/** Whether the Testers proved every check at this content. An unexecuted check leaves the earlier verdict in place. */
function checksProven(pair:PairRecord,content:string|undefined){
 const checks=judgedRounds(pair).filter(round=>round.from==='arc_tester'&&round.contentFingerprint===content).flatMap(round=>round.checks);
 return !!content&&pair.checks.every(({id})=>checks.findLast(check=>check.checkId===id&&check.verdict!=='cancelled')?.verdict==='proven');
}

async function taskFacts(userHome:string,pair:PairRecord,state:Dict,content:string|undefined):Promise<Verdicts|null>{
 let passedContent:string|null=null;
 for(const round of [...pair.rounds].reverse()){
  if(round.from!=='arc_tester'||!round.contentUnchangedDuringCheck)continue;
  const verdict=await readMessage(userHome,pair.pairId,round.seq);
  if(!verdict)return null;
  if(verdict.kind==='verdict'&&verdict.body.result==='pass'){
   passedContent=round.contentFingerprint;
   break;
  }
 }
 const checks=state.checks.filter((check:Dict)=>check.scope==='task'&&check.taskId===pair.taskId);
 const requiredChecksPassed=!!content&&pair.checks.every(required=>{
  const latest=checks.findLast((check:Dict)=>isDeepStrictEqual(check.descriptor,required.descriptor));
  return latest?.status==='passed'&&latest.verdict==='proven'&&!latest.stale&&latest.contentFingerprint===content;
 });
 return {contentMatches:!!content&&passedContent===content,requiredChecksPassed,
  openFindingIds:state.findings.filter((item:Dict)=>item.taskId===pair.taskId&&item.scope==='task'&&item.status!=='closed').map((item:Dict)=>item.id)};
}

/** The recorded check of a round decides whether it passed, because a voided round keeps its place in the pair. */
function finalFacts(pair:PairRecord,state:Dict,content:string|undefined):Verdicts{
 const recorded=(round:PairRound)=>state.checks.findLast((item:Dict)=>item.id.startsWith(`${pair.pairId}:${round.seq}:`));
 const passed=(round:PairRound)=>{
  const check=recorded(round);
  return check?.status==='passed'&&check.verdict==='proven'&&!check.stale&&check.contentFingerprint===round.contentFingerprint;
 };
 const judged=judgedRounds(pair),reviewed=judged.findLast(round=>isReviewer(pair,round.from));
 const contentMatches=!!content&&judged.findLast(passed)?.contentFingerprint===content;
 // A failed confirmation of the staged files outweighs the pass before it.
 const refuted=judged.some(round=>recorded(round)?.status==='failed');
 return {contentMatches,
  requiredChecksPassed:contentMatches&&!refuted&&(pair.kind==='review-fix'?!!reviewed&&passed(reviewed):checksProven(pair,content)),
  openFindingIds:assignedFindings(state,pair).filter(item=>item.status!=='closed').map(item=>item.id)};
}

/** Without records only the end of the pair shows that the last judge passed it. */
async function recordlessFacts(userHome:string,pair:PairRecord):Promise<Verdicts|null>{
 const content=await readContentFingerprint({root:pair.target.realpath,paths:pair.allowedPaths});
 const last=pair.rounds.findLast(round=>round.from!=='arc_implementer'),passed=pair.state==='passed';
 const verdict=last?await readMessage(userHome,pair.pairId,last.seq):null;
 if(last&&!verdict)return null;
 // A pass that did not end the pair leaves the findings of a review to its Reviewer.
 const unconfirmed=pair.kind==='review-fix'?reviewTargets(pair):[];
 return {contentMatches:passed&&last?.contentFingerprint===content,requiredChecksPassed:checksProven(pair,content),
  openFindingIds:passed?[]:verdict?.body.result==='fail'?last!.findingIds:unconfirmed};
}

async function acceptanceFacts(context:RoutingContext,pair:PairRecord,pairs:PairRecord[]):Promise<Changes>{
 const fallback={contentMatches:false,requiredChecksPassed:false,openFindingIds:[],outOfScopePaths:[]};
 const {userHome}=context;
 if(!userHome||!pair.workflowId||!pair.taskId)return fallback;
 try{
  let facts:Verdicts|null,taskPaths:string[]=[];
  if(pair.recordMode==='pair-only')facts=await recordlessFacts(userHome,pair);
  else{
   const state=await readState(pair.target,pair.workflowId);
   const task=state.tasks.find((item:Dict)=>item.id===pair.taskId);
   if(!task)return fallback;
   taskPaths=task.paths;
   const {content}=await readCooperativeChanges({state});
   facts=isFinalStage(pair)?finalFacts(pair,state,content.final):await taskFacts(userHome,pair,state,content.tasks[pair.taskId]);
  }
  if(!facts)return fallback;
  const worktree=pair.target.realpath;
  const allowed=[...pair.allowedPaths];
  for(const other of pairs){
   if(other.pairId!==pair.pairId&&isLivePair(other)&&other.target.realpath===worktree)allowed.push(...other.allowedPaths);
  }
  // A standalone pair has no lease store to look up.
  if(pair.routingRevision!==null){
   const anchor=await locateAnchorHome({host:pair.host.platform,homes:resolveRuntimeHomes(context)});
   const leases=await listLeases(anchor,{runtimePlatforms:runtimeRegistryOf(context)});
   for(const lease of leases){
    if(!['running','starting'].includes(lease.state)||!lease.allowedPaths.length)continue;
    const location=await readWorktreeRecord(anchor,lease.dispatchId);
    if(!location&&lease.route==='bridge')return fallback;
    if(location?.worktree===worktree&&location.segment===lease.segment)allowed.push(...lease.allowedPaths);
   }
  }
  const snapshot=await snapshotWorktree(worktree);
  const baseline=pair.turn?.contentBefore.outside;
  return {...facts,
   outOfScopePaths:[...snapshot.entries].filter(([file,entry])=>
    !pathsOverlap(allowed,[file])&&!taskPaths.some((base:string)=>within(base,path.join(worktree,file)))&&
    (!baseline||baseline[file]!==entry.slice(3))).map(([file])=>file).sort()};
 }catch{return fallback;}
}

export async function pairStatus({context,input}:Request,deps:PairDeps={}):Promise<Dict>{
 const problems=pairInputProblems('pair-status',input);
 if(problems.length)return invalid(problems);
 const {userHome}=context;
 if(!userHome)return reply('allow',undefined,{pairs:[]});
 const now=clock(deps),end=now()+(input.waitMs??0);
 const restarted=new Set<string>();
 for(;;){
  const {pairs,corrupt}=await listPairs(userHome);
  const selected=pairs.filter(pair=>pairInContext(pair,context)&&(input.pairIds?input.pairIds.includes(pair.pairId):isLivePair(pair)));
  await Promise.all(selected.map(async pair=>{
   // Without a generation, pair-open may still be starting the first bridge. It starts the relay itself.
   if(await currentGeneration(userHome,pair.pairId))await revive(userHome,pair,deps,restarted).catch(()=>{});
  }));
  const unreadable=corrupt.filter(id=>!input.pairIds||input.pairIds.includes(id));
  const namedCorrupt=Boolean(input.pairIds&&unreadable.length);
  if(now()>=end||namedCorrupt||!selected.length||selected.some(pair=>pair.state!=='open'||pair.attention)){
   const output=await Promise.all(selected.map(async pair=>{
    const owner=await currentGeneration(userHome,pair.pairId),left=requestsLeft(pair);
    return {
     pairId:pair.pairId,state:pair.state,pauseReason:pair.pauseReason,endReason:pair.endReason,recordMode:pair.recordMode,
     turn:pair.turn&&{seq:pair.turn.seq,actor:pair.turn.actor,next:pair.turn.next,deadlineAt:pair.turn.deadlineAt},
     remaining:remaining(pair),...(left?{requestsLeft:left}:{}),
     relay:{...pair.relay,alive:!!owner&&processAlive(owner)},attention:pair.attention,
     acceptance:left?null:{...(await (deps.readChanges?deps.readChanges():acceptanceFacts(context,pair,pairs))),
      deferredFindingIds:pair.deferredFindings.map(item=>item.id),stagingConfirmRequired:pair.staging!==null&&pair.staging.fileSetChanged&&pair.staging.confirmCheckId===null}
    };
   }));
   return reply('allow',undefined,{pairs:[...output,...unreadable.map(pairId=>({pairId,state:'failed',endReason:'record_corrupt'}))]});
  }
  await pause(deps,Math.min(500,end-now()));
 }
}

export async function pairMemberEnded({context,dispatchId}:{context:RoutingContext;dispatchId:string},deps:PairDeps={}):Promise<void>{
 const {userHome}=context;
 if(!userHome)return;
 const pair=pairOfDispatch((await listPairs(userHome)).pairs,dispatchId);
 if(!pair||!pairInContext(pair,context))return;
 const {pairId}=pair;
 const requestId=memberEndPrefix+fingerprintRequest(dispatchId).slice('sha256:'.length);
 try{await writeControl(userHome,pairId,{requestId,action:'member_ended',dispatchId});}
 catch(error){
  if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
 }
 const owner=await currentGeneration(userHome,pairId);
 if(owner&&processAlive(owner))return;
 const current=await readPairRecord(userHome,pairId);
 if(!current||!isLivePair(current))return;
 try{
  await (deps.startRelay??startPairRelay)({userHome,pairId,cwd:current.cwd,mode:'work',previousGeneration:owner?.generation??0});
 }catch{await endPair(userHome,pairId,'member_cancelled',clock(deps));}
}
