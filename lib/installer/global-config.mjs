import{languagePolicy,validateRunMode}from'./language.mjs';
import{isDeepStrictEqual}from'node:util';import{parseToml}from'../models/config.mjs';
import {extractValue} from '../../vendor/toml/dist/extract.js';
import {stringify} from '../../vendor/toml/dist/index.js';
import {parseKey} from '../../vendor/toml/dist/struct.js';
import {skipVoid} from '../../vendor/toml/dist/util.js';
import {ARC_URL_PATTERN} from '../mcp/config.mjs';
import {hostSep,splitHostPath,joinHostPath,isWithinHostPath} from '../safe-fs/path-model.mjs';
export class GlobalConfigurationError extends Error{constructor(message,options){super(message,options);this.name='GlobalConfigurationError';this.code='ARC_GLOBAL_CONFIGURATION';}}
const fail=message=>{throw new GlobalConfigurationError(message);};
const BEGIN='<!-- arc:begin -->',END='<!-- arc:end -->';
function decode(bytes){if(bytes===null)return'';if(!Buffer.isBuffer(bytes))fail('Global configuration must be read as bytes');try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail('Global file is not UTF-8; fix it or use --skip-global');}}
export function removeManagedBlock(original){return removeBlock(original,false,true);}
function removeBlock(original,consumeEol,consumeTerminalEol=false){
 const text=decode(original);
 if(/<!--\s*[A-Za-z0-9_-]+\s*:\s*begin\b[^\r\n]*managed\s+by\s+install\.py/i.test(text)||/<!--\s*(?!arc\s*:)[A-Za-z0-9_-]+\s*:\s*(?:begin|end)\b/i.test(text))fail('Unsupported prior managed markers; automatic migration is not supported');
 const begins=text.split(BEGIN).length-1,ends=text.split(END).length-1,starts=[...text.matchAll(/<!--\s*arc\b/gi)].length;
 if(starts!==begins+ends||begins!==ends||begins>1||(begins&&text.indexOf(BEGIN)>text.indexOf(END)))fail('Malformed ARC managed markers');
 let rest=text;if(begins){const start=text.indexOf(BEGIN);let stop=text.indexOf(END)+END.length;if(consumeEol||consumeTerminalEol&&/^(?:\r\n|\n)*$/.test(text.slice(stop))){if(text.slice(stop,stop+2)==='\r\n')stop+=2;else if(text[stop]==='\n')stop++;}rest=text.slice(0,start)+text.slice(stop);}
 return{content:Buffer.from(rest),changed:Boolean(begins)};
}
export function renderManagedBlock(original,body){
 const text=decode(original),eol=/\r?\n/.exec(text)?.[0]??'\n';
 const {content:removed}=removeBlock(original,true);
 const begins=text.includes(BEGIN);let rest=removed.toString('utf8');
 const outside=rest;
 if(rest&&!rest.endsWith('\n'))rest+=eol;
 const separator=!rest||rest.endsWith(eol+eol)?'':eol;
 const normalizedBody=body.replace(/\r?\n/g,eol);const block=BEGIN+eol+'## Agent Role Coordination'+eol+eol+normalizedBody+(normalizedBody.endsWith(eol)?'':eol)+END+eol;
 return{content:Buffer.from(rest+separator+block),action:original===null?'create with managed ARC block':begins?'update managed ARC block at the end':'append managed ARC block',notes:/^(#{1,6})[ \t]+(?:\d+\.[ \t]*)?(?:ARC|Agent Role Coordination)[ \t]*\r?$/im.test(outside)?['An existing ARC section outside the managed block was preserved']:[]};
}
export function renderWaitSettings(original){
 const text=decode(original);let data;try{data=parseToml(text);}catch(cause){throw new GlobalConfigurationError(`Cannot parse Codex config.toml: ${cause.message}`,{cause});}
 const wanted={min_wait_timeout_ms:120000n,default_wait_timeout_ms:300000n};const features=data.features,current=features?.multi_agent_v2;
 if(current&&typeof current==='object'&&Object.entries(wanted).every(([k,v])=>current[k]===v))return{content:Buffer.from(text),action:'unchanged'};
 const manual=reason=>({content:null,action:`skip: set [features.multi_agent_v2] wait settings manually (${reason})`});
 const lines=text.match(/[^\n]*\n|[^\n]+$/g)??[],eol=/\r?\n/.exec(text)?.[0]??'\n';
 const index=lines.findIndex(line=>/^[ \t]*\[[ \t]*features[ \t]*\.[ \t]*multi_agent_v2[ \t]*\][ \t]*(?:#[^\r\n]*)?\r?\n?$/.test(line));
 if(features!==undefined&&(!features||typeof features!=='object'||Array.isArray(features))||current!==undefined&&(!current||typeof current!=='object'||Array.isArray(current)||index<0))return manual('features.multi_agent_v2 is not its own table');
 let updated;if(index<0){let prefix=text;if(prefix&&!prefix.endsWith('\n'))prefix+=eol;if(prefix&&!prefix.endsWith(eol+eol))prefix+=eol;updated=prefix+'[features.multi_agent_v2]'+eol+Object.entries(wanted).map(([k,v])=>`${k} = ${v}${eol}`).join('');}
 else{if(!lines[index].endsWith('\n'))lines[index]+=eol;let end=lines.findIndex((line,i)=>i>index&&/^[ \t]*\[/.test(line));if(end<0)end=lines.length;const section=lines.slice(index+1,end),remaining=new Map(Object.entries(wanted));for(let i=0;i<section.length;i++){const m=/^([ \t]*(min_wait_timeout_ms|default_wait_timeout_ms)[ \t]*=[ \t]*)([^#\r\n]*?)([ \t]*(?:#[^\r\n]*)?)(\r?\n)?$/.exec(section[i]);if(m&&remaining.has(m[2])){section[i]=m[1]+remaining.get(m[2])+m[4]+(m[5]??'');remaining.delete(m[2]);}}
 let insertion=section.length;while(insertion&&!section[insertion-1].trim())insertion--;if(insertion&& !section[insertion-1].endsWith('\n'))section[insertion-1]+=eol;section.splice(insertion,0,...[...remaining].map(([k,v])=>`${k} = ${v}${eol}`));updated=[...lines.slice(0,index+1),...section,...lines.slice(end)].join('');}
 const expected=parseToml(text);expected.features??=Object.create(null);expected.features.multi_agent_v2??=Object.create(null);Object.assign(expected.features.multi_agent_v2,wanted);
 try{if(!isDeepStrictEqual(parseToml(updated),expected))return manual('automatic edit could not be verified');}catch{return manual('automatic edit could not be verified');}
 return{content:Buffer.from(updated),action:'set ARC wait settings'};
}

export function isArcUrl(url) {
  return typeof url === 'string' && url === url.trim() && ARC_URL_PATTERN.test(url);
}

export function mcpAuthorizationHeaders(headers, authorization) {
  const otherHeaders = Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'authorization');
  return Object.fromEntries([...otherHeaders, ['Authorization', authorization]]);
}

function withoutCodexArcTable(text, name) {
  // The document was already parsed. Read its declarations to locate source spans.
  const cursor = {s: text, p: 0, d: 1000, bi: true, ld: true, uk: 0};
  let section = [];
  let keptFrom = 0;
  let updated = '';
  skipVoid(cursor);
  while (cursor.p < text.length) {
    const start = text.lastIndexOf('\n', cursor.p - 1) + 1;
    let key;
    if (text[cursor.p] === '[') {
      cursor.p++;
      const arrayTable = text[cursor.p] === '[';
      if (arrayTable) cursor.p++;
      section = parseKey(cursor, 0x5d /* ] */);
      if (arrayTable) cursor.p++;
      key = section;
    } else {
      key = [...section, ...parseKey(cursor)];
      skipVoid(cursor, true, true);
      if (key.length === 1 && key[0] === 'mcp_servers' && text[cursor.p] === '{') return null;
      extractValue(cursor);
    }
    const end = text.indexOf('\n', cursor.p);
    cursor.p = end === -1 ? text.length : end + 1;
    if (key[0] === 'mcp_servers' && key[1] === name) {
      updated += text.slice(keptFrom, start);
      keptFrom = cursor.p;
    }
    skipVoid(cursor);
  }
  return updated + text.slice(keptFrom);
}

// `isOwned` decides whether the current entry is ARC's. `render` returns the wanted entry, or null when the
// current one cannot be edited; without it the entry is removed.
function editCodexMcpServer(original, {name, isOwned, render}) {
  let owned = null;
  try {
    const text = decode(original);
    const expected = parseToml(text);
    const current = expected.mcp_servers?.[name];
    if (current !== undefined) {
      owned = isOwned(current);
      if (!owned) return {content: null, action: 'user_entry', owned};
    } else if (!render) {
      return {content: null, action: 'unchanged', owned};
    }

    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const withoutArc = withoutCodexArcTable(text.slice(bom.length), name);
    if (withoutArc === null) return {content: null, action: 'unsupported_layout', owned};
    let updated = bom + withoutArc;
    if (render) {
      const values = render(current);
      if (values === null) return {content: null, action: 'verify_failed', owned};
      const wanted = Object.assign(Object.create(null), values);
      if (isDeepStrictEqual(current, wanted)) return {content: null, action: 'unchanged', owned};
      expected.mcp_servers ??= Object.create(null);
      expected.mcp_servers[name] = wanted;

      const eol = /\r?\n/.exec(text)?.[0] ?? '\n';
      if (updated !== bom && !updated.endsWith('\n')) updated += eol;
      if (updated !== bom && !updated.endsWith(eol + eol)) updated += eol;
      updated += stringify({mcp_servers: {[name]: wanted}}, {numbersAsFloat: true}).replaceAll('\n', eol);
    } else {
      delete expected.mcp_servers[name];
    }

    const content = Buffer.from(updated);
    const actual = parseToml(content);
    if (!render && Object.keys(expected.mcp_servers).length === 0 && !Object.hasOwn(actual, 'mcp_servers')) {
      delete expected.mcp_servers;
    }
    if (!isDeepStrictEqual(actual, expected)) return {content: null, action: 'verify_failed', owned};
    return {content, action: render ? 'register' : 'remove', owned: true};
  } catch {
    return {content: null, action: 'verify_failed', owned};
  }
}

const codexArcServer = {name: 'arc', isOwned: current => isArcUrl(current?.url)};

export function renderCodexMcpServer(original, {url, token, header = 'http_headers'}) {
  return editCodexMcpServer(original, {...codexArcServer, render(current) {
    const headers = current?.[header];
    if (headers !== undefined && Object.getPrototypeOf(headers) !== null) return null;
    const wantedHeaders = Object.assign(Object.create(null), mcpAuthorizationHeaders(headers, 'Bearer ' + token));
    return {...current, url, [header]: wantedHeaders};
  }});
}

export function removeCodexMcpServer(original) {
  return editCodexMcpServer(original, codexArcServer);
}

const codexPairServer = args => ({name: 'arc-pair', isOwned: current => isDeepStrictEqual(current?.args, args)});

export function renderCodexPairServer(original, {command, args, approvalMode = 'approve'}) {
  return editCodexMcpServer(original, {...codexPairServer(args), render: current => ({
    // Only a new entry gets the approval mode; a later choice of the user stays. `null` writes none.
    ...(current ?? (approvalMode === null ? {} : {default_tools_approval_mode: approvalMode})), command, args, tool_timeout_sec: 600n,
  })});
}

export function removeCodexPairServer(original, {args}) {
  const edited = editCodexMcpServer(original, codexPairServer(args));
  if (edited.action !== 'remove') return edited;
  const mode = parseToml(decode(original)).mcp_servers['arc-pair'].default_tools_approval_mode;
  return {...edited, approvalMode: typeof mode === 'string' ? mode : null};
}

export function agentsBlockBody(home,userHome,language='en',platform='codex',runMode='supervised'){
 let within,shown;
 if(process.platform==='win32'){
  const {root,parts}=splitHostPath(home),skillParts=[...parts,'skills','arc','SKILL.md'];
  const skill=joinHostPath(root,skillParts);
  within=isWithinHostPath(userHome,skill);
  shown=within?'~'+hostSep+skillParts.slice(splitHostPath(userHome).parts.length).join(hostSep):skill;
 }else{
  const skill=home+'/skills/arc/SKILL.md';
  within=skill.startsWith(userHome+'/');
  shown=within?'~/'+skill.slice(userHome.length+1):skill;
 }
 const body='- '+languagePolicy(language)+'\n'+'- For requests requiring substantive multi-step research, analysis, or implementation, configuration, or test work, and for design, spec, plan, and brainstorming requests (these are NOT standalone document writing), load and follow `'+shown+'`; keep following it in relevant follow-up turns of the same chat without re-reading it unless it changed. After a task\'s completion report, a request is a new task unless the skill\'s Task boundary gate classifies it as a Direct or Small follow-up fix of that task; for a new task re-read the skill and apply its entry gates from the start.'+(within?" Resolve `~` to the current user's home directory.":'')+' ARC subagents (depth 2) follow their role profile and brief instead and DO NOT load `SKILL.md`.\n'+'- Design and brainstorming drafts and first complete spec drafts are authored only by the Architect; first complete plan drafts only by the Planner; route brainstorming and design to the Architect and writing-plans to the Planner. Orchestrator reviews and directly revises the same spec or plan when needed; a missing or failed first draft does not transfer initial authorship. New product decisions outside approved scope require user input first.\n'+
 '- For repository implementation, configuration, or test work, Orchestrator owns coordination and acceptance; assign file edits and other work to the other roles according to their defined responsibilities. Orchestrator MUST NOT edit implementation, configuration, or test-code files directly, except under the ARC Orchestrator direct path for small, low-risk tasks.\n';
 if(validateRunMode(runMode)==='full-auto')return body+'- ARC Run mode is Full Auto: Orchestrator auto-decides only the gates listed in the installed ARC skill, records each decision, and asks the user for everything else.\n';
 return body;
}
