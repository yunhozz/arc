import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {makeHomes} from './fixtures/watch/homes.mjs';
import {appendMessage, createPairRecord, pairDirectory, writePairRecord} from '../../lib/runtime/pair-store.mjs';
import {createWatcher} from '../../lib/watch/watcher.mjs';
import {createPairIndex, pairMessageEvent, pairStateEvent} from '../../lib/watch/pair.mjs';
import {displayWidth, renderHuman, renderJson, tagColor} from '../../lib/watch/render.mjs';
import {WATCH_KINDS} from '../../lib/watch/model.mjs';
import {AT, PAIR_ID, SHA, member, pairRecord} from './pair-fixtures.mjs';

const I = 'arc_implementer', T = 'arc_tester', PAD = '\n' + ' '.repeat(25);
const claudePair = (over = {}) => pairRecord({members:[member(I,{platform:'claude'}),member(T,{platform:'claude'})],...over});
const message = (seq, from, kind, body, over = {}) => ({version:1,pairId:PAIR_ID,seq,from,to:from === I ? T : I,kind,body,
  bodySha256:SHA('c'),source:'pair-tool',createdAt:AT,...over});
const work = (over = {}) => ({summary:'parseList를 구현했다.',changedPaths:['src/list.mjs'],fixedFindingIds:[],
  focusedChecks:[{command:'a',exitCode:0},{command:'b',exitCode:1}],sectionsRead:[],stagingRequired:[],...over});
const FINDING = {id:'F1',severity:'high',location:'src/list.mjs:3',summary:"parseList('') returns [''] instead of an empty array",expected:'[]',actual:"['']"};
const verdict = (result, runs, verdicts, over = {}) => ({result,checks:runs.map((run,i) => ({checkId:`K${i+1}`,run,verdict:'proven',command:null,exitCode:0,evidence:null})),
  criteria:verdicts.map((value,i) => ({id:`AC${i+1}`,verdict:value,evidence:null})),findings:[],resolvedFindingIds:[],...over});
const FAIL = verdict('fail',['passed','failed'],['proven','unmet'],{findings:[FINDING]});
const show = (event, over = {}) => renderHuman(event,{width:200,color:false,verbose:false,...over}).slice(9);
const sent = (value, {record = claudePair(), ...over} = {}) => show(pairMessageEvent(record,value,over),over);

test('S11 screen 1: opened, messages and ended', () => {
  const record = claudePair();
  assert.equal(show(pairStateEvent(record,'opened',AT)),`arc    PAIR     ${PAIR_ID} opened · task-fix · IMPLEMENTER, TESTER`);
  assert.equal(sent(message(1,I,'work_done',work())),
    `CLAUDE PAIR     IMPLEMENTER ───→ TESTER${PAD}parseList를 구현했다.${PAD}files: src/list.mjs · ran 2 checks: exit 0, 1`);
  assert.equal(sent(message(2,T,'verdict',FAIL)),`CLAUDE PAIR     TESTER ───→ IMPLEMENTER${PAD}FAIL · K1 passed · K2 failed · AC1 proven · AC2 unmet`
    + `${PAD}F1 high src/list.mjs:3 parseList('') returns [''] instead of an empty array${PAD}expected [] · actual ['']`);
  assert.equal(sent(message(4,T,'verdict',verdict('pass',['passed','passed'],['proven','proven'],{resolvedFindingIds:['F1']}))),
    `CLAUDE PAIR     TESTER ───→ IMPLEMENTER${PAD}PASS · K1, K2 passed · AC1, AC2 proven · resolved F1`);
  assert.equal(show(pairStateEvent({...record,state:'passed',endReason:'verified'},'ended',AT)),`arc    PAIR     ${PAIR_ID} ended: passed (verified)`);
});

test('S11 screen 2: hold without a receiver, paused, resumed and escalated', () => {
  const record = pairRecord(), hold = {reason:'environment_blocked',detail:'실행 파일이 없다.',needs:'실행 파일 설치'};
  assert.equal(sent(message(1,I,'hold',hold,{to:null}),{record}),
    `CODEX  PAIR     IMPLEMENTER${PAD}HOLD environment_blocked${PAD}실행 파일이 없다.${PAD}needs: 실행 파일 설치`);
  assert.equal(show(pairStateEvent({...record,state:'paused',pauseReason:'environment_blocked'},'paused',AT)),`arc    PAIR     ${PAIR_ID} paused: environment_blocked`);
  assert.equal(show(pairStateEvent(record,'resumed',AT)),`arc    PAIR     ${PAIR_ID} resumed`);
  assert.equal(show(pairStateEvent({...record,state:'escalated',endReason:'execution_failed'},'ended',AT)),`arc    PAIR     ${PAIR_ID} ended: escalated (execution_failed)`);
});

test('state events keep a damaged record on one line', () => {
  const record = claudePair({state:'paused',pauseReason:'blocked\nreason'});
  const event = pairStateEvent(record,'paused',AT);
  const expected = `${PAIR_ID} paused: blocked reason`;
  assert.deepEqual([event.text,event.lines],[expected,[expected]]);
});

test('S11 questions, answers, submissions and escalations show their text', () => {
  const body = value => sent(value).split(PAD).slice(1);
  assert.deepEqual(body(message(1,T,'question',{to:I,questions:[{id:'Q1',text:'Why?',reason:'r',refs:[]},{id:'Q2',text:'When?',reason:'r',refs:[]}]})),['Why?','When?']);
  assert.deepEqual(body(message(2,I,'answer',{answers:[{questionId:'Q1',class:'fact',text:'Because.',refs:[],command:null,exitCode:null,limits:null}]})),['Because.']);
  assert.deepEqual(body(message(3,I,'submitted',{summary:'Draft ready.'},{to:null})),['Draft ready.']);
  assert.deepEqual(body(message(4,I,'escalate',{reason:'scope_expansion',detail:'Too wide.',refs:[]})),['ESCALATE scope_expansion','Too wide.']);
});

test('S11 text limits apply by default and verbose shows everything', () => {
  const findings = Array.from({length:7},(_,i) => ({...FINDING,id:`F${i+1}`}));
  const long = message(1,I,'work_done',work({summary:'a'.repeat(500),fixedFindingIds:['F9']})), many = message(2,T,'verdict',{...FAIL,findings});
  assert.equal(sent(long).split(PAD)[1],'a'.repeat(399) + '…');
  assert.equal(sent(long,{verbose:true}).split(PAD)[1],'a'.repeat(500));
  assert.equal(sent(many).split(PAD).length,2 + 5*2 + 1);
  assert.ok(sent(many).endsWith('2 more findings'));
  assert.equal(sent(many,{verbose:true}).split(PAD).length,2 + 7*2);
  for (const verbose of [false,true]) assert.doesNotMatch(sent(long,{verbose}),/0123456789ab|#1|T1|work.done|F9/i);
});

test('S11 the PAIR color is unique and roles keep their badges', () => {
  const colored = event => renderHuman(event,{width:200,color:true,verbose:false}), out = colored(pairMessageEvent(claudePair(),message(2,T,'verdict',FAIL)));
  assert.equal(tagColor({kind:'pair'}),'1;38;5;223');
  for (const kind of WATCH_KINDS.filter(kind => kind !== 'pair')) assert.notEqual(tagColor({kind}),'1;38;5;223');
  assert.ok(out.includes('\x1b[1;38;5;223mPAIR\x1b[0m     '));
  assert.ok(out.includes('\x1b[1;38;5;16;48;5;228m TESTER \x1b[0m ───→ \x1b[1;38;5;16;48;5;214m IMPLEMENTER \x1b[0m'));
  assert.ok(out.includes('\x1b[31mFAIL\x1b[0m · K1 passed'));
  assert.equal(out.split('38;5;223').length,2,'only the PAIR tag uses the pair color');
  const rest = {detail:'d',needs:'n',refs:[]};
  for (const [kind,body,code,word] of [['verdict',verdict('pass',['passed'],['proven']),'32','PASS'],['hold',{reason:'environment_blocked',...rest},'33','HOLD'],['escalate',{reason:'needs_change',...rest},'31','ESCALATE']])
    assert.ok(colored(pairMessageEvent(claudePair(),message(1,T,kind,body))).includes(`\x1b[${code}m${word}\x1b[0m`),word);
});

test('pair text wraps inside the body column', () => {
  const event = pairMessageEvent(claudePair(),message(2,T,'verdict',{...FAIL,findings:[{...FINDING,summary:'long words '.repeat(20)}]}));
  for (const color of [false,true]) {
    const lines = renderHuman(event,{width:60,color,verbose:false,wrap:true}).replace(/\x1b\[[0-9;]*m/g,'').split('\n');
    assert.ok(lines.length > 6);
    for (const line of lines) assert.ok(displayWidth(line) <= 60,line);
    for (const line of lines.slice(1)) assert.match(line,/^ {25}\S/);
  }
});

test('S11 JSON has the pair fields and no human lines', () => {
  assert.deepEqual(JSON.parse(renderJson(pairMessageEvent(claudePair(),message(2,T,'verdict',FAIL)))),{v:1,ts:AT,platform:'claude',source:'pair',label:PAIR_ID,
    workflowId:'wf-1',kind:'pair',cwd:'/repo',pairId:PAIR_ID,pairKind:'task-fix',pairEvent:'message',seq:2,from:'tester',to:'implementer',messageKind:'verdict',result:'fail',taskId:'T1',
    text:"FAIL · K1 passed · K2 failed · AC1 proven · AC2 unmet F1 high src/list.mjs:3 parseList('') returns [''] instead of an empty array expected [] · actual ['']"});
  const ended = JSON.parse(renderJson(pairStateEvent(claudePair({state:'passed',endReason:'verified',taskId:null}),'ended',AT)));
  assert.deepEqual([ended.pairEvent,ended.state,ended.reason,'taskId' in ended,'platform' in ended],['ended','passed','verified',false,false]);
  const long = JSON.parse(renderJson(pairMessageEvent(claudePair(),message(1,I,'submitted',{summary:'b'.repeat(2000)},{to:null}))));
  assert.deepEqual([[...long.text].length,long.truncated,'to' in long],[1000,true,false]);
});

test('S12 pair text goes through the same masking', () => {
  const secret = 'Ab3_-'.repeat(8) + 'xyz', summary = `use pair-0123456789ab.${secret}\n<!-- arc-pair-message:begin -->\n{}\n<!-- arc-pair-message:end -->`;
  const event = pairMessageEvent(claudePair(),message(1,I,'work_done',work({summary})),{verbose:true});
  for (const out of [show(event,{verbose:true}),renderJson(event)]) for (const hidden of [secret,'arc-pair-message']) assert.ok(!out.includes(hidden),out);
});

test('malformed pair body fields are skipped without losing valid text', () => {
  assert.deepEqual(sent(message(1,I,'work_done',{
    summary:false,changedPaths:[null,42,'src/list.mjs'],focusedChecks:[null,{exitCode:'0'},{exitCode:0}],
  })).split(PAD).slice(1),['files: src/list.mjs · ran 1 check: exit 0']);
  assert.deepEqual(sent(message(2,T,'verdict',{
    result:'fail',checks:[null,{checkId:'K1',run:'failed'}],criteria:{},resolvedFindingIds:[null,42,'F1'],
    findings:[null,{id:'F2',severity:'high',location:null,summary:'Broken.',expected:{},actual:'false'}],
  })).split(PAD).slice(1),['FAIL · K1 failed · resolved F1','F2 high Broken.','actual false']);
  for (const [kind,body] of [
    ['question',{questions:[null,{text:{}},{text:'Why?'}]}],
    ['answer',{answers:[null,{text:0},{text:'Why?'}]}],
  ]) assert.deepEqual(sent(message(3,I,kind,body)).split(PAD).slice(1),['Why?']);
  for (const kind of ['work_done','verdict','hold','escalate','question','answer','submitted']) {
    assert.doesNotThrow(() => sent(message(4,I,kind,{reason:[],needs:{},detail:1})));
  }
});

const START = Date.parse(AT), iso = ms => new Date(ms).toISOString();
async function watched(t, {dependencies, ...options} = {}) {
  const h = makeHomes(t), repo = path.join(h.root,'repo'), home = h.userHome;
  await fs.mkdir(repo);
  let clock = START + 1000;
  const w = createWatcher({options:{platforms:['codex','claude'],tail:20,...options},homes:{user:home,codex:h.codexHome,claude:h.claudeHome},
    scope:{kind:'dir',roots:[repo],excludedRoots:[],gitCommonDir:null},git:async () => null,now:() => clock,dependencies});
  t.after(() => w.close());
  const record = (over = {}) => claudePair({cwd:repo,target:{realpath:repo,gitCommonDir:path.join(repo,'.git'),head:'a'.repeat(40)},...over});
  return {home,repo,w,record,
    open:over => createPairRecord(home,record(over)),
    save:over => writePairRecord(home,record(over),{generation:0,now:clock}),
    send:(seq,from,kind,body,over) => appendMessage(home,message(seq,from,kind,body,{createdAt:iso(clock),...over})),
    next:async (ms = 2000) => { clock += ms; return w.tick(); }};
}
const pairs = events => events.filter(event => event.kind === 'pair').map(event => event.pairEvent === 'message' ? event.seq : event.pairEvent);
const warnings = events => events.filter(event => event.kind === 'notice' && /^pair /.test(event.text)).map(event => event.text);

test('S11 a live pair shows its opening, messages and state changes once', async t => {
  const s = await watched(t);
  assert.deepEqual(pairs(await s.w.start()),[]);
  await s.open();
  await s.send(1,I,'work_done',work());
  assert.deepEqual(pairs(await s.next()),['opened',1]);
  assert.deepEqual(pairs(await s.next()),[]);
  await s.save({state:'paused',pauseReason:'environment_blocked'});
  assert.deepEqual(pairs(await s.next()),['paused']);
  await s.save();
  assert.deepEqual(pairs(await s.next()),['resumed']);
  await s.send(2,T,'verdict',FAIL);
  await s.save({state:'escalated',endReason:'execution_failed'});
  const last = await s.next();
  assert.deepEqual([...pairs(last)].sort(),[2,'ended']);
  assert.ok(last.every(event => event.observedAt));
  assert.deepEqual(pairs(await s.next()),[]);
});

test('state changes are compared with the last read state', async t => {
  const s = await watched(t);
  await s.open();
  assert.deepEqual(pairs(await s.w.start()),['opened']);
  await s.save({state:'paused',pauseReason:'requested'});
  await s.save({state:'cancelled',endReason:'orchestrator'});
  assert.deepEqual(pairs(await s.next()),['ended']);
});

test('S11 startup shows the last ten minutes inside the tail', async t => {
  const old = {createdAt:iso(START - 1200000),updatedAt:iso(START - 1200000)};
  for (const [tail,expected] of [[20,[2,3]],[1,[3]],[0,[]]]) {
    const s = await watched(t,{tail});
    await s.open(old);
    await s.send(1,I,'work_done',work(),{createdAt:old.createdAt});
    await s.send(2,T,'verdict',FAIL,{createdAt:iso(START - 1000)});
    await s.send(3,I,'work_done',work(),{createdAt:iso(START)});
    assert.deepEqual(pairs(await s.w.start()),expected,String(tail));
    await s.send(4,T,'verdict',FAIL,{createdAt:iso(START + 2000)});
    assert.deepEqual(pairs(await s.next()),[4],String(tail));
  }
});

test('S11 only pairs of the scope and the chosen platforms appear', async t => {
  const outside = await watched(t), other = path.join(outside.repo,'..','other');
  await fs.mkdir(other);
  await outside.open({target:{realpath:other,gitCommonDir:path.join(other,'.git'),head:'a'.repeat(40)}});
  await fs.writeFile(path.join(pairDirectory(outside.home,PAIR_ID),'messages','1.json'),'{');
  const events = await outside.w.start();
  for (let i=0;i<4;i++) events.push(...await outside.next());
  assert.deepEqual([pairs(events),warnings(events)],[[],[]]);
  for (const [platforms,members,expected] of [[['codex'],undefined,[]],[['codex'],[member(I,{platform:'claude'}),member(T)],['opened']]]) {
    const s = await watched(t,{platforms});
    await s.open(members ? {members} : {});
    await s.send(1,I,'work_done',work());
    assert.deepEqual(pairs(await s.w.start()),expected);
  }
});

test('S11 a mixed pair shows only the messages that a chosen platform sent', async t => {
  const members = [member(I,{platform:'codex'}),member(T,{platform:'claude'})];
  for (const [platforms,expected] of [[['codex'],['opened',1,3]],[['claude'],['opened',2]],[['codex','claude'],['opened',1,2,3]]]) {
    const s = await watched(t,{platforms});
    await s.open({members});
    await s.send(1,I,'work_done',work());
    const events = await s.w.start();
    await s.send(2,T,'verdict',{result:'pass',checks:[],criteria:[],findings:[],resolvedFindingIds:[]});
    await s.send(3,I,'work_done',work());
    events.push(...await s.next());
    assert.deepEqual(pairs(events),expected,platforms.join());
  }
});

test('S11 read failures follow the table and leave the rest visible', async t => {
  for (const verbose of [false,true]) {
    const s = await watched(t,{verbose}), root = path.join(s.home,'.arc','pairs'), raw = async (id,text) => {
      await fs.mkdir(path.join(root,id,'messages'),{recursive:true});
      if (text !== undefined) await fs.writeFile(path.join(root,id,'pair.json'),text);
    };
    await s.open();
    await raw('pair-000000000001');
    await raw('pair-000000000002',JSON.stringify({...s.record(),pairId:'pair-000000000002',version:2}));
    await raw('pair-000000000003','{');
    await fs.writeFile(path.join(pairDirectory(s.home,PAIR_ID),'messages','1.json'),'{');
    await s.send(2,T,'verdict',FAIL);
    const events = await s.w.start();
    assert.deepEqual(pairs(events),['opened',2]);
    for (let i=0;i<4;i++) events.push(...await s.next());
    assert.deepEqual(warnings(events).sort(),[`pair message unreadable: ${PAIR_ID} message 1`,'pair record not supported: pair-000000000002',
      ...(verbose ? ['pair record unreadable: pair-000000000003'] : [])].sort());
  }
});

test('an old message read on a retry stays hidden', async t => {
  const s = await watched(t), file = seq => path.join(pairDirectory(s.home,PAIR_ID),'messages',`${seq}.json`);
  await s.open();
  for (const seq of [1,2]) await fs.writeFile(file(seq),'{');
  const events = await s.w.start();
  await fs.writeFile(file(1),JSON.stringify(message(1,I,'work_done',work(),{createdAt:iso(START - 1200000)})));
  await fs.writeFile(file(2),JSON.stringify(message(2,T,'verdict',FAIL)));
  events.push(...await s.next(),...await s.next(),...await s.next());
  assert.deepEqual([pairs(events),warnings(events)],[['opened',2],[]]);
});

test('a pair that joins the scope later starts with its recent events', async t => {
  const s = await watched(t), index = createPairIndex({userHome:s.home});
  await s.open();
  const scan = joined => index.scan({now:START + 1000,history:true,inScope:() => joined,wants:() => true});
  assert.deepEqual((await scan(false)).events,[]);
  assert.deepEqual((await scan(true)).events.map(event => event.pairEvent),['opened']);
});

test('S12 hashes, agent IDs and other pair files never reach the output', async t => {
  const s = await watched(t,{verbose:true}), dir = pairDirectory(s.home,PAIR_ID);
  await s.open({members:[member(I,{platform:'claude',tokenHash:SHA('d'),agentId:'agent-private'}),member(T,{platform:'claude'})]});
  for (const name of ['briefs/arc_implementer.md','control/c1.json','relay/heartbeat.json','seen/arc_tester.json']) await fs.writeFile(path.join(dir,name),'PRIVATE_FILE');
  await s.send(1,I,'work_done',work());
  const events = await s.w.start();
  assert.deepEqual(pairs(events),['opened',1]);
  assert.doesNotMatch(JSON.stringify(events) + events.map(renderJson).join(''),/agent-private|sha256:|PRIVATE_FILE/);
});

test('a failing pair reader leaves other watch output alone', async t => {
  const createPairIndex = () => ({scan:async () => { throw Object.assign(Error('denied'),{code:'EACCES'}); }});
  const s = await watched(t,{verbose:true,dependencies:{createPairIndex}}), events = await s.w.start();
  events.push(...await s.next());
  assert.ok(events.some(event => event.text === 'live'));
  assert.deepEqual(warnings(events),['pair records unreadable (EACCES)']);
});
