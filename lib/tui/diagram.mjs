import {mixColor,platformAccent} from '../color/palette.mjs';
import {installerRegistryOf,platformLabel} from '../platforms/index.mjs';
import {escapeTerminalText,cellWidth,wrapDetailRows} from './render.mjs';

const cells=value=>[...value].reduce((total,character)=>total+cellWidth(character),0);

function shorten(value,limit){
 if(cells(value)<=limit)return value;
 const suffix=cells('…')<=limit?'…':'';let result='',used=0;
 for(const character of value){
  const size=cellWidth(character);
  if(used+size>Math.max(0,limit-cells(suffix)))break;
  result+=character;used+=size;
 }
 return result+suffix;
}

function viewportGuard({columns,rows}){
 const availableRows=Math.max(0,rows-1),availableColumns=columns-3;
 const wrap=value=>availableColumns===1?[...value]:wrapDetailRows([value],columns);
 const full=wrap('Menu requires 40 columns and 16 rows.'),short=wrap('Requires 40x16.'),minimum=wrap('40x16');
 const guidance=full.length<=availableRows?full:short.length<=availableRows?short:minimum;
 const visible=guidance.slice(0,availableRows);
 return {mode:'guard',rows:visible,rowSpans:visible.map(()=>[])};
}

export function cardGeometry(w,height=2){
 const bw=w+4,g=2,j=bw-4,o=Math.floor((bw+g)/2),D=bw+g+j;
 const h=height,S=h+2,k=Math.max(2,Math.ceil(S/2)),H=S+k,T=H-Math.floor(S/2);
 const upperBusRow=S,lowerBusRow=H+k,lowerTopRow=lowerBusRow+1;
 const left=[0,o,o+bw+g,0,bw+g,2*(bw+g)];
 const top=[T,0,0,lowerTopRow,lowerTopRow,lowerTopRow];
 return {w,bw,g,j,o,D,h,S,k,H,T,upperBusRow,lowerBusRow,lowerTopRow,left,top};
}

export function flowSteps({bw,j,D,H,S,upperBusRow,lowerBusRow,left,top},index){
 const steps=[],upper=index===1||index===2;
 const start=left[index],end=start+bw-1,first=top[index],last=first+S-1;
 const target=index===0?end:start+j;
 const entryRow=index===0?H:upper?last:first;
 if(index===0){
  for(let col=D-9;col>=bw;col--)steps.push([[H,col]]);
 }else{
  const busRow=upper?upperBusRow:lowerBusRow;
  const vertical=upper?-1:1,horizontal=Math.sign(target-D);
  for(let row=H+vertical;row!==busRow;row+=vertical)steps.push([[row,D]]);
  for(let col=D;col!==target;col+=horizontal)steps.push([[busRow,col]]);
  steps.push([[busRow,target]]);
 }
 steps.push([[entryRow,target]]);

 const ring=[];
 for(let col=start;col<end;col++)ring.push([first,col]);
 for(let row=first;row<last;row++)ring.push([row,end]);
 for(let col=end;col>start;col--)ring.push([last,col]);
 for(let row=last;row>first;row--)ring.push([row,start]);
 const entry=ring.findIndex(([row,col])=>row===entryRow&&col===target);
 const side=upper?1:-1;
 for(let offset=1;offset<=ring.length/2;offset++){
  const a=ring[(entry+side*offset+ring.length)%ring.length];
  const b=ring[(entry-side*offset+ring.length)%ring.length];
  steps.push(a===b?[a]:[a,b]);
 }
 return steps;
}

const flowStepsMemo=new WeakMap();

function stepsOf(geometry,index){
 let byIndex=flowStepsMemo.get(geometry);
 if(!byIndex){
  byIndex=new Map();
  flowStepsMemo.set(geometry,byIndex);
 }
 if(!byIndex.has(index))byIndex.set(index,flowSteps(geometry,index));
 return byIndex.get(index);
}

export function flowPhase(T,elapsed){
 const F=Math.ceil(T/3),period=F+4,p=elapsed%period;
 if(p>=F)return {F,period,p,head:[],tail1:[],tail2:[],spark:false};
 const step=q=>q<0?-1:Math.min(T-1,3*q+2);
 const range=(from,to)=>Array.from({length:to-from},(_,offset)=>from+offset);
 const current=step(p),previous=step(p-1);
 return {
  F,period,p,head:[current],tail1:range(previous+1,current),
  tail2:range(step(p-2)+1,previous+1),spark:p<2,
 };
}

const muted={role:'diagramMuted',fg:[128,128,128]};
const warn={role:'diagramWarn',fg:[251,191,36]};
const warnStrong={...warn,role:'diagramWarnStrong',bold:true};
// This existing role maps to SGR 1 in 16-color mode. Leaving fg unset uses the terminal foreground.
const defaultBold={role:'accentOtherStrong',bold:true};

// The terminal applies spans by code point. Layout widths use terminal cells.
function diagramLine(parts,limit){
 let text='',length=0;
 const spans=[];
 for(const [part,style] of parts){
  text+=part;
  const end=length+[...part].length;
  if(style&&end>length)spans.push({from:length,to:end,...style});
  length=end;
 }
 if(limit===undefined)return {text,spans};
 const clipped=shorten(text,limit),end=[...clipped].length;
 return {text:clipped,spans:spans.filter(span=>span.from<end).map(span=>({...span,to:Math.min(span.to,end)}))};
}

function result(mode,lines){
 return {mode,rows:lines.map(line=>line.text),rowSpans:lines.map(line=>line.spans)};
}

function paintFlow(lines,geometry,index,route,elapsed){
 const steps=stepsOf(geometry,index);
 const {head,tail1,tail2,spark}=flowPhase(steps.length,elapsed);
 if(!head.length)return;
 const white=[255,255,255],colors=lines.map(()=>new Map());
 const headStyle={role:'flowHead',fg:mixColor(route.fg,white,0.7),bold:true};
 for(const [indices,style] of [
  [tail2,{role:'flowTail2',fg:mixColor(route.fg,white,0.15),code16Role:route.role}],
  [tail1,{role:'flowTail1',fg:mixColor(route.fg,white,0.4)}],
  [head,headStyle],
 ]){
  for(const step of indices)for(const [row,col] of steps[step])colors[row].set(col,style);
 }
 const {H,D}=geometry;
 if(spark)colors[H].set(D-7,headStyle);

 for(const [row,line] of lines.entries()){
  if(!colors[row].size)continue;
  // Path coordinates are terminal cells. Spans are indexed by code point.
  const overrides=new Map();
  let col=0,index=0;
  for(const glyph of line.text){
   const style=colors[row].get(col);
   if(style&&(/[\u2500-\u257f]/u.test(glyph)||(row===H&&glyph==='✦')))overrides.set(index,style);
   col+=cellWidth(glyph);
   index++;
  }
  line.spans=line.spans.flatMap(span=>{
   const runs=[];
   let from=span.from;
   for(const [index,style] of overrides){
    if(index<span.from||index>=span.to)continue;
    if(from<index)runs.push({...span,from,to:index});
    runs.push({from:index,to:index+1,...style});
    from=index+1;
   }
   if(from<span.to)runs.push({...span,from});
   return runs;
  });
 }
}

function compactDiagram(values,available){
 const width=field=>Math.max(0,...values.map(value=>cells(value[field])));
 const labelWidth=width('label'),effortWidth=width('effort');
 let platformWidth=width('platform'),modelWidth=width('model');
 const excess=()=>Math.max(0,labelWidth+platformWidth+modelWidth+effortWidth+6-available);
 modelWidth-=Math.min(excess(),Math.max(0,modelWidth-4));
 platformWidth-=Math.min(excess(),Math.max(0,platformWidth-cells('…')));
 const pad=(text,width)=>' '.repeat(width-cells(text)+2);
 const lines=values.map(value=>{
  const platform=shorten(value.platform,platformWidth),model=shorten(value.model,modelWidth);
  return diagramLine([
   [value.label,value.blocked?warn:undefined],[pad(value.label,labelWidth)],
   [platform,value.accent],[pad(platform,platformWidth)],
   [model],[pad(model,modelWidth)],[value.effort,muted],
  ],available);
 });
 return result('compact',[...lines,diagramLine([])]);
}

function modelLines(model,effortSuffix,width){
 const together=model+effortSuffix;
 if(cells(together)<=width)return [together];

 const characters=[...model],lines=[];
 let start=0;
 while(start<characters.length){
  let end=start,used=0,separator=start;
  while(end<characters.length){
   const character=characters[end],size=cellWidth(character);
   if(used+size>width)break;
   used+=size;
   end++;
   if('-/._:'.includes(character))separator=end;
  }
  if(end<characters.length&&separator>start)end=separator;
  lines.push(characters.slice(start,end).join(''));
  start=end;
 }
 if(effortSuffix){
  const last=lines.at(-1);
  if(last!==undefined&&cells(last+effortSuffix)<=width)lines[lines.length-1]=last+effortSuffix;
  else lines.push(effortSuffix.slice(1));
 }
 return lines;
}

function card(value,{w,bw,j,h,H,top},index,selected,large){
 const [tl,tr,bl,br,line,side]=selected?'┏┓┗┛━┃':'╭╮╰╯─│';
 const label=(selected?'> ':'')+value.label;
 const border=selected?value.strong:{...(value.blocked?warn:value.accent),dim:true};
 const edge=(left,right,joint,text,textStyle)=>{
  const fill=joint?line.repeat(j-1)+joint+line.repeat(bw-j-2):line.repeat(bw-2);
  if(text===undefined)return [[left+fill+right,border]];
  const tail=' '+fill.slice(3+cells(text))+right;
  if(selected)return [[left+line+' '+text+tail,border]];
  return [[left+line,border],[' '],[text,textStyle],[tail,border]];
 };
 const upper=index===1||index===2,lower=index>=3;
 const labelLine=edge(tl,tr,lower?(selected?'┷':'┴'):undefined,label,value.strong);
 const bottomLine=edge(bl,br,upper?(selected?'┯':'┬'):undefined,large?undefined:value.platform);
 const content=large?[value.platform,...value.models]:value.models;
 const body=Array.from({length:h},(_,row)=>{
  const text=content[row]??'';
  const right=index===0&&top[index]+row+1===H?(selected?'┠':'├'):side;
  return [[side,border],[' '+text+' '.repeat(w+1-cells(text))],[right,border]];
 });
 return [labelLine,...body,bottomLine];
}

const legend='→ next stage  ← fix loop  ┄ research  ✦ all handoffs via Orchestrator';

function tierRows(values,geometry,large,selectedRole){
 const {bw,j,D,H,upperBusRow,lowerBusRow,lowerTopRow,S,left,top}=geometry;
 const selected=values[selectedRole],branchStyle=selected?.blocked?warnStrong:defaultBold;
 const rows=Array.from({length:lowerTopRow+S+(large?2:0)},()=>[]);
 const put=(row,col,parts)=>rows[row].push({col,parts});
 for(const [index,value] of values.entries()){
  for(const [offset,parts] of card(value,geometry,index,selectedRole===index,large).entries()){
   put(top[index]+offset,left[index],parts);
  }
 }
 for(const [row,index] of [[1,1],[lowerTopRow+1,3],[lowerTopRow+1,4]]){
  put(row,left[index]+bw,[['─→',muted]]);
 }
 put(lowerTopRow+2,bw,[['←─',muted]]);
 put(H,bw,[['┄'.repeat(D-8-bw),selectedRole===0?branchStyle:undefined]]);
 put(H,D-7,[['✦',defaultBold],[' '],['Orchestrator',defaultBold]]);

 const bus=(row,start,end,lower,active)=>{
  const track=(lower?'╭':'╰')+'─'.repeat(D-start-1)+(lower?'┼':'┬')+
   '─'.repeat(end-D-1)+(lower?'╮':'╯');
  if(!active){
   put(row,start,[[track]]);
   return;
  }
  const target=left[selectedRole]+j;
  const from=Math.min(D,target)-start,to=Math.max(D,target)-start+1;
  put(row,start,[[track.slice(0,from)],[track.slice(from,to),branchStyle],[track.slice(to)]]);
 };
 const upperActive=selectedRole===1||selectedRole===2,lowerActive=Boolean(selected&&selectedRole>=3);
 bus(upperBusRow,left[1]+j,left[2]+j,false,upperActive);
 bus(lowerBusRow,j,left[5]+j,true,lowerActive);
 for(let row=upperBusRow+1;row<lowerBusRow;row++){
  if(row!==H)put(row,D,[['│',(row<H?upperActive:lowerActive)?branchStyle:undefined]]);
 }
 if(large)put(rows.length-1,0,[[legend,muted]]);

 const lines=rows.map(segments=>{
  let end=0;
  const parts=[];
  for(const {col,parts:segment} of segments.sort((a,b)=>a.col-b.col)){
   if(col>end)parts.push([' '.repeat(col-end)]);
   parts.push(...segment);
   end=col+segment.reduce((width,[text])=>width+cells(text),0);
  }
  return diagramLine(parts);
 });
 return {lines,geometry,selectedRole,route:selected?.strong,selectedRow:top[selectedRole]};
}

function buildDiagram(roleRows,{columns,rows,selectedRole,blocked,footerRows,registry}){
 if(columns<40||rows<16)return {mode:'guard',base:viewportGuard({columns,rows})};
 const values=roleRows.map(({role,platform,model,effort},index)=>{
  const id=platform,accent=platformAccent(id),isBlocked=blocked.has(index);
  const effortText=escapeTerminalText(effort);
  return {
   label:escapeTerminalText(role)+(isBlocked?' !':''),blocked:isBlocked,
   platform:escapeTerminalText(platformLabel(id,registry)),model:escapeTerminalText(model),effort:effortText,
   effortSuffix:effortText?' · '+effortText:'',
   accent:{role:accent.role,fg:accent.rgb},
   strong:isBlocked?warnStrong:{role:accent.strong,fg:accent.rgb,bold:true},
  };
 });
 const cap=Math.floor((columns-3-4)/3)-4;
 if(cap<20)return {mode:'compact',base:compactDiagram(values,columns-3)};
 let minimumWidth=20,mediumPlatformWidth=0,modelWidth=0;
 for(const [index,{label,platform,model,effortSuffix}] of values.entries()){
  const selectedLabelWidth=cells(label)+2,platformWidth=cells(platform);
  const labelWidth=selectedLabelWidth+(index>=3?5:4);
  minimumWidth=Math.max(minimumWidth,labelWidth,platformWidth,cells(effortSuffix.slice(1)));
  mediumPlatformWidth=Math.max(mediumPlatformWidth,platformWidth+(index===1||index===2?5:2));
  modelWidth=Math.max(modelWidth,cells(model+effortSuffix));
 }
 for(const large of [true,false]){
  const requiredWidth=large?minimumWidth:Math.max(minimumWidth,mediumPlatformWidth);
  if(requiredWidth>cap)continue;
  const width=Math.max(requiredWidth,Math.min(modelWidth,cap));
  const cards=values.map(value=>({...value,models:modelLines(value.model,value.effortSuffix,width)}));
  const height=Math.max(1,...cards.map(value=>value.models.length));
  const geometry=cardGeometry(width,height+Number(large));
  const lineCount=geometry.lowerTopRow+geometry.S+(large?2:0);
  if(lineCount+footerRows+5<=rows){
   return {mode:'full',base:tierRows(cards,geometry,large,selectedRole)};
  }
 }
 return {mode:'compact',base:compactDiagram(values,columns-3)};
}

let diagramMemo;

export function diagramRows(roleRows,{columns=80,rows=24,selectedRole,blink,blocked=new Set(),footerRows=6,registry=installerRegistryOf(),flowElapsed=null}={}){
 const key=[
  columns,rows,selectedRole,footerRows,registry,blocked.size,...[...blocked].sort((a,b)=>a-b),
  roleRows.length,...roleRows.flatMap(row=>[row.role,row.platform,row.model,row.effort]),
 ];
 if(!diagramMemo||key.length!==diagramMemo.key.length||!key.every((value,index)=>Object.is(value,diagramMemo.key[index]))){
  diagramMemo={key,...buildDiagram(roleRows,{columns,rows,selectedRole,blocked,footerRows,registry})};
 }
 const {mode,base}=diagramMemo;
 if(mode!=='full')return {...base,rows:[...base.rows],rowSpans:[...base.rowSpans]};

 const {lines,geometry,route,selectedRow}=base;
 const copy=lines.map(line=>({...line}));
 if(route&&Number.isFinite(flowElapsed))paintFlow(copy,geometry,base.selectedRole,route,flowElapsed);
 return {...result('full',copy),selectedRow};
}
