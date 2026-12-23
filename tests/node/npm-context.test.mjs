import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {SYSTEM_PATH,WINDOWS_BASE_ENV} from './fixtures/system-path.mjs';
import {runNpxUpgrade} from '../../lib/npm/upgrade.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
const windows=process.platform==='win32';
const api=await import('../../lib/npm/context.mjs').catch(()=>({}));
const processApi=await import('../../lib/npm/process.mjs').catch(()=>({}));
function fixture(t){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc npm context ')));t.after(()=>removeTree(root));const npm=path.join(root,'npm');fs.mkdirSync(npm+'/bin',{recursive:true});fs.writeFileSync(npm+'/package.json','{"name":"npm"}');fs.writeFileSync(npm+'/bin/npm-cli.js','');return{root,npmCli:path.join(npm,'bin','npm-cli.js')};}
function installed(f,where){const packageRoot=path.join(f.root,where);fs.mkdirSync(packageRoot+'/bin',{recursive:true});fs.writeFileSync(packageRoot+'/package.json','{"name":"@yunhozz/arc"}');fs.writeFileSync(packageRoot+'/bin/arc.mjs','');return{packageRoot,entryPath:packageRoot+'/bin/arc.mjs'};}
function inspect(f,location,extra={}){return api.inspectNpmContext({...location,cwd:f.root,env:{npm_execpath:f.npmCli,...extra.env},runNpm:async(_npm,args)=>({code:0,signal:null,stdout:args[0]==='prefix'?f.root+'/prefix\n':args[0]==='root'?f.root+'/prefix/lib/node_modules\n':f.root+'/cache\n',stderr:''}),...extra});}
test('global requires actual final package location matching npm prefix and root',async t=>{const f=fixture(t),location=installed(f,'prefix/lib/node_modules/@yunhozz/arc');assert.equal(typeof api.inspectNpmContext,'function');const result=await inspect(f,location);assert.equal(result.kind,'global');assert.equal(result.prefix,path.join(f.root,'prefix'));assert.equal(result.npmCli,f.npmCli);});
test('inherited global flag and fake _npx paths do not classify local packages',async t=>{const f=fixture(t);for(const p of ['source','random/_npx/hash/node_modules/@yunhozz/arc']){const location=installed(f,p);assert.equal((await inspect(f,location,{env:{npm_execpath:f.npmCli,npm_config_global:'true',npm_command:'exec',PATH:f.root+'/random/_npx/hash/node_modules/.bin'}})).kind,'unsupported');}});
test('npx requires exec context, reported cache and matching executable PATH',async t=>{const f=fixture(t),location=installed(f,'cache/_npx/hash/node_modules/@yunhozz/arc');fs.mkdirSync(f.root+'/cache/_npx/hash/node_modules/.bin');const env={npm_execpath:f.npmCli,npm_command:'exec',PATH:f.root+'/cache/_npx/hash/node_modules/.bin',INIT_CWD:f.root};assert.equal((await inspect(f,location,{env})).kind,'npx');assert.equal((await inspect(f,location,{env:{...env,npm_command:'install'}})).kind,'unsupported');assert.equal((await inspect(f,location,{env:{...env,PATH:''}})).kind,'unsupported');});
test('npm failure and invalid entry never grant global ownership',async t=>{const f=fixture(t),location=installed(f,'prefix/lib/node_modules/@yunhozz/arc');assert.equal((await inspect(f,location,{runNpm:async()=>({code:1,signal:null,stdout:'',stderr:'private'})})).kind,'unsupported');assert.equal((await inspect(f,{...location,entryPath:f.npmCli})).kind,'unsupported');});
test('relative CODEX_HOME in lifecycle needs a verified original invocation directory',t=>{const f=fixture(t);assert.equal(typeof api.resolveInvocationCwd,'function');assert.throws(()=>api.resolveInvocationCwd({env:{CODEX_HOME:'relative'},cwd:f.root,lifecycle:true}),/invocation|INIT_CWD/i);assert.equal(api.resolveInvocationCwd({env:{CODEX_HOME:'relative',INIT_CWD:f.root},cwd:f.root,lifecycle:true}),f.root);assert.equal(api.resolveInvocationCwd({env:{},cwd:f.root,lifecycle:false}),f.root);});
test('npm arguments with shell syntax remain literal and nonzero/signal are preserved',async t=>{const f=fixture(t),script=f.root+'/echo args.mjs';fs.writeFileSync(script,'console.log(JSON.stringify(process.argv.slice(2)));process.exitCode=7;');assert.equal(typeof processApi.runNpm,'function');const marker=f.root+'/executed',args=[';touch '+marker,'$(touch '+marker+')','space arg'];const result=await processApi.runNpm(script,args,{cwd:f.root,env:{HOME:f.root}});assert.equal(result.code,7);assert.deepEqual(JSON.parse(result.stdout),args);assert.equal(fs.existsSync(marker),false);fs.writeFileSync(script,'process.kill(process.pid,"SIGTERM")');const killed=await processApi.runNpm(script,[],{cwd:f.root,env:{HOME:f.root}});if(windows)assert.notEqual(killed.code,0);else assert.equal(killed.signal,'SIGTERM');const controller=new AbortController();controller.abort();await assert.rejects(processApi.runNpm(script,[],{cwd:f.root,env:{HOME:f.root},signal:controller.signal}),{code:'ARC_NPM_CANCELLED'});await assert.rejects(processApi.runNpm(f.root+'/missing',[],{cwd:f.root,env:{HOME:f.root}}));});
test('mismatched npm root cannot authorize replacement even under a reported prefix',async t=>{const f=fixture(t),location=installed(f,'prefix/lib/node_modules/@yunhozz/arc');const result=await inspect(f,location,{runNpm:async(_cli,args)=>({code:0,signal:null,stdout:args[0]==='prefix'?f.root+'/other-prefix':f.root+'/prefix/lib/node_modules',stderr:''})});assert.equal(result.kind,'unsupported');});
test('running npm cancellation and spawn errors remain distinct',async t=>{const f=fixture(t),script=f.root+'/waiting.mjs';fs.writeFileSync(script,'setInterval(()=>{},1000)');const controller=new AbortController(),running=processApi.runNpm(script,[],{cwd:f.root,env:{HOME:f.root},signal:controller.signal});setTimeout(()=>controller.abort(),25);await assert.rejects(running,{code:'ARC_NPM_CANCELLED'});await assert.rejects(processApi.runNpm(script,[],{cwd:f.root+'/missing-cwd',env:{HOME:f.root}}),{code:'ARC_NPM_START'});});
test('tilde-like relative CODEX_HOME does not bypass original cwd requirement',t=>{const f=fixture(t);assert.throws(()=>api.resolveInvocationCwd({env:{CODEX_HOME:'~relative'},cwd:f.root,lifecycle:true}),/invocation|INIT_CWD/i);});

// A win32 filesystem that holds exactly these npm installations.
function windowsNpm(...roots){
 const files=new Map(roots.flatMap(([folder,name='npm'])=>[[path.win32.join(folder,'node_modules','npm','bin','npm-cli.js'),''],[path.win32.join(folder,'node_modules','npm','package.json'),JSON.stringify({name})]]));
 const seen=[];
 const found=file=>{seen.push(file);if(!files.has(file))throw Object.assign(Error('missing'),{code:'ENOENT'});return file;};
 return{seen,io:{realpathSync:found,readFileSync:file=>files.get(found(file)),statSync:file=>({isFile:()=>Boolean(found(file))})}};
}
const cliIn=folder=>path.win32.join(folder,'node_modules','npm','bin','npm-cli.js');

test('win32 npm is found through any PATH casing, drive paths only',()=>{
 const {io,seen}=windowsNpm(['C:\\node'],['relative'],['\\rooted'],['.']);
 const Path=['','.','relative','\\rooted','C:\\other','C:\\node'].join(';');
 assert.equal(api.npmExecutable({Path},'win32',io),cliIn('C:\\node'));
 assert.ok(seen.every(file=>/^C:\\/.test(file)),seen.join());
 assert.throws(()=>api.npmExecutable({Path:'.;relative;\\rooted;'},'win32',io),/npm CLI/);
});

test('win32 npm prefers npm_execpath and keeps the package identity check',()=>{
 const {io}=windowsNpm(['C:\\first'],['C:\\second']);
 assert.equal(api.npmExecutable({npm_execpath:cliIn('C:\\second'),PATH:'C:\\first'},'win32',io),cliIn('C:\\second'));
 assert.equal(api.npmExecutable({npm_execpath:'C:\\gone\\npm-cli.js',PATH:'C:\\first'},'win32',io),cliIn('C:\\first'));
 const other=windowsNpm(['C:\\fake','not-npm']);
 assert.throws(()=>api.npmExecutable({PATH:'C:\\fake'},'win32',other.io),/npm CLI/);
});

test('search path ignores key case only on win32',()=>{
 assert.equal(api.searchPath({Path:'C:\\bin'},'win32'),'C:\\bin');
 assert.equal(api.searchPath({Path:'/bin'},'linux'),'');
 assert.equal(api.searchPath({PATH:'/bin'},'darwin'),'/bin');
});

test('real win32 Path finds the npm that ships with Node',{skip:!windows&&'the npm layout exists only on win32'},()=>{
 assert.equal(path.basename(api.npmExecutable({Path:path.dirname(process.execPath)})),'npm-cli.js');
 assert.equal(path.basename(api.npmExecutable({Path:process.env.PATH})),'npm-cli.js');
});

async function npxInvocation(platform,options={}){
 const {env,execPath,cwd}={env:{SystemRoot:'C:\\Windows'},cwd:'/work',...options},calls=[];
 await runNpxUpgrade({context:{kind:'npx',npmCli:'/fixture/npm'},expectedVersion:'1.2.3',expectedStateToken:'a'.repeat(64),env,cwd,platform,execPath,runNpm:async(_npm,args,options)=>{calls.push({args,env:options.env});}});
 assert.equal(calls.length,1);
 return calls[0];
}
const callOf=({args})=>args[args.indexOf('--call')+1];
// What Node receives: cmd.exe drops each ^, then the C runtime splits the line and removes quoting.
function argvOf(command){
 const line=command.replace(/\^(.)/g,'$1'),args=[];let current='',quoted=false,started=false;
 for(let i=0;i<line.length;i++){
  let slashes=0;while(line[i]==='\\'){slashes++;i++;}
  if(line[i]==='"'){current+='\\'.repeat(slashes>>1);if(slashes%2)current+='"';else quoted=!quoted;started=true;continue;}
  current+='\\'.repeat(slashes);started||=slashes>0;
  if(i>=line.length)break;
  if(line[i]===' '&&!quoted){if(started)args.push(current);current='';started=false;}else{current+=line[i];started=true;}
 }
 if(started)args.push(current);
 return args;
}
const posixBootstrap=async options=>(await npxInvocation('linux',options)).args.at(-1);

test('win32 passes one --call string to the system cmd.exe and leaves the environment alone',async()=>{
 for(const key of ['SystemRoot','SYSTEMROOT','systemroot']){
  const env={[key]:'D:\\Win',Path:'C:\\bin',OTHER:'1'};
  const call=await npxInvocation('win32',{env});
  assert.deepEqual(call.args,['exec','--yes','--package','@yunhozz/arc@1.2.3','--script-shell','D:\\Win\\System32\\cmd.exe','--call',callOf(call)]);
  assert.equal(call.env,env);
  assert.deepEqual(env,{[key]:'D:\\Win',Path:'C:\\bin',OTHER:'1'});
 }
});

// The expected values are npm's own escape.cmd(value, false) results.
test('win32 escapes the absolute Node path for cmd.exe as npm does',async()=>{
 for(const [execPath,escaped] of [
  ['C:\\Program Files\\nodejs\\node.exe','^"C:\\Program^ Files\\nodejs\\node.exe^"'],
  ['C:\\100%\\node.exe','C:\\100^%\\node.exe'],
  ['C:\\a&b\\node.exe','C:\\a^&b\\node.exe'],
  ["C:\\O'Neil & Co (x86)\\100% !^\\node.exe",'^"C:\\O\'Neil^ ^&^ Co^ ^(x86^)\\100^%^ ^!^^\\node.exe^"'],
  ['C:\\x "y\\" <z>|w\\','^"C:\\x^ \\^"y\\\\\\^"^ ^<z^>^|w\\\\^"'],
 ]){
  const command=callOf(await npxInvocation('win32',{execPath}));
  assert.ok(command.startsWith(escaped+' --input-type=module -e ^"'),command.slice(0,120));
  assert.deepEqual(argvOf(command).slice(0,3),[execPath,'--input-type=module','-e']);
 }
});

test('win32 without an absolute SystemRoot never starts npm',async()=>{
 for(const env of [{},{SystemRoot:''},{SystemRoot:'Windows'},{SystemRoot:'\\Windows'},{SystemRoot:'C:Windows'}])
  await assert.rejects(runNpxUpgrade({context:{kind:'npx',npmCli:'/fixture/npm'},expectedVersion:'1.2.3',expectedStateToken:'a'.repeat(64),env,cwd:'/work',platform:'win32',runNpm:async()=>assert.fail('npm must not run')}),/SystemRoot/);
});

test('win32 reads SystemRoot from process.env when no environment is given',async t=>{
 const previous=process.env.SystemRoot;
 t.after(()=>{if(previous===undefined)delete process.env.SystemRoot;else process.env.SystemRoot=previous;});
 process.env.SystemRoot='E:\\Windows';
 const call=await npxInvocation('win32',{env:undefined});
 assert.equal(call.args[call.args.indexOf('--script-shell')+1],'E:\\Windows\\System32\\cmd.exe');
 assert.equal(call.env,undefined);
});

test('POSIX keeps the positional Node command and the given environment',async()=>{
 for(const platform of ['linux','darwin']){
  const env={PATH:'/usr/bin',OTHER:'1'};
  const call=await npxInvocation(platform,{env});
  assert.deepEqual(call.args,['exec','--yes','--package','@yunhozz/arc@1.2.3','--',process.execPath,'--input-type=module','-e',call.args.at(-1)]);
  assert.equal(call.env,env);
  assert.deepEqual(env,{PATH:'/usr/bin',OTHER:'1'});
 }
});

// The hash is of JSON.stringify(args) from HEAD 385ba259 runNpxUpgrade with these inputs and process.execPath replaced by '/node'.
test('POSIX npm arguments are byte for byte those from before Windows support',async()=>{
 for(const platform of ['linux','darwin']){
  const {args}=await npxInvocation(platform,{execPath:'/node'});
  assert.equal(createHash('sha256').update(JSON.stringify(args)).digest('hex'),'0e34ca652013ea6c16e43404a61c421d381d0ed422efc8e14bc9c849409d835b');
 }
});

test('each platform bootstrap carries only its own payload lookup',async()=>{
 const posix=await posixBootstrap(),win32=argvOf(callOf(await npxInvocation('win32'))).at(-1);
 assert.ok(posix.includes("path.join(p,'arc')"));
 for(const text of ["'arc.cmd'","'.bin'",'win32'])assert.equal(posix.includes(text),false,text);
 assert.ok(win32.includes("'arc.cmd'"));
 for(const text of ["path.join(p,'arc')",'process.platform'])assert.equal(win32.includes(text),false,text);
});

test('win32 passes the npx bootstrap as one line because npm exec runs it through a shell',async t=>{
 const command=callOf(await npxInvocation('win32')),script=argvOf(command).at(-1),posix=await posixBootstrap();
 assert.equal(command.includes('\n'),false);
 assert.ok(posix.includes('\n'));
 assert.equal(argvOf(command).length,4);
 // Apart from the payload lookup both platforms run the same program.
 const lookup=/const (shims|bin)=[^;]+; /g;
 assert.equal(script.replace(lookup,''),posix.replace(/\n\s*/g,' ').replace(lookup,''));
 const file=path.join(fixture(t).root,'bootstrap.mjs');fs.writeFileSync(file,script);
 const checked=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
 assert.equal(checked.status,0,checked.stderr);
});

// npm replaces ${NAME} in configuration values, --call included.
test('win32 keeps npm from expanding ${NAME} inside the invocation folder',async()=>{
 const command=callOf(await npxInvocation('win32',{cwd:'/work/${HOME}'}));
 assert.equal(command.includes('${'),false);
 assert.ok(argvOf(command).at(-1).includes('cwd="/work/\\u0024{HOME}"'));
});

// A pinned package whose management runtime only reports what `report` writes.
function pinnedPackage(packageRoot,report){
 fs.mkdirSync(path.join(packageRoot,'bin'),{recursive:true});fs.mkdirSync(path.join(packageRoot,'lib','management'),{recursive:true});
 fs.writeFileSync(path.join(packageRoot,'bin','arc.mjs'),'#!/usr/bin/env node\n');
 fs.writeFileSync(path.join(packageRoot,'package.json'),JSON.stringify({name:'@yunhozz/arc',version:'1.2.3',bin:{arc:'bin/arc.mjs'}}));
 fs.writeFileSync(path.join(packageRoot,'lib','management','update.mjs'),`export function runtime(){return{inspectNpmContext:({packageRoot})=>({kind:'npx',packageRoot}),collectInstalledState:()=>({targets:[{}],stateToken:'${'a'.repeat(64)}'}),upgradeInstalledTargets:()=>({})};}export function report(_result,output){output.write(${report});return 0;}`);
}

test('real win32 npx bootstrap enters the package beside .bin/arc.cmd',{skip:!windows&&'the .cmd shim layout exists only on win32'},async t=>{
 const root=fixture(t).root,modules=path.join(root,'node_modules'),bin=path.join(modules,'.bin'),packageRoot=path.join(modules,'@yunhozz','arc');
 fs.mkdirSync(bin,{recursive:true});pinnedPackage(packageRoot,"'pinned'");
 fs.writeFileSync(path.join(bin,'arc.cmd'),'@echo this shim must not run\r\n');
 const env={...process.env};for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];env.PATH=['.bin',bin].join(path.delimiter);
 const call=await npxInvocation('win32',{env:process.env});
 const result=spawnSync(call.args[call.args.indexOf('--script-shell')+1],['/d','/s','/c',callOf(call)],{cwd:root,env,encoding:'utf8',windowsVerbatimArguments:true});
 assert.equal(result.stdout,'pinned',result.stderr);
 assert.equal(result.status,0);
});

test('real npm exec runs the pinned bootstrap offline',{timeout:180000},async t=>{
 const root=fixture(t).root,home=path.join(root,'home'),work=path.join(root,'work'),source=path.join(root,'source'),packed=path.join(root,'packed');
 for(const folder of [home,work,packed])fs.mkdirSync(folder);
 pinnedPackage(source,"'pinned '+process.execPath");
 const npmCli=api.npmExecutable({PATH:path.dirname(process.execPath)});
 const env={...WINDOWS_BASE_ENV,[windows?'Path':'PATH']:SYSTEM_PATH,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
  npm_config_cache:path.join(root,'cache'),npm_config_userconfig:path.join(home,'user.npmrc'),npm_config_globalconfig:path.join(home,'global.npmrc'),
  npm_config_offline:'true',npm_config_update_notifier:'false'};
 const pack=await processApi.runNpm(npmCli,['pack',source,'--pack-destination',packed],{cwd:work,env,signal:AbortSignal.timeout(60000)});
 assert.equal(pack.code,0,pack.stderr);
 const tarball=path.join(packed,'yunhozz-arc-1.2.3.tgz');
 // win32 runs npx from a Node whose folder has a space, as under C:\Program Files, and a cmd.exe
 // metacharacter. A project folder that offers another node must not win.
 let node=process.execPath;
 if(windows){
  node=path.join(root,'node with space & more','node.exe');fs.mkdirSync(path.dirname(node));fs.copyFileSync(process.execPath,node);
  const bin=path.join(work,'node_modules','.bin');fs.mkdirSync(bin,{recursive:true});
  fs.writeFileSync(path.join(work,'node.exe'),'not a program');
  fs.writeFileSync(path.join(bin,'node.cmd'),'@echo wrong node\r\n@exit /b 1\r\n');
 }
 const driver=path.join(root,'driver.mjs'),module=name=>JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname,'../../lib/npm',name)).href);
 fs.writeFileSync(driver,`import {runNpxUpgrade} from ${module('upgrade.mjs')};import {runNpm} from ${module('process.mjs')};
const result=await runNpxUpgrade({context:{kind:'npx',npmCli:${JSON.stringify(npmCli)}},expectedVersion:'1.2.3',expectedStateToken:'${'a'.repeat(64)}',env:process.env,cwd:${JSON.stringify(work)},signal:AbortSignal.timeout(90000),
 runNpm:(cli,args,options)=>runNpm(cli,args.map(arg=>arg==='@yunhozz/arc@1.2.3'?${JSON.stringify(tarball)}:arg),options)});
process.stdout.write(JSON.stringify(result));`);
 const run=spawnSync(node,[driver],{cwd:work,env,encoding:'utf8',timeout:120000});
 assert.equal(run.status,0,`${run.error??''}\n${run.stdout}\n${run.stderr}`);
 const result=JSON.parse(run.stdout),detail=`code ${result.code} signal ${result.signal}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`;
 assert.equal(result.code,0,detail);
 assert.equal(result.stdout,'pinned '+node,detail);
});
