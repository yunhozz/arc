import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const supervisorUrl=new URL('../../lib/watch/supervisor.mjs',import.meta.url).href;
const fixture=fileURLToPath(new URL('./fixtures/watch-supervisor-child.mjs',import.meta.url));
const cli=fileURLToPath(new URL('../../bin/arc.mjs',import.meta.url));
const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
const altOn='\x1b[?1049h';
const restore='\x1b[0m\x1b[?2004l\x1b[?1003l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l';
const abortLine=/^Error: arc watch terminated by SIGABRT\.\r?$/gm;

for(const [mode,expectedCode] of [
 ['abort',134],['menu',134],['exit3',3],['sigterm',0],['interrupt',0],['root',0]
])test('watch supervisor in a real PTY: '+mode,async t=>{
 const driver=process.platform==='darwin'?'expect':process.platform==='linux'?'script':null;
 if(!driver||spawnSync('which',[driver]).status!==0){
  t.skip('Required PTY driver unavailable: '+driver);
  return;
 }
 const program='import {superviseWatch} from '+JSON.stringify(supervisorUrl)+';'
  +'process.exitCode=await superviseWatch([],{command:'+JSON.stringify([process.execPath,fixture,mode])+'});';
 const argv=mode==='root'?[cli,'watch','--help']:['--input-type=module','-e',program];
 const command='ulimit -c 0; stty rows 24 cols 80; exec '+[process.execPath,...argv].map(quote).join(' ');
 const args=driver==='expect'
  ? ['-c',`set timeout 8
spawn -noecho /bin/sh -c $env(ARC_PTY_COMMAND)
${mode==='interrupt'?'expect -exact {READY}\nsend -- "\\003"':''}
expect eof
set result [wait]
exit [lindex $result 3]`]
  : ['-qec',command,'/dev/null'];
 const child=spawn(driver,args,{env:{...process.env,TERM:'xterm',ARC_PTY_COMMAND:command}});
 let output='',sent=false,failure;
 const timer=setTimeout(()=>{failure='PTY timeout';child.kill('SIGKILL');},12000);
 t.after(()=>clearTimeout(timer));
 child.stdout.on('data',chunk=>{
  output+=chunk;
  if(sent)return;
  if(mode==='sigterm'){
   const ready=/READY (\d+)\r?\n/.exec(output);
   if(!ready)return;
   sent=true;
   try{process.kill(Number(ready[1]),'SIGTERM');}
   catch(error){failure=error.message;}
  }else if(mode==='interrupt'&&driver==='script'&&output.includes('READY')){
   sent=true;
   child.stdin.write('\x03');
  }
 });
 child.stderr.on('data',chunk=>{output+=chunk;});
 child.on('error',error=>{failure=error.message;});
 const code=await new Promise(resolve=>child.on('close',resolve));
 assert.equal(failure,undefined,output);
 if(mode==='root'){
  assert.equal(code,0,output);
  assert.match(output,/Usage: arc watch/);
  assert.doesNotMatch(output,/Error: arc watch /);
  assert.ok(!output.includes(restore),output);
  return;
 }

 const entry=output.lastIndexOf(altOn);
 assert.ok(entry>=0,output);
 const afterEntry=output.slice(entry+altOn.length);
 assert.equal(code,expectedCode,output);
 assert.equal(afterEntry.split(restore).length-1,1,output);
 if(mode==='abort'||mode==='menu'){
  const afterRestore=afterEntry.slice(afterEntry.indexOf(restore)+restore.length);
  assert.equal([...afterRestore.matchAll(abortLine)].length,1,output);
 }else{
  assert.match(afterEntry,/CHILD_RESTORED\r?\n$/);
  assert.doesNotMatch(afterEntry,/Error: arc watch /);
 }
});
