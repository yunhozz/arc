import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {claimGeneration, createPairRecord, createPairToken, listPairs, markSeen, readMessage, readPairRecord, writePairRecord, writeRelayHeartbeat} from '../../lib/runtime/pair-store.mjs';
import {controlPair, openPair, pairInputProblems, pairStatus, sendPairMessage, waitPairTurn} from '../../lib/runtime/pair-service.mjs';
import {executeWorkflowRequest} from '../../lib/runtime/command.mjs';
import {PAIR_ID, SHA, member, openFixture, pairHome, pairRecord} from './pair-fixtures.mjs';

const work={summary:'done',changedPaths:['src/a.mjs'],fixedFindingIds:[],focusedChecks:[],sectionsRead:[],stagingRequired:[]};
const code=result=>result.error?.code??result.reasons?.[0]?.code;

test('C1 the internal member end cannot be submitted through public pair-control',async t=>{
 const {userHome,deps}=await nativePair(t);
 const context={cwd:'/repo',workflowId:'wf-1',userHome};
 const result=await controlPair({context,input:{pairId:PAIR_ID,requestId:'external-end',action:'member_ended',dispatchId:'impl-1'}},deps);
 assert.equal(code(result),'invalid_request');
 const {listControls}=await import('../../lib/runtime/pair-store.mjs');
 assert.deepEqual(await listControls(userHome,PAIR_ID),[]);
});

test('N3 status returns immediately with an unreadable record and no live pair',async t=>{
 const userHome=await pairHome(t);
 await createPairRecord(userHome,pairRecord());
 const {pairDirectory}=await import('../../lib/runtime/pair-store.mjs');
 await fs.writeFile(path.join(pairDirectory(userHome,PAIR_ID),'pair.json'),'{');
 let now=0;
 const status=await pairStatus({context:{cwd:'/repo',workflowId:'wf-1',userHome},input:{waitMs:100}},
  {now:()=>now,sleep:async ms=>{now+=ms;}});
 assert.deepEqual([now,status.pairs],[0,[{pairId:PAIR_ID,state:'failed',endReason:'record_corrupt'}]]);
});

test('T1 real relay ends when the non-acting Tester dispatch is cancelled',async t=>{
 const fixture=await openFixture(t,{judge:'claude'});
 const {f,context,input}=fixture;
 const {prepareRoleDispatch}=await import('../../lib/runtime/role-routing.mjs');
 const {cancelRoleDispatch}=await import('../../lib/runtime/role-bridge.mjs');
 const {processAlive}=await import('../../lib/runtime/role-supervisor.mjs');
 const {setTimeout:delay}=await import('node:timers/promises');
 const {pairMemberEnded}=await import('../../lib/runtime/pair-service.mjs');
 const lease=await prepareRoleDispatch({context,expectedRevision:f.revision,assignment:{
  role:'arc_tester',mode:'task',taskId:'T1',requestId:'prepare-tester',allowedPaths:input.allowedPaths,uiSurfaces:['none']}});
 assert.equal(lease.decision,'allow');
 input.members[1].dispatchId=lease.dispatchId;
 input.members[0].agentId='fixture-implementer';
 await fs.cp(new URL('../../shared/skill/runtime/',import.meta.url),path.join(f.userHome,'.arc/runtime'),{recursive:true});
 const config=path.join(f.userHome,'.arc/mcp/config.json');
 await fs.writeFile(config,JSON.stringify({...JSON.parse(await fs.readFile(config,'utf8')),env:f.env}));
 const opened=await openPair(fixture);
 assert.equal(opened.decision,'allow',JSON.stringify(opened.reasons));
 t.after(async()=>{
  if(processAlive(opened.relay))process.kill(opened.relay.pid,'SIGTERM');
  for(let i=0;i<100&&processAlive(opened.relay);i++)await delay(20);
  assert.equal(processAlive(opened.relay),false);
 });
 const read=()=>readPairRecord(f.userHome,opened.pairId);
 for(let i=0;i<100&&(await read()).turn?.step!=='wait';i++)await delay(20);
 assert.equal((await read()).turn.step,'wait');
 assert.equal((await cancelRoleDispatch({context,dispatchId:lease.dispatchId})).decision,'allow');
 await pairMemberEnded({context,dispatchId:lease.dispatchId});
 for(let i=0;i<75&&processAlive(opened.relay);i++)await delay(40);
 const pair=await read();
 assert.deepEqual([pair.state,pair.endReason,processAlive(opened.relay)],['cancelled','member_cancelled',false]);
 assert.equal((await waitPairTurn({userHome:f.userHome,env:{},input:{tokens:[opened.tokens.arc_implementer],waitMs:0}})).status,'ended');
});

test('T2 oversized bridge brief is refused before pair creation',async t=>{
 const fixture=await openFixture(t,{fixer:'codex'});
 fixture.input.members[0].brief='가'.repeat(87382);
 const result=await openPair(fixture,fixture.deps);
 assert.equal(code(result),'invalid_request');
 assert.deepEqual((await listPairs(fixture.f.userHome)).pairs,[]);
});

test('T2 a brief publication failure after pair creation ends the pair',async t=>{
 const fixture=await openFixture(t,{fixer:'codex'});
 const link=fs.link;
 t.mock.method(fs,'link',async (source,destination)=>{
  if(destination.endsWith('/briefs/arc_implementer.md'))throw Error('fixture brief write failure');
  return link(source,destination);
 });
 const result=await openPair(fixture,fixture.deps);
 assert.equal(code(result),'relay_start_failed');
 assert.deepEqual((await listPairs(fixture.f.userHome)).pairs.map(pair=>[pair.state,pair.endReason]),[['failed','relay_failed']]);
});

test('T5 the first Implementer round leaves all fixes available even after an earlier exchange',async t=>{
 const {userHome,deps}=await nativePair(t,{rounds:[{seq:3,from:'arc_implementer',to:'arc_tester',messageRef:'fixture:work',
  contentFingerprint:null,officialFingerprint:null,changedPaths:[],checks:[],findingIds:[],contentUnchangedDuringCheck:false}]});
 const result=await pairStatus({context:{cwd:'/repo',workflowId:'wf-1',userHome},input:{pairIds:[PAIR_ID]}},deps);
 assert.equal(result.pairs[0].remaining.fixRounds,3);
});

test('T6 an unrelated corrupt pair leaves status waiting and cannot account for changes',async t=>{
 const fixture=await openFixture(t);
 const {context,deps,f}=fixture,opened=await openPair(fixture,deps);
 assert.equal(opened.decision,'allow');
 const other=await readPairRecord(f.userHome,opened.pairId);
 await createPairRecord(f.userHome,{...other,pairId:PAIR_ID,allowedPaths:['other.txt']});
 const {pairDirectory}=await import('../../lib/runtime/pair-store.mjs');
 await fs.writeFile(path.join(pairDirectory(f.userHome,PAIR_ID),'pair.json'),'{');
 await fs.writeFile(path.join(f.cwd,'other.txt'),'changed');
 let now=0;
 const timing={now:()=>now,sleep:async ms=>{now+=ms;}};
 const all=await pairStatus({context,input:{waitMs:100}},timing);
 assert.deepEqual([now,all.pairs[0].acceptance.outOfScopePaths,all.pairs[1].endReason],[100,['other.txt'],'record_corrupt']);
 const named=await pairStatus({context,input:{pairIds:[PAIR_ID],waitMs:100}},timing);
 assert.deepEqual([now,named.pairs[0].endReason],[100,'record_corrupt']);
});

test('T7 on-demand route and platform must match active routing',async t=>{
 const fixture=await openFixture(t);
 const judge=fixture.input.members[1];
 for(const override of [{route:'native'},{platform:'claude'}]){
  fixture.input.members[1]={...judge,...override};
  const result=await openPair(fixture,fixture.deps);
  assert.deepEqual([code(result),result.invalidFields?.[0]?.field],['invalid_request','members']);
 }
});

test('T7 unreadable active configuration holds before opening',async t=>{
 const fixture=await openFixture(t);
 await fs.writeFile(fixture.f.activePath,'{');
 const result=await openPair(fixture,fixture.deps);
 assert.equal(code(result),'activation_unverified');
 assert.deepEqual((await listPairs(fixture.f.userHome)).pairs,[]);
});

test('open returns tokens once and repeats idempotently',async t=>{
 const {input,context,deps,started,f}=await openFixture(t,{fixer:'claude',judge:'codex'});
 const first=await openPair({context,input},deps);
 assert.equal(first.decision,'allow',JSON.stringify(first.reasons));assert.equal(first.state,'open');assert.deepEqual(Object.keys(first.tokens).sort(),['arc_implementer','watch']);assert.equal(started.length,1);
 const again=await openPair({context,input},deps);
 assert.deepEqual([again.decision,again.pairId,again.tokens],['allow',first.pairId,undefined]);assert.equal(started.length,1);
 assert.equal(code(await openPair({context,input:{...input,allowedPaths:['lib/']}},deps)),'pair_exists');
 const text=JSON.stringify(await readPairRecord(f.userHome,first.pairId));for(const token of Object.values(first.tokens))assert.ok(!text.includes(token));
});

test('unsupported combinations never open',async t=>{
 const cases=[
  [{},{kind:'review-fix'},{},'kind_unsupported'],[{},{},{hostOs:'win32'},'os_unsupported'],
  [{registration:{}},{},{},'pair_server_not_registered'],[{registration:{claude:{state:'user_entry'},codex:{state:'user_entry'}}},{},{},'pair_server_user_entry'],
 ];
 for(const [options,change,extra,detail] of cases){
  const {input,context,deps,f}=await openFixture(t,{fixer:'claude',judge:'codex',...options});
  const held=await openPair({context,input:{...input,...change}},{...deps,...extra});
  assert.deepEqual([held.decision,code(held),held.detail],['hold','pair_unavailable',detail]);assert.deepEqual((await listPairs(f.userHome)).pairs,[]);
 }
});

for(const problem of ['missing marker','unreadable marker','damaged marker','unregistered anchor','missing anchor']){
 test(`open holds for a ${problem}`,async t=>{
  const fixture=await openFixture(t,{fixer:'claude',judge:'claude'});
  const {f,deps,started}=fixture;
  const marker=path.join(f.claudeHome,'arc-role-platform-routing.prepared.json');
  if(problem==='missing marker')await fs.unlink(marker);
  else if(problem==='unreadable marker'){
   await fs.unlink(marker);
   await fs.mkdir(marker);
  }
  else if(problem==='damaged marker')await fs.writeFile(marker,'{');
  else{
   const value=JSON.parse(await fs.readFile(marker,'utf8'));
   const anchor=problem==='missing anchor'?f.codexHome:path.join(f.userHome,'unregistered');
   value.activeConfigPath=path.join(anchor,'arc-role-platform-routing.json');
   await fs.writeFile(marker,JSON.stringify(value));
   if(problem==='missing anchor')await fs.rename(anchor,anchor+'-moved');
  }
  const result=await openPair(fixture,deps);
  assert.deepEqual([result.decision,code(result),result.tokens],['hold','activation_unverified',undefined]);
  assert.deepEqual(await listPairs(f.userHome),{pairs:[],corrupt:[]});
  assert.equal(started.length,0);
 });
}

test('open reports invalid, busy and missing inputs with their own codes',async t=>{
 const setup=()=>openFixture(t,{fixer:'claude',judge:'codex'});
 const missing=await setup();assert.equal(code(await openPair({context:missing.context,input:{...missing.input,taskId:'T9'}},missing.deps)),'records_required');
 const checks=await setup();assert.equal(code(await openPair({context:checks.context,input:{...checks.input,checks:checks.input.checks.slice(1)}},checks.deps)),'invalid_request');
 const unreserved=await setup();
 delete unreserved.input.members[0].dispatchId;
 assert.equal(code(await openPair(unreserved,unreserved.deps)),'member_not_ready');
 assert.deepEqual((await listPairs(unreserved.f.userHome)).pairs,[]);
 const taken=await setup();await createPairRecord(taken.f.userHome,pairRecord({taskId:'T8',members:[member('arc_implementer',{dispatchId:taken.input.members[0].dispatchId}),member('arc_tester')]}));
 assert.equal(code(await openPair({context:taken.context,input:taken.input},taken.deps)),'member_in_other_pair');
 const busy=await setup();await createPairRecord(busy.f.userHome,pairRecord({cwd:busy.f.cwd,target:{realpath:busy.f.cwd,gitCommonDir:busy.f.cwd+'/.git',head:'a'.repeat(40)},taskId:'T8',requestId:'other-open',allowedPaths:['docs/'],members:[member('arc_implementer',{route:'native',dispatchId:'x1'}),member('arc_tester',{dispatchId:'x2'})]}));
 assert.equal(code(await openPair({context:busy.context,input:busy.input},busy.deps)),'worktree_busy');
 const broken=await setup(),failed=await openPair({context:broken.context,input:broken.input},{...broken.deps,startRelay:async()=>{throw Error('no');}});
 assert.equal(code(failed),'relay_start_failed');const [pair]=(await listPairs(broken.f.userHome)).pairs;assert.deepEqual([pair.state,pair.endReason],['failed','relay_failed']);
});

test('a refused first bridge turn is returned as is',async t=>{
 const {input,context,deps,f,started}=await openFixture(t,{fixer:'codex',judge:'codex'});
 const held=await openPair({context,input},{...deps,run:async()=>({decision:'hold',reasons:[{code:'environment_unverified',releaseCondition:'x'}]})});
 assert.equal(code(held),'environment_unverified');assert.equal(started.length,0);
 const [pair]=(await listPairs(f.userHome)).pairs;assert.deepEqual([pair.state,pair.endReason],['failed','relay_failed']);
});

async function nativePair(t,over={}){
 const userHome=await pairHome(t),fixer=createPairToken(PAIR_ID),judge=createPairToken(PAIR_ID),watch=createPairToken(PAIR_ID),started=[];let now=Date.parse('2026-12-29T00:00:00Z');
 await createPairRecord(userHome,pairRecord({watchTokenHash:watch.hash,members:[member('arc_implementer',{route:'native',agentId:'a1',tokenHash:fixer.hash,attached:'2026-12-29T00:00:00.000Z'}),member('arc_tester',{route:'native',agentId:'a2',tokenHash:judge.hash})],...over}));
 await writeRelayHeartbeat(userHome,PAIR_ID,{generation:1,at:now});
 const deps={now:()=>now,sleep:async ms=>{now+=ms;await writeRelayHeartbeat(userHome,PAIR_ID,{generation:1,at:now});},startRelay:async input=>{started.push(input);return {generation:2,pid:1,startTime:'s'};}};
 const call=(fn,input,env={})=>fn({userHome,env,input},deps);
 return {userHome,call,deps,started,tokens:{fixer:fixer.token,judge:judge.token,watch:watch.token},advance:ms=>{now+=ms;}};
}

test('only the actor of the turn can send',async t=>{
 const {call,tokens}=await nativePair(t),send=(token,extra={},env)=>call(sendPairMessage,{token,seq:1,kind:'work_done',body:work,...extra},env);
 assert.equal(code(await send(undefined)),'pair_token_invalid');assert.equal(code(await send(tokens.fixer+'x')),'pair_token_invalid');
 assert.equal(code(await send(tokens.judge)),'not_your_turn');assert.equal(code(await send(tokens.watch)),'pair_token_invalid');
 assert.equal(code(await send(tokens.fixer,{},{ARC_BRIDGE_CHILD:'1'})),'pair_token_invalid');
 assert.equal(code(await send(tokens.fixer,{body:{...work,summary:'x'.repeat(32769)}})),'message_too_large');
 assert.equal(code(await send(tokens.fixer,{body:{summary:'s'}})),'message_invalid');
 assert.equal(code(await send(tokens.fixer,{body:{...work,password:'p'}})),'secret_detected');
 assert.deepEqual(await send(tokens.fixer),{accepted:true,seq:1,duplicate:false,next:'wait'});
 assert.equal((await send(tokens.fixer)).duplicate,true);assert.equal(code(await send(tokens.fixer,{body:{...work,summary:'other'}})),'turn_already_sent');
});

test('wait reports the turn, the limit, a pause and the end',async t=>{
 const {call,tokens}=await nativePair(t);
 const turn=await call(waitPairTurn,{tokens:[tokens.fixer],waitMs:0});assert.deepEqual([turn.status,turn.seq,turn.next,turn.body],['your_turn',1,'work',null]);
 assert.deepEqual(await call(waitPairTurn,{tokens:[tokens.fixer],waitMs:0}),turn);
 const statuses=[];for(let i=0;i<8;i++)statuses.push((await call(waitPairTurn,{tokens:[tokens.judge]})).status);
 assert.deepEqual(statuses,[...Array(6).fill('waiting'),'expired','expired']);
 const paused=await nativePair(t,{state:'paused',pauseReason:'staging'});assert.deepEqual(await paused.call(waitPairTurn,{tokens:[paused.tokens.judge],waitMs:0}),{status:'paused',pauseReason:'staging'});
 const ended=await nativePair(t,{state:'passed',endReason:'verified',turn:null});assert.deepEqual(await ended.call(waitPairTurn,{tokens:[ended.tokens.judge],waitMs:0}),{status:'ended',state:'passed',endReason:'verified'});
});

test('a dead relay restarts once and a live or sleeping one does not',async t=>{
 const f=await nativePair(t);f.advance(31000);await f.call(waitPairTurn,{tokens:[f.tokens.judge],waitMs:0});
 assert.deepEqual(f.started.map(item=>item.mode),['work']);
 const second=await nativePair(t,{relay:{generation:2,restarts:1}});second.advance(31000);await second.call(waitPairTurn,{tokens:[second.tokens.judge],waitMs:0});
 assert.deepEqual(second.started.map(item=>item.mode),['lost']);
 const alive=await nativePair(t);const {claimGeneration}=await import('../../lib/runtime/pair-store.mjs'),{processStartTime}=await import('../../lib/runtime/role-supervisor.mjs');
 await claimGeneration(alive.userHome,PAIR_ID,{generation:1,pid:process.pid,startTime:processStartTime(process.pid)},()=>false);
 alive.advance(3600000);await alive.call(waitPairTurn,{tokens:[alive.tokens.judge],waitMs:0});assert.deepEqual(alive.started,[]);
});

test('status keeps the acceptance facts and hides hashes',async t=>{
 const {userHome,deps}=await nativePair(t,{state:'passed',endReason:'verified',turn:null}),context={cwd:'/repo',userHome,env:{},workflowId:'wf-1',hostPlatform:undefined,executionEnvironment:undefined};
 const status=await pairStatus({context,input:{pairIds:[PAIR_ID]}},{...deps,readChanges:async()=>({contentMatches:true,requiredChecksPassed:true,openFindingIds:[],outOfScopePaths:[]})});
 assert.deepEqual(status.pairs[0].acceptance,{contentMatches:true,requiredChecksPassed:true,openFindingIds:[],outOfScopePaths:[],deferredFindingIds:[],stagingConfirmRequired:false});
 assert.ok(!JSON.stringify(status).includes('tokenHash'));
});

test('control reports missing, closed and unanswered requests',async t=>{
 const {userHome,deps}=await nativePair(t),context={cwd:'/repo',userHome,env:{},workflowId:'wf-1'},control=(input,extra={})=>controlPair({context,input:{pairId:PAIR_ID,requestId:'c1',action:'pause',...input}},{...deps,...extra});
 assert.equal(code(await control({pairId:'pair-ffffffffffff'})),'pair_not_found');assert.equal(code(await control({})),'relay_busy');
 const ended=await nativePair(t,{state:'cancelled',endReason:'orchestrator',turn:null});
 assert.equal(code(await controlPair({context:{...context,userHome:ended.userHome},input:{pairId:PAIR_ID,requestId:'c1',action:'resume'}},ended.deps)),'pair_closed');
});

test('pair commands are denied inside a bridge child and unknown keys are listed',async()=>{
 for(const command of ['pair-open','pair-status','pair-control'])assert.equal((await executeWorkflowRequest({command,cwd:'/repo',workflowId:'wf-1',input:{}},{env:{ARC_BRIDGE_CHILD:'1'}})).exitCode,2);
 assert.deepEqual(pairInputProblems('pair-control',{pairId:PAIR_ID,requestId:'c1',action:'stop',extra:1}).map(item=>item.field).sort(),['action','extra']);
});

test('control rejects unsafe resume options and reserved request suffixes',async t=>{
 const {userHome,deps}=await nativePair(t),context={cwd:'/repo',userHome,env:{},workflowId:'wf-1'};
 const control=input=>controlPair({context,input:{pairId:PAIR_ID,requestId:'resume-1',action:'resume',...input}},deps);
 for(const input of [{requestId:'resume.result'},{extendMinutes:61},{extendMinutes:'5'},{note:12},{note:'https://example.test/?password=unsafe'}]){
  assert.equal(code(await control(input)),'invalid_request');
 }
 const {listControls}=await import('../../lib/runtime/pair-store.mjs');
 assert.deepEqual(await listControls(userHome,PAIR_ID),[]);
});

const statusContext=userHome=>({cwd:'/repo',workflowId:'wf-1',userHome});
const sendWork=f=>f.call(sendPairMessage,{token:f.tokens.fixer,seq:1,kind:'work_done',body:work});
const readStatus=(f,input={},extra={},context={})=>pairStatus({context:{...statusContext(f.userHome),...context},input},{...f.deps,...extra});
const restartedPair={relay:{generation:2,restarts:1}};
async function deadRelayPair(t,over){
 const f=await nativePair(t,over);
 assert.equal(await claimGeneration(f.userHome,PAIR_ID,{generation:1,pid:999999,startTime:'gone'},()=>false),true);
 f.advance(31000);
 return f;
}

test('an accepted send restarts a dead relay once after storing the message',async t=>{
 for(const [over,mode] of [[{},'work'],[restartedPair,'lost']]){
  const f=await deadRelayPair(t,over);
  const stored=[],start=f.deps.startRelay;
  f.deps.startRelay=async request=>{stored.push((await readMessage(f.userHome,PAIR_ID,1))?.kind);return start(request);};
  assert.deepEqual(await sendWork(f),{accepted:true,seq:1,duplicate:false,next:'wait'});
  assert.deepEqual([f.started.map(item=>item.mode),stored],[[mode],['work_done']]);
 }
});

test('a repeated send restarts a dead relay and a rejected one does not',async t=>{
 const f=await nativePair(t);
 await sendWork(f);
 f.advance(31000);
 assert.equal(code(await f.call(sendPairMessage,{token:f.tokens.fixer,seq:1,kind:'work_done',body:{...work,summary:'other'}})),'turn_already_sent');
 assert.deepEqual(f.started,[]);
 assert.deepEqual(await sendWork(f),{accepted:true,seq:1,duplicate:true,next:'wait'});
 assert.deepEqual(f.started.map(item=>item.mode),['work']);
});

test('status leaves the first relay start to a pair-open that is still running',async t=>{
 const fixture=await openFixture(t,{fixer:'codex',judge:'codex'}),{context,input,f}=fixture;
 const {currentGeneration}=await import('../../lib/runtime/pair-store.mjs');
 const {processAlive,processStartTime}=await import('../../lib/runtime/role-supervisor.mjs');
 let now=Date.now(),starts=0,during;
 const deps={now:()=>now,startRelay:async({userHome,pairId})=>{
  starts++;
  const owner={generation:((await currentGeneration(userHome,pairId))?.generation??0)+1,pid:process.pid,startTime:processStartTime(process.pid)};
  if(!await claimGeneration(userHome,pairId,owner,processAlive))throw Error('A relay already runs');
  return owner;
 },run:async()=>{
  now+=31000;
  during=await pairStatus({context,input:{}},deps);
  return {decision:'allow'};
 }};
 const opened=await openPair({context,input},deps);
 assert.deepEqual([opened.decision,code(opened),starts],['allow',undefined,1]);
 assert.deepEqual(during.pairs.map(pair=>[pair.state,pair.relay.generation,pair.relay.alive]),[['open',0,false]]);
 assert.equal((await readPairRecord(f.userHome,opened.pairId)).state,'open');
});

test('a failed relay start leaves the send result and the status unchanged',async t=>{
 const f=await deadRelayPair(t);
 let attempts=0;
 f.deps.startRelay=async()=>{attempts++;throw Error('no relay');};
 assert.deepEqual(await sendWork(f),{accepted:true,seq:1,duplicate:false,next:'wait'});
 assert.equal(attempts,1);
 const status=await readStatus(f);
 assert.deepEqual([status.decision,status.pairs[0].state,status.pairs[0].relay.alive,attempts],['allow','open',false,2]);
});

test('status restarts a dead relay once, however often it reads the pair',async t=>{
 for(const [over,mode] of [[{},'work'],[restartedPair,'lost']]){
  const f=await deadRelayPair(t,over);
  let reads=0;
  const status=await readStatus(f,{waitMs:2000},{sleep:async ms=>{reads++;f.advance(ms);}});
  assert.deepEqual([f.started.map(item=>item.mode),reads,status.pairs.map(pair=>pair.state)],[[mode],4,['open']]);
 }
});

test('send and status start no relay that lives, sleeps, is not needed or belongs to another workflow',async t=>{
 const {processStartTime}=await import('../../lib/runtime/role-supervisor.mjs');
 const live=await nativePair(t);
 await readStatus(live);await sendWork(live);
 assert.deepEqual(live.started,[]);
 const sleeping=await nativePair(t);
 await claimGeneration(sleeping.userHome,PAIR_ID,{generation:1,pid:process.pid,startTime:processStartTime(process.pid)},()=>false);
 sleeping.advance(3600000);
 await readStatus(sleeping);assert.equal((await sendWork(sleeping)).accepted,true);
 assert.deepEqual(sleeping.started,[]);
 for(const [over,sent] of [[{state:'paused',pauseReason:'requested'},'pair_paused'],[{state:'passed',endReason:'verified',turn:null},'pair_closed']]){
  const f=await deadRelayPair(t,over);
  assert.equal((await readStatus(f,{pairIds:[PAIR_ID]})).pairs[0].state,over.state);
  assert.equal(code(await sendWork(f)),sent);
  assert.deepEqual(f.started,[]);
 }
 const other=await deadRelayPair(t);
 for(const context of [{workflowId:'wf-2'},{cwd:'/other'}])assert.deepEqual((await readStatus(other,{pairIds:[PAIR_ID]},{},context)).pairs,[]);
 assert.deepEqual(other.started,[]);
});

test('a role waits through a pause until waitMs has passed',async t=>{
 const f=await nativePair(t,{state:'paused',pauseReason:'staging'}),start=f.deps.now();
 const wait=waitMs=>f.call(waitPairTurn,{tokens:[f.tokens.fixer],waitMs});
 assert.deepEqual([await wait(0),f.deps.now()-start],[{status:'paused',pauseReason:'staging'},0]);
 assert.deepEqual([await wait(12000),f.deps.now()-start],[{status:'paused',pauseReason:'staging'},12000]);
});

test('a waiting role learns that a paused pair resumed, ended or reached the limit',async t=>{
 const waitUntil=async changes=>{
  const f=await nativePair(t,{state:'paused',pauseReason:'requested'}),{sleep}=f.deps;
  f.deps.sleep=async ms=>{
   await sleep(ms);
   await writePairRecord(f.userHome,{...await readPairRecord(f.userHome,PAIR_ID),pauseReason:null,...changes},{generation:0,now:f.deps.now()});
  };
  return f.call(waitPairTurn,{tokens:[f.tokens.fixer],waitMs:60000});
 };
 const turn=await waitUntil({state:'open'});
 assert.deepEqual([turn.status,turn.seq,turn.next],['your_turn',1,'work']);
 assert.deepEqual(await waitUntil({state:'cancelled',endReason:'orchestrator',turn:null}),{status:'ended',state:'cancelled',endReason:'orchestrator'});
 const late=await nativePair(t,{state:'paused',pauseReason:'requested'}),start=late.deps.now();
 // 65 minutes is the limit; 10 seconds of it are left.
 await markSeen(late.userHome,PAIR_ID,'arc_implementer',{seq:1,at:start,waitingSince:start-3890000});
 assert.deepEqual(await late.call(waitPairTurn,{tokens:[late.tokens.fixer],waitMs:60000}),{status:'expired'});
 assert.equal(late.deps.now()-start,10000);
});

test('a verify turn names the checks that the relay accepts and other turns name none',async t=>{
 const round=(seq,from,letter,checks=[])=>({seq,from,to:from==='arc_tester'?'arc_implementer':'arc_tester',messageRef:'fixture:'+seq,
  contentFingerprint:SHA(letter),officialFingerprint:SHA(letter),changedPaths:[],checks,findingIds:[],contentUnchangedDuringCheck:from==='arc_tester'?true:null});
 const work1=round(1,'arc_implementer','c');
 const incomplete=round(2,'arc_tester','c',[{checkId:'K1',intentId:'i1',verdict:'proven'},{checkId:'K2',intentId:'i2',verdict:'cancelled'}]);
 for(const [seq,letter,rounds,expected] of [
  [2,'c',[work1],['K1','K2']],
  [3,'c',[work1,incomplete],['K2']],
  [4,'d',[work1,incomplete],['K1','K2']], // The files changed during turn 3.
 ]){
  const f=await nativePair(t,{rounds,turn:{...pairRecord().turn,seq,actor:'arc_tester',next:'verify',contentBefore:{fingerprint:SHA(letter),outside:{}}}});
  const turn=await f.call(waitPairTurn,{tokens:[f.tokens.judge],waitMs:0});
  assert.deepEqual([turn.status,turn.checkIds],['your_turn',expected]);
  const checks=expected.map(checkId=>({checkId,run:'passed',verdict:'proven',command:'true',exitCode:0,evidence:'fixture'}));
  const body={result:'pass',checks,criteria:[{id:'C1',verdict:'proven',evidence:'fixture'}],findings:[],resolvedFindingIds:[]};
  assert.equal((await f.call(sendPairMessage,{token:f.tokens.judge,seq,kind:'verdict',body})).accepted,true);
 }
 for(const next of ['work','fix']){
  const f=await nativePair(t,{turn:{...pairRecord().turn,next}});
  assert.deepEqual((await f.call(waitPairTurn,{tokens:[f.tokens.fixer],waitMs:0})).checkIds,[]);
 }
});

test('watch receives a pause but no member turn while polling',async t=>{
 const f=await nativePair(t,{state:'paused',pauseReason:'requested'}),start=f.deps.now();
 assert.deepEqual(await f.call(waitPairTurn,{tokens:[f.tokens.watch],waitMs:60000}),{status:'paused',pairId:PAIR_ID,pauseReason:'requested'});
 assert.equal(f.deps.now(),start);
 const staging=await nativePair(t,{state:'paused',pauseReason:'staging',attention:{code:'staging',paths:['src/a.mjs']}});
 assert.deepEqual(await staging.call(waitPairTurn,{tokens:[staging.tokens.watch],waitMs:0}),{status:'attention',pairId:PAIR_ID,code:'staging',paths:['src/a.mjs']});
 const open=await nativePair(t);
 assert.deepEqual(await open.call(waitPairTurn,{tokens:[open.tokens.watch],waitMs:0}),{status:'waiting'});
});

test('status identifies a corrupt record without returning its contents',async t=>{
 const f=await nativePair(t);
 const fs=await import('node:fs/promises'),{pairDirectory}=await import('../../lib/runtime/pair-store.mjs');
 await fs.writeFile(pairDirectory(f.userHome,PAIR_ID)+'/pair.json','{');
 assert.deepEqual((await pairStatus({context:{cwd:'/repo',workflowId:'wf-1',userHome:f.userHome},input:{pairIds:[PAIR_ID]}})).pairs,
  [{pairId:PAIR_ID,state:'failed',endReason:'record_corrupt'}]);
});

test('resume notes are labelled independently of the partner message',async t=>{
 const f=await nativePair(t,{references:[{kind:'resume-note',seq:1,note:'Continue with K1.'}]});
 const turn=await f.call(waitPairTurn,{tokens:[f.tokens.fixer],waitMs:0});
 assert.equal(turn.body,null);
 assert.deepEqual(turn.references,[{kind:'resume-note',seq:1,note:'Continue with K1.',source:'orchestrator'}]);
});

test('open refuses overlapping paths and a full slot before writing a pair',async t=>{
 const overlap=await openFixture(t);
 await createPairRecord(overlap.f.userHome,pairRecord({requestId:'other-open',cwd:overlap.f.cwd,
  target:{realpath:overlap.f.cwd,gitCommonDir:overlap.f.cwd+'/.git',head:'a'.repeat(40)}}));
 assert.equal(code(await openPair(overlap,overlap.deps)),'allowed_paths_overlap');
 const slots=await openFixture(t,{limits:{total:10,concurrent:1}});
 assert.equal(code(await openPair(slots,slots.deps)),'capacity_exhausted');
 assert.deepEqual((await listPairs(slots.f.userHome)).pairs,[]);
});

test('open prunes terminal records older than 30 days and rejects an unsafe brief',async t=>{
 const old=await openFixture(t);
 await createPairRecord(old.f.userHome,pairRecord({requestId:'other-open',state:'failed',endReason:'relay_failed',turn:null}));
 const opened=await openPair(old,{...old.deps,now:()=>Date.parse('2026-12-29T00:00:00Z')+31*86400000});
 assert.deepEqual((await listPairs(old.f.userHome)).pairs.map(pair=>pair.pairId),[opened.pairId]);
 const unsafe=await openFixture(t,{fixer:'codex',judge:'codex'});
 unsafe.input.members[0].brief='Read https://example.test/?token=secret.';
 assert.equal(code(await openPair(unsafe,unsafe.deps)),'invalid_request');
 assert.deepEqual((await listPairs(unsafe.f.userHome)).pairs,[]);
});

test('a relay start that fails after claiming cancels the bridge and fails the pair',async t=>{
 const fixture=await openFixture(t,{fixer:'codex',judge:'codex'});
 await fixture.f.codex.setScenario({delayMs:30000});
 const result=await openPair(fixture,{startRelay:async({userHome,pairId})=>{
  if(!await claimGeneration(userHome,pairId,{generation:1,pid:process.pid,startTime:'fixture'},()=>false))
   throw Error('Fixture could not claim the generation');
  throw Error('relay unavailable');
 }});
 assert.equal(code(result),'relay_start_failed');
 const {readLease}=await import('../../lib/runtime/role-dispatch-store.mjs');
 const {setTimeout:delay}=await import('node:timers/promises');
 const lease=()=>readLease(fixture.f.claudeHome,fixture.input.members[0].dispatchId);
 for(let i=0;i<100&&(await lease()).state!=='cancelled';i++)await delay(50);
 assert.equal((await lease()).state,'cancelled');
 const pair=await readPairRecord(fixture.f.userHome,result.pairId);
 assert.deepEqual([pair.state,pair.endReason,pair.relay.generation,result.tokens],['failed','relay_failed',1,undefined]);
});

test('a throwing bridge start cancels the dispatch and returns a bounded error',async t=>{
 const fixture=await openFixture(t,{fixer:'codex',judge:'codex'});
 const {f,input,deps,started}=fixture;
 const {runBridgeDispatch}=await import('../../lib/runtime/role-bridge.mjs');
 const {readLease}=await import('../../lib/runtime/role-dispatch-store.mjs');
 const {setTimeout:delay}=await import('node:timers/promises');
 const dispatchId=input.members[0].dispatchId;
 const lease=()=>readLease(f.claudeHome,dispatchId);
 await f.codex.setScenario({delayMs:30000});
 const result=await openPair(fixture,{...deps,run:async request=>{
  const running=await runBridgeDispatch(request);
  if(running.decision!=='allow')return running;
  throw Error('private bridge error');
 }});
 assert.deepEqual(result,{decision:'hold',reasons:[{code:'relay_start_failed'}],pairId:result.pairId});
 assert.equal(started.length,0);
 for(let i=0;i<100&&(await lease()).state!=='cancelled';i++)await delay(50);
 assert.equal((await lease()).state,'cancelled');
 const pair=await readPairRecord(f.userHome,result.pairId);
 assert.deepEqual([pair.state,pair.endReason],['failed','relay_failed']);
});

for(const state of ['open','passed']){
 test(`acceptance reports only out-of-scope changes for a pair in state ${state}`,async t=>{
  const fixture=await openFixture(t);
  const {f,context,statePath,deps}=fixture;
  const put=(file,contents)=>fs.writeFile(path.join(f.cwd,file),contents);
  await put('baseline.txt','before pair open');
  const opened=await openPair(fixture,deps);
  assert.equal(opened.decision,'allow');
  const pair=await readPairRecord(f.userHome,opened.pairId);
  const saved=JSON.parse(await fs.readFile(statePath,'utf8'));
  saved.tasks[0].paths.push(path.join(f.cwd,'registered'));
  await fs.writeFile(statePath,JSON.stringify(saved));
  await createPairRecord(f.userHome,pairRecord({cwd:f.cwd,target:pair.target,taskId:'T2',allowedPaths:['other/']}));
  const {readLease,writeLease,writeWorktreeRecord}=await import('../../lib/runtime/role-dispatch-store.mjs');
  const lease=await readLease(f.claudeHome,fixture.input.members[0].dispatchId);
  const dispatchId='other-running';
  await writeLease(f.claudeHome,{...lease,dispatchId,state:'running',nativeAgentId:'fixture-agent',allowedPaths:['running/']});
  await writeWorktreeRecord(f.claudeHome,dispatchId,{worktree:f.cwd,segment:lease.segment});
  for(const dir of ['registered','other','running','src']){
   await fs.mkdir(path.join(f.cwd,dir));
   await put(dir+'/changed.txt','new change');
  }
  await put('outside.txt','new change');
  if(state==='passed'){
   const {writePairRecord}=await import('../../lib/runtime/pair-store.mjs');
   await writePairRecord(f.userHome,{...pair,state,endReason:'verified',turn:null},{generation:0,now:Date.now()});
  }
  const status=await pairStatus({context,input:{pairIds:[pair.pairId]}});
  assert.equal(status.pairs[0].state,state);
  assert.deepEqual(status.pairs[0].acceptance.outOfScopePaths,state==='open'?['outside.txt']:['baseline.txt','outside.txt']);
 });
}

test('acceptance cannot look clean when cooperative facts are unreadable',async t=>{
 const fixture=await openFixture(t);
 const {context,statePath,deps}=fixture;
 const opened=await openPair(fixture,deps);
 assert.equal(opened.decision,'allow');
 await fs.writeFile(statePath,'{');
 const status=await pairStatus({context,input:{pairIds:[opened.pairId]}});
 assert.deepEqual(status.pairs[0].acceptance,{contentMatches:false,requiredChecksPassed:false,
  openFindingIds:[],outOfScopePaths:[],deferredFindingIds:[],stagingConfirmRequired:false});
});

test('a bridge–bridge pair finishes through the detached relay',{timeout:45000},async t=>{
 const fs=await import('node:fs/promises'),path=await import('node:path');
 const {setTimeout:delay}=await import('node:timers/promises');
 const {processAlive}=await import('../../lib/runtime/role-supervisor.mjs');
 const {readLease}=await import('../../lib/runtime/role-dispatch-store.mjs');
 const fixture=await openFixture(t,{fixer:'codex',judge:'codex'}),{f,context,input,statePath}=fixture;
 const file=path.join(f.cwd,'src/a.mjs');
 const runtime=path.join(f.userHome,'.arc/runtime');
 await fs.cp(new URL('../../shared/skill/runtime/',import.meta.url),runtime,{recursive:true});
 await fs.writeFile(path.join(f.userHome,'.arc/mcp/config.json'),JSON.stringify({env:f.env}));
 const block=(seq,kind,body)=>`<!-- arc-pair-message:begin -->\n${JSON.stringify({seq,kind,body})}\n<!-- arc-pair-message:end -->`;
 const cliScenario=(seq,sandbox)=> {
  const thread='01a1c596-43f9-77a0-b0bb-'+(seq%2?'000000000071':'000000000072');
  return {events:[{type:'thread.started',thread_id:thread},{type:'turn.completed'}],writes:[{
   path:path.join(f.codexHome,'sessions/2026/11/10',`rollout-2026-11-10T00-00-00-${thread}.jsonl`),
   content:[{type:'session_meta',payload:{id:thread}},{type:'turn_context',payload:{model:'gpt-6-luna',effort:'low',approval_policy:'never',sandbox_policy:{type:sandbox}}}].map(JSON.stringify).join('\n')+'\n',
  }]};
 };
 const writeWork=(seq,fixedFindingIds=[])=>f.codex.setScenario({
  ...cliScenario(seq,'workspace-write'),writes:[...cliScenario(seq,'workspace-write').writes,{path:file,content:`export default ${seq};\n`}],outputFile:block(seq,'work_done',{...work,fixedFindingIds}),delayMs:700,
 });
 const verdict=(seq,result,findings=[],resolvedFindingIds=[])=>f.codex.setScenario({
  ...cliScenario(seq,'workspace-write'),outputFile:block(seq,'verdict',{result,findings,resolvedFindingIds,
   checks:input.checks.map(({id,descriptor},index)=>({checkId:id,run:result==='fail'&&index===0?'failed':'passed',verdict:result==='fail'&&index===0?'unmet':'proven',
    command:[descriptor.executable,...descriptor.args].join(' '),exitCode:result==='fail'&&index===0?1:0,evidence:'fixture check'})),
   criteria:[{id:'C1',verdict:result==='pass'?'proven':'unmet',evidence:'fixture check'}]}),delayMs:700,
 });
 await writeWork(1);
 const opened=await openPair({context,input});
 assert.equal(opened.decision,'allow',JSON.stringify(opened.reasons));
 t.after(async()=>{
  if(processAlive(opened.relay))process.kill(opened.relay.pid,'SIGTERM');
  for(let i=0;i<100&&processAlive(opened.relay);i++)await delay(20);
  assert.equal(processAlive(opened.relay),false);
 });
 const state=JSON.parse(await fs.readFile(statePath,'utf8'));
 state.intents[0].status='succeeded';
 state.assignments.push({intentId:'assignment-intent',taskId:'T1',agentId:input.members[0].dispatchId,status:'active',source:'operator-attested',identityVerified:false});
 await fs.writeFile(statePath,JSON.stringify(state));
 const finding={id:'F1',severity:'high',location:'src/a.mjs:1',summary:'Fixture failure',expected:'3',actual:'1'};
 for(let i=0;i<100&&!await fs.stat(f.codex.recordPath).catch(()=>null);i++)await delay(20);
 assert.ok(await fs.stat(f.codex.recordPath));
 await verdict(2,'fail',[finding]);
 const waitMessage=async seq=>{
  const {readMessage}=await import('../../lib/runtime/pair-store.mjs');
  for(let attempt=0;attempt<220;attempt++){
   if(await readMessage(f.userHome,opened.pairId,seq))return;
   const pair=await readPairRecord(f.userHome,opened.pairId);
   assert.equal(pair.state,'open',JSON.stringify({state:pair.state,attention:pair.attention}));
   await delay(50);
  }
  const pair=await readPairRecord(f.userHome,opened.pairId);
  const lease=await readLease(f.claudeHome,input.members[0].dispatchId);
  assert.fail(`Pair did not receive message ${seq}: ${JSON.stringify({turn:pair.turn,leaseState:lease.state,leaseReasons:lease.reasons,worker:processAlive(opened.relay)})}`);
 };
 await waitMessage(2);
 await writeWork(3,['F1']);
 await waitMessage(3);
 const stored=JSON.parse(await fs.readFile(statePath,'utf8'));
 await verdict(4,'pass',[],[...new Set(['F1',...stored.findings.map(item=>item.id)])]);
 const status=await pairStatus({context,input:{pairIds:[opened.pairId],waitMs:10000}});
 assert.deepEqual([status.pairs[0].state,status.pairs[0].endReason],['passed','verified'],JSON.stringify(status.pairs[0]));
 assert.deepEqual(status.pairs[0].acceptance,{contentMatches:true,requiredChecksPassed:true,openFindingIds:[],outOfScopePaths:[],deferredFindingIds:[],stagingConfirmRequired:false});
 const pair=await readPairRecord(f.userHome,opened.pairId);
 for(const member of pair.members)assert.equal((await readLease(f.claudeHome,member.dispatchId)).segment,1);
 for(let i=0;i<100&&processAlive(opened.relay);i++)await delay(20);
 assert.equal(processAlive(opened.relay),false);
});

test('acceptance does not match the content of a failed verdict',async t=>{
 const {f,context,statePath}=await openFixture(t);
 const fs=await import('node:fs/promises');
 const {readCooperativeChanges}=await import('../../lib/runtime/verification.mjs');
 const {appendMessage}=await import('../../lib/runtime/pair-store.mjs');
 const {fingerprintRequest}=await import('../../lib/runtime/store.mjs');
 const saved=JSON.parse(await fs.readFile(statePath,'utf8'));
 const current=await readCooperativeChanges({state:saved});
 const round={seq:2,from:'arc_tester',to:'arc_implementer',messageRef:'fixture:failed',
  contentFingerprint:current.content.tasks.T1,officialFingerprint:current.tasks.T1,changedPaths:[],checks:[],findingIds:[],contentUnchangedDuringCheck:true};
 await createPairRecord(f.userHome,pairRecord({cwd:f.cwd,target:{
  head:saved.target.head,realpath:f.cwd,gitCommonDir:saved.target.gitCommonDir},state:'escalated',endReason:'fix_limit_reached',turn:null,rounds:[round]}));
 const body={result:'fail'};
 await appendMessage(f.userHome,{version:1,pairId:PAIR_ID,seq:2,from:'arc_tester',to:'arc_implementer',kind:'verdict',body,
  bodySha256:fingerprintRequest(body),source:'bridge-result',createdAt:new Date().toISOString()});
 const status=await pairStatus({context,input:{pairIds:[PAIR_ID]}});
 assert.equal(status.pairs[0].acceptance.contentMatches,false);
});
