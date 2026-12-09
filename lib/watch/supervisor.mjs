import {spawn as spawnChild} from 'node:child_process';
import {writeSync} from 'node:fs';
import {constants} from 'node:os';
import {fileURLToPath} from 'node:url';
import {MOUSE_OFF} from '../terminal/mouse.mjs';

const cli=fileURLToPath(new URL('../../bin/arc.mjs',import.meta.url));

export function shouldSuperviseWatch({io,env,isatty}){
 return io.input==null&&io.output==null&&env.ARC_WATCH_STATE_FD===undefined&&isatty(0)&&isatty(1);
}

function restoreSequence(state){
 return '\x1b[0m\x1b[?2004l'+MOUSE_OFF+'\x1b[?25h'+(state==='A'?'\x1b[?1049l':'');
}

function exitCodeFor({code,signal}){
 if(!signal)return code??1;
 return Object.hasOwn(constants.signals,signal)?128+constants.signals[signal]:1;
}

export async function superviseWatch(args,{
 command=[process.execPath,...process.execArgv,cli,'watch',...args],
 env=process.env,spawn=spawnChild,proc=process,write=writeSync
}={}){
 function writeSafely(fd,data){
  try{write(fd,data);}catch{}
 }
 function spawnFailed(error){
  const message=String(error.message).replace(/[\r\n]+/g,' ');
  writeSafely(2,'Error: arc watch could not start: '+message+'\n');
  return 1;
 }

 let child;
 try{
  child=spawn(command[0],command.slice(1),{
   stdio:['inherit','inherit','inherit','pipe'],
   env:{...env,ARC_WATCH_STATE_FD:'3'}
  });
 }catch(error){
  return spawnFailed(error);
 }

 let state;
 child.stdio[3]?.on('data',chunk=>{
  for(const byte of chunk.toString()){
   if(byte==='A'||byte==='M'||byte==='R')state=byte;
  }
 });

 const onSignal={
  SIGINT:()=>{},
  SIGQUIT:()=>{},
  SIGTERM:()=>child.kill('SIGTERM'),
  SIGHUP:()=>child.kill('SIGHUP')
 };
 for(const [signal,listener] of Object.entries(onSignal))proc.on(signal,listener);
 try{
  const result=await new Promise(resolve=>{
   child.on('error',error=>{if(child.pid===undefined)resolve({error});});
   child.once('close',(code,signal)=>resolve({code,signal}));
  });
  if(result.error)return spawnFailed(result.error);
  const {code,signal}=result;
  if(state==='A'||state==='M'){
   writeSafely(1,restoreSequence(state));
   if(signal)writeSafely(2,'Error: arc watch terminated by '+signal+'.\n');
   else if(code)writeSafely(2,'Error: arc watch exited with code '+code+'.\n');
  }
  return exitCodeFor(result);
 }finally{
  for(const [signal,listener] of Object.entries(onSignal))proc.removeListener(signal,listener);
 }
}
