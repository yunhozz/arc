// Shared helpers for pair tests. Not a test file.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './fixtures/remove-tree.mjs';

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

export async function openFixture(t,{fixer='claude',judge='codex',limits,registration={claude:{state:'registered'},codex:{state:'registered'}}}={}){
 const {createRoutingFixture}=await import('./role-fixtures.mjs');
 const {initializeCooperativeWorkflow}=await import('../../lib/runtime/bootstrap.mjs');
 const {prepareRoleDispatch}=await import('../../lib/runtime/role-routing.mjs');
 const f=await createRoutingFixture(t,{roles:{arc_implementer:fixer,arc_tester:judge},limits});
 f.codex=await f.cli('codex');f.claude=await f.cli('claude');
 const context=f.context(),actor={id:'operator',role:'orchestrator'};
 await initializeCooperativeWorkflow({...context,input:{mode:'plan',actor,selection:{messageRef:'user:target',contentHash:SHA('a')}}});
 const statePath=path.join(f.cwd,'.git/arc/workflows/wf-1/state.json');
 const state=JSON.parse(await fs.readFile(statePath,'utf8'));
 const checks=['K1','K2'].map(id=>({id,descriptor:{...CHECK(id).descriptor,cwd:f.cwd}}));
 const allowedPaths=['src/'],paths=[path.join(f.cwd,'src')];
 state.revision=1;
 state.records.push({kind:'approval',messageRef:'a1',requestId:'approval:a1',revision:1,actor,source:'operator-attested',scopeVersion:0,targetVersion:1,data:{approvalVersion:1,documentVersion:1}});
 state.tasks.push({id:'T1',paths,criteria:['works'],requiredChecks:checks.map(item=>item.descriptor),dependencies:[],approvalRef:'a1',approvalVersion:1,documentVersion:1,scopeVersion:0,targetVersion:1,status:'pending'});
 state.intents.push({requestId:'assignment-intent',fingerprint:SHA('b'),operation:'assign-agent',taskId:'T1',paths,status:'prepared'});
 await fs.writeFile(statePath,JSON.stringify(state));
 const prepare=role=>({role,taskId:'T1',requestId:'prepare-'+role,allowedPaths,uiSurfaces:['none'],...(role==='arc_tester'?{mode:'task'}:{planRef:{depth:'Scoped',omissionReason:'Fixture'}})});
 const lease=await prepareRoleDispatch({context,assignment:prepare('arc_implementer'),expectedRevision:f.revision});
 if(lease.decision!=='allow')throw Error(JSON.stringify({reasons:lease.reasons,invalidFields:lease.invalidFields}));
 await fs.mkdir(path.join(f.userHome,'.arc/mcp'),{recursive:true});
 await fs.writeFile(path.join(f.userHome,'.arc/mcp/config.json'),JSON.stringify({pairRegistrations:registration}));
 const input={requestId:'open-1',kind:'task-fix',recordMode:'cooperative',taskId:'T1',hostPlatform:'claude',executionEnvironment:'claude-cli',
  delegatedBy:{actorId:'operator',messageRef:'user:approve'},allowedPaths,criteria:[{id:'C1',text:'works'}],checks,
  members:[{role:'arc_implementer',part:'fixer',start:'now',route:fixer==='claude'?'native':'bridge',dispatchId:lease.dispatchId,...(fixer==='codex'?{brief:'Implement T1.'}:{})},
   {role:'arc_tester',part:'judge',start:'on-demand',route:judge==='claude'?'native':'bridge',...(judge==='codex'?{prepare:{...prepare('arc_tester'),expectedRevision:f.revision},brief:'Verify T1.'}:{})}]};
 const started=[];
 const deps={startRelay:async request=>{started.push(request);return {generation:1,pid:1,startTime:'fixture'};}};
 return {f,input,context,deps,started,statePath};
}
