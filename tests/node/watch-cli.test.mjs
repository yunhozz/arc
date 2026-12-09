import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter, once} from 'node:events';
import {spawn, execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {makeHomes} from './fixtures/watch/homes.mjs';
import * as watch from '../../lib/watch/index.mjs';
import {DEFAULT_PLATFORM_REGISTRY} from '../../lib/runtime/platform-registry.mjs';
import {runRoot} from '../../lib/cli/root.mjs';
import {WATCH_KINDS, WATCH_LIMITS} from '../../lib/watch/model.mjs';
import {clipCodePoints} from '../../lib/watch/policy.mjs';
import {chooseWatchPlatforms} from '../../lib/watch/menu.mjs';
import * as renderer from '../../lib/watch/render.mjs';
import {GIT_ALLOWED, createGitRunner} from '../../lib/watch/git.mjs';

const {parseWatchArgs, runWatch, WATCH_HELP} = watch;
const supported = registry => registry.byDisplayOrder().filter(d => d.capabilities.watch.state === 'verified');
const follow = (args, io, platforms = supported(DEFAULT_PLATFORM_REGISTRY).map(d => d.id)) =>
  watch.followWatch(parseWatchArgs(args).options, {...io, platforms});

const root = fileURLToPath(new URL('../../', import.meta.url));
const TIME = Date.parse('2026-11-11T12:00:00Z');
const iso = n => new Date(n).toISOString();
const msg = text => ({timestamp:iso(TIME),type:'event_msg',payload:{type:'item_completed',item:{type:'UserMessage',content:[{text}]}}});
const command = text => ({timestamp:iso(TIME),type:'event_msg',payload:{type:'item_completed',item:{type:'CommandExecution',command:text,exit_code:0}}});
const strip = s => s.replace(/\x1b\[[0-9;]*m/g,'');
class Output extends EventEmitter {
  text = '';
  write(s) { this.text += s; this.emit('written',s); return true; }
}
class Input extends EventEmitter {
  isTTY = false;
  rawModes = [];
  resumes = 0;
  pauses = 0;
  setRawMode(value) { this.rawModes.push(value); }
  resume() { this.resumes++; }
  pause() { this.pauses++; }
}
function setup(t, {repoInHome=false}={}) {
  const h = makeHomes(t), cwd = path.join(repoInHome ? h.userHome : h.root,'repo');
  const location = repoInHome ? '~/repo' : cwd;
  fs.mkdirSync(cwd);
  let tick, clearCount = 0, clock = TIME, ready, argsJson = false;
  const started = new Promise(resolve => ready = resolve), controller = new AbortController();
  const output = new Output(), error = new Output(), proc = new EventEmitter(), calls = [];
  const io = {input:new Input(),output,error,process:proc,userHome:h.userHome,cwd,env:{},signal:controller.signal,now:()=>clock,
    git:async (dir,args)=>{calls.push({dir,args});assert.ok(GIT_ALLOWED.some(a=>JSON.stringify(a)===JSON.stringify(args)));return null;},
    setInterval(fn,ms){assert.equal(ms,output.isTTY&&!argsJson?100:WATCH_LIMITS.filePollMs);tick=fn;ready();return 17;},
    clearInterval(id){assert.equal(id,17);clearCount++;},
  };
  const write = (id,dir=cwd,lines=[msg('hello')]) => h.writeRollout(['2026','11','11'],`rollout-${id}.jsonl`,[
    {timestamp:iso(TIME),type:'session_meta',payload:{id,cwd:dir,originator:'codex-tui'}},...lines,
  ],{mtime:TIME});
  async function start(args=[], platforms) {
    argsJson=args.includes('--json');
    const result=follow(args,io,platforms);t.after(()=>controller.abort());
    await Promise.race([started,result.then(code=>{throw Error(`watch exited before live: ${code}: ${error.text}`);})]);
    return {result};
  }
  return {h,cwd,location,io,output,error,proc,controller,calls,write,start,step:async(ms=500)=>{clock+=ms;await tick();},cleared:()=>clearCount,advance:ms=>clock+=ms};
}

function expectedPipeNotices(header) {
  const prefix = `${new Date(TIME).toLocaleTimeString('en-GB',{hour12:false})} watch  NOTICE   `;
  const line = text => clipCodePoints(prefix+text,WATCH_LIMITS.nonTtyWidth).text;
  return `${line(header)}\n${line('live')}\n`;
}

const statusColumns = location => Math.max(200,renderer.displayWidth(location)+1);

// Catch missing parsing branches, bad defaults, duplicate options and invalid values.
test('watch finds an anchor from all registered platforms despite the source filter', async t => {
  const s = setup(t);
  s.h.writeMarker('claude', s.h.claudeHome);
  s.h.writeLease({dispatchId:'filtered-anchor', state:'running', sessionId:'source', updatedAt:iso(TIME)}, s.h.claudeHome);
  s.write('source');
  const gcd = path.join(s.cwd,'.git');
  s.io.git = async (_dir,args) => args[0]==='worktree'?`worktree ${s.cwd}\0\0`:args.includes('--show-toplevel')?s.cwd:gcd;
  s.h.writeArtifacts(gcd,'wf','dispatches/filtered-anchor',{'events.jsonl':'{"kind":"thread","threadId":"source"}\n'});
  const before = await s.h.snapshot(), {result} = await s.start(['--json'], ['codex']);
  s.controller.abort();
  assert.equal(await result, 0);
  const rows = s.output.text.trim().split('\n').map(JSON.parse);
  assert.ok(rows.some(event => event.dispatchId === 'filtered-anchor'));
  assert.ok(rows.some(event => event.sessionId === 'source'));
  assert.deepEqual(await s.h.snapshot(), before);
});

test('a Codex anchor marker preserves current composite watch output', async t => {
  const s = setup(t);
  s.write('composite');
  s.h.writeLease({dispatchId:'current-anchor', state:'running', sessionId:'composite', role:'arc_tester', updatedAt:iso(TIME)});
  const {result} = await s.start(['--json']);
  s.controller.abort();
  assert.equal(await result, 0);
  const baseline = s.output.text, controller = new AbortController(), output = new Output();
  s.h.writeMarker('codex', s.h.codexHome);
  s.h.writeMarker('claude', s.h.claudeHome, s.h.codexHome);
  assert.equal(await follow(['--json'], {...s.io, output, signal:controller.signal,
    setInterval(){controller.abort();return 17;}}), 0);
  assert.equal(output.text, baseline);
});

test('followWatch passes the user home for host skill roots',async t=>{
  const s=setup(t), skillFile=path.join(s.h.userHome,'host-skills/arc/SKILL.md');
  s.write('host-skill',s.cwd,[
    {type:'world_state',payload:{state:{host_skills:{body:'r1 = ~/host-skills'}}}},
    {type:'event_msg',payload:{type:'item_completed',item:{type:'CommandExecution',command:'cat SKILL.md',
      parsed_cmd:[{type:'read',path:skillFile}],exit_code:0}}},
  ]);
  const {result}=await s.start();s.controller.abort();assert.equal(await result,0);
  assert.match(s.output.text,/SKILL    arc/);
  assert.doesNotMatch(s.output.text,/CMD|SKILL\.md|host-skills/);
});
test('parseWatchArgs accepts each documented option in both value forms', () => {
  assert.deepEqual(parseWatchArgs([]),{ok:true,options:{tail:20,verbose:false,json:false,width:null,help:false,inline:false}});
  for (const [name,value,key,want] of [['tail','5','tail',5],['width','80','width',80]]) {
    for(const args of [[`--${name}`,value],[`--${name}=${value}`]]) {const r=parseWatchArgs(args);assert.equal(r.ok,true);assert.deepEqual(r.options[key],want);}
  }
  for(const flag of ['verbose','json','help']) assert.equal(parseWatchArgs([`--${flag}`]).options[flag],true);
});
test('--inline is a flag and rejects values', () => {
  assert.equal(parseWatchArgs(['--inline']).options?.inline,true);
  assert.deepEqual(parseWatchArgs(['--inline=true']),{ok:false,message:'--inline does not take a value'});
  assert.equal(parseWatchArgs(['--inline','true']).ok,false);
});
test('usage errors exit 2 with a message',async t=>{
  const s=setup(t);
  for(const args of [['--foo'],['x'],['--tail','1','--tail','2'],['--tail','-1'],['--tail','1001'],['--tail','1.5'],['--width','39'],['--width','2001'],['--json=true'],['--help','--help'],['--tail='],['--width']]) {
    s.error.text='';assert.equal(await runWatch(args,{...s.io,setInterval(){throw Error('Invalid arguments started the watcher');}}),2,JSON.stringify(args));assert.match(s.error.text,/arc watch --help/);assert.equal(s.output.text,'');
  }
});
test('watch help explains platform choice, worktree scope and event output',async t=>{
  const s=setup(t);
  assert.equal(await runWatch(['--help'],s.io),0);
  assert.equal(s.output.text,WATCH_HELP+'\n');
  assert.match(s.output.text,/Then check the platforms to watch; all supported platforms are checked by default/);
  assert.match(s.output.text,/first choose the worktree to watch from git worktree list/);
  assert.match(s.output.text,/Outside Git the current directory is watched/);
  assert.match(s.output.text,/Requires an interactive terminal/);
  assert.match(s.output.text,/each session's working directory at that point/);
  assert.match(s.output.text,/SKILL and PLUGIN lines/);
  assert.match(s.output.text,/A summary box at the start shows the scope, platforms and keys \(TTY only\)/);
  assert.ok(s.output.text.endsWith('Press Ctrl-L to clear the screen and Ctrl-C to stop. Ctrl-L works in a TTY only.\n'));
  assert.doesNotMatch(s.output.text,/--(?:cwd|all|session|platform)\b/);
  assert.equal(s.error.text,'');
});
test('root lists watch and keeps other behavior',async t=>{
  const s=setup(t);assert.equal(await runRoot(['--help'],s.io),0);
  assert.ok(s.output.text.startsWith('Usage: arc\n       arc watch [options]\n       arc --help\n       arc --version\n'));
  assert.match(s.output.text,/Run arc watch in an interactive terminal to choose platforms and follow session activity in the current worktree\.\n$/);
  s.output.text='';assert.equal(await runRoot(['watch','--help'],s.io),0);assert.equal(s.output.text,WATCH_HELP+'\n');
  assert.equal(await runRoot(['install'],s.io),2);assert.match(s.error.text,/Unsupported arguments/);assert.match(s.error.text,/arc watch \[options\]/);
  s.output.text='';assert.equal(await runRoot(['--version'],s.io),0);assert.equal(s.output.text,JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version+'\n');
  assert.equal(await runRoot([],s.io),2);assert.match(s.error.text,/interactive terminal/);
});
test('no usable source exits 1',async t=>{
  const s=setup(t);
  for(const [platforms,env] of [[['claude'],{CLAUDE_CONFIG_DIR:'/elsewhere'}],[undefined,{CODEX_HOME:'',CLAUDE_CONFIG_DIR:'/elsewhere'}]]) {
    s.error.text='';assert.equal(await follow([],{...s.io,env},platforms),1);assert.equal(s.error.text.trim().split('\n').length,1);assert.equal(s.output.text,'');
  }
});
test('one disabled platform emits a notice and keeps the other live',async t=>{
  const s=setup(t);s.io.env={CODEX_HOME:''};const {result}=await s.start(['--json']);s.controller.abort();assert.equal(await result,0);
  const rows=s.output.text.trim().split('\n').map(JSON.parse);assert.ok(rows.some(e=>e.text.includes('codex')&&e.kind==='notice'));assert.ok(rows.some(e=>e.text==='live'));assert.equal(s.error.text,'');
});
test('json output on a tty is unchanged and has no box', async t => {
  const s = setup(t);
  s.output.isTTY = true;
  s.io.input.isTTY = true;
  const {result} = await s.start(['--json','--tail','0'], ['codex','claude']);
  s.controller.abort();
  assert.equal(await result, 0);
  const notice = text => JSON.stringify({v:1,ts:iso(TIME),observedAt:iso(TIME),source:'watch',label:'watch',kind:'notice',text});
  const header = `arc watch: scope ${fs.realpathSync(s.cwd)} · CODEX+CLAUDE · Ctrl-C to stop`;
  assert.equal(s.output.text, `${notice(header)}\n${notice('live')}\n`);
});
test('tty human output starts with the box and drops live', async t => {
  const s = setup(t);
  s.output.isTTY = true;
  s.io.input.isTTY = true;
  s.output.columns = 100;
  s.io.env = {NO_COLOR:'1',CLAUDE_CONFIG_DIR:'/elsewhere'};
  s.h.writeRollout(['2026','11','11'],'rollout-compressed.jsonl.zst',[],{mtime:TIME});
  s.write('startup-history',s.cwd,[msg('startup history')]);
  const {result} = await s.start(['--verbose','--inline']);
  const output = s.output.text;
  s.controller.abort();
  assert.equal(await result, 0);
  assert.match(output, /^┌/);
  const version = JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version;
  assert.ok(output.includes(`│ arc watch ${version}`));
  assert.match(output, /│ Platforms  CODEX +│/);
  assert.match(output, /│ Keys +Ctrl-C stop · Ctrl-L clear +│/);
  assert.doesNotMatch(output, /NOTICE +(?:arc watch:|live\b)/);
  const boxEnd = output.indexOf('┘');
  const disabled = output.indexOf('claude disabled:');
  const diagnostic = output.indexOf('compressed session skipped');
  const history = output.indexOf('startup history');
  assert.ok(boxEnd >= 0 && boxEnd < disabled && disabled < diagnostic && diagnostic < history, output);
});
test('non-tty human output keeps the two notices', async t => {
  const s = setup(t);
  const {result} = await s.start(['--tail','0'], ['codex']);
  s.controller.abort();
  assert.equal(await result, 0);
  assert.equal(s.output.text, expectedPipeNotices(`arc watch: scope ${fs.realpathSync(s.cwd)} · CODEX · Ctrl-C to stop`));
});
test('abort stops timers and resolves 0',async t=>{
  const s=setup(t);const {result}=await s.start();s.controller.abort();assert.equal(await result,0);assert.equal(s.cleared(),1);
  for(const signal of ['SIGINT','SIGTERM','SIGHUP'])assert.equal(s.proc.listenerCount(signal),0);
  assert.equal(s.output.listenerCount('resize'),0);assert.equal(s.output.listenerCount('error'),0);
});
test('already aborted signal does not start timers',async t=>{const s=setup(t);s.controller.abort();assert.equal(await runWatch([],s.io),0);assert.equal(s.cleared(),0);assert.equal(s.output.text,'');});
test('EPIPE resolves 0 silently',async t=>{
  const s=setup(t);s.output.once('written',()=>s.output.emit('error',Object.assign(Error('pipe'),{code:'EPIPE'})));
  assert.equal(await follow([],s.io),0);assert.equal(s.error.text,'');assert.equal(s.output.text.split('\n').filter(Boolean).length,1);
});
test('unexpected exceptions return 1 with one stderr line',async t=>{const s=setup(t);s.io.git=async()=>{throw Error('unexpected\nfailure');};assert.equal(await follow([],s.io),1);assert.equal(s.error.text.trim().split('\n').length,1);});
test('color and width follow TTY, NO_COLOR, json and resize',async t=>{
  for(const [tty,env,args,ansi,width] of [[true,{},[],true,100],[true,{NO_COLOR:'1'},[],false,100],[true,{},['--json'],false,null],[false,{},[],false,200],[true,{},['--width','80'],true,80],[true,{},[],true,60]]) {
    const s=setup(t);s.output.isTTY=tty;s.output.columns=width===60?30:100;s.io.env=env;
    const f=s.write('width',s.cwd,[command('x'.repeat(400)),{type:'event_msg',payload:{type:'task_complete'}}]);
    const {result}=await s.start(args);assert.equal(s.output.text.includes('\x1b['),ansi);
    if(width)assert.ok(s.output.text.trimEnd().split('\n').every(line=>[...strip(line)].length<=width));
    if(tty&&!args.length&&width===100){s.output.text='';s.output.columns=70;s.output.emit('resize');fs.appendFileSync(f,[command('y'.repeat(400)),{type:'event_msg',payload:{type:'task_complete'}}].map(JSON.stringify).join('\n')+'\n');await s.step();assert.ok(s.output.text.startsWith('\r\x1b[2K'));assert.ok(s.output.text.slice('\r\x1b[2K'.length).trimEnd().split('\n').every(line=>[...strip(line)].length<=70));}
    s.controller.abort();assert.equal(await result,0);
  }
});
test('json lines follow schema v1',async t=>{
  const s=setup(t);s.write('schema');const {result}=await s.start(['--json']);s.controller.abort();assert.equal(await result,0);
  const rows=s.output.text.trim().split('\n').map(JSON.parse);assert.ok(rows.some(e=>e.kind==='user'));
  for(const e of rows){assert.equal(e.v,1);for(const k of ['ts','observedAt','kind','source'])assert.ok(e[k]);assert.ok(WATCH_KINDS.includes(e.kind));assert.ok(Object.values(e).every(v=>v!==null));if(e.kind==='notice')assert.equal('platform'in e,false);}
});
test('json keeps prompt kind and full text', async t => {
  const s = setup(t);
  const text = `${'first '.repeat(220)}line\n\nsecond line`;
  s.write('parent');
  s.h.writeRollout(['2026','11','11'],'rollout-prompt-child.jsonl',[
    {type:'session_meta',payload:{id:'prompt-child',cwd:s.cwd,originator:'codex-tui',parent_thread_id:'parent'}},
    msg(text),
  ],{mtime:TIME});
  const {result} = await s.start(['--json','--tail','20']);
  s.controller.abort();
  assert.equal(await result,0);
  const event = s.output.text.trim().split('\n').map(JSON.parse).find(e=>e.sessionId==='prompt-child' && e.kind==='prompt');
  assert.equal(event?.text,text);
  assert.equal(event.truncated,undefined);
});

test('user and prompt colors differ', async t => {
  const s = setup(t);
  s.output.isTTY = true;
  s.output.columns = 120;
  s.write('parent',s.cwd,[msg('top input')]);
  s.h.writeRollout(['2026','11','11'],'rollout-color-child.jsonl',[
    {type:'session_meta',payload:{id:'color-child',cwd:s.cwd,originator:'codex-tui',parent_thread_id:'parent'}},
    msg('child input'),
  ],{mtime:TIME});
  const {result} = await s.start(['--tail','20']);
  s.controller.abort();
  assert.equal(await result,0);
  assert.ok(s.output.text.includes('\x1b[32mUSER\x1b[0m     \x1b[32mtop input\x1b[0m'));
  assert.ok(s.output.text.includes('\x1b[1;35mPROMPT\x1b[0m   \x1b[35mchild input\x1b[0m'));
});

function writeMarkdownMessages(s, text) {
  s.write('markdown-parent', s.cwd, [msg(text), {
    timestamp:iso(TIME), type:'event_msg', payload:{type:'item_completed',
      item:{type:'AgentMessage', content:[{type:'Text', text}]}},
  }]);
  s.h.writeRollout(['2026','11','11'], 'rollout-markdown-child.jsonl', [
    {type:'session_meta', payload:{id:'markdown-child', cwd:s.cwd, originator:'codex-tui', parent_thread_id:'markdown-parent'}},
    msg(text),
  ], {mtime:TIME});
}

test('non-color and json output stay raw', async t => {
  const text = '# **제목**\n- `code`';
  for (const [tty, env, args] of [[false, {}, []], [true, {NO_COLOR:'1'}, []], [true, {}, ['--json']]]) {
    const s = setup(t);
    s.output.isTTY = tty;
    s.output.columns = 120;
    s.io.env = env;
    writeMarkdownMessages(s, text);
    const {result} = await s.start(['--tail', '20', ...args]);
    s.controller.abort();
    assert.equal(await result, 0);
    if (args.length) {
      const rows = s.output.text.trim().split('\n').map(JSON.parse);
      for (const kind of ['user', 'agent', 'prompt']) assert.equal(rows.find(row => row.kind === kind)?.text, text);
    } else {
      for (const tag of ['USER    ', 'AGENT   ', 'PROMPT  ']) {
        assert.ok(s.output.text.includes(` CODEX  ${tag} # **제목**\n${' '.repeat(25)}- \`code\`\n`));
      }
    }
  }
});

test('user stays raw while agent and prompt render', async t => {
  const s = setup(t);
  s.output.isTTY = true;
  s.output.columns = 120;
  writeMarkdownMessages(s, '# 제목');
  const {result} = await s.start(['--tail', '20']);
  s.controller.abort();
  assert.equal(await result, 0);
  assert.ok(s.output.text.includes('\x1b[32mUSER\x1b[0m     \x1b[32m# 제목\x1b[0m'));
  assert.ok(s.output.text.includes('\x1b[1;97mAGENT\x1b[0m    \x1b[97;1;4m제목\x1b[0m'));
  assert.ok(s.output.text.includes('\x1b[1;35mPROMPT\x1b[0m   \x1b[35;1;4m제목\x1b[0m'));
});

test('a live prompt activates the TTY working status', async t => {
  const s = setup(t,{repoInHome:true});
  s.output.isTTY = true;
  s.output.columns = 120;
  s.write('parent',s.cwd,[]);
  const child = s.h.writeRollout(['2026','11','11'],'rollout-live-child.jsonl',[
    {type:'session_meta',payload:{id:'live-child',cwd:s.cwd,originator:'codex-tui',parent_thread_id:'parent'}},
  ],{mtime:TIME});
  const {result} = await s.start(['--tail','0']);
  assert.doesNotMatch(s.output.text,/working/);
  s.output.text = '';
  fs.appendFileSync(child,JSON.stringify(msg('live input'))+'\n');
  await s.step();
  assert.match(strip(s.output.text),/PROMPT +live input/);
  assert.match(strip(s.output.text),/working…$/);
  s.controller.abort();
  assert.equal(await result,0);
});

test('markers never appear and secrets are masked in human and json modes',async t=>{
  for(const json of [false,true]){
    const s=setup(t), dir=path.join(root,'tests/node/fixtures/watch');
    for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.jsonl'))){
      const rows=fs.readFileSync(path.join(dir,name),'utf8').trim().split('\n').map(JSON.parse);
      if(name.startsWith('codex')){const meta=rows.find(r=>r.type==='session_meta');if(meta){meta.payload.cwd=s.cwd;meta.payload.originator='codex-tui';s.h.writeRollout(['2026','11','11'],`rollout-${name}`,rows,{mtime:TIME});}}
      else s.h.writeClaude('repo',name,rows.map(r=>({...r,cwd:s.cwd})),{mtime:TIME});
    }
    const file=s.write('secret',s.cwd,[msg('password=hidden sk-abcdefghijklmnopqrst')]);
    const {result}=await s.start(['--verbose','--tail','1000',...(json?['--json']:[])]);
    for(let i=0;i<3;i++){fs.appendFileSync(file,JSON.stringify(msg('token=hidden'))+'\n');await s.step();}
    s.controller.abort();assert.equal(await result,0);assert.ok(!s.output.text.includes('WATCH_MARKER_'));assert.ok(!s.output.text.includes('hidden'));assert.match(s.output.text,/\*\*\*/);
  }
});
test('directory scope follows only activity under the invoking directory',async t=>{
  const s=setup(t), selected=path.join(s.h.root,'selected');fs.mkdirSync(selected);s.write('in',selected,[msg('selected event')]);s.write('out',s.cwd,[msg('outside event')]);
  s.io.cwd=selected;const {result}=await s.start();s.controller.abort();assert.equal(await result,0);assert.match(s.output.text,/selected event/);assert.ok(!s.output.text.includes('outside event'));assert.equal(s.calls[0].dir,fs.realpathSync(selected));
});
test('All and individual selections isolate real linked worktrees in history and live output',async t=>{
  for(const platforms of [undefined,['codex']]) {
    const s=setup(t), tree=path.join(s.h.root,'linked-tree'), sub=path.join(tree,'src');
    const env={PATH:process.env.PATH,HOME:s.h.userHome,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
    const git=args=>execFileSync('git',args,{cwd:s.cwd,env,stdio:'pipe'});
    git(['init']);git(['-c','user.name=Watch','-c','user.email=watch@example.invalid','commit','--allow-empty','-m','initial']);
    git(['worktree','add','-b','linked',tree]);fs.mkdirSync(sub);
    const file=s.write('local',sub,[msg('local history')]);
    const foreign=s.write('foreign',s.cwd,[msg('foreign history')]);
    s.io.git=createGitRunner({env});s.io.cwd=sub;
    const {result}=await s.start(['--json'],platforms);
    const content=()=>s.output.text.trim().split('\n').map(JSON.parse).filter(e=>e.source!=='watch');
    assert.ok(content().some(e=>e.text==='local history'));
    assert.ok(content().every(e=>e.sessionId==='local'));
    fs.appendFileSync(file,JSON.stringify(msg('local live'))+'\n');
    fs.appendFileSync(foreign,JSON.stringify(msg('foreign live'))+'\n');
    s.advance(30000);await s.step();
    assert.ok(content().some(e=>e.text==='local live'));
    assert.ok(content().every(e=>e.sessionId==='local'));
    s.controller.abort();assert.equal(await result,0);
  }
});
test('a run leaves every watched tree unchanged and runs only allowed git commands',async t=>{
  const s=setup(t), gcd=path.join(s.cwd,'.git');fs.mkdirSync(gcd);s.write('readonly');
  s.h.writeClaude('repo','claude',[{type:'user',cwd:s.cwd,sessionId:'claude',message:{content:'hello'}}],{mtime:TIME});
  s.h.writeArtifacts(gcd,'wf','dispatches/example',{'events.jsonl':'{"kind":"thread","threadId":"readonly"}\n'});
  s.io.git=async(dir,args)=>{s.calls.push({dir,args});assert.ok(GIT_ALLOWED.some(a=>JSON.stringify(a)===JSON.stringify(args)));return args[0]==='ls-files'?'':args[0]==='worktree'?`worktree ${s.cwd}\0\0`:args.includes('--show-toplevel')?s.cwd:gcd;};
  const before=await s.h.snapshot(), {result}=await s.start();for(let i=0;i<3;i++)await s.step();s.controller.abort();assert.equal(await result,0);
  assert.deepEqual(await s.h.snapshot(),before);assert.equal(fs.existsSync(path.join(s.h.codexHome,'arc-role-dispatch')),false);assert.ok(s.calls.length>=3);
});

async function childWatch(t) {
  const s=setup(t);execFileSync('git',['init','--quiet',s.cwd],{env:{PATH:process.env.PATH,HOME:s.h.userHome,TZ:'UTC'}});
  // A live source gives the broken-pipe test a write after the reader closes.
  const now=Date.now(), d=new Date(now), date=[d.getUTCFullYear(),String(d.getUTCMonth()+1).padStart(2,'0'),String(d.getUTCDate()).padStart(2,'0')];
  const file=s.h.writeRollout(date,'rollout-process.jsonl',[{timestamp:iso(now),type:'session_meta',payload:{id:'process',cwd:s.cwd,originator:'codex-tui'}}]);
  const child=spawn(process.execPath,['--input-type=module','--eval',
    "import {followWatch, parseWatchArgs} from './lib/watch/index.mjs'; process.exitCode = await followWatch(parseWatchArgs(['--tail','0']).options, {cwd:process.env.WATCH_TEST_CWD, platforms:['codex']});"],{cwd:root,env:{HOME:s.h.userHome,CODEX_HOME:s.h.codexHome,PATH:process.env.PATH,TZ:'UTC',WATCH_TEST_CWD:s.cwd}});
  let stderr='',stdout='';child.stderr.on('data',s=>stderr+=s);
  t.after(()=>{if(child.exitCode===null)child.kill('SIGKILL');});
  const closed=once(child,'close');
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(`no live output: ${stderr}`)),10000);
    const done=()=>clearTimeout(timer);
    child.once('error',e=>{done();reject(e);});child.once('exit',(code,signal)=>{done();reject(Error(`early exit ${code}/${signal}: ${stderr}`));});
    child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.includes('live')){done();resolve();}});
  });
  return {child,closed,stderr:()=>stderr,file};
}
test('SIGINT, SIGTERM and SIGHUP exit 0',{timeout:20000},async t=>{
  for(const signal of ['SIGINT','SIGTERM','SIGHUP']){const s=await childWatch(t);s.child.kill(signal);const [code,received]=await s.closed;assert.equal(code,0);assert.equal(received,null);assert.equal(s.stderr(),'');}
});
test('closing the reading end exits 0 within 3 seconds',{timeout:15000},async t=>{
  const s=await childWatch(t);s.child.stdout.destroy();fs.appendFileSync(s.file,JSON.stringify(msg('pipe closed'))+'\n');
  let timer;try {const [code,signal]=await Promise.race([s.closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('EPIPE shutdown exceeded 3 seconds')),3000);})]);assert.equal(code,0);assert.equal(signal,null);assert.equal(s.stderr(),'');}finally{clearTimeout(timer);}
});

// Catch overlapping asynchronous refreshes and cleanup racing an in-flight tick.
test('ticks never overlap and abort waits for an in-flight tick', async t => {
  const s=setup(t), gcd=path.join(s.cwd,'.git');
  let release, entered, refreshing=false, count=0;
  const blocked=new Promise(resolve=>release=resolve), waiting=new Promise(resolve=>entered=resolve);
  s.io.git=async (dir,args)=>{
    assert.ok(GIT_ALLOWED.some(a=>JSON.stringify(a)===JSON.stringify(args)));
    if(args[0]==='worktree'){
      if(refreshing){count++;entered();await blocked;}
      return `worktree ${s.cwd}\0\0`;
    }
    return args.includes('--show-toplevel')?s.cwd:gcd;
  };
  const {result}=await s.start();
  refreshing=true;s.advance(30000);const first=s.step();await waiting;
  await s.step();assert.equal(count,1);
  let settled=false;result.then(()=>settled=true);s.controller.abort();
  await Promise.resolve();assert.equal(settled,false);
  release();await first;assert.equal(await result,0);assert.equal(s.cleared(),1);
});


test('R1 M1 Claude-only watch reads Codex dispatch leases and Claude init artifacts', async t => {
 const s=setup(t), gcd=path.join(s.cwd,'.git');fs.mkdirSync(gcd);
 s.io.env={CODEX_HOME:s.h.codexHome,CLAUDE_CONFIG_DIR:s.h.claudeHome};
 s.io.git=async (dir,args)=>args[0]==='worktree'?`worktree ${s.cwd}\0\0`:args.includes('--show-toplevel')?s.cwd:gcd;
 s.h.writeClaude('repo','bridge',[{type:'user',cwd:s.cwd,sessionId:'bridge',message:{content:'hello'}}],{mtime:TIME-300000});
 s.h.writeLease({dispatchId:'1234-dispatch',role:'arc_planner',state:'running',updatedAt:iso(TIME)});
 s.h.writeArtifacts(gcd,'wf','dispatches/1234-dispatch',{'events.jsonl':'{"kind":"init","sessionId":"bridge"}\n'});
 const {result}=await s.start(['--json'],['claude']);
 const events=s.output.text.trim().split('\n').map(JSON.parse);
 assert.ok(events.some(e=>e.sessionId==='bridge'&&e.label==='planner@1234'));
 assert.ok(events.some(e=>e.kind==='dispatch'&&e.platform==='claude'&&e.label==='planner@1234'));
 s.controller.abort();assert.equal(await result,0);
});


test('human output has no session labels while json keeps label', async t => {
  for(const json of [false,true]) {
    const s=setup(t), gcd=path.join(s.cwd,'.git');fs.mkdirSync(gcd);
    s.io.git=async(dir,args)=>args[0]==='worktree'?`worktree ${s.cwd}\0\0`:args.includes('--show-toplevel')?s.cwd:gcd;
    s.write('top1234');
    s.h.writeClaude('repo','bridge',[{type:'user',cwd:s.cwd,sessionId:'bridge',message:{content:'hello'}}],{mtime:TIME-300000});
    s.h.writeLease({dispatchId:'1234-dispatch',role:'arc_planner',state:'running',updatedAt:iso(TIME)});
    s.h.writeArtifacts(gcd,'wf','dispatches/1234-dispatch',{'events.jsonl':'{"kind":"init","sessionId":"bridge"}\n'});
    const {result}=await s.start(json?['--json']:[]);
    s.controller.abort();assert.equal(await result,0);
    if(json) {
      const rows=s.output.text.trim().split('\n').map(JSON.parse);
      for(const e of rows) assert.equal(e.label,e.source==='watch'?'watch':e.sessionId==='top1234'?'tui#1234':'planner@1234');
      assert.ok(rows.some(e=>e.sessionId==='bridge'&&e.label==='planner@1234'));
      assert.ok(rows.some(e=>e.kind==='dispatch'&&e.label==='planner@1234'));
    } else assert.doesNotMatch(s.output.text,/(tui|exec|main)[^ ]*#[0-9a-z]{4}|\b[a-z]+@[0-9a-z]{4}\b/);
  }
});
test('help describes one-line width and full messages', async t => {
  const s=setup(t);
  assert.equal(await runWatch(['--help'],s.io),0);
  assert.ok(s.output.text.includes('  --width <n>         Maximum line width; one-line events are clipped, messages and file lists wrap (default: terminal width, or 200)'));
  assert.match(s.output.text,/User messages, agent messages, prompts and file paths are shown in full/);
  assert.match(s.output.text,/PROMPT is an agent-generated prompt sent to a child session/);
  assert.match(s.output.text,/Color TTY output renders Markdown in AGENT and PROMPT messages/);
  assert.match(s.output.text,/NO_COLOR, piped output and --json keep the Markdown source text/);
});


test('bridge and subagent AGENT lines show the role', async t => {
  const s=setup(t), gcd=path.join(s.cwd,'.git');fs.mkdirSync(gcd);
  s.io.git=async(dir,args)=>args[0]==='worktree'?`worktree ${s.cwd}\0\0`:args.includes('--show-toplevel')?s.cwd:gcd;
  s.write('parent1234');
  s.h.writeRollout(['2026','11','11'],'rollout-child.jsonl',[
    {timestamp:iso(TIME),type:'session_meta',payload:{id:'child',cwd:s.cwd,originator:'codex-tui',source:{subagent:{thread_spawn:{parent_thread_id:'parent1234',depth:1,agent_role:'arc_tester'}}}}},
    {timestamp:iso(TIME),type:'event_msg',payload:{type:'item_completed',item:{type:'AgentMessage',content:[{type:'Text',text:'child answer'}]}}},
  ],{mtime:TIME});
  s.h.writeClaude('repo','bridge',[
    {type:'user',cwd:s.cwd,sessionId:'bridge',message:{content:'hello'}},
    {type:'assistant',timestamp:iso(TIME),cwd:s.cwd,sessionId:'bridge',message:{role:'assistant',content:[{type:'text',text:'bridge answer'}]}},
  ],{mtime:TIME-300000});
  s.h.writeLease({dispatchId:'1234-dispatch',role:'arc_planner',state:'running',updatedAt:iso(TIME)});
  s.h.writeArtifacts(gcd,'wf','dispatches/1234-dispatch',{'events.jsonl':'{"kind":"init","sessionId":"bridge"}\n'});
  const {result}=await s.start();s.controller.abort();assert.equal(await result,0);
  assert.match(s.output.text,/AGENT    PLANNER\n {25}bridge answer/);
  assert.match(s.output.text,/AGENT    TESTER\n {25}child answer/);
});

test('a configured agent header changes human output and preserves JSON bytes', async t => {
  const s = setup(t), cwd = fs.realpathSync(s.cwd), ts = iso(TIME), agentTs = iso(TIME+1);
  s.write('parent1234',cwd,[]);
  s.h.writeRollout(['2026','11','11'],'rollout-child.jsonl',[
    {timestamp:ts,type:'session_meta',payload:{id:'child',cwd,originator:'codex-tui',
      source:{subagent:{thread_spawn:{parent_thread_id:'parent1234',depth:1,agent_role:'arc_implementer'}}}}},
    {timestamp:agentTs,type:'event_msg',payload:{type:'item_completed',item:{type:'AgentMessage',content:[{type:'Text',text:'report'}]}}},
  ],{mtime:TIME});
  const skill = path.join(s.h.codexHome,'skills','arc');
  fs.mkdirSync(skill,{recursive:true});
  fs.writeFileSync(path.join(skill,'models.toml'),'version = 5\n' +
    ['scouter','architect','planner','implementer','tester','reviewer'].map(role=>
      `[roles.arc_${role}]\nmodel = "gpt-6.2-sol"\nmodel_reasoning_effort = "medium"\n`).join('\n'));
  const {result} = await s.start(['--json','--tail','1'],['codex']);
  s.controller.abort();
  assert.equal(await result,0);
  assert.equal(s.output.text,[
    `{"v":1,"ts":"${ts}","observedAt":"${ts}","source":"watch","label":"watch","kind":"notice","text":"arc watch: scope ${cwd} · CODEX · Ctrl-C to stop"}`,
    `{"v":1,"ts":"${agentTs}","observedAt":"${ts}","platform":"codex","source":"subagent","origin":"codex-tui","sessionId":"child","parentId":"parent1234","depth":1,"label":"tui#1234/implementer","role":"implementer","kind":"agent","text":"report","cwd":"${cwd}"}`,
    `{"v":1,"ts":"${ts}","observedAt":"${ts}","source":"watch","label":"watch","kind":"notice","text":"live"}`,
    '',
  ].join('\n'));

  const controller = new AbortController(), output = new Output();
  assert.equal(await follow(['--tail','1'],{...s.io, output, signal:controller.signal,
    setInterval(){controller.abort();return 17;}},['codex']),0);
  assert.match(output.text,/AGENT    IMPLEMENTER - GPT 6\.2 Sol \(medium\)\n {25}report/);
});


for (const json of [false,true]) for (const verbose of [false,true]) {
  test(`AC-W29 compact summaries obey verbose policy in ${json?'JSON':'human'} output (${verbose})`, async t => {
    const s=setup(t), body='PRIVATE_COMPACT_BODY\n'+'PRIVATE_COMPACT_PADDING '.repeat(500);
    s.h.writeClaude('project','compact-session',[
      {type:'user',sessionId:'compact-session',cwd:s.cwd,timestamp:iso(TIME),isCompactSummary:true,isVisibleInTranscriptOnly:true,message:{content:body}},
      {type:'user',sessionId:'compact-session',cwd:s.cwd,timestamp:iso(TIME),message:{content:'ordinary user'}},
    ],{mtime:TIME});
    const {result}=await s.start([...(json?['--json']:[]),...(verbose?['--verbose']:[])]);
    s.controller.abort();assert.equal(await result,0);
    assert.doesNotMatch(s.output.text,/PRIVATE_COMPACT_BODY|PRIVATE_COMPACT_PADDING/);
    if (json) {
      const events=s.output.text.trim().split('\n').map(JSON.parse);
      assert.deepEqual(events.filter(e=>e.kind==='user').map(e=>e.text),['ordinary user']);
      assert.deepEqual(events.filter(e=>e.text?.startsWith('compact summary')).map(e=>[e.kind,e.text]),
        verbose?[['notice',`compact summary (${body.length} chars)`]]:[]);
    } else {
      assert.equal(s.output.text.includes(`compact summary (${body.length} chars)`),verbose);
      if (verbose) assert.match(s.output.text,/NOTICE +compact summary \(\d+ chars\)/);
      assert.match(s.output.text,/USER +ordinary user/);
    }
  });
}

test('TTY status block advances, erases before events and keeps the idle location', async t => {
  for (const env of [{},{NO_COLOR:'1'}]) {
    const s=setup(t);s.output.isTTY=true;s.output.columns=statusColumns(s.cwd);s.io.env=env;
    const file=s.write('spinner');const {result}=await s.start();
    const erase='\r\x1b[2K\x1b[1A\x1b[2K';
    assert.ok(strip(s.output.text).endsWith(`${s.cwd}\n⠋ working…`));
    if (env.NO_COLOR) assert.doesNotMatch(s.output.text,/\x1b\[[0-9;]*m/);
    else assert.match(s.output.text,/\x1b\[38;5;\d+mw/);
    s.output.text='';await s.step();
    assert.equal(strip(s.output.text),erase+`${s.cwd}\n⠙ working…`);
    s.output.text='';fs.appendFileSync(file,JSON.stringify(msg('pending'))+'\n');await s.step(100);
    assert.equal(strip(s.output.text),erase+`${s.cwd}\n⠹ working…`);
    s.output.text='';await s.step(400);
    assert.ok(s.output.text.startsWith(erase));
    assert.match(strip(s.output.text),/USER +pending/);
    assert.ok(strip(s.output.text).endsWith(`${s.cwd}\n⠸ working…`));
    s.output.text='';fs.appendFileSync(file,JSON.stringify(msg('next'))+'\n');await s.step();
    assert.ok(s.output.text.startsWith(erase));
    assert.ok(strip(s.output.text).endsWith('⠼ working…'));
    s.output.text='';fs.appendFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n');await s.step();
    assert.ok(s.output.text.startsWith(erase));
    assert.ok(strip(s.output.text).endsWith(s.cwd));
    assert.doesNotMatch(s.output.text,/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
    s.output.text='';await s.step(100);assert.equal(s.output.text,'');
    s.output.text='';s.controller.abort();assert.equal(await result,0);
    assert.equal(s.output.text,'\r\x1b[2K');
  }
});
for (const [columns,args,maxColumns] of [[40,[],39],[80,['--width','200'],79]]) {
  test(`TTY status block fits ${columns} columns and erases its physical rows`, async t => {
    const s=setup(t);s.output.isTTY=true;s.output.columns=columns;s.io.env={NO_COLOR:'1'};
    const selected=path.join(fs.realpathSync(s.cwd),'project-'+'x'.repeat(100));fs.mkdirSync(selected);
    s.write('busy',selected);
    const writes=[];s.output.on('written',text=>writes.push(text));
    s.io.cwd=selected;
    const {result}=await s.start(['--tail','0',...args]);
    const lines=writes.at(-1).split('\n');
    assert.equal(lines.length,2);
    for(const line of lines)assert.ok(renderer.displayWidth(line)<=maxColumns,JSON.stringify(line));
    const physicalRows=lines.reduce((rows,line)=>rows+Math.max(1,Math.ceil(renderer.displayWidth(line)/columns)),0);
    assert.equal(physicalRows,2);
    s.output.text='';await s.step(100);
    const erase='\r\x1b[2K\x1b[1A\x1b[2K';
    assert.equal(s.output.text,erase+selected.slice(0,maxColumns)+'\n⠙ working…');
    assert.equal((s.output.text.match(/\x1b\[2K/g)??[]).length,physicalRows);
    s.output.text='';s.controller.abort();assert.equal(await result,0);
    assert.equal(s.output.text,erase);
  });
}
test('TTY status location removes directory control sequences and line breaks', async t => {
  const s=setup(t);s.output.isTTY=true;s.io.env={NO_COLOR:'1'};
  const parent=fs.realpathSync(s.cwd),selected=path.join(parent,'project\x1b]0;x\x07\n\rnext');fs.mkdirSync(selected);
  const location=path.join(parent,'project next');
  s.output.columns=statusColumns(location);
  const writes=[];s.output.on('written',text=>writes.push(text));
  s.io.cwd=selected;
  const {result}=await s.start();
  assert.equal(writes.at(-1),location);
  assert.doesNotMatch(writes.at(-1),/[\x00-\x1f\x7f-\x9f]/);
  s.output.text='';await s.step();
  assert.equal(s.output.text,'\r\x1b[2K'+location);
  s.output.text='';s.controller.abort();assert.equal(await result,0);
  assert.equal(s.output.text,'\r\x1b[2K');
});
test('TTY status block erases both busy lines on stop', async t => {
  const s=setup(t);s.output.isTTY=true;s.write('busy');
  const {result}=await s.start();s.output.text='';s.controller.abort();
  assert.equal(await result,0);assert.equal(s.output.text,'\r\x1b[2K\x1b[1A\x1b[2K');
});
test('TTY status block shows the selected location even when idle', async t => {
  for (const mode of ['outside-home','inside-home','home']) {
    const s=setup(t);s.output.isTTY=true;s.io.env={NO_COLOR:'1'};
    s.io.userHome=fs.realpathSync(s.h.userHome);
    const selected=path.join(s.io.userHome,'project');fs.mkdirSync(selected);
    if(mode==='inside-home')s.io.cwd=selected;
    if(mode==='home')s.io.cwd=s.io.userHome;
    const label=mode==='inside-home'?'~/project':mode==='home'?'~':s.cwd;
    s.output.columns=statusColumns(label);
    const {result}=await s.start();
    assert.ok(s.output.text.endsWith(label),`${mode}: ${JSON.stringify(s.output.text)}`);
    assert.doesNotMatch(s.output.text,/working…/);
    s.controller.abort();assert.equal(await result,0);
  }
});
test('TTY shimmer tick continues when the spinner glyph wraps', async t => {
  const s=setup(t);s.output.isTTY=true;s.write('busy');
  const {result}=await s.start();
  for(let i=0;i<5;i++){s.output.text='';await s.step(100);}
  const first=s.output.text.split('\n').at(-1);
  for(let i=0;i<10;i++){s.output.text='';await s.step(100);}
  const later=s.output.text.split('\n').at(-1);
  assert.equal(strip(first),'⠴ working…');assert.equal(strip(later),'⠴ working…');
  assert.notEqual(first,later);
  s.controller.abort();assert.equal(await result,0);
});
test('TERM=dumb keeps plain working text without shimmer', async t => {
  const s=setup(t);s.output.isTTY=true;s.io.env={TERM:'dumb'};s.write('busy');
  const {result}=await s.start();
  assert.equal(s.output.text.split('\n').at(-1),'⠋ working…');
  assert.doesNotMatch(s.output.text,/\x1b\[38;5;\d+mw/);
  s.controller.abort();assert.equal(await result,0);
});
test('non-TTY and JSON output never include spinner controls', async t => {
  for(const [tty,args] of [[false,[]],[false,['--json']],[true,['--json']]]) {
    const s=setup(t);s.output.isTTY=tty;s.write('busy');
    const {result}=await s.start(args);await s.step();s.controller.abort();assert.equal(await result,0);
    assert.doesNotMatch(s.output.text,/[\r⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
    assert.doesNotMatch(s.output.text,/\x1b/);
    assert.ok(!s.output.text.split('\n').includes(s.cwd));
    if(args.includes('--json'))for(const line of s.output.text.trim().split('\n'))assert.doesNotThrow(()=>JSON.parse(line));
  }
});

test('TTY Ctrl-L redraws busy and idle status blocks and Ctrl-C restores input', async t => {
  for (const env of [{},{NO_COLOR:'1'}]) {
    const s=setup(t), input=s.io.input;input.isTTY=true;s.output.isTTY=true;s.output.columns=statusColumns(s.cwd);s.io.env=env;
    const file=s.write('keys');const {result}=await s.start(['--inline']);
    assert.deepEqual(input.rawModes,[true]);assert.equal(input.resumes,1);
    s.output.text='';input.emit('data','ignored\x0c');
    assert.equal(strip(s.output.text),'\x1b[H\x1b[2J\x1b[3J'+`${s.cwd}\n⠙ working…`);
    if(env.NO_COLOR)assert.doesNotMatch(s.output.text,/\x1b\[[0-9;]*m/);
    else assert.match(s.output.text,/\x1b\[38;5;\d+mw/);
    fs.appendFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n');await s.step();
    s.output.text='';input.emit('data',Buffer.from([0x61,0x0c]));
    assert.equal(strip(s.output.text),'\x1b[H\x1b[2J\x1b[3J'+s.cwd);
    input.emit('data',Buffer.from([0x03,0x0c]));assert.equal(await result,0);
    assert.equal(strip(s.output.text),'\x1b[H\x1b[2J\x1b[3J'+s.cwd+'\r\x1b[2K');
    assert.deepEqual(input.rawModes,[true,false]);assert.equal(input.pauses,1);assert.equal(input.listenerCount('data'),0);
  }
});
test('signals and abort restore TTY input exactly once', async t => {
  for (const signal of ['SIGINT','SIGTERM','SIGHUP','abort']) {
    const s=setup(t), input=s.io.input;input.isTTY=true;s.output.isTTY=true;
    const {result}=await s.start();
    if(signal==='abort')s.controller.abort();else s.proc.emit(signal);
    s.controller.abort();s.proc.emit('SIGINT');assert.equal(await result,0);
    assert.deepEqual(input.rawModes,[true,false]);assert.equal(input.pauses,1);assert.equal(input.listenerCount('data'),0);
  }
});
test('startup and output errors restore TTY input even when raw mode restoration throws', async t => {
  for (const failure of ['startup','output','closed']) {
    const s=setup(t), input=s.io.input;input.isTTY=true;s.output.isTTY=true;
    if(failure==='startup')s.io.git=async()=>{throw Error('startup failed');};
    if(failure==='closed')input.setRawMode=value=>{input.rawModes.push(value);if(!value)throw Error('closed TTY');};
    let result;
    if(failure==='startup')result=follow([],s.io);
    else {
      ({result}=await s.start());
      if(failure==='output')s.output.emit('error',Object.assign(Error('pipe'),{code:'EPIPE'}));
      else s.controller.abort();
    }
    assert.equal(await result,failure==='startup'?1:0);
    assert.deepEqual(input.rawModes,[true,false]);assert.equal(input.pauses,1);assert.equal(input.listenerCount('data'),0);
  }
});

const watchEnter = '\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l\x1b[?1000h\x1b[?1003h\x1b[?1006h';
const watchLeave = '\x1b[?1003l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l';
const watchSyncStart = '\x1b[?2026h';
const watchFrameStart = watchSyncStart+'\x1b[H';
const watchFrameEnd = '\x1b[?2026l';

function fullWatchFrame(text, rows) {
  assert.ok(text?.startsWith(watchFrameStart),'expected a full-screen frame');
  assert.ok(text.endsWith(watchFrameEnd));
  const lines = text.slice(watchFrameStart.length,-watchFrameEnd.length).split('\r\n');
  assert.equal(lines.length,rows);
  assert.ok(lines.every(line => line.startsWith('\x1b[2K') && !/[\r\n]/.test(line)));
  return lines.map(line => line.slice(4));
}

function watchTerminal(t, {columns=80,rows=16,repoInHome=true}={}) {
  // Keep scope and status rows independent of the temporary directory length.
  const s = setup(t,{repoInHome}), {input} = s.io;
  input.isTTY = s.output.isTTY = true;
  Object.assign(s.output,{columns,rows});
  s.io.env = {NO_COLOR:'1'};
  const scheduled = new Set();
  s.io.setImmediate = draw => { scheduled.add(draw); return draw; };
  s.io.clearImmediate = draw => scheduled.delete(draw);
  const flush = () => {
    for (const draw of [...scheduled]) {
      if (scheduled.delete(draw)) draw();
    }
  };
  const writes = [];
  s.output.on('written',text => writes.push(text));
  const frame = () => {
    const start = writes.findLastIndex(text => text.startsWith(watchFrameStart));
    const lines = fullWatchFrame(writes[start],s.output.rows);
    for (const text of writes.slice(start+1)) {
      if (!text.startsWith(watchSyncStart)) continue;
      assert.ok(text.endsWith(watchFrameEnd));
      const patches = text.slice(watchSyncStart.length,-watchFrameEnd.length).split(/(?=\x1b\[\d+;1H)/);
      let lastRow = 0;
      for (const patch of patches) {
        const match = /^\x1b\[([1-9]\d*);1H\x1b\[2K((?:[^\x1b\r\n]|\x1b\[[\d;:]*m)*)$/.exec(patch);
        assert.ok(match,'expected a positioned, cleared row');
        const row = Number(match[1]);
        assert.ok(row > lastRow && row <= lines.length);
        assert.notEqual(lines[row-1],match[2],'expected the row to change');
        lines[row-1] = match[2];
        lastRow = row;
      }
    }
    return lines;
  };
  const keyRaw = chunk => input.emit('data',Buffer.from(chunk));
  return {...s,writes,frame,flush,keyRaw,key:chunk => { keyRaw(chunk); flush(); },
    append:(file,text) => fs.appendFileSync(file,JSON.stringify(msg(text))+'\n')};
}

function visibleWatchHistory(s) {
  const frame = s.frame();
  const [location, spinner] = frame.slice(-2);
  assert.equal(location,s.location);
  assert.match(spinner,/^\S working…$/);
  const body = frame.slice(0,-2);
  const lines = body.slice(0,body.findLastIndex(Boolean)+1);
  assert.match(lines[0],/^┌/);
  assert.ok(lines.some(line => line.startsWith('└')));
  return lines.join('\n')+'\n';
}

test('TTY watch opens full screen with mouse and restores on Ctrl-C', async t => {
  const s = watchTerminal(t);
  s.write('fullscreen',s.cwd,[msg('retained on exit'),msg('Q'.repeat(100))]);
  const {result} = await s.start([],['codex']);
  assert.equal(s.writes[0],watchEnter);
  s.output.columns = 60;
  s.output.emit('resize');
  const history = visibleWatchHistory(s);
  assert.match(history,/USER +retained on exit\n/);
  assert.deepEqual(history.split('\n').filter(line => /Q{5}/.test(line)).map(line => line.length),[59,59,57]);
  s.output.rows = 7;
  s.output.emit('resize');
  s.key('\x1b[H');
  assert.match(s.frame().join('\n'),/Jump to bottom \(click\)/);
  s.key('\x1b');
  const beforeStop = s.writes.length;
  s.key('\x03');
  assert.equal(await result,0);
  assert.deepEqual(s.writes.slice(beforeStop),[watchLeave,history]);
  assert.equal(s.writes.join('').split('\x1b[?1003l').length-1,1);
  assert.deepEqual(s.io.input.rawModes,[true,false]);
});

test('full-screen watch reports around terminal writes before replaying history', async t => {
  const s = watchTerminal(t), timeline = [];
  s.output.on('written',text => timeline.push(text));
  s.io.reportTerminalState = kind => timeline.push(kind);
  s.write('state-channel',s.cwd,[msg('replayed after restore')]);
  const {result} = await s.start([],['codex']);
  const history = visibleWatchHistory(s);
  const beforeStop = timeline.length;
  s.key('\x03');
  assert.equal(await result,0);
  assert.deepEqual(timeline.slice(0,2),['A',watchEnter]);
  assert.deepEqual(timeline.slice(beforeStop),[watchLeave,'R',history]);
});

for (const arg of ['--inline','--json']) test('watch reports no terminal state with '+arg, async t => {
  const s = watchTerminal(t), reports = [];
  s.io.reportTerminalState = kind => reports.push(kind);
  const {result} = await s.start([arg],['codex']);
  s.controller.abort();
  assert.equal(await result,0);
  assert.deepEqual(reports,[]);
});

test('every stop path restores the full-screen terminal exactly once', async t => {
  for (const reason of ['SIGINT','SIGTERM','SIGHUP','abort','EPIPE','output error','startup']) {
    const s = watchTerminal(t);
    let result, history, beforeStop = 1;
    if (reason === 'startup') {
      s.io.git = async () => {throw Error('startup failed');};
      result = follow([],s.io);
    } else {
      s.write('fullscreen-stop',s.cwd,[msg('retained once')]);
      ({result} = await s.start([],['codex']));
      history = visibleWatchHistory(s);
      assert.match(history,/USER +retained once\n$/);
      beforeStop = s.writes.length;
      if (reason === 'abort') s.controller.abort();
      else if (reason.startsWith('SIG')) s.proc.emit(reason);
      else s.output.emit('error',Object.assign(Error('write failed'),{code:reason}));
      s.controller.abort();
      s.proc.emit('SIGINT');
    }
    assert.equal(await result,['startup','output error'].includes(reason) ? 1 : 0,reason);
    assert.equal(s.writes.join('').split('\x1b[?1003l').length-1,1,reason);
    assert.equal(s.writes[0],watchEnter,reason);
    // The error event simulates EPIPE while the output fixture still records every write attempt.
    assert.deepEqual(s.writes.slice(beforeStop),reason === 'startup' ? [watchLeave] : [watchLeave,history],reason);
    assert.deepEqual(s.io.input.rawModes,[true,false],reason);
    assert.equal(s.io.input.pauses,1,reason);
    assert.equal(s.io.input.listenerCount('data'),0,reason);
    assert.equal(s.output.listenerCount('resize'),0,reason);
  }
});

test('scrolling up shows the pill and keeps the view while events arrive; clicking the pill or End returns to bottom', async t => {
  const s = watchTerminal(t,{rows:7});
  const file = s.write('scroll',s.cwd,Array.from({length:12},(_,i)=>msg(`event ${i}`)));
  const {result} = await s.start([],['codex']);
  assert.match(s.frame().join('\n'),/event 11/);
  s.append(file,'following one');
  await s.step();
  assert.match(s.frame().join('\n'),/following one/);
  const bottom = s.frame();
  s.key('\x1b[A');
  const scrolled = s.frame();
  const pillRow = scrolled.findIndex(line => line.includes('[ ↓ Jump to bottom (click) ]'));
  assert.ok(pillRow > 0,scrolled.join('\n'));
  assert.equal(scrolled[pillRow+1],s.location);
  assert.equal(scrolled[1],bottom[0]);
  s.append(file,'following two');
  await s.step();
  assert.deepEqual(s.frame().slice(0,pillRow+1),scrolled.slice(0,pillRow+1));
  s.key(`\x1b[<0;1;${pillRow+1}M`);
  assert.deepEqual(s.frame().slice(0,pillRow+1),scrolled.slice(0,pillRow+1));
  const pillCol = scrolled[pillRow].indexOf('[')+1;
  const beforeClick = s.frame();
  assert.match(beforeClick.at(-1),/^\S working…$/);
  for (const row of [pillRow+2,s.output.rows]) {
    s.key(`\x1b[<0;${pillCol};${row}M`);
    const afterClick = s.frame();
    assert.deepEqual(afterClick.slice(0,-1),beforeClick.slice(0,-1));
    // A redraw advances the spinner glyph while its text and position stay the same.
    assert.match(afterClick.at(-1),/^\S working…$/);
  }
  s.key(`\x1b[<0;${pillCol}`);
  s.key(`;${pillRow+1}M`);
  assert.match(s.frame().join('\n'),/following two/);
  assert.doesNotMatch(s.frame().join('\n'),/Jump to bottom/);
  s.key('\x1b[A');
  s.key('\x1b[F');
  assert.match(s.frame().join('\n'),/following two/);
  assert.doesNotMatch(s.frame().join('\n'),/Jump to bottom/);
  s.key('\x1b[H');
  fs.appendFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n');
  await s.step();
  const idle = s.frame();
  assert.match(idle.at(-2),/Jump to bottom \(click\)/);
  assert.equal(idle.at(-1),s.location);
  s.key(`\x1b[<0;${pillCol};${s.output.rows}M`);
  assert.deepEqual(s.frame(),idle);
  s.controller.abort();
  assert.equal(await result,0);
});

test('unknown full-screen input leaves the scrolled frame unchanged', async t => {
  const s = watchTerminal(t,{rows:7});
  s.write('unknown-input',s.cwd,Array.from({length:12},(_,i)=>msg(`event ${i}`)));
  const {result} = await s.start([],['codex']);
  s.key('\x1b[H');
  const frame = s.frame();
  assert.match(frame.join('\n'),/Jump to bottom \(click\)/);
  const before = s.output.text;
  for (const input of ['x','\x1b[2~','\x1b[>0c','\x1b[<2;3;4M']) {
    s.key(input);
    assert.equal(s.output.text,before,JSON.stringify(input));
    assert.deepEqual(s.frame(),frame);
  }
  s.controller.abort();
  assert.equal(await result,0);
});

test('wheel, PgUp/PgDn and Home move the view', async t => {
  const s = watchTerminal(t,{rows:5});
  s.write('navigation',s.cwd,Array.from({length:20},(_,i)=>msg(`row ${i}`)));
  const {result} = await s.start([],['codex']);
  const top = () => Number(/row (\d+)/.exec(s.frame()[0])?.[1]);
  const bottom = top();
  s.key('\x1b[<64;1;1M');
  assert.equal(top(),bottom-3);
  s.key('\x1b[B');
  assert.equal(top(),bottom-2);
  s.key('\x1b[A');
  s.key('\x1b[<65;1;1M');
  assert.equal(top(),bottom);
  const bodyRows = s.frame().indexOf(s.location);
  assert.ok(bodyRows > 0);
  s.key('\x1b[5~');
  assert.equal(top(),bottom-bodyRows);
  s.key('\x1b[6~');
  assert.equal(top(),bottom);
  s.key('\x1b[H');
  assert.match(s.frame()[0],/^┌/);
  s.controller.abort();
  assert.equal(await result,0);
});

test('consecutive wheel input coalesces into one write', async t => {
  const s = watchTerminal(t,{rows:5});
  s.write('wheel-burst',s.cwd,Array.from({length:40},(_,i)=>msg(`row ${i}`)));
  const {result} = await s.start(['--tail','40'],['codex']);
  const bottom = s.frame()[0];
  const bursts = [['\x1b[<64;1;1M'.repeat(10)],Array(10).fill('\x1b[<65;1;1M')];
  for (const chunks of bursts) {
    const before = s.writes.length;
    for (const chunk of chunks) s.keyRaw(chunk);
    const beforeFlush = s.writes.length;
    s.flush();
    assert.equal(s.writes.length-before,1);
    assert.equal(beforeFlush,before,'input should defer the frame write');
    if (chunks.length === 1) assert.match(s.frame()[0],/row 7$/);
    else assert.equal(s.frame()[0],bottom);
  }
  s.key('\x03');
  assert.equal(await result,0);
});

test('a scheduled draw never runs after stop', async t => {
  const s = watchTerminal(t);
  s.write('cancel-draw',s.cwd,[msg('retained on exit')]);
  const {result} = await s.start([],['codex']);
  const history = visibleWatchHistory(s);
  const before = s.writes.length;
  s.keyRaw('\x1b[<64;1;1M');
  s.keyRaw('\x03');
  const atStop = s.writes.slice(before);
  s.flush();
  assert.deepEqual(atStop,[watchLeave,history]);
  assert.deepEqual(s.writes.slice(before),atStop);
  assert.equal(await result,0);
});

test('only changed rows are rewritten', async t => {
  const s = watchTerminal(t);
  const file = s.write('spinner-only');
  const {result} = await s.start([],['codex']);
  const full = s.writes.at(-1);
  const before = s.writes.length;
  s.key('\x1b[F');
  assert.deepEqual(s.writes.slice(before),[
    watchSyncStart+`\x1b[${s.output.rows};1H\x1b[2K⠙ working…`+watchFrameEnd,
  ]);
  assert.ok(Buffer.byteLength(s.writes.at(-1)) < Buffer.byteLength(full));
  fs.appendFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n');
  const beforeTick = s.writes.length;
  await s.step();
  assert.equal(s.writes.length-beforeTick,1);
  assert.equal(s.frame().at(-1),s.location);
  const idle = s.writes.length;
  s.key('\x1b[F');
  assert.equal(s.writes.length,idle);
  s.key('\x03');
  assert.equal(await result,0);
});

test('mouse hover rewrites only the jump pill on entry and exit', async t => {
  const s = watchTerminal(t,{rows:7});
  s.io.env = {};
  const file = s.write('pill-hover',s.cwd,Array.from({length:12},(_,i)=>msg(`event ${i}`)));
  const {result} = await s.start([],['codex']);
  fs.appendFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n');
  await s.step();
  s.key('\x1b[H');
  const original = s.frame();
  const pillRow = original.findIndex(line => line.includes('[ ↓ Jump to bottom (click) ]'));
  assert.ok(pillRow >= 0);
  const normal = original[pillRow];
  const pillCol = strip(normal).indexOf('[');
  const hovered = `${' '.repeat(pillCol)}\x1b[100m[ ↓ Jump to bottom (click) ]\x1b[0m`;
  const patch = line => watchSyncStart+`\x1b[${pillRow+1};1H\x1b[2K${line}`+watchFrameEnd;
  const move = col => {
    const before = s.writes.length;
    s.keyRaw(`\x1b[<35;${col+1};${pillRow+1}M`);
    assert.equal(s.writes.length,before);
    s.flush();
    return s.writes.slice(before);
  };

  assert.deepEqual(move(0),[]);
  assert.deepEqual(move(pillCol),[patch(hovered)]);
  assert.deepEqual(move(pillCol+1),[]);
  assert.deepEqual(move(0),[patch(normal)]);
  assert.deepEqual(move(pillCol),[patch(hovered)]);
  s.key('\x1b[H');
  assert.equal(s.frame()[pillRow],normal);

  s.key('\x03');
  assert.equal(await result,0);
});

test('resize and Ctrl-L rewrite the full frame', async t => {
  const s = watchTerminal(t);
  s.write('full-redraw',s.cwd,[msg('before the clear')]);
  const {result} = await s.start([],['codex']);
  assert.match(fullWatchFrame(s.writes.at(-1),s.output.rows).join('\n'),/before the clear/);
  const beforeResize = s.writes.length;
  s.output.columns = 60;
  s.output.emit('resize');
  assert.equal(s.writes.length-beforeResize,1);
  assert.match(fullWatchFrame(s.writes.at(-1),s.output.rows).join('\n'),/before the clear/);
  const beforeClear = s.writes.length;
  s.keyRaw('\x1b[<64;1;1M');
  s.keyRaw('\x0c');
  s.flush();
  assert.equal(s.writes.length-beforeClear,1);
  assert.doesNotMatch(fullWatchFrame(s.writes.at(-1),s.output.rows).join('\n'),/before the clear/);
  s.key('\x03');
  assert.equal(await result,0);
});

test('scroll results are unchanged', async t => {
  const s = watchTerminal(t,{rows:7});
  s.io.env = {};
  const file = s.write('scroll-reference',s.cwd,Array.from({length:20},(_,i)=>msg(`row ${i}`)));
  const {result} = await s.start([],['codex']);
  fs.appendFileSync(file,JSON.stringify({type:'event_msg',payload:{type:'task_complete'}})+'\n');
  await s.step();
  for (const key of ['\x1b[<64;1;1M','\x1b[5~','\x1b[B','\x1b[F']) {
    const before = s.writes.length;
    s.key(key);
    assert.equal(s.writes.length-before,1);
    assert.match(s.writes.at(-1),/^\x1b\[\?2026h\x1b\[\d+;1H/);
    const reconstructed = s.frame();
    s.output.emit('resize');
    assert.deepEqual(reconstructed,fullWatchFrame(s.writes.at(-1),s.output.rows));
  }
  s.key('\x03');
  assert.equal(await result,0);
});

test('Ctrl-L clears kept history so it is not reprinted', async t => {
  const s = watchTerminal(t);
  const file = s.write('clear',s.cwd,[msg('before the clear')]);
  const {result} = await s.start([],['codex']);
  assert.match(s.frame().join('\n'),/before the clear/);
  s.key('\x0c');
  assert.doesNotMatch(s.frame().join('\n'),/before the clear|arc watch/);
  s.append(file,'after the clear');
  await s.step();
  s.key('\x03');
  assert.equal(await result,0);
  assert.match(s.writes.at(-1),/after the clear\n$/);
  assert.doesNotMatch(s.writes.at(-1),/before the clear|arc watch/);
});

test('resize rewraps to the new width', async t => {
  const s = watchTerminal(t,{columns:80});
  const body = 'x'.repeat(100);
  s.write('resize',s.cwd,[msg(body)]);
  const {result} = await s.start([],['codex']);
  const messageLines = () => s.frame().filter(line => /x{5}/.test(line));
  assert.equal(messageLines()[0].length,79);
  s.output.columns = 60;
  s.output.rows = 12;
  s.output.emit('resize');
  const lines = messageLines();
  assert.deepEqual(lines.map(line => line.length),[59,59,57]);
  assert.equal(lines.map(line => line.slice(25)).join(''),body);
  s.controller.abort();
  assert.equal(await result,0);
});

test('--width applies as the wrap width in full screen', async t => {
  const s = watchTerminal(t,{columns:100});
  s.write('width',s.cwd,[msg('x'.repeat(70))]);
  const {result} = await s.start(['--width','50'],['codex']);
  assert.deepEqual(s.frame().filter(line => /x{5}/.test(line)).map(line => line.length),[50,50,45]);
  s.controller.abort();
  assert.equal(await result,0);
});

test('--inline, --json, non-TTY and TERM=dumb keep previous bytes', async t => {
  const bytes = new Map();
  let cwd;
  for (const [mode,args] of [['inline',['--inline']],['dumb',[]],['dumb-inline',['--inline']],
    ['json',['--json']],['pipe',[]],['pipe-inline',['--inline']]]) {
    const s = watchTerminal(t,{repoInHome:false});
    cwd ??= fs.realpathSync(s.cwd);
    s.io.cwd = cwd;
    // Leave room for the scope label and box padding even with a long TMPDIR.
    s.output.columns = Math.max(s.output.columns,renderer.displayWidth(cwd)+20);
    if (mode.startsWith('dumb')) s.io.env.TERM = 'dumb';
    if (mode.startsWith('pipe')) s.output.isTTY = false;
    const {result} = await s.start([...args,'--tail','0'],['codex']);
    s.controller.abort();
    assert.equal(await result,0);
    assert.doesNotMatch(s.output.text,/\x1b\[\?(?:1049|1000|1003|1006|2026)/);
    bytes.set(mode,s.output.text);
  }
  assert.equal(bytes.get('inline'),bytes.get('dumb'));
  assert.equal(bytes.get('dumb'),bytes.get('dumb-inline'));
  assert.equal(bytes.get('pipe'),bytes.get('pipe-inline'));
  assert.match(bytes.get('inline').replaceAll(cwd,'<cwd>'),/Ctrl-C stop · Ctrl-L clear[^\n]*\n[^\n]*┘\n<cwd>\r\x1b\[2K$/);
  const notice = text => JSON.stringify({v:1,ts:iso(TIME),observedAt:iso(TIME),source:'watch',label:'watch',kind:'notice',text});
  const header = `arc watch: scope ${cwd} · CODEX · Ctrl-C to stop`;
  assert.equal(bytes.get('json'),`${notice(header)}\n${notice('live')}\n`);
  assert.equal(bytes.get('pipe'),expectedPipeNotices(header));
});

test('help documents --inline, keys and Shift/Option selection', async t => {
  const s = setup(t);
  assert.equal(await runWatch(['--help'],s.io),0);
  assert.match(s.output.text,/  --inline {12}Print events into the terminal scrollback instead of the full-screen view/);
  assert.match(s.output.text,/mouse wheel, ↑\/↓, PgUp\/PgDn, Home and End/);
  assert.match(s.output.text,/"Jump to bottom \(click\)" appears above the status block/);
  assert.match(s.output.text,/hold Shift \(Option in iTerm2\) while dragging/);
});

test('full-screen brief lists scroll keys', async t => {
  const s = watchTerminal(t,{columns:100});
  const {result} = await s.start([],['codex']);
  assert.match(s.frame().join('\n'),/Keys +Ctrl-C stop · Ctrl-L clear · ↑↓ PgUp PgDn scroll · End bottom/);
  s.controller.abort();
  assert.equal(await result,0);
});

test('non-TTY, JSON and input without raw mode leave stdin and output untouched', async t => {
  for(const [inputTTY,outputTTY,args,raw] of [[false,true,[],true],[true,false,[],true],[true,true,['--json'],true],[true,true,[],false]]) {
    const s=setup(t), input=s.io.input;input.isTTY=inputTTY;s.output.isTTY=outputTTY;
    if(!raw)input.setRawMode=undefined;
    s.write('untouched');const {result}=await s.start(args);const before=s.output.text;
    input.emit('data',Buffer.from([0x0c,0x03]));assert.equal(s.output.text,before);
    assert.deepEqual(input.rawModes,[]);assert.equal(input.resumes,0);assert.equal(input.pauses,0);assert.equal(input.listenerCount('data'),0);
    s.controller.abort();assert.equal(await result,0);
  }
});

test('non-TTY messages stay on one line unless --width requests wrapping', async t => {
  const text='한글메시지😀'.repeat(60);
  for (const args of [[],['--width','60'],['--width','60','--json']]) {
    const s=setup(t);
    s.write('wrap',s.cwd,[msg(text)]);
    const {result}=await s.start(args);
    s.controller.abort();assert.equal(await result,0);
    if (args.includes('--json')) {
      assert.equal(s.output.text.trim().split('\n').map(JSON.parse).find(e=>e.kind==='user').text,text);
      continue;
    }
    const lines=s.output.text.trimEnd().split('\n');
    const at=lines.findIndex(line=>line.includes('USER'));
    assert.ok(at>=0);
    const bodyLines=[lines[at]];
    for (const line of lines.slice(at+1)) {
      if (!line.startsWith(' '.repeat(25))) break;
      bodyLines.push(line);
    }
    if (!args.length) {
      assert.equal(bodyLines[0].slice(25),text);
      assert.equal(bodyLines.length,1);
    } else {
      assert.ok(bodyLines.length>1);
      assert.ok(lines.every(line=>renderer.displayWidth(strip(line))<=60));
      assert.ok(bodyLines.slice(1).every(line=>line.startsWith(' '.repeat(25))));
      assert.equal(bodyLines.map(line=>line.slice(25)).join(''),text);
    }
  }
});

const descriptors = DEFAULT_PLATFORM_REGISTRY.byDisplayOrder();
const unsupported = descriptors.find(d => d.capabilities.watch.state !== 'verified');

function menuTerminal(s, keys) {
  const {input} = s.io, {output} = s;
  input.isTTY = output.isTTY = true;
  output.columns = 100;
  output.rows = 24;
  const timeline = [];
  let menus = 0;
  const setRawMode = input.setRawMode.bind(input);
  input.setRawMode = value => {
    timeline.push(value);
    setRawMode(value);
  };
  output.on('written', text => {
    timeline.push(text);
    // Drive input from terminal frames even when the menu title is wrong.
    if (!text.startsWith('\x1b[?2026h') || text.startsWith(watchFrameStart)) return;
    const key = keys[menus++] ?? 'eof';
    if (key === 'eof') queueMicrotask(() => input.emit('end'));
    else queueMicrotask(() => input.emit('data', Buffer.from(key)));
  });
  return timeline;
}

function watchMenuScreens(timeline) {
  return timeline.filter(frame => typeof frame === 'string' && frame.includes('Which platforms to watch?')).map(strip);
}

test('removed scope options are unknown', async t => {
  for (const args of [['--cwd','x'],['--all'],['--session','s'],['--platform','codex']]) {
    const s = setup(t);
    s.io.setInterval = () => s.controller.abort();
    assert.equal(await runWatch(args,s.io),2);
    assert.equal(s.error.text,'Error: Unknown option: '+args[0]+'. Run arc watch --help for usage.\n');
    assert.equal(s.output.text,'');
  }
});

test('non-TTY and json require an interactive terminal', async t => {
  for (const [stdin,stdout] of [[false,false],[true,false],[false,true]]) {
    for (const args of [[],['--json']]) {
      const s = setup(t);
      s.io.input.isTTY = stdin;
      s.output.isTTY = stdout;
      s.io.setInterval = () => s.controller.abort();
      assert.equal(await runWatch(args,s.io),2);
      assert.equal(s.error.text,'Error: arc watch needs an interactive terminal to choose platforms.\n');
      assert.equal(s.output.text,'');
    }
  }
});

test('menu rows come from registry watch capability', async () => {
  const file = new URL('../../lib/watch/menu.mjs',import.meta.url);
  assert.ok(fs.existsSync(file),'watch menu module is missing');
  const {watchMenuRows} = await import(file.href);
  const zeta = {id:'zeta',label:'Zeta',capabilities:{watch:{state:'off'}}};
  const eta = {id:'eta',label:'Eta',capabilities:{watch:{state:'verified'}}};
  const beta = {id:'beta',label:'Beta',capabilities:{watch:{state:'verified'}}};
  assert.deepEqual(watchMenuRows({byDisplayOrder:()=>[zeta,eta,beta]}),[
    {id:'zeta',label:'Zeta',supported:false},
    {id:'eta',label:'Eta',supported:true},
    {id:'beta',label:'Beta',supported:true},
  ]);
});

test('unsupported row is not selectable', async t => {
  const s = setup(t);
  const timeline = menuTerminal(s,[
    ...Array(descriptors.length-descriptors.indexOf(unsupported)).fill('\x1b[A'),'\r','\x1b',
  ]);
  s.io.setInterval = () => s.controller.abort();
  assert.equal(await runWatch([],s.io),0);
  const screens = watchMenuScreens(timeline);
  const firstFrame = timeline.find(frame => typeof frame === 'string' && frame.startsWith('\x1b[?2026h'));
  assert.match(strip(firstFrame ?? ''),/Which platforms to watch\?/);
  assert.ok(screens.length>1);
  const first = screens[0];
  const labels = [...descriptors.map(d => d.capabilities.watch.state==='verified'
    ? '[x] '+d.label : '[-] '+d.label+'  (not supported)'),'Watch','Back'];
  const indexes = labels.map(label => first.indexOf(label));
  assert.ok(indexes.every((index,i) => index>=0 && (!i || index>indexes[i-1])),first);
  assert.doesNotMatch(first,/\bAll\b/);
  assert.match(first,/Esc Exit/);
  assert.ok(screens.at(-1).includes(unsupported.label+' is not supported by arc watch.'));
  assert.ok(screens.at(-1).includes('[-] '+unsupported.label+'  (not supported)'));
  assert.deepEqual(s.calls.map(({args})=>args),[GIT_ALLOWED[0]]);
});

test('unsupported row notice clears when the cursor moves away', async t => {
  const s = setup(t);
  const timeline = menuTerminal(s,[
    ...Array(descriptors.length-descriptors.indexOf(unsupported)).fill('\x1b[A'),'\r','\x1b[A','\x1b[B','\x1b',
  ]);
  s.io.setInterval = () => s.controller.abort();
  assert.equal(await runWatch([],s.io),0);
  const screens = watchMenuScreens(timeline);
  const message = unsupported.label+' is not supported by arc watch.';
  const shown = screens.findIndex(frame => frame.includes(message));
  assert.ok(shown >= 0);
  assert.ok(screens.length >= shown+3);
  assert.ok(screens.slice(shown+1).every(frame => !frame.includes(message)));
});

test('menu cancel restores terminal and never starts watcher', async t => {
  for (const [keys,code] of [[['\x1b[B','\r'],0],[['\x1b'],0],[['eof'],0],[['\x03'],130]]) {
    const s = setup(t);
    const timeline = menuTerminal(s,keys);
    s.io.setInterval = () => s.controller.abort();
    assert.equal(await runWatch([],s.io),code);
    assert.deepEqual(s.io.input.rawModes,[true,false]);
    assert.ok(timeline.some(frame => typeof frame==='string' && frame.includes('\x1b[?1049l')));
    assert.deepEqual(s.calls.map(({args})=>args),[GIT_ALLOWED[0]]);
  }
});

test('menu dispose precedes watch raw mode and first output', async t => {
  const k = descriptors.length-descriptors.findIndex(d => d.id==='codex');
  for (const [keys,expected] of [
    [['\r'],['local claude','local codex']],
    [[...Array(k).fill('\x1b[A'),'\r',...Array(k).fill('\x1b[B'),'\r'],['local claude']],
  ]) {
    const s = setup(t);
    pickerRepo(s);
    const timeline = menuTerminal(s,['\r',...keys]);
    s.write('local',s.cwd,[msg('local codex')]);
    s.write('foreign',s.h.root,[msg('foreign codex')]);
    s.h.writeClaude('repo','local-claude',[
      {type:'user',cwd:s.cwd,sessionId:'local-claude',timestamp:iso(TIME),message:{content:'local claude'}},
    ],{mtime:TIME});
    s.io.setInterval = () => {s.controller.abort();return 17;};
    assert.equal(await runWatch([],s.io),0);
    const watchRaw = timeline.lastIndexOf(true);
    const leftMenu = timeline.slice(0,watchRaw).findLastIndex(frame => typeof frame==='string' && frame.includes('\x1b[?1049l'));
    const restored = timeline.lastIndexOf(false,leftMenu);
    const firstWatch = timeline.findIndex(frame => typeof frame==='string' && frame.includes('arc watch '));
    assert.ok(restored>=0 && restored<leftMenu && leftMenu<watchRaw && watchRaw<firstWatch);
    const output = timeline.slice(firstWatch).filter(text => typeof text === 'string' && !text.startsWith(watchFrameStart)).map(strip).join('');
    assert.deepEqual([...output.matchAll(/local (?:claude|codex)$/gm)].map(match => match[0]).sort(),expected);
    assert.doesNotMatch(output,/foreign codex/);
  }
});

test('empty selection is rejected with a notice', async t => {
  const s = setup(t);
  const keys = [];
  for (const descriptor of descriptors.toReversed()) {
    keys.push('\x1b[A');
    if (descriptor.capabilities.watch.state === 'verified') keys.push('\r');
  }
  keys.push(...Array(descriptors.length).fill('\x1b[B'),'\r','\x1b[A','\x1b');
  const timeline = menuTerminal(s,keys);
  s.io.setInterval = () => s.controller.abort();
  assert.equal(await runWatch([],s.io),0);
  const screens = watchMenuScreens(timeline);
  const message = 'Select at least one platform to watch.';
  assert.ok(screens.at(-2)?.includes(message));
  for (const descriptor of supported(DEFAULT_PLATFORM_REGISTRY)) {
    assert.ok(screens.at(-2).includes('[ ] '+descriptor.label));
  }
  assert.ok(!screens.at(-1).includes(message));
  assert.deepEqual(s.calls.map(({args})=>args),[GIT_ALLOWED[0]]);
});

test('no supported platform leaves only Back', async t => {
  const s = setup(t);
  s.io.registry = {
    byDisplayOrder:()=>[{id:'zeta',label:'Zeta',capabilities:{watch:{state:'off'}}}],
    byAnchorOrder:()=>[],
  };
  const timeline = menuTerminal(s,['\r','\x1b']);
  s.io.setInterval = () => s.controller.abort();
  assert.equal(await runWatch([],s.io),0,s.error.text);
  const screens = watchMenuScreens(timeline);
  assert.ok(screens[0]?.includes('[-] Zeta  (not supported)'));
  assert.ok(screens[1]?.includes('Select at least one platform to watch.'));
  assert.deepEqual(s.calls.map(({args})=>args),[GIT_ALLOWED[0]]);
});

test('confirm returns checked ids in display order', async t => {
  const eta = {id:'eta',label:'Eta',capabilities:{watch:{state:'verified'}}};
  const beta = {id:'beta',label:'Beta',capabilities:{watch:{state:'verified'}}};
  const registry = {byDisplayOrder:()=>[eta,beta]};
  for (const [keys,expected] of [
    [['\x1b[A','\x1b[A','\r','\r','\x1b[B','\x1b[B','\r'],['eta','beta']],
    [['\x1b[A','\x1b[A','\r','\x1b[B','\x1b[B','\r'],['beta']],
  ]) {
    const s = setup(t);
    menuTerminal(s,keys);
    const actual = await chooseWatchPlatforms({input:s.io.input,output:s.output,env:s.io.env,signals:s.io.process,registry});
    assert.deepEqual(actual,expected);
  }
});

function pickerRepo(s, branches=[{root:s.cwd,branch:'main'}]) {
  branches = branches.map(branch=>({...branch,root:fs.realpathSync(branch.root)}));
  s.io.cwd = fs.realpathSync(s.io.cwd);
  const {root} = branches[0];
  const porcelain = branches.map(({root,branch})=>[
    'worktree '+root,'HEAD '+'a'.repeat(40),'branch refs/heads/'+branch,'','',
  ].join('\0')).join('');
  s.io.git = async (dir,args) => {
    s.calls.push({dir,args});
    if (args===GIT_ALLOWED[0]) return branches.toReversed().find(({root})=>dir===root||dir.startsWith(root+path.sep))?.root ?? null;
    if (args===GIT_ALLOWED[1]) return root+'/.git';
    if (args===GIT_ALLOWED[2]) return porcelain;
    if (args===GIT_ALLOWED[3]) return '';
    assert.fail('unexpected Git command');
  };
}

const pickerTitles = timeline => timeline
  .filter(frame=>typeof frame==='string' && frame.startsWith('\x1b[?2026h') && !frame.startsWith(watchFrameStart))
  .map(frame=>/Which (?:worktree|platforms) to watch\?/.exec(frame)?.[0]);

test('non-git directory skips the worktree menu', async t => {
  const s = setup(t);
  const timeline = menuTerminal(s,['\x1b']);
  assert.equal(await runWatch([],s.io),0);
  assert.deepEqual(pickerTitles(timeline),['Which platforms to watch?']);
});

test('single worktree still shows the worktree menu', async t => {
  const s = setup(t);
  pickerRepo(s);
  const timeline = menuTerminal(s,['\r','\x1b']);
  s.io.setInterval = () => s.controller.abort();
  assert.equal(await runWatch([],s.io),0);
  assert.deepEqual(pickerTitles(timeline),['Which worktree to watch?','Which platforms to watch?']);
  assert.equal(s.calls.filter(({args})=>args===GIT_ALLOWED[2]).length,1);
});

test('chosen worktree becomes the watch scope', async t => {
  const s = setup(t), outside = path.join(s.h.userHome,'outside');
  fs.mkdirSync(outside);
  pickerRepo(s,[{root:s.cwd,branch:'main'},{root:outside,branch:'topic'}]);
  const timeline = menuTerminal(s,['\x1b[B','\r','\r']);
  s.write('local',s.cwd,[msg('current history')]);
  s.write('outside',outside,[msg('outside history')]);
  s.advance(11*60*1000);
  const recent = TIME+11*60*1000;
  const recentFile = s.write('outside-new',outside,[{...msg('outside recent'),timestamp:iso(recent)}]);
  fs.utimesSync(recentFile,new Date(recent),new Date(recent));
  s.io.setInterval = () => {
    s.io.input.emit('data',Buffer.from('\x08'));
    s.controller.abort();
    return 17;
  };
  assert.equal(await runWatch([],s.io),0);
  assert.deepEqual(pickerTitles(timeline),['Which worktree to watch?','Which worktree to watch?','Which platforms to watch?']);
  assert.match(strip(s.output.text),/Scope.*~\/outside \(topic\)/);
  assert.match(strip(s.output.text),/outside recent/);
  assert.doesNotMatch(strip(s.output.text),/outside history/);
  assert.doesNotMatch(strip(s.output.text),/current history/);
});

test('platform menu follows the worktree menu', async t => {
  const s = setup(t), other = path.join(s.cwd,'nested');
  fs.mkdirSync(other);
  pickerRepo(s,[{root:s.cwd,branch:'main'},{root:other,branch:'other'}]);
  const timeline = menuTerminal(s,['\r','\x1b']);
  s.io.setInterval = () => s.controller.abort();
  assert.equal(await runWatch([],s.io),0);
  assert.deepEqual(pickerTitles(timeline),['Which worktree to watch?','Which platforms to watch?']);
  assert.match(strip(timeline.find(frame=>typeof frame==='string'&&frame.includes('Which worktree'))),/repo\/nested/);
});

test('worktree listing failure falls back to the current worktree', async t => {
  const s = setup(t);
  pickerRepo(s);
  const git = s.io.git;
  let lists = 0;
  s.io.git = async (dir,args) => {
    if (args!==GIT_ALLOWED[2]) return git(dir,args);
    lists++;
    return null;
  };
  const timeline = menuTerminal(s,['\r']);
  s.io.setInterval = () => {s.controller.abort();return 17;};
  assert.equal(await runWatch(['--json'],s.io),0);
  assert.deepEqual(pickerTitles(timeline),['Which platforms to watch?']);
  const header = s.output.text.split('\n').map(line=>line.slice(line.indexOf('{"v":')))
    .filter(line=>line.startsWith('{"v":')).map(JSON.parse).find(event=>event.text.startsWith('arc watch:'));
  assert.match(header.text,/\(1 worktrees\)/);
  assert.equal(lists,1);
});

test('a failed activity probe keeps the current Git worktree and its branch', async t => {
  const s = setup(t,{repoInHome:true}), nested = path.join(s.cwd,'nested');
  fs.mkdirSync(nested);
  pickerRepo(s,[{root:s.cwd,branch:'main'},{root:nested,branch:'feature'}]);
  s.write('current',s.cwd,[msg('current worktree history')]);
  s.write('nested',nested,[msg('nested worktree history')]);
  const readdir = fsp.readdir;
  let failures = 0;
  t.mock.method(fsp,'readdir',async (dir,...args)=>{
    if (!failures && String(dir).startsWith(path.join(s.h.codexHome,'sessions')+path.sep)) {
      failures++;
      throw Object.assign(Error('probe could not read sessions'),{code:'EIO'});
    }
    return readdir(dir,...args);
  });
  const timeline = menuTerminal(s,['\r']);
  s.io.setInterval = () => {s.controller.abort();return 17;};
  assert.equal(await runWatch([],s.io),0,s.error.text);
  assert.equal(failures,1);
  assert.deepEqual(pickerTitles(timeline),['Which platforms to watch?']);
  assert.match(strip(s.output.text),/Scope[^\n]+\/repo *(?:│\n│ *)?\(main\)/);
  assert.match(strip(s.output.text),/current worktree history/);
  assert.doesNotMatch(strip(s.output.text),/nested worktree history/);
});

for (const [selection,keys,other] of [
  ['main',['\r','\r'],'nested'],
  ['nested',['\x1b[B','\r','\r'],'main'],
]) {
  test(`selecting ${selection} keeps startup history in its worktree`, async t => {
    const s = setup(t), nested = path.join(s.cwd,'nested');
    fs.mkdirSync(nested);
    pickerRepo(s,[{root:s.cwd,branch:'main'},{root:nested,branch:'feature'}]);
    const recent = TIME+11*60*1000;
    s.advance(recent-TIME);
    for (const [name,dir] of [['main',s.cwd],['nested',nested]]) {
      s.write(name+'-old',dir,[msg(name+' old history')]);
      const file = s.write(name+'-recent',dir,[{...msg(name+' recent history'),timestamp:iso(recent)}]);
      fs.utimesSync(file,new Date(recent),new Date(recent));
    }
    const timeline = menuTerminal(s,keys);
    s.io.setInterval = () => {
      s.controller.abort();
      return 17;
    };
    assert.equal(await runWatch([],s.io),0,s.error.text);
    assert.deepEqual([...new Set(pickerTitles(timeline))],['Which worktree to watch?','Which platforms to watch?']);
    const startup = strip(s.output.text);
    assert.ok(startup.includes(selection+' recent history'));
    assert.ok(!startup.includes('old history'));
    assert.ok(!startup.includes(other+' recent history'));
  });
}

test('worktree menu exit and EOF return 0 and interrupt returns 130', async t => {
  for(const [key,code] of [['\x1b',0],['eof',0],['\x03',130]]){
    const s = setup(t);
    pickerRepo(s);
    const timeline = menuTerminal(s,[key]);
    assert.equal(await runWatch([],s.io),code);
    assert.deepEqual(pickerTitles(timeline),['Which worktree to watch?']);
    assert.deepEqual(s.io.input.rawModes,[true,false]);
  }
});
