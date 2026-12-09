import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {shouldSuperviseWatch,superviseWatch} from '../../lib/watch/supervisor.mjs';

const restore='\x1b[0m\x1b[?2004l\x1b[?1003l\x1b[?1000l\x1b[?1006l\x1b[?25h';
const restoreAlt=restore+'\x1b[?1049l';

function start(args=[]){
 const proc=new EventEmitter(),child=new EventEmitter(),state=new PassThrough();
 const spawns=[],writes=[],signals=[];
 child.stdio=[null,null,null,state];
 child.kill=signal=>signals.push(signal);
 const result=superviseWatch(args,{
  proc,env:{TERM:'xterm'},
  spawn(...call){spawns.push(call);return child;},
  write(fd,data){writes.push([fd,data]);}
 });
 return {proc,child,state,result,spawns,writes,signals};
}

test('watch supervision requires real stdin and stdout TTYs and no inherited state channel',()=>{
 assert.equal(shouldSuperviseWatch({io:{},env:{},isatty:()=>true}),true);
 for(const io of [{input:{}},{output:{}}]){
  assert.equal(shouldSuperviseWatch({io,env:{},isatty:()=>assert.fail('injected IO needs no TTY check')}),false);
 }
 for(const fd of ['3','']){
  assert.equal(shouldSuperviseWatch({io:{},env:{ARC_WATCH_STATE_FD:fd},isatty:()=>true}),false);
 }
 for(const ttyFd of [0,1]){
  assert.equal(shouldSuperviseWatch({io:{},env:{},isatty:fd=>fd===ttyFd}),false);
 }
});

test('supervisor spawns the CLI with inherited terminal descriptors and a state pipe',async()=>{
 const run=start(['--inline','--limit','2']);
 assert.deepEqual(run.spawns,[[process.execPath,[
  ...process.execArgv,fileURLToPath(new URL('../../bin/arc.mjs',import.meta.url)),
  'watch','--inline','--limit','2'
 ],{
  stdio:['inherit','inherit','inherit','pipe'],env:{TERM:'xterm',ARC_WATCH_STATE_FD:'3'}
 }]]);
 run.child.emit('close',0,null);
 assert.equal(await run.result,0);
});

for(const {name,state,code,signal,exit,writes} of [
 {name:'abort after alternate screen entry',state:'A',code:null,signal:'SIGABRT',exit:134,writes:[[1,restoreAlt],[2,'Error: arc watch terminated by SIGABRT.\n']]},
 {name:'abort without alternate screen entry',state:'M',code:null,signal:'SIGABRT',exit:134,writes:[[1,restore],[2,'Error: arc watch terminated by SIGABRT.\n']]},
 {name:'nonzero exit after restoration',state:'AR',code:3,signal:null,exit:3,writes:[]},
 {name:'nonzero exit before terminal changes',state:'',code:2,signal:null,exit:2,writes:[]},
 {name:'nonzero exit with terminal changes',state:'A',code:3,signal:null,exit:3,writes:[[1,restoreAlt],[2,'Error: arc watch exited with code 3.\n']]},
 {name:'zero exit with terminal changes',state:'M',code:0,signal:null,exit:0,writes:[[1,restore]]},
 {name:'unknown signal with terminal changes',state:'A',code:null,signal:'SIGUNKNOWN',exit:1,writes:[[1,restoreAlt],[2,'Error: arc watch terminated by SIGUNKNOWN.\n']]}
])test('supervisor handles '+name,async()=>{
 const run=start();
 if(state)run.state.write(state);
 run.child.emit('close',code,signal);
 assert.equal(await run.result,exit);
 assert.deepEqual(run.writes,writes);
});

test('state reports arriving after child exit are consumed before close',async()=>{
 const run=start();
 run.state.write('A');
 run.child.emit('exit',3,null);
 assert.deepEqual(run.writes,[]);
 run.state.write('R');
 run.child.emit('close',3,null);
 assert.equal(await run.result,3);
 assert.deepEqual(run.writes,[]);
});

test('supervisor keeps foreground interrupts local and forwards termination signals',async()=>{
 const run=start();
 for(const signal of ['SIGINT','SIGQUIT','SIGTERM','SIGHUP']){
  assert.equal(run.proc.listenerCount(signal),1);
  run.proc.emit(signal);
 }
 assert.deepEqual(run.signals,['SIGTERM','SIGHUP']);
 run.child.emit('close',0,null);
 assert.equal(await run.result,0);
 assert.deepEqual(run.proc.eventNames(),[]);
});

test('spawn error produces one stderr line and exits without retrying',async()=>{
 const run=start();
 run.child.emit('error',new Error('spawn failed\nextra detail'));
 run.child.emit('close',-2,null);
 assert.equal(await run.result,1);
 assert.equal(run.spawns.length,1);
 assert.equal(run.writes.length,1);
 assert.equal(run.writes[0][0],2);
 assert.match(run.writes[0][1],/^Error: [^\r\n]+\n$/);
 assert.deepEqual(run.proc.eventNames(),[]);
});

test('failed terminal writes do not change the child exit code',async()=>{
 const child=new EventEmitter();
 child.stdio=[null,null,null,new PassThrough()];
 const attempts=[];
 const result=superviseWatch([],{
  spawn:()=>child,proc:new EventEmitter(),
  write(fd){attempts.push(fd);throw new Error('closed descriptor');}
 });
 child.stdio[3].write('A');
 child.emit('close',null,'SIGABRT');
 assert.equal(await result,134);
 assert.deepEqual(attempts,[1,2]);
});
