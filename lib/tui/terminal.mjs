import {StringDecoder} from 'node:string_decoder';
import {renderScreen} from './render.mjs';
import {toAnsi256} from '../color/palette.mjs';
export {toAnsi256};

export const MOUSE_ON='\x1b[?1000h\x1b[?1006h';
export const MOUSE_OFF='\x1b[?1000l\x1b[?1006l';

const BASIC={logo:'92',shadow:'32',sparkle:'92',tagline:'32',version:'32',rule:'32',title:'1;92',spinner:'32',selected:'42;30',selectedPad:'42',actionConfirm:'1;32',actionCancel:'2',actionDanger:'31',hint:'2',hintSep:'2',position:'2',ok:'32',muted:'2',error:'31',warn:'33',
 accentCodex:'36',accentCodexStrong:'1;96',accentClaude:'91',accentClaudeStrong:'1;91',
 accentGemini:'35',accentGeminiStrong:'1;95',accentGrok:'37',accentGrokStrong:'1;97',
 accentOther:'2',accentOtherStrong:'1',diagramMuted:'2',diagramWarn:'33',diagramWarnStrong:'1;33',diagramLink:'32',
 flowHead:'1;97',flowTail1:'97',flowTail2:'97',hub:'1;92',
};
const rgb=color=>[0,1,2].map(index=>Math.max(0,Math.min(255,Math.round(Number(color[index])||0))));
export function formatLine(line,style,depth){
 if(depth==='none'||!style?.runs?.length)return line;
 const characters=[...line];let result='',end=0,painted=false;
 for(const run of style.runs){
  if(run.role!=='dim'&&!Object.hasOwn(BASIC,run.role))continue;
  const from=Math.max(end,Math.min(characters.length,run.from)),to=Math.min(characters.length,run.to);if(from>=to)continue;
  if(from>end){if(painted){result+='\x1b[0m';painted=false;}result+=characters.slice(end,from).join('');}
  let params;
  if(depth==='16'){
   const role=run.code16Role??run.role;
   params=Object.hasOwn(BASIC,role)?BASIC[role]:'';
  }else{const values=run.bold?['1']:[];for(const [key,code] of [['fg',38],['bg',48]])if(run[key])values.push(depth==='truecolor'?code+';2;'+rgb(run[key]).join(';'):code+';5;'+toAnsi256(run[key]));params=values.join(';');}
  const dim=run.dim||run.role==='dim';
  const escape=(params?'\x1b[0;'+params+'m':'')+(dim?'\x1b[2m':'');
  if(escape){if(painted!==escape)result+=(!params&&painted?'\x1b[0m':'')+escape;painted=escape;}else if(painted){result+='\x1b[0m';painted=false;}
  result+=characters.slice(from,to).join('');end=to;
 }
 if(painted)result+='\x1b[0m';return result+characters.slice(end).join('');
}

export function parseMouse(text){
 if(text.startsWith('\x1b[M')){
  return text.length<6?'pending':{length:6,event:null};
 }
 if(!text.startsWith('\x1b[<'))return null;
 const sgr=/^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(text);
 if(!sgr)return /^\x1b\[<[0-9;]*$/.test(text)?'pending':null;

 const [bytes,button,x,y,action]=sgr;
 let event=null;
 if(action==='M'){
  const code=Number(button);
  if(code===0)event={name:'click',row:Number(y)-1,col:Number(x)-1};
  else if(code===64||code===65)event={name:'wheel',direction:code===64?'up':'down'};
 }
 return{length:bytes.length,event};
}

/** Events are {name, sequence, ...detail}. Names: up/down/left/right, enter,
 * escape, backspace, text/paste (text), resize (columns,rows),
 * click (row,col 0-based screen), wheel (direction), blocked, eof, interrupt
 * (signal), error (error). Every data chunk gets a sequence; paste is one event.
 * render/discardInput/setBusy invalidate buffered input. While busy all data is
 * discarded. Only one nextEvent waiter is allowed. dispose is idempotent,
 * restores owned terminal state, and settles a waiting reader with eof. Shutdown
 * discards unread events; a chunk is fully decoded before resolving a reader,
 * so an Enter followed by EOF in that chunk cannot escape shutdown.
 */
export function createTerminalSession({input=process.stdin,output=process.stdout,signals=process,env=process.env}={}){
 if(!input.isTTY||!output.isTTY)throw Object.assign(Error('An interactive terminal is required.'),{code:'ARC_TUI_TERMINAL'});
 const wasRaw=Boolean(input.isRaw),wasFlowing=input.readableFlowing;
 const useAlt=env.TERM!=='dumb',frameMs=useAlt?80:0;
 const colorEnabled=env.NO_COLOR===undefined&&env.TERM!=='dumb';
 const truecolor=colorEnabled&&(/^(truecolor|24bit)$/i.test(env.COLORTERM??'')||/^(ghostty|cmux)$/i.test(env.TERM_PROGRAM??'')||/-direct$/.test(env.TERM??'')||(output.getColorDepth?.()??0)>=24);
 const colorDepth=!colorEnabled?'none':truecolor?'truecolor':/256color/i.test(env.TERM??'')||(output.getColorDepth?.()??0)>=8?'256':'16';
 let disposed=false,busy=false,parsing=false,pending='',paste=null,sequence=0,escapeTimer,waiter,queue=[],screen,lastLines=0,lastFrame,enterEnabled=true;
 let decoder=new StringDecoder('utf8'),lastWasCR=false;
 const clearTimer=()=>{clearTimeout(escapeTimer);escapeTimer=undefined;};
 function deliver(name,detail={}){
  const event={name,sequence,...detail};if(waiter&&!parsing){const resolve=waiter;waiter=undefined;resolve(event);}else queue.push(event);
 }
 function discardInput(){clearTimer();pending='';paste=null;decoder=new StringDecoder('utf8');queue=[];}
 function dispose(){
  if(disposed)return;disposed=true;clearTimer();pending='';paste=null;queue=[];
  input.removeListener('data',onData);input.removeListener('end',onEnd);input.removeListener('close',onEnd);input.removeListener('error',onError);
  output.removeListener('resize',onResize);output.removeListener('error',onError);signals.removeListener('SIGINT',onSigint);signals.removeListener('SIGTERM',onSigterm);signals.removeListener('exit',onExit);
  try{if(input.setRawMode&&!input.destroyed)input.setRawMode(wasRaw);}finally{
   try{if(wasFlowing!==true)input.pause();}finally{
    try{output.write('\x1b[0m\x1b[?2004l'+(useAlt?MOUSE_OFF:'')+'\x1b[?25h'+(useAlt?'\x1b[?1049l':''));}finally{if(waiter){const resolve=waiter;waiter=undefined;resolve({name:'eof',sequence});}}
   }
  }
 }
 function finish(name,detail){const resolve=waiter;waiter=undefined;dispose();if(resolve)resolve({name,sequence,...detail});else deliver(name,detail);}
 function onEnd(){if(!disposed)finish('eof');}
 function onError(error){if(!disposed)finish('error',{error});}
 function onSigint(){if(!disposed)finish('interrupt',{signal:'SIGINT'});}
 function onSigterm(){if(!disposed)finish('interrupt',{signal:'SIGTERM'});}
 function onExit(){dispose();}
 function draw(repaint=false){
  const result=renderScreen(screen,{columns:output.columns,rows:output.rows});enterEnabled=screen?.mode==='page'||result.selectionEnabled;
  const lines=result.text.split('\n'),frame=lines.map((line,index)=>'\x1b[2K'+formatLine(line,result.styles.find(style=>style.line===index),colorDepth)+'\n').join('');
  // The trailing newline scrolls a full-height frame up one row.
  result.originRow=Math.min(0,(output.rows??24)-1-lines.length);
  if(repaint&&lastFrame===frame&&lastLines===lines.length)return result;
  let outputFrame=lastLines?`\x1b[${lastLines}A\r`:'';
  outputFrame+=frame+'\x1b[2K\n'.repeat(Math.max(0,lastLines-lines.length));
  if(lastLines>lines.length)outputFrame+=`\x1b[${lastLines-lines.length}A\r`;
  output.write('\x1b[?2026h'+outputFrame+'\x1b[?2026l');
  lastFrame=frame;lastLines=lines.length;return result;
 }
 function render(value){if(disposed)return{selectionEnabled:false,text:''};discardInput();screen=value;try{return draw();}catch(error){dispose();throw error;}}
 function repaint(value){if(disposed)return{selectionEnabled:false,text:''};screen=value;try{return draw(true);}catch(error){dispose();throw error;}}
 function onResize(){if(disposed)return;lastFrame=undefined;discardInput();try{if(screen)draw();deliver('resize',{columns:output.columns,rows:output.rows});}catch(error){onError(error);}}
 function parse(){
  while(pending&&!disposed){
   if(paste!==null){const end=pending.indexOf('\x1b[201~');if(end<0){const tail=pending.lastIndexOf('\x1b');if(tail<0){paste+=pending;pending='';}else{paste+=pending.slice(0,tail);pending=pending.slice(tail);}return;}paste+=pending.slice(0,end);pending=pending.slice(end+6);deliver('paste',{text:paste});paste=null;continue;}
   if(pending.startsWith('\x1b[200~')){pending=pending.slice(6);paste='';continue;}
   const arrow=/^\x1b(?:\[|O)([ABCD])/.exec(pending);
   if(arrow){pending=pending.slice(arrow[0].length);deliver({A:'up',B:'down',C:'right',D:'left'}[arrow[1]]);continue;}
   if(pending[0]==='\x1b'){
    if(pending==='\x1b'||['\x1b[','\x1bO','\x1b[2','\x1b[20','\x1b[200'].includes(pending)){escapeTimer=setTimeout(()=>{escapeTimer=undefined;pending='';deliver('escape');},35);return;}
    const mouse=parseMouse(pending);
    if(mouse==='pending'){
     escapeTimer=setTimeout(()=>{escapeTimer=undefined;pending='';},35);
     return;
    }
    if(mouse){
     pending=pending.slice(mouse.length);
     if(mouse.event){
      const {name,...detail}=mouse.event;
      deliver(name,detail);
     }
     continue;
    }
    // Consume unknown CSI sequences without emitting input events.
    const unknown=/^\x1b\[[0-9;?<=>]*[ -/]*[@-~]/.exec(pending);if(unknown){pending=pending.slice(unknown[0].length);continue;}
    pending=pending.slice(1);deliver('escape');continue;
   }
   const character=[...pending][0];pending=pending.slice(character.length);const skipLF=lastWasCR&&character==='\n';lastWasCR=character==='\r';if(skipLF)continue;
   if(character==='\x03'){onSigint();return;}if(character==='\x04'){onEnd();return;}
   if(character==='\r'||character==='\n')deliver(enterEnabled?'enter':'blocked');
   else if(character==='\x7f'||character==='\b')deliver('backspace');
   else if(!/[\p{Cc}]/u.test(character))deliver('text',{text:character});
  }
 }
 function onData(chunk){if(disposed||busy)return;sequence++;clearTimer();pending+=typeof chunk==='string'?chunk:decoder.write(chunk);parsing=true;try{parse();}finally{parsing=false;if(waiter&&queue.length){const resolve=waiter;waiter=undefined;resolve(queue.shift());}}}
 input.on('data',onData);input.on('end',onEnd);input.on('close',onEnd);input.on('error',onError);output.on('resize',onResize);output.on('error',onError);signals.on('SIGINT',onSigint);signals.on('SIGTERM',onSigterm);signals.on('exit',onExit);
 try{input.setRawMode?.(true);input.resume();output.write((useAlt?'\x1b[?1049h\x1b[H\x1b[2J':'')+'\x1b[?25l\x1b[?2004h'+(useAlt?MOUSE_ON:''));}catch(error){dispose();throw error;}
 return{render,repaint,frameMs,motion:frameMs>0&&colorDepth!=='none',discardInput,dispose,viewport(){return{columns:output.columns??80,rows:output.rows??24};},setBusy(value){busy=Boolean(value);discardInput();},nextEvent(){if(queue.length)return Promise.resolve(queue.shift());if(disposed)return Promise.resolve({name:'eof',sequence});if(waiter)return Promise.reject(Error('Only one terminal event reader is allowed.'));return new Promise(resolve=>{waiter=resolve;});}};
}
