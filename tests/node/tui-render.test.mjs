import test from 'node:test';
import assert from 'node:assert/strict';
import {formatLine} from '../../lib/tui/terminal.mjs';
import * as palette from '../../lib/color/palette.mjs';
const api=await import('../../lib/tui/render.mjs').catch(()=>({}));

test('row spans style the body after the two-column margin',()=>{
 const rendered=api.renderScreen({title:'T',rows:['ab'],rowSpans:[[{from:0,to:1,role:'accentCodex',fg:[94,196,214],dim:true}]],showSelection:false});
 assert.deepEqual(rendered.styles.find(style=>style.line===1)?.runs,[{from:2,to:3,role:'accentCodex',fg:[94,196,214],dim:true}]);
});

test('row spans follow their text when an action separator is inserted',()=>{
 const spans=[[{from:0,to:1,role:'diagramMuted'}],[{from:0,to:1,role:'diagramLink'}]];
 const rendered=api.renderScreen({title:'T',rows:['ab','cd'],rowKinds:[undefined,'confirm'],rowSpans:spans,showSelection:false});
 assert.deepEqual(rendered.text.split('\n').slice(1,4),['  ab','  ','  cd']);
 assert.deepEqual(rendered.styles.find(style=>style.line===3)?.runs,[{from:2,to:3,role:'diagramLink'}]);
 assert.equal(rendered.styles.some(style=>style.line===2),false);
 assert.equal(spans.length,2);
});

test('row spans preserve distinct dim and 16-color attributes on adjacent runs',()=>{
 const rowSpans=[[{from:0,to:1,role:'flowTail2',dim:true,code16Role:'accentCodexStrong'},
  {from:1,to:2,role:'flowTail2',code16Role:'accentCodexStrong'},
  {from:2,to:3,role:'flowTail2',code16Role:'accentClaudeStrong'}]];
 const rendered=api.renderScreen({title:'T',rows:['abc'],rowSpans,showSelection:false});
 assert.deepEqual(rendered.styles.find(style=>style.line===1)?.runs,[
  {from:2,to:3,role:'flowTail2',dim:true,code16Role:'accentCodexStrong'},
  {from:3,to:4,role:'flowTail2',code16Role:'accentCodexStrong'},
  {from:4,to:5,role:'flowTail2',code16Role:'accentClaudeStrong'},
 ]);
});

test('unknown platform IDs use the other accent',()=>{
 assert.equal(palette.platformAccent?.('nope')?.role,'accentOther');
 assert.equal(palette.platformAccent?.('constructor')?.role,'accentOther');
});

test('mixColor interpolates and rounds each RGB channel',()=>{
 assert.deepEqual(palette.mixColor?.([94,196,214],[255,255,255],0.5),[175,226,235]);
});
test('renderer escapes injected terminal controls in every user-visible field',()=>{
 assert.equal(typeof api.renderScreen,'function');
 const rendered=api.renderScreen({title:'Home\x1b]52;x\x07',rows:['a\rb\tc\n\x9bd'],hint:'Help\x1b[2J',selected:0},{columns:80,rows:24});
 assert.doesNotMatch(rendered.text,/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
 assert.match(rendered.text,/\\x1b\]52/);assert.match(rendered.text,/a\\x0db\\x09c\\x0a/);assert.match(rendered.text,/Help\\x1b\[2J/);
});
test('shared hints exactly describe menu, page, input and busy controls',()=>{
 assert.equal(typeof api.navigationHint,'function');
 assert.equal(api.navigationHint('menu'),'↑/↓ Select · Enter Continue · Esc Home');
 assert.equal(api.navigationHint('menu',{backLabel:'exit'}),'↑/↓ Select · Enter Continue · Esc Exit');
 assert.equal(api.navigationHint('menu',{horizontal:true}),'↑/↓ Select · ←/→ Change · Enter Continue · Esc Home');
 assert.equal(api.navigationHint('menu',{horizontal:true,backLabel:'exit'}),'↑/↓ Select · ←/→ Change · Enter Continue · Esc Exit');
 assert.equal(api.navigationHint('page'),'↑/↓ Scroll · Enter Back · Esc Home');
 assert.equal(api.navigationHint('text'),'↑/↓ Select · Type/Paste Input · Backspace Delete · Enter Continue · Esc Home');
 assert.equal(api.navigationHint('busy'),'Ctrl+C Interrupt');
 assert.equal(api.navigationHint('checklist'),'↑/↓ Select · Enter Toggle · Esc Home');
 assert.equal(api.navigationHint('checklist',{backLabel:'exit'}),'↑/↓ Select · Enter Toggle · Esc Exit');
});
test('detail wrapping preserves every escaped character without horizontal truncation',()=>{
 assert.equal(typeof api.wrapDetailRows,'function');const source='/tmp/'+('long/').repeat(30)+'END\x1b[2J\rnote';const lines=api.wrapDetailRows([source],24);
 assert.equal(lines.join(''),api.escapeTerminalText(source));assert.ok(lines.every(line=>line.length<=21));
 const wide=api.wrapDetailRows(['ＡＢＣＤＥＦＧＨＩＪＫＬＭＮ'],12);assert.equal(wide.join(''),'ＡＢＣＤＥＦＧＨＩＪＫＬＭＮ');assert.ok(wide.every(line=>[...line].length<=4));
});
test('detail wrapping breaks words only when necessary and preserves hanging indentation',()=>{
 assert.deepEqual(api.wrapDetailRows(['  alpha beta gamma delta'],18),['  alpha beta','  gamma delta']);
 assert.deepEqual(api.wrapDetailRows(['• Mixed routing will move to the Claude home'],30),['• Mixed routing will move','  to the Claude home']);
 assert.deepEqual(api.wrapDetailRows(['Mode     Mixed (Claude + Codex)'],25),['Mode     Mixed (Claude','         + Codex)']);
 assert.deepEqual(api.wrapDetailRows(['Claude   abcdefghijklmnop'],18),['Claude   abcdef','         ghijkl','         mnop']);
 assert.deepEqual(api.wrapDetailRows(['','plain text'],15),['','plain text']);
 const wide=api.wrapDetailRows(['• ＡＢＣＤＥＦＧＨＩＪ'],12);
 assert.deepEqual(wide,['• ＡＢＣ','  ＤＥＦ','  ＧＨＩ','  Ｊ']);
});
test('wrapDetailRow results are copies that callers can mutate',()=>{
 const row='alpha beta gamma',columns=12;
 const expected=api.wrapDetailRow(row,columns).map(line=>({...line}));
 const a=api.wrapDetailRow(row,columns);
 a[0].text='x';
 a.push({});
 const b=api.wrapDetailRow(row,columns);
 assert.deepEqual(b,expected);
 assert.notStrictEqual(a,b);
});
test('wrapping memo stays correct across columns and past its capacity',()=>{
 const row='alpha beta gamma delta epsilon zeta eta theta';
 const narrow=api.wrapDetailRow(row,20),wide=api.wrapDetailRow(row,40);
 assert.notDeepEqual(narrow,wide);
 assert.deepEqual(api.wrapDetailRow(row,20),narrow);
 assert.deepEqual(api.wrapDetailRow(row,40),wide);
 for(let index=0;index<600;index++)api.wrapDetailRow(`distinct row ${index}`,20);
 assert.deepEqual(api.wrapDetailRow(row,20),narrow);
 assert.deepEqual(api.wrapDetailRow(row,40),wide);

 assert.deepEqual(api.wrapDetailRow(42,20),[{text:'42',from:0,to:2,prefix:0}]);
 assert.deepEqual(api.wrapDetailRow(undefined,20),[{text:'',from:0,to:0,prefix:0}]);
 const rows=[row,'• one two three four five',42,undefined];
 for(const columns of [20,40]){
  assert.deepEqual(api.wrapDetailRows(rows,columns),rows.flatMap(value=>api.wrapDetailRow(value,columns).map(line=>line.text)));
 }
});
test('responsive footer remains outside selectable rows',()=>{for(const columns of [40,80,120]){const screen={title:'Menu',rows:['One','Two'],selected:1};const result=api.renderScreen(screen,{columns,rows:24});const lines=result.text.split('\n');assert.equal(lines.at(-3),'');assert.equal(lines.at(-2),'─'.repeat(columns-1));assert.equal(screen.rows.length,2);assert.equal(result.selectionEnabled,true);}});
test('footer reserves space and blocks hidden selected actions',()=>{assert.equal(api.renderScreen({title:'Menu',rows:['Apply'],selected:0},{columns:80,rows:4}).selectionEnabled,false);});

test('small viewport pins footer and blocks hidden actions',()=>{const result=api.renderScreen({title:'Menu',rows:['Required information','Apply'],selected:1},{columns:100,rows:4});assert.equal(result.selectionEnabled,false);assert.equal(result.text.split('\n').at(-1),'↑/↓ Select · Enter Continue · Esc Home');assert.equal(result.text.split('\n').at(-2),'─'.repeat(99));});

test('renderer returns selection safety without Review confirmation API or warning',()=>{const result=api.renderScreen({title:'Settings',rows:['Apply'],selected:0},{columns:80,rows:4});assert.equal('applyEnabled' in result,false);assert.equal(result.selectionEnabled,false);assert.doesNotMatch(result.text,/Resize terminal to review/);});

const shadowLogo=[' █████╗ ██████╗  ██████╗','██╔══██╗██╔══██╗██╔════╝','███████║██████╔╝██║     ','██╔══██║██╔══██╗██║     ','██║  ██║██║  ██║╚██████╗','╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝'];
test('home heading renders the six-row shadow logo, tagline and 38-column rule',()=>{
 const result=api.renderScreen({title:'ARC',wordmark:true,version:'0.3.0',rows:['Configure'],selected:0}),lines=result.text.split('\n');
 assert.deepEqual(lines.slice(0,6),shadowLogo);assert.equal(lines[6],' ✦ agent role coordination   ver 0.3.0');assert.equal(lines[7],'─'.repeat(38));assert.doesNotMatch(result.text,/\x1b/);assert.ok(lines.length<=16);
 const full=api.renderScreen({wordmark:true,rows:['Codex: Installed','Claude: Not installed','Configure','Update','Uninstall','Exit'],selected:2});assert.equal(full.text.split('\n').length,17);
});
test('tagline falls back to version only, then clips',()=>{
 assert.equal(api.renderScreen({wordmark:true,version:'0.3.0'},{columns:31,rows:24}).text.split('\n')[6],' ✦ ver 0.3.0');
 assert.equal(api.renderScreen({wordmark:true},{columns:27,rows:24}).text.split('\n')[6],' ✦ agent role coordination');
});
test('narrow or short viewport uses the two-row compact heading',()=>{
 assert.equal(api.wordmarkRows({columns:80,rows:24}),8);assert.equal(api.wordmarkRows({columns:24,rows:24}),2);assert.equal(api.wordmarkRows({columns:80,rows:17}),2);
 const result=api.renderScreen({wordmark:true,version:'0.3.0'},{columns:24,rows:24}),lines=result.text.split('\n');assert.equal(lines[0],'ARC ✦ ver 0.3.0');assert.equal(lines[1],'─'.repeat(23));
 assert.deepEqual(result.styles[0].runs.slice(0,3).map(run=>run.fg),[[178,245,214],[81,221,168],[16,185,129]]);
});
test('cellWidth counts box drawing, sparkle and braille as one column',()=>{
 for(const character of ['═','✦','✧','⠋','─','█','▟','←'])assert.equal(api.cellWidth(character),1);assert.equal(api.cellWidth('Ａ'),2);assert.equal(api.cellWidth('한'),2);assert.equal(api.cellWidth('\u0301'),0);
});
test('cellWidth counts the locked Hosts glyph as one column',()=>{
 assert.equal(api.cellWidth('■'),1);
});
test('cellWidth gives one cell to status map symbols',()=>{
 for(const symbol of '✓⟳◀▶━┄╌─╳┥┤│╭╮╰╯┰┝┕└▁▂▃▄▅▆▇█·●○◌⚠↑→⠹')assert.equal(api.cellWidth(symbol),1,symbol);
});
test('cellWidth matches the reference formula across the BMP and edge inputs',()=>{
 const mcpSymbols=new Set('●○◌⚠✓⟳◀▶');
 const reference=c=>/[\p{Mark}]/u.test(c)?0:mcpSymbols.has(c)||/[←-↓─-▟■✦✧⠀-⣿]/u.test(c)?1:c.codePointAt(0)>=0x1100?2:1;
 for(let code=0;code<=0xffff;code++){
  const character=String.fromCharCode(code);
  assert.equal(api.cellWidth(character),reference(character),`U+${code.toString(16)}`);
 }
 for(const character of ['😀',String.fromCodePoint(0x20000),'\u{E0100}','','ab','é']){
  assert.equal(api.cellWidth(character),reference(character),JSON.stringify(character));
 }
});
test('gradient stops are pinned',()=>{
 for(const [t,want] of [[-1,[178,245,214]],[0,[178,245,214]],[1/3,[110,231,183]],[2/3,[52,211,153]],[1,[16,185,129]],[2,[16,185,129]]])assert.deepEqual(api.gradientAt(t),want);
});
test('logo runs color filled and shadow cells only',()=>{
 const result=api.renderScreen({wordmark:true}),lines=result.text.split('\n');
 for(let row=0;row<6;row++){const runs=result.styles.find(style=>style.line===row).runs;for(let col=0;col<[...lines[row]].length;col++){
  const character=[...lines[row]][col],run=runs.find(run=>run.from<=col&&col<run.to);if(character===' '){assert.equal(run,undefined);continue;}
  assert.equal(run.role,character==='█'?'logo':'shadow');const color=api.gradientAt((col+0.75*row)/26.75);assert.deepEqual(run.fg,character==='█'?color:color.map(value=>Math.round(value*0.55)));
 }}
 assert.deepEqual(result.styles[0].runs[0].fg,[170,243,211]);
});
test('selected row is one contiguous run with a padded tail',()=>{
 const result=api.renderScreen({title:'Menu',rows:['Configure'],selected:0}),line=result.text.split('\n')[1],runs=result.styles.find(style=>style.line===1).runs;
 assert.equal(line.length,38);assert.deepEqual(runs[0],{from:0,to:11,role:'selected',fg:[236,253,245],bg:[6,95,70],bold:true});assert.equal(runs.length,2);assert.deepEqual(runs[1],{from:11,to:38,role:'selectedPad',bg:[9,70,53]});
});
test('hint segments and separators are separate runs',()=>{
 const result=api.renderScreen({title:'Menu',position:'1-2/3'}),lines=result.text.split('\n'),runs=result.styles.find(style=>style.line===lines.length-1).runs;
 assert.deepEqual(runs.map(run=>[lines.at(-1).slice(run.from,run.to),run.role,run.fg]),[['↑/↓ Select','hint',[150,170,160]],[' · ','hintSep',[70,95,85]],['Enter Continue','hint',[150,170,160]],[' · ','hintSep',[70,95,85]],['Esc Home','hint',[150,170,160]]]);
 assert.deepEqual(result.styles.find(style=>style.line===1).runs,[{from:0,to:5,role:'position',fg:[110,130,120]}]);
});
test('title uses a bold mint run on inner screens',()=>{
 const result=api.renderScreen({title:'Status',rows:['Upgrade','Back'],selected:0});assert.deepEqual(result.styles[0],{line:0,runs:[{from:0,to:6,role:'title',fg:[110,231,183],bold:true}]});assert.equal(result.text.split('\n').length,6);
});
test('rules use the pinned gradients',()=>{
 const result=api.renderScreen({wordmark:true}),lines=result.text.split('\n'),home=result.styles.find(style=>style.line===7).runs,footer=result.styles.find(style=>style.line===lines.length-2).runs;
 const colorAt=(runs,col)=>runs.find(run=>run.from<=col&&col<run.to).fg;
 assert.equal(lines[7].length,38);assert.deepEqual(colorAt(home,0),[178,245,214]);assert.deepEqual(colorAt(home,37),[23,66,51]);assert.deepEqual(footer,[{from:0,to:79,role:'rule',fg:[36,140,106]}]);
 for(const runs of [home,footer])for(let i=1;i<runs.length;i++)assert.notDeepEqual(runs[i-1].fg,runs[i].fg);
});
test('visible runs stay sorted, nonoverlapping and bounded after clipping',()=>{
 for(const columns of [8,24,27,80])for(const rows of [3,17,24]){const result=api.renderScreen({wordmark:true,rows:['Ａ😀 Configure','Back'],selected:0,position:'1/2'},{columns,rows}),lines=result.text.split('\n');assert.equal(new Set(result.styles.map(style=>style.line)).size,result.styles.length);for(const style of result.styles){let end=0;for(const run of style.runs){assert.ok(run.from>=end);assert.ok(run.to>run.from&&run.to<=[...lines[style.line]].length);end=run.to;}}}
});

test('clipped tagline retains its visible color run and full heading colors stay distinct',()=>{
 const clipped=api.renderScreen({wordmark:true},{columns:25,rows:24});assert.deepEqual(clipped.styles.find(style=>style.line===6).runs.at(-1),{from:3,to:24,role:'tagline',fg:[134,176,158]});
 const full=api.renderScreen({wordmark:true,version:'0.3.0'});assert.deepEqual(full.styles.find(style=>style.line===6).runs,[{from:1,to:2,role:'sparkle',fg:[143,237,199]},{from:3,to:26,role:'tagline',fg:[134,176,158]},{from:29,to:38,role:'version',fg:[52,211,153]}]);
});


test('inner truecolor frames stay within the PTY output budget',()=>{
 const result=api.renderScreen({title:'Uninstall',rows:['Codex','Claude','Everything (incl. CLI)','Back'],selected:2},{columns:120,rows:40});
 const bytes=result.text.split('\n').reduce((total,line,index)=>total+Buffer.byteLength(formatLine(line,result.styles.find(style=>style.line===index),'truecolor')),0);assert.ok(bytes<800,`Frame uses ${bytes} bytes; expected fewer than 800`);
});

test('status tones color only state words',()=>{
 const screen={title:'ARC',wordmark:true,version:'0.3.0',rows:['Claude: Available / Codex: Not Available','Codex: boom','','Configure'],rowTones:['status','diagnostic',undefined,undefined],selected:3},result=api.renderScreen(screen);
 assert.deepEqual(result.styles.find(style=>style.line===8)?.runs,[{from:10,to:19,role:'ok',fg:[52,211,153]},{from:29,to:42,role:'muted',fg:[128,128,128]}]);
 assert.deepEqual(result.styles.find(style=>style.line===9)?.runs,[{from:9,to:13,role:'warn',fg:[251,191,36]}]);
 assert.equal(result.text,api.renderScreen({...screen,rowTones:undefined}).text);
 for(const [row,from,to,role,fg] of [['Claude & Codex: Available',18,27,'ok',[52,211,153]],['Codex: Unauthorized',9,21,'error',[248,113,113]],['Codex: Incomplete',9,19,'warn',[251,191,36]],['Codex: weird',9,14,'warn',[251,191,36]],['Codex: unverified',9,19,'warn',[251,191,36]]]){
  const rendered=api.renderScreen({wordmark:true,rows:[row],rowTones:['status']});assert.deepEqual(rendered.styles.find(style=>style.line===8)?.runs,[{from,to,role,fg}]);
 }
 const plain=api.renderScreen({title:'Details',rows:['Codex: Available','Codex: boom']});assert.ok(!plain.styles.some(style=>style.runs.some(run=>['ok','muted','error','warn'].includes(run.role))));
});
test('wrapped diagnostic continuation is fully warned',()=>{
 const result=api.renderScreen({wordmark:true,rows:['continued message'],rowTones:['diagnostic-cont']});assert.deepEqual(result.styles.find(style=>style.line===8)?.runs,[{from:2,to:19,role:'warn',fg:[251,191,36]}]);
 const clipped=api.renderScreen({wordmark:true,rows:['Codex: Available / Claude: Unauthorized'],rowTones:['status']},{columns:30,rows:24});assert.deepEqual(clipped.styles.find(style=>style.line===8)?.runs,[{from:9,to:18,role:'ok',fg:[52,211,153]}]);
});
test('clipping a known status never changes its tone to warning',()=>{
 const result=api.renderScreen({title:'ARC',rows:['Claude: Available / Codex: Not Available'],rowTones:['status']},{columns:35,rows:24});
 assert.deepEqual(result.styles.find(style=>style.line===1).runs,[{from:10,to:19,role:'ok',fg:[52,211,153]},{from:29,to:34,role:'muted',fg:[128,128,128]}]);
});

test('frame 0 equals no frame and rest frames equal frame 0',()=>{
 const home={wordmark:true,rows:['Exit'],selected:0},first=api.renderScreen(home);for(const frame of [0,18,35,36])assert.deepEqual(api.renderScreen({...home,frame}),first);
});
test('shimmer changes colors but never text',()=>{
 const home={wordmark:true,rows:['Exit'],selected:0},first=api.renderScreen(home),next=api.renderScreen({...home,frame:9});assert.equal(next.text,first.text);assert.notDeepEqual(next.styles,first.styles);
 assert.ok(api.shimmerIntensity(13,1,9)>0.8);assert.equal(api.shimmerIntensity(0,0,9),0);assert.equal(api.shimmerIntensity(13,1,0),0);
 const mix=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
 for(const [row,col,role] of [[1,13,'logo'],[1,15,'shadow']]){const run=next.styles.find(style=>style.line===row).runs.find(run=>run.from<=col&&run.to>col),base=api.gradientAt((col+0.75*row)/26.75),intensity=api.shimmerIntensity(col,row,9);assert.equal(run.role,role);assert.deepEqual(run.fg,role==='logo'?mix(base,[240,255,248],0.7*intensity):mix(base.map(v=>Math.round(v*0.55)),[150,230,200],0.5*intensity));}
 assert.deepEqual(next.styles.find(style=>style.line===6).runs.find(run=>run.role==='sparkle').fg,[175,243,216]);
});
test('busy heading shows the braille spinner frame',()=>{
 const result=api.renderScreen({title:'Working',mode:'busy',rows:[],frame:3});assert.equal(result.text.split('\n')[0],'⠸ Working');assert.deepEqual(result.styles[0].runs,[{from:0,to:1,role:'spinner',fg:[52,211,153]},{from:2,to:9,role:'title',fg:[110,231,183],bold:true}]);
});

const diagramApi=await import('../../lib/tui/diagram.mjs').catch(()=>({}));
const {createTestRegistries}=await import('./fixtures/platforms/zeta.mjs');
const {diagramRegistry}=await import('./fixtures/platforms/diagram.mjs');
const diagramRoles=[
 ['Scouter','codex','gpt-5.5','low'],['Architect','codex','gpt-6.2-sol','high'],
 ['Planner','claude','opus','high'],['Implementer','codex','gpt-6.2-sol','medium'],
 ['Tester','codex','gpt-6.2-sol','medium'],['Reviewer','claude','opus','high'],
].map(([role,platform,model,effort])=>({role,platform,model,effort}));
const diagramCells=text=>[...text].reduce((total,character)=>total+api.cellWidth(character),0);
function renderDiagram(values=diagramRoles,options={}){
 assert.equal(typeof diagramApi.diagramRows,'function');
 return diagramApi.diagramRows(values,{columns:80,rows:24,footerRows:6,...options});
}

test('diagram flow ticks match a fresh computation after a cache miss',()=>{
 const options={registry:diagramRegistry('Zeta'),selectedRole:1};
 const t0=renderDiagram(diagramRoles,{...options,flowElapsed:0});
 const t1=renderDiagram(diagramRoles,{...options,flowElapsed:1});
 renderDiagram(diagramRoles,{...options,columns:100});
 const t1b=renderDiagram(diagramRoles,{...options,flowElapsed:1});
 assert.deepEqual(t1,t1b);
 assert.notDeepEqual(t0,t1);
});

test('painted flow does not leak into the next tick',()=>{
 for(const selectedRole of [1,0,3,5]){
  const n0=structuredClone(renderDiagram(diagramRoles,{selectedRole,flowElapsed:null}));
  const moving=renderDiagram(diagramRoles,{selectedRole,flowElapsed:1});
  assert.notDeepEqual(moving,n0);
  const n1=renderDiagram(diagramRoles,{selectedRole,flowElapsed:null});
  assert.deepEqual(n0,n1);
 }
});

test('diagram inputs changed in place are recomputed',()=>{
 const roles=diagramRoles.map(role=>({...role}));
 const blocked=new Set();
 const options={columns:80,selectedRole:1,blocked};
 const assertMatchesFresh=actual=>{
  renderDiagram(roles,{...options,columns:39});
  assert.deepEqual(actual,renderDiagram(roles.map(role=>({...role})),{...options,blocked:new Set(blocked)}));
 };
 renderDiagram(roles,options);

 roles[1].model='opus-x';
 const remodeled=renderDiagram(roles,options);
 assert.ok(remodeled.rows.some(row=>row.includes('opus-x')));
 assertMatchesFresh(remodeled);

 blocked.add(2);
 const withBlocked=renderDiagram(roles,options);
 assert.ok(withBlocked.rows.some(row=>row.includes('Planner !')));
 assertMatchesFresh(withBlocked);

 options.selectedRole=3;
 const reselected=renderDiagram(roles,options);
 assert.notEqual(reselected.selectedRow,withBlocked.selectedRow);
 assertMatchesFresh(reselected);

 options.columns=44;
 const compact=renderDiagram(roles,options);
 assert.equal(compact.mode,'compact');
 assertMatchesFresh(compact);
});

test('returned diagram arrays can be mutated without affecting later calls',()=>{
 for(const [columns,mode] of [[80,'full'],[44,'compact'],[39,'guard']]){
  const actual=renderDiagram(diagramRoles,{columns});
  assert.equal(actual.mode,mode);
  const expected=structuredClone(actual);
  actual.rows.push('x');
  actual.rowSpans.pop();
  assert.deepEqual(renderDiagram(diagramRoles,{columns}),expected);
 }
});

const largeMockup=[
 '             ╭─ Architect ──────────╮  ╭─ Planner ────────────╮',
 '             │ Codex                │─→│ Claude               │',
 '             │ gpt-6.2-sol · high   │  │ opus · high          │',
 '             ╰───────────────────┬──╯  ╰───────────────────┬──╯',
 '╭─ Scouter ────────────╮         ╰────────────┬────────────╯',
 '│ Codex                │                      │',
 '│ gpt-5.5 · low        ├┄┄┄┄┄┄┄┄┄┄┄┄┄┄ ✦ Orchestrator',
 '╰──────────────────────╯                      │',
 '                    ╭─────────────────────────┼─────────────────────────╮',
 '╭─ Implementer ─────┴──╮  ╭─ Tester ──────────┴──╮  ╭─ Reviewer ────────┴──╮',
 '│ Codex                │─→│ Codex                │─→│ Claude               │',
 '│ gpt-6.2-sol · medium │←─│ gpt-6.2-sol · medium │  │ opus · high          │',
 '╰──────────────────────╯  ╰──────────────────────╯  ╰──────────────────────╯',
 '',
 '→ next stage  ← fix loop  ┄ research  ✦ all handoffs via Orchestrator',
];

const mediumMockup=[
 '             ╭─ Architect ──────────╮  ╭─ Planner ────────────╮',
 '             │ gpt-6.2-sol · high   │─→│ opus · high          │',
 '             ╰─ Codex ───────────┬──╯  ╰─ Claude ──────────┬──╯',
 '                                 ╰────────────┬────────────╯',
 '╭─ Scouter ────────────╮                      │',
 '│ gpt-5.5 · low        ├┄┄┄┄┄┄┄┄┄┄┄┄┄┄ ✦ Orchestrator',
 '╰─ Codex ──────────────╯                      │',
 '                    ╭─────────────────────────┼─────────────────────────╮',
 '╭─ Implementer ─────┴──╮  ╭─ Tester ──────────┴──╮  ╭─ Reviewer ────────┴──╮',
 '│ gpt-6.2-sol · medium │─→│ gpt-6.2-sol · medium │─→│ opus · high          │',
 '╰─ Codex ──────────────╯←─╰─ Codex ──────────────╯  ╰─ Claude ─────────────╯',
];

const diagramSpanAt=(result,row,col)=>{
 let cellsBefore=0,codePoint=0;
 for(const glyph of result.rows[row]??''){
  cellsBefore+=api.cellWidth(glyph);
  if(cellsBefore>col)return result.rowSpans[row].find(span=>span.from<=codePoint&&codePoint<span.to);
  codePoint++;
 }
};

test('large 80x28 matches the approved tiered mockup',()=>{
 for(const footerRows of [6,7,8]){
  const result=renderDiagram(diagramRoles,{rows:28,footerRows});
  assert.equal(result.mode,'full');
  assert.deepEqual(result.rows,largeMockup);
  assert.equal(result.rowSpans.length,15);
 }
 assert.deepEqual(renderDiagram(diagramRoles,{columns:120,rows:40}).rows,largeMockup);
});

test('medium 80x24 matches the approved flat mockup',()=>{
 for(const footerRows of [6,7,8]){
  const result=renderDiagram(diagramRoles,{footerRows});
  assert.equal(result.mode,'full');
  assert.deepEqual(result.rows,mediumMockup);
 }
});

test('tier geometry keeps equal hub spacing and fixed columns',()=>{
 const large=renderDiagram(diagramRoles,{rows:28}).rows;
 const medium=renderDiagram().rows;
 assert.deepEqual([large[3][33],large[3][59],large[4][46]],['┬','┬','┬']);
 assert.deepEqual([large[5][46],large[7][46]],['│','│']);
 assert.equal(large[6][39],'✦');
 assert.equal(large[6][23],'├');
 assert.equal(large[6].slice(24,38),'┄'.repeat(14));
 assert.deepEqual([20,46,72].map(col=>large[8][col]),['╭','┼','╮']);
 assert.deepEqual([20,46,72].map(col=>large[9][col]),['┴','┴','┴']);
 assert.deepEqual([medium[5][39],medium[7][46],medium[2][33]],['✦','┼','┬']);
 for(const lines of [large,medium]){
  const hub=lines.findIndex(row=>row.includes('✦ Orchestrator'));
  const upperBottom=lines.findIndex(row=>row[33]==='┬');
  const lowerTop=lines.findIndex(row=>row[20]==='┴');
  assert.deepEqual([hub-upperBottom-1,lowerTop-hub-1],[2,2]);
 }
});

test('diagram thresholds follow tier forms',()=>{
 for(const [rows,count] of [[27,11],[28,15],[23,7],[24,11]]){
  const result=renderDiagram(diagramRoles,{rows,footerRows:8});
  assert.deepEqual([result.mode,result.rows.length],[count===7?'compact':'full',count]);
 }
 assert.equal(renderDiagram(diagramRoles,{columns:78,footerRows:8}).mode,'compact');
 assert.equal(renderDiagram(diagramRoles,{columns:79,footerRows:8}).rows.length,11);
 for(const [options,mode] of [
  [{rows:22},'full'],[{rows:21},'compact'],[{rows:22,footerRows:7},'compact'],
  [{rows:23,footerRows:7},'full'],[{columns:39},'guard'],[{rows:15},'guard'],
  [{columns:40,rows:16},'compact'],
 ])assert.equal(renderDiagram(diagramRoles,options).mode,mode,JSON.stringify(options));
 for(const columns of [72,78]){
  assert.deepEqual(renderDiagram(diagramRoles,{columns,blocked:new Set([5])}).rows,[
   'Scouter      Codex   gpt-5.5      low','Architect    Codex   gpt-6.2-sol  high',
   'Planner      Claude  opus         high','Implementer  Codex   gpt-6.2-sol  medium',
   'Tester       Codex   gpt-6.2-sol  medium','Reviewer !   Claude  opus         high','',
  ]);
 }
 assert.deepEqual(renderDiagram(diagramRoles,{rows:15}).rows,['Menu requires 40 columns and 16 rows.']);
 assert.deepEqual(renderDiagram(diagramRoles,{columns:10,rows:2}).rows,['40x16']);
 assert.deepEqual(renderDiagram(diagramRoles,{columns:40,rows:1}).rows,[]);
});

test('diagram rows fit width and avoid triangle glyphs',()=>{
 for(const [columns,rows] of [[79,24],[80,24],[80,28],[120,40],[200,60]]){
  for(const selectedRole of [undefined,0,1,2,3,4,5]){
   const result=renderDiagram(diagramRoles,{columns,rows,selectedRole,footerRows:8});
   for(const row of result.rows){
    assert.ok(diagramCells(row)<=columns-3);
    assert.doesNotMatch(row,/[▲-◀]/u);
   }
  }
 }
});

test('diagram rows carry no flow labels',()=>{
 const large=renderDiagram(diagramRoles,{rows:28}).rows;
 for(const lines of [large.slice(0,-1),renderDiagram().rows]){
  assert.doesNotMatch(lines.join('\n'),/research|design|plan|implement|test|review|plan approved|execute|assign · accept/);
 }
 assert.equal(large.at(-1),'→ next stage  ← fix loop  ┄ research  ✦ all handoffs via Orchestrator');
});

test('selection changes only the selected card',()=>{
 const lefts=[0,13,39,0,26,52];
 for(const [rows,height,hub,lowerTop] of [[28,4,6,9],[24,3,5,8]]){
  const tops=[4,0,0,lowerTop,lowerTop,lowerTop];
  const plain=renderDiagram(diagramRoles,{rows}).rows;
  for(const [selectedRole,{role}] of diagramRoles.entries()){
   const top=tops[selectedRole],left=lefts[selectedRole],right=left+24;
   const selected=renderDiagram(diagramRoles,{rows,selectedRole});
   assert.equal(selected.selectedRow,top);
   const changed=[];
   for(const [row,line] of selected.rows.entries()){
    if(line===plain[row])continue;
    changed.push(row);
    assert.equal(line.slice(0,left),plain[row].slice(0,left));
    assert.equal(line.slice(right),plain[row].slice(right));
   }
   assert.deepEqual(changed,Array.from({length:height},(_,offset)=>top+offset));
   assert.ok(selected.rows[top].slice(left,right).startsWith('┏━ > '+role+' '));
   assert.equal(selected.rows[top+height-1][right-1],'┛');
   if(selectedRole===0)assert.equal(selected.rows[hub][23],'┠');
  }
 }
});

test('form is independent of selection and blocked state',()=>{
 for(const [columns,rows,count] of [[79,24,11],[80,28,15]]){
  for(const blocked of [new Set(),new Set([0,1,2,3,4,5])]){
   for(const selectedRole of [undefined,0,1,2,3,4,5]){
    assert.equal(renderDiagram(diagramRoles,{columns,rows,footerRows:8,blocked,selectedRole}).rows.length,count);
   }
  }
 }
});

test('blocked labels and border fallback',()=>{
 const blocked=new Set([1,5]),medium=renderDiagram(diagramRoles,{blocked});
 assert.match(medium.rows[0],/╭─ Architect ! ─/);
 assert.match(medium.rows[8],/╭─ Reviewer ! ─/);
 assert.ok(medium.rowSpans[0].some(span=>span.role==='diagramWarn'&&span.dim));
 const selected=renderDiagram(diagramRoles,{columns:79,selectedRole:3,blocked:new Set([0,1,2,3,4,5])});
 assert.equal(selected.mode,'full');
 assert.match(selected.rows[8],/^┏━ > Implementer ! ━┷━━┓/);
 assert.equal(selected.rows[8][20],'┷');
 const values=diagramRoles.map((value,index)=>index===3?{...value,role:'Implementer+++'}:value);
 for(const rows of [28,24])assert.equal(renderDiagram(values,{rows}).mode,'compact');
 const wide=renderDiagram(values,{columns:120,rows:40,selectedRole:3});
 assert.equal(wide.rows.length,15);
 assert.equal(wide.rows[9][21],'┷');
 const registry=diagramRegistry('ABCDEFGHIJKLMNOP');
 const custom=diagramRoles.map(value=>({...value,platform:'zeta'}));
 assert.equal(renderDiagram(custom,{registry,rows:24,footerRows:8}).mode,'compact');
 assert.equal(renderDiagram(custom,{registry,rows:28,footerRows:8}).rows.length,15);
 const compact=renderDiagram(diagramRoles,{blocked,columns:72});
 assert.equal(compact.rows[1],'Architect !  Codex   gpt-6.2-sol  high');
 assert.equal(compact.rows[5],'Reviewer !   Claude  opus         high');
 assert.ok(compact.rowSpans[5].some(span=>span.from===0&&span.to===10&&span.role==='diagramWarn'));
 assert.deepEqual([...blocked],[1,5]);
});

test('lower-tier labels widen cards to fit the selected joint within the cap',()=>{
 const values=diagramRoles.map((value,index)=>index===3?{...value,role:'Implementer++++'}:value);
 for(const selectedRole of [undefined,3]){
  const wide=renderDiagram(values,{columns:120,rows:40,selectedRole});
  assert.equal(wide.mode,'full');
  assert.equal(wide.rows.length,15);
  assert.equal(diagramCells(wide.rows[9]),82);
  assert.equal(wide.rows[9][22],selectedRole===3?'┷':'┴');
  assert.equal(renderDiagram(values,{columns:79,rows:40,selectedRole}).mode,'compact');
 }
});

test('Medium widens to fit platform names in the bottom border within the cap',()=>{
 for(const [index,label,columns,cardWidth] of [[1,'ABCDEFGHIJKLMNOP',82,25],[0,'ABCDEFGHIJKLMNOPQRS',82,25]]){
  const registry=diagramRegistry(label);
  const values=diagramRoles.map((value,i)=>i===index?{...value,platform:'zeta'}:value);
  const medium=renderDiagram(values,{registry,columns,footerRows:8});
  assert.equal(medium.rows.length,11);
  assert.equal(diagramCells(medium.rows[8]),3*cardWidth+4);
  const {selectedRow}=renderDiagram(values,{registry,columns,footerRows:8,selectedRole:index});
  assert.equal(selectedRow,index===0?4:0);
  assert.ok(medium.rows[selectedRow+2].includes('╰─ '+label+' '));
  assert.equal(renderDiagram(values,{registry,columns:79,footerRows:8}).mode,'compact');
 }
});

test('diagram resolves injected registry labels',()=>{
 const {platforms:registry}=createTestRegistries(),values=diagramRoles.map(value=>({...value,platform:'zeta'}));
 const medium=renderDiagram(values,{registry});
 assert.match(medium.rows[1],/│ gpt-6.2-sol · high +│/);
 assert.match(medium.rows[2],/╰─ Zeta ─/);
 assert.equal(renderDiagram(values,{registry,columns:72}).rows[1],'Architect    Zeta  gpt-6.2-sol  high');
 const wideRegistry=diagramRegistry('플랫폼'.repeat(5));
 for(const columns of [107,108]){
  const wide=renderDiagram(values,{registry:wideRegistry,columns});
  assert.equal(wide.mode,'compact');
  assert.match(wide.rows[1],/^Architect    플랫폼플랫폼플랫폼플랫폼플랫폼  gpt-6.2-sol  high$/);
 }
 const wide=renderDiagram(values,{registry:wideRegistry,columns:109,rows:28,footerRows:8});
 assert.equal(wide.rows.length,15);
 assert.match(wide.rows[1],/│ 플랫폼플랫폼플랫폼플랫폼플랫폼 +│/);
 assert.ok(wide.rows.every(row=>diagramCells(row)<=106));
 for(const row of wide.rows.slice(9,13))assert.equal(diagramCells(row),106);
 assert.equal(diagramSpanAt(wide,1,54).role,'accentOther');
 assert.equal(renderDiagram(values,{registry:wideRegistry,columns:109,rows:24,footerRows:8}).mode,'compact');
});

test('flow approaches all six cards through tier branches',()=>{
 const geometry=diagramApi.cardGeometry(20,2);
 const paths=Array.from({length:6},(_,index)=>diagramApi.flowSteps(geometry,index));
 assert.deepEqual(paths.map(path=>path.length),[41,42,42,55,29,55]);
 const routes=[
  [...Array.from({length:14},(_,step)=>[6,37-step]),[6,23]],
  [[5,46],...Array.from({length:14},(_,step)=>[4,46-step]),[3,33]],
  [[5,46],...Array.from({length:14},(_,step)=>[4,46+step]),[3,59]],
  [[7,46],...Array.from({length:27},(_,step)=>[8,46-step]),[9,20]],
  [[7,46],[8,46],[9,46]],
  [[7,46],...Array.from({length:27},(_,step)=>[8,46+step]),[9,72]],
 ];
 const origins=[[4,0],[0,13],[0,39],[9,0],[9,26],[9,52]];
 for(const [index,path] of paths.entries()){
  const route=routes[index],entry=route.at(-1),[top,left]=origins[index];
  assert.deepEqual(path.slice(0,route.length),route.map(cell=>[cell]));
  const covered=path.slice(route.length).flat().map(cell=>cell.join(','));
  const expected=new Set();
  for(let row=top;row<top+4;row++)for(let col=left;col<left+24;col++){
   if(row===top||row===top+3||col===left||col===left+23)expected.add([row,col].join(','));
  }
  expected.delete(entry.join(','));
  assert.equal(covered.length,51);
  assert.deepEqual(new Set(covered),expected);
 }
 assert.deepEqual(paths[1][16],[[3,32],[3,34]]);
 assert.deepEqual(paths[0][15],[[5,23],[7,23]]);
 for(const [index,last] of [[1,[0,16]],[0,[5,0]],[3,[12,3]],[4,[12,29]]]){
  assert.deepEqual(paths[index].at(-1),[last]);
 }
});

test('flow lengths grow with medium and tall geometry',()=>{
 const lengths=geometry=>diagramRoles.map((_,index)=>diagramApi.flowSteps(geometry,index).length);
 assert.deepEqual(lengths(diagramApi.cardGeometry(20,1)),[40,41,41,54,28,54]);
 const tall=diagramApi.cardGeometry(20,3);
 assert.deepEqual([tall.H,tall.k,tall.T],[8,3,6]);
 assert.deepEqual(lengths(tall),[42,44,44,57,31,57]);
});

test('wrapped model grows h, k and line counts',()=>{
 const values=diagramRoles.map((value,index)=>index===1?{...value,model:'a'.repeat(25)}:value);
 const large=renderDiagram(values,{rows:32,footerRows:8});
 const medium=renderDiagram(values,{rows:31,footerRows:8});
 assert.equal(large.rows.length,19);
 assert.equal(large.rows[8][39],'✦');
 assert.equal(medium.rows.length,13);
 assert.equal(medium.rows[6][39],'✦');
 assert.equal(renderDiagram(values,{rows:25,footerRows:8}).mode,'compact');
});

test('diagram wraps at the last fitting model separator',()=>{
 const prefix='abc-defghijklmnopq';
 for(const separator of ['-','/','.','_',':']){
  const values=diagramRoles.map((value,index)=>index===1?{...value,model:prefix+separator+'tail'}:value);
  for(const [rows,modelRow] of [[32,2],[26,1]]){
   const result=renderDiagram(values,{rows,footerRows:8});
   assert.equal(result.mode,'full');
   assert.ok(result.rows[modelRow].startsWith(' '.repeat(13)+'│ '+prefix+separator+'  │'));
   assert.match(result.rows[modelRow+1],/^ {13}│ tail · high +│/);
  }
 }
});

test('diagram puts effort on its own line when it cannot fit after the wrapped model',()=>{
 const values=diagramRoles.map((value,index)=>index===1?{...value,model:'claude-opus-5-5-20261101-preview'}:value);
 for(const [rows,modelRow,count] of [[34,2,21],[30,1,17]]){
  const result=renderDiagram(values,{rows,footerRows:8});
  assert.equal(result.mode,'full');
  assert.equal(result.rows.length,count);
  assert.match(result.rows[modelRow],/^ {13}│ claude-opus-5-5- +│/);
  assert.match(result.rows[modelRow+1],/^ {13}│ 20261101-preview +│/);
  assert.match(result.rows[modelRow+2],/^ {13}│ · high +│/);
 }
 assert.equal(renderDiagram(values,{rows:29,footerRows:8}).mode,'compact');
});

test('diagram flow colors leave all frame text and non-box glyphs intact',()=>{
 const still=renderDiagram(diagramRoles,{selectedRole:1});
 const length=diagramApi.flowSteps(diagramApi.cardGeometry(20,1),1).length;
 const period=Math.ceil(length/3)+4;
 for(let flowElapsed=0;flowElapsed<=40;flowElapsed++){
  const frame=renderDiagram(diagramRoles,{selectedRole:1,flowElapsed,blink:flowElapsed%2===0});
  assert.deepEqual(frame.rows,still.rows);
  assert.deepEqual(frame.rowSpans,renderDiagram(diagramRoles,{selectedRole:1,flowElapsed}).rowSpans);
  const spark=diagramSpanAt(frame,5,39);
  if(flowElapsed%period<2)assert.equal(spark?.role,'flowHead');
  else assert.deepEqual([spark?.fg,spark?.bold],[undefined,true]);
  for(const [row,spans] of frame.rowSpans.entries())for(const span of spans){
   if(span.role.startsWith('flow'))assert.match([...frame.rows[row]].slice(span.from,span.to).join(''),/^(?:✦|[\u2500-\u257f]+)$/u);
  }
 }
 const start=renderDiagram(diagramRoles,{selectedRole:1,flowElapsed:0});
 assert.equal(diagramSpanAt(start,3,45).role,'flowHead');
 for(const [row,col] of [[4,46],[3,46]])assert.equal(diagramSpanAt(start,row,col).role,'flowTail1');
 for(const columns of [39,72]){
  const frame=renderDiagram(diagramRoles,{columns,selectedRole:1,flowElapsed:0});
  assert.equal(frame.rowSpans.length,frame.rows.length);
  assert.deepEqual(frame.rowSpans,renderDiagram(diagramRoles,{columns,selectedRole:1,flowElapsed:5}).rowSpans);
  assert.ok(frame.rowSpans.flat().every(span=>!span.role.startsWith('flow')));
 }
});

test('blocked selected flow blends warning colors and retains the strong basic fallback',()=>{
 const options={selectedRole:1,blocked:new Set([1])};
 const still=renderDiagram(diagramRoles,options);
 assert.equal(diagramSpanAt(still,3,46)?.role,'diagramWarnStrong');
 assert.deepEqual(renderDiagram(diagramRoles,{...options,flowElapsed:15}),still);
 const moving=renderDiagram(diagramRoles,{...options,flowElapsed:1});
 const head=diagramSpanAt(moving,3,42),tail1=diagramSpanAt(moving,3,43),tail2=diagramSpanAt(moving,3,46);
 assert.deepEqual({role:head.role,fg:head.fg,bold:head.bold},{role:'flowHead',fg:[254,236,189],bold:true});
 assert.deepEqual({role:tail1.role,fg:tail1.fg},{role:'flowTail1',fg:[253,217,124]});
 assert.deepEqual({role:tail2.role,fg:tail2.fg,code16Role:tail2.code16Role},{role:'flowTail2',fg:[252,201,69],code16Role:'diagramWarnStrong'});
});

test('diagram colors, muted arrows and legend',()=>{
 const values=diagramRoles.map((value,index)=>({...value,platform:['codex','claude','gemini','grok','unknown','codex'][index]}));
 const medium=renderDiagram(values);
 for(const [row,col,role,fg] of [
  [1,13,'accentClaude',[217,119,87]],[1,39,'accentGemini',[167,139,250]],[5,0,'accentCodex',[94,196,214]],
  [9,0,'accentGrok',[203,213,225]],[9,26,'accentOther',[150,170,160]],
 ]){
  const span=diagramSpanAt(medium,row,col);
  assert.deepEqual([span?.role,span?.fg,span?.dim],[role,fg,true]);
 }
 const label=diagramSpanAt(medium,0,16);
 assert.deepEqual([label.role,label.bold],['accentClaudeStrong',true]);
 for(const col of [37,38])assert.equal(diagramSpanAt(medium,1,col).role,'diagramMuted');
 for(const [row,col] of [[3,40],[3,46],[4,46],[5,30],[7,46]])assert.equal(diagramSpanAt(medium,row,col),undefined);
 assert.ok(formatLine(medium.rows[5],{runs:medium.rowSpans[5]},'16').includes(
  '┄'.repeat(14)+' \x1b[0;1m✦\x1b[0m \x1b[0;1mOrchestrator\x1b[0m',
 ));
 const large=renderDiagram(values,{rows:28});
 assert.deepEqual(large.rowSpans.at(-1),[{from:0,to:[...large.rows.at(-1)].length,role:'diagramMuted',fg:[128,128,128]}]);
 for(const result of [medium,large,renderDiagram(values,{selectedRole:1,blocked:new Set([1]),flowElapsed:1})]){
  for(const span of result.rowSpans.flat()){
   assert.match(span.role,/^(?:accent(?:Codex|Claude|Gemini|Grok|Other)(?:Strong)?|diagram(?:Muted|Warn(?:Strong)?)|flow(?:Head|Tail1|Tail2))$/);
  }
 }
});

test('selected branch is statically emphasized',()=>{
 const architect=renderDiagram(diagramRoles,{selectedRole:1});
 assert.equal(formatLine(architect.rows[3],{runs:architect.rowSpans[3]},'16'),
  ' '.repeat(33)+'\x1b[0;1m╰────────────┬\x1b[0m────────────╯');
 assert.equal(diagramSpanAt(architect,4,46).bold,true);
 const scouter=renderDiagram(diagramRoles,{selectedRole:0});
 for(let col=24;col<=37;col++)assert.equal(diagramSpanAt(scouter,5,col).bold,true);
 for(const [selectedRole,row,start,end] of [[0,5,24,37],[1,3,33,46]]){
  const blocked=renderDiagram(diagramRoles,{selectedRole,blocked:new Set([selectedRole])});
  for(let col=start;col<=end;col++)assert.equal(diagramSpanAt(blocked,row,col).role,'diagramWarnStrong');
 }
});

test('connector cells keep the card border style',()=>{
 for(const selectedRole of [1,4]){
  const still=renderDiagram(diagramRoles,{selectedRole,blocked:new Set([4])});
  for(const [row,col,glyph,role,bold,dim] of [
   [2,33,selectedRole===1?'┯':'┬',selectedRole===1?'accentCodexStrong':'accentCodex',selectedRole===1||undefined,selectedRole!==1||undefined],
   [8,46,selectedRole===4?'┷':'┴',selectedRole===4?'diagramWarnStrong':'diagramWarn',selectedRole===4||undefined,selectedRole!==4||undefined],
  ]){
   assert.equal(still.rows[row][col],glyph);
   const connector=diagramSpanAt(still,row,col);
   assert.deepEqual([connector.role,connector.bold,connector.dim],[role,bold,dim]);
   assert.deepEqual(connector.fg,diagramSpanAt(still,row,col-1).fg);
  }
 }
 const moving=renderDiagram(diagramRoles,{selectedRole:4,flowElapsed:0});
 assert.equal(diagramSpanAt(moving,8,46).role,'flowHead');
});

test('flow phase advances three steps, rests four frames and restarts',()=>{
 assert.equal(typeof diagramApi.flowPhase,'function');
 const phase=diagramApi.flowPhase;
 assert.deepEqual(phase(54,0),{F:18,period:22,p:0,head:[2],tail1:[0,1],tail2:[],spark:true});
 assert.deepEqual(phase(54,1),{F:18,period:22,p:1,head:[5],tail1:[3,4],tail2:[0,1,2],spark:true});
 assert.equal(phase(54,2).spark,false);
 assert.deepEqual(phase(54,17).head,[53]);
 for(const p of [18,19,20,21])assert.deepEqual(phase(54,p),{F:18,period:22,p,head:[],tail1:[],tail2:[],spark:false});
 assert.deepEqual(phase(54,22),phase(54,0));
 assert.deepEqual(phase(28,9),{F:10,period:14,p:9,head:[27],tail1:[],tail2:[24,25,26],spark:false});
});

test('diagram compact truncation preserves wide cells and the current effort split',()=>{
 const values=diagramRoles.map(value=>({...value,model:'모델-아주-긴-이름-0123456789',effort:'medium'}));
 for(const columns of [40,50]){
  const result=renderDiagram(values,{columns});assert.equal(result.mode,'compact');
  for(const row of result.rows.slice(0,-1)){
   assert.ok(diagramCells(row)<=columns-3);assert.match(row,/…/);assert.match(row,/  medium$/);
  }
 }
 const long=renderDiagram(values.map(value=>({...value,role:'역할'.repeat(20)})),{columns:40});
 for(const row of long.rows.slice(0,-1)){assert.equal(diagramCells(row),36);assert.ok(row.endsWith('…'));}
});

test('diagram escapes controls in role, platform label, model and effort',()=>{
 const values=diagramRoles.map(value=>({...value,role:'역할\x1b',platform:'zeta',model:'m\r\n\x9b',effort:'x\t\u2028'}));
 const registry=diagramRegistry('Zeta\x07');
 for(const columns of [160,45]){
  const result=renderDiagram(values,{registry,columns});assert.equal(result.mode,columns===160?'full':'compact');
  const text=result.rows.join('');assert.doesNotMatch(text,/[\p{Cc}\p{Cf}\u2028\u2029]/u);
  assert.match(text,/역할\\x1b/);assert.match(text,/Zeta\\x07/);
  if(result.mode==='full'){assert.match(text,/m\\x0d\\x0a\\x9b/);assert.match(text,/x\\x09\\u\{2028\}/);}
 }
});

test('arrow values move every 5 frames (400ms) while active without changing width',()=>{
 assert.equal(typeof api.arrowValue,'function');
 for(const [frame,active,want] of [[0,true,'◀ KR ▶'],[4,true,'◀ KR ▶'],[5,true,' ◀KR▶ '],[9,true,' ◀KR▶ '],[10,true,'◀ KR ▶'],[15,true,' ◀KR▶ '],[5,false,'◀ KR ▶'],[9,false,'◀ KR ▶']]){const value=api.arrowValue('KR',frame,active);assert.equal(value,want);assert.equal(value.length,6);assert.equal(diagramCells(value),6);}
});


test('bottom notices wrap below choices and color the complete diagnostic yellow',()=>{
 const result=api.renderScreen({title:'Hosts',rows:['Claude','Done'],selected:0,notices:['Codex: authentication needs attention today']},{columns:40,rows:20});
 const lines=result.text.split('\n');
 assert.deepEqual(lines.slice(0,4).map(line=>line.trimEnd()),['Hosts','> Claude','  Done','']);
 assert.deepEqual(lines.slice(4,6),['  Codex: authentication needs attention','  today']);
 assert.equal(lines[6],'─'.repeat(39));
 const style=result.styles.find(style=>style.line===4);
 assert.equal(formatLine(lines[4],style,'16'),'\x1b[0;33m'+lines[4]+'\x1b[0m');
 assert.equal(formatLine(lines[4],style,'truecolor'),'\x1b[0;38;2;251;191;36m'+lines[4]+'\x1b[0m');
 for(const line of [4,5])assert.deepEqual(result.styles.find(style=>style.line===line)?.runs,[{from:0,to:lines[line].length,role:'warn',fg:[251,191,36]}]);
 assert.equal(result.selectionEnabled,true);
});

test('footer fitting reserves notices and disables a choice hidden by them',()=>{
 const result=api.renderScreen({title:'Menu',rows:['One','Two','Apply'],selected:2,notices:['Warning']},{columns:80,rows:7});
 assert.deepEqual(result.text.split('\n').slice(0,-2),['Menu','  One','  Two','','  Warning']);
 assert.equal(result.selectionEnabled,false);
});

test('fitChoiceRow keeps fitting rows and ellipsizes long rows to one line',()=>{
 assert.equal(api.fitChoiceRow('[ ] Claude',40),'[ ] Claude');
 const long='[-] Codex   - Unavailable  (unauthorized) (auth unverified)',fitted=api.fitChoiceRow(long,40);
 assert.ok(fitted.endsWith('…'));assert.ok([...fitted].reduce((width,character)=>width+api.cellWidth(character),0)<=37);assert.ok(long.startsWith(fitted.slice(0,-1)));
});

test('dim menu rows retain selection styling and leave other rows unchanged',()=>{
 const screen={title:'Menu',rows:['Selected inactive','Inactive','Active'],selected:0};
 const original=api.renderScreen(screen);
 const dimmed=api.renderScreen({...screen,rowTones:['dim','dim']});
 assert.equal(dimmed.text,original.text);
 for(const depth of ['16','256','truecolor','none']){
  const format=rendered=>rendered.text.split('\n').map((line,index)=>formatLine(line,rendered.styles.find(style=>style.line===index),depth));
  const before=format(original),after=format(dimmed);
  assert.equal(after[0],before[0]);
  assert.deepEqual(after.slice(3),before.slice(3));
  if(depth==='none')assert.deepEqual(after,before);
  else{
   assert.match(after[1],/\x1b\[2m[^\n]*> Selected inactive/);
   assert.ok(dimmed.styles.find(style=>style.line===1).runs.some(run=>run.role==='selected'&&run.bg));
   assert.equal(after[2],'\x1b[2m  Inactive\x1b[0m');
  }
 }
});

test('full diagram draws the roles in their three tiers', () => {
 const {mode,rows}=renderDiagram(diagramRoles);
 assert.equal(mode,'full');
 const labels=row=>[...rows[row].matchAll(/╭─ (\w+) /g)].map(match=>match[1]);
 assert.deepEqual(labels(0),['Architect','Planner']);
 assert.deepEqual(labels(4),['Scouter']);
 assert.deepEqual(labels(8),['Implementer','Tester','Reviewer']);
});
test('compact diagram lists six roles', () => {
 const {mode,rows}=renderDiagram(diagramRoles,{columns:72});
 assert.equal(mode,'compact');
 assert.deepEqual(rows.slice(0,6).map(row=>row.split(/ {2,}/)[0]), ['Scouter','Architect','Planner','Implementer','Tester','Reviewer']);
});

test('rowAt maps visible lines to original rows across inserted spacers',()=>{
 const result=api.renderScreen({title:'T',rows:['Info','Apply'],rowKinds:[undefined,'confirm'],position:null,notices:['Notice']});
 assert.deepEqual(result.rowAt,[null,0,null,1,null,null,null,null]);
});

test('rowAt is null for clipped rows',()=>{
 const result=api.renderScreen({title:'T',rows:['Short','A much longer row'],position:'1-2/3',compactFooter:true},{columns:10});
 assert.deepEqual(result.rowAt,[null,0,null,null]);
});

test('rowAt length equals visible lines',()=>{
 const result=api.renderScreen({title:'T',rows:['One','Two','Three']},{rows:4});
 assert.equal(result.rowAt?.length,result.text.split('\n').length);
});

test('menu hover fills the panel and preserves foreground runs',()=>{
 const foreground={role:'ok',fg:[52,211,153],bold:true,dim:true,code16Role:'accentCodex'};
 const screen={title:'T',rows:['One'],rowSpans:[[{from:1,to:2,...foreground}]],compactFooter:true};
 const result=api.renderScreen({...screen,hover:{row:1}});
 assert.equal(result.text,'T\n  One'+' '.repeat(33));
 assert.deepEqual(result.rowAt,[null,0]);
 assert.deepEqual(result.styles.find(style=>style.line===1)?.runs,[
  {from:0,to:3,role:'hover',hover:true},
  {from:3,to:4,...foreground,hover:true},
  {from:4,to:38,role:'hover',hover:true},
 ]);
});

test('button hover includes box drawing, whitespace and padding',()=>{
 const result=api.renderScreen({title:'T',rows:['│ Apply │'],rowKinds:['confirm'],compactFooter:true,hover:{row:1}});
 assert.equal(result.text,'T\n  │ Apply │'+' '.repeat(27));
 const confirm={role:'actionConfirm',fg:[52,211,153],bold:true};
 assert.deepEqual(result.styles.find(style=>style.line===1)?.runs,[
  {from:0,to:2,role:'hover',hover:true},
  {...confirm,from:2,to:11,hover:true},
  {from:11,to:38,role:'hover',hover:true},
 ]);
});

test('hover extends to the end of rows wider than the panel',()=>{
 const label='A'.repeat(40)+' ';
 const result=api.renderScreen({title:'T',rows:[label],compactFooter:true,hover:{row:1}});
 assert.equal(result.text,'T\n  '+label);
 assert.deepEqual(result.styles.find(style=>style.line===1)?.runs,[{from:0,to:43,role:'hover',hover:true}]);
});

test('text mode hover fills the usable columns of a narrow terminal',()=>{
 const screen={title:'T',mode:'text',rows:['Save','Back'],compactFooter:true,hover:{row:1}};
 const result=api.renderScreen(screen,{columns:20});
 assert.equal(result.text,'T\n  Save'+' '.repeat(13)+'\n  Back');
 assert.deepEqual(result.styles.find(style=>style.line===1)?.runs,[{from:0,to:19,role:'hover',hover:true}]);
});

test('hover and selection add the same number of spaces after wide characters',()=>{
 const screen={title:'T',rows:['한글'],compactFooter:true};
 const selected=api.renderScreen({...screen,selected:0});
 const hovered=api.renderScreen({...screen,hover:{row:1}});
 assert.equal(hovered.text,'T\n  한글'+' '.repeat(32));
 assert.equal(hovered.text.slice(4),selected.text.slice(4));
 assert.deepEqual(hovered.styles.find(style=>style.line===1)?.runs,[{from:0,to:36,role:'hover',hover:true}]);
});

test('card hover includes borders and clips the explicit range on every target row',()=>{
 const screen={title:'T',rows:['One','Two','  ┌──────┐','  │ Card │','  └──┘'],compactFooter:true};
 const result=api.renderScreen({...screen,hover:{row:3,from:4,to:12,rows:[3,4,5]}});
 assert.deepEqual(result.styles.slice(1),[
  {line:3,runs:[{from:4,to:12,role:'hover',hover:true}]},
  {line:4,runs:[{from:4,to:12,role:'hover',hover:true}]},
  {line:5,runs:[{from:4,to:8,role:'hover',hover:true}]},
 ]);
});

test('hover skips rows rendered as selected',()=>{
 const screen={title:'T',rows:['One','Two'],selected:0,compactFooter:true};
 const original=api.renderScreen(screen);
 const result=api.renderScreen({...screen,hover:{row:1,rows:[1,2]}});
 assert.equal(result.text,original.text+' '.repeat(33));
 assert.deepEqual(result.styles,[...original.styles,{line:2,runs:[{from:0,to:38,role:'hover',hover:true}]}]);
});

test('rendering without hover preserves text, styles and rowAt',()=>{
 const screen={title:'T',rows:['One'],compactFooter:true};
 const {text,styles,rowAt}=api.renderScreen(screen);
 assert.deepEqual({text,styles,rowAt},{
  text:'T\n  One',
  styles:[{line:0,runs:[{from:0,to:1,role:'title',fg:[110,231,183],bold:true}]}],
  rowAt:[null,0],
 });
});

test('hover ignores target rows outside the visible frame',()=>{
 const screen={title:'T',rows:['One'],compactFooter:true};
 const original=api.renderScreen(screen);
 assert.deepEqual(api.renderScreen({...screen,hover:{row:2}}),original);
 assert.deepEqual(api.renderScreen({...screen,hover:{row:-1,rows:[-1,2]}}),original);
});

test('adjacent row spans with equal color contents merge regardless of array identity',()=>{
 const renderRuns=(firstColor,secondColor)=>{
  const rowSpans=[[{from:0,to:1,role:'x',fg:firstColor},{from:1,to:2,role:'x',fg:secondColor}]];
  const result=api.renderScreen({title:'T',rows:['ab'],rowSpans,showSelection:false});
  return result.styles.find(style=>style.line===1)?.runs;
 };
 assert.deepEqual(renderRuns([1,2,3],[1,2,3]),[{from:2,to:4,role:'x',fg:[1,2,3]}]);
 assert.deepEqual(renderRuns([1,2,3],[1,2,4]),[
  {from:2,to:3,role:'x',fg:[1,2,3]},
  {from:3,to:4,role:'x',fg:[1,2,4]},
 ]);
 assert.deepEqual(renderRuns(undefined,[1,2,3]),[
  {from:2,to:3,role:'x'},
  {from:3,to:4,role:'x',fg:[1,2,3]},
 ]);
});

test('selected and full-row hover padding extend the styled length',()=>{
 const screen={title:'T',rows:['한😀'],compactFooter:true};
 const selected=api.renderScreen({...screen,selected:0});
 const hovered=api.renderScreen({...screen,hover:{row:1}});
 for(const [result,role,from] of [[selected,'selectedPad',4],[hovered,'hover',0]]){
  const [,line]=result.text.split('\n');
  const unpaddedLength=[...line.trimEnd()].length;
  const paddedLength=[...line].length;
  assert.ok(paddedLength>unpaddedLength);
  const run=result.styles.find(style=>style.line===1)?.runs.find(run=>run.role===role);
  assert.equal(run?.from,from);
  assert.equal(run?.to,paddedLength);
 }
});
