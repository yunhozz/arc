import {writeSync} from 'node:fs';
import {MOUSE_ON} from '../../../lib/terminal/mouse.mjs';
import {createTerminalSession} from '../../../lib/tui/terminal.mjs';

const mode=process.argv[2];
if(mode==='menu'){
 createTerminalSession();
 process.abort();
}

const fd=Number(process.env.ARC_WATCH_STATE_FD);
writeSync(fd,'A');
writeSync(1,'\x1b[?1049h'+MOUSE_ON);

if(mode==='abort')process.abort();

function finish(code){
 if(process.stdin.isRaw)process.stdin.setRawMode(false);
 writeSync(1,'\x1b[0m\x1b[?2004l\x1b[?1003l\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l');
 writeSync(fd,'R');
 writeSync(1,'CHILD_RESTORED\n');
 process.exit(code);
}

if(mode==='exit3')finish(3);
if(mode==='sigterm')process.on('SIGTERM',()=>finish(0));
if(mode==='interrupt'){
 process.stdin.setRawMode(true);
 process.stdin.on('data',chunk=>{if(chunk.includes(3))finish(0);});
}
process.stdin.resume();
writeSync(1,'READY '+process.ppid+'\n');
