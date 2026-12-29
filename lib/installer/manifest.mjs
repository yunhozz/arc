import {validateAgentTemplates} from '../prompts/render.mjs';
import {createInstallerRegistry,installerRegistryOf} from '../platforms/index.mjs';
import {agentTemplateFile} from '../platforms/agent-templates.mjs';
import {createPlatformRegistry,standaloneProfileFile} from '../runtime/platform-registry.mjs';
import {COOPERATIVE_RUNTIME_MODULES} from '../runtime/bootstrap.mjs';
import {RUNTIME_MODULE_PATHS} from './runtime-assets.mjs';
import {composeSkillSources} from './skill-sources.mjs';
import {POLICY_TARGETS,buildPolicyOutputs} from '../policy/render.mjs';
import {validateFlatReferenceFiles} from './superpowers.mjs';
import {validateUiSkillFiles} from './ui-skills.mjs';
import path from 'node:path';import crypto from 'node:crypto';import{loadModelConfig,resolveModelSettings,renderProfiles}from '../models/index.mjs';import{readCheckedFile,typeOf,sameIdentity,metadataOf}from './targets.mjs';
export class PayloadValidationError extends Error{constructor(message,options){super(message,options);this.name='PayloadValidationError';this.code='ARC_PAYLOAD_VALIDATION';}}
export const LOCAL_UPDATER_PATH='scripts/update-skills.sh';
export const DEPLOY_SCRIPT_PATH='scripts/deploy.sh';
export const SOURCE_ONLY_FILES=new Map([
 [LOCAL_UPDATER_PATH,'Local updater wrapper'],
 [DEPLOY_SCRIPT_PATH,'Maintainer deploy script'],
 ['scripts/build.mjs','Source build script'],
 ['scripts/related-tests.mjs','Related test finder'],
 ['scripts/probes/claude-mxc-win32.mjs','Windows Claude sandbox probe'],
 ['scripts/probes/codex-exec-win32.mjs','Windows Codex exec probe'],
 ['scripts/probes/codex-sandbox-win32.mjs','Windows Codex sandbox probe'],
 ['scripts/probes/windows-bridge-live.mjs','Windows bridge live dispatch check'],
]);
function payloadLayout(registry){const prefixes=registry.byAnchorOrder().map(descriptor=>descriptor.payloadPrefix);return{MUTABLE:new Set(prefixes.map(prefix=>`${prefix}/skill/models.toml`)),ROOTS:['bin','lib','scripts','vendor','prebuilds','shared/skill',...prefixes.flatMap(prefix=>[`${prefix}/skill`,`${prefix}/agents`])],TEMPLATES:registry.byAnchorOrder().flatMap(descriptor=>(descriptor.instructionTemplates??[]).map(name=>`${descriptor.payloadPrefix}/${name}`))};}
const FIXED=['install.command','install.cmd','package.json','native/binding.c','native/binding_win.c','native/launcher_win.c','native/sandbox_linux.c','native/binding.gyp'];
function safeName(name){return typeof name==='string'&&name.length>0&&!name.includes('\\')&&!name.includes('\0')&&!name.startsWith('/')&&name.split('/').every(p=>p&&p!=='.'&&p!=='..')&&path.posix.normalize(name)===name;}
function allowed(name,roots,templates=[]){return FIXED.includes(name)||templates.includes(name)||roots.some(root=>name.startsWith(root+'/'));}
export function renderManifest(files,context={}){const{MUTABLE,ROOTS,TEMPLATES}=payloadLayout(installerRegistryOf(context));return Buffer.from([...files].filter(([name])=>!MUTABLE.has(name)&&!SOURCE_ONLY_FILES.has(name)&&!name.split('/').includes('.DS_Store')).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,bytes])=>{if(!safeName(name)||!allowed(name,ROOTS,TEMPLATES)||!Buffer.isBuffer(bytes))throw Error('Invalid protected manifest file');return crypto.createHash('sha256').update(bytes).digest('hex')+'  '+name+'\n';}).join(''));}
const LIFECYCLE_HOOKS=['preinstall','install','postinstall','prepublish','prepare','prepublishOnly','prepack','postpack','publish','postpublish','preuninstall','uninstall','postuninstall'];
function sourcePayload(root,mode){
 if(!['auto','source','package'].includes(mode))throw Error('Invalid payload mode');if(mode==='package')return false;
 if(mode==='auto'){let marker;try{marker=root.lstat('.git');}catch(error){if(error.code==='ENOENT')return false;throw error;}
  if(typeOf(marker)===0o040000){const directory=root.openDir('.git');try{if(!sameIdentity(marker,directory.stat()))throw Error('Source marker changed');}finally{directory.close();}}
  else if(typeOf(marker)===0o100000){const bytes=readCheckedFile(root,'.git',marker).bytes;let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Error('Invalid source Git marker');}if(!/^gitdir: [^\0\r\n]+\r?\n?$/.test(text))throw Error('Invalid source Git marker');}
  else throw Error('Unsafe source Git marker');
 }
 let pkg,lock;try{pkg=JSON.parse(readCheckedFile(root,'package.json').bytes);lock=JSON.parse(readCheckedFile(root,'package-lock.json').bytes);}catch{throw Error('Source package identity or lock is invalid');}
 const recorded=lock?.packages?.[''];if(pkg?.name!=='@yunhozz/arc'||!/^\d+\.\d+\.\d+$/.test(pkg.version)||lock.name!==pkg.name||lock.version!==pkg.version||recorded?.name!==pkg.name||recorded?.version!==pkg.version||LIFECYCLE_HOOKS.some(name=>Object.hasOwn(pkg.scripts??{},name))||Object.hasOwn(pkg.scripts??{},'build')||Object.hasOwn(pkg,'workspaces')||Object.hasOwn(recorded,'hasInstallScript'))throw Error('Source package identity or lifecycle contract is invalid');return true;
}
export function verifyPayload({packageRoot,safeFs,payloadMode='auto',platforms,runtimePlatforms}){
 const registry=installerRegistryOf({platforms}),descriptors=registry.byAnchorOrder().filter(descriptor=>descriptor.runtime.capabilities.install.state==='verified'),{MUTABLE,ROOTS,TEMPLATES}=payloadLayout(registry);
 let root;try{
  root=safeFs.openRoot(packageRoot);const source=sourcePayload(root,payloadMode),manifest=readCheckedFile(root,'MANIFEST.sha256').bytes;let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(manifest);}catch{throw Error('Manifest is not UTF-8');}
  const listed=new Map();for(const line of text.split(/\r?\n/)){if(!line)continue;const m=/^([a-fA-F0-9]{64})  (.+)$/.exec(line);if(!m||!safeName(m[2]))throw Error('Malformed or escaping manifest path');const name=m[2];if(MUTABLE.has(name)||SOURCE_ONLY_FILES.has(name)||!allowed(name,ROOTS,TEMPLATES)||name.split('/').includes('.DS_Store')||listed.has(name))throw Error(`Duplicate, mutable or unexpected manifest entry: ${name}`);listed.set(name,m[1].toLowerCase());}
  const files=new Map(),snapshot=new Map();
  function walk(directory,prefix){const before=directory.stat();for(const name of directory.readDir()){
    const relative=prefix?prefix+'/'+name:name;const stat=directory.lstat(name),type=typeOf(stat);
    if(SOURCE_ONLY_FILES.has(relative)){
     const label=SOURCE_ONLY_FILES.get(relative);
     if(!source)throw Error(`${label} is forbidden in package payload`);
     if(type!==0o100000||!sameIdentity(stat,directory.lstat(name)))throw Error(`${label} must be a stable regular file`);
     continue;
    }
    if(name==='.DS_Store'){if(type!==0o100000)throw Error('DS_Store must be a regular file');continue;}
    if(type===0o040000){const sub=directory.openDir(name);try{if(!sameIdentity(stat,sub.stat()))throw Error('Payload directory changed');snapshot.set(relative,{...metadataOf(stat),type:'directory'});walk(sub,relative);}finally{sub.close();}}
    else if(type===0o100000){const item=readCheckedFile(directory,name,stat);if(!MUTABLE.has(relative)&&(!listed.has(relative)||crypto.createHash('sha256').update(item.bytes).digest('hex')!==listed.get(relative)))throw Error(`Missing entry or hash mismatch: ${relative}`);files.set(relative,item.bytes);snapshot.set(relative,item.metadata);}
    else throw Error(`Unsafe payload type: ${relative}`);
   }if(!sameIdentity(before,directory.stat()))throw Error('Payload directory changed while reading');}
  function select(relative,isTree){const parts=relative.split('/');let parent=root;const opened=[];try{for(const component of parts.slice(0,-1)){let st;try{st=parent.lstat(component);}catch(e){if(e.code==='ENOENT')return;throw e;}if(typeOf(st)!==0o040000)throw Error('Unsafe payload parent');const next=parent.openDir(component);if(!sameIdentity(st,next.stat())){next.close();throw Error('Payload parent changed');}opened.push(next);parent=next;}const name=parts.at(-1);let st;try{st=parent.lstat(name);}catch(e){if(e.code==='ENOENT')return;throw e;}if(isTree){if(typeOf(st)!==0o040000)throw Error('Payload root is not a directory');const sub=parent.openDir(name);try{if(!sameIdentity(st,sub.stat()))throw Error('Payload root changed');snapshot.set(relative,{...metadataOf(st),type:'directory'});walk(sub,relative);}finally{sub.close();}}else{if(typeOf(st)!==0o100000)throw Error('Payload file is not regular');const item=readCheckedFile(parent,name,st);if(!listed.has(relative)||crypto.createHash('sha256').update(item.bytes).digest('hex')!==listed.get(relative))throw Error(`Missing entry or hash mismatch: ${relative}`);files.set(relative,item.bytes);snapshot.set(relative,item.metadata);}}finally{for(const h of opened.reverse())h.close();}}
  for(const item of [...FIXED,...TEMPLATES])select(item,false);for(const item of ROOTS)select(item,true);
  for(const {runtime:{id}}of descriptors)composeSkillSources(files,id,{platforms});
  const referenceTree=validateFlatReferenceFiles(files);
  validateUiSkillFiles(files,JSON.parse(files.get('package.json')));
  for(const name of listed.keys())if(!files.has(name))throw Error(`Manifest entry is missing: ${name}`);
  const required=['lib/prompts/agent-fragments.json','lib/prompts/render.mjs','lib/policy/role-policy.json','lib/policy/render.mjs','scripts/update-role-policy.mjs','lib/limits.mjs','lib/installer/limits.mjs','lib/installer/runtime-config.mjs','install.command','install.cmd','package.json','bin/arc.mjs','lib/cli/root.mjs','lib/tui/app.mjs','lib/tui/terminal.mjs','lib/tui/render.mjs','lib/tui/setup.mjs','lib/management/operations.mjs','lib/management/status.mjs','lib/management/update.mjs','lib/management/workflow.mjs','lib/cli/postinstall.mjs','scripts/postinstall.mjs','lib/cli/upgrade.mjs','bin/arc-upgrade.mjs','lib/installer/shell-completion.mjs','lib/installer/manifest.mjs','lib/installer/targets.mjs','lib/installer/global-config.mjs','lib/installer/plan.mjs','lib/safe-fs/index.mjs','lib/safe-fs/native.mjs','lib/safe-fs/path-model.mjs','lib/models/index.mjs','lib/models/config.mjs','lib/models/profiles.mjs','vendor/toml/LICENSE','vendor/toml/package.json','vendor/toml/provenance.json','vendor/toml/dist/index.js','prebuilds/index.json'];
  required.push('lib/installer/skill-sources.mjs','lib/installer/runtime-assets.mjs',...RUNTIME_MODULE_PATHS);
  required.push('shared/skill/runtime/role-policy.json',...RUNTIME_MODULE_PATHS.map(name=>`shared/skill/runtime/${name.slice('lib/runtime/'.length)}`));
  for(const tuple of ['darwin-arm64','darwin-x64','linux-arm64-gnu','linux-x64-gnu','win32-x64'])required.push(`prebuilds/${tuple}/arc_safe_fs.node`);
  required.push('prebuilds/win32-x64/arc-launcher.exe','prebuilds/linux-x64-gnu/arc-sandbox','prebuilds/linux-arm64-gnu/arc-sandbox');
  for(const name of [...COOPERATIVE_RUNTIME_MODULES,'role-policy.json'])required.push(`shared/skill/runtime/${name}`);
  const agentRoles=['scouter','architect','planner','implementer','tester','reviewer'].map(role=>`arc_${role}`);
  for(const {payloadPrefix}of descriptors){
   const base=`${payloadPrefix}/skill`;
   required.push(`${base}/SKILL.md`,`${base}/models.toml`,`${base}/references/limits.md`);
   for(const role of agentRoles)required.push(`${payloadPrefix}/agents/${agentTemplateFile(role)}`);
  }
  for(const descriptor of descriptors)for(const name of descriptor.instructionTemplates??[])required.push(`${descriptor.payloadPrefix}/${name}`);
  for(const name of required)if(!files.has(name))throw Error(`Required runtime asset is missing: ${name}`);
  const modelInputs={};
  for(const {runtime,payloadPrefix,agentTemplates}of descriptors){
   const compile=runtime.profile.ext!=='md';
   if(compile&&typeof agentTemplates?.compile!=='function')throw Error(`Agent template compiler is missing: ${runtime.id}`);
   const profiles=new Map();
   for(const role of agentRoles){
    const bytes=files.get(`${payloadPrefix}/agents/${agentTemplateFile(role)}`);
    profiles.set(standaloneProfileFile(runtime,role),compile?agentTemplates.compile(bytes,role):bytes);
   }
   modelInputs[runtime.id]={models:files.get(`${payloadPrefix}/skill/models.toml`),profiles};
  }
  const agentRegistry=JSON.parse(files.get('lib/prompts/agent-fragments.json').toString('utf8'));
  const agentTemplates=new Map();for(const {runtime:{id},payloadPrefix}of descriptors)for(const [name,bytes] of modelInputs[id].profiles)agentTemplates.set(`${payloadPrefix}/agents/${name}`,bytes);
  const payloadRuntime=createPlatformRegistry(descriptors.map(descriptor=>descriptor.runtime));
  const payloadPlatforms=createInstallerRegistry({runtime:payloadRuntime,descriptors:descriptors.map(descriptor=>({...descriptor,runtime:payloadRuntime.getPlatform(descriptor.runtime.id)}))});
  validateAgentTemplates(agentTemplates,agentRegistry,{platforms:payloadPlatforms});
  const policyTargets=POLICY_TARGETS.filter(target=>descriptors.some(descriptor=>descriptor.runtime.id===target.platform));
  const policyInputs=new Map(policyTargets.map(({path:name})=>[name,files.get(name)]));
  const policyOutputs=buildPolicyOutputs(policyInputs,JSON.parse(files.get('lib/policy/role-policy.json').toString('utf8')),{platforms:[...new Set(policyTargets.map(target=>target.platform))]});
  for(const [name,bytes] of policyOutputs)if(!bytes.equals(files.get(name)))throw Error(`Stale role policy output: ${name}`);
  const vendor=JSON.parse(files.get('vendor/toml/provenance.json'));for(const name of Object.keys(vendor.files??{}))if(!safeName(name)||!files.has('vendor/toml/'+name))throw Error('Vendored runtime asset is missing');
  for(const {runtime:{id},profiles}of descriptors){const input=modelInputs[id];const config=loadModelConfig(input.models,id,{runtimePlatforms});renderProfiles(input.profiles,resolveModelSettings(config,{runtimePlatforms}),{runtimePlatforms,renderProfile:profiles.render});modelInputs[id]={models:Buffer.from(input.models),profiles:new Map([...input.profiles].map(([k,v])=>[k,Buffer.from(v)]))};}
  return{packageRoot,files,modelInputs,agentRegistry,snapshot,referenceTree};
 }catch(cause){throw new PayloadValidationError(`Payload verification failed: ${cause.message}`,{cause});}finally{root?.close();}
}
