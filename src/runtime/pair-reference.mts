import {constants} from 'node:fs';
import path from 'node:path';
import {openNoFollow} from './host-native.mjs';

const PAIR_FILE='pair-collaboration-common.md';
const TDD_FILE='superpowers/test-driven-development.md';
const anchorLine=(id:string)=>`<a id="${id}"></a>`;

/** The heading level of each line, or 0. A line inside a code fence is no heading. */
function headingLevels(lines:string[]):number[] {
 let fence:string|null=null;
 return lines.map(line=>{
  const mark=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  if(mark && fence===null)fence=mark;
  else if(mark && fence!==null && mark[0]===fence[0] && mark.length>=fence.length)fence=null;
  return mark || fence!==null?0:/^(#{1,6}) /.exec(line)?.[1].length??0;
 });
}

/** From the heading after the anchor to the line before the next heading of the same or a higher level. */
function sectionRange(lines:string[],levels:number[],anchor:string):[number,number]|null {
 const mark=lines.indexOf(anchorLine(anchor));
 const start=mark<0?-1:lines.findIndex((line,index)=>index>mark && line.trim()!=='');
 if(start<0 || !levels[start])return null;
 const next=levels.findIndex((level,index)=>index>start && level>0 && level<=levels[start]);
 let end=next<0?lines.length:next;
 // The anchor of the next section stands above its heading.
 while(end>start+1 && (lines[end-1].trim()==='' || /^<a id="[^"]+"><\/a>$/.test(lines[end-1])))end--;
 return [start,end];
}

/** The text of one section, without the subsection `without`. Null when either is missing. */
export function referenceSection(text:string,anchor:string,without?:string):string|null {
 const lines=text.split(/\r?\n/),levels=headingLevels(lines),section=sectionRange(lines,levels,anchor);
 if(!section)return null;
 const [start,end]=section;
 if(without===undefined)return lines.slice(start,end).join('\n');
 const removed=sectionRange(lines,levels,without);
 if(!removed || removed[0]<=start || removed[1]>end)return null;
 return [...lines.slice(start,lines.indexOf(anchorLine(without))),...lines.slice(removed[1]+1,end)].join('\n');
}

async function readReference(filename:string):Promise<string> {
 const file=await openNoFollow(filename,constants.O_RDONLY|constants.O_NONBLOCK);
 try {
  if(!(await file.stat()).isFile())throw Error('Not a regular file');
  return await file.readFile('utf8') as string;
 } finally {await file.close();}
}

const attached=(filename:string,part:string,text:string)=>
 [`# ${filename}`,'',`ARC attached ${part} from the installed copy. Reading it here is the same as reading that file.`,'',text.trim()].join('\n');

/** What a bridge member must have read, from the references installed for the host of the pair. Null when a part cannot be read. */
export async function loadPairReferences({hostHome,role}:{hostHome:string;role:string}):Promise<string|null> {
 const at=(name:string)=>path.join(hostHome,'skills','arc','references',name);
 try {
  const common=await readReference(at(PAIR_FILE));
  const roles=referenceSection(common,'pair-roles'),messages=referenceSection(common,'pair-messages','pair-messages-token');
  if(roles===null || messages===null)return null;
  const parts=[attached(at(PAIR_FILE),'Pair roles and Pair messages, without the steps of a role with a token,',roles+'\n\n'+messages)];
  if(role==='arc_implementer')parts.push(attached(at(TDD_FILE),'the whole text',await readReference(at(TDD_FILE))));
  return parts.join('\n\n');
 } catch {return null;}
}
