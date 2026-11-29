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

export function cardGeometry(w){
 const bw=w+4,c=Math.floor(bw/2),X=[c,bw+2+c,2*(bw+2)+c];
 const left=X.map(x=>x-c),right=left.map(x=>x+bw-1);
 return {w,bw,c,X,M:X[1],left,right};
}

export function flowSteps({bw,X,M,left,right},index){
 const column=index%3,target=X[column],lower=index>=3;
 const busRow=lower?6:4,jointRow=lower?7:3,outerRow=lower?10:0;
 const steps=[],direction=Math.sign(target-M);
 for(let col=M;col!==target;col+=direction)steps.push([[busRow,col]]);
 steps.push([[busRow,target]],[[jointRow,target]]);

 const perimeterArm=(edge,side)=>{
  const arm=[];
  for(let col=target+side;col!==edge+side;col+=side)arm.push([jointRow,col]);
  const vertical=lower?1:-1;
  for(let row=jointRow+vertical;row!==outerRow;row+=vertical)arm.push([row,edge]);
  arm.push([outerRow,edge]);
  for(let col=edge-side;arm.length<bw+2;col-=side)arm.push([outerRow,col]);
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
const link={role:'diagramLink',fg:[36,140,106]};
const warn={role:'diagramWarn',fg:[251,191,36]};
const warnStrong={...warn,role:'diagramWarnStrong',bold:true};
const sparkle={role:'sparkle',fg:[110,231,183]};
const hub={...sparkle,role:'hub',bold:true};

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
 if(spark)colors[5].set(geometry.M-7,headStyle);

 for(const [row,line] of lines.entries()){
  if(!colors[row].size)continue;
  // Path coordinates are terminal cells. Spans are indexed by code point.
  const overrides=new Map();
  let col=0,index=0;
  for(const glyph of line.text){
   const style=colors[row].get(col);
   if(style&&(/[\u2500-\u257f]/u.test(glyph)||(row===5&&glyph==='✦')))overrides.set(index,style);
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

function card(value,{w,bw,c},selected,lower){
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
  [(lower?topLeft:bottomLeft)+h.repeat(c-1),border],
  [joint,selected?value.strong:link],
  [h.repeat(bw-c-2)+(lower?topRight:bottomRight),border],
 ];
 const model=shorten(value.model,w);
 const modelLine=[[v,border],[' '+model+' '.repeat(w+1-cells(model))],[v,border]];
 const detail=value.platform+' · '+value.effort;
 const detailLine=[
  [v,border],[' '],[value.platform,value.accent],[' '],['· '+value.effort,muted],
  [' '.repeat(w+1-cells(detail))],[v,border],
 ];
 return lower?[jointLine,modelLine,detailLine,labelLine]:[labelLine,modelLine,detailLine,jointLine];
}

export function diagramRows(roleRows,{columns=80,rows=24,selectedRole,blink,blocked=new Set(),footerRows=6,registry=installerRegistryOf(),flowElapsed=null}={}){
 if(columns<40||rows<16)return viewportGuard({columns,rows});
 const values=roleRows.map(({role,platform,model,effort},index)=>{
  const id=platform,accent=platformAccent(id),isBlocked=blocked.has(index);
  return {
   label:escapeTerminalText(role)+(isBlocked?' !':''),blocked:isBlocked,
   platform:escapeTerminalText(platformLabel(id,registry)),model:escapeTerminalText(model),effort:escapeTerminalText(effort),
   accent:{role:accent.role,fg:accent.rgb},
   strong:isBlocked?warnStrong:{role:accent.strong,fg:accent.rgb,bold:true},
  };
 });
 const cap=Math.floor((columns-3-4)/3)-4;
 const nonModelWidth=Math.max(0,...values.map(value=>Math.max(cells(value.label)+6,cells(value.platform+' · '+value.effort))));
 const w=Math.min(Math.max(20,nonModelWidth,...values.map(value=>cells(value.model))),cap);
 if(cap<18||nonModelWidth>cap||columns-3<3*(w+4)+4||11+footerRows+5>rows){
  return compactDiagram(values,columns-3);
 }

 const geometry=cardGeometry(w),{X,M}=geometry,selected=values[selectedRole];
 const group=start=>{
  const cards=values.slice(start,start+3).map((value,index)=>card(value,geometry,start+index===selectedRole,start===3));
  return Array.from({length:4},(_,row)=>diagramLine(cards.flatMap((lines,index)=>index?[['  '],...lines[row]]:lines[row])));
 };
 const bus=(lower)=>{
  const chars=Array(X[2]-X[0]+1).fill('─');
  chars[0]=lower?'╭':'╰';chars[M-X[0]]='┼';chars[chars.length-1]=lower?'╮':'╯';
  const route=selected&&(selectedRole>=3)===lower;
  if(!route)return diagramLine([[' '.repeat(X[0])],[chars.join(''),link]]);
  const target=X[selectedRole%3],from=Math.min(M,target)-X[0],to=Math.max(M,target)-X[0]+1;
  return diagramLine([
   [' '.repeat(X[0])],[chars.slice(0,from).join(''),link],
   [chars.slice(from,to).join(''),selected.strong],[chars.slice(to).join(''),link],
  ]);
 };
 const lines=[
  ...group(0),bus(false),diagramLine([[' '.repeat(M-7)],['✦',sparkle],[' '],['Orchestrator',hub]]),
  bus(true),...group(3),
 ];
 if(selected&&Number.isFinite(flowElapsed))paintFlow(lines,geometry,selectedRole,selected.strong,flowElapsed);
 return result('full',lines);
}
