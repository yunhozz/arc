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
 const bw=w+4,c=Math.floor(bw/2),X=[c,bw+2+c,2*(bw+2)+c];
 const left=X.map(x=>x-c),right=left.map(x=>x+bw-1);
 const hubRow=height+3,lowerLabelRow=2*height+6;
 return {w,bw,c,X,M:X[1],left,right,height,hubRow,lowerLabelRow};
}

export function flowSteps({bw,X,M,left,right,height,hubRow,lowerLabelRow},index){
 const column=index%3,target=X[column],lower=index>=3;
 const offset=lower?1:-1;
 const busRow=hubRow+offset,jointRow=hubRow+2*offset,outerRow=lower?lowerLabelRow:0;
 const steps=[],direction=Math.sign(target-M);
 for(let col=M;col!==target;col+=direction)steps.push([[busRow,col]]);
 steps.push([[busRow,target]],[[jointRow,target]]);

 const perimeterArm=(edge,side)=>{
  const arm=[];
  for(let col=target+side;col!==edge+side;col+=side)arm.push([jointRow,col]);
  for(let row=jointRow+offset;row!==outerRow;row+=offset)arm.push([row,edge]);
  arm.push([outerRow,edge]);
  for(let col=edge-side;arm.length<bw+height;col-=side)arm.push([outerRow,col]);
  return arm;
 };
 const L=perimeterArm(left[column],-1),R=perimeterArm(right[column],1);
 for(let k=0;k<L.length;k++){
  const [row,col]=L[k],opposite=R[k];
  steps.push(row===opposite[0]&&col===opposite[1]?[L[k]]:[L[k],opposite]);
 }
 return steps;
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
 const steps=flowSteps(geometry,index);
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
 const {hubRow,M}=geometry;
 if(spark)colors[hubRow].set(M-7,headStyle);

 for(const [row,line] of lines.entries()){
  if(!colors[row].size)continue;
  // Path coordinates are terminal cells. Spans are indexed by code point.
  const overrides=new Map();
  let col=0,index=0;
  for(const glyph of line.text){
   const style=colors[row].get(col);
   if(style&&(/[\u2500-\u257f]/u.test(glyph)||(row===hubRow&&glyph==='✦')))overrides.set(index,style);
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

function card(value,{w,bw,c,height},selected,lower){
 const [topLeft,topRight,bottomLeft,bottomRight,h,v]=selected?'┏┓┗┛━┃':'╭╮╰╯─│';
 const label=(selected?'> ':'')+value.label;
 const border=selected?value.strong:{...(value.blocked?warn:value.accent),dim:true};
 const left=lower?bottomLeft:topLeft,right=lower?bottomRight:topRight;
 const tail=' '+h.repeat(bw-cells(label)-5)+right;
 const labelLine=selected?[[left+h+' '+label+tail,border]]:[
  [left+h,border],[' '],[label,value.strong],[tail,border],
 ];
 const joint=lower?(selected?'┷':'┴'):(selected?'┯':'┬');
 const jointLine=[
  [(lower?topLeft:bottomLeft)+h.repeat(c-1)+joint+h.repeat(bw-c-2)+(lower?topRight:bottomRight),border],
 ];
 const content=text=>[[v,border],[' '+text+' '.repeat(w+1-cells(text))],[v,border]];
 const body=Array.from({length:height},(_,row)=>content(value.content[row]??''));
 return lower?[jointLine,...body,labelLine]:[labelLine,...body,jointLine];
}

export function diagramRows(roleRows,{columns=80,rows=24,selectedRole,blink,blocked=new Set(),footerRows=6,registry=installerRegistryOf(),flowElapsed=null}={}){
 if(columns<40||rows<16)return viewportGuard({columns,rows});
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
 if(cap<18)return compactDiagram(values,columns-3);
 let width=20;
 for(const {label,platform,model,effortSuffix} of values){
  const nonModelWidth=Math.max(cells(label)+6,cells(platform));
  if(Math.max(nonModelWidth,cells(effortSuffix.slice(1)))>cap)return compactDiagram(values,columns-3);
  width=Math.max(width,nonModelWidth,cells(model+effortSuffix));
 }
 width=Math.min(width,cap);
 const cards=values.map(value=>({...value,content:[value.platform,...modelLines(value.model,value.effortSuffix,width)]}));
 const height=Math.max(2,...cards.map(value=>value.content.length));
 if(2*height+7+footerRows+5>rows)return compactDiagram(values,columns-3);

 const geometry=cardGeometry(width,height),{X,M,lowerLabelRow}=geometry,selected=cards[selectedRole];
 const group=start=>{
  const groupCards=cards.slice(start,start+3).map((value,index)=>card(value,geometry,start+index===selectedRole,start===3));
  return Array.from({length:height+2},(_,row)=>diagramLine(groupCards.flatMap((lines,index)=>index?[['  '],...lines[row]]:lines[row])));
 };
 const bus=(lower)=>{
  const chars=Array(X[2]-X[0]+1).fill('─');
  chars[0]=lower?'╭':'╰';chars[M-X[0]]='┼';chars[chars.length-1]=lower?'╮':'╯';
  const route=selected&&(selectedRole>=3)===lower;
  if(!route)return diagramLine([[' '.repeat(X[0])],[chars.join('')]]);
  const target=X[selectedRole%3],from=Math.min(M,target)-X[0],to=Math.max(M,target)-X[0]+1;
  return diagramLine([
   [' '.repeat(X[0])],[chars.slice(0,from).join('')],
   [chars.slice(from,to).join(''),selected.blocked?warnStrong:defaultBold],[chars.slice(to).join('')],
  ]);
 };
 const lines=[
  ...group(0),bus(false),diagramLine([[' '.repeat(M-7)],['✦',defaultBold],[' '],['Orchestrator',defaultBold]]),
  bus(true),...group(3),
 ];
 if(selected&&Number.isFinite(flowElapsed))paintFlow(lines,geometry,selectedRole,selected.strong,flowElapsed);
 return {...result('full',lines),selectedRow:selected?(selectedRole<3?0:lowerLabelRow):undefined};
}
