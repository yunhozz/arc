import {gradientAt,mixColor as mix,shimmerIntensity} from '../color/palette.mjs';
export {gradientAt,shimmerIntensity};

// Treat all screen content as data. Only terminal.mjs emits terminal commands.
export function escapeTerminalText(value=''){
 return String(value).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,character=>{
  const code=character.codePointAt(0);return code<=255?'\\x'+code.toString(16).padStart(2,'0'):'\\u{'+code.toString(16)+'}';
 });
}
export function cellWidth(character){
 if(character.length===1&&character.charCodeAt(0)<0x300)return 1;
 return /[\p{Mark}]/u.test(character)?0:/[←-↓─-▟■●○◌⚠✦✧✓⟳◀▶⠀-⣿]/u.test(character)?1:character.codePointAt(0)>=0x1100?2:1;
}
function fit(text,columns){let used=0,result='';for(const character of text){const size=cellWidth(character);if(used+size>columns)return{text:result,complete:false};result+=character;used+=size;}return{text:result,complete:true};}
export function navigationHint(mode='menu',{backLabel='back',horizontal=false}={}){
 if(mode==='text')return'↑/↓ Select · Type/Paste Input · Backspace Delete · Enter Continue · Esc Home';
 if(mode==='busy')return'Ctrl+C Interrupt';
 if(mode==='page')return'↑/↓ Scroll · Enter Back · Esc Home';
 if(mode==='checklist')return'↑/↓ Select · Enter Toggle · Esc '+(backLabel==='exit'?'Exit':'Home');
 return'↑/↓ Select · '+(horizontal?'←/→ Change · ':'')+'Enter Continue · Esc '+(backLabel==='exit'?'Exit':'Home');
}
export function arrowValue(text,frame,active){return active&&Math.floor(frame/5)%2===1?' ◀'+text+'▶ ':'◀ '+text+' ▶';}
const WRAP_MEMO_LIMIT=512;
const wrapMemo=new Map();
function wrapCached(row,columns){
 const available=Math.max(2,Math.floor(Number(columns)||80)-3);
 const key=typeof row==='string'?available+'\u0000'+row:undefined;
 if(key!==undefined){
  const cached=wrapMemo.get(key);
  if(cached)return cached;
 }
 const escaped=escapeTerminalText(row),characters=[...escaped],result=[];
 const leading=/^ */.exec(escaped)[0].length,content=escaped.slice(leading),table=/^\S.*? {2,}(?=\S)/.exec(content);
 const indent=Math.min(available-2,leading+(content.startsWith('• ')?2:table?[...table[0]].length:0));
 let from=0;
 do{
  const prefix=result.length?indent:0;let to=from,used=prefix;
  while(to<characters.length&&used+cellWidth(characters[to])<=available)used+=cellWidth(characters[to++]);
  if(to<characters.length){
   let boundary=to;
   while(boundary>from&&characters[boundary]!==' ')boundary--;
   let wordEnd=boundary;while(wordEnd<characters.length&&characters[wordEnd]===' ')wordEnd++;
   let wordWidth=0;while(wordEnd<characters.length&&characters[wordEnd]!==' ')wordWidth+=cellWidth(characters[wordEnd++]);
   if(boundary>from&&wordWidth<=available-indent&&characters.slice(from,boundary).some(character=>character!==' '))to=boundary;
   while(to>from&&characters[to-1]===' ')to--;
  }
  result.push({text:' '.repeat(prefix)+characters.slice(from,to).join(''),from,to,prefix});
  from=to;while(from<characters.length&&characters[from]===' ')from++;
 }while(from<characters.length);
 if(key!==undefined){
  if(wrapMemo.size>=WRAP_MEMO_LIMIT)wrapMemo.clear();
  wrapMemo.set(key,result);
 }
 return result;
}
export function wrapDetailRow(row,columns){return wrapCached(row,columns).map(line=>({...line}));}
export function wrapDetailRows(rows,columns){return rows.flatMap(row=>wrapCached(row,columns).map(line=>line.text));}
// Shorten a choice row with a trailing ellipsis so it fits one line after the selection marker.
export function fitChoiceRow(row,columns){const available=Math.max(2,Math.floor(Number(columns)||80)-3),characters=[...String(row)];let used=0;for(const character of characters)used+=cellWidth(character);if(used<=available)return String(row);const ellipsis=cellWidth('…');while(characters.length&&used+ellipsis>available)used-=cellWidth(characters.pop());return characters.join('')+'…';}
const wordmark=[' █████╗ ██████╗  ██████╗','██╔══██╗██╔══██╗██╔════╝','███████║██████╔╝██║     ','██╔══██║██╔══██╗██║     ','██║  ██║██║  ██║╚██████╗','╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝'];
const STATUS_TONES=Object.freeze({'Available':'ok','Not Available':'muted','Unauthorized':'error','Incomplete':'warn'});
export function statusSpans(row){
 const spans=[];let start=0;for(const segment of escapeTerminalText(row).split(' / ')){const match=/^(.+?): (.+)$/.exec(segment);if(match)spans.push({from:start+[...match[1]].length+2,to:start+[...segment].length,role:Object.hasOwn(STATUS_TONES,match[2])?STATUS_TONES[match[2]]:'warn'});start+=[...segment].length+3;}return spans;
}
export function platformStatusSpans(row){
 const match=/^(.+? {2,})(.+?)(?: · .+)?$/.exec(escapeTerminalText(row));
 if(!match)return[];
 const state=match[2],role=row.includes(' · auth unverified')?'warn':STATUS_TONES[state]??'warn';
 return[{from:[...match[1]].length,to:[...match[1]+state].length,role}];
}
const TONE_FG={ok:[52,211,153],muted:[128,128,128],error:[248,113,113],warn:[251,191,36]};
const PANEL=38;
export function wordmarkRows({columns=80,rows=24}={}){return columns-1>=24&&rows>=18?8:2;}

function sameColor(a,b){
 if(a===b)return true;
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
 for(let index=0;index<a.length;index++)if(a[index]!==b[index])return false;
 return true;
}

function hoverRuns(runs,from,to){
 if(!(from<to))return runs;

 const overlaid=[];
 let next=from;
 for(const run of runs){
  if(run.to<=from){overlaid.push(run);continue;}
  const start=Math.min(to,Math.max(from,run.from));
  if(next<start){overlaid.push({from:next,to:start,role:'hover',hover:true});next=start;}
  if(run.from>=to){overlaid.push(run);continue;}
  const end=Math.min(to,run.to);
  if(run.from<from)overlaid.push({...run,to:from});
  overlaid.push({...run,from:start,to:end,hover:true});
  if(run.to>to)overlaid.push({...run,from:to});
  next=end;
 }
 if(next<to)overlaid.push({from:next,to,role:'hover',hover:true});
 return overlaid;
}

export function renderScreen(screen={}, {columns=80,rows=24}={}){
 // Leave the last column unused to avoid terminal autowrap at the right edge.
 columns=Math.max(1,Math.floor(Number(columns)||80)-1);rows=Math.max(1,Math.floor(Number(rows)||24));
 const entries=[...(screen.rows??[])],rowKinds=[...(screen.rowKinds??[])],rowTones=[...(screen.rowTones??[])],rowStatusSpans=[...(screen.rowStatusSpans??[])],hint=screen.hint??navigationHint('menu'),full=wordmarkRows({columns:columns+1,rows})===8;
 const rowSpans=[...(screen.rowSpans??[])];
 const entryIndices=entries.map((row,index)=>row===''?null:index);
 let selected=screen.selected;
 const version=screen.version?'ver '+escapeTerminalText(screen.version):'',tagline=' ✦ agent role coordination';
 const fullTag=tagline+(version?'   '+version:''),tag=version&&!fit(fullTag,columns).complete?' ✦ '+version:fullTag;
 const frame=screen.frame??0,f=frame%36,sparkleFrame=f>=18?0:f,spinner='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame%10];
 const titleSpinner=screen.mode==='busy'||screen.titleDetails?.spinner;
 const titleRule=!screen.wordmark&&screen.titleDetails?.rule;
 const title=(titleSpinner?spinner+' ':'')+escapeTerminalText(screen.title);
 const suffix=escapeTerminalText(screen.titleDetails?.suffix);
 const suffixPadding=suffix&&fit(title+'  '+suffix,columns).complete
  ?columns-[...(title+suffix)].reduce((width,ch)=>width+cellWidth(ch),0):0;
 const suffixStart=suffixPadding?[...title].length+suffixPadding:0;
 const titleLine=suffixPadding?title+' '.repeat(suffixPadding)+suffix:title;
 const rule='─'.repeat(Math.min(columns,PANEL));
 const heading=screen.wordmark?[...(full?[...wordmark,tag]:['ARC ✦'+(version?' '+version:'')]),rule]:[titleLine,...(titleRule?[rule]:[])],position=screen.position?[escapeTerminalText(screen.position)]:[];
 const notices=wrapDetailRows(screen.notices??[],columns+1);while(notices.at(-1)==='')notices.pop();
 const footer=screen.compactFooter?[]:screen.mode==='busy'||screen.hint==='Session ended'?[escapeTerminalText(hint)]:[...(screen.mode==='text'||screen.mode==='page'||notices.length?[]:['']),'─'.repeat(columns),escapeTerminalText(hint)];
 if(!screen.position&&!screen.infoAfterRows)for(let k=1;k<entries.length;k++){
  if(rowKinds[k]===undefined||rowKinds[k-1]!==undefined||entries[k-1]==='')continue;
  if(heading.length+entries.length+1+position.length+(notices.length?notices.length+1:0)+footer.length>rows)continue;
  entries.splice(k,0,'');entryIndices.splice(k,0,null);rowKinds.splice(k,0,undefined);rowTones.splice(k,0,undefined);rowStatusSpans.splice(k,0,undefined);rowSpans.splice(k,0,undefined);
  if(selected>=k)selected++;k++;
 }
 const noticeStart=heading.length+entries.length+position.length,noticeLines=notices.length?['',...notices.map(row=>'  '+row)]:[];
 const showSelection=screen.showSelection!==false,lines=[...heading,...entries.map((row,index)=>(index===selected&&showSelection?'> ':'  ')+escapeTerminalText(row)),...position,...noticeLines,...footer];
 const fitted=lines.map(line=>fit(line,columns)),tailSize=noticeLines.length+footer.length,bodySize=Math.max(0,rows-tailSize),bodyEnd=Math.min(noticeStart,bodySize);
 const indices=[...Array.from({length:bodyEnd},(_,index)=>index),...(tailSize?Array.from({length:Math.min(rows,tailSize)},(_,index)=>lines.length-Math.min(rows,tailSize)+index):[])],visible=indices.map(index=>fitted[index].text),styles=[];
 const selectedLine=heading.length+selected;
 const hover=screen.hover,hoverRows=hover&&new Set(hover.rows??[hover.row]),hasHoverRange=hover?.from!=null&&hover?.to!=null;
 for(let line=0;line<visible.length;line++){
  const source=indices[line],runs=[];
  const characters=[...visible[line]],length=characters.length;
  let lineLength=length;
  const isSelected=source===selectedLine&&showSelection&&Number.isInteger(selected)&&selected>=0&&selected<entries.length&&source<bodyEnd;
  const isHovered=!isSelected&&hoverRows?.has(line);
  const rowDim=source>=heading.length&&source<heading.length+entries.length&&rowTones[source-heading.length]==='dim';
  function add(from,to,role,fg,bg,bold,dim=rowDim,code16Role){
   to=Math.min(to,lineLength);if(from>=to)return;
   const run={from,to,role,...(fg?{fg}:{}),...(bg?{bg}:{}),...(bold?{bold}: {}),...(dim?{dim:true}:{}),...(code16Role==null?{}:{code16Role})},last=runs.at(-1);
   if(last&&last.to===from&&last.role===role&&sameColor(last.fg,fg)&&sameColor(last.bg,bg)&&last.bold===run.bold&&last.dim===run.dim&&last.code16Role===run.code16Role)last.to=to;else runs.push(run);
  }
  const padding=isSelected||(isHovered&&!hasHoverRange)
   ?Math.max(0,Math.min(columns,PANEL)-characters.reduce((sum,character)=>sum+cellWidth(character),0)):0;
  if(screen.wordmark&&full&&source<6){for(const [col,character] of characters.entries()){if(character===' ')continue;const color=gradientAt((col+0.75*source)/26.75);const intensity=shimmerIntensity(col,source,frame);add(col,col+1,character==='█'?'logo':'shadow',character==='█'?mix(color,[240,255,248],0.7*intensity):mix(color.map(value=>Math.round(value*0.55)),[150,230,200],0.5*intensity));}}
  else if(screen.wordmark&&source===(full?6:0)){
   if(!full)for(let col=0;col<3;col++)add(col,col+1,'logo',mix(gradientAt(col/2),[240,255,248],0.7*shimmerIntensity(col,0,frame)));
   const text=lines[source],sparkle=[...text].indexOf('✦'),versionAt=text.indexOf('ver '),tagAt=text.indexOf('agent role coordination');
   if(sparkle>=0)add(sparkle,sparkle+1,'sparkle',mix([110,231,183],[240,255,248],0.25*(1+Math.sin(2*Math.PI*sparkleFrame/36))));
   if(tagAt>=0)add(tagAt,tagAt+'agent role coordination'.length,'tagline',[134,176,158]);
   if(versionAt>=0)add(versionAt,length,'version',[52,211,153]);
  }
  else if(screen.wordmark&&source===heading.length-1){for(let i=0;i<length;i++){let color=gradientAt(i/(length-1||1));if(i>=0.75*length)color=mix(color,[24,52,42],(i-0.75*length)/(0.25*length));add(i,i+1,'rule',color);}}
  else if(!screen.wordmark&&source===0){if(titleSpinner)add(0,1,'spinner',[52,211,153]);add(titleSpinner?2:0,suffixStart?[...title].length:length,'title',[110,231,183],undefined,true);if(suffixStart)add(suffixStart,length,'muted',TONE_FG.muted);}
  else if(titleRule&&source===1)add(0,length,'rule',[36,140,106]);
  else if(isSelected){
   visible[line]+=' '.repeat(padding);
   lineLength+=padding;
   add(0,length,'selected',[236,253,245],[6,95,70],true);add(length,lineLength,'selectedPad',undefined,[9,70,53]);
  }
  else if(source>=heading.length&&source<heading.length+entries.length&&rowSpans[source-heading.length]){
   for(const {from,to,role,fg,bold,dim,code16Role} of rowSpans[source-heading.length])add(from+2,to+2,role,fg??TONE_FG[role],undefined,bold,dim,code16Role);
  }
  else if(source>=heading.length&&source<heading.length+entries.length&&rowKinds[source-heading.length]){
   const kind=rowKinds[source-heading.length],role=kind==='confirm'?'actionConfirm':kind==='cancel'?'actionCancel':'actionDanger';
   add(2,length,role,kind==='confirm'?[52,211,153]:kind==='cancel'?[150,170,160]:[248,113,113],undefined,kind==='confirm');
  }
  else if(source>=heading.length&&source<heading.length+entries.length&&rowTones[source-heading.length]){
   const tone=rowTones[source-heading.length],text=visible[line].slice(2);
   if(tone==='dim')add(0,length,'dim');
   else if(tone==='status'||tone==='platform-status')for(const {from,to,role} of rowStatusSpans[source-heading.length]??(tone==='status'?statusSpans:platformStatusSpans)(entries[source-heading.length]))add(from+2,to+2,role,TONE_FG[role]);
   else if(tone==='diagnostic'){const separator=text.indexOf(': ');if(separator>=0)add(2+[...text.slice(0,separator+2)].length,length,'warn',TONE_FG.warn);}
   else if(tone==='diagnostic-cont'||tone==='note')add(2,length,'warn',TONE_FG.warn);
   else if(Object.hasOwn(TONE_FG,tone))add(2,length,tone,TONE_FG[tone]);
  }
  else if(source>noticeStart&&source<noticeStart+noticeLines.length)add(0,length,'warn',TONE_FG.warn);
  else if(position.length&&source===heading.length+entries.length)add(0,length,'position',[110,130,120]);
  else if(footer.length&&source===lines.length-1){let start=0;for(const segment of visible[line].split(/( · )/)){const end=start+[...segment].length;add(start,end,segment===' · '?'hintSep':'hint',segment===' · '?[70,95,85]:[150,170,160]);start=end;}}
  else if(footer.length>1&&source===lines.length-2)add(0,length,'rule',[36,140,106]);
  let visibleRuns=runs;
  if(isHovered){
   if(padding){
    visible[line]+=' '.repeat(padding);
    lineLength+=padding;
   }
   const from=hasHoverRange?Math.max(0,hover.from):0,to=hasHoverRange?Math.min(length,hover.to):lineLength;
   visibleRuns=hoverRuns(runs,from,to);
  }
  if(visibleRuns.length)styles.push({line,runs:visibleRuns});
 }
 const selectionEnabled=Number.isInteger(selected)&&selected>=0&&selected<entries.length&&selectedLine<bodyEnd&&fitted[selectedLine].complete;
 const rowAt=indices.map(index=>fitted[index].complete?(entryIndices[index-heading.length]??null):null);
 return{text:visible.join('\n'),selectionEnabled,styles,rowAt};
}
