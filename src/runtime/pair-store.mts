import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import {constants} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {mkdirPrivate, openNoFollow, replaceFile} from './host-native.mjs';
import {ROLE_TIMEOUT_MINUTES} from './role-dispatch-policy.mjs';
import {NON_TERMINAL_STATES} from './role-dispatch-store.mjs';

export type PairKind='task-fix'|'final-test-fix'|'review-fix'|'draft-questions'|'review-observation';
export type PairState='open'|'paused'|'passed'|'escalated'|'failed'|'cancelled';
export type PairNext='work'|'verify'|'fix'|'answer';
export type PairStep='hand'|'wait'|'receive'|'validate'|'observe'|'record'|'resolve'|'prepare';
export type PairMember={
 role:string;part:'fixer'|'judge'|'chain'|'confirmer'|'asker'|'answerer';route:'native'|'bridge';platform:string;
 start:'now'|'on-demand'|'resume';dispatchId:string|null;agentId:string|null;prepare:Record<string,unknown>|null;tokenHash:string|null;
 attached:string|null;absences:number;endedAt:string|null;gateSnapshot:{state:string;updatedAt:string}|null;
};
export type PairTurn={
 seq:number;actor:string;next:PairNext;attempt:number;retries:number;segment:number|null;status:'starting'|'active'|'sent';
 step:PairStep;contentBefore:{fingerprint:string|null;outside:Record<string,string>};startedAt:string;deadlineAt:string|null;
};
export type PairRound={
 seq:number;from:string;to:string|null;messageRef:string;contentFingerprint:string|null;officialFingerprint:string|null;
 changedPaths:string[];checks:{checkId:string;intentId:string;verdict:'proven'|'unmet'|'unverified'|'cancelled'}[];findingIds:string[];
 contentUnchangedDuringCheck:boolean|null;
};
export type PairMessage={
 version:1;pairId:string;seq:number;from:string;to:string|null;
 kind:'work_done'|'verdict'|'question'|'answer'|'hold'|'escalate'|'submitted';body:Record<string,unknown>;bodySha256:string;
 source:'pair-tool'|'bridge-result'|'relay';createdAt:string;
};

export type PairReference={path:string;version:string|number;sha256:string};
export type QuestionScope={directories:string[];web:boolean;checkIds:string[]};

type Dict=Record<string,unknown>;
type EndState=Exclude<PairState,'open'|'paused'>;
type Generation={generation:number;pid:number;startTime:string};
type Heartbeat={generation:number;at:number};
type Seen={at:number;waitingSince:number|null;seq:number};
type PairRequest={
 id:string;from:string;to:string;questionRef:string;answerRef:string|null;command:string|null;exitCode:number|null;
 contentFingerprint:string|null;evidencePath:string|null;limits:unknown;
};
export type PairRecord={
 version:1;pairId:string;requestId:string;requestFingerprint:string;kind:PairKind;
 workflowId:string|null;taskId:string|null;recordMode:'cooperative'|'pair-only';
 host:{platform:string;executionEnvironment:string};cwd:string;target:{realpath:string;gitCommonDir:string;head:string};
 /** Null in a standalone pair, whose members are native and own no dispatch. */
 routingRevision:string|null;delegatedBy:{actorId:string;messageRef:string};
 criteria:{id:string;text:string;deferToFinal?:boolean}[];checks:{id:string;descriptor:Dict}[];findings:Dict[];
 allowedPaths:string[];references:Dict[];questionScope:Dict|null;
 limits:{maxFixRounds:number;maxRequests:number;maxReads:number|null};members:PairMember[];
 state:PairState;pauseReason:string|null;endReason:string|null;pausePending:Dict|null;
 turn:PairTurn|null;rounds:PairRound[];requests:PairRequest[];
 staging:{fromFingerprint:string;toFingerprint:string|null;contentFingerprint:string;fileSetChanged:boolean;confirmCheckId:string|null}|null;
 deferredFindings:Dict[];relay:{generation:number;restarts:number};attention:Dict|null;
 previousPairId:string|null;watchTokenHash:string;createdAt:string;updatedAt:string;
};

export const PAIR_KINDS:readonly PairKind[]=Object.freeze(['task-fix','final-test-fix','review-fix','draft-questions','review-observation']);
export const PAUSE_REASONS:readonly string[]=Object.freeze([
 'requested','baseline_worktree','deferred_overlap','environment_blocked','staging','native_absent','turn_overdue',
 'capacity_exhausted','relay_lost','delivery_uncertain','record_held','content_changed','out_of_scope_change','secret_detected'
]);
export const END_REASONS:Readonly<Record<EndState,readonly string[]>>=Object.freeze({
 passed:Object.freeze(['verified','resolved','submitted']),
 escalated:Object.freeze(['fix_limit_reached','request_limit_reached','scope_expansion','criteria_conflict','needs_change',
  'unanswerable','execution_failed','turn_timeout','format_invalid']),
 failed:Object.freeze(['record_corrupt','relay_failed']),
 cancelled:Object.freeze(['orchestrator','member_cancelled'])
});

export class PairError extends Error {
 code:string;
 constructor(code:string) {
  super(code);
  this.name='PairError';
  this.code=code;
 }
}

const PAIR_ID=/^pair-[0-9a-f]{12}$/;
const REQUEST_ID=/^[A-Za-z0-9._-]{1,128}$/;
const TOKEN=/^(pair-[0-9a-f]{12})\.[A-Za-z0-9_-]{43}$/;
const HASH=/^sha256:[0-9a-f]{64}$/;
const CONTROL_RESULT_SUFFIX='.result.json';
const READ_FLAGS=constants.O_RDONLY|constants.O_NONBLOCK;
const CREATE_FLAGS=constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL;
const text=(value:unknown):value is string=>typeof value==='string' && value.length>0;
const matches=(value:unknown,pattern:RegExp)=>typeof value==='string' && pattern.test(value);
const validRequestId=(value:unknown):value is string=>typeof value==='string' && REQUEST_ID.test(value) && !value.endsWith('.result');
const integer=(value:unknown):value is number=>typeof value==='number' && Number.isSafeInteger(value);
const within=(value:unknown,min:number,max:number)=>integer(value) && value>=min && value<=max;
const count=(value:unknown)=>integer(value) && value>=0;
const positive=(value:unknown)=>integer(value) && value>0;
const date=(value:unknown)=>text(value) && Number.isFinite(Date.parse(value));
const object=(value:unknown):value is Dict=>value!==null && typeof value==='object' && !Array.isArray(value);
const nullable=(value:unknown,valid:(item:unknown)=>boolean)=>value===null || valid(value);
const array=(value:unknown,valid:(item:unknown)=>boolean)=>Array.isArray(value) && value.every(valid);
const oneOf=(value:unknown,choices:readonly string[])=>typeof value==='string' && choices.includes(value);
const hash=(value:unknown):value is string=>matches(value,HASH);
const role=(value:unknown)=>text(value) && Object.hasOwn(ROLE_TIMEOUT_MINUTES,value);
const exact=(value:unknown,keys:string):value is Dict=>{
 const fields=keys.split(' ');
 return object(value) && Object.keys(value).length===fields.length && fields.every(field=>Object.hasOwn(value,field));
};

const isQuestionKind=(kind:unknown)=>kind==='draft-questions' || kind==='review-observation';

function validMember(value:unknown) {
 return exact(value,'role part route platform start dispatchId agentId prepare tokenHash attached absences endedAt gateSnapshot')
  && role(value.role) && oneOf(value.part,['fixer','judge','chain','confirmer','asker','answerer'])
  && oneOf(value.route,['native','bridge']) && text(value.platform) && oneOf(value.start,['now','on-demand','resume'])
  && nullable(value.dispatchId,text) && nullable(value.agentId,text) && nullable(value.prepare,object)
  && nullable(value.tokenHash,hash) && nullable(value.attached,date) && count(value.absences) && nullable(value.endedAt,date)
  && nullable(value.gateSnapshot,gate=>exact(gate,'state updatedAt') && text(gate.state) && date(gate.updatedAt));
}

function validMembers(value:unknown) {
 return Array.isArray(value) && (value.length===2 || value.length===3) && value.every(validMember)
  && new Set(value.map(member=>member.role)).size===value.length;
}

function validTurn(value:unknown) {
 return exact(value,'seq actor next attempt retries segment status step contentBefore startedAt deadlineAt')
  && positive(value.seq) && role(value.actor) && oneOf(value.next,['work','verify','fix','answer'])
  && count(value.attempt) && count(value.retries) && nullable(value.segment,count) && oneOf(value.status,['starting','active','sent'])
  && oneOf(value.step,['hand','wait','receive','validate','observe','record','resolve','prepare'])
  && exact(value.contentBefore,'fingerprint outside') && nullable(value.contentBefore.fingerprint,hash)
  && object(value.contentBefore.outside) && Object.values(value.contentBefore.outside).every(text)
  && date(value.startedAt) && nullable(value.deadlineAt,date);
}

function validRound(value:unknown) {
 return exact(value,'seq from to messageRef contentFingerprint officialFingerprint changedPaths checks findingIds contentUnchangedDuringCheck')
  && positive(value.seq) && role(value.from) && nullable(value.to,role) && text(value.messageRef)
  && nullable(value.contentFingerprint,hash) && nullable(value.officialFingerprint,hash)
  && array(value.changedPaths,text) && array(value.findingIds,text)
  && array(value.checks,check=>exact(check,'checkId intentId verdict') && text(check.checkId) && text(check.intentId)
   && oneOf(check.verdict,['proven','unmet','unverified','cancelled']))
  && nullable(value.contentUnchangedDuringCheck,item=>typeof item==='boolean');
}

function validRequest(value:unknown) {
 return exact(value,'id from to questionRef answerRef command exitCode contentFingerprint evidencePath limits')
  && text(value.id) && role(value.from) && role(value.to) && text(value.questionRef) && nullable(value.answerRef,text)
  && nullable(value.command,text) && nullable(value.exitCode,integer) && nullable(value.contentFingerprint,hash)
  && nullable(value.evidencePath,text) && nullable(value.limits,item=>text(item) || object(item));
}

const relativePath=(value:unknown)=>text(value) && !/^[A-Za-z]:|[\\\x00-\x1f]/.test(value)
 && value.split('/').every(part=>!['','.','..'].includes(part));

/** The approved documents of a question pair, and the notes that resumes added to them. */
function validReference(value:unknown) {
 return exact(value,'path version sha256')?relativePath(value.path) && (text(value.version) || integer(value.version)) && hash(value.sha256)
  :exact(value,'kind seq note') && value.kind==='resume-note' && positive(value.seq) && text(value.note);
}

function validQuestionScope(value:unknown) {
 return exact(value,'directories web checkIds') && array(value.directories,text) && typeof value.web==='boolean' && array(value.checkIds,text);
}

function validState(value:Dict) {
 if(value.state==='open')return value.pauseReason===null && value.endReason===null;
 if(value.state==='paused')return oneOf(value.pauseReason,PAUSE_REASONS) && value.endReason===null;
 return text(value.state) && Object.hasOwn(END_REASONS,value.state) && value.pauseReason===null
  && oneOf(value.endReason,END_REASONS[value.state as EndState]);
}

export function validatePairRecord(value:unknown):PairRecord {
 if(!exact(value,'version pairId requestId requestFingerprint kind workflowId taskId recordMode host cwd target routingRevision delegatedBy criteria checks findings allowedPaths references questionScope limits members state pauseReason endReason pausePending turn rounds requests staging deferredFindings relay attention previousPairId watchTokenHash createdAt updatedAt')
  || value.version!==1 || !matches(value.pairId,PAIR_ID) || !validRequestId(value.requestId) || !hash(value.requestFingerprint)
  || !oneOf(value.kind,PAIR_KINDS) || !nullable(value.workflowId,text) || !nullable(value.taskId,text)
  || !oneOf(value.recordMode,['cooperative','pair-only'])
  || !exact(value.host,'platform executionEnvironment') || !text(value.host.platform) || !text(value.host.executionEnvironment)
  || !text(value.cwd) || !exact(value.target,'realpath gitCommonDir head')
  || !text(value.target.realpath) || !text(value.target.gitCommonDir) || !text(value.target.head) || !nullable(value.routingRevision,text)
  || !exact(value.delegatedBy,'actorId messageRef') || !text(value.delegatedBy.actorId) || !text(value.delegatedBy.messageRef)
  || !array(value.criteria,criterion=>(exact(criterion,'id text') || exact(criterion,'id text deferToFinal'))
   && text(criterion.id) && text(criterion.text) && (!Object.hasOwn(criterion,'deferToFinal') || typeof criterion.deferToFinal==='boolean'))
  || !array(value.checks,check=>exact(check,'id descriptor') && text(check.id) && object(check.descriptor))
  || !array(value.findings,object) || !array(value.allowedPaths,text) || !array(value.references,object) || !nullable(value.questionScope,object)
  || (isQuestionKind(value.kind) && (!array(value.references,validReference) || !validQuestionScope(value.questionScope)))
  || !exact(value.limits,'maxFixRounds maxRequests maxReads')
  || value.limits.maxFixRounds!==3 || !within(value.limits.maxRequests,1,10) || !nullable(value.limits.maxReads,reads=>within(reads,1,200))
  || !validMembers(value.members)
  || (value.routingRevision===null && !(value.members as PairMember[]).every(member=>member.route==='native' && member.dispatchId===null))
  || !validState(value) || !nullable(value.pausePending,object)
  || !nullable(value.turn,validTurn) || !array(value.rounds,validRound) || !array(value.requests,validRequest)
  || !nullable(value.staging,staging=>exact(staging,'fromFingerprint toFingerprint contentFingerprint fileSetChanged confirmCheckId')
   && hash(staging.fromFingerprint) && nullable(staging.toFingerprint,hash) && hash(staging.contentFingerprint)
   && typeof staging.fileSetChanged==='boolean' && nullable(staging.confirmCheckId,text)
   && (staging.confirmCheckId===null || staging.toFingerprint!==null))
  || !array(value.deferredFindings,object) || !exact(value.relay,'generation restarts') || !count(value.relay.generation) || !count(value.relay.restarts)
  || !nullable(value.attention,object) || !nullable(value.previousPairId,id=>matches(id,PAIR_ID))
  || !hash(value.watchTokenHash) || !date(value.createdAt) || !date(value.updatedAt))throw new PairError('record_corrupt');
 return value as PairRecord;
}

export function pairsRoot(userHome:string):string {
 return path.join(userHome,'.arc','pairs');
}

export function pairDirectory(userHome:string,pairId:string):string {
 if(!matches(pairId,PAIR_ID))throw new PairError('invalid_pair_id');
 return path.join(pairsRoot(userHome),pairId);
}

function errorCode(error:unknown) {
 return (error as NodeJS.ErrnoException).code;
}

async function readText(filename:string):Promise<string|null> {
 let handle;
 try {
  handle=await openNoFollow(filename,READ_FLAGS);
 } catch(error) {
  if(errorCode(error)==='ENOENT')return null;
  if(errorCode(error)==='ELOOP')throw new PairError('record_corrupt');
  throw error;
 }
 try {
  if(!(await handle.stat()).isFile())throw new PairError('record_corrupt');
  return (await handle.readFile()).toString('utf8');
 } finally {
  await handle.close();
 }
}

async function readJson(filename:string):Promise<Dict|null> {
 const bytes=await readText(filename);
 if(bytes===null)return null;
 let value:unknown;
 try {value=JSON.parse(bytes);} catch {throw new PairError('record_corrupt');}
 if(!object(value))throw new PairError('record_corrupt');
 return value;
}

const json=(value:unknown)=>JSON.stringify(value,null,2)+'\n';

async function publishFile(filename:string,contents:string,publish:(temporary:string)=>Promise<void>) {
 const temporary=path.join(path.dirname(filename),'.'+randomUUID()+'.tmp');
 const handle=await openNoFollow(temporary,CREATE_FLAGS,0o600);
 try {
  try {
   await handle.writeFile(contents);
   await handle.sync();
  } finally {
   await handle.close();
  }
  await publish(temporary);
 } finally {
  await fs.unlink(temporary).catch(()=>{});
 }
}

async function createFile(filename:string,contents:string) {
 await publishFile(filename,contents,temporary=>fs.link(temporary,filename));
}

async function replaceText(filename:string,contents:string,beforeReplace?:()=>Promise<void>) {
 await publishFile(filename,contents,async temporary=>{
  await beforeReplace?.();
  await replaceFile(temporary,filename);
 });
}

async function names(directory:string):Promise<string[]> {
 try {
  const stat=await fs.lstat(directory);
  if(!stat.isDirectory())throw new PairError('record_corrupt');
  return (await fs.readdir(directory)).sort();
 } catch(error) {
  if(errorCode(error)==='ENOENT')return [];
  throw error;
 }
}

export async function createPairRecord(userHome:string,record:PairRecord):Promise<void> {
 const value=validatePairRecord(record);
 const directory=pairDirectory(userHome,value.pairId);
 await mkdirPrivate(pairsRoot(userHome),{recursive:true});
 await mkdirPrivate(directory);
 try {
  for(const subdirectory of ['messages','control','relay','seen','briefs'])await mkdirPrivate(path.join(directory,subdirectory));
  await replaceText(path.join(directory,'pair.json'),json(value));
 } catch(error) {
  await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});
  throw error;
 }
}

export async function readPairRecord(userHome:string,pairId:string):Promise<PairRecord|null> {
 const directory=pairDirectory(userHome,pairId);
 try {
  if(!(await fs.lstat(directory)).isDirectory())throw new PairError('record_corrupt');
 } catch(error) {
  if(errorCode(error)==='ENOENT')return null;
  throw error;
 }
 const raw=await readJson(path.join(directory,'pair.json'));
 if(raw===null)return null;
 const record=validatePairRecord(raw);
 if(record.pairId!==pairId)throw new PairError('record_corrupt');
 return record;
}

export async function writePairRecord(userHome:string,record:PairRecord,{generation,now}:{generation:number;now:number}):Promise<PairRecord> {
 const value=validatePairRecord({...record,updatedAt:new Date(now).toISOString()});
 const directory=pairDirectory(userHome,value.pairId);
 await replaceText(path.join(directory,'pair.json'),json(value),async()=>{
  if(generation!==await latestGeneration(directory))throw new PairError('generation_superseded');
 });
 return value;
}

export async function listPairs(userHome:string):Promise<{pairs:PairRecord[];corrupt:string[]}> {
 const pairs:PairRecord[]=[];
 const corrupt:string[]=[];
 for(const pairId of await names(pairsRoot(userHome))) {
  if(!PAIR_ID.test(pairId))continue;
  try {
   const record=await readPairRecord(userHome,pairId);
   if(record)pairs.push(record);
  } catch(error) {
   if(!(error instanceof PairError) || error.code!=='record_corrupt')throw error;
   corrupt.push(pairId);
  }
 }
 return {pairs,corrupt};
}

export async function prunePairs(userHome:string,{now,retentionMs}:{now:number;retentionMs:number}):Promise<string[]> {
 const {pairs}=await listPairs(userHome);
 const removed:string[]=[];
 for(const pair of pairs) {
  if(isLivePair(pair) || !(now-Date.parse(pair.updatedAt)>retentionMs))continue;
  await fs.rm(pairDirectory(userHome,pair.pairId),{recursive:true,force:true});
  removed.push(pair.pairId);
 }
 return removed;
}

function messagePath(userHome:string,pairId:string,seq:number) {
 if(!positive(seq))throw new PairError('invalid_seq');
 return path.join(pairDirectory(userHome,pairId),'messages',seq+'.json');
}

function validateMessage(value:unknown):PairMessage {
 if(!exact(value,'version pairId seq from to kind body bodySha256 source createdAt')
  || value.version!==1 || !matches(value.pairId,PAIR_ID) || !positive(value.seq) || !role(value.from) || !nullable(value.to,role)
  || !oneOf(value.kind,['work_done','verdict','question','answer','hold','escalate','submitted'])
  || !object(value.body) || Buffer.byteLength(JSON.stringify(value.body),'utf8')>32768 || !hash(value.bodySha256)
  || !oneOf(value.source,['pair-tool','bridge-result','relay']) || !date(value.createdAt))throw new PairError('record_corrupt');
 return value as PairMessage;
}

export async function appendMessage(userHome:string,message:PairMessage):Promise<{duplicate:boolean}> {
 const value=validateMessage(message);
 try {
  await createFile(messagePath(userHome,value.pairId,value.seq),json(value));
  return {duplicate:false};
 } catch(error) {
  if(errorCode(error)!=='EEXIST')throw error;
 }
 const existing=await readMessage(userHome,value.pairId,value.seq);
 if(existing && existing.kind===value.kind && existing.from===value.from && existing.to===value.to
  && existing.bodySha256===value.bodySha256 && isDeepStrictEqual(existing.body,value.body))return {duplicate:true};
 throw new PairError('turn_already_sent');
}

export async function readMessage(userHome:string,pairId:string,seq:number):Promise<PairMessage|null> {
 const raw=await readJson(messagePath(userHome,pairId,seq));
 if(raw===null)return null;
 const message=validateMessage(raw);
 if(message.pairId!==pairId || message.seq!==seq)throw new PairError('record_corrupt');
 return message;
}

function controlPath(userHome:string,pairId:string,requestId:string,result=false) {
 if(!validRequestId(requestId))throw new PairError('invalid_request_id');
 return path.join(pairDirectory(userHome,pairId),'control',requestId+(result?CONTROL_RESULT_SUFFIX:'.json'));
}

export async function writeControl(userHome:string,pairId:string,control:Dict&{requestId:string}):Promise<void> {
 await createFile(controlPath(userHome,pairId,control.requestId),json(control));
}

export async function listControls(userHome:string,pairId:string):Promise<Dict[]> {
 const directory=path.join(pairDirectory(userHome,pairId),'control');
 const pending:{control:Dict;created:bigint}[]=[];
 for(const name of await names(directory)) {
  if(!name.endsWith('.json') || name.endsWith(CONTROL_RESULT_SUFFIX))continue;
  const requestId=name.slice(0,-5);
  if(!validRequestId(requestId))continue;
  const filename=path.join(directory,name);
  const control=await readJson(filename);
  if(control===null)continue;
  if(control.requestId!==requestId)throw new PairError('record_corrupt');
  if(await readControlResult(userHome,pairId,requestId)!==null)continue;
  const stat=await fs.lstat(filename,{bigint:true});
  pending.push({control,created:stat.birthtimeNs});
 }
 return pending.sort((a,b)=>a.created<b.created?-1:a.created>b.created?1:0).map(entry=>entry.control);
}

export async function writeControlResult(userHome:string,pairId:string,requestId:string,result:Dict):Promise<void> {
 await createFile(controlPath(userHome,pairId,requestId,true),json(result));
}

export async function readControlResult(userHome:string,pairId:string,requestId:string):Promise<Dict|null> {
 return readJson(controlPath(userHome,pairId,requestId,true));
}

async function latestGeneration(directory:string) {
 let latest=0;
 for(const filename of await names(path.join(directory,'relay'))) {
  if(!/^[1-9][0-9]*\.json$/.test(filename))continue;
  const generation=Number(filename.slice(0,-5));
  if(!positive(generation))throw new PairError('record_corrupt');
  latest=Math.max(latest,generation);
 }
 return latest;
}

function generationPath(directory:string,generation:number) {
 return path.join(directory,'relay',generation+'.json');
}

async function readGeneration(directory:string,generation:number):Promise<Generation> {
 const owner=await readJson(generationPath(directory,generation));
 if(!exact(owner,'pid startTime') || !integer(owner.pid) || owner.pid<=0 || !text(owner.startTime))throw new PairError('record_corrupt');
 return {generation,pid:owner.pid,startTime:owner.startTime};
}

export async function currentGeneration(userHome:string,pairId:string):Promise<Generation|null> {
 const directory=pairDirectory(userHome,pairId);
 const generation=await latestGeneration(directory);
 return generation===0?null:readGeneration(directory,generation);
}

export async function claimGeneration(userHome:string,pairId:string,owner:Generation,isAlive:(owner:{pid:number;startTime:string})=>boolean):Promise<boolean> {
 const directory=pairDirectory(userHome,pairId);
 const {generation,pid,startTime}=owner;
 if(!positive(generation) || !positive(pid) || !text(startTime))throw new PairError('invalid_generation');
 const latest=await latestGeneration(directory);
 if(generation!==latest+1 || (latest!==0 && isAlive(await readGeneration(directory,latest))))return false;
 try {
  await createFile(generationPath(directory,generation),json({pid,startTime}));
  return true;
 } catch(error) {
  if(errorCode(error)==='EEXIST')return false;
  throw error;
 }
}

function heartbeatPath(userHome:string,pairId:string) {
 return path.join(pairDirectory(userHome,pairId),'relay','heartbeat.json');
}

export async function writeRelayHeartbeat(userHome:string,pairId:string,beat:Heartbeat):Promise<void> {
 await replaceText(heartbeatPath(userHome,pairId),json(beat));
}

export async function readRelayHeartbeat(userHome:string,pairId:string):Promise<Heartbeat|null> {
 const value=await readJson(heartbeatPath(userHome,pairId));
 if(value===null)return null;
 if(!exact(value,'generation at') || !count(value.generation) || !count(value.at))throw new PairError('record_corrupt');
 return value as Heartbeat;
}

function rolePath(userHome:string,pairId:string,memberRole:string,kind:'seen'|'briefs',extension:string) {
 if(!role(memberRole))throw new PairError('invalid_role');
 return path.join(pairDirectory(userHome,pairId),kind,memberRole+extension);
}

export async function markSeen(userHome:string,pairId:string,role:string,seen:Seen):Promise<void> {
 await replaceText(rolePath(userHome,pairId,role,'seen','.json'),json(seen));
}

export async function readSeen(userHome:string,pairId:string,role:string):Promise<Seen|null> {
 const value=await readJson(rolePath(userHome,pairId,role,'seen','.json'));
 if(value===null)return null;
 if(!exact(value,'at waitingSince seq') || !count(value.at) || !nullable(value.waitingSince,count) || !count(value.seq))
  throw new PairError('record_corrupt');
 return value as Seen;
}

export async function writeBrief(userHome:string,pairId:string,role:string,text:string):Promise<void> {
 const filename=rolePath(userHome,pairId,role,'briefs','.md');
 if(Buffer.byteLength(text,'utf8')>262144)throw new PairError('brief_too_large');
 await createFile(filename,text);
}

export async function readBrief(userHome:string,pairId:string,role:string):Promise<string|null> {
 return readText(rolePath(userHome,pairId,role,'briefs','.md'));
}

const tokenDigest=(token:string)=>createHash('sha256').update(token).digest();

export function createPairToken(pairId:string):{token:string;hash:string} {
 if(!matches(pairId,PAIR_ID))throw new PairError('invalid_pair_id');
 const token=pairId+'.'+randomBytes(32).toString('base64url');
 return {token,hash:'sha256:'+tokenDigest(token).toString('hex')};
}

export function pairIdOfToken(token:unknown):string|null {
 return typeof token==='string'?TOKEN.exec(token)?.[1]??null:null;
}

export function matchPairToken(record:PairRecord,token:string):{kind:'member';role:string}|{kind:'watch'}|null {
 if(pairIdOfToken(token)!==record.pairId)return null;
 const digest=tokenDigest(token);
 const matchesDigest=(stored:string|null)=>hash(stored) && timingSafeEqual(digest,Buffer.from(stored.slice(7),'hex'));
 const member=record.members.find(member=>matchesDigest(member.tokenHash));
 if(member)return {kind:'member',role:member.role};
 return matchesDigest(record.watchTokenHash)?{kind:'watch'}:null;
}

export function isLivePair(record:PairRecord):boolean {
 return record.state==='open' || record.state==='paused';
}

export function pairOfDispatch(pairs:PairRecord[],dispatchId:string):PairRecord|null {
 return pairs.find(pair=>isLivePair(pair) && pair.members.some(member=>member.dispatchId===dispatchId))??null;
}

export function pairSlotHolds({pairs,leases,host,excludePairId}:{pairs:PairRecord[];leases:{dispatchId:string;state:string}[];host:string;excludePairId?:string}):{pairId:string;state:PairState;holds:number}[] {
 const active=new Set(leases.filter(lease=>NON_TERMINAL_STATES.includes(lease.state)).map(lease=>lease.dispatchId));
 const result:{pairId:string;state:PairState;holds:number}[]=[];
 for(const pair of pairs) {
  if(pair.pairId===excludePairId || pair.host.platform!==host || !isLivePair(pair))continue;
  const running=(member:PairMember)=>member.dispatchId!==null && active.has(member.dispatchId);
  let holds:number;
  if(isQuestionKind(pair.kind)){
   holds=pair.members.filter(member=>member.route==='native' && member.endedAt===null
    && (member.part==='asker' || member.attached!==null) && !running(member)).length;
  }else{
   const expected=pair.members.every(member=>member.route==='bridge')?1:2;
   holds=Math.max(0,expected-new Set(pair.members.filter(running).map(member=>member.dispatchId)).size);
  }
  if(holds>0)result.push({pairId:pair.pairId,state:pair.state,holds});
 }
 return result;
}

/** Whether a native Implementer may be writing in the worktree. A lease outside a pair names no worktree, so its repository decides. */
export function nativeWriterBusy({pairs,writers,target,excludePairId}:{
 pairs:PairRecord[];writers:{dispatchId:string;gitCommonDir:string|null}[];target:{realpath:string;gitCommonDir:string};excludePairId?:string
}):boolean {
 return pairs.some(pair=>pair.pairId!==excludePairId && isLivePair(pair) && pair.target.realpath===target.realpath
   && pair.members.some(member=>member.part==='fixer' && member.route==='native'))
  || writers.some(({dispatchId,gitCommonDir})=>!pairOfDispatch(pairs,dispatchId) && (gitCommonDir===null || gitCommonDir===target.gitCommonDir));
}
