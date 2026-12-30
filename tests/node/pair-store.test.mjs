import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from '../../lib/runtime/pair-store.mjs';
import {AT, PAIR_ID, SHA, member, pairHome, pairRecord} from './pair-fixtures.mjs';

const message=(body,over={})=>({version:1,pairId:PAIR_ID,seq:1,from:'arc_implementer',to:'arc_tester',kind:'work_done',body,bodySha256:SHA('c'),source:'pair-tool',createdAt:'2026-12-29T00:00:00.000Z',...over});

test('a record round-trips with private modes',{skip:process.platform==='win32'},async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 assert.deepEqual(await store.readPairRecord(home,PAIR_ID),pairRecord());
 const directory=store.pairDirectory(home,PAIR_ID);
 assert.equal((await fs.stat(directory)).mode&0o777,0o700);
 assert.equal((await fs.stat(path.join(directory,'pair.json'))).mode&0o777,0o600);
 assert.equal(await store.readPairRecord(home,'pair-ffffffffffff'),null);
 await store.writeBrief(home,PAIR_ID,'arc_tester','brief');assert.equal(await store.readBrief(home,PAIR_ID,'arc_tester'),'brief');
 assert.equal(await store.readBrief(home,PAIR_ID,'arc_implementer'),null);
 assert.equal((await fs.stat(path.join(directory,'briefs/arc_tester.md'))).mode&0o777,0o600);
});

test('unknown versions, fields and reasons are record_corrupt',()=>{
 for(const bad of [{...pairRecord(),version:2},{...pairRecord(),extra:1},{...pairRecord(),state:'paused',pauseReason:'other'},{...pairRecord(),state:'passed',endReason:'orchestrator'}])
  assert.throws(()=>store.validatePairRecord(bad),{code:'record_corrupt'});
});

test('a corrupt pair is reported apart and never counted as live',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 const other=store.pairDirectory(home,'pair-ffffffffffff');await fs.mkdir(other,{mode:0o700});await fs.writeFile(path.join(other,'pair.json'),'{',{mode:0o600});
 const {pairs,corrupt}=await store.listPairs(home);
 assert.deepEqual(pairs.map(pair=>pair.pairId),[PAIR_ID]);assert.deepEqual(corrupt,['pair-ffffffffffff']);
 assert.deepEqual(await store.listPairs(path.join(home,'none')),{pairs:[],corrupt:[]});
});

test('the same message is a duplicate and another one is rejected',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 assert.deepEqual(await store.appendMessage(home,message({summary:'a'})),{duplicate:false});
 assert.deepEqual(await store.appendMessage(home,message({summary:'a'},{createdAt:'2026-12-29T00:01:00.000Z'})),{duplicate:true});
 await assert.rejects(store.appendMessage(home,message({summary:'b'},{bodySha256:SHA('d')})),{code:'turn_already_sent'});
});

test('only the latest generation writes and a live owner blocks the next one',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 const owner=generation=>({generation,pid:100+generation,startTime:'s'+generation});
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(1),()=>false),true);
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(1),()=>false),false);
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(2),()=>true),false);
 assert.equal(await store.claimGeneration(home,PAIR_ID,owner(2),()=>false),true);
 await assert.rejects(store.writePairRecord(home,pairRecord(),{generation:1,now:0}),{code:'generation_superseded'});
 assert.equal((await store.writePairRecord(home,pairRecord(),{generation:2,now:1000})).updatedAt,'1970-01-01T00:00:01.000Z');
});

test('tokens identify one member, the watch token or nothing',()=>{
 const fixer=store.createPairToken(PAIR_ID),watch=store.createPairToken(PAIR_ID);
 assert.match(fixer.token,/^pair-0123456789ab\.[A-Za-z0-9_-]{43}$/);
 const record=pairRecord({watchTokenHash:watch.hash,members:[member('arc_implementer',{route:'native',tokenHash:fixer.hash}),member('arc_tester')]});
 assert.deepEqual(store.matchPairToken(record,fixer.token),{kind:'member',role:'arc_implementer'});
 assert.deepEqual(store.matchPairToken(record,watch.token),{kind:'watch'});
 for(const bad of ['',PAIR_ID+'.x',fixer.token+'x',null])assert.equal(store.matchPairToken(record,bad),null);
 assert.ok(!JSON.stringify(record).includes(fixer.token));
});

test('slot holds follow the pair composition',()=>{
 const holds=(over,leases=[],exclude)=>store.pairSlotHolds({pairs:[pairRecord(over)],leases,host:'claude',excludePairId:exclude}).map(entry=>entry.holds);
 const native=[member('arc_implementer',{route:'native'}),member('arc_tester',{dispatchId:null})];
 assert.deepEqual(holds({}),[1]);
 assert.deepEqual(holds({},[{dispatchId:'impl-1',state:'running'}]),[]);
 assert.deepEqual(holds({members:native},[{dispatchId:'impl-1',state:'running'}]),[1]);
 assert.deepEqual(holds({state:'paused',pauseReason:'requested'}),[1]);
 assert.deepEqual(holds({state:'passed',endReason:'verified'}),[]);
 assert.deepEqual(holds({},[],PAIR_ID),[]);
 assert.deepEqual(store.pairSlotHolds({pairs:[],leases:[],host:'claude'}),[]);
});

test('pruning removes only pairs that ended before the retention time',async t=>{
 const home=await pairHome(t);await store.createPairRecord(home,pairRecord());
 await store.createPairRecord(home,pairRecord({pairId:'pair-aaaaaaaaaaaa',state:'passed',endReason:'verified',turn:null}));
 assert.deepEqual(await store.prunePairs(home,{now:Date.parse('2027-01-27T00:00:00Z'),retentionMs:2592000000}),[]);
 assert.deepEqual(await store.prunePairs(home,{now:Date.parse('2027-01-29T00:00:00Z'),retentionMs:2592000000}),['pair-aaaaaaaaaaaa']);
 assert.ok(await store.readPairRecord(home,PAIR_ID));
});

test('pair records accept two or three members with distinct roles',()=>{
 const members=pairRecord().members;
 const third=member('arc_reviewer',{part:'confirmer'});
 const record=pairRecord({kind:'review-fix',members:[...members,third]});
 assert.deepEqual(store.validatePairRecord(record),record);
 for(const invalid of [[members[0]],[members[0],members[0]],[...members,members[0]],
  [...members,third,member('arc_scouter',{part:'answerer'})]]) {
  assert.throws(()=>store.validatePairRecord(pairRecord({members:invalid})),{code:'record_corrupt'});
 }
});

test('pair records accept only the approved request and read limits',()=>{
 const limits={maxFixRounds:3,maxRequests:3,maxReads:null};
 for(const [maxRequests,maxReads] of [[1,1],[10,200],[6,null]]) {
  const record=pairRecord({limits:{...limits,maxRequests,maxReads}});
  assert.deepEqual(store.validatePairRecord(record),record);
 }
 for(const invalid of [{maxRequests:0},{maxRequests:11},{maxRequests:1.5},{maxReads:0},
  {maxReads:201},{maxReads:1.5},{maxFixRounds:4}]) {
  assert.throws(()=>store.validatePairRecord(pairRecord({limits:{...limits,...invalid}})),{code:'record_corrupt'});
 }
});

test('create-only targets stay hidden until their contents are written',{skip:process.platform==='win32',timeout:5000},async t=>{
 const home=await pairHome(t);
 await store.createPairRecord(home,pairRecord());
 const directory=store.pairDirectory(home,PAIR_ID);
 const cases=[
  ['messages/1.json',()=>store.appendMessage(home,message({summary:'complete'}))],
  ['control/pause-1.json',()=>store.writeControl(home,PAIR_ID,{requestId:'pause-1',action:'pause'})],
  ['control/pause-1.result.json',()=>store.writeControlResult(home,PAIR_ID,'pause-1',{ok:true})],
  ['relay/1.json',()=>store.claimGeneration(home,PAIR_ID,{generation:1,pid:123,startTime:'s1'},()=>false)],
  ['briefs/arc_tester.md',()=>store.writeBrief(home,PAIR_ID,'arc_tester','complete brief')]
 ];
 const visible=[];
 const open=fs.open;
 for(const [relative,write] of cases) {
  const target=path.join(directory,relative);
  const opened=Promise.withResolvers();
  const resume=Promise.withResolvers();
  const interception=t.mock.method(fs,'open',async (filename,...args)=>{
   const handle=await open(filename,...args);
   if(path.dirname(filename)===path.dirname(target)) {
    opened.resolve();
    await resume.promise;
   }
   return handle;
  });
  const writing=write();
  try {
   await Promise.race([opened.promise,writing]);
   const stat=await fs.stat(target).catch(error=>{
    if(error.code!=='ENOENT')throw error;
   });
   if(stat)visible.push(relative);
  } finally {
   resume.resolve();
   await writing;
   interception.mock.restore();
  }
  assert.ok((await fs.stat(target)).size>0);
  assert.equal((await fs.readdir(path.dirname(target))).some(name=>name.startsWith('.')),false);
 }
 assert.deepEqual(visible,[]);
});

test('a control request ID cannot use the result suffix',async t=>{
 const home=await pairHome(t);
 await store.createPairRecord(home,pairRecord());
 await assert.rejects(store.writeControl(home,PAIR_ID,{requestId:'pause-1.result'}),{code:'invalid_request_id'});
 await assert.rejects(store.writeControlResult(home,PAIR_ID,'pause-1.result',{}),{code:'invalid_request_id'});
 await assert.rejects(store.readControlResult(home,PAIR_ID,'pause-1.result'),{code:'invalid_request_id'});
 assert.throws(()=>store.validatePairRecord(pairRecord({requestId:'open-1.result'})),{code:'record_corrupt'});
});

test('control results preserve their payload and are excluded from pending requests',async t=>{
 const home=await pairHome(t);
 await store.createPairRecord(home,pairRecord());
 await store.writeControl(home,PAIR_ID,{requestId:'pause-1'});
 await store.writeControl(home,PAIR_ID,{requestId:'pause-2'});
 const result={requestId:'pause-1.result',ok:true};
 await store.writeControlResult(home,PAIR_ID,'pause-1',result);
 assert.deepEqual(await store.readControlResult(home,PAIR_ID,'pause-1'),result);
 assert.deepEqual(await store.listControls(home,PAIR_ID),[{requestId:'pause-2'}]);
});

test('staging fields are empty only until they are known',()=>{
 const value={fromFingerprint:SHA('d'),toFingerprint:null,contentFingerprint:SHA('c'),fileSetChanged:true,confirmCheckId:null};
 for(const good of [null,value,{...value,toFingerprint:SHA('e')},{...value,toFingerprint:SHA('e'),confirmCheckId:'check'}])assert.ok(store.validatePairRecord(pairRecord({staging:good})));
 for(const bad of [{...value,fromFingerprint:null},{...value,contentFingerprint:null},{...value,confirmCheckId:'check'},{...value,extra:1}])
  assert.throws(()=>store.validatePairRecord(pairRecord({staging:bad})),{code:'record_corrupt'});
});

test('question pairs hold a slot only for a native member without a live lease',()=>{
 const holds=(members,leases=[],over={})=>store.pairSlotHolds({pairs:[pairRecord({kind:'draft-questions',recordMode:'pair-only',members,...over})],leases,host:'claude'}).map(entry=>entry.holds);
 const asker=over=>member('arc_planner',{part:'asker',route:'native',dispatchId:'p-1',...over}),answerer=over=>member('arc_architect',{part:'answerer',start:'resume',route:'native',dispatchId:'a-1',...over});
 const leases=[{dispatchId:'p-1',state:'running'},{dispatchId:'a-1',state:'completed'}];
 assert.deepEqual(holds([asker(),answerer()],leases),[]);
 assert.deepEqual(holds([asker(),answerer({attached:AT})],leases),[1]);
 assert.deepEqual(holds([asker(),answerer({attached:AT,endedAt:AT})],leases),[]);
 assert.deepEqual(holds([asker({route:'bridge'}),answerer({route:'bridge'})],leases.map(lease=>({...lease,state:'completed'}))),[]);
 const free={routingRevision:null},none={dispatchId:null};
 assert.deepEqual(holds([asker(none),answerer(none)],[],free),[1]);
 assert.deepEqual(holds([asker(none),answerer({...none,attached:AT})],[],free),[2]);
});

test('an observation pair holds slots like a question pair',()=>{
 const holds=(asker,answerer,leases=[],over={})=>store.pairSlotHolds({pairs:[pairRecord({kind:'review-observation',recordMode:'pair-only',
  members:[member('arc_reviewer',{part:'asker',route:'native',dispatchId:'r-1',...asker}),member('arc_tester',{part:'answerer',start:'resume',route:'native',dispatchId:'t-1',...answerer})],...over})],leases,host:'claude'}).map(entry=>entry.holds);
 const states=(review,final)=>[{dispatchId:'r-1',state:review},{dispatchId:'t-1',state:final}],up={attached:AT},bridge={route:'bridge'},none={dispatchId:null},free={routingRevision:null};
 // The Tester counts from its wake until its end, and a live lease is already counted as a lease.
 assert.deepEqual(holds({},{},states('running','completed')),[]);
 assert.deepEqual(holds({},up,states('running','completed')),[1]);
 assert.deepEqual(holds({},up,states('running','running')),[]);
 assert.deepEqual(holds({},{...up,endedAt:AT},states('running','completed')),[]);
 assert.deepEqual(holds({},up,states('completed','completed')),[2]);
 assert.deepEqual(holds(bridge,bridge,states('completed','completed')),[]);
 assert.deepEqual(holds(bridge,up,states('completed','completed')),[1]);
 assert.deepEqual(holds(none,none,[],free),[1]);
 assert.deepEqual(holds(none,{...none,...up},[],free),[2]);
 assert.deepEqual(holds(none,{...none,...up},[],{...free,state:'passed',endReason:'submitted',turn:null}),[]);
});

test('a native writer in the same worktree blocks bridge answerers',()=>{
 const target={realpath:'/repo',gitCommonDir:'/repo/.git'},native=pairRecord({members:[member('arc_implementer',{route:'native'}),member('arc_tester')]});
 const busy=(pairs,writers=[],extra={})=>store.nativeWriterBusy({pairs,writers,target,...extra});
 assert.equal(busy([native]),true);assert.equal(busy([native],[],{excludePairId:PAIR_ID}),false);
 assert.equal(busy([pairRecord()]),false);assert.equal(busy([{...native,target:{...native.target,realpath:'/other'}}]),false);
 assert.equal(busy([],[{dispatchId:'x',gitCommonDir:'/repo/.git'}]),true);assert.equal(busy([],[{dispatchId:'x',gitCommonDir:null}]),true);
 assert.equal(busy([],[{dispatchId:'x',gitCommonDir:'/other/.git'}]),false);
 assert.equal(busy([{...native,target:{...native.target,realpath:'/linked'}}],[{dispatchId:'impl-1',gitCommonDir:'/repo/.git'}]),false);
});

test('question scope and references have one exact shape',()=>{
 const references=[{path:'docs/spec.md',version:4,sha256:SHA('a')}],questionScope={directories:['src/'],web:false,checkIds:[]};
 const record=over=>pairRecord({kind:'draft-questions',recordMode:'pair-only',criteria:[],checks:[],allowedPaths:[],references,questionScope,...over});
 const note={kind:'resume-note',seq:2,note:'ready'};
 assert.ok(store.validatePairRecord(record()));assert.ok(store.validatePairRecord(record({references:[...references,note]})));
 for(const bad of [{questionScope:null},{questionScope:{...questionScope,web:'no'}},{questionScope:{...questionScope,extra:1}},{references:[{path:'docs/spec.md'}]},{references:[{...note,seq:0}]},{references:[{...note,extra:1}]},{references:[{...references[0],path:'../spec.md'}]}])
  assert.throws(()=>store.validatePairRecord(record(bad)),{code:'record_corrupt'});
});

test('the scope and references of an observation pair have the same shape',()=>{
 const references=[{path:'docs/spec.md',version:4,sha256:SHA('a')}],questionScope={directories:[],web:false,checkIds:['K1']};
 const record=over=>pairRecord({kind:'review-observation',recordMode:'pair-only',criteria:[],allowedPaths:[],references:[],questionScope,...over});
 for(const good of [{},{references},{references:[...references,{kind:'resume-note',seq:2,note:'ready'}]}])assert.ok(store.validatePairRecord(record(good)));
 for(const bad of [{questionScope:null},{questionScope:{}},{questionScope:{...questionScope,web:'no'}},{questionScope:{...questionScope,checkIds:'K1'}},{questionScope:{...questionScope,extra:1}},{references:[{path:'docs/spec.md'}]}])
  assert.throws(()=>store.validatePairRecord(record(bad)),{code:'record_corrupt'},JSON.stringify(bad));
});

test('a record without a routing revision holds native members and no dispatch',()=>{
 const native={route:'native',dispatchId:null},members=[member('arc_implementer',native),member('arc_tester',native)];
 assert.ok(store.validatePairRecord(pairRecord({routingRevision:null,members})));
 for(const bad of [{route:'bridge',dispatchId:null},{route:'native',dispatchId:'d1'}])
  assert.throws(()=>store.validatePairRecord(pairRecord({routingRevision:null,members:[members[0],member('arc_tester',bad)]})),{code:'record_corrupt'});
});
