import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';import {spawn} from 'node:child_process';import {createInterface} from 'node:readline';import {once} from 'node:events';import {sourceRoot} from './fixtures/static-references.mjs';
test('flat original helper highlights B and the same original server session persists its click',async t=>{
 const session=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'arc visual session '))),content=session+'/content',state=session+'/state';fs.mkdirSync(content);fs.writeFileSync(content+'/choices.html','<div class="options"><div class="option" data-choice="a" onclick="toggleSelect(this)">A</div><div class="option" data-choice="b" onclick="toggleSelect(this)">B</div></div>');
 const child=spawn(process.execPath,[sourceRoot+'/shared/skill/references/scripts/server.cjs'],{env:{...process.env,BRAINSTORM_DIR:session,BRAINSTORM_HOST:'127.0.0.1',BRAINSTORM_URL_HOST:'127.0.0.1',SUPERPOWERS_DISABLE_TELEMETRY:'1',BRAINSTORM_OPEN:''},stdio:['ignore','pipe','pipe']}),lines=[],reader=createInterface({input:child.stdout});let socket;reader.on('line',line=>{try{lines.push(JSON.parse(line));}catch{}});
 t.after(async()=>{if(socket){socket.onclose=null;socket.onerror=null;socket.close();}if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}reader.close();fs.rmSync(session,{recursive:true,force:true});});
 const waitLine=predicate=>{const present=lines.find(predicate);if(present)return Promise.resolve(present);return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{reader.off('line',check);reject(Error('server event timeout'));},5000);function check(line){let event;try{event=JSON.parse(line);}catch{return;}if(predicate(event)){clearTimeout(timeout);reader.off('line',check);resolve(event);}}reader.on('line',check);});};
 const info=await waitLine(event=>event.type==='server-started'),url=new URL(info.url);assert.equal(info.screen_dir,content);assert.equal(info.state_dir,state);assert.ok(url.searchParams.get('key'));const bootstrap=await fetch(info.url);assert.equal(bootstrap.status,200);assert.match(await bootstrap.text(),/location\.replace\('\/'\)/);const cookie=bootstrap.headers.get('set-cookie');assert.ok(cookie);const page=await fetch(new URL('/',info.url),{headers:{Cookie:cookie.split(';')[0]}});assert.equal(page.status,200);assert.match(await page.text(),/data-choice="b"/);
 const listeners=new Map(),cards=[];const container={dataset:{},querySelectorAll:()=>cards};function card(choice){const selected=new Set();return{dataset:{choice},id:'option-'+choice,textContent:choice.toUpperCase(),classList:{add:value=>selected.add(value),remove:value=>selected.delete(value),toggle:value=>selected.has(value)?selected.delete(value):selected.add(value),contains:value=>selected.has(value)},closest:selector=>selector==='[data-choice]'?cards.find(item=>item.dataset.choice===choice):selector==='.options'?container:null};}cards.push(card('a'),card('b'));cards[0].classList.add('selected');
 const window={location:{host:url.host,reload(){},replace(){}},sessionStorage:{getItem:()=>url.searchParams.get('key')}};
 class BrowserSocket extends WebSocket{constructor(address){super(address);socket=this;}}
 vm.runInNewContext(fs.readFileSync(sourceRoot+'/shared/skill/references/scripts/helper.js','utf8'),{window,document:{querySelector:()=>null,addEventListener:(type,listener)=>listeners.set(type,listener)},WebSocket:BrowserSocket,setTimeout,clearTimeout,Date,JSON,encodeURIComponent});
 if(socket.readyState!==WebSocket.OPEN)await once(socket,'open');window.toggleSelect(cards[1]);listeners.get('click')({target:cards[1]});assert.equal(cards[0].classList.contains('selected'),false);assert.equal(cards[1].classList.contains('selected'),true);assert.equal(window.selectedChoice,'b');await waitLine(event=>event.source==='user-event'&&event.choice==='b');
 const events=await new Promise((resolve,reject)=>{
  const poll=setInterval(check,25);
  const timeout=setTimeout(()=>{clearTimers();reject(Error('persisted choice event timeout'));},5000);
  function clearTimers(){clearInterval(poll);clearTimeout(timeout);}
  function check(){
   let events;
   try{events=fs.readFileSync(state+'/events','utf8').trim().split('\n').map(line=>JSON.parse(line));}
   catch(error){if(error.code==='ENOENT'||error instanceof SyntaxError)return;clearTimers();reject(error);return;}
   if(events.some(event=>event.choice==='b'&&event.id==='option-b'&&event.type==='click')){clearTimers();resolve(events);}
  }
  check();
 });assert.equal(events.length,1);assert.equal(events[0].choice,'b');assert.equal(events[0].id,'option-b');assert.equal(events[0].type,'click');
});
