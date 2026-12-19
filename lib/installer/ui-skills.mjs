import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export const UI_SKILLS=Object.freeze(['ui-ux-pro-max','agent-browser']);
export const UI_SKILL_PREFIX='shared/skill/references/';
export const UI_UX_REPOSITORY='https://github.com/nextlevelbuilder/ui-ux-pro-max-skill';
export const UI_UX_SOURCE='.claude/skills/ui-ux-pro-max';
const UI_REQUIRED=['SKILL.md','references/quick-reference.md','references/pro-rules.md','scripts/search.py',
 'scripts/core.py','scripts/design_system.py','scripts/reasoning_contract.py','scripts/preview.py'];
const UI_INCLUDED=/^(?:references\/[^/]+\.md|scripts\/[^/]+\.py|data\/(?:stacks\/)?[^/]+\.csv|data\/(?:catalog-summary|data-provenance)\.json)$/;
const UI_EXCLUDED=/^(?:scripts\/tests(?:\/|$)|scripts\/validate_data\.py$|data\/(?:google-font-licenses|phosphor-icons-upstream)\.json$)/;
const BROWSER_FILES=new Map([
 ['LICENSE','LICENSE'],
 ['core/guide.md','skill-data/core/SKILL.md'],
 ['dogfood/guide.md','skill-data/dogfood/SKILL.md'],
 ['dogfood/templates/dogfood-report-template.md','skill-data/dogfood/templates/dogfood-report-template.md'],
 ['dogfood/references/issue-taxonomy.md','skill-data/dogfood/references/issue-taxonomy.md'],
]);
const fail=message=>{throw new Error(message);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const file=entry=>entry?.type==='file'&&Buffer.isBuffer(entry.bytes);
const exactKeys=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)
 &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const matches=(value,pattern)=>typeof value==='string'&&pattern.test(value);
const sortPaths=(a,b)=>{
 const left=Array.from(a,ch=>ch.codePointAt(0)),right=Array.from(b,ch=>ch.codePointAt(0));
 for(let index=0;index<Math.min(left.length,right.length);index++)if(left[index]!==right[index])return left[index]-right[index];
 return left.length-right.length;
};

export function selectUiUxFiles(entries,license){
 if(!Buffer.isBuffer(license)||!license.toString().trim())fail('Missing or empty LICENSE');
 const files=new Map([['LICENSE',{source:'LICENSE',bytes:license}]]);
 for(const [name,entry] of entries){
  if(entry.type==='symlink')fail('Upstream symlink: '+name);
  if(entry.type==='directory'||UI_EXCLUDED.test(name))continue;
  if(!file(entry)||!(name==='SKILL.md'||UI_INCLUDED.test(name)))fail('Unexpected upstream file: '+name);
  files.set(name==='SKILL.md'?'guide.md':name,{source:UI_UX_SOURCE+'/'+name,bytes:entry.bytes});
 }
 for(const name of UI_REQUIRED)if(!file(entries.get(name)))fail('Missing upstream file: '+name);
 return files;
}

export function selectAgentBrowserFiles(entries){
 const files=new Map();
 for(const [name,source] of BROWSER_FILES){
  const entry=entries.get(source);
  if(!file(entry)||(name==='LICENSE'&&!entry.bytes.toString().trim()))fail('Missing or invalid upstream file: '+source);
  files.set(name,{source,bytes:entry.bytes});
 }
 return files;
}

export function createUiProvenance({skill,source,files,previous=null,fetchedAt=new Date().toISOString()}){
 const records=Object.fromEntries([...files.keys()].sort(sortPaths).map(name=>{
  const entry=files.get(name);
  return [name,{source:entry.source,sha256:hash(entry.bytes)}];
 }));
 if(previous?.skill===skill&&isDeepStrictEqual(previous.source,source)&&isDeepStrictEqual(previous.files,records))fetchedAt=previous.fetchedAt;
 return Buffer.from(JSON.stringify({schemaVersion:1,skill,source,fetchedAt,files:records},null,2)+'\n');
}

function validateSource(skill,source,packageJson){
 if(skill==='ui-ux-pro-max'){
  return exactKeys(source,['type','repository','revision'])&&source.type==='git'&&source.repository===UI_UX_REPOSITORY
   &&matches(source.revision,/^[a-f0-9]{40,64}$/);
 }
 return exactKeys(source,['type','package','version','integrity'])&&source.type==='npm'&&source.package==='agent-browser'
  &&matches(source.version,/^\d+\.\d+\.\d+$/)&&matches(source.integrity,/^\S+$/)
  &&source.version===packageJson.optionalDependencies?.['agent-browser'];
}

export function validateUiSkillFiles(files,packageJson){
 const results={};
 for(const skill of UI_SKILLS){
  const prefix=UI_SKILL_PREFIX+skill+'/',provenancePath=prefix+'provenance.json';
  let provenance;
  try{provenance=JSON.parse(files.get(provenancePath));}catch{fail('Invalid provenance: '+provenancePath);}
  if(!exactKeys(provenance,['schemaVersion','skill','source','fetchedAt','files'])||provenance.schemaVersion!==1||provenance.skill!==skill
   ||!matches(provenance.fetchedAt,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)||!Number.isFinite(Date.parse(provenance.fetchedAt))
   ||!validateSource(skill,provenance.source,packageJson)||!provenance.files||typeof provenance.files!=='object'||Array.isArray(provenance.files)){
   fail('Invalid provenance: '+provenancePath);
  }
  const records=Object.entries(provenance.files),actual=[...files.keys()].filter(name=>name.startsWith(prefix)&&name!==provenancePath);
  if(actual.length!==records.length)fail('Unexpected file set: '+skill);
  const entries=new Map();
  for(const [name,entry] of records){
   const bytes=files.get(prefix+name);
   if(!exactKeys(entry,['source','sha256'])||!Buffer.isBuffer(bytes)||hash(bytes)!==entry.sha256)fail('Invalid file record: '+prefix+name);
   entries.set(entry.source,{type:'file',bytes});
  }
  const selected=skill==='agent-browser'?selectAgentBrowserFiles(entries):selectUiUxFiles(
   new Map([...entries].filter(([name])=>name.startsWith(UI_UX_SOURCE+'/')).map(([name,entry])=>[name.slice(UI_UX_SOURCE.length+1),entry])),
   entries.get('LICENSE')?.bytes);
  if(selected.size!==records.length||records.some(([name,entry])=>selected.get(name)?.source!==entry.source))fail('Invalid file paths: '+skill);
  results[skill]=provenance;
 }
 return results;
}
