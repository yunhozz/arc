import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {runNpm as defaultRunNpm} from './process.mjs';
const validVersion=value=>typeof value==='string'&&/^\d+\.\d+\.\d+$/.test(value);
function cancelled(){return Object.assign(Error('Upgrade cancelled'),{code:'ARC_CANCELLED'});}
export async function resolveLatest({context,env,cwd,signal,runNpm=defaultRunNpm}){
 const result=await runNpm(context.npmCli,['view','@yunhozz/arc@latest','--json'],{env,cwd,signal});
 let value;try{value=JSON.parse(result.stdout);}catch{}
 if(result.code!==0||result.signal||value?.name!=='@yunhozz/arc'||!validVersion(value.version))throw Error('Cannot resolve a valid latest ARC package');
 return{name:'@yunhozz/arc',version:value.version};
}
export async function upgradeGlobal({context,expectedVersion,env,cwd,signal,runNpm=defaultRunNpm}){
 if(context.kind!=='global'||!path.isAbsolute(context.prefix)||!validVersion(expectedVersion))throw Error('Invalid global upgrade version or prefix');
 const result=await runNpm(context.npmCli,['install','--global','@yunhozz/arc@'+expectedVersion,'--prefix',context.prefix,'--ignore-scripts'],{env,cwd,signal});
 return result.code===0&&!result.signal?{packageStatus:'updated',version:expectedVersion}:{packageStatus:'failed',error:Error('CLI replacement failed; the package may have changed')};
}
export async function runUpgradeChild({entryPath,request,env,cwd,signal}){
 if(signal?.aborted)throw cancelled();
 if(!path.isAbsolute(entryPath))throw Error('Invalid upgrade child path');
 const entry=fs.realpathSync(entryPath);if(!fs.statSync(entry).isFile())throw Error('Invalid upgrade child');
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[entry],{cwd,env,stdio:['pipe','pipe','pipe'],shell:false});let stdout='',stderr='',startError,aborted=false;
  child.stdout.on('data',bytes=>{stdout+=bytes;});child.stderr.on('data',bytes=>{stderr+=bytes;});child.stdin.on('error',()=>{});
  const abort=()=>{aborted=true;child.kill('SIGTERM');};signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  child.once('error',error=>{startError=error;});child.once('close',(code,killedBy)=>{signal?.removeEventListener('abort',abort);if(aborted)resolve({code:130,signal:killedBy,stdout,stderr});else if(startError)reject(Error('Cannot start the new ARC CLI',{cause:startError}));else resolve({code,signal:killedBy,stdout,stderr});});
  child.stdin.end(JSON.stringify(request));
 });
}
// One non-empty argument for a cmd.exe command line, by the rules of npm's promise-spawn cmd(input, false).
// Quotes are ^-escaped too, so cmd.exe never enters its quoted state and /s finds no outer quote to strip.
function cmdArgument(input){
 const quoted=/[ \t\n\v"]/.test(input)?'"'+input.replace(/(\\*)("|$)/g,(_,slashes,quote)=>slashes+slashes+(quote?'\\"':''))+'"':input;
 return quoted.replace(/[ !%^&()<>|"]/g,'^$&');
}
// Resolve the npm-exec payload from its own bin, then use only that payload's
// verified management runtime. The global-only private child is not reused.
export async function runNpxUpgrade({context,expectedVersion,expectedStateToken,env,cwd,signal,runNpm=defaultRunNpm,platform=process.platform,execPath=process.execPath}){
 if(context.kind!=='npx'||!validVersion(expectedVersion)||typeof expectedStateToken!=='string'||!/^[a-f0-9]{64}$/.test(expectedStateToken))throw Error('Invalid pinned npx upgrade request');
 if(signal?.aborted)throw cancelled();
 // The payload's own bin is a link on POSIX and a .cmd shim on win32.
 const lookup=platform==='win32'
  ?`const shims=process.env.PATH.split(path.delimiter).find(p=>/^[a-z]:[\\\\/]/i.test(p)&&path.basename(p).toLowerCase()==='.bin'&&fs.existsSync(path.join(p,'arc.cmd')));
  const bin=shims&&path.join(shims,'..','@yunhozz','arc','bin','arc.mjs');`
  :`const bin=process.env.PATH.split(path.delimiter).map(p=>path.join(p,'arc')).find(p=>fs.existsSync(p));`;
 const bootstrap=`import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {pathToFileURL} from 'node:url';
 try{
  const expectedVersion=${JSON.stringify(expectedVersion)},expectedStateToken=${JSON.stringify(expectedStateToken)},cwd=${JSON.stringify(cwd)};
  ${lookup}
  if(!bin)throw Error('Cannot locate pinned ARC payload');
  const entry=fs.realpathSync(bin),root=path.dirname(path.dirname(entry)),pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  if(pkg.name!=='@yunhozz/arc'||pkg.version!==expectedVersion||entry!==path.join(root,'bin/arc.mjs'))throw Error('Pinned ARC package identity mismatch');
  const management=await import(pathToFileURL(path.join(root,'lib/management/update.mjs')));
  if(typeof management.runtime!=='function'||typeof management.report!=='function')throw Error('Pinned ARC management runtime is unavailable');
  const api=await management.runtime({});
  if(typeof api.inspectNpmContext!=='function'||typeof api.collectInstalledState!=='function'||typeof api.upgradeInstalledTargets!=='function')throw Error('Pinned ARC management API is unavailable');
  const context=await api.inspectNpmContext({packageRoot:root,entryPath:entry,env:process.env,cwd});
  if(context.kind!=='npx'||context.packageRoot!==root)throw Error('Cannot verify pinned npm exec context');
  const userHome=os.homedir(),state=api.collectInstalledState({safeFs:api.safeFs,userHome,env:process.env,cwd,platforms:api.platforms,runtimePlatforms:api.runtimePlatforms});
  if(state.stateToken!==expectedStateToken||!state.targets.length)throw Error('Installed ARC settings changed before pinned upgrade');
  const controller=new AbortController(),abort=()=>controller.abort();process.once('SIGINT',abort);process.once('SIGTERM',abort);
  try{
   process.exitCode=typeof management.upgradeAndReapply==='function'
    ?await management.upgradeAndReapply({api,root,state,output:process.stdout,error:process.stderr,signal:controller.signal,env:process.env,cwd,userHome})
    :management.report(await api.upgradeInstalledTargets({packageRoot:root,state,safeFs:api.safeFs,signal:controller.signal,registry:api.platforms}),process.stdout,process.stderr);
  }finally{process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort);}
 }catch(error){console.error('Error: '+error.message);process.exitCode=2;}`;
 const exec=['exec','--yes','--package','@yunhozz/arc@'+expectedVersion];
 if(platform!=='win32')return runNpm(context.npmCli,[...exec,'--',execPath,'--input-type=module','-e',bootstrap],{env,cwd,signal});
 // npm exec runs the command through a shell, and npm 10 does not quote a positional program path, so
 // the whole command is escaped here and passed to a fixed cmd.exe. The absolute Node path keeps a node
 // in the current folder or in the project's .bin from running.
 const source=env??process.env,systemRoot=source[Object.keys(source).find(name=>name.toLowerCase()==='systemroot')];
 if(!/^[a-z]:[\\/]/i.test(systemRoot))throw Error('Cannot run the pinned ARC upgrade: SystemRoot is not an absolute Windows path');
 // cmd.exe drops everything after a line break, and npm expands ${NAME} in its configuration values.
 const script=bootstrap.replace(/\n\s*/g,' ').replaceAll('${','\\u0024{');
 const command=[execPath,'--input-type=module','-e',script].map(cmdArgument).join(' ');
 return runNpm(context.npmCli,[...exec,'--script-shell',path.win32.join(systemRoot,'System32','cmd.exe'),'--call',command],{env,cwd,signal});
}
