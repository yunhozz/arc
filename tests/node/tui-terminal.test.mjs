import test from 'node:test';import assert from 'node:assert/strict';
import {makeTerminal} from './helpers/tui-terminal.mjs';
import {createTuiInterface} from '../../lib/tui/interface.mjs';
const api=await import('../../lib/tui/terminal.mjs').catch(()=>({}));
function session(t,options){assert.equal(typeof api.createTerminalSession,'function');const io=makeTerminal(options),session=api.createTerminalSession({...io,env:options?.env??{COLORTERM:'truecolor'}});t.after(()=>session.dispose());return{...io,session};}
function screenModel(bytes,height){
 const rows=Array(height).fill('');let row=0;
 for(const [token,count,direction] of bytes.matchAll(/\x1b\[(?:(\d*)([AB])|[0-?]*[ -/]*[@-~])|\r|\n|[^\x1b\r\n]+/g)){
  if(direction==='A')row=Math.max(0,row-Number(count||1));
  else if(direction==='B')row=Math.min(height-1,row+Number(count||1));
  else if(token==='\x1b[2K')rows[row]='';
  else if(token==='\n'){
   row++;
   if(row===height){rows.shift();rows.push('');row--;}
  }else if(token!=='\r'&&(!token.startsWith('\x1b[')||token.endsWith('m')))rows[row]+=token;
 }
 return rows;
}
test('alternate screen starts before cursor hiding and bracketed paste',t=>{
 const io=session(t,{env:{}});assert.equal(io.text(),'\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l\x1b[?2004h\x1b[?1000h\x1b[?1003h\x1b[?1006h');
});
test('dispose restores the alternate screen exactly once without a trailing newline',t=>{
 const io=session(t,{env:{}}),before=io.text();io.session.dispose();
 assert.equal(io.text().slice(before.length),'\x1b[0m\x1b[?2004l\x1b[?1003l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');assert.equal(io.signals.listenerCount('exit'),0);
 const restored=io.text();io.session.dispose();assert.equal(io.text(),restored);
});
test('TERM=dumb skips alternate screen on start and dispose',t=>{
 const io=session(t,{env:{TERM:'dumb'}});assert.equal(io.text(),'\x1b[?25l\x1b[?2004h');
 const before=io.text();io.session.dispose();assert.equal(io.text().slice(before.length),'\x1b[0m\x1b[?2004l\x1b[?25h');assert.doesNotMatch(io.text(),/1049/);
});
test('TERM=dumb dispose adds one newline only after a full-height frame',t=>{
 for(const [count,newline] of [[5,''],[23,'\n']]){
  const io=session(t,{rows:24,env:{TERM:'dumb'}});
  const frame=io.session.render({title:'Menu',rows:Array(count).fill('Choice'),compactFooter:true});
  assert.equal(frame.text.split('\n').length,count+1);
  const before=io.text().length;
  io.session.dispose();io.session.dispose();
  assert.equal(io.text().slice(before),'\x1b[0m\x1b[?2004l\x1b[?25h'+newline);
 }
});
for(const [term,kind] of [['xterm','A'],['dumb','M']])test('reports terminal entry and restore in order for TERM='+term,t=>{
 const io=makeTerminal(),timeline=[];
 const write=io.output.write.bind(io.output);
 io.output.write=chunk=>{timeline.push(chunk);return write(chunk);};
 const terminal=api.createTerminalSession({...io,env:{TERM:term},reportState:state=>timeline.push(state)});
 t.after(()=>terminal.dispose());
 const entered=io.text();
 terminal.dispose();
 const restored=io.text().slice(entered.length);
 terminal.dispose();
 assert.deepEqual(timeline,[kind,entered,restored,'R']);
});
test('exit listener restores synchronously and is removed',t=>{
 const io=session(t,{env:{}});assert.equal(io.signals.listenerCount('exit'),1);
 const before=io.text();io.signals.emit('exit');assert.equal(io.text().slice(before.length),'\x1b[0m\x1b[?2004l\x1b[?1003l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');
 assert.equal(io.signals.listenerCount('exit'),0);assert.equal(io.input.isRaw,false);
 const restored=io.text();io.signals.emit('exit');io.session.dispose();assert.equal(io.text(),restored);
});
for(const [env,want] of [[{},true],[{TERM:'dumb'},false],[{NO_COLOR:''},false]])test('motion follows frameMs and color '+JSON.stringify(env),t=>{
 assert.equal(session(t,{env}).session.motion,want);
});
test('split-byte arrows, enter, back and EOF normalize in input order',async t=>{
 const io=session(t),events=[];for(const chunks of [['\x1b','[','B'],['\r'],['\x7f'],['\x04']]){for(const chunk of chunks)io.send(chunk);events.push(await io.session.nextEvent());}
 assert.deepEqual(events.map(event=>event.name),['down','enter','backspace','eof']);assert.ok(events.every(event=>Number.isInteger(event.sequence)));
});
test('UTF-8 and bracketed paste stay text, including pasted confirmation characters',async t=>{
 const io=session(t);const bytes=Buffer.from('€');io.send(bytes.subarray(0,1));io.send(bytes.subarray(1));assert.deepEqual((await io.session.nextEvent()).text,'€');
 for(const part of ['\x1b[20','0~yes\r','\x1b[B','\x1b[201~'])io.send(part);
 const event=await io.session.nextEvent();assert.equal(event.name,'paste');assert.equal(event.text,'yes\r\x1b[B');
});
test('busy input and queued enter never reach the next selection screen',async t=>{
 const io=session(t);io.send('\r\r');assert.equal((await io.session.nextEvent()).name,'enter');io.session.setBusy(true);io.send('\r');io.session.setBusy(false);
 io.session.render({title:'Configure',rows:['Apply'],selected:0});io.send('\x1b[B');assert.equal((await io.session.nextEvent()).name,'down');
});
test('hidden menu selection blocks Enter and resize recalculates visibility',async t=>{
 const io=session(t,{rows:3});const screen={title:'Configure',rows:['Run mode','Language','Apply'],selected:2};io.session.render(screen);io.send('\r');assert.equal((await io.session.nextEvent()).name,'blocked');
 io.resize(80,24);assert.equal((await io.session.nextEvent()).name,'resize');io.send('\r');assert.equal((await io.session.nextEvent()).name,'enter');
 io.resize(80,2);assert.equal((await io.session.nextEvent()).name,'resize');io.send('\r');assert.equal((await io.session.nextEvent()).name,'blocked');
});
test('text selections and page navigation refresh the Enter gate on every screen',async t=>{
 const io=session(t,{rows:4});
 io.session.render({title:'Maximum total subagents',mode:'text',rows:['100','Apply','Back'],selected:1});io.send('\r');assert.equal((await io.session.nextEvent()).name,'blocked');
 io.resize(80,24);assert.equal((await io.session.nextEvent()).name,'resize');
 for(const selected of [1,2]){io.session.render({title:'Maximum total subagents',mode:'text',rows:['100','Apply','Back'],selected});io.send('\r');assert.equal((await io.session.nextEvent()).name,'enter');}
 io.session.render({title:'Result',mode:'page',rows:['Installed']});io.send('\r');assert.equal((await io.session.nextEvent()).name,'enter');
 io.resize(80,3);assert.equal((await io.session.nextEvent()).name,'resize');io.send('\r');assert.equal((await io.session.nextEvent()).name,'enter');
 io.session.render({title:'Configure',rows:['Apply'],selected:0});io.send('\r');assert.equal((await io.session.nextEvent()).name,'blocked');
});
for(const ending of ['end','close','SIGINT','SIGTERM','error','render-error','dispose'])test('restores raw mode, flow and owned listeners on '+ending,async t=>{
 assert.equal(typeof api.createTerminalSession,'function');const io=makeTerminal({raw:true});const existing=()=>{};io.input.on('data',existing);io.input.pause();
 const before=io.input.listeners('data'),session=api.createTerminalSession({...io,env:{TERM:'xterm'}});t.after(()=>session.dispose());
 if(ending==='SIGINT'||ending==='SIGTERM')io.signals.emit(ending);else if(ending==='error')io.input.emit('error',new Error('read failed'));else if(ending==='render-error')assert.throws(()=>session.render({get title(){throw Error('render failed');}}),/render failed/);else if(ending==='dispose')session.dispose();else io.input.emit(ending);
 assert.equal(io.text().split('\x1b[?1003l').length-1,1);
 session.dispose();session.dispose();assert.equal(io.text().split('\x1b[?1003l').length-1,1);assert.equal(io.input.isRaw,true);assert.equal(io.input.readableFlowing,false);assert.deepEqual(io.input.listeners('data'),before);assert.equal(io.signals.listenerCount('SIGINT'),0);assert.equal(io.signals.listenerCount('SIGTERM'),0);assert.equal(io.output.listenerCount('resize'),0);assert.match(io.text(),/\x1b\[\?25h/);
});
test('lone escape means back and dispose cancels its pending timer',async t=>{
 const io=session(t);io.send('\x1b');assert.equal((await io.session.nextEvent()).name,'escape');io.send('\x1b');io.session.dispose();assert.equal((await io.session.nextEvent()).name,'eof');
});
test('split CRLF is one enter, preventing a second unintended confirmation',async t=>{
 const io=session(t);io.send('\r');io.send('\n');io.send('x');assert.equal((await io.session.nextEvent()).name,'enter');assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'x',sequence:3});
});
test('output failure during display restores terminal before propagating the error',t=>{
 const io=session(t);const write=io.output.write.bind(io.output);let failed=false;
 io.output.write=chunk=>{if(!failed&&String(chunk).includes('Configure')){failed=true;throw Error('output failed');}return write(chunk);};
 assert.throws(()=>io.session.render({title:'Configure',rows:['Apply'],selected:0}),/output failed/);assert.equal(io.input.isRaw,false);assert.equal(io.input.listenerCount('data'),0);assert.match(io.text(),/\x1b\[\?25h/);
});
test('output error events settle waiting readers and restore raw mode',async t=>{
 const io=session(t);const pending=io.session.nextEvent(),error=Error('write failed');io.output.emit('error',error);
 const event=await pending;assert.equal(event.name,'error');assert.equal(event.error,error);assert.equal(io.input.isRaw,false);assert.equal(io.output.listenerCount('resize'),0);
});
test('dispose clears the owned escape timer immediately',t=>{
 const activeTimers=new Set(),realSetTimeout=globalThis.setTimeout,realClearTimeout=globalThis.clearTimeout;
 t.mock.method(globalThis,'setTimeout',(callback,delay)=>{const timer=realSetTimeout(()=>{activeTimers.delete(timer);callback();},delay);activeTimers.add(timer);return timer;});
 t.mock.method(globalThis,'clearTimeout',timer=>{activeTimers.delete(timer);return realClearTimeout(timer);});
 const io=session(t);io.send('\x1b');assert.equal(activeTimers.size,1);io.session.dispose();assert.equal(activeTimers.size,0);
});

for(const chunks of [['\r\x04'],['\r','\x04']])test('EOF discards unread confirmation input '+JSON.stringify(chunks),async t=>{
 const io=session(t);for(const chunk of chunks)io.send(chunk);
 assert.equal((await io.session.nextEvent()).name,'eof');assert.equal((await io.session.nextEvent()).name,'eof');
});
test('pending reader receives EOF instead of Enter from the same shutdown chunk',async t=>{
 const io=session(t),pending=io.session.nextEvent();io.send('\r\x04');assert.equal((await pending).name,'eof');assert.equal((await io.session.nextEvent()).name,'eof');
});
test('EOF retains already consumed event order and discards later queued Enter',async t=>{
 const io=session(t);io.send('\x1b[B');assert.equal((await io.session.nextEvent()).name,'down');io.send('\r');assert.equal((await io.session.nextEvent()).name,'enter');io.send('\r');io.send('\x04');assert.equal((await io.session.nextEvent()).name,'eof');
});

test('escape and backspace have distinct events',async t=>{const io=session(t);for(const [bytes,want] of [['\x1b','escape'],['\x7f','backspace'],['\b','backspace']]){io.send(bytes);assert.equal((await io.session.nextEvent()).name,want);}});

test('viewport follows resize while screen data remains escaped',async t=>{
 const io=session(t);assert.deepEqual(io.session.viewport(),{columns:80,rows:24});io.session.render({wordmark:true,rows:['Update\x1b[2J']});assert.match(io.text(),/Update\\x1b\[2J/);io.resize(100,30);assert.equal((await io.session.nextEvent()).name,'resize');assert.deepEqual(io.session.viewport(),{columns:100,rows:30});
});
test('truecolor emits run colors and resets after each run',t=>{
 const io=session(t);io.session.render({wordmark:true,rows:['Configure','Update'],selected:0});assert.ok(io.text().includes('\x1b[0;1;38;2;236;253;245;48;2;6;95;70m> Configure'));assert.ok(io.text().includes('\x1b[2K  Update\n'));
 assert.equal(api.formatLine('a b',{runs:[{from:0,to:1,role:'logo',fg:[1,2,3]},{from:2,to:3,role:'shadow',fg:[4,5,6]}]},'truecolor'),'\x1b[0;38;2;1;2;3ma\x1b[0m \x1b[0;38;2;4;5;6mb\x1b[0m');
});
test('selected label, hint segments and titles stay contiguous',t=>{
 const io=session(t);io.session.render({title:'Status',rows:['Upgrade','Back'],selected:0});for(const value of ['> Upgrade','Esc Home','Status'])assert.ok(io.text().includes(value));
});
test('256-color terminals use 38;5 indexes',t=>{
 const io=session(t,{env:{TERM:'xterm-256color'}});io.session.render({wordmark:true});assert.match(io.text(),/\x1b\[0;[0-9;]*38;5;\d+m█/);assert.doesNotMatch(io.text(),/38;2/);
 assert.equal(api.formatLine('x',{runs:[{from:0,to:1,role:'selected',fg:[236,253,245],bg:[6,95,70],bold:true}]},'256'),'\x1b[0;1;38;5;231;48;5;29mx\x1b[0m');
});
test('basic terminals keep bright green logo',t=>{
 const io=session(t,{env:{TERM:'xterm'}});io.session.render({wordmark:true});assert.ok(io.text().includes('\x1b[0;92m█'));assert.doesNotMatch(io.text(),/38;[25]/);
});
test('hover runs use the hover background per color depth',()=>{
 const hover={from:0,to:3,role:'hover',hover:true};
 for(const [depth,expected] of [
  ['truecolor','\x1b[0;48;2;24;40;34mabc\x1b[0m'],
  ['256','\x1b[0;48;5;236mabc\x1b[0m'],
  ['16','\x1b[0;100mabc\x1b[0m'],
  ['none','abc'],
 ])assert.equal(api.formatLine('abc',{runs:[hover]},depth),expected,depth);
 const action={...hover,role:'actionConfirm',fg:[1,2,3],bg:[9,70,53]};
 assert.equal(api.formatLine('abc',{runs:[action]},'truecolor'),'\x1b[0;38;2;1;2;3;48;2;24;40;34mabc\x1b[0m');
 assert.equal(api.formatLine('abc',{runs:[action]},'16'),'\x1b[0;1;32;100mabc\x1b[0m');
 assert.equal(api.formatLine('abc',{runs:[{...hover,role:'dim'}]},'16'),'\x1b[0;100m\x1b[2mabc\x1b[0m');
});
test('256-color hover stays distinct from selected padding',()=>{
 const padding={from:0,to:1,role:'selectedPad',bg:[9,70,53]};
 const hover={from:1,to:2,role:'hover',hover:true};
 assert.equal(api.formatLine(' x',{runs:[padding,hover]},'256'),'\x1b[0;48;5;23m \x1b[0;48;5;236mx\x1b[0m');
});
for(const env of [{COLORTERM:'truecolor',NO_COLOR:''},{TERM:'dumb',TERM_PROGRAM:'cmux'}])test('color disable emits no SGR on any styled screen '+JSON.stringify(env),t=>{
 const io=session(t,{env});for(const screen of [{wordmark:true,rows:['Configure'],selected:0},{title:'Status',rows:['Upgrade'],selected:0},{title:'Working',mode:'busy',rows:['Running']}])io.session.render(screen);assert.doesNotMatch(io.text(),/\x1b\[[0-9;]*m/);
});
for(const name of ['ghostty','cmux'])test(name+' explicit identity enables RGB on all filled logo cells only',t=>{
 const io=session(t,{env:{TERM_PROGRAM:name,TERM:'xterm-256color'}});io.session.render({wordmark:true});const heading=io.text().split('\n').slice(0,6).join('\n');assert.equal([...heading.matchAll(/\x1b\[0;38;2;[0-9;]+m█/g)].length,[...heading].filter(character=>character==='█').length);assert.doesNotMatch(heading,/\x1b\[0;38;2;[0-9;]+m /);assert.ok(heading.includes('\x1b[0;38;2;170;243;211m█'));
});
test('reported color depth selects 256 or truecolor',t=>{
 for(const [depth,pattern] of [[8,/38;5;/],[24,/38;2;/]]){const io=makeTerminal();io.output.getColorDepth=()=>depth;const terminal=api.createTerminalSession({...io,env:{TERM:'xterm'}});t.after(()=>terminal.dispose());terminal.render({wordmark:true});assert.match(io.text(),pattern);}
});
test('toAnsi256 maps the cube',()=>{assert.equal(api.toAnsi256([0,0,0]),16);assert.equal(api.toAnsi256([255,255,255]),231);assert.equal(api.toAnsi256([16,185,129]),43);});
test('BASIC maps action roles',()=>{
 for(const [role,fg,bold,basic,index]of [['actionConfirm',[52,211,153],true,'1;32',79],['actionCancel',[150,170,160],false,'2',145],['actionDanger',[248,113,113],false,'31',210]]){
  const style={runs:[{from:2,to:6,role,fg,bold}]};
  assert.equal(api.formatLine('  Save',style,'16'),'  \x1b[0;'+basic+'mSave\x1b[0m');
  assert.equal(api.formatLine('  Save',style,'256'),'  \x1b[0;'+(bold?'1;':'')+'38;5;'+index+'mSave\x1b[0m');
 }
});
test('formatLine uses the Codex strong code and RGB color at the corresponding depths',()=>{
 const style={runs:[{from:0,to:1,role:'accentCodexStrong',fg:[94,196,214],bold:true}]};
 assert.equal(api.formatLine('ab',style,'16'),'\x1b[0;1;96ma\x1b[0mb');
 assert.equal(api.formatLine('ab',style,'256'),'\x1b[0;1;38;5;116ma\x1b[0mb');
 assert.equal(api.formatLine('ab',style,'truecolor'),'\x1b[0;1;38;2;94;196;214ma\x1b[0mb');
 assert.equal(api.formatLine('ab',style,'none'),'ab');
});
test('formatLine uses the platform strong code for flowTail2 in 16 colors',()=>{
 const run={from:0,to:1,role:'flowTail2',fg:[94,196,214],code16Role:'accentClaudeStrong'};
 assert.equal(api.formatLine('ab',{runs:[run]},'16'),'\x1b[0;1;91ma\x1b[0mb');
 assert.equal(api.formatLine('ab',{runs:[{...run,code16Role:undefined}]},'16'),'\x1b[0;97ma\x1b[0mb');
 assert.equal(api.formatLine('ab',{runs:[run]},'truecolor'),'\x1b[0;38;2;94;196;214ma\x1b[0mb');
 assert.equal(api.formatLine('ab',{runs:[run]},'none'),'ab');
});
test('menu supplies session motion to renderBody and forwards its row spans',async()=>{
 const rowSpans=[[{from:0,to:1,role:'accentCodex'}]];
 let motion,screen;
 const ui=createTuiInterface({
  motion:true,
  viewport:()=>({columns:80,rows:24}),
  render(value){screen=value;return{selectionEnabled:true};},
  nextEvent:async()=>({name:'enter'}),
 });
 assert.equal(await ui.menu('T',['ab'],{renderBody(context){motion=context.motion;return{rows:['ab'],rowSpans};}}),0);
 assert.equal(motion,true);
 assert.equal(screen.rowSpans,rowSpans);
});
test('formatLine clamps colors and ignores unknown roles',()=>{
 assert.equal(api.formatLine('ab',{line:0,runs:[{from:0,to:1,role:'logo',fg:[300,-5,12.6]},{from:1,to:2,role:'bogus',fg:[1,2,3]}]},'truecolor'),'\x1b[0;38;2;255;0;13ma\x1b[0mb');
 assert.equal(api.formatLine('😀x',{runs:[{from:0,to:1,role:'logo',fg:[1,2,3]}]},'truecolor'),'\x1b[0;38;2;1;2;3m😀\x1b[0mx');assert.equal(api.formatLine('plain',{runs:[{from:0,to:5,role:'title',bold:true}]},'none'),'plain');
});

test('status tones vanish without color',t=>{
 const screen={wordmark:true,rows:['Claude: Available / Codex: Not Available','Codex: Unauthorized','Codex: Incomplete'],rowTones:['status','status','status']};
 for(const env of [{NO_COLOR:'',COLORTERM:'truecolor'},{TERM:'dumb'}]){const io=session(t,{env});io.session.render(screen);assert.doesNotMatch(io.text(),/\x1b\[[0-9;]*m/);assert.match(io.text(),/Claude: Available \/ Codex: Not Available/);}
 const basic=session(t,{env:{TERM:'xterm'}});basic.session.render(screen);assert.ok(basic.text().includes('\x1b[0;32mAvailable'));assert.ok(basic.text().includes('\x1b[0;2mNot Available'));assert.ok(basic.text().includes('\x1b[0;31mUnauthorized'));assert.ok(basic.text().includes('\x1b[0;33mIncomplete'));
});

test('repaint keeps a pending lone Escape and split arrows',async t=>{
 const io=session(t),screen={title:'Configure',rows:['Back'],selected:0};io.session.render(screen);
 io.send('\x1b');io.session.repaint(screen);assert.equal((await io.session.nextEvent()).name,'escape');
 io.send('\x1b[');io.session.repaint(screen);io.send('B');assert.equal((await io.session.nextEvent()).name,'down');
 io.send('x');io.session.repaint(screen);assert.equal((await io.session.nextEvent()).text,'x');
});
test('NO_COLOR emits no SGR for flow spans and skips an identical repaint',t=>{
 const io=session(t,{env:{TERM:'xterm',NO_COLOR:''}});
 const screen={title:'Configure',rows:['┼━'],rowSpans:[[
  {from:0,to:1,role:'flowHead',fg:[207,237,243],bold:true},
  {from:1,to:2,role:'flowTail2',fg:[118,205,220],code16Role:'accentCodexStrong'},
 ]],showSelection:false};
 io.session.render(screen);
 const first=io.text();
 assert.match(first,/┼━/);
 assert.doesNotMatch(first,/\x1b\[[0-9;]*m/);
 io.session.repaint(screen);
 assert.equal(io.text(),first);
});
test('repaint skips identical frames and resize forces a redraw',t=>{
 const io=session(t),screen={wordmark:true,rows:['Exit'],selected:0};io.session.render(screen);const first=io.text().length;
 io.session.repaint(screen);assert.equal(io.text().length,first);io.session.repaint({...screen,frame:9});assert.ok(io.text().length>first);
 const animated=io.text().length;io.resize(100,30);assert.ok(io.text().length>animated);const resized=io.text().length;
 io.session.repaint({...screen,frame:9});assert.equal(io.text().length,resized);
});
test('frames are wrapped in synchronized output',t=>{
 const io=session(t),writes=[],write=io.output.write.bind(io.output);io.output.write=chunk=>{writes.push(String(chunk));return write(chunk);};
 io.session.render({title:'Configure',rows:['Back'],selected:0});assert.equal(writes.length,1);assert.match(writes[0],/^\x1b\[\?2026h[\s\S]*\x1b\[2K[\s\S]*\x1b\[\?2026l$/);
});
const compactMenu=rows=>({title:'Menu',rows,compactFooter:true});
const choices=count=>Array.from({length:count},(_,index)=>'Choice '+index);

test('a repaint that changes one line writes only that line',t=>{
 for(const env of [{NO_COLOR:''},{TERM:'dumb'}]){
  const io=session(t,{env});io.session.render(compactMenu(['One','Two','Three']));
  const before=io.text().length;
  io.session.repaint(compactMenu(['One','Twx','Three']));
  assert.equal(io.text().slice(before),'\x1b[?2026h\x1b[2A\r\x1b[2K  Twx\n\x1b[1B\x1b[?2026l',JSON.stringify(env));
 }
});
test('non-adjacent changes skip unchanged lines and omit a zero move',t=>{
 const io=session(t,{env:{NO_COLOR:''}});io.session.render(compactMenu(['One','Two','Three']));
 io.session.repaint(compactMenu(['One','Twx','Three']));
 const before=io.text().length;
 io.session.repaint(compactMenu(['Onx','Twx','Threx']));
 assert.equal(io.text().slice(before),'\x1b[?2026h\x1b[3A\r\x1b[2K  Onx\n\x1b[1B\x1b[2K  Threx\n\x1b[?2026l');
});
test('a repaint with no changed line writes nothing',t=>{
 const io=session(t,{env:{NO_COLOR:''}}),changed=compactMenu(['One','Twx','Three']);
 io.session.render(compactMenu(['One','Two','Three']));io.session.repaint(changed);
 const before=io.text();io.session.repaint(changed);
 assert.equal(io.text(),before);
});
test('full redraw fallbacks',t=>{
 const initial=compactMenu(['One','Two','Three']),changed=compactMenu(['One','Twx','Three']);
 const initialRows=['Menu','  One','  Two','  Three'],changedRows=['Menu','  One','  Twx','  Three'];
 const scenarios=[
  ['render',[initial],io=>io.session.render(changed),4,changedRows],
  ['first repaint',[],io=>io.session.repaint(initial),0,initialRows],
  ['resize',[initial],io=>io.resize(80,24),4,initialRows],
  ['line count change',[initial],io=>io.session.repaint(compactMenu(['One','Two','Three','Four'])),4,[...initialRows,'  Four']],
 ];
 for(const [name,prior,draw,lastLines,rows] of scenarios){
  const io=session(t,{rows:24,env:{NO_COLOR:''}});
  for(const screen of prior)io.session.render(screen);
  const before=io.text().length;draw(io);
  const prefix='\x1b[?2026h'+(lastLines?`\x1b[${lastLines}A\r`:'')+rows.map(row=>'\x1b[2K'+row+'\n').join('');
  const output=io.text().slice(before);
  assert.ok(output.startsWith(prefix),`${name}: ${JSON.stringify(output)}`);
 }
});
for(const scenario of ['first draw','repaint','full to short','short to full','resize'])test(`fits the terminal without scrolling on ${scenario}`,t=>{
 const io=session(t,{rows:scenario==='resize'?25:24,env:{NO_COLOR:''}});
 const full=compactMenu(choices(23)),short=compactMenu(choices(9));
 let expected=full,bytes;
 if(scenario==='first draw')io.session.render(full);
 if(scenario==='repaint'){
  io.session.render(full);
  expected={...full,title:'Updated',rows:[...full.rows.slice(0,-1),'Last']};
  const before=io.text().length;
  io.session.repaint(expected);
  assert.equal(io.text().slice(before),'\x1b[?2026h\x1b[23A\r\x1b[2KUpdated\n\x1b[22B\x1b[2K  Last\r\x1b[?2026l');
  const repainted=io.text();io.session.repaint(expected);assert.equal(io.text(),repainted);
 }
 if(scenario==='full to short'){
  io.session.render(full);io.session.render(short);expected=short;
  const before=io.text().length;
  expected={...short,title:'Updated'};io.session.repaint(expected);
  assert.equal(io.text().slice(before),'\x1b[?2026h\x1b[10A\r\x1b[2KUpdated\n\x1b[9B\x1b[?2026l');
 }
 if(scenario==='short to full'){io.session.render(short);io.session.render(full);}
 if(scenario==='resize'){
  io.session.render(full);const before=io.text().length;
  io.resize(60,24);
  bytes='\x1b[23B'+io.text().slice(before);
 }
 const visible=[expected.title,...expected.rows.map(row=>'  '+row)];
 assert.deepEqual(screenModel(bytes??io.text(),24),[...visible,...Array(24-visible.length).fill('')]);
});
test('changed-line repaint keeps originRow and rowAt',t=>{
 const options={env:{NO_COLOR:''}},io=session(t,options),fresh=session(t,options);
 const changed=compactMenu(['One','Twx','Three']);
 const coordinates=({text,rowAt,originRow,selectionEnabled})=>({text,rowAt,originRow,selectionEnabled});
 io.session.render(compactMenu(['One','Two','Three']));
 const result=coordinates(io.session.repaint(changed));
 assert.deepEqual(result,coordinates(fresh.session.render(changed)));
 assert.equal(result.originRow,0);
});
test('changed-line repaints leave the same screen as full redraws',t=>{
 const options={rows:24,env:{COLORTERM:'truecolor'}},full=session(t,options),partial=session(t,options);
 const home={wordmark:true,rows:['Setup','Exit'],selected:0};
 const screens=[
  ...Array.from({length:13},(_,frame)=>({...home,frame,hover:frame%2?{row:9}:undefined})),
  compactMenu(['One','Two','Three']),compactMenu(['One','Twx','Three']),compactMenu(['Onx','Twx','Threx']),
  compactMenu(['Onx','Twx','Threx','Four']),compactMenu(choices(23)),compactMenu(choices(9)),compactMenu(['New',...choices(9).slice(1)]),
 ];
 for(const [index,screen] of screens.entries()){
  full.session.render(screen);
  if(index===0)partial.session.render(screen);else partial.session.repaint(screen);
  assert.deepEqual(screenModel(partial.text(),24),screenModel(full.text(),24),`frame ${index}`);
 }
});
test('frameMs is 80 unless TERM is dumb',t=>{for(const [env,want] of [[{},80],[{TERM:'dumb'},0],[{NO_COLOR:''},80]])assert.equal(session(t,{env}).session.frameMs,want);});
test('repaint after dispose is a no-op',t=>{const io=session(t);io.session.dispose();const before=io.text();assert.deepEqual(io.session.repaint({title:'Closed'}),{selectionEnabled:false,text:''});assert.equal(io.text(),before);});

test('basic and 256-color formatting merges adjacent runs with identical SGR',()=>{
 for(const [depth,colors,params] of [['16',[[1,2,3],[240,250,245]],'92'],['256',[[1,2,3],[10,12,15]],'38;5;16'],['truecolor',[[1,2,3],[1,2,3]],'38;2;1;2;3']]){
  const runs=colors.map((fg,index)=>({from:index,to:index+1,role:index?'sparkle':'logo',fg}));
  assert.equal(api.formatLine('ab',{runs},depth),'\x1b[0;'+params+'mab\x1b[0m');
  assert.equal(api.formatLine('a b',{runs:[runs[0],{...runs[1],from:2,to:3}]},depth),'\x1b[0;'+params+'ma\x1b[0m \x1b[0;'+params+'mb\x1b[0m');
 }
});
test('basic home frames stay identical throughout shimmer',async t=>{
 const{renderScreen}=await import('../../lib/tui/render.mjs'),home={wordmark:true,rows:['Exit'],selected:0};
 const formatted=frame=>{const result=renderScreen({...home,frame});return result.text.split('\n').map((line,index)=>api.formatLine(line,result.styles.find(style=>style.line===index),'16')).join('\n');};
 assert.equal(formatted(9),formatted(0));
 const io=session(t,{env:{TERM:'xterm'}});io.session.render(home);const before=Buffer.byteLength(io.text());for(let frame=1;frame<=36;frame++)io.session.repaint({...home,frame});assert.equal(Buffer.byteLength(io.text())-before,0);
});

test('formatLine emits dim only in color modes and keeps existing attributes',()=>{
 const line='row';
 const base={from:0,to:3,role:'selected',fg:[255,0,0],bg:[0,0,0],bold:true};
 for(const [depth,want] of [
  ['16','\x1b[0;42;30mrow\x1b[0m'],
  ['256','\x1b[0;1;38;5;196;48;5;16mrow\x1b[0m'],
  ['truecolor','\x1b[0;1;38;2;255;0;0;48;2;0;0;0mrow\x1b[0m'],
  ['none','row'],
 ]){
  assert.equal(api.formatLine(line,{runs:[base]},depth),want);
  const dimmed=api.formatLine(line,{runs:[{...base,dim:true}]},depth);
  assert.equal(dimmed,depth==='none'?line:want.replace('mrow','m\x1b[2mrow'));
 }
});

test('a menu without rowTones emits the exact 375b77c9 frame in every color mode',async t=>{
 // Captured from createTuiInterface and createTerminalSession at 375b77c9.
 const cases=[
  [{TERM:'xterm'},['1;92','42;30','42','2','32','2','2']],
  [{TERM:'xterm-256color'},['1;38;5;122','1;38;5;231;48;5;29','48;5;23','38;5;145','38;5;72','38;5;145','38;5;66']],
  [{TERM:'xterm',COLORTERM:'truecolor'},['1;38;2;110;231;183','1;38;2;236;253;245;48;2;6;95;70','48;2;9;70;53','38;2;150;170;160','38;2;36;140;106','38;2;150;170;160','38;2;70;95;85']],
  [{TERM:'xterm',NO_COLOR:''},[]],
 ];
 const sgr=params=>'\x1b[0;'+params+'m',reset='\x1b[0m';
 for(const [env,[title,selected,pad,back,rule,hint,separator]] of cases){
  const io=session(t,{env,columns:24,rows:12});
  const ui=createTuiInterface(io.session,{input:io.input});
  const pending=ui.menu('Menu',['Watch','Other'],{backRow:true,backLabel:'exit'});
  const frame=io.text();
  io.send('\r');
  assert.equal(await pending,0);
  io.session.dispose();
  const paint=(params,text)=>params?sgr(params)+text+reset:text;
  const hintLine=hint&&hint!==separator
   ? sgr(hint)+'↑/↓ Select'+sgr(separator)+' · '+sgr(hint)+'Enter Cont'+reset
   : paint(hint,'↑/↓ Select · Enter Cont');
  const selectedLine=selected?sgr(selected)+'> Watch'+sgr(pad)+' '.repeat(16)+reset:'> Watch'+' '.repeat(16);
  const rows=[paint(title,'Menu'),selectedLine,'  Other','  ','  '+paint(back,'Back'),'',paint(rule,'─'.repeat(23)),hintLine];
  const expected='\x1b[?1049h\x1b[H\x1b[2J\x1b[?25l\x1b[?2004h\x1b[?1000h\x1b[?1003h\x1b[?1006h\x1b[?2026h'
   +rows.map(row=>'\x1b[2K'+row+'\n').join('')+'\x1b[?2026l';
  assert.equal(frame,expected,JSON.stringify(env));
 }
});
test('SGR left press becomes a 0-based click',async t=>{
 const io=session(t);
 io.send('\x1b[<0;5;3Ma');
 assert.deepEqual(await io.session.nextEvent(),{name:'click',row:2,col:4,sequence:1});
 assert.equal((await io.session.nextEvent()).text,'a');
});
test('SGR wheel becomes wheel events',async t=>{
 const io=session(t);
 io.send('\x1b[<64;1;1M\x1b[<65;1;1Mab');
 assert.deepEqual(await io.session.nextEvent(),{name:'wheel',direction:'up',row:0,col:0,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'wheel',direction:'down',row:0,col:0,sequence:1});
 assert.equal((await io.session.nextEvent()).text,'a');
});
test('SGR motion becomes a 0-based move',()=>{
 for(const code of [32,33,34,35,36,40,48,52]){
  const input='\x1b[<'+code+';10;5M';
  assert.deepEqual(api.parseMouse(input),{length:11,event:{name:'move',row:4,col:9}},'SGR code '+code);
 }
 assert.deepEqual(api.parseMouse('\x1b[<35;10;5m'),{length:11,event:null});
});
test('SGR release and other buttons are consumed silently',async t=>{
 const io=session(t);
 io.send('\x1b[<0;5;3m\x1b[<2;5;3M\x1b[<8;5;3Ma');
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:1});
});
test('repeated moves on the same cell are delivered once',async t=>{
 const io=session(t);
 io.send('\x1b[<35;5;3M');
 io.send('\x1b[<32;5;3M\x1b[<35;6;3M\x1b[<35;6;4Ma');
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:2,col:4,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:2,col:5,sequence:2});
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:3,col:5,sequence:2});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:2});
});
test('a non-move event resets move dedupe',async t=>{
 const io=session(t);
 io.send('\x1b[<35;5;3Ma\x1b[<35;5;3Mb');
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:2,col:4,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:2,col:4,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'b',sequence:1});
});
test('discardInput resets move dedupe',async t=>{
 const io=session(t);
 io.send('\x1b[<35;5;3Ma');
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:2,col:4,sequence:1});
 io.session.discardInput();
 io.send('\x1b[<35;5;3Mb');
 assert.deepEqual(await io.session.nextEvent(),{name:'move',row:2,col:4,sequence:2});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'b',sequence:2});
});
test('move then click in one chunk keeps the click',async t=>{
 const io=session(t);
 const pending=io.session.nextEvent();
 io.send('\x1b[<35;5;3M\x1b[<0;5;3Ma');
 assert.deepEqual(await pending,{name:'move',row:2,col:4,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'click',row:2,col:4,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:1});
});
test('X10 mouse bytes are consumed',async t=>{
 const io=session(t);
 io.send('\x1b[M !!a');
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:1});
});
test('a mouse sequence split across chunks yields one click',async t=>{
 const io=session(t);
 io.send('\x1b[<0;1');
 io.send('2;3Ma');
 const click=await io.session.nextEvent();
 assert.deepEqual(click,{name:'click',row:2,col:11,sequence:2});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:click.sequence});
});
test('an unfinished mouse prefix is dropped without escape',async t=>{
 for(const prefix of ['\x1b[<0;1','\x1b[<','\x1b[M ']){
  const io=session(t);
  io.send(prefix);
  await new Promise(resolve=>setTimeout(resolve,40));
  io.send('a');
  assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:2});
 }
});
test('private CSI parameters do not leak as text',async t=>{
 const io=session(t);
 io.send('\x1b[>0c\x1b[=1ua');
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:1});
});
test('TERM=dumb never enables mouse',t=>{
 const io=session(t,{env:{TERM:'dumb'}});
 io.session.dispose();
 assert.doesNotMatch(io.text(),/1000|1003|1006/);
});
test('parseMouse reports consumed length, events and incomplete prefixes',()=>{
 assert.equal(typeof api.parseMouse,'function');
 for(const [input,want] of [
  ['\x1b[<0;5;3Ma',{length:9,event:{name:'click',row:2,col:4}}],
  ['\x1b[<64;1;1M',{length:10,event:{name:'wheel',direction:'up',row:0,col:0}}],
  ['\x1b[<65;1;1M',{length:10,event:{name:'wheel',direction:'down',row:0,col:0}}],
  ['\x1b[<0;5;3m',{length:9,event:null}],
  ['\x1b[<64;1;1m',{length:10,event:null}],
  ['\x1b[<32;5;3M',{length:10,event:{name:'move',row:2,col:4}}],
  ['\x1b[<35;10;5M',{length:11,event:{name:'move',row:4,col:9}}],
  ['\x1b[<64;3;7M',{length:10,event:{name:'wheel',direction:'up',row:6,col:2}}],
  ['\x1b[<2;5;3M',{length:9,event:null}],
  ['\x1b[<8;5;3M',{length:9,event:null}],
  ['\x1b[M !!a',{length:6,event:null}],
  ['\x1b[M !','pending'],
  ['\x1b[<','pending'],
  ['\x1b[<0;1','pending'],
  ['\x1b[A',null],
 ])assert.deepEqual(api.parseMouse(input),want,JSON.stringify(input));
});
test('busy input drops mouse events',async t=>{
 const io=session(t);
 io.session.setBusy(true);
 io.send('\x1b[<0;5;3M\x1b[<64;1;1M');
 io.session.setBusy(false);
 io.send('a');
 const event=await io.session.nextEvent();
 assert.equal(event.name,'text');
 assert.equal(event.text,'a');
});
test('busy input drops move events',async t=>{
 const io=session(t);
 const pending=io.session.nextEvent();
 io.session.setBusy(true);
 io.send('\x1b[<35;5;3M');
 io.session.setBusy(false);
 io.send('\x1b[<35;5;3Ma');
 assert.deepEqual(await pending,{name:'move',row:2,col:4,sequence:1});
 assert.deepEqual(await io.session.nextEvent(),{name:'text',text:'a',sequence:1});
});

test('render result carries rowAt and originRow',t=>{
 const io=session(t,{rows:24});
 for(const count of [2,23]){
  const screen={title:'Menu',rows:Array.from({length:count},(_,index)=>'Choice '+index),compactFooter:true};
  for(const draw of [io.session.render,io.session.repaint]){
   const result=draw(screen);
   assert.deepEqual({rowAt:result.rowAt,originRow:result.originRow},{
    rowAt:[null,...screen.rows.keys()],originRow:0,
   });
  }
 }
});

test('clearing a full-height frame leaves the short frame at row zero',t=>{
 const io=session(t,{rows:24,env:{NO_COLOR:''}});
 const menu=count=>({title:'Menu',rows:Array.from({length:count},(_,index)=>'Choice '+index),compactFooter:true});
 assert.equal(io.session.render(menu(23)).rowAt.length,24);
 const before=io.text().length,short=menu(9);
 const result=io.session.render(short);
 assert.equal(result.rowAt.length,10);
 const painted=result.text.split('\n').map(line=>'\x1b[2K'+line+'\n').join('');
 assert.equal(io.text().slice(before),'\x1b[?2026h\x1b[23A\r'+painted+'\x1b[2K\n'.repeat(13)+'\x1b[2K\r\x1b[13A\r\x1b[?2026l');
 assert.equal(result.originRow,0);
 const after=io.text().length;
 assert.equal(io.session.repaint(short).originRow,0);
 assert.equal(io.text().length,after);
});

test('SGR click selects the visible choice after a menu replaces a full-height frame',async t=>{
 const io=session(t,{rows:24,env:{NO_COLOR:''}});
 io.session.render({title:'Previous',rows:Array(23).fill('Previous choice'),compactFooter:true});
 const start=io.text().length;
 const choice=createTuiInterface(io.session).menu('Menu',['One','Two']);
 const lines=io.text().slice(start).split('\n');
 io.send('\x1b[<0;3;3M');
 await new Promise(resolve=>setImmediate(resolve));
 io.send('\r');
 assert.equal(await choice,1);
 assert.match(lines[0],/\x1b\[23A\r/);
 assert.match(lines[2],/Two$/);
});

test('SGR click selects the visible choice in a 24-line menu',async t=>{
 const io=session(t,{rows:24,env:{NO_COLOR:''}});
 const start=io.text().length;
 const choice=createTuiInterface(io.session).menu('Menu',Array.from({length:20},(_,index)=>'Choice '+index));
 const lines=io.text().slice(start).split('\n');
 io.send('\x1b[<0;3;7M');
 await new Promise(resolve=>setImmediate(resolve));
 io.send('\r');
 assert.equal(await choice,5);
 assert.equal(lines.length,24);
 assert.match(lines[6],/Choice 5$/);
});

for(const [count,index] of [[23,0],[23,22],[4,0],[4,3]])test(`SGR hover and click target choice ${index} of ${count}`,async t=>{
 const io=session(t,{rows:24,env:{TERM:'xterm'}}),rows=choices(count);
 const choice=createTuiInterface(io.session).menu('Menu',rows,{
  selected:1,
  renderBody:()=>({rows,compactFooter:true,rowActions:rows.map((_,index)=>index)}),
 });
 const row=index+2,before=io.text();
 io.send('\x1b[<0;3;1M');
 await new Promise(resolve=>setImmediate(resolve));
 io.send(`\x1b[<35;3;${row}M`);
 await new Promise(resolve=>setImmediate(resolve));
 const hovered=io.text().slice(before.length);
 io.send(`\x1b[<0;3;${row}M`);
 await new Promise(resolve=>setImmediate(resolve));
 io.send('\r');
 assert.equal(await choice,index);
 assert.ok(hovered.includes(`\x1b[0;100m  ${rows[index]}`),JSON.stringify(hovered));
});
