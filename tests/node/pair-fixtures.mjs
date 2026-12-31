// Shared helpers for pair tests. Not a test file.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './fixtures/remove-tree.mjs';

export const PAIR_REFERENCE_TEXT=['# Pair collaboration','','INTRO','','<a id="pair-roles"></a>','## Pair roles','','ROLE RULES','',
 '<a id="pair-support"></a>','## Support','','NOT ATTACHED','','<a id="pair-messages"></a>','## Pair messages','','MESSAGE RULES','',
 '```text','## not a heading','```','','### Review messages','','REVIEW RULES','','<a id="pair-messages-token"></a>','### With a token','','TOKEN STEPS','',
 '### Without a token','','BLOCK RULES','','<a id="pair-next"></a>','## Next','','NOT ATTACHED',''].join('\n');
/** The installed references that a pair with a bridge member reads. */
export async function writePairReferences(hostHome){
 const root=path.join(hostHome,'skills/arc/references');
 await fs.mkdir(path.join(root,'superpowers'),{recursive:true});
 await fs.writeFile(path.join(root,'pair-collaboration-common.md'),PAIR_REFERENCE_TEXT);
 await fs.writeFile(path.join(root,'superpowers/test-driven-development.md'),'# TDD\n\nTDD RULES\n');
 return root;
}
export const PAIR_ID='pair-0123456789ab';
export const SHA=letter=>'sha256:'+letter.repeat(64);
export const AT='2026-12-29T00:00:00.000Z';
export async function pairHome(t){
 const userHome=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'arc-pair-')));
 t.after(()=>removeTree(userHome));
 return userHome;
}
export const member=(role,over={})=>({role,part:role==='arc_implementer'?'fixer':'judge',route:'bridge',platform:'codex',start:'now',
 dispatchId:role==='arc_implementer'?'impl-1':'test-1',agentId:null,prepare:null,tokenHash:null,attached:null,absences:0,endedAt:null,gateSnapshot:null,...over});
export const CHECK=id=>({id,descriptor:{executable:'/usr/bin/true',args:[id],cwd:'/repo',env:{},outputs:[]}});
export function pairRecord(over={}){
 return {version:1,pairId:PAIR_ID,requestId:'open-1',requestFingerprint:SHA('a'),kind:'task-fix',workflowId:'wf-1',taskId:'T1',recordMode:'cooperative',
  host:{platform:'claude',executionEnvironment:'claude-cli'},cwd:'/repo',target:{realpath:'/repo',gitCommonDir:'/repo/.git',head:'a'.repeat(40)},routingRevision:'rev-1',
  delegatedBy:{actorId:'operator',messageRef:'user:approve'},criteria:[{id:'C1',text:'works',deferToFinal:false}],checks:[CHECK('K1'),CHECK('K2')],findings:[],
  allowedPaths:['src/'],references:[],questionScope:null,limits:{maxFixRounds:3,maxRequests:3,maxReads:null},
  members:[member('arc_implementer'),member('arc_tester',{start:'on-demand',dispatchId:null})],
  state:'open',pauseReason:null,endReason:null,pausePending:null,
  turn:{seq:1,actor:'arc_implementer',next:'work',attempt:0,retries:0,segment:0,status:'active',step:'wait',contentBefore:{fingerprint:null,outside:{}},startedAt:AT,deadlineAt:null},
  rounds:[],requests:[],staging:null,deferredFindings:[],relay:{generation:0,restarts:0},attention:null,previousPairId:null,watchTokenHash:SHA('b'),createdAt:AT,updatedAt:AT,...over};
}

/** The one task of the first pair: registered, assigned and not started. */
async function registerTask({f,actor,checks,paths}){
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs');
 await initializeCooperativeWorkflow({...f.context(),input:{mode:'plan',actor,selection:{messageRef:'user:target',contentHash:SHA('a')}}});
 const statePath=path.join(f.cwd,'.git/arc/workflows/wf-1/state.json');
 const state=JSON.parse(await fs.readFile(statePath,'utf8'));
 state.revision=1;
 state.records.push({kind:'approval',messageRef:'a1',requestId:'approval:a1',revision:1,actor,source:'operator-attested',scopeVersion:0,targetVersion:1,data:{approvalVersion:1,documentVersion:1}});
 state.tasks.push({id:'T1',paths,criteria:['works'],requiredChecks:checks.map(item=>item.descriptor),dependencies:[],approvalRef:'a1',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,status:'pending'});
 state.intents.push({requestId:'assignment-intent',fingerprint:SHA('b'),operation:'assign-agent',taskId:'T1',paths,status:'prepared'});
 await fs.writeFile(statePath,JSON.stringify(state));
 return statePath;
}

/** `T1` is committed and the final check passed or failed. */
async function registerFinalCheck({f,statePath,actor,paths,passed}){
 const {runCooperativeCommand}=await import('../../lib/runtime/cooperative.mjs');
 const edit=async change=>{const state=JSON.parse(await fs.readFile(statePath,'utf8'));change(state);await fs.writeFile(statePath,JSON.stringify(state));};
 let assignment;
 await edit(state=>{
  [assignment]=state.intents.splice(0);
  Object.assign(state.tasks[0],{paths:[path.join(f.cwd,'base.mjs')],requiredChecks:[],status:'committed'});
 });
 const send=async(command,input)=>{
  const call=(name,value)=>runCooperativeCommand({cwd:f.cwd,workflowId:'wf-1',command:name,input:value});
  const {state,changeFingerprints}=await call('status');
  const result=await call(command,{expectedRevision:state.revision,actor,...input(changeFingerprints.final)});
  if(!result.persisted)throw Error(JSON.stringify(result));
 };
 const judge=async(id,operation,role,descriptor,status)=>{
  const data=changeFingerprint=>({scope:'final',actor:{id:'first-'+role,role},descriptor,changeFingerprint});
  await send('prepare',fingerprint=>({requestId:id,operation,arguments:data(fingerprint)}));
  await send('result',fingerprint=>({requestId:id+'-result',intentId:id,result:{status,messageRef:'fixture:'+id,data:{...data(fingerprint),verdict:status==='failed'?'unmet':'proven'}}}));
 };
 const final={kind:'final-test',finalScope:'initial'};
 await judge(passed?'initial':'found','check','tester',final,passed?'succeeded':'failed');
 return {edit,judge,assignment};
}

/** A real failed final check or review left the finding `X1`, and `FU1` is assigned to fix it. */
async function registerFollowUp({f,statePath,actor,paths,reviewed}){
 const {edit,judge,assignment}=await registerFinalCheck({f,statePath,actor,paths,passed:reviewed});
 if(reviewed)await judge('found','review','reviewer',{kind:'source-review',paths},'failed');
 await edit(state=>{
  state.findings.find(entry=>entry.id==='found:failure').id='X1';
  state.tasks.push({...state.tasks[0],id:'FU1',paths,status:'pending',followUp:{findingIds:['X1']}});
  state.intents.push({...assignment,taskId:'FU1'});
 });
}

/** Leases of other roles, already ended unless the entry says so. Each is one minute later than the one before and can be resumed. */
export async function earlierLeases(f,template,entries){
 const {createLease,writeRepositoryRecord}=await import('../../lib/runtime/role-dispatch-store.mjs');
 const {readProfileHash}=await import('../../lib/runtime/role-routing.mjs');
 for(const [index,{role,platform,...over}] of entries.entries()){
  const at=new Date(Date.parse(template.createdAt)-60000*(entries.length-index)).toISOString(),native=platform===f.hostPlatform;
  const lease={...template,role,requestId:'ended-'+over.dispatchId,route:native?'native':'bridge',targetPlatform:platform,profileHash:await readProfileHash(f.homes[platform],role),state:'completed',createdAt:at,updatedAt:at,
   allowedPaths:[],toolAccess:null,gate:null,ui:['arc_implementer','arc_tester'].includes(role)?{surfaces:['none'],evidence:null}:null,
   nativeAgentId:native?'agent-'+over.dispatchId:null,sessionId:native?null:'session-'+over.dispatchId,supervisor:native?null:{pid:999999,startTime:'gone'},...over};
  await createLease(f.claudeHome,lease);
  await writeRepositoryRecord(f.claudeHome,lease.dispatchId,{repository:path.join(f.cwd,'.git')});
 }
}

/** `task-fix` is the pair of one task with cooperative records. The other scenarios are the final-stage pairs, work without a plan and
 * `draft-questions`, where `fixer` is the platform of the Planner and `judge` that of the Scouter and the Architect.
 * In `review-observation` the final check passed, `fixer` is the platform of the reserved Reviewer and `judge` that of the ended final Tester.
 * A resumed dispatch names its scratch directory after its ID, so a test that runs one takes its own `ended` IDs.
 * `standalone` takes the active setup away and leaves the leases of the earlier Mixed routing in the store. Its members are native and own no
 * dispatch. `records` keeps the cooperative state of the scenario. */
export async function openFixture(t,{fixer='claude',judge='codex',tester=judge,scenario='task-fix',standalone=false,records=false,ended:{review='review-0',final='final-0',design='design-0'}={},limits,registration={claude:{state:'registered'},codex:{state:'registered'}}}={}){
 const {createRoutingFixture}=await import('./role-fixtures.mjs');
 const {prepareRoleDispatch}=await import('../../lib/runtime/role-routing.mjs');
 const {readLease,writeLease}=await import('../../lib/runtime/role-dispatch-store.mjs');
 const drafting=scenario==='draft-questions',watching=scenario==='review-observation',reviewed=scenario==='review-fix'||scenario==='plan-omitted',followUp=scenario==='final-test-fix'||scenario==='review-fix';
 const f=await createRoutingFixture(t,{roles:drafting?{arc_planner:fixer,arc_scouter:judge,arc_architect:judge}:{arc_implementer:fixer,arc_tester:tester,...(reviewed||watching?{arc_reviewer:watching?fixer:judge}:{})},limits});
 await writePairReferences(f.claudeHome);
 f.codex=await f.cli('codex');f.claude=await f.cli('claude');
 const context=f.context(),actor={id:'operator',role:'orchestrator'};
 const checks=['K1','K2'].map(id=>({id,descriptor:{...CHECK(id).descriptor,cwd:f.cwd}}));
 const allowedPaths=['src/'],paths=[path.join(f.cwd,'src')];
 if(scenario!=='task-fix'){
  await fs.mkdir(paths[0]);
  if(drafting){
   await fs.mkdir(path.join(f.cwd,'docs'));
   await fs.writeFile(path.join(f.cwd,'docs/spec.md'),'spec\n');
  }
  for(const file of ['base.mjs','src/a.mjs'])await fs.writeFile(path.join(f.cwd,file),'export default 0;\n');
  for(const args of [['add','-A'],['commit','-qm','base']])execFileSync('git',args,{cwd:f.cwd});
 }
 const statePath=scenario==='plan-omitted'||drafting?null:await registerTask({f,actor,checks,paths});
 if(followUp)await registerFollowUp({f,statePath,actor,paths,reviewed});
 if(watching)await registerFinalCheck({f,statePath,actor,paths,passed:true});
 const taskId=drafting?'draft-1':watching?'final':followUp?'FU1':'T1';
 const prepare=role=>drafting||watching?{role,taskId,requestId:'prepare-'+role}:({role,taskId,requestId:'prepare-'+role,allowedPaths,uiSurfaces:['none'],...(role==='arc_tester'?{mode:'task'}:{planRef:{depth:'Scoped',omissionReason:'Fixture'}})});
 const reserve=async role=>{
  const lease=await prepareRoleDispatch({context,assignment:prepare(role),expectedRevision:f.revision});
  if(lease.decision!=='allow')throw Error(JSON.stringify({reasons:lease.reasons,invalidFields:lease.invalidFields}));
  return lease;
 };
 // The Reviewer gate wants the earlier leases, so a cancelled Scouter is their template.
 let lease=await reserve(drafting?'arc_planner':watching?'arc_scouter':'arc_implementer');
 if(scenario!=='task-fix'){
  const saved=await readLease(f.claudeHome,lease.dispatchId);
  const plan={kind:'plan',depth:'Planned',approvalRef:'a1',head:'a'.repeat(40),documents:[{kind:'plan',path:'plan.md',approvedSha256:SHA('a'),pendingSha256:null,status:'ok'}]};
  if(followUp)await writeLease(f.claudeHome,{...saved,gate:plan},{now:Date.parse(saved.updatedAt)});
  if(watching)await writeLease(f.claudeHome,{...saved,state:'cancelled'});
  await earlierLeases(f,saved,[
   ...(followUp||watching?[{dispatchId:'impl-0',role:'arc_implementer',platform:fixer,taskId:'T1',gate:plan},
    {dispatchId:final,role:'arc_tester',platform:tester,taskId:'final',gate:{kind:'tester',mode:'final',finalScope:'initial'}}]:[]),
   ...(reviewed?[{dispatchId:review,role:'arc_reviewer',platform:judge,taskId:'final'}]:[]),
   ...(drafting?[{dispatchId:design,role:'arc_architect',platform:judge,taskId:'design'}]:[]),
  ]);
  if(watching)lease=await reserve('arc_reviewer');
 }
 await fs.mkdir(path.join(f.userHome,'.arc/mcp'),{recursive:true});
 await fs.writeFile(path.join(f.userHome,'.arc/mcp/config.json'),JSON.stringify({pairRegistrations:registration}));
 const entry=(role,part,start,platform,extra={})=>({role,part,start,route:platform==='claude'?'native':'bridge',...extra});
 const brief=(platform,text)=>platform==='codex'?{brief:text}:{};
 const onDemand=(part,extra={})=>entry('arc_tester',part,'on-demand',tester,
  tester==='codex'?{prepare:{...prepare('arc_tester'),...extra,expectedRevision:f.revision},brief:`Verify ${taskId}.`}:{});
 const resumed=(role,part,platform,dispatchId)=>entry(role,part,'resume',platform,{dispatchId,...brief(platform,`Check ${taskId} again.`)});
 const delegatedBy={actorId:'operator',messageRef:'user:approve'};
 const others={
  'task-fix':()=>[onDemand('judge')],
  'final-test-fix':()=>[onDemand('judge',{taskId:'final',mode:'final',finalScope:'recheck'})],
  'review-fix':()=>[resumed('arc_reviewer','judge',judge,review),resumed('arc_tester','confirmer',tester,final)],
  'plan-omitted':()=>[onDemand('chain'),resumed('arc_reviewer','judge',judge,review)],
 };
 const input=watching?{requestId:'open-1',kind:scenario,recordMode:'pair-only',taskId,hostPlatform:'claude',executionEnvironment:'claude-cli',delegatedBy,
  checks:checks.slice(0,1),references:[],questionScope:{directories:[],web:false,checkIds:['K1']},
  members:[entry('arc_reviewer','asker','now',fixer,{dispatchId:lease.dispatchId,...brief(fixer,`Review ${taskId}.`)}),resumed('arc_tester','answerer',tester,final)]}:drafting?{requestId:'open-1',kind:scenario,recordMode:'pair-only',taskId,hostPlatform:'claude',executionEnvironment:'claude-cli',delegatedBy,
  references:[{path:'docs/spec.md',version:4,sha256:'sha256:'+createHash('sha256').update('spec\n').digest('hex')}],questionScope:{directories:['src/'],web:false,checkIds:[]},
  members:[entry('arc_planner','asker','now',fixer,{dispatchId:lease.dispatchId,...brief(fixer,`Draft ${taskId}.`)}),
   entry('arc_scouter','answerer','on-demand',judge,judge==='codex'?{prepare:{...prepare('arc_scouter'),expectedRevision:f.revision},brief:`Research ${taskId}.`}:{}),
   resumed('arc_architect','answerer',judge,design)]}:{requestId:'open-1',kind:scenario==='plan-omitted'?'review-fix':scenario,recordMode:scenario==='plan-omitted'?'pair-only':'cooperative',
  taskId,hostPlatform:'claude',executionEnvironment:'claude-cli',
  delegatedBy,allowedPaths,criteria:[{id:'C1',text:'works'}],checks,
  ...(scenario==='task-fix'?{}:{findings:[{id:'X1',severity:'high'}]}),
  members:[entry('arc_implementer','fixer','now',fixer,{dispatchId:lease.dispatchId,...brief(fixer,`Implement ${taskId}.`)}),...others[scenario]()]};
 if(standalone){
  for(const home of Object.values(f.homes))await fs.rm(path.join(home,'arc-role-platform-routing.prepared.json'));
  await fs.rm(f.activePath);
  if(!records){
   await fs.rm(path.join(f.cwd,'.git/arc'),{recursive:true,force:true});
   input.recordMode='pair-only';
  }
  input.members=input.members.map(({dispatchId:_dispatchId,...entry})=>({...entry,...(entry.start==='resume'?{agentId:'agent-'+entry.role}:{})}));
 }
 const started=[];
 const deps={startRelay:async request=>{started.push(request);return {generation:1,pid:1,startTime:'fixture'};}};
 return {f,input,context,deps,started,statePath:watching?null:statePath};
}
