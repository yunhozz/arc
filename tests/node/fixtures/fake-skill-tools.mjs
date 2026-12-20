import fs from 'node:fs';
import path from 'node:path';
import {EventEmitter} from 'node:events';

export const version='0.45.1';
export const integrity='sha512-YQ==';
export const revision='c'.repeat(40);
export const uiFiles=['SKILL.md','references/quick-reference.md','references/pro-rules.md','scripts/search.py',
 'scripts/core.py','scripts/design_system.py','scripts/reasoning_contract.py','scripts/preview.py'];
export const browserFiles=['LICENSE','skill-data/core/SKILL.md','skill-data/dogfood/SKILL.md',
 'skill-data/dogfood/templates/dogfood-report-template.md','skill-data/dogfood/references/issue-taxonomy.md'];
export function fakeSkillTools({git,failAt=-1,mode,stale=false}={}){
 const calls=[];
 function put(root,name,bytes=name){
  const target=path.join(root,name);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
 }
 const spawn=(command,args,options)=>{
  const index=calls.push({command,args,cwd:options.cwd})-1;
  if(index!==failAt&&command==='git'&&(args.at(-1).endsWith('/upstream')||args[1]?.endsWith('/upstream')))return git(command,args,options);
  const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();
  queueMicrotask(()=>{
   try{
    if(index===failAt)throw Error('fixture failure');
    if(args[0]==='--version')child.stdout.emit('data','1.2.3\n');
    else if(command==='git'&&args[0]==='clone'){
     const root=args.at(-1);put(root,'LICENSE','MIT');
     for(const name of [...uiFiles,'scripts/validate_data.py',...(stale?['data/stacks/old.csv']:[])])put(root,'.claude/skills/ui-ux-pro-max/'+name);
    }else if(command==='git'&&args[0]==='-C')child.stdout.emit('data',revision+'\n');
    else if(command==='npm'&&args[0]==='view')child.stdout.emit('data',mode==='bad-version'?'1.2.3-beta\n':version+'\n');
    else if(command==='npm'&&args.includes('--no-save')){
     for(const name of browserFiles)put(args[2],'node_modules/agent-browser/'+name);
     put(args[2],'node_modules/.package-lock.json',JSON.stringify({packages:{'node_modules/agent-browser':{version,integrity}}}));
    }else if(command==='npm'&&args.includes('--package-lock-only')){
     const root=args[2],lock=JSON.parse(fs.readFileSync(root+'/package-lock.json')),pkg=JSON.parse(fs.readFileSync(root+'/package.json'));
     lock.packages[''].optionalDependencies=pkg.optionalDependencies;
     lock.packages['node_modules/agent-browser']={version,integrity:mode==='bad-integrity'?'sha512-Yg==':integrity};
     if(mode==='lock-drift')lock.packages['node_modules/unrelated']={version:'2.0.0'};
     put(root,'package-lock.json',JSON.stringify(lock));
    }else if(command==='python3'){
     if(!fs.existsSync(options.cwd+'/scripts/search.py')||fs.existsSync(options.cwd+'/scripts/validate_data.py'))throw Error('preview tree mismatch');
    }else throw Error('unexpected invocation');
    child.emit('close',0);
   }catch(error){child.stderr.emit('data',error.message);child.emit('close',7);}
  });
  return child;
 };
 return {spawn,calls};
}
