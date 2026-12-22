import {grokOffRegistries} from './fixtures/platforms/grok-off.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {collectStatus} from '../../lib/management/status.mjs';
import {openRoot} from '../../lib/safe-fs/index.mjs';
import {loadNative} from '../../lib/safe-fs/native.mjs';
import * as setup from '../../lib/tui/setup.mjs';
import {cellWidth,renderScreen,wrapDetailRows} from '../../lib/tui/render.mjs';
import {ROLES} from '../../lib/models/config.mjs';
import {loadModelConfig} from '../../lib/models/index.mjs';
import {loadStaticModelCatalog} from '../../lib/models/static-catalog.mjs';
import {migrationRegistries} from './fixtures/legacy-composite.mjs';
const packageRoot=fileURLToPath(new URL('../../',import.meta.url));
const roles=['arc_scouter','arc_architect','arc_planner','arc_implementer','arc_tester','arc_reviewer'];
const names=['Scouter','Architect','Planner','Implementer','Tester','Reviewer'];
const models=Object.fromEntries(['codex','claude'].map(p=>[p,loadModelConfig(readFileSync(new URL(`../../${p}/skill/models.toml`,import.meta.url)),p)]));
const catalogs=Object.fromEntries(await Promise.all(['codex','claude'].map(async p=>[p,(await loadStaticModelCatalog(p)).catalog])));
const statuses=['codex','claude'].map(platform=>({platform,state:'installed',settings:{language:'en',limits:{max_total_subagents:100,max_concurrent_subagents:5},modelConfig:models[platform]}}));

test('Grok Hosts and platform chooser are unavailable and role editor arrows skip Grok',async()=>{
 const {platforms:registry}=grokOffRegistries();assert.ok(registry.getPlatform('grok'),'Grok descriptor is required');
 const {platformAvailability}=await import('../../lib/platforms/availability.mjs');
 const {editRole,selectPlatform}=await import('../../lib/tui/custom-preset.mjs');
 const availabilityOf=id=>platformAvailability(id,{registry,usage:'role',status:{platform:id,state:'installed',authentication:{authStatus:'authenticated'},cliVersion:{version:'0.68.0'}}});
 let calls=0;assert.deepEqual(await setup.editHosts({registry,hosts:[],rolePlatforms:[],availabilityOf,ui:{menu:async(_title,rows)=>{assert.match(rows[3],/^\[-\] Grok +- Unavailable  \(capability not verified\)$/);return calls++===0?3:4;}}}),[]);assert.equal(calls,2);
 calls=0;assert.equal(await selectPlatform({registry,roleName:'Planner',current:'codex',availabilityOf,ui:{menu:async(_title,rows)=>{assert.equal(rows[3],'Grok - Unavailable  (capability not verified)');return calls++===0?3:null;}}}),null);assert.equal(calls,2);
 const value=await editRole({registry,roleName:'Planner',current:{platform:'gemini',model:'gemini-model',effort:'default'},availabilityOf,loadCatalog:async()=>({pairs:[{model:'model',effort:'default'}]}),defaultsFor:async()=>({model:'model',effort:'default'}),ui:{menu:async(_title,_rows,options)=>{options.onHorizontal({selected:0,direction:'right',columns:120,rows:40});assert.equal(options.renderBody({selected:0,columns:120,rows:40}).rows[0],'Platform ◀ Claude ▶');return 3;}}});assert.equal(value.platform,'claude');
});

function scripted(steps,pages=[]){return {menu:async(title,rows,options)=>{const step=steps.shift();assert.ok(step,'unexpected '+title);assert.equal(title,step[0]);step[2]?.(rows,options);return step[1];},page:async(title,rows)=>pages.push({title,rows}),text:async title=>assert.fail('unexpected input: '+title)};}

test('legacy preview line appears once and Apply prepares the migration without confirmation',async()=>{
 const {platforms:registry}=migrationRegistries();
 const steps=[['Configure',10,(_rows,options)=>{
  assert.deepEqual(options.notice,['Mixed routing files will move to the Claude home.']);
  const screen=options.renderBody({selected:10,columns:120,rows:40});
  assert.equal(screen.notices.filter(row=>row==='Mixed routing files will move to the Claude home.').length,1);
 }]];
 const result=await installFlow({registry,installState:{mode:'composite',platforms:['claude','codex'],anchor:'codex',legacyAnchor:true},currentConfig:{roles:installRoles('codex')},ui:scripted(steps)});
 assert.equal(result.target,'composite');assert.deepEqual(result.platforms,['claude','codex']);assert.equal(steps.length,0);
});

test('role editor uses the static catalog without starting a model discovery child',async()=>{
 const {loadCustomCatalog}=await import('../../lib/tui/custom-preset.mjs');let calls=0;
 const result=await loadCustomCatalog({platform:'codex',listCodexModels:async()=>{calls++;assert.fail('static lookup must not invoke discovery');}});
 assert.equal(result.status,'ready');assert.deepEqual(result.catalog,catalogs.codex);assert.equal(calls,0);
});
test('no preset strings remain in the TUI',()=>{
 for(const name of readdirSync(new URL('../../lib/tui/',import.meta.url)).filter(n=>n.endsWith('.mjs')))assert.doesNotMatch(readFileSync(new URL('../../lib/tui/'+name,import.meta.url),'utf8'),/Economy|Balanced|Smart|Custom preset|Performance preset|Preset:/);
});
test('picker explains catalog models without effort capabilities',async()=>{
 const {selectCatalogPair}=await import('../../lib/tui/custom-preset.mjs');let notice='',calls=0;
 const catalog={platform:'codex',pairs:[{model:'fixture-model',effort:'high'}],unavailable:[{model:'unknown-model',reason:'Effort capability is unavailable.'}]};
 await selectCatalogPair({roleName:'Scouter',current:{model:'fixture-model',effort:'high'},catalog,ui:{menu:async(_title,rows)=>{if(calls++===0){assert.ok(rows.some(row=>row.includes('Unavailable')));return 1;}return null;},page:async(_title,rows)=>{notice=rows.join(' ');}}});
 assert.match(notice,/unknown-model/);assert.match(notice,/Effort capability/);
});

for(const target of ['codex','claude'])for(const source of ['draft','installed','package'])test(`install ${target} initial roles prefer ${source}`,async()=>{
 const installed=structuredClone(models[target].roles);installed.arc_scouter.model=target==='codex'?'gpt-6-luna':'claude-sonnet-5-6';
 const saved=source==='package'?[]:[{platform:target,state:'installed',settings:{modelConfig:{platform:target,version:4,roles:installed}}}];
 const draft=source==='draft'?installDraft(target):{};if(draft.roles)draft.roles.arc_scouter.model=target==='codex'?'gpt-6-astra':'claude-fable-5-2';
 // An absent alternate platform keeps package fallback deterministic for both targets.
 const statuses=[...saved,...(source==='package'?[{platform:target,state:'absent',authentication:{authStatus:'authenticated'},cliVersion:{version:'1.0.0'}}]:[]),{platform:target==='codex'?'claude':'codex',state:'absent',authentication:{authStatus:'unauthorized'}}];
 const ui=scripted([['Configure',null,(_rows,options)=>{const text=installBody(options).rows.join('\n');assert.match(text,new RegExp(source==='draft'?draft.roles.arc_scouter.model:source==='installed'?installed.arc_scouter.model:models[target].roles.arc_scouter.model));}]]);
 await installFlow({statuses,draft,loadRoleDefaults:p=>setup.loadRoleDefaults({context:{packageRoot},statuses:saved,target:p}),ui});
});
test('session draft wins over current composite config and Back prepares nothing',async()=>{
 const draft=installDraft('codex',['codex','claude']),before=structuredClone(draft.roles);
 const result=await installFlow({draft,installState:{mode:'composite',platforms:['claude','codex'],anchor:'claude'},currentConfig:{roles:installRoles('claude')},loadRoleDefaults:()=>assert.fail('draft wins'),ui:scripted([['Configure',null]]),prepare:()=>assert.fail('Back must not prepare')});
 assert.equal(result,null);assert.deepEqual(draft.roles,before);
});
for(const platform of ['codex','claude'])test(platform+' malformed later catalog pair blocks Apply and caches failure',async()=>{
 let loads=0;const steps=[['Configure',10],['Configure',10],['Configure',null,(_rows,options)=>assert.match(installBody(options).notices.join('\n'),/catalog error/)]];
 await installFlow({draft:installDraft(platform),loadCatalog:()=>{loads++;return {status:'ready',catalog:{platform,pairs:[catalogs[platform].pairs[0],{model:'',effort:'unknown'}]}};},ui:scripted(steps),prepare:()=>assert.fail('invalid catalog cannot prepare')});assert.equal(loads,1);assert.equal(steps.length,0);
});
test('catalog exception keeps diagram and Back available without preparing',async()=>{
 const steps=[['Configure',10],['Configure',null,(_rows,options)=>assert.match(installBody(options).notices.join('\n'),/catalog error/)]];
 await installFlow({draft:installDraft('codex'),loadCatalog:()=>{throw Error('offline');},ui:scripted(steps),prepare:()=>assert.fail('catalog error cannot prepare')});assert.equal(steps.length,0);
});
test('Back traverses role, platform, model, effort, hosts and Configure inputs without prepare',async()=>{
 const steps=[['Configure',0],['Scouter',0],['Platform — Scouter',null],['Scouter',1],['Model — Scouter',0],['Effort — Scouter',null],['Model — Scouter',null],['Scouter',null],['Configure',6],['Hosts — CLIs where you start ARC sessions',null],['Configure',7],['Configure',8],['Configure',9],['Configure',null]],ui=scripted(steps);
 ui.text=async()=>null;
 await installFlow({ui,prepare:()=>assert.fail('Back cannot prepare')});assert.equal(steps.length,0);
});
test('Configure input Back discards unconfirmed text and keeps language and role draft',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs'),draft=installDraft('claude');draft.roles.arc_scouter={platform:'claude',model:'claude-fable-5-2',effort:'low'};
 const steps=[['Configure',8],['Configure',9],['Configure',null]],ui=scripted(steps);
 ui.text=async(title,initial)=>{const events=[{name:'text',text:'999'},{name:'down'},{name:'enter'}],screens=[];const result=await createTuiInterface({viewport:()=>({columns:120,rows:40}),render:s=>{screens.push(s);return{selectionEnabled:true};},nextEvent:async()=>events.shift()}).text(title,initial);assert.equal(screens.at(-1).rows[0],'5999');return result;};
 await installFlow({draft,ui,prepare:()=>assert.fail('Back cannot prepare')});assert.equal(draft.settings.language,'ko');assert.equal(draft.settings.maxConcurrentSubagents,5);assert.deepEqual(draft.roles.arc_scouter,{platform:'claude',model:'claude-fable-5-2',effort:'low'});
});
test('Configure validates limits and composite Apply sends settings to S',async()=>{
 const steps=[['Configure',8],['Configure',ROLES.length+3],['Configure',10]],pages=[],ui=scripted(steps,pages),inputs=['0','-1','１２','9007199254740992','3'];
 ui.text=async title=>{assert.equal(title,'Concurrent subagents');assert.ok(inputs.length,'unexpected concurrent input');return inputs.shift();};
 const result=await installFlow({draft:installDraft('codex',['claude','codex']),ui});assert.equal(result.settings.language,'ko');assert.equal(Object.hasOwn(result.settings,'maxTotalSubagents'),false);assert.equal(result.settings.maxConcurrentSubagents,3);assert.equal(result.settings.skipGlobal,false);assert.equal(result.settings.concurrentSelected,true);assert.deepEqual(pages,Array.from({length:4},()=>({title:'Invalid limit',rows:['Enter a positive whole number.']})));
});
test('editing one composite role preserves other roles and returns canonical fields',async()=>{
 const draft=installDraft('codex',['claude','codex']),before=structuredClone(draft.roles),steps=[['Configure',2],['Planner',0],['Platform — Planner',0],['Planner',1],['Model — Planner',0],['Effort — Planner',0],['Planner',3],['Configure',10]];
 const result=await installFlow({draft,ui:scripted(steps)});assert.deepEqual(result.config.roles.arc_planner,{platform:'claude',...catalogs.claude.pairs[0]});for(const role of roles.filter(r=>r!=='arc_planner'))assert.deepEqual(result.config.roles[role],before[role]);for(const role of roles)assert.deepEqual(Object.keys(result.config.roles[role]).sort(),['effort','model','platform']);
});
for(const platform of ['codex','claude'])test(platform+' edited role serializes its native effort field',async()=>{
 const steps=[['Configure',0],['Scouter',1],['Model — Scouter',0],['Effort — Scouter',0],['Scouter',3],['Configure',10]],before=structuredClone(models[platform]);
 const result=await installFlow({draft:installDraft(platform),ui:scripted(steps)});assert.deepEqual(result.roles.arc_scouter,{model:catalogs[platform].pairs[0].model,[platform==='codex'?'model_reasoning_effort':'effort']:catalogs[platform].pairs[0].effort});assert.deepEqual(models[platform],before);
});

// A short name left in the catalog or in a default must fail this flow.
test('Claude model menu and arrows offer no short names and the package defaults Apply unchanged',async()=>{
 const expected=[...new Set(catalogs.claude.pairs.map(pair=>pair.model))],menu=[],cycled={left:[],right:[]};
 const steps=[['Configure',0],['Scouter',1],['Model — Scouter',null,rows=>menu.push(...rows)],['Scouter',null,(_rows,options)=>{
  for(const direction of ['left','right'])for(let index=0;index<expected.length;index++){
   options.onHorizontal({selected:1,direction});
   cycled[direction].push(options.renderBody({selected:0,columns:120,rows:40}).rows[1].replace(/^Model [^ ]+ (.+) [^ ]+$/,'$1'));
  }
 }],['Configure',null]];
 await installFlow({draft:installDraft('claude'),ui:scripted(steps)});assert.equal(steps.length,0);
 assert.deepEqual(menu,expected);
 for(const direction of ['left','right'])assert.deepEqual([...cycled[direction]].sort(),[...expected].sort(),direction);
 for(const name of ['fable','opus','sonnet','haiku'])for(const offered of [menu,cycled.left,cycled.right])assert.equal(offered.includes(name),false,name);
 const applied=await installFlow({draft:installDraft('claude'),ui:scripted([['Configure',10]])});
 assert.deepEqual(applied.roles,Object.fromEntries(roles.map(role=>[role,{model:'claude-opus-5-6',effort:'medium'}])));
});

// Task 15: missing diagram entry, wrong gates, or lost settings must fail these flows.
const installStatuses=statuses.map(status=>({...status,authentication:{authStatus:'authenticated'},cliVersion:{version:'1.0.0'}}));
const absentGemini={platform:'gemini',state:'absent',cliVersion:{reason:'cli_not_found'}};
const absentGrok={platform:'grok',state:'absent',cliVersion:{reason:'cli_not_found'}};
const installRoles=platform=>Object.fromEntries(roles.map(role=>[role,{platform,model:models[platform].roles[role].model,effort:models[platform].roles[role][platform==='codex'?'model_reasoning_effort':'effort']} ]));
const installDraft=(platform='codex',hosts=[platform])=>({roles:installRoles(platform),hosts});
// The 80x24 diagram needs "model · effort" on one card line; versioned catalog names wrap there.
const narrowDraft=()=>{const draft=installDraft('claude');for(const role of roles)draft.roles[role].model='claude-test';return draft;};
function installFlow(options){
 assert.equal(typeof setup.runInstallFlow,'function','Task 15 exports the install flow');
 return setup.runInstallFlow({statuses:installStatuses,draft:{},installState:{mode:'standalone',platforms:[]},loadRoleDefaults:p=>structuredClone(models[p].roles),loadCatalog:async p=>({status:'ready',catalog:catalogs[p]}),prepare:async options=>options,...options});
}
const installBody=(options,selected=10,columns=120,rows=40)=>options.renderBody({selected,columns,rows,blink:true});

test('Configure ←/→ moves between neighbors in the same role tier',async()=>{
 const neighbors=[
  [1,'right',2],[2,'left',1],[1,'left',undefined],[2,'right',undefined],
  [0,'left',undefined],[0,'right',undefined],
  [3,'right',4],[4,'right',5],[5,'right',undefined],[4,'left',3],[5,'left',4],[3,'left',undefined],
 ];
 await installFlow({ui:scripted([['Configure',null,(_rows,options)=>{
  for(const [columns,rows] of [[120,40],[80,24],[60,20],[39,16]]){
   for(const [selected,direction,expected] of neighbors){
    assert.equal(options.onHorizontal({selected,direction,columns,rows}),expected,`${columns}×${rows}: row ${selected}, ${direction}`);
   }
  }
 }]])});
});

test('Configure ←/→ on settings rows cycles only Run mode and Language',async()=>{
 await installFlow({draft:installDraft(),ui:scripted([['Configure',null,(_rows,options)=>{
  for(const selected of [6,9,10,11]){
   const before=installBody(options,selected);
   for(const direction of ['left','right']){
    assert.equal(options.onHorizontal({selected,direction}),undefined);
    assert.deepEqual(installBody(options,selected),before);
   }
  }
  for(const [selected,label,initial,alternate] of [[7,'Run mode','Supervised','Full Auto'],[8,'Language','English','Korean']]){
   const selectedRow=()=>{
    const body=installBody(options,selected);
    return body.rows[body.selected];
   };
   assert.equal(selectedRow(),`${label.padEnd(22)}◀ ${initial} ▶`);
   for(const direction of ['left','right']){
    assert.equal(options.onHorizontal({selected,direction}),undefined);
    assert.equal(selectedRow(),`${label.padEnd(22)}◀ ${alternate} ▶`);
    assert.equal(options.onHorizontal({selected,direction}),undefined);
    assert.equal(selectedRow(),`${label.padEnd(22)}◀ ${initial} ▶`);
   }
  }
 }]])});
});

test('Configure hint names Move on role rows and Change on settings rows',async()=>{
 await installFlow({ui:scripted([['Configure',null,(_rows,options)=>{
  for(const [columns,rows] of [[120,40],[80,24],[60,20],[39,16]]){
   for(let selected=0;selected<=11;selected++){
    const expected=selected<6?'↑/↓ Select · ←/→ Move · Enter Continue · Esc Home':'↑/↓ Select · ←/→ Change · Enter Continue · Esc Home';
    assert.equal(installBody(options,selected,columns,rows).hint,expected,`${columns}×${rows}: row ${selected}`);
   }
  }
 }]])});
});

test('Configure restarts diagram flow on card selection and uses the resized path',async()=>{
 const draft=installDraft();
 draft.roles.arc_tester.model='a'.repeat(15);
 await installFlow({draft,ui:scripted([['Configure',null,(_rows,options)=>{
  const render=(selected,frame,columns=80,motion=true)=>options.renderBody({selected,frame,columns,rows:25,motion});
  const roleAt=(body,row,col)=>body.rowSpans[row].find(span=>span.from<=col&&col<span.to)?.role;
  const flowSpans=body=>body.rowSpans.flatMap(spans=>spans??[]).filter(span=>span.role.startsWith('flow'));
  const upper=render(1,9);
  const switched=render(4,9);
  // Medium has two body rows at width 20, so H = 6 and the lower tier starts at H + 2 + 1.
  assert.equal(switched.selected,9);
  assert.equal(roleAt(upper,4,45),'flowHead');
  assert.equal(roleAt(switched,9,46),'flowHead');
  for(const row of [7,8])assert.equal(roleAt(switched,row,46),'flowTail1');
  for(const col of [43,49])assert.equal(roleAt(render(4,10),9,col),'flowHead');
  assert.equal(flowSpans(render(4,10,80,false)).length,0);
  assert.equal(flowSpans(render(6,19)).length,0);
  assert.equal(roleAt(render(4,20),9,46),'flowHead');
  assert.equal(flowSpans(render(4,34,72)).length,0);
  assert.equal(roleAt(render(4,34,80),9,46),'flowHead');
  // At width 24, the model and effort fit on one row and the drop moves to column 54.
  const widened=render(4,34,100);
  assert.equal(widened.selected,8);
  assert.equal(flowSpans(widened).length,0);
  const resized=render(4,35,100);
  assert.equal(roleAt(resized,8,54),'flowHead');
  const next=render(4,36,100);
  for(const col of [51,57])assert.equal(roleAt(next,8,col),'flowHead');
  assert.match(resized.rows[9],/a{15} · medium/);
 }]])});
});

test('Configure anchors a selected lower card to its label when a model wraps',async()=>{
 const draft=installDraft();
 draft.roles.arc_scouter.model='claude-opus-5-5-20261101';
 await installFlow({draft,ui:scripted([['Configure',null,(_rows,options)=>{
  const lower=installBody(options,5,80,25);
  assert.equal(lower.selected,9);
  assert.match(lower.rows[lower.selected],/┏━ > Reviewer /);
  assert.equal(installBody(options,0,80,25).selected,4);
 }]])});
});

test('Hosts emits only the specified action kinds',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs');
 let screen;const ui=createTuiInterface({viewport:()=>({columns:120,rows:40}),render(value){screen=value;return {selectionEnabled:true};},nextEvent:async()=>({name:'escape'})});
 await assert.rejects(()=>setup.editHosts({ui,hosts:[],rolePlatforms:[],availabilityOf:()=>({selectable:true})}),{code:'ARC_TUI_HOME'});
 assert.deepEqual(screen.rowKinds,[undefined,undefined,undefined,undefined,'confirm','cancel']);
});
test('Configure kinds track full, compact, scrolled and guard bodies',async()=>{
 await installFlow({ui:scripted([['Configure',null,(_rows,options)=>{
  assert.deepEqual(installBody(options).rowKinds.slice(-6),[undefined,undefined,undefined,undefined,'confirm','cancel']);
  for(const [columns,rows]of [[120,40],[80,24],[80,16],[40,16]]){
   const body=installBody(options,11,columns,rows);
   assert.deepEqual(body.rowKinds,body.rows.map(row=>row.startsWith('Apply — ')?'confirm':row==='Back'?'cancel':undefined));
   assert.equal(body.rowSpans.length,body.rows.length);
   assert.equal(body.rows.at(-7),'');
   assert.equal(body.rowSpans.at(-7),undefined);
   assert.equal(body.rowKinds.at(-1),'cancel');
  }
  const guard=installBody(options,11,20,10);assert.equal(guard.selected,undefined);assert.equal(guard.rowKinds,undefined);
 }]])});
});
test('Switch confirmation emits Continue confirm and Back cancel',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs');let screen;const events=[{name:'up'},{name:'enter'}];
 const capture=createTuiInterface({viewport:()=>({columns:120,rows:40}),render(value){screen=value;return {selectionEnabled:true};},nextEvent:async()=>events.shift()});
 await installFlow({draft:installDraft('codex'),installState:{mode:'composite',platforms:['claude','codex']},ui:{menu:async(title,rows,options)=>{
  if(title!=='Configure')return capture.menu(title,rows,options);
  assert.equal(rows[10],'Apply — Codex');return 10;
 }}});
 assert.deepEqual(screen.rowKinds,[undefined,undefined,'confirm','cancel']);
});

test('Configure rows are in order on the first screen',async()=>{
 const loaded=[],steps=[['Configure',null,(rows,options)=>{
  assert.deepEqual(rows,[...names,'Hosts                 Claude','Run mode              Supervised','Language              English','Concurrent subagents  5','Apply — Claude']);
  assert.equal('editInstallSettings' in setup,false);assert.equal(options.backRow,true);assert.equal(options.refreshMs,600);
  const body=installBody(options,0);assert.match(body.rows.join('\n'),/┏━ > Scouter/);assert.match(body.rows.join('\n'),/Orchestrator/);
  assert.deepEqual(options.notice,[]);assert.ok(body.rows.includes('Hosts                 Claude'));assert.ok(body.rows.includes('Apply — Claude'));
 }]];
 assert.equal(await installFlow({ui:scripted(steps),loadCatalog:async p=>{loaded.push(p);return {status:'ready',catalog:catalogs[p]};}}),null);
 assert.deepEqual(loaded,['claude']);assert.equal(steps.length,0);
});

test('Configure limit input retries invalid values and passes the concurrent selection',async()=>{
 const steps=[['Configure',8],['Configure',ROLES.length+3],['Configure',10]],pages=[],ui=scripted(steps,pages);
 const inputs=[['Concurrent subagents','5','0'],['Concurrent subagents','0','3']];
 ui.text=async(title,raw)=>{const [label,initial,value]=inputs.shift();assert.equal(title,label);assert.equal(raw,initial);return value;};
 const draft=installDraft(),result=await installFlow({draft,ui});
 assert.equal(result.skipGlobal,false);assert.equal(result.runMode,'supervised');assert.equal(result.language,'ko');assert.equal(Object.hasOwn(result,'maxTotalSubagents'),false);assert.equal(result.maxConcurrentSubagents,3);assert.equal(result.concurrentSelected,true);
 assert.deepEqual([...draft.settings.touched],['language','maxConcurrentSubagents']);
 assert.deepEqual(pages,[{title:'Invalid limit',rows:['Enter a positive whole number.']}]);assert.equal(inputs.length,0);assert.equal(steps.length,0);
});

const mixedStatuses=()=>[installStatuses[0],{...installStatuses[1],settings:{runMode:'full-auto',language:'ko',limits:{max_total_subagents:20,max_concurrent_subagents:2}}}];
const uninstalledHostStatuses=()=>mixedStatuses().map(status=>status.platform==='codex'?{...status,state:'absent'}:status);
const fullAutoNotice='Full Auto: ARC auto-approves specs, plans, choices; push/merge/holds ask you.';
test('install settings draft defaults missing run mode and detects mixed values',()=>{
 const saved=mixedStatuses(),settings=setup.installSettingsDraft(saved,['codex','claude']);
 assert.equal(settings.runMode,'supervised');
 assert.deepEqual([...settings.mixed],['runMode','language','maxConcurrentSubagents']);assert.equal(settings.touched.size,0);
 assert.deepEqual(setup.installSettingsDraft([],['codex']),{runMode:'supervised',language:'en',maxConcurrentSubagents:5,mixed:new Set(),touched:new Set()});
});

test('install settings draft inherits all four values from the installed platform',()=>{
 const saved=uninstalledHostStatuses();
 assert.deepEqual(setup.installSettingsDraft(saved,['codex','claude']),{
  runMode:'full-auto',language:'ko',maxConcurrentSubagents:2,mixed:new Set(),touched:new Set(),
 });
});

test('install settings draft inherits all four values when a platform has no status',()=>{
 const saved=mixedStatuses().filter(status=>status.platform==='claude');
 assert.deepEqual(setup.installSettingsDraft(saved,['codex','claude']),{
  runMode:'full-auto',language:'ko',maxConcurrentSubagents:2,mixed:new Set(),touched:new Set(),
 });
});

test('install settings draft compares an incomplete platform without settings using defaults',()=>{
 const saved=[mixedStatuses()[1],{platform:'codex',state:'incomplete'}];
 const settings=setup.installSettingsDraft(saved,['claude','codex']);
 assert.deepEqual([...settings.mixed],['runMode','language','maxConcurrentSubagents']);
});

test('install settings draft uses settings fields available on an incomplete platform',()=>{
 const saved=[mixedStatuses()[1],{platform:'codex',state:'incomplete',settings:{language:'ko',limits:{max_total_subagents:20}}}];
 const settings=setup.installSettingsDraft(saved,['claude','codex']);
 assert.deepEqual([...settings.mixed],['runMode','maxConcurrentSubagents']);
});

test('Configure omits mixed run mode from Apply when an incomplete installation has Full Auto',async t=>{
 const userHome=realpathSync(mkdtempSync(path.join(tmpdir(),'arc-configure-incomplete-')));
 t.after(()=>rmSync(userHome,{recursive:true,force:true}));
 const arc=path.join(userHome,'.codex/skills/arc');
 mkdirSync(arc,{recursive:true});
 writeFileSync(path.join(arc,'settings.toml'),'version = 2\nlanguage = "en"\nrun_mode = "full-auto"\n');
 const native=loadNative({artifactDirectory:'build/native'}),safeFs={openRoot:root=>openRoot(root,{native})};
 const incomplete=(await collectStatus({userHome,cwd:userHome,env:{},safeFs})).find(status=>status.platform==='codex');
 assert.equal(incomplete.state,'incomplete');
 const claude=installStatuses.find(status=>status.platform==='claude');
 const installed={...claude,settings:{...claude.settings,runMode:'supervised'}};
 const platforms=['claude','codex'];
 const settings=setup.installSettingsDraft([installed,incomplete],platforms);
 assert.deepEqual([...settings.mixed],['runMode']);
 const plan={rule:'D1-c',platforms,anchor:'claude'};
 const result=setup.installPrepareOptions(plan,{...installDraft('claude',platforms),settings},catalogs);
 assert.deepEqual(result.settings,{skipGlobal:false,language:'en',maxConcurrentSubagents:5});
});

test('adding an uninstalled Host displays and prepares the inherited composite settings',async()=>{
 const draft=installDraft('claude');
 let settingsRows;
 const steps=[['Configure',6],['Hosts — CLIs where you start ARC sessions',1],['Hosts — CLIs where you start ARC sessions',4],['Configure',10,rows=>{settingsRows=rows.slice(7,10);}]];
 const result=await installFlow({statuses:uninstalledHostStatuses(),draft,installState:{mode:'standalone',platforms:['claude']},ui:scripted(steps)});
 assert.equal(result.target,'composite');
 assert.deepEqual(result.platforms,['claude','codex']);
 assert.deepEqual(result.settings,{skipGlobal:false,runMode:'full-auto',language:'ko',maxConcurrentSubagents:2});
 assert.deepEqual(settingsRows,['Run mode              Full Auto','Language              Korean','Concurrent subagents  2']);
});

test('Configure updates the Full Auto notice within one menu on either arrow',async()=>{
 await installFlow({draft:installDraft(),ui:scripted([['Configure',null,(_rows,options)=>{
  const supervised=installBody(options,7,80,23);
  options.onHorizontal({selected:7,direction:'right'});
  const fullAuto=installBody(options,7,80,23);
  const compact=installBody(options,11,40,16);
  options.onHorizontal({selected:7,direction:'left'});
  const reverted=installBody(options,7,80,23);

  assert.deepEqual([supervised.notices,fullAuto.notices,reverted.notices],[[],[fullAutoNotice],[]]);
  assert.equal(wrapDetailRows([fullAutoNotice],80).length,1);
  assert.match(supervised.rows[0],/^ {13}╭─ Architect /);
  assert.match(fullAuto.rows[0],/^Scouter +Codex +/);
  assert.equal(compact.rows[compact.selected],'Back');
  assert.ok(compact.rows.length<11);
  assert.deepEqual(reverted,supervised);
 }]])});
});

test('Configure shows the full diagram at 25 rows for Supervised and 26 rows for Full Auto at 80 columns',async()=>{
 await installFlow({draft:installDraft(),ui:scripted([['Configure',null,(_rows,options)=>{
  assert.match(installBody(options,7,80,22).rows[0],/^Scouter +Codex +/);
  assert.match(installBody(options,7,80,23).rows[0],/^ {13}╭─ Architect /);
  options.onHorizontal({selected:7,direction:'right'});
  assert.match(installBody(options,7,80,23).rows[0],/^Scouter +Codex +/);
  assert.match(installBody(options,7,80,24).rows[0],/^ {13}╭─ Architect /);
 }]])});
});

test('Configure appends the Full Auto notice after existing notices when Enter cycles a mixed Run mode',async()=>{
 const reason='! Hosts: Codex - Unavailable (unauthorized)';
 const saved=mixedStatuses().map(status=>status.platform==='codex'?{...status,authentication:{authStatus:'unauthorized'}}:status);
 const notices=[];
 const capture=(_rows,options)=>notices.push(installBody(options).notices);
 const steps=[['Configure',7,capture],['Configure',7,capture],['Configure',7,capture],['Configure',null,capture]];
 await installFlow({statuses:saved,draft:installDraft('claude',['claude','codex']),ui:scripted(steps)});
 assert.deepEqual(notices,[[reason],[reason],[reason,fullAutoNotice],[reason]]);
});

test('(mixed) field untouched is omitted, touched applies to S',async()=>{
 const saved=mixedStatuses(),draft=installDraft('codex',['codex','claude']),plan={rule:'D1-c',platforms:['claude','codex'],anchor:'claude'};
 const untouched=await installFlow({statuses:saved,draft,ui:scripted([['Configure',10,rows=>assert.deepEqual(rows.slice(7,10),[
  'Run mode              (mixed)','Language              (mixed)','Concurrent subagents  (mixed)',
 ])]])});
 assert.deepEqual(untouched.settings,{skipGlobal:false});

 const steps=[['Configure',7],['Configure',8],['Configure',ROLES.length+3],['Configure',10]],ui=scripted(steps);
 const inputs=['4'];ui.text=async(title,raw)=>{assert.equal(title,'Concurrent subagents');assert.equal(raw,'');assert.ok(inputs.length,'unexpected concurrent input');return inputs.shift();};
 const options=await installFlow({statuses:saved,draft,ui});
 assert.deepEqual(options.settings,{skipGlobal:false,runMode:'supervised',language:'en',maxConcurrentSubagents:4,concurrentSelected:true});assert.deepEqual(options.platforms,['claude','codex']);
 for(const rule of ['D1-c','D1-d','D1-e']){const value=setup.installPrepareOptions({...plan,rule},draft,catalogs);assert.equal(value.target,'composite');assert.equal(value.config.version,4);assert.deepEqual(value.config.roles,draft.roles);assert.ok(value.config.revision);}
 const single=setup.installPrepareOptions({rule:'D1-b',platforms:['codex'],anchor:'codex'},draft,catalogs);assert.equal(single.switchFromComposite,true);assert.deepEqual(single.roles,models.codex.roles);assert.strictEqual(single.verifiedCatalog,catalogs.codex);assert.equal(single.skipGlobal,false);assert.equal(single.runMode,'supervised');
});

test('Configure cancels mixed limit input without applying a value',async()=>{
 const draft=installDraft('codex',['claude','codex']);
 const ui=scripted([['Configure',9],['Configure',10]]);
 ui.text=async(title,raw)=>{assert.equal(title,'Concurrent subagents');assert.equal(raw,'');return null;};
 const result=await installFlow({statuses:mixedStatuses(),draft,ui});
 assert.equal(draft.settings.touched.has('maxConcurrentSubagents'),false);
 assert.equal(draft.settings.maxConcurrentSubagents,2);
 assert.deepEqual(result.settings,{skipGlobal:false});
});

test('touched run mode survives a Hosts change',async()=>{
 const draft=installDraft('claude'),steps=[['Configure',7],['Configure',6],['Hosts — CLIs where you start ARC sessions',1],['Hosts — CLIs where you start ARC sessions',4],['Configure',10,(rows,options)=>{
  assert.equal(options.selected,6);
  assert.equal(rows[7],'Run mode              Full Auto');
 }]];
 const result=await installFlow({draft,ui:scripted(steps)});
 assert.deepEqual(result.platforms,['claude','codex']);assert.equal(result.settings.runMode,'full-auto');assert.equal(draft.settings.touched.has('runMode'),true);
});

test('hosts lock role platforms and preview mode in Apply',async()=>{
 const steps=[['Configure',6],['Hosts — CLIs where you start ARC sessions',1,(rows)=>{assert.equal(rows[0],'[ ] Claude');assert.equal(rows[1],'[■] Codex   (used by Scouter, Architect, Planner, Implementer, Tester, Reviewer)');assert.equal(rows[2],'[-] Gemini  - Unavailable  (capability not verified)');assert.equal(rows[3],'[ ] Grok (auth unverified)');}],['Hosts — CLIs where you start ARC sessions',0,rows=>assert.match(rows[1],/^\[■\]/)],['Hosts — CLIs where you start ARC sessions',4],['Configure',10,(_rows,options)=>{assert.deepEqual(options.notice,[]);assert.deepEqual(installBody(options).rows.slice(-6),['Hosts                 Claude, Codex','Run mode              ◀ Supervised ▶','Language              ◀ English ▶','Concurrent subagents  5','Apply — Mixed (Claude + Codex)','Back']);}]];
 const result=await installFlow({draft:installDraft(),ui:scripted(steps)});assert.deepEqual(result.platforms,['claude','codex']);assert.equal(result.target,'composite');assert.equal(result.settings.skipGlobal,false);assert.deepEqual(result.config.roles,installRoles('codex'));assert.equal(steps.length,0);
});

test('D1-b asks confirmation; Back sends nothing',async()=>{
 let calls=0;const steps=[['Configure',10],['Switch to Codex',null,(rows,options)=>{assert.deepEqual([...rows,...(options.backRow?['Back']:[])],['Continue','Back']);assert.deepEqual(options.info,['Mixed routing will be turned off.']);}],['Configure',null]];
 assert.equal(await installFlow({draft:installDraft('codex',[]),installState:{mode:'composite',platforms:['claude','codex']},ui:scripted(steps),prepare:async()=>{calls++;}}),null);assert.equal(calls,0);assert.equal(steps.length,0);
 const result=await installFlow({draft:installDraft('codex',[]),installState:{mode:'composite',platforms:['claude','codex']},ui:scripted([['Configure',10],['Switch to Codex',0]])});assert.equal(result.switchFromComposite,true);
});

test('D1-f shows Operation unavailable',async()=>{
 const pages=[],steps=[['Configure',10,(_rows,options)=>assert.ok(installBody(options).rows.includes('Apply — Unverified'))],['Configure',null]];
 await installFlow({installState:{mode:'unverified',platforms:[],residualPaths:['/fixture/routing.json']},ui:scripted(steps,pages),prepare:()=>assert.fail('D1-f must not prepare')});
 assert.deepEqual(pages,[{title:'Operation unavailable',rows:['Mixed routing configuration cannot be verified.','Residual path: /fixture/routing.json','No changes were applied.']}]);
});

test('catalog failure outside S does not block Apply; inside S blocks with catalog error',async()=>{
 for(const inside of [false,true]){
  const loads=[],pages=[],steps=[['Configure',0],['Scouter',3,(_rows,options)=>{options.onHorizontal({selected:0,direction:'left'});const body=options.renderBody({selected:0,columns:120,rows:40});assert.match(body.rows[0],/Codex/);}],['Configure',0],['Scouter',3],['Configure',10,(_rows,options)=>{const body=installBody(options);assert.equal(body.notices.some(row=>row.includes('catalog error')),inside);}]];
  if(inside)steps.push(['Configure',null,(_rows,options)=>{const body=installBody(options);assert.match(body.notices.join(' '),/Unavailable \(catalog error\)/);assert.match(body.rows[body.selected],/^Apply/);}]);
  const result=await installFlow({statuses:[...installStatuses,absentGemini,absentGrok],draft:installDraft('codex',inside?['codex','claude']:['codex']),ui:scripted(steps,pages),loadCatalog:async p=>{loads.push(p);if(p==='claude')throw Error('offline');return {status:'ready',catalog:catalogs[p]};},prepare:async options=>{assert.equal(inside,false);return options;}});
  assert.equal(result?.target??null,inside?null:'codex');assert.deepEqual(loads.sort(),['claude','codex']);assert.deepEqual(pages,[]);assert.equal(steps.length,0);
 }
});

test('initial platform is Claude when both standalone',async()=>{
 const result=await installFlow({ui:scripted([['Configure',10]])});assert.equal(result.target,'claude');assert.deepEqual(result.roles,models.claude.roles);assert.equal(result.switchFromComposite,undefined);
});

test('Configure compact and guard boundaries preserve access to the controls',async()=>{
 await installFlow({draft:narrowDraft(),ui:scripted([['Configure',null,(_rows,options)=>{
  for(const [columns,rows] of [[40,18],[60,20],[80,21]]){
   const body=installBody(options,10,columns,rows);assert.match(body.rows[0],/^Scouter +Claude +/);assert.match(body.rows[5],/^Reviewer +Claude +/);assert.deepEqual(options.notice,[]);assert.deepEqual(body.rows.slice(6),['','Hosts                 Claude','Run mode              ◀ Supervised ▶','Language              ◀ English ▶','Concurrent subagents  5','Apply — Claude','Back']);assert.equal(body.rows[body.selected],'Apply — Claude');assert.ok(body.rows.length+5<=rows);
  }
  const full=installBody(options,0,80,24);assert.match(full.rows[4],/^┏━ > Scouter/);assert.equal(full.selected,4);
  assert.deepEqual(full.notices,[]);assert.equal(full.rows.length,18);assert.equal(full.position,null);
  assert.match(full.rows[10],/^╰/);assert.equal(full.rows[11],'');assert.match(full.rows[12],/^Hosts +Claude$/);
  const compact=installBody(options,11,40,16);assert.equal(compact.position,'3-13/13');assert.equal(compact.rows[compact.selected],'Back');
  for(const [columns,rows] of [[39,16],[40,15]]){
   const guard=installBody(options,0,columns,rows);assert.equal(guard.rows.join(' '),'Menu requires 40 columns and 16 rows.');assert.equal(guard.selected,undefined);
  }
 }]])});
});

test('install hosts use injected registry labels, order and reason detail',async()=>{
 assert.equal(typeof setup.editHosts,'function');const {createTestRegistries}=await import('./fixtures/platforms/zeta.mjs'),{platforms:registry}=createTestRegistries(['codex','claude','zeta','eta']);
 const hosts=['eta'],steps=[['Hosts — CLIs where you start ARC sessions',3,(rows,options)=>{assert.deepEqual(rows.slice(0,4),['[ ] Claude','[■] Codex   (used by Scouter, Architect, Planner, Implementer, Tester, Reviewer)','[ ] Zeta','[-] Eta     - Unavailable  (capability not verified)']);assert.deepEqual(options.notice({selected:3,columns:120,rows:40}),["Roles' platforms are always included.",'Eta: capability not verified']);}],['Hosts — CLIs where you start ARC sessions',3,rows=>assert.match(rows[3],/^\[-\]/)],['Hosts — CLIs where you start ARC sessions',2,rows=>assert.match(rows[3],/^\[-\]/)],['Hosts — CLIs where you start ARC sessions',4]];
 const result=await setup.editHosts({ui:scripted(steps),hosts,rolePlatforms:roles.map(()=> 'codex'),availabilityOf:id=>({selectable:id!=='eta',reason:id==='eta'?'capability_not_verified':null}),registry});assert.deepEqual(result,['codex','zeta']);assert.deepEqual(hosts,['eta']);assert.equal(steps.length,0);
 assert.deepEqual(await setup.editHosts({ui:scripted([['Hosts — CLIs where you start ARC sessions',4]]),hosts:[],rolePlatforms:[],availabilityOf:()=>({selectable:true}),registry}),[]);
 assert.equal(await setup.editHosts({ui:scripted([['Hosts — CLIs where you start ARC sessions',0],['Hosts — CLIs where you start ARC sessions',null]]),hosts:[],rolePlatforms:[],availabilityOf:()=>({selectable:true}),registry}),null);
});

test('initial composite roles and hosts come from currentConfig and D1-e prepares without confirmation',async()=>{
 const currentConfig={version:2,revision:'saved',platforms:['claude','codex'],roles:installRoles('claude')},steps=[['Configure',6,(_rows,options)=>assert.ok(installBody(options).rows.includes('Hosts                 Claude, Codex'))],['Hosts — CLIs where you start ARC sessions',1],['Hosts — CLIs where you start ARC sessions',4],['Configure',10],['Switch to Claude',0]];
 const result=await installFlow({currentConfig,installState:{mode:'composite',platforms:['claude','codex']},ui:scripted(steps)});assert.equal(result.target,'claude');assert.equal(result.switchFromComposite,true);assert.deepEqual(currentConfig.roles,installRoles('claude'));
 const {createTestRegistries}=await import('./fixtures/platforms/zeta.mjs'),{platforms:registry}=createTestRegistries();
 const changed=await installFlow({draft:installDraft('codex',['codex','claude']),registry,installState:{mode:'composite',platforms:['codex','zeta']},ui:scripted([['Configure',10]])});assert.equal(changed.target,'composite');assert.deepEqual(changed.platforms,['claude','codex']);
});

test('uninstalled initial platform uses role availability then display order fallback',async()=>{
 for(const unavailable of [false,true]){
  const saved=installStatuses.map(status=>({...status,state:'absent',authentication:{authStatus:unavailable||status.platform==='claude'?'unauthorized':'authenticated'}}));
  const result=await installFlow({statuses:[...saved,absentGemini,absentGrok],ui:scripted([['Configure',10]])});assert.equal(result.target,unavailable?'claude':'codex');
 }
});

test('role editor Done updates the diagram draft and standalone prepare roles',async()=>{
 const draft=installDraft('claude'),steps=[['Configure',0],['Scouter',3,(_rows,options)=>{
  options.onHorizontal({selected:1,direction:'right'});
  options.onHorizontal({selected:1,direction:'right'});
  options.onHorizontal({selected:1,direction:'right'});
 }],['Configure',10,(_rows,options)=>assert.match(installBody(options).rows.join('\n'),/claude-opus-4-8/)] ];
 const result=await installFlow({draft,ui:scripted(steps)});assert.equal(result.roles.arc_scouter.model,'claude-opus-4-8');assert.equal(draft.roles.arc_scouter.model,'claude-opus-4-8');assert.deepEqual(result.roles.arc_planner,models.claude.roles.arc_planner);
});

test('composite gates distinguish role and host usage and standalone ignores authentication',async()=>{
 for(const hostOnly of [false,true]){
  const saved=installStatuses.map(status=>status.platform==='claude'?{...status,authentication:{authStatus:'unauthorized',reason:'fixture denial'}}:status),draft=installDraft('codex',['codex','claude']);
  if(!hostOnly)draft.roles.arc_reviewer={...installRoles('claude').arc_reviewer};
  const steps=[['Configure',10,(_rows,options)=>{assert.ok(options.notice.includes(`! ${hostOnly?'Hosts':'Reviewer'}: Claude - Unavailable (unauthorized)`));const body=installBody(options,5,40,21);assert.equal(body.rows[5].startsWith('Reviewer ! '),!hostOnly);assert.ok(body.rows.includes('Back'));}],['Configure',null,(_rows,options)=>{const body=installBody(options);assert.match(body.notices.join(' '),/unauthorized/);assert.match(body.rows[body.selected],/^Apply/);}]];
  await installFlow({statuses:saved,draft,ui:scripted(steps),prepare:()=>assert.fail('unavailable composite cannot prepare')});
 }
 const saved=installStatuses.map(status=>({...status,authentication:{authStatus:'unauthorized',reason:'cli_not_found'}}));
 const result=await installFlow({statuses:saved,draft:installDraft(),ui:scripted([['Configure',10]])});assert.equal(result.target,'codex');
});

test('injected third host produces a version 4 routing config and registry labels',async()=>{
 const {createTestRegistries}=await import('./fixtures/platforms/zeta.mjs'),{platforms:registry}=createTestRegistries(),draft=installDraft('codex',['zeta','claude','codex']);
 const result=await installFlow({draft,registry,statuses:[...installStatuses,{platform:'zeta',state:'absent',authentication:{authStatus:'unknown'}}],loadCatalog:async p=>({status:'ready',catalog:p==='zeta'?{platform:'zeta',pairs:[{model:'opus',effort:'high'}]}:catalogs[p]}),ui:scripted([['Configure',10,(_rows,options)=>assert.deepEqual(options.notice,['Zeta: auth unverified'])]])});
 assert.deepEqual(result.platforms,['claude','codex','zeta']);assert.equal(result.config.version,4);assert.deepEqual(result.config.platforms,['claude','codex','zeta']);assert.equal(result.settings.skipGlobal,false);
});

test('Configure ↑/↓ follows screen tiers in Large and Medium',async()=>{
 const moves=[
  [1,'up',11],[2,'up',11],[0,'up',1],[1,'down',0],[2,'down',0],[0,'down',3],
  [3,'up',0],[4,'up',0],[5,'up',0],[3,'down',6],[4,'down',6],[5,'down',6],
  [6,'up',3],[11,'down',1],[6,'down',undefined],[11,'up',undefined],
 ];
 for(const selected of [7,8,9,10])moves.push([selected,'up',undefined],[selected,'down',undefined]);
 await installFlow({draft:narrowDraft(),ui:scripted([['Configure',null,(_rows,options)=>{
  for(const [columns,rows] of [[120,40],[80,24]]){
   installBody(options,0,columns,rows);
   for(const [selected,direction,expected] of moves){
    assert.equal(options.onVertical?.({selected,direction,columns,rows}),expected,
     columns+'x'+rows+' row '+selected+' '+direction);
   }
  }
 }]])});
});

test('Configure ↑/↓ stays linear in compact and guard',async()=>{
 await installFlow({ui:scripted([['Configure',null,(_rows,options)=>{
  for(const [columns,rows] of [[40,16],[39,16]]){
   installBody(options,0,120,40);
   installBody(options,0,columns,rows);
   for(let selected=0;selected<12;selected++){
    for(const direction of ['up','down']){
     assert.equal(options.onVertical?.({selected,direction,columns,rows}),undefined,
      columns+'x'+rows+' row '+selected+' '+direction);
    }
   }
  }
 }]])});
});

test('Configure arrow navigation skips the blank row in full and compact modes',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs'),{renderScreen}=await import('../../lib/tui/render.mjs');
 for(const viewport of [{columns:80,rows:24},{columns:40,rows:16}]){
  const full=viewport.columns===80;
  const events=full
   ?['down','right','right','down','up','up','up','up','enter']
   :[...Array(6).fill('down'),...Array(7).fill('up'),'enter'];
  const screens=[];
  const ui=createTuiInterface({viewport:()=>viewport,render(screen){screens.push(screen);return renderScreen(screen,viewport);},nextEvent:async()=>({name:events.shift()??'eof'})});
  assert.equal(await installFlow({draft:narrowDraft(),ui}),null);
  const [reviewer,hosts,backToRole]=full?screens.slice(3,6):screens.slice(5,8);
  assert.match(reviewer.rows[reviewer.selected],/Reviewer/);
  assert.match(hosts.rows[hosts.selected],/^Hosts +Claude$/);
  assert.equal(hosts.rows[hosts.selected-1],'');
  if(full){
   assert.match(backToRole.rows[backToRole.selected],/┏━ > Implementer/);
   assert.equal(screens[8].rows[screens[8].selected],'Back');
  }else assert.equal(backToRole.rows[backToRole.selected],reviewer.rows[reviewer.selected]);
 }
});

test('compact blocked screen keeps Back selectable through the real UI',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs'),{renderScreen}=await import('../../lib/tui/render.mjs');
 const events=[...Array.from({length:11},()=>({name:'down'})),{name:'enter'}],screens=[],viewport={columns:40,rows:16};
 const ui=createTuiInterface({viewport:()=>viewport,render:screen=>{const rendered=renderScreen(screen,viewport);screens.push({screen,rendered});return rendered;},nextEvent:async()=>events.shift()??{name:'eof'}});
 const result=await installFlow({draft:installDraft('codex',['codex','claude']),loadCatalog:async p=>p==='claude'?{status:'catalog_error'}:{status:'ready',catalog:catalogs[p]},ui,prepare:()=>assert.fail('Back cannot prepare')});
 assert.equal(result,null);assert.equal(screens.at(-1).screen.rows.at(-1),'Back');assert.equal(screens.at(-1).rendered.selectionEnabled,true);assert.ok(screens.at(-1).rendered.text.includes('Apply — Mixed (Claude + Codex)'));
});


test('Configure cycles Run mode and Language and pulses only the selected row',async()=>{
 const draft=installDraft();
 const steps=[['Configure',7,(_rows,options)=>{
  const render=(selected,frame)=>options.renderBody({selected,frame,columns:80,rows:25}).rows;
  assert.equal(render(7,0)[13],'Run mode              ◀ Supervised ▶');
  assert.equal(render(7,5)[13],'Run mode               ◀Supervised▶ ');
  assert.equal(render(8,5)[13],'Run mode              ◀ Supervised ▶');
  assert.equal(render(8,5)[14],'Language               ◀English▶ ');
  assert.equal(render(7,5)[14],'Language              ◀ English ▶');
  options.onHorizontal({selected:6,direction:'right'});
  assert.equal(draft.settings.touched.size,0);
  options.onHorizontal({selected:7,direction:'right'});
  const fullAuto=options.renderBody({selected:7,frame:0,columns:80,rows:25});
  assert.equal(fullAuto.rows[fullAuto.selected],'Run mode              ◀ Full Auto ▶');
  assert.equal(draft.settings.touched.has('runMode'),true);
 }],['Configure',8,(rows,options)=>{
  assert.equal(options.selected,7);assert.equal(rows[7],'Run mode              Supervised');
  options.onHorizontal({selected:8,direction:'left'});
  assert.equal(options.renderBody({selected:8,frame:0,columns:80,rows:25}).rows[14],'Language              ◀ Korean ▶');
  assert.equal(draft.settings.touched.has('language'),true);
 }],['Configure',null,(rows,options)=>{
  assert.equal(options.selected,8);assert.equal(rows[8],'Language              English');
 }]];
 await installFlow({draft,ui:scripted(steps)});
 assert.deepEqual([...draft.settings.touched],['runMode','language']);
});

for(const state of ['locked','unavailable','mixed'])test(`Hosts ${state} rows suppress cursor reasons until Enter when none can change`,async()=>{
 const notice='No host can be changed now.';
 const {DEFAULT_INSTALLER_REGISTRY}=await import('../../lib/platforms/index.mjs');
 const rolePlatforms=state==='locked'?DEFAULT_INSTALLER_REGISTRY.platformIds():state==='mixed'?['claude']:[];
 const availabilityOf=id=>({selectable:state==='locked'||state==='mixed'&&id==='claude',reason:state==='locked'||state==='mixed'&&id==='claude'?null:'unauthorized',status:{authentication:{reason:'fixture denial'}}});
 const steps=[['Hosts — CLIs where you start ARC sessions',0,(_rows,options)=>{
  for(const selected of [0,1,2,3,4,5])assert.deepEqual(options.notice({selected}),[notice]);
  assert.equal(options.hint,'checklist');assert.equal(options.backRow,true);
 }],['Hosts — CLIs where you start ARC sessions',1,(_rows,options)=>{
  assert.deepEqual(options.notice({selected:0}),[notice,state==='unavailable'?'Claude: unauthorized: fixture denial':"Change those roles' platform to remove Claude."]);
  assert.equal(options.info,undefined);
  for(const selected of [1,2,3,4,5])assert.deepEqual(options.notice({selected}),[notice]);
  assert.equal(options.hint,'checklist');
 }],['Hosts — CLIs where you start ARC sessions',4,(_rows,options)=>{
  assert.deepEqual(options.notice({selected:1}),[notice,state==='locked'?"Change those roles' platform to remove Codex.":'Codex: unauthorized: fixture denial']);
  assert.deepEqual(options.notice({selected:0}),[notice]);assert.equal(options.info,undefined);
 }]];
 assert.deepEqual(await setup.editHosts({ui:scripted(steps),hosts:[],rolePlatforms,availabilityOf}),rolePlatforms);
 assert.equal(steps.length,0);
});

test('Hosts glyphs distinguish locked, unavailable and toggleable rows even when checked',async()=>{
 const {createTestRegistries}=await import('./fixtures/platforms/zeta.mjs'),{platforms:registry}=createTestRegistries(['claude','codex','zeta','eta']);
 const steps=[['Hosts — CLIs where you start ARC sessions',2,(rows)=>{
  assert.deepEqual(rows.slice(0,4).map(row=>row.slice(0,3)),['[■]','[-]','[x]','[ ]']);
 }],['Hosts — CLIs where you start ARC sessions',3,(rows)=>assert.equal(rows[2],'[ ] Zeta')],['Hosts — CLIs where you start ARC sessions',4,(rows)=>assert.equal(rows[3],'[x] Eta')]];
 assert.deepEqual(await setup.editHosts({registry,hosts:['codex','zeta'],rolePlatforms:['claude'],availabilityOf:id=>({selectable:!['claude','codex'].includes(id),reason:'unauthorized'}),ui:scripted(steps)}),['claude','codex','eta']);
 assert.equal(steps.length,0);
});

test('Hosts locked and unavailable suffixes start at the same display column',async()=>{
 const steps=[['Hosts — CLIs where you start ARC sessions',null,rows=>{
  const locked=rows.find(row=>row.startsWith('[■] Codex'));
  const unavailable=rows.find(row=>row.startsWith('[-] Gemini'));
  const columns=[[locked,'(used by '],[unavailable,'- Unavailable']].map(([row,suffix])=>{
   assert.ok(row);const start=row.indexOf(suffix);assert.ok(start>=0);
   return [...row.slice(0,start)].reduce((total,character)=>total+cellWidth(character),0);
  });
  assert.deepEqual(columns,[12,12]);
 }]];
 await setup.editHosts({ui:scripted(steps),hosts:[],rolePlatforms:['codex'],availabilityOf:id=>({selectable:id!=='gemini',reason:id==='gemini'?'capability_not_verified':null})});
 assert.equal(steps.length,0);
});

test('Hosts suffixes align by label display width including wide and combining characters',async()=>{
 const {createZetaRegistries,ZETA_AUTH_NONE}=await import('./fixtures/platforms/zeta.mjs');
 for(const [label,want] of [['界界界界',['[■] Claude    (used by Scouter)','[-] Codex     - Unavailable  (unauthorized)','[-] 界界界界  - Unavailable  (unauthorized)']],['e\u0301',['[■] Claude  (used by Scouter)','[-] Codex   - Unavailable  (unauthorized)','[-] e\u0301       - Unavailable  (unauthorized)']]]){
  const {platforms:registry}=createZetaRegistries({...ZETA_AUTH_NONE,label});
  await setup.editHosts({registry,hosts:[],rolePlatforms:['claude'],availabilityOf:id=>({selectable:id==='claude',reason:id==='claude'?null:'unauthorized'}),ui:scripted([['Hosts — CLIs where you start ARC sessions',null,rows=>assert.deepEqual(rows.slice(0,3),want)]])});
 }
});

test('Hosts identifies roles in install order and locked Enter explains how to remove the host',async()=>{
 const draft=installDraft('claude',['codex','claude']);
 draft.roles.arc_planner=installRoles('codex').arc_planner;
 draft.roles.arc_tester=installRoles('codex').arc_tester;
 const steps=[['Configure',6],['Hosts — CLIs where you start ARC sessions',1,(rows,options)=>{
  assert.equal(rows[1],'[■] Codex   (used by Planner, Tester)');
  assert.deepEqual(options.notice({selected:1}),['No host can be changed now.']);
  assert.equal(options.hint,'checklist');
 }],['Hosts — CLIs where you start ARC sessions',4,(rows,options)=>{
  assert.equal(rows[1],'[■] Codex   (used by Planner, Tester)');
  assert.deepEqual(options.notice({selected:1}),['No host can be changed now.',"Change those roles' platform to remove Codex."]);
  assert.equal(options.info,undefined);
 }],['Configure',null]];
 await installFlow({statuses:[...installStatuses,absentGrok],draft,ui:scripted(steps)});assert.equal(steps.length,0);
});

test('Hosts unavailable Enter highlights the reason without adding an unavailable host',async()=>{
 const steps=[['Hosts — CLIs where you start ARC sessions',1],['Hosts — CLIs where you start ARC sessions',4,(rows,options)=>{
  assert.match(rows[1],/^\[-\] Codex/);
  assert.deepEqual(options.notice({selected:1}),["Roles' platforms are always included.",'Codex: unauthorized: fixture denial']);
  assert.equal(options.info,undefined);
 }]];
 const result=await setup.editHosts({ui:scripted(steps),hosts:[],rolePlatforms:[],availabilityOf:id=>({selectable:id!=='codex',reason:id==='codex'?'unauthorized':null,status:{authentication:{reason:'fixture denial'}}})});
 assert.deepEqual(result,[]);assert.equal(steps.length,0);
});


for(const columns of [80,40])test(`Hosts feedback stays below fixed choices at ${columns} columns`,async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs'),{renderScreen}=await import('../../lib/tui/render.mjs');
 const viewport={columns,rows:20},frames=[],events=[{name:'enter'},{name:'down'},{name:'down'},{name:'down'},{name:'down'},{name:'enter'}];
 const ui=createTuiInterface({viewport:()=>viewport,render(screen){const result=renderScreen(screen,viewport);frames.push({screen,...result});return result;},nextEvent:async()=>events.shift()??{name:'eof'}});
 assert.deepEqual(await setup.editHosts({ui,hosts:[],rolePlatforms:['claude','codex','gemini'],availabilityOf:()=>({selectable:true})}),['claude','codex','gemini']);
 for(const frame of frames){
  assert.equal(frame.screen.rows.length,6);assert.equal(frame.screen.rows[4],'Done');assert.equal(frame.screen.rows[5],'Back');
  assert.equal(frame.text.split('\n').findIndex(line=>line.trim().replace(/^> /,'')==='Done'),6);assert.equal(frame.text.split('\n')[8],'');assert.equal(frame.selectionEnabled,true);
 }
 assert.ok(frames[1].screen.notices.some(row=>row.includes("Change those roles' platform")));assert.equal(frames[2].screen.notices.length,1);
});

test('compact migration and blocking notices reserve scroll space for every install choice',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs'),{renderScreen}=await import('../../lib/tui/render.mjs');
 const viewport={columns:40,rows:16},frames=[],events=[...Array.from({length:11},()=>({name:'down'})),{name:'enter'}];
 const ui=createTuiInterface({viewport:()=>viewport,render(screen){const result=renderScreen(screen,viewport);frames.push({screen,...result});return result;},nextEvent:async()=>events.shift()??{name:'eof'}});
 const {platforms:registry}=migrationRegistries(),draft=installDraft('codex',['claude','codex']);draft.roles.arc_reviewer=installRoles('claude').arc_reviewer;
 const statuses=installStatuses.map(status=>status.platform==='claude'?{...status,authentication:{authStatus:'unauthorized'}}:status);
 assert.equal(await installFlow({ui,registry,draft,statuses,installState:{mode:'composite',platforms:['claude','codex'],anchor:'codex',legacyAnchor:true},prepare:()=>assert.fail('Back cannot prepare')}),null);
 assert.ok(frames.every(frame=>frame.selectionEnabled));assert.match(frames.at(-1).text,/> Back/);
 assert.match(frames.at(-1).text,/Mixed routing files will move/);assert.match(frames.at(-1).text,/unauthorized/);
});

test('operational Grok chooser and role editor expose auth unverified', async () => {
 const {DEFAULT_INSTALLER_REGISTRY:registry}=await import('../../lib/platforms/index.mjs');
 const {platformAvailability}=await import('../../lib/platforms/availability.mjs');
 const {selectPlatform,editRole}=await import('../../lib/tui/custom-preset.mjs');
 const status={platform:'grok',state:'installed',cliVersion:{version:'1.0.89'},authentication:{authStatus:'unknown',reason:'auth_unverified'}};
 assert.equal(platformAvailability('grok',{registry,usage:'standalone'}).selectable,true);
 const availabilityOf=id=>platformAvailability(id,{registry,usage:'role',status:id==='grok'?status:{platform:id,state:'installed',cliVersion:{version:'0.68.0'},authentication:{authStatus:'authenticated'}}});
 assert.equal(await selectPlatform({registry,roleName:'Planner',current:'grok',availabilityOf,ui:{menu:async(_title,rows,options)=>{
  assert.equal(rows[3],'Grok');
  assert.deepEqual(options.notice({selected:3}),['Grok: auth unverified; check its CLI login.']);return 3;
 }}}),'grok');
 const value=await editRole({registry,roleName:'Planner',current:{platform:'grok',model:'grok-4.6',effort:'default'},availabilityOf,loadCatalog:async()=>({pairs:[{model:'grok-4.6',effort:'default'}]}),defaultsFor:async()=>({model:'grok-4.6',effort:'default'}),ui:{menu:async(_title,_rows,options)=>{
  assert.deepEqual(options.notice({selected:0}),['Grok: auth unverified; check its CLI login.']);return 3;
 }}});
 assert.equal(value.platform,'grok');
 await setup.editHosts({registry,hosts:['grok'],rolePlatforms:[],availabilityOf,ui:{menu:async(_title,rows)=>{assert.match(rows[3],/Grok +\(auth unverified\)$/);return null;}}});
});

test('Architect display name and first roles in each full diagram row', async () => {
 assert.equal(setup.roleDisplayName('arc_architect'),'Architect');
 const {diagramRows}=await import('../../lib/tui/diagram.mjs');
 const values=names.map(role=>({role,platform:'claude',model:'opus',effort:'medium'}));
 assert.match(diagramRows(values,{selectedRole:1}).rows[0],/┏━ > Architect /);
 assert.match(diagramRows(values,{selectedRole:3}).rows[8],/^┏━ > Implementer /);
 await installFlow({draft:narrowDraft(),ui:scripted([['Configure',null,(_rows,options)=>{
  const full=installBody(options,5,80,24);
  assert.equal(full.selected,8);assert.match(full.rows[full.selected],/┏━ > Reviewer /);
  for(const [selected,columns,rows] of [[5,80,24],[5,40,16],[11,40,16],[0,39,16]]){
   const body=installBody(options,selected,columns,rows);
   assert.equal(body.rowSpans.length,body.rows.length);
   if(columns===40&&selected===11){
    assert.equal(body.rows[body.selected],'Back');
    assert.ok(body.rowSpans[0].some(span=>span.role==='accentClaude'));
    assert.equal(body.rowSpans[body.selected],undefined);
   }
  }
 }]])});
});

test('diagram screen rowActions map single-action rows and card column ranges',async()=>{
 await installFlow({ui:scripted([['Configure',null,(_rows,options)=>{
  const full=installBody(options,11,120,40);
  const width=text=>[...text].reduce((sum,char)=>sum+cellWidth(char),0);
  const row=full.rows[0],first=row.indexOf('╭'),firstEnd=row.indexOf('╮')+1;
  const second=row.indexOf('╭',firstEnd),secondEnd=row.indexOf('╮',second)+1;
  assert.deepEqual(full.rowActions?.[0],[
   {from:width(row.slice(0,first)),to:width(row.slice(0,firstEnd)),action:1},
   {from:width(row.slice(0,second)),to:width(row.slice(0,secondEnd)),action:2},
  ]);
  const connectors=full.rows.findIndex(text=>/^╭[─┼]+╮$/u.test(text.trim()));
  assert.ok(connectors>=0);
  assert.equal(full.rowActions?.[connectors],null);
  const hub=full.rows.findIndex(text=>text.includes('✦ Orchestrator'));
  const scouterEdge=full.rows[hub].indexOf('├')+1;
  assert.ok(scouterEdge>0);
  assert.deepEqual(full.rowActions?.[hub],[{from:0,to:width(full.rows[hub].slice(0,scouterEdge)),action:0}]);
  assert.deepEqual(full.rowActions?.slice(-7),[null,6,7,8,9,10,11]);
  const compact=installBody(options,11,80,16);
  assert.deepEqual(compact.rowActions?.slice(-7),[null,6,7,8,9,10,11]);
  assert.equal(compact.rowActions?.length,compact.rows.length);
 }]])});
});

test('clicking a connector beside the Scouter card does not select it',async()=>{
 const {createTuiInterface}=await import('../../lib/tui/app.mjs');
 const viewport={columns:120,rows:40};
 let reads=0,frame;
 await installFlow({ui:{menu:async(title,rows,options)=>{
  assert.equal(title,'Configure');
  const session={
   viewport:()=>viewport,
   render(screen){frame=renderScreen(screen,viewport);return frame;},
   async nextEvent(){
    const lines=frame.text.split('\n'),row=lines.findIndex(line=>line.includes('✦ Orchestrator'));
    assert.ok(row>=0);
    const connector=lines[row].indexOf('┄');
    assert.ok(connector>=0);
    if(reads===0){reads++;return {name:'click',row,col:connector};}
    if(reads===1){reads++;return {name:'click',row,col:2};}
    return {name:'enter'};
   },
  };
  assert.equal(await createTuiInterface(session).menu(title,rows,{...options,selected:11}),0);
  assert.equal(reads,2);
  return null;
 }}});
});
