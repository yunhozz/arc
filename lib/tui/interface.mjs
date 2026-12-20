import {navigationHint,statusSpans,platformStatusSpans,wrapDetailRow,wrapDetailRows,wordmarkRows,fitChoiceRow} from './render.mjs';

function goHome(){throw Object.assign(Error('Return home'),{code:'ARC_TUI_HOME'});}
function interrupted(){return Object.assign(Error('Session interrupted'),{code:'ARC_CANCELLED'});}
function menuTarget(rendered,point,{body,choiceIndices,actionCount}){
 const row=point.row-(rendered.originRow??0),index=rendered.rowAt?.[row];
 if(index==null)return null;
 let action,range;
 if(body){
  const value=body.rowActions?.[index],textCol=point.col-2;
  if(Array.isArray(value)){
   range=value.find(({from,to})=>from<=textCol&&textCol<to);
   action=range?.action;
  }else action=value;
 }else action=choiceIndices[index];
 if(!Number.isInteger(action)||action<0||action>=actionCount)return null;
 return range?{action,row,from:range.from+2,to:range.to+2}:{action,row};
}
function textTarget(rendered,point){
 const row=point.row-(rendered.originRow??0),index=rendered.rowAt?.[row];
 return index===2||index===3?{action:index,row}:null;
}
function sameTarget(a,b){return a?.action===b?.action&&a?.row===b?.row&&a?.from===b?.from&&a?.to===b?.to;}
function menuHover(target,rendered,body){
 if(target.from===undefined)return{row:target.row};
 const {action,from,to}=target,rows=[];
 for(const [line,index] of rendered.rowAt.entries()){
  if(index==null)continue;
  const ranges=body?.rowActions?.[index];
  if(Array.isArray(ranges)&&ranges.some(range=>range.action===action&&range.from+2===from&&range.to+2===to))rows.push(line);
 }
 return{rows,from,to};
}
function directionOf(event){return event.name==='wheel'?event.direction:event.name;}
export function createTuiInterface(session,{input,controller}={}){
 async function event(){const e=await session.nextEvent();if(e.name==='interrupt')throw interrupted();if(e.name==='eof')throw Object.assign(Error('Session closed'),{code:'ARC_TUI_EOF'});if(e.name==='error')throw e.error;return e;}
 async function menu(title,rows,{selected=0,info=[],infoTones,infoSpans,infoFallback,choiceSpans,infoAfterRows=false,rowsAfterInfo,gapAfterRow,formatRow,titleDetails,rowTones,notice=[],fitRows=false,backRow=false,actionKinds,backLabel='back',wordmark=false,version,renderBody,onHorizontal,onVertical,refreshMs,hint='menu'}={}){
  const actions=backRow?[...rows,'Back']:rows,kinds=rows.map((_,index)=>actionKinds?.[index]);if(backRow)kinds.push('cancel');
  const requestedGaps=Array.isArray(gapAfterRow)?gapAfterRow:[gapAfterRow];
  const gaps=[...new Set(requestedGaps.filter(index=>Number.isInteger(index)&&index>=0&&index<actions.length-1))].sort((a,b)=>a-b);
  selected=actions.length?Math.max(0,Math.min(selected,actions.length-1)):0;
  const animate=wordmark&&session.frameMs>0,pulse=typeof onHorizontal==='function'&&session.motion===true,tickMs=animate||pulse?session.frameMs:refreshMs;
  let pending,settled,wake,timer,pointer,rendered,hover=null,blink=true,frame=0,blinkElapsed=0,repainting=false,ticking=false,due=false;
  try{while(true){
   const viewport=session.viewport(),display=actions,displayIndex=selected;
   const state={selected,...viewport},details=typeof info==='function'?info(state):info;
   const heading=titleDetails?.({...state,frame});
   function buildInformation(info,infoTones,infoSpans){
    const information=[],tones=[],spans=[];
    for(const [index,row] of info.entries()){
     const wrapped=wrapDetailRow(row,viewport.columns),tone=typeof infoTones==='function'?infoTones(index):infoTones?.[index];
     const states=infoSpans?.(index)??(tone==='status'?statusSpans(row):tone==='platform-status'?platformStatusSpans(row):undefined);
     for(const [line,{text,from,to,prefix}] of wrapped.entries()){
      information.push(text);tones.push(line&&tone==='diagnostic'?'diagnostic-cont':tone);
      spans.push(states?.filter(span=>span.from<to&&span.to>from).map(span=>({...span,from:Math.max(span.from,from)-from+prefix,to:Math.min(span.to,to)-from+prefix}))??(infoSpans?undefined:[]));
     }
    }
    while(information.at(-1)===''){information.pop();tones.pop();if(infoAfterRows)spans.pop();}
    if(!infoAfterRows&&information.length){information.push('');tones.push(undefined);}
    return{information,tones,spans};
   }
   let {information,tones,spans}=buildInformation(details,infoTones,infoSpans);
   const notices=typeof notice==='function'?notice({selected,...viewport}):notice,noticeRows=wrapDetailRows(notices,viewport.columns);while(noticeRows.at(-1)==='')noticeRows.pop();
   const tailRows=infoAfterRows&&Number.isInteger(rowsAfterInfo)?rowsAfterInfo:undefined;
   let available=viewport.rows-(wordmark?wordmarkRows(viewport):heading?.rule?2:1)-noticeRows.length-4;
   // A notice removes the blank footer line, so the first notice row uses that spare when every row fits.
   if(tailRows!==undefined&&noticeRows.length&&display.length<=available+1)available++;
   const useFallback=infoFallback&&!infoAfterRows&&!renderBody&&information.length+actions.length>available;
   if(useFallback)({information,tones,spans}=buildInformation(infoFallback.info,infoFallback.infoTones));
   if(tailRows!==undefined){
    const slots=Math.max(0,available-display.length),hadInfo=information.length>0,kept=Math.max(0,slots-1);
    information.splice(kept);tones.splice(kept);spans.splice(kept);
    if(hadInfo&&slots>0){information.push('');tones.push(undefined);spans.push([]);}
   }else if(infoAfterRows)information.splice(Math.max(0,available-display.length));
   // Show all optional blank lines only when every row still fits.
   const visibleGaps=available-information.length>=display.length+gaps.length?gaps:[];
   const capacity=Math.max(1,available-information.length-visibleGaps.length),offset=Math.max(0,Math.min(displayIndex-capacity+1,display.length-capacity));
   const visible=display.slice(offset,offset+capacity).map((row,index)=>{
    const action=offset+index;
    const label=action<rows.length&&formatRow?formatRow(row,{...state,frame,action}):row;
    return fitRows?fitChoiceRow(label,viewport.columns):label;
   });
   // In the opt-in layout Back remains below the information, if visible.
   const tail=tailRows??Number(backRow),before=infoAfterRows?visible.length-Math.max(0,offset+visible.length-Math.max(offset,actions.length-tail)):0;
   const gapPositions=visibleGaps.map(index=>index+1-offset),beforeGap=before+gapPositions.filter(index=>index<=before).length;
   const withGap=choices=>{
    if(!gapPositions.length)return choices;
    const spaced=[...choices];
    for(const [added,index] of gapPositions.entries())spaced.splice(index+added,0,undefined);
    return spaced;
   };
   const arrange=(choices,details)=>{const all=withGap(choices);return[...all.slice(0,beforeGap),...details,...all.slice(beforeGap)];};
   const blankInfo=information.map(()=>undefined),choiceIndices=arrange(visible.map((_,index)=>offset+index),blankInfo);
   const screen={title,wordmark,version,frame,notices,rows:visibleGaps.length?arrange(visible,information).map(row=>row??''):arrange(visible,information),selected:actions.length?choiceIndices.indexOf(displayIndex):undefined,hint:navigationHint(hint,{backLabel,horizontal:typeof onHorizontal==='function'}),...(display.length>capacity?{position:(offset+1)+'-'+Math.min(offset+capacity,display.length)+'/'+display.length}:{})};
   if(heading)screen.titleDetails=heading;
   if(infoAfterRows)screen.infoAfterRows=true;
   if((useFallback?infoFallback.infoTones:infoTones)||rowTones){screen.rowTones=arrange(visible.map((_,index)=>rowTones?.[offset+index]),tones.slice(0,information.length));screen.rowStatusSpans=spans;}
   if(backRow||actionKinds)screen.rowKinds=arrange(kinds.slice(offset,offset+capacity),blankInfo);
   const body=renderBody?.({selected,blink,frame,motion:session.motion===true,...viewport});
   if((!useFallback&&infoSpans)||(!body&&choiceSpans)){
    screen.rowSpans=arrange(visible.map((_,index)=>body?undefined:choiceSpans?.(offset+index,{...state,frame})),information.map((_,index)=>spans[index]));
   }
   if(body){delete screen.rowTones;delete screen.rowStatusSpans;delete screen.rowKinds;if(body.rowKinds)screen.rowKinds=body.rowKinds;if(body.rowSpans)screen.rowSpans=body.rowSpans;screen.rows=body.rows;screen.selected=body.selected;screen.showSelection=body.showSelection;screen.compactFooter=body.compactFooter;if(Object.hasOwn(body,'notices'))screen.notices=body.notices;if(Object.hasOwn(body,'position'))screen.position=body.position;if(typeof body.hint==='string')screen.hint=body.hint;}
   const targets={body,choiceIndices,actionCount:actions.length};
   const repaint=session.repaint??session.render;
   if(hover)screen.hover=menuHover(hover,rendered,body);
   rendered=(repainting?repaint:session.render).call(session,screen);
   if(ticking&&pointer){
    const target=menuTarget(rendered,pointer,targets);
    const overlay=target?menuHover(target,rendered,body):undefined;
    const rows=overlay?.rows,previousRows=screen.hover?.rows;
    if(!sameTarget(hover,target)||(rows&&(rows.length!==previousRows?.length||rows.some((line,index)=>line!==previousRows[index])))){
     hover=target;
     const updated={...screen};
     if(overlay)updated.hover=overlay;else delete updated.hover;
     rendered=repaint.call(session,updated);
    }
   }
   ticking=false;
   repainting=false;
   let e;
   while(true){
    pending??=event().then(e=>{settled={e};wake?.();},error=>{settled={error};wake?.();});
    if(tickMs>0){
     if(!settled&&!due)await new Promise(resolve=>{wake=resolve;timer??=setTimeout(()=>{timer=undefined;due=true;wake?.();},tickMs);});
     wake=undefined;
     if(!settled)break;
    }else await pending;
    if(Object.hasOwn(settled,'error'))throw settled.error;
    e=settled.e;pending=undefined;settled=undefined;
    if(e.name!=='move')break;
    pointer=e;
    const target=menuTarget(rendered,pointer,targets);
    if(sameTarget(hover,target)){e=undefined;continue;}
    hover=target;
    repainting=true;
    break;
   }
   if(!e){
    due=false;
    if(animate||pulse||titleDetails)frame++;
    if(refreshMs>0){blinkElapsed+=tickMs;while(blinkElapsed>=refreshMs){blink=!blink;blinkElapsed-=refreshMs;}}
    repainting=true;ticking=true;
    continue;
   }
   if(e.name==='move')continue;
   if(timer!==undefined){clearTimeout(timer);timer=undefined;}
   hover=null;pointer=undefined;
   const direction=directionOf(e);
   if(e.name==='click'){
    const target=menuTarget(rendered,e,targets);
    if(target)return backRow&&target.action===rows.length?null:target.action;
   }else if((direction==='up'||direction==='down')&&actions.length){
    const nextSelected=onVertical?.({direction,selected,...viewport});
    if(Number.isInteger(nextSelected)&&nextSelected>=0&&nextSelected<actions.length)selected=nextSelected;
    // An undefined vertical result uses linear navigation. An undefined horizontal result keeps the selection.
    else selected=direction==='up'?(selected+actions.length-1)%actions.length:(selected+1)%actions.length;
   }else if((e.name==='left'||e.name==='right')&&onHorizontal){
    const nextSelected=onHorizontal({direction:e.name,selected,...viewport});
    if(Number.isInteger(nextSelected)&&nextSelected>=0&&nextSelected<actions.length)selected=nextSelected;
   }else if(e.name==='escape'){if(backLabel==='exit')return null;goHome();}
   else if(e.name==='enter'&&actions.length&&rendered.selectionEnabled!==false)return backRow&&selected===rows.length?null:selected;
  }}finally{if(timer!==undefined)clearTimeout(timer);}
 }
 async function text(title,initial=''){
  let value=initial,selected=2,hover=null,repainting=false;
  while(true){
   const screen={title,mode:'text',rows:[value,'','Save','Back',''],rowKinds:[undefined,undefined,'confirm','cancel',undefined],selected,hint:navigationHint('text')};
   if(hover)screen.hover={row:hover.row};
   const rendered=(repainting?(session.repaint??session.render):session.render).call(session,screen);
   let e,target;
   do{
    e=await event();
    target=e.name==='move'?textTarget(rendered,e):null;
   }while(e.name==='move'&&sameTarget(hover,target));
   hover=target;
   repainting=e.name==='move';
   if(repainting)continue;
   const direction=directionOf(e);
   if(e.name==='text'||e.name==='paste')value+=e.text;
   else if(e.name==='backspace')value=[...value].slice(0,-1).join('');
   else if(e.name==='click'){const target=textTarget(rendered,e);if(target)selected=target.action;}
   else if(direction==='up'||direction==='down')selected=selected===2?3:2;
   else if(e.name==='escape')goHome();
   else if(e.name==='enter'&&rendered.selectionEnabled!==false)return selected===2?value:null;
  }
 }
 async function page(title,rows){
  let offset=0;
  while(true){const viewport=session.viewport(),wrapped=wrapDetailRows(rows,viewport.columns),size=Math.max(1,viewport.rows-4),last=Math.max(0,wrapped.length-size);
   offset=Math.min(offset,last);const slice=wrapped.slice(offset,offset+size);
   session.render({title,mode:'page',rows:slice,position:`${offset+1}-${Math.min(offset+size,wrapped.length)}/${wrapped.length}`,hint:navigationHint('page')});
   let e;
   do{e=await event();}while(e.name==='move');
   const direction=directionOf(e),step=e.name==='wheel'?3:1;
   if(direction==='down')offset=Math.min(last,offset+step);else if(direction==='up')offset=Math.max(0,offset-step);else if(e.name==='escape')goHome();else if(e.name==='enter')return true;
  }
 }
 async function busy(action,title='Working'){let frame=0,timer;const screen={title,mode:'busy',rows:[],hint:navigationHint('busy'),frame};session.render(screen);session.setBusy(true);const wasFlowing=input?.readableFlowing;const abort=()=>{if(!controller?.signal.aborted)controller?.abort();},onData=chunk=>{if(String(chunk).includes('\x03')||String(chunk).includes('\x04'))abort();};input?.on('data',onData);input?.prependListener('end',abort);input?.prependListener('close',abort);try{if(input?.readableEnded||input?.destroyed){abort();throw interrupted();}if(controller?.signal.aborted)throw interrupted();if(session.frameMs>0)timer=setInterval(()=>{try{(session.repaint??session.render).call(session,{...screen,frame:++frame});}catch{clearInterval(timer);}},session.frameMs);const result=await (session.frameMs>0?Promise.resolve().then(action):action());if(controller?.signal.aborted){if(typeof result?.code!=='number')throw interrupted();return{...result,code:130,interrupted:true};}return result;}catch(error){if(controller?.signal.aborted&&(['ARC_CANCELLED','ARC_NPM_CANCELLED','ARC_ACQUISITION_CANCELLED','ARC_INSTALL_CANCELLED','ABORT_ERR'].includes(error?.code)||error?.name==='AbortError'))throw interrupted();throw error;}finally{clearInterval(timer);input?.removeListener('data',onData);input?.removeListener('end',abort);input?.removeListener('close',abort);if(wasFlowing!==true)input?.pause?.();session.setBusy(false);session.discardInput();}}
 return{menu,text,page,busy};
}
