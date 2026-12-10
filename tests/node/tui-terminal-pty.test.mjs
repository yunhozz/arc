import test from 'node:test';import assert from 'node:assert/strict';import {spawn,spawnSync} from 'node:child_process';
const moduleUrl=new URL('../../lib/tui/terminal.mjs',import.meta.url).href;
for(const mode of ['interrupt','eof','SIGTERM','resize','throw'])test('real PTY restores terminal after '+mode,async t=>{
 const driver=process.platform==='darwin'?'expect':process.platform==='linux'?'script':null;
 if(!driver||spawnSync('which',[driver]).status!==0){t.skip('Required PTY driver unavailable: '+driver);return;}
 const program=`import {spawnSync} from 'node:child_process';import {createTerminalSession} from ${JSON.stringify(moduleUrl)};const before=process.stdin.isRaw;const session=createTerminalSession();console.log('READY');${mode==='SIGTERM'?"setTimeout(()=>process.kill(process.pid,'SIGTERM'),50);":''}try{session.render({title:'ARC',wordmark:true,rows:['Destination','Changes','Apply'],selected:2});${mode==='throw'?"try{session.render({get title(){throw Error('draw');}});}catch{}":"const first=await session.nextEvent();console.log('EVENT='+first.name);"}${mode==='resize'?"spawnSync('stty',['rows','24'],{stdio:['inherit','pipe','pipe']});process.kill(process.pid,'SIGWINCH');const second=await session.nextEvent();console.log('SECOND='+second.name);console.log('RESIZED');const third=await session.nextEvent();console.log('THIRD='+third.name);":""}}finally{session.dispose();console.log('RESTORED='+(process.stdin.isRaw===before));}`;
 const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";const command=`stty rows 3 cols 80; ${quote(process.execPath)} --input-type=module -e ${quote(program)}; stty -a`;
 let args;if(driver==='expect')args=['-c',`set timeout 8\nspawn -noecho /bin/sh -c {${command}}\nexpect -exact {READY}\n${mode==='interrupt'?'send -- "\\003"':mode==='eof'?'send -- \"\\004\"':mode==='resize'?'send -- \"\\r\"\nexpect -exact {RESIZED}\nsend -- \"\\r\"':''}\nexpect eof\nset result [wait]\nexit [lindex $result 3]`];else args=['-qec',command,'/dev/null'];
 const child=spawn(driver,args,{env:{...process.env,TERM:'xterm-256color'}});let output='',sent=false;let failure;const timer=setTimeout(()=>{failure='PTY timeout';child.kill('SIGKILL');},12000);t.after(()=>clearTimeout(timer));
 let resizedSent=false;child.stdout.on('data',chunk=>{output+=chunk;if(driver==='script'&&mode==='resize'&&!resizedSent&&output.includes('RESIZED')){resizedSent=true;child.stdin.write('\r');}if(driver==='script'&&!sent&&output.includes('READY')){sent=true;if(mode==='interrupt')child.stdin.write('\x03');else if(mode==='eof')child.stdin.write('\x04');else if(mode==='resize')child.stdin.write('\r');}});child.stderr.on('data',chunk=>{output+=chunk;});child.on('error',error=>{failure=error.message;});
 const code=await new Promise(resolve=>child.on('close',resolve));assert.equal(failure,undefined,output);assert.equal(code,0,output);assert.match(output,/RESTORED=true/);assert.match(output,/\x1b\[0m\x1b\[\?2004l/);assert.match(output,/\bicanon\b/);assert.doesNotMatch(output,/-icanon/);if(mode==='interrupt'||mode==='SIGTERM')assert.match(output,/EVENT=interrupt/);if(mode==='eof')assert.match(output,/EVENT=eof/);if(mode==='resize'){assert.match(output,/EVENT=blocked/);assert.match(output,/SECOND=resize/);assert.match(output,/THIRD=enter/);}
 assert.equal(output.split('\x1b[?1003l').length-1,1);
});
test('mouse modes are enabled in alt screen and restored on exit',async t=>{
 const driver=process.platform==='darwin'?'expect':process.platform==='linux'?'script':null;
 if(!driver||spawnSync('which',[driver]).status!==0){t.skip('Required PTY driver unavailable: '+driver);return;}
 const program='import {createTerminalSession} from '+JSON.stringify(moduleUrl)+';'
  +'const session=createTerminalSession({env:{TERM:"xterm"}});'
  +'try{console.log("READY");console.log("EVENT="+(await session.nextEvent()).name);console.log("EVENT="+(await session.nextEvent()).name);}finally{session.dispose();}';
 const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
 const command=quote(process.execPath)+' --input-type=module -e '+quote(program);
 const args=driver==='expect'
  ? ['-c','set timeout 8\nspawn -noecho /bin/sh -c {'+command+'}\nexpect -exact {READY}\nsend -- [format {%c[<0;5;3M%c[<35;5;3Ma} 27 27]\nexpect eof\nset result [wait]\nexit [lindex $result 3]']
  : ['-qec',command,'/dev/null'];
 const child=spawn(driver,args);
 let output='',sent=false;
 const timer=setTimeout(()=>child.kill('SIGKILL'),12000);
 t.after(()=>clearTimeout(timer));
 child.stdout.on('data',chunk=>{
  output+=chunk;
  if(driver==='script'&&!sent&&output.includes('READY')){
   sent=true;
   child.stdin.write('\x1b[<0;5;3M\x1b[<35;5;3Ma');
  }
 });
 child.stderr.on('data',chunk=>{output+=chunk;});
 const code=await new Promise((resolve,reject)=>{
  child.on('error',reject);
  child.on('close',resolve);
 });
 assert.equal(code,0,output);
 assert.match(output,/\x1b\[\?1000h\x1b\[\?1003h\x1b\[\?1006h/);
 assert.match(output,/\x1b\[\?1003l\x1b\[\?1000l\x1b\[\?1006l/);
 assert.equal(output.split('\x1b[?1003l').length-1,1);
 assert.match(output,/EVENT=click/);
 assert.match(output,/EVENT=move/);
 assert.doesNotMatch(output,/\[<0;5;3M/);
 assert.doesNotMatch(output,/\[<35;5;3M/);
});
