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
const hubMockup=[
 '╭─ Scouter ────────────╮  ┏━ > Architect ━━━━━━━━┓  ╭─ Planner ────────────╮',
 '│ Codex                │  ┃ Codex                ┃  │ Claude               │',
 '│ gpt-5.5 · low        │  ┃ gpt-6.2-sol · high   ┃  │ opus · high          │',
 '╰───────────┬──────────╯  ┗━━━━━━━━━━━┯━━━━━━━━━━┛  ╰───────────┬──────────╯',
 '            ╰─────────────────────────┼─────────────────────────╯',
 '                               ✦ Orchestrator',
 '            ╭─────────────────────────┼─────────────────────────╮',
 '╭───────────┴──────────╮  ╭───────────┴──────────╮  ╭───────────┴──────────╮',
 '│ Codex                │  │ Codex                │  │ Claude               │',
 '│ gpt-6.2-sol · medium │  │ gpt-6.2-sol · medium │  │ opus · high          │',
 '╰─ Implementer ────────╯  ╰─ Tester ─────────────╯  ╰─ Reviewer ───────────╯',
];

test('diagram box shows role on top border and three inner lines',()=>{
 const result=renderDiagram();
 assert.equal(result.mode,'full');assert.equal(result.rows.length,11);
 assert.equal(result.rows[7][12],'┴');
 assert.ok(result.rows[10].startsWith('╰─ Implementer '));
 assert.deepEqual([12,38,64].map(col=>result.rows[4][col]),['╰','┼','╯']);
 assert.deepEqual([12,38,64].map(col=>result.rows[6][col]),['╭','┼','╮']);
});

test('full 80x24 hub cards match the approved mockup',()=>{
 for(const footerRows of [6,7,8]){
  const result=renderDiagram(diagramRoles,{selectedRole:1,footerRows});
  assert.equal(result.mode,'full');assert.equal(result.rows.length,11);
  assert.deepEqual(result.rows,hubMockup);
  assert.equal(result.rowSpans.length,result.rows.length);
 }
});

test('diagram blink blanks only selected borders and keeps the role label',()=>{
 const still=renderDiagram(diagramRoles,{selectedRole:1,flowElapsed:null});
 for(const blink of [true,false])for(const flowElapsed of [null,0,7]){
  const frame=renderDiagram(diagramRoles,{selectedRole:1,blink,flowElapsed});
  assert.deepEqual(frame.rows,still.rows);
  assert.deepEqual(frame.rowSpans,renderDiagram(diagramRoles,{selectedRole:1,flowElapsed}).rowSpans);
 }
 assert.match(still.rows[0],/┏━ > Architect /);
 assert.match(renderDiagram(diagramRoles,{selectedRole:5,blink:false}).rows[10],/┗━ > Reviewer /);
 assert.ok(still.rowSpans[4].some(span=>span.from===38&&span.to===39&&span.fg===undefined&&span.bold));
 for(const depth of ['truecolor','256','16']){
  const bus=still.rows[4];
  assert.equal(formatLine(bus,{runs:still.rowSpans[4]},depth),bus.slice(0,38)+'\x1b[0;1m┼\x1b[0m'+bus.slice(39));
 }
 assert.ok(still.rowSpans.flat().every(span=>!span.role.startsWith('flow')));
});

test('flow approaches all six cards and covers each selected perimeter in both directions',()=>{
 assert.equal(typeof diagramApi.flowSteps,'function');
 const geometry=diagramApi.cardGeometry(20);
 const paths=Array.from({length:6},(_,index)=>diagramApi.flowSteps(geometry,index));
 assert.deepEqual(paths.map(path=>path.length),[54,28,54,54,28,54]);
 for(const [index,path] of paths.entries()){
  const lower=index>=3,row=lower?6:4,jointRow=lower?7:3,outerRow=lower?10:0;
  const target=[12,38,64][index%3],distance=Math.abs(target-38);
  const approach=Array.from({length:distance+1},(_,step)=>[[row,38+Math.sign(target-38)*step]]);
  assert.deepEqual(path.slice(0,distance+2),[...approach,[[jointRow,target]]]);
  const orbit=path.slice(distance+2);
  assert.deepEqual(orbit[0],[[jointRow,target-1],[jointRow,target+1]]);
  assert.deepEqual(orbit.at(-1),[[outerRow,target-1]]);
  const covered=orbit.flat().map(cell=>cell.join(','));
  assert.equal(covered.length,51);
  assert.equal(new Set(covered).size,51);
  assert.ok(!covered.includes(jointRow+','+target));
 }
 assert.deepEqual(paths[0].slice(28).map(pair=>pair[0]),[
  [3,11],[3,10],[3,9],[3,8],[3,7],[3,6],[3,5],[3,4],[3,3],[3,2],[3,1],[3,0],
  [2,0],[1,0],[0,0],[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[0,7],[0,8],[0,9],[0,10],[0,11],
 ]);
 assert.deepEqual(paths[0].slice(28).map(pair=>pair.at(-1)),[
  [3,13],[3,14],[3,15],[3,16],[3,17],[3,18],[3,19],[3,20],[3,21],[3,22],[3,23],
  [2,23],[1,23],[0,23],[0,22],[0,21],[0,20],[0,19],[0,18],[0,17],[0,16],[0,15],[0,14],[0,13],[0,12],[0,11],
 ]);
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

test('flow covers every cell of a three-line card perimeter once',()=>{
 const geometry=diagramApi.cardGeometry(20,3);
 const path=diagramApi.flowSteps(geometry,4);
 assert.deepEqual(path.slice(0,2),[[[7,38]],[[8,38]]]);
 const orbit=path.slice(2);
 assert.equal(orbit.length,27);
 assert.deepEqual(orbit.at(-1),[[12,37]]);
 const expected=new Set();
 for(let col=26;col<=49;col++){
  if(col!==38)expected.add(`8,${col}`);
  expected.add(`12,${col}`);
 }
 for(let row=9;row<=11;row++)for(const col of [26,49])expected.add(`${row},${col}`);
 const covered=orbit.flat().map(cell=>cell.join(','));
 assert.equal(covered.length,53);
 assert.deepEqual(new Set(covered),expected);
});

const diagramSpanAt=(result,row,col)=>result.rowSpans[row].find(span=>span.from<=col&&col<span.to);

test('diagram flow colors leave all frame text and non-box glyphs intact',()=>{
 const still=renderDiagram(diagramRoles,{selectedRole:1});
 for(let flowElapsed=0;flowElapsed<=30;flowElapsed++){
  const frame=renderDiagram(diagramRoles,{selectedRole:1,flowElapsed});
  assert.deepEqual(frame.rows,still.rows);
  const spark=diagramSpanAt(frame,5,31);
  if(flowElapsed%14<2)assert.equal(spark.role,'flowHead');
  else assert.deepEqual([spark.fg,spark.bold],[undefined,true]);
  for(const [row,spans] of frame.rowSpans.entries())for(const span of spans){
   if(!span.role.startsWith('flow'))continue;
   const glyphs=[...frame.rows[row]].slice(span.from,span.to).join('');
   assert.match(glyphs,row===5?/^✦$/:/^[\u2500-\u257f]+$/u);
  }
 }
 const wideRoles=diagramRoles.map((role,index)=>index===1?{...role,model:'a'.repeat(17)}:role);
 const frame=renderDiagram(wideRoles,{selectedRole:1,columns:100,flowElapsed:7});
 assert.equal(frame.rows[0][35],'A');
 assert.equal(diagramSpanAt(frame,0,35).role,'accentCodexStrong');
 assert.equal(diagramSpanAt(frame,0,56).role,'flowTail2');
 for(const options of [{},{selectedRole:1,columns:72},{selectedRole:1,columns:39}]){
  assert.ok(renderDiagram(diagramRoles,{...options,flowElapsed:0}).rowSpans.flat().every(span=>!span.role.startsWith('flow')));
 }
});

test('blocked selected flow blends warning colors and retains the strong basic fallback',()=>{
 const options={selectedRole:1,blocked:new Set([1])};
 const still=renderDiagram(diagramRoles,options);
 assert.equal(diagramSpanAt(still,4,38).role,'diagramWarnStrong');
 const rest=renderDiagram(diagramRoles,{...options,flowElapsed:10});
 assert.deepEqual(rest,still);
 const moving=renderDiagram(diagramRoles,{...options,flowElapsed:1});
 const head=diagramSpanAt(moving,3,34),tail1=diagramSpanAt(moving,3,35),tail2=diagramSpanAt(moving,4,38);
 assert.deepEqual({role:head.role,fg:head.fg,bold:head.bold},{role:'flowHead',fg:[254,236,189],bold:true});
 assert.deepEqual({role:tail1.role,fg:tail1.fg},{role:'flowTail1',fg:[253,217,124]});
 assert.deepEqual({role:tail2.role,fg:tail2.fg,code16Role:tail2.code16Role},{role:'flowTail2',fg:[252,201,69],code16Role:'diagramWarnStrong'});
});

test('diagram blocked indices add an exclamation label in full and compact modes',()=>{
 const blocked=new Set([1,5]),full=renderDiagram(diagramRoles,{blocked});
 assert.match(full.rows[0],/╭─ Architect ! ─/);assert.match(full.rows[10],/╰─ Reviewer ! ─/);
 assert.doesNotMatch(full.rows[0],/Scouter !/);
 const selected=renderDiagram(diagramRoles,{blocked,selectedRole:1,blink:false});
 assert.match(selected.rows[0],/┏━ > Architect ! ━/);
 assert.ok(full.rowSpans[0].some(span=>span.role==='diagramWarn'&&span.dim));
 assert.ok(selected.rowSpans[4].some(span=>span.role==='diagramWarnStrong'&&span.bold));
 const compact=renderDiagram(diagramRoles,{blocked,columns:72});
 assert.equal(compact.rows[1],'Architect !  Codex   gpt-6.2-sol  high');
 assert.equal(compact.rows[5],'Reviewer !   Claude  opus         high');
 assert.ok(compact.rowSpans[5].some(span=>span.from===0&&span.to===10&&span.role==='diagramWarn'));
 assert.deepEqual([...blocked],[1,5]);
});

test('diagram thresholds include box width, viewport height and footer space',()=>{
 for(const [options,mode] of [
  [{},'full'],[{columns:72},'compact'],[{columns:73},'full'],
  [{rows:22},'full'],[{rows:22,footerRows:8},'compact'],[{rows:23,footerRows:7},'full'],
  [{columns:39},'guard'],[{rows:15},'guard'],[{columns:40,rows:16},'compact'],
 ])assert.equal(renderDiagram(diagramRoles,options).mode,mode,JSON.stringify(options));
 const blocked=new Set(diagramRoles.map((_,index)=>index));
 assert.equal(renderDiagram(diagramRoles,{columns:73,blocked,selectedRole:3}).mode,'compact');
 assert.equal(renderDiagram(diagramRoles,{columns:76,blocked,selectedRole:3}).mode,'full');
 assert.deepEqual(renderDiagram(diagramRoles,{columns:72,blocked:new Set([5])}).rows,[
  'Scouter      Codex   gpt-5.5      low','Architect    Codex   gpt-6.2-sol  high',
  'Planner      Claude  opus         high','Implementer  Codex   gpt-6.2-sol  medium',
  'Tester       Codex   gpt-6.2-sol  medium','Reviewer !   Claude  opus         high','',
 ]);
 assert.deepEqual(renderDiagram(diagramRoles,{rows:15}).rows,['Menu requires 40 columns and 16 rows.']);
 assert.deepEqual(renderDiagram(diagramRoles,{columns:10,rows:2}).rows,['40x16']);
 assert.deepEqual(renderDiagram(diagramRoles,{columns:40,rows:1}).rows,[]);
 for(const columns of [39,72]){
  const start=renderDiagram(diagramRoles,{columns,selectedRole:1,flowElapsed:0});
  assert.equal(start.rowSpans.length,start.rows.length);
  assert.deepEqual(start.rowSpans,renderDiagram(diagramRoles,{columns,selectedRole:1,flowElapsed:5}).rowSpans);
  assert.ok(start.rowSpans.flat().every(span=>!span.role.startsWith('flow')));
 }
});

test('diagram resolves injected registry labels in full and compact modes',()=>{
 const {platforms:registry}=createTestRegistries(),values=diagramRoles.map(value=>({...value,platform:'zeta'}));
 assert.match(renderDiagram(values,{registry}).rows[1],/^│ Zeta +│/);
 assert.equal(renderDiagram(values,{registry,columns:72}).rows[1],'Architect    Zeta  gpt-6.2-sol  high');
 const wideRegistry=diagramRegistry('플랫폼'.repeat(5));
 for(const columns of [107,108]){
  const wide=renderDiagram(values,{registry:wideRegistry,columns});
  assert.equal(wide.mode,'compact');
  assert.match(wide.rows[1],/^Architect    플랫폼플랫폼플랫폼플랫폼플랫폼  gpt-6.2-sol  high$/);
 }
 const wide=renderDiagram(values,{registry:wideRegistry,columns:109});
 assert.equal(wide.mode,'full');assert.match(wide.rows[1],/^│ 플랫폼플랫폼플랫폼플랫폼플랫폼 +│/);
 for(const row of wide.rows.slice(0,4))assert.equal(diagramCells(row),106);
});

test('diagram colors use platform IDs, with strong labels and muted effort',()=>{
 const values=diagramRoles.map((value,index)=>({...value,platform:['codex','claude','gemini','grok','unknown','codex'][index]}));
 const {rows,rowSpans}=renderDiagram(values),spanAt=(row,col)=>rowSpans[row].find(span=>span.from<=col&&span.to>col);
 for(const [row,col,role,fg] of [
  [1,0,'accentCodex',[94,196,214]],[1,26,'accentClaude',[217,119,87]],[1,52,'accentGemini',[167,139,250]],
  [8,0,'accentGrok',[203,213,225]],[8,26,'accentOther',[150,170,160]],
 ])assert.deepEqual(spanAt(row,col),{from:col,to:col+1,role,fg,dim:true});
 assert.equal(spanAt(0,3).role,'accentCodexStrong');assert.equal(spanAt(0,3).bold,true);
 for(const [row,col] of [[1,2],[2,2],[2,10],[2,12],[4,12],[4,13],[4,38],[6,38]]){
  assert.equal(spanAt(row,col),undefined);
 }
 for(const [row,col] of [[5,31],[5,33]])assert.deepEqual([spanAt(row,col).fg,spanAt(row,col).bold],[undefined,true]);
 for(const depth of ['truecolor','256','16']){
  assert.match(formatLine(rows[1],{runs:rowSpans[1]},depth),/\x1b\[/);
  assert.equal(formatLine(rows[4],{runs:rowSpans[4]},depth),rows[4]);
  assert.equal(formatLine(rows[5],{runs:rowSpans[5]},depth),' '.repeat(31)+'\x1b[0;1m✦\x1b[0m \x1b[0;1mOrchestrator\x1b[0m');
 }
 assert.equal(formatLine(rows[1],{runs:rowSpans[1]},'none'),rows[1]);
});

test('diagram connector cells keep the card border style until flow reaches them',()=>{
 for(const [selectedRole,blocked] of [[1,new Set([0])],[4,new Set([4])]]){
  const still=renderDiagram(diagramRoles,{selectedRole,blocked});
  for(const [row,col,glyph,role,bold,dim] of [
   [3,12,'┬',blocked.has(0)?'diagramWarn':'accentCodex',undefined,true],
   [3,38,selectedRole===1?'┯':'┬',selectedRole===1?'accentCodexStrong':'accentCodex',selectedRole===1||undefined,selectedRole!==1||undefined],
   [7,38,selectedRole===4?'┷':'┴',selectedRole===4?'diagramWarnStrong':'accentCodex',selectedRole===4||undefined,selectedRole!==4||undefined],
  ]){
   assert.equal(still.rows[row][col],glyph);
   const connector=diagramSpanAt(still,row,col);
   assert.deepEqual([connector.role,connector.bold,connector.dim],[role,bold,dim]);
   assert.equal(connector.fg,diagramSpanAt(still,row,col-1).fg);
  }
  const moving=renderDiagram(diagramRoles,{selectedRole,blocked,flowElapsed:0});
  assert.equal(diagramSpanAt(moving,selectedRole===1?3:7,38).role,'flowTail1');
 }
});

test('diagram wide role labels and long models keep every box group aligned',()=>{
 const values=diagramRoles.map((value,index)=>({...value,role:index===0?'조사역할이름아주길게':value.role,model:'모델-아주-긴-이름-0123456789',effort:index===4?'매우높음':'medium'}));
 const full=renderDiagram(values,{columns:103,blocked:new Set([0]),selectedRole:0,blink:false});
 assert.equal(full.mode,'full');assert.match(full.rows[0],/조사역할이름아주길게 !/);
 for(const row of [...full.rows.slice(0,5),...full.rows.slice(8)])assert.equal(diagramCells(row),100);
 assert.equal(renderDiagram(values,{columns:102,blocked:new Set([0])}).mode,'compact');
 assert.match(full.rows[2],/^┃ 모델-아주-긴-이름-0123456789 ┃/);
 assert.match(full.rows[3],/^┃ · medium +┃/);
});

test('full 80x24 diagram wraps a 40-cell model and keeps every card the same height',()=>{
 const first='abcdefghijklmnopqrst',last='uvwxyz0123456789ABCD',height=3;
 const values=diagramRoles.map((value,index)=>index===0?{...value,model:first+last,effort:''}:value);
 const full=renderDiagram(values,{selectedRole:4});
 assert.equal(full.mode,'full');
 assert.equal(full.rows.length,2*height+7);
 assert.doesNotMatch(full.rows.join('\n'),/…/);
 assert.match(full.rows[2],new RegExp(`^│ ${first} │`));
 assert.match(full.rows[3],new RegExp(`^│ ${last} │  │ +│  │ +│$`));
 assert.match(full.rows[11],/^│ +│  ┃ +┃  │ +│$/);
 assert.match(full.rows[12],/┗━ > Tester /);
 assert.equal(renderDiagram(values,{rows:23}).mode,'compact');
 for(const [blink,flowElapsed] of [[true,0],[false,8],[true,14]]){
  const frame=renderDiagram(values,{selectedRole:4,blink,flowElapsed});
  assert.deepEqual(frame.rows,full.rows);
  if(flowElapsed===0)assert.equal(diagramSpanAt(frame,6,31).role,'flowHead');
  for(const [row,spans] of frame.rowSpans.entries())for(const span of spans){
   if(span.role.startsWith('flow'))assert.match(frame.rows[row].slice(span.from,span.to),row===6?/^✦$/:/^[\u2500-\u257f]+$/u);
  }
 }
});

test('full diagram wraps after the last fitting model separator and places effort independently',()=>{
 const withModel=(model,effort,options)=>renderDiagram(diagramRoles.map((value,index)=>index===0?{...value,model,effort}:value),options);
 for(const separator of ['-','/','.','_',':']){
  const result=withModel(`abc-defghijklmnopqr${separator}tail`,'high');
  assert.equal(result.mode,'full');
  assert.ok(result.rows[2].startsWith(`│ abc-defghijklmnopqr${separator} │`));
  assert.match(result.rows[3],/^│ tail · high +│/);
 }
 const ownLine=withModel('claude-opus-5-5-20261101-preview','high',{rows:26});
 assert.equal(ownLine.mode,'full');
 assert.equal(ownLine.rows.length,15);
 assert.match(ownLine.rows[2],/^│ claude-opus-5-5- +│/);
 assert.match(ownLine.rows[3],/^│ 20261101-preview +│/);
 assert.match(ownLine.rows[4],/^│ · high +│/);
 assert.equal(withModel('claude-opus-5-5-20261101-preview','high',{rows:25}).mode,'compact');
});

test('diagram width formula includes long role labels and effort text',()=>{
 for(const [patch,columns,width,lastCompact] of [
  [{role:'RoleNameLongerThanTwenty'},109,106,108],
  [{effort:'effort-name-longer-than-twenty'},124,121,114],
 ]){
  const values=diagramRoles.map((value,index)=>index===0?{...value,...patch}:value);
  const result=renderDiagram(values,{columns});assert.equal(result.mode,'full');
  for(const row of result.rows.slice(0,4))assert.equal(diagramCells(row),width);
  assert.equal(renderDiagram(values,{columns:lastCompact+1}).mode,'full');
  assert.equal(renderDiagram(values,{columns:lastCompact}).mode,'compact');
 }
});

test('diagram falls back to compact when platform and effort exceed the full card cap',()=>{
 const values=diagramRoles.map((value,index)=>index===0?{...value,platform:'zeta',effort:'medium'}:value);
 const registry=diagramRegistry('플랫폼'.repeat(5));
 assert.equal(renderDiagram(values,{columns:108,registry}).mode,'compact');
 assert.equal(renderDiagram(values,{columns:109,registry}).mode,'full');
 const withEffort=length=>diagramRoles.map((value,index)=>index===0?{...value,effort:'x'.repeat(length)}:value);
 assert.equal(renderDiagram(withEffort(19)).mode,'compact');
 const full=renderDiagram(withEffort(18));
 assert.equal(full.mode,'full');
 assert.match(full.rows[2],/^│ gpt-5\.5 +│/);
 assert.match(full.rows[3],/^│ · x{18} │/);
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
 for(const [frame,active,want] of [[0,true,'< KR >'],[4,true,'< KR >'],[5,true,' <KR> '],[9,true,' <KR> '],[10,true,'< KR >'],[15,true,' <KR> '],[5,false,'< KR >'],[9,false,'< KR >']]){const value=api.arrowValue('KR',frame,active);assert.equal(value,want);assert.equal(value.length,6);}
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

test('full diagram draws three over three', () => {
 const {mode,rows}=renderDiagram(diagramRoles);
 assert.equal(mode,'full');
 assert.deepEqual([...rows[0].matchAll(/╭─ (\w+) /g)].map(match=>match[1]), ['Scouter','Architect','Planner']);
 assert.deepEqual([...rows[10].matchAll(/╰─ (\w+) /g)].map(match=>match[1]), ['Implementer','Tester','Reviewer']);
});
test('compact diagram lists six roles', () => {
 const {mode,rows}=renderDiagram(diagramRoles,{columns:72});
 assert.equal(mode,'compact');
 assert.deepEqual(rows.slice(0,6).map(row=>row.split(/ {2,}/)[0]), ['Scouter','Architect','Planner','Implementer','Tester','Reviewer']);
});
